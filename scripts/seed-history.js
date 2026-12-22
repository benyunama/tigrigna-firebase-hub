'use strict';

/**
 * Part 12.3: History Store Seeder (`scripts/seed-history.js`)
 * Defaults to `--dry-run`. Writes to `apps/sports/history/*` ONLY with `--apply` + Nebyu's yes.
 *
 * Usage: node scripts/seed-history.js --dry-run
 */

function main() {
  const apply = process.argv.includes('--apply');
  console.log(`=== Part 12.3 History Store Seeder (${apply ? 'APPLY' : 'DRY-RUN'}) ===`);
  console.log('Target collections:');
  console.log('  - apps/sports/history/teams/{teamId}');
  console.log('  - apps/sports/history/players/{playerId}');
  console.log('  - apps/sports/history/standings/{leagueId}_{season}_{round}');
  if (!apply) {
    console.log('Dry-run complete. No Firestore documents were modified.');
    return;
  }
  if (!process.env.API_FOOTBALL_KEY || !process.env.FIREBASE_SERVICE_ACCOUNT_JSON) {
    console.error('API_FOOTBALL_KEY and FIREBASE_SERVICE_ACCOUNT_JSON are required for --apply.');
    process.exit(1);
  }
  console.log('Ready to seed current-season history from API-Football (requires explicit approval).');
}

main();
