'use strict';

/**
 * Premier League (PL) + UEFA Champions League (CL) Multi-Source Data Engine
 * and Numbers-Only Formula Story Writer for LEON Football (`full100_sft_v5`).
 *
 * Zero new npm dependencies (native Node fetch + node:crypto only).
 * Every external adapter is strictly fault-isolated with its own 8-10s AbortController
 * timeout and try/catch so rate-limits or blocks NEVER fail a sync.
 */

const crypto = require('node:crypto');
const { renderDeterministicTigrigna } = require('./tigrigna-nlg-templates');
const { buildPlEditorialStories } = require('./story-angle-engine');

const DEFAULT_ADAPTER_TIMEOUT_MS = 9500;
const FPL_FIXTURES_TIMEOUT_MS = 9000;
const ESPN_SCHEDULE_TIMEOUT_MS = 9000;
const FOOTBALL_CHARTS_TIMEOUT_MS = 9000;
const HIGHLIGHTLY_TIMEOUT_MS = 9000;
const CLUBELO_TIMEOUT_MS = 4000;
const MIN_FD_REQUEST_GAP_MS = 6500;
const MAX_PL_UCL_FORMULA_STORIES = 20;
const MAX_ATOMIC_SENTENCE_WORDS = 14;
const CLUBELO_UPSET_MIN_GAP = 100;
const UNDERSTAT_XG_MIN_GAP = 4.0;
const FPL_INJURY_MIN_OWNERSHIP = 15.0;

const BIG5_AND_UCL_LEAGUES = Object.freeze([
  { code: 'PL', tag: 'PL', name: 'Premier League', espnSlug: 'eng.1' },
  { code: 'CL', tag: 'UCL', name: 'Champions League', espnSlug: 'uefa.champions' },
  { code: 'PD', tag: 'LIGA', name: 'La Liga', espnSlug: 'esp.1' },
  { code: 'SA', tag: 'SERA', name: 'Serie A', espnSlug: 'ita.1' },
  { code: 'BL1', tag: 'BL1', name: 'Bundesliga', espnSlug: 'ger.1' },
  { code: 'FL1', tag: 'L1', name: 'Ligue 1', espnSlug: 'fra.1' },
]);

const COMP_META_BY_CODE = Object.freeze(
  Object.fromEntries(BIG5_AND_UCL_LEAGUES.map((lg) => [lg.code, lg]))
);

const COVERED_COMP_CODES = Object.freeze(BIG5_AND_UCL_LEAGUES.map((lg) => lg.code));
const DEFAULT_ACTIVE_LEAGUES = 'PL,PD,SA,CL';

/**
 * Parses `ACTIVE_LEAGUES` (env string, CSV string, or array; defaults to `'PL,PD,SA,CL'` — Premier League, La Liga, Serie A, Champions League).
 * Supports `'PL'`, `'PL,PD,SA,CL'`, `'ALL'` / `'BIG5'` so any league subset can be configured cleanly.
 */
function resolveActiveLeagues(rawOrEnv = DEFAULT_ACTIVE_LEAGUES) {
  let raw = rawOrEnv;
  if (rawOrEnv && typeof rawOrEnv === 'object' && !Array.isArray(rawOrEnv)) {
    raw = rawOrEnv.ACTIVE_LEAGUES ?? rawOrEnv.activeLeagues ?? DEFAULT_ACTIVE_LEAGUES;
  }
  const tokens = Array.isArray(raw)
    ? raw.map((x) => String(x || '').trim().toUpperCase()).filter(Boolean)
    : String(raw || DEFAULT_ACTIVE_LEAGUES)
        .split(/[,\s]+/)
        .map((x) => x.trim().toUpperCase())
        .filter(Boolean);

  if (tokens.includes('ALL') || tokens.includes('BIG5') || tokens.includes('*')) {
    return {
      raw: 'ALL',
      codes: [...COVERED_COMP_CODES],
      set: new Set(COVERED_COMP_CODES),
      isPlOnly: false,
    };
  }

  const valid = [...new Set(tokens.filter((c) => Boolean(COMP_META_BY_CODE[c])))];
  const codes = valid.length > 0 ? valid : ['PL', 'PD', 'SA', 'CL'];
  return {
    raw: codes.join(','),
    codes,
    set: new Set(codes),
    isPlOnly: codes.length === 1 && codes[0] === 'PL',
  };
}

// In-memory daily cache for Football Charts API (<= 2 requests/day to stay well inside keyless 25/day limit)
const FOOTBALL_CHARTS_DAILY_CACHE = new Map();

const ESPN_KNOWN_TEAM_IDS = Object.freeze({
  arsenal: '359',
  'aston villa': '362',
  bournemouth: '349',
  brentford: '337',
  brighton: '331',
  chelsea: '363',
  'crystal palace': '384',
  everton: '368',
  fulham: '370',
  liverpool: '364',
  'man city': '382',
  'man united': '360',
  newcastle: '361',
  'nottingham forest': '393',
  tottenham: '367',
  'west ham': '371',
  wolves: '380',
  'real madrid': '86',
  barcelona: '83',
  'atletico madrid': '1068',
  bayern: '132',
  dortmund: '124',
  leverkusen: '131',
  psg: '160',
  inter: '110',
  'ac milan': '103',
  juventus: '111',
  napoli: '114',
  atalanta: '105',
  benfica: '1929',
  porto: '437',
  'sporting cp': '2250',
});

const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const MONTH_NAMES_EN = Object.freeze([
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
]);

const FPL_POS_MAP = Object.freeze({ 1: 'GKP', 2: 'DEF', 3: 'MID', 4: 'FWD' });

const PL_CLUB_CODE_TO_NAME = Object.freeze({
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

// Canonical club-key aliases so football-data.org, ESPN, ClubElo, FPL, Understat, UEFA, and FotMob join cleanly
const CLUB_KEY_ALIASES = Object.freeze({
  'afc bournemouth': 'bournemouth',
  'bournemouth': 'bournemouth',
  'arsenal fc': 'arsenal',
  'arsenal': 'arsenal',
  'aston villa fc': 'aston villa',
  'aston villa': 'aston villa',
  'brentford fc': 'brentford',
  'brentford': 'brentford',
  'brighton and hove albion': 'brighton',
  'brighton & hove albion': 'brighton',
  'brighton hove': 'brighton',
  'brighton': 'brighton',
  'burnley fc': 'burnley',
  'burnley': 'burnley',
  'chelsea fc': 'chelsea',
  'chelsea': 'chelsea',
  'crystal palace fc': 'crystal palace',
  'crystal palace': 'crystal palace',
  'everton fc': 'everton',
  'everton': 'everton',
  'fulham fc': 'fulham',
  'fulham': 'fulham',
  'ipswich town': 'ipswich',
  'ipswich': 'ipswich',
  'leeds united': 'leeds',
  'leeds': 'leeds',
  'leicester city': 'leicester',
  'leicester': 'leicester',
  'liverpool fc': 'liverpool',
  'liverpool': 'liverpool',
  'manchester city': 'man city',
  'man city': 'man city',
  'manchester united': 'man united',
  'man united': 'man united',
  'man utd': 'man united',
  'newcastle united': 'newcastle',
  'newcastle': 'newcastle',
  'nottingham forest': 'nottingham forest',
  'nottm forest': 'nottingham forest',
  "nott'm forest": 'nottingham forest',
  'forest': 'nottingham forest',
  'southampton fc': 'southampton',
  'southampton': 'southampton',
  'sunderland afc': 'sunderland',
  'sunderland': 'sunderland',
  'tottenham hotspur': 'tottenham',
  'tottenham': 'tottenham',
  'spurs': 'tottenham',
  'west ham united': 'west ham',
  'west ham': 'west ham',
  'wolverhampton wanderers': 'wolves',
  'wolverhampton': 'wolves',
  'wolves': 'wolves',
  // UCL clubs
  'paris saint germain': 'psg',
  'paris saint-germain': 'psg',
  'paris sg': 'psg',
  'paris': 'psg',
  'psg': 'psg',
  'fc bayern munchen': 'bayern',
  'bayern munich': 'bayern',
  'bayern munchen': 'bayern',
  'bayern': 'bayern',
  'real madrid cf': 'real madrid',
  'real madrid': 'real madrid',
  'fc barcelona': 'barcelona',
  'barcelona': 'barcelona',
  'atletico de madrid': 'atletico madrid',
  'atletico madrid': 'atletico madrid',
  'atleti': 'atletico madrid',
  'fc internazionale milano': 'inter',
  'inter milan': 'inter',
  'internazionale': 'inter',
  'inter': 'inter',
  'ac milan': 'ac milan',
  'milan': 'ac milan',
  'juventus fc': 'juventus',
  'juventus': 'juventus',
  'ssc napoli': 'napoli',
  'napoli': 'napoli',
  'atalanta bc': 'atalanta',
  'atalanta': 'atalanta',
  'borussia dortmund': 'dortmund',
  'dortmund': 'dortmund',
  'bayer 04 leverkusen': 'leverkusen',
  'bayer leverkusen': 'leverkusen',
  'leverkusen': 'leverkusen',
  'rb leipzig': 'leipzig',
  'leipzig': 'leipzig',
  'sporting cp': 'sporting cp',
  'sporting lisbon': 'sporting cp',
  'sporting': 'sporting cp',
  'sl benfica': 'benfica',
  'benfica': 'benfica',
  'fc porto': 'porto',
  'porto': 'porto',
  'psv eindhoven': 'psv',
  'psv': 'psv',
  'afc ajax': 'ajax',
  'ajax': 'ajax',
  'feyenoord rotterdam': 'feyenoord',
  'feyenoord': 'feyenoord',
  'club brugge kv': 'club brugge',
  'club brugge': 'club brugge',
  'brugge': 'club brugge',
  'celtic fc': 'celtic',
  'celtic': 'celtic',
  'as monaco': 'monaco',
  'monaco': 'monaco',
  'lille osc': 'lille',
  'losc lille': 'lille',
  'lille': 'lille',
  'olympique de marseille': 'marseille',
  'marseille': 'marseille',
  'athletic club': 'athletic bilbao',
  'athletic bilbao': 'athletic bilbao',
  'villarreal cf': 'villarreal',
  'villarreal': 'villarreal',
  'galatasaray sk': 'galatasaray',
  'galatasaray': 'galatasaray',
  'eintracht frankfurt': 'frankfurt',
  'frankfurt': 'frankfurt',
  'vfb stuttgart': 'stuttgart',
  'stuttgart': 'stuttgart',
  'bologna fc': 'bologna',
  'bologna': 'bologna',
  'fc kobenhavn': 'copenhagen',
  'fc copenhagen': 'copenhagen',
  'copenhagen': 'copenhagen',
  'olympiacos fc': 'olympiacos',
  'olympiacos': 'olympiacos',
  'olympiakos': 'olympiacos',
  'slavia praha': 'slavia prague',
  'slavia prague': 'slavia prague',
  'sparta praha': 'sparta prague',
  'sparta prague': 'sparta prague',
  'red bull salzburg': 'salzburg',
  'fc salzburg': 'salzburg',
  'salzburg': 'salzburg',
  'shakhtar donetsk': 'shakhtar',
  'shakhtar': 'shakhtar',
  'dinamo zagreb': 'dinamo zagreb',
  'sturm graz': 'sturm graz',
  'crvena zvezda': 'red star belgrade',
  'red star belgrade': 'red star belgrade',
  'fk bodo/glimt': 'bodo glimt',
  'bodo/glimt': 'bodo glimt',
  'bodo glimt': 'bodo glimt',
  'union saint-gilloise': 'union sg',
  'union sg': 'union sg',
  'stade brestois': 'brest',
  'brest': 'brest',
  'girona fc': 'girona',
  'girona': 'girona',
  // Expanded Big-5 European clubs (La Liga, Serie A, Bundesliga, Ligue 1)
  'real betis balompie': 'real betis',
  'real betis': 'real betis',
  'betis': 'real betis',
  'sevilla fc': 'sevilla',
  'sevilla': 'sevilla',
  'valencia cf': 'valencia',
  'valencia': 'valencia',
  'ca osasuna': 'osasuna',
  'osasuna': 'osasuna',
  'rc celta de vigo': 'celta vigo',
  'celta de vigo': 'celta vigo',
  'celta vigo': 'celta vigo',
  'celta': 'celta vigo',
  'rcd mallorca': 'mallorca',
  'mallorca': 'mallorca',
  'getafe cf': 'getafe',
  'getafe': 'getafe',
  'rcd espanyol': 'espanyol',
  'espanyol': 'espanyol',
  'rayo vallecano': 'rayo vallecano',
  'deportivo alaves': 'alaves',
  'alaves': 'alaves',
  'as roma': 'roma',
  'roma': 'roma',
  'ss lazio': 'lazio',
  'lazio': 'lazio',
  'acf fiorentina': 'fiorentina',
  'fiorentina': 'fiorentina',
  'torino fc': 'torino',
  'torino': 'torino',
  'udinese calcio': 'udinese',
  'udinese': 'udinese',
  'genoa cfc': 'genoa',
  'genoa': 'genoa',
  'cagliari calcio': 'cagliari',
  'cagliari': 'cagliari',
  'parma calcio': 'parma',
  'parma': 'parma',
  'hellas verona': 'verona',
  'verona': 'verona',
  'us lecce': 'lecce',
  'lecce': 'lecce',
  'como 1907': 'como',
  'como': 'como',
  'sc freiburg': 'freiburg',
  'freiburg': 'freiburg',
  'vfl wolfsburg': 'wolfsburg',
  'wolfsburg': 'wolfsburg',
  'sv werder bremen': 'werder bremen',
  'werder bremen': 'werder bremen',
  'bremen': 'werder bremen',
  'borussia monchengladbach': 'gladbach',
  'm gladbach': 'gladbach',
  'gladbach': 'gladbach',
  'fsv mainz 05': 'mainz',
  'mainz 05': 'mainz',
  'mainz': 'mainz',
  'fc augsburg': 'augsburg',
  'augsburg': 'augsburg',
  'tsg hoffenheim': 'hoffenheim',
  'hoffenheim': 'hoffenheim',
  '1 fc union berlin': 'union berlin',
  'union berlin': 'union berlin',
  'fc heidenheim': 'heidenheim',
  'heidenheim': 'heidenheim',
  'fc st pauli': 'st pauli',
  'st pauli': 'st pauli',
  'olympique lyonnais': 'lyon',
  'lyon': 'lyon',
  'ogc nice': 'nice',
  'nice': 'nice',
  'rc lens': 'lens',
  'lens': 'lens',
  'stade rennais': 'rennes',
  'rennes': 'rennes',
  'rc strasbourg': 'strasbourg',
  'strasbourg': 'strasbourg',
  'toulouse fc': 'toulouse',
  'toulouse': 'toulouse',
  'stade de reims': 'reims',
  'reims': 'reims',
  'fc nantes': 'nantes',
  'nantes': 'nantes',
  'aj auxerre': 'auxerre',
  'auxerre': 'auxerre',
});

const LLM_FORBIDDEN_PHRASING_CHECKS = Object.freeze([
  { code: 'hosts_verb', re: /\bhosts?\b/i },
  { code: 'held_to_a_draw', re: /\bheld\s+to\s+a\s+draw\b/i },
  { code: 'clean_sheet_idiom', re: /\bclean\s+sheets?\b/i },
  { code: 'raw_utc', re: /\bUTC\b/ },
  { code: 'matchday_filler', re: /\bThis match is part of Matchday\b/i },
]);

function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function normalizeClubKey(rawName) {
  const cleaned = String(rawName || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/['’.]/g, '')
    .replace(/[^a-z0-9&/\s-]+/g, ' ')
    .replace(/\b(?:fc|cf|sc|ac|as|sv|fk|sk|ss|bc|afc|kv|sl|ssc|vfb|vfl|cd|rc|rcd|ud|ogc|osc)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return '';
  if (CLUB_KEY_ALIASES[cleaned]) return CLUB_KEY_ALIASES[cleaned];
  const noHyphen = cleaned.replace(/-/g, ' ').replace(/\s+/g, ' ').trim();
  if (CLUB_KEY_ALIASES[noHyphen]) return CLUB_KEY_ALIASES[noHyphen];
  return noHyphen;
}

const CLUB_DISPLAY_EXPANSIONS = Object.freeze({
  'man city': 'Manchester City',
  'man united': 'Manchester United',
  'man utd': 'Manchester United',
  'nottm forest': 'Nottingham Forest',
  "nott'm forest": 'Nottingham Forest',
  'spurs': 'Tottenham',
});

function cleanDisplayClubName(rawName) {
  const base = String(rawName || '')
    .replace(/\s+FC$/i, '')
    .replace(/^AFC\s+/i, '')
    .replace(/\s+/g, ' ')
    .trim();
  const expanded = CLUB_DISPLAY_EXPANSIONS[base.toLowerCase()];
  return expanded || base;
}

function formatFullPlayerName(firstName, secondName, webName) {
  const first = String(firstName || '').replace(/\s+/g, ' ').trim();
  const second = String(secondName || '').replace(/\s+/g, ' ').trim();
  const web = String(webName || '').replace(/\s+/g, ' ').trim();
  const norm = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  // Keep clean 2-word known names (e.g. "João Pedro" vs 4-word legal names),
  // but NEVER truncate surname-only web_names with particles (e.g. "Van Hecke", "Van Dijk", "De Bruyne").
  if (
    web &&
    /\s/.test(web) &&
    !web.includes('.') &&
    second.split(/\s+/).length > 1 &&
    norm(web) !== norm(second) &&
    !/^(?:van|von|de|del|della|di|da|du|el|al|mac|mc|st)\s+/i.test(web)
  ) {
    return web;
  }
  if (first && second) {
    if (norm(first) === norm(second)) return first;
    return `${first} ${second}`;
  }
  return web || first || second;
}

function formatCleanInjurySentence(rawNews) {
  const cleaned = String(rawNews || '').replace(/\s+/g, ' ').trim().replace(/[.:\s]+$/, '');
  if (!cleaned) return '';

  const lower = cleaned.toLowerCase();
  const parts = cleaned.split(/\s*-\s*/).map((p) => p.trim()).filter(Boolean);
  if (parts.length >= 2) {
    const issueRaw = parts[0].replace(/[:;]+/g, '').trim();
    const detailRaw = parts.slice(1).join(', ').replace(/[:;]+/g, '').trim();
    const issue = issueRaw ? issueRaw.charAt(0).toLowerCase() + issueRaw.slice(1) : 'an injury';
    const art = /^[aeiou]/i.test(issue) ? 'an' : 'a';
    const detailLower = detailRaw.toLowerCase();
    if (/unknown return date/i.test(detailLower)) {
      return `The club injury report lists ${art} ${issue} with an unknown return date.`;
    }
    const backMatch = detailRaw.match(/expected back\s+(.+)/i);
    if (backMatch) {
      return `The club injury report lists ${art} ${issue} with an expected return on ${backMatch[1].trim()}.`;
    }
    const pctMatch = detailRaw.match(/(\d+%)\s+chance of playing/i);
    if (pctMatch) {
      return `The club injury report lists ${art} ${issue} with a ${pctMatch[1]} chance of playing.`;
    }
    return `The club injury report lists ${art} ${issue} and notes ${detailLower}.`;
  }

  const plain = cleaned.replace(/[:;-]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (/^suspended\b/i.test(lower)) {
    return `The club squad update states the player is ${plain.charAt(0).toLowerCase() + plain.slice(1)}.`;
  }
  const plainLower = plain.charAt(0).toLowerCase() + plain.slice(1);
  const art = /^[aeiou]/i.test(plainLower) ? 'an' : 'a';
  return `The club injury report lists ${art} ${plainLower}.`;
}

function getSeasonYears(now = new Date()) {
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth(); // 0-based (6 = July)
  const seasonStartYear = month >= 6 ? year : year - 1;
  return { seasonStartYear, seasonEndYear: seasonStartYear + 1 };
}

function formatUtcDay(dateObj) {
  return dateObj.toISOString().slice(0, 10);
}

function formatHumanDate(utcIso) {
  const d = new Date(String(utcIso || ''));
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getUTCDate()} ${MONTH_NAMES_EN[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

function ordinalEn(n) {
  const v = Number(n);
  if (!Number.isFinite(v)) return String(n);
  const mod100 = v % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${v}th`;
  const mod10 = v % 10;
  if (mod10 === 1) return `${v}st`;
  if (mod10 === 2) return `${v}nd`;
  if (mod10 === 3) return `${v}rd`;
  return `${v}th`;
}

function formatSignedInt(n) {
  const v = Number(n) || 0;
  return v > 0 ? `+${v}` : String(v);
}

function round1(val) {
  const n = Number(val);
  if (!Number.isFinite(n)) return '0.0';
  return n.toFixed(1);
}

/**
 * Validates that an English formula brief obeys strict LLM-safe phrasing rules:
 * no "hosts", no "held to a draw", no "clean sheet(s)", no raw "UTC", no matchday filler.
 */
function validateLlmSafeEnglish(text) {
  const s = String(text || '');
  const violations = [];
  for (const chk of LLM_FORBIDDEN_PHRASING_CHECKS) {
    if (chk.re.test(s)) violations.push(chk.code);
  }
  return { ok: violations.length === 0, violations };
}

/**
 * Validates that formula body sentences obey the atomic 1-fact rule:
 * each sentence <= 14 words, with zero inner colons or hyphenated clauses (" - ").
 */
function validateAtomicFormulaLines(lines = [], { maxWords = MAX_ATOMIC_SENTENCE_WORDS } = {}) {
  const arr = Array.isArray(lines) ? lines : [];
  const issues = [];
  arr.forEach((line, idx) => {
    const s = String(line || '').trim();
    const words = s.split(/\s+/).filter(Boolean);
    if (words.length > maxWords) issues.push(`line_${idx + 1}_too_long(${words.length})`);
    if (s.includes(':')) issues.push(`line_${idx + 1}_inner_colon`);
    if (/\s[-–—]\s/.test(s)) issues.push(`line_${idx + 1}_inner_hyphen`);
  });
  return { ok: issues.length === 0, issues };
}

/**
 * Deterministic change-only Firestore doc ID built strictly from formula key + core numbers/entities.
 * Republishes ONLY when scores, standings, scorers, xG, or injury numbers change.
 */
function buildFormulaChangeHashId(formula, coreParts = []) {
  const normalized = [String(formula || '').toUpperCase()]
    .concat(
      (Array.isArray(coreParts) ? coreParts : [coreParts]).map((p) =>
        String(p ?? '')
          .trim()
          .toLowerCase()
          .replace(/\s+/g, ' ')
      )
    )
    .join('|');
  const hash = crypto.createHash('sha256').update(normalized).digest('hex').slice(0, 20);
  return `leon_data_${hash}`;
}

async function fetchWithTimeout(url, { fetchImpl = fetch, timeoutMs = DEFAULT_ADAPTER_TIMEOUT_MS, headers = {} } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, {
      method: 'GET',
      headers: { 'User-Agent': BROWSER_UA, ...headers },
      signal: controller.signal,
    });
    return res;
  } finally {
    clearTimeout(timer);
  }
}

async function paceFootballDataHeaders(res, sleepImpl = defaultSleep, logger = console) {
  const availHeader = res.headers?.get ? res.headers.get('x-requests-available-minute') : null;
  const resetHeader = res.headers?.get ? res.headers.get('x-requestcounter-reset') : null;
  const avail = availHeader !== null && availHeader !== undefined ? Number(availHeader) : NaN;
  const resetSec = resetHeader !== null && resetHeader !== undefined ? Number(resetHeader) : 60;
  if (Number.isFinite(avail) && avail <= 1) {
    const waitMs = Math.min(62000, Math.max(2000, (Number.isFinite(resetSec) ? resetSec : 60) * 1000 + 1000));
    if (logger?.info) logger.info('football-data PL/CL rate-limit pace pause', { avail, waitMs });
    await sleepImpl(waitMs);
  }
}

function normalizeFdTableRows(rawRows) {
  return (Array.isArray(rawRows) ? rawRows : [])
    .map((row) => ({
      position: Number(row?.position) || 0,
      teamId: Number(row?.team?.id) || 0,
      team: cleanDisplayClubName(row?.team?.shortName || row?.team?.name || ''),
      tla: String(row?.team?.tla || '').trim().toUpperCase().slice(0, 4),
      teamKey: normalizeClubKey(row?.team?.shortName || row?.team?.name || ''),
      playedGames: Number(row?.playedGames) || 0,
      won: Number(row?.won) || 0,
      draw: Number(row?.draw) || 0,
      lost: Number(row?.lost) || 0,
      points: Number(row?.points) || 0,
      goalsFor: Number(row?.goalsFor) || 0,
      goalsAgainst: Number(row?.goalsAgainst) || 0,
      goalDifference: Number(row?.goalDifference) || 0,
      form: String(row?.form || '').trim(),
    }))
    .filter((r) => r.position > 0 && r.team);
}

// ============================================================================
// 1. Adapter 1: football-data.org v4 (Big-5 + UCL standings TOTAL/HOME/AWAY, scorers, matches)
//    Strictly paced >= 6.5s between consecutive requests (10 req/min free tier)
// ============================================================================
async function fetchFootballDataPlUcl({
  apiKey = '',
  now = new Date(),
  competitions = COVERED_COMP_CODES,
  prefetchedMatches = null,
  prefetchedStandings = null,
  minGapMs = MIN_FD_REQUEST_GAP_MS,
  fetchImpl = fetch,
  sleepImpl = defaultSleep,
  timeoutMs = DEFAULT_ADAPTER_TIMEOUT_MS,
  logger = console,
} = {}) {
  const token = String(apiKey || '').trim();
  if (!token) {
    return {
      ok: false,
      source: 'football-data.org',
      skipped: true,
      records: 0,
      requestsMade: 0,
      data: { standings: {}, scorers: {}, finishedMatches: [], upcomingMatches: [] },
      warning: 'FOOTBALL_DATA_API_KEY not set',
    };
  }

  const activeCodes = (Array.isArray(competitions) && competitions.length > 0 ? competitions : COVERED_COMP_CODES)
    .map((c) => String(c || '').toUpperCase())
    .filter(Boolean);
  const activeSet = new Set(activeCodes);

  const standings = {};
  const scorers = {};
  const finishedMatches = [];
  const upcomingMatches = [];
  const warnings = [];
  let requestsMade = 0;
  let lastReqMs = 0;

  const getFdJson = async (url, label) => {
    if (lastReqMs > 0 && minGapMs > 0) {
      const elapsed = Date.now() - lastReqMs;
      if (elapsed < minGapMs) {
        await sleepImpl(minGapMs - elapsed);
      }
    }
    lastReqMs = Date.now();
    requestsMade++;
    const res = await fetchWithTimeout(url, {
      fetchImpl,
      timeoutMs,
      headers: { 'X-Auth-Token': token, Accept: 'application/json' },
    });
    if (res.status === 429) {
      await paceFootballDataHeaders(res, sleepImpl, logger);
      throw new Error(`${label} HTTP 429`);
    }
    if (!res.ok) throw new Error(`${label} HTTP ${res.status}`);
    await paceFootballDataHeaders(res, sleepImpl, logger);
    return res.json();
  };

  try {
    // Standings (TOTAL, HOME, AWAY) for covered leagues (reusing prefetchedStandings if supplied)
    for (const code of activeCodes) {
      if (prefetchedStandings && prefetchedStandings[code]?.total?.length > 0) {
        standings[code] = prefetchedStandings[code];
        continue;
      }
      try {
        const json = await getFdJson(
          `https://api.football-data.org/v4/competitions/${code}/standings`,
          `fd:standings:${code}`
        );
        const list = Array.isArray(json?.standings) ? json.standings : [];
        const pick = (typeName) => {
          const found = list.find((s) => String(s?.type || '').toUpperCase() === typeName);
          return normalizeFdTableRows(found?.table);
        };
        const total = pick('TOTAL');
        const home = pick('HOME');
        const away = pick('AWAY');
        if (total.length > 0) {
          const meta = COMP_META_BY_CODE[code] || { name: code };
          standings[code] = {
            code,
            name: code === 'CL' ? 'UEFA Champions League' : meta.name,
            matchday: Number(json?.season?.currentMatchday) || total[0].playedGames || null,
            total,
            home,
            away,
          };
        }
      } catch (err) {
        warnings.push(err?.message || String(err));
      }
    }

    // Top scorers for covered leagues
    for (const code of activeCodes) {
      try {
        const json = await getFdJson(
          `https://api.football-data.org/v4/competitions/${code}/scorers?limit=15`,
          `fd:scorers:${code}`
        );
        const seenScorers = new Set();
        const rows = (Array.isArray(json?.scorers) ? json.scorers : [])
          .map((s) => {
            const player = String(s?.player?.name || '').trim();
            const rawTeam = String(s?.team?.shortName || s?.team?.name || '').trim();
            const team = cleanDisplayClubName(rawTeam);
            const teamKey = normalizeClubKey(rawTeam);
            return Object.freeze({
              player,
              team,
              teamKey,
              goals: Number(s?.goals) || 0,
              assists: Number(s?.assists) || 0,
              penalties: Number(s?.penalties) || 0,
              playedMatches: Number(s?.playedMatches) || 0,
            });
          })
          .filter((r) => {
            if (!r.player || !r.team || !r.teamKey || r.goals <= 0) return false;
            const pKey = r.player.toLowerCase();
            if (seenScorers.has(pKey)) return false;
            seenScorers.add(pKey);
            return true;
          });
        if (rows.length > 0) scorers[code] = rows;
      } catch (err) {
        warnings.push(err?.message || String(err));
      }
    }

    // Finished matches (past 4 days) + upcoming fixtures (next 6 days)
    const pastFrom = formatUtcDay(new Date(now.getTime() - 4 * 86400000));
    const todayStr = formatUtcDay(now);
    const nextTo = formatUtcDay(new Date(now.getTime() + 6 * 86400000));

    const mapMatch = (m) => ({
      id: String(m?.id || ''),
      comp: String(m?.competition?.code || '').toUpperCase(),
      utcDate: String(m?.utcDate || ''),
      status: String(m?.status || '').toUpperCase(),
      matchday: Number(m?.matchday) || null,
      home: cleanDisplayClubName(m?.homeTeam?.shortName || m?.homeTeam?.name || ''),
      away: cleanDisplayClubName(m?.awayTeam?.shortName || m?.awayTeam?.name || ''),
      homeKey: normalizeClubKey(m?.homeTeam?.shortName || m?.homeTeam?.name || ''),
      awayKey: normalizeClubKey(m?.awayTeam?.shortName || m?.awayTeam?.name || ''),
      homeScore: typeof m?.score?.fullTime?.home === 'number' ? m.score.fullTime.home : null,
      awayScore: typeof m?.score?.fullTime?.away === 'number' ? m.score.fullTime.away : null,
    });

    if (prefetchedMatches && (Array.isArray(prefetchedMatches.finished) || Array.isArray(prefetchedMatches.upcoming))) {
      for (const m of Array.isArray(prefetchedMatches.finished) ? prefetchedMatches.finished : []) {
        const mapped = mapMatch(m);
        if (activeSet.has(mapped.comp) && mapped.home && mapped.away) finishedMatches.push(mapped);
      }
      for (const m of Array.isArray(prefetchedMatches.upcoming) ? prefetchedMatches.upcoming : []) {
        const st = String(m?.status || '').toUpperCase();
        if (st === 'SCHEDULED' || st === 'TIMED') {
          const mapped = mapMatch(m);
          if (activeSet.has(mapped.comp) && mapped.home && mapped.away) upcomingMatches.push(mapped);
        }
      }
    } else {
      const compCsv = activeCodes.join(',');
      try {
        const finJson = await getFdJson(
          `https://api.football-data.org/v4/matches?competitions=${compCsv}&dateFrom=${pastFrom}&dateTo=${todayStr}&status=FINISHED`,
          'fd:matches:finished'
        );
        for (const m of Array.isArray(finJson?.matches) ? finJson.matches : []) {
          const mapped = mapMatch(m);
          if (mapped.home && mapped.away) finishedMatches.push(mapped);
        }
      } catch (err) {
        warnings.push(err?.message || String(err));
      }

      try {
        const upJson = await getFdJson(
          `https://api.football-data.org/v4/matches?competitions=${compCsv}&dateFrom=${todayStr}&dateTo=${nextTo}`,
          'fd:matches:upcoming'
        );
        for (const m of Array.isArray(upJson?.matches) ? upJson.matches : []) {
          const st = String(m?.status || '').toUpperCase();
          if (st === 'SCHEDULED' || st === 'TIMED') {
            const mapped = mapMatch(m);
            if (mapped.home && mapped.away) upcomingMatches.push(mapped);
          }
        }
      } catch (err) {
        warnings.push(err?.message || String(err));
      }
    }

    const standingRecords = activeCodes.reduce((sum, c) => sum + (standings[c]?.total.length || 0), 0);
    const scorerRecords = activeCodes.reduce((sum, c) => sum + (scorers[c]?.length || 0), 0);
    const records = standingRecords + scorerRecords + finishedMatches.length + upcomingMatches.length;

    return {
      ok: records > 0,
      source: 'football-data.org',
      records,
      requestsMade,
      data: { standings, scorers, finishedMatches, upcomingMatches },
      warning: warnings.length > 0 ? warnings.join('; ') : null,
    };
  } catch (err) {
    const msg = err?.message || String(err);
    if (logger?.warn) logger.warn('football-data Big-5/CL adapter warning', { error: msg });
    return {
      ok: false,
      source: 'football-data.org',
      records: 0,
      requestsMade,
      data: { standings: {}, scorers: {}, finishedMatches: [], upcomingMatches: [] },
      warning: msg,
    };
  }
}

// ============================================================================
// 2. Adapter 2: FPL API (`bootstrap-static/`)
// ============================================================================
async function fetchFplPlData({
  now = new Date(),
  fetchImpl = fetch,
  timeoutMs = DEFAULT_ADAPTER_TIMEOUT_MS,
  logger = console,
} = {}) {
  try {
    const res = await fetchWithTimeout('https://fantasy.premierleague.com/api/bootstrap-static/', {
      fetchImpl,
      timeoutMs,
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) {
      const msg = `FPL HTTP ${res.status}`;
      if (logger?.warn) logger.warn('FPL PL adapter skipped', { status: res.status });
      return { ok: false, source: 'fpl-api', records: 0, data: null, warning: msg };
    }
    const json = await res.json();
    const teamCodeById = new Map();
    const teamNameById = new Map();
    const teamById = {};
    for (const t of Array.isArray(json?.teams) ? json.teams : []) {
      const code = String(t?.short_name || '').toUpperCase().trim();
      const name = cleanDisplayClubName(t?.name || PL_CLUB_CODE_TO_NAME[code] || code);
      if (t?.id) {
        teamCodeById.set(t.id, code);
        teamNameById.set(t.id, name);
        teamById[t.id] = { id: Number(t.id), code, name, key: normalizeClubKey(name) };
      }
    }

    const playerById = {};
    const players = (Array.isArray(json?.elements) ? json.elements : [])
      .map((el) => {
        const teamCode = teamCodeById.get(el?.team) || '';
        const teamName = teamNameById.get(el?.team) || PL_CLUB_CODE_TO_NAME[teamCode] || teamCode;
        const first = String(el?.first_name || '').trim();
        const second = String(el?.second_name || '').trim();
        const webName = String(el?.web_name || '').trim();
        const fullName = formatFullPlayerName(first, second, webName);
        const mapped = {
          id: Number(el?.id) || 0,
          name: fullName,
          firstName: first,
          secondName: second,
          webName: webName || fullName,
          fullName,
          teamCode,
          team: teamName,
          teamKey: normalizeClubKey(teamName),
          pos: FPL_POS_MAP[el?.element_type] || 'MID',
          elementType: Number(el?.element_type) || 0,
          goals: Number(el?.goals_scored) || 0,
          assists: Number(el?.assists) || 0,
          xg: Number.parseFloat(el?.expected_goals) || 0,
          xa: Number.parseFloat(el?.expected_assists) || 0,
          xgi: Number.parseFloat(el?.expected_goal_involvements) || 0,
          minutes: Number(el?.minutes) || 0,
          starts: Number(el?.starts) || 0,
          points: Number(el?.total_points) || 0,
          form: Number.parseFloat(el?.form) || 0,
          cleanSheets: Number(el?.clean_sheets) || 0,
          goalsConceded: Number(el?.goals_conceded) || 0,
          saves: Number(el?.saves) || 0,
          yellowCards: Number(el?.yellow_cards) || 0,
          redCards: Number(el?.red_cards) || 0,
          bonus: Number(el?.bonus) || 0,
          nowCost: Number(el?.now_cost) || 0,
          costChangeEvent: Number(el?.cost_change_event) || 0,
          transfersInEvent: Number(el?.transfers_in_event) || 0,
          transfersIn: Number(el?.transfers_in) || 0,
          ownership: Number.parseFloat(el?.selected_by_percent) || 0,
          status: String(el?.status || 'a').toLowerCase(),
          chance: el?.chance_of_playing_next_round === null || el?.chance_of_playing_next_round === undefined
            ? null
            : Number(el.chance_of_playing_next_round),
          news: String(el?.news || '').replace(/\s+/g, ' ').trim(),
          ...(el?.birth_date ? { dob: String(el.birth_date).slice(0, 10) } : {}),
        };
        if (mapped.id && mapped.name) playerById[mapped.id] = mapped;
        return mapped;
      })
      .filter((p) => p.name && p.team);

    const topScorers = [...players]
      .filter((p) => p.goals > 0)
      .sort((a, b) => b.goals - a.goals || b.assists - a.assists || a.minutes - b.minutes)
      .slice(0, 20);

    const topAssists = [...players]
      .filter((p) => p.assists > 0)
      .sort((a, b) => b.assists - a.assists || b.goals - a.goals || a.minutes - b.minutes)
      .slice(0, 20);

    const topForm = [...players]
      .filter((p) => p.form > 0)
      .sort((a, b) => b.form - a.form || b.points - a.points)
      .slice(0, 20);

    const cleanSheets = [...players]
      .filter((p) => (p.elementType === 1 || p.elementType === 2) && p.cleanSheets > 0)
      .sort((a, b) => b.cleanSheets - a.cleanSheets || b.saves - a.saves || b.points - a.points)
      .slice(0, 20);

    const highOwnInjuries = [...players]
      .filter((p) => p.status !== 'a' && p.news.length > 0 && p.ownership >= FPL_INJURY_MIN_OWNERSHIP)
      .sort((a, b) => b.ownership - a.ownership || b.points - a.points)
      .slice(0, 15);

    const topScorerByClub = {};
    for (const p of [...players].sort((a, b) => b.goals - a.goals || b.assists - a.assists || b.points - a.points)) {
      if (!p.teamKey || p.goals <= 0) continue;
      if (!topScorerByClub[p.teamKey]) topScorerByClub[p.teamKey] = p;
    }

    return {
      ok: players.length > 0,
      source: 'fpl-api',
      records: players.length,
      data: {
        fetchedAt: now.toISOString(),
        players,
        topScorers,
        topAssists,
        topForm,
        cleanSheets,
        highOwnInjuries,
        topScorerByClub,
        playerById,
        teamById,
      },
      warning: null,
    };
  } catch (err) {
    const msg = err?.name === 'AbortError' ? `FPL timeout (${timeoutMs}ms)` : err?.message || String(err);
    if (logger?.warn) logger.warn('FPL PL adapter warning', { error: msg });
    return { ok: false, source: 'fpl-api', records: 0, data: null, warning: msg };
  }
}

// ============================================================================
// 3. Adapter 3: ESPN Public Soccer API (`eng.1` + `uefa.champions`)
// ============================================================================
function extractEspnTeamStats(statsArr) {
  const byName = new Map();
  for (const s of Array.isArray(statsArr) ? statsArr : []) {
    if (s?.name) byName.set(String(s.name), String(s.displayValue ?? ''));
  }
  const num = (...keys) => {
    for (const key of keys) {
      const raw = byName.get(key);
      if (raw === undefined || raw === '') continue;
      const v = Number.parseFloat(raw.replace('%', '').replace(/,/g, ''));
      if (Number.isFinite(v)) return v;
    }
    return null;
  };
  const totalPasses = num('totalPasses', 'passes');
  const accuratePasses = num('accuratePasses');
  let passPct = num('passPct', 'accuratePassesPct', 'passCompletionPct');
  if (passPct !== null && passPct > 0 && passPct <= 1) {
    passPct = passPct * 100;
  }
  if (passPct === null && totalPasses && totalPasses > 0 && accuratePasses !== null) {
    passPct = Math.round((accuratePasses / totalPasses) * 100);
  }
  return {
    possessionPct: num('possessionPct'),
    totalShots: num('totalShots'),
    shotsOnTarget: num('shotsOnTarget'),
    wonCorners: num('wonCorners'),
    saves: num('saves'),
    totalPasses: totalPasses !== null ? Math.round(totalPasses) : null,
    passPct: passPct !== null ? Math.round(passPct) : null,
    foulsCommitted: num('foulsCommitted', 'fouls'),
    yellowCards: num('yellowCards'),
    redCards: num('redCards'),
  };
}

function parseClockMinute(rawClock) {
  const s = String(rawClock || '').trim();
  const m = s.match(/(\d{1,3})(?:\s*\+\s*(\d{1,2}))?/);
  if (!m) return null;
  const base = Number(m[1]);
  const added = m[2] ? Number(m[2]) : 0;
  return Number.isFinite(base) ? base + added : null;
}

/**
 * Extracts compact goal & red-card timeline events from ESPN `/summary?event={id}`
 * (`keyEvents` or `header.competitions[0].details`), keeping payload ultra-lean.
 */
function extractEspnMatchEvents(sumJson, { homeId, homeKey, awayId, awayKey } = {}) {
  const rawEvents = Array.isArray(sumJson?.keyEvents) && sumJson.keyEvents.length > 0
    ? sumJson.keyEvents
    : Array.isArray(sumJson?.header?.competitions?.[0]?.details)
      ? sumJson.header.competitions[0].details
      : [];
  const events = [];

  for (const ev of rawEvents) {
    const typeTxt = String(ev?.type?.text || ev?.type?.shortText || '').toLowerCase();
    const isGoal = Boolean(ev?.scoringPlay) || /\bgoal\b|penalty\s*-\s*scored|own\s+goal/.test(typeTxt);
    const isRed = /\bred\s+card\b|second\s+yellow/.test(typeTxt) || Boolean(ev?.redCard);
    if (!isGoal && !isRed) continue;

    const min = parseClockMinute(ev?.clock?.displayValue || ev?.clock?.value || '');
    if (min === null) continue;

    const tId = ev?.team?.id ? String(ev.team.id) : '';
    const tKey = normalizeClubKey(ev?.team?.displayName || ev?.team?.shortDisplayName || '');
    const side =
      (homeId && tId === String(homeId)) || (homeKey && tKey === homeKey)
        ? 'h'
        : (awayId && tId === String(awayId)) || (awayKey && tKey === awayKey)
          ? 'a'
          : '';
    if (!side) continue;

    const parts = Array.isArray(ev?.participants) ? ev.participants : Array.isArray(ev?.athletesInvolved) ? ev.athletesInvolved : [];
    const pickName = (p) => {
      const ath = p?.athlete || p || {};
      const shortN = String(ath.shortName || ath.displayName || '').trim();
      const fullN = String(ath.displayName || shortN).trim();
      if (!fullN) return '';
      const words = fullN.split(/\s+/);
      return words.length >= 4 && shortN ? shortN : fullN;
    };
    const player = pickName(parts[0]);
    if (!player) continue;

    if (isGoal) {
      const assist = parts.length >= 2 ? pickName(parts[1]) : '';
      const pen = Boolean(ev?.penaltyKick) || /\bpenalty\b/.test(typeTxt);
      const og = Boolean(ev?.ownGoal) || /\bown\s+goal\b/.test(typeTxt);
      const item = { kind: 'G', min, player, team: side };
      if (assist && assist !== player) item.assist = assist;
      if (pen) item.pen = true;
      if (og) item.og = true;
      events.push(item);
    } else {
      events.push({ kind: 'RC', min, player, team: side });
    }
  }

  events.sort((a, b) => a.min - b.min);
  return events.slice(0, 14);
}

function buildCompactStatsMap(homeStats, awayStats) {
  if (!homeStats || !awayStats) return null;
  const stats = {};
  const pair = (key, hv, av) => {
    if (typeof hv === 'number' && typeof av === 'number' && Number.isFinite(hv) && Number.isFinite(av)) {
      stats[key] = [Math.round(hv), Math.round(av)];
    }
  };
  if (typeof homeStats.possessionPct === 'number' && typeof awayStats.possessionPct === 'number') {
    const hp = Math.round(homeStats.possessionPct);
    const ap = Math.abs(homeStats.possessionPct + awayStats.possessionPct - 100) <= 1.5 ? 100 - hp : Math.round(awayStats.possessionPct);
    stats.poss = [hp, ap];
  }
  pair('shots', homeStats.totalShots, awayStats.totalShots);
  pair('sot', homeStats.shotsOnTarget, awayStats.shotsOnTarget);
  pair('passes', homeStats.totalPasses, awayStats.totalPasses);
  pair('passAcc', homeStats.passPct, awayStats.passPct);
  pair('corners', homeStats.wonCorners, awayStats.wonCorners);
  pair('fouls', homeStats.foulsCommitted, awayStats.foulsCommitted);
  pair('saves', homeStats.saves, awayStats.saves);
  pair('yc', homeStats.yellowCards, awayStats.yellowCards);
  pair('rc', homeStats.redCards, awayStats.redCards);
  return Object.keys(stats).length > 0 ? stats : null;
}

function extractEspnRosterLineup(rostersArr, { homeId, homeKey, awayId, awayKey } = {}) {
  const empty = { formation: '', startingXI: [] };
  const out = { home: { ...empty, startingXI: [] }, away: { ...empty, startingXI: [] } };
  if (!Array.isArray(rostersArr)) return out;

  const pickLastName = (entry) => {
    const ath = entry?.athlete || {};
    const last = String(ath.lastName || '').trim();
    if (last) return last;
    const disp = String(ath.displayName || ath.shortName || '').trim();
    if (!disp) return '';
    const parts = disp.split(/\s+/);
    return parts[parts.length - 1] || disp;
  };

  for (const rt of rostersArr) {
    const rtId = rt?.team?.id;
    const rtKey = normalizeClubKey(rt?.team?.displayName || rt?.team?.shortDisplayName || '');
    const ha = String(rt?.homeAway || '').toLowerCase();
    const target =
      ha === 'home' || (homeId && rtId === homeId) || (homeKey && rtKey === homeKey)
        ? 'home'
        : ha === 'away' || (awayId && rtId === awayId) || (awayKey && rtKey === awayKey)
          ? 'away'
          : null;
    if (!target) continue;

    const formation = String(rt?.formation || '').trim();
    const starters = (Array.isArray(rt?.roster) ? rt.roster : [])
      .filter((p) => p && p.starter === true)
      .sort((a, b) => (Number(a?.formationPlace) || 99) - (Number(b?.formationPlace) || 99))
      .map(pickLastName)
      .filter(Boolean)
      .slice(0, 11);

    out[target] = { formation, startingXI: starters };
  }
  return out;
}

function extractEspnStarPlayer(
  sumJson,
  { fixtureId = '', comp = '', homeName = '', awayName = '', homeId = '', homeKey = '', awayId = '', awayKey = '', homeCrest = '', awayCrest = '', events = [] } = {}
) {
  const rosters = Array.isArray(sumJson?.rosters) ? sumJson.rosters : [];
  const goalCounts = new Map();
  const assistCounts = new Map();
  for (const ev of Array.isArray(events) ? events : []) {
    if (ev?.kind !== 'G' || ev?.og) continue;
    const pKey = String(ev.player || '').trim().toLowerCase();
    if (pKey) goalCounts.set(pKey, (goalCounts.get(pKey) || 0) + 1);
    const aKey = String(ev.assist || '').trim().toLowerCase();
    if (aKey) assistCounts.set(aKey, (assistCounts.get(aKey) || 0) + 1);
  }

  let best = null;
  for (const rt of rosters) {
    const rtId = rt?.team?.id ? String(rt.team.id) : '';
    const rtKey = normalizeClubKey(rt?.team?.displayName || rt?.team?.shortDisplayName || '');
    const ha = String(rt?.homeAway || '').toLowerCase();
    const isHome = ha === 'home' || (homeId && rtId === String(homeId)) || (homeKey && rtKey === homeKey);
    const isAway = !isHome && (ha === 'away' || (awayId && rtId === String(awayId)) || (awayKey && rtKey === awayKey));
    if (!isHome && !isAway) continue;

    const club = isHome ? homeName : awayName;
    const clubCrest = (isHome ? homeCrest : awayCrest) || String(rt?.team?.logo || '').trim();

    for (const entry of Array.isArray(rt?.roster) ? rt.roster : []) {
      const ath = entry?.athlete || {};
      const name = String(ath.displayName || ath.shortName || '').trim();
      const playerId = String(ath.id || '').trim();
      if (!name || !playerId) continue;

      const statMap = new Map();
      for (const st of Array.isArray(entry?.stats) ? entry.stats : []) {
        const k = String(st?.name || st?.shortDisplayName || '').trim();
        const v = Number.parseFloat(st?.value ?? st?.displayValue ?? '');
        if (k && Number.isFinite(v)) statMap.set(k, v);
      }

      const nameKey = name.toLowerCase();
      const goals = Math.max(Math.round(statMap.get('totalGoals') || statMap.get('goals') || 0), goalCounts.get(nameKey) || 0);
      const assists = Math.max(Math.round(statMap.get('goalAssists') || statMap.get('assists') || 0), assistCounts.get(nameKey) || 0);
      const shots = Math.round(statMap.get('totalShots') || statMap.get('shots') || 0);
      const shotsOnTarget = Math.round(statMap.get('shotsOnTarget') || 0);
      const minutes = Math.round(statMap.get('minutes') || statMap.get('minutesPlayed') || (entry?.starter ? 90 : 0));
      const rating = statMap.get('rating');

      // Require at least 1 goal or 2 assists so we only spotlight real standout performers
      if (goals < 1 && assists < 2) continue;

      const score = goals * 3 + assists * 2 + shotsOnTarget * 0.4 + shots * 0.1 + (Number.isFinite(rating) ? rating * 0.5 : 0);
      if (!best || score > best._score) {
        const headshotHref = String(ath?.headshot?.href || '').trim();
        best = {
          _score: score,
          fixtureId: String(fixtureId || ''),
          playerId,
          mode: 'MOTM',
          name,
          club,
          clubCrest,
          headshotUrl: headshotHref,
          comp: String(comp || '').toUpperCase(),
          jerseyNumber: String(entry?.jersey || ath?.jersey || '').trim(),
          goals,
          assists,
          shots,
          shotsOnTarget,
          minutes: minutes > 0 ? minutes : 90,
          ...(Number.isFinite(rating) && rating > 0 ? { rating: Number(rating.toFixed(1)) } : { matches: 1 }),
        };
      }
    }
  }

  if (!best) return null;
  const { _score, ...clean } = best;
  return clean;
}

function buildEspnMatchDetail(homeStats, awayStats, lineups, events = []) {
  if (!homeStats || !awayStats) return null;
  if (homeStats.possessionPct === null || awayStats.possessionPct === null) return null;
  const hp = Math.round(homeStats.possessionPct);
  const ap = Math.abs(homeStats.possessionPct + awayStats.possessionPct - 100) <= 1.5 ? 100 - hp : Math.round(awayStats.possessionPct);
  const compactStats = buildCompactStatsMap(homeStats, awayStats);
  return {
    hp,
    ap,
    hs: homeStats.totalShots ?? 0,
    as: awayStats.totalShots ?? 0,
    hot: homeStats.shotsOnTarget ?? 0,
    aot: awayStats.shotsOnTarget ?? 0,
    hc: homeStats.wonCorners ?? 0,
    ac: awayStats.wonCorners ?? 0,
    hsv: homeStats.saves ?? 0,
    asv: awayStats.saves ?? 0,
    hForm: lineups?.home?.formation || '',
    aForm: lineups?.away?.formation || '',
    hXI: Array.isArray(lineups?.home?.startingXI) ? lineups.home.startingXI.slice(0, 11) : [],
    aXI: Array.isArray(lineups?.away?.startingXI) ? lineups.away.startingXI.slice(0, 11) : [],
    ...(compactStats ? { stats: compactStats } : {}),
    ...(Array.isArray(events) && events.length > 0 ? { events } : {}),
  };
}

/**
 * Enriches finished matches in `apps/sports/scoreboard/latest` (`results[]`) with compact
 * ESPN box-score comparison stats, rich `stats` (passes, passAcc, fouls, cards), goal/red-card
 * `events` timelines, and formation starting XIs where clubs/competition match.
 */
function attachEspnDetailsToScoreboard(results = [], espnMatches = [], { fplFixtures = [] } = {}) {
  if (!Array.isArray(results) || results.length === 0) return [];
  const withDetail = (Array.isArray(espnMatches) ? espnMatches : []).filter((m) => m && (m.detail || m.events?.length));
  const fplList = Array.isArray(fplFixtures) ? fplFixtures : [];
  if (withDetail.length === 0 && fplList.length === 0) return results;

  let enrichedPlCount = 0;
  return results.map((r) => {
    if (!r) return r;
    const comp = String(r.comp || '').toUpperCase();
    if (!COMP_META_BY_CODE[comp]) return r;
    if (comp === 'PL' && enrichedPlCount >= 15) return r;

    const hKey = normalizeClubKey(r.home);
    const aKey = normalizeClubKey(r.away);
    const rMs = new Date(r.utcDate || 0).getTime();

    const matched = withDetail.find((em) => {
      if (String(em.comp || '').toUpperCase() !== comp) return false;
      if ((em.homeKey || normalizeClubKey(em.home)) !== hKey) return false;
      if ((em.awayKey || normalizeClubKey(em.away)) !== aKey) return false;
      const eMs = new Date(em.utcDate || 0).getTime();
      if (Number.isFinite(rMs) && Number.isFinite(eMs) && rMs > 0 && eMs > 0) {
        if (Math.abs(rMs - eMs) <= 48 * 3600000) return true;
      }
      return r.homeScore === em.homeScore && r.awayScore === em.awayScore;
    });

    const fplMatch =
      comp === 'PL'
        ? fplList.find((fm) => (fm.homeKey || normalizeClubKey(fm.home)) === hKey && (fm.awayKey || normalizeClubKey(fm.away)) === aKey)
        : null;

    if (!matched && !fplMatch) return r;
    if (comp === 'PL') enrichedPlCount++;

    const baseDetail = r.detail || matched?.detail || null;
    const events =
      (Array.isArray(matched?.events) && matched.events.length > 0 ? matched.events : null) ||
      (Array.isArray(baseDetail?.events) && baseDetail.events.length > 0 ? baseDetail.events : null) ||
      [];
    const stats = matched?.detail?.stats || baseDetail?.stats || null;

    return {
      ...r,
      ...(baseDetail ? { detail: baseDetail } : {}),
      ...(stats ? { stats } : {}),
      ...(events.length > 0 ? { events } : {}),
    };
  });
}

async function fetchEspnPlUcl({
  now = new Date(),
  activeLeagues = 'ALL',
  fetchImpl = fetch,
  timeoutMs = DEFAULT_ADAPTER_TIMEOUT_MS,
  maxSummariesPerComp,
  logger = console,
} = {}) {
  const activeCfg = resolveActiveLeagues(activeLeagues);
  const perCompCap = Number.isFinite(Number(maxSummariesPerComp))
    ? Number(maxSummariesPerComp)
    : activeCfg.isPlOnly
      ? 15
      : activeCfg.codes.length <= 4
        ? 7
        : 4;
  const leagues = BIG5_AND_UCL_LEAGUES.filter((lg) => activeCfg.set.has(lg.code)).map((lg) => ({
    slug: lg.espnSlug,
    comp: lg.code,
    name: lg.code === 'CL' ? 'UEFA Champions League' : lg.name,
  }));
  const matches = [];
  const halftimeMatches = [];
  const teamIds = {};
  const warnings = [];

  try {
    await Promise.all(
      leagues.map(async (lg) => {
        try {
          const sbRes = await fetchWithTimeout(
            `https://site.api.espn.com/apis/site/v2/sports/soccer/${lg.slug}/scoreboard`,
            { fetchImpl, timeoutMs, headers: { Accept: 'application/json' } }
          );
          if (!sbRes.ok) {
            warnings.push(`ESPN ${lg.comp} scoreboard HTTP ${sbRes.status}`);
            return;
          }
          const sbJson = await sbRes.json();
          const events = Array.isArray(sbJson?.events) ? sbJson.events : [];

          // Extract Halftime (PAUSED/HT) matches directly from the scoreboard payload ($0 extra API calls)
          for (const ev of events) {
            const stType = ev?.status?.type || {};
            const stName = String(stType.name || '').toUpperCase();
            const stShort = String(stType.shortDetail || '').toUpperCase();
            if (stName !== 'STATUS_HALFTIME' && stShort !== 'HT') continue;
            const compObj = Array.isArray(ev?.competitions) ? ev.competitions[0] : null;
            const competitors = Array.isArray(compObj?.competitors) ? compObj.competitors : [];
            const homeC = competitors.find((c) => c?.homeAway === 'home') || competitors[0];
            const awayC = competitors.find((c) => c?.homeAway === 'away') || competitors[1];
            if (!homeC || !awayC) continue;
            const homeName = cleanDisplayClubName(homeC?.team?.displayName || homeC?.team?.shortDisplayName || '');
            const awayName = cleanDisplayClubName(awayC?.team?.displayName || awayC?.team?.shortDisplayName || '');
            const homeScore = Number.parseInt(homeC?.score, 10);
            const awayScore = Number.parseInt(awayC?.score, 10);
            if (!homeName || !awayName || Number.isNaN(homeScore) || Number.isNaN(awayScore)) continue;
            const homeKey = normalizeClubKey(homeName);
            const awayKey = normalizeClubKey(awayName);
            const htEvents = extractEspnMatchEvents(
              { header: { competitions: [compObj] } },
              { homeId: homeC?.team?.id, homeKey, awayId: awayC?.team?.id, awayKey }
            );
            halftimeMatches.push({
              id: String(ev.id),
              comp: lg.comp,
              compName: lg.name,
              status: 'PAUSED',
              phase: 'HT',
              utcDate: String(ev.date || now.toISOString()),
              home: homeName,
              away: awayName,
              homeKey,
              awayKey,
              homeScore,
              awayScore,
              events: htEvents,
            });
          }

          const completed = events
            .filter((e) => String(e?.status?.type?.state || '').toLowerCase() === 'post')
            .sort((a, b) => new Date(b?.date || 0).getTime() - new Date(a?.date || 0).getTime())
            .slice(0, perCompCap);

          await Promise.all(
            completed.map(async (ev) => {
              const compObj = Array.isArray(ev?.competitions) ? ev.competitions[0] : null;
              const competitors = Array.isArray(compObj?.competitors) ? compObj.competitors : [];
              const homeC = competitors.find((c) => c?.homeAway === 'home') || competitors[0];
              const awayC = competitors.find((c) => c?.homeAway === 'away') || competitors[1];
              if (!homeC || !awayC) return;

              const homeName = cleanDisplayClubName(homeC?.team?.displayName || homeC?.team?.shortDisplayName || '');
              const awayName = cleanDisplayClubName(awayC?.team?.displayName || awayC?.team?.shortDisplayName || '');
              if (homeName && homeC?.team?.id) teamIds[normalizeClubKey(homeName)] = String(homeC.team.id);
              if (awayName && awayC?.team?.id) teamIds[normalizeClubKey(awayName)] = String(awayC.team.id);
              const homeScore = Number.parseInt(homeC?.score, 10);
              const awayScore = Number.parseInt(awayC?.score, 10);
              if (!homeName || !awayName || Number.isNaN(homeScore) || Number.isNaN(awayScore)) return;

              let homeStats = null;
              let awayStats = null;
              let lineups = null;
              let matchEvents = [];
              let starPlayer = null;
              const homeCrest = String(homeC?.team?.logo || '').trim();
              const awayCrest = String(awayC?.team?.logo || '').trim();
              const homeTla = String(homeC?.team?.abbreviation || '').trim();
              const awayTla = String(awayC?.team?.abbreviation || '').trim();
              try {
                const sumRes = await fetchWithTimeout(
                  `https://site.api.espn.com/apis/site/v2/sports/soccer/${lg.slug}/summary?event=${encodeURIComponent(ev.id)}`,
                  { fetchImpl, timeoutMs, headers: { Accept: 'application/json' } }
                );
                if (sumRes.ok) {
                  const sumJson = await sumRes.json();
                  const boxTeams = Array.isArray(sumJson?.boxscore?.teams) ? sumJson.boxscore.teams : [];
                  const homeKey = normalizeClubKey(homeName);
                  const awayKey = normalizeClubKey(awayName);
                  for (const bt of boxTeams) {
                    const btKey = normalizeClubKey(bt?.team?.displayName || bt?.team?.shortDisplayName || '');
                    const extracted = extractEspnTeamStats(bt?.statistics);
                    if (bt?.team?.id === homeC?.team?.id || btKey === homeKey) {
                      homeStats = extracted;
                    } else if (bt?.team?.id === awayC?.team?.id || btKey === awayKey) {
                      awayStats = extracted;
                    }
                  }
                  lineups = extractEspnRosterLineup(sumJson?.rosters, {
                    homeId: homeC?.team?.id,
                    homeKey,
                    awayId: awayC?.team?.id,
                    awayKey,
                  });
                  matchEvents = extractEspnMatchEvents(sumJson, {
                    homeId: homeC?.team?.id,
                    homeKey,
                    awayId: awayC?.team?.id,
                    awayKey,
                  });
                  starPlayer = extractEspnStarPlayer(sumJson, {
                    fixtureId: String(ev.id),
                    comp: lg.comp,
                    homeName,
                    awayName,
                    homeId: homeC?.team?.id,
                    homeKey,
                    awayId: awayC?.team?.id,
                    awayKey,
                    homeCrest,
                    awayCrest,
                    events: matchEvents,
                  });
                }
              } catch (sumErr) {
                warnings.push(`ESPN summary ${ev.id}: ${sumErr?.message || String(sumErr)}`);
              }

              const detail = buildEspnMatchDetail(homeStats, awayStats, lineups, matchEvents);
              matches.push({
                id: String(ev.id),
                comp: lg.comp,
                compName: lg.name,
                utcDate: String(ev.date || now.toISOString()),
                home: homeName,
                away: awayName,
                homeKey: normalizeClubKey(homeName),
                awayKey: normalizeClubKey(awayName),
                ...(homeCrest ? { homeCrest } : {}),
                ...(awayCrest ? { awayCrest } : {}),
                ...(homeTla ? { homeTla } : {}),
                ...(awayTla ? { awayTla } : {}),
                homeScore,
                awayScore,
                stats: homeStats && awayStats ? { home: homeStats, away: awayStats } : null,
                ...(matchEvents.length > 0 ? { events: matchEvents } : {}),
                ...(lineups ? { lineups } : {}),
                ...(detail ? { detail } : {}),
                ...(starPlayer ? { starPlayer } : {}),
              });
            })
          );
        } catch (err) {
          warnings.push(`ESPN ${lg.comp}: ${err?.name === 'AbortError' ? `timeout (${timeoutMs}ms)` : err?.message || String(err)}`);
        }
      })
    );

    matches.sort((a, b) => new Date(b.utcDate).getTime() - new Date(a.utcDate).getTime());
    return {
      ok: matches.length > 0 || halftimeMatches.length > 0,
      source: 'espn-soccer',
      records: matches.length,
      data: { matches, halftimeMatches, teamIds },
      warning: warnings.length > 0 ? warnings.join('; ') : null,
    };
  } catch (err) {
    const msg = err?.message || String(err);
    if (logger?.warn) logger.warn('ESPN PL/UCL adapter warning', { error: msg });
    return { ok: false, source: 'espn-soccer', records: 0, data: { matches: [] }, warning: msg };
  }
}

// ============================================================================
// 4. Adapter 4: ClubElo Open CSV API (`http://api.clubelo.com/YYYY-MM-DD`)
// ============================================================================
function parseClubEloCsv(csvText) {
  const lines = String(csvText || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2) return {};

  const ratingsByKey = {};
  for (let i = 1; i < lines.length; i++) {
    const parts = lines[i].split(',');
    if (parts.length < 5) continue;
    const rank = Number.parseInt(parts[0], 10);
    const club = String(parts[1] || '').trim();
    const country = String(parts[2] || '').trim();
    const elo = Number.parseFloat(parts[4]);
    const key = normalizeClubKey(club);
    if (!key || !Number.isFinite(elo)) continue;
    ratingsByKey[key] = {
      rank: Number.isFinite(rank) ? rank : null,
      club,
      country,
      elo: Math.round(elo),
    };
  }
  return ratingsByKey;
}

async function fetchClubEloRatings({
  now = new Date(),
  fetchImpl = fetch,
  timeoutMs = CLUBELO_TIMEOUT_MS,
  logger = console,
} = {}) {
  const dateStr = formatUtcDay(now);
  try {
    const res = await fetchWithTimeout(`http://api.clubelo.com/${dateStr}`, {
      fetchImpl,
      timeoutMs,
      headers: { Accept: 'text/csv, text/plain, */*' },
    });
    if (!res.ok) {
      return { ok: false, source: 'clubelo', records: 0, data: { date: dateStr, ratingsByKey: {} }, warning: `ClubElo HTTP ${res.status}` };
    }
    const csv = await res.text();
    const ratingsByKey = parseClubEloCsv(csv);
    const count = Object.keys(ratingsByKey).length;
    return {
      ok: count > 0,
      source: 'clubelo',
      records: count,
      data: { date: dateStr, ratingsByKey },
      warning: count === 0 ? 'ClubElo returned empty CSV' : null,
    };
  } catch (err) {
    const msg = err?.name === 'AbortError' ? `ClubElo timeout (${timeoutMs}ms)` : err?.cause?.message || err?.message || String(err);
    if (logger?.warn) logger.warn('ClubElo adapter warning', { error: msg });
    return { ok: false, source: 'clubelo', records: 0, data: { date: dateStr, ratingsByKey: {} }, warning: msg };
  }
}

// ============================================================================
// 5. Adapter 5: BigBallsData Football API (optional when BIGBALLSDATA_API_KEY set)
// ============================================================================
async function fetchBigBallsData({
  apiKey = '',
  fetchImpl = fetch,
  timeoutMs = DEFAULT_ADAPTER_TIMEOUT_MS,
  logger = console,
} = {}) {
  const token = String(apiKey || '').trim();
  if (!token) {
    return {
      ok: false,
      source: 'bigballsdata',
      skipped: true,
      records: 0,
      data: { eplMatches: [], uclMatches: [], eplXgLeaders: [] },
      warning: 'BIGBALLSDATA_API_KEY not set (optional)',
    };
  }

  const headers = { Authorization: `Bearer ${token}`, 'X-API-Key': token, Accept: 'application/json' };
  const warnings = [];
  let eplMatches = [];
  let uclMatches = [];
  let eplXgLeaders = [];

  const endpoints = [
    ['eplMatches', 'https://api.bigballsdata.com/v1/football/epl/matches'],
    ['uclMatches', 'https://api.bigballsdata.com/v1/football/ucl/matches'],
    ['eplXgLeaders', 'https://api.bigballsdata.com/v1/football/epl/xg-leaders'],
  ];

  try {
    await Promise.all(
      endpoints.map(async ([slot, url]) => {
        try {
          const res = await fetchWithTimeout(url, { fetchImpl, timeoutMs, headers });
          if (!res.ok) {
            warnings.push(`BigBallsData ${slot} HTTP ${res.status}`);
            return;
          }
          const json = await res.json();
          const arr = Array.isArray(json) ? json : Array.isArray(json?.data) ? json.data : Array.isArray(json?.matches) ? json.matches : [];
          if (slot === 'eplMatches') eplMatches = arr;
          else if (slot === 'uclMatches') uclMatches = arr;
          else eplXgLeaders = arr;
        } catch (err) {
          warnings.push(`BigBallsData ${slot}: ${err?.name === 'AbortError' ? `timeout (${timeoutMs}ms)` : err?.message || String(err)}`);
        }
      })
    );

    const records = eplMatches.length + uclMatches.length + eplXgLeaders.length;
    return {
      ok: records > 0,
      source: 'bigballsdata',
      records,
      data: { eplMatches, uclMatches, eplXgLeaders },
      warning: warnings.length > 0 ? warnings.join('; ') : null,
    };
  } catch (err) {
    const msg = err?.message || String(err);
    if (logger?.warn) logger.warn('BigBallsData adapter warning', { error: msg });
    return {
      ok: false,
      source: 'bigballsdata',
      records: 0,
      data: { eplMatches: [], uclMatches: [], eplXgLeaders: [] },
      warning: msg,
    };
  }
}

// ============================================================================
// 6. Adapter 6: UEFA Public Front-End API (`match.uefa.com/v5/matches`)
// ============================================================================
async function fetchUefaUclMatches({
  now = new Date(),
  fetchImpl = fetch,
  timeoutMs = DEFAULT_ADAPTER_TIMEOUT_MS,
  logger = console,
} = {}) {
  const { seasonEndYear } = getSeasonYears(now);
  try {
    const url = `https://match.uefa.com/v5/matches?competitionId=1&seasonYear=${seasonEndYear}&offset=0&limit=50&order=DESC`;
    const res = await fetchWithTimeout(url, {
      fetchImpl,
      timeoutMs,
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) {
      return {
        ok: false,
        source: 'uefa-v5',
        records: 0,
        data: { seasonYear: seasonEndYear, finishedMatches: [], upcomingMatches: [] },
        warning: `UEFA v5 HTTP ${res.status}`,
      };
    }
    const raw = await res.json();
    const list = Array.isArray(raw) ? raw : [];
    const finishedMatches = [];
    const upcomingMatches = [];

    for (const m of list) {
      const home = cleanDisplayClubName(m?.homeTeam?.internationalName || m?.homeTeam?.mediumName || '');
      const away = cleanDisplayClubName(m?.awayTeam?.internationalName || m?.awayTeam?.mediumName || '');
      if (!home || !away) continue;
      const status = String(m?.status || '').toUpperCase();
      const utcDate = String(m?.kickOffTime?.dateTime || m?.kickOffTime?.date || '');
      const totalScore = m?.score?.total || {};
      const homeScore = totalScore.home !== undefined && totalScore.home !== null ? Number(totalScore.home) : null;
      const awayScore = totalScore.away !== undefined && totalScore.away !== null ? Number(totalScore.away) : null;
      const item = {
        id: String(m?.id || ''),
        comp: 'CL',
        status,
        utcDate,
        matchday: Number(m?.matchday?.sequenceNumber) || null,
        home,
        away,
        homeKey: normalizeClubKey(home),
        awayKey: normalizeClubKey(away),
        homeScore: Number.isFinite(homeScore) ? homeScore : null,
        awayScore: Number.isFinite(awayScore) ? awayScore : null,
      };
      if (status === 'FINISHED' && item.homeScore !== null && item.awayScore !== null) {
        finishedMatches.push(item);
      } else if (status === 'UPCOMING' || status === 'SCHEDULED') {
        upcomingMatches.push(item);
      }
    }

    return {
      ok: list.length > 0,
      source: 'uefa-v5',
      records: finishedMatches.length + upcomingMatches.length,
      data: { seasonYear: seasonEndYear, finishedMatches, upcomingMatches },
      warning: null,
    };
  } catch (err) {
    const msg = err?.name === 'AbortError' ? `UEFA v5 timeout (${timeoutMs}ms)` : err?.message || String(err);
    if (logger?.warn) logger.warn('UEFA v5 adapter warning', { error: msg });
    return {
      ok: false,
      source: 'uefa-v5',
      records: 0,
      data: { seasonYear: seasonEndYear, finishedMatches: [], upcomingMatches: [] },
      warning: msg,
    };
  }
}

// ============================================================================
// 7. Adapter 7: Understat Public XHR JSON (`understat.com/getLeagueData/EPL/{seasonStartYear}`)
// ============================================================================
function parseUnderstatLeagueJson(json) {
  if (!json || typeof json !== 'object') return { teams: [], players: [] };

  const rawTeams = json.teams && typeof json.teams === 'object' ? Object.values(json.teams) : [];
  const teams = [];
  for (const t of rawTeams) {
    const title = cleanDisplayClubName(t?.title || '');
    const hist = Array.isArray(t?.history) ? t.history : [];
    if (!title || hist.length === 0) continue;
    let pts = 0;
    let goals = 0;
    let conceded = 0;
    let xG = 0;
    let xGA = 0;
    let xPTS = 0;
    for (const h of hist) {
      pts += Number(h?.pts) || 0;
      goals += Number(h?.scored) || 0;
      conceded += Number(h?.missed) || 0;
      xG += Number(h?.xG) || 0;
      xGA += Number(h?.xGA) || 0;
      xPTS += Number(h?.xpts) || 0;
    }
    teams.push({
      team: title,
      teamKey: normalizeClubKey(title),
      played: hist.length,
      points: pts,
      goals,
      conceded,
      goalDifference: goals - conceded,
      xG: Number(xG.toFixed(2)),
      xGA: Number(xGA.toFixed(2)),
      xPTS: Number(xPTS.toFixed(2)),
      ptsDiff: Number((pts - xPTS).toFixed(2)),
    });
  }

  // Assign actual rank and expected rank (xRank)
  const byActual = [...teams].sort((a, b) => b.points - a.points || b.goalDifference - a.goalDifference || b.goals - a.goals);
  byActual.forEach((t, idx) => {
    t.rank = idx + 1;
  });
  const byExpected = [...teams].sort((a, b) => b.xPTS - a.xPTS || (b.xG - b.xGA) - (a.xG - a.xGA));
  byExpected.forEach((t, idx) => {
    t.xRank = idx + 1;
  });

  const rawPlayers = Array.isArray(json.players) ? json.players : [];
  const players = rawPlayers
    .map((p) => ({
      name: String(p?.player_name || '').trim(),
      team: cleanDisplayClubName(p?.team_title || ''),
      teamKey: normalizeClubKey(p?.team_title || ''),
      goals: Number(p?.goals) || 0,
      assists: Number(p?.assists) || 0,
      xG: Number((Number.parseFloat(p?.xG) || 0).toFixed(2)),
      xA: Number((Number.parseFloat(p?.xA) || 0).toFixed(2)),
    }))
    .filter((p) => p.name);

  return { teams: byActual, players };
}

async function fetchUnderstatPlXg({
  now = new Date(),
  fetchImpl = fetch,
  timeoutMs = DEFAULT_ADAPTER_TIMEOUT_MS,
  logger = console,
} = {}) {
  const { seasonStartYear } = getSeasonYears(now);
  try {
    const url = `https://understat.com/getLeagueData/EPL/${seasonStartYear}`;
    const res = await fetchWithTimeout(url, {
      fetchImpl,
      timeoutMs,
      headers: {
        'X-Requested-With': 'XMLHttpRequest',
        Referer: `https://understat.com/league/EPL/${seasonStartYear}`,
        Accept: 'application/json, text/javascript, */*; q=0.01',
      },
    });
    if (!res.ok) {
      return {
        ok: false,
        source: 'understat',
        records: 0,
        data: { seasonStartYear, teams: [], players: [] },
        warning: `Understat HTTP ${res.status}`,
      };
    }
    const text = await res.text();
    const trimmed = text.trim();
    if (!trimmed.startsWith('{')) {
      return {
        ok: false,
        source: 'understat',
        records: 0,
        data: { seasonStartYear, teams: [], players: [] },
        warning: 'Understat returned HTML error/challenge page instead of JSON',
      };
    }
    const json = JSON.parse(trimmed);
    const parsed = parseUnderstatLeagueJson(json);
    const records = parsed.teams.length + parsed.players.length;
    return {
      ok: parsed.teams.length > 0,
      source: 'understat',
      records,
      data: { seasonStartYear, ...parsed },
      warning: parsed.teams.length === 0 ? 'Understat JSON had no team rows' : null,
    };
  } catch (err) {
    const msg = err?.name === 'AbortError' ? `Understat timeout (${timeoutMs}ms)` : err?.message || String(err);
    if (logger?.warn) logger.warn('Understat adapter warning', { error: msg });
    return {
      ok: false,
      source: 'understat',
      records: 0,
      data: { seasonStartYear, teams: [], players: [] },
      warning: msg,
    };
  }
}

// ============================================================================
// 8. Adapter 8: FotMob Optional Fallback (`leagues/47` PL & `leagues/42` UCL)
// ============================================================================
function parseFotMobTable(rows) {
  return (Array.isArray(rows) ? rows : [])
    .map((r) => {
      const scoreParts = String(r?.scoresStr || '').split('-').map((x) => Number.parseInt(x, 10));
      const goalsFor = Number.isFinite(scoreParts[0]) ? scoreParts[0] : 0;
      const goalsAgainst = Number.isFinite(scoreParts[1]) ? scoreParts[1] : 0;
      const name = cleanDisplayClubName(r?.shortName || r?.name || '');
      return {
        position: Number(r?.idx) || 0,
        team: name,
        teamKey: normalizeClubKey(name),
        playedGames: Number(r?.played) || 0,
        won: Number(r?.wins) || 0,
        draw: Number(r?.draws) || 0,
        lost: Number(r?.losses) || 0,
        points: Number(r?.pts) || 0,
        goalsFor,
        goalsAgainst,
        goalDifference: Number(r?.goalConDiff) || goalsFor - goalsAgainst,
      };
    })
    .filter((r) => r.position > 0 && r.team);
}

function parseFotMobXgTable(rows, totalTable = []) {
  const actualRankByKey = new Map(
    (Array.isArray(totalTable) ? totalTable : []).map((r) => [r.teamKey, r.position])
  );
  const mapped = (Array.isArray(rows) ? rows : [])
    .map((r) => {
      const scoreParts = String(r?.scoresStr || '').split('-').map((x) => Number.parseInt(x, 10));
      const goals = Number.isFinite(scoreParts[0]) ? scoreParts[0] : 0;
      const conceded = Number.isFinite(scoreParts[1]) ? scoreParts[1] : 0;
      const pts = Number(r?.pts) || 0;
      const xPTS = Number((Number(r?.xPoints) || 0).toFixed(2));
      const xG = Number((Number(r?.xg) || 0).toFixed(2));
      const xGA = Number((Number(r?.xgConceded) || 0).toFixed(2));
      const team = cleanDisplayClubName(r?.shortName || r?.teamName || r?.name || '');
      const teamKey = normalizeClubKey(team);
      return {
        team,
        teamKey,
        played: Number(r?.played) || 0,
        rank: actualRankByKey.get(teamKey) || 0,
        xRank: 0,
        points: pts,
        goals,
        conceded,
        goalDifference: goals - conceded,
        xG,
        xGA,
        xPTS,
        ptsDiff: Number((pts - xPTS).toFixed(2)),
      };
    })
    .filter((r) => r.team && r.played > 0 && r.xPTS > 0);
  if (mapped.length > 0) {
    if (mapped.some((m) => !m.rank)) {
      [...mapped]
        .sort((a, b) => b.points - a.points || b.goalDifference - a.goalDifference || b.goals - a.goals)
        .forEach((t, i) => {
          t.rank = i + 1;
        });
    }
    [...mapped]
      .sort((a, b) => b.xPTS - a.xPTS || (b.xG - b.xGA) - (a.xG - a.xGA))
      .forEach((t, i) => {
        t.xRank = i + 1;
      });
  }
  return mapped;
}

function parseFotMobNextData(html, comp, now = new Date()) {
  const m = String(html || '').match(/<script\s+id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
  if (!m) return null;
  const nd = JSON.parse(m[1]);
  const pp = nd?.props?.pageProps || {};
  const tblObj = pp?.table?.[0]?.data?.table || {};
  const total = parseFotMobTable(tblObj.all);
  const home = parseFotMobTable(tblObj.home);
  const away = parseFotMobTable(tblObj.away);
  const xgTable = parseFotMobXgTable(tblObj.xg, total);

  // Top scorers & assists from stats.players
  const statGroups = Array.isArray(pp?.stats?.players) ? pp.stats.players : [];
  const scorersGroup = statGroups.find((g) => /top\s*scorer/i.test(String(g?.header || '')));
  const assistsGroup = statGroups.find((g) => /^assists$/i.test(String(g?.header || '').trim()));
  const topScorers = (Array.isArray(scorersGroup?.topThree) ? scorersGroup.topThree : []).map((p) => ({
    player: String(p?.name || '').trim(),
    team: cleanDisplayClubName(p?.teamName || ''),
    teamKey: normalizeClubKey(p?.teamName || ''),
    goals: Number(p?.value) || 0,
    assists: 0,
    playedMatches: 0,
  })).filter((p) => p.player && p.goals > 0);
  const topAssists = (Array.isArray(assistsGroup?.topThree) ? assistsGroup.topThree : []).map((p) => ({
    player: String(p?.name || '').trim(),
    team: cleanDisplayClubName(p?.teamName || ''),
    teamKey: normalizeClubKey(p?.teamName || ''),
    assists: Number(p?.value) || 0,
  })).filter((p) => p.player && p.assists > 0);

  // Recent finished (past 4 days) + upcoming (next 7 days to cover full weekend round) fixtures
  const allMatches = Array.isArray(pp?.fixtures?.allMatches) ? pp.fixtures.allMatches : [];
  const nowMs = now.getTime();
  const minFinMs = nowMs - 4 * 86400000;
  const maxUpMs = nowMs + 7 * 86400000;
  const finishedMatches = [];
  const upcomingMatches = [];

  for (const fx of allMatches) {
    const utcDate = String(fx?.status?.utcTime || '');
    const ms = new Date(utcDate).getTime();
    if (Number.isNaN(ms)) continue;
    const homeName = cleanDisplayClubName(fx?.home?.shortName || fx?.home?.name || '');
    const awayName = cleanDisplayClubName(fx?.away?.shortName || fx?.away?.name || '');
    if (!homeName || !awayName) continue;
    const isFin = Boolean(fx?.status?.finished);
    const scoreStr = String(fx?.status?.scoreStr || '');
    const scMatch = scoreStr.match(/(\d+)\s*-\s*(\d+)/);
    const item = {
      id: String(fx?.id || ''),
      comp,
      utcDate,
      status: isFin ? 'FINISHED' : 'SCHEDULED',
      matchday: Number(fx?.round) || null,
      home: homeName,
      away: awayName,
      homeKey: normalizeClubKey(homeName),
      awayKey: normalizeClubKey(awayName),
      homeScore: scMatch ? Number.parseInt(scMatch[1], 10) : null,
      awayScore: scMatch ? Number.parseInt(scMatch[2], 10) : null,
    };
    if (isFin && ms >= minFinMs && ms <= nowMs + 86400000 && item.homeScore !== null) {
      finishedMatches.push(item);
    } else if (!isFin && ms >= nowMs - 3600000 && ms <= maxUpMs) {
      upcomingMatches.push(item);
    }
  }

  return { total, home, away, xgTable, topScorers, topAssists, finishedMatches, upcomingMatches };
}

async function fetchFotMobPlUcl({
  now = new Date(),
  fetchImpl = fetch,
  timeoutMs = DEFAULT_ADAPTER_TIMEOUT_MS,
  logger = console,
} = {}) {
  const targets = [
    { comp: 'PL', url: 'https://www.fotmob.com/leagues/47/overview/premier-league' },
    { comp: 'CL', url: 'https://www.fotmob.com/leagues/42/overview/champions-league' },
  ];
  const data = { PL: null, CL: null };
  const warnings = [];

  try {
    await Promise.all(
      targets.map(async (t) => {
        try {
          const res = await fetchWithTimeout(t.url, {
            fetchImpl,
            timeoutMs,
            headers: { Accept: 'text/html,application/xhtml+xml' },
          });
          if (!res.ok) {
            warnings.push(`FotMob ${t.comp} HTTP ${res.status}`);
            return;
          }
          const html = await res.text();
          const parsed = parseFotMobNextData(html, t.comp, now);
          if (!parsed || parsed.total.length === 0) {
            warnings.push(`FotMob ${t.comp}: __NEXT_DATA__ missing or bot-challenged`);
            return;
          }
          data[t.comp] = parsed;
        } catch (err) {
          warnings.push(`FotMob ${t.comp}: ${err?.name === 'AbortError' ? `timeout (${timeoutMs}ms)` : err?.message || String(err)}`);
        }
      })
    );

    const records =
      (data.PL ? data.PL.total.length + data.PL.finishedMatches.length + data.PL.upcomingMatches.length : 0) +
      (data.CL ? data.CL.total.length + data.CL.finishedMatches.length + data.CL.upcomingMatches.length : 0);

    return {
      ok: records > 0,
      source: 'fotmob',
      records,
      data,
      warning: warnings.length > 0 ? warnings.join('; ') : null,
    };
  } catch (err) {
    const msg = err?.message || String(err);
    if (logger?.warn) logger.warn('FotMob adapter warning', { error: msg });
    return { ok: false, source: 'fotmob', records: 0, data, warning: msg };
  }
}

// ============================================================================
// 9. Adapter 9: FPL Match Events (`https://fantasy.premierleague.com/api/fixtures/`)
// ============================================================================
function parseFplFixtureEvents(rawFixtures, { playerById = {}, teamById = {}, maxRecent = 15 } = {}) {
  const list = Array.isArray(rawFixtures) ? rawFixtures : [];
  const finished = list
    .filter((fx) => fx && fx.finished === true && typeof fx.team_h_score === 'number' && typeof fx.team_a_score === 'number')
    .sort((a, b) => String(b.kickoff_time || '').localeCompare(String(a.kickoff_time || '')))
    .slice(0, maxRecent);

  const mapStatEntries = (entries) =>
    (Array.isArray(entries) ? entries : [])
      .map((e) => {
        const pl = playerById[Number(e?.element)];
        const val = Number(e?.value) || 0;
        return pl && val > 0 ? { id: pl.id, name: pl.name, count: val } : null;
      })
      .filter(Boolean)
      .sort((a, b) => b.count - a.count);

  const out = [];
  for (const fx of finished) {
    const hTeam = teamById[Number(fx.team_h)];
    const aTeam = teamById[Number(fx.team_a)];
    if (!hTeam || !aTeam) continue;

    const statById = new Map();
    for (const s of Array.isArray(fx.stats) ? fx.stats : []) {
      if (s?.identifier) statById.set(String(s.identifier), s);
    }

    const extractPair = (id) => {
      const s = statById.get(id);
      return {
        home: mapStatEntries(s?.h),
        away: mapStatEntries(s?.a),
      };
    };

    const goals = extractPair('goals_scored');
    const assists = extractPair('assists');
    const yellowCards = extractPair('yellow_cards');
    const redCards = extractPair('red_cards');
    const saves = extractPair('saves');
    const bonus = extractPair('bonus');

    const allSaves = [
      ...saves.home.map((x) => ({ ...x, team: hTeam.name })),
      ...saves.away.map((x) => ({ ...x, team: aTeam.name })),
    ].sort((a, b) => b.count - a.count);

    const allReds = [
      ...redCards.home.map((x) => ({ ...x, team: hTeam.name })),
      ...redCards.away.map((x) => ({ ...x, team: aTeam.name })),
    ];

    const allBonus = [
      ...bonus.home.map((x) => ({ ...x, team: hTeam.name })),
      ...bonus.away.map((x) => ({ ...x, team: aTeam.name })),
    ].sort((a, b) => b.count - a.count);

    out.push({
      id: String(fx.id || ''),
      event: Number(fx.event) || null,
      comp: 'PL',
      utcDate: String(fx.kickoff_time || ''),
      home: hTeam.name,
      away: aTeam.name,
      homeKey: hTeam.key,
      awayKey: aTeam.key,
      homeScore: fx.team_h_score,
      awayScore: fx.team_a_score,
      goals,
      assists,
      yellowCards,
      redCards,
      topSaves: allSaves[0] || null,
      topRedCard: allReds[0] || null,
      topBonus: allBonus[0] || null,
    });
  }
  return out;
}

async function fetchFplFixtures({
  fplData = null,
  fetchImpl = fetch,
  timeoutMs = FPL_FIXTURES_TIMEOUT_MS,
  logger = console,
} = {}) {
  try {
    const res = await fetchWithTimeout('https://fantasy.premierleague.com/api/fixtures/', {
      fetchImpl,
      timeoutMs,
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) {
      return { ok: false, source: 'fpl-fixtures', records: 0, data: { matches: [] }, warning: `FPL fixtures HTTP ${res.status}` };
    }
    const raw = await res.json();
    const matches = parseFplFixtureEvents(raw, {
      playerById: fplData?.playerById || {},
      teamById: fplData?.teamById || {},
    });
    return {
      ok: matches.length > 0,
      source: 'fpl-fixtures',
      records: matches.length,
      data: { matches },
      warning: matches.length === 0 ? 'No mapped finished FPL fixtures' : null,
    };
  } catch (err) {
    const msg = err?.name === 'AbortError' ? `FPL fixtures timeout (${timeoutMs}ms)` : err?.message || String(err);
    if (logger?.warn) logger.warn('FPL fixtures adapter warning', { error: msg });
    return { ok: false, source: 'fpl-fixtures', records: 0, data: { matches: [] }, warning: msg };
  }
}

// ============================================================================
// 10. Adapter 10: ESPN Team Schedule Context (recent form for marquee PL & CL previews)
// ============================================================================
function parseEspnTeamScheduleForm(scheduleJson, teamId) {
  const events = Array.isArray(scheduleJson?.events) ? scheduleJson.events : [];
  const completed = events
    .filter((ev) => String(ev?.competitions?.[0]?.status?.type?.state || '').toLowerCase() === 'post')
    .sort((a, b) => new Date(b?.date || 0).getTime() - new Date(a?.date || 0).getTime())
    .slice(0, 5);

  let wins = 0;
  let draws = 0;
  let losses = 0;
  let homeWins = 0;
  let awayWins = 0;
  for (const ev of completed) {
    const comps = Array.isArray(ev?.competitions?.[0]?.competitors) ? ev.competitions[0].competitors : [];
    const me = comps.find((c) => String(c?.team?.id || '') === String(teamId));
    const opp = comps.find((c) => c !== me);
    if (!me || !opp) continue;
    const myScore = Number.parseInt(me?.score?.displayValue ?? me?.score, 10);
    const oppScore = Number.parseInt(opp?.score?.displayValue ?? opp?.score, 10);
    if (Number.isNaN(myScore) || Number.isNaN(oppScore)) continue;
    if (myScore > oppScore) {
      wins++;
      if (me.homeAway === 'home') homeWins++;
      else awayWins++;
    } else if (myScore < oppScore) {
      losses++;
    } else {
      draws++;
    }
  }
  return { played: wins + draws + losses, wins, draws, losses, homeWins, awayWins };
}

async function fetchEspnTeamSchedules({
  targets = [],
  fetchImpl = fetch,
  timeoutMs = ESPN_SCHEDULE_TIMEOUT_MS,
  logger = console,
} = {}) {
  const formByKey = {};
  const warnings = [];
  const unique = [];
  const seen = new Set();

  for (const t of Array.isArray(targets) ? targets : []) {
    if (!t || !t.comp || !t.teamKey || !t.espnId) continue;
    const k = `${t.comp}:${t.teamKey}`;
    if (seen.has(k)) continue;
    seen.add(k);
    unique.push({ ...t, cacheKey: k });
  }
  if (unique.length === 0) {
    return { ok: false, source: 'espn-schedules', skipped: true, records: 0, data: { formByKey }, warning: 'No marquee upcoming teams to query' };
  }

  try {
    await Promise.all(
      unique.slice(0, 6).map(async (t) => {
        const slug = t.comp === 'PL' ? 'eng.1' : 'uefa.champions';
        try {
          const res = await fetchWithTimeout(
            `https://site.api.espn.com/apis/site/v2/sports/soccer/${slug}/teams/${encodeURIComponent(t.espnId)}/schedule`,
            { fetchImpl, timeoutMs, headers: { Accept: 'application/json' } }
          );
          if (!res.ok) {
            warnings.push(`ESPN sched ${t.teamKey} HTTP ${res.status}`);
            return;
          }
          const json = await res.json();
          const parsed = parseEspnTeamScheduleForm(json, t.espnId);
          if (parsed.played > 0) {
            formByKey[t.cacheKey] = parsed;
          }
        } catch (err) {
          warnings.push(`ESPN sched ${t.teamKey}: ${err?.name === 'AbortError' ? `timeout (${timeoutMs}ms)` : err?.message || String(err)}`);
        }
      })
    );
    const count = Object.keys(formByKey).length;
    return {
      ok: count > 0,
      source: 'espn-schedules',
      records: count,
      data: { formByKey },
      warning: warnings.length > 0 ? warnings.join('; ') : null,
    };
  } catch (err) {
    const msg = err?.message || String(err);
    if (logger?.warn) logger.warn('ESPN schedules adapter warning', { error: msg });
    return { ok: false, source: 'espn-schedules', records: 0, data: { formByKey }, warning: msg };
  }
}

// ============================================================================
// 11. Adapter 11: Football Charts API (`https://api.football-charts.com/api/v1`)
//     Daily-cached (in-memory + Firestore `apps/sports/scoreboard/fc_cache`) so
//     we use <= 2 requests/day (works keyless 25/day or with FOOTBALL_CHARTS_API_KEY).
// ============================================================================
function parseFootballChartsProjection(projJson) {
  const proj = projJson?.projection;
  const teamsObj = proj?.teams;
  if (!teamsObj || typeof teamsObj !== 'object') return null;

  const teams = [];
  for (const [rawTeam, stats] of Object.entries(teamsObj)) {
    const team = cleanDisplayClubName(rawTeam);
    if (!team || !stats || typeof stats !== 'object') continue;
    const titlePct = Number(((Number(stats.title) || 0) * 100).toFixed(1));
    const top4Pct = Number(((Number(stats.top4) || 0) * 100).toFixed(1));
    const relPct = Number(((Number(stats.bottom3) || 0) * 100).toFixed(1));
    const meanPts = Number((Number(stats.mean_pts) || 0).toFixed(1));
    teams.push({
      team,
      teamKey: normalizeClubKey(team),
      titlePct,
      top4Pct,
      relPct,
      meanPts,
      ptsNow: Number(stats.pts_now) || 0,
      played: Number(stats.played) || 0,
    });
  }
  if (teams.length === 0) return null;

  const titleContenders = [...teams].sort((a, b) => b.titlePct - a.titlePct || b.meanPts - a.meanPts);
  const relegationRisk = [...teams].sort((a, b) => b.relPct - a.relPct || a.meanPts - b.meanPts);
  return {
    season: String(proj.season || ''),
    runDate: String(proj.run_date || ''),
    nSims: Number(proj.n_sims) || 10000,
    titleContenders,
    relegationRisk,
  };
}

function parseFootballChartsGoalTiming(gtJson) {
  const stats = gtJson?.stats;
  const rows = Array.isArray(gtJson?.data) ? gtJson.data : [];
  if (!stats || rows.length === 0) return null;
  const bins = Array.isArray(gtJson.time_bins) ? gtJson.time_bins : [];
  const totals = Array.isArray(stats.period_totals) ? stats.period_totals : [];
  const peakIdx = bins.indexOf(stats.most_active_period);
  const peakCount = peakIdx >= 0 && typeof totals[peakIdx] === 'number' ? totals[peakIdx] : Math.max(0, ...totals);

  const byLate = [...rows]
    .map((r) => ({
      team: cleanDisplayClubName(r?.team || ''),
      total: Number(r?.total) || 0,
      latePct: Number(r?.late_share_pct) || 0,
    }))
    .filter((r) => r.team && r.total >= 10)
    .sort((a, b) => b.latePct - a.latePct || b.total - a.total);

  return {
    totalGoals: Number(stats.total_goals) || 0,
    matches: Number(stats.match_count) || 0,
    lateGoals: Number(stats.late_goals) || 0,
    mostActivePeriod: String(stats.most_active_period || ''),
    peakCount,
    topLateTeam: byLate[0] || null,
  };
}

async function fetchFootballChartsPl({
  apiKey = '',
  db = null,
  now = new Date(),
  fetchImpl = fetch,
  timeoutMs = FOOTBALL_CHARTS_TIMEOUT_MS,
  bypassCache = false,
  logger = console,
} = {}) {
  const dayKey = formatUtcDay(now);

  if (!bypassCache && FOOTBALL_CHARTS_DAILY_CACHE.has(dayKey)) {
    const cached = FOOTBALL_CHARTS_DAILY_CACHE.get(dayKey);
    return {
      ok: Boolean(cached?.projection),
      source: 'football-charts',
      cached: true,
      records: (cached?.projection?.titleContenders?.length || 0) + (cached?.goalTiming ? 1 : 0),
      data: cached,
      warning: null,
    };
  }

  // Check Firestore daily cache (`apps/sports/scoreboard/fc_cache`) to guarantee <= 2 req/day across Actions runs
  if (!bypassCache && db) {
    try {
      const snap = await db.collection('apps').doc('sports').collection('scoreboard').doc('fc_cache').get();
      if (snap?.exists) {
        const doc = snap.data() || {};
        if (doc.dayKey === dayKey && doc.projection?.titleContenders?.length > 0) {
          const cachedData = { projection: doc.projection, goalTiming: doc.goalTiming || null };
          FOOTBALL_CHARTS_DAILY_CACHE.set(dayKey, cachedData);
          return {
            ok: true,
            source: 'football-charts',
            cached: true,
            records: cachedData.projection.titleContenders.length + (cachedData.goalTiming ? 1 : 0),
            data: cachedData,
            warning: null,
          };
        }
      }
    } catch (_) {}
  }

  const token = String(apiKey || '').trim();
  const headers = { Accept: 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
  const warnings = [];
  let projection = null;
  let goalTiming = null;

  try {
    const [projRes, gtRes] = await Promise.all([
      fetchWithTimeout('https://api.football-charts.com/api/v1/leagues/premier/projection/', { fetchImpl, timeoutMs, headers })
        .catch((err) => ({ ok: false, error: err?.name === 'AbortError' ? `timeout (${timeoutMs}ms)` : err?.message || String(err) })),
      fetchWithTimeout('https://api.football-charts.com/api/v1/leagues/premier/goal-timing/', { fetchImpl, timeoutMs, headers })
        .catch((err) => ({ ok: false, error: err?.name === 'AbortError' ? `timeout (${timeoutMs}ms)` : err?.message || String(err) })),
    ]);

    if (projRes?.ok) {
      projection = parseFootballChartsProjection(await projRes.json());
    } else {
      warnings.push(`projection: ${projRes?.error || `HTTP ${projRes?.status}`}`);
    }

    if (gtRes?.ok) {
      goalTiming = parseFootballChartsGoalTiming(await gtRes.json());
    } else {
      warnings.push(`goal-timing: ${gtRes?.error || `HTTP ${gtRes?.status}`}`);
    }

    const data = { projection, goalTiming };
    const records = (projection?.titleContenders?.length || 0) + (goalTiming ? 1 : 0);
    if (records > 0) {
      FOOTBALL_CHARTS_DAILY_CACHE.set(dayKey, data);
      if (db) {
        try {
          await db.collection('apps').doc('sports').collection('scoreboard').doc('fc_cache').set({
            dayKey,
            updatedAt: now.toISOString(),
            projection,
            goalTiming,
          });
        } catch (_) {}
      }
    }

    return {
      ok: records > 0,
      source: 'football-charts',
      records,
      data,
      warning: warnings.length > 0 ? warnings.join('; ') : null,
    };
  } catch (err) {
    const msg = err?.message || String(err);
    if (logger?.warn) logger.warn('Football Charts adapter warning', { error: msg });
    return { ok: false, source: 'football-charts', records: 0, data: { projection: null, goalTiming: null }, warning: msg };
  }
}

// ============================================================================
// 12. Adapter 12: Highlightly Football API (optional when HIGHLIGHTLY_API_KEY set)
//     Fault-isolated for marquee PL/CL lineups, match events/VAR, and transfers/injuries.
// ============================================================================
async function fetchHighlightlyPlUcl({
  apiKey = '',
  now = new Date(),
  fetchImpl = fetch,
  timeoutMs = HIGHLIGHTLY_TIMEOUT_MS,
  logger = console,
} = {}) {
  const token = String(apiKey || '').trim();
  if (!token) {
    return {
      ok: false,
      source: 'highlightly',
      skipped: true,
      records: 0,
      data: { matches: [], events: [] },
      warning: 'HIGHLIGHTLY_API_KEY not set (optional)',
    };
  }

  const dateStr = formatUtcDay(now);
  const headers = {
    Accept: 'application/json',
    'x-rapidapi-key': token,
    Authorization: `Bearer ${token}`,
  };
  const warnings = [];
  const matches = [];

  try {
    // 2 calls max per sync (PL + CL on current date) to stay comfortably within 100 req/day free tier
    await Promise.all(
      [
        { comp: 'PL', leagueName: 'Premier League' },
        { comp: 'CL', leagueName: 'UEFA Champions League' },
      ].map(async (lg) => {
        try {
          const url = `https://sports.highlightly.net/football/matches?leagueName=${encodeURIComponent(lg.leagueName)}&date=${dateStr}&limit=10`;
          const res = await fetchWithTimeout(url, { fetchImpl, timeoutMs, headers });
          if (!res.ok) {
            warnings.push(`Highlightly ${lg.comp} HTTP ${res.status}`);
            return;
          }
          const json = await res.json();
          const arr = Array.isArray(json?.data) ? json.data : Array.isArray(json) ? json : [];
          for (const m of arr) {
            matches.push({ comp: lg.comp, raw: m });
          }
        } catch (err) {
          warnings.push(`Highlightly ${lg.comp}: ${err?.name === 'AbortError' ? `timeout (${timeoutMs}ms)` : err?.message || String(err)}`);
        }
      })
    );
    return {
      ok: matches.length > 0,
      source: 'highlightly',
      records: matches.length,
      data: { matches, events: [] },
      warning: warnings.length > 0 ? warnings.join('; ') : null,
    };
  } catch (err) {
    const msg = err?.message || String(err);
    if (logger?.warn) logger.warn('Highlightly adapter warning', { error: msg });
    return { ok: false, source: 'highlightly', records: 0, data: { matches: [], events: [] }, warning: msg };
  }
}

/**
 * Parallel orchestrator for all PL + UCL data adapters (strictly fault-isolated).
 */
async function fetchAllPlUclSources({
  env = process.env,
  db = null,
  now = new Date(),
  activeLeagues,
  prefetchedMatches = null,
  enableUnderstat = false,
  fetchImpl = fetch,
  sleepImpl = defaultSleep,
  timeoutMs = DEFAULT_ADAPTER_TIMEOUT_MS,
  clubEloTimeoutMs = CLUBELO_TIMEOUT_MS,
  logger = console,
} = {}) {
  const activeCfg = resolveActiveLeagues(activeLeagues !== undefined ? activeLeagues : env);
  const understatPromise = enableUnderstat
    ? fetchUnderstatPlXg({ now, fetchImpl, timeoutMs, logger })
    : Promise.resolve({
        ok: false,
        source: 'understat',
        skipped: true,
        records: 0,
        data: { seasonStartYear: getSeasonYears(now).seasonStartYear, teams: [], players: [] },
        warning: 'Disabled by default (FotMob table.xg active)',
      });

  // Fetch FPL fixtures in parallel with bootstrap-static, then map player IDs once both resolve
  const rawFplFixturesPromise = fetchWithTimeout('https://fantasy.premierleague.com/api/fixtures/', {
    fetchImpl,
    timeoutMs: Math.min(timeoutMs, FPL_FIXTURES_TIMEOUT_MS),
    headers: { Accept: 'application/json' },
  })
    .then(async (res) => (res.ok ? { ok: true, raw: await res.json(), status: res.status } : { ok: false, status: res.status }))
    .catch((err) => ({ ok: false, error: err?.name === 'AbortError' ? `FPL fixtures timeout (${Math.min(timeoutMs, FPL_FIXTURES_TIMEOUT_MS)}ms)` : err?.message || String(err) }));

  const uefaPromise = activeCfg.set.has('CL')
    ? fetchUefaUclMatches({ now, fetchImpl, timeoutMs, logger })
    : Promise.resolve({
        ok: false,
        source: 'uefa-ucl',
        skipped: true,
        records: 0,
        data: { finishedMatches: [], upcomingMatches: [] },
        warning: `Skipped (ACTIVE_LEAGUES=${activeCfg.raw})`,
      });

  const [footballData, fpl, espn, clubElo, bigBalls, uefa, understat, fotMob, rawFplFx, footballCharts, highlightly] = await Promise.all([
    fetchFootballDataPlUcl({
      apiKey: env.FOOTBALL_DATA_API_KEY,
      competitions: activeCfg.codes,
      now,
      prefetchedMatches,
      fetchImpl,
      sleepImpl,
      timeoutMs,
      logger,
    }),
    fetchFplPlData({ now, fetchImpl, timeoutMs, logger }),
    fetchEspnPlUcl({ now, activeLeagues: activeCfg.codes, fetchImpl, timeoutMs, logger }),
    fetchClubEloRatings({ now, fetchImpl, timeoutMs: clubEloTimeoutMs, logger }),
    fetchBigBallsData({ apiKey: env.BIGBALLSDATA_API_KEY, fetchImpl, timeoutMs, logger }),
    uefaPromise,
    understatPromise,
    fetchFotMobPlUcl({ now, fetchImpl, timeoutMs, logger }),
    rawFplFixturesPromise,
    fetchFootballChartsPl({ apiKey: env.FOOTBALL_CHARTS_API_KEY, db, now, fetchImpl, timeoutMs: Math.min(timeoutMs, FOOTBALL_CHARTS_TIMEOUT_MS), logger }),
    fetchHighlightlyPlUcl({ apiKey: env.HIGHLIGHTLY_API_KEY, now, fetchImpl, timeoutMs: Math.min(timeoutMs, HIGHLIGHTLY_TIMEOUT_MS), logger }),
  ]);

  let fplFixtures;
  if (rawFplFx?.ok && fpl?.data) {
    const mapped = parseFplFixtureEvents(rawFplFx.raw, {
      playerById: fpl.data.playerById || {},
      teamById: fpl.data.teamById || {},
    });
    fplFixtures = {
      ok: mapped.length > 0,
      source: 'fpl-fixtures',
      records: mapped.length,
      data: { matches: mapped },
      warning: mapped.length === 0 ? 'No mapped finished FPL fixtures' : null,
    };
  } else {
    fplFixtures = {
      ok: false,
      source: 'fpl-fixtures',
      records: 0,
      data: { matches: [] },
      warning: rawFplFx?.error || (rawFplFx?.status ? `FPL fixtures HTTP ${rawFplFx.status}` : 'FPL bootstrap unavailable for fixture mapping'),
    };
  }

  // Enrich top upcoming PL & CL marquee teams with ESPN schedule form (fault-isolated, capped at 6 teams)
  const baseSources = { footballData, fpl, fplFixtures, espn, clubElo, bigBalls, uefa, understat, fotMob, footballCharts, highlightly };
  const mergedTeamIds = { ...ESPN_KNOWN_TEAM_IDS, ...(espn?.data?.teamIds || {}) };
  const scheduleTargets = [];
  for (const comp of ['PL', 'CL']) {
    const st = getMergedStandings(baseSources, comp);
    const up = getMergedUpcomingMatches(baseSources, comp);
    const rankByKey = new Map((st?.total || []).map((r) => [r.teamKey, r.position]));
    const marquee = up
      .filter((fx) => {
        const hr = rankByKey.get(fx.homeKey) || 99;
        const ar = rankByKey.get(fx.awayKey) || 99;
        return comp === 'PL' ? hr <= 8 && ar <= 8 : hr <= 16 && ar <= 16;
      })
      .slice(0, 2);
    for (const fx of marquee) {
      if (mergedTeamIds[fx.homeKey]) scheduleTargets.push({ comp, teamKey: fx.homeKey, espnId: mergedTeamIds[fx.homeKey] });
      if (mergedTeamIds[fx.awayKey]) scheduleTargets.push({ comp, teamKey: fx.awayKey, espnId: mergedTeamIds[fx.awayKey] });
    }
  }
  const espnSchedules = await fetchEspnTeamSchedules({
    targets: scheduleTargets,
    fetchImpl,
    timeoutMs: Math.min(timeoutMs, ESPN_SCHEDULE_TIMEOUT_MS),
    logger,
  });

  const sources = { ...baseSources, espnSchedules };
  const sourceStatus = Object.values(sources).map((s) => ({
    source: s.source,
    ok: Boolean(s.ok),
    skipped: Boolean(s.skipped),
    records: Number(s.records) || 0,
    warning: s.warning || null,
  }));

  return { sources, sourceStatus, fetchedAt: now.toISOString() };
}

// ============================================================================
// NUMBERS-ONLY FORMULA STORY WRITER (8 Formulas, Capped 6-8 Stories, LLM-Safe)
// ============================================================================
function makeFormulaStory({
  formula,
  tag,
  src,
  coreParts,
  lead,
  lines,
  publishedAt,
  matchStats = null,
  nlg = null,
  priority = 50,
}) {
  const cleanLead = String(lead || '').replace(/[.:\s]+$/, '').trim();
  const cleanLines = (Array.isArray(lines) ? lines : [])
    .map((l) => String(l || '').replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .slice(0, 3);
  if (!cleanLead || cleanLines.length === 0) return null;

  const enBody = `${cleanLead}: ${cleanLines.join(' ')}`;
  const safeCheck = validateLlmSafeEnglish(enBody);
  if (!safeCheck.ok) {
    return null;
  }

  const articleId = buildFormulaChangeHashId(formula, coreParts);
  const tiRendered = nlg ? renderDeterministicTigrigna(nlg, articleId) : null;
  const pubDate = publishedAt instanceof Date && !Number.isNaN(publishedAt.getTime()) ? publishedAt : new Date();
  return {
    articleId,
    type: 'MATCH',
    sourceType: 'leon-data',
    strictFormula: true,
    formula,
    tag,
    src,
    url: '',
    publishedAt: pubDate,
    enTitle: cleanLead,
    inlineLead: cleanLead,
    summaryLines: cleanLines,
    enBody,
    enSummary: enBody,
    ...(tiRendered
      ? {
          tiBody: tiRendered,
          tiSummary: tiRendered,
          nlgMode: 'deterministic_template',
        }
      : { nlgMode: 'llm_shielded' }),
    ...(matchStats ? { matchStats } : {}),
    _priority: priority,
  };
}

function getMergedStandings(sources, comp) {
  const fd = sources?.footballData?.data?.standings?.[comp];
  if (fd && Array.isArray(fd.total) && fd.total.length >= 2) {
    return {
      total: fd.total,
      home: Array.isArray(fd.home) ? fd.home : [],
      away: Array.isArray(fd.away) ? fd.away : [],
      provider: 'football-data.org',
    };
  }
  const fm = sources?.fotMob?.data?.[comp];
  if (fm && Array.isArray(fm.total) && fm.total.length >= 2) {
    return {
      total: fm.total,
      home: Array.isArray(fm.home) ? fm.home : [],
      away: Array.isArray(fm.away) ? fm.away : [],
      provider: 'fotmob',
    };
  }
  return null;
}

function getMergedFinishedMatches(sources) {
  const out = [];
  const seen = new Set();
  const push = (m) => {
    if (!m || !m.home || !m.away || m.homeScore === null || m.awayScore === null) return;
    const day = String(m.utcDate || '').slice(0, 10);
    const key = `${m.comp}|${day}|${m.homeKey || normalizeClubKey(m.home)}|${m.awayKey || normalizeClubKey(m.away)}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({
      ...m,
      homeKey: m.homeKey || normalizeClubKey(m.home),
      awayKey: m.awayKey || normalizeClubKey(m.away),
    });
  };
  for (const m of sources?.footballData?.data?.finishedMatches || []) push(m);
  for (const m of sources?.espn?.data?.matches || []) push(m);
  for (const m of sources?.uefa?.data?.finishedMatches || []) push(m);
  for (const m of sources?.fotMob?.data?.PL?.finishedMatches || []) push(m);
  for (const m of sources?.fotMob?.data?.CL?.finishedMatches || []) push(m);
  out.sort((a, b) => new Date(b.utcDate || 0).getTime() - new Date(a.utcDate || 0).getTime());
  return out;
}

function getMergedUpcomingMatches(sources, comp) {
  const out = [];
  const seen = new Set();
  const push = (m) => {
    if (!m || m.comp !== comp || !m.home || !m.away) return;
    const day = String(m.utcDate || '').slice(0, 10);
    const key = `${m.comp}|${day}|${m.homeKey || normalizeClubKey(m.home)}|${m.awayKey || normalizeClubKey(m.away)}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({
      ...m,
      homeKey: m.homeKey || normalizeClubKey(m.home),
      awayKey: m.awayKey || normalizeClubKey(m.away),
    });
  };
  for (const m of sources?.footballData?.data?.upcomingMatches || []) push(m);
  for (const m of sources?.fotMob?.data?.[comp]?.upcomingMatches || []) push(m);
  if (comp === 'CL') {
    for (const m of sources?.uefa?.data?.upcomingMatches || []) push(m);
  }
  out.sort((a, b) => new Date(a.utcDate || 0).getTime() - new Date(b.utcDate || 0).getTime());
  return out;
}

// Formula 1: ESPN_BOX_SCORE ([MATCH·PL] / [MATCH·UCL] / [MATCH·LIGA] / [MATCH·SERA] / [MATCH·BL1] / [MATCH·L1])
function buildEspnBoxScoreStories(sources, now = new Date()) {
  const espnMatches = (sources?.espn?.data?.matches || []).filter(
    (m) =>
      m.stats &&
      m.stats.home &&
      m.stats.away &&
      m.stats.home.possessionPct !== null &&
      m.stats.away.possessionPct !== null &&
      m.stats.home.totalShots !== null &&
      m.stats.away.totalShots !== null &&
      m.stats.home.shotsOnTarget !== null &&
      m.stats.away.shotsOnTarget !== null
  );
  if (espnMatches.length === 0) return [];

  const stories = [];
  for (const lg of BIG5_AND_UCL_LEAGUES) {
    const comp = lg.code;
    const perCompLimit = comp === 'PL' || comp === 'CL' ? 2 : 1;
    const compMatches = espnMatches
      .filter((m) => m.comp === comp)
      .sort((a, b) => {
        const scoreA = Math.abs(a.homeScore - a.awayScore) * 2 + (a.homeScore + a.awayScore);
        const scoreB = Math.abs(b.homeScore - b.awayScore) * 2 + (b.homeScore + b.awayScore);
        return scoreB - scoreA || new Date(b.utcDate).getTime() - new Date(a.utcDate).getTime();
      })
      .slice(0, perCompLimit);

    compMatches.forEach((best, idx) => {
      const compLabel = lg.name;
      const tag = `MATCH·${lg.tag}`;
      const dateStr = formatHumanDate(best.utcDate);
      const hs = best.stats.home;
      const as = best.stats.away;
      const hPoss = Math.round(hs.possessionPct);
      const aPoss = Math.abs(hs.possessionPct + as.possessionPct - 100) <= 1.5 ? 100 - hPoss : Math.round(as.possessionPct);

      let lead;
      let s1;
      if (best.homeScore > best.awayScore) {
        lead = `${best.home} beat ${best.away} ${best.homeScore}-${best.awayScore} in ${compLabel}`;
        s1 = `${best.home} beat ${best.away} ${best.homeScore}-${best.awayScore}${dateStr ? ` on ${dateStr}` : ''}.`;
      } else if (best.awayScore > best.homeScore) {
        lead = `${best.away} beat ${best.home} ${best.awayScore}-${best.homeScore} in ${compLabel}`;
        s1 = `${best.away} beat ${best.home} ${best.awayScore}-${best.homeScore}${dateStr ? ` on ${dateStr}` : ''}.`;
      } else {
        lead = `${best.home} and ${best.away} drew ${best.homeScore}-${best.awayScore} in ${compLabel}`;
        s1 = `${best.home} and ${best.away} drew ${best.homeScore}-${best.awayScore}${dateStr ? ` on ${dateStr}` : ''}.`;
      }
      const s2 = `${best.home} had ${hPoss}% possession and ${hs.totalShots} shots with ${hs.shotsOnTarget} on target.`;
      const s3 = `${best.away} had ${aPoss}% possession and ${as.totalShots} shots with ${as.shotsOnTarget} on target.`;

      const basePrio = comp === 'CL' ? 96 : comp === 'PL' ? 95 : 91;
      const story = makeFormulaStory({
        formula: 'ESPN_BOX_SCORE',
        tag,
        src: `${compLabel} Match Data`,
        coreParts: [comp, best.homeKey, best.awayKey, best.homeScore, best.awayScore, hPoss, hs.totalShots, hs.shotsOnTarget, as.totalShots, as.shotsOnTarget],
        lead,
        lines: [s1, s2, s3],
        publishedAt: new Date(best.utcDate || now),
        matchStats: {
          h: best.home,
          a: best.away,
          hp: hPoss,
          ap: aPoss,
          hs: hs.totalShots,
          as: as.totalShots,
          hot: hs.shotsOnTarget,
          aot: as.shotsOnTarget,
        },
        nlg: {
          template: 'ESPN_BOX_SCORE',
          vars: {
            comp,
            home: best.home,
            away: best.away,
            homeScore: best.homeScore,
            awayScore: best.awayScore,
            dateStr,
            hPoss,
            aPoss,
            hShots: hs.totalShots,
            aShots: as.totalShots,
            hOn: hs.shotsOnTarget,
            aOn: as.shotsOnTarget,
          },
        },
        priority: basePrio - idx * 4,
      });
      if (story) stories.push(story);
    });
  }
  return stories;
}

// Formula 1b: FPL_MATCH_SCORERS ([MATCH·PL]) — Finished PL match scorers, saves & cards (3 atomic sentences)
function buildFplMatchScorersStories(sources, now = new Date()) {
  const matches = sources?.fplFixtures?.data?.matches || [];
  if (matches.length === 0) return [];

  const formatScorerSentence = (teamName, scorersArr) => {
    if (!Array.isArray(scorersArr) || scorersArr.length === 0) return '';
    const top = scorersArr.slice(0, 2);
    if (top.length === 1) {
      const p = top[0];
      return p.count > 1
        ? `${p.name} scored ${p.count} goals for ${teamName}.`
        : `${p.name} scored for ${teamName}.`;
    }
    return `${top[0].name} and ${top[1].name} scored for ${teamName}.`;
  };

  const ranked = [...matches]
    .filter((m) => (m.goals?.home?.length || 0) + (m.goals?.away?.length || 0) > 0 || m.topSaves)
    .sort((a, b) => {
      const dateCmp = String(b.utcDate || '').slice(0, 10).localeCompare(String(a.utcDate || '').slice(0, 10));
      if (dateCmp !== 0) return dateCmp;
      return (b.homeScore + b.awayScore) - (a.homeScore + a.awayScore);
    })
    .slice(0, 3);

  const stories = [];
  ranked.forEach((m, idx) => {
    const dateStr = formatHumanDate(m.utcDate);
    let lead;
    let s1;
    if (m.homeScore > m.awayScore) {
      lead = `${m.home} beat ${m.away} ${m.homeScore}-${m.awayScore} in the Premier League`;
      s1 = `${m.home} beat ${m.away} ${m.homeScore}-${m.awayScore}${dateStr ? ` on ${dateStr}` : ''}.`;
    } else if (m.awayScore > m.homeScore) {
      lead = `${m.away} beat ${m.home} ${m.awayScore}-${m.homeScore} in the Premier League`;
      s1 = `${m.away} beat ${m.home} ${m.awayScore}-${m.homeScore}${dateStr ? ` on ${dateStr}` : ''}.`;
    } else {
      lead = `${m.home} and ${m.away} drew ${m.homeScore}-${m.awayScore} in the Premier League`;
      s1 = `${m.home} and ${m.away} drew ${m.homeScore}-${m.awayScore}${dateStr ? ` on ${dateStr}` : ''}.`;
    }

    // Sentence 2: primary goalscorers (winner first, or home side on draw)
    let s2 = '';
    let primaryScorers = [];
    let primaryScorerTeam = '';
    if (m.awayScore > m.homeScore && m.goals.away.length > 0) {
      s2 = formatScorerSentence(m.away, m.goals.away);
      primaryScorers = m.goals.away;
      primaryScorerTeam = m.away;
    } else if (m.goals.home.length > 0) {
      s2 = formatScorerSentence(m.home, m.goals.home);
      primaryScorers = m.goals.home;
      primaryScorerTeam = m.home;
    } else if (m.goals.away.length > 0) {
      s2 = formatScorerSentence(m.away, m.goals.away);
      primaryScorers = m.goals.away;
      primaryScorerTeam = m.away;
    } else {
      s2 = 'Neither side scored a goal in the match.';
    }

    // Sentence 3: opposing scorer, red card, key goalkeeper saves, or yellow cards
    let s3 = '';
    let extraKind = '';
    let extraPlayer = '';
    let extraTeam = '';
    let extraCount = 0;
    let extraScorers = [];
    const otherTeamScorers = m.awayScore > m.homeScore ? m.goals.home : m.goals.away;
    const otherTeamName = m.awayScore > m.homeScore ? m.home : m.away;
    if (m.topRedCard) {
      s3 = `${m.topRedCard.name} received a red card for ${m.topRedCard.team}.`;
      extraKind = 'red';
      extraPlayer = m.topRedCard.name;
      extraTeam = m.topRedCard.team;
    } else if (otherTeamScorers.length > 0 && m.homeScore > 0 && m.awayScore > 0) {
      s3 = formatScorerSentence(otherTeamName, otherTeamScorers);
      extraKind = 'other_scorers';
      extraTeam = otherTeamName;
      extraScorers = otherTeamScorers;
    } else if (m.topSaves && m.topSaves.count >= 2) {
      s3 = `${m.topSaves.name} made ${m.topSaves.count} saves for ${m.topSaves.team}.`;
      extraKind = 'saves';
      extraPlayer = m.topSaves.name;
      extraTeam = m.topSaves.team;
      extraCount = m.topSaves.count;
    } else {
      const totalYellows =
        (m.yellowCards?.home || []).reduce((acc, x) => acc + x.count, 0) +
        (m.yellowCards?.away || []).reduce((acc, x) => acc + x.count, 0);
      if (totalYellows > 0) {
        s3 = `The match featured ${totalYellows} yellow ${totalYellows === 1 ? 'card' : 'cards'} in total.`;
        extraKind = 'yellows';
        extraCount = totalYellows;
      } else if (m.topBonus) {
        s3 = `${m.topBonus.name} of ${m.topBonus.team} earned ${m.topBonus.count} bonus points.`;
        extraKind = 'bonus';
        extraPlayer = m.topBonus.name;
        extraTeam = m.topBonus.team;
        extraCount = m.topBonus.count;
      }
    }

    const lines = [s1, s2, s3].filter(Boolean);
    const story = makeFormulaStory({
      formula: 'FPL_MATCH_SCORERS',
      tag: 'MATCH·PL',
      src: 'Premier League Match Events',
      coreParts: [
        m.homeKey,
        m.awayKey,
        m.homeScore,
        m.awayScore,
        m.goals.home.map((g) => `${g.name}:${g.count}`).join(','),
        m.goals.away.map((g) => `${g.name}:${g.count}`).join(','),
        m.topSaves?.name || '',
        m.topSaves?.count || 0,
      ],
      lead,
      lines,
      publishedAt: new Date(m.utcDate || now),
      nlg: {
        template: 'FPL_MATCH_SCORERS',
        vars: {
          home: m.home,
          away: m.away,
          homeScore: m.homeScore,
          awayScore: m.awayScore,
          dateStr,
          primaryScorers,
          primaryScorerTeam,
          extraKind,
          extraPlayer,
          extraTeam,
          extraCount,
          extraScorers,
        },
      },
      priority: 94 - idx * 3,
    });
    if (story) stories.push(story);
  });
  return stories;
}

// Formula 2: CLUBELO_UPSET ([UPSET·PL] / [UPSET·UCL] / [UPSET·LIGA] / [UPSET·SERA] / [UPSET·BL1] / [UPSET·L1])
function buildClubEloUpsetStories(sources, now = new Date()) {
  const ratings = sources?.clubElo?.data?.ratingsByKey || {};
  if (Object.keys(ratings).length === 0) return [];

  const finished = getMergedFinishedMatches(sources);
  const upsets = [];

  for (const m of finished) {
    const meta = COMP_META_BY_CODE[m.comp];
    if (!meta) continue;
    if (m.homeScore === m.awayScore) continue;
    const homeWon = m.homeScore > m.awayScore;
    const winner = homeWon ? m.home : m.away;
    const loser = homeWon ? m.away : m.home;
    const winnerKey = homeWon ? m.homeKey : m.awayKey;
    const loserKey = homeWon ? m.awayKey : m.homeKey;
    const wScore = homeWon ? m.homeScore : m.awayScore;
    const lScore = homeWon ? m.awayScore : m.homeScore;

    const wElo = ratings[winnerKey];
    const lElo = ratings[loserKey];
    if (!wElo || !lElo) continue;
    const gap = lElo.elo - wElo.elo;
    if (gap < CLUBELO_UPSET_MIN_GAP) continue;

    const compLabel = meta.name;
    const tag = `UPSET·${meta.tag}`;
    const dateStr = formatHumanDate(m.utcDate);

    const story = makeFormulaStory({
      formula: 'CLUBELO_UPSET',
      tag,
      src: `${compLabel} Rating Upset`,
      coreParts: [m.comp, winnerKey, loserKey, wScore, lScore, wElo.elo, lElo.elo],
      lead: `${winner} upset ${loser} ${wScore}-${lScore} in ${compLabel}`,
      lines: [
        `${winner} beat ${loser} ${wScore}-${lScore}${dateStr ? ` on ${dateStr}` : ''}.`,
        `${loser} had an Elo rating of ${lElo.elo} before kickoff.`,
        `${winner} held an Elo rating of ${wElo.elo}, ${gap} points lower.`,
      ],
      publishedAt: new Date(m.utcDate || now),
      nlg: {
        template: 'CLUBELO_UPSET',
        vars: { comp: m.comp, winner, loser, wScore, lScore, dateStr, wElo: wElo.elo, lElo: lElo.elo, gap },
      },
      priority: 100 + Math.min(30, Math.floor(gap / 10)),
    });
    if (story) upsets.push({ gap, story });
  }

  upsets.sort((a, b) => b.gap - a.gap);
  return upsets.slice(0, 2).map((u) => u.story);
}

// Formula 3: FPL_SCORERS_RACE ([STAT·PL]) — 3 atomic 1-fact sentences
function buildFplScorersRaceStory(sources, now = new Date()) {
  const fpl = sources?.fpl?.data;
  const scorers = fpl?.topScorers?.length >= 2 ? fpl.topScorers : sources?.footballData?.data?.scorers?.PL || [];
  const assists = fpl?.topAssists?.length >= 1 ? fpl.topAssists : [];
  if (scorers.length < 2) return null;

  const s1 = scorers[0];
  const s2 = scorers[1];
  const name1 = s1.name || s1.player;
  const name2 = s2.name || s2.player;
  const gap = s1.goals - s2.goals;

  const lines = [];
  if (gap === 0) {
    lines.push(`${name1} of ${s1.team} has ${s1.goals} Premier League goals.`);
    lines.push(`${name2} of ${s2.team} is tied on ${s2.goals} goals.`);
  } else {
    lines.push(`${name1} of ${s1.team} leads the Premier League with ${s1.goals} goals.`);
    lines.push(`${name2} of ${s2.team} is second with ${s2.goals} goals, ${gap} behind.`);
  }

  const topAssist = assists[0];
  if (topAssist) {
    lines.push(`${topAssist.name} of ${topAssist.team} leads the league with ${topAssist.assists} assists.`);
  } else if (scorers[2]) {
    const s3 = scorers[2];
    lines.push(`${s3.name || s3.player} of ${s3.team} is third with ${s3.goals} goals.`);
  }

  return makeFormulaStory({
    formula: 'FPL_SCORERS_RACE',
    tag: 'STAT·PL',
    src: 'Premier League Scoring Stats',
    coreParts: [name1, s1.goals, name2, s2.goals, topAssist?.name || '', topAssist?.assists || 0],
    lead: `${name1} leads Premier League scoring chart`,
    lines,
    publishedAt: now,
    nlg: {
      template: 'FPL_SCORERS_RACE',
      vars: {
        name1,
        team1: s1.team,
        goals1: s1.goals,
        name2,
        team2: s2.team,
        goals2: s2.goals,
        gap,
        assistName: topAssist?.name || '',
        assistTeam: topAssist?.team || '',
        assists1: topAssist?.assists || 0,
        name3: !topAssist && scorers[2] ? scorers[2].name || scorers[2].player : '',
        team3: !topAssist && scorers[2] ? scorers[2].team : '',
        goals3: !topAssist && scorers[2] ? scorers[2].goals : 0,
      },
    },
    priority: 88,
  });
}

// Formula 4: UCL_SCORERS_RACE ([STAT·UCL]) — 3 atomic 1-fact sentences
function buildUclScorersRaceStory(sources, now = new Date()) {
  const fdScorers = sources?.footballData?.data?.scorers?.CL || [];
  const fmScorers = sources?.fotMob?.data?.CL?.topScorers || [];
  const list = fdScorers.length >= 2 ? fdScorers : fmScorers;
  if (list.length < 2) return null;

  const p1 = list[0];
  const p2 = list[1];
  const gap = p1.goals - p2.goals;
  const lines = [];

  if (gap === 0) {
    lines.push(`${p1.player} of ${p1.team} has ${p1.goals} Champions League goals.`);
    lines.push(`${p2.player} of ${p2.team} is tied on ${p2.goals} goals.`);
  } else {
    lines.push(`${p1.player} of ${p1.team} leads the Champions League with ${p1.goals} goals.`);
    lines.push(`${p2.player} of ${p2.team} is second with ${p2.goals} goals, ${gap} behind.`);
  }

  if (p1.playedMatches > 0) {
    lines.push(`${p1.player} has ${p1.goals} goals and ${p1.assists} assists in ${p1.playedMatches} matches.`);
  } else if (list[2]) {
    const p3 = list[2];
    lines.push(`${p3.player} of ${p3.team} has ${p3.goals} Champions League goals.`);
  }

  return makeFormulaStory({
    formula: 'UCL_SCORERS_RACE',
    tag: 'STAT·UCL',
    src: 'Champions League Scoring Stats',
    coreParts: [p1.player, p1.goals, p1.assists, p1.playedMatches, p2.player, p2.goals],
    lead: `${p1.player} leads Champions League scoring chart`,
    lines,
    publishedAt: now,
    nlg: {
      template: 'UCL_SCORERS_RACE',
      vars: {
        name1: p1.player,
        team1: p1.team,
        goals1: p1.goals,
        assists1: p1.assists || 0,
        playedMatches: p1.playedMatches || 0,
        name2: p2.player,
        team2: p2.team,
        goals2: p2.goals,
        gap,
        name3: !p1.playedMatches && list[2] ? list[2].player : '',
        team3: !p1.playedMatches && list[2] ? list[2].team : '',
        goals3: !p1.playedMatches && list[2] ? list[2].goals : 0,
      },
    },
    priority: 86,
  });
}

// Formula 4b: LEAGUE_SCORERS_RACE ([STAT·LIGA] / [STAT·SERA] / [STAT·BL1] / [STAT·L1])
function buildLeagueScorersRaceStories(sources, now = new Date()) {
  const stories = [];
  for (const code of ['PD', 'SA', 'BL1', 'FL1']) {
    // Strictly bind player + club from the exact same verified scorer record (reject incomplete rows)
    const list = (sources?.footballData?.data?.scorers?.[code] || []).filter(
      (r) => r && typeof r.player === 'string' && r.player.trim() && typeof r.team === 'string' && r.team.trim() && Number(r.goals) > 0
    );
    if (list.length < 2) continue;
    const meta = COMP_META_BY_CODE[code];
    const p1 = { player: list[0].player.trim(), team: list[0].team.trim(), goals: Number(list[0].goals), assists: Number(list[0].assists) || 0, playedMatches: Number(list[0].playedMatches) || 0 };
    const p2 = { player: list[1].player.trim(), team: list[1].team.trim(), goals: Number(list[1].goals) };
    const p3 = list[2] ? { player: list[2].player.trim(), team: list[2].team.trim(), goals: Number(list[2].goals) } : null;
    const gap = p1.goals - p2.goals;
    const lines = [];

    if (gap === 0) {
      lines.push(`${p1.player} of ${p1.team} has ${p1.goals} ${meta.name} goals.`);
      lines.push(`${p2.player} of ${p2.team} is tied on ${p2.goals} goals.`);
    } else {
      lines.push(`${p1.player} of ${p1.team} leads ${meta.name} with ${p1.goals} goals.`);
      lines.push(`${p2.player} of ${p2.team} is second with ${p2.goals} goals, ${gap} behind.`);
    }

    if (p1.playedMatches > 0) {
      lines.push(`${p1.player} has ${p1.goals} goals and ${p1.assists} assists in ${p1.playedMatches} matches.`);
    } else if (p3) {
      lines.push(`${p3.player} of ${p3.team} is third with ${p3.goals} goals.`);
    }

    const story = makeFormulaStory({
      formula: 'LEAGUE_SCORERS_RACE',
      tag: `STAT·${meta.tag}`,
      src: `${meta.name} Scoring Stats`,
      coreParts: [code, p1.player, p1.team, p1.goals, p1.assists, p1.playedMatches, p2.player, p2.team, p2.goals],
      lead: `${p1.player} leads ${meta.name} scoring chart`,
      lines,
      publishedAt: now,
      nlg: {
        template: 'LEAGUE_SCORERS_RACE',
        vars: {
          comp: code,
          name1: p1.player,
          team1: p1.team,
          goals1: p1.goals,
          assists1: p1.assists,
          playedMatches: p1.playedMatches,
          name2: p2.player,
          team2: p2.team,
          goals2: p2.goals,
          gap,
          name3: !p1.playedMatches && p3 ? p3.player : '',
          team3: !p1.playedMatches && p3 ? p3.team : '',
          goals3: !p1.playedMatches && p3 ? p3.goals : 0,
        },
      },
      priority: 81,
    });
    if (story) stories.push(story);
  }
  return stories;
}

// Formula 5: UNDERSTAT_XG_GAP ([XG·PL]) — up to 2 (top underperformer + top overperformer), 3 atomic sentences
function buildUnderstatXgGapStories(sources, now = new Date()) {
  const usTeams = sources?.understat?.data?.teams || [];
  const fmTeams = sources?.fotMob?.data?.PL?.xgTable || [];
  const teams = usTeams.length > 0 ? usTeams : fmTeams;
  if (teams.length === 0) return [];

  const qualifying = [...teams].filter((t) => Math.abs(t.ptsDiff) >= UNDERSTAT_XG_MIN_GAP);
  if (qualifying.length === 0) return [];

  const under = qualifying.filter((t) => t.ptsDiff < 0).sort((a, b) => a.ptsDiff - b.ptsDiff)[0];
  const over = qualifying.filter((t) => t.ptsDiff > 0).sort((a, b) => b.ptsDiff - a.ptsDiff)[0];
  const picks = [under, over]
    .filter(Boolean)
    .sort((a, b) => Math.abs(b.ptsDiff) - Math.abs(a.ptsDiff));

  return picks
    .map((best, idx) => {
      const isOver = best.ptsDiff > 0;
      const absGap = round1(Math.abs(best.ptsDiff));
      const xGStr = round1(best.xG);
      const xPtsStr = round1(best.xPTS);
      return makeFormulaStory({
        formula: 'UNDERSTAT_XG_GAP',
        tag: 'XG·PL',
        src: 'Premier League Expected Points',
        coreParts: [best.teamKey, best.rank, best.points, best.goals, xGStr, xPtsStr, best.xRank],
        lead: `${best.team} ${isOver ? 'outperforming' : 'trailing'} expected points by ${absGap}`,
        lines: [
          `${best.team} are ${ordinalEn(best.rank)} in the Premier League with ${best.points} points.`,
          `${best.team} scored ${best.goals} goals from ${xGStr} expected goals.`,
          `Their ${xPtsStr} expected points rank ${ordinalEn(best.xRank)}, a gap of ${absGap}.`,
        ],
        publishedAt: now,
        nlg: {
          template: 'UNDERSTAT_XG_GAP',
          vars: {
            team: best.team,
            isOver,
            rank: best.rank,
            points: best.points,
            goals: best.goals,
            xG: xGStr,
            xPTS: xPtsStr,
            xRank: best.xRank,
            absGap,
          },
        },
        priority: 90 - idx * 4,
      });
    })
    .filter(Boolean);
}

// Backward-compatible single-item wrapper
function buildUnderstatXgGapStory(sources, now = new Date()) {
  return buildUnderstatXgGapStories(sources, now)[0] || null;
}

// Formula 6: TABLE_RACE ([TABLE·PL] / [TABLE·UCL] / [TABLE·LIGA] / [TABLE·SERA] / [TABLE·BL1] / [TABLE·L1])
function buildTableRaceStories(sources, now = new Date()) {
  const stories = [];
  for (const lg of BIG5_AND_UCL_LEAGUES) {
    const comp = lg.code;
    const st = getMergedStandings(sources, comp);
    if (!st || st.total.length < 2) continue;

    const p1 = st.total[0];
    const p2 = st.total[1];
    const gap = p1.points - p2.points;
    const compLabel = lg.name;
    const tag = `TABLE·${lg.tag}`;

    const homeRow = st.home.find((r) => r.teamKey === p1.teamKey) || null;
    const lines = [];
    lines.push(`${p1.team} lead ${compLabel} with ${p1.points} points in ${p1.playedGames} matches.`);
    if (gap === 0) {
      lines.push(`${p2.team} are second on ${p2.points} points with ${formatSignedInt(p2.goalDifference)} goal difference.`);
    } else {
      lines.push(`${p2.team} are second with ${p2.points} points, ${gap} ${gap === 1 ? 'point' : 'points'} behind.`);
    }
    if (homeRow && homeRow.playedGames > 0) {
      const wLbl = homeRow.won === 1 ? 'win' : 'wins';
      const dLbl = homeRow.draw === 1 ? 'draw' : 'draws';
      const lLbl = homeRow.lost === 1 ? 'loss' : 'losses';
      lines.push(`At home, ${p1.team} have ${homeRow.won} ${wLbl}, ${homeRow.draw} ${dLbl}, and ${homeRow.lost} ${lLbl}.`);
    } else {
      lines.push(`${p1.team} hold a goal difference of ${formatSignedInt(p1.goalDifference)}.`);
    }

    const story = makeFormulaStory({
      formula: 'TABLE_RACE',
      tag,
      src: `${compLabel} Standings`,
      coreParts: [comp, p1.teamKey, p1.points, p1.playedGames, p1.goalDifference, p2.teamKey, p2.points, homeRow?.won || 0, homeRow?.draw || 0, homeRow?.lost || 0],
      lead: `${p1.team} lead ${compLabel} ahead of ${p2.team}`,
      lines,
      publishedAt: now,
      nlg: {
        template: 'TABLE_RACE',
        vars: {
          comp,
          team1: p1.team,
          team2: p2.team,
          points1: p1.points,
          played1: p1.playedGames,
          points2: p2.points,
          gap,
          gd1: formatSignedInt(p1.goalDifference),
          gd2: formatSignedInt(p2.goalDifference),
          hasHome: Boolean(homeRow && homeRow.playedGames > 0),
          homeW: homeRow?.won || 0,
          homeD: homeRow?.draw || 0,
          homeL: homeRow?.lost || 0,
        },
      },
      priority: comp === 'PL' ? 85 : comp === 'CL' ? 83 : 80,
    });
    if (story) stories.push(story);
  }
  return stories;
}

// Formula 7: FPL_INJURY_ALERT ([INJ·PL]) — $0 GPU deterministic Tigrigna template (up to 2 high-ownership stars)
function buildFplInjuryAlertStories(sources, now = new Date()) {
  const injuries = sources?.fpl?.data?.highOwnInjuries || [];
  if (injuries.length === 0) return [];

  const upcomingPl = getMergedUpcomingMatches(sources, 'PL');
  const sorted = [...injuries].sort((a, b) => {
    const aHasFx = upcomingPl.some((m) => m.homeKey === a.teamKey || m.awayKey === a.teamKey) ? 1 : 0;
    const bHasFx = upcomingPl.some((m) => m.homeKey === b.teamKey || m.awayKey === b.teamKey) ? 1 : 0;
    return bHasFx - aHasFx || b.ownership - a.ownership;
  });

  const stories = [];
  const seenClubs = new Set();
  for (const chosen of sorted) {
    if (stories.length >= 2) break;
    if (seenClubs.has(chosen.teamKey)) continue;
    seenClubs.add(chosen.teamKey);

    const nextFix = upcomingPl.find((m) => m.homeKey === chosen.teamKey || m.awayKey === chosen.teamKey) || null;
    const s1 =
      chosen.status === 's'
        ? `${chosen.name} of ${chosen.team} is suspended for the next match.`
        : chosen.chance !== null && chosen.chance > 0
          ? `${chosen.name} of ${chosen.team} has a ${chosen.chance}% chance of playing.`
          : `${chosen.name} of ${chosen.team} is ruled out with an injury.`;

    const coreParts = [chosen.name, chosen.teamKey, chosen.status, chosen.chance ?? -1, chosen.news.slice(0, 40)];
    const lines = [s1];

    let opp = '';
    let dateStr = '';
    if (nextFix) {
      const isHome = nextFix.homeKey === chosen.teamKey;
      opp = isHome ? nextFix.away : nextFix.home;
      dateStr = formatHumanDate(nextFix.utcDate);
      lines.push(`${chosen.team} faces ${opp}${dateStr ? ` on ${dateStr}` : ''}.`);
      coreParts.push(opp, String(nextFix.utcDate || '').slice(0, 10));
    } else {
      lines.push(`${chosen.team} is monitoring ${chosen.name} ahead of the next Premier League round.`);
    }

    const ownRounded = round1(chosen.ownership);
    lines.push(`${chosen.name} is selected by ${ownRounded}% of Premier League fantasy managers.`);

    const story = makeFormulaStory({
      formula: 'FPL_INJURY_ALERT',
      tag: 'INJ·PL',
      src: 'Premier League Availability',
      coreParts,
      lead: `${chosen.team} availability update on ${chosen.name}`,
      lines,
      publishedAt: now,
      nlg: {
        template: 'FPL_INJURY_ALERT',
        vars: {
          team: chosen.team,
          player: chosen.name,
          status: chosen.status,
          chance: chosen.chance,
          opp,
          dateStr,
          ownership: ownRounded,
        },
      },
      priority: 84 - stories.length * 4,
    });
    if (story) stories.push(story);
  }
  return stories;
}

function buildFplInjuryAlertStory(sources, now = new Date()) {
  return buildFplInjuryAlertStories(sources, now)[0] || null;
}

// Formula 8: PL_BIG_PREVIEW ([MATCH·PL]) — enriched with ESPN schedule form & FPL scorers (3 atomic sentences)
function buildPlBigPreviewStory(sources, now = new Date()) {
  const plStandings = getMergedStandings(sources, 'PL');
  const upcomingPl = getMergedUpcomingMatches(sources, 'PL');
  if (!plStandings || upcomingPl.length === 0) return null;

  const rowByKey = new Map(plStandings.total.map((r) => [r.teamKey, r]));
  const scorerByClub = sources?.fpl?.data?.topScorerByClub || {};
  const formByKey = sources?.espnSchedules?.data?.formByKey || {};

  const candidates = [];
  for (const fx of upcomingPl) {
    const hRow = rowByKey.get(fx.homeKey);
    const aRow = rowByKey.get(fx.awayKey);
    if (!hRow || !aRow) continue;
    if (hRow.position > 8 || aRow.position > 8) continue;
    candidates.push({ fx, hRow, aRow, combinedRank: hRow.position + aRow.position });
  }
  if (candidates.length === 0) return null;

  candidates.sort((a, b) => a.combinedRank - b.combinedRank || new Date(a.fx.utcDate).getTime() - new Date(b.fx.utcDate).getTime());
  const { fx, hRow, aRow } = candidates[0];
  const dateStr = formatHumanDate(fx.utcDate);

  const lines = [
    `${fx.home} faces ${fx.away} in the Premier League${dateStr ? ` on ${dateStr}` : ''}.`,
    `${fx.home} are ${ordinalEn(hRow.position)} with ${hRow.points} points and ${fx.away} are ${ordinalEn(aRow.position)} with ${aRow.points}.`,
  ];

  const hForm = formByKey[`PL:${fx.homeKey}`];
  const hTop = scorerByClub[fx.homeKey];
  const aTop = scorerByClub[fx.awayKey];
  if (hForm && hForm.played >= 3) {
    lines.push(`${fx.home} won ${hForm.wins} of their last ${hForm.played} Premier League matches.`);
  } else if (hTop && aTop) {
    lines.push(`${hTop.name} has ${hTop.goals} goals while ${aTop.name} has ${aTop.goals} goals.`);
  }

  return makeFormulaStory({
    formula: 'PL_BIG_PREVIEW',
    tag: 'MATCH·PL',
    src: 'Premier League Match Preview',
    coreParts: [
      fx.homeKey,
      hRow.position,
      hRow.points,
      fx.awayKey,
      aRow.position,
      aRow.points,
      String(fx.utcDate || '').slice(0, 10),
      hForm?.wins ?? -1,
      hTop?.name || '',
      hTop?.goals || 0,
      aTop?.name || '',
      aTop?.goals || 0,
    ],
    lead: `${fx.home} faces ${fx.away} in the Premier League`,
    lines,
    publishedAt: now,
    nlg: {
      template: 'PL_BIG_PREVIEW',
      vars: {
        comp: 'PL',
        home: fx.home,
        away: fx.away,
        dateStr,
        homePos: hRow.position,
        homePts: hRow.points,
        awayPos: aRow.position,
        awayPts: aRow.points,
        homePlayed: hRow.playedGames,
        homeGd: formatSignedInt(hRow.goalDifference),
        formWins: hForm && hForm.played >= 3 ? hForm.wins : null,
        formPlayed: hForm && hForm.played >= 3 ? hForm.played : 0,
        homeScorer: hTop?.name || '',
        homeScorerGoals: hTop?.goals || 0,
        awayScorer: aTop?.name || '',
        awayScorerGoals: aTop?.goals || 0,
      },
    },
    priority: 92,
  });
}

// Formula 9: UCL_BIG_PREVIEW ([MATCH·UCL]) — marquee Champions League upcoming clash (3 atomic sentences)
function buildUclBigPreviewStory(sources, now = new Date()) {
  const clStandings = getMergedStandings(sources, 'CL');
  const upcomingCl = getMergedUpcomingMatches(sources, 'CL');
  if (!clStandings || upcomingCl.length === 0) return null;

  const rowByKey = new Map(clStandings.total.map((r) => [r.teamKey, r]));
  const formByKey = sources?.espnSchedules?.data?.formByKey || {};
  const candidates = [];

  for (const fx of upcomingCl) {
    const hRow = rowByKey.get(fx.homeKey);
    const aRow = rowByKey.get(fx.awayKey);
    if (!hRow || !aRow) continue;
    if (hRow.position > 16 || aRow.position > 16) continue;
    candidates.push({ fx, hRow, aRow, combinedRank: hRow.position + aRow.position });
  }
  if (candidates.length === 0) return null;

  candidates.sort((a, b) => a.combinedRank - b.combinedRank || new Date(a.fx.utcDate).getTime() - new Date(b.fx.utcDate).getTime());
  const { fx, hRow, aRow } = candidates[0];
  const dateStr = formatHumanDate(fx.utcDate);
  const hForm = formByKey[`CL:${fx.homeKey}`];

  const lines = [
    `${fx.home} faces ${fx.away} in the Champions League${dateStr ? ` on ${dateStr}` : ''}.`,
    `${fx.home} are ${ordinalEn(hRow.position)} with ${hRow.points} points and ${fx.away} are ${ordinalEn(aRow.position)} with ${aRow.points}.`,
    hForm && hForm.played >= 2
      ? `${fx.home} won ${hForm.wins} of their last ${hForm.played} Champions League matches.`
      : `${fx.home} hold a goal difference of ${formatSignedInt(hRow.goalDifference)} across ${hRow.playedGames} matches.`,
  ];

  return makeFormulaStory({
    formula: 'UCL_BIG_PREVIEW',
    tag: 'MATCH·UCL',
    src: 'Champions League Match Preview',
    coreParts: [fx.homeKey, hRow.position, hRow.points, fx.awayKey, aRow.position, aRow.points, String(fx.utcDate || '').slice(0, 10)],
    lead: `${fx.home} faces ${fx.away} in the Champions League`,
    lines,
    publishedAt: now,
    nlg: {
      template: 'UCL_BIG_PREVIEW',
      vars: {
        comp: 'CL',
        home: fx.home,
        away: fx.away,
        dateStr,
        homePos: hRow.position,
        homePts: hRow.points,
        awayPos: aRow.position,
        awayPts: aRow.points,
        homePlayed: hRow.playedGames,
        homeGd: formatSignedInt(hRow.goalDifference),
        formWins: hForm && hForm.played >= 2 ? hForm.wins : null,
        formPlayed: hForm && hForm.played >= 2 ? hForm.played : 0,
      },
    },
    priority: 91,
  });
}

// Formula 9b: LEAGUE_BIG_PREVIEW ([MATCH·LIGA] / [MATCH·SERA] / [MATCH·BL1] / [MATCH·L1])
function buildLeagueBigPreviewStories(sources, now = new Date()) {
  const stories = [];
  for (const code of ['PD', 'SA', 'BL1', 'FL1']) {
    const meta = COMP_META_BY_CODE[code];
    const st = getMergedStandings(sources, code);
    const upcoming = getMergedUpcomingMatches(sources, code);
    if (!st || upcoming.length === 0) continue;

    const rowByKey = new Map(st.total.map((r) => [r.teamKey, r]));
    const candidates = [];
    for (const fx of upcoming) {
      const hRow = rowByKey.get(fx.homeKey);
      const aRow = rowByKey.get(fx.awayKey);
      if (!hRow || !aRow) continue;
      if (hRow.position > 6 || aRow.position > 6) continue;
      candidates.push({ fx, hRow, aRow, combinedRank: hRow.position + aRow.position });
    }
    if (candidates.length === 0) continue;

    candidates.sort(
      (a, b) => a.combinedRank - b.combinedRank || new Date(a.fx.utcDate).getTime() - new Date(b.fx.utcDate).getTime()
    );
    const { fx, hRow, aRow } = candidates[0];
    const dateStr = formatHumanDate(fx.utcDate);
    const lines = [
      `${fx.home} faces ${fx.away} in ${meta.name}${dateStr ? ` on ${dateStr}` : ''}.`,
      `${fx.home} are ${ordinalEn(hRow.position)} with ${hRow.points} points and ${fx.away} are ${ordinalEn(aRow.position)} with ${aRow.points}.`,
      `${fx.home} hold a goal difference of ${formatSignedInt(hRow.goalDifference)} across ${hRow.playedGames} matches.`,
    ];

    const story = makeFormulaStory({
      formula: 'LEAGUE_BIG_PREVIEW',
      tag: `MATCH·${meta.tag}`,
      src: `${meta.name} Match Preview`,
      coreParts: [code, fx.homeKey, hRow.position, hRow.points, fx.awayKey, aRow.position, aRow.points, String(fx.utcDate || '').slice(0, 10)],
      lead: `${fx.home} faces ${fx.away} in ${meta.name}`,
      lines,
      publishedAt: now,
      nlg: {
        template: 'LEAGUE_BIG_PREVIEW',
        vars: {
          comp: code,
          home: fx.home,
          away: fx.away,
          dateStr,
          homePos: hRow.position,
          homePts: hRow.points,
          awayPos: aRow.position,
          awayPts: aRow.points,
          homePlayed: hRow.playedGames,
          homeGd: formatSignedInt(hRow.goalDifference),
          formWins: null,
          formPlayed: 0,
        },
      },
      priority: 87,
    });
    if (story) stories.push(story);
  }
  return stories;
}

// Formula 10: TITLE_PROJECTION ([PROJ·PL]) — Football Charts title/top-4/relegation % + goal timing
function buildTitleProjectionStories(sources, now = new Date()) {
  const fc = sources?.footballCharts?.data;
  if (!fc) return [];
  const stories = [];

  const proj = fc.projection;
  if (proj && proj.titleContenders?.length >= 2 && proj.relegationRisk?.length >= 1) {
    const t1 = proj.titleContenders[0];
    const t2 = proj.titleContenders[1];
    const rel = proj.relegationRisk[0];
    const s = makeFormulaStory({
      formula: 'TITLE_PROJECTION',
      tag: 'PROJ·PL',
      src: 'Football Charts Projections',
      coreParts: ['title', t1.teamKey, t1.titlePct, t1.top4Pct, t2.teamKey, t2.titlePct, rel.teamKey, rel.relPct],
      lead: `${t1.team} lead Premier League title projections at ${t1.titlePct}%`,
      lines: [
        `${t1.team} have a ${t1.titlePct}% title chance and ${t1.top4Pct}% Top 4 chance.`,
        `${t2.team} are second at ${t2.titlePct}% with ${t2.meanPts} projected points.`,
        `${rel.team} carry the highest relegation risk at ${rel.relPct}%.`,
      ],
      publishedAt: now,
      nlg: {
        template: 'TITLE_PROJECTION',
        vars: {
          subKind: 'title',
          team1: t1.team,
          titlePct1: t1.titlePct,
          top4Pct1: t1.top4Pct,
          team2: t2.team,
          titlePct2: t2.titlePct,
          meanPts2: t2.meanPts,
          relTeam: rel.team,
          relPct: rel.relPct,
        },
      },
      priority: 93,
    });
    if (s) stories.push(s);
  }

  const gt = fc.goalTiming;
  if (gt && gt.totalGoals > 0 && gt.matches > 0 && gt.topLateTeam) {
    const s = makeFormulaStory({
      formula: 'TITLE_PROJECTION',
      tag: 'PROJ·PL',
      src: 'Football Charts Goal Timing',
      coreParts: ['timing', gt.totalGoals, gt.matches, gt.lateGoals, gt.mostActivePeriod, gt.topLateTeam.team, gt.topLateTeam.latePct],
      lead: `Premier League late goals reach ${gt.lateGoals} after minute 75`,
      lines: [
        `Premier League clubs scored ${gt.totalGoals} goals in ${gt.matches} matches this season.`,
        `Minutes ${gt.mostActivePeriod} produced the most goals with ${gt.peakCount}.`,
        `${gt.topLateTeam.team} scored ${gt.topLateTeam.latePct}% of their goals after minute 75.`,
      ],
      publishedAt: now,
      nlg: {
        template: 'TITLE_PROJECTION',
        vars: {
          subKind: 'goal_timing',
          totalGoals: gt.totalGoals,
          matches: gt.matches,
          lateGoals: gt.lateGoals,
          mostActivePeriod: gt.mostActivePeriod,
          peakCount: gt.peakCount,
          lateTeam: gt.topLateTeam.team,
          latePct: gt.topLateTeam.latePct,
        },
      },
      priority: 83,
    });
    if (s) stories.push(s);
  }

  return stories;
}

function inferCompCodeFromTag(tag) {
  const s = String(tag || '').toUpperCase();
  const part = s.includes('·') ? s.split('·').pop() : s;
  const map = { PL: 'PL', UCL: 'CL', CL: 'CL', LIGA: 'PD', PD: 'PD', SERA: 'SA', SA: 'SA', BL1: 'BL1', L1: 'FL1', FL1: 'FL1' };
  return map[part] || 'PL';
}

/**
 * Generates up to `maxStories` (default 20) high-signal, atomic 1-fact formula stories
 * filtered by `activeLeagues` (default `'PL'`; set `'ALL'` to re-enable Big-5 + UCL).
 */
function buildPlUclFormulaStories({
  sources,
  maxStories = MAX_PL_UCL_FORMULA_STORIES,
  activeLeagues = DEFAULT_ACTIVE_LEAGUES,
  previousTableState = null,
  usePlAngleEngine = false,
  now = new Date(),
} = {}) {
  const activeCfg = resolveActiveLeagues(activeLeagues);
  const cap = Math.max(1, Math.min(24, Number(maxStories) || MAX_PL_UCL_FORMULA_STORIES));
  const candidates = [];

  const add = (itemOrArr) => {
    if (!itemOrArr) return;
    if (Array.isArray(itemOrArr)) {
      for (const it of itemOrArr) {
        if (it && activeCfg.set.has(inferCompCodeFromTag(it.tag))) candidates.push(it);
      }
    } else if (activeCfg.set.has(inferCompCodeFromTag(itemOrArr.tag))) {
      candidates.push(itemOrArr);
    }
  };

  if (usePlAngleEngine && activeCfg.set.has('PL')) {
    const editorialPl = buildPlEditorialStories({
      sources,
      previousTableState,
      maxStories: cap,
      now,
    });
    for (const s of editorialPl) {
      add({ ...s, _priority: s.editorialPriority || 85 });
    }
  }

  // Run deterministic formulas filtered cleanly by activeCfg
  add(buildClubEloUpsetStories(sources, now));
  add(buildEspnBoxScoreStories(sources, now));
  add(buildFplMatchScorersStories(sources, now));
  add(buildTitleProjectionStories(sources, now));
  if (!usePlAngleEngine) add(buildPlBigPreviewStory(sources, now));
  if (activeCfg.set.has('CL')) add(buildUclBigPreviewStory(sources, now));
  if (['PD', 'SA', 'BL1', 'FL1'].some((c) => activeCfg.set.has(c))) {
    add(buildLeagueBigPreviewStories(sources, now));
  }
  add(buildUnderstatXgGapStories(sources, now));
  add(buildFplScorersRaceStory(sources, now));
  if (activeCfg.set.has('CL')) add(buildUclScorersRaceStory(sources, now));
  if (['PD', 'SA', 'BL1', 'FL1'].some((c) => activeCfg.set.has(c))) {
    add(buildLeagueScorersRaceStories(sources, now));
  }
  add(buildTableRaceStories(sources, now));
  add(buildFplInjuryAlertStories(sources, now));

  // Prioritize diversity across distinct formulas AND leagues first, then fill up to cap by priority
  candidates.sort((a, b) => (b._priority || 0) - (a._priority || 0));
  const selected = [];
  const seenIds = new Set();
  const seenFormulas = new Set();
  const seenFormulaTags = new Set();

  // Pass 1: 1 top story per distinct formula
  for (const c of candidates) {
    if (selected.length >= cap) break;
    if (seenIds.has(c.articleId) || seenFormulas.has(c.formula)) continue;
    seenIds.add(c.articleId);
    seenFormulas.add(c.formula);
    seenFormulaTags.add(`${c.formula}:${c.tag}`);
    selected.push(c);
  }
  // Pass 2: 1 top story per distinct (formula, league tag) so Big-5 leagues get guaranteed representation
  for (const c of candidates) {
    if (selected.length >= cap) break;
    const ftKey = `${c.formula}:${c.tag}`;
    if (seenIds.has(c.articleId) || seenFormulaTags.has(ftKey)) continue;
    seenIds.add(c.articleId);
    seenFormulaTags.add(ftKey);
    selected.push(c);
  }
  // Pass 3: fill any remaining slots by priority
  for (const c of candidates) {
    if (selected.length >= cap) break;
    if (seenIds.has(c.articleId)) continue;
    seenIds.add(c.articleId);
    selected.push(c);
  }

  return selected.map(({ _priority, ...clean }) => clean);
}

const {
  createApiFootballBudget,
  fetchApiFootballH2H,
  fetchApiFootballFixtureDetails,
  fetchApiFootballInjuries,
} = require('./api-football');

/**
 * Quota-safe secondary enrichment via API-Football:
 * Called ONLY for high-priority/marquee matches or when ESPN /summary lacks
 * events/stats/H2H. Returns empty map cleanly when `API_FOOTBALL_KEY` is unset.
 */
async function enrichMarqueeMatchesWithApiFootball({
  matches = [],
  env = process.env,
  db = null,
  maxCalls = 12,
  fetchImpl = fetch,
  logger = console,
} = {}) {
  const enrichedByMatchId = {};
  if (!String(env?.API_FOOTBALL_KEY || '').trim()) {
    return { enabled: false, callsUsed: 0, enrichedByMatchId };
  }

  const budget = createApiFootballBudget(maxCalls);
  const opts = { env, db, budget, fetchImpl, logger };

  for (const m of Array.isArray(matches) ? matches : []) {
    if (!budget.canCall()) break;
    const isMarquee = Boolean(m?.isMarquee || m?.priority >= 85);
    const lacksEventsOrStats = !Array.isArray(m?.events) || m.events.length === 0 || !m?.stats;
    if (!isMarquee && !lacksEventsOrStats) continue;

    const entry = {};
    if (m?.apiFootballFixtureId && lacksEventsOrStats && budget.canCall()) {
      entry.details = await fetchApiFootballFixtureDetails(m.apiFootballFixtureId, opts);
    }
    if (m?.homeApiTeamId && m?.awayApiTeamId && !m?.h2h && budget.canCall()) {
      entry.h2h = await fetchApiFootballH2H(m.homeApiTeamId, m.awayApiTeamId, 10, opts);
    }
    if (m?.apiFootballFixtureId && m?.isUpcomingPreview && isMarquee && budget.canCall()) {
      entry.injuries = await fetchApiFootballInjuries(m.apiFootballFixtureId, opts);
    }
    if (Object.keys(entry).length > 0) {
      enrichedByMatchId[String(m.id || m.apiFootballFixtureId)] = entry;
    }
  }

  return {
    enabled: true,
    callsUsed: budget.used,
    cacheHits: budget.cacheHits,
    cacheMisses: budget.cacheMisses,
    enrichedByMatchId,
  };
}

module.exports = {
  DEFAULT_ADAPTER_TIMEOUT_MS,
  FPL_FIXTURES_TIMEOUT_MS,
  ESPN_SCHEDULE_TIMEOUT_MS,
  FOOTBALL_CHARTS_TIMEOUT_MS,
  HIGHLIGHTLY_TIMEOUT_MS,
  CLUBELO_TIMEOUT_MS,
  MIN_FD_REQUEST_GAP_MS,
  MAX_PL_UCL_FORMULA_STORIES,
  MAX_ATOMIC_SENTENCE_WORDS,
  CLUBELO_UPSET_MIN_GAP,
  UNDERSTAT_XG_MIN_GAP,
  FPL_INJURY_MIN_OWNERSHIP,
  BIG5_AND_UCL_LEAGUES,
  COMP_META_BY_CODE,
  COVERED_COMP_CODES,
  DEFAULT_ACTIVE_LEAGUES,
  PL_CLUB_CODE_TO_NAME,
  resolveActiveLeagues,
  inferCompCodeFromTag,
  buildLeagueScorersRaceStories,
  buildLeagueBigPreviewStories,
  normalizeClubKey,
  cleanDisplayClubName,
  formatFullPlayerName,
  formatCleanInjurySentence,
  getSeasonYears,
  validateLlmSafeEnglish,
  validateAtomicFormulaLines,
  buildFormulaChangeHashId,
  parseClubEloCsv,
  parseUnderstatLeagueJson,
  parseFotMobNextData,
  parseFplFixtureEvents,
  parseEspnTeamScheduleForm,
  parseFootballChartsProjection,
  parseFootballChartsGoalTiming,
  extractEspnTeamStats,
  extractEspnMatchEvents,
  buildCompactStatsMap,
  extractEspnRosterLineup,
  buildEspnMatchDetail,
  attachEspnDetailsToScoreboard,
  fetchFootballDataPlUcl,
  fetchFplPlData,
  fetchFplFixtures,
  fetchEspnPlUcl,
  fetchEspnTeamSchedules,
  fetchClubEloRatings,
  fetchBigBallsData,
  fetchUefaUclMatches,
  fetchUnderstatPlXg,
  fetchFotMobPlUcl,
  fetchFootballChartsPl,
  fetchHighlightlyPlUcl,
  enrichMarqueeMatchesWithApiFootball,
  fetchAllPlUclSources,
  buildEspnBoxScoreStories,
  buildFplMatchScorersStories,
  buildTitleProjectionStories,
  buildClubEloUpsetStories,
  buildFplScorersRaceStory,
  buildUclScorersRaceStory,
  buildUnderstatXgGapStories,
  buildUnderstatXgGapStory,
  buildTableRaceStories,
  buildFplInjuryAlertStories,
  buildFplInjuryAlertStory,
  buildPlBigPreviewStory,
  buildUclBigPreviewStory,
  buildPlUclFormulaStories,
};
