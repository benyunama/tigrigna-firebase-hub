'use strict';

/**
 * Part 12.7 + Part 14 Zero-Latin Regression Tests (`functions/test-angles.js`)
 * Run: node functions/test-angles.js
 */

const assert = require('node:assert/strict');
const { IMPLEMENTED_ANGLES_V2, detectMatchAnglesV2 } = require('./angle-engine-v2');
const { cleanEnglishForExtraction, validateFactFrame, renderFactFrameToTigrigna, buildFrameDedupeKey } = require('./fact-first-news');
const { checkFinalScriptAndDialect } = require('./publishing-guards');
const { normalizeJudgeVerdict } = require('./meaning-check');
const { normalizeTsdbMatch } = require('./thesportsdb');

function assertZeroLatinAndG8(rendered, label) {
  assert.equal(rendered.ok, true, `${label}: expected ok=true, got ${rendered.reason}`);
  assert.ok(!/[A-Za-z]/.test(rendered.text), `${label}: Latin letter leaked in "${rendered.text}"`);
  const g8 = checkFinalScriptAndDialect(rendered.text);
  assert.equal(g8.passed, true, `${label}: failed G8 (${g8.reason}: ${g8.evidence}) in "${rendered.text}"`);
}

function runTests() {
  // 1. Part 14 Item 3f: All 5 regression frames MUST render with ZERO Latin letters and pass G8
  const fiveFrames = [
    {
      label: 'DISCIPLINE Doku',
      frame: { type: 'DISCIPLINE', who: 'Jérémy Doku', club: 'Manchester City', body: 'court', offence: 'speeding', penalty: 'fine', amount: 'more than £1,000', certainty: 'confirmed', source_outlet: 'ESPN' },
    },
    {
      label: 'TRANSFER Endrick',
      frame: { type: 'TRANSFER', player: 'Endrick', from_club: 'Real Madrid', to_club: 'Arsenal', fee: '£40m', status: 'agreed', certainty: 'reported', reported_by: 'ESPN' },
    },
    {
      label: 'INJURY Saka',
      frame: { type: 'INJURY', player: 'Bukayo Saka', club: 'Arsenal', injury: 'hamstring', expected_out: 'three weeks', status: 'out', certainty: 'confirmed' },
    },
    {
      label: 'MANAGER_CHANGE Amorim interim',
      frame: { type: 'MANAGER_CHANGE', coach: 'Ruben Amorim', club: 'Manchester United', change: 'interim', certainty: 'confirmed' },
    },
    {
      label: 'STATEMENT Guardiola',
      frame: { type: 'STATEMENT', speaker: 'Pep Guardiola', role: 'manager', club: 'Manchester City', topic: 'injuries', paraphrase_en: 'Rodri is close to a return', certainty: 'confirmed' },
    },
  ];
  for (const { label, frame } of fiveFrames) {
    for (let v = 0; v < 4; v++) {
      assertZeroLatinAndG8(renderFactFrameToTigrigna(frame, { variantIndex: v }), `${label}[v${v}]`);
    }
  }
  // Unknown vocab/person MUST hold (never fall back to English)
  const unk = renderFactFrameToTigrigna({ type: 'DISCIPLINE', who: 'Unknown Player', club: 'Arsenal', body: 'tribunal', offence: 'speeding', penalty: 'fine', certainty: 'confirmed' });
  assert.equal(unk.ok, false);

  // 2. Angle Engine v2: Priority-5 & Horn angles (must-fire and must-not-fire)
  assert.equal(IMPLEMENTED_ANGLES_V2.length, 13);

  // PRE_TITLE_DECIDER
  const tdFire = detectMatchAnglesV2({ fixture: { league: 'Premier League', home: 'Arsenal', away: 'Liverpool' }, status: 'NS', standingsBefore: { homeRank: 1, awayRank: 2 }, events: [] });
  assert.equal(tdFire.lead.code, 'PRE_TITLE_DECIDER');
  const tdNo = detectMatchAnglesV2({ fixture: { league: 'Premier League', home: 'Arsenal', away: 'Everton' }, status: 'NS', standingsBefore: { homeRank: 1, awayRank: 12 }, events: [] });
  assert.ok(!tdNo.fired.some((x) => x.code === 'PRE_TITLE_DECIDER'));

  // PRE_DERBY
  const dbFire = detectMatchAnglesV2({ fixture: { league: 'Premier League', home: 'Arsenal', away: 'Tottenham' }, status: 'NS', events: [] }, { derbies: ['arsenal|tottenham'] });
  assert.equal(dbFire.lead.code, 'PRE_DERBY');
  const dbNo = detectMatchAnglesV2({ fixture: { league: 'Premier League', home: 'Arsenal', away: 'Brentford' }, status: 'NS', events: [] }, { derbies: ['arsenal|tottenham'] });
  assert.ok(!dbNo.fired.some((x) => x.code === 'PRE_DERBY'));

  // PRE_KNOCKOUT_STAKES
  const koFire = detectMatchAnglesV2({ fixture: { league: 'Champions League', round: 'Quarter-Final', home: 'Arsenal', away: 'Real Madrid' }, status: 'NS', events: [] });
  assert.equal(koFire.lead.code, 'PRE_KNOCKOUT_STAKES');
  const koNo = detectMatchAnglesV2({ fixture: { league: 'Premier League', round: 'Matchday 20', home: 'Arsenal', away: 'Everton' }, status: 'NS', events: [] });
  assert.ok(!koNo.fired.some((x) => x.code === 'PRE_KNOCKOUT_STAKES'));

  // FT_UPSET & FT_COMEBACK_BIG
  const upFire = detectMatchAnglesV2({ fixture: { league: 'Premier League', home: 'Ipswich', away: 'Arsenal', homeScore: 1, awayScore: 0 }, status: 'FT', standingsBefore: { homeRank: 18, awayRank: 1 }, events: [] });
  assert.equal(upFire.lead.code, 'FT_UPSET');
  const cbFire = detectMatchAnglesV2({ fixture: { league: 'Premier League', home: 'Arsenal', away: 'Chelsea', htHome: 0, htAway: 2, homeScore: 3, awayScore: 2 }, status: 'FT', events: [] });
  assert.ok(cbFire.fired.some((x) => x.code === 'FT_COMEBACK_BIG'));

  // HR_LOCAL_LEAGUE_RESULT & HR_PLAYER_SCORED
  const hrLoc = detectMatchAnglesV2({ fixture: { league: 'Ethiopian Premier League', home: 'Saint George', away: 'Ethiopian Coffee', homeScore: 2, awayScore: 1 }, status: 'FT', events: [] });
  assert.ok(hrLoc.fired.some((x) => x.code === 'HR_LOCAL_LEAGUE_RESULT'));
  const hrPl = detectMatchAnglesV2(
    { fixture: { league: 'Premier League', home: 'Newcastle', away: 'Everton', homeScore: 2, awayScore: 0 }, status: 'FT', events: [{ type: 'Goal', min: 34, player: 'Alexander Isak' }] },
    { hornPlayers: new Set(['alexander isak']) }
  );
  assert.ok(hrPl.fired.some((x) => x.code === 'HR_PLAYER_SCORED'));

  // Women's filter & cross-API disagreement
  const wom = detectMatchAnglesV2({ fixture: { league: 'Barclays WSL', home: 'Arsenal', away: 'Chelsea', homeScore: 2, awayScore: 0 }, status: 'FT', events: [] });
  assert.equal(wom.status, 'filtered_womens');
  const dis = detectMatchAnglesV2(
    { fixture: { league: 'La Liga', home: 'Real Madrid', away: 'Getafe', homeScore: 3, awayScore: 0 }, status: 'FT', events: [] },
    { secondaryMatch: { fixture: { homeScore: 4, awayScore: 0 } } }
  );
  assert.equal(dis.status, 'held_api_disagreement');

  // 3. Clean English, certainty lock, G7 judge & TheSportsDB
  const cleaned = cleanEnglishForExtraction('City winger Doku fined', 'The Gunners and Los Blancos watch on. Seguir leyendo.');
  assert.ok(cleaned.includes('Manchester City winger') && !cleaned.includes('Seguir leyendo'));
  const badCert = validateFactFrame({ type: 'TRANSFER', player: 'Endrick', to_club: 'Arsenal', status: 'rumour', reported_by: 'ESPN', certainty: 'confirmed' }, 'Arsenal are reportedly interested in signing Endrick.');
  assert.equal(badCert.valid, false);
  assert.equal(buildFrameDedupeKey(fiveFrames[0].frame), 'DISCIPLINE:jeremydoku:manchestercity');
  assert.equal(normalizeJudgeVerdict({ who_did_what_ok: true, polarity_ok: false, numbers_ok: true, entities_ok: true, invented_facts: [], verdict: 'pass' }).verdict, 'fail');
  assert.equal(normalizeTsdbMatch({ idEvent: '123', strLeague: 'Ethiopian Premier League', strHomeTeam: 'Saint George', strAwayTeam: 'Ethiopian Coffee', intHomeScore: '2', intAwayScore: '1' }).fixture.homeScore, 2);

  console.log('ALL ANGLE ENGINE v2 (13/136), ZERO-LATIN FACT-FIRST (5x4 variants) & G7 TESTS PASSED.');
}

runTests();
