'use strict';

/**
 * Cached LEON Sports RSS Feed Aggregator & One-Time Tigrigna Translator (`syncSportsFeed`).
 *
 * STRICT COPYRIGHT RULE:
 *   Parses ONLY public RSS metadata (`title`, short `description`/`summary` snippet stripped of HTML,
 *   `pubDate`, and canonical `link`). NEVER fetches or scrapes full article pages.
 *
 * Reuses Task 1's deterministic sentence-split `executeBrief3Bullets` and `executeTranslateNews`
 * helpers from `./gateway-utils` so every cached article translates cleanly once with zero wasted calls.
 */

const crypto = require('node:crypto');
const {
  resolveRuntimeConfig,
  buildCompletionsUrl,
  isSleepingHttpStatus,
  splitIntoSentences,
  executeTranslateNews,
  executeBrief3Bullets,
} = require('./gateway-utils');

const MAX_NEW_ARTICLES_PER_RUN = 10;
const MAX_SNIPPET_CHARS = 520;
const RSS_FETCH_TIMEOUT_MS = 12000;

const SPORTS_RSS_FEEDS = [
  {
    id: 'cyclingnews',
    sourceName: 'Cyclingnews',
    category: 'cycling',
    url: 'https://www.cyclingnews.com/feeds.xml',
  },
  {
    id: 'cyclingweekly',
    sourceName: 'Cycling Weekly',
    category: 'cycling',
    url: 'https://www.cyclingweekly.com/feeds.xml',
  },
  {
    id: 'bbc_cycling',
    sourceName: 'BBC Sport Cycling',
    category: 'cycling',
    url: 'https://feeds.bbci.co.uk/sport/cycling/rss.xml',
  },
  {
    id: 'bbc_football',
    sourceName: 'BBC Sport Football',
    category: 'football',
    url: 'https://feeds.bbci.co.uk/sport/football/rss.xml',
  },
  {
    id: 'espn_soccer',
    sourceName: 'ESPN Soccer',
    category: 'football',
    url: 'https://www.espn.com/espn/rss/soccer/news',
  },
  {
    id: 'bbc_athletics',
    sourceName: 'BBC Sport Athletics',
    category: 'athletics',
    url: 'https://feeds.bbci.co.uk/sport/athletics/rss.xml',
  },
  {
    id: 'france24_sport',
    sourceName: 'France 24 Sport',
    category: 'auto',
    url: 'https://www.france24.com/en/sport/rss',
  },
];

const ERITREA_SPOTLIGHT_KEYWORDS = [
  'Eritrea',
  'Eritrean',
  'Biniam Girmay',
  'Natnael Tesfatsion',
  'Henok Mulubrhan',
  'Merhawi Kudus',
  'Amanuel Ghebreigzabhier',
  'Dawit Yemane',
  'Rahel Daniel',
  'Aron Kifle',
  'Merhawi Mebrahtu',
  'Nazret Weldu',
  'CAF',
  'AFCON',
];

const ERITREA_SPOTLIGHT_RE = new RegExp(
  `\\b(?:${ERITREA_SPOTLIGHT_KEYWORDS.map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})\\b`,
  'i'
);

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

function canonicalizeUrl(rawUrl) {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return '';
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
  const collapsed = decodeXmlEntities(noTags).replace(/\s+/g, ' ').trim();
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

function inferCategory(feedCategory, title, snippet) {
  if (feedCategory && feedCategory !== 'auto') return feedCategory;
  const hay = `${title} ${snippet}`.toLowerCase();
  if (/\b(cycling|cyclist|peloton|tour de france|giro|vuelta|uci|velodrome|sprinter|stage \d+|biniam girmay|tesfatsion|mulubrhan)\b/.test(hay)) {
    return 'cycling';
  }
  if (/\b(athletics|marathon|half[- ]marathon|10,?000m|5,?000m|diamond league|track and field|olympic.*run|world athletics|aron kifle|rahel daniel|nazret weldu)\b/.test(hay)) {
    return 'athletics';
  }
  if (/\b(football|soccer|premier league|champions league|la liga|serie a|bundesliga|ligue 1|fifa|uefa|afcon|caf|world cup|striker|goalkeeper|penalty|arsenal|bayern|liverpool|chelsea|real madrid|barcelona|manchester|scored|halftime|goal)\b/.test(hay)) {
    return 'football';
  }
  return 'other';
}

function parsePubDate(rawDate) {
  const cleaned = decodeXmlEntities(rawDate).trim();
  if (!cleaned) return new Date();
  const parsed = new Date(cleaned);
  return Number.isNaN(parsed.getTime()) ? new Date() : parsed;
}

/**
 * Parses an RSS 2.0 or Atom XML string strictly extracting only title, short snippet,
 * publication date, and canonical link (zero full-page scraping).
 */
const TITLE_STOPWORDS = new Set([
  'the', 'a', 'an', 'to', 'of', 'in', 'on', 'at', 'for', 'as', 'by', 'with', 'from',
  'and', 'or', 'is', 'are', 'was', 'were', 'be', 'been', 'it', 'its', 'this', 'that',
  'after', 'over', 'says', 'amid', 'into', 'out', 'up', 'new', 'back', 'gives', 'on',
]);

const ROUND_ROBIN_CATEGORIES = ['cycling', 'football', 'athletics'];

function scrubRssSnippetBylines(rawSnippet) {
  let out = String(rawSnippet || '').trim();
  if (!out) return '';
  // Remove leading "By First Last - " or "By First Last: "
  out = out.replace(/^By\s+[A-Z][\w'.-]+(?:\s+[A-Z][\w'.-]+){0,3}\s*[-–—:|]\s*/i, '');
  // Remove trailing France 24 reporter sign-offs (e.g. "France 24's Emerald Maxwell reports..." / "France 24 Emerald Maxwell…")
  out = out.replace(
    /\s*(?:France\s*24(?:['’]s)?\s+[A-Z][\w'.-]+(?:\s+[A-Z][\w'.-]+){0,3}(?:\s+(?:reports|explains|looks|tells|has|breaks|spoke|was|joined)[^.!?]*)?[….!?]*)\s*$/i,
    ''
  );
  // Remove trailing "By <Name>" or "- BBC Sport" / "| Cyclingnews"
  out = out.replace(/\s*(?:[-–—|]\s*)?By\s+[A-Z][\w'.-]+(?:\s+[A-Z][\w'.-]+){0,3}[….]?\s*$/i, '');
  out = out.replace(
    /\s+(?:[-–—|])\s+(?:BBC\s+Sport(?:\s+\w+)?|Cyclingnews|Cycling\s+Weekly|ESPN(?:\s+Soccer)?|France\s*24(?:\s+Sport)?)\s*$/i,
    ''
  );
  return out.replace(/\s{2,}/g, ' ').trim();
}

function titleWordSet(title) {
  const words = String(title || '')
    .toLowerCase()
    .replace(/['’]s\b/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !TITLE_STOPWORDS.has(w));
  return new Set(words);
}

function titleJaccardOverlap(titleA, titleB) {
  const a = titleWordSet(titleA);
  const b = titleWordSet(titleB);
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const w of a) {
    if (b.has(w)) inter++;
  }
  const union = a.size + b.size - inter;
  return union > 0 ? inter / union : 0;
}

/**
 * Interleaves candidates round-robin across cycling, football, and athletics
 * (prioritizing `isEritreaSpotlight` and newest `publishedAt` within each category)
 * while deduplicating near-identical stories (>= 50% normalized title-word Jaccard overlap).
 */
function selectRoundRobinCandidates(items, { jaccardThreshold = 0.5 } = {}) {
  const buckets = {
    cycling: [],
    football: [],
    athletics: [],
    other: [],
  };

  for (const item of items) {
    const key = buckets[item.category] ? item.category : 'other';
    buckets[key].push(item);
  }

  const sortBucket = (arr) =>
    arr.sort((a, b) => {
      if (a.isEritreaSpotlight !== b.isEritreaSpotlight) {
        return a.isEritreaSpotlight ? -1 : 1;
      }
      return b.publishedAt.getTime() - a.publishedAt.getTime();
    });

  for (const key of Object.keys(buckets)) {
    sortBucket(buckets[key]);
  }

  const selected = [];
  const cursors = { cycling: 0, football: 0, athletics: 0, other: 0 };

  const isDuplicateTitle = (candidate) =>
    selected.some((kept) => titleJaccardOverlap(kept.enTitle, candidate.enTitle) >= jaccardThreshold);

  const takeNextFrom = (cat) => {
    const arr = buckets[cat];
    while (cursors[cat] < arr.length) {
      const cand = arr[cursors[cat]++];
      if (!isDuplicateTitle(cand)) {
        selected.push(cand);
        return true;
      }
    }
    return false;
  };

  // Round-robin across primary sports categories first
  let progressed = true;
  while (progressed) {
    progressed = false;
    for (const cat of ROUND_ROBIN_CATEGORIES) {
      if (takeNextFrom(cat)) progressed = true;
    }
  }

  // Append non-duplicate `other` items only after primary buckets finish
  while (takeNextFrom('other')) {
    // continue
  }

  return selected;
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
    const articleId = buildArticleId(sourceUrl);
    if (seenIds.has(articleId)) continue;
    seenIds.add(articleId);

    const publishedAt = parsePubDate(rawDate);
    const combinedText = `${enTitle} ${enSnippet}`;
    const category = inferCategory(feedMeta.category, enTitle, enSnippet);
    const isEritreaSpotlight = detectEritreaSpotlight(combinedText);

    items.push({
      articleId,
      category,
      isEritreaSpotlight,
      sourceName: feedMeta.sourceName,
      sourceUrl,
      publishedAt,
      enTitle,
      enSnippet,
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
        'User-Agent': 'LEON-Sports-RSS/1.0 (+https://tigrigna-heritage-hub.web.app/sports)',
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
 * Translates a single RSS metadata record (`enTitle` + short `enSnippet`) using our deterministic
 * sentence-split `executeBrief3Bullets({ title, text })` pipeline:
 *   - `tiTitle`: crisp headline from `enTitle`
 *   - `tiBrief`: guaranteed 1–3 sentence-faithful Tigrigna bullets from `enSnippet`
 *   - `tiTranslation`: full Tigrigna translation (reuses `tiBrief` directly when snippet has <= 3 sentences)
 */
async function translateArticleMetadata(item, { completionsUrl, apiKey, modelTag, timeoutMs, callUpstream }) {
  const snippetText = item.enSnippet || item.enTitle;
  const snippetSentences = splitIntoSentences(snippetText);

  const briefRes = await executeBrief3Bullets({
    title: item.enTitle,
    text: snippetText,
    modelTag,
    completionsUrl,
    apiKey,
    timeoutMs,
    ...(callUpstream ? { callUpstream } : {}),
  });

  let tiTranslation = briefRes.brief.bullets.join(' ').trim();
  const missingSet = new Set(briefRes.meta?.missingNumbers || []);
  let servedModel = briefRes.model || modelTag;

  if (snippetSentences.length > 3) {
    const fullRes = await executeTranslateNews({
      sourceText: snippetText,
      modelTag,
      completionsUrl,
      apiKey,
      timeoutMs,
      maxSentences: 6,
      ...(callUpstream ? { callUpstream } : {}),
    });
    if (fullRes.reply) tiTranslation = fullRes.reply;
    if (fullRes.model) servedModel = fullRes.model;
    for (const num of fullRes.meta?.missingNumbers || []) {
      missingSet.add(num);
    }
  }

  return {
    tiTitle: briefRes.brief.headline,
    tiBrief: briefRes.brief.bullets,
    tiTranslation,
    briefMode: briefRes.brief.mode,
    missingNumbers: [...missingSet],
    modelTag: servedModel,
  };
}

function isGpuUnavailableError(err) {
  if (!err) return false;
  if (err.name === 'AbortError') return true;
  if (typeof err.httpStatus === 'number' && isSleepingHttpStatus(err.httpStatus)) return true;
  if (typeof err.httpStatus !== 'number') return true; // network/DNS error
  return false;
}

/**
 * Main sync orchestrator used by both scheduled `syncSportsFeed` and manual `triggerSportsSync`.
 * - Fetches configured public RSS feeds (snippet-only metadata).
 * - Deduplicates against existing `apps/sports/articles/{articleId}` docs.
 * - Caps at `maxArticles` (default 10) new/pending items per run, prioritizing Eritrea Spotlight + newest.
 * - Gracefully stores `translationStatus: 'pending'` if the GPU endpoint is unconfigured or sleeping.
 */
async function runSportsFeedSync({
  db,
  TimestampClass,
  env = process.env,
  feeds = SPORTS_RSS_FEEDS,
  maxArticles = MAX_NEW_ARTICLES_PER_RUN,
  fetchImpl = fetch,
  callUpstream,
  logger = console,
}) {
  const { endpointBase, apiKey, modelTag, timeoutMs } = resolveRuntimeConfig(env);
  const completionsUrl = endpointBase ? buildCompletionsUrl(endpointBase) : '';
  const limit = Math.max(1, Math.min(25, Number(maxArticles) || MAX_NEW_ARTICLES_PER_RUN));

  const allFetched = [];
  const feedErrors = [];

  await Promise.all(
    feeds.map(async (feedMeta) => {
      try {
        const items = await fetchRssFeedItems(feedMeta, { fetchImpl });
        allFetched.push(...items);
      } catch (err) {
        feedErrors.push({ feed: feedMeta.id, error: err?.message || String(err) });
        if (logger?.warn) {
          logger.warn('RSS feed fetch warning', { feed: feedMeta.id, error: err?.message || String(err) });
        }
      }
    })
  );

  // Deduplicate across feeds by deterministic sha256(canonicalUrl)
  const byId = new Map();
  for (const item of allFetched) {
    const prev = byId.get(item.articleId);
    if (!prev || (item.isEritreaSpotlight && !prev.isEritreaSpotlight)) {
      byId.set(item.articleId, item);
    }
  }

  // Round-robin across cycling, football, and athletics (Eritrea spotlight first inside each category)
  // while deduplicating near-identical stories (>= 50% title-word Jaccard overlap)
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
  let pending = 0;
  let gpuOffline = !completionsUrl;

  for (const entry of toProcess) {
    const { item, docRef, isNew } = entry;
    const publishedTs = TimestampClass ? TimestampClass.fromDate(item.publishedAt) : item.publishedAt.toISOString();
    const nowTs = TimestampClass ? TimestampClass.now() : new Date().toISOString();

    const baseDoc = {
      articleId: item.articleId,
      category: item.category,
      isEritreaSpotlight: item.isEritreaSpotlight,
      sourceName: item.sourceName,
      sourceUrl: item.sourceUrl,
      publishedAt: publishedTs,
      enTitle: item.enTitle,
      enSnippet: item.enSnippet,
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
            tiTitle: tr.tiTitle,
            tiBrief: tr.tiBrief,
            tiTranslation: tr.tiTranslation,
            briefMode: tr.briefMode,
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
          logger.error('Translation error for sports article', {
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
          tiTitle: '',
          tiBrief: [],
          tiTranslation: '',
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
    uniqueCandidates: candidates.length,
    processed: toProcess.length,
    created,
    translated,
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
    category: data.category || 'other',
    isEritreaSpotlight: Boolean(data.isEritreaSpotlight),
    sourceName: data.sourceName || 'LEON Sports',
    sourceUrl: data.sourceUrl || '',
    publishedAt: toIso(data.publishedAt),
    enTitle: data.enTitle || '',
    enSnippet: data.enSnippet || '',
    tiTitle: data.tiTitle || '',
    tiBrief: Array.isArray(data.tiBrief) ? data.tiBrief : [],
    tiTranslation: data.tiTranslation || '',
    translationStatus: data.translationStatus || 'pending',
    missingNumbers: Array.isArray(data.missingNumbers) ? data.missingNumbers : [],
    modelTag: data.modelTag || '',
    translatedAt: toIso(data.translatedAt),
  };
}

module.exports = {
  MAX_NEW_ARTICLES_PER_RUN,
  SPORTS_RSS_FEEDS,
  ERITREA_SPOTLIGHT_KEYWORDS,
  canonicalizeUrl,
  buildArticleId,
  decodeXmlEntities,
  stripHtmlToSnippet,
  scrubRssSnippetBylines,
  titleWordSet,
  titleJaccardOverlap,
  selectRoundRobinCandidates,
  detectEritreaSpotlight,
  inferCategory,
  parseRssXml,
  fetchRssFeedItems,
  translateArticleMetadata,
  runSportsFeedSync,
  serializeArticleDoc,
};
