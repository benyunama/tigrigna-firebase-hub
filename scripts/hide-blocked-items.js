#!/usr/bin/env node
'use strict';

/**
 * Hides existing Mastodon and stale/duplicate projection articles in Firestore (`hidden: true`).
 * Usage: node scripts/hide-blocked-items.js [--apply]
 */

const path = require('node:path');
const { createRequire } = require('node:module');

function parseServiceAccount(raw) {
  const s = String(raw || '').trim();
  if (!s) return null;
  if (s.startsWith('{')) return JSON.parse(s);
  return JSON.parse(Buffer.from(s, 'base64').toString('utf8').trim());
}

async function main() {
  const apply = process.argv.includes('--apply');
  const saRaw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (!saRaw) {
    console.error('Missing FIREBASE_SERVICE_ACCOUNT_JSON');
    process.exit(1);
  }
  const fnReq = createRequire(path.join(__dirname, '..', 'functions', 'package.json'));
  const admin = fnReq('firebase-admin');
  if (!admin.apps.length) {
    const sa = parseServiceAccount(saRaw);
    admin.initializeApp({ credential: admin.credential.cert(sa), projectId: sa.project_id || 'tigrigna-heritage-hub' });
  }
  const db = admin.firestore();
  const snap = await db.collection('apps').doc('sports').collection('articles').get();
  let matched = 0;
  let updated = 0;

  for (const doc of snap.docs) {
    const d = doc.data() || {};
    if (d.hidden === true) continue;
    const tagUp = String(d.tag || '').toUpperCase();
    const srcLo = String(d.src || '').toLowerCase();
    const fmUp = String(d.formula || '').toUpperCase();
    const isMastodon = tagUp === 'MAST' || srcLo.includes('mastodon');
    const isStaleProj = tagUp.startsWith('PROJ') || fmUp.includes('PROJECTION') || srcLo.includes('football charts projections');
    if (!isMastodon && !isStaleProj) continue;
    matched++;
    if (apply) {
      await doc.ref.set({ hidden: true, hiddenReason: isMastodon ? 'mastodon_trial_block' : 'projection_part17_4' }, { merge: true });
      updated++;
    }
  }
  console.log(`[hide-blocked-items] scanned=${snap.size} matched=${matched} hidden=${updated} apply=${apply}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
