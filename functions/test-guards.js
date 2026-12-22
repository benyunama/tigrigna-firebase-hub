'use strict';

/**
 * G10: Regression tests for Fiska Sport Publishing Guards (Part 11 fixtures)
 * Run: node functions/test-guards.js
 */

const assert = require('node:assert/strict');
const {
  stripPromoTails,
  shouldRejectSource,
  checkWomensFootballTigrigna,
  checkAndRepairWeekdays,
  shouldStitchHeadline,
  checkFinalScriptAndDialect,
  evaluatePublishingGuards,
  buildArticleTraceDoc,
} = require('./publishing-guards');

function runGuardTests() {
  // 1. G2: Women's football (Part 11 fixtures)
  const womensFixtures = [
    {
      title: 'Birmingham beat West Ham to end five-game losing run',
      snippet: 'Birmingham recorded a vital WSL victory over West Ham on Sunday.',
      url: 'https://www.bbc.co.uk/sport/football/articles/1',
      categories: [],
    },
    {
      title: 'WSL: Man City thrash Everton as Russo nets in Arsenal win',
      snippet: 'Manchester City eased past Everton while Alessia Russo scored for Arsenal.',
      url: 'https://www.skysports.com/football/news/1',
      categories: [],
    },
    {
      title: "Spurs end Man Utd's unbeaten run to boost European hopes",
      snippet: 'Tottenham beat Manchester United in the WSL to climb the table.',
      url: 'https://www.theguardian.com/football/1',
      categories: [],
    },
    {
      title: 'Arsenal sweep past Charlton for third win in a row under Clarke-Reed',
      snippet: 'Arsenal won comfortably in the FA Cup tie.',
      url: 'https://www.bbc.co.uk/sport/football/womens/1',
      categories: ['WSL'],
    },
    {
      title: 'Arsenal vs. PSG in UWCL, no repeat of Barcelona vs. OL Lyonnes final',
      snippet: 'The UWCL knockout draw paired Arsenal with Paris Saint-Germain.',
      url: 'https://www.espn.com/soccer/story/1',
      categories: [],
    },
    {
      title: 'Why Arsenal spent £850k to make Cushing manager',
      snippet: 'Arsenal paid a record fee to appoint Nick Cushing as head coach.',
      url: 'https://www.theguardian.com/football/women-s-super-league/2026/dec/18/arsenal-cushing',
      categories: ["Women's Super League"],
    },
  ];
  for (const fx of womensFixtures) {
    const r = shouldRejectSource(fx);
    assert.equal(r.reject, true, `Expected women's football reject for: ${fx.title}`);
    assert.equal(r.reason, 'womens_football');
  }
  assert.equal(checkWomensFootballTigrigna('ጋንታ ደቂ ኣንስትዮ ኣርሰናል ተዓዊታ።').passed, false);
  console.log('PASS [1/6] G2 Women’s football fixtures (text, category, URL, Tigrigna)');

  // 2. G2: Promo tails & live blogs (Part 11 fixtures)
  const s1 = stripPromoTails('Real Madrid are tracking the midfielder across European football. Seguir leyendo.');
  assert.equal(s1.stripped, true);
  assert.equal(s1.text, 'Real Madrid are tracking the midfielder across European football.');

  const s2 = stripPromoTails('Liverpool want a new defender in January. Transfer Talk has the latest.');
  assert.equal(s2.stripped, true);
  assert.equal(s2.text, 'Liverpool want a new defender in January.');

  const live1 = shouldRejectSource({
    title: 'Deportivo vs Real Madrid live online: score, stats, goals & updates',
    snippet: 'Follow live coverage of Real Madrid away at Deportivo in La Liga.',
    url: 'https://en.as.com/soccer/live/',
  });
  assert.equal(live1.reject, true);
  assert.equal(live1.reason, 'live_blog');

  const live2 = shouldRejectSource({
    title: 'Conference League: league phase finale – as it happened',
    snippet: 'All the goals and updates from the final night of the Conference League.',
    url: 'https://www.theguardian.com/football/live/2026/dec/18/conference-league',
  });
  assert.equal(live2.reject, true);
  assert.equal(live2.reason, 'live_blog');
  console.log('PASS [2/6] G2 Promo tail stripping & live-blog rejection');

  // 3. G2: Junk / mostly quotation (Part 11 fixture)
  const junk = shouldRejectSource({
    title: "Fernandes defiant despite Manchester United 'disaster'",
    snippet: 'Repeat after me: I am happy. I am proud. I am a wonderful human being.',
    url: 'https://www.theguardian.com/football/2026/dec/18/fernandes',
  });
  assert.equal(junk.reject, true);
  assert.equal(junk.reason, 'mostly_quotation_junk');
  console.log('PASS [3/6] G2 Junk / mostly-quotation rejection');

  // 4. G3: Weekday lock & 1-to-1 repair (Part 11 fixtures)
  const w1 = checkAndRepairWeekdays('Arsenal won on Sunday evening at the Emirates.', 'ኣርሰናል ብረቡዕ ምሸት ኣብ ኤሚሬትስ ተዓዊታ።');
  assert.equal(w1.passed, true);
  assert.equal(w1.repaired, true);
  assert.ok(w1.text.includes('ብሰንበት ምሸት'), `Expected ብሰንበት ምሸት, got: ${w1.text}`);

  const w2 = checkAndRepairWeekdays("Saturday's 1-1 draw left Chelsea frustrated.", 'ሰንበት ምሸት ዝተኻየደ ጸወታ 1ብ1 ተዛዚሙ።');
  assert.equal(w2.passed, true);
  assert.equal(w2.repaired, true);
  assert.ok(w2.text.includes('ቀዳም ምሸት'), `Expected ቀዳም ምሸት, got: ${w2.text}`);

  const w3 = checkAndRepairWeekdays('Liverpool trained on Thursday evening.', 'ሊቨርፑል ረቡዕ ምሸት ልምምድ ገይራ።');
  assert.equal(w3.passed, true);
  assert.equal(w3.repaired, true);
  assert.ok(w3.text.includes('ሓሙስ ምሸት'), `Expected ሓሙስ ምሸት, got: ${w3.text}`);

  // Invented weekday in Tigrigna only -> hold
  const wInv = checkAndRepairWeekdays('Arsenal beat Chelsea 2-0.', 'ኣርሰናል ብሰሉስ ንቸልሲ 2ብ0 ስዒራ።');
  assert.equal(wInv.passed, false);
  assert.equal(wInv.reason, 'invented_weekday_ti');

  // Weekend ቀዳመ-ሰንበት must not false-fire as Saturday/Sunday
  const wWknd = checkAndRepairWeekdays('Arsenal play Chelsea this weekend.', 'ኣርሰናል ኣብዚ ቀዳመ-ሰንበት ምስ ቸልሲ ክትጻወት እያ።');
  assert.equal(wWknd.passed, true);
  console.log('PASS [4/6] G3 Weekday 1-to-1 auto-repair, invented-weekday hold, and weekend masking');

  // 5. G6: Headline duplication (Part 11 fixture)
  const stitch = shouldStitchHeadline(
    'Man City to face Everton, Liverpool land Palace in EFL Cup semis',
    'Holders Manchester City will face Everton while Liverpool land Crystal Palace in the EFL Cup semis.'
  );
  assert.equal(stitch, false, 'Headline with >=50% word overlap must not be stitched onto body');
  const stitchDistinct = shouldStitchHeadline(
    'Arsenal eye January striker',
    'Mikel Arteta confirmed the board is reviewing attacking options ahead of the winter window.'
  );
  assert.equal(stitchDistinct, true);
  console.log('PASS [5/6] G6 Headline duplication threshold (>= 50% overlap)');

  // 6. G8: Final script & dialect check + G9 trace builder (Part 11 fixture)
  const scBad = checkFinalScriptAndDialect('ተቐያሪ ታ Tsuhiro ሳካሞቶ ሸቶ ኣመዝጊቡ።');
  assert.equal(scBad.passed, false);
  assert.ok(scBad.reason.includes('unwhitelisted_latin'));

  const scOk = checkFinalScriptAndDialect('ኣርሰናል ኣብ ጸወታ (UCL) ብሓገዝ VAR 2ብ1 ተዓዊታ።');
  assert.equal(scOk.passed, true);

  const evalRes = evaluatePublishingGuards({
    enTitle: 'Arsenal beat Chelsea on Sunday',
    enBody: 'Arsenal beat Chelsea 2-0 on Sunday.',
    tiBody: 'ተቐያሪ ታ Tsuhiro ሳካሞቶ ብረቡዕ ሸቶ ኣመዝጊቡ።',
  });
  assert.equal(evalRes.wouldHold, true);
  assert.ok(evalRes.holdReasons.some((r) => r.startsWith('G8:')));
  assert.equal(evalRes.weekdayRepaired, true);

  const trace = buildArticleTraceDoc({
    articleId: 'test_1',
    enBodySent: 'Arsenal beat Chelsea 2-0.',
    guardResults: evalRes.guardResults,
    wouldHold: evalRes.wouldHold,
    holdReasons: evalRes.holdReasons,
    modelTag: 'full100_sft_v5',
  });
  assert.equal(trace.articleId, 'test_1');
  assert.equal(trace.wouldHold, true);
  console.log('PASS [6/6] G8 Final script/dialect check & G9 admin trace builder');
  console.log('ALL GUARD TESTS PASSED (6/6).');
}

runGuardTests();
