'use strict';

/**
 * Fiska Sport (`ፊስካ ስፖርት`) Facebook Page Publisher (`functions/facebook-publisher.js`)
 * -------------------------------------------------------------------------------------
 * Optional $0 Meta Graph API v26.0 publisher mirroring automated Post-Match Stat Cards
 * and Star Player Spotlight Cards to the Fiska Sport Facebook Page.
 *
 * Safety:
 *   - Disabled by default unless BOTH `FB_PAGE_ID` and `FB_PAGE_ACCESS_TOKEN` are set
 *     AND `ENABLE_FACEBOOK_POSTING` is not `'false'`.
 *   - Always skipped on `dryRun`, `evalMode`, `shadowMode`, or `FACEBOOK_DRY_RUN=1`.
 *   - Deduplicated in Firestore (`apps/sports/editorial_state/fb_stat_cards` and
 *     `apps/sports/editorial_state/fb_player_cards`) so each fixture/player posts once.
 */

const {
  formatMatchStatCardCaptionHtml,
  formatPlayerCardCaptionHtml,
  stripSurroundingQuotes,
} = require('./telegram-publisher');

const FB_GRAPH_API_BASE = 'https://graph.facebook.com/v26.0';
const DEFAULT_FB_TIMEOUT_MS = 15000;
const ALLOWED_CARD_LEAGUES = new Set(['PL', 'PD', 'SA']);

function resolveFacebookConfig(env = process.env) {
  const pageId = stripSurroundingQuotes(env?.FB_PAGE_ID || '');
  const accessToken = stripSurroundingQuotes(env?.FB_PAGE_ACCESS_TOKEN || '');
  const enabledFlag = String(env?.ENABLE_FACEBOOK_POSTING ?? 'true').trim().toLowerCase() !== 'false';
  const envDryRun = String(env?.FACEBOOK_DRY_RUN || '').trim() === '1';
  return {
    pageId,
    accessToken,
    enabledFlag,
    envDryRun,
    configured: Boolean(pageId && accessToken),
  };
}

function formatFacebookCaptionFromTelegramHtml(htmlCaption) {
  let s = String(htmlCaption || '');
  // Replace anchor tags with their href URL so Facebook shows the full clickable URL
  s = s.replace(/<a\s+[^>]*href=["']([^"']+)["'][^>]*>[\s\S]*?<\/a>/gi, '$1');
  // Strip all remaining HTML tags
  s = s.replace(/<[^>]+>/g, '');
  // Decode basic HTML entities
  s = s
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
  s = s
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .join('\n');

  if (s && !/#FiskaSport\b/i.test(s)) {
    const lines = s.split('\n');
    const last = lines[lines.length - 1] || '';
    if (last.startsWith('#')) {
      lines[lines.length - 1] = `${last} #FiskaSport`;
    } else {
      lines.push('#FiskaSport');
    }
    s = lines.join('\n');
  }
  return s;
}

async function publishPhotoToFacebookPage(
  pngBuffer,
  caption = '',
  {
    pageId = '',
    accessToken = '',
    filename = 'fiska-card.png',
    timeoutMs = DEFAULT_FB_TIMEOUT_MS,
    fetchImpl = fetch,
  } = {}
) {
  const pid = stripSurroundingQuotes(pageId);
  const token = stripSurroundingQuotes(accessToken);
  if (!pid || !token || !Buffer.isBuffer(pngBuffer) || pngBuffer.length === 0) {
    return { ok: false, status: 0, postId: null, description: 'missing_fb_photo_params' };
  }

  const url = `${FB_GRAPH_API_BASE}/${encodeURIComponent(pid)}/photos`;
  const form = new FormData();
  form.append('source', new Blob([pngBuffer], { type: 'image/png' }), filename);
  if (caption) form.append('message', caption);
  form.append('access_token', token);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetchImpl(url, { method: 'POST', body: form, signal: controller.signal });
    let payload = null;
    try {
      payload = await resp.json();
    } catch {
      payload = null;
    }
    if (resp.ok && payload && (payload.id || payload.post_id)) {
      return { ok: true, status: resp.status, postId: String(payload.post_id || payload.id), description: '' };
    }
    const errMsg = payload?.error?.message || `HTTP ${resp.status}`;
    return { ok: false, status: resp.status, postId: null, description: String(errMsg).replace(token, '[REDACTED]') };
  } catch (err) {
    return { ok: false, status: 0, postId: null, description: String(err?.message || err).replace(token, '[REDACTED]') };
  } finally {
    clearTimeout(timer);
  }
}

async function publishFeedPostToFacebookPage(
  message = '',
  link = '',
  {
    pageId = '',
    accessToken = '',
    timeoutMs = DEFAULT_FB_TIMEOUT_MS,
    fetchImpl = fetch,
  } = {}
) {
  const pid = stripSurroundingQuotes(pageId);
  const token = stripSurroundingQuotes(accessToken);
  const msg = String(message || '').trim();
  if (!pid || !token || !msg) {
    return { ok: false, status: 0, postId: null, description: 'missing_fb_feed_params' };
  }

  const url = `${FB_GRAPH_API_BASE}/${encodeURIComponent(pid)}/feed`;
  const params = new URLSearchParams();
  params.set('message', msg);
  if (link) params.set('link', String(link).trim());
  params.set('access_token', token);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetchImpl(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: params.toString(),
      signal: controller.signal,
    });
    let payload = null;
    try {
      payload = await resp.json();
    } catch {
      payload = null;
    }
    if (resp.ok && payload && payload.id) {
      return { ok: true, status: resp.status, postId: String(payload.id), description: '' };
    }
    const errMsg = payload?.error?.message || `HTTP ${resp.status}`;
    return { ok: false, status: resp.status, postId: null, description: String(errMsg).replace(token, '[REDACTED]') };
  } catch (err) {
    return { ok: false, status: 0, postId: null, description: String(err?.message || err).replace(token, '[REDACTED]') };
  } finally {
    clearTimeout(timer);
  }
}

async function publishMatchStatCardsToFacebook({
  db = null,
  matches = [],
  env = process.env,
  dryRun = false,
  evalMode = false,
  shadowMode = false,
  fetchImpl = fetch,
  renderPngImpl = null,
  logger = console,
} = {}) {
  const cfg = resolveFacebookConfig(env);
  if (!cfg.enabledFlag || dryRun || evalMode || shadowMode || cfg.envDryRun) {
    return { enabled: false, posted: 0, skipped: matches.length, reason: 'disabled_or_dry_run' };
  }
  if (!cfg.configured) {
    return { enabled: false, posted: 0, skipped: matches.length, reason: 'missing_env' };
  }

  const matchCardMod = require('./match-card-renderer');
  const renderPng = renderPngImpl || matchCardMod.renderMatchStatCardPngWithCrests;

  let postedFixtureIds = new Set();
  const stateRef = db ? db.collection('apps').doc('sports').collection('editorial_state').doc('fb_stat_cards') : null;
  if (stateRef) {
    try {
      const snap = await stateRef.get();
      const arr = snap && snap.exists ? snap.data()?.postedFixtureIds : [];
      if (Array.isArray(arr)) postedFixtureIds = new Set(arr.map(String));
    } catch (err) {
      if (logger?.warn) logger.warn(`[Fiska Facebook] Failed to read fb_stat_cards dedupe state: ${err?.message || err}`);
    }
  }

  let posted = 0;
  let skipped = 0;
  const newlyPosted = [];

  for (const m of Array.isArray(matches) ? matches : []) {
    const comp = String(m?.comp || m?.competition || '').toUpperCase();
    const fid = String(m?.fixtureId || m?.id || '').trim();
    if (!fid || !ALLOWED_CARD_LEAGUES.has(comp) || !m?.stats || postedFixtureIds.has(fid)) {
      skipped++;
      continue;
    }

    let pngBuffer = null;
    try {
      pngBuffer = await renderPng(m, { fetchImpl });
    } catch (renderErr) {
      if (logger?.warn) logger.warn(`[Fiska Facebook] Match card render failed for ${fid}: ${renderErr?.message || renderErr}`);
      if (!renderPngImpl) {
        try {
          pngBuffer = matchCardMod.renderMatchStatCardPng(m);
        } catch (fallbackErr) {
          if (logger?.warn) logger.warn(`[Fiska Facebook] Match card fallback failed for ${fid}: ${fallbackErr?.message || fallbackErr}`);
        }
      }
    }

    if (!Buffer.isBuffer(pngBuffer) || pngBuffer.length === 0) {
      skipped++;
      continue;
    }

    const caption = formatFacebookCaptionFromTelegramHtml(formatMatchStatCardCaptionHtml(m));
    const res = await publishPhotoToFacebookPage(pngBuffer, caption, {
      pageId: cfg.pageId,
      accessToken: cfg.accessToken,
      filename: `fiska-fb-${fid}.png`,
      fetchImpl,
    });

    if (res.ok) {
      posted++;
      postedFixtureIds.add(fid);
      newlyPosted.push(fid);
    } else {
      skipped++;
      if (logger?.warn) logger.warn(`[Fiska Facebook] Match card photo upload failed for ${fid}: ${res.description}`);
    }
  }

  if (stateRef && newlyPosted.length > 0) {
    try {
      await stateRef.set(
        { postedFixtureIds: [...postedFixtureIds].slice(-300), updatedAt: new Date().toISOString() },
        { merge: true }
      );
    } catch (err) {
      if (logger?.warn) logger.warn(`[Fiska Facebook] Failed to save fb_stat_cards dedupe state: ${err?.message || err}`);
    }
  }

  return { enabled: true, posted, skipped, newlyPosted };
}

async function publishPlayerCardsToFacebook({
  db = null,
  players = [],
  env = process.env,
  dryRun = false,
  evalMode = false,
  shadowMode = false,
  fetchImpl = fetch,
  renderPngImpl = null,
  logger = console,
} = {}) {
  const cfg = resolveFacebookConfig(env);
  if (!cfg.enabledFlag || dryRun || evalMode || shadowMode || cfg.envDryRun) {
    return { enabled: false, posted: 0, skipped: players.length, reason: 'disabled_or_dry_run' };
  }
  if (!cfg.configured) {
    return { enabled: false, posted: 0, skipped: players.length, reason: 'missing_env' };
  }

  const playerCardMod = require('./player-card-renderer');
  const renderPng = renderPngImpl || playerCardMod.renderPlayerSpotlightPngWithAssets;

  let postedKeys = new Set();
  const stateRef = db ? db.collection('apps').doc('sports').collection('editorial_state').doc('fb_player_cards') : null;
  if (stateRef) {
    try {
      const snap = await stateRef.get();
      const arr = snap && snap.exists ? snap.data()?.postedCardKeys : [];
      if (Array.isArray(arr)) postedKeys = new Set(arr.map(String));
    } catch (err) {
      if (logger?.warn) logger.warn(`[Fiska Facebook] Failed to read fb_player_cards dedupe state: ${err?.message || err}`);
    }
  }

  let posted = 0;
  let skipped = 0;
  const newlyPosted = [];

  for (const p of Array.isArray(players) ? players : []) {
    const fid = String(p?.fixtureId || 'season').trim();
    const pid = String(p?.playerId || p?.id || '').trim();
    if (!pid) {
      skipped++;
      continue;
    }
    const dedupeKey = `fb_player_card:${fid}:${pid}`;
    if (postedKeys.has(dedupeKey)) {
      skipped++;
      continue;
    }

    let pngBuffer = null;
    try {
      pngBuffer = await renderPng(p, { fetchImpl });
    } catch (renderErr) {
      if (logger?.warn) logger.warn(`[Fiska Facebook] Player card render failed for ${dedupeKey}: ${renderErr?.message || renderErr}`);
      if (!renderPngImpl) {
        try {
          pngBuffer = playerCardMod.renderPlayerSpotlightPng(p);
        } catch (fallbackErr) {
          if (logger?.warn) logger.warn(`[Fiska Facebook] Player card fallback failed for ${dedupeKey}: ${fallbackErr?.message || fallbackErr}`);
        }
      }
    }

    if (!Buffer.isBuffer(pngBuffer) || pngBuffer.length === 0) {
      skipped++;
      continue;
    }

    const caption = formatFacebookCaptionFromTelegramHtml(formatPlayerCardCaptionHtml(p));
    const res = await publishPhotoToFacebookPage(pngBuffer, caption, {
      pageId: cfg.pageId,
      accessToken: cfg.accessToken,
      filename: `fiska-fb-player-${pid}.png`,
      fetchImpl,
    });

    if (res.ok) {
      posted++;
      postedKeys.add(dedupeKey);
      newlyPosted.push(dedupeKey);
    } else {
      skipped++;
      if (logger?.warn) logger.warn(`[Fiska Facebook] Player card photo upload failed for ${dedupeKey}: ${res.description}`);
    }
  }

  if (stateRef && newlyPosted.length > 0) {
    try {
      await stateRef.set(
        { postedCardKeys: [...postedKeys].slice(-300), updatedAt: new Date().toISOString() },
        { merge: true }
      );
    } catch (err) {
      if (logger?.warn) logger.warn(`[Fiska Facebook] Failed to save fb_player_cards dedupe state: ${err?.message || err}`);
    }
  }

  return { enabled: true, posted, skipped, newlyPosted };
}

module.exports = {
  FB_GRAPH_API_BASE,
  resolveFacebookConfig,
  formatFacebookCaptionFromTelegramHtml,
  publishPhotoToFacebookPage,
  publishFeedPostToFacebookPage,
  publishMatchStatCardsToFacebook,
  publishPlayerCardsToFacebook,
};
