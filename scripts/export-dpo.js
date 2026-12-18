#!/usr/bin/env node
'use strict';

/**
 * Local DPO Training Pairs Exporter (`scripts/export-dpo.js`)
 * -----------------------------------------------------------
 * Exports all documents from Firestore `apps/sports/dpo_pairs` into
 * newline-delimited JSON (`dpo_pairs_v6.jsonl`) for v6 SFT/DPO training.
 *
 * Usage:
 *   node scripts/export-dpo.js
 *   node scripts/export-dpo.js --out=./dpo_pairs_v6.jsonl
 */

const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');

const FUNCTIONS_DIR = path.resolve(__dirname, '..', 'functions');

function parseArgs(argv) {
  let outPath = path.resolve(process.cwd(), 'dpo_pairs_v6.jsonl');
  for (const arg of argv.slice(2)) {
    if (arg.startsWith('--out=')) {
      const p = arg.slice('--out='.length).trim();
      if (p) outPath = path.resolve(process.cwd(), p);
    }
  }
  return { outPath };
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

  if (!admin.apps.length) {
    if (env.FIREBASE_SERVICE_ACCOUNT_JSON && env.FIREBASE_SERVICE_ACCOUNT_JSON.trim()) {
      const sa = parseServiceAccountFromEnv(env.FIREBASE_SERVICE_ACCOUNT_JSON);
      admin.initializeApp({
        credential: admin.credential.cert(sa),
        projectId: sa.project_id || 'tigrigna-heritage-hub',
      });
    } else if (env.GOOGLE_APPLICATION_CREDENTIALS && fs.existsSync(env.GOOGLE_APPLICATION_CREDENTIALS)) {
      const sa = JSON.parse(fs.readFileSync(env.GOOGLE_APPLICATION_CREDENTIALS, 'utf8'));
      admin.initializeApp({
        credential: admin.credential.cert(sa),
        projectId: sa.project_id || 'tigrigna-heritage-hub',
      });
    } else {
      throw new Error(
        'Missing Firebase credentials. Set FIREBASE_SERVICE_ACCOUNT_JSON (raw or Base64 JSON) or GOOGLE_APPLICATION_CREDENTIALS.'
      );
    }
  }

  return admin.firestore();
}

function normalizeTs(val) {
  if (!val) return '';
  if (typeof val === 'string') return val;
  if (typeof val.toDate === 'function') return val.toDate().toISOString();
  if (val instanceof Date) return val.toISOString();
  return String(val);
}

function formatDpoRecord(docId, raw = {}) {
  const enTitle = String(raw.enTitle || '').trim();
  const enSnippet = String(raw.enSnippet || '').trim();
  const rejectedTiBody = String(raw.rejectedTiBody || '').trim();
  const chosenTiBody = String(raw.chosenTiBody || '').trim();
  const enRef = enSnippet || enTitle;
  return {
    prompt: enRef
      ? `Translate this football news brief accurately into natural Eritrean Tigrigna:\n\n${enRef}`
      : '',
    chosen: chosenTiBody,
    rejected: rejectedTiBody,
    articleId: String(raw.articleId || docId || '').trim(),
    enTitle,
    enSnippet,
    rejectedTiTitle: String(raw.rejectedTiTitle || '').trim(),
    rejectedTiBody,
    chosenTiTitle: String(raw.chosenTiTitle || '').trim(),
    chosenTiBody,
    errorTag: String(raw.errorTag || '').trim(),
    modelTag: String(raw.modelTag || 'full100_sft_v5').trim(),
    src: String(raw.src || '').trim(),
    tag: String(raw.tag || '').trim(),
    sourceType: String(raw.sourceType || '').trim(),
    createdAt: normalizeTs(raw.createdAt),
    updatedAt: normalizeTs(raw.updatedAt),
  };
}

async function exportDpoPairs(db, outPath) {
  const snap = await db.collection('apps').doc('sports').collection('dpo_pairs').get();
  const rows = [];
  snap.forEach((doc) => {
    rows.push(formatDpoRecord(doc.id, doc.data() || {}));
  });
  rows.sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
  const content = rows.map((r) => JSON.stringify(r)).join('\n') + (rows.length ? '\n' : '');
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, content, 'utf8');
  return { count: rows.length, outPath };
}

async function main() {
  const { outPath } = parseArgs(process.argv);
  const env = loadLocalEnvFallback(process.env);
  const db = initFirestoreAdmin(env);
  const res = await exportDpoPairs(db, outPath);
  console.log(`[LEON DPO Export] Exported ${res.count} DPO pair(s) -> ${res.outPath}`);
}

if (require.main === module) {
  main().catch((err) => {
    console.error('[LEON DPO Export] Error:', err?.message || err);
    process.exit(1);
  });
}

module.exports = {
  parseArgs,
  formatDpoRecord,
  exportDpoPairs,
};
