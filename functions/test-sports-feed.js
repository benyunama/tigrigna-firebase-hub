'use strict';

const assert = require('node:assert/strict');
const {
  SPORTS_RSS_FEEDS,
  canonicalizeUrl,
  buildArticleId,
  stripHtmlToSnippet,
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

  // 5. runSportsFeedSync with live mock LLM uses deterministic sentence-split brief (zero wasted calls) & skips duplicates
  const mockDb = createMockDb();
  const mockFetch = async () => ({ ok: true, text: async () => sampleXml });
  let llmCalls = 0;
  const mockUpstream = async ({ payload }) => {
    llmCalls++;
    assert.equal(payload.temperature, 0.0);
    assert.equal(payload.messages.length, 2); // strictly single-sentence calls
    return {
      model: 'full100_sft_v3',
      reply: 'ቢንያም ግርማይ ኣብ ቱሪን 184 ኪ.ሜ. መበል 3 መድረኽ ተዓዊቱ (2-1, 34, 78)።',
    };
  };

  const run1 = await runSportsFeedSync({
    db: mockDb,
    env: { LLM_ENDPOINT_URL: 'https://demo.trycloudflare.com', LLM_API_KEY: 'tok', LLM_MODEL_TAG: 'full100_sft_v3' },
    feeds: [{ id: 'f24', sourceName: 'France 24 Sport', category: 'auto', url: 'https://www.france24.com/en/sport/rss' }],
    fetchImpl: mockFetch,
    callUpstream: mockUpstream,
    logger: { warn() {}, error() {}, info() {} },
  });
  assert.equal(run1.created, 2);
  assert.equal(run1.translated, 2);
  assert.equal(run1.pending, 0);
  assert.equal(run1.gpuOffline, false);
  assert.equal(llmCalls, 4); // 2 articles * (1 title + 1 snippet sentence) = 4 total calls, zero wasted 1-shot calls
  for (const doc of mockDb.store.values()) {
    assert.equal(doc.briefMode, 'sentence_split_deterministic');
    assert.ok(doc.tiTitle.length > 0);
    assert.equal(doc.tiBrief.length, 1);
    assert.ok(doc.tiTranslation.length > 0);
  }
  const callsAfterRun1 = llmCalls;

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

  console.log('ALL LEON Sports RSS feed unit checks PASSED (6/6).');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
