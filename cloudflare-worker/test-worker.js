import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import worker from './src/worker.js';
import { DEFAULT_UPSTREAM_TIMEOUT_MS, resolveRuntimeConfig } from './src/gateway-core.js';
import { resetTokenCacheForTests } from './src/admin-dpo.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function makeUpstreamResponse(content, model = 'full100_sft_v5', status = 200) {
  return new Response(
    JSON.stringify({
      model,
      choices: [{ message: { role: 'assistant', content } }],
    }),
    { status, headers: { 'Content-Type': 'application/json' } }
  );
}

async function main() {
  // 1. OPTIONS CORS preflight
  const optRes = await worker.fetch(new Request('https://leon-ai-gateway.workers.dev/leonAiChat', { method: 'OPTIONS' }), {});
  assert.equal(optRes.status, 204);
  assert.equal(optRes.headers.get('Access-Control-Allow-Origin'), '*');

  // 2. GET /status (configured vs unconfigured)
  const stUnconf = await worker.fetch(new Request('https://leon-ai-gateway.workers.dev/status'), {
    LLM_MODEL_TAG: 'full100_sft_v5',
  });
  assert.equal(stUnconf.status, 200);
  const stUnconfBody = await stUnconf.json();
  assert.deepEqual(stUnconfBody, {
    status: 'ok',
    runtime: 'cloudflare-worker',
    model: 'full100_sft_v5',
    configured: false,
  });

  const stConf = await worker.fetch(new Request('https://leon-ai-gateway.workers.dev/status'), {
    LLM_ENDPOINT_URL: 'https://demo.trycloudflare.com/status',
    LLM_MODEL_TAG: 'full100_sft_v5',
  });
  assert.equal((await stConf.json()).configured, true);
  assert.equal(DEFAULT_UPSTREAM_TIMEOUT_MS, 95000);
  assert.equal(resolveRuntimeConfig({}).timeoutMs, 95000);
  assert.equal(resolveRuntimeConfig({ LLM_TIMEOUT_MS: '95000' }).timeoutMs, 95000);
  assert.equal(resolveRuntimeConfig({ LLM_TIMEOUT_MS: '110000' }).timeoutMs, 110000);

  // 3. Unknown domain rejected with 400 invalid_domain
  const badDomRes = await worker.fetch(
    new Request('https://leon-ai-gateway.workers.dev/leonAiChat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ domain: 'unknown_mode', prompt: 'hello' }),
    }),
    {}
  );
  assert.equal(badDomRes.status, 400);
  const badDomJson = await badDomRes.json();
  assert.equal(badDomJson.status, 'invalid_domain');
  assert.ok(badDomJson.error.includes('leon_sports'));

  // 4. POST / leon_sports translate_news (sentence-split + /status URL normalization + mojibake strip)
  const transUrls = [];
  let transIdx = 0;
  const transRes = await worker.fetch(
    new Request('https://leon-ai-gateway.workers.dev/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        domain: 'leon_sports',
        taskMode: 'translate_news',
        articleContext:
          'Biniam Girmay won the 184 km Stage 3 sprint in Turin. He finished ahead of Jasper Philipsen.',
        prompt: 'Translate to Tigrigna.',
      }),
    }),
    {
      LLM_ENDPOINT_URL: 'https://demo.trycloudflare.com/status',
      LLM_API_KEY: 'secret-tok',
      LLM_MODEL_TAG: 'full100_sft_v5',
      __fetchImpl: async (url, init) => {
        transUrls.push(url);
        assert.equal(init.headers.Authorization, 'Bearer secret-tok');
        transIdx++;
        return transIdx === 1
          ? makeUpstreamResponse('ðŸŽ‰ ቢንያም ግርማይ ኣብ ቱሪን 184 ኪ.ሜ. መበል 3 መድረኽ ተዓዊቱâ€”።')
          : makeUpstreamResponse('ንጃስፐር ፊሊፕሰን ቀዲሙ ቀዳማይ ወጺኡÃ©።\ufffd');
      },
    }
  );
  assert.equal(transRes.status, 200);
  const transJson = await transRes.json();
  assert.equal(transUrls.length, 2);
  assert.equal(transUrls[0], 'https://demo.trycloudflare.com/v1/chat/completions');
  assert.equal(transJson.meta.preserved, true);
  assert.equal(transJson.reply.includes('ðŸ'), false);
  assert.equal(transJson.reply.includes('184'), true);

  // 5. POST /leonAiChat leon_sports brief_3bullets (deterministic sentence-split + Ge'ez headline guard)
  let briefCall = 0;
  const briefRes = await worker.fetch(
    new Request('https://leon-ai-gateway.workers.dev/leonAiChat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        domain: 'leon_sports',
        taskMode: 'brief_3bullets',
        title: 'Arsenal beat Bayern Munich 2-1 - BBC Sport',
        articleContext:
          "Arsenal defeated Bayern Munich 2-1 in London. Bukayo Saka scored at 34'. Gabriel Martinelli scored at 78'.",
        prompt: 'Brief this match.',
      }),
    }),
    {
      LLM_ENDPOINT_URL: 'https://demo.trycloudflare.com',
      LLM_API_KEY: 'secret-tok',
      __fetchImpl: async () => {
        briefCall++;
        const replies = [
          'ኣርሰናል ንባየርን ሙኒክ 2-1 ስዒራታ።',
          'ኣርሰናል ኣብ ለንደን ንባየርን ሙኒክ 2-1 ስዒራታ።',
          'ቡካዮ ሳካ ኣብ 34 ደቒቕ ሽቶ ኣመዝጊቡ።',
          'ጋብሪኤል ማርቲነሊ ኣብ 78 ደቒቕ ዓወት ኣረጋጊጹ።',
        ];
        return makeUpstreamResponse(replies[briefCall - 1]);
      },
    }
  );
  assert.equal(briefRes.status, 200);
  const briefJson = await briefRes.json();
  assert.equal(briefCall, 4);
  assert.equal(briefJson.brief.mode, 'sentence_split_deterministic');
  assert.equal(briefJson.brief.bullets.length, 3);
  assert.equal(briefJson.meta.preserved, true);

  // 6. POST /leonAiChat leon_sports grounded_qa (tightened directive + articleContext)
  let capturedQaBody = null;
  const qaRes = await worker.fetch(
    new Request('https://leon-ai-gateway.workers.dev/leonAiChat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        domain: 'leon_sports',
        taskMode: 'grounded_qa',
        language: 'ti',
        articleContext: 'ኣብ ከተማ ቫለንስያ፡ ኣሮን ክፍለ ብ59 ደቒቕን 14 ካልኢትን ተዓዊቱ።',
        prompt: 'ኣሮን ክፍለ ኣብ ኣየነይቲ ከተማን ብኸመይ ግዜን ተዓዊቱ፧',
      }),
    }),
    {
      LLM_ENDPOINT_URL: 'https://demo.trycloudflare.com',
      __fetchImpl: async (_, init) => {
        capturedQaBody = JSON.parse(init.body);
        return makeUpstreamResponse('ኣሮን ክፍለ ኣብ ከተማ ቫለንስያ ብ59 ደቒቕን 14 ካልኢትን ተዓዊቱ።');
      },
    }
  );
  assert.equal(qaRes.status, 200);
  assert.equal(capturedQaBody.temperature, 0.0);
  assert.ok(capturedQaBody.messages[0].content.includes('EVERY part'));
  assert.ok(capturedQaBody.messages[1].content.includes('ቫለንስያ'));

  // 7. Sleeping GPU (503 upstream) returns clean bilingual 503 gpu_sleeping
  const sleepRes = await worker.fetch(
    new Request('https://leon-ai-gateway.workers.dev/leonAiChat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ domain: 'leon_sports', prompt: 'ሰላም', language: 'ti' }),
    }),
    {
      LLM_ENDPOINT_URL: 'https://sleeping.trycloudflare.com',
      __fetchImpl: async () => new Response('Tunnel offline', { status: 530 }),
    }
  );
  assert.equal(sleepRes.status, 503);
  const sleepJson = await sleepRes.json();
  assert.equal(sleepJson.status, 'gpu_sleeping');
  assert.ok(sleepJson.error.includes('ደቂሱ'));

  // 8. GET /sportsScores (TheSportsDB normalization + Tigrigna club mapping + Cache-Control)
  const scoresRes = await worker.fetch(
    new Request('https://leon-ai-gateway.workers.dev/sportsScores?league=pl'),
    {
      __fetchImpl: async (url) => {
        if (String(url).includes('eventspastleague')) {
          return new Response(
            JSON.stringify({
              events: [
                {
                  idEvent: '101',
                  strHomeTeam: 'Arsenal',
                  strAwayTeam: 'Chelsea',
                  intHomeScore: '2',
                  intAwayScore: '1',
                  dateEvent: '2026-12-12',
                  strTime: '15:00:00',
                  strVenue: 'Emirates Stadium',
                  strStatus: 'Match Finished',
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (String(url).includes('eventsnextleague')) {
          return new Response(
            JSON.stringify({
              events: [
                {
                  idEvent: '102',
                  strHomeTeam: 'Liverpool',
                  strAwayTeam: 'Manchester City',
                  intHomeScore: null,
                  intAwayScore: null,
                  dateEvent: '2026-12-19',
                  strTime: '17:30:00',
                  strVenue: 'Anfield',
                  strStatus: 'Not Started',
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(
          JSON.stringify({
            table: [
              { intRank: '1', strTeam: 'Arsenal', intPlayed: '16', intWin: '12', intDraw: '2', intLoss: '2', intGoalDifference: '24', intPoints: '38', strForm: 'WWWDW' },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      },
    }
  );
  assert.equal(scoresRes.status, 200);
  assert.ok((scoresRes.headers.get('Cache-Control') || '').includes('max-age=600'));
  const scoresJson = await scoresRes.json();
  assert.equal(scoresJson.ok, true);
  assert.equal(scoresJson.provider, 'thesportsdb');
  assert.equal(scoresJson.recent[0].homeTeamTi, 'ኣርሰናል');
  assert.equal(scoresJson.recent[0].awayTeamTi, 'ቸልሲ');
  assert.equal(scoresJson.recent[0].homeScore, 2);
  assert.equal(scoresJson.upcoming[0].homeTeamTi, 'ሊቨርፑል');
  assert.equal(scoresJson.table[0].points, 38);

  // 9. Zero-purge check across cloudflare-worker files
  const blockedTerms = [
    [112, 104, 97, 114, 109, 97, 99, 121],
    [112, 104, 97, 114, 109, 97, 99, 105, 115, 116],
    [104, 101, 97, 108, 116, 104],
    [109, 101, 100, 105, 99, 97, 108],
    [99, 108, 105, 110, 105, 99, 97, 108],
    [100, 111, 115, 97, 103, 101],
    [109, 101, 100, 105, 99, 97, 116, 105, 111, 110],
  ].map((codes) => String.fromCharCode(...codes));
  const forbidden = new RegExp(`(?:${blockedTerms.join('|')})`, 'i');
  for (const rel of ['src/gateway-core.js', 'src/sports-scores.js', 'src/live-pl.js', 'src/admin-dpo.js', 'src/worker.js', 'wrangler.toml', 'package.json', 'test-worker.js']) {
    const txt = fs.readFileSync(path.join(__dirname, rel), 'utf8');
    assert.equal(forbidden.test(txt), false, `Forbidden token found in ${rel}`);
  }

  // 10. Scheduled Cron Trigger dispatches sync-sports-fast.yml / sync-sports-feed.yml cleanly
  const skipCron = await worker.scheduled({ cron: '17 */2 * * *' }, {});
  assert.equal(skipCron.ok, true);
  assert.equal(skipCron.skipped, true);
  assert.equal(skipCron.workflowFile, 'sync-sports-feed.yml');

  const dispatched = [];
  const feedCron = await worker.scheduled(
    { cron: '17 */2 * * *' },
    {
      GITHUB_DISPATCH_TOKEN: 'ghp_test',
      GITHUB_REPO: 'benyunama/tigrigna-firebase-hub',
      __fetchImpl: async (url, init) => {
        dispatched.push({ url, method: init.method, auth: init.headers.Authorization, body: JSON.parse(init.body) });
        return new Response(null, { status: 204 });
      },
    }
  );
  assert.equal(feedCron.ok, true);
  assert.equal(feedCron.status, 204);
  assert.equal(
    dispatched[0].url,
    'https://api.github.com/repos/benyunama/tigrigna-firebase-hub/actions/workflows/sync-sports-feed.yml/dispatches'
  );
  assert.deepEqual(dispatched[0].body, { ref: 'main' });

  const fastCron = await worker.scheduled(
    { cron: '7,37 * * * *' },
    {
      GITHUB_DISPATCH_TOKEN: 'ghp_test',
      GITHUB_REPO: 'benyunama/tigrigna-firebase-hub',
      __fetchImpl: async (url) => {
        dispatched.push({ url });
        return new Response(null, { status: 204 });
      },
    }
  );
  assert.equal(fastCron.ok, true);
  assert.equal(fastCron.workflowFile, 'sync-sports-fast.yml');

  // 11. GET /live-pl returns live & halftime matches across PL, La Liga (PD), and Serie A (SA) + 60s cache + soft-fail
  const liveRes = await worker.fetch(
    new Request('https://leon-ai-gateway.workers.dev/live-pl'),
    {
      __fetchImpl: async (u) => {
        const urlStr = String(u);
        if (urlStr.includes('esp.1/scoreboard')) {
          return new Response(
            JSON.stringify({
              events: [
                {
                  id: '801',
                  competitions: [
                    {
                      status: { displayClock: "72'", type: { state: 'in', name: 'STATUS_IN_PROGRESS', shortDetail: "72'" } },
                      competitors: [
                        { homeAway: 'home', score: '1', team: { id: '86', shortDisplayName: 'Real Madrid' } },
                        { homeAway: 'away', score: '1', team: { id: '83', shortDisplayName: 'Barcelona' } },
                      ],
                      details: [],
                    },
                  ],
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (urlStr.includes('ita.1/scoreboard') || urlStr.includes('uefa.champions/scoreboard')) {
          return new Response(JSON.stringify({ events: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
        assert.ok(urlStr.includes('eng.1/scoreboard'));
        return new Response(
          JSON.stringify({
            events: [
              {
                id: '701',
                competitions: [
                  {
                    status: { displayClock: "63'", type: { state: 'in', name: 'STATUS_IN_PROGRESS', shortDetail: "63'" } },
                    competitors: [
                      { homeAway: 'home', score: '2', team: { id: '359', shortDisplayName: 'Arsenal' } },
                      { homeAway: 'away', score: '1', team: { id: '382', shortDisplayName: 'Man City' } },
                    ],
                    details: [
                      {
                        scoringPlay: true,
                        penaltyKick: false,
                        ownGoal: false,
                        clock: { displayValue: "23'" },
                        team: { id: '359' },
                        athletesInvolved: [{ shortName: 'B. Saka' }],
                      },
                      {
                        scoringPlay: true,
                        penaltyKick: true,
                        ownGoal: false,
                        clock: { displayValue: "51'" },
                        team: { id: '382' },
                        athletesInvolved: [{ shortName: 'E. Haaland' }],
                      },
                      {
                        scoringPlay: false,
                        yellowCard: true,
                        clock: { displayValue: "55'" },
                        team: { id: '359' },
                        athletesInvolved: [{ shortName: 'D. Rice' }],
                      },
                    ],
                  },
                ],
              },
              {
                id: '702',
                competitions: [
                  {
                    status: { displayClock: "45'", type: { state: 'in', name: 'STATUS_HALFTIME', shortDetail: 'HT' } },
                    competitors: [
                      { homeAway: 'home', score: '0', team: { id: '364', shortDisplayName: 'Liverpool' } },
                      { homeAway: 'away', score: '0', team: { id: '363', shortDisplayName: 'Chelsea' } },
                    ],
                    details: [],
                  },
                ],
              },
              {
                id: '703',
                competitions: [
                  {
                    status: { displayClock: "90'", type: { state: 'post', name: 'STATUS_FULL_TIME', shortDetail: 'FT' } },
                    competitors: [
                      { homeAway: 'home', score: '3', team: { id: '360', shortDisplayName: 'Man United' } },
                      { homeAway: 'away', score: '0', team: { id: '368', shortDisplayName: 'Everton' } },
                    ],
                  },
                ],
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      },
    }
  );
  assert.equal(liveRes.status, 200);
  assert.equal(liveRes.headers.get('Access-Control-Allow-Origin'), '*');
  assert.equal(liveRes.headers.get('Cache-Control'), 'public, max-age=60');
  const liveJson = await liveRes.json();
  assert.ok(liveJson.updatedAt);
  assert.deepEqual(liveJson.leagues, ['PL', 'PD', 'SA', 'CL']);
  assert.equal(liveJson.live.length, 3);
  assert.equal(liveJson.live[0].comp, 'PL');
  assert.equal(liveJson.live[0].home, 'Arsenal');
  assert.equal(liveJson.live[0].awayScore, 1);
  assert.equal(liveJson.live[0].clock, "63'");
  assert.equal(liveJson.live[0].state, 'IN_PLAY');
  assert.equal(liveJson.live[0].scorers.length, 2);
  assert.equal(liveJson.live[0].scorers[0].player, 'B. Saka');
  assert.equal(liveJson.live[0].scorers[0].team, 'h');
  assert.equal(liveJson.live[0].scorers[1].penalty, true);
  assert.equal(liveJson.live[0].scorers[1].team, 'a');
  assert.equal(liveJson.live[1].clock, 'HT');
  assert.equal(liveJson.live[1].state, 'PAUSED');
  assert.equal(liveJson.live[2].comp, 'PD');
  assert.equal(liveJson.live[2].home, 'Real Madrid');

  // Soft-fail on upstream error returns HTTP 200 with live: []
  const liveErrRes = await worker.fetch(
    new Request('https://leon-ai-gateway.workers.dev/live-pl'),
    {
      __fetchImpl: async () => {
        throw new Error('upstream timeout');
      },
    }
  );
  assert.equal(liveErrRes.status, 200);
  const liveErrJson = await liveErrRes.json();
  assert.deepEqual(liveErrJson.live, []);
  assert.ok(liveErrJson.updatedAt);

  // 12. Admin Inline Editor & DPO Training Logger (/api/admin/*)
  resetTokenCacheForTests();
  const optAdmin = await worker.fetch(
    new Request('https://leon-ai-gateway.workers.dev/api/admin/edit-article', { method: 'OPTIONS' }),
    {}
  );
  assert.equal(optAdmin.status, 204);
  assert.ok((optAdmin.headers.get('Access-Control-Allow-Headers') || '').includes('Authorization'));
  assert.ok((optAdmin.headers.get('Access-Control-Expose-Headers') || '').includes('X-Dpo-Count'));

  // Missing ADMIN_API_KEY secret -> 503
  const noSecretRes = await worker.fetch(
    new Request('https://leon-ai-gateway.workers.dev/api/admin/export-dpo', { method: 'GET' }),
    {}
  );
  assert.equal(noSecretRes.status, 503);

  // Missing / wrong Bearer -> 401
  const noAuthRes = await worker.fetch(
    new Request('https://leon-ai-gateway.workers.dev/api/admin/edit-article', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ articleId: 'art1', tiBody: 'test' }),
    }),
    { ADMIN_API_KEY: 'super-secret-admin-key' }
  );
  assert.equal(noAuthRes.status, 401);

  const badAuthRes = await worker.fetch(
    new Request('https://leon-ai-gateway.workers.dev/api/admin/hide-article', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer wrong-key' },
      body: JSON.stringify({ articleId: 'art1' }),
    }),
    { ADMIN_API_KEY: 'super-secret-admin-key' }
  );
  assert.equal(badAuthRes.status, 401);

  // Generate a real ephemeral RSA keypair to test genuine Web Crypto RS256 JWT signing
  const kp = await crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true,
    ['sign', 'verify']
  );
  const pkcs8Buf = await crypto.subtle.exportKey('pkcs8', kp.privateKey);
  const pemBody = Buffer.from(pkcs8Buf).toString('base64').match(/.{1,64}/g).join('\n');
  const testPem = `-----BEGIN PRIVATE KEY-----\n${pemBody}\n-----END PRIVATE KEY-----`;
  const testSaJson = JSON.stringify({
    project_id: 'tigrigna-heritage-hub',
    client_email: 'worker-test@tigrigna-heritage-hub.iam.gserviceaccount.com',
    private_key: testPem,
    token_uri: 'https://oauth2.googleapis.com/token',
  });

  // In-memory mock Firestore REST backend
  const fsArticles = new Map([
    [
      'art1',
      {
        enTitle: { stringValue: 'Arsenal beat Chelsea 2-1' },
        enBody: { stringValue: 'Arsenal defeated Chelsea 2-1 at Emirates.' },
        tiTitle: { stringValue: 'ኣርሰናል ንቸልሲ 2-1 ስዒራ' },
        tiBody: { stringValue: 'ኣርሰናል ንቸልሲ 2-1 ብምስዓር ዓወት ኣመዝጊባ።' },
        modelTag: { stringValue: 'full100_sft_v5' },
        src: { stringValue: 'BBC Sport' },
        tag: { stringValue: 'BBC' },
        sourceType: { stringValue: 'rss' },
      },
    ],
  ]);
  const fsDpo = new Map();
  let oauthCalls = 0;

  const mockAdminFetch = async (rawUrl, init = {}) => {
    const u = new URL(String(rawUrl));
    if (u.hostname === 'oauth2.googleapis.com') {
      oauthCalls += 1;
      const params = new URLSearchParams(String(init.body || ''));
      const assertion = params.get('assertion') || '';
      const parts = assertion.split('.');
      assert.equal(parts.length, 3);
      // Verify RS256 signature using public key
      const sigBytes = Buffer.from(parts[2].replace(/-/g, '+').replace(/_/g, '/'), 'base64');
      const verified = await crypto.subtle.verify(
        'RSASSA-PKCS1-v1_5',
        kp.publicKey,
        sigBytes,
        new TextEncoder().encode(`${parts[0]}.${parts[1]}`)
      );
      assert.equal(verified, true, 'Service account JWT RS256 signature must verify');
      return new Response(JSON.stringify({ access_token: 'ya29.mock-token', expires_in: 3600 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    assert.equal(init.headers?.Authorization, 'Bearer ya29.mock-token');
    const pathAfterDocs = u.pathname.split('/documents/')[1] || '';

    if (pathAfterDocs.startsWith('apps/sports/articles/')) {
      const id = decodeURIComponent(pathAfterDocs.slice('apps/sports/articles/'.length));
      if ((init.method || 'GET') === 'GET') {
        const fields = fsArticles.get(id);
        if (!fields) return new Response('Not Found', { status: 404 });
        return new Response(JSON.stringify({ name: `projects/tigrigna-heritage-hub/databases/(default)/documents/${pathAfterDocs}`, fields }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (init.method === 'PATCH') {
        const prev = fsArticles.get(id);
        if (!prev) return new Response('Not Found', { status: 404 });
        const incoming = JSON.parse(init.body).fields || {};
        fsArticles.set(id, { ...prev, ...incoming });
        return new Response(JSON.stringify({ fields: fsArticles.get(id) }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
    }

    if (pathAfterDocs === 'apps/sports/dpo_pairs' && (init.method || 'GET') === 'GET') {
      const allEntries = [...fsDpo.entries()];
      const pt = u.searchParams.get('pageToken') || '';
      const slice = pt === 'p2' ? allEntries.slice(1) : allEntries.slice(0, 1);
      const nextPageToken = !pt && allEntries.length > 1 ? 'p2' : undefined;
      return new Response(
        JSON.stringify({
          documents: slice.map(([id, fields]) => ({
            name: `projects/tigrigna-heritage-hub/databases/(default)/documents/apps/sports/dpo_pairs/${id}`,
            fields,
          })),
          ...(nextPageToken ? { nextPageToken } : {}),
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (pathAfterDocs.startsWith('apps/sports/dpo_pairs/')) {
      const id = decodeURIComponent(pathAfterDocs.slice('apps/sports/dpo_pairs/'.length));
      if ((init.method || 'GET') === 'GET') {
        const fields = fsDpo.get(id);
        if (!fields) return new Response('Not Found', { status: 404 });
        return new Response(JSON.stringify({ fields }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (init.method === 'PATCH') {
        const incoming = JSON.parse(init.body).fields || {};
        fsDpo.set(id, incoming);
        return new Response(JSON.stringify({ fields: incoming }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
    }

    return new Response('Unhandled path: ' + pathAfterDocs, { status: 404 });
  };

  const adminEnv = {
    ADMIN_API_KEY: 'super-secret-admin-key',
    FIREBASE_SERVICE_ACCOUNT_JSON: testSaJson,
    __fetchImpl: mockAdminFetch,
  };

  // 12a. First edit patches article and logs original v5 output as rejected
  const edit1Res = await worker.fetch(
    new Request('https://leon-ai-gateway.workers.dev/api/admin/edit-article', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer super-secret-admin-key' },
      body: JSON.stringify({
        articleId: 'art1',
        tiTitle: 'ኣርሰናል ንቸልሲ 2ብ1 ስዒራታ',
        tiBody: 'ኣርሰናል ኣብ ሜዳኣ ንቸልሲ 2ብ1 ስዒራታ።',
        errorTag: 'grammar',
      }),
    }),
    adminEnv
  );
  assert.equal(edit1Res.status, 200);
  const edit1Json = await edit1Res.json();
  assert.equal(edit1Json.ok, true);
  assert.equal(edit1Json.preservedOriginalRejected, false);
  assert.equal(edit1Json.dpo.rejectedTiBody, 'ኣርሰናል ንቸልሲ 2-1 ብምስዓር ዓወት ኣመዝጊባ።');
  assert.equal(edit1Json.dpo.chosenTiBody, 'ኣርሰናል ኣብ ሜዳኣ ንቸልሲ 2ብ1 ስዒራታ።');
  assert.equal(edit1Json.dpo.errorTag, 'GRAMMAR');
  assert.equal(fsArticles.get('art1').humanEdited.booleanValue, true);
  assert.equal(fsArticles.get('art1').tiSummary.stringValue, 'ኣርሰናል ኣብ ሜዳኣ ንቸልሲ 2ብ1 ስዒራታ።');
  assert.equal(fsArticles.get('art1').originalTiBody.stringValue, 'ኣርሰናል ንቸልሲ 2-1 ብምስዓር ዓወት ኣመዝጊባ።');
  assert.equal(oauthCalls, 1);

  // 12b. Repeat edit preserves original rejectedTiBody & createdAt AND reuses cached OAuth token
  const origCreatedAt = edit1Json.dpo.createdAt;
  const edit2Res = await worker.fetch(
    new Request('https://leon-ai-gateway.workers.dev/api/admin/edit-article', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer super-secret-admin-key' },
      body: JSON.stringify({
        articleId: 'art1',
        tiTitle: 'ኣርሰናል ንቸልሲ 2ብ1 ስዒራታ',
        tiBody: 'ኣርሰናል ኣብ ስታድዮም ኤምሬትስ ንቸልሲ 2ብ1 ስዒራታ።',
        errorTag: 'TONE',
      }),
    }),
    adminEnv
  );
  assert.equal(edit2Res.status, 200);
  const edit2Json = await edit2Res.json();
  assert.equal(edit2Json.preservedOriginalRejected, true);
  assert.equal(edit2Json.dpo.rejectedTiBody, 'ኣርሰናል ንቸልሲ 2-1 ብምስዓር ዓወት ኣመዝጊባ።');
  assert.equal(edit2Json.dpo.chosenTiBody, 'ኣርሰናል ኣብ ስታድዮም ኤምሬትስ ንቸልሲ 2ብ1 ስዒራታ።');
  assert.equal(edit2Json.dpo.createdAt, origCreatedAt);
  assert.equal(edit2Json.dpo.errorTag, 'TONE');
  assert.equal(fsArticles.get('art1').originalTiBody.stringValue, 'ኣርሰናል ንቸልሲ 2-1 ብምስዓር ዓወት ኣመዝጊባ።');
  assert.equal(oauthCalls, 1, 'OAuth2 access token must be cached in-memory');

  // 12c. Hide article sets hidden: true and translationStatus: 'hidden_by_admin'
  const hideRes = await worker.fetch(
    new Request('https://leon-ai-gateway.workers.dev/api/admin/hide-article', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer super-secret-admin-key' },
      body: JSON.stringify({ articleId: 'art1', reason: 'duplicate_wire' }),
    }),
    adminEnv
  );
  assert.equal(hideRes.status, 200);
  const hideJson = await hideRes.json();
  assert.equal(hideJson.hidden, true);
  assert.equal(fsArticles.get('art1').hidden.booleanValue, true);
  assert.equal(fsArticles.get('art1').translationStatus.stringValue, 'hidden_by_admin');

  // 12d. Export DPO paginates & returns valid JSONL + countOnly mode
  fsDpo.set('art2', {
    articleId: { stringValue: 'art2' },
    enTitle: { stringValue: 'Liverpool draw 1-1' },
    enSnippet: { stringValue: 'Liverpool drew 1-1 with City.' },
    rejectedTiTitle: { stringValue: '' },
    rejectedTiBody: { stringValue: 'ሊቨርፑል 1-1 ተፈላልያ።' },
    chosenTiTitle: { stringValue: '' },
    chosenTiBody: { stringValue: 'ሊቨርፑልን ማንቸስተር ሲቲን 1ብ1 ማዕረ ወጺአን።' },
    errorTag: { stringValue: 'ENTITY' },
    modelTag: { stringValue: 'full100_sft_v5' },
    createdAt: { stringValue: '2026-12-16T06:00:00.000Z' },
    updatedAt: { stringValue: '2026-12-16T06:05:00.000Z' },
  });

  const countRes = await worker.fetch(
    new Request('https://leon-ai-gateway.workers.dev/api/admin/export-dpo?countOnly=1', {
      method: 'GET',
      headers: { Authorization: 'Bearer super-secret-admin-key' },
    }),
    adminEnv
  );
  assert.equal(countRes.status, 200);
  assert.deepEqual(await countRes.json(), { ok: true, count: 2 });

  const expRes = await worker.fetch(
    new Request('https://leon-ai-gateway.workers.dev/api/admin/export-dpo', {
      method: 'GET',
      headers: { Authorization: 'Bearer super-secret-admin-key' },
    }),
    adminEnv
  );
  assert.equal(expRes.status, 200);
  assert.ok((expRes.headers.get('Content-Type') || '').includes('application/x-ndjson'));
  assert.equal(expRes.headers.get('X-Dpo-Count'), '2');
  const expLines = (await expRes.text()).trim().split('\n').map((l) => JSON.parse(l));
  assert.equal(expLines.length, 2);
  assert.ok(expLines.some((r) => r.articleId === 'art1' && r.chosen.includes('ኤምሬትስ') && r.rejected.includes('2-1') && r.prompt.includes('Arsenal')));
  assert.ok(expLines.some((r) => r.articleId === 'art2' && r.errorTag === 'ENTITY'));

  // 13. Edge SEO (/n/{id}, /hub/{slug}), dynamic /sitemap.xml, /news-sitemap.xml & /robots.txt
  const hubsJson = JSON.parse(fs.readFileSync(path.resolve(__dirname, '..', 'config', 'hubs.json'), 'utf8'));
  const { HUBS_CATALOG } = await import('./src/hubs-data.js');
  assert.equal(HUBS_CATALOG.length, hubsJson.hubs.length, 'hubs-data.js must stay in 100% parity with config/hubs.json');
  assert.equal(HUBS_CATALOG.length, 20);

  const seoNowMs = Date.parse('2026-12-25T12:00:00Z');
  const recentIso = '2026-12-25T06:00:00.000Z'; // 6h old (< 48h)
  const oldIso = '2026-12-20T10:00:00.000Z';    // > 48h old
  const mockShellHtml = '<!DOCTYPE html><html lang="en"><head><title>Old</title><link rel="canonical" href="https://fiskasport.com/"></head><body><section id="articleView" class="art-view hide" aria-label="Article reader"></section></body></html>';
  const mockSeoFetch = async (url) => {
    const u = String(url);
    if (u.endsWith('/index.html')) {
      return new Response(mockShellHtml, { status: 200, headers: { 'Content-Type': 'text/html' } });
    }
    if (u.includes('/articles/art_recent_1')) {
      return new Response(
        JSON.stringify({
          name: 'projects/tigrigna-heritage-hub/databases/(default)/documents/apps/sports/articles/art_recent_1',
          fields: {
            tiTitle: { stringValue: 'ኣርሰናል ንሊቨርፑል 2ብ1 ስዒራ' },
            tiBody: { stringValue: 'ኣርሰናል ኣብ ፕሪምየር ሊግ ንሊቨርፑል 2ብ1 ብምስዓር ኣብ ቅድድም ዋንጫ ቀዳመይቲ ኮይና ኣላ።' },
            publishedAt: { stringValue: recentIso },
            updatedAt: { stringValue: recentIso },
            src: { stringValue: 'BBC Sport' },
            tag: { stringValue: 'BBC' },
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (u.includes('/articles?pageSize=')) {
      return new Response(
        JSON.stringify({
          documents: [
            {
              name: 'projects/tigrigna-heritage-hub/databases/(default)/documents/apps/sports/articles/art_recent_1',
              fields: {
                tiTitle: { stringValue: 'ኣርሰናል ንሊቨርፑል 2ብ1 ስዒራ' },
                tiBody: { stringValue: 'ኣርሰናል ኣብ ፕሪምየር ሊግ ንሊቨርፑል 2ብ1 ስዒራ።' },
                publishedAt: { stringValue: recentIso },
                updatedAt: { stringValue: recentIso },
              },
            },
            {
              name: 'projects/tigrigna-heritage-hub/databases/(default)/documents/apps/sports/articles/art_old_2',
              fields: {
                tiTitle: { stringValue: 'ቢንያም ግርማይ ኣብ ቱር ደ ፍራንስ' },
                tiBody: { stringValue: 'ቢንያም ግርማይ ዓቢ ዓወት ኣመዝጊቡ።' },
                publishedAt: { stringValue: oldIso },
                updatedAt: { stringValue: oldIso },
              },
            },
            {
              name: 'projects/tigrigna-heritage-hub/databases/(default)/documents/apps/sports/articles/art_hidden_3',
              fields: {
                hidden: { booleanValue: true },
                tiBody: { stringValue: 'Hidden draft' },
                publishedAt: { stringValue: recentIso },
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response('Not Found', { status: 404 });
  };
  const seoEnv = { __fetchImpl: mockSeoFetch, __nowMs: seoNowMs };

  // 13a. /n/{id} edge HTML injection (lang="ti", canonical, NewsArticle JSON-LD with exact ISO datePublished even < 48h)
  const artSeoRes = await worker.fetch(new Request('https://fiskasport.com/n/art_recent_1'), seoEnv);
  assert.equal(artSeoRes.status, 200);
  const artHtml = await artSeoRes.text();
  assert.ok(artHtml.includes('<html lang="ti">'), '/n/{id} must enforce <html lang="ti">');
  assert.ok(artHtml.includes('<link rel="canonical" href="https://fiskasport.com/n/art_recent_1">'));
  assert.ok(artHtml.includes('<meta property="og:type" content="article">'));
  const ldMatch = artHtml.match(/<script type="application\/ld\+json">\s*([\s\S]*?)\s*<\/script>/);
  assert.ok(ldMatch, '/n/{id} must include NewsArticle JSON-LD');
  const ldObj = JSON.parse(ldMatch[1]);
  assert.equal(ldObj['@type'], 'NewsArticle');
  assert.equal(ldObj.datePublished, recentIso, 'NewsArticle JSON-LD must preserve exact ISO datePublished even when < 48h');
  assert.equal(ldObj.inLanguage, 'ti');
  assert.equal(ldObj.mainEntityOfPage['@id'], 'https://fiskasport.com/n/art_recent_1');

  // 13b. /hub/{slug} rendering, metadata, and 404 for unknown slug
  const hubRes = await worker.fetch(new Request('https://fiskasport.com/hub/arsenal'), seoEnv);
  assert.equal(hubRes.status, 200);
  const hubHtml = await hubRes.text();
  assert.ok(hubHtml.includes('<html lang="ti">'));
  assert.ok(hubHtml.includes('ኣርሰናል (Arsenal)'));
  assert.ok(hubHtml.includes('<link rel="canonical" href="https://fiskasport.com/hub/arsenal">'));
  assert.ok(hubHtml.includes('"@type": "CollectionPage"'));

  const badHubRes = await worker.fetch(new Request('https://fiskasport.com/hub/unknown-club-xyz'), seoEnv);
  assert.equal(badHubRes.status, 404);

  // 13c. /sitemap.xml, /news-sitemap.xml (48h window + <news:language>ti</news:language>), and /robots.txt
  const smRes = await worker.fetch(new Request('https://fiskasport.com/sitemap.xml'), seoEnv);
  assert.equal(smRes.status, 200);
  const smXml = await smRes.text();
  assert.ok(smXml.includes('<loc>https://fiskasport.com/</loc>'));
  assert.ok(smXml.includes('<loc>https://fiskasport.com/hub/arsenal</loc>'));
  assert.ok(smXml.includes('<loc>https://fiskasport.com/hub/biniam-girmay</loc>'));
  assert.ok(smXml.includes('<loc>https://fiskasport.com/n/art_recent_1</loc>'));
  assert.ok(smXml.includes('<loc>https://fiskasport.com/n/art_old_2</loc>'));
  assert.ok(!smXml.includes('art_hidden_3'), 'Hidden articles must not appear in sitemap.xml');

  const nsmRes = await worker.fetch(new Request('https://fiskasport.com/news-sitemap.xml'), seoEnv);
  assert.equal(nsmRes.status, 200);
  const nsmXml = await nsmRes.text();
  assert.ok(nsmXml.includes('xmlns:news="http://www.google.com/schemas/sitemap-news/0.9"'));
  assert.ok(nsmXml.includes('<news:language>ti</news:language>'));
  assert.ok(nsmXml.includes('<loc>https://fiskasport.com/n/art_recent_1</loc>'));
  assert.ok(!nsmXml.includes('art_old_2'), 'Articles older than 48h must be excluded from news-sitemap.xml');
  assert.ok(!nsmXml.includes('art_hidden_3'), 'Hidden articles must be excluded from news-sitemap.xml');

  const robRes = await worker.fetch(new Request('https://fiskasport.com/robots.txt'), seoEnv);
  assert.equal(robRes.status, 200);
  const robTxt = await robRes.text();
  assert.ok(robTxt.includes('Disallow: /chat.html'));
  assert.ok(robTxt.includes('Sitemap: https://fiskasport.com/sitemap.xml'));
  assert.ok(robTxt.includes('Sitemap: https://fiskasport.com/news-sitemap.xml'));

  // 14. Modal GPU Cost Guard: Breaking Radar NEWS_COOLDOWN_MS = 45m, FAST_COOLDOWN_MS = 3m
  const { NEWS_COOLDOWN_MS, FAST_COOLDOWN_MS } = await import('./src/breaking-radar.js');
  assert.equal(NEWS_COOLDOWN_MS, 45 * 60 * 1000, 'Breaking Radar NEWS_COOLDOWN_MS must be 45 minutes to batch Modal wakes');
  assert.equal(FAST_COOLDOWN_MS, 3 * 60 * 1000, 'Breaking Radar FAST_COOLDOWN_MS ($0 GPU) must remain 3 minutes');

  console.log('\n=== SAMPLE EDGE-INJECTED NewsArticle JSON-LD (/n/art_recent_1) ===');
  console.log(JSON.stringify(ldObj, null, 2));
  console.log('\nALL Cloudflare Worker LEON AI gateway, Edge SEO & Radar Cooldown unit tests PASSED (14/14).');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
