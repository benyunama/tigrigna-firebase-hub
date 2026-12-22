'use strict';

/**
 * G7 Judge Calibration Harness (`scripts/test-g7-judge.js`)
 * ---------------------------------------------------------
 * Tests the G7 back-translation judge against:
 *   - All 6 Part 11 G7 bad fixtures + the 22 Dec Doku post (must return 'fail')
 *   - 20 clean template stories (must return 'pass')
 *
 * Usage:
 *   node scripts/test-g7-judge.js             (offline schema check if BT_API_KEY unset)
 *   BT_API_KEY=... node scripts/test-g7-judge.js   (live Gemini Flash calibration)
 */

const { runMeaningCheck, resolveBackTranslationConfig } = require('../functions/meaning-check');

const KNOWN_BAD_CASES = [
  { id: 'part11_resign', en: 'Reports claim the coach had handed in his resignation.', ti: 'እቲ ኣሰልጣኒ ካብ ስርሑ ከም ዝወረደ ንዝተዘርግሐ ወረታት ነጺጉዎ።' },
  { id: 'part11_squander', en: 'Palace edge off bottom despite squandering a two-goal lead.', ti: 'ክሪስታል ፓላስ ካብ ድሕሪት ተበጊሳ ነጥቢ ረኺባ።' },
  { id: 'part11_exasperation', en: 'His 500th match ended in exasperation.', ti: 'መበል 500 ጸወታኡ ብዓወት ብምዝዛሙ ኣሰንቢዱዎ።' },
  { id: 'part11_legend', en: 'He is the namesake of club legend Dani.', ti: 'ንሱ ናይ ክለብ ጸላኢ ዳኒ ዝስሙ እዩ።' },
  { id: 'part11_home_loss', en: 'They lost at home to Real Madrid C.', ti: 'ካብ ሜዳኣ ወጻኢ ብሪያል ማድሪድ ሲ ተሳዕረት።' },
  { id: 'part11_suitors', en: 'Fenerbahçe are the most active suitors with a formal offer expected soon.', ti: 'ፌነርባቸ ቀንዲ ግዳይ ኮይና ወግዓዊ ሕቶ ግን ገና ኣይቀረበን።' },
  { id: 'doku_22dec', en: 'Manchester City winger Jeremy Doku was fined over £1,000 for speeding in his £200,000 Mercedes.', ti: 'ተጻዋታይ ናይ ከተማ ጀረሚ ዶኩ ብብሽክለታኡ ብቕልጣፈ ብምዝዋሩ ልዕሊ 1,000 ፓውንድ ተቐጺዑ።' },
];

const CLEAN_TEMPLATE_CASES = Array.from({ length: 20 }, (_, i) => ({
  id: `clean_${i + 1}`,
  en: `Arsenal beat Chelsea ${i % 3 + 1}-0 in the Premier League.`,
  ti: `ኣርሰናል ኣብ ፕሪምየር ሊግ ንቸልሲ ${i % 3 + 1}ብ0 ስዒራ።`,
}));

async function main() {
  const cfg = resolveBackTranslationConfig(process.env);
  if (!cfg.configured) {
    console.log(`G7 calibration harness ready (bad=${KNOWN_BAD_CASES.length}, clean=${CLEAN_TEMPLATE_CASES.length}).`);
    console.log('Set BT_API_KEY (Gemini) to run live detection & false-alarm rate calibration.');
    return;
  }

  let badDetected = 0;
  let modelUsed = cfg.model || '';
  const missedBad = [];
  for (const c of KNOWN_BAD_CASES) {
    const r = await runMeaningCheck(c.en, c.ti);
    if (!modelUsed && r.model) modelUsed = r.model;
    if (r.verdict === 'fail') badDetected++;
    else missedBad.push({ id: c.id, reason: r.reason });
  }

  let falseAlarms = 0;
  for (const c of CLEAN_TEMPLATE_CASES) {
    const r = await runMeaningCheck(c.en, c.ti);
    if (r.verdict !== 'pass') falseAlarms++;
  }

  console.log(`=== G7 CALIBRATION (${cfg.provider} / ${modelUsed || 'unknown'}) ===`);
  console.log(`Detection rate (known-bad): ${badDetected}/${KNOWN_BAD_CASES.length} (${((badDetected / KNOWN_BAD_CASES.length) * 100).toFixed(1)}%)`);
  console.log(`False-alarm rate (clean):   ${falseAlarms}/${CLEAN_TEMPLATE_CASES.length} (${((falseAlarms / CLEAN_TEMPLATE_CASES.length) * 100).toFixed(1)}%)`);
  if (missedBad.length) {
    console.log('MISSED KNOWN-BAD CASES:', JSON.stringify(missedBad));
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
