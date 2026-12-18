'use strict';

/**
 * Watcher Guru-Style Pre-Publish Guard (`functions/pre-publish-guard.js`)
 * -----------------------------------------------------------------------
 * Zero external dependencies. Runs deterministically before publishing
 * sports alerts to Telegram (or other push surfaces):
 *
 *   1. Unverified rumor / speculation clause stripper & flagger
 *   2. Deterministic event/entity ID + short merge-window (15-30 min) deduplicator
 *      for match & transfer alerts
 *   3. Fact-lock verifier against the English brief (scores, minutes, club/player
 *      identity drift or substitution such as Aston Villa vs. Valencia)
 */

const fs = require('fs');
const path = require('path');

const DEFAULT_MERGE_WINDOW_MS = 25 * 60 * 1000; // 25 minutes (within 15-30 min window)
const DEFAULT_WHISTLE_COOLDOWN_MS = 5 * 60 * 1000; // 5 minutes per match+state

const WHISTLE_STATE_CUES = Object.freeze({
  KICKOFF: { state: 'KICKOFF', badgeTi: '[መጀመርታ]', labelEn: 'KICKOFF' },
  HT: { state: 'HT', badgeTi: '[ዕረፍቲ]', labelEn: 'HT' },
  FT: { state: 'FT', badgeTi: '[ውጽኢት]', labelEn: 'FT' },
  RED_CARD: { state: 'RED_CARD', badgeTi: '[ቀይሕ ካርድ]', labelEn: 'RED CARD' },
  VAR: { state: 'VAR', badgeTi: '[VAR]', labelEn: 'VAR' },
});

const ENTITIES_PATH = path.resolve(__dirname, '../config/entities_ti.json');
let CACHED_CLUB_ENTRIES = null;

function loadClubEntries() {
  if (CACHED_CLUB_ENTRIES) return CACHED_CLUB_ENTRIES;
  const fallback = {
    arsenal: 'ኣርሰናል',
    'aston villa': 'ኣስቶን ቪላ',
    valencia: 'ቫለንስያ',
    chelsea: 'ቸልሲ',
    liverpool: 'ሊቨርፑል',
    'manchester city': 'ማንቸስተር ሲቲ',
    'manchester united': 'ማንቸስተር ዩናይትድ',
    tottenham: 'ቶተንሃም',
    barcelona: 'ባርሴሎና',
    'real madrid': 'ሪያል ማድሪድ',
    'atletico madrid': 'ኣትለቲኮ ማድሪድ',
    'inter milan': 'ኢንተር ሚላን',
    'ac milan': 'ኤሲ ሚላን',
    juventus: 'ጁቬንቱስ',
    napoli: 'ናፖሊ',
  };
  let clubs = fallback;
  try {
    const raw = JSON.parse(fs.readFileSync(ENTITIES_PATH, 'utf8'));
    if (raw && raw.clubs && typeof raw.clubs === 'object') {
      clubs = { ...fallback, ...raw.clubs };
    }
  } catch {
    clubs = fallback;
  }

  // Group all English aliases by canonical Tigrigna club name
  const byTi = new Map();
  for (const [enKey, tiVal] of Object.entries(clubs)) {
    const en = String(enKey || '').trim().toLowerCase();
    const ti = String(tiVal || '').trim();
    if (!en || !ti || en.length < 3) continue;
    if (!byTi.has(ti)) byTi.set(ti, new Set());
    byTi.get(ti).add(en);
  }

  CACHED_CLUB_ENTRIES = [...byTi.entries()]
    .map(([ti, enSet]) => ({
      ti,
      enAliases: [...enSet].sort((a, b) => b.length - a.length),
    }))
    .sort((a, b) => b.ti.length - a.ti.length);

  return CACHED_CLUB_ENTRIES;
}

function escapeRegExp(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function toEpochMs(val) {
  if (!val) return NaN;
  if (typeof val.toDate === 'function') return val.toDate().getTime();
  if (val instanceof Date) return val.getTime();
  if (typeof val === 'number') return Number.isFinite(val) ? val : NaN;
  const parsed = Date.parse(String(val));
  return Number.isFinite(parsed) ? parsed : NaN;
}

// ---------------------------------------------------------------------------
// 1. Unverified Rumor / Speculation Clause Stripper & Flagger
// ---------------------------------------------------------------------------

const EN_SPECULATION_PATTERNS = [
  /\b(?:reportedly|rumoured|rumored|allegedly|speculation|unconfirmed)\b/i,
  /\b(?:according\s+to\s+(?:reports|sources|rumours|rumors)|sources\s+(?:claim|suggest|say)|it\s+is\s+(?:understood|believed|thought|rumoured|rumored))\b/i,
  /\b(?:could\s+be\s+set\s+to|linked\s+with\s+a\s+move|emerged\s+as\s+a\s+rumoured|touted\s+for)\b/i,
];

const TI_SPECULATION_CLAUSE_PATTERNS = [
  /(?:^|[።!?]\s*)[^።!?]*(?:ብወረ|ከም\s*ዝበሃል|ከምዝበሃል|ይግመት\s*ኣሎ|ትግመት\s*ኣላ|ከም\s*ዝተገምተ|ምንጭታት\s*ከም\s*ዝሕብርዎ|ዘይተረጋገጸ\s*ሓበሬታ)[^።!?]*[።!?]?/gu,
];

const TI_SPECULATION_TOKEN_RE =
  /(?:ብወረ|ከም\s*ዝበሃል|ከምዝበሃል|ይግመት\s*ኣሎ|ትግመት\s*ኣላ|ከም\s*ዝተገምተ|ምንጭታት\s*ከም\s*ዝሕብርዎ|ዘይተረጋገጸ)/u;

/**
 * Strips unverified rumor/speculation sentences from Tigrigna text when a clean
 * factual core remains, or flags the post as unverified speculation when the
 * entire brief is speculative.
 */
function checkAndStripUnverifiedSpeculation(enText, tiText, { strip = true } = {}) {
  const en = String(enText || '').trim();
  const ti = String(tiText || '').trim();

  const enHits = EN_SPECULATION_PATTERNS.filter((re) => re.test(en)).map((re) => re.source);
  const tiHasSpeculation = TI_SPECULATION_TOKEN_RE.test(ti);

  if (enHits.length === 0 && !tiHasSpeculation) {
    return {
      flagged: false,
      stripped: false,
      block: false,
      cleanedTi: ti,
      reason: '',
    };
  }

  let cleanedTi = ti;
  let stripped = false;
  if (strip && tiHasSpeculation) {
    for (const re of TI_SPECULATION_CLAUSE_PATTERNS) {
      cleanedTi = cleanedTi.replace(re, ' ');
    }
    cleanedTi = cleanedTi.replace(/\s+/g, ' ').replace(/^[።፡,\s]+/, '').trim();
    stripped = cleanedTi !== ti;
  }

  // If stripping left too little factual Ge'ez content (< 12 chars) or the English
  // source itself is purely unverified rumor with no remaining factual core, block/flag.
  const remainingGeez = (cleanedTi.match(/[\u1200-\u135A]/g) || []).length;
  if (stripped && remainingGeez >= 12 && enHits.length === 0) {
    return {
      flagged: true,
      stripped: true,
      block: false,
      cleanedTi,
      reason: 'speculation_clause_stripped',
    };
  }

  if (remainingGeez < 12 || enHits.length > 0) {
    return {
      flagged: true,
      stripped,
      block: true,
      cleanedTi: remainingGeez >= 12 ? cleanedTi : ti,
      reason: 'unverified_speculation',
    };
  }

  return {
    flagged: true,
    stripped,
    block: false,
    cleanedTi,
    reason: 'speculation_clause_stripped',
  };
}

// ---------------------------------------------------------------------------
// 2. Deterministic Event/Entity ID & Short Merge-Window Deduplicator
// ---------------------------------------------------------------------------

const TRANSFER_TOPIC_RE =
  /\b(?:sign(?:s|ed|ing)?|transfer|loan|bid|offer|fee|contract|extension|deal|move|joins?|joined|depart(?:s|ure)?|release[sd]?|swap|target)\b/i;

const MATCH_TOPIC_RE =
  /\b(?:beat(?:s)?|defeat(?:s|ed)?|win(?:s)?|won|draw(?:s)?|drew|lost|lose(?:s)?|score(?:s|d)?|goal(?:s)?|red\s+card|penalty|half-?time|full-?time|ht|ft)\b/i;

function extractMatchedClubsFromText(enText, tiText) {
  const enLower = String(enText || '').toLowerCase();
  const tiStr = String(tiText || '');
  const matched = new Set();

  for (const entry of loadClubEntries()) {
    const tiFound = tiStr && tiStr.includes(entry.ti);
    const enFound =
      enLower &&
      entry.enAliases.some((alias) => {
        const re = new RegExp(`(?:^|[^a-z])${escapeRegExp(alias)}(?:$|[^a-z])`, 'i');
        return re.test(enLower);
      });
    if (enFound || tiFound) {
      matched.add(entry.enAliases[entry.enAliases.length - 1]); // shortest stable canonical alias
    }
  }
  return [...matched].sort();
}

function extractNormalizedScores(text) {
  const s = String(text || '');
  const scores = new Set();
  // Match English "2-1", "2–1", "2:1" (avoid years like 2025-26 or times like 19:30)
  for (const m of s.matchAll(/(?:^|[^\d])([0-9])[-–:]([0-9])(?:$|[^\d])/g)) {
    scores.add(`${m[1]}-${m[2]}`);
  }
  // Match Tigrigna "2ብ1"
  for (const m of s.matchAll(/(?:^|[^\d])([0-9])ብ([0-9])(?:$|[^\d])/g)) {
    scores.add(`${m[1]}-${m[2]}`);
  }
  return [...scores].sort();
}

function extractCapitalizedPersonTokens(enText) {
  const s = String(enText || '');
  const stop = new Set([
    'The', 'This', 'That', 'With', 'From', 'After', 'Before', 'During', 'Against',
    'Premier', 'League', 'Champions', 'Europa', 'Copa', 'Serie', 'Liga', 'Cup',
    'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday',
    'January', 'February', 'March', 'April', 'May', 'June', 'July', 'August',
    'September', 'October', 'November', 'December', 'Breaking', 'Official', 'Update',
    'Watch', 'Live', 'News', 'Report', 'Transfer', 'Club', 'Manager', 'Coach',
  ]);
  const tokens = [];
  for (const m of s.matchAll(/\b([A-Z][a-z]{2,}(?:\s+[A-Z][a-z]{2,})?)\b/g)) {
    const phrase = m[1];
    if (stop.has(phrase)) continue;
    const parts = phrase.split(/\s+/);
    if (parts.every((p) => stop.has(p))) continue;
    tokens.push(phrase.toLowerCase());
  }
  return [...new Set(tokens)].slice(0, 4);
}

/**
 * Computes a deterministic event/entity key for match & transfer alerts so
 * duplicate RSS items from different outlets collapse cleanly.
 */
function computeDeterministicEventKey(article) {
  const en = `${article?.enTitle || ''} ${article?.enBody || article?.enSummary || ''}`.trim();
  const ti = `${article?.tiTitle || ''} ${article?.tiBody || article?.tiSummary || ''}`.trim();
  const clubs = extractMatchedClubsFromText(en, ti);
  const scores = extractNormalizedScores(`${en} ${ti}`);
  const typeUpper = String(article?.type || 'NEWS').toUpperCase();
  const formula = String(article?.formula || '').toUpperCase();

  // Match alert key: two clubs + score (or formula)
  if (
    clubs.length >= 2 &&
    (typeUpper === 'MATCH' || scores.length > 0 || MATCH_TOPIC_RE.test(en) || formula.includes('HT') || formula.includes('FT'))
  ) {
    const scoreTag = scores[0] || (formula.includes('HT') ? 'ht' : formula.includes('FT') ? 'ft' : 'match');
    return `match:${clubs.slice(0, 2).join('_vs_')}:${scoreTag}`;
  }

  // Transfer alert key: club(s) + player/entity token
  if (TRANSFER_TOPIC_RE.test(en) || String(article?.storyTag || '').toUpperCase() === 'CONTRACT') {
    const clubPart = clubs.slice(0, 2).join('_') || 'club';
    const people = extractCapitalizedPersonTokens(en).filter(
      (tok) => !clubs.some((c) => c.includes(tok) || tok.includes(c))
    );
    const entityPart = people[0] ? people[0].replace(/\s+/g, '_') : 'transfer';
    if (clubs.length > 0 || people.length > 0) {
      return `transfer:${clubPart}:${entityPart}`;
    }
  }

  // General club+entity alert fallback
  if (clubs.length > 0) {
    const people = extractCapitalizedPersonTokens(en).filter(
      (tok) => !clubs.some((c) => c.includes(tok) || tok.includes(c))
    );
    if (people.length > 0) {
      return `alert:${clubs[0]}:${people[0].replace(/\s+/g, '_')}`;
    }
  }

  return '';
}

/**
 * Checks whether an article collides with an already-posted or already-selected
 * alert sharing the same deterministic eventKey within `mergeWindowMs` (15-30 min).
 */
function checkAlertWindowDuplicate(article, existingAlerts = [], { mergeWindowMs = DEFAULT_MERGE_WINDOW_MS } = {}) {
  const eventKey = computeDeterministicEventKey(article);
  if (!eventKey) {
    return { duplicate: false, eventKey: '', matchedId: '' };
  }

  const artMs = toEpochMs(article?.publishedAt) || Date.now();
  const windowMs = Math.max(15 * 60 * 1000, Math.min(30 * 60 * 1000, Number(mergeWindowMs) || DEFAULT_MERGE_WINDOW_MS));

  for (const prev of Array.isArray(existingAlerts) ? existingAlerts : []) {
    if (!prev || (article?.id && prev.id === article.id)) continue;
    const prevKey = prev.eventKey || computeDeterministicEventKey(prev);
    if (!prevKey || prevKey !== eventKey) continue;

    const prevMs = toEpochMs(prev.telegramPostedAt) || toEpochMs(prev.publishedAt);
    if (Number.isFinite(prevMs) && Math.abs(artMs - prevMs) <= windowMs) {
      return {
        duplicate: true,
        eventKey,
        matchedId: prev.id || prevKey,
      };
    }
  }

  return { duplicate: false, eventKey, matchedId: '' };
}

// ---------------------------------------------------------------------------
// 3. Fact-Lock Verifier (Scores, Minutes, Club/Entity Substitution)
// ---------------------------------------------------------------------------

function extractMinuteNumbers(enText) {
  const mins = new Set();
  const s = String(enText || '');
  for (const m of s.matchAll(/\b(\d{1,3})(?:\+(\d{1,2}))?\s*(?:'|’|(?:st|nd|rd|th)?\s*min(?:ute)?s?)\b/gi)) {
    mins.add(m[1]);
    if (m[2]) mins.add(m[2]);
  }
  return [...mins];
}

/**
 * Enforces a strict fact-lock between the English source brief and the Tigrigna
 * output so scores, match minutes, and club names cannot drift or substitute
 * (e.g., Aston Villa drifting into Valencia).
 */
function checkFactLock(enBrief, tiText) {
  const en = String(enBrief || '').trim();
  const ti = String(tiText || '').trim();
  const errors = [];

  if (!en || !ti) {
    return { pass: true, errors };
  }

  // A. Score lock: every score in EN must appear in TI (as XብY or X-Y)
  const enScores = extractNormalizedScores(en);
  const tiScores = extractNormalizedScores(ti);
  for (const sc of enScores) {
    const [a, b] = sc.split('-');
    const rev = `${b}-${a}`;
    if (!tiScores.includes(sc) && !tiScores.includes(rev)) {
      errors.push(`score_drift:${sc}`);
    }
  }

  // B. Minute lock: every explicit match minute in EN must appear as a number in TI
  const enMinutes = extractMinuteNumbers(en);
  for (const min of enMinutes) {
    const re = new RegExp(`(?:^|[^\\d])${escapeRegExp(min)}(?:$|[^\\d])`);
    if (!re.test(ti)) {
      errors.push(`minute_drift:${min}`);
    }
  }

  // C. Club substitution / drift lock (e.g., Aston Villa vs. Valencia)
  const enLower = en.toLowerCase();
  const clubs = loadClubEntries();

  const enClubs = [];
  const tiClubs = [];
  for (const entry of clubs) {
    const inEn = entry.enAliases.some((alias) => {
      const re = new RegExp(`(?:^|[^a-z])${escapeRegExp(alias)}(?:$|[^a-z])`, 'i');
      return re.test(enLower);
    });
    const inTi = ti.includes(entry.ti);
    if (inEn) enClubs.push(entry);
    if (inTi) tiClubs.push(entry);
  }

  // Flag any club present in TI that was NEVER mentioned in EN (hallucinated substitution)
  for (const tc of tiClubs) {
    const groundedInEn = enClubs.some((ec) => ec.ti === tc.ti);
    if (!groundedInEn) {
      errors.push(`club_substitution_ungrounded:${tc.ti}`);
    }
  }

  // Flag when EN mentions a club that completely disappeared from TI
  for (const ec of enClubs) {
    const presentInTi = tiClubs.some((tc) => tc.ti === ec.ti);
    if (!presentInTi) {
      errors.push(`club_missing:${ec.enAliases[0]}`);
    }
  }

  return {
    pass: errors.length === 0,
    errors,
  };
}

// ---------------------------------------------------------------------------
// 4. Missing-Subject / Anonymous-Speaker Guard
// ---------------------------------------------------------------------------

const TI_ANONYMOUS_OPENING_RE =
  /^(?:ድሕሪ\s+(?:እቲ\s+)?ጸወታ\s+(?:ዘስመዖ|ዘስመዓቶ|ኣብ\s+ዝሃቦ|ኣብ\s+ዝሃበቶ)\s+መግለጺ|ኣብ\s+(?:ዝሃቦ|ዝሃበቶ|ዘስመዖ)\s+መግለጺ|ኣብ\s+ቃለመሕትት\s+(?:ከም\s+ዝገለጾ|ዝገለጾ)|(?:ንሱ|ንሳ|ንሶም)\s+|እቲ\s+(?:ተጻዋታይ|ኣጥቃዓይ|ኣሰልጣኒ|ሓላው\s+ልዳት|ተኸላኻላይ|ኣማኻላይ)\s+|[“"‘'])/u;

/**
 * Flags Tigrigna news stories that open with an anonymous/dependent clause
 * (e.g., "ድሕሪ እቲ ጸወታ ዘስመዖ መግለጺ፡ ...") without naming the speaker/subject.
 */
function checkMissingSubjectLead(tiText, tiTitle = '') {
  const title = String(tiTitle || '').trim();
  const body = String(tiText || '').trim();
  if (!body) return { pass: true, reason: '' };
  // If a non-anonymous headline already anchors the subject, pass.
  if (title && !TI_ANONYMOUS_OPENING_RE.test(title)) {
    return { pass: true, reason: '' };
  }
  if (TI_ANONYMOUS_OPENING_RE.test(body)) {
    return { pass: false, reason: 'missing_subject_lead' };
  }
  return { pass: true, reason: '' };
}

// ---------------------------------------------------------------------------
// 5. Match Whistle Event State Mapper & Per-Match Cooldown
// ---------------------------------------------------------------------------

function detectWhistleEventState(article) {
  const explicit = String(article?.whistleState || article?.matchState || '').trim().toUpperCase();
  if (explicit && WHISTLE_STATE_CUES[explicit]) return explicit;

  const formula = String(article?.formula || '').trim().toUpperCase();
  if (formula === 'FAV_CLUB_HT' || formula.endsWith('_HT')) return 'HT';
  if (formula === 'FAV_CLUB_FT' || formula.endsWith('_FT') || formula === 'PL_RESULT_ANGLE') return 'FT';

  const stTag = String(article?.storyTag || '').trim().toUpperCase();
  if (stTag === 'HT' || stTag === 'FT') return stTag;

  const en = `${article?.enTitle || ''} ${article?.enBody || article?.enSummary || ''}`;
  if (/\b(?:red\s+card|sent\s+off|dismissed)\b/i.test(en)) return 'RED_CARD';
  if (/\b(?:var\s+(?:check|review|overturn|disallow|award|decision)|disallowed\s+by\s+var)\b/i.test(en)) return 'VAR';
  if (/\b(?:kick-?off|underway|match\s+begins)\b/i.test(en)) return 'KICKOFF';
  if (/\b(?:half-?time|at\s+the\s+break)\b/i.test(en)) return 'HT';
  if (/\b(?:full-?time|final\s+whistle)\b/i.test(en)) return 'FT';
  return '';
}

function resolveMatchWhistleCue(
  article,
  { recentWhistles = new Map(), nowMs = Date.now(), cooldownMs = DEFAULT_WHISTLE_COOLDOWN_MS } = {}
) {
  const state = detectWhistleEventState(article);
  if (!state || !WHISTLE_STATE_CUES[state]) {
    return { trigger: false, state: '', cooldownActive: false, cue: null, key: '' };
  }

  const matchId =
    String(article?.matchId || article?.eventKey || computeDeterministicEventKey(article) || article?.id || '').trim();
  const key = `${matchId}:${state}`;
  const lastMs = recentWhistles instanceof Map ? recentWhistles.get(key) : recentWhistles?.[key];
  const cd = Math.max(60 * 1000, Number(cooldownMs) || DEFAULT_WHISTLE_COOLDOWN_MS);

  if (Number.isFinite(lastMs) && nowMs - lastMs < cd) {
    return { trigger: false, state, cooldownActive: true, cue: WHISTLE_STATE_CUES[state], key };
  }

  if (recentWhistles instanceof Map) {
    recentWhistles.set(key, nowMs);
  }
  return { trigger: true, state, cooldownActive: false, cue: WHISTLE_STATE_CUES[state], key };
}

/**
 * Unified pre-publish guard entrypoint.
 */
function runPrePublishGuard(
  article,
  { existingAlerts = [], mergeWindowMs = DEFAULT_MERGE_WINDOW_MS, stripSpeculation = true } = {}
) {
  const enBrief = `${article?.enTitle || ''} ${article?.enBody || article?.enSummary || ''}`.trim();
  const tiBody = String(article?.tiBody || article?.tiSummary || '').trim();
  const tiTitle = String(article?.tiTitle || '').trim();

  const speculation = checkAndStripUnverifiedSpeculation(enBrief, tiBody, { strip: stripSpeculation });
  const workingTi = speculation.cleanedTi || tiBody;

  const dedup = checkAlertWindowDuplicate(article, existingAlerts, { mergeWindowMs });
  const factLock = checkFactLock(enBrief, workingTi);
  const subjectCheck = checkMissingSubjectLead(workingTi, tiTitle);

  const reasons = [];
  if (speculation.block) reasons.push(speculation.reason || 'unverified_speculation');
  if (dedup.duplicate) reasons.push(`duplicate_alert_window:${dedup.eventKey}`);
  if (!factLock.pass) reasons.push(...factLock.errors.map((e) => `fact_lock:${e}`));
  if (!subjectCheck.pass) reasons.push(subjectCheck.reason);

  const ok = reasons.length === 0;
  return {
    ok,
    action: !ok ? 'block' : speculation.stripped ? 'strip' : 'pass',
    reasons,
    cleanedTi: workingTi,
    eventKey: dedup.eventKey,
    speculation,
    dedup,
    factLock,
    subjectCheck,
  };
}

module.exports = {
  DEFAULT_MERGE_WINDOW_MS,
  DEFAULT_WHISTLE_COOLDOWN_MS,
  WHISTLE_STATE_CUES,
  checkAndStripUnverifiedSpeculation,
  computeDeterministicEventKey,
  checkAlertWindowDuplicate,
  checkFactLock,
  checkMissingSubjectLead,
  detectWhistleEventState,
  resolveMatchWhistleCue,
  runPrePublishGuard,
};
