'use strict';

/**
 * Fiska Sport (`ፊስካ ስፖርት`) Broadcast-Grade Post-Match Stat Card PNG Renderer
 * ----------------------------------------------------------------------------
 * Layers crisp 1080x1350 SVG match graphics directly over `functions/assets/stadium-bg.(jpg|jpeg|png)`
 * via `@resvg/resvg-js` + bundled Noto Sans & Noto Sans Ethiopic TTF fonts ($0 GPU).
 */

const fs = require('fs');
const path = require('path');
const { Resvg } = require('@resvg/resvg-js');
const { trClubTi, trCompTi } = require('./tigrigna-nlg-templates');

const ASSETS_DIR = path.resolve(__dirname, 'assets');
const FONTS_DIR = path.resolve(__dirname, 'assets/fonts');
const TMP_DIR = path.resolve(__dirname, '../tmp');
const CREST_CACHE = new Map();

let CACHED_STADIUM_BG = null;
function loadStadiumBackdrop({ verbose = false } = {}) {
  if (CACHED_STADIUM_BG !== null) {
    if (verbose && CACHED_STADIUM_BG.filename) {
      console.log(`[card] stadium backdrop loaded: ${CACHED_STADIUM_BG.filename} (${CACHED_STADIUM_BG.kb} KB)`);
    } else if (verbose) {
      console.warn('[card] WARNING: stadium backdrop NOT found!');
    }
    return CACHED_STADIUM_BG;
  }

  const candidates = [
    path.join(ASSETS_DIR, 'stadium-bg.jpg'),
    path.join(ASSETS_DIR, 'stadium-bg.jpeg'),
    path.join(ASSETS_DIR, 'stadium-bg.png'),
    path.join(TMP_DIR, 'stadium-bg.jpg'),
    path.join(TMP_DIR, 'stadium-bg.jpeg'),
    path.join(TMP_DIR, 'stadium-bg.png'),
  ];

  for (const p of candidates) {
    if (fs.existsSync(p)) {
      const buf = fs.readFileSync(p);
      const ext = path.extname(p).toLowerCase();
      const mime = ext === '.png' ? 'image/png' : 'image/jpeg';
      const kb = (buf.length / 1024).toFixed(1);
      const filename = path.basename(p);
      CACHED_STADIUM_BG = {
        dataUri: `data:${mime};base64,${buf.toString('base64')}`,
        filename,
        bytes: buf.length,
        kb,
      };
      if (verbose) console.log(`[card] stadium backdrop loaded: ${filename} (${kb} KB)`);
      return CACHED_STADIUM_BG;
    }
  }

  CACHED_STADIUM_BG = { dataUri: '', filename: '', bytes: 0, kb: '0.0' };
  if (verbose) console.warn('[card] WARNING: stadium backdrop NOT found!');
  return CACHED_STADIUM_BG;
}

function getStadiumBgDataUri() {
  return loadStadiumBackdrop().dataUri;
}

let CACHED_LOGO_3D = null;
function loadFiskaLogo3d({ verbose = false } = {}) {
  if (CACHED_LOGO_3D !== null) {
    return CACHED_LOGO_3D;
  }
  const candidates = [
    path.join(ASSETS_DIR, 'fiska-logo-3d.png'),
    path.join(ASSETS_DIR, 'Fiska_3D_icon.jpeg'),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) {
      const buf = fs.readFileSync(p);
      const ext = path.extname(p).toLowerCase();
      const mime = ext === '.png' ? 'image/png' : 'image/jpeg';
      CACHED_LOGO_3D = {
        dataUri: `data:${mime};base64,${buf.toString('base64')}`,
        filename: path.basename(p),
        bytes: buf.length,
        kb: (buf.length / 1024).toFixed(1),
      };
      if (verbose) console.log(`[card] 3D logo loaded: ${CACHED_LOGO_3D.filename} (${CACHED_LOGO_3D.kb} KB)`);
      return CACHED_LOGO_3D;
    }
  }
  CACHED_LOGO_3D = { dataUri: '', filename: '', bytes: 0, kb: '0.0' };
  return CACHED_LOGO_3D;
}

const STAT_ROWS_TI = Object.freeze([
  { key: 'poss', labelTi: 'ዋንነት ኩዕሶ', suffix: '%' },
  { key: 'shots', labelTi: 'ፈተነታት', suffix: '' },
  { key: 'sot', labelTi: 'ናብ ሸቶ ዝቐንዑ', suffix: '' },
  { key: 'passes', labelTi: 'ቅብብል ኩዕሶ', suffix: '' },
  { key: 'corners', labelTi: 'ኩርናዕ', suffix: '' },
  { key: 'fouls', labelTi: 'ጥሕሰት', suffix: '' },
  { key: 'saves', labelTi: 'ምድሓን ሸቶ', suffix: '' },
]);

function escapeXml(raw) {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function getBundledFontFiles() {
  const candidates = [
    'NotoSans-Regular.ttf',
    'NotoSans-Bold.ttf',
    'NotoSansEthiopic-Regular.ttf',
    'NotoSansEthiopic-Bold.ttf',
  ];
  return candidates.map((f) => path.join(FONTS_DIR, f)).filter((p) => fs.existsSync(p));
}

function teamMonogram(rawName, tla = '') {
  const cleanTla = String(tla || '').trim().toUpperCase();
  if (cleanTla && cleanTla.length <= 4) return cleanTla;
  const words = String(rawName || '')
    .replace(/[^A-Za-z\s]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length >= 2) return (words[0][0] + words[1][0] + (words[1][1] || '')).toUpperCase().slice(0, 3);
  return (words[0] || 'FC').slice(0, 3).toUpperCase();
}

function wrapItemsWithSep(items, sep = ' • ', maxChars = 42, maxLines = 4) {
  const clean = (Array.isArray(items) ? items : []).map((x) => String(x || '').trim()).filter(Boolean);
  if (!clean.length) return [];
  const lines = [];
  let cur = [];
  for (const item of clean) {
    const candidate = cur.length ? cur.join(sep) + sep + item : item;
    if (candidate.length <= maxChars || cur.length === 0) {
      cur.push(item);
    } else {
      lines.push(cur.join(sep));
      cur = [item];
      if (lines.length >= maxLines - 1) break;
    }
  }
  if (cur.length && lines.length < maxLines) lines.push(cur.join(sep));
  return lines;
}

async function fetchCrestDataUri(url, { fetchImpl = fetch, timeoutMs = 3000 } = {}) {
  const u = String(url || '').trim();
  if (!u || !/^https?:\/\//i.test(u)) return '';
  if (CREST_CACHE.has(u)) return CREST_CACHE.get(u);

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const resp = await fetchImpl(u, { signal: ctrl.signal, headers: { 'User-Agent': 'FiskaSportBot/1.0' } });
    if (!resp.ok) {
      CREST_CACHE.set(u, '');
      return '';
    }
    const ct = String(resp.headers?.get?.('content-type') || 'image/png').split(';')[0].trim();
    if (!ct.startsWith('image/')) {
      CREST_CACHE.set(u, '');
      return '';
    }
    const ab = await resp.arrayBuffer();
    const dataUri = `data:${ct};base64,${Buffer.from(ab).toString('base64')}`;
    CREST_CACHE.set(u, dataUri);
    return dataUri;
  } catch {
    CREST_CACHE.set(u, '');
    return '';
  } finally {
    clearTimeout(timer);
  }
}

function parseStatNumeric(val) {
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
  const m = String(val || '').match(/\d+(?:\.\d+)?/);
  return m ? Number(m[0]) : 0;
}

function formatStatDisplay(val, suffix = '') {
  if (typeof val === 'string' && val.trim()) return val.trim();
  return `${val}${suffix}`;
}

function renderHeroCrestSvg(cx, cy, size, dataUri, tla, accentColor, latinFont) {
  if (dataUri) {
    const safeUri = escapeXml(dataUri);
    return `<image href="${safeUri}" xlink:href="${safeUri}" x="${cx - size / 2}" y="${cy - size / 2}" width="${size}" height="${size}" preserveAspectRatio="xMidYMid meet"/>`;
  }
  const r = Math.round(size * 0.42);
  return `
    <circle cx="${cx}" cy="${cy}" r="${r}" fill="url(#shieldGrad)" stroke="${accentColor}" stroke-width="3.5"/>
    <text x="${cx}" y="${cy + 12}" text-anchor="middle" fill="${accentColor}" font-family="${latinFont}" font-size="${Math.round(r * 0.56)}" font-weight="700">${escapeXml(tla)}</text>`;
}

function buildMatchStatCardSvg(match = {}, { homeCrestDataUri = '', awayCrestDataUri = '', siteHost = 'fiskasport.com', verbose = false } = {}) {
  const W = 1080;
  const H = 1350;
  const tiFont = 'Noto Sans Ethiopic, Noto Sans, sans-serif';
  const latinFont = 'Noto Sans, Noto Sans Ethiopic, sans-serif';
  const stadiumBg = loadStadiumBackdrop({ verbose });
  const logo3d = loadFiskaLogo3d({ verbose });

  const compTi = trCompTi(match.comp || match.competition || 'PL');
  const homeTi = trClubTi(match.home || '');
  const awayTi = trClubTi(match.away || '');
  const homeTla = teamMonogram(match.home, match.homeTla);
  const awayTla = teamMonogram(match.away, match.awayTla);
  const hScore = Number.isFinite(Number(match.homeScore)) ? Number(match.homeScore) : 0;
  const aScore = Number.isFinite(Number(match.awayScore)) ? Number(match.awayScore) : 0;
  const htStr =
    Number.isFinite(Number(match.htHomeScore)) && Number.isFinite(Number(match.htAwayScore))
      ? `1ይ እብረ ${match.htHomeScore}-${match.htAwayScore}`
      : '';
  const matchdayStr = match.matchday ? `መበል ${match.matchday} ሰሙን` : '';
  const dateStr = String(match.dateLabel || '').trim();
  const metaParts = [compTi, matchdayStr, dateStr, 'ውጽኢት'].filter(Boolean).join('  •  ');

  const scorers = Array.isArray(match.scorers) ? match.scorers : [];
  const scorerItems = scorers
    .map((s) => {
      const min = s.min ? `${s.min}' ` : '';
      const tag = s.penalty ? ' (P)' : s.og ? ' (OG)' : '';
      const ast = s.assist ? ` (${s.assist})` : '';
      return `${min}${s.player || ''}${tag}${ast}`;
    })
    .filter(Boolean);
  const scorerLines = wrapItemsWithSep(scorerItems, '  •  ', 66, 2);

  const rawStats = match.stats || {};
  const activeStats = [];
  for (const row of STAT_ROWS_TI) {
    const pair = rawStats[row.key];
    if (!Array.isArray(pair) || pair.length < 2) continue;
    const hNum = parseStatNumeric(pair[0]);
    const aNum = parseStatNumeric(pair[1]);
    if (hNum === 0 && aNum === 0) continue;
    activeStats.push({
      ...row,
      hNum,
      aNum,
      hDisp: formatStatDisplay(pair[0], row.suffix),
      aDisp: formatStatDisplay(pair[1], row.suffix),
    });
  }

  const statSectionY = scorerLines.length ? 526 : 472;
  const rowStep = 58;
  let statBarsSvg = '';
  activeStats.forEach((st, idx) => {
    const y = statSectionY + 42 + idx * rowStep;
    const maxVal = Math.max(st.hNum, st.aNum, 1);
    const trackW = 190;
    const leftFill = Math.max(12, Math.round((st.hNum / maxVal) * trackW));
    const rightFill = Math.max(12, Math.round((st.aNum / maxVal) * trackW));
    statBarsSvg += `
    <g transform="translate(0, ${y})">
      <text x="196" y="21" text-anchor="end" fill="#ffffff" font-family="${latinFont}" font-size="26" font-weight="800">${escapeXml(st.hDisp)}</text>
      <rect x="214" y="4" width="${trackW}" height="18" rx="9" fill="rgba(255,255,255,0.12)"/>
      <rect x="${214 + (trackW - leftFill)}" y="4" width="${leftFill}" height="18" rx="9" fill="url(#homeBarGrad)"/>
      <!-- Clean thin vector left arrow -->
      <path d="M434 13 L420 13 M425 8 L420 13 L425 18" fill="none" stroke="#cbd5e1" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
      <text x="540" y="20" text-anchor="middle" fill="#f8fafc" font-family="${tiFont}" font-size="21" font-weight="700">${escapeXml(st.labelTi)}</text>
      <!-- Clean thin vector right arrow -->
      <path d="M646 13 L660 13 M655 8 L660 13 L655 18" fill="none" stroke="#cbd5e1" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
      <rect x="676" y="4" width="${trackW}" height="18" rx="9" fill="rgba(255,255,255,0.12)"/>
      <rect x="676" y="4" width="${rightFill}" height="18" rx="9" fill="url(#awayBarGrad)"/>
      <text x="884" y="21" text-anchor="start" fill="#ffffff" font-family="${latinFont}" font-size="26" font-weight="800">${escapeXml(st.aDisp)}</text>
    </g>`;
  });

  const hXI = Array.isArray(match.homeXI) ? match.homeXI : [];
  const aXI = Array.isArray(match.awayXI) ? match.awayXI : [];
  const hasLineups = hXI.length > 0 || aXI.length > 0;
  const lineupY = Math.max(972, statSectionY + 48 + activeStats.length * rowStep + 14);
  let lineupsSvg = '';
  if (hasLineups) {
    const hForm = match.homeFormation ? ` [${match.homeFormation}]` : '';
    const aForm = match.awayFormation ? ` [${match.awayFormation}]` : '';
    const hLines = wrapItemsWithSep(hXI, ' • ', 38, 4);
    const aLines = wrapItemsWithSep(aXI, ' • ', 38, 4);
    lineupsSvg = `
    <g transform="translate(0, ${lineupY})">
      <line x1="70" y1="0" x2="368" y2="0" stroke="rgba(255,255,255,0.28)" stroke-width="1.5"/>
      <text x="540" y="9" text-anchor="middle" fill="#ffffff" font-family="${tiFont}" font-size="28" font-weight="700">ኣሰላልፋ ጋንታታት</text>
      <line x1="712" y1="0" x2="1010" y2="0" stroke="rgba(255,255,255,0.28)" stroke-width="1.5"/>

      <rect x="70" y="24" width="456" height="178" rx="14" fill="rgba(10,16,24,0.58)" stroke="rgba(255,255,255,0.18)" stroke-width="1.5"/>
      ${renderHeroCrestSvg(106, 56, 36, homeCrestDataUri, homeTla, '#22c55e', latinFont)}
      <text x="134" y="64" fill="#4ade80" font-family="${tiFont}" font-size="21" font-weight="700">${escapeXml(homeTi + hForm)}</text>
      ${hLines.map((ln, i) => `<text x="90" y="${98 + i * 25}" fill="#f1f5f9" font-family="${latinFont}" font-size="16.5">${escapeXml(ln)}</text>`).join('')}

      <rect x="554" y="24" width="456" height="178" rx="14" fill="rgba(10,16,24,0.58)" stroke="rgba(255,255,255,0.18)" stroke-width="1.5"/>
      ${renderHeroCrestSvg(590, 56, 36, awayCrestDataUri, awayTla, '#fbbf24', latinFont)}
      <text x="618" y="64" fill="#fbbf24" font-family="${tiFont}" font-size="21" font-weight="700">${escapeXml(awayTi + aForm)}</text>
      ${aLines.map((ln, i) => `<text x="574" y="${98 + i * 25}" fill="#f1f5f9" font-family="${latinFont}" font-size="16.5">${escapeXml(ln)}</text>`).join('')}
    </g>`;
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <defs>
    <linearGradient id="bgFallback" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#0b131d"/>
      <stop offset="50%" stop-color="#070b10"/>
      <stop offset="100%" stop-color="#05080c"/>
    </linearGradient>
    <linearGradient id="scrimGrad" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#060a10" stop-opacity="0.35"/>
      <stop offset="28%" stop-color="#060a10" stop-opacity="0.08"/>
      <stop offset="56%" stop-color="#060a10" stop-opacity="0.48"/>
      <stop offset="100%" stop-color="#060a10" stop-opacity="0.62"/>
    </linearGradient>
    <radialGradient id="crestGlowL" cx="22%" cy="22%" r="24%">
      <stop offset="0%" stop-color="#2dd4bf" stop-opacity="0.14"/>
      <stop offset="100%" stop-color="#060a10" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="crestGlowR" cx="78%" cy="22%" r="24%">
      <stop offset="0%" stop-color="#fbbf24" stop-opacity="0.14"/>
      <stop offset="100%" stop-color="#060a10" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="goldMetal" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#fef08a"/>
      <stop offset="50%" stop-color="#f59e0b"/>
      <stop offset="100%" stop-color="#b45309"/>
    </linearGradient>
    <linearGradient id="silverScore" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#ffffff"/>
      <stop offset="100%" stop-color="#e2e8f0"/>
    </linearGradient>
    <linearGradient id="homeBarGrad" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="#059669"/>
      <stop offset="50%" stop-color="#22c55e"/>
      <stop offset="100%" stop-color="#4ade80"/>
    </linearGradient>
    <linearGradient id="awayBarGrad" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="#d97706"/>
      <stop offset="50%" stop-color="#f59e0b"/>
      <stop offset="100%" stop-color="#fbbf24"/>
    </linearGradient>
    <linearGradient id="pillBorder" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="#22c55e"/>
      <stop offset="100%" stop-color="#fbbf24"/>
    </linearGradient>
    <linearGradient id="shieldGrad" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#1e293b"/>
      <stop offset="100%" stop-color="#0b1117"/>
    </linearGradient>
    <clipPath id="logoClipHeader"><circle cx="326" cy="76" r="46"/></clipPath>
    <clipPath id="logoClipFooter"><circle cx="338" cy="1252" r="20"/></clipPath>
  </defs>

  <!-- Photorealistic Stadium Backdrop (full opacity=1) + Light Targeted Contrast Scrim -->
  <rect width="${W}" height="${H}" fill="url(#bgFallback)"/>
  ${stadiumBg.dataUri ? `<image href="${stadiumBg.dataUri}" xlink:href="${stadiumBg.dataUri}" x="0" y="0" width="${W}" height="${H}" opacity="1" preserveAspectRatio="xMidYMid slice"/>` : ''}
  <rect width="${W}" height="${H}" fill="url(#scrimGrad)"/>
  <rect width="${W}" height="${H}" fill="url(#crestGlowL)"/>
  <rect width="${W}" height="${H}" fill="url(#crestGlowR)"/>

  <!-- Top Official 3D Whistle Logo & Stacked Header -->
  <circle cx="326" cy="76" r="50" fill="#0c141d" stroke="url(#goldMetal)" stroke-width="3.5"/>
  ${logo3d.dataUri ? `<image href="${logo3d.dataUri}" xlink:href="${logo3d.dataUri}" x="280" y="30" width="92" height="92" clip-path="url(#logoClipHeader)" preserveAspectRatio="xMidYMid slice"/>` : ''}
  <text x="400" y="76" fill="url(#goldMetal)" font-family="${tiFont}" font-size="54" font-weight="700">ፊስካ ስፖርት</text>
  <text x="404" y="112" fill="#fef3c7" font-family="${latinFont}" font-size="24" font-weight="700" letter-spacing="4">FISKA SPORT</text>

  <!-- Centered Translucent League Pill -->
  <rect x="130" y="146" width="820" height="44" rx="22" fill="rgba(10,16,24,0.68)" stroke="url(#pillBorder)" stroke-width="2"/>
  <text x="540" y="175" text-anchor="middle" fill="#f8fafc" font-family="${tiFont}" font-size="20" font-weight="700">${escapeXml(metaParts)}</text>

  <!-- Open Hero Scoreboard (164x164 Crests + 3D 134px Scoreline) -->
  ${renderHeroCrestSvg(225, 293, 164, homeCrestDataUri, homeTla, '#22c55e', latinFont)}
  <text x="225" y="408" text-anchor="middle" fill="#ffffff" font-family="${tiFont}" font-size="34" font-weight="700">${escapeXml(homeTi)}</text>

  <text x="540" y="334" text-anchor="middle" fill="rgba(0,0,0,0.72)" font-family="${latinFont}" font-size="134" font-weight="900" transform="translate(0,6)">${hScore} - ${aScore}</text>
  <text x="540" y="334" text-anchor="middle" fill="url(#silverScore)" font-family="${latinFont}" font-size="134" font-weight="900">${hScore} - ${aScore}</text>
  ${htStr ? `<text x="540" y="384" text-anchor="middle" fill="#cbd5e1" font-family="${tiFont}" font-size="24" font-weight="700">${escapeXml(htStr)}</text>` : ''}

  ${renderHeroCrestSvg(855, 293, 164, awayCrestDataUri, awayTla, '#fbbf24', latinFont)}
  <text x="855" y="408" text-anchor="middle" fill="#ffffff" font-family="${tiFont}" font-size="34" font-weight="700">${escapeXml(awayTi)}</text>

  <!-- Translucent Dark-Glass Scorers Strip (clean centered text, no stranded left dot) -->
  ${
    scorerLines.length
      ? `<rect x="70" y="432" width="940" height="${scorerLines.length === 1 ? 48 : 74}" rx="14" fill="rgba(15,23,34,0.55)" stroke="rgba(255,255,255,0.15)" stroke-width="1"/>
         ${scorerLines.map((ln, i) => `<text x="540" y="${462 + i * 26}" text-anchor="middle" fill="#f8fafc" font-family="${latinFont}" font-size="19" font-weight="600">${escapeXml(ln)}</text>`).join('')}`
      : ''
  }

  <!-- Broadcast Stat Bars Section -->
  <line x1="70" y1="${statSectionY}" x2="356" y2="${statSectionY}" stroke="rgba(255,255,255,0.28)" stroke-width="1.5"/>
  <text x="540" y="${statSectionY + 10}" text-anchor="middle" fill="#ffffff" font-family="${tiFont}" font-size="32" font-weight="700">ስታቲስቲክስ ጸወታ</text>
  <line x1="724" y1="${statSectionY}" x2="1010" y2="${statSectionY}" stroke="rgba(255,255,255,0.28)" stroke-width="1.5"/>
  ${statBarsSvg}

  <!-- Translucent Glass Lineups Section -->
  ${lineupsSvg}

  <!-- Centered Broadcast Footer -->
  <line x1="70" y1="1216" x2="1010" y2="1216" stroke="rgba(255,255,255,0.25)" stroke-width="1.5"/>
  <circle cx="338" cy="1252" r="22" fill="#0c141d" stroke="url(#goldMetal)" stroke-width="2"/>
  ${logo3d.dataUri ? `<image href="${logo3d.dataUri}" xlink:href="${logo3d.dataUri}" x="318" y="1232" width="40" height="40" clip-path="url(#logoClipFooter)" preserveAspectRatio="xMidYMid slice"/>` : ''}
  <text x="556" y="1260" text-anchor="middle" fill="#fef3c7" font-family="${tiFont}" font-size="24" font-weight="700">ፊስካ ስፖርት  •  FISKA SPORT</text>
  <text x="540" y="1294" text-anchor="middle" fill="#fbbf24" font-family="${latinFont}" font-size="20" font-weight="700">@FiskaSport  •  ${escapeXml(siteHost)}  •  #FiskaSport</text>
  <text x="540" y="1326" text-anchor="middle" fill="#e2c77d" font-family="${tiFont}" font-size="17">ንኹሉ ናይ ስፖርት ዜናታትን ውጽኢታትን</text>
</svg>`;
}

function renderMatchStatCardPng(match = {}, opts = {}) {
  const svg = buildMatchStatCardSvg(match, opts);
  const fontFiles = getBundledFontFiles();
  const resvg = new Resvg(svg, {
    fitTo: { mode: 'width', value: 1080 },
    font: {
      fontFiles,
      loadSystemFonts: fontFiles.length === 0,
      defaultFontFamily: 'Noto Sans',
    },
  });
  return Buffer.from(resvg.render().asPng());
}

async function renderMatchStatCardPngWithCrests(match = {}, opts = {}) {
  const [homeCrestDataUri, awayCrestDataUri] = await Promise.all([
    fetchCrestDataUri(match.homeCrest, opts),
    fetchCrestDataUri(match.awayCrest, opts),
  ]);
  return renderMatchStatCardPng(match, { ...opts, homeCrestDataUri, awayCrestDataUri });
}

module.exports = {
  STAT_ROWS_TI,
  loadStadiumBackdrop,
  loadFiskaLogo3d,
  getStadiumBgDataUri,
  getBundledFontFiles,
  escapeXml,
  fetchCrestDataUri,
  buildMatchStatCardSvg,
  renderMatchStatCardPng,
  renderMatchStatCardPngWithCrests,
};
