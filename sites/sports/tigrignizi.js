(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.Tigrignizi = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /**
   * Arabizi-Tigrigna (1-9) -> Ge'ez Converter (`tigrignizi.js`)
   * -----------------------------------------------------------
   * Order index: 0=1st(e), 1=2nd(u), 2=3rd(i), 3=4th(a), 4=5th(ie/ee), 5=6th(bare), 6=7th(o)
   */
  const SERIES = {
    '1': ['ጨ', 'ጩ', 'ጪ', 'ጫ', 'ጬ', 'ጭ', 'ጮ'], // ጨ
    '2': ['አ', 'ኡ', 'ኢ', 'ኣ', 'ኤ', 'እ', 'ኦ'], // ኣ/አ glottal
    '3': ['ዐ', 'ዑ', 'ዒ', 'ዓ', 'ዔ', 'ዕ', 'ዖ'], // ዐ/ዓ
    '4': ['ጸ', 'ጹ', 'ጺ', 'ጻ', 'ጼ', 'ጽ', 'ጾ'], // ጸ
    '5': ['ኸ', 'ኹ', 'ኺ', 'ኻ', 'ኼ', 'ኽ', 'ኾ'], // ኸ
    '6': ['ጠ', 'ጡ', 'ጢ', 'ጣ', 'ጤ', 'ጥ', 'ጦ'], // ጠ
    '7': ['ሐ', 'ሑ', 'ሒ', 'ሓ', 'ሔ', 'ሕ', 'ሖ'], // ሐ
    '8': ['ቐ', 'ቑ', 'ቒ', 'ቓ', 'ቔ', 'ቕ', 'ቖ'], // ቐ
    '9': ['ቀ', 'ቁ', 'ቂ', 'ቃ', 'ቄ', 'ቅ', 'ቆ'], // ቀ
    sh: ['ሸ', 'ሹ', 'ሺ', 'ሻ', 'ሼ', 'ሽ', 'ሾ'],
    ch: ['ቸ', 'ቹ', 'ቺ', 'ቻ', 'ቼ', 'ች', 'ቾ'],
    ny: ['ኘ', 'ኙ', 'ኚ', 'ኛ', 'ኜ', 'ኝ', 'ኞ'],
    zh: ['ዠ', 'ዡ', 'ዢ', 'ዣ', 'ዤ', 'ዥ', 'ዦ'],
    gw: ['ጐ', 'ጕ', 'ጒ', 'ጓ', 'ጔ', 'ጕ', 'ጐ'],
    kw: ['ኰ', 'ኵ', 'ኲ', 'ኳ', 'ኴ', 'ኵ', 'ኰ'],
    '9w': ['ቈ', 'ቍ', 'ቊ', 'ቋ', 'ቌ', 'ቍ', 'ቈ'],
    '8w': ['ቘ', 'ቝ', 'ቚ', 'ቛ', 'ቜ', 'ቝ', 'ቘ'],
    '5w': ['ዀ', 'ዅ', 'ዂ', 'ዃ', 'ዄ', 'ዅ', 'ዀ'],
    hw: ['ኈ', 'ኍ', 'ኊ', 'ኋ', 'ኌ', 'ኍ', 'ኈ'],
    h: ['ሀ', 'ሁ', 'ሂ', 'ሃ', 'ሄ', 'ህ', 'ሆ'],
    l: ['ለ', 'ሉ', 'ሊ', 'ላ', 'ሌ', 'ል', 'ሎ'],
    m: ['መ', 'ሙ', 'ሚ', 'ማ', 'ሜ', 'ም', 'ሞ'],
    r: ['ረ', 'ሩ', 'ሪ', 'ራ', 'ሬ', 'ር', 'ሮ'],
    s: ['ሰ', 'ሱ', 'ሲ', 'ሳ', 'ሴ', 'ስ', 'ሶ'],
    b: ['በ', 'ቡ', 'ቢ', 'ባ', 'ቤ', 'ብ', 'ቦ'],
    v: ['ቨ', 'ቩ', 'ቪ', 'ቫ', 'ቬ', 'ቭ', 'ቮ'],
    t: ['ተ', 'ቱ', 'ቲ', 'ታ', 'ቴ', 'ት', 'ቶ'],
    n: ['ነ', 'ኑ', 'ኒ', 'ና', 'ኔ', 'ን', 'ኖ'],
    k: ['ከ', 'ኩ', 'ኪ', 'ካ', 'ኬ', 'ክ', 'ኮ'],
    w: ['ወ', 'ዉ', 'ዊ', 'ዋ', 'ዌ', 'ው', 'ዎ'],
    z: ['ዘ', 'ዙ', 'ዚ', 'ዛ', 'ዜ', 'ዝ', 'ዞ'],
    y: ['የ', 'ዩ', 'ዪ', 'ያ', 'ዬ', 'ይ', 'ዮ'],
    d: ['ደ', 'ዱ', 'ዲ', 'ዳ', 'ዴ', 'ድ', 'ዶ'],
    j: ['ጀ', 'ጁ', 'ጂ', 'ጃ', 'ጄ', 'ጅ', 'ጆ'],
    g: ['ገ', 'ጉ', 'ጊ', 'ጋ', 'ጌ', 'ግ', 'ጎ'],
    f: ['ፈ', 'ፉ', 'ፊ', 'ፋ', 'ፌ', 'ፍ', 'ፎ'],
    p: ['ፐ', 'ፑ', 'ፒ', 'ፓ', 'ፔ', 'ፕ', 'ፖ'],
  };

  function collapseDoubledConsonants(word) {
    return word.replace(/([bcdfghjklmnpqrstvwxyz])\1+/gi, '$1');
  }

  function convertWord(rawWord) {
    // Leave standalone numbers (e.g., 2026, 15, 3-0) or tokens with no letters untouched
    if (!/[a-zA-Z]/.test(rawWord)) return rawWord;

    const w = collapseDoubledConsonants(rawWord.toLowerCase());
    let out = '';
    let i = 0;

    while (i < w.length) {
      const ch = w[i];

      // Literal 0 stays 0
      if (ch === '0') {
        out += '0';
        i++;
        continue;
      }

      // Check digraphs first
      const two = w.slice(i, i + 2);
      let cons = '';
      if (SERIES[two]) {
        cons = two;
        i += 2;
      } else if (SERIES[ch]) {
        cons = ch;
        i += 1;
      }

      if (cons) {
        const nextTwo = w.slice(i, i + 2);
        const nextOne = w[i] || '';
        const afterNext = w[i + 1] || '';

        if (nextTwo === 'ie' || nextTwo === 'ee') {
          out += SERIES[cons][4];
          i += 2;
        } else if (nextTwo === 'ii') {
          out += SERIES[cons][2];
          i += 2;
        } else if (nextOne === 'e') {
          out += SERIES[cons][0];
          i += 1;
        } else if (nextOne === 'u') {
          out += SERIES[cons][1];
          i += 1;
        } else if (nextOne === 'i') {
          out += SERIES[cons][2];
          i += 1;
        } else if (nextOne === 'a') {
          out += SERIES[cons][3];
          i += 1;
        } else if (nextOne === 'o') {
          out += SERIES[cons][6];
          i += 1;
        } else {
          out += SERIES[cons][5];
        }
        continue;
      }

      // Standalone vowel (word-initial or vowel hiatus -> glottal series '2')
      const nextTwo = w.slice(i, i + 2);
      if (nextTwo === 'ie' || nextTwo === 'ee') {
        out += SERIES['2'][4];
        i += 2;
      } else if (ch === 'e') {
        out += SERIES['2'][0];
        i++;
      } else if (ch === 'u') {
        out += SERIES['2'][1];
        i++;
      } else if (ch === 'i') {
        out += SERIES['2'][2];
        i++;
      } else if (ch === 'a') {
        out += SERIES['2'][3];
        i++;
      } else if (ch === 'o') {
        out += SERIES['2'][6];
        i++;
      } else {
        out += ch;
        i++;
      }
    }

    return out;
  }

  function tigrigniziToGeez(input) {
    const s = String(input || '');
    if (!s) return '';
    return s.replace(/[A-Za-z0-9]+/g, (tok) => convertWord(tok));
  }

  return { tigrigniziToGeez, SERIES };
});
