'use strict';

const assert = require('node:assert/strict');
const {
  SPORTS_RSS_FEEDS,
  canonicalizeUrl,
  buildArticleId,
  stripHtmlToSnippet,
  isNonSportsOrOpinionItem,
  hasRepeatedClauseLoop,
  detectHallucinatedCptPriors,
  verifySentenceFaithfulness,
  scrubRssSnippetBylines,
  titleJaccardOverlap,
  selectRoundRobinCandidates,
  detectEritreaSpotlight,
  parseRssXml,
  runSportsFeedSync,
  serializeArticleDoc,
} = require('./sports-feed');

function createMockDb() {
  const store = new Map();
  return {
    store,
    collection() {
      return {
        doc() {
          return {
            collection() {
              return {
                doc(id) {
                  return {
                    async get() {
                      const data = store.get(id);
                      return { exists: data !== undefined, data: () => data };
                    },
                    async set(payload, opts) {
                      const prev = opts && opts.merge ? store.get(id) || {} : {};
                      store.set(id, { ...prev, ...payload });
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
  // 1. All 7 requested public RSS prototype feeds configured across cycling, football, athletics, + France 24
  assert.equal(SPORTS_RSS_FEEDS.length, 7);
  const urls = SPORTS_RSS_FEEDS.map((f) => f.url);
  assert.ok(urls.includes('https://www.cyclingnews.com/feeds.xml'));
  assert.ok(urls.includes('https://www.cyclingweekly.com/feeds.xml'));
  assert.ok(urls.includes('https://feeds.bbci.co.uk/sport/cycling/rss.xml'));
  assert.ok(urls.includes('https://feeds.bbci.co.uk/sport/football/rss.xml'));
  assert.ok(urls.includes('https://www.espn.com/espn/rss/soccer/news'));
  assert.ok(urls.includes('https://feeds.bbci.co.uk/sport/athletics/rss.xml'));
  assert.ok(urls.includes('https://www.france24.com/en/sport/rss'));

  // 2. Canonical URL normalization & deterministic sha256 doc ID
  const c1 = canonicalizeUrl('https://www.cyclingnews.com/news/biniam-stage-3/?utm_source=rss&fbclid=xyz#top');
  const c2 = canonicalizeUrl('https://www.cyclingnews.com/news/biniam-stage-3');
  assert.equal(c1, c2);
  assert.equal(buildArticleId(c1).length, 64);
  assert.equal(buildArticleId(c1), buildArticleId(c2));

  // 3. HTML stripping, byline scrubbing, Jaccard overlap & Eritrea spotlight matcher
  assert.equal(stripHtmlToSnippet('<p>Biniam <b>Girmay</b> won &amp; celebrated.</p>'), 'Biniam Girmay won & celebrated.');
  assert.equal(
    scrubRssSnippetBylines("Senegal regain the AFCON title after CAS appeal. France 24's Emerald Maxwell reports from Paris…"),
    'Senegal regain the AFCON title after CAS appeal.'
  );
  assert.equal(
    scrubRssSnippetBylines('By John Smith - Biniam Girmay takes sprint win in Turin. By Jane Doe'),
    'Biniam Girmay takes sprint win in Turin.'
  );
  assert.ok(
    titleJaccardOverlap(
      'AFCON 2025: CAS gives title back to Senegal over Morocco',
      'CAS gives AFCON 2025 title back to Senegal after Morocco appeal'
    ) >= 0.5
  );
  assert.equal(detectEritreaSpotlight('Eritrean star Biniam Girmay takes Stage 3 sprint'), true);
  assert.equal(detectEritreaSpotlight('Rahel Daniel and Aron Kifle shine at Diamond League'), true);
  assert.equal(detectEritreaSpotlight('AFCON qualifiers kick off under CAF rules'), true);
  assert.equal(detectEritreaSpotlight('Real Madrid draws 1-1 in Madrid derby'), false);

  // 3b. Category round-robin interleaving + near-duplicate title deduplication
  const now = Date.now();
  const rrInput = [
    { articleId: 'f1', category: 'football', isEritreaSpotlight: true, publishedAt: new Date(now - 1000), enTitle: 'AFCON 2025: CAS gives title back to Senegal over Morocco' },
    { articleId: 'f2', category: 'football', isEritreaSpotlight: true, publishedAt: new Date(now - 2000), enTitle: 'CAS gives AFCON 2025 title back to Senegal after Morocco appeal' },
    { articleId: 'f3', category: 'football', isEritreaSpotlight: false, publishedAt: new Date(now - 3000), enTitle: 'Arsenal beat Bayern Munich 2-1 in London' },
    { articleId: 'c1', category: 'cycling', isEritreaSpotlight: true, publishedAt: new Date(now - 4000), enTitle: 'Biniam Girmay wins 184 km Stage 3 sprint in Turin' },
    { articleId: 'c2', category: 'cycling', isEritreaSpotlight: false, publishedAt: new Date(now - 5000), enTitle: 'Tadej Pogacar attacks on alpine mountain finish' },
    { articleId: 'a1', category: 'athletics', isEritreaSpotlight: true, publishedAt: new Date(now - 6000), enTitle: 'Aron Kifle wins Valencia half-marathon in 59:14' },
  ];
  const rrOut = selectRoundRobinCandidates(rrInput);
  // First 3 items must interleave cycling -> football -> athletics, and f2 must be deduplicated!
  assert.deepEqual(rrOut.slice(0, 3).map((x) => x.category), ['cycling', 'football', 'athletics']);
  assert.equal(rrOut.some((x) => x.articleId === 'f2'), false);
  assert.equal(rrOut.length, 5);

  // 3c. Non-sports promo / opinion filter + round-trip faithfulness gate (tested on real audit cases!)
  assert.equal(isNonSportsOrOpinionItem('Chris Pine stars in the 2023 fantasy heist comedy', 'An epic adventure of magic', 'https://www.bbc.co.uk/iplayer/episode/123'), true);
  assert.equal(isNonSportsOrOpinionItem("What would a trophy mean for McInnes' Rangers?", 'Scottish League Cup final', 'https://www.bbc.com/sport/football/123'), true);
  assert.equal(isNonSportsOrOpinionItem('Your chance to ask Sean Kelly anything - AskCN', 'Rare opportunity', 'https://www.cyclingnews.com/news/askcn'), true);
  assert.equal(isNonSportsOrOpinionItem('Biniam Girmay wins 184 km Stage 3 sprint in Turin', 'Sprint victory in Turin', 'https://www.cyclingnews.com/news/biniam'), false);

  assert.equal(
    hasRepeatedClauseLoop('ሙስግዌ፡ ንክናይትን ዋትሰንን በሊጹ ቀዳማይ ኮይኑ ተዓዊቱ ሙስግዌ፡ ንክናይትን ዋትሰንን በሊጹ ቀዳማይ ኮይኑ ተዓዊቱ።'),
    true
  );

  // Faithful Lipowitz translation PASSES
  const passAudit = verifySentenceFaithfulness({
    sourceEn: "Florian Lipowitz will race the Giro d'Italia alongside Jai Hindley and Giulio Pellizzari.",
    tiText: 'ፍሎሪያን ሊፖዊትዝ፡ ምስ ጃይ ሃንድለይን ጁልዮ ፐሊዛርን ኮይኑ ኣብ ዙር ኢጣልያ ክወዳደር እዩ።',
    backEn: "Florian Lipowitz will compete at the Giro d'Italia alongside Jhay Handley and Giulio Pelizzer.",
  });
  assert.equal(passAudit.passed, true);

  // Real hallucinations CAUGHT & REJECTED
  const failBeggs = verifySentenceFaithfulness({
    sourceEn: "Northern Ireland's Aaron Beggs won the Fair Play award at the Boston Marathon.",
    tiText: 'ኣብ ቦስቶን ማራቶን፡ ኣባል ሃገራዊት ጋንታ ኣትለቲክስ ኤርትራ ኣሮን ክፍላይ ሽልማት ተዓዊቱ።',
    backEn: 'At the Boston Marathon, Aron Kifley of the Eritrean national athletics team won the award.',
  });
  assert.equal(failBeggs.passed, false);
  assert.ok(failBeggs.reasons.some((r) => r.includes('eritrea_prior')));

  const failBeshore = verifySentenceFaithfulness({
    sourceEn: 'Second-year U23 rider Garrett Beshore held his nerve in Fayetteville.',
    tiText: 'ኣባል ክለብ ኤምቲኤን ጋረት በሽወር ኣብ ከተማ ፋይየቲቪል ተዓዊቱ።',
    backEn: 'Australian rider of MTN-Qhubeka, Gareth Boswell, won the road race in Fayetteville.',
  });
  assert.equal(failBeshore.passed, false);
  assert.ok(failBeshore.reasons.some((r) => r.includes('mtn_qhubeka_prior')));

  assert.ok(detectHallucinatedCptPriors('Senegal won AFCON.', 'ሰኔጋል ብሳሙኤል ኤቶ ተዓዊታ።', '').includes('etoo_swap'));

  // 4. RSS XML snippet-only parser (CDATA, HTML stripping, France 24 auto-category)
  const sampleXml = `<?xml version="1.0" encoding="UTF-8"?>
    <rss version="2.0"><channel>
      <item>
        <title><![CDATA[Biniam Girmay wins 184 km sprint in Turin]]></title>
        <description><![CDATA[<p>Eritrean sprinter Biniam Girmay edged past Jasper Philipsen to claim Stage 3.</p>]]></description>
        <link>https://www.cyclingnews.com/news/biniam-turin/?utm_medium=feed</link>
        <pubDate>Thu, 10 Dec 2026 14:30:00 GMT</pubDate>
      </item>
      <item>
        <title>Arsenal beat Bayern Munich 2-1 in London</title>
        <description>Bukayo Saka scored at 34' and Gabriel Martinelli sealed it at 78'.</description>
        <link>https://www.france24.com/en/sport/arsenal-bayern</link>
        <pubDate>Thu, 10 Dec 2026 12:00:00 GMT</pubDate>
      </item>
    </channel></rss>`;

  const parsed = parseRssXml(sampleXml, { sourceName: 'France 24 Sport', category: 'auto' });
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].category, 'cycling');
  assert.equal(parsed[0].isEritreaSpotlight, true);
  assert.equal(parsed[0].sourceUrl, 'https://www.cyclingnews.com/news/biniam-turin');
  assert.equal(parsed[1].category, 'football');
  assert.equal(parsed[1].isEritreaSpotlight, false);

  // 5. runSportsFeedSync with live mock LLM uses deterministic sentence-split brief + round-trip verification & skips duplicates
  const mockDb = createMockDb();
  const mockFetch = async () => ({ ok: true, text: async () => sampleXml });
  let llmCalls = 0;
  const mockUpstream = async ({ payload }) => {
    llmCalls++;
    assert.equal(payload.temperature, 0.0);
    assert.equal(payload.messages.length, 2);
    const userMsg = payload.messages[1].content;
    if (userMsg.includes('Translate the following Tigrigna sentence accurately into clear, concise English')) {
      if (userMsg.includes('184')) {
        return { model: 'full100_sft_v4', reply: 'Biniam Girmay wins 184 km sprint in Turin.' };
      }
      if (userMsg.includes('ፊሊፕሰን')) {
        return { model: 'full100_sft_v4', reply: 'Eritrean sprinter Biniam Girmay edged past Jasper Philipsen to claim Stage 3.' };
      }
      if (userMsg.includes('2-1')) {
        return { model: 'full100_sft_v4', reply: 'Arsenal beat Bayern Munich 2-1 in London.' };
      }
      return { model: 'full100_sft_v4', reply: "Bukayo Saka scored at 34' and Gabriel Martinelli sealed it at 78'." };
    }
    if (userMsg.includes('184 km')) {
      return { model: 'full100_sft_v4', reply: 'ቢንያም ግርማይ ኣብ ቱሪን 184 ኪ.ሜ. ቅድድም ተዓዊቱ።' };
    }
    if (userMsg.includes('Jasper Philipsen')) {
      return { model: 'full100_sft_v4', reply: 'ኤርትራዊ ተቐዳዳማይ ቢንያም ግርማይ ንጃስፐር ፊሊፕሰን ቀዲሙ መበል 3 መድረኽ ተዓዊቱ።' };
    }
    if (userMsg.includes('Bayern Munich')) {
      return { model: 'full100_sft_v4', reply: 'ኣርሰናል ኣብ ለንደን ንባየርን ሙኒክ 2-1 ስዒራታ።' };
    }
    return { model: 'full100_sft_v4', reply: 'ቡካዮ ሳካ ኣብ 34 ደቒቕ ጋብሪኤል ማርቲነሊ ድማ ኣብ 78 ደቒቕ ሽቶ ኣመዝጊቦም።' };
  };

  const run1 = await runSportsFeedSync({
    db: mockDb,
    env: { LLM_ENDPOINT_URL: 'https://demo.trycloudflare.com', LLM_API_KEY: 'tok', LLM_MODEL_TAG: 'full100_sft_v4' },
    feeds: [{ id: 'f24', sourceName: 'France 24 Sport', category: 'auto', url: 'https://www.france24.com/en/sport/rss' }],
    fetchImpl: mockFetch,
    callUpstream: mockUpstream,
    logger: { warn() {}, error() {}, info() {} },
  });
  assert.equal(run1.created, 2);
  assert.equal(run1.translated, 2);
  assert.equal(run1.rejected, 0);
  assert.equal(run1.pending, 0);
  assert.equal(run1.gpuOffline, false);
  for (const doc of mockDb.store.values()) {
    assert.equal(doc.translationStatus, 'done');
    assert.equal(doc.briefMode, 'sentence_split_deterministic');
    assert.ok(doc.tiTitle.length > 0);
    assert.equal(doc.tiBrief.length, 1);
    assert.ok(doc.tiTranslation.length > 0);
  }
  const callsAfterRun1 = llmCalls;

  // 5b. Unfaithful hallucinated translation is REJECTED (never published as 'done')
  const badDb = createMockDb();
  const badRun = await runSportsFeedSync({
    db: badDb,
    env: { LLM_ENDPOINT_URL: 'https://demo.trycloudflare.com', LLM_API_KEY: 'tok' },
    feeds: [{ id: 'f24', sourceName: 'France 24 Sport', category: 'auto', url: 'https://www.france24.com/en/sport/rss' }],
    fetchImpl: async () => ({
      ok: true,
      text: async () =>
        `<rss><channel><item><title>Northern Ireland runner Aaron Beggs wins Boston Fair Play award</title><description>Aaron Beggs helped a fellow competitor cross the line in Boston.</description><link>https://www.bbc.com/sport/athletics/beggs</link><pubDate>Fri, 11 Dec 2026 10:00:00 GMT</pubDate></item></channel></rss>`,
    }),
    callUpstream: async ({ payload }) => {
      const u = payload.messages[1].content;
      if (u.includes('Translate the following Tigrigna')) {
        return { model: 'full100_sft_v4', reply: 'Eritrean runner Aron Kifley helped Yuel Habte at the Boston Marathon.' };
      }
      return { model: 'full100_sft_v4', reply: 'ኤርትራዊ ኣትለት ኣሮን ክፍላይ ንዩኤል ሃብተ ኣብ ቦስቶን ማራቶን ሓጊዙ።' };
    },
    logger: { warn() {}, error() {}, info() {} },
  });
  assert.equal(badRun.translated, 0);
  assert.equal(badRun.rejected, 1);
  const badDoc = [...badDb.store.values()][0];
  assert.equal(badDoc.translationStatus, 'rejected_unfaithful');
  assert.equal(badDoc.tiTitle, '');
  assert.deepEqual(badDoc.tiBrief, []);

  // Re-running must NOT re-translate already 'done' articles
  const run2 = await runSportsFeedSync({
    db: mockDb,
    env: { LLM_ENDPOINT_URL: 'https://demo.trycloudflare.com', LLM_API_KEY: 'tok' },
    feeds: [{ id: 'f24', sourceName: 'France 24 Sport', category: 'auto', url: 'https://www.france24.com/en/sport/rss' }],
    fetchImpl: mockFetch,
    callUpstream: mockUpstream,
    logger: { warn() {}, error() {}, info() {} },
  });
  assert.equal(run2.processed, 0);
  assert.equal(llmCalls, callsAfterRun1);

  // 6. Graceful offline/sleeping GPU fallback stores `translationStatus: 'pending'`
  const offlineDb = createMockDb();
  const offlineRun = await runSportsFeedSync({
    db: offlineDb,
    env: { LLM_ENDPOINT_URL: 'https://sleeping.trycloudflare.com', LLM_API_KEY: 'tok' },
    feeds: [{ id: 'f24', sourceName: 'France 24 Sport', category: 'auto', url: 'https://www.france24.com/en/sport/rss' }],
    fetchImpl: mockFetch,
    callUpstream: async () => {
      const err = new Error('GPU sleeping');
      err.httpStatus = 503;
      throw err;
    },
    logger: { warn() {}, error() {}, info() {} },
  });
  assert.equal(offlineRun.created, 2);
  assert.equal(offlineRun.translated, 0);
  assert.equal(offlineRun.pending, 2);
  assert.equal(offlineRun.gpuOffline, true);

  for (const [id, doc] of offlineDb.store.entries()) {
    const ser = serializeArticleDoc(id, doc);
    assert.equal(ser.translationStatus, 'pending');
    assert.equal(Array.isArray(ser.tiBrief), true);
  }

  // 7. Reverse proper-noun, city/yesterday prior, and mixed-script guards
  const londonHalluc = verifySentenceFaithfulness({
    sourceEn:
      'Senegal on Tuesday regained their Africa Cup of Nations title after winning an appeal at the Court of Arbitration for Sport (CAS) against the decision by CAF to declare Morocco the winners following a chaotic final in January.',
    tiText:
      'ሰነጋል፡ ኣብ ጥሪ ኣብ ሎንደን ኣብ ዝተኻየደ ፍጻመ ዋንጫ ኣፍሪቃ ንሞሮኮ ስዒራ ሻምፕዮን ድሕሪ ምዃና፡ ትማሊ ሰሉስ ነቲ ክብሪ ዳግማይ ጨቢጣቶ።',
    backEn:
      'Senegal on Tuesday regained the Africa Cup of Nations title after beating Morocco in the January final in London yesterday.',
  });
  assert.equal(londonHalluc.passed, false);
  assert.ok(londonHalluc.reasons.some((r) => r.includes('london_prior')));
  assert.ok(londonHalluc.reasons.some((r) => r.includes('yesterday_prior')));
  assert.ok(londonHalluc.reasons.some((r) => r.includes('invented_proper_noun:london')));

  const genericCityHalluc = verifySentenceFaithfulness({
    sourceEn: 'Senegal regained the Africa Cup of Nations title after a CAS ruling against Morocco.',
    tiText: 'ሰነጋል ድሕሪ ውሳነ ቤት ፍርዲ ስፖርት ኣብ ዶሃ ንሞሮኮ ብምስዓር ዋንጫ ኣፍሪቃ መሊሳ።',
    backEn: 'Senegal regained the Africa Cup of Nations title in Doha after a CAS ruling against Morocco.',
  });
  assert.equal(genericCityHalluc.passed, false);
  assert.ok(genericCityHalluc.reasons.some((r) => r.includes('invented_proper_noun:doha')));

  const mixedScript = verifySentenceFaithfulness({
    sourceEn: 'Laura Muir and Innes FitzGerald compete at the European Cross Country Championships.',
    tiText: 'ሎራ ሙይርን ኢነስ ፍITZጀራልድን ኣብ ሻምፕዮናታት ክሮስ ካንትሪ ኤውሮጳ ይሳተፉ ኣለዉ።',
    backEn: 'Laura Muir and Innes FitzGerald compete at the European Cross Country Championships.',
  });
  assert.equal(mixedScript.passed, false);
  assert.ok(mixedScript.reasons.includes('mixed_script_word'));

  const cleanAfcon = verifySentenceFaithfulness({
    sourceEn: 'The Court of Arbitration for Sport has handed down its ruling: Senegal is officially the 2025 AFCON champion.',
    tiText: 'ኣህጉራዊ ቤት ፍርዲ ስፖርት (CAS) ብዝሃቦ ውሳነ መሰረት፡ ሰነጋል ወግዓዊት ሻምፕዮን AFCON 2025 ኮይና።',
    backEn: 'According to the Court of Arbitration for Sport ruling, Senegal is officially the 2025 AFCON champion.',
  });
  assert.equal(cleanAfcon.passed, true, `Expected clean AFCON to pass, got: ${cleanAfcon.reasons.join(', ')}`);

  console.log('ALL LEON Sports RSS feed unit checks PASSED (7/7).');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
