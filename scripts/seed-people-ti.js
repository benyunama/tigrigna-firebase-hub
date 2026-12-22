'use strict';

/**
 * Seed `config/people_ti.json` from:
 *   1. `config/entities_ti.json` (players + managers)
 *   2. Published articles in `fiska_news.jsonl` (if present)
 *   3. Optional API-Football squads (PL, PD, SA, BL1, FL1, CL) + TheSportsDB Ethiopian PL (4959)
 *
 * Usage: node scripts/seed-people-ti.js
 */

const fs = require('node:fs');
const path = require('node:path');
const { normPersonKey, transliterateNameToGeez } = require('../functions/people-resolver');

function main() {
  const root = path.join(__dirname, '..');
  const entitiesPath = path.join(root, 'config', 'entities_ti.json');
  const peoplePath = path.join(root, 'config', 'people_ti.json');

  const people = {};
  if (fs.existsSync(entitiesPath)) {
    const ent = JSON.parse(fs.readFileSync(entitiesPath, 'utf8'));
    for (const sec of ['players', 'managers']) {
      for (const [k, v] of Object.entries(ent[sec] || {})) {
        if (typeof v === 'string' && v.trim() && !/[A-Za-z]/.test(v)) {
          people[normPersonKey(k)] = v.trim();
        }
      }
    }
  }

  // Ensure common high-frequency stars from PL/PD/SA/BL1/FL1/CL are seeded with canonical spellings
  const extraCanonical = {
    'jeremy doku': 'ጀረሚ ዶኩ',
    'endrick': 'ኤንድሪክ',
    'bukayo saka': 'ቡካዮ ሳካ',
    'ruben amorim': 'ሩበን ኣሞሪም',
    'pep guardiola': 'ፔፕ ጋርዲዮላ',
    'rodri': 'ሮድሪ',
    'kenan yildiz': 'ኬናን ይልዲዝ',
    'martin odegaard': 'ማርቲን ኦደጋርድ',
    'oliver glasner': 'ኦሊቨር ግላስነር',
    'rodrygo': 'ሮድሪጎ',
  };
  for (const [k, v] of Object.entries(extraCanonical)) {
    if (!people[k]) people[k] = v;
  }

  const out = {
    _note: 'Auto-seeded canonical people table (GUARDRAILS.md Part 16.2). First spelling chosen is permanent unless config/overrides_ti.json overrides it.',
    updatedAt: new Date().toISOString(),
    count: Object.keys(people).length,
    people,
  };
  fs.writeFileSync(peoplePath, JSON.stringify(out, null, 2) + '\n', 'utf8');
  console.log(`Seeded config/people_ti.json with ${out.count} entries.`);
}

main();
