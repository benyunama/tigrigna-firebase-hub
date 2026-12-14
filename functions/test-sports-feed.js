'use strict';

const assert = require('node:assert/strict');
const {
  DEFAULT_OPML_PATH,
  FOOTBALL_DATA_COMPETITIONS,
  DEFAULT_FOOTBALL_FEEDS,
  SPORTS_RSS_FEEDS,
  canonicalizeUrl,
  buildArticleId,
  deriveShortTag,
  parseOpmlXml,
  loadConfiguredFeeds,
  stripHtmlToSnippet,
  scrubRssSnippetBylines,
  titleJaccardOverlap,
  summarizeEnglishForTranslation,
  buildFootballDataBrief,
  fetchFootballDataItems,
  checkScoreGuard,
  selectWireCandidates,
  isFootballStory,
  parseRssXml,
  runSportsFeedSync,
  serializeArticleDoc,
} = require('./sports-feed');

function createMockDb() {
  const store = new Map();
  return {
    store,
    collection() {
      return {
        doc() {
          return {
            collection() {
              return {
                doc(id) {
                  return {
                    async get() {
                      const data = store.get(id);
                      return {
                        exists: data !== undefined,
                        data: () => data,
                      };
                    },
                    async set(payload, opts) {
                      const prev = opts && opts.merge ? store.get(id) || {} : {};
                      store.set(id, { ...prev, ...payload });
                    },
                  };
                },
              };
            },
          };
        },
      };
    },
  };
}

async function main() {
  // 1. Feedly OPML parser + live config/feeds.opml loader (skips NFL/YouTube/podcasts)
  const sampleOpml = `<?xml version="1.0" encoding="UTF-8"?>
  <opml version="1.0"><body>
    <outline text="Football" title="Football">
      <outline type="rss" text="BBC Sport - Football" title="BBC Sport - Football" xmlUrl="https://feeds.bbci.co.uk/sport/football/rss.xml"/>
      <outline type="rss" text="Pro Football Rumors" title="Pro Football Rumors" xmlUrl="https://www.profootballrumors.com/feed"/>
      <outline type="rss" text="Guardian Football YouTube" title="Guardian Football YouTube" xmlUrl="https://www.youtube.com/feeds/videos.xml?channel_id=123"/>
      <outline type="rss" text="Arseblog Arsecast Podcast" title="Arseblog Arsecast" xmlUrl="https://arseblog.com/arsecast/feed/"/>
      <outline type="rss" text="The Guardian Football" title="The Guardian Football" xmlUrl="https://www.theguardian.com/football/rss"/>
      <outline type="rss" text="Duplicate BBC" xmlUrl="https://feeds.bbci.co.uk/sport/football/rss.xml"/>
    </outline>
  </body></opml>`;

  const parsedOpml = parseOpmlXml(sampleOpml);
  assert.equal(parsedOpml.length, 2, 'Expected OPML parser to drop NFL, YouTube, podcast, and duplicate feeds');
  assert.equal(parsedOpml[0].tag, 'BBC');
  assert.equal(parsedOpml[1].tag, 'GDN');

  const loadedFeeds = loadConfiguredFeeds(DEFAULT_OPML_PATH);
  assert.ok(loadedFeeds.length >= 6, `Expected curated feeds from config/feeds.opml, got ${loadedFeeds.length}`);
  for (const f of [...DEFAULT_FOOTBALL_FEEDS, ...SPORTS_RSS_FEEDS, ...loadedFeeds]) {
    assert.equal(/cycling|athletics|nfl/i.test(`${f.id} ${f.url}`), false);
    assert.ok(f.tag && f.tag.length >= 2 && f.tag.length <= 5);
  }
  assert.equal(deriveShortTag('Sky Sports Football', 'https://www.skysports.com/rss'), 'SKY');
  assert.equal(deriveShortTag('UEFA Champions League', 'https://www.uefa.com/rss'), 'UEFA');
  assert.ok(FOOTBALL_DATA_COMPETITIONS.some((c) => c.code === 'PL' && c.tag === 'PL'));
  assert.ok(FOOTBALL_DATA_COMPETITIONS.some((c) => c.code === 'CL' && c.tag === 'UCL'));

  // 2. URL canonicalization, byline scrubbing, HTML cleanup, and football-only filter
  assert.equal(
    canonicalizeUrl('https://www.bbc.com/sport/football/articles/abc123/?utm_source=rss&fbclid=xyz#top'),
    'https://www.bbc.com/sport/football/articles/abc123'
  );
  assert.equal(
    scrubRssSnippetBylines("Arsenal beat Chelsea 2-1 in London. France 24's Jennie Shin reports from the stadium."),
    'Arsenal beat Chelsea 2-1 in London.'
  );
  assert.equal(isFootballStory('Arsenal beat Bayern Munich 2-1 in Champions League', 'Saka scored.'), true);
  assert.equal(isFootballStory('Tour de France Stage 5 sprint', 'Cyclists climbed the Alps.'), false);
  assert.equal(
    stripHtmlToSnippet('<p>Liverpool &amp; Chelsea draw <strong>2-2</strong>.</p>', 100),
    'Liverpool & Chelsea draw 2-2.'
  );

  // 3. Structured football-data.org v4 match wire brief (`type: 'MATCH'`, 2-line summary, pacing)
  const finBrief = buildFootballDataBrief(
    {
      id: 5001,
      status: 'FINISHED',
      matchday: 16,
      utcDate: '2026-12-12T15:00:00Z',
      homeTeam: { shortName: 'Arsenal', name: 'Arsenal FC' },
      awayTeam: { shortName: 'Chelsea', name: 'Chelsea FC' },
      score: { fullTime: { home: 2, away: 1 }, halfTime: { home: 1, away: 1 } },
      goals: [
        { minute: 34, scorer: { name: 'Bukayo Saka' } },
        { minute: 78, scorer: { name: 'Gabriel Martinelli' } },
      ],
    },
    { code: 'PL', tag: 'PL', name: 'Premier League', url: 'https://www.football-data.org/' }
  );
  assert.equal(finBrief.type, 'MATCH');
  assert.equal(finBrief.tag, 'PL');
  assert.equal(finBrief.src, 'Premier League');
  assert.ok(finBrief.enTitle.includes('Arsenal beat Chelsea 2-1'));
  assert.equal(finBrief.summaryLines.length, 2, 'Expected concise 2-line match wire summary');
  assert.ok(finBrief.summaryLines[1].includes("Bukayo Saka (34')"));
  assert.equal(finBrief.enSummary.split('\n').length, 2);

  const sleepCalls = [];
  let fdCallCount = 0;
  const fdRes = await fetchFootballDataItems({
    apiKey: 'test-token',
    competitions: [{ code: 'PL', tag: 'PL', name: 'Premier League', url: 'https://www.football-data.org/' }],
    sleepImpl: async (ms) => {
      sleepCalls.push(ms);
    },
    fetchImpl: async (url, init) => {
      assert.equal(init.headers['X-Auth-Token'], 'test-token');
      fdCallCount++;
      if (String(url).includes('status=FINISHED')) {
        return {
          ok: true,
          status: 200,
          headers: new Map([
            ['x-requests-available-minute', '1'],
            ['x-requestcounter-reset', '5'],
          ]),
          json: async () => ({
            matches: [
              {
                id: 5001,
                status: 'FINISHED',
                matchday: 16,
                utcDate: '2026-12-12T15:00:00Z',
                homeTeam: { shortName: 'Arsenal' },
                awayTeam: { shortName: 'Chelsea' },
                score: { fullTime: { home: 2, away: 1 }, halfTime: { home: 1, away: 0 } },
              },
            ],
          }),
        };
      }
      return {
        ok: true,
        status: 200,
        headers: new Map([['x-requests-available-minute', '9']]),
        json: async () => ({
          matches: [
            {
              id: 5002,
              status: 'SCHEDULED',
              matchday: 17,
              utcDate: '2026-12-19T17:30:00Z',
              homeTeam: { shortName: 'Liverpool' },
              awayTeam: { shortName: 'Man City' },
              score: { fullTime: { home: null, away: null } },
            },
          ],
        }),
      };
    },
    logger: { warn() {}, error() {}, info() {} },
  });
  assert.equal(fdCallCount, 2);
  assert.equal(sleepCalls.length, 1, 'Expected automatic rate-limit pacing sleep when remaining <= 1');
  assert.equal(fdRes.items.length, 2);
  assert.equal(fdRes.items[0].type, 'MATCH');

  // 4. Summarize English RSS into 1 crisp headline + up to 2 short plain sentences
  const sum = summarizeEnglishForTranslation(
    'AFCON 2025: CAS gives title back to Senegal - BBC Sport',
    'Senegal regained their Africa Cup of Nations title after winning an appeal at CAS against CAF following the final in January; Morocco announced it will review the ruling.'
  );
  assert.equal(sum.headline, 'AFCON 2025: CAS gives title back to Senegal');
  assert.ok(sum.lines.length >= 1 && sum.lines.length <= 2);
  assert.ok(sum.enSummary.length > 0);

  // 5. Lightweight score/digit guard triggers ONLY on score/digit mismatch
  assert.equal(checkScoreGuard('Arsenal beat Chelsea 2-1 in London.', 'ኣርሰናል ንቸልሲ 2-1 ስዒራታ።').needsRetry, false);
  assert.equal(checkScoreGuard('Arsenal beat Chelsea 2-1 in London.', 'ኣርሰናል ንቸልሲ ስዒራታ።').needsRetry, true);

  // 6. Wire candidate interleaving (MATCH + NEWS) with title dedup
  const mixed = selectWireCandidates([
    {
      articleId: 'm1',
      type: 'MATCH',
      tag: 'PL',
      enTitle: 'Arsenal beat Chelsea 2-1 in Premier League',
      publishedAt: new Date('2026-12-13T12:00:00Z'),
    },
    {
      articleId: 'r1',
      type: 'NEWS',
      tag: 'BBC',
      enTitle: 'Liverpool extend lead at top of Premier League table',
      publishedAt: new Date('2026-12-13T11:00:00Z'),
    },
    {
      articleId: 'r_dup',
      type: 'NEWS',
      tag: 'GDN',
      enTitle: 'Arsenal beat Chelsea 2-1 in Premier League clash',
      publishedAt: new Date('2026-12-13T11:30:00Z'),
    },
  ]);
  assert.equal(mixed.length, 2);
  assert.equal(mixed[0].type, 'MATCH');
  assert.equal(mixed[1].type, 'NEWS');
  assert.ok(titleJaccardOverlap('Arsenal beat Chelsea 2-1 in Premier League', 'Arsenal beat Chelsea 2-1 in Premier League clash') >= 0.5);

  // 7. Full runSportsFeedSync: MATCH + NEWS, score-mismatch auto-retry-once, ZERO drops, compact Firestore schema
  const sampleFootballRss = `<?xml version="1.0" encoding="UTF-8"?>
  <rss version="2.0"><channel>
    <item>
      <title>Real Madrid sign midfielder on 4-year deal</title>
      <description><![CDATA[<p>Real Madrid completed a 4-year contract in Madrid. The midfielder scored 8 goals last season.</p>]]></description>
      <link>https://www.bbc.com/sport/football/real-madrid-signing</link>
      <pubDate>Sun, 13 Dec 2026 09:00:00 GMT</pubDate>
    </item>
    <item>
      <title>Tour de France cycling route unveiled</title>
      <description>Cyclists will tackle mountain stages across France.</description>
      <link>https://www.france24.com/en/sport/cycling-route</link>
      <pubDate>Sun, 13 Dec 2026 08:00:00 GMT</pubDate>
    </item>
  </channel></rss>`;

  const parsedF24 = parseRssXml(sampleFootballRss, {
    id: 'f24',
    tag: 'F24',
    sourceName: 'France 24 Football',
    footballOnly: true,
    url: 'https://www.france24.com/en/sport/rss',
  });
  assert.equal(parsedF24.length, 1, 'Expected footballOnly feed to filter out non-football cycling item');
  assert.equal(parsedF24[0].type, 'NEWS');
  assert.equal(parsedF24[0].tag, 'F24');
  assert.equal(parsedF24[0].articleId, buildArticleId('https://www.bbc.com/sport/football/real-madrid-signing'));

  const mockDb = createMockDb();
  let llmCalls = 0;
  let droppedDigitOnce = false;

  const syncRes = await runSportsFeedSync({
    db: mockDb,
    env: {
      LLM_ENDPOINT_URL: 'https://demo.modal.run',
      LLM_API_KEY: 'tok',
      FOOTBALL_DATA_API_KEY: 'fd-tok',
    },
    competitions: [{ code: 'PL', tag: 'PL', name: 'Premier League', url: 'https://www.football-data.org/' }],
    feeds: [
      {
        id: 'f24',
        tag: 'F24',
        sourceName: 'France 24 Football',
        footballOnly: true,
        url: 'https://www.france24.com/en/sport/rss',
      },
    ],
    sleepImpl: async () => {},
    fetchImpl: async (url) => {
      const u = String(url);
      if (u.includes('api.football-data.org') && u.includes('FINISHED')) {
        return {
          ok: true,
          status: 200,
          headers: new Map([['x-requests-available-minute', '8']]),
          json: async () => ({
            matches: [
              {
                id: 9001,
                status: 'FINISHED',
                matchday: 16,
                utcDate: '2026-12-13T14:00:00Z',
                homeTeam: { shortName: 'Arsenal' },
                awayTeam: { shortName: 'Chelsea' },
                score: { fullTime: { home: 2, away: 1 }, halfTime: { home: 1, away: 0 } },
              },
            ],
          }),
        };
      }
      if (u.includes('api.football-data.org') && u.includes('SCHEDULED')) {
        return {
          ok: true,
          status: 200,
          headers: new Map([['x-requests-available-minute', '7']]),
          json: async () => ({ matches: [] }),
        };
      }
      return { ok: true, status: 200, text: async () => sampleFootballRss };
    },
    callUpstream: async ({ payload }) => {
      llmCalls++;
      const userMsg = payload.messages[1].content;
      assert.equal(
        userMsg.includes('Translate the following Tigrigna'),
        false,
        'Heavy TI->EN back-translation gate must remain removed'
      );
      // Simulate 1 dropped digit on first attempt to verify score-guard retry-once-then-publish
      if (userMsg.includes('scored 8 goals') && !userMsg.includes('keeping every score and number exact') && !droppedDigitOnce) {
        droppedDigitOnce = true;
        return { model: 'full100_sft_v4', reply: 'እቲ ተጻዋታይ ኣብ ዝሓለፈ ዓመት ሽቶታት ኣመዝጊቡ።' };
      }
      if (userMsg.includes('keeping every score and number exact')) {
        return { model: 'full100_sft_v4', reply: 'እቲ ተጻዋታይ ኣብ ዝሓለፈ ዓመት 8 ሽቶታት ኣመዝጊቡ።' };
      }
      if (userMsg.includes('4-year contract')) {
        return { model: 'full100_sft_v4', reply: 'ሪያል ማድሪድ ኣብ ማድሪድ ናይ 4 ዓመት ውዕል ፈሪሙ።' };
      }
      if (userMsg.includes('4-year deal')) {
        return { model: 'full100_sft_v4', reply: 'ሪያል ማድሪድ ናይ 4 ዓመት ውዕል ፈሪሙ' };
      }
      if (userMsg.includes('Arsenal beat Chelsea 2-1')) {
        return { model: 'full100_sft_v4', reply: 'ኣርሰናል ኣብ ፕሪምየር ሊግ ንቸልሲ 2-1 ስዒራታ' };
      }
      if (userMsg.includes('Arsenal defeated Chelsea 2-1')) {
        return { model: 'full100_sft_v4', reply: 'ኣርሰናል ብ13 ታሕሳስ 2026 ኣብ መበል 16 ሰሙን ፕሪምየር ሊግ ንቸልሲ 2-1 ስዒራታ።' };
      }
      if (userMsg.includes('Halftime score')) {
        return { model: 'full100_sft_v4', reply: 'ውጽኢት ቀዳማይ እብረ ኣርሰናል 1-0 ቸልሲ ነይሩ።' };
      }
      return { model: 'full100_sft_v4', reply: 'ዜና ኩዕሶ እግሪ።' };
    },
    logger: { warn() {}, error() {}, info() {} },
  });

  assert.equal(syncRes.ok, true);
  assert.equal(syncRes.matchFetched, 1);
  assert.equal(syncRes.newsFetched, 1);
  assert.equal(syncRes.translated, 2, 'Zero-drop: both MATCH and NEWS items must publish');
  assert.equal(syncRes.retried, 1, 'Expected 1 auto-retry on the simulated missing-digit attempt');
  assert.equal(syncRes.pending, 0);

  const savedDocs = [...mockDb.store.values()];
  assert.equal(savedDocs.length, 2);
  for (const d of savedDocs) {
    assert.ok(d.type === 'MATCH' || d.type === 'NEWS');
    assert.ok(d.tag && d.src && d.url);
    assert.equal(d.translationStatus, 'done');
    assert.ok(d.tiTitle.length > 0);
    assert.ok(d.tiSummary.length > 0);
    assert.ok(d.enTitle.length > 0);
    assert.ok(d.enSummary.length > 0);
    // Compact payload hygiene: no bloated legacy spotlight/draft arrays
    assert.equal('isEritreaSpotlight' in d, false);
    assert.equal('tiDraft' in d, false);
  }
  const madridDoc = savedDocs.find((d) => d.type === 'NEWS');
  assert.ok(madridDoc.tiSummary.includes('8'), 'Retry should restore the dropped digit 8');

  // Re-run deduplicates already published items cleanly
  const callsAfterRun1 = llmCalls;
  const run2 = await runSportsFeedSync({
    db: mockDb,
    env: { LLM_ENDPOINT_URL: 'https://demo.modal.run', LLM_API_KEY: 'tok' },
    feeds: [
      {
        id: 'f24',
        tag: 'F24',
        sourceName: 'France 24 Football',
        footballOnly: true,
        url: 'https://www.france24.com/en/sport/rss',
      },
    ],
    fetchImpl: async () => ({ ok: true, status: 200, text: async () => sampleFootballRss }),
    callUpstream: async () => {
      throw new Error('Should not re-translate existing done article');
    },
    logger: { warn() {}, error() {}, info() {} },
  });
  assert.equal(run2.processed, 0);
  assert.equal(llmCalls, callsAfterRun1);

  // 8. Graceful offline/sleeping GPU fallback stores `translationStatus: 'pending'`
  const offlineDb = createMockDb();
  const offlineRun = await runSportsFeedSync({
    db: offlineDb,
    env: { LLM_ENDPOINT_URL: 'https://sleeping.modal.run', LLM_API_KEY: 'tok' },
    feeds: [
      {
        id: 'f24',
        tag: 'F24',
        sourceName: 'France 24 Football',
        footballOnly: true,
        url: 'https://www.france24.com/en/sport/rss',
      },
    ],
    fetchImpl: async () => ({ ok: true, status: 200, text: async () => sampleFootballRss }),
    callUpstream: async () => {
      const err = new Error('GPU sleeping');
      err.httpStatus = 503;
      throw err;
    },
    logger: { warn() {}, error() {}, info() {} },
  });
  assert.equal(offlineRun.created, 1);
  assert.equal(offlineRun.pending, 1);
  assert.equal(offlineRun.gpuOffline, true);

  for (const [id, doc] of offlineDb.store.entries()) {
    const ser = serializeArticleDoc(id, doc);
    assert.equal(ser.translationStatus, 'pending');
    assert.equal(ser.type, 'NEWS');
    assert.equal(ser.tag, 'F24');
  }

  console.log('ALL LEON // FOOTBALL WIRE pipeline unit checks PASSED (8/8).');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
