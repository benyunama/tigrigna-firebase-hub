#!/usr/bin/env node
'use strict';

/**
 * Local Offline HITL Batch Script (`scripts/hitl-offline-batch.js`)
 * -----------------------------------------------------------------
 * Zero live Firestore writes, zero Telegram calls, zero external npm dependencies.
 *
 * Modes:
 *   1. Batch generation (default):
 *      Reads an archived English briefs `.jsonl` (or `.json` array), runs
 *      sentence-by-sentence `full100_sft_v5` + `verifyTigrignaHardRules()` +
 *      digit-parity + failure-bucket tagging, and writes:
 *        - Train review queue `.jsonl` (`split: "train"`)
 *        - Frozen ~15% deterministic eval split `.jsonl` (`split: "eval"`, hashed by `articleId`)
 *      Output rows are 100% compatible with `?admin=1` / DPO export:
 *        `{ articleId, split, modelTag, prompt, rejected, chosen, reviewStatus, failureBuckets, ... }`
 *
 *   2. DPO export (`--export-dpo`):
 *      Reads a reviewed queue `.jsonl`, strictly excludes `split === "eval"`,
 *      and writes clean DPO pairs (`prompt`, `chosen`, `rejected`) for items
 *      with `reviewStatus === "edited"` (valid values: `approved|edited|rejected|skipped`).
 *
 * Usage:
 *   node scripts/hitl-offline-batch.js --in archived_briefs.jsonl --out hitl_review_queue.jsonl
 *   node scripts/hitl-offline-batch.js --in archived_briefs.jsonl --dry-run
 *   node scripts/hitl-offline-batch.js --export-dpo --in hitl_review_queue.jsonl --dpo-out v6_dpo_train.jsonl
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const { verifyTigrignaHardRules, translateWireItem } = require('../functions/sports-feed');
const { checkFactLock, checkMissingSubjectLead } = require('../functions/pre-publish-guard');

const DEFAULT_MODEL_TAG = 'full100_sft_v5';
const DEFAULT_EVAL_RATIO = 0.15;
const VALID_REVIEW_STATUSES = new Set(['approved', 'edited', 'rejected', 'skipped']);

function parseArgs(argv) {
  const args = {
    inPath: '',
    outPath: 'hitl_review_queue.jsonl',
    evalOutPath: 'hitl_frozen_eval.jsonl',
    dpoOutPath: 'v6_dpo_train.jsonl',
    evalRatio: DEFAULT_EVAL_RATIO,
    limit: 0,
    dryRun: false,
    exportDpo: false,
  };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--in' && argv[i + 1]) args.inPath = argv[++i];
    else if (a === '--out' && argv[i + 1]) args.outPath = argv[++i];
    else if (a === '--eval-out' && argv[i + 1]) args.evalOutPath = argv[++i];
    else if (a === '--dpo-out' && argv[i + 1]) args.dpoOutPath = argv[++i];
    else if (a === '--eval-ratio' && argv[i + 1]) args.evalRatio = Math.max(0.05, Math.min(0.5, Number(argv[++i]) || DEFAULT_EVAL_RATIO));
    else if (a === '--limit' && argv[i + 1]) args.limit = Math.max(0, Number(argv[++i]) || 0);
    else if (a === '--dry-run') args.dryRun = true;
    else if (a === '--export-dpo') args.exportDpo = true;
  }
  return args;
}

/**
 * Deterministic ~15% frozen eval split by articleId (SHA-256 modulo 1000).
 * Ensures the same articleId ALWAYS lands in the same split across runs.
 */
function assignDeterministicSplit(articleId, evalRatio = DEFAULT_EVAL_RATIO) {
  const key = String(articleId || '').trim();
  const digest = crypto.createHash('sha256').update(`leon_hitl_eval_v1:${key}`).digest();
  const bucket = digest.readUInt32BE(0) % 1000;
  const threshold = Math.round(evalRatio * 1000);
  return bucket < threshold ? 'eval' : 'train';
}

function readJsonOrJsonl(filePath) {
  const raw = fs.readFileSync(filePath, 'utf8').trim();
  if (!raw) return [];
  if (raw.startsWith('[')) {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  }
  return raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

function writeJsonl(filePath, rows) {
  const abs = path.resolve(filePath);
  const content = rows.map((r) => JSON.stringify(r)).join('\n') + (rows.length ? '\n' : '');
  fs.writeFileSync(abs, content, 'utf8');
  return abs;
}

function extractDigitSet(text) {
  const matches = String(text || '').match(/\d+(?:\.\d+)?/g);
  return matches ? [...new Set(matches)].sort() : [];
}

function checkBidirectionalDigitParity(enText, tiText) {
  const enDigits = extractDigitSet(enText);
  const tiDigits = extractDigitSet(tiText);
  const missingInTi = enDigits.filter((d) => !tiDigits.includes(d));
  const extraInTi = tiDigits.filter((d) => !enDigits.includes(d));
  return {
    ok: missingInTi.length === 0 && extraInTi.length === 0,
    missingInTi,
    extraInTi,
  };
}

function buildDpoPrompt(enTitle, enBody) {
  const title = String(enTitle || '').trim();
  const body = String(enBody || '').trim();
  const combined = title && body && !body.startsWith(title) ? `${title}: ${body}` : body || title;
  return `Translate this football news brief into crisp, natural Eritrean Tigrigna without inventing facts or altering numbers:\n${combined}`;
}

function classifyFailureBuckets({ enBrief, tiTitle, tiBody, hardRules, digitParity, factLock, subjectCheck }) {
  const buckets = new Set();
  if (!digitParity.ok) buckets.add('DIGIT_PARITY');
  if (!factLock.pass) {
    for (const err of factLock.errors) {
      if (err.startsWith('club_')) buckets.add('ENTITY_DRIFT');
      else if (err.startsWith('score_') || err.startsWith('minute_')) buckets.add('DIGIT_PARITY');
      else buckets.add('FACT_LOCK');
    }
  }
  if (!subjectCheck.pass) buckets.add('MISSING_SUBJECT');

  const reasons = Array.isArray(hardRules?.reasons) ? hardRules.reasons : [];
  for (const r of reasons) {
    const s = String(r || '').toLowerCase();
    if (s.includes('amharic') || s.includes('tigray') || s.includes('dialect')) buckets.add('DIALECT_BLEED');
    else if (s.includes('repeat') || s.includes('loop')) buckets.add('REPETITION_LOOP');
    else if (s.includes('latin') || s.includes('ellipsis') || s.includes('truncat')) buckets.add('LATIN_OR_ELLIPSIS');
    else if (s.includes('digit') || s.includes('number')) buckets.add('DIGIT_PARITY');
    else if (s.includes('garble') || s.includes('royal') || s.includes('prior')) buckets.add('HALLUCINATION');
    else buckets.add('HARD_RULE_OTHER');
  }

  if (buckets.size === 0) buckets.add('CLEAN');
  return [...buckets];
}

function runExportDpo(args) {
  if (!args.inPath) {
    console.error('Error: --in <reviewed_queue.jsonl> is required for --export-dpo');
    process.exit(1);
  }
  const rows = readJsonOrJsonl(args.inPath);
  const dpoPairs = [];
  let excludedEval = 0;
  let approvedCount = 0;
  let rejectedCount = 0;
  let skippedCount = 0;

  for (const row of rows) {
    const articleId = String(row.articleId || row.id || '').trim();
    const split = row.split || assignDeterministicSplit(articleId, args.evalRatio);
    if (split === 'eval') {
      excludedEval++;
      continue;
    }

    const status = String(row.reviewStatus || '').trim().toLowerCase();
    if (!VALID_REVIEW_STATUSES.has(status)) {
      skippedCount++;
      continue;
    }
    if (status === 'approved') {
      approvedCount++;
      continue;
    }
    if (status === 'rejected') {
      rejectedCount++;
      continue;
    }
    if (status === 'skipped') {
      skippedCount++;
      continue;
    }

    // status === 'edited' -> emit clean DPO pair (prompt, chosen, rejected)
    const prompt = String(row.prompt || buildDpoPrompt(row.enTitle, row.enBody)).trim();
    const rejected = String(row.rejected || row.originalTiBody || '').trim();
    const chosen = String(row.chosen || row.tiBody || '').trim();
    if (!prompt || !rejected || !chosen || rejected === chosen) {
      skippedCount++;
      continue;
    }

    dpoPairs.push({
      articleId,
      modelTag: row.modelTag || DEFAULT_MODEL_TAG,
      reviewStatus: 'edited',
      prompt,
      chosen,
      rejected,
      failureBuckets: Array.isArray(row.failureBuckets) ? row.failureBuckets : [],
      exportedAt: new Date().toISOString(),
    });
  }

  const outAbs = writeJsonl(args.dpoOutPath, dpoPairs);
  console.log(`[HITL DPO Export] Read ${rows.length} rows -> wrote ${dpoPairs.length} DPO pairs to ${outAbs}`);
  console.log(
    `  Excluded frozen eval: ${excludedEval} | Approved (SFT): ${approvedCount} | Rejected: ${rejectedCount} | Skipped/Pending: ${skippedCount}`
  );
}

async function runBatchGeneration(args) {
  if (!args.inPath) {
    console.error('Error: --in <archived_briefs.jsonl> is required');
    process.exit(1);
  }

  const llmUrl = String(process.env.LLM_ENDPOINT_URL || '').trim();
  const apiKey = String(process.env.LLM_API_KEY || '').trim();
  if (!args.dryRun && (!llmUrl || !apiKey)) {
    console.error('Error: LLM_ENDPOINT_URL and LLM_API_KEY must be set (or pass --dry-run to audit existing translations).');
    process.exit(1);
  }

  let items = readJsonOrJsonl(args.inPath);
  if (args.limit > 0) items = items.slice(0, args.limit);

  const trainQueue = [];
  const evalFrozen = [];
  const bucketCounts = {};

  for (let idx = 0; idx < items.length; idx++) {
    const raw = items[idx] || {};
    const enTitle = String(raw.enTitle || raw.title || '').trim();
    const enBody = String(raw.enBody || raw.enSummary || raw.description || '').trim();
    const enBrief = enTitle && enBody && !enBody.startsWith(enTitle) ? `${enTitle}: ${enBody}` : enBody || enTitle;
    const articleId =
      String(raw.articleId || raw.id || '').trim() ||
      crypto.createHash('sha256').update(enBrief || `row_${idx}`).digest('hex').slice(0, 16);

    const split = assignDeterministicSplit(articleId, args.evalRatio);
    let tiBody = String(raw.tiBody || raw.tiSummary || raw.rejected || '').trim();
    let tiTitle = String(raw.tiTitle || '').trim();
    let retryCount = 0;

    if (!args.dryRun) {
      const tr = await translateWireItem(
        {
          id: articleId,
          type: raw.type || 'NEWS',
          tag: raw.tag || 'RSS',
          enTitle,
          enBody: enBody || enTitle,
        },
        {
          llmUrl,
          apiKey,
          wholeArticleMode: false, // strictly sentence-by-sentence full100_sft_v5
        }
      );
      tiBody = String(tr?.tiBody || tr?.tiSummary || '').trim();
      tiTitle = String(tr?.tiTitle || '').trim();
      retryCount = Number(tr?.retryCount || 0);
    }

    const hardRules = verifyTigrignaHardRules(enBrief, tiBody, {
      isMatch: String(raw.type || 'NEWS').toUpperCase() === 'MATCH',
      isStrictFormula: false,
    });
    const digitParity = checkBidirectionalDigitParity(enBrief, tiBody);
    const factLock = checkFactLock(enBrief, tiBody);
    const subjectCheck = checkMissingSubjectLead(tiBody, tiTitle);

    const failureBuckets = classifyFailureBuckets({
      enBrief,
      tiTitle,
      tiBody,
      hardRules,
      digitParity,
      factLock,
      subjectCheck,
    });
    for (const b of failureBuckets) {
      bucketCounts[b] = (bucketCounts[b] || 0) + 1;
    }

    const record = {
      articleId,
      split,
      modelTag: DEFAULT_MODEL_TAG,
      translationMode: 'sentence_by_sentence',
      tag: raw.tag || 'RSS',
      enTitle,
      enBody,
      prompt: buildDpoPrompt(enTitle, enBody),
      rejected: tiBody,
      chosen: '',
      reviewStatus: 'skipped', // Reviewer sets to: approved | edited | rejected | skipped
      failureBuckets,
      digitParityOk: digitParity.ok,
      hardRulesPass: Boolean(hardRules?.ok ?? hardRules?.pass ?? true),
      hardRulesErrors: Array.isArray(hardRules?.reasons) ? hardRules.reasons : [],
      factLockErrors: factLock.errors,
      retryCount,
      createdAt: new Date().toISOString(),
    };

    if (split === 'eval') evalFrozen.push(record);
    else trainQueue.push(record);
  }

  const trainAbs = writeJsonl(args.outPath, trainQueue);
  const evalAbs = writeJsonl(args.evalOutPath, evalFrozen);

  console.log(`[HITL Offline Batch] Processed ${items.length} briefs (dryRun=${args.dryRun})`);
  console.log(`  Train review queue (${trainQueue.length}) -> ${trainAbs}`);
  console.log(`  Frozen ~${Math.round(args.evalRatio * 100)}% eval split (${evalFrozen.length}) -> ${evalAbs}`);
  console.log('  Failure buckets:', JSON.stringify(bucketCounts));
}

async function main() {
  const args = parseArgs(process.argv);
  if (args.exportDpo) {
    runExportDpo(args);
    return;
  }
  await runBatchGeneration(args);
}

if (require.main === module) {
  main().catch((err) => {
    console.error('[HITL Offline Batch] Fatal error:', err?.message || err);
    process.exit(1);
  });
}

module.exports = {
  assignDeterministicSplit,
  checkBidirectionalDigitParity,
  classifyFailureBuckets,
  buildDpoPrompt,
};
