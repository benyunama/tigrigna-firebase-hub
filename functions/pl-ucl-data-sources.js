'use strict';

/**
 * Premier League (PL) + UEFA Champions League (CL) Multi-Source Data Engine
 * and Numbers-Only Formula Story Writer for LEON Football (`full100_sft_v4`).
 *
 * Zero new npm dependencies (native Node fetch + node:crypto only).
 * Every external adapter is strictly fault-isolated with its own 8-10s AbortController
 * timeout and try/catch so rate-limits or blocks NEVER fail a sync.
 */

const crypto = require('node:crypto');

const DEFAULT_ADAPTER_TIMEOUT_MS = 9500;
const CLUBELO_TIMEOUT_MS = 4000;
const MAX_PL_UCL_FORMULA_STORIES = 8;
const CLUBELO_UPSET_MIN_GAP = 100;
const UNDERSTAT_XG_MIN_GAP = 4.0;
const FPL_INJURY_MIN_OWNERSHIP = 15.0;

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
  // Keep clean 2-word mononym/known names (e.g. "João Pedro") instead of 4-word legal names
  if (web && /\s/.test(web) && !web.includes('.') && second.split(/\s+/).length > 1) {
    return web;
  }
  if (first && second) {
    if (first.toLowerCase() === second.toLowerCase()) return first;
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
// 1. Adapter 1: football-data.org v4 (PL + CL standings TOTAL/HOME/AWAY, scorers, matches)
// ============================================================================
async function fetchFootballDataPlUcl({
  apiKey = '',
  now = new Date(),
  prefetchedMatches = null,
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
      data: { standings: {}, scorers: {}, finishedMatches: [], upcomingMatches: [] },
      warning: 'FOOTBALL_DATA_API_KEY not set',
    };
  }

  const standings = {};
  const scorers = {};
  const finishedMatches = [];
  const upcomingMatches = [];
  const warnings = [];

  const getFdJson = async (url, label) => {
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
    // 2 calls: PL & CL standings (TOTAL, HOME, AWAY)
    for (const code of ['PL', 'CL']) {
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
          standings[code] = {
            code,
            name: code === 'PL' ? 'Premier League' : 'UEFA Champions League',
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

    // 2 calls: PL & CL top scorers
    for (const code of ['PL', 'CL']) {
      try {
        const json = await getFdJson(
          `https://api.football-data.org/v4/competitions/${code}/scorers?limit=15`,
          `fd:scorers:${code}`
        );
        const rows = (Array.isArray(json?.scorers) ? json.scorers : [])
          .map((s) => ({
            player: String(s?.player?.name || '').trim(),
            team: cleanDisplayClubName(s?.team?.shortName || s?.team?.name || ''),
            teamKey: normalizeClubKey(s?.team?.shortName || s?.team?.name || ''),
            goals: Number(s?.goals) || 0,
            assists: Number(s?.assists) || 0,
            penalties: Number(s?.penalties) || 0,
            playedMatches: Number(s?.playedMatches) || 0,
          }))
          .filter((r) => r.player && r.goals > 0);
        if (rows.length > 0) scorers[code] = rows;
      } catch (err) {
        warnings.push(err?.message || String(err));
      }
    }

    // 2 calls: PL & CL finished matches (past 4 days) + upcoming fixtures (next 6 days)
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
        if ((mapped.comp === 'PL' || mapped.comp === 'CL') && mapped.home && mapped.away) finishedMatches.push(mapped);
      }
      for (const m of Array.isArray(prefetchedMatches.upcoming) ? prefetchedMatches.upcoming : []) {
        const st = String(m?.status || '').toUpperCase();
        if (st === 'SCHEDULED' || st === 'TIMED') {
          const mapped = mapMatch(m);
          if ((mapped.comp === 'PL' || mapped.comp === 'CL') && mapped.home && mapped.away) upcomingMatches.push(mapped);
        }
      }
    } else {
      try {
        const finJson = await getFdJson(
          `https://api.football-data.org/v4/matches?competitions=PL,CL&dateFrom=${pastFrom}&dateTo=${todayStr}&status=FINISHED`,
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
          `https://api.football-data.org/v4/matches?competitions=PL,CL&dateFrom=${todayStr}&dateTo=${nextTo}`,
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

    const records =
      (standings.PL?.total.length || 0) +
      (standings.CL?.total.length || 0) +
      (scorers.PL?.length || 0) +
      (scorers.CL?.length || 0) +
      finishedMatches.length +
      upcomingMatches.length;

    return {
      ok: records > 0,
      source: 'football-data.org',
      records,
      data: { standings, scorers, finishedMatches, upcomingMatches },
      warning: warnings.length > 0 ? warnings.join('; ') : null,
    };
  } catch (err) {
    const msg = err?.message || String(err);
    if (logger?.warn) logger.warn('football-data PL/CL adapter warning', { error: msg });
    return {
      ok: false,
      source: 'football-data.org',
      records: 0,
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
    for (const t of Array.isArray(json?.teams) ? json.teams : []) {
      const code = String(t?.short_name || '').toUpperCase().trim();
      const name = cleanDisplayClubName(t?.name || PL_CLUB_CODE_TO_NAME[code] || code);
      if (t?.id) {
        teamCodeById.set(t.id, code);
        teamNameById.set(t.id, name);
      }
    }

    const players = (Array.isArray(json?.elements) ? json.elements : [])
      .map((el) => {
        const teamCode = teamCodeById.get(el?.team) || '';
        const teamName = teamNameById.get(el?.team) || PL_CLUB_CODE_TO_NAME[teamCode] || teamCode;
        const first = String(el?.first_name || '').trim();
        const second = String(el?.second_name || '').trim();
        const webName = String(el?.web_name || '').trim();
        const fullName = formatFullPlayerName(first, second, webName);
        return {
          name: fullName,
          webName: webName || fullName,
          fullName,
          teamCode,
          team: teamName,
          teamKey: normalizeClubKey(teamName),
          pos: FPL_POS_MAP[el?.element_type] || 'MID',
          elementType: Number(el?.element_type) || 0,
          goals: Number(el?.goals_scored) || 0,
          assists: Number(el?.assists) || 0,
          minutes: Number(el?.minutes) || 0,
          points: Number(el?.total_points) || 0,
          form: Number.parseFloat(el?.form) || 0,
          cleanSheets: Number(el?.clean_sheets) || 0,
          saves: Number(el?.saves) || 0,
          ownership: Number.parseFloat(el?.selected_by_percent) || 0,
          status: String(el?.status || 'a').toLowerCase(),
          chance: el?.chance_of_playing_next_round === null || el?.chance_of_playing_next_round === undefined
            ? null
            : Number(el.chance_of_playing_next_round),
          news: String(el?.news || '').replace(/\s+/g, ' ').trim(),
        };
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
        topScorers,
        topAssists,
        topForm,
        cleanSheets,
        highOwnInjuries,
        topScorerByClub,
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
  const num = (key) => {
    const raw = byName.get(key);
    if (raw === undefined || raw === '') return null;
    const v = Number.parseFloat(raw.replace('%', ''));
    return Number.isFinite(v) ? v : null;
  };
  return {
    possessionPct: num('possessionPct'),
    totalShots: num('totalShots'),
    shotsOnTarget: num('shotsOnTarget'),
    wonCorners: num('wonCorners'),
    saves: num('saves'),
  };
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

function buildEspnMatchDetail(homeStats, awayStats, lineups) {
  if (!homeStats || !awayStats) return null;
  if (homeStats.possessionPct === null || awayStats.possessionPct === null) return null;
  const hp = Math.round(homeStats.possessionPct);
  const ap = Math.abs(homeStats.possessionPct + awayStats.possessionPct - 100) <= 1.5 ? 100 - hp : Math.round(awayStats.possessionPct);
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
  };
}

/**
 * Enriches finished matches in `apps/sports/scoreboard/latest` (`results[]`) with compact
 * ESPN box-score comparison stats & formation starting XIs where clubs/competition match.
 */
function attachEspnDetailsToScoreboard(results = [], espnMatches = []) {
  if (!Array.isArray(results) || results.length === 0) return [];
  const withDetail = (Array.isArray(espnMatches) ? espnMatches : []).filter((m) => m && m.detail);
  if (withDetail.length === 0) return results;

  return results.map((r) => {
    if (!r || r.detail) return r;
    const comp = String(r.comp || '').toUpperCase();
    if (comp !== 'PL' && comp !== 'CL') return r;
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

    return matched ? { ...r, detail: matched.detail } : r;
  });
}

async function fetchEspnPlUcl({
  now = new Date(),
  fetchImpl = fetch,
  timeoutMs = DEFAULT_ADAPTER_TIMEOUT_MS,
  maxSummariesPerComp = 6,
  logger = console,
} = {}) {
  const leagues = [
    { slug: 'eng.1', comp: 'PL', name: 'Premier League' },
    { slug: 'uefa.champions', comp: 'CL', name: 'UEFA Champions League' },
  ];
  const matches = [];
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
          const completed = events
            .filter((e) => String(e?.status?.type?.state || '').toLowerCase() === 'post')
            .sort((a, b) => new Date(b?.date || 0).getTime() - new Date(a?.date || 0).getTime())
            .slice(0, maxSummariesPerComp);

          await Promise.all(
            completed.map(async (ev) => {
              const compObj = Array.isArray(ev?.competitions) ? ev.competitions[0] : null;
              const competitors = Array.isArray(compObj?.competitors) ? compObj.competitors : [];
              const homeC = competitors.find((c) => c?.homeAway === 'home') || competitors[0];
              const awayC = competitors.find((c) => c?.homeAway === 'away') || competitors[1];
              if (!homeC || !awayC) return;

              const homeName = cleanDisplayClubName(homeC?.team?.displayName || homeC?.team?.shortDisplayName || '');
              const awayName = cleanDisplayClubName(awayC?.team?.displayName || awayC?.team?.shortDisplayName || '');
              const homeScore = Number.parseInt(homeC?.score, 10);
              const awayScore = Number.parseInt(awayC?.score, 10);
              if (!homeName || !awayName || Number.isNaN(homeScore) || Number.isNaN(awayScore)) return;

              let homeStats = null;
              let awayStats = null;
              let lineups = null;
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
                }
              } catch (sumErr) {
                warnings.push(`ESPN summary ${ev.id}: ${sumErr?.message || String(sumErr)}`);
              }

              const detail = buildEspnMatchDetail(homeStats, awayStats, lineups);
              matches.push({
                id: String(ev.id),
                comp: lg.comp,
                compName: lg.name,
                utcDate: String(ev.date || now.toISOString()),
                home: homeName,
                away: awayName,
                homeKey: normalizeClubKey(homeName),
                awayKey: normalizeClubKey(awayName),
                homeScore,
                awayScore,
                stats: homeStats && awayStats ? { home: homeStats, away: awayStats } : null,
                ...(lineups ? { lineups } : {}),
                ...(detail ? { detail } : {}),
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
      ok: matches.length > 0,
      source: 'espn-soccer',
      records: matches.length,
      data: { matches },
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

/**
 * Parallel orchestrator for all 8 PL + UCL data adapters (strictly fault-isolated).
 */
async function fetchAllPlUclSources({
  env = process.env,
  now = new Date(),
  prefetchedMatches = null,
  enableUnderstat = false,
  fetchImpl = fetch,
  sleepImpl = defaultSleep,
  timeoutMs = DEFAULT_ADAPTER_TIMEOUT_MS,
  clubEloTimeoutMs = CLUBELO_TIMEOUT_MS,
  logger = console,
} = {}) {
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

  const [footballData, fpl, espn, clubElo, bigBalls, uefa, understat, fotMob] = await Promise.all([
    fetchFootballDataPlUcl({ apiKey: env.FOOTBALL_DATA_API_KEY, now, prefetchedMatches, fetchImpl, sleepImpl, timeoutMs, logger }),
    fetchFplPlData({ now, fetchImpl, timeoutMs, logger }),
    fetchEspnPlUcl({ now, fetchImpl, timeoutMs, logger }),
    fetchClubEloRatings({ now, fetchImpl, timeoutMs: clubEloTimeoutMs, logger }),
    fetchBigBallsData({ apiKey: env.BIGBALLSDATA_API_KEY, fetchImpl, timeoutMs, logger }),
    fetchUefaUclMatches({ now, fetchImpl, timeoutMs, logger }),
    understatPromise,
    fetchFotMobPlUcl({ now, fetchImpl, timeoutMs, logger }),
  ]);

  const sources = { footballData, fpl, espn, clubElo, bigBalls, uefa, understat, fotMob };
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

  const pubDate = publishedAt instanceof Date && !Number.isNaN(publishedAt.getTime()) ? publishedAt : new Date();
  return {
    articleId: buildFormulaChangeHashId(formula, coreParts),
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

// Formula 1: ESPN_BOX_SCORE ([MATCH·PL] / [MATCH·UCL])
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
  for (const comp of ['PL', 'CL']) {
    const compMatches = espnMatches
      .filter((m) => m.comp === comp)
      .sort((a, b) => {
        const scoreA = Math.abs(a.homeScore - a.awayScore) * 2 + (a.homeScore + a.awayScore);
        const scoreB = Math.abs(b.homeScore - b.awayScore) * 2 + (b.homeScore + b.awayScore);
        return scoreB - scoreA || new Date(b.utcDate).getTime() - new Date(a.utcDate).getTime();
      });
    const best = compMatches[0];
    if (!best) continue;

    const compLabel = comp === 'PL' ? 'Premier League' : 'UEFA Champions League';
    const tag = comp === 'PL' ? 'MATCH·PL' : 'MATCH·UCL';
    const dateStr = formatHumanDate(best.utcDate);
    const hs = best.stats.home;
    const as = best.stats.away;
    const hPoss = Math.round(hs.possessionPct);
    const aPoss = Math.abs(hs.possessionPct + as.possessionPct - 100) <= 1.5 ? 100 - hPoss : Math.round(as.possessionPct);

    let lead;
    let s1;
    if (best.homeScore > best.awayScore) {
      lead = `${best.home} beat ${best.away} ${best.homeScore}-${best.awayScore} in ${compLabel}`;
      s1 = `${best.home} defeated ${best.away} ${best.homeScore}-${best.awayScore} in the ${compLabel}${dateStr ? ` on ${dateStr}` : ''}.`;
    } else if (best.awayScore > best.homeScore) {
      lead = `${best.away} beat ${best.home} ${best.awayScore}-${best.homeScore} in ${compLabel}`;
      s1 = `${best.away} defeated ${best.home} ${best.awayScore}-${best.homeScore} away in the ${compLabel}${dateStr ? ` on ${dateStr}` : ''}.`;
    } else {
      lead = `${best.home} and ${best.away} drew ${best.homeScore}-${best.awayScore} in ${compLabel}`;
      s1 = `${best.home} and ${best.away} drew ${best.homeScore}-${best.awayScore} in the ${compLabel}${dateStr ? ` on ${dateStr}` : ''}.`;
    }
    const s2 = `${best.home} had ${hPoss}% ball possession with ${hs.totalShots} total shots and ${hs.shotsOnTarget} shots on target.`;
    const s3 = `${best.away} had ${aPoss}% ball possession with ${as.totalShots} total shots and ${as.shotsOnTarget} shots on target.`;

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
      priority: comp === 'CL' ? 96 : 95,
    });
    if (story) stories.push(story);
  }
  return stories;
}

// Formula 2: CLUBELO_UPSET ([UPSET·PL] / [UPSET·UCL])
function buildClubEloUpsetStories(sources, now = new Date()) {
  const ratings = sources?.clubElo?.data?.ratingsByKey || {};
  if (Object.keys(ratings).length === 0) return [];

  const finished = getMergedFinishedMatches(sources);
  const upsets = [];

  for (const m of finished) {
    if (m.comp !== 'PL' && m.comp !== 'CL') continue;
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

    const compLabel = m.comp === 'PL' ? 'Premier League' : 'UEFA Champions League';
    const tag = m.comp === 'PL' ? 'UPSET·PL' : 'UPSET·UCL';
    const dateStr = formatHumanDate(m.utcDate);

    const story = makeFormulaStory({
      formula: 'CLUBELO_UPSET',
      tag,
      src: `${compLabel} Rating Upset`,
      coreParts: [m.comp, winnerKey, loserKey, wScore, lScore, wElo.elo, lElo.elo],
      lead: `${winner} upset ${loser} ${wScore}-${lScore} in ${compLabel}`,
      lines: [
        `${winner} defeated ${loser} ${wScore}-${lScore}${homeWon ? '' : ' away'} in the ${compLabel}${dateStr ? ` on ${dateStr}` : ''}.`,
        `${loser} entered the match with an Elo rating of ${lElo.elo}, which was ${gap} points higher than ${winner} on ${wElo.elo}.`,
      ],
      publishedAt: new Date(m.utcDate || now),
      priority: 100 + Math.min(30, Math.floor(gap / 10)),
    });
    if (story) upsets.push({ gap, story });
  }

  upsets.sort((a, b) => b.gap - a.gap);
  return upsets.slice(0, 2).map((u) => u.story);
}

// Formula 3: FPL_SCORERS_RACE ([STAT·PL])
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
    lines.push(
      `${name1} of ${s1.team} and ${name2} of ${s2.team} are tied for first in the Premier League goalscoring race with ${s1.goals} goals each.`
    );
  } else {
    lines.push(
      `${name1} of ${s1.team} leads the Premier League scoring chart with ${s1.goals} goals, ${gap} ${gap === 1 ? 'goal' : 'goals'} ahead of ${name2} of ${s2.team} on ${s2.goals} goals.`
    );
  }

  const topAssist = assists[0];
  if (topAssist) {
    lines.push(
      `${topAssist.name} of ${topAssist.team} leads the Premier League in assists with ${topAssist.assists} assists.`
    );
  } else if (scorers[2]) {
    const s3 = scorers[2];
    lines.push(`${s3.name || s3.player} of ${s3.team} sits third with ${s3.goals} goals.`);
  }

  return makeFormulaStory({
    formula: 'FPL_SCORERS_RACE',
    tag: 'STAT·PL',
    src: 'Premier League Scoring Stats',
    coreParts: [name1, s1.goals, name2, s2.goals, topAssist?.name || '', topAssist?.assists || 0],
    lead: `Premier League Golden Boot race led by ${name1}`,
    lines,
    publishedAt: now,
    priority: 88,
  });
}

// Formula 4: UCL_SCORERS_RACE ([STAT·UCL])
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
    lines.push(
      `${p1.player} of ${p1.team} and ${p2.player} of ${p2.team} share top spot in the UEFA Champions League scoring chart with ${p1.goals} goals each.`
    );
  } else {
    lines.push(
      `${p1.player} of ${p1.team} leads the UEFA Champions League scoring chart with ${p1.goals} goals, ${gap} ${gap === 1 ? 'goal' : 'goals'} ahead of ${p2.player} of ${p2.team} on ${p2.goals} goals.`
    );
  }

  if (p1.playedMatches > 0) {
    lines.push(
      `${p1.player} has recorded ${p1.goals} goals and ${p1.assists} assists in ${p1.playedMatches} Champions League matches.`
    );
  } else if (list[2]) {
    const p3 = list[2];
    lines.push(`${p3.player} of ${p3.team} follows with ${p3.goals} Champions League goals.`);
  }

  return makeFormulaStory({
    formula: 'UCL_SCORERS_RACE',
    tag: 'STAT·UCL',
    src: 'UEFA Champions League Scoring Stats',
    coreParts: [p1.player, p1.goals, p1.assists, p1.playedMatches, p2.player, p2.goals],
    lead: `Champions League top scorers led by ${p1.player}`,
    lines,
    publishedAt: now,
    priority: 86,
  });
}

// Formula 5: UNDERSTAT_XG_GAP ([XG·PL])
function buildUnderstatXgGapStory(sources, now = new Date()) {
  const usTeams = sources?.understat?.data?.teams || [];
  const fmTeams = sources?.fotMob?.data?.PL?.xgTable || [];
  const teams = usTeams.length > 0 ? usTeams : fmTeams;
  if (teams.length === 0) return null;

  const ranked = [...teams]
    .filter((t) => Math.abs(t.ptsDiff) >= UNDERSTAT_XG_MIN_GAP)
    .sort((a, b) => Math.abs(b.ptsDiff) - Math.abs(a.ptsDiff));

  const best = ranked[0];
  if (!best) return null;

  const over = best.ptsDiff > 0;
  const absGap = round1(Math.abs(best.ptsDiff));
  const xGStr = round1(best.xG);
  const xPtsStr = round1(best.xPTS);

  return makeFormulaStory({
    formula: 'UNDERSTAT_XG_GAP',
    tag: 'XG·PL',
    src: 'Premier League Expected Points',
    coreParts: [best.teamKey, best.rank, best.points, best.goals, xGStr, xPtsStr, best.xRank],
    lead: `${best.team} ${over ? 'outperforming' : 'trailing'} Premier League expected points by ${absGap}`,
    lines: [
      `${best.team} are ${ordinalEn(best.rank)} in the Premier League with ${best.points} points and ${best.goals} goals scored.`,
      `Their expected goals stand at ${xGStr} with ${xPtsStr} expected points, which places them ${ordinalEn(best.xRank)} in the expected table by a gap of ${absGap} points.`,
    ],
    publishedAt: now,
    priority: 90,
  });
}

// Formula 6: TABLE_RACE ([TABLE·PL] / [TABLE·UCL])
function buildTableRaceStories(sources, now = new Date()) {
  const stories = [];
  for (const comp of ['PL', 'CL']) {
    const st = getMergedStandings(sources, comp);
    if (!st || st.total.length < 2) continue;

    const p1 = st.total[0];
    const p2 = st.total[1];
    const gap = p1.points - p2.points;
    const compLabel = comp === 'PL' ? 'Premier League' : 'UEFA Champions League';
    const tag = comp === 'PL' ? 'TABLE·PL' : 'TABLE·UCL';

    const homeRow = st.home.find((r) => r.teamKey === p1.teamKey) || null;
    const lines = [];
    if (gap === 0) {
      lines.push(
        `${p1.team} lead the ${compLabel} on goal difference ahead of ${p2.team}, with both clubs on ${p1.points} points after ${p1.playedGames} matches.`
      );
    } else {
      lines.push(
        `${p1.team} lead the ${compLabel} with ${p1.points} points after ${p1.playedGames} matches, ${gap} ${gap === 1 ? 'point' : 'points'} ahead of ${p2.team} on ${p2.points} points.`
      );
    }
    if (p1.goalDifference === p2.goalDifference) {
      lines.push(
        `Both ${p1.team} and ${p2.team} hold a goal difference of ${formatSignedInt(p1.goalDifference)}.`
      );
    } else {
      lines.push(
        `${p1.team} hold a goal difference of ${formatSignedInt(p1.goalDifference)} compared to ${formatSignedInt(p2.goalDifference)} for ${p2.team}.`
      );
    }
    if (homeRow && homeRow.playedGames > 0) {
      const wLbl = homeRow.won === 1 ? 'win' : 'wins';
      const dLbl = homeRow.draw === 1 ? 'draw' : 'draws';
      const lLbl = homeRow.lost === 1 ? 'loss' : 'losses';
      lines.push(
        `At home, ${p1.team} have recorded ${homeRow.won} ${wLbl}, ${homeRow.draw} ${dLbl}, and ${homeRow.lost} ${lLbl}.`
      );
    }

    const story = makeFormulaStory({
      formula: 'TABLE_RACE',
      tag,
      src: `${compLabel} Standings`,
      coreParts: [comp, p1.teamKey, p1.points, p1.playedGames, p1.goalDifference, p2.teamKey, p2.points, homeRow?.won || 0, homeRow?.draw || 0, homeRow?.lost || 0],
      lead: `${p1.team} lead ${compLabel} ahead of ${p2.team}`,
      lines,
      publishedAt: now,
      priority: comp === 'PL' ? 85 : 82,
    });
    if (story) stories.push(story);
  }
  return stories;
}

// Formula 7: FPL_INJURY_ALERT ([INJ·PL])
function buildFplInjuryAlertStory(sources, now = new Date()) {
  const injuries = sources?.fpl?.data?.highOwnInjuries || [];
  if (injuries.length === 0) return null;

  const upcomingPl = getMergedUpcomingMatches(sources, 'PL');
  // Prefer an unavailable/doubtful high-ownership star whose club has an upcoming scheduled PL fixture
  let chosen = null;
  let nextFix = null;
  for (const p of injuries) {
    const fx = upcomingPl.find((m) => m.homeKey === p.teamKey || m.awayKey === p.teamKey);
    if (fx) {
      chosen = p;
      nextFix = fx;
      break;
    }
  }
  if (!chosen) chosen = injuries[0];

  const statusText =
    chosen.status === 's'
      ? 'is suspended'
      : chosen.chance !== null && chosen.chance > 0
        ? `is doubtful with a ${chosen.chance}% chance of playing`
        : 'is ruled out through injury';

  const lines = [
    `${chosen.name} of ${chosen.team} ${statusText} ahead of the next Premier League round.`,
  ];

  const coreParts = [chosen.name, chosen.teamKey, chosen.status, chosen.chance ?? -1, chosen.news.slice(0, 40)];

  if (nextFix) {
    const isHome = nextFix.homeKey === chosen.teamKey;
    const opp = isHome ? nextFix.away : nextFix.home;
    const dateStr = formatHumanDate(nextFix.utcDate);
    lines.push(
      `${chosen.team} ${isHome ? 'plays at home against' : 'plays away against'} ${opp}${dateStr ? ` on ${dateStr}` : ''}.`
    );
    coreParts.push(opp, String(nextFix.utcDate || '').slice(0, 10));
  } else {
    const cleanReport = formatCleanInjurySentence(chosen.news);
    if (cleanReport) lines.push(cleanReport);
  }

  return makeFormulaStory({
    formula: 'FPL_INJURY_ALERT',
    tag: 'INJ·PL',
    src: 'Premier League Availability',
    coreParts,
    lead: `${chosen.team} availability update on ${chosen.name}`,
    lines,
    publishedAt: now,
    priority: 84,
  });
}

// Formula 8: PL_BIG_PREVIEW ([MATCH·PL])
function buildPlBigPreviewStory(sources, now = new Date()) {
  const plStandings = getMergedStandings(sources, 'PL');
  const upcomingPl = getMergedUpcomingMatches(sources, 'PL');
  if (!plStandings || upcomingPl.length === 0) return null;

  const rowByKey = new Map(plStandings.total.map((r) => [r.teamKey, r]));
  const scorerByClub = sources?.fpl?.data?.topScorerByClub || {};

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
    `${ordinalEn(hRow.position)}-placed ${fx.home} plays at home against ${ordinalEn(aRow.position)}-placed ${fx.away} in the Premier League${dateStr ? ` on ${dateStr}` : ''}.`,
    `${fx.home} have ${hRow.points} points from ${hRow.playedGames} matches, while ${fx.away} have ${aRow.points} points from ${aRow.playedGames} matches.`,
  ];

  const hTop = scorerByClub[fx.homeKey];
  const aTop = scorerByClub[fx.awayKey];
  if (hTop && aTop) {
    lines.push(
      `${hTop.name} leads ${fx.home} with ${hTop.goals} league goals, and ${aTop.name} leads ${fx.away} with ${aTop.goals} league goals.`
    );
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
      hTop?.name || '',
      hTop?.goals || 0,
      aTop?.name || '',
      aTop?.goals || 0,
    ],
    lead: `${fx.home} plays at home against ${fx.away} in the Premier League`,
    lines,
    publishedAt: now,
    priority: 92,
  });
}

/**
 * Generates up to `maxStories` (default 8) high-signal, numbers-only PL + UCL formula stories
 * from merged multi-source data, strictly validated for LLM-safe phrasing and change-only dedup.
 */
function buildPlUclFormulaStories({ sources, maxStories = MAX_PL_UCL_FORMULA_STORIES, now = new Date() } = {}) {
  const cap = Math.max(1, Math.min(8, Number(maxStories) || MAX_PL_UCL_FORMULA_STORIES));
  const candidates = [];

  const add = (itemOrArr) => {
    if (!itemOrArr) return;
    if (Array.isArray(itemOrArr)) {
      for (const it of itemOrArr) {
        if (it) candidates.push(it);
      }
    } else {
      candidates.push(itemOrArr);
    }
  };

  // Run all 8 deterministic formulas
  add(buildClubEloUpsetStories(sources, now));
  add(buildEspnBoxScoreStories(sources, now));
  add(buildPlBigPreviewStory(sources, now));
  add(buildUnderstatXgGapStory(sources, now));
  add(buildFplScorersRaceStory(sources, now));
  add(buildUclScorersRaceStory(sources, now));
  add(buildTableRaceStories(sources, now));
  add(buildFplInjuryAlertStory(sources, now));

  // Prioritize diversity across all 8 formulas first, then fill up to cap by priority
  candidates.sort((a, b) => (b._priority || 0) - (a._priority || 0));
  const selected = [];
  const seenIds = new Set();
  const seenFormulas = new Set();

  // Pass 1: 1 top story per distinct formula
  for (const c of candidates) {
    if (selected.length >= cap) break;
    if (seenIds.has(c.articleId) || seenFormulas.has(c.formula)) continue;
    seenIds.add(c.articleId);
    seenFormulas.add(c.formula);
    selected.push(c);
  }
  // Pass 2: fill remaining slots (e.g., second league TABLE_RACE or ESPN_BOX_SCORE)
  for (const c of candidates) {
    if (selected.length >= cap) break;
    if (seenIds.has(c.articleId)) continue;
    seenIds.add(c.articleId);
    selected.push(c);
  }

  return selected.map(({ _priority, ...clean }) => clean);
}

module.exports = {
  DEFAULT_ADAPTER_TIMEOUT_MS,
  CLUBELO_TIMEOUT_MS,
  MAX_PL_UCL_FORMULA_STORIES,
  CLUBELO_UPSET_MIN_GAP,
  UNDERSTAT_XG_MIN_GAP,
  FPL_INJURY_MIN_OWNERSHIP,
  normalizeClubKey,
  cleanDisplayClubName,
  formatFullPlayerName,
  formatCleanInjurySentence,
  getSeasonYears,
  validateLlmSafeEnglish,
  buildFormulaChangeHashId,
  parseClubEloCsv,
  parseUnderstatLeagueJson,
  parseFotMobNextData,
  extractEspnRosterLineup,
  buildEspnMatchDetail,
  attachEspnDetailsToScoreboard,
  fetchFootballDataPlUcl,
  fetchFplPlData,
  fetchEspnPlUcl,
  fetchClubEloRatings,
  fetchBigBallsData,
  fetchUefaUclMatches,
  fetchUnderstatPlXg,
  fetchFotMobPlUcl,
  fetchAllPlUclSources,
  buildEspnBoxScoreStories,
  buildClubEloUpsetStories,
  buildFplScorersRaceStory,
  buildUclScorersRaceStory,
  buildUnderstatXgGapStory,
  buildTableRaceStories,
  buildFplInjuryAlertStory,
  buildPlBigPreviewStory,
  buildPlUclFormulaStories,
};
