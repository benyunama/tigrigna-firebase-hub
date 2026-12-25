/**
 * LEON AI Multi-Domain Tigrigna LLM Gateway — Cloudflare Worker (`leon-ai-gateway`)
 * ---------------------------------------------------------------------------------
 * Routes `POST /` and `POST /leonAiChat` (plus `GET /status`) to the configured
 * OpenAI-compatible Tigrigna Gemma-4 endpoint with zero Firebase Blaze billing.
 */

import {
  ACTIVE_DOMAINS,
  DEFAULT_MODEL_TAG,
  DOMAIN_PROFILES,
  isValidDomain,
  resolveSportsTaskMode,
  resolveRuntimeConfig,
  buildCompletionsUrl,
  buildChatPayload,
  isSleepingHttpStatus,
  buildSleepingErrorMessage,
  buildUnconfiguredReply,
  postUpstreamCompletion,
  executeTranslateNews,
  executeBrief3Bullets,
} from './gateway-core.js';
import { fetchLeagueScores, SPORTS_LEAGUES } from './sports-scores.js';
import { fetchLivePlScoreboard } from './live-pl.js';
import { handleAdminRequest, verifyAdminBearer } from './admin-dpo.js';
import { loadRadarState, runBreakingRadar } from './breaking-radar.js';
import {
  handleArticleSeoRequest,
  handleHubSeoRequest,
  handleSitemapXmlRequest,
  handleNewsSitemapXmlRequest,
  handleRobotsTxtRequest,
} from './edge-seo.js';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  'Access-Control-Expose-Headers': 'X-Dpo-Count, Content-Disposition',
};

function jsonResponse(payload, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...CORS_HEADERS,
      ...extraHeaders,
    },
  });
}

export async function handleWorkerRequest(request, env = {}, fetchImpl = fetch, ctx = null) {
  const url = new URL(request.url);
  const pathname = url.pathname.replace(/\/+$/, '') || '/';

  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  if (pathname === '/api/admin/radar-status') {
    const auth = verifyAdminBearer(request, env);
    if (!auth.ok) return jsonResponse({ ok: false, error: auth.error }, auth.status, { 'Cache-Control': 'no-store' });
    if (request.method !== 'GET') return jsonResponse({ ok: false, error: 'Method Not Allowed. Use GET.' }, 405);
    try {
      const bundle = await loadRadarState(env, fetchImpl);
      return jsonResponse(
        {
          ok: true,
          exists: bundle.exists,
          firestoreConfigured: bundle.firestoreConfigured,
          dispatchTokenConfigured: Boolean(String(env?.GITHUB_DISPATCH_TOKEN || '').trim()),
          state: bundle.state,
        },
        200,
        { 'Cache-Control': 'no-store' }
      );
    } catch (err) {
      return jsonResponse({ ok: false, error: err?.message || 'Failed to read radar state.' }, 502, { 'Cache-Control': 'no-store' });
    }
  }

  if (pathname === '/api/admin/radar-run') {
    const auth = verifyAdminBearer(request, env);
    if (!auth.ok) return jsonResponse({ ok: false, error: auth.error }, auth.status, { 'Cache-Control': 'no-store' });
    if (request.method !== 'POST') return jsonResponse({ ok: false, error: 'Method Not Allowed. Use POST.' }, 405);
    const res = await runBreakingRadar(env, fetchImpl);
    return jsonResponse(res, res.ok ? 200 : 502, { 'Cache-Control': 'no-store' });
  }

  if (pathname.startsWith('/api/admin/')) {
    return handleAdminRequest(request, pathname, env, fetchImpl, CORS_HEADERS);
  }

  if (request.method === 'GET' && pathname === '/robots.txt') {
    return handleRobotsTxtRequest();
  }

  if (request.method === 'GET' && pathname === '/sitemap.xml') {
    return handleSitemapXmlRequest(env, fetchImpl);
  }

  if (request.method === 'GET' && pathname === '/news-sitemap.xml') {
    const nowMs = typeof env?.__nowMs === 'number' ? env.__nowMs : Date.now();
    return handleNewsSitemapXmlRequest(env, fetchImpl, nowMs);
  }

  if (request.method === 'GET' && pathname.startsWith('/n/') && pathname.length > 3) {
    const articleId = pathname.slice(3).split('/')[0];
    return handleArticleSeoRequest(articleId, env, fetchImpl);
  }

  if (request.method === 'GET' && pathname.startsWith('/hub/') && pathname.length > 5) {
    const slug = pathname.slice(5).split('/')[0];
    return handleHubSeoRequest(slug, env, fetchImpl);
  }

  if (request.method === 'GET' && (pathname === '/status' || pathname === '/')) {
    const cfg = resolveRuntimeConfig(env);
    return jsonResponse({
      status: 'ok',
      runtime: 'cloudflare-worker',
      model: cfg.modelTag || DEFAULT_MODEL_TAG,
      configured: Boolean(cfg.endpointBase),
    });
  }

  if (request.method === 'GET' && pathname === '/live-pl') {
    const edgeCache = typeof caches !== 'undefined' && caches && caches.default ? caches.default : null;
    const cacheKey = edgeCache ? new Request(`${url.origin}/live-pl`, { method: 'GET' }) : null;
    if (edgeCache && cacheKey) {
      try {
        const cached = await edgeCache.match(cacheKey);
        if (cached) return cached;
      } catch {
        // Ignore cache lookup errors and fetch live upstream.
      }
    }

    const { ok, payload } = await fetchLivePlScoreboard(fetchImpl);
    const resp = jsonResponse(payload, 200, {
      'Cache-Control': ok ? 'public, max-age=60' : 'public, max-age=20',
    });

    if (edgeCache && cacheKey && ok) {
      const putPromise = edgeCache.put(cacheKey, resp.clone()).catch(() => {});
      if (ctx && typeof ctx.waitUntil === 'function') {
        ctx.waitUntil(putPromise);
      } else {
        await putPromise;
      }
    }
    return resp;
  }

  if (request.method === 'GET' && pathname === '/sportsScores') {
    const leagueParam = url.searchParams.get('league') || 'pl';
    const data = await fetchLeagueScores(leagueParam, env, fetchImpl);
    return jsonResponse(
      {
        ...data,
        leagues: Object.values(SPORTS_LEAGUES).map((l) => ({
          key: l.key,
          name: l.name,
          tiName: l.tiName,
          flag: l.flag,
        })),
      },
      200,
      { 'Cache-Control': 'public, max-age=600' }
    );
  }

  if (request.method !== 'POST') {
    return jsonResponse({ ok: false, error: 'Method Not Allowed. Use POST.' }, 405);
  }

  if (pathname !== '/' && pathname !== '/leonAiChat') {
    return jsonResponse({ ok: false, error: 'Not Found. Use POST / or POST /leonAiChat.' }, 404);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ ok: false, error: 'Invalid JSON request body.' }, 400);
  }
  if (!body || typeof body !== 'object') {
    return jsonResponse({ ok: false, error: 'Request body must be a JSON object.' }, 400);
  }

  const rawDomain = typeof body.domain === 'string' ? body.domain.trim() : '';
  if (rawDomain && !isValidDomain(rawDomain)) {
    return jsonResponse(
      {
        ok: false,
        status: 'invalid_domain',
        domain: rawDomain,
        error: `Invalid domain. Active domains are: ${ACTIVE_DOMAINS.join(', ')}.`,
      },
      400
    );
  }

  const domain = rawDomain || 'leon_sports';
  const language = ['ti', 'en', 'bi'].includes(body.language) ? body.language : 'ti';
  const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
  const articleContext = typeof body.articleContext === 'string' ? body.articleContext.trim() : '';
  const taskMode = domain === 'leon_sports' ? resolveSportsTaskMode(body.taskMode).id : 'chat';

  if (!prompt || prompt.length > 4000) {
    return jsonResponse({ ok: false, error: 'prompt must be a non-empty string up to 4000 characters.' }, 400);
  }

  if (articleContext.length > 6000) {
    return jsonResponse({ ok: false, error: 'articleContext must be at most 6000 characters.' }, 400);
  }

  const profile = DOMAIN_PROFILES[domain];
  const { endpointBase, apiKey, modelTag, timeoutMs } = resolveRuntimeConfig({
    LLM_TIMEOUT_MS: '95000',
    ...env,
  });

  if (!endpointBase) {
    return jsonResponse({
      ok: true,
      status: 'endpoint_unconfigured',
      domain: profile.id,
      domainTitle: profile.title,
      taskMode,
      language,
      model: modelTag,
      reply: buildUnconfiguredReply(profile, language),
    });
  }

  const completionsUrl = buildCompletionsUrl(endpointBase);
  if (!completionsUrl) {
    return jsonResponse(
      {
        ok: false,
        status: 'invalid_endpoint_config',
        error: 'LLM_ENDPOINT_URL is not a valid http(s) URL.',
      },
      500
    );
  }

  try {
    if (domain === 'leon_sports' && taskMode === 'translate_news') {
      const sourceToTranslate = articleContext || prompt;
      const result = await executeTranslateNews({
        sourceText: sourceToTranslate,
        modelTag,
        completionsUrl,
        apiKey,
        timeoutMs,
        fetchImpl,
      });
      return jsonResponse({
        ok: true,
        status: 'live',
        domain: profile.id,
        domainTitle: profile.title,
        taskMode,
        language,
        model: result.model,
        reply: result.reply,
        meta: result.meta,
      });
    }

    if (domain === 'leon_sports' && taskMode === 'brief_3bullets') {
      const titleInput = typeof body.title === 'string' ? body.title.trim() : '';
      const bodyInput = articleContext || prompt;
      const result = await executeBrief3Bullets({
        title: titleInput,
        text: bodyInput,
        modelTag,
        completionsUrl,
        apiKey,
        timeoutMs,
        fetchImpl,
      });
      return jsonResponse({
        ok: true,
        status: 'live',
        domain: profile.id,
        domainTitle: profile.title,
        taskMode,
        language,
        model: result.model,
        reply: result.reply,
        brief: result.brief,
        meta: result.meta,
      });
    }

    const payload = buildChatPayload({
      modelTag,
      profile,
      language,
      history: body.history,
      prompt,
      taskMode,
      articleContext,
      temperature: body.temperature,
      maxTokens: body.max_tokens,
    });

    const result = await postUpstreamCompletion({
      completionsUrl,
      apiKey,
      payload,
      timeoutMs,
      fetchImpl,
    });

    return jsonResponse({
      ok: true,
      status: 'live',
      domain: profile.id,
      domainTitle: profile.title,
      taskMode,
      language,
      model: result.model,
      reply: result.reply,
    });
  } catch (err) {
    if (typeof err?.httpStatus === 'number') {
      if (isSleepingHttpStatus(err.httpStatus)) {
        return jsonResponse(
          {
            ok: false,
            status: 'gpu_sleeping',
            domain: profile.id,
            domainTitle: profile.title,
            model: modelTag,
            error: buildSleepingErrorMessage(language),
          },
          503
        );
      }

      if (err.httpStatus === 401 || err.httpStatus === 403) {
        return jsonResponse(
          {
            ok: false,
            status: 'upstream_auth_error',
            error: 'Upstream model authentication failed. Check LLM_API_KEY secret.',
          },
          502
        );
      }

      return jsonResponse(
        {
          ok: false,
          status: 'upstream_error',
          error: `Upstream model error (${err.httpStatus}).`,
        },
        502
      );
    }

    const isTimeout = err && err.name === 'AbortError';
    return jsonResponse(
      {
        ok: false,
        status: isTimeout ? 'gpu_timeout' : 'gpu_sleeping',
        domain: profile.id,
        domainTitle: profile.title,
        model: modelTag,
        error: buildSleepingErrorMessage(language),
      },
      503
    );
  }
}

export async function handleScheduledTrigger(event, env = {}, fetchImpl = fetch) {
  const cron = String(event?.cron || '').trim();
  if (!cron || cron === '*/3 * * * *') {
    return runBreakingRadar(env, fetchImpl);
  }

  const token = String(env?.GITHUB_DISPATCH_TOKEN || '').trim();
  const repo = String(env?.GITHUB_REPO || 'benyunama/tigrigna-firebase-hub').trim();
  const workflowFile = cron === '17 */2 * * *' ? 'sync-sports-feed.yml' : 'sync-sports-fast.yml';

  if (!token) {
    return { ok: true, skipped: true, reason: 'GITHUB_DISPATCH_TOKEN not set', workflowFile, cron };
  }

  const url = `https://api.github.com/repos/${repo}/actions/workflows/${workflowFile}/dispatches`;
  const resp = await fetchImpl(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'Content-Type': 'application/json',
      'User-Agent': 'LEON-Football-Cron/1.0',
      'X-GitHub-Api-Version': '2022-11-28',
    },
    body: JSON.stringify({ ref: 'main' }),
  });

  return {
    ok: resp.ok,
    skipped: false,
    status: resp.status,
    workflowFile,
    cron,
  };
}

export default {
  async fetch(request, env, ctx) {
    const customFetch = typeof env?.__fetchImpl === 'function' ? env.__fetchImpl : fetch;
    return handleWorkerRequest(request, env, customFetch, ctx);
  },
  async scheduled(event, env, ctx) {
    const customFetch = typeof env?.__fetchImpl === 'function' ? env.__fetchImpl : fetch;
    const p = handleScheduledTrigger(event, env, customFetch);
    if (ctx && typeof ctx.waitUntil === 'function') {
      ctx.waitUntil(p);
    }
    return p;
  },
};