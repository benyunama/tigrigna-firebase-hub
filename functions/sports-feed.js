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
  MAX_PL_UCL_FORMULA_STORIES,
  DEFAULT_ACTIVE_LEAGUES,
  resolveActiveLeagues,
  validateLlmSafeEnglish,
  buildFormulaChangeHashId,
  attachEspnDetailsToScoreboard,
  fetchAllPlUclSources,
  buildPlUclFormulaStories,
} = require('./pl-ucl-data-sources');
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

const MAX_NEW_ARTICLES_PER_RUN = 25;
const MAX_ALLOWED_ARTICLES_PER_RUN = 40;
const MAX_NEWS_PER_SOURCE_PER_RUN = 3;
const MAX_FORMULA_STORIES_PER_RUN = 7;
const MAX_RSS_AGE_HOURS = 72;
const DEDUP_WINDOW_HOURS = 12;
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


const DEFAULT_GEMINI_MODEL = 'gemini-4-neon';
const DEFAULT_GEMINI_FALLBACK_MODEL = 'gemini-3.8-flash,gemini-2.5-flash';

const FISKA_GEMINI_SYSTEM_PROMPT = [
  "You are a senior Eritrean Tigrigna football news anchor writing for FiSKA. Translate the provided English football brief into 2-3 smooth, authoritative, broadcast-grade Eritrean Tigrigna sentences as a single cohesive paragraph.",
  "",
  "STRICT ERITREAN HOUSE STYLE RULES:",
  "1. Dialect purity: Authentic Eritrean Tigrigna ONLY. ZERO Amharic words (NEVER 'ትኽክለኛነት' -> use 'ውጽኢታውነት'), ZERO Tigrayan 'እንት-' prefixes, ZERO English glosses in parentheses, ZERO '[...]' or '...', ZERO bullet points or 'Headline:' labels.",
  "2. Punctuation & speaker leads: Use proper full stops (።) after finite verbs (ተገሊጹ።, ተጸንቢራ።, ፈሪማ።, ወጺኣ።, ኣሎ።, ኣላ።, ኔሩ።, ኔራ።). Reserve (፡) strictly for short speaker/label leads, and close speaker-attributed claims with 'ይብል።' (or 'ትብል።').",
  "3. Grammar & gender agreement: Clubs are feminine singular (e.g., ኣርሰናል ተዓዊታ, ካብ ሜዳኣ ወጻኢ, ኣበርኪታትላ, ምዃና, ብዘይተጸበየቶ). Player groups & plural club nicknames (ታይገርስ, ብሉዝ, ጋነርስ) are masculine plural (ሒዞም, ኣባጨዉሉ). Keep direct quotes in the speaker's own person.",
  "4. Exact facts & scores: Preserve 100% of numbers, minutes, fees, and years faithfully—NEVER invent stadiums, managers, scorers, or unstated facts. Format match scorelines as '2ብ1' / '1ብ1' / '4ብ0' (keep years/seasons like 2026-27 with a hyphen).",
  "5. FiSKA locked vocabulary: ፍጹም ቅላዕ / ናጻ ቅላዕ (NEVER ቅጻዕ), ይግባይ (appeal, NOT ጥርዓን), ናይ ዘይተሳዓርነት (always with ናይ), ሰለስተ-ዋንጫታት (Treble), ኩነት (reality), ነጥቢ (key detail/point), ነዚ ስዒቡ (following this), ፈተነታት (shots), ዳግመ-ግምት (reset), ኣርማ ጋንታ (mascot), ላዝዮ (Lazio), ማውሪዝዮ (Maurizio), ዋንጫ ሊግ (EFL/Carabao Cup), ዋንጫ ኤፍኤ ካፕ (FA Cup), ተቐየርቲ ተጻወትቲ (fringe players), ተኣምራታዊ በዓል ተውህቦ (wonderkid), ኣብ ሓጋይ (in summer), ምስ <media> ኣብ ዝገበሮ ቃለመሕትት (interview), ደረጃ ተቀሚጣ ኣላ። (sitting in Xth place), 56% ኩዕሶ ተቆጻጺራ (possession without ዋንነት). Place player age before the name (ወዲ 24 ዓመት ...). Expand abbreviations: PL -> ፕሪምየር ሊግ, PL rivals -> ናይ ፕሪምየር ሊግ መቀናቅንታ, Man Utd -> ማንቸስተር ዩናይትድ, Man City -> ማንቸስተር ሲቲ, Spurs -> ቶተንሃም, WSL -> ሱፐር ሊግ ደቂ ኣንስትዮ, PSG -> ፓሪስ ሳን-ዠርመን.",
  "",
  "NATIVE-APPROVED FISKA EXAMPLES (MATCH THIS EXACT VOICE AND RHYTHM):",
  "EN: Napoli were held to a 1-1 draw at the Stadio Diego Armando Maradona.",
  "TI: ናፖሊ ኣብ ስታድዮም ዲየጎ ኣርማንዶ ማራዶና 1ብ1 ማዕረ ተፈላልያ።",
  "EN: Atalanta plays at home against Genoa in Serie A on Sunday.",
  "TI: ኣታላንታ ሰንበት ኣብ ጸወታ ሰሪ ኣ ኣብ ሜዳኣ ምስ ጀኖዋ ክትጻወት እያ።",
  "EN: Gerrard: Liverpool do not have enough attacking firepower to challenge for the title.",
  "TI: ጀራርድ፡ ሊቨርፑል ንዋንጫ ንምቅላስ እኹል ሓይሊ መጥቃዕቲ የብላን ይብል።",
  "EN: Arsenal join the race to sign a 20 million euro rated Brazilian young defender as PL rivals monitor the situation.",
  "TI: ኣርሰናል ኣብ ቅድድም ምፍራም ብ20 ሚልዮን ዩሮ ዝተገመተ ብራዚላዊ መንእሰይ ተኸላኻሊ ተጸንቢራ። ናይ ፕሪምየር ሊግ መቀናቅንታ እውን ነቲ ኩነት ብቐረባ ይከታተላኦ ኣለዋ።",
  "EN: Manchester City face scrutiny as their appeal begins over alleged Premier League financial rule breaches.",
  "TI: ማንቸስተር ሲቲ ብጥሕሰት ፋይናንስያዊ ሕግታት ፕሪምየር ሊግ ዘቕረበቶ ይግባይ ኣብ ዝጅምረሉ ዘሎ እዋን ኣብ ትሕቲ ጽዑቕ ትኩረት ትርከብ ኣላ።",
  "EN: Algerian striker Amine Gouiri scored twice to help Olympique Lyon defeat Olympique Marseille at home.",
  "TI: ኣልጀርያዊ ኣጥቃዓይ ኣሚን ጉዊሪ ብዘመዝገበን ክልተ ሸቶታት ተሓጊዛ ኦሎምፒክ ሊዮን ኣብ ሜዳኣ ንኦሎምፒክ ማርሰይ ስዒራታ።",
  "",
  "Output ONLY the clean Eritrean Tigrigna paragraph."
].join('\n');

function buildMatchedGlossaryHint(englishText) {
  const low = String(englishText || '').toLowerCase();
  if (!low) return '';
  const hits = [];
  const seen = new Set();
  const scanMap = (obj) => {
    if (!obj || typeof obj !== 'object') return;
    for (const [k, v] of Object.entries(obj)) {
      if (typeof v !== 'string' || !v || k.length < 3) continue;
      if (low.includes(k.toLowerCase()) && !seen.has(v)) {
        seen.add(v);
        hits.push(`${k} -> ${v}`);
        if (hits.length >= 16) return;
      }
    }
  };
  scanMap(CANONICAL_CLUBS_TI);
  if (ENTITIES_TI && typeof ENTITIES_TI === 'object') {
    scanMap(ENTITIES_TI.players);
    scanMap(ENTITIES_TI.managers);
    scanMap(ENTITIES_TI.competitions);
  }
  return hits.length > 0 ? `\nCanonical Tigrigna names to use: ${hits.join('; ')}.` : '';
}

function createGeminiUpstreamCaller({
  geminiApiKey,
  geminiModel = DEFAULT_GEMINI_MODEL,
  geminiFallbackModel = DEFAULT_GEMINI_FALLBACK_MODEL,
  fallbackCompletionsUrl = '',
  fallbackApiKey = '',
  fallbackModelTag = 'full100_sft_v5',
  timeoutMs = 35000,
  fetchImpl = fetch,
  logger = console,
}) {
  const callSingleGeminiModel = async (modelName, userMsg, glossaryHint, maxTokens, reqTimeoutMs) => {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelName)}:generateContent?key=${encodeURIComponent(geminiApiKey)}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Math.min(reqTimeoutMs || timeoutMs, 35000));
    try {
      const res = await fetchImpl(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: `${FISKA_GEMINI_SYSTEM_PROMPT}${glossaryHint}` }] },
          contents: [{ role: 'user', parts: [{ text: userMsg }] }],
          generationConfig: {
            temperature: 0.2,
            maxOutputTokens: Math.max(768, Number(maxTokens) || 768),
          },
        }),
        signal: controller.signal,
      });

      if (!res.ok) {
        const errBody = await res.text().catch(() => '');
        const err = new Error(`Gemini(${modelName}) HTTP ${res.status}: ${errBody.slice(0, 180)}`);
        err.httpStatus = res.status;
        throw err;
      }

      const data = await res.json();
      const parts = data?.candidates?.[0]?.content?.parts;
      const reply = Array.isArray(parts)
        ? parts.filter((p) => !p?.thought).map((p) => String(p?.text || '')).join('').trim()
        : '';
      if (!reply) throw new Error(`Gemini(${modelName}) returned empty translation`);
      return { reply, model: modelName };
    } finally {
      clearTimeout(timer);
    }
  };

  return async ({ payload, timeoutMs: reqTimeoutMs }) => {
    const messages = Array.isArray(payload?.messages) ? payload.messages : [];
    const userMsg = messages.find((m) => m.role === 'user')?.content || '';
    const glossaryHint = buildMatchedGlossaryHint(userMsg);
    const fallbackList = String(geminiFallbackModel || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const modelsToTry = [...new Set([geminiModel, ...fallbackList].filter(Boolean))];

    let lastErr = null;
    for (const mName of modelsToTry) {
      try {
        return await callSingleGeminiModel(mName, userMsg, glossaryHint, payload?.max_tokens, reqTimeoutMs);
      } catch (err) {
        lastErr = err;
        if (logger?.warn) {
          logger.warn(`[FiSKA Gemini] ${mName} failed, trying next fallback`, { error: err?.message || String(err) });
        }
      }
    }

    if (fallbackCompletionsUrl) {
      if (logger?.warn) {
        logger.warn('[FiSKA Gemini] Falling back to Modal LLM', { error: lastErr?.message || String(lastErr) });
      }
      return postUpstreamCompletion({
        completionsUrl: fallbackCompletionsUrl,
        apiKey: fallbackApiKey,
        payload: { ...payload, model: fallbackModelTag },
        timeoutMs: reqTimeoutMs || timeoutMs,
      });
    }
    throw lastErr || new Error('Gemini translation failed');
  };
}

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
  // Honor explicit compact 2-5 char uppercase OPML tags (e.g. BBC, 101G, F365, ASEN, BULI, GFFN)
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

const TRUNCATION_MARKER_RE = /\[(?:\u2026|\.{2,3}|\.\s*\.\s*\.)\s*\]|\u2026|\.{3,}|\.\s+\.\s+\./;

/**
 * Inspects decoded text for RSS truncation markers (`[…]`, `[...]`, `…`, `...`, `. . .`).
 * - If a truncation marker appears mid-sentence with trailing text, flags `truncatedMidSentence: true`.
 * - If a truncation marker appears at the end, trims back to the last complete sentence (`.`, `!`, `?`)
 *   preceding the marker (or flags `truncatedMidSentence: true` if no complete sentence precedes it).
 */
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

  // Trim back to the last complete sentence preceding the trailing truncation marker
  const lastBound = Math.max(
    before.lastIndexOf('. '),
    before.lastIndexOf('! '),
    before.lastIndexOf('? ')
  );
  if (lastBound >= 0) {
    return { text: before.slice(0, lastBound + 1).trim(), hadTruncation: true, truncatedMidSentence: false };
  }

  // No complete sentence preceded the truncation marker (e.g. "Arsenal are interested in […]")
  return { text: '', hadTruncation: true, truncatedMidSentence: true };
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

  const collapsed = scrubRssSnippetBylines(
    decodeXmlEntities(punctuated)
      .replace(/\s+/g, ' ')
      .replace(/\s+([.,!?;:])/g, '$1')
      .replace(/([.!?])\s*\.(?!\s*\.)/g, '$1')
      .replace(/^\s*[.,;:]+\s*/, '')
      .trim()
  );

  // Handle RSS truncation markers ([…], [...], …, ..., . . .) BEFORE sentence capping
  const trunc = cleanTruncatedExcerpt(collapsed);
  if (trunc.truncatedMidSentence) {
    return collapsed; // Preserve marker so isEditorialClickbaitOrFluff rejects with `truncated_excerpt`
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
  // Strip `<Reporter Name> at <Stadium/Venue>:` or `<Reporter Name> in <City>:` dateline bylines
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

// Upfront clickbait / opinion / non-news / betting / promo / tabloid / non-European / mid-sentence cutoff filters (run BEFORE LLM calls)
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

/**
 * Deterministic upfront editorial filter for RSS items (runs BEFORE LLM calls).
 * Checks BOTH title and description for:
 *   - clickbait questions, quote teasers, non-news formats, video/podcast episodes, columnist bylines
 *   - live-blog welcome boilerplate
 *   - betting/gambling/tip/American odds spam
 *   - TV/watch-guide & magazine/podcast/subscribe promos
 *   - truncated WordPress excerpts (`[…]`, `[...]`) & mid-sentence fragment cutoffs (`The 21-year-old.`, `in the.`)
 *   - UK tabloid teaser idioms ("drops a bombshell", "breaks silence", etc.)
 *   - non-European domestic leagues (unless tied to a European club/competition)
 *   - thin stubs (< 100 chars OR < 15 words)
 */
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

  // Strictly pace >= 6.5s between consecutive football-data.org calls (10 req/min free tier)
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

/**
 * Builds one ultra-compact Firestore doc (`apps/sports/scoreboard/tables`, $0 GPU)
 * storing TOTAL standings for covered European leagues (`PL`, `CL`, `PD`, `SA`, `BL1`, `FL1`).
 */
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

/**
 * Syncs `apps/sports/scoreboard/tables` ($0 GPU), reusing any `prefetchedStandings`
 * (e.g. PL/CL already fetched by the PL+UCL engine) to stay comfortably within 10 req/min.
 */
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

/**
 * Derives classic 7 leaderboard views from the unified all-players array (`players[]`)
 * for backward compatibility with callers/tests without duplicating data in Firestore.
 */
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

/**
 * Compresses the ~1.8 MB FPL `bootstrap-static/` payload into one compact,
 * unified all-players snapshot (`players[]`, ~110-140 KB raw / ~25-32 KB gzip)
 * for `apps/sports/scoreboard/fpl_pl` — zero duplicated Top-50 arrays in Firestore.
 * Backward-compatible helper getters (`topScorers`, `topAssists`, etc.) are attached
 * non-enumerably so existing callers/tests work seamlessly without bloating Firestore.
 */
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

    // Sparse-zero encoding keeps ~683 players comfortably < 160 KB raw / < 35 KB gzip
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

  // Default order: highest total points -> goals -> minutes -> ownership
  players.sort((a, b) => (b.pts || 0) - (a.pts || 0) || (b.g || 0) - (a.g || 0) || (b.m || 0) - (a.m || 0) || (b.ow || 0) - (a.ow || 0));

  const snapshot = {
    schemaVersion: 2,
    updatedAt: now.toISOString(),
    nextGw,
    players,
  };

  // Attach non-enumerable derived leaderboards for backward-compatible callers/tests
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

/**
 * Fault-isolated single-GET FPL bootstrap fetcher ($0 GPU).
 * Never throws: returns `{ ok: false, snapshot: null, error }` on 403/429/timeout.
 */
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

/**
 * Fault-isolated FPL snapshot sync to `apps/sports/scoreboard/fpl_pl` ($0 GPU).
 * Preserves any existing Firestore doc if FPL is unreachable.
 */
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

/**
 * Fetches `TOTAL` standings tables for top European leagues (`PL`, `PD`, `SA`, `BL1`, `FL1`)
 * via `/v4/competitions/{code}/standings` honoring 10 req/min rate-limit headers.
 */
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

/**
 * Generates deterministic, fact-strict 2-3 sentence editorial football briefs directly from
 * verified `football-data.org` standings, results, and fixtures (zero invented facts, `url: ''`):
 *   1. `TITLE_RACE`: 1st vs 2nd points, gap, matches played, goal difference.
 *   2. `BIG_FIXTURE`: Upcoming Top-6 vs Top-6 clash with positions, points, kickoff day/date.
 *   3. `MATCH_HIGHLIGHT`: Recent >=3-goal win, >=5-goal thriller, or HT->FT comeback.
 *   4. `FORM_STREAK`: Clubs on 4+ straight wins or 4+ straight losses from standings `form`.
 *   5. `TABLE_BATTLE`: Tight <=2-pt gap around 4th/5th or the relegation line.
 */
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

  // Helper to construct a formula story item (`url: ''` -> no outbound link)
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

  // Build quick team lookup per league
  const teamRowByLeague = {};
  for (const [code, lg] of Object.entries(standingsByLeague)) {
    const map = new Map();
    for (const row of lg.table || []) {
      if (row.teamId) map.set(`id:${row.teamId}`, row);
      map.set(`name:${row.team.toLowerCase()}`, row);
    }
    teamRowByLeague[code] = map;
  }

  // 1. TITLE_RACE & 4. FORM_STREAK & 5. TABLE_BATTLE from standings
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

    // 4. FORM_STREAK (4+ straight wins or 4+ straight losses)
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

    // 5. TABLE_BATTLE (Top-4 race: 4th vs 5th <= 2 pts; Relegation zone <= 2 pts)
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

    const relIdx = table.length >= 20 ? 17 : table.length - 3; // 18th in 20-team, 16th in 18-team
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

  // 2. BIG_FIXTURE (Upcoming Top-6 vs Top-6 clashes)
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
    const matchday = m?.matchday ? Number(m.matchday) : null;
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

  // 3. MATCH_HIGHLIGHT (Biggest wins >=3 margin, >=5-goal thrillers, or HT->FT comebacks)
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

  // Sort each formula bucket by priority descending and pick diverse top stories round-robin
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

    const cleanSnippet = cleanTruncatedExcerpt(enSnippet).text || enSnippet;

    const articleId = buildArticleId(url);
    if (seenIds.has(articleId)) continue;
    seenIds.add(articleId);

    const summarized = summarizeEnglishForTranslation(enTitle, cleanSnippet, { maxSentences: 3 });
    const leadCheck = needsInlineLead(enTitle, summarized.enBody);
    const inlineLead = leadCheck.prepend ? leadCheck.cleanTitle : '';
    const fullEnBody = inlineLead ? `${inlineLead}: ${summarized.enBody}` : summarized.enBody;
    const badgeInfo = classifyStoryBadge(summarized.headline || enTitle, fullEnBody, { type: 'NEWS' });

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
      ...(badgeInfo.storyTag ? { storyTag: badgeInfo.storyTag, storyBadgeTi: badgeInfo.storyBadgeTi } : {}),
    });
  }

  return items;
}

async function fetchRssFeedItems(
  feedMeta,
  { fetchImpl = fetch, timeoutMs = RSS_FETCH_TIMEOUT_MS, now = new Date(), activeLeagues = 'ALL', fplPlayers = [] } = {}
) {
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
    const parsed = parseRssXml(xml, feedMeta, { now });
    const activeCfg = resolveActiveLeagues(activeLeagues);
    if (activeCfg.codes.length < 6) {
      return parsed.filter((it) =>
        isActiveLeagueStory(it.enTitle, it.enBody || it.enSummary, { activeLeagues: activeCfg.codes, fplPlayers })
      );
    }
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

  const text = `${String(enTitle || '')} ${String(enBody || '')}`.trim();
  if (!text) return { storyTag: '', storyBadgeTi: '' };

  if (/\b(?:official|officially|confirmed|announces?|announced|appointed|appoints|unveiled|club\s+statement)\b/i.test(text)) {
    return { storyTag: 'OFFICIAL', storyBadgeTi: STORY_BADGE_MAP.OFFICIAL };
  }
  if (/\b(?:breaking|sacked|fired|dismissed|resigns?|steps?\s+down|points?\s+deduction|charged\s+by|stripped\s+of|banned\s+for|suspended\s+for)\b/i.test(text)) {
    return { storyTag: 'BREAKING', storyBadgeTi: STORY_BADGE_MAP.BREAKING };
  }
  if (/\b(?:injur(?:y|ed|ies)|ruled\s+out|hamstring|acl|knee\s+injury|ankle\s+injury|calf\s+injury|groin|thigh|surgery|sidelined|fitness\s+doubt|fracture|ligament)\b/i.test(text)) {
    return { storyTag: 'INJURY', storyBadgeTi: STORY_BADGE_MAP.INJURY };
  }
  if (/\b(?:contract|extension|extends?|extended|new\s+deal|signs?\s+(?:a\s+)?new|signs?\s+for|agrees?\s+(?:a\s+)?deal|permanent\s+deal|release\s+clause|buyout\s+clause)\b/i.test(text)) {
    return { storyTag: 'CONTRACT', storyBadgeTi: STORY_BADGE_MAP.CONTRACT };
  }
  if (/\b(?:rumou?rs?|linked\s+with|eyeing|eyes\s+move|target(?:s|ing)?|interest(?:ed)?\s+in|monitor(?:s|ing)?|weigh(?:s|ing)?\s+up|plot(?:s|ting)?|set\s+to\s+bid|transfer\s+race|rival(?:s)?\s+for|want(?:s)?\s+to\s+sign|talks\s+over)\b/i.test(text)) {
    return { storyTag: 'RUMOR', storyBadgeTi: STORY_BADGE_MAP.RUMOR };
  }
  return { storyTag: '', storyBadgeTi: '' };
}

/**
 * Fault-isolated ESPN Public Soccer JSON News adapter (`eng.1`, `esp.1`, `ita.1`, `uefa.champions`)
 * feeding clean headlines/descriptions into the same candidate pool (`[ESPN]`).
 */
async function fetchEspnSoccerNews({
  activeLeagues = DEFAULT_ACTIVE_LEAGUES,
  fetchImpl = fetch,
  timeoutMs = RSS_FETCH_TIMEOUT_MS,
  now = new Date(),
  maxAgeHours = MAX_RSS_AGE_HOURS,
  fplPlayers = [],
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
            'User-Agent': 'LEON-Football/2.1 (+https://leonfootball.web.app)',
            Accept: 'application/json',
          },
          signal: controller.signal,
        });
        if (!res.ok) return;
        const json = await res.json();
        const articles = Array.isArray(json?.articles) ? json.articles : [];
        for (const a of articles) {
          const rawTitle = String(a?.headline || '').trim();
          const rawDesc = String(a?.description || '').trim();
          const rawUrl = String(a?.links?.web?.href || a?.links?.mobile?.href || '').trim();
          const pub = parsePubDate(a?.published || a?.lastModified);
          const cleanUrl = canonicalizeUrl(rawUrl);
          if (!rawTitle || !cleanUrl || !pub) continue;
          if (nowMs - pub.getTime() > maxAgeMs) continue;

          const enTitle = scrubRssSnippetBylines(stripHtmlToSnippet(rawTitle, 220)).replace(/\.$/, '').trim();
          const enSnippet = scrubRssSnippetBylines(stripHtmlToSnippet(rawDesc, MAX_SNIPPET_CHARS));
          const editorialCheck = isEditorialClickbaitOrFluff(enTitle, enSnippet);
          if (editorialCheck.reject) continue;

          const cleanSnippet = cleanTruncatedExcerpt(enSnippet).text || enSnippet;
          const articleId = buildArticleId(cleanUrl);
          if (seenIds.has(articleId)) continue;
          seenIds.add(articleId);

          const summarized = summarizeEnglishForTranslation(enTitle, cleanSnippet, { maxSentences: 3 });
          const leadCheck = needsInlineLead(enTitle, summarized.enBody);
          const inlineLead = leadCheck.prepend ? leadCheck.cleanTitle : '';
          const fullEnBody = inlineLead ? `${inlineLead}: ${summarized.enBody}` : summarized.enBody;

          if (activeCfg.codes.length < 6 && !isActiveLeagueStory(enTitle, fullEnBody, { activeLeagues: activeCfg.codes, fplPlayers })) {
            continue;
          }

          const badgeInfo = classifyStoryBadge(summarized.headline || enTitle, fullEnBody, { type: 'NEWS' });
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

/**
 * League-balanced fair round-robin candidate selector with per-source cap (`maxPerSource = 3` default):
 *   - Groups NEWS sources into European league buckets (`PL`, `LIGA`, `SERA`, `BL1`, `L1`, `EU`)
 *     so high-volume UK/PL outlets cannot crowd out La Liga, Serie A, Bundesliga, or Ligue 1 feeds.
 *   - Within each league bucket, rotates 1 item per source per turn up to `maxPerSource` per outlet.
 *   - Interleaves structured `MATCH` items with balanced `NEWS` items while deduplicating
 *     near-identical stories (`titleJaccardOverlap >= 0.50`) across all sources.
 */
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

/**
 * Checks if two news stories are duplicates within `windowHours` (default 6h) using BOTH:
 *   1. Token Jaccard overlap (`>= jaccardThreshold`, default 0.70) on title/summary, AND
 *   2. Shared canonical entity-pair signature (`(Club + Player/Manager)` or `(Team A + Team B)`)
 *      from `config/entities_ti.json`.
 */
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
  const windowMs = Math.max(1, Number(windowHours) || DEDUP_WINDOW_HOURS) * 3600 * 1000;
  if (tCand > 0 && tExist > 0 && Math.abs(tCand - tExist) > windowMs) {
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

/**
 * Deduplicates incoming NEWS items against recent Firestore docs (last 6h) AND within the
 * current batch, preferring major outlets (`BBC`, `ESPN`, `Football Italia`, `Bulinews`, `GFFN`).
 */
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
    const dupRecent = recentPool.find(
      (ex) => isStoryDuplicateWithinWindow(cand, ex, { windowHours, jaccardThreshold }).dup
    );
    if (dupRecent) {
      dropped.push({ item: cand, reason: 'recent_6h_dup', matchedId: dupRecent.articleId || dupRecent.id || '' });
      continue;
    }
    const dupBatch = kept.find((ex) => isStoryDuplicateWithinWindow(cand, ex, { windowHours, jaccardThreshold }).dup);
    if (dupBatch) {
      const relUrl = normalizeAttributionUrl(cand.url, false);
      const relTag = String(cand.tag || '').trim().toUpperCase();
      if (relTag && relUrl && relTag !== String(dupBatch.tag || '').trim().toUpperCase()) {
        if (!Array.isArray(dupBatch.relatedSources)) dupBatch.relatedSources = [];
        const existsAlready = dupBatch.relatedSources.some((r) => r.tag === relTag || r.url === relUrl);
        if (!existsAlready && dupBatch.relatedSources.length < 4) {
          dupBatch.relatedSources.push({ tag: relTag, url: relUrl });
        }
      }
      dropped.push({ item: cand, reason: 'batch_12h_cluster', matchedId: dupBatch.articleId || '' });
      continue;
    }
    kept.push(cand);
  }

  return { kept, dropped };
}

/**
 * Fetches recent published articles from Firestore within the last `windowHours` (default 6h)
 * for pre-LLM entity-signature deduplication. Gracefully returns `[]` on mock/in-memory DBs.
 */
async function fetchRecentArticlesForDedup(db, { now = new Date(), windowHours = DEDUP_WINDOW_HOURS, TimestampClass = null } = {}) {
  if (!db) return [];
  try {
    const colRef = db.collection('apps').doc('sports').collection('articles');
    const cutoffDate = new Date(now.getTime() - windowHours * 3600 * 1000);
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

/**
 * League-balanced fair round-robin candidate selector with per-source cap (`maxPerSource = 3` default):
 *   - Runs 6-hour entity-signature & headline dedup first (preferring major outlets: BBC, ESPN,
 *     Football Italia, Bulinews, GFFN) before grouping NEWS sources into European league buckets.
 *   - Within each league bucket, rotates 1 item per source per turn up to `maxPerSource` per outlet.
 *   - Interleaves structured `MATCH` items with balanced `NEWS` items while deduplicating
 *     near-identical stories across all sources.
 */
function selectWireCandidates(
  items,
  {
    jaccardThreshold = 0.5,
    maxPerSource = MAX_NEWS_PER_SOURCE_PER_RUN,
    existingRecentItems = [],
    dedupWindowHours = DEDUP_WINDOW_HOURS,
    dedupJaccardThreshold = DEDUP_JACCARD_THRESHOLD,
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

  // 6-hour entity-signature + >= 0.70 Jaccard dedup preferring major outlets (BBC, ESPN, ITA, BULI, GFFN)
  const { kept: dedupedNews } = dedupeNewsItemsWithinWindow(rawNews, existingRecentItems, {
    windowHours: dedupWindowHours,
    jaccardThreshold: dedupJaccardThreshold,
  });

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

  // Build league-balanced round-robin NEWS stream capped at `maxPerSource` per outlet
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

  // Interleave structured MATCH/leon-data formulas and fair round-robin NEWS items evenly (1:1 ratio)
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
  'MTN',
]);

/**
 * Surgical per-sentence CPT-prior guard: if the English source does not mention Eritrea,
 * Asmara, or Biniam, flags unmentioned Stage-1 CPT prior tokens in a translated Tigrigna sentence.
 */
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

// Canonical Tigrigna major club tokens mapped to their allowed English source regex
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

// Unmentioned famous manager/player CPT priors that must NEVER be invented when absent from English source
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

// Canonical entities for placeholder shielding before LLM translation (longest first)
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

/**
 * Shields known club & competition names with temporary placeholders (`__CLUB_1__`, `__COMP_1__`)
 * before LLM translation so 4B models never fire stale CPT manager/stadium priors.
 */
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

/**
 * Restores shielded `__CLUB_N__` / `__COMP_N__` placeholders back to canonical Tigrigna names.
 * Tolerates minor spacing shifts introduced by LLM tokenizers (`__ CLUB_1 __` or `CLUB_1`).
 */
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

/**
 * General consecutive repeated-clause detector for Tigrigna LLM output:
 * Flags >= 2 consecutive repeats of any >= 4-word sequence OR any >= 16-char non-space sequence.
 */
function checkRepetitionLoop(text) {
  const s = String(text || '').replace(/\s+/g, ' ').trim();
  if (!s) return { looped: false, sample: '' };

  // 1. Word-level consecutive repeat (>= 4 words repeated immediately)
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

  // 2. Character-level consecutive repeat (>= 16 chars repeated consecutively, ignoring whitespace)
  const compact = s.replace(/[\s።፣፤.,!?;:]+/g, '');
  const charLoop = compact.match(/(.{16,})\1/);
  if (charLoop) {
    return { looped: true, sample: charLoop[1].slice(0, 32) };
  }

  return { looped: false, sample: '' };
}

/**
 * General hallucination guard for `MATCH` / `leon-data` / shielded items:
 * rejects phantom stadiums, generic unmentioned `ስታድዮም`, unmentioned prediction verbs
 * (`ትግመት`/`ይግመት`), swapped clubs, and unmentioned famous manager/player priors (`ፖቼቲኖ`, etc.).
 */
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

/**
 * Post-translation sanitizer for Tigrigna output:
 *   - Strips stray model label prefixes (`Topic:`, `Headline:`, `ኣርእስቲ፡`)
 *   - Strips stray truncation markers (`[…]`, `[...]`, `…`, `...`, `. . .`)
 *   - Removes bilingual parenthetical English glosses like `‘መጠን’ (magnitude)` or `(determination)`
 *     and unnecessary single quotes around the preceding Tigrigna word, while preserving valid
 *     uppercase football acronyms (`(UCL)`, `(VAR)`, `(UEFA)`, `(FIFA)`, `(AFCON)`, `(FA)`, `(PL)`).
 */
function sanitizeTigrignaOutput(tiText) {
  let s = stripModelLabelPrefix(String(tiText || ''));
  if (!s) return '';

  // Remove stray truncation markers
  s = s.replace(/\s*\[(?:\u2026|\.{2,3}|\.\s*\.\s*\.)\s*\]/g, '');
  s = s.replace(/\s*\u2026|\s*\.{3,}|\s*\.\s+\.\s+\./g, '');

  // Remove quoted Ge'ez word + lowercase/mixed-case English gloss in parentheses: `‘መጠን’ (magnitude)` -> `መጠን`
  s = s.replace(
    /['‘’]([\u1200-\u135A][^'‘’]{0,45})['‘’]\s*\((?![A-Z0-9]{2,6}\))(?:[a-z][a-z\s'-]{1,35}|[A-Z][a-z]+(?:\s+[a-z][a-z'-]+){0,3})\)/g,
    '$1'
  );

  // Remove standalone lowercase/mixed-case English parenthetical glosses (keeping uppercase acronyms like (UCL), (VAR))
  s = s.replace(
    /\s*\((?![A-Z0-9]{2,6}\))(?:[a-z][a-z\s'-]{1,35}|[A-Z][a-z]+(?:\s+[a-z][a-z'-]+){0,3})\)/g,
    ''
  );

  // Stage-1 deterministic foreign-script stripping & canonical entity normalization ($0 GPU)
  s = stripForeignScriptGarble(s).text;
  s = normalizeTigrignaCanonical(s).text;

  return s.replace(/\s+/g, ' ').replace(/\s+([።፣፤.,!?;:])/g, '$1').trim();
}

function ensureGeezSentenceEnd(tiSentence) {
  let s = sanitizeTigrignaOutput(tiSentence);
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
 * Stage-2 Hard Verifier: checks digits/scores, Amharic-only markers, Tigrayan `እንት-` prefix leaks,
 * unmentioned CPT priors (`ኤርትራ`, `ቢንያም`, `ኤሪቴል`, `MTN`), hallucinated garble tokens (`ንወንደራዊ`, `መወዓዒ`),
 * royal/PSR cross-wire bleed (`ፕሪንሰስ ዋልያስ`, `ወራስ ዓራት`), conflicting player ages in short briefs,
 * repetition loops, and (for matches) phantom stadiums / swapped clubs / unmentioned persons.
 */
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

/**
 * Translates a single cohesive 2-3 sentence football content block (`tiBody` / `tiSummary`)
 * sentence-by-sentence via `full100_sft_v5` (never injecting un-trained `Glossary:` headers).
 * Runs Two-Stage Critic ("Auto-Repair -> Verify"):
 *   - Stage 1 (`$0 GPU`, zero extra retries): canonical entity normalizer (`config/entities_ti.json`),
 *     foreign-script garble stripping, `።` after finite-verb leads, and >60% headline-vs-body overlap trim.
 *   - Stage 2 (Max 1 retry per sentence): checks digits/scores, Amharic markers, `እንት-` Tigrayan
 *     prefixes, unmentioned CPT priors (`ኤርትራ`, `ቢንያም`, `ኤሪቴል`, `MTN`), and repetition loops;
 *     keeps the best candidate and records lightweight telemetry (`modelTag`, `criticRepairs`, `retryCount`).
 */
async function translateWireItem(item, { completionsUrl, apiKey, modelTag, timeoutMs, callUpstream = postUpstreamCompletion, wholeArticleMode = false }) {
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

  // Helper that shields canonical club/competition names when translating dynamic LLM text (`llm_shielded`)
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
    // If model dropped a placeholder, fall back once to direct unshielded translation (still hard-gated!)
    return callTranslate(buildPrompt(rawSentence, false), maxTokens);
  };

  let retryTriggered = false;
  let droppedPriorSentences = 0;

  // Whole-article 1-call mode for frontier Gemini models (3x fewer API calls + smoother connected prose)
  if (wholeArticleMode && !isStrictFormula) {
    const rawInlineLead = !isMatch ? normalizeLeadCasing(String(item.inlineLead || '').trim()) : '';
    const cleanEnLead = rawInlineLead ? rawInlineLead.replace(/[.:\s]+$/, '').trim() : '';
    const enLinesText = summaryLines.join(' ').trim();
    const fullEnBody = cleanEnLead ? `${cleanEnLead}: ${enLinesText}` : enLinesText;

    const wholePrompt = isMatch
      ? `Translate this football match brief accurately into natural Eritrean Tigrigna as one cohesive 2-3 sentence paragraph. Keep EVERY score, minute, and team name exact. Do NOT invent stadiums or unstated facts:\n\n${fullEnBody}`
      : `Translate this football news brief accurately into natural, broadcast-grade Eritrean Tigrigna as one cohesive 2-3 sentence paragraph:\n\n${fullEnBody}`;

    const buildCleanWhole = (rawReply) => {
      const s1 = stage1RepairSentence(rawReply);
      const assembled = autoRepairTigrignaOutput({ lead: '', body: s1 });
      assembled.repairs.forEach((r) => criticRepairsSet.add(r));
      const mesatiRes = enforceMesatiGate(assembled.text, { sourceEn: fullEnBody });
      if (mesatiRes.stripped) criticRepairsSet.add('mesati_gated');
      return ensureGeezSentenceEnd(mesatiRes.text);
    };

    const rawBest1 = await callTranslate(wholePrompt, 650);
    let best = buildCleanWhole(rawBest1);
    let v1 = verifyTigrignaHardRules(fullEnBody, best, { isMatch, isStrictFormula: false, rawTi: rawBest1 });

    if (!v1.passed) {
      retryTriggered = true;
      retryCount++;
      const repairPrompt = `Translate ONLY the exact facts, clubs, players, scores, and numbers in the English football brief below into pure Eritrean Tigrigna (2-3 cohesive sentences). Keep EVERY number identical, use zero Amharic or Tigrayan 'እንት-' prefixes, NEVER invent stadiums or unstated facts, and NEVER repeat phrases:\n\n${fullEnBody}`;
      const rawCand2 = await callTranslate(repairPrompt, 650);
      const cand2 = buildCleanWhole(rawCand2);
      const v2 = verifyTigrignaHardRules(fullEnBody, cand2, { isMatch, isStrictFormula: false, rawTi: rawCand2 });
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
          enBody: fullEnBody,
          enSummary: fullEnBody,
          retryTriggered,
          retryCount,
          criticRepairs: [...criticRepairsSet],
          conflictingAges: [],
          droppedPriorSentences: 1,
          modelTag: servedModel,
        };
      }
    }

    const briefAgeCheck = checkConflictingAgesInBrief(best);
    if (briefAgeCheck.conflicting) {
      criticRepairsSet.add(`conflicting_ages_flagged:${briefAgeCheck.ages.join(',')}`);
    }

    return {
      tiBody: best,
      tiSummary: best,
      enBody: fullEnBody,
      enSummary: fullEnBody,
      retryTriggered,
      retryCount,
      criticRepairs: [...criticRepairsSet],
      conflictingAges: briefAgeCheck.conflicting ? briefAgeCheck.ages : [],
      droppedPriorSentences: 0,
      modelTag: servedModel,
    };
  }

  // Hard-gated sentence-by-sentence translation for numbers-only / dynamic formula stories (`sourceType: 'leon-data'`)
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

  const finalLines = [];
  const keptEnLines = [];

  for (const srcLine of summaryLines) {
    const lineInstruction = isMatch
      ? `Translate this football match sentence accurately into Eritrean Tigrigna. Do NOT invent stadium names, venues, scorers, or any facts not stated below:\n\n${srcLine}`
      : `Translate this football news sentence accurately into natural Eritrean Tigrigna:\n\n${srcLine}`;
    // Stage 1: Auto-Repair initial candidate ($0 GPU), keeping raw reply for pre-strip garble/royal inspection
    const rawBest1 = await callTranslate(lineInstruction, 200);
    let best = stage1RepairSentence(rawBest1);
    let v1 = verifyTigrignaHardRules(srcLine, best, { isMatch, isStrictFormula: false, rawTi: rawBest1 });

    // Stage 2: Max 1 retry per sentence ONLY if a hard verify rule fires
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

      // Drop individual sentence ONLY if severe corruption persists (CPT prior, royal cross-wire, unmentioned entity hallucination, repetition loop, rank/revenue hallucination, generic overview, inverted matchup, or match hallucination)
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

  // Optional inline context lead for NEWS items whose description lacked named subject/context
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

    // Max 1 retry on lead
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

  // Final Stage-1 assembly pass: punctuation polish (`።` after finite-verb leads) + >60% headline-vs-body overlap trim + strict `መሳጢ` gate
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

/**
 * Dynamic RSS-gap budgeting for structured PL cards:
 *   - Busy RSS run (>= 6 fresh PL RSS items): 2 highest-priority structured cards (1-2)
 *   - Medium RSS run (3-5 items): 3 structured cards
 *   - Quiet RSS run (<= 2 items): 4 varied structured cards across MATCH, TABLE, STAT, XG
 */
function computeStructuredPlBudget(freshRssCount) {
  const n = Number(freshRssCount) || 0;
  if (n >= 6) return 2;
  if (n <= 2) return 4;
  return 3;
}

/**
 * Reorders structured cards so two `[STAT·PL]` or two `[TABLE·PL]` cards NEVER appear back-to-back,
 * while prioritizing distinct tag categories (`MATCH`, `TABLE`, `STAT`, `XG`, `PROJ`, `INJ`).
 */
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

/**
 * Applies `editorial_state` cooldowns (skipping already-published `deltaHash`es and
 * avoiding back-to-back identical `skeletonId` or `angle`) + dynamic RSS-gap budget.
 */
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

  // Sort by editorialPriority desc, nudging down cards whose skeletonId/angle matches the immediately preceding published card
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
  activeLeagues,
  maxArticles = MAX_NEW_ARTICLES_PER_RUN,
  skipRss = false,
  now = new Date(),
  fetchImpl = fetch,
  sleepImpl = defaultSleep,
  callUpstream,
  logger = console,
}) {
  const activeCfg = resolveActiveLeagues(activeLeagues !== undefined ? activeLeagues : env);
  const activeFeeds = Array.isArray(feeds) ? feeds : loadConfiguredFeeds(opmlPath);
  const { endpointBase, apiKey, modelTag, timeoutMs } = resolveRuntimeConfig(env);
  const completionsUrl = endpointBase ? buildCompletionsUrl(endpointBase) : '';
  const geminiApiKey = String(env.GEMINI_API_KEY || '').trim();
  const geminiModel = String(env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL).trim() || DEFAULT_GEMINI_MODEL;
  const geminiFallbackModel = String(env.GEMINI_FALLBACK_MODEL || DEFAULT_GEMINI_FALLBACK_MODEL).trim() || DEFAULT_GEMINI_FALLBACK_MODEL;
  const translationProvider = String(env.TRANSLATION_PROVIDER || '').trim().toLowerCase();
  const useGemini = Boolean(geminiApiKey && translationProvider !== 'modal' && !callUpstream);
  const effectiveModelTag = useGemini ? geminiModel : modelTag;
  const effectiveCallUpstream = useGemini
    ? createGeminiUpstreamCaller({
        geminiApiKey,
        geminiModel,
        geminiFallbackModel,
        fallbackCompletionsUrl: completionsUrl,
        fallbackApiKey: apiKey,
        fallbackModelTag: modelTag,
        timeoutMs: Math.min(timeoutMs || 25000, 25000),
        fetchImpl,
        logger,
      })
    : callUpstream;
  const hasTranslator = Boolean(useGemini || completionsUrl);
  const limit = Math.max(1, Math.min(MAX_ALLOWED_ARTICLES_PER_RUN, Number(maxArticles) || MAX_NEW_ARTICLES_PER_RUN));

  const allFetched = [];
  const feedErrors = [];
  const fdApiKey = String(env.FOOTBALL_DATA_API_KEY || '').trim();

  // 1. $0 GPU Results & Fixtures Scoreboard Snapshot (2 fast API calls)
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

  // 2. Dedicated PL (+ optional Big-5/UCL via ACTIVE_LEAGUES) Multi-Source Data Engine & Formula Writer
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

  // Enrich scoreboard/latest finished matches with ESPN comparison stats, goal/red-card timelines & lineups (< 40 KB raw)
  if (sbSnapshot) {
    const espnMatches = plUclRes.sources?.espn?.data?.matches || [];
    const fplFxMatches = plUclRes.sources?.fplFixtures?.data?.matches || [];
    let enrichedResults = attachEspnDetailsToScoreboard(sbSnapshot.results, espnMatches, { fplFixtures: fplFxMatches });
    let enrichedSnap = { ...sbSnapshot, results: enrichedResults };
    let sbBytes = Buffer.byteLength(JSON.stringify(enrichedSnap), 'utf8');
    // Enforce < 40 KB raw cap gracefully by trimming starting XI arrays on older entries first
    if (sbBytes >= 40000) {
      enrichedResults = enrichedResults.map((r, idx) => {
        if (idx < 6 || !r?.detail) return r;
        const { hXI, aXI, ...slimDetail } = r.detail;
        return { ...r, detail: slimDetail };
      });
      enrichedSnap = { ...sbSnapshot, results: enrichedResults };
      sbBytes = Buffer.byteLength(JSON.stringify(enrichedSnap), 'utf8');
    }
    if (db) {
      await db.collection('apps').doc('sports').collection('scoreboard').doc('latest').set({
        updatedAt: TimestampClass ? TimestampClass.fromDate(now) : enrichedSnap.updatedAt,
        sourceUrl: FOOTBALL_DATA_SITE_URL,
        results: enrichedResults,
        fixtures: enrichedSnap.fixtures,
      });
    }
    scoreboardSummary = {
      written: Boolean(db),
      resultsCount: enrichedResults.length,
      fixturesCount: enrichedSnap.fixtures.length,
      detailAttached: enrichedResults.filter((r) => Boolean(r.detail || r.stats || r.events?.length)).length,
      bytes: sbBytes,
    };
  }

  // Sync compact league tables (`apps/sports/scoreboard/tables`, $0 GPU) reusing ALL prefetched Big-5 + UCL standings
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
  if (fdApiKey || Object.keys(prefetchedTables).length > 0) {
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

  // Load persistent editorial_state cooldown & delta tracker (`apps/sports/scoreboard/editorial_state`)
  const editorialState = await loadEditorialState(db);

  // 3. OPML / Football RSS wire + ESPN Public JSON News (fetched before budgeting structured PL cards)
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
          });
          newsFetched += items.length;
          rssItems.push(...items);
        } catch (err) {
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
        logger,
      }).then((espnNews) => {
        newsFetched += espnNews.length;
        rssItems.push(...espnNews);
      }),
    ]);
  }

  // 3b. Favorite-Clubs Half-Time (HT) & Full-Time (FT) Goal-Minute Score Cards ($0 GPU, editorialPriority: 95)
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

  if (plUclStories.length > 0) {
    plUclFormulaCount = plUclStories.length;
    matchFetched = plUclStories.length;
    allFetched.push(...plUclStories);
  } else if (fdApiKey && !activeCfg.isPlOnly) {
    // Fallback ONLY to recent FINISHED match results (never bare routine upcoming fixture stubs)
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

  // Deduplicate by deterministic sha256(url)
  const byId = new Map();
  for (const it of allFetched) {
    const prev = byId.get(it.articleId);
    if (!prev || (it.type === 'MATCH' && prev.type !== 'MATCH')) {
      byId.set(it.articleId, it);
    }
  }

  // Pre-LLM 6-hour entity-signature & headline dedup against recent Firestore articles
  const recentFirestoreItems = !skipRss
    ? await fetchRecentArticlesForDedup(db, { now, windowHours: DEDUP_WINDOW_HOURS, TimestampClass })
    : [];
  const candidates = selectWireCandidates([...byId.values()], {
    existingRecentItems: recentFirestoreItems,
    dedupWindowHours: DEDUP_WINDOW_HOURS,
    dedupJaccardThreshold: DEDUP_JACCARD_THRESHOLD,
  });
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
  let consecutiveGpuErrors = 0;
  let gpuOffline = !hasTranslator;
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
      modelTag: effectiveModelTag,
    };

    // Hybrid $0 GPU fast-path: deterministic native Tigrigna NLG templates publish directly with 0% hallucination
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
      let lastErr = null;
      let tr = null;
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          tr = await translateWireItem(item, {
            completionsUrl,
            apiKey,
            modelTag: effectiveModelTag,
            timeoutMs,
            wholeArticleMode: useGemini,
            ...(effectiveCallUpstream ? { callUpstream: effectiveCallUpstream } : {}),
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

        // `$0 GPU` RSS Player Context Enricher (appends 1 verified, rotating PL player fact sentence)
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

        await docRef.set(
          {
            ...compactBase,
            tiBody: finalTi,
            tiSummary: finalTi,
            enBody: finalEn,
            enSummary: finalEn,
            ...(playerEnrichMeta ? { playerEnrichment: playerEnrichMeta } : {}),
            translationStatus: 'done',
            modelTag: tr.modelTag,
            criticRepairs: Array.isArray(tr.criticRepairs) ? tr.criticRepairs : [],
            retryCount: Number(tr.retryCount) || 0,
          },
          { merge: true }
        );
        if (isNew) created++;
        translated++;
        if (tr.retryTriggered) retried++;
        continue;
      }

      // If a strict formula story failed the 100% digit / zero-hallucination hard gate on retry, skip publishing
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

  // Persist updated editorial_state (< 4 KB) for next run's cooldowns & table-delta comparison
  const plStandingsNow = plUclRes.sources?.footballData?.data?.standings?.PL || plUclRes.sources?.fotMob?.data?.PL || null;
  const nextTableSnap = plStandingsNow ? snapshotPlTableState(plStandingsNow) : editorialState.prevTableRanks;
  const editorialStateSummary = await saveEditorialState(
    db,
    {
      lastSkeletonIds: newSkeletonIds,
      lastAngles: newAngles,
      lastEnrichmentTypes: recentEnrichFactTypes,
      recentEnrichedPlayers,
      publishedDeltaHashes: newDeltaHashes,
      prevTableRanks: nextTableSnap,
    },
    { TimestampClass, now }
  );

  return {
    ok: true,
    activeLeagues: activeCfg.codes,
    editorialStateBytes: editorialStateSummary.bytes,
    feedsLoaded: activeFeeds.length,
    scoreboard: scoreboardSummary,
    tables: tablesSummary,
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
  parseRssXml,
  fetchRssFeedItems,
  translateWireItem,
  runSportsFeedSync,
  serializeArticleDoc,
};
