import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import worker from './src/worker.js';
import { DEFAULT_UPSTREAM_TIMEOUT_MS, resolveRuntimeConfig } from './src/gateway-core.js';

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
  for (const rel of ['src/gateway-core.js', 'src/sports-scores.js', 'src/live-pl.js', 'src/worker.js', 'wrangler.toml', 'package.json', 'test-worker.js']) {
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

  console.log('ALL Cloudflare Worker LEON AI gateway unit tests PASSED (11/11).');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
