'use strict';

/**
 * `$0 GPU` Premier League RSS Player Context Enricher (`functions/player-enricher.js`)
 * ------------------------------------------------------------------------------------
 * Matches unambiguous Premier League players in English RSS source text against the live
 * `fpl_pl` ~683-player roster and appends 1 concise, verified Eritrean Tigrigna context
 * sentence (only when not already mentioned in the article), rotating fact types to avoid
 * consecutive repeats.
 *
 * Zero new npm dependencies; never guesses birthdays or stats from LLM memory.
 */

const crypto = require('node:crypto');
const {
  normalizeTigrignaCanonical,
  checkDialectPurity,
} = require('./entities-normalizer');
const {
  trClubTi,
  transliterateNameToTi,
} = require('./tigrigna-nlg-templates');

const PL_CLUB_ALIASES_BY_CODE = Object.freeze({
  ARS: ['arsenal', 'gunners'],
  AVL: ['aston villa', 'villa'],
  BOU: ['bournemouth', 'cherries'],
  BRE: ['brentford', 'bees'],
  BHA: ['brighton', 'seagulls'],
  BUR: ['burnley', 'clarets'],
  CHE: ['chelsea', 'blues'],
  CRY: ['crystal palace', 'palace', 'eagles'],
  EVE: ['everton', 'toffees'],
  FUL: ['fulham', 'cottagers'],
  IPS: ['ipswich', 'ipswich town'],
  LEE: ['leeds', 'leeds united'],
  LEI: ['leicester', 'leicester city', 'foxes'],
  LIV: ['liverpool', 'reds'],
  MCI: ['manchester city', 'man city', 'city'],
  MUN: ['manchester united', 'man united', 'man utd', 'united'],
  NEW: ['newcastle', 'newcastle united', 'magpies'],
  NFO: ['nottingham forest', 'nottm forest', 'forest'],
  SOU: ['southampton', 'saints'],
  SUN: ['sunderland', 'black cats'],
  TOT: ['tottenham', 'tottenham hotspur', 'spurs'],
  WHU: ['west ham', 'west ham united', 'hammers'],
  WOL: ['wolves', 'wolverhampton'],
});

const PL_CLUB_CANONICAL_NAME_BY_CODE = Object.freeze({
  ARS: 'Arsenal',
  AVL: 'Aston Villa',
  BOU: 'Bournemouth',
  BRE: 'Brentford',
  BHA: 'Brighton',
  BUR: 'Burnley',
  CHE: 'Chelsea',
  CRY: 'Crystal Palace',
  EVE: 'Everton',
  FUL: 'Fulham',
  IPS: 'Ipswich Town',
  LEE: 'Leeds United',
  LEI: 'Leicester City',
  LIV: 'Liverpool',
  MCI: 'Manchester City',
  MUN: 'Manchester United',
  NEW: 'Newcastle United',
  NFO: 'Nottingham Forest',
  SOU: 'Southampton',
  SUN: 'Sunderland',
  TOT: 'Tottenham',
  WHU: 'West Ham',
  WOL: 'Wolves',
});

const DOB_CACHE_TTL_MS = 7 * 24 * 3600 * 1000;
const DOB_STATE_COLLECTION = 'internal';
const DOB_STATE_DOC_ID = 'pl_squad_dobs';
const IN_MEMORY_DOB_CACHE = { fetchedAtMs: 0, dobMap: {} };

const FACT_TYPE_ORDER = Object.freeze([
  'DISCIPLINE',
  'OUTPUT_XG',
  'WORKLOAD',
  'WALL',
  'VERIFIED_AGE',
]);

function stripDiacritics(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[øØ]/g, 'o')
    .replace(/[łŁ]/g, 'l')
    .replace(/[đĐ]/g, 'd')
    .replace(/[ß]/g, 'ss');
}

function escapeRegExp(str) {
  return String(str || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normalizeNameKey(raw) {
  return stripDiacritics(String(raw || ''))
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function round1(val) {
  const n = Number(val);
  if (!Number.isFinite(n)) return '0.0';
  return n.toFixed(1);
}

const NOBILIARY_PREFIX_RE = /^(?:van|von|de|di|da|del|della|dos|das|la|le|el|al)\b/i;

function formatAssistsTi(count) {
  const n = Number(count) || 0;
  return n === 1 ? '1 ንሸቶ እትኸውን ኩዕሶ' : `${n} ንሸቶ ዝኾና ኮዓሳሱ`;
}

function shortDisplayPlayerName(fullName, webName = '') {
  const full = String(fullName || '').replace(/\s+/g, ' ').trim();
  const web = String(webName || '').replace(/\s+/g, ' ').trim();
  const words = full ? full.split(/\s+/) : [];
  const webClean = Boolean(web) && !/^[A-Z]\./.test(web) && !web.includes('.');
  if (words.length >= 4 && webClean) {
    return web;
  }
  if (words.length === 3 && webClean) {
    const webWords = web.split(/\s+/);
    if (webWords.length >= 2) {
      return NOBILIARY_PREFIX_RE.test(web) ? full : web;
    }
    if (web.toLowerCase() === words[0].toLowerCase()) {
      return web;
    }
    return `${words[0]} ${web}`;
  }
  return full || web;
}

/**
 * Normalizes either a full `fpl-api` player object or a compact Firestore `fpl_pl`
 * player row (`n`, `fn`, `t`, `p`, `g`, `a`, `xg`, `xa`, `xgi`, `m`, `st`, `cs`, `sv`, `yc`, `rc`).
 */
function normalizeRosterPlayer(raw, dobMap = {}) {
  if (!raw || typeof raw !== 'object') return null;
  const webName = String(raw.webName || raw.n || raw.name || '').trim();
  const fullName = String(raw.fullName || raw.fn || raw.name || webName).trim();
  if (!fullName && !webName) return null;
  const displayName = shortDisplayPlayerName(fullName, webName);

  const teamCode = String(raw.teamCode || raw.t || '').trim().toUpperCase();
  const team = String(raw.team || PL_CLUB_CANONICAL_NAME_BY_CODE[teamCode] || teamCode).trim();
  const posRaw = String(raw.pos || raw.p || 'MID').trim().toUpperCase();
  const pos = posRaw === 'GKP' ? 'GK' : posRaw;

  const fullKey = normalizeNameKey(fullName);
  const webKey = normalizeNameKey(webName);
  const parts = fullKey.split(/\s+/).filter(Boolean);
  const surname = parts.length >= 2 ? parts[parts.length - 1] : webKey;

  const dob =
    String(raw.dob || raw.dateOfBirth || dobMap[fullKey] || dobMap[webKey] || '').trim().slice(0, 10);

  return {
    id: Number(raw.id) || 0,
    fullName: fullName || webName,
    displayName,
    webName: webName || fullName,
    fullKey,
    webKey,
    surname,
    teamCode,
    team,
    pos,
    goals: Number(raw.goals ?? raw.g) || 0,
    assists: Number(raw.assists ?? raw.a) || 0,
    xg: Number(raw.xg ?? raw.expectedGoals) || 0,
    xa: Number(raw.xa ?? raw.expectedAssists) || 0,
    xgi: Number(raw.xgi ?? raw.expectedGoalInvolvements) || 0,
    minutes: Number(raw.minutes ?? raw.m) || 0,
    starts: Number(raw.starts ?? raw.st) || 0,
    cleanSheets: Number(raw.cleanSheets ?? raw.cs) || 0,
    saves: Number(raw.saves ?? raw.sv) || 0,
    yellowCards: Number(raw.yellowCards ?? raw.yc) || 0,
    redCards: Number(raw.redCards ?? raw.rc) || 0,
    form: Number(raw.form ?? raw.f) || 0,
    points: Number(raw.points ?? raw.pts) || 0,
    transfersInEvent: Number(raw.transfersInEvent ?? raw.ti) || 0,
    dob: /^\d{4}-\d{2}-\d{2}$/.test(dob) ? dob : '',
  };
}

/**
 * Weekly cached `dateOfBirth` fetcher from `football-data.org` `/v4/competitions/PL/teams`
 * (1 request per week; fault-isolated; never throws or guesses).
 */
async function fetchPlSquadDobMap({
  apiKey = '',
  db = null,
  now = new Date(),
  fetchImpl = fetch,
  timeoutMs = 10000,
  logger = console,
} = {}) {
  const nowMs = now instanceof Date ? now.getTime() : Number(now) || Date.now();
  if (
    IN_MEMORY_DOB_CACHE.fetchedAtMs > 0 &&
    nowMs - IN_MEMORY_DOB_CACHE.fetchedAtMs < DOB_CACHE_TTL_MS &&
    Object.keys(IN_MEMORY_DOB_CACHE.dobMap).length > 0
  ) {
    return IN_MEMORY_DOB_CACHE.dobMap;
  }

  const stateRef = db
    ? db.collection('apps').doc('sports').collection(DOB_STATE_COLLECTION).doc(DOB_STATE_DOC_ID)
    : null;

  if (stateRef) {
    try {
      const snap = await stateRef.get();
      if (snap && snap.exists) {
        const d = snap.data() || {};
        const cachedAt = Date.parse(d.fetchedAt || 0) || 0;
        if (cachedAt > 0 && nowMs - cachedAt < DOB_CACHE_TTL_MS && d.dobMap && typeof d.dobMap === 'object') {
          IN_MEMORY_DOB_CACHE.fetchedAtMs = cachedAt;
          IN_MEMORY_DOB_CACHE.dobMap = d.dobMap;
          return d.dobMap;
        }
      }
    } catch {
      // Non-fatal cache miss
    }
  }

  const token = String(apiKey || '').trim();
  if (!token) return {};

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl('https://api.football-data.org/v4/competitions/PL/teams', {
      method: 'GET',
      headers: { 'X-Auth-Token': token, Accept: 'application/json' },
      signal: controller.signal,
    });
    if (!res.ok) return {};
    const json = await res.json();
    const dobMap = {};
    for (const team of Array.isArray(json?.teams) ? json.teams : []) {
      for (const p of Array.isArray(team?.squad) ? team.squad : []) {
        const nameKey = normalizeNameKey(p?.name || '');
        const dob = String(p?.dateOfBirth || '').trim().slice(0, 10);
        if (nameKey && /^\d{4}-\d{2}-\d{2}$/.test(dob)) {
          dobMap[nameKey] = dob;
        }
      }
    }
    if (Object.keys(dobMap).length > 0) {
      IN_MEMORY_DOB_CACHE.fetchedAtMs = nowMs;
      IN_MEMORY_DOB_CACHE.dobMap = dobMap;
      if (stateRef) {
        try {
          await stateRef.set({ fetchedAt: new Date(nowMs).toISOString(), dobMap }, { merge: true });
        } catch {
          // Non-fatal
        }
      }
    }
    return dobMap;
  } catch (err) {
    if (logger?.warn) {
      logger.warn('[player-enricher] PL squad DOB fetch skipped', { error: err?.message || String(err) });
    }
    return {};
  } finally {
    clearTimeout(timer);
  }
}

function textMentionsClub(normText, player) {
  const aliases = new Set(PL_CLUB_ALIASES_BY_CODE[player.teamCode] || []);
  const cleanTeam = normalizeNameKey(player.team);
  if (cleanTeam) aliases.add(cleanTeam);
  for (const alias of aliases) {
    if (!alias || alias.length < 3) continue;
    const re = new RegExp(`\\b${escapeRegExp(alias)}\\b`, 'i');
    if (re.test(normText)) return true;
  }
  return false;
}

/**
 * Unambiguously matches a Premier League player from English title/lead against the live
 * `fpl_pl` roster:
 *   1. Full-name word-boundary match (`firstName + secondName`, >= 2 words) in title first, then body.
 *   2. Unique surname (>= 5 chars, appears ONLY once in the entire ~683-player roster) AND
 *      matching club name/alias in the article (strictly blocks false matches on common surnames).
 */
function matchPremierLeaguePlayer(enTitle, enBody, rawPlayers = [], { dobMap = {} } = {}) {
  const roster = (Array.isArray(rawPlayers) ? rawPlayers : [])
    .map((p) => normalizeRosterPlayer(p, dobMap))
    .filter(Boolean);
  if (roster.length === 0) return null;

  const normTitle = normalizeNameKey(enTitle);
  const normBody = normalizeNameKey(enBody);
  const normCombined = `${normTitle} ${normBody}`.trim();
  if (!normCombined) return null;

  // Count surname frequency across the entire ~683-player roster to detect ambiguous surnames
  const surnameCounts = new Map();
  for (const p of roster) {
    if (p.surname) {
      surnameCounts.set(p.surname, (surnameCounts.get(p.surname) || 0) + 1);
    }
    if (p.webKey && !p.webKey.includes(' ') && p.webKey !== p.surname) {
      surnameCounts.set(p.webKey, (surnameCounts.get(p.webKey) || 0) + 1);
    }
  }

  // Sort longest full names first, then highest minutes/points for deterministic tiebreaking
  const byFullLen = [...roster].sort(
    (a, b) => b.fullKey.length - a.fullKey.length || b.minutes - a.minutes || b.points - a.points
  );

  // Pass 1: Unambiguous full-name match (>= 2 words) in title, then body
  for (const scopeText of [normTitle, normCombined]) {
    if (!scopeText) continue;
    for (const p of byFullLen) {
      if (!p.fullKey.includes(' ') || p.fullKey.length < 6) continue;
      const re = new RegExp(`\\b${escapeRegExp(p.fullKey)}\\b`, 'i');
      if (re.test(scopeText)) {
        return { player: p, matchedBy: 'full_name' };
      }
    }
  }

  // Pass 2: Unique surname (>= 5 chars, count === 1 across roster) + matching club name in article
  for (const scopeText of [normTitle, normCombined]) {
    if (!scopeText) continue;
    for (const p of byFullLen) {
      const candidateTokens = [];
      if (p.surname && p.surname.length >= 5 && surnameCounts.get(p.surname) === 1) {
        candidateTokens.push(p.surname);
      }
      if (
        p.webKey &&
        !p.webKey.includes(' ') &&
        p.webKey.length >= 5 &&
        p.webKey !== p.surname &&
        surnameCounts.get(p.webKey) === 1
      ) {
        candidateTokens.push(p.webKey);
      }
      for (const tok of candidateTokens) {
        const re = new RegExp(`\\b${escapeRegExp(tok)}\\b`, 'i');
        if (re.test(scopeText) && textMentionsClub(normCombined, p)) {
          return { player: p, matchedBy: 'unique_surname_club' };
        }
      }
    }
  }

  return null;
}

function computeVerifiedAgeAndBirthday(dobStr, now = new Date()) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dobStr || ''))) return null;
  const [y, m, d] = dobStr.split('-').map(Number);
  const nowDate = now instanceof Date ? now : new Date(now);
  const cy = nowDate.getUTCFullYear();
  const cm = nowDate.getUTCMonth() + 1;
  const cd = nowDate.getUTCDate();

  let age = cy - y;
  if (cm < m || (cm === m && cd < d)) age--;
  if (age < 15 || age > 46) return null;

  // Check ±3 day birthday window around current UTC date
  const todayUtc = Date.UTC(cy, cm - 1, cd);
  let minDayDiff = 999;
  for (const yr of [cy - 1, cy, cy + 1]) {
    const bdayUtc = Date.UTC(yr, m - 1, d);
    const diffDays = Math.round((bdayUtc - todayUtc) / 86400000);
    if (Math.abs(diffDays) < Math.abs(minDayDiff)) {
      minDayDiff = diffDays;
    }
  }
  return { age, nearBirthday: Math.abs(minDayDiff) <= 3, birthdayOffsetDays: minDayDiff };
}

function buildEligiblePlayerFacts(player, { enSource = '', tiBody = '', now = new Date() } = {}) {
  const enLow = String(enSource || '').toLowerCase();
  const tiStr = String(tiBody || '');
  const shownName = player.displayName || shortDisplayPlayerName(player.fullName, player.webName);
  const nameTi = transliterateNameToTi(shownName);
  const clubTi = trClubTi(player.team);
  const facts = [];

  // 1. Discipline / Yellow-Card Suspension Watch (yc >= 4 only; skip routine 2-3 yellow cards)
  const mentionsDiscipline =
    /\b(?:yellow\s*cards?|bookings?|booked|suspension|suspended|one\s+booking\s+away)\b/i.test(enLow) ||
    /(?:ብጫ\s+ካርድ|ቅጽዓት|ክእገድ)/.test(tiStr);
  if (!mentionsDiscipline && player.yellowCards >= 4) {
    const isSuspensionRisk = player.yellowCards === 4 || player.yellowCards === 9;
    const ti = isSuspensionRisk
      ? `ተጻዋታይ ${clubTi} ${nameTi} ኣብዚ ወቕቲ ፕሪምየር ሊግ ${player.yellowCards} ብጫ ካርድታት ስለ ዝተዋህቦ፡ ሓንቲ ተወሳኺት ካርድ እንተ ተቐቢሉ ካብ ጸወታ ክእገድ እዩ።`
      : `ተጻዋታይ ${clubTi} ${nameTi} ኣብዚ ወቕቲ ፕሪምየር ሊግ ${player.yellowCards} ብጫ ካርድታት ተዋሂቡዎ ኣሎ።`;
    const en = isSuspensionRisk
      ? `${shownName} has ${player.yellowCards} Premier League yellow cards this season and is one booking away from suspension.`
      : `${shownName} has received ${player.yellowCards} Premier League yellow cards this season.`;
    facts.push({
      factType: 'DISCIPLINE',
      priority: player.yellowCards >= 4 ? 95 : 70,
      ti,
      en,
    });
  }

  // 2. Sharp vs. Expected Output (goals vs xG, or goals + assists)
  const mentionsOutput =
    /\b(?:goals?|scored|assists?|expected\s+goals|\bxg\b|\bxgi\b|goal\s+involvements?)\b/i.test(enLow) ||
    /(?:ሸቶታት|ንሸቶ\s+ዝኾና\s+ኮዓሳሱ|ንሸቶ\s+እትኸውን\s+ኩዕሶ|ሓገዝ\s+ሸቶ|ከመዝግቦ\s+ዝግብኦ)/.test(tiStr);
  if (!mentionsOutput && ((player.goals >= 3 && player.xg > 0) || player.goals + player.assists >= 4)) {
    let ti;
    let en;
    if (player.goals >= 3 && player.xg > 0 && Math.abs(player.goals - player.xg) >= 1.2) {
      const xgStr = round1(player.xg);
      ti = `${nameTi} ኣብዚ ወቕቲ ፕሪምየር ሊግ ካብቲ ከመዝግቦ ዝግብኦ ዝነበረ ${xgStr} ሸቶታት ${player.goals} ሸቶታት ኣመዝጊቡ ኣሎ።`;
      en = `${shownName} has scored ${player.goals} Premier League goals from ${xgStr} expected goals this season.`;
    } else if (player.goals > 0 && player.assists > 0) {
      ti = `ተጻዋታይ ${clubTi} ${nameTi} ኣብዚ ወቕቲ ፕሪምየር ሊግ ${player.goals} ሸቶታትን ${formatAssistsTi(player.assists)}ን ኣመዝጊቡ ኣሎ።`;
      en = `${shownName} has recorded ${player.goals} goals and ${player.assists} ${player.assists === 1 ? 'assist' : 'assists'} for ${player.team} in the Premier League this season.`;
    } else if (player.assists >= 3) {
      ti = `ተጻዋታይ ${clubTi} ${nameTi} ኣብዚ ወቕቲ ፕሪምየር ሊግ ${formatAssistsTi(player.assists)} ኣበርኪቱ ኣሎ።`;
      en = `${shownName} has provided ${player.assists} Premier League assists for ${player.team} this season.`;
    } else {
      ti = `ተጻዋታይ ${clubTi} ${nameTi} ኣብዚ ወቕቲ ፕሪምየር ሊግ ${player.goals} ሸቶታት ኣመዝጊቡ ኣሎ።`;
      en = `${shownName} has scored ${player.goals} Premier League goals for ${player.team} this season.`;
    }
    facts.push({ factType: 'OUTPUT_XG', priority: 88, ti, en });
  }

  // 3. Workload / Starts & Minutes
  const mentionsWorkload =
    /\b(?:minutes?|starts?|started\s+\d+|appearances?)\b/i.test(enLow) ||
    /(?:ደቓይቕ|ቀዳሞት\s+11|ካብ\s+ፈለማ)/.test(tiStr);
  if (!mentionsWorkload && player.starts >= 3 && player.minutes >= 270) {
    const useJersey = (player.id || player.minutes) % 2 === 0;
    const ti = useJersey
      ? `${nameTi} ኣብዚ ወቕቲ ፕሪምየር ሊግ ን${clubTi} ኣብ ${player.starts} ጸወታታት ምስ ቀዳሞት 11 ብምስላፍ ማልያ ${clubTi} ወድዩ ${player.minutes} ደቓይቕ ተጻዊቱ ኣሎ።`
      : `${nameTi} ኣብዚ ወቕቲ ፕሪምየር ሊግ ን${clubTi} ኣብ ${player.starts} ጸወታታት ምስ ቀዳሞት 11 ብምስላፍ ኣብ ሜዳ ${player.minutes} ደቓይቕ ተጻዊቱ ኣሎ።`;
    const en = `${shownName} has made ${player.starts} Premier League starting 11 appearances across ${player.minutes} minutes for ${player.team} this season.`;
    facts.push({ factType: 'WORKLOAD', priority: 78, ti, en });
  }

  // 4. Goalkeeper / Defender Wall (Clean Sheets & Saves)
  const mentionsWall =
    /\b(?:clean\s+sheets?|saves?|shutouts?)\b/i.test(enLow) ||
    /(?:መርበቡ|ልዳቱ|መርበቦም|ኣድሒኑ|ምድሓን)/.test(tiStr);
  if (!mentionsWall && (player.pos === 'GK' || player.pos === 'DEF') && (player.cleanSheets >= 3 || player.saves >= 20)) {
    const csPhrase = (player.id || player.cleanSheets) % 2 === 0 ? 'መርበቡ ከየድረፈ' : 'ልዳቱ ከየድረፈ';
    const ti =
      player.pos === 'GK' && player.saves > 0 && player.minutes > 0
        ? `ሓላው ልዳት ${clubTi} ${nameTi} ኣብዚ ወቕቲ ፕሪምየር ሊግ ኣብ ${player.cleanSheets} ጸወታታት ሸቶ ከይተመዝገቦ ${csPhrase}፡ ኣብተን ዝተጻወተለን ${player.minutes} ደቓይቕ ${player.saves} ጎል ክኾና ዝግብአን ኮዓሳሱ ብምድሓን ን${clubTi} ሓጊዙ ኣሎ።`
        : `ተኸላኻሊ ${clubTi} ${nameTi} ኣብዚ ወቕቲ ፕሪምየር ሊግ ምስ ${clubTi} ኣብ ${player.cleanSheets} ጸወታታት ሸቶ ከይተመዝገቦም ልዳቶም ከየድረፉ ሓሊፎም ኣለዉ።`;
    const en =
      player.pos === 'GK' && player.saves > 0 && player.minutes > 0
        ? `${shownName} has kept ${player.cleanSheets} Premier League clean sheets and made ${player.saves} saves in ${player.minutes} minutes for ${player.team} this season.`
        : `${shownName} has helped ${player.team} keep ${player.cleanSheets} Premier League clean sheets this season.`;
    facts.push({ factType: 'WALL', priority: 86, ti, en });
  }

  // 5. Verified Age / ±3-Day Birthday (STRICTLY from verified dateOfBirth — never guessed!)
  const mentionsAge =
    /\b(?:\d{2}-year-old|aged\s+\d{2}|birthday|turns\s+\d{2})\b/i.test(enLow) ||
    /(?:ወዲ\s+\d{2}\s+ዓመት|መዓልቲ\s+ልደቱ)/.test(tiStr);
  const ageInfo = player.dob ? computeVerifiedAgeAndBirthday(player.dob, now) : null;
  if (!mentionsAge && ageInfo && player.minutes > 0) {
    const ti = ageInfo.nearBirthday && player.starts > 0
      ? `ወዲ ${ageInfo.age} ዓመት ${nameTi} ኣብዘን መዓልታት መዓልቲ ልደቱ ከብዕል ከሎ፡ ኣብዚ ወቕቲ ን${clubTi} ኣብ ${player.starts} ጸወታታት ምስ ቀዳሞት 11 ተሰሊፉ ኣሎ።`
      : `ወዲ ${ageInfo.age} ዓመት ${nameTi} ኣብዚ ወቕቲ ፕሪምየር ሊግ ማልያ ${clubTi} ወድዩ ${player.minutes} ደቓይቕ ተጻዊቱ ኣሎ።`;
    const en = ageInfo.nearBirthday && player.starts > 0
      ? `${ageInfo.age}-year-old ${shownName}, celebrating a birthday this week, has made ${player.starts} Premier League starting 11 appearances for ${player.team}.`
      : `${ageInfo.age}-year-old ${shownName} has played ${player.minutes} Premier League minutes for ${player.team} this season.`;
    facts.push({
      factType: 'VERIFIED_AGE',
      priority: ageInfo.nearBirthday ? 92 : 74,
      ti,
      en,
    });
  }

  return facts;
}

/**
 * Deterministic player context enricher for translated Premier League RSS articles.
 * Appends 1 verified Eritrean Tigrigna sentence (plus aligned EN sentence), avoiding
 * duplicate facts already in the article and rotating away from the previous article's factType.
 */
function enrichRssArticleWithPlayerContext({
  enTitle = '',
  enBody = '',
  tiBody = '',
  players = [],
  dobMap = {},
  recentFactTypes = [],
  enrichedPlayerKeys = null,
  now = new Date(),
} = {}) {
  const baseTi = String(tiBody || '').trim();
  const baseEn = String(enBody || '').trim();
  if (!baseTi || !Array.isArray(players) || players.length === 0) {
    return { enriched: false, tiBody: baseTi, enBody: baseEn, factType: null, playerName: '', addedTi: '', addedEn: '' };
  }

  const matched = matchPremierLeaguePlayer(enTitle, baseEn, players, { dobMap });
  if (!matched) {
    return { enriched: false, tiBody: baseTi, enBody: baseEn, factType: null, playerName: '', addedTi: '', addedEn: '' };
  }

  const alreadyEnriched =
    enrichedPlayerKeys instanceof Set
      ? enrichedPlayerKeys.has(matched.player.fullKey)
      : Array.isArray(enrichedPlayerKeys) && enrichedPlayerKeys.includes(matched.player.fullKey);
  if (alreadyEnriched) {
    return {
      enriched: false,
      reason: 'player_already_enriched',
      tiBody: baseTi,
      enBody: baseEn,
      factType: null,
      playerName: matched.player.displayName || matched.player.fullName,
      playerKey: matched.player.fullKey,
      addedTi: '',
      addedEn: '',
    };
  }

  const eligible = buildEligiblePlayerFacts(matched.player, {
    enSource: `${enTitle} ${baseEn}`,
    tiBody: baseTi,
    now,
  });
  if (eligible.length === 0) {
    return { enriched: false, tiBody: baseTi, enBody: baseEn, factType: null, playerName: matched.player.fullName, addedTi: '', addedEn: '' };
  }

  const lastFactType = recentFactTypes.length > 0 ? recentFactTypes[recentFactTypes.length - 1] : null;
  const recentSet = new Set(recentFactTypes.slice(-2));

  // Prefer facts NOT matching the immediately preceding article's factType, then rotate deterministically
  const nonConsecutive = eligible.filter((f) => f.factType !== lastFactType);
  const freshPool = nonConsecutive.filter((f) => !recentSet.has(f.factType));
  const pool = freshPool.length > 0 ? freshPool : nonConsecutive.length > 0 ? nonConsecutive : eligible;

  const hash = crypto
    .createHash('sha256')
    .update(`${matched.player.fullKey}|${enTitle.slice(0, 48)}|${recentFactTypes.length}`)
    .digest();

  // Sort by priority desc, using hash tie-break among close priorities (within 12 pts) for natural variety
  const sorted = [...pool].sort((a, b) => {
    const diff = b.priority - a.priority;
    if (Math.abs(diff) > 12) return diff;
    const idxA = (FACT_TYPE_ORDER.indexOf(a.factType) + hash[0]) % FACT_TYPE_ORDER.length;
    const idxB = (FACT_TYPE_ORDER.indexOf(b.factType) + hash[0]) % FACT_TYPE_ORDER.length;
    return idxA - idxB;
  });

  const chosen = sorted[0];
  let cleanTi = normalizeTigrignaCanonical(chosen.ti).text;
  if (cleanTi && !/[።፧?!]$/.test(cleanTi)) cleanTi = `${cleanTi}።`;

  // Safety check: must pass dialect purity cleanly
  if (!cleanTi || !checkDialectPurity(cleanTi).clean) {
    return { enriched: false, tiBody: baseTi, enBody: baseEn, factType: null, playerName: matched.player.fullName, addedTi: '', addedEn: '' };
  }

  const nextTi = `${baseTi} ${cleanTi}`.replace(/\s+/g, ' ').trim();
  const nextEn = baseEn ? `${baseEn} ${chosen.en}`.replace(/\s+/g, ' ').trim() : chosen.en;
  recentFactTypes.push(chosen.factType);
  if (enrichedPlayerKeys instanceof Set) {
    enrichedPlayerKeys.add(matched.player.fullKey);
  } else if (Array.isArray(enrichedPlayerKeys)) {
    enrichedPlayerKeys.push(matched.player.fullKey);
  }

  return {
    enriched: true,
    tiBody: nextTi,
    enBody: nextEn,
    factType: chosen.factType,
    playerName: matched.player.displayName || matched.player.fullName,
    playerKey: matched.player.fullKey,
    matchedBy: matched.matchedBy,
    addedTi: cleanTi,
    addedEn: chosen.en,
  };
}

module.exports = {
  PL_CLUB_ALIASES_BY_CODE,
  PL_CLUB_CANONICAL_NAME_BY_CODE,
  FACT_TYPE_ORDER,
  formatAssistsTi,
  shortDisplayPlayerName,
  normalizeRosterPlayer,
  fetchPlSquadDobMap,
  matchPremierLeaguePlayer,
  computeVerifiedAgeAndBirthday,
  buildEligiblePlayerFacts,
  enrichRssArticleWithPlayerContext,
};
