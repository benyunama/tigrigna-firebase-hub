#!/usr/bin/env node
'use strict';

/**
 * Standalone LEON Sports Spark Sync CLI (`scripts/sync-sports-cli.js`)
 * --------------------------------------------------------------------
 * Runs the exact polished `runSportsFeedSync()` pipeline from `functions/sports-feed.js`
 * and writes cached articles directly to Firestore (`apps/sports/articles/{articleId}`)
 * using `firebase-admin` — zero Blaze plan / Cloud Functions required ($0 Spark).
 *
 * Usage:
 *   node scripts/sync-sports-cli.js --max=10
 *   node scripts/sync-sports-cli.js --dry-run --max=6
 *
 * Auth env vars (not needed in --dry-run):
 *   FIREBASE_SERVICE_ACCOUNT_JSON  (raw JSON or Base64-encoded JSON string)
 *   GOOGLE_APPLICATION_CREDENTIALS (local path to service account JSON file)
 *
 * LLM & Football API env vars:
 *   LLM_ENDPOINT_URL       (optional; exits 0 gracefully if unset or GPU sleeping)
 *   LLM_API_KEY
 *   LLM_MODEL_TAG          (default: full100_sft_v4)
 *   FOOTBALL_DATA_API_KEY  (optional football-data.org v4 X-Auth-Token for structured match cards)
 */

const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');

const FUNCTIONS_DIR = path.resolve(__dirname, '..', 'functions');
const { runSportsFeedSync } = require(path.join(FUNCTIONS_DIR, 'sports-feed'));

const COLD_START_WARMUP_TIMEOUT_MS = 150000;
const DEFAULT_CLI_LLM_TIMEOUT_MS = '90000';

function parseArgs(argv) {
  let maxArticles = 10;
  let dryRun = false;
  let purgeExisting = false;

  for (const arg of argv.slice(2)) {
    if (arg === '--dry-run') {
      dryRun = true;
    } else if (arg === '--purge-existing') {
      purgeExisting = true;
    } else if (arg.startsWith('--max=')) {
      const parsed = Number(arg.slice('--max='.length));
      if (Number.isFinite(parsed) && parsed >= 1) {
        maxArticles = Math.min(25, Math.round(parsed));
      }
    }
  }
  return { maxArticles, dryRun, purgeExisting };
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
    merged.LLM_MODEL_TAG = 'full100_sft_v4';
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
      headers: { 'User-Agent': 'LEON-Sports-RSS-Warmup/1.0' },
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
                      return { exists: data !== undefined, data: () => data };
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
  const { maxArticles, dryRun, purgeExisting } = parseArgs(process.argv);
  const env = loadLocalEnvFallback(process.env);

  console.log(
    `[LEON Sports Sync] mode=${dryRun ? 'DRY-RUN' : 'LIVE-FIRESTORE'} | max=${maxArticles} | purge=${purgeExisting} | model=${env.LLM_MODEL_TAG} | endpointConfigured=${Boolean(env.LLM_ENDPOINT_URL)} | footballDataConfigured=${Boolean(env.FOOTBALL_DATA_API_KEY)}`
  );

  let db;
  let TimestampClass = null;
  let memStore = null;

  if (dryRun) {
    const mem = createInMemoryDb();
    db = mem;
    memStore = mem.store;
  } else {
    if (!env.LLM_ENDPOINT_URL) {
      console.log('[LEON Sports Sync] LLM_ENDPOINT_URL is unset — exiting 0 cleanly without failing scheduled run.');
      return;
    }
    console.log(`[LEON Sports Sync] Warming up GPU endpoint via GET /status (timeout=${COLD_START_WARMUP_TIMEOUT_MS}ms)...`);
    const warmup = await warmupLlmEndpoint(env.LLM_ENDPOINT_URL, COLD_START_WARMUP_TIMEOUT_MS);
    if (!warmup.ok) {
      console.log(
        `[LEON Sports Sync] GPU endpoint unreachable during warmup (${warmup.reason}, ${warmup.elapsedMs}ms) — exiting 0 gracefully.`
      );
      return;
    }
    console.log(`[LEON Sports Sync] GPU endpoint READY (HTTP ${warmup.status}, warmup=${warmup.elapsedMs}ms).`);

    const initialized = initFirestoreAdmin(env);
    db = initialized.db;
    TimestampClass = initialized.TimestampClass;

    if (purgeExisting) {
      const deletedCount = await purgeExistingArticles(db);
      console.log(`[LEON Sports Sync] Purged ${deletedCount} existing articles from apps/sports/articles.`);
    }
  }

  const summary = await runSportsFeedSync({
    db,
    TimestampClass,
    env,
    maxArticles,
    logger: {
      info: (...args) => console.log('[INFO]', ...args),
      warn: (...args) => console.warn('[WARN]', ...args),
      error: (...args) => console.error('[ERROR]', ...args),
    },
  });

  console.log('\n=== LEON SPORTS SYNC SUMMARY ===');
  console.log(JSON.stringify(summary, null, 2));

  if (memStore) {
    const byCat = {};
    let idx = 0;
    console.log('\n=== DRY-RUN SELECTED ARTICLES ===');
    for (const doc of memStore.values()) {
      idx++;
      byCat[doc.category] = (byCat[doc.category] || 0) + 1;
      console.log(
        `\n[${idx}] ${(doc.sourceType || 'rss').toUpperCase()} | ${doc.category.toUpperCase()} | source=${doc.sourceName} | status=${doc.translationStatus} | retried=${Boolean(doc.retryTriggered)}`
      );
      console.log(`  EN_TITLE:   ${doc.enTitle}`);
      console.log(`  EN_SNIPPET: ${doc.enSnippet}`);
      if (doc.enSummary) console.log(`  EN_SUMMARY: ${doc.enSummary.replace(/\n/g, ' | ')}`);
      if (doc.tiTitle) console.log(`  TI_TITLE:   ${doc.tiTitle}`);
      if (Array.isArray(doc.tiBrief) && doc.tiBrief.length) {
        for (const b of doc.tiBrief) console.log(`  • ${b}`);
      }
      if (Array.isArray(doc.missingNumbers) && doc.missingNumbers.length) {
        console.log(`  MISSING_NUMBERS: ${JSON.stringify(doc.missingNumbers)}`);
      }
    }
    console.log('\nCATEGORY_BREAKDOWN:', JSON.stringify(byCat));
  }

  if (summary.gpuOffline) {
    console.log('[LEON Sports Sync] GPU endpoint offline/sleeping — saved pending items and exiting 0 cleanly.');
  }
}

main().catch((err) => {
  console.error('[LEON Sports Sync] Fatal error:', err && err.message ? err.message : err);
  process.exit(1);
});
