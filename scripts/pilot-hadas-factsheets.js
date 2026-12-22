'use strict';

/**
 * Part 7: 30-Article Hadas Ertra Sports Fact-Sheet Pilot (`scripts/pilot-hadas-factsheets.js`)
 * -------------------------------------------------------------------------------------------
 * Extracts structured English fact sheets from pre-October-2026 native Hadas Ertra sports
 * articles to build `fact_sheet_en -> native_ti` training pairs for v6.
 *
 * Defaults to `--dry-run`. Run with `--apply` + `EXTRACT_API_KEY` to call Gemini Flash.
 *
 * Usage:
 *   node scripts/pilot-hadas-factsheets.js --in <hadas_sports.jsonl> [--limit 30] [--apply]
 */

const fs = require('node:fs');
const path = require('node:path');
const { callGeminiJson, resolveNewestGeminiFlashModel } = require('../functions/meaning-check');

const TEMPORAL_FIREWALL = '2026-10-01';

function buildReverseExtractPrompt(tiArticle) {
  return [
    'You are building an English structured fact sheet from a native Eritrean Tigrigna sports article.',
    'Extract ONLY facts explicitly stated in the Tigrigna text. Never invent facts, scores, or dates.',
    'Return strict JSON with keys:',
    '{"event_type":"MATCH|TRANSFER|INJURY|TOURNAMENT|CYCLING|ATHLETICS|OTHER","competition":"","teams":[],"players":[],"score":"","key_facts":[],"date_if_stated":""}',
    '',
    `Tigrigna Article:\n${String(tiArticle || '').trim()}`,
  ].join('\n');
}

async function main() {
  const apply = process.argv.includes('--apply');
  const inIdx = process.argv.indexOf('--in');
  const inFile = inIdx >= 0 ? process.argv[inIdx + 1] : '';
  const limIdx = process.argv.indexOf('--limit');
  const limit = limIdx >= 0 ? Math.max(1, Math.min(50, Number(process.argv[limIdx + 1]) || 30)) : 30;

  if (!inFile || !fs.existsSync(path.resolve(inFile))) {
    console.log(`=== Hadas Ertra Fact-Sheet Pilot (limit=${limit}, firewall < ${TEMPORAL_FIREWALL}) ===`);
    console.log('Pass --in <hadas_sports.jsonl> (pre-October-2026 native sports articles) to run.');
    return;
  }

  const all = fs
    .readFileSync(path.resolve(inFile), 'utf8')
    .split(/\r?\n/)
    .filter(Boolean)
    .map((l) => JSON.parse(l))
    .filter((r) => !r.issue_date || String(r.issue_date) < TEMPORAL_FIREWALL)
    .slice(0, limit);

  if (!apply) {
    console.log(`[Pilot Dry-Run] Loaded ${all.length} pre-${TEMPORAL_FIREWALL} articles from ${inFile}. Pass --apply with EXTRACT_API_KEY to extract.`);
    return;
  }

  const apiKey = String(process.env.EXTRACT_API_KEY || '').trim();
  if (!apiKey) {
    console.error('EXTRACT_API_KEY is required for --apply.');
    process.exit(1);
  }

  const modelUsed = await resolveNewestGeminiFlashModel(apiKey);
  const outDir = path.join(__dirname, '..', 'data', 'v6');
  fs.mkdirSync(outDir, { recursive: true });
  const outPath = path.join(outDir, 'hadas_factsheet_pilot30.jsonl');

  let okCount = 0;
  const outLines = [];
  for (const row of all) {
    const tiText = String(row.text || row.tiBody || row.article || '').trim();
    if (!tiText) continue;
    try {
      const factSheet = await callGeminiJson({ apiKey, model: modelUsed, prompt: buildReverseExtractPrompt(tiText) });
      if (factSheet && Array.isArray(factSheet.key_facts) && factSheet.key_facts.length > 0) {
        okCount++;
        outLines.push(JSON.stringify({ issue_date: row.issue_date || '', model_used: modelUsed, fact_sheet_en: factSheet, native_ti: tiText }));
      }
    } catch (err) {
      console.warn(`Row failed: ${err?.message || err}`);
    }
  }

  fs.writeFileSync(outPath, `${outLines.join('\n')}\n`, 'utf8');
  console.log(`=== Hadas Ertra Pilot Complete (${modelUsed}) ===`);
  console.log(`Extracted: ${okCount}/${all.length} -> ${outPath}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
