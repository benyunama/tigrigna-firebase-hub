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
 *      English match briefs and translates via `full100_sft_v5` with an explicit anti-invention
 *      rule (never invent stadiums, scorers, or unstated facts).
 *   4. Football RSS Briefs (`type: 'NEWS'`):
 *      Extracts 1 crisp headline + 3-4 informative plain English sentences from the RSS
 *      description, translates via `full100_sft_v5`, runs Two-Stage Critic ("Auto-Repair -> Verify")
 *      with max 1 retry per sentence, and ALWAYS publishes the best candidate (`translationStatus: 'done'`).
 *   5. Ultra-Compact Firestore Docs:
 *      Minimal byte footprint (`publishedAt`, `type`, `tag`, `src`, `tiBody`, `tiSummary`,
 *      `enTitle`, `enSummary`, `url`, `translationStatus`, `modelTag`, `criticRepairs`, `retryCount`).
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
const {
  shouldRejectSource,
  shouldStitchHeadline,
  evaluatePublishingGuards,
  buildArticleTraceDoc,
} = require('./publishing-guards');
const {
  runFactFirstShadow,
  resolveExtractConfig,
  extractCleanEnglishFactsForTranslation,
} = require('./fact-first-news');
const { runMeaningCheck, resolveBackTranslationConfig } = require('./meaning-check');
const { detectMatchAnglesV2 } = require('./angle-engine-v2');
const {
  MAX_PL_UCL_FORMULA_STORIES,
  DEFAULT_ACTIVE_LEAGUES,
  resolveActiveLeagues,
  normalizeClubKey,
  validateLlmSafeEnglish,
  buildFormulaChangeHashId,
  attachEspnDetailsToScoreboard,
  fetchAllPlUclSources,
  buildPlUclFormulaStories,
} = require('./pl-ucl-data-sources');
const { MONTHS_TI } = require('./tigrigna-nlg-templates');
const {
  publishMatchStatCardsToTelegram,
  publishPlayerCardsToTelegram,
} = require('./telegram-publisher');
const { evaluateProjectionPost } = require('./stat-post-guard');
const {
  publishMatchStatCardsToFacebook,
  publishPlayerCardsToFacebook,
} = require('./facebook-publisher');
const {
  fetchPlSquadDobMap,
  matchPremierLeaguePlayer,
  enrichRssArticleWithPlayerContext,
} = require('./player-enricher');
const {
  DEFAULT_FAVORITE_CLUBS,
  resolveFavoriteClubs,
  buildPlEditorialStories,
  buildFavoriteClubMatchAlerts,
  snapshotPlTableState,
} = require('./story-angle-engine');
const {
  ENTITIES_TI,
  CLUBS_TI: CANONICAL_CLUBS_TI,
  AMHARIC_ONLY_MARKERS,
  TIGRAYAN_ENT_PREFIX_RE,
  HALLUCINATED_GARBLE_TOKENS,
  ROYAL_CROSSWIRE_TOKENS,
  GENERIC_OVERVIEW_EN_RE,
  isMesatiEligibleMatch,
  enforceMesatiGate,
  normalizeMediaInterviewPhrasing,
  repairInvertedObjectMatchup,
  checkObjectDirectionInversion,
  reorderQuestionFirstAnswerLast,
  checkGenericOverviewBoilerplate,
  checkRankRevenueHallucination,
  normalizeTigrignaMatchScores,
  expandPlayerAgeParentheticals,
  checkHallucinatedGarbleTokens,
  checkMixedGeezLatinToken,
  checkUnmentionedEntityHallucination,
  checkMissingRequiredEntities,
  checkRunawayGeezAndLatinLeak,
  checkRoyalCrosswireLeak,
  checkConflictingAgesInBrief,
  normalizeTigrignaCanonical,
  stripForeignScriptGarble,
  isFiniteVerbLeadTi,
  repairHeadlineBodyOverlap,
  autoRepairTigrignaOutput,
  checkDialectPurity,
  extractEntitySignature,
  hasMatchingEntityPair,
  getOutletPriority,
} = require('./entities-normalizer');

const MAX_NEW_ARTICLES_PER_RUN = 36;
const MAX_ALLOWED_ARTICLES_PER_RUN = 40;
const MAX_NEWS_PER_SOURCE_PER_RUN = 3;
const MAX_FORMULA_STORIES_PER_RUN = 7;
const MAX_RSS_AGE_HOURS = 72;
const DEDUP_WINDOW_HOURS = 12;
const SAME_SOURCE_DEDUP_WINDOW_HOURS = 24;
const DEDUP_JACCARD_THRESHOLD = 0.45;
const STORY_BADGE_MAP = Object.freeze({
  OFFICIAL: '[ወግዓዊ]',
  BREAKING: '[ውዑይ]',
  CONTRACT: '[ውዕል]',
  RUMOR: '[ወረ]',
  INJURY: '[መጉዳእቲ]',
  HT: '[ዕረፍቲ]',
  FT: '[ውጽኢት]',
});
const ESPN_NEWS_ENDPOINTS = Object.freeze({
  PL: { slug: 'eng.1', label: 'Premier League' },
  PD: { slug: 'esp.1', label: 'La Liga' },
  SA: { slug: 'ita.1', label: 'Serie A' },
  CL: { slug: 'uefa.champions', label: 'UEFA Champions League' },
});
const MAX_SNIPPET_CHARS = 450;
const MAX_BRIEF_CHARS = 400;
const RSS_FETCH_TIMEOUT_MS = 8000;
const FOOTBALL_DATA_TIMEOUT_MS = 12000;
const MIN_FD_GAP_MS = 6500;
const FPL_BOOTSTRAP_URL = 'https://fantasy.premierleague.com/api/bootstrap-static/';
const FPL_FETCH_TIMEOUT_MS = 10000;
const FPL_BUCKET_LIMIT = 50;
const FPL_MAX_RAW_BYTES = 250000;
const FPL_POS_CODES = Object.freeze({ 1: 'GK', 2: 'DEF', 3: 'MID', 4: 'FWD' });
const FOOTBALL_DATA_SITE_URL = 'https://www.football-data.org/';
const DEFAULT_OPML_PATH = path.resolve(__dirname, '..', 'config', 'feeds.opml');

const FOOTBALL_DATA_COMPETITIONS = [
  { code: 'PL', tag: 'PL', name: 'Premier League', url: FOOTBALL_DATA_SITE_URL },
  { code: 'CL', tag: 'UCL', name: 'Champions League', url: FOOTBALL_DATA_SITE_URL },
  { code: 'PD', tag: 'LIGA', name: 'La Liga', url: FOOTBALL_DATA_SITE_URL },
  { code: 'SA', tag: 'SERA', name: 'Serie A', url: FOOTBALL_DATA_SITE_URL },
  { code: 'BL1', tag: 'BL1', name: 'Bundesliga', url: FOOTBALL_DATA_SITE_URL },
];

const STANDINGS_LEAGUES = [
  { code: 'PL', tag: 'PL', name: 'Premier League' },
  { code: 'PD', tag: 'LIGA', name: 'La Liga' },
  { code: 'SA', tag: 'SERA', name: 'Serie A' },
  { code: 'BL1', tag: 'BL1', name: 'Bundesliga' },
  { code: 'FL1', tag: 'L1', name: 'Ligue 1' },
];

const TABLE_LEAGUES = [
  { code: 'PL', tag: 'PL', name: 'Premier League' },
  { code: 'CL', tag: 'UCL', name: 'Champions League' },
  { code: 'PD', tag: 'LIGA', name: 'La Liga' },
  { code: 'SA', tag: 'SERA', name: 'Serie A' },
  { code: 'BL1', tag: 'BL1', name: 'Bundesliga' },
  { code: 'FL1', tag: 'L1', name: 'Ligue 1' },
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
    SA: { code: 'SERA', en: 'Serie A', ti: 'ሰሪ ኣ' },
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
  clubs: CANONICAL_CLUBS_TI,
});

const MATCH_STRICT_TRANSLATOR_SYSTEM_PROMPT =
  "You are a formal Eritrean Tigrigna football journalist. Translate the provided football match or standings sentence accurately into natural Eritrean Tigrigna. Preserve every team name, competition name, position, points total, score, minute, and date exactly. NEVER invent stadium names, venues, scorers, managers, or any facts not explicitly present in the English input. Output strictly natural Eritrean Tigrigna only: NEVER append English explanations in parentheses (e.g., (magnitude)), NEVER wrap Tigrigna words in unnecessary quotes, and NEVER output '[...]', '...', or '…'.";

const NEWS_TRANSLATOR_SYSTEM_PROMPT =
  "You are a formal Eritrean Tigrigna football journalist. Translate the provided football news sentence accurately into natural, readable Eritrean Tigrigna. Clubs are grammatically feminine (use feminine verbs like ሰምያ, ተዓዊታ, ስዒራ). Always place player age before the player's name (e.g., ወዲ 26 ዓመት ኤርሊንግ ሃላንድ), translate wonderkid/wunderkid as ተኣምራታዊ በዓል ተውህቦ, use ኣብ ሓጋይ for summer, use ምስ <media> ኣብ ዝገበሮ ቃለመሕትት for media interviews, and never combine a country nationality with a league name together. Preserve all club names, player names, scores, figures, and dates faithfully without inventing extra details. Output strictly natural Eritrean Tigrigna only: NEVER append English glosses or explanations in parentheses (e.g., (magnitude)), NEVER wrap Tigrigna words in unnecessary quotes, and NEVER output '[...]', '...', or '…'.";

// Exclude American Football (NFL), video channels, and podcasts when importing arbitrary OPML files
const NON_SOCCER_OPML_RE =
  /\b(?:nfl|profootballrumors|profootballtalk|profootballfocus|pff\.com|footballperspective|youtube\.com\/feeds|podcast|arsecast)\b/i;

const FOOTBALL_TOPIC_RE =
  /\b(?:football|soccer|premier league|champions league|europa league|la liga|serie a|bundesliga|ligue 1|fifa|uefa|afcon|caf|world cup|fa cup|carabao cup|efl|striker|midfielder|defender|goalkeeper|penalty|arsenal|bayern|liverpool|chelsea|real madrid|barcelona|manchester|tottenham|juventus|inter|milan|psg|dortmund|napoli|atletico|senegal|morocco|egypt|nigeria|ghana|cameroon|goal|goals|matchday|manager|coach|transfer|derby|cup of nations|pitch|red card|var)\b/i;

// Active-league RSS topic filters (Premier League, La Liga, Serie A; plus optional CL/BL1/FL1)
const PREMIER_LEAGUE_TOPIC_RE =
  /\b(?:premier\s+league|epl|english\s+top[- ]flight|fa\s+cup|carabao\s+cup|efl\s+cup|community\s+shield|arsenal|gunners|aston\s+villa|bournemouth|brentford|brighton|burnley|chelsea|crystal\s+palace|everton|toffees|fulham|hull\s+city|ipswich|leeds\s+united|leicester|liverpool|manchester\s+city|man\s+city|manchester\s+united|man\s+united|man\s+utd|newcastle|nottingham\s+forest|nottm\s+forest|southampton|sunderland|tottenham|spurs|west\s+ham|wolves|wolverhampton|guardiola|arteta|arne\s+slot|amorim|maresca|unai\s+emery|eddie\s+howe|glasner|iraola|marco\s+silva|david\s+moyes|hurzeler|postecoglou|thomas\s+frank|nuno\s+espirito|de\s+zerbi|rosenior)\b/i;

const LA_LIGA_TOPIC_RE =
  /\b(?:la\s+liga|laliga|copa\s+del\s+rey|supercopa|spanish\s+top[- ]flight|real\s+madrid|barcelona|barca|barça|atletico\s+madrid|atlético\s+madrid|atleti|athletic\s+bilbao|athletic\s+club|real\s+sociedad|real\s+betis|villarreal|sevilla|valencia|girona|celta\s+vigo|osasuna|mallorca|espanyol|getafe|rayo\s+vallecano|las\s+palmas|alaves|alavés|leganes|leganés|valladolid|ancelotti|hansi\s+flick|simeone|xabi\s+alonso|pellegrini|ernesto\s+valverde|lamine\s+yamal|vinicius|vinícius|mbappe|mbappé|bellingham|lewandowski|pedri|griezmann|raphinha|rodrygo|valverde|courtois|ter\s+stegen)\b/i;

const SERIE_A_TOPIC_RE =
  /\b(?:serie\s+a|scudetto|coppa\s+italia|italian\s+top[- ]flight|inter\s+milan|internazionale|ac\s+milan|juventus|juve|napoli|as\s+roma|roma|lazio|atalanta|fiorentina|bologna|torino|udinese|genoa|cagliari|empoli|parma|como|verona|hellas\s+verona|lecce|monza|venezia|simone\s+inzaghi|antonio\s+conte|thiago\s+motta|gasperini|claudio\s+ranieri|lautaro\s+martinez|lautaro|osimhen|kvaratskhelia|rafael\s+leao|leão|pulisic|lukaku|dybala|vlahovic|vlahović|barella|bastoni|calhanoglu|thuram|lookman|retegui|mctominay)\b/i;

const OTHER_LEAGUE_TOPIC_RE = Object.freeze({
  CL: /\b(?:champions\s+league|\bucl\b)\b/i,
  BL1: /\b(?:bundesliga|2\.\s*bundesliga|bayern|werder\s+bremen|bremen|dortmund|leverkusen|leipzig|frankfurt|stuttgart|wolfsburg|koln|köln|schalke|hamburger\s+sv|hertha|mainz|freiburg|augsburg|union\s+berlin|hoffenheim|bochum|heidenheim|st\.\s*pauli|holstein\s+kiel|gladbach|monchengladbach)\b/i,
  FL1: /\b(?:ligue\s+1|psg|paris\s+saint[- ]germain|marseille|lyon|monaco|lille|nice|lens)\b/i,
});

function isPremierLeagueStory(title, snippet, { fplPlayers = [] } = {}) {
  const hay = `${title || ''} ${snippet || ''}`;
  if (PREMIER_LEAGUE_TOPIC_RE.test(hay)) return true;
  if (Array.isArray(fplPlayers) && fplPlayers.length > 0) {
    if (matchPremierLeaguePlayer(title, snippet, fplPlayers)) return true;
  }
  return false;
}

function isActiveLeagueStory(title, snippet, { activeLeagues = DEFAULT_ACTIVE_LEAGUES, fplPlayers = [] } = {}) {
  const activeCfg = resolveActiveLeagues(activeLeagues);
  if (activeCfg.codes.length >= 6) return true;
  const hay = `${title || ''} ${snippet || ''}`;
  const hasCoreLeague =
    (activeCfg.set.has('PL') && isPremierLeagueStory(title, snippet, { fplPlayers })) ||
    (activeCfg.set.has('PD') && LA_LIGA_TOPIC_RE.test(hay)) ||
    (activeCfg.set.has('SA') && SERIE_A_TOPIC_RE.test(hay));
  if (hasCoreLeague) return true;

  // Drop pure Bundesliga / 2. Bundesliga items when BL1 is inactive unless linked to an active core club or direct UCL match
  if (!activeCfg.set.has('BL1') && OTHER_LEAGUE_TOPIC_RE.BL1.test(hay)) {
    return activeCfg.set.has('CL') && OTHER_LEAGUE_TOPIC_RE.CL.test(hay);
  }

  for (const code of ['CL', 'BL1', 'FL1']) {
    if (activeCfg.set.has(code) && OTHER_LEAGUE_TOPIC_RE[code].test(hay)) return true;
  }
  return false;
}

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
  if (isMatch) return '';
  const s = String(rawUrl || '').trim();
  if (!s || /^football-data:\/\//i.test(s) || /^https?:\/\/(?:api\.|www\.)?football-data\.org\b/i.test(s)) {
    return '';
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
    .replace(/&#39;|&apos;|&rsquo;|&lsquo;/gi, "'")
    .replace(/&rdquo;|&ldquo;/gi, '"')
    .replace(/&hellip;/gi, '…')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&euro;/gi, '€')
    .replace(/&pound;/gi, '£')
    .replace(/&yen;/gi, '¥')
    .replace(/&ndash;|&mdash;/gi, '-')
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
  if (hay.includes('en.as.com') || hay.includes('feeds.as.com') || hay.includes('diario as')) return 'ASEN';
  if (hay.includes('getfootballnewsspain')) return 'GFNS';
  if (hay.includes('bulinews')) return 'BULI';
  if (hay.includes('getfootballnewsgermany')) return 'GFNG';
  if (hay.includes('rss.dw.com') || hay.includes('dw sport')) return 'DWFB';
  if (hay.includes('getfootballnewsfrance')) return 'GFFN';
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
    const footballOnly = /(?:france24\.com\/en\/sport|rss\.dw\.com\/rdf\/rss-en-sports)/i.test(url);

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

const SOCIAL_RSS_TIMEOUT_MS = 6000;
const SOCIAL_RSS_MIN_CHARS_DEFAULT = 50;

const SOCIAL_RSS_FEEDS = Object.freeze([
  // Primary Bluesky football accounts
  { id: 'bsky_fabrizio', tag: 'BSKY', sport: 'football', sourceType: 'social_rss', tier: 'primary', sourceName: 'Fabrizio Romano (Bluesky)', url: 'https://bsky.app/profile/fabrizioromano.yopro20.com/rss' },
  { id: 'bsky_optajoe', tag: 'OPTA', sport: 'football', sourceType: 'social_rss', tier: 'primary', sourceName: 'OptaJoe (Bluesky)', url: 'https://bsky.app/profile/optajoe.com/rss' },
  { id: 'bsky_athletic', tag: 'ATH', sport: 'football', sourceType: 'social_rss', tier: 'primary', sourceName: 'The Athletic FC (Bluesky)', url: 'https://bsky.app/profile/theathleticfc.bsky.social/rss' },
  { id: 'bsky_fitalia', tag: 'FITA', sport: 'football', sourceType: 'social_rss', tier: 'primary', sourceName: 'Football Italia (Bluesky)', url: 'https://bsky.app/profile/football-italia.bsky.social/rss' },
  { id: 'bsky_plbriefly', tag: 'PLB', sport: 'football', sourceType: 'social_rss', tier: 'primary', sourceName: 'Premier Briefly (Bluesky)', url: 'https://bsky.app/profile/premierbriefly.bsky.social/rss' },
  { id: 'bsky_guardian', tag: 'GDN', sport: 'football', sourceType: 'social_rss', tier: 'primary', footballOnly: true, sourceName: 'Guardian Sport (Bluesky)', url: 'https://bsky.app/profile/sport.theguardian.com/rss' },
  // Secondary Mastodon hashtag feeds (strict football keyword + min length)
  { id: 'mast_pl', tag: 'MAST', sport: 'football', sourceType: 'social_rss', tier: 'secondary', footballOnly: true, minChars: 80, sourceName: 'Mastodon #PremierLeague', url: 'https://mastodon.social/tags/PremierLeague.rss' },
  { id: 'mast_laliga', tag: 'MAST', sport: 'football', sourceType: 'social_rss', tier: 'secondary', footballOnly: true, minChars: 80, sourceName: 'Mastodon #LaLiga', url: 'https://mastodon.social/tags/LaLiga.rss' },
  { id: 'mast_seriea', tag: 'MAST', sport: 'football', sourceType: 'social_rss', tier: 'secondary', footballOnly: true, minChars: 80, sourceName: 'Mastodon #SerieA', url: 'https://mastodon.social/tags/SerieA.rss' },
]);

const SOCIAL_PROMO_AD_RE =
  /\b(?:ad\s*free!|wrapped\s+around\s+bluesky|briefly\.co\/anchor|make\s+the\s+.*feed\s+your\s+own|combine\s+it\s+with\s+others|follow\s+for\s+more\s+updates)\b/i;

function scrubSocialRssText(raw) {
  return String(raw || '')
    // Strip thread counters like "🧵 1/2", "1/3", "[2/4]"
    .replace(/(?:🧵\s*)?(?:\[)?\b\d{1,2}\/\d{1,2}\b(?:\])?/g, ' ')
    // Strip inline URLs (including broken-space Mastodon URLs like "https:// example.com/...")
    .replace(/https?:\/\/\s*\S+(?:\s+-\S+)?/gi, ' ')
    .replace(/\b(?:briefly\.co|bit\.ly|tinyurl\.com|t\.co)\/\S+/gi, ' ')
    // Strip hashtags (including spaced "# PremierLeague")
    .replace(/#\s*[A-Za-z0-9_]+/g, ' ')
    // Strip emoji / pictographs / variation selectors
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\uFE0F\u200D]/gu, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^\s*[:\-–—•·|]+\s*/, '')
    .trim();
}

function deriveSocialRssTitle(rawText) {
  const cleaned = scrubSocialRssText(rawText);
  if (!cleaned) return '';
  const firstSent = cleaned.match(/^(.+?[.!?])(?:\s+|$)/);
  const candidate = firstSent && firstSent[1].length >= 24 && firstSent[1].length <= 180 ? firstSent[1] : cleaned;
  if (candidate.length <= 160) return candidate.replace(/\.$/, '').trim();
  const cut = candidate.slice(0, 160).replace(/\s+\S*$/, '').replace(/[.,;:!?-]+$/, '').trim();
  return cut || candidate.slice(0, 160).trim();
}

function normalizeSocialDedupKey(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/#[a-z0-9_]+/gi, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function dedupeSocialRssItems(socialItems = [], existingItems = []) {
  const seenUrls = new Set();
  const seenTextHashes = new Set();
  const hashText = (t) => crypto.createHash('sha1').update(t).digest('hex').slice(0, 16);

  for (const ex of Array.isArray(existingItems) ? existingItems : []) {
    if (!ex) continue;
    const u = canonicalizeUrl(ex.url || '');
    if (u) seenUrls.add(u);
    const norm = normalizeSocialDedupKey(ex.enTitle || ex.enBody || ex.enSummary || '');
    if (norm.length >= 24) seenTextHashes.add(hashText(norm));
  }

  const kept = [];
  let dropped = 0;
  for (const item of Array.isArray(socialItems) ? socialItems : []) {
    if (!item) continue;
    const u = canonicalizeUrl(item.url || '');
    const norm = normalizeSocialDedupKey(item.enTitle || item.enBody || item.enSummary || '');
    const th = norm.length >= 24 ? hashText(norm) : '';
    if ((u && seenUrls.has(u)) || (th && seenTextHashes.has(th))) {
      dropped++;
      continue;
    }
    if (u) seenUrls.add(u);
    if (th) seenTextHashes.add(th);
    kept.push(item);
  }
  return { kept, dropped };
}

function loadConfiguredFeedsWithMeta(opmlPath = DEFAULT_OPML_PATH) {
  const includeSocial = String(process.env.ENABLE_SOCIAL_RSS ?? 'true').trim().toLowerCase() !== 'false';
  const includeMastodon = String(process.env.ENABLE_MASTODON_RSS || 'false').trim().toLowerCase() === 'true';
  const mergeSocial = (baseFeeds) => {
    if (!includeSocial) return baseFeeds;
    const existingUrls = new Set(baseFeeds.map((f) => String(f?.url || '').trim().toLowerCase()));
    const extra = SOCIAL_RSS_FEEDS.filter((f) => {
      if (existingUrls.has(f.url.toLowerCase())) return false;
      if (f.tier === 'secondary' && !includeMastodon) return false;
      return true;
    });
    return [...baseFeeds, ...extra];
  };
  try {
    if (opmlPath && fs.existsSync(opmlPath)) {
      const xml = fs.readFileSync(opmlPath, 'utf8');
      const parsed = parseOpmlXml(xml);
      if (parsed.length > 0) {
        return { feeds: mergeSocial(parsed), source: 'opml', opmlPath };
      }
    }
  } catch {
    // Fall back to default curated football feeds
  }
  return {
    feeds: mergeSocial([...DEFAULT_FOOTBALL_FEEDS, ...DEFAULT_CYCLING_FEEDS, ...DEFAULT_ATHLETICS_FEEDS]),
    source: 'default_fallback',
    opmlPath,
  };
}

const DEFAULT_CYCLING_FEEDS = [
  { tag: 'CYC', sport: 'cycling', sourceName: 'Cyclingnews', url: 'https://www.cyclingnews.com/feeds.xml' },
  { tag: 'CYC', sport: 'cycling', sourceName: 'Cycling Weekly', url: 'https://www.cyclingweekly.com/feeds.xml' },
  { tag: 'CYC', sport: 'cycling', sourceName: 'Velowire', url: 'https://www.velowire.com/rss.php?l=en' },
  { tag: 'CYC', sport: 'cycling', sourceName: 'BBC Sport Cycling', url: 'https://feeds.bbci.co.uk/sport/cycling/rss.xml' },
];

const DEFAULT_ATHLETICS_FEEDS = [
  { tag: 'ATHL', sport: 'athletics', sourceName: 'BBC Sport Athletics', url: 'https://feeds.bbci.co.uk/sport/athletics/rss.xml' },
  { tag: 'ATHL', sport: 'athletics', sourceName: 'Athletics Weekly', url: 'https://athleticsweekly.com/feed/' },
  { tag: 'ATHL', sport: 'athletics', sourceName: 'LetsRun', url: 'https://www.letsrun.com/feed/' },
];

const WOMENS_FOOTBALL_HARD_BLOCK_RE =
  /\b(?:wsl|barclays\s+wsl|women['’]?s\s+(?:super\s+league|premier\s+league|champions\s+league|world\s+cup|fa\s+cup|football|soccer|team|side|euro)|uwcl|lionesses|wfc|ladies\s+(?:fc|team|football)|female\s+football)\b/i;

const CELEBRITY_FLUFF_RE =
  /\b(?:hollywood|box\s+office|movie\s+premiere|red\s+carpet|dune\s+(?:part|actor|star)|oscar\s+nominee|grammy|pop\s+star|actor\s+reveals|celebrity\s+fan)\b/i;

const ATHLETICS_GEAR_PROMO_RE =
  /\b(?:shoe\s+review|running\s+shoes?\s+review|best\s+running\s+shoes?|buying\s+guide|deal|deals|black\s+friday|discount|sponsored|affiliate|save\s+\d+%|tested|hands-?on)\b/i;

const ANTI_POLITICS_RE =
  /\b(?:parliament|president|prime\s+minister|military|diplomacy|war|sanctions|election|minister|embassy|abiy\s+ahmed|isaias\s+afwerki|geopolitics|armed\s+conflict)\b/i;

const HORN_PRIORITY_PATTERNS =
  /\b(?:biniam\s+girmay|natnael\s+tesfatsion|henok\s+mulubrhan|amanuel\s+ghebreigzabhier|merhawi\s+kudus|tsgabu\s+grmay|dawit\s+yemane|eritrea(?:n)?|ethiopia(?:n)?|nsn\s+cycling(?:\s+team)?|movistar\s+team|xds\s+astana|lidl-?trek|team\s+amani|dawit\s+seare|saymon\s+amanuel|yomif\s+kejelcha|selemon\s+barega|lamecha\s+girma|hagos\s+gebrhiwet|berihu\s+aregawi|tigst\s+assefa|gudaf\s+tsegay|likina\s+amebaw|hawi\s+feysa|aron\s+kifle|rahel\s+daniel|great\s+ethiopian\s+run)\b/i;

const MAJOR_GLOBAL_MEET_PATTERNS =
  /\b(?:diamond\s+league|world\s+athletics|world\s+marathon\s+majors|marathon|tour\s+de\s+france|giro\s+d['’]italia|vuelta\s+a\s+espana|worldtour)\b/i;

const ATHLETE_PROFILE_URL_RE = /\/(?:athletes?|riders?|profiles?)\//i;

function isPoliticalNoise(enTitle, enSnippet) {
  return ANTI_POLITICS_RE.test(`${enTitle || ''} ${enSnippet || ''}`);
}

function isHornPriorityMatch(enTitle, enSnippet) {
  return HORN_PRIORITY_PATTERNS.test(`${enTitle || ''} ${enSnippet || ''}`);
}

function cleanGoogleNewsTitle(rawTitle) {
  return String(rawTitle || '')
    .replace(/\s+[-–—|]\s+[A-Za-z0-9 .,'&/-]{2,45}$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function isWomensFootballNoise(enTitle, enSnippet, url = '') {
  return WOMENS_FOOTBALL_HARD_BLOCK_RE.test(`${enTitle || ''} ${enSnippet || ''} ${url || ''}`);
}

function isCelebrityFluff(enTitle, enSnippet) {
  return CELEBRITY_FLUFF_RE.test(`${enTitle || ''} ${enSnippet || ''}`);
}

function isAthleticsGearOrPromoNoise(enTitle, enSnippet) {
  const title = String(enTitle || '').trim();
  const snippet = String(enSnippet || '').trim();
  if (ATHLETICS_GEAR_PROMO_RE.test(`${title} ${snippet}`)) {
    return { reject: true, reason: 'athletics_gear_or_promo' };
  }
  const cleanRes = cleanTruncatedExcerpt(snippet);
  const body = cleanRes.text || snippet;
  if (cleanRes.midSentenceTruncated || body.length < 60 || body.split(/\s+/).filter(Boolean).length < 10) {
    return { reject: true, reason: 'athletics_truncated_or_stub' };
  }
  return { reject: false, reason: '' };
}

const CYCLING_GEAR_PROMO_RE =
  /\b(?:review|best\s+|buying\s+guide|deal|deals|black\s+friday|cyber\s+monday|discount|sponsored|affiliate|save\s+\d+%|buyer['’]?s\s+guide|tested|hands-?on)\b/i;

function isCyclingGearOrPromoNoise(enTitle, enSnippet) {
  const title = String(enTitle || '').trim();
  const snippet = String(enSnippet || '').trim();
  const combined = `${title} ${snippet}`;
  if (CYCLING_GEAR_PROMO_RE.test(combined)) {
    return { reject: true, reason: 'cycling_gear_or_promo' };
  }
  const cleanRes = cleanTruncatedExcerpt(snippet);
  const body = cleanRes.text || snippet;
  if (cleanRes.midSentenceTruncated || body.length < 60 || body.split(/\s+/).filter(Boolean).length < 10) {
    return { reject: true, reason: 'cycling_truncated_or_stub' };
  }
  return { reject: false, reason: '' };
}

function loadConfiguredFeeds(opmlPath = DEFAULT_OPML_PATH) {
  return loadConfiguredFeedsWithMeta(opmlPath).feeds;
}

function createFeedDiagnostics(feedConfigSource = 'opml') {
  return {
    feedConfigSource,
    perSource: {},
    rejections: {},
  };
}

function bumpSourceStat(diag, tag, field, delta = 1) {
  if (!diag || !tag) return;
  const key = String(tag).trim().toUpperCase();
  if (!diag.perSource[key]) diag.perSource[key] = { fetched: 0, kept: 0, errors: 0 };
  diag.perSource[key][field] = (diag.perSource[key][field] || 0) + delta;
}

function bumpRejection(diag, reason, delta = 1) {
  if (!diag || !reason) return;
  diag.rejections[reason] = (diag.rejections[reason] || 0) + delta;
}

function classifyFetchErrorReason(err) {
  const msg = String(err?.message || err || '');
  if (err?.name === 'AbortError' || /timeout|aborted/i.test(msg)) return 'timeout';
  const httpMatch = msg.match(/\bHTTP\s+(\d{3})\b/i);
  if (httpMatch) {
    const code = Number(httpMatch[1]);
    if (code >= 500) return 'http_5xx';
    if (code >= 400) return 'http_4xx';
  }
  return 'network_error';
}

function formatFeedDiagnosticsLog(diag) {
  if (!diag) return '';
  const sourceEntries = Object.entries(diag.perSource || {})
    .sort((a, b) => (b[1].kept || 0) - (a[1].kept || 0) || (b[1].fetched || 0) - (a[1].fetched || 0))
    .map(([tag, st]) => `${tag}:${st.fetched}->${st.kept}${st.errors ? `(err:${st.errors})` : ''}`);
  const topRejects = Object.entries(diag.rejections || {})
    .filter(([, n]) => n > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([reason, n]) => `${reason}=${n}`);
  return `[LEON Feed Diagnostics] config=${diag.feedConfigSource} | sources(${sourceEntries.length}): ${sourceEntries.join(', ') || 'none'} | topRejections: ${topRejects.join(', ') || 'none'}`;
}

const TRUNCATION_MARKER_RE = /\[(?:\u2026|\.{2,3}|\.\s*\.\s*\.)\s*\]|\u2026|\.{3,}|\.\s+\.\s+\./;

function cleanTruncatedExcerpt(rawText) {
  const text = decodeXmlEntities(String(rawText || '')).replace(/\s+/g, ' ').trim();
  const match = text.match(TRUNCATION_MARKER_RE);
  if (!match) {
    return { text, hadTruncation: false, truncatedMidSentence: false };
  }

  const idx = match.index;
  const after = text.slice(idx + match[0].length).replace(/^[.\s]+/, '').trim();
  if (after.length > 0) {
    return { text: '', hadTruncation: true, truncatedMidSentence: true };
  }

  const before = text.slice(0, idx).trim();
  if (!before) {
    return { text: '', hadTruncation: true, truncatedMidSentence: true };
  }
  if (/[.!?]["'”’»)]*$/.test(before)) {
    return { text: before, hadTruncation: true, truncatedMidSentence: false };
  }

  const lastBound = Math.max(
    before.lastIndexOf('. '),
    before.lastIndexOf('! '),
    before.lastIndexOf('? ')
  );
  if (lastBound >= 0) {
    return { text: before.slice(0, lastBound + 1).trim(), hadTruncation: true, truncatedMidSentence: false };
  }

  return { text: '', hadTruncation: true, truncatedMidSentence: true };
}

function stripHtmlToSnippet(rawHtml, maxChars = MAX_SNIPPET_CHARS) {
  let work = decodeXmlEntities(rawHtml)
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ');

  if (/<p\b/i.test(work) && /<ul\b[\s\S]*?<\/ul>/i.test(work)) {
    work = work.replace(/<ul\b[\s\S]*?<\/ul>/gi, ' ');
  }

  const punctuated = work
    .replace(/<\/(?:li|p|h[1-6]|div|blockquote)>/gi, '. ')
    .replace(/<br\s*\/?>/gi, '. ')
    .replace(/<[^>]+>/g, ' ');

  const collapsed = scrubRssSnippetBylines(
    decodeXmlEntities(punctuated)
      .replace(/\s+/g, ' ')
      .replace(/\s+([.,!?;:])/g, '$1')
      .replace(/([.!?])\s*\.(?!\s*\.)/g, '$1')
      .replace(/^\s*[.,;:]+\s*/, '')
      .trim()
  );

  const trunc = cleanTruncatedExcerpt(collapsed);
  if (trunc.truncatedMidSentence) {
    return collapsed;
  }
  const clean = trunc.text.replace(/\.{2,}/g, '.').trim();

  if (clean.length <= maxChars) return clean;

  const cut = clean.slice(0, maxChars);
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
  out = out.replace(
    /^[A-Z][\w'.-]+(?:\s+[A-Z][\w'.-]+){1,3}\s+(?:at(?:\s+the)?|in)\s+[A-Z0-9][\w'’.-]*(?:\s+[A-Za-z0-9'’.-]+){0,4}\s*[:–—-]\s*/,
    ''
  );
  out = out.replace(/^By\s+[A-Z][\w'.-]+(?:\s+[A-Z][\w'.-]+){0,3}\s*[-–—:|]\s*/i, '');
  out = out.replace(/\s*The\s+post\s+[\s\S]*?\s+appeared\s+first\s+on\s+[\s\S]*$/i, '');
  out = out.replace(/\s*(?:Read\s+more(?:\s+(?:at|here|on|below))?|Read\s+the\s+full\s+(?:story|report|article))[\s\S]*$/i, '');
  out = out.replace(/\s*(?:Full\s+(?:report|story|reaction|coverage)\s+)?(?:follows\s+below|more\s+to\s+follow|to\s+follow)[.!\u2026\s]*$/i, '');
  out = out.replace(/\s*[-–—|]\s*[A-Za-z0-9.-]+\.(?:com|co\.uk|net|org)\b\.?\s*$/i, '');
  out = out.replace(
    /(?:^|[.!?]\s+)(?:(?:France\s*24|BBC(?:\s+Sport)?|ESPN|Reuters|AFP)(?:'s|’s)?\s+(?:[A-Z][\w'.-]+\s+){1,3}(?:reports|reporting|writes|explains|looks|joins|discusses|breaks\s+down)[\s\S]*|(?:France\s*24|BBC(?:\s+Sport)?|ESPN)(?:'s|’s)?\s+[A-Z][\w'.-]+(?:\s+[A-Z][\w'.-]+){1,2}\s*[.…]*)$/i,
    (match) => (match.startsWith('.') || match.startsWith('!') || match.startsWith('?') ? match[0] : '')
  );
  out = out.replace(/\s+By\s+[A-Z][\w'.-]+(?:\s+[A-Z][\w'.-]+){0,3}\s*\.?\s*$/i, '');
  out = out.replace(/\s*Continue\s+reading\.{0,3}\s*$/i, '');
  out = out.replace(/\s*(?:ቀጺሉ\s+ይቕረብ|ዝርዝር\s+ቀጺሉ\s+ይቕረብ)[።.!\u2026\s]*$/g, '');
  out = out.replace(/\bmiss(?:es|ed|ing)?\s+a\s+sitter\b/gi, 'missed an easy chance');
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

const NON_NEWS_TITLE_RE =
  /(?:\b(?:watch|video|opinion|comment|analysis)\s*:|\b(?:quiz|live\s*blog|live\s*updates|live\s*ticker|gossip|transfer\s*rumours?|rumour\s*mill|talking\s*points|player\s*ratings|predicted\s*xi|fpl|fantasy\s*football|football\s+weekly)\b|(?:–|—|-)\s*video\s*$|\|\s*[^|]*?(?:–|—|-)\s*video\s*$)/i;
const LIVE_BLOG_TITLE_RE = /(?:[-–—]\s*live!?\s*$|\blive\s*:\s*)/i;
const LIVE_BLOG_BOILERPLATE_RE =
  /(?:\bwelcome\s+to\b[^.]{0,100}\blive\s+(?:coverage|updates|blog)\b|\bfollow\s+live\s+(?:updates|coverage|text)\b|\bminute-by-minute\s+coverage\b)/i;
const BETTING_SPAM_RE =
  /(?:(?:^|\s)[+-]\d{3}\b|\b(?:betonline|draftkings|fanduel|bet365|betmgm|caesars|william\s*hill|paddy\s*power|betfair|sky\s*bet|ladbrokes|unibet|odds|moneyline|parlay|point\s*spread|betting|betting\s+preview|tip\s+of\s+the\s+day|free\s*picks|best\s*bets|betting\s+tips?|wager|bookmaker|bookmakers|accumulator)\b)/i;
const PROMO_OR_MAGAZINE_RE =
  /\b(?:in\s+this\s+issue|issue\s+\d+|magazine|podcast|podcasts|episode\s*\d*|listen\s+now|subscribe|watch\s+live|how\s+to\s+watch|where\s+to\s+watch|get\s+all\s+the\s+details\s+here|tv\s+channel|live\s+stream|out\s+now)\b/i;
const TRUNCATED_FRAGMENT_END_RE =
  /(?:^|\s)(?:The\s+\d+-year-old|(?:in|of|to|for|on|at|from|by|into|about|over|under|after|before|between|against|during)\s+(?:the|a|an|his|her|their)|with\s+(?:the|a|an)|ahead\s+of\s+(?:the|a|an)|according\s+to|set\s+to|poised\s+to|linked\s+with|interested\s+in|expected\s+to)\.\s*$/i;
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

function isEditorialClickbaitOrFluff(rawTitle, rawSnippet) {
  const title = decodeXmlEntities(String(rawTitle || '')).replace(/\s+/g, ' ').trim();
  const rawDesc = decodeXmlEntities(String(rawSnippet || '')).replace(/\s+/g, ' ').trim();
  const trunc = cleanTruncatedExcerpt(rawDesc);
  if (trunc.truncatedMidSentence) {
    return { reject: true, reason: 'truncated_excerpt' };
  }
  const snippet = trunc.text;
  const combined = `${title} ${snippet}`;

  if (!title) return { reject: true, reason: 'empty_title' };
  if (title.includes('?')) return { reject: true, reason: 'question_title' };
  if (LIVE_BLOG_TITLE_RE.test(title) || LIVE_BLOG_BOILERPLATE_RE.test(combined)) {
    return { reject: true, reason: 'live_blog' };
  }
  if (TRUNCATION_MARKER_RE.test(title) || TRUNCATED_FRAGMENT_END_RE.test(snippet)) {
    return { reject: true, reason: 'truncated_excerpt' };
  }
  if (QUOTE_TEASER_TITLE_RE.test(title)) return { reject: true, reason: 'quote_teaser' };
  if (BETTING_SPAM_RE.test(combined)) return { reject: true, reason: 'betting_spam' };
  if (PROMO_OR_MAGAZINE_RE.test(combined)) return { reject: true, reason: 'promo_or_magazine' };
  if (TABLOID_TEASER_RE.test(combined)) return { reject: true, reason: 'tabloid_teaser' };
  if (NON_NEWS_TITLE_RE.test(title)) return { reject: true, reason: 'non_news_format' };

  if (GENERIC_OVERVIEW_EN_RE.test(combined)) {
    const sig = extractEntitySignature(combined);
    if (sig.clubs.length === 0 && sig.persons.length === 0) {
      return { reject: true, reason: 'generic_overview_boilerplate' };
    }
  }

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
    return { reject: true, reason: trunc.hadTruncation ? 'truncated_excerpt' : 'short_description' };
  }

  return { reject: false, reason: 'ok' };
}

const DEPENDENT_SUBJECT_START_RE =
  /^(?:(?:The\s+)?(?:Striker|Forward|Winger|Midfielder|Defender|Goalkeeper|Keeper|Manager|Boss|Coach|Captain|Player|Star|Teenager|Club|Side|Team|Hosts|Visitors|Champions|Leaders)\b|(?:He|She|They|His|Her|Their|It|Its|This|That)\b|(?:After\s+the\s+(?:match|game|win|defeat|loss|draw)|Following\s+the\s+(?:match|game|win|defeat)|Speaking\s+(?:after|following)|In\s+(?:his|her|their|an)\s+(?:post-match|interview|remarks|comments)|Post-match|Having\s+said)\b|["'“‘])/i;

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

  await sleepImpl(MIN_FD_GAP_MS);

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
  espnMatches = [],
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

  const enrichedResults = attachEspnDetailsToScoreboard(res.snapshot.results, espnMatches);
  const enrichedSnapshot = { ...res.snapshot, results: enrichedResults };

  const payload = {
    updatedAt: TimestampClass ? TimestampClass.fromDate(now) : enrichedSnapshot.updatedAt,
    sourceUrl: FOOTBALL_DATA_SITE_URL,
    results: enrichedResults,
    fixtures: enrichedSnapshot.fixtures,
  };
  const bytes = Buffer.byteLength(JSON.stringify(enrichedSnapshot), 'utf8');

  if (db) {
    await db.collection('apps').doc('sports').collection('scoreboard').doc('latest').set(payload);
  }

  return {
    ok: true,
    written: Boolean(db),
    resultsCount: enrichedResults.length,
    fixturesCount: enrichedSnapshot.fixtures.length,
    detailAttached: enrichedResults.filter((r) => Boolean(r.detail)).length,
    bytes,
    errors: res.errors,
    snapshot: enrichedSnapshot,
    rawResults: res.rawResults || [],
    rawFixtures: res.rawFixtures || [],
  };
}

function compactFormString(rawForm) {
  return String(rawForm || '')
    .toUpperCase()
    .replace(/[^WDL]/g, '')
    .slice(-5);
}

function buildCompactTablesSnapshot(standingsByLeague = {}, now = new Date()) {
  const leagues = {};
  for (const lg of TABLE_LEAGUES) {
    const entry = standingsByLeague[lg.code];
    const rows = Array.isArray(entry?.table) ? entry.table : Array.isArray(entry?.total) ? entry.total : [];
    if (rows.length === 0) continue;
    leagues[lg.code] = rows.map((r) => ({
      pos: Number(r.position) || 0,
      team: String(r.team || '').trim(),
      tla: String(r.tla || '').trim().toUpperCase().slice(0, 4) || String(r.team || '').replace(/[^A-Za-z]/g, '').toUpperCase().slice(0, 3),
      p: Number(r.playedGames) || 0,
      w: Number(r.won) || 0,
      d: Number(r.draw) || 0,
      l: Number(r.lost) || 0,
      gd: Number(r.goalDifference) || 0,
      pts: Number(r.points) || 0,
      form: compactFormString(r.form),
    }));
  }
  return {
    updatedAt: now.toISOString(),
    sourceUrl: FOOTBALL_DATA_SITE_URL,
    leagues,
  };
}

async function syncLeagueTablesSnapshot({
  db,
  TimestampClass,
  apiKey = '',
  prefetchedStandings = {},
  leagues = TABLE_LEAGUES,
  now = new Date(),
  fetchImpl = fetch,
  sleepImpl = defaultSleep,
  timeoutMs = FOOTBALL_DATA_TIMEOUT_MS,
  logger = console,
} = {}) {
  const merged = {};
  for (const [code, st] of Object.entries(prefetchedStandings || {})) {
    const rows = Array.isArray(st?.table) ? st.table : Array.isArray(st?.total) ? st.total : [];
    if (rows.length > 0) merged[code] = { code, table: rows };
  }

  const missing = leagues.filter((lg) => !merged[lg.code]);
  const errors = [];
  let requestsMade = 0;

  if (String(apiKey || '').trim() && missing.length > 0) {
    const fetched = await fetchLeagueStandings({
      apiKey,
      leagues: missing,
      fetchImpl,
      sleepImpl,
      timeoutMs,
      logger,
    });
    requestsMade = fetched.requestsMade || 0;
    if (Array.isArray(fetched.errors)) errors.push(...fetched.errors);
    for (const [code, st] of Object.entries(fetched.standingsByLeague || {})) {
      if (st?.table?.length > 0) merged[code] = st;
    }
  }

  const snapshot = buildCompactTablesSnapshot(merged, now);
  const leagueCodes = Object.keys(snapshot.leagues);
  if (leagueCodes.length === 0) {
    return { ok: false, written: false, leaguesCount: 0, rowsCount: 0, bytes: 0, requestsMade, errors, snapshot: null };
  }

  const rowsCount = leagueCodes.reduce((sum, c) => sum + snapshot.leagues[c].length, 0);
  const bytes = Buffer.byteLength(JSON.stringify(snapshot), 'utf8');
  const payload = {
    updatedAt: TimestampClass ? TimestampClass.fromDate(now) : snapshot.updatedAt,
    sourceUrl: FOOTBALL_DATA_SITE_URL,
    leagues: snapshot.leagues,
  };

  if (db) {
    await db.collection('apps').doc('sports').collection('scoreboard').doc('tables').set(payload);
  }

  return {
    ok: true,
    written: Boolean(db),
    leaguesCount: leagueCodes.length,
    rowsCount,
    bytes,
    requestsMade,
    errors,
    snapshot,
  };
}

function deriveFplLeaderboards(players = [], { limit = FPL_BUCKET_LIMIT } = {}) {
  const cap = Math.max(1, Math.min(50, Number(limit) || FPL_BUCKET_LIMIT));
  const list = (Array.isArray(players) ? players : []).map((p) => ({
    id: Number(p.id) || 0,
    n: String(p.n || ''),
    fn: String(p.fn || p.n || ''),
    t: String(p.t || 'PL'),
    p: String(p.p || 'MID'),
    s: String(p.s || 'a'),
    ch: p.ch === undefined ? null : p.ch,
    nw: String(p.nw || ''),
    g: Number(p.g) || 0,
    a: Number(p.a) || 0,
    xg: Number(p.xg) || 0,
    xa: Number(p.xa) || 0,
    xgi: Number(p.xgi) || 0,
    m: Number(p.m) || 0,
    st: Number(p.st) || 0,
    cs: Number(p.cs) || 0,
    gc: Number(p.gc) || 0,
    xgc: Number(p.xgc) || 0,
    sv: Number(p.sv) || 0,
    yc: Number(p.yc) || 0,
    rc: Number(p.rc) || 0,
    bn: Number(p.bn) || 0,
    bp: Number(p.bp) || 0,
    f: Number(p.f) || 0,
    pts: Number(p.pts) || 0,
    pr: Number(p.pr) || 0,
    cc: Number(p.cc) || 0,
    ow: Number(p.ow) || 0,
    ti: Number(p.ti) || 0,
    to: Number(p.to) || 0,
  }));

  const ownStr = (v) => v.toFixed(1);

  const topScorers = [...list]
    .filter((p) => p.g > 0)
    .sort((a, b) => b.g - a.g || b.a - a.a || a.m - b.m || b.pts - a.pts)
    .slice(0, cap)
    .map(({ n, t, p, g, a, m, pts, ow }) => ({ n, t, p, g, a, m, pts, own: ownStr(ow) }));

  const topAssists = [...list]
    .filter((p) => p.a > 0)
    .sort((a, b) => b.a - a.a || b.g - a.g || a.m - b.m || b.pts - a.pts)
    .slice(0, cap)
    .map(({ n, t, p, g, a, m, pts, ow }) => ({ n, t, p, g, a, m, pts, own: ownStr(ow) }));

  const topPoints = [...list]
    .filter((p) => p.pts > 0)
    .sort((a, b) => b.pts - a.pts || b.g - a.g || b.a - a.a || a.m - b.m)
    .slice(0, cap)
    .map(({ n, t, p, g, a, pts, pr, ow }) => ({ n, t, p, g, a, pts, cost: pr, own: ownStr(ow) }));

  const topForm = [...list]
    .filter((p) => p.f > 0)
    .sort((a, b) => b.f - a.f || b.pts - a.pts || a.m - b.m)
    .slice(0, cap)
    .map(({ n, t, p, f, pts, pr, cc, ow }) => ({ n, t, p, f: f.toFixed(1), pts, cost: pr, cc, own: ownStr(ow) }));

  const cleanSheets = [...list]
    .filter((p) => (p.p === 'GK' || p.p === 'GKP' || p.p === 'DEF') && p.cs > 0)
    .sort((a, b) => b.cs - a.cs || b.sv - a.sv || b.pts - a.pts || a.m - b.m)
    .slice(0, cap)
    .map(({ n, t, p, cs, sv, pts, ow }) => ({ n, t, p, cs, sv, pts, own: ownStr(ow) }));

  const trendingIn = [...list]
    .filter((p) => p.ti > 0)
    .sort((a, b) => b.ti - a.ti || b.f - a.f || b.pts - a.pts)
    .slice(0, cap)
    .map(({ n, t, p, ti, f, pr, cc, ow }) => ({ n, t, p, tin: ti, f: f.toFixed(1), cost: pr, cc, own: ownStr(ow) }));

  const injuries = [...list]
    .filter((p) => p.s !== 'a' && p.nw.length > 0)
    .sort((a, b) => b.ow - a.ow || b.pts - a.pts)
    .slice(0, cap)
    .map(({ n, t, s, ch, nw, ow }) => ({ n, t, s, ch, news: nw, own: ownStr(ow) }));

  return { topScorers, topAssists, topPoints, topForm, cleanSheets, trendingIn, injuries };
}

function buildFplSnapshotFromBootstrap(data, now = new Date(), { limit = FPL_BUCKET_LIMIT } = {}) {
  const teams = Array.isArray(data?.teams) ? data.teams : [];
  const events = Array.isArray(data?.events) ? data.events : [];
  const elements = Array.isArray(data?.elements) ? data.elements : [];

  const teamById = new Map();
  for (const t of teams) {
    if (t && t.id != null) {
      teamById.set(Number(t.id), String(t.short_name || t.name || '').trim().toUpperCase().slice(0, 4));
    }
  }

  const nextEv = events.find((e) => e && e.is_next === true) || events.find((e) => e && e.is_current === true) || null;
  const nextGw = nextEv
    ? {
        id: Number(nextEv.id) || 0,
        name: String(nextEv.name || `GW${nextEv.id || ''}`).trim(),
        deadline: String(nextEv.deadline_time || '').trim(),
      }
    : null;

  const useEventTransfers = elements.some((el) => Number(el?.transfers_in_event) > 0);
  const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
  const r1 = (v) => Math.round((Number(v) || 0) * 10) / 10;

  const players = [];
  for (let idx = 0; idx < elements.length; idx++) {
    const el = elements[idx];
    const n = String(el?.web_name || el?.second_name || '').trim();
    if (!n) continue;

    const first = String(el?.first_name || '').trim();
    const second = String(el?.second_name || '').trim();
    const fullRaw = `${first} ${second}`.replace(/\s+/g, ' ').trim();
    const fn = fullRaw && fullRaw !== n ? fullRaw : '';

    const id = Number(el?.id) || idx + 1;
    const t = teamById.get(Number(el?.team)) || 'PL';
    const p = FPL_POS_CODES[Number(el?.element_type)] || 'MID';
    const s = String(el?.status || 'a').trim().toLowerCase() || 'a';
    const ch = el?.chance_of_playing_next_round == null ? null : Number(el.chance_of_playing_next_round);
    const rawNews = String(el?.news || '').replace(/\s+/g, ' ').trim();
    const nw = rawNews.length > 115 ? `${rawNews.slice(0, 112).trim()}…` : rawNews;

    const g = Number(el?.goals_scored) || 0;
    const a = Number(el?.assists) || 0;
    const xg = r2(el?.expected_goals);
    const xa = r2(el?.expected_assists);
    const xgi = r2(el?.expected_goal_involvements);
    const m = Number(el?.minutes) || 0;
    const st = Number(el?.starts) || 0;
    const cs = Number(el?.clean_sheets) || 0;
    const gc = Number(el?.goals_conceded) || 0;
    const xgc = r2(el?.expected_goals_conceded);
    const sv = Number(el?.saves) || 0;
    const yc = Number(el?.yellow_cards) || 0;
    const rc = Number(el?.red_cards) || 0;
    const bn = Number(el?.bonus) || 0;
    const bp = Number(el?.bps) || 0;
    const f = r1(el?.form);
    const pts = Number(el?.total_points) || 0;
    const pr = Number(el?.now_cost) || 0;
    const cc = Number(el?.cost_change_event) || 0;
    const ow = r1(el?.selected_by_percent);
    const ti = useEventTransfers ? Number(el?.transfers_in_event) || 0 : Number(el?.transfers_in) || 0;
    const to = useEventTransfers ? Number(el?.transfers_out_event) || 0 : Number(el?.transfers_out) || 0;

    const row = { id, n, t, p, pr, ow };
    if (fn) row.fn = fn;
    if (s !== 'a') row.s = s;
    if (ch !== null) row.ch = ch;
    if (nw) row.nw = nw;
    if (g) row.g = g;
    if (a) row.a = a;
    if (xg) row.xg = xg;
    if (xa) row.xa = xa;
    if (xgi) row.xgi = xgi;
    if (m) row.m = m;
    if (st) row.st = st;
    if (cs) row.cs = cs;
    if (gc) row.gc = gc;
    if (xgc) row.xgc = xgc;
    if (sv) row.sv = sv;
    if (yc) row.yc = yc;
    if (rc) row.rc = rc;
    if (bn) row.bn = bn;
    if (bp) row.bp = bp;
    if (f) row.f = f;
    if (pts) row.pts = pts;
    if (cc) row.cc = cc;
    if (ti) row.ti = ti;
    if (to) row.to = to;
    players.push(row);
  }

  players.sort((a, b) => (b.pts || 0) - (a.pts || 0) || (b.g || 0) - (a.g || 0) || (b.m || 0) - (a.m || 0) || (b.ow || 0) - (a.ow || 0));

  const snapshot = {
    schemaVersion: 2,
    updatedAt: now.toISOString(),
    nextGw,
    players,
  };

  let derivedCache = null;
  const getDerived = () => {
    if (!derivedCache) derivedCache = deriveFplLeaderboards(players, { limit });
    return derivedCache;
  };
  for (const key of ['topScorers', 'topAssists', 'topPoints', 'topForm', 'cleanSheets', 'trendingIn', 'injuries']) {
    Object.defineProperty(snapshot, key, {
      enumerable: false,
      configurable: true,
      get: () => getDerived()[key],
    });
  }

  return snapshot;
}

async function fetchFplSnapshot({
  fetchImpl = fetch,
  timeoutMs = FPL_FETCH_TIMEOUT_MS,
  now = new Date(),
  logger = console,
} = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(FPL_BOOTSTRAP_URL, {
      method: 'GET',
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        Accept: 'application/json',
      },
      signal: controller.signal,
    });
    if (!res.ok) {
      const msg = `FPL HTTP ${res.status}`;
      if (logger?.warn) logger.warn('FPL bootstrap fetch skipped', { status: res.status });
      return { ok: false, snapshot: null, error: msg };
    }
    const data = await res.json();
    const snapshot = buildFplSnapshotFromBootstrap(data, now);
    return { ok: true, snapshot, error: null };
  } catch (err) {
    const msg = err?.name === 'AbortError' ? `FPL timeout (${timeoutMs}ms)` : err?.message || String(err);
    if (logger?.warn) logger.warn('FPL bootstrap fetch failed gracefully', { error: msg });
    return { ok: false, snapshot: null, error: msg };
  } finally {
    clearTimeout(timer);
  }
}

async function syncFplSnapshot(
  db,
  { TimestampClass, fetchImpl = fetch, timeoutMs = FPL_FETCH_TIMEOUT_MS, now = new Date(), logger = console } = {}
) {
  try {
    const res = await fetchFplSnapshot({ fetchImpl, timeoutMs, now, logger });
    if (!res.ok || !res.snapshot) {
      return { ok: false, written: false, bytes: 0, error: res.error || 'fpl_unavailable', snapshot: null };
    }

    const bytes = Buffer.byteLength(JSON.stringify(res.snapshot), 'utf8');
    const payload = {
      schemaVersion: res.snapshot.schemaVersion || 2,
      updatedAt: TimestampClass ? TimestampClass.fromDate(now) : res.snapshot.updatedAt,
      nextGw: res.snapshot.nextGw,
      players: res.snapshot.players,
    };

    if (db) {
      await db.collection('apps').doc('sports').collection('scoreboard').doc('fpl_pl').set(payload);
    }

    const derived = deriveFplLeaderboards(res.snapshot.players);
    return {
      ok: true,
      written: Boolean(db),
      bytes,
      playerCount: res.snapshot.players.length,
      nextGw: res.snapshot.nextGw?.name || '',
      counts: {
        players: res.snapshot.players.length,
        scorers: derived.topScorers.length,
        assists: derived.topAssists.length,
        points: derived.topPoints.length,
        form: derived.topForm.length,
        cleanSheets: derived.cleanSheets.length,
        trendingIn: derived.trendingIn.length,
        injuries: derived.injuries.length,
      },
      snapshot: res.snapshot,
    };
  } catch (err) {
    const msg = err?.message || String(err);
    if (logger?.warn) logger.warn('syncFplSnapshot failed gracefully', { error: msg });
    return { ok: false, written: false, bytes: 0, error: msg, snapshot: null };
  }
}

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
    enTitle = `${home} plays at home against ${away} in ${compName}`;
    lines.push(
      `${home} plays at home against ${away} in ${compName}${dateStr ? ` on ${dateStr}` : ''}${timeStr ? ` at ${timeStr}` : ''}.`
    );
    lines.push(`${home} and ${away} meet in ${compName}${matchday ? ` Matchday ${matchday}` : ''}.`);
  }

  const finalLines = lines.slice(0, 3);
  const enBody = finalLines.join(' ');
  const canonicalIdUrl = `football-data://${compCode}/${match.id || `${isoDay}-${home}-${away}`}`;
  return {
    articleId: buildArticleId(canonicalIdUrl),
    type: 'MATCH',
    tag,
    src: compName,
    url: '',
    publishedAt: validPubDate,
    enTitle,
    enBody,
    enSummary: enBody,
    summaryLines: finalLines,
  };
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

function formatGoalDiff(gd) {
  const n = Number(gd) || 0;
  return n > 0 ? `+${n}` : String(n);
}

function formatDayAndDateUtc(utcIso) {
  const d = new Date(String(utcIso || ''));
  if (Number.isNaN(d.getTime())) return '';
  const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  return `${days[d.getUTCDay()]}, ${d.getUTCDate()} ${MONTH_NAMES_EN[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

async function fetchLeagueStandings({
  apiKey,
  leagues = STANDINGS_LEAGUES,
  fetchImpl = fetch,
  sleepImpl = defaultSleep,
  timeoutMs = FOOTBALL_DATA_TIMEOUT_MS,
  logger = console,
} = {}) {
  const token = String(apiKey || '').trim();
  if (!token) return { standingsByLeague: {}, errors: [], requestsMade: 0 };

  const standingsByLeague = {};
  const errors = [];
  let requestsMade = 0;

  for (let i = 0; i < leagues.length; i++) {
    const lg = leagues[i];
    if (i > 0) await sleepImpl(MIN_FD_GAP_MS);
    try {
      requestsMade++;
      const json = await fetchFootballDataJson(
        `https://api.football-data.org/v4/competitions/${encodeURIComponent(lg.code)}/standings`,
        { apiKey: token, label: `standings:${lg.code}`, fetchImpl, sleepImpl, timeoutMs, logger }
      );
      const list = Array.isArray(json?.standings) ? json.standings : [];
      const total = list.find((s) => String(s?.type || '').toUpperCase() === 'TOTAL') || list[0];
      const table = (Array.isArray(total?.table) ? total.table : [])
        .map((row) => ({
          position: Number(row?.position) || 0,
          teamId: Number(row?.team?.id) || 0,
          team: String(row?.team?.shortName || row?.team?.name || '').trim(),
          tla: String(row?.team?.tla || '').trim().toUpperCase().slice(0, 4),
          playedGames: Number(row?.playedGames) || 0,
          won: Number(row?.won) || 0,
          draw: Number(row?.draw) || 0,
          lost: Number(row?.lost) || 0,
          points: Number(row?.points) || 0,
          goalsFor: Number(row?.goalsFor) || 0,
          goalsAgainst: Number(row?.goalsAgainst) || 0,
          goalDifference: Number(row?.goalDifference) || 0,
          form: String(row?.form || '').trim(),
        }))
        .filter((r) => r.position > 0 && r.team);

      if (table.length > 0) {
        standingsByLeague[lg.code] = {
          code: lg.code,
          tag: lg.tag,
          name: lg.name,
          matchday: Number(json?.season?.currentMatchday) || table[0].playedGames || null,
          table,
        };
      }
    } catch (err) {
      errors.push({ feed: `football-data:standings:${lg.code}`, error: err?.message || String(err) });
      if (logger?.warn) {
        logger.warn('football-data standings fetch warning', { comp: lg.code, error: err?.message || String(err) });
      }
    }
  }

  return { standingsByLeague, errors, requestsMade };
}

function detectFormStreak(formStr) {
  const parts = String(formStr || '')
    .toUpperCase()
    .split(/[^WDL]+/)
    .filter((c) => c === 'W' || c === 'D' || c === 'L');
  if (parts.length < 4) return null;

  const countFromStart = (ch) => {
    let n = 0;
    for (let i = 0; i < parts.length && parts[i] === ch; i++) n++;
    return n;
  };
  const countFromEnd = (ch) => {
    let n = 0;
    for (let i = parts.length - 1; i >= 0 && parts[i] === ch; i--) n++;
    return n;
  };

  const wRun = Math.max(countFromStart('W'), countFromEnd('W'));
  if (wRun >= 4) return { kind: 'W', count: wRun };
  const lRun = Math.max(countFromStart('L'), countFromEnd('L'));
  if (lRun >= 4) return { kind: 'L', count: lRun };
  return null;
}

function buildFormulaStories({
  standingsByLeague = {},
  rawResults = [],
  rawFixtures = [],
  maxStories = MAX_FORMULA_STORIES_PER_RUN,
  now = new Date(),
} = {}) {
  const dayKey = now.toISOString().slice(0, 10);
  const compMeta = {};
  for (const lg of [...STANDINGS_LEAGUES, ...FOOTBALL_DATA_COMPETITIONS]) {
    compMeta[lg.code] = { code: lg.code, tag: lg.tag, name: lg.name };
  }

  const buckets = {
    BIG_FIXTURE: [],
    MATCH_HIGHLIGHT: [],
    TITLE_RACE: [],
    FORM_STREAK: [],
    TABLE_BATTLE: [],
  };

  const makeStory = ({ key, formula, tag, src, publishedAt, enTitle, lines, priority = 0 }) => {
    const cleanLines = lines.filter(Boolean).slice(0, 3);
    const enBody = cleanLines.join(' ');
    return {
      articleId: buildArticleId(`football-data-formula://${formula}/${key}`),
      type: 'MATCH',
      formula,
      tag,
      src,
      url: '',
      publishedAt: publishedAt instanceof Date && !Number.isNaN(publishedAt.getTime()) ? publishedAt : now,
      enTitle,
      enBody,
      enSummary: enBody,
      summaryLines: cleanLines,
      _priority: priority,
    };
  };

  const teamRowByLeague = {};
  for (const [code, lg] of Object.entries(standingsByLeague)) {
    const map = new Map();
    for (const row of lg.table || []) {
      if (row.teamId) map.set(`id:${row.teamId}`, row);
      map.set(`name:${row.team.toLowerCase()}`, row);
    }
    teamRowByLeague[code] = map;
  }

  for (const [code, lg] of Object.entries(standingsByLeague)) {
    const table = lg.table || [];
    if (table.length < 6) continue;
    const p1 = table[0];
    const p2 = table[1];
    const gap12 = p1.points - p2.points;

    const titleLines =
      gap12 === 0
        ? [
            `${p1.team} lead ${lg.name} on goal difference ahead of ${p2.team}, with both clubs on ${p1.points} points after ${p1.playedGames} matches.`,
            `${p1.team} hold a goal difference of ${formatGoalDiff(p1.goalDifference)} compared to ${p2.team}'s ${formatGoalDiff(p2.goalDifference)}.`,
          ]
        : [
            `${p1.team} lead ${lg.name} with ${p1.points} points after ${p1.playedGames} matches, sitting ${gap12} ${gap12 === 1 ? 'point' : 'points'} ahead of second-placed ${p2.team} on ${p2.points} points.`,
            `${p1.team} hold a goal difference of ${formatGoalDiff(p1.goalDifference)} compared to ${p2.team}'s ${formatGoalDiff(p2.goalDifference)}.`,
          ];
    buckets.TITLE_RACE.push(
      makeStory({
        key: `${code}-${dayKey}-${p1.playedGames}`,
        formula: 'TITLE_RACE',
        tag: lg.tag,
        src: lg.name,
        publishedAt: now,
        enTitle: `${lg.name} title race: ${p1.team} lead ${p2.team}`,
        lines: titleLines,
        priority: gap12 <= 3 ? 100 - gap12 : 70,
      })
    );

    for (const row of table) {
      const streak = detectFormStreak(row.form);
      if (!streak) continue;
      const isWin = streak.kind === 'W';
      const lines = isWin
        ? [
            `${row.team} have won ${streak.count} consecutive ${lg.name} matches to sit ${ordinalEn(row.position)} in the table.`,
            `They have collected ${row.points} points from ${row.playedGames} matches with a goal difference of ${formatGoalDiff(row.goalDifference)}.`,
          ]
        : [
            `${row.team} have lost ${streak.count} consecutive ${lg.name} matches, leaving them ${ordinalEn(row.position)} in the standings.`,
            `They currently sit on ${row.points} points after ${row.playedGames} matches with a goal difference of ${formatGoalDiff(row.goalDifference)}.`,
          ];
      buckets.FORM_STREAK.push(
        makeStory({
          key: `${code}-${row.team.toLowerCase()}-${streak.kind}${streak.count}-${dayKey}`,
          formula: 'FORM_STREAK',
          tag: lg.tag,
          src: lg.name,
          publishedAt: now,
          enTitle: `${row.team} ${streak.count}-match ${lg.name} ${isWin ? 'winning' : 'losing'} streak`,
          lines,
          priority: streak.count * 15 + (row.position <= 6 ? 20 : 0),
        })
      );
    }

    const p4 = table[3];
    const p5 = table[4];
    if (p4 && p5 && p4.points - p5.points <= 2) {
      const g45 = p4.points - p5.points;
      const gamesClause =
        p4.playedGames === p5.playedGames
          ? `Both clubs have played ${p4.playedGames} matches this season.`
          : `${p4.team} have played ${p4.playedGames} matches while ${p5.team} have played ${p5.playedGames}.`;
      buckets.TABLE_BATTLE.push(
        makeStory({
          key: `${code}-top4-${dayKey}-${p4.playedGames}`,
          formula: 'TABLE_BATTLE',
          tag: lg.tag,
          src: lg.name,
          publishedAt: now,
          enTitle: `${lg.name} top-four race: ${p4.team} and ${p5.team}`,
          lines: [
            `The race for a top-four place in ${lg.name} remains tight, with fourth-placed ${p4.team} on ${p4.points} points and fifth-placed ${p5.team} ${g45 === 0 ? 'level on points' : `just ${g45} ${g45 === 1 ? 'point' : 'points'} behind on ${p5.points}`}.`,
            gamesClause,
          ],
          priority: 90 - g45 * 5,
        })
      );
    }

    const relIdx = table.length >= 20 ? 17 : table.length - 3;
    const safeRow = table[relIdx - 1];
    const relRow = table[relIdx];
    if (safeRow && relRow && safeRow.points - relRow.points <= 2) {
      const gRel = safeRow.points - relRow.points;
      buckets.TABLE_BATTLE.push(
        makeStory({
          key: `${code}-rel-${dayKey}-${safeRow.playedGames}`,
          formula: 'TABLE_BATTLE',
          tag: lg.tag,
          src: lg.name,
          publishedAt: now,
          enTitle: `${lg.name} relegation battle: ${safeRow.team} and ${relRow.team}`,
          lines: [
            `The ${lg.name} relegation battle remains tight, with ${ordinalEn(safeRow.position)}-placed ${safeRow.team} on ${safeRow.points} points sitting ${gRel === 0 ? 'level on points with' : `${gRel} ${gRel === 1 ? 'point' : 'points'} above`} ${ordinalEn(relRow.position)}-placed ${relRow.team} on ${relRow.points} points.`,
            `${relRow.team} have played ${relRow.playedGames} matches this season with a goal difference of ${formatGoalDiff(relRow.goalDifference)}.`,
          ],
          priority: 85 - gRel * 5,
        })
      );
    }
  }

  for (const m of rawFixtures) {
    const status = String(m?.status || '').toUpperCase();
    if (status !== 'TIMED' && status !== 'SCHEDULED') continue;
    const code = String(m?.competition?.code || '').toUpperCase();
    const lg = standingsByLeague[code];
    const map = teamRowByLeague[code];
    if (!lg || !map) continue;

    const hName = String(m?.homeTeam?.shortName || m?.homeTeam?.name || '').trim();
    const aName = String(m?.awayTeam?.shortName || m?.awayTeam?.name || '').trim();
    const hRow = map.get(`id:${m?.homeTeam?.id}`) || map.get(`name:${hName.toLowerCase()}`);
    const aRow = map.get(`id:${m?.awayTeam?.id}`) || map.get(`name:${aName.toLowerCase()}`);
    if (!hRow || !aRow || hRow.position > 6 || aRow.position > 6) continue;

    const utcDate = String(m?.utcDate || '');
    const dayDate = formatDayAndDateUtc(utcDate);
    const timeStr = utcDate.slice(11, 16);
    const lines = [
      `A top-six ${lg.name} clash takes place on ${dayDate} as ${ordinalEn(hRow.position)}-placed ${hRow.team} plays at home against ${ordinalEn(aRow.position)}-placed ${aRow.team}.`,
      `${hRow.team} enter the match on ${hRow.points} points from ${hRow.playedGames} games, while ${aRow.team} have ${aRow.points} points from ${aRow.playedGames} games.`,
    ];
    if (timeStr) {
      lines.push(`Kickoff is scheduled for ${timeStr} in ${lg.name}.`);
    }
    buckets.BIG_FIXTURE.push(
      makeStory({
        key: `${code}-${m.id || `${hRow.team}-${aRow.team}`}`,
        formula: 'BIG_FIXTURE',
        tag: lg.tag,
        src: lg.name,
        publishedAt: now,
        enTitle: `${lg.name} top-six clash: ${hRow.team} vs ${aRow.team}`,
        lines,
        priority: 120 - (hRow.position + aRow.position) * 5,
      })
    );
  }

  for (const m of rawResults) {
    if (String(m?.status || '').toUpperCase() !== 'FINISHED') continue;
    const code = String(m?.competition?.code || '').toUpperCase();
    const meta = compMeta[code];
    if (!meta) continue;

    const home = String(m?.homeTeam?.shortName || m?.homeTeam?.name || '').trim();
    const away = String(m?.awayTeam?.shortName || m?.awayTeam?.name || '').trim();
    const ft = m?.score?.fullTime || {};
    const ht = m?.score?.halfTime || {};
    if (!home || !away || typeof ft.home !== 'number' || typeof ft.away !== 'number') continue;

    const margin = Math.abs(ft.home - ft.away);
    const totalGoals = ft.home + ft.away;
    const hasHt = typeof ht.home === 'number' && typeof ht.away === 'number';
    const homeComeback = hasHt && ht.home < ht.away && ft.home > ft.away;
    const awayComeback = hasHt && ht.away < ht.home && ft.away > ft.home;
    const isComeback = homeComeback || awayComeback;

    if (!isComeback && margin < 3 && totalGoals < 5) continue;

    const utcDate = String(m?.utcDate || '');
    const dateStr = formatHumanUtcDate(utcDate);
    const matchday = m?.matchday ? Number(m.matchday) : null;
    const pubDate = utcDate ? new Date(utcDate) : now;
    const lines = [];
    let enTitle = '';
    let priority = 80;

    if (isComeback) {
      const winner = homeComeback ? home : away;
      const loser = homeComeback ? away : home;
      const wScore = homeComeback ? ft.home : ft.away;
      const lScore = homeComeback ? ft.away : ft.home;
      const htL = homeComeback ? ht.away : ht.home;
      const htW = homeComeback ? ht.home : ht.away;
      enTitle = `${winner} comeback win over ${loser} (${wScore}-${lScore})`;
      lines.push(
        `${winner} completed a comeback to defeat ${loser} ${wScore}-${lScore} in ${meta.name}${matchday ? ` Matchday ${matchday}` : ''}${dateStr ? ` on ${dateStr}` : ''}.`
      );
      lines.push(`${loser} led ${htL}-${htW} at halftime before ${winner} turned the match around in the second half.`);
      priority = 115 + totalGoals;
    } else if (margin >= 3) {
      const homeWon = ft.home > ft.away;
      const winner = homeWon ? home : away;
      const loser = homeWon ? away : home;
      const wScore = homeWon ? ft.home : ft.away;
      const lScore = homeWon ? ft.away : ft.home;
      enTitle = `${winner} beat ${loser} ${wScore}-${lScore} in ${meta.name}`;
      lines.push(
        `${winner} recorded a decisive ${wScore}-${lScore} ${homeWon ? 'victory' : 'away victory'} over ${loser} in ${meta.name}${matchday ? ` Matchday ${matchday}` : ''}${dateStr ? ` on ${dateStr}` : ''}.`
      );
      if (hasHt) {
        lines.push(`The halftime score was ${home} ${ht.home}-${ht.away} ${away}.`);
      }
      priority = 95 + margin * 5;
    } else {
      enTitle = `${home} ${ft.home}-${ft.away} ${away} thriller in ${meta.name}`;
      lines.push(
        `${home} and ${away} produced a ${totalGoals}-goal ${meta.name} contest${matchday ? ` in Matchday ${matchday}` : ''}${dateStr ? ` on ${dateStr}` : ''}, finishing ${home} ${ft.home}-${ft.away} ${away}.`
      );
      if (hasHt) {
        lines.push(`The halftime score was ${home} ${ht.home}-${ht.away} ${away}.`);
      }
      priority = 90 + totalGoals * 3;
    }

    buckets.MATCH_HIGHLIGHT.push(
      makeStory({
        key: `${code}-${m.id || `${home}-${away}`}`,
        formula: 'MATCH_HIGHLIGHT',
        tag: meta.tag,
        src: meta.name,
        publishedAt: pubDate,
        enTitle,
        lines,
        priority,
      })
    );
  }

  const order = ['BIG_FIXTURE', 'MATCH_HIGHLIGHT', 'TITLE_RACE', 'FORM_STREAK', 'TABLE_BATTLE'];
  for (const k of order) {
    buckets[k].sort((a, b) => b._priority - a._priority);
  }

  const picked = [];
  const usedKeys = new Set();
  const leagueCounts = new Map();
  let progressed = true;
  while (picked.length < maxStories && progressed) {
    progressed = false;
    for (const k of order) {
      if (picked.length >= maxStories) break;
      const q = buckets[k];
      while (q.length > 0) {
        const cand = q.shift();
        if (usedKeys.has(cand.articleId)) continue;
        const lgCnt = leagueCounts.get(cand.tag) || 0;
        if (lgCnt >= 2 && picked.length < maxStories - 1 && q.length > 0) continue;
        usedKeys.add(cand.articleId);
        leagueCounts.set(cand.tag, lgCnt + 1);
        delete cand._priority;
        picked.push(cand);
        progressed = true;
        break;
      }
    }
  }

  return picked;
}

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

function parseRssXml(xmlString, feedMeta, { now = new Date(), maxAgeHours = MAX_RSS_AGE_HOURS, diagnostics = null } = {}) {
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
    bumpSourceStat(diagnostics, tag, 'fetched', 1);
    const rawTitle = extractTagContent(block, ['title']);
    const rawDesc = extractTagContent(block, ['description', 'summary']);
    const rawEncoded = extractTagContent(block, ['content:encoded', 'content']);
    const descClean = scrubRssSnippetBylines(stripHtmlToSnippet(rawDesc, MAX_SNIPPET_CHARS));
    const encodedClean = scrubRssSnippetBylines(stripHtmlToSnippet(rawEncoded, MAX_SNIPPET_CHARS));
    const enSnippet = encodedClean.length > descClean.length + 40 ? encodedClean : descClean;

    const rawDate = extractTagContent(block, ['pubDate', 'published', 'updated', 'dc:date']);
    const rawLink = extractAtomLink(block) || extractTagContent(block, ['guid']);

    const isSocialRss =
      String(feedMeta?.sourceType || '').toLowerCase() === 'social_rss' ||
      /bsky\.app\/profile\/|mastodon\./i.test(String(feedMeta?.url || ''));

    const rawTitleClean = scrubRssSnippetBylines(stripHtmlToSnippet(rawTitle, 220)).replace(/\.$/, '').trim();
    const rawSocialText = isSocialRss ? String(enSnippet || rawTitleClean).trim() : '';

    if (isSocialRss) {
      if (/^@/.test(rawSocialText) || /^@/.test(rawTitleClean)) {
        bumpRejection(diagnostics, 'social_reply');
        continue;
      }
      if (SOCIAL_PROMO_AD_RE.test(rawSocialText) || SOCIAL_PROMO_AD_RE.test(rawTitleClean)) {
        bumpRejection(diagnostics, 'social_promo_ad');
        continue;
      }
    }

    const socialScrubbedSnippet = isSocialRss ? scrubSocialRssText(enSnippet) : enSnippet;
    const socialScrubbedTitle = isSocialRss ? scrubSocialRssText(rawTitleClean) : rawTitleClean;
    const enTitle = socialScrubbedTitle || (isSocialRss ? deriveSocialRssTitle(socialScrubbedSnippet) : '');
    const url = canonicalizeUrl(rawLink);

    if (!enTitle || !url) {
      bumpRejection(diagnostics, 'empty_title_or_url');
      continue;
    }

    if (isSocialRss) {
      const cleanSocialBody = String(socialScrubbedSnippet || enTitle).trim();
      const minLen = Number(feedMeta?.minChars) || SOCIAL_RSS_MIN_CHARS_DEFAULT;
      if (cleanSocialBody.length < minLen) {
        bumpRejection(diagnostics, 'social_too_short');
        continue;
      }
    }

    const publishedAt = parsePubDate(rawDate);
    if (!publishedAt) {
      bumpRejection(diagnostics, 'invalid_date');
      continue;
    }
    const effectiveMaxAgeMs =
      /news\.google\.com\/rss.*when:7d/i.test(String(feedMeta?.url || '')) ? 168 * 3600 * 1000 : maxAgeMs;
    if (nowMs - publishedAt.getTime() > effectiveMaxAgeMs) {
      bumpRejection(diagnostics, 'too_old');
      continue;
    }

    const isGoogleNews =
      String(feedMeta?.sourceType || '').toLowerCase() === 'google_news' ||
      /news\.google\.com\/rss/i.test(String(feedMeta?.url || ''));

    let cleanTitle = enTitle;
    let workingSnippet = isSocialRss ? socialScrubbedSnippet : enSnippet;
    if (isGoogleNews) {
      cleanTitle = cleanGoogleNewsTitle(enTitle);
      // Reject 1-3 word athlete profile pages and non-news profile URLs
      const titleWords = cleanTitle.split(/\s+/).filter(Boolean);
      if (titleWords.length < 4 || ATHLETE_PROFILE_URL_RE.test(url)) {
        bumpRejection(diagnostics, 'google_news_profile_or_short_title');
        continue;
      }
      // Strip Google News HTML anchor boilerplate from description
      workingSnippet = String(enSnippet || '')
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (isPoliticalNoise(cleanTitle, workingSnippet)) {
        bumpRejection(diagnostics, 'politics_blocked');
        continue;
      }
    }

    // G2: Unified source selection filter (women's football, live blogs, promo tails, low-info, junk)
    const g2Check = shouldRejectSource({
      title: cleanTitle,
      snippet: workingSnippet,
      url,
      categories: [],
      checkThin: false,
    });
    if (g2Check.reject) {
      const diagKey =
        g2Check.reason === 'womens_football'
          ? 'womens_football_blocked'
          : g2Check.reason === 'celebrity_fluff'
            ? 'celebrity_fluff'
            : g2Check.reason === 'politics_blocked'
              ? 'politics_blocked'
              : `g2_${g2Check.reason}`;
      bumpRejection(diagnostics, diagKey);
      continue;
    }
    workingSnippet = g2Check.cleanedSnippet || workingSnippet;

    // Hard global blocks: zero women's football, zero celebrity/Hollywood fluff
    if (isWomensFootballNoise(cleanTitle, workingSnippet, url)) {
      bumpRejection(diagnostics, 'womens_football_blocked');
      continue;
    }
    if (isCelebrityFluff(cleanTitle, workingSnippet)) {
      bumpRejection(diagnostics, 'celebrity_fluff');
      continue;
    }

    const isCyclingFeed =
      String(feedMeta?.sport || '').toLowerCase() === 'cycling' ||
      String(tag || '').toUpperCase() === 'CYC' ||
      /cyclingnews|cyclingweekly|velowire|sport\/cycling|biniam|movistar|astana|amani/i.test(String(feedMeta?.url || ''));
    const isAthleticsFeed =
      String(feedMeta?.sport || '').toLowerCase() === 'athletics' ||
      String(tag || '').toUpperCase() === 'ATHL' ||
      /athleticsweekly|letsrun|worldathletics|athletics\.africa|sport\/athletics|kejelcha|seare|diamond\+league/i.test(String(feedMeta?.url || ''));
    const sport = isCyclingFeed ? 'cycling' : isAthleticsFeed ? 'athletics' : 'football';
    const itemTag = isCyclingFeed ? 'CYC' : isAthleticsFeed ? 'ATHL' : tag;
    const hornMatch = (isCyclingFeed || isAthleticsFeed) && isHornPriorityMatch(cleanTitle, workingSnippet);

    if (isCyclingFeed || isAthleticsFeed) {
      if (isPoliticalNoise(cleanTitle, workingSnippet)) {
        bumpRejection(diagnostics, 'politics_blocked');
        continue;
      }
    }

    if (isCyclingFeed) {
      const cycCheck = isCyclingGearOrPromoNoise(cleanTitle, workingSnippet);
      if (cycCheck.reject && !(isGoogleNews && hornMatch && cycCheck.reason === 'cycling_truncated_or_stub')) {
        bumpRejection(diagnostics, cycCheck.reason || 'cycling_noise');
        continue;
      }
    } else if (isAthleticsFeed) {
      const athlCheck = isAthleticsGearOrPromoNoise(cleanTitle, workingSnippet);
      if (athlCheck.reject && !(isGoogleNews && hornMatch && athlCheck.reason === 'athletics_truncated_or_stub')) {
        bumpRejection(diagnostics, athlCheck.reason || 'athletics_noise');
        continue;
      }
    } else {
      if (feedMeta.footballOnly && !isFootballStory(cleanTitle, workingSnippet)) {
        bumpRejection(diagnostics, 'non_football');
        continue;
      }

      const editorialCheck = isEditorialClickbaitOrFluff(cleanTitle, workingSnippet);
      if (editorialCheck.reject) {
        bumpRejection(diagnostics, editorialCheck.reason || 'editorial_fluff');
        continue;
      }

      if (!isGoogleNews && !isSocialRss) {
        const g2Thin = shouldRejectSource({ title: cleanTitle, snippet: workingSnippet, url, categories: [], checkThin: true });
        if (g2Thin.reject) {
          bumpRejection(diagnostics, `g2_${g2Thin.reason}`);
          continue;
        }
      }
    }

    const cleanSnippet = cleanTruncatedExcerpt(workingSnippet).text || workingSnippet || cleanTitle;

    const articleId = buildArticleId(url);
    if (seenIds.has(articleId)) {
      bumpRejection(diagnostics, 'dup_in_feed');
      continue;
    }
    seenIds.add(articleId);

    const summarized = summarizeEnglishForTranslation(cleanTitle, cleanSnippet, { maxSentences: 3 });
    const leadCheck = needsInlineLead(cleanTitle, summarized.enBody);
    const allowStitch = leadCheck.prepend && shouldStitchHeadline(cleanTitle, summarized.enBody);
    const inlineLead = allowStitch ? leadCheck.cleanTitle : '';
    const fullEnBody = inlineLead ? `${inlineLead}: ${summarized.enBody}` : summarized.enBody;
    const badgeInfo = classifyStoryBadge(summarized.headline || cleanTitle, fullEnBody, { type: 'NEWS' });
    const basePrio = Number(badgeInfo?.editorialPriority) || 75;
    const isMajorMeet = (isCyclingFeed || isAthleticsFeed) && !hornMatch && MAJOR_GLOBAL_MEET_PATTERNS.test(`${cleanTitle} ${workingSnippet}`);
    const editorialPriority = hornMatch
      ? Math.min(95, basePrio + 20)
      : isMajorMeet
        ? Math.min(82, basePrio + 5)
        : basePrio;

    items.push({
      articleId,
      sport,
      type: 'NEWS',
      tag: itemTag,
      src: feedMeta.sourceName || itemTag,
      ...(isGoogleNews ? { sourceType: 'google_news' } : isSocialRss ? { sourceType: 'social_rss', tier: feedMeta.tier || 'primary' } : {}),
      ...(hornMatch ? { hornHighlight: true } : {}),
      editorialPriority,
      url,
      publishedAt,
      enTitle: summarized.headline || enTitle,
      inlineLead,
      enBody: fullEnBody,
      enSummary: fullEnBody,
      summaryLines: summarized.lines,
      ...(badgeInfo.storyTag ? { storyTag: badgeInfo.storyTag, storyBadgeTi: badgeInfo.storyBadgeTi } : {}),
    });
  }

  return items;
}

async function fetchRssFeedItems(
  feedMeta,
  { fetchImpl = fetch, timeoutMs, now = new Date(), activeLeagues = 'ALL', fplPlayers = [], diagnostics = null } = {}
) {
  const isSocial =
    String(feedMeta?.sourceType || '').toLowerCase() === 'social_rss' ||
    /bsky\.app\/profile\/|mastodon\./i.test(String(feedMeta?.url || ''));
  const effectiveTimeout = Number.isFinite(Number(timeoutMs)) ? Number(timeoutMs) : isSocial ? SOCIAL_RSS_TIMEOUT_MS : RSS_FETCH_TIMEOUT_MS;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), effectiveTimeout);
  const tag = feedMeta.tag || deriveShortTag(feedMeta.sourceName, feedMeta.url);
  try {
    const res = await fetchImpl(feedMeta.url, {
      method: 'GET',
      headers: {
        'User-Agent': 'FiskaSport/2.1 (+https://fiskasport.com)',
        Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml',
      },
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`RSS HTTP ${res.status} for ${feedMeta.sourceName}`);
    const xml = await res.text();
    const parsed = parseRssXml(xml, feedMeta, { now, diagnostics });
    const activeCfg = resolveActiveLeagues(activeLeagues);
    if (activeCfg.codes.length < 6) {
      const kept = [];
      for (const it of parsed) {
        if (isActiveLeagueStory(it.enTitle, it.enBody || it.enSummary, { activeLeagues: activeCfg.codes, fplPlayers })) {
          kept.push(it);
        } else {
          bumpRejection(diagnostics, 'inactive_league');
        }
      }
      bumpSourceStat(diagnostics, tag, 'kept', kept.length);
      return kept;
    }
    bumpSourceStat(diagnostics, tag, 'kept', parsed.length);
    return parsed;
  } finally {
    clearTimeout(timer);
  }
}

function classifyStoryBadge(enTitle = '', enBody = '', { type = 'NEWS', formula = '' } = {}) {
  const fUp = String(formula || '').trim().toUpperCase();
  if (fUp === 'FAV_CLUB_HT') return { storyTag: 'HT', storyBadgeTi: STORY_BADGE_MAP.HT };
  if (fUp === 'FAV_CLUB_FT') return { storyTag: 'FT', storyBadgeTi: STORY_BADGE_MAP.FT };
  if (String(type || 'NEWS').toUpperCase() === 'MATCH') {
    return { storyTag: '', storyBadgeTi: '' };
  }

  const titleText = String(enTitle || '').trim();
  const text = `${titleText} ${String(enBody || '')}`.trim();
  if (!text) return { storyTag: '', storyBadgeTi: '' };

  if (/\b(?:will\s+face|set\s+to\s+face|to\s+face|faces?\s+(?:a\s+trip|away|at\s+home)|ahead\s+of\s+(?:the\s+)?(?:clash|match|fixture|derby|tie))\b/i.test(titleText)) {
    return { storyTag: 'FIXTURE', storyBadgeTi: '[መደብ]' };
  }
  if (/\b(?:official|officially|confirmed|announces?|announced|appointed|appoints|unveiled|club\s+statement)\b/i.test(text)) {
    return { storyTag: 'OFFICIAL', storyBadgeTi: STORY_BADGE_MAP.OFFICIAL };
  }
  if (/\b(?:breaking|sacked|fired|dismissed|resigns?|steps?\s+down|points?\s+deduction|charged\s+by|stripped\s+of|banned\s+for|suspended\s+for)\b/i.test(titleText)) {
    return { storyTag: 'BREAKING', storyBadgeTi: STORY_BADGE_MAP.BREAKING };
  }
  const rumorRe = /\b(?:rumou?rs?|linked\s+with|eyeing|eyes\s+move|target(?:s|ing)?|interest(?:ed)?\s+in|monitor(?:s|ing)?|weigh(?:s|ing)?\s+up|plot(?:s|ting)?|set\s+to\s+bid|transfer\s+race|rival(?:s)?\s+for|want(?:s)?\s+to\s+sign|talks\s+over)\b/i;
  if (rumorRe.test(titleText)) {
    return { storyTag: 'RUMOR', storyBadgeTi: STORY_BADGE_MAP.RUMOR };
  }
  // Require injury terms in the headline OR explicit injury/absence phrasing in body (avoids false positives on transfer quotes)
  if (
    /\b(?:injur(?:y|ed|ies)|ruled\s+out|hamstring|acl|knee|ankle|calf|groin|thigh|surgery|sidelined|fitness\s+doubt|fracture|ligament)\b/i.test(titleText) ||
    /\b(?:ruled\s+out\s+(?:for|with)|suffered\s+(?:an?\s+)?(?:hamstring|acl|knee|ankle|calf|groin|thigh)\s+injury|undergo(?:ne)?\s+surgery)\b/i.test(text)
  ) {
    return { storyTag: 'INJURY', storyBadgeTi: STORY_BADGE_MAP.INJURY };
  }
  if (/\b(?:contract|extension|extends?|extended|new\s+deal|signs?\s+(?:a\s+)?new|signs?\s+for|agrees?\s+(?:a\s+)?deal|permanent\s+deal|release\s+clause|buyout\s+clause)\b/i.test(text)) {
    return { storyTag: 'CONTRACT', storyBadgeTi: STORY_BADGE_MAP.CONTRACT };
  }
  if (rumorRe.test(text)) {
    return { storyTag: 'RUMOR', storyBadgeTi: STORY_BADGE_MAP.RUMOR };
  }
  return { storyTag: '', storyBadgeTi: '' };
}

async function fetchEspnSoccerNews({
  activeLeagues = DEFAULT_ACTIVE_LEAGUES,
  fetchImpl = fetch,
  timeoutMs = RSS_FETCH_TIMEOUT_MS,
  now = new Date(),
  maxAgeHours = MAX_RSS_AGE_HOURS,
  fplPlayers = [],
  diagnostics = null,
  logger = console,
} = {}) {
  const activeCfg = resolveActiveLeagues(activeLeagues);
  const codes = Object.keys(ESPN_NEWS_ENDPOINTS).filter((c) => activeCfg.set.has(c));
  if (codes.length === 0) return [];

  const nowMs = now instanceof Date ? now.getTime() : Date.now();
  const maxAgeMs = Math.max(1, Number(maxAgeHours) || MAX_RSS_AGE_HOURS) * 3600 * 1000;
  const seenIds = new Set();
  const out = [];

  await Promise.all(
    codes.map(async (code) => {
      const ep = ESPN_NEWS_ENDPOINTS[code];
      const url = `https://site.api.espn.com/apis/site/v2/sports/soccer/${ep.slug}/news?limit=15`;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const res = await fetchImpl(url, {
          method: 'GET',
          headers: {
            'User-Agent': 'FiskaSport/2.1 (+https://fiskasport.com)',
            Accept: 'application/json',
          },
          signal: controller.signal,
        });
        if (!res.ok) {
          bumpSourceStat(diagnostics, 'ESPN', 'errors', 1);
          bumpRejection(diagnostics, res.status >= 500 ? 'http_5xx' : 'http_4xx');
          return;
        }
        const json = await res.json();
        const articles = Array.isArray(json?.articles) ? json.articles : [];
        for (const a of articles) {
          bumpSourceStat(diagnostics, 'ESPN', 'fetched', 1);
          const rawTitle = String(a?.headline || '').trim();
          const rawDesc = String(a?.description || '').trim();
          const rawUrl = String(a?.links?.web?.href || a?.links?.mobile?.href || '').trim();
          const pub = parsePubDate(a?.published || a?.lastModified);
          const cleanUrl = canonicalizeUrl(rawUrl);
          if (!rawTitle || !cleanUrl || !pub) {
            bumpRejection(diagnostics, 'empty_title_or_url');
            continue;
          }
          if (nowMs - pub.getTime() > maxAgeMs) {
            bumpRejection(diagnostics, 'too_old');
            continue;
          }

          const enTitle = scrubRssSnippetBylines(stripHtmlToSnippet(rawTitle, 220)).replace(/\.$/, '').trim();
          const enSnippet = scrubRssSnippetBylines(stripHtmlToSnippet(rawDesc, MAX_SNIPPET_CHARS));
          const espnCategories = Array.isArray(a?.categories)
            ? a.categories.map((c) => c?.description || c?.name || c?.slug || '').filter(Boolean)
            : [];
          const g2Espn = shouldRejectSource({
            title: enTitle,
            snippet: enSnippet,
            url: cleanUrl,
            categories: espnCategories,
            checkThin: true,
          });
          if (g2Espn.reject) {
            bumpRejection(diagnostics, `g2_${g2Espn.reason}`);
            continue;
          }
          const editorialCheck = isEditorialClickbaitOrFluff(enTitle, g2Espn.cleanedSnippet || enSnippet);
          if (editorialCheck.reject) {
            bumpRejection(diagnostics, editorialCheck.reason || 'editorial_fluff');
            continue;
          }

          const cleanSnippet = cleanTruncatedExcerpt(g2Espn.cleanedSnippet || enSnippet).text || g2Espn.cleanedSnippet || enSnippet;
          const articleId = buildArticleId(cleanUrl);
          if (seenIds.has(articleId)) {
            bumpRejection(diagnostics, 'dup_in_feed');
            continue;
          }
          seenIds.add(articleId);

          const summarized = summarizeEnglishForTranslation(enTitle, cleanSnippet, { maxSentences: 3 });
          const leadCheck = needsInlineLead(enTitle, summarized.enBody);
          const allowStitch = leadCheck.prepend && shouldStitchHeadline(enTitle, summarized.enBody);
          const inlineLead = allowStitch ? leadCheck.cleanTitle : '';
          const fullEnBody = inlineLead ? `${inlineLead}: ${summarized.enBody}` : summarized.enBody;

          if (activeCfg.codes.length < 6 && !isActiveLeagueStory(enTitle, fullEnBody, { activeLeagues: activeCfg.codes, fplPlayers })) {
            bumpRejection(diagnostics, 'inactive_league');
            continue;
          }

          const badgeInfo = classifyStoryBadge(summarized.headline || enTitle, fullEnBody, { type: 'NEWS' });
          bumpSourceStat(diagnostics, 'ESPN', 'kept', 1);
          out.push({
            articleId,
            type: 'NEWS',
            tag: 'ESPN',
            src: 'ESPN Soccer',
            url: cleanUrl,
            publishedAt: pub,
            enTitle: summarized.headline || enTitle,
            inlineLead,
            enBody: fullEnBody,
            enSummary: fullEnBody,
            summaryLines: summarized.lines,
            ...(badgeInfo.storyTag ? { storyTag: badgeInfo.storyTag, storyBadgeTi: badgeInfo.storyBadgeTi } : {}),
          });
        }
      } catch (err) {
        if (logger?.warn) {
          logger.warn('ESPN JSON news fetch warning', { comp: code, error: err?.message || String(err) });
        }
      } finally {
        clearTimeout(timer);
      }
    })
  );

  return out;
}

const RSS_TAG_LEAGUE_BUCKET = Object.freeze({
  MARCA: 'LIGA',
  ASEN: 'LIGA',
  GFNS: 'LIGA',
  ESP: 'LIGA',
  FITA: 'SERA',
  ITA: 'SERA',
  BULI: 'BL1',
  GFNG: 'BL1',
  DWFB: 'BL1',
  GFFN: 'L1',
  F24: 'L1',
  UEFA: 'EU',
  TMKT: 'EU',
  ESPN: 'EU',
  FOOTY: 'EU',
  WSOC: 'EU',
});

function getRssLeagueBucket(tag) {
  const key = String(tag || '').trim().toUpperCase();
  return RSS_TAG_LEAGUE_BUCKET[key] || 'PL';
}

function itemTimestampMs(item) {
  const p = item?.publishedAt;
  if (!p) return 0;
  if (p instanceof Date) return p.getTime();
  if (typeof p.toDate === 'function') return p.toDate().getTime();
  const ms = new Date(p).getTime();
  return Number.isNaN(ms) ? 0 : ms;
}

function getItemEntitySignature(item) {
  if (!item) return { clubs: [], persons: [], pairs: [] };
  if (item._entitySig) return item._entitySig;
  const text = [item.enTitle, item.inlineLead, item.enBody || item.enSummary].filter(Boolean).join(' ');
  const sig = extractEntitySignature(text);
  item._entitySig = sig;
  return sig;
}

function extractDedupUrlSlug(item) {
  const sources = [item?.sourceUrl, item?.link, item?.enTitle, item?.enBody].filter(Boolean);
  for (const s of sources) {
    const m = String(s).match(/\/([a-z0-9]+(?:-[a-z0-9]+){2,})\/?(?:[?#].*)?$/i);
    if (m && m[1] && m[1].length >= 12) return m[1].toLowerCase();
  }
  return '';
}

function isStoryDuplicateWithinWindow(
  cand,
  existing,
  { windowHours = DEDUP_WINDOW_HOURS, jaccardThreshold = DEDUP_JACCARD_THRESHOLD } = {}
) {
  if (!cand || !existing) return { dup: false, reason: '' };
  if (cand.type === 'MATCH' || existing.type === 'MATCH') {
    const ov = titleJaccardOverlap(cand.enTitle, existing.enTitle);
    return ov >= jaccardThreshold ? { dup: true, reason: 'match_jaccard' } : { dup: false, reason: '' };
  }

  const tCand = itemTimestampMs(cand);
  const tExist = itemTimestampMs(existing);
  const ageDiffMs = tCand > 0 && tExist > 0 ? Math.abs(tCand - tExist) : 0;
  const sameSourceWindowMs = SAME_SOURCE_DEDUP_WINDOW_HOURS * 3600 * 1000;

  // Strict 24h duplicate guard: matching URL slug across sources (e.g. Bluesky/Athletic)
  // or identical/near-identical headline from the same source within 24h.
  if (ageDiffMs <= sameSourceWindowMs) {
    const slugA = extractDedupUrlSlug(cand);
    const slugB = extractDedupUrlSlug(existing);
    if (slugA && slugB && slugA === slugB) {
      return { dup: true, reason: 'matching_slug_24h' };
    }
    const tagA = String(cand.tag || cand.src || '').trim().toUpperCase();
    const tagB = String(existing.tag || existing.src || '').trim().toUpperCase();
    if (tagA && tagB && tagA === tagB) {
      const sameSourceOv = titleJaccardOverlap(cand.enTitle || cand.enBody, existing.enTitle || existing.enBody);
      if (sameSourceOv >= 0.75) {
        return { dup: true, reason: 'same_source_24h' };
      }
    }
  }

  const windowMs = Math.max(1, Number(windowHours) || DEDUP_WINDOW_HOURS) * 3600 * 1000;
  if (tCand > 0 && tExist > 0 && ageDiffMs > windowMs) {
    return { dup: false, reason: '' };
  }

  const titleOv = titleJaccardOverlap(cand.enTitle || cand.enBody, existing.enTitle || existing.enBody);
  if (titleOv >= jaccardThreshold) {
    return { dup: true, reason: 'jaccard_6h' };
  }

  const sigA = getItemEntitySignature(cand);
  const sigB = getItemEntitySignature(existing);
  if (hasMatchingEntityPair(sigA, sigB)) {
    return { dup: true, reason: 'entity_signature_6h' };
  }

  return { dup: false, reason: '' };
}

function dedupeNewsItemsWithinWindow(
  newsItems,
  existingRecentItems = [],
  { windowHours = DEDUP_WINDOW_HOURS, jaccardThreshold = DEDUP_JACCARD_THRESHOLD } = {}
) {
  const ranked = [...(Array.isArray(newsItems) ? newsItems : [])].sort((a, b) => {
    const prioDiff = getOutletPriority(b.tag || b.src) - getOutletPriority(a.tag || a.src);
    if (prioDiff !== 0) return prioDiff;
    return itemTimestampMs(b) - itemTimestampMs(a);
  });

  const kept = [];
  const dropped = [];
  const recentPool = Array.isArray(existingRecentItems) ? existingRecentItems : [];

  for (const cand of ranked) {
    let recentMatch = null;
    let recentDupReason = '';
    for (const ex of recentPool) {
      const chk = isStoryDuplicateWithinWindow(cand, ex, { windowHours, jaccardThreshold });
      if (chk.dup) {
        recentMatch = ex;
        recentDupReason = chk.reason || 'recent_6h_dup';
        break;
      }
    }
    if (recentMatch) {
      dropped.push({ item: cand, reason: 'recent_6h_dup', dupReason: recentDupReason, matchedId: recentMatch.articleId || recentMatch.id || '' });
      continue;
    }
    let batchMatch = null;
    let batchDupReason = '';
    for (const ex of kept) {
      const chk = isStoryDuplicateWithinWindow(cand, ex, { windowHours, jaccardThreshold });
      if (chk.dup) {
        batchMatch = ex;
        batchDupReason = chk.reason || 'batch_12h_cluster';
        break;
      }
    }
    if (batchMatch) {
      const relUrl = normalizeAttributionUrl(cand.url, false);
      const relTag = String(cand.tag || '').trim().toUpperCase();
      if (relTag && relUrl && relTag !== String(batchMatch.tag || '').trim().toUpperCase()) {
        if (!Array.isArray(batchMatch.relatedSources)) batchMatch.relatedSources = [];
        const existsAlready = batchMatch.relatedSources.some((r) => r.tag === relTag || r.url === relUrl);
        if (!existsAlready && batchMatch.relatedSources.length < 4) {
          batchMatch.relatedSources.push({ tag: relTag, url: relUrl });
        }
      }
      dropped.push({ item: cand, reason: 'batch_12h_cluster', dupReason: batchDupReason, matchedId: batchMatch.articleId || '' });
      continue;
    }
    kept.push(cand);
  }

  return { kept, dropped };
}

async function fetchRecentArticlesForDedup(db, { now = new Date(), windowHours = DEDUP_WINDOW_HOURS, TimestampClass = null } = {}) {
  if (!db) return [];
  try {
    const colRef = db.collection('apps').doc('sports').collection('articles');
    const fetchHours = Math.max(SAME_SOURCE_DEDUP_WINDOW_HOURS, Number(windowHours) || DEDUP_WINDOW_HOURS);
    const cutoffDate = new Date(now.getTime() - fetchHours * 3600 * 1000);
    if (typeof colRef.where === 'function') {
      const cutoffVal = TimestampClass ? TimestampClass.fromDate(cutoffDate) : cutoffDate.toISOString();
      const snap = await colRef.where('publishedAt', '>=', cutoffVal).limit(120).get();
      if (snap && Array.isArray(snap.docs)) {
        return snap.docs.map((d) => {
          const data = d.data() || {};
          return {
            id: d.id,
            articleId: data.articleId || d.id,
            type: data.type || 'NEWS',
            tag: data.tag || '',
            src: data.src || '',
            sourceUrl: data.sourceUrl || '',
            enTitle: data.enTitle || '',
            enBody: data.enBody || data.enSummary || '',
            publishedAt: data.publishedAt,
          };
        });
      }
    } else if (db.store && db.store instanceof Map) {
      const out = [];
      for (const [id, data] of db.store.entries()) {
        if (!data) continue;
        const ms = itemTimestampMs(data);
        if (ms >= cutoffDate.getTime()) {
          out.push({
            id,
            articleId: data.articleId || id,
            type: data.type || 'NEWS',
            tag: data.tag || '',
            src: data.src || '',
            enTitle: data.enTitle || '',
            enBody: data.enBody || data.enSummary || '',
            publishedAt: data.publishedAt,
          });
        }
      }
      return out;
    }
  } catch (_) {}
  return [];
}

function selectWireCandidates(
  items,
  {
    jaccardThreshold = 0.5,
    maxPerSource = MAX_NEWS_PER_SOURCE_PER_RUN,
    existingRecentItems = [],
    dedupWindowHours = DEDUP_WINDOW_HOURS,
    dedupJaccardThreshold = DEDUP_JACCARD_THRESHOLD,
    diagnostics = null,
  } = {}
) {
  const matches = [];
  const rawNews = [];

  for (const it of items) {
    if (it.type === 'MATCH') {
      matches.push(it);
    } else {
      rawNews.push(it);
    }
  }

  const { kept: dedupedNews, dropped: dedupDropped } = dedupeNewsItemsWithinWindow(rawNews, existingRecentItems, {
    windowHours: dedupWindowHours,
    jaccardThreshold: dedupJaccardThreshold,
  });
  if (diagnostics && Array.isArray(dedupDropped)) {
    for (const d of dedupDropped) {
      bumpRejection(diagnostics, d.reason || 'recent_6h_dup');
      if (d.dupReason && d.dupReason !== d.reason) {
        bumpRejection(diagnostics, d.dupReason);
      }
    }
  }

  const newsBySource = new Map();
  for (const it of dedupedNews) {
    const srcKey = String(it.tag || it.src || 'NEWS').toUpperCase();
    if (!newsBySource.has(srcKey)) newsBySource.set(srcKey, []);
    newsBySource.get(srcKey).push(it);
  }

  const byNewest = (a, b) => itemTimestampMs(b) - itemTimestampMs(a);
  matches.sort(byNewest);

  const bucketsMap = new Map();
  for (const [srcKey, list] of newsBySource.entries()) {
    list.sort(byNewest);
    const leagueBucket = getRssLeagueBucket(srcKey);
    if (!bucketsMap.has(leagueBucket)) bucketsMap.set(leagueBucket, []);
    bucketsMap.get(leagueBucket).push({
      srcKey,
      leagueBucket,
      list,
      idx: 0,
      taken: 0,
      priority: getOutletPriority(srcKey),
      newestMs: list[0] ? itemTimestampMs(list[0]) : 0,
    });
  }

  const leagueBuckets = [];
  for (const [bucketKey, queues] of bucketsMap.entries()) {
    queues.sort((a, b) => b.priority - a.priority || b.newestMs - a.newestMs);
    leagueBuckets.push({
      bucketKey,
      queues,
      qCursor: 0,
      newestMs: queues[0] ? queues[0].newestMs : 0,
    });
  }
  leagueBuckets.sort((a, b) => b.newestMs - a.newestMs);

  const selected = [];
  const isDup = (cand) =>
    selected.some(
      (k) =>
        titleJaccardOverlap(k.enTitle, cand.enTitle) >= jaccardThreshold ||
        (cand.type !== 'MATCH' &&
          k.type !== 'MATCH' &&
          isStoryDuplicateWithinWindow(cand, k, {
            windowHours: dedupWindowHours,
            jaccardThreshold: dedupJaccardThreshold,
          }).dup)
    );

  const fairNews = [];
  let roundProgressed = true;
  while (roundProgressed) {
    roundProgressed = false;
    for (const bucket of leagueBuckets) {
      const qCount = bucket.queues.length;
      for (let attempt = 0; attempt < qCount; attempt++) {
        const q = bucket.queues[(bucket.qCursor + attempt) % qCount];
        if (q.taken >= maxPerSource) continue;
        let pickedFromQ = false;
        while (q.idx < q.list.length) {
          const cand = q.list[q.idx++];
          const dupInNews = fairNews.some(
            (k) =>
              titleJaccardOverlap(k.enTitle, cand.enTitle) >= jaccardThreshold ||
              isStoryDuplicateWithinWindow(cand, k, {
                windowHours: dedupWindowHours,
                jaccardThreshold: dedupJaccardThreshold,
              }).dup
          );
          if (!dupInNews) {
            fairNews.push(cand);
            q.taken++;
            bucket.qCursor = (bucket.qCursor + attempt + 1) % qCount;
            roundProgressed = true;
            pickedFromQ = true;
            break;
          }
        }
        if (pickedFromQ) break;
      }
    }
  }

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
  }
  return selected;
}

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
  'MTN',
]);

const PHANTOM_STADIUM_PATTERNS = Object.freeze([
  { ti: 'ቪሰንተ ካልደሮን', en: /\bcalder[oó]n\b/i },
  { ti: 'ካልደሮን', en: /\bcalder[oó]n\b/i },
  { ti: 'Vicente Calderon', en: /\bcalder[oó]n\b/i },
  { ti: 'ካምፕ ኖው', en: /\bcamp\s+nou\b/i },
  { ti: 'በርናበው', en: /\bbernab[eé]u\b/i },
  { ti: 'ሳንትያጎ በርናበው', en: /\bbernab[eé]u\b/i },
  { ti: 'ኦልድ ትራፎርድ', en: /\bold\s+trafford\b/i },
  { ti: 'ኣንፊልድ', en: /\banfield\b/i },
  { ti: 'ስታምፎርድ ብሪጅ', en: /\bstamford\s+bridge\b/i },
  { ti: 'ኤሚሬትስ', en: /\bemirates\b/i },
  { ti: 'ዋይት ሃርት ሌን', en: /\bwhite\s+hart\s+lane\b/i },
]);

const CANONICAL_CLUB_SWAP_CHECKS = Object.freeze([
  { ti: 'ኣትለቲኮ ማድሪድ', en: /\b(?:atletico|atl[eé]tico|atleti)\b/i },
  { ti: 'ሪያል ሶሴዳድ', en: /\bsociedad\b/i },
  { ti: 'ሪያል ማድሪድ', en: /\breal\s+madrid\b/i },
  { ti: 'ባርሴሎና', en: /\b(?:barcelona|bar[cç]a)\b/i },
  { ti: 'ኣርሰናል', en: /\barsenal\b/i },
  { ti: 'ቸልሲ', en: /\bchelsea\b/i },
  { ti: 'ሊቨርፑል', en: /\bliverpool\b/i },
  { ti: 'ማን ዩናይትድ', en: /\b(?:man(?:chester)?\s*(?:united|utd))\b/i },
  { ti: 'ማን ሲቲ', en: /\b(?:man(?:chester)?\s*city)\b/i },
  { ti: 'ባየርን ሙኒክ', en: /\bbayern\b/i },
  { ti: 'ጁቬንቱስ', en: /\bjuventus\b/i },
  { ti: 'ኢንተር ሚላን', en: /\binter\b/i },
  { ti: 'ኤሲ ሚላን', en: /\bmilan\b/i },
  { ti: 'ፒኤስጂ', en: /\b(?:psg|paris\s+sg|paris\s+saint-germain)\b/i },
  { ti: 'ቶተንሃም', en: /\b(?:tottenham|spurs)\b/i },
  { ti: 'ዶርትሙንድ', en: /\bdortmund\b/i },
]);

const UNMENTIONED_PERSON_CHECKS = Object.freeze([
  { ti: 'ፖቼቲኖ', en: /\bpochettino\b/i },
  { ti: 'ጋርድዮላ', en: /\bguardiola\b/i },
  { ti: 'ክሎፕ', en: /\bklopp\b/i },
  { ti: 'ኣርተታ', en: /\barteta\b/i },
  { ti: 'ኣንቸሎቲ', en: /\bancelotti\b/i },
  { ti: 'ሞሪንሆ', en: /\bmourinho\b/i },
  { ti: 'ቱቸል', en: /\btuchel\b/i },
  { ti: 'ቴን ሃግ', en: /\bten\s+hag\b/i },
  { ti: 'መሲ', en: /\bmessi\b/i },
  { ti: 'ሮናልዶ', en: /\bronaldo\b/i },
  { ti: 'ኔይማር', en: /\bneymar\b/i },
  { ti: 'ኣሮን ክፍላይ', en: /\baron\s+kifle\b/i },
  { ti: 'ቢንያም ግርማይ', en: /\bbiniam\s+girmay\b/i },
]);

const SOURCE_STADIUM_ALLOW_RE = /\b(?:stadium|arena|park|ground|venue|field|bowl|dome)\b/i;
const GENERIC_STADIUM_TI_RE = /(?:ስታድዮም|ስታዲዮም)/;
const SOURCE_PREDICTION_ALLOW_RE = /\b(?:predict|predicted|prediction|expect|expected|forecast|favor|favour|likely|projected|projection|chance)\b/i;
const PREDICTION_VERB_TI_RE = /(?:ትግመት|ይግመት|ይግመቱ|ክትግመት|ክግመት)/;

const SHIELD_ENTITY_CATALOG = Object.freeze([
  { kind: 'COMP', en: 'UEFA Champions League', ti: 'ሻምፕዮንስ ሊግ ኤውሮጳ', re: /\bUEFA\s+Champions\s+League\b/gi },
  { kind: 'COMP', en: 'Champions League', ti: 'ሻምፕዮንስ ሊግ', re: /\bChampions\s+League\b/gi },
  { kind: 'COMP', en: 'Premier League', ti: 'ፕሪምየር ሊግ', re: /\bPremier\s+League\b/gi },
  { kind: 'COMP', en: 'Europa League', ti: 'ዩሮፓ ሊግ', re: /\bEuropa\s+League\b/gi },
  { kind: 'CLUB', en: 'Manchester United', ti: 'ማንቸስተር ዩናይትድ', re: /\bManchester\s+United\b/gi },
  { kind: 'CLUB', en: 'Manchester City', ti: 'ማንቸስተር ሲቲ', re: /\bManchester\s+City\b/gi },
  { kind: 'CLUB', en: 'Nottingham Forest', ti: 'ኖቲንግሃም ፎረስት', re: /\bNottingham\s+Forest\b/gi },
  { kind: 'CLUB', en: 'Newcastle United', ti: 'ኒውካስል', re: /\bNewcastle\s+United\b/gi },
  { kind: 'CLUB', en: 'Tottenham Hotspur', ti: 'ቶተንሃም', re: /\bTottenham\s+Hotspur\b/gi },
  { kind: 'CLUB', en: 'Crystal Palace', ti: 'ክሪስታል ፓላስ', re: /\bCrystal\s+Palace\b/gi },
  { kind: 'CLUB', en: 'Atletico Madrid', ti: 'ኣትለቲኮ ማድሪድ', re: /\bAtl[eé]tico\s+Madrid\b/gi },
  { kind: 'CLUB', en: 'West Ham United', ti: 'ዌስት ሃም', re: /\bWest\s+Ham\s+United\b/gi },
  { kind: 'CLUB', en: 'Paris Saint-Germain', ti: 'ፓሪስ ሳን-ዠርመን', re: /\bParis\s+Saint-Germain\b/gi },
  { kind: 'CLUB', en: 'Borussia Dortmund', ti: 'ቦሩሽያ ዶርትሙንድ', re: /\bBorussia\s+Dortmund\b/gi },
  { kind: 'CLUB', en: 'Bayer Leverkusen', ti: 'ባየር ለቨርኩሰን', re: /\bBayer\s+Leverkusen\b/gi },
  { kind: 'CLUB', en: 'Real Sociedad', ti: 'ሪያል ሶሴዳድ', re: /\bReal\s+Sociedad\b/gi },
  { kind: 'CLUB', en: 'Real Madrid', ti: 'ሪያል ማድሪድ', re: /\bReal\s+Madrid\b/gi },
  { kind: 'CLUB', en: 'Bayern Munich', ti: 'ባየርን ሙኒክ', re: /\bBayern\s+Munich\b/gi },
  { kind: 'CLUB', en: 'Aston Villa', ti: 'ኣስቶን ቪላ', re: /\bAston\s+Villa\b/gi },
  { kind: 'CLUB', en: 'Inter Milan', ti: 'ኢንተር ሚላን', re: /\bInter\s+Milan\b/gi },
  { kind: 'CLUB', en: 'AC Milan', ti: 'ኤሲ ሚላን', re: /\bAC\s+Milan\b/gi },
  { kind: 'CLUB', en: 'West Ham', ti: 'ዌስት ሃም', re: /\bWest\s+Ham\b/gi },
  { kind: 'CLUB', en: 'Barcelona', ti: 'ባርሴሎና', re: /\bBarcelona\b/gi },
  { kind: 'CLUB', en: 'Liverpool', ti: 'ሊቨርፑል', re: /\bLiverpool\b/gi },
  { kind: 'CLUB', en: 'Tottenham', ti: 'ቶተንሃም', re: /\bTottenham\b/gi },
  { kind: 'CLUB', en: 'Bournemouth', ti: 'ቦርንማውዝ', re: /\bBournemouth\b/gi },
  { kind: 'CLUB', en: 'Brentford', ti: 'ብሬንትፎርድ', re: /\bBrentford\b/gi },
  { kind: 'CLUB', en: 'Newcastle', ti: 'ኒውካስል', re: /\bNewcastle\b/gi },
  { kind: 'CLUB', en: 'Juventus', ti: 'ጁቬንቱስ', re: /\bJuventus\b/gi },
  { kind: 'CLUB', en: 'Brighton', ti: 'ብራይተን', re: /\bBrighton\b/gi },
  { kind: 'CLUB', en: 'Chelsea', ti: 'ቸልሲ', re: /\bChelsea\b/gi },
  { kind: 'CLUB', en: 'Arsenal', ti: 'ኣርሰናል', re: /\bArsenal\b/gi },
  { kind: 'CLUB', en: 'Everton', ti: 'ኤቨርተን', re: /\bEverton\b/gi },
  { kind: 'CLUB', en: 'Fulham', ti: 'ፉልሃም', re: /\bFulham\b/gi },
  { kind: 'CLUB', en: 'Napoli', ti: 'ናፖሊ', re: /\bNapoli\b/gi },
  { kind: 'CLUB', en: 'Wolves', ti: 'ዎልቭስ', re: /\bWolves\b/gi },
  { kind: 'CLUB', en: 'PSG', ti: 'ፓሪስ ሳን-ዠርመን', re: /\bPSG\b/g },
]);

function shieldEntitiesForTranslation(rawText) {
  let shieldedText = String(rawText || '');
  const entries = [];
  let clubIdx = 0;
  let compIdx = 0;

  for (const spec of SHIELD_ENTITY_CATALOG) {
    spec.re.lastIndex = 0;
    if (!spec.re.test(shieldedText)) continue;
    spec.re.lastIndex = 0;
    const token = spec.kind === 'CLUB' ? `__CLUB_${++clubIdx}__` : `__COMP_${++compIdx}__`;
    shieldedText = shieldedText.replace(spec.re, token);
    entries.push({ token, kind: spec.kind, en: spec.en, ti: spec.ti });
  }
  return { shieldedText, entries };
}

function restoreShieldedEntities(tiText, entries = []) {
  let out = String(tiText || '');
  const missingTokens = [];
  for (const e of Array.isArray(entries) ? entries : []) {
    const core = e.token.replace(/^__+|__+$/g, '');
    const flexibleRe = new RegExp(`(?:_{1,2}\\s*)?${core}(?:\\s*_{1,2})?`, 'gi');
    if (flexibleRe.test(out)) {
      flexibleRe.lastIndex = 0;
      out = out.replace(flexibleRe, e.ti);
    } else if (!out.includes(e.ti)) {
      missingTokens.push(e.token);
    }
  }
  const leftoverRe = /__\s*(?:CLUB|COMP)_\d+\s*__/gi;
  const hasLeftover = leftoverRe.test(out);
  return {
    text: out.replace(/\s+/g, ' ').trim(),
    allRestored: missingTokens.length === 0 && !hasLeftover,
    missingTokens,
    hasLeftover,
  };
}

function checkRepetitionLoop(text) {
  const s = String(text || '').replace(/\s+/g, ' ').trim();
  if (!s) return { looped: false, sample: '' };

  const words = s
    .replace(/[።፣፤.,!?;:()\[\]"'‘’“”]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  for (let len = 4; len <= Math.floor(words.length / 2); len++) {
    for (let i = 0; i <= words.length - len * 2; i++) {
      let match = true;
      for (let k = 0; k < len; k++) {
        if (words[i + k] !== words[i + len + k]) {
          match = false;
          break;
        }
      }
      if (match) {
        return { looped: true, sample: words.slice(i, i + len).join(' ') };
      }
    }
  }

  const compact = s.replace(/[\s።፣፤.,!?;:]+/g, '');
  const charLoop = compact.match(/(.{16,})\1/);
  if (charLoop) {
    return { looped: true, sample: charLoop[1].slice(0, 32) };
  }

  return { looped: false, sample: '' };
}

function checkMatchHallucinationGuard(sourceEn, tiSentence) {
  const src = String(sourceEn || '');
  const ti = String(tiSentence || '');
  if (!ti) return { violated: false, reasons: [] };

  const reasons = [];
  for (const st of PHANTOM_STADIUM_PATTERNS) {
    if (ti.includes(st.ti) && !st.en.test(src)) {
      reasons.push(`phantom_venue:${st.ti}`);
    }
  }
  if (GENERIC_STADIUM_TI_RE.test(ti) && !SOURCE_STADIUM_ALLOW_RE.test(src)) {
    reasons.push('unmentioned_stadium:ስታድዮም');
  }
  if (PREDICTION_VERB_TI_RE.test(ti) && !SOURCE_PREDICTION_ALLOW_RE.test(src)) {
    reasons.push('unmentioned_prediction:ትግመት');
  }
  for (const club of CANONICAL_CLUB_SWAP_CHECKS) {
    if (ti.includes(club.ti) && !club.en.test(src)) {
      reasons.push(`swapped_club:${club.ti}`);
    }
  }
  for (const person of UNMENTIONED_PERSON_CHECKS) {
    if (ti.includes(person.ti) && !person.en.test(src)) {
      reasons.push(`unmentioned_person:${person.ti}`);
    }
  }

  return { violated: reasons.length > 0, reasons };
}

function checkCptPriorLeak(sourceEn, tiSentence) {
  const src = String(sourceEn || '');
  const ti = String(tiSentence || '');
  if (!ti || SOURCE_ERITREA_ALLOW_RE.test(src)) {
    return { leaked: false, matchedTokens: [] };
  }
  const matchedTokens = CPT_PRIOR_LEAK_TOKENS.filter((tok) => ti.includes(tok));
  return { leaked: matchedTokens.length > 0, matchedTokens };
}

function sanitizeTigrignaOutput(tiText) {
  let s = stripModelLabelPrefix(String(tiText || ''));
  if (!s) return '';

  s = s.replace(/\s*\[(?:\u2026|\.{2,3}|\.\s*\.\s*\.)\s*\]/g, '');
  s = s.replace(/\s*\u2026|\s*\.{3,}|\s*\.\s+\.\s+\./g, '');

  s = s.replace(
    /['‘’]([\u1200-\u135A][^'‘’]{0,45})['‘’]\s*\((?![A-Z0-9]{2,6}\))(?:[a-z][a-z\s'-]{1,35}|[A-Z][a-z]+(?:\s+[a-z][a-z'-]+){0,3})\)/g,
    '$1'
  );

  s = s.replace(
    /\s*\((?![A-Z0-9]{2,6}\))(?:[a-z][a-z\s'-]{1,35}|[A-Z][a-z]+(?:\s+[a-z][a-z'-]+){0,3})\)/g,
    ''
  );

  s = stripForeignScriptGarble(s).text;
  s = normalizeTigrignaCanonical(s).text;
  s = s.replace(/[።፡]*።[።፡]*/g, '።').replace(/፡{2,}/g, '፡');

  return s.replace(/\s+/g, ' ').replace(/\s+([።፣፤፡.,!?;:])/g, '$1').trim();
}

function ensureGeezSentenceEnd(tiSentence) {
  let s = sanitizeTigrignaOutput(tiSentence);
  if (!s) return '';
  if (hasSufficientGeez(s)) {
    s = s.replace(/[.:\u1361]+$/, '').trim();
    if (!/[።፧?!]$/.test(s)) {
      s = `${s}።`;
    }
    s = s.replace(/[።፡]*።[።፡]*/g, '።').replace(/፡{2,}/g, '፡');
  }
  return s;
}

function verifyTigrignaHardRules(
  srcText,
  tiCandidate,
  { isMatch = false, isStrictFormula = false, rawTi = '' } = {}
) {
  const reasons = [];
  let severity = 0;

  if (!tiCandidate || !hasSufficientGeez(tiCandidate)) {
    reasons.push('insufficient_geez');
    severity += 10;
  }
  if (isStrictFormula && /__\s*(?:CLUB|COMP)_\d+\s*__/i.test(String(tiCandidate || ''))) {
    reasons.push('unrestored_placeholder');
    severity += 10;
  }
  const lp = checkRepetitionLoop(tiCandidate);
  if (lp.looped) {
    reasons.push(`repetition_loop(${lp.sample.slice(0, 24)})`);
    severity += 8;
  }
  const pr = checkCptPriorLeak(srcText, tiCandidate);
  if (pr.leaked) {
    reasons.push(`cpt_prior(${pr.matchedTokens.join(',')})`);
    severity += 8;
  }
  const royal = checkRoyalCrosswireLeak(srcText, rawTi || tiCandidate);
  const royalCleaned = checkRoyalCrosswireLeak(srcText, tiCandidate);
  const royalHits = [...new Set([...royal.matchedTokens, ...royalCleaned.matchedTokens])];
  if (royalHits.length > 0) {
    reasons.push(`royal_crosswire(${royalHits.join(',')})`);
    severity += 9;
  }
  const garbleRaw = checkHallucinatedGarbleTokens(rawTi || '');
  const garbleCand = checkHallucinatedGarbleTokens(tiCandidate);
  const garbleHits = [...new Set([...garbleRaw.matchedTokens, ...garbleCand.matchedTokens])];
  if (garbleHits.length > 0) {
    reasons.push(`garble_token(${garbleHits.join(',')})`);
    severity += 7;
  }
  const mixedCheck = checkMixedGeezLatinToken(rawTi || tiCandidate);
  if (mixedCheck.mixed) {
    reasons.push(`mixed_geez_latin(${mixedCheck.tokens.slice(0, 3).join(',')})`);
    severity += 7;
  }
  const entHall = checkUnmentionedEntityHallucination(srcText, tiCandidate);
  if (entHall.hallucinated) {
    reasons.push(`unmentioned_entity(${entHall.entities.slice(0, 3).join(',')})`);
    severity += 9;
  }
  const missingEnt = checkMissingRequiredEntities(srcText, tiCandidate);
  if (missingEnt.missing) {
    reasons.push(`missing_entity(${missingEnt.entities.slice(0, 3).join(',')})`);
    severity += 9;
  }
  const runawayCheck = checkRunawayGeezAndLatinLeak(tiCandidate);
  if (runawayCheck.runawayTokens.length > 0) {
    reasons.push(`runaway_phonetic_token(${runawayCheck.runawayTokens[0].slice(0, 24)})`);
    severity += 8;
  }
  if (runawayCheck.latinWords.length > 0) {
    reasons.push(`untranslated_latin_word(${runawayCheck.latinWords.slice(0, 3).join(',')})`);
    severity += 8;
  }
  const ageConflict = checkConflictingAgesInBrief(tiCandidate);
  if (ageConflict.conflicting) {
    reasons.push(`conflicting_ages(${ageConflict.ages.join(',')})`);
    severity += 6;
  }
  const objInv = checkObjectDirectionInversion(srcText, tiCandidate);
  if (objInv.inverted) {
    reasons.push(`object_direction_inverted(${objInv.detail})`);
    severity += 8;
  }
  const rankRev = checkRankRevenueHallucination(tiCandidate);
  if (rankRev.hallucinated) {
    reasons.push(`rank_revenue_hallucination(${rankRev.matched.slice(0, 32)})`);
    severity += 9;
  }
  const genOv = checkGenericOverviewBoilerplate(tiCandidate, srcText);
  if (genOv.generic) {
    reasons.push('generic_overview_boilerplate');
    severity += 9;
  }
  const dp = checkDialectPurity(tiCandidate);
  if (dp.amharicHits.length > 0) {
    reasons.push(`amharic_marker(${dp.amharicHits.slice(0, 3).join(',')})`);
    severity += 6;
  }
  if (dp.tigrayanHits.length > 0) {
    reasons.push(`tigrayan_ent(${dp.tigrayanHits.slice(0, 2).join(',')})`);
    severity += 6;
  }
  const sc = checkScoreGuard(srcText, tiCandidate);
  if (sc.needsRetry) {
    reasons.push(`digit_mismatch(missing:${sc.missingNumbers.join(',')}|invented:${sc.inventedNumbers.join(',')})`);
    severity += 4 * sc.mismatchCount;
  }
  if (isMatch || isStrictFormula) {
    const mh = checkMatchHallucinationGuard(srcText, tiCandidate);
    if (mh.violated) {
      reasons.push(`match_hallucination(${mh.reasons.join(',')})`);
      severity += 7;
    }
  }

  return {
    passed: reasons.length === 0,
    reasons,
    severity,
    looped: lp.looped,
    cptLeaked: pr.leaked,
    royalCrosswired: royalHits.length > 0,
    garbleLeaked: garbleHits.length > 0,
    mixedGeezLatin: mixedCheck.mixed,
    entityHallucinated: entHall.hallucinated,
    conflictingAges: ageConflict.conflicting ? ageConflict.ages : [],
    objectInverted: objInv.inverted,
    rankRevenueHallucinated: rankRev.hallucinated,
    genericOverviewBoilerplate: genOv.generic,
    matchHallucinated: (isMatch || isStrictFormula) && reasons.some((r) => r.startsWith('match_hallucination')),
    digitMismatchCount: sc.mismatchCount,
  };
}

async function translateWireItem(
  item,
  {
    completionsUrl,
    apiKey,
    modelTag,
    timeoutMs,
    callUpstream = postUpstreamCompletion,
    wholeArticleMode = false,
    g7RepairHint = '',
  }
) {
  const isMatch = item.type === 'MATCH';
  const isStrictFormula = Boolean(item.strictFormula || item.sourceType === 'leon-data');
  const summaryLines =
    Array.isArray(item.summaryLines) && item.summaryLines.length > 0
      ? item.summaryLines.slice(0, 3)
      : summarizeEnglishForTranslation(item.enTitle, item.enBody || item.enSummary || item.enTitle, { maxSentences: 3 }).lines;
  const systemPrompt = isMatch || isStrictFormula ? MATCH_STRICT_TRANSLATOR_SYSTEM_PROMPT : NEWS_TRANSLATOR_SYSTEM_PROMPT;

  let servedModel = modelTag;
  const criticRepairsSet = new Set();
  let retryCount = 0;

  const callTranslate = async (userContent, maxTokens = 200) => {
    const payload = {
      model: modelTag,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userContent },
      ],
      temperature: 0.0,
      max_tokens: maxTokens,
      repetition_penalty: 1.12,
    };
    const res = await callUpstream({ completionsUrl, apiKey, payload, timeoutMs });
    if (res?.model) servedModel = res.model;
    return String(res?.reply || '').trim();
  };

  const stage1RepairSentence = (rawTi) => {
    const pre = stripModelLabelPrefix(String(rawTi || ''));
    const f1 = stripForeignScriptGarble(pre);
    f1.repairs.forEach((r) => criticRepairsSet.add(r));
    const c1 = normalizeTigrignaCanonical(f1.text);
    c1.repairs.forEach((r) => criticRepairsSet.add(r));
    return sanitizeTigrignaOutput(c1.text);
  };

  const translateWithOptionalShield = async (rawSentence, buildPrompt, maxTokens = 200, useShield = false) => {
    if (!useShield) {
      return callTranslate(buildPrompt(rawSentence, false), maxTokens);
    }
    const { shieldedText, entries } = shieldEntitiesForTranslation(rawSentence);
    if (entries.length === 0) {
      return callTranslate(buildPrompt(rawSentence, false), maxTokens);
    }
    const rawReply = await callTranslate(buildPrompt(shieldedText, true), maxTokens);
    const restored = restoreShieldedEntities(rawReply, entries);
    if (restored.allRestored) {
      return restored.text;
    }
    return callTranslate(buildPrompt(rawSentence, false), maxTokens);
  };

  let retryTriggered = false;
  let droppedPriorSentences = 0;

  if (isStrictFormula) {
    const useShield = item.nlgMode === 'llm_shielded';
    const rawLead = String(item.inlineLead || item.enTitle || '').replace(/[.:\s]+$/, '').trim();
    let cleanTiLead = '';
    const cleanEnLead = rawLead;

    if (rawLead) {
      const punctuatedLead = /[.!?]$/.test(rawLead) ? rawLead : `${rawLead}.`;
      let tiLead = stage1RepairSentence(
        await translateWithOptionalShield(
          punctuatedLead,
          (txt, shielded) =>
            `Translate this football data lead accurately into Eritrean Tigrigna. Keep EVERY club name, player name, and number exact.${shielded ? ' Keep every __CLUB_N__ and __COMP_N__ token unchanged.' : ''} NEVER invent stadiums or unmentioned facts:\n\n${txt}`,
          140,
          useShield
        )
      );
      let leadGate = verifyTigrignaHardRules(punctuatedLead, tiLead, { isMatch: true, isStrictFormula: true });
      if (!leadGate.passed) {
        retryTriggered = true;
        retryCount++;
        tiLead = stage1RepairSentence(
          await translateWithOptionalShield(
            punctuatedLead,
            (txt, shielded) =>
              `Translate ONLY the exact clubs, players, scores, percentages, and numbers in this English lead literally into pure Eritrean Tigrigna.${shielded ? ' Keep every __CLUB_N__ and __COMP_N__ token unchanged.' : ''} Keep EVERY number identical, use zero Amharic or Tigrayan prefixes, NEVER invent stadium names, NEVER repeat clauses, NEVER mention Eritrea/Asmara/Biniam/MTN unless stated, and NEVER substitute clubs. Output only Ge'ez Tigrigna:\n\n${txt}`,
            140,
            useShield
          )
        );
        leadGate = verifyTigrignaHardRules(punctuatedLead, tiLead, { isMatch: true, isStrictFormula: true });
        if (!leadGate.passed) {
          return {
            tiBody: '',
            tiSummary: '',
            enBody: item.enBody || item.enSummary || '',
            enSummary: item.enBody || item.enSummary || '',
            retryTriggered: true,
            retryCount,
            criticRepairs: [...criticRepairsSet],
            droppedPriorSentences: 1,
            hardGateFailed: true,
            hardGateReason: `lead:${leadGate.reasons.join(';')}`,
            modelTag: servedModel,
          };
        }
      }
      cleanTiLead = tiLead.replace(/[።.:\s]+$/, '').trim();
    }

    const strictTiLines = [];
    for (const srcLine of summaryLines) {
      let tiLine = stage1RepairSentence(
        await translateWithOptionalShield(
          srcLine,
          (txt, shielded) =>
            `Translate this football statistics sentence accurately into Eritrean Tigrigna. Keep EVERY number, score, percentage, and club name exact.${shielded ? ' Keep every __CLUB_N__ and __COMP_N__ token unchanged.' : ''} Do NOT invent stadium names or unstated facts:\n\n${txt}`,
          200,
          useShield
        )
      );
      let lineGate = verifyTigrignaHardRules(srcLine, tiLine, { isMatch: true, isStrictFormula: true });
      if (!lineGate.passed) {
        retryTriggered = true;
        retryCount++;
        tiLine = stage1RepairSentence(
          await translateWithOptionalShield(
            srcLine,
            (txt, shielded) =>
              `Translate ONLY the exact clubs, players, scores, percentages, and numbers in the English sentence below literally into pure Eritrean Tigrigna.${shielded ? ' Keep every __CLUB_N__ and __COMP_N__ token unchanged.' : ''} Keep EVERY number identical, use zero Amharic or Tigrayan prefixes, NEVER invent stadium names, NEVER repeat clauses, NEVER mention Eritrea/Asmara/Biniam/MTN unless stated, and NEVER substitute clubs. Output only the Tigrigna translation:\n\n${txt}`,
            200,
            useShield
          )
        );
        lineGate = verifyTigrignaHardRules(srcLine, tiLine, { isMatch: true, isStrictFormula: true });
        if (!lineGate.passed) {
          return {
            tiBody: '',
            tiSummary: '',
            enBody: item.enBody || item.enSummary || '',
            enSummary: item.enBody || item.enSummary || '',
            retryTriggered: true,
            retryCount,
            criticRepairs: [...criticRepairsSet],
            droppedPriorSentences: 1,
            hardGateFailed: true,
            hardGateReason: `sentence:${lineGate.reasons.join(';')}`,
            modelTag: servedModel,
          };
        }
      }
      const formatted = ensureGeezSentenceEnd(tiLine);
      if (formatted) strictTiLines.push(formatted);
    }

    const assembled = autoRepairTigrignaOutput({ lead: cleanTiLead, body: strictTiLines.join(' ').trim() });
    assembled.repairs.forEach((r) => criticRepairsSet.add(r));
    const enLinesText = summaryLines.join(' ').trim();
    const enBody = cleanEnLead ? `${cleanEnLead}: ${enLinesText}` : enLinesText;
    return {
      tiBody: assembled.text,
      tiSummary: assembled.text,
      enBody,
      enSummary: enBody,
      retryTriggered,
      retryCount,
      criticRepairs: [...criticRepairsSet],
      droppedPriorSentences: 0,
      hardGateFailed: false,
      hardGateReason: null,
      modelTag: servedModel,
    };
  }

  if (wholeArticleMode) {
    const rawInlineLead = !isMatch ? normalizeLeadCasing(String(item.inlineLead || '').trim()) : '';
    const enLinesText = summaryLines.join(' ').trim();
    const wholeEn = rawInlineLead && enLinesText ? `${rawInlineLead}: ${enLinesText}` : enLinesText || rawInlineLead;
    const wholePrompt = isMatch
      ? `Translate this football match brief accurately into natural Eritrean Tigrigna. Do NOT invent stadium names, venues, scorers, or any facts not stated below:\n\n${wholeEn}`
      : `Translate this football news brief accurately into natural Eritrean Tigrigna in one cohesive paragraph, keeping every club name, player name, and number exact:\n\n${wholeEn}`;

    const rawBest1 = await callTranslate(wholePrompt, 420);
    let best = stage1RepairSentence(rawBest1);
    let v1 = verifyTigrignaHardRules(wholeEn, best, { isMatch, isStrictFormula: false, rawTi: rawBest1 });

    if (!v1.passed) {
      retryTriggered = true;
      retryCount++;
      const retryPrompt = v1.cptLeaked
        ? `Translate ONLY the exact facts in the English football brief below literally into pure Eritrean Tigrigna. Do NOT mention Eritrea, Asmara, Biniam, MTN, or any unmentioned country or competition. Output only the Tigrigna translation:\n\n${wholeEn}`
        : v1.royalCrosswired
          ? `Translate ONLY the football finance/news facts in the English brief below literally into pure Eritrean Tigrigna. Do NOT output unrelated royal, throne, or monarchy terms. Output only the Tigrigna translation:\n\n${wholeEn}`
          : v1.entityHallucinated
            ? `Translate ONLY the exact players and clubs named in the English brief below literally into pure Eritrean Tigrigna (Ge'ez script only). NEVER substitute or invent unmentioned clubs or players. Output only the Tigrigna translation:\n\n${wholeEn}`
            : v1.mixedGeezLatin
              ? `Translate this football brief accurately into pure Ge'ez script Eritrean Tigrigna with ZERO Latin letters mixed inside Ge'ez words:\n\n${wholeEn}`
              : v1.looped
                ? `Translate this football brief concisely once into natural Eritrean Tigrigna without repeating any phrase:\n\n${wholeEn}`
                : `Translate this football brief accurately into pure Eritrean Tigrigna, keeping every score and number exact. Use zero Amharic words or Tigrayan 'እንት-' prefixes, NEVER invent stadium names or unstated facts, and NEVER repeat phrases:\n\n${wholeEn}`;
      const rawCand2 = await callTranslate(retryPrompt, 420);
      const cand2 = stage1RepairSentence(rawCand2);
      const v2 = verifyTigrignaHardRules(wholeEn, cand2, { isMatch, isStrictFormula: false, rawTi: rawCand2 });

      if (v2.passed || (cand2 && hasSufficientGeez(cand2) && v2.severity < v1.severity)) {
        best = cand2;
        v1 = v2;
      }

      if (
        v1.cptLeaked ||
        v1.royalCrosswired ||
        v1.entityHallucinated ||
        v1.looped ||
        v1.matchHallucinated ||
        v1.rankRevenueHallucinated ||
        v1.genericOverviewBoilerplate ||
        v1.objectInverted
      ) {
        return {
          tiBody: '',
          tiSummary: '',
          enBody: wholeEn,
          enSummary: wholeEn,
          retryTriggered,
          retryCount,
          criticRepairs: [...criticRepairsSet],
          droppedPriorSentences: 1,
          hardGateFailed: false,
          hardGateReason: null,
          modelTag: servedModel,
          translationMode: 'whole_brief',
        };
      }
    }

    const formatted = ensureGeezSentenceEnd(best);
    const assembled = autoRepairTigrignaOutput({ text: formatted });
    assembled.repairs.forEach((r) => criticRepairsSet.add(r));
    return {
      tiBody: assembled.text,
      tiSummary: assembled.text,
      enBody: wholeEn,
      enSummary: wholeEn,
      retryTriggered,
      retryCount,
      criticRepairs: [...criticRepairsSet],
      droppedPriorSentences: 0,
      hardGateFailed: false,
      hardGateReason: null,
      modelTag: servedModel,
      translationMode: 'whole_brief',
    };
  }

  const finalLines = [];
  const keptEnLines = [];

  const cleanRepairHint = String(g7RepairHint || '').trim();
  for (const srcLine of summaryLines) {
    const lineInstruction = cleanRepairHint
      ? `Translate ONLY the exact facts, clubs, players, and numbers in the English sentence below literally into pure Eritrean Tigrigna. Previous attempt failed verification because: ${cleanRepairHint}. Fix that exact issue and NEVER invent or drop any club, player, or number:\n\n${srcLine}`
      : isMatch
        ? `Translate this football match sentence accurately into Eritrean Tigrigna. Do NOT invent stadium names, venues, scorers, or any facts not stated below:\n\n${srcLine}`
        : `Translate this football news sentence accurately into natural Eritrean Tigrigna:\n\n${srcLine}`;
    const rawBest1 = await callTranslate(lineInstruction, 200);
    let best = stage1RepairSentence(rawBest1);
    let v1 = verifyTigrignaHardRules(srcLine, best, { isMatch, isStrictFormula: false, rawTi: rawBest1 });

    if (!v1.passed) {
      retryTriggered = true;
      retryCount++;
      const retryPrompt = v1.cptLeaked
        ? `Translate ONLY the exact facts in the English sentence below literally into pure Eritrean Tigrigna. Do NOT mention Eritrea, Asmara, Biniam, MTN, or any unmentioned country or competition. Output only the Tigrigna translation:\n\n${srcLine}`
        : v1.royalCrosswired
          ? `Translate ONLY the football finance/news facts in the English sentence below literally into pure Eritrean Tigrigna. Do NOT output unrelated royal, throne, or monarchy terms. Output only the Tigrigna translation:\n\n${srcLine}`
          : v1.entityHallucinated
            ? `Translate ONLY the exact players and clubs named in the English sentence below literally into pure Eritrean Tigrigna (Ge'ez script only). NEVER substitute or invent unmentioned clubs or players. Output only the Tigrigna translation:\n\n${srcLine}`
            : v1.mixedGeezLatin
              ? `Translate this football sentence accurately into pure Ge'ez script Eritrean Tigrigna with ZERO Latin letters mixed inside Ge'ez words:\n\n${srcLine}`
              : v1.looped
                ? `Translate this football news sentence concisely once into natural Eritrean Tigrigna without repeating any phrase:\n\n${srcLine}`
                : `Translate this football sentence accurately into pure Eritrean Tigrigna, keeping every score and number exact. Use zero Amharic words or Tigrayan 'እንት-' prefixes, NEVER invent stadium names or unstated facts, and NEVER repeat phrases:\n\n${srcLine}`;
      const rawCand2 = await callTranslate(retryPrompt, 200);
      const cand2 = stage1RepairSentence(rawCand2);
      const v2 = verifyTigrignaHardRules(srcLine, cand2, { isMatch, isStrictFormula: false, rawTi: rawCand2 });

      if (v2.passed || (cand2 && hasSufficientGeez(cand2) && v2.severity < v1.severity)) {
        best = cand2;
        v1 = v2;
      }

      if (
        v1.cptLeaked ||
        v1.royalCrosswired ||
        v1.entityHallucinated ||
        v1.looped ||
        v1.matchHallucinated ||
        v1.rankRevenueHallucinated ||
        v1.genericOverviewBoilerplate ||
        v1.objectInverted
      ) {
        droppedPriorSentences++;
        continue;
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

  let cleanTiLead = '';
  let cleanEnLead = '';
  const rawInlineLead = !isMatch ? normalizeLeadCasing(String(item.inlineLead || '').trim()) : '';
  if (rawInlineLead && tiLinesText) {
    const punctuatedLead = /[.!?]$/.test(rawInlineLead) ? rawInlineLead : `${rawInlineLead}.`;
    let tiLead = stage1RepairSentence(
      await callTranslate(
        `Translate this short football news lead accurately into natural Eritrean Tigrigna. Output only Ge'ez script:\n\n${punctuatedLead}`,
        140
      )
    );
    let lv1 = verifyTigrignaHardRules(punctuatedLead, tiLead, { isMatch: false, isStrictFormula: false });

    if (!lv1.passed) {
      retryTriggered = true;
      retryCount++;
      const retryLead = stage1RepairSentence(
        await callTranslate(
          `Translate ONLY the exact facts and numbers in this English football lead literally into pure Eritrean Tigrigna (Ge'ez script only, zero Amharic or Tigrayan prefixes, do NOT mention Eritrea/Asmara/Biniam/MTN unless stated):\n\n${punctuatedLead}`,
          140
        )
      );
      const lv2 = verifyTigrignaHardRules(punctuatedLead, retryLead, { isMatch: false, isStrictFormula: false });
      if (lv2.passed || (retryLead && hasSufficientGeez(retryLead) && lv2.severity < lv1.severity)) {
        tiLead = retryLead;
        lv1 = lv2;
      }
      if (lv1.cptLeaked || lv1.looped || !hasSufficientGeez(tiLead)) {
        tiLead = '';
        if (lv1.cptLeaked || lv1.looped) droppedPriorSentences++;
      }
    }

    if (tiLead && hasSufficientGeez(tiLead)) {
      cleanTiLead = tiLead.replace(/[።፡.:\s]+$/, '').trim();
      cleanEnLead = normalizeLeadCasing(rawInlineLead).replace(/[.:\s]+$/, '').trim();
    }
  }

  const assembled = autoRepairTigrignaOutput({ lead: cleanTiLead, body: tiLinesText });
  assembled.repairs.forEach((r) => criticRepairsSet.add(r));
  const enBody = cleanEnLead ? `${cleanEnLead}: ${enLinesText}` : enLinesText;
  const mesatiRes = enforceMesatiGate(assembled.text, { sourceEn: enBody });
  if (mesatiRes.stripped) {
    criticRepairsSet.add('mesati_gated');
  }
  const finalTiBody = mesatiRes.text;
  const briefAgeCheck = checkConflictingAgesInBrief(finalTiBody);
  if (briefAgeCheck.conflicting) {
    criticRepairsSet.add(`conflicting_ages_flagged:${briefAgeCheck.ages.join(',')}`);
  }
  const tiBody = finalTiBody;

  return {
    tiBody,
    tiSummary: tiBody,
    enBody,
    enSummary: enBody,
    retryTriggered,
    retryCount,
    criticRepairs: [...criticRepairsSet],
    conflictingAges: briefAgeCheck.conflicting ? briefAgeCheck.ages : [],
    droppedPriorSentences,
    modelTag: servedModel,
  };
}

const EDITORIAL_STATE_DOC_ID = 'editorial_state';
const EDITORIAL_STATE_MAX_BYTES = 4096;

function createEmptyEditorialState() {
  return {
    lastSkeletonIds: [],
    lastAngles: [],
    lastEnrichmentTypes: [],
    recentEnrichedPlayers: [],
    publishedDeltaHashes: [],
    prevTableRanks: null,
    updatedAt: '',
  };
}

function pruneRecentEnrichedPlayers(list, now = new Date()) {
  const cutoffMs = (now instanceof Date ? now.getTime() : Number(now) || Date.now()) - 24 * 3600000;
  const seen = new Set();
  const out = [];
  for (const entry of Array.isArray(list) ? list : []) {
    const k = String(entry?.k || entry || '').trim().toLowerCase();
    if (!k || seen.has(k)) continue;
    const atMs = entry?.at ? Date.parse(entry.at) : Date.now();
    if (Number.isFinite(atMs) && atMs < cutoffMs) continue;
    seen.add(k);
    out.push({ k, at: entry?.at || new Date(now).toISOString() });
  }
  return out.slice(-25);
}

async function loadEditorialState(db, { now = new Date() } = {}) {
  if (!db) return createEmptyEditorialState();
  try {
    const snap = await db.collection('apps').doc('sports').collection('scoreboard').doc(EDITORIAL_STATE_DOC_ID).get();
    if (!snap || !snap.exists) return createEmptyEditorialState();
    const d = snap.data() || {};
    return {
      lastSkeletonIds: Array.isArray(d.lastSkeletonIds) ? d.lastSkeletonIds.slice(-12) : [],
      lastAngles: Array.isArray(d.lastAngles) ? d.lastAngles.slice(-12) : [],
      lastEnrichmentTypes: Array.isArray(d.lastEnrichmentTypes) ? d.lastEnrichmentTypes.slice(-8) : [],
      recentEnrichedPlayers: pruneRecentEnrichedPlayers(d.recentEnrichedPlayers, now),
      publishedDeltaHashes: Array.isArray(d.publishedDeltaHashes) ? d.publishedDeltaHashes.slice(-60) : [],
      prevTableRanks: d.prevTableRanks && typeof d.prevTableRanks === 'object' ? d.prevTableRanks : null,
      updatedAt: String(d.updatedAt || ''),
    };
  } catch {
    return createEmptyEditorialState();
  }
}

async function saveEditorialState(db, state, { TimestampClass = null, now = new Date() } = {}) {
  const compact = {
    lastSkeletonIds: (Array.isArray(state?.lastSkeletonIds) ? state.lastSkeletonIds : []).filter(Boolean).slice(-12),
    lastAngles: (Array.isArray(state?.lastAngles) ? state.lastAngles : []).filter(Boolean).slice(-12),
    lastEnrichmentTypes: (Array.isArray(state?.lastEnrichmentTypes) ? state.lastEnrichmentTypes : []).filter(Boolean).slice(-8),
    recentEnrichedPlayers: pruneRecentEnrichedPlayers(state?.recentEnrichedPlayers, now),
    publishedDeltaHashes: [...new Set((Array.isArray(state?.publishedDeltaHashes) ? state.publishedDeltaHashes : []).filter(Boolean))].slice(-60),
    prevTableRanks: state?.prevTableRanks || null,
    updatedAt: TimestampClass ? TimestampClass.fromDate(now) : now.toISOString(),
  };
  const bytes = Buffer.byteLength(JSON.stringify({ ...compact, updatedAt: now.toISOString() }), 'utf8');
  if (db) {
    try {
      await db.collection('apps').doc('sports').collection('scoreboard').doc(EDITORIAL_STATE_DOC_ID).set(compact, { merge: true });
    } catch {
      // Non-fatal state persistence
    }
  }
  return { written: Boolean(db), bytes, state: compact };
}

function computeStructuredPlBudget(freshRssCount) {
  const n = Number(freshRssCount) || 0;
  if (n >= 6) return 2;
  if (n <= 2) return 4;
  return 3;
}

function interleaveStructuredNoAdjacentSameTag(stories) {
  const pool = [...(Array.isArray(stories) ? stories : [])];
  if (pool.length <= 1) return pool;
  const out = [];
  while (pool.length > 0) {
    const prevTag = out.length > 0 ? String(out[out.length - 1].tag || '') : '';
    let pickIdx = pool.findIndex((s) => String(s.tag || '') !== prevTag);
    if (pickIdx < 0) pickIdx = 0;
    out.push(pool.splice(pickIdx, 1)[0]);
  }
  return out;
}

function applyEditorialCooldownAndBudget(stories, { editorialState = createEmptyEditorialState(), freshRssCount = 0, budgetOverride = null } = {}) {
  const budget = budgetOverride !== null ? budgetOverride : computeStructuredPlBudget(freshRssCount);
  const seenHashes = new Set(editorialState.publishedDeltaHashes || []);
  const lastSkel = (editorialState.lastSkeletonIds || []).slice(-1)[0] || '';
  const lastAngle = (editorialState.lastAngles || []).slice(-1)[0] || '';

  const fresh = (Array.isArray(stories) ? stories : []).filter((s) => {
    if (!s) return false;
    if (s.deltaHash && seenHashes.has(s.deltaHash)) return false;
    return true;
  });

  const ranked = [...fresh].sort((a, b) => {
    const penA = (a.skeletonId && a.skeletonId === lastSkel ? 15 : 0) + (a.angle && a.angle === lastAngle ? 10 : 0);
    const penB = (b.skeletonId && b.skeletonId === lastSkel ? 15 : 0) + (b.angle && b.angle === lastAngle ? 10 : 0);
    return (b.editorialPriority || 80) - penB - ((a.editorialPriority || 80) - penA);
  });

  const interleaved = interleaveStructuredNoAdjacentSameTag(ranked);
  return interleaved.slice(0, Math.max(1, budget));
}

function isGpuUnavailableError(err) {
  if (!err) return false;
  if (err.name === 'AbortError') return true;
  if (typeof err.httpStatus === 'number' && isSleepingHttpStatus(err.httpStatus)) return true;
  if (typeof err.httpStatus !== 'number') return true;
  return false;
}

const CARD_ELIGIBLE_LEAGUES = new Set(['PL', 'PD', 'SA']);
const EN_MONTHS_LIST = Object.freeze([
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
]);

function formatUtcDateTi(isoStr) {
  if (!isoStr) return '';
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return '';
  const day = d.getUTCDate();
  const monEn = EN_MONTHS_LIST[d.getUTCMonth()] || '';
  const monTi = MONTHS_TI[monEn] || monEn;
  return monTi ? `${day} ${monTi}` : '';
}

function buildMatchStatCardPayloads(enrichedResults = [], { rawFdResults = [], espnMatches = [] } = {}) {
  const fdById = new Map();
  for (const raw of Array.isArray(rawFdResults) ? rawFdResults : []) {
    if (raw && raw.id) fdById.set(String(raw.id), raw);
  }
  const espnList = Array.isArray(espnMatches) ? espnMatches : [];
  const payloads = [];
  const seenIds = new Set();

  const findMatchingEspn = (r) => {
    const comp = String(r.comp || '').toUpperCase();
    const hKey = normalizeClubKey(r.home);
    const aKey = normalizeClubKey(r.away);
    const rMs = new Date(r.utcDate || 0).getTime();
    return espnList.find((em) => {
      if (!em || String(em.comp || '').toUpperCase() !== comp) return false;
      if ((em.homeKey || normalizeClubKey(em.home)) !== hKey) return false;
      if ((em.awayKey || normalizeClubKey(em.away)) !== aKey) return false;
      const eMs = new Date(em.utcDate || 0).getTime();
      if (Number.isFinite(rMs) && Number.isFinite(eMs) && rMs > 0 && eMs > 0) {
        return Math.abs(rMs - eMs) <= 48 * 3600000;
      }
      return r.homeScore === em.homeScore && r.awayScore === em.awayScore;
    });
  };

  for (const r of Array.isArray(enrichedResults) ? enrichedResults : []) {
    if (!r) continue;
    const comp = String(r.comp || '').toUpperCase();
    if (!CARD_ELIGIBLE_LEAGUES.has(comp)) continue;
    const fid = String(r.id || r.fixtureId || '').trim();
    if (!fid || seenIds.has(fid)) continue;

    const detail = r.detail || null;
    const compactStats = r.stats || detail?.stats || null;
    const stats = compactStats
      ? {
          poss: compactStats.poss || (detail ? [detail.hp ?? 50, detail.ap ?? 50] : [50, 50]),
          shots: compactStats.shots || (detail ? [detail.hs ?? 0, detail.as ?? 0] : [0, 0]),
          sot: compactStats.sot || (detail ? [detail.hot ?? 0, detail.aot ?? 0] : [0, 0]),
          passes: compactStats.passes || [0, 0],
          ...(compactStats.passAcc ? { passAcc: compactStats.passAcc } : {}),
          corners: compactStats.corners || (detail ? [detail.hc ?? 0, detail.ac ?? 0] : [0, 0]),
          fouls: compactStats.fouls || [0, 0],
          saves: compactStats.saves || (detail ? [detail.hsv ?? 0, detail.asv ?? 0] : [0, 0]),
        }
      : null;
    if (!stats) continue;

    const fdRaw = fdById.get(fid) || null;
    const espnMatch = findMatchingEspn(r);
    const events = Array.isArray(r.events) && r.events.length > 0
      ? r.events
      : Array.isArray(detail?.events)
        ? detail.events
        : [];
    const scorers = events
      .filter((ev) => ev && ev.kind === 'G' && ev.player)
      .map((ev) => ({
        min: ev.min,
        player: ev.og ? `${ev.player} (OG)` : ev.pen ? `${ev.player} (P)` : ev.player,
        team: ev.team || '',
      }));

    seenIds.add(fid);
    payloads.push({
      fixtureId: fid,
      comp,
      matchday: r.matchday || fdRaw?.matchday || null,
      dateTi: formatUtcDateTi(r.utcDate),
      home: r.home,
      away: r.away,
      homeTla: fdRaw?.homeTeam?.tla || espnMatch?.homeTla || '',
      awayTla: fdRaw?.awayTeam?.tla || espnMatch?.awayTla || '',
      homeCrest: fdRaw?.homeTeam?.crest || espnMatch?.homeCrest || '',
      awayCrest: fdRaw?.awayTeam?.crest || espnMatch?.awayCrest || '',
      homeScore: r.homeScore,
      awayScore: r.awayScore,
      htHome: r.htHome,
      htAway: r.htAway,
      scorers,
      stats,
      homeFormation: detail?.hForm || espnMatch?.lineups?.home?.formation || '',
      awayFormation: detail?.aForm || espnMatch?.lineups?.away?.formation || '',
      homeLineup: Array.isArray(detail?.hXI) && detail.hXI.length > 0 ? detail.hXI : espnMatch?.lineups?.home?.startingXI || [],
      awayLineup: Array.isArray(detail?.aXI) && detail.aXI.length > 0 ? detail.aXI : espnMatch?.lineups?.away?.startingXI || [],
    });
  }

  return payloads;
}

function buildPlayerCardPayloads(enrichedResults = [], { rawFdResults = [], espnMatches = [] } = {}) {
  const fdById = new Map();
  for (const raw of Array.isArray(rawFdResults) ? rawFdResults : []) {
    if (raw && raw.id) fdById.set(String(raw.id), raw);
  }
  const espnList = Array.isArray(espnMatches) ? espnMatches : [];
  const resultsList = Array.isArray(enrichedResults) ? enrichedResults : [];
  const payloads = [];
  const seenKeys = new Set();

  for (const em of espnList) {
    if (!em || !em.starPlayer) continue;
    const comp = String(em.comp || '').toUpperCase();
    if (!CARD_ELIGIBLE_LEAGUES.has(comp)) continue;

    const eHKey = em.homeKey || normalizeClubKey(em.home);
    const eAKey = em.awayKey || normalizeClubKey(em.away);
    const eMs = new Date(em.utcDate || 0).getTime();

    const matchedRes = resultsList.find((r) => {
      if (!r || String(r.comp || '').toUpperCase() !== comp) return false;
      if (normalizeClubKey(r.home) !== eHKey || normalizeClubKey(r.away) !== eAKey) return false;
      const rMs = new Date(r.utcDate || 0).getTime();
      if (Number.isFinite(rMs) && Number.isFinite(eMs) && rMs > 0 && eMs > 0) {
        return Math.abs(rMs - eMs) <= 48 * 3600000;
      }
      return r.homeScore === em.homeScore && r.awayScore === em.awayScore;
    });

    const fixtureId = matchedRes?.id ? String(matchedRes.id) : String(em.id || em.starPlayer.fixtureId || '');
    const playerId = String(em.starPlayer.playerId || '').trim();
    if (!fixtureId || !playerId) continue;

    const dedupeKey = `${fixtureId}:${playerId}`;
    if (seenKeys.has(dedupeKey)) continue;
    seenKeys.add(dedupeKey);

    const fdRaw = matchedRes?.id ? fdById.get(String(matchedRes.id)) : null;
    const isHomeClub = normalizeClubKey(em.starPlayer.club) === eHKey;
    const canonicalCrest = isHomeClub
      ? fdRaw?.homeTeam?.crest || em.homeCrest || em.starPlayer.clubCrest || ''
      : fdRaw?.awayTeam?.crest || em.awayCrest || em.starPlayer.clubCrest || '';

    payloads.push({
      ...em.starPlayer,
      fixtureId,
      comp,
      clubCrest: canonicalCrest,
    });
  }

  return payloads;
}

async function runSportsFeedSync({
  db,
  TimestampClass,
  env = process.env,
  feeds,
  opmlPath = DEFAULT_OPML_PATH,
  competitions = FOOTBALL_DATA_COMPETITIONS,
  activeLeagues,
  maxArticles = MAX_NEW_ARTICLES_PER_RUN,
  skipRss = false,
  dryRun = false,
  shadowMode = false,
  evalMode = false,
  wholeArticleMode = false,
  articlesCollection = 'articles',
  now = new Date(),
  fetchImpl = fetch,
  sleepImpl = defaultSleep,
  callUpstream,
  extractFactsImpl,
  meaningCheckImpl,
  logger = console,
}) {
  const activeCfg = resolveActiveLeagues(activeLeagues !== undefined ? activeLeagues : env);
  const feedMetaInfo = Array.isArray(feeds)
    ? { feeds, source: 'explicit_override', opmlPath }
    : loadConfiguredFeedsWithMeta(opmlPath);
  const activeFeeds = feedMetaInfo.feeds;
  const feedDiagnostics = createFeedDiagnostics(feedMetaInfo.source);
  const targetCollection = String(articlesCollection || (evalMode ? 'eval_articles' : 'articles')).trim() || 'articles';
  const { endpointBase, apiKey, modelTag, timeoutMs } = resolveRuntimeConfig(env);
  const completionsUrl = endpointBase ? buildCompletionsUrl(endpointBase) : '';
  const hasTranslator = Boolean(completionsUrl || callUpstream);
  const limit = Math.max(1, Math.min(MAX_ALLOWED_ARTICLES_PER_RUN, Number(maxArticles) || MAX_NEW_ARTICLES_PER_RUN));

  const allFetched = [];
  const feedErrors = [];
  const fdApiKey = String(env.FOOTBALL_DATA_API_KEY || '').trim();

  let scoreboardSummary = { written: false, resultsCount: 0, fixturesCount: 0, detailAttached: 0, bytes: 0 };
  let tablesSummary = { written: false, leaguesCount: 0, rowsCount: 0, bytes: 0 };
  let matchFetched = 0;
  let sbRawResults = [];
  let sbRawFixtures = [];
  let sbSnapshot = null;
  if (fdApiKey) {
    const sbRes = await fetchScoreboardSnapshot({
      apiKey: fdApiKey,
      now,
      fetchImpl,
      sleepImpl,
      logger,
    });
    sbRawResults = sbRes.rawResults || [];
    sbRawFixtures = sbRes.rawFixtures || [];
    sbSnapshot = sbRes.ok ? sbRes.snapshot : null;
    if (Array.isArray(sbRes.errors) && sbRes.errors.length > 0) {
      feedErrors.push(...sbRes.errors);
    }
  }

  let plUclSourceStatus = [];
  let plUclFormulaCount = 0;
  const plUclRes = await fetchAllPlUclSources({
    env,
    db,
    now,
    activeLeagues: activeCfg.codes,
    prefetchedMatches: fdApiKey ? { finished: sbRawResults, upcoming: sbRawFixtures } : null,
    fetchImpl,
    sleepImpl,
    logger,
  });
  plUclSourceStatus = plUclRes.sourceStatus || [];
  const fplPlayersForEnrichment = plUclRes.sources?.fpl?.data?.players || [];
  const plDobMap =
    !skipRss && fplPlayersForEnrichment.length > 0 && fdApiKey
      ? await fetchPlSquadDobMap({ apiKey: fdApiKey, db, now, fetchImpl, logger })
      : {};

  let enrichedResultsForCards = [];
  if (sbSnapshot) {
    const espnMatches = plUclRes.sources?.espn?.data?.matches || [];
    const fplFxMatches = plUclRes.sources?.fplFixtures?.data?.matches || [];
    let enrichedResults = attachEspnDetailsToScoreboard(sbSnapshot.results, espnMatches, { fplFixtures: fplFxMatches });
    enrichedResultsForCards = enrichedResults;
    let enrichedSnap = { ...sbSnapshot, results: enrichedResults };
    let sbBytes = Buffer.byteLength(JSON.stringify(enrichedSnap), 'utf8');
    if (sbBytes >= 40000) {
      enrichedResults = enrichedResults.map((r, idx) => {
        if (idx < 6 || !r?.detail) return r;
        const { hXI, aXI, ...slimDetail } = r.detail;
        return { ...r, detail: slimDetail };
      });
      enrichedSnap = { ...sbSnapshot, results: enrichedResults };
      sbBytes = Buffer.byteLength(JSON.stringify(enrichedSnap), 'utf8');
    }
    if (db && !evalMode) {
      await db.collection('apps').doc('sports').collection('scoreboard').doc('latest').set({
        updatedAt: TimestampClass ? TimestampClass.fromDate(now) : enrichedSnap.updatedAt,
        sourceUrl: FOOTBALL_DATA_SITE_URL,
        results: enrichedResults,
        fixtures: enrichedSnap.fixtures,
      });
    }
    scoreboardSummary = {
      written: Boolean(db && !evalMode),
      resultsCount: enrichedResults.length,
      fixturesCount: enrichedSnap.fixtures.length,
      detailAttached: enrichedResults.filter((r) => Boolean(r.detail || r.stats || r.events?.length)).length,
      bytes: sbBytes,
    };
  }

  const prefetchedTables = {};
  const fdPlUclSt = plUclRes.sources?.footballData?.data?.standings || {};
  for (const lg of TABLE_LEAGUES) {
    const code = lg.code;
    if (fdPlUclSt[code]?.total?.length > 0) {
      prefetchedTables[code] = { code, table: fdPlUclSt[code].total };
    } else if (plUclRes.sources?.fotMob?.data?.[code]?.total?.length > 0) {
      prefetchedTables[code] = { code, table: plUclRes.sources.fotMob.data[code].total };
    }
  }
  if (!evalMode && (fdApiKey || Object.keys(prefetchedTables).length > 0)) {
    const tblRes = await syncLeagueTablesSnapshot({
      db,
      TimestampClass,
      apiKey: fdApiKey,
      prefetchedStandings: prefetchedTables,
      now,
      fetchImpl,
      sleepImpl,
      logger,
    });
    tablesSummary = {
      written: tblRes.written,
      leaguesCount: tblRes.leaguesCount,
      rowsCount: tblRes.rowsCount,
      bytes: tblRes.bytes,
    };
    if (Array.isArray(tblRes.errors) && tblRes.errors.length > 0) {
      feedErrors.push(...tblRes.errors);
    }
  }

  const editorialState = await loadEditorialState(db);

  let newsFetched = 0;
  const rssItems = [];
  if (!skipRss) {
    await Promise.all([
      ...activeFeeds.map(async (feedMeta) => {
        try {
          const items = await fetchRssFeedItems(feedMeta, {
            fetchImpl,
            now,
            activeLeagues: activeCfg.codes,
            fplPlayers: fplPlayersForEnrichment,
            diagnostics: feedDiagnostics,
          });
          newsFetched += items.length;
          rssItems.push(...items);
        } catch (err) {
          const tag = feedMeta.tag || deriveShortTag(feedMeta.sourceName, feedMeta.url);
          bumpSourceStat(feedDiagnostics, tag, 'errors', 1);
          bumpRejection(feedDiagnostics, classifyFetchErrorReason(err));
          feedErrors.push({ feed: feedMeta.id, error: err?.message || String(err) });
          if (logger?.warn) {
            logger.warn('RSS feed fetch warning', { feed: feedMeta.id, error: err?.message || String(err) });
          }
        }
      }),
      fetchEspnSoccerNews({
        activeLeagues: activeCfg.codes,
        fetchImpl,
        now,
        fplPlayers: fplPlayersForEnrichment,
        diagnostics: feedDiagnostics,
        logger,
      }).then((espnNews) => {
        newsFetched += espnNews.length;
        rssItems.push(...espnNews);
      }),
    ]);
  }

  const favMatchAlerts = buildFavoriteClubMatchAlerts({
    sources: plUclRes.sources,
    env,
    activeLeagues: activeCfg.codes,
    now,
  });
  if (favMatchAlerts.length > 0) {
    allFetched.push(...favMatchAlerts);
    matchFetched += favMatchAlerts.length;
  }

  const usePlEditorial = activeCfg.set.has('PL') && activeCfg.codes.length <= 4;
  const rawPlUclStories = buildPlUclFormulaStories({
    sources: plUclRes.sources,
    maxStories: MAX_PL_UCL_FORMULA_STORIES,
    activeLeagues: activeCfg.codes,
    previousTableState: editorialState.prevTableRanks,
    usePlAngleEngine: usePlEditorial,
    now,
  });

  const multiLeagueBudget =
    activeCfg.codes.length > 1
      ? Math.min(8, computeStructuredPlBudget(rssItems.length) + activeCfg.codes.length - 1)
      : null;

  const plUclStories = usePlEditorial
    ? applyEditorialCooldownAndBudget(rawPlUclStories, {
        editorialState,
        freshRssCount: rssItems.length,
        budgetOverride: skipRss
          ? Math.min(8, Math.max(4, rawPlUclStories.length))
          : multiLeagueBudget,
      })
    : rawPlUclStories;

  // Part 17.4: Guard projection posts at sync time (blocks unchanged/cooldown projections from both website & Telegram)
  const prevProjState = editorialState.lastProjState || {};
  const nextProjState = { ...prevProjState };
  const filteredPlUclStories = plUclStories.filter((st) => {
    const isProj = String(st?.formula || '').toUpperCase().includes('PROJECTION') || String(st?.tag || '').toUpperCase().startsWith('PROJ');
    if (!isProj) return true;
    const comp = String(st?.tag || '').split('·')[1] || 'PL';
    const pctMatch = String(st?.enBody || '').match(/(\d+(?:\.\d+)?)%/);
    const pct = pctMatch ? Number(pctMatch[1]) : 50;
    const guard = evaluateProjectionPost({
      leagueCode: comp,
      matchday: Number(st?.matchday) || 17,
      entries: [{ team: st?.enTitle || comp, pct }],
      prevState: prevProjState[comp] || null,
      nowMs: now.getTime(),
    });
    if (!guard.allow) {
      if (logger?.info) logger.info(`[Part 17.4] Blocked duplicate/cooldown projection (${comp}): ${guard.reason}`);
      return false;
    }
    nextProjState[comp] = { hash: guard.hash, postedAtMs: now.getTime(), entries: [{ team: st?.enTitle || comp, pct }] };
    return true;
  });

  if (filteredPlUclStories.length > 0) {
    plUclFormulaCount = filteredPlUclStories.length;
    matchFetched = filteredPlUclStories.length;
    allFetched.push(...filteredPlUclStories);
  } else if (fdApiKey && !activeCfg.isPlOnly) {
    const compByCode = new Map(competitions.map((c) => [c.code.toUpperCase(), c]));
    const derivedFinished = [];
    for (const m of [...sbRawResults].reverse().slice(0, MAX_FORMULA_STORIES_PER_RUN)) {
      const code = String(m?.competition?.code || '').toUpperCase();
      const comp = compByCode.get(code);
      if (!comp) continue;
      const brief = buildFootballDataBrief(m, comp);
      if (brief) derivedFinished.push(brief);
    }
    if (derivedFinished.length > 0) {
      matchFetched = derivedFinished.length;
      allFetched.push(...derivedFinished);
    }
  }
  allFetched.push(...rssItems);

  const byId = new Map();
  for (const it of allFetched) {
    const prev = byId.get(it.articleId);
    if (!prev || (it.type === 'MATCH' && prev.type !== 'MATCH')) {
      byId.set(it.articleId, it);
    }
  }

  const recentFirestoreItems = !skipRss && !evalMode
    ? await fetchRecentArticlesForDedup(db, { now, windowHours: DEDUP_WINDOW_HOURS, TimestampClass })
    : [];
  const candidates = selectWireCandidates([...byId.values()], {
    existingRecentItems: recentFirestoreItems,
    dedupWindowHours: DEDUP_WINDOW_HOURS,
    dedupJaccardThreshold: DEDUP_JACCARD_THRESHOLD,
    diagnostics: feedDiagnostics,
  });
  const colRef = db.collection('apps').doc('sports').collection(targetCollection);
  const toProcess = [];

  for (const item of candidates) {
    if (toProcess.length >= limit) break;
    const docRef = colRef.doc(item.articleId);
    const snap = await docRef.get();
    if (!snap.exists) {
      toProcess.push({ item, docRef, isNew: true });
    } else {
      const existing = snap.data() || {};
      if (existing.translationStatus === 'pending' && hasTranslator) {
        toProcess.push({ item, docRef, isNew: false });
      }
    }
  }

  let created = 0;
  let translated = 0;
  let deterministicPublished = 0;
  let enrichedRssCount = 0;
  let retried = 0;
  let pending = 0;
  let hardGateRejected = 0;
  let g7Quarantined = 0;
  let g7Passed = 0;
  let g7RepairedOnRetry = 0;
  let consecutiveGpuErrors = 0;
  let gpuOffline = !hasTranslator;
  const factFirstGateEnabled = String(env.FACT_FIRST_GATE || '').trim().toLowerCase() === 'true';
  const extractCfgForGate = resolveExtractConfig(env);
  const btCfgForGate = resolveBackTranslationConfig(env);
  const recentEnrichFactTypes = [...(editorialState.lastEnrichmentTypes || [])];
  const recentEnrichedPlayers = [...(editorialState.recentEnrichedPlayers || [])];
  const enrichedPlayerKeys = new Set(recentEnrichedPlayers.map((e) => e.k).filter(Boolean));
  const newSkeletonIds = [...(editorialState.lastSkeletonIds || [])];
  const newAngles = [...(editorialState.lastAngles || [])];
  const newDeltaHashes = [...(editorialState.publishedDeltaHashes || [])];

  for (const entry of toProcess) {
    const { item, docRef, isNew } = entry;
    const publishedTs = TimestampClass ? TimestampClass.fromDate(item.publishedAt) : item.publishedAt.toISOString();
    const isFormulaData = Boolean(item.strictFormula || item.sourceType === 'leon-data');

    const compactBase = {
      type: item.type,
      sourceType: item.sourceType || (item.type === 'MATCH' ? 'leon-data' : 'rss'),
      ...(item.formula ? { formula: item.formula } : {}),
      ...(item.angle ? { angle: item.angle } : {}),
      ...(item.skeletonId ? { skeletonId: item.skeletonId } : {}),
      ...(item.deltaHash ? { deltaHash: item.deltaHash } : {}),
      ...(typeof item.editorialPriority === 'number' ? { editorialPriority: item.editorialPriority } : {}),
      ...(item.matchStats ? { matchStats: item.matchStats } : {}),
      ...(item.storyTag ? { storyTag: item.storyTag } : {}),
      ...(item.storyBadgeTi ? { storyBadgeTi: item.storyBadgeTi } : {}),
      ...(Array.isArray(item.relatedSources) && item.relatedSources.length > 0
        ? { relatedSources: item.relatedSources.slice(0, 4) }
        : {}),
      tag: item.tag,
      src: item.src,
      publishedAt: publishedTs,
      enBody: item.enBody || item.enSummary,
      enSummary: item.enBody || item.enSummary,
      enTitle: item.enTitle,
      url: isFormulaData || item.type === 'MATCH' ? '' : normalizeAttributionUrl(item.url, false),
      modelTag: modelTag,
    };

    if (
      item.nlgMode === 'deterministic_template' &&
      item.tiBody &&
      hasSufficientGeez(item.tiBody) &&
      !checkRepetitionLoop(item.tiBody).looped &&
      !checkScoreGuard(item.enBody || '', item.tiBody).needsRetry
    ) {
      await docRef.set(
        {
          ...compactBase,
          tiBody: item.tiBody,
          tiSummary: item.tiBody,
          translationStatus: 'done',
          modelTag: 'leon_nlg_v1',
          criticRepairs: [],
          retryCount: 0,
        },
        { merge: true }
      );
      if (isNew) created++;
      translated++;
      deterministicPublished++;
      if (item.skeletonId) newSkeletonIds.push(item.skeletonId);
      if (item.angle) newAngles.push(item.angle);
      if (item.deltaHash) newDeltaHashes.push(item.deltaHash);
      continue;
    }

    if (!gpuOffline && hasTranslator) {
      // Pre-Translation Fact-First Input (for NEWS items when FACT_FIRST_GATE=true):
      // Distill bloated tabloid prose into clean, resolved English sentences before calling full100_sft_v5.
      let itemForTranslation = item;
      let preExtractMeta = null;
      if (factFirstGateEnabled && item.type === 'NEWS' && (extractFactsImpl || extractCfgForGate.configured)) {
        try {
          const exFn = extractFactsImpl || extractCleanEnglishFactsForTranslation;
          const exRes = await exFn(
            {
              enTitle: item.enTitle,
              enSnippet: item.enBody || item.enSummary || '',
              sourceOutlet: item.src || item.tag || '',
            },
            { env, fetchImpl }
          );
          if (exRes && exRes.ok && Array.isArray(exRes.sentences) && exRes.sentences.length > 0) {
            itemForTranslation = {
              ...item,
              summaryLines: exRes.sentences,
              enBody: exRes.sentences.join(' '),
              enSummary: exRes.sentences.join(' '),
              inlineLead: '',
            };
            preExtractMeta = { modelUsed: exRes.modelUsed || '', sentenceCount: exRes.sentences.length };
          }
        } catch (exErr) {
          if (logger?.warn) {
            logger.warn('[FactFirstGate] Pre-translation Gemini extraction error; falling back to cleaned RSS text', {
              articleId: item.articleId,
              error: exErr?.message || String(exErr),
            });
          }
        }
      }

      let lastErr = null;
      let tr = null;
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          tr = await translateWireItem(itemForTranslation, {
            completionsUrl,
            apiKey,
            modelTag,
            timeoutMs,
            wholeArticleMode: Boolean(wholeArticleMode),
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
        let finalTi = tr.tiBody;
        let finalEn = tr.enBody;
        let playerEnrichMeta = null;

        if (item.type === 'NEWS' && fplPlayersForEnrichment.length > 0) {
          const enr = enrichRssArticleWithPlayerContext({
            enTitle: item.enTitle,
            enBody: finalEn,
            tiBody: finalTi,
            players: fplPlayersForEnrichment,
            dobMap: plDobMap,
            recentFactTypes: recentEnrichFactTypes,
            enrichedPlayerKeys,
            now,
          });
          if (enr.enriched) {
            finalTi = enr.tiBody;
            finalEn = enr.enBody;
            enrichedRssCount++;
            if (enr.playerKey) {
              recentEnrichedPlayers.push({ k: enr.playerKey, at: now.toISOString() });
            }
            playerEnrichMeta = { player: enr.playerName, factType: enr.factType };
          }
        }

        // G1 Phase 1 (shadow) + G3 (weekday auto-repair) + G8 (final script/dialect) + G9 (admin trace)
        let guardEval = evaluatePublishingGuards({
          enTitle: item.enTitle,
          enBody: finalEn,
          tiTitle: '',
          tiBody: finalTi,
          url: item.url || '',
          categories: [],
          criticVerdicts: [
            {
              passed: !tr.retryTriggered || (Array.isArray(tr.criticRepairs) && tr.criticRepairs.length === 0),
              severity: tr.retryTriggered ? 'retry' : 'ok',
              reasons: Array.isArray(tr.criticRepairs) ? tr.criticRepairs : [],
            },
          ],
        });
        if (guardEval.weekdayRepaired && guardEval.repairedTiBody) {
          finalTi = guardEval.repairedTiBody;
        }

        // Pre-Publish G7 Back-Translation Gate (when FACT_FIRST_GATE=true for NEWS items)
        let g7VerdictLabel = '';
        let g7Attempts = [];
        if (factFirstGateEnabled && item.type === 'NEWS' && (meaningCheckImpl || btCfgForGate.configured)) {
          const judgeFn = meaningCheckImpl || runMeaningCheck;
          const g7SourceEn = `${itemForTranslation.enTitle || item.enTitle || ''}. ${finalEn || ''}`.trim();
          let firstJudge = null;
          let g7ApiFailed = false;
          try {
            firstJudge = await judgeFn(g7SourceEn, finalTi, { env, fetchImpl });
          } catch (g7Err) {
            g7ApiFailed = true;
            g7VerdictLabel = 'api_error';
            if (logger?.warn) {
              logger.warn('[FactFirstGate] G7 API error (not a verdict failure); proceeding with regex-verified output', {
                articleId: item.articleId,
                error: g7Err?.message || String(g7Err),
              });
            }
          }

          if (!g7ApiFailed && firstJudge) {
            g7Attempts.push({ attempt: 1, ...firstJudge });
            if (firstJudge.verdict === 'pass') {
              g7VerdictLabel = 'pass';
              g7Passed++;
            } else if (firstJudge.verdict === 'skipped') {
              g7VerdictLabel = 'skipped';
            } else {
              // G7 FAILED -> trigger 1 targeted repair retry on full100_sft_v5 with exact G7 failure reason
              const failParts = [firstJudge.reason];
              if (Array.isArray(firstJudge.invented_facts) && firstJudge.invented_facts.length > 0) {
                failParts.push(`invented_facts=${firstJudge.invented_facts.join('; ')}`);
              }
              const g7RepairHint = failParts.filter(Boolean).join(' | ') || 'semantic_mismatch';
              let retryTr = null;
              let retryTi = '';
              let secondJudge = null;
              let retryApiFailed = false;
              try {
                retryTr = await translateWireItem(itemForTranslation, {
                  completionsUrl,
                  apiKey,
                  modelTag,
                  timeoutMs,
                  wholeArticleMode: Boolean(wholeArticleMode),
                  g7RepairHint,
                  ...(callUpstream ? { callUpstream } : {}),
                });
              } catch (retryErr) {
                if (logger?.warn) {
                  logger.warn('[FactFirstGate] G7 targeted repair retry failed on translator', {
                    articleId: item.articleId,
                    error: retryErr?.message || String(retryErr),
                  });
                }
              }

              if (retryTr && retryTr.tiBody && hasSufficientGeez(retryTr.tiBody)) {
                retryTi = retryTr.tiBody;
                const retryGuard = evaluatePublishingGuards({
                  enTitle: item.enTitle,
                  enBody: retryTr.enBody || finalEn,
                  tiTitle: '',
                  tiBody: retryTi,
                  url: item.url || '',
                  categories: [],
                  criticVerdicts: [{ passed: true, severity: 'ok', reasons: [] }],
                });
                if (retryGuard.weekdayRepaired && retryGuard.repairedTiBody) {
                  retryTi = retryGuard.repairedTiBody;
                }
                try {
                  secondJudge = await judgeFn(g7SourceEn, retryTi, { env, fetchImpl });
                } catch (g7Err2) {
                  retryApiFailed = true;
                  if (logger?.warn) {
                    logger.warn('[FactFirstGate] G7 API error on retry verification', {
                      articleId: item.articleId,
                      error: g7Err2?.message || String(g7Err2),
                    });
                  }
                }
              }

              if (secondJudge) g7Attempts.push({ attempt: 2, ...secondJudge });

              if (!retryApiFailed && secondJudge && secondJudge.verdict === 'pass') {
                finalTi = retryTi;
                finalEn = retryTr.enBody || finalEn;
                guardEval = evaluatePublishingGuards({
                  enTitle: item.enTitle,
                  enBody: finalEn,
                  tiTitle: '',
                  tiBody: finalTi,
                  url: item.url || '',
                  categories: [],
                  criticVerdicts: [{ passed: true, severity: 'ok', reasons: ['g7_repair_retry_passed'] }],
                });
                tr.retryTriggered = true;
                tr.retryCount = (Number(tr.retryCount) || 0) + 1;
                tr.criticRepairs = [...new Set([...(Array.isArray(tr.criticRepairs) ? tr.criticRepairs : []), 'g7_repair_retry_passed'])];
                g7VerdictLabel = 'pass';
                g7Passed++;
                g7RepairedOnRetry++;
              } else if (retryApiFailed) {
                g7VerdictLabel = 'api_error';
              } else {
                // Retry STILL FAILED G7 -> quarantine to article_traces, do NOT publish to articles or Telegram
                g7Quarantined++;
                const qReason = secondJudge?.reason || firstJudge.reason || 'g7_failed_after_retry';
                if (logger?.warn) {
                  logger.warn('[FactFirstGate] Quarantined article after G7 failure on both attempts', {
                    articleId: item.articleId,
                    reason: qReason,
                  });
                }
                if (db && !evalMode) {
                  try {
                    const qTrace = buildArticleTraceDoc({
                      articleId: item.articleId,
                      enBodySent: finalEn,
                      promptTemplateIds: [tr.translationMode || 'sentence_by_sentence'],
                      rawTiLines: [tr.tiBody],
                      repairedTiLines: [retryTi || finalTi],
                      criticVerdicts: [{ passed: false, severity: 'quarantined', reasons: [qReason] }],
                      guardResults: guardEval.guardResults,
                      wouldHold: true,
                      holdReasons: [`g7_quarantined:${qReason}`],
                      retryCount: (Number(tr.retryCount) || 0) + 1,
                      modelTag: tr.modelTag || modelTag,
                      src: item.src || item.tag || '',
                      ts: now.toISOString(),
                    });
                    qTrace.quarantined = true;
                    qTrace.quarantineReason = qReason;
                    qTrace.g7Verdict = 'fail';
                    qTrace.g7Attempts = g7Attempts;
                    qTrace.attemptedTi = finalTi;
                    qTrace.retryTi = retryTi;
                    if (preExtractMeta) qTrace.preExtract = preExtractMeta;
                    await db.collection('apps').doc('sports').collection('article_traces').doc(item.articleId).set(qTrace, { merge: true });
                  } catch {
                    // Non-fatal quarantine trace write
                  }
                }
                continue;
              }
            }
          }
        }

        await docRef.set(
          {
            ...compactBase,
            tiBody: finalTi,
            tiSummary: finalTi,
            enBody: finalEn,
            enSummary: finalEn,
            ...(playerEnrichMeta ? { playerEnrichment: playerEnrichMeta } : {}),
            translationStatus: 'done',
            wouldHold: guardEval.wouldHold,
            holdReasons: guardEval.holdReasons,
            modelTag: tr.modelTag,
            ...(tr.translationMode ? { translationMode: tr.translationMode } : {}),
            ...(g7VerdictLabel ? { g7Verdict: g7VerdictLabel } : {}),
            criticRepairs: Array.isArray(tr.criticRepairs) ? tr.criticRepairs : [],
            retryCount: Number(tr.retryCount) || 0,
          },
          { merge: true }
        );

        // G9 + Part 14 Shadow: Write admin-only trace to apps/sports/article_traces/{articleId}
        if (db && !evalMode) {
          try {
            let factFirstShadow = null;
            const ffCfg = resolveExtractConfig(env);
            if (!factFirstGateEnabled && item.type === 'NEWS' && ffCfg.shadowEnabled && ffCfg.configured) {
              try {
                const ff = await runFactFirstShadow({
                  enTitle: item.enTitle,
                  enSnippet: item.enBody || item.enSummary || '',
                  sourceOutlet: item.src || item.tag || '',
                  sourceUrl: item.url || '',
                  publishedAt: item.publishedAt ? new Date(item.publishedAt).toISOString() : now.toISOString(),
                });
                factFirstShadow = {
                  status: ff.status,
                  reason: ff.reason,
                  modelUsed: ff.modelUsed || '',
                  frame: ff.frame || null,
                  tiText: ff.tiText || '',
                  btVerdict: ff.btVerdict || null,
                };
              } catch (ffErr) {
                factFirstShadow = { status: 'error', reason: ffErr?.message || String(ffErr) };
              }
            }

            let angleV2Shadow = null;
            if (item.type === 'MATCH' && item.matchData) {
              try {
                angleV2Shadow = detectMatchAnglesV2(item.matchData);
              } catch (_) {}
            }

            const traceDoc = buildArticleTraceDoc({
              articleId: item.articleId,
              enBodySent: finalEn,
              promptTemplateIds: [tr.translationMode || 'sentence_by_sentence'],
              rawTiLines: [tr.tiBody],
              repairedTiLines: [finalTi],
              criticVerdicts: [{ passed: !tr.retryTriggered, severity: tr.retryTriggered ? 'retry' : 'ok', reasons: tr.criticRepairs || [] }],
              guardResults: guardEval.guardResults,
              wouldHold: guardEval.wouldHold,
              holdReasons: guardEval.holdReasons,
              retryCount: Number(tr.retryCount) || 0,
              modelTag: tr.modelTag || modelTag,
              src: item.src || item.tag || '',
              ts: now.toISOString(),
            });
            if (factFirstShadow) traceDoc.factFirst = factFirstShadow;
            if (angleV2Shadow) traceDoc.angleV2 = angleV2Shadow;
            if (g7VerdictLabel) traceDoc.g7Verdict = g7VerdictLabel;
            if (g7Attempts.length > 0) traceDoc.g7Attempts = g7Attempts;
            if (preExtractMeta) traceDoc.preExtract = preExtractMeta;
            await db.collection('apps').doc('sports').collection('article_traces').doc(item.articleId).set(traceDoc, { merge: true });
          } catch {
            // Non-fatal trace write
          }
        }
        if (isNew) created++;
        translated++;
        if (tr.retryTriggered) retried++;
        continue;
      }

      if (tr && tr.hardGateFailed) {
        hardGateRejected++;
        if (logger?.warn) {
          logger.warn('Skipped formula story after hard-gate failure on retry', {
            articleId: item.articleId,
            formula: item.formula || '',
            reason: tr.hardGateReason || '',
          });
        }
        continue;
      }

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

  const plStandingsNow = plUclRes.sources?.footballData?.data?.standings?.PL || plUclRes.sources?.fotMob?.data?.PL || null;
  const nextTableSnap = plStandingsNow ? snapshotPlTableState(plStandingsNow) : editorialState.prevTableRanks;
  const editorialStateSummary = evalMode
    ? { written: false, bytes: 0, state: editorialState }
    : await saveEditorialState(
        db,
        {
          lastSkeletonIds: newSkeletonIds,
          lastAngles: newAngles,
          lastEnrichmentTypes: recentEnrichFactTypes,
          recentEnrichedPlayers,
          publishedDeltaHashes: newDeltaHashes,
          prevTableRanks: nextTableSnap,
          lastProjState: nextProjState,
        },
        { TimestampClass, now }
      );

  if (logger?.info && !skipRss) {
    logger.info(formatFeedDiagnosticsLog(feedDiagnostics));
  }

  // Fault-isolated Telegram Post-Match Stat Cards + Star Player Spotlight Cards (PL, PD, SA)
  const espnMatchesForCards = plUclRes.sources?.espn?.data?.matches || [];
  const cardMatchPayloads = buildMatchStatCardPayloads(enrichedResultsForCards, {
    rawFdResults: sbRawResults,
    espnMatches: espnMatchesForCards,
  });
  const cardPlayerPayloads = buildPlayerCardPayloads(enrichedResultsForCards, {
    rawFdResults: sbRawResults,
    espnMatches: espnMatchesForCards,
  });

  let statCardsSummary = { enabled: false, posted: 0, skipped: cardMatchPayloads.length, reason: 'not_run' };
  let playerCardsSummary = { enabled: false, posted: 0, skipped: cardPlayerPayloads.length, reason: 'not_run' };
  try {
    statCardsSummary = await publishMatchStatCardsToTelegram({
      db,
      matches: cardMatchPayloads,
      env,
      dryRun,
      evalMode,
      shadowMode,
      fetchImpl,
      logger,
    });
  } catch (cardErr) {
    if (logger?.warn) logger.warn('[Fiska Telegram] Match stat cards batch error:', cardErr?.message || String(cardErr));
    statCardsSummary = { enabled: true, posted: 0, skipped: cardMatchPayloads.length, error: cardErr?.message || String(cardErr) };
  }
  try {
    playerCardsSummary = await publishPlayerCardsToTelegram({
      db,
      players: cardPlayerPayloads,
      env,
      dryRun,
      evalMode,
      shadowMode,
      fetchImpl,
      logger,
    });
  } catch (cardErr) {
    if (logger?.warn) logger.warn('[Fiska Telegram] Player spotlight cards batch error:', cardErr?.message || String(cardErr));
    playerCardsSummary = { enabled: true, posted: 0, skipped: cardPlayerPayloads.length, error: cardErr?.message || String(cardErr) };
  }

  let fbStatCardsSummary = { enabled: false, posted: 0, skipped: cardMatchPayloads.length, reason: 'not_run' };
  let fbPlayerCardsSummary = { enabled: false, posted: 0, skipped: cardPlayerPayloads.length, reason: 'not_run' };
  try {
    fbStatCardsSummary = await publishMatchStatCardsToFacebook({
      db,
      matches: cardMatchPayloads,
      env,
      dryRun,
      evalMode,
      shadowMode,
      fetchImpl,
      logger,
    });
  } catch (fbErr) {
    if (logger?.warn) logger.warn('[Fiska Facebook] Match stat cards batch error:', fbErr?.message || String(fbErr));
    fbStatCardsSummary = { enabled: true, posted: 0, skipped: cardMatchPayloads.length, error: fbErr?.message || String(fbErr) };
  }
  try {
    fbPlayerCardsSummary = await publishPlayerCardsToFacebook({
      db,
      players: cardPlayerPayloads,
      env,
      dryRun,
      evalMode,
      shadowMode,
      fetchImpl,
      logger,
    });
  } catch (fbErr) {
    if (logger?.warn) logger.warn('[Fiska Facebook] Player spotlight cards batch error:', fbErr?.message || String(fbErr));
    fbPlayerCardsSummary = { enabled: true, posted: 0, skipped: cardPlayerPayloads.length, error: fbErr?.message || String(fbErr) };
  }

  return {
    ok: true,
    evalMode: Boolean(evalMode),
    wholeArticleMode: Boolean(wholeArticleMode),
    articlesCollection: targetCollection,
    activeLeagues: activeCfg.codes,
    editorialStateBytes: editorialStateSummary.bytes,
    feedsLoaded: activeFeeds.length,
    feedConfigSource: feedMetaInfo.source,
    feedDiagnostics,
    scoreboard: scoreboardSummary,
    tables: tablesSummary,
    statCards: statCardsSummary,
    playerCards: playerCardsSummary,
    fbStatCards: fbStatCardsSummary,
    fbPlayerCards: fbPlayerCardsSummary,
    plUclSources: plUclSourceStatus,
    plUclFormulaCount,
    fetched: allFetched.length,
    matchFetched,
    newsFetched,
    uniqueCandidates: candidates.length,
    processed: toProcess.length,
    created,
    translated,
    deterministicPublished,
    enrichedRssCount,
    retried,
    hardGateRejected,
    g7Passed,
    g7RepairedOnRetry,
    g7Quarantined,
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
  const type = data.type || (data.sourceType === 'football-data' || data.sourceType === 'leon-data' ? 'MATCH' : 'NEWS');
  const sourceType = data.sourceType || (type === 'MATCH' ? 'leon-data' : 'rss');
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
    sourceType,
    tag: data.tag || 'NEWS',
    src: data.src || data.sourceName || '',
    publishedAt: toIso(data.publishedAt),
    tiBody,
    tiSummary: tiBody,
    enBody,
    enSummary: enBody,
    url: sourceType === 'leon-data' || type === 'MATCH' ? '' : normalizeAttributionUrl(data.url || data.sourceUrl || '', false),
    ...(data.matchStats ? { matchStats: data.matchStats } : {}),
    ...(data.storyTag ? { storyTag: data.storyTag } : {}),
    ...(data.storyBadgeTi ? { storyBadgeTi: data.storyBadgeTi } : {}),
    ...(Array.isArray(data.relatedSources) && data.relatedSources.length > 0 ? { relatedSources: data.relatedSources } : {}),
    translationStatus: data.translationStatus || 'pending',
    modelTag: data.modelTag || '',
    criticRepairs: Array.isArray(data.criticRepairs) ? data.criticRepairs : [],
    retryCount: Number(data.retryCount) || 0,
  };
}

module.exports = {
  MAX_NEW_ARTICLES_PER_RUN,
  MAX_ALLOWED_ARTICLES_PER_RUN,
  MAX_NEWS_PER_SOURCE_PER_RUN,
  MAX_FORMULA_STORIES_PER_RUN,
  MAX_RSS_AGE_HOURS,
  MAX_SNIPPET_CHARS,
  MAX_BRIEF_CHARS,
  MIN_RSS_BODY_CHARS,
  MIN_RSS_BODY_WORDS,
  MIN_FD_GAP_MS,
  CPT_PRIOR_LEAK_TOKENS,
  FOOTBALL_DATA_SITE_URL,
  FPL_BOOTSTRAP_URL,
  FPL_BUCKET_LIMIT,
  FPL_MAX_RAW_BYTES,
  DEFAULT_OPML_PATH,
  FOOTBALL_DATA_COMPETITIONS,
  STANDINGS_LEAGUES,
  TABLE_LEAGUES,
  DEFAULT_FOOTBALL_FEEDS,
  DEFAULT_CYCLING_FEEDS,
  DEFAULT_ATHLETICS_FEEDS,
  isCyclingGearOrPromoNoise,
  isAthleticsGearOrPromoNoise,
  isWomensFootballNoise,
  isCelebrityFluff,
  HORN_PRIORITY_PATTERNS,
  isPoliticalNoise,
  isHornPriorityMatch,
  cleanGoogleNewsTitle,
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
  loadConfiguredFeedsWithMeta,
  createFeedDiagnostics,
  formatFeedDiagnosticsLog,
  cleanTruncatedExcerpt,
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
  buildCompactTablesSnapshot,
  syncLeagueTablesSnapshot,
  deriveFplLeaderboards,
  buildFplSnapshotFromBootstrap,
  fetchFplSnapshot,
  syncFplSnapshot,
  fetchLeagueStandings,
  detectFormStreak,
  buildFormulaStories,
  validateLlmSafeEnglish,
  buildFormulaChangeHashId,
  fetchAllPlUclSources,
  buildPlUclFormulaStories,
  buildFootballDataBrief,
  fetchFootballDataItems,
  checkScoreGuard,
  checkCptPriorLeak,
  checkRepetitionLoop,
  checkDialectPurity,
  verifyTigrignaHardRules,
  normalizeTigrignaMatchScores,
  expandPlayerAgeParentheticals,
  isMesatiEligibleMatch,
  enforceMesatiGate,
  normalizeMediaInterviewPhrasing,
  repairInvertedObjectMatchup,
  checkObjectDirectionInversion,
  reorderQuestionFirstAnswerLast,
  checkGenericOverviewBoilerplate,
  checkRankRevenueHallucination,
  checkHallucinatedGarbleTokens,
  checkMixedGeezLatinToken,
  checkUnmentionedEntityHallucination,
  checkMissingRequiredEntities,
  checkRunawayGeezAndLatinLeak,
  checkRoyalCrosswireLeak,
  checkConflictingAgesInBrief,
  normalizeTigrignaCanonical,
  stripForeignScriptGarble,
  isFiniteVerbLeadTi,
  repairHeadlineBodyOverlap,
  autoRepairTigrignaOutput,
  extractEntitySignature,
  hasMatchingEntityPair,
  getOutletPriority,
  isStoryDuplicateWithinWindow,
  dedupeNewsItemsWithinWindow,
  fetchRecentArticlesForDedup,
  AMHARIC_ONLY_MARKERS,
  TIGRAYAN_ENT_PREFIX_RE,
  ENTITIES_TI,
  DEDUP_WINDOW_HOURS,
  DEDUP_JACCARD_THRESHOLD,
  STORY_BADGE_MAP,
  ESPN_NEWS_ENDPOINTS,
  classifyStoryBadge,
  fetchEspnSoccerNews,
  DEFAULT_FAVORITE_CLUBS,
  resolveFavoriteClubs,
  buildFavoriteClubMatchAlerts,
  shieldEntitiesForTranslation,
  restoreShieldedEntities,
  checkMatchHallucinationGuard,
  sanitizeTigrignaOutput,
  ensureGeezSentenceEnd,
  getRssLeagueBucket,
  selectWireCandidates,
  isFootballStory,
  isPremierLeagueStory,
  isActiveLeagueStory,
  DEFAULT_ACTIVE_LEAGUES,
  EDITORIAL_STATE_DOC_ID,
  EDITORIAL_STATE_MAX_BYTES,
  resolveActiveLeagues,
  loadEditorialState,
  saveEditorialState,
  computeStructuredPlBudget,
  interleaveStructuredNoAdjacentSameTag,
  applyEditorialCooldownAndBudget,
  enrichRssArticleWithPlayerContext,
  buildPlEditorialStories,
  SOCIAL_RSS_FEEDS,
  scrubSocialRssText,
  deriveSocialRssTitle,
  dedupeSocialRssItems,
  parseRssXml,
  fetchRssFeedItems,
  translateWireItem,
  buildMatchStatCardPayloads,
  buildPlayerCardPayloads,
  runSportsFeedSync,
  serializeArticleDoc,
};