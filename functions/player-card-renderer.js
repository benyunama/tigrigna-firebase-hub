'use strict';

/**
 * Fiska Sport (`ፊስካ ስፖርት`) Player Spotlight & Top Scorers PNG Renderer (1080x1350)
 * ---------------------------------------------------------------------------------
 * Reuses `stadium-bg.jpg`, `fiska-logo-3d.png`, bundled Noto Sans Ethiopic + Noto Sans,
 * and zero Unicode emojis inside SVG `<text>`.
 *
 * Modes:
 *   - Mode A (`MOTM`): Post-Match Star Forward / MOTM (ESPN boxscore data)
 *   - Mode B (`TOP_SCORER`): Single Top Scorer Spotlight (football-data.org scorers)
 *   - Mode C (`SCORERS_TABLE`): Top 5 Scorers Leaderboard Table (football-data.org scorers)
 */

const { Resvg } = require('@resvg/resvg-js');
const { trClubTi, trCompTi } = require('./tigrigna-nlg-templates');
const {
  loadStadiumBackdrop,
  loadFiskaLogo3d,
  getBundledFontFiles,
  escapeXml,
  fetchCrestDataUri,
} = require('./match-card-renderer');

function renderSvgToPng(svg) {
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

function buildSharedBackdropAndHeader({ badgeTi, siteHost = 'fiskasport.com', verbose = false }) {
  const W = 1080;
  const H = 1350;
  const tiFont = 'Noto Sans Ethiopic, Noto Sans, sans-serif';
  const latinFont = 'Noto Sans, Noto Sans Ethiopic, sans-serif';
  const stadiumBg = loadStadiumBackdrop({ verbose });
  const logo3d = loadFiskaLogo3d({ verbose });

  const defs = `
  <defs>
    <linearGradient id="bgFallback" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#0b131d"/>
      <stop offset="50%" stop-color="#070b10"/>
      <stop offset="100%" stop-color="#05080c"/>
    </linearGradient>
    <linearGradient id="scrimGrad" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#060a10" stop-opacity="0.42"/>
      <stop offset="32%" stop-color="#060a10" stop-opacity="0.18"/>
      <stop offset="62%" stop-color="#060a10" stop-opacity="0.58"/>
      <stop offset="100%" stop-color="#060a10" stop-opacity="0.72"/>
    </linearGradient>
    <linearGradient id="goldMetal" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#fef08a"/>
      <stop offset="50%" stop-color="#f5a623"/>
      <stop offset="100%" stop-color="#b45309"/>
    </linearGradient>
    <linearGradient id="pillBorder" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="#16c768"/>
      <stop offset="100%" stop-color="#f5a623"/>
    </linearGradient>
    <clipPath id="logoClipHeader"><circle cx="152" cy="80" r="44"/></clipPath>
    <clipPath id="logoClipFooter"><circle cx="338" cy="1252" r="20"/></clipPath>
    <clipPath id="headshotClip"><circle cx="540" cy="340" r="118"/></clipPath>
  </defs>`;

  const backdrop = `
  <rect width="${W}" height="${H}" fill="url(#bgFallback)"/>
  ${stadiumBg.dataUri ? `<image href="${stadiumBg.dataUri}" xlink:href="${stadiumBg.dataUri}" x="0" y="0" width="${W}" height="${H}" opacity="1" preserveAspectRatio="xMidYMid slice"/>` : ''}
  <rect width="${W}" height="${H}" fill="url(#scrimGrad)"/>`;

  const header = `
  <circle cx="152" cy="80" r="48" fill="#0a1018" stroke="url(#goldMetal)" stroke-width="3.5"/>
  ${logo3d.dataUri ? `<image href="${logo3d.dataUri}" xlink:href="${logo3d.dataUri}" x="108" y="36" width="88" height="88" clip-path="url(#logoClipHeader)" preserveAspectRatio="xMidYMid slice"/>` : ''}
  <text x="220" y="78" fill="url(#goldMetal)" font-family="${tiFont}" font-size="46" font-weight="700">ፊስካ ስፖርት</text>
  <text x="222" y="112" fill="#fef3c7" font-family="${latinFont}" font-size="21" font-weight="700" letter-spacing="3.5">FISKA SPORT</text>
  <rect x="690" y="54" width="320" height="52" rx="26" fill="rgba(10,16,24,0.78)" stroke="url(#pillBorder)" stroke-width="2.2"/>
  <text x="850" y="88" text-anchor="middle" fill="#fef3c7" font-family="${tiFont}" font-size="23" font-weight="700">${escapeXml(badgeTi)}</text>`;

  const footer = `
  <line x1="70" y1="1216" x2="1010" y2="1216" stroke="rgba(255,255,255,0.22)" stroke-width="1.5"/>
  <circle cx="338" cy="1252" r="22" fill="#0a1018" stroke="url(#goldMetal)" stroke-width="2"/>
  ${logo3d.dataUri ? `<image href="${logo3d.dataUri}" xlink:href="${logo3d.dataUri}" x="318" y="1232" width="40" height="40" clip-path="url(#logoClipFooter)" preserveAspectRatio="xMidYMid slice"/>` : ''}
  <text x="556" y="1260" text-anchor="middle" fill="#fef3c7" font-family="${tiFont}" font-size="24" font-weight="700">ፊስካ ስፖርት  •  FISKA SPORT</text>
  <text x="540" y="1294" text-anchor="middle" fill="#f5a623" font-family="${latinFont}" font-size="20" font-weight="700">@FiskaSport  •  ${escapeXml(siteHost)}  •  #FiskaSport</text>
  <text x="540" y="1326" text-anchor="middle" fill="#e2c77d" font-family="${tiFont}" font-size="17">ንኹሉ ናይ ስፖርት ዜናታትን ውጽኢታትን</text>`;

  return { W, H, tiFont, latinFont, defs, backdrop, header, footer };
}

/**
 * Mode A (MOTM) & Mode B (TOP_SCORER): Single Player Spotlight Card (1080x1350)
 */
function buildPlayerSpotlightSvg(player = {}, { headshotDataUri = '', clubCrestDataUri = '', siteHost = 'fiskasport.com', verbose = false } = {}) {
  const mode = String(player.mode || 'MOTM').toUpperCase();
  const badgeTi = mode === 'TOP_SCORER' ? 'መራሒ ሸቶታት' : 'ኮኾብ ጸወታ';
  const { W, H, tiFont, latinFont, defs, backdrop, header, footer } = buildSharedBackdropAndHeader({ badgeTi, siteHost, verbose });

  const playerName = String(player.nameTi || player.name || 'Player').trim();
  const clubTi = trClubTi(player.club || player.team || '');
  const compTi = trCompTi(player.comp || player.competition || 'PL');
  const jersey = String(player.jerseyNumber ?? player.number ?? '').trim();
  const pillText = mode === 'TOP_SCORER'
    ? `${compTi}  •  መራሒ ሸቶታት`
    : String(player.scorelineTi || `${compTi}${player.scoreline ? `  •  ${player.scoreline}` : ''}`);

  // Hero portrait: headshot if available, otherwise shadowed club crest + jersey badge
  let heroAvatarSvg = '';
  if (headshotDataUri) {
    const safeH = escapeXml(headshotDataUri);
    heroAvatarSvg = `
    <circle cx="540" cy="340" r="124" fill="rgba(10,16,24,0.82)" stroke="url(#goldMetal)" stroke-width="4"/>
    <image href="${safeH}" xlink:href="${safeH}" x="422" y="222" width="236" height="236" clip-path="url(#headshotClip)" preserveAspectRatio="xMidYMid slice"/>`;
  } else if (clubCrestDataUri) {
    const safeC = escapeXml(clubCrestDataUri);
    heroAvatarSvg = `
    <circle cx="540" cy="340" r="124" fill="rgba(10,16,24,0.84)" stroke="url(#goldMetal)" stroke-width="4"/>
    <image href="${safeC}" xlink:href="${safeC}" x="454" y="254" width="172" height="172" preserveAspectRatio="xMidYMid meet"/>`;
  } else {
    heroAvatarSvg = `
    <circle cx="540" cy="340" r="124" fill="rgba(10,16,24,0.84)" stroke="url(#goldMetal)" stroke-width="4"/>
    <text x="540" y="366" text-anchor="middle" fill="#f5a623" font-family="${latinFont}" font-size="82" font-weight="900">${escapeXml(jersey || '#9')}</text>`;
  }

  const jerseyBadgeSvg = jersey
    ? `<rect x="614" y="408" width="68" height="44" rx="12" fill="#16c768" stroke="#070b10" stroke-width="3"/>
       <text x="648" y="438" text-anchor="middle" fill="#070b10" font-family="${latinFont}" font-size="24" font-weight="900">#${escapeXml(jersey)}</text>`
    : '';

  const sixthLabel = player.rating !== undefined && player.rating !== null && player.rating !== '' ? 'ምዘና' : 'ግጥማት';
  const sixthValue = player.rating !== undefined && player.rating !== null && player.rating !== ''
    ? String(player.rating)
    : String(player.matches ?? player.played ?? 0);

  const tiles = [
    { label: 'ሸቶታት', val: String(player.goals ?? 0), accent: '#f5a623' },
    { label: 'ሓገዝ', val: String(player.assists ?? 0), accent: '#16c768' },
    { label: 'ፈተነታት', val: String(player.shots ?? 0), accent: '#f8fafc' },
    { label: 'ፍጹም ቅላዕ', val: String(player.penalties ?? player.shotsOnTarget ?? 0), accent: '#f8fafc' },
    { label: 'ደቒቕ', val: `${player.minutes ?? 90}'`, accent: '#f8fafc' },
    { label: sixthLabel, val: sixthValue, accent: '#f5a623' },
  ];

  const tileW = 294;
  const tileH = 166;
  const gapX = 28;
  const gapY = 26;
  const startX = 70;
  const startY = 768;

  const tilesSvg = tiles
    .map((t, idx) => {
      const col = idx % 3;
      const row = Math.floor(idx / 3);
      const x = startX + col * (tileW + gapX);
      const y = startY + row * (tileH + gapY);
      return `
      <rect x="${x}" y="${y}" width="${tileW}" height="${tileH}" rx="18" fill="rgba(10,16,24,0.78)" stroke="rgba(255,255,255,0.18)" stroke-width="1.8"/>
      <text x="${x + tileW / 2}" y="${y + 84}" text-anchor="middle" fill="${t.accent}" font-family="${latinFont}" font-size="64" font-weight="900">${escapeXml(t.val)}</text>
      <text x="${x + tileW / 2}" y="${y + 132}" text-anchor="middle" fill="#e2e8f0" font-family="${tiFont}" font-size="25" font-weight="700">${escapeXml(t.label)}</text>`;
    })
    .join('');

  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  ${defs}
  ${backdrop}
  ${header}

  <!-- Context Pill -->
  <rect x="170" y="152" width="740" height="46" rx="23" fill="rgba(10,16,24,0.72)" stroke="url(#pillBorder)" stroke-width="2"/>
  <text x="540" y="183" text-anchor="middle" fill="#f8fafc" font-family="${tiFont}" font-size="21" font-weight="700">${escapeXml(pillText)}</text>

  <!-- Player Hero -->
  ${heroAvatarSvg}
  ${jerseyBadgeSvg}
  <text x="540" y="538" text-anchor="middle" fill="#ffffff" font-family="${tiFont}" font-size="52" font-weight="900">${escapeXml(playerName)}</text>
  <text x="540" y="586" text-anchor="middle" fill="#16c768" font-family="${tiFont}" font-size="30" font-weight="700">${escapeXml(clubTi)}</text>

  <!-- Section Divider -->
  <line x1="70" y1="678" x2="364" y2="678" stroke="rgba(255,255,255,0.26)" stroke-width="1.5"/>
  <text x="540" y="688" text-anchor="middle" fill="#fef3c7" font-family="${tiFont}" font-size="30" font-weight="700">ስታቲስቲክስ ተጻዋታይ</text>
  <line x1="716" y1="678" x2="1010" y2="678" stroke="rgba(255,255,255,0.26)" stroke-width="1.5"/>

  <!-- 2x3 Frosted Dark-Glass Stat Grid -->
  ${tilesSvg}

  ${footer}
</svg>`;
}

/**
 * Mode C (`SCORERS_TABLE`): Top 5 Scorers Leaderboard Table (1080x1350)
 */
function buildScorersTableSvg(
  { comp = 'PL', seasonLabel = '', scorers = [] } = {},
  { crestMap = {}, siteHost = 'fiskasport.com', verbose = false } = {}
) {
  const badgeTi = 'መራሕቲ ሸቶታት';
  const { W, H, tiFont, latinFont, defs, backdrop, header, footer } = buildSharedBackdropAndHeader({ badgeTi, siteHost, verbose });
  const compTi = trCompTi(comp);
  const pillText = seasonLabel ? `${compTi}  •  ${seasonLabel}` : `${compTi}  •  መራሕቲ ሸቶታት`;

  const top5 = (Array.isArray(scorers) ? scorers : []).slice(0, 5);
  const rowH = 148;
  const rowGap = 22;
  const startY = 300;

  const colHeaderSvg = `
  <text x="112" y="276" fill="#94a3b8" font-family="${tiFont}" font-size="20" font-weight="700">#</text>
  <text x="234" y="276" fill="#94a3b8" font-family="${tiFont}" font-size="20" font-weight="700">ተጻዋታይ / ክለብ</text>
  <text x="720" y="276" text-anchor="middle" fill="#f5a623" font-family="${tiFont}" font-size="20" font-weight="700">ሸቶታት</text>
  <text x="844" y="276" text-anchor="middle" fill="#16c768" font-family="${tiFont}" font-size="20" font-weight="700">ሓገዝ</text>
  <text x="954" y="276" text-anchor="middle" fill="#cbd5e1" font-family="${tiFont}" font-size="20" font-weight="700">ግጥማት</text>`;

  const rowsSvg = top5
    .map((s, idx) => {
      const y = startY + idx * (rowH + rowGap);
      const isLeader = idx === 0;
      const stroke = isLeader ? '#f5a623' : 'rgba(255,255,255,0.18)';
      const strokeW = isLeader ? '2.6' : '1.6';
      const rankBg = isLeader ? '#f5a623' : 'rgba(255,255,255,0.12)';
      const rankFg = isLeader ? '#070b10' : '#f8fafc';
      const clubTi = trClubTi(s.club || s.team || '');
      const crestUri = crestMap[s.clubCrest] || '';
      const crestSvg = crestUri
        ? `<image href="${escapeXml(crestUri)}" xlink:href="${escapeXml(crestUri)}" x="164" y="${y + 42}" width="60" height="60" preserveAspectRatio="xMidYMid meet"/>`
        : `<circle cx="194" cy="${y + 72}" r="28" fill="rgba(255,255,255,0.08)" stroke="rgba(255,255,255,0.22)" stroke-width="1.5"/>`;

      return `
      <rect x="70" y="${y}" width="940" height="${rowH}" rx="18" fill="rgba(10,16,24,0.80)" stroke="${stroke}" stroke-width="${strokeW}"/>
      <rect x="92" y="${y + 44}" width="52" height="56" rx="12" fill="${rankBg}"/>
      <text x="118" y="${y + 82}" text-anchor="middle" fill="${rankFg}" font-family="${latinFont}" font-size="30" font-weight="900">${idx + 1}</text>
      ${crestSvg}
      <text x="242" y="${y + 68}" fill="#ffffff" font-family="${tiFont}" font-size="30" font-weight="700">${escapeXml(s.nameTi || s.name || '')}</text>
      <text x="242" y="${y + 108}" fill="#94a3b8" font-family="${tiFont}" font-size="22" font-weight="600">${escapeXml(clubTi)}</text>
      <text x="720" y="${y + 88}" text-anchor="middle" fill="#f5a623" font-family="${latinFont}" font-size="46" font-weight="900">${escapeXml(String(s.goals ?? 0))}</text>
      <text x="844" y="${y + 88}" text-anchor="middle" fill="#16c768" font-family="${latinFont}" font-size="36" font-weight="800">${escapeXml(String(s.assists ?? 0))}</text>
      <text x="954" y="${y + 88}" text-anchor="middle" fill="#e2e8f0" font-family="${latinFont}" font-size="34" font-weight="700">${escapeXml(String(s.matches ?? s.played ?? 0))}</text>`;
    })
    .join('');

  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  ${defs}
  ${backdrop}
  ${header}

  <!-- League Pill -->
  <rect x="170" y="152" width="740" height="46" rx="23" fill="rgba(10,16,24,0.72)" stroke="url(#pillBorder)" stroke-width="2"/>
  <text x="540" y="183" text-anchor="middle" fill="#f8fafc" font-family="${tiFont}" font-size="22" font-weight="700">${escapeXml(pillText)}</text>

  ${colHeaderSvg}
  ${rowsSvg}

  ${footer}
</svg>`;
}

function renderPlayerSpotlightPng(player = {}, opts = {}) {
  return renderSvgToPng(buildPlayerSpotlightSvg(player, opts));
}

async function renderPlayerSpotlightPngWithAssets(player = {}, opts = {}) {
  const [headshotDataUri, clubCrestDataUri] = await Promise.all([
    fetchCrestDataUri(player.headshotUrl, opts),
    fetchCrestDataUri(player.clubCrest, opts),
  ]);
  return renderPlayerSpotlightPng(player, { ...opts, headshotDataUri, clubCrestDataUri });
}

function renderScorersTablePng(payload = {}, opts = {}) {
  return renderSvgToPng(buildScorersTableSvg(payload, opts));
}

async function renderScorersTablePngWithCrests(payload = {}, opts = {}) {
  const list = Array.isArray(payload?.scorers) ? payload.scorers.slice(0, 5) : [];
  const crestMap = {};
  await Promise.all(
    list.map(async (s) => {
      if (s?.clubCrest) {
        crestMap[s.clubCrest] = await fetchCrestDataUri(s.clubCrest, opts);
      }
    })
  );
  return renderScorersTablePng(payload, { ...opts, crestMap });
}

module.exports = {
  buildPlayerSpotlightSvg,
  buildScorersTableSvg,
  renderPlayerSpotlightPng,
  renderPlayerSpotlightPngWithAssets,
  renderScorersTablePng,
  renderScorersTablePngWithCrests,
};
