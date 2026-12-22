'use strict';

/**
 * Part 12.4–12.6: Angle Engine v2 (Shadow Mode behind `ANGLE_ENGINE=v2`, default `v1`)
 * ------------------------------------------------------------------------------------
 * Pure-function detectors over normalized match objects + history, applying
 * `config/angles_catalog.json` scoring (`priority * context_weight`), `suppress_rules`,
 * `merge_rules`, women's-fixture pre-filter, and cross-API disagreement holds.
 */

const fs = require('node:fs');
const path = require('node:path');
const { shouldRejectSource } = require('./publishing-guards');

const CATALOG = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'config', 'angles_catalog.json'), 'utf8'));
const ANGLE_BY_CODE = new Map(CATALOG.angles.map((a) => [a.code, a]));

function hasCrossApiDisagreement(primaryMatch, secondaryMatch) {
  if (!primaryMatch || !secondaryMatch) return false;
  const p = primaryMatch.fixture || {};
  const s = secondaryMatch.fixture || {};
  if (p.homeScore !== null && s.homeScore !== null && p.homeScore !== s.homeScore) return true;
  if (p.awayScore !== null && s.awayScore !== null && p.awayScore !== s.awayScore) return true;
  return false;
}

const IMPLEMENTED_ANGLES_V2 = Object.freeze([
  'PRE_TITLE_DECIDER', 'PRE_DERBY', 'PRE_KNOCKOUT_STAKES',
  'PRE_RELEGATION_SIXPOINTER', 'PRE_STREAK_ON_LINE', 'PRE_KEY_ABSENCE',
  'FT_POSTPONED', 'FT_LATE_WINNER', 'FT_UPSET', 'FT_COMEBACK_BIG', 'FT_COMEBACK',
  'FT_THRASHING', 'FT_GOALLESS_DRAW', 'FT_GOAL_FEST', 'FT_PENALTY_DECIDER',
  'FT_OWN_GOAL_DECIDER', 'FT_RED_CARD', 'FT_STANDARD',
  'PL_HATTRICK', 'PL_BRACE',
  'HR_PLAYER_SCORED', 'HR_PLAYER_DEBUT', 'HR_LOCAL_LEAGUE_RESULT', 'HR_NT_RESULT',
]);

function detectMatchAnglesV2(match, { secondaryMatch = null, followedClubs = new Set(), hornPlayers = new Set(), derbies = [] } = {}) {
  const f = match?.fixture || {};
  const leagueStr = `${f.league || ''} ${f.home || ''} ${f.away || ''}`;
  // Women's fixtures must be filtered before detection (Part 12.7)
  if (shouldRejectSource({ title: leagueStr, snippet: '', url: '', checkThin: false }).reason === 'womens_football') {
    return { status: 'filtered_womens', lead: null, support: [], fired: [] };
  }
  if (hasCrossApiDisagreement(match, secondaryMatch)) {
    return { status: 'held_api_disagreement', lead: null, support: [], fired: [] };
  }

  const status = String(match?.status || '').toUpperCase();
  const events = Array.isArray(match?.events) ? match.events : [];
  const fired = [];

  // Pre-match priority-5 angles
  if (status === 'NS' || status === 'SCHEDULED' || status === 'TIMED') {
    const hRank = Number(match?.standingsBefore?.homeRank || 0);
    const aRank = Number(match?.standingsBefore?.awayRank || 0);
    if (hRank >= 1 && hRank <= 2 && aRank >= 1 && aRank <= 2) {
      fired.push({ code: 'PRE_TITLE_DECIDER', facts: { homeRank: hRank, awayRank: aRank }, evidence: `ranks=${hRank}v${aRank}` });
    }
    const pairKey = [String(f.home || '').toLowerCase(), String(f.away || '').toLowerCase()].sort().join('|');
    if (derbies.includes(pairKey)) {
      fired.push({ code: 'PRE_DERBY', facts: { home: f.home, away: f.away }, evidence: `derby=${pairKey}` });
    }
    if (/\b(?:final|semi-final|quarter-final|round of 16|knockout)\b/i.test(String(f.round || ''))) {
      fired.push({ code: 'PRE_KNOCKOUT_STAKES', facts: { round: f.round }, evidence: `round=${f.round}` });
    }
    const totalTeams = Number(match?.standingsBefore?.totalTeams || 20);
    if (hRank >= totalTeams - 3 && aRank >= totalTeams - 3 && hRank > 0 && aRank > 0) {
      fired.push({ code: 'PRE_RELEGATION_SIXPOINTER', facts: { homeRank: hRank, awayRank: aRank }, evidence: `rel=${hRank}v${aRank}` });
    }
    const hUnb = Number(match?.history?.homeUnbeaten || 0);
    const aUnb = Number(match?.history?.awayUnbeaten || 0);
    const hWinless = Number(match?.history?.homeWinless || 0);
    const aWinless = Number(match?.history?.awayWinless || 0);
    if (hUnb >= 8 || aUnb >= 8 || hWinless >= 5 || aWinless >= 5) {
      fired.push({ code: 'PRE_STREAK_ON_LINE', facts: { hUnb, aUnb, hWinless, aWinless }, evidence: `streak` });
    }
    if (Array.isArray(match?.keyAbsences) && match.keyAbsences.length > 0) {
      fired.push({ code: 'PRE_KEY_ABSENCE', facts: { player: match.keyAbsences[0] }, evidence: `absent=${match.keyAbsences[0]}` });
    }
  } else if (status === 'PST' || status === 'POSTPONED' || status === 'ABD' || status === 'ABANDONED') {
    fired.push({ code: 'FT_POSTPONED', facts: { status }, evidence: `status=${status}` });
  } else if (f.homeScore !== null && f.awayScore !== null) {
    const h = Number(f.homeScore);
    const a = Number(f.awayScore);
    const diff = Math.abs(h - a);

    // Horn local league & national team results
    if (/ethiopian\s+premier\s+league/i.test(String(f.league || ''))) {
      fired.push({ code: 'HR_LOCAL_LEAGUE_RESULT', facts: { home: f.home, away: f.away, homeScore: h, awayScore: a }, evidence: `league=${f.league}` });
    }
    if (/\b(?:eritrea|ethiopia)\b/i.test(`${f.home || ''} ${f.away || ''}`)) {
      fired.push({ code: 'HR_NT_RESULT', facts: { home: f.home, away: f.away, homeScore: h, awayScore: a }, evidence: `nt=${f.home}v${f.away}` });
    }
    // Horn player scored / debut
    const hornScorer = events.find((e) => e.type === 'Goal' && hornPlayers.has(String(e.player || '').toLowerCase()));
    if (hornScorer) {
      fired.push({ code: 'HR_PLAYER_SCORED', facts: { player: hornScorer.player, min: hornScorer.min }, evidence: `horn=${hornScorer.player}` });
    }
    const hornDebut = events.find((e) => e.isDebut && hornPlayers.has(String(e.player || '').toLowerCase()));
    if (hornDebut) {
      fired.push({ code: 'HR_PLAYER_DEBUT', facts: { player: hornDebut.player }, evidence: `horn_debut=${hornDebut.player}` });
    }
    // Big upset (rank gap >= 10 and lower-ranked team wins)
    const hRank = Number(match?.standingsBefore?.homeRank || 0);
    const aRank = Number(match?.standingsBefore?.awayRank || 0);
    if (hRank > 0 && aRank > 0 && ((h > a && hRank - aRank >= 10) || (a > h && aRank - hRank >= 10))) {
      fired.push({ code: 'FT_UPSET', facts: { homeRank: hRank, awayRank: aRank }, evidence: `upset=${hRank}v${aRank}` });
    }
    // Comeback / Big comeback
    if (f.htHome !== undefined && f.htAway !== undefined) {
      if ((f.htHome - f.htAway <= -2 && h > a) || (f.htAway - f.htHome <= -2 && a > h)) {
        fired.push({ code: 'FT_COMEBACK_BIG', facts: { ht: `${f.htHome}-${f.htAway}`, ft: `${h}-${a}` }, evidence: `comeback=${f.htHome}-${f.htAway}->${h}-${a}` });
      } else if ((f.htHome < f.htAway && h > a) || (f.htAway < f.htHome && a > h)) {
        fired.push({ code: 'FT_COMEBACK', facts: { ht: `${f.htHome}-${f.htAway}`, ft: `${h}-${a}` }, evidence: `comeback=${f.htHome}-${f.htAway}->${h}-${a}` });
      }
    }
    if (diff >= 4) fired.push({ code: 'FT_THRASHING', facts: { homeScore: h, awayScore: a }, evidence: `margin=${diff}` });
    if (h === 0 && a === 0) fired.push({ code: 'FT_GOALLESS_DRAW', facts: { homeScore: 0, awayScore: 0 }, evidence: '0-0' });
    if (h + a >= 6) fired.push({ code: 'FT_GOAL_FEST', facts: { totalGoals: h + a }, evidence: `goals=${h + a}` });
    // Deciding penalty or own goal
    if (diff === 1) {
      const lastGoal = [...events].reverse().find((e) => e.type === 'Goal');
      if (lastGoal?.isPenalty) fired.push({ code: 'FT_PENALTY_DECIDER', facts: { player: lastGoal.player, min: lastGoal.min }, evidence: `pen=${lastGoal.min}` });
      if (lastGoal?.ownGoal) fired.push({ code: 'FT_OWN_GOAL_DECIDER', facts: { player: lastGoal.player, min: lastGoal.min }, evidence: `og=${lastGoal.min}` });
    }
    // Late winner (min >= 85)
    const lateGoal = events.find((e) => e.type === 'Goal' && Number(e.min) >= 85);
    if (lateGoal && diff === 1) {
      fired.push({ code: 'FT_LATE_WINNER', facts: { scorer: lateGoal.player, min: lateGoal.min }, evidence: `min=${lateGoal.min}` });
    }
    // Hat-trick vs brace
    const goalCounts = new Map();
    for (const e of events) {
      if (e.type === 'Goal' && e.player && !e.ownGoal) {
        goalCounts.set(e.player, (goalCounts.get(e.player) || 0) + 1);
      }
    }
    for (const [pl, cnt] of goalCounts.entries()) {
      if (cnt >= 3) fired.push({ code: 'PL_HATTRICK', facts: { player: pl, goals: cnt }, evidence: `${pl}:${cnt}` });
      else if (cnt === 2) fired.push({ code: 'PL_BRACE', facts: { player: pl, goals: cnt }, evidence: `${pl}:${cnt}` });
    }
    // Red card
    const red = events.find((e) => e.type === 'RedCard');
    if (red) fired.push({ code: 'FT_RED_CARD', facts: { player: red.player, min: red.min }, evidence: `red=${red.min}` });

    // Standard fallback
    fired.push({ code: 'FT_STANDARD', facts: { homeScore: h, awayScore: a }, evidence: `${h}-${a}` });
  }

  // Apply suppress_rules from catalog
  const firedSet = new Set(fired.map((x) => x.code));
  const hidden = new Set();
  for (const rule of CATALOG.suppress_rules || []) {
    if (rule.winner === '*' && firedSet.size > 1) {
      for (const h of rule.hides) hidden.add(h);
    } else if (firedSet.has(rule.winner)) {
      for (const h of rule.hides) {
        if (h === '*') {
          for (const c of firedSet) if (c !== rule.winner) hidden.add(c);
        } else {
          hidden.add(h);
        }
      }
    }
  }

  const isFollowed = followedClubs.has(String(f.home || '').toLowerCase()) || followedClubs.has(String(f.away || '').toLowerCase());
  const hasHorn = events.some((e) => hornPlayers.has(String(e.player || '').toLowerCase()));
  const weight = hasHorn ? 2.0 : isFollowed ? 1.5 : 1.0;

  const active = fired
    .filter((x) => !hidden.has(x.code))
    .map((x) => {
      const meta = ANGLE_BY_CODE.get(x.code) || { priority: 1 };
      return { ...x, score: (Number(meta.priority) || 1) * weight };
    })
    .sort((a, b) => b.score - a.score);

  return {
    status: 'ok',
    lead: active[0] || null,
    support: active.slice(1, 3),
    fired: active,
  };
}

module.exports = {
  IMPLEMENTED_ANGLES_V2,
  detectMatchAnglesV2,
  hasCrossApiDisagreement,
};
