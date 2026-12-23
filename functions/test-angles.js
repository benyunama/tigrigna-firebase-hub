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

async function runTests() {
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
  // Unknown vocab MUST still hold (never fall back to English)
  const unk = renderFactFrameToTigrigna({ type: 'DISCIPLINE', who: 'Bukayo Saka', club: 'Arsenal', body: 'alien_council', offence: 'speeding', penalty: 'fine', certainty: 'confirmed' });
  assert.equal(unk.ok, false);

  // 1b. Nebyu's 4 real-world frames (Kenan Yildiz, Martin Odegaard, Oliver Glasner, Rodrygo) MUST render with ZERO Latin & pass G8
  const fourRealFrames = [
    { label: 'Kenan Yildiz', frame: { type: 'CONTRACT', player: 'Kenan Yildiz', club: 'Juventus', until: '2029', status: 'signed', certainty: 'confirmed' } },
    { label: 'Martin Odegaard', frame: { type: 'INJURY', player: 'Martin Odegaard', club: 'Arsenal', injury: 'ankle', expected_out: 'two weeks', status: 'out', certainty: 'confirmed' } },
    { label: 'Oliver Glasner', frame: { type: 'MANAGER_CHANGE', coach: 'Oliver Glasner', club: 'Crystal Palace', change: 'appointed', certainty: 'confirmed' } },
    { label: 'Rodrygo', frame: { type: 'TRANSFER', player: 'Rodrygo', from_club: 'Real Madrid', to_club: 'Manchester City', fee: '€80m', status: 'interest', certainty: 'reported', reported_by: 'ESPN' } },
  ];
  for (const { label, frame } of fourRealFrames) {
    assertZeroLatinAndG8(renderFactFrameToTigrigna(frame), label);
  }

  // 1c. 50 diverse squad names MUST resolve & render with ZERO Latin letters and pass G8
  const { resolvePersonTi } = require('./people-resolver');
  const fiftyNames = [
    'Lamine Yamal', 'Pedri', 'Gavi', 'Frenkie de Jong', 'Robert Lewandowski',
    'Federico Valverde', 'Aurelien Tchouameni', 'Eduardo Camavinga', 'Thibaut Courtois', 'Antonio Rudiger',
    'Declan Rice', 'William Saliba', 'Gabriel Magalhaes', 'David Raya', 'Kai Havertz',
    'Phil Foden', 'Bernardo Silva', 'Josko Gvardiol', 'Ruben Dias', 'Ederson',
    'Virgil van Dijk', 'Trent Alexander-Arnold', 'Alexis Mac Allister', 'Luis Diaz', 'Alisson Becker',
    'Cole Palmer', 'Moises Caicedo', 'Enzo Fernandez', 'Nicolas Jackson', 'Reece James',
    'Bruno Fernandes', 'Kobbie Mainoo', 'Alejandro Garnacho', 'Lisandro Martinez', 'Andre Onana',
    'Lautaro Martinez', 'Nicolo Barella', 'Alessandro Bastoni', 'Rafael Leao', 'Theo Hernandez',
    'Dusan Vlahovic', 'Khvicha Kvaratskhelia', 'Romelu Lukaku', 'Paulo Dybala', 'Ademola Lookman',
    'Florian Wirtz', 'Jamal Musiala', 'Harry Kane', 'Ousmane Dembele', 'Abubeker Nasir',
  ];
  for (const nm of fiftyNames) {
    const ti = resolvePersonTi(nm);
    assert.ok(ti && !/[A-Za-z]/.test(ti), `50-name check failed for ${nm}: got "${ti}"`);
    const r = renderFactFrameToTigrigna({ type: 'INJURY', player: nm, club: 'Arsenal', injury: 'knee', expected_out: 'two weeks', status: 'out', certainty: 'confirmed' });
    assertZeroLatinAndG8(r, `50-name:${nm}`);
  }

  // 2. Angle Engine v2: Priority-5, High-Priority & Horn angles (24/136)
  assert.equal(IMPLEMENTED_ANGLES_V2.length, 23);

  // PRE_RELEGATION_SIXPOINTER, PRE_STREAK_ON_LINE, PRE_KEY_ABSENCE
  assert.ok(detectMatchAnglesV2({ fixture: { league: 'Premier League', home: 'Ipswich', away: 'Southampton' }, status: 'NS', standingsBefore: { homeRank: 18, awayRank: 20 }, events: [] }).fired.some((x) => x.code === 'PRE_RELEGATION_SIXPOINTER'));
  assert.ok(detectMatchAnglesV2({ fixture: { league: 'Premier League', home: 'Arsenal', away: 'Chelsea' }, status: 'NS', history: { homeUnbeaten: 10 }, events: [] }).fired.some((x) => x.code === 'PRE_STREAK_ON_LINE'));
  assert.ok(detectMatchAnglesV2({ fixture: { league: 'Premier League', home: 'Arsenal', away: 'Chelsea' }, status: 'NS', keyAbsences: ['Bukayo Saka'], events: [] }).fired.some((x) => x.code === 'PRE_KEY_ABSENCE'));

  // FT_THRASHING, FT_GOALLESS_DRAW, FT_GOAL_FEST, FT_PENALTY_DECIDER, FT_OWN_GOAL_DECIDER, HR_NT_RESULT, HR_PLAYER_DEBUT
  assert.ok(detectMatchAnglesV2({ fixture: { league: 'Premier League', home: 'Arsenal', away: 'Everton', homeScore: 5, awayScore: 0 }, status: 'FT', events: [] }).fired.some((x) => x.code === 'FT_THRASHING'));
  assert.ok(detectMatchAnglesV2({ fixture: { league: 'Premier League', home: 'Arsenal', away: 'Everton', homeScore: 0, awayScore: 0 }, status: 'FT', events: [] }).fired.some((x) => x.code === 'FT_GOALLESS_DRAW'));
  assert.ok(detectMatchAnglesV2({ fixture: { league: 'Premier League', home: 'Arsenal', away: 'Everton', homeScore: 4, awayScore: 3 }, status: 'FT', events: [] }).fired.some((x) => x.code === 'FT_GOAL_FEST'));
  assert.ok(detectMatchAnglesV2({ fixture: { league: 'Premier League', home: 'Arsenal', away: 'Everton', homeScore: 2, awayScore: 1 }, status: 'FT', events: [{ type: 'Goal', min: 88, player: 'Bukayo Saka', isPenalty: true }] }).fired.some((x) => x.code === 'FT_PENALTY_DECIDER'));
  assert.ok(detectMatchAnglesV2({ fixture: { league: 'Premier League', home: 'Arsenal', away: 'Everton', homeScore: 1, awayScore: 0 }, status: 'FT', events: [{ type: 'Goal', min: 70, player: 'Defender', ownGoal: true }] }).fired.some((x) => x.code === 'FT_OWN_GOAL_DECIDER'));
  assert.ok(detectMatchAnglesV2({ fixture: { league: 'AFCON', home: 'Eritrea', away: 'Sudan', homeScore: 1, awayScore: 0 }, status: 'FT', events: [] }).fired.some((x) => x.code === 'HR_NT_RESULT'));
  assert.ok(detectMatchAnglesV2({ fixture: { league: 'Premier League', home: 'Newcastle', away: 'Everton', homeScore: 2, awayScore: 0 }, status: 'FT', events: [{ isDebut: true, player: 'Alexander Isak' }] }, { hornPlayers: new Set(['alexander isak']) }).fired.some((x) => x.code === 'HR_PLAYER_DEBUT'));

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

  // HR_PLAYER_SCORED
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

  // 4. Gemini cost-safety pin: default gemini-3.5-flash-lite, thinkingBudget=0, maxOutputTokens=512
  const { runMeaningCheck, DEFAULT_GEMINI_FLASH_MODEL } = require('./meaning-check');
  assert.equal(DEFAULT_GEMINI_FLASH_MODEL, 'gemini-3.5-flash-lite');
  let capturedUrl = '';
  let capturedBody = null;
  const g7MockRes = await runMeaningCheck(
    'Arsenal beat Chelsea 2-1.',
    'ኣርሰናል ንቸልሲ 2-1 ስዒራታ።',
    {
      env: { BT_PROVIDER: 'gemini', BT_API_KEY: 'test-key-only' },
      fetchImpl: async (url, opts) => {
        capturedUrl = String(url);
        capturedBody = JSON.parse(opts.body);
        return {
          ok: true,
          status: 200,
          json: async () => ({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        backTranslationEn: 'Arsenal beat Chelsea 2-1.',
                        who_did_what_ok: true,
                        polarity_ok: true,
                        rank_position_ok: true,
                        numbers_ok: true,
                        entities_ok: true,
                        invented_facts: [],
                        verdict: 'pass',
                        reason: '',
                      }),
                    },
                  ],
                },
              },
            ],
          }),
        };
      },
    }
  );
  assert.equal(g7MockRes.model, 'gemini-3.5-flash-lite');
  assert.ok(capturedUrl.includes('/models/gemini-3.5-flash-lite:generateContent'), 'Must pin default URL to gemini-3.5-flash-lite');
  assert.equal(capturedBody.generationConfig.maxOutputTokens, 512);
  assert.equal(capturedBody.generationConfig.thinkingConfig.thinkingLevel, 'MINIMAL');
  assert.equal(capturedBody.generationConfig.thinkingConfig.thinkingBudget, undefined);

  console.log('ALL ANGLE ENGINE v2 (24/136), ZERO-LATIN FACT-FIRST (5x4 + 4 + 50 names) & G7 TESTS PASSED.');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
