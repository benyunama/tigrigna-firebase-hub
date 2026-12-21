'use strict';

/**
 * Premier League Editorial Story-Angle Engine (`functions/story-angle-engine.js`)
 * -------------------------------------------------------------------------------
 * Deterministic `$0 GPU` classifiers, timing gates, delta triggers, and 5-angle
 * player stats synthesis powered by our live PL data adapters (`football-data.org`,
 * `espn-soccer`, `espn-schedules`, `fpl-api`, `fpl-fixtures`, `fotmob`, `clubelo`).
 *
 * Guarantees:
 *   - Every emitted story has `editorialPriority` (0-100), deterministic `deltaHash`,
 *     `angle`, and non-repeating consecutive `skeletonId`.
 *   - 100% digit parity between `enBody` and deterministic Eritrean Tigrigna `tiBody`.
 */

const crypto = require('node:crypto');
const { isMesatiEligibleMatch } = require('./entities-normalizer');
const { renderDeterministicTigrignaWithMeta } = require('./tigrigna-nlg-templates');
const { normalizeRosterPlayer } = require('./player-enricher');

const BIG6_PL_CLUB_KEYS = new Set([
  'arsenal',
  'chelsea',
  'liverpool',
  'man city',
  'man united',
  'tottenham',
]);

const DEFAULT_FAVORITE_CLUBS = Object.freeze([
  'Arsenal',
  'Liverpool',
  'Manchester City',
  'Manchester United',
  'Chelsea',
  'Real Madrid',
  'Barcelona',
]);

function resolveFavoriteClubs(rawOrEnv) {
  let raw = '';
  if (Array.isArray(rawOrEnv)) {
    raw = rawOrEnv.join(',');
  } else if (typeof rawOrEnv === 'string') {
    raw = rawOrEnv;
  } else if (rawOrEnv && typeof rawOrEnv === 'object') {
    raw = String(rawOrEnv.FAVORITE_CLUBS || '');
  }
  const list = raw
    .split(/[,;|]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const effective = list.length > 0 ? list : [...DEFAULT_FAVORITE_CLUBS];
  const keys = new Set(effective.map((c) => normalizePlClubKey(c)).filter(Boolean));
  return { list: effective, keys };
}

const MONTH_NAMES_EN = Object.freeze([
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
]);

function normalizePlClubKey(raw) {
  const s = String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\b(?:fc|afc)\b/g, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const map = {
    'manchester city': 'man city',
    'man city': 'man city',
    'manchester united': 'man united',
    'man united': 'man united',
    'man utd': 'man united',
    'tottenham hotspur': 'tottenham',
    spurs: 'tottenham',
    'newcastle united': 'newcastle',
    'west ham united': 'west ham',
    'wolverhampton wanderers': 'wolves',
    wolverhampton: 'wolves',
    'brighton and hove albion': 'brighton',
    'brighton hove': 'brighton',
    'nottm forest': 'nottingham forest',
    'ipswich town': 'ipswich',
    'leicester city': 'leicester',
    'leeds united': 'leeds',
    'hull city': 'hull',
    hull: 'hull',
  };
  return map[s] || s;
}

function formatHumanDate(iso) {
  const d = new Date(String(iso || ''));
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

function round1(n) {
  const v = Number(n);
  return Number.isFinite(v) ? v.toFixed(1) : '0.0';
}

function computeDeltaHash(namespace, parts = []) {
  const raw = [namespace, ...(Array.isArray(parts) ? parts : [parts])]
    .map((x) => String(x ?? '').trim().toLowerCase())
    .join('|');
  return crypto.createHash('sha256').update(raw).digest('hex').slice(0, 20);
}

// ============================================================================
// 1. FIXTURE TIMING GATE (T-24h..T-18h Tier-1 | T-3h..T-1h Matchday Build-Up)
// ============================================================================
function classifyPlFixtureWindow(fixture, { standingsByKey = new Map(), now = new Date() } = {}) {
  if (!fixture || !fixture.home || !fixture.away || !fixture.utcDate) {
    return { emit: false, window: 'INVALID_FIXTURE', tierReason: '', editorialPriority: 0, hoursUntilKickoff: NaN };
  }
  const nowMs = now instanceof Date ? now.getTime() : Number(now) || Date.now();
  const koMs = new Date(fixture.utcDate).getTime();
  if (!Number.isFinite(koMs)) {
    return { emit: false, window: 'INVALID_DATE', tierReason: '', editorialPriority: 0, hoursUntilKickoff: NaN };
  }

  const hoursUntilKickoff = (koMs - nowMs) / 3600000;
  const homeKey = fixture.homeKey || normalizePlClubKey(fixture.home);
  const awayKey = fixture.awayKey || normalizePlClubKey(fixture.away);
  const hRow = standingsByKey.get(homeKey);
  const aRow = standingsByKey.get(awayKey);
  const homePos = Number(hRow?.position) || 99;
  const awayPos = Number(aRow?.position) || 99;

  const isDerbyOrRival = isMesatiEligibleMatch({ home: fixture.home, away: fixture.away, homePos: 99, awayPos: 99 });
  const isTop5Clash = homePos <= 5 && awayPos <= 5;
  const isRelegationSixPointer = homePos >= 16 && homePos <= 20 && awayPos >= 16 && awayPos <= 20;
  const isTop8Clash = homePos <= 8 && awayPos <= 8;
  const isBig6Match = BIG6_PL_CLUB_KEYS.has(homeKey) || BIG6_PL_CLUB_KEYS.has(awayKey);

  // Window 1: T-24h to T-18h (Tier-1 only: Top-5 clash, known PL derby/rivalry, or bottom-5 6-pointer)
  if (hoursUntilKickoff >= 18 && hoursUntilKickoff <= 24) {
    if (isDerbyOrRival || isTop5Clash || isRelegationSixPointer) {
      const tierReason = isDerbyOrRival
        ? 'DERBY_RIVALRY'
        : isTop5Clash
          ? 'TOP5_CLASH'
          : 'RELEGATION_SIX_POINTER';
      const priority = isDerbyOrRival ? 94 : isTop5Clash ? 92 : 86;
      return { emit: true, window: 'T_24_TO_18', tierReason, editorialPriority: priority, hoursUntilKickoff };
    }
    return { emit: false, window: 'ROUTINE_FIXTURE', tierReason: '', editorialPriority: 0, hoursUntilKickoff };
  }

  // Window 2: T-3h to T-1h (Top-8 clash or Big-6 match)
  if (hoursUntilKickoff >= 1 && hoursUntilKickoff <= 3) {
    if (isTop8Clash || isBig6Match || isDerbyOrRival) {
      const tierReason = isDerbyOrRival ? 'DERBY_RIVALRY' : isTop8Clash ? 'TOP8_CLASH' : 'BIG6_MATCHDAY';
      const priority = isDerbyOrRival ? 96 : isTop8Clash ? 93 : 88;
      return { emit: true, window: 'T_3_TO_1', tierReason, editorialPriority: priority, hoursUntilKickoff };
    }
    return { emit: false, window: 'ROUTINE_FIXTURE', tierReason: '', editorialPriority: 0, hoursUntilKickoff };
  }

  return { emit: false, window: 'OUTSIDE_WINDOW', tierReason: '', editorialPriority: 0, hoursUntilKickoff };
}

function buildPlFixturePreviewCandidates({
  upcomingPl = [],
  standingsTotal = [],
  fplData = null,
  formByKey = {},
  now = new Date(),
} = {}) {
  const standingsByKey = new Map(standingsTotal.map((r) => [r.teamKey || normalizePlClubKey(r.team), r]));
  const scorerByClub = fplData?.topScorerByClub || {};
  const injuries = fplData?.highOwnInjuries || [];
  const candidates = [];

  for (const fx of Array.isArray(upcomingPl) ? upcomingPl : []) {
    const gate = classifyPlFixtureWindow(fx, { standingsByKey, now });
    if (!gate.emit) continue;

    const homeKey = fx.homeKey || normalizePlClubKey(fx.home);
    const awayKey = fx.awayKey || normalizePlClubKey(fx.away);
    const hRow = standingsByKey.get(homeKey);
    const aRow = standingsByKey.get(awayKey);
    if (!hRow || !aRow) continue;

    const dateStr = formatHumanDate(fx.utcDate);
    const rawKo = String(fx.utcDate || '').slice(11, 16);
    const kickoffTime = /^\d{2}:\d{2}$/.test(rawKo) && rawKo !== '00:00' ? rawKo : '';
    const isRivalry = isMesatiEligibleMatch({ home: fx.home, away: fx.away, homePos: 99, awayPos: 99 });
    const hTop = scorerByClub[homeKey] || null;
    const aTop = scorerByClub[awayKey] || null;
    const hForm = formByKey[`PL:${homeKey}`] || null;
    const clubInjury =
      injuries.find((p) => p.teamKey === homeKey || p.teamKey === awayKey) || null;

    // Suppress routine kickoff previews: require a non-obvious hidden signal (key injury, top-scorer duel, derby/relegation 6-pointer, or sharp form divergence)
    const hasHiddenSignal = Boolean(
      clubInjury ||
        isRivalry ||
        gate.tierReason === 'RELEGATION_SIX_POINTER' ||
        (hRow.position <= 4 && aRow.position <= 4) ||
        (hTop && aTop && hTop.goals >= 6 && aTop.goals >= 6) ||
        (hForm && hForm.played >= 4 && (hForm.wins >= 4 || hForm.wins <= 1))
    );
    if (!hasHiddenSignal) continue;

    const lines = [
      `${fx.home} faces ${fx.away} in the Premier League${dateStr ? ` on ${dateStr}${kickoffTime ? ` at ${kickoffTime}` : ''}` : ''}.`,
      `${fx.home} are ${ordinalEn(hRow.position)} with ${hRow.points} points and ${fx.away} are ${ordinalEn(aRow.position)} with ${aRow.points}.`,
    ];

    if (clubInjury && hTop && hTop.goals > 0) {
      lines.push(`${hTop.name} has ${hTop.goals} goals while ${clubInjury.name} of ${clubInjury.team} is an availability doubt.`);
    } else if (clubInjury) {
      lines.push(`${clubInjury.name} of ${clubInjury.team} is a key availability doubt before kickoff.`);
    } else if (hTop && aTop && hTop.goals > 0 && aTop.goals > 0) {
      lines.push(`${hTop.name} has ${hTop.goals} goals while ${aTop.name} has ${aTop.goals} goals.`);
    } else if (hForm && hForm.played >= 2) {
      lines.push(`${fx.home} won ${hForm.wins} of their last ${hForm.played} Premier League matches.`);
    } else {
      lines.push(`${fx.home} hold a goal difference of ${formatSignedInt(hRow.goalDifference)} across ${hRow.playedGames} matches.`);
    }

    const deltaHash = computeDeltaHash('PL_FIXTURE_PREVIEW', [
      gate.window,
      homeKey,
      awayKey,
      hRow.position,
      hRow.points,
      aRow.position,
      aRow.points,
      String(fx.utcDate).slice(0, 10),
      clubInjury?.name || '',
    ]);

    candidates.push({
      formula: 'PL_FIXTURE_PREVIEW',
      angle: `${gate.window}:${gate.tierReason}`,
      tag: 'MATCH·PL',
      src: 'Premier League Match Preview',
      deltaHash,
      articleId: `leon_data_${deltaHash}`,
      editorialPriority: gate.editorialPriority,
      publishedAt: now,
      lead: `${fx.home} faces ${fx.away} in the Premier League`,
      lines,
      nlg: {
        template: 'PL_FIXTURE_PREVIEW',
        vars: {
          window: gate.window,
          tierReason: gate.tierReason,
          home: fx.home,
          away: fx.away,
          dateStr,
          kickoffTime,
          isRivalry,
          homePos: hRow.position,
          homePts: hRow.points,
          awayPos: aRow.position,
          awayPts: aRow.points,
          homePlayed: hRow.playedGames,
          homeGd: formatSignedInt(hRow.goalDifference),
          homeScorer: hTop?.name || '',
          homeScorerGoals: hTop?.goals || 0,
          awayScorer: aTop?.name || '',
          awayScorerGoals: aTop?.goals || 0,
          injuryPlayer: clubInjury?.name || '',
          injuryClub: clubInjury?.team || '',
          formWins: hForm && hForm.played >= 2 ? hForm.wins : null,
          formPlayed: hForm && hForm.played >= 2 ? hForm.played : 0,
        },
      },
    });
  }

  // Cap to max 1 non-obvious hidden-signal PL preview per sync run
  return candidates.sort((a, b) => b.editorialPriority - a.editorialPriority).slice(0, 1);
}

// ============================================================================
// 2. RESULT STORY-ANGLE CLASSIFIER (6 Angles: 0-45m+ Post-FT)
// ============================================================================
function classifyPlResultAngle(
  match,
  { standingsByKey = new Map(), espnMatch = null, fplFixture = null, eloRatings = null, now = new Date() } = {}
) {
  if (!match || typeof match.homeScore !== 'number' || typeof match.awayScore !== 'number') {
    return { emit: false, angle: 'INVALID_RESULT', editorialPriority: 0 };
  }

  const homeKey = match.homeKey || normalizePlClubKey(match.home);
  const awayKey = match.awayKey || normalizePlClubKey(match.away);
  const hs = match.homeScore;
  const as = match.awayScore;
  const isDraw = hs === as;
  const homeWon = hs > as;
  const winnerKey = homeWon ? homeKey : awayKey;
  const loserKey = homeWon ? awayKey : homeKey;

  const hRow = standingsByKey.get(homeKey);
  const aRow = standingsByKey.get(awayKey);
  const homePos = Number(hRow?.position) || 0;
  const awayPos = Number(aRow?.position) || 0;
  const winnerPos = homeWon ? homePos : awayPos;
  const loserPos = homeWon ? awayPos : homePos;

  const htHome = typeof match.htHome === 'number' ? match.htHome : match.score?.halfTime?.home;
  const htAway = typeof match.htAway === 'number' ? match.htAway : match.score?.halfTime?.away;
  const hasHt = typeof htHome === 'number' && typeof htAway === 'number';

  const nowMs = now instanceof Date ? now.getTime() : Number(now) || Date.now();
  const koMs = new Date(match.utcDate || nowMs).getTime();
  const postFtMinutes = Number.isFinite(koMs) ? Math.max(0, Math.round((nowMs - (koMs + 110 * 60000)) / 60000)) : 0;

  // 1. COMEBACK: HT deficit overturned to win (or >=2-goal HT deficit turned into a draw)
  if (hasHt) {
    const wonFromBehind = (htHome < htAway && hs > as) || (htAway < htHome && as > hs);
    const twoGoalDrawRescue = isDraw && Math.abs(htHome - htAway) >= 2;
    if (wonFromBehind || twoGoalDrawRescue) {
      return { emit: true, angle: 'COMEBACK', editorialPriority: 97, postFtMinutes, htHome, htAway };
    }
  }

  // 2. TEN_MAN_RESULT: Red card in match
  const events = Array.isArray(espnMatch?.events) && espnMatch.events.length > 0
    ? espnMatch.events
    : Array.isArray(match.events)
      ? match.events
      : [];
  const evRedCard = events.find((e) => e && e.kind === 'RC');
  const redCard =
    fplFixture?.topRedCard ||
    match.topRedCard ||
    (Array.isArray(match.redCards) && match.redCards[0]) ||
    (evRedCard ? { name: evRedCard.player, team: evRedCard.team === 'h' ? match.home : match.away, min: evRedCard.min } : null);
  if (redCard) {
    return { emit: true, angle: 'TEN_MAN_RESULT', editorialPriority: 95, postFtMinutes, redCard };
  }

  // 2b. LATE_DRAMA: Winning goal or equalizer scored at minute >= 80
  const goalEvents = events.filter((e) => e && e.kind === 'G' && Number(e.min) >= 80);
  if (goalEvents.length > 0) {
    const winningSide = isDraw ? null : homeWon ? 'h' : 'a';
    const decisive = isDraw
      ? goalEvents[goalEvents.length - 1]
      : goalEvents.filter((g) => g.team === winningSide).slice(-1)[0] || null;
    if (decisive && (isDraw || Math.abs(hs - as) <= 2)) {
      return {
        emit: true,
        angle: 'LATE_DRAMA',
        editorialPriority: 96,
        postFtMinutes,
        lateGoalMin: Number(decisive.min),
        lateGoalPlayer: decisive.player,
        lateGoalTeam: decisive.team === 'h' ? match.home : match.away,
        lateGoalIsEqualizer: isDraw,
      };
    }
  }

  // 3. SHOCK_UPSET: Rank gap >= 8 OR ClubElo diff >= 150
  if (!isDraw) {
    const rankGap = winnerPos > 0 && loserPos > 0 ? winnerPos - loserPos : 0;
    const wElo = eloRatings?.[winnerKey]?.elo || 0;
    const lElo = eloRatings?.[loserKey]?.elo || 0;
    const eloGap = wElo > 0 && lElo > 0 ? Math.round(lElo - wElo) : 0;
    if (rankGap >= 8 || eloGap >= 150) {
      return {
        emit: true,
        angle: 'SHOCK_UPSET',
        editorialPriority: 94,
        postFtMinutes,
        rankGap,
        eloGap,
        wElo: Math.round(wElo),
        lElo: Math.round(lElo),
      };
    }
  }

  // 4. SMASH_AND_GRAB: Winner had < 40% possession OR fewer shots on target than loser
  const box = espnMatch?.stats || match.stats || null;
  if (!isDraw && box && box.home && box.away) {
    const winStats = homeWon ? box.home : box.away;
    const loseStats = homeWon ? box.away : box.home;
    const lowPoss = typeof winStats.possessionPct === 'number' && winStats.possessionPct < 40;
    const fewerOnTarget =
      typeof winStats.shotsOnTarget === 'number' &&
      typeof loseStats.shotsOnTarget === 'number' &&
      winStats.shotsOnTarget < loseStats.shotsOnTarget;
    if (lowPoss || fewerOnTarget) {
      return { emit: true, angle: 'SMASH_AND_GRAB', editorialPriority: 92, postFtMinutes };
    }
  }

  // 5. GOAL_FEST: Margin >= 3 OR total goals >= 5
  if (Math.abs(hs - as) >= 3 || hs + as >= 5) {
    return { emit: true, angle: 'GOAL_FEST', editorialPriority: 90, postFtMinutes };
  }

  // 6. MARQUEE_RESULT: Top-4 clash OR known PL derby/rivalry
  if (isMesatiEligibleMatch({ home: match.home, away: match.away, homePos, awayPos })) {
    return { emit: true, angle: 'MARQUEE_RESULT', editorialPriority: 89, postFtMinutes };
  }

  return { emit: false, angle: 'ROUTINE_RESULT', editorialPriority: 0, postFtMinutes };
}

function buildPlResultAngleCandidates({
  finishedPl = [],
  standingsTotal = [],
  espnMatches = [],
  fplFixtures = [],
  eloRatings = null,
  now = new Date(),
} = {}) {
  const standingsByKey = new Map(standingsTotal.map((r) => [r.teamKey || normalizePlClubKey(r.team), r]));
  const findCrossJoin = (arr, m) => {
    const hk = m.homeKey || normalizePlClubKey(m.home);
    const ak = m.awayKey || normalizePlClubKey(m.away);
    const day = String(m.utcDate || '').slice(0, 10);
    return (Array.isArray(arr) ? arr : []).find((x) => {
      if (!x) return false;
      const xh = x.homeKey || normalizePlClubKey(x.home);
      const xa = x.awayKey || normalizePlClubKey(x.away);
      if (xh !== hk || xa !== ak) return false;
      if (day && x.utcDate && Math.abs(new Date(day).getTime() - new Date(String(x.utcDate).slice(0, 10)).getTime()) > 2 * 86400000) {
        return false;
      }
      return true;
    }) || null;
  };

  const candidates = [];
  for (const m of Array.isArray(finishedPl) ? finishedPl : []) {
    if (m.comp && m.comp !== 'PL') continue;
    const espnMatch = findCrossJoin(espnMatches, m);
    const fplFixture = findCrossJoin(fplFixtures, m);
    const verdict = classifyPlResultAngle(m, { standingsByKey, espnMatch, fplFixture, eloRatings, now });
    if (!verdict.emit) continue;

    const homeKey = m.homeKey || normalizePlClubKey(m.home);
    const awayKey = m.awayKey || normalizePlClubKey(m.away);
    const isDraw = m.homeScore === m.awayScore;
    const homeWon = m.homeScore > m.awayScore;
    const winner = homeWon ? m.home : m.away;
    const loser = homeWon ? m.away : m.home;
    const wRow = standingsByKey.get(homeWon ? homeKey : awayKey);
    const lRow = standingsByKey.get(homeWon ? awayKey : homeKey);
    const hRow = standingsByKey.get(homeKey);
    const aRow = standingsByKey.get(awayKey);
    const dateStr = formatHumanDate(m.utcDate);

    const box = espnMatch?.stats || m.stats || null;
    const hasBoxScore = Boolean(
      box?.home &&
        box?.away &&
        box.home.possessionPct !== null &&
        box.away.possessionPct !== null &&
        box.home.totalShots !== null &&
        box.away.totalShots !== null &&
        box.home.shotsOnTarget !== null &&
        box.away.shotsOnTarget !== null
    );
    const hPoss = hasBoxScore ? Math.round(box.home.possessionPct) : 0;
    const aPoss = hasBoxScore
      ? Math.abs(box.home.possessionPct + box.away.possessionPct - 100) <= 1.5
        ? 100 - hPoss
        : Math.round(box.away.possessionPct)
      : 0;

    const events = Array.isArray(espnMatch?.events) && espnMatch.events.length > 0
      ? espnMatch.events
      : Array.isArray(m.events)
        ? m.events
        : [];
    const goalEvents = events.filter((e) => e && e.kind === 'G' && e.player && typeof e.min === 'number');
    const winSide = homeWon ? 'h' : 'a';
    const winnerGoalEvents = isDraw ? goalEvents : goalEvents.filter((e) => e.team === winSide);
    const primaryGoalEvents = winnerGoalEvents.length > 0 ? winnerGoalEvents : goalEvents;

    let primaryScorers = !isDraw && !homeWon
      ? fplFixture?.goals?.away || []
      : fplFixture?.goals?.home || fplFixture?.goals?.away || [];
    const primaryScorerTeam = !isDraw && !homeWon ? m.away : m.home;
    if (primaryScorers.length === 0 && primaryGoalEvents.length > 0) {
      const byName = new Map();
      for (const ge of primaryGoalEvents) {
        const prev = byName.get(ge.player) || { name: ge.player, count: 0, mins: [], pen: false };
        prev.count += 1;
        prev.mins.push(ge.min);
        if (ge.pen) prev.pen = true;
        byName.set(ge.player, prev);
      }
      primaryScorers = [...byName.values()];
    }

    const scoreStr = isDraw
      ? `${m.homeScore}-${m.awayScore}`
      : homeWon
        ? `${m.homeScore}-${m.awayScore}`
        : `${m.awayScore}-${m.homeScore}`;

    const lines = [];
    if (verdict.angle === 'COMEBACK') {
      lines.push(
        isDraw
          ? `${m.home} and ${m.away} drew ${scoreStr} after a ${verdict.htHome}-${verdict.htAway} halftime score.`
          : `${winner} overturned a ${verdict.htHome}-${verdict.htAway} halftime score to beat ${loser} ${scoreStr}.`
      );
    } else if (verdict.angle === 'LATE_DRAMA' && verdict.lateGoalMin && verdict.lateGoalPlayer) {
      lines.push(
        verdict.lateGoalIsEqualizer
          ? `${verdict.lateGoalPlayer} scored in minute ${verdict.lateGoalMin} as ${m.home} and ${m.away} drew ${scoreStr}.`
          : `${verdict.lateGoalPlayer} scored in minute ${verdict.lateGoalMin} to give ${winner} a ${scoreStr} win over ${loser}.`
      );
    } else if (verdict.angle === 'TEN_MAN_RESULT' && verdict.redCard) {
      lines.push(
        isDraw
          ? `${m.home} and ${m.away} drew ${scoreStr} after ${verdict.redCard.name} of ${verdict.redCard.team} saw red.`
          : `${winner} beat ${loser} ${scoreStr} after ${verdict.redCard.name} of ${verdict.redCard.team} received a red card.`
      );
    } else {
      lines.push(
        isDraw
          ? `${m.home} and ${m.away} drew ${scoreStr} in the Premier League.`
          : `${winner} beat ${loser} ${scoreStr} in the Premier League.`
      );
    }

    const hPasses = typeof box?.home?.totalPasses === 'number' ? box.home.totalPasses : null;
    const aPasses = typeof box?.away?.totalPasses === 'number' ? box.away.totalPasses : null;
    const hPassAcc = typeof box?.home?.passPct === 'number' ? box.home.passPct : null;
    const aPassAcc = typeof box?.away?.passPct === 'number' ? box.away.passPct : null;
    const hasPassStats = hPasses !== null && aPasses !== null && hPassAcc !== null && aPassAcc !== null;
    const usePassEvidence = Boolean(hasBoxScore && hasPassStats && verdict.angle === 'LATE_DRAMA');
    const isOneNilSingleGoal = !isDraw && m.homeScore + m.awayScore === 1 && primaryScorers.length === 1;
    // Prioritize Goalscorers & Match Flow over boilerplate possession (keep possession for SMASH_AND_GRAB or when no scorers exist)
    const preferScorersOverBox =
      !usePassEvidence &&
      verdict.angle !== 'SMASH_AND_GRAB' &&
      (primaryScorers.length > 0 || primaryGoalEvents.length > 0);

    if (usePassEvidence) {
      lines.push(
        `${m.home} completed ${hPasses} passes at ${hPassAcc}% accuracy with ${box.home.totalShots} shots while ${m.away} had ${aPasses} passes at ${aPassAcc}% and ${box.away.totalShots} shots.`
      );
    } else if (preferScorersOverBox) {
      const top = primaryScorers[0];
      const topMin = top?.mins?.[0] || primaryGoalEvents[0]?.min || 0;
      if (isOneNilSingleGoal && top) {
        lines.push(
          topMin > 0
            ? `${top.name} scored the winning goal for ${primaryScorerTeam} in minute ${topMin}.`
            : `${top.name} scored the winning goal for ${primaryScorerTeam}.`
        );
      } else if (primaryScorers.length > 1) {
        lines.push(`${primaryScorers[0].name} and ${primaryScorers[1].name} scored for ${primaryScorerTeam}.`);
      } else if (top && top.count > 1) {
        lines.push(`${top.name} scored ${top.count} goals to lead ${primaryScorerTeam} to victory.`);
      } else if (top) {
        lines.push(
          topMin > 0
            ? `${top.name} scored for ${primaryScorerTeam} in minute ${topMin}.`
            : `${top.name} scored for ${primaryScorerTeam}.`
        );
      }
    } else if (hasBoxScore) {
      lines.push(
        `${m.home} controlled ${hPoss}% possession with ${box.home.totalShots} shots (${box.home.shotsOnTarget} on target) while ${m.away} had ${aPoss}% and ${box.away.totalShots} (${box.away.shotsOnTarget} on target).`
      );
    } else {
      lines.push(`Both Premier League clubs competed intensely throughout the match.`);
    }

    // Selective standings reminders: ONLY include standings when a club is in Title (<=2), Top-4/5 (<=5), Relegation (>=17), or SHOCK_UPSET
    const showStandings = Boolean(
      wRow &&
        lRow &&
        (wRow.position <= 5 || lRow.position <= 5 || wRow.position >= 17 || lRow.position >= 17 || verdict.angle === 'SHOCK_UPSET')
    );

    if (showStandings) {
      lines.push(
        `${winner} sit ${ordinalEn(wRow.position)} with ${wRow.points} points while ${loser} are ${ordinalEn(lRow.position)} with ${lRow.points}.`
      );
    } else if (verdict.angle === 'SHOCK_UPSET') {
      lines.push(`${winner} claimed a major Premier League upset over ${loser}.`);
    } else if (hasBoxScore && preferScorersOverBox) {
      lines.push(
        `${m.home} finished with ${box.home.totalShots} shots (${box.home.shotsOnTarget} on target) compared to ${box.away.totalShots} (${box.away.shotsOnTarget} on target) for ${m.away}.`
      );
    } else {
      lines.push(`Both clubs now turn focus to the next Premier League round.`);
    }

    const deltaHash = computeDeltaHash('PL_RESULT_ANGLE', [
      verdict.angle,
      homeKey,
      awayKey,
      m.homeScore,
      m.awayScore,
      String(m.utcDate || '').slice(0, 10),
      wRow?.points || 0,
    ]);

    candidates.push({
      formula: 'PL_RESULT_ANGLE',
      angle: verdict.angle,
      tag: 'MATCH·PL',
      src: 'Premier League Match Report',
      deltaHash,
      articleId: `leon_data_${deltaHash}`,
      editorialPriority: verdict.editorialPriority,
      postFtMinutes: verdict.postFtMinutes,
      publishedAt: new Date(m.utcDate || now),
      lead: isDraw
        ? `${m.home} and ${m.away} drew ${scoreStr} in the Premier League`
        : `${winner} beat ${loser} ${scoreStr} in the Premier League`,
      lines,
      ...(hasBoxScore
        ? {
            matchStats: {
              h: m.home,
              a: m.away,
              hp: hPoss,
              ap: aPoss,
              hs: box.home.totalShots,
              as: box.away.totalShots,
              hot: box.home.shotsOnTarget,
              aot: box.away.shotsOnTarget,
            },
          }
        : {}),
      nlg: {
        template: 'PL_RESULT_ANGLE',
        vars: {
          angle: verdict.angle,
          home: m.home,
          away: m.away,
          winner,
          loser,
          homeScore: m.homeScore,
          awayScore: m.awayScore,
          htHome: verdict.htHome ?? null,
          htAway: verdict.htAway ?? null,
          redCardPlayer: verdict.redCard?.name || '',
          redCardTeam: verdict.redCard?.team || '',
          lateGoalMin: verdict.lateGoalMin || 0,
          lateGoalPlayer: verdict.lateGoalPlayer || '',
          lateGoalTeam: verdict.lateGoalTeam || '',
          lateGoalIsEqualizer: Boolean(verdict.lateGoalIsEqualizer),
          dateStr,
          hasBoxScore,
          usePassEvidence,
          preferScorersOverBox,
          isOneNilSingleGoal,
          showStandings,
          hPasses: hPasses || 0,
          aPasses: aPasses || 0,
          hPassAcc: hPassAcc || 0,
          aPassAcc: aPassAcc || 0,
          hPoss,
          aPoss,
          hShots: box?.home?.totalShots || 0,
          aShots: box?.away?.totalShots || 0,
          hOn: box?.home?.shotsOnTarget || 0,
          aOn: box?.away?.shotsOnTarget || 0,
          primaryScorers,
          primaryScorerTeam,
          primaryGoalMin: primaryScorers[0]?.mins?.[0] || primaryGoalEvents[0]?.min || 0,
          homePos: hRow?.position || 0,
          awayPos: aRow?.position || 0,
          winnerPos: showStandings ? wRow?.position || 0 : 0,
          winnerPts: showStandings ? wRow?.points || 0 : 0,
          loserPos: showStandings ? lRow?.position || 0 : 0,
          loserPts: showStandings ? lRow?.points || 0 : 0,
        },
      },
    });
  }

  // Cap to max 1 non-obvious hidden-signal PL preview per sync run
  return candidates.sort((a, b) => b.editorialPriority - a.editorialPriority).slice(0, 1);
}

// ============================================================================
// 3. TABLE DELTA TRIGGERS (`[TABLE·PL]`)
// ============================================================================
function countTrailingWins(formStr) {
  const tokens = String(formStr || '')
    .toUpperCase()
    .replace(/[^WDL]/g, '')
    .split('');
  let streak = 0;
  for (let i = tokens.length - 1; i >= 0; i--) {
    if (tokens[i] === 'W') streak++;
    else break;
  }
  return streak;
}

function snapshotPlTableState(standings) {
  const total = Array.isArray(standings?.total) ? standings.total : [];
  if (total.length < 2) return null;
  const p1 = total[0];
  const p2 = total[1];
  return {
    leaderKey: p1.teamKey || normalizePlClubKey(p1.team),
    gap: (Number(p1.points) || 0) - (Number(p2.points) || 0),
    top4Keys: total.slice(0, 4).map((r) => r.teamKey || normalizePlClubKey(r.team)),
    bottom3Keys: total.slice(-3).map((r) => r.teamKey || normalizePlClubKey(r.team)),
  };
}

function evaluatePlTableDelta(standings, previousState = null) {
  const total = Array.isArray(standings?.total) ? standings.total : [];
  const home = Array.isArray(standings?.home) ? standings.home : [];
  if (total.length < 2) return { emit: false, trigger: 'INSUFFICIENT_TABLE', editorialPriority: 0 };

  const curr = snapshotPlTableState(standings);
  const p1 = total[0];
  const p2 = total[1];
  const gap = curr.gap;

  // 1. New leader
  if (previousState && previousState.leaderKey && previousState.leaderKey !== curr.leaderKey) {
    return { emit: true, trigger: 'NEW_LEADER', editorialPriority: 96, snapshot: curr };
  }

  // 2. Title gap crossed <= 2 or >= 6 (or currently meets milestone on initial state)
  if (previousState && typeof previousState.gap === 'number') {
    const crossedTight = previousState.gap > 2 && gap <= 2;
    const crossedWide = previousState.gap < 6 && gap >= 6;
    if (crossedTight || crossedWide) {
      return { emit: true, trigger: 'TITLE_GAP_THRESHOLD', editorialPriority: 92, snapshot: curr };
    }
  } else if (gap <= 2 || gap >= 6) {
    return { emit: true, trigger: 'TITLE_GAP_THRESHOLD', editorialPriority: 88, snapshot: curr };
  }

  // 3. Top-4 entry/exit
  if (previousState && Array.isArray(previousState.top4Keys) && previousState.top4Keys.length === 4) {
    const prevSet = new Set(previousState.top4Keys);
    const entrant = total.slice(0, 4).find((r) => !prevSet.has(r.teamKey || normalizePlClubKey(r.team)));
    if (entrant) {
      return { emit: true, trigger: 'TOP4_CHANGE', editorialPriority: 90, focusRow: entrant, snapshot: curr };
    }
  }

  // 4. Bottom-3 relegation entry/exit
  if (previousState && Array.isArray(previousState.bottom3Keys) && previousState.bottom3Keys.length === 3 && total.length >= 18) {
    const prevSet = new Set(previousState.bottom3Keys);
    const entrant = total.slice(-3).find((r) => !prevSet.has(r.teamKey || normalizePlClubKey(r.team)));
    if (entrant) {
      return { emit: true, trigger: 'RELEGATION_CHANGE', editorialPriority: 89, focusRow: entrant, snapshot: curr };
    }
  }

  // 5. Streak milestone: >= 5 home unbeaten OR >= 4 consecutive wins
  const p1Home = home.find((r) => (r.teamKey || normalizePlClubKey(r.team)) === curr.leaderKey);
  if (p1Home && Number(p1Home.playedGames) >= 5 && Number(p1Home.lost) === 0) {
    if (!previousState || previousState.homeUnbeatenCount !== p1Home.playedGames) {
      return {
        emit: true,
        trigger: 'STREAK_MILESTONE',
        streakKind: 'HOME_UNBEATEN',
        streakCount: p1Home.playedGames,
        focusRow: p1,
        editorialPriority: 86,
        snapshot: { ...curr, homeUnbeatenCount: p1Home.playedGames },
      };
    }
  }

  for (const row of total) {
    const winStreak = countTrailingWins(row.form);
    if (winStreak >= 4) {
      const key = `${row.teamKey || normalizePlClubKey(row.team)}:${winStreak}`;
      if (!previousState || previousState.winStreakKey !== key) {
        return {
          emit: true,
          trigger: 'STREAK_MILESTONE',
          streakKind: 'WIN_STREAK',
          streakCount: winStreak,
          focusRow: row,
          editorialPriority: 86,
          snapshot: { ...curr, winStreakKey: key },
        };
      }
    }
  }

  return { emit: false, trigger: 'NO_DELTA', editorialPriority: 0, snapshot: curr };
}

function buildPlTableDeltaCandidate({ standings, previousState = null, now = new Date() } = {}) {
  const delta = evaluatePlTableDelta(standings, previousState);
  if (!delta.emit) return null;

  const p1 = standings.total[0];
  const p2 = standings.total[1];
  const p4 = standings.total[3] || null;
  const p5 = standings.total[4] || null;
  const p17 = standings.total[16] || null;
  const p18 = standings.total[17] || null;
  const gap = (Number(p1.points) || 0) - (Number(p2.points) || 0);
  const p1Key = p1.teamKey || normalizePlClubKey(p1.team);
  const homeRow = (standings.home || []).find((r) => (r.teamKey || normalizePlClubKey(r.team)) === p1Key) || null;
  const focus = delta.focusRow || null;

  let lines;
  let lead;
  if (delta.trigger === 'TOP4_CHANGE' && focus && p4 && p5) {
    const gap45 = (Number(p4.points) || 0) - (Number(p5.points) || 0);
    lead = `${focus.team} enter Premier League top four`;
    lines = [
      `${focus.team} moved into the Premier League top 4 in ${ordinalEn(focus.position)} with ${focus.points} points.`,
      `Fourth-placed ${p4.team} have ${p4.points} points after ${p4.playedGames} matches while fifth-placed ${p5.team} sit ${gap45} ${gap45 === 1 ? 'point' : 'points'} behind on ${p5.points}.`,
      `${p4.team} hold a ${formatSignedInt(p4.goalDifference)} goal difference in the Champions League qualification race.`,
    ];
  } else if (delta.trigger === 'RELEGATION_CHANGE' && focus && p17 && p18) {
    const gapRel = (Number(p17.points) || 0) - (Number(p18.points) || 0);
    lead = `${focus.team} drop into Premier League relegation zone`;
    lines = [
      `${focus.team} dropped to ${ordinalEn(focus.position)} in the relegation zone with ${focus.points} points.`,
      `Seventeenth-placed ${p17.team} have ${p17.points} points after ${p17.playedGames} matches while eighteenth-placed ${p18.team} trail by ${gapRel} ${gapRel === 1 ? 'point' : 'points'} on ${p18.points}.`,
      `${p18.team} currently carry a ${formatSignedInt(p18.goalDifference)} goal difference in the fight to avoid relegation.`,
    ];
  } else if (delta.trigger === 'STREAK_MILESTONE' && delta.streakKind === 'WIN_STREAK' && focus) {
    lead = `${focus.team} extend Premier League winning run`;
    lines = [
      `${focus.team} reached ${delta.streakCount} consecutive Premier League wins.`,
      `${focus.team} sit ${ordinalEn(focus.position)} with ${focus.points} points from ${focus.playedGames} matches.`,
      `${focus.team} hold a ${formatSignedInt(focus.goalDifference)} goal difference during this run.`,
    ];
  } else {
    lead = `${p1.team} lead Premier League ahead of ${p2.team}`;
    lines = [
      `${p1.team} lead the Premier League with ${p1.points} points after ${p1.playedGames} matches.`,
      gap === 0
        ? `${p2.team} follow in second on ${p2.points} points with ${formatSignedInt(p2.goalDifference)} goal difference.`
        : `${p2.team} follow in second with ${p2.points} points, ${gap} ${gap === 1 ? 'point' : 'points'} behind.`,
      homeRow && homeRow.playedGames > 0
        ? `At home, ${p1.team} have ${homeRow.won} wins, ${homeRow.draw} draws, and ${homeRow.lost} losses.`
        : `${p1.team} hold a goal difference of ${formatSignedInt(p1.goalDifference)}.`,
    ];
  }

  const deltaHash = computeDeltaHash('PL_TABLE_DELTA', [
    delta.trigger,
    p1Key,
    p1.points,
    p2.teamKey || normalizePlClubKey(p2.team),
    p2.points,
    focus?.team || '',
    focus?.position || 0,
    delta.streakCount || 0,
  ]);

  return {
    formula: 'PL_TABLE_DELTA',
    angle: delta.trigger,
    tag: 'TABLE·PL',
    src: 'Premier League Standings',
    deltaHash,
    articleId: `leon_data_${deltaHash}`,
    editorialPriority: delta.editorialPriority,
    publishedAt: now,
    lead,
    lines,
    nlg: {
      template: 'PL_TABLE_DELTA',
      vars: {
        trigger: delta.trigger,
        streakKind: delta.streakKind || '',
        streakCount: delta.streakCount || 0,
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
        focusTeam: focus?.team || '',
        focusPos: focus?.position || 0,
        focusPts: focus?.points || 0,
        focusPlayed: focus?.playedGames || p1.playedGames || 0,
        focusGd: focus ? formatSignedInt(focus.goalDifference) : '',
        c4Team: p4?.team || '',
        c4Pts: p4?.points || 0,
        c4Played: p4?.playedGames || 0,
        c4Gd: p4 ? formatSignedInt(p4.goalDifference) : '',
        c5Team: p5?.team || '',
        c5Pts: p5?.points || 0,
        c5Gap: p4 && p5 ? Math.max(0, (Number(p4.points) || 0) - (Number(p5.points) || 0)) : 0,
        r17Team: p17?.team || '',
        r17Pts: p17?.points || 0,
        r17Played: p17?.playedGames || 0,
        r18Team: p18?.team || '',
        r18Pts: p18?.points || 0,
        r18Gd: p18 ? formatSignedInt(p18.goalDifference) : '',
        rGap: p17 && p18 ? Math.max(0, (Number(p17.points) || 0) - (Number(p18.points) || 0)) : 0,
      },
    },
  };
}

// ============================================================================
// 4. 5-ANGLE PLAYER STATS ENGINE (from `fpl_pl` ~683 `players[]`)
// ============================================================================
function buildPlFiveAngleStatCandidates({
  players = [],
  upcomingPl = [],
  now = new Date(),
} = {}) {
  const roster = (Array.isArray(players) ? players : [])
    .map((p) => normalizeRosterPlayer(p))
    .filter(Boolean);
  if (roster.length === 0) return [];

  const candidates = [];

  // Angle 1: GOLDEN_BOOT_RACE
  const scorers = [...roster]
    .filter((p) => p.goals > 0)
    .sort((a, b) => b.goals - a.goals || b.assists - a.assists || a.minutes - b.minutes);
  const assisters = [...roster]
    .filter((p) => p.assists > 0)
    .sort((a, b) => b.assists - a.assists || b.goals - a.goals || a.minutes - b.minutes);
  if (scorers.length >= 2) {
    const p1 = scorers[0];
    const p2 = scorers[1];
    const a1 = assisters[0] || null;
    const gap = p1.goals - p2.goals;
    const lines = [
      `${p1.fullName} of ${p1.team} leads the Premier League with ${p1.goals} goals.`,
      gap === 0
        ? `${p2.fullName} of ${p2.team} is level with ${p2.goals} goals.`
        : `${p2.fullName} of ${p2.team} is second with ${p2.goals} goals, ${gap} behind.`,
      a1
        ? `${a1.fullName} of ${a1.team} leads Premier League assists with ${a1.assists}.`
        : `${p1.fullName} has played ${p1.minutes} minutes this season.`,
    ];
    const deltaHash = computeDeltaHash('PL_STAT_ANGLE', ['GOLDEN_BOOT_RACE', p1.fullKey, p1.goals, p2.fullKey, p2.goals]);
    candidates.push({
      formula: 'PL_STAT_ANGLE',
      angle: 'GOLDEN_BOOT_RACE',
      tag: 'STAT·PL',
      src: 'Premier League Scoring Stats',
      deltaHash,
      articleId: `leon_data_${deltaHash}`,
      editorialPriority: 88,
      publishedAt: now,
      lead: `${p1.fullName} leads Premier League Golden Boot race`,
      lines,
      nlg: {
        template: 'PL_STAT_ANGLE',
        vars: {
          angle: 'GOLDEN_BOOT_RACE',
          name1: p1.fullName,
          team1: p1.team,
          goals1: p1.goals,
          minutes1: p1.minutes,
          name2: p2.fullName,
          team2: p2.team,
          goals2: p2.goals,
          gap,
          assistName: a1 ? a1.fullName : '',
          assistTeam: a1 ? a1.team : '',
          assists1: a1 ? a1.assists : 0,
        },
      },
    });
  }

  // Angle 2: SHARP_VS_WASTEFUL (|goals - xG| >= 2.5 & minutes >= 450)
  const xgOutliers = [...roster]
    .filter((p) => p.minutes >= 450 && p.xg > 0 && Math.abs(p.goals - p.xg) >= 2.5)
    .sort((a, b) => Math.abs(b.goals - b.xg) - Math.abs(a.goals - a.xg) || b.minutes - a.minutes);
  if (xgOutliers.length > 0) {
    const p = xgOutliers[0];
    const pDisp = p.displayName || p.fullName;
    const diff = p.goals - p.xg;
    const isSharp = diff > 0;
    const absDiff = round1(Math.abs(diff));
    const xgStr = round1(p.xg);
    const lines = [
      `${pDisp} of ${p.team} is ${isSharp ? 'outperforming' : 'trailing'} expected goals by ${absDiff}.`,
      `${pDisp} has scored ${p.goals} goals from ${xgStr} expected goals this season.`,
      `${pDisp} has also registered ${p.assists} assists across ${p.minutes} minutes.`,
    ];
    const deltaHash = computeDeltaHash('PL_STAT_ANGLE', ['SHARP_VS_WASTEFUL', p.fullKey, p.goals, xgStr, p.minutes]);
    candidates.push({
      formula: 'PL_STAT_ANGLE',
      angle: 'SHARP_VS_WASTEFUL',
      tag: 'STAT·PL',
      src: 'Premier League Finishing Stats',
      deltaHash,
      articleId: `leon_data_${deltaHash}`,
      editorialPriority: 87,
      publishedAt: now,
      lead: `${pDisp} ${isSharp ? 'sharp finishing' : 'xG underperformance'} in Premier League`,
      lines,
      nlg: {
        template: 'PL_STAT_ANGLE',
        vars: {
          angle: 'SHARP_VS_WASTEFUL',
          name1: pDisp,
          team1: p.team,
          pos: p.pos,
          isSharp,
          absDiff,
          goals: p.goals,
          xg: xgStr,
          assists: p.assists,
          minutes: p.minutes,
        },
      },
    });
  }

  // Angle 3: HOT_FORM_WAVE (form >= 7.0 + transfersInEvent + next opponent)
  const hotForm = [...roster]
    .filter((p) => p.form >= 7.0)
    .sort((a, b) => b.form - a.form || b.transfersInEvent - a.transfersInEvent || b.points - a.points);
  if (hotForm.length > 0) {
    const p = hotForm[0];
    const clubKey = normalizePlClubKey(p.team);
    const nextFx = (Array.isArray(upcomingPl) ? upcomingPl : []).find(
      (fx) => (fx.homeKey || normalizePlClubKey(fx.home)) === clubKey || (fx.awayKey || normalizePlClubKey(fx.away)) === clubKey
    );
    const nextOpp = nextFx
      ? (nextFx.homeKey || normalizePlClubKey(nextFx.home)) === clubKey
        ? nextFx.away
        : nextFx.home
      : '';
    const formStr = round1(p.form);
    const transfersIn = p.transfersInEvent > 0 ? p.transfersInEvent : p.points;
    const transfersInStr = Number(transfersIn).toLocaleString('en-US');
    const lines = [
      `${p.fullName} of ${p.team} leads Premier League form at ${formStr}.`,
      `${transfersInStr} fantasy followers brought in ${p.fullName} this round.`,
      nextOpp
        ? `${p.fullName} had ${p.goals} goals and ${p.assists} assists ahead of ${p.team} vs ${nextOpp}.`
        : `${p.fullName} has recorded ${p.goals} goals and ${p.assists} assists this season.`,
    ];
    const deltaHash = computeDeltaHash('PL_STAT_ANGLE', ['HOT_FORM_WAVE', p.fullKey, formStr, transfersIn, nextOpp]);
    candidates.push({
      formula: 'PL_STAT_ANGLE',
      angle: 'HOT_FORM_WAVE',
      tag: 'STAT·PL',
      src: 'Premier League Form Watch',
      deltaHash,
      articleId: `leon_data_${deltaHash}`,
      editorialPriority: 86,
      publishedAt: now,
      lead: `${p.fullName} surges to ${formStr} Premier League form`,
      lines,
      nlg: {
        template: 'PL_STAT_ANGLE',
        vars: {
          angle: 'HOT_FORM_WAVE',
          name1: p.fullName,
          team1: p.team,
          form: formStr,
          transfersIn,
          goals: p.goals,
          assists: p.assists,
          nextOpp,
        },
      },
    });
  }

  // Angle 4: PLAYMAKER_HUB (assists / g+a / xGI)
  if (assisters.length >= 1) {
    const p1 = assisters[0];
    const p2 = assisters[1] || null;
    const goalInv = p1.goals + p1.assists;
    const xgiStr = round1(p1.xgi || p1.xg + p1.xa);
    const lines = [
      `${p1.fullName} of ${p1.team} leads the Premier League with ${p1.assists} assists.`,
      `${p1.fullName} has ${p1.goals} goals and ${p1.assists} assists for ${goalInv} total goal involvements.`,
      p2
        ? `${p2.fullName} of ${p2.team} is second with ${p2.assists} assists.`
        : `${p1.fullName} has ${xgiStr} expected goal involvements in ${p1.minutes} minutes.`,
    ];
    const deltaHash = computeDeltaHash('PL_STAT_ANGLE', ['PLAYMAKER_HUB', p1.fullKey, p1.assists, goalInv, p2?.fullKey || '']);
    candidates.push({
      formula: 'PL_STAT_ANGLE',
      angle: 'PLAYMAKER_HUB',
      tag: 'STAT·PL',
      src: 'Premier League Playmakers',
      deltaHash,
      articleId: `leon_data_${deltaHash}`,
      editorialPriority: 85,
      publishedAt: now,
      lead: `${p1.fullName} tops Premier League playmaking chart`,
      lines,
      nlg: {
        template: 'PL_STAT_ANGLE',
        vars: {
          angle: 'PLAYMAKER_HUB',
          name1: p1.fullName,
          team1: p1.team,
          pos: p1.pos,
          assists: p1.assists,
          goals: p1.goals,
          goalInv,
          minutes: p1.minutes,
          xgi: xgiStr,
          name2: p2 ? p2.fullName : '',
          team2: p2 ? p2.team : '',
          assists2: p2 ? p2.assists : 0,
        },
      },
    });
  }

  // Angle 5: WALL_IN_GOAL (GK clean sheets + saves)
  const keepers = [...roster]
    .filter((p) => p.pos === 'GK' && p.cleanSheets > 0)
    .sort((a, b) => b.cleanSheets - a.cleanSheets || b.saves - a.saves || b.minutes - a.minutes);
  if (keepers.length >= 1) {
    const k1 = keepers[0];
    const k2 = keepers[1] || null;
    const lines = [
      `${k1.fullName} of ${k1.team} leads Premier League goalkeepers with ${k1.cleanSheets} clean sheets.`,
      `${k1.fullName} has made ${k1.saves} saves in ${k1.minutes} minutes for ${k1.team}.`,
      k2
        ? `${k2.fullName} of ${k2.team} follows in second with ${k2.cleanSheets} clean sheets.`
        : `${k1.team} have built strong defensive form around ${k1.fullName}.`,
    ];
    const deltaHash = computeDeltaHash('PL_STAT_ANGLE', ['WALL_IN_GOAL', k1.fullKey, k1.cleanSheets, k1.saves, k2?.fullKey || '']);
    candidates.push({
      formula: 'PL_STAT_ANGLE',
      angle: 'WALL_IN_GOAL',
      tag: 'STAT·PL',
      src: 'Premier League Goalkeeping Stats',
      deltaHash,
      articleId: `leon_data_${deltaHash}`,
      editorialPriority: 84,
      publishedAt: now,
      lead: `${k1.fullName} leads Premier League clean sheets chart`,
      lines,
      nlg: {
        template: 'PL_STAT_ANGLE',
        vars: {
          angle: 'WALL_IN_GOAL',
          name1: k1.fullName,
          team1: k1.team,
          cleanSheets: k1.cleanSheets,
          saves: k1.saves,
          minutes: k1.minutes,
          name2: k2 ? k2.fullName : '',
          team2: k2 ? k2.team : '',
          cleanSheets2: k2 ? k2.cleanSheets : 0,
        },
      },
    });
  }

  return candidates;
}

// ============================================================================
// 5. COMPOSITIONAL RENDERER WITH NON-REPEATING CONSECUTIVE `skeletonId`
// ============================================================================
function renderAndDeduplicateSkeletons(rawCandidates, { maxStories = 12 } = {}) {
  const ordered = [...(Array.isArray(rawCandidates) ? rawCandidates : [])].sort(
    (a, b) => (b.editorialPriority || 0) - (a.editorialPriority || 0)
  );
  const out = [];
  const seenHashes = new Set();
  let lastSkeletonId = '';

  for (const c of ordered) {
    if (out.length >= maxStories) break;
    if (!c || !c.nlg || seenHashes.has(c.deltaHash)) continue;
    seenHashes.add(c.deltaHash);

    const rendered = renderDeterministicTigrignaWithMeta(c.nlg, c.deltaHash, {
      avoidSkeletonId: lastSkeletonId,
    });
    if (!rendered || !rendered.text) continue;
    lastSkeletonId = rendered.skeletonId;

    const enBody = `${c.lead}: ${c.lines.join(' ')}`;
    out.push({
      articleId: c.articleId,
      deltaHash: c.deltaHash,
      editorialPriority: c.editorialPriority,
      skeletonId: rendered.skeletonId,
      angle: c.angle,
      type: 'MATCH',
      sourceType: 'leon-data',
      strictFormula: true,
      formula: c.formula,
      tag: c.tag,
      src: c.src,
      url: '',
      publishedAt: c.publishedAt instanceof Date ? c.publishedAt : new Date(c.publishedAt || Date.now()),
      enTitle: c.lead,
      inlineLead: c.lead,
      summaryLines: c.lines,
      enBody,
      enSummary: enBody,
      tiBody: rendered.text,
      tiSummary: rendered.text,
      nlgMode: 'deterministic_template',
      ...(c.matchStats ? { matchStats: c.matchStats } : {}),
    });
  }

  return out;
}

/**
 * Full Premier League Editorial Story Engine orchestrator (`$0 GPU`).
 */
function buildPlEditorialStories({
  sources = {},
  previousTableState = null,
  maxStories = 12,
  now = new Date(),
} = {}) {
  const standings = sources?.footballData?.data?.standings?.PL || sources?.fotMob?.data?.PL || { total: [], home: [], away: [] };
  const finishedPl = [
    ...(sources?.footballData?.data?.finishedMatches || []),
    ...(sources?.espn?.data?.matches || []),
    ...(sources?.fotMob?.data?.PL?.finishedMatches || []),
  ].filter((m) => !m.comp || m.comp === 'PL');
  const upcomingPl = [
    ...(sources?.footballData?.data?.upcomingMatches || []),
    ...(sources?.fotMob?.data?.PL?.upcomingMatches || []),
  ].filter((m) => !m.comp || m.comp === 'PL');

  const espnMatches = (sources?.espn?.data?.matches || []).filter((m) => !m.comp || m.comp === 'PL');
  const fplFixtures = sources?.fplFixtures?.data?.matches || [];
  const fplData = sources?.fpl?.data || null;
  const players = fplData?.players || [
    ...(fplData?.topScorers || []),
    ...(fplData?.topAssists || []),
    ...(fplData?.topForm || []),
    ...(fplData?.cleanSheets || []),
  ];
  const eloRatings = sources?.clubElo?.data?.ratings || null;
  const formByKey = sources?.espnSchedules?.data?.formByKey || {};

  // Deduplicate finished matches by (homeKey, awayKey, day) preferring records with HT scores
  const finByKey = new Map();
  for (const m of finishedPl) {
    if (!m || !m.home || !m.away) continue;
    const key = `${m.homeKey || normalizePlClubKey(m.home)}|${m.awayKey || normalizePlClubKey(m.away)}|${String(m.utcDate || '').slice(0, 10)}`;
    const prev = finByKey.get(key);
    const hasHt = typeof m.htHome === 'number' || typeof m.score?.halfTime?.home === 'number';
    if (!prev || (hasHt && typeof prev.htHome !== 'number')) {
      finByKey.set(key, m);
    }
  }

  const allCandidates = [
    ...buildPlResultAngleCandidates({
      finishedPl: [...finByKey.values()],
      standingsTotal: standings.total || [],
      espnMatches,
      fplFixtures,
      eloRatings,
      now,
    }),
    ...buildPlFixturePreviewCandidates({
      upcomingPl,
      standingsTotal: standings.total || [],
      fplData,
      formByKey,
      now,
    }),
  ];

  const tableCand = buildPlTableDeltaCandidate({ standings, previousState: previousTableState, now });
  if (tableCand) allCandidates.push(tableCand);

  allCandidates.push(
    ...buildPlFiveAngleStatCandidates({
      players,
      upcomingPl,
      now,
    })
  );

  return renderAndDeduplicateSkeletons(allCandidates, { maxStories });
}

/**
 * Emits crisp `$0 GPU` Half-Time (`PAUSED`/`HT`) and Full-Time (`FINISHED`/`FT`)
 * goal-minute score cards for configurable `FAVORITE_CLUBS` across PL, La Liga,
 * Serie A, and Champions League (`editorialPriority: 95`, deduplicated once per
 * `matchId:HT` and `matchId:FT`).
 */
function buildFavoriteClubMatchAlerts({
  sources = {},
  env = process.env,
  favoriteClubs,
  activeLeagues = ['PL', 'PD', 'SA', 'CL'],
  maxAgeHours = 6,
  now = new Date(),
} = {}) {
  const fav = resolveFavoriteClubs(favoriteClubs !== undefined ? favoriteClubs : env);
  const allowedComps = new Set(
    (Array.isArray(activeLeagues) ? activeLeagues : ['PL', 'PD', 'SA', 'CL']).map((c) => String(c || '').toUpperCase())
  );
  const nowMs = now instanceof Date ? now.getTime() : Number(now) || Date.now();
  const maxAgeMs = Math.max(1, Number(maxAgeHours) || 6) * 3600 * 1000;

  const isFavMatch = (m) => {
    if (!m || !m.home || !m.away) return false;
    const comp = String(m.comp || 'PL').toUpperCase();
    if (!allowedComps.has(comp)) return false;
    const hKey = normalizePlClubKey(m.homeKey || m.home);
    const aKey = normalizePlClubKey(m.awayKey || m.away);
    return fav.keys.has(hKey) || fav.keys.has(aKey);
  };

  const extractGoalScorers = (m) => {
    const rawEvents = Array.isArray(m?.events) && m.events.length > 0
      ? m.events
      : Array.isArray(m?.detail?.events)
        ? m.detail.events
        : [];
    const fromEvents = rawEvents
      .filter((e) => !e.kind || String(e.kind).toUpperCase() === 'G')
      .map((e) => ({
        min: Number(e.min) || 0,
        player: String(e.player || '').trim(),
        pen: Boolean(e.pen || e.penalty),
        og: Boolean(e.og || e.ownGoal),
      }))
      .filter((e) => e.player);
    if (fromEvents.length > 0) return fromEvents.sort((a, b) => a.min - b.min);

    const rawGoals = Array.isArray(m?.goals) ? m.goals : [];
    return rawGoals
      .map((g) => ({
        min: Number(g?.minute) || 0,
        player: String(g?.scorer?.name || g?.player || '').trim(),
        pen: String(g?.type || '').toUpperCase() === 'PENALTY',
        og: String(g?.type || '').toUpperCase() === 'OWN',
      }))
      .filter((g) => g.player)
      .sort((a, b) => a.min - b.min);
  };

  const compNameFor = (code, fallback) => {
    if (fallback) return fallback;
    const map = { PL: 'Premier League', PD: 'La Liga', SA: 'Serie A', CL: 'UEFA Champions League' };
    return map[String(code || '').toUpperCase()] || 'Football';
  };

  const compTagFor = (code) => {
    const c = String(code || 'PL').toUpperCase();
    if (c === 'PD') return 'LIGA';
    if (c === 'SA') return 'SERA';
    if (c === 'CL') return 'UCL';
    return c;
  };

  const candidates = [];
  const seenKeys = new Set();

  const pushAlert = (m, phase) => {
    if (!isFavMatch(m)) return;
    const hs = typeof m.homeScore === 'number' ? m.homeScore : Number(m?.score?.fullTime?.home);
    const as = typeof m.awayScore === 'number' ? m.awayScore : Number(m?.score?.fullTime?.away);
    if (!Number.isFinite(hs) || !Number.isFinite(as)) return;

    const matchMs = Date.parse(m.utcDate || '') || nowMs;
    if (phase === 'FT' && nowMs - matchMs > maxAgeMs) return;

    const comp = String(m.comp || 'PL').toUpperCase();
    const hKey = normalizePlClubKey(m.homeKey || m.home);
    const aKey = normalizePlClubKey(m.awayKey || m.away);
    const dayStr = String(m.utcDate || now.toISOString()).slice(0, 10);
    const dedupMatchId = String(m.id || `${comp}_${dayStr}_${hKey}_${aKey}`).replace(/[^A-Za-z0-9_-]/g, '_');
    const canonicalPairKey = `${phase}:${comp}:${dayStr}:${hKey}:${aKey}`;
    if (seenKeys.has(canonicalPairKey)) return;
    seenKeys.add(canonicalPairKey);

    const scorers = extractGoalScorers(m);
    const scorersEn = scorers
      .map((s) => `${s.min ? `${s.min}' ` : ''}${s.player}${s.pen ? ' (P)' : s.og ? ' (OG)' : ''}`)
      .join(' · ');

    const compName = compNameFor(comp, m.compName);
    const enBody =
      phase === 'HT'
        ? `${compName} HT: ${m.home} ${hs}-${as} ${m.away}.${scorersEn ? ` Goals: ${scorersEn}.` : ''}`
        : `${compName} FT: ${m.home} ${hs}-${as} ${m.away}.${scorersEn ? ` Goals: ${scorersEn}.` : ''}`;

    const formula = phase === 'HT' ? 'FAV_CLUB_HT' : 'FAV_CLUB_FT';
    const deltaHash = computeDeltaHash(formula, [dedupMatchId, phase]);
    const articleId = `fav_${phase.toLowerCase()}_${dedupMatchId}`;
    const nlg = {
      template: formula,
      vars: {
        comp,
        compName,
        home: m.home,
        away: m.away,
        homeScore: hs,
        awayScore: as,
        scorers,
      },
    };
    const rendered = renderDeterministicTigrignaWithMeta(nlg, `${formula}:${dedupMatchId}`);
    if (!rendered || !rendered.text) return;

    candidates.push({
      articleId,
      type: 'MATCH',
      sourceType: 'leon-data',
      formula,
      angle: `FAV_CLUB_${phase}`,
      tag: `${phase}·${compTagFor(comp)}`,
      storyTag: phase,
      storyBadgeTi: phase === 'HT' ? '[ዕረፍቲ]' : '[ውጽኢት]',
      src: `${compName} ${phase}`,
      url: '',
      publishedAt: now,
      enTitle: `${phase}: ${m.home} ${hs}-${as} ${m.away}`,
      enBody,
      enSummary: enBody,
      tiBody: rendered.text,
      tiSummary: rendered.text,
      nlgMode: 'deterministic_template',
      strictFormula: true,
      editorialPriority: 95,
      deltaHash,
      skeletonId: rendered.skeletonId || `${formula}:v0`,
    });
  };

  // 1. Half-Time (PAUSED / HT) matches from ESPN & football-data.org
  const htPool = [
    ...(Array.isArray(sources?.espn?.data?.halftimeMatches) ? sources.espn.data.halftimeMatches : []),
    ...(Array.isArray(sources?.footballData?.data?.upcomingMatches) ? sources.footballData.data.upcomingMatches : []).filter(
      (m) => String(m?.status || '').toUpperCase() === 'PAUSED'
    ),
  ];
  for (const m of htPool) pushAlert(m, 'HT');

  // 2. Recent Full-Time (FINISHED / FT) matches — prefer ESPN first because it carries goal-minute timelines
  const ftPool = [
    ...(Array.isArray(sources?.espn?.data?.matches) ? sources.espn.data.matches : []),
    ...(Array.isArray(sources?.footballData?.data?.finishedMatches) ? sources.footballData.data.finishedMatches : []),
  ];
  for (const m of ftPool) pushAlert(m, 'FT');

  return candidates;
}

// ---------------------------------------------------------------------------
// Rolling Season-Extremes Tracker (< 4 KB per-league state)
// ---------------------------------------------------------------------------

function createSeasonExtremesState() {
  const mkLeague = () => ({
    matchesSeen: 0,
    lowestWinningPossession: null,
    biggestWinMargin: null,
    mostShotsWithoutGoal: null,
    longestWinlessBroken: null,
  });
  return { PL: mkLeague(), PD: mkLeague(), SA: mkLeague(), CL: mkLeague() };
}

function evaluateAndUpdateSeasonExtremes(state, payload = {}, { minSampleMatches = 5, dryRun = false } = {}) {
  const comp = String(payload.competition || 'PL').toUpperCase();
  if (!state || !state[comp]) return null;
  const lg = state[comp];
  lg.matchesSeen = Number(lg.matchesSeen || 0) + 1;

  const hScore = Number(payload.homeScore);
  const aScore = Number(payload.awayScore);
  const hasScore = Number.isFinite(hScore) && Number.isFinite(aScore);
  const canEmit = dryRun || lg.matchesSeen >= minSampleMatches;

  let record = null;

  // 1. Lowest winning possession
  if (hasScore && hScore !== aScore && payload.stats && Array.isArray(payload.stats.poss)) {
    const winPoss = hScore > aScore ? Number(payload.stats.poss[0]) : Number(payload.stats.poss[1]);
    if (Number.isFinite(winPoss) && winPoss > 0 && winPoss <= 45) {
      if (lg.lowestWinningPossession === null || winPoss <= lg.lowestWinningPossession) {
        lg.lowestWinningPossession = winPoss;
        if (canEmit) {
          record = { metric: 'lowestWinningPossession', value: winPoss, competition: comp, isNewRecord: true };
        }
      }
    }
  }

  // 2. Biggest win margin
  if (!record && hasScore && Math.abs(hScore - aScore) >= 4) {
    const margin = Math.abs(hScore - aScore);
    if (lg.biggestWinMargin === null || margin >= lg.biggestWinMargin) {
      lg.biggestWinMargin = margin;
      if (canEmit) {
        record = { metric: 'biggestWinMargin', value: margin, competition: comp, isNewRecord: true };
      }
    }
  }

  // 3. Most shots without a goal
  if (!record && hasScore && payload.stats && Array.isArray(payload.stats.shots)) {
    const zeroGoalShots = hScore === 0 ? Number(payload.stats.shots[0]) : aScore === 0 ? Number(payload.stats.shots[1]) : 0;
    if (zeroGoalShots >= 15 && (lg.mostShotsWithoutGoal === null || zeroGoalShots >= lg.mostShotsWithoutGoal)) {
      lg.mostShotsWithoutGoal = zeroGoalShots;
      if (canEmit) {
        record = { metric: 'mostShotsWithoutGoal', value: zeroGoalShots, competition: comp, isNewRecord: true };
      }
    }
  }

  // 4. Longest winless streak broken
  const broken = Number(payload.droughtBrokenGames || 0);
  if (!record && broken >= 6 && (lg.longestWinlessBroken === null || broken >= lg.longestWinlessBroken)) {
    lg.longestWinlessBroken = broken;
    if (canEmit) {
      record = { metric: 'longestWinlessBroken', value: broken, competition: comp, isNewRecord: true };
    }
  }

  return record;
}

// ---------------------------------------------------------------------------
// Expanded Salience-Scored Multi-Angle Classifier, Anti-Repetition & Fact Briefs
// ---------------------------------------------------------------------------

/**
 * Evaluates and scores ALL triggered angles (0-100) for a match/event, selecting:
 *   - `primaryAngle` (highest score; `angle` aliased for backward compatibility)
 *   - `secondaryAngle` (optional 2nd-highest distinct angle with score >= 72 and non-overlapping category)
 *   - `seasonRecord` (optional Opta-style season extreme if `seasonExtremesState` is passed)
 * Returns `null` for dull mid-table matches with no triggered angle.
 */
function classifyExpandedAngle(payload = {}, { seasonExtremesState = null, dryRun = false } = {}) {
  const phase = String(payload.phase || '').toLowerCase(); // 'pre' | 'post' | 'table'
  const hPos = Number(payload.homePos || 0);
  const aPos = Number(payload.awayPos || 0);
  const hScore = Number(payload.homeScore);
  const aScore = Number(payload.awayScore);
  const goalDiff = Number.isFinite(hScore) && Number.isFinite(aScore) ? Math.abs(hScore - aScore) : 0;
  const events = Array.isArray(payload.events) ? payload.events : [];
  const h2h = payload.h2h || null;
  const injuries = Array.isArray(payload.injuries) ? payload.injuries : [];
  const stats = payload.stats || null;

  const seasonRecord = seasonExtremesState
    ? evaluateAndUpdateSeasonExtremes(seasonExtremesState, payload, { dryRun })
    : payload.seasonRecord || null;

  const scored = [];
  const push = (angle, priority, category) => scored.push({ angle, priority, category });

  if (phase === 'pre') {
    if (h2h && (Number(h2h.winlessStreak) >= 5 || Number(h2h.yearsSinceLastWin) >= 4)) {
      push('H2H_CURSE_WATCH', 93, 'record');
    }
    if (hPos > 0 && aPos > 0 && hPos <= 3 && aPos <= 3) {
      push('TITLE_SIX_POINTER', 94, 'table');
    }
    if (hPos >= 16 && aPos >= 16) {
      push('RELEGATION_SIX_POINTER', 88, 'table');
    }
    if (injuries.some((inj) => inj && (inj.isKeyPlayer || /missing|out|suspended/i.test(String(inj.type || inj.reason || ''))))) {
      push('KEY_ABSENCE_SHOCK', 90, 'prematch');
    }
    if (payload.homeFormStreak >= 4 && payload.awayWinlessStreak >= 4) {
      push('CONTRASTING_FORM_COLLISION', 84, 'tactical');
    }
    if (payload.isRematchRevenge || (h2h && h2h.lastMeetingScore && payload.lastMeetingMargin >= 3)) {
      push('REMATCH_REVENGE_ANGLE', 85, 'record');
    }
  } else if (phase === 'table') {
    if (payload.droughtBrokenGames >= 5 || payload.droughtBrokenYears >= 3) {
      push('DROUGHT_BROKEN', 91, 'record');
    }
    if (payload.titleGapSwung) push('TITLE_RACE_SWING', 92, 'table');
    if (payload.zoneBoundarySwapped) push('ZONE_BOUNDARY_SWAP', 86, 'table');
    if (payload.extremeStreakCount >= 6) push('EXTREME_STREAK_ALERT', 85, 'record');
  } else {
    // Post-match: evaluate ALL angles so multi-angle blending can select primary + secondary
    const isDraw = Number.isFinite(hScore) && Number.isFinite(aScore) && hScore === aScore;
    const lateGoal = events.find((e) => String(e.type || '').toLowerCase() === 'goal' && !e.missedPen && Number(e.min) >= 85);
    const redCardEv = events.find((e) => String(e.type || '').toLowerCase() === 'card' && /red/i.test(String(e.detail || '')));
    const subGoalEv = events.find((e) => e.isSubGoal);
    const missedPenEv = events.find((e) => e.missedPen);

    const goalsByPlayer = new Map();
    for (const e of events) {
      if (String(e.type || '').toLowerCase() === 'goal' && !e.missedPen && e.player) {
        goalsByPlayer.set(e.player, (goalsByPlayer.get(e.player) || 0) + 1);
      }
    }
    const hasHatTrick = [...goalsByPlayer.values()].some((c) => c >= 3);

    if (payload.wasTrailingAtHt && !isDraw && payload.winnerCameFromBehind) push('COMEBACK_TURNAROUND', 94, 'drama');
    if (lateGoal && !isDraw && goalDiff === 1) push('LATE_DAGGER_WINNER', 95, 'drama');
    if (lateGoal && isDraw) push('LATE_RESCUE_DRAW', 91, 'drama');
    if (redCardEv && payload.redCardTeamWon) push('TEN_MAN_HEROICS', 93, 'discipline');
    if (redCardEv && payload.redCardTeamCollapsed) push('RED_CARD_COLLAPSE', 90, 'discipline');
    if (!isDraw && hPos > 0 && aPos > 0 && Math.abs(hPos - aPos) >= 10 && payload.underdogWon) push('SHOCK_UPSET', 92, 'table');
    if (
      !isDraw &&
      stats &&
      Array.isArray(stats.poss) &&
      Array.isArray(stats.shots) &&
      ((hScore > aScore && stats.poss[0] <= 38 && stats.shots[1] >= stats.shots[0] + 8) ||
        (aScore > hScore && stats.poss[1] <= 38 && stats.shots[0] >= stats.shots[1] + 8))
    ) {
      push('SMASH_AND_GRAB', seasonRecord?.metric === 'lowestWinningPossession' ? 94 : 89, 'tactical');
    }
    if (hasHatTrick) push('HAT_TRICK_HERO', 91, 'individual');
    if (subGoalEv) push('SUPER_SUB_IMPACT', 89, 'individual');
    if (missedPenEv && goalDiff <= 1) push('COSTLY_PENALTY_MISS', 88, 'drama');
    if (goalDiff >= 4 || (Number.isFinite(hScore) && Number.isFinite(aScore) && hScore + aScore >= 6)) {
      push('GOAL_FEST_DEMOLITION', 87, 'tactical');
    }
    if (payload.droughtBrokenGames >= 5 || payload.droughtBrokenYears >= 3) {
      push('DROUGHT_BROKEN', 88, 'record');
    }
    if (payload.isMarquee) push('MARQUEE_RESULT', 84, 'table');
  }

  if (scored.length === 0) return null;

  // Boost top score if a season extreme record was set
  scored.sort((a, b) => b.priority - a.priority);
  const primary = { ...scored[0] };
  if (seasonRecord) primary.priority = Math.min(100, primary.priority + 4);
  if (primary.priority < 72) return null;

  const secondary = scored.find(
    (s) => s.angle !== primary.angle && s.category !== primary.category && s.priority >= 72
  ) || null;

  return {
    angle: primary.angle,
    primaryAngle: primary.angle,
    secondaryAngle: secondary ? secondary.angle : null,
    priority: primary.priority,
    seasonRecord: seasonRecord || null,
    allScoredAngles: scored,
  };
}

function selectCardFormat(angle, { lastFormat = '' } = {}) {
  const a = String(angle || '').toUpperCase();
  if (a === 'H2H_CURSE_WATCH' || a === 'KEY_ABSENCE_SHOCK') return 'STAT_BRIEF';
  if (a === 'LATE_DAGGER_WINNER' || a === 'RED_CARD_COLLAPSE' || a === 'TEN_MAN_HEROICS' || a === 'SHOCK_UPSET') {
    return lastFormat === 'FLASH_2S' ? 'ANALYTICAL_3S' : 'FLASH_2S';
  }
  return 'ANALYTICAL_3S';
}

/**
 * Builds a compact, deterministic Fact Brief JSON object for v6 SFT/DPO logging.
 */
function buildCompactFactBrief(angleResult, payload = {}) {
  const events = Array.isArray(payload.events) ? payload.events : [];
  const keyEvents = events
    .filter((e) => e && (String(e.type || '').toLowerCase() === 'goal' || e.missedPen || e.isSubGoal || /red/i.test(String(e.detail || ''))))
    .slice(0, 6)
    .map((e) => ({
      min: Number(e.min) || 0,
      type: e.missedPen ? 'MISSED_PEN' : e.isSubGoal ? 'SUB_GOAL' : String(e.type || '').toUpperCase(),
      player: String(e.player || ''),
      team: String(e.team || ''),
    }));

  const score =
    Number.isFinite(Number(payload.homeScore)) && Number.isFinite(Number(payload.awayScore))
      ? `${payload.homeScore}-${payload.awayScore}`
      : '';

  const firstInjuryTeam =
    Array.isArray(payload.injuries) && payload.injuries[0]?.team ? String(payload.injuries[0].team).trim() : '';
  const affectedTeam = String(payload.affectedTeam || payload.keyTeam || firstInjuryTeam || '').trim();

  return {
    angle: angleResult?.primaryAngle || angleResult?.angle || '',
    primaryAngle: angleResult?.primaryAngle || angleResult?.angle || '',
    secondaryAngle: angleResult?.secondaryAngle || null,
    seasonRecord: angleResult?.seasonRecord || null,
    format: String(payload.format || selectCardFormat(angleResult?.primaryAngle || angleResult?.angle)),
    competition: String(payload.competition || 'PL').toUpperCase(),
    teams: [String(payload.home || ''), String(payload.away || '')].filter(Boolean),
    ...(affectedTeam ? { affectedTeam } : {}),
    score,
    keyEvents,
    h2h: payload.h2h
      ? {
          total: Number(payload.h2h.total) || 0,
          winlessStreak: Number(payload.h2h.winlessStreak) || 0,
          yearsSinceLastWin: Number(payload.h2h.yearsSinceLastWin) || 0,
          lastMeetingScore: String(payload.h2h.lastMeetingScore || ''),
        }
      : null,
    consequence: String(payload.consequenceSummary || ''),
    priority: Number(angleResult?.priority) || 80,
  };
}

/**
 * Applies anti-repetition penalties & dedup using `editorial_state`
 * (`lastAngles`, `lastSkeletonIds`, `lastClubIds`, `publishedDeltaHashes`).
 */
function selectWithEditorialAntiRepetition(candidates = [], editorialState = {}, { maxStories = 8 } = {}) {
  const lastAngles = new Set(Array.isArray(editorialState?.lastAngles) ? editorialState.lastAngles.slice(-6) : []);
  const lastSkeletons = new Set(Array.isArray(editorialState?.lastSkeletonIds) ? editorialState.lastSkeletonIds.slice(-10) : []);
  const lastClubs = new Set(Array.isArray(editorialState?.lastClubIds) ? editorialState.lastClubIds.slice(-6) : []);
  const publishedHashes = new Set(Array.isArray(editorialState?.publishedDeltaHashes) ? editorialState.publishedDeltaHashes : []);

  const scored = [];
  for (const cand of Array.isArray(candidates) ? candidates : []) {
    if (!cand) continue;
    if (cand.deltaHash && publishedHashes.has(cand.deltaHash)) continue;

    let score = Number(cand.priority || cand.editorialPriority || 80);
    if (cand.angle && lastAngles.has(cand.angle)) score -= 8;
    if (cand.skeletonId && lastSkeletons.has(cand.skeletonId)) score -= 12;
    const clubs = Array.isArray(cand.factBrief?.teams) ? cand.factBrief.teams : [];
    if (clubs.some((c) => lastClubs.has(String(c).toLowerCase()))) score -= 5;

    scored.push({ ...cand, adjustedPriority: score });
  }

  scored.sort((a, b) => b.adjustedPriority - a.adjustedPriority);

  const selected = [];
  const usedAngles = new Set();
  const usedSkeletons = new Set();
  const pool = [...scored];

  while (pool.length > 0 && selected.length < maxStories) {
    const prevSport = selected.length > 0 ? String(selected[selected.length - 1].sport || (selected[selected.length - 1].tag === 'CYC' ? 'cycling' : selected[selected.length - 1].tag === 'ATHL' ? 'athletics' : 'football')) : '';
    let pickIdx = pool.findIndex((item) => {
      if (item.skeletonId && usedSkeletons.has(item.skeletonId)) return false;
      if (item.angle && usedAngles.has(item.angle) && pool.length > maxStories - selected.length) return false;
      const sp = String(item.sport || (item.tag === 'CYC' ? 'cycling' : item.tag === 'ATHL' ? 'athletics' : 'football'));
      return !prevSport || sp !== prevSport;
    });
    if (pickIdx < 0) {
      pickIdx = pool.findIndex((item) => !(item.skeletonId && usedSkeletons.has(item.skeletonId)));
    }
    if (pickIdx < 0) break;
    const [item] = pool.splice(pickIdx, 1);
    selected.push(item);
    if (item.angle) usedAngles.add(item.angle);
    if (item.skeletonId) usedSkeletons.add(item.skeletonId);
  }
  return selected;
}

function buildExpandedStructuredStory(
  payload = {},
  { editorialState = {}, seasonExtremesState = null, seedKey = '', dryRun = false } = {}
) {
  const angleRes = classifyExpandedAngle(payload, { seasonExtremesState, dryRun });
  if (!angleRes) return null;

  const format = payload.format || selectCardFormat(angleRes.primaryAngle, { lastFormat: editorialState?.lastFormat || '' });
  const factBrief = buildCompactFactBrief(angleRes, { ...payload, format });
  const avoidSkeletonId = Array.isArray(editorialState?.lastSkeletonIds) ? editorialState.lastSkeletonIds[editorialState.lastSkeletonIds.length - 1] || '' : '';
  const nlgPayload = {
    template: angleRes.primaryAngle,
    vars: {
      comp: factBrief.competition,
      format,
      secondaryAngle: angleRes.secondaryAngle,
      seasonRecord: angleRes.seasonRecord,
      home: payload.home || '',
      away: payload.away || '',
      homeScore: payload.homeScore,
      awayScore: payload.awayScore,
      homePos: payload.homePos,
      awayPos: payload.awayPos,
      homePts: payload.homePts,
      awayPts: payload.awayPts,
      player: payload.keyPlayer || '',
      team: payload.keyTeam || payload.home || '',
      opponent: payload.opponent || payload.away || '',
      minute: payload.keyMinute || 0,
      h2h: payload.h2h || null,
      injuryReason: payload.injuryReason || '',
      droughtGames: payload.droughtBrokenGames || 0,
      droughtYears: payload.droughtBrokenYears || 0,
      stats: payload.stats || null,
    },
  };

  const rendered = renderDeterministicTigrignaWithMeta(nlgPayload, seedKey || `${angleRes.primaryAngle}:${payload.home}:${payload.away}`, {
    avoidSkeletonId,
  });

  return {
    type: 'MATCH',
    url: '',
    angle: angleRes.primaryAngle,
    primaryAngle: angleRes.primaryAngle,
    secondaryAngle: angleRes.secondaryAngle,
    seasonRecord: angleRes.seasonRecord,
    format,
    editorialPriority: angleRes.priority,
    skeletonId: rendered?.skeletonId || '',
    tiBody: rendered?.text || '',
    factBrief,
    deltaHash: computeDeltaHash(angleRes.primaryAngle, [factBrief.competition, ...factBrief.teams, factBrief.score]),
  };
}

// ---------------------------------------------------------------------------
// Hybrid FactBrief -> LLM + Deterministic Verifier with Template Fallback
// ---------------------------------------------------------------------------

const { checkDialectPurity } = require('./entities-normalizer');
const { trClubTi } = require('./tigrigna-nlg-templates');

function verifyFactBriefTigrigna(factBrief, tiText) {
  const failures = [];
  const ti = String(tiText || '').trim();
  const fb = factBrief || {};

  // 1. Ge'ez coverage, zero ::, zero Amharic-only markers, no English consequence leak
  const geezCount = (ti.match(/[\u1200-\u135A]/g) || []).length;
  if (geezCount < 20) failures.push('insufficient_geez');
  if (ti.includes('፡፡')) failures.push('double_geez_colon');

  const dialect = checkDialectPurity(ti);
  if (!dialect.clean && dialect.amharicHits.length > 0) {
    failures.push(`amharic_markers:${dialect.amharicHits.join(',')}`);
  }
  if (fb.consequence && fb.consequence.length >= 12 && ti.toLowerCase().includes(fb.consequence.toLowerCase())) {
    failures.push('english_consequence_leak');
  }

  // 2. Score / minute / seasonRecord digit parity (XብY normalized)
  if (fb.score && /^\d+-\d+$/.test(fb.score)) {
    const [a, b] = fb.score.split('-');
    if (!ti.includes(`${a}ብ${b}`) && !ti.includes(`${a}-${b}`)) {
      failures.push(`score_mismatch:${fb.score}`);
    }
  }
  for (const ev of Array.isArray(fb.keyEvents) ? fb.keyEvents : []) {
    const min = Number(ev?.min);
    if (Number.isFinite(min) && min > 0) {
      const re = new RegExp(`(?:^|[^\\d])${min}(?:$|[^\\d])`);
      if (!re.test(ti)) failures.push(`minute_missing:${min}`);
    }
  }
  if (fb.seasonRecord && Number.isFinite(Number(fb.seasonRecord.value))) {
    const val = String(fb.seasonRecord.value);
    const re = new RegExp(`(?:^|[^\\d])${val}(?:$|[^\\d])`);
    if (!re.test(ti)) failures.push(`season_record_missing:${val}`);
  }

  // 3. Canonical club / affectedTeam presence
  const requiredTeams = new Set([...(Array.isArray(fb.teams) ? fb.teams : []), ...(fb.affectedTeam ? [fb.affectedTeam] : [])]);
  for (const t of requiredTeams) {
    if (!t) continue;
    const tiClub = trClubTi(t);
    if (tiClub && !ti.includes(tiClub)) {
      failures.push(`club_missing:${t}`);
    }
  }

  return { ok: failures.length === 0, failures };
}

async function renderStructuredStoryHybrid(factBrief, { llmGenerator = null, fallbackTemplate = '' } = {}) {
  if (typeof llmGenerator !== 'function') {
    return {
      text: String(fallbackTemplate || ''),
      renderSource: 'template',
      verifierFailures: [],
    };
  }

  try {
    const llmOut = String((await llmGenerator(factBrief)) || '').trim();
    const check = verifyFactBriefTigrigna(factBrief, llmOut);
    if (check.ok) {
      return {
        text: llmOut,
        renderSource: 'llm',
        verifierFailures: [],
      };
    }
    return {
      text: String(fallbackTemplate || ''),
      renderSource: 'template_fallback',
      verifierFailures: check.failures,
    };
  } catch (err) {
    return {
      text: String(fallbackTemplate || ''),
      renderSource: 'template_fallback',
      verifierFailures: [`llm_error:${err?.message || err}`],
    };
  }
}

module.exports = {
  BIG6_PL_CLUB_KEYS,
  DEFAULT_FAVORITE_CLUBS,
  resolveFavoriteClubs,
  normalizePlClubKey,
  computeDeltaHash,
  classifyPlFixtureWindow,
  buildPlFixturePreviewCandidates,
  classifyPlResultAngle,
  buildPlResultAngleCandidates,
  snapshotPlTableState,
  evaluatePlTableDelta,
  buildPlTableDeltaCandidate,
  buildPlFiveAngleStatCandidates,
  renderAndDeduplicateSkeletons,
  buildPlEditorialStories,
  buildFavoriteClubMatchAlerts,
  createSeasonExtremesState,
  evaluateAndUpdateSeasonExtremes,
  selectCardFormat,
  classifyExpandedAngle,
  buildCompactFactBrief,
  selectWithEditorialAntiRepetition,
  buildExpandedStructuredStory,
  verifyFactBriefTigrigna,
  renderStructuredStoryHybrid,
};
