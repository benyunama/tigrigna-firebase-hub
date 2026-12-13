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
  hasSufficientGeez,
  checkNumberRetention,
  splitIntoSentences,
  backTranslateSingleSentence,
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

const NON_SPORTS_PROMO_RE =
  /\b(?:iplayer|bitesize|fantasy\s+heist|comedy|film\s+review|movie\s+review|box\s+office|askcn|your\s+chance\s+to\s+ask|podcast|quiz|crossword|tv\s+guide|watch\s+live|how\s+to\s+watch|newsletter|live\s+text|as\s+it\s+happened)\b/i;

const NON_SPORTS_URL_RE = /\/(?:iplayer|bitesize|sounds|programmes)\//i;

const PROPER_NOUN_IGNORE = new Set([
  'the', 'this', 'that', 'these', 'those', 'what', 'when', 'where', 'which', 'while', 'with',
  'after', 'before', 'during', 'from', 'into', 'over', 'under', 'about', 'against', 'between',
  'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday',
  'january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december',
  'first', 'second', 'third', 'fourth', 'fifth', 'last', 'next', 'former', 'current', 'following',
  'world', 'cup', 'league', 'tour', 'national', 'international', 'championship', 'championships',
  'sport', 'sports', 'team', 'club', 'squad', 'final', 'stage', 'race', 'match', 'title', 'award', 'play', 'fair',
  'court', 'arbitration', 'federation', 'confederation', 'royal', 'men', 'women', 'proteam', 'classics',
  'france', 'bbc', 'espn', 'cyclingnews', 'cycling', 'weekly',
]);

const CONTENT_STOPWORDS = new Set([
  ...TITLE_STOPWORDS,
  'will', 'would', 'could', 'should', 'have', 'has', 'had', 'not', 'but', 'they', 'their', 'them',
  'his', 'her', 'its', 'who', 'what', 'when', 'where', 'how', 'more', 'most', 'very', 'just',
  'also', 'only', 'than', 'then', 'about', 'between', 'during', 'before', 'against', 'through',
  'fellow', 'part', 'year', 'years', 'time', 'two', 'three', 'four', 'one', 'day', 'week',
]);

// High-risk Stage-1 Haddas Ertra CPT priors that must NEVER appear in TI or Back-EN unless present in source EN
const CPT_PRIOR_GUARD_RULES = [
  { label: 'eritrea_prior', srcRe: /\beritrea\w*\b/i, outRe: /(?:ኤርትራ|eritrean?)/i },
  { label: 'biniam_prior', srcRe: /\b(?:biniam|girmay)\b/i, outRe: /(?:ቢንያም|ግርማይ|\bbiniam\b|\bgirmay\b)/i },
  { label: 'aron_kifle_prior', srcRe: /\bkifl[ae]y?\b/i, outRe: /(?:ኣሮን\s+ክፍለ|ኣሮን\s+ክፍላይ|\baron\s+kifl)/i },
  { label: 'eritel_prior', srcRe: /\beritel\b/i, outRe: /(?:ኤሪቴል|\beritel\b)/i },
  { label: 'bike_aid_prior', srcRe: /\bbike\s*aid\b/i, outRe: /(?:ባይክ\s*ኤይድ|\bbike\s*aid\b)/i },
  { label: 'mtn_qhubeka_prior', srcRe: /\b(?:mtn|qhubeka)\b/i, outRe: /(?:ኤምቲኤን|\bmtn\b|\bqhubeka\b)/i },
  { label: 'rwanda_prior', srcRe: /\brwanda\b/i, outRe: /(?:ርዋንዳ|\brwanda\b)/i },
  { label: 'tour_du_faso_prior', srcRe: /\bfaso\b/i, outRe: /(?:ዙር\s*ፋዝ|\bfaso\b)/i },
  { label: 'senai_prior', srcRe: /\bsenai\b/i, outRe: /(?:ሰናይ\s+ክፍለማርያም|\bsenai\b)/i },
  { label: 'samson_prior', srcRe: /\bsamson\b/i, outRe: /(?:ሳምሶን\s+ሰለሙን)/i },
  { label: 'yuel_prior', srcRe: /\byuel\b/i, outRe: /(?:ዩኤል\s+ሃብተ|\byuel\s+habte\b)/i },
  { label: 'fa_cup_swap', srcRe: /\bfa\s+cup\b/i, outRe: /(?:ዋንጫ\s*[‘'"]?ኤፍ\s*ኤ|\bfa\s+cup\b)/i },
  { label: 'olympic_swap', srcRe: /\bolympic\w*\b/i, outRe: /(?:ኦሎምፒክ|\bolympic\w*\b)/i },
  { label: 'tdf_swap', srcRe: /\btour\s+de\s+france\b/i, outRe: /(?:ቱር\s+ደ\s+ፍራንስ|\btour\s+de\s+france\b)/i },
  { label: 'sampaoli_swap', srcRe: /\bsampaoli\b/i, outRe: /(?:ሳምፓውሊ|\bsampaoli\b)/i },
  { label: 'etoo_swap', srcRe: /\beto['’]?o\b/i, outRe: /(?:ሳሙኤል\s+ኤቶ|\beto['’]?o\b)/i },
  { label: 'de_zerbi_swap', srcRe: /\bzerbi\b/i, outRe: /(?:ዲ\s+ዘርቢ|\bzerbi\b)/i },
  // Unmentioned newspaper date/city priors (e.g., "ትማሊ" or "ኣብ ሎንደን" hallucinated into non-matching news)
  { label: 'yesterday_prior', srcRe: /\byesterday\b/i, outRe: /(?:ትማሊ|\byesterday\b)/i },
  { label: 'london_prior', srcRe: /\blondon\b/i, outRe: /(?:ሎንደን|ለንደን|\blondon\b)/i },
  { label: 'paris_prior', srcRe: /\bparis\b/i, outRe: /(?:ፓሪስ|\bparis\b)/i },
  { label: 'rome_prior', srcRe: /\brome\b/i, outRe: /(?:ሮማ|\brome\b)/i },
  { label: 'madrid_prior', srcRe: /\bmadrid\b/i, outRe: /(?:ማድሪድ|\bmadrid\b)/i },
  { label: 'turin_prior', srcRe: /\bturin\b/i, outRe: /(?:ቱሪን|\bturin\b)/i },
  { label: 'valencia_prior', srcRe: /\bvalencia\b/i, outRe: /(?:ቫለንስያ|\bvalencia\b)/i },
  { label: 'asmara_prior', srcRe: /\basmara\b/i, outRe: /(?:ኣስመራ|\basmara\b)/i },
  { label: 'cairo_prior', srcRe: /\bcairo\b/i, outRe: /(?:ካይሮ|\bcairo\b)/i },
  { label: 'nairobi_prior', srcRe: /\bnairobi\b/i, outRe: /(?:ናይሮቢ|\bnairobi\b)/i },
  { label: 'tokyo_prior', srcRe: /\btokyo\b/i, outRe: /(?:ቶክዮ|\btokyo\b)/i },
  { label: 'new_york_prior', srcRe: /\bnew\s+york\b/i, outRe: /(?:ኒው\s*ዮርክ|\bnew\s+york\b)/i },
];

const MIXED_SCRIPT_TOKEN_RE = /(?:[\u1200-\u137F][A-Za-z]|[A-Za-z][\u1200-\u137F])/;

const DEMONYM_SYNONYMS = {
  british: ['britain', 'uk', 'gb', 'england'],
  britain: ['british', 'uk', 'gb', 'england'],
  dutch: ['netherlands', 'holland'],
  netherlands: ['dutch', 'holland'],
  holland: ['dutch', 'netherlands'],
  senegalese: ['senegal'],
  senegal: ['senegalese'],
  moroccan: ['morocco'],
  morocco: ['moroccan'],
  african: ['africa'],
  africa: ['african'],
  european: ['europe'],
  europe: ['european'],
  american: ['america', 'usa', 'united'],
  spanish: ['spain'],
  spain: ['spanish'],
  french: ['france'],
  italian: ['italy'],
  italy: ['italian'],
  german: ['germany'],
  germany: ['german'],
  ethiopian: ['ethiopia'],
  ethiopia: ['ethiopian'],
  kenyan: ['kenya'],
  kenya: ['kenyan'],
  swiss: ['switzerland'],
  switzerland: ['swiss'],
  welsh: ['wales', 'cardiff'],
  wales: ['welsh', 'cardiff'],
  scottish: ['scotland'],
  scotland: ['scottish'],
  english: ['england'],
  england: ['english'],
};

function isNonSportsOrOpinionItem(title, snippet, sourceUrl) {
  const t = String(title || '').trim();
  const s = String(snippet || '').trim();
  const u = String(sourceUrl || '').trim();
  if (!t) return true;
  if (NON_SPORTS_URL_RE.test(u)) return true;
  if (NON_SPORTS_PROMO_RE.test(t) || NON_SPORTS_PROMO_RE.test(s)) return true;
  // Skip rhetorical question / opinion columns ("What would a trophy mean for...?")
  if (/\?\s*$/.test(t)) return true;
  return false;
}

function hasRepeatedClauseLoop(text) {
  const words = String(text || '')
    .replace(/[።፣፤፥፦?!.,:;'"“”‘’()]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length < 8) return false;
  const seen = new Set();
  for (let i = 0; i <= words.length - 4; i++) {
    const gram = words.slice(i, i + 4).join(' ');
    if (seen.has(gram)) return true;
    seen.add(gram);
  }
  return false;
}

function detectHallucinatedCptPriors(sourceEn, tiText, backEn = '') {
  const src = String(sourceEn || '');
  const out = `${tiText || ''}\n${backEn || ''}`;
  const hits = [];
  for (const rule of CPT_PRIOR_GUARD_RULES) {
    if (!rule.srcRe.test(src) && rule.outRe.test(out)) {
      hits.push(rule.label);
    }
  }
  return hits;
}

function levenshteinDistance(a, b) {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  let prev = Array.from({ length: n + 1 }, (_, i) => i);
  for (let i = 1; i <= m; i++) {
    const curr = [i];
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    prev = curr;
  }
  return prev[n];
}

function normalizedSim(a, b) {
  const maxLen = Math.max(a.length, b.length);
  if (maxLen === 0) return 1;
  return 1 - levenshteinDistance(a, b) / maxLen;
}

function extractProperNouns(enText) {
  const tokens = String(enText || '').match(/\b[A-Z][a-z]{3,}\b/g) || [];
  const seen = new Set();
  const out = [];
  for (const tok of tokens) {
    const low = tok.toLowerCase();
    if (PROPER_NOUN_IGNORE.has(low) || seen.has(low)) continue;
    seen.add(low);
    out.push(low);
  }
  return out;
}

function extractContentTokens(enText) {
  const tokens = String(enText || '')
    .toLowerCase()
    .replace(/['’]s\b/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !CONTENT_STOPWORDS.has(w));
  return [...new Set(tokens)];
}

function fuzzyTokenPresent(token, targetTokens, threshold = 0.62) {
  if (targetTokens.includes(token)) return true;
  for (const cand of targetTokens) {
    if (cand.startsWith(token.slice(0, 4)) || token.startsWith(cand.slice(0, 4))) {
      if (normalizedSim(token, cand) >= threshold) return true;
    } else if (Math.abs(cand.length - token.length) <= 3 && normalizedSim(token, cand) >= threshold) {
      return true;
    }
  }
  return false;
}

function hasMixedScriptWord(text) {
  return MIXED_SCRIPT_TOKEN_RE.test(String(text || ''));
}

function extractMidSentenceProperNouns(enText) {
  const s = String(enText || '').trim();
  if (!s) return [];
  const out = [];
  const seen = new Set();
  const re = /\b[A-Z][a-z]{3,}\b/g;
  let m;
  while ((m = re.exec(s)) !== null) {
    // Ignore sentence-initial capitalized word (index 0 or immediately after . ! ? :)
    const prefix = s.slice(0, m.index).trimEnd();
    const isSentStart = m.index === 0 || /[.!?:“"‘'(]$/.test(prefix);
    const low = m[0].toLowerCase();
    if (isSentStart || PROPER_NOUN_IGNORE.has(low) || seen.has(low)) continue;
    seen.add(low);
    out.push(low);
  }
  return out;
}

function stripVowels(s) {
  return String(s || '').replace(/[aeiouyh]/g, '');
}

function tokenSupportedBySource(tok, srcAllTokens) {
  if (fuzzyTokenPresent(tok, srcAllTokens, 0.58)) return true;
  // Allow short transliterated name variants (e.g., Jai <-> Jhay) sharing initial consonant & vowel-stripped skeleton
  const skel = stripVowels(tok);
  if (skel.length >= 1) {
    for (const cand of srcAllTokens) {
      if (cand[0] === tok[0] && stripVowels(cand) === skel && normalizedSim(tok, cand) >= 0.45) {
        return true;
      }
    }
  }
  const syns = DEMONYM_SYNONYMS[tok] || [];
  return syns.some((s) => fuzzyTokenPresent(s, srcAllTokens, 0.65));
}

/**
 * Deterministic multi-gate faithfulness audit comparing Original EN, Tigrigna output,
 * and `TI -> EN` back-translation. Fails closed on any CPT hallucination, invented/dropped
 * number, entity drop, invented proper noun, mixed-script fusion, repeated clause loop,
 * or low lexical overlap.
 */
function verifySentenceFaithfulness({ sourceEn, tiText, backEn }) {
  const reasons = [];

  if (!hasSufficientGeez(tiText)) {
    reasons.push('insufficient_geez');
  }
  if (hasMixedScriptWord(tiText)) {
    reasons.push('mixed_script_word');
  }
  if (hasRepeatedClauseLoop(tiText)) {
    reasons.push('repeated_clause_loop');
  }

  const cptHits = detectHallucinatedCptPriors(sourceEn, tiText, backEn);
  if (cptHits.length > 0) {
    reasons.push(`cpt_prior_injection:${cptHits.join(',')}`);
  }

  const numCheck = checkNumberRetention(sourceEn, tiText);
  if (numCheck.missingNumbers.length > 0) {
    reasons.push(`missing_numbers:${numCheck.missingNumbers.join(',')}`);
  }
  if (numCheck.inventedNumbers.length > 0) {
    reasons.push(`invented_numbers:${numCheck.inventedNumbers.join(',')}`);
  }

  const backTokens = extractContentTokens(backEn);
  const srcAllTokens = String(sourceEn || '')
    .toLowerCase()
    .replace(/['’]s\b/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2);
  const srcProper = extractProperNouns(sourceEn);
  let properRatio = 1;
  if (srcProper.length > 0) {
    const matchedProper = srcProper.filter((p) => fuzzyTokenPresent(p, backTokens, 0.58));
    properRatio = matchedProper.length / srcProper.length;
    if (matchedProper.length === 0 || properRatio < 0.5) {
      const missingProper = srcProper.filter((p) => !fuzzyTokenPresent(p, backTokens, 0.58));
      reasons.push(`proper_noun_drop:${missingProper.slice(0, 4).join(',')}`);
    }
  }

  // Reverse proper-noun precision check (Back-EN -> Source EN): catch invented cities/people/teams
  const backProper = extractMidSentenceProperNouns(backEn);
  if (backProper.length > 0) {
    const inventedProper = backProper.filter((p) => !tokenSupportedBySource(p, srcAllTokens));
    if (inventedProper.length > 0) {
      reasons.push(`invented_proper_noun:${inventedProper.slice(0, 4).join(',')}`);
    }
  }

  const srcContent = extractContentTokens(sourceEn);
  let overlapRatio = 1;
  if (srcContent.length >= 3) {
    const matchedContent = srcContent.filter((w) => fuzzyTokenPresent(w, backTokens, 0.68));
    overlapRatio = matchedContent.length / srcContent.length;
    if (overlapRatio < 0.35) {
      reasons.push(`low_backtrans_overlap:${overlapRatio.toFixed(2)}`);
    }
  }

  return {
    passed: reasons.length === 0,
    reasons,
    properRatio: Number(properRatio.toFixed(2)),
    overlapRatio: Number(overlapRatio.toFixed(2)),
    missingNumbers: numCheck.missingNumbers,
    inventedNumbers: numCheck.inventedNumbers,
  };
}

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
    if (isNonSportsOrOpinionItem(enTitle, enSnippet, sourceUrl)) continue;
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
 * Translates and round-trip verifies (`EN -> TI -> Back-EN`) a single RSS metadata record.
 * Fails closed: drops any unfaithful bullet, falls back headline to a verified bullet if needed,
 * and returns `verified: false` (never publishing hallucinated Tigrigna) when faithfulness fails.
 */
async function translateArticleMetadata(item, { completionsUrl, apiKey, modelTag, timeoutMs, callUpstream }) {
  const snippetText = item.enSnippet || item.enTitle;

  const briefRes = await executeBrief3Bullets({
    title: item.enTitle,
    text: snippetText,
    modelTag,
    completionsUrl,
    apiKey,
    timeoutMs,
    ...(callUpstream ? { callUpstream } : {}),
  });

  const servedModel = briefRes.model || modelTag;
  const srcHeadline = briefRes.brief.sourceHeadline || item.enTitle;
  const srcBullets = Array.isArray(briefRes.brief.sourceBullets) ? briefRes.brief.sourceBullets : [];
  const rawBullets = Array.isArray(briefRes.brief.bullets) ? briefRes.brief.bullets : [];

  const rejectionReasons = [];
  const verifiedBullets = [];
  const missingSet = new Set();

  // Verify every bullet via TI -> EN round-trip faithfulness gate
  for (let i = 0; i < rawBullets.length; i++) {
    const tiBullet = rawBullets[i];
    const srcSent = srcBullets[i] || snippetText;
    const backRes = await backTranslateSingleSentence({
      tiSentence: tiBullet,
      modelTag,
      completionsUrl,
      apiKey,
      timeoutMs,
      ...(callUpstream ? { callUpstream } : {}),
    });
    const audit = verifySentenceFaithfulness({
      sourceEn: srcSent,
      tiText: tiBullet,
      backEn: backRes.reply || '',
    });
    if (audit.passed) {
      verifiedBullets.push(tiBullet);
    } else {
      rejectionReasons.push(`bullet_${i + 1}:${audit.reasons.join('|')}`);
      for (const n of audit.missingNumbers) missingSet.add(n);
    }
  }

  // Verify headline via TI -> EN round-trip faithfulness gate
  let verifiedTitle = '';
  const rawHeadline = briefRes.brief.headline || '';
  if (rawHeadline) {
    const headBackRes = await backTranslateSingleSentence({
      tiSentence: rawHeadline,
      modelTag,
      completionsUrl,
      apiKey,
      timeoutMs,
      ...(callUpstream ? { callUpstream } : {}),
    });
    const headAudit = verifySentenceFaithfulness({
      sourceEn: srcHeadline,
      tiText: rawHeadline,
      backEn: headBackRes.reply || '',
    });
    if (headAudit.passed) {
      verifiedTitle = rawHeadline;
    } else {
      rejectionReasons.push(`headline:${headAudit.reasons.join('|')}`);
    }
  }

  // If headline failed but at least one bullet passed verification, extract concise verified headline from bullet 1
  if (!verifiedTitle && verifiedBullets.length > 0) {
    const fbHead = verifiedBullets[0].replace(/።$/, '').trim();
    verifiedTitle = fbHead.length > 110 ? `${fbHead.slice(0, 107).trim()}…` : fbHead;
  }

  const verified = Boolean(verifiedTitle) && verifiedBullets.length > 0;
  return {
    verified,
    rejectionReasons,
    tiTitle: verified ? verifiedTitle : '',
    tiBrief: verified ? verifiedBullets : [],
    tiTranslation: verified ? verifiedBullets.join(' ').trim() : '',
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
  let rejected = 0;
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

        if (!tr.verified) {
          await docRef.set(
            {
              ...baseDoc,
              tiTitle: '',
              tiBrief: [],
              tiTranslation: '',
              briefMode: tr.briefMode,
              missingNumbers: tr.missingNumbers,
              rejectionReasons: tr.rejectionReasons,
              translationStatus: 'rejected_unfaithful',
              modelTag: tr.modelTag,
              translatedAt: null,
              ...(isNew ? { createdAt: nowTs } : {}),
            },
            { merge: true }
          );
          if (isNew) created++;
          rejected++;
          if (logger?.warn) {
            logger.warn('Rejected unfaithful translation (not published)', {
              articleId: item.articleId,
              enTitle: item.enTitle,
              reasons: tr.rejectionReasons,
            });
          }
          continue;
        }

        await docRef.set(
          {
            ...baseDoc,
            tiTitle: tr.tiTitle,
            tiBrief: tr.tiBrief,
            tiTranslation: tr.tiTranslation,
            briefMode: tr.briefMode,
            missingNumbers: tr.missingNumbers,
            rejectionReasons: [],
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
    rejected,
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
  isNonSportsOrOpinionItem,
  hasRepeatedClauseLoop,
  detectHallucinatedCptPriors,
  verifySentenceFaithfulness,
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
