'use strict';

/**
 * Cached LEON Sports Football-Only News & Match Report Pipeline (`syncSportsFeed`).
 *
 * ARCHITECTURE (High-Throughput Summarize -> Translate -> Publish):
 *   1. Structured Match Reports (`sourceType: 'football-data'`):
 *      Fetches recent finished results & upcoming fixtures from `football-data.org` v4
 *      (paced automatically for the 10 req/min free tier), builds clean factual English
 *      match briefs (competition, teams, score, matchday/date, scorers), and translates
 *      them via `full100_sft_v4` into natural Tigrigna cards (1 headline + 2-3 bullets).
 *   2. Football-Only RSS (`sourceType: 'rss'`):
 *      Parses ONLY public RSS metadata (`title`, short `description`/`summary` snippet,
 *      `pubDate`, canonical `link`), condenses into 1 crisp headline + 2-3 short plain
 *      English sentences (`enSummary`), translates via `full100_sft_v4`, runs a
 *      lightweight auto-retry-once guard ONLY on score/digit mismatch or unmentioned
 *      `ኤርትራ` prior, and always publishes the best result (`translationStatus: 'done'`).
 *
 * STRICT COPYRIGHT RULE: Never fetches or scrapes full publisher web pages.
 */

const crypto = require('node:crypto');
const {
  resolveRuntimeConfig,
  buildCompletionsUrl,
  isSleepingHttpStatus,
  hasSufficientGeez,
  checkNumberRetention,
  splitIntoSentences,
  cleanHeadlineForTranslation,
  translateSingleSentence,
  executeBrief3Bullets,
} = require('./gateway-utils');

const MAX_NEW_ARTICLES_PER_RUN = 10;
const MAX_SNIPPET_CHARS = 560;
const RSS_FETCH_TIMEOUT_MS = 12000;
const FOOTBALL_DATA_TIMEOUT_MS = 12000;

const FOOTBALL_DATA_COMPETITIONS = [
  { code: 'PL', name: 'Premier League', url: 'https://www.football-data.org/' },
  { code: 'CL', name: 'UEFA Champions League', url: 'https://www.football-data.org/' },
  { code: 'PD', name: 'La Liga', url: 'https://www.football-data.org/' },
  { code: 'SA', name: 'Serie A', url: 'https://www.football-data.org/' },
  { code: 'BL1', name: 'Bundesliga', url: 'https://www.football-data.org/' },
];

// Football-only RSS feeds (cycling and athletics removed)
const SPORTS_RSS_FEEDS = [
  {
    id: 'bbc_football',
    sourceName: 'BBC Sport Football',
    category: 'football',
    footballOnly: false,
    url: 'https://feeds.bbci.co.uk/sport/football/rss.xml',
  },
  {
    id: 'espn_soccer',
    sourceName: 'ESPN Soccer',
    category: 'football',
    footballOnly: false,
    url: 'https://www.espn.com/espn/rss/soccer/news',
  },
  {
    id: 'france24_football',
    sourceName: 'France 24 Football',
    category: 'football',
    footballOnly: true,
    url: 'https://www.france24.com/en/sport/rss',
  },
];

const FOOTBALL_TOPIC_RE =
  /\b(?:football|soccer|premier league|champions league|europa league|la liga|serie a|bundesliga|ligue 1|fifa|uefa|afcon|caf|world cup|fa cup|carabao cup|efl|striker|midfielder|defender|goalkeeper|penalty|arsenal|bayern|liverpool|chelsea|real madrid|barcelona|manchester|tottenham|juventus|inter|milan|psg|dortmund|napoli|atletico|senegal|morocco|egypt|nigeria|ghana|cameroon|ivory coast|goal|goals|matchday|manager|coach|transfer|derby|cup of nations|pitch|red card|var)\b/i;

const ERITREA_SPOTLIGHT_KEYWORDS = [
  'Eritrea',
  'Eritrean',
  'CAF',
  'AFCON',
  'Africa Cup of Nations',
  'CECAFA',
];

const ERITREA_SPOTLIGHT_RE = new RegExp(
  `\\b(?:${ERITREA_SPOTLIGHT_KEYWORDS.map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})\\b`,
  'i'
);

const ERITREA_SRC_RE = /\beritrea\w*\b/i;
const ERITREA_OUT_RE = /(?:ኤርትራ|\beritrea\w*\b)/i;

const TRACKING_QUERY_PARAMS = new Set([
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_term',
  'utm_content',
  'fbclid',
  'gclid',
  'mc_cid',
  'mc_eid',
  'at_medium',
  'at_campaign',
  'ns_mchannel',
  'ns_source',
  'ns_campaign',
]);

const TITLE_STOPWORDS = new Set([
  'the', 'a', 'an', 'to', 'of', 'in', 'on', 'at', 'for', 'as', 'by', 'with', 'from',
  'and', 'or', 'is', 'are', 'was', 'were', 'be', 'been', 'it', 'its', 'this', 'that',
  'after', 'over', 'says', 'amid', 'into', 'out', 'up', 'new', 'back', 'gives', 'vs',
]);

function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function canonicalizeUrl(rawUrl) {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('football-data://')) return trimmed;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return '';
    parsed.hash = '';
    for (const key of [...parsed.searchParams.keys()]) {
      if (TRACKING_QUERY_PARAMS.has(key.toLowerCase()) || key.toLowerCase().startsWith('utm_')) {
        parsed.searchParams.delete(key);
      }
    }
    parsed.pathname = parsed.pathname.replace(/\/+$/, '') || '/';
    return parsed.toString();
  } catch {
    return '';
  }
}

function buildArticleId(canonicalUrl) {
  return crypto.createHash('sha256').update(String(canonicalUrl || '')).digest('hex');
}

function decodeXmlEntities(raw) {
  let out = String(raw || '');
  out = out.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
  out = out
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ');
  out = out.replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
    const cp = parseInt(hex, 16);
    return Number.isFinite(cp) ? String.fromCodePoint(cp) : '';
  });
  out = out.replace(/&#(\d+);/g, (_, dec) => {
    const cp = parseInt(dec, 10);
    return Number.isFinite(cp) ? String.fromCodePoint(cp) : '';
  });
  return out;
}

function stripHtmlToSnippet(rawHtml, maxChars = MAX_SNIPPET_CHARS) {
  const decoded = decodeXmlEntities(rawHtml);
  const noTags = decoded
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ');
  const collapsed = decodeXmlEntities(noTags)
    .replace(/\s+/g, ' ')
    .replace(/\s+([.,!?;:])/g, '$1')
    .trim();
  if (collapsed.length <= maxChars) return collapsed;
  const cut = collapsed.slice(0, maxChars);
  const lastSpace = cut.lastIndexOf(' ');
  return `${(lastSpace > maxChars * 0.6 ? cut.slice(0, lastSpace) : cut).trim()}…`;
}

function extractTagContent(block, tagNames) {
  for (const tag of tagNames) {
    const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, 'i');
    const m = block.match(re);
    if (m && m[1] && m[1].trim()) {
      return m[1].trim();
    }
  }
  return '';
}

function extractAtomLink(block) {
  const direct = extractTagContent(block, ['link']);
  if (direct && /^https?:\/\//i.test(decodeXmlEntities(direct).trim())) {
    return decodeXmlEntities(direct).trim();
  }
  const attrMatch = block.match(/<link\b[^>]*\bhref=["']([^"']+)["'][^>]*\/?>/i);
  return attrMatch ? decodeXmlEntities(attrMatch[1]).trim() : '';
}

function detectEritreaSpotlight(text) {
  return ERITREA_SPOTLIGHT_RE.test(String(text || ''));
}

function isFootballStory(title, snippet) {
  return FOOTBALL_TOPIC_RE.test(`${title || ''} ${snippet || ''}`);
}

function inferCategory() {
  return 'football';
}

function parsePubDate(rawDate) {
  const cleaned = decodeXmlEntities(rawDate).trim();
  if (!cleaned) return new Date();
  const parsed = new Date(cleaned);
  return Number.isNaN(parsed.getTime()) ? new Date() : parsed;
}

function scrubRssSnippetBylines(rawSnippet) {
  let out = String(rawSnippet || '').trim();
  if (!out) return '';
  out = out.replace(/^By\s+[A-Z][\w'.-]+(?:\s+[A-Z][\w'.-]+){0,3}\s*[-–—:|]\s*/i, '');
  out = out.replace(
    /(?:^|[.!?]\s+)(?:(?:France\s*24|BBC(?:\s+Sport)?|ESPN|Reuters|AFP)(?:'s|’s)?\s+(?:[A-Z][\w'.-]+\s+){1,3}(?:reports|reporting|writes|explains|looks|joins|discusses|breaks\s+down)[\s\S]*|(?:France\s*24|BBC(?:\s+Sport)?|ESPN)(?:'s|’s)?\s+[A-Z][\w'.-]+(?:\s+[A-Z][\w'.-]+){1,2}\s*[.…]*)$/i,
    (match) => (match.startsWith('.') || match.startsWith('!') || match.startsWith('?') ? match[0] : '')
  );
  out = out.replace(/\s+By\s+[A-Z][\w'.-]+(?:\s+[A-Z][\w'.-]+){0,3}\s*\.?\s*$/i, '');
  return out.replace(/\s+/g, ' ').trim();
}

function titleWordSet(title) {
  const words = String(title || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !TITLE_STOPWORDS.has(w));
  return new Set(words);
}

function titleJaccardOverlap(titleA, titleB) {
  const setA = titleWordSet(titleA);
  const setB = titleWordSet(titleB);
  if (setA.size === 0 || setB.size === 0) return 0;
  let inter = 0;
  for (const w of setA) {
    if (setB.has(w)) inter++;
  }
  const union = setA.size + setB.size - inter;
  return union === 0 ? 0 : inter / union;
}

/**
 * Condenses raw English title + snippet into 1 crisp headline + 2-3 short, plain
 * English sentences so `full100_sft_v4` preserves all key names, scores, and actions
 * without dropping clauses on dense multi-clause leads.
 */
function summarizeEnglishForTranslation(rawTitle, rawSnippet) {
  const headline = cleanHeadlineForTranslation(String(rawTitle || '').replace(/\s+/g, ' ').trim())
    .replace(/[.…]+$/, '')
    .trim();
  const cleanSnippet = scrubRssSnippetBylines(String(rawSnippet || '').replace(/\s+/g, ' ').trim());

  const splitLongClause = (sent) => {
    const clean = String(sent || '').trim();
    if (!clean) return [];
    const words = clean.split(/\s+/).filter(Boolean);
    if (words.length <= 28) return [clean];
    // Split on semicolon or colon-space first
    const semiParts = clean.split(/\s*[;:]\s+/).map((p) => p.trim()).filter((p) => p.split(/\s+/).length >= 5);
    if (semiParts.length >= 2) {
      return semiParts.slice(0, 2).map((p) => (/[.!?]$/.test(p) ? p : `${p}.`));
    }
    // Split near middle on ", and " / ", but " / ", while " / " after "
    const midBreak = clean.match(/^(.{45,160}?)(?:,\s+(?:and|but|while|as)\s+|\s+after\s+)(.{35,})$/i);
    if (midBreak) {
      const a = midBreak[1].trim().replace(/[,;]+$/, '');
      const bRaw = midBreak[2].trim();
      const b = bRaw.charAt(0).toUpperCase() + bRaw.slice(1);
      return [
        /[.!?]$/.test(a) ? a : `${a}.`,
        /[.!?]$/.test(b) ? b : `${b}.`,
      ];
    }
    return [clean];
  };

  const baseSents = splitIntoSentences(cleanSnippet || headline);
  const expanded = [];
  for (const s of baseSents) {
    for (const part of splitLongClause(s)) {
      if (part && !expanded.includes(part)) expanded.push(part);
    }
  }

  let bullets = expanded.slice(0, 3);
  if (bullets.length === 0 && headline) {
    bullets = [/[.!?]$/.test(headline) ? headline : `${headline}.`];
  }

  // Ensure headline context isn't lost if snippet is a single short sentence missing key title facts
  if (bullets.length === 1 && headline && titleJaccardOverlap(headline, bullets[0]) < 0.35) {
    const headSent = /[.!?]$/.test(headline) ? headline : `${headline}.`;
    bullets = [headSent, bullets[0]];
  }

  const enSummary = [headline, ...bullets.map((b) => `• ${b}`)].filter(Boolean).join('\n');
  return { headline, bullets, enSummary };
}

const MONTH_NAMES_EN = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

function formatHumanUtcDate(utcIso) {
  const d = new Date(String(utcIso || ''));
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getUTCDate()} ${MONTH_NAMES_EN[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

/**
 * Turns a `football-data.org` v4 match object into a clean, deterministic English
 * match report item ready for `full100_sft_v4` translation.
 */
function buildFootballDataBrief(match, competition) {
  const home = String(match?.homeTeam?.shortName || match?.homeTeam?.name || '').trim();
  const away = String(match?.awayTeam?.shortName || match?.awayTeam?.name || '').trim();
  if (!home || !away) return null;

  const compName = String(competition?.name || match?.competition?.name || 'Football').trim();
  const compCode = String(competition?.code || match?.competition?.code || 'FB').trim();
  const status = String(match?.status || 'SCHEDULED').toUpperCase();
  const matchday = match?.matchday ? Number(match.matchday) : null;
  const utcDate = String(match?.utcDate || '').trim();
  const dateStr = formatHumanUtcDate(utcDate);
  const isoDay = utcDate.slice(0, 10);
  const timeStr = utcDate.slice(11, 16);
  const publishedAt = utcDate ? new Date(utcDate) : new Date();
  const validPubDate = Number.isNaN(publishedAt.getTime()) ? new Date() : publishedAt;

  const ft = match?.score?.fullTime || {};
  const ht = match?.score?.halfTime || {};
  const hasScore = typeof ft.home === 'number' && typeof ft.away === 'number';
  const isFinished = status === 'FINISHED' && hasScore;

  let enTitle;
  const bullets = [];

  if (isFinished) {
    if (ft.home > ft.away) {
      enTitle = `${home} beat ${away} ${ft.home}-${ft.away} in ${compName}`;
      bullets.push(
        `${home} defeated ${away} ${ft.home}-${ft.away} in ${compName}${matchday ? ` Matchday ${matchday}` : ''}${dateStr ? ` on ${dateStr}` : ''}.`
      );
    } else if (ft.away > ft.home) {
      enTitle = `${away} beat ${home} ${ft.away}-${ft.home} away in ${compName}`;
      bullets.push(
        `${away} won ${ft.away}-${ft.home} away against ${home} in ${compName}${matchday ? ` Matchday ${matchday}` : ''}${dateStr ? ` on ${dateStr}` : ''}.`
      );
    } else {
      enTitle = `${home} and ${away} draw ${ft.home}-${ft.away} in ${compName}`;
      bullets.push(
        `${home} and ${away} played to a ${ft.home}-${ft.away} draw in ${compName}${matchday ? ` Matchday ${matchday}` : ''}${dateStr ? ` on ${dateStr}` : ''}.`
      );
    }

    if (typeof ht.home === 'number' && typeof ht.away === 'number') {
      bullets.push(`The halftime score was ${home} ${ht.home}-${ht.away} ${away}.`);
    }

    if (Array.isArray(match?.goals) && match.goals.length > 0) {
      const scorerList = match.goals
        .slice(0, 4)
        .map((g) => {
          const name = g?.scorer?.name || '';
          const min = g?.minute ? `${g.minute}'` : '';
          return name ? (min ? `${name} (${min})` : name) : '';
        })
        .filter(Boolean);
      if (scorerList.length > 0) {
        bullets.push(`Goalscorers included ${scorerList.join(', ')}.`);
      }
    } else if (match?.stage && match.stage !== 'REGULAR_SEASON') {
      const stageLabel = String(match.stage).replace(/_/g, ' ').toLowerCase();
      bullets.push(`The match was played in the ${stageLabel} stage of ${compName}.`);
    } else {
      bullets.push(
        ft.home === ft.away
          ? `Both clubs earned one point in the ${compName} standings.`
          : `${ft.home > ft.away ? home : away} claimed all three points in the ${compName} standings.`
      );
    }
  } else {
    enTitle = `${home} host ${away} in ${compName}${matchday ? ` Matchday ${matchday}` : ''}`;
    bullets.push(
      `${home} will face ${away} in ${compName}${matchday ? ` Matchday ${matchday}` : ''}${dateStr ? ` on ${dateStr}` : ''}${timeStr ? ` at ${timeStr} UTC` : ''}.`
    );
    bullets.push(`${home} have home advantage against ${away} in this ${compName} fixture.`);
  }

  const canonicalIdUrl = `football-data://${compCode}/${match.id || `${isoDay}-${home}-${away}`}`;
  const enSnippet = bullets.join(' ');
  const enSummary = [enTitle, ...bullets.map((b) => `• ${b}`)].join('\n');

  return {
    articleId: buildArticleId(canonicalIdUrl),
    category: 'football',
    sourceType: 'football-data',
    isEritreaSpotlight: detectEritreaSpotlight(`${enTitle} ${enSnippet}`),
    sourceName: `${compName} (football-data.org)`,
    sourceUrl: competition?.url || 'https://www.football-data.org/',
    publishedAt: validPubDate,
    enTitle,
    enSnippet,
    enSummary,
    summaryHeadline: enTitle,
    summaryBullets: bullets.slice(0, 3),
    matchMeta: {
      competitionCode: compCode,
      competitionName: compName,
      homeTeam: home,
      awayTeam: away,
      homeScore: hasScore ? ft.home : null,
      awayScore: hasScore ? ft.away : null,
      matchday,
      status,
      utcDate,
    },
  };
}

/**
 * Fetches recent finished results and key upcoming fixtures from `football-data.org` v4,
 * automatically pacing requests using `X-Requests-Available-Minute` / `X-RequestCounter-Reset`
 * headers to respect the 10 req/min free tier.
 */
async function fetchFootballDataItems({
  apiKey,
  competitions = FOOTBALL_DATA_COMPETITIONS,
  maxPerCompetition = 2,
  fetchImpl = fetch,
  sleepImpl = defaultSleep,
  timeoutMs = FOOTBALL_DATA_TIMEOUT_MS,
  logger = console,
} = {}) {
  const token = String(apiKey || '').trim();
  if (!token) return { items: [], errors: [], requestsMade: 0 };

  const items = [];
  const errors = [];
  let requestsMade = 0;

  const pacedFetchJson = async (url, label) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      requestsMade++;
      let res = await fetchImpl(url, {
        method: 'GET',
        headers: {
          'X-Auth-Token': token,
          Accept: 'application/json',
        },
        signal: controller.signal,
      });

      const availHeader = res.headers && typeof res.headers.get === 'function'
        ? res.headers.get('x-requests-available-minute')
        : null;
      const resetHeader = res.headers && typeof res.headers.get === 'function'
        ? res.headers.get('x-requestcounter-reset')
        : null;

      if (res.status === 429) {
        const waitSec = Math.min(65, Math.max(5, Number(resetHeader) || 15));
        if (logger?.warn) {
          logger.warn('football-data.org rate limit hit; waiting before retry', { label, waitSec });
        }
        await sleepImpl(waitSec * 1000);
        requestsMade++;
        res = await fetchImpl(url, {
          method: 'GET',
          headers: { 'X-Auth-Token': token, Accept: 'application/json' },
        });
      } else if (availHeader !== null && Number(availHeader) <= 1) {
        const waitSec = Math.min(62, Math.max(2, (Number(resetHeader) || 6) + 1));
        await sleepImpl(waitSec * 1000);
      }

      if (!res.ok) {
        throw new Error(`football-data HTTP ${res.status} (${label})`);
      }
      return await res.json();
    } finally {
      clearTimeout(timer);
    }
  };

  for (const comp of competitions) {
    try {
      const finJson = await pacedFetchJson(
        `https://api.football-data.org/v4/competitions/${encodeURIComponent(comp.code)}/matches?status=FINISHED`,
        `${comp.code}:FINISHED`
      );
      const finishedMatches = Array.isArray(finJson?.matches) ? finJson.matches : [];
      const latestFinished = finishedMatches.slice(-maxPerCompetition).reverse();
      for (const m of latestFinished) {
        const brief = buildFootballDataBrief(m, comp);
        if (brief) items.push(brief);
      }
    } catch (err) {
      errors.push({ feed: `football-data:${comp.code}:finished`, error: err?.message || String(err) });
      if (logger?.warn) {
        logger.warn('football-data finished fetch warning', { comp: comp.code, error: err?.message || String(err) });
      }
    }

    try {
      const schJson = await pacedFetchJson(
        `https://api.football-data.org/v4/competitions/${encodeURIComponent(comp.code)}/matches?status=SCHEDULED`,
        `${comp.code}:SCHEDULED`
      );
      const scheduledMatches = Array.isArray(schJson?.matches) ? schJson.matches : [];
      const nextUpcoming = scheduledMatches.slice(0, 1);
      for (const m of nextUpcoming) {
        const brief = buildFootballDataBrief(m, comp);
        if (brief) items.push(brief);
      }
    } catch (err) {
      errors.push({ feed: `football-data:${comp.code}:scheduled`, error: err?.message || String(err) });
      if (logger?.warn) {
        logger.warn('football-data scheduled fetch warning', { comp: comp.code, error: err?.message || String(err) });
      }
    }
  }

  return { items, errors, requestsMade };
}

function parseRssXml(xmlString, feedMeta) {
  const xml = String(xmlString || '');
  if (!xml.trim()) return [];

  const blocks = [];
  const itemRe = /<(?:item|entry)\b[^>]*>([\s\S]*?)<\/(?:item|entry)>/gi;
  let m;
  while ((m = itemRe.exec(xml)) !== null) {
    blocks.push(m[1]);
  }

  const seenIds = new Set();
  const items = [];

  for (const block of blocks) {
    const rawTitle = extractTagContent(block, ['title']);
    const rawDesc = extractTagContent(block, ['description', 'summary']);
    const rawDate = extractTagContent(block, ['pubDate', 'published', 'updated', 'dc:date']);
    const rawLink = extractAtomLink(block) || extractTagContent(block, ['guid']);

    const enTitle = stripHtmlToSnippet(rawTitle, 220);
    const enSnippet = scrubRssSnippetBylines(stripHtmlToSnippet(rawDesc, MAX_SNIPPET_CHARS));
    const sourceUrl = canonicalizeUrl(rawLink);

    if (!enTitle || !sourceUrl) continue;
    if (feedMeta.footballOnly && !isFootballStory(enTitle, enSnippet)) continue;

    const articleId = buildArticleId(sourceUrl);
    if (seenIds.has(articleId)) continue;
    seenIds.add(articleId);

    const publishedAt = parsePubDate(rawDate);
    const summarized = summarizeEnglishForTranslation(enTitle, enSnippet);

    items.push({
      articleId,
      category: 'football',
      sourceType: 'rss',
      isEritreaSpotlight: detectEritreaSpotlight(`${enTitle} ${enSnippet}`),
      sourceName: feedMeta.sourceName,
      sourceUrl,
      publishedAt,
      enTitle,
      enSnippet,
      enSummary: summarized.enSummary,
      summaryHeadline: summarized.headline,
      summaryBullets: summarized.bullets,
    });
  }

  return items;
}

async function fetchRssFeedItems(feedMeta, { fetchImpl = fetch, timeoutMs = RSS_FETCH_TIMEOUT_MS } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(feedMeta.url, {
      method: 'GET',
      headers: {
        'User-Agent': 'LEON-Sports-Football-RSS/2.0 (+https://tigrigna-heritage-hub.web.app/sports)',
        Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml',
      },
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`RSS HTTP ${res.status} for ${feedMeta.sourceName}`);
    }
    const xml = await res.text();
    return parseRssXml(xml, feedMeta);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Interleaves structured `football-data` match reports and football `rss` news stories
 * (deduplicating near-identical titles >= 50% Jaccard overlap) while sorting newest first.
 */
function selectRoundRobinCandidates(items, { jaccardThreshold = 0.5 } = {}) {
  const matchItems = [];
  const rssItems = [];

  for (const item of items) {
    if (item.sourceType === 'football-data') matchItems.push(item);
    else rssItems.push(item);
  }

  const sortNewest = (arr) =>
    arr.sort((a, b) => {
      if (Boolean(a.isEritreaSpotlight) !== Boolean(b.isEritreaSpotlight)) {
        return a.isEritreaSpotlight ? -1 : 1;
      }
      return b.publishedAt.getTime() - a.publishedAt.getTime();
    });

  sortNewest(matchItems);
  sortNewest(rssItems);

  const selected = [];
  const isDuplicateTitle = (cand) =>
    selected.some((kept) => titleJaccardOverlap(kept.enTitle, cand.enTitle) >= jaccardThreshold);

  let mi = 0;
  let ri = 0;
  const takeMatch = () => {
    while (mi < matchItems.length) {
      const c = matchItems[mi++];
      if (!isDuplicateTitle(c)) {
        selected.push(c);
        return true;
      }
    }
    return false;
  };
  const takeRss = () => {
    while (ri < rssItems.length) {
      const c = rssItems[ri++];
      if (!isDuplicateTitle(c)) {
        selected.push(c);
        return true;
      }
    }
    return false;
  };

  let progressed = true;
  while (progressed) {
    progressed = false;
    if (takeMatch()) progressed = true;
    if (takeRss()) progressed = true;
  }

  return selected;
}

/**
 * Lightweight non-blocking guard: checks ONLY for score/digit mismatches or an
 * unmentioned `ኤርትራ` prior injection so we can run 1 quick retry and still publish.
 */
function checkLightweightGuard(sourceEn, tiText) {
  const numCheck = checkNumberRetention(sourceEn, tiText);
  const unmentionedEritrea = !ERITREA_SRC_RE.test(String(sourceEn || '')) && ERITREA_OUT_RE.test(String(tiText || ''));
  const scoreMismatch = numCheck.missingNumbers.length > 0 || numCheck.inventedNumbers.length > 0;
  return {
    needsRetry: scoreMismatch || unmentionedEritrea,
    scoreMismatch,
    unmentionedEritrea,
    missingNumbers: numCheck.missingNumbers,
    inventedNumbers: numCheck.inventedNumbers,
    issueCount: numCheck.missingNumbers.length + numCheck.inventedNumbers.length + (unmentionedEritrea ? 2 : 0),
  };
}

/**
 * Summarize -> Translate (`full100_sft_v4`) -> Lightweight Auto-Retry-Once -> Always Publish.
 * Never drops or blocks articles with `rejected_unfaithful`.
 */
async function translateArticleMetadata(item, { completionsUrl, apiKey, modelTag, timeoutMs, callUpstream }) {
  const summarized =
    item.summaryHeadline && Array.isArray(item.summaryBullets) && item.summaryBullets.length > 0
      ? {
          headline: item.summaryHeadline,
          bullets: item.summaryBullets,
          enSummary: item.enSummary || [item.summaryHeadline, ...item.summaryBullets.map((b) => `• ${b}`)].join('\n'),
        }
      : summarizeEnglishForTranslation(item.enTitle, item.enSnippet || item.enTitle);

  const briefRes = await executeBrief3Bullets({
    title: summarized.headline,
    text: summarized.bullets.join(' '),
    modelTag,
    completionsUrl,
    apiKey,
    timeoutMs,
    ...(callUpstream ? { callUpstream } : {}),
  });

  const servedModel = briefRes.model || modelTag;
  const srcHeadline = briefRes.brief.sourceHeadline || summarized.headline;
  const srcBullets = Array.isArray(briefRes.brief.sourceBullets) && briefRes.brief.sourceBullets.length > 0
    ? briefRes.brief.sourceBullets
    : summarized.bullets;

  const draftHeadline = briefRes.brief.headline || '';
  const draftBullets = Array.isArray(briefRes.brief.bullets) ? [...briefRes.brief.bullets] : [];
  const tiDraft = [draftHeadline ? `ኣርእስቲ፡ ${draftHeadline}` : '', ...draftBullets.map((b) => `• ${b}`)]
    .filter(Boolean)
    .join('\n');

  let retryTriggered = false;
  const finalBullets = [];
  const missingSet = new Set();

  // Lightweight auto-retry-once per bullet ONLY if score/digits mismatch or unmentioned `ኤርትራ` appears
  for (let i = 0; i < draftBullets.length; i++) {
    const firstTi = draftBullets[i];
    const srcSent = srcBullets[i] || summarized.bullets[i] || summarized.headline;
    const firstGuard = checkLightweightGuard(srcSent, firstTi);

    let chosen = firstTi;
    let chosenGuard = firstGuard;

    if (firstGuard.needsRetry) {
      retryTriggered = true;
      const reminder = [
        'Translate this football sentence accurately into standard Eritrean Tigrigna.',
        'Copy every team name, score, and number strictly without changing digits.',
        'Do NOT mention Eritrea unless it appears in the English text.',
        '',
        srcSent,
      ].join('\n');
      const retryRes = await translateSingleSentence({
        sentence: reminder,
        modelTag,
        completionsUrl,
        apiKey,
        timeoutMs,
        ...(callUpstream ? { callUpstream } : {}),
      });
      const retryTi = String(retryRes.reply || '').trim();
      if (retryTi && hasSufficientGeez(retryTi)) {
        const retryGuard = checkLightweightGuard(srcSent, retryTi);
        if (retryGuard.issueCount < firstGuard.issueCount) {
          chosen = retryTi;
          chosenGuard = retryGuard;
        }
      }
    }

    finalBullets.push(chosen);
    for (const n of chosenGuard.missingNumbers) missingSet.add(n);
  }

  // Same lightweight auto-retry-once check for headline
  let finalHeadline = draftHeadline;
  if (finalHeadline) {
    const headGuard = checkLightweightGuard(srcHeadline, finalHeadline);
    if (headGuard.needsRetry) {
      retryTriggered = true;
      const headPrompt = [
        'Translate this football headline accurately into standard Eritrean Tigrigna.',
        'Preserve every club name, score, and number exactly. Do NOT mention Eritrea unless stated.',
        '',
        srcHeadline,
      ].join('\n');
      const retryHeadRes = await translateSingleSentence({
        sentence: headPrompt,
        modelTag,
        completionsUrl,
        apiKey,
        timeoutMs,
        ...(callUpstream ? { callUpstream } : {}),
      });
      const retryHead = String(retryHeadRes.reply || '').replace(/።+$/, '').trim();
      if (retryHead && hasSufficientGeez(retryHead)) {
        const retryHeadGuard = checkLightweightGuard(srcHeadline, retryHead);
        if (retryHeadGuard.issueCount < headGuard.issueCount) {
          finalHeadline = retryHead;
        }
      }
    }
  }

  if (!finalHeadline && finalBullets.length > 0) {
    const fbHead = finalBullets[0].replace(/።$/, '').trim();
    finalHeadline = fbHead.length > 110 ? `${fbHead.slice(0, 107).trim()}…` : fbHead;
  }

  return {
    verified: true,
    retryTriggered,
    enSummary: summarized.enSummary,
    tiDraft,
    tiTitle: finalHeadline,
    tiBrief: finalBullets,
    tiTranslation: finalBullets.join(' ').trim(),
    briefMode: briefRes.brief.mode,
    missingNumbers: [...missingSet],
    modelTag: servedModel,
  };
}

function isGpuUnavailableError(err) {
  if (!err) return false;
  if (err.name === 'AbortError') return true;
  if (typeof err.httpStatus === 'number' && isSleepingHttpStatus(err.httpStatus)) return true;
  if (typeof err.httpStatus !== 'number') return true;
  return false;
}

/**
 * Main Football-only sync orchestrator:
 * - Pulls structured `football-data.org` match briefs (when `FOOTBALL_DATA_API_KEY` is set)
 *   AND Football-only RSS feeds.
 * - Interleaves and deduplicates candidates, summarizes -> translates via `full100_sft_v4`,
 *   auto-retries once on score/Eritrea-prior mismatch, and publishes directly (`done`).
 */
async function runSportsFeedSync({
  db,
  TimestampClass,
  env = process.env,
  feeds = SPORTS_RSS_FEEDS,
  competitions = FOOTBALL_DATA_COMPETITIONS,
  maxArticles = MAX_NEW_ARTICLES_PER_RUN,
  fetchImpl = fetch,
  sleepImpl = defaultSleep,
  callUpstream,
  logger = console,
}) {
  const { endpointBase, apiKey, modelTag, timeoutMs } = resolveRuntimeConfig(env);
  const completionsUrl = endpointBase ? buildCompletionsUrl(endpointBase) : '';
  const limit = Math.max(1, Math.min(25, Number(maxArticles) || MAX_NEW_ARTICLES_PER_RUN));

  const allFetched = [];
  const feedErrors = [];

  // 1. Structured football-data.org v4 match reports (if API key configured)
  const fdApiKey = String(env.FOOTBALL_DATA_API_KEY || '').trim();
  let footballDataFetched = 0;
  if (fdApiKey) {
    const fdRes = await fetchFootballDataItems({
      apiKey: fdApiKey,
      competitions,
      fetchImpl,
      sleepImpl,
      logger,
    });
    footballDataFetched = fdRes.items.length;
    allFetched.push(...fdRes.items);
    feedErrors.push(...fdRes.errors);
  }

  // 2. Football-only RSS feeds
  let rssFetched = 0;
  await Promise.all(
    feeds.map(async (feedMeta) => {
      try {
        const items = await fetchRssFeedItems(feedMeta, { fetchImpl });
        rssFetched += items.length;
        allFetched.push(...items);
      } catch (err) {
        feedErrors.push({ feed: feedMeta.id, error: err?.message || String(err) });
        if (logger?.warn) {
          logger.warn('RSS feed fetch warning', { feed: feedMeta.id, error: err?.message || String(err) });
        }
      }
    })
  );

  // Deduplicate by deterministic sha256(canonicalUrl)
  const byId = new Map();
  for (const item of allFetched) {
    const prev = byId.get(item.articleId);
    if (!prev || (item.sourceType === 'football-data' && prev.sourceType !== 'football-data')) {
      byId.set(item.articleId, item);
    }
  }

  const candidates = selectRoundRobinCandidates([...byId.values()]);
  const colRef = db.collection('apps').doc('sports').collection('articles');
  const toProcess = [];

  for (const item of candidates) {
    if (toProcess.length >= limit) break;
    const docRef = colRef.doc(item.articleId);
    const snap = await docRef.get();
    if (!snap.exists) {
      toProcess.push({ item, docRef, isNew: true });
    } else {
      const existing = snap.data() || {};
      if (existing.translationStatus === 'pending' && completionsUrl) {
        toProcess.push({ item, docRef, isNew: false });
      }
    }
  }

  let created = 0;
  let translated = 0;
  let retried = 0;
  let pending = 0;
  let gpuOffline = !completionsUrl;

  for (const entry of toProcess) {
    const { item, docRef, isNew } = entry;
    const publishedTs = TimestampClass ? TimestampClass.fromDate(item.publishedAt) : item.publishedAt.toISOString();
    const nowTs = TimestampClass ? TimestampClass.now() : new Date().toISOString();

    const baseDoc = {
      articleId: item.articleId,
      category: 'football',
      sourceType: item.sourceType || 'rss',
      isEritreaSpotlight: Boolean(item.isEritreaSpotlight),
      sourceName: item.sourceName,
      sourceUrl: item.sourceUrl,
      publishedAt: publishedTs,
      enTitle: item.enTitle,
      enSnippet: item.enSnippet,
      enSummary: item.enSummary || '',
      ...(item.matchMeta ? { matchMeta: item.matchMeta } : {}),
      modelTag,
    };

    if (!gpuOffline && completionsUrl) {
      try {
        const tr = await translateArticleMetadata(item, {
          completionsUrl,
          apiKey,
          modelTag,
          timeoutMs,
          callUpstream,
        });

        await docRef.set(
          {
            ...baseDoc,
            enSummary: tr.enSummary,
            tiDraft: tr.tiDraft,
            tiTitle: tr.tiTitle,
            tiBrief: tr.tiBrief,
            tiTranslation: tr.tiTranslation,
            briefMode: tr.briefMode,
            retryTriggered: tr.retryTriggered,
            missingNumbers: tr.missingNumbers,
            translationStatus: 'done',
            modelTag: tr.modelTag,
            translatedAt: nowTs,
            ...(isNew ? { createdAt: nowTs } : {}),
          },
          { merge: true }
        );
        if (isNew) created++;
        translated++;
        if (tr.retryTriggered) retried++;
        continue;
      } catch (err) {
        if (isGpuUnavailableError(err)) {
          gpuOffline = true;
          if (logger?.warn) {
            logger.warn('GPU offline during syncSportsFeed; saving remaining articles as pending', {
              articleId: item.articleId,
              error: err?.message || String(err),
            });
          }
        } else if (logger?.error) {
          logger.error('Translation error for football article', {
            articleId: item.articleId,
            error: err?.message || String(err),
          });
        }
      }
    }

    if (isNew) {
      await docRef.set(
        {
          ...baseDoc,
          tiDraft: '',
          tiTitle: '',
          tiBrief: [],
          tiTranslation: '',
          retryTriggered: false,
          missingNumbers: [],
          translationStatus: 'pending',
          translatedAt: null,
          createdAt: nowTs,
        },
        { merge: true }
      );
      created++;
      pending++;
    }
  }

  return {
    ok: true,
    fetched: allFetched.length,
    footballDataFetched,
    rssFetched,
    uniqueCandidates: candidates.length,
    processed: toProcess.length,
    created,
    translated,
    retried,
    pending,
    gpuOffline,
    feedErrors,
  };
}

function serializeArticleDoc(id, data) {
  const toIso = (val) => {
    if (!val) return null;
    if (typeof val.toDate === 'function') return val.toDate().toISOString();
    if (val instanceof Date) return val.toISOString();
    return String(val);
  };
  return {
    articleId: data.articleId || id,
    category: data.category || 'football',
    sourceType: data.sourceType || 'rss',
    isEritreaSpotlight: Boolean(data.isEritreaSpotlight),
    sourceName: data.sourceName || 'LEON Sports',
    sourceUrl: data.sourceUrl || '',
    publishedAt: toIso(data.publishedAt),
    enTitle: data.enTitle || '',
    enSnippet: data.enSnippet || '',
    enSummary: data.enSummary || '',
    tiDraft: data.tiDraft || '',
    tiTitle: data.tiTitle || '',
    tiBrief: Array.isArray(data.tiBrief) ? data.tiBrief : [],
    tiTranslation: data.tiTranslation || '',
    retryTriggered: Boolean(data.retryTriggered),
    translationStatus: data.translationStatus || 'pending',
    missingNumbers: Array.isArray(data.missingNumbers) ? data.missingNumbers : [],
    modelTag: data.modelTag || '',
    translatedAt: toIso(data.translatedAt),
  };
}

module.exports = {
  MAX_NEW_ARTICLES_PER_RUN,
  FOOTBALL_DATA_COMPETITIONS,
  SPORTS_RSS_FEEDS,
  ERITREA_SPOTLIGHT_KEYWORDS,
  canonicalizeUrl,
  buildArticleId,
  decodeXmlEntities,
  stripHtmlToSnippet,
  scrubRssSnippetBylines,
  titleWordSet,
  titleJaccardOverlap,
  summarizeEnglishForTranslation,
  buildFootballDataBrief,
  fetchFootballDataItems,
  checkLightweightGuard,
  selectRoundRobinCandidates,
  detectEritreaSpotlight,
  isFootballStory,
  inferCategory,
  parseRssXml,
  fetchRssFeedItems,
  translateArticleMetadata,
  runSportsFeedSync,
  serializeArticleDoc,
};
