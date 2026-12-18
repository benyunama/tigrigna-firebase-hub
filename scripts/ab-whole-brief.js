#!/usr/bin/env node
'use strict';

/**
 * Read-Only A/B Eval: Sentence-by-Sentence (`full100_sft_v5`) vs. Whole-Brief (`full100_sft_v5_whole`)
 * ----------------------------------------------------------------------------------------------------
 * Loads 15 live `full100_sft_v5` briefs from `live_v5_sample15.json` (or Firestore public REST),
 * translates each brief in 1 call via `wholeArticleMode: true` against `LLM_ENDPOINT_URL`,
 * scores both sides with `verifyTigrignaHardRules()`, prints a side-by-side summary table,
 * and saves blinded pairs (`ab_whole_brief_output.txt`) + raw JSON (`ab_whole_brief_results.json`).
 *
 * Writes NOTHING to Firestore or Telegram.
 */

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const HUB_DIR = path.resolve(__dirname, '..');
const {
  translateWireItem,
  summarizeEnglishForTranslation,
  verifyTigrignaHardRules,
  checkScoreGuard,
} = require(path.join(HUB_DIR, 'functions', 'sports-feed'));
const { buildCompletionsUrl } = require(path.join(HUB_DIR, 'functions', 'gateway-utils'));

const PUBLIC_ARTICLES_REST =
  'https://firestore.googleapis.com/v1/projects/tigrigna-heritage-hub/databases/(default)/documents/apps/sports/articles?pageSize=100';
const REQUEST_TIMEOUT_MS = 120000;
const SAMPLE_LIMIT = 15;

function computeGeezRatioPct(text) {
  const compact = String(text || '').replace(/\s+/g, '');
  if (!compact.length) return 0;
  const geez = (compact.match(/[\u1200-\u137C]/g) || []).length;
  return (geez / compact.length) * 100;
}

async function loadSampleBriefs(limit = SAMPLE_LIMIT) {
  const candidates = [
    path.resolve(process.cwd(), 'live_v5_sample15.json'),
    path.join(HUB_DIR, 'live_v5_sample15.json'),
    path.join(__dirname, 'live_v5_sample15.json'),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) {
      const parsed = JSON.parse(fs.readFileSync(p, 'utf8'));
      if (Array.isArray(parsed) && parsed.length > 0) {
        console.log(`[AB Eval] Loaded ${Math.min(limit, parsed.length)} briefs from ${p}`);
        return parsed.slice(0, limit);
      }
    }
  }

  console.log('[AB Eval] live_v5_sample15.json not found locally — reading from Firestore REST (read-only)...');
  const res = await fetch(PUBLIC_ARTICLES_REST);
  if (!res.ok) throw new Error(`Firestore REST HTTP ${res.status}`);
  const data = await res.json();
  const fv = (f, k) =>
    f?.[k]?.stringValue ??
    f?.[k]?.timestampValue ??
    (f?.[k]?.integerValue !== undefined ? Number(f[k].integerValue) : '');

  const arts = (Array.isArray(data.documents) ? data.documents : [])
    .map((doc) => {
      const f = doc.fields || {};
      return {
        id: String(doc.name || '').split('/').pop() || '',
        modelTag: String(fv(f, 'modelTag') || ''),
        tag: String(fv(f, 'tag') || 'NEWS'),
        enTitle: String(fv(f, 'enTitle') || ''),
        enBody: String(fv(f, 'enBody') || fv(f, 'enSummary') || ''),
        tiBody: String(fv(f, 'tiBody') || fv(f, 'tiSummary') || ''),
        publishedAt: String(fv(f, 'publishedAt') || ''),
        retryCount: Number(fv(f, 'retryCount')) || 0,
      };
    })
    .filter((a) => a.modelTag === 'full100_sft_v5' && a.enBody && a.tiBody)
    .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt))
    .slice(0, limit);

  console.log(`[AB Eval] Loaded ${arts.length} live full100_sft_v5 briefs from Firestore.`);
  return arts;
}

function summarizeSide(rows, keyPrefix) {
  const n = rows.length || 1;
  let passed = 0;
  let retried = 0;
  let digMismatch = 0;
  let totalLen = 0;
  let totalGeez = 0;

  for (const r of rows) {
    const s = r[keyPrefix];
    if (!s) continue;
    if (s.critic.passed) passed++;
    if (s.retryCount > 0) retried++;
    if (s.digitMismatch) digMismatch++;
    totalLen += (s.tiBody || '').length;
    totalGeez += computeGeezRatioPct(s.tiBody || '');
  }

  return {
    count: rows.length,
    passPct: ((passed / n) * 100).toFixed(1),
    retryPct: ((retried / n) * 100).toFixed(1),
    geezPct: (totalGeez / n).toFixed(1),
    digMismatches: digMismatch,
    avgLen: Math.round(totalLen / n),
  };
}

function pad(val, w) {
  const s = String(val ?? '');
  return s.length >= w ? s : s + ' '.repeat(w - s.length);
}

async function main() {
  const endpointRaw = String(process.env.LLM_ENDPOINT_URL || '').trim();
  const apiKey = String(process.env.LLM_API_KEY || '').trim();
  const modelTag = String(process.env.LLM_MODEL_TAG || 'full100_sft_v5').trim();

  if (!endpointRaw) {
    throw new Error('Missing LLM_ENDPOINT_URL environment variable.');
  }
  if (!apiKey) {
    throw new Error('Missing LLM_API_KEY environment variable.');
  }
  const completionsUrl = buildCompletionsUrl(endpointRaw);
  if (!completionsUrl) {
    throw new Error(`Invalid LLM_ENDPOINT_URL: ${endpointRaw}`);
  }

  const briefs = await loadSampleBriefs(SAMPLE_LIMIT);
  if (!briefs.length) {
    throw new Error('No full100_sft_v5 briefs found to evaluate.');
  }

  const results = [];
  for (let i = 0; i < briefs.length; i++) {
    const b = briefs[i];
    const sum = summarizeEnglishForTranslation(b.enTitle, b.enBody, { maxSentences: 3 });
    const t0 = Date.now();
    let wholeTi = '';
    let wholeRetry = 0;
    let wholeRepairs = [];
    let wholeErr = '';

    try {
      const tr = await translateWireItem(
        {
          type: 'NEWS',
          enTitle: b.enTitle,
          enBody: b.enBody,
          summaryLines: sum.lines,
        },
        {
          completionsUrl,
          apiKey,
          modelTag,
          timeoutMs: REQUEST_TIMEOUT_MS,
          wholeArticleMode: true,
        }
      );
      wholeTi = tr.tiBody || '';
      wholeRetry = Number(tr.retryCount) || 0;
      wholeRepairs = Array.isArray(tr.criticRepairs) ? tr.criticRepairs : [];
    } catch (err) {
      wholeErr = err?.message || String(err);
    }

    const elapsedMs = Date.now() - t0;
    const sentCritic = verifyTigrignaHardRules(b.enBody, b.tiBody);
    const wholeCritic = verifyTigrignaHardRules(b.enBody, wholeTi);
    const sentDig = checkScoreGuard(b.enBody, b.tiBody).needsRetry;
    const wholeDig = checkScoreGuard(b.enBody, wholeTi).needsRetry;

    results.push({
      index: i + 1,
      id: b.id,
      tag: b.tag,
      enTitle: b.enTitle,
      enBody: b.enBody,
      elapsedMs,
      wholeErr,
      sentence: {
        modelTag: 'full100_sft_v5',
        tiBody: b.tiBody,
        retryCount: Number(b.retryCount) || 0,
        critic: { passed: sentCritic.passed, reasons: sentCritic.reasons },
        digitMismatch: sentDig,
      },
      whole: {
        modelTag: 'full100_sft_v5_whole',
        tiBody: wholeTi,
        retryCount: wholeRetry,
        criticRepairs: wholeRepairs,
        critic: { passed: wholeCritic.passed, reasons: wholeCritic.reasons },
        digitMismatch: wholeDig,
      },
    });

    console.log(
      `[${i + 1}/${briefs.length}] [${b.tag}] ${elapsedMs}ms | sent=${sentCritic.passed ? 'PASS' : 'FAIL'} | whole=${
        wholeErr ? `ERR(${wholeErr})` : wholeCritic.passed ? 'PASS' : 'FAIL'
      } (retry=${wholeRetry})`
    );
  }

  const sentStats = summarizeSide(results, 'sentence');
  const wholeStats = summarizeSide(results, 'whole');

  const tableLines = [
    '\n=== A/B SUMMARY: SENTENCE-BY-SENTENCE vs. WHOLE-BRIEF ===',
    [
      pad('MODE', 22),
      pad('COUNT', 6),
      pad('PASS%', 8),
      pad('RETRY%', 8),
      pad('GEEZ%', 8),
      pad('DIG_ERR', 8),
      'AVG_LEN',
    ].join(' | '),
    '-'.repeat(78),
    [
      pad('full100_sft_v5', 22),
      pad(sentStats.count, 6),
      pad(`${sentStats.passPct}%`, 8),
      pad(`${sentStats.retryPct}%`, 8),
      pad(`${sentStats.geezPct}%`, 8),
      pad(sentStats.digMismatches, 8),
      `${sentStats.avgLen}c`,
    ].join(' | '),
    [
      pad('full100_sft_v5_whole', 22),
      pad(wholeStats.count, 6),
      pad(`${wholeStats.passPct}%`, 8),
      pad(`${wholeStats.retryPct}%`, 8),
      pad(`${wholeStats.geezPct}%`, 8),
      pad(wholeStats.digMismatches, 8),
      `${wholeStats.avgLen}c`,
    ].join(' | '),
  ];
  console.log(tableLines.join('\n'));

  // Build blinded Model A vs Model B output with answer key at the very bottom
  const blindLines = [
    ...tableLines,
    '\n=== BLIND SIDE-BY-SIDE PAIRS (score digits & entities first, then fluency) ===',
  ];
  const answerKey = [];

  for (const r of results) {
    const flip = crypto.createHash('sha256').update(String(r.id || r.index)).digest()[0] % 2 === 1;
    const aSide = flip ? r.whole : r.sentence;
    const bSide = flip ? r.sentence : r.whole;
    blindLines.push(`\n[${r.index}] [${r.tag}] EN: ${r.enBody}`);
    blindLines.push(
      `  Model A (${aSide.critic.passed ? 'CRITIC PASS' : 'CRITIC: ' + aSide.critic.reasons.join(', ')}): ${aSide.tiBody || '(empty)'}`
    );
    blindLines.push(
      `  Model B (${bSide.critic.passed ? 'CRITIC PASS' : 'CRITIC: ' + bSide.critic.reasons.join(', ')}): ${bSide.tiBody || '(empty)'}`
    );
    answerKey.push(`#${r.index}: A=${aSide.modelTag}, B=${bSide.modelTag}`);
  }

  blindLines.push('\n=== BLIND ANSWER KEY ===');
  blindLines.push(answerKey.join(' | '));
  blindLines.push('');

  const txtOutPath = path.resolve(process.cwd(), 'ab_whole_brief_output.txt');
  const jsonOutPath = path.resolve(process.cwd(), 'ab_whole_brief_results.json');
  fs.writeFileSync(txtOutPath, blindLines.join('\n'), 'utf8');
  fs.writeFileSync(
    jsonOutPath,
    JSON.stringify({ summary: { sentence: sentStats, whole: wholeStats }, results }, null, 2),
    'utf8'
  );
  console.log(`\nSaved blinded pairs -> ${txtOutPath}`);
  console.log(`Saved raw results   -> ${jsonOutPath}`);
}

main().catch((err) => {
  console.error('[AB Eval] Error:', err?.message || err);
  process.exit(1);
});
