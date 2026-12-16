/**
 * Live Top-3 Leagues Scoreboard Proxy (ESPN Public Soccer API)
 * -----------------------------------------------------------------
 * Zero-key, fault-isolated live match tracker for LEON Football covering
 * Premier League (`PL`), La Liga (`PD`), and Serie A (`SA`) in parallel.
 * Returns only currently in-play / halftime matches with exact live clock
 * and goalscorers. Never throws on upstream failure.
 */

export const ESPN_LIVE_LEAGUES = Object.freeze([
  { comp: 'PL', slug: 'eng.1' },
  { comp: 'PD', slug: 'esp.1' },
  { comp: 'SA', slug: 'ita.1' },
  { comp: 'CL', slug: 'uefa.champions' },
]);

export const ESPN_PL_SCOREBOARD_URL =
  'https://site.api.espn.com/apis/site/v2/sports/soccer/eng.1/scoreboard';

export function parseEspnLivePlScoreboard(data, nowIso = new Date().toISOString(), compCode = 'PL') {
  const events = Array.isArray(data?.events) ? data.events : [];
  const live = [];

  for (const ev of events) {
    const comp = Array.isArray(ev?.competitions) ? ev.competitions[0] : null;
    if (!comp) continue;
    const status = comp.status || ev.status || {};
    const stType = status.type || {};
    const stateStr = String(stType.state || '').toLowerCase();
    if (stateStr !== 'in') continue;

    const competitors = Array.isArray(comp.competitors) ? comp.competitors : [];
    const homeComp = competitors.find((c) => c?.homeAway === 'home');
    const awayComp = competitors.find((c) => c?.homeAway === 'away');
    if (!homeComp || !awayComp) continue;

    const homeId = String(homeComp.team?.id || homeComp.id || '');
    const awayId = String(awayComp.team?.id || awayComp.id || '');
    const home = String(
      homeComp.team?.shortDisplayName || homeComp.team?.displayName || homeComp.team?.name || ''
    ).trim();
    const away = String(
      awayComp.team?.shortDisplayName || awayComp.team?.displayName || awayComp.team?.name || ''
    ).trim();
    if (!home || !away) continue;

    const parsedHome = Number.parseInt(homeComp.score, 10);
    const parsedAway = Number.parseInt(awayComp.score, 10);
    const homeScore = Number.isFinite(parsedHome) ? parsedHome : 0;
    const awayScore = Number.isFinite(parsedAway) ? parsedAway : 0;

    const stName = String(stType.name || '').toUpperCase();
    const shortDetail = String(stType.shortDetail || '').trim();
    const isHalf = stName.includes('HALFTIME') || shortDetail.toUpperCase() === 'HT';
    const rawClock = String(status.displayClock || shortDetail || '').trim();
    const clock = isHalf ? 'HT' : rawClock || 'LIVE';
    const state = isHalf ? 'PAUSED' : 'IN_PLAY';

    const details = Array.isArray(comp.details) ? comp.details : [];
    const scorers = [];
    for (const d of details) {
      if (!d || d.scoringPlay !== true) continue;
      const athletes = Array.isArray(d.athletesInvolved) ? d.athletesInvolved : [];
      const player = String(athletes[0]?.shortName || athletes[0]?.displayName || '').trim();
      if (!player) continue;
      const min = String(d.clock?.displayValue || '').trim();
      const dTeamId = String(d.team?.id || '');
      const team = dTeamId && dTeamId === homeId ? 'h' : dTeamId && dTeamId === awayId ? 'a' : '';
      scorers.push({
        min,
        player,
        team,
        penalty: Boolean(d.penaltyKick),
        og: Boolean(d.ownGoal),
      });
    }

    live.push({
      id: String(ev.id || comp.id || `${compCode}-${home}-${away}`),
      comp: compCode,
      home,
      away,
      homeScore,
      awayScore,
      clock,
      state,
      scorers,
    });
  }

  return {
    updatedAt: nowIso,
    live,
  };
}

async function fetchOneLeagueLive(lg, fetchImpl, timeoutMs, nowIso) {
  const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
  const url = `https://site.api.espn.com/apis/site/v2/sports/soccer/${lg.slug}/scoreboard`;

  try {
    const resp = await fetchImpl(url, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'User-Agent': 'LEON-Football-Live/1.0',
      },
      signal: ctrl ? ctrl.signal : undefined,
    });
    if (!resp || !resp.ok) return { ok: false, live: [] };
    const data = await resp.json();
    const parsed = parseEspnLivePlScoreboard(data, nowIso, lg.comp);
    return { ok: true, live: parsed.live };
  } catch {
    return { ok: false, live: [] };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function fetchLivePlScoreboard(fetchImpl = fetch, timeoutMs = 7000) {
  const nowIso = new Date().toISOString();
  const settled = await Promise.all(
    ESPN_LIVE_LEAGUES.map((lg) => fetchOneLeagueLive(lg, fetchImpl, timeoutMs, nowIso))
  );
  const anyOk = settled.some((r) => r.ok);
  const live = settled.flatMap((r) => r.live);
  return {
    ok: anyOk,
    payload: {
      updatedAt: nowIso,
      leagues: ESPN_LIVE_LEAGUES.map((l) => l.comp),
      live,
    },
  };
}
