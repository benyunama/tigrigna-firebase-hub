'use strict';

/**
 * G7: Independent Back-Translation Meaning Check (`functions/meaning-check.js`)
 * -----------------------------------------------------------------------------
 * Translates Tigrigna back to English and judges semantic fidelity against the
 * original English brief using an independent model (`BT_PROVIDER` / `BT_API_KEY`).
 *
 * Default provider: Google Gemini Flash (`gemini-2.5-flash`, overridable via `BT_MODEL`).
 * Returns JSON:
 *   { who_did_what_ok, polarity_ok, rank_position_ok, numbers_ok, entities_ok,
 *     invented_facts: [], verdict: 'pass' | 'fail' | 'skipped', reason, backTranslationEn }
 */

const FALLBACK_GEMINI_FLASH_MODEL = 'gemini-2.5-flash';
const DEFAULT_BT_TIMEOUT_MS = 20000;
let _cachedNewestFlashModel = null;

async function resolveNewestGeminiFlashModel(apiKey, { fetchImpl = fetch, timeoutMs = 8000 } = {}) {
  if (_cachedNewestFlashModel) return _cachedNewestFlashModel;
  if (!apiKey) return FALLBACK_GEMINI_FLASH_MODEL;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const url = `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}`;
    const res = await fetchImpl(url, { signal: ctrl.signal });
    if (!res.ok) return FALLBACK_GEMINI_FLASH_MODEL;
    const data = await res.json();
    const models = Array.isArray(data?.models) ? data.models : [];
    const flashCandidates = models
      .filter((m) => Array.isArray(m.supportedGenerationMethods) && m.supportedGenerationMethods.includes('generateContent'))
      .map((m) => String(m.name || '').replace(/^models\//, ''))
      .filter((name) => /^gemini-\d+(?:\.\d+)?-flash(?:-\d+)?$/i.test(name));
    if (flashCandidates.length > 0) {
      flashCandidates.sort((a, b) => {
        const va = (a.match(/gemini-(\d+(?:\.\d+)?)/i) || [0, '0'])[1];
        const vb = (b.match(/gemini-(\d+(?:\.\d+)?)/i) || [0, '0'])[1];
        return parseFloat(vb) - parseFloat(va);
      });
      _cachedNewestFlashModel = flashCandidates[0];
      return _cachedNewestFlashModel;
    }
  } catch {
    // fallback cleanly
  } finally {
    clearTimeout(timer);
  }
  return FALLBACK_GEMINI_FLASH_MODEL;
}

function resolveBackTranslationConfig(env = process.env) {
  const provider = String(env.BT_PROVIDER || 'gemini').trim().toLowerCase();
  const apiKey = String(env.BT_API_KEY || '').trim();
  const model = String(env.BT_MODEL || '').trim();
  const maxCallsPerRun = Math.max(1, Math.min(200, Number(env.BT_MAX_CALLS_PER_RUN) || 40));
  return {
    provider,
    apiKey,
    model,
    maxCallsPerRun,
    configured: Boolean(apiKey),
  };
}

function buildJudgePrompt(enSource, tiOutput) {
  return [
    'You are a strict Eritrean Tigrigna-to-English news accuracy judge.',
    'Step 1: Translate the Tigrigna text faithfully into literal English.',
    'Step 2: Compare that back-translation against the Original English source.',
    'Fail ("verdict": "fail") if ANY of the following occur:',
    '- Reversed meaning/polarity (e.g., resigned vs denied rumours, squandered lead vs came from behind, lost at home vs away, club legend vs enemy, exasperation vs pleased).',
    '- Wrong or substituted entities, clubs, venues, objects (e.g., Mercedes -> bicycle, Manchester City -> town/ከተማ, Aston Villa -> Valencia).',
    '- Invented facts, numbers, ranks, weekdays, or nationalities not in the Original English.',
    '- Certainty upgraded from rumour/report to confirmed fact.',
    '',
    'Return ONLY valid JSON with these exact keys:',
    '{"backTranslationEn":"...","who_did_what_ok":true,"polarity_ok":true,"rank_position_ok":true,"numbers_ok":true,"entities_ok":true,"invented_facts":[],"verdict":"pass","reason":""}',
    '',
    `Original English:\n${String(enSource || '').trim()}`,
    '',
    `Tigrigna Output:\n${String(tiOutput || '').trim()}`,
  ].join('\n');
}

function normalizeJudgeVerdict(rawObj) {
  const obj = rawObj && typeof rawObj === 'object' ? rawObj : {};
  const who_did_what_ok = Boolean(obj.who_did_what_ok);
  const polarity_ok = Boolean(obj.polarity_ok);
  const rank_position_ok = obj.rank_position_ok !== undefined ? Boolean(obj.rank_position_ok) : true;
  const numbers_ok = Boolean(obj.numbers_ok);
  const entities_ok = Boolean(obj.entities_ok);
  const invented_facts = Array.isArray(obj.invented_facts) ? obj.invented_facts.map(String).filter(Boolean) : [];
  const allOk = who_did_what_ok && polarity_ok && rank_position_ok && numbers_ok && entities_ok && invented_facts.length === 0;
  const rawVerdict = String(obj.verdict || '').trim().toLowerCase();
  const verdict = rawVerdict === 'pass' && allOk ? 'pass' : 'fail';
  return {
    who_did_what_ok,
    polarity_ok,
    rank_position_ok,
    numbers_ok,
    entities_ok,
    invented_facts,
    verdict,
    reason: String(obj.reason || (verdict === 'fail' ? 'semantic_mismatch' : '')).trim(),
    backTranslationEn: String(obj.backTranslationEn || '').trim(),
  };
}

async function callGeminiJson({ apiKey, model, prompt, fetchImpl = fetch, timeoutMs = DEFAULT_BT_TIMEOUT_MS }) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: {
          temperature: 0,
          responseMimeType: 'application/json',
        },
      }),
      signal: ctrl.signal,
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new Error(`Gemini HTTP ${res.status}: ${txt.slice(0, 180)}`);
    }
    const data = await res.json();
    const text = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
    const cleaned = String(text).replace(/^```json\s*|\s*```$/g, '').trim();
    return JSON.parse(cleaned);
  } finally {
    clearTimeout(timer);
  }
}

async function runMeaningCheck(enSource, tiOutput, { env = process.env, fetchImpl = fetch, timeoutMs = DEFAULT_BT_TIMEOUT_MS } = {}) {
  const cfg = resolveBackTranslationConfig(env);
  if (!cfg.configured) {
    return {
      who_did_what_ok: null,
      polarity_ok: null,
      rank_position_ok: null,
      numbers_ok: null,
      entities_ok: null,
      invented_facts: [],
      verdict: 'skipped',
      reason: 'missing_bt_api_key',
      backTranslationEn: '',
      provider: cfg.provider,
      model: cfg.model,
    };
  }

  const modelUsed = cfg.model || (await resolveNewestGeminiFlashModel(cfg.apiKey, { fetchImpl }));
  const prompt = buildJudgePrompt(enSource, tiOutput);
  const raw = await callGeminiJson({ apiKey: cfg.apiKey, model: modelUsed, prompt, fetchImpl, timeoutMs });
  return {
    ...normalizeJudgeVerdict(raw),
    provider: cfg.provider,
    model: modelUsed,
  };
}

module.exports = {
  DEFAULT_GEMINI_FLASH_MODEL: FALLBACK_GEMINI_FLASH_MODEL,
  resolveNewestGeminiFlashModel,
  resolveBackTranslationConfig,
  buildJudgePrompt,
  normalizeJudgeVerdict,
  callGeminiJson,
  runMeaningCheck,
};
