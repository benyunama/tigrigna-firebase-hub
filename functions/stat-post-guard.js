'use strict';

/**
 * Part 17.4: Stat, Projection, Title-Chance & xG Post Rules (`functions/stat-post-guard.js`)
 * ------------------------------------------------------------------------------------------
 * Stops repeated title-chance/projection/xG posts (e.g. Arsenal 83.3% repeating daily):
 *   - Projections: at most once per league per 7 days (after round finishes), UNLESS a real
 *     change occurs (>= 10pp move, crosses 50/75/90/99%, favourite changes, or relegation top-3 changes).
 *   - Never post the same rounded whole-percent numbers twice (hash check).
 *   - No title-chance posts before matchday 10 (`too_early`).
 *   - xG / expected-points cards: max 1 per team per 7 days, only when gap >= 5, always silent.
 */

const crypto = require('node:crypto');

const SEVEN_DAYS_MS = 7 * 24 * 3600 * 1000;
const THRESHOLDS = [50, 75, 90, 99];

function hashRoundedProjection(leagueCode, entries = []) {
  const norm = (Array.isArray(entries) ? entries : [])
    .slice(0, 5)
    .map((e) => `${String(e.team || '').toLowerCase()}:${Math.round(Number(e.pct) || 0)}`)
    .sort()
    .join('|');
  return crypto.createHash('sha256').update(`${String(leagueCode || '').toUpperCase()}::${norm}`).digest('hex').slice(0, 16);
}

function detectProjectionRealChange(prevEntries = [], currEntries = []) {
  if (!Array.isArray(prevEntries) || prevEntries.length === 0) return { changed: false, reason: '' };
  const prevMap = new Map(prevEntries.map((e) => [String(e.team || '').toLowerCase(), Math.round(Number(e.pct) || 0)]));
  const prevFav = String(prevEntries[0]?.team || '').toLowerCase();
  const currFav = String(currEntries[0]?.team || '').toLowerCase();
  if (prevFav && currFav && prevFav !== currFav) {
    return { changed: true, reason: 'favourite_changed' };
  }
  for (const c of currEntries) {
    const k = String(c.team || '').toLowerCase();
    const currPct = Math.round(Number(c.pct) || 0);
    const prevPct = prevMap.has(k) ? prevMap.get(k) : null;
    if (prevPct === null) continue;
    if (Math.abs(currPct - prevPct) >= 10) {
      return { changed: true, reason: `move_10pp:${k}(${prevPct}->${currPct})` };
    }
    for (const th of THRESHOLDS) {
      if ((prevPct < th && currPct >= th) || (prevPct >= th && currPct < th)) {
        return { changed: true, reason: `crossed_${th}:${k}` };
      }
    }
  }
  return { changed: false, reason: '' };
}

/**
 * Evaluates whether a projection/title-chance post is allowed under Part 17.4.
 */
function evaluateProjectionPost({
  leagueCode = 'PL',
  matchday = 15,
  entries = [],
  prevState = null,
  nowMs = Date.now(),
} = {}) {
  if (Number(matchday) < 10) {
    return { allow: false, loud: false, reason: 'too_early', hash: '' };
  }

  const hash = hashRoundedProjection(leagueCode, entries);
  if (prevState && prevState.hash === hash) {
    return { allow: false, loud: false, reason: 'unchanged', hash };
  }

  const realChange = detectProjectionRealChange(prevState?.entries || [], entries);
  const lastPostedMs = Number(prevState?.postedAtMs || 0);
  const withinCooldown = lastPostedMs > 0 && nowMs - lastPostedMs < SEVEN_DAYS_MS;

  if (withinCooldown && !realChange.changed) {
    return { allow: false, loud: false, reason: 'cooldown', hash };
  }

  return {
    allow: true,
    loud: realChange.changed, // silent unless rule 2 triggered it
    reason: realChange.changed ? realChange.reason : 'weekly_round_complete',
    hash,
  };
}

/**
 * Evaluates whether an xG / expected-points card is allowed under Part 17.4.6.
 */
function evaluateXgPost({ team = '', gap = 0, prevTeamPostedAtMs = 0, nowMs = Date.now() } = {}) {
  if (Math.abs(Number(gap) || 0) < 5) {
    return { allow: false, loud: false, reason: 'gap_below_5' };
  }
  if (prevTeamPostedAtMs > 0 && nowMs - prevTeamPostedAtMs < SEVEN_DAYS_MS) {
    return { allow: false, loud: false, reason: 'cooldown' };
  }
  return { allow: true, loud: false, reason: 'xg_gap_5plus' };
}

module.exports = {
  SEVEN_DAYS_MS,
  hashRoundedProjection,
  detectProjectionRealChange,
  evaluateProjectionPost,
  evaluateXgPost,
};
