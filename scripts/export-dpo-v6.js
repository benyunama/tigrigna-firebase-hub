#!/usr/bin/env node
'use strict';

/**
 * Offline v6 DPO Exporter & Zero-Overlap Verifier (`scripts/export-dpo-v6.js`)
 * ----------------------------------------------------------------------------
 * Reads reviewed DPO / `?admin=1` edit records, verifies `originalTiBody`
 * preservation semantics, strictly excludes the held-out frozen eval split,
 * and cross-checks zero overlap between `dpo_v6_train.jsonl`,
 * `factbrief_sft_v6.jsonl`, and the held-out eval split.
 */

const fs = require('fs');
const path = require('path');
const { assignDeterministicSplit } = require('./hitl-offline-batch');

const DEFAULT_DPO_OUT = path.resolve(__dirname, '../data/v6/dpo_v6_train.jsonl');
const DEFAULT_SFT_PATH = path.resolve(__dirname, '../data/v6/factbrief_sft_v6.jsonl');

function parseArgs(argv) {
  const args = {
    inPath: '',
    evalPath: '',
    sftPath: DEFAULT_SFT_PATH,
    outPath: DEFAULT_DPO_OUT,
  };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--in' && argv[i + 1]) args.inPath = path.resolve(argv[++i]);
    else if (a === '--eval' && argv[i + 1]) args.evalPath = path.resolve(argv[++i]);
    else if (a === '--sft' && argv[i + 1]) args.sftPath = path.resolve(argv[++i]);
    else if (a === '--out' && argv[i + 1]) args.outPath = path.resolve(argv[++i]);
  }
  return args;
}

function readJsonlSafe(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return [];
  const raw = fs.readFileSync(filePath, 'utf8').trim();
  if (!raw) return [];
  return raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => JSON.parse(l));
}

function verifyZeroEvalOverlap({ dpoRows = [], sftRows = [], evalRows = [] } = {}) {
  const evalIds = new Set(evalRows.map((r) => String(r?.articleId || r?.id || '')).filter(Boolean));
  const dpoEvalHits = [];
  const sftEvalHits = [];

  for (const r of dpoRows) {
    const id = String(r?.articleId || r?.id || '');
    if (id && (evalIds.has(id) || assignDeterministicSplit(id) === 'eval')) {
      dpoEvalHits.push(id);
    }
  }
  for (const r of sftRows) {
    const id = String(r?.articleId || r?.id || '');
    if (id && (evalIds.has(id) || assignDeterministicSplit(id) === 'eval')) {
      sftEvalHits.push(id);
    }
  }

  return {
    ok: dpoEvalHits.length === 0 && sftEvalHits.length === 0,
    dpoEvalHits,
    sftEvalHits,
  };
}

function runDpoV6Export(args) {
  const inputRows = readJsonlSafe(args.inPath);
  const evalRows = readJsonlSafe(args.evalPath);
  const sftRows = readJsonlSafe(args.sftPath);
  const evalIds = new Set(evalRows.map((r) => String(r?.articleId || r?.id || '')).filter(Boolean));

  const exported = [];
  let excludedEval = 0;
  let skippedUnchanged = 0;

  for (const row of inputRows) {
    const id = String(row?.articleId || row?.id || '').trim();
    if (id && (evalIds.has(id) || assignDeterministicSplit(id) === 'eval')) {
      excludedEval++;
      continue;
    }

    // Prefer originalTiBody / rejectedTiBody (preserved from first edit)
    const rejected = String(row?.rejected || row?.rejectedTiBody || row?.originalTiBody || '').trim();
    const chosen = String(row?.chosen || row?.chosenTiBody || row?.tiBody || '').trim();
    const prompt = String(row?.prompt || row?.enTitle || '').trim();
    if (!prompt || !rejected || !chosen || rejected === chosen) {
      skippedUnchanged++;
      continue;
    }

    exported.push({
      articleId: id,
      modelTag: row?.modelTag || 'full100_sft_v5',
      prompt,
      chosen,
      rejected,
      exportedAt: new Date().toISOString(),
    });
  }

  fs.mkdirSync(path.dirname(args.outPath), { recursive: true });
  fs.writeFileSync(args.outPath, exported.map((r) => JSON.stringify(r)).join('\n') + (exported.length ? '\n' : ''), 'utf8');

  const overlap = verifyZeroEvalOverlap({ dpoRows: exported, sftRows, evalRows });
  const summary = {
    dpoExported: exported.length,
    excludedEval,
    skippedUnchanged,
    sftChecked: sftRows.length,
    zeroEvalOverlap: overlap.ok,
    outPath: args.outPath,
  };
  console.log(JSON.stringify(summary, null, 2));
  if (!overlap.ok) {
    process.exitCode = 1;
  }
  return summary;
}

if (require.main === module) {
  runDpoV6Export(parseArgs(process.argv));
}

module.exports = {
  verifyZeroEvalOverlap,
  runDpoV6Export,
};
