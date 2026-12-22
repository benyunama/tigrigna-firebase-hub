'use strict';

/**
 * G10: Offline replay of publishing guards on archived JSONL export (read-only).
 * Usage: node scripts/replay-guards.js --in fiska_news.jsonl
 */

const fs = require('node:fs');
const path = require('node:path');
const {
  stripPromoTails,
  shouldRejectSource,
  checkWomensFootballTigrigna,
  checkAndRepairWeekdays,
  shouldStitchHeadline,
  checkFinalScriptAndDialect,
} = require('../functions/publishing-guards');

function parseArgs(argv) {
  const args = { inFile: 'fiska_news.jsonl', showIds: 5 };
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === '--in' && argv[i + 1]) args.inFile = argv[++i];
    else if (argv[i].startsWith('--in=')) args.inFile = argv[i].slice(5);
    else if (argv[i] === '--show-ids' && argv[i + 1]) args.showIds = Number(argv[++i]) || 5;
  }
  return args;
}

function main() {
  const { inFile, showIds } = parseArgs(process.argv);
  const fullPath = path.isAbsolute(inFile) ? inFile : path.join(process.cwd(), inFile);
  if (!fs.existsSync(fullPath)) {
    console.error(`Input file not found: ${fullPath}`);
    process.exit(1);
  }

  const lines = fs.readFileSync(fullPath, 'utf8').split(/\r?\n/).filter(Boolean);
  const items = lines.map((l) => JSON.parse(l));

  const buckets = {
    womens_football: [],
    promo_or_live_blog: [],
    low_info_or_junk: [],
    weekday_wrong_repaired: [],
    weekday_dropped_or_invented: [],
    headline_duplicated_in_lead: [],
    script_or_dialect_leak: [],
    any_flag: [],
  };

  for (const it of items) {
    const id = it._id || it.id || it.articleId || 'unknown';
    const enTitle = String(it.enTitle || '');
    const enBody = String(it.enBody || it.enSummary || '');
    const tiBody = String(it.tiBody || it.tiSummary || '');
    const url = String(it.url || '');
    let flagged = false;

    const g2 = shouldRejectSource({ title: enTitle, snippet: enBody, url, categories: [], checkThin: false });
    const g2Ti = checkWomensFootballTigrigna(tiBody);
    if (g2.reason === 'womens_football' || !g2Ti.passed) {
      buckets.womens_football.push(id);
      flagged = true;
    } else if (g2.reason === 'live_blog') {
      buckets.promo_or_live_blog.push(id);
      flagged = true;
    } else if (g2.reason === 'low_info_format' || g2.reason === 'mostly_quotation_junk' || g2.reason === 'politics_blocked' || g2.reason === 'celebrity_fluff') {
      buckets.low_info_or_junk.push(id);
      flagged = true;
    }

    const promoCheck = stripPromoTails(enBody);
    if (promoCheck.stripped && !buckets.promo_or_live_blog.includes(id)) {
      buckets.promo_or_live_blog.push(id);
      flagged = true;
    }

    const wk = checkAndRepairWeekdays(`${enTitle} ${enBody}`, tiBody);
    if (wk.repaired) {
      buckets.weekday_wrong_repaired.push(id);
      flagged = true;
    } else if (!wk.passed) {
      buckets.weekday_dropped_or_invented.push(id);
      flagged = true;
    }

    // Check if inlineLead was stitched despite >= 50% word overlap with rest of enBody
    if (enTitle && enBody.startsWith(`${enTitle}: `)) {
      const rest = enBody.slice(enTitle.length + 2);
      if (!shouldStitchHeadline(enTitle, rest)) {
        buckets.headline_duplicated_in_lead.push(id);
      }
    }

    const sc = checkFinalScriptAndDialect(tiBody);
    if (!sc.passed) {
      buckets.script_or_dialect_leak.push(id);
      flagged = true;
    }

    if (flagged) buckets.any_flag.push(id);
  }

  console.log(`=== G10 OFFLINE GUARD REPLAY (${inFile}, n=${items.length}) ===`);
  for (const [k, ids] of Object.entries(buckets)) {
    const sample = ids.slice(0, showIds).join(', ');
    console.log(`- ${k}: ${ids.length}${sample ? `  [sample: ${sample}]` : ''}`);
  }
}

main();
