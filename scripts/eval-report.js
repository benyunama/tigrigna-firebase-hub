'use strict';

/**
 * Part 13.7: Render eval/scoreboard.csv into eval/SCOREBOARD.md (models as columns, metrics as rows).
 * Usage: node scripts/eval-report.js
 */

const fs = require('node:fs');
const path = require('node:path');

function main() {
  const root = path.join(__dirname, '..');
  const reg = JSON.parse(fs.readFileSync(path.join(root, 'eval', 'models.json'), 'utf8'));
  const csvLines = fs
    .readFileSync(path.join(root, 'eval', 'scoreboard.csv'), 'utf8')
    .split(/\r?\n/)
    .filter(Boolean);

  const headers = csvLines[0].split(',');
  const rows = csvLines.slice(1).map((line) => {
    const cols = line.split(',');
    const obj = {};
    headers.forEach((h, i) => {
      obj[h] = cols[i] ?? '';
    });
    return obj;
  });

  // Production model first, then remaining models in registry order
  const prodId = reg.production_model || 'v5_sft';
  const modelOrder = [prodId, ...reg.models.map((m) => m.id).filter((id) => id !== prodId)];

  // Group latest value per (suite, metric, model)
  const metricRows = new Map();
  for (const r of rows) {
    const key = `${r.suite} :: ${r.metric} (n=${r.n})`;
    if (!metricRows.has(key)) metricRows.set(key, {});
    const ci = r.ci_low && r.ci_high ? ` [${r.ci_low}–${r.ci_high}]` : '';
    metricRows.get(key)[r.model] = `${r.value}${ci}`;
  }

  const md = [
    '# Fiska Sport Model Scoreboard (Part 13)',
    '',
    `Generated from \`eval/scoreboard.csv\` & \`eval/models.json\`. Production model: **\`${prodId}\`**.`,
    '',
    '> **Adapter check (Part 13.4):** `TRAINING_LOG.md` flagged that Cell 7 "post-SFT" Q4 TI perplexity (`4.282`) and Amharic bleed (`0/14`) were likely measured while `v5_dpo` was active. Those figures are **excluded** from `v5_sft` until re-run on `v5_sft` alone in Colab GPU with adapter SHA-256 verification.',
    '>',
    '> **Frozen eval note:** `hitl_frozen_eval.jsonl` in the repo root is `0 bytes` (never populated by `hitl-offline-batch.js` because no offline batch was run yet). Left untouched per Rule 4.',
    '',
    `| Suite :: Metric | ${modelOrder.map((m) => (m === prodId ? `**${m}** (prod)` : m)).join(' | ')} |`,
    `|---|${modelOrder.map(() => '---').join('|')}|`,
  ];

  for (const [label, vals] of metricRows.entries()) {
    const cells = modelOrder.map((m) => vals[m] || '—');
    md.push(`| ${label} | ${cells.join(' | ')} |`);
  }

  md.push('');
  const outPath = path.join(root, 'eval', 'SCOREBOARD.md');
  fs.writeFileSync(outPath, md.join('\n'), 'utf8');
  console.log(md.join('\n'));
}

main();
