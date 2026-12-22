'use strict';

/**
 * Part 12.2: TheSportsDB v1 Adapter (`functions/thesportsdb.js`)
 * --------------------------------------------------------------
 * Uses `THESPORTSDB_KEY` from env (never hardcoded). 24h in-memory cache.
 * Supports: lookuptv, eventstv, eventshighlights, lookupplayer, lookuphonours,
 * lookupmilestones, and Ethiopian Premier League (league 4959).
 */

const CACHE_TTL_MS = 24 * 3600 * 1000;
const ETHIOPIAN_PREMIER_LEAGUE_ID = '4959';
const _cache = new Map();

function resolveTheSportsDbConfig(env = process.env) {
  const key = String(env.THESPORTSDB_KEY || '').trim();
  return { key, configured: Boolean(key), baseUrl: key ? `https://www.thesportsdb.com/api/v1/json/${encodeURIComponent(key)}` : '' };
}

async function fetchTsdbJson(endpointPath, { env = process.env, fetchImpl = fetch, timeoutMs = 8000 } = {}) {
  const cfg = resolveTheSportsDbConfig(env);
  if (!cfg.configured) return null;
  const cacheKey = `${cfg.baseUrl}/${endpointPath}`;
  const hit = _cache.get(cacheKey);
  if (hit && Date.now() - hit.ts < CACHE_TTL_MS) return hit.data;

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetchImpl(cacheKey, { signal: ctrl.signal });
    if (!res.ok) return null;
    const data = await res.json();
    _cache.set(cacheKey, { ts: Date.now(), data });
    return data;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchEthiopianPremierLeagueEvents(opts = {}) {
  const [next, past] = await Promise.all([
    fetchTsdbJson(`eventsnextleague.php?id=${ETHIOPIAN_PREMIER_LEAGUE_ID}`, opts),
    fetchTsdbJson(`eventspastleague.php?id=${ETHIOPIAN_PREMIER_LEAGUE_ID}`, opts),
  ]);
  return {
    leagueId: ETHIOPIAN_PREMIER_LEAGUE_ID,
    upcoming: Array.isArray(next?.events) ? next.events : [],
    recent: Array.isArray(past?.events) ? past.events : [],
  };
}

async function fetchEventTvAndHighlights(eventId, opts = {}) {
  const id = encodeURIComponent(String(eventId || '').trim());
  if (!id) return { tv: [], highlights: [] };
  const [tv, hl] = await Promise.all([
    fetchTsdbJson(`lookuptv.php?id=${id}`, opts),
    fetchTsdbJson(`eventshighlights.php?id=${id}`, opts),
  ]);
  return {
    tv: Array.isArray(tv?.tvevent) ? tv.tvevent : [],
    highlights: Array.isArray(hl?.tvhighlights) ? hl.tvhighlights : [],
  };
}

async function fetchPlayerMilestonesAndHonours(playerId, opts = {}) {
  const id = encodeURIComponent(String(playerId || '').trim());
  if (!id) return { player: null, honours: [], milestones: [] };
  const [pl, hon, mil] = await Promise.all([
    fetchTsdbJson(`lookupplayer.php?id=${id}`, opts),
    fetchTsdbJson(`lookuphonours.php?id=${id}`, opts),
    fetchTsdbJson(`lookupmilestones.php?id=${id}`, opts),
  ]);
  return {
    player: Array.isArray(pl?.players) ? pl.players[0] : null,
    honours: Array.isArray(hon?.honours) ? hon.honours : [],
    milestones: Array.isArray(mil?.milestones) ? mil.milestones : [],
  };
}

function normalizeTsdbMatch(ev) {
  if (!ev || typeof ev !== 'object') return null;
  return {
    fixture: {
      id: String(ev.idEvent || ''),
      league: ev.strLeague || '',
      date: ev.dateEvent || '',
      home: ev.strHomeTeam || '',
      away: ev.strAwayTeam || '',
      homeScore: ev.intHomeScore !== null && ev.intHomeScore !== undefined && ev.intHomeScore !== '' ? Number(ev.intHomeScore) : null,
      awayScore: ev.intAwayScore !== null && ev.intAwayScore !== undefined && ev.intAwayScore !== '' ? Number(ev.intAwayScore) : null,
    },
    status: ev.strStatus || 'FT',
    events: [],
    stats: null,
    lineups: null,
    players: null,
    standingsBefore: null,
    standingsAfter: null,
    h2h: [],
    odds: null,
    prediction: null,
    source: 'thesportsdb',
  };
}

module.exports = {
  ETHIOPIAN_PREMIER_LEAGUE_ID,
  resolveTheSportsDbConfig,
  fetchTsdbJson,
  fetchEthiopianPremierLeagueEvents,
  fetchEventTvAndHighlights,
  fetchPlayerMilestonesAndHonours,
  normalizeTsdbMatch,
};
