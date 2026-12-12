// Browser Fallback Engine for ቃል ህነጽ Web App (tigrigna-heritage-hub.web.app/scramble)
// On Android APK, native window.ScrambleEngine is already injected and this script exits immediately.
(function (global) {
  'use strict';
  if (global.ScrambleEngine && typeof global.ScrambleEngine.getStatsJson === 'function') return;

  let puzzles = [];
  let statsObj = null;
  let byWord = new Map();

  function fnv1a(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function pickFrom(list, count, rng, exclSet = new Set()) {
    const pool = list.length ? list : puzzles;
    if (!pool.length) return [];
    const out = [];
    const used = new Set(exclSet);
    for (let k = 0; k < count; k++) {
      let chosen = null;
      for (let attempt = 0; attempt < 12; attempt++) {
        const idx = Math.floor(rng() * pool.length);
        const cand = pool[idx];
        if (!used.has(cand.id) || attempt === 11) {
          chosen = cand;
          break;
        }
      }
      if (chosen) {
        used.add(chosen.id);
        out.push(chosen);
      }
    }
    return out;
  }

  function installEngine(data) {
    statsObj = data.stats || { version: '4.2.0-web', categories: [] };
    puzzles = (data.puzzles || []).map((r, i) => ({
      id: r[0] || i + 1,
      deck: r[1],
      word: r[2],
      flen: r[3],
      prompt: r[4],
      badge: r[5],
      detail: r[6],
      pos: r[7],
      diff: r[8],
      tiHintable: r[9] === 1,
    }));
    byWord = new Map(puzzles.map((p) => [p.word, p]));

    global.ScrambleEngine = {
      __isWeb: true,
      getStatsJson: () => JSON.stringify(statsObj),
      nextRoundFilteredJson: (deck, lenFilter, diffFilter, tiOnly, count, exclCsv) => {
        const excl = new Set(String(exclCsv || '').split(',').map((x) => Number(x)).filter(Boolean));
        let list = puzzles.filter((p) => {
          if (deck && deck !== 'all' && p.deck !== deck) return false;
          if (lenFilter === 7 ? p.flen < 7 : lenFilter > 0 && p.flen !== lenFilter) return false;
          if (diffFilter > 0 && p.diff !== diffFilter) return false;
          if (tiOnly === 1 && !p.tiHintable) return false;
          return true;
        });
        if (!list.length && deck && deck !== 'all') list = puzzles.filter((p) => p.deck === deck);
        return JSON.stringify(pickFrom(list, count || 5, Math.random, excl));
      },
      levelRoundJson: (levelNum) => {
        const lv = Math.max(1, Math.min(500, Number(levelNum) || 1));
        const list = puzzles.filter((p) => {
          if (lv <= 50) return p.diff === 1 && (p.flen === 3 || p.flen === 4);
          if (lv <= 100) return p.diff === 1 && (p.flen === 4 || p.flen === 5);
          if (lv <= 150) return ['animals', 'plants', 'food'].includes(p.deck);
          if (lv <= 200) return ['home_gear', 'body_med', 'people_law'].includes(p.deck);
          if (lv <= 250) return ['geo_space', 'arts_sport', 'loanwords'].includes(p.deck);
          if (lv <= 300) return p.diff === 2 && (p.flen === 3 || p.flen === 4);
          if (lv <= 350) return p.diff === 2 && p.flen === 5;
          if (lv <= 400) return p.diff === 3 && (p.flen === 4 || p.flen === 5);
          if (lv <= 450) return p.flen === 6;
          return p.flen >= 7;
        });
        const rng = mulberry32(fnv1a(`QH-LEVEL-V4-${lv}`));
        return JSON.stringify(pickFrom(list, 5, rng).map((x) => ({ ...x, levelNum: lv })));
      },
      dailyRoundJson: (dateKey) => {
        const rng = mulberry32(fnv1a(`QH-DAILY-${dateKey}`));
        const slots = [
          puzzles.filter((p) => p.diff === 1 && p.flen === 3),
          puzzles.filter((p) => p.diff === 1 && p.flen === 4),
          puzzles.filter((p) => p.diff === 2 && p.flen === 4),
          puzzles.filter((p) => p.flen === 5),
          puzzles.filter((p) => p.flen >= 6),
        ];
        const used = new Set();
        const out = [];
        for (const sl of slots) {
          const picked = pickFrom(sl, 1, rng, used)[0];
          if (picked) { used.add(picked.id); out.push(picked); }
        }
        return JSON.stringify(out);
      },
      wordOfTheDayJson: (dateKey) => {
        const rng = mulberry32(fnv1a(`QH-WOTD-${dateKey}`));
        const list = puzzles.filter((p) => p.diff <= 2 && (p.flen === 4 || p.flen === 5));
        return JSON.stringify(pickFrom(list, 1, rng)[0] || {});
      },
      getByWordJson: (w) => JSON.stringify(byWord.get(String(w || '').trim()) || {}),
      searchPuzzlesJson: (q, lim) => {
        const ql = String(q || '').trim().toLowerCase();
        if (!ql) return '[]';
        const hits = puzzles.filter((p) => p.prompt.toLowerCase().includes(ql) || p.word.includes(ql)).slice(0, lim || 25);
        return JSON.stringify(hits);
      },
      shareText: (title, text) => {
        if (global.LeonShareText) {
          global.LeonShareText({ title, text });
          return;
        }
        if (navigator.share) navigator.share({ title, text }).catch(() => {});
        else navigator.clipboard?.writeText(text).catch(() => {});
      },
    };
  }

  global.__leonWebEngineReady = fetch('./data/web_puzzles.json')
    .then((r) => r.json())
    .then((data) => { installEngine(data); return true; })
    .catch(() => false);
})(window);
