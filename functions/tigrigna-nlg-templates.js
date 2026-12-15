'use strict';

/**
 * Deterministic Broadcast-Grade Eritrean Tigrigna NLG Template Engine
 * for Pure-Number Big-5 + UCL + FPL Injury Formula Stories (`$0 GPU`, `0%` Hallucination, `100%` Digit Accuracy).
 *
 * Golden Tigrigna House Style:
 *   - Proper full stop `።` after finite-verb leads (`ይመርሕ ኣሎ።`, `ሒዛ ኣላ።`, `ተዓዊታ።`, `ወጺአን።`).
 *   - Canonical Big-5 spellings: `ላዝዮ` (not `ላጽዮ`), `ሪያል በቲስ` (not `ሪል በቲስ`),
 *     `ናይ ዘይተሳዓርነት`, `ፍጹም ቅላዕ` / `ናጻ ቅላዕ`, `ይግባይ`.
 *   - 2-3 natural, hash-rotated sentence skeletons per archetype so daily wire cards stay varied.
 */

const crypto = require('node:crypto');

const MONTHS_TI = Object.freeze({
  January: 'ጥሪ',
  February: 'ለካቲት',
  March: 'መጋቢት',
  April: 'ሚያዝያ',
  May: 'ግንቦት',
  June: 'ሰነ',
  July: 'ሓምለ',
  August: 'ነሓሰ',
  September: 'መስከረም',
  October: 'ጥቅምቲ',
  November: 'ሕዳር',
  December: 'ታሕሳስ',
});

const COMPETITIONS_TI = Object.freeze({
  PL: 'ፕሪምየር ሊግ',
  CL: 'ሻምፕዮንስ ሊግ',
  PD: 'ላ ሊጋ',
  LIGA: 'ላ ሊጋ',
  SA: 'ሴሪ ኣ',
  SERA: 'ሴሪ ኣ',
  BL1: 'ቡንደስሊጋ',
  FL1: 'ሊግ 1',
  L1: 'ሊግ 1',
  'Premier League': 'ፕሪምየር ሊግ',
  'Champions League': 'ሻምፕዮንስ ሊግ',
  'UEFA Champions League': 'ሻምፕዮንስ ሊግ ኤውሮጳ',
  'La Liga': 'ላ ሊጋ',
  'Primera Division': 'ላ ሊጋ',
  'Serie A': 'ሴሪ ኣ',
  Bundesliga: 'ቡንደስሊጋ',
  'Ligue 1': 'ሊግ 1',
});

const HOUSE_STYLE_TERMS_TI = Object.freeze({
  penalty: 'ፍጹም ቅላዕ',
  free_kick: 'ናጻ ቅላዕ',
  unbeaten: 'ናይ ዘይተሳዓርነት',
  appeal: 'ይግባይ',
});

const CLUBS_TI = Object.freeze({
  // Premier League
  arsenal: 'ኣርሰናል',
  'aston villa': 'ኣስቶን ቪላ',
  bournemouth: 'ቦርንማውዝ',
  brentford: 'ብሬንትፎርድ',
  brighton: 'ብራይተን',
  burnley: 'በርንሊ',
  chelsea: 'ቸልሲ',
  coventry: 'ኮቨንትሪ ሲቲ',
  'coventry city': 'ኮቨንትሪ ሲቲ',
  'crystal palace': 'ክሪስታል ፓላስ',
  everton: 'ኤቨርተን',
  fulham: 'ፉልሃም',
  hull: 'ሃል ሲቲ',
  'hull city': 'ሃል ሲቲ',
  ipswich: 'ኢፕስዊች',
  leeds: 'ሊድስ ዩናይትድ',
  leicester: 'ሌስተር ሲቲ',
  liverpool: 'ሊቨርፑል',
  'man city': 'ማንቸስተር ሲቲ',
  'manchester city': 'ማንቸስተር ሲቲ',
  'man united': 'ማንቸስተር ዩናይትድ',
  'manchester united': 'ማንቸስተር ዩናይትድ',
  newcastle: 'ኒውካስል ዩናይትድ',
  'newcastle united': 'ኒውካስል ዩናይትድ',
  'nottingham forest': 'ኖቲንግሃም ፎረስት',
  southampton: 'ሳውዝሃምፕተን',
  sunderland: 'ሳንደርላንድ',
  tottenham: 'ቶተንሃም',
  'tottenham hotspur': 'ቶተንሃም',
  'west ham': 'ዌስት ሃም',
  wolves: 'ዎልቭስ',
  // La Liga (PD)
  'real madrid': 'ሪያል ማድሪድ',
  barcelona: 'ባርሴሎና',
  'atletico madrid': 'ኣትለቲኮ ማድሪድ',
  'athletic bilbao': 'ኣትለቲክ ቢልባኦ',
  'athletic club': 'ኣትለቲክ ቢልባኦ',
  'real sociedad': 'ሪያል ሶሴዳድ',
  'real betis': 'ሪያል በቲስ',
  betis: 'ሪያል በቲስ',
  villarreal: 'ቪያሪያል',
  sevilla: 'ሰቪያ',
  valencia: 'ቫለንስያ',
  girona: 'ጂሮና',
  osasuna: 'ኦሳሱና',
  'celta vigo': 'ሴልታ ቪጎ',
  celta: 'ሴልታ ቪጎ',
  mallorca: 'ማዮርካ',
  getafe: 'ጌታፌ',
  espanyol: 'ኤስፓኞል',
  'rayo vallecano': 'ራዮ ቫየካኖ',
  alaves: 'ኣላቬስ',
  'las palmas': 'ላስ ፓልማስ',
  leganes: 'ለጋኔስ',
  valladolid: 'ቫያዶሊድ',
  elche: 'ኤልቸ',
  levante: 'ለቫንተ',
  // Serie A (SA)
  inter: 'ኢንተር ሚላን',
  'inter milan': 'ኢንተር ሚላን',
  'ac milan': 'ኤሲ ሚላን',
  milan: 'ኤሲ ሚላን',
  juventus: 'ጁቬንቱስ',
  napoli: 'ናፖሊ',
  atalanta: 'ኣታላንታ',
  roma: 'ሮማ',
  'as roma': 'ሮማ',
  lazio: 'ላዝዮ',
  fiorentina: 'ፊዮረንቲና',
  bologna: 'ቦሎኛ',
  torino: 'ቶሪኖ',
  udinese: 'ኡዲኔዘ',
  genoa: 'ጀኖዋ',
  cagliari: 'ካልያሪ',
  parma: 'ፓርማ',
  verona: 'ቬሮና',
  'hellas verona': 'ቬሮና',
  lecce: 'ለቸ',
  empoli: 'ኤምፖሊ',
  monza: 'ሞንዛ',
  venezia: 'ቬነዝያ',
  como: 'ኮሞ',
  sassuolo: 'ሳሱዎሎ',
  // Bundesliga (BL1)
  bayern: 'ባየርን ሙኒክ',
  'bayern munich': 'ባየርን ሙኒክ',
  dortmund: 'ቦሩስያ ዶርትሙንድ',
  'borussia dortmund': 'ቦሩስያ ዶርትሙንድ',
  leverkusen: 'ባየር ሌቨርኩሰን',
  'bayer leverkusen': 'ባየር ሌቨርኩሰን',
  leipzig: 'ላይፕዚግ',
  'rb leipzig': 'ላይፕዚግ',
  frankfurt: 'ፍራንክፈርት',
  'eintracht frankfurt': 'ፍራንክፈርት',
  stuttgart: 'ሽቱትጋርት',
  freiburg: 'ፍራይቡርግ',
  wolfsburg: 'ዎልፍስቡርግ',
  'werder bremen': 'ቨርደር ብሬመን',
  bremen: 'ቨርደር ብሬመን',
  gladbach: 'ሞንቸንግላድባኽ',
  'borussia monchengladbach': 'ሞንቸንግላድባኽ',
  mainz: 'ማይንዝ',
  augsburg: 'ኣውግስቡርግ',
  hoffenheim: 'ሆፈንሃይም',
  'union berlin': 'ዩንዮን በርሊን',
  heidenheim: 'ሃይደንሃይም',
  'st pauli': 'ሳንክት ፓውሊ',
  bochum: 'ቦኹም',
  kiel: 'ሆልሽታይን ኪል',
  koln: 'ኮሎኝ',
  cologne: 'ኮሎኝ',
  hamburg: 'ሃምቡርግ',
  // Ligue 1 (FL1)
  psg: 'ፓሪስ ሳን ዠርመን',
  'paris saint-germain': 'ፓሪስ ሳን ዠርመን',
  'paris sg': 'ፓሪስ ሳን ዠርመን',
  marseille: 'ማርሰይ',
  monaco: 'ሞናኮ',
  lille: 'ሊል',
  lyon: 'ሊዮን',
  nice: 'ኒስ',
  lens: 'ለንስ',
  rennes: 'ሬን',
  'stade rennais': 'ሬን',
  brest: 'ብሬስት',
  'stade brestois': 'ብሬስት',
  'stade de reims': 'ሬምስ',
  'olympique lyonnais': 'ሊዮን',
  'olympique de marseille': 'ማርሰይ',
  strasbourg: 'ስትራስቡርግ',
  toulouse: 'ቱሉዝ',
  reims: 'ሬምስ',
  nantes: 'ናንት',
  auxerre: 'ኦክሴር',
  angers: 'ኣንዠ',
  'le havre': 'ለ ሃቭር',
  montpellier: 'ሞንፐልየ',
  'saint-etienne': 'ሳን ኤትየን',
  // Other UCL clubs
  benfica: 'ቤንፊካ',
  porto: 'ፖርቶ',
  'sporting cp': 'ስፖርቲንግ',
  ajax: 'ኣያክስ',
  psv: 'ፒኤስቪ',
  feyenoord: 'ፌየኖርድ',
  'club brugge': 'ክለብ ብሩዥ',
  celtic: 'ሴልቲክ',
  galatasaray: 'ጋላታሳራይ',
  copenhagen: 'ኮፐንሃገን',
  olympiacos: 'ኦሊምፕያኮስ',
  'bodo glimt': 'ቦዶ ግሊምት',
  'bodo/glimt': 'ቦዶ ግሊምት',
  salzburg: 'ሳልዝቡርግ',
  shakhtar: 'ሻኽታር',
  'dinamo zagreb': 'ዲናሞ ዛግሬብ',
  'slavia prague': 'ስላቭያ ፕራግ',
  'sparta prague': 'ስፓርታ ፕራግ',
  'sturm graz': 'ሽቱርም ግራዝ',
  'red star belgrade': 'ሬድ ስታር ቤልግሬድ',
  'union sg': 'ዩንዮን ሴንት ጂሉዋዝ',
});

// Curated canonical Eritrean Tigrigna spellings for top Big-5 & UCL players
const PLAYERS_TI = Object.freeze({
  'erling haaland': 'ኤርሊንግ ሃላንድ',
  'mohamed salah': 'መሓመድ ሳላሕ',
  'bukayo saka': 'ቡካዮ ሳካ',
  'cole palmer': 'ኮል ፓልመር',
  'nicolas jackson': 'ኒኮላስ ጃክሰን',
  'florian wirtz': 'ፍሎሪያን ዊርትዝ',
  'alexander isak': 'ኣለክሳንደር ኢሳክ',
  'declan rice': 'ደክላን ራይስ',
  'martin odegaard': 'ማርቲን ኦደጋርድ',
  'bruno fernandes': 'ብሩኖ ፈርናንደዝ',
  'joao pedro': 'ዦኣኦ ፐድሮ',
  'phil foden': 'ፊል ፎደን',
  'ollie watkins': 'ኦሊ ዋትኪንስ',
  'son heung-min': 'ሶን ህዩንግ ሚን',
  'heung-min son': 'ሶን ህዩንግ ሚን',
  'jarrod bowen': 'ጃሮድ ቦወን',
  'matheus cunha': 'ማተውስ ኩንያ',
  'bryan mbeumo': 'ብራያን ምበውሞ',
  'yoane wissa': 'ዮኣን ዊሳ',
  'dominic solanke': 'ዶሚኒክ ሶላንኪ',
  'kai havertz': 'ካይ ሃቨርትዝ',
  'gabriel martinelli': 'ጋብሪኤል ማርቲነሊ',
  'leandro trossard': 'ሊኣንድሮ ትሮሳርድ',
  'david raya': 'ዳቪድ ራያ',
  'gabriel dos santos magalhaes': 'ጋብሪኤል ማጋልያስ',
  'mohammed kudus': 'መሓመድ ኩዱስ',
  'alisson becker': 'ኣሊሶን በከር',
  'virgil van dijk': 'ቨርጂል ቫን ዳይክ',
  'jan paul van hecke': 'ያን ፓውል ቫን ሄከ',
  'william saliba': 'ዊልያም ሳሊባ',
  'jordan pickford': 'ጆርዳን ፒክፎርድ',
  'emiliano martinez': 'ኤሚልያኖ ማርቲነዝ',
  'bart verbruggen': 'ባርት ቨርብሩገን',
  'dominic calvert-lewin': 'ዶሚኒክ ካልቨርት ሉዊን',
  'kylian mbappe': 'ኪልያን ምባፐ',
  'harry kane': 'ሃሪ ኬን',
  'vinicius junior': 'ቪኒስዩስ ጁንዮር',
  'jude bellingham': 'ጁድ ቤሊንግሃም',
  'lamine yamal': 'ላሚን ያማል',
  'robert lewandowski': 'ሮበርት ሌዋንዶውስኪ',
  'raphinha': 'ራፊንያ',
  'lautaro martinez': 'ላውታሮ ማርቲነዝ',
  'marcus thuram': 'ማርኩስ ቱራም',
  'mateo retegui': 'ማቴዎ ረተጊ',
  'viktor gyokeres': 'ቪክቶር ዮከረስ',
  'jamal musiala': 'ጃማል ሙስያላ',
  'michael olise': 'ማይክል ኦሊሰ',
  'omar marmoush': 'ዑመር ማርሙሽ',
  'serhou guirassy': 'ሰርሁ ጊራሲ',
  'ousmane dembele': 'ኡስማን ዴምበለ',
  'bradley barcola': 'ብራድሊ ባርኮላ',
  'mason greenwood': 'መይሰን ግሪንዉድ',
  'antoine griezmann': 'ኣንትዋን ግሪዝማን',
  'julian alvarez': 'ጁልያን ኣልቫረዝ',
  'anastasios douvikas': 'ኣናስታስዮስ ዱቪካስ',
  'nico paz': 'ኒኮ ፓዝ',
});

// Phonetic Latin -> Ethiopic syllable table for unlisted international names (zero Latin leak fallback)
const CONSONANT_BASE = Object.freeze({
  b: 0x1260,
  c: 0x12ad,
  d: 0x12f0,
  f: 0x1348,
  g: 0x1308,
  h: 0x1200,
  j: 0x1300,
  k: 0x12a8,
  l: 0x1208,
  m: 0x1218,
  n: 0x1290,
  p: 0x1350,
  q: 0x1240,
  r: 0x1228,
  s: 0x1230,
  t: 0x1270,
  v: 0x1268,
  w: 0x12c8,
  y: 0x12e8,
  z: 0x12d8,
  sh: 0x1238,
  ch: 0x1278,
  ny: 0x1298,
  zh: 0x12e0,
  kh: 0x12b8,
});

const VOWEL_ORDER = Object.freeze({ e: 0, u: 1, i: 2, a: 3, o: 6 });
const STANDALONE_VOWEL = Object.freeze({ a: 'ኣ', e: 'ኤ', i: 'ኢ', o: 'ኦ', u: 'ኡ' });

function stripDiacritics(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[øØ]/g, 'o')
    .replace(/[łŁ]/g, 'l')
    .replace(/[đĐ]/g, 'd')
    .replace(/[ß]/g, 'ss');
}

function transliterateWordToGeez(rawWord) {
  const w = stripDiacritics(rawWord)
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
  if (!w) return '';
  if (/^\d+$/.test(w)) return w;

  let out = '';
  let i = 0;
  while (i < w.length) {
    const ch = w[i];
    if (/\d/.test(ch)) {
      out += ch;
      i++;
      continue;
    }

    if (STANDALONE_VOWEL[ch]) {
      const pair = w.slice(i, i + 2);
      if (pair === 'ou' || pair === 'oo') {
        out += 'ኡ';
        i += 2;
      } else if (pair === 'ee' || pair === 'ea') {
        out += 'ኢ';
        i += 2;
      } else {
        out += STANDALONE_VOWEL[ch];
        i++;
      }
      continue;
    }

    const two = w.slice(i, i + 2);
    let base = null;
    if (two === 'sh' || two === 'ch' || two === 'zh' || two === 'kh' || two === 'ny') {
      base = CONSONANT_BASE[two];
      i += 2;
    } else if (two === 'ph') {
      base = CONSONANT_BASE.f;
      i += 2;
    } else if (two === 'th') {
      base = CONSONANT_BASE.t;
      i += 2;
    } else if (two === 'ck') {
      base = CONSONANT_BASE.k;
      i += 2;
    } else if (ch === 'x') {
      out += 'ክስ';
      i++;
      continue;
    } else {
      const cKey = ch === 'c' ? (/[ei]/.test(w[i + 1] || '') ? 's' : 'k') : ch;
      base = CONSONANT_BASE[cKey] || CONSONANT_BASE.k;
      i++;
      if (w[i] === ch) i++;
    }

    const next = w[i] || '';
    const next2 = w.slice(i, i + 2);
    if (next2 === 'ou' || next2 === 'oo') {
      out += String.fromCharCode(base + 1);
      i += 2;
    } else if (next2 === 'ee' || next2 === 'ea' || next2 === 'ie') {
      out += String.fromCharCode(base + 2);
      i += 2;
    } else if (next === 'y' && (i === w.length - 1 || !Object.prototype.hasOwnProperty.call(VOWEL_ORDER, w[i + 1] || ''))) {
      out += String.fromCharCode(base + 2);
      i++;
    } else if (next && Object.prototype.hasOwnProperty.call(VOWEL_ORDER, next)) {
      const order = next === 'e' && i === w.length - 1 ? 4 : VOWEL_ORDER[next];
      out += String.fromCharCode(base + order);
      i++;
    } else {
      out += String.fromCharCode(base + 5);
    }
  }
  return out;
}

function transliterateNameToTi(rawName) {
  const cleaned = String(rawName || '').trim();
  if (!cleaned) return '';
  if (/[\u1200-\u135A]/.test(cleaned) && !/[A-Za-z]/.test(cleaned)) return cleaned;

  const key = stripDiacritics(cleaned).toLowerCase().replace(/[^a-z0-9\s-]/g, ' ').replace(/\s+/g, ' ').trim();
  if (PLAYERS_TI[key]) return PLAYERS_TI[key];
  if (CLUBS_TI[key]) return CLUBS_TI[key];

  return cleaned
    .split(/[\s/-]+/)
    .map((part) => {
      const pk = stripDiacritics(part).toLowerCase().trim();
      if (!pk) return '';
      if (CLUBS_TI[pk]) return CLUBS_TI[pk];
      if (PLAYERS_TI[pk]) return PLAYERS_TI[pk];
      return transliterateWordToGeez(part);
    })
    .filter(Boolean)
    .join(' ');
}

function trClubTi(rawName) {
  const cleaned = String(rawName || '').trim();
  if (!cleaned) return '';
  const key = stripDiacritics(cleaned)
    .toLowerCase()
    .replace(/\b(?:fc|cf|sc|ac|afc|as|ss|sv|vfb|vfl|rcd|ud|cd|ogc|osc|rc|sd|1\.)\b/g, ' ')
    .replace(/[^a-z0-9/\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (CLUBS_TI[key]) return CLUBS_TI[key];
  const noSlash = key.replace(/\//g, ' ').replace(/\s+/g, ' ').trim();
  if (CLUBS_TI[noSlash]) return CLUBS_TI[noSlash];
  return transliterateNameToTi(cleaned);
}

function trCompTi(compOrName) {
  return COMPETITIONS_TI[String(compOrName || '').trim()] || 'ኩዕሶ እግሪ';
}

function trDateTi(humanDateEn) {
  const s = String(humanDateEn || '').trim();
  const m = s.match(/^(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})$/);
  if (!m) return s;
  const monTi = MONTHS_TI[m[2]] || m[2];
  return `${m[1]} ${monTi} ${m[3]}`;
}

function trOrdinalTi(n, feminine = false) {
  const v = Number(n);
  if (!Number.isFinite(v) || v <= 0) return String(n);
  return feminine ? `${v}ይቲ` : `${v}ይ`;
}

function pickVariant(seedStr, variants) {
  const hash = crypto.createHash('sha256').update(String(seedStr || '')).digest();
  return variants[hash[0] % variants.length];
}

function formatScorersListTi(scorersArr) {
  const names = (Array.isArray(scorersArr) ? scorersArr : []).slice(0, 2).map((s) => ({
    name: transliterateNameToTi(s.name),
    count: Number(s.count) || 1,
  }));
  if (names.length === 0) return '';
  if (names.length === 1) {
    return names[0].count > 1 ? `${names[0].name} ${names[0].count} ሸቶታት` : `${names[0].name}`;
  }
  return `${names[0].name}ን ${names[1].name}ን`;
}

/**
 * Renders verified, broadcast-grade Eritrean Tigrigna using 2-3 varied skeletons per archetype
 * and our Golden Tigrigna House Style (`።` after finite-verb leads, `ላዝዮ`, `ሪያል በቲስ`,
 * `ዝተገመተ ሸቶ/ነጥቢ`, `ተጻዋታይ <Club> <Player>`).
 */
function renderDeterministicTigrigna(nlg, seedKey = '') {
  if (!nlg || !nlg.template || !nlg.vars) return null;
  const v = nlg.vars;
  const seed = `${nlg.template}:${seedKey}`;

  switch (nlg.template) {
    case 'ESPN_BOX_SCORE': {
      const h = trClubTi(v.home);
      const a = trClubTi(v.away);
      const comp = trCompTi(v.comp);
      const dtLead = v.dateStr ? `ብ${trDateTi(v.dateStr)} ኣብ ዝተኻየደ ጸወታ ${comp}፡ ` : `ኣብ ዝተኻየደ ጸወታ ${comp}፡ `;
      let lead;
      let s1;
      if (v.homeScore > v.awayScore) {
        lead = pickVariant(seed, [
          `${h} ኣብ ${comp} ን${a} ${v.homeScore}-${v.awayScore} ስዒራ።`,
          `${h} ኣብ ጸወታ ${comp} ኣብ ልዕሊ ${a} ${v.homeScore}-${v.awayScore} ተዓዊታ።`,
          `ኣብ ውድድር ${comp} ${h} ብ${v.homeScore}-${v.awayScore} ን${a} ረቲዓ።`,
        ]);
        s1 = `${dtLead}${h} ን${a} ${v.homeScore}-${v.awayScore} ስዒራታ።`;
      } else if (v.awayScore > v.homeScore) {
        lead = pickVariant(seed, [
          `${a} ኣብ ${comp} ን${h} ${v.awayScore}-${v.homeScore} ስዒራ።`,
          `${a} ኣብ ጸወታ ${comp} ኣብ ልዕሊ ${h} ${v.awayScore}-${v.homeScore} ተዓዊታ።`,
          `${a} ኣብ ሜዳ ${h} ኣብ ${comp} ${v.awayScore}-${v.homeScore} ዓወት ኣመዝጊባ።`,
        ]);
        s1 = `${dtLead}${a} ን${h} ${v.awayScore}-${v.homeScore} ስዒራታ።`;
      } else {
        lead = pickVariant(seed, [
          `${h}ን ${a}ን ኣብ ${comp} ${v.homeScore}-${v.awayScore} ማዕረ ወጺአን።`,
          `ጸወታ ${comp} ኣብ መንጎ ${h}ን ${a}ን ብ${v.homeScore}-${v.awayScore} ማዕረ ተዛዚሙ።`,
        ]);
        s1 = `${dtLead}${h}ን ${a}ን ${v.homeScore}-${v.awayScore} ማዕረ ተፈላልየን።`;
      }
      const statLines = pickVariant(`${seed}:stats`, [
        [
          `${h} ${v.hPoss}% ኩዕሶ ክትሕዝ ከላ፡ ${v.hShots} ፍተነታት ገይራ ካብኦም ${v.hOn} ናብ ሸቶ ቀኒዖም።`,
          `${a} ${v.aPoss}% ኩዕሶ ክትሕዝ ከላ፡ ${v.aShots} ፍተነታት ገይራ ካብኦም ${v.aOn} ናብ ሸቶ ቀኒዖም።`,
        ],
        [
          `ኣብቲ ጸወታ ${h} ${v.hPoss}% ኩዕሶ ሒዛ ${v.hShots} ፍተነታት ኣካይዳ፣ ${v.hOn} ድማ ናብ ሸቶ ቀኒዖም።`,
          `${a} ብወገና ${v.aPoss}% ኩዕሶ ሒዛ ካብ ${v.aShots} ፍተነታት ${v.aOn} ናብ ሸቶ ኣቕኒዓ።`,
        ],
      ]);
      return `${lead} ${s1} ${statLines[0]} ${statLines[1]}`;
    }

    case 'FPL_MATCH_SCORERS': {
      const h = trClubTi(v.home);
      const a = trClubTi(v.away);
      const dt = v.dateStr ? `ብ${trDateTi(v.dateStr)} ` : '';
      let lead;
      let s1;
      if (v.homeScore > v.awayScore) {
        lead = pickVariant(seed, [
          `${h} ኣብ ፕሪምየር ሊግ ን${a} ${v.homeScore}-${v.awayScore} ስዒራ።`,
          `${h} ኣብ ልዕሊ ${a} ${v.homeScore}-${v.awayScore} ዓወት ፕሪምየር ሊግ ኣመዝጊባ።`,
          `ኣብ ፕሪምየር ሊግ ${h} ን${a} ብ${v.homeScore}-${v.awayScore} ረቲዓ።`,
        ]);
        s1 = `${dt}${h} ን${a} ${v.homeScore}-${v.awayScore} ስዒራታ።`;
      } else if (v.awayScore > v.homeScore) {
        lead = pickVariant(seed, [
          `${a} ኣብ ፕሪምየር ሊግ ን${h} ${v.awayScore}-${v.homeScore} ስዒራ።`,
          `${a} ኣብ ልዕሊ ${h} ${v.awayScore}-${v.homeScore} ዓወት ፕሪምየር ሊግ ኣመዝጊባ።`,
          `${a} ኣብ ሜዳ ${h} ብ${v.awayScore}-${v.homeScore} ዓወት ፕሪምየር ሊግ ረኺባ።`,
        ]);
        s1 = `${dt}${a} ን${h} ${v.awayScore}-${v.homeScore} ስዒራታ።`;
      } else {
        lead = pickVariant(seed, [
          `${h}ን ${a}ን ኣብ ፕሪምየር ሊግ ${v.homeScore}-${v.awayScore} ማዕረ ወጺአን።`,
          `ጸወታ ፕሪምየር ሊግ ${h}ን ${a}ን ብ${v.homeScore}-${v.awayScore} ማዕረ ተዛዚሙ።`,
        ]);
        s1 = `${dt}${h}ን ${a}ን ${v.homeScore}-${v.awayScore} ማዕረ ተፈላልየን።`;
      }

      let s2 = 'ኣብቲ ጸወታ ክልቲአን ጋንታታት ሸቶ ኣየመዝገባን።';
      if (v.primaryScorers?.length > 0) {
        const scTeam = trClubTi(v.primaryScorerTeam);
        const scStr = formatScorersListTi(v.primaryScorers);
        s2 =
          v.primaryScorers.length === 1 && v.primaryScorers[0].count > 1
            ? `${scStr} ን${scTeam} ኣመዝጊቡ።`
            : v.primaryScorers.length > 1
              ? `${scStr} ን${scTeam} ሸቶታት ኣመዝጊቦም።`
              : `${scStr} ን${scTeam} ሸቶ ኣመዝጊቡ።`;
      }

      let s3 = '';
      if (v.extraKind === 'red' && v.extraPlayer) {
        s3 = `ተጻዋታይ ${trClubTi(v.extraTeam)} ${transliterateNameToTi(v.extraPlayer)} ቀይሕ ካርድ ተዋሂቡዎ።`;
      } else if (v.extraKind === 'other_scorers' && v.extraScorers?.length > 0) {
        const oTeam = trClubTi(v.extraTeam);
        const oStr = formatScorersListTi(v.extraScorers);
        s3 =
          v.extraScorers.length === 1 && v.extraScorers[0].count > 1
            ? `${oStr} ን${oTeam} ኣመዝጊቡ።`
            : v.extraScorers.length > 1
              ? `${oStr} ን${oTeam} ሸቶታት ኣመዝጊቦም።`
              : `${oStr} ን${oTeam} ሸቶ ኣመዝጊቡ።`;
      } else if (v.extraKind === 'saves' && v.extraPlayer) {
        s3 = `${transliterateNameToTi(v.extraPlayer)} ን${trClubTi(v.extraTeam)} ${v.extraCount} ምድሓን ኩዕሶ ፈጺሙ።`;
      } else if (v.extraKind === 'yellows' && v.extraCount > 0) {
        s3 = `ኣብቲ ጸወታ ብጠቕላላ ${v.extraCount} ብጫ ካርድታት ተዋሂበን።`;
      } else if (v.extraKind === 'bonus' && v.extraPlayer) {
        s3 = `ተጻዋታይ ${trClubTi(v.extraTeam)} ${transliterateNameToTi(v.extraPlayer)} ${v.extraCount} ተወሳኺ ነጥቢ ረኺቡ።`;
      }
      return `${lead} ${[s1, s2, s3].filter(Boolean).join(' ')}`;
    }

    case 'CLUBELO_UPSET': {
      const w = trClubTi(v.winner);
      const l = trClubTi(v.loser);
      const comp = trCompTi(v.comp);
      const dt = v.dateStr ? `ብ${trDateTi(v.dateStr)} ` : '';
      const lead = pickVariant(seed, [
        `${w} ኣብ ${comp} ን${l} ${v.wScore}-${v.lScore} ብምስዓር ዓቢ ሃንደበታዊ ዓወት ኣመዝጊባ።`,
        `${w} ኣብ ${comp} ኣብ ልዕሊ ${l} ${v.wScore}-${v.lScore} ዘይተገመተ ዓወት ረኺባ።`,
      ]);
      const s1 = `${dt}${w} ን${l} ${v.wScore}-${v.lScore} ስዒራታ።`;
      const s2 = `${l} ቅድሚ እቲ ጸወታ ${v.lElo} ደረጃ ሓይሊ ኢሎ ነይሩዋ።`;
      const s3 = `${w} ብ${v.gap} ነጥቢ ዝተሓተ ${v.wElo} ደረጃ ሓይሊ ኢሎ ሒዛ እያ ኣትያ።`;
      return `${lead} ${s1} ${s2} ${s3}`;
    }

    case 'FPL_SCORERS_RACE':
    case 'UCL_SCORERS_RACE':
    case 'LEAGUE_SCORERS_RACE': {
      const comp = trCompTi(v.comp || (nlg.template === 'UCL_SCORERS_RACE' ? 'CL' : 'PL'));
      const n1 = transliterateNameToTi(v.name1);
      const t1 = trClubTi(v.team1);
      const n2 = transliterateNameToTi(v.name2);
      const t2 = trClubTi(v.team2);
      const lead = pickVariant(seed, [
        `${n1} ንሰሌዳ ሸቶታት ${comp} ይመርሕ ኣሎ።`,
        `ኣብ ውድድር ሸቶታት ${comp} ${n1} ቀዳማይ ደረጃ ሒዙ ኣሎ።`,
        `ተጻዋታይ ${t1} ${n1} ኣብ ${comp} ቀዳማይ መመዝገቢ ሸቶ ኮይኑ ኣሎ።`,
      ]);
      const s1 = pickVariant(`${seed}:s1`, [
        `ተጻዋታይ ${t1} ${n1} ብ${v.goals1} ሸቶታት ኣብ ${comp} ይመርሕ ኣሎ።`,
        `ኣብዚ ዓመተ-ውድድር ${comp} ተጻዋታይ ${t1} ${n1} ብ${v.goals1} ሸቶታት ቀዳማይ ኮይኑ ኣሎ።`,
      ]);
      const s2 =
        v.gap === 0
          ? `ተጻዋታይ ${t2} ${n2} ብ${v.goals2} ሸቶታት ማዕረ ቀዳማይ ደረጃ ሒዙ ኣሎ።`
          : `ተጻዋታይ ${t2} ${n2} ብ${v.gap} ሸቶ ድሒሩ ብ${v.goals2} ሸቶታት ካልኣይ ኮይኑ ኣሎ።`;
      let s3 = '';
      if (v.assistName) {
        s3 = `ተጻዋታይ ${trClubTi(v.assistTeam)} ${transliterateNameToTi(v.assistName)} ብ${v.assists1} ሓገዝ ሸቶ ቀዳማይ ኮይኑ ኣሎ።`;
      } else if (v.playedMatches > 0) {
        s3 = `${n1} ኣብ ${v.playedMatches} ጸወታታት ${v.goals1} ሸቶታትን ${v.assists1} ሓገዝ ሸቶን ኣመዝጊቡ።`;
      } else if (v.name3) {
        s3 = `ተጻዋታይ ${trClubTi(v.team3)} ${transliterateNameToTi(v.name3)} ብ${v.goals3} ሸቶታት ሳልሳይ ኮይኑ ኣሎ።`;
      }
      return `${lead} ${[s1, s2, s3].filter(Boolean).join(' ')}`;
    }

    case 'UNDERSTAT_XG_GAP': {
      const t = trClubTi(v.team);
      const lead = v.isOver
        ? pickVariant(seed, [
            `${t} ካብ ዝተገመተ ነጥቢ ፕሪምየር ሊግ ብ${v.absGap} ነጥቢ ጸብለል ኢላ።`,
            `ኣብ ፕሪምየር ሊግ ${t} ካብ ዝተገመተ ነጥባ ብ${v.absGap} ነጥቢ ንላዕሊ ኣመዝጊባ።`,
          ])
        : pickVariant(seed, [
            `${t} ካብ ዝተገመተ ነጥቢ ፕሪምየር ሊግ ብ${v.absGap} ነጥቢ ድሒራ።`,
            `ኣብ ፕሪምየር ሊግ ${t} ካብ ዝተገመተ ነጥባ ብ${v.absGap} ነጥቢ ንታሕቲ ትርከብ።`,
          ]);
      const s1 = `${t} ብ${v.points} ነጥቢ ኣብ ፕሪምየር ሊግ ${trOrdinalTi(v.rank)} ደረጃ ሒዛ ኣላ።`;
      const s2 = `${t} ካብ ${v.xG} ዝተገመተ ሸቶ ${v.goals} ሸቶታት ኣመዝጊባ።`;
      const s3 = `ብ${v.xPTS} ዝተገመተ ነጥቢ ኣብ ${trOrdinalTi(v.xRank)} ደረጃ ትርከብ፣ ፍልልዩ ድማ ${v.absGap} ነጥቢ እዩ።`;
      return `${lead} ${s1} ${s2} ${s3}`;
    }

    case 'TABLE_RACE': {
      const t1 = trClubTi(v.team1);
      const t2 = trClubTi(v.team2);
      const comp = trCompTi(v.comp);
      const lead = pickVariant(seed, [
        `${t1} ቅድሚ ${t2} ንሰሌዳ ${comp} ትመርሕ ኣላ።`,
        `ኣብ ውድድር ${comp} ${t1} ኣብ ቅድሚ ${t2} መሪሕነት ሒዛ ኣላ።`,
        `ኣብ ቅድድም ዋንጫ ${comp} ${t1} ን${t2} ቀዲማ ትመርሕ ኣላ።`,
      ]);
      const s1 = pickVariant(`${seed}:s1`, [
        `${t1} ካብ ${v.played1} ጸወታታት ብ${v.points1} ነጥቢ ን${comp} ትመርሕ ኣላ።`,
        `ድሕሪ ${v.played1} ጸወታታት ${t1} ብ${v.points1} ነጥቢ ቀዳመይቲ ደረጃ ${comp} ሒዛ ኣላ።`,
      ]);
      const s2 =
        v.gap === 0
          ? `${t2} ብ${v.points2} ነጥቢን ${v.gd2} ፍልልይ ሸቶን ካልኣይቲ ኮይና ኣላ።`
          : `${t2} ብ${v.gap} ነጥቢ ድሒራ ብ${v.points2} ነጥቢ ካልኣይቲ ኮይና ኣላ።`;
      const s3 = v.hasHome
        ? v.homeL === 0 && v.homeW >= 3
          ? `ኣብ ሜዳኣ ${t1} ናይ ዘይተሳዓርነት ታሪኽ ብምዕቃብ ${v.homeW} ዓወት፣ ${v.homeD} ማዕረን ${v.homeL} ስዕረትን ኣለዋ።`
          : `ኣብ ሜዳኣ ${t1} ${v.homeW} ዓወት፣ ${v.homeD} ማዕረን ${v.homeL} ስዕረትን ኣለዋ።`
        : `${t1} ${v.gd1} ፍልልይ ሸቶ ሒዛ ኣላ።`;
      return `${lead} ${s1} ${s2} ${s3}`;
    }

    case 'TITLE_PROJECTION': {
      if (v.subKind === 'goal_timing') {
        const lt = trClubTi(v.lateTeam);
        const lead = pickVariant(seed, [
          `ኣብ ፕሪምየር ሊግ ድሕሪ 75 ደቒቕ ${v.lateGoals} ሸቶታት ተመዝጊበን።`,
          `ኣብ መወዳእታ ደቓይቕ ፕሪምየር ሊግ ድሕሪ 75 ደቒቕ ${v.lateGoals} ሸቶታት ኣትየን።`,
        ]);
        const s1 = `ጋንታታት ፕሪምየር ሊግ ኣብ ${v.matches} ጸወታታት ${v.totalGoals} ሸቶታት ኣመዝጊበን።`;
        const s2 = `ዝበዝሓ ሸቶታት ኣብ ደቓይቕ ${v.mostActivePeriod} ብ${v.peakCount} ሸቶታት ተመዝጊበን።`;
        const s3 = `${lt} ${v.latePct}% ካብ ሸቶታታ ድሕሪ ደቒቕ 75 ኣመዝጊባ።`;
        return `${lead} ${s1} ${s2} ${s3}`;
      }
      const t1 = trClubTi(v.team1);
      const t2 = trClubTi(v.team2);
      const rt = trClubTi(v.relTeam);
      const lead = pickVariant(seed, [
        `${t1} ብ${v.titlePct1}% ዕድል ሻምፕዮንነት ፕሪምየር ሊግ ትመርሕ ኣላ።`,
        `ኣብ ግምት ሻምፕዮንነት ፕሪምየር ሊግ ${t1} ${v.titlePct1}% ዕድል ሒዛ ኣላ።`,
      ]);
      const s1 = `${t1} ${v.titlePct1}% ዕድል ሻምፕዮንነት ክህልዋ ከሎ፡ ኣብ ላዕለዎት 4 ናይ ምውዳእ ${v.top4Pct1}% ዕድል ኣለዋ።`;
      const s2 = `${t2} ብ${v.titlePct2}% ዕድል ሻምፕዮንነትን ${v.meanPts2} ዝተገመተ ነጥብን ካልኣይቲ ኮይና ኣላ።`;
      const s3 = `${rt} ብ${v.relPct}% ኣብ ዝለዓለ ሓደጋ ምውራድ ትርከብ።`;
      return `${lead} ${s1} ${s2} ${s3}`;
    }

    case 'PL_BIG_PREVIEW':
    case 'UCL_BIG_PREVIEW':
    case 'LEAGUE_BIG_PREVIEW': {
      const h = trClubTi(v.home);
      const a = trClubTi(v.away);
      const comp = trCompTi(v.comp);
      const dt = v.dateStr ? `ብ${trDateTi(v.dateStr)} ` : '';
      const lead = pickVariant(seed, [
        `${h} ኣብ ${comp} ምስ ${a} ክትጋጠም እያ።`,
        `ኣብ ዓቢ ጸወታ ${comp} ${h} ን${a} ክትቅበል እያ።`,
        `${h}ን ${a}ን ኣብ መሳጢ ጸወታ ${comp} ክራኸባ እየን።`,
      ]);
      const s1 = `${dt}${h} ኣብ ${comp} ኣብ ሜዳኣ ምስ ${a} ክትጻወት እያ።`;
      const s2 = `${h} ብ${v.homePts} ነጥቢ ${trOrdinalTi(v.homePos, true)} ክትከውን ከላ ${a} ብ${v.awayPts} ነጥቢ ${trOrdinalTi(v.awayPos, true)} ኮይና ኣላ።`;
      let s3 = '';
      if (v.formWins !== null && v.formPlayed >= 2) {
        s3 = `${h} ካብ ዝሓለፉ ${v.formPlayed} ጸወታታት ${comp} ${v.formWins} ዓወት ኣመዝጊባ።`;
      } else if (v.homeScorer && v.awayScorer) {
        s3 = `${transliterateNameToTi(v.homeScorer)} ${v.homeScorerGoals} ሸቶታት ከለዎ ${transliterateNameToTi(v.awayScorer)} ${v.awayScorerGoals} ሸቶታት ኣመዝጊቡ።`;
      } else {
        s3 = `${h} ካብ ${v.homePlayed} ጸወታታት ${v.homeGd} ፍልልይ ሸቶ ሒዛ ኣላ።`;
      }
      return `${lead} ${s1} ${s2} ${s3}`;
    }

    case 'FPL_INJURY_ALERT': {
      const club = trClubTi(v.team);
      const player = transliterateNameToTi(v.player);
      const opp = v.opp ? trClubTi(v.opp) : '';
      const dt = v.dateStr ? `ብ${trDateTi(v.dateStr)} ` : '';
      const lead = pickVariant(seed, [
        `ሓበሬታ ድሉውነት ${club} ብዛዕባ ${player}።`,
        `ኩነታት ድሉውነት ተጻዋታይ ${club} ${player}።`,
      ]);
      let s1;
      if (v.status === 's') {
        s1 = `ተጻዋታይ ${club} ${player} ብሰንኪ ቅጽዓት ኣብ ዝመጽእ ጸወታ ኣይክሳተፍን እዩ።`;
      } else if (v.chance !== null && v.chance > 0) {
        s1 = pickVariant(`${seed}:ch`, [
          `ተጻዋታይ ${club} ${player} ኣብ ዝመጽእ ጸወታ ናይ ምጽዋት ${v.chance}% ዕድል ኣለዎ።`,
          `${player} ን${club} ኣብ ዝቕጽል ጸወታ ንምስላፍ ${v.chance}% ዕድል ተዋሂቡዎ ኣሎ።`,
        ]);
      } else {
        s1 = `ተጻዋታይ ${club} ${player} ብሰንኪ መጉዳእቲ ካብ ጸወታ ወጻኢ ኮይኑ ኣሎ።`;
      }
      const s2 = opp
        ? `${club} ${dt}ኣብ ፕሪምየር ሊግ ምስ ${opp} ክትጋጠም እያ።`
        : `${club} ቅድሚ ዝመጽእ ሰሙን ፕሪምየር ሊግ ኩነታት ${player} ትከታተል ኣላ።`;
      const s3 = `${player} ብ${v.ownership}% ተጻወትቲ ፋንታሲ ፕሪምየር ሊግ ተመሪጹ ኣሎ።`;
      return `${lead} ${s1} ${s2} ${s3}`;
    }

    default:
      return null;
  }
}

module.exports = {
  MONTHS_TI,
  COMPETITIONS_TI,
  HOUSE_STYLE_TERMS_TI,
  CLUBS_TI,
  PLAYERS_TI,
  trClubTi,
  trCompTi,
  trDateTi,
  trOrdinalTi,
  transliterateNameToTi,
  renderDeterministicTigrigna,
};
