'use strict';

/**
 * Fiska Sport (`ፊስካ ስፖርት`) Broadcast-Grade Post-Match Stat Card PNG Renderer
 * ----------------------------------------------------------------------------
 * Layers crisp 1080x1350 SVG match graphics over `functions/assets/stadium-bg.jpg`
 * (cached once as base64 data URI, with atmospheric dark-gradient fallback) via
 * `@resvg/resvg-js` + bundled Noto Sans & Noto Sans Ethiopic TTF fonts ($0 GPU).
 *
 * Zero Unicode emoji in SVG <text> (all icons are crisp vector paths) -> zero tofu boxes.
 */

const fs = require('fs');
const path = require('path');
const { Resvg } = require('@resvg/resvg-js');
const { trClubTi, trCompTi } = require('./tigrigna-nlg-templates');

const FONTS_DIR = path.resolve(__dirname, 'assets/fonts');
const STADIUM_BG_PATH = path.resolve(__dirname, 'assets/stadium-bg.jpg');
const CREST_CACHE = new Map();

let CACHED_STADIUM_BG_URI = null;
function getStadiumBgDataUri() {
  if (CACHED_STADIUM_BG_URI !== null) return CACHED_STADIUM_BG_URI;
  try {
    if (fs.existsSync(STADIUM_BG_PATH)) {
      const b64 = fs.readFileSync(STADIUM_BG_PATH).toString('base64');
      CACHED_STADIUM_BG_URI = `data:image/jpeg;base64,${b64}`;
      return CACHED_STADIUM_BG_URI;
    }
  } catch (_) {}
  CACHED_STADIUM_BG_URI = '';
  return '';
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

/**
 * Wraps an array of items joined by `sep` ONLY within each line
 * (never starts or ends a wrapped line with a stray bullet).
 */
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
  if (cur.length && lines.length < maxLines) {
    lines.push(cur.join(sep));
  }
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

function whistleLogoSvg(x, y, scale = 0.16) {
  return `
  <g transform="translate(${x}, ${y}) scale(${scale})">
    <circle cx="96" cy="272" r="26" fill="none" stroke="#cbd5e1" stroke-width="18"/>
    <path d="M236 184 C165.3 184 108 241.3 108 312 C108 382.7 165.3 440 236 440 C296.4 440 347.1 398.1 360.5 341.8 L422 292 C431.5 284.3 436 272.2 433.6 260.2 L425.2 218.5 C422.5 205.2 410.8 195.6 397.2 195.6 L314 195.6 L302 222 L264 222 L254 185.6 C248.1 184.5 242.1 184 236 184 Z" fill="url(#goldMetal)"/>
    <circle cx="228" cy="314" r="52" fill="#0c141d"/>
    <circle cx="228" cy="314" r="22" fill="#16c768"/>
    <line x1="274" y1="142" x2="262" y2="96" stroke="#fde68a" stroke-width="20" stroke-linecap="round"/>
    <line x1="316" y1="146" x2="342" y2="108" stroke="#fde68a" stroke-width="20" stroke-linecap="round"/>
  </g>`;
}

function vectorFootballSvg(cx, cy, r = 9) {
  return `
  <g transform="translate(${cx}, ${cy})">
    <circle cx="0" cy="0" r="${r}" fill="#f8fafc" stroke="#1e293b" stroke-width="1.5"/>
    <polygon points="0,-4 3.8,-1.2 2.4,3.2 -2.4,3.2 -3.8,-1.2" fill="#0f172a"/>
  </g>`;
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
    return `<image href="${escapeXml(dataUri)}" x="${cx - size / 2}" y="${cy - size / 2}" width="${size}" height="${size}" preserveAspectRatio="xMidYMid meet"/>`;
  }
  const r = Math.round(size * 0.42);
  return `
    <circle cx="${cx}" cy="${cy}" r="${r}" fill="url(#shieldGrad)" stroke="${accentColor}" stroke-width="3.5"/>
    <text x="${cx}" y="${cy + 12}" text-anchor="middle" fill="${accentColor}" font-family="${latinFont}" font-size="${Math.round(r * 0.56)}" font-weight="700">${escapeXml(tla)}</text>`;
}

function buildMatchStatCardSvg(match = {}, { homeCrestDataUri = '', awayCrestDataUri = '', siteHost = 'fiskasport.web.app' } = {}) {
  const W = 1080;
  const H = 1350;
  const tiFont = 'Noto Sans Ethiopic, Noto Sans, sans-serif';
  const latinFont = 'Noto Sans, Noto Sans Ethiopic, sans-serif';
  const stadiumBgUri = getStadiumBgDataUri();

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

  // Scorers strip (zero Unicode emoji -> vector football icon + Noto Sans Latin font)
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

  // Broadcast 5-column mirrored stat bars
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
      <!-- Outer Left Bold Value -->
      <text x="196" y="21" text-anchor="end" fill="#ffffff" font-family="${latinFont}" font-size="26" font-weight="800">${escapeXml(st.hDisp)}</text>
      <!-- Left Track + Emerald Bar growing LEFT from center -->
      <rect x="214" y="4" width="${trackW}" height="18" rx="9" fill="#1c2733" fill-opacity="0.85"/>
      <rect x="${214 + (trackW - leftFill)}" y="4" width="${leftFill}" height="18" rx="9" fill="#16c768"/>
      <!-- Subtle Left Vector Arrow -->
      <path d="M424 13 L432 8 L432 18 Z" fill="#16c768" fill-opacity="0.85"/>
      <!-- Centered Pure Tigrigna Label -->
      <text x="540" y="20" text-anchor="middle" fill="#f1f5f9" font-family="${tiFont}" font-size="21" font-weight="700">${escapeXml(st.labelTi)}</text>
      <!-- Subtle Right Vector Arrow -->
      <path d="M656 13 L648 8 L648 18 Z" fill="#f5a623" fill-opacity="0.85"/>
      <!-- Right Track + Gold Bar growing RIGHT from center -->
      <rect x="676" y="4" width="${trackW}" height="18" rx="9" fill="#1c2733" fill-opacity="0.85"/>
      <rect x="676" y="4" width="${rightFill}" height="18" rx="9" fill="#f5a623"/>
      <!-- Outer Right Bold Value -->
      <text x="884" y="21" text-anchor="start" fill="#ffffff" font-family="${latinFont}" font-size="26" font-weight="800">${escapeXml(st.aDisp)}</text>
    </g>`;
  });

  // Frosted Dark-Glass Lineups Section (zero stray bullets on wrapped lines)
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
      <line x1="70" y1="0" x2="368" y2="0" stroke="#5c6b7a" stroke-opacity="0.6" stroke-width="1.5"/>
      <text x="540" y="9" text-anchor="middle" fill="#ffffff" font-family="${tiFont}" font-size="28" font-weight="700">ኣሰላልፋ ጋንታታት</text>
      <line x1="712" y1="0" x2="1010" y2="0" stroke="#5c6b7a" stroke-opacity="0.6" stroke-width="1.5"/>

      <!-- Home Frosted Card -->
      <rect x="70" y="24" width="456" height="178" rx="14" fill="rgba(15,22,30,0.78)" stroke="rgba(255,255,255,0.14)" stroke-width="1.5"/>
      ${renderHeroCrestSvg(106, 56, 36, homeCrestDataUri, homeTla, '#16c768', latinFont)}
      <text x="134" y="64" fill="#16c768" font-family="${tiFont}" font-size="21" font-weight="700">${escapeXml(homeTi + hForm)}</text>
      ${hLines.map((ln, i) => `<text x="90" y="${98 + i * 25}" fill="#e2e8f0" font-family="${latinFont}" font-size="16.5">${escapeXml(ln)}</text>`).join('')}

      <!-- Away Frosted Card -->
      <rect x="554" y="24" width="456" height="178" rx="14" fill="rgba(15,22,30,0.78)" stroke="rgba(255,255,255,0.14)" stroke-width="1.5"/>
      ${renderHeroCrestSvg(590, 56, 36, awayCrestDataUri, awayTla, '#f5a623', latinFont)}
      <text x="618" y="64" fill="#f5a623" font-family="${tiFont}" font-size="21" font-weight="700">${escapeXml(awayTi + aForm)}</text>
      ${aLines.map((ln, i) => `<text x="574" y="${98 + i * 25}" fill="#e2e8f0" font-family="${latinFont}" font-size="16.5">${escapeXml(ln)}</text>`).join('')}
    </g>`;
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <defs>
    <linearGradient id="bgFallback" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#0b131d"/>
      <stop offset="50%" stop-color="#070b10"/>
      <stop offset="100%" stop-color="#05080c"/>
    </linearGradient>
    <linearGradient id="scrimGrad" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#070b10" stop-opacity="0.58"/>
      <stop offset="32%" stop-color="#070b10" stop-opacity="0.28"/>
      <stop offset="70%" stop-color="#070b10" stop-opacity="0.72"/>
      <stop offset="100%" stop-color="#070b10" stop-opacity="0.86"/>
    </linearGradient>
    <linearGradient id="goldMetal" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#fef08a"/>
      <stop offset="50%" stop-color="#f5a623"/>
      <stop offset="100%" stop-color="#d97706"/>
    </linearGradient>
    <linearGradient id="pillBorder" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="#16c768"/>
      <stop offset="100%" stop-color="#f5a623"/>
    </linearGradient>
    <linearGradient id="shieldGrad" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#1e293b"/>
      <stop offset="100%" stop-color="#0b1117"/>
    </linearGradient>
  </defs>

  <!-- Photorealistic Stadium Backdrop + Broadcast Contrast Scrim -->
  <rect width="${W}" height="${H}" fill="url(#bgFallback)"/>
  ${stadiumBgUri ? `<image href="${stadiumBgUri}" x="0" y="0" width="${W}" height="${H}" preserveAspectRatio="xMidYMid slice"/>` : ''}
  <rect width="${W}" height="${H}" fill="url(#scrimGrad)"/>

  <!-- Top Metallic Gold Whistle Emblem & Stacked Header -->
  <circle cx="330" cy="76" r="50" fill="#0c141d" stroke="url(#goldMetal)" stroke-width="3.5"/>
  <circle cx="330" cy="76" r="43" fill="none" stroke="rgba(245,166,35,0.45)" stroke-width="1.5"/>
  ${whistleLogoSvg(290, 34, 0.16)}
  <text x="404" y="76" fill="url(#goldMetal)" font-family="${tiFont}" font-size="52" font-weight="700">ፊስካ ስፖርት</text>
  <text x="408" y="112" fill="#e2e8f0" font-family="${latinFont}" font-size="24" font-weight="700" letter-spacing="4">FISKA SPORT</text>

  <!-- Centered Translucent League Pill -->
  <rect x="130" y="146" width="820" height="44" rx="22" fill="rgba(12,20,29,0.82)" stroke="url(#pillBorder)" stroke-width="2"/>
  <text x="540" y="175" text-anchor="middle" fill="#f1f5f9" font-family="${tiFont}" font-size="20" font-weight="700">${escapeXml(metaParts)}</text>

  <!-- Open Hero Scoreboard (Real 156x156 Crests, No Outer Rings) -->
  ${renderHeroCrestSvg(225, 293, 156, homeCrestDataUri, homeTla, '#16c768', latinFont)}
  <text x="225" y="408" text-anchor="middle" fill="#ffffff" font-family="${tiFont}" font-size="34" font-weight="700">${escapeXml(homeTi)}</text>

  <text x="540" y="330" text-anchor="middle" fill="rgba(0,0,0,0.65)" font-family="${latinFont}" font-size="126" font-weight="900" transform="translate(0,5)">${hScore} - ${aScore}</text>
  <text x="540" y="330" text-anchor="middle" fill="#ffffff" font-family="${latinFont}" font-size="126" font-weight="900">${hScore} - ${aScore}</text>
  ${htStr ? `<text x="540" y="382" text-anchor="middle" fill="#9fb0c0" font-family="${tiFont}" font-size="24" font-weight="700">${escapeXml(htStr)}</text>` : ''}

  ${renderHeroCrestSvg(855, 293, 156, awayCrestDataUri, awayTla, '#f5a623', latinFont)}
  <text x="855" y="408" text-anchor="middle" fill="#ffffff" font-family="${tiFont}" font-size="34" font-weight="700">${escapeXml(awayTi)}</text>

  <!-- Scorers Strip (Zero Emoji -> Crisp Vector Football Icon) -->
  ${
    scorerLines.length
      ? `<rect x="70" y="432" width="940" height="${scorerLines.length === 1 ? 48 : 74}" rx="14" fill="rgba(15,22,30,0.78)" stroke="rgba(255,255,255,0.14)" stroke-width="1.5"/>
         ${vectorFootballSvg(102, scorerLines.length === 1 ? 456 : 458, 10)}
         ${scorerLines.map((ln, i) => `<text x="550" y="${462 + i * 26}" text-anchor="middle" fill="#f1f5f9" font-family="${latinFont}" font-size="19" font-weight="600">${escapeXml(ln)}</text>`).join('')}`
      : ''
  }

  <!-- Broadcast Stat Bars Section -->
  <line x1="70" y1="${statSectionY}" x2="360" y2="${statSectionY}" stroke="#5c6b7a" stroke-opacity="0.6" stroke-width="1.5"/>
  <text x="540" y="${statSectionY + 10}" text-anchor="middle" fill="#ffffff" font-family="${tiFont}" font-size="32" font-weight="700">ስታቲስቲክስ ጸወታ</text>
  <line x1="720" y1="${statSectionY}" x2="1010" y2="${statSectionY}" stroke="#5c6b7a" stroke-opacity="0.6" stroke-width="1.5"/>
  ${statBarsSvg}

  <!-- Lineups Section -->
  ${lineupsSvg}

  <!-- Centered Broadcast Footer -->
  <line x1="70" y1="1216" x2="1010" y2="1216" stroke="#5c6b7a" stroke-opacity="0.5" stroke-width="1.5"/>
  ${whistleLogoSvg(320, 1226, 0.085)}
  <text x="556" y="1260" text-anchor="middle" fill="#fef3c7" font-family="${tiFont}" font-size="24" font-weight="700">ፊስካ ስፖርት  •  FISKA SPORT</text>
  <text x="540" y="1294" text-anchor="middle" fill="#f5a623" font-family="${latinFont}" font-size="20" font-weight="700">@FiskaSport  •  ${escapeXml(siteHost)}  •  #FiskaSport</text>
  <text x="540" y="1326" text-anchor="middle" fill="#d4b46a" font-family="${tiFont}" font-size="17">ንኹሉ ናይ ስፖርት ዜናታትን ውጽኢታትን</text>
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
  getStadiumBgDataUri,
  fetchCrestDataUri,
  buildMatchStatCardSvg,
  renderMatchStatCardPng,
  renderMatchStatCardPngWithCrests,
};
