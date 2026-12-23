'use strict';

/**
 * Part 14: Fact-First News Pipeline (Shadow Mode) (`functions/fact-first-news.js`)
 * -------------------------------------------------------------------------------
 * Zero-Latin Tigrigna rendering from validated structured frames:
 *   - People: canonical people table + Part 5 transliteration rules (never raw Latin)
 *   - Amounts: qualifier + number + scale + currency (e.g. "ልዕሊ 1,000 ፓውንድ")
 *   - Durations: number word + unit (e.g. "ሰለስተ ሰሙናት")
 *   - Controlled vocabularies for body, offence, penalty, injury, status, change, role, topic, outlet
 *   - Unknown vocabulary -> hold (never fall back to English)
 *   - G8 + fact-lock run inside `runFactFirstShadow` BEFORE calling the G7 judge
 */

const { stripPromoTails, shouldRejectSource, checkFinalScriptAndDialect } = require('./publishing-guards');
const { callGeminiJson, runMeaningCheck, resolveNewestGeminiFlashModel } = require('./meaning-check');
const { trClubTi } = require('./tigrigna-nlg-templates');
const { resolvePersonTi } = require('./people-resolver');

const STORY_TYPES = Object.freeze([
  'TRANSFER', 'INJURY', 'MANAGER_CHANGE', 'CONTRACT', 'DISCIPLINE',
  'STATEMENT', 'TEAM_NEWS', 'RECORD', 'AWARD', 'OTHER',
]);

const REQUIRED_FIELDS_BY_TYPE = Object.freeze({
  TRANSFER: ['player', 'to_club', 'status', 'reported_by'],
  INJURY: ['player', 'club', 'status'],
  MANAGER_CHANGE: ['coach', 'club', 'change'],
  CONTRACT: ['player', 'club', 'status'],
  DISCIPLINE: ['who', 'body', 'offence', 'penalty'],
  STATEMENT: ['speaker', 'role', 'topic', 'paraphrase_en'],
  TEAM_NEWS: ['club'],
  RECORD: ['who', 'record'],
  AWARD: ['who', 'award'],
  OTHER: [],
});

const NICKNAME_REWRITES = [
  [/\bLos\s+Blancos\b/gi, 'Real Madrid'],
  [/\bBlaugrana\b/gi, 'Barcelona'],
  [/\bRossoneri\b/gi, 'AC Milan'],
  [/\bNerazzurri\b/gi, 'Inter Milan'],
  [/\bBianconeri\b/gi, 'Juventus'],
  [/\bGiallorossi\b/gi, 'Roma'],
  [/\bGunners\b/gi, 'Arsenal'],
  [/\bRed\s+Devils\b/gi, 'Manchester United'],
  [/\bToffees\b/gi, 'Everton'],
  [/\bHammers\b/gi, 'West Ham'],
  [/\bSpurs\b/gi, 'Tottenham'],
  [/\bCity\s+winger\b/gi, 'Manchester City winger'],
  [/\bCity\s+boss\b/gi, 'Manchester City manager'],
];

const HEDGE_WORDS_RE =
  /\b(?:could|might|may|reportedly|rumou?r(?:s|ed)?|linked\s+with|in\s+talks|is\s+set\s+to|expected\s+to|according\s+to|considering|eyeing|weighing\s+up|sources?\s+say)\b/i;

const OUTLET_TI = Object.freeze({
  espn: 'ኢኤስፒኤን',
  bbc: 'ቢቢሲ',
  'bbc sport': 'ቢቢሲ ስፖርት',
  'sky sports': 'ስካይ ስፖርትስ',
  'the guardian': 'ዘ ጋርድያን',
  'the athletic': 'ዘ ኣትለቲክ',
  marca: 'ማርካ',
  'football italia': 'ፉትቦል ኢጣልያ',
  uefa: 'ዩኤፋ',
  reuters: 'ሮይተርስ',
  independent: 'ዘ ኢንዲፐንደንት',
  'the independent': 'ዘ ኢንዲፐንደንት',
  telegraph: 'ዘ ተለግራፍ',
});

// Widened controlled vocabularies (Part 16.2 — unknown values still hold)
const VOCAB_TI = Object.freeze({
  body: {
    court: 'ቤት ፍርዲ', league: 'ሊግ', 'premier league': 'ፕሪምየር ሊግ', 'la liga': 'ላ ሊጋ', 'serie a': 'ሰሪ ኣ',
    fa: 'ማሕበር ኩዕሶ እግሪ', uefa: 'ዩኤፋ', fifa: 'ፊፋ', caf: 'ካፍ', club: 'ክለብ', federation: 'ፈደረሽን',
    panel: 'ኮሚቴ ዲሲፕሊን', tribunal: 'ቤት ፍርዲ ስፖርት', cas: 'ቤት ፍርዲ ስፖርት ዓለም',
  },
  offence: {
    speeding: 'ብልዑል ፍጥነት ምዝዋር', 'red card': 'ቀይሕ ካርድ', 'violent conduct': 'ዓመጻዊ ተግባር',
    dissent: 'ተቓውሞ', 'betting breach': 'ጥሕሰት ሕጊ ውርርድ', 'foul play': 'ሕማቕ ጸወታ',
    'serious foul play': 'ከቢድ ጥሕሰት ጸወታ', 'abusive language': 'ጸርፊ', 'match fixing': 'ምጭብርባር ጸወታ',
    doping: 'ጥሕሰት ሕጊ ጸረ-ዶፒንግ', 'financial breach': 'ጥሕሰት ፋይናንሳዊ ሕጊ', 'unsporting conduct': 'ዘይስፖርታዊ ባህሪ',
    'pitch invasion': 'ናብ ሜዳ ምእታው', 'late tackle': 'ሕማቕ ምትሓዝ',
  },
  penalty: {
    fine: 'መቕጻዕቲ ገንዘብ', ban: 'እገዳ', suspension: 'እገዳ ጸወታ', warning: 'መጠንቀቕታ',
    'points deduction': 'ምጉዳል ነጥቢ', 'touchline ban': 'እገዳ ካብ መስመር ሜዳ', 'stadium ban': 'እገዳ ስታድዩም',
    reprimand: 'ወቐሳ',
  },
  injury: {
    hamstring: 'መጉዳእቲ ጭዋዳ ሕቘ እግሪ', knee: 'መጉዳእቲ ብርኪ', ankle: 'መጉዳእቲ ዓንኲር',
    calf: 'መጉዳእቲ ጭዋዳ እግሪ', groin: 'መጉዳእቲ ጭዋዳ', acl: 'ከቢድ መጉዳእቲ ብርኪ',
    mcl: 'መጉዳእቲ ጅማት ብርኪ', muscle: 'መጉዳእቲ ጭዋዳ', shoulder: 'መጉዳእቲ መንኩብ',
    back: 'መጉዳእቲ ሕቘ', thigh: 'መጉዳእቲ ሰለፍ', foot: 'መጉዳእቲ እግሪ',
    achilles: 'መጉዳእቲ ጅማት ዓንኲር', concussion: 'መጉዳእቲ ርእሲ', hip: 'መጉዳእቲ መቐመጫ',
    rib: 'መጉዳእቲ መሰንገለ', wrist: 'መጉዳእቲ ኢድ', knock: 'ቀሊል መጉዳእቲ', illness: 'ሕማም',
    surgery: 'መጥባሕቲ',
  },
  role: {
    manager: 'ኣሰልጣኒ', coach: 'ኣሰልጣኒ', 'head coach': 'ዋና ኣሰልጣኒ', 'interim manager': 'ግዝያዊ ኣሰልጣኒ',
    captain: 'ሓለቓ ጋንታ', player: 'ተጻዋታይ', president: 'ፕረዚደንት', director: 'ዳይሬክተር',
    'sporting director': 'ዳይሬክተር ስፖርት', chairman: 'ኣቦ መንበር', owner: 'ዋና ክለብ', goalkeeper: 'ሓላው ማዕጾ',
  },
  topic: {
    injuries: 'ኩነታት መጉዳእቲ ተጻወትቲ', transfers: 'ምስግጋር ተጻወትቲ', match: 'ዝመጽእ ጸወታ',
    title: 'ቅድድም ዋንጫ', form: 'ኩነታት ጋንታ', contract: 'ሓድሽ ውዕል', future: 'መጻኢኡ',
    relegation: 'ምውራድ ሊግ', refereeing: 'ዳይነት ጸወታ', squad: 'ኩነታት ጋንታ',
  },
});

const NUMBER_WORDS_TI = Object.freeze({
  one: 'ሓደ', two: 'ክልተ', three: 'ሰለስተ', four: 'ኣርባዕተ', five: 'ሓሙሽተ',
  six: 'ሽዱሽተ', seven: 'ሸውዓተ', eight: 'ሸሞንተ', nine: 'ትሽዓተ', ten: 'ዓሰርተ',
});

function normKey(s) {
  return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
}

function resolveOutletTi(outlet) {
  const k = normKey(outlet);
  if (!k) return '';
  return OUTLET_TI[k] || '';
}

function parseAmountTi(raw) {
  const s = String(raw || '').trim();
  if (!s) return { ok: true, text: '' };
  let qual = '';
  if (/^(?:more\s+than|over)\b/i.test(s)) qual = 'ልዕሊ ';
  else if (/^(?:under|less\s+than)\b/i.test(s)) qual = 'ትሕቲ ';
  else if (/^(?:about|around|approx)/i.test(s)) qual = 'ኣስታት ';
  else if (/^up\s+to\b/i.test(s)) qual = 'ክሳብ ';

  const m = s.match(/([£€$])?\s*(\d[\d,.]*)\s*(m|million|k|thousand)?\s*(pounds?|euros?|dollars?)?/i);
  if (!m) return { ok: false, reason: `unparsed_amount:${s}` };
  const sym = m[1] || '';
  const num = m[2];
  const scaleRaw = (m[3] || '').toLowerCase();
  const currRaw = (m[4] || '').toLowerCase();

  let scale = '';
  if (scaleRaw === 'm' || scaleRaw === 'million') scale = ' ሚልዮን';
  else if (scaleRaw === 'k' || scaleRaw === 'thousand') scale = ' ሽሕ';

  let curr = '';
  if (sym === '£' || currRaw.startsWith('pound')) curr = ' ፓውንድ';
  else if (sym === '€' || currRaw.startsWith('euro')) curr = ' ዩሮ';
  else if (sym === '$' || currRaw.startsWith('dollar')) curr = ' ዶላር';

  return { ok: true, text: `${qual}${num}${scale}${curr}`.trim() };
}

function parseDurationTi(raw) {
  const s = String(raw || '').trim();
  if (!s) return { ok: true, text: '' };
  const m = s.match(/(\d+|one|two|three|four|five|six|seven|eight|nine|ten)\s+(days?|weeks?|months?)/i);
  if (!m) return { ok: false, reason: `unparsed_duration:${s}` };
  const numRaw = m[1].toLowerCase();
  const numTi = NUMBER_WORDS_TI[numRaw] || numRaw;
  const unitRaw = m[2].toLowerCase();
  const isPlural = unitRaw.endsWith('s') || (numRaw !== '1' && numRaw !== 'one');
  let unitTi = '';
  if (unitRaw.startsWith('day')) unitTi = isPlural ? 'መዓልታት' : 'መዓልቲ';
  else if (unitRaw.startsWith('week')) unitTi = isPlural ? 'ሰሙናት' : 'ሰሙን';
  else if (unitRaw.startsWith('month')) unitTi = isPlural ? 'ኣዋርሕ' : 'ወርሒ';
  return { ok: true, text: `${numTi} ${unitTi}` };
}

function renderStatementParaphraseTi(paraphraseEn, clubTi) {
  const s = String(paraphraseEn || '').trim();
  // Detect common structured statement patterns deterministically
  const retMatch = s.match(/^([A-Za-zÀ-ÿ\s'-]+?)\s+is\s+(?:close\s+to\s+a\s+return|returning\s+soon|back\s+in\s+training)/i);
  if (retMatch) {
    const pTi = resolvePersonTi(retMatch[1].trim());
    if (pTi) return `${pTi} ናብ ሜዳ ንምምላስ ቀሪቡ ከም ዘሎ`;
  }
  if (/ready\s+for|fit\s+to\s+play/i.test(s) && clubTi) {
    return `${clubTi} ንዝመጽእ ጸወታ ድሉውቲ ከም ዝኾነት`;
  }
  return '';
}

function resolveExtractConfig(env = process.env) {
  const provider = String(env.EXTRACT_PROVIDER || 'gemini').trim().toLowerCase();
  const apiKey = String(env.EXTRACT_API_KEY || env.BT_API_KEY || '').trim();
  const model = String(env.EXTRACT_MODEL || '').trim();
  const dailyUsdCap = Math.max(0.05, Number(env.EXTRACT_DAILY_USD_CAP) || 1.0);
  const shadowEnabled = String(env.FACT_FIRST_SHADOW || 'true').trim().toLowerCase() !== 'false';
  return { provider, apiKey, model, dailyUsdCap, shadowEnabled, configured: Boolean(apiKey) };
}

function cleanEnglishForExtraction(enTitle = '', enSnippet = '') {
  const stripped = stripPromoTails(enSnippet).text;
  let combined = `${String(enTitle || '').trim()}. ${stripped}`.replace(/\s+/g, ' ').trim();
  for (const [re, rep] of NICKNAME_REWRITES) {
    combined = combined.replace(re, rep);
  }
  return combined;
}

function normalizeForEvidenceMatch(s) {
  return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9£€$%.\s-]/g, ' ').replace(/\s+/g, ' ').trim();
}

function validateFactFrame(frame, cleanedEnText) {
  const errors = [];
  if (!frame || typeof frame !== 'object') return { valid: false, errors: ['missing_frame'] };
  const type = String(frame.type || 'OTHER').trim().toUpperCase();
  if (!STORY_TYPES.includes(type)) errors.push(`unknown_type:${type}`);
  if (type === 'OTHER') return { valid: false, errors: ['type_other_skipped'] };

  const g2 = shouldRejectSource({ title: cleanedEnText, snippet: '', url: frame.source_url || '', checkThin: false });
  if (g2.reject) errors.push(`g2_blocked:${g2.reason}`);

  for (const f of REQUIRED_FIELDS_BY_TYPE[type] || []) {
    if (frame[f] === undefined || frame[f] === null || String(frame[f]).trim() === '') {
      errors.push(`missing_required:${f}`);
    }
  }

  const certainty = String(frame.certainty || '').trim().toLowerCase();
  if (!['confirmed', 'reported', 'rumour'].includes(certainty)) {
    errors.push(`invalid_certainty:${certainty}`);
  } else if (certainty === 'confirmed' && HEDGE_WORDS_RE.test(cleanedEnText)) {
    errors.push('certainty_upgraded_over_hedge');
  }

  const normSrc = normalizeForEvidenceMatch(cleanedEnText);
  if (frame.evidence && typeof frame.evidence === 'object') {
    for (const [k, quote] of Object.entries(frame.evidence)) {
      const qNorm = normalizeForEvidenceMatch(quote);
      if (qNorm.length >= 4 && !normSrc.includes(qNorm)) {
        errors.push(`evidence_not_in_source:${k}`);
      }
    }
  }

  return { valid: errors.length === 0, errors };
}

function buildFrameDedupeKey(frame) {
  const type = String(frame?.type || 'OTHER').toUpperCase();
  const mainEntity = normKey(frame?.player || frame?.coach || frame?.who || frame?.speaker || frame?.club || '').replace(/[^a-z0-9]/g, '');
  const club = normKey(frame?.to_club || frame?.club || '').replace(/[^a-z0-9]/g, '');
  return `${type}:${mainEntity}:${club}`;
}

function pickVariant(variants, seedStr) {
  let h = 0;
  for (let i = 0; i < seedStr.length; i++) h = (h * 31 + seedStr.charCodeAt(i)) >>> 0;
  return variants[h % variants.length];
}

/**
 * Part 14.5: Zero-Latin Tigrigna renderer from validated frame.
 * Returns `{ ok: true, text }` or `{ ok: false, reason }` (holds on any unknown vocab/person).
 */
function renderFactFrameToTigrigna(frame, { variantIndex = null } = {}) {
  const type = String(frame?.type || 'OTHER').toUpperCase();
  const certainty = String(frame?.certainty || 'reported').toLowerCase();
  const outletTi = resolveOutletTi(frame?.source_outlet || frame?.reported_by || '');
  const hedge = certainty === 'confirmed' ? '' : outletTi ? `ብመሰረት ጸብጻብ ${outletTi}፡ ` : 'ብመሰረት ጸብጻባት፡ ';
  const seed = buildFrameDedupeKey(frame);

  if (type === 'DISCIPLINE') {
    const whoTi = resolvePersonTi(frame.who);
    const clubTi = frame.club ? trClubTi(frame.club) : '';
    const bodyTi = VOCAB_TI.body[normKey(frame.body)];
    const offTi = VOCAB_TI.offence[normKey(frame.offence)];
    const penTi = VOCAB_TI.penalty[normKey(frame.penalty)];
    const amt = parseAmountTi(frame.amount);
    if (!whoTi) return { ok: false, reason: `unknown_person:${frame.who}` };
    if (!bodyTi) return { ok: false, reason: `unknown_body:${frame.body}` };
    if (!offTi) return { ok: false, reason: `unknown_offence:${frame.offence}` };
    if (!penTi) return { ok: false, reason: `unknown_penalty:${frame.penalty}` };
    if (!amt.ok) return { ok: false, reason: amt.reason };
    const clubPart = clubTi ? `ተጻዋታይ ${clubTi} ` : '';
    const amtPart = amt.text ? ` ${amt.text}` : '';
    const variants = [
      `${hedge}${clubPart}${whoTi} ብሰንኪ ${offTi} ብ${bodyTi}${amtPart} ${penTi} ተቐጺዑ።`,
      `${hedge}${bodyTi} ን${clubPart}${whoTi} ብሰንኪ ${offTi}${amtPart} ${penTi} በይኑሉ ኣሎ።`,
      `${hedge}${clubPart}${whoTi} ብ${offTi} ተኸሲሱ ብ${bodyTi}${amtPart} ${penTi} ተበይኑዎ ኣሎ።`,
      `${hedge}ኣብ ልዕሊ ${clubPart}${whoTi} ብሰንኪ ${offTi} ብ${bodyTi}${amtPart} ${penTi} ተነቢሩ ኣሎ።`,
    ];
    return { ok: true, text: variantIndex !== null ? variants[variantIndex % variants.length] : pickVariant(variants, seed) };
  }

  if (type === 'TRANSFER') {
    const pTi = resolvePersonTi(frame.player);
    const toTi = trClubTi(frame.to_club);
    const fromTi = frame.from_club ? trClubTi(frame.from_club) : '';
    const amt = parseAmountTi(frame.fee);
    const st = normKey(frame.status);
    if (!pTi) return { ok: false, reason: `unknown_person:${frame.player}` };
    if (!toTi || /[A-Za-z]/.test(toTi)) return { ok: false, reason: `unknown_club:${frame.to_club}` };
    if (!amt.ok) return { ok: false, reason: amt.reason };
    const fromPart = fromTi && !/[A-Za-z]/.test(fromTi) ? ` ካብ ${fromTi}` : '';
    const feePart = amt.text ? ` ብ${amt.text}` : '';
    const byStatus = {
      confirmed: [
        `${toTi} ን${pTi}${fromPart}${feePart} ብወግዒ ኣፈሪማቶ ኣላ።`,
        `${pTi}${fromPart} ናብ ${toTi}${feePart} ብወግዒ ተሰጋጊሩ ኣሎ።`,
        `${toTi} ንምስግጋር ${pTi}${feePart} ብወግዒ ዛዚማቶ ኣላ።`,
        `ብወግዒ፡ ${toTi} ን${pTi}${fromPart}${feePart} ኣፈሪማ።`,
      ],
      agreed: [
        `${hedge}${toTi} ን${pTi}${fromPart}${feePart} ንምፍራም ስምምዕ በጺሓ ኣላ።`,
        `${hedge}ምስግጋር ${pTi}${fromPart} ናብ ${toTi}${feePart} ኣብ ስምምዕ በጺሑ ኣሎ።`,
        `${hedge}${toTi} ን${pTi}${feePart} ንምምጻእ ምሉእ ስምምዕ ገይራ ኣላ።`,
        `${hedge}${pTi}${fromPart} ናብ ${toTi}${feePart} ንምስግጋር ተሰማሚዑ ኣሎ።`,
      ],
      talks: [
        `${hedge}${toTi} ን${pTi}${fromPart}${feePart} ንምፍራም ኣብ ዘተ ትርከብ ኣላ።`,
        `${hedge}ኣብ መንጎ ${toTi}ን ን${pTi} ንምፍራም ዘተ ይካየድ ኣሎ።`,
        `${hedge}${toTi} ምስ ${fromTi || 'ወከልቲ'} ብዛዕባ ${pTi} ኣብ ዝርርብ ኣላ።`,
        `${hedge}ን${pTi} ናብ ${toTi} ንምስግጋር ዘተታት ቀጺሉ ኣሎ።`,
      ],
      interest: [
        `${hedge}${toTi} ን${pTi}${fromPart} ንምፍራም ተገዳስነት ተርኢ ኣላ።`,
        `${hedge}${pTi}${fromPart} ኣብ ዝርዝር ዕላማ ${toTi} ኣትዩ ኣሎ።`,
        `${hedge}${toTi} ንኩነታት ${pTi} ብቐረባ ትከታተሎ ኣላ።`,
        `${hedge}${toTi} ን${pTi} ንምምጻእ ድሌት ኣለዋ።`,
      ],
      rumour: [
        `${hedge}${toTi} ን${pTi}${fromPart} ክትፍርም ከም እትኽእል ይግለጽ ኣሎ።`,
        `${hedge}${pTi}${fromPart} ምስ ${toTi} ተተሓሒዙ ይጥቀስ ኣሎ።`,
        `${hedge}${toTi} ን${pTi} ንምስግጋር ትሓስብ ከም ዘላ ይግለጽ።`,
        `${hedge}ወረ ምስግጋር ${pTi} ናብ ${toTi} ይዝርጋሕ ኣሎ።`,
      ],
    };
    const variants = byStatus[st];
    if (!variants) return { ok: false, reason: `unknown_transfer_status:${frame.status}` };
    return { ok: true, text: variantIndex !== null ? variants[variantIndex % variants.length] : pickVariant(variants, seed) };
  }

  if (type === 'INJURY') {
    const pTi = resolvePersonTi(frame.player);
    const clubTi = trClubTi(frame.club);
    const injTi = frame.injury ? VOCAB_TI.injury[normKey(frame.injury)] : 'መጉዳእቲ';
    const dur = parseDurationTi(frame.expected_out);
    const st = normKey(frame.status);
    if (!pTi) return { ok: false, reason: `unknown_person:${frame.player}` };
    if (!clubTi || /[A-Za-z]/.test(clubTi)) return { ok: false, reason: `unknown_club:${frame.club}` };
    if (frame.injury && !injTi) return { ok: false, reason: `unknown_injury:${frame.injury}` };
    if (!dur.ok) return { ok: false, reason: dur.reason };
    const durPart = dur.text ? ` ን${dur.text}` : '';
    const byStatus = {
      out: [
        `${hedge}ተጻዋታይ ${clubTi} ${pTi} ብሰንኪ ${injTi}${durPart} ካብ ሜዳ ክርሕቕ እዩ።`,
        `${hedge}${pTi} ብ${injTi}${durPart} ን${clubTi} ከገልግል ኣይክእልን እዩ።`,
        `${hedge}${clubTi} ንተጻዋታያ ${pTi} ብሰንኪ ${injTi}${durPart} ክትስእኖ እያ።`,
        `${hedge}ብሰንኪ ${injTi} ተጻዋታይ ${clubTi} ${pTi}${durPart} ካብ ጸወታ ወጻኢ ኮይኑ ኣሎ።`,
      ],
      doubt: [
        `${hedge}ተጻዋታይ ${clubTi} ${pTi} ብሰንኪ ${injTi} ኣብ ዝመጽእ ጸወታ ምስታፉ ኣብ ጥርጣረ ኣሎ።`,
        `${hedge}${pTi} ብ${injTi} ን${clubTi} ክጻወት ዘለዎ ዕድል ኣብ ጥርጣረ ይርከብ።`,
        `${hedge}${clubTi} ንኩነታት ${injTi} ናይ ${pTi} ትከታተሎ ኣላ።`,
        `${hedge}ምስታፍ ${pTi} ምስ ${clubTi} ብሰንኪ ${injTi} ኣይተረጋገጸን።`,
      ],
      returning: [
        `${hedge}ተጻዋታይ ${clubTi} ${pTi} ካብ ${injTi} ሓውዩ ናብ ሜዳ ንምምላስ ቀሪቡ ኣሎ።`,
        `${hedge}${pTi} ካብ ${injTi} ድሕሪ ምሕዋዩ ናብ ልምምድ ${clubTi} ተመሊሱ ኣሎ።`,
        `${hedge}ን${clubTi} ጽቡቕ ዜና፡ ${pTi} ካብ ${injTi} ሓውዩ ይምለስ ኣሎ።`,
        `${hedge}${pTi} ካብ ${injTi} ተፈዊሱ ን${clubTi} ድሉው ይኸውን ኣሎ።`,
      ],
    };
    const variants = byStatus[st];
    if (!variants) return { ok: false, reason: `unknown_injury_status:${frame.status}` };
    return { ok: true, text: variantIndex !== null ? variants[variantIndex % variants.length] : pickVariant(variants, seed) };
  }

  if (type === 'MANAGER_CHANGE') {
    const cTi = resolvePersonTi(frame.coach);
    const clubTi = trClubTi(frame.club);
    const ch = normKey(frame.change);
    if (!cTi) return { ok: false, reason: `unknown_person:${frame.coach}` };
    if (!clubTi || /[A-Za-z]/.test(clubTi)) return { ok: false, reason: `unknown_club:${frame.club}` };
    const byChange = {
      appointed: [
        `${hedge}${clubTi} ን${cTi} ሓድሽ ኣሰልጣኒኣ ገይራ ሰምያቶ ኣላ።`,
        `${hedge}${cTi} ሓድሽ ኣሰልጣኒ ${clubTi} ኮይኑ ተመዚዙ ኣሎ።`,
        `${hedge}${clubTi} ን${cTi} መሪሕነት ጋንታኣ ኣረኪባቶ ኣላ።`,
        `${hedge}ብወግዒ፡ ${cTi} ኣሰልጣኒ ${clubTi} ኮይኑ ተሰምዩ ኣሎ።`,
      ],
      interim: [
        `${hedge}${clubTi} ን${cTi} ግዝያዊ ኣሰልጣኒኣ ገይራ ሰምያቶ ኣላ።`,
        `${hedge}${cTi} ግዝያዊ ኣሰልጣኒ ${clubTi} ኮይኑ ተመዚዙ ኣሎ።`,
        `${hedge}${clubTi} ን${cTi} ብግዝያውነት መሪሕነት ጋንታኣ ሂባቶ ኣላ።`,
        `${hedge}ብግዝያውነት፡ ${cTi} ን${clubTi} ክመርሕ ተመዚዙ ኣሎ።`,
      ],
      sacked: [
        `${hedge}${clubTi} ንኣሰልጣኒኣ ${cTi} ካብ ስርሑ ኣሰናቢታቶ ኣላ።`,
        `${hedge}${cTi} ካብ ሓላፍነት ኣሰልጣኒ ${clubTi} ተኣልዩ ኣሎ።`,
        `${hedge}${clubTi} ምስ ኣሰልጣኒኣ ${cTi} ተፈላልያ ኣላ።`,
        `${hedge}ሓላፍነት ${cTi} ኣብ ${clubTi} ብስንብታ ተዛዚሙ ኣሎ።`,
      ],
      resigned: [
        `${hedge}ኣሰልጣኒ ${clubTi} ${cTi} ካብ መዝነቱ ብፍቓዱ ወሪዱ ኣሎ።`,
        `${hedge}${cTi} ካብ ኣሰልጣንነት ${clubTi} ስርሑ ገዲፉ ኣሎ።`,
        `${hedge}${cTi} ን${clubTi} ገዲፉ ካብ መዝነቱ ተኣልዩ ኣሎ።`,
        `${hedge}ኣሰልጣኒ ${cTi} ካብ ${clubTi} ከም ዝወረደ ኣፍሊጡ ኣሎ።`,
      ],
      left: [
        `${hedge}ኣሰልጣኒ ${clubTi} ${cTi} ካብታ ክለብ ተፈልዩ ኣሎ።`,
        `${hedge}${cTi} ጉዕዞኡ ምስ ${clubTi} ዛዚሙ ኣሎ።`,
        `${hedge}${clubTi}ን ${cTi}ን ብስምምዕ ተፈላልዮም ኣለዉ።`,
        `${hedge}${cTi} ካብ ${clubTi} ወጺኡ ኣሎ።`,
      ],
    };
    const variants = byChange[ch];
    if (!variants) return { ok: false, reason: `unknown_manager_change:${frame.change}` };
    return { ok: true, text: variantIndex !== null ? variants[variantIndex % variants.length] : pickVariant(variants, seed) };
  }

  if (type === 'CONTRACT') {
    const pTi = resolvePersonTi(frame.player);
    const clubTi = trClubTi(frame.club);
    const st = normKey(frame.status);
    if (!pTi) return { ok: false, reason: `unknown_person:${frame.player}` };
    if (!clubTi || /[A-Za-z]/.test(clubTi)) return { ok: false, reason: `unknown_club:${frame.club}` };
    const untilPart = frame.until && /^\d{4}$/.test(String(frame.until).trim()) ? ` ክሳብ ${frame.until}` : '';
    const byStatus = {
      signed: [
        `${hedge}ተጻዋታይ ${clubTi} ${pTi} ምስ ጋንታኡ${untilPart} ሓድሽ ውዕል ፈሪሙ ኣሎ።`,
        `${hedge}${clubTi} ንውዕል ${pTi}${untilPart} ኣናዊሓቶ ኣላ።`,
        `${hedge}${pTi} ኣብ ${clubTi}${untilPart} ዝጸንሓሉ ሓድሽ ውዕል ፈሪሙ።`,
        `${hedge}ብወግዒ፡ ${pTi} ምስ ${clubTi}${untilPart} ተሓዲሱ ኣሎ።`,
      ],
      offered: [
        `${hedge}${clubTi} ን${pTi}${untilPart} ሓድሽ ውዕል ኣቕሪባትሉ ኣላ።`,
        `${hedge}ን${pTi} ካብ ${clubTi} ሓድሽ ሕቶ ውዕል ቀሪቡሉ ኣሎ።`,
        `${hedge}${clubTi} ን${pTi} ንምዕቃብ ሓድሽ ውዕል ኣቕሪባ።`,
        `${hedge}${pTi} ካብ ${clubTi} ሓድሽ ውዕል ተቐቢሉ ኣሎ።`,
      ],
      talks: [
        `${hedge}${clubTi}ን ${pTi}ን ብዛዕባ ሓድሽ ውዕል ኣብ ዘተ ይርከቡ ኣለዉ።`,
        `${hedge}ምስ ${pTi} ውዕል ንምሕዳስ ${clubTi} ዘተ ጀሚራ ኣላ።`,
        `${hedge}${pTi} ምስ ${clubTi} ኣብ ዝርርብ ሓድሽ ውዕል ኣሎ።`,
        `${hedge}ዘተ ሓድሽ ውዕል ${pTi} ኣብ ${clubTi} ቀጺሉ ኣሎ።`,
      ],
    };
    const variants = byStatus[st];
    if (!variants) return { ok: false, reason: `unknown_contract_status:${frame.status}` };
    return { ok: true, text: variantIndex !== null ? variants[variantIndex % variants.length] : pickVariant(variants, seed) };
  }

  if (type === 'STATEMENT') {
    const spTi = resolvePersonTi(frame.speaker);
    const roleTi = VOCAB_TI.role[normKey(frame.role)];
    const topicTi = VOCAB_TI.topic[normKey(frame.topic)];
    const clubTi = frame.club ? trClubTi(frame.club) : '';
    const paraTi = renderStatementParaphraseTi(frame.paraphrase_en, clubTi);
    if (!spTi) return { ok: false, reason: `unknown_person:${frame.speaker}` };
    if (!roleTi) return { ok: false, reason: `unknown_role:${frame.role}` };
    if (!topicTi) return { ok: false, reason: `unknown_topic:${frame.topic}` };
    if (!paraTi) return { ok: false, reason: `unmapped_statement_paraphrase` };
    const clubPart = clubTi && !/[A-Za-z]/.test(clubTi) ? ` ${clubTi}` : '';
    const variants = [
      `${roleTi}${clubPart} ${spTi} ብዛዕባ ${topicTi} ኣብ ዝሃቦ መግለጺ፡ ${paraTi} ገሊጹ።`,
      `${spTi} (${roleTi}${clubPart}) ብዛዕባ ${topicTi} ክዛረብ ከሎ ${paraTi} ኣፍሊጡ።`,
      `${roleTi}${clubPart} ${spTi} ${paraTi} ብምግላጽ ብዛዕባ ${topicTi} ሓቢሩ።`,
      `ብዛዕባ ${topicTi}፡ ${roleTi}${clubPart} ${spTi} ${paraTi} ገሊጹ ኣሎ።`,
    ];
    return { ok: true, text: variantIndex !== null ? variants[variantIndex % variants.length] : pickVariant(variants, seed) };
  }

  if (type === 'TEAM_NEWS') {
    const clubTi = trClubTi(frame.club);
    if (!clubTi || /[A-Za-z]/.test(clubTi)) return { ok: false, reason: `unknown_club:${frame.club}` };
    const oppTi = frame.opponent ? trClubTi(frame.opponent) : '';
    const oppPart = oppTi && !/[A-Za-z]/.test(oppTi) ? ` ኣንጻር ${oppTi}` : '';
    const variants = [
      `${clubTi} ቅድሚ ጸወታኣ${oppPart} ሓድሽ ዜና ጋንታኣ ኣፍሊጣ ኣላ።`,
      `ዜና ጋንታ ${clubTi} ቅድሚ ግጥም${oppPart} ተገሊጹ ኣሎ።`,
      `${clubTi} ንጸወታ${oppPart} ዝምልከት ኩነታት ተጻወትታ ሓቢራ ኣላ።`,
      `ቅድሚ ጸወታ${oppPart}፡ ${clubTi} ኩነታት ጋንታኣ ኣፍሊጣ።`,
    ];
    return { ok: true, text: variantIndex !== null ? variants[variantIndex % variants.length] : pickVariant(variants, seed) };
  }

  return { ok: false, reason: `unsupported_type:${type}` };
}

function buildExtractionPrompt(cleanedEnText, { sourceOutlet = '', sourceUrl = '', publishedAt = '' } = {}) {
  return [
    'Extract ONLY facts explicitly stated in the English sports brief below into strict JSON.',
    'NEVER infer or fill fields from general knowledge. Include an "evidence" object mapping each extracted field to its exact verbatim quote from the brief.',
    `Allowed "type": ${STORY_TYPES.join(', ')}.`,
    'Allowed "certainty": "confirmed", "reported", "rumour". If any hedge word appears ("could", "reportedly", "in talks", "according to"), NEVER use "confirmed".',
    `Metadata: source_outlet="${sourceOutlet}", source_url="${sourceUrl}", published_at="${publishedAt}".`,
    '',
    `Brief:\n${cleanedEnText}`,
  ].join('\n');
}

async function runFactFirstShadow(
  { enTitle = '', enSnippet = '', sourceOutlet = '', sourceUrl = '', publishedAt = '' } = {},
  { env = process.env, fetchImpl = fetch } = {}
) {
  const cfg = resolveExtractConfig(env);
  const cleanedEn = cleanEnglishForExtraction(enTitle, enSnippet);
  if (!cfg.configured) {
    return { status: 'skipped', reason: 'missing_extract_api_key', cleanedEn, frame: null, tiText: '', btVerdict: null };
  }

  const modelUsed = cfg.model || (await resolveNewestGeminiFlashModel(cfg.apiKey, { fetchImpl }));
  const prompt = buildExtractionPrompt(cleanedEn, { sourceOutlet, sourceUrl, publishedAt });
  const frame = await callGeminiJson({ apiKey: cfg.apiKey, model: modelUsed, prompt, fetchImpl });
  frame.source_outlet = frame.source_outlet || sourceOutlet;
  frame.source_url = frame.source_url || sourceUrl;
  frame.published_at = frame.published_at || publishedAt;

  const val = validateFactFrame(frame, cleanedEn);
  if (!val.valid) {
    return { status: 'held', reason: val.errors.join(','), modelUsed, cleanedEn, frame, tiText: '', btVerdict: null };
  }

  const rendered = renderFactFrameToTigrigna(frame);
  if (!rendered.ok || !rendered.text) {
    return { status: 'held', reason: rendered.reason || 'render_failed', modelUsed, cleanedEn, frame, tiText: '', btVerdict: null };
  }

  // Item 3e: Run G8 (zero-Latin + dialect) BEFORE calling the G7 judge
  const g8 = checkFinalScriptAndDialect(rendered.text);
  if (!g8.passed || /[A-Za-z]/.test(rendered.text)) {
    return { status: 'held', reason: `g8_before_judge:${g8.reason || 'latin_leak'}`, modelUsed, cleanedEn, frame, tiText: rendered.text, btVerdict: null };
  }

  const btVerdict = await runMeaningCheck(cleanedEn, rendered.text, { env, fetchImpl });
  return {
    status: btVerdict.verdict === 'pass' ? 'would_publish' : 'held',
    reason: btVerdict.verdict === 'pass' ? '' : `g7:${btVerdict.reason || btVerdict.verdict}`,
    modelUsed,
    cleanedEn,
    frame,
    dedupeKey: buildFrameDedupeKey(frame),
    tiText: rendered.text,
    btVerdict,
  };
}

function buildCleanFactsPrompt(cleanedEnText, { sourceOutlet = '' } = {}) {
  return [
    'Distill the English football news item below into 1 to 3 short, crystal-clear, strictly factual English sentences ready for literal translation into Tigrigna.',
    'Rules:',
    '- Preserve EVERY club name, player name, manager name, competition, and number verbatim (expand nicknames like "Los Blancos" -> "Real Madrid", "City" -> "Manchester City").',
    '- Preserve hedging accurately ("could", "reportedly", "in talks") — NEVER upgrade rumours to confirmed facts.',
    '- Strip clickbait, rhetorical questions, editorial fluff, URL slugs, and app promos.',
    '- NEVER add any fact, club, player, or number not explicitly present in the input.',
    `Source outlet: "${sourceOutlet}".`,
    'Return ONLY valid JSON: {"clean_sentences":["Sentence 1.","Sentence 2."]}',
    '',
    `Input:\n${cleanedEnText}`,
  ].join('\n');
}

async function extractCleanEnglishFactsForTranslation(
  { enTitle = '', enSnippet = '', sourceOutlet = '' } = {},
  { env = process.env, fetchImpl = fetch, timeoutMs = 20000 } = {}
) {
  const cfg = resolveExtractConfig(env);
  const cleanedEn = cleanEnglishForExtraction(enTitle, enSnippet);
  if (!cfg.configured) {
    return { ok: false, reason: 'missing_extract_api_key', sentences: [], cleanedEn, modelUsed: '' };
  }
  const modelUsed = cfg.model || (await resolveNewestGeminiFlashModel(cfg.apiKey, { fetchImpl }));
  const prompt = buildCleanFactsPrompt(cleanedEn, { sourceOutlet });
  const raw = await callGeminiJson({ apiKey: cfg.apiKey, model: modelUsed, prompt, fetchImpl, timeoutMs });
  const sentences = Array.isArray(raw?.clean_sentences)
    ? raw.clean_sentences.map((s) => String(s || '').replace(/\s+/g, ' ').trim()).filter((s) => s.length >= 12).slice(0, 3)
    : [];
  if (sentences.length === 0) {
    return { ok: false, reason: 'empty_clean_sentences', sentences: [], cleanedEn, modelUsed };
  }
  return { ok: true, reason: '', sentences, cleanedEn, modelUsed };
}

module.exports = {
  STORY_TYPES,
  REQUIRED_FIELDS_BY_TYPE,
  resolveExtractConfig,
  cleanEnglishForExtraction,
  validateFactFrame,
  buildFrameDedupeKey,
  renderFactFrameToTigrigna,
  extractCleanEnglishFactsForTranslation,
  runFactFirstShadow,
};
