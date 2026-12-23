#!/usr/bin/env node
'use strict';

/**
 * Re-renders stored Firestore articles containing `መጋበርያ` or `ዓርሞሽሽ` -> `ዓርሞሸሽ`.
 * Usage: node scripts/fix-giant-spelling.js [--apply]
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
  const re = /መጋበርያ|ዓርሞሽሽ/g;

  for (const doc of snap.docs) {
    const d = doc.data() || {};
    const fields = ['tiBody', 'tiSummary', 'tiTitle'];
    const patch = {};
    let hit = false;
    for (const f of fields) {
      if (typeof d[f] === 'string' && re.test(d[f])) {
        re.lastIndex = 0;
        patch[f] = d[f].replace(re, 'ዓርሞሸሽ');
        hit = true;
      }
    }
    if (!hit) continue;
    matched++;
    if (apply) {
      await doc.ref.set(patch, { merge: true });
      updated++;
    }
  }
  console.log(`[fix-giant-spelling] scanned=${snap.size} matched=${matched} updated=${updated} apply=${apply}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
