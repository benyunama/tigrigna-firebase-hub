'use strict';

/**
 * LEON FOOTBALL — Football-Only Minimal-Bandwidth Sync & Scoreboard Pipeline (`syncSportsFeed`)
 *
 * ARCHITECTURE:
 *   1. Feedly OPML Loader (`config/feeds.opml`):
 *      Reads `<outline xmlUrl="...">` entries automatically when present (skipping NFL/YouTube/
 *      podcast entries cleanly) and falls back to default verified football feeds if absent.
 *   2. Structured Scoreboard Snapshot (`apps/sports/scoreboard/latest`, $0 GPU):
 *      Pulls finished results (past 4 days) & upcoming/live fixtures (next 5 days) from
 *      `football-data.org` v4 `/v4/matches` using `FOOTBALL_DATA_API_KEY` (`X-Auth-Token`,
 *      honoring 10 req/min headers) and saves one ultra-compact Firestore doc with canonical
 *      `https://www.football-data.org/` attribution.
 *   3. Structured Match Briefs (`type: 'MATCH'`):
 *      Turns recent finished matches & key fixtures into crisp 1-headline + 2-3 sentence factual
 *      English match briefs and translates via `full100_sft_v4` with an explicit anti-invention
 *      rule (never invent stadiums, scorers, or unstated facts).
 *   4. Football RSS Briefs (`type: 'NEWS'`):
 *      Extracts 1 crisp headline + 3-4 informative plain English sentences from the RSS
 *      description, translates via `full100_sft_v4`, runs at most 1 non-blocking retry ONLY if
 *      scores/digits mismatch, and ALWAYS publishes (`translationStatus: 'done'`).
 *   5. Ultra-Compact Firestore Docs:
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
  postUpstreamCompletion,
} = require('./gateway-utils');

const MAX_NEW_ARTICLES_PER_RUN = 25;
const MAX_ALLOWED_ARTICLES_PER_RUN = 40;
const MAX_NEWS_PER_SOURCE_PER_RUN = 3;
const MAX_RSS_AGE_HOURS = 72;
const MAX_SNIPPET_CHARS = 450;
const MAX_BRIEF_CHARS = 400;
const RSS_FETCH_TIMEOUT_MS = 8000;
const FOOTBALL_DATA_TIMEOUT_MS = 12000;
const FOOTBALL_DATA_SITE_URL = 'https://www.football-data.org/';
const DEFAULT_OPML_PATH = path.resolve(__dirname, '..', 'config', 'feeds.opml');

const FOOTBALL_DATA_COMPETITIONS = [
  { code: 'PL', tag: 'PL', name: 'Premier League', url: FOOTBALL_DATA_SITE_URL },
  { code: 'CL', tag: 'UCL', name: 'Champions League', url: FOOTBALL_DATA_SITE_URL },
  { code: 'PD', tag: 'LIGA', name: 'La Liga', url: FOOTBALL_DATA_SITE_URL },
  { code: 'SA', tag: 'SERA', name: 'Serie A', url: FOOTBALL_DATA_SITE_URL },
  { code: 'BL1', tag: 'BL1', name: 'Bundesliga', url: FOOTBALL_DATA_SITE_URL },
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

// Canonical Tigrigna glossary for zero-hallucination Results & Fixtures TI/EN toggling
const FOOTBALL_TI_GLOSSARY = Object.freeze({
  leagues: Object.freeze({
    PL: { code: 'PL', en: 'Premier League', ti: 'ፕሪምየር ሊግ' },
    CL: { code: 'UCL', en: 'Champions League', ti: 'ሻምፕዮንስ ሊግ' },
    PD: { code: 'LIGA', en: 'La Liga', ti: 'ላ ሊጋ' },
    SA: { code: 'SERA', en: 'Serie A', ti: 'ሴሪ ኣ' },
    BL1: { code: 'BL1', en: 'Bundesliga', ti: 'ቡንደስሊጋ' },
    FL1: { code: 'L1', en: 'Ligue 1', ti: 'ሊግ 1' },
    ELC: { code: 'CHMP', en: 'Championship', ti: 'ቻምፕዮንሺፕ' },
    DED: { code: 'ERE', en: 'Eredivisie', ti: 'ኤረዲቪዚ' },
    PPL: { code: 'PPL', en: 'Primeira Liga', ti: 'ፕሪሜራ ሊጋ' },
    BSA: { code: 'BSA', en: 'Brasileirão', ti: 'ብራዚሌራኦ' },
    WC: { code: 'WC', en: 'World Cup', ti: 'ዋንጫ ዓለም' },
    EC: { code: 'EURO', en: 'Euro', ti: 'ዋንጫ ኤውሮጳ' },
  }),
  statuses: Object.freeze({
    FINISHED: { en: 'FT', ti: 'ውጽኢት' },
    IN_PLAY: { en: 'LIVE', ti: 'ቀጥታ' },
    PAUSED: { en: 'LIVE', ti: 'ቀጥታ' },
    TIMED: { en: 'UPCOMING', ti: 'ቀጻሊ' },
    SCHEDULED: { en: 'UPCOMING', ti: 'ቀጻሊ' },
    POSTPONED: { en: 'PPD', ti: 'ዝተሰጋገረ' },
    HT: { en: 'HT', ti: '1ይ እብረ' },
  }),
  clubs: Object.freeze({
    arsenal: 'ኣርሰናል',
    'aston villa': 'ኣስቶን ቪላ',
    bournemouth: 'ቦርንማውዝ',
    brentford: 'ብሬንትፎርድ',
    brighton: 'ብራይተን',
    'brighton hove': 'ብራይተን',
    chelsea: 'ቸልሲ',
    'crystal palace': 'ክሪስታል ፓላስ',
    everton: 'ኤቨርተን',
    fulham: 'ፉልሃም',
    ipswich: 'ኢፕስዊች',
    leicester: 'ሌስተር ሲቲ',
    liverpool: 'ሊቨርፑል',
    'man city': 'ማን ሲቲ',
    'manchester city': 'ማን ሲቲ',
    'man united': 'ማን ዩናይትድ',
    'man utd': 'ማን ዩናይትድ',
    'manchester united': 'ማን ዩናይትድ',
    newcastle: 'ኒውካስል',
    nottingham: 'ኖቲንግሃም',
    'nottm forest': 'ኖቲንግሃም',
    southampton: 'ሳውዝሃምፕተን',
    tottenham: 'ቶተንሃም',
    'west ham': 'ዌስት ሃም',
    wolves: 'ዎልቭስ',
    wolverhampton: 'ዎልቭስ',
    'real madrid': 'ሪያል ማድሪድ',
    barca: 'ባርሴሎና',
    'barça': 'ባርሴሎና',
    barcelona: 'ባርሴሎና',
    atleti: 'ኣትለቲኮ ማድሪድ',
    'atletico madrid': 'ኣትለቲኮ ማድሪድ',
    'atlético madrid': 'ኣትለቲኮ ማድሪድ',
    athletic: 'ኣትለቲክ ቢልባኦ',
    'athletic club': 'ኣትለቲክ ቢልባኦ',
    'real sociedad': 'ሪያል ሶሴዳድ',
    villarreal: 'ቪያሪያል',
    sevilla: 'ሰቪያ',
    betis: 'ሪያል ቤቲስ',
    'real betis': 'ሪያል ቤቲስ',
    valencia: 'ቫለንስያ',
    girona: 'ጂሮና',
    inter: 'ኢንተር ሚላን',
    'inter milan': 'ኢንተር ሚላን',
    milan: 'ኤሲ ሚላን',
    'ac milan': 'ኤሲ ሚላን',
    juventus: 'ጁቬንቱስ',
    napoli: 'ናፖሊ',
    roma: 'ሮማ',
    lazio: 'ላዝዮ',
    atalanta: 'ኣታላንታ',
    fiorentina: 'ፊዮረንቲና',
    bologna: 'ቦሎኛ',
    bayern: 'ባየርን ሙኒክ',
    'bayern munich': 'ባየርን ሙኒክ',
    dortmund: 'ዶርትሙንድ',
    'borussia dortmund': 'ዶርትሙንድ',
    leverkusen: 'ሌቨርኩሰን',
    'bayer leverkusen': 'ሌቨርኩሰን',
    'rb leipzig': 'ላይፕዚግ',
    leipzig: 'ላይፕዚግ',
    frankfurt: 'ፍራንክፈርት',
    stuttgart: 'ሽቱትጋርት',
    psg: 'ፒኤስጂ',
    'paris sg': 'ፒኤስጂ',
    'paris saint-germain': 'ፒኤስጂ',
    marseille: 'ማርሰይ',
    lyon: 'ሊዮን',
    monaco: 'ሞናኮ',
    lille: 'ሊል',
    benfica: 'ቤንፊካ',
    porto: 'ፖርቶ',
    'sporting cp': 'ስፖርቲንግ',
    ajax: 'ኣያክስ',
    psv: 'ፒኤስቪ',
    celtic: 'ሴልቲክ',
  }),
});

const MATCH_STRICT_TRANSLATOR_SYSTEM_PROMPT =
  'You are a formal Eritrean Tigrigna football journalist. Translate the provided football match sentence accurately into natural Eritrean Tigrigna. Preserve every team name, competition name, score, minute, and date exactly. NEVER invent stadium names, venues, scorers, managers, or any facts not explicitly present in the English input. Output only the Tigrigna translation.';

const NEWS_TRANSLATOR_SYSTEM_PROMPT =
  'You are a formal Eritrean Tigrigna football journalist. Translate the provided football news sentence accurately into natural, readable Eritrean Tigrigna. Preserve all club names, player names, scores, figures, and dates faithfully without inventing extra details. Output only the Tigrigna translation.';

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

function translateLeagueLabel(compCode, lang = 'ti') {
  const key = String(compCode || '').trim().toUpperCase();
  const entry = FOOTBALL_TI_GLOSSARY.leagues[key];
  if (!entry) return key || 'FB';
  return lang === 'ti' ? entry.ti : entry.en;
}

function translateStatusLabel(status, lang = 'ti') {
  const key = String(status || '').trim().toUpperCase();
  const entry = FOOTBALL_TI_GLOSSARY.statuses[key] || FOOTBALL_TI_GLOSSARY.statuses.SCHEDULED;
  return lang === 'ti' ? entry.ti : entry.en;
}

function translateClubName(name, lang = 'ti') {
  const raw = String(name || '').trim();
  if (!raw || lang !== 'ti') return raw;
  const norm = raw
    .toLowerCase()
    .replace(/\b(?:fc|cf|sc|ac|afc|bc|sv|tsg|vfb|vfl|1\.)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return FOOTBALL_TI_GLOSSARY.clubs[norm] || FOOTBALL_TI_GLOSSARY.clubs[raw.toLowerCase()] || raw;
}

function normalizeAttributionUrl(rawUrl, isMatch = false) {
  const s = String(rawUrl || '').trim();
  if (isMatch || !s || /^football-data:\/\//i.test(s) || /^https?:\/\/api\.football-data\.org\b/i.test(s)) {
    return FOOTBALL_DATA_SITE_URL;
  }
  return s;
}

function canonicalizeUrl(rawUrl) {
  const s = String(rawUrl || '').trim();
  if (!s) return '';
  try {
    const parsed = new URL(s);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    for (const key of [...parsed.searchParams.keys()]) {
      if (TRACKING_QUERY_PARAMS.has(key.toLowerCase())) {
        parsed.searchParams.delete(key);
      }
    }
    parsed.hash = '';
    parsed.pathname = parsed.pathname.replace(/\/+$/, '') || '/';
    return parsed.toString();
  } catch {
    return '';
  }
}

function buildArticleId(url) {
  return crypto.createHash('sha256').update(String(url || '').trim().toLowerCase()).digest('hex').slice(0, 24);
}

function decodeXmlEntities(str) {
  return String(str || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, code) => {
      const n = Number(code);
      return Number.isFinite(n) ? String.fromCodePoint(n) : '';
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const n = Number.parseInt(hex, 16);
      return Number.isFinite(n) ? String.fromCodePoint(n) : '';
    });
}

function deriveShortTag(title, url) {
  const cleanTitle = String(title || '').trim();
  // Honor explicit compact 2-5 char uppercase OPML tags (e.g. BBC, 101G, F365, FOOTY, SPIEL)
  if (/^[A-Z0-9]{2,5}$/.test(cleanTitle)) {
    return cleanTitle;
  }
  const hay = `${cleanTitle} ${url || ''}`.toLowerCase();
  if (hay.includes('bbci.co.uk') || hay.includes('bbc')) return 'BBC';
  if (hay.includes('theguardian') || hay.includes('guardian')) return 'GDN';
  if (hay.includes('skysports') || hay.includes('sky sports')) return 'SKY';
  if (hay.includes('uefa.com') || hay.includes('uefa')) return 'UEFA';
  if (hay.includes('espn')) return 'ESPN';
  if (hay.includes('france24') || hay.includes('france 24')) return 'F24';
  if (hay.includes('football-italia') || hay.includes('italia')) return 'ITA';
  if (hay.includes('transfermarkt')) return 'TMKT';
  if (hay.includes('transfermarketweb')) return 'TMW';
  if (hay.includes('football365')) return 'F365';
  if (hay.includes('101greatgoals')) return '101G';
  if (hay.includes('footyheadlines')) return 'FOOTY';
  if (hay.includes('telegraph')) return 'TEL';
  if (hay.includes('mirror')) return 'MIR';
  if (hay.includes('metro.co.uk')) return 'METRO';
  if (hay.includes('express.co.uk')) return 'EXP';
  if (hay.includes('dailystar')) return 'STAR';
  if (hay.includes('standard.co.uk')) return 'STD';
  if (hay.includes('fourfourtwo')) return '442';
  if (hay.includes('worldsoccer.com')) return 'WSOC';
  if (hay.includes('epltalk') || hay.includes('worldsoccertalk')) return 'WST';
  if (hay.includes('caughtoffside')) return 'COFF';
  if (hay.includes('soccerlens') || hay.includes('sportslens')) return 'SLENS';
  if (hay.includes('eplindex')) return 'EPLI';
  if (hay.includes('fantasyfootballscout')) return 'FFS';
  if (hay.includes('wsc.co.uk')) return 'WSC';
  if (hay.includes('thesetpieces')) return 'SETPC';
  if (hay.includes('backpagefootball')) return 'BPF';
  if (hay.includes('spielverlagerung')) return 'SPIEL';
  if (hay.includes('thisisanfield')) return 'ANF';
  if (hay.includes('therepublikofmancunia')) return 'ROM';
  if (hay.includes('twtd.co.uk')) return 'TWTD';
  if (hay.includes('dailymail')) return 'MAIL';
  const letters = cleanTitle
    .replace(/[^a-zA-Z0-9]/g, '')
    .toUpperCase()
    .slice(0, 5);
  return letters || 'NEWS';
}

/**
 * Parses an OPML XML file (e.g. Feedly export in `config/feeds.opml`) and extracts
 * clean `<outline xmlUrl="...">` football RSS/Atom subscriptions while skipping NFL,
 * YouTube video channels, podcasts, and duplicates.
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
  let work = decodeXmlEntities(rawHtml)
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ');

  // Guardian-style RSS feeds put a duplicate <ul> bullet teaser ahead of <p> paragraphs:
  // strip the leading/duplicate <ul> block when <p> paragraphs are present.
  if (/<p\b/i.test(work) && /<ul\b[\s\S]*?<\/ul>/i.test(work)) {
    work = work.replace(/<ul\b[\s\S]*?<\/ul>/gi, ' ');
  }

  // Convert block and list closing tags into sentence breaks before stripping remaining HTML
  const punctuated = work
    .replace(/<\/(?:li|p|h[1-6]|div|blockquote)>/gi, '. ')
    .replace(/<br\s*\/?>/gi, '. ')
    .replace(/<[^>]+>/g, ' ');

  const collapsed = decodeXmlEntities(punctuated)
    .replace(/\s+/g, ' ')
    .replace(/\s+([.,!?;:])/g, '$1')
    .replace(/([.!?])\s*\./g, '$1')
    .replace(/\.{2,}/g, '.')
    .replace(/^\s*[.,;:]+\s*/, '')
    .trim();

  if (collapsed.length <= maxChars) return collapsed;

  const cut = collapsed.slice(0, maxChars);
  const lastSentenceEnd = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '));
  if (lastSentenceEnd >= maxChars * 0.45) {
    return cut.slice(0, lastSentenceEnd + 1).trim();
  }
  const lastSpace = cut.lastIndexOf(' ');
  return `${(lastSpace > maxChars * 0.6 ? cut.slice(0, lastSpace) : cut).trim()}.`;
}

function extractTagContent(block, tagNames) {
  for (const tag of tagNames) {
    const escapedTag = tag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`<${escapedTag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${escapedTag}>`, 'i');
    const m = block.match(re);
    if (m && m[1] && m[1].trim()) return m[1];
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
  if (!cleaned) return null;
  const parsed = new Date(cleaned);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function scrubRssSnippetBylines(rawSnippet) {
  let out = String(rawSnippet || '').trim();
  if (!out) return '';
  out = out.replace(/\((?:Credits?|Photo|Picture|Image)\s*[.:]\s*[^)]{2,80}\)/gi, ' ');
  out = out.replace(/^By\s+[A-Z][\w'.-]+(?:\s+[A-Z][\w'.-]+){0,3}\s*[-–—:|]\s*/i, '');
  out = out.replace(/\s*The\s+post\s+[\s\S]*?\s+appeared\s+first\s+on\s+[\s\S]*$/i, '');
  out = out.replace(/\s*Read\s+more\s+at\s+[\s\S]*$/i, '');
  out = out.replace(/\s*[-–—|]\s*[A-Za-z0-9.-]+\.(?:com|co\.uk|net|org)\b\.?\s*$/i, '');
  out = out.replace(
    /(?:^|[.!?]\s+)(?:(?:France\s*24|BBC(?:\s+Sport)?|ESPN|Reuters|AFP)(?:'s|’s)?\s+(?:[A-Z][\w'.-]+\s+){1,3}(?:reports|reporting|writes|explains|looks|joins|discusses|breaks\s+down)[\s\S]*|(?:France\s*24|BBC(?:\s+Sport)?|ESPN)(?:'s|’s)?\s+[A-Z][\w'.-]+(?:\s+[A-Z][\w'.-]+){1,2}\s*[.…]*)$/i,
    (match) => (match.startsWith('.') || match.startsWith('!') || match.startsWith('?') ? match[0] : '')
  );
  out = out.replace(/\s+By\s+[A-Z][\w'.-]+(?:\s+[A-Z][\w'.-]+){0,3}\s*\.?\s*$/i, '');
  out = out.replace(/\s*Continue\s+reading\.{0,3}\s*$/i, '');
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

const MIN_RSS_BODY_CHARS = 100;
const MIN_RSS_BODY_WORDS = 15;

// Upfront clickbait / opinion / non-news / betting / promo / tabloid / non-European filters (run BEFORE LLM calls)
const NON_NEWS_TITLE_RE =
  /(?:\b(?:watch|video|opinion|comment|analysis)\s*:|\b(?:quiz|live\s*blog|live\s*updates|live\s*ticker|gossip|transfer\s*rumours?|rumour\s*mill|talking\s*points|player\s*ratings|predicted\s*xi|fpl|fantasy\s*football)\b)/i;
const BETTING_SPAM_RE =
  /(?:(?:^|\s)[+-]\d{3}\b|\b(?:betonline|draftkings|fanduel|bet365|betmgm|caesars|william\s*hill|paddy\s*power|betfair|sky\s*bet|ladbrokes|unibet|odds|moneyline|parlay|point\s*spread|betting|free\s*picks|best\s*bets|wager|bookmaker|bookmakers|accumulator)\b)/i;
const PROMO_OR_MAGAZINE_RE =
  /\b(?:in\s+this\s+issue|issue\s+\d+|magazine|podcast|podcasts|episode\s*\d*|listen\s+now|subscribe|watch\s+live|how\s+to\s+watch|tv\s+channel|live\s+stream|out\s+now)\b/i;
const TABLOID_TEASER_RE =
  /\b(?:drops\s+a\s+hint|drops\s+a\s+bombshell|breaks\s+(?:his|her|their)?\s*silence|(?:makes|made)\s+(?:a\s+)?(?:[a-z]+\s+)?admission|sends\s+(?:a\s+)?(?:[a-z]+\s+)?message|sends\s+(?:a\s+)?(?:[a-z]+\s+)?warning|opens\s+up\s+on|teases)\b/i;
const NON_EUROPEAN_LEAGUE_RE =
  /\b(?:k\s*league(?:\s*[12])?|j-?league|j1\s+league|mls|nwsl|usl|a-?league|liga\s+mx|brasileir[aã]o|indian\s+super\s+league|saudi\s+pro\s+league)\b/i;
const EUROPEAN_CONTEXT_RE =
  /\b(?:premier\s+league|champions\s+league|europa\s+league|conference\s+league|la\s+liga|serie\s+a|bundesliga|ligue\s+1|fa\s+cup|carabao\s+cup|world\s+cup|afcon|euro\s+\d{4}|arsenal|chelsea|liverpool|manchester\s+(?:united|city)|man\s+(?:utd|city)|tottenham|newcastle|aston\s+villa|real\s+madrid|barcelona|atletico\s+madrid|bayern|dortmund|juventus|inter|milan|napoli|psg)\b/i;
const QUOTE_TEASER_TITLE_RE =
  /^\s*['"‘“«]|['"‘“«][^'"’”»]{3,}['"’”»]\s*[-–—:|]|[-–—:]\s*['"‘“«][^'"’”»]{3,}['"’”»]\s*$/;
const PUBLISHER_PIPE_RE =
  /\s*\|\s*(?:BBC(?:\s+Sport)?|The\s+Guardian|Sky\s+Sports|ESPN(?:\s+FC)?|UEFA(?:\.com)?|France\s*24|Football\s+Italia|Transfermarkt|Mail\s+Online|The\s+Standard|Mirror)\s*$/i;
const COLUMNIST_BYLINE_PIPE_RE = /\s\|\s*[A-Z][a-z]+(?:\s+[A-Z][a-z'-]+){1,2}\s*$/;

/**
 * Deterministic upfront editorial filter for RSS items (runs BEFORE LLM calls).
 * Checks BOTH title and description for:
 *   - clickbait questions, quote teasers, non-news formats, columnist bylines
 *   - betting/gambling/American odds spam
 *   - magazine/podcast/watch/subscribe promos
 *   - UK tabloid teaser idioms ("drops a bombshell", "breaks silence", etc.)
 *   - non-European domestic leagues (unless tied to a European club/competition)
 *   - thin stubs (< 100 chars OR < 15 words)
 */
function isEditorialClickbaitOrFluff(rawTitle, rawSnippet) {
  const title = String(rawTitle || '').replace(/\s+/g, ' ').trim();
  const snippet = String(rawSnippet || '').replace(/\s+/g, ' ').trim();
  const combined = `${title} ${snippet}`;

  if (!title) return { reject: true, reason: 'empty_title' };
  if (title.includes('?')) return { reject: true, reason: 'question_title' };
  if (QUOTE_TEASER_TITLE_RE.test(title)) return { reject: true, reason: 'quote_teaser' };
  if (BETTING_SPAM_RE.test(combined)) return { reject: true, reason: 'betting_spam' };
  if (PROMO_OR_MAGAZINE_RE.test(combined)) return { reject: true, reason: 'promo_or_magazine' };
  if (TABLOID_TEASER_RE.test(combined)) return { reject: true, reason: 'tabloid_teaser' };
  if (NON_NEWS_TITLE_RE.test(title)) return { reject: true, reason: 'non_news_format' };

  const titleWithoutPublisher = title.replace(PUBLISHER_PIPE_RE, '').trim();
  if (COLUMNIST_BYLINE_PIPE_RE.test(titleWithoutPublisher)) {
    return { reject: true, reason: 'columnist_byline' };
  }

  if (NON_EUROPEAN_LEAGUE_RE.test(combined)) {
    const isSaudiWithEuro = /\bsaudi\s+pro\s+league\b/i.test(combined) && EUROPEAN_CONTEXT_RE.test(combined);
    if (!isSaudiWithEuro) {
      return { reject: true, reason: 'non_european_league' };
    }
  }

  const wordCount = snippet.split(/\s+/).filter(Boolean).length;
  if (snippet.length < MIN_RSS_BODY_CHARS || wordCount < MIN_RSS_BODY_WORDS) {
    return { reject: true, reason: 'short_description' };
  }

  return { reject: false, reason: 'ok' };
}

const DEPENDENT_SUBJECT_START_RE =
  /^(?:(?:The\s+)?(?:Striker|Forward|Winger|Midfielder|Defender|Goalkeeper|Keeper|Manager|Boss|Coach|Captain|Player|Star|Teenager|Club|Side|Team|Hosts|Visitors|Champions|Leaders)\b|(?:He|She|They|His|Her|Their|It|Its|This|That)\b)/i;

const TITLE_NON_ENTITY_CAPS = new Set([
  'the', 'a', 'an', 'and', 'but', 'for', 'with', 'from', 'into', 'onto', 'over', 'under', 'after', 'before',
  'how', 'why', 'what', 'when', 'where', 'who', 'new', 'old', 'big', 'top', 'all', 'not', 'now', 'out', 'off',
  'two', 'three', 'four', 'five', 'six', 'first', 'second', 'third', 'last', 'next', 'more', 'most', 'only',
  'latest', 'report', 'breaking', 'exclusive', 'update', 'news', 'transfer', 'transfers', 'football', 'soccer',
  'league', 'cup', 'match', 'game', 'win', 'wins', 'draw', 'draws', 'loss', 'defeat', 'victory', 'goal', 'goals',
  'former', 'boss', 'manager', 'coach', 'striker', 'forward', 'midfielder', 'defender', 'keeper', 'goalkeeper',
  'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday',
  'january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december',
]);

function extractTitleProperNouns(cleanTitle) {
  const cleaned = String(cleanTitle || '').replace(PUBLISHER_PIPE_RE, '').trim();
  if (!cleaned) return [];
  const tokens = cleaned.match(/\b(?:[A-Z]{2,6}|[A-Z][a-zA-Z'’-]{2,})\b/g) || [];
  const seen = new Set();
  const entities = [];
  for (const raw of tokens) {
    const base = raw.replace(/(?:'s|’s)$/i, '');
    const lower = base.toLowerCase();
    if (base.length < 2 || TITLE_NON_ENTITY_CAPS.has(lower) || seen.has(lower)) continue;
    seen.add(lower);
    entities.push(base);
  }
  return entities;
}

/**
 * Determines whether a passing NEWS brief needs the cleaned RSS `<title>` prepended inline
 * as a factual context lead (`Lead: Body` / `Lead፡ Body`):
 *   - Skips when `enBody` already starts with or closely duplicates the title.
 *   - Prepends when: (a) `enBody` is missing key proper nouns from `<title>`, OR
 *     (b) `enBody` opens with a dependent/generic subject (`Striker`, `Manager`, `He`, `The club`, etc.), OR
 *     (c) `enBody` is a short single-sentence standfirst (< 140 chars).
 */
const TITLE_CASE_COMMON_WORDS = new Set([
  'starts', 'start', 'scores', 'score', 'scored', 'signs', 'sign', 'signed', 'wins', 'win', 'won',
  'beats', 'beat', 'joins', 'join', 'joined', 'leaves', 'leave', 'left', 'returns', 'return',
  'opens', 'open', 'faces', 'face', 'targets', 'target', 'agrees', 'agree', 'confirms', 'confirm',
  'reveals', 'reveal', 'names', 'name', 'seals', 'seal', 'drops', 'drop', 'hits', 'hit', 'extends',
  'extend', 'claims', 'claim', 'makes', 'make', 'takes', 'take', 'sets', 'set', 'plans', 'plan',
  'eyes', 'backs', 'warns', 'praises', 'slams', 'insists', 'admits', 'rules', 'misses', 'returns',
  'leads', 'guides', 'pushes', 'seeks', 'wants', 'needs', 'keeps', 'holds', 'draws', 'loses', 'falls',
  'against', 'after', 'before', 'with', 'from', 'into', 'onto', 'over', 'under', 'amid', 'ahead',
  'during', 'despite', 'without', 'through', 'between', 'for', 'and', 'but', 'nor', 'yet', 'the',
  'in', 'on', 'at', 'to', 'of', 'by', 'as', 'is', 'are', 'was', 'were', 'be', 'been', 'will', 'can',
  'may', 'could', 'would', 'should', 'exit', 'deal', 'move', 'bid', 'talks', 'injury', 'update',
  'clash', 'derby', 'final', 'title', 'race', 'victory', 'defeat', 'draw', 'goal', 'goals', 'brace',
  'hat-trick', 'transfer', 'loan', 'contract', 'return', 'boost', 'blow', 'fear', 'fears', 'doubt',
  'home', 'away', 'first', 'second', 'third', 'new', 'late', 'early', 'big', 'top', 'key', 'star',
  'striker', 'forward', 'midfielder', 'defender', 'goalkeeper', 'keeper', 'manager', 'coach', 'boss',
]);

/**
 * Converts Title-Case headline verbs/connectors (e.g. "Gordon Starts Against Chelsea") into
 * natural sentence casing ("Gordon starts against Chelsea") so `full100_sft_v4` does not
 * mistake capitalized verbs for two-word proper names.
 */
function normalizeLeadCasing(rawLead) {
  const s = String(rawLead || '').replace(/\s+/g, ' ').trim();
  if (!s) return '';
  const words = s.split(' ');
  const contentWords = words.filter((w) => w.replace(/[^A-Za-z]/g, '').length >= 4);
  const capCount = contentWords.filter((w) => /^[A-Z][a-z]/.test(w)).length;
  const isTitleCase = contentWords.length >= 3 && capCount / contentWords.length >= 0.6;
  if (!isTitleCase) return s;

  return words
    .map((w, idx) => {
      if (idx === 0) return w;
      const bare = w.replace(/^[^A-Za-z]+|[^A-Za-z-]+$/g, '').toLowerCase();
      if (TITLE_CASE_COMMON_WORDS.has(bare) && /^[A-Z][a-z]/.test(w)) {
        return w.charAt(0).toLowerCase() + w.slice(1);
      }
      return w;
    })
    .join(' ');
}

function stripModelLabelPrefix(text) {
  return String(text || '')
    .replace(/^(?:\*{0,2})?(?:Topic|Headline|Title|Lead|ኣርእስቲ)\s*[:፡-]\s*(?:\*{0,2})?/i, '')
    .trim();
}

function needsInlineLead(rawTitle, enBody) {
  const rawClean = cleanHeadlineForTranslation(String(rawTitle || '').replace(PUBLISHER_PIPE_RE, '').replace(/\s+/g, ' ').trim())
    .replace(/[.…]+$/, '')
    .trim();
  const title = normalizeLeadCasing(rawClean);
  const body = String(enBody || '').replace(/\s+/g, ' ').trim();
  if (!title || !body) return { prepend: false, reason: 'empty', cleanTitle: title, missingEntities: [] };

  const normTitle = title.toLowerCase();
  const normBody = body.toLowerCase();
  if (normBody.startsWith(normTitle) || titleJaccardOverlap(title, body.slice(0, title.length + 60)) >= 0.72) {
    return { prepend: false, reason: 'already_present', cleanTitle: title, missingEntities: [] };
  }

  if (DEPENDENT_SUBJECT_START_RE.test(body)) {
    return { prepend: true, reason: 'dependent_subject', cleanTitle: title, missingEntities: [] };
  }

  const entities = extractTitleProperNouns(title);
  const missingEntities = entities.filter((ent) => !normBody.includes(ent.toLowerCase()));
  if (missingEntities.length > 0) {
    return { prepend: true, reason: 'missing_entities', cleanTitle: title, missingEntities };
  }

  if (body.length < 140 && splitIntoSentences(body).length <= 1) {
    return { prepend: true, reason: 'short_standfirst', cleanTitle: title, missingEntities: [] };
  }

  return { prepend: false, reason: 'self_contained', cleanTitle: title, missingEntities: [] };
}

/**
 * Builds a single cohesive 2-3 sentence factual English brief (~400 chars max) directly
 * from the cleaned RSS description/body (never copying clickbait headline phrasing).
 */
function summarizeEnglishForTranslation(rawTitle, rawSnippet, { maxSentences = 3, maxChars = MAX_BRIEF_CHARS } = {}) {
  const headline = cleanHeadlineForTranslation(String(rawTitle || '').replace(/\s+/g, ' ').trim())
    .replace(/[.…]+$/, '')
    .trim();
  const cleanSnippet = scrubRssSnippetBylines(String(rawSnippet || '').replace(/\s+/g, ' ').trim());

  const splitLongClause = (sent) => {
    const clean = String(sent || '').trim();
    if (!clean) return [];
    const words = clean.split(/\s+/).filter(Boolean);
    if (words.length <= 28) return [/[.!?]$/.test(clean) ? clean : `${clean}.`];
    const semiParts = clean
      .split(/\s*[;:]\s+/)
      .map((p) => p.trim())
      .filter((p) => p.split(/\s+/).length >= 5);
    if (semiParts.length >= 2) {
      return semiParts.slice(0, 2).map((p) => (/[.!?]$/.test(p) ? p : `${p}.`));
    }
    const midBreak = clean.match(/^(.{45,170}?)(?:,\s+(?:and|but|while|as)\s+|\s+after\s+)(.{30,})$/i);
    if (midBreak) {
      const a = midBreak[1].trim().replace(/[,;]+$/, '');
      const bRaw = midBreak[2].trim();
      const b = bRaw.charAt(0).toUpperCase() + bRaw.slice(1);
      return [/[.!?]$/.test(a) ? a : `${a}.`, /[.!?]$/.test(b) ? b : `${b}.`];
    }
    return [/[.!?]$/.test(clean) ? clean : `${clean}.`];
  };

  const baseSents = splitIntoSentences(cleanSnippet || headline);
  const expanded = [];
  for (const s of baseSents) {
    for (const part of splitLongClause(s)) {
      if (part && !expanded.includes(part)) expanded.push(part);
    }
  }

  const lines = [];
  let charCount = 0;
  for (const sent of expanded) {
    if (lines.length >= maxSentences) break;
    const nextLen = charCount + (lines.length > 0 ? 1 : 0) + sent.length;
    if (lines.length > 0 && nextLen > maxChars) break;
    lines.push(sent);
    charCount = nextLen;
  }

  if (lines.length === 0 && cleanSnippet) {
    lines.push(/[.!?]$/.test(cleanSnippet) ? cleanSnippet : `${cleanSnippet}.`);
  }

  const enBody = lines.join(' ');
  return { headline, lines, enBody, enSummary: enBody };
}

function formatHumanUtcDate(utcIso) {
  const d = new Date(String(utcIso || ''));
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getUTCDate()} ${MONTH_NAMES_EN[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

function formatIsoDayOffset(baseDate, offsetDays) {
  const d = new Date(baseDate.getTime());
  d.setUTCDate(d.getUTCDate() + offsetDays);
  return d.toISOString().slice(0, 10);
}

/**
 * Shared rate-limit-aware `football-data.org` v4 JSON fetcher (10 req/min free tier).
 */
async function fetchFootballDataJson(url, { apiKey, label = 'football-data', fetchImpl = fetch, sleepImpl = defaultSleep, timeoutMs = FOOTBALL_DATA_TIMEOUT_MS, logger = console }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    let res = await fetchImpl(url, {
      method: 'GET',
      headers: { 'X-Auth-Token': apiKey, Accept: 'application/json' },
      signal: controller.signal,
    });

    const availHeader =
      res.headers && typeof res.headers.get === 'function' ? res.headers.get('x-requests-available-minute') : null;
    const resetHeader =
      res.headers && typeof res.headers.get === 'function' ? res.headers.get('x-requestcounter-reset') : null;

    if (res.status === 429) {
      const waitSec = Math.min(65, Math.max(5, Number(resetHeader) || 15));
      if (logger?.warn) {
        logger.warn('football-data.org 429 rate-limit backoff', { label, waitSec });
      }
      await sleepImpl(waitSec * 1000);
      res = await fetchImpl(url, {
        method: 'GET',
        headers: { 'X-Auth-Token': apiKey, Accept: 'application/json' },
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
}

/**
 * Normalizes a raw `football-data.org` v4 match object into a minimal scoreboard entry.
 */
function normalizeScoreboardMatch(match) {
  const home = String(match?.homeTeam?.shortName || match?.homeTeam?.tla || match?.homeTeam?.name || '').trim();
  const away = String(match?.awayTeam?.shortName || match?.awayTeam?.tla || match?.awayTeam?.name || '').trim();
  if (!home || !away) return null;

  const comp = String(match?.competition?.code || 'FB').trim().toUpperCase();
  const ft = match?.score?.fullTime || {};
  const ht = match?.score?.halfTime || {};
  const status = String(match?.status || 'SCHEDULED').trim().toUpperCase();

  return {
    id: Number(match?.id) || 0,
    comp,
    utcDate: String(match?.utcDate || '').trim(),
    status,
    matchday: match?.matchday ? Number(match.matchday) : null,
    home,
    away,
    homeScore: typeof ft.home === 'number' ? ft.home : null,
    awayScore: typeof ft.away === 'number' ? ft.away : null,
    htHome: typeof ht.home === 'number' ? ht.home : null,
    htAway: typeof ht.away === 'number' ? ht.away : null,
  };
}

/**
 * Fetches structured Results (past 4 days FINISHED) and Fixtures (next 5 days
 * TIMED/SCHEDULED/IN_PLAY/PAUSED) from `football-data.org` `/v4/matches` ($0 GPU).
 */
async function fetchScoreboardSnapshot({
  apiKey,
  now = new Date(),
  fetchImpl = fetch,
  sleepImpl = defaultSleep,
  timeoutMs = FOOTBALL_DATA_TIMEOUT_MS,
  logger = console,
} = {}) {
  const token = String(apiKey || '').trim();
  if (!token) {
    return { ok: false, reason: 'no_api_key', snapshot: null, errors: [], requestsMade: 0 };
  }

  const today = formatIsoDayOffset(now, 0);
  const past4 = formatIsoDayOffset(now, -4);
  const next5 = formatIsoDayOffset(now, 5);
  const errors = [];
  let requestsMade = 0;

  let rawResults = [];
  let rawFixtures = [];

  try {
    requestsMade++;
    const resJson = await fetchFootballDataJson(
      `https://api.football-data.org/v4/matches?dateFrom=${past4}&dateTo=${today}&status=FINISHED`,
      { apiKey: token, label: 'scoreboard:FINISHED', fetchImpl, sleepImpl, timeoutMs, logger }
    );
    rawResults = Array.isArray(resJson?.matches) ? resJson.matches : [];
  } catch (err) {
    errors.push({ feed: 'football-data:scoreboard:results', error: err?.message || String(err) });
    if (logger?.warn) {
      logger.warn('football-data scoreboard results warning', { error: err?.message || String(err) });
    }
  }

  try {
    requestsMade++;
    const fixJson = await fetchFootballDataJson(
      `https://api.football-data.org/v4/matches?dateFrom=${today}&dateTo=${next5}`,
      { apiKey: token, label: 'scoreboard:FIXTURES', fetchImpl, sleepImpl, timeoutMs, logger }
    );
    rawFixtures = Array.isArray(fixJson?.matches) ? fixJson.matches : [];
  } catch (err) {
    errors.push({ feed: 'football-data:scoreboard:fixtures', error: err?.message || String(err) });
    if (logger?.warn) {
      logger.warn('football-data scoreboard fixtures warning', { error: err?.message || String(err) });
    }
  }

  const liveOrUpcoming = new Set(['IN_PLAY', 'PAUSED', 'TIMED', 'SCHEDULED']);
  const seenRes = new Set();
  const results = [];
  for (const m of rawResults) {
    const norm = normalizeScoreboardMatch(m);
    if (!norm || norm.status !== 'FINISHED') continue;
    if (norm.id && seenRes.has(norm.id)) continue;
    if (norm.id) seenRes.add(norm.id);
    results.push(norm);
  }
  results.sort((a, b) => String(b.utcDate).localeCompare(String(a.utcDate)));

  const seenFix = new Set();
  const fixtures = [];
  for (const m of rawFixtures) {
    const norm = normalizeScoreboardMatch(m);
    if (!norm || !liveOrUpcoming.has(norm.status)) continue;
    if (norm.id && seenFix.has(norm.id)) continue;
    if (norm.id) seenFix.add(norm.id);
    fixtures.push(norm);
  }
  const isLiveStatus = (st) => st === 'IN_PLAY' || st === 'PAUSED';
  fixtures.sort((a, b) => {
    const aLive = isLiveStatus(a.status) ? 0 : 1;
    const bLive = isLiveStatus(b.status) ? 0 : 1;
    if (aLive !== bLive) return aLive - bLive;
    return String(a.utcDate).localeCompare(String(b.utcDate));
  });

  const snapshot = {
    updatedAt: now.toISOString(),
    sourceUrl: FOOTBALL_DATA_SITE_URL,
    results: results.slice(0, 60),
    fixtures: fixtures.slice(0, 60),
  };

  return { ok: true, snapshot, rawResults, rawFixtures, errors, requestsMade };
}

async function syncScoreboardSnapshot({
  db,
  TimestampClass,
  apiKey,
  now = new Date(),
  fetchImpl = fetch,
  sleepImpl = defaultSleep,
  timeoutMs = FOOTBALL_DATA_TIMEOUT_MS,
  logger = console,
} = {}) {
  const res = await fetchScoreboardSnapshot({ apiKey, now, fetchImpl, sleepImpl, timeoutMs, logger });
  if (!res.ok || !res.snapshot) {
    return {
      ok: false,
      written: false,
      resultsCount: 0,
      fixturesCount: 0,
      bytes: 0,
      errors: res.errors || [],
    };
  }

  const payload = {
    updatedAt: TimestampClass ? TimestampClass.fromDate(now) : res.snapshot.updatedAt,
    sourceUrl: FOOTBALL_DATA_SITE_URL,
    results: res.snapshot.results,
    fixtures: res.snapshot.fixtures,
  };
  const bytes = Buffer.byteLength(JSON.stringify(res.snapshot), 'utf8');

  if (db) {
    await db.collection('apps').doc('sports').collection('scoreboard').doc('latest').set(payload);
  }

  return {
    ok: true,
    written: Boolean(db),
    resultsCount: res.snapshot.results.length,
    fixturesCount: res.snapshot.fixtures.length,
    bytes,
    errors: res.errors,
    snapshot: res.snapshot,
    rawResults: res.rawResults || [],
    rawFixtures: res.rawFixtures || [],
  };
}

/**
 * Turns a `football-data.org` v4 match into a factual 2-3 sentence English brief
 * (`type: 'MATCH'`) with attribution strictly to `https://www.football-data.org/`.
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
        lines.push(`Goalscorers were ${scorers.join(', ')}.`);
      }
    }
    if (typeof ht.home === 'number' && typeof ht.away === 'number') {
      lines.push(`The halftime score was ${home} ${ht.home}-${ht.away} ${away}.`);
    }
    if (lines.length < 3) {
      lines.push(
        ft.home === ft.away
          ? `Both teams took one point in ${compName}${matchday ? ` Matchday ${matchday}` : ''}.`
          : `${ft.home > ft.away ? home : away} earned three points in ${compName}${matchday ? ` Matchday ${matchday}` : ''}.`
      );
    }
  } else {
    enTitle = `${home} host ${away} in ${compName}${matchday ? ` Matchday ${matchday}` : ''}`;
    lines.push(
      `${home} face ${away} in ${compName}${matchday ? ` Matchday ${matchday}` : ''}${dateStr ? ` on ${dateStr}` : ''}${timeStr ? ` at ${timeStr} UTC` : ''}.`
    );
    lines.push(`${home} are the home side against ${away} in this scheduled ${compName} fixture.`);
    if (matchday) {
      lines.push(`This match is part of ${compName} Matchday ${matchday}.`);
    }
  }

  const finalLines = lines.slice(0, 3);
  const enBody = finalLines.join(' ');
  const canonicalIdUrl = `football-data://${compCode}/${match.id || `${isoDay}-${home}-${away}`}`;
  return {
    articleId: buildArticleId(canonicalIdUrl),
    type: 'MATCH',
    tag,
    src: compName,
    url: FOOTBALL_DATA_SITE_URL,
    publishedAt: validPubDate,
    enTitle,
    enBody,
    enSummary: enBody,
    summaryLines: finalLines,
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

  for (const comp of competitions) {
    try {
      requestsMade++;
      const finJson = await fetchFootballDataJson(
        `https://api.football-data.org/v4/competitions/${encodeURIComponent(comp.code)}/matches?status=FINISHED`,
        { apiKey: token, label: `${comp.code}:FINISHED`, fetchImpl, sleepImpl, timeoutMs, logger }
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
      requestsMade++;
      const schJson = await fetchFootballDataJson(
        `https://api.football-data.org/v4/competitions/${encodeURIComponent(comp.code)}/matches?status=SCHEDULED`,
        { apiKey: token, label: `${comp.code}:SCHEDULED`, fetchImpl, sleepImpl, timeoutMs, logger }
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

function parseRssXml(xmlString, feedMeta, { now = new Date(), maxAgeHours = MAX_RSS_AGE_HOURS } = {}) {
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
  const nowMs = now instanceof Date ? now.getTime() : Date.now();
  const maxAgeMs = Math.max(1, Number(maxAgeHours) || MAX_RSS_AGE_HOURS) * 3600 * 1000;

  for (const block of blocks) {
    const rawTitle = extractTagContent(block, ['title']);
    const rawDesc = extractTagContent(block, ['description', 'summary']);
    const rawEncoded = extractTagContent(block, ['content:encoded', 'content']);
    const descClean = scrubRssSnippetBylines(stripHtmlToSnippet(rawDesc, MAX_SNIPPET_CHARS));
    const encodedClean = scrubRssSnippetBylines(stripHtmlToSnippet(rawEncoded, MAX_SNIPPET_CHARS));
    const enSnippet = encodedClean.length > descClean.length + 40 ? encodedClean : descClean;

    const rawDate = extractTagContent(block, ['pubDate', 'published', 'updated', 'dc:date']);
    const rawLink = extractAtomLink(block) || extractTagContent(block, ['guid']);

    const enTitle = scrubRssSnippetBylines(stripHtmlToSnippet(rawTitle, 220)).replace(/\.$/, '').trim();
    const url = canonicalizeUrl(rawLink);

    if (!enTitle || !url) continue;

    // Strict 72-hour freshness cutoff (drop missing/unparseable or stale dates)
    const publishedAt = parsePubDate(rawDate);
    if (!publishedAt) continue;
    if (nowMs - publishedAt.getTime() > maxAgeMs) continue;

    if (feedMeta.footballOnly && !isFootballStory(enTitle, enSnippet)) continue;

    // Upfront clickbait / betting / promo / tabloid / non-European / thin-body filter
    const editorialCheck = isEditorialClickbaitOrFluff(enTitle, enSnippet);
    if (editorialCheck.reject) continue;

    const articleId = buildArticleId(url);
    if (seenIds.has(articleId)) continue;
    seenIds.add(articleId);

    const summarized = summarizeEnglishForTranslation(enTitle, enSnippet, { maxSentences: 3 });
    const leadCheck = needsInlineLead(enTitle, summarized.enBody);
    const inlineLead = leadCheck.prepend ? leadCheck.cleanTitle : '';
    const fullEnBody = inlineLead ? `${inlineLead}: ${summarized.enBody}` : summarized.enBody;

    items.push({
      articleId,
      type: 'NEWS',
      tag,
      src: feedMeta.sourceName || tag,
      url,
      publishedAt,
      enTitle: summarized.headline || enTitle,
      inlineLead,
      enBody: fullEnBody,
      enSummary: fullEnBody,
      summaryLines: summarized.lines,
    });
  }

  return items;
}

async function fetchRssFeedItems(feedMeta, { fetchImpl = fetch, timeoutMs = RSS_FETCH_TIMEOUT_MS, now = new Date() } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(feedMeta.url, {
      method: 'GET',
      headers: {
        'User-Agent': 'LEON-Football/2.1 (+https://leonfootball.web.app)',
        Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml',
      },
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`RSS HTTP ${res.status} for ${feedMeta.sourceName}`);
    const xml = await res.text();
    return parseRssXml(xml, feedMeta, { now });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Fair round-robin candidate selector with per-source cap (`maxPerSource = 3` default):
 *   - Groups NEWS items by source (`tag`/`src`), sorts each source newest-first, and rotates
 *     1 item per source per round so high-volume outlets cannot crowd out smaller Feedly feeds.
 *   - Interleaves structured `MATCH` items with round-robin `NEWS` items while deduplicating
 *     near-identical stories (`titleJaccardOverlap >= 0.50`) across all sources.
 */
function selectWireCandidates(items, { jaccardThreshold = 0.5, maxPerSource = MAX_NEWS_PER_SOURCE_PER_RUN } = {}) {
  const matches = [];
  const newsBySource = new Map();

  for (const it of items) {
    if (it.type === 'MATCH') {
      matches.push(it);
    } else {
      const srcKey = String(it.tag || it.src || 'NEWS').toUpperCase();
      if (!newsBySource.has(srcKey)) newsBySource.set(srcKey, []);
      newsBySource.get(srcKey).push(it);
    }
  }

  const byNewest = (a, b) => b.publishedAt.getTime() - a.publishedAt.getTime();
  matches.sort(byNewest);

  const sourceQueues = [];
  for (const [srcKey, list] of newsBySource.entries()) {
    list.sort(byNewest);
    sourceQueues.push({ srcKey, list, idx: 0, taken: 0, newestMs: list[0] ? list[0].publishedAt.getTime() : 0 });
  }
  sourceQueues.sort((a, b) => b.newestMs - a.newestMs);

  const selected = [];
  const isDup = (cand) => selected.some((k) => titleJaccardOverlap(k.enTitle, cand.enTitle) >= jaccardThreshold);

  // Build fair round-robin NEWS stream capped at `maxPerSource` per outlet
  const fairNews = [];
  let roundProgressed = true;
  while (roundProgressed) {
    roundProgressed = false;
    for (const q of sourceQueues) {
      if (q.taken >= maxPerSource) continue;
      while (q.idx < q.list.length) {
        const cand = q.list[q.idx++];
        const dupInNews = fairNews.some((k) => titleJaccardOverlap(k.enTitle, cand.enTitle) >= jaccardThreshold);
        if (!dupInNews) {
          fairNews.push(cand);
          q.taken++;
          roundProgressed = true;
          break;
        }
      }
    }
  }

  // Interleave MATCH and fair round-robin NEWS items cleanly (1 MATCH : 2 NEWS ratio so Feedly shines)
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
    if (take(fairNews, false)) progressed = true;
    if (take(fairNews, false)) progressed = true;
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

const SOURCE_ERITREA_ALLOW_RE = /\b(?:eritrea|eritrean|eritreans|asmara|biniam)\b/i;
const CPT_PRIOR_LEAK_TOKENS = Object.freeze([
  'ኤርትራ',
  'ኤርትራዊ',
  'ኤርትራውያን',
  'ኣስመራ',
  'ቢንያም',
  'ኤሪቴል',
  'ባይክ ኤይድ',
]);

/**
 * Surgical per-sentence CPT-prior guard: if the English source does not mention Eritrea,
 * Asmara, or Biniam, flags unmentioned Stage-1 CPT prior tokens in a translated Tigrigna sentence.
 */
function checkCptPriorLeak(sourceEn, tiSentence) {
  const src = String(sourceEn || '');
  const ti = String(tiSentence || '');
  if (!ti || SOURCE_ERITREA_ALLOW_RE.test(src)) {
    return { leaked: false, matchedTokens: [] };
  }
  const matchedTokens = CPT_PRIOR_LEAK_TOKENS.filter((tok) => ti.includes(tok));
  return { leaked: matchedTokens.length > 0, matchedTokens };
}

function ensureGeezSentenceEnd(tiSentence) {
  let s = stripModelLabelPrefix(String(tiSentence || '').replace(/\s+/g, ' ').trim());
  if (!s) return '';
  if (hasSufficientGeez(s)) {
    s = s.replace(/\.+$/, '').trim();
    if (!/[።፧?!]$/.test(s)) {
      s = `${s}።`;
    }
  }
  return s;
}

/**
 * Translates a single cohesive 2-3 sentence football content block (`tiBody` / `tiSummary`)
 * sentence-by-sentence via `full100_sft_v4` — NO separate clickbait headline call.
 * Applies:
 *   - Per-sentence surgical CPT-prior guard (1 targeted retry; drops only that sentence if it
 *     still leaks an unmentioned Eritrea prior while keeping remaining clean sentences).
 *   - Lightweight non-blocking 1-shot retry if scores/digits mismatch.
 *   - Clean Ge'ez sentence-ending punctuation (`።`).
 */
async function translateWireItem(item, { completionsUrl, apiKey, modelTag, timeoutMs, callUpstream = postUpstreamCompletion }) {
  const isMatch = item.type === 'MATCH';
  const summaryLines =
    Array.isArray(item.summaryLines) && item.summaryLines.length > 0
      ? item.summaryLines.slice(0, 3)
      : summarizeEnglishForTranslation(item.enTitle, item.enBody || item.enSummary || item.enTitle, { maxSentences: 3 }).lines;
  const systemPrompt = isMatch ? MATCH_STRICT_TRANSLATOR_SYSTEM_PROMPT : NEWS_TRANSLATOR_SYSTEM_PROMPT;

  let servedModel = modelTag;
  const callTranslate = async (userContent, maxTokens = 200) => {
    const payload = {
      model: modelTag,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userContent },
      ],
      temperature: 0.0,
      max_tokens: maxTokens,
      repetition_penalty: 1.05,
    };
    const res = await callUpstream({ completionsUrl, apiKey, payload, timeoutMs });
    if (res?.model) servedModel = res.model;
    return String(res?.reply || '').trim();
  };

  let retryTriggered = false;
  let droppedPriorSentences = 0;
  const finalLines = [];
  const keptEnLines = [];

  for (const srcLine of summaryLines) {
    const lineInstruction = isMatch
      ? `Translate this football match sentence accurately into Eritrean Tigrigna. Do NOT invent stadium names, venues, scorers, or any facts not stated below:\n\n${srcLine}`
      : `Translate this football news sentence accurately into natural Eritrean Tigrigna:\n\n${srcLine}`;
    let best = await callTranslate(lineInstruction, 200);

    // 1. Surgical per-sentence CPT-prior guard (1 retry, then drop ONLY that sentence if still leaked)
    const prior1 = checkCptPriorLeak(srcLine, best);
    if (prior1.leaked) {
      retryTriggered = true;
      const rPrior = await callTranslate(
        `Translate ONLY the exact facts in the English sentence below literally into Eritrean Tigrigna. Do NOT mention Eritrea, Asmara, Biniam, or any unmentioned country or competition. Output only the Tigrigna translation:\n\n${srcLine}`,
        200
      );
      const prior2 = checkCptPriorLeak(srcLine, rPrior);
      if (rPrior && hasSufficientGeez(rPrior) && !prior2.leaked) {
        best = rPrior;
      } else {
        droppedPriorSentences++;
        continue;
      }
    }

    // 2. Non-blocking 1-shot score/digit guard (never accept a retry that introduces a CPT prior)
    const g1 = checkScoreGuard(srcLine, best);
    if (g1.needsRetry) {
      retryTriggered = true;
      const rTi = await callTranslate(
        `Translate this football sentence accurately into Tigrigna, keeping every score and number exact and inventing nothing:\n\n${srcLine}`,
        200
      );
      if (
        rTi &&
        hasSufficientGeez(rTi) &&
        !checkCptPriorLeak(srcLine, rTi).leaked &&
        checkScoreGuard(srcLine, rTi).mismatchCount < g1.mismatchCount
      ) {
        best = rTi;
      }
    }

    const formatted = ensureGeezSentenceEnd(best);
    if (formatted) {
      finalLines.push(formatted);
      keptEnLines.push(srcLine);
    }
  }

  const tiLinesText = finalLines.join(' ').trim();
  const enLinesText = (keptEnLines.length > 0 ? keptEnLines : summaryLines).join(' ').trim();

  // Optional inline context lead for NEWS items whose description lacked named subject/context
  let cleanTiLead = '';
  let cleanEnLead = '';
  const rawInlineLead = !isMatch ? normalizeLeadCasing(String(item.inlineLead || '').trim()) : '';
  if (rawInlineLead && tiLinesText) {
    const punctuatedLead = /[.!?]$/.test(rawInlineLead) ? rawInlineLead : `${rawInlineLead}.`;
    let tiLead = await callTranslate(
      `Translate this short football news lead accurately into natural Eritrean Tigrigna. Output only Ge'ez script:\n\n${punctuatedLead}`,
      140
    );
    if (!hasSufficientGeez(tiLead)) {
      retryTriggered = true;
      const retryGeezLead = await callTranslate(
        `Translate this English football news lead into Tigrigna only. Output strictly in Ge'ez script:\n\n${punctuatedLead}`,
        140
      );
      if (hasSufficientGeez(retryGeezLead)) tiLead = retryGeezLead;
    }

    const leadPrior1 = checkCptPriorLeak(punctuatedLead, tiLead);
    if (leadPrior1.leaked) {
      retryTriggered = true;
      const rLeadPrior = await callTranslate(
        `Translate ONLY the exact facts in the English lead below literally into Eritrean Tigrigna. Do NOT mention Eritrea, Asmara, Biniam, or any unmentioned country or competition. Output only the Tigrigna translation:\n\n${punctuatedLead}`,
        140
      );
      if (rLeadPrior && hasSufficientGeez(rLeadPrior) && !checkCptPriorLeak(punctuatedLead, rLeadPrior).leaked) {
        tiLead = rLeadPrior;
      } else {
        tiLead = '';
        droppedPriorSentences++;
      }
    }

    if (tiLead && hasSufficientGeez(tiLead)) {
      const leadScore = checkScoreGuard(punctuatedLead, tiLead);
      if (leadScore.needsRetry) {
        retryTriggered = true;
        const rLeadScore = await callTranslate(
          `Translate this football lead accurately into Tigrigna, keeping every score and number exact and inventing nothing:\n\n${punctuatedLead}`,
          140
        );
        if (
          rLeadScore &&
          hasSufficientGeez(rLeadScore) &&
          !checkCptPriorLeak(punctuatedLead, rLeadScore).leaked &&
          checkScoreGuard(punctuatedLead, rLeadScore).mismatchCount < leadScore.mismatchCount
        ) {
          tiLead = rLeadScore;
        }
      }
      cleanTiLead = stripModelLabelPrefix(tiLead).replace(/[።.:\s]+$/, '').trim();
      cleanEnLead = normalizeLeadCasing(rawInlineLead).replace(/[.:\s]+$/, '').trim();
    }
  }

  const tiBody = cleanTiLead ? `${cleanTiLead}፡ ${tiLinesText}` : tiLinesText;
  const enBody = cleanEnLead ? `${cleanEnLead}: ${enLinesText}` : enLinesText;

  return {
    tiBody,
    tiSummary: tiBody,
    enBody,
    enSummary: enBody,
    retryTriggered,
    droppedPriorSentences,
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
 * Main LEON Football Sync Orchestrator:
 *   1. Scoreboard snapshot (`apps/sports/scoreboard/latest`, $0 GPU)
 *   2. Structured `football-data.org` match briefs (`type: 'MATCH'`)
 *   3. Feedly OPML football RSS briefs (`type: 'NEWS'`)
 *   4. Zero-drop translation & compact Firestore persistence
 */
async function runSportsFeedSync({
  db,
  TimestampClass,
  env = process.env,
  feeds,
  opmlPath = DEFAULT_OPML_PATH,
  competitions = FOOTBALL_DATA_COMPETITIONS,
  maxArticles = MAX_NEW_ARTICLES_PER_RUN,
  now = new Date(),
  fetchImpl = fetch,
  sleepImpl = defaultSleep,
  callUpstream,
  logger = console,
}) {
  const activeFeeds = Array.isArray(feeds) ? feeds : loadConfiguredFeeds(opmlPath);
  const { endpointBase, apiKey, modelTag, timeoutMs } = resolveRuntimeConfig(env);
  const completionsUrl = endpointBase ? buildCompletionsUrl(endpointBase) : '';
  const limit = Math.max(1, Math.min(MAX_ALLOWED_ARTICLES_PER_RUN, Number(maxArticles) || MAX_NEW_ARTICLES_PER_RUN));

  const allFetched = [];
  const feedErrors = [];
  const fdApiKey = String(env.FOOTBALL_DATA_API_KEY || '').trim();

  // 1. $0 GPU Results & Fixtures Scoreboard Snapshot (2 fast API calls — no 60s rate-limit sleep!)
  let scoreboardSummary = { written: false, resultsCount: 0, fixturesCount: 0, bytes: 0 };
  let matchFetched = 0;
  if (fdApiKey) {
    const sbRes = await syncScoreboardSnapshot({
      db,
      TimestampClass,
      apiKey: fdApiKey,
      now,
      fetchImpl,
      sleepImpl,
      logger,
    });
    scoreboardSummary = {
      written: sbRes.written,
      resultsCount: sbRes.resultsCount,
      fixturesCount: sbRes.fixturesCount,
      bytes: sbRes.bytes,
    };
    if (Array.isArray(sbRes.errors) && sbRes.errors.length > 0) {
      feedErrors.push(...sbRes.errors);
    }

    // 2. Build MATCH briefs directly from scoreboard matches (saves 10 API calls & keeps GPU warm!)
    const compByCode = new Map(competitions.map((c) => [c.code.toUpperCase(), c]));
    const perCompFin = new Map();
    const perCompFix = new Map();
    const derivedMatches = [];

    for (const m of [...(sbRes.rawResults || [])].reverse()) {
      const code = String(m?.competition?.code || '').toUpperCase();
      const comp = compByCode.get(code);
      if (!comp) continue;
      const cnt = perCompFin.get(code) || 0;
      if (cnt >= 2) continue;
      const brief = buildFootballDataBrief(m, comp);
      if (brief) {
        derivedMatches.push(brief);
        perCompFin.set(code, cnt + 1);
      }
    }
    for (const m of sbRes.rawFixtures || []) {
      const code = String(m?.competition?.code || '').toUpperCase();
      const comp = compByCode.get(code);
      if (!comp) continue;
      const cnt = perCompFix.get(code) || 0;
      if (cnt >= 1) continue;
      const brief = buildFootballDataBrief(m, comp);
      if (brief) {
        derivedMatches.push(brief);
        perCompFix.set(code, cnt + 1);
      }
    }

    if (derivedMatches.length > 0) {
      matchFetched = derivedMatches.length;
      allFetched.push(...derivedMatches);
    } else {
      // Fallback to competition endpoint only if scoreboard returned no covered matches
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
  }

  // 3. OPML / Football RSS wire
  let newsFetched = 0;
  await Promise.all(
    activeFeeds.map(async (feedMeta) => {
      try {
        const items = await fetchRssFeedItems(feedMeta, { fetchImpl, now });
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
  let consecutiveGpuErrors = 0;
  let gpuOffline = !completionsUrl;

  for (const entry of toProcess) {
    const { item, docRef, isNew } = entry;
    const publishedTs = TimestampClass ? TimestampClass.fromDate(item.publishedAt) : item.publishedAt.toISOString();

    const compactBase = {
      type: item.type,
      tag: item.tag,
      src: item.src,
      publishedAt: publishedTs,
      enBody: item.enBody || item.enSummary,
      enSummary: item.enBody || item.enSummary,
      enTitle: item.enTitle,
      url: normalizeAttributionUrl(item.url, item.type === 'MATCH'),
      modelTag,
    };

    if (!gpuOffline && completionsUrl) {
      let lastErr = null;
      let tr = null;
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          tr = await translateWireItem(item, {
            completionsUrl,
            apiKey,
            modelTag,
            timeoutMs,
            ...(callUpstream ? { callUpstream } : {}),
          });
          lastErr = null;
          break;
        } catch (err) {
          lastErr = err;
          if (attempt === 0 && isGpuUnavailableError(err)) {
            if (logger?.warn) {
              logger.warn('Transient GPU error; retrying item once after 4s backoff', {
                articleId: item.articleId,
                error: err?.message || String(err),
              });
            }
            await sleepImpl(4000);
          } else {
            break;
          }
        }
      }

      if (tr && tr.tiBody && hasSufficientGeez(tr.tiBody)) {
        consecutiveGpuErrors = 0;
        await docRef.set(
          {
            ...compactBase,
            tiBody: tr.tiBody,
            tiSummary: tr.tiSummary,
            enBody: tr.enBody,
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
      }

      // If all sentences were dropped by the per-sentence CPT-prior guard, skip saving cleanly
      if (tr && !tr.tiBody && tr.droppedPriorSentences > 0) {
        if (logger?.warn) {
          logger.warn('Skipped article after all sentences leaked CPT prior on retry', {
            articleId: item.articleId,
            droppedPriorSentences: tr.droppedPriorSentences,
          });
        }
        continue;
      }

      if (lastErr) {
        if (isGpuUnavailableError(lastErr)) {
          consecutiveGpuErrors++;
          if (consecutiveGpuErrors >= 3) {
            gpuOffline = true;
          }
          if (logger?.warn) {
            logger.warn('GPU error during sync item', {
              articleId: item.articleId,
              consecutiveGpuErrors,
              gpuOffline,
              error: lastErr?.message || String(lastErr),
            });
          }
        } else if (logger?.error) {
          logger.error('Translation error for wire item', {
            articleId: item.articleId,
            error: lastErr?.message || String(lastErr),
          });
        }
      }
    }

    if (isNew) {
      await docRef.set(
        {
          ...compactBase,
          tiBody: '',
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
    scoreboard: scoreboardSummary,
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
  const type = data.type || (data.sourceType === 'football-data' ? 'MATCH' : 'NEWS');
  const tiBody =
    data.tiBody ||
    data.tiSummary ||
    (Array.isArray(data.tiBrief) ? data.tiBrief.join(' ') : '') ||
    data.tiTitle ||
    '';
  const enBody = data.enBody || data.enSummary || data.enSnippet || data.enTitle || '';
  return {
    id: data.articleId || id,
    type,
    tag: data.tag || 'NEWS',
    src: data.src || data.sourceName || '',
    publishedAt: toIso(data.publishedAt),
    tiBody,
    tiSummary: tiBody,
    enBody,
    enSummary: enBody,
    url: normalizeAttributionUrl(data.url || data.sourceUrl || '', type === 'MATCH'),
    translationStatus: data.translationStatus || 'pending',
    modelTag: data.modelTag || '',
  };
}

module.exports = {
  MAX_NEW_ARTICLES_PER_RUN,
  MAX_ALLOWED_ARTICLES_PER_RUN,
  MAX_NEWS_PER_SOURCE_PER_RUN,
  MAX_RSS_AGE_HOURS,
  MAX_SNIPPET_CHARS,
  MAX_BRIEF_CHARS,
  MIN_RSS_BODY_CHARS,
  MIN_RSS_BODY_WORDS,
  CPT_PRIOR_LEAK_TOKENS,
  FOOTBALL_DATA_SITE_URL,
  DEFAULT_OPML_PATH,
  FOOTBALL_DATA_COMPETITIONS,
  DEFAULT_FOOTBALL_FEEDS,
  SPORTS_RSS_FEEDS: DEFAULT_FOOTBALL_FEEDS,
  FOOTBALL_TI_GLOSSARY,
  MATCH_STRICT_TRANSLATOR_SYSTEM_PROMPT,
  NEWS_TRANSLATOR_SYSTEM_PROMPT,
  translateLeagueLabel,
  translateStatusLabel,
  translateClubName,
  normalizeAttributionUrl,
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
  isEditorialClickbaitOrFluff,
  extractTitleProperNouns,
  normalizeLeadCasing,
  stripModelLabelPrefix,
  needsInlineLead,
  summarizeEnglishForTranslation,
  normalizeScoreboardMatch,
  fetchScoreboardSnapshot,
  syncScoreboardSnapshot,
  buildFootballDataBrief,
  fetchFootballDataItems,
  checkScoreGuard,
  checkCptPriorLeak,
  ensureGeezSentenceEnd,
  selectWireCandidates,
  isFootballStory,
  parseRssXml,
  fetchRssFeedItems,
  translateWireItem,
  runSportsFeedSync,
  serializeArticleDoc,
};
