'use strict';

const crypto = require('node:crypto');
const admin = require('firebase-admin');
const { Timestamp } = require('firebase-admin/firestore');
const { onRequest } = require('firebase-functions/v2/https');
const { onSchedule } = require('firebase-functions/v2/scheduler');
const logger = require('firebase-functions/logger');
const {
  ACTIVE_DOMAINS,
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
} = require('./gateway-utils');
const { runSportsFeedSync, serializeArticleDoc } = require('./sports-feed');

if (!admin.apps.length) {
  admin.initializeApp();
}

const LEON_CORS_ORIGINS = [
  'https://tigrigna-heritage-hub.web.app',
  'https://tigrigna-heritage-hub.firebaseapp.com',
  'https://leonapps.web.app',
  'https://appassets.androidplatform.net',
  /^https:\/\/([a-z0-9-]+\.)?leonapps\.com$/,
  /^http:\/\/localhost(:\d+)?$/,
];

function verifyBearerToken(authHeader, expectedToken) {
  if (!expectedToken || typeof authHeader !== 'string' || !authHeader.startsWith('Bearer ')) {
    return false;
  }
  const provided = authHeader.slice('Bearer '.length).trim();
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expectedToken, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

exports.leonAiChat = onRequest(
  {
    region: 'europe-west1',
    timeoutSeconds: 60,
    memory: '256MiB',
    cors: LEON_CORS_ORIGINS,
  },
  async (req, res) => {
    if (req.method !== 'POST') {
      res.status(405).json({ ok: false, error: 'Method Not Allowed. Use POST.' });
      return;
    }

    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const rawDomain = typeof body.domain === 'string' ? body.domain.trim() : '';

    if (rawDomain && !isValidDomain(rawDomain)) {
      res.status(400).json({
        ok: false,
        status: 'invalid_domain',
        domain: rawDomain,
        error: `Invalid domain. Active domains are: ${ACTIVE_DOMAINS.join(', ')}.`,
      });
      return;
    }

    const domain = rawDomain || 'leon_sports';
    const language = ['ti', 'en', 'bi'].includes(body.language) ? body.language : 'ti';
    const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
    const articleContext = typeof body.articleContext === 'string' ? body.articleContext.trim() : '';
    const taskMode = domain === 'leon_sports' ? resolveSportsTaskMode(body.taskMode).id : 'chat';

    if (!prompt || prompt.length > 4000) {
      res.status(400).json({
        ok: false,
        error: 'prompt must be a non-empty string up to 4000 characters.',
      });
      return;
    }

    if (articleContext.length > 6000) {
      res.status(400).json({
        ok: false,
        error: 'articleContext must be at most 6000 characters.',
      });
      return;
    }

    const profile = DOMAIN_PROFILES[domain];
    const { endpointBase, apiKey, modelTag, timeoutMs } = resolveRuntimeConfig(process.env);

    if (!endpointBase) {
      logger.info('leonAiChat called before LLM_ENDPOINT_URL configured', {
        domain: profile.id,
        taskMode,
        language,
        modelTag,
      });
      res.status(200).json({
        ok: true,
        status: 'endpoint_unconfigured',
        domain: profile.id,
        domainTitle: profile.title,
        taskMode,
        language,
        model: modelTag,
        reply: buildUnconfiguredReply(profile, language),
      });
      return;
    }

    const completionsUrl = buildCompletionsUrl(endpointBase);
    if (!completionsUrl) {
      logger.error('Invalid LLM_ENDPOINT_URL configuration', { domain: profile.id });
      res.status(500).json({
        ok: false,
        status: 'invalid_endpoint_config',
        error: 'LLM_ENDPOINT_URL is not a valid http(s) URL.',
      });
      return;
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
        });
        res.status(200).json({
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
        return;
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
        });
        res.status(200).json({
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
        return;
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
      });

      res.status(200).json({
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
        logger.error('LLM upstream HTTP error', {
          status: err.httpStatus,
          domain: profile.id,
          taskMode,
          modelTag,
          errSnippet: err.errSnippet || '',
        });

        if (isSleepingHttpStatus(err.httpStatus)) {
          res.status(503).json({
            ok: false,
            status: 'gpu_sleeping',
            domain: profile.id,
            domainTitle: profile.title,
            model: modelTag,
            error: buildSleepingErrorMessage(language),
          });
          return;
        }

        if (err.httpStatus === 401 || err.httpStatus === 403) {
          res.status(502).json({
            ok: false,
            status: 'upstream_auth_error',
            error: 'Upstream model authentication failed. Check LLM_API_KEY configuration.',
          });
          return;
        }

        res.status(502).json({
          ok: false,
          status: 'upstream_error',
          error: `Upstream model error (${err.httpStatus}).`,
        });
        return;
      }

      const isTimeout = err && err.name === 'AbortError';
      logger.error('leonAiChat upstream connection failure', {
        domain: profile.id,
        taskMode,
        modelTag,
        isTimeout,
        timeoutMs,
        message: err && err.message ? err.message : String(err),
      });
      res.status(503).json({
        ok: false,
        status: isTimeout ? 'gpu_timeout' : 'gpu_sleeping',
        domain: profile.id,
        domainTitle: profile.title,
        model: modelTag,
        error: buildSleepingErrorMessage(language),
      });
    }
  }
);

/**
 * Scheduled cached LEON Sports RSS sync (every 60 minutes, max 10 new/pending articles per run).
 * Gracefully saves `translationStatus: 'pending'` if the GPU endpoint is sleeping/offline.
 */
exports.syncSportsFeed = onSchedule(
  {
    schedule: 'every 60 minutes',
    region: 'europe-west1',
    timeoutSeconds: 300,
    memory: '512MiB',
  },
  async () => {
    const db = admin.firestore();
    const summary = await runSportsFeedSync({
      db,
      TimestampClass: Timestamp,
      env: process.env,
      logger,
    });
    logger.info('syncSportsFeed completed', summary);
  }
);

/**
 * Lightweight public HTTP reader for cached LEON Sports articles (`apps/sports/articles`).
 * Supports `?category=all|eritrea|cycling|football|athletics&limit=30`.
 */
exports.getSportsFeed = onRequest(
  {
    region: 'europe-west1',
    timeoutSeconds: 30,
    memory: '256MiB',
    cors: LEON_CORS_ORIGINS,
  },
  async (req, res) => {
    if (req.method !== 'GET') {
      res.status(405).json({ ok: false, error: 'Method Not Allowed. Use GET.' });
      return;
    }

    const rawCat = typeof req.query.category === 'string' ? req.query.category.trim().toLowerCase() : 'all';
    const limit = Math.max(1, Math.min(50, Number(req.query.limit) || 30));

    try {
      const col = admin.firestore().collection('apps').doc('sports').collection('articles');
      let q = col;
      if (rawCat === 'eritrea') {
        q = q.where('isEritreaSpotlight', '==', true);
      } else if (['cycling', 'football', 'athletics'].includes(rawCat)) {
        q = q.where('category', '==', rawCat);
      }
      const snap = await q.orderBy('publishedAt', 'desc').limit(limit).get();
      const articles = snap.docs.map((doc) => serializeArticleDoc(doc.id, doc.data()));

      res.set('Cache-Control', 'public, max-age=120, s-maxage=300');
      res.status(200).json({
        ok: true,
        category: rawCat,
        count: articles.length,
        articles,
      });
    } catch (err) {
      logger.error('getSportsFeed failed', { error: err?.message || String(err) });
      res.status(500).json({ ok: false, error: 'Failed to load LEON Sports feed.' });
    }
  }
);

/**
 * Admin-token-protected manual trigger for testing `syncSportsFeed` during live Colab L4 sessions.
 * Expects `Authorization: Bearer <SPORTS_SYNC_ADMIN_TOKEN or LLM_API_KEY>`.
 */
exports.triggerSportsSync = onRequest(
  {
    region: 'europe-west1',
    timeoutSeconds: 300,
    memory: '512MiB',
    cors: LEON_CORS_ORIGINS,
  },
  async (req, res) => {
    if (req.method !== 'POST') {
      res.status(405).json({ ok: false, error: 'Method Not Allowed. Use POST.' });
      return;
    }

    const expectedToken = String(
      process.env.SPORTS_SYNC_TOKEN || process.env.SPORTS_SYNC_ADMIN_TOKEN || process.env.LLM_API_KEY || ''
    ).trim();

    if (!expectedToken) {
      res.status(503).json({
        ok: false,
        error: 'SPORTS_SYNC_TOKEN (or LLM_API_KEY) is not configured on Cloud Functions.',
      });
      return;
    }

    if (!verifyBearerToken(req.headers.authorization, expectedToken)) {
      res.status(401).json({ ok: false, error: 'Unauthorized Bearer token.' });
      return;
    }

    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const maxArticles = Math.max(1, Math.min(25, Number(body.maxArticles) || 10));

    try {
      const summary = await runSportsFeedSync({
        db: admin.firestore(),
        TimestampClass: Timestamp,
        env: process.env,
        maxArticles,
        logger,
      });
      res.status(200).json(summary);
    } catch (err) {
      logger.error('triggerSportsSync failed', { error: err?.message || String(err) });
      res.status(500).json({ ok: false, error: err?.message || 'Sports sync failed.' });
    }
  }
);
