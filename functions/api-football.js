'use strict';

/**
 * API-Football (`api-football.com`) Quota-Safe Secondary Enrichment Adapter
 * -------------------------------------------------------------------------
 * Zero external dependencies (native Node 20 `fetch`).
 *
 * Designed as a fault-isolated secondary enrichment source alongside `football-data.org`:
 *   - Reads `process.env.API_FOOTBALL_KEY` (`x-apisports-key` header).
 *   - If unset, fails softly and returns empty/null enrichments (zero breakage).
 *   - Honors `x-ratelimit-requests-remaining` / `x-ratelimit-Remaining` headers.
 *   - Enforces a hard per-sync call budget (`MAX_API_FOOTBALL_CALLS_PER_SYNC = 12`).
 *   - Caches finished fixture details & H2H records in memory (and optional Firestore)
 *     so completed fixtures are never re-fetched unnecessarily.
 */

const API_FOOTBALL_BASE_URL = 'https://v3.football.api-sports.io';
const DEFAULT_MAX_API_FOOTBALL_CALLS_PER_SYNC = 12;
const DEFAULT_TIMEOUT_MS = 9000;

const ACTIVE_LEAGUE_IDS = Object.freeze({
  PL: 39,
  PD: 140,
  SA: 135,
  CL: 2,
});

const MEMORY_CACHE = new Map();

function createApiFootballBudget(maxCalls = DEFAULT_MAX_API_FOOTBALL_CALLS_PER_SYNC) {
  const cap = Math.max(0, Number(maxCalls) || DEFAULT_MAX_API_FOOTBALL_CALLS_PER_SYNC);
  return {
    maxCalls: cap,
    used: 0,
    cacheHits: 0,
    cacheMisses: 0,
    rateLimitRemaining: null,
    exhausted: false,
    canCall() {
      if (this.exhausted) return false;
      if (this.used >= this.maxCalls) return false;
      if (typeof this.rateLimitRemaining === 'number' && this.rateLimitRemaining <= 1) return false;
      return true;
    },
    recordCall(remainingHeader) {
      this.used += 1;
      if (remainingHeader !== null && remainingHeader !== undefined && remainingHeader !== '') {
        const n = Number(remainingHeader);
        if (Number.isFinite(n)) {
          this.rateLimitRemaining = n;
          if (n <= 1) this.exhausted = true;
        }
      }
      if (this.used >= this.maxCalls) this.exhausted = true;
    },
  };
}

function getApiKey(env = process.env) {
  return String(env?.API_FOOTBALL_KEY || '').trim();
}

async function readCache(cacheKey, { db = null, ttlMs = 12 * 3600 * 1000 } = {}) {
  const now = Date.now();
  const mem = MEMORY_CACHE.get(cacheKey);
  if (mem && now - mem.ts <= ttlMs) {
    return mem.value;
  }
  if (db) {
    try {
      const snap = await db.collection('apps').doc('sports').collection('cache_api_football').doc(cacheKey).get();
      if (snap && snap.exists) {
        const data = snap.data() || {};
        if (data.ts && now - Number(data.ts) <= ttlMs && data.value !== undefined) {
          MEMORY_CACHE.set(cacheKey, { ts: Number(data.ts), value: data.value });
          return data.value;
        }
      }
    } catch {
      // Cache read failure is non-fatal
    }
  }
  return null;
}

async function writeCache(cacheKey, value, { db = null } = {}) {
  const ts = Date.now();
  MEMORY_CACHE.set(cacheKey, { ts, value });
  if (db) {
    try {
      await db
        .collection('apps')
        .doc('sports')
        .collection('cache_api_football')
        .doc(cacheKey)
        .set({ ts, value }, { merge: true });
    } catch {
      // Cache write failure is non-fatal
    }
  }
}

async function apiFootballGet(
  endpointPath,
  params = {},
  {
    env = process.env,
    budget = null,
    fetchImpl = fetch,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    logger = console,
  } = {}
) {
  const apiKey = getApiKey(env);
  if (!apiKey) {
    return { ok: false, skipped: true, reason: 'missing_api_key', response: [] };
  }
  if (budget && !budget.canCall()) {
    return { ok: false, skipped: true, reason: 'budget_or_ratelimit_exhausted', response: [] };
  }

  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params || {})) {
    if (v !== undefined && v !== null && v !== '') qs.set(k, String(v));
  }
  const url = `${API_FOOTBALL_BASE_URL}${endpointPath}${qs.toString() ? `?${qs.toString()}` : ''}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetchImpl(url, {
      method: 'GET',
      headers: {
        'x-apisports-key': apiKey,
        Accept: 'application/json',
      },
      signal: controller.signal,
    });

    const rem =
      resp?.headers?.get?.('x-ratelimit-requests-remaining') ??
      resp?.headers?.get?.('x-ratelimit-Remaining') ??
      null;
    if (budget) budget.recordCall(rem);

    if (!resp.ok) {
      if (logger?.warn) logger.warn(`[API-Football] HTTP ${resp.status} for ${endpointPath}`);
      return { ok: false, skipped: false, reason: `http_${resp.status}`, response: [] };
    }

    const json = await resp.json();
    const list = Array.isArray(json?.response) ? json.response : [];
    return { ok: true, skipped: false, reason: '', response: list };
  } catch (err) {
    if (logger?.warn) {
      logger.warn(`[API-Football] Request failed for ${endpointPath}: ${err?.message || err}`);
    }
    return { ok: false, skipped: false, reason: 'fetch_error', response: [] };
  } finally {
    clearTimeout(timer);
  }
}

// ---------------------------------------------------------------------------
// 1. Head-to-Head (H2H) Normalization
// ---------------------------------------------------------------------------

function normalizeH2HFixtures(rawFixtures, teamAId, teamBId) {
  const list = Array.isArray(rawFixtures) ? rawFixtures : [];
  if (!list.length) {
    return {
      total: 0,
      teamAWins: 0,
      teamBWins: 0,
      draws: 0,
      winlessStreak: 0,
      yearsSinceLastWin: 0,
      lastMeetingScore: '',
    };
  }

  // Sort newest first
  const sorted = [...list].sort((a, b) => {
    const ta = Date.parse(a?.fixture?.date || '') || 0;
    const tb = Date.parse(b?.fixture?.date || '') || 0;
    return tb - ta;
  });

  const aId = Number(teamAId);
  const bId = Number(teamBId);
  let teamAWins = 0;
  let teamBWins = 0;
  let draws = 0;
  let winlessStreak = 0;
  let foundTeamAWin = false;
  let lastTeamAWinMs = null;

  for (const fx of sorted) {
    const hId = Number(fx?.teams?.home?.id);
    const awId = Number(fx?.teams?.away?.id);
    const hg = Number(fx?.goals?.home);
    const ag = Number(fx?.goals?.away);
    if (!Number.isFinite(hg) || !Number.isFinite(ag)) continue;

    let aGoals = hg;
    let bGoals = ag;
    if (hId === bId || awId === aId) {
      aGoals = ag;
      bGoals = hg;
    }

    if (aGoals > bGoals) {
      teamAWins++;
      if (!foundTeamAWin) {
        foundTeamAWin = true;
        const ms = Date.parse(fx?.fixture?.date || '');
        if (Number.isFinite(ms)) lastTeamAWinMs = ms;
      }
    } else if (bGoals > aGoals) {
      teamBWins++;
      if (!foundTeamAWin) winlessStreak++;
    } else {
      draws++;
      if (!foundTeamAWin) winlessStreak++;
    }
  }

  const latest = sorted[0];
  const lhg = latest?.goals?.home;
  const lag = latest?.goals?.away;
  const lastMeetingScore = Number.isFinite(Number(lhg)) && Number.isFinite(Number(lag)) ? `${lhg}-${lag}` : '';

  let yearsSinceLastWin = 0;
  if (lastTeamAWinMs) {
    yearsSinceLastWin = Math.max(0, Math.floor((Date.now() - lastTeamAWinMs) / (365.25 * 24 * 3600 * 1000)));
  } else if (sorted.length > 0 && winlessStreak === sorted.length) {
    const oldestMs = Date.parse(sorted[sorted.length - 1]?.fixture?.date || '');
    if (Number.isFinite(oldestMs)) {
      yearsSinceLastWin = Math.max(1, Math.floor((Date.now() - oldestMs) / (365.25 * 24 * 3600 * 1000)));
    }
  }

  return {
    total: teamAWins + teamBWins + draws,
    teamAWins,
    teamBWins,
    draws,
    winlessStreak,
    yearsSinceLastWin,
    lastMeetingScore,
  };
}

async function fetchApiFootballH2H(teamAId, teamBId, last = 10, opts = {}) {
  const a = Number(teamAId);
  const b = Number(teamBId);
  if (!Number.isFinite(a) || !Number.isFinite(b) || a <= 0 || b <= 0) {
    return normalizeH2HFixtures([], a, b);
  }
  const cacheKey = `h2h_${a}_${b}_${last}`;
  const cached = await readCache(cacheKey, { db: opts.db, ttlMs: 24 * 3600 * 1000 });
  if (cached) {
    if (opts.budget) opts.budget.cacheHits += 1;
    return cached;
  }
  if (opts.budget) opts.budget.cacheMisses += 1;

  const res = await apiFootballGet('/fixtures/headtohead', { h2h: `${a}-${b}`, last }, opts);
  const normalized = normalizeH2HFixtures(res.response, a, b);
  if (res.ok && normalized.total > 0) {
    await writeCache(cacheKey, normalized, { db: opts.db });
  }
  return normalized;
}

// ---------------------------------------------------------------------------
// 2. Fixture Details (Events + Stats + Lineups)
// ---------------------------------------------------------------------------

function parseStatVal(raw) {
  if (raw === null || raw === undefined) return 0;
  const s = String(raw).replace('%', '').trim();
  const n = Number(s);
  return Number.isFinite(n) ? n : 0;
}

function normalizeFixtureDetails(rawFixture) {
  const fx = rawFixture || {};
  const rawEvents = Array.isArray(fx.events) ? fx.events : [];
  const subInPlayers = new Set();

  for (const ev of rawEvents) {
    if (String(ev?.type || '').toLowerCase() === 'subst') {
      const subIn = String(ev?.assist?.name || ev?.player?.name || '').trim().toLowerCase();
      if (subIn) subInPlayers.add(subIn);
    }
  }

  const events = rawEvents.map((ev) => {
    const type = String(ev?.type || '').trim();
    const detail = String(ev?.detail || '').trim();
    const player = String(ev?.player?.name || '').trim();
    const assist = String(ev?.assist?.name || '').trim();
    const team = String(ev?.team?.name || '').trim();
    const min = Number(ev?.time?.elapsed || 0) + Number(ev?.time?.extra || 0);
    const isGoal = type.toLowerCase() === 'goal' && !/missed/i.test(detail);
    const missedPen = /missed\s+penalty/i.test(detail);
    const isSubGoal = isGoal && player && subInPlayers.has(player.toLowerCase());
    return {
      min,
      type,
      detail,
      player,
      assist,
      team,
      isSubGoal: Boolean(isSubGoal),
      missedPen: Boolean(missedPen),
    };
  });

  const statsArr = Array.isArray(fx.statistics) ? fx.statistics : [];
  const readTeamStat = (teamIdx, labels) => {
    const bucket = statsArr[teamIdx]?.statistics;
    if (!Array.isArray(bucket)) return 0;
    for (const lbl of labels) {
      const found = bucket.find((x) => String(x?.type || '').toLowerCase() === lbl.toLowerCase());
      if (found) return parseStatVal(found.value);
    }
    return 0;
  };

  const stats = {
    poss: [readTeamStat(0, ['Ball Possession']), readTeamStat(1, ['Ball Possession'])],
    shots: [readTeamStat(0, ['Total Shots']), readTeamStat(1, ['Total Shots'])],
    sot: [readTeamStat(0, ['Shots on Goal']), readTeamStat(1, ['Shots on Goal'])],
    corners: [readTeamStat(0, ['Corner Kicks']), readTeamStat(1, ['Corner Kicks'])],
    saves: [readTeamStat(0, ['Goalkeeper Saves']), readTeamStat(1, ['Goalkeeper Saves'])],
    fouls: [readTeamStat(0, ['Fouls']), readTeamStat(1, ['Fouls'])],
    yc: [readTeamStat(0, ['Yellow Cards']), readTeamStat(1, ['Yellow Cards'])],
    rc: [readTeamStat(0, ['Red Cards']), readTeamStat(1, ['Red Cards'])],
  };

  const lineups = (Array.isArray(fx.lineups) ? fx.lineups : []).map((ln) => ({
    team: String(ln?.team?.name || '').trim(),
    formation: String(ln?.formation || '').trim(),
    startXI: (Array.isArray(ln?.startXI) ? ln.startXI : [])
      .map((p) => String(p?.player?.name || '').trim())
      .filter(Boolean),
  }));

  return { events, stats, lineups };
}

async function fetchApiFootballFixtureDetails(fixtureId, opts = {}) {
  const id = Number(fixtureId);
  if (!Number.isFinite(id) || id <= 0) {
    return { events: [], stats: { poss: [0, 0], shots: [0, 0], sot: [0, 0], corners: [0, 0], saves: [0, 0], fouls: [0, 0], yc: [0, 0], rc: [0, 0] }, lineups: [] };
  }
  const cacheKey = `fx_detail_${id}`;
  const cached = await readCache(cacheKey, { db: opts.db, ttlMs: 48 * 3600 * 1000 });
  if (cached) {
    if (opts.budget) opts.budget.cacheHits += 1;
    return cached;
  }
  if (opts.budget) opts.budget.cacheMisses += 1;

  const res = await apiFootballGet('/fixtures', { id }, opts);
  const rawFx = res.response[0] || null;
  const normalized = normalizeFixtureDetails(rawFx);
  if (res.ok && rawFx) {
    await writeCache(cacheKey, normalized, { db: opts.db });
  }
  return normalized;
}

// ---------------------------------------------------------------------------
// 3. Fixture Injuries (Marquee T-3h Previews)
// ---------------------------------------------------------------------------

async function fetchApiFootballInjuries(fixtureId, opts = {}) {
  const id = Number(fixtureId);
  if (!Number.isFinite(id) || id <= 0) return [];

  const cacheKey = `fx_inj_${id}`;
  const cached = await readCache(cacheKey, { db: opts.db, ttlMs: 3 * 3600 * 1000 });
  if (cached) {
    if (opts.budget) opts.budget.cacheHits += 1;
    return cached;
  }
  if (opts.budget) opts.budget.cacheMisses += 1;

  const res = await apiFootballGet('/injuries', { fixture: id }, opts);
  const normalized = (res.response || [])
    .map((item) => ({
      player: String(item?.player?.name || '').trim(),
      team: String(item?.team?.name || '').trim(),
      type: String(item?.player?.type || '').trim(),
      reason: String(item?.player?.reason || '').trim(),
    }))
    .filter((x) => x.player && x.team);

  if (res.ok) {
    await writeCache(cacheKey, normalized, { db: opts.db });
  }
  return normalized;
}

function clearApiFootballMemoryCache() {
  MEMORY_CACHE.clear();
}

module.exports = {
  API_FOOTBALL_BASE_URL,
  DEFAULT_MAX_API_FOOTBALL_CALLS_PER_SYNC,
  ACTIVE_LEAGUE_IDS,
  createApiFootballBudget,
  fetchApiFootballH2H,
  fetchApiFootballFixtureDetails,
  fetchApiFootballInjuries,
  normalizeH2HFixtures,
  normalizeFixtureDetails,
  clearApiFootballMemoryCache,
};
