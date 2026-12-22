'use strict';

/**
 * Fiska Sport (`ፊስካ ስፖርት`) Star Player Spotlight PNG Renderer (1080x1350)
 * ------------------------------------------------------------------------
 * Uses `functions/assets/template-player-bg.png` as the pre-rendered broadcast master
 * background (header, footer, stadium beams, and all 6 frosted glass stat tiles are
 * baked in) and stamps ONLY live player photo, identity, and 6 stats on top.
 */

const { Resvg } = require('@resvg/resvg-js');
const { trClubTi } = require('./tigrigna-nlg-templates');
const {
  loadAssetDataUri,
  getBundledFontFiles,
  escapeXml,
  fetchCrestDataUri,
} = require('./match-card-renderer');

let CACHED_PLAYER_BG = null;
function loadPlayerMasterBg({ verbose = false } = {}) {
  if (CACHED_PLAYER_BG !== null) return CACHED_PLAYER_BG;
  CACHED_PLAYER_BG = loadAssetDataUri('template-player-bg', { required: true, verbose });
  return CACHED_PLAYER_BG;
}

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

function buildPlayerSpotlightSvg(player = {}, { headshotDataUri = '', clubCrestDataUri = '', verbose = false } = {}) {
  const W = 1080;
  const H = 1350;
  const tiFont = 'Noto Sans Ethiopic, Noto Sans, sans-serif';
  const latinFont = 'Noto Sans, Noto Sans Ethiopic, sans-serif';
  const masterBg = loadPlayerMasterBg({ verbose });

  const mode = String(player.mode || 'MOTM').toUpperCase();
  const badgeTi = mode === 'TOP_SCORER' ? 'መራሒ ሸቶታት' : 'ኮኾብ ጸወታ';
  const playerName = String(player.nameTi || player.name || 'Player').trim();
  const clubTi = trClubTi(player.club || player.team || '');
  const jersey = String(player.jerseyNumber ?? player.number ?? '').trim();

  // Always clip fetched player headshots inside the centered glowing circular portrait medallion
  // so white-background headshots never show as a white square and white jerseys stay intact.
  let portraitSvg = '';
  if (headshotDataUri) {
    const safeH = escapeXml(headshotDataUri);
    portraitSvg = `
    <circle cx="540" cy="342" r="127" fill="none" stroke="url(#rimBorder)" stroke-width="5" opacity="0.55" filter="url(#medallionGlow)"/>
    <image href="${safeH}" xlink:href="${safeH}" x="418" y="220" width="244" height="244" clip-path="url(#circlePortraitClip)" preserveAspectRatio="xMidYMin slice"/>
    <circle cx="540" cy="342" r="124" fill="none" stroke="url(#rimBorder)" stroke-width="3.5" filter="url(#crestShadow)"/>`;
  } else if (clubCrestDataUri) {
    const safeC = escapeXml(clubCrestDataUri);
    portraitSvg = `<image href="${safeC}" xlink:href="${safeC}" x="454" y="245" width="172" height="172" filter="url(#crestShadow)" preserveAspectRatio="xMidYMid meet"/>`;
  }

  // Small transparent club crest (NO circle) + #jersey badge beside portrait
  const crestOverlay = clubCrestDataUri && headshotDataUri
    ? `<image href="${escapeXml(clubCrestDataUri)}" xlink:href="${escapeXml(clubCrestDataUri)}" x="240" y="300" width="88" height="88" filter="url(#crestShadow)" preserveAspectRatio="xMidYMid meet"/>`
    : '';
  const jerseyOverlay = jersey
    ? `<text x="790" y="364" text-anchor="middle" fill="#f5a623" font-family="${latinFont}" font-size="64" font-weight="900" filter="url(#crestShadow)">#${escapeXml(jersey)}</text>`
    : '';

  const sixthLabel = player.rating !== undefined && player.rating !== null && player.rating !== '' ? 'ምዘና' : 'ግጥማት';
  const sixthValue = player.rating !== undefined && player.rating !== null && player.rating !== ''
    ? String(player.rating)
    : String(player.matches ?? player.played ?? 0);

  const tiles = [
    { label: 'ሸቶታት', val: String(player.goals ?? 0), accent: '#f5a623' },
    { label: 'ሓገዝ', val: String(player.assists ?? 0), accent: '#16c768' },
    { label: 'ፈተነታት', val: String(player.shots ?? 0), accent: '#ffffff' },
    { label: 'ፍጹም ቅላዕ', val: String(player.penalties ?? player.shotsOnTarget ?? 0), accent: '#ffffff' },
    { label: 'ዝተጻወቶ ደቓይቕ', val: `${player.minutes ?? 90}'`, accent: '#ffffff' },
    { label: sixthLabel, val: sixthValue, accent: '#f5a623' },
  ];

  // 2 columns x 3 rows aligned dead-center inside the 6 baked frosted-glass tiles
  // Left col ~29% (313), right col ~71% (767); rows: 56%-66% (822), 68%-78% (984), 80%-90% (1146)
  const colCenters = [313, 767];
  const rowCenters = [815, 977, 1139];
  const statsSvg = tiles
    .map((t, idx) => {
      const cx = colCenters[idx % 2];
      const cy = rowCenters[Math.floor(idx / 2)];
      return `
      <text x="${cx}" y="${cy}" text-anchor="middle" fill="${t.accent}" font-family="${latinFont}" font-size="58" font-weight="900">${escapeXml(t.val)}</text>
      <text x="${cx}" y="${cy + 40}" text-anchor="middle" fill="#e2e8f0" font-family="${tiFont}" font-size="22" font-weight="700">${escapeXml(t.label)}</text>`;
    })
    .join('');

  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <defs>
    <linearGradient id="rimBorder" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#16c768"/>
      <stop offset="100%" stop-color="#f5a623"/>
    </linearGradient>
    <clipPath id="circlePortraitClip"><circle cx="540" cy="342" r="122"/></clipPath>
    <filter id="medallionGlow" x="-25%" y="-25%" width="150%" height="150%">
      <feGaussianBlur stdDeviation="8"/>
    </filter>
    <filter id="crestShadow" x="-20%" y="-20%" width="140%" height="140%">
      <feDropShadow dx="0" dy="5" stdDeviation="6" flood-color="#000000" flood-opacity="0.7"/>
    </filter>
  </defs>

  <!-- Pre-rendered Broadcast Master Template (header, footer, beams & 6 glass tiles baked in) -->
  <image href="${masterBg.dataUri}" xlink:href="${masterBg.dataUri}" x="0" y="0" width="${W}" height="${H}" preserveAspectRatio="xMidYMid slice"/>

  <!-- Subtle Mode Tag in Top-Right -->
  <text x="990" y="92" text-anchor="end" fill="#fef3c7" font-family="${tiFont}" font-size="24" font-weight="700">${escapeXml(badgeTi)}</text>

  <!-- Real Player Portrait + Transparent Club Crest + Jersey -->
  ${portraitSvg}
  ${crestOverlay}
  ${jerseyOverlay}

  <!-- Player Name & Tigrigna Club (cleanly above row 1 of the 2x3 tiles) -->
  <text x="540" y="532" text-anchor="middle" fill="#ffffff" font-family="${tiFont}" font-size="52" font-weight="900" filter="url(#crestShadow)">${escapeXml(playerName)}</text>
  <text x="540" y="578" text-anchor="middle" fill="#16c768" font-family="${tiFont}" font-size="28" font-weight="700" filter="url(#crestShadow)">${escapeXml(clubTi)}</text>

  <!-- 6 Stats Centered Inside Baked 2x3 Glass Tiles -->
  ${statsSvg}
</svg>`;
}

function renderPlayerSpotlightPng(player = {}, opts = {}) {
  return renderSvgToPng(buildPlayerSpotlightSvg(player, opts));
}

async function renderPlayerSpotlightPngWithAssets(player = {}, opts = {}) {
  const [headshotDataUri, clubCrestDataUri] = await Promise.all([
    fetchCrestDataUri(player.headshotUrl, { ...opts, verbose: true }),
    fetchCrestDataUri(player.clubCrest, { ...opts, verbose: true }),
  ]);
  if (player.headshotUrl && !headshotDataUri) {
    console.warn(`[card] WARNING: player headshot failed to load (${player.headshotUrl}) — falling back to club crest.`);
  }
  return renderPlayerSpotlightPng(player, { ...opts, headshotDataUri, clubCrestDataUri });
}

module.exports = {
  loadPlayerMasterBg,
  buildPlayerSpotlightSvg,
  renderPlayerSpotlightPng,
  renderPlayerSpotlightPngWithAssets,
};
