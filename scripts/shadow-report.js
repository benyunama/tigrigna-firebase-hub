#!/usr/bin/env node
'use strict';

/**
 * Part 14.9 + 24h Ops Report (`scripts/shadow-report.js`)
 * -------------------------------------------------------
 * Reads `apps/sports/article_traces`, `apps/sports/articles`, and `internal/telegram_state`
 * from Firestore (or `--in <file.jsonl>`) and prints:
 *   - Old vs Fact-First shadow publish rates, paired diff ± 95% CI, G7 verdicts, top 5 hold reasons
 *   - 24h Guardrail counts (G1-G11: fired / held / passed)
 *   - 24h Angle Engine v2 shadow traces & top fired angles
 *   - 24h Post counts (website published, Telegram loud / silent / digested)
 *   - Up to 10 side-by-side examples (EN | old TI | fact-first TI | G7 verdict)
 *   - Optional `--notify-admin` to post the summary to `TELEGRAM_ADMIN_CHAT_ID`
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

async function loadFromFirestore() {
  const saRaw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (!saRaw) return { traces: [], articles24h: [], tgState: null };
  const fnReq = createRequire(path.join(__dirname, '..', 'functions', 'package.json'));
  const admin = fnReq('firebase-admin');
  if (!admin.apps.length) {
    const sa = parseServiceAccount(saRaw);
    admin.initializeApp({ credential: admin.credential.cert(sa), projectId: sa.project_id || 'tigrigna-heritage-hub' });
  }
  const db = admin.firestore();
  const sinceIso = new Date(Date.now() - 24 * 3600000).toISOString();

  const [traceSnap, artSnap, tgSnap] = await Promise.all([
    db.collection('apps').doc('sports').collection('article_traces').orderBy('ts', 'desc').limit(500).get(),
    db.collection('apps').doc('sports').collection('articles').orderBy('publishedAt', 'desc').limit(200).get(),
    db.collection('apps').doc('sports').collection('internal').doc('telegram_state').get().catch(() => null),
  ]);

  const traces = traceSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
  const articles24h = artSnap.docs
    .map((d) => ({ id: d.id, ...d.data() }))
    .filter((a) => {
      const iso = typeof a.publishedAt?.toDate === 'function' ? a.publishedAt.toDate().toISOString() : String(a.publishedAt || '');
      return iso >= sinceIso;
    });
  const tgState = tgSnap && tgSnap.exists ? tgSnap.data() : null;
  return { traces, articles24h, tgState };
}

async function main() {
  const inIdx = process.argv.indexOf('--in');
  const inFile = inIdx >= 0 ? process.argv[inIdx + 1] : '';
  const notifyAdmin = process.argv.includes('--notify-admin');

  let traces = [];
  let articles24h = [];
  let tgState = null;
  if (inFile && fs.existsSync(path.resolve(inFile))) {
    traces = fs.readFileSync(path.resolve(inFile), 'utf8').split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
  } else {
    const loaded = await loadFromFirestore();
    traces = loaded.traces;
    articles24h = loaded.articles24h;
    tgState = loaded.tgState;
  }

  const since24h = new Date(Date.now() - 24 * 3600000).toISOString();
  const traces24h = traces.filter((t) => String(t.ts || '') >= since24h);

  // 1. Fact-First Shadow metrics
  const withShadow = traces.filter((r) => r && r.factFirst);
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

  // 2. 24h Guardrail counts (G1-G11)
  const guardStats = {};
  for (const t of traces24h) {
    const gr = t.guardResults || {};
    for (const [g, val] of Object.entries(gr)) {
      if (!guardStats[g]) guardStats[g] = { fired: 0, held: 0, passed: 0 };
      guardStats[g].fired++;
      if (val && (val.hold || val.reject || val.pass === false)) guardStats[g].held++;
      else guardStats[g].passed++;
    }
  }

  // 3. 24h Angle Engine v2 shadow traces
  const angleTraces = traces24h.filter((t) => t && t.angleV2);
  const angleCounts = {};
  for (const t of angleTraces) {
    const lead = t.angleV2?.lead?.id || t.angleV2?.lead || 'none';
    angleCounts[lead] = (angleCounts[lead] || 0) + 1;
  }

  // 4. 24h Post counts
  const webCount24h = articles24h.filter((a) => !a.hidden && a.translationStatus === 'done').length;
  const tgPosted24h = articles24h.filter((a) => a.telegramMessageId || a.telegramAdminMessageId).length;
  const loudUsed = Number(tgState?.loudUsedToday || 0);

  const oldRate = total ? (oldPub / total) * 100 : 0;
  const ffRate = total ? (ffPub / total) * 100 : 0;
  const meanDiff = total ? (diffs.reduce((a, b) => a + b, 0) / total) * 100 : 0;
  const variance = total > 1 ? diffs.reduce((acc, d) => acc + Math.pow(d * 100 - meanDiff, 2), 0) / (total - 1) : 0;
  const ci95 = total > 1 ? 1.96 * Math.sqrt(variance / total) : 0;
  const top5Holds = Object.entries(holdReasons).sort((a, b) => b[1] - a[1]).slice(0, 5);
  const topModel = Object.entries(models).sort((a, b) => b[1] - a[1])[0]?.[0] || 'n/a';

  const summaryLines = [
    `📊 Daily Shadow & Ops Report (shadow n=${total}, 24h traces=${traces24h.length})`,
    `Old would-publish: ${oldPub}/${total} (${oldRate.toFixed(1)}%)`,
    `Fact-first would-publish: ${ffPub}/${total} (${ffRate.toFixed(1)}%)`,
    `Paired diff (FF - Old): ${meanDiff.toFixed(1)} pp (±${ci95.toFixed(1)} pp 95% CI)`,
    `Fact-first G7 judge pass: ${ffJudgePass}/${ffJudgeTotal} | Model: ${topModel}`,
    `Top hold reasons: ${top5Holds.map(([k, v]) => `${k}=${v}`).join(', ') || 'none'}`,
    `24h Guards: ${Object.entries(guardStats).map(([k, v]) => `${k}(f=${v.fired}/h=${v.held}/p=${v.passed})`).join(', ') || 'none'}`,
    `24h AngleV2 traces: ${angleTraces.length} (${Object.entries(angleCounts).slice(0, 5).map(([k, v]) => `${k}=${v}`).join(', ') || 'none'})`,
    `24h Posts: web=${webCount24h}, tg=${tgPosted24h}, loudToday=${loudUsed}/15`,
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
      console.log('\n[ADMIN] Posted daily shadow & ops report to TELEGRAM_ADMIN_CHAT_ID.');
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
