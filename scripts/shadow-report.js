'use strict';

/**
 * Part 14.9: Daily Shadow Report (`scripts/shadow-report.js`)
 * -----------------------------------------------------------
 * Compares old RSS translation vs Part 14 fact-first shadow from `article_traces`
 * (or a local JSONL export): publish rate, hold reasons, G7 judge pass rate, paired difference.
 *
 * Usage: node scripts/shadow-report.js [--in traces.jsonl]
 */

const fs = require('node:fs');
const path = require('node:path');

function main() {
  const inIdx = process.argv.indexOf('--in');
  const inFile = inIdx >= 0 ? process.argv[inIdx + 1] : '';
  if (!inFile || !fs.existsSync(path.resolve(inFile))) {
    console.log('=== Part 14.9 Shadow Report ===');
    console.log('No local trace JSONL supplied (--in <file>). Run after 24h of shadow traces in Firestore.');
    return;
  }

  const rows = fs.readFileSync(path.resolve(inFile), 'utf8').split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
  let total = 0;
  let oldPass = 0;
  let ffPass = 0;
  const ffHoldReasons = {};

  for (const r of rows) {
    if (!r.factFirst) continue;
    total++;
    if (!r.wouldHold) oldPass++;
    if (r.factFirst.status === 'would_publish') ffPass++;
    else {
      const k = r.factFirst.reason || r.factFirst.status || 'held';
      ffHoldReasons[k] = (ffHoldReasons[k] || 0) + 1;
    }
  }

  const oldRate = total ? (oldPass / total) * 100 : 0;
  const ffRate = total ? (ffPass / total) * 100 : 0;
  console.log(`=== Part 14.9 Shadow Report (n=${total}) ===`);
  console.log(`Old pipeline pass rate:        ${oldPass}/${total} (${oldRate.toFixed(1)}%)`);
  console.log(`Fact-first shadow pass rate:   ${ffPass}/${total} (${ffRate.toFixed(1)}%)`);
  console.log(`Paired difference (FF - Old):  ${(ffRate - oldRate).toFixed(1)} pp`);
  console.log('Fact-first hold reasons:', JSON.stringify(ffHoldReasons));
}

main();
