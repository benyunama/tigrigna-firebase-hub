/**
 * Structured Sports Scores, Fixtures & Standings Proxy (`GET /sportsScores`)
 * -------------------------------------------------------------------------
 * Zero-hallucination deterministic sports data layer for LEON Sports.
 * - Uses `football-data.org` v4 automatically if `FOOTBALL_DATA_API_KEY` secret is set.
 * - Otherwise uses TheSportsDB v1 (`SPORTSDB_API_KEY` or prototype key `123`).
 * - Pure Web Fetch ES module (zero Node-only dependencies).
 */

export const SPORTS_LEAGUES = {
  pl: {
    key: 'pl',
    name: 'Premier League',
    tiName: 'ፕሪምየር ሊግ',
    flag: '🏴',
    sportsDbId: '4328',
    footballDataCode: 'PL',
  },
  ucl: {
    key: 'ucl',
    name: 'Champions League',
    tiName: 'ሻምፕዮንስ ሊግ',
    flag: '⭐',
    sportsDbId: '4480',
    footballDataCode: 'CL',
  },
  laliga: {
    key: 'laliga',
    name: 'La Liga',
    tiName: 'ላ ሊጋ',
    flag: '🇪🇸',
    sportsDbId: '4335',
    footballDataCode: 'PD',
  },
  seriea: {
    key: 'seriea',
    name: 'Serie A',
    tiName: 'ሴሪ ኣ',
    flag: '🇮🇹',
    sportsDbId: '4332',
    footballDataCode: 'SA',
  },
  bundesliga: {
    key: 'bundesliga',
    name: 'Bundesliga',
    tiName: 'ቡንደስሊጋ',
    flag: '🇩🇪',
    sportsDbId: '4331',
    footballDataCode: 'BL1',
  },
};

const CLUB_TI_NAMES = {
  arsenal: 'ኣርሰናል',
  liverpool: 'ሊቨርፑል',
  'manchester city': 'ማንቸስተር ሲቲ',
  'manchester united': 'ማንቸስተር ዩናይትድ',
  chelsea: 'ቸልሲ',
  'tottenham hotspur': 'ቶተንሃም',
  tottenham: 'ቶተንሃም',
  'newcastle united': 'ኒውካስል',
  'aston villa': 'ኣስቶን ቪላ',
  'west ham united': 'ወስት ሃም',
  everton: 'ኤቨርተን',
  brighton: 'ብራይተን',
  'brighton and hove albion': 'ብራይተን',
  fulham: 'ፉልሃም',
  brentford: 'ብሬንትፎርድ',
  'crystal palace': 'ክሪስታል ፓላስ',
  'nottingham forest': 'ኖቲንግሃም ፎረስት',
  'real madrid': 'ሪያል ማድሪድ',
  barcelona: 'ባርሴሎና',
  'fc barcelona': 'ባርሴሎና',
  'atletico madrid': 'ኣትለቲኮ ማድሪድ',
  'atlético madrid': 'ኣትለቲኮ ማድሪድ',
  sevilla: 'ሰቪላ',
  valencia: 'ቫለንስያ',
  villarreal: 'ቪላሪያል',
  'real sociedad': 'ሪያል ሶሲዳድ',
  'athletic bilbao': 'ኣትለቲክ ቢልባኦ',
  'athletic club': 'ኣትለቲክ ቢልባኦ',
  'real betis': 'ሪያል ቤቲስ',
  'bayern munich': 'ባየርን ሙኒክ',
  'fc bayern münchen': 'ባየርን ሙኒክ',
  'borussia dortmund': 'ቦሩስያ ዶርትሙንድ',
  'bayer leverkusen': 'ባየር ለቨርኩዘን',
  'rb leipzig': 'ላይፕዚግ',
  'eintracht frankfurt': 'ፍራንክፈርት',
  inter: 'ኢንተር ሚላን',
  'inter milan': 'ኢንተር ሚላን',
  'fc internazionale milano': 'ኢንተር ሚላን',
  'ac milan': 'ኤሲ ሚላን',
  juventus: 'ጁቬንቱስ',
  napoli: 'ናፖሊ',
  roma: 'ሮማ',
  'as roma': 'ሮማ',
  lazio: 'ላዝዮ',
  atalanta: 'ኣታላንታ',
  fiorentina: 'ፊዮረንቲና',
  'paris saint-germain': 'ፓሪስ ሳን-ዠርመን',
  'paris sg': 'ፓሪስ ሳን-ዠርመን',
  ajax: 'ኣያክስ',
  benfica: 'ቤንፊካ',
  porto: 'ፖርቶ',
  sporting: 'ስፖርቲንግ',
  celtic: 'ሰልቲክ',
};

export function toTigrignaClubName(rawName) {
  const clean = String(rawName || '').trim();
  if (!clean) return '';
  const low = clean.toLowerCase().replace(/\s+fc$|\s+cf$|\s+sc$/i, '').trim();
  if (CLUB_TI_NAMES[clean.toLowerCase()]) return CLUB_TI_NAMES[clean.toLowerCase()];
  if (CLUB_TI_NAMES[low]) return CLUB_TI_NAMES[low];
  return clean;
}

export function resolveLeagueConfig(rawKey) {
  const key = String(rawKey || 'pl').trim().toLowerCase();
  return SPORTS_LEAGUES[key] || SPORTS_LEAGUES.pl;
}

async function fetchJsonSafe(url, headers = {}, fetchImpl = fetch, timeoutMs = 10000) {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const resp = await fetchImpl(url, {
      method: 'GET',
      headers: { Accept: 'application/json', ...headers },
      ...(controller ? { signal: controller.signal } : {}),
    });
    if (!resp.ok) return null;
    return await resp.json();
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function normalizeSportsDbEvent(ev) {
  const homeTeam = String(ev.strHomeTeam || '').trim();
  const awayTeam = String(ev.strAwayTeam || '').trim();
  if (!homeTeam || !awayTeam) return null;
  const hasScore = ev.intHomeScore !== null && ev.intHomeScore !== undefined && ev.intHomeScore !== '';
  return {
    id: String(ev.idEvent || `${homeTeam}-${awayTeam}-${ev.dateEvent || ''}`),
    homeTeam,
    homeTeamTi: toTigrignaClubName(homeTeam),
    awayTeam,
    awayTeamTi: toTigrignaClubName(awayTeam),
    homeScore: hasScore ? Number(ev.intHomeScore) : null,
    awayScore: hasScore && ev.intAwayScore !== '' && ev.intAwayScore !== null ? Number(ev.intAwayScore) : null,
    homeBadge: String(ev.strHomeTeamBadge || '').trim(),
    awayBadge: String(ev.strAwayTeamBadge || '').trim(),
    date: String(ev.dateEvent || '').trim(),
    time: String(ev.strTime || '').slice(0, 5),
    round: ev.intRound ? String(ev.intRound) : '',
    venue: String(ev.strVenue || '').trim(),
    status: String(ev.strStatus || (hasScore ? 'FT' : 'Scheduled')).trim(),
  };
}

function normalizeSportsDbTableRow(row) {
  const team = String(row.strTeam || '').trim();
  if (!team) return null;
  return {
    rank: Number(row.intRank || 0),
    team,
    teamTi: toTigrignaClubName(team),
    badge: String(row.strBadge || row.strTeamBadge || '').trim(),
    played: Number(row.intPlayed || 0),
    won: Number(row.intWin || 0),
    drawn: Number(row.intDraw || 0),
    lost: Number(row.intLoss || 0),
    gd: Number(row.intGoalDifference || 0),
    points: Number(row.intPoints || 0),
    form: String(row.strForm || '').trim(),
  };
}

async function fetchFromTheSportsDb(league, apiKey, fetchImpl) {
  const base = `https://www.thesportsdb.com/api/v1/json/${encodeURIComponent(apiKey || '123')}`;
  const [pastData, nextData, tableData] = await Promise.all([
    fetchJsonSafe(`${base}/eventspastleague.php?id=${league.sportsDbId}`, {}, fetchImpl),
    fetchJsonSafe(`${base}/eventsnextleague.php?id=${league.sportsDbId}`, {}, fetchImpl),
    fetchJsonSafe(`${base}/lookuptable.php?l=${league.sportsDbId}`, {}, fetchImpl),
  ]);

  const recentRaw = Array.isArray(pastData?.events) ? pastData.events : [];
  const upcomingRaw = Array.isArray(nextData?.events) ? nextData.events : [];
  const tableRaw = Array.isArray(tableData?.table) ? tableData.table : [];

  const recent = recentRaw.map(normalizeSportsDbEvent).filter(Boolean).slice(0, 12);
  const upcoming = upcomingRaw.map(normalizeSportsDbEvent).filter(Boolean).slice(0, 12);
  const table = tableRaw
    .map(normalizeSportsDbTableRow)
    .filter(Boolean)
    .sort((a, b) => a.rank - b.rank)
    .slice(0, 20);

  return {
    ok: true,
    provider: 'thesportsdb',
    league: {
      key: league.key,
      name: league.name,
      tiName: league.tiName,
      flag: league.flag,
    },
    recent,
    upcoming,
    table,
    fetchedAt: new Date().toISOString(),
  };
}

async function fetchFromFootballData(league, apiKey, fetchImpl) {
  const base = `https://api.football-data.org/v4/competitions/${league.footballDataCode}`;
  const headers = { 'X-Auth-Token': apiKey };
  const [finData, schData, standData] = await Promise.all([
    fetchJsonSafe(`${base}/matches?status=FINISHED&limit=12`, headers, fetchImpl),
    fetchJsonSafe(`${base}/matches?status=SCHEDULED&limit=12`, headers, fetchImpl),
    fetchJsonSafe(`${base}/standings`, headers, fetchImpl),
  ]);

  const mapMatch = (m) => {
    const homeTeam = String(m.homeTeam?.shortName || m.homeTeam?.name || '').trim();
    const awayTeam = String(m.awayTeam?.shortName || m.awayTeam?.name || '').trim();
    if (!homeTeam || !awayTeam) return null;
    const utc = String(m.utcDate || '');
    const ft = m.score?.fullTime || {};
    return {
      id: String(m.id || `${homeTeam}-${awayTeam}-${utc}`),
      homeTeam,
      homeTeamTi: toTigrignaClubName(homeTeam),
      awayTeam,
      awayTeamTi: toTigrignaClubName(awayTeam),
      homeScore: typeof ft.home === 'number' ? ft.home : null,
      awayScore: typeof ft.away === 'number' ? ft.away : null,
      homeBadge: String(m.homeTeam?.crest || '').trim(),
      awayBadge: String(m.awayTeam?.crest || '').trim(),
      date: utc.slice(0, 10),
      time: utc.slice(11, 16),
      round: m.matchday ? String(m.matchday) : '',
      venue: '',
      status: String(m.status || 'SCHEDULED'),
    };
  };

  const recent = (Array.isArray(finData?.matches) ? finData.matches : [])
    .slice(-12)
    .reverse()
    .map(mapMatch)
    .filter(Boolean);
  const upcoming = (Array.isArray(schData?.matches) ? schData.matches : [])
    .slice(0, 12)
    .map(mapMatch)
    .filter(Boolean);

  const totalStanding = Array.isArray(standData?.standings)
    ? standData.standings.find((s) => s.type === 'TOTAL') || standData.standings[0]
    : null;
  const table = (Array.isArray(totalStanding?.table) ? totalStanding.table : [])
    .map((r) => {
      const team = String(r.team?.shortName || r.team?.name || '').trim();
      if (!team) return null;
      return {
        rank: Number(r.position || 0),
        team,
        teamTi: toTigrignaClubName(team),
        badge: String(r.team?.crest || '').trim(),
        played: Number(r.playedGames || 0),
        won: Number(r.won || 0),
        drawn: Number(r.draw || 0),
        lost: Number(r.lost || 0),
        gd: Number(r.goalDifference || 0),
        points: Number(r.points || 0),
        form: String(r.form || '').replace(/,/g, ''),
      };
    })
    .filter(Boolean)
    .slice(0, 20);

  return {
    ok: true,
    provider: 'football-data',
    league: {
      key: league.key,
      name: league.name,
      tiName: league.tiName,
      flag: league.flag,
    },
    recent,
    upcoming,
    table,
    fetchedAt: new Date().toISOString(),
  };
}

export async function fetchLeagueScores(leagueKey, env = {}, fetchImpl = fetch) {
  const league = resolveLeagueConfig(leagueKey);
  const fdKey = String(env.FOOTBALL_DATA_API_KEY || '').trim();
  if (fdKey) {
    return fetchFromFootballData(league, fdKey, fetchImpl);
  }
  const sdbKey = String(env.SPORTSDB_API_KEY || '123').trim();
  return fetchFromTheSportsDb(league, sdbKey, fetchImpl);
}
