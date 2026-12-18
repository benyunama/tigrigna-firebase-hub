#!/usr/bin/env node
'use strict';

/**
 * Firestore A/B Model Comparison Harness (`scripts/compare-models-firestore.js`)
 * ------------------------------------------------------------------------------
 * Read-only audit script comparing completed Tigrigna football articles across
 * `modelTag` groups (e.g., `full100_sft_v5`, `leon_nlg_v1`, Gemini tags) in
 * `apps/sports/articles` (plus optional `apps/sports/eval_articles` and
 * `apps/sports/dpo_pairs`).
 *
 * Usage:
 *   node scripts/compare-models-firestore.js
 *   node scripts/compare-models-firestore.js --include-eval --sample-pairs=15
 *   node scripts/compare-models-firestore.js --collection=eval_articles --json
 */

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { createRequire } = require('node:module');

const FUNCTIONS_DIR = path.resolve(__dirname, '..', 'functions');
const {
  titleJaccardOverlap,
  extractEntitySignature,
  hasMatchingEntityPair,
  checkDialectPurity,
  checkMixedGeezLatinToken,
  checkScoreGuard,
} = require(path.join(FUNCTIONS_DIR, 'sports-feed'));

const PROJECT_ID = 'tigrigna-heritage-hub';
const PUBLIC_ARTICLES_REST_BASE = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/(default)/documents/apps/sports/articles`;

function parseArgs(argv) {
  let collection = 'articles';
  let includeEval = false;
  let samplePairs = 0;
  let jsonOut = false;

  for (const arg of argv.slice(2)) {
    if (arg === '--include-eval') {
      includeEval = true;
    } else if (arg === '--json') {
      jsonOut = true;
    } else if (arg === '--sample-pairs') {
      samplePairs = 15;
    } else if (arg.startsWith('--sample-pairs=')) {
      const n = Number(arg.slice('--sample-pairs='.length));
      if (Number.isFinite(n) && n > 0) samplePairs = Math.min(100, Math.round(n));
    } else if (arg.startsWith('--collection=')) {
      const c = arg.slice('--collection='.length).trim();
      if (c && /^[A-Za-z0-9_-]{1,64}$/.test(c)) collection = c;
    }
  }
  return { collection, includeEval, samplePairs, jsonOut };
}

function loadLocalEnvFallback(env) {
  const merged = { ...env };
  const candidates = [
    path.join(FUNCTIONS_DIR, '.env.tigrigna-heritage-hub'),
    path.resolve(__dirname, '..', '.env'),
  ];
  for (const envPath of candidates) {
    if (!fs.existsSync(envPath)) continue;
    for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const idx = trimmed.indexOf('=');
      if (idx <= 0) continue;
      const key = trimmed.slice(0, idx).trim();
      const val = trimmed.slice(idx + 1).trim();
      if (!merged[key]) merged[key] = val;
    }
  }
  return merged;
}

function parseServiceAccountFromEnv(raw) {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('{')) return JSON.parse(trimmed);
  const decoded = Buffer.from(trimmed, 'base64').toString('utf8').trim();
  if (decoded.startsWith('{')) return JSON.parse(decoded);
  throw new Error('FIREBASE_SERVICE_ACCOUNT_JSON is neither valid JSON nor Base64-encoded JSON.');
}

function tryInitFirestoreAdmin(env) {
  const hasSa = Boolean(env.FIREBASE_SERVICE_ACCOUNT_JSON && env.FIREBASE_SERVICE_ACCOUNT_JSON.trim());
  const hasGac = Boolean(env.GOOGLE_APPLICATION_CREDENTIALS && fs.existsSync(env.GOOGLE_APPLICATION_CREDENTIALS));
  if (!hasSa && !hasGac) return null;

  const fnRequire = createRequire(path.join(FUNCTIONS_DIR, 'package.json'));
  const admin = fnRequire('firebase-admin');
  if (!admin.apps.length) {
    const sa = hasSa
      ? parseServiceAccountFromEnv(env.FIREBASE_SERVICE_ACCOUNT_JSON)
      : JSON.parse(fs.readFileSync(env.GOOGLE_APPLICATION_CREDENTIALS, 'utf8'));
    admin.initializeApp({
      credential: admin.credential.cert(sa),
      projectId: sa.project_id || PROJECT_ID,
    });
  }
  return admin.firestore();
}

function decodeRestValue(v) {
  if (!v || typeof v !== 'object') return null;
  if (v.stringValue !== undefined) return v.stringValue;
  if (v.booleanValue !== undefined) return Boolean(v.booleanValue);
  if (v.integerValue !== undefined) return Number(v.integerValue);
  if (v.doubleValue !== undefined) return Number(v.doubleValue);
  if (v.timestampValue !== undefined) return v.timestampValue;
  if (v.arrayValue && Array.isArray(v.arrayValue.values)) {
    return v.arrayValue.values.map(decodeRestValue);
  }
  if (v.mapValue && v.mapValue.fields) {
    const out = {};
    for (const [k, val] of Object.entries(v.mapValue.fields)) out[k] = decodeRestValue(val);
    return out;
  }
  return null;
}

async function fetchPublicArticlesRest(fetchImpl = fetch) {
  const out = [];
  let pageToken = '';
  for (let page = 0; page < 50; page++) {
    const qs = new URLSearchParams({ pageSize: '100' });
    if (pageToken) qs.set('pageToken', pageToken);
    const res = await fetchImpl(`${PUBLIC_ARTICLES_REST_BASE}?${qs.toString()}`);
    if (!res.ok) throw new Error(`Firestore REST HTTP ${res.status}`);
    const data = await res.json();
    for (const doc of Array.isArray(data.documents) ? data.documents : []) {
      const id = String(doc.name || '').split('/').pop() || '';
      const raw = {};
      for (const [k, v] of Object.entries(doc.fields || {})) raw[k] = decodeRestValue(v);
      out.push(normalizeArticleRecord(id, raw, 'articles'));
    }
    pageToken = String(data.nextPageToken || '').trim();
    if (!pageToken) break;
  }
  return out;
}

function normalizeTs(val) {
  if (!val) return '';
  if (typeof val === 'string') return val;
  if (typeof val.toDate === 'function') return val.toDate().toISOString();
  if (val instanceof Date) return val.toISOString();
  return String(val);
}

function normalizeArticleRecord(id, raw = {}, sourceCollection = 'articles') {
  const tiBody = String(raw.tiBody || raw.tiSummary || raw.tiBrief || raw.tiTitle || '').trim();
  const enBody = String(raw.enBody || raw.enSummary || raw.enSnippet || raw.enTitle || '').trim();
  return {
    id: String(raw.articleId || id || '').trim(),
    sourceCollection,
    modelTag: String(raw.modelTag || 'unknown').trim() || 'unknown',
    translationStatus: String(raw.translationStatus || 'pending').trim(),
    tag: String(raw.tag || raw.type || 'NEWS').trim().toUpperCase(),
    type: String(raw.type || 'NEWS').trim().toUpperCase(),
    src: String(raw.src || '').trim(),
    enTitle: String(raw.enTitle || '').trim(),
    enBody,
    tiBody,
    retryCount: Number(raw.retryCount) || 0,
    criticRepairs: Array.isArray(raw.criticRepairs) ? raw.criticRepairs.map(String) : [],
    humanEdited: Boolean(raw.humanEdited),
    hidden: Boolean(raw.hidden) || String(raw.translationStatus || '') === 'hidden_by_admin',
    publishedAt: normalizeTs(raw.publishedAt),
  };
}

function computeGeezCharRatio(text) {
  const compact = String(text || '').replace(/\s+/g, '');
  if (!compact.length) return 0;
  const geezCount = (compact.match(/[\u1200-\u137C]/g) || []).length;
  return geezCount / compact.length;
}

function classifyCriticRepairBucket(code) {
  const c = String(code || '').toLowerCase();
  if (/amharic/.test(c)) return 'amharic';
  if (/tigrayan|ent_prefix/.test(c)) return 'tigrayan_ent';
  if (/mixed_geez_latin|glued_latin|foreign_script/.test(c)) return 'mixed_latin';
  if (/digit|number|score_guard/.test(c)) return 'digit_mismatch';
  return 'other';
}

function computeModelMetrics(articles = [], dpoPairs = []) {
  const dpoByArticleId = new Map();
  const dpoCountByModel = new Map();
  for (const d of Array.isArray(dpoPairs) ? dpoPairs : []) {
    const aid = String(d?.articleId || d?.id || '').trim();
    const mTag = String(d?.modelTag || 'unknown').trim() || 'unknown';
    if (aid) dpoByArticleId.set(aid, d);
    dpoCountByModel.set(mTag, (dpoCountByModel.get(mTag) || 0) + 1);
  }

  const groups = new Map();
  for (const art of Array.isArray(articles) ? articles : []) {
    if (!art || art.translationStatus !== 'done' || !art.tiBody) continue;
    const key = art.modelTag || 'unknown';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(art);
  }

  const rows = [];
  for (const [modelTag, list] of groups.entries()) {
    const n = list.length;
    const tagCounts = {};
    let retried = 0;
    let repaired = 0;
    let totalTiLen = 0;
    let totalGeezRatio = 0;
    let editedOrDpo = 0;
    const repairBreakdown = { amharic: 0, tigrayan_ent: 0, mixed_latin: 0, digit_mismatch: 0, other: 0 };
    const liveQualityHits = { amharic: 0, tigrayan_ent: 0, mixed_latin: 0, digit_mismatch: 0 };

    for (const art of list) {
      tagCounts[art.tag] = (tagCounts[art.tag] || 0) + 1;
      if (art.retryCount > 0) retried++;
      if (art.criticRepairs.length > 0) {
        repaired++;
        for (const r of art.criticRepairs) {
          const b = classifyCriticRepairBucket(r);
          repairBreakdown[b] = (repairBreakdown[b] || 0) + 1;
        }
      }
      totalTiLen += art.tiBody.length;
      totalGeezRatio += computeGeezCharRatio(art.tiBody);

      const dpoEntry = dpoByArticleId.get(art.id);
      if (art.humanEdited || (dpoEntry && (dpoEntry.modelTag || modelTag) === modelTag)) {
        editedOrDpo++;
      }

      // Live post-hoc check on stored tiBody for residual leaks
      const dialect = checkDialectPurity(art.tiBody);
      if (dialect.amharicHits.length > 0) liveQualityHits.amharic++;
      if (dialect.tigrayanHits.length > 0) liveQualityHits.tigrayan_ent++;
      if (checkMixedGeezLatinToken(art.tiBody).mixed) liveQualityHits.mixed_latin++;
      if (art.enBody && checkScoreGuard(art.enBody, art.tiBody).needsRetry) liveQualityHits.digit_mismatch++;
    }

    const topTags = Object.entries(tagCounts)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([t, c]) => `${t}:${c}`)
      .join(', ');

    rows.push({
      modelTag,
      count: n,
      uniqueTags: Object.keys(tagCounts).length,
      topTags,
      retried,
      retryRatePct: Number(((retried / n) * 100).toFixed(1)),
      repaired,
      repairedRatePct: Number(((repaired / n) * 100).toFixed(1)),
      repairBreakdown,
      liveQualityHits,
      avgTiLen: Math.round(totalTiLen / n),
      avgGeezRatioPct: Number(((totalGeezRatio / n) * 100).toFixed(1)),
      editedOrDpo,
      editDpoRatePct: Number(((editedOrDpo / n) * 100).toFixed(1)),
      totalDpoLogged: dpoCountByModel.get(modelTag) || 0,
    });
  }

  rows.sort((a, b) => b.count - a.count || a.modelTag.localeCompare(b.modelTag));
  return rows;
}

function findSamplePairs(articles = [], { limit = 15, jaccardThreshold = 0.4 } = {}) {
  const done = (Array.isArray(articles) ? articles : []).filter(
    (a) => a && a.translationStatus === 'done' && a.tiBody && a.enBody
  );
  const pairs = [];
  const usedKeys = new Set();

  for (let i = 0; i < done.length && pairs.length < limit; i++) {
    for (let j = i + 1; j < done.length && pairs.length < limit; j++) {
      const a = done[i];
      const b = done[j];
      if (a.modelTag === b.modelTag) continue;

      const sameId = a.id && b.id && a.id === b.id;
      const ov = titleJaccardOverlap(a.enTitle || a.enBody, b.enTitle || b.enBody);
      let matchReason = '';
      if (sameId) {
        matchReason = 'exact_article_id';
      } else if (ov >= jaccardThreshold) {
        matchReason = `jaccard(${ov.toFixed(2)})`;
      } else {
        const sigA = extractEntitySignature(`${a.enTitle} ${a.enBody}`);
        const sigB = extractEntitySignature(`${b.enTitle} ${b.enBody}`);
        if (hasMatchingEntityPair(sigA, sigB) && ov >= 0.25) {
          matchReason = `entity_pair+jaccard(${ov.toFixed(2)})`;
        }
      }
      if (!matchReason) continue;

      const dedupKey = [a.id + ':' + a.modelTag, b.id + ':' + b.modelTag].sort().join('|');
      if (usedKeys.has(dedupKey)) continue;
      usedKeys.add(dedupKey);

      // Deterministic blind flip so A/B position doesn't leak which model is which
      const flip = crypto.createHash('sha256').update(dedupKey).digest()[0] % 2 === 1;
      const first = flip ? b : a;
      const second = flip ? a : b;
      pairs.push({
        pairIndex: pairs.length + 1,
        matchReason,
        enRef: first.enBody || first.enTitle,
        tag: first.tag || second.tag,
        modelA: { modelTag: first.modelTag, tiBody: first.tiBody, retryCount: first.retryCount },
        modelB: { modelTag: second.modelTag, tiBody: second.tiBody, retryCount: second.retryCount },
      });
    }
  }
  return pairs;
}

function pad(str, width) {
  const s = String(str ?? '');
  return s.length >= width ? s : s + ' '.repeat(width - s.length);
}

function formatMetricsTable(rows = []) {
  if (!rows.length) return 'No completed (`translationStatus: done`) articles found.';
  const lines = [
    '=== FIRESTORE MODEL A/B COMPARISON ===',
    [
      pad('MODEL_TAG', 22),
      pad('COUNT', 6),
      pad('TAGS', 5),
      pad('RETRY%', 9),
      pad('REPAIR%', 9),
      pad('AVG_LEN', 8),
      pad('GEEZ%', 7),
      pad('EDIT/DPO%', 10),
      'RESIDUAL(am/ent/mix/dig)',
    ].join(' | '),
    '-'.repeat(112),
  ];

  for (const r of rows) {
    const res = r.liveQualityHits;
    lines.push(
      [
        pad(r.modelTag, 22),
        pad(r.count, 6),
        pad(r.uniqueTags, 5),
        pad(`${r.retryRatePct}%`, 9),
        pad(`${r.repairedRatePct}%`, 9),
        pad(`${r.avgTiLen}c`, 8),
        pad(`${r.avgGeezRatioPct}%`, 7),
        pad(`${r.editDpoRatePct}%`, 10),
        `${res.amharic}/${res.tigrayan_ent}/${res.mixed_latin}/${res.digit_mismatch}`,
      ].join(' | ')
    );
    lines.push(
      `  └─ tags: ${r.topTags || 'none'} | repairs: am=${r.repairBreakdown.amharic} ent=${r.repairBreakdown.tigrayan_ent} mix=${r.repairBreakdown.mixed_latin} dig=${r.repairBreakdown.digit_mismatch} other=${r.repairBreakdown.other} | dpoDocs=${r.totalDpoLogged}`
    );
  }
  return lines.join('\n');
}

function formatBlindSamplePairs(pairs = []) {
  if (!pairs.length) {
    return '\nNo overlapping cross-model pairs found yet. Run `--eval --model-tag=<candidate>` against live RSS to generate matched pairs.';
  }
  const lines = [`\n=== BLIND SIDE-BY-SIDE SAMPLE PAIRS (${pairs.length}) ===`];
  const answerKey = [];
  for (const p of pairs) {
    lines.push(`\n[Pair #${p.pairIndex}] [${p.tag}] match=${p.matchReason}`);
    lines.push(`  EN     : ${p.enRef}`);
    lines.push(`  Model A: ${p.modelA.tiBody}`);
    lines.push(`  Model B: ${p.modelB.tiBody}`);
    answerKey.push(`#${p.pairIndex}: A=${p.modelA.modelTag}, B=${p.modelB.modelTag}`);
  }
  lines.push('\n--- BLIND ANSWER KEY ---');
  lines.push(answerKey.join(' | '));
  return lines.join('\n');
}

async function main() {
  const opts = parseArgs(process.argv);
  const env = loadLocalEnvFallback(process.env);
  const db = tryInitFirestoreAdmin(env);

  let articles = [];
  let dpoPairs = [];
  let authMode = 'public_rest';

  if (db) {
    authMode = 'firebase_admin';
    const collections = [opts.collection];
    if (opts.includeEval && !collections.includes('eval_articles')) {
      collections.push('eval_articles');
    }
    for (const colName of collections) {
      const snap = await db.collection('apps').doc('sports').collection(colName).get();
      snap.forEach((doc) => {
        articles.push(normalizeArticleRecord(doc.id, doc.data() || {}, colName));
      });
    }
    const dpoSnap = await db.collection('apps').doc('sports').collection('dpo_pairs').get();
    dpoSnap.forEach((doc) => {
      dpoPairs.push({ id: doc.id, ...(doc.data() || {}) });
    });
  } else {
    articles = await fetchPublicArticlesRest();
  }

  const metrics = computeModelMetrics(articles, dpoPairs);
  const pairs = opts.samplePairs > 0 ? findSamplePairs(articles, { limit: opts.samplePairs }) : [];

  if (opts.jsonOut) {
    console.log(JSON.stringify({ authMode, totalDocs: articles.length, dpoPairsCount: dpoPairs.length, metrics, pairs }, null, 2));
    return;
  }

  console.log(`[LEON Model Audit] source=${authMode} | docs=${articles.length} | dpoPairs=${dpoPairs.length}`);
  console.log(formatMetricsTable(metrics));
  if (opts.samplePairs > 0) {
    console.log(formatBlindSamplePairs(pairs));
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error('[LEON Model Audit] Error:', err?.message || err);
    process.exit(1);
  });
}

module.exports = {
  parseArgs,
  normalizeArticleRecord,
  computeGeezCharRatio,
  computeModelMetrics,
  findSamplePairs,
  formatMetricsTable,
  formatBlindSamplePairs,
};
