'use strict';

/**
 * LEON // FOOTBALL WIRE — Football-Only Minimal-Bandwidth Sync Pipeline (`syncSportsFeed`)
 *
 * ARCHITECTURE:
 *   1. Feedly OPML Loader (`config/feeds.opml`):
 *      Reads `<outline xmlUrl="...">` entries automatically when present (skipping NFL/YouTube
 *      entries cleanly) and falls back to default verified football feeds if absent.
 *   2. Structured Match Wire (`type: 'MATCH'`):
 *      Pulls finished results & key fixtures from `football-data.org` v4 (`FOOTBALL_DATA_API_KEY`
 *      via `X-Auth-Token`, paced automatically for 10 req/min), builds crisp 1-headline + 2-line
 *      factual English match briefs, and translates via `full100_sft_v4`.
 *   3. Football RSS Wire (`type: 'NEWS'`):
 *      Condenses RSS title + snippet into 1 crisp headline + 2 short plain English sentences,
 *      translates via `full100_sft_v4`, runs at most 1 non-blocking retry ONLY if scores/digits
 *      mismatch, and ALWAYS publishes (`translationStatus: 'done'`).
 *   4. Ultra-Compact Firestore Docs:
 *      Minimal byte footprint (`publishedAt`, `type`, `tag`, `src`, `tiTitle`, `tiSummary`,
 *      `enTitle`, `enSummary`, `url`, `translationStatus`, `modelTag`).
 *
 * STRICT COPYRIGHT RULE: Parses RSS metadata & structured API stats ONLY (never scrapes pages).
 */

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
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

const MAX_NEW_ARTICLES_PER_RUN = 12;
const MAX_SNIPPET_CHARS = 520;
const RSS_FETCH_TIMEOUT_MS = 10000;
const FOOTBALL_DATA_TIMEOUT_MS = 12000;
const DEFAULT_OPML_PATH = path.resolve(__dirname, '..', 'config', 'feeds.opml');

const FOOTBALL_DATA_COMPETITIONS = [
  { code: 'PL', tag: 'PL', name: 'Premier League', url: 'https://www.football-data.org/' },
  { code: 'CL', tag: 'UCL', name: 'Champions League', url: 'https://www.football-data.org/' },
  { code: 'PD', tag: 'LIGA', name: 'La Liga', url: 'https://www.football-data.org/' },
  { code: 'SA', tag: 'SERA', name: 'Serie A', url: 'https://www.football-data.org/' },
  { code: 'BL1', tag: 'BUND', name: 'Bundesliga', url: 'https://www.football-data.org/' },
];

const DEFAULT_FOOTBALL_FEEDS = [
  {
    id: 'bbc',
    tag: 'BBC',
    sourceName: 'BBC Sport Football',
    footballOnly: false,
    url: 'https://feeds.bbci.co.uk/sport/football/rss.xml',
  },
  {
    id: 'gdn',
    tag: 'GDN',
    sourceName: 'The Guardian Football',
    footballOnly: false,
    url: 'https://www.theguardian.com/football/rss',
  },
  {
    id: 'sky',
    tag: 'SKY',
    sourceName: 'Sky Sports Football',
    footballOnly: false,
    url: 'https://www.skysports.com/rss/0,20514,11095,00.xml',
  },
  {
    id: 'uefa',
    tag: 'UEFA',
    sourceName: 'UEFA Champions League',
    footballOnly: false,
    url: 'https://www.uefa.com/rss/uefachampionsleague/rss.xml',
  },
  {
    id: 'espn',
    tag: 'ESPN',
    sourceName: 'ESPN Soccer',
    footballOnly: false,
    url: 'https://www.espn.com/espn/rss/soccer/news',
  },
  {
    id: 'f24',
    tag: 'F24',
    sourceName: 'France 24 Football',
    footballOnly: true,
    url: 'https://www.france24.com/en/sport/rss',
  },
];

// Exclude American Football (NFL), video channels, and podcasts when importing arbitrary OPML files
const NON_SOCCER_OPML_RE =
  /\b(?:nfl|profootballrumors|profootballtalk|profootballfocus|pff\.com|footballperspective|youtube\.com\/feeds|podcast|arsecast)\b/i;

const FOOTBALL_TOPIC_RE =
  /\b(?:football|soccer|premier league|champions league|europa league|la liga|serie a|bundesliga|ligue 1|fifa|uefa|afcon|caf|world cup|fa cup|carabao cup|efl|striker|midfielder|defender|goalkeeper|penalty|arsenal|bayern|liverpool|chelsea|real madrid|barcelona|manchester|tottenham|juventus|inter|milan|psg|dortmund|napoli|atletico|senegal|morocco|egypt|nigeria|ghana|cameroon|goal|goals|matchday|manager|coach|transfer|derby|cup of nations|pitch|red card|var)\b/i;

const MONTH_NAMES_EN = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

const TRACKING_QUERY_PARAMS = new Set([
  'utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content',
  'fbclid', 'gclid', 'mc_cid', 'mc_eid', 'at_medium', 'at_campaign', 'ns_mchannel', 'ns_source', 'ns_campaign',
]);

const TITLE_STOPWORDS = new Set([
  'the', 'a', 'an', 'to', 'of', 'in', 'on', 'at', 'for', 'as', 'by', 'with', 'from',
  'and', 'or', 'is', 'are', 'was', 'were', 'be', 'been', 'it', 'its', 'this', 'that',
  'after', 'over', 'says', 'amid', 'into', 'out', 'up', 'new', 'back', 'gives', 'vs',
]);

function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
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

function deriveShortTag(title, url) {
  const t = String(title || '').trim();
  if (/^[A-Z0-9]{2,5}$/.test(t)) return t;
  const hay = `${t} ${url || ''}`.toLowerCase();
  if (hay.includes('bbci.co.uk') || hay.includes('bbc')) return 'BBC';
  if (hay.includes('theguardian')) return 'GDN';
  if (hay.includes('skysports')) return 'SKY';
  if (hay.includes('uefa.com')) return 'UEFA';
  if (hay.includes('espn')) return 'ESPN';
  if (hay.includes('france24')) return 'F24';
  if (hay.includes('football-italia')) return 'ITA';
  if (hay.includes('transfermarkt')) return 'TMKT';
  if (hay.includes('football365')) return 'F365';
  if (hay.includes('standard.co.uk')) return 'STD';
  if (hay.includes('mirror.co.uk')) return 'MIR';
  if (hay.includes('worldsoccer')) return 'WSOC';
  const letters = t.replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 4);
  return letters || 'NEWS';
}

/**
 * Parses a Feedly / standard OPML XML file into clean football feed descriptors.
 * Filters out non-soccer (NFL, YouTube, podcast) entries automatically.
 */
function parseOpmlXml(xmlString) {
  const xml = String(xmlString || '');
  if (!xml.trim()) return [];
  const feeds = [];
  const seenUrls = new Set();
  const re = /<outline\b([^>]+?)\/?>/gi;
  let m;
  while ((m = re.exec(xml)) !== null) {
    const attrs = m[1];
    const urlMatch = attrs.match(/\bxmlUrl=["']([^"']+)["']/i);
    if (!urlMatch) continue;
    const url = decodeXmlEntities(urlMatch[1]).trim();
    if (!/^https?:\/\//i.test(url)) continue;

    const titleMatch = attrs.match(/\btitle=["']([^"']+)["']/i);
    const textMatch = attrs.match(/\btext=["']([^"']+)["']/i);
    const titleAttr = decodeXmlEntities(titleMatch ? titleMatch[1] : '').trim();
    const textAttr = decodeXmlEntities(textMatch ? textMatch[1] : '').trim();
    const sourceName = (textAttr || titleAttr || url).slice(0, 60);

    if (NON_SOCCER_OPML_RE.test(`${sourceName} ${titleAttr} ${url}`)) continue;
    const normKey = url.toLowerCase().replace(/^http:\/\//, 'https://').replace(/\/+$/, '');
    if (seenUrls.has(normKey)) continue;
    seenUrls.add(normKey);

    const tag = deriveShortTag(titleAttr || textAttr, url);
    const id = `${tag.toLowerCase()}_${feeds.length + 1}`;
    const footballOnly = /france24\.com\/en\/sport/i.test(url);

    feeds.push({
      id,
      tag,
      sourceName,
      footballOnly,
      url,
    });
  }
  return feeds;
}

/**
 * Loads feeds from `config/feeds.opml` when present; otherwise returns `DEFAULT_FOOTBALL_FEEDS`.
 */
function loadConfiguredFeeds(opmlPath = DEFAULT_OPML_PATH) {
  try {
    if (opmlPath && fs.existsSync(opmlPath)) {
      const xml = fs.readFileSync(opmlPath, 'utf8');
      const parsed = parseOpmlXml(xml);
      if (parsed.length > 0) return parsed;
    }
  } catch {
    // Fall back to default curated football feeds
  }
  return [...DEFAULT_FOOTBALL_FEEDS];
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
    if (m && m[1] && m[1].trim()) return m[1].trim();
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

function isFootballStory(title, snippet) {
  return FOOTBALL_TOPIC_RE.test(`${title || ''} ${snippet || ''}`);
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
 * Condenses raw RSS title + snippet into 1 crisp headline + up to 2 short plain
 * English sentences for clean, low-bandwidth translation.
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
    if (words.length <= 26) return [clean];
    const semiParts = clean.split(/\s*[;:]\s+/).map((p) => p.trim()).filter((p) => p.split(/\s+/).length >= 5);
    if (semiParts.length >= 2) {
      return semiParts.slice(0, 2).map((p) => (/[.!?]$/.test(p) ? p : `${p}.`));
    }
    const midBreak = clean.match(/^(.{45,150}?)(?:,\s+(?:and|but|while|as)\s+|\s+after\s+)(.{30,})$/i);
    if (midBreak) {
      const a = midBreak[1].trim().replace(/[,;]+$/, '');
      const bRaw = midBreak[2].trim();
      const b = bRaw.charAt(0).toUpperCase() + bRaw.slice(1);
      return [/[.!?]$/.test(a) ? a : `${a}.`, /[.!?]$/.test(b) ? b : `${b}.`];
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

  let lines = expanded.slice(0, 2);
  if (lines.length === 0 && headline) {
    lines = [/[.!?]$/.test(headline) ? headline : `${headline}.`];
  }

  const enSummary = lines.join('\n');
  return { headline, lines, enSummary };
}

function formatHumanUtcDate(utcIso) {
  const d = new Date(String(utcIso || ''));
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getUTCDate()} ${MONTH_NAMES_EN[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

/**
 * Turns a `football-data.org` v4 match into a concise factual English brief
 * (1 headline + 2 short lines) with `type: 'MATCH'`.
 */
function buildFootballDataBrief(match, competition) {
  const home = String(match?.homeTeam?.shortName || match?.homeTeam?.name || '').trim();
  const away = String(match?.awayTeam?.shortName || match?.awayTeam?.name || '').trim();
  if (!home || !away) return null;

  const compName = String(competition?.name || match?.competition?.name || 'Football').trim();
  const compCode = String(competition?.code || match?.competition?.code || 'FB').trim();
  const tag = String(competition?.tag || compCode).toUpperCase();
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
  const lines = [];

  if (isFinished) {
    if (ft.home > ft.away) {
      enTitle = `${home} beat ${away} ${ft.home}-${ft.away} in ${compName}`;
      lines.push(
        `${home} defeated ${away} ${ft.home}-${ft.away} in ${compName}${matchday ? ` Matchday ${matchday}` : ''}${dateStr ? ` on ${dateStr}` : ''}.`
      );
    } else if (ft.away > ft.home) {
      enTitle = `${away} beat ${home} ${ft.away}-${ft.home} away in ${compName}`;
      lines.push(
        `${away} won ${ft.away}-${ft.home} away against ${home} in ${compName}${matchday ? ` Matchday ${matchday}` : ''}${dateStr ? ` on ${dateStr}` : ''}.`
      );
    } else {
      enTitle = `${home} and ${away} draw ${ft.home}-${ft.away} in ${compName}`;
      lines.push(
        `${home} and ${away} drew ${ft.home}-${ft.away} in ${compName}${matchday ? ` Matchday ${matchday}` : ''}${dateStr ? ` on ${dateStr}` : ''}.`
      );
    }

    if (Array.isArray(match?.goals) && match.goals.length > 0) {
      const scorers = match.goals
        .slice(0, 4)
        .map((g) => {
          const name = g?.scorer?.name || '';
          const min = g?.minute ? `${g.minute}'` : '';
          return name ? (min ? `${name} (${min})` : name) : '';
        })
        .filter(Boolean);
      if (scorers.length > 0) {
        lines.push(`Goalscorers: ${scorers.join(', ')}.`);
      }
    }
    if (lines.length < 2 && typeof ht.home === 'number' && typeof ht.away === 'number') {
      lines.push(`Halftime score was ${home} ${ht.home}-${ht.away} ${away}.`);
    }
    if (lines.length < 2) {
      lines.push(
        ft.home === ft.away
          ? `Both sides took one point in ${compName}.`
          : `${ft.home > ft.away ? home : away} earned three points in ${compName}.`
      );
    }
  } else {
    enTitle = `${home} host ${away} in ${compName}${matchday ? ` Matchday ${matchday}` : ''}`;
    lines.push(
      `${home} face ${away} in ${compName}${matchday ? ` Matchday ${matchday}` : ''}${dateStr ? ` on ${dateStr}` : ''}${timeStr ? ` at ${timeStr} UTC` : ''}.`
    );
    lines.push(`${home} play at home against ${away} in this ${compName} fixture.`);
  }

  const canonicalIdUrl = `football-data://${compCode}/${match.id || `${isoDay}-${home}-${away}`}`;
  return {
    articleId: buildArticleId(canonicalIdUrl),
    type: 'MATCH',
    tag,
    src: compName,
    url: competition?.url || 'https://www.football-data.org/',
    publishedAt: validPubDate,
    enTitle,
    enSummary: lines.slice(0, 2).join('\n'),
    summaryHeadline: enTitle,
    summaryLines: lines.slice(0, 2),
  };
}

/**
 * Fetches recent finished matches and upcoming fixtures from `football-data.org` v4,
 * pacing requests automatically against `X-Requests-Available-Minute` / `X-RequestCounter-Reset`.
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
        headers: { 'X-Auth-Token': token, Accept: 'application/json' },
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
          logger.warn('football-data.org 429 rate-limit backoff', { label, waitSec });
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

      if (!res.ok) throw new Error(`football-data HTTP ${res.status} (${label})`);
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
      const latestFinished = (Array.isArray(finJson?.matches) ? finJson.matches : [])
        .slice(-maxPerCompetition)
        .reverse();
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
      const nextUpcoming = (Array.isArray(schJson?.matches) ? schJson.matches : []).slice(0, 1);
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
  const tag = feedMeta.tag || deriveShortTag(feedMeta.sourceName, feedMeta.url);

  for (const block of blocks) {
    const rawTitle = extractTagContent(block, ['title']);
    const rawDesc = extractTagContent(block, ['description', 'summary']);
    const rawDate = extractTagContent(block, ['pubDate', 'published', 'updated', 'dc:date']);
    const rawLink = extractAtomLink(block) || extractTagContent(block, ['guid']);

    const enTitle = stripHtmlToSnippet(rawTitle, 220);
    const enSnippet = scrubRssSnippetBylines(stripHtmlToSnippet(rawDesc, MAX_SNIPPET_CHARS));
    const url = canonicalizeUrl(rawLink);

    if (!enTitle || !url) continue;
    if (feedMeta.footballOnly && !isFootballStory(enTitle, enSnippet)) continue;

    const articleId = buildArticleId(url);
    if (seenIds.has(articleId)) continue;
    seenIds.add(articleId);

    const publishedAt = parsePubDate(rawDate);
    const summarized = summarizeEnglishForTranslation(enTitle, enSnippet);

    items.push({
      articleId,
      type: 'NEWS',
      tag,
      src: feedMeta.sourceName || tag,
      url,
      publishedAt,
      enTitle: summarized.headline || enTitle,
      enSummary: summarized.enSummary,
      summaryHeadline: summarized.headline || enTitle,
      summaryLines: summarized.lines,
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
        'User-Agent': 'LEON-Football-Wire/2.0 (+https://tigrigna-heritage-hub.web.app/sports)',
        Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml',
      },
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`RSS HTTP ${res.status} for ${feedMeta.sourceName}`);
    const xml = await res.text();
    return parseRssXml(xml, feedMeta);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Interleaves `MATCH` (`football-data`) and `NEWS` (RSS) items newest-first while
 * deduplicating near-identical headlines (>= 50% word overlap).
 */
function selectWireCandidates(items, { jaccardThreshold = 0.5 } = {}) {
  const matches = [];
  const news = [];
  for (const it of items) {
    if (it.type === 'MATCH') matches.push(it);
    else news.push(it);
  }
  const byNewest = (a, b) => b.publishedAt.getTime() - a.publishedAt.getTime();
  matches.sort(byNewest);
  news.sort(byNewest);

  const selected = [];
  const isDup = (cand) => selected.some((k) => titleJaccardOverlap(k.enTitle, cand.enTitle) >= jaccardThreshold);

  let mi = 0;
  let ni = 0;
  const take = (arr, isMatch) => {
    while ((isMatch ? mi : ni) < arr.length) {
      const c = arr[isMatch ? mi++ : ni++];
      if (!isDup(c)) {
        selected.push(c);
        return true;
      }
    }
    return false;
  };

  let progressed = true;
  while (progressed) {
    progressed = false;
    if (take(matches, true)) progressed = true;
    if (take(news, false)) progressed = true;
  }
  return selected;
}

/**
 * Lightweight non-blocking score/digit safety check: triggers at most 1 quick retry
 * ONLY when numbers/scores mismatch, and always publishes the best result.
 */
function checkScoreGuard(sourceEn, tiText) {
  const numCheck = checkNumberRetention(sourceEn, tiText);
  const mismatchCount = numCheck.missingNumbers.length + numCheck.inventedNumbers.length;
  return {
    needsRetry: mismatchCount > 0,
    mismatchCount,
    missingNumbers: numCheck.missingNumbers,
    inventedNumbers: numCheck.inventedNumbers,
  };
}

/**
 * Summarize -> Translate (`full100_sft_v4`) -> Optional 1-Retry on Score Mismatch -> Always Publish.
 */
async function translateWireItem(item, { completionsUrl, apiKey, modelTag, timeoutMs, callUpstream }) {
  const summaryLines =
    Array.isArray(item.summaryLines) && item.summaryLines.length > 0
      ? item.summaryLines.slice(0, 2)
      : summarizeEnglishForTranslation(item.enTitle, item.enSummary || item.enTitle).lines;
  const srcHeadline = item.summaryHeadline || item.enTitle;

  const briefRes = await executeBrief3Bullets({
    title: srcHeadline,
    text: summaryLines.join(' '),
    modelTag,
    completionsUrl,
    apiKey,
    timeoutMs,
    ...(callUpstream ? { callUpstream } : {}),
  });

  const servedModel = briefRes.model || modelTag;
  const rawHeadline = briefRes.brief.headline || '';
  const rawLines = Array.isArray(briefRes.brief.bullets) ? briefRes.brief.bullets.slice(0, 2) : [];

  let retryTriggered = false;
  const finalLines = [];

  for (let i = 0; i < rawLines.length; i++) {
    const firstTi = rawLines[i];
    const srcLine = summaryLines[i] || srcHeadline;
    const g1 = checkScoreGuard(srcLine, firstTi);
    let best = firstTi;
    if (g1.needsRetry) {
      retryTriggered = true;
      const retryPrompt = `Translate this football sentence accurately into Tigrigna, keeping every score and number exact:\n\n${srcLine}`;
      const rRes = await translateSingleSentence({
        sentence: retryPrompt,
        modelTag,
        completionsUrl,
        apiKey,
        timeoutMs,
        ...(callUpstream ? { callUpstream } : {}),
      });
      const rTi = String(rRes.reply || '').trim();
      if (rTi && hasSufficientGeez(rTi) && checkScoreGuard(srcLine, rTi).mismatchCount < g1.mismatchCount) {
        best = rTi;
      }
    }
    finalLines.push(best);
  }

  let finalHeadline = rawHeadline;
  if (finalHeadline) {
    const hg = checkScoreGuard(srcHeadline, finalHeadline);
    if (hg.needsRetry) {
      retryTriggered = true;
      const retryHeadPrompt = `Translate this football headline accurately into Tigrigna, keeping every score and number exact:\n\n${srcHeadline}`;
      const rhRes = await translateSingleSentence({
        sentence: retryHeadPrompt,
        modelTag,
        completionsUrl,
        apiKey,
        timeoutMs,
        ...(callUpstream ? { callUpstream } : {}),
      });
      const rHead = String(rhRes.reply || '').replace(/።+$/, '').trim();
      if (rHead && hasSufficientGeez(rHead) && checkScoreGuard(srcHeadline, rHead).mismatchCount < hg.mismatchCount) {
        finalHeadline = rHead;
      }
    }
  }

  if (!finalHeadline && finalLines.length > 0) {
    const fb = finalLines[0].replace(/።$/, '').trim();
    finalHeadline = fb.length > 100 ? `${fb.slice(0, 97).trim()}…` : fb;
  }

  return {
    tiTitle: finalHeadline,
    tiSummary: finalLines.join('\n').trim(),
    enTitle: srcHeadline,
    enSummary: summaryLines.join('\n').trim(),
    retryTriggered,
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
 * Main Football Wire Sync Orchestrator (OPML + football-data.org + zero-drop publishing).
 */
async function runSportsFeedSync({
  db,
  TimestampClass,
  env = process.env,
  feeds,
  opmlPath = DEFAULT_OPML_PATH,
  competitions = FOOTBALL_DATA_COMPETITIONS,
  maxArticles = MAX_NEW_ARTICLES_PER_RUN,
  fetchImpl = fetch,
  sleepImpl = defaultSleep,
  callUpstream,
  logger = console,
}) {
  const activeFeeds = Array.isArray(feeds) ? feeds : loadConfiguredFeeds(opmlPath);
  const { endpointBase, apiKey, modelTag, timeoutMs } = resolveRuntimeConfig(env);
  const completionsUrl = endpointBase ? buildCompletionsUrl(endpointBase) : '';
  const limit = Math.max(1, Math.min(25, Number(maxArticles) || MAX_NEW_ARTICLES_PER_RUN));

  const allFetched = [];
  const feedErrors = [];

  // 1. Structured football-data.org v4 match wire
  const fdApiKey = String(env.FOOTBALL_DATA_API_KEY || '').trim();
  let matchFetched = 0;
  if (fdApiKey) {
    const fdRes = await fetchFootballDataItems({
      apiKey: fdApiKey,
      competitions,
      fetchImpl,
      sleepImpl,
      logger,
    });
    matchFetched = fdRes.items.length;
    allFetched.push(...fdRes.items);
    feedErrors.push(...fdRes.errors);
  }

  // 2. OPML / Football RSS wire
  let newsFetched = 0;
  await Promise.all(
    activeFeeds.map(async (feedMeta) => {
      try {
        const items = await fetchRssFeedItems(feedMeta, { fetchImpl });
        newsFetched += items.length;
        allFetched.push(...items);
      } catch (err) {
        feedErrors.push({ feed: feedMeta.id, error: err?.message || String(err) });
        if (logger?.warn) {
          logger.warn('RSS feed fetch warning', { feed: feedMeta.id, error: err?.message || String(err) });
        }
      }
    })
  );

  // Deduplicate by deterministic sha256(url)
  const byId = new Map();
  for (const it of allFetched) {
    const prev = byId.get(it.articleId);
    if (!prev || (it.type === 'MATCH' && prev.type !== 'MATCH')) {
      byId.set(it.articleId, it);
    }
  }

  const candidates = selectWireCandidates([...byId.values()]);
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

    // Compact Firestore payload (minimal transfer bytes)
    const compactBase = {
      type: item.type,
      tag: item.tag,
      src: item.src,
      publishedAt: publishedTs,
      enTitle: item.enTitle,
      enSummary: item.enSummary,
      url: item.url,
      modelTag,
    };

    if (!gpuOffline && completionsUrl) {
      try {
        const tr = await translateWireItem(item, {
          completionsUrl,
          apiKey,
          modelTag,
          timeoutMs,
          callUpstream,
        });

        await docRef.set(
          {
            ...compactBase,
            tiTitle: tr.tiTitle,
            tiSummary: tr.tiSummary,
            enTitle: tr.enTitle,
            enSummary: tr.enSummary,
            translationStatus: 'done',
            modelTag: tr.modelTag,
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
            logger.warn('GPU offline during sync; saving remaining wire items as pending', {
              articleId: item.articleId,
              error: err?.message || String(err),
            });
          }
        } else if (logger?.error) {
          logger.error('Translation error for wire item', {
            articleId: item.articleId,
            error: err?.message || String(err),
          });
        }
      }
    }

    if (isNew) {
      await docRef.set(
        {
          ...compactBase,
          tiTitle: '',
          tiSummary: '',
          translationStatus: 'pending',
        },
        { merge: true }
      );
      created++;
      pending++;
    }
  }

  return {
    ok: true,
    feedsLoaded: activeFeeds.length,
    fetched: allFetched.length,
    matchFetched,
    newsFetched,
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
    id: data.articleId || id,
    type: data.type || (data.sourceType === 'football-data' ? 'MATCH' : 'NEWS'),
    tag: data.tag || 'NEWS',
    src: data.src || data.sourceName || '',
    publishedAt: toIso(data.publishedAt),
    tiTitle: data.tiTitle || '',
    tiSummary: data.tiSummary || (Array.isArray(data.tiBrief) ? data.tiBrief.join('\n') : ''),
    enTitle: data.enTitle || '',
    enSummary: data.enSummary || data.enSnippet || '',
    url: data.url || data.sourceUrl || '',
    translationStatus: data.translationStatus || 'pending',
    modelTag: data.modelTag || '',
  };
}

module.exports = {
  MAX_NEW_ARTICLES_PER_RUN,
  DEFAULT_OPML_PATH,
  FOOTBALL_DATA_COMPETITIONS,
  DEFAULT_FOOTBALL_FEEDS,
  SPORTS_RSS_FEEDS: DEFAULT_FOOTBALL_FEEDS,
  canonicalizeUrl,
  buildArticleId,
  decodeXmlEntities,
  deriveShortTag,
  parseOpmlXml,
  loadConfiguredFeeds,
  stripHtmlToSnippet,
  scrubRssSnippetBylines,
  titleWordSet,
  titleJaccardOverlap,
  summarizeEnglishForTranslation,
  buildFootballDataBrief,
  fetchFootballDataItems,
  checkScoreGuard,
  selectWireCandidates,
  isFootballStory,
  parseRssXml,
  fetchRssFeedItems,
  translateWireItem,
  runSportsFeedSync,
  serializeArticleDoc,
};
