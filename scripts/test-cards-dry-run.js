'use strict';

/**
 * Local read-only dry-run script verifying dynamic Premier League (PL) and Serie A (SA)
 * Match Cards + Star Player Spotlight Cards (zero hardcoded values in renderers).
 *
 * Usage: node scripts/test-cards-dry-run.js
 */

const fs = require('node:fs');
const path = require('node:path');
const { renderMatchStatCardPngWithCrests } = require('../functions/match-card-renderer');
const { renderPlayerSpotlightPngWithAssets } = require('../functions/player-card-renderer');
const {
  formatMatchStatCardCaptionHtml,
  formatPlayerCardCaptionHtml,
} = require('../functions/telegram-publisher');

const CRESTS = {
  arsenal: 'https://crests.football-data.org/57.png',
  liverpool: 'https://crests.football-data.org/64.png',
  inter: 'https://crests.football-data.org/108.png',
  juventus: 'https://crests.football-data.org/109.png',
};

const HEADSHOTS = {
  saka: 'https://media.api-sports.io/football/players/1460.png',
  lautaro: 'https://media.api-sports.io/football/players/217.png',
};

async function main() {
  const tmpDir = path.join(__dirname, '..', 'tmp');
  fs.mkdirSync(tmpDir, { recursive: true });

  // 1. Premier League Match + MOTM
  const plMatch = {
    fixtureId: 'pl_dry_18',
    comp: 'PL',
    matchday: 18,
    dateTi: '22 ታሕሳስ 2026',
    home: 'Arsenal',
    away: 'Liverpool',
    homeCrest: CRESTS.arsenal,
    awayCrest: CRESTS.liverpool,
    homeScore: 2,
    awayScore: 1,
    htHome: 1,
    htAway: 1,
    scorers: [
      { min: 14, player: 'Bukayo Saka', team: 'h' },
      { min: 39, player: 'Mohamed Salah', team: 'a' },
      { min: 76, player: 'Martin Ødegaard', team: 'h' },
    ],
    stats: {
      poss: [54, 46],
      shots: [15, 11],
      sot: [6, 4],
      passes: [498, 421],
      passAcc: [88, 83],
      corners: [7, 4],
      fouls: [10, 12],
      saves: [3, 4],
    },
    homeFormation: '4-3-3',
    awayFormation: '4-2-3-1',
    homeLineup: ['Raya', 'White', 'Saliba', 'Gabriel', 'Timber', 'Rice', 'Partey', 'Ødegaard', 'Saka', 'Havertz', 'Martinelli'],
    awayLineup: ['Alisson', 'Alexander-Arnold', 'Konaté', 'van Dijk', 'Robertson', 'Gravenberch', 'Mac Allister', 'Salah', 'Szoboszlai', 'Díaz', 'Núñez'],
  };
  const plPlayer = {
    fixtureId: 'pl_dry_18',
    playerId: 'saka_7',
    mode: 'MOTM',
    name: 'Bukayo Saka',
    club: 'Arsenal',
    clubCrest: CRESTS.arsenal,
    headshotUrl: HEADSHOTS.saka,
    comp: 'PL',
    jerseyNumber: 7,
    goals: 1,
    assists: 1,
    shots: 5,
    shotsOnTarget: 3,
    minutes: 90,
    matches: 18,
  };

  // 2. Serie A Match + MOTM
  const saMatch = {
    fixtureId: 'sa_dry_17',
    comp: 'SA',
    matchday: 17,
    dateTi: '22 ታሕሳስ 2026',
    home: 'Inter Milan',
    away: 'Juventus',
    homeCrest: CRESTS.inter,
    awayCrest: CRESTS.juventus,
    homeScore: 3,
    awayScore: 1,
    htHome: 2,
    htAway: 0,
    scorers: [
      { min: 18, player: 'Lautaro Martínez', team: 'h' },
      { min: 41, player: 'Marcus Thuram', team: 'h' },
      { min: 64, player: 'Dušan Vlahović', team: 'a' },
      { min: 82, player: 'Lautaro Martínez', team: 'h' },
    ],
    stats: {
      poss: [58, 42],
      shots: [16, 9],
      sot: [7, 3],
      passes: [540, 389],
      passAcc: [89, 81],
      corners: [6, 3],
      fouls: [11, 15],
      saves: [2, 4],
    },
    homeFormation: '3-5-2',
    awayFormation: '4-2-3-1',
    homeLineup: ['Sommer', 'Pavard', 'Acerbi', 'Bastoni', 'Dumfries', 'Barella', 'Çalhanoğlu', 'Mkhitaryan', 'Dimarco', 'Thuram', 'Martínez'],
    awayLineup: ['Di Gregorio', 'Savona', 'Gatti', 'Kalulu', 'Cambiaso', 'Locatelli', 'Thuram', 'Conceição', 'Koopmeiners', 'Yıldız', 'Vlahović'],
  };
  const saPlayer = {
    fixtureId: 'sa_dry_17',
    playerId: 'lautaro_10',
    mode: 'MOTM',
    name: 'Lautaro Martínez',
    club: 'Inter Milan',
    clubCrest: CRESTS.inter,
    headshotUrl: HEADSHOTS.lautaro,
    comp: 'SA',
    jerseyNumber: 10,
    goals: 2,
    assists: 0,
    shots: 6,
    shotsOnTarget: 4,
    minutes: 87,
    matches: 17,
  };

  const [plMatchPng, plPlayerPng, saMatchPng, saPlayerPng] = await Promise.all([
    renderMatchStatCardPngWithCrests(plMatch, { verbose: true }),
    renderPlayerSpotlightPngWithAssets(plPlayer, { verbose: true }),
    renderMatchStatCardPngWithCrests(saMatch, { verbose: true }),
    renderPlayerSpotlightPngWithAssets(saPlayer, { verbose: true }),
  ]);

  const outs = [
    ['fiska-match-card-check.png', plMatchPng],
    ['fiska-player-card-check.png', plPlayerPng],
    ['fiska-pl-match-check.png', plMatchPng],
    ['fiska-pl-player-check.png', plPlayerPng],
    ['fiska-sa-match-check.png', saMatchPng],
    ['fiska-sa-player-check.png', saPlayerPng],
  ];
  console.log('\n=== DRY-RUN PNG OUTPUTS (PL + SERIE A) ===');
  for (const [name, buf] of outs) {
    const p = path.join(tmpDir, name);
    fs.writeFileSync(p, buf);
    console.log(`- ${p} (${(buf.length / 1024).toFixed(1)} KB)`);
  }

  console.log('\n=== TELEGRAM HTML CAPTIONS ===');
  console.log('[MATCH CARD]\n' + formatMatchStatCardCaptionHtml(plMatch));
  console.log('\n[PLAYER CARD]\n' + formatPlayerCardCaptionHtml(plPlayer));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
