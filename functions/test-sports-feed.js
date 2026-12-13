'use strict';

const assert = require('node:assert/strict');
const {
  SPORTS_RSS_FEEDS,
  FOOTBALL_DATA_COMPETITIONS,
  canonicalizeUrl,
  buildArticleId,
  stripHtmlToSnippet,
  scrubRssSnippetBylines,
  titleJaccardOverlap,
  summarizeEnglishForTranslation,
  buildFootballDataBrief,
  fetchFootballDataItems,
  checkLightweightGuard,
  selectRoundRobinCandidates,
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
  // 1. Football-only RSS feeds (zero cycling / athletics feeds)
  assert.ok(SPORTS_RSS_FEEDS.length >= 3);
  for (const f of SPORTS_RSS_FEEDS) {
    assert.equal(f.category, 'football', `Expected football-only feed, got ${f.id}:${f.category}`);
    assert.equal(/cycling|athletics/i.test(f.id), false);
  }
  assert.ok(FOOTBALL_DATA_COMPETITIONS.some((c) => c.code === 'PL'));
  assert.ok(FOOTBALL_DATA_COMPETITIONS.some((c) => c.code === 'CL'));

  // 2. URL canonicalization, byline scrubbing, and Football topic filter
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

  // 3. Structured football-data.org v4 match brief generation & rate-limit header pacing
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
    { code: 'PL', name: 'Premier League', url: 'https://www.football-data.org/' }
  );
  assert.equal(finBrief.category, 'football');
  assert.equal(finBrief.sourceType, 'football-data');
  assert.ok(finBrief.enTitle.includes('Arsenal beat Chelsea 2-1'));
  assert.equal(finBrief.summaryBullets.length, 3);
  assert.ok(finBrief.summaryBullets[2].includes('Bukayo Saka (34\')'));
  assert.ok(finBrief.enSummary.includes('• '));

  const sleepCalls = [];
  let fdCallCount = 0;
  const fdRes = await fetchFootballDataItems({
    apiKey: 'test-token',
    competitions: [{ code: 'PL', name: 'Premier League', url: 'https://www.football-data.org/' }],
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
  assert.equal(sleepCalls.length, 1, 'Expected automatic pacing sleep when x-requests-available-minute <= 1');
  assert.equal(fdRes.items.length, 2);
  assert.equal(fdRes.items[0].sourceType, 'football-data');

  // 4. Summarize -> Translate -> Publish (zero upfront drops + clause splitting)
  const sum = summarizeEnglishForTranslation(
    'AFCON 2025: CAS gives title back to Senegal - BBC Sport',
    'Senegal regained their Africa Cup of Nations title after winning an appeal at CAS against CAF following the final in January; Morocco announced it will review the ruling.'
  );
  assert.equal(sum.headline, 'AFCON 2025: CAS gives title back to Senegal');
  assert.ok(sum.bullets.length >= 2 && sum.bullets.length <= 3);
  assert.ok(sum.enSummary.includes(sum.headline));

  // 5. Lightweight guard triggers ONLY on score/digit mismatch or unmentioned `ኤርትራ` prior
  assert.equal(checkLightweightGuard('Arsenal beat Chelsea 2-1 in London.', 'ኣርሰናል ንቸልሲ 2-1 ስዒራታ።').needsRetry, false);
  assert.equal(checkLightweightGuard('Arsenal beat Chelsea 2-1 in London.', 'ኣርሰናል ንቸልሲ ስዒራታ።').scoreMismatch, true);
  assert.equal(
    checkLightweightGuard('Arsenal beat Chelsea 2-1 in London.', 'ኣብ ኤርትራ ኣርሰናል ንቸልሲ 2-1 ስዒራታ።').unmentionedEritrea,
    true
  );

  // 6. Interleaving structured football-data + Football RSS with title dedup
  const mixed = selectRoundRobinCandidates([
    {
      articleId: 'm1',
      sourceType: 'football-data',
      enTitle: 'Arsenal beat Chelsea 2-1 in Premier League',
      publishedAt: new Date('2026-12-13T12:00:00Z'),
    },
    {
      articleId: 'r1',
      sourceType: 'rss',
      enTitle: 'Liverpool extend lead at top of Premier League table',
      publishedAt: new Date('2026-12-13T11:00:00Z'),
    },
    {
      articleId: 'r_dup',
      sourceType: 'rss',
      enTitle: 'Arsenal beat Chelsea 2-1 in Premier League clash',
      publishedAt: new Date('2026-12-13T11:30:00Z'),
    },
  ]);
  assert.equal(mixed.length, 2);
  assert.equal(mixed[0].sourceType, 'football-data');
  assert.equal(mixed[1].sourceType, 'rss');
  assert.ok(titleJaccardOverlap('Arsenal beat Chelsea 2-1 in Premier League', 'Arsenal beat Chelsea 2-1 in Premier League clash') >= 0.5);

  // 7. Full runSportsFeedSync: football-data + football RSS, auto-retry-once, ZERO drops (all published 'done')
  const sampleFootballRss = `<?xml version="1.0" encoding="UTF-8"?>
  <rss version="2.0"><channel>
    <item>
      <title>Real Madrid sign new midfielder ahead of La Liga restart</title>
      <description><![CDATA[<p>Real Madrid completed a 4-year deal in Madrid. The midfielder scored 8 goals last season.</p>]]></description>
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
    id: 'france24_football',
    sourceName: 'France 24 Football',
    category: 'football',
    footballOnly: true,
  });
  assert.equal(parsedF24.length, 1, 'Expected france24_football to filter out non-football cycling item');
  assert.equal(parsedF24[0].articleId, buildArticleId('https://www.bbc.com/sport/football/real-madrid-signing'));

  const mockDb = createMockDb();
  let llmCalls = 0;
  let injectedEritreaOnce = false;

  const syncRes = await runSportsFeedSync({
    db: mockDb,
    env: {
      LLM_ENDPOINT_URL: 'https://demo.modal.run',
      LLM_API_KEY: 'tok',
      FOOTBALL_DATA_API_KEY: 'fd-tok',
    },
    competitions: [{ code: 'PL', name: 'Premier League', url: 'https://www.football-data.org/' }],
    feeds: [
      {
        id: 'france24_football',
        sourceName: 'France 24 Football',
        category: 'football',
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
        'Heavy TI->EN back-translation gate must be removed'
      );
      // Simulate 1 bad first attempt injecting `ኤርትራ` on Real Madrid to verify auto-retry-once-then-publish!
      if (userMsg.includes('Real Madrid completed a 4-year deal') && !userMsg.includes('Do NOT mention Eritrea') && !injectedEritreaOnce) {
        injectedEritreaOnce = true;
        return { model: 'full100_sft_v4', reply: 'ሪያል ማድሪድ ኣብ ኤርትራ ናይ 4 ዓመት ውዕል ፈሪሙ።' };
      }
      if (userMsg.includes('Do NOT mention Eritrea')) {
        return { model: 'full100_sft_v4', reply: 'ሪያል ማድሪድ ኣብ ማድሪድ ናይ 4 ዓመት ውዕል ፈሪሙ።' };
      }
      if (userMsg.includes('Arsenal beat Chelsea 2-1')) {
        return { model: 'full100_sft_v4', reply: 'ኣርሰናል ኣብ ፕሪምየር ሊግ ንቸልሲ 2-1 ስዒራታ' };
      }
      if (userMsg.includes('Arsenal defeated Chelsea 2-1')) {
        return { model: 'full100_sft_v4', reply: 'ኣርሰናል ብ13 ታሕሳስ 2026 ኣብ መበል 16 ሰሙን ፕሪምየር ሊግ ንቸልሲ 2-1 ስዒራታ።' };
      }
      if (userMsg.includes('halftime score')) {
        return { model: 'full100_sft_v4', reply: 'ውጽኢት ቀዳማይ እብረ ኣርሰናል 1-0 ቸልሲ ነይሩ።' };
      }
      if (userMsg.includes('three points')) {
        return { model: 'full100_sft_v4', reply: 'ኣርሰናል ኣብ ሰንጠረዥ ፕሪምየር ሊግ 3 ነጥቢ ሓፊሳ።' };
      }
      if (userMsg.includes('scored 8 goals')) {
        return { model: 'full100_sft_v4', reply: 'እቲ ተጻዋታይ ኣብ ዝሓለፈ ዓመት 8 ሽቶታት ኣመዝጊቡ።' };
      }
      return { model: 'full100_sft_v4', reply: 'ሪያል ማድሪድ ሓድሽ ተጻዋታይ ፈሪሙ' };
    },
    logger: { warn() {}, error() {}, info() {} },
  });

  assert.equal(syncRes.ok, true);
  assert.equal(syncRes.footballDataFetched, 1);
  assert.equal(syncRes.rssFetched, 1);
  assert.equal(syncRes.translated, 2, 'Zero-drop: both football-data and RSS articles must publish');
  assert.equal(syncRes.retried, 1, 'Expected 1 auto-retry on the simulated Eritrea-prior injection');
  assert.equal(syncRes.pending, 0);

  const savedDocs = [...mockDb.store.values()];
  assert.equal(savedDocs.length, 2);
  for (const d of savedDocs) {
    assert.equal(d.category, 'football');
    assert.equal(d.translationStatus, 'done');
    assert.ok(d.enSummary.length > 0, 'enSummary must be stored for visibility');
    assert.ok(d.tiDraft.length > 0, 'tiDraft must be stored for visibility');
    assert.ok(d.tiTitle.length > 0);
    assert.ok(d.tiBrief.length >= 2);
  }
  const madridDoc = savedDocs.find((d) => d.sourceType === 'rss');
  assert.equal(madridDoc.retryTriggered, true);
  assert.equal(madridDoc.tiBrief[0].includes('ኤርትራ'), false, 'Retry should replace the unmentioned Eritrea prior');

  // Re-run deduplicates already published items cleanly
  const callsAfterRun1 = llmCalls;
  const run2 = await runSportsFeedSync({
    db: mockDb,
    env: { LLM_ENDPOINT_URL: 'https://demo.modal.run', LLM_API_KEY: 'tok' },
    feeds: [
      {
        id: 'france24_football',
        sourceName: 'France 24 Football',
        category: 'football',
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
        id: 'france24_football',
        sourceName: 'France 24 Football',
        category: 'football',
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
    assert.equal(ser.category, 'football');
    assert.equal(ser.sourceType, 'rss');
  }

  console.log('ALL LEON Sports Football-Only pipeline unit checks PASSED (8/8).');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
