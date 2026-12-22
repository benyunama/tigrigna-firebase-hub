'use strict';

/**
 * G11: Retroactive cleanup script (--dry-run default; --apply only after Nebyu's explicit yes).
 * Previews or hides flagged articles (`hidden: true`, NEVER deletes) and lists any
 * Telegram message IDs already sent for manual removal.
 *
 * Usage:
 *   node scripts/hide-flagged-articles.js --dry-run
 *   node scripts/hide-flagged-articles.js --in fiska_news.jsonl --dry-run
 *   node scripts/hide-flagged-articles.js --apply   (requires FIREBASE_SERVICE_ACCOUNT_JSON + explicit approval)
 */

const fs = require('node:fs');
const path = require('node:path');
const {
  stripPromoTails,
  shouldRejectSource,
  checkWomensFootballTigrigna,
  checkAndRepairWeekdays,
  checkFinalScriptAndDialect,
} = require('../functions/publishing-guards');

function parseArgs(argv) {
  const args = { inFile: 'fiska_news.jsonl', apply: false };
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === '--apply') args.apply = true;
    else if (argv[i] === '--dry-run') args.apply = false;
    else if (argv[i] === '--in' && argv[i + 1]) args.inFile = argv[++i];
    else if (argv[i].startsWith('--in=')) args.inFile = argv[i].slice(5);
  }
  return args;
}

function classifyForCleanup(it) {
  const reasons = [];
  const enTitle = String(it.enTitle || '');
  const enBody = String(it.enBody || it.enSummary || '');
  const tiBody = String(it.tiBody || it.tiSummary || '');
  const url = String(it.url || '');

  const g2 = shouldRejectSource({ title: enTitle, snippet: enBody, url, categories: [], checkThin: false });
  if (g2.reject) reasons.push(`G2:${g2.reason}`);
  const g2Ti = checkWomensFootballTigrigna(tiBody);
  if (!g2Ti.passed) reasons.push(`G2:${g2Ti.reason}`);

  if (stripPromoTails(enBody).stripped) reasons.push('G2:promo_tail');

  const wk = checkAndRepairWeekdays(`${enTitle} ${enBody}`, tiBody);
  if (wk.repaired) reasons.push(`G3:wrong_weekday(${wk.evidence})`);
  else if (!wk.passed) reasons.push(`G3:${wk.reason}`);

  const sc = checkFinalScriptAndDialect(tiBody);
  if (!sc.passed) reasons.push(`G8:${sc.reason}`);

  return reasons;
}

async function main() {
  const { inFile, apply } = parseArgs(process.argv);
  const fullPath = path.isAbsolute(inFile) ? inFile : path.join(process.cwd(), inFile);
  if (!fs.existsSync(fullPath)) {
    console.error(`Input file not found: ${fullPath}`);
    process.exit(1);
  }

  const items = fs
    .readFileSync(fullPath, 'utf8')
    .split(/\r?\n/)
    .filter(Boolean)
    .map((l) => JSON.parse(l));

  const flagged = [];
  for (const it of items) {
    if (it.hidden === true) continue;
    const reasons = classifyForCleanup(it);
    if (reasons.length > 0) {
      flagged.push({
        id: it._id || it.id || it.articleId,
        reasons,
        telegramMessageId: it.telegramMessageId || null,
        enTitle: String(it.enTitle || '').slice(0, 72),
      });
    }
  }

  console.log(`=== G11 RETROACTIVE CLEANUP (${apply ? 'APPLY' : 'DRY-RUN'}) ===`);
  console.log(`Scanned: ${items.length} | Flagged to hide: ${flagged.length}`);
  const withTg = flagged.filter((f) => f.telegramMessageId);
  console.log(`Already posted to Telegram (manual delete needed): ${withTg.length}`);
  for (const f of flagged.slice(0, 25)) {
    console.log(`  - ${f.id} | reasons=[${f.reasons.join(', ')}]${f.telegramMessageId ? ` | tgMsgId=${f.telegramMessageId}` : ''} | ${f.enTitle}`);
  }
  if (flagged.length > 25) {
    console.log(`  ... and ${flagged.length - 25} more.`);
  }

  if (!apply) {
    console.log('Dry-run complete. No Firestore documents were modified.');
    return;
  }

  // Apply mode: set hidden: true via firebase-admin (never deletes)
  const admin = require('firebase-admin');
  const saRaw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (!saRaw) {
    console.error('FIREBASE_SERVICE_ACCOUNT_JSON is required for --apply.');
    process.exit(1);
  }
  if (!admin.apps.length) {
    admin.initializeApp({ credential: admin.credential.cert(JSON.parse(saRaw)) });
  }
  const db = admin.firestore();
  const col = db.collection('apps').doc('sports').collection('articles');
  for (const f of flagged) {
    await col.doc(f.id).set({ hidden: true, hiddenReasons: f.reasons, hiddenAt: new Date().toISOString() }, { merge: true });
  }
  console.log(`Applied hidden=true to ${flagged.length} articles.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
