'use strict';

const assert = require('node:assert/strict');
const {
  MAX_NEW_ARTICLES_PER_RUN,
  MAX_ALLOWED_ARTICLES_PER_RUN,
  MAX_RSS_AGE_HOURS,
  MAX_BRIEF_CHARS,
  MIN_RSS_BODY_CHARS,
  MIN_RSS_BODY_WORDS,
  FOOTBALL_DATA_SITE_URL,
  DEFAULT_OPML_PATH,
  FOOTBALL_DATA_COMPETITIONS,
  DEFAULT_FOOTBALL_FEEDS,
  SPORTS_RSS_FEEDS,
  MATCH_STRICT_TRANSLATOR_SYSTEM_PROMPT,
  translateLeagueLabel,
  translateStatusLabel,
  translateClubName,
  normalizeAttributionUrl,
  canonicalizeUrl,
  buildArticleId,
  deriveShortTag,
  parseOpmlXml,
  loadConfiguredFeeds,
  cleanTruncatedExcerpt,
  stripHtmlToSnippet,
  scrubRssSnippetBylines,
  titleJaccardOverlap,
  isEditorialClickbaitOrFluff,
  extractTitleProperNouns,
  normalizeLeadCasing,
  stripModelLabelPrefix,
  needsInlineLead,
  summarizeEnglishForTranslation,
  normalizeScoreboardMatch,
  syncScoreboardSnapshot,
  buildCompactTablesSnapshot,
  syncLeagueTablesSnapshot,
  FPL_BUCKET_LIMIT,
  FPL_MAX_RAW_BYTES,
  deriveFplLeaderboards,
  buildFplSnapshotFromBootstrap,
  fetchFplSnapshot,
  syncFplSnapshot,
  fetchLeagueStandings,
  detectFormStreak,
  buildFormulaStories,
  validateLlmSafeEnglish,
  buildFormulaChangeHashId,
  fetchAllPlUclSources,
  buildPlUclFormulaStories,
  buildFootballDataBrief,
  fetchFootballDataItems,
  checkScoreGuard,
  checkCptPriorLeak,
  checkRepetitionLoop,
  checkDialectPurity,
  verifyTigrignaHardRules,
  normalizeTigrignaMatchScores,
  expandPlayerAgeParentheticals,
  isMesatiEligibleMatch,
  enforceMesatiGate,
  normalizeMediaInterviewPhrasing,
  repairInvertedObjectMatchup,
  checkObjectDirectionInversion,
  reorderQuestionFirstAnswerLast,
  checkGenericOverviewBoilerplate,
  checkRankRevenueHallucination,
  checkHallucinatedGarbleTokens,
  checkMixedGeezLatinToken,
  checkUnmentionedEntityHallucination,
  checkRoyalCrosswireLeak,
  checkConflictingAgesInBrief,
  normalizeTigrignaCanonical,
  stripForeignScriptGarble,
  isFiniteVerbLeadTi,
  repairHeadlineBodyOverlap,
  autoRepairTigrignaOutput,
  extractEntitySignature,
  hasMatchingEntityPair,
  getOutletPriority,
  dedupeNewsItemsWithinWindow,
  ENTITIES_TI,
  shieldEntitiesForTranslation,
  restoreShieldedEntities,
  checkMatchHallucinationGuard,
  sanitizeTigrignaOutput,
  ensureGeezSentenceEnd,
  getRssLeagueBucket,
  selectWireCandidates,
  decodeXmlEntities,
  isFootballStory,
  isPremierLeagueStory,
  isActiveLeagueStory,
  DEFAULT_ACTIVE_LEAGUES,
  EDITORIAL_STATE_DOC_ID,
  EDITORIAL_STATE_MAX_BYTES,
  resolveActiveLeagues,
  loadEditorialState,
  saveEditorialState,
  computeStructuredPlBudget,
  interleaveStructuredNoAdjacentSameTag,
  applyEditorialCooldownAndBudget,
  enrichRssArticleWithPlayerContext,
  buildPlEditorialStories,
  parseRssXml,
  translateWireItem,
  runSportsFeedSync,
  serializeArticleDoc,
} = require('./sports-feed');

const {
  CLUBELO_TIMEOUT_MS,
  MIN_FD_REQUEST_GAP_MS,
  normalizeClubKey,
  cleanDisplayClubName,
  formatFullPlayerName,
  formatCleanInjurySentence,
  validateAtomicFormulaLines,
  parseClubEloCsv,
  parseUnderstatLeagueJson,
  parseFplFixtureEvents,
  parseFootballChartsProjection,
  parseFootballChartsGoalTiming,
  extractEspnTeamStats,
  extractEspnMatchEvents,
  extractEspnRosterLineup,
  buildEspnMatchDetail,
  attachEspnDetailsToScoreboard,
  fetchFootballDataPlUcl,
  fetchEspnPlUcl,
  fetchClubEloRatings,
  fetchBigBallsData,
  fetchUefaUclMatches,
  fetchUnderstatPlXg,
  fetchFotMobPlUcl,
  fetchFootballChartsPl,
  fetchHighlightlyPlUcl,
  buildFplMatchScorersStories,
  buildTitleProjectionStories,
  buildLeagueScorersRaceStories,
  buildLeagueBigPreviewStories,
} = require('./pl-ucl-data-sources');
const {
  HOUSE_STYLE_TERMS_TI,
  trClubTi,
  trOrdinalTi,
  trRankPhraseTi,
  renderDeterministicTigrigna,
  renderDeterministicTigrignaWithMeta,
  transliterateNameToTi,
  formatBraceWinPhraseTi,
} = require('./tigrigna-nlg-templates');
const {
  formatAssistsTi,
  shortDisplayPlayerName,
  matchPremierLeaguePlayer,
  computeVerifiedAgeAndBirthday,
  fetchPlSquadDobMap,
  buildEligiblePlayerFacts,
} = require('./player-enricher');
const {
  classifyPlFixtureWindow,
  buildPlFixturePreviewCandidates,
  classifyPlResultAngle,
  evaluatePlTableDelta,
  snapshotPlTableState,
  buildPlResultAngleCandidates,
  buildPlFiveAngleStatCandidates,
  renderAndDeduplicateSkeletons,
} = require('./story-angle-engine');

function createMockDb() {
  const collections = new Map();
  const getCol = (name) => {
    if (!collections.has(name)) collections.set(name, new Map());
    return collections.get(name);
  };
  return {
    collections,
    store: getCol('articles'),
    scoreboardStore: getCol('scoreboard'),
    collection() {
      return {
        doc() {
          return {
            collection(subName) {
              const map = getCol(subName);
              return {
                doc(id) {
                  return {
                    async get() {
                      const data = map.get(id);
                      return { exists: data !== undefined, data: () => data };
                    },
                    async set(payload, opts) {
                      const prev = opts && opts.merge ? map.get(id) || {} : {};
                      map.set(id, { ...prev, ...payload });
                    },
                  };
                },
              };
            },
          };
        },
      };
    },
  };
}

async function main() {
  // 1. Capacity constants, Feedly OPML parser & live config/feeds.opml loader
  assert.equal(MAX_NEW_ARTICLES_PER_RUN, 36);
  assert.equal(MAX_ALLOWED_ARTICLES_PER_RUN, 40);
  assert.equal(MAX_RSS_AGE_HOURS, 72);
  assert.equal(MIN_RSS_BODY_CHARS, 100);
  assert.equal(MIN_RSS_BODY_WORDS, 15);
  assert.equal(FOOTBALL_DATA_SITE_URL, 'https://www.football-data.org/');

  const sampleOpml = `<?xml version="1.0" encoding="UTF-8"?>
  <opml version="1.0"><body>
    <outline text="Football" title="Football">
      <outline type="rss" text="BBC Sport Football" title="BBC" xmlUrl="https://feeds.bbci.co.uk/sport/football/rss.xml"/>
      <outline type="rss" text="Pro Football Rumors" title="Pro Football Rumors" xmlUrl="https://www.profootballrumors.com/feed"/>
      <outline type="rss" text="Guardian Football YouTube" title="Guardian Football YouTube" xmlUrl="https://www.youtube.com/feeds/videos.xml?channel_id=123"/>
      <outline type="rss" text="Arseblog Arsecast Podcast" title="Arseblog Arsecast" xmlUrl="https://arseblog.com/arsecast/feed/"/>
      <outline type="rss" text="The Guardian Football" title="GDN" xmlUrl="https://www.theguardian.com/football/rss"/>
      <outline type="rss" text="Duplicate BBC" xmlUrl="https://feeds.bbci.co.uk/sport/football/rss.xml"/>
    </outline>
  </body></opml>`;

  const parsedOpml = parseOpmlXml(sampleOpml);
  assert.equal(parsedOpml.length, 2);
  assert.equal(parsedOpml[0].tag, 'BBC');
  assert.equal(parsedOpml[1].tag, 'GDN');

  const loadedFeeds = loadConfiguredFeeds(DEFAULT_OPML_PATH);
  assert.ok(loadedFeeds.length >= 13, `Expected >= 13 curated European football feeds from config/feeds.opml, got ${loadedFeeds.length}`);
  const loadedTags = new Set(loadedFeeds.map((f) => f.tag));
  for (const expectedTag of ['BBC', 'ATH', 'GDN', 'ESPN', 'SKY', 'MARCA', 'FITA', 'UEFA', 'ASEN', 'GFNS', 'TEL']) {
    assert.ok(loadedTags.has(expectedTag), `Missing expected European football tag ${expectedTag}`);
  }
  for (const removedTag of ['SLENS', 'WSC', 'BPF', 'WSOC', 'FOOTY', 'FFS', 'WST', 'SETPC', 'SPIEL']) {
    assert.equal(loadedTags.has(removedTag), false, `Pruned feed ${removedTag} must NOT remain in config/feeds.opml`);
  }
  for (const f of [...DEFAULT_FOOTBALL_FEEDS, ...SPORTS_RSS_FEEDS, ...loadedFeeds]) {
    assert.equal(/\bnfl\b/i.test(`${f.id} ${f.url}`), false);
    assert.ok(f.tag && f.tag.length >= 2 && f.tag.length <= 5, `Tag out of 2-5 char range: ${f.tag}`);
  }
  assert.equal(deriveShortTag('Sky Sports Football', 'https://www.skysports.com/rss'), 'SKY');
  assert.ok(FOOTBALL_DATA_COMPETITIONS.some((c) => c.code === 'PL' && c.tag === 'PL'));
  assert.ok(FOOTBALL_DATA_COMPETITIONS.some((c) => c.code === 'CL' && c.tag === 'UCL'));

  // 2. Upfront Clickbait, Betting, Promo, Tabloid, Non-European & Length Filter (Title + Body)
  const goodDesc = 'Paris Saint-Germain won 3-0 against Paris FC on Sunday evening to move eleven points clear at the top of Ligue 1 with goals from Vitinha and Barcola.';
  assert.equal(isEditorialClickbaitOrFluff('Can Arsenal still win the Premier League?', goodDesc).reason, 'question_title');
  assert.equal(isEditorialClickbaitOrFluff("'We must defend better' - manager reacts after defeat", goodDesc).reason, 'quote_teaser');
  assert.equal(isEditorialClickbaitOrFluff('Football Daily podcast: weekend review', goodDesc).reason, 'promo_or_magazine');
  assert.equal(isEditorialClickbaitOrFluff('WATCH: Best Premier League goals of the month', goodDesc).reason, 'non_news_format');
  assert.equal(isEditorialClickbaitOrFluff('Premier League live blog: Sunday action', goodDesc).reason, 'non_news_format');
  assert.equal(isEditorialClickbaitOrFluff('Monday transfer gossip and rumours', goodDesc).reason, 'non_news_format');
  assert.equal(isEditorialClickbaitOrFluff('Weekend football betting odds and tips', goodDesc).reason, 'betting_spam');
  assert.equal(
    isEditorialClickbaitOrFluff(
      'France vs Senegal World Cup Preview',
      'France enter as heavy favorites at -165 while Senegal sit at +410 according to BetOnline ahead of the group stage opener in June.'
    ).reason,
    'betting_spam',
    'Body-level American odds (-165, +410) and BetOnline must be blocked'
  );
  assert.equal(
    isEditorialClickbaitOrFluff('World Soccer December edition', 'In this issue: Romário. Ronaldo. Rivaldo. Subscribe now for our annual special magazine.').reason,
    'promo_or_magazine',
    'Magazine promo ("In this issue...") must be blocked'
  );
  assert.equal(
    isEditorialClickbaitOrFluff('Arsenal transfer update', 'Striker widely expected to leave in January window soon.').reason,
    'short_description',
    'Descriptions under 100 chars / 15 words must be blocked'
  );
  assert.equal(isEditorialClickbaitOrFluff('Man Utd star drops a bombshell ahead of January window', goodDesc).reason, 'tabloid_teaser');
  assert.equal(isEditorialClickbaitOrFluff('Pochettino breaks silence after Crystal Palace loss', goodDesc).reason, 'tabloid_teaser');
  assert.equal(
    isEditorialClickbaitOrFluff('Liverpool defender interview', 'The centre-back sends a clear warning to Premier League rivals and opens up on his contract future at Anfield.').reason,
    'tabloid_teaser',
    'Body-level tabloid teaser idioms must be blocked'
  );
  assert.equal(
    isEditorialClickbaitOrFluff('FC Seoul win first title in a decade', 'FC Seoul captured the K League 1 championship on the final day after a dramatic comeback victory over Ulsan in front of home fans.').reason,
    'non_european_league',
    'K League 1 essay must be filtered for European football focus'
  );
  assert.equal(isEditorialClickbaitOrFluff('Opinion: Why pressing tactics are changing', goodDesc).reason, 'non_news_format');
  assert.equal(isEditorialClickbaitOrFluff('Why high lines are breaking down | Jonathan Wilson', goodDesc).reason, 'columnist_byline');
  // Valid straight European football & major tournament news MUST pass
  assert.equal(isEditorialClickbaitOrFluff('PSG beat Paris FC 3-0 to extend Ligue 1 lead | BBC Sport', goodDesc).reject, false);
  assert.equal(isEditorialClickbaitOrFluff('Inter sign defender on four-year contract', goodDesc).reject, false);
  assert.equal(
    isEditorialClickbaitOrFluff(
      'AFCON 2025: Senegal prepare for quarter-final clash',
      'Senegal head coach confirmed a full squad for the Africa Cup of Nations quarter-final after training in Rabat ahead of the knockout tie.'
    ).reject,
    false
  );
  // Boilerplate stripping, Title-Case lead normalization & label prefix ban
  assert.equal(
    scrubRssSnippetBylines('Real Madrid beat Osasuna 5-0 in La Liga. - Sportslens.com'),
    'Real Madrid beat Osasuna 5-0 in La Liga.'
  );
  assert.equal(
    scrubRssSnippetBylines('Arsenal sign midfielder on five-year deal. The post Arsenal sign midfielder appeared first on CaughtOffside.'),
    'Arsenal sign midfielder on five-year deal.'
  );
  assert.equal(normalizeLeadCasing('Anthony Gordon Starts Against Chelsea As Newcastle Win'), 'Anthony Gordon starts against Chelsea as Newcastle win');
  assert.equal(stripModelLabelPrefix('Topic: ኣርሰናል ንቸልሲ 2-1 ስዒራታ።'), 'ኣርሰናል ንቸልሲ 2-1 ስዒራታ።');
  assert.equal(stripModelLabelPrefix('ኣርእስቲ፡ ኣርሰናል ንቸልሲ 2-1 ስዒራታ።'), 'ኣርሰናል ንቸልሲ 2-1 ስዒራታ።');

  // 3. Attribution URL normalization (`football-data.org` MATCH items MUST have empty url '') & TI/EN glossary
  assert.equal(normalizeAttributionUrl('https://api.football-data.org/v4/competitions/PL/matches', false), '');
  assert.equal(normalizeAttributionUrl('https://www.football-data.org/', true), '');
  assert.equal(normalizeAttributionUrl('football-data://PL/5001', true), '');
  assert.equal(normalizeAttributionUrl('https://www.bbc.com/sport/football/abc', false), 'https://www.bbc.com/sport/football/abc');
  assert.equal(translateLeagueLabel('PL', 'ti'), 'ፕሪምየር ሊግ');
  assert.equal(translateStatusLabel('FINISHED', 'ti'), 'ውጽኢት');
  assert.equal(translateStatusLabel('IN_PLAY', 'ti'), 'ቀጥታ');
  assert.equal(translateStatusLabel('TIMED', 'ti'), 'ቀጻሊ');
  assert.equal(translateClubName('Arsenal FC', 'ti'), 'ኣርሰናል');
  assert.equal(translateClubName('FC Unmapped United', 'ti'), 'FC Unmapped United');

  // 4. Single-Block 2-3 Sentence NEWS Brief (from RSS description, NOT clickbait title)
  assert.equal(
    canonicalizeUrl('https://www.bbc.com/sport/football/articles/abc123/?utm_source=rss&fbclid=xyz#top'),
    'https://www.bbc.com/sport/football/articles/abc123'
  );
  assert.equal(
    scrubRssSnippetBylines("Arsenal beat Chelsea 2-1 in London. France 24's Jennie Shin reports from the stadium."),
    'Arsenal beat Chelsea 2-1 in London.'
  );
  assert.equal(isFootballStory('Arsenal beat Bayern Munich 2-1 in Champions League', 'Saka scored.'), true);
  assert.equal(isFootballStory('Tour de France Stage 5 sprint', 'Cyclists climbed the Alps.'), false);
  assert.equal(stripHtmlToSnippet('<p>Liverpool &amp; Chelsea draw <strong>2-2</strong>.</p>', 100), 'Liverpool & Chelsea draw 2-2.');

  // 4a. Truncated RSS `[…]` / `[&#8230;]` / `. . .` cleanup & bilingual `(magnitude)` sanitizer
  const trailingTruncHtml =
    '<p>Arsenal defeated Chelsea 2-1 at home in the Premier League on Sunday. Bukayo Saka and Gabriel Martinelli scored in a lively contest. They are reportedly interested in [&#8230;]</p>';
  const trimmedTrailing = stripHtmlToSnippet(trailingTruncHtml, 450);
  assert.equal(
    trimmedTrailing,
    'Arsenal defeated Chelsea 2-1 at home in the Premier League on Sunday. Bukayo Saka and Gabriel Martinelli scored in a lively contest.',
    'Trailing [&#8230;] must trim back to the last complete sentence cleanly'
  );
  assert.equal(isEditorialClickbaitOrFluff('Arsenal beat Chelsea 2-1', trimmedTrailing).reject, false);

  assert.equal(
    isEditorialClickbaitOrFluff(
      'Arsenal transfer news',
      'Arsenal are reportedly interested in […] signing a new midfielder before the January deadline closes.'
    ).reason,
    'truncated_excerpt',
    'Mid-sentence […] truncation must be dropped upfront'
  );
  assert.equal(
    isEditorialClickbaitOrFluff('Arsenal transfer news', 'Arsenal are interested in [&#8230;]').reason,
    'truncated_excerpt',
    'Excerpt with no complete sentence before […] must be dropped upfront'
  );
  assert.equal(
    isEditorialClickbaitOrFluff('Arsenal transfer news', 'Arsenal are interested in . . .').reason,
    'truncated_excerpt',
    'Spaced ellipsis . . . stub must be dropped upfront'
  );
  assert.equal(cleanTruncatedExcerpt('Short lead. More text here&hellip;').text, 'Short lead.');

  assert.equal(
    sanitizeTigrignaOutput("ኣርሰናል ብ‘መጠን’ (magnitude) ኣብ (UCL) ብ(VAR) ተዓዊታ [...]"),
    'ኣርሰናል ብመጠን ኣብ (UCL) ብ(VAR) ተዓዊታ',
    'Sanitizer must strip (magnitude), single quotes, and [...] while preserving (UCL) and (VAR)'
  );
  assert.equal(
    sanitizeTigrignaOutput('ኮንፈደረሽን (UEFA) ኣብ (AFCON) ከምኡውን (FIFA) (FA) (PL) ውሳነ (decision) ሂቡ…'),
    'ኮንፈደረሽን (UEFA) ኣብ (AFCON) ከምኡውን (FIFA) (FA) (PL) ውሳነ ሂቡ'
  );

  // 4b. Guardian-style <ul><li>...</li></ul><p>...</p> HTML cleanup & ~400-char brief cap
  const guardianHtml =
    '<ul><li>USMNT beat Jamaica 4-0 in Fort Lauderdale</li><li>Teenagers lead comfortable friendly win</li></ul>' +
    '<p>The United States defeated Jamaica 4-0 in Fort Lauderdale on Saturday night</p>' +
    '<p>Two goals in each half sealed a dominant victory for the hosts.<br/>They next play Mexico in March.</p>';
  const cleanedGuardian = stripHtmlToSnippet(guardianHtml, 450);
  assert.equal(
    cleanedGuardian.includes('Teenagers lead comfortable friendly win'),
    false,
    'Duplicate leading <ul> block must be stripped when <p> paragraphs are present'
  );
  assert.ok(cleanedGuardian.includes('Saturday night. Two goals in each half'));
  assert.ok(cleanedGuardian.includes('hosts. They next play Mexico in March.'));
  assert.equal(/\.\./.test(cleanedGuardian), false, 'Normalized HTML must have zero double periods');

  // Standalone <ul> without <p> converts </li> into clean sentence boundaries
  const listOnlyHtml = '<ul><li>Inter beat Torino 2-0</li><li>Napoli draw 1-1 with Milan</li></ul>';
  assert.equal(stripHtmlToSnippet(listOnlyHtml, 200), 'Inter beat Torino 2-0. Napoli draw 1-1 with Milan.');

  const longBrief = summarizeEnglishForTranslation(
    'USMNT beat Jamaica 4-0',
    'The United States defeated Jamaica 4-0 in Fort Lauderdale on Saturday night in an international friendly match. Two goals in each half sealed a dominant performance for the home side in front of a lively crowd. The coaching staff praised the midfield discipline and attacking pace shown throughout the ninety minutes. Another long fourth sentence about future training camps and squad rotation should be excluded cleanly.'
  );
  assert.ok(longBrief.lines.length >= 2 && longBrief.lines.length <= 3);
  assert.ok(longBrief.enBody.length <= MAX_BRIEF_CHARS, `Expected <= ${MAX_BRIEF_CHARS} chars, got ${longBrief.enBody.length}`);

  // 4c. Per-sentence CPT-prior guard: targeted retry + single-sentence drop preserving clean USMNT/Jamaica sentences
  assert.equal(checkCptPriorLeak('The United States beat Jamaica 4-0.', 'ሃገራዊት ጋንታ ኤርትራ ኣብ መጻረዪ ዋንጫ ዓለም ተዓዊታ።').leaked, true);
  assert.equal(checkCptPriorLeak('Eritrea beat Sudan 2-0 in Asmara.', 'ሃገራዊት ጋንታ ኤርትራ ኣብ ኣስመራ ንሱዳን 2-0 ስዒራታ።').leaked, false);
  assert.equal(ensureGeezSentenceEnd('ኣመሪካ ንጃማይካ 4-0 ስዒራታ.'), 'ኣመሪካ ንጃማይካ 4ብ0 ስዒራታ።');

  let s1Attempts = 0;
  const usmntRes = await translateWireItem(
    {
      type: 'NEWS',
      enTitle: 'USMNT beat Jamaica 4-0',
      summaryLines: [
        'The United States defeated Jamaica 4-0 in Fort Lauderdale.',
        'Two goals in each half sealed the win for the hosts.',
        'They next play Mexico in March.',
      ],
    },
    {
      completionsUrl: 'https://demo.modal.run/v1/chat/completions',
      apiKey: 'tok',
      modelTag: 'full100_sft_v4',
      timeoutMs: 10000,
      callUpstream: async ({ payload }) => {
        const userMsg = payload.messages[1].content;
        // Sentence 1 leaks Eritrea once, then succeeds cleanly on targeted retry
        if (userMsg.includes('Fort Lauderdale')) {
          s1Attempts++;
          if (s1Attempts === 1) {
            return { model: 'full100_sft_v4', reply: 'ሃገራዊት ጋንታ ኤርትራ ንጃማይካ 4-0 ስዒራታ።' };
          }
          assert.ok(userMsg.includes('Do NOT mention Eritrea'), 'Targeted retry prompt must explicitly forbid Eritrea');
          return { model: 'full100_sft_v4', reply: 'ሕቡራት መንግስታት ኣመሪካ ኣብ ፎርት ላውረንደል ንጃማይካ 4-0 ስዒራታ' };
        }
        // Sentence 2 persistently leaks Eritrea even on retry -> MUST drop ONLY sentence 2
        if (userMsg.includes('Two goals in each half')) {
          return { model: 'full100_sft_v4', reply: 'ሃገራዊት ጋንታ ኤርትራ ኣብ መጻረዪ ዋንጫ ዓለም ተዓዊታ።' };
        }
        // Sentence 3 translates cleanly
        return { model: 'full100_sft_v4', reply: 'ብመጋቢት ምስ ሜክሲኮ ክጻወቱ እዮም.' };
      },
    }
  );
  assert.equal(usmntRes.retryTriggered, true);
  assert.equal(usmntRes.droppedPriorSentences, 1, 'Expected only the persistently corrupted sentence 2 to be dropped');
  assert.equal(usmntRes.tiBody.includes('ኤርትራ'), false, 'Published brief must contain zero leaked Eritrea tokens');
  assert.ok(usmntRes.tiBody.includes('4ብ0 ስዒራታ።'), 'Sentence 1 should be retained with Haddas Ertra score format and Ge-ez punctuation');
  assert.ok(usmntRes.tiBody.includes('ሜክሲኮ ክጻወቱ እዮም።'), 'Sentence 3 should be preserved with proper Ge-ez punctuation');
  assert.equal(usmntRes.enBody.includes('Two goals in each half'), false, 'EN body should stay aligned with kept sentences');

  // 4d. Smart inline Lead:Body context anchoring (dependent standfirst vs. self-contained brief)
  assert.deepEqual(extractTitleProperNouns('Arsenal open to Gabriel Jesus exit | The Standard'), ['Arsenal', 'Gabriel', 'Jesus']);

  const depCheck = needsInlineLead(
    'Arsenal open to Gabriel Jesus exit',
    'Striker widely expected to leave in January.'
  );
  assert.equal(depCheck.prepend, true, 'Dependent standfirst must trigger inline lead');
  assert.equal(depCheck.reason, 'dependent_subject');

  const selfCheck = needsInlineLead(
    'Real Madrid beat Arsenal 4-2 in Champions League',
    'Real Madrid made a major statement with a 4-2 victory away to Arsenal in the Champions League. Kylian Mbappe scored twice in the opening 20 minutes.'
  );
  assert.equal(selfCheck.prepend, false, 'Self-contained brief naming all key entities must NOT duplicate title');

  const leadItem = {
    type: 'NEWS',
    enTitle: 'Arsenal open to Gabriel Jesus exit',
    inlineLead: 'Arsenal open to Gabriel Jesus exit',
    summaryLines: ['Striker widely expected to leave in January.'],
  };
  const leadTranslated = await translateWireItem(leadItem, {
    completionsUrl: 'https://demo.modal.run/v1/chat/completions',
    apiKey: 'tok',
    modelTag: 'full100_sft_v4',
    timeoutMs: 10000,
    callUpstream: async ({ payload }) => {
      const u = payload.messages[1].content;
      if (u.includes('Arsenal open to Gabriel Jesus exit.')) {
        return { model: 'full100_sft_v4', reply: 'ኣርሰናል ጋብሪኤል ጀሱስ ክወጽእ ፍቓደኛ እያ።' };
      }
      return { model: 'full100_sft_v4', reply: 'እቲ ኣጥቃዓይ ኣብ ጥሪ ክወጽእ ብሰፊሑ ይጽበ ኣሎ።' };
    },
  });
  assert.equal(
    leadTranslated.tiBody,
    'ኣርሰናል ጋብሪኤል ጀሱስ ክወጽእ ፍቓደኛ እያ። እቲ ኣጥቃዓይ ኣብ ጥሪ ክወጽእ ብሰፊሑ ይጽበ ኣሎ።',
    'Finite-verb inline lead must end with Ge-ez full stop (። ) per Golden House Style'
  );
  assert.equal(
    leadTranslated.enBody,
    'Arsenal open to Gabriel Jesus exit: Striker widely expected to leave in January.',
    'EN body must stitch inline lead with ASCII colon (: )'
  );

  const newsBrief = summarizeEnglishForTranslation(
    'CLICKBAIT TITLE THAT SHOULD NOT BE IN BODY',
    'Paris Saint-Germain won 3-0 in the derby on Sunday evening. Ousmane Dembele opened the scoring in the 19th minute. Bradley Barcola added a second goal before halftime. Fourth sentence trimmed for crisp 3-sentence brief.'
  );
  assert.equal(newsBrief.lines.length, 3, 'Expected single-block 2-3 sentence NEWS brief');
  assert.equal(newsBrief.enBody.includes('CLICKBAIT TITLE'), false, 'Body must come from description, not clickbait headline');
  assert.ok(newsBrief.enBody.includes('19th minute'));
  assert.equal(newsBrief.enBody, newsBrief.enSummary);

  // 5. Structured Single-Block 2-3 Sentence MATCH Brief + Attribution URL
  const finBrief = buildFootballDataBrief(
    {
      id: 5001,
      status: 'FINISHED',
      matchday: 16,
      utcDate: '2026-12-12T15:00:00Z',
      homeTeam: { shortName: 'Arsenal', name: 'Arsenal FC' },
      awayTeam: { shortName: 'Chelsea', name: 'Chelsea FC' },
      score: { fullTime: { home: 2, away: 1 }, halfTime: { home: 1, away: 1 } },
      goals: [
        { minute: 34, scorer: { name: 'Bukayo Saka' } },
        { minute: 78, scorer: { name: 'Gabriel Martinelli' } },
      ],
    },
    { code: 'PL', tag: 'PL', name: 'Premier League', url: 'https://api.football-data.org/v4/competitions/PL' }
  );
  assert.equal(finBrief.type, 'MATCH');
  assert.equal(finBrief.url, '', 'football-data MATCH items must NOT carry outbound links');
  assert.equal(finBrief.summaryLines.length, 3);
  assert.equal(finBrief.enBody, finBrief.enSummary);
  assert.ok(finBrief.enBody.includes("Bukayo Saka (34')"));

  // 5b. All 5 Formula-Driven Editorial Football Stories (TITLE_RACE, BIG_FIXTURE, MATCH_HIGHLIGHT, FORM_STREAK, TABLE_BATTLE)
  assert.deepEqual(detectFormStreak('W,W,W,W,W'), { kind: 'W', count: 5 });
  assert.deepEqual(detectFormStreak('D,L,L,L,L'), { kind: 'L', count: 4 });
  assert.equal(detectFormStreak('W,W,D,W,W'), null);

  const mockStandingsByLeague = {
    PL: {
      code: 'PL',
      tag: 'PL',
      name: 'Premier League',
      matchday: 16,
      table: [
        { position: 1, teamId: 57, team: 'Arsenal', playedGames: 16, points: 38, goalDifference: 22, form: 'W,W,W,W,W' },
        { position: 2, teamId: 64, team: 'Liverpool', playedGames: 16, points: 36, goalDifference: 19, form: 'W,D,W,W,L' },
        { position: 3, teamId: 65, team: 'Man City', playedGames: 16, points: 34, goalDifference: 17, form: 'W,W,D,W,W' },
        { position: 4, teamId: 61, team: 'Chelsea', playedGames: 16, points: 31, goalDifference: 12, form: 'W,D,L,W,W' },
        { position: 5, teamId: 58, team: 'Aston Villa', playedGames: 16, points: 30, goalDifference: 9, form: 'D,W,W,L,W' },
        { position: 6, teamId: 67, team: 'Newcastle', playedGames: 16, points: 28, goalDifference: 8, form: 'W,L,W,D,W' },
        ...Array.from({ length: 10 }, (_, i) => ({
          position: 7 + i,
          teamId: 200 + i,
          team: `Club ${7 + i}`,
          playedGames: 16,
          points: 24 - i,
          goalDifference: 0,
          form: 'D,L,W,D,L',
        })),
        { position: 17, teamId: 301, team: 'Everton', playedGames: 16, points: 14, goalDifference: -9, form: 'L,D,L,W,L' },
        { position: 18, teamId: 302, team: 'Wolves', playedGames: 16, points: 13, goalDifference: -14, form: 'L,L,L,L,D' },
        { position: 19, teamId: 303, team: 'Ipswich', playedGames: 16, points: 11, goalDifference: -18, form: 'L,L,D,L,L' },
        { position: 20, teamId: 304, team: 'Southampton', playedGames: 16, points: 8, goalDifference: -22, form: 'L,L,L,L,L' },
      ],
    },
  };

  const formulaOut = buildFormulaStories({
    standingsByLeague: mockStandingsByLeague,
    rawFixtures: [
      {
        id: 8001,
        competition: { code: 'PL' },
        utcDate: '2026-12-16T20:00:00Z',
        status: 'TIMED',
        matchday: 17,
        homeTeam: { id: 57, shortName: 'Arsenal' },
        awayTeam: { id: 64, shortName: 'Liverpool' },
      },
    ],
    rawResults: [
      {
        id: 8002,
        competition: { code: 'PL' },
        utcDate: '2026-12-13T15:00:00Z',
        status: 'FINISHED',
        matchday: 16,
        homeTeam: { shortName: 'Chelsea' },
        awayTeam: { shortName: 'Newcastle' },
        score: { fullTime: { home: 3, away: 2 }, halfTime: { home: 0, away: 2 } },
      },
    ],
    maxStories: 7,
    now: new Date('2026-12-14T10:00:00Z'),
  });

  const formulasFound = new Set(formulaOut.map((s) => s.formula));
  for (const expectedFormula of ['TITLE_RACE', 'BIG_FIXTURE', 'MATCH_HIGHLIGHT', 'FORM_STREAK', 'TABLE_BATTLE']) {
    assert.ok(formulasFound.has(expectedFormula), `Missing expected formula story: ${expectedFormula}`);
  }
  for (const s of formulaOut) {
    assert.equal(s.type, 'MATCH');
    assert.equal(s.url, '', `Formula story ${s.formula} must have empty url ''`);
    assert.ok(s.summaryLines.length >= 2 && s.summaryLines.length <= 3);
  }
  const titleStory = formulaOut.find((s) => s.formula === 'TITLE_RACE');
  assert.ok(titleStory.enBody.includes('Arsenal') && titleStory.enBody.includes('38 points') && titleStory.enBody.includes('2 points ahead'));
  const bigFixStory = formulaOut.find((s) => s.formula === 'BIG_FIXTURE');
  assert.ok(bigFixStory.enBody.includes('1st-placed Arsenal plays at home against 2nd-placed Liverpool'));
  assert.equal(/\bhosts?\b|UTC|This match is part of Matchday/i.test(bigFixStory.enBody), false);

  // 5c. Scheduled match phrasing (`plays at home against`, zero `host`/`UTC`/`part of Matchday`) + Phantom-Venue & Club-Swap Guard
  const schedBrief = buildFootballDataBrief(
    {
      id: 8099,
      status: 'SCHEDULED',
      matchday: 16,
      utcDate: '2026-12-16T20:00:00Z',
      homeTeam: { shortName: 'Espanyol' },
      awayTeam: { shortName: 'Celta' },
      score: { fullTime: { home: null, away: null } },
    },
    { code: 'PD', tag: 'LIGA', name: 'La Liga' }
  );
  assert.ok(schedBrief.enBody.includes('Espanyol plays at home against Celta'));
  assert.equal(/\bhosts?\b|UTC|This match is part of Matchday/i.test(schedBrief.enBody), false);

  assert.equal(
    checkMatchHallucinationGuard(
      'Espanyol plays at home against Celta in La Liga.',
      'ኣትለቲኮ ማድሪድ ኣብ ቪሰንተ ካልደሮን ምስ ሪያል ሶሴዳድ ክጻወት እዩ።'
    ).violated,
    true,
    'Must flag both phantom stadium (ቪሰንተ ካልደሮን) and swapped clubs (ኣትለቲኮ ማድሪድ / ሪያል ሶሴዳድ)'
  );
  assert.equal(
    checkMatchHallucinationGuard(
      'Arsenal defeated Chelsea 2-1 in Premier League.',
      'ኣርሰናል ኣብ ፕሪምየር ሊግ ንቸልሲ 2ብ1 ስዒራታ።'
    ).violated,
    false,
    'Valid clubs present in source must pass cleanly'
  );

  let matchGuardCalls = 0;
  const guardedMatchRes = await translateWireItem(
    {
      type: 'MATCH',
      enTitle: 'Espanyol vs Celta',
      summaryLines: [
        'Espanyol plays at home against Celta in La Liga on 16 December 2026.',
        'Espanyol have 20 points from 15 matches while Celta have 18 points.',
      ],
    },
    {
      completionsUrl: 'https://demo.modal.run/v1/chat/completions',
      apiKey: 'tok',
      modelTag: 'full100_sft_v4',
      timeoutMs: 10000,
      callUpstream: async ({ payload }) => {
        const u = payload.messages[1].content;
        if (u.includes('16 December 2026')) {
          matchGuardCalls++;
          // First attempt hallucinates Atlético Madrid at Vicente Calderón; retry succeeds cleanly
          if (matchGuardCalls === 1) {
            return { model: 'full100_sft_v4', reply: 'ኣትለቲኮ ማድሪድ ኣብ ቪሰንተ ካልደሮን ብ16 ታሕሳስ 2026 ክጻወት እዩ።' };
          }
          assert.ok(u.includes('NEVER invent stadium names'));
          return { model: 'full100_sft_v4', reply: 'ኤስፓኞል ብ16 ታሕሳስ 2026 ኣብ ላ ሊጋ ኣብ ሜዳኡ ምስ ሴልታ ክጻወት እዩ።' };
        }
        // Sentence 2 persistently hallucinates Real Sociedad even on retry -> must be dropped
        return { model: 'full100_sft_v4', reply: 'ሪያል ሶሴዳድ ካብ 15 ጸወታታት 20 ነጥቢ ኣለዋ።' };
      },
    }
  );
  assert.equal(guardedMatchRes.retryTriggered, true);
  assert.equal(guardedMatchRes.droppedPriorSentences, 1, 'Persistently swapped club sentence must be dropped');
  assert.equal(guardedMatchRes.tiBody.includes('ቪሰንተ ካልደሮን'), false);
  assert.equal(guardedMatchRes.tiBody.includes('ሪያል ሶሴዳድ'), false);
  assert.ok(guardedMatchRes.tiBody.includes('ኤስፓኞል'));
  const comebackStory = formulaOut.find((s) => s.formula === 'MATCH_HIGHLIGHT');
  assert.ok(comebackStory.enBody.includes('comeback') && comebackStory.enBody.includes('2-0 at halftime'));

  const standingsFetchRes = await fetchLeagueStandings({
    apiKey: 'fd-tok',
    leagues: [{ code: 'PL', tag: 'PL', name: 'Premier League' }],
    sleepImpl: async () => {},
    fetchImpl: async (url) => {
      assert.ok(String(url).includes('/competitions/PL/standings'));
      return {
        ok: true,
        status: 200,
        headers: new Map([['x-requests-available-minute', '8']]),
        json: async () => ({
          season: { currentMatchday: 16 },
          standings: [{ type: 'TOTAL', table: [{ position: 1, team: { id: 57, shortName: 'Arsenal' }, playedGames: 16, points: 38, goalDifference: 22, form: 'W,W,W,W,W' }] }],
        }),
      };
    },
    logger: { warn() {}, error() {}, info() {} },
  });
  assert.equal(standingsFetchRes.requestsMade, 1);
  assert.equal(standingsFetchRes.standingsByLeague.PL.table[0].team, 'Arsenal');

  // 5d. Fault-isolated FPL PL STATS snapshot (`apps/sports/scoreboard/fpl_pl`, 50 rows x 7 buckets, $0 GPU)
  assert.equal(FPL_BUCKET_LIMIT, 50, 'FPL_BUCKET_LIMIT must default to 50 rows per category');
  const mockFplBootstrap = {
    teams: [
      { id: 1, short_name: 'ARS' },
      { id: 13, short_name: 'MCI' },
      { id: 12, short_name: 'LIV' },
    ],
    events: [
      { id: 16, name: 'Gameweek 16', is_current: true, is_next: false, deadline_time: '2026-12-12T11:00:00Z' },
      { id: 17, name: 'Gameweek 17', is_current: false, is_next: true, deadline_time: '2026-12-19T11:00:00Z' },
    ],
    elements: [
      { id: 101, first_name: 'Erling', second_name: 'Haaland', web_name: 'Haaland', team: 13, element_type: 4, goals_scored: 16, assists: 2, expected_goals: '14.25', expected_assists: '1.80', expected_goal_involvements: '16.05', minutes: 1400, starts: 16, goals_conceded: 12, expected_goals_conceded: '11.40', yellow_cards: 1, red_cards: 0, bonus: 22, bps: 510, total_points: 118, form: '7.8', now_cost: 151, cost_change_event: 1, selected_by_percent: '68.4', clean_sheets: 7, saves: 0, transfers_in_event: 95000, transfers_out_event: 12000, transfers_in: 900000, transfers_out: 150000, status: 'a', chance_of_playing_next_round: null, news: '' },
      { id: 102, first_name: 'Mohamed', second_name: 'Salah', web_name: 'Salah', team: 12, element_type: 3, goals_scored: 14, assists: 10, expected_goals: '12.10', expected_assists: '7.40', expected_goal_involvements: '19.50', minutes: 1420, starts: 16, goals_conceded: 10, expected_goals_conceded: '10.80', yellow_cards: 0, red_cards: 0, bonus: 26, bps: 560, total_points: 142, form: '9.2', now_cost: 134, cost_change_event: -1, selected_by_percent: '61.5', clean_sheets: 9, saves: 0, transfers_in_event: 120000, transfers_out_event: 8000, transfers_in: 1100000, transfers_out: 90000, status: 'a', chance_of_playing_next_round: null, news: '' },
      { id: 103, first_name: 'Bukayo', second_name: 'Saka', web_name: 'Saka', team: 1, element_type: 3, goals_scored: 9, assists: 11, expected_goals: '7.85', expected_assists: '8.20', expected_goal_involvements: '16.05', minutes: 1300, starts: 15, goals_conceded: 11, expected_goals_conceded: '9.90', yellow_cards: 2, red_cards: 0, bonus: 19, bps: 430, total_points: 112, form: '6.5', now_cost: 105, selected_by_percent: '42.1', clean_sheets: 6, saves: 0, transfers_in_event: 45000, transfers_out_event: 30000, transfers_in: 750000, transfers_out: 180000, status: 'd', chance_of_playing_next_round: 75, news: 'Hamstring knock - 75% chance of playing' },
      { id: 104, first_name: 'Martin', second_name: 'Odegaard', web_name: 'Odegaard', team: 1, element_type: 3, goals_scored: 9, assists: 11, expected_goals: '6.40', expected_assists: '9.10', expected_goal_involvements: '15.50', minutes: 1100, starts: 13, goals_conceded: 9, expected_goals_conceded: '8.20', yellow_cards: 1, red_cards: 0, bonus: 15, bps: 390, total_points: 98, form: '5.1', now_cost: 83, selected_by_percent: '15.0', clean_sheets: 5, saves: 0, transfers_in_event: 30000, transfers_out_event: 22000, transfers_in: 420000, transfers_out: 95000, status: 'i', chance_of_playing_next_round: 0, news: 'Ankle injury - Expected back 26 Dec' },
      { id: 105, first_name: 'David', second_name: 'Raya', web_name: 'Raya', team: 1, element_type: 1, goals_scored: 0, assists: 0, expected_goals: '0.00', expected_assists: '0.10', expected_goal_involvements: '0.10', minutes: 1440, starts: 16, goals_conceded: 12, expected_goals_conceded: '13.50', yellow_cards: 2, red_cards: 0, bonus: 11, bps: 340, total_points: 88, form: '5.8', now_cost: 56, selected_by_percent: '28.5', clean_sheets: 8, saves: 46, transfers_in_event: 25000, transfers_out_event: 9000, transfers_in: 510000, transfers_out: 110000, status: 'a', chance_of_playing_next_round: null, news: '' },
      { id: 106, first_name: 'Gabriel', second_name: 'Magalhaes', web_name: 'Gabriel', team: 1, element_type: 2, goals_scored: 3, assists: 1, expected_goals: '2.60', expected_assists: '0.50', expected_goal_involvements: '3.10', minutes: 1380, starts: 15, goals_conceded: 11, expected_goals_conceded: '12.10', yellow_cards: 3, red_cards: 0, bonus: 14, bps: 375, total_points: 92, form: '6.0', now_cost: 62, selected_by_percent: '31.2', clean_sheets: 8, saves: 0, transfers_in_event: 40000, transfers_out_event: 11000, transfers_in: 620000, transfers_out: 125000, status: 'a', chance_of_playing_next_round: null, news: '' },
      { id: 107, first_name: 'Rodrigo', second_name: 'Hernandez', web_name: 'Rodri', team: 13, element_type: 3, goals_scored: 0, assists: 0, minutes: 90, starts: 1, total_points: 4, form: '0.0', now_cost: 63, selected_by_percent: '2.1', clean_sheets: 1, saves: 0, transfers_in_event: 0, transfers_in: 12000, status: 'i', chance_of_playing_next_round: 0, news: 'Knee injury - Unknown return date' },
      { id: 108, first_name: 'Bench', second_name: 'Def', web_name: 'BenchDef', team: 1, element_type: 2, goals_scored: 0, assists: 0, minutes: 0, starts: 0, total_points: 0, form: '0.0', now_cost: 40, selected_by_percent: '0.5', clean_sheets: 0, saves: 0, transfers_in_event: 0, transfers_in: 500, status: 'i', chance_of_playing_next_round: 0, news: '' },
    ],
  };

  const fplSnap = buildFplSnapshotFromBootstrap(mockFplBootstrap, new Date('2026-12-14T10:00:00Z'));
  assert.equal(fplSnap.schemaVersion, 2);
  assert.equal(fplSnap.nextGw.id, 17);
  assert.equal(fplSnap.players.length, 8, 'Unified fpl_pl snapshot must retain all squad players');
  const haalandRow = fplSnap.players.find((p) => p.id === 101);
  assert.equal(haalandRow.fn, 'Erling Haaland');
  assert.equal(haalandRow.p, 'FWD');
  assert.equal(haalandRow.xg, 14.25);
  assert.equal(haalandRow.xgi, 16.05);
  assert.equal(haalandRow.st, 16);
  assert.equal(haalandRow.bp, 510);
  assert.equal(haalandRow.to, 12000);
  assert.equal(fplSnap.players.find((p) => p.id === 105).p, 'GK', 'Goalkeeper position code must be GK');
  assert.equal('nw' in haalandRow, false, 'Empty injury news must be omitted to save bytes');
  assert.equal(fplSnap.players.find((p) => p.id === 103).nw, 'Hamstring knock - 75% chance of playing');
  assert.equal('topScorers' in JSON.parse(JSON.stringify(fplSnap)), false, 'Serialized Firestore doc must not duplicate Top-50 arrays');
  assert.equal(fplSnap.topScorers[0].n, 'Haaland');
  assert.equal(fplSnap.topScorers[0].m, 1400, 'topScorers must include minutes (m)');
  // Tiebreak on fewer minutes: Odegaard (1100m) ahead of Saka (1300m) when both have 9G / 11A
  assert.equal(fplSnap.topScorers[2].n, 'Odegaard');
  assert.equal(fplSnap.topScorers.every((p) => p.g > 0), true, 'topScorers must exclude 0-goal players');
  assert.equal(fplSnap.topAssists[0].n, 'Odegaard');
  assert.equal(fplSnap.topAssists[0].m, 1100, 'topAssists must include minutes (m)');
  assert.equal(fplSnap.topAssists.every((p) => p.a > 0), true, 'topAssists must exclude 0-assist players');
  assert.equal(fplSnap.topPoints[0].n, 'Salah', 'topPoints must sort descending by total_points');
  assert.equal(fplSnap.topPoints[0].cost, 134, 'topPoints must include cost');
  assert.equal(fplSnap.topForm[0].n, 'Salah');
  assert.equal(fplSnap.topForm[0].cc, -1, 'topForm must preserve cost_change_event (cc)');
  assert.equal(fplSnap.topForm[1].cc, 1);
  // cleanSheets: GKP/DEF only with cs > 0; Raya (8 CS, 46 saves) beats Gabriel (8 CS, 0 saves); Salah (MID, 9 CS) excluded
  assert.equal(fplSnap.cleanSheets.length, 2, 'cleanSheets must include only GKP/DEF with clean_sheets > 0');
  assert.equal(fplSnap.cleanSheets[0].n, 'Raya');
  assert.equal(fplSnap.cleanSheets[0].sv, 46);
  assert.equal(fplSnap.cleanSheets[1].n, 'Gabriel');
  assert.equal(fplSnap.trendingIn[0].n, 'Salah');
  assert.equal(fplSnap.trendingIn[0].tin, 120000);
  assert.equal(fplSnap.trendingIn[0].cc, -1, 'trendingIn must preserve cost_change_event (cc)');
  assert.equal(fplSnap.injuries.length, 3, 'Players with empty news must be excluded from injuries');
  assert.equal(fplSnap.injuries[0].n, 'Saka', 'Injuries must sort descending by ownership');
  assert.equal(fplSnap.injuries[0].ch, 75);

  // Verify 50-row cap across all 7 buckets + transfers_in fallback when transfers_in_event === 0
  const synthetic60 = [];
  for (let i = 1; i <= 60; i++) {
    synthetic60.push({
      web_name: `Player${i}`,
      team: i % 2 === 0 ? 1 : 13,
      element_type: i <= 55 ? (i % 2 === 0 ? 1 : 2) : 3,
      goals_scored: i <= 55 ? i : 0,
      assists: i <= 54 ? i : 0,
      minutes: 900 + i,
      total_points: 20 + i,
      form: (i / 10).toFixed(1),
      now_cost: 45 + i,
      selected_by_percent: (i / 2).toFixed(1),
      clean_sheets: i <= 55 ? (i % 10) + 1 : 0,
      saves: i % 2 === 0 ? i * 2 : 0,
      transfers_in_event: 0,
      transfers_in: i * 1000,
      status: i <= 56 ? 'i' : 'a',
      chance_of_playing_next_round: i <= 56 ? 25 : null,
      news: i <= 56 ? `Knock #${i} - 25% chance of playing` : '',
    });
  }
  const capSnap = buildFplSnapshotFromBootstrap(
    { teams: mockFplBootstrap.teams, events: mockFplBootstrap.events, elements: synthetic60 },
    new Date('2026-12-14T10:00:00Z')
  );
  assert.equal(capSnap.topScorers.length, 50, 'topScorers capped at 50');
  assert.equal(capSnap.topAssists.length, 50, 'topAssists capped at 50');
  assert.equal(capSnap.topPoints.length, 50, 'topPoints capped at 50');
  assert.equal(capSnap.topForm.length, 50, 'topForm capped at 50');
  assert.equal(capSnap.cleanSheets.length, 50, 'cleanSheets capped at 50');
  assert.equal(capSnap.trendingIn.length, 50, 'trendingIn capped at 50');
  assert.equal(capSnap.trendingIn[0].tin, 60000, 'trendingIn must fall back to transfers_in when all event transfers are 0');
  assert.equal(capSnap.injuries.length, 50, 'injuries capped at 50');

  // Verify 700-player full-league payload stays strictly under 250 KB raw cap
  const synthetic700 = [];
  for (let i = 1; i <= 700; i++) {
    const active = i <= 420;
    synthetic700.push({
      id: i,
      first_name: `First${i}`,
      second_name: `Player${i}`,
      web_name: `Player${i}`,
      team: [1, 12, 13][i % 3],
      element_type: (i % 4) + 1,
      goals_scored: active ? i % 15 : 0,
      assists: active ? i % 10 : 0,
      expected_goals: active ? ((i % 14) + 0.35).toFixed(2) : '0.00',
      expected_assists: active ? ((i % 8) + 0.15).toFixed(2) : '0.00',
      expected_goal_involvements: active ? ((i % 18) + 0.5).toFixed(2) : '0.00',
      minutes: active ? 450 + (i % 900) : 0,
      starts: active ? 5 + (i % 12) : 0,
      clean_sheets: active ? i % 9 : 0,
      goals_conceded: active ? i % 20 : 0,
      expected_goals_conceded: active ? ((i % 18) + 0.4).toFixed(2) : '0.00',
      saves: i % 4 === 0 && active ? i % 50 : 0,
      yellow_cards: active ? i % 5 : 0,
      red_cards: i % 40 === 0 ? 1 : 0,
      bonus: active ? i % 20 : 0,
      bps: active ? 100 + (i % 400) : 0,
      form: active ? ((i % 90) / 10).toFixed(1) : '0.0',
      total_points: active ? 15 + (i % 120) : 0,
      now_cost: 40 + (i % 110),
      cost_change_event: i % 10 === 0 ? 1 : 0,
      selected_by_percent: ((i % 450) / 10).toFixed(1),
      transfers_in_event: active ? i * 120 : 0,
      transfers_out_event: active ? i * 80 : 0,
      status: i % 12 === 0 ? 'i' : 'a',
      chance_of_playing_next_round: i % 12 === 0 ? 25 : null,
      news: i % 12 === 0 ? 'Hamstring injury - Expected back 26 Dec' : '',
    });
  }
  const full700Snap = buildFplSnapshotFromBootstrap(
    { teams: mockFplBootstrap.teams, events: mockFplBootstrap.events, elements: synthetic700 },
    new Date('2026-12-14T10:00:00Z')
  );
  const full700Bytes = Buffer.byteLength(JSON.stringify(full700Snap), 'utf8');
  assert.equal(full700Snap.players.length, 700);
  assert.ok(full700Bytes < FPL_MAX_RAW_BYTES, `700-player fpl_pl doc must be < 250 KB raw, got ${full700Bytes} bytes`);

  const fplDb = createMockDb();
  const fplWriteRes = await syncFplSnapshot(fplDb, {
    now: new Date('2026-12-14T10:00:00Z'),
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => mockFplBootstrap }),
    logger: { warn() {}, error() {}, info() {} },
  });
  assert.equal(fplWriteRes.ok, true);
  assert.equal(fplWriteRes.written, true);
  assert.ok(fplWriteRes.bytes > 0 && fplWriteRes.bytes < 6000);
  assert.equal(fplWriteRes.playerCount, 8);
  assert.equal(fplWriteRes.counts.players, 8);
  assert.equal(fplWriteRes.counts.scorers, 5);
  assert.equal(fplWriteRes.counts.assists, 5);
  assert.equal(fplWriteRes.counts.points, 7);
  assert.equal(fplWriteRes.counts.form, 6);
  assert.equal(fplWriteRes.counts.cleanSheets, 2);
  assert.equal(fplWriteRes.counts.trendingIn, 6);
  assert.equal(fplWriteRes.counts.injuries, 3);
  assert.equal(fplDb.scoreboardStore.get('fpl_pl').players.length, 8);
  assert.equal(deriveFplLeaderboards(fplDb.scoreboardStore.get('fpl_pl').players).topScorers[0].n, 'Haaland');

  // Fault isolation: HTTP 403 / 500 must NEVER throw and must preserve existing fpl_pl doc
  const fpl403 = await syncFplSnapshot(fplDb, {
    fetchImpl: async () => ({ ok: false, status: 403 }),
    logger: { warn() {}, error() {}, info() {} },
  });
  assert.equal(fpl403.ok, false);
  assert.equal(fpl403.written, false);
  assert.equal(fplDb.scoreboardStore.get('fpl_pl').players.length, 8, 'Existing fpl_pl doc must remain untouched on 403');

  const fplErr = await fetchFplSnapshot({
    fetchImpl: async () => {
      throw new Error('ECONNRESET');
    },
    logger: { warn() {}, error() {}, info() {} },
  });
  assert.equal(fplErr.ok, false);
  assert.equal(fplErr.snapshot, null);

  // 6. Structured Scoreboard Snapshot (`/v4/matches`, past 4 days FINISHED + next 5 days fixtures, $0 GPU)
  const sampleRawMatchFin = {
    id: 7001,
    competition: { code: 'PL' },
    utcDate: '2026-12-13T16:30:00Z',
    status: 'FINISHED',
    matchday: 16,
    homeTeam: { shortName: 'Arsenal' },
    awayTeam: { shortName: 'Chelsea' },
    score: { fullTime: { home: 2, away: 1 }, halfTime: { home: 1, away: 0 } },
  };
  const normM = normalizeScoreboardMatch(sampleRawMatchFin);
  assert.deepEqual(Object.keys(normM).sort(), [
    'away', 'awayScore', 'comp', 'home', 'homeScore', 'htAway', 'htHome', 'id', 'matchday', 'status', 'utcDate',
  ]);

  const sbSleepCalls = [];
  const sbDb = createMockDb();
  const sbRes = await syncScoreboardSnapshot({
    db: sbDb,
    apiKey: 'fd-secret',
    now: new Date('2026-12-14T10:00:00Z'),
    sleepImpl: async (ms) => sbSleepCalls.push(ms),
    fetchImpl: async (url, init) => {
      assert.equal(init.headers['X-Auth-Token'], 'fd-secret');
      if (String(url).includes('status=FINISHED')) {
        return {
          ok: true,
          status: 200,
          headers: new Map([
            ['x-requests-available-minute', '1'],
            ['x-requestcounter-reset', '4'],
          ]),
          json: async () => ({ matches: [sampleRawMatchFin] }),
        };
      }
      return {
        ok: true,
        status: 200,
        headers: new Map([['x-requests-available-minute', '9']]),
        json: async () => ({
          matches: [
            {
              id: 7002,
              competition: { code: 'CL' },
              utcDate: '2026-12-16T20:00:00Z',
              status: 'TIMED',
              matchday: 6,
              homeTeam: { shortName: 'Real Madrid' },
              awayTeam: { shortName: 'Bayern' },
              score: { fullTime: { home: null, away: null } },
            },
            {
              id: 7003,
              competition: { code: 'PL' },
              utcDate: '2026-12-14T10:00:00Z',
              status: 'IN_PLAY',
              matchday: 16,
              homeTeam: { shortName: 'Liverpool' },
              awayTeam: { shortName: 'Man City' },
              score: { fullTime: { home: 1, away: 1 } },
            },
          ],
        }),
      };
    },
    logger: { warn() {}, error() {}, info() {} },
  });
  assert.equal(sbRes.ok, true);
  assert.equal(sbRes.written, true);
  assert.equal(sbRes.resultsCount, 1);
  assert.equal(sbRes.fixturesCount, 2);
  assert.equal(sbSleepCalls.length, 2);
  assert.ok(sbSleepCalls.some((ms) => ms >= 6500), 'Must enforce >=6.5s gap between consecutive football-data.org calls');
  assert.equal(sbDb.scoreboardStore.get('latest').fixtures[0].status, 'IN_PLAY');

  // 7. Full runSportsFeedSync: 72h freshness gate + upfront filter + single-block brief (NO separate headline LLM call!)
  const sampleFootballRss = `<?xml version="1.0" encoding="UTF-8"?>
  <rss version="2.0"><channel>
    <item>
      <title>Real Madrid complete midfielder signing on 4-year deal</title>
      <description><![CDATA[<p>Real Madrid completed a 4-year contract in Madrid. The midfielder scored 8 goals last season. He will join first-team training on Monday.</p>]]></description>
      <link>https://www.bbc.com/sport/football/real-madrid-signing</link>
      <pubDate>Sun, 13 Dec 2026 09:00:00 GMT</pubDate>
    </item>
    <item>
      <title>Stale June 2026 preview should be dropped by 72h freshness gate</title>
      <description><![CDATA[<p>Real Madrid completed preparations in Madrid ahead of their summer campaign with a full squad available for selection on Monday morning.</p>]]></description>
      <link>https://www.bbc.com/sport/football/stale-june-2026</link>
      <pubDate>Thu, 18 Jun 2026 09:00:00 GMT</pubDate>
    </item>
    <item>
      <title>Stale November 2026 report should be dropped by 72h freshness gate</title>
      <description><![CDATA[<p>Arsenal confirmed their matchday squad for the European group fixture following morning training at London Colney on Tuesday.</p>]]></description>
      <link>https://www.bbc.com/sport/football/stale-nov-2026</link>
      <pubDate>Fri, 20 Nov 2026 12:00:00 GMT</pubDate>
    </item>
    <item>
      <title>Missing pubDate item must be dropped</title>
      <description><![CDATA[<p>Bayern Munich confirmed their starting lineup for the Bundesliga match after finishing final tactical preparations on Saturday afternoon.</p>]]></description>
      <link>https://www.bbc.com/sport/football/no-date</link>
    </item>
    <item>
      <title>Can Manchester United avoid relegation this season?</title>
      <description><![CDATA[<p>Manchester United dropped to 17th place after losing 2-0 away at Crystal Palace on Sunday afternoon in the Premier League.</p>]]></description>
      <link>https://www.bbc.com/sport/football/clickbait-question</link>
      <pubDate>Sun, 13 Dec 2026 08:30:00 GMT</pubDate>
    </item>
    <item>
      <title>Football Weekly podcast: Premier League review | Max Rushden</title>
      <description><![CDATA[<p>The panel discusses every result from the weekend Premier League fixtures across England in our latest podcast episode.</p>]]></description>
      <link>https://www.theguardian.com/football/podcast-review</link>
      <pubDate>Sun, 13 Dec 2026 08:20:00 GMT</pubDate>
    </item>
    <item>
      <title>Chelsea announce squad list</title>
      <description><![CDATA[<p>Short teaser.</p>]]></description>
      <link>https://www.bbc.com/sport/football/short-desc</link>
      <pubDate>Sun, 13 Dec 2026 08:10:00 GMT</pubDate>
    </item>
    <item>
      <title>Tour de France cycling route unveiled</title>
      <description>Cyclists will tackle mountain stages across France over twenty-one grueling stages next July with multiple summit finishes.</description>
      <link>https://www.france24.com/en/sport/cycling-route</link>
      <pubDate>Sun, 13 Dec 2026 08:00:00 GMT</pubDate>
    </item>
  </channel></rss>`;

  const testNow = new Date('2026-12-14T10:00:00Z');
  const parsedF24 = parseRssXml(
    sampleFootballRss,
    {
      id: 'f24',
      tag: 'F24',
      sourceName: 'France 24 Football',
      footballOnly: true,
      url: 'https://www.france24.com/en/sport/rss',
    },
    { now: testNow }
  );
  assert.equal(parsedF24.length, 1, 'Expected 72h freshness + upfront filter to keep ONLY the fresh Real Madrid item');
  assert.equal(parsedF24[0].summaryLines.length, 3);
  assert.equal(parsedF24[0].articleId, buildArticleId('https://www.bbc.com/sport/football/real-madrid-signing'));

  const mockDb = createMockDb();
  let llmCalls = 0;
  let droppedDigitOnce = false;
  let sawMatchAntiStadiumRule = false;

  const syncRes = await runSportsFeedSync({
    db: mockDb,
    env: { LLM_ENDPOINT_URL: 'https://demo.modal.run', LLM_API_KEY: 'tok', FOOTBALL_DATA_API_KEY: 'fd-tok', ACTIVE_LEAGUES: 'ALL' },
    now: new Date('2026-12-14T10:00:00Z'),
    competitions: [{ code: 'PL', tag: 'PL', name: 'Premier League', url: FOOTBALL_DATA_SITE_URL }],
    feeds: [{ id: 'f24', tag: 'F24', sourceName: 'France 24 Football', footballOnly: true, url: 'https://www.france24.com/en/sport/rss' }],
    sleepImpl: async () => {},
    fetchImpl: async (url) => {
      const u = String(url);
      if (u.includes('/v4/matches?dateFrom=') && u.includes('FINISHED')) {
        return { ok: true, status: 200, headers: new Map([['x-requests-available-minute', '9']]), json: async () => ({ matches: [sampleRawMatchFin] }) };
      }
      if (u.includes('/v4/matches?dateFrom=')) {
        return { ok: true, status: 200, headers: new Map([['x-requests-available-minute', '8']]), json: async () => ({ matches: [] }) };
      }
      if (u.includes('/standings')) {
        return { ok: true, status: 200, headers: new Map([['x-requests-available-minute', '8']]), json: async () => ({ standings: [] }) };
      }
      if (u.includes('competitions/PL/matches?status=FINISHED')) {
        return { ok: true, status: 200, headers: new Map([['x-requests-available-minute', '7']]), json: async () => ({ matches: [sampleRawMatchFin] }) };
      }
      if (u.includes('competitions/PL/matches?status=SCHEDULED')) {
        return { ok: true, status: 200, headers: new Map([['x-requests-available-minute', '6']]), json: async () => ({ matches: [] }) };
      }
      return { ok: true, status: 200, text: async () => sampleFootballRss };
    },
    callUpstream: async ({ payload }) => {
      llmCalls++;
      const sysMsg = payload.messages[0].content;
      const userMsg = payload.messages[1].content;
      assert.equal(userMsg.includes('headline'), false, 'Must NOT make a separate headline translation call');
      if (sysMsg === MATCH_STRICT_TRANSLATOR_SYSTEM_PROMPT && userMsg.includes('Do NOT invent stadium names')) {
        sawMatchAntiStadiumRule = true;
      }
      if (userMsg.includes('scored 8 goals') && !userMsg.includes('keeping every score and number exact') && !droppedDigitOnce) {
        droppedDigitOnce = true;
        return { model: 'full100_sft_v4', reply: 'እቲ ተጻዋታይ ኣብ ዝሓለፈ ዓመት ሽቶታት ኣመዝጊቡ።' };
      }
      if (userMsg.includes('keeping every score and number exact')) {
        return { model: 'full100_sft_v4', reply: 'እቲ ተጻዋታይ ኣብ ዝሓለፈ ዓመት 8 ሽቶታት ኣመዝጊቡ።' };
      }
      if (userMsg.includes('4-year contract')) return { model: 'full100_sft_v4', reply: 'ሪያል ማድሪድ ኣብ ማድሪድ ናይ 4 ዓመት ውዕል ፈሪሙ።' };
      if (userMsg.includes('first-team training')) return { model: 'full100_sft_v4', reply: 'ሰኑይ ምስ ቀዳመይቲ ጋንታ ልምምድ ክጅምር እዩ።' };
      if (userMsg.includes('Arsenal defeated Chelsea 2-1')) return { model: 'full100_sft_v4', reply: 'ኣርሰናል ብ13 ታሕሳስ 2026 ኣብ መበል 16 ሰሙን ፕሪምየር ሊግ ንቸልሲ 2-1 ስዒራታ።' };
      if (userMsg.includes('halftime score')) return { model: 'full100_sft_v4', reply: 'ውጽኢት ቀዳማይ እብረ ኣርሰናል 1-0 ቸልሲ ነይሩ።' };
      if (userMsg.includes('three points')) return { model: 'full100_sft_v4', reply: 'ኣርሰናል ኣብ መበል 16 ሰሙን ፕሪምየር ሊግ 3 ነጥቢ ሓፊሳ።' };
      return { model: 'full100_sft_v4', reply: 'ዜና ኩዕሶ እግሪ።' };
    },
    logger: { warn() {}, error() {}, info() {} },
  });

  assert.equal(syncRes.ok, true);
  assert.equal(syncRes.scoreboard.written, true);
  assert.equal(sawMatchAntiStadiumRule, true);
  assert.equal(syncRes.translated, 2);
  assert.equal(syncRes.retried, 1);
  // 3 sentences (MATCH) + 3 sentences (NEWS) + 1 score-guard retry = 7 calls (0 headline calls!)
  assert.equal(llmCalls, 7, `Expected 7 body-only LLM calls (no headline calls), got ${llmCalls}`);

  const savedDocs = [...mockDb.store.values()];
  const matchDoc = savedDocs.find((d) => d.type === 'MATCH');
  const newsDoc = savedDocs.find((d) => d.type === 'NEWS');
  assert.equal(matchDoc.url, '', 'football-data MATCH docs must store empty url (no outbound link)');
  assert.equal('tiTitle' in matchDoc, false, 'Single-block docs should not write redundant tiTitle');
  assert.ok(newsDoc.tiBody.includes('8') && newsDoc.tiBody.includes('ልምምድ'));
  assert.equal(newsDoc.tiBody, newsDoc.tiSummary);

  // 8. Legacy tiTitle-only doc fallback + offline GPU fallback + dedup helpers
  // 8b. Fair per-source cap (max 3/source) & round-robin rotation in selectWireCandidates
  const rrInput = [
    { articleId: 'mail1', type: 'NEWS', tag: 'MAIL', enTitle: 'Arsenal sign striker from Spain', publishedAt: new Date('2026-12-14T12:00:00Z') },
    { articleId: 'mail2', type: 'NEWS', tag: 'MAIL', enTitle: 'Chelsea confirm new captain', publishedAt: new Date('2026-12-14T11:55:00Z') },
    { articleId: 'mail3', type: 'NEWS', tag: 'MAIL', enTitle: 'Liverpool defender returns to training', publishedAt: new Date('2026-12-14T11:50:00Z') },
    { articleId: 'mail4', type: 'NEWS', tag: 'MAIL', enTitle: 'Tottenham open contract talks with midfielder', publishedAt: new Date('2026-12-14T11:45:00Z') },
    { articleId: 'mail5', type: 'NEWS', tag: 'MAIL', enTitle: 'Everton plan stadium hospitality upgrade', publishedAt: new Date('2026-12-14T11:40:00Z') },
    { articleId: 'bbc1', type: 'NEWS', tag: 'BBC', enTitle: 'Bayern Munich extend coach deal until 2029', publishedAt: new Date('2026-12-14T11:30:00Z') },
    { articleId: 'bbc2', type: 'NEWS', tag: 'BBC', enTitle: 'Napoli top Serie A table after derby win', publishedAt: new Date('2026-12-14T11:20:00Z') },
    { articleId: 'g101', type: 'NEWS', tag: '101G', enTitle: 'Barcelona teenager sets Champions League record', publishedAt: new Date('2026-12-14T11:10:00Z') },
  ];
  const rrOut = selectWireCandidates(rrInput, { maxPerSource: 3 });
  const mailCount = rrOut.filter((x) => x.tag === 'MAIL').length;
  assert.equal(mailCount, 3, 'High-volume source MAIL must be capped at 3 items per run');
  // First 3 picks should rotate across all 3 distinct sources (MAIL, BBC, 101G) before MAIL repeats
  assert.deepEqual(
    rrOut.slice(0, 3).map((x) => x.tag),
    ['BBC', 'MAIL', '101G'],
    'Round-robin must prioritize major outlets (BBC) and give every active Feedly outlet a slot before repeating'
  );

  assert.equal(checkScoreGuard('Arsenal beat Chelsea 2-1 in London.', 'ኣርሰናል ንቸልሲ 2-1 ስዒራታ።').needsRetry, false);
  assert.ok(titleJaccardOverlap('Arsenal beat Chelsea 2-1 in Premier League', 'Arsenal beat Chelsea 2-1 in Premier League clash') >= 0.5);
  assert.equal(
    selectWireCandidates([
      { articleId: 'm1', type: 'MATCH', tag: 'PL', enTitle: 'Arsenal beat Chelsea 2-1', publishedAt: new Date('2026-12-13T12:00:00Z') },
      { articleId: 'r1', type: 'NEWS', tag: 'BBC', enTitle: 'Liverpool extend lead', publishedAt: new Date('2026-12-13T11:00:00Z') },
    ]).length,
    2
  );
  const fdSingle = await fetchFootballDataItems({
    apiKey: 'tok',
    competitions: [{ code: 'PL', tag: 'PL', name: 'Premier League', url: FOOTBALL_DATA_SITE_URL }],
    sleepImpl: async () => {},
    fetchImpl: async () => ({ ok: true, status: 200, headers: new Map([['x-requests-available-minute', '9']]), json: async () => ({ matches: [] }) }),
    logger: { warn() {}, error() {}, info() {} },
  });
  assert.equal(fdSingle.requestsMade, 2);

  const serLegacyTitleOnly = serializeArticleDoc('legacy_title_only', {
    sourceType: 'rss',
    sourceUrl: 'https://www.bbc.com/sport/football/old',
    tiTitle: 'ኣርሰናል ንቸልሲ 2-1 ስዒራታ',
    enTitle: 'Arsenal beat Chelsea 2-1',
    translationStatus: 'done',
  });
  assert.equal(serLegacyTitleOnly.tiBody, 'ኣርሰናል ንቸልሲ 2-1 ስዒራታ', 'Legacy tiTitle-only doc must fall back cleanly');
  assert.equal(serLegacyTitleOnly.enBody, 'Arsenal beat Chelsea 2-1');

  const offlineDb = createMockDb();
  const offlineRun = await runSportsFeedSync({
    db: offlineDb,
    now: testNow,
    env: { LLM_ENDPOINT_URL: 'https://sleeping.modal.run', LLM_API_KEY: 'tok', ACTIVE_LEAGUES: 'ALL' },
    feeds: [{ id: 'f24', tag: 'F24', sourceName: 'France 24 Football', footballOnly: true, url: 'https://www.france24.com/en/sport/rss' }],
    sleepImpl: async () => {},
    fetchImpl: async () => ({ ok: true, status: 200, text: async () => sampleFootballRss }),
    callUpstream: async () => {
      const err = new Error('GPU sleeping');
      err.httpStatus = 503;
      throw err;
    },
    logger: { warn() {}, error() {}, info() {} },
  });
  assert.equal(offlineRun.created, 1);
  assert.equal(offlineRun.pending, 1);
  assert.equal(offlineRun.translated, 0);

  // 9. Dedicated PL + UCL Multi-Source Engine, 8 Formulas, Fault Isolation, Dedup & Hard-Gate Translation
  // 9a. LLM-safe phrasing validator
  assert.equal(validateLlmSafeEnglish('Arsenal hosts Chelsea at 20:00 UTC.').ok, false);
  assert.deepEqual(
    validateLlmSafeEnglish('Arsenal hosts Chelsea and was held to a draw with a clean sheet at 20:00 UTC. This match is part of Matchday 16.').violations.sort(),
    ['clean_sheet_idiom', 'held_to_a_draw', 'hosts_verb', 'matchday_filler', 'raw_utc']
  );
  assert.equal(
    validateLlmSafeEnglish('Arsenal plays at home against Chelsea on 19 December 2026. Arsenal kept 8 matches without conceding a goal.').ok,
    true
  );

  // 9b. ClubElo CSV & Understat JSON parsers + full player/club name & clean injury formatting
  assert.equal(CLUBELO_TIMEOUT_MS, 4000, 'ClubElo timeout must be trimmed to 4000ms');
  assert.equal(cleanDisplayClubName('Man City'), 'Manchester City');
  assert.equal(cleanDisplayClubName('Man United'), 'Manchester United');
  assert.equal(formatFullPlayerName('Nicolas', 'Jackson', 'N.Jackson'), 'Nicolas Jackson');
  assert.equal(formatFullPlayerName('Erling', 'Haaland', 'Haaland'), 'Erling Haaland');
  assert.equal(formatFullPlayerName('João Pedro', 'Junqueira de Jesus', 'João Pedro'), 'João Pedro');
  const cleanInj = formatCleanInjurySentence('Thigh injury - Unknown return date');
  assert.equal(cleanInj, 'The club injury report lists a thigh injury with an unknown return date.');
  assert.equal(/[:-]/.test(cleanInj), false, 'Clean injury sentence must contain no inner colons or hyphens');

  assert.equal(normalizeClubKey('Manchester City FC'), 'man city');
  assert.equal(normalizeClubKey('Man City'), 'man city');
  assert.equal(normalizeClubKey('FC Bayern München'), 'bayern');
  assert.equal(normalizeClubKey('AFC Bournemouth'), 'bournemouth');
  const eloMap = parseClubEloCsv([
    'Rank,Club,Country,Level,Elo,From,To',
    '1,Arsenal,ENG,1,1982.4,2026-12-01,2026-12-14',
    '2,Man City,ENG,1,1965.2,2026-12-01,2026-12-14',
    '42,Bournemouth,ENG,1,1790.1,2026-12-01,2026-12-14',
  ].join('\n'));
  assert.equal(eloMap.arsenal.elo, 1982);
  assert.equal(eloMap['man city'].elo, 1965);
  assert.equal(eloMap.bournemouth.elo, 1790);

  const usParsed = parseUnderstatLeagueJson({
    teams: {
      1: {
        title: 'Arsenal',
        history: [
          { pts: 3, scored: 2, missed: 0, xG: 1.4, xGA: 0.7, xpts: 1.8 },
          { pts: 3, scored: 3, missed: 1, xG: 1.6, xGA: 1.1, xpts: 1.6 },
          { pts: 3, scored: 2, missed: 0, xG: 1.5, xGA: 0.9, xpts: 1.7 },
          { pts: 3, scored: 1, missed: 0, xG: 0.9, xGA: 0.8, xpts: 1.2 },
        ],
      },
      2: {
        title: 'Liverpool',
        history: [
          { pts: 1, scored: 1, missed: 1, xG: 2.3, xGA: 0.6, xpts: 2.5 },
          { pts: 3, scored: 2, missed: 0, xG: 2.1, xGA: 0.4, xpts: 2.6 },
          { pts: 1, scored: 0, missed: 0, xG: 1.9, xGA: 0.5, xpts: 2.4 },
          { pts: 3, scored: 2, missed: 1, xG: 2.0, xGA: 0.8, xpts: 2.3 },
        ],
      },
    },
    players: [{ player_name: 'Bukayo Saka', team_title: 'Arsenal', goals: '9', assists: '7', xG: '6.4', xA: '5.1' }],
  });
  assert.equal(usParsed.teams[0].team, 'Arsenal');
  assert.equal(usParsed.teams[0].rank, 1);
  assert.equal(usParsed.teams[0].xRank, 2);
  assert.ok(usParsed.teams[0].ptsDiff >= 5.0);

  // 9c. All 8 numbers-only formula builders
  const syntheticSources = {
    footballData: {
      ok: true,
      data: {
        standings: {
          PL: {
            code: 'PL',
            name: 'Premier League',
            total: [
              { position: 1, team: 'Arsenal', teamKey: 'arsenal', playedGames: 16, won: 11, draw: 4, lost: 1, points: 37, goalsFor: 31, goalsAgainst: 12, goalDifference: 19 },
              { position: 2, team: 'Liverpool', teamKey: 'liverpool', playedGames: 16, won: 10, draw: 4, lost: 2, points: 34, goalsFor: 29, goalsAgainst: 14, goalDifference: 15 },
              { position: 4, team: 'Chelsea', teamKey: 'chelsea', playedGames: 16, won: 9, draw: 4, lost: 3, points: 31, goalsFor: 28, goalsAgainst: 16, goalDifference: 12 },
            ],
            home: [
              { position: 1, team: 'Arsenal', teamKey: 'arsenal', playedGames: 8, won: 7, draw: 1, lost: 0, points: 22, goalsFor: 19, goalsAgainst: 5, goalDifference: 14 },
            ],
            away: [],
          },
          CL: {
            code: 'CL',
            name: 'UEFA Champions League',
            total: [
              { position: 1, team: 'Real Madrid', teamKey: 'real madrid', playedGames: 6, won: 6, draw: 0, lost: 0, points: 18, goalsFor: 22, goalsAgainst: 10, goalDifference: 12 },
              { position: 2, team: 'Bayern Munich', teamKey: 'bayern', playedGames: 6, won: 5, draw: 0, lost: 1, points: 15, goalsFor: 18, goalsAgainst: 7, goalDifference: 11 },
            ],
            home: [
              { position: 1, team: 'Real Madrid', teamKey: 'real madrid', playedGames: 3, won: 3, draw: 0, lost: 0, points: 9, goalsFor: 12, goalsAgainst: 4, goalDifference: 8 },
            ],
            away: [],
          },
        },
        scorers: {
          CL: [
            { player: 'Kylian Mbappe', team: 'Real Madrid', teamKey: 'real madrid', goals: 8, assists: 2, penalties: 1, playedMatches: 6 },
            { player: 'Harry Kane', team: 'Bayern Munich', teamKey: 'bayern', goals: 6, assists: 1, penalties: 2, playedMatches: 6 },
          ],
        },
        finishedMatches: [
          { id: 'f1', comp: 'PL', utcDate: '2026-12-13T14:00:00Z', status: 'FINISHED', home: 'Bournemouth', away: 'Arsenal', homeKey: 'bournemouth', awayKey: 'arsenal', homeScore: 2, awayScore: 1 },
        ],
        upcomingMatches: [
          { id: 'u1', comp: 'PL', utcDate: '2026-12-19T17:30:00Z', status: 'SCHEDULED', home: 'Arsenal', away: 'Chelsea', homeKey: 'arsenal', awayKey: 'chelsea' },
          { id: 'u2', comp: 'PL', utcDate: '2026-12-20T16:30:00Z', status: 'SCHEDULED', home: 'Liverpool', away: 'Bournemouth', homeKey: 'liverpool', awayKey: 'bournemouth' },
        ],
      },
    },
    fpl: {
      ok: true,
      data: {
        topScorers: [
          { name: 'Haaland', team: 'Manchester City', teamKey: 'man city', goals: 16, assists: 2 },
          { name: 'Salah', team: 'Liverpool', teamKey: 'liverpool', goals: 13, assists: 9 },
        ],
        topAssists: [
          { name: 'Saka', team: 'Arsenal', teamKey: 'arsenal', assists: 10, goals: 8 },
        ],
        highOwnInjuries: [
          { name: 'Saka', team: 'Arsenal', teamKey: 'arsenal', ownership: 38.2, status: 'd', chance: 75, news: 'Hamstring knock - 75% chance of playing' },
        ],
        topScorerByClub: {
          arsenal: { name: 'Saka', goals: 8 },
          chelsea: { name: 'Palmer', goals: 11 },
        },
      },
    },
    espn: {
      ok: true,
      data: {
        matches: [
          {
            id: '401878746',
            comp: 'PL',
            compName: 'Premier League',
            utcDate: '2026-12-13T14:00:00Z',
            home: 'Bournemouth',
            away: 'Arsenal',
            homeKey: 'bournemouth',
            awayKey: 'arsenal',
            homeScore: 2,
            awayScore: 1,
            stats: {
              home: { possessionPct: 46.1, totalShots: 18, shotsOnTarget: 6, wonCorners: 6, saves: 4 },
              away: { possessionPct: 53.9, totalShots: 13, shotsOnTarget: 5, wonCorners: 5, saves: 2 },
            },
          },
        ],
      },
    },
    clubElo: { ok: true, data: { date: '2026-12-14', ratingsByKey: eloMap } },
    bigBalls: { ok: false, skipped: true, data: { eplMatches: [], uclMatches: [], eplXgLeaders: [] } },
    uefa: { ok: true, data: { seasonYear: 2027, finishedMatches: [], upcomingMatches: [] } },
    understat: { ok: true, data: { seasonStartYear: 2026, ...usParsed } },
    fotMob: { ok: false, data: { PL: null, CL: null } },
  };

  const plUclBuilt = buildPlUclFormulaStories({ sources: syntheticSources, maxStories: 8, activeLeagues: 'ALL', now: testNow });
  assert.equal(plUclBuilt.length, 8, 'All 8 distinct PL/UCL formulas must build cleanly');
  const formulaNames = new Set(plUclBuilt.map((s) => s.formula));
  for (const expectedFormula of [
    'ESPN_BOX_SCORE',
    'CLUBELO_UPSET',
    'FPL_SCORERS_RACE',
    'UCL_SCORERS_RACE',
    'UNDERSTAT_XG_GAP',
    'TABLE_RACE',
    'FPL_INJURY_ALERT',
    'PL_BIG_PREVIEW',
  ]) {
    assert.ok(formulaNames.has(expectedFormula), `Missing expected formula: ${expectedFormula}`);
  }
  for (const st of plUclBuilt) {
    assert.equal(st.url, '', `Formula ${st.formula} must have empty url`);
    assert.equal(st.sourceType, 'leon-data', `Formula ${st.formula} must set sourceType='leon-data'`);
    assert.equal(st.strictFormula, true);
    assert.equal(validateLlmSafeEnglish(st.enBody).ok, true, `Formula ${st.formula} failed LLM-safe check: ${st.enBody}`);
    assert.equal(/\bsit(?:ting)?\b/i.test(st.enBody), false, `Formula ${st.formula} must use plain verbs instead of sit/sitting: ${st.enBody}`);
  }
  const espnBoxStory = plUclBuilt.find((s) => s.formula === 'ESPN_BOX_SCORE');
  assert.deepEqual(espnBoxStory.matchStats, {
    h: 'Bournemouth',
    a: 'Arsenal',
    hp: 46,
    ap: 54,
    hs: 18,
    as: 13,
    hot: 6,
    aot: 5,
  }, 'ESPN_BOX_SCORE must attach compact matchStats for terminal stat bar rendering');

  // 9d. Change-only number-hash deduplication
  const idA1 = buildFormulaChangeHashId('FPL_SCORERS_RACE', ['Haaland', 16, 'Salah', 13]);
  const idA2 = buildFormulaChangeHashId('FPL_SCORERS_RACE', ['Haaland', 16, 'Salah', 13]);
  const idB1 = buildFormulaChangeHashId('FPL_SCORERS_RACE', ['Haaland', 17, 'Salah', 13]);
  assert.equal(idA1, idA2, 'Unchanged numbers must produce identical change-only Firestore doc ID');
  assert.notEqual(idA1, idB1, 'Changed goal tally must produce a fresh Firestore doc ID');

  // 9e. Fault-isolation across unofficial adapters (403 / timeout / HTML error page must NEVER throw)
  const fail403Fetch = async () => ({ ok: false, status: 403, text: async () => 'Forbidden', json: async () => ({}) });
  const failErrFetch = async () => {
    throw new Error('ETIMEDOUT');
  };
  const silentLog = { warn() {}, error() {}, info() {} };
  assert.equal((await fetchEspnPlUcl({ fetchImpl: fail403Fetch, logger: silentLog })).ok, false);
  assert.equal((await fetchClubEloRatings({ fetchImpl: failErrFetch, logger: silentLog })).ok, false);
  assert.equal((await fetchBigBallsData({ apiKey: '', fetchImpl: fail403Fetch, logger: silentLog })).skipped, true);
  assert.equal((await fetchUefaUclMatches({ fetchImpl: fail403Fetch, logger: silentLog })).ok, false);
  assert.equal(
    (await fetchUnderstatPlXg({
      fetchImpl: async () => ({ ok: true, status: 200, text: async () => '<!DOCTYPE html><html>Error</html>' }),
      logger: silentLog,
    })).ok,
    false
  );
  assert.equal((await fetchFotMobPlUcl({ fetchImpl: fail403Fetch, logger: silentLog })).ok, false);
  const allFailRes = await fetchAllPlUclSources({ env: {}, fetchImpl: failErrFetch, sleepImpl: async () => {}, logger: silentLog });
  assert.equal(allFailRes.sourceStatus.length, 12);
  assert.equal(allFailRes.sourceStatus.every((s) => !s.ok), true);
  assert.equal(allFailRes.sources.understat.skipped, true, 'Understat must be disabled/skipped by default');
  assert.equal(allFailRes.sources.highlightly.skipped, true, 'Highlightly must skip cleanly when HIGHLIGHTLY_API_KEY unset');

  // 9f. Hard-gate strict translation: 100% digit exactness + zero phantom stadium (rejects on persistent failure)
  const xgFormulaItem = plUclBuilt.find((s) => s.formula === 'UNDERSTAT_XG_GAP');
  const strictRejectDigit = await translateWireItem(xgFormulaItem, {
    completionsUrl: 'https://demo.modal.run/v1/chat/completions',
    apiKey: 'tok',
    modelTag: 'full100_sft_v4',
    timeoutMs: 10000,
    callUpstream: async () => ({
      model: 'full100_sft_v4',
      // Drops all decimal numbers -> fails 100% digit exactness on attempt 1 AND retry
      reply: 'ኣርሰናል ኣብ ፕሪምየር ሊግ ብጽቡቕ ብቕዓት ትጻወት ኣላ።',
    }),
  });
  assert.equal(strictRejectDigit.hardGateFailed, true, 'Formula story with dropped digits after retry must hard-fail');
  assert.equal(strictRejectDigit.tiBody, '');

  const previewItem = plUclBuilt.find((s) => s.formula === 'PL_BIG_PREVIEW');
  let venueAttempts = 0;
  const strictRejectVenue = await translateWireItem(previewItem, {
    completionsUrl: 'https://demo.modal.run/v1/chat/completions',
    apiKey: 'tok',
    modelTag: 'full100_sft_v4',
    timeoutMs: 10000,
    callUpstream: async ({ payload }) => {
      venueAttempts++;
      const u = payload.messages[1].content;
      if (u.includes('faces Chelsea in the Premier League.')) {
        return { model: 'full100_sft_v4', reply: 'ኣርሰናል ኣብ ፕሪምየር ሊግ ምስ ቸልሲ ክትጻወት እያ።' };
      }
      // Persistently injects phantom stadium ቪሰንተ ካልደሮን even on retry
      return { model: 'full100_sft_v4', reply: 'ቀዳመይቲ ኣርሰናል 19 ታሕሳስ 2026 ኣብ ቪሰንተ ካልደሮን ምስ 4ይቲ ቸልሲ ትጻወት።' };
    },
  });
  assert.equal(strictRejectVenue.hardGateFailed, true, 'Formula story with persistent phantom stadium must hard-fail');
  assert.ok(venueAttempts >= 3, 'Must retry once before hard-rejecting');

  // 10. Interactive Match Center: ESPN formation/XI extraction, scoreboard detail attach & compact tables doc
  const parsedLineups = extractEspnRosterLineup(
    [
      {
        homeAway: 'home',
        formation: '4-3-3',
        team: { id: '359', displayName: 'Arsenal' },
        roster: [
          { starter: true, formationPlace: '9', athlete: { displayName: 'Kai Havertz', lastName: 'Havertz' } },
          { starter: true, formationPlace: '1', athlete: { displayName: 'David Raya', lastName: 'Raya' } },
          { starter: false, formationPlace: null, athlete: { displayName: 'Bench Sub', lastName: 'Sub' } },
        ],
      },
      {
        homeAway: 'away',
        formation: '4-2-3-1',
        team: { id: '349', displayName: 'AFC Bournemouth' },
        roster: [
          { starter: true, formationPlace: '1', athlete: { displayName: 'Djordje Petrovic', lastName: 'Petrovic' } },
          { starter: true, formationPlace: '4', athlete: { displayName: 'Lewis Cook', lastName: 'Cook' } },
        ],
      },
    ],
    { homeId: '359', homeKey: 'arsenal', awayId: '349', awayKey: 'bournemouth' }
  );
  assert.equal(parsedLineups.home.formation, '4-3-3');
  assert.deepEqual(parsedLineups.home.startingXI, ['Raya', 'Havertz'], 'Starters must sort by formationPlace and exclude subs');
  assert.equal(parsedLineups.away.formation, '4-2-3-1');
  assert.deepEqual(parsedLineups.away.startingXI, ['Petrovic', 'Cook']);

  const detailObj = buildEspnMatchDetail(
    { possessionPct: 53.9, totalShots: 13, shotsOnTarget: 8, wonCorners: 5, saves: 2 },
    { possessionPct: 46.1, totalShots: 18, shotsOnTarget: 3, wonCorners: 6, saves: 4 },
    parsedLineups
  );
  assert.deepEqual(detailObj, {
    hp: 54, ap: 46, hs: 13, as: 18, hot: 8, aot: 3, hc: 5, ac: 6, hsv: 2, asv: 4,
    hForm: '4-3-3', aForm: '4-2-3-1', hXI: ['Raya', 'Havertz'], aXI: ['Petrovic', 'Cook'],
    stats: { poss: [54, 46], shots: [13, 18], sot: [8, 3], corners: [5, 6], saves: [2, 4] },
  });

  const enrichedSb = attachEspnDetailsToScoreboard(
    [
      { id: 1, comp: 'PL', utcDate: '2026-12-13T14:00:00Z', home: 'Arsenal', away: 'Bournemouth', homeScore: 2, awayScore: 0 },
      { id: 2, comp: 'SA', utcDate: '2026-12-13T17:00:00Z', home: 'Inter', away: 'Milan', homeScore: 1, awayScore: 1 },
    ],
    [{ comp: 'PL', utcDate: '2026-12-13T14:00:00Z', home: 'Arsenal', away: 'AFC Bournemouth', homeKey: 'arsenal', awayKey: 'bournemouth', homeScore: 2, awayScore: 0, detail: detailObj }]
  );
  assert.deepEqual(enrichedSb[0].detail, detailObj, 'Matching finished PL game must attach ESPN detail');
  assert.equal(enrichedSb[1].detail, undefined, 'Non-matching Serie A game must stay clean');

  const compactTblSnap = buildCompactTablesSnapshot(
    {
      PL: {
        table: [
          { position: 1, team: 'Arsenal', tla: 'ARS', playedGames: 15, won: 10, draw: 4, lost: 1, goalDifference: 13, points: 34, form: 'W,W,D,W,W' },
          { position: 2, team: 'Man City', tla: 'MCI', playedGames: 15, won: 9, draw: 1, lost: 5, goalDifference: 10, points: 28, form: 'W,L,W,W,D' },
        ],
      },
    },
    testNow
  );
  assert.deepEqual(compactTblSnap.leagues.PL[0], {
    pos: 1, team: 'Arsenal', tla: 'ARS', p: 15, w: 10, d: 4, l: 1, gd: 13, pts: 34, form: 'WWDWW',
  });

  const tblDb = createMockDb();
  let tblFetchCount = 0;
  const tblSyncRes = await syncLeagueTablesSnapshot({
    db: tblDb,
    apiKey: 'fd-tok',
    prefetchedStandings: { PL: { table: [{ position: 1, team: 'Arsenal', tla: 'ARS', playedGames: 15, won: 10, draw: 4, lost: 1, goalDifference: 13, points: 34, form: 'W,W,D,W,W' }] } },
    leagues: [{ code: 'PL', tag: 'PL', name: 'Premier League' }, { code: 'PD', tag: 'LIGA', name: 'La Liga' }],
    now: testNow,
    sleepImpl: async () => {},
    fetchImpl: async (url) => {
      tblFetchCount++;
      assert.ok(String(url).includes('/competitions/PD/standings'), 'Must skip already-prefetched PL and only fetch PD');
      return {
        ok: true,
        status: 200,
        headers: new Map([['x-requests-available-minute', '8']]),
        json: async () => ({
          standings: [{ type: 'TOTAL', table: [{ position: 1, team: { shortName: 'Real Madrid', tla: 'RMA' }, playedGames: 16, won: 12, draw: 3, lost: 1, goalDifference: 21, points: 39, form: 'W,W,W,D,W' }] }],
        }),
      };
    },
    logger: silentLog,
  });
  assert.equal(tblSyncRes.ok, true);
  assert.equal(tblSyncRes.written, true);
  assert.equal(tblFetchCount, 1);
  assert.equal(tblSyncRes.leaguesCount, 2);
  assert.equal(tblDb.scoreboardStore.get('tables').leagues.PD[0].form, 'WWWDW');

  // 11. Hybrid NLG Templates, FPL_MATCH_SCORERS, TITLE_PROJECTION, Entity Shielding, Anti-Loop & RSS Cleanup
  // 11a. FPL_MATCH_SCORERS + TITLE_PROJECTION + Atomic 1-fact validation + 100% deterministic Tigrigna NLG parity
  const mappedFplFx = parseFplFixtureEvents(
    [
      {
        id: 140,
        event: 15,
        finished: true,
        kickoff_time: '2026-12-13T16:30:00Z',
        team_h: 1,
        team_a: 6,
        team_h_score: 2,
        team_a_score: 1,
        stats: [
          { identifier: 'goals_scored', h: [{ value: 1, element: 10 }, { value: 1, element: 11 }], a: [{ value: 1, element: 20 }] },
          { identifier: 'saves', h: [{ value: 4, element: 12 }], a: [] },
          { identifier: 'yellow_cards', h: [{ value: 2, element: 10 }], a: [{ value: 1, element: 20 }] },
        ],
      },
    ],
    {
      teamById: {
        1: { id: 1, code: 'ARS', name: 'Arsenal', key: 'arsenal' },
        6: { id: 6, code: 'CHE', name: 'Chelsea', key: 'chelsea' },
      },
      playerById: {
        10: { id: 10, name: 'Bukayo Saka' },
        11: { id: 11, name: 'Kai Havertz' },
        12: { id: 12, name: 'David Raya' },
        20: { id: 20, name: 'Cole Palmer' },
      },
    }
  );
  assert.equal(mappedFplFx.length, 1);
  const fplScorerStories = buildFplMatchScorersStories({ fplFixtures: { data: { matches: mappedFplFx } } }, testNow);
  assert.equal(fplScorerStories.length, 1);
  assert.equal(fplScorerStories[0].formula, 'FPL_MATCH_SCORERS');
  assert.equal(fplScorerStories[0].nlgMode, 'deterministic_template');
  assert.equal(validateAtomicFormulaLines(fplScorerStories[0].summaryLines).ok, true);

  const parsedFcProj = parseFootballChartsProjection({
    projection: {
      league: 'premier',
      season: '2026-2027',
      run_date: '2026-12-14',
      n_sims: 10000,
      teams: {
        Arsenal: { title: 0.642, top4: 0.968, bottom3: 0.0, mean_pts: 82.4, pts_now: 34, played: 15 },
        'Man City': { title: 0.245, top4: 0.881, bottom3: 0.0, mean_pts: 76.1, pts_now: 28, played: 15 },
        Wolves: { title: 0.0, top4: 0.001, bottom3: 0.724, mean_pts: 29.2, pts_now: 8, played: 15 },
      },
    },
  });
  const parsedFcGt = parseFootballChartsGoalTiming({
    time_bins: ['0-15', '15-30', '30-45', '45+', '46-60', '60-75', '75-90', '90+'],
    stats: { total_goals: 417, most_active_period: '46-60', period_totals: [62, 53, 60, 16, 71, 61, 66, 28], late_goals: 94, match_count: 149 },
    data: [{ team: 'Chelsea', total: 30, late_share_pct: 23 }],
  });
  const projStories = buildTitleProjectionStories({ footballCharts: { data: { projection: parsedFcProj, goalTiming: parsedFcGt } } }, testNow);
  assert.equal(projStories.length, 2);
  assert.equal(projStories[0].tag, 'PROJ·PL');
  assert.equal(projStories[0].nlgMode, 'deterministic_template');

  // Verify ALL deterministic NLG stories have 100% digit parity, 0 Latin leaks, 0 placeholders, 0 loops, and <= 14 words/line
  const allDeterministic = [...plUclBuilt, ...fplScorerStories, ...projStories].filter((s) => s.nlgMode === 'deterministic_template');
  assert.ok(allDeterministic.length >= 10, `Expected >= 10 deterministic NLG stories (including $0 GPU FPL_INJURY_ALERT), got ${allDeterministic.length}`);
  for (const st of allDeterministic) {
    assert.ok(st.tiBody && st.tiBody.includes('። '), `${st.formula} must end finite-verb lead with ። (Golden House Style): ${st.tiBody}`);
    assert.equal(/[A-Za-z]/.test(st.tiBody), false, `${st.formula} deterministic Tigrigna must contain zero Latin letters: ${st.tiBody}`);
    assert.equal(/__\w+__/.test(st.tiBody), false, `${st.formula} must have zero leftover placeholders`);
    assert.equal(checkRepetitionLoop(st.tiBody).looped, false, `${st.formula} must have zero repetition loops`);
    assert.equal(checkScoreGuard(st.enBody, st.tiBody).needsRetry, false, `${st.formula} must have 100% digit parity:\nEN: ${st.enBody}\nTI: ${st.tiBody}`);
    assert.equal(validateAtomicFormulaLines(st.summaryLines).ok, true, `${st.formula} must obey <=14-word atomic lines: ${JSON.stringify(st.summaryLines)}`);
  }
  // Verify native Eritrean Tigrigna broadcast phrasing & Golden House Style
  assert.equal(formatFullPlayerName('Jan Paul', 'van Hecke', 'Van Hecke'), 'Jan Paul van Hecke');
  assert.equal(formatFullPlayerName('João Pedro', 'Junqueira de Jesus', 'João Pedro'), 'João Pedro');
  const boxTi = allDeterministic.find((s) => s.formula === 'ESPN_BOX_SCORE').tiBody;
  assert.ok(boxTi.includes('ኩዕሶ') && !boxTi.includes('ዋንነት ኩዕሶ ክትቆጻጸር') && !boxTi.includes('ዋንነት ኩዕሶ ተቆጻጺራ') && boxTi.includes('ፈተነታት') && !boxTi.includes('ፍተነታት') && boxTi.includes('ናብ ሸቶ') && boxTi.includes('ኣብ ዝተኻየደ እዚ ጸወታ') && /\dብ\d/.test(boxTi));
  const xgTi = allDeterministic.find((s) => s.formula === 'UNDERSTAT_XG_GAP').tiBody;
  assert.ok(
    xgTi.includes('ብስታቲስቲክስ ክትረኽቦ ዝግብኣ ነጥቢ') &&
      xgTi.includes('ብመሰረት ዝፈጠረቶ ዕድላት') &&
      xgTi.includes('ኣብ መስመር መጥቃዕቲ ድማ') &&
      xgTi.includes('ከተመዝግቦ ዝግብኣ') &&
      (xgTi.includes('ትሒታ ትርከብ') || xgTi.includes('በሊጻ ትርከብ')) &&
      !xgTi.includes('ዝተገመተ ነጥ') &&
      !xgTi.includes('ዝተገመተ ሸቶ') &&
      !xgTi.includes('ሰደቓ ትጽቢት') &&
      !xgTi.includes('ዝተጸበየ')
  );
  const projTitleTi = projStories[0].tiBody;
  assert.ok(
    projTitleTi.includes('ኣብ ላዕለዎት 4 ናይ ምውዳእ') &&
      projTitleTi.includes('ዝተገመተ ነጥብን') &&
      projTitleTi.includes('ኣብ ዝለዓለ ሓደጋ ምውራድ ትርከብ።') &&
      !projTitleTi.includes('4ን') &&
      !projTitleTi.includes('ዝተጸበየ')
  );
  const fplScorersTi = allDeterministic.find((s) => s.formula === 'FPL_SCORERS_RACE').tiBody;
  assert.ok(fplScorersTi.includes('ተጻዋታይ ') && fplScorersTi.includes('ፕሪምየር ሊግ') && !fplScorersTi.includes('ንሊግ ይመርሕ ኣሎ'));
  const tableRaceTi = allDeterministic.find((s) => s.formula === 'TABLE_RACE').tiBody;
  assert.ok(/ን[\u1200-\u135A\s-]+ቀዲማ/.test(tableRaceTi) && !tableRaceTi.includes('ቅድሚ '), 'TABLE_RACE lead must use object prefix ን- + ቀዲማ');
  assert.ok(!tableRaceTi.includes('ስዕረት ኣመዝጊባ'), 'TABLE_RACE home record must use ኣለዋ');
  assert.equal(/ኣብ ሜዳኣ\s+ኣርሰናል/.test(tableRaceTi), false, 'Home unbeaten clause must put club name before ኣብ ሜዳኣ');
  assert.equal(transliterateNameToTi('Anastasios Douvikas'), 'ኣናስታስዮስ ዱቪካስ');
  assert.equal(renderDeterministicTigrigna(null), null);

  // Football Charts fault-isolation & Highlightly optional skip check
  assert.equal((await fetchFootballChartsPl({ fetchImpl: fail403Fetch, bypassCache: true, logger: silentLog })).ok, false);
  assert.equal((await fetchHighlightlyPlUcl({ apiKey: '', fetchImpl: fail403Fetch, logger: silentLog })).skipped, true);

  // 11b. Entity-placeholder shielding & restoration + $0 GPU FPL_INJURY_ALERT check
  const shieldEx = shieldEntitiesForTranslation('Chelsea face Manchester City in the Premier League on Saturday.');
  assert.ok(shieldEx.shieldedText.includes('__CLUB_1__') && shieldEx.shieldedText.includes('__CLUB_2__') && shieldEx.shieldedText.includes('__COMP_1__'));
  assert.equal(/\bChelsea\b|\bManchester City\b|\bPremier League\b/.test(shieldEx.shieldedText), false);
  const restoredEx = restoreShieldedEntities('__CLUB_2__ ኣብ __COMP_1__ ምስ __CLUB_1__ ክትጻወት እያ።', shieldEx.entries);
  assert.equal(restoredEx.allRestored, true);
  assert.equal(restoredEx.text, 'ቸልሲ ኣብ ፕሪምየር ሊግ ምስ ማንቸስተር ሲቲ ክትጻወት እያ።');
  assert.equal(/__\w+__/.test(restoredEx.text), false);

  // FPL_INJURY_ALERT is now $0 GPU deterministic template
  const injStory = plUclBuilt.find((s) => s.formula === 'FPL_INJURY_ALERT');
  assert.equal(injStory.nlgMode, 'deterministic_template', 'FPL_INJURY_ALERT must render via $0 GPU deterministic template');
  assert.ok(injStory.tiBody.includes('ሓበሬታ ብዛዕባ ምስላፍ') && injStory.tiBody.includes('75%') && injStory.tiBody.includes('38.2%'));
  assert.equal(/[A-Za-z]/.test(injStory.tiBody), false, 'Deterministic FPL_INJURY_ALERT must have zero Latin leaks');

  // End-to-end shielded LLM translation path (`nlgMode: 'llm_shielded'`) still works cleanly when invoked
  const syntheticShieldedItem = { ...injStory, nlgMode: 'llm_shielded' };
  let sawShieldedPrompt = false;
  const shieldedRes = await translateWireItem(syntheticShieldedItem, {
    completionsUrl: 'https://demo.modal.run/v1/chat/completions',
    apiKey: 'tok',
    modelTag: 'full100_sft_v4',
    timeoutMs: 10000,
    callUpstream: async ({ payload }) => {
      assert.equal(payload.repetition_penalty >= 1.12, true, 'translateWireItem must use repetition_penalty >= 1.12');
      const u = payload.messages[1].content;
      if (u.includes('__CLUB_1__')) sawShieldedPrompt = true;
      if (u.includes('availability update')) return { model: 'full100_sft_v4', reply: 'ሓበሬታ ድሉውነት __CLUB_1__ ብዛዕባ ሳካ' };
      if (u.includes('75%')) return { model: 'full100_sft_v4', reply: 'ሳካ ካብ __CLUB_1__ 75% ዕድል ምጽዋት ኣለዎ።' };
      if (u.includes('faces')) return { model: 'full100_sft_v4', reply: '__CLUB_1__ ብ19 ታሕሳስ 2026 ምስ __CLUB_2__ ክትጻወት እያ።' };
      return { model: 'full100_sft_v4', reply: 'ሳካ ብ38.2% ኣመሓደርቲ __COMP_1__ ተመሪጹ ኣሎ።' };
    },
  });
  assert.equal(sawShieldedPrompt, true, 'llm_shielded mode must shield club/comp entities before LLM call');
  assert.equal(shieldedRes.hardGateFailed, false);
  assert.equal(/__\w+__/.test(shieldedRes.tiBody), false, 'Restored output must contain zero placeholder tokens');
  assert.ok(shieldedRes.tiBody.includes('ኣርሰናል') && shieldedRes.tiBody.includes('ቸልሲ'));

  // 11c. Consecutive repetition-loop detector + general hallucination guard (ስታድዮም, ትግመት, ፖቼቲኖ)
  assert.equal(
    checkRepetitionLoop('ኣርሰናል ኣብ ፕሪምየር ሊግ ኣርሰናል ኣብ ፕሪምየር ሊግ ተዓዊታ።').looped,
    true,
    'Must detect consecutive 4-word Ge ez clause repeat'
  );
  assert.equal(
    checkRepetitionLoop('ኣርሰናል ኣብ ፕሪምየር ሊግ ንቸልሲ 2-1 ስዒራታ።').looped,
    false
  );
  assert.equal(
    checkMatchHallucinationGuard('Chelsea beat Everton 2-0.', 'ጋንታ ፖቼቲኖ ኣብ ስታድዮም ቸልሲ ክትስዕር ትግመት።').reasons.length >= 3,
    true,
    'General guard must flag unmentioned ፖቼቲኖ, ስታድዮም, and ትግመት simultaneously'
  );

  // RSS anti-loop drop test
  const loopingNewsRes = await translateWireItem(
    {
      type: 'NEWS',
      enTitle: 'Arsenal beat Chelsea in London',
      summaryLines: ['Arsenal defeated Chelsea at home on Sunday afternoon.'],
    },
    {
      completionsUrl: 'https://demo.modal.run/v1/chat/completions',
      apiKey: 'tok',
      modelTag: 'full100_sft_v4',
      timeoutMs: 10000,
      callUpstream: async () => ({
        model: 'full100_sft_v4',
        reply: 'ኣርሰናል ኣብ ሜዳኣ ንቸልሲ ኣርሰናል ኣብ ሜዳኣ ንቸልሲ ስዒራታ።',
      }),
    }
  );
  assert.equal(loopingNewsRes.retryTriggered, true);
  assert.equal(loopingNewsRes.droppedPriorSentences, 1, 'Persistently looping RSS sentence must be dropped');
  assert.equal(loopingNewsRes.tiBody, '');

  // 11d. RSS live-blog title rejection (- live! / Live:), missed a sitter normalization & ዋንጫ ከፕ cleanup
  assert.equal(
    isEditorialClickbaitOrFluff('Arsenal v Chelsea: Premier League - live!', 'Follow every minute of the action from London as both sides battle for three points in the title race.').reject,
    true
  );
  assert.equal(
    isEditorialClickbaitOrFluff('Live: Champions League draw updates', 'European clubs discover their knockout opponents in Nyon as the draw gets underway on Friday morning.').reject,
    true
  );
  assert.equal(
    scrubRssSnippetBylines('The striker missed a sitter in the second half.'),
    'The striker missed an easy chance in the second half.'
  );
  assert.equal(
    sanitizeTigrignaOutput('ኣርሰናል ኣብ ዋንጫ ከፕ ዓወት ኣመዝጊባ።'),
    'ኣርሰናል ኣብ ዋንጫ ዓወት ኣመዝጊባ።'
  );

  // 12. Track A: Big-5 Expansion, Golden House Style, >= 6.5s Pacing, League-Balanced Round-Robin & Upfront RSS Filters
  // 12a. Golden Tigrigna House Style checks
  assert.equal(trClubTi('Lazio'), 'ላዝዮ');
  assert.equal(trClubTi('Real Betis'), 'ሪያል በቲስ');
  assert.equal(translateClubName('Real Betis', 'ti'), 'ሪያል በቲስ');
  assert.equal(HOUSE_STYLE_TERMS_TI.unbeaten, 'ናይ ዘይተሳዓርነት');
  assert.equal(HOUSE_STYLE_TERMS_TI.penalty, 'ፍጹም ቅላዕ');
  assert.equal(HOUSE_STYLE_TERMS_TI.free_kick, 'ናጻ ቅላዕ');
  assert.equal(HOUSE_STYLE_TERMS_TI.appeal, 'ይግባይ');

  // 12b. Big-5 deterministic NLG formulas (PD/SA/BL1/FL1 box scores, scorers, table races, Top-6 previews)
  const big5Sources = {
    footballData: {
      data: {
        standings: {
          PD: {
            total: [
              { position: 1, team: 'Barcelona', teamKey: 'barcelona', playedGames: 16, won: 13, draw: 2, lost: 1, points: 41, goalDifference: 28 },
              { position: 2, team: 'Real Madrid', teamKey: 'real madrid', playedGames: 16, won: 12, draw: 2, lost: 2, points: 38, goalDifference: 22 },
              { position: 5, team: 'Real Betis', teamKey: 'real betis', playedGames: 16, won: 8, draw: 4, lost: 4, points: 28, goalDifference: 9 },
            ],
            home: [{ position: 1, team: 'Barcelona', teamKey: 'barcelona', playedGames: 8, won: 7, draw: 1, lost: 0, points: 22, goalDifference: 19 }],
            away: [],
          },
          SA: {
            total: [
              { position: 1, team: 'Inter', teamKey: 'inter', playedGames: 15, won: 11, draw: 3, lost: 1, points: 36, goalDifference: 20 },
              { position: 2, team: 'Lazio', teamKey: 'lazio', playedGames: 15, won: 10, draw: 2, lost: 3, points: 32, goalDifference: 14 },
            ],
            home: [],
            away: [],
          },
        },
        scorers: {
          PD: [
            { player: 'Kylian Mbappe', team: 'Real Madrid', teamKey: 'real madrid', goals: 14, assists: 3, playedMatches: 15 },
            { player: 'Robert Lewandowski', team: 'Barcelona', teamKey: 'barcelona', goals: 12, assists: 2, playedMatches: 16 },
          ],
          BL1: [
            { player: 'Harry Kane', team: 'Bayern Munich', teamKey: 'bayern', goals: 16, assists: 5, playedMatches: 14 },
            { player: 'Serhou Guirassy', team: 'Dortmund', teamKey: 'dortmund', goals: 11, assists: 1, playedMatches: 14 },
          ],
        },
        finishedMatches: [],
        upcomingMatches: [
          { comp: 'PD', utcDate: '2026-12-20T20:00:00Z', home: 'Barcelona', away: 'Real Betis', homeKey: 'barcelona', awayKey: 'real betis' },
        ],
      },
    },
    espn: {
      data: {
        matches: [
          {
            id: 'e901',
            comp: 'SA',
            utcDate: '2026-12-13T19:45:00Z',
            home: 'Lazio',
            away: 'Inter',
            homeKey: 'lazio',
            awayKey: 'inter',
            homeScore: 2,
            awayScore: 1,
            stats: {
              home: { possessionPct: 48, totalShots: 14, shotsOnTarget: 6, wonCorners: 5, saves: 4 },
              away: { possessionPct: 52, totalShots: 16, shotsOnTarget: 5, wonCorners: 7, saves: 4 },
            },
            detail: { hp: 48, ap: 52, hs: 14, as: 16, hot: 6, aot: 5, hc: 5, ac: 7, hsv: 4, asv: 4, hForm: '4-2-3-1', aForm: '3-5-2', hXI: ['Provedel'], aXI: ['Sommer'] },
          },
        ],
      },
    },
  };

  const big5Built = buildPlUclFormulaStories({ sources: big5Sources, maxStories: 20, activeLeagues: 'ALL', now: testNow });
  assert.ok(big5Built.some((s) => s.tag === 'MATCH·SERA'), 'Must build Serie A ESPN_BOX_SCORE [MATCH·SERA]');
  assert.ok(big5Built.some((s) => s.tag === 'TABLE·LIGA'), 'Must build La Liga TABLE_RACE [TABLE·LIGA]');
  assert.ok(big5Built.some((s) => s.tag === 'STAT·LIGA'), 'Must build La Liga LEAGUE_SCORERS_RACE [STAT·LIGA]');
  assert.ok(big5Built.some((s) => s.tag === 'STAT·BL1'), 'Must build Bundesliga LEAGUE_SCORERS_RACE [STAT·BL1]');
  assert.ok(big5Built.some((s) => s.tag === 'MATCH·LIGA'), 'Must build La Liga LEAGUE_BIG_PREVIEW [MATCH·LIGA]');
  const ligaTableTi = big5Built.find((s) => s.tag === 'TABLE·LIGA').tiBody;
  assert.ok(ligaTableTi.includes('ቀዲማ') && !ligaTableTi.includes('ቅድሚ '), 'TABLE·LIGA lead must use ቀዲማ');
  assert.ok(ligaTableTi.includes('ባርሴሎና ኣብ ሜዳኣ ናይ ዘይተሳዓርነት'), 'Unbeaten home leader must put club before ኣብ ሜዳኣ ናይ ዘይተሳዓርነት');
  const seraBoxTi = big5Built.find((s) => s.tag === 'MATCH·SERA').tiBody;
  assert.ok(seraBoxTi.includes('ላዝዮ') && !seraBoxTi.includes('ላጽዮ') && seraBoxTi.includes('ፈተነታት') && !seraBoxTi.includes('ፍተነታት'), 'Serie A card must use ላዝዮ and ፈተነታት');
  const ligaPrevTi = big5Built.find((s) => s.tag === 'MATCH·LIGA').tiBody;
  assert.ok(ligaPrevTi.includes('ሪያል በቲስ') && !ligaPrevTi.includes('ሪል በቲስ') && ligaPrevTi.includes('እዚ 20 ታሕሳስ 2026 ዝካየድ ጸወታ'), 'La Liga preview must use ሪያል በቲስ and እዚ <Date> ዝካየድ ጸወታ');
  for (const st of big5Built) {
    assert.equal(st.nlgMode, 'deterministic_template');
    assert.equal(/[A-Za-z]/.test(st.tiBody), false, `Zero Latin leak in ${st.tag}: ${st.tiBody}`);
    assert.equal(checkScoreGuard(st.enBody, st.tiBody).needsRetry, false, `100% digit parity in ${st.tag}`);
  }

  // Scoreboard ESPN detail attachment now covers Big-5 (Serie A, La Liga, Bundesliga, Ligue 1)
  const enrichedSeraSb = attachEspnDetailsToScoreboard(
    [{ id: 9, comp: 'SA', utcDate: '2026-12-13T19:45:00Z', home: 'Lazio', away: 'Inter', homeScore: 2, awayScore: 1 }],
    big5Sources.espn.data.matches
  );
  assert.equal(enrichedSeraSb[0].detail.hForm, '4-2-3-1');

  // 12c. Strict >= 6.5s football-data.org request pacer
  const fdSleeps = [];
  await fetchFootballDataPlUcl({
    apiKey: 'fd-pace-test',
    competitions: ['PL', 'PD'],
    prefetchedMatches: { finished: [], upcoming: [] },
    minGapMs: MIN_FD_REQUEST_GAP_MS,
    sleepImpl: async (ms) => {
      fdSleeps.push(ms);
    },
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      headers: new Map([['x-requests-available-minute', '9']]),
      json: async () => ({ standings: [], scorers: [] }),
    }),
    logger: silentLog,
  });
  assert.ok(fdSleeps.length >= 3, `Expected >= 3 paced gaps across 4 FD calls, got ${fdSleeps.length}`);
  assert.ok(fdSleeps.every((ms) => ms >= 6000 && ms <= MIN_FD_REQUEST_GAP_MS), `Paced gaps must enforce >=6.5s rule: ${fdSleeps}`);

  // 12d. League-balanced round-robin in selectWireCandidates
  assert.equal(getRssLeagueBucket('ASEN'), 'LIGA');
  assert.equal(getRssLeagueBucket('BULI'), 'BL1');
  assert.equal(getRssLeagueBucket('GFFN'), 'L1');
  assert.equal(getRssLeagueBucket('ITA'), 'SERA');
  assert.equal(getRssLeagueBucket('BBC'), 'PL');
  const balancedPool = [
    { articleId: 'p1', type: 'NEWS', tag: 'BBC', enTitle: 'Arsenal beat Everton 2-0', publishedAt: new Date('2026-12-14T12:00:00Z') },
    { articleId: 'p2', type: 'NEWS', tag: 'GDN', enTitle: 'Chelsea sign young midfielder', publishedAt: new Date('2026-12-14T11:55:00Z') },
    { articleId: 'p3', type: 'NEWS', tag: 'SKY', enTitle: 'Liverpool extend captain deal', publishedAt: new Date('2026-12-14T11:50:00Z') },
    { articleId: 'l1', type: 'NEWS', tag: 'ASEN', enTitle: 'Real Madrid prepare for Seville trip', publishedAt: new Date('2026-12-14T11:00:00Z') },
    { articleId: 'b1', type: 'NEWS', tag: 'BULI', enTitle: 'Bayern Munich confirm new keeper', publishedAt: new Date('2026-12-14T10:30:00Z') },
    { articleId: 'f1', type: 'NEWS', tag: 'GFFN', enTitle: 'Marseille defeat Monaco in derby', publishedAt: new Date('2026-12-14T10:00:00Z') },
    { articleId: 's1', type: 'NEWS', tag: 'ITA', enTitle: 'Inter Milan top Serie A table', publishedAt: new Date('2026-12-14T09:30:00Z') },
  ];
  const balancedTop5 = selectWireCandidates(balancedPool).slice(0, 5).map((x) => getRssLeagueBucket(x.tag));
  assert.equal(new Set(balancedTop5).size, 5, `Top 5 must rotate across all 5 league buckets, got ${JSON.stringify(balancedTop5)}`);

  // 12e. Track A3 upfront RSS filters & HTML entity decoding
  assert.equal(decodeXmlEntities('Fee of &euro;45m (&pound;38m)&nbsp;agreed'), 'Fee of €45m (£38m) agreed');
  assert.equal(
    isEditorialClickbaitOrFluff(
      'Barcelona monitor young midfielder',
      'Barcelona scouts have watched the talented academy graduate closely over the last three months ahead of summer talks. The 21-year-old.'
    ).reason,
    'truncated_excerpt'
  );
  assert.equal(
    isEditorialClickbaitOrFluff(
      'Real Madrid vs Sevilla: where to watch',
      'Real Madrid face Sevilla in La Liga on Sunday evening at the Bernabeu. Get all the details here for kickoff times and coverage.'
    ).reason,
    'promo_or_magazine'
  );
  assert.equal(
    isEditorialClickbaitOrFluff(
      'Saturday football Tip of the Day',
      'Our experts break down the top European fixtures this weekend with value selections and stats for every major match.'
    ).reason,
    'betting_spam'
  );
  assert.equal(
    isEditorialClickbaitOrFluff(
      'Premier League Saturday clockwatch',
      'Welcome to our live coverage of Saturday afternoon action across the Premier League as Arsenal and Liverpool both kick off.'
    ).reason,
    'live_blog'
  );
  assert.equal(
    isEditorialClickbaitOrFluff(
      'Title race reaction | Football Weekly – video',
      'Our panel discusses the decisive goals from the weekend Premier League matches and what they mean for the title race.'
    ).reason,
    'non_news_format'
  );

  // 12f. Fast-only (`skipRss: true`) mode makes 0 RSS fetches and 0 GPU calls
  const fastDb = createMockDb();
  let rssHitInFast = false;
  let gpuHitInFast = false;
  const fastRes = await runSportsFeedSync({
    db: fastDb,
    env: {},
    feeds: [{ id: 'bbc', tag: 'BBC', sourceName: 'BBC', url: 'https://feeds.bbci.co.uk/sport/football/rss.xml' }],
    skipRss: true,
    now: testNow,
    sleepImpl: async () => {},
    fetchImpl: async (url) => {
      if (String(url).includes('bbci.co.uk')) rssHitInFast = true;
      return { ok: false, status: 404, headers: new Map(), json: async () => ({}), text: async () => '' };
    },
    callUpstream: async () => {
      gpuHitInFast = true;
      return { reply: '' };
    },
    logger: silentLog,
  });
  assert.equal(fastRes.ok, true);
  assert.equal(rssHitInFast, false, 'skipRss: true must NOT fetch RSS feeds');
  assert.equal(gpuHitInFast, false, 'skipRss: true with empty LLM env must NEVER wake Modal GPU');

  // 13. v5 Upgrade: Single-Source entities_ti.json, Two-Stage Critic, 6-Hour Entity Dedup, Upfront Bylines & Inverted Pyramid
  // 13a. Single-source entities_ti.json & Post-Generation Canonical Normalizer ($0 GPU)
  assert.equal(ENTITIES_TI.clubs['real betis'], 'ሪያል በቲስ');
  assert.equal(ENTITIES_TI.clubs['borussia dortmund'], 'ቦሩሽያ ዶርትሙንድ');
  assert.equal(ENTITIES_TI.clubs['rb leipzig'], 'ኣርቢ ሊፕዚግ');
  assert.equal(ENTITIES_TI.clubs['bayer leverkusen'], 'ባየር ለቨርኩሰን');
  assert.equal(ENTITIES_TI.clubs['psg'], 'ፓሪስ ሳን-ዠርመን');
  assert.equal(ENTITIES_TI.competitions['Serie A'], 'ሰሪ ኣ');
  const normSample = normalizeTigrignaCanonical(
    'ኤፍሲ ባርሳ ኣብ ዋንጫ ኤፍኤ ከፕ ምስ ላዚዮን ሪል በቲስን ኣብ መወሰም 12 ፍተነታት ገይራ ብ2-1 ተዓዊታ፣ ሮቤርቶ ዲ ዘርቢ ድማ ሓቢሩ። ቀጺሉ ይቕረብ'
  );
  assert.ok(normSample.text.includes('ባርሴሎና') && !normSample.text.includes('ኤፍሲ ባር'));
  assert.ok(normSample.text.includes('ዋንጫ ኤፍኤ ካፕ') && !normSample.text.includes('ከፕ'));
  assert.ok(normSample.text.includes('2ብ1') && !normSample.text.includes('2-1') && !normSample.text.includes('ብ2ብ1'));
  assert.ok(normSample.text.includes('ፈተነታት') && !normSample.text.includes('ፍተነታት'));
  assert.ok(normSample.text.includes('ላዝዮ') && !normSample.text.includes('ላዚዮ'));
  assert.ok(normSample.text.includes('ሪያል በቲስ') && !normSample.text.includes('ሪል በቲስ'));
  assert.ok(normSample.text.includes('መወዳእታ') && !normSample.text.includes('መወሰም'));
  assert.ok(normSample.text.includes('ሮቤርቶ ደ ዘርቢ') && !normSample.text.includes('ዲ ዘርቢ'));
  assert.equal(normSample.text.includes('ቀጺሉ ይቕረብ'), false);
  // Rule 3: Haddas Ertra score normalizer preserves seasons (2025-26), dates (2026-12-15), formations (4-3-3), minute ranges (0-15 / 46-60), durations, and bidirectional digit parity
  assert.equal(
    normalizeTigrignaMatchScores('ኣብ ዓመተ-ስፖርት 2025-26 ብ2026-12-15 ብ4-3-3 ኣሰላልፋ ኣብ ደቓይቕ 0-15 ን3-4 ሰሙን ዝተጐድአ ተጻዋታይ 2-1 ተዓዊቱ።').text,
    'ኣብ ዓመተ-ስፖርት 2025-26 ብ2026-12-15 ብ4-3-3 ኣሰላልፋ ኣብ ደቓይቕ 0-15 ን3-4 ሰሙን ዝተጐድአ ተጻዋታይ 2ብ1 ተዓዊቱ።'
  );
  assert.equal(checkScoreGuard('Arsenal beat Chelsea 2-1 in London.', 'ኣርሰናል ንቸልሲ 2ብ1 ስዒራታ።').needsRetry, false);
  // Rule 10: Preserve `ካፕ` after `ዋንጫ ኤፍኤ` while still cleaning `ከፕ`
  assert.equal(
    normalizeTigrignaCanonical('ኣርሰናል ኣብ ዋንጫ ኤፍኤ ካፕ 2-1 ተዓዊታ።').text,
    'ኣርሰናል ኣብ ዋንጫ ኤፍኤ ካፕ 2ብ1 ተዓዊታ።',
    'Must preserve ዋንጫ ኤፍኤ ካፕ intact and normalize 2-1 -> 2ብ1'
  );
  assert.equal(
    sanitizeTigrignaOutput('ኣርሰናል ኣብ ዋንጫ ኤፍኤ ካፕ 2-1 ተዓዊታ።'),
    'ኣርሰናል ኣብ ዋንጫ ኤፍኤ ካፕ 2ብ1 ተዓዊታ።',
    'sanitizeTigrignaOutput must preserve ዋንጫ ኤፍኤ ካፕ intact'
  );
  assert.equal(ENTITIES_TI.competitions['FA Cup'], 'ዋንጫ ኤፍኤ ካፕ');
  assert.ok(normSample.repairs.includes('entity_variant_normalized'));
  assert.ok(normSample.repairs.includes('fc_prefix_stripped'));
  assert.ok(normSample.repairs.includes('cup_suffix_cleaned'));
  assert.ok(normSample.repairs.includes('teaser_tail_stripped'));

  // 13b. Stage-1 Auto-Repair: foreign-script garble stripping, finite-verb lead `።`, >60% headline-vs-body overlap trim
  const garbleCleaned = stripForeignScriptGarble('ዊሊ 존ስተን ኣብ ጸወታ بفاتحق 2-2 ማዕripa።');
  assert.equal(/[\uAC00-\uD7AF\u0600-\u06FF]/.test(garbleCleaned.text), false);
  assert.equal(garbleCleaned.text.includes('ripa'), false);
  assert.ok(garbleCleaned.repairs.includes('foreign_script_stripped'));
  assert.equal(isFiniteVerbLeadTi('ኣርሰናል ንቸልሲ 2-1 ስዒራ'), true);
  assert.equal(isFiniteVerbLeadTi('ሓበሬታ ድሉውነት ኣርሰናል'), false);

  const overlapRepaired = autoRepairTigrignaOutput({
    lead: 'ኣርሰናል ኣብ ፕሪምየር ሊግ ንቸልሲ 2-1 ስዒራ',
    body: 'ኣርሰናል ኣብ ፕሪምየር ሊግ ንቸልሲ 2-1 ስዒራ። ቡካዮ ሳካ ኣብ 34 ደቒቕ ቀዳመይቲ ሸቶ ኣመዝጊቡ።',
  });
  assert.ok(overlapRepaired.repairs.includes('headline_overlap_trimmed'));
  assert.ok(overlapRepaired.repairs.includes('finite_verb_lead_period'));
  assert.equal(
    overlapRepaired.text,
    'ኣርሰናል ኣብ ፕሪምየር ሊግ ንቸልሲ 2ብ1 ስዒራ። ቡካዮ ሳካ ኣብ 34 ደቒቕ ቀዳመይቲ ሸቶ ኣመዝጊቡ።'
  );

  // 13c. Stage-2 Hard Verify: Amharic markers, Tigrayan `እንት-` prefix, `MTN` CPT prior, max 1 retry, no Glossary prompt, telemetry
  assert.equal(checkDialectPurity('ኣርሰናል ንቸልሲ ስዒራ።').clean, true);
  assert.ok(checkDialectPurity('ኣርሰናል ንቸልሲ አሸንፏል ነው።').amharicHits.length >= 1);
  assert.ok(checkDialectPurity('ሳካ ኣብ ሜዳ እንትጻወት ሸቶ ኣመዝጊቡ።').tigrayanHits.length === 1);
  assert.equal(checkCptPriorLeak('Arsenal beat Chelsea 2-1.', 'ጋንታ MTN ኣብ ፕሪምየር ሊግ ተዓዊታ።').leaked, true);
  assert.equal(verifyTigrignaHardRules('Arsenal beat Chelsea 2-1.', 'ኣርሰናል ንቸልሲ 2-1 አሸንፏል።').passed, false);

  let v5Calls = 0;
  let sawGlossaryHeader = false;
  const criticRes = await translateWireItem(
    {
      type: 'NEWS',
      enTitle: 'Barcelona boss praises Lazio',
      inlineLead: 'Barcelona boss praises Lazio',
      summaryLines: ['Barcelona beat Lazio 2-0 in a friendly match.'],
    },
    {
      completionsUrl: 'https://demo.modal.run/v1/chat/completions',
      apiKey: 'tok',
      modelTag: 'full100_sft_v5',
      timeoutMs: 10000,
      callUpstream: async ({ payload }) => {
        const allText = payload.messages.map((m) => m.content).join('\n');
        if (/\bGlossary\s*:/i.test(allText)) sawGlossaryHeader = true;
        v5Calls++;
        if (v5Calls === 1) {
          // Triggers Stage-2 verify due to Amharic `ነው` + Stage-1 variant `ባርሳ`/`ላዚዮ`
          return { model: 'full100_sft_v5', reply: 'ባርሳ ንላዚዮ 2-0 ስዒራ ነው።' };
        }
        if (v5Calls === 2) {
          // Clean retry (still needs Stage-1 canonical normalization for ባርሳ -> ባርሴሎና, ላዚዮ -> ላዝዮ)
          return { model: 'full100_sft_v5', reply: 'ኤፍሲ ባርሳ ኣብ ጸወታ ምሕዝነት ንላዚዮ 2-0 ስዒራታ።' };
        }
        return { model: 'full100_sft_v5', reply: 'ኣሰልጣኒ ባርሳ ንላዚዮ ነኢዱ' };
      },
    }
  );
  assert.equal(sawGlossaryHeader, false, 'Must NEVER inject un-trained Glossary: header into v5-SFT prompts');
  assert.equal(criticRes.modelTag, 'full100_sft_v5');
  assert.equal(criticRes.retryCount, 1, 'Stage-2 must trigger at most 1 retry for the Amharic violation');
  assert.ok(criticRes.criticRepairs.includes('entity_variant_normalized'));
  assert.ok(criticRes.criticRepairs.includes('fc_prefix_stripped'));
  assert.ok(criticRes.tiBody.includes('ባርሴሎና') && criticRes.tiBody.includes('ላዝዮ') && !criticRes.tiBody.includes('ነው'));

  // 13d. 6-Hour Entity-Signature & Headline Dedup preferring major outlets (BBC, ESPN, ITA, BULI, GFFN)
  const sig1 = extractEntitySignature('Victor Osimhen wants summer move to Manchester United');
  const sig2 = extractEntitySignature('Man Utd step up pursuit of striker Victor Osimhen');
  assert.equal(hasMatchingEntityPair(sig1, sig2), true, 'Man Utd + Osimhen and Manchester United + Osimhen must share entity pair');
  assert.equal(getOutletPriority('BBC'), 100);
  assert.equal(getOutletPriority('ATH'), 96);
  assert.equal(getOutletPriority('GDN'), 92);
  assert.equal(getOutletPriority('SKY'), 88);
  assert.equal(getOutletPriority('ESPN'), 84);
  assert.equal(getOutletPriority('MARCA'), 80);
  assert.equal(getOutletPriority('FITA'), 76);
  assert.equal(getOutletPriority('STD'), 50);

  const dedupBatch = dedupeNewsItemsWithinWindow(
    [
      {
        articleId: 'tabloid1',
        type: 'NEWS',
        tag: 'STD',
        src: 'Standard',
        enTitle: 'Man Utd target Victor Osimhen for January switch',
        enBody: 'Man Utd want Victor Osimhen.',
        publishedAt: new Date('2026-12-14T11:50:00Z'),
      },
      {
        articleId: 'bbc1',
        type: 'NEWS',
        tag: 'BBC',
        src: 'BBC Sport',
        enTitle: 'Manchester United weigh summer bid for Victor Osimhen',
        enBody: 'Manchester United are tracking Victor Osimhen.',
        publishedAt: new Date('2026-12-14T10:30:00Z'),
      },
      {
        articleId: 'later1',
        type: 'NEWS',
        tag: 'ESPN',
        src: 'ESPN Soccer',
        enTitle: 'Manchester United open fresh Victor Osimhen talks',
        enBody: 'Manchester United held talks for Victor Osimhen.',
        publishedAt: new Date('2026-12-15T01:00:00Z'), // > 12h after bbc1 -> allowed!
      },
    ],
    []
  );
  assert.equal(dedupBatch.kept.some((x) => x.articleId === 'bbc1'), true, 'Major outlet BBC must win 6h entity collision over STD');
  assert.equal(dedupBatch.kept.some((x) => x.articleId === 'tabloid1'), false, 'Lower-priority 6h entity duplicate must be dropped');
  assert.equal(dedupBatch.kept.some((x) => x.articleId === 'later1'), true, 'Story > 6 hours later must be kept');

  // 13e. Upfront RSS byline & teaser stripper
  assert.equal(
    scrubRssSnippetBylines('Matt Barlow at the MKM Stadium: Roberto De Zerbi praised Hull City after the win. Full report follows below.'),
    'Roberto De Zerbi praised Hull City after the win.'
  );
  assert.equal(
    scrubRssSnippetBylines('Arsenal beat Chelsea 2-1 at home. Read more here for full stats.'),
    'Arsenal beat Chelsea 2-1 at home.'
  );

  // 13f. Inverted Pyramid & strict [STAT·SERA] player+club binding + zero `መወሰም`
  const seraScorersSources = {
    footballData: {
      data: {
        scorers: {
          SA: [
            { player: 'Lautaro Martinez', team: 'Inter', teamKey: 'inter', goals: 14, assists: 4, playedMatches: 15 },
            { player: 'Missing Club Ghost', team: '', teamKey: '', goals: 13, assists: 1, playedMatches: 15 },
            { player: 'Marcus Thuram', team: 'Inter', teamKey: 'inter', goals: 11, assists: 3, playedMatches: 15 },
          ],
        },
        standings: {},
        finishedMatches: [],
        upcomingMatches: [],
      },
    },
  };
  const seraStatStories = buildPlUclFormulaStories({ sources: seraScorersSources, maxStories: 10, activeLeagues: 'ALL', now: testNow });
  const statSera = seraStatStories.find((s) => s.tag === 'STAT·SERA');
  assert.ok(statSera, 'Must build [STAT·SERA] skipping malformed missing-club row');
  assert.ok(statSera.tiBody.includes('ላውታሮ ማርቲነዝ') && statSera.tiBody.includes('ማርኩስ ቱራም') && statSera.tiBody.includes('ኣመዝጊቡ ኣሎ።') && !statSera.tiBody.includes('Ghost'));
  assert.equal(statSera.tiBody.includes('መወሰም'), false);
  for (const st of [...allDeterministic, ...big5Built, statSera]) {
    assert.equal(st.tiBody.includes('መወሰም'), false, `${st.tag} must never contain መወሰም`);
    const parts = st.tiBody.split('። ');
    assert.ok(parts.length >= 2, `${st.tag} must have distinct lead and body sentences`);
    const ovCheck = repairHeadlineBodyOverlap(parts[0], parts.slice(1).join('። '));
    assert.equal(ovCheck.trimmed, false, `${st.tag} Inverted Pyramid violated (>60% lead-vs-S1 overlap=${ovCheck.overlap}): ${st.tiBody}`);
  }

  console.log('ALL LEON FOOTBALL v5, Entities, Two-Stage Critic, 6h Dedup & Inverted Pyramid unit checks PASSED (13/13).');

  // 14. Live Audit Cleanup, Normalizer & Critic Rules (Rules 1-7)
  // 14.1 Age-before-name parenthetical & post-name normalization
  assert.equal(
    normalizeTigrignaCanonical('ኤርሊንግ ሃላንድ (26) ኣብ ፕሪምየር ሊግ ሸቶ ኣመዝጊቡ።').text,
    'ወዲ 26 ዓመት ኤርሊንግ ሃላንድ ኣብ ፕሪምየር ሊግ ሸቶ ኣመዝጊቡ።'
  );
  assert.equal(
    normalizeTigrignaCanonical('ኣርሰናል ንኤርሊንግ ሃላንድ (26) ትከታተሎ ኣላ።').text,
    'ኣርሰናል ንወዲ 26 ዓመት ኤርሊንግ ሃላንድ ትከታተሎ ኣላ።'
  );
  assert.equal(expandPlayerAgeParentheticals('ተጻዋታይ ኣርሰናል ቡካዮ ሳካ (24) ተዓዊቱ።').text, 'ተጻዋታይ ኣርሰናል ወዲ 24 ዓመት ቡካዮ ሳካ ተዓዊቱ።');

  // 14.2 Past-tense `ኔራ` support preserved cleanly with zero dialect/critic false positives
  const neraLoanSent = 'ኣብዚ ወርሒ ብልቓሕ ከተጻውቶ መዲባ ኔራ።';
  assert.equal(checkDialectPurity(neraLoanSent).clean, true);
  assert.equal(isFiniteVerbLeadTi('ኣብዚ ወርሒ ብልቓሕ ከተጻውቶ መዲባ ኔራ'), true);
  assert.equal(normalizeTigrignaCanonical(neraLoanSent).text, neraLoanSent);
  assert.equal(verifyTigrignaHardRules('The club planned to loan him out this month.', neraLoanSent).passed, true);

  // 14.3 Conflicting-ages guard in short briefs (flags mashups like `ወዲ 21` + `ወዲ 23`, passes single-age briefs)
  const conflictCheck = checkConflictingAgesInBrief('እቲ ወዲ 21 ዓመት ኣጥቃዓይ ናብ ኣርሰናል ክሰጋገር ይደሊ ኣሎ። እቲ ወዲ 23 ዓመት ተጻዋታይ ድማ ውዕል ፈሪሙ።');
  assert.equal(conflictCheck.conflicting, true);
  assert.deepEqual(conflictCheck.ages, [21, 23]);
  assert.equal(checkConflictingAgesInBrief('እቲ ወዲ 21 ዓመት ኣጥቃዓይ ናብ ኣርሰናል ፈሪሙ። ወዲ 21 ዓመት ምዃኑ ተገሊጹ።').conflicting, false);
  assert.equal(
    verifyTigrignaHardRules(
      'The 21-year-old striker signed a deal.',
      'እቲ ወዲ 21 ዓመት ኣጥቃዓይ ውዕል ፈሪሙ፣ ወዲ 23 ዓመት ምዃኑ ተሓቢሩ።'
    ).conflictingAges.length,
    2
  );

  // 14.4 Trim extra trailing word after `ዜና ምስግጋር ተጻወትቲ ፕሪምየር ሊግ ዝመጽእ`
  assert.equal(
    normalizeTigrignaCanonical('ዜና ምስግጋር ተጻወትቲ ፕሪምየር ሊግ ዝመጽእ ሰሙን።').text,
    'ዜና ምስግጋር ተጻወትቲ ፕሪምየር ሊግ ዝመጽእ።'
  );
  assert.equal(
    normalizeTigrignaCanonical('ዜና ምስግጋር ተጻወትቲ ፕሪምየር ሊግ ዝመጽእ ቀጺሉ').text,
    'ዜና ምስግጋር ተጻወትቲ ፕሪምየር ሊግ ዝመጽእ'
  );

  // 14.5 Block/clean `ንወንደራዊ` and `መወዓዒ` (triggers Stage-2 Critic retry AND stripped by Stage-1 normalizer)
  assert.deepEqual(checkHallucinatedGarbleTokens('እቲ ንወንደራዊ መወዓዒ ጸወታ').matchedTokens, ['ንወንደራዊ', 'መወዓዒ']);
  const garbleNorm = normalizeTigrignaCanonical('ኣርሰናል ንወንደራዊ መወዓዒ ዓወት ኣመዝጊባ።');
  assert.equal(garbleNorm.text.includes('ንወንደራዊ'), false);
  assert.equal(garbleNorm.text.includes('መወዓዒ'), false);
  assert.ok(garbleNorm.repairs.includes('garble_token_stripped'));

  let garbleRetryCalls = 0;
  const garbleCriticRes = await translateWireItem(
    {
      type: 'NEWS',
      enTitle: 'Arsenal beat Chelsea 2-1',
      summaryLines: ['Arsenal beat Chelsea 2-1 in London.'],
    },
    {
      completionsUrl: 'https://demo.modal.run/v1/chat/completions',
      apiKey: 'tok',
      modelTag: 'full100_sft_v5',
      timeoutMs: 10000,
      callUpstream: async () => {
        garbleRetryCalls++;
        if (garbleRetryCalls === 1) {
          return { model: 'full100_sft_v5', reply: 'ኣርሰናል ንወንደራዊ መወዓዒ ንቸልሲ 2-1 ስዒራታ።' };
        }
        return { model: 'full100_sft_v5', reply: 'ኣርሰናል ኣብ ለንደን ንቸልሲ 2-1 ስዒራታ።' };
      },
    }
  );
  assert.equal(garbleRetryCalls, 2, 'Hallucinated garble tokens must trigger Stage-2 retry');
  assert.equal(garbleCriticRes.retryCount, 1);
  assert.equal(garbleCriticRes.tiBody, 'ኣርሰናል ኣብ ለንደን ንቸልሲ 2ብ1 ስዒራታ።');

  // 14.6 Gouiri / Lyon / Marseille phrasing & spelling (`ዘመገበን` -> `ዘመዝገበን`, `ኦኤም` -> `ኦሎምፒክ ማርሰይ`, natural brace phrasing)
  assert.equal(
    normalizeTigrignaCanonical('ኣሚን ጉዊሪ ብዘመገበን ክልተ ሽቶታት ተሓጊዛ ኦኤም ኣብ ሜዳኣ ንሊዮን 2-1 ስዒራታ።').text,
    'ኣሚን ጉዊሪ ብዘመዝገበን ክልተ ሽቶታት ተሓጊዛ ኦሎምፒክ ማርሰይ ኣብ ሜዳኣ ንሊዮን 2ብ1 ስዒራታ።'
  );
  assert.equal(
    formatBraceWinPhraseTi({ player: 'Amine Gouiri', club: 'Olympique de Marseille', opponent: 'Lyon', isHome: true }),
    'ኣሚን ጉዊሪ ብዘመዝገበን ክልተ ሽቶታት ተሓጊዛ ኦሎምፒክ ማርሰይ ኣብ ሜዳኣ ንሊዮን'
  );
  const braceFplTi = renderDeterministicTigrigna({
    template: 'FPL_MATCH_SCORERS',
    vars: {
      home: 'Arsenal',
      away: 'Chelsea',
      homeScore: 2,
      awayScore: 1,
      dateStr: '15 December 2026',
      primaryScorers: [{ name: 'Bukayo Saka', count: 2 }],
      primaryScorerTeam: 'Arsenal',
      extraKind: '',
    },
  }, 'brace_demo');
  assert.ok(braceFplTi.includes('ቡካዮ ሳካ ብዘመዝገበን ክልተ ሽቶታት ተሓጊዛ ኣርሰናል ኣብ ሜዳኣ ንቸልሲ'));

  // 14.7 Royal/PSR cross-wire guard (`ፕሪንሰስ ዋልያስ`, `ወራስ ዓራት` flagged & dropped if persistent)
  assert.equal(
    checkRoyalCrosswireLeak(
      'Premier League clubs face tighter PSR spending rules next season.',
      'ፕሪንሰስ ዋልያስን ወራስ ዓራትን ብዛዕባ ሕጊ PSR ገሊጾም።'
    ).leaked,
    true
  );
  let royalCalls = 0;
  const royalRejected = await translateWireItem(
    {
      type: 'NEWS',
      enTitle: 'Clubs review Premier League PSR rules',
      summaryLines: ['Premier League clubs met to discuss PSR financial rules on Tuesday.'],
    },
    {
      completionsUrl: 'https://demo.modal.run/v1/chat/completions',
      apiKey: 'tok',
      modelTag: 'full100_sft_v5',
      timeoutMs: 10000,
      callUpstream: async () => {
        royalCalls++;
        return { model: 'full100_sft_v5', reply: 'ፕሪንሰስ ዋልያስን ወራስ ዓራትን ብዛዕባ ሕጊ PSR ተዛትዮም።' };
      },
    }
  );
  assert.equal(royalCalls, 2, 'Royal/PSR cross-wire bleed must trigger 1 retry');
  assert.equal(royalRejected.tiBody, '', 'Persistent royal/PSR cross-wire bleed must be dropped rather than published');
  assert.equal(royalRejected.droppedPriorSentences, 1);

  console.log('ALL Live Audit Cleanup, Normalizer & Critic Rules unit checks PASSED (14/14).');

  // 15. Broadcast NLG, Canonical Normalizer & Quality-Gate Refinements (Rules 1-16)
  // Rule 1: Points accumulation (`ኣኪባ ክትርከብ ከላ` -> `ክትእክብ ከላ`) & Rule 3: Second-place `ትስዕባ` / `ይስዕቦ`
  assert.ok(tableRaceTi.includes('ክትእክብ ከላ') && !tableRaceTi.includes('ኣኪባ ክትርከብ ከላ'), `TABLE_RACE must use ክትእክብ ከላ: ${tableRaceTi}`);
  assert.ok(tableRaceTi.includes('ካልኣይቲ ኮይና ትስዕባ ኣላ።'), `TABLE_RACE must append ትስዕባ for 2nd place: ${tableRaceTi}`);
  assert.ok(projTitleTi.includes('ካልኣይቲ ኮይና ትስዕባ ኣላ።'), `TITLE_PROJECTION must append ትስዕባ for 2nd place: ${projTitleTi}`);
  assert.ok(fplScorersTi.includes('ካልኣይ ኮይኑ ይስዕቦ ኣሎ።'), `SCORERS_RACE must append ይስዕቦ for 2nd place: ${fplScorersTi}`);
  assert.equal(
    normalizeTigrignaCanonical('ኣርሰናል 40 ነጥቢ ኣኪባ ክትርከብ ከላ፡ ቸልሲ ካልኣይቲ ኮይና ኣላ።').text,
    'ኣርሰናል 40 ነጥቢ ክትእክብ ከላ፡ ቸልሲ ካልኣይቲ ኮይና ትስዕባ ኣላ።'
  );

  // Rule 2: Fixture date phrasing (`ብ<Date> ኣብ ዝካየድ እዚ ጸወታ` -> `እዚ <Date> ዝካየድ ጸወታ`)
  assert.equal(
    normalizeTigrignaCanonical('ብ19 ታሕሳስ 2026 ኣብ ዝካየድ እዚ ጸወታ፡ ኣርሰናል ምስ ቸልሲ ክትጋጠም እያ።').text,
    'እዚ 19 ታሕሳስ 2026 ዝካየድ ጸወታ፡ ኣርሰናል ምስ ቸልሲ ክትጋጠም እያ።'
  );

  // Rule 4: Ordinal ranks above 10 (`> 10`) -> `ኣብ መበል <N> ደረጃ` (never `19ይ ደረጃ`)
  assert.equal(trOrdinalTi(19), 'መበል 19 ደረጃ');
  assert.equal(trRankPhraseTi(19, { withAb: true }), 'ኣብ መበል 19 ደረጃ');
  assert.equal(trRankPhraseTi(4, { withAb: true }), 'ኣብ 4ይ ደረጃ');
  assert.equal(
    normalizeTigrignaCanonical('ዌስት ሃም ኣብ 19ይ ደረጃ ክትርከብ ከላ፡ ዎልቭስ 18ይቲ ደረጃ ኣላ።').text,
    'ዌስት ሃም ኣብ መበል 19 ደረጃ ክትርከብ ከላ፡ ዎልቭስ ኣብ መበል 18 ደረጃ ኣላ።'
  );
  const xgRank19Ti = renderDeterministicTigrigna({
    template: 'UNDERSTAT_XG_GAP',
    vars: { team: 'West Ham', isOver: false, absGap: '5.4', points: 11, rank: 19, xPTS: '16.4', xRank: 14, goals: 12, xG: '17.2' },
  }, 'xg_rank19');
  assert.ok(xgRank19Ti.includes('ኣብ መበል 19 ደረጃ') && xgRank19Ti.includes('መበል 14 ደረጃ') && !xgRank19Ti.includes('19ይ') && !xgRank19Ti.includes('14ይ'));

  // Rule 5: Feminine club verbs (`ሰምያ`), Rule 6: No country + league together
  assert.equal(
    normalizeTigrignaCanonical('ወግዓዊ፡ ማላጋ ሓድሽ ኣሰልጣኒ ስምዩ፡ ላ ሊጋ እስጳኛዊት ክለብ ማላጋ ሓድሽ ውዕል ፈሪማ።').text,
    'ወግዓዊ፡ ማላጋ ሓድሽ ኣሰልጣኒ ሰምያ፡ እስጳኛዊት ክለብ ማላጋ ሓድሽ ውዕል ፈሪማ።'
  );

  // Rule 7: Media interview phrasing (`ምስ <media> ኣብ ዝገበሮ ቃለመሕትት`)
  assert.equal(
    normalizeMediaInterviewPhrasing('ሮበርቶ ማንቺኒ ንቴለቪዥን ራይ ስፖርት ተዛሪቡ።').text,
    'ሮበርቶ ማንቺኒ ምስ ቴለቪዥን ራይ ስፖርት ኣብ ዝገበሮ ቃለመሕትት።'
  );
  assert.equal(
    normalizeTigrignaCanonical('ሳካ ንስካይ ስፖርትስ ኣብ ዝሃቦ ቃል ዓወት ከም ዝደሊ ገሊጹ።').text,
    'ሳካ ምስ ስካይ ስፖርትስ ኣብ ዝገበሮ ቃለመሕትት ዓወት ከም ዝደሊ ገሊጹ።'
  );

  // Rule 8: Object `ን-` direction check & duplicated-club repair
  assert.equal(
    repairInvertedObjectMatchup('ንሲቲ ዝደሃኸታ ብሬንትፎርድ ሲቲ').text,
    'ንብሬንትፎርድ ዝደሃኸታ ሲቲ'
  );
  assert.equal(
    checkObjectDirectionInversion('City crushed Brentford 4-0 in London.', 'ብሬንትፎርድ ንሲቲ ስዒራ 4ብ0።').inverted,
    true
  );
  assert.equal(
    checkObjectDirectionInversion('City crushed Brentford 4-0 in London.', 'ሲቲ ንብሬንትፎርድ 4ብ0 ስዒራ።').inverted,
    false
  );

  // Rule 9: Summer phrasing (`ናይ ሓጋይ` -> `ኣብ ሓጋይ`)
  assert.equal(
    normalizeTigrignaCanonical('ባርሴሎና ኣብ ናይ ሓጋይ ዕዳጋ ምስግጋር ተጻዋታይ ክትዕድግ እያ፣ ናይ ሓጋይ መደብ ኣውጺኣ።').text,
    'ባርሴሎና ኣብ ሓጋይ ዕዳጋ ምስግጋር ተጻዋታይ ክትዕድግ እያ፣ ኣብ ሓጋይ መደብ ኣውጺኣ።'
  );

  // Rule 10: Strict `መሳጢ` gate (allowed ONLY for rivalries, derbies, or Top-4 clashes)
  assert.equal(isMesatiEligibleMatch({ home: 'Arsenal', away: 'Tottenham', homePos: 1, awayPos: 9 }), true, 'North London derby is eligible for መሳጢ');
  assert.equal(isMesatiEligibleMatch({ home: 'Arsenal', away: 'Aston Villa', homePos: 1, awayPos: 4 }), true, 'Top-4 clash is eligible for መሳጢ');
  assert.equal(isMesatiEligibleMatch({ home: 'Manchester City', away: 'Hull City', homePos: 2, awayPos: 17 }), false, 'Non-rival non-Top-4 match must NOT use መሳጢ');
  assert.equal(
    enforceMesatiGate('ማንቸስተር ሲቲን ሃል ሲቲን ኣብ መሳጢ ጸወታ ፕሪምየር ሊግ ክራኸባ እየን።', { sourceEn: 'Manchester City face Hull City.' }).text,
    'ማንቸስተር ሲቲን ሃል ሲቲን ኣብ ጸወታ ፕሪምየር ሊግ ክራኸባ እየን።'
  );
  assert.equal(
    enforceMesatiGate('ኣርሰናልን ቶተንሃምን ኣብ መሳጢ ጸወታ ፕሪምየር ሊግ ክራኸባ እየን።', { sourceEn: 'Arsenal face Tottenham in the derby.' }).text,
    'ኣርሰናልን ቶተንሃምን ኣብ መሳጢ ጸወታ ፕሪምየር ሊግ ክራኸባ እየን።'
  );
  for (let i = 0; i < 12; i++) {
    const nonRivalPrev = renderDeterministicTigrigna({
      template: 'PL_BIG_PREVIEW',
      vars: { comp: 'PL', home: 'Manchester City', away: 'Hull City', dateStr: '19 December 2026', homePos: 2, homePts: 36, awayPos: 17, awayPts: 14, homePlayed: 16, homeGd: '+18', formWins: 4, formPlayed: 5 },
    }, `non_rival_seed_${i}`);
    assert.equal(nonRivalPrev.includes('መሳጢ'), false, `Non-rival preview must never emit መሳጢ: ${nonRivalPrev}`);
    assert.ok(nonRivalPrev.includes('እዚ 19 ታሕሳስ 2026 ዝካየድ ጸወታ') && nonRivalPrev.includes('ኣብ መበል 17 ደረጃ'));
  }

  // Rule 11: Age ALWAYS before player name (and idempotent on already-ordered anchor style)
  assert.equal(normalizeTigrignaCanonical('ኤርሊንግ ሃላንድ ንወዲ 26 ዓመት').text, 'ንወዲ 26 ዓመት ኤርሊንግ ሃላንድ');
  assert.equal(normalizeTigrignaCanonical('ንኣማኑኤል ዛቢሪ ወዲ 21 ዓመት').text, 'ንወዲ 21 ዓመት ኣማኑኤል ዛቢሪ');
  assert.equal(normalizeTigrignaCanonical('ፋረስ ቻቢ ወዲ 24 ዓመት').text, 'ወዲ 24 ዓመት ፋረስ ቻቢ');
  assert.equal(normalizeTigrignaCanonical('ፋረስ ቻቢ ንወዲ 24 ዓመት').text, 'ንወዲ 24 ዓመት ፋረስ ቻቢ');
  const anchorAge = 'እዚ ወዲ 25 ዓመት ኣጥቃዓይ፡ ቅድሚ ናብ ማርሰይ ምምጽኡ ኣብ ሊዮን ተጻዊቱ።';
  assert.equal(normalizeTigrignaCanonical(anchorAge).text, anchorAge);
  assert.equal(
    normalizeTigrignaCanonical('ኣርሰናል ንወዲ 26 ዓመት ኤርሊንግ ሃላንድ ትደልዮ ኣላ።').text,
    'ኣርሰናል ንወዲ 26 ዓመት ኤርሊንግ ሃላንድ ትደልዮ ኣላ።',
    'Already-ordered club + ንወዲ <age> ዓመት <player> must stay idempotent'
  );

  // Rule 12: Transfer news lead -> `ዜና ምስግጋር` & Rule 13: Wunderkid/Wonderkid -> `ተኣምራታዊ በዓል ተውህቦ`
  assert.equal(
    normalizeTigrignaCanonical('ዜና ምስግጋር ፕሪምየር ሊግ ኣብ ዝሓጸረ እዋን፡ ኣርሰናል ንሓደ wonderkid ትከታተሎ ኣላ።').text,
    'ዜና ምስግጋር፡ ኣርሰናል ንሓደ ተኣምራታዊ በዓል ተውህቦ ትከታተሎ ኣላ።'
  );
  assert.equal(
    normalizeTigrignaCanonical('ባርሴሎና ንዋንደርኪድ ላሚን ያማል ውዕል ኣናዊሓትሉ።').text,
    'ባርሴሎና ንተኣምራታዊ በዓል ተውህቦ ላሚን ያማል ውዕል ኣናዊሓትሉ።'
  );

  // Rule 14: Question-first with answer at the end
  assert.equal(
    reorderQuestionFirstAnswerLast('ላሚን ያማል ኣብዚ ወቕቲ 15 ሸቶታት ኣመዝጊቡ። እቲ ብሉጽ ተጻዋታይ ባርሴሎና መን’ዩ?').text,
    'እቲ ብሉጽ ተጻዋታይ ባርሴሎና መን’ዩ? ላሚን ያማል ኣብዚ ወቕቲ 15 ሸቶታት ኣመዝጊቡ።'
  );

  // Rule 15: Aggressive boilerplate purge (`ቪድዮ ስእሊ ከም ዘርኣዮ`, `ንተወሳኺ ሓበሬታ`) & generic overview blocker
  assert.equal(
    normalizeTigrignaCanonical('ቪድዮ ስእሊ ከም ዘርኣዮ፡ ኣውቶቡስ ጋንታ ባርሴሎና ቅድሚ ጸወታ መጥቃዕቲ ኣጋጢሙዋ። ንተወሳኺ ሓበሬታ።').text,
    'ኣውቶቡስ ጋንታ ባርሴሎና ቅድሚ ጸወታ መጥቃዕቲ ኣጋጢሙዋ።'
  );
  assert.equal(
    isEditorialClickbaitOrFluff(
      'Lowdown on the 36 Champions League teams',
      'Key players, top signings, official schedules, and complete overview details for all 36 clubs participating in the 2026/27 tournament.'
    ).reason,
    'generic_overview_boilerplate'
  );
  assert.equal(
    checkGenericOverviewBoilerplate(
      'ንኹለን ጋንታታት ሻምፕዮንስ ሊግ ዝገልጽ ትሕዝቶ ብዛዕባ ኣብ ወቕቲ 2026/27 ዝሳተፋ 36 ጋንታታት ዝርዝራዊ ሓበሬታ።',
      'Lowdown on the 36 Champions League teams.'
    ).generic,
    true
  );

  // Rule 16: Reject nonsensical rank/revenue hallucinations
  const garbledRevTi = 'ባርሴሎና ብመኽሰብ መሰረት ኣታዊታት ተለቪዥን ካልኣይቲ ንሪያል ማድሪድ ስዒባ ሳልሰይቲ ኮይና ኣላ።';
  assert.equal(checkRankRevenueHallucination(garbledRevTi).hallucinated, true);
  assert.equal(verifyTigrignaHardRules('Barcelona topped La Liga TV revenue ahead of Real Madrid.', garbledRevTi).rankRevenueHallucinated, true);

  console.log('\n=== SAMPLE REFINED TIGRIGNA OUTPUTS (Rules 1-16) ===');
  console.log('[TABLE·PL]  ', tableRaceTi);
  console.log('[XG·PL >10] ', xgRank19Ti);
  console.log('[MATCH·LIGA]', ligaPrevTi);
  console.log('[AGE-FIRST] ', normalizeTigrignaCanonical('ንኣማኑኤል ዛቢሪ ወዲ 21 ዓመት ኣብ ናይ ሓጋይ ዕዳጋ ንቴለቪዥን ቢቢሲ ተዛሪቡ። ንተወሳኺ ሓበሬታ።').text);
  console.log('ALL Broadcast NLG, Normalizer & Quality-Gate Refinements PASSED (16/16).');

  // 16. Premier League-First Focus, RSS Player Enricher, Story Angle Engine & 3-Block Compositional Synthesis
  // 16a. ACTIVE_LEAGUES defaults to 'PL,PD,SA,CL' (PL, La Liga, Serie A, UCL), keeps PL-only & ALL configurable
  assert.equal(DEFAULT_ACTIVE_LEAGUES, 'PL,PD,SA,CL');
  assert.deepEqual(resolveActiveLeagues({}).codes, ['PL', 'PD', 'SA', 'CL']);
  assert.equal(resolveActiveLeagues({}).isPlOnly, false);
  assert.equal(resolveActiveLeagues('PL').isPlOnly, true);
  assert.equal(resolveActiveLeagues('ALL').codes.length, 6);
  assert.equal(resolveActiveLeagues('PL,CL').isPlOnly, false);

  const plOnlyFromBig5 = buildPlUclFormulaStories({ sources: big5Sources, activeLeagues: 'PL', maxStories: 20, now: testNow });
  assert.equal(plOnlyFromBig5.length, 0, 'Explicit ACTIVE_LEAGUES=PL must filter out pure La Liga/Serie A/Bundesliga structured cards');

  const focus4FromBig5 = buildPlUclFormulaStories({ sources: big5Sources, maxStories: 20, now: testNow });
  assert.ok(
    focus4FromBig5.length > 0 && focus4FromBig5.every((s) => /(?:·PL|·LIGA|·SERA|·UCL)$/.test(s.tag)),
    `Default ACTIVE_LEAGUES=PL,PD,SA,CL must emit ONLY PL/LIGA/SERA/UCL tags, got: ${focus4FromBig5.map((s) => s.tag).join(',')}`
  );

  const plOnlyFromMixed = buildPlUclFormulaStories({ sources: syntheticSources, activeLeagues: 'PL', maxStories: 20, now: testNow });
  assert.ok(plOnlyFromMixed.length > 0 && plOnlyFromMixed.every((s) => s.tag.endsWith('·PL')), 'Explicit ACTIVE_LEAGUES=PL must emit ONLY ·PL tags');

  assert.equal(isPremierLeagueStory('Arsenal eye summer midfielder deal', 'Mikel Arteta wants midfield reinforcement.'), true);
  assert.equal(isPremierLeagueStory('PSG chase Lille forward', 'Arsenal are also monitoring the Ligue 1 striker ahead of January.'), true, 'PL club transfer mention on EU feed must pass');
  assert.equal(isPremierLeagueStory('Official: Malaga name new manager', 'Spanish club Malaga appointed a new coach ahead of Sunday match.'), false, 'Pure non-PL story must be skipped in PL mode');
  assert.equal(isPremierLeagueStory('Kwasniok settles Koln payment', 'Bundesliga side Koln agreed terms with coach Lukas Kwasniok.'), false);

  // 3-league RSS focus filter (`PL,PD,SA`): accepts PL, La Liga, Serie A; skips pure Bundesliga / Ligue 1
  assert.equal(isActiveLeagueStory('Real Madrid extend Lamine Yamal rival deal', 'La Liga title race heats up.'), true);
  assert.equal(isActiveLeagueStory('Inter Milan top Serie A table', 'Lautaro Martinez scores winner for Inter.'), true);
  assert.equal(isActiveLeagueStory('Kwasniok settles Koln payment', 'Bundesliga side Koln agreed terms with coach Lukas Kwasniok.'), false);
  assert.equal(isActiveLeagueStory('Lille defeat Nice in Ligue 1', 'French side Lille won 2-0 on Sunday.'), false);

  // 16b. `$0 GPU` RSS Player Context Enricher (unambiguous matching, false-match safety, no duplicates, anti-repeat rotation)
  const mockRoster = [
    { id: 1, fn: 'Bukayo Saka', n: 'Saka', t: 'ARS', p: 'MID', g: 11, a: 9, xg: 7.4, xa: 6.5, xgi: 13.9, m: 1380, st: 16, yc: 4, rc: 0, cs: 7, sv: 0, f: 8.4, pts: 126, ti: 145000, dob: '2001-09-05' },
    { id: 2, fn: 'Erling Haaland', n: 'Haaland', t: 'MCI', p: 'FWD', g: 17, a: 2, xg: 13.8, xa: 1.5, xgi: 15.3, m: 1410, st: 16, yc: 2, rc: 0, cs: 6, sv: 0, f: 7.6, pts: 128, ti: 98000, dob: '2000-07-21' },
    { id: 3, fn: 'David Raya', n: 'Raya', t: 'ARS', p: 'GK', g: 0, a: 0, xg: 0, xa: 0.1, xgi: 0.1, m: 1440, st: 16, yc: 2, rc: 0, cs: 9, sv: 52, f: 6.2, pts: 94, ti: 44000, dob: '1995-09-15' },
    { id: 4, fn: 'Cole Palmer', n: 'Palmer', t: 'CHE', p: 'MID', g: 9, a: 11, xg: 8.6, xa: 8.9, xgi: 17.5, m: 1390, st: 16, yc: 3, rc: 0, cs: 5, sv: 0, f: 8.9, pts: 134, ti: 210000, dob: '2002-12-17' },
    { id: 5, fn: 'Bernardo Silva', n: 'Bernardo', t: 'MCI', p: 'MID', g: 3, a: 4, xg: 2.8, m: 1200, st: 14, yc: 3 },
    { id: 6, fn: 'Fabio Silva', n: 'F.Silva', t: 'WOL', p: 'FWD', g: 2, a: 1, xg: 2.1, m: 600, st: 7, yc: 1 },
  ];

  // False-match safety: common surname "Silva" alone MUST NOT match; unique surname "Haaland" without Man City MUST NOT match
  assert.equal(matchPremierLeaguePlayer('Silva impresses in midfield', 'Silva controlled tempo for Fulham.', mockRoster), null, 'Ambiguous common surname Silva must NOT match');
  assert.equal(matchPremierLeaguePlayer('Haaland speaks after training', 'The forward spoke about recovery.', mockRoster), null, 'Unique surname without club name must NOT match');
  assert.equal(matchPremierLeaguePlayer('Haaland trains with Manchester City', 'Striker ready for weekend.', mockRoster)?.matchedBy, 'unique_surname_club');
  assert.equal(matchPremierLeaguePlayer('Bukayo Saka commits future', 'Winger praised fans.', mockRoster)?.matchedBy, 'full_name');

  // Weekly DOB cache verification
  const dobFetched = await fetchPlSquadDobMap({
    apiKey: 'fd-dob-test',
    now: testNow,
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      json: async () => ({ teams: [{ squad: [{ name: 'Cole Palmer', dateOfBirth: '2002-12-17' }] }] }),
    }),
    logger: silentLog,
  });
  assert.equal(dobFetched['cole palmer'], '2002-12-17');
  assert.equal(computeVerifiedAgeAndBirthday('2002-12-17', new Date('2026-12-16T12:00:00Z')).nearBirthday, true);

  // Rotation across 3 consecutive RSS articles (no duplicate facts, no consecutive identical factType, pure Tigrigna)
  const rotTracker = [];
  const rssEnr1 = enrichRssArticleWithPlayerContext({
    enTitle: 'Bukayo Saka leads Arsenal preparations',
    enBody: 'Bukayo Saka trained fully with Arsenal ahead of the weekend fixture.',
    tiBody: 'ቡካዮ ሳካ ቅድሚ ጸወታ መወዳእታ ሰሙን ምስ ኣርሰናል ሙሉእ ልምምድ ኣካይዱ ኣሎ።',
    players: mockRoster,
    recentFactTypes: rotTracker,
    now: new Date('2026-12-16T12:00:00Z'),
  });
  const rssEnr2 = enrichRssArticleWithPlayerContext({
    enTitle: 'David Raya praised by Arsenal staff',
    enBody: 'David Raya was praised by Arsenal coaches after a sharp week on the training pitch.',
    tiBody: 'ሓላው ልዳት ኣርሰናል ዳቪድ ራያ ድሕሪ ጽቡቕ ልምምድ ብኣሰልጠንቲ ተናኢዱ ኣሎ።',
    players: mockRoster,
    recentFactTypes: rotTracker,
    now: new Date('2026-12-16T12:00:00Z'),
  });
  const rssEnr3 = enrichRssArticleWithPlayerContext({
    enTitle: 'Cole Palmer signs new Chelsea commercial deal',
    enBody: 'Cole Palmer spoke to Chelsea media ahead of Saturday action.',
    tiBody: 'ኮል ፓልመር ቅድሚ ጸወታ ቀዳም ምስ ማዕከን ዜና ቸልሲ ኣብ ዝገበሮ ቃለመሕትት ሓሳቡ ገሊጹ።',
    players: [{ id: 10, fn: 'Cole Palmer', n: 'Palmer', t: 'CHE', p: 'MID', g: 13, a: 4, xg: 9.2, m: 1390, st: 16, yc: 4 }],
    recentFactTypes: rotTracker,
    now: new Date('2026-12-16T12:00:00Z'),
  });
  assert.equal(rssEnr1.enriched, true);
  assert.equal(rssEnr2.enriched, false, 'Routine player without yc >= 4 or |g - xG| >= 3.0 should stay punchy (no boilerplate)');
  assert.equal(rssEnr3.enriched, true);
  assert.notEqual(rssEnr1.factType, rssEnr3.factType, 'Consecutive RSS enrichments must NOT repeat the same factType');
  for (const enr of [rssEnr1, rssEnr3]) {
    assert.equal(checkDialectPurity(enr.addedTi).clean, true);
    assert.ok(enr.addedTi.endsWith('።'));
    assert.equal(checkScoreGuard(enr.addedEn, enr.addedTi).needsRetry, false);
  }
  // Duplicate-fact avoidance: if article already mentions yellow cards, DISCIPLINE must be skipped
  const noDupYellow = enrichRssArticleWithPlayerContext({
    enTitle: 'Bukayo Saka avoids fifth yellow card',
    enBody: 'Bukayo Saka is one yellow card away from a Premier League suspension.',
    tiBody: 'ቡካዮ ሳካ ካብ ሓምሻይ ብጫ ካርድ ተጠንቂቑ ኣሎ።',
    players: [{ id: 7, fn: 'Bukayo Saka', n: 'Saka', t: 'ARS', p: 'MID', g: 11, a: 6, xg: 7.4, m: 1320, st: 15, yc: 4 }],
    recentFactTypes: [],
    now: new Date('2026-12-16T12:00:00Z'),
  });
  assert.equal(noDupYellow.enriched, true);
  assert.notEqual(noDupYellow.factType, 'DISCIPLINE', 'Must NOT duplicate yellow card fact already present in article');

  // 16c. Fixture Timing Gate (T-24h..T-18h Tier-1 vs T-3h..T-1h Matchday vs Routine/Outside)
  const plNow = new Date('2026-12-16T12:00:00Z');
  const stMap = new Map(mockStandingsByLeague.PL.table.map((r) => [r.team.toLowerCase().replace('man city', 'man city'), r]));
  assert.equal(
    classifyPlFixtureWindow(
      { home: 'Arsenal', away: 'Liverpool', utcDate: new Date(plNow.getTime() + 20 * 3600000).toISOString() },
      { standingsByKey: stMap, now: plNow }
    ).window,
    'T_24_TO_18'
  );
  assert.equal(
    classifyPlFixtureWindow(
      { home: 'Club 10', away: 'Club 11', utcDate: new Date(plNow.getTime() + 20 * 3600000).toISOString() },
      { standingsByKey: stMap, now: plNow }
    ).emit,
    false,
    'Routine mid-table match in T-24..T-18 must stay in FIXTURES tab'
  );
  assert.equal(
    classifyPlFixtureWindow(
      { home: 'Everton', away: 'Wolves', utcDate: new Date(plNow.getTime() + 21 * 3600000).toISOString() },
      { standingsByKey: stMap, now: plNow }
    ).tierReason,
    'RELEGATION_SIX_POINTER'
  );
  assert.equal(
    classifyPlFixtureWindow(
      { home: 'Chelsea', away: 'Newcastle', utcDate: new Date(plNow.getTime() + 2 * 3600000).toISOString() },
      { standingsByKey: stMap, now: plNow }
    ).window,
    'T_3_TO_1'
  );
  assert.equal(
    classifyPlFixtureWindow(
      { home: 'Arsenal', away: 'Liverpool', utcDate: new Date(plNow.getTime() + 10 * 3600000).toISOString() },
      { standingsByKey: stMap, now: plNow }
    ).emit,
    false,
    'Outside T-24..T-18 and T-3..T-1 must not emit'
  );

  // 16d. Result Story-Angle Classifier (all 6 angles + routine filter)
  assert.equal(
    classifyPlResultAngle({ home: 'Chelsea', away: 'Newcastle', homeScore: 3, awayScore: 2, htHome: 0, htAway: 2 }, { standingsByKey: stMap, now: plNow }).angle,
    'COMEBACK'
  );
  assert.equal(
    classifyPlResultAngle({ home: 'Arsenal', away: 'Everton', homeScore: 1, awayScore: 0 }, { standingsByKey: stMap, fplFixture: { topRedCard: { name: 'Declan Rice', team: 'Arsenal' } }, now: plNow }).angle,
    'TEN_MAN_RESULT'
  );
  assert.equal(
    classifyPlResultAngle({ home: 'Wolves', away: 'Arsenal', homeScore: 2, awayScore: 1 }, { standingsByKey: stMap, now: plNow }).angle,
    'SHOCK_UPSET'
  );
  assert.equal(
    classifyPlResultAngle(
      { home: 'Everton', away: 'Newcastle', homeScore: 1, awayScore: 0, stats: { home: { possessionPct: 33, totalShots: 7, shotsOnTarget: 2 }, away: { possessionPct: 67, totalShots: 19, shotsOnTarget: 7 } } },
      { standingsByKey: new Map(), now: plNow }
    ).angle,
    'SMASH_AND_GRAB'
  );
  assert.equal(
    classifyPlResultAngle({ home: 'Liverpool', away: 'Everton', homeScore: 4, awayScore: 1 }, { standingsByKey: new Map(), now: plNow }).angle,
    'GOAL_FEST'
  );
  assert.equal(
    classifyPlResultAngle({ home: 'Arsenal', away: 'Liverpool', homeScore: 2, awayScore: 1 }, { standingsByKey: stMap, now: plNow }).angle,
    'MARQUEE_RESULT'
  );
  assert.equal(
    classifyPlResultAngle({ home: 'Club 10', away: 'Club 11', homeScore: 1, awayScore: 0 }, { standingsByKey: stMap, now: plNow }).emit,
    false,
    'Routine low-drama PL result must stay in RESULTS tab'
  );

  // 16e. Table Delta Triggers
  const currStandingsPl = {
    total: mockStandingsByLeague.PL.table.map((r) => ({ ...r, teamKey: r.team.toLowerCase() })),
    home: [{ team: 'Arsenal', teamKey: 'arsenal', playedGames: 8, won: 7, draw: 1, lost: 0 }],
  };
  const prevSnap = snapshotPlTableState(currStandingsPl);
  assert.equal(evaluatePlTableDelta(currStandingsPl, { ...prevSnap, leaderKey: 'liverpool' }).trigger, 'NEW_LEADER');
  assert.equal(evaluatePlTableDelta(currStandingsPl, { ...prevSnap, gap: 4 }).trigger, 'TITLE_GAP_THRESHOLD');
  assert.equal(evaluatePlTableDelta(currStandingsPl, { ...prevSnap, top4Keys: ['arsenal', 'liverpool', 'man city', 'aston villa'], gap: 2 }).trigger, 'TOP4_CHANGE');
  assert.equal(evaluatePlTableDelta(currStandingsPl, { ...prevSnap, bottom3Keys: ['everton', 'ipswich', 'southampton'], gap: 2 }).trigger, 'RELEGATION_CHANGE');
  assert.equal(evaluatePlTableDelta(currStandingsPl, { ...prevSnap, gap: 2, homeUnbeatenCount: 8, winStreakKey: 'arsenal:5' }).emit, false, 'Unchanged table state must return NO_DELTA');

  // 16f. 5-Angle Player Stats Engine + Non-Repeating Consecutive `skeletonId` + 100% Digit Parity
  const statAngles = buildPlFiveAngleStatCandidates({
    players: mockRoster,
    upcomingPl: [{ home: 'Chelsea', away: 'Arsenal', homeKey: 'chelsea', awayKey: 'arsenal', utcDate: '2026-12-19T15:00:00Z' }],
    now: plNow,
  });
  const angleSet = new Set(statAngles.map((c) => c.angle));
  for (const expectedAngle of ['GOLDEN_BOOT_RACE', 'SHARP_VS_WASTEFUL', 'HOT_FORM_WAVE', 'PLAYMAKER_HUB', 'WALL_IN_GOAL']) {
    assert.ok(angleSet.has(expectedAngle), `Missing 5-angle PL stat candidate: ${expectedAngle}`);
  }
  const renderedStats = renderAndDeduplicateSkeletons(statAngles, { maxStories: 10 });
  assert.equal(renderedStats.length, 5);
  for (let i = 0; i < renderedStats.length; i++) {
    const st = renderedStats[i];
    assert.ok(st.editorialPriority >= 0 && st.editorialPriority <= 100);
    assert.ok(st.deltaHash && st.deltaHash.length === 20);
    assert.ok(st.skeletonId);
    assert.equal(/[A-Za-z]/.test(st.tiBody), false, `Zero Latin leak in ${st.angle}: ${st.tiBody}`);
    assert.equal(checkDialectPurity(st.tiBody).clean, true, `Zero Amharic/Tigrayan bleed in ${st.angle}: ${st.tiBody}`);
    assert.equal(checkScoreGuard(st.enBody, st.tiBody).needsRetry, false, `100% digit parity in ${st.angle}:\nEN: ${st.enBody}\nTI: ${st.tiBody}`);
    if (i > 0) {
      assert.notEqual(st.skeletonId, renderedStats[i - 1].skeletonId, 'Consecutive cards must NEVER share the same skeletonId');
    }
  }
  // Force same-archetype back-to-back skeleton deduplication check
  const dupMeta1 = renderDeterministicTigrignaWithMeta(statAngles[0].nlg, 'same_seed');
  const dupMeta2 = renderDeterministicTigrignaWithMeta(statAngles[0].nlg, 'same_seed', { avoidSkeletonId: dupMeta1.skeletonId });
  assert.notEqual(dupMeta1.skeletonId, dupMeta2.skeletonId, 'avoidSkeletonId must guarantee distinct compositional variant');

  // 17. 4 Tigrigna Polishes, Editorial Cooldown/Budget, Rich ESPN Timelines/Stats & LATE_DRAMA
  // 17a. 4+ word passport name shortening -> web_name
  assert.equal(shortDisplayPlayerName('Alysson Edward Franco da Rocha dos Santos', 'Alysson'), 'Alysson');
  assert.equal(shortDisplayPlayerName('Erling Haaland', 'Haaland'), 'Erling Haaland');

  // 17b. SHARP_VS_WASTEFUL & PLAYMAKER_HUB: position noun, standardized xG with `ዝነበረ`, assists idiom, no duplicate `ካልኣይ`
  const sharpCard = renderedStats.find((s) => s.angle === 'SHARP_VS_WASTEFUL');
  const playCard = renderedStats.find((s) => s.angle === 'PLAYMAKER_HUB');
  const formCard = renderedStats.find((s) => s.angle === 'HOT_FORM_WAVE');
  const wallCard = renderedStats.find((s) => s.angle === 'WALL_IN_GOAL');
  assert.ok(sharpCard && /(?:እዚ\s+ተጻዋታይ|እዚ\s+ኣጥቃዓይ)/.test(sharpCard.tiBody), `Expected position noun in SHARP_VS_WASTEFUL: ${sharpCard?.tiBody}`);
  assert.ok(sharpCard.tiBody.includes('ካብቲ ከመዝግቦ ዝግብኦ ዝነበረ'), `Expected standardized xG with ዝነበረ in SHARP_VS_WASTEFUL: ${sharpCard.tiBody}`);
  assert.ok(sharpCard.tiBody.includes('ንሸቶ ዝኾና ኮዓሳሱ'), `Expected ንሸቶ ዝኾና ኮዓሳሱ in SHARP_VS_WASTEFUL: ${sharpCard.tiBody}`);
  assert.ok(playCard && /(?:እዚ\s+ተጻዋታይ|እዚ\s+ኣጥቃዓይ)/.test(playCard.tiBody), `Expected position noun in PLAYMAKER_HUB: ${playCard?.tiBody}`);
  assert.equal(playCard.tiBody.includes('ኣብ ካልኣይ ደረጃ'), false, `Must not duplicate ካልኣይ in PLAYMAKER_HUB: ${playCard.tiBody}`);
  assert.ok(playCard.tiBody.includes('ንሸቶ ዝኾና ኮዓሳሱ'), `Expected ንሸቶ ዝኾና ኮዓሳሱ in PLAYMAKER_HUB: ${playCard.tiBody}`);
  assert.ok(playCard.tiBody.includes('ካልኣይ ኮይኑ ይስዕቦ ኣሎ'), `Expected clean runner-up phrasing in PLAYMAKER_HUB: ${playCard.tiBody}`);
  assert.ok(formCard && /(?:ሰዓብቲ|ተኸታተልቲ)\s+ፋንታሲ/.test(formCard.tiBody) && formCard.tiBody.includes('210,000') && formCard.tiBody.includes('ኔሩ።'), `Expected FPL followers, comma format & past tense ኔሩ in HOT_FORM_WAVE: ${formCard?.tiBody}`);
  assert.ok(wallCard && wallCard.tiBody.includes('ጎል ክኾና ዝግብአን ኮዓሳሱ ብምድሓን') && !wallCard.tiBody.includes('መርበቡ ካብ ሸቶ ሓልዩ'), `Expected polished GK phrasing in WALL_IN_GOAL: ${wallCard?.tiBody}`);

  // 17c. SMASH_AND_GRAB second-team possession phrasing + concrete standings consequence
  const smashResultTi = renderDeterministicTigrigna(
    {
      template: 'PL_RESULT_ANGLE',
      vars: {
        angle: 'SMASH_AND_GRAB',
        winner: 'Everton',
        loser: 'Newcastle',
        home: 'Everton',
        away: 'Newcastle',
        homeScore: 1,
        awayScore: 0,
        winScore: 1,
        loseScore: 0,
        isDraw: false,
        dateStr: '15 December 2026',
        hasBoxScore: true,
        hPoss: 32,
        aPoss: 68,
        hShots: 6,
        aShots: 21,
        hOn: 2,
        aOn: 8,
        winnerPos: 12,
        winnerPts: 21,
        loserPos: 6,
        loserPts: 28,
      },
    },
    'smash_polish_seed'
  );
  assert.ok(smashResultTi.includes('ኩዕሶ ብምሓዝ ካብ 21 ፈተነታት 8 ናብ ሸቶ ኣቕኒዓ።'), `Expected polished SMASH_AND_GRAB possession: ${smashResultTi}`);
  assert.equal(smashResultTi.includes('ዋንነት ኩዕሶ'), false, 'No redundant ዋንነት on possession');
  assert.ok(smashResultTi.includes('21 ነጥቢ') && smashResultTi.includes('መበል 12 ደረጃ'), `Expected concrete rank/points consequence: ${smashResultTi}`);
  assert.equal(smashResultTi.includes('ዓቢ ጽልዋ ኣሕዲሩ ኣሎ'), false);

  // 17d. Dynamic RSS-gap budget, non-adjacent interleaving & persistent editorial_state cooldown (< 4 KB)
  assert.equal(computeStructuredPlBudget(8), 2);
  assert.equal(computeStructuredPlBudget(4), 3);
  assert.equal(computeStructuredPlBudget(1), 4);
  const interleaved = interleaveStructuredNoAdjacentSameTag([
    { tag: 'MATCH·PL', id: 1 },
    { tag: 'MATCH·PL', id: 2 },
    { tag: 'STAT·PL', id: 3 },
    { tag: 'TABLE·PL', id: 4 },
  ]);
  assert.notEqual(interleaved[0].tag, interleaved[1].tag, 'Interleaver must avoid adjacent identical tags');

  const edDb = createMockDb();
  const savedRes = await saveEditorialState(
    edDb,
    {
      lastSkeletonIds: ['s1'],
      lastAngles: ['GOLDEN_BOOT_RACE'],
      lastEnrichmentTypes: ['DISCIPLINE', 'FORM_SURGE'],
      publishedDeltaHashes: ['hash_boot_1'],
      prevTableRanks: prevSnap,
    },
    { now: plNow }
  );
  const savedEdDoc = edDb.scoreboardStore.get(EDITORIAL_STATE_DOC_ID);
  assert.ok(savedEdDoc, 'editorial_state must be persisted');
  assert.ok(savedRes.bytes <= EDITORIAL_STATE_MAX_BYTES, 'editorial_state must stay <= 4 KB');
  const loadedEd = await loadEditorialState(edDb);
  assert.deepEqual(loadedEd.publishedDeltaHashes, ['hash_boot_1']);

  const budgeted = applyEditorialCooldownAndBudget(
    [
      { articleId: 'c1', tag: 'STAT·PL', angle: 'GOLDEN_BOOT_RACE', deltaHash: 'hash_boot_1', editorialPriority: 88 },
      { articleId: 'c2', tag: 'MATCH·PL', angle: 'LATE_DRAMA', deltaHash: 'hash_late_1', editorialPriority: 96 },
      { articleId: 'c3', tag: 'STAT·PL', angle: 'PLAYMAKER_HUB', deltaHash: 'hash_play_1', editorialPriority: 84 },
      { articleId: 'c4', tag: 'TABLE·PL', angle: 'TABLE_DELTA', deltaHash: 'hash_tbl_1', editorialPriority: 82 },
    ],
    { editorialState: loadedEd, freshRssCount: 7 }
  );
  assert.equal(budgeted.length, 2, 'Busy RSS day (>=6) must budget max 2 structured PL cards');
  assert.equal(budgeted.some((x) => x.articleId === 'c1'), false, 'Cooldown must drop already-published deltaHash');
  assert.equal(budgeted[0].articleId, 'c2', 'Highest priority LATE_DRAMA must lead');

  // 17e. Rich ESPN team stats (passes, passAcc, fouls, yc, rc), match events & LATE_DRAMA (>=80')
  const richHomeStats = extractEspnTeamStats([
    { name: 'possessionPct', displayValue: '58.2' },
    { name: 'totalShots', displayValue: '16' },
    { name: 'shotsOnTarget', displayValue: '7' },
    { name: 'accuratePasses', displayValue: '465' },
    { name: 'totalPasses', displayValue: '532' },
    { name: 'passPct', displayValue: '87.4%' },
    { name: 'wonCorners', displayValue: '6' },
    { name: 'foulsCommitted', displayValue: '9' },
    { name: 'saves', displayValue: '3' },
    { name: 'yellowCards', displayValue: '2' },
    { name: 'redCards', displayValue: '0' },
  ]);
  const richAwayStats = extractEspnTeamStats([
    { name: 'possessionPct', displayValue: '41.8' },
    { name: 'totalShots', displayValue: '10' },
    { name: 'shotsOnTarget', displayValue: '4' },
    { name: 'totalPasses', displayValue: '378' },
    { name: 'passPct', displayValue: '0.801' },
    { name: 'wonCorners', displayValue: '4' },
    { name: 'foulsCommitted', displayValue: '12' },
    { name: 'saves', displayValue: '5' },
    { name: 'yellowCards', displayValue: '3' },
    { name: 'redCards', displayValue: '1' },
  ]);
  assert.equal(richHomeStats.totalPasses, 532);
  assert.equal(richHomeStats.passPct, 87);
  assert.equal(richHomeStats.foulsCommitted, 9);
  assert.equal(richAwayStats.redCards, 1);

  const parsedEvents = extractEspnMatchEvents(
    {
      keyEvents: [
        { scoringPlay: true, clock: { displayValue: "88'" }, team: { id: '359' }, participants: [{ athlete: { displayName: 'Bukayo Saka' } }, { athlete: { displayName: 'Martin Odegaard' } }] },
        { scoringPlay: true, penaltyKick: true, clock: { displayValue: "23'" }, team: { id: '382' }, participants: [{ athlete: { displayName: 'Erling Haaland' } }] },
        { redCard: true, type: { text: 'Red Card' }, clock: { displayValue: "74'" }, team: { id: '382' }, participants: [{ athlete: { displayName: 'Rodri' } }] },
      ],
    },
    { homeId: '359', homeKey: 'arsenal', awayId: '382', awayKey: 'manchester city' }
  );
  assert.equal(parsedEvents.length, 3);
  assert.equal(parsedEvents[0].min, 23);
  assert.equal(parsedEvents[0].pen, true);
  assert.equal(parsedEvents[1].kind, 'RC');
  assert.equal(parsedEvents[2].min, 88);
  assert.equal(parsedEvents[2].assist, 'Martin Odegaard');

  const richDetail = buildEspnMatchDetail(richHomeStats, richAwayStats, null, parsedEvents);
  assert.deepEqual(richDetail.stats.passes, [532, 378]);
  assert.deepEqual(richDetail.stats.passAcc, [87, 80]);
  assert.equal(richDetail.events.length, 3);

  const attachedSb = attachEspnDetailsToScoreboard(
    [{ id: 901, comp: 'PL', utcDate: '2026-12-15T19:45:00Z', home: 'Arsenal', away: 'Manchester City', homeScore: 2, awayScore: 1 }],
    [{ id: 'e901', comp: 'PL', utcDate: '2026-12-15T19:45:00Z', home: 'Arsenal', away: 'Manchester City', homeKey: normalizeClubKey('Arsenal'), awayKey: normalizeClubKey('Manchester City'), homeScore: 2, awayScore: 1, detail: richDetail, events: parsedEvents }]
  );
  assert.deepEqual(attachedSb[0].stats.passes, [532, 378]);
  assert.equal(attachedSb[0].events.length, 3);

  const lateDramaMatch = {
    id: 'ld1',
    comp: 'PL',
    utcDate: '2026-12-15T19:45:00Z',
    home: 'Arsenal',
    away: 'Manchester City',
    homeScore: 2,
    awayScore: 1,
    stats: { home: richHomeStats, away: richAwayStats },
    events: parsedEvents.filter((e) => e.kind === 'G'),
  };
  const lateAngle = classifyPlResultAngle(lateDramaMatch, { standingsByKey: stMap, now: plNow });
  assert.equal(lateAngle.angle, 'LATE_DRAMA');
  assert.equal(lateAngle.editorialPriority, 96);
  const lateCandidates = buildPlResultAngleCandidates({
    finishedPl: [lateDramaMatch],
    espnMatches: [lateDramaMatch],
    fplFixtures: [],
    standingsByKey: stMap,
    now: plNow,
  });
  const lateRendered = renderAndDeduplicateSkeletons(lateCandidates, { maxStories: 2 });
  assert.equal(lateRendered.length, 1);
  assert.ok(lateRendered[0].tiBody.includes('ኣብ መበል 88 ደቒቕ'), `Expected LATE_DRAMA minute in TI: ${lateRendered[0].tiBody}`);
  assert.equal(checkScoreGuard(lateRendered[0].enBody, lateRendered[0].tiBody).needsRetry, false, `Digit parity failed on LATE_DRAMA:\nEN: ${lateRendered[0].enBody}\nTI: ${lateRendered[0].tiBody}`);
  assert.equal(checkDialectPurity(lateRendered[0].tiBody).clean, true);

  console.log('ALL PL-First Focus, Polishes, Cooldown/Budget, Rich ESPN Timelines & LATE_DRAMA tests PASSED (17/17).');

  // 18. Native Eritrean Tigrigna Editorial Polish (Sections A, B & C)
  // A1/A3/A4: Feminine goal verb, Amharic `ትኽክለኛነት` bleed guard, pass accuracy `ብ<acc>% ውጽኢታውነት`, `ኣብ` pairing
  assert.equal(checkDialectPurity('532 ቅብብል ኩዕሶ ብ87% ትኽክለኛነት ኣመዝጊባ።').clean, false, 'Amharic ትኽክለኛነት must trigger dialect purity guard');
  assert.equal(
    normalizeTigrignaCanonical('ቡካዮ ሳካ ብዘመዝገቦ ወሳኒት ሸቶ ኣርሰናል ኣብ 1ይ ደረጃ ሒዛ ኣላ፣ ሲቲ ኣብ 2ይ ደረጃ ተሪፋ ኣላ።').text,
    'ቡካዮ ሳካ ብዘመዝገባ ወሳኒት ሸቶ ኣርሰናል 1ይ ደረጃ ሒዛ ኣላ፣ ሲቲ ኣብ 2ይ ደረጃ ተቐሚጣ ኣላ።'
  );
  assert.ok(lateRendered[0].tiBody.includes('ብ87% ውጽኢታውነት'), `Expected clean pass accuracy phrasing: ${lateRendered[0].tiBody}`);
  assert.equal(lateRendered[0].tiBody.includes('ብ15 ታሕሳስ 2026'), false, 'Match report Sentence 2 must NOT start with date');

  // A5/A6: Exact idioms (comeback, shock upset with zero Elo digits, goal fest, 1-0 winning goal)
  const comebackTi = renderDeterministicTigrigna({
    template: 'PL_RESULT_ANGLE',
    vars: { angle: 'COMEBACK', home: 'Chelsea', away: 'Newcastle', winner: 'Chelsea', loser: 'Newcastle', homeScore: 3, awayScore: 2, htHome: 0, htAway: 2 },
  }, 'seed_cb_0');
  assert.ok(comebackTi.includes('ተመሪሓ ድሕሪ ምውዓል') || comebackTi.includes('ገልቢጣ'), `Unexpected comeback wording: ${comebackTi}`);
  const upsetTi = renderDeterministicTigrigna({
    template: 'PL_RESULT_ANGLE',
    vars: { angle: 'SHOCK_UPSET', home: 'Wolves', away: 'Arsenal', winner: 'Wolves', loser: 'Arsenal', homeScore: 2, awayScore: 1, primaryScorers: [{ name: 'Matheus Cunha', count: 2 }], primaryScorerTeam: 'Wolves' },
  }, 'seed_up_0');
  assert.ok(upsetTi.includes('ዓቢ ስንባደ ፈጢራ'), `Expected ዓቢ ስንባደ ፈጢራ: ${upsetTi}`);
  assert.ok(upsetTi.includes('2 ሸቶታት ኣመዝጊቡ ንዎልቭስ ናብ ዓወት መሪሕዋ ኣሎ።'), `Expected brace idiom: ${upsetTi}`);
  assert.equal(upsetTi.includes('ኢሎ'), false, 'SHOCK_UPSET must never print raw ClubElo ratings');

  const oneNilTi = renderDeterministicTigrigna({
    template: 'PL_RESULT_ANGLE',
    vars: { angle: 'TEN_MAN_RESULT', home: 'Liverpool', away: 'Everton', winner: 'Liverpool', loser: 'Everton', homeScore: 1, awayScore: 0, redCardPlayer: 'Ibrahima Konate', redCardTeam: 'Liverpool', primaryScorers: [{ name: 'Mohamed Salah', count: 1 }], primaryScorerTeam: 'Liverpool', isOneNilSingleGoal: true },
  }, 'seed_10_0');
  assert.ok(oneNilTi.includes('መዐወቲት ሸቶ ንሊቨርፑል ኣመዝጊቡ።'), `Expected 1-0 winning goal idiom: ${oneNilTi}`);

  // B7-B10: Preview kickoff time, rivals `መተሃላልኽታ`, `ተሃራፊ`, `ደረጃ ምውራድ ካብ ፕሪምየር ሊግ`, form gate, no paren+ን glue
  const rivalPrevTi = renderDeterministicTigrigna({
    template: 'PL_FIXTURE_PREVIEW',
    vars: { window: 'T_24_TO_18', tierReason: 'DERBY_RIVALRY', isRivalry: true, home: 'Arsenal', away: 'Tottenham', dateStr: '19 December 2026', kickoffTime: '15:00', homePos: 1, homePts: 37, awayPos: 6, awayPts: 27, homeScorer: 'Bukayo Saka', homeScorerGoals: 11, awayScorer: 'Dominic Solanke', awayScorerGoals: 8 },
  }, 'seed_riv_1');
  assert.ok(rivalPrevTi.includes('መተሃላልኽታ ቶተንሃም') && rivalPrevTi.includes('ሰዓት 15:00') && rivalPrevTi.includes('ተሃራፊ ጸወታ'), `Expected rival preview polishes: ${rivalPrevTi}`);
  assert.equal(/\)\s*ን/.test(rivalPrevTi), false, `Must never glue ን onto closing parenthesis: ${rivalPrevTi}`);

  const badFormPrevTi = renderDeterministicTigrigna({
    template: 'PL_FIXTURE_PREVIEW',
    vars: { window: 'T_24_TO_18', tierReason: 'RELEGATION_SIX_POINTER', home: 'Everton', away: 'Wolves', dateStr: '20 December 2026', kickoffTime: '14:00', homePos: 17, homePts: 13, awayPos: 18, awayPts: 12, formWins: 1, formPlayed: 5 },
  }, 'seed_rel_0');
  assert.equal(badFormPrevTi.includes('ጽቡቕ ብቕዓት'), false, `1 win in 5 must NEVER say ጽቡቕ ብቕዓት: ${badFormPrevTi}`);
  assert.ok(badFormPrevTi.includes('ኣብ ዝሓለፉ 5 ጸወታታት') || badFormPrevTi.includes('ካብ ዝሓለፉ 5 ጸወታታት'));

  // C11: On-topic TOP4_CHANGE (4th vs 5th), RELEGATION_CHANGE (17th vs 18th), STREAK_MILESTONE (streaking club own rank/pts)
  const top4CardTi = renderDeterministicTigrigna({
    template: 'PL_TABLE_DELTA',
    vars: { trigger: 'TOP4_CHANGE', team1: 'Arsenal', team2: 'Liverpool', points1: 37, points2: 34, played1: 16, gap: 3, focusTeam: 'Chelsea', focusPos: 4, focusPts: 31, c4Team: 'Chelsea', c4Pts: 31, c4Played: 16, c4Gd: '+11', c5Team: 'Aston Villa', c5Pts: 29, c5Gap: 2 },
  }, 'seed_t4_0');
  assert.ok(top4CardTi.includes('ቸልሲ') && top4CardTi.includes('ኣስቶን ቪላ') && !top4CardTi.includes('ኣርሰናል'), `TOP4_CHANGE must compare 4th vs 5th, not Arsenal/Liverpool: ${top4CardTi}`);

  const relCardTi = renderDeterministicTigrigna({
    template: 'PL_TABLE_DELTA',
    vars: { trigger: 'RELEGATION_CHANGE', team1: 'Arsenal', team2: 'Liverpool', points1: 37, points2: 34, played1: 16, gap: 3, focusTeam: 'West Ham', focusPos: 18, focusPts: 11, r17Team: 'Everton', r17Pts: 13, r17Played: 16, r18Team: 'West Ham', r18Pts: 11, r18Gd: '-15', rGap: 2 },
  }, 'seed_rel_c0');
  assert.ok(relCardTi.includes('ኤቨርተን') && relCardTi.includes('ዌስት ሃም') && !relCardTi.includes('ኣርሰናል'), `RELEGATION_CHANGE must compare 17th vs 18th: ${relCardTi}`);

  const streakCardTi = renderDeterministicTigrigna({
    template: 'PL_TABLE_DELTA',
    vars: { trigger: 'STREAK_MILESTONE', streakKind: 'WIN_STREAK', streakCount: 5, team1: 'Arsenal', team2: 'Liverpool', points1: 37, points2: 34, played1: 16, gap: 3, focusTeam: 'Aston Villa', focusPos: 3, focusPts: 33, focusPlayed: 16, focusGd: '+14' },
  }, 'seed_stk_0');
  assert.ok(streakCardTi.includes('ኣስቶን ቪላ') && streakCardTi.includes('33 ነጥቢ') && streakCardTi.includes('ሓያል ብቕዓት ተርኢ ኣላ።') && !streakCardTi.includes('ኣርሰናል'), `STREAK_MILESTONE must stay on streaking club with present continuous ተርኢ ኣላ: ${streakCardTi}`);

  // D12-D17: Striker noun `እዚ ኣጥቃዓይ`, varied minutes, `ምስ ቀዳሞት 11`, GK runner-up `ሓላው ልዳት`, Injury headline without club
  const fwdSharpTi = renderDeterministicTigrigna({
    template: 'PL_STAT_ANGLE',
    vars: { angle: 'SHARP_VS_WASTEFUL', name1: 'Erling Haaland', team1: 'Manchester City', pos: 'FWD', isSharp: true, absDiff: '3.6', goals: 17, xg: '13.4', assists: 2, minutes: 1410 },
  }, 'seed_fwd_0');
  assert.ok(fwdSharpTi.includes('እዚ ኣጥቃዓይ') && fwdSharpTi.includes('ካብቲ ከመዝግቦ ዝግብኦ ዝነበረ 13.4 ሸቶታት 17 ሸቶታት'), `Expected FWD noun + ዝነበረ xG: ${fwdSharpTi}`);
  assert.ok(/(?:ማልያ .* ወድዩ|ኣብ ሜዳ) 1410 ደቓይቕ/.test(fwdSharpTi), `Expected clean minutes phrasing: ${fwdSharpTi}`);

  const gkDualTi = renderDeterministicTigrigna({
    template: 'PL_STAT_ANGLE',
    vars: { angle: 'WALL_IN_GOAL', name1: 'David Raya', team1: 'Arsenal', cleanSheets: 9, saves: 54, minutes: 1440, name2: 'Alisson Becker', team2: 'Liverpool', cleanSheets2: 8 },
  }, 'seed_gk_2');
  assert.ok(gkDualTi.includes('ሓላው ልዳት ሊቨርፑል ኣሊሶን በከር') && gkDualTi.includes('54 ጎል ክኾና ዝግብአን ኮዓሳሱ ብምድሓን'), `Expected ሓላው ልዳት for runner-up GK & saves idiom: ${gkDualTi}`);

  const injHeadlineTi = renderDeterministicTigrigna({
    template: 'FPL_INJURY_ALERT',
    vars: { player: 'Bukayo Saka', team: 'Arsenal', ownership: '44.2', status: 'd', chance: 50 },
  }, 'seed_inj_h');
  assert.ok(injHeadlineTi.startsWith('ሓበሬታ ብዛዕባ ምስላፍ ቡካዮ ሳካ።') && injHeadlineTi.includes('ተኸታተልቲ ፋንታሲ'), `Expected club-free injury headline & FPL followers: ${injHeadlineTi}`);

  // WORKLOAD (dry starts/minutes) is now disabled; only yc >= 4 or extreme |g - xG| >= 3.0 enriches
  const enrWorkloadOff = enrichRssArticleWithPlayerContext({
    enTitle: 'Cole Palmer trains with Chelsea',
    enBody: 'Cole Palmer completed training with Chelsea ahead of the weekend.',
    tiBody: 'ኮል ፓልመር ምስ ቸልሲ ልምምድ ኣካይዱ።',
    players: [{ id: 10, fn: 'Cole Palmer', n: 'Palmer', t: 'CHE', p: 'MID', g: 2, a: 1, xg: 2.1, m: 1390, st: 16, yc: 1 }],
    recentFactTypes: [],
    now: plNow,
  });
  assert.equal(enrWorkloadOff.enriched, false, 'Dry WORKLOAD (starts/minutes) enrichment must stay disabled');

  const enrExtremeXg = enrichRssArticleWithPlayerContext({
    enTitle: 'Cole Palmer trains with Chelsea',
    enBody: 'Cole Palmer completed training with Chelsea ahead of the weekend.',
    tiBody: 'ኮል ፓልመር ምስ ቸልሲ ልምምድ ኣካይዱ።',
    players: [{ id: 10, fn: 'Cole Palmer', n: 'Palmer', t: 'CHE', p: 'MID', g: 12, a: 3, xg: 8.4, m: 1390, st: 16, yc: 1 }],
    recentFactTypes: [],
    now: plNow,
  });
  assert.equal(enrExtremeXg.enriched, true);
  assert.equal(enrExtremeXg.factType, 'OUTPUT_XG');
  assert.equal(checkScoreGuard(enrExtremeXg.addedEn, enrExtremeXg.addedTi).needsRetry, false);

  // 19. Live 39-Item Audit Fixes: 4-League Scope, Max-1 Hidden-Signal Preview, Enricher Dedup/Threshold/Singular, Critic Hardening
  // 19a. Pure Bundesliga / 2. Bundesliga blocked under default PL,PD,SA,CL; UCL & PL-linked stories allowed
  assert.equal(isActiveLeagueStory('Bayern Munich host Werder Bremen in Bundesliga', 'Bayern prepare for Friday league action.'), false, 'Pure Bundesliga story must be dropped');
  assert.equal(isActiveLeagueStory('Schalke win 2. Bundesliga clash', 'Hamburger SV trail in 2. Bundesliga table.'), false, '2. Bundesliga story must be dropped');
  assert.equal(isActiveLeagueStory('Bayern Munich face Arsenal in Champions League', 'Huge UCL quarter-final clash.'), true, 'PL/UCL linked Bayern story must pass');
  assert.equal(isActiveLeagueStory('Real Madrid prepare for Champions League night', 'UCL return at the Bernabeu.'), true);

  // 19b. Max-1 hidden-signal PL preview cap per sync (routine previews suppressed)
  const previewStandings = [
    { position: 1, team: 'Arsenal', teamKey: 'arsenal', points: 39, playedGames: 16, goalDifference: 22 },
    { position: 2, team: 'Liverpool', teamKey: 'liverpool', points: 36, playedGames: 16, goalDifference: 18 },
    { position: 3, team: 'Chelsea', teamKey: 'chelsea', points: 33, playedGames: 16, goalDifference: 14 },
    { position: 4, team: 'Aston Villa', teamKey: 'aston villa', points: 31, playedGames: 16, goalDifference: 10 },
    { position: 10, team: 'Fulham', teamKey: 'fulham', points: 21, playedGames: 16, goalDifference: 0 },
    { position: 11, team: 'Brentford', teamKey: 'brentford', points: 20, playedGames: 16, goalDifference: -1 },
  ];
  const prevCands = buildPlFixturePreviewCandidates({
    upcomingPl: [
      { home: 'Arsenal', away: 'Liverpool', utcDate: new Date(plNow.getTime() + 20 * 3600000).toISOString() },
      { home: 'Chelsea', away: 'Aston Villa', utcDate: new Date(plNow.getTime() + 21 * 3600000).toISOString() },
      { home: 'Fulham', away: 'Brentford', utcDate: new Date(plNow.getTime() + 2 * 3600000).toISOString() },
    ],
    standingsTotal: previewStandings,
    now: plNow,
  });
  assert.equal(prevCands.length, 1, `Max-1 hidden-signal preview per sync expected, got ${prevCands.length}`);

  // 19c. Player Enricher: yc >= 4 threshold, per-batch player dedup, singular/plural assists, 3-word passport names
  assert.equal(shortDisplayPlayerName('Martin Zubimendi Ibanez', 'Zubimendi'), 'Martin Zubimendi');
  assert.equal(shortDisplayPlayerName('Virgil van Dijk', 'Van Dijk'), 'Virgil van Dijk');
  assert.equal(shortDisplayPlayerName('Gabriel dos Santos Magalhaes', 'Gabriel'), 'Gabriel');
  assert.equal(formatAssistsTi(1), '1 ንሸቶ እትኸውን ኩዕሶ');
  assert.equal(formatAssistsTi(2), '2 ንሸቶ ዝኾና ኮዓሳሱ');

  const lowYcFacts = buildEligiblePlayerFacts({
    id: 50, fullName: 'Martin Zubimendi Ibanez', displayName: 'Martin Zubimendi', webName: 'Zubimendi',
    team: 'Arsenal', teamCode: 'ARS', pos: 'MID', goals: 3, assists: 1, xg: 2.5, minutes: 1200, starts: 14, yellowCards: 3,
  });
  assert.equal(lowYcFacts.some((f) => f.factType === 'DISCIPLINE'), false, '3 yellow cards must NOT trigger DISCIPLINE enrichment (requires yc >= 4)');
  assert.equal(lowYcFacts.length, 0, 'Routine player without yc >= 4 or |g - xG| >= 3.0 must have 0 boilerplate enrichments');

  const highYcFacts = buildEligiblePlayerFacts({
    id: 50, fullName: 'Martin Zubimendi Ibanez', displayName: 'Martin Zubimendi', webName: 'Zubimendi',
    team: 'Arsenal', teamCode: 'ARS', pos: 'MID', goals: 3, assists: 1, xg: 2.5, minutes: 1200, starts: 14, yellowCards: 4,
  });
  assert.equal(highYcFacts.length, 1);
  assert.equal(highYcFacts[0].factType, 'DISCIPLINE');
  assert.ok(highYcFacts[0].ti.includes('ማርቲን ዙቢመንዲ') && !highYcFacts[0].ti.includes('ኢባነዝ'));

  const dedupKeys = new Set();
  const dedup1 = enrichRssArticleWithPlayerContext({
    enTitle: 'Bukayo Saka leads Arsenal', enBody: 'Bukayo Saka trained with Arsenal.', tiBody: 'ቡካዮ ሳካ ምስ ኣርሰናል ልምምድ ኣካይዱ።',
    players: [{ id: 7, fn: 'Bukayo Saka', n: 'Saka', t: 'ARS', p: 'MID', g: 11, a: 6, xg: 7.4, m: 1320, st: 15, yc: 4 }],
    enrichedPlayerKeys: dedupKeys, recentFactTypes: [], now: plNow,
  });
  const dedup2 = enrichRssArticleWithPlayerContext({
    enTitle: 'Bukayo Saka speaks to fans', enBody: 'Bukayo Saka thanked Arsenal supporters.', tiBody: 'ቡካዮ ሳካ ንደገፍቲ ኣርሰናል ኣመስጊኑ።',
    players: [{ id: 7, fn: 'Bukayo Saka', n: 'Saka', t: 'ARS', p: 'MID', g: 11, a: 6, xg: 7.4, m: 1320, st: 15, yc: 4 }],
    enrichedPlayerKeys: dedupKeys, recentFactTypes: [], now: plNow,
  });
  assert.equal(dedup1.enriched, true);
  assert.equal(dedup2.enriched, false, 'Same player must NOT be enriched twice in the same batch/day');
  assert.equal(dedup2.reason, 'player_already_enriched');

  // 19d. Normalizer & Critic hardening: mixed Ge'ez+Latin, .com strip, video filler, stadium, transfer lead, federation president, unbalanced quote, unmentioned entity hallucination
  assert.equal(checkMixedGeezLatinToken('ኣርሰናል ንቪየira ኣሰሊፋ።').mixed, true, 'Mixed Ge\'ez+Latin token ቪየira must trigger Critic');
  assert.equal(checkMixedGeezLatinToken('ኣልፍሬዶፐዱላ.com ከም ዝሓበሮ').mixed, false, 'Clean .com domain stripped by Stage 1 should not trigger mixed-script retry');
  assert.equal(
    normalizeTigrignaCanonical('ቪድዮ ሓበሬታ ከም ዘርኣዮ፡ ኣልፍሬዶፐዱላ.com ከም ዝሓበሮ ቀዳማይ ሚኒስተር ፈደረሽን ኣብ ስታድየም “ዓቢ ዓወት እዩ።').text,
    'ኣልፍሬዶ ፐዱላ ከም ዝሓበሮ ፕረዚደንት ፈደረሽን ኣብ ስታድዩም “ዓቢ ዓወት እዩ”።'
  );
  assert.equal(
    normalizeTigrignaCanonical('ዜና ምስግጋር ፕሪምየር ሊግ ሕጂ እዋን፡ ኣርሰናል ሓድሽ ተጻዋታይ ትደሊ ኣላ።').text,
    'ዜና ምስግጋር፡ ኣርሰናል ሓድሽ ተጻዋታይ ትደሊ ኣላ።'
  );
  assert.equal(
    checkUnmentionedEntityHallucination('Liverpool teenager Rio Ngumoha impressed in training.', 'ሪያድ ማሕረዝ ኣብ ልምምድ ሊቨርፑል ብሉጽ ብቕዓት ኣርእዩ።').hallucinated,
    true,
    'Hallucinated Riyad Mahrez on Rio Ngumoha story must be caught'
  );
  assert.equal(
    checkUnmentionedEntityHallucination('Bayern Munich and Arsenal are tracking the winger.', 'ማንቸስተር ሲቲ ንኣርሰናል ኣብ ምስግጋር ትወዳደር ኣላ።').hallucinated,
    true,
    'Hallucinated Manchester when source only mentions Bayern & Arsenal must be caught'
  );
  assert.equal(
    verifyTigrignaHardRules('Liverpool teenager Rio Ngumoha impressed in training.', 'ሪያድ ማሕረዝ ኣብ ልምምድ ሊቨርፑል ብሉጽ ብቕዓት ኣርእዩ።').entityHallucinated,
    true
  );
  assert.equal(
    verifyTigrignaHardRules('Arsenal sign midfielder Vieira.', 'ኣርሰናል ንቪየ ኣሰሊፋ።', { rawTi: 'ኣርሰናል ንቪየira ኣሰሊፋ።' }).mixedGeezLatin,
    true
  );

  console.log('ALL 17 Polishes + Live 39-Item Audit Fixes & 4-League Focus (PL,PD,SA,CL) tests PASSED (19/19).');

  // 20. Upgrades 1-6: Clustering + relatedSources, Story Badges ([ውዑይ]), ESPN JSON News, Favorite-Clubs HT/FT
  const {
    STORY_BADGE_MAP,
    classifyStoryBadge,
    fetchEspnSoccerNews,
    buildFavoriteClubMatchAlerts,
    resolveFavoriteClubs,
  } = require('./sports-feed');

  // 20a. Story badges (BREAKING -> [ውዑይ], NOT [ህጹጽ])
  assert.equal(STORY_BADGE_MAP.BREAKING, '[ውዑይ]');
  assert.deepEqual(classifyStoryBadge('Official: Arsenal announce new sporting director', ''), { storyTag: 'OFFICIAL', storyBadgeTi: '[ወግዓዊ]' });
  assert.deepEqual(classifyStoryBadge('Breaking: Chelsea sack manager after defeat', ''), { storyTag: 'BREAKING', storyBadgeTi: '[ውዑይ]' });
  assert.deepEqual(classifyStoryBadge('Bukayo Saka signs new contract extension with Arsenal', ''), { storyTag: 'CONTRACT', storyBadgeTi: '[ውዕል]' });
  assert.deepEqual(classifyStoryBadge('Real Madrid linked with Liverpool midfielder in transfer race', ''), { storyTag: 'RUMOR', storyBadgeTi: '[ወረ]' });
  assert.deepEqual(classifyStoryBadge('Erling Haaland ruled out with hamstring injury', ''), { storyTag: 'INJURY', storyBadgeTi: '[መጉዳእቲ]' });

  // 20b. Outlet priority order (BBC > ATH > GDN > SKY > ESPN > MARCA > FITA > others) & cross-source clustering with relatedSources
  assert.ok(getOutletPriority('BBC') > getOutletPriority('ATH'));
  assert.ok(getOutletPriority('ATH') > getOutletPriority('GDN'));
  assert.ok(getOutletPriority('GDN') > getOutletPriority('SKY'));
  assert.ok(getOutletPriority('SKY') > getOutletPriority('ESPN'));
  assert.ok(getOutletPriority('ESPN') > getOutletPriority('MARCA'));
  assert.ok(getOutletPriority('MARCA') > getOutletPriority('FITA'));
  assert.ok(getOutletPriority('FITA') > getOutletPriority('MAIL'));

  const clusterRes = dedupeNewsItemsWithinWindow([
    {
      articleId: 'mail_1',
      type: 'NEWS',
      tag: 'MAIL',
      src: 'Mail Online',
      url: 'https://www.dailymail.co.uk/sport/saka-contract',
      enTitle: 'Arsenal agree new contract deal with Bukayo Saka',
      enBody: 'Arsenal have agreed a new long-term contract deal with winger Bukayo Saka.',
      publishedAt: plNow,
    },
    {
      articleId: 'ath_1',
      type: 'NEWS',
      tag: 'ATH',
      src: 'The Athletic',
      url: 'https://www.nytimes.com/athletic/saka-contract',
      enTitle: 'Bukayo Saka agrees new Arsenal contract deal',
      enBody: 'Bukayo Saka has agreed a new Arsenal contract deal through 2030.',
      publishedAt: plNow,
    },
    {
      articleId: 'sky_1',
      type: 'NEWS',
      tag: 'SKY',
      src: 'Sky Sports',
      url: 'https://www.skysports.com/saka-contract',
      enTitle: 'Bukayo Saka set to sign new Arsenal contract deal',
      enBody: 'Sky Sports News understands Bukayo Saka has agreed a new Arsenal contract.',
      publishedAt: plNow,
    },
  ]);
  assert.equal(clusterRes.kept.length, 1, 'Clustered duplicates must collapse into 1 highest-priority story');
  assert.equal(clusterRes.kept[0].tag, 'ATH', 'The Athletic (ATH) must win over SKY and MAIL');
  assert.equal(clusterRes.kept[0].relatedSources.length, 2, 'SKY and MAIL must attach as relatedSources');
  assert.deepEqual(
    clusterRes.kept[0].relatedSources.map((r) => r.tag),
    ['SKY', 'MAIL']
  );

  // 20c. ESPN Public JSON News adapter
  const espnNewsItems = await fetchEspnSoccerNews({
    activeLeagues: ['PL'],
    now: plNow,
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      async json() {
        return {
          articles: [
            {
              headline: 'Arsenal midfielder Declan Rice targets Premier League title push',
              description: 'Arsenal midfielder Declan Rice spoke after training at London Colney about maintaining their Premier League lead through the winter schedule and Champions League knockout rounds.',
              published: plNow.toISOString(),
              links: { web: { href: 'https://www.espn.com/soccer/story/12345' } },
            },
          ],
        };
      },
    }),
  });
  assert.equal(espnNewsItems.length, 1);
  assert.equal(espnNewsItems[0].tag, 'ESPN');
  assert.equal(espnNewsItems[0].src, 'ESPN Soccer');

  // 20d. Favorite-Clubs HT & FT goal-minute posts (editorialPriority: 95, deduplicated per matchId:HT / matchId:FT)
  assert.equal(resolveFavoriteClubs('').keys.has('arsenal'), true);
  assert.equal(resolveFavoriteClubs('Real Madrid, Inter Milan').keys.has('real madrid'), true);
  const favAlerts = buildFavoriteClubMatchAlerts({
    now: plNow,
    activeLeagues: ['PL', 'PD', 'SA', 'CL'],
    sources: {
      espn: {
        data: {
          halftimeMatches: [
            {
              id: '9001',
              comp: 'PL',
              compName: 'Premier League',
              status: 'PAUSED',
              utcDate: plNow.toISOString(),
              home: 'Arsenal',
              away: 'Manchester City',
              homeScore: 1,
              awayScore: 1,
              events: [
                { kind: 'G', min: 23, player: 'Bukayo Saka', team: 'h' },
                { kind: 'G', min: 41, player: 'Erling Haaland', team: 'a', pen: true },
              ],
            },
          ],
          matches: [
            {
              id: '9002',
              comp: 'PD',
              compName: 'La Liga',
              utcDate: new Date(plNow.getTime() - 20 * 60000).toISOString(),
              home: 'Real Madrid',
              away: 'Sevilla',
              homeScore: 2,
              awayScore: 1,
              events: [
                { kind: 'G', min: 14, player: 'Kylian Mbappe', team: 'h' },
                { kind: 'G', min: 67, player: 'Vinicius Junior', team: 'h', pen: true },
              ],
            },
            {
              id: '9003',
              comp: 'PL',
              compName: 'Premier League',
              utcDate: new Date(plNow.getTime() - 20 * 60000).toISOString(),
              home: 'Everton',
              away: 'Fulham',
              homeScore: 1,
              awayScore: 0,
              events: [],
            },
          ],
        },
      },
    },
  });
  assert.equal(favAlerts.length, 2, 'Only favorite-club HT and FT matches should emit alerts (non-favorite Everton vs Fulham skipped)');
  const htAlert = favAlerts.find((a) => a.formula === 'FAV_CLUB_HT');
  const ftAlert = favAlerts.find((a) => a.formula === 'FAV_CLUB_FT');
  assert.ok(htAlert && htAlert.articleId === 'fav_ht_9001' && htAlert.editorialPriority === 95 && htAlert.storyBadgeTi === '[ዕረፍቲ]');
  assert.ok(htAlert.tiBody.includes('1ብ1') && htAlert.tiBody.includes("23'") && htAlert.tiBody.includes("41'") && htAlert.tiBody.includes('(P)'), `HT alert formatting: ${htAlert.tiBody}`);
  assert.ok(ftAlert && ftAlert.articleId === 'fav_ft_9002' && ftAlert.editorialPriority === 95 && ftAlert.storyBadgeTi === '[ውጽኢት]');
  assert.ok(ftAlert.tiBody.includes('2ብ1') && ftAlert.tiBody.includes("14'") && ftAlert.tiBody.includes("67'"), `FT alert formatting: ${ftAlert.tiBody}`);

  console.log('ALL Reliability, News Sources, Clustering, Story Badges ([ውዑይ]) & Fav-Club HT/FT tests PASSED (20/20).');

  // 21. Source Variety Cap (36), Feed Diagnostics, Double Ge'ez Punctuation Collapse, Shadow Eval Mode & Model A/B Harness
  const {
    MAX_NEWS_PER_SOURCE_PER_RUN,
    loadConfiguredFeedsWithMeta,
    createFeedDiagnostics,
    formatFeedDiagnosticsLog,
  } = require('./sports-feed');
  const { formatTelegramPostHtml } = require('./telegram-publisher');
  const compareHarness = require('../scripts/compare-models-firestore');

  assert.equal(MAX_NEW_ARTICLES_PER_RUN, 36);
  assert.equal(MAX_NEWS_PER_SOURCE_PER_RUN, 3);
  assert.equal(loadConfiguredFeedsWithMeta(DEFAULT_OPML_PATH).source, 'opml');
  assert.equal(loadConfiguredFeedsWithMeta('/nonexistent/missing.opml').source, 'default_fallback');

  // 21a. Double Ge'ez punctuation collapse across sanitizer, normalizer, and Telegram formatter
  assert.equal(sanitizeTigrignaOutput('ኣርሰናል ንቸልሲ 2ብ1 ስዒራታ።፡'), 'ኣርሰናል ንቸልሲ 2ብ1 ስዒራታ።');
  assert.equal(sanitizeTigrignaOutput('ወግዓዊ፡፡ ኣርሰናል ሓድሽ ተጻዋታይ ፈሪማ፡።'), 'ወግዓዊ፡ ኣርሰናል ሓድሽ ተጻዋታይ ፈሪማ።');
  assert.equal(ensureGeezSentenceEnd('ኣርሰናል ዓወት ኣመዝጊባ፡'), 'ኣርሰናል ዓወት ኣመዝጊባ።');
  const tgDoublePunct = formatTelegramPostHtml({
    type: 'NEWS',
    tag: 'BBC',
    url: 'https://bbc.co.uk/sport/1',
    tiBody: 'ወግዓዊ፡፡ ኣርሰናል 2ብ1 ተዓዊታ።፡',
  });
  assert.ok(!tgDoublePunct.includes('፡፡') && !tgDoublePunct.includes('።፡') && tgDoublePunct.includes('<b>ወግዓዊ፡</b> ኣርሰናል 2ብ1 ተዓዊታ።'));

  // 21b. Feed diagnostics tracks per-source fetched->kept and rejection reasons
  const diag = createFeedDiagnostics('opml');
  const diagXml = `<rss><channel>
    <item>
      <title>Arsenal confirm Bukayo Saka return for Premier League clash</title>
      <link>https://bbc.co.uk/sport/saka-return-1</link>
      <pubDate>${plNow.toUTCString()}</pubDate>
      <description>Arsenal winger Bukayo Saka has returned to full training ahead of Saturday's Premier League clash against Chelsea at the Emirates Stadium, giving Mikel Arteta a major boost.</description>
    </item>
    <item>
      <title>MLS preview: Inter Miami face Columbus Crew</title>
      <link>https://bbc.co.uk/sport/mls-1</link>
      <pubDate>${plNow.toUTCString()}</pubDate>
      <description>Inter Miami prepare to face Columbus Crew in Major League Soccer Eastern Conference action this weekend with Lionel Messi expected to start.</description>
    </item>
    <item>
      <title>Transfer teaser</title>
      <link>https://bbc.co.uk/sport/trunc-1</link>
      <pubDate>${plNow.toUTCString()}</pubDate>
      <description>Arsenal are reportedly interested in […]</description>
    </item>
  </channel></rss>`;
  const diagParsed = parseRssXml(diagXml, { tag: 'BBC', sourceName: 'BBC Sport', url: 'https://bbc.co.uk/rss' }, { now: plNow, diagnostics: diag });
  assert.equal(diagParsed.length, 1);
  assert.equal(diag.perSource.BBC.fetched, 3);
  assert.equal(diag.rejections.non_european_league, 1);
  assert.equal(diag.rejections.truncated_excerpt, 1);
  const diagLog = formatFeedDiagnosticsLog(diag);
  assert.ok(diagLog.includes('config=opml') && diagLog.includes('BBC:3->0') && diagLog.includes('non_european_league=1'));

  // 21c. Shadow eval mode writes ONLY to eval_articles and leaves articles & scoreboard untouched
  const evalCollections = new Map();
  const getEvalCol = (n) => {
    if (!evalCollections.has(n)) evalCollections.set(n, new Map());
    return evalCollections.get(n);
  };
  const evalMockDb = {
    collection: () => ({
      doc: () => ({
        collection: (sub) => {
          const m = getEvalCol(sub);
          return {
            doc: (id) => ({
              async get() {
                const d = m.get(id);
                return { exists: d !== undefined, data: () => d };
              },
              async set(payload, opts) {
                const prev = opts && opts.merge ? m.get(id) || {} : {};
                m.set(id, { ...prev, ...payload });
              },
            }),
          };
        },
      }),
    }),
  };
  const evalRes = await runSportsFeedSync({
    db: evalMockDb,
    env: { LLM_MODEL_TAG: 'gemini-2.5-flash' },
    feeds: [{ id: 'bbc', tag: 'BBC', sourceName: 'BBC Sport', url: 'https://bbc.co.uk/rss', footballOnly: false }],
    activeLeagues: ['PL'],
    evalMode: true,
    articlesCollection: 'eval_articles',
    now: plNow,
    fetchImpl: async (u) => {
      if (String(u).includes('bbc.co.uk/rss')) {
        return { ok: true, status: 200, async text() { return diagXml; } };
      }
      return { ok: false, status: 404, async text() { return ''; }, async json() { return {}; } };
    },
    callUpstream: async () => ({
      model: 'gemini-2.5-flash',
      reply: 'ተጻዋታይ ኣርሰናል ቡካዮ ሳካ ቅድሚ ጸወታ ቸልሲ ናብ ምሉእ ልምምድ ተመሊሱ ኣሎ።',
    }),
    logger: { info() {}, warn() {}, error() {} },
  });
  assert.equal(evalRes.evalMode, true);
  assert.equal(evalRes.articlesCollection, 'eval_articles');
  assert.equal(getEvalCol('eval_articles').size, 1, 'Shadow eval must write to eval_articles');
  assert.equal(getEvalCol('articles').size, 0, 'Shadow eval must NEVER write to production articles');
  assert.equal(getEvalCol('scoreboard').size, 0, 'Shadow eval must NEVER overwrite production scoreboard');

  // 21d. Firestore A/B Model Comparison Harness (metrics table + blind sample pairs)
  const sampleArts = [
    {
      id: 'same_1',
      modelTag: 'full100_sft_v5',
      translationStatus: 'done',
      tag: 'BBC',
      enTitle: 'Bukayo Saka returns to Arsenal training',
      enBody: 'Bukayo Saka returned to Arsenal training ahead of Chelsea match.',
      tiBody: 'ቡካዮ ሳካ ቅድሚ ጸወታ ቸልሲ ናብ ልምምድ ኣርሰናል ተመሊሱ።',
      retryCount: 0,
      criticRepairs: ['entity_variant_normalized'],
      humanEdited: false,
    },
    {
      id: 'same_1',
      modelTag: 'gemini-2.5-flash',
      translationStatus: 'done',
      tag: 'BBC',
      enTitle: 'Bukayo Saka returns to Arsenal training',
      enBody: 'Bukayo Saka returned to Arsenal training ahead of Chelsea match.',
      tiBody: 'ቡካዮ ሳካ ቅድሚ ጸወታ ቸልሲ ናብ ልምምድ ኣርሰናል ተመሊሱ ኣሎ።',
      retryCount: 1,
      criticRepairs: ['amharic_marker'],
      humanEdited: true,
    },
  ];
  const abMetrics = compareHarness.computeModelMetrics(sampleArts, [{ articleId: 'same_1', modelTag: 'gemini-2.5-flash' }]);
  assert.equal(abMetrics.length, 2);
  const gemRow = abMetrics.find((r) => r.modelTag === 'gemini-2.5-flash');
  assert.equal(gemRow.retryRatePct, 100);
  assert.equal(gemRow.editDpoRatePct, 100);
  assert.equal(gemRow.repairBreakdown.amharic, 1);
  const abPairs = compareHarness.findSamplePairs(sampleArts, { limit: 15 });
  assert.equal(abPairs.length, 1);
  assert.equal(abPairs[0].matchReason, 'exact_article_id');
  assert.ok(compareHarness.formatMetricsTable(abMetrics).includes('full100_sft_v5'));
  assert.ok(compareHarness.formatBlindSamplePairs(abPairs).includes('BLIND ANSWER KEY'));

  // 21e. Whole-brief (single-call) translation mode for shadow eval (1 call vs sentence-by-sentence, no glossary header)
  let wholeCalls = 0;
  let capturedWholeUserPrompt = '';
  const wholeRes = await translateWireItem(
    {
      type: 'NEWS',
      enTitle: 'Arsenal sign Declan Rice',
      inlineLead: 'Arsenal sign Declan Rice',
      summaryLines: [
        'Arsenal have signed Declan Rice from West Ham.',
        'The midfielder agreed a five-year contract at the Emirates.',
      ],
    },
    {
      completionsUrl: 'https://mock.local/v1/chat/completions',
      apiKey: 'k',
      modelTag: 'full100_sft_v5',
      timeoutMs: 5000,
      wholeArticleMode: true,
      callUpstream: async ({ payload }) => {
        wholeCalls++;
        capturedWholeUserPrompt = payload.messages[1].content;
        return {
          model: 'full100_sft_v5',
          reply: 'ኣርሰናል ንደክላን ራይስ ካብ ዌስት ሃም ኣፈሪማ። እዚ ተጻዋታይ ማእከል ሜዳ ናይ ሓሙሽተ ዓመት ውዕል ተሰማሚዑ ኣሎ።',
        };
      },
    }
  );
  assert.equal(wholeCalls, 1, 'wholeArticleMode must translate multi-sentence NEWS in a single upstream call');
  assert.equal(wholeRes.translationMode, 'whole_brief');
  assert.equal(capturedWholeUserPrompt.includes('Glossary'), false, 'wholeArticleMode must NOT inject an untrained glossary header');

  console.log('ALL Source Variety, Feed Diagnostics, Double Punctuation, Shadow Eval & Model A/B Harness tests PASSED (21/21).');

  // 22. API-Football secondary adapter, Expanded Angle Cascade, Anti-Repetition & 3-Block NLG Variants
  const {
    createApiFootballBudget,
    fetchApiFootballH2H,
    normalizeH2HFixtures,
    normalizeFixtureDetails,
    clearApiFootballMemoryCache,
  } = require('./api-football');
  const {
    classifyExpandedAngle,
    selectWithEditorialAntiRepetition,
    buildExpandedStructuredStory,
  } = require('./story-angle-engine');

  clearApiFootballMemoryCache();
  // 22a. Graceful no-key fallback & per-sync call budget
  const noKeyH2H = await fetchApiFootballH2H(42, 49, 10, { env: {} });
  assert.equal(noKeyH2H.total, 0);
  const budgetCap = createApiFootballBudget(2);
  budgetCap.recordCall('50');
  budgetCap.recordCall('49');
  assert.equal(budgetCap.canCall(), false, 'Hard per-sync call budget must stop further calls');

  // 22b. H2H & Fixture details normalization
  const normH2H = normalizeH2HFixtures(
    [
      { fixture: { date: '2026-05-01T15:00:00Z' }, teams: { home: { id: 42 }, away: { id: 49 } }, goals: { home: 1, away: 2 } },
      { fixture: { date: '2025-11-01T15:00:00Z' }, teams: { home: { id: 49 }, away: { id: 42 } }, goals: { home: 1, away: 1 } },
      { fixture: { date: '2020-02-01T15:00:00Z' }, teams: { home: { id: 42 }, away: { id: 49 } }, goals: { home: 2, away: 0 } },
    ],
    42,
    49
  );
  assert.equal(normH2H.total, 3);
  assert.equal(normH2H.winlessStreak, 2);
  assert.equal(normH2H.lastMeetingScore, '1-2');

  const normDet = normalizeFixtureDetails({
    events: [
      { time: { elapsed: 70 }, type: 'subst', team: { name: 'Arsenal' }, player: { name: 'Kai Havertz' }, assist: { name: 'Leandro Trossard' } },
      { time: { elapsed: 88 }, type: 'Goal', detail: 'Normal Goal', team: { name: 'Arsenal' }, player: { name: 'Leandro Trossard' } },
      { time: { elapsed: 64 }, type: 'Goal', detail: 'Missed Penalty', team: { name: 'Chelsea' }, player: { name: 'Cole Palmer' } },
    ],
    statistics: [
      { statistics: [{ type: 'Ball Possession', value: '58%' }, { type: 'Total Shots', value: 14 }, { type: 'Shots on Goal', value: 6 }] },
      { statistics: [{ type: 'Ball Possession', value: '42%' }, { type: 'Total Shots', value: 9 }, { type: 'Shots on Goal', value: 3 }] },
    ],
    lineups: [{ team: { name: 'Arsenal' }, formation: '4-3-3', startXI: [{ player: { name: 'David Raya' } }] }],
  });
  assert.equal(normDet.events[1].isSubGoal, true);
  assert.equal(normDet.events[2].missedPen, true);
  assert.deepEqual(normDet.stats.poss, [58, 42]);

  // 22c. Dull mid-table suppression
  assert.equal(
    classifyExpandedAngle({ phase: 'post', home: 'Fulham', away: 'Bournemouth', homePos: 11, awayPos: 12, homeScore: 1, awayScore: 0, events: [] }),
    null,
    'Dull mid-table match with no triggered angle must return null'
  );

  // 22d. Build 6 varied structured stories + verify zero ::, url:'', digit parity, and factBrief schema
  const samplePayloads = [
    {
      phase: 'pre', competition: 'PL', home: 'Everton', away: 'Liverpool', homePos: 14, awayPos: 2,
      h2h: { total: 10, winlessStreak: 7, yearsSinceLastWin: 5, lastMeetingScore: '0-2' },
      consequenceSummary: 'Everton seek first derby win in 5 years',
    },
    {
      phase: 'pre', competition: 'CL', home: 'Real Madrid', away: 'Arsenal', homePos: 5, awayPos: 2,
      injuries: [{ player: 'Bukayo Saka', team: 'Arsenal', type: 'Missing Fixture', isKeyPlayer: true }],
      keyPlayer: 'Bukayo Saka', keyTeam: 'Arsenal', opponent: 'Real Madrid',
      consequenceSummary: 'Arsenal forced to adjust right-wing lineup',
    },
    {
      phase: 'post', competition: 'PL', home: 'Arsenal', away: 'Chelsea', homeScore: 2, awayScore: 1,
      events: [{ min: 82, type: 'Goal', player: 'Leandro Trossard', team: 'Arsenal', isSubGoal: true }],
      keyPlayer: 'Leandro Trossard', keyTeam: 'Arsenal', keyMinute: 82,
      consequenceSummary: 'Arsenal move 3 points clear at the top',
    },
    {
      phase: 'post', competition: 'SA', home: 'Inter Milan', away: 'AC Milan', homeScore: 1, awayScore: 1,
      events: [{ min: 74, type: 'Goal', detail: 'Missed Penalty', player: 'Lautaro Martinez', team: 'Inter Milan', missedPen: true }],
      keyPlayer: 'Lautaro Martinez', keyTeam: 'Inter Milan', keyMinute: 74,
      consequenceSummary: 'Inter drop two points in Serie A title race',
    },
    {
      phase: 'table', competition: 'PD', home: 'Valencia', away: 'Real Betis', homeScore: 2, awayScore: 0,
      droughtBrokenGames: 8, keyTeam: 'Valencia', opponent: 'Real Betis',
      consequenceSummary: 'Valencia end 8-match winless run',
    },
    {
      phase: 'post', competition: 'PL', home: 'Liverpool', away: 'Manchester City', homeScore: 2, awayScore: 1,
      events: [{ min: 89, type: 'Goal', player: 'Mohamed Salah', team: 'Liverpool' }],
      keyPlayer: 'Mohamed Salah', keyTeam: 'Liverpool', keyMinute: 89,
      consequenceSummary: 'Liverpool claim late 3 points in title race',
    },
  ];

  const builtSamples = samplePayloads.map((p, idx) => buildExpandedStructuredStory(p, { seedKey: `sample_${idx}` }));
  assert.equal(builtSamples.length, 6);
  for (const st of builtSamples) {
    assert.ok(st && st.tiBody && st.tiBody.length > 40, `Rendered Tigrigna body missing for ${st?.angle}`);
    assert.equal(st.url, '', 'Structured NLG story must have empty url');
    assert.ok(!st.tiBody.includes('፡፡'), `Double Ge'ez colon found in ${st.angle}: ${st.tiBody}`);
    assert.ok(st.factBrief && st.factBrief.angle === st.angle && Array.isArray(st.factBrief.teams), 'Valid factBrief schema required');
  }

  // Anti-repetition rotation via editorial_state
  const rotated = selectWithEditorialAntiRepetition(builtSamples, {
    lastAngles: ['LATE_DAGGER_WINNER'],
    lastSkeletonIds: [builtSamples[5].skeletonId],
    publishedDeltaHashes: [builtSamples[0].deltaHash],
  }, { maxStories: 5 });
  assert.ok(!rotated.some((x) => x.deltaHash === builtSamples[0].deltaHash), 'Published delta hash must be excluded');
  assert.ok(rotated.length === 5);

  console.log('ALL API-Football, Expanded Angle Cascade, Anti-Repetition & 3-Block NLG tests PASSED (22/22).');

  // 23. Cycling RSS feeds, gear/deal filter, cycling prior-drift guard & factBrief.affectedTeam
  const { isCyclingGearOrPromoNoise } = require('./sports-feed');
  const { checkCyclingPriorDrift } = require('./entities-normalizer');

  // 23a. Gear/deal/promo filter drops noise and keeps real road/WorldTour news
  assert.equal(isCyclingGearOrPromoNoise('Best road bikes 2026: Buying guide', 'We tested 12 carbon road bikes for our annual review and Black Friday deals.').reject, true);
  assert.equal(isCyclingGearOrPromoNoise('Sponsored: Save 30% on cycling bibs', 'Check out our affiliate discount link for winter cycling gear.').reject, true);
  assert.equal(
    isCyclingGearOrPromoNoise(
      'Tadej Pogacar wins Stage 14 of the Tour de France by 38 seconds',
      'Tadej Pogacar attacked with 4.5 km remaining on Stage 14 to extend his UCI WorldTour GC lead by 38 seconds over Jonas Vingegaard.'
    ).reject,
    false
  );

  // 23b. parseRssXml tags cycling items with sport:'cycling' and tag:'CYC' while dropping gear/promo noise
  const cycXml = `<?xml version="1.0"?><rss version="2.0"><channel>
    <item>
      <title>Tadej Pogacar extends GC lead on Stage 14 after 182 km mountain test</title>
      <link>https://www.cyclingnews.com/news/pogacar-stage-14-gc</link>
      <pubDate>${plNow.toUTCString()}</pubDate>
      <description>Tadej Pogacar attacked inside the final 5 km of the 182 km Stage 14 mountain finish to gain 38 seconds in the UCI WorldTour general classification.</description>
    </item>
    <item>
      <title>Best cycling computers 2026: Buying guide and Black Friday deals</title>
      <link>https://www.cyclingnews.com/features/best-cycling-computers</link>
      <pubDate>${plNow.toUTCString()}</pubDate>
      <description>Our review team tested the top GPS bike computers with affiliate discount deals for riders.</description>
    </item>
    <item>
      <title>Remco Evenepoel targets 32 km individual time trial at UCI World Championships</title>
      <link>https://www.cyclingweekly.com/news/evenepoel-itt-worlds</link>
      <pubDate>${plNow.toUTCString()}</pubDate>
      <description>Remco Evenepoel confirmed his preparation for the 32 km UCI World Championships individual time trial after completing altitude training in Spain.</description>
    </item>
    <item>
      <title>2026 UCI WorldTour Spring Classics calendar confirmed by Velowire</title>
      <link>https://www.velowire.com/news/spring-classics-2026</link>
      <pubDate>${plNow.toUTCString()}</pubDate>
      <description>The 2026 UCI WorldTour Spring Classics schedule opens with the 256 km Tour of Flanders and 259 km Paris-Roubaix across April.</description>
    </item>
  </channel></rss>`;
  const cycParsed = parseRssXml(cycXml, { tag: 'CYC', sport: 'cycling', sourceName: 'Cyclingnews', url: 'https://www.cyclingnews.com/feeds.xml' }, { now: plNow });
  assert.equal(cycParsed.length, 3, 'Cycling RSS parser must keep 3 road news items and drop 1 gear/deal item');
  assert.ok(cycParsed.every((x) => x.sport === 'cycling' && x.tag === 'CYC'));

  // 23c. Cycling anti-override prior-drift guard
  const driftCyc = checkCyclingPriorDrift(
    'Tadej Pogacar wins Stage 14 by 38 seconds in the Tour de France.',
    'ቢንያም ግርማይ ኣብ መድረኽ 14 ብ38 ካልኢት ተዓዊቱ።'
  );
  assert.equal(driftCyc.drifted, true);
  assert.ok(driftCyc.matchedTokens.includes('ቢንያም ግርማይ'));
  const cleanCyc = checkCyclingPriorDrift(
    'Tadej Pogacar wins Stage 14 by 38 seconds in the Tour de France.',
    'ታደይ ፖጋቻር ኣብ መድረኽ 14 ብ38 ካልኢት ተዓዊቱ።'
  );
  assert.equal(cleanCyc.drifted, false);

  // 23d. factBrief.affectedTeam on KEY_ABSENCE_SHOCK preserves teams ordering
  const keyAbsSample = builtSamples.find((s) => s.angle === 'KEY_ABSENCE_SHOCK');
  assert.ok(keyAbsSample && keyAbsSample.factBrief.affectedTeam === 'Arsenal', 'factBrief.affectedTeam must be explicitly Arsenal');
  assert.deepEqual(keyAbsSample.factBrief.teams, ['Real Madrid', 'Arsenal'], 'factBrief.teams must preserve [home, away] ordering');

  console.log('ALL Cycling RSS, Gear/Deal Filter, Prior-Drift Guard & factBrief.affectedTeam tests PASSED (23/23).');

  // 24. Multi-Angle Blending, Season-Extremes Tracker, Format Jitter & Hybrid Verifier Fallback
  const {
    createSeasonExtremesState,
    verifyFactBriefTigrigna,
    renderStructuredStoryHybrid,
  } = require('./story-angle-engine');

  // 24a. Multi-angle scoring & blending (LATE_DAGGER_WINNER + DROUGHT_BROKEN on same match)
  const multiAngleCard = buildExpandedStructuredStory(
    {
      phase: 'post',
      competition: 'PL',
      home: 'Everton',
      away: 'Chelsea',
      homeScore: 2,
      awayScore: 1,
      events: [{ min: 89, type: 'Goal', player: 'Dominic Calvert-Lewin', team: 'Everton' }],
      keyPlayer: 'Dominic Calvert-Lewin',
      keyTeam: 'Everton',
      keyMinute: 89,
      droughtBrokenGames: 7,
      format: 'ANALYTICAL_3S',
      consequenceSummary: 'Everton end 7-match winless streak with late winner',
    },
    { seedKey: 'multi_blend_1', dryRun: true }
  );
  assert.equal(multiAngleCard.primaryAngle, 'LATE_DAGGER_WINNER');
  assert.equal(multiAngleCard.secondaryAngle, 'DROUGHT_BROKEN');
  assert.ok(multiAngleCard.tiBody.includes('7') && multiAngleCard.tiBody.includes('89') && !multiAngleCard.tiBody.includes('፡፡'));

  // 24b. Season-extremes tracker detecting a new lowestWinningPossession record (31%)
  const extremes = createSeasonExtremesState();
  const seasonRecCard = buildExpandedStructuredStory(
    {
      phase: 'post',
      competition: 'PL',
      home: 'Nottingham Forest',
      away: 'Liverpool',
      homeScore: 1,
      awayScore: 0,
      stats: { poss: [31, 69], shots: [6, 19] },
      keyTeam: 'Nottingham Forest',
      consequenceSummary: 'Forest win with 31% possession',
    },
    { seasonExtremesState: extremes, seedKey: 'season_rec_1', dryRun: true }
  );
  assert.equal(seasonRecCard.primaryAngle, 'SMASH_AND_GRAB');
  assert.ok(seasonRecCard.seasonRecord && seasonRecCard.seasonRecord.metric === 'lowestWinningPossession' && seasonRecCard.seasonRecord.value === 31);
  assert.ok(seasonRecCard.tiBody.includes('31%') && seasonRecCard.tiBody.includes('1ብ0') && !seasonRecCard.tiBody.includes('፡፡'));

  // 24c. Format jitter: FLASH_2S & STAT_BRIEF
  const flashCard = buildExpandedStructuredStory(
    {
      phase: 'post',
      competition: 'PL',
      home: 'Liverpool',
      away: 'Manchester City',
      homeScore: 2,
      awayScore: 1,
      events: [{ min: 89, type: 'Goal', player: 'Mohamed Salah', team: 'Liverpool' }],
      keyPlayer: 'Mohamed Salah',
      keyTeam: 'Liverpool',
      keyMinute: 89,
      consequenceSummary: 'Liverpool claim late 3 points',
    },
    { seedKey: 'flash_1', dryRun: true }
  );
  assert.equal(flashCard.format, 'FLASH_2S');
  assert.ok(flashCard.tiBody.includes('89') && flashCard.tiBody.includes('2ብ1') && !flashCard.tiBody.includes('፡፡'));

  const statBriefCard = buildExpandedStructuredStory(
    {
      phase: 'pre',
      competition: 'PL',
      home: 'Everton',
      away: 'Liverpool',
      h2h: { total: 10, winlessStreak: 7, yearsSinceLastWin: 5, lastMeetingScore: '0-2' },
      consequenceSummary: 'Everton seek first derby win in 5 years',
    },
    { seedKey: 'stat_brief_1', dryRun: true }
  );
  assert.equal(statBriefCard.format, 'STAT_BRIEF');
  assert.ok(statBriefCard.tiBody.includes('•') && !statBriefCard.tiBody.includes('፡፡'));

  // 24d. Hybrid verifier: default $0 GPU template, clean mock LLM pass, and dirty mock LLM fallback
  const defaultHybrid = await renderStructuredStoryHybrid(flashCard.factBrief, { fallbackTemplate: flashCard.tiBody });
  assert.equal(defaultHybrid.renderSource, 'template');

  const cleanHybrid = await renderStructuredStoryHybrid(flashCard.factBrief, {
    fallbackTemplate: flashCard.tiBody,
    llmGenerator: async () => flashCard.tiBody,
  });
  assert.equal(cleanHybrid.renderSource, 'llm');
  assert.equal(cleanHybrid.verifierFailures.length, 0);

  const badHybrid = await renderStructuredStoryHybrid(flashCard.factBrief, {
    fallbackTemplate: flashCard.tiBody,
    llmGenerator: async () => 'ሊቨርፑል ንማንቸስተር ሲቲ 3ብ0 ስዒራ፡፡ ዓቢ ዓወት ኣመዝጊባ።', // flipped score, dropped min 89, leaked ::
  });
  assert.equal(badHybrid.renderSource, 'template_fallback');
  assert.equal(badHybrid.text, flashCard.tiBody);
  assert.ok(badHybrid.verifierFailures.includes('double_geez_colon'));
  assert.ok(badHybrid.verifierFailures.includes('score_mismatch:2-1'));
  assert.ok(badHybrid.verifierFailures.includes('minute_missing:89'));

  console.log('ALL Multi-Angle Blending, Season-Extremes, Format Jitter & Hybrid Verifier tests PASSED (24/24).');

  // 25. Hard Women's Football block, Celebrity fluff block & Athletics (ATHL) RSS + gear filter
  const { isWomensFootballNoise, isCelebrityFluff, isAthleticsGearOrPromoNoise } = require('./sports-feed');
  assert.equal(isWomensFootballNoise('Chelsea Women beat Arsenal in Barclays WSL', 'WSL title race heats up'), true);
  assert.equal(isWomensFootballNoise('Arsenal beat Chelsea 2-1 in Premier League', 'Bukayo Saka scored late'), false);
  assert.equal(isCelebrityFluff('Hollywood actor reveals football fandom at Dune Part Two premiere', 'Red carpet interview'), true);
  assert.equal(isAthleticsGearOrPromoNoise('Best running shoes 2026: Buying guide & Black Friday deals', 'Our shoe review team tested 10 carbon shoes.').reject, true);

  const athlXml = `<?xml version="1.0"?><rss version="2.0"><channel>
    <item>
      <title>Jakob Ingebrigtsen clocks 3:27.14 in 1500m Diamond League victory</title>
      <link>https://www.bbc.co.uk/sport/athletics/ingebrigtsen-1500m</link>
      <pubDate>${plNow.toUTCString()}</pubDate>
      <description>Norway's Jakob Ingebrigtsen ran a blistering 3:27.14 to win the men's 1500m at the Diamond League meeting in Oslo ahead of the World Championships.</description>
    </item>
    <item>
      <title>Best running shoes 2026: Shoe review and buying guide</title>
      <link>https://athleticsweekly.com/best-running-shoes-2026</link>
      <pubDate>${plNow.toUTCString()}</pubDate>
      <description>Our shoe review team tested the latest carbon-plated marathon shoes with affiliate discount deals.</description>
    </item>
  </channel></rss>`;
  const athlParsed = parseRssXml(athlXml, { tag: 'ATHL', sport: 'athletics', sourceName: 'BBC Sport Athletics', url: 'https://feeds.bbci.co.uk/sport/athletics/rss.xml' }, { now: plNow });
  assert.equal(athlParsed.length, 1, 'Athletics parser must keep 1 track news item and drop 1 shoe-review promo');
  assert.equal(athlParsed[0].sport, 'athletics');
  assert.equal(athlParsed[0].tag, 'ATHL');
  console.log('ALL Hard Women\'s Football Block, Celebrity Filter & Athletics (ATHL) RSS tests PASSED (25/25).');

  // 26. 100% Tigrigna club names check across PL, La Liga & Serie A clubs (zero raw English fallback)
  const mustBeTiClubs = [
    'Deportivo', 'Alavés', 'Deportivo Alavés', 'Elche', 'Getafe', 'Levante', 'Celta', 'Celta Vigo',
    'Rayo Vallecano', 'Málaga', 'Osasuna', 'Mallorca', 'Girona', 'Espanyol', 'Las Palmas', 'Leganés',
    'Valladolid', 'Valencia', 'Sevilla', 'Real Betis', 'Athletic Club', 'Oviedo',
    'Genoa', 'Udinese', 'Venezia FC', 'Venezia', 'Monza', 'Torino', 'Cagliari', 'Como 1907', 'Como',
    'Empoli', 'Lecce', 'Parma', 'Hellas Verona', 'Sassuolo', 'Pisa', 'Cremonese', 'Spezia', 'Salernitana', 'Frosinone',
    'Sunderland', 'Ipswich Town', 'Leicester', 'Southampton', 'Leeds', 'Burnley', 'Sheffield United',
    'Bournemouth', 'Brentford', 'Fulham', 'Wolves', 'West Ham', 'Nottingham Forest', 'Newcastle', 'Aston Villa',
  ];
  for (const club of mustBeTiClubs) {
    const out = trClubTi(club);
    assert.ok(/[\u1200-\u135A]/.test(out) && !/[A-Za-z]/.test(out), `Club "${club}" must render strictly in Tigrigna, got "${out}"`);
  }
  console.log(`ALL 100% Tigrigna Club Name checks PASSED (${mustBeTiClubs.length}/${mustBeTiClubs.length} clubs, 0 English fallback).`);

  // 27. Google News cleanup, Anti-Politics filter & Horn of Africa Priority Boost
  const { isPoliticalNoise, isHornPriorityMatch, cleanGoogleNewsTitle } = require('./sports-feed');
  assert.equal(cleanGoogleNewsTitle('Biniam Girmay wins sprint finish - Cyclingnews'), 'Biniam Girmay wins sprint finish');
  assert.equal(isPoliticalNoise('Abiy Ahmed warns Eritrea in parliament', 'Diplomatic tension'), true);
  assert.equal(isHornPriorityMatch('NSN Cycling Team announces roster with Biniam Girmay', ''), true);
  assert.equal(isHornPriorityMatch('Movistar Team confirms Natnael Tesfatsion for Giro', ''), true);
  assert.equal(isHornPriorityMatch('Dawit Seare and Yomif Kejelcha set for 5000m clash', ''), true);

  const gnewsXml = `<?xml version="1.0"?><rss version="2.0"><channel>
    <item>
      <title>Biniam Girmay leads NSN Cycling Team sprint train - Cyclingnews</title>
      <link>https://news.google.com/rss/articles/biniam-nsn-1</link>
      <pubDate>${plNow.toUTCString()}</pubDate>
      <description>&lt;a href="https://cyclingnews.com"&gt;Cyclingnews&lt;/a&gt;</description>
    </item>
    <item>
      <title>Abiy Ahmed warns Eritrea in parliament - Reuters</title>
      <link>https://news.google.com/rss/articles/politics-1</link>
      <pubDate>${plNow.toUTCString()}</pubDate>
      <description>Political speech in parliament regarding Eritrea.</description>
    </item>
    <item>
      <title>Kaupo TIISLÄR - World Athletics</title>
      <link>https://worldathletics.org/athletes/estonia/kaupo-tiislar</link>
      <pubDate>${plNow.toUTCString()}</pubDate>
      <description>Profile</description>
    </item>
    <item>
      <title>TRIYANINGSIH - World Athletics</title>
      <link>https://news.google.com/rss/articles/profile-short</link>
      <pubDate>${plNow.toUTCString()}</pubDate>
      <description>Profile</description>
    </item>
    <item>
      <title>Yomif Kejelcha and Dawit Seare headline Diamond League 5000m - BBC Sport</title>
      <link>https://news.google.com/rss/articles/kejelcha-seare-1</link>
      <pubDate>${plNow.toUTCString()}</pubDate>
      <description>&lt;a href="https://bbc.co.uk"&gt;BBC Sport&lt;/a&gt;</description>
    </item>
  </channel></rss>`;
  const gnewsParsed = parseRssXml(gnewsXml, { tag: 'CYC', sport: 'cycling', sourceType: 'google_news', sourceName: 'Google News', url: 'https://news.google.com/rss/search?q=biniam' }, { now: plNow });
  assert.equal(gnewsParsed.length, 2, 'Google News parser must drop political & 1-2 word profile items and keep 2 Horn sports items');
  assert.equal(gnewsParsed[0].hornHighlight, true);
  assert.ok(gnewsParsed[0].editorialPriority >= 90, 'Horn highlight must receive +20 editorialPriority boost');
  assert.ok(!gnewsParsed[0].enTitle.includes(' - Cyclingnews'), 'Google News publisher suffix must be stripped');
  assert.equal(isHornPriorityMatch('World Athletics announces 2026 Diamond League schedule', ''), false, 'Generic World Athletics story must NOT trigger hornHighlight');
  console.log('ALL Google News Cleanup, Profile Filter, Anti-Politics & Horn of Africa Priority Boost tests PASSED (27/27).');

  // 28. Inbound Bluesky & Mastodon Social RSS parsing, reply/short-post/promo filtering, scrubbing & deduplication
  const { SOCIAL_RSS_FEEDS, scrubSocialRssText, deriveSocialRssTitle, dedupeSocialRssItems } = require('./sports-feed');
  assert.ok(Array.isArray(SOCIAL_RSS_FEEDS) && SOCIAL_RSS_FEEDS.length >= 9, 'SOCIAL_RSS_FEEDS must include Bluesky + Mastodon feeds');
  assert.ok(SOCIAL_RSS_FEEDS.every((f) => f.sourceType === 'social_rss' && (f.tier === 'primary' || f.tier === 'secondary')));

  const scrubbedQuote = scrubSocialRssText('🧵 1/2 💭 Vinícius Júnior: “Football never felt like a job to me.” 👇 https://example.com/news #LaLiga #RealMadrid');
  assert.ok(scrubbedQuote.startsWith('Vinícius Júnior:'), `Expected speaker preserved after scrubbing, got: ${scrubbedQuote}`);
  assert.ok(!scrubbedQuote.includes('🧵') && !scrubbedQuote.includes('#LaLiga') && !scrubbedQuote.includes('https://'), 'Emojis, thread counters, URLs, and hashtags must be stripped');

  const bskyXml = `<?xml version="1.0" encoding="UTF-8"?>
  <rss version="2.0"><channel><title>OptaJoe</title>
    <item>
      <link>https://bsky.app/profile/optajoe.com/post/abc1</link>
      <description>100 - Arsenal have won 100 Premier League matches under Mikel Arteta at the Emirates Stadium, the fastest manager to reach the milestone for the club. Fortress.</description>
      <pubDate>${plNow.toUTCString()}</pubDate>
    </item>
    <item>
      <link>https://bsky.app/profile/optajoe.com/post/reply1</link>
      <description>@someone Yes, that Premier League record still stands since 2004 after Arsenal went unbeaten all season.</description>
      <pubDate>${plNow.toUTCString()}</pubDate>
    </item>
    <item>
      <link>https://bsky.app/profile/optajoe.com/post/short1</link>
      <description>Big goal for Arsenal!</description>
      <pubDate>${plNow.toUTCString()}</pubDate>
    </item>
    <item>
      <link>https://bsky.app/profile/premierbriefly.bsky.social/post/ad1</link>
      <description>Make the English Premier League feed your own and combine it with others, add your own takes, at Briefly. Ad free! briefly.co/anchor/English_Premier_League.</description>
      <pubDate>${plNow.toUTCString()}</pubDate>
    </item>
  </channel></rss>`;
  const bskyParsed = parseRssXml(
    bskyXml,
    { tag: 'OPTA', sport: 'football', sourceType: 'social_rss', tier: 'primary', sourceName: 'OptaJoe (Bluesky)', url: 'https://bsky.app/profile/optajoe.com/rss' },
    { now: plNow }
  );
  assert.equal(bskyParsed.length, 1, 'Bluesky RSS must parse description-only item and drop replies, short posts, and app-promo ads');
  assert.equal(bskyParsed[0].sourceType, 'social_rss');
  assert.ok(bskyParsed[0].enTitle.includes('Arsenal have won 100 Premier League matches'), 'Derived title must come from first sentence of description');

  const dedupedSocial = dedupeSocialRssItems(bskyParsed, [
    { url: 'https://bbc.co.uk/sport/football/999', enTitle: bskyParsed[0].enTitle },
  ]);
  assert.equal(dedupedSocial.kept.length, 0, 'Duplicate breaking story from Bluesky and BBC must be deduped by normalized text hash');
  assert.equal(dedupedSocial.dropped, 1);
  assert.ok(deriveSocialRssTitle('Official: Real Madrid agree deal for defender. Contract signed.').includes('Official:'));
  console.log('ALL Inbound Bluesky & Mastodon Social RSS parsing, filtering & dedup tests PASSED (28/28).');

  // 29. Hard Entity-Lock, Hallucination Blocker, Number Fidelity, Runaway/Latin Leak, Promo/Slug Stripping & Classifier Fixes
  const { checkMissingRequiredEntities, checkRunawayGeezAndLatinLeak } = require('./entities-normalizer');
  const { stripPromoTails } = require('./publishing-guards');

  // 29a. Missing entity: Real Madrid dropped
  const missRm = verifyTigrignaHardRules(
    'Real Madrid coach Xabi Alonso prepares for the weekend clash.',
    'ኣሰልጣኒ ንናይ ቀዳም ጸወታ ይዳሎ ኣሎ።'
  );
  assert.equal(missRm.passed, false);
  assert.ok(missRm.reasons.some((r) => r.includes('missing_entity') && r.includes('Real Madrid')));

  // 29b. Christensen -> Eriksen hallucination & Keren hallucination
  const hallEriksen = verifyTigrignaHardRules(
    'Barcelona defender Andreas Christensen is set for talks.',
    'ተኸላኻሊ ባርሴሎና ክሪስቲያን ኤሪክሰን ንዝርርብ ተዳልዩ ኣሎ።'
  );
  assert.equal(hallEriksen.passed, false);
  assert.ok(hallEriksen.reasons.some((r) => r.includes('unmentioned_entity') && r.includes('ኤሪክሰን')));

  const hallKeren = verifyTigrignaHardRules(
    'Liverpool travel to London for the Premier League match.',
    'ሊቨርፑል ናብ ከረን ንጸወታ ፕሪምየር ሊግ ተጓዒዛ ኣላ።'
  );
  assert.equal(hallKeren.passed, false);
  assert.ok(hallKeren.reasons.some((r) => r.includes('unmentioned_entity') && r.includes('ከረን')));

  // 29c. Number mutation (8 -> 6), untranslated English word ("provocative"), and runaway phonetic token (>22 chars)
  const numMut = verifyTigrignaHardRules(
    'Manchester City have won 8 Premier League titles.',
    'ማንቸስተር ሲቲ 6 ዋንጫታት ፕሪምየር ሊግ ዓቲራ ኣላ።'
  );
  assert.equal(numMut.passed, false);
  assert.ok(numMut.reasons.some((r) => r.includes('digit_mismatch')));

  const latLeak = checkRunawayGeezAndLatinLeak('እዚ ተጻዋታይ provocative ቃላት ተዛሪቡ።');
  assert.equal(latLeak.failed, true);
  assert.ok(latLeak.latinWords.includes('provocative'));

  const runTok = checkRunawayGeezAndLatinLeak('ትራብዞንሱፐርፖርቲቭስፖርትስክለብ ሎሚ ተዓዊታ።');
  assert.equal(runTok.failed, true);
  assert.equal(runTok.runawayTokens.length, 1);

  // 29d. AS USA promo stripping & raw URL slug stripping
  const promoCleaned = stripPromoTails('Barcelona win 2-0. Get closer to the game! Our AS USA app has it all. Dive into live coverage now.');
  assert.equal(promoCleaned.text, 'Barcelona win 2-0.');
  const slugCleaned = stripPromoTails('Liverpool youngster shines /rio-ngumoha-liverpool-debut-2026/');
  assert.equal(slugCleaned.text, 'Liverpool youngster shines');

  // 29e. Future fixture must be FIXTURE ([መደብ]), not RESULT; transfer quote must not be INJURY
  const fixtBadge = classifyStoryBadge('Arsenal will face Liverpool next weekend in title clash', 'Both teams prepare.');
  assert.equal(fixtBadge.storyTag, 'FIXTURE');
  assert.equal(fixtBadge.storyBadgeTi, '[መደብ]');

  // 29f. 24h same-source identical headline dedup + cross-source matching URL slug dedup
  const sameSource24h = dedupeNewsItemsWithinWindow(
    [
      {
        articleId: 'sky_dup_1',
        type: 'NEWS',
        tag: 'SKY',
        src: 'Sky Sports',
        enTitle: 'Manchester City submit formal appeal over Premier League ruling',
        enBody: 'Manchester City have filed an appeal.',
        publishedAt: new Date('2026-12-23T20:00:00Z'),
      },
    ],
    [
      {
        articleId: 'sky_orig_1',
        type: 'NEWS',
        tag: 'SKY',
        src: 'Sky Sports',
        enTitle: 'Manchester City submit formal appeal over Premier League ruling',
        enBody: 'Manchester City have filed an appeal.',
        publishedAt: new Date('2026-12-23T02:00:00Z'), // 18h earlier -> must be blocked as same_source_24h
      },
    ]
  );
  assert.equal(sameSource24h.kept.length, 0, 'Identical same-source story within 24h must be dropped');

  const slug24h = dedupeNewsItemsWithinWindow(
    [
      {
        articleId: 'bsky_ath_1',
        type: 'NEWS',
        tag: 'BSKY',
        src: 'The Athletic FC (Bluesky)',
        enTitle: 'Rio Ngumoha lights up Liverpool training /rio-ngumoha-liverpool-debut-2026/',
        sourceUrl: 'https://bsky.app/profile/theathleticfc.bsky.social/post/123',
        publishedAt: new Date('2026-12-23T20:00:00Z'),
      },
    ],
    [
      {
        articleId: 'ath_orig_1',
        type: 'NEWS',
        tag: 'ATH',
        src: 'The Athletic',
        enTitle: 'Inside Rio Ngumoha debut week at Anfield',
        sourceUrl: 'https://www.nytimes.com/athletic/rio-ngumoha-liverpool-debut-2026/',
        publishedAt: new Date('2026-12-23T01:00:00Z'), // 19h earlier -> matching slug must be dropped
      },
    ]
  );
  assert.equal(slug24h.kept.length, 0, 'Cross-source matching URL slug within 24h must be dropped');

  // 29g. Canonical Tigrigna dictionary overrides & zero remaining `ፍልልይ ሸቶ` in tigrigna-nlg-templates.js
  const overridesTi = JSON.parse(require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'config', 'overrides_ti.json'), 'utf8'));
  assert.equal(overridesTi.overrides.trabzonspor, 'ትራብዞንስፖር');
  assert.equal(overridesTi.overrides.southampton, 'ሳውዝሃምፕተን');
  assert.equal(overridesTi.overrides.saints, 'ሳውዝሃምፕተን');
  assert.equal(overridesTi.overrides.middlesbrough, 'ሚድልስብሮ');

  const nlgSrc = require('node:fs').readFileSync(require('node:path').join(__dirname, 'tigrigna-nlg-templates.js'), 'utf8');
  assert.equal(nlgSrc.includes('ፍልልይ ሸቶ'), false, 'All ፍልልይ ሸቶ occurrences must be replaced with ጸብለልታ ሸቶ');
  assert.ok(nlgSrc.includes('ጸብለልታ ሸቶ'));
  console.log('ALL Entity-Lock, Hallucination Blocker, Promo/Slug, Classifier, 24h Dedup & ጸብለልታ ሸቶ regression tests PASSED (29/29).');

  // 30. Pre-Publish Fact-First + G7 Back-Translation Gate (pass, fail->retry->pass, fail->fail->quarantine)
  function createGateMockDb() {
    const cols = new Map();
    const getCol = (name) => {
      if (!cols.has(name)) cols.set(name, new Map());
      return cols.get(name);
    };
    return {
      cols,
      articles: getCol('articles'),
      traces: getCol('article_traces'),
      collection() {
        return {
          doc() {
            return {
              collection(subName) {
                const map = getCol(subName);
                return {
                  where() {
                    return { limit() { return { async get() { return { docs: [] }; } }; } };
                  },
                  doc(id) {
                    return {
                      async get() {
                        const data = map.get(id);
                        return { exists: data !== undefined, data: () => data };
                      },
                      async set(payload, opts) {
                        const prev = opts && opts.merge ? map.get(id) || {} : {};
                        map.set(id, { ...prev, ...payload });
                      },
                    };
                  },
                };
              },
            };
          },
        };
      },
    };
  }

  const gateRssXml = (title, desc, guid) => `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>BBC Sport</title><item><title>${title}</title><description>${desc}</description><link>https://www.bbc.com/sport/football/${guid}</link><guid>${guid}</guid><pubDate>${new Date().toUTCString()}</pubDate></item></channel></rss>`;

  // 30a. G7 PASS -> publishes normally with g7Verdict='pass' & pre-extracted clean English fed to translator
  const dbPass = createGateMockDb();
  let seenPreExtractedPrompt = '';
  const summaryPass = await runSportsFeedSync({
    db: dbPass,
    env: { FACT_FIRST_GATE: 'true', FACT_FIRST_SHADOW: 'false', LLM_ENDPOINT_URL: 'https://demo.modal.run', LLM_API_KEY: 'tok', LLM_MODEL_TAG: 'full100_sft_v5' },
    feeds: [{ id: 'bbc_gate_pass', tag: 'BBC', sourceName: 'BBC Sport', footballOnly: true, url: 'https://mock.local/rss-pass' }],
    sleepImpl: async () => {},
    fetchImpl: async (url) => {
      if (String(url).includes('rss-pass')) {
        return {
          ok: true,
          status: 200,
          text: async () => gateRssXml('Arsenal beat Chelsea 2-1 at home', 'Arsenal secured a 2-1 Premier League victory over Chelsea at the Emirates Stadium after goals from Bukayo Saka and Martin Odegaard sealed three points.', 'gate-pass-1'),
        };
      }
      return { ok: false, status: 404, text: async () => '' };
    },
    extractFactsImpl: async () => ({
      ok: true,
      modelUsed: 'gemini-2.5-flash',
      sentences: ['Arsenal beat Chelsea 2-1 in the Premier League.'],
    }),
    callUpstream: async ({ payload }) => {
      seenPreExtractedPrompt = (payload?.messages || []).map((m) => m.content).join('\n');
      return { reply: 'ኣርሰናል ኣብ ፕሪምየር ሊግ ንቸልሲ 2-1 ስዒራታ ኣላ።', model: 'full100_sft_v5' };
    },
    meaningCheckImpl: async () => ({
      verdict: 'pass',
      reason: '',
      invented_facts: [],
      who_did_what_ok: true,
      polarity_ok: true,
      numbers_ok: true,
      entities_ok: true,
      model: 'gemini-2.5-flash',
    }),
    logger: { info() {}, warn() {}, error() {} },
  });
  assert.ok(seenPreExtractedPrompt.includes('Arsenal beat Chelsea 2-1 in the Premier League.'), 'Pre-extracted clean sentence must feed translator');
  assert.equal(dbPass.articles.size, 1, 'G7 pass must publish to articles');
  assert.equal([...dbPass.articles.values()][0].g7Verdict, 'pass');
  assert.equal(summaryPass.g7Quarantined, 0);

  // 30b. G7 FAIL -> 1 targeted repair retry with G7 reason -> PASS on retry -> publishes
  const dbRetryPass = createGateMockDb();
  let retryPromptSawReason = false;
  let retryUpstreamCalls = 0;
  let retryJudgeCalls = 0;
  const summaryRetryPass = await runSportsFeedSync({
    db: dbRetryPass,
    env: { FACT_FIRST_GATE: 'true', FACT_FIRST_SHADOW: 'false', LLM_ENDPOINT_URL: 'https://demo.modal.run', LLM_API_KEY: 'tok', LLM_MODEL_TAG: 'full100_sft_v5' },
    feeds: [{ id: 'bbc_gate_retry', tag: 'BBC', sourceName: 'BBC Sport', footballOnly: true, url: 'https://mock.local/rss-retry' }],
    sleepImpl: async () => {},
    fetchImpl: async (url) => {
      if (String(url).includes('rss-retry')) {
        return {
          ok: true,
          status: 200,
          text: async () => gateRssXml('Liverpool sign new goalkeeper', 'Liverpool have completed the signing of a new goalkeeper from Valencia on a long-term Premier League contract ahead of the upcoming transfer window.', 'gate-retry-1'),
        };
      }
      return { ok: false, status: 404, text: async () => '' };
    },
    extractFactsImpl: async () => ({
      ok: true,
      modelUsed: 'gemini-2.5-flash',
      sentences: ['Liverpool have signed a new goalkeeper from Valencia.'],
    }),
    callUpstream: async ({ payload }) => {
      retryUpstreamCalls++;
      const joined = (payload?.messages || []).map((m) => m.content).join('\n');
      if (joined.includes('wrong_club_substituted')) retryPromptSawReason = true;
      return { reply: 'ሊቨርፑል ካብ ቫለንስያ ሓድሽ ሓላው ማዕጾ ፈሪማ ኣላ።', model: 'full100_sft_v5' };
    },
    meaningCheckImpl: async () => {
      retryJudgeCalls++;
      if (retryJudgeCalls === 1) {
        return { verdict: 'fail', reason: 'wrong_club_substituted', invented_facts: ['Aston Villa'], model: 'gemini-2.5-flash' };
      }
      return { verdict: 'pass', reason: '', invented_facts: [], model: 'gemini-2.5-flash' };
    },
    logger: { info() {}, warn() {}, error() {} },
  });
  assert.equal(retryPromptSawReason, true, 'Repair retry prompt must include exact G7 failure reason');
  assert.equal(retryJudgeCalls, 2, 'G7 judge must run twice (initial + retry)');
  assert.equal(dbRetryPass.articles.size, 1, 'G7 pass on retry must publish to articles');
  const retryDoc = [...dbRetryPass.articles.values()][0];
  assert.equal(retryDoc.g7Verdict, 'pass');
  assert.ok(retryDoc.criticRepairs.includes('g7_repair_retry_passed'));
  assert.equal(summaryRetryPass.g7Quarantined, 0);
  assert.equal(summaryRetryPass.g7RepairedOnRetry, 1);

  // 30c. G7 FAIL on BOTH attempts -> quarantined to article_traces, NOT written to articles (and never sent to Telegram)
  const dbQuarantine = createGateMockDb();
  let qJudgeCalls = 0;
  const summaryQuarantine = await runSportsFeedSync({
    db: dbQuarantine,
    env: { FACT_FIRST_GATE: 'true', FACT_FIRST_SHADOW: 'false', LLM_ENDPOINT_URL: 'https://demo.modal.run', LLM_API_KEY: 'tok', LLM_MODEL_TAG: 'full100_sft_v5' },
    feeds: [{ id: 'bbc_gate_quarantine', tag: 'BBC', sourceName: 'BBC Sport', footballOnly: true, url: 'https://mock.local/rss-quarantine' }],
    sleepImpl: async () => {},
    fetchImpl: async (url) => {
      if (String(url).includes('rss-quarantine')) {
        return {
          ok: true,
          status: 200,
          text: async () => gateRssXml('Real Madrid reveal Player of the Month nominees', 'Real Madrid have officially announced their La Liga Player of the Month shortlist featuring five standout performers from December fixtures.', 'gate-quarantine-1'),
        };
      }
      return { ok: false, status: 404, text: async () => '' };
    },
    extractFactsImpl: async () => ({
      ok: true,
      modelUsed: 'gemini-2.5-flash',
      sentences: ['Real Madrid have announced their Player of the Month nominees.'],
    }),
    callUpstream: async () => ({
      reply: 'ሪያል ማድሪድ ሕጹያት ብሉጽ ተጻዋታይ ወርሒ ኣፍሊጣ ኣላ።',
      model: 'full100_sft_v5',
    }),
    meaningCheckImpl: async () => {
      qJudgeCalls++;
      return { verdict: 'fail', reason: 'reversed_meaning_and_dropped_subject', invented_facts: ['invented club'], model: 'gemini-2.5-flash' };
    },
    logger: { info() {}, warn() {}, error() {} },
  });
  assert.equal(qJudgeCalls, 2, 'G7 judge must run on initial attempt and retry');
  assert.equal(dbQuarantine.articles.size, 0, 'G7 fail on both attempts must NOT write to articles (and never reach Telegram)');
  assert.equal(dbQuarantine.traces.size, 1, 'Quarantined item must be logged to article_traces');
  const qTraceDoc = [...dbQuarantine.traces.values()][0];
  assert.equal(qTraceDoc.quarantined, true);
  assert.equal(qTraceDoc.g7Verdict, 'fail');
  assert.equal(summaryQuarantine.g7Quarantined, 1);
  console.log('ALL Pre-Publish Fact-First + G7 Gate tests (pass, fail->retry->pass, fail->fail->quarantine) PASSED (30/30).');

  // 31. Modal GPU Cost Guard: 0 net-new RSS candidates triggers 0 calls to Modal /status or /v1/chat/completions
  {
    const fsMod = require('node:fs');
    const pathMod = require('node:path');
    const { prepareModalWarmupIfNeeded, countNetNewOrPendingRss } = require('../scripts/sync-sports-cli');
    let statusWarmupCalls = 0;
    let completionCalls = 0;
    const emptyDb = createMockDb();
    const prepZero = await prepareModalWarmupIfNeeded({
      db: emptyDb,
      env: { LLM_ENDPOINT_URL: 'https://demo.modal.run', LLM_API_KEY: 'secret-tok' },
      activeLeagues: ['PL', 'PD', 'SA', 'CL'],
      countFn: async (d, opts) =>
        countNetNewOrPendingRss(d, {
          ...opts,
          feeds: [{ id: 'bbc', tag: 'BBC', url: 'https://example.com/rss' }],
          // Only a rejected WSL women's item -> must filter to 0 net-new candidates and NEVER wake Modal
          fetchRssImpl: async () => [
            { articleId: 'wsl_1', enTitle: 'Arsenal Women beat Chelsea Women 2-0 in WSL', enBody: 'WSL match report.', url: 'https://example.com/wsl' },
          ],
          fetchEspnImpl: async () => [],
        }),
      warmupFn: async () => {
        statusWarmupCalls++;
        return { ok: true, status: 200, elapsedMs: 10 };
      },
      logger: { info() {}, warn() {}, error() {} },
    });
    assert.equal(prepZero.skipRss, true, '0 net-new passing candidates must set skipRss=true');
    assert.equal(prepZero.runEnv.LLM_ENDPOINT_URL, '', '0 net-new passing candidates must blank LLM_ENDPOINT_URL');
    assert.equal(statusWarmupCalls, 0, '0 net-new candidates must NEVER ping Modal /status');

    // Confirm runSportsFeedSync with prepZero.skipRss + prepZero.runEnv triggers 0 /v1/chat/completions calls
    await runSportsFeedSync({
      db: emptyDb,
      env: prepZero.runEnv,
      feeds: [],
      skipRss: prepZero.skipRss,
      fetchImpl: async () => ({ ok: false, status: 404, text: async () => '', json: async () => ({}) }),
      callUpstream: async () => {
        completionCalls++;
        return { reply: '', model: 'full100_sft_v5' };
      },
      logger: { info() {}, warn() {}, error() {} },
    });
    assert.equal(completionCalls, 0, '0 net-new candidates must trigger 0 Modal /v1/chat/completions calls');

    // Confirm sync-sports-feed.yml uses the 2-hour batched schedule (not */15)
    const wfYml = fsMod.readFileSync(pathMod.resolve(__dirname, '..', '.github', 'workflows', 'sync-sports-feed.yml'), 'utf8');
    assert.ok(wfYml.includes("cron: '17 7-23/2 * * *'"), 'sync-sports-feed.yml must use 2-hour active-hours cron');
    assert.ok(wfYml.includes("cron: '17 3 * * *'"), 'sync-sports-feed.yml must include 1 overnight cron');
    assert.ok(!wfYml.includes('*/15 * * * *'), 'sync-sports-feed.yml must no longer run every 15 minutes');
    console.log('ALL Modal GPU Zero-Empty-Wake & 2-Hour Schedule Cost Guard tests PASSED (31/31).');
  }

  if (process.env.PRINT_V6_HYBRID_SAMPLES === '1') {
    console.log('\n=== 4 DRY-RUN SAMPLE CARDS + HYBRID FALLBACK TRACE ===');
    console.log(`\n[1. MULTI-ANGLE BLEND (${multiAngleCard.primaryAngle} + ${multiAngleCard.secondaryAngle}) | ${multiAngleCard.format}]\n${multiAngleCard.tiBody}\nFACT_BRIEF: ${JSON.stringify(multiAngleCard.factBrief)}`);
    console.log(`\n[2. SEASON RECORD (${seasonRecCard.primaryAngle} | ${seasonRecCard.seasonRecord.metric}=${seasonRecCard.seasonRecord.value}%) | ${seasonRecCard.format}]\n${seasonRecCard.tiBody}\nFACT_BRIEF: ${JSON.stringify(seasonRecCard.factBrief)}`);
    console.log(`\n[3. FLASH_2S (${flashCard.primaryAngle})]\n${flashCard.tiBody}`);
    console.log(`\n[4. STAT_BRIEF (${statBriefCard.primaryAngle})]\n${statBriefCard.tiBody}`);
    console.log(`\n[5. HYBRID VERIFIER FALLBACK TRACE]\n${JSON.stringify({ renderSource: badHybrid.renderSource, verifierFailures: badHybrid.verifierFailures, fellBackToTemplate: badHybrid.text === flashCard.tiBody }, null, 2)}`);
  }

  if (process.env.PRINT_V6_SAMPLES === '1') {
    console.log('\n=== FILTERED CYCLING RSS CANDIDATES (sport: cycling) ===');
    for (const c of cycParsed) {
      console.log(`- [${c.tag} | sport=${c.sport}] RAW: ${c.enTitle} -> CLEAN: ${c.enBody}`);
    }
    console.log('\n=== 6 VARIED $0 GPU SAMPLE TIGRIGNA CARDS + FACT BRIEFS ===');
    for (const s of builtSamples) {
      console.log(`\n[${s.angle}] (${s.skeletonId})\nTI: ${s.tiBody}\nFACT_BRIEF: ${JSON.stringify(s.factBrief)}`);
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
