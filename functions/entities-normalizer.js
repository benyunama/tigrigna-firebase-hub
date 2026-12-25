'use strict';

/**
 * Single-Source Entity Lookup, Post-Generation Canonical Normalizer,
 * Two-Stage Critic Helpers ("Auto-Repair -> Verify"), and 6-Hour Entity-Signature Dedup
 * backed by `config/entities_ti.json` (`$0 GPU`, zero external dependencies).
 */

const fs = require('node:fs');
const path = require('node:path');

const ENTITIES_JSON_PATH = path.resolve(__dirname, '..', 'config', 'entities_ti.json');
const ENTITIES_TI = Object.freeze(JSON.parse(fs.readFileSync(ENTITIES_JSON_PATH, 'utf8')));

const CLUBS_TI = Object.freeze({ ...(ENTITIES_TI.clubs || {}) });
const COMPETITIONS_TI = Object.freeze({ ...(ENTITIES_TI.competitions || {}) });
const MANAGERS_TI = Object.freeze({ ...(ENTITIES_TI.managers || {}) });
const PLAYERS_TI = Object.freeze({ ...(ENTITIES_TI.players || {}) });
const TERMS_TI = Object.freeze({ ...(ENTITIES_TI.terms || {}) });
const TI_VARIANTS = Object.freeze([...(ENTITIES_TI.tiVariants || [])]);
const OUTLET_PRIORITY = Object.freeze({ ...(ENTITIES_TI.outletPriority || {}) });

function escapeRegExp(str) {
  return String(str || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function stripDiacriticsBasic(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[øØ]/g, 'o')
    .replace(/[łŁ]/g, 'l')
    .replace(/[đĐ]/g, 'd')
    .replace(/[ß]/g, 'ss');
}

// Unique canonical Tigrigna club names sorted longest-first for FC prefix stripping
const CANONICAL_CLUB_TI_LIST = Object.freeze(
  [...new Set(Object.values(CLUBS_TI).filter(Boolean))].sort((a, b) => b.length - a.length)
);
const FC_PREFIX_CLUB_RE = new RegExp(
  `(?:ኤፍሲ|ኤፍ\\.ሲ\\.)\\s+(?=${CANONICAL_CLUB_TI_LIST.map(escapeRegExp).join('|')})`,
  'g'
);
const FC_PREFIX_GENERIC_RE = /(?:^|(?<=[\s።፣፤.,!?;:()\[\]"'‘’“”]))(?:ኤፍሲ|ኤፍ\.ሲ\.)\s+(?=[\u1200-\u135A]{2,})/g;

// Precompiled variant rules (longest source first)
const SORTED_TI_VARIANTS = Object.freeze(
  [...TI_VARIANTS]
    .filter((v) => v && v.from && v.to && v.from !== v.to)
    .sort((a, b) => b.from.length - a.from.length)
);

// Non-Ge'ez / foreign-script garble characters (Arabic, Hebrew, Cyrillic, Greek, Armenian, Georgian, CJK, Hangul, ZWNJ, FFFD)
const FOREIGN_SCRIPT_CHAR_RE =
  /[\u0370-\u058F\u0590-\u06FF\u0700-\u074F\u0900-\u10FF\u200B-\u200F\u2E80-\u9FFF\uAC00-\uD7AF\uF900-\uFAFF\uFEFF\uFF00-\uFFEF\uFFFD]+/g;
// Glued lowercase-Latin corruption appended directly onto Ge'ez tokens (e.g. `ማዕripa`, `ወልተji`, `ማርሙሽae`)
const GEEZ_GLUED_LATIN_TAIL_RE = /([\u1200-\u135A])([a-z]{1,6})(?=[\s።፣፤.,!?;:()\[\]"'‘’“”]|$)/g;
const LATIN_GLUED_GEEZ_HEAD_RE = /(?:^|(?<=[\s።፣፤.,!?;:()\[\]"'‘’“”]))([a-z]{1,6})([\u1200-\u135A])/g;

// Finite Tigrigna verb endings that take full stop `።` instead of colon `፡` when ending a lead
// Includes authentic Eritrean past-tense `ኔሩ`/`ኔራ`/`ኔሮም`/`ኔረን` alongside `ነይሩ`/`ነይራ`
const FINITE_VERB_LEAD_END_RE =
  /(?:ኣሎ|ኣላ|ኣለዉ|ኣለዋ|እዩ|እያ|እዮም|እየን|ነይሩ|ነይራ|ነይሮም|ነይረን|ኔሩ|ኔራ|ኔሮም|ኔረን|ተዓዊቱ|ተዓዊታ|ተዓዊቶም|ተዓዊተን|ስዒሩ|ስዒራ|ስዒራታ|ስዒሩዎ|ስዒሮም|ረቲዑ|ረቲዓ|ወጺኡ|ወጺኣ|ወጺኦም|ወጺአን|ገሊጹ|ገሊጻ|ገሊጾም|ኣፍሊጡ|ኣፍሊጣ|ኣፍሊጦም|ሓቢሩ|ሓቢራ|ኣረጋጊጹ|ኣረጋጊጻ|ፈሪሙ|ፈሪማ|ተሰማሚዑ|ተሰማሚዓ|ተራኺቡ|ተራኺባ|ተራኺቦም|ተራኺበን|ኣመዝጊቡ|ኣመዝጊባ|ኣመዝጊቦም|ኣመዝጊበን|ተሳዒሩ|ተሳዒራ|ተሳዒሮም|ተዛዚሙ|ተዛዚማ|ተፈላልዮም|ተፈላልየን|ጸብለል\s+ኢላ|ድሒራ|ትርከብ|ይርከብ|ይመርሕ|ትመርሕ|ክትጋጠም\s+እያ|ክትቅበል\s+እያ|ክራኸባ\s+እየን|ኣትየን|ተመዝጊበን|ተኣሚኑ|ኣጠንቂቑ|ኣጠንቂቓ|ነጺጉ|ነጺጋ|ዓቲሩ|ዓቲራ)$/;

// Strict Amharic-only markers (boundary-matched so Tigrigna words never false-positive)
const AMHARIC_ONLY_MARKERS = Object.freeze([
  'ነው',
  'ናቸው',
  'ናት',
  'ነበር',
  'ነበረ',
  'ነበሩ',
  'ነበረች',
  'ሆነ',
  'ሆኗል',
  'ይሆናል',
  'እንደሆነ',
  'ስለሆነ',
  'ነገር ግን',
  'አይደለም',
  'አይደሉም',
  'ይገኛል',
  'ተገልጿል',
  'አስታውቋል',
  'አሸንፏል',
  'ተሸንፏል',
  'በማለት',
  'እንዲሁም',
  'ወደ',
  'እስከ',
  'ከሆነ',
  'ብቻ',
  'ትኽክለኛነት',
]);

const AMHARIC_MARKER_PATTERNS = Object.freeze(
  AMHARIC_ONLY_MARKERS.map((m) => ({
    marker: m,
    re: new RegExp(`(?:^|[\\s።፣፤.,!?;:()\\[\\]"'‘’“”])${escapeRegExp(m)}(?=$|[\\s።፣፤.,!?;:()\\[\\]"'‘’“”])`),
  }))
);

// Tigrayan `እንት-` prefix leak detector (standard Eritrean Tigrigna uses `እንተ-` / `ክ-... ከሎ`)
const TIGRAYAN_ENT_PREFIX_RE = /(?:^|[\s።፣፤.,!?;:()\[\]"'‘’“”])(እንት[\u1200-\u135A]{2,})/;

// Hallucinated/garbled Tigrigna tokens that must trigger Critic retry and be stripped before publishing
const HALLUCINATED_GARBLE_TOKENS = Object.freeze(['ንወንደራዊ', 'መወዓዒ']);
const HALLUCINATED_GARBLE_RE = new RegExp(
  `(?:^|[\\s።፣፤.,!?;:()\\[\\]"'‘’“”])(?:${HALLUCINATED_GARBLE_TOKENS.map(escapeRegExp).join('|')})(?=$|[\\s።፣፤.,!?;:()\\[\\]"'‘’“”])`,
  'g'
);

// Unrelated royal/throne cross-wire bleed tokens (e.g. UK PSR/finance stories hallucinating Princess of Wales / heir to throne)
const ROYAL_CROSSWIRE_TOKENS = Object.freeze(['ፕሪንሰስ ዋልያስ', 'ወራስ ዓራት', 'ወራሲ ዓራት']);
const SOURCE_ROYAL_ALLOW_RE = /\b(?:princess\s+of\s+wales|heir\s+to\s+the\s+throne)\b/i;

// Standalone player age patterns: ALWAYS place age BEFORE player name
// Handles `<Name> (26)`, `ን<Name> (26)`, `<Name> ንወዲ 26 ዓመት`, `ን<Name> ወዲ 21 ዓመት`, `<Name> ወዲ 24 ዓመት`
const AGE_NON_NAME_WORDS = new Set([
  'ኣብ', 'ምስ', 'ናይ', 'ካብ', 'ናብ', 'እቲ', 'እዚ', 'እዛ', 'እታ', 'እቶም', 'እተን', 'ብዛዕባ',
  'ተጻዋታይ', 'ኣጥቃዓይ', 'ተኸላኻሊ', 'ሓላው', 'ልዳት', 'ኣሰልጣኒ', 'ክለብ', 'ጋንታ', 'ወዲ', 'ንወዲ',
  'ጓል', 'ዓመት', 'ድማ', 'ከኣ', 'ግን', 'ከም', 'ን', 'ብ', 'ዝ', 'ኣብዚ', 'ቅድሚ', 'ድሕሪ',
  ...CANONICAL_CLUB_TI_LIST,
]);

function splitNonNamePrefixFromNameSpan(rawSpan) {
  const words = String(rawSpan || '').trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return { prefix: '', name: '' };
  const last = words[words.length - 1];
  const lastBare = /^ን[\u1200-\u135A]{2,}/.test(last) ? last.slice(1) : last;
  if (AGE_NON_NAME_WORDS.has(last) || AGE_NON_NAME_WORDS.has(lastBare) || FINITE_VERB_LEAD_END_RE.test(last)) {
    return { prefix: words.join(' '), name: '' };
  }
  if (words.length === 1) return { prefix: '', name: words[0] };
  // Keep at most the last 2 player-name words, stopping before any non-name/role/club/verb word
  let start = words.length - 1;
  const prev = words[start - 1];
  const prevBare = /^ን[\u1200-\u135A]{2,}/.test(prev) ? prev.slice(1) : prev;
  if (!AGE_NON_NAME_WORDS.has(prev) && !AGE_NON_NAME_WORDS.has(prevBare) && !FINITE_VERB_LEAD_END_RE.test(prev)) {
    start = words.length - 2;
  }
  return {
    prefix: words.slice(0, start).join(' '),
    name: words.slice(start).join(' '),
  };
}

const PLAYER_AGE_PAREN_RE =
  /([\u1200-\u135A][\u1200-\u135A'-]{1,22}(?:\s+[\u1200-\u135A][\u1200-\u135A'-]{1,22}){0,3})\s*\(\s*(1[6-9]|[23]\d|4[0-5])\s*\)/g;
const PLAYER_POST_NEWEDI_RE =
  /([\u1200-\u135A][\u1200-\u135A'-]{1,22}(?:\s+[\u1200-\u135A][\u1200-\u135A'-]{1,22}){0,3})\s+ንወዲ\s+(1[6-9]|[23]\d|4[0-5])\s+ዓመት/g;
const PLAYER_POST_WEDI_RE =
  /([\u1200-\u135A][\u1200-\u135A'-]{1,22}(?:\s+[\u1200-\u135A][\u1200-\u135A'-]{1,22}){0,3})\s+ወዲ\s+(1[6-9]|[23]\d|4[0-5])\s+ዓመት/g;

// Extra trailing word after `ዜና ምስግጋር ተጻወትቲ ፕሪምየር ሊግ ዝመጽእ` & verbose transfer leads -> `ዜና ምስግጋር`
const TRANSFER_LEAD_ZEMETSIE_RE =
  /(ዜና\s+ምስግጋር\s+ተጻወትቲ\s+ፕሪምየር\s+ሊግ\s+ዝመጽእ)\s+[\u1200-\u135AA-Za-z0-9'-]+/g;
const VERBOSE_TRANSFER_LEAD_RE =
  /ዜና\s+ምስግጋር(?:\s+ተጻወትቲ)?\s+(?:ፕሪምየር\s+ሊግ|ላ\s+ሊጋ|ሰሪ\s+ኣ|ቡንደስሊጋ|ሊግ\s+1)\s+(?:ኣብ\s+ዝሓጸረ\s+እዋን|ኣብዚ\s+ሕጂ\s+እዋን|ሕጂ\s+እዋን)(?=[፡።:\s]|$)/g;

// Fixture date phrasing: `ብ<Date> ኣብ ዝካየድ እዚ ጸወታ` -> `እዚ <Date> ዝካየድ ጸወታ`
const FIXTURE_DATE_REORDER_RE = /ብ(\d{1,2}\s+[\u1200-\u135A]+\s+\d{4})\s+ኣብ\s+ዝካየድ\s+እዚ\s+ጸወታ/g;

// Ordinal ranks > 10: `19ይ ደረጃ` / `ኣብ 19ይ ደረጃ` -> `ኣብ መበል 19 ደረጃ` (never append `ይ` after 10)
const ORDINAL_OVER_10_WITH_MEBEL_RE = /መበል\s+(1[1-9]|[2-9]\d)ይ(?:ቲ)?\s+ደረጃ/g;
const ORDINAL_OVER_10_RE = /(?:ኣብ\s+)?(1[1-9]|[2-9]\d)ይ(?:ቲ)?\s+ደረጃ/g;

// Feminine club verbs: clubs are feminine in Tigrigna (`ሰምያ`, not `ስምዩ`/`ሰምዩ`)
const CLUB_FEMININE_SEMYA_RE = /(ሓድሽ\s+ኣሰልጣኒ|ሓዳስ\s+ኣሰልጣኒ|ኣሰልጣኒ|ኣካያዲ|ሓላፊ)\s+(?:ስምዩ|ሰምዩ|ሰምየ|ስምያ)/g;

// No country + league together (e.g. `ላ ሊጋ እስጳኛዊት ክለብ` -> `እስጳኛዊት ክለብ`)
const LEAGUE_PLUS_NATIONALITY_RE =
  /(?:ኣብ\s+)?(?:ላ\s+ሊጋ|ፕሪምየር\s+ሊግ|ሰሪ\s+ኣ|ቡንደስሊጋ|ሊግ\s+1)\s+(እስጳኛዊት|ስጳኛዊት|እንግሊዛዊት|ጣልያናዊት|ጀርመናዊት|ፈረንሳዊት)\s+(ክለብ|ጋንታ)/g;
const NATIONALITY_PLUS_LEAGUE_RE =
  /(እስጳኛዊት|ስጳኛዊት|እንግሊዛዊት|ጣልያናዊት|ጀርመናዊት|ፈረንሳዊት)\s+(?:ላ\s+ሊጋ|ፕሪምየር\s+ሊግ|ሰሪ\s+ኣ|ቡንደስሊጋ|ሊግ\s+1)\s+(ክለብ|ጋንታ)/g;

// Media interview phrasing: `ንቴለቪዥን X ተዛሪቡ` -> `ምስ ቴለቪዥን X ኣብ ዝገበሮ ቃለመሕትት`
const MEDIA_TYPE_INTERVIEW_RE =
  /ን(ቴለቪዥን|ተለቪዥን|ጋዜጣ|ማዕከን\s+ዜና|ራድዮ|መርበብ\s+ሓበሬታ)(\s+[\u1200-\u135AA-Za-z0-9'-]+(?:\s+[\u1200-\u135AA-Za-z0-9'-]+){0,2})?\s+(ተዛሪቡ|ተዛሪባ|ኣብ\s+ዝሃቦ\s+ቃል|ኣብ\s+ዝሃበቶ\s+ቃል|ክዛረብ\s+ከሎ|ክትዛረብ\s+ከላ)/g;
const NAMED_MEDIA_INTERVIEW_RE =
  /ን(ስካይ\s+ስፖርትስ|ቢቢሲ(?:\s+ስፖርት)?|ኢኤስፒኤን|ማርካ|ኤል\s+ኤኪፕ|ጋዘታ\s+ደሎ\s+ስፖርት|ፍራንስ\s+24|ዘ\s+ጋርድያን|ዘ\s+ኣትለቲክ)\s+(ተዛሪቡ|ተዛሪባ|ኣብ\s+ዝሃቦ\s+ቃል|ኣብ\s+ዝሃበቶ\s+ቃል|ክዛረብ\s+ከሎ|ክትዛረብ\s+ከላ)/g;
const INTERVIEW_COMPOUND_RE = /(ምስ\s+[^።]{2,45}?\s+ኣብ\s+ዝገበ(?:ሮ|ረቶ|ሩዎ|ርዎ)\s+)ቃለ\s+መሕትት/g;

// Duplicated-club inverted object `ን-` repair: `ንሲቲ ዝደሃኸታ ብሬንትፎርድ ሲቲ` -> `ንብሬንትፎርድ ዝደሃኸታ ሲቲ`
const INVERTED_DUP_OBJECT_RE =
  /ን([\u1200-\u135A]{2,20})\s+(ዝደሃኸታ|ዝደሃኻ|ዝሰዓረታ|ዝሰዓራ|ዝረትዓታ|ዝረትዓ|ዝሰዓረቶ)\s+([\u1200-\u135A]{2,20})\s+\1(?=$|[\s።፣፤.,!?;:])/g;

// Aggressive boilerplate & filler strippers
const VIDEO_FILLER_RE = /(?:^|(?<=[\s።፣፤.,!?;:]))(?:ቪድዮ\s+ስእሊ\s+ከም\s+ዘርኣዮ|ቪድዮ\s+ስእሊ\s+ከም\s+ዘርእዮ|ቪድዮ\s+ሓበሬታ\s+ከም\s+ዘርኣዮ|ቪድዮ\s+ሓበሬታ\s+ከም\s+ዘርእዮ|ስእሊ\s+ቪድዮ\s+ከም\s+ዘርኣዮ|ብቪድዮ\s+ከም\s+ዝተራእየ)[፡።:,.\s]*/g;
const MORE_INFO_BOILERPLATE_RE = /\s*(?:ንተወሳኺ\s+ሓበሬታ(?:\s+ኣብዚ\s+ጠውቑ)?|ንዝያዳ\s+ሓበሬታ|ተወሳኺ\s+ሓበሬታ)[።.!:,፡…\s]*/g;

// Domain suffixes glued to Ge'ez words (e.g. `ኣልፍሬዶፐዱላ.com` -> `ኣልፍሬዶ ፐዱላ`)
const GEEZ_DOMAIN_SUFFIX_RE = /([\u1200-\u135A]{2,})\.(?:com|co\.uk|org|net|es|it|de|fr)\b/gi;

// Mixed Ge'ez+Latin tokens (e.g. `ቪየira`, `ማርሙሽae`) — excludes clean domain `.com` which Stage 1 strips
const MIXED_GEEZ_LATIN_RE = /(?:[\u1200-\u135A]+[A-Za-z]+|[A-Za-z]+[\u1200-\u135A]+)/g;

// High-prior clubs & players checked against English source to catch LLM entity-substitution hallucinations
const HALLUCINATION_GUARD_ENTITIES = Object.freeze([
  { kind: 'club', tiRe: /ማንቸስተር(?:\s+ሲቲ|\s+ዩናይትድ)?/, enRe: /\b(?:manchester|man\s*city|man\s*utd|man\s*united|mcfc|mufc|old\s+trafford|etihad|red\s+devils)\b/i, label: 'ማንቸስተር' },
  { kind: 'club', tiRe: /ባርሴሎና/, enRe: /\b(?:barcelona|barca|barça|blaugrana|camp\s+nou)\b/i, label: 'ባርሴሎና' },
  { kind: 'club', tiRe: /ሪያል\s+ማድሪድ/, enRe: /\b(?:real\s+madrid|los\s+blancos|bernabeu|bernabéu)\b/i, label: 'ሪያል ማድሪድ' },
  { kind: 'club', tiRe: /ኣርሰናል/, enRe: /\b(?:arsenal|gunners|emirates)\b/i, label: 'ኣርሰናል' },
  { kind: 'club', tiRe: /ሊቨርፑል/, enRe: /\b(?:liverpool|anfield|reds)\b/i, label: 'ሊቨርፑል' },
  { kind: 'club', tiRe: /ቸልሲ/, enRe: /\b(?:chelsea|stamford\s+bridge)\b/i, label: 'ቸልሲ' },
  { kind: 'club', tiRe: /ቶተንሃም/, enRe: /\b(?:tottenham|spurs)\b/i, label: 'ቶተንሃም' },
  { kind: 'club', tiRe: /ባየር(?:ን)?\s+ሙኒክ/, enRe: /\b(?:bayern|munich)\b/i, label: 'ባየርን ሙኒክ' },
  { kind: 'club', tiRe: /ፓሪስ\s+ሳን[- ]?ዠርመን/, enRe: /\b(?:paris|psg|saint[- ]germain)\b/i, label: 'ፓሪስ ሳን-ዠርመን' },
  { kind: 'club', tiRe: /ጁቬንቱስ/, enRe: /\b(?:juventus|juve|bianconeri)\b/i, label: 'ጁቬንቱስ' },
  { kind: 'club', tiRe: /ኢንተር\s+ሚላን/, enRe: /\b(?:inter\s+milan|internazionale|\binter\b|nerazzurri)\b/i, label: 'ኢንተር ሚላን' },
  { kind: 'club', tiRe: /ኤሲ\s+ሚላን/, enRe: /\b(?:ac\s+milan|\bmilan\b|rossoneri)\b/i, label: 'ኤሲ ሚላን' },
  { kind: 'club', tiRe: /ፓርማ/, enRe: /\bparma\b/i, label: 'ፓርማ' },
  { kind: 'club', tiRe: /ሳሱኦሎ/, enRe: /\bsassuolo\b/i, label: 'ሳሱኦሎ' },
  { kind: 'location', tiRe: /ከረን/, enRe: /\bkeren\b/i, label: 'ከረን' },
  { kind: 'player', tiRe: /(?:ሪያድ\s+)?ማሕረዝ/, enRe: /\bmahrez\b/i, label: 'ሪያድ ማሕረዝ' },
  { kind: 'player', tiRe: /ሳድዮ\s+ማ[ኔነ]/, enRe: /\bman[eé]\b/i, label: 'ሳድዮ ማኔ' },
  { kind: 'player', tiRe: /(?:ማርኩስ\s+)?ራሽፎርድ/, enRe: /\brashford\b/i, label: 'ራሽፎርድ' },
  { kind: 'player', tiRe: /(?:ክሪስቲያን\s+|ክርስትያን\s+)?ኤሪክሰን/, enRe: /\beriksen\b/i, label: 'ክሪስቲያን ኤሪክሰን' },
  { kind: 'player', tiRe: /መሓመድ\s+ሳላሕ/, enRe: /\bsalah\b/i, label: 'መሓመድ ሳላሕ' },
  { kind: 'player', tiRe: /ክርስትያኖ\s+ሮናልዶ/, enRe: /\bronaldo\b/i, label: 'ክርስትያኖ ሮናልዶ' },
  { kind: 'player', tiRe: /ሊዮነል\s+ሜሲ/, enRe: /\bmessi\b/i, label: 'ሊዮነል ሜሲ' },
  { kind: 'player', tiRe: /ኪልያን\s+ምባፔ/, enRe: /\bmbapp[eé]\b/i, label: 'ኪልያን ምባፔ' },
  { kind: 'player', tiRe: /ኤርሊንግ\s+ሃላንድ/, enRe: /\bhaaland\b/i, label: 'ኤርሊንግ ሃላንድ' },
  { kind: 'player', tiRe: /ሃሪ\s+ኬን/, enRe: /\bkane\b/i, label: 'ሃሪ ኬን' },
  { kind: 'player', tiRe: /ላሚን\s+ያማል/, enRe: /\byamal\b/i, label: 'ላሚን ያማል' },
  { kind: 'player', tiRe: /ቡካዮ\s+ሳካ/, enRe: /\bsaka\b/i, label: 'ቡካዮ ሳካ' },
]);

function checkMixedGeezLatinToken(rawText) {
  const withoutDomains = String(rawText || '').replace(GEEZ_DOMAIN_SUFFIX_RE, '$1');
  const hits = withoutDomains.match(MIXED_GEEZ_LATIN_RE) || [];
  return { mixed: hits.length > 0, tokens: [...new Set(hits)] };
}

const REQUIRED_ENTITY_LOCK_RULES = Object.freeze([
  { label: 'Real Madrid', enRe: /\bReal\s+Madrid\b/i, tiRe: /ሪያል\s+ማድሪድ|ማድሪድ/ },
  { label: 'Barcelona', enRe: /\bBarcelona\b/i, tiRe: /ባርሴሎና|ባርሳ/ },
  { label: 'Arsenal', enRe: /\bArsenal\b/i, tiRe: /ኣርሰናል/ },
  { label: 'Liverpool', enRe: /\bLiverpool\b/i, tiRe: /ሊቨርፑል/ },
  { label: 'Chelsea', enRe: /\bChelsea\b/i, tiRe: /ቸልሲ/ },
  { label: 'Manchester City', enRe: /\bManchester\s+City\b/i, tiRe: /ማንቸስተር\s+ሲቲ|ሲቲ/ },
  { label: 'Manchester United', enRe: /\bManchester\s+United\b/i, tiRe: /ማንቸስተር\s+ዩናይትድ|ዩናይትድ/ },
  { label: 'Tottenham', enRe: /\bTottenham\b/i, tiRe: /ቶተንሃም|ስፐርስ/ },
  { label: 'Bayern Munich', enRe: /\bBayern\s+Munich\b/i, tiRe: /ባየር(?:ን)?\s+ሙኒክ|ባየርን/ },
  { label: 'Juventus', enRe: /\bJuventus\b/i, tiRe: /ጁቬንቱስ/ },
  { label: 'Inter Milan', enRe: /\bInter\s+Milan\b/i, tiRe: /ኢንተር(?:\s+ሚላን)?/ },
  { label: 'AC Milan', enRe: /\bAC\s+Milan\b/i, tiRe: /ኤሲ\s+ሚላን|ሚላን/ },
  { label: 'Xabi Alonso', enRe: /\bXabi\s+Alonso\b/i, tiRe: /ዣቢ\s+ኣሎንሶ|ዛቢ\s+ኣሎንሶ|ኣሎንሶ/ },
  { label: 'Andreas Christensen', enRe: /\b(?:Andreas\s+)?Christensen\b/i, tiRe: /ክሪስተንሰን|ክርስተንሰን|ክሪስቴንሰን/ },
]);

function checkMissingRequiredEntities(sourceEn, tiText) {
  const src = String(sourceEn || '').trim();
  const ti = String(tiText || '').trim();
  if (!src || !ti) return { missing: false, entities: [] };
  const missing = [];
  for (const rule of REQUIRED_ENTITY_LOCK_RULES) {
    if (rule.enRe.test(src) && !rule.tiRe.test(ti)) {
      missing.push(rule.label);
    }
  }
  return { missing: missing.length > 0, entities: missing };
}

const ALLOWED_LATIN_ACRONYMS_RE = /^(?:UEFA|FIFA|VAR|FPL|UTC|GMT|BBC|ESPN|UCL|EPL|WSL|AFCON|CAN|CAF|MLS|NBA|NFL|F1|UCI|GC|xG|xA|xGI|xPTS|CLUBELO|PSG|FC|CF|AC|AS|SS|SC|RB|CD|UD|SD|RC|OG|HT|FT|ET|PEN)$/i;

function checkRunawayGeezAndLatinLeak(tiText) {
  const ti = String(tiText || '').trim();
  if (!ti) return { failed: false, runawayTokens: [], latinWords: [] };
  const tokens = ti.split(/[\s።፣፤.,!?;:()\[\]"'‘’“”/]+/).filter(Boolean);
  const runawayTokens = tokens.filter((tok) => /^[\u1200-\u135A]+$/.test(tok) && tok.length >= 20);
  const latinWords = tokens.filter(
    (tok) => /^[A-Za-z]{4,}$/.test(tok) && !ALLOWED_LATIN_ACRONYMS_RE.test(tok)
  );
  return {
    failed: runawayTokens.length > 0 || latinWords.length > 0,
    runawayTokens: [...new Set(runawayTokens)],
    latinWords: [...new Set(latinWords)],
  };
}

function checkUnmentionedEntityHallucination(sourceEn, tiText) {
  const src = String(sourceEn || '').trim();
  const ti = String(tiText || '').trim();
  if (!src || !ti) return { hallucinated: false, entities: [] };
  const entities = [];
  for (const rule of HALLUCINATION_GUARD_ENTITIES) {
    if (rule.tiRe.test(ti) && !rule.enRe.test(src)) {
      entities.push(`${rule.kind}:${rule.label}`);
    }
  }
  return { hallucinated: entities.length > 0, entities };
}

// Known European rivalries & derbies eligible for `መሳጢ` ("exciting/thrilling")
const KNOWN_RIVALRY_PAIRS = new Set([
  'arsenal|tottenham',
  'arsenal|chelsea',
  'arsenal|manchester united',
  'chelsea|tottenham',
  'liverpool|manchester united',
  'everton|liverpool',
  'manchester city|manchester united',
  'liverpool|manchester city',
  'aston villa|birmingham',
  'newcastle|sunderland',
  'barcelona|real madrid',
  'atletico madrid|real madrid',
  'barcelona|espanyol',
  'real betis|sevilla',
  'athletic bilbao|real sociedad',
  'ac milan|inter milan',
  'inter milan|juventus',
  'ac milan|juventus',
  'lazio|roma',
  'juventus|torino',
  'inter milan|napoli',
  'juventus|napoli',
  'bayern munich|borussia dortmund',
  'borussia dortmund|schalke',
  'marseille|paris saint-germain',
  'lyon|marseille',
  'lyon|saint-etienne',
  'celtic|rangers',
  'benfica|porto',
  'benfica|sporting cp',
  'ajax|feyenoord',
  'ajax|psv',
]);

const DERBY_RIVAL_EN_RE = /\b(?:derby|rivalry|rivals|cl[aá]sico|klassiker|classique|top[- ]four|top\s+4\s+clash)\b/i;

// Generic league-overview boilerplate detector (when zero specific clubs or players are named)
const GENERIC_OVERVIEW_TI_RE =
  /(?:ንኹለን\s+ጋንታታት|ዝሳተፋ\s+\d+\s+ጋንታታት|ዝገልጽ\s+ትሕዝቶ[\s\S]{0,100}ዝርዝራዊ\s+ሓበሬታ|ዝርዝራዊ\s+ሓበሬታ\s+ብዛዕባ\s+\d+\s+ጋንታታት)/;
const GENERIC_OVERVIEW_EN_RE =
  /\b(?:lowdown\s+on\s+the\s+\d+|guide\s+to\s+all\s+\d+|all\s+\d+\s+(?:champions\s+league|premier\s+league|la\s+liga|serie\s+a|bundesliga|ligue\s+1|europa\s+league)\s+(?:teams|clubs)|team-by-team\s+guide|club-by-club|complete\s+guide\s+to\s+the\s+\d+)\b/i;

// Nonsensical rank / revenue hallucination detector
const GARBLED_RANK_REVENUE_PATTERNS = Object.freeze([
  /ብመኽሰብ\s+መሰረት\s+ኣታዊታት/,
  /(?:ቀዳመይቲ|ካልኣይቲ|ሳልሰይቲ|ራብዓይቲ)\s+ን[\u1200-\u135A\s-]{2,28}\s+(?:ስዒባ|ቀዲማ)\s+(?:ቀዳመይቲ|ካልኣይቲ|ሳልሰይቲ|ራብዓይቲ)/,
  /ካልኣይቲ[^።]{0,45}ስዒባ\s+ሳልሰይቲ/,
  /ቀዳመይቲ[^።]{0,45}ስዒባ\s+ካልኣይቲ/,
]);

// Explicit player age mentions in Tigrigna for conflicting-ages mashup detection
const EXPLICIT_TI_AGE_PATTERNS = Object.freeze([
  /(?:ን?ወዲ|ጓል)\s+(1[6-9]|[23]\d|4[0-5])(?:\s+ዓመት)?/g,
  /(?:ዕድመኡ|ዕድመኣ)\s+(1[6-9]|[23]\d|4[0-5])/g,
  /[\u1200-\u135A]{2,}\s*\(\s*(1[6-9]|[23]\d|4[0-5])\s*\)/g,
]);

function normalizeClubRivalryKey(rawClub) {
  const k = stripDiacriticsBasic(String(rawClub || ''))
    .toLowerCase()
    .replace(/\b(?:fc|cf|sc|ac|afc|as|ss|sv|vfb|vfl|rcd|ud|cd|ogc|osc|rc|sd|1\.)\b/g, ' ')
    .replace(/[^a-z0-9\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const aliasMap = {
    'man city': 'manchester city',
    'man united': 'manchester united',
    'man utd': 'manchester united',
    spurs: 'tottenham',
    'tottenham hotspur': 'tottenham',
    barca: 'barcelona',
    atleti: 'atletico madrid',
    atletico: 'atletico madrid',
    'athletic club': 'athletic bilbao',
    athletic: 'athletic bilbao',
    sociedad: 'real sociedad',
    betis: 'real betis',
    inter: 'inter milan',
    milan: 'ac milan',
    juve: 'juventus',
    bayern: 'bayern munich',
    dortmund: 'borussia dortmund',
    psg: 'paris saint-germain',
    'paris sg': 'paris saint-germain',
    'olympique de marseille': 'marseille',
    om: 'marseille',
    'olympique lyonnais': 'lyon',
    newcastle: 'newcastle',
    'newcastle united': 'newcastle',
    'wolves': 'wolves',
  };
  return aliasMap[k] || k;
}

function isMesatiEligibleMatch({ home = '', away = '', homePos = 0, awayPos = 0, sourceEn = '', clubsTi = [] } = {}) {
  if (DERBY_RIVAL_EN_RE.test(String(sourceEn || ''))) return true;
  const hp = Number(homePos);
  const ap = Number(awayPos);
  if (Number.isFinite(hp) && Number.isFinite(ap) && hp >= 1 && hp <= 4 && ap >= 1 && ap <= 4) {
    return true;
  }
  const pairsToCheck = [];
  if (home && away) {
    pairsToCheck.push([normalizeClubRivalryKey(home), normalizeClubRivalryKey(away)]);
  }
  // Also map canonical Tigrigna clubs back to English rivalry keys when checking free-form articles
  if (Array.isArray(clubsTi) && clubsTi.length >= 2) {
    const tiToEn = new Map();
    for (const [en, ti] of Object.entries(CLUBS_TI)) {
      const rk = normalizeClubRivalryKey(en);
      if (!tiToEn.has(ti) || rk.length > tiToEn.get(ti).length) {
        tiToEn.set(ti, rk);
      }
    }
    const enClubs = clubsTi.map((c) => tiToEn.get(c)).filter(Boolean);
    for (let i = 0; i < enClubs.length; i++) {
      for (let j = i + 1; j < enClubs.length; j++) {
        pairsToCheck.push([enClubs[i], enClubs[j]]);
      }
    }
  }
  for (const [a, b] of pairsToCheck) {
    if (!a || !b || a === b) continue;
    const key = a < b ? `${a}|${b}` : `${b}|${a}`;
    if (KNOWN_RIVALRY_PAIRS.has(key)) return true;
  }
  return false;
}

/**
 * Enforces the strict `መሳጢ` gate on generated Tigrigna copy:
 * strips `መሳጢ` unless the clubs are known rivals, play a derby match, or are both in the Top 4.
 */
function enforceMesatiGate(tiText, { home = '', away = '', homePos = 0, awayPos = 0, sourceEn = '' } = {}) {
  const s = String(tiText || '');
  if (!s || !s.includes('መሳጢ')) return { text: s, stripped: false };
  const sig = extractEntitySignature(`${sourceEn || ''} ${s}`);
  if (isMesatiEligibleMatch({ home, away, homePos, awayPos, sourceEn, clubsTi: sig.clubs })) {
    return { text: s, stripped: false };
  }
  const cleaned = s
    .replace(/መሳጢ\s+/g, '')
    .replace(/\s+መሳጢ(?=[።፣፤.,!?;:]|$)/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return { text: cleaned, stripped: cleaned !== s };
}

/**
 * Places player ages BEFORE the player's name across all forms:
 *   - `ኤርሊንግ ሃላንድ (26)` -> `ወዲ 26 ዓመት ኤርሊንግ ሃላንድ`
 *   - `ንኤርሊንግ ሃላንድ (26)` -> `ንወዲ 26 ዓመት ኤርሊንግ ሃላንድ`
 *   - `ኤርሊንግ ሃላንድ ንወዲ 26 ዓመት` -> `ንወዲ 26 ዓመት ኤርሊንግ ሃላንድ`
 *   - `ንኣማኑኤል ዛቢሪ ወዲ 21 ዓመት` -> `ንወዲ 21 ዓመት ኣማኑኤል ዛቢሪ`
 *   - `ፋረስ ቻቢ ወዲ 24 ዓመት` -> `ወዲ 24 ዓመት ፋረስ ቻቢ`
 * Preserves age-first anchor phrasing like `እዚ ወዲ 25 ዓመት ኣጥቃዓይ`.
 */
function expandPlayerAgeParentheticals(rawText) {
  let out = String(rawText || '');
  if (!out) return { text: out, changed: false };
  let changed = false;

  // 1. `<Name> (26)` / `ን<Name> (26)` -> `(ን)ወዲ 26 ዓመት <Name>`
  if (/\(\s*\d{2}\s*\)/.test(out)) {
    out = out.replace(PLAYER_AGE_PAREN_RE, (full, span, ageStr) => {
      const { prefix, name } = splitNonNamePrefixFromNameSpan(span);
      if (!name) return full;
      changed = true;
      const hasObjN = /^ን[\u1200-\u135A]{2,}/.test(name);
      const bareName = hasObjN ? name.slice(1) : name;
      const agePhrase = hasObjN ? `ንወዲ ${ageStr} ዓመት` : `ወዲ ${ageStr} ዓመት`;
      return `${prefix ? `${prefix} ` : ''}${agePhrase} ${bareName}`;
    });
  }

  // 2. `<Name> ንወዲ 26 ዓመት` -> `ንወዲ 26 ዓመት <Name>`
  if (out.includes('ንወዲ')) {
    out = out.replace(PLAYER_POST_NEWEDI_RE, (full, span, ageStr) => {
      const { prefix, name } = splitNonNamePrefixFromNameSpan(span);
      if (!name) return full;
      changed = true;
      const bareName = /^ን[\u1200-\u135A]{2,}/.test(name) ? name.slice(1) : name;
      return `${prefix ? `${prefix} ` : ''}ንወዲ ${ageStr} ዓመት ${bareName}`;
    });
  }

  // 3. `ን<Name> ወዲ 21 ዓመት` -> `ንወዲ 21 ዓመት <Name>` AND `<Name> ወዲ 24 ዓመት` -> `ወዲ 24 ዓመት <Name>`
  if (out.includes('ወዲ')) {
    out = out.replace(PLAYER_POST_WEDI_RE, (full, span, ageStr) => {
      const { prefix, name } = splitNonNamePrefixFromNameSpan(span);
      if (!name) return full;
      // Do NOT reorder when `ወዲ` already follows demonstrative/role noun (`እዚ ወዲ 25 ዓመት`, `እቲ ወዲ 21 ዓመት`)
      if (AGE_NON_NAME_WORDS.has(name)) return full;
      changed = true;
      const hasObjN = /^ን[\u1200-\u135A]{2,}/.test(name);
      const bareName = hasObjN ? name.slice(1) : name;
      const agePhrase = hasObjN ? `ንወዲ ${ageStr} ዓመት` : `ወዲ ${ageStr} ዓመት`;
      return `${prefix ? `${prefix} ` : ''}${agePhrase} ${bareName}`;
    });
  }

  return { text: out, changed };
}

function normalizeMediaInterviewPhrasing(rawText) {
  let out = String(rawText || '');
  if (!out) return { text: out, changed: false };
  const before = out;
  const buildPhrase = (media, verb) => {
    const fem = /ተዛሪባ|ዝሃበቶ|ክትዛረብ/.test(verb);
    return `ምስ ${media.replace(/\s+/g, ' ').trim()} ኣብ ${fem ? 'ዝገበረቶ' : 'ዝገበሮ'} ቃለመሕትት`;
  };
  out = out.replace(MEDIA_TYPE_INTERVIEW_RE, (_, mediaType, mediaName, verb) =>
    buildPhrase(`${mediaType}${mediaName || ''}`, verb)
  );
  out = out.replace(NAMED_MEDIA_INTERVIEW_RE, (_, mediaName, verb) => buildPhrase(mediaName, verb));
  out = out.replace(INTERVIEW_COMPOUND_RE, '$1ቃለመሕትት');
  return { text: out, changed: out !== before };
}

function repairInvertedObjectMatchup(rawText) {
  const s = String(rawText || '');
  if (!s) return { text: s, changed: false };
  const out = s.replace(INVERTED_DUP_OBJECT_RE, 'ን$3 $2 $1');
  return { text: out, changed: out !== s };
}

/**
 * Checks whether Tigrigna inverted the subject/object `ን-` direction compared to an explicit
 * English victory statement (e.g., EN: `City crushed Brentford`, TI: `ብሬንትፎርድ ንሲቲ ዝደሃኸታ`).
 */
function checkObjectDirectionInversion(sourceEn, tiText) {
  const src = String(sourceEn || '');
  const ti = String(tiText || '');
  if (!src || !ti) return { inverted: false, detail: '' };
  const m = src.match(
    /\b([A-Z][A-Za-z'’-]+(?:\s+[A-Z][A-Za-z'’-]+)?)\s+(?:beat|beats|defeated|defeats|crushed|crushes|thrashed|thrashes|hammered|routed|overcame|edged)\s+([A-Z][A-Za-z'’-]+(?:\s+[A-Z][A-Za-z'’-]+)?)\b/
  );
  if (!m) return { inverted: false, detail: '' };

  const resolveTiForms = (enPhrase) => {
    const k = stripDiacriticsBasic(enPhrase).toLowerCase().trim();
    const forms = new Set();
    if (CLUBS_TI[k]) forms.add(CLUBS_TI[k]);
    if (k === 'city' || k === 'man city' || k === 'manchester city') {
      forms.add('ሲቲ');
      forms.add('ማንቸስተር ሲቲ');
    }
    if (k === 'united' || k === 'man united' || k === 'man utd') {
      forms.add('ዩናይትድ');
      forms.add('ማንቸስተር ዩናይትድ');
    }
    return [...forms];
  };

  const winnerForms = resolveTiForms(m[1]);
  const loserForms = resolveTiForms(m[2]);
  if (!winnerForms.length || !loserForms.length) return { inverted: false, detail: '' };

  for (const wTi of winnerForms) {
    for (const lTi of loserForms) {
      if (wTi === lTi) continue;
      // Flag if winner is marked as `ን<Winner>` right before a defeat verb while loser is subject
      const invRe1 = new RegExp(`ን${escapeRegExp(wTi)}\\s+(?:ዝደሃኸታ|ዝደሃኻ|ዝሰዓረታ|ዝሰዓራ|ዝረትዓታ|ስዒራ|ረቲዓ)[^።]{0,20}${escapeRegExp(lTi)}`);
      const invRe2 = new RegExp(`${escapeRegExp(lTi)}[^።]{0,25}ን${escapeRegExp(wTi)}[^።]{0,20}(?:ስዒራ|ረቲዓ|ደሃኸታ)`);
      if (invRe1.test(ti) || invRe2.test(ti)) {
        return { inverted: true, detail: `${m[1]} beat ${m[2]} but TI marked ን${wTi}` };
      }
    }
  }
  return { inverted: false, detail: '' };
}

/**
 * Reorders multi-sentence posts that contain a question so the question opens the post
 * and the answer sentences appear at the end.
 */
function reorderQuestionFirstAnswerLast(rawText) {
  const s = String(rawText || '').trim();
  if (!s || !/[?፧]/.test(s)) return { text: s, changed: false };
  const sents = splitTigrignaSentences(s);
  if (sents.length < 2) return { text: s, changed: false };
  const isQ = (sent) => /[?፧]["'”’»)]*$/.test(sent.trim());
  if (isQ(sents[0])) return { text: s, changed: false };
  const questions = sents.filter(isQ);
  if (questions.length === 0) return { text: s, changed: false };
  const answers = sents.filter((sent) => !isQ(sent));
  const reordered = [...questions, ...answers].join(' ').trim();
  return { text: reordered, changed: reordered !== s };
}

/**
 * Flags generic league/tournament overview boilerplate that lacks any specific club or player.
 */
function checkGenericOverviewBoilerplate(tiText, enText = '') {
  const ti = String(tiText || '');
  const en = String(enText || '');
  const looksGeneric = GENERIC_OVERVIEW_TI_RE.test(ti) || GENERIC_OVERVIEW_EN_RE.test(en);
  if (!looksGeneric) return { generic: false, reason: '' };
  const sig = extractEntitySignature(`${en} ${ti}`);
  if (sig.clubs.length === 0 && sig.persons.length === 0) {
    return { generic: true, reason: 'generic_overview_no_entities' };
  }
  return { generic: false, reason: '' };
}

/**
 * Flags garbled/nonsensical rank & revenue hallucinations (e.g.,
 * `ብመኽሰብ መሰረት ኣታዊታት ተለቪዥን ካልኣይቲ ንሪያል ማድሪድ ስዒባ ሳልሰይቲ`).
 */
function checkRankRevenueHallucination(tiText) {
  const s = String(tiText || '');
  if (!s) return { hallucinated: false, matched: '' };
  for (const re of GARBLED_RANK_REVENUE_PATTERNS) {
    const m = s.match(re);
    if (m) return { hallucinated: true, matched: m[0] };
  }
  return { hallucinated: false, matched: '' };
}

function checkHallucinatedGarbleTokens(tiText) {
  const s = String(tiText || '');
  const matchedTokens = HALLUCINATED_GARBLE_TOKENS.filter((tok) => s.includes(tok));
  return { leaked: matchedTokens.length > 0, matchedTokens };
}

function checkRoyalCrosswireLeak(sourceEn, tiText) {
  const src = String(sourceEn || '');
  const ti = String(tiText || '');
  if (!ti || SOURCE_ROYAL_ALLOW_RE.test(src)) {
    return { leaked: false, matchedTokens: [] };
  }
  const matchedTokens = ROYAL_CROSSWIRE_TOKENS.filter((tok) => ti.includes(tok));
  return { leaked: matchedTokens.length > 0, matchedTokens };
}

/**
 * Flags short generated briefs/summaries (`<= maxChars`, default 450) that contain
 * two or more conflicting player ages (e.g. both `ወዲ 21` and `ወዲ 23`), catching
 * cross-item mashups for Critic retry/review instead of silently merging them.
 */
function checkConflictingAgesInBrief(tiText, { maxChars = 450 } = {}) {
  const s = String(tiText || '').trim();
  if (!s || s.length > maxChars) {
    return { conflicting: false, ages: [] };
  }
  const ages = new Set();
  for (const re of EXPLICIT_TI_AGE_PATTERNS) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(s)) !== null) {
      ages.add(Number(m[1]));
    }
  }
  const sorted = [...ages].sort((a, b) => a - b);
  return { conflicting: sorted.length >= 2, ages: sorted };
}

const TI_OVERLAP_STOPWORDS = new Set([
  'ኣብ', 'ናይ', 'ምስ', 'ካብ', 'ናብ', 'ድማ', 'ከኣ', 'ግን', 'ከም', 'እቲ', 'እታ', 'እቶም', 'እተን', 'እዚ', 'እዛ',
  'እዩ', 'እያ', 'እዮም', 'እየን', 'ኣሎ', 'ኣላ', 'ኣለዉ', 'ኣለዋ', 'ኮይኑ', 'ኮይና', 'ን', 'ብ', 'ዝ', 'ክ',
]);

// Football match scoreline normalizer (`2-1` / `ብ2-1` -> `2ብ1`) while preserving
// seasons (`2025-26`), ISO dates (`2026-12-15`), formations (`4-3-3`), minute ranges (`0-15`, `46-60`),
// and durations (`3-4 ሰሙን`, `2-3 ኣዋርሕ`, `1-2 ዓመት`).
const MATCH_SCORE_HYPHEN_RE = /(?<![\d.+–—-])(?:(?<=^|[\s።፣፤.,!?;:()\[\]"'‘’“”])ብ)?(\d{1,2})-(\d{1,2})(?![\d.%–—:-])/g;
const SCORE_RANGE_PREFIX_RE = /(?:ደቓይቕ|ደቒቕ|ዕድመ|ዓመተ-ትምህርቲ|ዓመተ-ስፖርት|ዓመት|ካብ|መድረኽ)\s*$/;
const SCORE_DURATION_SUFFIX_RE = /^\s*(?:ዓመት|ዓመታት|ኣዋርሕ|ወርሒ|ሰሙን|ሰሙናት|መዓልቲ|መዓልታት|ደቒቕ|ደቓይቕ|ሚልዮን|ኪ\.ሜ|ሜትሮ|ነጥቢ)/;

function normalizeTigrignaMatchScores(rawText) {
  const s = String(rawText || '');
  if (!s || !/[\u1200-\u135A]/.test(s)) return { text: s, changed: false };
  let changed = false;
  const out = s.replace(MATCH_SCORE_HYPHEN_RE, (full, aStr, bStr, offset, fullStr) => {
    const a = Number(aStr);
    const b = Number(bStr);
    if (!Number.isFinite(a) || !Number.isFinite(b) || a > 15 || b > 15) return full;
    const before = fullStr.slice(Math.max(0, offset - 20), offset);
    const after = fullStr.slice(offset + full.length, offset + full.length + 20);
    if (SCORE_RANGE_PREFIX_RE.test(before) || SCORE_DURATION_SUFFIX_RE.test(after)) {
      return full;
    }
    changed = true;
    return `${aStr}ብ${bStr}`;
  });
  return { text: out, changed };
}

/**
 * Stage 1a: Deterministic post-generation canonical normalizer (`$0 GPU`).
 * Normalizes known club/manager/term variants from `config/entities_ti.json`,
 * normalizes `ዋንጫ ኤፍኤ ከፕ` -> `ዋንጫ ኤፍኤ ካፕ` (preserving `ዋንጫ ኤፍኤ ካፕ` intact) while stripping
 * other redundant `ከፕ` suffixes, formats match scores as `XብY` (without touching seasons/dates/formations),
 * strips literal `ኤፍሲ ` prefixes before club names, and removes stray `ቀጺሉ ይቕረብ` teaser tails.
 */
// Deterministic teammate normalizer: enforce `ወዲ ጋንታ` / `ደቂ ጋንታ` and never `መጻምድቲ`
const TEAMMATE_INFLECTION_RULES = Object.freeze([
  [/መጻምድ?ቶም/g, 'ደቂ ጋንታኦም'],
  [/መጻምድ?ተን/g, 'ደቂ ጋንታአን'],
  [/መጻምድ?ትና/g, 'ደቂ ጋንታና'],
  [/መጻምድ?ትኹም/g, 'ደቂ ጋንታኹም'],
  [/መጻምድ?ትኻ/g, 'ወዲ ጋንታኻ'],
  [/መጻምድ?ተይ/g, 'ወዲ ጋንታይ'],
  [/መጻምድ?ቱ/g, 'ወዲ ጋንታኡ'],
  [/መጻምድ?ታ/g, 'ወዲ ጋንታኣ'],
  [/መጻምድቲ|መጻምዲ/g, 'ወዲ ጋንታ'],
]);

function normalizeTeammateTermTi(rawText) {
  let out = String(rawText || '');
  if (!out || !/መጻም/.test(out)) return { text: out, changed: false };
  const before = out;
  for (const [re, rep] of TEAMMATE_INFLECTION_RULES) {
    out = out.replace(re, rep);
  }
  return { text: out, changed: out !== before };
}

function normalizeTigrignaCanonical(rawText) {
  let out = String(rawText || '');
  const repairs = [];
  if (!out.trim()) return { text: '', repairs };

  // 1. Apply canonical variant replacements from config/entities_ti.json
  let variantHit = false;
  for (const rule of SORTED_TI_VARIANTS) {
    if (out.includes(rule.from)) {
      out = out.split(rule.from).join(rule.to);
      variantHit = true;
    }
  }
  if (/መጋበርያ|ዓርሞሽሽ/.test(out)) {
    out = out.replace(/መጋበርያ|ዓርሞሽሽ/g, 'ዓርሞሸሽ');
    variantHit = true;
  }
  if (variantHit) repairs.push('entity_variant_normalized');

  // 2. Normalize `ዋንጫ ኤፍኤ ከፕ` -> `ዋንጫ ኤፍኤ ካፕ`, preserve `ዋንጫ ኤፍኤ ካፕ` intact, and strip other `ከፕ` suffixes
  const beforeCup = out;
  out = out.replace(/ዋንጫ\s+ኤፍኤ\s+ከፕ/g, 'ዋንጫ ኤፍኤ ካፕ');
  out = out.replace(/ዋንጫ((?:\s+[\u1200-\u135A0-9A-Za-z-]{2,20}){0,2})\s+ከፕ/g, 'ዋንጫ$1');
  if (out !== beforeCup) repairs.push('cup_suffix_cleaned');

  // 3. Format match scorelines as Haddas Ertra house style `XብY` (preserving seasons/dates/formations/minute ranges)
  const scoreRes = normalizeTigrignaMatchScores(out);
  if (scoreRes.changed) {
    out = scoreRes.text;
    repairs.push('score_format_normalized');
  }

  // 4. Strip literal `ኤፍሲ ` prefixes before club names
  const beforeFc = out;
  out = out.replace(FC_PREFIX_CLUB_RE, '');
  out = out.replace(FC_PREFIX_GENERIC_RE, '');
  if (out !== beforeFc) repairs.push('fc_prefix_stripped');

  // 5. Place player ages BEFORE player names across parenthetical & post-name forms
  const ageRes = expandPlayerAgeParentheticals(out);
  if (ageRes.changed) {
    out = ageRes.text;
    repairs.push('age_order_normalized');
  }

  // 5b. Fixture date phrasing: `ብ<Date> ኣብ ዝካየድ እዚ ጸወታ` -> `እዚ <Date> ዝካየድ ጸወታ`
  const beforeFixDate = out;
  out = out.replace(FIXTURE_DATE_REORDER_RE, 'እዚ $1 ዝካየድ ጸወታ');
  if (out !== beforeFixDate) repairs.push('fixture_date_reordered');

  // 5c. Second-place phrasing: append `ትስዕባ` / `ይስዕቦ`
  const beforeSecond = out;
  out = out.replace(/ካልኣይቲ\s+ኮይና\s+ኣላ/g, 'ካልኣይቲ ኮይና ትስዕባ ኣላ');
  out = out.replace(/ካልኣይ\s+ኮይኑ\s+ኣሎ/g, 'ካልኣይ ኮይኑ ይስዕቦ ኣሎ');
  if (out !== beforeSecond) repairs.push('second_place_enriched');

  // 5d. Ordinal ranks above 10 (`> 10`): `ኣብ መበል <N> ደረጃ` (never append `ይ` after 10)
  const beforeOrd10 = out;
  out = out.replace(ORDINAL_OVER_10_WITH_MEBEL_RE, 'መበል $1 ደረጃ');
  out = out.replace(ORDINAL_OVER_10_RE, 'ኣብ መበል $1 ደረጃ');
  if (out !== beforeOrd10) repairs.push('ordinal_over_10_normalized');

  // 5e. Feminine club appointment verb (`ሰምያ`), feminine goal verb (`ብዘመዝገባ`), Amharic `ትኽክለኛነት`, standings `ኣብ` pairing, domain suffixes, spelling & title fixes
  const beforeClubGram = out;
  out = out.replace(CLUB_FEMININE_SEMYA_RE, '$1 ሰምያ');
  out = out.replace(/ብዘመዝገቦ\s+((?:ወሳኒት\s+|መዐወቲት\s+)?ሸቶ)/g, 'ብዘመዝገባ $1');
  out = out.replace(/ትኽክለኛነት/g, 'ውጽኢታውነት');
  out = out.replace(/ዋንነት\s+ኩዕሶ\s+(ክትቆጻጸር|ተቆጻጺራ)/g, 'ኩዕሶ $1');
  out = out.replace(/ኣብ\s+((?:መበል\s+\d+|\d+ይ)\s+ደረጃ)\s+(ሒዛ|ክትሕዝ)/g, '$1 $2');
  out = out.replace(/ደረጃ\s+ተሪፋ\s+ኣላ/g, 'ደረጃ ተቐሚጣ ኣላ');
  out = out.replace(/ኣልፍሬዶፐዱላ(?:\.com)?/gi, 'ኣልፍሬዶ ፐዱላ');
  out = out.replace(GEEZ_DOMAIN_SUFFIX_RE, '$1');
  out = out.replace(/ስታድየም/g, 'ስታድዩም');
  out = out.replace(/ቀዳማይ\s+ሚኒስተር\s+(ፈደረሽን|ፊፋ|ዩኤፋ)/g, 'ፕረዚደንት $1');
  out = out.replace(LEAGUE_PLUS_NATIONALITY_RE, '$1 $2');
  out = out.replace(NATIONALITY_PLUS_LEAGUE_RE, '$1 $2');
  out = out.replace(/\bw[ou]nderkids?\b/gi, 'ተኣምራታዊ በዓል ተውህቦ');
  out = out.replace(/መስርሕ\s+ምስግጋር\s+ጥሪት\s+ጥሪ/g, 'መስኮት ምስግጋር ጥሪ');
  out = out.replace(/ጥሪት\s+ጥሪ/g, 'መስኮት ምስግጋር ጥሪ');
  if (out !== beforeClubGram) repairs.push('club_grammar_normalized');

  const teammateRes = normalizeTeammateTermTi(out);
  if (teammateRes.changed) {
    out = teammateRes.text;
    repairs.push('teammate_term_normalized');
  }

  // 5f. Media interview phrasing (`ምስ <media> ኣብ ዝገበሮ ቃለመሕትት`)
  const mediaRes = normalizeMediaInterviewPhrasing(out);
  if (mediaRes.changed) {
    out = mediaRes.text;
    repairs.push('media_interview_normalized');
  }

  // 5g. Repair duplicated-club inverted object `ን-` matchups (`ንሲቲ ዝደሃኸታ ብሬንትፎርድ ሲቲ` -> `ንብሬንትፎርድ ዝደሃኸታ ሲቲ`)
  const invRes = repairInvertedObjectMatchup(out);
  if (invRes.changed) {
    out = invRes.text;
    repairs.push('object_direction_repaired');
  }

  // 6. Standardize verbose transfer news leads -> `ዜና ምስግጋር` & trim trailing word after `ዝመጽእ`
  const beforeZemetsie = out;
  out = out.replace(VERBOSE_TRANSFER_LEAD_RE, 'ዜና ምስግጋር');
  out = out.replace(TRANSFER_LEAD_ZEMETSIE_RE, '$1');
  if (out !== beforeZemetsie) repairs.push('transfer_lead_trimmed');

  // 7. Strip hallucinated/garbled tokens (`ንወንደራዊ`, `መወዓዒ`) so they never reach published copy
  const beforeGarbleTok = out;
  out = out.replace(HALLUCINATED_GARBLE_RE, ' ');
  for (const tok of HALLUCINATED_GARBLE_TOKENS) {
    if (out.includes(tok)) out = out.split(tok).join(' ');
  }
  if (out !== beforeGarbleTok) repairs.push('garble_token_stripped');

  // 8. Aggressively strip video filler, `ንተወሳኺ ሓበሬታ`, and `ቀጺሉ ይቕረብ` teaser boilerplate
  const beforeTeaser = out;
  out = out.replace(VIDEO_FILLER_RE, '');
  out = out.replace(MORE_INFO_BOILERPLATE_RE, ' ');
  out = out.replace(/\s*(?:ቀጺሉ\s+ይቕረብ|ዝርዝር\s+ቀጺሉ\s+ይቕረብ|ተወሳኺ\s+ኣንብብ)[።.!…\s]*$/g, '');
  if (out !== beforeTeaser) repairs.push('teaser_tail_stripped');

  // 9. Question-first structure with answer at the end
  const qRes = reorderQuestionFirstAnswerLast(out);
  if (qRes.changed) {
    out = qRes.text;
    repairs.push('question_first_reordered');
  }

  // 10. Auto-close any unbalanced opening curly quote `“` at the end of a brief
  const openQuotes = (out.match(/“/g) || []).length;
  const closeQuotes = (out.match(/”/g) || []).length;
  if (openQuotes > closeQuotes) {
    const missing = '”'.repeat(openQuotes - closeQuotes);
    if (/[።፧?!.]$/.test(out)) {
      out = out.replace(/([።፧?!.])$/, `${missing}$1`);
    } else {
      out = `${out}${missing}`;
    }
    repairs.push('unbalanced_quote_closed');
  }

  out = out
    .replace(/[።፡]*።[።፡]*/g, '።')
    .replace(/፡{2,}/g, '፡')
    .replace(/\s+/g, ' ')
    .replace(/\s+([።፣፤፡.,!?;:])/g, '$1')
    .trim();
  return { text: out, repairs };
}

/**
 * Stage 1b: Strips stray foreign-script garble (CJK, Hangul, Arabic, Hebrew, Cyrillic,
 * Greek, Georgian, Armenian, ZWNJ) and glued lowercase-Latin corruption on Ge'ez tokens
 * while preserving allowed English acronyms, digits, and standard punctuation.
 */
function stripForeignScriptGarble(rawText) {
  let out = String(rawText || '');
  const repairs = [];
  if (!out.trim()) return { text: '', repairs };

  const beforeForeign = out;
  out = out.replace(FOREIGN_SCRIPT_CHAR_RE, ' ');
  if (out !== beforeForeign) repairs.push('foreign_script_stripped');

  const beforeGlued = out;
  out = out.replace(GEEZ_GLUED_LATIN_TAIL_RE, '$1');
  out = out.replace(LATIN_GLUED_GEEZ_HEAD_RE, '$2');
  if (out !== beforeGlued) repairs.push('glued_latin_stripped');

  out = out
    .replace(/[።፡]*።[።፡]*/g, '።')
    .replace(/፡{2,}/g, '፡')
    .replace(/\s+/g, ' ')
    .replace(/\s+([።፣፤፡.,!?;:])/g, '$1')
    .trim();
  return { text: out, repairs };
}

function isFiniteVerbLeadTi(rawLead) {
  const clean = String(rawLead || '').replace(/[።፡.:\s]+$/, '').trim();
  if (!clean) return false;
  return FINITE_VERB_LEAD_END_RE.test(clean);
}

function geezWordSet(text) {
  const words = String(text || '')
    .replace(/[።፣፤፡.,!?;:()\[\]"'‘’“”«»]/g, ' ')
    .split(/\s+/)
    .map((w) => w.trim())
    .filter((w) => w.length >= 2 && !TI_OVERLAP_STOPWORDS.has(w));
  return new Set(words);
}

function splitTigrignaSentences(text) {
  return String(text || '')
    .trim()
    .split(/(?<=[።፧?!])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * Stage 1c: Headline-vs-body overlap repair (`> 60%` overlap threshold).
 * If the first sentence of `body` repeats > 60% of the headline words, trims that
 * redundant opening sentence cleanly instead of dropping the article.
 */
function repairHeadlineBodyOverlap(rawLead, rawBody, { threshold = 0.6 } = {}) {
  const lead = String(rawLead || '').trim();
  const body = String(rawBody || '').trim();
  if (!lead || !body) return { lead, body, trimmed: false, overlap: 0 };

  const leadWords = geezWordSet(lead);
  if (leadWords.size < 3) return { lead, body, trimmed: false, overlap: 0 };

  const sents = splitTigrignaSentences(body);
  if (sents.length === 0) return { lead, body, trimmed: false, overlap: 0 };

  const firstWords = geezWordSet(sents[0]);
  if (firstWords.size === 0) return { lead, body, trimmed: false, overlap: 0 };

  let inter = 0;
  for (const w of leadWords) {
    if (firstWords.has(w)) inter++;
  }
  const denom = Math.min(leadWords.size, firstWords.size);
  const overlap = denom > 0 ? inter / denom : 0;

  if (overlap > threshold) {
    if (sents.length >= 2) {
      return { lead, body: sents.slice(1).join(' ').trim(), trimmed: true, overlap: Number(overlap.toFixed(2)) };
    }
    // Single-sentence body that mostly duplicates the lead: keep the richer one without duplicating
    if (sents[0].length >= lead.length) {
      return { lead: '', body: sents[0], trimmed: true, overlap: Number(overlap.toFixed(2)) };
    }
    return { lead, body: '', trimmed: true, overlap: Number(overlap.toFixed(2)) };
  }

  return { lead, body, trimmed: false, overlap: Number(overlap.toFixed(2)) };
}

/**
 * Full Stage-1 Auto-Repair (`$0 GPU`, zero extra retries):
 *   1. Canonical entity & house-style variant normalization
 *   2. Foreign-script & glued-Latin garble stripping
 *   3. Finite-verb lead punctuation polish (`።` after finite-verb leads, `፡` after nominal leads)
 *   4. Headline-vs-body >60% overlap trimming
 */
function autoRepairTigrignaOutput({ lead = '', body = '', text = '' } = {}) {
  const repairs = new Set();

  const repairChunk = (s) => {
    const r1 = stripForeignScriptGarble(s);
    r1.repairs.forEach((k) => repairs.add(k));
    const r2 = normalizeTigrignaCanonical(r1.text);
    r2.repairs.forEach((k) => repairs.add(k));
    return r2.text;
  };

  if (!lead && !body && text) {
    const cleaned = repairChunk(text);
    // Also detect inline `Lead፡ Body` or `Lead። Body` for overlap check
    const colonSplit = cleaned.match(/^([^።፡]{12,160}?)([፡።])\s+([\s\S]{25,})$/);
    if (colonSplit) {
      let cLead = colonSplit[1].trim();
      let sep = colonSplit[2];
      let cBody = colonSplit[3].trim();
      if (sep === '፡' && isFiniteVerbLeadTi(cLead)) {
        sep = '።';
        repairs.add('finite_verb_lead_period');
      }
      const ov = repairHeadlineBodyOverlap(cLead, cBody);
      if (ov.trimmed) {
        repairs.add('headline_overlap_trimmed');
        cLead = ov.lead;
        cBody = ov.body;
      }
      const joined = cLead && cBody ? `${cLead}${sep} ${cBody}` : cBody || `${cLead}${sep === '።' ? '።' : '።'}`;
      return { text: joined.trim(), lead: cLead, body: cBody, repairs: [...repairs] };
    }
    return { text: cleaned, lead: '', body: cleaned, repairs: [...repairs] };
  }

  let cleanLead = repairChunk(lead).replace(/[።፡.:\s]+$/, '').trim();
  let cleanBody = repairChunk(body);

  const ov = repairHeadlineBodyOverlap(cleanLead, cleanBody);
  if (ov.trimmed) {
    repairs.add('headline_overlap_trimmed');
    cleanLead = ov.lead;
    cleanBody = ov.body;
  }

  let sep = '፡';
  if (cleanLead && isFiniteVerbLeadTi(cleanLead)) {
    sep = '።';
    repairs.add('finite_verb_lead_period');
  }

  const combined =
    cleanLead && cleanBody
      ? `${cleanLead}${sep} ${cleanBody}`
      : cleanBody || (cleanLead ? `${cleanLead}።` : '');

  const qOrdered = reorderQuestionFirstAnswerLast(combined);
  if (qOrdered.changed) repairs.add('question_first_reordered');

  return {
    text: qOrdered.text.replace(/\s+/g, ' ').replace(/\s+([።፣፤.,!?;:])/g, '$1').trim(),
    lead: cleanLead,
    body: cleanBody,
    repairs: [...repairs],
  };
}

/**
 * Checks Amharic-only markers and Tigrayan `እንት-` prefix leaks.
 */
function checkDialectPurity(tiText) {
  const s = String(tiText || '');
  const amharicHits = [];
  for (const p of AMHARIC_MARKER_PATTERNS) {
    if (p.re.test(s)) amharicHits.push(p.marker);
  }
  const entMatch = s.match(TIGRAYAN_ENT_PREFIX_RE);
  const tigrayanHits = entMatch ? [entMatch[1]] : [];
  return {
    clean: amharicHits.length === 0 && tigrayanHits.length === 0,
    amharicHits,
    tigrayanHits,
  };
}

// ============================================================================
// 6-HOUR ENTITY-SIGNATURE EXTRACTION & OUTLET PRIORITY
// ============================================================================
const CLUB_MATCHERS = Object.freeze(
  Object.entries(CLUBS_TI)
    .filter(([en]) => en.length >= 3)
    .sort((a, b) => b[0].length - a[0].length)
    .map(([en, ti]) => ({
      en,
      canonical: ti,
      re: new RegExp(`\\b${escapeRegExp(en)}\\b`, 'i'),
    }))
);

const PERSON_MATCHERS = Object.freeze(
  Object.entries({ ...MANAGERS_TI, ...PLAYERS_TI })
    .filter(([en]) => en.length >= 4)
    .sort((a, b) => b[0].length - a[0].length)
    .map(([en, ti]) => ({
      en,
      canonical: ti,
      re: new RegExp(`\\b${escapeRegExp(en)}\\b`, 'i'),
    }))
);

const NON_PERSON_CAP_WORDS = new Set([
  'premier', 'league', 'champions', 'europa', 'conference', 'serie', 'liga', 'bundesliga', 'ligue',
  'cup', 'world', 'euro', 'afcon', 'uefa', 'fifa', 'var', 'bbc', 'espn', 'sky', 'sports', 'sport',
  'football', 'italia', 'bulinews', 'guardian', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday',
  'saturday', 'sunday', 'january', 'february', 'march', 'april', 'may', 'june', 'july', 'august',
  'september', 'october', 'november', 'december', 'england', 'spain', 'italy', 'germany', 'france',
  'europe', 'london', 'madrid', 'milan', 'munich', 'paris', 'manchester', 'liverpool', 'stadium',
  'park', 'arena', 'united', 'city', 'real', 'inter', 'atletico', 'borussia', 'bayer', 'bayern',
  'the', 'after', 'amid', 'over', 'with', 'from', 'into', 'ahead', 'matchday', 'transfer', 'news',
]);

/**
 * Extracts canonical clubs, persons (players/managers), and normalized unordered
 * entity-pair signatures (`cc:<club1>|<club2>` and `cp:<club>|<person>`) from English/Tigrigna text.
 */
function extractEntitySignature(rawText) {
  const normEn = stripDiacriticsBasic(String(rawText || ''));
  const clubs = new Set();
  const persons = new Set();

  for (const m of CLUB_MATCHERS) {
    if (m.re.test(normEn) || normEn.includes(m.canonical)) {
      clubs.add(m.canonical);
    }
  }
  for (const m of PERSON_MATCHERS) {
    if (m.re.test(normEn) || normEn.includes(m.canonical)) {
      persons.add(m.canonical);
    }
  }

  // Fallback: detect capitalized two-word person names (e.g., "John Stones", "Liam Rosenior") not matching clubs/leagues
  const twoWordCaps = normEn.match(/\b[A-Z][a-z]{2,15}\s+[A-Z][a-z]{2,18}\b/g) || [];
  for (const phrase of twoWordCaps) {
    const low = phrase.toLowerCase();
    if (CLUBS_TI[low] || MANAGERS_TI[low] || PLAYERS_TI[low]) continue;
    const parts = low.split(/\s+/);
    if (parts.some((p) => NON_PERSON_CAP_WORDS.has(p) || CLUBS_TI[p])) continue;
    persons.add(`en:${low}`);
  }

  const clubArr = [...clubs].sort();
  const personArr = [...persons].sort();
  const pairs = new Set();

  for (let i = 0; i < clubArr.length; i++) {
    for (let j = i + 1; j < clubArr.length; j++) {
      pairs.add(`cc:${clubArr[i]}|${clubArr[j]}`);
    }
    for (const p of personArr) {
      pairs.add(`cp:${clubArr[i]}|${p}`);
    }
  }

  return { clubs: clubArr, persons: personArr, pairs: [...pairs] };
}

function hasMatchingEntityPair(sigA, sigB) {
  if (!sigA || !sigB || !sigA.pairs?.length || !sigB.pairs?.length) return false;
  const setB = new Set(sigB.pairs);
  return sigA.pairs.some((p) => setB.has(p));
}

function getOutletPriority(tagOrSrc) {
  const raw = String(tagOrSrc || '').trim();
  const up = raw.toUpperCase();
  if (Object.prototype.hasOwnProperty.call(OUTLET_PRIORITY, up)) return OUTLET_PRIORITY[up];
  const low = raw.toLowerCase();
  if (low.includes('bbc')) return 100;
  if (low.includes('athletic')) return 96;
  if (low.includes('guardian')) return 92;
  if (low.includes('sky sports') || low.includes('skysports')) return 88;
  if (low.includes('espn')) return 84;
  if (low.includes('marca')) return 80;
  if (low.includes('football italia') || low.includes('fita')) return 76;
  if (low.includes('uefa')) return 74;
  if (low.includes('bulinews')) return 66;
  if (low.includes('get french football') || low.includes('gffn')) return 66;
  return 50;
}

/**
 * Cycling anti-override guard: prevents non-Eritrean cycling items from drifting
 * into default Eritrean-rider/country priors (e.g., Biniam Girmay, Natnael Tesfatsion,
 * Eritrea) when not present in the English source brief.
 */
function checkCyclingPriorDrift(enText, tiText) {
  const en = String(enText || '');
  const ti = String(tiText || '');
  if (!en || !ti) return { drifted: false, matchedTokens: [] };

  const checks = [
    { tiRe: /ቢንያም\s+ግርማይ|ቢንያም/u, enRe: /\b(?:biniam|girmay)\b/i, label: 'ቢንያም ግርማይ' },
    { tiRe: /ናትናኤል\s+ተስፋጽዮን/u, enRe: /\b(?:natnael|tesfatsion)\b/i, label: 'ናትናኤል ተስፋጽዮን' },
    { tiRe: /ኤርትራ(?:ዊ|ውያን|ዊት)?/u, enRe: /\beritrea(?:n|ns)?\b/i, label: 'ኤርትራ' },
  ];
  const matchedTokens = [];
  for (const c of checks) {
    if (c.tiRe.test(ti) && !c.enRe.test(en)) {
      matchedTokens.push(c.label);
    }
  }
  return { drifted: matchedTokens.length > 0, matchedTokens };
}

module.exports = {
  ENTITIES_JSON_PATH,
  ENTITIES_TI,
  CLUBS_TI,
  COMPETITIONS_TI,
  MANAGERS_TI,
  PLAYERS_TI,
  TERMS_TI,
  TI_VARIANTS,
  OUTLET_PRIORITY,
  AMHARIC_ONLY_MARKERS,
  TIGRAYAN_ENT_PREFIX_RE,
  HALLUCINATED_GARBLE_TOKENS,
  ROYAL_CROSSWIRE_TOKENS,
  KNOWN_RIVALRY_PAIRS,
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
  checkCyclingPriorDrift,
  checkRoyalCrosswireLeak,
  checkConflictingAgesInBrief,
  normalizeTigrignaCanonical,
  normalizeTeammateTermTi,
  stripForeignScriptGarble,
  isFiniteVerbLeadTi,
  repairHeadlineBodyOverlap,
  autoRepairTigrignaOutput,
  checkDialectPurity,
  extractEntitySignature,
  hasMatchingEntityPair,
  getOutletPriority,
};
