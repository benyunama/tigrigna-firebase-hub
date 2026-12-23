#!/usr/bin/env node
'use strict';

/**
 * Part 14.9: Daily Shadow Report (`scripts/shadow-report.js`)
 * -----------------------------------------------------------
 * Reads `apps/sports/article_traces` from Firestore (or `--in <file.jsonl>`) and compares
 * old RSS translation vs Part 14 Gemini fact-first shadow:
 *   - items processed, would-publish rates, G7 judge pass rates
 *   - paired difference with 95% CI, top 5 hold reasons, Gemini model used
 *   - 10 random side-by-side examples
 *   - optional `--notify-admin` to post the summary to `TELEGRAM_ADMIN_CHAT_ID`
 */

const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
const { sendTelegramMessage, resolveTelegramConfig } = require('../functions/telegram-publisher');

function parseServiceAccount(raw) {
  const s = String(raw || '').trim();
  if (!s) return null;
  if (s.startsWith('{')) return JSON.parse(s);
  return JSON.parse(Buffer.from(s, 'base64').toString('utf8').trim());
}

async function loadTracesFromFirestore() {
  const saRaw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (!saRaw) return [];
  const fnReq = createRequire(path.join(__dirname, '..', 'functions', 'package.json'));
  const admin = fnReq('firebase-admin');
  if (!admin.apps.length) {
    const sa = parseServiceAccount(saRaw);
    admin.initializeApp({ credential: admin.credential.cert(sa), projectId: sa.project_id || 'tigrigna-heritage-hub' });
  }
  const snap = await admin.firestore().collection('apps').doc('sports').collection('article_traces').orderBy('ts', 'desc').limit(500).get();
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}

async function main() {
  const inIdx = process.argv.indexOf('--in');
  const inFile = inIdx >= 0 ? process.argv[inIdx + 1] : '';
  const notifyAdmin = process.argv.includes('--notify-admin');

  let rows = [];
  if (inFile && fs.existsSync(path.resolve(inFile))) {
    rows = fs.readFileSync(path.resolve(inFile), 'utf8').split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
  } else {
    rows = await loadTracesFromFirestore();
  }

  const withShadow = rows.filter((r) => r && r.factFirst);
  const total = withShadow.length;
  let oldPub = 0;
  let ffPub = 0;
  let ffJudgePass = 0;
  let ffJudgeTotal = 0;
  const diffs = [];
  const holdReasons = {};
  const models = {};

  for (const r of withShadow) {
    const oldOk = !r.wouldHold ? 1 : 0;
    const ffOk = r.factFirst.status === 'would_publish' ? 1 : 0;
    oldPub += oldOk;
    ffPub += ffOk;
    diffs.push(ffOk - oldOk);
    if (r.factFirst.modelUsed) models[r.factFirst.modelUsed] = (models[r.factFirst.modelUsed] || 0) + 1;
    if (r.factFirst.btVerdict) {
      ffJudgeTotal++;
      if (r.factFirst.btVerdict.verdict === 'pass') ffJudgePass++;
    }
    if (!ffOk) {
      const k = r.factFirst.reason || r.factFirst.status || 'held';
      holdReasons[k] = (holdReasons[k] || 0) + 1;
    }
  }

  const oldRate = total ? (oldPub / total) * 100 : 0;
  const ffRate = total ? (ffPub / total) * 100 : 0;
  const meanDiff = total ? (diffs.reduce((a, b) => a + b, 0) / total) * 100 : 0;
  const variance = total > 1 ? diffs.reduce((acc, d) => acc + Math.pow(d * 100 - meanDiff, 2), 0) / (total - 1) : 0;
  const ci95 = total > 1 ? 1.96 * Math.sqrt(variance / total) : 0;
  const top5Holds = Object.entries(holdReasons).sort((a, b) => b[1] - a[1]).slice(0, 5);
  const topModel = Object.entries(models).sort((a, b) => b[1] - a[1])[0]?.[0] || 'n/a';

  const summaryLines = [
    `📊 Daily Shadow Report (n=${total})`,
    `Old would-publish: ${oldPub}/${total} (${oldRate.toFixed(1)}%)`,
    `Fact-first would-publish: ${ffPub}/${total} (${ffRate.toFixed(1)}%)`,
    `Paired diff (FF - Old): ${meanDiff.toFixed(1)} pp (±${ci95.toFixed(1)} pp 95% CI)`,
    `Fact-first G7 judge pass: ${ffJudgePass}/${ffJudgeTotal}`,
    `Gemini model: ${topModel}`,
    `Top hold reasons: ${top5Holds.map(([k, v]) => `${k}=${v}`).join(', ') || 'none'}`,
  ];

  console.log(summaryLines.join('\n'));
  console.log('\n=== UP TO 10 SIDE-BY-SIDE EXAMPLES ===');
  withShadow.slice(0, 10).forEach((r, idx) => {
    console.log(`\n[${idx + 1}] ${r.src || ''} | oldWouldHold=${Boolean(r.wouldHold)} | ffStatus=${r.factFirst.status} (${r.factFirst.reason || 'ok'})`);
    console.log(`  EN:  ${String(r.enBodySent || '').slice(0, 180)}`);
    console.log(`  OLD: ${String((r.repairedTiLines && r.repairedTiLines[0]) || '').slice(0, 180)}`);
    console.log(`  FF:  ${String(r.factFirst.tiText || '(held)').slice(0, 180)}`);
    if (r.factFirst.btVerdict) console.log(`  G7:  ${r.factFirst.btVerdict.verdict} (${r.factFirst.btVerdict.reason || ''})`);
  });

  if (notifyAdmin) {
    const cfg = resolveTelegramConfig(process.env);
    if (cfg.botTokenConfigured && cfg.adminChatIdConfigured) {
      await sendTelegramMessage({
        botToken: cfg.botToken,
        chatId: cfg.adminChatId,
        text: summaryLines.join('\n'),
        parseMode: 'HTML',
      });
      console.log('\n[ADMIN] Posted daily shadow report to TELEGRAM_ADMIN_CHAT_ID.');
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
