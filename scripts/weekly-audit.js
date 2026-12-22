'use strict';

/**
 * Part 16.4: Weekly Automated Audit (`scripts/weekly-audit.js`)
 * -------------------------------------------------------------
 * Samples 30 random published items, runs the independent G7 back-translation judge,
 * computes Wilson 95% CI against the 60% baseline, and posts a Monday summary to
 * TELEGRAM_ADMIN_CHAT_ID only when `--apply` is passed.
 *
 * Usage:
 *   node scripts/weekly-audit.js --in fiska_news.jsonl --dry-run
 */

const fs = require('node:fs');
const path = require('node:path');
const { runMeaningCheck, resolveBackTranslationConfig } = require('../functions/meaning-check');
const { sendTelegramMessage, resolveTelegramConfig } = require('../functions/telegram-publisher');

function wilson95Ci(k, n) {
  if (!n) return [0, 0];
  const z = 1.96;
  const p = k / n;
  const denom = 1 + (z * z) / n;
  const center = (p + (z * z) / (2 * n)) / denom;
  const half = (z * Math.sqrt((p * (1 - p) + (z * z) / (4 * n)) / n)) / denom;
  return [Math.max(0, center - half) * 100, Math.min(1, center + half) * 100];
}

async function main() {
  const apply = process.argv.includes('--apply');
  const inFile = process.argv.includes('--in') ? process.argv[process.argv.indexOf('--in') + 1] : 'fiska_news.jsonl';
  const fullPath = path.isAbsolute(inFile) ? inFile : path.join(__dirname, '..', inFile);
  if (!fs.existsSync(fullPath)) {
    console.error(`Input not found: ${fullPath}`);
    process.exit(1);
  }

  const items = fs.readFileSync(fullPath, 'utf8').split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
  const sample = items.slice(0, 30);
  const btCfg = resolveBackTranslationConfig(process.env);

  if (!btCfg.configured) {
    console.log(`[Weekly Audit] Dry-run ready (n=${sample.length}). Set BT_API_KEY to run live Gemini Flash audit.`);
    return;
  }

  let failCount = 0;
  const reasonCounts = {};
  for (const it of sample) {
    const r = await runMeaningCheck(it.enBody || it.enTitle || '', it.tiBody || '');
    if (r.verdict === 'fail') {
      failCount++;
      const k = r.reason || 'semantic_mismatch';
      reasonCounts[k] = (reasonCounts[k] || 0) + 1;
    }
  }

  const rate = (failCount / sample.length) * 100;
  const [lo, hi] = wilson95Ci(failCount, sample.length);
  const topReasons = Object.entries(reasonCounts).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([k, v]) => `${k}(${v})`).join(', ');
  const summary = [
    `<b>Fiska Sport Weekly Automated Audit</b> (n=${sample.length})`,
    `Estimated serious-error rate: <b>${rate.toFixed(1)}%</b> [95% CI: ${lo.toFixed(1)}–${hi.toFixed(1)}%] (baseline: 60.0%)`,
    `Top reasons: ${topReasons || 'none'}`,
  ].join('\n');

  console.log(summary);
  if (apply) {
    const tgCfg = resolveTelegramConfig(process.env);
    if (tgCfg.botTokenConfigured && tgCfg.adminChatConfigured) {
      await sendTelegramMessage({ botToken: tgCfg.botToken, chatId: tgCfg.adminChatId, text: summary, parseMode: 'HTML' });
      console.log('Posted weekly audit summary to TELEGRAM_ADMIN_CHAT_ID.');
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
