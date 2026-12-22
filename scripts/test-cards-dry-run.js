'use strict';

/**
 * Local read-only dry-run script for Fiska Sport 3D Logo + Stadium Backdrop + Match/Player/Scorers PNG cards.
 * Writes ZERO Firestore docs and posts ZERO Telegram messages.
 *
 * Usage: node scripts/test-cards-dry-run.js
 */

const fs = require('node:fs');
const path = require('node:path');
const { renderMatchStatCardPng } = require('../functions/match-card-renderer');
const { renderPlayerSpotlightPng, renderScorersTablePng } = require('../functions/player-card-renderer');
const {
  formatPlayerCardCaptionHtml,
  formatScorersTableCaptionHtml,
  LEON_FOOTBALL_WEB_URL,
} = require('../functions/telegram-publisher');

function main() {
  const tmpDir = path.join(__dirname, '..', 'tmp');
  fs.mkdirSync(tmpDir, { recursive: true });

  // 1. Match stat card
  const sampleMatch = {
    fixtureId: 'dryrun_match_1',
    comp: 'PD',
    matchday: 17,
    dateTi: '20 ታሕሳስ 2026',
    home: 'Deportivo Alavés',
    away: 'Real Madrid',
    homeScore: 0,
    awayScore: 3,
    htHome: 0,
    htAway: 1,
    scorers: [
      { min: 20, player: 'Kylian Mbappé (P)' },
      { min: 65, player: 'Kylian Mbappé (Arda Güler)' },
      { min: 78, player: 'Jude Bellingham (Kylian Mbappé)' },
    ],
    stats: {
      poss: [38, 62],
      shots: [7, 18],
      sot: [2, 8],
      passes: [312, 568],
      corners: [3, 7],
      fouls: [14, 9],
      saves: [5, 2],
    },
    homeFormation: '4-4-2',
    awayFormation: '4-3-3',
    homeLineup: ['Sivera', 'Tenaglia', 'Abqar', 'Sedlar', 'Manu Sánchez', 'Vicente', 'Blanco', 'Guevara', 'Rioja', 'Kike García', 'Toni Martínez'],
    awayLineup: ['Courtois', 'Vázquez', 'Rüdiger', 'Tchouaméni', 'Mendy', 'Valverde', 'Camavinga', 'Bellingham', 'Güler', 'Mbappé', 'Vinícius Jr'],
  };
  const matchPng = renderMatchStatCardPng(sampleMatch, { verbose: true });
  const matchOut = path.join(tmpDir, 'fiska-match-card-check.png');
  fs.writeFileSync(matchOut, matchPng);

  // 2. Player spotlight card (Mode A: 2 goals, 1 assist, 6 shots, 4 on target, 90', 18 matches)
  const samplePlayer = {
    fixtureId: 'dryrun_match_1',
    playerId: 'mbappe_9',
    mode: 'MOTM',
    name: 'Kylian Mbappé',
    club: 'Real Madrid',
    comp: 'PD',
    scorelineTi: 'ላ ሊጋ  •  ደፖርቲቮ 0-3 ሪያል ማድሪድ',
    jerseyNumber: 9,
    goals: 2,
    assists: 1,
    shots: 6,
    shotsOnTarget: 4,
    minutes: 90,
    matches: 18,
  };
  const playerPng = renderPlayerSpotlightPng(samplePlayer, { verbose: true });
  const playerOut = path.join(tmpDir, 'fiska-player-card-check.png');
  fs.writeFileSync(playerOut, playerPng);

  // 3. Top 5 Scorers Leaderboard Table (Mode C)
  const sampleScorers = {
    comp: 'PL',
    seasonLabel: '2026/27',
    scorers: [
      { name: 'Erling Haaland', club: 'Manchester City', goals: 19, assists: 3, matches: 17 },
      { name: 'Mohamed Salah', club: 'Liverpool', goals: 16, assists: 9, matches: 17 },
      { name: 'Cole Palmer', club: 'Chelsea', goals: 14, assists: 6, matches: 17 },
      { name: 'Bukayo Saka', club: 'Arsenal', goals: 12, assists: 8, matches: 17 },
      { name: 'Alexander Isak', club: 'Newcastle United', goals: 11, assists: 4, matches: 16 },
    ],
  };
  const scorersPng = renderScorersTablePng(sampleScorers, { verbose: true });
  const scorersOut = path.join(tmpDir, 'fiska-scorers-table-check.png');
  fs.writeFileSync(scorersOut, scorersPng);

  console.log('\n=== DRY-RUN PNG OUTPUTS ===');
  console.log(`1. ${matchOut} (${(matchPng.length / 1024).toFixed(1)} KB)`);
  console.log(`2. ${playerOut} (${(playerPng.length / 1024).toFixed(1)} KB)`);
  console.log(`3. ${scorersOut} (${(scorersPng.length / 1024).toFixed(1)} KB)`);

  console.log('\n=== TELEGRAM HTML CAPTIONS ===');
  console.log('--- Match Card Caption ---');
  console.log(
    `<b>ፊስካ ስፖርት</b> | 📊 <b>ደፖርቲቮ 0ብ3 ሪያል ማድሪድ</b>\nላ ሊጋ · 20' Kylian Mbappé (P) · 65' Kylian Mbappé (Arda Güler) · 78' Jude Bellingham (Kylian Mbappé)\n<a href="${LEON_FOOTBALL_WEB_URL}?tab=results">@FiskaSport</a>`
  );
  console.log('\n--- Player Card Caption ---');
  console.log(formatPlayerCardCaptionHtml(samplePlayer));
  console.log('\n--- Top 5 Scorers Caption ---');
  console.log(formatScorersTableCaptionHtml(sampleScorers));
}

main();
