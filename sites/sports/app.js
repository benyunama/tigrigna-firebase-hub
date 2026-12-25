(() => {
  'use strict';

  const BASE = 'https://firestore.googleapis.com/v1/projects/tigrigna-heritage-hub/databases/(default)/documents/apps/sports';
  const ARTICLES_API = BASE + '/articles?pageSize=120&orderBy=publishedAt%20desc';
  const SCOREBOARD_API = BASE + '/scoreboard/latest';
  const TABLES_API = BASE + '/scoreboard/tables';
  const FPL_API = BASE + '/scoreboard/fpl_pl';
  const POLLS_API = BASE + '/polls';
  const COMMIT_API = 'https://firestore.googleapis.com/v1/projects/tigrigna-heritage-hub/databases/(default)/documents:commit';
  const POLL_DOC_PREFIX = 'projects/tigrigna-heritage-hub/databases/(default)/documents/apps/sports/polls/';
  const FD_SITE = 'https://www.football-data.org/';
  const CACHE_KEY = 'leon_fb_v52';
  const TABLES_CACHE_KEY = 'leon_tbl_v52';
  const FPL_CACHE_KEY = 'leon_fpl_v53';
  const PRED_STORE_KEY = 'leon_pred_v1';
  const QUIZ_STORE_KEY = 'leon_quiz_v1';
  const SITE_URL = 'https://fiskasport.com';
  const LIVE_PL_API = 'https://leon-ai-gateway.leon-ai-gateway.workers.dev/live-pl';
  const ADMIN_API_BASE = 'https://leon-ai-gateway.leon-ai-gateway.workers.dev/api/admin';
  const ADMIN_KEY_STORE = 'leon_admin_key_v1';
  const ADMIN_ERROR_TAGS = ['HALLUCINATION', 'ENTITY', 'GRAMMAR', 'TONE', 'TRUNCATED'];
  const LIVE_POLL_MS = 60000;
  const CACHE_TTL = 120000;
  const AUTO_POLL_MS = 180000;
  const FPL_CACHE_TTL = 600000;
  let lastSyncTs = 0;
  let lastLiveTs = 0;

  const PL_CODES_TI = {
    ARS: 'ኣርሰናል', AVL: 'ኣስቶን ቪላ', BOU: 'ቦርንማውዝ', BRE: 'ብሬንትፎርድ',
    BHA: 'ብራይተን', BUR: 'በርንሊ', CHE: 'ቸልሲ', CRY: 'ክሪስታል ፓላስ',
    EVE: 'ኤቨርተን', FUL: 'ፉልሃም', IPS: 'ኢፕስዊች', LEE: 'ሊድስ',
    LEI: 'ሌስተር', LIV: 'ሊቨርፑል', MCI: 'ማን ሲቲ', MUN: 'ማን ዩናይትድ',
    NEW: 'ኒውካስል', NFO: 'ኖቲንግሃም', SOU: 'ሳውዝሃምፕተን', SUN: 'ሳንደርላንድ',
    TOT: 'ቶተንሃም', WHU: 'ዌስት ሃም', WOL: 'ዎልቭስ',
  };

  const LEAGUES = {
    PL: ['PL', 'ፕሪምየር ሊግ'],
    CL: ['UCL', 'ሻምፕዮንስ ሊግ'],
    PD: ['LIGA', 'ላ ሊጋ'],
    SA: ['SERA', 'ሰሪ ኣ'],
    BL1: ['BL1', 'ቡንደስሊጋ'],
    FL1: ['L1', 'ሊግ 1'],
    ELC: ['CHMP', 'ቻምፕዮንሺፕ'],
    DED: ['ERE', 'ኤረዲቪዚ'],
    PPL: ['PPL', 'ፕሪሜራ ሊጋ'],
    BSA: ['BSA', 'ብራዚሌራኦ'],
    WC: ['WC', 'ዋንጫ ዓለም'],
    EC: ['EURO', 'ዋንጫ ኤውሮጳ'],
  };
  const LG_ORDER = ['PL', 'CL', 'PD', 'SA', 'BL1', 'FL1', 'ELC', 'DED', 'PPL', 'BSA', 'WC', 'EC'];

  const STATUS_MAP = {
    FINISHED: ['FT', 'ውጽኢት'],
    IN_PLAY: ['LIVE', 'ቀጥታ'],
    PAUSED: ['LIVE', 'ቀጥታ'],
    TIMED: ['UPCOMING', 'ቀጻሊ'],
    SCHEDULED: ['UPCOMING', 'ቀጻሊ'],
    POSTPONED: ['PPD', 'ዝተሰጋገረ'],
  };

  const CLUBS = {
    arsenal: 'ኣርሰናል', 'aston villa': 'ኣስቶን ቪላ', bournemouth: 'ቦርንማውዝ',
    brentford: 'ብሬንትፎርድ', brighton: 'ብራይተን', 'brighton hove': 'ብራይተን',
    chelsea: 'ቸልሲ', 'crystal palace': 'ክሪስታል ፓላስ', everton: 'ኤቨርተን',
    fulham: 'ፉልሃም', ipswich: 'ኢፕስዊች', leicester: 'ሌስተር ሲቲ',
    liverpool: 'ሊቨርፑል', 'man city': 'ማን ሲቲ', 'manchester city': 'ማን ሲቲ',
    'man united': 'ማን ዩናይትድ', 'man utd': 'ማን ዩናይትድ', 'manchester united': 'ማን ዩናይትድ',
    newcastle: 'ኒውካስል', nottingham: 'ኖቲንግሃም', 'nottm forest': 'ኖቲንግሃም',
    southampton: 'ሳውዝሃምፕተን', tottenham: 'ቶተንሃም', 'west ham': 'ዌስት ሃም',
    wolves: 'ዎልቭስ', wolverhampton: 'ዎልቭስ', 'real madrid': 'ሪያል ማድሪድ',
    barca: 'ባርሴሎና', 'barça': 'ባርሴሎና', barcelona: 'ባርሴሎና',
    atleti: 'ኣትለቲኮ ማድሪድ', 'atletico madrid': 'ኣትለቲኮ ማድሪድ', 'atlético madrid': 'ኣትለቲኮ ማድሪድ',
    athletic: 'ኣትለቲክ ቢልባኦ', 'athletic club': 'ኣትለቲክ ቢልባኦ', 'real sociedad': 'ሪያል ሶሴዳድ',
    villarreal: 'ቪያሪያል', sevilla: 'ሰቪያ', betis: 'ሪያል በቲስ', 'real betis': 'ሪያል በቲስ',
    valencia: 'ቫለንስያ', girona: 'ጂሮና', inter: 'ኢንተር ሚላን', 'inter milan': 'ኢንተር ሚላን',
    milan: 'ኤሲ ሚላን', 'ac milan': 'ኤሲ ሚላን', juventus: 'ጁቬንቱስ', napoli: 'ናፖሊ',
    roma: 'ሮማ', lazio: 'ላዝዮ', atalanta: 'ኣታላንታ', fiorentina: 'ፊዮረንቲና',
    bologna: 'ቦሎኛ', bayern: 'ባየርን ሙኒክ', 'bayern munich': 'ባየርን ሙኒክ',
    dortmund: 'ቦሩሽያ ዶርትሙንድ', 'borussia dortmund': 'ቦሩሽያ ዶርትሙንድ', leverkusen: 'ባየር ለቨርኩሰን',
    'bayer leverkusen': 'ባየር ለቨርኩሰን', 'rb leipzig': 'ኣርቢ ሊፕዚግ', leipzig: 'ኣርቢ ሊፕዚግ',
    frankfurt: 'ፍራንክፈርት', stuttgart: 'ሽቱትጋርት', psg: 'ፓሪስ ሳን-ዠርመን', 'paris sg': 'ፓሪስ ሳን-ዠርመን',
    'paris saint-germain': 'ፓሪስ ሳን-ዠርመን', marseille: 'ማርሰይ', lyon: 'ሊዮን', monaco: 'ሞናኮ',
    lille: 'ሊል', benfica: 'ቤንፊካ', porto: 'ፖርቶ', 'sporting cp': 'ስፖርቲንግ',
    ajax: 'ኣያክስ', psv: 'ፒኤስቪ', celtic: 'ሴልቲክ',
  };

  const FALLBACK_ARTICLES = [
    {
      id: 'fb1',
      type: 'MATCH',
      tag: 'PL',
      src: 'Premier League',
      publishedAt: new Date().toISOString(),
      tiBody: 'ኣርሰናል ኣብ መበል 16 ሰሙን ፕሪምየር ሊግ ንቸልሲ 2-1 ብምስዓር 3 ነጥቢ ሓፊሳ። ቡካዮ ሳካን ጋብሪኤል ማርቲነሊን ንኣርሰናል ሽቶታት ኣመዝጊቦም። ውጽኢት ቀዳማይ እብረ 1-1 ነይሩ።',
      enBody: 'Arsenal defeated Chelsea 2-1 in Premier League Matchday 16 to earn three points. Bukayo Saka and Gabriel Martinelli scored for Arsenal. The halftime score was 1-1.',
      url: '',
    },
  ];

  const S = {
    lang: 'ti',
    filter: 'ALL',
    league: 'ALL',
    tblLeague: 'PL',
    openMatch: '',
    plTab: 'SCORERS',
    plClub: 'ALL',
    plPos: 'ALL',
    plPrice: 'ALL',
    plOwn: 'ALL',
    plMin: 'ALL',
    plQuery: '',
    sbQuery: '',
    tblQuery: '',
    plSort: '',
    plDir: 'desc',
    plLimit: 50,
    openPlayer: 0,
    items: [],
    scoreboard: { updatedAt: '', sourceUrl: FD_SITE, results: [], fixtures: [] },
    livePl: [],
    liveUpdatedAt: '',
    openLiveId: '',
    tables: null,
    tablesLoading: false,
    fpl: null,
    fplLoading: false,
    glossOpen: false,
    quizOpen: null,
    polls: {},
    pollBusy: {},
    itemLang: {},
    adminPrompt: false,
    adminKey: '',
    adminMsg: '',
    adminMsgKind: '',
    adminBusy: false,
    adminUneditedFirst: false,
    dpoCount: null,
    editId: '',
    editTag: '',
    editTitle: '',
    editBody: '',
    editBusy: false,
    editErr: '',
    hideArmId: '',
    savedFlashId: '',
  };

  const BIG_CLUB_RE = /\b(?:arsenal|liverpool|man(?:chester)?\s*(?:city|united|utd)|chelsea|tottenham|spurs|newcastle|aston villa|real madrid|barcelona|bayern|psg|paris|inter|milan|juventus|atletico)\b/i;

  const VOCAB_QUIZ = [
    {
      ti: 'ኣብ ኩዕሶ እግሪ "Offside" ብትግርኛ እንታይ ማለት እዩ?',
      en: 'What is the Tigrigna term for "Offside" in football?',
      optsTi: ['ኦፍሳይድ (ካብ ጸወታ ወጻኢ)', 'ቅጽዓት ፍጹም', 'ሓገዝ ሸቶ', 'ምውራድ ሊግ'],
      optsEn: ['Attacker beyond second-last defender', 'Direct penalty kick', 'Goal assist pass', 'League relegation'],
      ans: 0,
    },
    {
      ti: 'ሓላው ልዳት ወይ ተኸላኻሊ ሸቶ ከይተመዝገቦ ጸወታ ምውዳእ እንታይ ይበሃል?',
      en: 'What is finishing a match without conceding a goal called?',
      optsTi: ['ሸቶ ዘይተመዝገቦ (Clean Sheet)', 'ሃት-ትሪክ (Hat-trick)', 'ብልቓሕ (Loan)', 'ኦፍሳይድ (Offside)'],
      optsEn: ['Clean Sheet', 'Hat-trick', 'Loan', 'Offside'],
      ans: 0,
    },
    {
      ti: 'ኣብ ትንተና ኩዕሶ እግሪ "xG" እንታይ የመልክት?',
      en: 'What does "xG" measure in football analytics?',
      optsTi: ['ዝተጸበየ ሸቶ (Expected Goals)', 'ጠቕላላ ፍጥነት ተጻዋታይ', 'ብዝሒ ብጫ ካርድ', 'ተወሳኺ ግዜ'],
      optsEn: ['Expected Goals from shot quality', 'Total player sprint speed', 'Yellow cards received', 'Added stoppage time'],
      ans: 0,
    },
    {
      ti: 'ጋንታ ኣብ መወዳእታ ዓመት ካብ ላዕለዋይ ሊግ ናብ ታሕተዋይ ሊግ ምውራድ እንታይ ይበሃል?',
      en: 'What is dropping to a lower division at season end called?',
      optsTi: ['ምውራድ ሊግ (Relegation)', 'ብልቓሕ (Loan)', 'ቅጽዓት ፍጹም (Penalty)', 'ጸብለልታ ሸቶ (GD)'],
      optsEn: ['Relegation', 'Loan', 'Penalty', 'Goal Difference'],
      ans: 0,
    },
    {
      ti: 'ኣብ መወዳእታ እብረ ብሰንኪ መጉዳእትን ምቕያርን ዝውሰኽ ደቓይቕ እንታይ ይበሃል?',
      en: 'What are the extra minutes added at the end of a half called?',
      optsTi: ['ተወሳኺ ግዜ (Stoppage Time)', 'ኦፍሳይድ (Offside)', 'ሓገዝ ሸቶ (Assist)', 'ደረጃ ሓይሊ (Elo)'],
      optsEn: ['Stoppage Time', 'Offside', 'Assist', 'Elo Rating'],
      ans: 0,
    },
    {
      ti: 'ሓደ ተጻዋታይ ኣብ ሓደ ጸወታ 3 ሸቶታት ምስ ዘመዝግብ እንታይ ይበሃል?',
      en: 'What is scoring three goals in a single match called?',
      optsTi: ['ሃት-ትሪክ (Hat-trick)', 'ሸቶ ዘይተመዝገቦ (Clean Sheet)', 'ብልቓሕ (Loan)', 'ዳኛ ቪድዮ (VAR)'],
      optsEn: ['Hat-trick', 'Clean Sheet', 'Loan', 'VAR'],
      ans: 0,
    },
    {
      ti: 'ተጻዋታይ ንግዜኡ ኣብ ካልእ ጋንታ ክጻወት ምስ ዝሰጋገር ብትግርኛ እንታይ ይበሃል?',
      en: 'What is a temporary player move to another club called?',
      optsTi: ['ብልቓሕ (Loan)', 'ምውራድ ሊግ (Relegation)', 'ቅጽዓት (Suspension)', 'መዓልቲ ጸወታ (Matchday)'],
      optsEn: ['Loan', 'Relegation', 'Suspension', 'Matchday'],
      ans: 0,
    },
    {
      ti: 'ኣብ ትንተና ኩዕሶ እግሪ "xPTS" እንታይ ማለት እዩ?',
      en: 'What does "xPTS" stand for in football analytics?',
      optsTi: ['ዝተጸበየ ነጥቢ (Expected Points)', 'ዝተቐብለ ቅጽዓት', 'ብዝሒ ኩርናዕ', 'ናብ መርበብ ዝቐንዐ ፍተነ'],
      optsEn: ['Expected Points', 'Extra Penalties', 'Corner Kicks', 'Shots on Target'],
      ans: 0,
    },
    {
      ti: 'ንተጻዋታይ ሸቶ ከመዝግብ ናይ መወዳእታ ቅብብል ምሃብ እንታይ ይበሃል?',
      en: 'What is the final pass that directly sets up a goal called?',
      optsTi: ['ሓገዝ ሸቶ (Assist)', 'ኦፍሳይድ (Offside)', 'ምሓዝ ኩዕሶ (Possession)', 'ብልቓሕ (Loan)'],
      optsEn: ['Assist', 'Offside', 'Possession', 'Loan'],
      ans: 0,
    },
    {
      ti: 'ኣብ ሰሌዳ ሊግ "GD" (Goal Difference) ከመይ ይሕሰብ?',
      en: 'How is Goal Difference (GD) calculated in a league table?',
      optsTi: ['ዝተመዝገቡ ሸቶታት ዝተቐበሉ ሸቶታት ምጉዳል', 'ብዝሒ ዓወታት ብ3 ምርባሕ', 'ጠቕላላ ፍተነታት ብ2 ምምቃል', 'ብዝሒ ኩርናዕ ምድማር'],
      optsEn: ['Goals scored minus goals conceded', 'Wins multiplied by three', 'Total shots divided by two', 'Total corners added'],
      ans: 0,
    },
    {
      ti: 'ደረጃ ሓይሊ ጋንታታት ኤውሮጳ ዝዕቅን ቁጽሪ (100+ ፍልልይ ዓቢ ሃንደበታዊ ዓወት ዘርኢ) እንታይ እዩ?',
      en: 'Which rating measures long-term European club strength and flags 100+ point upsets?',
      optsTi: ['ደረጃ ሓይሊ (ClubElo)', 'ተወሳኺ ግዜ (Stoppage Time)', 'ዳኛ ቪድዮ (VAR)', 'ብልቓሕ (Loan)'],
      optsEn: ['ClubElo Rating', 'Stoppage Time', 'VAR', 'Loan'],
      ans: 0,
    },
  ];

  const GLOSSARY = [
    ['xG', 'ዝተጸበየ ሸቶ', 'Expected Goals — shot quality score predicting how many goals a team should score.'],
    ['xPTS', 'ዝተጸበየ ነጥቢ', 'Expected Points — league points a club should earn based on chances created and conceded.'],
    ['Elo', 'ደረጃ ሓይሊ', 'ClubElo strength rating measuring long-term club power; 100+ gap flags a major upset.'],
    ['Clean Sheet', 'ሸቶ ዘይተመዝገቦ', 'Match finished by a goalkeeper or defender without conceding a goal.'],
    ['Goal Diff (GD)', 'ጸብለልታ ሸቶ', 'Goals scored minus goals conceded; used to break ties in league tables.'],
    ['Relegation', 'ምውራድ ሊግ', 'Dropping into a lower division at the end of the season (bottom 3 in the Premier League).'],
    ['Offside', 'ኦፍሳይድ', 'Attacker positioned closer to the goal line than the second-last opponent when played through.'],
    ['VAR', 'ዳኛ ቪድዮ (VAR)', 'Video Assistant Referee reviewing goals, penalties, red cards, and mistaken identity.'],
    ['Loan', 'ብልቓሕ', 'Temporary transfer allowing a player to play for another club for a season or half-season.'],
    ['Stoppage Time', 'ተወሳኺ ግዜ', 'Extra minutes added at the end of a half for injuries, substitutions, and reviews.'],
    ['Assist', 'ሓገዝ ሸቶ', 'Final pass or cross directly setting up a teammate to score a goal.'],
    ['Hat-trick', 'ሃት-ትሪክ (3 ሸቶ)', 'Three goals scored by the same player in a single match.'],
    ['Possession', 'ምሓዝ ኩዕሶ', 'Percentage of match ball control held by each side.'],
    ['On Target', 'ናብ መርበብ ዝቐንዐ', 'Shots directed inside the goal frame that either score or force a goalkeeper save.'],
    ['Form', 'ብቕዓት', 'Recent performance rating or sequence of wins (W), draws (D), and losses (L).'],
    ['Penalty', 'ቅጽዓት ፍጹም', 'Direct free shot from 11 metres awarded for a foul inside the penalty area.'],
    ['Suspension', 'ቅጽዓት (እገዳ)', 'Match ban following a red card or accumulated yellow cards.'],
    ['Matchday (MD)', 'መዓልቲ ጸወታ', 'Scheduled round of fixtures across a league or Champions League stage.'],
  ];

  const TIER1_TAGS = new Set(['BBC', 'ATH', 'GDN', 'SKY', 'ESPN', 'MARCA', 'FITA', 'F24', 'UEFA', 'REUT', 'AP']);
  const STORY_BADGE_LABELS = {
    OFFICIAL: ['[ወግዓዊ]', '[OFFICIAL]', 'off'],
    BREAKING: ['[ውዑይ]', '[BREAKING]', 'brk'],
    CONTRACT: ['[ውዕል]', '[CONTRACT]', 'ctr'],
    RUMOR: ['[ወረ]', '[RUMOR]', 'rum'],
    INJURY: ['[መጉዳእቲ]', '[INJURY]', 'inj'],
    HT: ['[ዕረፍቲ]', '[HT]', 'brk'],
    FT: ['[ውጽኢት]', '[FT]', 'off'],
  };

  function sourceTooltip(it) {
    if (it.sourceType === 'leon-data' || it.type === 'MATCH') {
      return 'Verified Data · ' + (it.src || 'Fiska Sport');
    }
    const t = String(it.tag || '').toUpperCase();
    const s = String(it.src || t || 'Football News');
    if (TIER1_TAGS.has(t)) return 'Tier 1 · ' + s;
    if (/mail|sun|mirror|express|star|talksport/i.test(s) || t === 'MAIL' || t === 'STD') return 'Press · ' + s;
    return 'Football Wire · ' + s;
  }

  const $ = (id) => document.getElementById(id);

  function fv(f, k) {
    const v = f && f[k];
    if (!v) return '';
    if (v.stringValue !== undefined) return v.stringValue;
    if (v.timestampValue !== undefined) return v.timestampValue;
    if (v.integerValue !== undefined) return Number(v.integerValue);
    if (v.doubleValue !== undefined) return Number(v.doubleValue);
    if (v.arrayValue && Array.isArray(v.arrayValue.values)) {
      return v.arrayValue.values.map((x) => x.stringValue || '').filter(Boolean).join(' ');
    }
    return '';
  }

  function fnum(f, k) {
    const v = f && f[k];
    if (!v || v.nullValue !== undefined) return null;
    if (v.integerValue !== undefined) return Number(v.integerValue);
    if (v.doubleValue !== undefined) return Number(v.doubleValue);
    return null;
  }

  function farrStr(f, k) {
    const v = f && f[k];
    const vals = v && v.arrayValue && Array.isArray(v.arrayValue.values) ? v.arrayValue.values : [];
    return vals.map((x) => String(x && x.stringValue || '').trim()).filter(Boolean);
  }

  function fbool(f, k) {
    const v = f && f[k];
    return Boolean(v && v.booleanValue === true);
  }

  function fpair(f, k) {
    const v = f && f[k];
    const vals = v && v.arrayValue && Array.isArray(v.arrayValue.values) ? v.arrayValue.values : null;
    if (!vals || vals.length < 2) return null;
    const readN = (x) => {
      if (!x) return null;
      if (x.integerValue !== undefined) return Number(x.integerValue);
      if (x.doubleValue !== undefined) return Number(x.doubleValue);
      return null;
    };
    const a = readN(vals[0]);
    const b = readN(vals[1]);
    return a !== null && b !== null ? [a, b] : null;
  }

  function decodeMatchStats(val) {
    const s = val && val.mapValue && val.mapValue.fields;
    if (!s) return null;
    const out = {};
    for (const key of ['poss', 'shots', 'sot', 'passes', 'passAcc', 'corners', 'fouls', 'saves', 'yc', 'rc']) {
      const p = fpair(s, key);
      if (p) out[key] = p;
    }
    return Object.keys(out).length ? out : null;
  }

  function decodeMatchEvents(arrVal) {
    const vals = arrVal && arrVal.arrayValue && Array.isArray(arrVal.arrayValue.values)
      ? arrVal.arrayValue.values
      : [];
    return vals
      .map((entry) => {
        const e = entry && entry.mapValue && entry.mapValue.fields;
        if (!e) return null;
        const player = String(fv(e, 'player') || '').trim();
        const min = fnum(e, 'min');
        if (!player || min === null) return null;
        return {
          kind: String(fv(e, 'kind') || 'G').toUpperCase(),
          min,
          player,
          assist: String(fv(e, 'assist') || '').trim(),
          team: String(fv(e, 'team') || '').toLowerCase(),
          pen: fbool(e, 'pen'),
          og: fbool(e, 'og'),
        };
      })
      .filter(Boolean);
  }

  function decodeMatchDetail(val) {
    const d = val && val.mapValue && val.mapValue.fields;
    if (!d) return null;
    const hp = fnum(d, 'hp');
    const ap = fnum(d, 'ap');
    if (hp === null || ap === null) return null;
    return {
      hp,
      ap,
      hs: fnum(d, 'hs') || 0,
      as: fnum(d, 'as') || 0,
      hot: fnum(d, 'hot') || 0,
      aot: fnum(d, 'aot') || 0,
      hc: fnum(d, 'hc') || 0,
      ac: fnum(d, 'ac') || 0,
      hsv: fnum(d, 'hsv') || 0,
      asv: fnum(d, 'asv') || 0,
      hForm: String(fv(d, 'hForm') || ''),
      aForm: String(fv(d, 'aForm') || ''),
      hXI: farrStr(d, 'hXI'),
      aXI: farrStr(d, 'aXI'),
      stats: decodeMatchStats(d.stats),
      events: decodeMatchEvents(d.events),
    };
  }

  function decodeMatchList(arrVal) {
    const vals = arrVal && arrVal.arrayValue && Array.isArray(arrVal.arrayValue.values)
      ? arrVal.arrayValue.values
      : [];
    return vals
      .map((entry) => {
        const m = entry && entry.mapValue && entry.mapValue.fields;
        if (!m) return null;
        const detail = decodeMatchDetail(m.detail);
        const topStats = decodeMatchStats(m.stats);
        const topEvents = decodeMatchEvents(m.events);
        return {
          id: fnum(m, 'id') || 0,
          comp: String(fv(m, 'comp') || 'FB').toUpperCase(),
          utcDate: String(fv(m, 'utcDate') || ''),
          status: String(fv(m, 'status') || 'SCHEDULED').toUpperCase(),
          matchday: fnum(m, 'matchday'),
          home: String(fv(m, 'home') || ''),
          away: String(fv(m, 'away') || ''),
          homeScore: fnum(m, 'homeScore'),
          awayScore: fnum(m, 'awayScore'),
          htHome: fnum(m, 'htHome'),
          htAway: fnum(m, 'htAway'),
          detail,
          stats: topStats || (detail && detail.stats) || null,
          events: topEvents.length ? topEvents : (detail && detail.events) || [],
        };
      })
      .filter((x) => x && x.home && x.away);
  }

  function decodeTables(doc) {
    const f = doc && doc.fields;
    if (!f) return null;
    const lgFields = f.leagues && f.leagues.mapValue && f.leagues.mapValue.fields;
    if (!lgFields) return null;
    const leagues = {};
    for (const code of Object.keys(lgFields)) {
      const vals = lgFields[code] && lgFields[code].arrayValue && Array.isArray(lgFields[code].arrayValue.values)
        ? lgFields[code].arrayValue.values
        : [];
      const rows = vals
        .map((entry) => {
          const r = entry && entry.mapValue && entry.mapValue.fields;
          if (!r) return null;
          return {
            pos: fnum(r, 'pos') || 0,
            team: String(fv(r, 'team') || ''),
            tla: String(fv(r, 'tla') || ''),
            p: fnum(r, 'p') || 0,
            w: fnum(r, 'w') || 0,
            d: fnum(r, 'd') || 0,
            l: fnum(r, 'l') || 0,
            gd: fnum(r, 'gd') || 0,
            pts: fnum(r, 'pts') || 0,
            form: String(fv(r, 'form') || ''),
          };
        })
        .filter((x) => x && x.team && x.pos > 0);
      if (rows.length) leagues[code] = rows;
    }
    return { updatedAt: String(fv(f, 'updatedAt') || doc.updateTime || ''), leagues };
  }

  function decodeScoreboard(doc) {
    const f = doc && doc.fields;
    if (!f) return { updatedAt: '', sourceUrl: FD_SITE, results: [], fixtures: [] };
    return {
      updatedAt: String(fv(f, 'updatedAt') || doc.updateTime || ''),
      sourceUrl: FD_SITE,
      results: decodeMatchList(f.results),
      fixtures: decodeMatchList(f.fixtures),
    };
  }

  function normFplPos(pos) {
    const p = String(pos || 'MID').toUpperCase();
    return p === 'GKP' ? 'GK' : p;
  }

  function decodeFplPlayer(entry, fallbackIdx) {
    const m = entry && entry.mapValue && entry.mapValue.fields;
    if (!m) return null;
    const n = String(fv(m, 'n') || '').trim();
    if (!n) return null;
    const fn = String(fv(m, 'fn') || n).trim();
    const ownRaw = fv(m, 'ow');
    const ow = typeof ownRaw === 'number' ? ownRaw : Number.parseFloat(fv(m, 'own') || ownRaw || '0') || 0;
    const formRaw = fv(m, 'f');
    const f = typeof formRaw === 'number' ? formRaw : Number.parseFloat(formRaw || '0') || 0;
    const pr = fnum(m, 'pr');
    const cost = pr !== null ? pr : fnum(m, 'cost') || 0;
    const tiVal = fnum(m, 'ti');
    const ti = tiVal !== null ? tiVal : fnum(m, 'tin') || 0;
    return {
      id: fnum(m, 'id') || fallbackIdx + 1,
      n,
      fn,
      t: String(fv(m, 't') || 'PL').toUpperCase(),
      p: normFplPos(fv(m, 'p')),
      s: String(fv(m, 's') || 'a').toLowerCase(),
      ch: fnum(m, 'ch'),
      nw: String(fv(m, 'nw') || fv(m, 'news') || '').trim(),
      g: fnum(m, 'g') || 0,
      a: fnum(m, 'a') || 0,
      xg: fnum(m, 'xg') || 0,
      xa: fnum(m, 'xa') || 0,
      xgi: fnum(m, 'xgi') || 0,
      m: fnum(m, 'm') || 0,
      st: fnum(m, 'st') || 0,
      cs: fnum(m, 'cs') || 0,
      gc: fnum(m, 'gc') || 0,
      xgc: fnum(m, 'xgc') || 0,
      sv: fnum(m, 'sv') || 0,
      yc: fnum(m, 'yc') || 0,
      rc: fnum(m, 'rc') || 0,
      bn: fnum(m, 'bn') || 0,
      bp: fnum(m, 'bp') || 0,
      f,
      pts: fnum(m, 'pts') || 0,
      pr: cost,
      cc: fnum(m, 'cc') || 0,
      ow,
      ti,
      to: fnum(m, 'to') || 0,
    };
  }

  function decodeFplArray(arrVal) {
    const vals = arrVal && arrVal.arrayValue && Array.isArray(arrVal.arrayValue.values)
      ? arrVal.arrayValue.values
      : [];
    return vals.map((e, i) => decodeFplPlayer(e, i)).filter(Boolean);
  }

  function deriveFplQuizBuckets(players) {
    const list = Array.isArray(players) ? players : [];
    const topScorers = [...list]
      .filter((p) => p.g > 0)
      .sort((a, b) => b.g - a.g || b.a - a.a || a.m - b.m || b.pts - a.pts)
      .slice(0, 10);
    const topAssists = [...list]
      .filter((p) => p.a > 0)
      .sort((a, b) => b.a - a.a || b.g - a.g || a.m - b.m || b.pts - a.pts)
      .slice(0, 10);
    return { topScorers, topAssists };
  }

  function decodeFpl(doc) {
    const f = doc && doc.fields;
    if (!f) return null;
    const gwF = f.nextGw && f.nextGw.mapValue && f.nextGw.mapValue.fields;
    let players = decodeFplArray(f.players);

    // Graceful backward-compatible merge if reading a pre-v2 Firestore doc before next sync
    if (!players.length) {
      const merged = new Map();
      const buckets = ['topPoints', 'topScorers', 'topAssists', 'topForm', 'cleanSheets', 'trendingIn', 'injuries'];
      let seq = 1;
      for (const bk of buckets) {
        for (const p of decodeFplArray(f[bk])) {
          const key = p.n.toLowerCase() + '|' + p.t;
          const prev = merged.get(key);
          if (!prev) {
            p.id = seq++;
            merged.set(key, p);
          } else {
            prev.g = Math.max(prev.g, p.g);
            prev.a = Math.max(prev.a, p.a);
            prev.m = Math.max(prev.m, p.m);
            prev.pts = Math.max(prev.pts, p.pts);
            prev.cs = Math.max(prev.cs, p.cs);
            prev.sv = Math.max(prev.sv, p.sv);
            prev.f = Math.max(prev.f, p.f);
            prev.pr = Math.max(prev.pr, p.pr);
            prev.ow = Math.max(prev.ow, p.ow);
            prev.ti = Math.max(prev.ti, p.ti);
            if (p.cc) prev.cc = p.cc;
            if (p.s && p.s !== 'a') prev.s = p.s;
            if (p.ch !== null) prev.ch = p.ch;
            if (p.nw) prev.nw = p.nw;
            if (p.p && prev.p === 'MID') prev.p = p.p;
          }
        }
      }
      players = Array.from(merged.values());
    }

    const quizBuckets = deriveFplQuizBuckets(players);
    return {
      schemaVersion: fnum(f, 'schemaVersion') || (f.players ? 2 : 1),
      updatedAt: String(fv(f, 'updatedAt') || doc.updateTime || ''),
      nextGw: gwF
        ? { id: fnum(gwF, 'id') || 0, name: String(fv(gwF, 'name') || ''), deadline: String(fv(gwF, 'deadline') || '') }
        : null,
      players,
      topScorers: quizBuckets.topScorers,
      topAssists: quizBuckets.topAssists,
    };
  }

  function inferTag(src, type) {
    if (type === 'MATCH') return 'MATCH';
    const s = String(src || '').toLowerCase();
    if (s.includes('bbc')) return 'BBC';
    if (s.includes('athletic')) return 'ATH';
    if (s.includes('guardian')) return 'GDN';
    if (s.includes('sky')) return 'SKY';
    if (s.includes('uefa')) return 'UEFA';
    if (s.includes('espn')) return 'ESPN';
    if (s.includes('marca')) return 'MARCA';
    if (s.includes('france 24')) return 'F24';
    if (s.includes('italia')) return 'FITA';
    if (s.includes('transfermarkt')) return 'TMKT';
    return 'NEWS';
  }

  function safeAttrUrl(u, isMatch) {
    if (isMatch) return '';
    const s = String(u || '').trim();
    if (!s || /^football-data:\/\//i.test(s) || /^https?:\/\/(?:api\.|www\.)?football-data\.org\b/i.test(s)) {
      return '';
    }
    return /^https?:\/\//i.test(s) ? s : '';
  }

  function decodeDoc(doc) {
    const f = doc && doc.fields;
    if (!f) return null;
    if (fbool(f, 'hidden')) return null;
    const tStatus = String(fv(f, 'translationStatus') || '').toLowerCase();
    if (tStatus === 'hidden_by_admin') return null;
    const legacyCat = String(fv(f, 'category') || '').toLowerCase();
    if (legacyCat && legacyCat !== 'football') return null;

    const rawType = String(fv(f, 'type') || '').toUpperCase();
    const srcType = String(fv(f, 'sourceType') || '').toLowerCase();
    const type = rawType === 'MATCH' || srcType === 'football-data' || srcType === 'leon-data' ? 'MATCH' : 'NEWS';
    const src = String(fv(f, 'src') || fv(f, 'sourceName') || 'Football');
    const tag = String(fv(f, 'tag') || inferTag(src, type));

    // Single content block with graceful fallback for older docs that only had tiTitle / tiBrief
    const tiTitle = String(fv(f, 'tiTitle') || '').trim();
    const enTitle = String(fv(f, 'enTitle') || '').trim();
    const tiBody = String(fv(f, 'tiBody') || fv(f, 'tiSummary') || fv(f, 'tiBrief') || tiTitle || '').trim();
    const enBody = String(fv(f, 'enBody') || fv(f, 'enSummary') || fv(f, 'enSnippet') || enTitle || '').trim();
    if (!tiBody && !enBody) return null;

    const msF = f.matchStats && f.matchStats.mapValue && f.matchStats.mapValue.fields;
    const matchStats = msF
      ? {
          h: String(fv(msF, 'h') || ''),
          a: String(fv(msF, 'a') || ''),
          hp: fnum(msF, 'hp'),
          ap: fnum(msF, 'ap'),
          hs: fnum(msF, 'hs'),
          as: fnum(msF, 'as'),
          hot: fnum(msF, 'hot'),
          aot: fnum(msF, 'aot'),
        }
      : null;

    const relVals = f.relatedSources && f.relatedSources.arrayValue && Array.isArray(f.relatedSources.arrayValue.values)
      ? f.relatedSources.arrayValue.values
      : [];
    const relatedSources = relVals
      .map((entry) => {
        const rm = entry && entry.mapValue && entry.mapValue.fields;
        if (!rm) return null;
        const rTag = String(fv(rm, 'tag') || '').trim().toUpperCase();
        const rUrl = safeAttrUrl(fv(rm, 'url'), false);
        return rTag && rUrl ? { tag: rTag, url: rUrl } : null;
      })
      .filter(Boolean);

    const rawStoryBadgeTi = String(fv(f, 'storyBadgeTi') || '').trim();
    const storyTag = String(fv(f, 'storyTag') || '').trim().toUpperCase();
    const storyBadgeTi = rawStoryBadgeTi === '[ህጹጽ]' ? '[ውዑይ]' : rawStoryBadgeTi;

    return {
      id: (doc.name || '').split('/').pop() || Math.random().toString(36).slice(2),
      type,
      sourceType: srcType || (type === 'MATCH' ? 'leon-data' : 'rss'),
      tag,
      src,
      publishedAt: String(fv(f, 'publishedAt') || fv(f, 'createdAt') || fv(f, 'updatedAt') || doc.updateTime || ''),
      createdAt: String(fv(f, 'createdAt') || doc.createTime || ''),
      updatedAt: String(fv(f, 'updatedAt') || doc.updateTime || ''),
      tiTitle,
      enTitle,
      tiBody,
      enBody,
      storyTag,
      storyBadgeTi,
      relatedSources,
      humanEdited: fbool(f, 'humanEdited'),
      modelTag: String(fv(f, 'modelTag') || ''),
      matchStats: matchStats && matchStats.hp !== null && matchStats.ap !== null ? matchStats : null,
      url: safeAttrUrl(fv(f, 'url') || fv(f, 'sourceUrl'), type === 'MATCH' || srcType === 'leon-data'),
    };
  }

  const EXTRA_CLUBS_TI = {
    // La Liga
    deportivo: 'ደፖርቲቮ',
    alaves: 'ኣላቬስ',
    'deportivo alaves': 'ኣላቬስ',
    elche: 'ኤልቸ',
    getafe: 'ጌታፈ',
    levante: 'ለቫንተ',
    celta: 'ሴልታ ቪጎ',
    'celta vigo': 'ሴልታ ቪጎ',
    'celta de vigo': 'ሴልታ ቪጎ',
    'rayo vallecano': 'ራዮ ቫየካኖ',
    malaga: 'ማላጋ',
    osasuna: 'ኦሳሱና',
    mallorca: 'ማዮርካ',
    girona: 'ጂሮና',
    espanyol: 'ኤስፓኞል',
    'las palmas': 'ላስ ፓልማስ',
    leganes: 'ለጋነስ',
    valladolid: 'ቫያዶሊድ',
    'real valladolid': 'ቫያዶሊድ',
    valencia: 'ቫለንስያ',
    sevilla: 'ሰቪያ',
    'real betis': 'ሪያል ቤቲስ',
    betis: 'ሪያል ቤቲስ',
    'athletic club': 'ኣትለቲክ ቢልባኦ',
    'athletic bilbao': 'ኣትለቲክ ቢልባኦ',
    oviedo: 'ኦቭየዶ',
    'real oviedo': 'ኦቭየዶ',
    // Serie A
    genoa: 'ጀኖዋ',
    udinese: 'ኡዲነዘ',
    venezia: 'ቨነዝያ',
    monza: 'ሞንዛ',
    torino: 'ቶሪኖ',
    cagliari: 'ካልያሪ',
    como: 'ኮሞ',
    empoli: 'ኤምፖሊ',
    lecce: 'ለቸ',
    parma: 'ፓርማ',
    verona: 'ቨሮና',
    'hellas verona': 'ቨሮና',
    sassuolo: 'ሳሱዎሎ',
    pisa: 'ፒሳ',
    cremonese: 'ክረሞነዘ',
    spezia: 'ስፐዝያ',
    salernitana: 'ሳለርኒታና',
    frosinone: 'ፍሮሲኖነ',
    // Premier League
    sunderland: 'ሳንደርላንድ',
    'ipswich town': 'ኢፕስዊች ታውን',
    ipswich: 'ኢፕስዊች ታውን',
    leicester: 'ለስተር ሲቲ',
    'leicester city': 'ለስተር ሲቲ',
    southampton: 'ሳውዝሃምፕተን',
    leeds: 'ሊድስ ዩናይትድ',
    'leeds united': 'ሊድስ ዩናይትድ',
    burnley: 'በርንሊ',
    'sheffield united': 'ሸፊልድ ዩናይትድ',
    bournemouth: 'ቦርንማውዝ',
    brentford: 'ብረንትፎርድ',
    fulham: 'ፉልሃም',
    wolves: 'ዎልቭስ',
    wolverhampton: 'ዎልቭስ',
    'west ham': 'ወስት ሃም',
    'west ham united': 'ወስት ሃም',
    'nottingham forest': 'ኖቲንግሃም ፎረስት',
    newcastle: 'ኒውካስል',
    'newcastle united': 'ኒውካስል',
    'aston villa': 'ኣስቶን ቪላ',
  };

  function trClub(name) {
    if (S.lang !== 'ti') return name;
    const raw = String(name || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();
    const norm = raw
      .replace(/\b(?:fc|cf|cd|ud|rcd|rc|sc|ac|afc|bc|sv|tsg|vfb|vfl|sl|1907|1899|1\.)\b/g, ' ')
      .replace(/[^a-z0-9\s-]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    return EXTRA_CLUBS_TI[norm] || CLUBS[norm] || EXTRA_CLUBS_TI[raw.trim()] || CLUBS[raw.trim()] || name;
  }

  function lgCode(comp) {
    const e = LEAGUES[comp];
    return e ? e[0] : comp;
  }

  function lgBadge(comp) {
    const e = LEAGUES[comp];
    if (!e) return '[' + comp + ']';
    return S.lang === 'ti' ? '[' + e[1] + ']' : '[' + e[0] + ']';
  }

  function trStatus(st) {
    const e = STATUS_MAP[st] || STATUS_MAP.SCHEDULED;
    return S.lang === 'ti' ? e[1] : e[0];
  }

  function hhmm(iso) {
    const d = iso ? new Date(iso) : new Date();
    if (Number.isNaN(d.getTime())) return '--:-- GMT';
    return String(d.getUTCHours()).padStart(2, '0') + ':' + String(d.getUTCMinutes()).padStart(2, '0') + ' GMT';
  }

  function localDayTime(iso) {
    const d = iso ? new Date(iso) : null;
    if (!d || Number.isNaN(d.getTime())) return '--';
    const eat = new Date(d.getTime() + 3 * 3600000);
    const mon = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][eat.getUTCMonth()];
    const hh = String(eat.getUTCHours()).padStart(2, '0');
    const mm = String(eat.getUTCMinutes()).padStart(2, '0');
    return mon + ' ' + String(eat.getUTCDate()).padStart(2, '0') + ' ' + hh + ':' + mm;
  }

  function shortDayMon(iso) {
    const d = iso ? new Date(iso) : null;
    if (!d || Number.isNaN(d.getTime())) return '';
    const eat = new Date(d.getTime() + 3 * 3600000);
    const mon = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'][eat.getUTCMonth()];
    return String(eat.getUTCDate()).padStart(2, '0') + ' ' + mon;
  }

  function shortDate(iso) {
    const d = iso ? new Date(iso) : null;
    if (!d || Number.isNaN(d.getTime())) return '';
    return d.toISOString().slice(0, 10) + ' ' + hhmm(iso);
  }

  function shareText(text, btnEl) {
    const brandHead = S.lang === 'ti' ? 'ፊስካ ስፖርት | FISKA SPORT' : 'FISKA SPORT | ፊስካ ስፖርት';
    const raw = String(text || '').trim();
    const payload = (raw.startsWith('ፊስካ ስፖርት') || raw.startsWith('FISKA SPORT') ? raw : brandHead + '\n' + raw) + '\n' + SITE_URL + '/';
    if (window.LeonFootballAndroid && typeof window.LeonFootballAndroid.shareText === 'function') {
      window.LeonFootballAndroid.shareText('ፊስካ ስፖርት | FISKA SPORT', payload);
      return;
    }
    if (navigator.share) {
      navigator.share({ title: 'ፊስካ ስፖርት | FISKA SPORT', text: payload, url: SITE_URL + '/' }).catch(() => {});
      return;
    }
    const flash = (lbl) => {
      if (!btnEl) return;
      const orig = btnEl.textContent;
      btnEl.textContent = lbl;
      setTimeout(() => {
        btnEl.textContent = orig;
      }, 1500);
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(payload).then(() => flash('[COPIED]')).catch(() => {
        window.open('https://wa.me/?text=' + encodeURIComponent(payload), '_blank', 'noopener,noreferrer');
      });
    } else {
      window.open('https://wa.me/?text=' + encodeURIComponent(payload), '_blank', 'noopener,noreferrer');
    }
  }

  function esc(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function renderLeagueBar(matches) {
    const bar = $('lgBar');
    const present = new Set(matches.map((m) => m.comp));
    const ordered = LG_ORDER.filter((c) => present.has(c)).concat(
      [...present].filter((c) => !LG_ORDER.includes(c)).sort()
    );
    if (S.league !== 'ALL' && !present.has(S.league)) S.league = 'ALL';
    if (!ordered.length) {
      bar.classList.add('hide');
      bar.innerHTML = '';
      return;
    }
    bar.classList.remove('hide');
    bar.innerHTML =
      '<button class="lg-btn' + (S.league === 'ALL' ? ' on' : '') + '" data-lg="ALL" type="button">ALL</button>' +
      ordered
        .map(
          (c) =>
            '<button class="lg-btn' + (S.league === c ? ' on' : '') + '" data-lg="' + esc(c) + '" type="button">' +
            esc(lgCode(c)) +
            '</button>'
        )
        .join('');
  }

  function normTeamKey(name) {
    return String(name || '')
      .toLowerCase()
      .replace(/\b(?:fc|cf|sc|ac|afc|bc|sv|tsg|vfb|vfl|sl|1\.)\b/g, ' ')
      .replace(/[^a-z0-9\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function findTableRow(comp, teamName) {
    const rows = S.tables && S.tables.leagues && S.tables.leagues[comp];
    if (!Array.isArray(rows)) return null;
    const key = normTeamKey(teamName);
    return rows.find((r) => normTeamKey(r.team) === key || (key && normTeamKey(r.team).includes(key))) || null;
  }

  function renderFormChips(formStr) {
    const s = String(formStr || '').toUpperCase().replace(/[^WDL]/g, '').slice(-5);
    if (!s) return '<span class="sb-st">-</span>';
    return (
      '<span class="fm-seq">' +
      s
        .split('')
        .map((c) => '<span class="fm-' + c.toLowerCase() + '">' + c + '</span>')
        .join('') +
      '</span>'
    );
  }

  function renderMatchTimeline(events) {
    if (!Array.isArray(events) || !events.length) return '';
    const items = events
      .map((ev) => {
        const sideCls = ev.team === 'h' ? 'mc-ev-h' : ev.team === 'a' ? 'mc-ev-a' : '';
        if (ev.kind === 'RC') {
          return (
            '<span class="mc-ev-it">' +
            '<span class="mc-ev-rc">RC</span>' +
            '<span class="mc-ev-min">' + ev.min + "'</span>" +
            '<span class="' + sideCls + '">' + esc(ev.player) + '</span>' +
            '</span>'
          );
        }
        const tag = ev.pen ? ' (P)' : ev.og ? ' (OG)' : '';
        const asHtml = ev.assist ? ' <span class="mc-ev-as">(' + esc(ev.assist) + ')</span>' : '';
        return (
          '<span class="mc-ev-it">' +
          '<span class="mc-ev-min">' + ev.min + "'</span>" +
          '<span class="' + sideCls + '">' + esc(ev.player) + tag + '</span>' +
          asHtml +
          '</span>'
        );
      })
      .join('');
    return '<div class="mc-ev">' + items + '</div>';
  }

  function renderMatchDrawer(m, isRes) {
    const ti = S.lang === 'ti';
    const d = m.detail;
    const st = m.stats || (d && d.stats) || null;
    const evs = (Array.isArray(m.events) && m.events.length ? m.events : d && d.events) || [];
    if (isRes && (d || st || evs.length)) {
      const metrics = [];
      const addMetric = (lbl, hv, av, hText, aText) => {
        if (typeof hv !== 'number' || typeof av !== 'number') return;
        metrics.push([lbl, hv, av, hText !== undefined ? hText : String(hv), aText !== undefined ? aText : String(av)]);
      };
      const poss = (st && st.poss) || (d ? [d.hp, d.ap] : null);
      const shots = (st && st.shots) || (d ? [d.hs, d.as] : null);
      const sot = (st && st.sot) || (d ? [d.hot, d.aot] : null);
      const passes = st && st.passes ? st.passes : null;
      const passAcc = st && st.passAcc ? st.passAcc : null;
      const corners = (st && st.corners) || (d ? [d.hc, d.ac] : null);
      const fouls = st && st.fouls ? st.fouls : null;
      const saves = (st && st.saves) || (d ? [d.hsv, d.asv] : null);

      if (poss) addMetric(ti ? 'ዋንነት ኩዕሶ' : 'POSSESSION', poss[0], poss[1], poss[0] + '%', poss[1] + '%');
      if (shots) addMetric(ti ? 'ፈተነታት' : 'SHOTS', shots[0], shots[1]);
      if (sot) addMetric(ti ? 'ናብ ሸቶ ዝቐንዑ' : 'ON TARGET', sot[0], sot[1]);
      if (passes) {
        const hPassTxt = passAcc ? passes[0] + ' (' + passAcc[0] + '%)' : String(passes[0]);
        const aPassTxt = passAcc ? passes[1] + ' (' + passAcc[1] + '%)' : String(passes[1]);
        addMetric(ti ? 'ቅብብል ኩዕሶ' : 'PASSES', passes[0], passes[1], hPassTxt, aPassTxt);
      }
      if (corners) addMetric(ti ? 'ኩርናዕ' : 'CORNERS', corners[0], corners[1]);
      if (fouls) addMetric(ti ? 'ጥሕሰት' : 'FOULS', fouls[0], fouls[1]);
      if (saves) addMetric(ti ? 'ምድሓን ሸቶ' : 'SAVES', saves[0], saves[1]);

      const barsHtml = metrics
        .map(([lbl, hv, av, hText, aText]) => {
          const tot = hv + av;
          const hpct = tot > 0 ? Math.round((hv / tot) * 100) : 50;
          const apct = tot > 0 ? 100 - hpct : 50;
          return (
            '<div class="mc-bar-row">' +
            '<span class="mc-v r">' + esc(hText) + '</span>' +
            '<div class="mc-tr l"><div class="mc-fh" style="width:' + hpct + '%"></div></div>' +
            '<span class="mc-lbl">' + esc(lbl) + '</span>' +
            '<div class="mc-tr"><div class="mc-fa" style="width:' + apct + '%"></div></div>' +
            '<span class="mc-v">' + esc(aText) + '</span>' +
            '</div>'
          );
        })
        .join('');
      const hasXi = d && ((d.hXI && d.hXI.length) || (d.aXI && d.aXI.length));
      const xiHtml = hasXi
        ? '<div class="mc-xi">' +
          '<div><span class="mc-xi-team">' + esc(trClub(m.home)) + (d.hForm ? ' [' + esc(d.hForm) + ']' : '') + ':</span> ' +
          '<span class="mc-xi-list">' + esc((d.hXI || []).join(' · ')) + '</span></div>' +
          '<div><span class="mc-xi-team a">' + esc(trClub(m.away)) + (d.aForm ? ' [' + esc(d.aForm) + ']' : '') + ':</span> ' +
          '<span class="mc-xi-list">' + esc((d.aXI || []).join(' · ')) + '</span></div>' +
          '</div>'
        : '';
      return (
        '<div class="mc-box">' +
        '<div class="mc-hd"><span>' + esc(trClub(m.home)) + ' ' + m.homeScore + ' - ' + m.awayScore + ' ' + esc(trClub(m.away)) + '</span>' +
        '<span class="sb-st">' + esc(lgBadge(m.comp)) + (m.matchday ? ' · MD ' + m.matchday : '') + '</span></div>' +
        renderMatchTimeline(evs) +
        (barsHtml ? '<div class="mc-bars">' + barsHtml + '</div>' : '') +
        xiHtml +
        '</div>'
      );
    }

    const hRow = findTableRow(m.comp, m.home);
    const aRow = findTableRow(m.comp, m.away);
    if (hRow || aRow) {
      const card = (name, row) => {
        if (!row) {
          return '<div class="mc-pre-card"><div class="mc-pre-t">' + esc(trClub(name)) + '</div><div class="mc-pre-meta">MD ' + (m.matchday || '-') + '</div></div>';
        }
        const gdStr = row.gd > 0 ? '+' + row.gd : String(row.gd);
        return (
          '<div class="mc-pre-card">' +
          '<div class="mc-pre-t">#' + row.pos + ' ' + esc(trClub(name)) + '</div>' +
          '<div class="mc-pre-meta"><span>' + row.pts + ' PTS</span><span>GD ' + gdStr + '</span><span>' + row.w + 'W-' + row.d + 'D-' + row.l + 'L</span>' + renderFormChips(row.form) + '</div>' +
          '</div>'
        );
      };
      return (
        '<div class="mc-box">' +
        '<div class="mc-hd"><span>' + esc(lgBadge(m.comp)) + (m.matchday ? ' · MD ' + m.matchday : '') + '</span>' +
        '<span class="sb-st">' + esc(localDayTime(m.utcDate)) + '</span></div>' +
        '<div class="mc-pre">' + card(m.home, hRow) + card(m.away, aRow) + '</div>' +
        '</div>'
      );
    }

    const htText =
      isRes && typeof m.htHome === 'number' && typeof m.htAway === 'number'
        ? (ti ? '1ይ እብረ ' : 'HT ') + m.htHome + '-' + m.htAway
        : '';
    return (
      '<div class="mc-box">' +
      '<div class="mc-hd"><span>' + esc(trClub(m.home)) + ' vs ' + esc(trClub(m.away)) + '</span>' +
      '<span class="sb-st">' + esc(lgBadge(m.comp)) + (m.matchday ? ' · MD ' + m.matchday : '') + (htText ? ' · ' + esc(htText) : '') + ' · ' + esc(localDayTime(m.utcDate)) + '</span></div>' +
      (S.tablesLoading ? '<div class="sb-st">LOADING TABLE FORM...</div>' : '') +
      '</div>'
    );
  }

  const ACTIVE_RESULTS_LEAGUES = new Set(['PL', 'PD', 'SA']);

  const ABBR_GLOSSARY_TI = [
    ['G', 'ሸቶታት'],
    ['A', 'ሓገዝ ንሸቶ'],
    ['MIN', 'ዝተጻወቶ ደቓይቕ'],
    ['xG', 'ዝተጸበየ ሸቶ'],
    ['xA', 'ዝተጸበየ ሓገዝ ንሸቶ'],
    ['CS', 'ንጹህ መርበብ / ሸቶ ዘይተቐበለ'],
    ['SV', 'ምድሓን ሸቶ'],
    ['YC', 'ብጫ ካርድ'],
    ['RC', 'ቀይሕ ካርድ'],
    ['MP', 'ግጥማት'],
    ['GD', 'ጸብለልታ ሸቶ'],
    ['PTS', 'ነጥቢ'],
    ['%own', 'ሚእታዊት ዋንነት ተጻዋታይ ኣብ Fantasy Premier League (FPL)'],
    ['FORM', 'ኣብ ዝሓለፉ 30 መዓልታት ዝረኸቦ ማእከላይ ነጥቢ'],
  ];

  const ABBR_GLOSSARY_EN = [
    ['G', 'Goals scored'],
    ['A', 'Assists'],
    ['MIN', 'Minutes played'],
    ['xG', 'Expected Goals'],
    ['xA', 'Expected Assists'],
    ['CS', 'Clean Sheets (0 goals conceded)'],
    ['SV', 'Goalkeeper Saves'],
    ['YC', 'Yellow Cards'],
    ['RC', 'Red Cards'],
    ['MP', 'Matches Played'],
    ['GD', 'Goal Difference'],
    ['PTS', 'Points'],
    ['%own', 'Share of Fantasy Premier League (FPL) managers who own the player'],
    ['FORM', 'Avg FPL points per match over last 30 days'],
  ];

  function renderAbbrGlossaryHtml(ti) {
    const title = ti ? 'መግለጺ ኣሕጽሮተ-ቃላት (G, A, MIN, xG, xA, FORM...)' : 'Abbreviations Key (G, A, MIN, xG, xA, FORM...)';
    const list = ti ? ABBR_GLOSSARY_TI : ABBR_GLOSSARY_EN;
    return (
      '<details class="abbr-gloss">' +
      '<summary>' + esc(title) + '</summary>' +
      '<div class="abbr-grid">' +
      list.map(
        ([k, v]) => '<div class="abbr-item"><b>' + esc(k) + '</b><span>' + esc(v) + '</span></div>'
      ).join('') +
      '</div></details>'
    );
  }

  function renderScoreboard(mode) {
    const rawAll = mode === 'RESULTS' ? S.scoreboard.results : S.scoreboard.fixtures;
    const all = (Array.isArray(rawAll) ? rawAll : []).filter((m) => ACTIVE_RESULTS_LEAGUES.has(String(m?.comp || '').toUpperCase()));
    renderLeagueBar(all);
    const q = String(S.sbQuery || '').trim().toLowerCase();
    const byLg = S.league === 'ALL' ? all : all.filter((m) => m.comp === S.league);
    const list = q
      ? byLg.filter((m) => {
          const hay = (String(m.home || '') + ' ' + String(m.away || '') + ' ' + trClub(m.home) + ' ' + trClub(m.away)).toLowerCase();
          return hay.includes(q);
        })
      : byLg;
    if ($('meta')) $('meta').textContent = '';

    const ti = S.lang === 'ti';
    const searchHtml =
      '<div class="pl-ctl"><input id="sbSearch" class="pl-search" type="search" autocomplete="off" placeholder="' +
      esc(ti ? 'ጋንታ ድለ (ብትግርኛ ወይ እንግሊዝ)...' : 'Filter matches by club...') +
      '" value="' + esc(S.sbQuery) + '"></div>';

    if (!list.length) {
      $('wire').innerHTML =
        searchHtml +
        '<div class="empty">' + (q ? (ti ? 'ዝተረኽበ ጸወታ የለን' : 'No matching fixtures/results') : 'NO ' + mode + ' AVAILABLE YET — RUN SYNC TO REFRESH FROM FOOTBALL-DATA.ORG') + '</div>';
      return;
    }

    const isRes = mode === 'RESULTS';
    const htLabel = S.lang === 'ti' ? '1ይ እብረ' : 'HT';
    const rows = list
      .map((m, idx) => {
        const mKey = mode + ':' + (m.id || idx);
        const isOpen = S.openMatch === mKey;
        const live = m.status === 'IN_PLAY' || m.status === 'PAUSED';
        const hasScore = typeof m.homeScore === 'number' && typeof m.awayScore === 'number';
        const scoreCell = hasScore ? m.homeScore + ' - ' + m.awayScore : isRes ? '-' : hhmm(m.utcDate);
        const stText = isRes
          ? trStatus('FINISHED') + ' · ' + localDayTime(m.utcDate).slice(0, 6)
          : live
            ? trStatus(m.status)
            : localDayTime(m.utcDate);
        const htText =
          isRes && typeof m.htHome === 'number' && typeof m.htAway === 'number'
            ? htLabel + ' ' + m.htHome + '-' + m.htAway
            : m.matchday
              ? 'MD ' + m.matchday
              : '';
        const shareLine =
          lgBadge(m.comp) + ' ' + trClub(m.home) + ' ' + scoreCell + ' ' + trClub(m.away) +
          (htText ? ' (' + htText + ')' : '');
        const hasRichStats = isRes && Boolean(m.detail || m.stats || (m.events && m.events.length));
        const statCue = hasRichStats ? '<span class="sb-stat-cue">[STATS]</span>' : '';
        const mainRow =
          '<tr class="sb-row' + (isOpen ? ' open' : '') + '" data-mkey="' + esc(mKey) + '">' +
          '<td class="sb-comp"><span class="sb-exp">' + (isOpen ? '[-]' : '[+]') + '</span>' + esc(lgBadge(m.comp)) + statCue + '</td>' +
          '<td class="sb-st' + (live ? ' live' : '') + '">' + esc(stText) + '</td>' +
          '<td class="sb-tm sb-home">' + esc(trClub(m.home)) + '</td>' +
          '<td class="sb-sc' + (!hasScore ? ' vs' : '') + '">' + esc(scoreCell) + '</td>' +
          '<td class="sb-tm">' + esc(trClub(m.away)) + '</td>' +
          '<td class="sb-ht">' + esc(htText) + '</td>' +
          '<td><button class="sb-shr" type="button" data-sbshr="' + esc(shareLine) + '">' + (ti ? 'ኣካፍል' : 'Share') + '</button></td>' +
          '</tr>';
        if (!isOpen) return mainRow;
        return mainRow + '<tr class="mc-row"><td colspan="7">' + renderMatchDrawer(m, isRes) + '</td></tr>';
      })
      .join('');

    $('wire').innerHTML =
      searchHtml +
      '<div class="sb-wrap"><table class="sb-tbl">' +
      '<thead><tr><th>COMP</th><th>' + (isRes ? 'STATUS' : 'TIME') + '</th><th class="sb-home">HOME</th><th class="sb-sc">' + (isRes ? 'SCORE' : 'KO') + '</th><th>AWAY</th><th class="sb-ht">' + (isRes ? 'HT' : 'ROUND') + '</th><th></th></tr></thead>' +
      '<tbody>' + rows + '</tbody></table></div>';
  }

  function renderTables() {
    $('lgBar').classList.add('hide');
    if (S.tablesLoading && !S.tables) {
      $('meta').textContent = 'LOADING TABLES...';
      $('wire').innerHTML = '<div class="empty">LOADING LEAGUE TABLES...</div>';
      return;
    }
    const lgMap = (S.tables && S.tables.leagues) || {};
    const avail = LG_ORDER.filter((c) => Array.isArray(lgMap[c]) && lgMap[c].length > 0);
    if (!avail.length) {
      $('meta').textContent = 'TABLES';
      $('wire').innerHTML = '<div class="empty">LEAGUE TABLES NOT SYNCED YET — RUN SYNC TO POPULATE</div>';
      return;
    }
    if (!avail.includes(S.tblLeague)) S.tblLeague = avail[0];
    const allRows = lgMap[S.tblLeague] || [];
    const qTbl = String(S.tblQuery || '').trim().toLowerCase();
    const rows = qTbl
      ? allRows.filter((r) => (String(r.team || '') + ' ' + trClub(r.team)).toLowerCase().includes(qTbl))
      : allRows;
    const totalTeams = allRows.length;
    const isUcl = S.tblLeague === 'CL';
    const topCut = isUcl ? 8 : 4;
    const relStart = isUcl ? 999 : totalTeams >= 20 ? 18 : Math.max(16, totalTeams - 2);
    const lgLabel = lgBadge(S.tblLeague);
    const ti = S.lang === 'ti';

    const subBar =
      '<div class="pl-sub">' +
      avail
        .map(
          (c) =>
            '<button class="pl-tab' + (S.tblLeague === c ? ' on' : '') + '" data-tbllg="' + esc(c) + '" type="button">' +
            esc(lgCode(c)) +
            '</button>'
        )
        .join('') +
      '</div>' +
      '<div class="pl-ctl"><input id="tblSearch" class="pl-search" type="search" autocomplete="off" placeholder="' +
      esc(ti ? 'ክለብ ድለ...' : 'Filter clubs in table...') +
      '" value="' + esc(S.tblQuery) + '"></div>';

    const shareSummary =
      lgLabel + ' TOP 6:\n' +
      rows
        .slice(0, 6)
        .map((r) => r.pos + '. ' + trClub(r.team) + ' — ' + r.pts + ' pts (GD ' + (r.gd > 0 ? '+' + r.gd : r.gd) + ')')
        .join('\n');

    const bodyHtml = rows
      .map((r) => {
        const zCls = r.pos <= topCut ? ' tbl-top4' : r.pos >= relStart ? ' tbl-rel' : '';
        const gdStr = r.gd > 0 ? '+' + r.gd : String(r.gd);
        return (
          '<tr>' +
          '<td class="sb-st' + zCls + '">' + r.pos + '</td>' +
          '<td class="sb-tm">' + esc(trClub(r.team)) + '</td>' +
          '<td class="pl-num sb-st">' + r.p + '</td>' +
          '<td class="pl-num">' + r.w + '</td>' +
          '<td class="pl-num sb-st">' + r.d + '</td>' +
          '<td class="pl-num sb-st">' + r.l + '</td>' +
          '<td class="pl-num">' + esc(gdStr) + '</td>' +
          '<td class="pl-num pl-hi">' + r.pts + '</td>' +
          '</tr>'
        );
      })
      .join('');

    $('meta').textContent = rows.length + ' CLUBS · ' + lgCode(S.tblLeague);
    $('wire').innerHTML =
      subBar +
      '<div class="sb-wrap"><table class="sb-tbl">' +
      '<thead><tr><th>#</th><th>' + (ti ? 'ክለብ' : 'CLUB') + '</th><th class="pl-num" title="ግጥማት">MP</th><th class="pl-num" title="ዓወት">W</th><th class="pl-num" title="ማዕረ">D</th><th class="pl-num" title="ስዕረት">L</th><th class="pl-num" title="ጸብለልታ ሸቶ">GD</th><th class="pl-num" title="ነጥቢ">PTS</th></tr></thead>' +
      '<tbody>' + bodyHtml + '</tbody></table></div>' +
      renderAbbrGlossaryHtml(ti) +
      '<div class="pl-foot">' +
      '<button class="shr" type="button" data-sbshr="' + esc(shareSummary) + '">' + (ti ? 'ኣካፍል' : 'Share') + '</button>' +
      '<span>SOURCE: <a href="' + FD_SITE + '" target="_blank" rel="noopener noreferrer">FOOTBALL-DATA.ORG</a>' +
      (S.tables.updatedAt ? ' · ' + esc(shortDate(S.tables.updatedAt)) : '') +
      '</span></div>';
  }

  function hasGeez(str) {
    return /[\u1200-\u135A]/.test(String(str || ''));
  }

  function formatBodyHtml(text, allowLead, useEn) {
    const s = String(text || '')
      .replace(/[።፡]*።[።፡]*/g, '።')
      .replace(/፡{2,}/g, '፡')
      .replace(/\s+([።፣፤፡])/g, '$1')
      .trim();
    if (!allowLead) return esc(s);
    const sep = useEn ? ': ' : '፡ ';
    const idx = s.indexOf(sep);
    if (idx >= 6 && idx <= 120) {
      return (
        '<span class="lead">' +
        esc(s.slice(0, idx + 1)) +
        '</span> ' +
        esc(s.slice(idx + sep.length))
      );
    }
    return esc(s);
  }

  function renderStatBar(ms, useEn) {
    if (!ms || typeof ms.hp !== 'number' || typeof ms.ap !== 'number') return '';
    const filled = Math.max(0, Math.min(10, Math.round(ms.hp / 10)));
    const barHtml =
      '<span class="sb-on">' + '█'.repeat(filled) + '</span><span class="sb-off">' + '░'.repeat(10 - filled) + '</span>';
    const possLbl = useEn ? 'POSS' : 'ዋንነት';
    const shotLbl = useEn ? 'SHOT' : 'ፈተነ';
    const onLbl = useEn ? 'ON' : 'መርበብ';
    const hTag = ms.h ? esc(trClub(ms.h)) + ' ' : '';
    const aTag = ms.a ? ' ' + esc(trClub(ms.a)) : '';
    const hasShots = typeof ms.hs === 'number' && typeof ms.as === 'number';
    const shotRow = hasShots
      ? '<div><span class="sb-k">' + shotLbl + '</span> <span class="sb-hi">' + ms.hs + '</span> (' + (ms.hot ?? 0) + ' ' + onLbl + ') · <span class="sb-hi">' + ms.as + '</span> (' + (ms.aot ?? 0) + ' ' + onLbl + ')</div>'
      : '';
    return (
      '<div class="stat-bar">' +
      '<div><span class="sb-k">' + possLbl + '</span> ' + hTag + '<span class="sb-hi">' + ms.hp + '%</span> [' + barHtml + '] <span class="sb-hi">' + ms.ap + '%</span>' + aTag + '</div>' +
      shotRow +
      '</div>'
    );
  }

  function renderGlossary() {
    const panel = $('glossPanel');
    const btn = $('btnGloss');
    if (!panel || !btn) return;
    btn.classList.toggle('on', S.glossOpen);
    btn.setAttribute('aria-expanded', S.glossOpen ? 'true' : 'false');
    if (!S.glossOpen) {
      panel.classList.add('hide');
      return;
    }
    panel.classList.remove('hide');
    const title = S.lang === 'ti' ? 'መዝገበ ቃላት ኩዕሶ እግሪ (TI / EN)' : 'FOOTBALL & ANALYTICS GLOSSARY (EN / TI)';
    panel.innerHTML =
      '<div class="gloss-hd"><span>' + title + '</span><button class="btn" type="button" id="glossClose">[X]</button></div>' +
      '<div class="gloss-grid">' +
      GLOSSARY.map(
        (g) =>
          '<div class="gloss-row"><div><span class="gloss-t">' + esc(g[0]) + '</span><span class="gloss-ti">' + esc(g[1]) + '</span></div>' +
          '<div class="gloss-d">' + esc(g[2]) + '</div></div>'
      ).join('') +
      '</div>';
    const closeBtn = $('glossClose');
    if (closeBtn) {
      closeBtn.addEventListener('click', () => {
        S.glossOpen = false;
        renderGlossary();
      });
    }
  }

  function orderAllFeedItems(items) {
    const byNewest = (a, b) => new Date(b.publishedAt || 0).getTime() - new Date(a.publishedAt || 0).getTime();
    const news = [];
    const formulas = [];
    for (const it of items) {
      if (it.type === 'MATCH' || it.sourceType === 'leon-data') formulas.push(it);
      else news.push(it);
    }
    news.sort(byNewest);
    formulas.sort(byNewest);
    // Keep latest breaking NEWS right at the top: interleave 2 NEWS : 1 MATCH/STAT
    const out = [];
    let ni = 0;
    let fi = 0;
    while (ni < news.length || fi < formulas.length) {
      if (ni < news.length) out.push(news[ni++]);
      if (ni < news.length) out.push(news[ni++]);
      if (fi < formulas.length) out.push(formulas[fi++]);
    }
    return out;
  }

  let hideArmTimer = null;
  let savedFlashTimer = null;

  function isAdminActive() {
    return Boolean(S.adminKey);
  }

  function clearFeedCache() {
    try {
      localStorage.removeItem(CACHE_KEY);
    } catch (_) {}
  }

  function autoSizeTextarea(el) {
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = Math.max(84, el.scrollHeight + 2) + 'px';
  }

  function renderAdminBar() {
    const bar = $('adminBar');
    if (!bar) return;
    if (!S.adminPrompt && !S.adminKey) {
      bar.classList.add('hide');
      bar.innerHTML = '';
      return;
    }
    bar.classList.remove('hide');
    const msgHtml = S.adminMsg
      ? '<span class="adm-msg' + (S.adminMsgKind ? ' ' + S.adminMsgKind : '') + '">' + esc(S.adminMsg) + '</span>'
      : '';

    if (!S.adminKey) {
      bar.innerHTML =
        '<div class="adm-grp">' +
        '<span class="adm-dot">[ADMIN UNLOCK]</span>' +
        '<input id="admKeyIn" class="adm-in" type="password" autocomplete="off" placeholder="Enter ADMIN_API_KEY...">' +
        '<button id="admUnlockBtn" class="adm-btn pri" type="button"' + (S.adminBusy ? ' disabled' : '') + '>' +
        (S.adminBusy ? '[CHECKING...]' : '[UNLOCK]') +
        '</button>' +
        '<button id="admCancelBtn" class="adm-btn" type="button">[CANCEL]</button>' +
        '</div>' +
        msgHtml;
      return;
    }

    const cntTxt = typeof S.dpoCount === 'number' ? ' (' + S.dpoCount + ')' : '';
    const totalCards = S.items.length;
    const editedCards = S.items.filter((x) => x.humanEdited).length;
    const uneditedCards = Math.max(0, totalCards - editedCards);
    bar.innerHTML =
      '<div class="adm-grp">' +
      '<span class="adm-dot">● ADMIN</span>' +
      '<span class="adm-msg">EDITED ' + editedCards + '/' + totalCards + ' · UNEDITED ' + uneditedCards + '</span>' +
      '<button id="admUneditedBtn" class="adm-btn' + (S.adminUneditedFirst ? ' pri' : '') + '" type="button">' +
      (S.adminUneditedFirst ? '[UNEDITED FIRST ✓]' : '[UNEDITED FIRST]') +
      '</button>' +
      '<button id="admExportBtn" class="adm-btn pri" type="button"' + (S.adminBusy ? ' disabled' : '') + '>' +
      '[EXPORT DPO JSONL' + cntTxt + ']' +
      '</button>' +
      '<button id="admLockBtn" class="adm-btn dng" type="button">[LOCK ADMIN]</button>' +
      '</div>' +
      msgHtml;
  }

  async function fetchAdminDpoCount() {
    if (!S.adminKey) return;
    try {
      const resp = await fetch(ADMIN_API_BASE + '/export-dpo?countOnly=1', {
        method: 'GET',
        headers: { Authorization: 'Bearer ' + S.adminKey },
        cache: 'no-store',
      });
      if (resp.status === 401) {
        S.adminMsg = 'KEY EXPIRED/INVALID (401) — RE-UNLOCK';
        S.adminMsgKind = 'err';
        renderAdminBar();
        return;
      }
      if (resp.ok) {
        const data = await resp.json();
        if (typeof data.count === 'number') {
          S.dpoCount = data.count;
          renderAdminBar();
        }
      }
    } catch (_) {}
  }

  async function unlockAdminWithKey(rawKey) {
    const key = String(rawKey || '').trim();
    if (!key) {
      S.adminMsg = 'ENTER ADMIN_API_KEY';
      S.adminMsgKind = 'err';
      renderAdminBar();
      return;
    }
    S.adminBusy = true;
    S.adminMsg = '';
    S.adminMsgKind = '';
    renderAdminBar();
    try {
      const resp = await fetch(ADMIN_API_BASE + '/export-dpo?countOnly=1', {
        method: 'GET',
        headers: { Authorization: 'Bearer ' + key },
        cache: 'no-store',
      });
      if (resp.status === 401) {
        S.adminBusy = false;
        S.adminMsg = 'INVALID ADMIN KEY (401)';
        S.adminMsgKind = 'err';
        renderAdminBar();
        return;
      }
      if (!resp.ok) {
        const errBody = await resp.json().catch(() => ({}));
        S.adminBusy = false;
        S.adminMsg = errBody.error || 'AUTH CHECK FAILED (' + resp.status + ')';
        S.adminMsgKind = 'err';
        renderAdminBar();
        return;
      }
      const data = await resp.json();
      S.adminKey = key;
      S.adminPrompt = false;
      S.adminBusy = false;
      S.dpoCount = typeof data.count === 'number' ? data.count : 0;
      S.adminMsg = 'UNLOCKED ✓';
      S.adminMsgKind = 'ok';
      try {
        localStorage.setItem(ADMIN_KEY_STORE, key);
      } catch (_) {}
      renderAdminBar();
      render();
      setTimeout(() => {
        if (S.adminMsg === 'UNLOCKED ✓') {
          S.adminMsg = '';
          renderAdminBar();
        }
      }, 2200);
    } catch (err) {
      S.adminBusy = false;
      S.adminMsg = 'NETWORK ERROR: ' + (err && err.message ? err.message : 'CHECK WORKER');
      S.adminMsgKind = 'err';
      renderAdminBar();
    }
  }

  function lockAdmin() {
    try {
      localStorage.removeItem(ADMIN_KEY_STORE);
    } catch (_) {}
    S.adminKey = '';
    S.adminPrompt = false;
    S.adminMsg = '';
    S.adminMsgKind = '';
    S.dpoCount = null;
    S.editId = '';
    S.editErr = '';
    S.hideArmId = '';
    renderAdminBar();
    render();
  }

  async function exportAdminDpo() {
    if (!S.adminKey || S.adminBusy) return;
    S.adminBusy = true;
    S.adminMsg = 'EXPORTING...';
    S.adminMsgKind = '';
    renderAdminBar();
    try {
      const resp = await fetch(ADMIN_API_BASE + '/export-dpo', {
        method: 'GET',
        headers: { Authorization: 'Bearer ' + S.adminKey },
        cache: 'no-store',
      });
      if (!resp.ok) {
        const errBody = await resp.json().catch(() => ({}));
        S.adminBusy = false;
        S.adminMsg = errBody.error || 'EXPORT FAILED (' + resp.status + ')';
        S.adminMsgKind = 'err';
        renderAdminBar();
        return;
      }
      const countHdr = Number(resp.headers.get('X-Dpo-Count'));
      const text = await resp.text();
      const lineCount = Number.isFinite(countHdr) ? countHdr : text.trim() ? text.trim().split('\n').length : 0;
      S.dpoCount = lineCount;
      const blob = new Blob([text], { type: 'application/x-ndjson;charset=utf-8' });
      const dlUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = dlUrl;
      a.download = 'dpo_pairs_v6.jsonl';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(dlUrl), 1500);
      S.adminBusy = false;
      S.adminMsg = 'EXPORTED ' + lineCount + ' PAIRS ✓';
      S.adminMsgKind = 'ok';
      renderAdminBar();
    } catch (err) {
      S.adminBusy = false;
      S.adminMsg = 'EXPORT ERROR: ' + (err && err.message ? err.message : 'FAILED');
      S.adminMsgKind = 'err';
      renderAdminBar();
    }
  }

  function openInlineEditor(articleId) {
    const it = S.items.find((x) => x.id === articleId);
    if (!it) return;
    if (S.editId === articleId) {
      S.editId = '';
      S.editErr = '';
      renderArticles();
      return;
    }
    S.editId = articleId;
    S.editTitle = it.tiTitle || '';
    S.editBody = it.tiBody || '';
    S.editTag = '';
    S.editErr = '';
    S.editBusy = false;
    S.hideArmId = '';
    renderArticles();
    const ta = $('admEditBody');
    if (ta) {
      autoSizeTextarea(ta);
      ta.focus();
    }
  }

  async function saveInlineEdit(articleId) {
    if (!S.adminKey || S.editBusy) return;
    const it = S.items.find((x) => x.id === articleId);
    if (!it) return;
    const tiTitle = String(S.editTitle || '').trim();
    const tiBody = String(S.editBody || '').trim();
    if (!tiBody) {
      S.editErr = 'Tigrigna body cannot be empty.';
      renderArticles();
      return;
    }
    S.editBusy = true;
    S.editErr = '';
    renderArticles();
    try {
      const resp = await fetch(ADMIN_API_BASE + '/edit-article', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer ' + S.adminKey,
        },
        body: JSON.stringify({
          articleId,
          tiTitle,
          tiBody,
          errorTag: S.editTag || '',
        }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok || !data.ok) {
        S.editBusy = false;
        S.editErr = data.error || 'Save failed (HTTP ' + resp.status + ')';
        renderArticles();
        return;
      }
      it.tiBody = tiBody;
      if (tiTitle) it.tiTitle = tiTitle;
      it.humanEdited = true;
      clearFeedCache();
      if (!data.preservedOriginalRejected && typeof S.dpoCount === 'number') {
        S.dpoCount += 1;
      }
      S.editBusy = false;
      S.editId = '';
      S.editErr = '';
      S.savedFlashId = articleId;
      if (savedFlashTimer) clearTimeout(savedFlashTimer);
      savedFlashTimer = setTimeout(() => {
        if (S.savedFlashId === articleId) {
          S.savedFlashId = '';
          renderArticles();
        }
      }, 2600);
      renderAdminBar();
      renderArticles();
    } catch (err) {
      S.editBusy = false;
      S.editErr = 'Network error: ' + (err && err.message ? err.message : 'failed');
      renderArticles();
    }
  }

  async function hideArticleAdmin(articleId) {
    if (!S.adminKey) return;
    if (S.hideArmId !== articleId) {
      S.hideArmId = articleId;
      if (hideArmTimer) clearTimeout(hideArmTimer);
      hideArmTimer = setTimeout(() => {
        if (S.hideArmId === articleId) {
          S.hideArmId = '';
          renderArticles();
        }
      }, 4500);
      renderArticles();
      return;
    }
    if (hideArmTimer) clearTimeout(hideArmTimer);
    S.hideArmId = '';
    try {
      const resp = await fetch(ADMIN_API_BASE + '/hide-article', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer ' + S.adminKey,
        },
        body: JSON.stringify({ articleId, reason: 'admin_hidden' }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok || !data.ok) {
        S.adminMsg = data.error || 'HIDE FAILED (' + resp.status + ')';
        S.adminMsgKind = 'err';
        renderAdminBar();
        return;
      }
      S.items = S.items.filter((x) => x.id !== articleId);
      if (S.editId === articleId) S.editId = '';
      clearFeedCache();
      S.adminMsg = 'ARTICLE HIDDEN ✓';
      S.adminMsgKind = 'ok';
      renderAdminBar();
      renderArticles();
      setTimeout(() => {
        if (S.adminMsg === 'ARTICLE HIDDEN ✓') {
          S.adminMsg = '';
          renderAdminBar();
        }
      }, 2200);
    } catch (err) {
      S.adminMsg = 'HIDE ERROR: ' + (err && err.message ? err.message : 'FAILED');
      S.adminMsgKind = 'err';
      renderAdminBar();
    }
  }

  function renderInlineEditor(it) {
    const enTitle = it.enTitle && it.enTitle !== it.enBody ? '<div><strong>EN TITLE:</strong> ' + esc(it.enTitle) + '</div>' : '';
    const enBody = it.enBody ? '<div><strong>EN:</strong> ' + esc(it.enBody) + '</div>' : '';
    const tagPills = ADMIN_ERROR_TAGS.map(
      (t) =>
        '<button class="adm-tag' + (S.editTag === t ? ' on' : '') + '" type="button" data-admtag="' + t + '">[' + t + ']</button>'
    ).join('');
    return (
      '<div class="adm-ed" data-admed="' + esc(it.id) + '">' +
      (enTitle || enBody ? '<div class="adm-ref">' + enTitle + enBody + '</div>' : '') +
      '<div>' +
      '<label class="adm-lbl" for="admEditTitle">TIGRIGNA HEADLINE (OPTIONAL)</label>' +
      '<input id="admEditTitle" class="adm-ti-in" type="text" value="' + esc(S.editTitle) + '" placeholder="Optional headline..."' + (S.editBusy ? ' disabled' : '') + '>' +
      '</div>' +
      '<div>' +
      '<label class="adm-lbl" for="admEditBody">TIGRIGNA BODY</label>' +
      '<textarea id="admEditBody" class="adm-ta" rows="4"' + (S.editBusy ? ' disabled' : '') + '>' + esc(S.editBody) + '</textarea>' +
      '</div>' +
      '<div class="adm-tags">' + tagPills + '</div>' +
      (S.editErr ? '<div class="adm-msg err">' + esc(S.editErr) + '</div>' : '') +
      '<div class="adm-ed-act">' +
      '<button class="adm-btn pri" type="button" data-admsave="' + esc(it.id) + '"' + (S.editBusy ? ' disabled' : '') + '>' +
      (S.editBusy ? '[SAVING...]' : '[SAVE & LOG DPO]') +
      '</button>' +
      '<button class="adm-btn" type="button" data-admcancel="1"' + (S.editBusy ? ' disabled' : '') + '>[CANCEL]</button>' +
      '<span class="adm-hint">Ctrl+Enter to save</span>' +
      '</div>' +
      '</div>'
    );
  }

  function itemSortMs(it) {
    const raw = it && (it.publishedAt || it.createdAt || it.updatedAt);
    const ms = raw ? new Date(raw).getTime() : 0;
    return Number.isFinite(ms) ? ms : 0;
  }

  function formatEatDateTime(iso) {
    const d = iso ? new Date(iso) : null;
    if (!d || Number.isNaN(d.getTime())) return '';
    const eat = new Date(d.getTime() + 3 * 3600000);
    const dd = String(eat.getUTCDate()).padStart(2, '0');
    const mm = String(eat.getUTCMonth() + 1).padStart(2, '0');
    const yyyy = eat.getUTCFullYear();
    const hh = String(eat.getUTCHours()).padStart(2, '0');
    const mi = String(eat.getUTCMinutes()).padStart(2, '0');
    return dd + '/' + mm + '/' + yyyy + ' ' + hh + ':' + mi;
  }

  const FORTY_EIGHT_HOURS_MS = 48 * 60 * 60 * 1000;

  function shouldShowArticleDateTime(iso, nowMs) {
    const d = iso ? new Date(iso) : null;
    if (!d || Number.isNaN(d.getTime())) return false;
    const now = typeof nowMs === 'number' ? nowMs : Date.now();
    return now - d.getTime() >= FORTY_EIGHT_HOURS_MS;
  }

  function formatRelativeTimeEat(iso, useEn, nowMs) {
    const d = iso ? new Date(iso) : null;
    if (!d || Number.isNaN(d.getTime())) return '';
    const now = typeof nowMs === 'number' ? nowMs : Date.now();
    const diffMs = Math.max(0, now - d.getTime());
    const mins = Math.floor(diffMs / 60000);
    const hrs = Math.floor(mins / 60);
    if (mins < 2) return useEn ? 'now' : 'ሕጂ';
    if (mins < 60) return useEn ? mins + 'm ago' : 'ቅድሚ ' + mins + ' ደቒቕ';
    if (hrs < 24) return useEn ? hrs + 'h ago' : 'ቅድሚ ' + hrs + ' ሰዓት';
    const days = Math.floor(hrs / 24);
    return useEn ? days + 'd ago' : 'ቅድሚ ' + days + ' መዓልቲ';
  }

  function formatItemTimePartsEat(iso, useEn, nowMs) {
    const d = iso ? new Date(iso) : null;
    if (!d || Number.isNaN(d.getTime())) return { lead: '', tail: '' };
    if (!shouldShowArticleDateTime(iso, nowMs)) {
      return { lead: formatRelativeTimeEat(iso, useEn, nowMs), tail: '' };
    }
    return { lead: formatEatDateTime(iso), tail: '' };
  }

  function formatBodyFirstSentenceBold(text, useEn) {
    const s = String(text || '')
      .replace(/[\r\n]+/g, ' ')
      .replace(/[።፡]*።[።፡]*/g, '።')
      .replace(/፡{2,}/g, '፡')
      .replace(/\s+([።፣፤፡])/g, '$1')
      .replace(/\s+/g, ' ')
      .trim();
    if (!s) return '';
    // 1. Prefer concise subject lead up to and including the first `፡` (or `:` in EN), e.g. `ደ ዘርቢ፡`
    const colonRe = useEn ? /^([^:]{2,90}:)\s+([\s\S]+)$/ : /^([^፡:]{2,90}[፡:])\s+([\s\S]+)$/;
    const cm = s.match(colonRe);
    if (cm && cm[2].trim()) {
      return '<strong class="lead-sent">' + esc(cm[1]) + '</strong> ' + esc(cm[2].trim());
    }
    // 2. Else bold the opening headline sentence when followed by remaining copy
    const sm = s.match(/^(.{6,135}?(?:።|[.!?](?=\s)))(\s+[\s\S]+)$/);
    if (sm && sm[2].trim()) {
      return '<strong class="lead-sent">' + esc(sm[1]) + '</strong> ' + esc(sm[2].trim());
    }
    // 3. Consistent lead treatment for single-sentence flashes: highlight first clause cleanly
    if (s.length > 65) {
      let cut = s.lastIndexOf(' ', 62);
      if (cut < 12) cut = s.indexOf(' ', 12);
      if (cut > 0 && cut < s.length - 4) {
        return '<strong class="lead-sent">' + esc(s.slice(0, cut).trim()) + '</strong> ' + esc(s.slice(cut).trim());
      }
    }
    return '<strong class="lead-sent">' + esc(s) + '</strong>';
  }

  function renderArticles() {
    $('lgBar').classList.add('hide');
    // Hide blocked trial sources (Mastodon) and stale/duplicate projection posts
    let seenProj = false;
    let list = (S.filter === 'ALL' ? S.items : S.items.filter((x) => x.type === S.filter)).filter((x) => {
      const tagUp = String(x?.tag || '').toUpperCase();
      const srcLo = String(x?.src || '').toLowerCase();
      const fmUp = String(x?.formula || '').toUpperCase();
      if (tagUp === 'MAST' || srcLo.includes('mastodon')) return false;
      if (tagUp.startsWith('PROJ') || fmUp.includes('PROJECTION') || srcLo.includes('football charts projections')) {
        // Hide stale/unchanged projection posts (Part 17.4)
        return false;
      }
      return true;
    });
    const activeSport = String(S.sportFilter || 'ALL').toLowerCase();
    if (activeSport !== 'all') {
      list = list.filter((x) => detectItemSport(x) === activeSport);
    }
    // In TI mode, strictly show only translated Tigrigna items (never leak untranslated English pending docs)
    if (S.lang === 'ti') {
      list = list.filter((x) => hasGeez(x.tiBody));
    }
    const adminOn = isAdminActive();
    list = [...list].sort((a, b) => {
      if (adminOn && S.adminUneditedFirst) {
        const ae = a.humanEdited ? 1 : 0;
        const be = b.humanEdited ? 1 : 0;
        if (ae !== be) return ae - be;
      }
      return itemSortMs(b) - itemSortMs(a);
    });
    if ($('meta')) $('meta').textContent = '';

    if (!list.length) {
      const emptyTi =
        activeSport === 'cycling'
          ? 'ኣብዚ እዋን ዜና ቅድድም ብሽክለታ የለን — ድሕሪ ቁሩብ ደቓይቕ ዳግማይ ፈትኑ'
          : activeSport === 'athletics'
            ? 'ኣብዚ እዋን ዜና ኣትለቲክስ የለን — ድሕሪ ቁሩብ ደቓይቕ ዳግማይ ፈትኑ'
            : 'ዜናታት ብትግርኛ ይዳለዉ ኣለዉ… (Switch to EN or refresh shortly)';
      $('wire').innerHTML =
        S.lang === 'ti'
          ? '<div class="empty">' + emptyTi + '</div>'
          : '<div class="empty">NO ARTICLES IN THIS VIEW</div>';
      return;
    }

    if (adminOn) renderAdminBar();
    $('wire').innerHTML = list
      .map((it, idx) => {
        const lang = S.itemLang[it.id] || S.lang;
        const useEn = lang === 'en' || !it.tiBody;
        const text = useEn ? it.enBody || it.tiBody : it.tiBody;
        const isFormula = it.sourceType === 'leon-data' || it.type === 'MATCH';
        const isTopStory = idx === 0 && S.filter === 'ALL' && activeSport === 'all';
        const OUTLET_NAMES = {
          MAST: 'Mastodon', BSKY: 'Bluesky', GFNS: 'Get Football News Spain', FITA: 'Football Italia',
          OPTA: 'OptaJoe', PLB: 'Premier Briefly', ATH: 'The Athletic', GDN: 'The Guardian',
          BBC: 'BBC Sport', SKY: 'Sky Sports', FES: 'Football España', ESPN: 'ESPN', ASEN: 'Diario AS',
          MAIL: 'Mail Online', TEL: 'The Telegraph', IND: 'The Independent', CYC: 'Cycling', ATHL: 'Athletics',
          PROJ: 'Football Projections', STAT: 'Match Statistics',
        };
        const rawTagUp = String(it.tag || '').toUpperCase();
        const fmUp = String(it.formula || '').toUpperCase();
        const shortSourceCode = (() => {
          if (rawTagUp.startsWith('PROJ') || fmUp.includes('PROJECTION')) return 'PROJ';
          if (rawTagUp.startsWith('XG') || rawTagUp.startsWith('STAT') || rawTagUp.startsWith('TABLE')) return 'STAT';
          if (isFormula) {
            const parts = rawTagUp.split('·');
            return parts[parts.length - 1] || 'MATCH';
          }
          if (rawTagUp && rawTagUp.length <= 6 && !rawTagUp.includes(' ')) return rawTagUp;
          if (/diario as/i.test(it.src || '')) return 'ASEN';
          return rawTagUp.slice(0, 5) || 'NEWS';
        })();
        const fullOutletTitle = OUTLET_NAMES[shortSourceCode] || it.src || sourceTooltip(it);

        const resolveTypeBadge = () => {
          const st = String(it.storyTag || '').toUpperCase();
          if (rawTagUp.startsWith('PROJ') || fmUp.includes('PROJECTION')) return [useEn ? '[PROJECTION]' : '[ግምት]', 'bdg-proj'];
          if (rawTagUp.startsWith('XG') || rawTagUp.startsWith('STAT') || rawTagUp.startsWith('TABLE')) return [useEn ? '[STATS]' : '[ስታቲስቲክስ]', 'bdg-stats'];
          if (st === 'FT' || st === 'RESULT' || fmUp.includes('RESULT') || fmUp.includes('FT')) return [useEn ? '[RESULT]' : '[ውጽኢት]', 'bdg-result'];
          if (st === 'HT' || st === 'LIVE') return [useEn ? '[LIVE]' : '[ቀጥታ]', 'bdg-live'];
          if (rawTagUp.startsWith('FIXT') || fmUp.includes('FIXTURE')) return [useEn ? '[FIXTURE]' : '[መደብ]', 'bdg-fixture'];
          if (st === 'CONTRACT' || st === 'TRANSFER') return [useEn ? '[TRANSFER]' : '[ዝውውር]', 'bdg-transfer'];
          if (st === 'RUMOR') return [useEn ? '[RUMOUR]' : '[ወረ]', 'bdg-rumor'];
          if (st === 'OFFICIAL') return [useEn ? '[OFFICIAL]' : '[ወግዓዊ]', 'bdg-official'];
          if (st === 'INJURY') return [useEn ? '[INJURY]' : '[መጉዳእቲ]', 'bdg-injury'];
          if (st === 'DISCIPLINE' || st === 'BREAKING') return [useEn ? '[DISCIPLINE]' : '[መቕጻዕቲ]', 'bdg-discipline'];
          if (isFormula) return [useEn ? '[RESULT]' : '[ውጽኢት]', 'bdg-result'];
          return ['', '']; // Plain news gets NO label
        };
        const [typeTxt, typeCls] = resolveTypeBadge();
        const link = safeAttrUrl(it.url, isFormula);
        const nextLang = useEn ? 'ትግ' : 'EN';
        const canToggle = Boolean(it.tiBody && it.enBody);
        const shareLbl = useEn ? 'Share' : 'ኣካፍል';

        const srcBadgeText = '[' + shortSourceCode + ']';
        const tagEl =
          !isFormula && link
            ? '<a class="tg-dim" href="' + esc(link) + '" target="_blank" rel="noopener noreferrer" title="' + esc(fullOutletTitle) + '">' + esc(srcBadgeText) + '</a>'
            : '<span class="tg-dim" title="' + esc(fullOutletTitle) + '">' + esc(srcBadgeText) + '</span>';

        const storyBadgeHtml = typeTxt ? '<span class="st-bdg ' + typeCls + '">' + esc(typeTxt) + '</span> ' : '';

        const relClean = !isFormula && Array.isArray(it.relatedSources)
          ? it.relatedSources.filter((r) => String(r?.tag || '').toUpperCase() !== 'MAST')
          : [];
        const relHtml =
          relClean.length > 0
            ? ' <span class="rel-srcs">+' +
              relClean
                .map((r) => {
                  const rCode = String(r.tag || '').toUpperCase();
                  const rFull = OUTLET_NAMES[rCode] || r.src || rCode;
                  return '<a class="tg-dim" href="' + esc(r.url) + '" target="_blank" rel="noopener noreferrer" title="' + esc(rFull) + '">[' + esc(rCode) + ']</a>';
                })
                .join(' ') +
              '</span>'
            : '';

        const adminCtrls = adminOn
          ? (S.savedFlashId === it.id ? ' <span class="adm-flash">SAVED ✓</span>' : '') +
            (it.humanEdited ? ' <span class="adm-badge">[EDITED]</span>' : '') +
            ' <button class="adm-edit" type="button" data-admedit="' + esc(it.id) + '">' + (S.editId === it.id ? '[CLOSE]' : '[EDIT]') + '</button>' +
            ' <button class="adm-hide' + (S.hideArmId === it.id ? ' arm' : '') + '" type="button" data-admhide="' + esc(it.id) + '">' +
            (S.hideArmId === it.id ? '[CONFIRM HIDE?]' : '[HIDE]') +
            '</button>'
          : '';

        const articleHref = '/n/' + encodeURIComponent(it.id);
        const timeParts = formatItemTimePartsEat(it.publishedAt, useEn);
        const leaguePillText = (() => {
          if (/\bPL\b|·PL\b/.test(rawTagUp) || /^PL_/.test(fmUp)) return 'PL';
          if (/\b(?:PD|LIGA)\b|·(?:PD|LIGA)\b/.test(rawTagUp) || /^PD_/.test(fmUp)) return useEn ? 'La Liga' : 'ላ ሊጋ';
          if (/\b(?:SA|SERA)\b|·(?:SA|SERA)\b/.test(rawTagUp) || /^SA_/.test(fmUp)) return useEn ? 'Serie A' : 'ሰሪ ኣ';
          if (/\b(?:CL|UCL)\b|·(?:CL|UCL)\b/.test(rawTagUp) || /^UCL_/.test(fmUp)) return 'UCL';
          return '';
        })();
        const metaRowHtml =
          '<div class="card-meta">' +
          (isTopStory ? '<span class="top-story-pill">★ ' + (useEn ? 'TOP STORY' : 'ቀዳማይ ዜና') + '</span>' : '') +
          (typeTxt ? '<span class="st-bdg ' + typeCls + '">' + esc(typeTxt) + '</span>' : '') +
          (leaguePillText ? '<span class="lg-pill">' + esc(leaguePillText) + '</span>' : '') +
          (timeParts.lead ? '<span class="tm-inline">' + esc(timeParts.lead) + '</span>' : '') +
          '</div>';
        const cardFooter =
          '<div class="card-ftr">' +
          '<span class="card-ftr-l">' +
          tagEl +
          relHtml +
          '<a class="art-open" data-open-art="' + esc(it.id) + '" href="' + esc(articleHref) + '">' + (useEn ? 'Read ↗' : 'ዝርዝር ↗') + '</a>' +
          '</span>' +
          '<span class="card-ftr-r">' +
          '<button class="shr" type="button" data-shr="' + esc(it.id) + '" title="' + esc(shareLbl) + '" aria-label="' + esc(shareLbl) + '">' + esc(shareLbl) + '</button>' +
          (canToggle ? '<button class="tog" type="button" data-tog="' + esc(it.id) + '" title="Switch language">🌐 ' + nextLang + '</button>' : '') +
          adminCtrls +
          '</span>' +
          '</div>';

        return (
          '<article class="item item-flow' + (isTopStory ? ' item-lead' : '') + '" data-aid="' + esc(it.id) + '" data-published-at="' + esc(it.publishedAt || '') + '">' +
          metaRowHtml +
          '<div class="card-story"><p class="body-flow">' +
          formatBodyFirstSentenceBold(text, useEn) +
          '</p></div>' +
          (it.matchStats ? renderStatBar(it.matchStats, useEn) : '') +
          cardFooter +
          (adminOn && S.editId === it.id ? renderInlineEditor(it) : '') +
          '</article>'
        );
      })
      .join('');

    if (adminOn && S.editId) {
      autoSizeTextarea($('admEditBody'));
    }
  }

  function getLiveMatches() {
    const out = [];
    const seen = new Set();
    const pushIfNew = (m) => {
      if (!m || !m.home || !m.away) return;
      const key = normTeamKey(m.home) + '|' + normTeamKey(m.away);
      if (seen.has(key)) return;
      seen.add(key);
      out.push(m);
    };
    for (const m of Array.isArray(S.livePl) ? S.livePl : []) {
      pushIfNew(m);
    }
    const sbAll = (S.scoreboard.fixtures || []).concat(S.scoreboard.results || []);
    const LIVE_ALLOWED = new Set(['PL', 'PD', 'SA', 'CL']);
    for (const m of sbAll) {
      if (m.status !== 'IN_PLAY' && m.status !== 'PAUSED') continue;
      if (!LIVE_ALLOWED.has(String(m.comp || '').toUpperCase())) continue;
      pushIfNew({
        id: 'sb-' + (m.id || m.home),
        comp: m.comp || 'PL',
        home: m.home,
        away: m.away,
        homeScore: typeof m.homeScore === 'number' ? m.homeScore : 0,
        awayScore: typeof m.awayScore === 'number' ? m.awayScore : 0,
        clock: m.status === 'PAUSED' ? 'HT' : 'LIVE',
        state: m.status,
        scorers: [],
      });
    }
    return out;
  }

  function renderLiveStrip() {
    const strip = $('liveStrip');
    if (!strip) return;
    const live = getLiveMatches();
    if (!live.length) {
      strip.classList.add('hide');
      strip.innerHTML = '';
      return;
    }
    const ti = S.lang === 'ti';
    const hdTxt = ti ? '● ቀጥታ ጸወታታት (' + live.length + ')' : '● LIVE MATCHES (' + live.length + ')';
    const updTxt = S.liveUpdatedAt ? hhmm(S.liveUpdatedAt) : '';
    const cards = live
      .map((m) => {
        const clk = m.clock === 'HT' ? (ti ? 'ዕረፍቲ' : 'HT') : m.clock || (ti ? 'ቀጥታ' : 'LIVE');
        const lgTag = m.comp ? '<span class="sb-comp">' + esc(lgBadge(m.comp)) + '</span> ' : '';
        const scorers = Array.isArray(m.scorers) ? m.scorers : [];
        const isOpen = S.openLiveId === m.id;
        const scrsHtml = scorers.length
          ? '<div class="live-scrs">' +
            scorers
              .map((sc) => {
                const cls = sc.team === 'h' ? 'lv-h' : sc.team === 'a' ? 'lv-a' : '';
                const tag = sc.penalty ? ' (P)' : sc.og ? ' (OG)' : '';
                return '<span class="lv-m">' + esc(sc.min) + '</span> <span class="' + cls + '">' + esc(sc.player) + tag + '</span>';
              })
              .join(' · ') +
            '</div>'
          : isOpen
            ? '<div class="live-scrs">' + (ti ? 'ሸቶ ገና ኣይተመዝገበን' : 'No goals recorded yet') + '</div>'
            : '';
        return (
          '<div class="live-card" data-liveid="' + esc(m.id) + '">' +
          '<div class="live-card-top">' +
          '<span class="live-teams">' + lgTag + esc(trClub(m.home)) + ' <span class="live-sc">' + m.homeScore + ' - ' + m.awayScore + '</span> ' + esc(trClub(m.away)) + '</span>' +
          '<span class="live-clk">' + esc(clk) + '</span>' +
          '</div>' +
          scrsHtml +
          '</div>'
        );
      })
      .join('');
    strip.classList.remove('hide');
    strip.innerHTML =
      '<div class="live-strip-hd"><span>' + esc(hdTxt) + '</span><span>' + esc(updTxt) + '</span></div>' +
      '<div class="live-grid">' + cards + '</div>';
  }

  function syncLiveBadge() {
    const el = $('liveTag');
    if (!el) return;
    const live = getLiveMatches();
    const liveCount = live.length;
    if (liveCount > 0) {
      el.textContent = S.lang === 'ti' ? '[● ቀጥታ ' + liveCount + ']' : '[● LIVE ' + liveCount + ']';
      el.classList.remove('hide');
      el.classList.add('pulsing');
    } else {
      el.classList.add('hide');
      el.classList.remove('pulsing');
    }
    renderLiveStrip();
  }

  async function loadLivePl() {
    try {
      const data = await fetchJson(LIVE_PL_API, 8000);
      if (data && Array.isArray(data.live)) {
        S.livePl = data.live;
        S.liveUpdatedAt = String(data.updatedAt || new Date().toISOString());
        lastLiveTs = Date.now();
        syncLiveBadge();
      }
    } catch (_) {
      // Fail softly; never disturb main news wire
    }
  }

  function trPlCode(code) {
    const c = String(code || '').toUpperCase();
    return S.lang === 'ti' ? PL_CODES_TI[c] || c : c;
  }

  function formatDeadline(iso) {
    const d = iso ? new Date(iso) : null;
    if (!d || Number.isNaN(d.getTime())) return '';
    const days = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
    const mons = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
    const base = days[d.getDay()] + ' ' + String(d.getDate()).padStart(2, '0') + ' ' + mons[d.getMonth()] + ' ' + hhmm(iso);
    const diffMs = d.getTime() - Date.now();
    if (diffMs <= 0) return base;
    const mins = Math.floor(diffMs / 60000);
    const dd = Math.floor(mins / 1440);
    const hh = Math.floor((mins % 1440) / 60);
    const mm = mins % 60;
    const cd = dd > 0 ? dd + 'd ' + hh + 'h' : hh + 'h ' + mm + 'm';
    return base + ' · ' + cd;
  }

  function fmtCount(n) {
    const v = Number(n) || 0;
    if (v >= 1000000) return (v / 1000000).toFixed(1) + 'M';
    if (v >= 1000) return (v / 1000).toFixed(1) + 'k';
    return String(v);
  }

  const PL_POS_LABELS_TI = {
    ALL: 'ኩሎም',
    GK: 'ሓላዊ',
    DEF: 'ተኸላኻሊ',
    MID: 'ማእከል',
    FWD: 'ኣጥቃዓይ',
  };

  function plStatusBadge(r, ti) {
    if (r.s === 's') return { cls: 'st-susp', txt: ti ? '[ቅጹዕ]' : '[SUSP]' };
    if (r.s === 'a' && !r.nw) return { cls: 'pl-hi', txt: ti ? '[ድሉው]' : '[FIT]' };
    if (r.ch === 75 || r.ch === 50 || r.ch === 25) {
      return { cls: 'st-dbt', txt: ti ? '[' + r.ch + '%]' : '[' + r.ch + '%]' };
    }
    return { cls: 'st-out', txt: ti ? '[ኣይጻወትን]' : '[OUT]' };
  }

  function fmtPriceCell(cost, cc) {
    const base = cost ? '£' + (cost / 10).toFixed(1) : '-';
    if (!cc) return base;
    const delta = (Math.abs(cc) / 10).toFixed(1);
    return cc > 0
      ? base + '<span class="pl-cc-up">↑' + delta + '</span>'
      : base + '<span class="pl-cc-dn">↓' + delta + '</span>';
  }

  function getPlPresetDef(tab, ti) {
    const priceHdr = ti ? 'ዋጋ (ሚልዮን £)' : 'Price (£m)';
    const defs = {
      ALL_PLAYERS: {
        label: ti ? 'ኩሎም ተጻወትቲ' : 'ALL PLAYERS',
        filter: () => true,
        defaultSort: 'pts',
        cols: [
          ['pts', 'PTS'], ['g', 'G'], ['a', 'A'], ['xg', 'xG'], ['xa', 'xA'], ['m', 'MIN'], ['cs', 'CS'], ['sv', 'SV'], ['yc', 'YC'], ['f', 'FORM'], ['pr', priceHdr], ['ow', '%own'],
        ],
      },
      SCORERS: {
        label: ti ? 'ሸቶታት' : 'SCORERS',
        filter: (p) => p.g > 0,
        defaultSort: 'g',
        cols: [
          ['g', 'G'], ['a', 'A'], ['xg', 'xG'], ['m', 'MIN'], ['pts', 'PTS'], ['pr', priceHdr], ['ow', '%own'],
        ],
      },
      ASSISTS: {
        label: ti ? 'ሓገዝ ሸቶ' : 'ASSISTS',
        filter: (p) => p.a > 0,
        defaultSort: 'a',
        cols: [
          ['a', 'A'], ['g', 'G'], ['xa', 'xA'], ['m', 'MIN'], ['pts', 'PTS'], ['pr', priceHdr], ['ow', '%own'],
        ],
      },
      XG_XA: {
        label: 'xG / xA',
        filter: (p) => p.xgi > 0 || p.xg > 0 || p.xa > 0,
        defaultSort: 'xgi',
        cols: [
          ['xg', 'xG'], ['xa', 'xA'], ['xgi', 'xGI'], ['g', 'G'], ['a', 'A'], ['m', 'MIN'], ['pr', priceHdr], ['pts', 'PTS'],
        ],
      },
      POINTS: {
        label: ti ? 'ነጥቢ' : 'POINTS',
        filter: (p) => p.pts > 0,
        defaultSort: 'pts',
        cols: [
          ['pts', 'PTS'], ['g', 'G'], ['a', 'A'], ['m', 'MIN'], ['pr', priceHdr], ['ow', '%own'],
        ],
      },
      FORM: {
        label: ti ? 'ብቕዓት' : 'FORM',
        filter: (p) => p.f > 0,
        defaultSort: 'f',
        cols: [
          ['f', 'FORM'], ['pts', 'PTS'], ['g', 'G'], ['a', 'A'], ['pr', priceHdr], ['ow', '%own'],
        ],
      },
      CLEAN_SHEETS: {
        label: ti ? 'ዘይተመዝገቦም' : 'CLEAN SHEETS',
        filter: (p) => (p.p === 'GK' || p.p === 'DEF') && p.cs > 0,
        defaultSort: 'cs',
        cols: [
          ['cs', 'CS'], ['sv', 'SV'], ['gc', 'GC'], ['m', 'MIN'], ['pr', priceHdr], ['pts', 'PTS'], ['ow', '%own'],
        ],
      },
      TRENDING: {
        label: ti ? 'ተደለይቲ' : 'TRENDING',
        filter: (p) => p.ti > 0,
        defaultSort: 'ti',
        cols: [
          ['ti', '+IN'], ['f', 'FORM'], ['pts', 'PTS'], ['pr', priceHdr], ['ow', '%own'],
        ],
      },
      INJURIES: {
        label: ti ? 'መጉዳእቲ' : 'INJURIES',
        filter: (p) => p.s !== 'a' && p.nw.length > 0,
        defaultSort: 'ow',
        cols: [
          ['ow', '%own'], ['pr', priceHdr], ['pts', 'PTS'], ['m', 'MIN'],
        ],
      },
    };
    return defs[tab] || defs.SCORERS;
  }

  function renderPlayerDetailCard(r, ti) {
    const b = plStatusBadge(r, ti);
    const fullName = r.fn && r.fn !== r.n ? r.fn : r.n;
    const posTxt = ti ? PL_POS_LABELS_TI[r.p] || r.p : r.p;
    const priceTxt = r.pr ? '£' + (r.pr / 10).toFixed(1) + 'm' : '-';
    const ccTxt = r.cc ? (r.cc > 0 ? ' (↑' + (r.cc / 10).toFixed(1) + ')' : ' (↓' + (Math.abs(r.cc) / 10).toFixed(1) + ')') : '';
    const stats = [
      [ti ? 'ደቓይቕ / ጅማሮ' : 'MIN / STARTS', r.m + "' · " + r.st],
      [ti ? 'ሸቶ / xG' : 'GOALS / xG', r.g + ' / ' + r.xg.toFixed(2)],
      [ti ? 'ሓገዝ / xA' : 'ASSISTS / xA', r.a + ' / ' + r.xa.toFixed(2)],
      ['xGI', r.xgi.toFixed(2)],
      [ti ? 'ዘይተመዝገቦ' : 'CLEAN SHEETS', String(r.cs)],
      [ti ? 'ዝተቐበሎ / xGC' : 'GC / xGC', r.gc + ' / ' + r.xgc.toFixed(2)],
      [ti ? 'ምድሓን ኩዕሶ' : 'SAVES', String(r.sv)],
      [ti ? 'ብጫ / ቀይሕ' : 'YC / RC', r.yc + ' / ' + r.rc],
      [ti ? 'ተወሳኺ / BPS' : 'BONUS / BPS', r.bn + ' / ' + r.bp],
      [ti ? 'ዋጋ' : 'PRICE', fmtPriceCell(r.pr, r.cc)],
      [ti ? 'ምርጫ %' : 'OWNERSHIP', r.ow.toFixed(1) + '%'],
      [ti ? 'ሰሙናዊ ምስግጋር' : 'GW +IN / -OUT', '+' + fmtCount(r.ti) + ' / -' + fmtCount(r.to)],
    ];
    const playerShare =
      fullName + ' (' + trPlCode(r.t) + ', ' + r.p + ') — ' +
      r.pts + ' PTS · ' + r.g + 'G (' + r.xg.toFixed(2) + ' xG) · ' +
      r.a + 'A (' + r.xa.toFixed(2) + ' xA) · ' + r.m + ' min · ' + priceTxt + ccTxt;

    return (
      '<div class="pl-card">' +
      '<div class="pl-card-hd">' +
      '<span class="pl-card-nm">' + esc(fullName) + '</span>' +
      '<div class="pl-card-sub">' +
      '<span>' + esc(trPlCode(r.t)) + ' · ' + esc(posTxt) + '</span>' +
      '<span class="' + b.cls + '">' + esc(b.txt) + '</span>' +
      '<span>' + (ti ? 'ነጥቢ: ' : 'PTS: ') + '<b class="pl-hi">' + r.pts + '</b> · ' + (ti ? 'ብቕዓት: ' : 'FORM: ') + esc(r.f.toFixed(1)) + '</span>' +
      '</div></div>' +
      '<div class="pl-grid">' +
      stats
        .map(
          ([k, v]) =>
            '<div class="pl-stat"><div class="pl-sk">' + esc(k) + '</div><div class="pl-sv">' +
            (k === 'PRICE' || k === 'ዋጋ' ? v : esc(v)) +
            '</div></div>'
        )
        .join('') +
      '</div>' +
      (r.nw ? '<div class="pl-card-nw">' + esc(r.nw) + '</div>' : '') +
      '<div class="pl-abbr-inline">' +
      '<b>' + (ti ? 'መግለጺ ኣሕጽሮተ-ቃላት፡ ' : 'Row Key (TI): ') + '</b>' +
      '<span><b>xG</b>=ዝተጸበየ ሸቶ · <b>xA</b>=ዝተጸበየ ሓገዝ ንሸቶ · <b>A</b>=ሓገዝ ንሸቶ · <b>CS</b>=ንጹህ መርበብ · <b>SV</b>=ምድሓን ሸቶ · <b>YC</b>=ብጫ ካርድ · <b>RC</b>=ቀይሕ ካርድ · <b>PTS</b>=ነጥቢ · <b>%own</b>=ዋንነት FPL</span>' +
      '</div>' +
      '<div class="pl-card-ft">' +
      '<button class="sb-shr" type="button" data-sbshr="' + esc(playerShare) + '">' + (ti ? 'ኣካፍል' : 'Share') + '</button>' +
      '<span>' + (ti ? 'ነዚ ረድፊ ደጊምካ ብምጥዋቕ ዕጸዎ' : 'Tap row again to collapse') + '</span>' +
      '</div></div>'
    );
  }

  function formatPlCell(colKey, r, isPrimary) {
    const hi = isPrimary ? ' pl-hi' : '';
    if (colKey === 'g') return '<td class="pl-num' + hi + '">' + r.g + '</td>';
    if (colKey === 'a') return '<td class="pl-num' + hi + '">' + r.a + '</td>';
    if (colKey === 'xg') return '<td class="pl-num' + hi + '">' + r.xg.toFixed(2) + '</td>';
    if (colKey === 'xa') return '<td class="pl-num' + hi + '">' + r.xa.toFixed(2) + '</td>';
    if (colKey === 'xgi') return '<td class="pl-num' + hi + '">' + r.xgi.toFixed(2) + '</td>';
    if (colKey === 'm') return '<td class="pl-num sb-st">' + (r.m || '-') + '</td>';
    if (colKey === 'cs') return '<td class="pl-num' + hi + '">' + r.cs + '</td>';
    if (colKey === 'sv') return '<td class="pl-num' + (isPrimary ? hi : ' sb-st') + '">' + r.sv + '</td>';
    if (colKey === 'gc') return '<td class="pl-num sb-st">' + r.gc + '</td>';
    if (colKey === 'yc') return '<td class="pl-num sb-st">' + r.yc + '</td>';
    if (colKey === 'pts') return '<td class="pl-num' + hi + '">' + r.pts + '</td>';
    if (colKey === 'f') return '<td class="pl-num' + hi + '">' + r.f.toFixed(1) + '</td>';
    if (colKey === 'pr') return '<td class="pl-num sb-st">' + fmtPriceCell(r.pr, r.cc) + '</td>';
    if (colKey === 'ow') return '<td class="pl-num sb-st">' + r.ow.toFixed(1) + '%</td>';
    if (colKey === 'ti') return '<td class="pl-num' + hi + '">+' + esc(fmtCount(r.ti)) + '</td>';
    return '<td class="pl-num">-</td>';
  }

  function getFilteredPlRows() {
    const all = (S.fpl && Array.isArray(S.fpl.players)) ? S.fpl.players : [];
    const ti = S.lang === 'ti';
    const preset = getPlPresetDef(S.plTab, ti);
    const q = String(S.plQuery || '').trim().toLowerCase();

    let rows = all.filter((p) => {
      if (S.plPos !== 'ALL' && p.p !== S.plPos) return false;
      if (S.plClub !== 'ALL' && p.t !== S.plClub) return false;
      if (S.plPrice && S.plPrice !== 'ALL') {
        const pm = (Number(p.pr) || 0) / 10;
        if (S.plPrice === 'LT5' && !(pm < 5)) return false;
        if (S.plPrice === '5_75' && !(pm >= 5 && pm < 7.5)) return false;
        if (S.plPrice === '75_10' && !(pm >= 7.5 && pm <= 10)) return false;
        if (S.plPrice === 'GT10' && !(pm > 10)) return false;
      }
      if (S.plOwn && S.plOwn !== 'ALL') {
        const ow = Number(p.ow) || 0;
        if (S.plOwn === 'LT5' && !(ow < 5)) return false;
        if (S.plOwn === '5_20' && !(ow >= 5 && ow <= 20)) return false;
        if (S.plOwn === 'GT20' && !(ow > 20)) return false;
      }
      if (S.plMin && S.plMin !== 'ALL') {
        const mn = Number(p.m) || 0;
        if (S.plMin === '450' && !(mn >= 450)) return false;
        if (S.plMin === '900' && !(mn >= 900)) return false;
      }
      if (q) {
        const hay = (p.n + ' ' + p.fn + ' ' + p.t + ' ' + (PL_CODES_TI[p.t] || '')).toLowerCase();
        if (!hay.includes(q)) return false;
        if (S.plTab === 'INJURIES' && !(p.s !== 'a' && p.nw.length > 0)) return false;
        return true;
      }
      return preset.filter(p);
    });

    const sortKey = S.plSort || preset.defaultSort;
    const dir = S.plDir === 'asc' ? 1 : -1;
    rows.sort((a, b) => {
      const av = Number(a[sortKey]) || 0;
      const bv = Number(b[sortKey]) || 0;
      if (av !== bv) return (av - bv) * dir;
      if (sortKey === 'g' && b.a !== a.a) return (a.a - b.a) * dir;
      if (sortKey === 'a' && b.g !== a.g) return (a.g - b.g) * dir;
      if (sortKey === 'cs' && b.sv !== a.sv) return (a.sv - b.sv) * dir;
      if ((sortKey === 'g' || sortKey === 'a') && a.m !== b.m) return a.m - b.m;
      if (b.pts !== a.pts) return b.pts - a.pts;
      return b.ow - a.ow;
    });

    return { rows, preset, sortKey, allCount: all.length };
  }

  function buildPlTableSectionHtml() {
    const ti = S.lang === 'ti';
    const { rows, preset, sortKey, allCount } = getFilteredPlRows();
    const shown = rows.slice(0, S.plLimit);
    const arrow = S.plDir === 'asc' ? ' ▲' : ' ▼';
    const scopeSuffix =
      (S.plClub === 'ALL' ? '' : ' (' + trPlCode(S.plClub) + ')') +
      (S.plPos === 'ALL' ? '' : ' [' + S.plPos + ']');

    let shareSummary = '';
    let tableHtml = '';
    const isInj = S.plTab === 'INJURIES';

    if (!rows.length) {
      tableHtml = '<div class="empty">' + (ti ? 'ዝተረኽበ ተጻዋታይ የለን' : 'NO MATCHING PLAYERS IN THIS VIEW') + '</div>';
    } else if (isInj) {
      shareSummary =
        'PL ' + preset.label + scopeSuffix + ':\n' +
        rows.slice(0, 5).map((r) => plStatusBadge(r, ti).txt + ' ' + r.n + ' (' + trPlCode(r.t) + '): ' + r.nw).join('\n');
      const cols = preset.cols;
      const colSpan = 4 + cols.length;
      tableHtml =
        '<div class="sb-wrap"><table class="sb-tbl"><thead><tr>' +
        '<th>PLAYER</th><th>CLUB</th><th>STATUS</th>' +
        cols
          .map(
            ([k, lbl]) =>
              '<th class="pl-num pl-th-sort' + (sortKey === k ? ' on' : '') + '" data-plsort="' + k + '">' +
              esc(lbl) + (sortKey === k ? arrow : '') + '</th>'
          )
          .join('') +
        '<th>NEWS</th></tr></thead><tbody>' +
        shown
          .map((r) => {
            const b = plStatusBadge(r, ti);
            const open = S.openPlayer === r.id;
            return (
              '<tr class="pl-row' + (open ? ' open' : '') + '" data-plid="' + r.id + '">' +
              '<td class="sb-tm"><span class="sb-exp">' + (open ? '[-]' : '[+]') + '</span>' + esc(r.n) + '</td>' +
              '<td class="sb-tm">' + esc(trPlCode(r.t)) + '</td>' +
              '<td class="' + b.cls + '">' + esc(b.txt) + '</td>' +
              cols.map(([k], idx) => formatPlCell(k, r, idx === 0)).join('') +
              '<td class="pl-news">' + esc(r.nw) + '</td></tr>' +
              (open ? '<tr class="mc-row"><td colspan="' + colSpan + '">' + renderPlayerDetailCard(r, ti) + '</td></tr>' : '')
            );
          })
          .join('') +
        '</tbody></table></div>';
    } else {
      const cols = preset.cols;
      const colSpan = 4 + cols.length;
      shareSummary =
        'PL ' + preset.label + scopeSuffix + ':\n' +
        rows
          .slice(0, 5)
          .map((r, i) => {
            if (S.plTab === 'XG_XA') return (i + 1) + '. ' + r.n + ' (' + trPlCode(r.t) + ') — ' + r.xg.toFixed(2) + ' xG / ' + r.xa.toFixed(2) + ' xA';
            if (S.plTab === 'CLEAN_SHEETS') return (i + 1) + '. ' + r.n + ' (' + trPlCode(r.t) + ') — ' + r.cs + ' CS / ' + r.sv + ' SV';
            if (S.plTab === 'TRENDING') return (i + 1) + '. ' + r.n + ' (' + trPlCode(r.t) + ') — +' + fmtCount(r.ti) + ' (Form ' + r.f.toFixed(1) + ')';
            if (S.plTab === 'FORM') return (i + 1) + '. ' + r.n + ' (' + trPlCode(r.t) + ') — ' + r.f.toFixed(1) + ' (' + r.pts + ' pts)';
            return (i + 1) + '. ' + r.n + ' (' + trPlCode(r.t) + ') — ' + r.g + 'G / ' + r.a + 'A · ' + r.pts + ' PTS';
          })
          .join('\n');

      tableHtml =
        '<div class="sb-wrap"><table class="sb-tbl"><thead><tr>' +
        '<th>#</th><th>PLAYER</th><th>CLUB</th><th>POS</th>' +
        cols
          .map(
            ([k, lbl]) =>
              '<th class="pl-num pl-th-sort' + (sortKey === k ? ' on' : '') + '" data-plsort="' + k + '">' +
              esc(lbl) + (sortKey === k ? arrow : '') + '</th>'
          )
          .join('') +
        '</tr></thead><tbody>' +
        shown
          .map((r, i) => {
            const open = S.openPlayer === r.id;
            return (
              '<tr class="pl-row' + (open ? ' open' : '') + '" data-plid="' + r.id + '">' +
              '<td class="sb-st">' + (i + 1) + '</td>' +
              '<td class="sb-tm"><span class="sb-exp">' + (open ? '[-]' : '[+]') + '</span>' + esc(r.n) + '</td>' +
              '<td class="sb-tm">' + esc(trPlCode(r.t)) + '</td>' +
              '<td class="sb-st">' + esc(r.p) + '</td>' +
              cols.map(([k]) => formatPlCell(k, r, k === sortKey)).join('') +
              '</tr>' +
              (open ? '<tr class="mc-row"><td colspan="' + colSpan + '">' + renderPlayerDetailCard(r, ti) + '</td></tr>' : '')
            );
          })
          .join('') +
        '</tbody></table></div>';
    }

    const pagerHtml =
      rows.length > shown.length
        ? '<div class="pl-pager">' +
          '<span>' + shown.length + ' / ' + rows.length + '</span>' +
          '<button class="pl-pg-btn" type="button" data-plmore="50">[+ SHOW MORE]</button>' +
          '<button class="pl-pg-btn" type="button" data-plmore="ALL">[SHOW ALL ' + rows.length + ']</button>' +
          '</div>'
        : '';

    const metaParts = [rows.length + '/' + allCount + ' PLAYERS'];
    if (S.plPos !== 'ALL') metaParts.push(S.plPos);
    if (S.plClub !== 'ALL') metaParts.push(S.plClub);
    $('meta').textContent = metaParts.join(' · ');

    return (
      tableHtml +
      pagerHtml +
      '<div class="pl-foot">' +
      (shareSummary ? '<button class="shr" type="button" data-sbshr="' + esc(shareSummary) + '">' + (ti ? 'ኣካፍል' : 'Share') + '</button>' : '<span></span>') +
      '<span>Premier League stats (' + allCount + ' players) · Not affiliated with the Premier League.</span>' +
      '</div>'
    );
  }

  function renderPlTableOnly() {
    const host = $('plTableHost');
    if (host) {
      host.innerHTML = buildPlTableSectionHtml();
    } else {
      renderPlStats();
    }
  }

  function renderPlStats() {
    $('lgBar').classList.add('hide');
    if (S.fplLoading && !S.fpl) {
      $('meta').textContent = 'LOADING PL STATS...';
      $('wire').innerHTML = '<div class="empty">LOADING PL STATS...</div>';
      return;
    }
    if (!S.fpl || !Array.isArray(S.fpl.players)) {
      $('meta').textContent = 'PL STATS';
      $('wire').innerHTML = '<div class="empty">PL STATS SNAPSHOT NOT SYNCED YET — RUN SYNC TO POPULATE</div>';
      return;
    }

    const ti = S.lang === 'ti';
    const tabs = [
      ['ALL_PLAYERS', ti ? 'ኩሎም ተጻወትቲ' : 'ALL PLAYERS'],
      ['SCORERS', ti ? 'ሸቶታት' : 'SCORERS'],
      ['ASSISTS', ti ? 'ሓገዝ ሸቶ' : 'ASSISTS'],
      ['XG_XA', 'xG / xA'],
      ['POINTS', ti ? 'ነጥቢ' : 'POINTS'],
      ['FORM', ti ? 'ብቕዓት' : 'FORM'],
      ['CLEAN_SHEETS', ti ? 'ዘይተመዝገቦም' : 'CLEAN SHEETS'],
      ['TRENDING', ti ? 'ተደለይቲ' : 'TRENDING'],
      ['INJURIES', ti ? 'መጉዳእቲ' : 'INJURIES'],
    ];

    const clubsPresent = [...new Set(S.fpl.players.map((r) => r.t).filter(Boolean))].sort();
    if (S.plClub !== 'ALL' && !clubsPresent.includes(S.plClub)) S.plClub = 'ALL';

    const gw = S.fpl.nextGw;
    const gwNum = gw && gw.id ? 'GW' + gw.id : (gw && gw.name) || 'GW';
    const gwBanner = gw && gw.deadline
      ? '<div class="pl-gw"><span>' + esc((ti ? 'ቀጻሊ ሰሙን · ' : '') + gwNum + (ti ? '' : ' DEADLINE') + ': ' + formatDeadline(gw.deadline)) + '</span>' +
        '<span>' + esc(S.fpl.updatedAt ? shortDate(S.fpl.updatedAt) : '') + '</span></div>'
      : '';

    const positions = ['ALL', 'GK', 'DEF', 'MID', 'FWD'];
    const filterBar =
      '<div class="pl-ctl pl-filters">' +
      '<input id="plSearch" class="pl-search" type="search" autocomplete="off" placeholder="' +
      esc(ti ? 'ተጻዋታይ ድለ (ስም ወይ ክለብ)...' : 'Search all ' + S.fpl.players.length + ' PL players...') +
      '" value="' + esc(S.plQuery) + '">' +
      '<select id="plTabSelect" class="pl-select" aria-label="Stat category">' +
      tabs.map(([id, lbl]) => '<option value="' + esc(id) + '"' + (S.plTab === id ? ' selected' : '') + '>' + esc(lbl) + '</option>').join('') +
      '</select>' +
      '<select id="plClubSelect" class="pl-select" aria-label="Club filter">' +
      '<option value="ALL"' + (S.plClub === 'ALL' ? ' selected' : '') + '>' + (ti ? 'ኵለን ጋንታታት' : 'All Clubs') + '</option>' +
      clubsPresent.map((c) => '<option value="' + esc(c) + '"' + (S.plClub === c ? ' selected' : '') + '>' + esc(ti ? trPlCode(c) : c) + '</option>').join('') +
      '</select>' +
      '<select id="plPosSelect" class="pl-select" aria-label="Position filter">' +
      positions.map((pos) => '<option value="' + esc(pos) + '"' + (S.plPos === pos ? ' selected' : '') + '>' + esc(ti ? PL_POS_LABELS_TI[pos] : pos) + '</option>').join('') +
      '</select>' +
      '<select id="plPriceSelect" class="pl-select" aria-label="Price filter">' +
      '<option value="ALL"' + (S.plPrice === 'ALL' ? ' selected' : '') + '>' + (ti ? 'ኵሉ ዋጋ (£m)' : 'All Prices (£m)') + '</option>' +
      '<option value="LT5"' + (S.plPrice === 'LT5' ? ' selected' : '') + '>' + (ti ? 'ትሕቲ £5m' : 'Under £5m') + '</option>' +
      '<option value="5_75"' + (S.plPrice === '5_75' ? ' selected' : '') + '>£5m – £7.5m</option>' +
      '<option value="75_10"' + (S.plPrice === '75_10' ? ' selected' : '') + '>£7.5m – £10m</option>' +
      '<option value="GT10"' + (S.plPrice === 'GT10' ? ' selected' : '') + '>' + (ti ? 'ልዕሊ £10m' : 'Over £10m') + '</option>' +
      '</select>' +
      '<select id="plOwnSelect" class="pl-select" aria-label="Ownership filter">' +
      '<option value="ALL"' + (S.plOwn === 'ALL' ? ' selected' : '') + '>' + (ti ? 'ኵሉ %own' : 'All %own') + '</option>' +
      '<option value="LT5"' + (S.plOwn === 'LT5' ? ' selected' : '') + '>' + (ti ? 'ፍሉያት (<5%)' : 'Differentials (<5%)') + '</option>' +
      '<option value="5_20"' + (S.plOwn === '5_20' ? ' selected' : '') + '>5% – 20%</option>' +
      '<option value="GT20"' + (S.plOwn === 'GT20' ? ' selected' : '') + '>' + (ti ? 'ህቡባት (>20%)' : 'Popular (>20%)') + '</option>' +
      '</select>' +
      '<select id="plMinSelect" class="pl-select" aria-label="Minutes played filter">' +
      '<option value="ALL"' + (S.plMin === 'ALL' ? ' selected' : '') + '>' + (ti ? 'ኵሉ ደቓይቕ (MIN)' : 'All Minutes') + '</option>' +
      '<option value="450"' + (S.plMin === '450' ? ' selected' : '') + '>450+ MIN</option>' +
      '<option value="900"' + (S.plMin === '900' ? ' selected' : '') + '>900+ MIN</option>' +
      '</select>' +
      '</div>';

    $('wire').innerHTML =
      gwBanner +
      filterBar +
      renderAbbrGlossaryHtml(ti) +
      '<div id="plTableHost">' + buildPlTableSectionHtml() + '</div>';
  }

  function todayUtcKey() {
    return new Date().toISOString().slice(0, 10);
  }

  function prevUtcKey(dayStr) {
    const d = new Date(dayStr + 'T00:00:00Z');
    d.setUTCDate(d.getUTCDate() - 1);
    return d.toISOString().slice(0, 10);
  }

  function readJsonStore(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (_) {
      return fallback;
    }
  }

  function writeJsonStore(key, val) {
    try {
      localStorage.setItem(key, JSON.stringify(val));
    } catch (_) {}
  }

  function loadPredState() {
    return readJsonStore(PRED_STORE_KEY, { picks: {}, streak: 0, best: 0, correct: 0 });
  }

  function scorePendingPredictions() {
    const results = S.scoreboard && S.scoreboard.results;
    if (!Array.isArray(results) || !results.length) return;
    const st = loadPredState();
    let changed = false;
    for (const m of results) {
      const id = String(m.id || '');
      const entry = id && st.picks[id];
      if (!entry || entry.scored || typeof m.homeScore !== 'number' || typeof m.awayScore !== 'number') continue;
      const actual = m.homeScore > m.awayScore ? 'home' : m.homeScore < m.awayScore ? 'away' : 'draw';
      entry.scored = true;
      entry.actual = actual;
      entry.won = entry.pick === actual;
      if (entry.won) {
        st.streak = (st.streak || 0) + 1;
        st.correct = (st.correct || 0) + 1;
        if (st.streak > (st.best || 0)) st.best = st.streak;
      } else {
        st.streak = 0;
      }
      changed = true;
    }
    if (changed) writeJsonStore(PRED_STORE_KEY, st);
  }

  const PREDICT_LEAGUES = new Set(['PL', 'PD', 'SA', 'CL']);

  function pickMatchOfTheDay() {
    const fixtures = (S.scoreboard && S.scoreboard.fixtures) || [];
    const nowMs = Date.now();
    const max72Ms = nowMs + 72 * 3600000;
    const upcoming = fixtures.filter((m) => {
      if (!m || !m.id || (m.status !== 'TIMED' && m.status !== 'SCHEDULED')) return false;
      if (!PREDICT_LEAGUES.has(String(m.comp || '').toUpperCase())) return false;
      const ms = new Date(m.utcDate || 0).getTime();
      return Number.isFinite(ms) && ms > nowMs - 600000;
    });
    if (!upcoming.length) return { match: null, within72h: false };

    const in72 = upcoming.filter((m) => new Date(m.utcDate).getTime() <= max72Ms);
    const pool = in72.length ? in72 : upcoming;
    const plRows = S.tables && S.tables.leagues && S.tables.leagues.PL;

    const rankOf = (club) => {
      if (!Array.isArray(plRows)) return 99;
      const k = normTeamKey(club);
      const r = plRows.find((x) => normTeamKey(x.team) === k);
      return r ? r.pos : 99;
    };

    const scoreMatch = (m) => {
      let sc = 10;
      if (m.comp === 'CL') sc = 100;
      else if (m.comp === 'PL') {
        const hr = rankOf(m.home);
        const ar = rankOf(m.away);
        sc = hr <= 6 && ar <= 6 ? 95 : hr <= 6 || ar <= 6 ? 70 : 55;
      } else if (m.comp === 'PD' || m.comp === 'SA') {
        sc = 45;
      }
      if (BIG_CLUB_RE.test(m.home)) sc += 18;
      if (BIG_CLUB_RE.test(m.away)) sc += 18;
      return sc;
    };

    const sorted = [...pool].sort(
      (a, b) => scoreMatch(b) - scoreMatch(a) || new Date(a.utcDate).getTime() - new Date(b.utcDate).getTime()
    );
    return { match: sorted[0], within72h: in72.length > 0 };
  }

  function decodePollDoc(doc) {
    const f = doc && doc.fields;
    if (!f) return { exists: false, home: 0, draw: 0, away: 0 };
    return {
      exists: true,
      home: fnum(f, 'home') || 0,
      draw: fnum(f, 'draw') || 0,
      away: fnum(f, 'away') || 0,
    };
  }

  async function loadPoll(matchId) {
    const id = String(matchId || '');
    if (!id || S.polls[id] || S.pollBusy[id]) return;
    S.pollBusy[id] = true;
    try {
      const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
      const timer = ctrl ? setTimeout(() => ctrl.abort(), 8000) : null;
      const res = await fetch(POLLS_API + '/' + encodeURIComponent(id), {
        cache: 'no-store',
        signal: ctrl ? ctrl.signal : undefined,
      }).finally(() => {
        if (timer) clearTimeout(timer);
      });
      if (res.status === 404) {
        S.polls[id] = { exists: false, home: 0, draw: 0, away: 0 };
      } else if (res.ok) {
        S.polls[id] = decodePollDoc(await res.json());
      }
    } catch (_) {
    } finally {
      S.pollBusy[id] = false;
      renderRetentionBar();
    }
  }

  async function castPollVote(match, choice) {
    const id = String(match && match.id || '');
    if (!id || !['home', 'draw', 'away'].includes(choice)) return;
    const st = loadPredState();
    if (st.picks[id]) return;

    st.picks[id] = { pick: choice, home: match.home, away: match.away, scored: false };
    writeJsonStore(PRED_STORE_KEY, st);

    const cur = S.polls[id] || { exists: false, home: 0, draw: 0, away: 0 };
    S.polls[id] = { ...cur, exists: true, [choice]: (cur[choice] || 0) + 1 };
    renderRetentionBar();

    const createPoll = () =>
      fetch(POLLS_API + '?documentId=' + encodeURIComponent(id), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fields: {
            home: { integerValue: String(choice === 'home' ? 1 : 0) },
            draw: { integerValue: String(choice === 'draw' ? 1 : 0) },
            away: { integerValue: String(choice === 'away' ? 1 : 0) },
          },
        }),
      });

    const commitIncrement = () =>
      fetch(COMMIT_API, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          writes: [
            {
              currentDocument: { exists: true },
              transform: {
                document: POLL_DOC_PREFIX + id,
                fieldTransforms: [{ fieldPath: choice, increment: { integerValue: '1' } }],
              },
            },
          ],
        }),
      });

    try {
      if (!cur.exists) {
        const createRes = await createPoll();
        if (createRes.status === 409) {
          await commitIncrement();
        }
      } else {
        const incRes = await commitIncrement();
        if (incRes.status === 404) {
          await createPoll();
        }
      }
      // Refresh authoritative counts silently
      const fresh = await fetch(POLLS_API + '/' + encodeURIComponent(id), { cache: 'no-store' });
      if (fresh.ok) {
        S.polls[id] = decodePollDoc(await fresh.json());
        renderRetentionBar();
      }
    } catch (_) {}
  }

  function dateHash(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return Math.abs(h);
  }

  function shuffleWithSeed(arr, seed) {
    const out = [...arr];
    let s = seed || 1;
    for (let i = out.length - 1; i > 0; i--) {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      const j = s % (i + 1);
      const tmp = out[i];
      out[i] = out[j];
      out[j] = tmp;
    }
    return out;
  }

  function getDailyQuizQuestion(dayStr) {
    const seed = dateHash('leon-daily-' + dayStr);
    const dynamicPool = [];

    if (S.fpl && Array.isArray(S.fpl.topScorers) && S.fpl.topScorers.length >= 4) {
      const top4 = S.fpl.topScorers.slice(0, 4);
      if (top4[0].g > top4[1].g) {
        const names = top4.map((p) => p.n + ' (' + trPlCode(p.t) + ')');
        const namesEn = top4.map((p) => p.n + ' (' + p.t + ')');
        dynamicPool.push({
          ti: 'መን እዩ ኣብዚ ሕጂ እዋን ኣብ ፕሪምየር ሊግ ብብዝሒ ሸቶታት ዝመርሕ ዘሎ?',
          en: 'Who currently leads the Premier League in goals?',
          optsTi: names,
          optsEn: namesEn,
          ans: 0,
        });
      }
    }
    if (S.fpl && Array.isArray(S.fpl.topAssists) && S.fpl.topAssists.length >= 4) {
      const top4 = S.fpl.topAssists.slice(0, 4);
      if (top4[0].a > top4[1].a) {
        const names = top4.map((p) => p.n + ' (' + trPlCode(p.t) + ')');
        const namesEn = top4.map((p) => p.n + ' (' + p.t + ')');
        dynamicPool.push({
          ti: 'መን እዩ ኣብዚ ሕጂ እዋን ኣብ ፕሪምየር ሊግ ብብዝሒ ሓገዝ ሸቶ ዝመርሕ ዘሎ?',
          en: 'Who currently leads the Premier League in assists?',
          optsTi: names,
          optsEn: namesEn,
          ans: 0,
        });
      }
    }
    if (S.tables && S.tables.leagues && Array.isArray(S.tables.leagues.PL) && S.tables.leagues.PL.length >= 4) {
      const top4 = S.tables.leagues.PL.slice(0, 4);
      if (top4[0].pts > top4[1].pts) {
        dynamicPool.push({
          ti: 'ኣየነይቲ ጋንታ እያ ኣብዚ ሕጂ እዋን ንሰሌዳ ፕሪምየር ሊግ ትመርሕ ዘላ?',
          en: 'Which club currently sits top of the Premier League table?',
          optsTi: top4.map((r) => CLUBS[normTeamKey(r.team)] || r.team),
          optsEn: top4.map((r) => r.team),
          ans: 0,
        });
      }
    }

    const useDynamic = dynamicPool.length > 0 && seed % 2 === 0;
    const rawQ = useDynamic ? dynamicPool[seed % dynamicPool.length] : VOCAB_QUIZ[seed % VOCAB_QUIZ.length];
    const indices = shuffleWithSeed([0, 1, 2, 3], seed + 17);
    const ansIdx = indices.indexOf(rawQ.ans);
    return {
      dayStr,
      q: S.lang === 'ti' ? rawQ.ti : rawQ.en,
      opts: indices.map((i) => (S.lang === 'ti' ? rawQ.optsTi[i] : rawQ.optsEn[i])),
      ans: ansIdx,
    };
  }

  function loadQuizState() {
    return readJsonStore(QUIZ_STORE_KEY, { lastDate: '', streak: 0, best: 0, answered: {} });
  }

  function answerDailyQuiz(choiceIdx) {
    const dayStr = todayUtcKey();
    const qst = loadQuizState();
    if (qst.answered && qst.answered[dayStr]) return;
    const q = getDailyQuizQuestion(dayStr);
    const ok = choiceIdx === q.ans;
    if (!qst.answered) qst.answered = {};
    qst.answered[dayStr] = { pick: choiceIdx, ok };
    if (ok) {
      const yest = prevUtcKey(dayStr);
      qst.streak = qst.lastDate === yest ? (qst.streak || 0) + 1 : 1;
      if (qst.streak > (qst.best || 0)) qst.best = qst.streak;
      qst.lastDate = dayStr;
    } else {
      qst.streak = 0;
      qst.lastDate = dayStr;
    }
    writeJsonStore(QUIZ_STORE_KEY, qst);
    renderRetentionBar();
  }

  function renderRetentionBar() {
    const box = $('retBar');
    if (!box) return;
    const ti = S.lang === 'ti';
    const { match, within72h } = pickMatchOfTheDay();
    if (match && !S.polls[String(match.id)]) loadPoll(match.id);

    const predSt = loadPredState();
    const dayStr = todayUtcKey();
    const quizSt = loadQuizState();
    const todayAns = quizSt.answered && quizSt.answered[dayStr];
    const showQuiz = S.quizOpen === null ? !within72h : S.quizOpen;

    let predHtml = '';
    if (match) {
      const mId = String(match.id);
      const userPick = predSt.picks && predSt.picks[mId] ? predSt.picks[mId].pick : '';
      const poll = S.polls[mId] || { home: 0, draw: 0, away: 0 };
      const tot = (poll.home || 0) + (poll.draw || 0) + (poll.away || 0);
      const hp = tot ? Math.round((poll.home / tot) * 100) : 0;
      const dp = tot ? Math.round((poll.draw / tot) * 100) : 0;
      const ap = tot ? Math.max(0, 100 - hp - dp) : 0;
      const pickLabel =
        userPick === 'home'
          ? trClub(match.home)
          : userPick === 'away'
            ? trClub(match.away)
            : userPick === 'draw'
              ? ti ? 'ማዕረ' : 'DRAW'
              : '';
      const pctText = tot
        ? hp + '% · ' + dp + '% · ' + ap + '% · ' + tot + (ti ? ' ድምጺ' : tot === 1 ? ' vote' : ' votes')
        : ti ? 'ቀዳማይ ድምጺ ሃብ' : 'Be first to vote';

      predHtml =
        '<div class="pred">' +
        '<div class="pred-l1">' +
        '<div class="pred-match"><span class="pred-tag">[PREDICT]</span>' +
        '<span class="sb-st">' + esc(localDayTime(match.utcDate)) + '</span>' +
        '<span class="pred-tm">' + esc(trClub(match.home)) + ' vs ' + esc(trClub(match.away)) + '</span></div>' +
        '<div class="pred-meta">' +
        (pickLabel ? '<span class="pred-badge">' + (ti ? 'ምርጫኻ: ' : 'YOUR PICK: ') + esc(pickLabel) + '</span>' : '') +
        (predSt.streak > 0 ? '<span class="pred-stk">STREAK: ' + predSt.streak + 'W</span>' : '') +
        '<button class="q-tog' + (showQuiz ? ' on' : '') + (todayAns ? ' done' : '') + '" type="button" data-qtog="1">' +
        (todayAns ? '[QUIZ ✓]' : '[QUIZ]') +
        '</button>' +
        '</div></div>' +
        '<div class="pred-l2">' +
        '<button class="pred-btn' + (userPick === 'home' ? ' pick' : '') + '" type="button" data-pred="home" data-mid="' + esc(mId) + '"' + (userPick ? ' disabled' : '') + '>[' + esc(ti ? 'ዓዲ ገዛ' : 'HOME') + ']</button>' +
        '<button class="pred-btn' + (userPick === 'draw' ? ' pick' : '') + '" type="button" data-pred="draw" data-mid="' + esc(mId) + '"' + (userPick ? ' disabled' : '') + '>[' + esc(ti ? 'ማዕረ' : 'DRAW') + ']</button>' +
        '<button class="pred-btn' + (userPick === 'away' ? ' pick' : '') + '" type="button" data-pred="away" data-mid="' + esc(mId) + '"' + (userPick ? ' disabled' : '') + '>[' + esc(ti ? 'ጋሻ' : 'AWAY') + ']</button>' +
        '<span class="pred-pct">' + esc(pctText) + '</span>' +
        '</div></div>';
    } else {
      predHtml =
        '<div class="pred"><div class="pred-l1">' +
        '<div class="pred-match"><span class="pred-tag">[QUIZ]</span><span class="sb-st">' + (ti ? 'ዕለታዊ ሕቶ ኩዕሶ እግሪ' : 'DAILY 60-SEC FOOTBALL QUIZ') + '</span></div>' +
        '<div class="pred-meta">' +
        (quizSt.streak > 0 ? '<span class="pred-stk">STREAK: ' + quizSt.streak + 'D</span>' : '') +
        '<button class="q-tog' + (showQuiz ? ' on' : '') + '" type="button" data-qtog="1">' + (showQuiz ? '[HIDE]' : '[QUIZ]') + '</button>' +
        '</div></div></div>';
    }

    let quizHtml = '';
    if (showQuiz) {
      const q = getDailyQuizQuestion(dayStr);
      const keys = ['A', 'B', 'C', 'D'];
      const optsHtml = q.opts
        .map((opt, idx) => {
          let cls = 'quiz-opt';
          if (todayAns) {
            if (idx === q.ans) cls += ' ok';
            else if (idx === todayAns.pick && !todayAns.ok) cls += ' bad';
          }
          return (
            '<button class="' + cls + '" type="button" data-qopt="' + idx + '"' + (todayAns ? ' disabled' : '') + '>' +
            '<span class="qk">[' + keys[idx] + ']</span><span>' + esc(opt) + '</span></button>'
          );
        })
        .join('');
      const shareQuiz =
        quizSt.streak > 0
          ? ti
            ? 'ፊስካ ስፖርት ዕለታዊ ሕቶ፡ ' + quizSt.streak + ' መዓልቲ ተኸታታሊ ዓወት!'
            : 'Fiska Sport Daily Quiz: ' + quizSt.streak + '-day streak!'
          : ti
            ? 'ፊስካ ስፖርት ዕለታዊ ሕቶ ኩዕሶ እግሪ ተጻዊተ!'
            : 'Just played the Fiska Sport Daily Quiz!';
      const statusMsg = todayAns
        ? todayAns.ok
          ? ti ? '✓ ቅኑዕ መልሲ! · ተኸታታሊ: ' + quizSt.streak + ' መዓልቲ' : '✓ CORRECT! · QUIZ STREAK: ' + quizSt.streak + 'D'
          : ti ? '✕ ጌጋ — ጽባሕ ዳግማይ ፈትን!' : '✕ MISSED — TRY AGAIN TOMORROW!'
        : ti ? '1 ሕቶ ኣብ መዓልቲ · QUIZ STREAK: ' + (quizSt.streak || 0) + 'D' : '1 QUESTION / DAY · QUIZ STREAK: ' + (quizSt.streak || 0) + 'D';

      quizHtml =
        '<div class="quiz">' +
        '<div class="quiz-hd"><span class="pred-tag">[DAILY QUIZ · ' + esc(dayStr) + ']</span><span class="sb-st">' + esc(statusMsg) + '</span></div>' +
        '<div class="quiz-q">' + esc(q.q) + '</div>' +
        '<div class="quiz-opts">' + optsHtml + '</div>' +
        '<div class="quiz-ft">' +
        (todayAns ? '<button class="shr" type="button" data-sbshr="' + esc(shareQuiz) + '">' + (ti ? 'ውጽኢት ኣካፍል' : 'Share Score') + '</button>' : '<span>' + (ti ? 'ሓደ መልሲ ምረጽ' : 'Tap an answer') + '</span>') +
        '<span>' + (ti ? 'ዝበለጸ ተኸታታሊ: ' : 'BEST: ') + (quizSt.best || 0) + 'D</span>' +
        '</div></div>';
    }

    box.classList.remove('hide');
    box.innerHTML = predHtml + quizHtml;
  }

  function render() {
    syncLiveBadge();
    renderGlossary();
    if (S.filter === 'TABLES') {
      renderTables();
    } else if (S.filter === 'PL_STATS') {
      renderPlStats();
    } else if (S.filter === 'RESULTS' || S.filter === 'FIXTURES') {
      renderScoreboard(S.filter);
    } else {
      renderArticles();
    }
  }

  function setUpdated(ts) {
    if ($('updAt')) $('updAt').textContent = hhmm(ts || new Date().toISOString());
  }

  function fetchJson(url, ms) {
    const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), ms || 12000) : null;
    return fetch(url, { cache: 'no-store', signal: ctrl ? ctrl.signal : undefined })
      .then((r) => {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      })
      .finally(() => {
        if (timer) clearTimeout(timer);
      });
  }

  function readCache() {
    try {
      const raw = localStorage.getItem(CACHE_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (_) {
      return null;
    }
  }

  function writeCache(ts) {
    try {
      localStorage.setItem(CACHE_KEY, JSON.stringify({ ts, items: S.items, scoreboard: S.scoreboard }));
    } catch (_) {}
  }

  async function loadAll(bypass) {
    const btn = $('btnRef');
    if (btn) btn.disabled = true;

    const cached = readCache();
    if (cached && Array.isArray(cached.items) && cached.items.length) {
      S.items = cached.items;
      if (cached.scoreboard) S.scoreboard = cached.scoreboard;
      lastSyncTs = cached.ts || 0;
      setUpdated(new Date(cached.ts).toISOString());
      render();
      if (!bypass && Date.now() - cached.ts < CACHE_TTL) {
        if (btn) btn.disabled = false;
        return;
      }
    } else {
      $('meta').textContent = 'SYNCING...';
    }

    const artPromise = fetchJson(ARTICLES_API, 12000)
      .then((data) => {
        const docs = Array.isArray(data.documents) ? data.documents : [];
        const parsed = docs.map(decodeDoc).filter(Boolean);
        S.items = parsed.length ? parsed : FALLBACK_ARTICLES;
        const now = Date.now();
        lastSyncTs = now;
        setUpdated(new Date(now).toISOString());
        writeCache(now);
        render();
      })
      .catch(() => {
        if (!S.items.length) S.items = FALLBACK_ARTICLES;
        setUpdated();
        render();
      });

    const sbPromise = fetchJson(SCOREBOARD_API, 12000)
      .then((data) => {
        if (data) {
          S.scoreboard = decodeScoreboard(data);
          writeCache(Date.now());
          syncLiveBadge();
          if (S.filter === 'RESULTS' || S.filter === 'FIXTURES') render();
        }
      })
      .catch(() => {});

    await Promise.allSettled([artPromise, sbPromise]);
    if (btn) btn.disabled = false;
  }

  async function loadTables(bypass) {
    if (S.tablesLoading) return;
    try {
      const raw = localStorage.getItem(TABLES_CACHE_KEY);
      if (raw) {
        const cached = JSON.parse(raw);
        if (cached && cached.tables) {
          S.tables = cached.tables;
          if (S.filter === 'TABLES' || S.filter === 'FIXTURES' || S.filter === 'RESULTS') render();
          if (!bypass && Date.now() - cached.ts < FPL_CACHE_TTL) return;
        }
      }
    } catch (_) {}

    S.tablesLoading = true;
    if (S.filter === 'TABLES' && !S.tables) renderTables();
    try {
      const doc = await fetchJson(TABLES_API, 12000);
      const parsed = decodeTables(doc);
      if (parsed) {
        S.tables = parsed;
        try {
          localStorage.setItem(TABLES_CACHE_KEY, JSON.stringify({ ts: Date.now(), tables: S.tables }));
        } catch (_) {}
      }
    } catch (_) {
    } finally {
      S.tablesLoading = false;
      if (S.filter === 'TABLES' || S.filter === 'FIXTURES' || S.filter === 'RESULTS') render();
    }
  }

  async function loadFpl(bypass) {
    try {
      const raw = localStorage.getItem(FPL_CACHE_KEY);
      if (raw) {
        const c = JSON.parse(raw);
        if (c && c.fpl) {
          S.fpl = c.fpl;
          if (S.filter === 'PL_STATS') renderPlStats();
          if (!bypass && Date.now() - c.ts < FPL_CACHE_TTL) return;
        }
      }
    } catch (_) {}

    S.fplLoading = true;
    if (S.filter === 'PL_STATS' && !S.fpl) renderPlStats();
    try {
      const doc = await fetchJson(FPL_API, 12000);
      const parsed = decodeFpl(doc);
      if (parsed) {
        S.fpl = parsed;
        try {
          localStorage.setItem(FPL_CACHE_KEY, JSON.stringify({ ts: Date.now(), fpl: S.fpl }));
        } catch (_) {}
      }
    } catch (_) {
    } finally {
      S.fplLoading = false;
      if (S.filter === 'PL_STATS') renderPlStats();
    }
  }

  function setLang(l) {
    S.lang = l;
    S.itemLang = {};
    $('langTi').classList.toggle('on', l === 'ti');
    $('langEn').classList.toggle('on', l === 'en');
    if ($('ftrSlogan')) $('ftrSlogan').textContent = l === 'ti' ? '24/7 ዜናታት ስፖርት' : '24/7 Sports News';
    if (typeof syncFooterLanguage === 'function') syncFooterLanguage(l);
    if (S.activeHubSlug && $('hubView') && !$('hubView').classList.contains('hide')) {
      openHubPage(S.activeHubSlug, { push: false });
      return;
    }
    if (S.activeArticleId && $('articleView') && !$('articleView').classList.contains('hide')) {
      openArticlePage(S.activeArticleId, { push: false });
      return;
    }
    render();
  }

  $('langTi').addEventListener('click', () => setLang('ti'));
  $('langEn').addEventListener('click', () => setLang('en'));
  if ($('btnGloss')) {
    $('btnGloss').addEventListener('click', () => {
      S.glossOpen = !S.glossOpen;
      renderGlossary();
    });
  }
  if ($('btnRef')) {
    $('btnRef').addEventListener('click', () => {
      if (S.filter === 'TABLES') loadTables(true);
      if (S.filter === 'PL_STATS') loadFpl(true);
      loadLivePl();
      loadAll(true);
    });
  }
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
  $('liveTag').addEventListener('click', () => {
    const strip = $('liveStrip');
    if (strip && !strip.classList.contains('hide')) {
      strip.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      return;
    }
    S.filter = 'FIXTURES';
    S.league = 'ALL';
    document.querySelectorAll('.flt').forEach((x) => x.classList.toggle('on', x.dataset.f === 'FIXTURES'));
    render();
  });
  if ($('liveStrip')) {
    $('liveStrip').addEventListener('click', (e) => {
      const card = e.target.closest('[data-liveid]');
      if (!card) return;
      const lid = card.dataset.liveid;
      S.openLiveId = S.openLiveId === lid ? '' : lid;
      renderLiveStrip();
    });
  }

  document.querySelectorAll('.flt').forEach((b) => {
    b.addEventListener('click', () => {
      if (typeof closeSecondaryViews === 'function') closeSecondaryViews({ push: true });
      S.filter = b.dataset.f;
      S.openMatch = '';
      document.querySelectorAll('.flt').forEach((x) => x.classList.toggle('on', x === b));
      if (S.filter === 'TABLES') loadTables(false);
      if (S.filter === 'PL_STATS') loadFpl(false);
      render();
    });
  });

  if ($('retBar')) {
    $('retBar').addEventListener('click', (e) => {
      const qtog = e.target.closest('[data-qtog]');
      if (qtog) {
        const { within72h } = pickMatchOfTheDay();
        const cur = S.quizOpen === null ? !within72h : S.quizOpen;
        S.quizOpen = !cur;
        renderRetentionBar();
        return;
      }
      const pbtn = e.target.closest('[data-pred]');
      if (pbtn) {
        const { match } = pickMatchOfTheDay();
        if (match && String(match.id) === pbtn.dataset.mid) {
          castPollVote(match, pbtn.dataset.pred);
        }
        return;
      }
      const qopt = e.target.closest('[data-qopt]');
      if (qopt) {
        answerDailyQuiz(Number(qopt.dataset.qopt));
        return;
      }
      const shr = e.target.closest('[data-sbshr]');
      if (shr) {
        shareText(shr.dataset.sbshr, shr);
      }
    });
  }

  $('lgBar').addEventListener('click', (e) => {
    const b = e.target.closest('[data-lg]');
    if (!b) return;
    S.league = b.dataset.lg;
    render();
  });

  $('wire').addEventListener('click', (e) => {
    const admEdit = e.target.closest('[data-admedit]');
    if (admEdit) {
      openInlineEditor(admEdit.dataset.admedit);
      return;
    }
    const admHide = e.target.closest('[data-admhide]');
    if (admHide) {
      hideArticleAdmin(admHide.dataset.admhide);
      return;
    }
    const admTag = e.target.closest('[data-admtag]');
    if (admTag) {
      const t = admTag.dataset.admtag;
      S.editTag = S.editTag === t ? '' : t;
      renderArticles();
      return;
    }
    const admSave = e.target.closest('[data-admsave]');
    if (admSave) {
      saveInlineEdit(admSave.dataset.admsave);
      return;
    }
    const admCancel = e.target.closest('[data-admcancel]');
    if (admCancel) {
      S.editId = '';
      S.editErr = '';
      renderArticles();
      return;
    }
    const tblLg = e.target.closest('[data-tbllg]');
    if (tblLg) {
      S.tblLeague = tblLg.dataset.tbllg;
      renderTables();
      return;
    }
    const plTab = e.target.closest('[data-pltab]');
    if (plTab) {
      S.plTab = plTab.dataset.pltab;
      S.plSort = '';
      S.plDir = 'desc';
      S.plLimit = 50;
      S.openPlayer = 0;
      renderPlStats();
      return;
    }
    const plPos = e.target.closest('[data-plpos]');
    if (plPos) {
      S.plPos = plPos.dataset.plpos;
      S.plLimit = 50;
      S.openPlayer = 0;
      renderPlStats();
      return;
    }
    const plClub = e.target.closest('[data-plclub]');
    if (plClub) {
      S.plClub = plClub.dataset.plclub;
      S.plLimit = 50;
      S.openPlayer = 0;
      renderPlStats();
      return;
    }
    const plSort = e.target.closest('[data-plsort]');
    if (plSort) {
      const k = plSort.dataset.plsort;
      const curSort = S.plSort || getPlPresetDef(S.plTab, S.lang === 'ti').defaultSort;
      if (curSort === k) {
        S.plDir = S.plDir === 'desc' ? 'asc' : 'desc';
      } else {
        S.plSort = k;
        S.plDir = 'desc';
      }
      renderPlTableOnly();
      return;
    }
    const plMore = e.target.closest('[data-plmore]');
    if (plMore) {
      S.plLimit = plMore.dataset.plmore === 'ALL' ? 1000 : S.plLimit + 50;
      renderPlTableOnly();
      return;
    }
    const sbShr = e.target.closest('[data-sbshr]');
    if (sbShr) {
      shareText(sbShr.dataset.sbshr, sbShr);
      return;
    }
    const plRow = e.target.closest('[data-plid]');
    if (plRow) {
      const pid = Number(plRow.dataset.plid) || 0;
      S.openPlayer = S.openPlayer === pid ? 0 : pid;
      renderPlTableOnly();
      return;
    }
    const mRow = e.target.closest('[data-mkey]');
    if (mRow) {
      const k = mRow.dataset.mkey;
      S.openMatch = S.openMatch === k ? '' : k;
      if (S.openMatch && !S.tables) loadTables(false);
      renderScoreboard(S.filter);
      return;
    }
    const shr = e.target.closest('[data-shr]');
    if (shr) {
      const it = S.items.find((x) => x.id === shr.dataset.shr);
      if (it) {
        const lang = S.itemLang[it.id] || S.lang;
        const useEn = lang === 'en' || !it.tiBody;
        const body = useEn ? it.enBody || it.tiBody : it.tiBody;
        shareText(body, shr);
      }
      return;
    }
    const tog = e.target.closest('[data-tog]');
    if (!tog) return;
    const id = tog.dataset.tog;
    const it = S.items.find((x) => x.id === id);
    const cur = S.itemLang[id] || S.lang;
    const eff = cur === 'en' || !(it && it.tiBody) ? 'en' : 'ti';
    S.itemLang[id] = eff === 'en' ? 'ti' : 'en';
    render();
  });

  $('wire').addEventListener('change', (e) => {
    const id = e.target && e.target.id;
    if (id === 'plTabSelect') {
      S.plTab = e.target.value || 'SCORERS';
      S.plSort = '';
      S.plLimit = 50;
      S.openPlayer = 0;
      renderPlTableOnly();
    } else if (id === 'plClubSelect') {
      S.plClub = e.target.value || 'ALL';
      S.plLimit = 50;
      S.openPlayer = 0;
      renderPlTableOnly();
    } else if (id === 'plPosSelect') {
      S.plPos = e.target.value || 'ALL';
      S.plLimit = 50;
      S.openPlayer = 0;
      renderPlTableOnly();
    } else if (id === 'plPriceSelect') {
      S.plPrice = e.target.value || 'ALL';
      S.plLimit = 50;
      S.openPlayer = 0;
      renderPlTableOnly();
    } else if (id === 'plOwnSelect') {
      S.plOwn = e.target.value || 'ALL';
      S.plLimit = 50;
      S.openPlayer = 0;
      renderPlTableOnly();
    } else if (id === 'plMinSelect') {
      S.plMin = e.target.value || 'ALL';
      S.plLimit = 50;
      S.openPlayer = 0;
      renderPlTableOnly();
    }
  });

  $('wire').addEventListener('input', (e) => {
    if (e.target && e.target.id === 'plSearch') {
      S.plQuery = e.target.value || '';
      S.plLimit = 50;
      S.openPlayer = 0;
      renderPlTableOnly();
      return;
    }
    if (e.target && e.target.id === 'sbSearch') {
      const pos = e.target.selectionStart || 0;
      S.sbQuery = e.target.value || '';
      renderScoreboard(S.filter);
      const inp = $('sbSearch');
      if (inp) { inp.focus(); inp.setSelectionRange(pos, pos); }
      return;
    }
    if (e.target && e.target.id === 'tblSearch') {
      const pos = e.target.selectionStart || 0;
      S.tblQuery = e.target.value || '';
      renderTables();
      const inp = $('tblSearch');
      if (inp) { inp.focus(); inp.setSelectionRange(pos, pos); }
      return;
    }
    if (e.target && e.target.id === 'admEditTitle') {
      S.editTitle = e.target.value || '';
      return;
    }
    if (e.target && e.target.id === 'admEditBody') {
      S.editBody = e.target.value || '';
      autoSizeTextarea(e.target);
    }
  });

  $('wire').addEventListener('keydown', (e) => {
    if (!S.editId) return;
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      saveInlineEdit(S.editId);
    } else if (e.key === 'Escape') {
      S.editId = '';
      S.editErr = '';
      renderArticles();
    }
  });

  if ($('adminBar')) {
    $('adminBar').addEventListener('click', (e) => {
      if (e.target.closest('#admUnlockBtn')) {
        const inp = $('admKeyIn');
        unlockAdminWithKey(inp ? inp.value : '');
        return;
      }
      if (e.target.closest('#admCancelBtn')) {
        S.adminPrompt = false;
        S.adminMsg = '';
        renderAdminBar();
        return;
      }
      if (e.target.closest('#admUneditedBtn')) {
        S.adminUneditedFirst = !S.adminUneditedFirst;
        renderAdminBar();
        renderArticles();
        return;
      }
      if (e.target.closest('#admExportBtn')) {
        exportAdminDpo();
        return;
      }
      if (e.target.closest('#admLockBtn')) {
        lockAdmin();
      }
    });
    $('adminBar').addEventListener('keydown', (e) => {
      if (e.target && e.target.id === 'admKeyIn' && e.key === 'Enter') {
        e.preventDefault();
        unlockAdminWithKey(e.target.value);
      }
    });
  }

  let ftrTapCount = 0;
  let ftrTapTimer = null;
  if ($('ftrBrand')) {
    $('ftrBrand').addEventListener('click', () => {
      ftrTapCount += 1;
      if (ftrTapTimer) clearTimeout(ftrTapTimer);
      ftrTapTimer = setTimeout(() => {
        ftrTapCount = 0;
      }, 3000);
      if (ftrTapCount >= 5) {
        ftrTapCount = 0;
        if (!S.adminKey) {
          S.adminPrompt = true;
          S.adminMsg = '';
          renderAdminBar();
          const inp = $('admKeyIn');
          if (inp) inp.focus();
          window.scrollTo({ top: 0, behavior: 'smooth' });
        } else {
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }
      }
    });
  }

  function initAdminMode() {
    try {
      const savedKey = String(localStorage.getItem(ADMIN_KEY_STORE) || '').trim();
      if (savedKey) {
        S.adminKey = savedKey;
        renderAdminBar();
        fetchAdminDpoCount();
        return;
      }
    } catch (_) {}
    try {
      const sp = new URLSearchParams(window.location.search || '');
      if (sp.get('admin') === '1') {
        S.adminPrompt = true;
        renderAdminBar();
      }
    } catch (_) {}
  }

  window.__leonHandleBack = () => {
    if (S.editId) {
      S.editId = '';
      S.editErr = '';
      renderArticles();
      return true;
    }
    if (S.glossOpen) {
      S.glossOpen = false;
      renderGlossary();
      return true;
    }
    if (S.openPlayer) {
      S.openPlayer = 0;
      renderPlTableOnly();
      return true;
    }
    if (S.openMatch) {
      S.openMatch = '';
      render();
      return true;
    }
    if (S.filter !== 'ALL') {
      S.filter = 'ALL';
      S.league = 'ALL';
      document.querySelectorAll('.flt').forEach((x) => x.classList.toggle('on', x.dataset.f === 'ALL'));
      render();
      return true;
    }
    return false;
  };

  let resumeRefreshTimer = null;
  function maybeRefreshOnReturn() {
    if (S.editId) return;
    if (document.visibilityState && document.visibilityState !== 'visible') return;
    if (Date.now() - lastSyncTs < CACHE_TTL) return;
    if (resumeRefreshTimer) return;
    resumeRefreshTimer = setTimeout(() => {
      resumeRefreshTimer = null;
      loadAll(true);
      if (Date.now() - lastLiveTs >= LIVE_POLL_MS) loadLivePl();
      if (S.filter === 'TABLES') loadTables(true);
      if (S.filter === 'PL_STATS') loadFpl(true);
    }, 350);
  }
  document.addEventListener('visibilitychange', maybeRefreshOnReturn);
  window.addEventListener('focus', maybeRefreshOnReturn);

  // 60s Live PL refresh ONLY while tab is visible AND at least one live match is active
  setInterval(() => {
    if (S.editId) return;
    if (document.visibilityState && document.visibilityState !== 'visible') return;
    if (!getLiveMatches().length) return;
    loadLivePl();
  }, LIVE_POLL_MS);

  // Gentle 3-minute foreground auto-refresh so open tabs update automatically (0 background polling)
  setInterval(() => {
    if (S.editId) return;
    if (document.visibilityState && document.visibilityState !== 'visible') return;
    if (Date.now() - lastSyncTs < AUTO_POLL_MS) return;
    loadAll(true);
    if (S.filter === 'TABLES') loadTables(true);
    if (S.filter === 'PL_STATS') loadFpl(true);
  }, AUTO_POLL_MS);

  // Persisted referee whistle mute/toggle + per-match cooldown for KICKOFF/HT/FT/RED_CARD/VAR
  const WHISTLE_MUTE_KEY = 'leon_whistle_muted';
  const WHISTLE_COOLDOWN_MS = 5 * 60 * 1000;
  const WHISTLE_STATES = new Set(['KICKOFF', 'HT', 'FT', 'RED_CARD', 'VAR']);
  const whistleCooldowns = new Map();
  let whistleMuted = false;
  try {
    whistleMuted = localStorage.getItem(WHISTLE_MUTE_KEY) === '1';
  } catch (_) {}

  function syncWhistleBtn() {
    const btn = $('btnWhistle');
    if (!btn) return;
    btn.textContent = whistleMuted ? '[MUTED]' : '[SFX ON]';
    btn.setAttribute('aria-pressed', whistleMuted ? 'false' : 'true');
    btn.classList.toggle('on', !whistleMuted);
  }

  function playWhistleTone() {
    if (whistleMuted) return;
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      const ctx = new AC();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(2850, ctx.currentTime);
      osc.frequency.linearRampToValueAtTime(3150, ctx.currentTime + 0.08);
      osc.frequency.linearRampToValueAtTime(2800, ctx.currentTime + 0.18);
      gain.gain.setValueAtTime(0.001, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.08, ctx.currentTime + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.22);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.23);
    } catch (_) {}
  }

  function triggerWhistleForMatchState(matchId, state) {
    const st = String(state || '').toUpperCase();
    if (whistleMuted || !WHISTLE_STATES.has(st)) return false;
    const key = String(matchId || 'match') + ':' + st;
    const now = Date.now();
    const last = whistleCooldowns.get(key) || 0;
    if (now - last < WHISTLE_COOLDOWN_MS) return false;
    whistleCooldowns.set(key, now);
    playWhistleTone();
    return true;
  }

  if ($('btnWhistle')) {
    syncWhistleBtn();
    $('btnWhistle').addEventListener('click', () => {
      whistleMuted = !whistleMuted;
      try {
        localStorage.setItem(WHISTLE_MUTE_KEY, whistleMuted ? '1' : '0');
      } catch (_) {}
      syncWhistleBtn();
      if (!whistleMuted) playWhistleTone();
    });
  }
  window.__leonTriggerWhistle = triggerWhistleForMatchState;

  // 3-sport filter pills + dedicated clickable ?article=<id> reader with Related News (ተመሳሰልቲ ዜናታት)
  S.sportFilter = 'ALL';
  function detectItemSport(it) {
    const sp = String(it?.sport || '').toLowerCase();
    if (sp === 'cycling' || sp === 'athletics' || sp === 'football') return sp;
    const tg = String(it?.tag || '').toUpperCase();
    if (tg === 'CYC') return 'cycling';
    if (tg === 'ATHL') return 'athletics';
    return 'football';
  }

  const HUBS_CATALOG = [
    { slug: 'arsenal', kind: 'club', tiName: 'ኣርሰናል', enName: 'Arsenal', sport: 'football', league: 'PL', aliasesTi: ['ኣርሰናል'], aliasesEn: ['Arsenal', 'Gunners'], introTi: 'ኣርሰናል ኣብ ሰሜን ለንደን እትርከብ ታሪኻዊት ክለብ ፕሪምየር ሊግ እንግሊዝ እያ። ኣብዚ ገጽ ኩሉ እዋናዊ ዜናታት፣ ውጽኢት ጸወታታትን ሰሌዳ ኣርሰናልን ብትግርኛ ክትከታተሉ ትኽእሉ።', introEn: 'Arsenal is a historic North London club competing in the English Premier League. Follow all the latest Arsenal news, match results, fixtures, and standings.' },
    { slug: 'manchester-united', kind: 'club', tiName: 'ማንቸስተር ዩናይትድ', enName: 'Manchester United', sport: 'football', league: 'PL', aliasesTi: ['ማንቸስተር ዩናይትድ', 'ማን ዩናይትድ'], aliasesEn: ['Manchester United', 'Man United', 'Man Utd'], introTi: 'ማንቸስተር ዩናይትድ ኣብ ኦልድ ትራፎርድ እትጻወት ዓባይ ክለብ ፕሪምየር ሊግ እንግሊዝ እያ። እዋናዊ ዜናታት ዝውውር፣ ውጽኢት ጸወታታትን ጸብጻባትን ማንቸስተር ዩናይትድ ኣብዚ ይርከቡ።', introEn: 'Manchester United is one of England\'s most decorated Premier League clubs, based at Old Trafford. Read all latest news, transfers, and match updates here.' },
    { slug: 'liverpool', kind: 'club', tiName: 'ሊቨርፑል', enName: 'Liverpool', sport: 'football', league: 'PL', aliasesTi: ['ሊቨርፑል'], aliasesEn: ['Liverpool'], introTi: 'ሊቨርፑል ኣብ ስታድዩም ኣንፊልድ እትጻወት ብርቱዕ ክለብ ፕሪምየር ሊግን ኤውሮጳን እያ። ኩሉ ዜናታት፣ ውጽኢትን መደብ ጸወታታት ሊቨርፑልን ብትግርኛ ኣብዚ ተኸታተሉ።', introEn: 'Liverpool FC competes in the English Premier League and European competitions from Anfield. Explore the latest Liverpool news, results, and league standings.' },
    { slug: 'chelsea', kind: 'club', tiName: 'ቸልሲ', enName: 'Chelsea', sport: 'football', league: 'PL', aliasesTi: ['ቸልሲ', 'ቼልሲ'], aliasesEn: ['Chelsea'], introTi: 'ቸልሲ ኣብ ምዕራብ ለንደን (ስታምፎርድ ብሪጅ) እትርከብ ክለብ ፕሪምየር ሊግ እንግሊዝ እያ። እዋናዊ ዜናታት፣ ዝውውር ተጻወትትን ውጽኢት ጸወታታት ቸልሲን ኣብዚ ይቐርቡ።', introEn: 'Chelsea FC is a West London Premier League club playing at Stamford Bridge. Stay updated with Chelsea news, fixtures, results, and squad updates.' },
    { slug: 'manchester-city', kind: 'club', tiName: 'ማንቸስተር ሲቲ', enName: 'Manchester City', sport: 'football', league: 'PL', aliasesTi: ['ማንቸስተር ሲቲ', 'ማን ሲቲ'], aliasesEn: ['Manchester City', 'Man City'], introTi: 'ማንቸስተር ሲቲ ኣብ ፕሪምየር ሊግ እንግሊዝን ሻምፕዮንስ ሊግ ኤውሮጳን እትወዳደር ዓባይ ክለብ እያ። ኩሉ ዜናታትን ውጽኢት ጸወታታት ማንቸስተር ሲቲን ኣብዚ ክትረኽቡ ትኽእሉ።', introEn: 'Manchester City competes at the top of the Premier League and UEFA Champions League from the Etihad Stadium. Follow City news, results, and standings here.' },
    { slug: 'tottenham', kind: 'club', tiName: 'ቶተንሃም', enName: 'Tottenham', sport: 'football', league: 'PL', aliasesTi: ['ቶተንሃም', 'ቶተንሃም ሆትስፐር'], aliasesEn: ['Tottenham', 'Tottenham Hotspur', 'Spurs'], introTi: 'ቶተንሃም ሆትስፐር ኣብ ሰሜን ለንደን እትርከብ ፍልጥቲ ክለብ ፕሪምየር ሊግ እንግሊዝ እያ። ዜናታት፣ ውጽኢት ጸወታታትን ሓበሬታ ጋንታ ቶተንሃምን ብትግርኛ ኣብዚ ኣለዉ።', introEn: 'Tottenham Hotspur is a North London club competing in the English Premier League. Browse all Tottenham news, fixtures, and match reports.' },
    { slug: 'barcelona', kind: 'club', tiName: 'ባርሴሎና', enName: 'Barcelona', sport: 'football', league: 'PD', aliasesTi: ['ባርሴሎና', 'ባርሳ'], aliasesEn: ['Barcelona', 'FC Barcelona', 'Barca'], introTi: 'ባርሴሎና ኣብ ላ ሊጋ እስጳኛን ሻምፕዮንስ ሊግ ኤውሮጳን እትጻወት ዓባይ ክለብ እያ። ኩሉ እዋናዊ ዜናታት፣ ዝውውርን ውጽኢት ጸወታታት ባርሴሎናን ብትግርኛ ኣብዚ ይቐርብ።', introEn: 'FC Barcelona is one of Spain\'s iconic La Liga and European football clubs. Follow all Barcelona news, match results, standings, and transfer stories.' },
    { slug: 'real-madrid', kind: 'club', tiName: 'ሪያል ማድሪድ', enName: 'Real Madrid', sport: 'football', league: 'PD', aliasesTi: ['ሪያል ማድሪድ'], aliasesEn: ['Real Madrid'], introTi: 'ሪያል ማድሪድ ኣብ ላ ሊጋ እስጳኛን ሻምፕዮንስ ሊግ ኤውሮጳን ብብዝሒ ዋንጫታት ዝመርሕ ታሪኻዊ ክለብ እያ። ዜናታት፣ ጸብጻባትን ውጽኢት ሪያል ማድሪድን ኣብዚ ተኸታተሉ።', introEn: 'Real Madrid is the most decorated club in La Liga and UEFA Champions League history. Read the latest Real Madrid news, match summaries, and standings.' },
    { slug: 'inter', kind: 'club', tiName: 'ኢንተር ሚላን', enName: 'Inter', sport: 'football', league: 'SA', aliasesTi: ['ኢንተር ሚላን', 'ኢንተር'], aliasesEn: ['Inter Milan', 'Internazionale', 'Inter'], introTi: 'ኢንተር ሚላን ኣብ ሰሪ ኣ ጣልያንን ውድድራት ኤውሮጳን እትወዳደር ዓባይ ክለብ ሚላን እያ። ኩሉ እዋናዊ ዜናታትን ውጽኢት ጸወታታት ኢንተር ሚላንን ብትግርኛ ኣብዚ ይርከብ።', introEn: 'Inter Milan (FC Internazionale Milano) is a powerhouse in Italian Serie A and European football. Track Inter news, results, and Serie A standings.' },
    { slug: 'ac-milan', kind: 'club', tiName: 'ኤሲ ሚላን', enName: 'AC Milan', sport: 'football', league: 'SA', aliasesTi: ['ኤሲ ሚላን'], aliasesEn: ['AC Milan', 'Milan'], introTi: 'ኤሲ ሚላን ኣብ ስታድዩም ሳን ሲሮ እትጻወት ታሪኻዊት ክለብ ሰሪ ኣ ጣልያን እያ። ኩሉ ዜናታት፣ ውጽኢትን ጸብጻባት ኤሲ ሚላንን ብትግርኛ ኣብዚ ኣለዉ።', introEn: 'AC Milan is a historic Italian Serie A club playing at San Siro. Follow all AC Milan news, match results, and league standings.' },
    { slug: 'juventus', kind: 'club', tiName: 'ጁቬንቱስ', enName: 'Juventus', sport: 'football', league: 'SA', aliasesTi: ['ጁቬንቱስ', 'ዩቬንቱስ'], aliasesEn: ['Juventus', 'Juve'], introTi: 'ጁቬንቱስ ኣብ ከተማ ቱሪን እትርከብ ብብዝሒ ዋንጫታት ሰሪ ኣ ጣልያን እትፍለጥ ዓባይ ክለብ እያ። እዋናዊ ዜናታትን ውጽኢት ጸወታታት ጁቬንቱስን ብትግርኛ ኣብዚ ተኸታተሉ።', introEn: 'Juventus FC is Italy\'s most titled Serie A club, based in Turin. Browse the latest Juventus news, fixtures, results, and table updates.' },
    { slug: 'biniam-girmay', kind: 'athlete', tiName: 'ቢንያም ግርማይ', enName: 'Biniam Girmay', sport: 'cycling', league: '', aliasesTi: ['ቢንያም ግርማይ'], aliasesEn: ['Biniam Girmay'], introTi: 'ቢንያም ግርማይ ኣብ ቱር ደ ፍራንስን ዓበይቲ ዓለምለኻዊ ቅድድማት ብሽክለታን ታሪኽ ዝሰርሐ ኤርትራዊ ኮኾብ ተቐዳዳማይ እዩ። ኩሉ ዜናታትን ውጽኢት ቅድድማት ቢንያም ግርማይን ኣብዚ ይርከብ።', introEn: 'Biniam Girmay is Eritrea\'s trailblazing professional road cyclist and Tour de France stage and green jersey winner. Follow all news and race results here.' },
    { slug: 'merhawi-kudus', kind: 'athlete', tiName: 'መርሃዊ ቅዱስ', enName: 'Merhawi Kudus', sport: 'cycling', league: '', aliasesTi: ['መርሃዊ ቅዱስ'], aliasesEn: ['Merhawi Kudus'], introTi: 'መርሃዊ ቅዱስ ኣብ ዓበይቲ ዓለምለኻዊ ቅድድማት ብሽክለታን ሻምፕዮን ኣፍሪቃን ዝወዳደር ፍሉጥ ኤርትራዊ ተቐዳዳማይ እዩ። እዋናዊ ዜናታት መርሃዊ ቅዱስ ኣብዚ ተኸታተሉ።', introEn: 'Merhawi Kudus is an accomplished Eritrean professional road cyclist competing across international stage races and African championships.' },
    { slug: 'aron-kifle', kind: 'athlete', tiName: 'ኣሮን ክፍለ', enName: 'Aron Kifle', sport: 'athletics', league: '', aliasesTi: ['ኣሮን ክፍለ'], aliasesEn: ['Aron Kifle'], introTi: 'ኣሮን ክፍለ ኣብ ናይ ነዊሕ ርሕቐት ጉያን ፍርቂ ማራቶንን ንኤርትራ ወኪሉ ዝወዳደር ፍሉጥ ኣትለት እዩ። ኩሉ ዜናታትን ውጽኢት ውድድራት ኣሮን ክፍለን ኣብዚ ይቐርብ።', introEn: 'Aron Kifle is an Eritrean Olympic distance runner and half-marathon medalist. Track his latest races, times, and athletics news here.' },
    { slug: 'premier-league', kind: 'league', tiName: 'ፕሪምየር ሊግ', enName: 'Premier League', sport: 'football', league: 'PL', aliasesTi: ['ፕሪምየር ሊግ', 'ፕሪምየር ሊግ እንግሊዝ'], aliasesEn: ['Premier League', 'EPL'], introTi: 'ፕሪምየር ሊግ ላዕለዋይ ሊግ ኩዕሶ እግሪ እንግሊዝ እዩ። ቀጥታዊ ውጽኢት፣ ሰሌዳ፣ ስታቲስቲክስ ተጻወትትን እዋናዊ ዜናታት ፕሪምየር ሊግን ብትግርኛ ኣብዚ ተኸታተሉ።', introEn: 'The Premier League is the top flight of English football. Follow live scores, standings, player stats, and breaking Premier League news.' },
    { slug: 'la-liga', kind: 'league', tiName: 'ላ ሊጋ', enName: 'La Liga', sport: 'football', league: 'PD', aliasesTi: ['ላ ሊጋ'], aliasesEn: ['La Liga', 'LaLiga'], introTi: 'ላ ሊጋ ላዕለዋይ ውድድር ኩዕሶ እግሪ እስጳኛ ኮይኑ ባርሴሎና፣ ሪያል ማድሪድን ኣትለቲኮ ማድሪድን ዝወዳደራሉ ሊግ እዩ። ኩሉ ዜናታት፣ ውጽኢትን ሰሌዳ ላ ሊጋን ኣብዚ ኣሎ።', introEn: 'La Liga is Spain\'s premier football division, featuring Barcelona, Real Madrid, and Atlético Madrid. Read all La Liga news, match results, and standings.' },
    { slug: 'serie-a', kind: 'league', tiName: 'ሰሪ ኣ', enName: 'Serie A', sport: 'football', league: 'SA', aliasesTi: ['ሰሪ ኣ'], aliasesEn: ['Serie A'], introTi: 'ሰሪ ኣ ላዕለዋይ ውድድር ኩዕሶ እግሪ ጣልያን ኮይኑ ኢንተር ሚላን፣ ኤሲ ሚላን፣ ጁቬንቱስን ናፖሊን ዝሳተፋሉ ሊግ እዩ። ዜናታት፣ ውጽኢትን ሰሌዳ ሰሪ ኣን ብትግርኛ ኣብዚ ኣለዉ።', introEn: 'Serie A is Italy\'s top football league, home to Inter Milan, AC Milan, Juventus, and Napoli. Follow Serie A news, results, and standings.' },
    { slug: 'ucl', kind: 'league', tiName: 'ሻምፕዮንስ ሊግ', enName: 'Champions League', sport: 'football', league: 'CL', aliasesTi: ['ሻምፕዮንስ ሊግ', 'ሻምፕዮንስ ሊግ ኤውሮጳ', 'ሻምፒዮንስ ሊግ'], aliasesEn: ['Champions League', 'UEFA Champions League', 'UCL'], introTi: 'ሻምፕዮንስ ሊግ ኤውሮጳ (UCL) ዝዓበየ ውድድር ክለባት ኩዕሶ እግሪ ኤውሮጳ እዩ። ኩሉ እዋናዊ ዜናታት፣ ውጽኢትን መደብ ጸወታታት ሻምፕዮንስ ሊግን ኣብዚ ተኸታተሉ።', introEn: 'The UEFA Champions League (UCL) is Europe\'s elite club football tournament. Follow every matchday result, fixture, and headline here.' },
    { slug: 'cycling', kind: 'sport', tiName: 'ቅድድም ብሽክለታ', enName: 'Cycling', sport: 'cycling', league: '', aliasesTi: ['ቅድድም ብሽክለታ'], aliasesEn: ['Cycling', 'Tour de France', "Giro d'Italia", 'Vuelta'], introTi: 'ኩሉ እዋናዊ ዜናታት ዓለምለኻዊ ቅድድም ብሽክለታን ውጽኢት ኤርትራውያን ተቐዳደምቲ (ቢንያም ግርማይ፣ መርሃዊ ቅዱስ፣ ናትናኤል ተስፋጽዮንን ካልኦትን) ብትግርኛ ኣብዚ ይቐርብ።', introEn: 'Follow global pro cycling news and coverage of Eritrean riders including Biniam Girmay, Merhawi Kudus, and Natnael Tesfatsion.' },
    { slug: 'athletics', kind: 'sport', tiName: 'ኣትለቲክስ', enName: 'Athletics', sport: 'athletics', league: '', aliasesTi: ['ኣትለቲክስ'], aliasesEn: ['Athletics', 'Track and Field', 'Marathon'], introTi: 'ዜናታት ዓለምለኻዊ ኣትለቲክስ፣ ማራቶንን ውጽኢት ኣትለታት ኤርትራን ቀርኒ ኣፍሪቃን ብትግርኛ ኣብዚ ክትከታተሉ ትኽእሉ።', introEn: 'Follow international athletics, marathon, and track-and-field coverage featuring Eritrean and East African distance runners.' },
  ];

  function findHubBySlug(slug) {
    const k = String(slug || '').trim().toLowerCase();
    return HUBS_CATALOG.find((h) => h.slug === k) || null;
  }

  function articleMatchesHub(it, hub) {
    if (!it || !hub) return false;
    const tiHay = String((it.tiTitle || '') + ' ' + (it.tiBody || ''));
    const enHay = String((it.enTitle || '') + ' ' + (it.enBody || '') + ' ' + (it.tag || '') + ' ' + (it.formula || '')).toLowerCase();
    if (hub.kind === 'sport') {
      if (detectItemSport(it) === hub.sport) return true;
    }
    if (hub.kind === 'league' && hub.league) {
      const tg = String(it.tag || '').toUpperCase();
      if (tg.includes(hub.league) || (hub.league === 'CL' && tg.includes('UCL')) || (hub.league === 'PD' && tg.includes('LIGA')) || (hub.league === 'SA' && tg.includes('SERA'))) {
        return true;
      }
    }
    for (const a of hub.aliasesTi || []) {
      if (a && tiHay.includes(a)) return true;
    }
    for (const a of hub.aliasesEn || []) {
      if (a && enHay.includes(a.toLowerCase())) return true;
    }
    return false;
  }

  function autoLinkHubEntitiesHtml(plainText, useEn) {
    const raw = String(plainText || '');
    if (!raw) return '';
    // Build sorted (alias -> hub) candidates, longest alias first so "ማንቸስተር ዩናይትድ" matches before shorter forms
    const pairs = [];
    for (const hub of HUBS_CATALOG) {
      const list = useEn ? hub.aliasesEn || [] : hub.aliasesTi || [];
      for (const alias of list) {
        if (alias && alias.length >= 3) pairs.push({ alias, hub });
      }
    }
    pairs.sort((a, b) => b.alias.length - a.alias.length);

    // Split text into literal segments vs linked tokens without ever nesting or touching HTML tags
    let segments = [{ linked: false, text: raw }];
    const linkedSlugs = new Set();

    for (const { alias, hub } of pairs) {
      if (linkedSlugs.has(hub.slug)) continue;
      const escapedAlias = alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const re = useEn ? new RegExp('\\b(' + escapedAlias + ')\\b', 'i') : new RegExp('(' + escapedAlias + ')');
      let matched = false;
      const nextSegments = [];
      for (const seg of segments) {
        if (seg.linked || matched) {
          nextSegments.push(seg);
          continue;
        }
        const m = seg.text.match(re);
        if (!m || typeof m.index !== 'number') {
          nextSegments.push(seg);
          continue;
        }
        const before = seg.text.slice(0, m.index);
        const hit = m[1];
        const after = seg.text.slice(m.index + hit.length);
        if (before) nextSegments.push({ linked: false, text: before });
        nextSegments.push({ linked: true, text: hit, slug: hub.slug, label: useEn ? hub.enName : hub.tiName });
        if (after) nextSegments.push({ linked: false, text: after });
        linkedSlugs.add(hub.slug);
        matched = true;
      }
      segments = nextSegments;
    }

    return segments
      .map((seg) =>
        seg.linked
          ? '<a class="hub-link" href="/hub/' + encodeURIComponent(seg.slug) + '" data-open-hub="' + esc(seg.slug) + '" title="' + esc(seg.label) + '">' + esc(seg.text) + '</a>'
          : esc(seg.text)
      )
      .join('');
  }

  function closeSecondaryViews({ push = false } = {}) {
    S.activeArticleId = '';
    S.activeHubSlug = '';
    if ($('articleView')) $('articleView').classList.add('hide');
    if ($('hubView')) $('hubView').classList.add('hide');
    if ($('wire')) $('wire').classList.remove('hide');
    if (push && window.history && window.history.pushState && window.location.pathname !== '/') {
      window.history.pushState({}, '', '/');
    }
  }

  function openHubPage(slug, { push = true } = {}) {
    const hub = findHubBySlug(slug);
    const view = $('hubView');
    const wire = $('wire');
    if (!hub || !view || !wire) return;

    S.activeHubSlug = hub.slug;
    S.activeArticleId = '';
    if ($('articleView')) $('articleView').classList.add('hide');
    if (push && window.history && window.history.pushState) {
      window.history.pushState({ hubSlug: hub.slug }, '', '/hub/' + encodeURIComponent(hub.slug));
    }

    const useEn = S.lang === 'en';
    const title = useEn ? hub.enName : hub.tiName;
    const subTitle = useEn ? hub.tiName : hub.enName;
    const intro = useEn ? hub.introEn : hub.introTi;
    const kindLbl =
      hub.kind === 'club' ? (useEn ? 'CLUB HUB' : 'ገጽ ክለብ') :
      hub.kind === 'athlete' ? (useEn ? 'ERITREAN ATHLETE' : 'ኤርትራዊ ኣትለት') :
      hub.kind === 'league' ? (useEn ? 'LEAGUE HUB' : 'ገጽ ሊግ') :
      (useEn ? 'SPORT HUB' : 'ገጽ ስፖርት');

    // Optional live standings / results snippet from existing Firestore snapshots
    const snapRows = [];
    if (hub.league && S.tables && S.tables.leagues && Array.isArray(S.tables.leagues[hub.league])) {
      const tbl = S.tables.leagues[hub.league];
      if (hub.kind === 'club') {
        const clubRow = tbl.find((r) => {
          const nm = String(r.team || r.name || '').toLowerCase();
          return (hub.aliasesEn || []).some((a) => nm.includes(a.toLowerCase()));
        });
        if (clubRow) {
          snapRows.push(
            '<div class="hub-snap-row"><span>' + (useEn ? 'Standing' : 'ደረጃ ሰሌዳ') + ' (' + esc(hub.league) + ')</span><strong>#' + esc(clubRow.pos || clubRow.rank || '-') + ' · ' + esc(clubRow.pts ?? clubRow.points ?? 0) + ' ' + (useEn ? 'pts' : 'ነጥቢ') + ' (' + esc(clubRow.played ?? clubRow.mp ?? 0) + ' ' + (useEn ? 'MP' : 'ጸወታ') + ')</strong></div>'
          );
        }
      } else if (hub.kind === 'league') {
        for (const r of tbl.slice(0, 4)) {
          snapRows.push(
            '<div class="hub-snap-row"><span>#' + esc(r.pos || r.rank || '-') + ' ' + esc(useEn ? r.team || r.name : trTeam(r.team || r.name)) + '</span><strong>' + esc(r.pts ?? r.points ?? 0) + ' ' + (useEn ? 'pts' : 'ነጥቢ') + '</strong></div>'
          );
        }
      }
    }
    const sbRes = (S.scoreboard && Array.isArray(S.scoreboard.results) ? S.scoreboard.results : []).filter((m) => {
      if (hub.kind === 'league' && hub.league) return String(m.comp || '').toUpperCase() === hub.league;
      if (hub.kind === 'club') {
        const h = String(m.home || '').toLowerCase();
        const a = String(m.away || '').toLowerCase();
        return (hub.aliasesEn || []).some((al) => h.includes(al.toLowerCase()) || a.includes(al.toLowerCase()));
      }
      return false;
    }).slice(0, 3);
    for (const m of sbRes) {
      const hm = useEn ? m.home : trTeam(m.home);
      const aw = useEn ? m.away : trTeam(m.away);
      snapRows.push('<div class="hub-snap-row"><span>' + esc(hm) + ' vs ' + esc(aw) + '</span><strong>' + esc(m.homeScore) + ' - ' + esc(m.awayScore) + '</strong></div>');
    }

    const snapHtml = snapRows.length
      ? '<div class="hub-snap"><div class="hub-snap-hd">' + (useEn ? 'LIVE STANDINGS & RECENT RESULTS' : 'እዋናዊ ሰሌዳን ቀረባ ውጽኢትን') + '</div>' + snapRows.join('') + '</div>'
      : '';

    const matchingArticles = (S.items || [])
      .filter((it) => articleMatchesHub(it, hub))
      .sort((a, b) => itemSortMs(b) - itemSortMs(a))
      .slice(0, 30);

    const archiveHtml = matchingArticles.length
      ? matchingArticles
          .map((art) => {
            const artBody = useEn ? art.enBody || art.tiBody : art.tiBody || art.enBody;
            const tp = formatItemTimePartsEat(art.publishedAt, useEn);
            const href = '/n/' + encodeURIComponent(art.id);
            return (
              '<article class="item item-flow" data-aid="' + esc(art.id) + '" data-published-at="' + esc(art.publishedAt || '') + '">' +
              (tp.lead ? '<div class="card-meta"><span class="tm-inline">' + esc(tp.lead) + '</span></div>' : '') +
              '<div class="card-story"><p class="body-flow">' +
              formatBodyFirstSentenceBold(artBody, useEn) +
              '</p></div>' +
              '<div class="card-ftr"><span class="card-ftr-l"><span class="tg-dim">[' + esc(String(art.tag || 'NEWS').toUpperCase()) + ']</span>' +
              '<a class="art-open" href="' + esc(href) + '" data-open-art="' + esc(art.id) + '">' + (useEn ? 'Read ↗' : 'ዝርዝር ↗') + '</a></span>' +
              '<span class="card-ftr-r"></span></div>' +
              '</article>'
            );
          })
          .join('')
      : '<div class="empty">' + (useEn ? 'No archived stories for this hub yet.' : 'ኣብዚ ገጽ ዝተዓቀበ ዜና ገና የለን።') + '</div>';

    const otherHubsHtml =
      '<div class="hub-pills">' +
      HUBS_CATALOG.map((h) => '<a class="hub-pill' + (h.slug === hub.slug ? ' on' : '') + '" href="/hub/' + encodeURIComponent(h.slug) + '" data-open-hub="' + esc(h.slug) + '">' + esc(useEn ? h.enName : h.tiName) + '</a>').join('') +
      '</div>';

    view.innerHTML =
      '<div class="hub-card">' +
      '<div class="hub-hd"><span class="hub-meta-pill">' + esc(kindLbl) + '</span><span class="ts">' + esc(subTitle) + '</span></div>' +
      '<h1 class="art-title">' + esc(title) + '</h1>' +
      '<p class="hub-intro">' + esc(intro) + '</p>' +
      snapHtml +
      '<div class="art-act"><button class="btn" type="button" id="btnBackHubFeed">' + (useEn ? '← Back to Feed' : '← ናብ ዜናታት') + '</button></div>' +
      otherHubsHtml +
      '</div>' +
      '<div class="rel-hd">' + (useEn ? 'Articles (' + matchingArticles.length + ')' : 'ዜናታት (' + matchingArticles.length + ')') + '</div>' +
      archiveHtml;

    wire.classList.add('hide');
    view.classList.remove('hide');
    window.scrollTo({ top: 0, behavior: 'instant' });

    if ($('btnBackHubFeed')) $('btnBackHubFeed').addEventListener('click', () => closeSecondaryViews({ push: true }));
    view.querySelectorAll('[data-open-art]').forEach((el) => {
      el.addEventListener('click', (ev) => {
        ev.preventDefault();
        openArticlePage(el.getAttribute('data-open-art'), { push: true });
      });
    });
    view.querySelectorAll('[data-open-hub]').forEach((el) => {
      el.addEventListener('click', (ev) => {
        ev.preventDefault();
        openHubPage(el.getAttribute('data-open-hub'), { push: true });
      });
    });
  }

  function openArticlePage(articleId, { push = true } = {}) {
    const view = $('articleView');
    const wire = $('wire');
    if (!view || !wire) return;
    const art = (S.items || []).find((x) => x.id === articleId);
    if (!art) return;

    S.activeArticleId = articleId;
    S.activeHubSlug = '';
    if ($('hubView')) $('hubView').classList.add('hide');

    if (push && window.history && window.history.pushState) {
      window.history.pushState({ articleId }, '', '/n/' + encodeURIComponent(articleId));
    }

    const useEn = S.lang === 'en' || !art.tiBody;
    const bodyText = useEn ? art.enBody || art.tiBody : art.tiBody || art.enBody;
    const titleText = useEn ? art.enTitle || (bodyText.split(/[.!?]/)[0] || '') : art.tiTitle || (bodyText.split(/[።!?]/)[0] || '');
    const showAbsDate = shouldShowArticleDateTime(art.publishedAt);
    const displayTimestamp = showAbsDate
      ? (formatEatDateTime(art.publishedAt) ? formatEatDateTime(art.publishedAt) + ' UTC+3' : '')
      : formatRelativeTimeEat(art.publishedAt, useEn);
    const isFormula = art.sourceType === 'leon-data' || art.type === 'MATCH';
    const srcUrl = safeAttrUrl(art.url, isFormula);
    const srcName = art.src || art.tag || 'ፊስካ ስፖርት';
    const stUp = String(art.storyTag || '').toUpperCase();
    const rawTagUp = String(art.tag || '').toUpperCase();
    const fmUp = String(art.formula || '').toUpperCase();
    const lblPair =
      rawTagUp.startsWith('PROJ') || fmUp.includes('PROJECTION') ? [useEn ? '[PROJECTION]' : '[ግምት]', 'bdg-proj'] :
      rawTagUp.startsWith('XG') || rawTagUp.startsWith('STAT') || rawTagUp.startsWith('TABLE') ? [useEn ? '[STATS]' : '[ስታቲስቲክስ]', 'bdg-stats'] :
      stUp === 'FT' || stUp === 'RESULT' || fmUp.includes('RESULT') || fmUp.includes('FT') || isFormula ? [useEn ? '[RESULT]' : '[ውጽኢት]', 'bdg-result'] :
      stUp === 'RUMOR' ? [useEn ? '[RUMOUR]' : '[ወረ]', 'bdg-rumor'] :
      stUp === 'INJURY' ? [useEn ? '[INJURY]' : '[መጉዳእቲ]', 'bdg-injury'] :
      stUp === 'OFFICIAL' ? [useEn ? '[OFFICIAL]' : '[ወግዓዊ]', 'bdg-official'] :
      stUp === 'CONTRACT' || stUp === 'TRANSFER' ? [useEn ? '[TRANSFER]' : '[ዝውውር]', 'bdg-transfer'] :
      ['', ''];
    const labelHtml = lblPair[0] ? '<span class="st-bdg ' + lblPair[1] + '">' + esc(lblPair[0]) + '</span> ' : '';

    // Hub-aware Related News (3-4 clickable stories prioritizing shared entity hubs)
    const artHubs = HUBS_CATALOG.filter((h) => articleMatchesHub(art, h));
    const related = (S.items || [])
      .filter((x) => x.id !== art.id)
      .map((x) => ({
        item: x,
        score: artHubs.reduce((acc, h) => acc + (articleMatchesHub(x, h) ? (h.kind === 'club' || h.kind === 'athlete' ? 3 : 1) : 0), 0),
      }))
      .sort((a, b) => b.score - a.score || itemSortMs(b.item) - itemSortMs(a.item))
      .slice(0, 4)
      .map((entry) => entry.item);

    const relHtml = related.length
      ? '<div class="rel-box"><div class="rel-hd">' + (useEn ? 'Related News' : 'ተመሳሰልቲ ዜናታት') + '</div>' +
        related
          .map((r) => {
            const rTxt = useEn ? r.enTitle || (r.enBody || r.tiBody || '').slice(0, 95) : r.tiTitle || (r.tiBody || r.enBody || '').slice(0, 95);
            return '<a class="rel-item" href="/n/' + encodeURIComponent(r.id) + '" data-open-art="' + esc(r.id) + '">' + esc(rTxt) + '</a>';
          })
          .join('') +
        '</div>'
      : '';

    const linkedBodyHtml = autoLinkHubEntitiesHtml(bodyText, useEn);
    const shareLbl = useEn ? 'Share' : 'ኣካፍል';

    view.innerHTML =
      '<div class="art-card" data-published-at="' + esc(art.publishedAt || '') + '">' +
      '<div class="art-hd"><span>' + labelHtml + esc(srcName) + '</span>' + (displayTimestamp ? '<span class="art-dt">' + esc(displayTimestamp) + '</span>' : '') + '</div>' +
      (titleText ? '<h1 class="art-title">' + esc(titleText) + '</h1>' : '') +
      '<div class="art-body">' + linkedBodyHtml + '</div>' +
      (srcUrl ? '<div class="art-src" style="margin:12px 0;font-size:13px;"><a href="' + esc(srcUrl) + '" target="_blank" rel="noopener noreferrer" style="color:#60a5fa;">' + (useEn ? 'Source: ' : 'ምንጪ: ') + esc(srcName) + ' ↗</a></div>' : '') +
      '<div class="art-act">' +
      '<button class="btn" type="button" id="btnBackFeed">' + (useEn ? '← Back to Feed' : '← ናብ ዜናታት') + '</button>' +
      '<button class="btn" type="button" id="btnShareArt">' + esc(shareLbl) + '</button>' +
      '</div></div>' +
      relHtml;

    wire.classList.add('hide');
    view.classList.remove('hide');
    window.scrollTo({ top: 0, behavior: 'instant' });

    if ($('btnBackFeed')) $('btnBackFeed').addEventListener('click', () => closeArticlePage({ push: true }));
    if ($('btnShareArt')) {
      $('btnShareArt').addEventListener('click', () => {
        const shareUrl = 'https://fiskasport.com/n/' + encodeURIComponent(art.id);
        const txt = 'ፊስካ ስፖርት | FISKA SPORT\n' + (titleText ? titleText + '\n\n' : '') + bodyText + '\n\n' + shareUrl;
        if (navigator.share) navigator.share({ title: 'ፊስካ ስፖርት', text: txt, url: shareUrl }).catch(() => {});
        else if (navigator.clipboard) navigator.clipboard.writeText(txt).catch(() => {});
      });
    }
    view.querySelectorAll('[data-open-art]').forEach((el) => {
      el.addEventListener('click', (ev) => {
        ev.preventDefault();
        openArticlePage(el.getAttribute('data-open-art'), { push: true });
      });
    });
    view.querySelectorAll('[data-open-hub]').forEach((el) => {
      el.addEventListener('click', (ev) => {
        ev.preventDefault();
        openHubPage(el.getAttribute('data-open-hub'), { push: true });
      });
    });
  }

  function closeArticlePage({ push = true } = {}) {
    closeSecondaryViews({ push });
  }

  function syncFooterLanguage(lang) {
    const isEn = lang === 'en';
    const hubsEl = $('ftrHubs');
    if (hubsEl) {
      hubsEl.querySelectorAll('a[data-open-hub]').forEach((a) => {
        const h = findHubBySlug(a.getAttribute('data-open-hub'));
        if (h) a.textContent = isEn ? h.enName : h.tiName;
      });
    }
    const labels = isEn
      ? { about: 'About Fiska Sport', editorial: 'Editorial Policy', contact: 'Contact' }
      : { about: 'ብዛዕባና', editorial: 'መትከል ዜና', contact: 'ርኸቡና' };
    document.querySelectorAll('[data-info-modal]').forEach((btn) => {
      const k = btn.getAttribute('data-info-modal');
      if (labels[k]) btn.textContent = labels[k];
    });
    if ($('tgFloatTxt')) $('tgFloatTxt').textContent = isEn ? 'Follow on Telegram' : 'ኣብ ቴሌግራም ኣለና';
    else if ($('tgFloatBtn')) $('tgFloatBtn').textContent = isEn ? 'Follow on Telegram' : 'ኣብ ቴሌግራም ኣለና';
  }

  function openInfoModal(kind) {
    const modal = $('infoModal');
    const titleEl = $('infoModalTitle');
    const bodyEl = $('infoModalBody');
    if (!modal || !titleEl || !bodyEl) return;
    const isEn = S.lang === 'en';
    const CONTENT = {
      about: isEn
        ? {
            title: 'About Fiska Sport (ፊስካ ስፖርት)',
            html: '<p><strong>Fiska Sport</strong> is an independent Tigrigna-first sports newsroom delivering 24/7 Premier League, La Liga, Serie A, UEFA Champions League, cycling, and athletics coverage in clean Eritrean Tigrigna and English.</p><p>We track live scores, verified match statistics, standings, and Eritrean athletes competing worldwide.</p>',
          }
        : {
            title: 'ብዛዕባ ፊስካ ስፖርት',
            html: '<p><strong>ፊስካ ስፖርት (Fiska Sport)</strong> 24/7 ዜናታት ፕሪምየር ሊግ፣ ላ ሊጋ፣ ሰሪ ኣ፣ ሻምፕዮንስ ሊግ፣ ቅድድም ብሽክለታን ኣትለቲክስን ብጽሩይ ኤርትራዊ ትግርኛን እንግሊዝኛን ዘቕርብ ናጻ መርበብ ስፖርት እዩ።</p><p>ቀጥታዊ ውጽኢት ጸወታታት፣ ዝተረጋገጸ ስታቲስቲክስ፣ ሰሌዳ ሊጋትን ውጽኢት ኤርትራውያን ኣትለታትን ብቐጻሊ ነቕርብ።</p>',
          },
      editorial: isEn
        ? {
            title: 'Editorial & Fact-Checking Policy',
            html: '<p>Every story published on Fiska Sport is grounded in reputable international sports sources and official match data feeds, with every score, club, player name, and figure verified prior to publication.</p><p>Rumours are clearly tagged <strong>[RUMOUR]</strong>, official club announcements <strong>[OFFICIAL]</strong>, and injuries <strong>[INJURY]</strong>. Every story links directly to its original source.</p>',
          }
        : {
            title: 'መትከል ዜናን ምርግጋጽ ሓቅን',
            html: '<p>ኣብ ፊስካ ስፖርት ዝሕተም ነፍሲ ወከፍ ዜና ካብ እሙናት ዓለምለኻዊ ምንጭታት ስፖርትን ወግዓዊ ሓበሬታ ጸወታታትን ዝተወስደ ኮይኑ፡ ቅድሚ ምሕታሙ ቁጽርታት፣ ኣስማት ክለባትን ተጻወትትን ብጥንቃቐ ይረጋገጹ።</p><p>ወረታት ብ<strong>[ወረ]</strong>፣ ወግዓዊ መግለጺታት ብ<strong>[ወግዓዊ]</strong>፣ መጉዳእቲ ድማ ብ<strong>[መጉዳእቲ]</strong> ብንጹር ይፍለዩ። ነፍሲ ወከፍ ዜና ናብ ቀዳማይ ምንጩ ዝወስድ መላግቦ ኣለዎ።</p>',
          },
      contact: isEn
        ? {
            title: 'Contact & Corrections',
            html: '<p>Spotted a factual error, spelling issue, or missing match detail? Reach our editorial desk anytime:</p><p>• Telegram: <a href="https://t.me/FiskaSport" target="_blank" rel="noopener noreferrer">@FiskaSport</a><br>• Email: <a href="mailto:benyunama@gmail.com">benyunama@gmail.com</a></p>',
          }
        : {
            title: 'ርኸቡናን መኣረምታን',
            html: '<p>ዝኾነ ናይ ሓበሬታ ጌጋ፣ ናይ ፊደል መኣረምታ ወይ ርእይቶ እንተለኩም ብዝኾነ ሰዓት ክትረኽቡና ትኽእሉ፦</p><p>• ቴሌግራም፦ <a href="https://t.me/FiskaSport" target="_blank" rel="noopener noreferrer">@FiskaSport</a><br>• ኢመይል፦ <a href="mailto:benyunama@gmail.com">benyunama@gmail.com</a></p>',
          },
    };
    const item = CONTENT[kind] || CONTENT.about;
    titleEl.textContent = item.title;
    bodyEl.innerHTML = item.html;
    modal.classList.remove('hide');
  }

  function closeInfoModal() {
    if ($('infoModal')) $('infoModal').classList.add('hide');
  }

  document.querySelectorAll('a[data-open-hub]').forEach((el) => {
    el.addEventListener('click', (ev) => {
      ev.preventDefault();
      openHubPage(el.getAttribute('data-open-hub'), { push: true });
    });
  });
  document.querySelectorAll('[data-info-modal]').forEach((btn) => {
    btn.addEventListener('click', () => openInfoModal(btn.getAttribute('data-info-modal')));
  });
  if ($('infoModalClose')) $('infoModalClose').addEventListener('click', closeInfoModal);
  if ($('infoModal')) {
    $('infoModal').addEventListener('click', (ev) => {
      if (ev.target === $('infoModal')) closeInfoModal();
    });
  }
  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape') closeInfoModal();
  });

  $('wire').addEventListener('click', (e) => {
    const openLink = e.target && e.target.closest ? e.target.closest('a[data-open-art]') : null;
    if (openLink) {
      e.preventDefault();
      const aid = openLink.getAttribute('data-open-art');
      if (aid) openArticlePage(aid, { push: true });
    }
  });

  window.addEventListener('popstate', () => {
    const mArt = window.location.pathname.match(/^\/n\/([^/]+)/);
    const mHub = window.location.pathname.match(/^\/hub\/([^/]+)/);
    if (mArt) openArticlePage(decodeURIComponent(mArt[1]), { push: false });
    else if (mHub) openHubPage(decodeURIComponent(mHub[1]), { push: false });
    else closeSecondaryViews({ push: false });
  });

  if ($('sportBar')) {
    $('sportBar').querySelectorAll('.sflt').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextSport = btn.getAttribute('data-s') || 'ALL';
        S.sportFilter = nextSport;
        $('sportBar').querySelectorAll('.sflt').forEach((b) => b.classList.toggle('on', b === btn));
        const isFootballOnlyTab =
          S.filter === 'RESULTS' || S.filter === 'FIXTURES' || S.filter === 'TABLES' || S.filter === 'PL_STATS' || S.filter === 'MATCH';
        if ((nextSport === 'cycling' || nextSport === 'athletics') && isFootballOnlyTab) {
          S.filter = 'NEWS';
          document.querySelectorAll('.flt').forEach((tb) => tb.classList.toggle('on', tb.getAttribute('data-f') === 'NEWS'));
          if ($('lgBar')) $('lgBar').classList.add('hide');
        }
        closeSecondaryViews({ push: false });
        if (typeof render === 'function') render();
      });
    });
  }

  if ($('wire')) {
    $('wire').addEventListener('click', (ev) => {
      if (ev.target.closest('button, a, input, textarea, select')) return;
      const row = ev.target.closest('[data-id]');
      if (row && row.getAttribute('data-id')) {
        openArticlePage(row.getAttribute('data-id'), { push: true });
      }
    });
  }

  const pathMatchInit = window.location.pathname.match(/^\/n\/([^/]+)/);
  const hubMatchInit = window.location.pathname.match(/^\/hub\/([^/]+)/);
  const initialArticleId =
    (pathMatchInit ? decodeURIComponent(pathMatchInit[1]) : '') ||
    new URLSearchParams(window.location.search).get('article');
  const initialHubSlug = hubMatchInit ? decodeURIComponent(hubMatchInit[1]) : '';
  if (initialArticleId) {
    const waitOpen = setInterval(() => {
      if (S.items && S.items.length > 0) {
        clearInterval(waitOpen);
        openArticlePage(initialArticleId, { push: false });
      }
    }, 150);
    setTimeout(() => clearInterval(waitOpen), 8000);
  } else if (initialHubSlug && findHubBySlug(initialHubSlug)) {
    openHubPage(initialHubSlug, { push: false });
    const waitHubRefresh = setInterval(() => {
      if (S.items && S.items.length > 0) {
        clearInterval(waitHubRefresh);
        if (S.activeHubSlug === initialHubSlug) openHubPage(initialHubSlug, { push: false });
      }
    }, 200);
    setTimeout(() => clearInterval(waitHubRefresh), 8000);
  }
  syncFooterLanguage(S.lang);

  initAdminMode();
  loadAll(false);
  loadLivePl();
})();

// --- Fiska Sport v6.7 surgical polish: TI/EN tab labels + LIVE tab empty state ---
(function () {
  const TAB_LABELS = {
    ti: { ALL: 'ኵሉ', LIVE: 'ቀጥታ', RESULTS: 'ውጽኢት', FIXTURES: 'መደብ', TABLES: 'ሰሌዳ', PL_STATS: 'ስታቲስቲክስ', MATCH: 'ጸብጻብ', NEWS: 'ዜና' },
    en: { ALL: 'ALL', LIVE: 'LIVE', RESULTS: 'RESULTS', FIXTURES: 'FIXTURES', TABLES: 'TABLES', PL_STATS: 'PL STATS', MATCH: 'MATCH', NEWS: 'NEWS' },
  };
  function syncTabLabels(lang) {
    const dict = TAB_LABELS[lang === 'en' ? 'en' : 'ti'];
    document.querySelectorAll('.flt[data-f]').forEach((btn) => {
      const k = btn.dataset.f;
      if (dict[k]) btn.textContent = dict[k];
    });
  }
  function renderLiveTab() {
    const wire = document.getElementById('wire');
    const liveStrip = document.getElementById('liveStrip');
    if (!wire) return;
    const isEn = document.getElementById('langEn')?.classList.contains('on');
    const hasLive = liveStrip && !liveStrip.classList.contains('hide') && liveStrip.innerHTML.trim().length > 20;
    if (hasLive) {
      wire.innerHTML = `<div class="live-tab-wrap">${liveStrip.innerHTML}</div>`;
    } else {
      wire.innerHTML = `<div style="padding:28px 16px;text-align:center;color:#94a3b8;line-height:1.7;font-size:15px;">${
        isEn
          ? 'No live match right now. Check the fixtures and come back when a live match is going on to get updates.'
          : 'ኣብዚ ሕጂ እዋን ቀጥታ ዝካየድ ጸወታ የለን። ንቀጥታዊ ሓበሬታ ጸወታ ክጅምር ከሎ ተመለሱ።'
      }</div>`;
    }
  }
  document.addEventListener('DOMContentLoaded', () => {
    const curLang = document.getElementById('langEn')?.classList.contains('on') ? 'en' : 'ti';
    syncTabLabels(curLang);
    document.getElementById('langTi')?.addEventListener('click', () => {
      syncTabLabels('ti');
      if (document.querySelector('.flt.on')?.dataset.f === 'LIVE') setTimeout(renderLiveTab, 30);
    });
    document.getElementById('langEn')?.addEventListener('click', () => {
      syncTabLabels('en');
      if (document.querySelector('.flt.on')?.dataset.f === 'LIVE') setTimeout(renderLiveTab, 30);
    });
    document.querySelector('.flt[data-f="LIVE"]')?.addEventListener('click', () => setTimeout(renderLiveTab, 30));
  });
})();

// --- Fiska Sport v7.5: 25-per-page pagination ("ዝያዳ ኣርኢ") ---
(function () {
  const PAGE_SIZE = 25;
  let visibleLimit = PAGE_SIZE;
  function applyPagination() {
    const wire = document.getElementById('wire');
    if (!wire) return;
    const cards = Array.from(wire.querySelectorAll('article, .it, .card'));
    if (cards.length <= PAGE_SIZE) return;
    cards.forEach((el, idx) => { el.style.display = idx < visibleLimit ? '' : 'none'; });
    let pager = document.getElementById('fiskaPager');
    if (visibleLimit < cards.length) {
      if (!pager) {
        pager = document.createElement('div');
        pager.id = 'fiskaPager';
        pager.style.cssText = 'text-align:center;padding:14px 0 48px;';
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'btn';
        btn.style.cssText = 'padding:8px 20px;font-weight:700;cursor:pointer;border-radius:8px;';
        btn.addEventListener('click', () => {
          visibleLimit += PAGE_SIZE;
          applyPagination();
        });
        pager.appendChild(btn);
        wire.appendChild(pager);
      }
      const isEn = document.getElementById('langEn')?.classList.contains('on');
      pager.querySelector('button').textContent = isEn ? 'Load More' : 'ዝያዳ ኣርኢ';
    } else if (pager) {
      pager.remove();
    }
  }
  const wireEl = document.getElementById('wire');
  if (wireEl && typeof MutationObserver !== 'undefined') {
    new MutationObserver(() => applyPagination()).observe(wireEl, { childList: true });
  }
})();
