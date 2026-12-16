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
const {
  CLUBS_TI,
  COMPETITIONS_TI,
  PLAYERS_TI,
  TERMS_TI,
  isMesatiEligibleMatch,
  normalizeTigrignaCanonical,
} = require('./entities-normalizer');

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

const HOUSE_STYLE_TERMS_TI = Object.freeze({
  penalty: TERMS_TI.penalty || 'ፍጹም ቅላዕ',
  free_kick: TERMS_TI.free_kick || 'ናጻ ቅላዕ',
  unbeaten: TERMS_TI.unbeaten || 'ናይ ዘይተሳዓርነት',
  appeal: TERMS_TI.appeal || 'ይግባይ',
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
  if (v > 10) return `መበል ${v} ደረጃ`;
  return feminine ? `${v}ይቲ` : `${v}ይ`;
}

function trRankPhraseTi(n, { withAb = false } = {}) {
  const v = Number(n);
  if (!Number.isFinite(v) || v <= 0) return String(n);
  const core = v > 10 ? `መበል ${v} ደረጃ` : `${v}ይ ደረጃ`;
  return withAb ? `ኣብ ${core}` : core;
}

function trPreviewPosTi(n) {
  const v = Number(n);
  if (!Number.isFinite(v) || v <= 0) return String(n);
  if (v > 10) return `ኣብ መበል ${v} ደረጃ`;
  return `${v}ይቲ`;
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

function formatBraceWinPhraseTi({ player, club, opponent, isHome = true } = {}) {
  const p = transliterateNameToTi(player);
  const c = trClubTi(club);
  const opp = trClubTi(opponent);
  return `${p} ብዘመዝገበን ክልተ ሽቶታት ተሓጊዛ ${c} ${isHome ? 'ኣብ ሜዳኣ ' : ''}ን${opp}`;
}

/**
 * Renders verified, broadcast-grade Eritrean Tigrigna using Inverted Pyramid structure
 * (concise headline hook + non-repetitive body sentences) and 2-3 varied skeletons per archetype.
 */
function renderDeterministicTigrigna(nlg, seedKey = '') {
  if (!nlg || !nlg.template || !nlg.vars) return null;
  const v = nlg.vars;
  const seed = `${nlg.template}:${seedKey}`;

  let rendered = null;
  switch (nlg.template) {
    case 'ESPN_BOX_SCORE': {
      const h = trClubTi(v.home);
      const a = trClubTi(v.away);
      const comp = trCompTi(v.comp);
      const dtLead = v.dateStr ? `ብ${trDateTi(v.dateStr)} ኣብ ዝተኻየደ እዚ ጸወታ ${comp}፡ ` : `ኣብ ዝተኻየደ እዚ ጸወታ ${comp}፡ `;
      let lead;
      if (v.homeScore > v.awayScore) {
        const sc = `${v.homeScore}ብ${v.awayScore}`;
        lead = pickVariant(seed, [
          `${h} ኣብ ${comp} ን${a} ${sc} ስዒራ።`,
          `${h} ኣብ ጸወታ ${comp} ኣብ ልዕሊ ${a} ${sc} ተዓዊታ።`,
          `ኣብ ውድድር ${comp} ${h} ${sc} ን${a} ረቲዓ።`,
        ]);
      } else if (v.awayScore > v.homeScore) {
        const sc = `${v.awayScore}ብ${v.homeScore}`;
        lead = pickVariant(seed, [
          `${a} ኣብ ${comp} ን${h} ${sc} ስዒራ።`,
          `${a} ኣብ ጸወታ ${comp} ኣብ ልዕሊ ${h} ${sc} ተዓዊታ።`,
          `${a} ኣብ ሜዳ ${h} ኣብ ${comp} ${sc} ዓወት ኣመዝጊባ።`,
        ]);
      } else {
        const sc = `${v.homeScore}ብ${v.awayScore}`;
        lead = pickVariant(seed, [
          `${h}ን ${a}ን ኣብ ${comp} ${sc} ማዕረ ወጺአን።`,
          `ጸወታ ${comp} ኣብ መንጎ ${h}ን ${a}ን ${sc} ማዕረ ተዛዚሙ።`,
        ]);
      }
      // Inverted Pyramid: jump straight from result hook to match control & shot stats (no headline copy-paste)
      const statLines = pickVariant(`${seed}:stats`, [
        [
          `${dtLead}${h} ${v.hPoss}% ዋንነት ኩዕሶ ክትቆጻጸር እንከላ፡ ${v.hShots} ፈተነታት ገይራ ካብኦም ${v.hOn} ናብ ሸቶ ቀኒዖም።`,
          `${a} ብወገና ${v.aPoss}% ዋንነት ኩዕሶ ክትቆጻጸር እንከላ፡ ${v.aShots} ፈተነታት ገይራ ካብኦም ${v.aOn} ናብ ሸቶ ቀኒዖም።`,
        ],
        [
          `${dtLead}${h} ${v.hPoss}% ዋንነት ኩዕሶ ተቆጻጺራ ${v.hShots} ፈተነታት ኣካይዳ፣ ${v.hOn} ድማ ናብ ሸቶ ቀኒዖም።`,
          `${a} ድማ ${v.aPoss}% ዋንነት ኩዕሶ ተቆጻጺራ ካብ ${v.aShots} ፈተነታት ${v.aOn} ናብ ሸቶ ኣቕኒዓ።`,
        ],
      ]);
      rendered = `${lead} ${statLines[0]} ${statLines[1]}`;
      break;
    }

    case 'FPL_MATCH_SCORERS': {
      const h = trClubTi(v.home);
      const a = trClubTi(v.away);
      const dtLead = v.dateStr ? `ብ${trDateTi(v.dateStr)} ኣብ ዝተኻየደ እዚ ጸወታ፡ ` : 'ኣብዚ ጸወታ፡ ';
      let lead;
      if (v.homeScore > v.awayScore) {
        const sc = `${v.homeScore}ብ${v.awayScore}`;
        lead = pickVariant(seed, [
          `${h} ኣብ ፕሪምየር ሊግ ን${a} ${sc} ስዒራ።`,
          `${h} ኣብ ልዕሊ ${a} ${sc} ዓወት ፕሪምየር ሊግ ኣመዝጊባ።`,
          `ኣብ ፕሪምየር ሊግ ${h} ን${a} ${sc} ረቲዓ።`,
        ]);
      } else if (v.awayScore > v.homeScore) {
        const sc = `${v.awayScore}ብ${v.homeScore}`;
        lead = pickVariant(seed, [
          `${a} ኣብ ፕሪምየር ሊግ ን${h} ${sc} ስዒራ።`,
          `${a} ኣብ ልዕሊ ${h} ${sc} ዓወት ፕሪምየር ሊግ ኣመዝጊባ።`,
          `${a} ኣብ ሜዳ ${h} ${sc} ዓወት ፕሪምየር ሊግ ረኺባ።`,
        ]);
      } else {
        const sc = `${v.homeScore}ብ${v.awayScore}`;
        lead = pickVariant(seed, [
          `${h}ን ${a}ን ኣብ ፕሪምየር ሊግ ${sc} ማዕረ ወጺአን።`,
          `ጸወታ ፕሪምየር ሊግ ${h}ን ${a}ን ${sc} ማዕረ ተዛዚሙ።`,
        ]);
      }

      // Inverted Pyramid: Sentence 1 leads directly with scorers & date (no redundant scoreline repeat)
      let s1 = `${dtLead}ክልቲአን ጋንታታት ሸቶ ኣየመዝገባን።`;
      if (v.primaryScorers?.length > 0) {
        const scTeam = trClubTi(v.primaryScorerTeam);
        const scStr = formatScorersListTi(v.primaryScorers);
        const isBrace = v.primaryScorers.length === 1 && v.primaryScorers[0].count === 2;
        const scoreHas2 = Number(v.homeScore) === 2 || Number(v.awayScore) === 2;
        if (isBrace && scoreHas2 && v.homeScore !== v.awayScore) {
          const homeWon = v.homeScore > v.awayScore;
          const braceLead = formatBraceWinPhraseTi({
            player: v.primaryScorers[0].name,
            club: homeWon ? v.home : v.away,
            opponent: homeWon ? v.away : v.home,
            isHome: homeWon,
          });
          s1 = `${dtLead}${braceLead} ረቲዓታ።`;
        } else {
          s1 =
            v.primaryScorers.length === 1 && v.primaryScorers[0].count > 1
              ? `${dtLead}${scStr} ን${scTeam} ኣመዝጊቡ።`
              : v.primaryScorers.length > 1
                ? `${dtLead}${scStr} ን${scTeam} ሸቶታት ኣመዝጊቦም።`
                : `${dtLead}${scStr} ን${scTeam} ሸቶ ኣመዝጊቡ።`;
        }
      }

      let s2 = '';
      if (v.extraKind === 'red' && v.extraPlayer) {
        s2 = `ተጻዋታይ ${trClubTi(v.extraTeam)} ${transliterateNameToTi(v.extraPlayer)} ቀይሕ ካርድ ተዋሂቡዎ።`;
      } else if (v.extraKind === 'other_scorers' && v.extraScorers?.length > 0) {
        const oTeam = trClubTi(v.extraTeam);
        const oStr = formatScorersListTi(v.extraScorers);
        s2 =
          v.extraScorers.length === 1 && v.extraScorers[0].count > 1
            ? `${oStr} ን${oTeam} ኣመዝጊቡ።`
            : v.extraScorers.length > 1
              ? `${oStr} ን${oTeam} ሸቶታት ኣመዝጊቦም።`
              : `${oStr} ን${oTeam} ሸቶ ኣመዝጊቡ።`;
      } else if (v.extraKind === 'saves' && v.extraPlayer) {
        s2 = `${transliterateNameToTi(v.extraPlayer)} ን${trClubTi(v.extraTeam)} ${v.extraCount} ምድሓን ኩዕሶ ፈጺሙ።`;
      } else if (v.extraKind === 'yellows' && v.extraCount > 0) {
        s2 = `ኣብቲ ጸወታ ብጠቕላላ ${v.extraCount} ብጫ ካርድታት ተዋሂበን።`;
      } else if (v.extraKind === 'bonus' && v.extraPlayer) {
        s2 = `ተጻዋታይ ${trClubTi(v.extraTeam)} ${transliterateNameToTi(v.extraPlayer)} ${v.extraCount} ተወሳኺ ነጥቢ ረኺቡ።`;
      }
      rendered = `${lead} ${[s1, s2].filter(Boolean).join(' ')}`;
      break;
    }

    case 'CLUBELO_UPSET': {
      const w = trClubTi(v.winner);
      const l = trClubTi(v.loser);
      const comp = trCompTi(v.comp);
      const dt = v.dateStr ? `ብ${trDateTi(v.dateStr)} ` : '';
      const sc = `${v.wScore}ብ${v.lScore}`;
      const lead = pickVariant(seed, [
        `${w} ኣብ ${comp} ን${l} ${sc} ብምስዓር ዓቢ ሃንደበታዊ ዓወት ኣመዝጊባ።`,
        `${w} ኣብ ${comp} ኣብ ልዕሊ ${l} ${sc} ዘይተገመተ ዓወት ረኺባ።`,
      ]);
      const s1 = `${dt}ቅድሚ ምጅማር እቲ ጸወታ ${l} ${v.lElo} ደረጃ ሓይሊ ኢሎ ነይሩዋ።`;
      const s2 = `${w} ግን ብ${v.gap} ነጥቢ ዝተሓተ ${v.wElo} ደረጃ ሓይሊ ኢሎ ሒዛ ናብ ሜዳ ኣትያ ዓወት ሓፊሳ።`;
      rendered = `${lead} ${s1} ${s2}`;
      break;
    }

    case 'FPL_SCORERS_RACE':
    case 'UCL_SCORERS_RACE':
    case 'LEAGUE_SCORERS_RACE': {
      const comp = trCompTi(v.comp || (nlg.template === 'UCL_SCORERS_RACE' ? 'CL' : 'PL'));
      const n1 = transliterateNameToTi(v.name1);
      const t1 = trClubTi(v.team1);
      const n2 = transliterateNameToTi(v.name2);
      const t2 = trClubTi(v.team2);
      // Inverted Pyramid: lead names leader + club + goal total; S1 moves directly to runner-up
      const lead = pickVariant(seed, [
        `ተጻዋታይ ${t1} ${n1} ብ${v.goals1} ሸቶታት ሰሌዳ ${comp} ይመርሕ ኣሎ።`,
        `ኣብ ውድድር ሸቶታት ${comp} ተጻዋታይ ${t1} ${n1} ብ${v.goals1} ሸቶታት ቀዳማይ ደረጃ ሒዙ ኣሎ።`,
      ]);
      const s1 =
        v.gap === 0
          ? `ተጻዋታይ ${t2} ${n2} ብ${v.goals2} ሸቶታት ማዕረ ቀዳማይ ደረጃ ሒዙ ኣሎ።`
          : `ተጻዋታይ ${t2} ${n2} ብ${v.gap} ሸቶ ድሒሩ ብ${v.goals2} ሸቶታት ካልኣይ ኮይኑ ይስዕቦ ኣሎ።`;
      let s2 = '';
      if (v.assistName) {
        s2 = `ተጻዋታይ ${trClubTi(v.assistTeam)} ${transliterateNameToTi(v.assistName)} ድማ ብ${v.assists1} ሓገዝ ሸቶ ቀዳማይ ኮይኑ ኣሎ።`;
      } else if (v.playedMatches > 0) {
        s2 = `${n1} ኣብ ${v.playedMatches} ጸወታታት ${v.goals1} ሸቶታትን ${v.assists1} ሓገዝ ሸቶን ኣመዝጊቡ ኣሎ።`;
      } else if (v.name3) {
        s2 = `ተጻዋታይ ${trClubTi(v.team3)} ${transliterateNameToTi(v.name3)} ብ${v.goals3} ሸቶታት ሳልሳይ ኮይኑ ኣሎ።`;
      }
      rendered = `${lead} ${[s1, s2].filter(Boolean).join(' ')}`;
      break;
    }

    case 'UNDERSTAT_XG_GAP': {
      const t = trClubTi(v.team);
      // Natural Eritrean Tigrigna xG/xPTS phrasing (zero Latin xG/xPTS)
      const lead = v.isOver
        ? pickVariant(seed, [
            `${t} ካብቲ ብስታቲስቲክስ ክትረኽቦ ዝግብኣ ነጥቢ ፕሪምየር ሊግ ብ${v.absGap} ነጥቢ በሊጻ ትርከብ።`,
            `ኣብ ፕሪምየር ሊግ ${t} ካብቲ ብስታቲስቲክስ ክትረኽቦ ዝግብኣ ነጥቢ ብ${v.absGap} ነጥቢ በሊጻ ትርከብ።`,
          ])
        : pickVariant(seed, [
            `${t} ካብቲ ብስታቲስቲክስ ክትረኽቦ ዝግብኣ ነጥቢ ፕሪምየር ሊግ ብ${v.absGap} ነጥቢ ትሒታ ትርከብ።`,
            `ኣብ ፕሪምየር ሊግ ${t} ካብቲ ብስታቲስቲክስ ክትረኽቦ ዝግብኣ ነጥቢ ብ${v.absGap} ነጥቢ ትሒታ ትርከብ።`,
          ]);
      const s1 = `እዛ ጋንታ ብ${v.points} ነጥቢ ${trRankPhraseTi(v.rank, { withAb: true })} ክትርከብ ከላ፡ ብመሰረት ዝፈጠረቶ ዕድላት ግን ብ${v.xPTS} ነጥቢ ${trRankPhraseTi(v.xRank)} ክትሕዝ ነይርዋ።`;
      const underGoals = Number(v.goals) < Number(v.xG);
      const s2 = underGoals
        ? `ኣብ መስመር መጥቃዕቲ ድማ ካብቲ ከተመዝግቦ ዝግብኣ ${v.xG} ሸቶታት ${v.goals} ሸቶታት ጥራይ ኣመዝጊባ ኣላ።`
        : `ኣብ መስመር መጥቃዕቲ ድማ ካብቲ ከተመዝግቦ ዝግብኣ ${v.xG} ሸቶታት ${v.goals} ሸቶታት ኣመዝጊባ ኣላ።`;
      rendered = `${lead} ${s1} ${s2}`;
      break;
    }

    case 'TABLE_RACE': {
      const t1 = trClubTi(v.team1);
      const t2 = trClubTi(v.team2);
      const comp = trCompTi(v.comp);
      const lead = pickVariant(seed, [
        `${t1} ን${t2} ቀዲማ ንሰሌዳ ${comp} ትመርሕ ኣላ።`,
        `ኣብ ውድድር ${comp} ${t1} ን${t2} ቀዲማ መሪሕነት ሒዛ ኣላ።`,
        `ኣብ ቅድድም ዋንጫ ${comp} ${t1} ን${t2} ቀዲማ ትመርሕ ኣላ።`,
      ]);
      // Inverted Pyramid: S1 gives exact played/points/gap without repeating the lead verb
      const s1 =
        v.gap === 0
          ? `ድሕሪ ${v.played1} ጸወታታት ${t1} ${v.points1} ነጥቢ ክትእክብ ከላ፡ ${t2} ብ${v.points2} ነጥቢን ${v.gd2} ፍልልይ ሸቶን ካልኣይቲ ኮይና ትስዕባ ኣላ።`
          : `ድሕሪ ${v.played1} ጸወታታት ${t1} ${v.points1} ነጥቢ ክትእክብ ከላ፡ ${t2} ብ${v.gap} ነጥቢ ድሒራ ብ${v.points2} ነጥቢ ካልኣይቲ ኮይና ትስዕባ ኣላ።`;
      const s2 = v.hasHome
        ? v.homeL === 0 && v.homeW >= 3
          ? `${t1} ኣብ ሜዳኣ ናይ ዘይተሳዓርነት ጉዕዞ ብምዕቃብ ${v.homeW} ዓወት፣ ${v.homeD} ማዕረን ${v.homeL} ስዕረትን ኣለዋ።`
          : `${t1} ኣብ ሜዳኣ ${v.homeW} ዓወት፣ ${v.homeD} ማዕረን ${v.homeL} ስዕረትን ኣለዋ።`
        : `${t1} ${v.gd1} ፍልልይ ሸቶ ሒዛ ኣላ።`;
      rendered = `${lead} ${s1} ${s2}`;
      break;
    }

    case 'TITLE_PROJECTION': {
      if (v.subKind === 'goal_timing') {
        const lt = trClubTi(v.lateTeam);
        const lead = pickVariant(seed, [
          `ኣብ ፕሪምየር ሊግ ድሕሪ 75 ደቒቕ ${v.lateGoals} ሸቶታት ተመዝጊበን።`,
          `ኣብ መወዳእታ ደቓይቕ ፕሪምየር ሊግ ድሕሪ 75 ደቒቕ ${v.lateGoals} ሸቶታት ኣትየን።`,
        ]);
        const s1 = `ብጠቕላላ ኣብ ${v.matches} ጸወታታት ${v.totalGoals} ሸቶታት ክምዝገባ ከለዋ፡ ዝበዝሓ ኣብ ደቓይቕ ${v.mostActivePeriod} ብ${v.peakCount} ሸቶታት ተረኺበን።`;
        const s2 = `${lt} ${v.latePct}% ካብ ሸቶታታ ድሕሪ ደቒቕ 75 ኣመዝጊባ።`;
        rendered = `${lead} ${s1} ${s2}`;
        break;
      }
      const t1 = trClubTi(v.team1);
      const t2 = trClubTi(v.team2);
      const rt = trClubTi(v.relTeam);
      const lead = pickVariant(seed, [
        `${t1} ብ${v.titlePct1}% ዕድል ሻምፕዮንነት ፕሪምየር ሊግ ትመርሕ ኣላ።`,
        `ኣብ ግምት ሻምፕዮንነት ፕሪምየር ሊግ ${t1} ${v.titlePct1}% ዕድል ሒዛ ኣላ።`,
      ]);
      // Inverted Pyramid: S1 advances directly to Top-4 % + challenger (no repeating titlePct1)
      const s1 = `ኣብ ላዕለዎት 4 ናይ ምውዳእ ${v.top4Pct1}% ዕድል ክህልዋ ከሎ፡ ${t2} ብ${v.titlePct2}% ዕድል ዋንጫን ${v.meanPts2} ዝተገመተ ነጥብን ካልኣይቲ ኮይና ትስዕባ ኣላ።`;
      const s2 = `${rt} ብ${v.relPct}% ኣብ ዝለዓለ ሓደጋ ምውራድ ትርከብ።`;
      rendered = `${lead} ${s1} ${s2}`;
      break;
    }

    case 'PL_BIG_PREVIEW':
    case 'UCL_BIG_PREVIEW':
    case 'LEAGUE_BIG_PREVIEW': {
      const h = trClubTi(v.home);
      const a = trClubTi(v.away);
      const comp = trCompTi(v.comp);
      const dtLead = v.dateStr ? `እዚ ${trDateTi(v.dateStr)} ዝካየድ ጸወታ፡ ` : 'ኣብዚ መጋጠምያ፡ ';
      const mesatiAllowed = isMesatiEligibleMatch({
        home: v.home,
        away: v.away,
        homePos: v.homePos,
        awayPos: v.awayPos,
      });
      const leadVariants = [
        `${h} ኣብ ${comp} ምስ ${a} ክትጋጠም እያ።`,
        `ኣብ ጸወታ ${comp} ${h} ን${a} ክትቅበል እያ።`,
        mesatiAllowed
          ? `${h}ን ${a}ን ኣብ መሳጢ ጸወታ ${comp} ክራኸባ እየን።`
          : `${h}ን ${a}ን ኣብ ጸወታ ${comp} ክራኸባ እየን።`,
      ];
      const lead = pickVariant(seed, leadVariants);
      // Inverted Pyramid: S1 advances immediately to kickoff date + table positions & points
      const homeRankClause =
        Number(v.homePos) > 10
          ? `${trPreviewPosTi(v.homePos)} ክትርከብ ከላ`
          : `${trPreviewPosTi(v.homePos)} ክትከውን ከላ`;
      const awayRankClause =
        Number(v.awayPos) > 10
          ? `${trPreviewPosTi(v.awayPos)} ትርከብ ኣላ።`
          : Number(v.awayPos) === 2 && Number(v.homePos) === 1
            ? `2ይቲ ኮይና ትስዕባ ኣላ።`
            : `${trPreviewPosTi(v.awayPos)} ኮይና ኣላ።`;
      const s1 = `${dtLead}${h} ብ${v.homePts} ነጥቢ ${homeRankClause} ${a} ብ${v.awayPts} ነጥቢ ${awayRankClause}`;
      let s2 = '';
      if (v.formWins !== null && v.formPlayed >= 2) {
        s2 = `${h} ካብ ዝሓለፉ ${v.formPlayed} ጸወታታት ${comp} ${v.formWins} ዓወት ኣመዝጊባ።`;
      } else if (v.homeScorer && v.awayScorer) {
        s2 = `${transliterateNameToTi(v.homeScorer)} ${v.homeScorerGoals} ሸቶታት ከለዎ ${transliterateNameToTi(v.awayScorer)} ${v.awayScorerGoals} ሸቶታት ኣመዝጊቡ።`;
      } else {
        s2 = `${h} ካብ ${v.homePlayed} ጸወታታት ${v.homeGd} ፍልልይ ሸቶ ሒዛ ኣላ።`;
      }
      rendered = `${lead} ${s1} ${s2}`;
      break;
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
      rendered = `${lead} ${s1} ${s2} ${s3}`;
      break;
    }

    default:
      return null;
  }

  return rendered ? normalizeTigrignaCanonical(rendered).text : null;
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
  trRankPhraseTi,
  transliterateNameToTi,
  formatBraceWinPhraseTi,
  renderDeterministicTigrigna,
};
