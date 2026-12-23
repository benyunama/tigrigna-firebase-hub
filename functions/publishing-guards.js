'use strict';

/**
 * Fiska Sport Publishing Guards (GUARDRAILS.md v2 — Stage 1: G1-P1, G2, G3, G6, G8, G9)
 * ------------------------------------------------------------------------------------
 * Shared, deterministic guard functions used by:
 *   - functions/sports-feed.js (every ingestion path + post-translation shadow trace)
 *   - functions/test-guards.js (G10 unit tests)
 *   - scripts/replay-guards.js (G10 offline replay on fiska_news.jsonl)
 *   - scripts/hide-flagged-articles.js (G11 dry-run / apply cleanup)
 */

const fs = require('node:fs');
const path = require('node:path');
const { checkDialectPurity } = require('./entities-normalizer');

// ---------------------------------------------------------------------------
// G3: Weekday configuration (config/weekdays_ti.json)
// ---------------------------------------------------------------------------
const DEFAULT_WEEKDAYS_TI = Object.freeze({
  monday: 'ሰኑይ',
  tuesday: 'ሰሉስ',
  wednesday: 'ረቡዕ',
  thursday: 'ሓሙስ',
  friday: 'ዓርቢ',
  saturday: 'ቀዳም',
  sunday: 'ሰንበት',
  weekend: 'ቀዳመ-ሰንበት',
});

function loadWeekdaysConfig() {
  try {
    const p = path.join(__dirname, '..', 'config', 'weekdays_ti.json');
    if (fs.existsSync(p)) {
      const parsed = JSON.parse(fs.readFileSync(p, 'utf8'));
      const out = { ...DEFAULT_WEEKDAYS_TI };
      for (const k of Object.keys(DEFAULT_WEEKDAYS_TI)) {
        if (typeof parsed[k] === 'string' && parsed[k].trim()) {
          out[k] = parsed[k].trim();
        }
      }
      return out;
    }
  } catch {
    // fall back to defaults
  }
  return { ...DEFAULT_WEEKDAYS_TI };
}

const WEEKDAYS_TI = loadWeekdaysConfig();
const WEEKDAY_KEYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];

// ---------------------------------------------------------------------------
// G2: Shared source selection filters (all ingestion paths)
// ---------------------------------------------------------------------------
const WOMENS_FOOTBALL_TEXT_RE =
  /\b(?:wsl|barclays\s+wsl|women['’]?s\s+(?:super\s+league|premier\s+league|champions\s+league|world\s+cup|fa\s+cup|football|soccer|team|side|euro|league|cup|game|match)|uwcl|lionesses|wfc|ol\s+lyonnes|ladies\s+(?:fc|team|football)|female\s+football)\b/i;

const WOMENS_FOOTBALL_URL_RE =
  /(?:\/women(?:s|-s)?(?:\/|-|$)|\/wsl(?:\/|-|$)|women-?s-?super-?league|\/uwcl(?:\/|-|$)|\/lionesses(?:\/|-|$))/i;

const WOMENS_FOOTBALL_TI_RE = /(?:ደቂ\s*ኣንስትዮ|ዋይኤስኤል|WSL)/u;

const LIVE_BLOG_RE =
  /\b(?:live\s+online|live\s*blog|as\s+it\s+happened|minute-by-minute|matchday\s+live|live\s+updates?|live\s+coverage|live\s+text|follow\s+live)\b/i;

const LIVE_BLOG_URL_RE =
  /(?:\/live(?:blog|-blog|-updates|-text)?(?:\/|$|\?)|as-it-happened|minute-by-minute|matchday-live)/i;

const PROMO_TAIL_PATTERNS = [
  /\s*Seguir\s+leyendo\.?\s*$/i,
  /\s*Transfer\s+Talk\s+has\s+the\s+latest\.?\s*$/i,
  /\s*Read\s+more(?:\s+here)?(?:\.{1,3}|…)?\s*$/i,
  /\s*Follow\s+(?:all|our|the)\s+[^.!?]{0,120}(?:\.|…)?\s*$/i,
  /\s*[^.!?]{0,80}\blive\s+on\s+Sky(?:\s+Sports)?\.?\s*$/i,
  /\s*[^.!?]{0,120}\bon\s+the\s+Football\s+Italia\s+Liveblog\.?\s*$/i,
  /\s*[^.!?]{0,120}\bour\s+AS\s+USA\s+app[^.!?]*\.?\s*$/i,
  /\s*Get\s+closer\s+to\s+the\s+game![\s\S]*$/i,
  /\s*Dive\s+into\s+live\s+coverage[\s\S]*$/i,
  /\s*\/[a-z0-9]+(?:-[a-z0-9]+){2,}\/?\s*\.?\s*$/i,
];

const LOW_INFO_FORMAT_RE =
  /^(?:photo\s*:|watch\s*:|video\s*:|gallery\s*:|pictures?\s*:|in\s+pictures\s*:)|\b(?:\d+\s+things\s+(?:to\s+look\s+out\s+for|we\s+learned)|ranking\s+the\s+\d+\s+best|tactical\s+analysis\s*:|opinion\s*:|comment\s*:|mailbag\s*:)\b/i;

const POLITICAL_NOISE_RE =
  /\b(?:parliament|prime\s+minister|president\s+elect|election|airstrike|ceasefire|militia|rebel|sanctions|foreign\s+minister|diplomat|united\s+nations|refugee\s+crisis|war\s+crimes|military\s+coup)\b/i;

const CELEBRITY_FLUFF_RE =
  /\b(?:hollywood|red\s+carpet|box\s+office|netflix|oscars|grammys|kardashian|dune\s+part|movie\s+star|actor\s+interview)\b/i;

const STOPWORDS_EN = new Set([
  'the', 'and', 'for', 'that', 'with', 'this', 'from', 'have', 'will', 'are', 'was', 'were', 'been',
  'being', 'has', 'had', 'not', 'but', 'what', 'all', 'when', 'who', 'how', 'why', 'can', 'could',
  'would', 'should', 'into', 'over', 'after', 'before', 'about', 'their', 'there', 'they', 'them',
  'his', 'her', 'its', 'our', 'you', 'your', 'just', 'more', 'most', 'some', 'such', 'only', 'also',
  'very', 'here', 'than', 'then', 'out', 'off', 'now', 'new', 'one', 'two', 'say', 'says', 'said',
]);

function stripPromoTails(rawText) {
  let text = String(rawText || '').trim();
  if (!text) return { text: '', stripped: false, matched: [] };
  const matched = [];
  let changed = true;
  while (changed) {
    changed = false;
    for (const re of PROMO_TAIL_PATTERNS) {
      if (re.test(text)) {
        const m = text.match(re);
        if (m) matched.push(m[0].trim());
        text = text.replace(re, '').trim();
        changed = true;
      }
    }
  }
  return { text, stripped: matched.length > 0, matched };
}

function hasProperNounEn(text) {
  const s = String(text || '').trim();
  if (!s) return false;
  // Look for a capitalized word that is not purely at sentence start, or a known acronym/club pattern
  const tokens = s.split(/\s+/);
  for (let i = 0; i < tokens.length; i++) {
    const clean = tokens[i].replace(/^[^A-Za-zÀ-ÿ]+|[^A-Za-zÀ-ÿ']+$/g, '');
    if (clean.length < 2) continue;
    if (/^[A-Z]{2,}$/.test(clean)) return true;
    if (i > 0 && /^[A-ZÀ-Ý][a-zà-ÿ']+/.test(clean)) {
      const prev = tokens[i - 1] || '';
      if (!/[.!?:"']$/.test(prev)) return true;
    }
  }
  return false;
}

function isMostlyQuotation(title, snippet) {
  const combined = `${String(title || '')} ${String(snippet || '')}`.trim();
  if (!combined) return false;
  if (/\bRepeat\s+after\s+me\s*:/i.test(combined)) return true;
  const quoted = (combined.match(/["“][^"”]{10,}["”]/g) || []).join(' ');
  if (quoted.length > 0 && quoted.length / combined.length >= 0.65) return true;
  // First-person self-affirmation / monologue fluff
  const iMatches = combined.match(/\bI\s+am\b/g) || [];
  if (iMatches.length >= 3) return true;
  return false;
}

const CONNECTIVE_OPENER_WORD_RE = /^(?:ይኹን\s*እምበር|ግን|እንተኾነ|however\b|but\b|meanwhile\b)/i;
const LOWERCASE_OPENER_RE = /^[a-z]/;

function hasConnectiveOrMidSentenceOpener(text) {
  const s = String(text || '').trim();
  if (!s) return false;
  return CONNECTIVE_OPENER_WORD_RE.test(s) || LOWERCASE_OPENER_RE.test(s);
}

/**
 * G2: Shared ingestion filter called by EVERY ingestion path (RSS, ESPN JSON, Google News).
 * Returns `{ reject: boolean, reason: string, evidence: string, cleanedSnippet: string }`.
 */
function shouldRejectSource({ title = '', snippet = '', url = '', categories = [], checkThin = true } = {}) {
  const t = String(title || '').trim();
  const s = String(snippet || '').trim();
  const u = String(url || '').trim();
  const cats = Array.isArray(categories) ? categories.map((c) => String(c || '').trim()).filter(Boolean) : [];
  const catStr = cats.join(' ');
  const combined = `${t} ${s}`.trim();

  // 1. Women's football (text, categories, URL)
  if (WOMENS_FOOTBALL_TEXT_RE.test(combined) || WOMENS_FOOTBALL_TEXT_RE.test(catStr) || WOMENS_FOOTBALL_URL_RE.test(u)) {
    return {
      reject: true,
      reason: 'womens_football',
      evidence: (combined.match(WOMENS_FOOTBALL_TEXT_RE) || catStr.match(WOMENS_FOOTBALL_TEXT_RE) || u.match(WOMENS_FOOTBALL_URL_RE) || ['womens'])[0],
      cleanedSnippet: s,
    };
  }

  // 2. Live blogs / minute-by-minute pages
  if (LIVE_BLOG_RE.test(t) || LIVE_BLOG_URL_RE.test(u)) {
    return {
      reject: true,
      reason: 'live_blog',
      evidence: (t.match(LIVE_BLOG_RE) || u.match(LIVE_BLOG_URL_RE) || ['live_blog'])[0],
      cleanedSnippet: s,
    };
  }

  // 3. Low-information formats (Photo:, listicles, tactical teasers, opinion columns)
  if (LOW_INFO_FORMAT_RE.test(t)) {
    return {
      reject: true,
      reason: 'low_info_format',
      evidence: (t.match(LOW_INFO_FORMAT_RE) || ['low_info'])[0],
      cleanedSnippet: s,
    };
  }

  // 4. Politics & celebrity fluff
  if (POLITICAL_NOISE_RE.test(combined)) {
    return {
      reject: true,
      reason: 'politics_blocked',
      evidence: (combined.match(POLITICAL_NOISE_RE) || ['politics'])[0],
      cleanedSnippet: s,
    };
  }
  if (CELEBRITY_FLUFF_RE.test(combined)) {
    return {
      reject: true,
      reason: 'celebrity_fluff',
      evidence: (combined.match(CELEBRITY_FLUFF_RE) || ['celebrity'])[0],
      cleanedSnippet: s,
    };
  }

  // 5. Strip promo tails before thin/junk check
  const stripped = stripPromoTails(s);
  const cleanedSnippet = stripped.text;

  // 6. Mostly quotation / junk monologue
  if (isMostlyQuotation(t, cleanedSnippet)) {
    return {
      reject: true,
      reason: 'mostly_quotation_junk',
      evidence: combined.slice(0, 80),
      cleanedSnippet,
    };
  }

  // 6b. Connective / mid-sentence opener (Part 18.5)
  if (hasConnectiveOrMidSentenceOpener(t)) {
    return {
      reject: true,
      reason: 'connective_opener',
      evidence: t.slice(0, 40),
      cleanedSnippet,
    };
  }

  // 7. Thin source (< 12 content words or no proper noun)
  if (checkThin) {
    const bodyForWords = `${t} ${cleanedSnippet}`.trim();
    const contentWords = bodyForWords
      .toLowerCase()
      .replace(/[^a-z0-9'\s-]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 3 && !STOPWORDS_EN.has(w));
    if (contentWords.length < 12) {
      return {
        reject: true,
        reason: 'thin_source',
        evidence: `contentWords=${contentWords.length}`,
        cleanedSnippet,
      };
    }
    if (!hasProperNounEn(bodyForWords)) {
      return {
        reject: true,
        reason: 'no_proper_noun',
        evidence: bodyForWords.slice(0, 60),
        cleanedSnippet,
      };
    }
  }

  return {
    reject: false,
    reason: '',
    evidence: stripped.stripped ? `stripped_promo:${stripped.matched.join('|')}` : '',
    cleanedSnippet,
  };
}

function checkWomensFootballTigrigna(tiText) {
  const s = String(tiText || '');
  const m = s.match(WOMENS_FOOTBALL_TI_RE);
  if (m) {
    return { guard: 'G2_womens_ti', passed: false, reason: 'womens_football_ti', evidence: m[0] };
  }
  return { guard: 'G2_womens_ti', passed: true, reason: '', evidence: '' };
}

// ---------------------------------------------------------------------------
// G3: Weekday lock & 1-to-1 auto-repair
// ---------------------------------------------------------------------------
function extractEnglishWeekdays(enText) {
  const s = String(enText || '').toLowerCase();
  const found = new Set();
  for (const day of WEEKDAY_KEYS) {
    const re = new RegExp(`\\b${day}(?:'s|’s)?\\b`, 'i');
    if (re.test(s)) found.add(day);
  }
  return [...found];
}

function extractTigrignaWeekdays(tiText) {
  // Mask ቀዳመ-ሰንበት / ቀዳመ ሰንበት (weekend) first so it doesn't trigger Saturday/Sunday
  const masked = String(tiText || '')
    .replace(/ቀዳመ[\s\-–—]+ሰንበት/g, ' __WEEKEND__ ');
  const found = [];
  for (const day of WEEKDAY_KEYS) {
    const tiWord = WEEKDAYS_TI[day];
    if (!tiWord) continue;
    // Match optional ብ- prefix and ensure not embedded inside another Ge'ez word
    const re = new RegExp(`(^|[^\\u1200-\\u135A])(ብ?${tiWord})(?![\\u1200-\\u135A])`, 'gu');
    let m;
    while ((m = re.exec(masked)) !== null) {
      found.push({ day, tiWord, matched: m[2] });
    }
  }
  return found;
}

function checkAndRepairWeekdays(enText, tiText) {
  const enDays = extractEnglishWeekdays(enText);
  const tiHits = extractTigrignaWeekdays(tiText);
  const tiDaysSet = [...new Set(tiHits.map((h) => h.day))];

  const enSet = new Set(enDays);
  const tiSet = new Set(tiDaysSet);

  const sameSet = enSet.size === tiSet.size && [...enSet].every((d) => tiSet.has(d));
  if (sameSet) {
    return {
      guard: 'G3_weekday',
      passed: true,
      repaired: false,
      text: String(tiText || ''),
      reason: '',
      evidence: enDays.length ? `matched:${enDays.join(',')}` : '',
    };
  }

  // A weekday that appears only in Tigrigna -> hold
  if (enDays.length === 0 && tiDaysSet.length > 0) {
    return {
      guard: 'G3_weekday',
      passed: false,
      repaired: false,
      text: String(tiText || ''),
      reason: 'invented_weekday_ti',
      evidence: `en=[], ti=[${tiDaysSet.join(',')}]`,
    };
  }

  // Exactly one English weekday and one wrong Tigrigna weekday -> automatic repair
  if (enDays.length === 1 && tiDaysSet.length === 1 && enDays[0] !== tiDaysSet[0]) {
    const targetDay = enDays[0];
    const wrongDay = tiDaysSet[0];
    const targetTi = WEEKDAYS_TI[targetDay];
    const wrongTi = WEEKDAYS_TI[wrongDay];
    const orig = String(tiText || '');
    // Preserve ቀዳመ-ሰንበት by temporary token
    const placeholder = '__FISKA_WEEKEND_TOKEN__';
    let working = orig.replace(/ቀዳመ[\s\-–—]+ሰንበት/g, (m) => `${placeholder}${m}${placeholder}`);
    const replaceRe = new RegExp(`(^|[^\\u1200-\\u135A])(ብ?)${wrongTi}(?![\\u1200-\\u135A])`, 'gu');
    working = working.replace(replaceRe, `$1$2${targetTi}`);
    working = working.replace(new RegExp(`${placeholder}(.*?)${placeholder}`, 'g'), '$1');
    return {
      guard: 'G3_weekday',
      passed: true,
      repaired: true,
      text: working,
      reason: 'weekday_repaired',
      evidence: `${wrongDay}(${wrongTi})->${targetDay}(${targetTi})`,
    };
  }

  // Otherwise -> hold (dropped weekday or multiple mismatched weekdays)
  return {
    guard: 'G3_weekday',
    passed: false,
    repaired: false,
    text: String(tiText || ''),
    reason: tiDaysSet.length === 0 ? 'dropped_weekday' : 'weekday_mismatch',
    evidence: `en=[${enDays.join(',')}], ti=[${tiDaysSet.join(',')}]`,
  };
}

// ---------------------------------------------------------------------------
// G6: Headline duplication guard
// ---------------------------------------------------------------------------
function shouldStitchHeadline(enTitle, enBody) {
  const titleWords = String(enTitle || '')
    .toLowerCase()
    .replace(/[^a-z0-9'\s-]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3);
  if (titleWords.length === 0) return false;
  const bodyNorm = String(enBody || '').toLowerCase();
  let matched = 0;
  for (const w of titleWords) {
    if (bodyNorm.includes(w)) matched++;
  }
  const ratio = matched / titleWords.length;
  return ratio < 0.5;
}

// ---------------------------------------------------------------------------
// G8: Final script & dialect check (after all repairs)
// ---------------------------------------------------------------------------
const ALLOWED_LATIN_TOKENS = new Set([
  'UCL', 'VAR', 'FIFA', 'EFL', 'USMNT', 'WSL', 'UEFA', 'CAF', 'PL', 'FA', 'XI', 'XG', 'XA',
  'GMT', 'UTC', 'TV', 'UK', 'USA', 'US', 'FC', 'CF', 'AC', 'AS', 'RB', 'PSG', 'BBC', 'ESPN',
  'SKY', 'FPL', 'UCI', 'GC', 'KM', 'VS', 'FT', 'HT', 'ET', 'PEN', 'OG', 'MVP', 'NBA', 'NFL', 'CLUBELO',
]);

function checkFinalScriptAndDialect(tiText) {
  const s = String(tiText || '');
  const reasons = [];
  const evidence = [];

  // 1. Mixed Ge'ez+Latin token
  const mixedTokens = s.match(/(?:[\u1200-\u135A]+[A-Za-z]+|[A-Za-z]+[\u1200-\u135A]+)/g) || [];
  if (mixedTokens.length > 0) {
    reasons.push('mixed_geez_latin');
    evidence.push(`mixed:${mixedTokens.slice(0, 4).join(',')}`);
  }

  // 2. Unwhitelisted Latin words (2+ ASCII letters)
  const latinWords = s.match(/\b[A-Za-z]{2,}\b/g) || [];
  const disallowedLatin = latinWords.filter((w) => !ALLOWED_LATIN_TOKENS.has(w.toUpperCase()));
  if (disallowedLatin.length > 0) {
    reasons.push('unwhitelisted_latin');
    evidence.push(`latin:${disallowedLatin.slice(0, 5).join(',')}`);
  }

  // 3. Dialect purity (Amharic & Tigray-only markers)
  const dialect = checkDialectPurity(s);
  if (!dialect.clean) {
    reasons.push('dialect_bleed');
    evidence.push(`dialect:${[...dialect.amharicHits, ...dialect.tigrayanHits].slice(0, 4).join(',')}`);
  }

  return {
    guard: 'G8_script_dialect',
    passed: reasons.length === 0,
    reason: reasons.join(','),
    evidence: evidence.join(' | '),
  };
}

// ---------------------------------------------------------------------------
// G1 Phase 1 + G9: Combined evaluation & admin trace builder
// ---------------------------------------------------------------------------
function evaluatePublishingGuards({
  enTitle = '',
  enBody = '',
  tiTitle = '',
  tiBody = '',
  url = '',
  categories = [],
  criticVerdicts = [],
} = {}) {
  const guardResults = [];
  const holdReasons = [];

  // G2 on English source + Tigrigna women's check
  const srcCheck = shouldRejectSource({ title: enTitle, snippet: enBody, url, categories, checkThin: false });
  guardResults.push({
    guard: 'G2_source_filter',
    passed: !srcCheck.reject,
    reason: srcCheck.reason,
    evidence: srcCheck.evidence,
  });
  if (srcCheck.reject) holdReasons.push(`G2:${srcCheck.reason}`);

  const womensTi = checkWomensFootballTigrigna(`${tiTitle} ${tiBody}`);
  guardResults.push(womensTi);
  if (!womensTi.passed) holdReasons.push(`G2:${womensTi.reason}`);

  // G3 weekday lock
  const enFull = `${enTitle} ${enBody}`.trim();
  const tiFull = `${tiTitle} ${tiBody}`.trim();
  const weekdayCheck = checkAndRepairWeekdays(enFull, tiBody);
  guardResults.push({
    guard: weekdayCheck.guard,
    passed: weekdayCheck.passed,
    reason: weekdayCheck.reason,
    evidence: weekdayCheck.evidence,
  });
  if (!weekdayCheck.passed) holdReasons.push(`G3:${weekdayCheck.reason}`);

  // G8 final script & dialect on repaired text
  const finalTi = weekdayCheck.repaired ? weekdayCheck.text : tiBody;
  const scriptCheck = checkFinalScriptAndDialect(`${tiTitle} ${finalTi}`);
  guardResults.push(scriptCheck);
  if (!scriptCheck.passed) holdReasons.push(`G8:${scriptCheck.reason}`);

  // Critic verdicts (if last attempt failed)
  if (Array.isArray(criticVerdicts) && criticVerdicts.length > 0) {
    const lastVerdict = criticVerdicts[criticVerdicts.length - 1];
    const criticOk = Boolean(lastVerdict?.passed);
    guardResults.push({
      guard: 'G1_critic',
      passed: criticOk,
      reason: criticOk ? '' : (lastVerdict?.reasons || []).join(',') || 'critic_failed',
      evidence: lastVerdict?.severity || '',
    });
    if (!criticOk) holdReasons.push(`critic:${(lastVerdict?.reasons || ['failed']).join(',')}`);
  }

  return {
    wouldHold: holdReasons.length > 0,
    holdReasons,
    guardResults,
    repairedTiBody: finalTi,
    weekdayRepaired: weekdayCheck.repaired,
  };
}

function buildArticleTraceDoc({
  articleId,
  enBodySent = '',
  promptTemplateIds = [],
  rawTiLines = [],
  repairedTiLines = [],
  criticVerdicts = [],
  guardResults = [],
  wouldHold = false,
  holdReasons = [],
  retryCount = 0,
  modelTag = '',
  src = '',
  ts = new Date().toISOString(),
} = {}) {
  return {
    articleId: String(articleId || ''),
    enBodySent: String(enBodySent || ''),
    promptTemplateIds: Array.isArray(promptTemplateIds) ? promptTemplateIds : [],
    rawTiLines: Array.isArray(rawTiLines) ? rawTiLines : [],
    repairedTiLines: Array.isArray(repairedTiLines) ? repairedTiLines : [],
    criticVerdicts: Array.isArray(criticVerdicts) ? criticVerdicts : [],
    guardResults: Array.isArray(guardResults) ? guardResults : [],
    wouldHold: Boolean(wouldHold),
    holdReasons: Array.isArray(holdReasons) ? holdReasons : [],
    retryCount: Number(retryCount) || 0,
    modelTag: String(modelTag || ''),
    src: String(src || ''),
    ts,
  };
}

module.exports = {
  WEEKDAYS_TI,
  stripPromoTails,
  hasConnectiveOrMidSentenceOpener,
  shouldRejectSource,
  checkWomensFootballTigrigna,
  extractEnglishWeekdays,
  extractTigrignaWeekdays,
  checkAndRepairWeekdays,
  shouldStitchHeadline,
  checkFinalScriptAndDialect,
  evaluatePublishingGuards,
  buildArticleTraceDoc,
};
