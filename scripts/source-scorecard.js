'use strict';

/**
 * Part 15.1–15.2: Automated RSS Source Scorecard & Tier Classifier
 * Generates `eval/source_scorecard.md` and `eval/source_scorecard.csv`.
 *
 * Usage: node scripts/source-scorecard.js --in fiska_news.jsonl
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

const INITIAL_PROBATION_TAGS = new Set(['GFNS', 'ASEN', 'MARCA']);

function main() {
  const root = path.join(__dirname, '..');
  const inFile = process.argv.includes('--in') ? process.argv[process.argv.indexOf('--in') + 1] : 'fiska_news.jsonl';
  const fullPath = path.isAbsolute(inFile) ? inFile : path.join(root, inFile);
  if (!fs.existsSync(fullPath)) {
    console.error(`Input not found: ${fullPath}`);
    process.exit(1);
  }

  const items = fs.readFileSync(fullPath, 'utf8').split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
  const byTag = new Map();

  for (const it of items) {
    const tag = String(it.tag || it.src || 'UNKNOWN').toUpperCase();
    if (!byTag.has(tag)) byTag.set(tag, { tag, total: 0, rejectedG2: 0, held: 0, clean: 0, reasons: {} });
    const row = byTag.get(tag);
    row.total++;

    const enTitle = String(it.enTitle || '');
    const enBody = String(it.enBody || it.enSummary || '');
    const tiBody = String(it.tiBody || it.tiSummary || '');
    const url = String(it.url || '');

    const g2 = shouldRejectSource({ title: enTitle, snippet: enBody, url, categories: [], checkThin: false });
    const g2t = checkWomensFootballTigrigna(tiBody);
    const promo = stripPromoTails(enBody).stripped;
    const wk = checkAndRepairWeekdays(`${enTitle} ${enBody}`, tiBody);
    const sc = checkFinalScriptAndDialect(tiBody);

    const reasons = [];
    if (g2.reject) { row.rejectedG2++; reasons.push(`G2:${g2.reason}`); }
    if (!g2t.passed) reasons.push('G2:womens_ti');
    if (promo) reasons.push('G2:promo_tail');
    if (wk.repaired || !wk.passed) reasons.push(`G3:${wk.reason}`);
    if (!sc.passed) reasons.push(`G8:${sc.reason}`);

    if (reasons.length > 0) {
      row.held++;
      for (const r of reasons) row.reasons[r] = (row.reasons[r] || 0) + 1;
    } else {
      row.clean++;
    }
  }

  const rows = [...byTag.values()].map((r) => ({
    ...r,
    holdRate: r.total > 0 ? r.held / r.total : 0,
  }));
  const sortedRates = rows.map((r) => r.holdRate).sort((a, b) => a - b);
  const median = sortedRates.length ? sortedRates[Math.floor(sortedRates.length / 2)] : 0;

  for (const r of rows) {
    if (r.holdRate > 0.6) r.tier = 'Off (candidate)';
    else if (INITIAL_PROBATION_TAGS.has(r.tag) || r.holdRate > median || r.holdRate > 0.4) r.tier = 'Probation';
    else r.tier = 'Core';
  }
  rows.sort((a, b) => b.holdRate - a.holdRate);

  const csvLines = ['tag,total,rejected_g2,held,clean,hold_rate_pct,tier,top_reasons'];
  const mdLines = [
    '# RSS Source Scorecard (Part 15.1–15.2)',
    '',
    `Source: \`${inFile}\` (n=${items.length}) · Median hold rate: **${(median * 100).toFixed(1)}%** · Initial probation: \`GFNS\`, \`ASEN\`, \`MARCA\`.`,
    '',
    '| Source Tag | Total | G2 Rejected | Held | Clean | Hold Rate | Tier | Top Reasons |',
    '|---|---:|---:|---:|---:|---:|---|---|',
  ];

  for (const r of rows) {
    const pct = (r.holdRate * 100).toFixed(1);
    const topR = Object.entries(r.reasons)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([k, v]) => `${k}(${v})`)
      .join('; ');
    csvLines.push(`${r.tag},${r.total},${r.rejectedG2},${r.held},${r.clean},${pct},"${r.tier}","${topR}"`);
    mdLines.push(`| \`${r.tag}\` | ${r.total} | ${r.rejectedG2} | ${r.held} | ${r.clean} | ${pct}% | **${r.tier}** | ${topR || '—'} |`);
  }

  fs.writeFileSync(path.join(root, 'eval', 'source_scorecard.csv'), `${csvLines.join('\n')}\n`, 'utf8');
  fs.writeFileSync(path.join(root, 'eval', 'source_scorecard.md'), `${mdLines.join('\n')}\n`, 'utf8');
  console.log(`Wrote eval/source_scorecard.md & .csv (${rows.length} sources, median hold=${(median * 100).toFixed(1)}%).`);
}

main();
