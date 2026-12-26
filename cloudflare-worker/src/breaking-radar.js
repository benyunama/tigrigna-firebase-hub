/**
 * LEON Football 3-Minute Breaking-News & Match-Whistle Radar (`src/breaking-radar.js`)
 * ------------------------------------------------------------------------------------
 * $0 Cloudflare Worker cron probe (`* /3 * * * *`) that watches top-tier football RSS
 * feeds, ESPN JSON News, and ESPN live/recent scoreboards across PL, La Liga, Serie A,
 * and UEFA Champions League.
 *
 * When an unseen high-signal breaking story or Favorite-Club HT/FT whistle is detected,
 * dispatches GitHub Actions (`sync-sports-feed.yml` or `sync-sports-fast.yml`) immediately
 * with cooldown protection and compact Firestore state (`apps/sports/scoreboard/radar_state`).
 *
 * Zero external npm packages; reuses RS256 Firestore auth from `src/admin-dpo.js`.
 */

import {
  getFirestoreAccessToken,
  fsGetDoc,
  fsPatchDoc,
} from './admin-dpo.js';

export const RADAR_STATE_DOC_PATH = 'apps/sports/scoreboard/radar_state';
export const RADAR_TIMEOUT_MS = 4000;
export const NEWS_COOLDOWN_MS = 45 * 60 * 1000; // Batch breaking-news bursts into 1 Modal wake per 45 min
export const FAST_COOLDOWN_MS = 3 * 60 * 1000; // $0 GPU fast wire stays at 3 min
export const FT_RECENT_WINDOW_MS = 30 * 60 * 1000;
export const FT_KICKOFF_MAX_AGE_MS = 165 * 60 * 1000; // ~115m match + 50m buffer
export const MAX_SEEN_IDS = 150;
export const MAX_SEEN_MATCH_STATES = 60;
export const MAX_ITEMS_PER_SOURCE = 10;

export const RADAR_RSS_SOURCES = Object.freeze([
  { tag: 'BBC', url: 'https://feeds.bbci.co.uk/sport/football/rss.xml', scoped: false },
  { tag: 'SKY', url: 'https://www.skysports.com/rss/11661', scoped: true },
  { tag: 'ATH', url: 'https://www.nytimes.com/athletic/rss/football/', scoped: false },
  { tag: 'MARCA', url: 'https://e00-marca.uecdn.es/rss/en/index.xml', scoped: true },
  { tag: 'FITA', url: 'https://football-italia.net/feed/', scoped: true },
]);

export const RADAR_ESPN_SLUGS = Object.freeze([
  { comp: 'PL', slug: 'eng.1' },
  { comp: 'PD', slug: 'esp.1' },
  { comp: 'SA', slug: 'ita.1' },
  { comp: 'CL', slug: 'uefa.champions' },
]);

export const DEFAULT_FAVORITE_CLUB_PATTERNS = Object.freeze([
  'arsenal',
  'liverpool',
  'manchester city',
  'man city',
  'manchester united',
  'man united',
  'man utd',
  'chelsea',
  'real madrid',
  'barcelona',
  'barca',
]);

const HIGH_SIGNAL_TRIGGER_RE =
  /\b(?:breaking|official|officially|confirmed|signs?|signed|sacked|fired|appointed|appoints|agreement|here\s+we\s+go|done\s+deal|contract|ruled\s+out|injured|injury|red\s+card)\b/i;

const ACTIVE_LEAGUE_SCOPE_RE =
  /\b(?:premier\s+league|champions\s+league|\bucl\b|la\s+liga|serie\s+a|arsenal|liverpool|man(?:chester)?\s*(?:city|united|utd)|chelsea|tottenham|spurs|newcastle|aston\s+villa|everton|west\s+ham|brighton|fulham|brentford|crystal\s+palace|bournemouth|nottingham\s+forest|wolves|leicester|real\s+madrid|barcelona|atletico\s+madrid|sevilla|villarreal|real\s+betis|athletic\s+bilbao|inter\s+milan|ac\s+milan|juventus|napoli|roma|lazio|atalanta|fiorentina)\b/i;

const LOW_SIGNAL_SKIP_RE =
  /\b(?:podcast|quiz|watch:|video:|live\s+blog|live\s+updates|betting|odds|best\s+bets|free\s+picks|fantasy\s+tips)\b/i;

function escapeRegExp(str) {
  return String(str || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function resolveFavoriteClubRegex(env = {}) {
  const raw = String(env?.FAVORITE_CLUBS || '').trim();
  const terms = raw
    ? raw
        .split(/[,;|]+/)
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean)
    : [...DEFAULT_FAVORITE_CLUB_PATTERNS];
  // Expand common short aliases automatically if user provided Manchester City / United / Barcelona
  const expanded = new Set(terms);
  if (expanded.has('manchester city')) expanded.add('man city');
  if (expanded.has('manchester united')) {
    expanded.add('man united');
    expanded.add('man utd');
  }
  if (expanded.has('barcelona')) expanded.add('barca');
  const sorted = [...expanded].sort((a, b) => b.length - a.length);
  return new RegExp(`\\b(?:${sorted.map(escapeRegExp).join('|')})\\b`, 'i');
}

export function compactItemId(tag, rawKey) {
  const input = `${String(tag || '').toUpperCase()}|${String(rawKey || '').trim().toLowerCase()}`;
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < input.length; i++) {
    const c = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (c + i), 0x85ebca6b) >>> 0;
  }
  return `${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
}

function decodeXmlBasic(raw) {
  return String(raw || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#8217;|&#x2019;/gi, "'")
    .replace(/&#8216;|&#x2018;/gi, "'")
    .replace(/&#8220;|&#8221;|&#x201c;|&#x201d;/gi, '"')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractXmlTag(block, tagName) {
  const re = new RegExp(`<${tagName}\\b[^>]*>([\\s\\S]*?)<\\/${tagName}>`, 'i');
  const m = String(block || '').match(re);
  return m ? decodeXmlBasic(m[1]) : '';
}

function extractAtomHref(block) {
  const m = String(block || '').match(/<link\b[^>]*\bhref=["']([^"']+)["'][^>]*>/i);
  return m ? decodeXmlBasic(m[1]) : '';
}

export function parseLightweightRssItems(xmlText, tag, maxItems = MAX_ITEMS_PER_SOURCE) {
  const xml = String(xmlText || '');
  if (!xml) return [];
  const out = [];
  const blockRe = /<(?:item|entry)\b[^>]*>([\s\S]*?)<\/(?:item|entry)>/gi;
  let m;
  while ((m = blockRe.exec(xml)) !== null && out.length < maxItems) {
    const block = m[1];
    const title = extractXmlTag(block, 'title');
    const link = extractXmlTag(block, 'link') || extractAtomHref(block);
    const guid = extractXmlTag(block, 'guid') || extractXmlTag(block, 'id') || link;
    const desc = extractXmlTag(block, 'description') || extractXmlTag(block, 'summary');
    if (!title || !guid) continue;
    out.push({
      id: compactItemId(tag, guid),
      tag,
      title,
      desc: desc.slice(0, 260),
      url: link || guid,
    });
  }
  return out;
}

async function fetchWithTimeout(url, fetchImpl, timeoutMs = RADAR_TIMEOUT_MS, headers = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(url, {
      method: 'GET',
      headers: {
        'User-Agent': 'fiska-ai-gateway/1.0 (+https://fiskasport.com)',
        ...headers,
      },
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

export function isHighSignalRadarStory(item, { favClubRe, scopedSource = false } = {}) {
  const title = String(item?.title || '').trim();
  const desc = String(item?.desc || '').trim();
  if (!title) return false;
  if (title.includes('?')) return false;
  if (LOW_SIGNAL_SKIP_RE.test(title)) return false;

  const combined = `${title} ${desc}`;
  if (!scopedSource && !ACTIVE_LEAGUE_SCOPE_RE.test(combined)) {
    return false;
  }
  const hasTrigger = HIGH_SIGNAL_TRIGGER_RE.test(combined);
  const hasFavClub = favClubRe ? favClubRe.test(combined) : false;
  return hasTrigger || hasFavClub;
}

export async function probeTopTierNews({ env = {}, fetchImpl = fetch, timeoutMs = RADAR_TIMEOUT_MS } = {}) {
  const favClubRe = resolveFavoriteClubRegex(env);
  const allItems = [];
  const highSignal = [];
  const sourceStats = [];

  await Promise.all([
    ...RADAR_RSS_SOURCES.map(async (src) => {
      try {
        const res = await fetchWithTimeout(src.url, fetchImpl, timeoutMs, {
          Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml',
        });
        if (!res.ok) {
          sourceStats.push({ source: src.tag, ok: false, status: res.status, count: 0 });
          return;
        }
        const xml = await res.text();
        const items = parseLightweightRssItems(xml, src.tag, MAX_ITEMS_PER_SOURCE);
        sourceStats.push({ source: src.tag, ok: true, status: res.status, count: items.length });
        for (const it of items) {
          allItems.push(it);
          if (isHighSignalRadarStory(it, { favClubRe, scopedSource: src.scoped })) {
            highSignal.push(it);
          }
        }
      } catch (err) {
        sourceStats.push({ source: src.tag, ok: false, error: err?.name === 'AbortError' ? 'timeout' : err?.message || 'err', count: 0 });
      }
    }),
    ...RADAR_ESPN_SLUGS.map(async ({ comp, slug }) => {
      const url = `https://site.api.espn.com/apis/site/v2/sports/soccer/${slug}/news?limit=${MAX_ITEMS_PER_SOURCE}`;
      try {
        const res = await fetchWithTimeout(url, fetchImpl, timeoutMs, { Accept: 'application/json' });
        if (!res.ok) {
          sourceStats.push({ source: `ESPN:${comp}`, ok: false, status: res.status, count: 0 });
          return;
        }
        const data = await res.json();
        const arts = Array.isArray(data?.articles) ? data.articles.slice(0, MAX_ITEMS_PER_SOURCE) : [];
        sourceStats.push({ source: `ESPN:${comp}`, ok: true, status: res.status, count: arts.length });
        for (const a of arts) {
          const title = String(a?.headline || '').trim();
          const desc = String(a?.description || '').trim();
          const link = String(a?.links?.web?.href || a?.links?.mobile?.href || a?.id || '').trim();
          if (!title || !link) continue;
          const it = {
            id: compactItemId('ESPN', link),
            tag: 'ESPN',
            title,
            desc: desc.slice(0, 260),
            url: link,
          };
          allItems.push(it);
          if (isHighSignalRadarStory(it, { favClubRe, scopedSource: true })) {
            highSignal.push(it);
          }
        }
      } catch (err) {
        sourceStats.push({ source: `ESPN:${comp}`, ok: false, error: err?.name === 'AbortError' ? 'timeout' : err?.message || 'err', count: 0 });
      }
    }),
  ]);

  return { allItems, highSignal, sourceStats };
}

export async function probeFavoriteClubWhistles({
  env = {},
  now = new Date(),
  fetchImpl = fetch,
  timeoutMs = RADAR_TIMEOUT_MS,
} = {}) {
  const favClubRe = resolveFavoriteClubRegex(env);
  const nowMs = now instanceof Date ? now.getTime() : Number(now) || Date.now();
  const detectedStates = [];

  await Promise.all(
    RADAR_ESPN_SLUGS.map(async ({ comp, slug }) => {
      const url = `https://site.api.espn.com/apis/site/v2/sports/soccer/${slug}/scoreboard`;
      try {
        const res = await fetchWithTimeout(url, fetchImpl, timeoutMs, { Accept: 'application/json' });
        if (!res.ok) return;
        const data = await res.json();
        const events = Array.isArray(data?.events) ? data.events : [];
        for (const ev of events) {
          const compObj = Array.isArray(ev?.competitions) ? ev.competitions[0] : null;
          const competitors = Array.isArray(compObj?.competitors) ? compObj.competitors : [];
          const homeC = competitors.find((c) => c?.homeAway === 'home') || competitors[0];
          const awayC = competitors.find((c) => c?.homeAway === 'away') || competitors[1];
          const homeName = String(homeC?.team?.displayName || homeC?.team?.shortDisplayName || '').trim();
          const awayName = String(awayC?.team?.displayName || awayC?.team?.shortDisplayName || '').trim();
          if (!homeName || !awayName) continue;
          if (!favClubRe.test(homeName) && !favClubRe.test(awayName)) continue;

          const stType = compObj?.status?.type || ev?.status?.type || {};
          const stName = String(stType.name || '').toUpperCase();
          const stShort = String(stType.shortDetail || '').toUpperCase();
          const stState = String(stType.state || '').toLowerCase();
          const matchId = String(ev?.id || '').trim();
          if (!matchId) continue;

          if (stName === 'STATUS_HALFTIME' || stName === 'PAUSED' || stShort === 'HT') {
            detectedStates.push({
              stateKey: `${matchId}:HT`,
              phase: 'HT',
              comp,
              matchId,
              home: homeName,
              away: awayName,
            });
            continue;
          }

          const isFt =
            stName === 'STATUS_FULL_TIME' ||
            stName === 'FINISHED' ||
            stShort === 'FT' ||
            (stState === 'post' && stType.completed === true);
          if (isFt) {
            const completedMs = Date.parse(ev?.completedAt || compObj?.status?.completedAt || '');
            const kickoffMs = Date.parse(ev?.date || '');
            const isRecentFt = Number.isFinite(completedMs)
              ? nowMs - completedMs >= -60000 && nowMs - completedMs <= FT_RECENT_WINDOW_MS
              : Number.isFinite(kickoffMs) && nowMs - kickoffMs >= 0 && nowMs - kickoffMs <= FT_KICKOFF_MAX_AGE_MS;
            if (isRecentFt) {
              detectedStates.push({
                stateKey: `${matchId}:FT`,
                phase: 'FT',
                comp,
                matchId,
                home: homeName,
                away: awayName,
              });
            }
          }
        }
      } catch {
        // Fault-isolated per league scoreboard
      }
    })
  );

  return detectedStates;
}

async function dispatchGitHubWorkflow({ workflowFile, inputs = null, env = {}, fetchImpl = fetch }) {
  const token = String(env?.GITHUB_DISPATCH_TOKEN || '').trim();
  const repo = String(env?.GITHUB_REPO || 'benyunama/tigrigna-firebase-hub').trim();
  if (!token) {
    return { dispatched: false, skipped: true, reason: 'missing_github_dispatch_token', workflowFile };
  }

  const url = `https://api.github.com/repos/${repo}/actions/workflows/${workflowFile}/dispatches`;
  const payload = inputs ? { ref: 'main', inputs } : { ref: 'main' };
  const resp = await fetchImpl(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'Content-Type': 'application/json',
      'User-Agent': 'leon-ai-gateway',
      'X-GitHub-Api-Version': '2022-11-28',
    },
    body: JSON.stringify(payload),
  });

  return {
    dispatched: resp.ok,
    skipped: false,
    status: resp.status,
    workflowFile,
  };
}

function emptyRadarState() {
  return {
    seenIds: [],
    seenMatchStates: [],
    lastNewsDispatchAt: '',
    lastFastDispatchAt: '',
    lastCheckedAt: '',
    lastReason: '',
  };
}

export async function loadRadarState(env = {}, fetchImpl = fetch) {
  if (!String(env?.FIREBASE_SERVICE_ACCOUNT_JSON || '').trim()) {
    return { state: emptyRadarState(), exists: false, firestoreConfigured: false, projectId: '', accessToken: '' };
  }
  const { accessToken, projectId } = await getFirestoreAccessToken(env, fetchImpl);
  const doc = await fsGetDoc(projectId, accessToken, RADAR_STATE_DOC_PATH, fetchImpl);
  if (!doc) {
    return { state: emptyRadarState(), exists: false, firestoreConfigured: true, projectId, accessToken };
  }
  return {
    state: {
      seenIds: Array.isArray(doc.seenIds) ? doc.seenIds.map(String).filter(Boolean).slice(-MAX_SEEN_IDS) : [],
      seenMatchStates: Array.isArray(doc.seenMatchStates)
        ? doc.seenMatchStates.map(String).filter(Boolean).slice(-MAX_SEEN_MATCH_STATES)
        : [],
      lastNewsDispatchAt: String(doc.lastNewsDispatchAt || ''),
      lastFastDispatchAt: String(doc.lastFastDispatchAt || ''),
      lastCheckedAt: String(doc.lastCheckedAt || ''),
      lastReason: String(doc.lastReason || ''),
    },
    exists: true,
    firestoreConfigured: true,
    projectId,
    accessToken,
  };
}

function appendCapped(existingArr, newItems, maxLen) {
  const out = [...(Array.isArray(existingArr) ? existingArr : [])];
  const seen = new Set(out);
  for (const item of newItems) {
    if (item && !seen.has(item)) {
      seen.add(item);
      out.push(item);
    }
  }
  return out.length > maxLen ? out.slice(-maxLen) : out;
}

export async function runBreakingRadar(env = {}, fetchImpl = fetch, { now = new Date() } = {}) {
  const nowDate = now instanceof Date ? now : new Date(now);
  const nowMs = nowDate.getTime();
  const nowIso = nowDate.toISOString();

  let stateBundle;
  try {
    stateBundle = await loadRadarState(env, fetchImpl);
  } catch (err) {
    return {
      ok: false,
      error: err?.message || 'Failed to load radar_state from Firestore.',
      checkedAt: nowIso,
    };
  }

  const { state, exists, firestoreConfigured, projectId, accessToken } = stateBundle;

  const [newsProbe, whistleStates] = await Promise.all([
    probeTopTierNews({ env, fetchImpl }),
    probeFavoriteClubWhistles({ env, now: nowDate, fetchImpl }),
  ]);

  const isColdSeed = !exists && state.seenIds.length === 0 && state.seenMatchStates.length === 0;
  const seenIdSet = new Set(state.seenIds);
  const seenMatchSet = new Set(state.seenMatchStates);

  const unseenHighSignal = newsProbe.highSignal.filter((it) => !seenIdSet.has(it.id));
  const unseenWhistles = whistleStates.filter((w) => !seenMatchSet.has(w.stateKey));

  const nextSeenIds = appendCapped(
    state.seenIds,
    newsProbe.allItems.map((it) => it.id),
    MAX_SEEN_IDS
  );
  const nextSeenMatchStates = appendCapped(
    state.seenMatchStates,
    whistleStates.map((w) => w.stateKey),
    MAX_SEEN_MATCH_STATES
  );

  let newsDispatch = { dispatched: false, skipped: true, reason: 'no_new_signals' };
  let fastDispatch = { dispatched: false, skipped: true, reason: 'no_new_whistles' };
  let lastNewsDispatchAt = state.lastNewsDispatchAt;
  let lastFastDispatchAt = state.lastFastDispatchAt;
  const reasons = [];

  if (isColdSeed) {
    reasons.push(`seeded_initial_state(news=${nextSeenIds.length},whistles=${nextSeenMatchStates.length})`);
    newsDispatch = { dispatched: false, skipped: true, reason: 'initial_seed' };
    fastDispatch = { dispatched: false, skipped: true, reason: 'initial_seed' };
  } else {
    // 1. Breaking News Dispatch (8-minute cooldown)
    if (unseenHighSignal.length > 0) {
      const prevNewsMs = Date.parse(lastNewsDispatchAt || '');
      const inNewsCooldown = Number.isFinite(prevNewsMs) && nowMs - prevNewsMs < NEWS_COOLDOWN_MS;
      if (inNewsCooldown) {
        newsDispatch = { dispatched: false, skipped: true, reason: 'cooldown_8m' };
        reasons.push(`news_cooldown(${unseenHighSignal.length})`);
      } else {
        newsDispatch = await dispatchGitHubWorkflow({
          workflowFile: 'sync-sports-feed.yml',
          inputs: { max_articles: '8' },
          env,
          fetchImpl,
        });
        if (newsDispatch.dispatched) {
          lastNewsDispatchAt = nowIso;
          reasons.push(`news_dispatch:${unseenHighSignal[0].tag}:${unseenHighSignal[0].title.slice(0, 48)}`);
        } else {
          reasons.push(`news_skip:${newsDispatch.reason || newsDispatch.status}`);
        }
      }
    }

    // 2. Favorite-Club HT / FT Whistle Dispatch (3-minute cooldown)
    if (unseenWhistles.length > 0) {
      const prevFastMs = Date.parse(lastFastDispatchAt || '');
      const inFastCooldown = Number.isFinite(prevFastMs) && nowMs - prevFastMs < FAST_COOLDOWN_MS;
      if (inFastCooldown) {
        fastDispatch = { dispatched: false, skipped: true, reason: 'cooldown_3m' };
        reasons.push(`whistle_cooldown(${unseenWhistles.length})`);
      } else {
        fastDispatch = await dispatchGitHubWorkflow({
          workflowFile: 'sync-sports-fast.yml',
          env,
          fetchImpl,
        });
        if (fastDispatch.dispatched) {
          lastFastDispatchAt = nowIso;
          reasons.push(`whistle_dispatch:${unseenWhistles[0].stateKey}`);
        } else {
          reasons.push(`whistle_skip:${fastDispatch.reason || fastDispatch.status}`);
        }
      }
    }
  }

  const nextState = {
    seenIds: nextSeenIds,
    seenMatchStates: nextSeenMatchStates,
    lastNewsDispatchAt,
    lastFastDispatchAt,
    lastCheckedAt: nowIso,
    lastReason: reasons.length > 0 ? reasons.join(' | ').slice(0, 240) : 'no_new_signals',
  };

  let statePersisted = false;
  if (firestoreConfigured && projectId && accessToken) {
    try {
      await fsPatchDoc(projectId, accessToken, RADAR_STATE_DOC_PATH, nextState, null, fetchImpl);
      statePersisted = true;
    } catch {
      statePersisted = false;
    }
  }

  return {
    ok: true,
    seeded: isColdSeed,
    checkedAt: nowIso,
    statePersisted,
    scannedNews: newsProbe.allItems.length,
    unseenHighSignalCount: unseenHighSignal.length,
    unseenWhistleCount: unseenWhistles.length,
    newsDispatch,
    fastDispatch,
    lastReason: nextState.lastReason,
    sourceStats: newsProbe.sourceStats,
  };
  const RADAR_CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
};

function radarJson(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...RADAR_CORS_HEADERS },
  });
}

function timingSafeMatch(a, b) {
  const s1 = String(a || '');
  const s2 = String(b || '');
  if (!s1 || s1.length !== s2.length) return false;
  let diff = 0;
  for (let i = 0; i < s1.length; i++) diff |= s1.charCodeAt(i) ^ s2.charCodeAt(i);
  return diff === 0;
}
     return {
    ok: true,
    seeded: isColdSeed,
    checkedAt: nowIso,
    statePersisted,
    scannedNews: newsProbe.allItems.length,
    unseenHighSignalCount: unseenHighSignal.length,
    unseenWhistleCount: unseenWhistles.length,
    newsDispatch,
    fastDispatch,
    lastReason: nextState.lastReason,
    sourceStats: newsProbe.sourceStats,
  };
}
