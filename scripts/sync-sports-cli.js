#!/usr/bin/env node
'use strict';

/**
 * Standalone LEON Football Spark Sync CLI (`scripts/sync-sports-cli.js`)
 * ----------------------------------------------------------------------
 * Runs `runSportsFeedSync()` + `$0 GPU` `syncScoreboardSnapshot()` from `functions/sports-feed.js`
 * and writes compact articles (`apps/sports/articles/{articleId}`) and the results/fixtures
 * scoreboard (`apps/sports/scoreboard/latest`) directly to Firestore via `firebase-admin`.
 *
 * Usage:
 *   node scripts/sync-sports-cli.js --max=36
 *   node scripts/sync-sports-cli.js --dry-run --max=10
 *   node scripts/sync-sports-cli.js --eval --max=15 --model-tag=gemini-2.5-flash
 *   node scripts/sync-sports-cli.js --compare-only --collection=eval_articles --max=15
 *   node scripts/sync-sports-cli.js --max=40 --purge-existing
 */

const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');

const FUNCTIONS_DIR = path.resolve(__dirname, '..', 'functions');
const {
  MAX_NEW_ARTICLES_PER_RUN,
  MAX_ALLOWED_ARTICLES_PER_RUN,
  DEFAULT_OPML_PATH,
  DEFAULT_ACTIVE_LEAGUES,
  resolveActiveLeagues,
  loadConfiguredFeeds,
  fetchRssFeedItems,
  fetchEspnSoccerNews,
  fetchRecentArticlesForDedup,
  dedupeNewsItemsWithinWindow,
  runSportsFeedSync,
  syncScoreboardSnapshot,
  syncLeagueTablesSnapshot,
  syncFplSnapshot,
  fetchAllPlUclSources,
  buildPlUclFormulaStories,
  buildPlEditorialStories,
} = require(path.join(FUNCTIONS_DIR, 'sports-feed'));
const { fetchEspnPlUcl } = require(path.join(FUNCTIONS_DIR, 'pl-ucl-data-sources'));
const {
  publishArticlesToTelegram,
  checkAndNotifyDeadManSwitch,
} = require(path.join(FUNCTIONS_DIR, 'telegram-publisher'));
const {
  shouldRejectSource,
} = require(path.join(FUNCTIONS_DIR, 'publishing-guards'));

const COLD_START_WARMUP_TIMEOUT_MS = 150000;
const DEFAULT_CLI_LLM_TIMEOUT_MS = '120000';

function parseArgs(argv) {
  let maxArticles = MAX_NEW_ARTICLES_PER_RUN;
  let dryRun = false;
  let purgeExisting = false;
  let plUclDryRun = false;
  let fastOnly = false;
  let evalMode = false;
  let wholeArticleMode = false;
  let articlesCollection = '';
  let modelTagOverride = '';
  let overrideLlmUrl = '';
  let leaguesArg = '';

  for (const arg of argv.slice(2)) {
    if (arg === '--dry-run') {
      dryRun = true;
    } else if (arg === '--pl-ucl-dry-run') {
      plUclDryRun = true;
    } else if (arg === '--fast-only') {
      fastOnly = true;
    } else if (arg === '--eval' || arg === '--compare-only') {
      evalMode = true;
    } else if (arg === '--whole-brief') {
      wholeArticleMode = true;
    } else if (arg === '--purge-existing') {
      purgeExisting = true;
    } else if (arg.startsWith('--collection=')) {
      const col = arg.slice('--collection='.length).trim();
      if (col && /^[A-Za-z0-9_-]{1,64}$/.test(col)) articlesCollection = col;
    } else if (arg.startsWith('--model-tag=')) {
      modelTagOverride = arg.slice('--model-tag='.length).trim();
    } else if (arg.startsWith('--override-llm-url=')) {
      overrideLlmUrl = arg.slice('--override-llm-url='.length).trim();
    } else if (arg.startsWith('--leagues=')) {
      leaguesArg = arg.slice('--leagues='.length).trim();
    } else if (arg.startsWith('--max=')) {
      const parsed = Number(arg.slice('--max='.length));
      if (Number.isFinite(parsed) && parsed >= 1) {
        maxArticles = Math.min(MAX_ALLOWED_ARTICLES_PER_RUN, Math.round(parsed));
      }
    }
  }
  const resolvedCollection = articlesCollection || (evalMode ? 'eval_articles' : 'articles');
  return {
    maxArticles,
    dryRun,
    purgeExisting,
    plUclDryRun,
    fastOnly,
    evalMode,
    wholeArticleMode: Boolean(evalMode || wholeArticleMode),
    articlesCollection: resolvedCollection,
    modelTagOverride,
    overrideLlmUrl,
    leaguesArg,
  };
}

async function countNetNewOrPendingRss(
  db,
  {
    TimestampClass = null,
    activeLeagues = DEFAULT_ACTIVE_LEAGUES,
    feeds = null,
    fetchRssImpl = fetchRssFeedItems,
    fetchEspnImpl = fetchEspnSoccerNews,
    logger = console,
  } = {}
) {
  const activeFeeds = Array.isArray(feeds) ? feeds : loadConfiguredFeeds(DEFAULT_OPML_PATH);
  const fetched = [];
  await Promise.all([
    ...activeFeeds.map(async (f) => {
      try {
        const items = await fetchRssImpl(f, { activeLeagues });
        fetched.push(...items);
      } catch (err) {
        if (logger?.warn) logger.warn('RSS preflight fetch warning', { feed: f.id, error: err?.message || String(err) });
      }
    }),
    fetchEspnImpl({ activeLeagues, logger }).then((espnItems) => {
      fetched.push(...espnItems);
    }),
  ]);
  const uniq = new Map();
  for (const it of fetched) {
    if (!it || !it.articleId || uniq.has(it.articleId)) continue;
    // Apply cheap deterministic G2 rejection guards BEFORE counting a candidate so rejected junk never wakes Modal L4
    const rej = shouldRejectSource({
      title: it.enTitle || '',
      snippet: it.enBody || it.enSummary || '',
      url: it.url || '',
      categories: it.categories || [],
    });
    if (rej?.reject) continue;
    uniq.set(it.articleId, it);
  }
  const recentItems = await fetchRecentArticlesForDedup(db, { TimestampClass });
  const { kept } = dedupeNewsItemsWithinWindow([...uniq.values()], recentItems);
  const colRef = db.collection('apps').doc('sports').collection('articles');
  let netNewOrPending = 0;
  for (const it of kept) {
    const snap = await colRef.doc(it.articleId).get();
    if (!snap.exists) {
      netNewOrPending++;
    } else {
      const d = snap.data() || {};
      if (d.translationStatus === 'pending') netNewOrPending++;
    }
  }
  return { totalPassingRss: uniq.size, afterSixHourDedup: kept.length, netNewOrPending };
}

/**
 * Zero-Empty-GPU-Wake pre-flight guard:
 * Never pings Modal `/status` when `netNewOrPending === 0` (unless `--purge-existing` or `--eval`).
 */
async function prepareModalWarmupIfNeeded({
  db,
  env,
  TimestampClass = null,
  activeLeagues = DEFAULT_ACTIVE_LEAGUES,
  purgeExisting = false,
  evalMode = false,
  countFn = countNetNewOrPendingRss,
  warmupFn = warmupLlmEndpoint,
  logger = console,
} = {}) {
  let skipRss = false;
  let runEnv = env;

  if (!env?.LLM_ENDPOINT_URL) {
    return {
      skipRss: true,
      runEnv: { ...env, LLM_ENDPOINT_URL: '', LLM_API_KEY: '' },
      preflight: null,
      warmup: null,
    };
  }

  let preflight = null;
  if (!purgeExisting && !evalMode) {
    preflight = await countFn(db, { TimestampClass, activeLeagues, logger });
    if (logger?.info) {
      logger.info(
        `[LEON Football Sync] RSS pre-flight: ${preflight.totalPassingRss} passing, ${preflight.afterSixHourDedup} after 6h entity dedup, ${preflight.netNewOrPending} net-new/pending.`
      );
    }
    if (preflight.netNewOrPending === 0) {
      if (logger?.info) {
        logger.info('[LEON Football Sync] 0 net-new RSS items — skipping Modal GPU wake ($0 GPU) and syncing data snapshots only.');
      }
      return {
        skipRss: true,
        runEnv: { ...env, LLM_ENDPOINT_URL: '', LLM_API_KEY: '' },
        preflight,
        warmup: null,
      };
    }
  }

  if (logger?.info) {
    logger.info(`[LEON Football Sync] Warming up GPU endpoint via GET /status (timeout=${COLD_START_WARMUP_TIMEOUT_MS}ms)...`);
  }
  const warmup = await warmupFn(env.LLM_ENDPOINT_URL, COLD_START_WARMUP_TIMEOUT_MS);
  if (!warmup.ok) {
    if (logger?.info) {
      logger.info(
        `[LEON Football Sync] GPU endpoint unreachable during warmup (${warmup.reason}, ${warmup.elapsedMs}ms) — running $0 GPU wire & exiting 0 gracefully.`
      );
    }
    skipRss = true;
    runEnv = { ...env, LLM_ENDPOINT_URL: '', LLM_API_KEY: '' };
  } else if (logger?.info) {
    logger.info(`[LEON Football Sync] GPU endpoint READY (HTTP ${warmup.status}, warmup=${warmup.elapsedMs}ms).`);
  }
  return { skipRss, runEnv, preflight, warmup };
}

async function purgeExistingArticles(db) {
  const colRef = db.collection('apps').doc('sports').collection('articles');
  const snap = await colRef.get();
  if (snap.empty) return 0;
  let deleted = 0;
  const docs = snap.docs;
  for (let i = 0; i < docs.length; i += 400) {
    const batch = db.batch();
    for (const d of docs.slice(i, i + 400)) {
      batch.delete(d.ref);
      deleted++;
    }
    await batch.commit();
  }
  return deleted;
}

function loadLocalEnvFallback(env) {
  const merged = { ...env };
  const localEnvPath = path.join(FUNCTIONS_DIR, '.env.tigrigna-heritage-hub');
  if (!merged.LLM_ENDPOINT_URL && fs.existsSync(localEnvPath)) {
    for (const line of fs.readFileSync(localEnvPath, 'utf8').split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const idx = trimmed.indexOf('=');
      if (idx <= 0) continue;
      const key = trimmed.slice(0, idx).trim();
      const val = trimmed.slice(idx + 1).trim();
      if (!merged[key]) merged[key] = val;
    }
  }
  if (!merged.LLM_MODEL_TAG) {
    merged.LLM_MODEL_TAG = 'full100_sft_v5';
  }
  if (!merged.LLM_TIMEOUT_MS) {
    merged.LLM_TIMEOUT_MS = DEFAULT_CLI_LLM_TIMEOUT_MS;
  }
  return merged;
}

function buildStatusUrl(rawBase) {
  const cleaned = String(rawBase || '').trim().replace(/\/+$/, '');
  if (!cleaned) return '';
  let parsed;
  try {
    parsed = new URL(cleaned);
  } catch {
    return '';
  }
  let pathname = parsed.pathname.replace(/\/+$/, '');
  for (const suffix of ['/v1/chat/completions', '/v1', '/status']) {
    if (pathname.endsWith(suffix)) {
      pathname = pathname.slice(0, -suffix.length);
      break;
    }
  }
  parsed.pathname = `${pathname}/status`;
  parsed.search = '';
  parsed.hash = '';
  return parsed.toString();
}

async function warmupLlmEndpoint(endpointBase, timeoutMs = COLD_START_WARMUP_TIMEOUT_MS) {
  const statusUrl = buildStatusUrl(endpointBase);
  if (!statusUrl) {
    return { ok: false, reason: 'invalid_url', elapsedMs: 0 };
  }
  const t0 = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(statusUrl, {
      method: 'GET',
      headers: { 'User-Agent': 'LEON-Football-Warmup/2.1' },
      signal: controller.signal,
    });
    const elapsedMs = Date.now() - t0;
    if (!resp.ok) {
      return { ok: false, status: resp.status, reason: `HTTP ${resp.status}`, elapsedMs };
    }
    return { ok: true, status: resp.status, elapsedMs };
  } catch (err) {
    return {
      ok: false,
      reason: err && err.name === 'AbortError' ? `timeout (${timeoutMs}ms)` : (err && err.message) || String(err),
      elapsedMs: Date.now() - t0,
    };
  } finally {
    clearTimeout(timer);
  }
}

function createInMemoryDb() {
  const collections = new Map();
  const getCol = (name) => {
    if (!collections.has(name)) collections.set(name, new Map());
    return collections.get(name);
  };
  return {
    collections,
    store: getCol('articles'),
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
                      return { exists: data !== undefined, data: () => data };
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

function parseServiceAccountFromEnv(raw) {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('{')) {
    return JSON.parse(trimmed);
  }
  const decoded = Buffer.from(trimmed, 'base64').toString('utf8').trim();
  if (decoded.startsWith('{')) {
    return JSON.parse(decoded);
  }
  throw new Error('FIREBASE_SERVICE_ACCOUNT_JSON is neither valid JSON nor Base64-encoded JSON.');
}

function initFirestoreAdmin(env) {
  const fnRequire = createRequire(path.join(FUNCTIONS_DIR, 'package.json'));
  const admin = fnRequire('firebase-admin');
  const { Timestamp } = fnRequire('firebase-admin/firestore');

  if (!admin.apps.length) {
    if (env.FIREBASE_SERVICE_ACCOUNT_JSON && env.FIREBASE_SERVICE_ACCOUNT_JSON.trim()) {
      const serviceAccount = parseServiceAccountFromEnv(env.FIREBASE_SERVICE_ACCOUNT_JSON);
      admin.initializeApp({
        credential: admin.credential.cert(serviceAccount),
        projectId: serviceAccount.project_id || 'tigrigna-heritage-hub',
      });
    } else if (env.GOOGLE_APPLICATION_CREDENTIALS && fs.existsSync(env.GOOGLE_APPLICATION_CREDENTIALS)) {
      const serviceAccount = JSON.parse(fs.readFileSync(env.GOOGLE_APPLICATION_CREDENTIALS, 'utf8'));
      admin.initializeApp({
        credential: admin.credential.cert(serviceAccount),
        projectId: serviceAccount.project_id || 'tigrigna-heritage-hub',
      });
    } else {
      throw new Error(
        'Missing Firebase credentials. Set FIREBASE_SERVICE_ACCOUNT_JSON (raw or Base64 JSON) or GOOGLE_APPLICATION_CREDENTIALS.'
      );
    }
  }

  return { db: admin.firestore(), TimestampClass: Timestamp };
}

async function main() {
  const {
    maxArticles,
    dryRun,
    purgeExisting,
    plUclDryRun,
    fastOnly,
    evalMode,
    wholeArticleMode,
    articlesCollection,
    modelTagOverride,
    overrideLlmUrl,
    leaguesArg,
  } = parseArgs(process.argv);
  const env = loadLocalEnvFallback(process.env);
  if (modelTagOverride) env.LLM_MODEL_TAG = modelTagOverride;
  if (overrideLlmUrl) env.LLM_ENDPOINT_URL = overrideLlmUrl;
  const activeCfg = resolveActiveLeagues(leaguesArg || env.ACTIVE_LEAGUES || DEFAULT_ACTIVE_LEAGUES);
  const log = {
    info: (...args) => console.log('[INFO]', ...args),
    warn: (...args) => console.warn('[WARN]', ...args),
    error: (...args) => console.error('[ERROR]', ...args),
  };

  if (plUclDryRun) {
    console.log(
      `[LEON Editorial Dry-Run ($0 GPU)] activeLeagues=${activeCfg.raw} | footballData=${Boolean(env.FOOTBALL_DATA_API_KEY)} | footballChartsKey=${Boolean(env.FOOTBALL_CHARTS_API_KEY)} | highlightly=${Boolean(env.HIGHLIGHTLY_API_KEY)} | bigBalls=${Boolean(env.BIGBALLSDATA_API_KEY)}`
    );
    const res = await fetchAllPlUclSources({ env, activeLeagues: activeCfg.codes, logger: log });
    console.log('\n=== DATA SOURCE STATUS ===');
    for (const s of res.sourceStatus) {
      const state = s.ok ? 'OK' : s.skipped ? 'SKIPPED' : 'WARN';
      console.log(`  ${s.source.padEnd(18)} ${state.padEnd(8)} records=${String(s.records).padStart(4)}${s.warning ? ` | ${s.warning}` : ''}`);
    }
    const stories = buildPlUclFormulaStories({
      sources: res.sources,
      activeLeagues: activeCfg.codes,
      usePlAngleEngine: activeCfg.set.has('PL'),
    });
    console.log(`\n=== GENERATED STORIES (${stories.length}, activeLeagues=${activeCfg.raw}) ===`);
    stories.forEach((st, idx) => {
      const modeTag = st.nlgMode === 'deterministic_template' ? 'NLG:$0-GPU' : 'NLG:LLM-SHIELDED';
      const meta = st.angle ? ` angle=${st.angle} prio=${st.editorialPriority || ''} skel=${st.skeletonId || ''}` : '';
      console.log(`\n[${idx + 1}] [${st.tag}] (${st.formula}) [${modeTag}]${meta} id=${st.articleId}`);
      console.log(`  EN: ${st.enBody}`);
      console.log(`  TI: ${st.tiBody || '(routed to full100_sft_v5 with entity-placeholder shielding)'}`);
    });
    return;
  }

  console.log(
    `[LEON Football Sync] mode=${evalMode ? 'SHADOW-EVAL' : fastOnly ? 'FAST-ZERO-GPU' : dryRun ? 'DRY-RUN' : 'LIVE-FIRESTORE'} | collection=${articlesCollection} | wholeBrief=${wholeArticleMode} | activeLeagues=${activeCfg.raw} | max=${maxArticles} | purge=${purgeExisting} | model=${env.LLM_MODEL_TAG} | endpointConfigured=${Boolean(env.LLM_ENDPOINT_URL)} | footballDataConfigured=${Boolean(env.FOOTBALL_DATA_API_KEY)} | bigBallsConfigured=${Boolean(env.BIGBALLSDATA_API_KEY)} | telegramChannelConfigured=${Boolean(env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHANNEL_ID)} | telegramAdminConfigured=${Boolean(env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_ADMIN_CHAT_ID)}`
  );

  let db;
  let TimestampClass = null;
  let memDb = null;
  let runEnv = env;
  let skipRss = fastOnly;

  if (dryRun) {
    memDb = createInMemoryDb();
    db = memDb;
  } else {
    const initialized = initFirestoreAdmin(env);
    db = initialized.db;
    TimestampClass = initialized.TimestampClass;

    if (fastOnly) {
      // Strictly $0 GPU fast wire: never touches Modal endpoint or RSS LLM translation
      runEnv = { ...env, LLM_ENDPOINT_URL: '', LLM_API_KEY: '' };
    } else {
      const prep = await prepareModalWarmupIfNeeded({
        db,
        env,
        TimestampClass,
        activeLeagues: activeCfg.codes,
        purgeExisting,
        evalMode,
        logger: log,
      });
      skipRss = prep.skipRss;
      runEnv = prep.runEnv;

      if (purgeExisting && !skipRss && !evalMode) {
        const deletedCount = await purgeExistingArticles(db);
        console.log(`[LEON Football Sync] Purged ${deletedCount} existing articles from apps/sports/articles.`);
      }
    }
  }

  // Fault-isolated $0 GPU FPL PL Stats sync (`apps/sports/scoreboard/fpl_pl`) — skipped in shadow eval mode
  const fplSummary = evalMode
    ? { ok: true, written: false, skipped: 'eval_mode' }
    : await syncFplSnapshot(db, { TimestampClass, logger: log });
  console.log('[LEON Football Sync] FPL PL Stats summary:', JSON.stringify({ ...fplSummary, snapshot: undefined }));

  const summary = await runSportsFeedSync({
    db,
    TimestampClass,
    env: runEnv,
    activeLeagues: activeCfg.codes,
    maxArticles,
    skipRss,
    dryRun,
    shadowMode: String(env.SHADOW_MODE || '').trim() === '1',
    evalMode,
    wholeArticleMode,
    articlesCollection,
    logger: log,
  });

  console.log('\n=== LEON FOOTBALL SYNC SUMMARY ===');
  console.log(JSON.stringify(summary, null, 2));

  // Fault-isolated Telegram Channel Publisher & Dead-Man's Switch (STRICTLY skipped in dry-run or shadow eval mode)
  let telegramSummary = null;
  if (evalMode) {
    telegramSummary = { enabled: false, skippedReason: 'eval_mode', posted: 0, failed: 0 };
    console.log('[LEON Telegram] Skipped publishing (shadow eval mode -> non-publishing collection).');
  } else {
    try {
      telegramSummary = await publishArticlesToTelegram({
        db,
        TimestampClass,
        env,
        dryRun,
        logger: log,
      });
    } catch (tgErr) {
      log.error('[LEON Telegram] Unexpected publisher error', tgErr?.message || String(tgErr));
      telegramSummary = {
        enabled: true,
        posted: 0,
        failed: 1,
        apiErrors: [{ articleId: '', status: 0, errorCode: 0, description: tgErr?.message || String(tgErr) }],
      };
    }
  }

  let deadManSummary = null;
  if (evalMode) {
    deadManSummary = { enabled: false, status: 'eval_mode', alertSent: false, reasons: [] };
  } else {
    try {
      deadManSummary = await checkAndNotifyDeadManSwitch({
        db,
        TimestampClass,
        env,
        syncSummary: summary,
        telegramSummary,
        mode: fastOnly ? 'fast-wire' : 'rss-sync',
        dryRun,
        logger: log,
      });
    } catch (dmErr) {
      log.warn('[LEON Dead-Man\'s Switch] Unexpected monitor error', dmErr?.message || String(dmErr));
    }
  }

  console.log('\n=== LEON TELEGRAM SUMMARY ===');
  console.log(JSON.stringify({ telegram: telegramSummary, deadManSwitch: deadManSummary }, null, 2));

  if (memDb) {
    const byType = {};
    let idx = 0;
    console.log('\n=== DRY-RUN SELECTED ARTICLES ===');
    for (const doc of memDb.store.values()) {
      idx++;
      const t = doc.type || 'NEWS';
      byType[t] = (byType[t] || 0) + 1;
      console.log(`\n[${idx}] [${t}] [${doc.tag || 'NEWS'}] ${doc.src || ''} | status=${doc.translationStatus}`);
      if (doc.enBody || doc.enSummary) console.log(`  EN_BODY: ${doc.enBody || doc.enSummary}`);
      if (doc.tiBody || doc.tiSummary) console.log(`  TI_BODY: ${doc.tiBody || doc.tiSummary}`);
    }
    console.log('\nTYPE_BREAKDOWN:', JSON.stringify(byType));
  }

  if (summary.gpuOffline) {
    console.log('[LEON Football Sync] GPU endpoint offline/sleeping — saved pending items and exiting 0 cleanly.');
  }
}

if (require.main === module) {
  main().catch(async (err) => {
    console.error('[LEON Football Sync] Fatal error:', err && err.message ? err.message : err);
    try {
      const args = parseArgs(process.argv);
      if (!args.dryRun && !args.plUclDryRun && !args.evalMode) {
        await checkAndNotifyDeadManSwitch({
          db: null,
          env: loadLocalEnvFallback(process.env),
          syncError: err,
          mode: args.fastOnly ? 'fast-wire-fatal' : 'rss-sync-fatal',
          logger: console,
        });
      }
    } catch {
      // Best-effort fatal alert only
    }
    process.exit(1);
  });
}

module.exports = {
  parseArgs,
  buildStatusUrl,
  countNetNewOrPendingRss,
  warmupLlmEndpoint,
  prepareModalWarmupIfNeeded,
};
