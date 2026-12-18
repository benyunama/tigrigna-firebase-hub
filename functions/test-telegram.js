'use strict';

const assert = require('node:assert/strict');
const {
  normalizeTelegramChatId,
  resolveTelegramConfig,
  formatTelegramPostHtml,
  evaluateTelegramCandidate,
  selectTelegramCandidates,
  sendTelegramMessage,
  publishArticlesToTelegram,
  checkAndNotifyDeadManSwitch,
} = require('./telegram-publisher');

function createMockFirestore(initialArticles = {}, initialInternal = {}) {
  const collections = new Map([
    ['articles', new Map(Object.entries(initialArticles))],
    ['internal', new Map(Object.entries(initialInternal))],
  ]);

  const getCol = (name) => {
    if (!collections.has(name)) collections.set(name, new Map());
    return collections.get(name);
  };

  return {
    collections,
    collection() {
      return {
        doc() {
          return {
            collection(subName) {
              const map = getCol(subName);
              const makeDocs = (entries) =>
                entries.map(([id, data]) => ({
                  id,
                  exists: true,
                  data: () => ({ ...data }),
                }));
              return {
                orderBy(field, dir = 'asc') {
                  const sorted = [...map.entries()].sort((a, b) => {
                    const av = Date.parse(a[1]?.[field] || 0) || 0;
                    const bv = Date.parse(b[1]?.[field] || 0) || 0;
                    return dir === 'desc' ? bv - av : av - bv;
                  });
                  return {
                    limit(n) {
                      return {
                        async get() {
                          return { docs: makeDocs(sorted.slice(0, n)) };
                        },
                      };
                    },
                  };
                },
                async get() {
                  return { docs: makeDocs([...map.entries()]) };
                },
                doc(id) {
                  return {
                    async get() {
                      const val = map.get(id);
                      return { exists: val !== undefined, data: () => (val ? { ...val } : undefined) };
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

async function runTests() {
  const now = new Date('2026-12-16T12:00:00.000Z');
  const recentIso = (minsAgo) => new Date(now.getTime() - minsAgo * 60 * 1000).toISOString();
  const noopLogger = { info() {}, warn() {}, error() {} };
  const noSleep = async () => {};

  // 1. Env parsing & chat ID normalization + high default cap (50 / all)
  assert.equal(normalizeTelegramChatId('  "-1001234567890"  '), '-1001234567890');
  assert.equal(normalizeTelegramChatId(" '@leonfootball' "), '@leonfootball');
  assert.equal(normalizeTelegramChatId('https://t.me/LeonFootball_TI/'), '@LeonFootball_TI');
  assert.equal(normalizeTelegramChatId('t.me/leon_wire'), '@leon_wire');

  const defaultCfg = resolveTelegramConfig({});
  assert.equal(defaultCfg.maxPostsPerRun, 50);
  assert.equal(resolveTelegramConfig({ MAX_TELEGRAM_POSTS_PER_RUN: 'all' }).maxPostsPerRun, 100);

  const cfg = resolveTelegramConfig({
    TELEGRAM_BOT_TOKEN: ' "123456:ABC-DEF" ',
    TELEGRAM_CHANNEL_ID: ' -1009988776655 ',
    TELEGRAM_ADMIN_CHAT_ID: ' 987654321 ',
    MAX_TELEGRAM_POSTS_PER_RUN: '4',
  });
  assert.equal(cfg.botToken, '123456:ABC-DEF');
  assert.equal(cfg.channelId, '-1009988776655');
  assert.equal(cfg.adminChatId, '987654321');
  assert.equal(cfg.maxPostsPerRun, 4);
  assert.equal(cfg.channelIdLabel, 'numeric(-100...655)');
  console.log('PASS [1/6] Env trimming, numeric -100 IDs, all-posts default cap (50), and @handle/t.me normalization');

  // 2. Critic & freshness gating + 2:1 NEWS:MATCH selection + chronological post order
  const validTi = 'ኣርሰናል ንማንቸስተር ሲቲ 2ብ1 ስዒራ ንሰሌዳ ፕሪምየር ሊግ ትመርሕ ኣላ። ቡካዮ ሳካ ኣብ ካልኣይ እብረ ሸቶ ኣመዝጊቡ ኣሎ።';
  const candidates = [
    { id: 'already', type: 'NEWS', tag: 'BBC', translationStatus: 'done', tiBody: validTi, publishedAt: recentIso(5), telegramPostedAt: recentIso(2) },
    { id: 'pending', type: 'NEWS', tag: 'BBC', translationStatus: 'pending', tiBody: '', publishedAt: recentIso(5) },
    { id: 'stale', type: 'NEWS', tag: 'BBC', translationStatus: 'done', tiBody: validTi, publishedAt: recentIso(60 * 60) },
    {
      id: 'bad_ages',
      type: 'NEWS',
      tag: 'SKY',
      translationStatus: 'done',
      tiBody: 'ኣጥቃዓይ ኣርሰናል ወዲ 21 ዓመት ኮይኑ ወዲ 23 ዓመት ተጻዋታይ ናብ ሊቨርፑል ክሰጋገር ይድለ ኣሎ።',
      publishedAt: recentIso(10),
    },
    {
      id: 'bad_royal',
      type: 'NEWS',
      tag: 'GDN',
      translationStatus: 'done',
      enBody: 'Premier League clubs voted on PSR rules.',
      tiBody: 'ጋንታታት ፕሪምየር ሊግ ብዛዕባ ፕሪንሰስ ዋልያስ ኣብ ኣኼባ ተዘራሪበን ኣለዋ።',
      publishedAt: recentIso(12),
    },
    {
      id: 'bad_garble',
      type: 'NEWS',
      tag: 'ESPN',
      translationStatus: 'done',
      tiBody: 'ቸልሲ ንወንደራዊ ተጻዋታይ ኣብ ዝመጽእ ወርሒ ክትፍርም ትዳሎ ኣላ።',
      publishedAt: recentIso(15),
    },
    {
      id: 'bad_rank_rev',
      type: 'NEWS',
      tag: 'ASEN',
      translationStatus: 'done',
      tiBody: 'ባርሴሎና ብመኽሰብ መሰረት ኣታዊታት ተለቪዥን ካልኣይቲ ንሪያል ማድሪድ ስዒባ ሳልሰይቲ ኮይና ኣላ።',
      publishedAt: recentIso(16),
    },
    {
      id: 'bad_generic',
      type: 'NEWS',
      tag: 'UEFA',
      translationStatus: 'done',
      enBody: 'Lowdown on the 36 Champions League teams: key stats and schedule.',
      tiBody: 'ንኹለን ጋንታታት ሻምፕዮንስ ሊግ ዝገልጽ ትሕዝቶ ብዛዕባ ኣብ ወቕቲ 2026/27 ዝሳተፋ 36 ጋንታታት ዝርዝራዊ ሓበሬታ።',
      publishedAt: recentIso(17),
    },
    { id: 'news_1', type: 'NEWS', tag: 'BBC', src: 'BBC Sport', url: 'https://bbc.co.uk/sport/1', translationStatus: 'done', tiBody: validTi, publishedAt: recentIso(30) },
    { id: 'news_2', type: 'NEWS', tag: 'ESPN', src: 'ESPN', url: 'https://espn.com/2', translationStatus: 'done', tiBody: validTi, publishedAt: recentIso(20) },
    { id: 'news_3', type: 'NEWS', tag: 'GDN', src: 'Guardian', url: 'https://theguardian.com/3', translationStatus: 'done', tiBody: validTi, publishedAt: recentIso(10) },
    { id: 'match_1', type: 'MATCH', tag: 'MATCH·PL', src: 'Premier League', url: '', translationStatus: 'done', tiBody: validTi, publishedAt: recentIso(15) },
  ];

  const sel = selectTelegramCandidates(candidates, { now, maxPostsPerRun: 3, maxArticleAgeHours: 48 });
  assert.equal(sel.evaluated, candidates.length);
  assert.equal(sel.passed, 4);
  assert.equal(sel.selected.length, 3);
  assert.equal(sel.skippedByReason.already_posted, 1);
  assert.equal(sel.skippedByReason.not_translated, 1);
  assert.equal(sel.skippedByReason.too_old, 1);
  assert.equal(sel.skippedByReason.critic_conflicting_ages, 1);
  assert.equal(sel.skippedByReason.critic_royal_crosswire, 1);
  assert.equal(sel.skippedByReason.critic_garble, 1);
  assert.equal(sel.skippedByReason.critic_rank_revenue_hallucination, 1);
  assert.equal(sel.skippedByReason.critic_generic_overview, 1);
  assert.equal(sel.skippedByReason.over_run_cap, 1);
  // Default cap (50) delivers ALL 4 passing posts
  const selAll = selectTelegramCandidates(candidates, { now });
  assert.equal(selAll.selected.length, 4);
  // Top 3 picked: news_3 (10m), news_2 (20m), match_1 (15m) -> sorted chronologically oldest first: news_2, match_1, news_3
  assert.deepEqual(
    sel.selected.map((x) => x.id),
    ['news_2', 'match_1', 'news_3']
  );
  console.log('PASS [2/6] Critic safety gates, skip counters, 2:1 prioritization, and chronological batch ordering');

  // 3. HTML formatting, escaping, double-punctuation collapse & zero-link MATCH policy
  const newsHtml = formatTelegramPostHtml({
    type: 'NEWS',
    tag: 'MAIL',
    storyTag: 'RUMOR',
    storyBadgeTi: '[ወረ]',
    src: 'Mail Online',
    url: 'https://dailymail.co.uk/sport/football/1',
    tiTitle: 'ኣርሰናል ዓቢ ዓወት ኣመዝጊባ፡፡',
    tiBody: 'ኣርሰናል <2ብ1> ተዓዊታ።፡',
  });
  assert.ok(newsHtml.includes('<b>'));
  assert.ok(newsHtml.includes('ኣርሰናል &lt;2ብ1&gt; ተዓዊታ።'));
  assert.ok(!newsHtml.includes('፡፡') && !newsHtml.includes('።፡'), 'Double Ge\'ez punctuation must be collapsed');
  assert.ok(!newsHtml.includes('dailymail.co.uk'), 'External source URL must not be linked in Telegram posts');
  assert.ok(newsHtml.includes('ምንጪ፡ Mail Sport'), 'Plain-text source credit should remain');
  assert.ok(newsHtml.includes('https://leonfootball.web.app/'));
  assert.equal((newsHtml.match(/<a href=/g) || []).length, 1, 'Web app link must be the ONLY link in Telegram posts');

  const breakingHtml = formatTelegramPostHtml({
    type: 'NEWS',
    tag: 'BBC',
    storyTag: 'BREAKING',
    url: 'https://bbc.co.uk/sport/football/2',
    tiBody: validTi,
  });
  assert.ok(!breakingHtml.includes('bbc.co.uk'), 'External source URL must not be linked in Telegram posts');
  assert.ok(breakingHtml.includes('https://leonfootball.web.app/'));
  assert.equal((breakingHtml.match(/<a href=/g) || []).length, 1, 'Web app link must be the ONLY link in Telegram posts');

  const matchHtml = formatTelegramPostHtml({
    type: 'MATCH',
    formula: 'FAV_CLUB_FT',
    tag: 'FT·PL',
    src: 'Premier League FT',
    url: 'https://should-not-appear.example',
    tiBody: validTi,
  });
  assert.ok(matchHtml.includes('https://leonfootball.web.app/'));
  assert.ok(!matchHtml.includes('should-not-appear.example'));
  console.log('PASS [3/6] Telegram HTML formatting, double-punctuation collapse, escaping & zero-link MATCH policy');

  // 4. Missing secrets graceful skip with clear reason
  const skippedNoEnv = await publishArticlesToTelegram({ db: createMockFirestore(), env: {}, now, logger: noopLogger });
  assert.equal(skippedNoEnv.enabled, false);
  assert.equal(skippedNoEnv.skippedReason, 'missing_env:TELEGRAM_BOT_TOKEN,TELEGRAM_CHANNEL_ID');
  console.log('PASS [4/6] Graceful skip with exact missing_env reason');

  // 5. End-to-end publish existing unsent Firestore articles + idempotency on second run
  const db = createMockFirestore({
    art_a: { type: 'NEWS', tag: 'BBC', src: 'BBC', url: 'https://bbc.co.uk/a', translationStatus: 'done', tiBody: validTi, publishedAt: recentIso(25) },
    art_b: { type: 'MATCH', tag: 'TABLE·PL', src: 'Premier League', url: '', translationStatus: 'done', tiBody: validTi, publishedAt: recentIso(5) },
  });
  const sentPayloads = [];
  let nextMsgId = 100;
  const mockOkFetch = async (url, opts) => {
    sentPayloads.push({ url, body: JSON.parse(opts.body) });
    return {
      ok: true,
      status: 200,
      async json() {
        return { ok: true, result: { message_id: ++nextMsgId } };
      },
    };
  };

  const tgEnv = {
    TELEGRAM_BOT_TOKEN: '999999:SECRET_TOKEN_XYZ',
    TELEGRAM_CHANNEL_ID: '-1001234567890',
    TELEGRAM_ADMIN_CHAT_ID: '555666777',
    TELEGRAM_POST_DELAY_MS: '0',
  };

  const run1 = await publishArticlesToTelegram({ db, env: tgEnv, now, fetchImpl: mockOkFetch, sleepImpl: noSleep, logger: noopLogger });
  assert.equal(run1.enabled, true);
  assert.equal(run1.posted, 2);
  assert.equal(run1.failed, 0);
  assert.deepEqual(run1.postedIds, ['art_a', 'art_b']);
  assert.equal(sentPayloads.length, 2);
  assert.equal(sentPayloads[0].body.chat_id, '-1001234567890');
  assert.equal(db.collections.get('articles').get('art_a').telegramMessageId, 101);
  assert.equal(db.collections.get('articles').get('art_b').telegramMessageId, 102);

  // Second run immediately after: 0 double posts
  const run2 = await publishArticlesToTelegram({ db, env: tgEnv, now, fetchImpl: mockOkFetch, sleepImpl: noSleep, logger: noopLogger });
  assert.equal(run2.posted, 0);
  assert.equal(run2.skippedByReason.already_posted, 2);
  assert.equal(sentPayloads.length, 2);
  console.log('PASS [5/6] End-to-end Firestore publishing, telegramMessageId stamping, and zero double-posting');

  // 6. Telegram API error token redaction + Dead-Man's Switch stale/error alerting & cooldown
  const errDb = createMockFirestore({
    old_only: { type: 'NEWS', tag: 'BBC', translationStatus: 'done', tiBody: validTi, publishedAt: recentIso(12 * 60) },
  });
  const adminAlerts = [];
  const mockAdminFetch = async (url, opts) => {
    const parsed = JSON.parse(opts.body);
    if (parsed.chat_id === '-1001234567890') {
      return {
        ok: false,
        status: 403,
        async json() {
          return { ok: false, error_code: 403, description: 'Forbidden: bot is not an administrator of the channel chat' };
        },
      };
    }
    adminAlerts.push(parsed);
    return {
      ok: true,
      status: 200,
      async json() {
        return { ok: true, result: { message_id: 777 } };
      },
    };
  };

  // Trigger API error on a fresh article
  await errDb.collection('apps').doc('sports').collection('articles').doc('fresh_fail').set({
    type: 'NEWS',
    tag: 'BBC',
    translationStatus: 'done',
    tiBody: validTi,
    publishedAt: recentIso(10),
  });

  const failRun = await publishArticlesToTelegram({ db: errDb, env: tgEnv, now, fetchImpl: mockAdminFetch, sleepImpl: noSleep, logger: noopLogger });
  assert.equal(failRun.posted, 0);
  assert.equal(failRun.failed, 1);
  assert.equal(failRun.apiErrors[0].status, 403);
  assert.ok(!failRun.apiErrors[0].description.includes('SECRET_TOKEN_XYZ'));

  const dm1 = await checkAndNotifyDeadManSwitch({
    db: errDb,
    env: tgEnv,
    telegramSummary: failRun,
    now,
    fetchImpl: mockAdminFetch,
    sleepImpl: noSleep,
    logger: noopLogger,
  });
  assert.equal(dm1.status, 'alert_sent');
  assert.equal(dm1.alertSent, true);
  assert.ok(dm1.reasons.includes('telegram_api_error'));
  assert.equal(adminAlerts.length, 1);
  assert.equal(adminAlerts[0].chat_id, '555666777');

  // Immediate repeat should hit cooldown
  const dm2 = await checkAndNotifyDeadManSwitch({
    db: errDb,
    env: tgEnv,
    telegramSummary: failRun,
    now: new Date(now.getTime() + 10 * 60 * 1000),
    fetchImpl: mockAdminFetch,
    sleepImpl: noSleep,
    logger: noopLogger,
  });
  assert.equal(dm2.status, 'alert_cooldown');
  assert.equal(dm2.alertSent, false);
  assert.equal(adminAlerts.length, 1);

  // Healthy run on fresh db
  const dmHealthy = await checkAndNotifyDeadManSwitch({
    db,
    env: tgEnv,
    telegramSummary: run1,
    now,
    fetchImpl: mockAdminFetch,
    sleepImpl: noSleep,
    logger: noopLogger,
  });
  assert.equal(dmHealthy.status, 'healthy');
  assert.equal(dmHealthy.alertSent, false);
  console.log('PASS [6/6] Telegram API error handling, token redaction, and Dead-Man\'s Switch alerting + cooldown');

  // Sanity-check evaluateTelegramCandidate allows upcoming MATCH fixtures with future kickoff date
  const futureMatch = evaluateTelegramCandidate(
    {
      id: 'upcoming_1',
      type: 'MATCH',
      tag: 'MATCH·PL',
      translationStatus: 'done',
      tiBody: validTi,
      publishedAt: new Date(now.getTime() + 48 * 3600 * 1000).toISOString(),
    },
    { now }
  );
  assert.equal(futureMatch.pass, true);

  // 7. Telegram editorialPriority >= 80 gate for structured PL cards (low-priority stays web-only; RSS unaffected)
  const lowPriStruct = evaluateTelegramCandidate(
    {
      id: 'struct_low',
      type: 'MATCH',
      sourceType: 'leon-data',
      tag: 'STAT·PL',
      translationStatus: 'done',
      editorialPriority: 68,
      tiBody: validTi,
      publishedAt: recentIso(5),
    },
    { now }
  );
  assert.equal(lowPriStruct.pass, false);
  assert.equal(lowPriStruct.reason, 'below_editorial_priority');

  const highPriStruct = evaluateTelegramCandidate(
    {
      id: 'struct_high',
      type: 'MATCH',
      sourceType: 'leon-data',
      tag: 'MATCH·PL',
      translationStatus: 'done',
      editorialPriority: 96,
      tiBody: validTi,
      publishedAt: recentIso(5),
    },
    { now }
  );
  assert.equal(highPriStruct.pass, true);
  console.log('PASS [7/7] Telegram editorialPriority >= 80 gate keeps low-priority cards web-only while passing breaking PL cards');

  // 8. Automatic retry logic (3 attempts, 1500ms -> 4000ms exponential backoff on HTTP 0 / network / 5xx blips)
  const retrySleeps = [];
  let netAttempts = 0;
  const flakyNetFetch = async () => {
    netAttempts++;
    if (netAttempts === 1) throw new Error('fetch failed');
    if (netAttempts === 2) {
      return {
        ok: false,
        status: 502,
        async json() {
          return { ok: false, description: 'Bad Gateway' };
        },
      };
    }
    return {
      ok: true,
      status: 200,
      async json() {
        return { ok: true, result: { message_id: 909 } };
      },
    };
  };
  const retryOk = await sendTelegramMessage({
    botToken: '999999:SECRET_TOKEN_XYZ',
    chatId: '-1001234567890',
    text: validTi,
    fetchImpl: flakyNetFetch,
    sleepImpl: async (ms) => {
      retrySleeps.push(ms);
    },
  });
  assert.equal(retryOk.ok, true);
  assert.equal(retryOk.messageId, 909);
  assert.equal(retryOk.attempts, 3);
  assert.deepEqual(retrySleeps, [1500, 4000], 'Expected exact 1500ms -> 4000ms exponential backoff delays');

  console.log('PASS [8/8] Telegram 3-attempt exponential backoff (1500ms -> 4000ms) on network/5xx blips');
  console.log('ALL TELEGRAM PUBLISHER TESTS PASSED (8/8 + future fixture check).');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
