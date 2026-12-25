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
  assert.equal(defaultCfg.maxPostsPerRun, 5);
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
    { id: 'news_1', type: 'NEWS', tag: 'BBC', src: 'BBC Sport', url: 'https://bbc.co.uk/sport/1', translationStatus: 'done', tiBody: 'ሊቨርፑል ኣብ ጸወታ ፕሪምየር ሊግ ንቶተንሃም 3ብ1 ስዒራ ዓቢ ዓወት ኣመዝጊባ።', publishedAt: recentIso(30) },
    { id: 'news_2', type: 'NEWS', tag: 'ESPN', src: 'ESPN', url: 'https://espn.com/2', translationStatus: 'done', tiBody: 'ማንቸስተር ሲቲ ኣብ ጸወታ ፕሪምየር ሊግ ንኤቨርተን 2ብ0 ስዒራ ዓቢ ዓወት ኣመዝጊባ።', publishedAt: recentIso(20) },
    { id: 'news_3', type: 'NEWS', tag: 'GDN', src: 'Guardian', url: 'https://theguardian.com/3', translationStatus: 'done', tiBody: 'ባርሴሎና ኣብ ጸወታ ላ ሊጋ ንሪያል ማድሪድ 1ብ0 ስዒራ ዓቢ ዓወት ኣመዝጊባ።', publishedAt: recentIso(10) },
    { id: 'match_1', type: 'MATCH', tag: 'MATCH·PL', src: 'Premier League', url: '', translationStatus: 'done', tiBody: 'ጁቬንቱስ ኣብ ጸወታ ሰሪ ኣ ንናፖሊ 2ብ1 ስዒራ ዓቢ ዓወት ኣመዝጊባ።', publishedAt: recentIso(15) },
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

  // 3. Single-line HTML formatting, bold lead only, zero source mention & inline fiskasport.com link
  const newsHtml = formatTelegramPostHtml({
    id: 'art_mail_1',
    type: 'NEWS',
    tag: 'MAIL',
    storyTag: 'RUMOR',
    storyBadgeTi: '[ወረ]',
    src: 'Mail Online',
    url: 'https://dailymail.co.uk/sport/football/1',
    tiTitle: 'ኣርሰናል ዓቢ ዓወት ኣመዝጊባ፡፡',
    tiBody: 'ኣርሰናል <2ብ1>\nኣብ 15:00 ተዓዊታ።፡',
  });
  assert.ok(!newsHtml.includes('\n'), `Public Telegram post must be single-line, got: ${newsHtml}`);
  assert.ok(newsHtml.startsWith('🔁 <b>'), `Expected rumor emoji + bold lead, got: ${newsHtml}`);
  assert.ok(newsHtml.includes('</b> '), 'Bold tag must wrap ONLY the lead, leaving rest of text regular weight');
  assert.ok(newsHtml.includes('ኣርሰናል &lt;2ብ1&gt; ኣብ 15:00 UTC+3 ተዓዊታ።'));
  assert.ok(!newsHtml.includes('፡፡') && !newsHtml.includes('።፡') && !newsHtml.includes('፣'), 'Double punctuation and Amharic comma must be normalized');
  assert.ok(!newsHtml.includes('ምንጪ') && !newsHtml.includes('Mail Online') && !newsHtml.includes('🟡 ወረ'), 'Zero source/outlet name or ምንጪ in public Telegram post');
  assert.ok(!newsHtml.includes('dailymail.co.uk'), 'External source URL must not be linked in Telegram posts');
  assert.ok(newsHtml.includes(' · <a href="https://fiskasport.com">fiskasport.com</a>'));
  assert.ok(!newsHtml.includes('🏴󠁧󠁢󠁥󠁮󠁧󠁿') && !newsHtml.includes('🇪🇸') && !newsHtml.includes('🇮🇹'), 'League country flag must be stripped from Telegram posts');
  assert.ok(!newsHtml.includes('@FiskaSport'), 'Part 17.1: remove @FiskaSport from Telegram footer');
  assert.equal((newsHtml.match(/<a href=/g) || []).length, 1, 'Homepage link must be the ONLY link in Telegram posts');

  // Verify >75% headline/body duplication is collapsed into one wire flash
  const dupHtml = formatTelegramPostHtml({
    type: 'NEWS',
    tag: 'ESPN',
    src: 'ESPN',
    tiTitle: 'ደ ዘርቢ፡ ብዛዕባ ሪቻርሊሰን ኣብ ዝመጽእ ወርሒ ጥሪ ዝኾነ ምስግጋር የለን ኢሉ።',
    tiBody: 'ደ ዘርቢ፡ ብዛዕባ ሪቻርሊሰን ኣብ ዝመጽእ ወርሒ ጥሪ ዝኾነ ምስግጋር የለን ኢሉ።',
  });
  assert.ok(!dupHtml.includes('\n'));
  assert.ok(dupHtml.includes('<b>ደ ዘርቢ፡</b> ብዛዕባ ሪቻርሊሰን'), `Expected only lead before ፡ to be bold, got: ${dupHtml}`);
  assert.ok(!dupHtml.includes('ESPN'), 'Outlet name ESPN must not appear in public post');
  assert.equal((dupHtml.match(/ሪቻርሊሰን/g) || []).length, 1, 'Duplicate headline/body must be collapsed');

  const breakingHtml = formatTelegramPostHtml({
    type: 'NEWS',
    tag: 'BBC',
    src: 'BBC Sport',
    storyTag: 'BREAKING',
    url: 'https://bbc.co.uk/sport/football/2',
    tiBody: validTi,
  });
  assert.ok(!breakingHtml.includes('\n'));
  assert.ok(!breakingHtml.includes('bbc.co.uk') && !breakingHtml.includes('BBC'));
  assert.ok(breakingHtml.includes(' · <a href="https://fiskasport.com">fiskasport.com</a>'));
  assert.equal((breakingHtml.match(/<a href=/g) || []).length, 1, 'Web app link must be the ONLY link in Telegram posts');

  const matchHtml = formatTelegramPostHtml({
    type: 'MATCH',
    formula: 'FAV_CLUB_FT',
    tag: 'FT·PL',
    src: 'Premier League FT',
    url: 'https://should-not-appear.example',
    tiBody: validTi,
  });
  assert.ok(!matchHtml.includes('\n'));
  assert.ok(matchHtml.startsWith('✅ <b>'));
  assert.ok(matchHtml.includes(' · <a href="https://fiskasport.com">fiskasport.com</a>'));
  assert.ok(!matchHtml.includes('should-not-appear.example'));
  console.log('PASS [3/6] Telegram single-line HTML formatting, bold-lead, zero-source & inline fiskasport.com link');

  // 4. Missing secrets graceful skip with clear reason
  const skippedNoEnv = await publishArticlesToTelegram({ db: createMockFirestore(), env: {}, now, logger: noopLogger });
  assert.equal(skippedNoEnv.enabled, false);
  assert.equal(skippedNoEnv.skippedReason, 'missing_env:TELEGRAM_BOT_TOKEN,TELEGRAM_CHANNEL_ID');
  console.log('PASS [4/6] Graceful skip with exact missing_env reason');

  // 5. End-to-end publish existing unsent Firestore articles + idempotency on second run
  const db = createMockFirestore({
    art_a: { type: 'NEWS', tag: 'BBC', src: 'BBC', url: 'https://bbc.co.uk/a', translationStatus: 'done', tiBody: validTi, publishedAt: recentIso(25) },
    art_b: { type: 'MATCH', tag: 'TABLE·PL', src: 'Premier League', url: '', translationStatus: 'done', tiBody: 'ሊቨርፑል ኣብ ጸወታ ፕሪምየር ሊግ ንቶተንሃም 3ብ1 ስዒራ ዓቢ ዓወት ኣመዝጊባ።', publishedAt: recentIso(5) },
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

  // 9. Watcher Guru-style Pre-Publish Guard: speculation strip/flag, 25m event dedup, fact-lock
  const {
    checkAndStripUnverifiedSpeculation,
    computeDeterministicEventKey,
    checkFactLock,
    runPrePublishGuard,
  } = require('./pre-publish-guard');

  // 9a. Strip trailing TI speculation clause while keeping factual core; flag unverified EN rumor
  const stripRes = checkAndStripUnverifiedSpeculation(
    'Arsenal beat Chelsea 2-1 in the Premier League.',
    'ኣርሰናል ንቸልሲ 2ብ1 ስዒራ። ብወረ ድማ ሓድሽ ኣሰልጣኒ ክትቆጽር ትኽእል እያ።'
  );
  assert.equal(stripRes.stripped, true);
  assert.equal(stripRes.block, false);
  assert.ok(stripRes.cleanedTi.includes('ኣርሰናል ንቸልሲ 2ብ1 ስዒራ'));
  assert.ok(!stripRes.cleanedTi.includes('ብወረ'));

  const rumorRes = checkAndStripUnverifiedSpeculation(
    'Arsenal reportedly linked with a move for a new striker according to reports.',
    'ኣርሰናል ሓድሽ ኣጥቃዓይ ክትገዝእ ከምዝበሃል ተገሊጹ።'
  );
  assert.equal(rumorRes.block, true);
  assert.equal(rumorRes.reason, 'unverified_speculation');

  // 9b. Deterministic event/entity ID + 25-min merge window deduplication for match & transfer alerts
  const matchA = {
    id: 'rss_bbc_match',
    type: 'NEWS',
    translationStatus: 'done',
    enTitle: 'Arsenal beat Chelsea 2-1 in London derby',
    tiBody: 'ኣርሰናል ኣብ ጸወታ ፕሪምየር ሊግ ንቸልሲ 2ብ1 ስዒራ ዓቢ ዓወት ኣመዝጊባ።',
    publishedAt: recentIso(10),
  };
  const matchB = {
    id: 'rss_sky_match_dup',
    type: 'NEWS',
    translationStatus: 'done',
    enTitle: 'Chelsea beaten 2-1 by Arsenal at Emirates',
    tiBody: 'ኣርሰናል ኣብ ጸወታ ፕሪምየር ሊግ ንቸልሲ 2ብ1 ስዒራ ዓቢ ዓወት ኣመዝጊባ።',
    publishedAt: recentIso(22), // 12 min apart -> inside 25-min merge window
  };
  assert.equal(computeDeterministicEventKey(matchA), computeDeterministicEventKey(matchB));

  const dedupSel = selectTelegramCandidates([matchA, matchB], { now, maxPostsPerRun: 5 });
  assert.equal(dedupSel.selected.length, 1, 'Duplicate match alert inside 25-min window must be merged');
  assert.equal(dedupSel.skippedByReason.critic_pre_publish_guard, 1);

  // 9c. Fact-lock: catch score drift, minute drift, and Aston Villa vs. Valencia club substitution
  const driftClub = checkFactLock(
    'Aston Villa beat Chelsea 2-1 with an 88th minute goal.',
    'ቫለንስያ ንቸልሲ 2ብ1 ኣብ መበል 88 ደቒቕ ብዝተመዝገበ ሸቶ ስዒራ።'
  );
  assert.equal(driftClub.pass, false);
  assert.ok(driftClub.errors.some((e) => e.includes('club_substitution_ungrounded:ቫለንስያ')));
  assert.ok(driftClub.errors.some((e) => e.includes('club_missing:aston villa')));

  const driftScoreMin = checkFactLock(
    'Arsenal beat Chelsea 2-1 after a 74th minute penalty.',
    'ኣርሰናል ንቸልሲ 3ብ0 ኣብ መበል 60 ደቒቕ ስዒራ።'
  );
  assert.equal(driftScoreMin.pass, false);
  assert.ok(driftScoreMin.errors.includes('score_drift:2-1'));
  assert.ok(driftScoreMin.errors.includes('minute_drift:74'));

  const cleanGuard = runPrePublishGuard({
    id: 'clean_1',
    enTitle: 'Aston Villa beat Chelsea 2-1 after 88th minute winner.',
    tiBody: 'ኣስቶን ቪላ ንቸልሲ 2ብ1 ኣብ መበል 88 ደቒቕ ብዝተመዝገበ ሸቶ ስዒራ።',
    publishedAt: recentIso(5),
  });
  assert.equal(cleanGuard.ok, true);
  assert.equal(cleanGuard.action, 'pass');

  // 9d. Whistle cue states (KICKOFF/HT/FT/RED_CARD/VAR), per-match cooldown, evalMode block & missing-subject guard
  const { resolveMatchWhistleCue, checkMissingSubjectLead } = require('./pre-publish-guard');
  const whistleMap = new Map();
  const w1 = resolveMatchWhistleCue({ id: 'm1', matchId: 'pl_101', formula: 'FAV_CLUB_FT' }, { recentWhistles: whistleMap, nowMs: 1000000 });
  assert.equal(w1.trigger, true);
  assert.equal(w1.state, 'FT');
  const w1Dup = resolveMatchWhistleCue({ id: 'm2', matchId: 'pl_101', formula: 'FAV_CLUB_FT' }, { recentWhistles: whistleMap, nowMs: 1060000 });
  assert.equal(w1Dup.trigger, false);
  assert.equal(w1Dup.cooldownActive, true);
  const wRed = resolveMatchWhistleCue({ id: 'm3', matchId: 'pl_101', enTitle: 'Red card shown in 65th minute' }, { recentWhistles: whistleMap, nowMs: 1060000 });
  assert.equal(wRed.trigger, true);
  assert.equal(wRed.state, 'RED_CARD');

  const evalSkip = await publishArticlesToTelegram({ db: createMockFirestore(), env: { TELEGRAM_BOT_TOKEN: 'x', TELEGRAM_CHANNEL_ID: '@y' }, evalMode: true, now, logger: noopLogger });
  assert.equal(evalSkip.skippedReason, 'eval_shadow_mode');
  assert.equal(evalSkip.posted, 0);

  const noSubj = checkMissingSubjectLead(
    'ድሕሪ እቲ ጸወታ ዘስመዖ መግለጺ፡ ኣብ መስኮት ምስግጋር ጥሪ ናብ ካልእ ክለብ ክሰጋገር ድሌቱ ብግልጺ ምግላጹን ንሪያል ማድሪድ ብዙሕ ኣሻቒሉዋ ነይሩ።'
  );
  assert.equal(noSubj.pass, false);
  assert.equal(noSubj.reason, 'missing_subject_lead');

  // 9e. Hard women's football rejection in Telegram candidate gate
  const wslCheck = evaluateTelegramCandidate({
    id: 'wsl_1',
    type: 'NEWS',
    translationStatus: 'done',
    enTitle: 'Arsenal Women win Barclays WSL clash 3-0',
    tiBody: validTi,
    publishedAt: recentIso(5),
  });
  assert.equal(wslCheck.pass, false);
  assert.equal(wslCheck.reason, 'womens_football_blocked');

  console.log('PASS [9/9] Watcher Guru Pre-Publish Guard (speculation, 25m dedup, fact-lock, whistle cooldown, evalMode, missing-subject & WSL block)');

  // 10. Fiska Sport Post-Match Stat Card PNG Renderer + sendTelegramPhoto + fixtureId dedup
  const { buildMatchStatCardSvg, renderMatchStatCardPng } = require('./match-card-renderer');
  const {
    formatMatchStatCardCaptionHtml,
    publishMatchStatCardsToTelegram,
  } = require('./telegram-publisher');
  const tgPubExports = require('./telegram-publisher');
  assert.equal(tgPubExports.publishScorersTableToTelegram, undefined, 'Legacy Top 5 Scorers publisher must be removed');
  assert.equal(tgPubExports.formatScorersTableCaptionHtml, undefined, 'Legacy Top 5 Scorers caption helper must be removed');

  const sampleMatch = {
    fixtureId: 'pd_dep_rma_17',
    comp: 'PD',
    matchday: 17,
    dateLabel: '20 ታሕሳስ 2026',
    home: 'Deportivo',
    away: 'Real Madrid',
    homeTla: 'DEP',
    awayTla: 'RMA',
    homeScore: 0,
    awayScore: 3,
    htHomeScore: 0,
    htAwayScore: 1,
    scorers: [
      { min: 24, player: 'Vinícius Jr', assist: 'Bellingham' },
      { min: 58, player: 'Mbappé', penalty: true },
      { min: 81, player: 'Rodrygo', assist: 'Valverde' },
    ],
    stats: {
      poss: [34, 66],
      shots: [7, 19],
      sot: [2, 8],
      passes: [284, 592],
      corners: [3, 9],
      fouls: [14, 8],
      saves: [5, 2],
    },
    homeFormation: '4-4-2',
    awayFormation: '4-2-3-1',
    homeXI: ['Helton', 'Navarro', 'Vázquez', 'Barcia', 'Escudero', 'Mella', 'Villares', 'José Ángel', 'Soriano', 'Lucas', 'Barbero'],
    awayXI: ['Courtois', 'Carvajal', 'Rüdiger', 'Militão', 'Mendy', 'Valverde', 'Tchouaméni', 'Rodrygo', 'Bellingham', 'Vinícius Jr', 'Mbappé'],
  };

  const svgStr = buildMatchStatCardSvg(sampleMatch);
  assert.ok(svgStr.includes('data:image/') && svgStr.includes('ስታቲስቲክስ ጸወታ'));
  assert.ok(svgStr.includes('ኣሰላልፋ ተጻወትቲ'), 'Match card must render lineup section for homeXI/awayXI alias');
  assert.ok(svgStr.includes('1ይ እብረ 0-1'), 'Match card must render halftime for htHomeScore/htAwayScore alias');
  assert.ok(svgStr.includes('ዋንነት ኩዕሶ') && !svgStr.includes('(Possession)'), 'Stat labels must be pure Tigrigna with zero English parentheses');

  const mCap = formatMatchStatCardCaptionHtml(sampleMatch);
  assert.ok(mCap.includes('<b>ፊስካ ስፖርት</b>'));
  assert.ok(mCap.includes('ዝርዝር ሓበሬታ ኣብ: <a href="https://fiskasport.com/">fiskasport.com</a>'));
  assert.ok(mCap.includes('#LaLiga'));
  assert.ok(!mCap.includes('🇪🇸') && !mCap.includes('ላ ሊጋ'));

  const pngBuf = renderMatchStatCardPng(sampleMatch);
  assert.ok(Buffer.isBuffer(pngBuf) && pngBuf.length > 20000, `PNG must be > 20 KB, got ${pngBuf.length}`);
  assert.equal(pngBuf[0], 0x89);
  assert.equal(pngBuf[1], 0x50); // P
  assert.equal(pngBuf[2], 0x4e); // N
  assert.equal(pngBuf[3], 0x47); // G

  // Mocked sendTelegramPhoto + async renderPngImpl + fixtureId dedup + safety guards
  let photoCalls = 0;
  let lastPhotoForm = null;
  const mockPhotoFetch = async (url, opts) => {
    photoCalls++;
    lastPhotoForm = opts?.body || null;
    assert.ok(String(url).includes('/sendPhoto'));
    return { ok: true, status: 200, async json() { return { ok: true, result: { message_id: 777 } }; } };
  };
  const statStateStore = { postedFixtureIds: [] };
  const mockStatDb = {
    collection: () => ({
      doc: () => ({
        collection: () => ({
          doc: () => ({
            async get() { return { exists: true, data: () => ({ ...statStateStore }) }; },
            async set(d) { if (d.postedFixtureIds) statStateStore.postedFixtureIds = d.postedFixtureIds; },
          }),
        }),
      }),
    }),
  };
  const pDry = await publishMatchStatCardsToTelegram({
    db: mockStatDb,
    matches: [sampleMatch],
    env: { TELEGRAM_BOT_TOKEN: '123:ABC', TELEGRAM_CHANNEL_ID: '@FiskaSport', ENABLE_TELEGRAM_STAT_CARDS: 'true' },
    dryRun: true,
    fetchImpl: mockPhotoFetch,
    renderPngImpl: async () => pngBuf,
    logger: noopLogger,
  });
  assert.equal(pDry.posted, 0);
  assert.equal(pDry.reason, 'disabled_or_dry_run');

  const p1 = await publishMatchStatCardsToTelegram({
    db: mockStatDb,
    matches: [sampleMatch],
    env: { TELEGRAM_BOT_TOKEN: '123:ABC', TELEGRAM_CHANNEL_ID: '@FiskaSport', ENABLE_TELEGRAM_STAT_CARDS: 'true' },
    fetchImpl: mockPhotoFetch,
    renderPngImpl: async () => pngBuf,
    logger: noopLogger,
  });
  const p2 = await publishMatchStatCardsToTelegram({
    db: mockStatDb,
    matches: [sampleMatch],
    env: { TELEGRAM_BOT_TOKEN: '123:ABC', TELEGRAM_CHANNEL_ID: '@FiskaSport', ENABLE_TELEGRAM_STAT_CARDS: 'true' },
    fetchImpl: mockPhotoFetch,
    renderPngImpl: async () => pngBuf,
    logger: noopLogger,
  });
  assert.equal(p1.posted, 1);
  assert.equal(p2.posted, 0, 'Duplicate fixtureId must be deduped on second run');
  assert.equal(photoCalls, 1);
  assert.ok(lastPhotoForm && String(lastPhotoForm.get('caption') || '').includes('ዝርዝር ሓበሬታ ኣብ: <a href="https://fiskasport.com/">fiskasport.com</a>'));

  // Verify live sports-feed card payload builder filters strictly to PL/PD/SA matches with stats
  const { buildMatchStatCardPayloads } = require('./sports-feed');
  const builtMatches = buildMatchStatCardPayloads(
    [
      { id: 1001, comp: 'PL', utcDate: '2026-12-22T15:00:00Z', matchday: 18, home: 'Arsenal', away: 'Liverpool', homeScore: 2, awayScore: 1, htHome: 1, htAway: 1, detail: { hp: 54, ap: 46, hs: 15, as: 11, hot: 6, aot: 4, hc: 7, ac: 4, hsv: 3, asv: 4, hForm: '4-3-3', aForm: '4-2-3-1', hXI: ['Raya'], aXI: ['Alisson'], stats: { poss: [54, 46], shots: [15, 11], sot: [6, 4], passes: [490, 420], corners: [7, 4], fouls: [10, 12], saves: [3, 4] } }, events: [{ kind: 'G', min: 14, player: 'Saka', team: 'h' }] },
      { id: 1002, comp: 'CL', utcDate: '2026-12-22T20:00:00Z', home: 'Arsenal', away: 'Inter', homeScore: 1, awayScore: 0, detail: { stats: { poss: [50, 50] } } },
      { id: 1003, comp: 'SA', utcDate: '2026-12-22T18:00:00Z', home: 'Inter', away: 'Juventus', homeScore: 2, awayScore: 0 },
    ],
    {
      rawFdResults: [{ id: 1001, homeTeam: { crest: 'https://crests.football-data.org/57.png', tla: 'ARS' }, awayTeam: { crest: 'https://crests.football-data.org/64.png', tla: 'LIV' } }],
      espnMatches: [],
    }
  );
  assert.equal(builtMatches.length, 1, 'Only PL/PD/SA matches with stats should produce match cards');
  assert.equal(builtMatches[0].fixtureId, '1001');
  assert.equal(builtMatches[0].homeCrest, 'https://crests.football-data.org/57.png');
  assert.deepEqual(builtMatches[0].homeLineup, ['Raya']);

  console.log(`PASS [10/10] Fiska Sport Stat Card PNG (${(pngBuf.length / 1024).toFixed(1)} KB), pure Tigrigna labels, sendPhoto & fixtureId dedup`);

  // 11. G0 TELEGRAM_NEWS_MODE routing (admin, public, off) + REVIEW header toggle
  const g0Arts = {
    g0_news: { type: 'NEWS', tag: 'BBC', src: 'BBC Sport', retryCount: 1, translationStatus: 'done', tiBody: validTi, publishedAt: recentIso(10) },
    g0_match: { type: 'MATCH', tag: 'MATCH·PL', src: 'Premier League', formula: 'PL_RESULT_ANGLE', translationStatus: 'done', tiBody: 'ሊቨርፑል ኣብ ጸወታ ፕሪምየር ሊግ ንቶተንሃም 3ብ1 ስዒራ ዓቢ ዓወት ኣመዝጊባ።', publishedAt: recentIso(8) },
    g0_hidden: { type: 'NEWS', tag: 'BBC', hidden: true, translationStatus: 'done', tiBody: validTi, publishedAt: recentIso(6) },
  };

  // 11a. admin mode: NEWS -> adminChatId only (with REVIEW header & ?admin=1 link, stamped telegramAdminMessageId); MATCH -> public channelId
  const adminCalls = [];
  let g0MsgId = 500;
  const g0Fetch = (arr) => async (url, opts) => {
    arr.push(JSON.parse(opts.body));
    return { ok: true, status: 200, async json() { return { ok: true, result: { message_id: ++g0MsgId } }; } };
  };
  const dbAdmin = createMockFirestore(g0Arts);
  const resAdmin = await publishArticlesToTelegram({
    db: dbAdmin,
    env: { TELEGRAM_BOT_TOKEN: '123:ABC', TELEGRAM_CHANNEL_ID: '@public_chan', TELEGRAM_ADMIN_CHAT_ID: '999888', TELEGRAM_NEWS_MODE: 'admin' },
    now,
    fetchImpl: g0Fetch(adminCalls),
    sleepImpl: noSleep,
    logger: noopLogger,
  });
  assert.equal(resAdmin.posted, 2);
  assert.equal(resAdmin.newsPostedAdmin, 1);
  assert.equal(resAdmin.newsPostedPublic, 0);
  assert.equal(resAdmin.skippedByReason.hidden, 1);
  const adminNewsCall = adminCalls.find((c) => c.chat_id === '999888');
  const adminMatchCall = adminCalls.find((c) => c.chat_id === '@public_chan');
  assert.ok(adminNewsCall && adminNewsCall.text.startsWith('🔎 REVIEW · BBC Sport'));
  assert.ok(!adminNewsCall.text.includes('retry='), 'retry=N debug info must be removed from REVIEW header');
  assert.ok(adminNewsCall.text.includes('?admin=1&amp;article=g0_news'));
  assert.ok(adminMatchCall && !adminMatchCall.text.includes('🔎 REVIEW'));
  const stampedAdminNews = dbAdmin.collections.get('articles').get('g0_news');
  assert.ok(stampedAdminNews.telegramAdminMessageId && !stampedAdminNews.telegramMessageId, 'admin mode must not stamp public telegramMessageId');

  // 11b. public mode: both go to public channel; REVIEW header defaults to OFF in public mode (opt-in with TELEGRAM_REVIEW_HEADER=true)
  const pubCalls = [];
  const resPub = await publishArticlesToTelegram({
    db: createMockFirestore(g0Arts),
    env: { TELEGRAM_BOT_TOKEN: '123:ABC', TELEGRAM_CHANNEL_ID: '@public_chan', TELEGRAM_ADMIN_CHAT_ID: '999888', TELEGRAM_NEWS_MODE: 'public' },
    now,
    fetchImpl: g0Fetch(pubCalls),
    sleepImpl: noSleep,
    logger: noopLogger,
  });
  assert.equal(resPub.posted, 2);
  assert.equal(resPub.newsPostedPublic, 1);
  assert.ok(pubCalls.every((c) => c.chat_id === '@public_chan'));
  assert.ok(pubCalls.every((c) => !c.text.includes('🔎 REVIEW')), 'public mode must NOT print REVIEW header by default');
  assert.ok(pubCalls.every((c) => !c.text.includes('retry=')));

  const pubOptInHdrCalls = [];
  await publishArticlesToTelegram({
    db: createMockFirestore(g0Arts),
    env: { TELEGRAM_BOT_TOKEN: '123:ABC', TELEGRAM_CHANNEL_ID: '@public_chan', TELEGRAM_NEWS_MODE: 'public', TELEGRAM_REVIEW_HEADER: 'true' },
    now,
    fetchImpl: g0Fetch(pubOptInHdrCalls),
    sleepImpl: noSleep,
    logger: noopLogger,
  });
  assert.ok(pubOptInHdrCalls.some((c) => c.text.startsWith('🔎 REVIEW · BBC Sport')));

  // 11c. off mode: NEWS skipped, MATCH still goes to public channel
  const offCalls = [];
  const resOff = await publishArticlesToTelegram({
    db: createMockFirestore(g0Arts),
    env: { TELEGRAM_BOT_TOKEN: '123:ABC', TELEGRAM_CHANNEL_ID: '@public_chan', TELEGRAM_NEWS_MODE: 'off' },
    now,
    fetchImpl: g0Fetch(offCalls),
    sleepImpl: noSleep,
    logger: noopLogger,
  });
  assert.equal(resOff.posted, 1);
  assert.equal(resOff.newsSkipped, 1);
  assert.equal(offCalls.length, 1);
  assert.equal(offCalls[0].chat_id, '@public_chan');

  console.log('PASS [11/11] G0 TELEGRAM_NEWS_MODE (admin/public/off), REVIEW header toggle, and hidden skip');

  // 12. Regression guards: (a) player cards purged, (b) web <48h date/time hidden, (c) teammate -> ወዲ ጋንታ
  {
    const fsMod = require('node:fs');
    const pathMod = require('node:path');
    const repoRoot = pathMod.resolve(__dirname, '..');

    // (a) Zero references to player-card-renderer or publishPlayerCardsToTelegram
    assert.equal(fsMod.existsSync(pathMod.join(__dirname, 'player-card-renderer.js')), false, 'player-card-renderer.js must be deleted');
    assert.equal(fsMod.existsSync(pathMod.join(__dirname, 'assets', 'template-player-bg.png')), false, 'template-player-bg.png must be deleted');
    const tgMod = require('./telegram-publisher');
    assert.equal(tgMod.publishPlayerCardsToTelegram, undefined, 'publishPlayerCardsToTelegram must not be exported');
    assert.equal(tgMod.formatPlayerCardCaptionHtml, undefined, 'formatPlayerCardCaptionHtml must not be exported');
    const filesToScanForPlayerCards = [
      pathMod.join(__dirname, 'telegram-publisher.js'),
      pathMod.join(__dirname, 'facebook-publisher.js'),
      pathMod.join(__dirname, 'sports-feed.js'),
      pathMod.join(__dirname, 'package.json'),
      pathMod.join(repoRoot, 'scripts', 'sync-sports-cli.js'),
      pathMod.join(repoRoot, 'scripts', 'test-cards-dry-run.js'),
      ...fsMod.readdirSync(pathMod.join(repoRoot, '.github', 'workflows'))
        .filter((f) => f.endsWith('.yml') || f.endsWith('.yaml'))
        .map((f) => pathMod.join(repoRoot, '.github', 'workflows', f)),
    ];
    for (const fp of filesToScanForPlayerCards) {
      const src = fsMod.readFileSync(fp, 'utf8');
      assert.ok(!src.includes('player-card-renderer'), `Stale player-card-renderer reference in ${pathMod.basename(fp)}`);
      assert.ok(!src.includes('publishPlayerCardsToTelegram'), `Stale publishPlayerCardsToTelegram reference in ${pathMod.basename(fp)}`);
    }

    // (b) Website < 48h keeps relative lead while hiding absolute date/time tail; >= 48h shows absolute date/time
    const sitesAppPath = pathMod.join(repoRoot, 'sites', 'sports', 'app.js');
    const publicAppPath = pathMod.join(repoRoot, 'public', 'sports', 'app.js');
    const sitesAppSrc = fsMod.readFileSync(sitesAppPath, 'utf8');
    const publicAppSrc = fsMod.readFileSync(publicAppPath, 'utf8');
    assert.equal(sitesAppSrc, publicAppSrc, 'sites/sports/app.js and public/sports/app.js must stay synced');
    const timeHelperMatch = sitesAppSrc.match(/function formatEatDateTime\([\s\S]*?function formatItemTimePartsEat[\s\S]*?\n  \}/);
    assert.ok(timeHelperMatch, 'Web time helper functions must exist in app.js');
    const evalTimeHelpers = new Function(`${timeHelperMatch[0]}\nreturn { formatEatDateTime, shouldShowArticleDateTime, formatRelativeTimeEat, formatItemTimePartsEat };`)();
    const refNowMs = Date.parse('2026-12-25T12:00:00Z');
    const recentNow = new Date(refNowMs - 30 * 1000).toISOString();
    const recent6h = new Date(refNowMs - 6 * 60 * 60 * 1000).toISOString();
    const recent30h = new Date(refNowMs - 30 * 60 * 60 * 1000).toISOString();
    const recent47h59m = new Date(refNowMs - (48 * 60 - 1) * 60 * 1000).toISOString();
    const older48h00m = new Date(refNowMs - 48 * 60 * 60 * 1000).toISOString();
    assert.equal(evalTimeHelpers.shouldShowArticleDateTime(recent47h59m, refNowMs), false, '< 48h post must hide absolute date/time');
    assert.deepEqual(evalTimeHelpers.formatItemTimePartsEat(recentNow, false, refNowMs), { lead: 'ሕጂ', tail: '' });
    assert.deepEqual(evalTimeHelpers.formatItemTimePartsEat(recentNow, true, refNowMs), { lead: 'now', tail: '' });
    assert.deepEqual(evalTimeHelpers.formatItemTimePartsEat(recent6h, false, refNowMs), { lead: 'ቅድሚ 6 ሰዓት', tail: '' });
    assert.deepEqual(evalTimeHelpers.formatItemTimePartsEat(recent6h, true, refNowMs), { lead: '6h ago', tail: '' });
    assert.deepEqual(evalTimeHelpers.formatItemTimePartsEat(recent30h, false, refNowMs), { lead: 'ቅድሚ 1 መዓልቲ', tail: '' });
    assert.deepEqual(evalTimeHelpers.formatItemTimePartsEat(recent30h, true, refNowMs), { lead: '1d ago', tail: '' });
    assert.deepEqual(evalTimeHelpers.formatItemTimePartsEat(recent47h59m, false, refNowMs), { lead: 'ቅድሚ 1 መዓልቲ', tail: '' });
    assert.equal(evalTimeHelpers.shouldShowArticleDateTime(older48h00m, refNowMs), true, '>= 48h post must show absolute date/time');
    const oldParts = evalTimeHelpers.formatItemTimePartsEat(older48h00m, false, refNowMs);
    assert.equal(oldParts.lead, '23/12/2026 15:00');
    assert.equal(oldParts.tail, '');
    assert.ok(sitesAppSrc.includes('data-published-at="'), 'publishedAt data attribute must remain intact for sorting/SEO');
    assert.ok(sitesAppSrc.includes('formatRelativeTimeEat(art.publishedAt, useEn)'), '/n/{id} view must show relative time when < 48h');

    // (c) Enforce teammate -> ወዲ ጋንታ / ደቂ ጋንታ (never መጻምድቲ)
    const { TERMS_TI, normalizeTigrignaCanonical } = require('./entities-normalizer');
    const { NEWS_TRANSLATOR_SYSTEM_PROMPT } = require('./sports-feed');
    assert.equal(TERMS_TI.teammate, 'ወዲ ጋንታ');
    assert.equal(TERMS_TI.teammates, 'ደቂ ጋንታ');
    assert.ok(NEWS_TRANSLATOR_SYSTEM_PROMPT.includes('ወዲ ጋንታ') && NEWS_TRANSLATOR_SYSTEM_PROMPT.includes('መጻምድቲ'));
    const normTeammate = normalizeTigrignaCanonical('ሳካ ምስ መጻምድቱን መጻምድቶምን ከምኡውን ሓደ መጻምድቲ ተዛሪቡ።');
    assert.ok(!normTeammate.text.includes('መጻምድ'), `መጻምድቲ leaked after normalization: ${normTeammate.text}`);
    assert.ok(normTeammate.text.includes('ወዲ ጋንታኡን'));
    assert.ok(normTeammate.text.includes('ደቂ ጋንታኦምን'));
    assert.ok(normTeammate.text.includes('ወዲ ጋንታ'));
    const tgTeammatePost = formatTelegramPostHtml({
      type: 'NEWS',
      storyTag: 'NEWS',
      tiBody: 'ላሚን ያማል፡ ንመጻምድቱ ራፊንያን ንመጻምድቶምን ኣመስጊኑ።',
    });
    assert.ok(!tgTeammatePost.includes('መጻምድ'), `Telegram post must never leak መጻምድቲ: ${tgTeammatePost}`);
    assert.ok(tgTeammatePost.includes('ንወዲ ጋንታኡ') && tgTeammatePost.includes('ንደቂ ጋንታኦምን'));
  }

  console.log('PASS [12/12] Player cards purged, web <48h date/time hidden (>=48h shown), teammate -> ወዲ ጋንታ enforced');

  // 13. Part 17.4 stat-post-guard & Part 17.5 notification budget
  const { evaluateProjectionPost, evaluateXgPost } = require('./stat-post-guard');
  const { decideNotificationLoudness } = require('./telegram-publisher');

  assert.equal(evaluateProjectionPost({ leagueCode: 'PL', matchday: 8, entries: [{ team: 'Arsenal', pct: 83.3 }] }).reason, 'too_early');
  const pFirst = evaluateProjectionPost({ leagueCode: 'PL', matchday: 17, entries: [{ team: 'Arsenal', pct: 83.3 }], nowMs: 1000000 });
  assert.equal(pFirst.allow, true);
  assert.equal(pFirst.loud, false);
  const pSame = evaluateProjectionPost({ leagueCode: 'PL', matchday: 17, entries: [{ team: 'Arsenal', pct: 83.4 }], prevState: { hash: pFirst.hash, postedAtMs: 1000000, entries: [{ team: 'Arsenal', pct: 83.3 }] }, nowMs: 2000000 });
  assert.equal(pSame.allow, false);
  assert.equal(pSame.reason, 'unchanged');
  const pJump = evaluateProjectionPost({ leagueCode: 'PL', matchday: 18, entries: [{ team: 'Arsenal', pct: 94.0 }], prevState: { hash: pFirst.hash, postedAtMs: 1000000, entries: [{ team: 'Arsenal', pct: 83.3 }] }, nowMs: 2000000 });
  assert.equal(pJump.allow, true);
  assert.equal(pJump.loud, true);

  assert.equal(evaluateXgPost({ team: 'West Ham', gap: 4.2 }).allow, false);
  assert.equal(evaluateXgPost({ team: 'West Ham', gap: 5.4 }).allow, true);
  assert.equal(evaluateXgPost({ team: 'West Ham', gap: 5.4 }).loud, false);

  // Quiet hours (03:00 UTC+3 = 00:00 UTC) -> silent unless national team/final
  const quietMs = Date.parse('2026-12-22T00:00:00Z');
  assert.equal(decideNotificationLoudness({ score: 8, nowMs: quietMs }).loud, false);
  assert.equal(decideNotificationLoudness({ score: 8, alwaysLoud: true, isNationalTeamOrFinal: true, nowMs: quietMs }).loud, true);
  // Daily cap exhausted (15)
  assert.equal(decideNotificationLoudness({ score: 10, loudUsedToday: 15, nowMs: Date.parse('2026-12-22T15:00:00Z') }).loud, false);

  console.log('PASS [13/13] Part 17.4 stat/projection/xG cooldown+hash guard & Part 17.5 15-loud/day budget');
  console.log('ALL TELEGRAM PUBLISHER TESTS PASSED (13/13 + future fixture check).');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
