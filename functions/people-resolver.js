'use strict';

/**
 * Unified People Name Resolver & Part 5 Phonetic Transliterator (`functions/people-resolver.js`)
 * ----------------------------------------------------------------------------------------------
 * Resolution order (GUARDRAILS.md Rule 5 + Part 16.2):
 *   1. `config/overrides_ti.json` (Nebyu's explicit overrides always win)
 *   2. `config/people_ti.json` (seeded from entities_ti.json + API-Football + TheSportsDB)
 *   3. `config/entities_ti.json` (players + managers)
 *   4. Deterministic Part 5 phonetic Latin -> Ge'ez transliterator (auto-saved to people_ti.json
 *      and logged to config/decisions_log.jsonl so the first spelling chosen is permanent).
 */

const fs = require('node:fs');
const path = require('node:path');

const ROOT_DIR = path.join(__dirname, '..');
const OVERRIDES_PATH = path.join(ROOT_DIR, 'config', 'overrides_ti.json');
const PEOPLE_PATH = path.join(ROOT_DIR, 'config', 'people_ti.json');
const ENTITIES_PATH = path.join(ROOT_DIR, 'config', 'entities_ti.json');
const DECISIONS_LOG_PATH = path.join(ROOT_DIR, 'config', 'decisions_log.jsonl');

// 7-order Ge'ez syllabary: [e(1), u(2), i(3), a(4), ie(5), bare(6), o(7)]
const FIDEL_BASE = Object.freeze({
  h: ['ሀ', 'ሁ', 'ሂ', 'ሃ', 'ሄ', 'ህ', 'ሆ'],
  l: ['ለ', 'ሉ', 'ሊ', 'ላ', 'ሌ', 'ል', 'ሎ'],
  m: ['መ', 'ሙ', 'ሚ', 'ማ', 'ሜ', 'ም', 'ሞ'],
  r: ['ረ', 'ሩ', 'ሪ', 'ራ', 'ሬ', 'ር', 'ሮ'],
  s: ['ሰ', 'ሱ', 'ሲ', 'ሳ', 'ሴ', 'ስ', 'ሶ'],
  sh: ['ሸ', 'ሹ', 'ሺ', 'ሻ', 'ሼ', 'ሽ', 'ሾ'],
  q: ['ቀ', 'ቁ', 'ቂ', 'ቃ', 'ቄ', 'ቅ', 'ቆ'],
  b: ['በ', 'ቡ', 'ቢ', 'ባ', 'ቤ', 'ብ', 'ቦ'],
  v: ['ቨ', 'ቩ', 'ቪ', 'ቫ', 'ቬ', 'ቭ', 'ቮ'],
  t: ['ተ', 'ቱ', 'ቲ', 'ታ', 'ቴ', 'ት', 'ቶ'],
  ch: ['ቸ', 'ቹ', 'ቺ', 'ቻ', 'ቼ', 'ች', 'ቾ'],
  n: ['ነ', 'ኑ', 'ኒ', 'ና', 'ኔ', 'ን', 'ኖ'],
  ny: ['ኘ', 'ኙ', 'ኚ', 'ኛ', 'ኜ', 'ኝ', 'ኞ'],
  k: ['ከ', 'ኩ', 'ኪ', 'ካ', 'ኬ', 'ክ', 'ኮ'],
  kh: ['ኸ', 'ኹ', 'ኺ', 'ኻ', 'ኼ', 'ኽ', 'ኾ'],
  w: ['ወ', 'ዉ', 'ዊ', 'ዋ', 'ዌ', 'ው', 'ዎ'],
  z: ['ዘ', 'ዙ', 'ዚ', 'ዛ', 'ዜ', 'ዝ', 'ዞ'],
  zh: ['ዠ', 'ዡ', 'ዢ', 'ዣ', 'ዤ', 'ዥ', 'ዦ'],
  y: ['የ', 'ዩ', 'ዪ', 'ያ', 'ዬ', 'ይ', 'ዮ'],
  d: ['ደ', 'ዱ', 'ዲ', 'ዳ', 'ዴ', 'ድ', 'ዶ'],
  j: ['ጀ', 'ጁ', 'ጂ', 'ጃ', 'ጄ', 'ጅ', 'ጆ'],
  g: ['ገ', 'ጉ', 'ጊ', 'ጋ', 'ጌ', 'ግ', 'ጎ'],
  ts: ['ጸ', 'ጹ', 'ጺ', 'ጻ', 'ጼ', 'ጽ', 'ጾ'],
  f: ['ፈ', 'ፉ', 'ፊ', 'ፋ', 'ፌ', 'ፍ', 'ፎ'],
  p: ['ፐ', 'ፑ', 'ፒ', 'ፓ', 'ፔ', 'ፕ', 'ፖ'],
});

const VOWEL_STAND = Object.freeze({ e: 'ኤ', u: 'ኡ', i: 'ኢ', a: 'ኣ', o: 'ኦ' });

function normPersonKey(s) {
  return String(s || '')
    .replace(/ø/g, 'o')
    .replace(/Ø/g, 'O')
    .replace(/ł/g, 'l')
    .replace(/Ł/g, 'L')
    .replace(/ß/g, 'ss')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s'-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function transliterateWordToGeez(rawWord) {
  let w = normPersonKey(rawWord).replace(/['-]/g, '');
  if (!w) return '';
  if (/^\d+$/.test(w)) return w;

  // Common phonetic pre-normalizations (Part 5 principles)
  w = w
    .replace(/oe/g, 'o')
    .replace(/ae/g, 'e')
    .replace(/ue/g, 'u')
    .replace(/ph/g, 'f')
    .replace(/ck/g, 'k')
    .replace(/qu/g, 'kw')
    .replace(/x/g, 'ks')
    .replace(/gn/g, 'ny')
    .replace(/dj/g, 'j')
    .replace(/dz/g, 'z')
    .replace(/th/g, 't')
    .replace(/gh/g, 'g')
    .replace(/c(?=[eiy])/g, 's')
    .replace(/c/g, 'k')
    .replace(/(.)\1+/g, '$1');

  let out = '';
  let i = 0;
  while (i < w.length) {
    // Check 2-letter consonant digraphs first
    const two = w.slice(i, i + 2);
    let cons = '';
    if (FIDEL_BASE[two]) {
      cons = two;
      i += 2;
    } else if (FIDEL_BASE[w[i]]) {
      cons = w[i];
      i += 1;
    } else if (VOWEL_STAND[w[i]]) {
      out += VOWEL_STAND[w[i]];
      i += 1;
      continue;
    } else {
      i += 1;
      continue;
    }

    const next = w[i] || '';
    const next2 = w.slice(i, i + 2);
    let orderIdx = 5; // bare 6th order (ሳድስ)
    if (next2 === 'ee' || next2 === 'ie' || next2 === 'ei') {
      orderIdx = 4; // 5th order
      i += 2;
    } else if (next === 'e') {
      orderIdx = 0; // 1st order
      i += 1;
    } else if (next === 'u') {
      orderIdx = 1; // 2nd order
      i += 1;
    } else if (next === 'i') {
      orderIdx = 2; // 3rd order
      i += 1;
    } else if (next === 'a') {
      orderIdx = 3; // 4th order
      i += 1;
    } else if (next === 'o') {
      orderIdx = 6; // 7th order
      i += 1;
    } else if (next === 'y' && i + 1 === w.length) {
      orderIdx = 2; // trailing -y -> -i
      i += 1;
    }
    out += FIDEL_BASE[cons][orderIdx];
  }
  return out;
}

function transliterateNameToGeez(rawName) {
  const words = String(rawName || '')
    .trim()
    .split(/[\s-]+/)
    .filter(Boolean);
  if (!words.length) return '';
  const converted = words.map(transliterateWordToGeez).filter(Boolean);
  const joined = converted.join(' ').trim();
  if (!joined || /[A-Za-z]/.test(joined)) return '';
  return joined;
}

let _cache = null;

function loadResolverMaps() {
  if (_cache) return _cache;
  const overrides = new Map();
  const people = new Map();

  // 1. Seed from entities_ti.json (players + managers)
  try {
    if (fs.existsSync(ENTITIES_PATH)) {
      const ent = JSON.parse(fs.readFileSync(ENTITIES_PATH, 'utf8'));
      for (const section of ['players', 'managers']) {
        const obj = ent[section] || {};
        for (const [k, v] of Object.entries(obj)) {
          if (typeof v === 'string' && v.trim() && !/[A-Za-z]/.test(v)) {
            people.set(normPersonKey(k), v.trim());
          }
        }
      }
    }
  } catch {}

  // 2. Load config/people_ti.json (overrides entities_ti if present)
  try {
    if (fs.existsSync(PEOPLE_PATH)) {
      const p = JSON.parse(fs.readFileSync(PEOPLE_PATH, 'utf8'));
      const mapObj = p.people || p;
      for (const [k, v] of Object.entries(mapObj)) {
        if (typeof v === 'string' && v.trim() && !/[A-Za-z]/.test(v)) {
          people.set(normPersonKey(k), v.trim());
        }
      }
    }
  } catch {}

  // 3. Load config/overrides_ti.json (Nebyu's overrides always win)
  try {
    if (fs.existsSync(OVERRIDES_PATH)) {
      const ov = JSON.parse(fs.readFileSync(OVERRIDES_PATH, 'utf8'));
      const mapObj = ov.overrides || {};
      for (const [k, v] of Object.entries(mapObj)) {
        if (typeof v === 'string' && v.trim() && !/[A-Za-z]/.test(v)) {
          overrides.set(normPersonKey(k), v.trim());
        }
      }
    }
  } catch {}

  _cache = { overrides, people };
  return _cache;
}

function resolvePersonTi(rawName, { persistUnseen = false, logDecision = false } = {}) {
  const k = normPersonKey(rawName);
  if (!k) return '';
  const { overrides, people } = loadResolverMaps();

  if (overrides.has(k)) return overrides.get(k);
  if (people.has(k)) return people.get(k);

  // Check surname-only match for single-word lookups (e.g. "Saka" -> "ሳካ" or full name)
  const parts = k.split(/\s+/);
  if (parts.length === 1) {
    for (const [pk, pv] of people.entries()) {
      if (pk.endsWith(` ${k}`)) {
        const pvParts = pv.split(/\s+/);
        return pvParts[pvParts.length - 1];
      }
    }
  }

  // Unseen name: transliterate automatically with Part 5 rules
  const translit = transliterateNameToGeez(rawName);
  if (!translit || /[A-Za-z]/.test(translit)) return '';

  people.set(k, translit);
  if (persistUnseen) {
    try {
      const existing = fs.existsSync(PEOPLE_PATH) ? JSON.parse(fs.readFileSync(PEOPLE_PATH, 'utf8')) : { people: {} };
      if (!existing.people) existing.people = {};
      if (!existing.people[k]) {
        existing.people[k] = translit;
        fs.writeFileSync(PEOPLE_PATH, JSON.stringify(existing, null, 2) + '\n', 'utf8');
      }
    } catch {}
  }
  if (logDecision) {
    try {
      const entry = JSON.stringify({
        ts: new Date().toISOString(),
        category: 'person_transliteration',
        en: rawName,
        ti: translit,
        rule: 'Part 16.2 / Part 5 phonetic transliteration',
      });
      fs.appendFileSync(DECISIONS_LOG_PATH, `${entry}\n`, 'utf8');
    } catch {}
  }
  return translit;
}

module.exports = {
  normPersonKey,
  transliterateNameToGeez,
  resolvePersonTi,
  loadResolverMaps,
};
