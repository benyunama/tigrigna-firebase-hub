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

function pickVariantWithIndex(seedStr, variants, { avoidIdx = -1 } = {}) {
  if (!Array.isArray(variants) || variants.length === 0) return { text: '', idx: 0 };
  const hash = crypto.createHash('sha256').update(String(seedStr || '')).digest();
  let idx = hash[0] % variants.length;
  if (avoidIdx >= 0 && idx === avoidIdx && variants.length > 1) {
    idx = (idx + 1) % variants.length;
  }
  return { text: variants[idx], idx };
}

function pickVariant(seedStr, variants) {
  return pickVariantWithIndex(seedStr, variants).text;
}

function parseAvoidIndices(avoidSkeletonId) {
  const m = String(avoidSkeletonId || '').match(/:v(\d+)-(\d+)-(\d+)$/);
  if (!m) return [-1, -1, -1];
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

function composeThreeBlocks(seedBase, templateKey, hookVariants, evidenceVariants, consequenceVariants, { avoidSkeletonId = '' } = {}) {
  const avoidPrefix = String(avoidSkeletonId || '').split(':v')[0];
  const sameArchetype = avoidPrefix === templateKey;
  const [av0, av1, av2] = sameArchetype ? parseAvoidIndices(avoidSkeletonId) : [-1, -1, -1];

  const b1 = pickVariantWithIndex(`${seedBase}:b1`, hookVariants, { avoidIdx: av0 });
  const b2 = pickVariantWithIndex(`${seedBase}:b2`, evidenceVariants, { avoidIdx: av1 });
  const b3 = pickVariantWithIndex(`${seedBase}:b3`, consequenceVariants, { avoidIdx: av2 });

  const skeletonId = `${templateKey}:v${b1.idx}-${b2.idx}-${b3.idx}`;
  const text = [b1.text, b2.text, b3.text].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
  return {
    text: normalizeTigrignaCanonical(text).text,
    skeletonId,
    variantIndices: [b1.idx, b2.idx, b3.idx],
  };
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
 * Renders verified, broadcast-grade Eritrean Tigrigna using 3-Block Compositional Synthesis
 * (`[Angle Hook] + [Cross-Joined Evidence] + [Consequence / Forward Hook]`) with >= 3 native
 * variants per block and non-repeating `skeletonId` metadata.
 */
function renderDeterministicTigrignaWithMeta(nlg, seedKey = '', { avoidSkeletonId = '' } = {}) {
  if (!nlg || !nlg.template || !nlg.vars) return { text: null, skeletonId: '', variantIndices: [] };
  const v = nlg.vars;
  const seed = `${nlg.template}:${seedKey}`;

  // New 3-Block Compositional Premier League Story-Angle Templates
  if (nlg.template === 'PL_RESULT_ANGLE') {
    const h = trClubTi(v.home);
    const a = trClubTi(v.away);
    const winner = trClubTi(v.winner || v.home);
    const loser = trClubTi(v.loser || v.away);
    const isDraw = Number(v.homeScore) === Number(v.awayScore);
    const sc = isDraw
      ? `${v.homeScore}ብ${v.awayScore}`
      : Number(v.homeScore) > Number(v.awayScore)
        ? `${v.homeScore}ብ${v.awayScore}`
        : `${v.awayScore}ብ${v.homeScore}`;
    const angle = String(v.angle || 'MARQUEE_RESULT').toUpperCase();
    const mesatiOk = isMesatiEligibleMatch({
      home: v.home,
      away: v.away,
      homePos: v.homePos,
      awayPos: v.awayPos,
    });

    let hooks;
    if (angle === 'COMEBACK') {
      const htSc = `${v.htHome}ብ${v.htAway}`;
      hooks = isDraw
        ? [
            `${h}ን ${a}ን ድሕሪ ${htSc} ቀዳማይ እብረ ${sc} ማዕረ ወጺአን።`,
            `ድሕሪ ${htSc} ቀዳማይ እብረ ጸወታ ${h}ን ${a}ን ${sc} ማዕረ ተዛዚሙ።`,
            `${h}ን ${a}ን ኣብ ካልኣይ እብረ ጸወታ ቀዪረን ድሕሪ ${htSc} ቀዳማይ እብረ ${sc} ማዕረ ተፈላልየን።`,
          ]
        : [
            `${winner} ኣብ ቀዳማይ እብረ ${htSc} ተመሪሓ ድሕሪ ምውዓል ን${loser} ${sc} ገልቢጣ ስዒራ።`,
            `${winner} ውጽኢት ቀዳማይ እብረ ${htSc} ገልቢጣ ኣብ ልዕሊ ${loser} ${sc} ዓወት ኣመዝጊባ።`,
            `${winner} ኣብ ቀዳማይ እብረ ${htSc} ተመሪሓ ድሕሪ ምውዓል ን${loser} ${sc} ረቲዓ።`,
          ];
    } else if (angle === 'LATE_DRAMA' && v.lateGoalMin && v.lateGoalPlayer) {
      const lp = transliterateNameToTi(v.lateGoalPlayer);
      hooks = isDraw
        ? [
            `${lp} ኣብ መበል ${v.lateGoalMin} ደቒቕ ብዘመዝገባ ሸቶ ${h}ን ${a}ን ${sc} ማዕረ ወጺአን።`,
            `ኣብ መወዳእታ ደቓይቕ ${lp} ኣብ መበል ${v.lateGoalMin} ደቒቕ ሸቶ ብምምዝጋብ ጸወታ ${h}ን ${a}ን ${sc} ማዕረ ተዛዚሙ።`,
            `ድሕሪ ሸቶ ${lp} ኣብ መበል ${v.lateGoalMin} ደቒቕ፡ ${h}ን ${a}ን ${sc} ማዕረ ተፈላልየን።`,
          ]
        : [
            `${lp} ኣብ መበል ${v.lateGoalMin} ደቒቕ ብዘመዝገባ ወሳኒት ሸቶ ${winner} ን${loser} ${sc} ስዒራ።`,
            `ኣብ መወዳእታ ደቓይቕ ${lp} ኣብ መበል ${v.lateGoalMin} ደቒቕ ሸቶ ብምምዝጋብ ${winner} ኣብ ልዕሊ ${loser} ${sc} ተዓዊታ።`,
            `${winner} ብሸቶ ${lp} ኣብ መበል ${v.lateGoalMin} ደቒቕ ን${loser} ${sc} ረቲዓ።`,
          ];
    } else if (angle === 'TEN_MAN_RESULT') {
      const rcPlayer = transliterateNameToTi(v.redCardPlayer || '');
      const rcTeam = trClubTi(v.redCardTeam || '');
      hooks = isDraw
        ? [
            `ተጻዋታይ ${rcTeam} ${rcPlayer} ቀይሕ ካርድ ኣብ ዝተዋህበሉ ጸወታ ${h}ን ${a}ን ${sc} ማዕረ ወጺአን።`,
            `${rcPlayer} ብቀይሕ ካርድ ካብ ሜዳ ድሕሪ ምውጻኡ ${h}ን ${a}ን ${sc} ማዕረ ተዛዚሙ።`,
            `${rcTeam} ብሰንኪ ቀይሕ ካርድ ${rcPlayer} ብውሑዳን ተጻወትቲ ኣብ ዝዛዘመቶ ጸወታ ${h}ን ${a}ን ${sc} ማዕረ ወጺአን።`,
          ]
        : [
            `ተጻዋታይ ${rcTeam} ${rcPlayer} ቀይሕ ካርድ ኣብ ዝተዋህበሉ ጸወታ ${winner} ን${loser} ${sc} ስዒራ።`,
            `${rcPlayer} ብቀይሕ ካርድ ድሕሪ ምውጻኡ ${winner} ኣብ ልዕሊ ${loser} ${sc} ተዓዊታ።`,
            `${rcTeam} ብሰንኪ ቀይሕ ካርድ ${rcPlayer} ኣብ ዝተጸልወ ጸወታ ${winner} ን${loser} ${sc} ረቲዓ።`,
          ];
    } else if (angle === 'SHOCK_UPSET') {
      hooks = [
        `${winner} ን${loser} ${sc} ብምስዓር ዓቢ ስንባደ ፈጢራ።`,
        `${winner} ኣብ ልዕሊ ${loser} ${sc} ዘይተገመተ ዓወት ረኺባ ዓቢ ስንባደ ፈጢራ።`,
        `${winner} ን${loser} ${sc} ብምርታዕ ኣብዚ ሰሙን ፕሪምየር ሊግ ዓቢ ስንባደ ፈጢራ።`,
      ];
    } else if (angle === 'SMASH_AND_GRAB') {
      hooks = [
        `${winner} ኣብ ሜዳ ዘይነበረት ን${loser} ${sc} ብውጽኢታዊ ጸወታ ስዒራ።`,
        `${winner} ዕድላታ ብግቡእ ተጠቒማ ኣብ ልዕሊ ${loser} ${sc} ተዓዊታ።`,
        `${winner} ብጽኑዕ ምክልኻል ን${loser} ${sc} ረቲዓ ሙሉእ ነጥቢ ሓፊሳ።`,
      ];
    } else if (angle === 'GOAL_FEST') {
      hooks = [
        `${winner} ን${loser} ብሰፊሕ ውጽኢት ${sc} ስዒራ።`,
        `ኣብቲ ብብዝሒ ሸቶታት ዝተሰነየ ጸወታ ፕሪምየር ሊግ ${winner} ኣብ ልዕሊ ${loser} ${sc} ተዓዊታ።`,
        `${winner} ኣብ መስመር መጥቃዕቲ ጸብለል ብምባል ን${loser} ${sc} ረቲዓ።`,
      ];
    } else {
      const adj = mesatiOk ? 'ተሃራፊ ' : '';
      hooks = isDraw
        ? [
            `${h}ን ${a}ን ኣብ ${adj}ጸወታ ፕሪምየር ሊግ ${sc} ማዕረ ወጺአን።`,
            `ኣብ ${adj}ጸወታ ፕሪምየር ሊግ ${h}ን ${a}ን ${sc} ማዕረ ተፈላልየን።`,
            `ጸወታ ፕሪምየር ሊግ ኣብ መንጎ ${h}ን ${a}ን ${sc} ማዕረ ተዛዚሙ።`,
          ]
        : [
            `${winner} ኣብ ${adj}ጸወታ ፕሪምየር ሊግ ን${loser} ${sc} ስዒራ።`,
            `ኣብ ${adj}ጸወታ ፕሪምየር ሊግ ${winner} ኣብ ልዕሊ ${loser} ${sc} ተዓዊታ።`,
            `${winner} ኣብ ፕሪምየር ሊግ ን${loser} ${sc} ብምርታዕ ዓቢ ዓወት ኣመዝጊባ።`,
          ];
    }

    // Block 2: Cross-joined Evidence (Pass accuracy OR Goalscorers/Minutes/Flow OR Possession for SMASH_AND_GRAB)
    let evidences;
    const useScorersFirst =
      !v.usePassEvidence &&
      (v.preferScorersOverBox || (angle !== 'SMASH_AND_GRAB' && !v.hasBoxScore)) &&
      v.primaryScorers?.length > 0;

    if (v.usePassEvidence && v.hPasses > 0 && v.aPasses > 0) {
      evidences = [
        `ኣብዚ ጸወታ ${h} ${v.hPasses} ቅብብል ኩዕሶ ብ${v.hPassAcc}% ውጽኢታውነትን ${v.hShots} ፈተነታትን ከተካይድ ከላ፡ ${a} ብወገና ${v.aPasses} ቅብብል ኩዕሶ ብ${v.aPassAcc}% ውጽኢታውነትን ${v.aShots} ፈተነታትን ኣመዝጊባ።`,
        `ኣብቲ ጸወታ ${h} ${v.hPasses} ቅብብል ኩዕሶ ብ${v.hPassAcc}% ውጽኢታውነትን ${v.hShots} ፈተነታትን ከተመዝግብ ከላ፡ ${a} ${v.aPasses} ቅብብል ኩዕሶ ብ${v.aPassAcc}% ውጽኢታውነትን ${v.aShots} ፈተነታትን ገይራ።`,
        `ኣብዚ ጸወታ ${h} ${v.hPasses} ቅብብል ኩዕሶ ብ${v.hPassAcc}% ውጽኢታውነት ከተርኢ ከላ (${v.hShots} ፈተነታት)፡ ${a} ድማ ${v.aPasses} ቅብብል ኩዕሶ ብ${v.aPassAcc}% ውጽኢታውነትን ${v.aShots} ፈተነታትን ኣካይዳ።`,
      ];
    } else if (useScorersFirst) {
      const scTeam = trClubTi(v.primaryScorerTeam || v.winner || v.home);
      const scStr = formatScorersListTi(v.primaryScorers);
      const firstPlayerTi = transliterateNameToTi(v.primaryScorers[0]?.name || '');
      const plural = v.primaryScorers.length > 1;
      const isBrace = v.primaryScorers.length === 1 && v.primaryScorers[0].count === 2 && !isDraw;
      const singleMulti = v.primaryScorers.length === 1 && v.primaryScorers[0].count > 1;
      const isSingleWinGoal = v.isOneNilSingleGoal || (!isDraw && Number(v.homeScore) + Number(v.awayScore) === 1 && v.primaryScorers.length === 1);
      const minClause = v.primaryGoalMin > 0 ? ` ኣብ መበል ${v.primaryGoalMin} ደቒቕ` : '';

      if (plural) {
        evidences = [
          `ኣብዚ ጸወታ ${scStr} ን${scTeam} ሸቶታት ኣመዝጊቦም።`,
          `ኣብቲ ጸወታ ን${scTeam} ሸቶታት ዘመዝገቡ ${scStr} እዮም።`,
          `ኣብዚ ጸወታ ${scStr} ን${scTeam} ሸቶታት ብምምዝጋብ ዓወት ኣረጋጊጾም።`,
        ];
      } else if (isBrace) {
        evidences = [
          `ኣብዚ ጸወታ ${firstPlayerTi} 2 ሸቶታት ኣመዝጊቡ ን${scTeam} ናብ ዓወት መሪሕዋ ኣሎ።`,
          `ኣብቲ ጸወታ ${firstPlayerTi} 2 ሸቶታት ኣመዝጊቡ ን${scTeam} ናብ ዓወት መሪሕዋ ኣሎ።`,
          `${firstPlayerTi} ኣብዚ ጸወታ 2 ሸቶታት ኣመዝጊቡ ን${scTeam} ናብ ዓወት መሪሕዋ ኣሎ።`,
        ];
      } else if (singleMulti) {
        evidences = [
          `ኣብዚ ጸወታ ${scStr} ን${scTeam} ኣመዝጊቡ ኣሎ።`,
          `ኣብቲ ጸወታ ${scStr} ን${scTeam} ኣመዝጊቡ ኣሎ።`,
          `ን${scTeam} ${scStr} ብምምዝጋብ ብሉጽ ብቕዓት ኣርእዩ ኣሎ።`,
        ];
      } else if (isSingleWinGoal) {
        evidences = [
          `ኣብዚ ጸወታ ${firstPlayerTi}${minClause} መዐወቲት ሸቶ ን${scTeam} ኣመዝጊቡ።`,
          `ኣብቲ ጸወታ ${firstPlayerTi}${minClause} መዐወቲት ሸቶ ን${scTeam} ኣመዝጊቡ።`,
          `${firstPlayerTi} ኣብዚ ጸወታ${minClause} መዐወቲት ሸቶ ን${scTeam} ኣመዝጊቡ።`,
        ];
      } else {
        evidences = [
          `ኣብዚ ጸወታ ${firstPlayerTi}${minClause} ን${scTeam} ሸቶ ኣመዝጊቡ።`,
          `ኣብቲ ጸወታ ${firstPlayerTi}${minClause} ን${scTeam} ወሳኒት ሸቶ ኣመዝጊቡ።`,
          `ኣብዚ ጸወታ ን${scTeam} እታ ሸቶ ${firstPlayerTi}${minClause} ኣመዝጊቡ።`,
        ];
      }
    } else if (v.hasBoxScore) {
      evidences = [
        `ኣብዚ ጸወታ ${h} ${v.hPoss}% ኩዕሶ ክትቆጻጸር እንከላ፡ ${v.hShots} ፈተነታት ገይራ ካብኦም ${v.hOn} ናብ ሸቶ ቀኒዖም፣ ${a} ብወገና ${v.aPoss}% ኩዕሶ ብምሓዝ ካብ ${v.aShots} ፈተነታት ${v.aOn} ናብ ሸቶ ኣቕኒዓ።`,
        `ኣብቲ ጸወታ ${h} ${v.hPoss}% ኩዕሶ ተቆጻጺራ ${v.hShots} ፈተነታት (${v.hOn} ናብ ሸቶ) ከተካይድ ከላ፡ ${a} ብወገና ${v.aPoss}% ኩዕሶ ብምሓዝ ካብ ${v.aShots} ፈተነታት ${v.aOn} ናብ ሸቶ ኣቕኒዓ።`,
        `ኣብዚ ጸወታ ${h} ${v.hPoss}% ኩዕሶ ክትቆጻጸር እንከላ ካብ ${v.hShots} ፈተነታት ${v.hOn} ናብ ሸቶ ኣቕኒዓ፣ ${a} ብወገና ${v.aPoss}% ኩዕሶ ብምሓዝ ካብ ${v.aShots} ፈተነታት ${v.aOn} ናብ ሸቶ ኣቕኒዓ።`,
      ];
    } else {
      evidences = [
        `ኣብዚ ጸወታ ክልቲአን ጋንታታት ብርቱዕ ንሕንሕ ኣካይደን።`,
        `ኣብ መንጎ ${h}ን ${a}ን ዝተኻየደ ጸወታ ብጽዑቕ ምውድዳር ተዛዚሙ።`,
        `ክልቲአን ጋንታታት ኣብቲ ጸወታ ሓያል ቃልሲ ኣርእየን።`,
      ];
    }

    // Block 3: Selective Consequence (Standings ONLY for Title/Top-4/Relegation/Upset; ZERO raw ClubElo numbers)
    let consequences;
    if (v.winnerPos > 0 && v.winnerPts > 0) {
      const wRankAb = trRankPhraseTi(v.winnerPos, { withAb: true });
      const lRankAb = v.loserPos > 0 ? trRankPhraseTi(v.loserPos, { withAb: true }) : '';
      const wRankBare = trRankPhraseTi(v.winnerPos, { withAb: false });
      const lRankBare = v.loserPos > 0 ? trRankPhraseTi(v.loserPos, { withAb: false }) : '';
      consequences = v.loserPos > 0 && v.loserPts >= 0
        ? [
            `ድሕሪ እዚ ውጽኢት ${winner} ብ${v.winnerPts} ነጥቢ ${wRankAb} ክትቅመጥ ከላ፡ ${loser} ብ${v.loserPts} ነጥቢ ${lRankAb} ተቐሚጣ ኣላ።`,
            `በዚ ዓወት ${winner} ${v.winnerPts} ነጥቢ ብምእካብ ${wRankBare} ሒዛ ኣላ፣ ${loser} ድማ ብ${v.loserPts} ነጥቢ ${lRankAb} ተቐሚጣ ኣላ።`,
            `${winner} ነጥባ ናብ ${v.winnerPts} ብምዕባይ ${wRankBare} ክትሕዝ ከላ፡ ${loser} ብ${v.loserPts} ነጥቢ ${lRankAb} ተቐሚጣ ኣላ።`,
          ]
        : [
            `ድሕሪ እዚ ውጽኢት ${winner} ብ${v.winnerPts} ነጥቢ ${wRankBare} ሒዛ ኣላ።`,
            `በዚ ዓወት ${winner} ነጥባ ናብ ${v.winnerPts} ብምዕባይ ${wRankAb} ተቐሚጣ ኣላ።`,
            `${winner} ኣብ ሰሌዳ ፕሪምየር ሊግ ብ${v.winnerPts} ነጥቢ ${wRankAb} ተቐሚጣ ኣላ።`,
          ];
    } else if (angle === 'SHOCK_UPSET') {
      consequences = [
        `${winner} ኣብዚ ሰሙን ፕሪምየር ሊግ ኣብ ልዕሊ ${loser} ዓቢ ስንባደ ዝፈጠረ ውጽኢት ኣመዝጊባ ኣላ።`,
        `እዚ ዘይተገመተ ዓወት ን${winner} ዓቢ ሞራል ክህባ ከሎ፡ ን${loser} ድማ ከቢድ ክሳራ ኮይኑ ኣሎ።`,
        `${winner} ኣንጻር ኩሉ ግምታት ን${loser} ብምርታዕ ሙሉእ 3 ነጥቢ ሓፊሳ ኣላ።`,
      ];
    } else if (v.hasBoxScore && useScorersFirst) {
      consequences = [
        `ኣብቲ ጸወታ ${h} ${v.hShots} ፈተነታት (${v.hOn} ናብ ሸቶ) ከተካይድ ከላ፡ ${a} ${v.aShots} ፈተነታት (${v.aOn} ናብ ሸቶ) ኣመዝጊባ።`,
        `${h} ካብ ${v.hShots} ፈተነታት ${v.hOn} ናብ ሸቶ ከተቕንዕ ከላ፡ ${a} ካብ ${v.aShots} ፈተነታት ${v.aOn} ናብ ሸቶ ኣቕኒዓ።`,
        `ብጠቕላላ ${h} ${v.hShots} ፈተነታት (${v.hOn} ናብ ሸቶ)፣ ${a} ድማ ${v.aShots} ፈተነታት (${v.aOn} ናብ ሸቶ) ኣካይደን።`,
      ];
    } else {
      consequences = [
        `ክልቲአን ጋንታታት ድሕሪ እዚ ጸወታ ናብ ዝቕጽል ሰሙን ፕሪምየር ሊግ ከተኩራ እየን።`,
        `ድሕሪ እዚ ጸወታ ክልቲአን ጋንታታት ንዝመጽእ መጋጠምያ ፕሪምየር ሊግ ክዳለዋ እየን።`,
        `እዚ ውጽኢት ንዝቕጽል ሰሙን ፕሪምየር ሊግ ኣገዳሲ ምዕባለ ኮይኑ ኣሎ።`,
      ];
    }

    return composeThreeBlocks(seed, `PL_RESULT_ANGLE:${angle}`, hooks, evidences, consequences, { avoidSkeletonId });
  }

  if (nlg.template === 'PL_FIXTURE_PREVIEW') {
    const h = trClubTi(v.home);
    const a = trClubTi(v.away);
    const koClause = v.kickoffTime ? ` ሰዓት ${v.kickoffTime}` : '';
    const dtLead = v.dateStr ? `እዚ ${trDateTi(v.dateStr)}${koClause} ዝካየድ ጸወታ፡ ` : 'ኣብዚ ጸወታ፡ ';
    const isRival = Boolean(v.isRivalry) || isMesatiEligibleMatch({ home: v.home, away: v.away, homePos: 99, awayPos: 99 });
    const mesatiOk = isRival || isMesatiEligibleMatch({
      home: v.home,
      away: v.away,
      homePos: v.homePos,
      awayPos: v.awayPos,
    });
    const winTag = String(v.window || 'T_24_TO_18');
    const adj = mesatiOk ? 'ተሃራፊ ' : '';

    const hooks =
      v.tierReason === 'RELEGATION_SIX_POINTER'
        ? [
            `${h}ን ${a}ን ኣብ ወሳኒ ጸወታ ደረጃ ምውራድ ካብ ፕሪምየር ሊግ ክራኸባ እየን።`,
            `ኣብ ታሕተዋይ ክፋል ሰሌዳ ፕሪምየር ሊግ ${h} ን${a} ክትቅበል እያ።`,
            `${h} ኣብ ቃልሲ ደረጃ ምውራድ ካብ ፕሪምየር ሊግ ምስ ${a} ክትጋጠም እያ።`,
          ]
        : isRival
          ? [
              `${h} ኣብ ${adj}ጸወታ ፕሪምየር ሊግ ምስ መተሃላልኽታ ${a} ክትጋጠም እያ።`,
              `ኣብ ${adj}ጸወታ ፕሪምየር ሊግ ${h} ንመተሃላልኽታ ${a} ክትቅበል እያ።`,
              `${h}ን መተሃላልኽታ ${a}ን ኣብ ${adj}ጸወታ ፕሪምየር ሊግ ክራኸባ እየን።`,
            ]
          : [
              `${h} ኣብ ${adj}ጸወታ ፕሪምየር ሊግ ምስ ${a} ክትጋጠም እያ።`,
              `ኣብ ${adj}ጸወታ ፕሪምየር ሊግ ${h} ን${a} ክትቅበል እያ።`,
              `${h}ን ${a}ን ኣብ ${adj}ጸወታ ፕሪምየር ሊግ ክራኸባ እየን።`,
            ];

    const hRankAb = trRankPhraseTi(v.homePos, { withAb: true });
    const aRankAb = trRankPhraseTi(v.awayPos, { withAb: true });
    const hRankBare = trRankPhraseTi(v.homePos, { withAb: false });
    const secondFollow = Number(v.homePos) === 1 && Number(v.awayPos) === 2;
    const evidences = secondFollow
      ? [
          `${dtLead}${h} ብ${v.homePts} ነጥቢ ${hRankAb} ክትቅመጥ ከላ፡ ${a} ብ${v.awayPts} ነጥቢ 2ይቲ ኮይና ትስዕባ ኣላ።`,
          `${dtLead}${h} ${v.homePts} ነጥቢ ብምእካብ ${hRankBare} ክትሕዝ ከላ፡ ${a} ብ${v.awayPts} ነጥቢ 2ይቲ ኮይና ትስዕባ ኣላ።`,
          `${dtLead}ቅድሚ እዚ ጸወታ ${h} ብ${v.homePts} ነጥቢ ${hRankBare} ክትሕዝ ከላ፡ ${a} ብ${v.awayPts} ነጥቢ 2ይቲ ኮይና ትስዕባ ኣላ።`,
        ]
      : [
          `${dtLead}${h} ብ${v.homePts} ነጥቢ ${hRankAb} ክትቅመጥ ከላ፡ ${a} ብ${v.awayPts} ነጥቢ ${aRankAb} ተቐሚጣ ኣላ።`,
          `${dtLead}${h} ${v.homePts} ነጥቢ ኣኪባ ${hRankBare} ክትሕዝ ከላ፡ ${a} ብ${v.awayPts} ነጥቢ ${aRankAb} ተቐሚጣ ኣላ።`,
          `${dtLead}ቅድሚ እዚ ጸወታ ${h} ብ${v.homePts} ነጥቢ ${hRankAb} ክትቅመጥ ከላ፡ ${a} ድማ ብ${v.awayPts} ነጥቢ ${aRankAb} ተቐሚጣ ኣላ።`,
        ];

    let consequences;
    if (v.injuryPlayer && v.injuryClub) {
      const ip = transliterateNameToTi(v.injuryPlayer);
      const ic = trClubTi(v.injuryClub);
      const hs = v.homeScorer ? transliterateNameToTi(v.homeScorer) : '';
      consequences = hs && v.homeScorerGoals > 0
        ? [
            `ተጻዋታይ ${h} ${hs} ${v.homeScorerGoals} ሸቶታት ከመዝግብ ከሎ፡ ድሉውነት ተጻዋታይ ${ic} ${ip} ኣብ ጥርጣረ ኣሎ።`,
            `${hs} ን${h} ${v.homeScorerGoals} ሸቶታት ኣመዝጊቡ ኣሎ፣ ብወገን ${ic} ድማ ኩነታት ${ip} ትኹረት ስሒቡ ኣሎ።`,
            `ኣብ መስመር መጥቃዕቲ ${h} ${hs} ብ${v.homeScorerGoals} ሸቶታት ክመርሕ ከሎ፡ ን${ic} ድሉውነት ${ip} ኣገዳሲ ሕቶ ኮይኑ ኣሎ።`,
          ]
        : [
            `ቅድሚ እዚ ጸወታ ድሉውነት ተጻዋታይ ${ic} ${ip} ዓቢ ትኹረት ስሒቡ ኣሎ።`,
            `ን${ic} ኩነታት ድሉውነት ${ip} ኣብ ምምራጽ ኣሰላልፋ ጽልዋ ክህልዎ እዩ።`,
            `ተጻዋታይ ${ic} ${ip} ኣብዚ ጸወታ ናይ ምስላፉ ኩነታት ኣብ ጥርጣረ ኣሎ።`,
          ];
    } else if (v.homeScorer && v.awayScorer && v.homeScorerGoals > 0 && v.awayScorerGoals > 0) {
      const hs = transliterateNameToTi(v.homeScorer);
      const as = transliterateNameToTi(v.awayScorer);
      consequences = [
        `ተጻዋታይ ${h} ${hs} ${v.homeScorerGoals} ሸቶታት ከመዝግብ ከሎ፡ ተጻዋታይ ${a} ${as} ${v.awayScorerGoals} ሸቶታት ኣመዝጊቡ ኣሎ።`,
        `ኣብ መስመር መጥቃዕቲ ${v.homeScorerGoals} ሸቶታት ዘመዝገበ ${hs}ን ${v.awayScorerGoals} ሸቶታት ዘመዝገበ ${as}ን ቀንዲ ትኹረት እዚ ጸወታ እዮም።`,
        `${hs} ን${h} ${v.homeScorerGoals} ሸቶታት ኣመዝጊቡ ኣሎ፣ ${as} ድማ ን${a} ${v.awayScorerGoals} ሸቶታት ኣመዝጊቡ ኣሎ።`,
      ];
    } else if (v.formWins !== null && v.formPlayed >= 2) {
      if (v.formWins >= 3) {
        consequences = [
          `${h} ኣብ ዝሓለፉ ${v.formPlayed} ጸወታታት ፕሪምየር ሊግ ${v.formWins} ዓወት ኣመዝጊባ።`,
          `ኣብ ዝሓለፉ ${v.formPlayed} ጸወታታት ፕሪምየር ሊግ ${h} ${v.formWins} ዓወት ሓፊሳ ናብዚ ጸወታ ትኣቱ ኣላ።`,
          `${h} ኣብ ዝሓለፉ ${v.formPlayed} ጸወታታት ፕሪምየር ሊግ ${v.formWins} ዓወት ብምምዝጋብ ጽቡቕ ብቕዓት ኣርእያ ኣላ።`,
        ];
      } else if (v.formWins <= 1) {
        consequences = [
          `${h} ኣብ ዝሓለፉ ${v.formPlayed} ጸወታታት ፕሪምየር ሊግ ${v.formWins} ዓወት ጥራይ ኣመዝጊባ ኣብ ጸገም ትርከብ።`,
          `ኣብ ዝሓለፉ ${v.formPlayed} ጸወታታት ፕሪምየር ሊግ ${h} ${v.formWins} ዓወት ጥራይ ብምምዝጋብ ዓወት ትደሊ ኣላ።`,
          `${h} ካብ ዝሓለፉ ${v.formPlayed} ጸወታታት ፕሪምየር ሊግ ${v.formWins} ዓወት ጥራይ ሓፊሳ ኣላ።`,
        ];
      } else {
        consequences = [
          `${h} ኣብ ዝሓለፉ ${v.formPlayed} ጸወታታት ፕሪምየር ሊግ ${v.formWins} ዓወት ኣመዝጊባ ኣላ።`,
          `ኣብ ዝሓለፉ ${v.formPlayed} ጸወታታት ፕሪምየር ሊግ ${h} ${v.formWins} ዓወት ሓፊሳ ናብዚ ጸወታ ትኣቱ ኣላ።`,
          `ካብ ዝሓለፉ ${v.formPlayed} ጸወታታት ፕሪምየር ሊግ ${h} ${v.formWins} ዓወት ኣመዝጊባ ኣላ።`,
        ];
      }
    } else {
      consequences = [
        `${h} ካብ ${v.homePlayed} ጸወታታት ${v.homeGd} ጸብለልታ ሸቶ ሒዛ ኣላ።`,
        `ክሳብ ሕጂ ኣብ ${v.homePlayed} ጸወታታት ፕሪምየር ሊግ ${h} ${v.homeGd} ጸብለልታ ሸቶ ኣመዝጊባ ኣላ።`,
        `${h} ድሕሪ ${v.homePlayed} ጸወታታት ${v.homeGd} ጸብለልታ ሸቶ ሒዛ ናብ ሜዳ ክትኣቱ እያ።`,
      ];
    }

    return composeThreeBlocks(seed, `PL_FIXTURE_PREVIEW:${winTag}`, hooks, evidences, consequences, { avoidSkeletonId });
  }

  if (nlg.template === 'PL_TABLE_DELTA') {
    const t1 = trClubTi(v.team1);
    const t2 = trClubTi(v.team2);
    const trigger = String(v.trigger || 'TITLE_GAP_THRESHOLD');

    let hooks;
    let evidences;
    let consequences;

    if (trigger === 'TOP4_CHANGE' && v.focusTeam) {
      const ft = trClubTi(v.focusTeam);
      const fRankAb = trRankPhraseTi(v.focusPos, { withAb: true });
      const fRankBare = trRankPhraseTi(v.focusPos, { withAb: false });
      hooks = [
        `${ft} ብ${v.focusPts} ነጥቢ ${fRankBare} ብምሓዝ ናብ ላዕለዎት 4 ፕሪምየር ሊግ ኣትያ ኣላ።`,
        `ኣብ ቅድድም ላዕለዎት 4 ፕሪምየር ሊግ ${ft} ብ${v.focusPts} ነጥቢ ${fRankBare} ሒዛ ኣላ።`,
        `${ft} ኣብ ሰሌዳ ፕሪምየር ሊግ ብ${v.focusPts} ነጥቢ ${fRankAb} ብምድያብ ዕድል ሻምፕዮንስ ሊግ ኣሐዪላ ኣላ።`,
      ];
      if (v.c4Team && v.c5Team) {
        const c4 = trClubTi(v.c4Team);
        const c5 = trClubTi(v.c5Team);
        evidences = v.c5Gap === 0
          ? [
              `ድሕሪ ${v.c4Played} ጸወታታት 4ይቲ ${c4} ${v.c4Pts} ነጥቢ ክትእክብ ከላ፡ 5ይቲ ${c5} ብማዕረ ${v.c5Pts} ነጥቢ ትስዕባ ኣላ።`,
              `ኣብ ቅድድም ላዕለዎት 4፡ ${c4} ካብ ${v.c4Played} ጸወታታት ${v.c4Pts} ነጥቢ ክትሕዝ ከላ፡ ${c5} ብማዕረ ${v.c5Pts} ነጥቢ ኣብ 5ይ ደረጃ ተቐሚጣ ኣላ።`,
              `ድሕሪ ${v.c4Played} ጸወታታት ኣብ መንጎ 4ይቲ ${c4} (${v.c4Pts} ነጥቢ)ን 5ይቲ ${c5} (${v.c5Pts} ነጥቢ)ን ብርቱዕ ንሕንሕ ኣሎ።`,
            ]
          : [
              `ድሕሪ ${v.c4Played} ጸወታታት ${c4} ብ${v.c4Pts} ነጥቢ 4ይ ደረጃ ክትሕዝ ከላ፡ ${c5} ብ${v.c5Gap} ነጥቢ ድሒራ ብ${v.c5Pts} ነጥቢ ኣብ 5ይ ደረጃ ተቐሚጣ ኣላ።`,
              `ኣብ ቅድድም ላዕለዎት 4፡ ${c4} ካብ ${v.c4Played} ጸወታታት ${v.c4Pts} ነጥቢ ክትእክብ ከላ፡ ${c5} ብ${v.c5Pts} ነጥቢ (${v.c5Gap} ነጥቢ ድሒራ) ኣብ 5ይ ደረጃ ተቐሚጣ ኣላ።`,
              `${c4} ድሕሪ ${v.c4Played} ጸወታታት ብ${v.c4Pts} ነጥቢ ኣብ 4ይ ደረጃ ክትቅመጥ ከላ፡ ${c5} ብ${v.c5Gap} ነጥቢ ድሒራ ብ${v.c5Pts} ነጥቢ ትስዕባ ኣላ።`,
            ];
        consequences = [
          `${c4} ኣብ ቅድድም ሻምፕዮንስ ሊግ ${v.c4Gd} ጸብለልታ ሸቶ ሒዛ ኣላ።`,
          `ኣብ ጸብለልታ ሸቶ ድማ ${c4} ${v.c4Gd} ብምሓዝ ዕድላ ኣሐዪላ ኣላ።`,
          `${c4} ክሳብ ሕጂ ${v.c4Gd} ጸብለልታ ሸቶ ኣመዝጊባ ኣላ።`,
        ];
      }
    } else if (trigger === 'RELEGATION_CHANGE' && v.focusTeam) {
      const ft = trClubTi(v.focusTeam);
      const fRankAb = trRankPhraseTi(v.focusPos, { withAb: true });
      hooks = [
        `${ft} ኣብ ሰሌዳ ፕሪምየር ሊግ ብ${v.focusPts} ነጥቢ ${fRankAb} ብምውራድ ናብ ዞባ ሓደጋ ምውራድ ኣትያ ኣላ።`,
        `ኣብ ቃልሲ ደረጃ ምውራድ ካብ ፕሪምየር ሊግ ${ft} ብ${v.focusPts} ነጥቢ ${fRankAb} ተቐሚጣ ኣላ።`,
        `${ft} ድሕሪ ናይ ቀረባ ውጽኢታት ፕሪምየር ሊግ ብ${v.focusPts} ነጥቢ ${fRankAb} ወሪዳ ኣላ።`,
      ];
      if (v.r17Team && v.r18Team) {
        const r17 = trClubTi(v.r17Team);
        const r18 = trClubTi(v.r18Team);
        evidences = v.rGap === 0
          ? [
              `ድሕሪ ${v.r17Played} ጸወታታት ${r17} ብ${v.r17Pts} ነጥቢ ኣብ መበል 17 ደረጃ ክትቅመጥ ከላ፡ ${r18} ብማዕረ ${v.r18Pts} ነጥቢ ኣብ መበል 18 ደረጃ ተቐሚጣ ኣላ።`,
              `ኣብ ቃልሲ ደረጃ ምውራድ ${r17} (${v.r17Pts} ነጥቢ ካብ ${v.r17Played} ጸወታታት)ን ${r18} (${v.r18Pts} ነጥቢ)ን ማዕረ ኮይነን ኣለዋ።`,
              `ድሕሪ ${v.r17Played} ጸወታታት ${r17} መበል 17 ደረጃ ብ${v.r17Pts} ነጥቢ ክትሕዝ ከላ፡ ${r18} ብማዕረ ${v.r18Pts} ነጥቢ ኣብ መበል 18 ደረጃ ተቐሚጣ ኣላ።`,
            ]
          : [
              `ድሕሪ ${v.r17Played} ጸወታታት ${r17} ብ${v.r17Pts} ነጥቢ ኣብ መበል 17 ደረጃ ክትቅመጥ ከላ፡ ${r18} ብ${v.rGap} ነጥቢ ድሒራ ብ${v.r18Pts} ነጥቢ ኣብ መበል 18 ደረጃ ተቐሚጣ ኣላ።`,
              `ኣብ ታሕተዋይ ክፋል ሰሌዳ ${r17} ካብ ${v.r17Played} ጸወታታት ${v.r17Pts} ነጥቢ ክትእክብ ከላ፡ ${r18} ብ${v.r18Pts} ነጥቢ (${v.rGap} ነጥቢ ድሒራ) ኣብ መበል 18 ደረጃ ተቐሚጣ ኣላ።`,
              `${r17} ብ${v.r17Pts} ነጥቢ መበል 17 ደረጃ ክትሕዝ ከላ (${v.r17Played} ጸወታታት)፡ ${r18} ብ${v.rGap} ነጥቢ ድሒራ ብ${v.r18Pts} ነጥቢ ኣብ ዞባ ምውራድ ትርከብ።`,
            ];
        consequences = [
          `${r18} ክሳብ ሕጂ ${v.r18Gd} ጸብለልታ ሸቶ ሒዛ ካብ ምውራድ ንምድሓን ትቃለስ ኣላ።`,
          `ኣብ ጸብለልታ ሸቶ ድማ ${r18} ${v.r18Gd} ሒዛ ኣላ።`,
          `${r18} ብ${v.r18Gd} ጸብለልታ ሸቶ ኣብ ቃልሲ ድሕነት ፕሪምየር ሊግ ትርከብ ኣላ።`,
        ];
      }
    } else if (trigger === 'STREAK_MILESTONE' && v.streakKind === 'WIN_STREAK' && v.focusTeam) {
      const ft = trClubTi(v.focusTeam);
      const fRankAb = trRankPhraseTi(v.focusPos, { withAb: true });
      const fRankBare = trRankPhraseTi(v.focusPos, { withAb: false });
      hooks = [
        `${ft} ኣብ ፕሪምየር ሊግ ${v.streakCount} ተኸታተልቲ ዓወታት ብምምዝጋብ ሓያል ብቕዓት ተርኢ ኣላ።`,
        `ኣብ ፕሪምየር ሊግ ${ft} ብ${v.streakCount} ተኸታተልቲ ዓወታት ሓያል ብቕዓት ተርኢ ኣላ።`,
        `${ft} ኣብ ዝሓለፉ ${v.streakCount} ጸወታታት ፕሪምየር ሊግ ሙሉእ ነጥቢ ብምሕፋስ ሓያል ብቕዓት ተርኢ ኣላ።`,
      ];
      evidences = [
        `ድሕሪ ${v.focusPlayed || v.played1} ጸወታታት ${ft} ብ${v.focusPts} ነጥቢ ${fRankAb} ተቐሚጣ ኣላ።`,
        `${ft} ካብ ${v.focusPlayed || v.played1} ጸወታታት ${v.focusPts} ነጥቢ ብምእካብ ${fRankBare} ሒዛ ኣላ።`,
        `በዚ ጽቡቕ ጉዕዞ ${ft} ድሕሪ ${v.focusPlayed || v.played1} ጸወታታት ብ${v.focusPts} ነጥቢ ${fRankAb} ተቐሚጣ ኣላ።`,
      ];
      consequences = [
        `${ft} ክሳብ ሕጂ ${v.focusGd || v.gd1} ጸብለልታ ሸቶ ሒዛ ኣላ።`,
        `ኣብ ጸብለልታ ሸቶ ድማ ${ft} ${v.focusGd || v.gd1} ብምምዝጋብ ሓያል መጥቃዕቲ ኣርእያ ኣላ።`,
        `${ft} ኣብዚ ጉዕዞ ${v.focusGd || v.gd1} ጸብለልታ ሸቶ ኣመዝጊባ ኣላ።`,
      ];
    } else if (trigger === 'NEW_LEADER') {
      hooks = [
        `${t1} ን${t2} ቀዲማ ሓዳስ መራሒት ሰሌዳ ፕሪምየር ሊግ ኮይና ኣላ።`,
        `ኣብ ሰሌዳ ፕሪምየር ሊግ ${t1} ን${t2} ቀዲማ መሪሕነት ጨቢጣ ኣላ።`,
        `${t1} ኣብ ቅድድም ዋንጫ ፕሪምየር ሊግ ን${t2} ቀዲማ ናብ ቀዳማይ ደረጃ ደዪባ ኣላ።`,
      ];
    } else {
      hooks = [
        `${t1} ን${t2} ቀዲማ ንሰሌዳ ፕሪምየር ሊግ ትመርሕ ኣላ።`,
        `ኣብ ውድድር ፕሪምየር ሊግ ${t1} ን${t2} ቀዲማ መሪሕነት ሒዛ ኣላ።`,
        `ኣብ ቅድድም ዋንጫ ፕሪምየር ሊግ ${t1} ን${t2} ቀዲማ ትመርሕ ኣላ።`,
      ];
    }

    if (!evidences) {
      evidences =
        v.gap === 0
          ? [
              `ድሕሪ ${v.played1} ጸወታታት ${t1} ${v.points1} ነጥቢ ክትእክብ ከላ፡ ${t2} ብ${v.points2} ነጥቢን ${v.gd2} ጸብለልታ ሸቶን ካልኣይቲ ኮይና ትስዕባ ኣላ።`,
              `ኣብ ${v.played1} ጸወታታት ${t1} ${v.points1} ነጥቢ ክትእክብ ከላ፡ ${t2} ብ${v.points2} ነጥቢን ${v.gd2} ጸብለልታ ሸቶን ካልኣይቲ ኮይና ትስዕባ ኣላ።`,
              `${t1} ካብ ${v.played1} ጸወታታት ${v.points1} ነጥቢ ክትእክብ ከላ፡ ${t2} ብማዕረ ${v.points2} ነጥቢን ${v.gd2} ጸብለልታ ሸቶን ካልኣይቲ ኮይና ትስዕባ ኣላ።`,
            ]
          : [
              `ድሕሪ ${v.played1} ጸወታታት ${t1} ${v.points1} ነጥቢ ክትእክብ ከላ፡ ${t2} ብ${v.gap} ነጥቢ ድሒራ ብ${v.points2} ነጥቢ ካልኣይቲ ኮይና ትስዕባ ኣላ።`,
              `ኣብ ${v.played1} ጸወታታት ${t1} ${v.points1} ነጥቢ ክትእክብ ከላ፡ ${t2} ብ${v.points2} ነጥቢ (${v.gap} ነጥቢ ድሒራ) ካልኣይቲ ኮይና ትስዕባ ኣላ።`,
              `${t1} ካብ ${v.played1} ጸወታታት ${v.points1} ነጥቢ ክትእክብ ከላ፡ ${t2} ብ${v.gap} ነጥቢ ርሒቓ ብ${v.points2} ነጥቢ ካልኣይቲ ኮይና ትስዕባ ኣላ።`,
            ];
    }

    if (!consequences) {
      consequences = v.hasHome && v.homeL === 0 && v.homeW >= 3
        ? [
            `${t1} ኣብ ሜዳኣ ናይ ዘይተሳዓርነት ጉዕዞ ብምዕቃብ ${v.homeW} ዓወት፣ ${v.homeD} ማዕረን ${v.homeL} ስዕረትን ኣለዋ።`,
            `ኣብ ሜዳኣ ${v.homeW} ዓወት፣ ${v.homeD} ማዕረን ${v.homeL} ስዕረትን ብምሓዝ ${t1} ናይ ዘይተሳዓርነት ጉዕዞ ዓቂባ ኣላ።`,
            `${t1} ኣብ ሜዳኣ ክሳብ ሕጂ ከይተሳዕረት ${v.homeW} ዓወት፣ ${v.homeD} ማዕረን ${v.homeL} ስዕረትን ኣለዋ።`,
          ]
        : v.hasHome
          ? [
              `${t1} ኣብ ሜዳኣ ${v.homeW} ዓወት፣ ${v.homeD} ማዕረን ${v.homeL} ስዕረትን ኣለዋ።`,
              `ኣብ ናይ ሜዳኣ ጸወታታት ${t1} ${v.homeW} ዓወት፣ ${v.homeD} ማዕረን ${v.homeL} ስዕረትን ኣለዋ።`,
              `ክሳብ ሕጂ ${t1} ኣብ ሜዳኣ ${v.homeW} ዓወት፣ ${v.homeD} ማዕረን ${v.homeL} ስዕረትን ኣመዝጊባ ኣላ።`,
            ]
          : [
              `${t1} ${v.gd1} ጸብለልታ ሸቶ ሒዛ ኣላ።`,
              `ኣብ ጸብለልታ ሸቶ ድማ ${t1} ${v.gd1} ሒዛ ኣላ።`,
              `${t1} ክሳብ ሕጂ ${v.gd1} ጸብለልታ ሸቶ ኣመዝጊባ ኣላ።`,
            ];
    }

    return composeThreeBlocks(seed, `PL_TABLE_DELTA:${trigger}`, hooks, evidences, consequences, { avoidSkeletonId });
  }

  if (nlg.template === 'PL_STAT_ANGLE') {
    const angle = String(v.angle || 'GOLDEN_BOOT_RACE').toUpperCase();
    const p1 = transliterateNameToTi(v.name1);
    const t1 = trClubTi(v.team1);
    const posCode = String(v.pos || '').toUpperCase();
    const pNoun =
      posCode === 'FWD'
        ? 'እዚ ኣጥቃዓይ'
        : posCode === 'DEF'
          ? 'እዚ ተኸላኻሊ'
          : posCode === 'GK'
            ? 'እዚ ሓላው ልዳት'
            : 'እዚ ተጻዋታይ';
    const fmtInt = (val) => {
      const num = Number(val);
      return Number.isFinite(num) && Math.abs(num) >= 1000 ? num.toLocaleString('en-US') : String(val ?? 0);
    };
    const fmtAst = (val) => (Number(val) === 1 ? '1 ንሸቶ እትኸውን ኩዕሶ' : `${val} ንሸቶ ዝኾና ኮዓሳሱ`);

    if (angle === 'SHARP_VS_WASTEFUL') {
      const hooks = v.isSharp
        ? [
            `ተጻዋታይ ${t1} ${p1} ኣብ ፕሪምየር ሊግ ካብቲ ከመዝግቦ ዝግብኦ ዝነበረ ሸቶታት ብ${v.absDiff} ሸቶ በሊጹ ይርከብ።`,
            `ተጻዋታይ ${t1} ${p1} ኣብ ፕሪምየር ሊግ ካብቲ ከመዝግቦ ዝግብኦ ዝነበረ ብ${v.absDiff} ሸቶ ጸብለል ኢሉ ኣሎ።`,
            `ተጻዋታይ ${t1} ${p1} ብልዑል ውጽኢታውነት ካብቲ ከመዝግቦ ዝግብኦ ዝነበረ ሸቶታት ብ${v.absDiff} በሊጹ ኣሎ።`,
          ]
        : [
            `ተጻዋታይ ${t1} ${p1} ኣብ ፕሪምየር ሊግ ካብቲ ከመዝግቦ ዝግብኦ ዝነበረ ሸቶታት ብ${v.absDiff} ሸቶ ትሒቱ ይርከብ።`,
            `ተጻዋታይ ${t1} ${p1} ኣብ ፕሪምየር ሊግ ካብቲ ከመዝግቦ ዝግብኦ ዝነበረ ብ${v.absDiff} ሸቶ ድሒሩ ኣሎ።`,
            `ተጻዋታይ ${t1} ${p1} ብዙሕ ዕድላት ፈጢሩ ካብቲ ከመዝግቦ ዝግብኦ ዝነበረ ሸቶታት ብ${v.absDiff} ትሒቱ ኣሎ።`,
          ];
      const evidences = [
        `${pNoun} ኣብዚ ወቕቲ ካብቲ ከመዝግቦ ዝግብኦ ዝነበረ ${v.xg} ሸቶታት ${v.goals} ሸቶታት ኣመዝጊቡ ኣሎ።`,
        `${pNoun} ካብቲ ከመዝግቦ ዝግብኦ ዝነበረ ${v.xg} ሸቶታት ${v.goals} ሸቶታት ኣመዝጊቡ ኣሎ።`,
        `ክሳብ ሕጂ ${pNoun} ካብቲ ከመዝግቦ ዝግብኦ ዝነበረ ${v.xg} ሸቶታት ${v.goals} ሸቶታት ኣመዝጊቡ ኣሎ።`,
      ];
      const consequences = [
        `${pNoun} ማልያ ${t1} ወድዩ ${v.minutes} ደቓይቕ ብምጽዋት ${fmtAst(v.assists)} እውን ኣበርኪቱ ኣሎ።`,
        `${pNoun} ኣብ ሜዳ ${v.minutes} ደቓይቕ ተጻዊቱ ${fmtAst(v.assists)} እውን ኣበርኪቱ ኣሎ።`,
        `ማልያ ${t1} ወድዩ ${v.minutes} ደቓይቕ ተጻዊቱ ${fmtAst(v.assists)} ብምብርካት ቀንዲ ሓይሊ ${t1} ኮይኑ ኣሎ።`,
      ];
      return composeThreeBlocks(seed, `PL_STAT_ANGLE:${angle}`, hooks, evidences, consequences, { avoidSkeletonId });
    }

    if (angle === 'HOT_FORM_WAVE') {
      const opp = v.nextOpp ? trClubTi(v.nextOpp) : '';
      const tinStr = fmtInt(v.transfersIn);
      const hooks = [
        `ተጻዋታይ ${t1} ${p1} ብ${v.form} መለክዒ ብቕዓት ኣብ ፕሪምየር ሊግ ዝለዓለ ቅልጣፈ ኣርእዩ ኣሎ።`,
        `ኣብዚ እዋን ኣብ ፕሪምየር ሊግ ተጻዋታይ ${t1} ${p1} ብ${v.form} መለክዒ ብቕዓት ይመርሕ ኣሎ።`,
        `ተጻዋታይ ${t1} ${p1} ብ${v.form} ልዑል ብቕዓት ትኹረት ተዓዘብቲ ፕሪምየር ሊግ ስሒቡ ኣሎ።`,
      ];
      const evidences = [
        `ኣብዚ ሰሙን ${tinStr} ሰዓብቲ ፋንታሲ ፕሪምየር ሊግ ን${p1} ናብ ጋንታኦም ኣእትዮምዎ ኣለዉ።`,
        `ኣብዚ ሰሙን ${tinStr} ተኸታተልቲ ፋንታሲ ፕሪምየር ሊግ ን${p1} ናብ ጋንታኦም መሪጾምዎ ኣለዉ።`,
        `${p1} ኣብዚ ሰሙን ብ${tinStr} ተኸታተልቲ ፋንታሲ ፕሪምየር ሊግ ዝለዓለ ተደላይነት ረኺቡ ኣሎ።`,
      ];
      const consequences = opp
        ? [
            `${t1} ኣብ ዝመጽእ ጸወታ ፕሪምየር ሊግ ምስ ${opp} ክትጋጠም ከላ ${p1} ${v.goals} ሸቶታትን ${fmtAst(v.assists)}ን ኣመዝጊቡ ኔሩ።`,
            `ቅድሚ ጸወታ ${t1} ምስ ${opp}፡ ${p1} ኣብዚ ወቕቲ ${v.goals} ሸቶታትን ${fmtAst(v.assists)}ን ኣመዝጊቡ ኔሩ።`,
            `${p1} ቅድሚ ጸወታ ${t1} ኣንጻር ${opp} ${v.goals} ሸቶታትን ${fmtAst(v.assists)}ን ኣበርኪቱ ኔሩ።`,
          ]
        : [
            `${p1} ኣብዚ ወቕቲ ፕሪምየር ሊግ ${v.goals} ሸቶታትን ${fmtAst(v.assists)}ን ኣመዝጊቡ ኣሎ።`,
            `ክሳብ ሕጂ ${p1} ን${t1} ${v.goals} ሸቶታትን ${fmtAst(v.assists)}ን ኣበርኪቱ ኣሎ።`,
            `ኣብዚ ወቕቲ ፕሪምየር ሊግ ${p1} ብ${v.goals} ሸቶታትን ${fmtAst(v.assists)}ን ን${t1} ይመርሕ ኣሎ።`,
          ];
      return composeThreeBlocks(seed, `PL_STAT_ANGLE:${angle}`, hooks, evidences, consequences, { avoidSkeletonId });
    }

    if (angle === 'PLAYMAKER_HUB') {
      const p2 = v.name2 ? transliterateNameToTi(v.name2) : '';
      const t2 = v.team2 ? trClubTi(v.team2) : '';
      const hooks = [
        `ተጻዋታይ ${t1} ${p1} ብ${v.assists} ንሸቶ ዝኾና ኮዓሳሱ ኣብ ፕሪምየር ሊግ ቀዳማይ ኮይኑ ኣሎ።`,
        `ኣብ ፈጠራ ዕድላት ፕሪምየር ሊግ ተጻዋታይ ${t1} ${p1} ብ${v.assists} ንሸቶ ዝኾና ኮዓሳሱ ይመርሕ ኣሎ።`,
        `ተጻዋታይ ${t1} ${p1} ብ${v.assists} ንሸቶ ዝኾና ኮዓሳሱ ሰሌዳ ኣቕረብቲ ሸቶ ፕሪምየር ሊግ ይመርሕ ኣሎ።`,
      ];
      const evidences = [
        `${pNoun} ኣብዚ ወቕቲ ${v.goals} ሸቶታትን ${v.assists} ንሸቶ ዝኾና ኮዓሳሱን ብምምዝጋብ ብጠቕላላ ኣብ ${v.goalInv} ሸቶታት ተሳቲፉ ኣሎ።`,
        `ክሳብ ሕጂ ${pNoun} ${v.goals} ሸቶታትን ${v.assists} ንሸቶ ዝኾና ኮዓሳሱን ኣመዝጊቡ ኣሎ፣ ብጠቕላላ ድማ ኣብ ${v.goalInv} ሸቶታት ተሳቲፉ ኣሎ።`,
        `${pNoun} ን${t1} ${v.goals} ሸቶታትን ${v.assists} ንሸቶ ዝኾና ኮዓሳሱን ብምብርካት ኣብ ${v.goalInv} ሸቶታት ተሳቲፉ ኣሎ።`,
      ];
      const consequences = p2
        ? [
            `ተጻዋታይ ${t2} ${p2} ድማ ብ${v.assists2} ንሸቶ ዝኾና ኮዓሳሱ ካልኣይ ኮይኑ ይስዕቦ ኣሎ።`,
            `ተጻዋታይ ${t2} ${p2} ብ${v.assists2} ንሸቶ ዝኾና ኮዓሳሱ ብቐረባ ይስዕቦ ኣሎ።`,
            `ተጻዋታይ ${t2} ${p2} ብ${v.assists2} ንሸቶ ዝኾና ኮዓሳሱ ን${p1} ብቐረባ ይከታተሎ ኣሎ።`,
          ]
        : [
            `${pNoun} ማልያ ጋንታኡ ወድዩ ኣብ ዝተጻወተለን ${v.minutes} ደቓይቕ ${v.xgi} ዝተገመተ ተሳትፎ ሸቶ ኣመዝጊቡ ኣሎ።`,
            `ኣብ ሜዳ ካብ ዝወረደለን ${v.minutes} ደቓይቕ ${pNoun} ${v.xgi} ዝተገመተ ተሳትፎ ሸቶ ኣመዝጊቡ ኣሎ።`,
            `ማልያ ጋንታኡ ወድዩ ኣብ ዝተጻወተለን ${v.minutes} ደቓይቕ ${pNoun} ${v.xgi} ዝተገመተ ተሳትፎ ሸቶ ሒዙ ኣሎ።`,
          ];
      return composeThreeBlocks(seed, `PL_STAT_ANGLE:${angle}`, hooks, evidences, consequences, { avoidSkeletonId });
    }

    if (angle === 'WALL_IN_GOAL') {
      const p2 = v.name2 ? transliterateNameToTi(v.name2) : '';
      const t2 = v.team2 ? trClubTi(v.team2) : '';
      const hooks = [
        `ሓላው ልዳት ${t1} ${p1} ኣብ ${v.cleanSheets} ጸወታታት ሸቶ ከይተመዝገቦ ኣብ ፕሪምየር ሊግ ይመርሕ ኣሎ።`,
        `ሓላው ልዳት ${t1} ${p1} ኣብ ${v.cleanSheets} ጸወታታት መርበቡ ከየድረፈ ኣብ ፕሪምየር ሊግ ቀዳማይ ኮይኑ ኣሎ።`,
        `ሓላው ልዳት ${t1} ${p1} ኣብ ${v.cleanSheets} ጸወታታት ልዳቱ ከየድረፈ ብምውዳእ ኣብ ፕሪምየር ሊግ ይመርሕ ኣሎ።`,
      ];
      const evidences = [
        `${p1} ኣብተን ዝተጻወተለን ${v.minutes} ደቓይቕ ${v.saves} ጎል ክኾና ዝግብአን ኮዓሳሱ ብምድሓን ን${t1} ሓጊዙ ኣሎ።`,
        `ኣብተን ዝተጻወተለን ${v.minutes} ደቓይቕ ${p1} ${v.saves} ጎል ክኾና ዝግብአን ኮዓሳሱ ብምድሓን ብሉጽ ብቕዓት ኣርእዩ ኣሎ።`,
        `ክሳብ ሕጂ ${p1} ኣብተን ዝተጻወተለን ${v.minutes} ደቓይቕ ${v.saves} ጎል ክኾና ዝግብአን ኮዓሳሱ ብምድሓን ን${t1} ኣድሒኑ ኣሎ።`,
      ];
      const consequences = p2
        ? [
            `ሓላው ልዳት ${t2} ${p2} ድማ ኣብ ${v.cleanSheets2} ጸወታታት ሸቶ ከይተመዝገቦ ካልኣይ ኮይኑ ይስዕቦ ኣሎ።`,
            `ሓላው ልዳት ${t2} ${p2} ኣብ ${v.cleanSheets2} ጸወታታት መርበቡ ከየድረፈ ካልኣይ ኮይኑ ይስዕቦ ኣሎ።`,
            `ሓላው ልዳት ${t2} ${p2} ድማ ኣብ ${v.cleanSheets2} ጸወታታት ልዳቱ ከየድረፈ ካልኣይ ኮይኑ ይስዕቦ ኣሎ።`,
          ]
        : [
            `ጽኑዕ ምክልኻል ${t1} ኣብዚ ወቕቲ ፕሪምየር ሊግ ቀንዲ ሓይላ ኮይኑ ኣሎ።`,
            `ብቕዓት ${p1} ን${t1} ኣብ ቅድድም ፕሪምየር ሊግ ወሳኒ ሓገዝ ኮይኑ ኣሎ።`,
            `${t1} ብብሉጽ ምድሓን ${p1} ኣብ ምክልኻል ፕሪምየር ሊግ ጸብለል ኢላ ኣላ።`,
          ];
      return composeThreeBlocks(seed, `PL_STAT_ANGLE:${angle}`, hooks, evidences, consequences, { avoidSkeletonId });
    }

    // Default: GOLDEN_BOOT_RACE
    const p2 = transliterateNameToTi(v.name2);
    const t2 = trClubTi(v.team2);
    const hooks = [
      `ተጻዋታይ ${t1} ${p1} ብ${v.goals1} ሸቶታት ሰሌዳ ፕሪምየር ሊግ ይመርሕ ኣሎ።`,
      `ኣብ ቅድድም ወርቂ ሳእኒ ፕሪምየር ሊግ ተጻዋታይ ${t1} ${p1} ብ${v.goals1} ሸቶታት ቀዳማይ ደረጃ ሒዙ ኣሎ።`,
      `ተጻዋታይ ${t1} ${p1} ኣብዚ ወቕቲ ፕሪምየር ሊግ ብ${v.goals1} ሸቶታት ኣብ ቅድሚት ይርከብ።`,
    ];
    const evidences =
      v.gap === 0
        ? [
            `ተጻዋታይ ${t2} ${p2} ብ${v.goals2} ሸቶታት ማዕረ ቀዳማይ ደረጃ ሒዙ ኣሎ።`,
            `ኣብ ጎኑ ተጻዋታይ ${t2} ${p2} ብ${v.goals2} ሸቶታት ማዕረ ተሰሊፉ ኣሎ።`,
            `ተጻዋታይ ${t2} ${p2} እውን ብ${v.goals2} ሸቶታት ን${p1} ማዕረ ኮይኑ ኣሎ።`,
          ]
        : [
            `ተጻዋታይ ${t2} ${p2} ብ${v.gap} ሸቶ ድሒሩ ብ${v.goals2} ሸቶታት ካልኣይ ኮይኑ ይስዕቦ ኣሎ።`,
            `ተጻዋታይ ${t2} ${p2} ብ${v.goals2} ሸቶታት (${v.gap} ሸቶ ድሒሩ) ካልኣይ ኮይኑ ይስዕቦ ኣሎ።`,
            `ተጻዋታይ ${t2} ${p2} ብ${v.gap} ሸቶ ርሒቑ ብ${v.goals2} ሸቶታት ካልኣይ ኮይኑ ይስዕቦ ኣሎ።`,
          ];
    const aName = v.assistName ? transliterateNameToTi(v.assistName) : '';
    const aTeam = v.assistTeam ? trClubTi(v.assistTeam) : '';
    const consequences = aName
      ? [
          `ተጻዋታይ ${aTeam} ${aName} ድማ ብ${v.assists1} ንሸቶ ዝኾና ኮዓሳሱ ቀዳማይ ኮይኑ ኣሎ።`,
          `ብወገን ንሸቶ ዝኾና ኮዓሳሱ ድማ ተጻዋታይ ${aTeam} ${aName} ብ${v.assists1} ይመርሕ ኣሎ።`,
          `ተጻዋታይ ${aTeam} ${aName} ብ${v.assists1} ንሸቶ ዝኾና ኮዓሳሱ ኣብ ቀዳማይ ደረጃ ኣሎ።`,
        ]
      : [
          `${p1} ማልያ ጋንታኡ ወድዩ ኣብ ዝተጻወተለን ${v.minutes1} ደቓይቕ ነዘን ሸቶታት ኣመዝጊቡ ኣሎ።`,
          `ኣብ ሜዳ ካብ ዝወረደለን ${v.minutes1} ደቓይቕ ${p1} ነዘን ሸቶታት ኣመዝጊቡ ኣሎ።`,
          `${p1} ማልያ ጋንታኡ ወድዩ ኣብ ዝተጻወተለን ${v.minutes1} ደቓይቕ ሓያል መጥቃዕቲ ኣርእዩ ኣሎ።`,
        ];
    return composeThreeBlocks(seed, `PL_STAT_ANGLE:${angle}`, hooks, evidences, consequences, { avoidSkeletonId });
  }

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
          `${dtLead}${h} ${v.hPoss}% ኩዕሶ ክትቆጻጸር እንከላ፡ ${v.hShots} ፈተነታት ገይራ ካብኦም ${v.hOn} ናብ ሸቶ ቀኒዖም።`,
          `${a} ብወገና ${v.aPoss}% ኩዕሶ ክትቆጻጸር እንከላ፡ ${v.aShots} ፈተነታት ገይራ ካብኦም ${v.aOn} ናብ ሸቶ ቀኒዖም።`,
        ],
        [
          `${dtLead}${h} ${v.hPoss}% ኩዕሶ ተቆጻጺራ ${v.hShots} ፈተነታት ኣካይዳ፣ ${v.hOn} ድማ ናብ ሸቶ ቀኒዖም።`,
          `${a} ድማ ${v.aPoss}% ኩዕሶ ተቆጻጺራ ካብ ${v.aShots} ፈተነታት ${v.aOn} ናብ ሸቶ ኣቕኒዓ።`,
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
        s2 = `ተጻዋታይ ${trClubTi(v.assistTeam)} ${transliterateNameToTi(v.assistName)} ድማ ብ${v.assists1} ንሸቶ ዝኾና ኮዓሳሱ ቀዳማይ ኮይኑ ኣሎ።`;
      } else if (v.playedMatches > 0) {
        s2 = `${n1} ኣብ ${v.playedMatches} ጸወታታት ${v.goals1} ሸቶታትን ${v.assists1} ንሸቶ ዝኾና ኮዓሳሱን ኣመዝጊቡ ኣሎ።`;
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
          ? `ድሕሪ ${v.played1} ጸወታታት ${t1} ${v.points1} ነጥቢ ክትእክብ ከላ፡ ${t2} ብ${v.points2} ነጥቢን ${v.gd2} ጸብለልታ ሸቶን ካልኣይቲ ኮይና ትስዕባ ኣላ።`
          : `ድሕሪ ${v.played1} ጸወታታት ${t1} ${v.points1} ነጥቢ ክትእክብ ከላ፡ ${t2} ብ${v.gap} ነጥቢ ድሒራ ብ${v.points2} ነጥቢ ካልኣይቲ ኮይና ትስዕባ ኣላ።`;
      const s2 = v.hasHome
        ? v.homeL === 0 && v.homeW >= 3
          ? `${t1} ኣብ ሜዳኣ ናይ ዘይተሳዓርነት ጉዕዞ ብምዕቃብ ${v.homeW} ዓወት፣ ${v.homeD} ማዕረን ${v.homeL} ስዕረትን ኣለዋ።`
          : `${t1} ኣብ ሜዳኣ ${v.homeW} ዓወት፣ ${v.homeD} ማዕረን ${v.homeL} ስዕረትን ኣለዋ።`
        : `${t1} ${v.gd1} ጸብለልታ ሸቶ ሒዛ ኣላ።`;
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
        s2 = `${h} ካብ ${v.homePlayed} ጸወታታት ${v.homeGd} ጸብለልታ ሸቶ ሒዛ ኣላ።`;
      }
      rendered = `${lead} ${s1} ${s2}`;
      break;
    }

    case 'FPL_INJURY_ALERT': {
      const club = trClubTi(v.team);
      const player = transliterateNameToTi(v.player);
      const opp = v.opp ? trClubTi(v.opp) : '';
      const dt = v.dateStr ? `ብ${trDateTi(v.dateStr)} ` : '';
      const lead = `ሓበሬታ ብዛዕባ ምስላፍ ${player}።`;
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
      const s3 = `${player} ብ${v.ownership}% ተኸታተልቲ ፋንታሲ ፕሪምየር ሊግ ተመሪጹ ኣሎ።`;
      rendered = `${lead} ${s1} ${s2} ${s3}`;
      break;
    }

    case 'FAV_CLUB_HT':
    case 'FAV_CLUB_FT': {
      const h = trClubTi(v.home);
      const a = trClubTi(v.away);
      const comp = trCompTi(v.compName || v.comp || 'Football');
      const hs = Number(v.homeScore);
      const as = Number(v.awayScore);
      const scorers = Array.isArray(v.scorers) ? v.scorers : [];
      const scorerChunks = scorers
        .map((s) => {
          const min = Number(s?.min);
          const rawName = String(s?.player || '').trim();
          if (!rawName) return '';
          const parts = rawName.split(/\s+/).filter(Boolean);
          const shortName = parts.length >= 2 && parts[0].length <= 2 ? parts.slice(1).join(' ') : parts[parts.length - 1] || rawName;
          const tiName = transliterateNameToTi(shortName);
          const suffix = s?.pen ? ' (P)' : s?.og ? ' (OG)' : '';
          return Number.isFinite(min) && min > 0 ? `${min}' ${tiName}${suffix}` : `${tiName}${suffix}`;
        })
        .filter(Boolean)
        .slice(0, 8);
      const scorersLine = scorerChunks.length > 0 ? ` ሸቶታት፡ ${scorerChunks.join(' · ')}።` : '';

      if (nlg.template === 'FAV_CLUB_HT') {
        const noGoals = scorerChunks.length === 0 && hs === 0 && as === 0
          ? ' ክልቲአን ጋንታታት ኣብ ቀዳማይ እብረ ሸቶ ከየመዝገባ ናብ ዕረፍቲ ኣትየን።'
          : scorersLine;
        rendered = `${comp} (ዕረፍቲ)፡ ${h} ${hs}ብ${as} ${a}።${noGoals}`;
      } else {
        let head = '';
        if (hs > as) {
          head = `${comp} (ውጽኢት)፡ ${h} ን${a} ${hs}ብ${as} ስዒራታ።`;
        } else if (as > hs) {
          head = `${comp} (ውጽኢት)፡ ${a} ኣብ ሜዳ ${h} ${as}ብ${hs} ተዓዊታ።`;
        } else {
          head = `${comp} (ውጽኢት)፡ ${h}ን ${a}ን ${hs}ብ${as} ማዕረ ወጺአን።`;
        }
        rendered = `${head}${scorersLine}`;
      }
      break;
    }

    case 'H2H_CURSE_WATCH': {
      const compTi = trCompTi(v.comp || 'PL');
      const homeTi = trClubTi(v.home);
      const awayTi = trClubTi(v.away);
      const streak = Number(v.h2h?.winlessStreak || 0);
      const yrs = Number(v.h2h?.yearsSinceLastWin || 0);
      const lastSc = String(v.h2h?.lastMeetingScore || '').replace('-', 'ብ');
      if (v.format === 'STAT_BRIEF') {
        const lines = [
          `${homeTi} ኣብ ጸወታ ${compTi} ኣንጻር ${awayTi} ንነዊሕ እዋን ዝጸንሐ ዓወት ዘይምርካብ ታሪኽ ክትሰብር ትፍትን።`,
          `• ን${streak} ተኸታተልቲ ግጥማት${yrs > 0 ? ` (${yrs} ዓመታት)` : ''} ኣብ ልዕሊ ${awayTi} ዓወት ኣይረኸበትን።`,
          `• ናይ መወዳእታ ርክብ ክልቲአን ጋንታታት${lastSc ? ` ብ${lastSc}` : ''} ተዛዚሙ ነይሩ።`,
        ].map((ln) => normalizeTigrignaCanonical(ln).text);
        return { text: lines.join('\n'), skeletonId: 'H2H_CURSE_WATCH:STAT_BRIEF', variantIndices: [0] };
      }
      const hooks = [
        `${homeTi} ኣብ ጸወታ ${compTi} ምስ ${awayTi} ክትጋጠም እንከላ፡ ን${streak} ተኸታተልቲ ጸወታታት ዝቐጸለ ዓወት ዘይምርካብ ታሪኽ ክትሰብር ትፍትን።`,
        `ኣብ መንጎ ${homeTi}ን ${awayTi}ን ዝካየድ ጸወታ ${compTi}፡ ${homeTi} ን${streak} ጸወታታት ኣብ ልዕሊ ${awayTi} ከይተዓወተት ትኣቱ ኣላ።`,
        `${homeTi} ኣንጻር ${awayTi} ኣብ ${compTi} ን${streak} ተኸታተልቲ ግጥማት ዓወት ኣይረኸበትን።`,
      ];
      const evidence = [
        yrs > 0
          ? `${homeTi} ን${yrs} ዓመታት ኣብ ልዕሊ ${awayTi} ዓወት ኣይረኸበትን${lastSc ? `፣ ናይ መወዳእታ ግጥመን ድማ ብ${lastSc} ተዛዚሙ ነይሩ` : ''}።`
          : `ኣብ ናይ ቀረባ እዋን ግጥማተን ${awayTi} ብዓብላሊ ውጽኢት ትመርሕ ኣላ${lastSc ? `፣ ናይ መወዳእታ ጸወታ ድማ ብ${lastSc} ተዛዚሙ` : ''}።`,
        `${awayTi} ኣብ ዝሓለፉ ${streak} ግጥማት ኣብ ልዕሊ ${homeTi} ኣይተሳዕረትን${yrs > 0 ? `፣ እዚ ጉዕዞ ን${yrs} ዓመታት ቀጺሉ ኣሎ` : ''}።`,
        `ታሪኽ ርክብ ክልቲአን ጋንታታት ን${awayTi} ይድግፍ${lastSc ? `፣ ኣብ ዝሓለፈ ርክበን ${lastSc} ተመዝጊቡ ነይሩ` : ''}።`,
      ];
      const consequences = [
        `እዚ ጸወታ ${homeTi} ንነዊሕ እዋን ዝጸንሐ ጽልዋ ${awayTi} ክትሰብር ወሳኒ ዕድል ይፈጥረላ።`,
        `ሎሚ ${homeTi} ዓወት እንተ ኣመዝጊባ፡ ኣብ ${compTi} ሓድሽ መንፈስ ክትረክብ እያ።`,
        `ክልቲአን ጋንታታት ኣብ ሰሌዳ ${compTi} ቦታአን ንምምሕያሽ ነዚ ጸወታ ብዓቢ ትኹረት ይጽበያኦ ኣለዋ።`,
      ];
      return composeThreeBlocks(seed, 'H2H_CURSE_WATCH', hooks, evidence, consequences, { avoidSkeletonId });
    }

    case 'KEY_ABSENCE_SHOCK': {
      const compTi = trCompTi(v.comp || 'PL');
      const clubTi = trClubTi(v.team || v.home);
      const oppTi = trClubTi(v.opponent || v.away);
      const playerTi = transliterateNameToTi(v.player || '');
      if (v.format === 'STAT_BRIEF') {
        const lines = [
          `ን${clubTi} ዓቢ ስንባደ፡ ${playerTi} ካብቲ ምስ ${oppTi} ዝካየድ ጸወታ ${compTi} ወጻኢ ኮይኑ ኣሎ።`,
          `• ጸብጻብ ጋንታ ${clubTi} ብሰንኪ መጉዳእቲ ኣብዚ ጸወታ ከም ዘይስለፍ ኣረጋጊጹ።`,
          `• ${clubTi} ኣብ ኣሰላልፋኣ ቁልፊ ለውጢ ክትገብር ተገዲዳ ኣላ።`,
        ].map((ln) => normalizeTigrignaCanonical(ln).text);
        return { text: lines.join('\n'), skeletonId: 'KEY_ABSENCE_SHOCK:STAT_BRIEF', variantIndices: [0] };
      }
      const hooks = [
        `ቅድሚ ጸወታ ${compTi} ምስ ${oppTi}፡ ኣገዳሲ ተጻዋታይ ${clubTi} ${playerTi} ብመጉዳእቲ ከም ዘይስለፍ ተረጋጊጹ።`,
        `${clubTi} ኣብ ጸወታ ${compTi} ኣንጻር ${oppTi} ብዘይ ቁልፊ ተጻዋታያ ${playerTi} ክትጻወት ተገዲዳ ኣላ።`,
        `ን${clubTi} ዓቢ ስንባደ፡ ${playerTi} ካብቲ ምስ ${oppTi} ዝካየድ ጸወታ ${compTi} ወጻኢ ኮይኑ ኣሎ።`,
      ];
      const evidence = [
        `ጸብጻብ ጋንታ ${clubTi} ከም ዝሕብሮ፡ ${playerTi} ብሰንኪ መጉዳእቲ ኣብዚ ጸወታ ክሳተፍ ኣይክእልን እዩ።`,
        `ብመሰረት ሓበሬታ ጋንታ ${clubTi}፡ ${playerTi} ገና ካብ መጉዳእቱ ስለ ዘይሓወየ ካብ ዝርዝር ተጻወትቲ ተኣልዩ ኣሎ።`,
        `${clubTi} ኣብዚ ወሳኒ ጸወታ ን${playerTi} ብዘይ ምርካባ ኣብ ኣሰላልፋኣ ለውጢ ክትገብር ተገዲዳ ኣላ።`,
      ];
      const consequences = [
        `ምትራፍ ${playerTi} ኣብ ጸወታ ኣንጻር ${oppTi} ንመስመር ${clubTi} ዓቢ ፈተና ክኸውን እዩ።`,
        `ኣሰልጣኒ ${clubTi} ቦታ ${playerTi} ዝትክእ ተጻዋታይ ክመርጽ ኣብ ቅድሚ ዓቢ ውሳነ ይርከብ።`,
        `${oppTi} ነዚ ናይ ${clubTi} ጉድለት ተጠቒማ ኣብ ${compTi} ነጥቢ ክትወስድ ክትፍትን እያ።`,
      ];
      return composeThreeBlocks(seed, 'KEY_ABSENCE_SHOCK', hooks, evidence, consequences, { avoidSkeletonId });
    }

    case 'SUPER_SUB_IMPACT': {
      const compTi = trCompTi(v.comp || 'PL');
      const homeTi = trClubTi(v.home);
      const awayTi = trClubTi(v.away);
      const scoreTi = `${v.homeScore}ብ${v.awayScore}`;
      const playerTi = transliterateNameToTi(v.player || '');
      const min = Number(v.minute || 0);
      const teamTi = trClubTi(v.team || v.home);
      const hooks = [
        `ካብ ተጠባባቒ መንበር ዝኣተወ ተጻዋታይ ${teamTi} ${playerTi} ኣብ መበል ${min} ደቒቕ ወሳኒት ሸቶ ብምምዝጋብ ጸወታ ቀዪሩ።`,
        `ኣብ ጸወታ ${compTi} ${homeTi} ምስ ${awayTi} (${scoreTi})፡ ተጠባባቒ ተጻዋታይ ${teamTi} ${playerTi} ኣብ መበል ${min} ደቒቕ ሸቶ ኣመዝጊቡ።`,
        `ተጻዋታይ ${teamTi} ${playerTi} ካብ ተጠባባቒ መንበር ኣትዩ ኣብ መበል ${min} ደቒቕ ወሳኒ ጽልዋ ኣሕዲሩ።`,
      ];
      const evidence = [
        `ኣብዚ ጸወታ ${homeTi}ን ${awayTi}ን ብ${scoreTi} ክዛዘም እንከሎ፡ ሸቶ ${playerTi} ንመልክዕ እቲ ጸወታ ቀዪራቶ።`,
        `ቅያር ኣሰልጣኒ ${teamTi} ፍረ ኣፍርዩ፣ ${playerTi} ኣብ መበል ${min} ደቒቕ ንመርበብ ብምድፋር ውጽኢት ${scoreTi} ኣረጋጊጹ።`,
        `ድሕሪ ምእታዉ ነዊሕ ከይጸንሐ ${playerTi} ኣብ መበል ${min} ደቒቕ ዘመዝገባ ሸቶ ን${teamTi} ኣገዳሲት ኮይና።`,
      ];
      const consequences = [
        `እዚ ውጽኢት ን${teamTi} ኣብ ጉዕዞ ${compTi} ዓቢ ሞራልን ኣገደስቲ ነጥብታትን ኣምጺኡላ ኣሎ።`,
        `ብቕዓት ${playerTi} ኣብ ዝመጽእ ጸወታ ${compTi} ኣብ ቀዳማይ ኣሰላልፋ ንኽኣቱ ዕድሉ ኣዕብዩዎ ኣሎ።`,
        `ድሕሪ እዚ ውጽኢት ${teamTi} ኣብ ሰሌዳ ${compTi} ኣወንታዊ ስጉምቲ ወሲዳ ኣላ።`,
      ];
      return composeThreeBlocks(seed, 'SUPER_SUB_IMPACT', hooks, evidence, consequences, { avoidSkeletonId });
    }

    case 'COSTLY_PENALTY_MISS': {
      const compTi = trCompTi(v.comp || 'PL');
      const homeTi = trClubTi(v.home);
      const awayTi = trClubTi(v.away);
      const scoreTi = `${v.homeScore}ብ${v.awayScore}`;
      const playerTi = transliterateNameToTi(v.player || '');
      const min = Number(v.minute || 0);
      const teamTi = trClubTi(v.team || v.home);
      const hooks = [
        `ኣብ ጸወታ ${compTi} ${homeTi} ምስ ${awayTi} (${scoreTi})፡ ተጻዋታይ ${teamTi} ${playerTi} ኣብ መበል ${min} ደቒቕ ፍጹም ቅላዕ ስሒቱ።`,
        `ተጻዋታይ ${teamTi} ${playerTi} ኣብ መበል ${min} ደቒቕ ዝረኸቦ ወርቃዊ ፍጹም ቅላዕ ብዘይ ምዕዋቱ ንጋንታኡ ከቢድ ዋጋ ኣኽፊሉዋ።`,
        `ኣብ መበል ${min} ደቒቕ ዝተሰሓተ ፍጹም ቅላዕ ${playerTi} ንጸወታ ${homeTi}ን ${awayTi}ን (${scoreTi}) ወሳኒ ኮይኑ።`,
      ];
      const evidence = [
        `እቲ ጸወታ ብ${scoreTi} ክዛዘም እንከሎ፡ እታ ኣብ መበል ${min} ደቒቕ ዝተሰሓተት ፍጹም ቅላዕ ንውጽኢት ክትቅይር ትኽእል ነይራ።`,
        `${teamTi} ኣብ መበል ${min} ደቒቕ ፍጹም ቅላዕ እኳ እንተ ረኸበት፡ ${playerTi} ናብ ሸቶ ክቕይራ ኣይከኣለን።`,
        `ምስሓት ፍጹም ቅላዕ ${playerTi} ን${teamTi} ኣብዚ ጸወታ ዝረኸበቶ ዝዓበየ ዕድል ኣባኺኑዎ።`,
      ];
      const consequences = [
        `ብሰንኪ እዚ ዝተሰሓተ ዕድል ${teamTi} ኣብ ሰሌዳ ${compTi} ኣገደስቲ ነጥብታት ኣጥፊኣ ኣላ።`,
        `እዚ ውጽኢት ኣብ ጉዕዞ ${teamTi} ናይ ${compTi} ከቢድ ጸቕጢ ፈጢሩ ኣሎ።`,
        `ድሕሪ እዚ ጸወታ ${teamTi} ነጥብታት ንምምላስ ኣብ ዝመጽእ ግጥም ዓወት ክትደሊ እያ።`,
      ];
      return composeThreeBlocks(seed, 'COSTLY_PENALTY_MISS', hooks, evidence, consequences, { avoidSkeletonId });
    }

    case 'DROUGHT_BROKEN': {
      const compTi = trCompTi(v.comp || 'PL');
      const teamTi = trClubTi(v.team || v.home);
      const oppTi = trClubTi(v.opponent || v.away);
      const scoreTi = `${v.homeScore}ብ${v.awayScore}`;
      const games = Number(v.droughtGames || 0);
      const hooks = [
        `${teamTi} ን${games} ተኸታተልቲ ጸወታታት ዝጸንሐ ዓወት ዘይምርካብ ጉዕዞ ኣብቂዓ ን${oppTi} ${scoreTi} ስዒራ።`,
        `ድሕሪ ${games} ጸወታታት ዓወት ዘይምርካብ፡ ${teamTi} ኣብ ${compTi} ን${oppTi} ${scoreTi} ብምስዓር ዕረፍቲ ረኺባ።`,
        `${teamTi} ኣብ ጸወታ ${compTi} ን${oppTi} ${scoreTi} ብምስዓር ን${games} ጸወታታት ዝጸንሐ ሕማቕ ጉዕዞ ሰቢራቶ።`,
      ];
      const evidence = [
        `እዛ ጋንታ ኣብ ዝሓለፉ ${games} ጸወታታት ዓወት ከይረኸበት ድሕሪ ምጽናሓ፡ ሎሚ ብ${scoreTi} ተዓዊታ ኣላ።`,
        `${teamTi} ኣንጻር ${oppTi} ዘርኣየቶ ጽኑዕ ጸወታ ነቲ ን${games} ጸወታታት ዝቐጸለ ድርቂ ዓወት ኣብቂዑዎ።`,
        `ብውጽኢት ${scoreTi} ዝተረኽበ ዓወት ን${teamTi} ድሕሪ ${games} ጸወታታት ናይ መጀመርታ ሙሉእ 3 ነጥቢ ኮይኑላ።`,
      ];
      const consequences = [
        `እዚ ዓወት ን${teamTi} ኣብ ሰሌዳ ${compTi} ሓድሽ እምነትን ጽቡቕ መንፈስን ፈጢሩላ ኣሎ።`,
        `ድሕሪ እዚ ዓቢ እፎይታ ${teamTi} ኣብ ዝመጽእ ጸወታታት ${compTi} ቦታኣ ከተመሓይሽ ትጽበ።`,
        `ደገፍቲ ${teamTi} ድሕሪ ነዊሕ ትጽቢት በዚ ናይ ${scoreTi} ዓወት ዓቢ ሓጎስ ኣስተማቒሮም ኣለዉ።`,
      ];
      return composeThreeBlocks(seed, 'DROUGHT_BROKEN', hooks, evidence, consequences, { avoidSkeletonId });
    }

    case 'LATE_DAGGER_WINNER': {
      const compTi = trCompTi(v.comp || 'PL');
      const homeTi = trClubTi(v.home);
      const awayTi = trClubTi(v.away);
      const scoreTi = `${v.homeScore}ብ${v.awayScore}`;
      const playerTi = transliterateNameToTi(v.player || '');
      const min = Number(v.minute || 0);
      const teamTi = trClubTi(v.team || v.home);
      const oppTi = homeTi === teamTi ? awayTi : homeTi;
      const droughtGames = Number(v.droughtGames || 0);
      const hasDroughtSecondary = v.secondaryAngle === 'DROUGHT_BROKEN' && droughtGames > 0;
      if (v.format === 'FLASH_2S' && !hasDroughtSecondary) {
        const text = normalizeTigrignaCanonical(
          `ኣብ መበል ${min} ደቒቕ ብሸቶ ${playerTi}፡ ${teamTi} ኣብ ጸወታ ${compTi} ን${oppTi} ${scoreTi} ስዒራ። እዚ ኣብ መወዳእታ ዝተረኽበ ዓወት ን${teamTi} ወሳኒ 3 ነጥቢ ኣረጋጊጹላ ኣሎ።`
        ).text;
        return { text, skeletonId: 'LATE_DAGGER_WINNER:FLASH_2S', variantIndices: [0] };
      }
      const hooks = [
        `ኣብ ናይ መወዳእታ ደቓይቕ ድራማ፡ ተጻዋታይ ${teamTi} ${playerTi} ኣብ መበል ${min} ደቒቕ ብዘመዝገባ ወሳኒት ሸቶ ${teamTi} ን${oppTi} ${scoreTi} ስዒራ።`,
        `${teamTi} ኣብ መበል ${min} ደቒቕ ብሸቶ ${playerTi} ኣብ ጸወታ ${compTi} ን${oppTi} ${scoreTi} ብምስዓር ድራማዊ ዓወት ኣመዝጊባ።`,
        `ኣብ መበል ${min} ደቒቕ ዝተመዝገበት ሸቶ ${playerTi} ን${teamTi} ኣብ ጸወታ ${compTi} ኣብ ልዕሊ ${oppTi} (${scoreTi}) ሙሉእ 3 ነጥቢ ኣረጋጊጻትላ።`,
      ];
      const evidence = hasDroughtSecondary
        ? [
            `እዚ ዓወት ን${teamTi} ን${droughtGames} ጸወታታት ዝጸንሐ ዓወት ዘይምርካብ ጉዕዞ ኣብቂዑዎ።`,
            `ድሕሪ ${droughtGames} ጸወታታት ዓወት ዘይምርካብ፡ ${teamTi} በዚ ድራማዊ ውጽኢት ነዊሕ ድርቂ ዓወት ሰቢራቶ።`,
            `${teamTi} ን${droughtGames} ተኸታተልቲ ጸወታታት ዝቐጸለ ሕማቕ ጉዕዞኣ በዚ ናይ መወዳእታ ዓወት ኣብቂዓቶ።`,
          ]
        : [
            `እቲ ጸወታ ብማዕረ ክዛዘም ኣብ ዝተቓረበሉ ሰዓት፡ ${playerTi} ኣብ መበል ${min} ደቒቕ ንመርበብ ደፊሩ ውጽኢት ${scoreTi} ገይሩዎ።`,
            `ኣብ ጸወታ ${homeTi}ን ${awayTi}ን፡ እታ ኣብ መበል ${min} ደቒቕ ዝተመዝገበት ሸቶ ${playerTi} ንጸወታ ኣብ መወዳእታ ወሲናቶ።`,
            `${teamTi} ክሳብ መወዳእታ ብዘይ ምሕላል ተቓሊሳ ኣብ መበል ${min} ደቒቕ ብ${playerTi} ዓወት ${scoreTi} ጨቢጣ።`,
          ];
      const consequences = [
        `እዚ ኣብ መወዳእታ ዝተረኽበ ዓወት ን${teamTi} ኣብ ሰሌዳ ${compTi} ሓድሽ መንፈስ ፈጢሩላ ኣሎ።`,
        `ድሕሪ እዚ ድራማዊ ውጽኢት ${teamTi} ኣብ ጉዕዞ ${compTi} ዓቢ ሞራል ረኺባ ኣላ።`,
        `እዚ ናይ መወዳእታ ሸቶ ኣብ ቅድድም ${compTi} ዓቢ ጽልዋ ኣሕዲሩ ኣሎ።`,
      ];
      return composeThreeBlocks(seed, 'LATE_DAGGER_WINNER', hooks, evidence, consequences, { avoidSkeletonId });
    }

    case 'SMASH_AND_GRAB': {
      const compTi = trCompTi(v.comp || 'PL');
      const homeTi = trClubTi(v.home);
      const awayTi = trClubTi(v.away);
      const scoreTi = `${v.homeScore}ብ${v.awayScore}`;
      const winPoss = Number(v.seasonRecord?.value || (v.homeScore > v.awayScore ? v.stats?.poss?.[0] : v.stats?.poss?.[1]) || 0);
      const winnerTi = v.homeScore > v.awayScore ? homeTi : awayTi;
      const loserTi = v.homeScore > v.awayScore ? awayTi : homeTi;
      const hasLowestPossRec = v.seasonRecord?.metric === 'lowestWinningPossession';
      const hooks = [
        `${winnerTi} ኣብ ጸወታ ${compTi} ብ${winPoss}% ኩዕሶ ጥራይ ተቖጻጺራ ን${loserTi} ${scoreTi} ስዒራ።`,
        `ኣብ ጸወታ ${compTi}፡ ${winnerTi} ብውሑድ ዋንነት ኩዕሶ (${winPoss}%) ን${loserTi} ${scoreTi} ብምስዓር ኣገራሚ ዓወት ኣመዝጊባ።`,
        `${winnerTi} ኣንጻር ጸቕጢ ${loserTi} ብጽንዓት ተኸላኺላ ብ${winPoss}% ኩዕሶ ጥራይ ${scoreTi} ተዓዊታ።`,
      ];
      const evidence = hasLowestPossRec
        ? [
            `እዚ ናይ ${winPoss}% ዋንነት ኩዕሶ ኣብዚ ዓመተ-ስፖርት ${compTi} ብዝተሓተ ዋንነት ኩዕሶ ዝተረኽበ ዓወት ኮይኑ ተመዝጊቡ ኣሎ።`,
            `ኣብዚ ዓመተ-ስፖርት ${compTi} ብ${winPoss}% ዋንነት ኩዕሶ ጥራይ ዝተረኽበ ዝተሓተ ዋንነት ዓወት ብምዃን ሓድሽ ክብረ-ወሰን ኣመዝጊባ።`,
            `ብመሰረት ጸብጻብ ዓመተ-ስፖርት ${compTi}፡ እዚ ናይ ${winPoss}% ዓወት ብዝተሓተ ዋንነት ኩዕሶ ዝተረኽበ ዓወት ኮይኑ ተመዝጊቡ።`,
          ]
        : [
            `${loserTi} ንጸወታ እኳ እንተ ተቖጻጸረቶ፡ ${winnerTi} ዕድላታ ብውጽኢታዊነት ተጠቒማ ${scoreTi} ኣረጋጊጻ።`,
            `ዋላ እኳ ${winnerTi} ${winPoss}% ኩዕሶ ጥራይ እንተ ሓዘት፡ ኣብ ቅድሚ ሸቶ ብዝያዳ ጽርይቲ ኮይና ${scoreTi} ተዓዊታ።`,
            `ብውጽኢት ${scoreTi} ዝተዛዘመ እዚ ጸወታ፡ ${winnerTi} ብ${winPoss}% ኩዕሶ ጥራይ ሙሉእ 3 ነጥቢ ክትወስድ ክኢላ።`,
          ];
      const consequences = [
        `እዚ ዓወት ን${winnerTi} ኣብ ሰሌዳ ${compTi} ኣገዳሲ 3 ነጥቢ ወሲኹላ ኣሎ።`,
        `ድሕሪ እዚ ውጽኢት ${winnerTi} ኣብ ጉዕዞ ${compTi} ዓቢ ሞራል ረኺባ ኣላ።`,
        `${loserTi} ድሕሪ ዝፈጠረቶ ብዙሕ ዕድላት ብዘይ ነጥቢ ምውጻኣ ከቢድ ጣዕሳ ፈጢሩላ ኣሎ።`,
      ];
      return composeThreeBlocks(seed, 'SMASH_AND_GRAB', hooks, evidence, consequences, { avoidSkeletonId });
    }

    default:
      return null;
  }

  const text = rendered ? normalizeTigrignaCanonical(rendered).text : null;
  const hash = crypto.createHash('sha256').update(seed).digest();
  return {
    text,
    skeletonId: text ? `${nlg.template}:v${hash[0] % 3}` : '',
    variantIndices: [hash[0] % 3],
  };
}

function renderDeterministicTigrigna(nlg, seedKey = '', opts = {}) {
  return renderDeterministicTigrignaWithMeta(nlg, seedKey, opts).text;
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
  renderDeterministicTigrignaWithMeta,
  renderDeterministicTigrigna,
};
