'use strict';

const assert = require('node:assert/strict');
const {
  MAX_NEW_ARTICLES_PER_RUN,
  MAX_ALLOWED_ARTICLES_PER_RUN,
  FOOTBALL_DATA_SITE_URL,
  DEFAULT_OPML_PATH,
  FOOTBALL_DATA_COMPETITIONS,
  DEFAULT_FOOTBALL_FEEDS,
  SPORTS_RSS_FEEDS,
  MATCH_STRICT_TRANSLATOR_SYSTEM_PROMPT,
  translateLeagueLabel,
  translateStatusLabel,
  translateClubName,
  normalizeAttributionUrl,
  canonicalizeUrl,
  buildArticleId,
  deriveShortTag,
  parseOpmlXml,
  loadConfiguredFeeds,
  stripHtmlToSnippet,
  scrubRssSnippetBylines,
  titleJaccardOverlap,
  summarizeEnglishForTranslation,
  normalizeScoreboardMatch,
  fetchScoreboardSnapshot,
  syncScoreboardSnapshot,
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
  const collections = new Map();
  const getCol = (name) => {
    if (!collections.has(name)) collections.set(name, new Map());
    return collections.get(name);
  };
  return {
    collections,
    store: getCol('articles'),
    scoreboardStore: getCol('scoreboard'),
    collection() {
      return {
        doc() {
          return {
            collection(subName) {
              const map = getCol(subName);
              return {
                doc(id) {
                  return {
                    async get() {
                      const data = map.get(id);
                      return {
                        exists: data !== undefined,
                        data: () => data,
                      };
                    },
                    async set(payload, opts) {
                      const prev = opts && opts.merge ? map.get(id) || {} : {};
                      map.set(id, { ...prev, ...payload });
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
  // 1. Capacity constants, Feedly OPML parser & live config/feeds.opml loader
  assert.equal(MAX_NEW_ARTICLES_PER_RUN, 25);
  assert.equal(MAX_ALLOWED_ARTICLES_PER_RUN, 40);
  assert.equal(FOOTBALL_DATA_SITE_URL, 'https://www.football-data.org/');

  const sampleOpml = `<?xml version="1.0" encoding="UTF-8"?>
  <opml version="1.0"><body>
    <outline text="Football" title="Football">
      <outline type="rss" text="BBC Sport Football" title="BBC" xmlUrl="https://feeds.bbci.co.uk/sport/football/rss.xml"/>
      <outline type="rss" text="Pro Football Rumors" title="Pro Football Rumors" xmlUrl="https://www.profootballrumors.com/feed"/>
      <outline type="rss" text="Guardian Football YouTube" title="Guardian Football YouTube" xmlUrl="https://www.youtube.com/feeds/videos.xml?channel_id=123"/>
      <outline type="rss" text="Arseblog Arsecast Podcast" title="Arseblog Arsecast" xmlUrl="https://arseblog.com/arsecast/feed/"/>
      <outline type="rss" text="The Guardian Football" title="GDN" xmlUrl="https://www.theguardian.com/football/rss"/>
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

  // 2. Attribution URL normalization & Canonical TI/EN glossary mapping
  assert.equal(
    normalizeAttributionUrl('https://api.football-data.org/v4/competitions/PL/matches', false),
    'https://www.football-data.org/'
  );
  assert.equal(normalizeAttributionUrl('football-data://PL/5001', true), 'https://www.football-data.org/');
  assert.equal(
    normalizeAttributionUrl('https://www.bbc.com/sport/football/articles/abc', false),
    'https://www.bbc.com/sport/football/articles/abc'
  );
  assert.equal(translateLeagueLabel('PL', 'ti'), 'ፕሪምየር ሊግ');
  assert.equal(translateLeagueLabel('CL', 'ti'), 'ሻምፕዮንስ ሊግ');
  assert.equal(translateLeagueLabel('PD', 'en'), 'La Liga');
  assert.equal(translateStatusLabel('FINISHED', 'ti'), 'ውጽኢት');
  assert.equal(translateStatusLabel('IN_PLAY', 'ti'), 'ቀጥታ');
  assert.equal(translateStatusLabel('TIMED', 'ti'), 'ቀጻሊ');
  assert.equal(translateStatusLabel('FINISHED', 'en'), 'FT');
  assert.equal(translateClubName('Arsenal FC', 'ti'), 'ኣርሰናል');
  assert.equal(translateClubName('Real Madrid', 'ti'), 'ሪያል ማድሪድ');
  assert.equal(translateClubName('FC Unmapped United', 'ti'), 'FC Unmapped United');
  assert.equal(translateClubName('Arsenal', 'en'), 'Arsenal');

  // 3. URL canonicalization, byline scrubbing, HTML cleanup, and richer 3-4 sentence NEWS summaries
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

  const richNews = summarizeEnglishForTranslation(
    'PSG go 11 points clear in Ligue 1 - France 24',
    'Paris Saint-Germain won 3-0 in the derby on Sunday evening. Ousmane Dembele opened the scoring in the 19th minute. Bradley Barcola added a second goal before halftime. The victory leaves PSG eleven points ahead at the top of Ligue 1. Extra fifth sentence should be trimmed.'
  );
  assert.equal(richNews.headline, 'PSG go 11 points clear in Ligue 1');
  assert.equal(richNews.lines.length, 4, 'Expected 3-4 informative plain sentences for NEWS briefs');
  assert.ok(richNews.enSummary.includes('19th minute'));
  assert.equal(richNews.enSummary.includes('Extra fifth sentence'), false);

  // 4. Structured 2-3 sentence football-data.org MATCH brief + attribution URL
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
    { code: 'PL', tag: 'PL', name: 'Premier League', url: 'https://api.football-data.org/v4/competitions/PL' }
  );
  assert.equal(finBrief.type, 'MATCH');
  assert.equal(finBrief.tag, 'PL');
  assert.equal(finBrief.src, 'Premier League');
  assert.equal(finBrief.url, 'https://www.football-data.org/', 'MATCH url must always point to football-data.org homepage');
  assert.equal(finBrief.summaryLines.length, 3, 'Expected 2-3 informative sentences for MATCH briefs');
  assert.ok(finBrief.summaryLines[1].includes("Bukayo Saka (34')"));
  assert.ok(finBrief.summaryLines[2].includes('halftime score'));

  // 5. Structured Scoreboard Snapshot (`/v4/matches`, past 4 days FINISHED + next 5 days fixtures, $0 GPU)
  const sampleRawMatchFin = {
    id: 7001,
    competition: { code: 'PL' },
    utcDate: '2026-12-13T16:30:00Z',
    status: 'FINISHED',
    matchday: 16,
    homeTeam: { shortName: 'Arsenal' },
    awayTeam: { shortName: 'Chelsea' },
    score: { fullTime: { home: 2, away: 1 }, halfTime: { home: 1, away: 0 } },
  };
  const normM = normalizeScoreboardMatch(sampleRawMatchFin);
  assert.deepEqual(Object.keys(normM).sort(), [
    'away', 'awayScore', 'comp', 'home', 'homeScore', 'htAway', 'htHome', 'id', 'matchday', 'status', 'utcDate',
  ]);
  assert.equal(normM.homeScore, 2);
  assert.equal(normM.htHome, 1);

  const sbSleepCalls = [];
  const sbUrls = [];
  const sbDb = createMockDb();
  const sbRes = await syncScoreboardSnapshot({
    db: sbDb,
    apiKey: 'fd-secret',
    now: new Date('2026-12-14T10:00:00Z'),
    sleepImpl: async (ms) => sbSleepCalls.push(ms),
    fetchImpl: async (url, init) => {
      assert.equal(init.headers['X-Auth-Token'], 'fd-secret');
      sbUrls.push(String(url));
      if (String(url).includes('status=FINISHED')) {
        return {
          ok: true,
          status: 200,
          headers: new Map([
            ['x-requests-available-minute', '1'],
            ['x-requestcounter-reset', '4'],
          ]),
          json: async () => ({ matches: [sampleRawMatchFin] }),
        };
      }
      return {
        ok: true,
        status: 200,
        headers: new Map([['x-requests-available-minute', '9']]),
        json: async () => ({
          matches: [
            {
              id: 7002,
              competition: { code: 'CL' },
              utcDate: '2026-12-16T20:00:00Z',
              status: 'TIMED',
              matchday: 6,
              homeTeam: { shortName: 'Real Madrid' },
              awayTeam: { shortName: 'Bayern' },
              score: { fullTime: { home: null, away: null } },
            },
            {
              id: 7003,
              competition: { code: 'PL' },
              utcDate: '2026-12-14T10:00:00Z',
              status: 'IN_PLAY',
              matchday: 16,
              homeTeam: { shortName: 'Liverpool' },
              awayTeam: { shortName: 'Man City' },
              score: { fullTime: { home: 1, away: 1 } },
            },
          ],
        }),
      };
    },
    logger: { warn() {}, error() {}, info() {} },
  });

  assert.equal(sbRes.ok, true);
  assert.equal(sbRes.written, true);
  assert.equal(sbRes.resultsCount, 1);
  assert.equal(sbRes.fixturesCount, 2);
  assert.ok(sbRes.bytes > 0 && sbRes.bytes < 10000);
  assert.equal(sbSleepCalls.length, 1, 'Scoreboard fetcher must honor x-requests-available-minute pacing');
  assert.ok(sbUrls[0].includes('dateFrom=2026-12-10&dateTo=2026-12-14&status=FINISHED'));
  assert.ok(sbUrls[1].includes('dateFrom=2026-12-14&dateTo=2026-12-19'));

  const savedSb = sbDb.scoreboardStore.get('latest');
  assert.ok(savedSb);
  assert.equal(savedSb.sourceUrl, 'https://www.football-data.org/');
  assert.equal(savedSb.fixtures[0].status, 'IN_PLAY', 'Live matches should sort first in fixtures');

  // 6. Rate-limit pacing on competition match fetcher + score guard + candidate interleaving
  const fdSleepCalls = [];
  const fdItemsRes = await fetchFootballDataItems({
    apiKey: 'test-token',
    competitions: [{ code: 'PL', tag: 'PL', name: 'Premier League', url: FOOTBALL_DATA_SITE_URL }],
    sleepImpl: async (ms) => fdSleepCalls.push(ms),
    fetchImpl: async (url) => ({
      ok: true,
      status: 200,
      headers: new Map([['x-requests-available-minute', String(url).includes('FINISHED') ? '1' : '9']]),
      json: async () => ({
        matches: String(url).includes('FINISHED')
          ? [sampleRawMatchFin]
          : [],
      }),
    }),
    logger: { warn() {}, error() {}, info() {} },
  });
  assert.equal(fdSleepCalls.length, 1);
  assert.equal(fdItemsRes.items.length, 1);
  assert.equal(checkScoreGuard('Arsenal beat Chelsea 2-1 in London.', 'ኣርሰናል ንቸልሲ 2-1 ስዒራታ።').needsRetry, false);
  assert.equal(checkScoreGuard('Arsenal beat Chelsea 2-1 in London.', 'ኣርሰናል ንቸልሲ ስዒራታ።').needsRetry, true);

  const mixed = selectWireCandidates([
    { articleId: 'm1', type: 'MATCH', tag: 'PL', enTitle: 'Arsenal beat Chelsea 2-1 in Premier League', publishedAt: new Date('2026-12-13T12:00:00Z') },
    { articleId: 'r1', type: 'NEWS', tag: 'BBC', enTitle: 'Liverpool extend lead at top of Premier League table', publishedAt: new Date('2026-12-13T11:00:00Z') },
    { articleId: 'r_dup', type: 'NEWS', tag: 'GDN', enTitle: 'Arsenal beat Chelsea 2-1 in Premier League clash', publishedAt: new Date('2026-12-13T11:30:00Z') },
  ]);
  assert.equal(mixed.length, 2);
  assert.ok(titleJaccardOverlap('Arsenal beat Chelsea 2-1 in Premier League', 'Arsenal beat Chelsea 2-1 in Premier League clash') >= 0.5);

  // 7. Full runSportsFeedSync: scoreboard + MATCH (anti-stadium rule!) + richer NEWS + score-guard 1-retry + zero-drop
  const sampleFootballRss = `<?xml version="1.0" encoding="UTF-8"?>
  <rss version="2.0"><channel>
    <item>
      <title>Real Madrid sign midfielder on 4-year deal</title>
      <description><![CDATA[<p>Real Madrid completed a 4-year contract in Madrid. The midfielder scored 8 goals last season. Club officials praised his versatility in midfield. He will join first-team training on Monday.</p>]]></description>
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
  assert.equal(parsedF24.length, 1);
  assert.equal(parsedF24[0].summaryLines.length, 4, 'RSS parser should preserve up to 4 informative sentences');
  assert.equal(parsedF24[0].articleId, buildArticleId('https://www.bbc.com/sport/football/real-madrid-signing'));

  const mockDb = createMockDb();
  let llmCalls = 0;
  let droppedDigitOnce = false;
  let sawMatchAntiStadiumRule = false;

  const syncRes = await runSportsFeedSync({
    db: mockDb,
    env: {
      LLM_ENDPOINT_URL: 'https://demo.modal.run',
      LLM_API_KEY: 'tok',
      FOOTBALL_DATA_API_KEY: 'fd-tok',
    },
    now: new Date('2026-12-14T10:00:00Z'),
    competitions: [{ code: 'PL', tag: 'PL', name: 'Premier League', url: FOOTBALL_DATA_SITE_URL }],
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
      if (u.includes('/v4/matches?dateFrom=') && u.includes('FINISHED')) {
        return { ok: true, status: 200, headers: new Map([['x-requests-available-minute', '9']]), json: async () => ({ matches: [sampleRawMatchFin] }) };
      }
      if (u.includes('/v4/matches?dateFrom=')) {
        return { ok: true, status: 200, headers: new Map([['x-requests-available-minute', '8']]), json: async () => ({ matches: [] }) };
      }
      if (u.includes('competitions/PL/matches?status=FINISHED')) {
        return { ok: true, status: 200, headers: new Map([['x-requests-available-minute', '7']]), json: async () => ({ matches: [sampleRawMatchFin] }) };
      }
      if (u.includes('competitions/PL/matches?status=SCHEDULED')) {
        return { ok: true, status: 200, headers: new Map([['x-requests-available-minute', '6']]), json: async () => ({ matches: [] }) };
      }
      return { ok: true, status: 200, text: async () => sampleFootballRss };
    },
    callUpstream: async ({ payload }) => {
      llmCalls++;
      const sysMsg = payload.messages[0].content;
      const userMsg = payload.messages[1].content;
      if (sysMsg === MATCH_STRICT_TRANSLATOR_SYSTEM_PROMPT && userMsg.includes('Do NOT invent stadium names')) {
        sawMatchAntiStadiumRule = true;
      }
      if (userMsg.includes('scored 8 goals') && !userMsg.includes('keeping every score and number exact') && !droppedDigitOnce) {
        droppedDigitOnce = true;
        return { model: 'full100_sft_v4', reply: 'እቲ ተጻዋታይ ኣብ ዝሓለፈ ዓመት ሽቶታት ኣመዝጊቡ።' };
      }
      if (userMsg.includes('keeping every score and number exact')) {
        return { model: 'full100_sft_v4', reply: 'እቲ ተጻዋታይ ኣብ ዝሓለፈ ዓመት 8 ሽቶታት ኣመዝጊቡ።' };
      }
      if (userMsg.includes('4-year contract')) return { model: 'full100_sft_v4', reply: 'ሪያል ማድሪድ ኣብ ማድሪድ ናይ 4 ዓመት ውዕል ፈሪሙ።' };
      if (userMsg.includes('4-year deal')) return { model: 'full100_sft_v4', reply: 'ሪያል ማድሪድ ናይ 4 ዓመት ውዕል ፈሪሙ' };
      if (userMsg.includes('versatility')) return { model: 'full100_sft_v4', reply: 'ሰበ-ስልጣን እታ ክለብ ንብቕዓቱ ኣብ ማእከል ሜዳ ንኢዶም።' };
      if (userMsg.includes('first-team training')) return { model: 'full100_sft_v4', reply: 'ሰኑይ ምስ ቀዳመይቲ ጋንታ ልምምድ ክጅምር እዩ።' };
      if (userMsg.includes('Arsenal beat Chelsea 2-1')) return { model: 'full100_sft_v4', reply: 'ኣርሰናል ኣብ ፕሪምየር ሊግ ንቸልሲ 2-1 ስዒራታ' };
      if (userMsg.includes('Arsenal defeated Chelsea 2-1')) return { model: 'full100_sft_v4', reply: 'ኣርሰናል ብ13 ታሕሳስ 2026 ኣብ መበል 16 ሰሙን ፕሪምየር ሊግ ንቸልሲ 2-1 ስዒራታ።' };
      if (userMsg.includes('halftime score')) return { model: 'full100_sft_v4', reply: 'ውጽኢት ቀዳማይ እብረ ኣርሰናል 1-0 ቸልሲ ነይሩ።' };
      if (userMsg.includes('three points')) return { model: 'full100_sft_v4', reply: 'ኣርሰናል ኣብ መበል 16 ሰሙን ፕሪምየር ሊግ 3 ነጥቢ ሓፊሳ።' };
      return { model: 'full100_sft_v4', reply: 'ዜና ኩዕሶ እግሪ።' };
    },
    logger: { warn() {}, error() {}, info() {} },
  });

  assert.equal(syncRes.ok, true);
  assert.equal(syncRes.scoreboard.written, true);
  assert.equal(syncRes.scoreboard.resultsCount, 1);
  assert.equal(sawMatchAntiStadiumRule, true, 'MATCH briefs must include explicit anti-stadium invention guard');
  assert.equal(syncRes.translated, 2);
  assert.equal(syncRes.retried, 1);

  const savedDocs = [...mockDb.store.values()];
  assert.equal(savedDocs.length, 2);
  const matchDoc = savedDocs.find((d) => d.type === 'MATCH');
  const newsDoc = savedDocs.find((d) => d.type === 'NEWS');
  assert.equal(matchDoc.url, 'https://www.football-data.org/');
  assert.ok(newsDoc.tiSummary.includes('8'), 'Retry should restore dropped digit 8');
  assert.ok(newsDoc.tiSummary.includes('ልምምድ'), 'Richer 4-sentence NEWS summary should be preserved');

  // Re-run deduplicates already published articles cleanly
  const callsAfterRun1 = llmCalls;
  const run2 = await runSportsFeedSync({
    db: mockDb,
    env: { LLM_ENDPOINT_URL: 'https://demo.modal.run', LLM_API_KEY: 'tok' },
    feeds: [{ id: 'f24', tag: 'F24', sourceName: 'France 24 Football', footballOnly: true, url: 'https://www.france24.com/en/sport/rss' }],
    fetchImpl: async () => ({ ok: true, status: 200, text: async () => sampleFootballRss }),
    callUpstream: async () => {
      throw new Error('Should not re-translate existing done article');
    },
    logger: { warn() {}, error() {}, info() {} },
  });
  assert.equal(run2.processed, 0);
  assert.equal(llmCalls, callsAfterRun1);

  // 8. Graceful offline GPU fallback + legacy API URL rewrite in serializeArticleDoc
  const offlineDb = createMockDb();
  const offlineRun = await runSportsFeedSync({
    db: offlineDb,
    env: { LLM_ENDPOINT_URL: 'https://sleeping.modal.run', LLM_API_KEY: 'tok' },
    feeds: [{ id: 'f24', tag: 'F24', sourceName: 'France 24 Football', footballOnly: true, url: 'https://www.france24.com/en/sport/rss' }],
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

  const serLegacy = serializeArticleDoc('legacy1', {
    sourceType: 'football-data',
    sourceUrl: 'https://api.football-data.org/v4/competitions/PL/matches',
    tiTitle: 'ኣርሰናል',
    tiBrief: ['መስመር 1።', 'መስመር 2።'],
    translationStatus: 'done',
  });
  assert.equal(serLegacy.type, 'MATCH');
  assert.equal(serLegacy.url, 'https://www.football-data.org/');
  assert.equal(serLegacy.tiSummary, 'መስመር 1። መስመር 2።');

  console.log('ALL LEON FOOTBALL pipeline & scoreboard unit checks PASSED (8/8).');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
