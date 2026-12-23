'use strict';

/**
 * Fiska Sport (`ፊስካ ስፖርት`) Post-Match Stat & Lineups Card Renderer (1080x1350)
 * -----------------------------------------------------------------------------
 * Uses `functions/assets/template-match-bg.png` as the pre-rendered broadcast master
 * background (header, footer, stadium, top pill, and bottom lineup glass panels are
 * baked in) and stamps ONLY live match data on top via `@resvg/resvg-js`.
 */

const fs = require('fs');
const path = require('path');
const { Resvg } = require('@resvg/resvg-js');
const { trClubTi, trCompTi } = require('./tigrigna-nlg-templates');
const { resolvePersonTi } = require('./people-resolver');

const ASSETS_DIR = path.resolve(__dirname, 'assets');
const FONTS_DIR = path.resolve(__dirname, 'assets/fonts');
const CREST_CACHE = new Map();

function detectImageMime(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return '';
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  if (buf[0] === 0xff && buf[1] === 0xd8) return 'image/jpeg';
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  return '';
}

function loadAssetDataUri(baseName, { required = true, verbose = false } = {}) {
  const cleanBase = String(baseName || '').replace(/\.(png|jpe?g|webp)$/i, '');
  const candidates = [`${cleanBase}.png`, `${cleanBase}.jpg`, `${cleanBase}.jpeg`, `${cleanBase}.webp`];
  for (const fname of candidates) {
    const p = path.join(ASSETS_DIR, fname);
    if (fs.existsSync(p)) {
      const buf = fs.readFileSync(p);
      const mime = detectImageMime(buf);
      if (!mime) {
        throw new Error(`[card] Unrecognized image magic bytes in ${p}`);
      }
      const kb = (buf.length / 1024).toFixed(1);
      if (verbose) console.log(`[card] asset loaded: ${fname} (${mime}, ${kb} KB)`);
      return { dataUri: `data:${mime};base64,${buf.toString('base64')}`, filename: fname, mime, bytes: buf.length, kb };
    }
  }
  if (required) {
    throw new Error(`[card] Required template asset not found in ${ASSETS_DIR}: ${candidates.join(', ')}`);
  }
  return { dataUri: '', filename: '', mime: '', bytes: 0, kb: '0.0' };
}

let CACHED_MATCH_BG = null;
function loadMatchMasterBg({ verbose = false } = {}) {
  if (CACHED_MATCH_BG !== null) return CACHED_MATCH_BG;
  CACHED_MATCH_BG = loadAssetDataUri('template-match-bg', { required: true, verbose });
  return CACHED_MATCH_BG;
}

const STAT_ROWS_TI = Object.freeze([
  { key: 'poss', labelTi: 'ዋንነት ኩዕሶ', suffix: '%' },
  { key: 'shots', labelTi: 'ፈተነታት', suffix: '' },
  { key: 'sot', labelTi: 'ናብ ሸቶ ዝቐንዑ', suffix: '' },
  { key: 'passes', labelTi: 'ቅብብል ኩዕሶ', suffix: '' },
  { key: 'passAcc', labelTi: 'ውጽኢታውነት ቅብብል', suffix: '%', optional: true },
  { key: 'corners', labelTi: 'ኩርናዕ', suffix: '' },
  { key: 'fouls', labelTi: 'ጥሕሰት', suffix: '' },
  { key: 'saves', labelTi: 'ምድሓን ሸቶ', suffix: '' },
]);

function trPlayerNameTi(rawName) {
  const s = String(rawName || '').trim();
  if (!s) return '';
  if (/^[\u1200-\u137F\s.'’-]+$/.test(s)) return s;
  const tagMatch = s.match(/\s*(\((?:P|OG|Pen)\))\s*$/i);
  const base = tagMatch ? s.slice(0, tagMatch.index).trim() : s;
  const suffix = tagMatch ? (/\(OG\)/i.test(tagMatch[1]) ? ' (ናብ ገዛእ ሸቶ)' : ' (ፍጹም)') : '';
  const res = resolvePersonTi(base, { persist: false });
  const ti = (res && res.ti) ? res.ti : base;
  return `${ti}${suffix}`;
}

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
  const words = String(rawName || '').replace(/[^A-Za-z\s]/g, ' ').trim().split(/\s+/).filter(Boolean);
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

async function fetchCrestDataUri(url, { fetchImpl = fetch, timeoutMs = 4000, verbose = false } = {}) {
  const u = String(url || '').trim();
  if (!u || !/^https?:\/\//i.test(u)) return '';
  if (CREST_CACHE.has(u)) return CREST_CACHE.get(u);

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const resp = await fetchImpl(u, { signal: ctrl.signal, headers: { 'User-Agent': 'FiskaSportBot/1.0' } });
    if (!resp.ok) {
      if (verbose) console.warn(`[card] WARNING: image fetch HTTP ${resp.status} for ${u}`);
      CREST_CACHE.set(u, '');
      return '';
    }
    const ct = String(resp.headers?.get?.('content-type') || 'image/png').split(';')[0].trim();
    if (!ct.startsWith('image/')) {
      if (verbose) console.warn(`[card] WARNING: non-image content-type "${ct}" for ${u}`);
      CREST_CACHE.set(u, '');
      return '';
    }
    const ab = await resp.arrayBuffer();
    const dataUri = `data:${ct};base64,${Buffer.from(ab).toString('base64')}`;
    CREST_CACHE.set(u, dataUri);
    return dataUri;
  } catch (err) {
    if (verbose) console.warn(`[card] WARNING: image fetch failed for ${u}: ${err?.message || err}`);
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
    // Transparent PNG crest directly over master template (NO circles, NO rings)
    return `<image href="${safeUri}" xlink:href="${safeUri}" x="${cx - size / 2}" y="${cy - size / 2}" width="${size}" height="${size}" filter="url(#crestShadow)" preserveAspectRatio="xMidYMid meet"/>`;
  }
  const r = Math.round(size * 0.4);
  return `
    <circle cx="${cx}" cy="${cy}" r="${r}" fill="rgba(10,16,24,0.8)" stroke="${accentColor}" stroke-width="3"/>
    <text x="${cx}" y="${cy + 12}" text-anchor="middle" fill="#ffffff" font-family="${latinFont}" font-size="${Math.round(r * 0.56)}" font-weight="900">${escapeXml(tla)}</text>`;
}

function buildMatchStatCardSvg(match = {}, { homeCrestDataUri = '', awayCrestDataUri = '', verbose = false } = {}) {
  const W = 1080;
  const H = 1350;
  const tiFont = 'Noto Sans Ethiopic, Noto Sans, sans-serif';
  const latinFont = 'Noto Sans, Noto Sans Ethiopic, sans-serif';
  const masterBg = loadMatchMasterBg({ verbose });

  const compTi = trCompTi(match.comp || match.competition || 'PL');
  const homeTi = trClubTi(match.home || '');
  const awayTi = trClubTi(match.away || '');
  const homeTla = teamMonogram(match.home, match.homeTla);
  const awayTla = teamMonogram(match.away, match.awayTla);
  const hScore = Number.isFinite(Number(match.homeScore)) ? Number(match.homeScore) : 0;
  const aScore = Number.isFinite(Number(match.awayScore)) ? Number(match.awayScore) : 0;

  const mdStr = match.matchday ? `መበል ${match.matchday} ሰሙን` : '';
  const dateStr = String(match.dateTi || match.dateLabel || '').replace(/\s*20\d{2}\b/, '').trim();
  const rawMeta = [compTi, mdStr, dateStr, 'ውጽኢት'].filter(Boolean).join(' • ');
  const metaParts = rawMeta.length > 44 ? rawMeta.slice(0, 43).trim() + '…' : rawMeta;
  const metaFontSize = metaParts.length > 34 ? 19 : 21;
  const rawHtHome = match.htHome ?? match.htHomeScore;
  const rawHtAway = match.htAway ?? match.htAwayScore;
  const htStr =
    rawHtHome !== null && rawHtHome !== undefined && rawHtHome !== '' &&
    rawHtAway !== null && rawHtAway !== undefined && rawHtAway !== '' &&
    Number.isFinite(Number(rawHtHome)) && Number.isFinite(Number(rawHtAway))
      ? `1ይ እብረ ${Number(rawHtHome)}-${Number(rawHtAway)}`
      : '';

  // Scorers with gold minutes — grouped under their team side when `team` ('h'/'a'/'home'/'away') is provided
  const scorers = Array.isArray(match.scorers) ? match.scorers : [];
  const normScorers = scorers.slice(0, 8).map((s) => {
    const min = s.min ? `${s.min}'` : '';
    const pl = trPlayerNameTi(s.player || '');
    const tRaw = String(s.team || s.side || '').trim().toLowerCase();
    const side = tRaw === 'h' || tRaw === 'home' ? 'h' : tRaw === 'a' || tRaw === 'away' ? 'a' : '';
    return { min, pl, side };
  });
  const homeScorers = normScorers.filter((s) => s.side === 'h');
  const awayScorers = normScorers.filter((s) => s.side === 'a');
  const hasGroupedScorers = homeScorers.length > 0 || awayScorers.length > 0;

  let scorersStripSvg = '';
  if (hasGroupedScorers) {
    const fmtSide = (arr) =>
      arr
        .slice(0, 4)
        .map((s, i) => `${i > 0 ? ' · ' : ''}<tspan fill="#f5a623" font-weight="800">${escapeXml(s.min)}</tspan> ${escapeXml(s.pl)}`)
        .join('');
    scorersStripSvg = `
    <rect x="64" y="502" width="952" height="44" rx="14" fill="rgba(7,11,16,0.58)"/>
    ${homeScorers.length ? `<text x="295" y="530" text-anchor="middle" fill="#f8fafc" font-family="${tiFont}" font-size="17" font-weight="700">${fmtSide(homeScorers)}</text>` : ''}
    ${awayScorers.length ? `<text x="785" y="530" text-anchor="middle" fill="#f8fafc" font-family="${tiFont}" font-size="17" font-weight="700">${fmtSide(awayScorers)}</text>` : ''}`;
  } else if (normScorers.length) {
    scorersStripSvg = `
    <rect x="70" y="504" width="940" height="42" rx="14" fill="rgba(7,11,16,0.58)"/>
    <text x="540" y="531" text-anchor="middle" fill="#f8fafc" font-family="${tiFont}" font-size="18" font-weight="600">${normScorers
      .slice(0, 6)
      .map((s, i) => `${i > 0 ? '  •  ' : ''}<tspan fill="#f5a623" font-weight="800">${escapeXml(s.min)}</tspan> ${escapeXml(s.pl)}`)
      .join('')}</text>`;
  }

  // Proportional stat bars centered in mid-canvas band (7 or 8 rows when passAcc % is provided)
  const stats = match.stats || {};
  const activeStatRows = STAT_ROWS_TI.filter((row) => !row.optional || (Array.isArray(stats[row.key]) && stats[row.key].length >= 2));
  const statSectionY = activeStatRows.length >= 8 ? 588 : 599;
  const rowStep = activeStatRows.length >= 8 ? 40 : 44;
  const barTrackHalf = 326;
  let statBarsSvg = '';

  activeStatRows.forEach((row, idx) => {
    const pair = Array.isArray(stats[row.key]) ? stats[row.key] : [0, 0];
    const hVal = parseStatNumeric(pair[0]);
    const aVal = parseStatNumeric(pair[1]);
    const hDisp = formatStatDisplay(pair[0], row.suffix);
    const aDisp = formatStatDisplay(pair[1], row.suffix);
    const sum = hVal + aVal;
    const hPct = sum > 0 ? Math.max(0.06, Math.min(0.94, hVal / sum)) : 0.5;
    const aPct = sum > 0 ? Math.max(0.06, Math.min(0.94, aVal / sum)) : 0.5;
    const hW = Math.round(barTrackHalf * hPct);
    const aW = Math.round(barTrackHalf * aPct);
    const y = statSectionY + 38 + idx * rowStep;

    statBarsSvg += `
    <g transform="translate(0, ${y})">
      <text x="148" y="0" text-anchor="end" fill="#ffffff" font-family="${latinFont}" font-size="23" font-weight="800">${escapeXml(hDisp)}</text>
      <text x="540" y="0" text-anchor="middle" fill="#f1f5f9" font-family="${tiFont}" font-size="21" font-weight="700">${escapeXml(row.labelTi)}</text>
      <text x="932" y="0" text-anchor="start" fill="#ffffff" font-family="${latinFont}" font-size="23" font-weight="800">${escapeXml(aDisp)}</text>
      <rect x="206" y="9" width="${barTrackHalf}" height="9" rx="4.5" fill="rgba(255,255,255,0.12)"/>
      <rect x="548" y="9" width="${barTrackHalf}" height="9" rx="4.5" fill="rgba(255,255,255,0.12)"/>
      <rect x="${532 - hW}" y="9" width="${hW}" height="9" rx="4.5" fill="url(#homeBarGrad)"/>
      <rect x="548" y="9" width="${aW}" height="9" rx="4.5" fill="url(#awayBarGrad)"/>
    </g>`;
  });

  // Starting lineups inside the two baked bottom glass panels (rendered in Tigrigna)
  const hLineupRaw = Array.isArray(match.homeLineup)
    ? match.homeLineup
    : Array.isArray(match.homeXI)
      ? match.homeXI
      : [];
  const aLineupRaw = Array.isArray(match.awayLineup)
    ? match.awayLineup
    : Array.isArray(match.awayXI)
      ? match.awayXI
      : [];
  const hLineup = hLineupRaw.map(trPlayerNameTi).filter(Boolean);
  const aLineup = aLineupRaw.map(trPlayerNameTi).filter(Boolean);
  let lineupsSvg = '';
  if (hLineup.length > 0 || aLineup.length > 0) {
    const hLines = wrapItemsWithSep(hLineup, ' • ', 36, 4);
    const aLines = wrapItemsWithSep(aLineup, ' • ', 36, 4);
    const hForm = match.homeFormation ? ` [${match.homeFormation}]` : '';
    const aForm = match.awayFormation ? ` [${match.awayFormation}]` : '';
    lineupsSvg = `
    <g transform="translate(0, 986)">
      <rect x="340" y="-32" width="400" height="44" rx="16" fill="url(#lineupPillFade)"/>
      <text x="540" y="0" text-anchor="middle" fill="#ffffff" font-family="${tiFont}" font-size="28" font-weight="700">ኣሰላልፋ ተጻወትቲ</text>
      ${homeCrestDataUri ? `<image href="${escapeXml(homeCrestDataUri)}" xlink:href="${escapeXml(homeCrestDataUri)}" x="86" y="34" width="36" height="36" preserveAspectRatio="xMidYMid meet"/>` : ''}
      <text x="132" y="60" fill="#4ade80" font-family="${tiFont}" font-size="21" font-weight="700">${escapeXml(homeTi + hForm)}</text>
      ${hLines.map((ln, i) => `<text x="86" y="${94 + i * 25}" fill="#f1f5f9" font-family="${tiFont}" font-size="16">${escapeXml(ln)}</text>`).join('')}

      ${awayCrestDataUri ? `<image href="${escapeXml(awayCrestDataUri)}" xlink:href="${escapeXml(awayCrestDataUri)}" x="572" y="34" width="36" height="36" preserveAspectRatio="xMidYMid meet"/>` : ''}
      <text x="618" y="60" fill="#f5a623" font-family="${tiFont}" font-size="21" font-weight="700">${escapeXml(awayTi + aForm)}</text>
      ${aLines.map((ln, i) => `<text x="572" y="${94 + i * 25}" fill="#f1f5f9" font-family="${tiFont}" font-size="16">${escapeXml(ln)}</text>`).join('')}
    </g>`;
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <defs>
    <linearGradient id="silverScore" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#ffffff"/>
      <stop offset="100%" stop-color="#e2e8f0"/>
    </linearGradient>
    <linearGradient id="homeBarGrad" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="#059669"/>
      <stop offset="50%" stop-color="#16c768"/>
      <stop offset="100%" stop-color="#4ade80"/>
    </linearGradient>
    <linearGradient id="awayBarGrad" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="#d97706"/>
      <stop offset="50%" stop-color="#f5a623"/>
      <stop offset="100%" stop-color="#fbbf24"/>
    </linearGradient>
    <linearGradient id="lineupPillFade" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="#070b10" stop-opacity="0"/>
      <stop offset="18%" stop-color="#070b10" stop-opacity="0.72"/>
      <stop offset="82%" stop-color="#070b10" stop-opacity="0.72"/>
      <stop offset="100%" stop-color="#070b10" stop-opacity="0"/>
    </linearGradient>
    <filter id="crestShadow" x="-20%" y="-20%" width="140%" height="140%">
      <feDropShadow dx="0" dy="6" stdDeviation="8" flood-color="#000000" flood-opacity="0.7"/>
    </filter>
  </defs>

  <!-- Pre-rendered Broadcast Master Template (header, footer, stadium, pill & lineup glass panels baked in) -->
  ${masterBg.dataUri ? `<image href="${masterBg.dataUri}" xlink:href="${masterBg.dataUri}" x="0" y="0" width="${W}" height="${H}" preserveAspectRatio="xMidYMid slice"/>` : `<rect width="${W}" height="${H}" fill="#070b10"/>`}

  <!-- Dynamic Competition/Matchday/Date/Status Text Centered Inside Widened Baked Pill (y ≈ 262) -->
  <text x="540" y="263" text-anchor="middle" fill="#f8fafc" font-family="${tiFont}" font-size="${metaFontSize}" font-weight="700">${escapeXml(metaParts)}</text>

  <!-- Transparent Club Crests (y ≈ 388, 145x145) + Heavy Scoreline (y ≈ 412) -->
  ${renderHeroCrestSvg(225, 388, 145, homeCrestDataUri, homeTla, '#16c768', latinFont)}
  <text x="225" y="488" text-anchor="middle" fill="#ffffff" font-family="${tiFont}" font-size="32" font-weight="700" filter="url(#crestShadow)">${escapeXml(homeTi)}</text>

  <text x="540" y="412" text-anchor="middle" fill="rgba(0,0,0,0.75)" font-family="${latinFont}" font-size="124" font-weight="900" transform="translate(0,5)">${hScore} - ${aScore}</text>
  <text x="540" y="412" text-anchor="middle" fill="url(#silverScore)" font-family="${latinFont}" font-size="124" font-weight="900">${hScore} - ${aScore}</text>
  ${htStr ? `<text x="540" y="454" text-anchor="middle" fill="#cbd5e1" font-family="${tiFont}" font-size="22" font-weight="700" filter="url(#crestShadow)">${escapeXml(htStr)}</text>` : ''}

  ${renderHeroCrestSvg(855, 388, 145, awayCrestDataUri, awayTla, '#f5a623', latinFont)}
  <text x="855" y="488" text-anchor="middle" fill="#ffffff" font-family="${tiFont}" font-size="32" font-weight="700" filter="url(#crestShadow)">${escapeXml(awayTi)}</text>

  <!-- Scorers Strip (team-grouped under home/away sides) -->
  ${scorersStripSvg}

  <!-- Stats Section -->
  <text x="540" y="${statSectionY}" text-anchor="middle" fill="#ffffff" font-family="${tiFont}" font-size="32" font-weight="700">ስታቲስቲክስ ጸወታ</text>
  ${statBarsSvg}

  <!-- Starting XI Lineups inside baked bottom glass panels -->
  ${lineupsSvg}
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
  detectImageMime,
  loadAssetDataUri,
  loadMatchMasterBg,
  getBundledFontFiles,
  escapeXml,
  fetchCrestDataUri,
  buildMatchStatCardSvg,
  renderMatchStatCardPng,
  renderMatchStatCardPngWithCrests,
};
