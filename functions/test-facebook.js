'use strict';

const assert = require('node:assert/strict');
const {
  formatFacebookCaptionFromTelegramHtml,
  publishPhotoToFacebookPage,
  publishFeedPostToFacebookPage,
  publishMatchStatCardsToFacebook,
  publishPlayerCardsToFacebook,
} = require('./facebook-publisher');
const { formatMatchStatCardCaptionHtml, formatPlayerCardCaptionHtml } = require('./telegram-publisher');

const noopLogger = { info() {}, warn() {}, error() {} };

function createMockStateDb(initialDocs = {}) {
  const store = new Map(Object.entries(initialDocs));
  return {
    store,
    collection: () => ({
      doc: () => ({
        collection: () => ({
          doc: (id) => ({
            async get() {
              const d = store.get(id);
              return { exists: d !== undefined, data: () => (d ? { ...d } : undefined) };
            },
            async set(payload) {
              const prev = store.get(id) || {};
              store.set(id, { ...prev, ...payload });
            },
          }),
        }),
      }),
    }),
  };
}

async function runTests() {
  const sampleMatch = {
    fixtureId: 'pl_ars_liv_18',
    comp: 'PL',
    home: 'Arsenal',
    away: 'Liverpool',
    homeScore: 2,
    awayScore: 1,
    scorers: [{ min: 14, player: 'Bukayo Saka', team: 'h' }],
    stats: { poss: [54, 46], shots: [15, 11], sot: [6, 4], passes: [490, 420], corners: [7, 4], fouls: [10, 12], saves: [3, 4] },
  };
  const samplePlayer = {
    fixtureId: 'pl_ars_liv_18',
    playerId: 'p_saka',
    mode: 'MOTM',
    name: 'Bukayo Saka',
    club: 'Arsenal',
    comp: 'PL',
    goals: 1,
    assists: 1,
    shots: 5,
    minutes: 90,
  };
  const fakePng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);

  // 1. Caption HTML stripping + plain URL + #FiskaSport hashtag
  const fbMatchCap = formatFacebookCaptionFromTelegramHtml(formatMatchStatCardCaptionHtml(sampleMatch));
  assert.ok(!fbMatchCap.includes('<b>') && !fbMatchCap.includes('<a '), 'Facebook caption must strip all HTML tags');
  assert.ok(fbMatchCap.includes('ዝርዝር ሓበሬታ ኣብ: https://fiskasport.com/'));
  assert.ok(fbMatchCap.includes('#PremierLeague') && fbMatchCap.includes('#FiskaSport'));

  const fbPlayerCap = formatFacebookCaptionFromTelegramHtml(formatPlayerCardCaptionHtml(samplePlayer));
  assert.ok(!fbPlayerCap.includes('<'), 'Facebook player caption must contain zero HTML tags');
  assert.ok(fbPlayerCap.includes('ዝርዝር ሓበሬታ ኣብ: https://fiskasport.com/'));
  assert.ok(fbPlayerCap.includes('#PremierLeague') && fbPlayerCap.includes('#FiskaSport'));
  console.log('PASS [1/4] Facebook plain-text caption formatting (HTML stripped, URL + #FiskaSport)');

  // 2. Safety guards: missing secrets, dryRun, evalMode, shadowMode, FACEBOOK_DRY_RUN=1, ENABLE_FACEBOOK_POSTING=false
  const rMissing = await publishMatchStatCardsToFacebook({ matches: [sampleMatch], env: {}, logger: noopLogger });
  assert.equal(rMissing.enabled, false);
  assert.equal(rMissing.reason, 'missing_env');

  const fbEnv = { FB_PAGE_ID: '123456789', FB_PAGE_ACCESS_TOKEN: 'EAAG_SECRET_TOKEN', ENABLE_FACEBOOK_POSTING: 'true' };
  const rDry = await publishMatchStatCardsToFacebook({ matches: [sampleMatch], env: fbEnv, dryRun: true, logger: noopLogger });
  assert.equal(rDry.reason, 'disabled_or_dry_run');
  const rEnvDry = await publishPlayerCardsToFacebook({
    players: [samplePlayer],
    env: { ...fbEnv, FACEBOOK_DRY_RUN: '1' },
    logger: noopLogger,
  });
  assert.equal(rEnvDry.reason, 'disabled_or_dry_run');
  const rDisabled = await publishMatchStatCardsToFacebook({
    matches: [sampleMatch],
    env: { ...fbEnv, ENABLE_FACEBOOK_POSTING: 'false' },
    logger: noopLogger,
  });
  assert.equal(rDisabled.reason, 'disabled_or_dry_run');
  console.log('PASS [2/4] Facebook safety guards (missing_env, dryRun, FACEBOOK_DRY_RUN=1, ENABLE_FACEBOOK_POSTING=false)');

  // 3. Mocked Graph API /photos & /feed uploads + token redaction on error
  let photoCalls = 0;
  let lastUrl = '';
  let lastBody = null;
  const mockGraphFetch = async (url, opts) => {
    photoCalls++;
    lastUrl = String(url);
    lastBody = opts?.body;
    return { ok: true, status: 200, async json() { return { id: 'photo_99', post_id: '123456789_99' }; } };
  };

  const db = createMockStateDb();
  const m1 = await publishMatchStatCardsToFacebook({
    db,
    matches: [sampleMatch],
    env: fbEnv,
    fetchImpl: mockGraphFetch,
    renderPngImpl: async () => fakePng,
    logger: noopLogger,
  });
  const m2 = await publishMatchStatCardsToFacebook({
    db,
    matches: [sampleMatch],
    env: fbEnv,
    fetchImpl: mockGraphFetch,
    renderPngImpl: async () => fakePng,
    logger: noopLogger,
  });
  assert.equal(m1.posted, 1);
  assert.equal(m2.posted, 0, 'Duplicate fixtureId must be deduped in fb_stat_cards');
  assert.equal(photoCalls, 1);
  assert.equal(lastUrl, 'https://graph.facebook.com/v26.0/123456789/photos');
  assert.ok(String(lastBody.get('message') || '').includes('https://fiskasport.com/'));

  const p1 = await publishPlayerCardsToFacebook({
    db,
    players: [samplePlayer],
    env: fbEnv,
    fetchImpl: mockGraphFetch,
    renderPngImpl: async () => fakePng,
    logger: noopLogger,
  });
  const p2 = await publishPlayerCardsToFacebook({
    db,
    players: [samplePlayer],
    env: fbEnv,
    fetchImpl: mockGraphFetch,
    renderPngImpl: async () => fakePng,
    logger: noopLogger,
  });
  assert.equal(p1.posted, 1);
  assert.equal(p2.posted, 0, 'Duplicate player card must be deduped in fb_player_cards');
  assert.equal(photoCalls, 2);
  console.log('PASS [3/4] Mocked Graph API v26.0 /photos upload & Firestore dedupe (fb_stat_cards + fb_player_cards)');

  // 4. Feed post endpoint + token redaction on Graph error
  const feedRes = await publishFeedPostToFacebookPage('ፊስካ ስፖርት ዜና', 'https://fiskasport.com/', {
    pageId: '123456789',
    accessToken: 'EAAG_SECRET_TOKEN',
    fetchImpl: async (url) => {
      assert.equal(String(url), 'https://graph.facebook.com/v26.0/123456789/feed');
      return { ok: true, status: 200, async json() { return { id: '123456789_200' }; } };
    },
  });
  assert.equal(feedRes.ok, true);
  assert.equal(feedRes.postId, '123456789_200');

  const errRes = await publishPhotoToFacebookPage(fakePng, 'test', {
    pageId: '123456789',
    accessToken: 'EAAG_SECRET_TOKEN',
    fetchImpl: async () => ({
      ok: false,
      status: 400,
      async json() { return { error: { message: 'Invalid token EAAG_SECRET_TOKEN' } }; },
    }),
  });
  assert.equal(errRes.ok, false);
  assert.ok(!errRes.description.includes('EAAG_SECRET_TOKEN'), 'Access token must be redacted from error messages');
  console.log('PASS [4/4] Graph API /feed post & access-token redaction on error');
  console.log('ALL FACEBOOK PUBLISHER TESTS PASSED (4/4).');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
