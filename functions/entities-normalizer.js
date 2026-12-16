'use strict';

/**
 * Single-Source Entity Lookup, Post-Generation Canonical Normalizer,
 * Two-Stage Critic Helpers ("Auto-Repair -> Verify"), and 6-Hour Entity-Signature Dedup
 * backed by `config/entities_ti.json` (`$0 GPU`, zero external dependencies).
 */

const fs = require('node:fs');
const path = require('node:path');

const ENTITIES_JSON_PATH = path.resolve(__dirname, '..', 'config', 'entities_ti.json');
const ENTITIES_TI = Object.freeze(JSON.parse(fs.readFileSync(ENTITIES_JSON_PATH, 'utf8')));

const CLUBS_TI = Object.freeze({ ...(ENTITIES_TI.clubs || {}) });
const COMPETITIONS_TI = Object.freeze({ ...(ENTITIES_TI.competitions || {}) });
const MANAGERS_TI = Object.freeze({ ...(ENTITIES_TI.managers || {}) });
const PLAYERS_TI = Object.freeze({ ...(ENTITIES_TI.players || {}) });
const TERMS_TI = Object.freeze({ ...(ENTITIES_TI.terms || {}) });
const TI_VARIANTS = Object.freeze([...(ENTITIES_TI.tiVariants || [])]);
const OUTLET_PRIORITY = Object.freeze({ ...(ENTITIES_TI.outletPriority || {}) });

function escapeRegExp(str) {
  return String(str || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function stripDiacriticsBasic(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[øØ]/g, 'o')
    .replace(/[łŁ]/g, 'l')
    .replace(/[đĐ]/g, 'd')
    .replace(/[ß]/g, 'ss');
}

// Unique canonical Tigrigna club names sorted longest-first for FC prefix stripping
const CANONICAL_CLUB_TI_LIST = Object.freeze(
  [...new Set(Object.values(CLUBS_TI).filter(Boolean))].sort((a, b) => b.length - a.length)
);
const FC_PREFIX_CLUB_RE = new RegExp(
  `(?:ኤፍሲ|ኤፍ\\.ሲ\\.)\\s+(?=${CANONICAL_CLUB_TI_LIST.map(escapeRegExp).join('|')})`,
  'g'
);
const FC_PREFIX_GENERIC_RE = /(?:^|(?<=[\s።፣፤.,!?;:()\[\]"'‘’“”]))(?:ኤፍሲ|ኤፍ\.ሲ\.)\s+(?=[\u1200-\u135A]{2,})/g;

// Precompiled variant rules (longest source first)
const SORTED_TI_VARIANTS = Object.freeze(
  [...TI_VARIANTS]
    .filter((v) => v && v.from && v.to && v.from !== v.to)
    .sort((a, b) => b.from.length - a.from.length)
);

// Non-Ge'ez / foreign-script garble characters (Arabic, Hebrew, Cyrillic, Greek, Armenian, Georgian, CJK, Hangul, ZWNJ, FFFD)
const FOREIGN_SCRIPT_CHAR_RE =
  /[\u0370-\u058F\u0590-\u06FF\u0700-\u074F\u0900-\u10FF\u200B-\u200F\u2E80-\u9FFF\uAC00-\uD7AF\uF900-\uFAFF\uFEFF\uFF00-\uFFEF\uFFFD]+/g;
// Glued lowercase-Latin corruption appended directly onto Ge'ez tokens (e.g. `ማዕripa`, `ወልተji`, `ማርሙሽae`)
const GEEZ_GLUED_LATIN_TAIL_RE = /([\u1200-\u135A])([a-z]{1,6})(?=[\s።፣፤.,!?;:()\[\]"'‘’“”]|$)/g;
const LATIN_GLUED_GEEZ_HEAD_RE = /(?:^|(?<=[\s።፣፤.,!?;:()\[\]"'‘’“”]))([a-z]{1,6})([\u1200-\u135A])/g;

// Finite Tigrigna verb endings that take full stop `።` instead of colon `፡` when ending a lead
// Includes authentic Eritrean past-tense `ኔሩ`/`ኔራ`/`ኔሮም`/`ኔረን` alongside `ነይሩ`/`ነይራ`
const FINITE_VERB_LEAD_END_RE =
  /(?:ኣሎ|ኣላ|ኣለዉ|ኣለዋ|እዩ|እያ|እዮም|እየን|ነይሩ|ነይራ|ነይሮም|ነይረን|ኔሩ|ኔራ|ኔሮም|ኔረን|ተዓዊቱ|ተዓዊታ|ተዓዊቶም|ተዓዊተን|ስዒሩ|ስዒራ|ስዒራታ|ስዒሩዎ|ስዒሮም|ረቲዑ|ረቲዓ|ወጺኡ|ወጺኣ|ወጺኦም|ወጺአን|ገሊጹ|ገሊጻ|ገሊጾም|ኣፍሊጡ|ኣፍሊጣ|ኣፍሊጦም|ሓቢሩ|ሓቢራ|ኣረጋጊጹ|ኣረጋጊጻ|ፈሪሙ|ፈሪማ|ተሰማሚዑ|ተሰማሚዓ|ተራኺቡ|ተራኺባ|ተራኺቦም|ተራኺበን|ኣመዝጊቡ|ኣመዝጊባ|ኣመዝጊቦም|ኣመዝጊበን|ተሳዒሩ|ተሳዒራ|ተሳዒሮም|ተዛዚሙ|ተዛዚማ|ተፈላልዮም|ተፈላልየን|ጸብለል\s+ኢላ|ድሒራ|ትርከብ|ይርከብ|ይመርሕ|ትመርሕ|ክትጋጠም\s+እያ|ክትቅበል\s+እያ|ክራኸባ\s+እየን|ኣትየን|ተመዝጊበን|ተኣሚኑ|ኣጠንቂቑ|ኣጠንቂቓ|ነጺጉ|ነጺጋ|ዓቲሩ|ዓቲራ)$/;

// Strict Amharic-only markers (boundary-matched so Tigrigna words never false-positive)
const AMHARIC_ONLY_MARKERS = Object.freeze([
  'ነው',
  'ናቸው',
  'ናት',
  'ነበር',
  'ነበረ',
  'ነበሩ',
  'ነበረች',
  'ሆነ',
  'ሆኗል',
  'ይሆናል',
  'እንደሆነ',
  'ስለሆነ',
  'ነገር ግን',
  'አይደለም',
  'አይደሉም',
  'ይገኛል',
  'ተገልጿል',
  'አስታውቋል',
  'አሸንፏል',
  'ተሸንፏል',
  'በማለት',
  'እንዲሁም',
  'ወደ',
  'እስከ',
  'ከሆነ',
  'ብቻ',
]);

const AMHARIC_MARKER_PATTERNS = Object.freeze(
  AMHARIC_ONLY_MARKERS.map((m) => ({
    marker: m,
    re: new RegExp(`(?:^|[\\s።፣፤.,!?;:()\\[\\]"'‘’“”])${escapeRegExp(m)}(?=$|[\\s።፣፤.,!?;:()\\[\\]"'‘’“”])`),
  }))
);

// Tigrayan `እንት-` prefix leak detector (standard Eritrean Tigrigna uses `እንተ-` / `ክ-... ከሎ`)
const TIGRAYAN_ENT_PREFIX_RE = /(?:^|[\s።፣፤.,!?;:()\[\]"'‘’“”])(እንት[\u1200-\u135A]{2,})/;

// Hallucinated/garbled Tigrigna tokens that must trigger Critic retry and be stripped before publishing
const HALLUCINATED_GARBLE_TOKENS = Object.freeze(['ንወንደራዊ', 'መወዓዒ']);
const HALLUCINATED_GARBLE_RE = new RegExp(
  `(?:^|[\\s።፣፤.,!?;:()\\[\\]"'‘’“”])(?:${HALLUCINATED_GARBLE_TOKENS.map(escapeRegExp).join('|')})(?=$|[\\s።፣፤.,!?;:()\\[\\]"'‘’“”])`,
  'g'
);

// Unrelated royal/throne cross-wire bleed tokens (e.g. UK PSR/finance stories hallucinating Princess of Wales / heir to throne)
const ROYAL_CROSSWIRE_TOKENS = Object.freeze(['ፕሪንሰስ ዋልያስ', 'ወራስ ዓራት', 'ወራሲ ዓራት']);
const SOURCE_ROYAL_ALLOW_RE = /\b(?:princess\s+of\s+wales|heir\s+to\s+the\s+throne)\b/i;

// Standalone player age in parentheses after Ge'ez player name: `ኤርሊንግ ሃላንድ (26)` -> `ኤርሊንግ ሃላንድ ንወዲ 26 ዓመት` (or `ወዲ 26 ዓመት` if already object-prefixed/nominal)
const PLAYER_AGE_PAREN_RE = /([\u1200-\u135A][\u1200-\u135A'-]{1,22}(?:\s+[\u1200-\u135A][\u1200-\u135A'-]{1,22}){0,2})\s*\(\s*(1[6-9]|[23]\d|4[0-5])\s*\)/g;
const PRECEDING_NOMINAL_AGE_CTX_RE = /(?:ብዛዕባ|ምስ|ናይ|ተጻዋታይ|ኣጥቃዓይ|ተኸላኻሊ|ሓላው\s+ልዳት)\s*$/;

// Extra trailing word after `ዜና ምስግጋር ተጻወትቲ ፕሪምየር ሊግ ዝመጽእ`
const TRANSFER_LEAD_ZEMETSIE_RE =
  /(ዜና\s+ምስግጋር\s+ተጻወትቲ\s+ፕሪምየር\s+ሊግ\s+ዝመጽእ)\s+[\u1200-\u135AA-Za-z0-9'-]+/g;

// Explicit player age mentions in Tigrigna for conflicting-ages mashup detection
const EXPLICIT_TI_AGE_PATTERNS = Object.freeze([
  /(?:ን?ወዲ|ጓል)\s+(1[6-9]|[23]\d|4[0-5])(?:\s+ዓመት)?/g,
  /(?:ዕድመኡ|ዕድመኣ)\s+(1[6-9]|[23]\d|4[0-5])/g,
  /[\u1200-\u135A]{2,}\s*\(\s*(1[6-9]|[23]\d|4[0-5])\s*\)/g,
]);

function expandPlayerAgeParentheticals(rawText) {
  const s = String(rawText || '');
  if (!s || !/\(\s*\d{2}\s*\)/.test(s)) return { text: s, changed: false };
  let changed = false;
  const out = s.replace(PLAYER_AGE_PAREN_RE, (full, namePart, ageStr, offset, fullStr) => {
    changed = true;
    const before = fullStr.slice(Math.max(0, offset - 25), offset);
    const trimmedName = namePart.trim();
    // If name already has object prefix `ን` (e.g. `ንኤርሊንግ ሃላንድ (26)`) or follows a preposition/role noun, use `ወዲ <age> ዓመት`
    const hasObjectPrefix = /(?:^|\s)ን[\u1200-\u135A]{2,}/.test(trimmedName);
    const hasNominalPrefix =
      PRECEDING_NOMINAL_AGE_CTX_RE.test(before) ||
      /(?:^|\s)(?:ብዛዕባ|ምስ|ናይ|ተጻዋታይ|ኣጥቃዓይ|ተኸላኻሊ|ሓላው\s+ልዳት)(?:\s|$)/.test(trimmedName);
    const agePhrase = hasObjectPrefix || hasNominalPrefix ? `ወዲ ${ageStr} ዓመት` : `ንወዲ ${ageStr} ዓመት`;
    return `${trimmedName} ${agePhrase}`;
  });
  return { text: out, changed };
}

function checkHallucinatedGarbleTokens(tiText) {
  const s = String(tiText || '');
  const matchedTokens = HALLUCINATED_GARBLE_TOKENS.filter((tok) => s.includes(tok));
  return { leaked: matchedTokens.length > 0, matchedTokens };
}

function checkRoyalCrosswireLeak(sourceEn, tiText) {
  const src = String(sourceEn || '');
  const ti = String(tiText || '');
  if (!ti || SOURCE_ROYAL_ALLOW_RE.test(src)) {
    return { leaked: false, matchedTokens: [] };
  }
  const matchedTokens = ROYAL_CROSSWIRE_TOKENS.filter((tok) => ti.includes(tok));
  return { leaked: matchedTokens.length > 0, matchedTokens };
}

/**
 * Flags short generated briefs/summaries (`<= maxChars`, default 450) that contain
 * two or more conflicting player ages (e.g. both `ወዲ 21` and `ወዲ 23`), catching
 * cross-item mashups for Critic retry/review instead of silently merging them.
 */
function checkConflictingAgesInBrief(tiText, { maxChars = 450 } = {}) {
  const s = String(tiText || '').trim();
  if (!s || s.length > maxChars) {
    return { conflicting: false, ages: [] };
  }
  const ages = new Set();
  for (const re of EXPLICIT_TI_AGE_PATTERNS) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(s)) !== null) {
      ages.add(Number(m[1]));
    }
  }
  const sorted = [...ages].sort((a, b) => a - b);
  return { conflicting: sorted.length >= 2, ages: sorted };
}

const TI_OVERLAP_STOPWORDS = new Set([
  'ኣብ', 'ናይ', 'ምስ', 'ካብ', 'ናብ', 'ድማ', 'ከኣ', 'ግን', 'ከም', 'እቲ', 'እታ', 'እቶም', 'እተን', 'እዚ', 'እዛ',
  'እዩ', 'እያ', 'እዮም', 'እየን', 'ኣሎ', 'ኣላ', 'ኣለዉ', 'ኣለዋ', 'ኮይኑ', 'ኮይና', 'ን', 'ብ', 'ዝ', 'ክ',
]);

// Football match scoreline normalizer (`2-1` / `ብ2-1` -> `2ብ1`) while preserving
// seasons (`2025-26`), ISO dates (`2026-12-15`), formations (`4-3-3`), minute ranges (`0-15`, `46-60`),
// and durations (`3-4 ሰሙን`, `2-3 ኣዋርሕ`, `1-2 ዓመት`).
const MATCH_SCORE_HYPHEN_RE = /(?<![\d.+–—-])(?:(?<=^|[\s።፣፤.,!?;:()\[\]"'‘’“”])ብ)?(\d{1,2})-(\d{1,2})(?![\d.%–—:-])/g;
const SCORE_RANGE_PREFIX_RE = /(?:ደቓይቕ|ደቒቕ|ዕድመ|ዓመተ-ትምህርቲ|ዓመተ-ስፖርት|ዓመት|ካብ|መድረኽ)\s*$/;
const SCORE_DURATION_SUFFIX_RE = /^\s*(?:ዓመት|ዓመታት|ኣዋርሕ|ወርሒ|ሰሙን|ሰሙናት|መዓልቲ|መዓልታት|ደቒቕ|ደቓይቕ|ሚልዮን|ኪ\.ሜ|ሜትሮ|ነጥቢ)/;

function normalizeTigrignaMatchScores(rawText) {
  const s = String(rawText || '');
  if (!s || !/[\u1200-\u135A]/.test(s)) return { text: s, changed: false };
  let changed = false;
  const out = s.replace(MATCH_SCORE_HYPHEN_RE, (full, aStr, bStr, offset, fullStr) => {
    const a = Number(aStr);
    const b = Number(bStr);
    if (!Number.isFinite(a) || !Number.isFinite(b) || a > 15 || b > 15) return full;
    const before = fullStr.slice(Math.max(0, offset - 20), offset);
    const after = fullStr.slice(offset + full.length, offset + full.length + 20);
    if (SCORE_RANGE_PREFIX_RE.test(before) || SCORE_DURATION_SUFFIX_RE.test(after)) {
      return full;
    }
    changed = true;
    return `${aStr}ብ${bStr}`;
  });
  return { text: out, changed };
}

/**
 * Stage 1a: Deterministic post-generation canonical normalizer (`$0 GPU`).
 * Normalizes known club/manager/term variants from `config/entities_ti.json`,
 * normalizes `ዋንጫ ኤፍኤ ከፕ` -> `ዋንጫ ኤፍኤ ካፕ` (preserving `ዋንጫ ኤፍኤ ካፕ` intact) while stripping
 * other redundant `ከፕ` suffixes, formats match scores as `XብY` (without touching seasons/dates/formations),
 * strips literal `ኤፍሲ ` prefixes before club names, and removes stray `ቀጺሉ ይቕረብ` teaser tails.
 */
function normalizeTigrignaCanonical(rawText) {
  let out = String(rawText || '');
  const repairs = [];
  if (!out.trim()) return { text: '', repairs };

  // 1. Apply canonical variant replacements from config/entities_ti.json
  let variantHit = false;
  for (const rule of SORTED_TI_VARIANTS) {
    if (out.includes(rule.from)) {
      out = out.split(rule.from).join(rule.to);
      variantHit = true;
    }
  }
  if (variantHit) repairs.push('entity_variant_normalized');

  // 2. Normalize `ዋንጫ ኤፍኤ ከፕ` -> `ዋንጫ ኤፍኤ ካፕ`, preserve `ዋንጫ ኤፍኤ ካፕ` intact, and strip other `ከፕ` suffixes
  const beforeCup = out;
  out = out.replace(/ዋንጫ\s+ኤፍኤ\s+ከፕ/g, 'ዋንጫ ኤፍኤ ካፕ');
  out = out.replace(/ዋንጫ((?:\s+[\u1200-\u135A0-9A-Za-z-]{2,20}){0,2})\s+ከፕ/g, 'ዋንጫ$1');
  if (out !== beforeCup) repairs.push('cup_suffix_cleaned');

  // 3. Format match scorelines as Haddas Ertra house style `XብY` (preserving seasons/dates/formations/minute ranges)
  const scoreRes = normalizeTigrignaMatchScores(out);
  if (scoreRes.changed) {
    out = scoreRes.text;
    repairs.push('score_format_normalized');
  }

  // 4. Strip literal `ኤፍሲ ` prefixes before club names
  const beforeFc = out;
  out = out.replace(FC_PREFIX_CLUB_RE, '');
  out = out.replace(FC_PREFIX_GENERIC_RE, '');
  if (out !== beforeFc) repairs.push('fc_prefix_stripped');

  // 5. Expand standalone player ages in parentheses (`ኤርሊንግ ሃላንድ (26)` -> `ኤርሊንግ ሃላንድ ንወዲ 26 ዓመት` / `ወዲ 26 ዓመት`)
  const ageRes = expandPlayerAgeParentheticals(out);
  if (ageRes.changed) {
    out = ageRes.text;
    repairs.push('age_parenthetical_expanded');
  }

  // 6. Trim any extra trailing word after `ዜና ምስግጋር ተጻወትቲ ፕሪምየር ሊግ ዝመጽእ`
  const beforeZemetsie = out;
  out = out.replace(TRANSFER_LEAD_ZEMETSIE_RE, '$1');
  if (out !== beforeZemetsie) repairs.push('transfer_lead_trimmed');

  // 7. Strip hallucinated/garbled tokens (`ንወንደራዊ`, `መወዓዒ`) so they never reach published copy
  const beforeGarbleTok = out;
  out = out.replace(HALLUCINATED_GARBLE_RE, ' ');
  for (const tok of HALLUCINATED_GARBLE_TOKENS) {
    if (out.includes(tok)) out = out.split(tok).join(' ');
  }
  if (out !== beforeGarbleTok) repairs.push('garble_token_stripped');

  // 8. Strip trailing `ቀጺሉ ይቕረብ` ("follows below") teaser boilerplate
  const beforeTeaser = out;
  out = out.replace(/\s*(?:ቀጺሉ\s+ይቕረብ|ዝርዝር\s+ቀጺሉ\s+ይቕረብ|ተወሳኺ\s+ኣንብብ)[።.!…\s]*$/g, '');
  if (out !== beforeTeaser) repairs.push('teaser_tail_stripped');

  out = out.replace(/\s+/g, ' ').replace(/\s+([።፣፤.,!?;:])/g, '$1').trim();
  return { text: out, repairs };
}

/**
 * Stage 1b: Strips stray foreign-script garble (CJK, Hangul, Arabic, Hebrew, Cyrillic,
 * Greek, Georgian, Armenian, ZWNJ) and glued lowercase-Latin corruption on Ge'ez tokens
 * while preserving allowed English acronyms, digits, and standard punctuation.
 */
function stripForeignScriptGarble(rawText) {
  let out = String(rawText || '');
  const repairs = [];
  if (!out.trim()) return { text: '', repairs };

  const beforeForeign = out;
  out = out.replace(FOREIGN_SCRIPT_CHAR_RE, ' ');
  if (out !== beforeForeign) repairs.push('foreign_script_stripped');

  const beforeGlued = out;
  out = out.replace(GEEZ_GLUED_LATIN_TAIL_RE, '$1');
  out = out.replace(LATIN_GLUED_GEEZ_HEAD_RE, '$2');
  if (out !== beforeGlued) repairs.push('glued_latin_stripped');

  out = out.replace(/\s+/g, ' ').replace(/\s+([።፣፤.,!?;:])/g, '$1').trim();
  return { text: out, repairs };
}

function isFiniteVerbLeadTi(rawLead) {
  const clean = String(rawLead || '').replace(/[።፡.:\s]+$/, '').trim();
  if (!clean) return false;
  return FINITE_VERB_LEAD_END_RE.test(clean);
}

function geezWordSet(text) {
  const words = String(text || '')
    .replace(/[።፣፤፡.,!?;:()\[\]"'‘’“”«»]/g, ' ')
    .split(/\s+/)
    .map((w) => w.trim())
    .filter((w) => w.length >= 2 && !TI_OVERLAP_STOPWORDS.has(w));
  return new Set(words);
}

function splitTigrignaSentences(text) {
  return String(text || '')
    .trim()
    .split(/(?<=[።፧?!])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * Stage 1c: Headline-vs-body overlap repair (`> 60%` overlap threshold).
 * If the first sentence of `body` repeats > 60% of the headline words, trims that
 * redundant opening sentence cleanly instead of dropping the article.
 */
function repairHeadlineBodyOverlap(rawLead, rawBody, { threshold = 0.6 } = {}) {
  const lead = String(rawLead || '').trim();
  const body = String(rawBody || '').trim();
  if (!lead || !body) return { lead, body, trimmed: false, overlap: 0 };

  const leadWords = geezWordSet(lead);
  if (leadWords.size < 3) return { lead, body, trimmed: false, overlap: 0 };

  const sents = splitTigrignaSentences(body);
  if (sents.length === 0) return { lead, body, trimmed: false, overlap: 0 };

  const firstWords = geezWordSet(sents[0]);
  if (firstWords.size === 0) return { lead, body, trimmed: false, overlap: 0 };

  let inter = 0;
  for (const w of leadWords) {
    if (firstWords.has(w)) inter++;
  }
  const denom = Math.min(leadWords.size, firstWords.size);
  const overlap = denom > 0 ? inter / denom : 0;

  if (overlap > threshold) {
    if (sents.length >= 2) {
      return { lead, body: sents.slice(1).join(' ').trim(), trimmed: true, overlap: Number(overlap.toFixed(2)) };
    }
    // Single-sentence body that mostly duplicates the lead: keep the richer one without duplicating
    if (sents[0].length >= lead.length) {
      return { lead: '', body: sents[0], trimmed: true, overlap: Number(overlap.toFixed(2)) };
    }
    return { lead, body: '', trimmed: true, overlap: Number(overlap.toFixed(2)) };
  }

  return { lead, body, trimmed: false, overlap: Number(overlap.toFixed(2)) };
}

/**
 * Full Stage-1 Auto-Repair (`$0 GPU`, zero extra retries):
 *   1. Canonical entity & house-style variant normalization
 *   2. Foreign-script & glued-Latin garble stripping
 *   3. Finite-verb lead punctuation polish (`።` after finite-verb leads, `፡` after nominal leads)
 *   4. Headline-vs-body >60% overlap trimming
 */
function autoRepairTigrignaOutput({ lead = '', body = '', text = '' } = {}) {
  const repairs = new Set();

  const repairChunk = (s) => {
    const r1 = stripForeignScriptGarble(s);
    r1.repairs.forEach((k) => repairs.add(k));
    const r2 = normalizeTigrignaCanonical(r1.text);
    r2.repairs.forEach((k) => repairs.add(k));
    return r2.text;
  };

  if (!lead && !body && text) {
    const cleaned = repairChunk(text);
    // Also detect inline `Lead፡ Body` or `Lead። Body` for overlap check
    const colonSplit = cleaned.match(/^([^።፡]{12,160}?)([፡።])\s+([\s\S]{25,})$/);
    if (colonSplit) {
      let cLead = colonSplit[1].trim();
      let sep = colonSplit[2];
      let cBody = colonSplit[3].trim();
      if (sep === '፡' && isFiniteVerbLeadTi(cLead)) {
        sep = '።';
        repairs.add('finite_verb_lead_period');
      }
      const ov = repairHeadlineBodyOverlap(cLead, cBody);
      if (ov.trimmed) {
        repairs.add('headline_overlap_trimmed');
        cLead = ov.lead;
        cBody = ov.body;
      }
      const joined = cLead && cBody ? `${cLead}${sep} ${cBody}` : cBody || `${cLead}${sep === '።' ? '።' : '።'}`;
      return { text: joined.trim(), lead: cLead, body: cBody, repairs: [...repairs] };
    }
    return { text: cleaned, lead: '', body: cleaned, repairs: [...repairs] };
  }

  let cleanLead = repairChunk(lead).replace(/[።፡.:\s]+$/, '').trim();
  let cleanBody = repairChunk(body);

  const ov = repairHeadlineBodyOverlap(cleanLead, cleanBody);
  if (ov.trimmed) {
    repairs.add('headline_overlap_trimmed');
    cleanLead = ov.lead;
    cleanBody = ov.body;
  }

  let sep = '፡';
  if (cleanLead && isFiniteVerbLeadTi(cleanLead)) {
    sep = '።';
    repairs.add('finite_verb_lead_period');
  }

  const combined =
    cleanLead && cleanBody
      ? `${cleanLead}${sep} ${cleanBody}`
      : cleanBody || (cleanLead ? `${cleanLead}።` : '');

  return {
    text: combined.replace(/\s+/g, ' ').replace(/\s+([።፣፤.,!?;:])/g, '$1').trim(),
    lead: cleanLead,
    body: cleanBody,
    repairs: [...repairs],
  };
}

/**
 * Checks Amharic-only markers and Tigrayan `እንት-` prefix leaks.
 */
function checkDialectPurity(tiText) {
  const s = String(tiText || '');
  const amharicHits = [];
  for (const p of AMHARIC_MARKER_PATTERNS) {
    if (p.re.test(s)) amharicHits.push(p.marker);
  }
  const entMatch = s.match(TIGRAYAN_ENT_PREFIX_RE);
  const tigrayanHits = entMatch ? [entMatch[1]] : [];
  return {
    clean: amharicHits.length === 0 && tigrayanHits.length === 0,
    amharicHits,
    tigrayanHits,
  };
}

// ============================================================================
// 6-HOUR ENTITY-SIGNATURE EXTRACTION & OUTLET PRIORITY
// ============================================================================
const CLUB_MATCHERS = Object.freeze(
  Object.entries(CLUBS_TI)
    .filter(([en]) => en.length >= 3)
    .sort((a, b) => b[0].length - a[0].length)
    .map(([en, ti]) => ({
      en,
      canonical: ti,
      re: new RegExp(`\\b${escapeRegExp(en)}\\b`, 'i'),
    }))
);

const PERSON_MATCHERS = Object.freeze(
  Object.entries({ ...MANAGERS_TI, ...PLAYERS_TI })
    .filter(([en]) => en.length >= 4)
    .sort((a, b) => b[0].length - a[0].length)
    .map(([en, ti]) => ({
      en,
      canonical: ti,
      re: new RegExp(`\\b${escapeRegExp(en)}\\b`, 'i'),
    }))
);

const NON_PERSON_CAP_WORDS = new Set([
  'premier', 'league', 'champions', 'europa', 'conference', 'serie', 'liga', 'bundesliga', 'ligue',
  'cup', 'world', 'euro', 'afcon', 'uefa', 'fifa', 'var', 'bbc', 'espn', 'sky', 'sports', 'sport',
  'football', 'italia', 'bulinews', 'guardian', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday',
  'saturday', 'sunday', 'january', 'february', 'march', 'april', 'may', 'june', 'july', 'august',
  'september', 'october', 'november', 'december', 'england', 'spain', 'italy', 'germany', 'france',
  'europe', 'london', 'madrid', 'milan', 'munich', 'paris', 'manchester', 'liverpool', 'stadium',
  'park', 'arena', 'united', 'city', 'real', 'inter', 'atletico', 'borussia', 'bayer', 'bayern',
  'the', 'after', 'amid', 'over', 'with', 'from', 'into', 'ahead', 'matchday', 'transfer', 'news',
]);

/**
 * Extracts canonical clubs, persons (players/managers), and normalized unordered
 * entity-pair signatures (`cc:<club1>|<club2>` and `cp:<club>|<person>`) from English/Tigrigna text.
 */
function extractEntitySignature(rawText) {
  const normEn = stripDiacriticsBasic(String(rawText || ''));
  const clubs = new Set();
  const persons = new Set();

  for (const m of CLUB_MATCHERS) {
    if (m.re.test(normEn) || normEn.includes(m.canonical)) {
      clubs.add(m.canonical);
    }
  }
  for (const m of PERSON_MATCHERS) {
    if (m.re.test(normEn) || normEn.includes(m.canonical)) {
      persons.add(m.canonical);
    }
  }

  // Fallback: detect capitalized two-word person names (e.g., "John Stones", "Liam Rosenior") not matching clubs/leagues
  const twoWordCaps = normEn.match(/\b[A-Z][a-z]{2,15}\s+[A-Z][a-z]{2,18}\b/g) || [];
  for (const phrase of twoWordCaps) {
    const low = phrase.toLowerCase();
    if (CLUBS_TI[low] || MANAGERS_TI[low] || PLAYERS_TI[low]) continue;
    const parts = low.split(/\s+/);
    if (parts.some((p) => NON_PERSON_CAP_WORDS.has(p) || CLUBS_TI[p])) continue;
    persons.add(`en:${low}`);
  }

  const clubArr = [...clubs].sort();
  const personArr = [...persons].sort();
  const pairs = new Set();

  for (let i = 0; i < clubArr.length; i++) {
    for (let j = i + 1; j < clubArr.length; j++) {
      pairs.add(`cc:${clubArr[i]}|${clubArr[j]}`);
    }
    for (const p of personArr) {
      pairs.add(`cp:${clubArr[i]}|${p}`);
    }
  }

  return { clubs: clubArr, persons: personArr, pairs: [...pairs] };
}

function hasMatchingEntityPair(sigA, sigB) {
  if (!sigA || !sigB || !sigA.pairs?.length || !sigB.pairs?.length) return false;
  const setB = new Set(sigB.pairs);
  return sigA.pairs.some((p) => setB.has(p));
}

function getOutletPriority(tagOrSrc) {
  const raw = String(tagOrSrc || '').trim();
  const up = raw.toUpperCase();
  if (Object.prototype.hasOwnProperty.call(OUTLET_PRIORITY, up)) return OUTLET_PRIORITY[up];
  const low = raw.toLowerCase();
  if (low.includes('bbc')) return 100;
  if (low.includes('espn')) return 100;
  if (low.includes('football italia')) return 100;
  if (low.includes('bulinews')) return 100;
  if (low.includes('get french football') || low.includes('gffn')) return 100;
  if (low.includes('guardian')) return 85;
  if (low.includes('sky sports')) return 85;
  if (low.includes('uefa')) return 85;
  return 50;
}

module.exports = {
  ENTITIES_JSON_PATH,
  ENTITIES_TI,
  CLUBS_TI,
  COMPETITIONS_TI,
  MANAGERS_TI,
  PLAYERS_TI,
  TERMS_TI,
  TI_VARIANTS,
  OUTLET_PRIORITY,
  AMHARIC_ONLY_MARKERS,
  TIGRAYAN_ENT_PREFIX_RE,
  HALLUCINATED_GARBLE_TOKENS,
  ROYAL_CROSSWIRE_TOKENS,
  normalizeTigrignaMatchScores,
  expandPlayerAgeParentheticals,
  checkHallucinatedGarbleTokens,
  checkRoyalCrosswireLeak,
  checkConflictingAgesInBrief,
  normalizeTigrignaCanonical,
  stripForeignScriptGarble,
  isFiniteVerbLeadTi,
  repairHeadlineBodyOverlap,
  autoRepairTigrignaOutput,
  checkDialectPurity,
  extractEntitySignature,
  hasMatchingEntityPair,
  getOutletPriority,
};
