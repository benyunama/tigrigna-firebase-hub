'use strict';

/**
 * Part 12.1: Angle coverage map generator (report only; changes nothing in story-angle-engine.js).
 * Usage: node scripts/generate-angle-coverage.js
 */

const fs = require('node:fs');
const path = require('node:path');

function main() {
  const root = path.join(__dirname, '..');
  const catalog = JSON.parse(fs.readFileSync(path.join(root, 'config', 'angles_catalog.json'), 'utf8'));
  const engineSrc = fs.readFileSync(path.join(root, 'functions', 'story-angle-engine.js'), 'utf8');
  const tmplSrc = fs.readFileSync(path.join(root, 'functions', 'tigrigna-nlg-templates.js'), 'utf8');

  const engineCodesFound = new Set();
  for (const m of engineSrc.matchAll(/['"]([A-Z][A-Z0-9_]{3,})['"]/g)) engineCodesFound.add(m[1]);
  for (const m of tmplSrc.matchAll(/['"]([A-Z][A-Z0-9_]{3,})['"]/g)) engineCodesFound.add(m[1]);

  let implemented = 0;
  let partial = 0;
  let missing = 0;
  const rows = [];

  for (const a of catalog.angles) {
    const guessed = Array.isArray(a.existing_engine_codes) ? a.existing_engine_codes : [];
    const verifiedMatches = guessed.filter((c) => engineCodesFound.has(c));
    let status;
    let notes;
    if (verifiedMatches.length > 0) {
      const apiEps = Array.isArray(a.sources?.api_football) ? a.sources.api_football : [];
      const needsNewData =
        (Array.isArray(a.sources?.thesportsdb) && a.sources.thesportsdb.length > 0) ||
        apiEps.some((ep) =>
          ['/odds', '/predictions', '/coachs', '/transfers', '/sidelined', '/trophies', '/players/topscorers', '/players/topassists'].includes(ep)
        );
      if (needsNewData || a.needs_history) {
        status = 'partly implemented';
        partial++;
        notes = `Engine has ${verifiedMatches.join(', ')}; differs on history/API-Football/TheSportsDB data or thresholds`;
      } else {
        status = 'already implemented';
        implemented++;
        notes = `Engine has ${verifiedMatches.join(', ')} in story-angle-engine.js / tigrigna-nlg-templates.js`;
      }
    } else {
      status = 'missing';
      missing++;
      notes = `No detector in story-angle-engine.js (needs ${a.trigger_fn || 'new detector'})`;
    }
    rows.push(`| \`${a.code}\` | ${a.group} | ${a.priority} | ${status} | ${verifiedMatches.join(', ') || '—'} | ${notes} |`);
  }

  const md = [
    '# Angle Coverage Map (Part 12.1)',
    '',
    `Generated from \`config/angles_catalog.json\` (${catalog.angles.length} angles) vs \`functions/story-angle-engine.js\` and \`functions/tigrigna-nlg-templates.js\` (report only; no engine changes).`,
    '',
    '## Summary',
    `- **Total catalog angles:** ${catalog.angles.length}`,
    `- **Already implemented:** ${implemented}`,
    `- **Partly implemented:** ${partial}`,
    `- **Missing:** ${missing}`,
    '',
    '## Data Sources: Today vs. Paid APIs',
    '| Source | Status Today | Notes |',
    '|---|---|---|',
    '| `football-data.org` | Active (primary spine) | Fixtures, results, standings, squads (`functions/pl-ucl-data-sources.js`) |',
    '| `ESPN` public JSON | Active | Match summary/events/stats & soccer news |',
    '| `FPL` bootstrap-static | Active | PL player stats, xG/xA, injuries/availability |',
    '| `FotMob` / `ClubElo` | Active (optional/enrichment) | Projections / ratings where available |',
    '| `API-Football` (paid) | Partial (3 endpoints only) | `functions/api-football.js` currently calls only `/fixtures`, `/fixtures/headtohead`, `/injuries` (budget 12 calls/sync). Missing: `/fixtures/events`, `/fixtures/statistics`, `/fixtures/lineups`, `/fixtures/players`, `/standings`, `/players/topscorers`, `/players/topassists`, `/sidelined`, `/transfers`, `/coachs`, `/trophies`, `/odds`, `/predictions`. |',
    '| `TheSportsDB` (paid) | Not used yet | No adapter in repo. Needed for TV (`lookuptv`, `eventstv`), highlights, birthdays/honours/milestones, and Ethiopian Premier League (league 4959). |',
    '| Ethiopia / Eritrea API coverage | **Unverified locally** | Requires live `API_FOOTBALL_KEY` query to `/leagues?country=Ethiopia` & national-team fixtures (not guessed). |',
    '',
    `## Per-Angle Coverage (${catalog.angles.length} rows)`,
    '| Catalog Code | Group | Prio | Status | Verified Engine Code(s) | Notes |',
    '|---|---|---|---|---|---|',
    ...rows,
    '',
  ].join('\n');

  fs.writeFileSync(path.join(root, 'angle_coverage.md'), md, 'utf8');
  console.log('Wrote angle_coverage.md:', { total: catalog.angles.length, implemented, partial, missing });
}

main();
