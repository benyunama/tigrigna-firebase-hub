'use strict';

/**
 * LEON Football Telegram Channel Publisher & Dead-Man's Switch (`functions/telegram-publisher.js`)
 * -----------------------------------------------------------------------------------------------
 * Zero external dependencies (uses native Node 20 `fetch`).
 *
 * Features:
 *   - Supports both numeric channel IDs (`-100...`) and `@handle` / `t.me/handle` channels.
 *   - Evaluates recent Firestore articles (not only brand-new docs), marking posted items with
 *     `telegramPostedAt` + `telegramMessageId` so manual/scheduled runs never double-post.
 *   - Enforces Critic safety gates (`conflictingAges`, royal cross-wire, garble tokens,
 *     repetition loops, dialect purity) and logs exact per-reason skip counts.
 *   - Dead-Man's Switch notifies `TELEGRAM_ADMIN_CHAT_ID` on fatal sync errors, Telegram API
 *     failures, or stale feeds (> `TELEGRAM_DEAD_MAN_STALE_HOURS`), with cooldown protection.
 */

const {
  checkHallucinatedGarbleTokens,
  checkRoyalCrosswireLeak,
  checkConflictingAgesInBrief,
  checkDialectPurity,
  checkGenericOverviewBoilerplate,
  checkRankRevenueHallucination,
} = require('./entities-normalizer');
const { runPrePublishGuard, resolveMatchWhistleCue, DEFAULT_MERGE_WINDOW_MS } = require('./pre-publish-guard');

const DEFAULT_MAX_TELEGRAM_POSTS_PER_RUN = 50;
const MAX_ALLOWED_TELEGRAM_POSTS_PER_RUN = 100;
const DEFAULT_TELEGRAM_MAX_ARTICLE_AGE_HOURS = 48;
const MIN_TELEGRAM_EDITORIAL_PRIORITY = 80;
const DEFAULT_DEAD_MAN_STALE_HOURS = 8;
const DEFAULT_ALERT_COOLDOWN_HOURS = 4;
const DEFAULT_TELEGRAM_POST_DELAY_MS = 1200;
const BURST_TELEGRAM_POST_DELAY_MS = 3100;
const DEFAULT_TELEGRAM_TIMEOUT_MS = 15000;
const DEFAULT_TELEGRAM_RETRY_DELAYS_MS = Object.freeze([1500, 4000]);
const TELEGRAM_API_BASE = 'https://api.telegram.org';
const LEON_FOOTBALL_WEB_URL = 'https://fiskasport.com/';
const TELEGRAM_STATE_COLLECTION = 'internal';
const TELEGRAM_STATE_DOC_ID = 'telegram_state';

const TELEGRAM_STORY_BADGE_TI = Object.freeze({
  OFFICIAL: '[ወግዓዊ]',
  BREAKING: '[ውዑይ]',
  CONTRACT: '[ውዕል]',
  RUMOR: '[ወረ]',
  INJURY: '[መጉዳእቲ]',
  HT: '[ዕረፍቲ]',
  FT: '[ውጽኢት]',
  RESULT: '[ውጽኢት]',
});

function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function stripSurroundingQuotes(raw) {
  const s = String(raw || '').trim();
  if (s.length >= 2 && ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'")))) {
    return s.slice(1, -1).trim();
  }
  return s;
}

/**
 * Normalizes a Telegram chat/channel ID from secrets:
 *   - Trims whitespace & accidental surrounding quotes
 *   - Converts `https://t.me/channel` or `t.me/channel` -> `@channel`
 *   - Preserves numeric IDs (`-1001234567890`, `123456789`) and `@handles` cleanly
 */
function normalizeTelegramChatId(raw) {
  const cleaned = stripSurroundingQuotes(raw);
  if (!cleaned) return '';
  if (/^-?\d+$/.test(cleaned)) return cleaned;
  const tmeMatch = cleaned.match(/^(?:https?:\/\/)?(?:t\.me|telegram\.me)\/([A-Za-z][A-Za-z0-9_]{3,})\/?$/i);
  if (tmeMatch) return `@${tmeMatch[1]}`;
  if (cleaned.startsWith('@')) return cleaned;
  return cleaned;
}

function describeChatIdForLog(chatId) {
  if (!chatId) return '(unset)';
  if (chatId.startsWith('@')) return chatId;
  if (/^-?\d+$/.test(chatId)) {
    if (chatId.length <= 6) return `numeric(${chatId})`;
    return `numeric(${chatId.slice(0, 4)}...${chatId.slice(-3)})`;
  }
  return `custom(len=${chatId.length})`;
}

function clampPositiveInt(raw, fallback, minVal, maxVal) {
  const n = Number(stripSurroundingQuotes(raw));
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.max(minVal, Math.min(maxVal, Math.round(n)));
}

function parseMaxPostsPerRun(raw) {
  const cleaned = stripSurroundingQuotes(raw).toLowerCase();
  if (!cleaned) return DEFAULT_MAX_TELEGRAM_POSTS_PER_RUN;
  if (cleaned === 'all' || cleaned === '0' || cleaned === 'unlimited') return MAX_ALLOWED_TELEGRAM_POSTS_PER_RUN;
  return clampPositiveInt(cleaned, DEFAULT_MAX_TELEGRAM_POSTS_PER_RUN, 1, MAX_ALLOWED_TELEGRAM_POSTS_PER_RUN);
}

function parseNonNegativeInt(raw, fallback, maxVal) {
  const cleaned = stripSurroundingQuotes(raw);
  if (!cleaned) return fallback;
  const n = Number(cleaned);
  if (!Number.isFinite(n) || n < 0) return fallback;
  return Math.max(0, Math.min(maxVal, Math.round(n)));
}

function parseTelegramNewsMode(raw) {
  const v = stripSurroundingQuotes(raw).toLowerCase();
  if (v === 'admin' || v === 'off' || v === 'public') return v;
  return 'public';
}

function isRssNewsArticle(article) {
  if (!article) return false;
  const type = String(article.type || 'NEWS').trim().toUpperCase();
  const srcType = String(article.sourceType || '').trim().toLowerCase();
  const formula = String(article.formula || '').trim();
  const modelTag = String(article.modelTag || '').trim().toLowerCase();
  if (type === 'MATCH') return false;
  if (formula || modelTag.startsWith('leon_nlg') || modelTag.startsWith('fiska_nlg')) return false;
  if (srcType === 'rss' || srcType === 'google_news' || srcType === 'espn_json') return true;
  return type === 'NEWS';
}

function resolveTelegramConfig(env = process.env) {
  const botToken = stripSurroundingQuotes(env.TELEGRAM_BOT_TOKEN || '');
  const channelId = normalizeTelegramChatId(env.TELEGRAM_CHANNEL_ID || '');
  const adminChatId = normalizeTelegramChatId(env.TELEGRAM_ADMIN_CHAT_ID || '');
  const explicitDelay = stripSurroundingQuotes(env.TELEGRAM_POST_DELAY_MS || '') !== '';
  const newsMode = parseTelegramNewsMode(env.TELEGRAM_NEWS_MODE);
  const reviewHeaderRaw = stripSurroundingQuotes(env.TELEGRAM_REVIEW_HEADER || '').toLowerCase();
  const reviewHeader = reviewHeaderRaw !== 'false' && reviewHeaderRaw !== '0' && reviewHeaderRaw !== 'off';

  return {
    botToken,
    channelId,
    adminChatId,
    newsMode,
    reviewHeader,
    botTokenConfigured: Boolean(botToken),
    channelIdConfigured: Boolean(channelId),
    adminChatConfigured: Boolean(adminChatId),
    channelIdLabel: describeChatIdForLog(channelId),
    adminChatLabel: describeChatIdForLog(adminChatId),
    maxPostsPerRun: parseMaxPostsPerRun(env.MAX_TELEGRAM_POSTS_PER_RUN),
    maxArticleAgeHours: clampPositiveInt(
      env.TELEGRAM_MAX_ARTICLE_AGE_HOURS,
      DEFAULT_TELEGRAM_MAX_ARTICLE_AGE_HOURS,
      1,
      168
    ),
    deadManStaleHours: clampPositiveInt(
      env.TELEGRAM_DEAD_MAN_STALE_HOURS,
      DEFAULT_DEAD_MAN_STALE_HOURS,
      1,
      72
    ),
    alertCooldownHours: clampPositiveInt(
      env.TELEGRAM_ALERT_COOLDOWN_HOURS,
      DEFAULT_ALERT_COOLDOWN_HOURS,
      1,
      48
    ),
    postDelayMs: parseNonNegativeInt(env.TELEGRAM_POST_DELAY_MS, DEFAULT_TELEGRAM_POST_DELAY_MS, 10000),
    explicitPostDelay: explicitDelay,
    timeoutMs: clampPositiveInt(env.TELEGRAM_TIMEOUT_MS, DEFAULT_TELEGRAM_TIMEOUT_MS, 2000, 30000),
    smartUrgency: stripSurroundingQuotes(env.TELEGRAM_SMART_URGENCY || '').toLowerCase() === 'true',
    maxUrgentPerRun: clampPositiveInt(env.TELEGRAM_URGENT_CAP_PER_RUN, 3, 1, 10),
    fillerGapMinutes: clampPositiveInt(env.TELEGRAM_FILLER_GAP_MINUTES, 45, 5, 240),
  };
}

function toEpochMs(val) {
  if (!val) return NaN;
  if (typeof val.toDate === 'function') return val.toDate().getTime();
  if (val instanceof Date) return val.getTime();
  if (typeof val === 'number') return Number.isFinite(val) ? val : NaN;
  const parsed = Date.parse(String(val));
  return Number.isFinite(parsed) ? parsed : NaN;
}

function hasSufficientGeezForTelegram(text) {
  const matches = String(text || '').match(/[\u1200-\u135A]/g);
  return Array.isArray(matches) && matches.length >= 12;
}

function hasRepetitionLoopBasic(text) {
  const s = String(text || '').replace(/\s+/g, ' ').trim();
  if (!s) return false;
  if (/([\u1200-\u135A][\u1200-\u135A\s፡፣፤።0-9-]{14,}?)\s*\1/u.test(s)) return true;
  const words = s.split(/\s+/).filter(Boolean);
  for (let n = 4; n <= 10; n++) {
    for (let i = 0; i + n * 2 <= words.length; i++) {
      let same = true;
      for (let k = 0; k < n; k++) {
        if (words[i + k] !== words[i + n + k]) {
          same = false;
          break;
        }
      }
      if (same) return true;
    }
  }
  return false;
}

function escapeTelegramHtml(raw) {
  return String(raw || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function isSafeHttpUrl(rawUrl) {
  const s = String(rawUrl || '').trim();
  if (!s) return false;
  try {
    const parsed = new URL(s);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function resolveTelegramStoryBadge(article) {
  const explicitBadge = String(article?.storyBadgeTi || '').trim();
  if (explicitBadge) {
    return explicitBadge === '[ህጹጽ]' ? '[ውዑይ]' : explicitBadge;
  }
  const stTag = String(article?.storyTag || '').trim().toUpperCase();
  if (stTag && TELEGRAM_STORY_BADGE_TI[stTag]) {
    return TELEGRAM_STORY_BADGE_TI[stTag];
  }
  const formula = String(article?.formula || '').trim().toUpperCase();
  if (formula === 'FAV_CLUB_HT') return TELEGRAM_STORY_BADGE_TI.HT;
  if (
    formula === 'FAV_CLUB_FT' ||
    formula === 'PL_RESULT_ANGLE' ||
    formula === 'ESPN_BOX_SCORE' ||
    formula === 'FPL_MATCH_SCORERS'
  ) {
    return TELEGRAM_STORY_BADGE_TI.FT;
  }
  return '';
}

/**
 * Formats an article into a clean, minimal-bandwidth HTML Telegram channel message:
 *   - Single clickable source link at the top next to the story badge (no duplicate bottom source)
 *   - Tigrigna headline (if distinct) + body
 *   - Ends with ONLY `<a href="https://leonfootball.web.app/">LEON FOOTBALL</a>`
 */

const TELEGRAM_STORY_EMOJI = Object.freeze({
  OFFICIAL: '✅',
  BREAKING: '🚨',
  CONTRACT: '✍️',
  RUMOR: '🔄',
  INJURY: '🏥',
  HT: '⚽',
  FT: '⚽',
  RESULT: '⚽',
});

const SOURCE_DISPLAY_NAMES = Object.freeze({
  BBC: 'BBC Sport',
  ATH: 'The Athletic',
  GDN: 'The Guardian',
  SKY: 'Sky Sports',
  ESPN: 'ESPN',
  MARCA: 'Marca',
  ASEN: 'Diario AS',
  GFNS: 'Football España',
  FITA: 'Football Italia',
  ITA: 'Football Italia',
  UEFA: 'UEFA',
  TMKT: 'Transfermarkt',
  F24: 'France 24',
  MAIL: 'Mail Sport',
  TEL: 'The Telegraph',
  MIR: 'Mirror',
  STD: 'Evening Standard',
  COFF: 'CaughtOffside',
});

const DEFAULT_FISKA_BRAND_TI = 'ፊስካ ስፖርት';
const DEFAULT_FISKA_HANDLE = '@FiskaSport';

const WOMENS_FOOTBALL_RE =
  /\b(?:wsl|barclays\s+wsl|women['’]?s\s+(?:super\s+league|premier\s+league|champions\s+league|world\s+cup|fa\s+cup|football|soccer|team|side|euro)|uwcl|lionesses|wfc|ladies\s+(?:fc|team|football)|female\s+football)\b/i;

function isWomensFootballItem(article) {
  const hay = `${article?.enTitle || ''} ${article?.enBody || article?.enSummary || ''} ${article?.src || ''} ${article?.url || ''}`;
  return WOMENS_FOOTBALL_RE.test(hay);
}

function resolveStoryEmoji(article) {
  const sport = String(article?.sport || '').trim().toLowerCase();
  const tag = String(article?.tag || '').trim().toUpperCase();
  if (sport === 'cycling' || tag === 'CYC') return '🚴';
  if (sport === 'athletics' || tag === 'ATHL') return '🏃';

  const stTag = String(article?.storyTag || '').trim().toUpperCase();
  const angle = String(article?.primaryAngle || article?.angle || '').trim().toUpperCase();
  const formula = String(article?.formula || '').trim().toUpperCase();
  const fmt = String(article?.format || '').trim().toUpperCase();

  if (formula === 'FAV_CLUB_FT' || formula === 'PL_RESULT_ANGLE' || stTag === 'FT' || stTag === 'RESULT') return '✅';
  if (angle === 'FT_UPSET' || angle === 'FT_LATE_WINNER' || angle === 'FT_COMEBACK_BIG' || angle === 'SHOCK_UPSET') return '🔥';
  if (stTag === 'INJURY' || angle === 'KEY_ABSENCE_SHOCK' || angle === 'PRE_KEY_ABSENCE') return '🚑';
  if (stTag === 'RUMOR') return '🔁';
  if (stTag === 'CONTRACT' || stTag === 'OFFICIAL') return '✍️';
  if (angle === 'FT_RED_CARD' || stTag === 'DISCIPLINE') return '🟥';
  if (stTag === 'STATEMENT') return '🎙️';
  if (stTag === 'COACH' || stTag === 'MANAGER_CHANGE') return '📋';
  if (fmt === 'STAT_BRIEF' || angle === 'H2H_CURSE_WATCH' || tag.startsWith('TABLE') || tag.startsWith('PROJ') || tag.startsWith('XG')) return '📊';
  if (tag.startsWith('FIXT') || tag.startsWith('MATCH')) return '📅';
  return '⚽';
}

const LEAGUE_META_TG = Object.freeze({
  PL: { flag: '🏴󠁧󠁢󠁥󠁮󠁧󠁿', nameTi: 'ፕሪምየር ሊግ', hashtag: '#ፕሪምየር_ሊግ' },
  PD: { flag: '🇪🇸', nameTi: 'ላ ሊጋ', hashtag: '#ላ_ሊጋ' },
  LIGA: { flag: '🇪🇸', nameTi: 'ላ ሊጋ', hashtag: '#ላ_ሊጋ' },
  SA: { flag: '🇮🇹', nameTi: 'ሰሪ ኣ', hashtag: '#ሰሪ_ኣ' },
  SERA: { flag: '🇮🇹', nameTi: 'ሰሪ ኣ', hashtag: '#ሰሪ_ኣ' },
  CL: { flag: '⭐', nameTi: 'ሻምፒዮንስ ሊግ', hashtag: '#ሻምፒዮንስ_ሊግ' },
});

function resolveLeagueMetaForTelegram(article) {
  const comp = String(article?.comp || article?.competition || '').trim().toUpperCase();
  if (LEAGUE_META_TG[comp]) return LEAGUE_META_TG[comp];
  const tag = String(article?.tag || '').trim().toUpperCase();
  for (const k of Object.keys(LEAGUE_META_TG)) {
    if (tag.includes(k)) return LEAGUE_META_TG[k];
  }
  return { flag: '⚽', nameTi: 'ኩዕሶ እግሪ', hashtag: '' };
}

function shouldSendLoudNotification(article) {
  const stTag = String(article?.storyTag || '').trim().toUpperCase();
  const formula = String(article?.formula || '').trim().toUpperCase();
  const prio = Number(article?.editorialPriority) || 80;
  if (stTag === 'BREAKING' || stTag === 'OFFICIAL') return true;
  if (formula === 'FAV_CLUB_HT' || formula === 'FAV_CLUB_FT') return true;
  if (stTag === 'INJURY' && prio >= 89) return true;
  if (String(article?.type || 'NEWS').toUpperCase() === 'MATCH' && prio >= 90) return true;
  return false;
}

function splitLeadAndBody(tiTitleRaw, bodyRaw) {
  const explicitTitle = String(tiTitleRaw || '').replace(/\s+/g, ' ').trim();
  const bodyClean = String(bodyRaw || '').replace(/\s+/g, ' ').trim();
  if (explicitTitle) {
    const lead = explicitTitle.replace(/[።.]+$/, '').trim();
    const rest = bodyClean.startsWith(explicitTitle)
      ? bodyClean.slice(explicitTitle.length).replace(/^[።፡:.,\s]+/, '').trim()
      : bodyClean;
    return { lead, body: rest || bodyClean };
  }

  // Split first Tigrigna sentence as a crisp lock-screen hook when body has multiple sentences
  const boundaryIdx = bodyClean.search(/[።!?](?:\s+|$)/);
  if (boundaryIdx > 8 && boundaryIdx < 130) {
    const firstSent = bodyClean.slice(0, boundaryIdx).replace(/[።፡:.,\s]+$/, '').trim();
    const restSent = bodyClean.slice(boundaryIdx + 1).replace(/^[።፡:.,\s]+/, '').trim();
    if (firstSent && restSent && restSent.length >= 16) {
      return { lead: firstSent, body: restSent };
    }
  }
  return { lead: '', body: bodyClean };
}

function resolveSourceCreditLabel(article) {
  const tag = String(article?.tag || '').trim().toUpperCase();
  if (tag && SOURCE_DISPLAY_NAMES[tag]) return SOURCE_DISPLAY_NAMES[tag];
  const rawSrc = String(article?.src || '').replace(/\s+/g, ' ').trim();
  if (rawSrc && rawSrc.length <= 36) return rawSrc;
  return tag || '';
}

function normalizeTelegramTigrignaText(raw) {
  return String(raw || '')
    .replace(/፣/g, '፡')
    .replace(/[።፡]*።[።፡]*/g, '።')
    .replace(/፡{2,}/g, '፡')
    .replace(/(?<!\d)(\d{1,2}:\d{2})(?!\.\d|\s*GMT)\b/gi, '$1 GMT')
    .replace(/[ \t]+/g, ' ')
    .trim();
}

/**
 * Part 17.1–17.3: Clean Telegram Post Format (no channel prefix, merged lead, fiskasport.com/n/{id}).
 */
function formatTelegramPostHtml(article, { includeReviewHeader = false, adminEditLink = false } = {}) {
  const tiTitleRaw = normalizeTelegramTigrignaText(article?.tiTitle || '');
  const bodyRaw = normalizeTelegramTigrignaText(article?.tiBody || article?.tiSummary || '');
  let { lead, body: splitBody } = splitLeadAndBody(tiTitleRaw, bodyRaw);

  if (!lead && splitBody) {
    const words = splitBody.split(/\s+/).filter(Boolean);
    lead = words.slice(0, Math.min(18, words.length)).join(' ').replace(/[፡:.,]+$/, '').trim();
  }
  if (!lead) lead = DEFAULT_FISKA_BRAND_TI;

  // Never repeat the lead sentence in the body; keep context to 1 crisp sentence
  let contextLine = '';
  if (splitBody && splitBody !== lead) {
    const cleanRest = splitBody.startsWith(lead) ? splitBody.slice(lead.length).replace(/^[።፡:.,\s]+/, '').trim() : splitBody;
    const firstEnd = cleanRest.search(/[።!?](?:\s+|$)/);
    contextLine = firstEnd > 0 ? cleanRest.slice(0, firstEnd + 1).trim() : cleanRest;
    if (contextLine.length > 180) contextLine = `${contextLine.slice(0, 179).trim()}…`;
  }

  const emoji = resolveStoryEmoji(article);
  const lines = [];
  if (includeReviewHeader && isRssNewsArticle(article)) {
    const srcLabel = resolveSourceCreditLabel(article) || String(article?.tag || 'RSS');
    const retryCount = Number.isFinite(Number(article?.retryCount)) ? Number(article.retryCount) : 0;
    lines.push(`🔎 REVIEW · ${escapeTelegramHtml(srcLabel)} · retry=${retryCount}`);
  }

  // Line 1: emoji + bold lead sentence (no channel prefix)
  lines.push(`${emoji} <b>${escapeTelegramHtml(lead)}</b>`);

  // Line 2 (optional): one context sentence
  if (contextLine) {
    lines.push(escapeTelegramHtml(contextLine));
  }

  // Line 3: meta (league flag + league name · badge · full outlet name)
  const lgMeta = resolveLeagueMetaForTelegram(article);
  const stTag = String(article?.storyTag || '').trim().toUpperCase();
  const badgePart =
    stTag === 'RUMOR' ? '🟡 ወረ' : stTag === 'OFFICIAL' ? '✅ ወግዓዊ' : stTag === 'INJURY' ? '🚑 መጉዳእቲ' : '';
  const outletFull = resolveSourceCreditLabel(article);
  const metaParts = [`${lgMeta.flag} ${lgMeta.nameTi}`];
  if (badgePart) metaParts.push(badgePart);
  if (outletFull && isRssNewsArticle(article)) metaParts.push(outletFull);
  lines.push(escapeTelegramHtml(metaParts.join(' · ')));

  // Line 4: fiskasport.com/n/{id} (or /m/{fixtureId}) — no @FiskaSport
  const artId = String(article?.id || article?.articleId || '').trim();
  const isMatch = String(article?.type || '').toUpperCase() === 'MATCH' && article?.fixtureId;
  const pageUrl = isMatch
    ? `${LEON_FOOTBALL_WEB_URL}m/${encodeURIComponent(article.fixtureId)}`
    : artId
      ? `${LEON_FOOTBALL_WEB_URL}n/${encodeURIComponent(artId)}`
      : LEON_FOOTBALL_WEB_URL;
  const displayUrl = pageUrl.replace(/^https?:\/\//, '');

  if (adminEditLink && artId) {
    const editUrl = `${LEON_FOOTBALL_WEB_URL}?admin=1&article=${encodeURIComponent(artId)}`;
    lines.push(`🌐 <a href="${escapeTelegramHtml(pageUrl)}">${escapeTelegramHtml(displayUrl)}</a> · <a href="${escapeTelegramHtml(editUrl)}">✏️ Edit</a>`);
  } else {
    lines.push(`🌐 <a href="${escapeTelegramHtml(pageUrl)}">${escapeTelegramHtml(displayUrl)}</a>`);
  }

  if (lgMeta.hashtag) {
    lines.push(lgMeta.hashtag);
  }

  return lines.join('\n');
}

/**
 * Part 17.5: Silent vs Loud notification budget (15 loud/day UTC+3, quiet hours 00:00–07:00 UTC+3,
 * 20-min spacing, reserve 4 loud slots for 18:00–24:00 UTC+3).
 */
function decideNotificationLoudness({
  score = 0,
  alwaysLoud = false,
  isNationalTeamOrFinal = false,
  loudUsedToday = 0,
  lastLoudAtMs = 0,
  nowMs = Date.now(),
} = {}) {
  const MAX_LOUD_PER_DAY = 15;
  const RESERVE_EVENING_SLOTS = 4;
  const MIN_SPACING_MS = 20 * 60 * 1000;

  // UTC+3 (Eritrea / Ethiopia time)
  const utc3Hour = new Date(nowMs + 3 * 3600 * 1000).getUTCHours();
  const isQuietHours = utc3Hour >= 0 && utc3Hour < 7;

  if (loudUsedToday >= MAX_LOUD_PER_DAY) return { loud: false, reason: 'daily_loud_budget_exhausted' };
  if (isQuietHours && !isNationalTeamOrFinal) return { loud: false, reason: 'quiet_hours_utc3' };
  if (alwaysLoud) return { loud: true, reason: 'always_loud' };
  if (Number(score) < 6) return { loud: false, reason: 'score_below_6' };
  if (lastLoudAtMs > 0 && nowMs - lastLoudAtMs < MIN_SPACING_MS) return { loud: false, reason: 'loud_spacing_20m' };
  if (utc3Hour < 18 && MAX_LOUD_PER_DAY - loudUsedToday <= RESERVE_EVENING_SLOTS) {
    return { loud: false, reason: 'reserved_evening_slots' };
  }
  return { loud: true, reason: 'score_and_budget_ok' };
}

function formatMorningDigestHtml(items = []) {
  const top5 = (Array.isArray(items) ? items : []).slice(0, 5);
  const lines = ['📅 <b>ናይ ንግሆ ጽማቝ ዜናታት</b>', ''];
  for (const it of top5) {
    const id = encodeURIComponent(it.id || it.articleId || '');
    const lead = escapeTelegramHtml(String(it.tiTitle || it.tiBody || '').slice(0, 90));
    lines.push(`• ${lead} — <a href="${LEON_FOOTBALL_WEB_URL}n/${id}">ኣንብብ</a>`);
  }
  lines.push('', `🌐 <a href="${LEON_FOOTBALL_WEB_URL}">fiskasport.com</a>`);
  return lines.join('\n');
}

function formatNightDigestHtml(results = []) {
  const lines = ['✅ <b>ውጽኢታት ሎሚ</b>', ''];
  for (const r of (Array.isArray(results) ? results : []).slice(0, 10)) {
    lines.push(`• ${escapeTelegramHtml(r.homeTi || r.home)} <b>${r.homeScore}–${r.awayScore}</b> ${escapeTelegramHtml(r.awayTi || r.away)}`);
  }
  lines.push('', `🌐 <a href="${LEON_FOOTBALL_WEB_URL}?tab=results">fiskasport.com</a>`);
  return lines.join('\n');
}

/**
 * Evaluates an article against Telegram publishing + Critic safety gates.
 * Returns `{ pass: true }` or `{ pass: false, reason, detail? }`.
 */
function evaluateTelegramCandidate(
  article,
  {
    now = new Date(),
    maxArticleAgeHours = DEFAULT_TELEGRAM_MAX_ARTICLE_AGE_HOURS,
    existingAlerts = [],
    mergeWindowMs = DEFAULT_MERGE_WINDOW_MS,
    newsMode = 'public',
  } = {}
) {
  if (!article || !article.id) {
    return { pass: false, reason: 'missing_id' };
  }
  if (article.hidden === true) {
    return { pass: false, reason: 'hidden' };
  }
  const g1Phase = Number(process.env.G1_PHASE || 2);
  if (g1Phase >= 2 && (article.wouldHold === true || article.translationStatus === 'needs_review')) {
    return { pass: false, reason: 'g1_held_unreviewed' };
  }
  const isNews = isRssNewsArticle(article);
  if (isNews && newsMode === 'off') {
    return { pass: false, reason: 'news_mode_off' };
  }
  if (isNews && newsMode === 'admin') {
    if (article.telegramAdminMessageId || article.telegramAdminPostedAt) {
      return { pass: false, reason: 'already_posted_admin' };
    }
  } else if (article.telegramPostedAt || article.telegramMessageId) {
    return { pass: false, reason: 'already_posted' };
  }
  if (isWomensFootballItem(article)) {
    return { pass: false, reason: 'womens_football_blocked' };
  }

  const tiBody = String(article.tiBody || article.tiSummary || '').trim();
  const enBody = String(article.enBody || article.enSummary || article.enTitle || '').trim();
  if (article.translationStatus !== 'done' || !hasSufficientGeezForTelegram(tiBody)) {
    return { pass: false, reason: 'not_translated' };
  }

  const pubMs = toEpochMs(article.publishedAt);
  const nowMs = now instanceof Date ? now.getTime() : Number(now) || Date.now();
  const maxAgeMs = maxArticleAgeHours * 3600 * 1000;
  if (!Number.isFinite(pubMs) || nowMs - pubMs > maxAgeMs) {
    return { pass: false, reason: 'too_old' };
  }

  // Critic safety gates (prevent hallucinated/corrupted items from hitting public Telegram)
  if (Array.isArray(article.conflictingAges) && article.conflictingAges.length >= 2) {
    return { pass: false, reason: 'critic_conflicting_ages', detail: article.conflictingAges.join(',') };
  }
  const ageCheck = checkConflictingAgesInBrief(tiBody);
  if (ageCheck.conflicting) {
    return { pass: false, reason: 'critic_conflicting_ages', detail: ageCheck.ages.join(',') };
  }

  const royalCheck = checkRoyalCrosswireLeak(enBody, tiBody);
  if (royalCheck.leaked) {
    return { pass: false, reason: 'critic_royal_crosswire', detail: royalCheck.matchedTokens.join(',') };
  }

  const garbleCheck = checkHallucinatedGarbleTokens(tiBody);
  if (garbleCheck.leaked) {
    return { pass: false, reason: 'critic_garble', detail: garbleCheck.matchedTokens.join(',') };
  }

  if (hasRepetitionLoopBasic(tiBody)) {
    return { pass: false, reason: 'critic_repetition_loop' };
  }

  const dialectCheck = checkDialectPurity(tiBody);
  if (!dialectCheck.clean) {
    return {
      pass: false,
      reason: 'critic_dialect_bleed',
      detail: [...dialectCheck.amharicHits, ...dialectCheck.tigrayanHits].join(','),
    };
  }

  const rankRevCheck = checkRankRevenueHallucination(tiBody);
  if (rankRevCheck.hallucinated) {
    return { pass: false, reason: 'critic_rank_revenue_hallucination', detail: rankRevCheck.matched.slice(0, 32) };
  }

  const genOvCheck = checkGenericOverviewBoilerplate(tiBody, enBody);
  if (genOvCheck.generic) {
    return { pass: false, reason: 'critic_generic_overview' };
  }

  // Telegram Priority Gate: structured PL MATCH/TABLE/STAT cards require editorialPriority >= 80
  const isStructured = String(article.type || 'NEWS').toUpperCase() === 'MATCH' || article.sourceType === 'leon-data';
  if (isStructured && typeof article.editorialPriority === 'number' && article.editorialPriority < MIN_TELEGRAM_EDITORIAL_PRIORITY) {
    return { pass: false, reason: 'below_editorial_priority', detail: String(article.editorialPriority) };
  }

  // Watcher Guru-style Pre-Publish Guard: speculation strip/flag, 15-30m event dedup, fact-lock
  const guard = runPrePublishGuard(article, { existingAlerts, mergeWindowMs, stripSpeculation: true });
  if (!guard.ok) {
    return {
      pass: false,
      reason: 'critic_pre_publish_guard',
      detail: guard.reasons.join(','),
    };
  }

  return {
    pass: true,
    cleanedTi: guard.action === 'strip' ? guard.cleanedTi : '',
    eventKey: guard.eventKey || '',
  };
}

/**
 * Selects up to `maxPostsPerRun` passing candidates, prioritizing breaking `NEWS`
 * interleaved 2:1 with `MATCH`/stat stories, then returns the selected batch in
 * chronological order (oldest first -> newest last at the bottom of the channel).
 */

const URGENT_STORY_TAGS = new Set(['BREAKING', 'OFFICIAL', 'HT', 'FT', 'RESULT']);
const URGENT_CONFIRMED_RE =
  /\b(?:official|officially|confirmed|announces?|announced|appointed|sacked|fired|dismissed|resigns?|red\s+card|sent\s+off|points?\s+deduction|stripped\s+of|banned|suspended|signs?\s+for|agrees?\s+deal|completed\s+signing|ruled\s+out\s+for)\b/i;

function isTimeSensitiveUrgentArticle(article, nowMs) {
  if (!article) return false;
  const pubMs = toEpochMs(article.publishedAt);
  // Only treat items published within the last 4 hours as breaking/time-sensitive
  if (!Number.isFinite(pubMs) || nowMs - pubMs > 4 * 3600 * 1000) return false;

  const stTag = String(article.storyTag || '').trim().toUpperCase();
  const formula = String(article.formula || '').trim().toUpperCase();
  const prio = Number(article.editorialPriority) || 80;

  if (URGENT_STORY_TAGS.has(stTag)) return true;
  if (formula === 'FAV_CLUB_HT' || formula === 'FAV_CLUB_FT') return true;
  if (stTag === 'INJURY' && prio >= 89) return true;
  if (stTag === 'CONTRACT' && prio >= 89) {
    const enHay = `${article.enTitle || ''} ${article.enBody || article.enSummary || ''}`;
    if (URGENT_CONFIRMED_RE.test(enHay)) return true;
  }
  const enHay = `${article.enTitle || ''} ${article.enBody || article.enSummary || ''}`;
  if (prio >= 90 && URGENT_CONFIRMED_RE.test(enHay)) return true;
  return false;
}

function selectTelegramCandidates(
  articles,
  {
    now = new Date(),
    maxPostsPerRun = DEFAULT_MAX_TELEGRAM_POSTS_PER_RUN,
    maxArticleAgeHours = DEFAULT_TELEGRAM_MAX_ARTICLE_AGE_HOURS,
    smartUrgency = false,
    maxUrgentPerRun = 3,
    fillerGapMinutes = 45,
    lastTelegramPostMs = null,
    newsMode = 'public',
  } = {}
) {
  const skippedByReason = {};
  const skippedDetails = [];
  const passedAll = [];

  const allList = Array.isArray(articles) ? articles : [];
  const acceptedAlerts = allList.filter((a) => a && (a.telegramPostedAt || a.telegramMessageId));

  for (const art of allList) {
    const verdict = evaluateTelegramCandidate(art, { now, maxArticleAgeHours, existingAlerts: acceptedAlerts, newsMode });
    if (!verdict.pass) {
      skippedByReason[verdict.reason] = (skippedByReason[verdict.reason] || 0) + 1;
      if (verdict.reason.startsWith('critic_')) {
        skippedDetails.push({ id: art.id, tag: art.tag || '', reason: verdict.reason, detail: verdict.detail || '' });
      }
      continue;
    }
    const finalArt = verdict.cleanedTi
      ? { ...art, tiBody: verdict.cleanedTi, eventKey: verdict.eventKey }
      : verdict.eventKey
        ? { ...art, eventKey: verdict.eventKey }
        : art;
    acceptedAlerts.push(finalArt);
    passedAll.push(finalArt);
  }

  const byPubDesc = (a, b) => (toEpochMs(b.publishedAt) || 0) - (toEpochMs(a.publishedAt) || 0);

  if (smartUrgency) {
    const nowMs = now instanceof Date ? now.getTime() : Number(now) || Date.now();
    const byPrioThenPub = (a, b) => {
      const pDiff = (Number(b.editorialPriority) || 80) - (Number(a.editorialPriority) || 80);
      return pDiff !== 0 ? pDiff : byPubDesc(a, b);
    };
    const urgentQueue = passedAll.filter((a) => isTimeSensitiveUrgentArticle(a, nowMs)).sort(byPrioThenPub);
    const fillerQueue = passedAll.filter((a) => !isTimeSensitiveUrgentArticle(a, nowMs)).sort(byPrioThenPub);

    let chosen = [];
    if (urgentQueue.length > 0) {
      chosen = urgentQueue.slice(0, maxUrgentPerRun);
      const deferredUrgent = Math.max(0, urgentQueue.length - chosen.length);
      if (deferredUrgent > 0) skippedByReason.urgent_run_cap = deferredUrgent;
      if (fillerQueue.length > 0) skippedByReason.held_as_24_7_filler = fillerQueue.length;
    } else if (fillerQueue.length > 0) {
      const gapMs = Math.max(5, Number(fillerGapMinutes) || 45) * 60 * 1000;
      const sinceLastMs = Number.isFinite(lastTelegramPostMs) ? nowMs - lastTelegramPostMs : Infinity;
      if (sinceLastMs >= gapMs) {
        chosen = fillerQueue.slice(0, 1);
        if (fillerQueue.length > 1) skippedByReason.held_as_24_7_filler = fillerQueue.length - 1;
      } else {
        skippedByReason.filler_waiting_gap = fillerQueue.length;
      }
    }

    const selected = [...chosen].sort((a, b) => (toEpochMs(a.publishedAt) || 0) - (toEpochMs(b.publishedAt) || 0));
    return {
      evaluated: Array.isArray(articles) ? articles.length : 0,
      passed: passedAll.length,
      selected,
      skippedByReason,
      skippedDetails,
    };
  }
  const newsQueue = passedAll.filter((a) => String(a.type || 'NEWS').toUpperCase() === 'NEWS').sort(byPubDesc);
  const matchQueue = passedAll.filter((a) => String(a.type || 'NEWS').toUpperCase() !== 'NEWS').sort(byPubDesc);

  const interleaved = [];
  let ni = 0;
  let mi = 0;
  while (ni < newsQueue.length || mi < matchQueue.length) {
    for (let k = 0; k < 2 && ni < newsQueue.length; k++) {
      interleaved.push(newsQueue[ni++]);
    }
    if (mi < matchQueue.length) {
      interleaved.push(matchQueue[mi++]);
    }
  }

  const selectedDesc = interleaved.slice(0, maxPostsPerRun);
  const overflowCount = Math.max(0, interleaved.length - selectedDesc.length);
  if (overflowCount > 0) {
    skippedByReason.over_run_cap = (skippedByReason.over_run_cap || 0) + overflowCount;
  }

  // Chronological order so the newest article lands at the bottom of the Telegram feed
  const selected = [...selectedDesc].sort((a, b) => (toEpochMs(a.publishedAt) || 0) - (toEpochMs(b.publishedAt) || 0));

  return {
    evaluated: Array.isArray(articles) ? articles.length : 0,
    passed: passedAll.length,
    selected,
    skippedByReason,
    skippedDetails,
  };
}

/**
 * Low-level Telegram Bot API `sendMessage` wrapper.
 * Retries up to 3 attempts with exponential backoff (1500ms -> 4000ms) on network/HTTP 0/5xx blips
 * and respects Telegram 429 `retry_after`. Never exposes `botToken` in returned errors or logs.
 */
async function sendTelegramMessage({
  botToken,
  chatId,
  text,
  parseMode = 'HTML',
  disableWebPagePreview = true,
  disableNotification = false,
  timeoutMs = DEFAULT_TELEGRAM_TIMEOUT_MS,
  retryDelaysMs = DEFAULT_TELEGRAM_RETRY_DELAYS_MS,
  fetchImpl = fetch,
  sleepImpl = defaultSleep,
} = {}) {
  const token = stripSurroundingQuotes(botToken);
  const target = normalizeTelegramChatId(chatId);
  if (!token || !target || !text) {
    return { ok: false, status: 0, errorCode: 0, description: 'missing_bot_token_or_chat_id', attempts: 0 };
  }

  const url = `${TELEGRAM_API_BASE}/bot${token}/sendMessage`;
  const payloadObj = {
    chat_id: target,
    text,
    parse_mode: parseMode,
    disable_web_page_preview: disableWebPagePreview,
  };
  if (disableNotification) {
    payloadObj.disable_notification = true;
  }
  const body = JSON.stringify(payloadObj);
  const delays = Array.isArray(retryDelaysMs) && retryDelaysMs.length >= 2 ? retryDelaysMs : DEFAULT_TELEGRAM_RETRY_DELAYS_MS;
  const maxAttempts = 3;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const resp = await fetchImpl(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
        signal: controller.signal,
      });

      let payload = null;
      try {
        payload = await resp.json();
      } catch {
        payload = null;
      }

      if (resp.ok && payload && payload.ok === true) {
        return {
          ok: true,
          status: resp.status,
          messageId: payload?.result?.message_id ?? null,
          description: '',
          attempts: attempt + 1,
        };
      }

      const retryAfter = Number(payload?.parameters?.retry_after || 0);
      if (attempt < maxAttempts - 1 && resp.status === 429 && retryAfter > 0 && retryAfter <= 65) {
        await sleepImpl((retryAfter + 1) * 1000);
        continue;
      }

      if (attempt < maxAttempts - 1 && resp.status >= 500 && resp.status < 600) {
        await sleepImpl(Number(delays[attempt]) || 1500);
        continue;
      }

      const desc = String(payload?.description || `HTTP ${resp.status}`).replace(token, '[REDACTED]');
      return {
        ok: false,
        status: resp.status,
        errorCode: Number(payload?.error_code || resp.status) || resp.status,
        description: desc,
        attempts: attempt + 1,
      };
    } catch (err) {
      if (attempt < maxAttempts - 1) {
        await sleepImpl(Number(delays[attempt]) || 1500);
        continue;
      }
      const rawMsg = err?.name === 'AbortError' ? `timeout (${timeoutMs}ms)` : err?.message || String(err);
      const safeMsg = String(rawMsg).replace(token, '[REDACTED]');
      return {
        ok: false,
        status: 0,
        errorCode: 0,
        description: safeMsg,
        attempts: attempt + 1,
      };
    } finally {
      clearTimeout(timer);
    }
  }

  return { ok: false, status: 429, errorCode: 429, description: 'rate_limited_after_retry', attempts: maxAttempts };
}

async function fetchRecentFirestoreArticles(db, { limit = 60, logger = console } = {}) {
  if (!db) return [];
  try {
    const colRef = db.collection('apps').doc('sports').collection('articles');
    let snap;
    if (typeof colRef.orderBy === 'function') {
      snap = await colRef.orderBy('publishedAt', 'desc').limit(limit).get();
    } else if (typeof colRef.get === 'function') {
      snap = await colRef.get();
    } else {
      return [];
    }

    const docs = Array.isArray(snap?.docs) ? snap.docs : [];
    return docs.map((d) => {
      const data = typeof d.data === 'function' ? d.data() || {} : d || {};
      return {
        ...data,
        id: d.id || data.articleId || data.id || '',
      };
    });
  } catch (err) {
    if (logger?.warn) {
      logger.warn('[LEON Telegram] Failed to read recent articles from Firestore', {
        error: err?.message || String(err),
      });
    }
    return [];
  }
}

/**
 * Publishes eligible unsent recent articles to the configured Telegram channel.
 * Marks each posted article with `telegramPostedAt` and `telegramMessageId` in Firestore.
 */
async function publishArticlesToTelegram({
  db,
  TimestampClass = null,
  env = process.env,
  newlyProcessedArticles = [],
  now = new Date(),
  dryRun = false,
  evalMode = false,
  shadowMode = false,
  fetchImpl = fetch,
  sleepImpl = defaultSleep,
  logger = console,
} = {}) {
  const cfg = resolveTelegramConfig(env);
  const baseSummary = {
    enabled: false,
    skippedReason: '',
    botTokenConfigured: cfg.botTokenConfigured,
    channelIdConfigured: cfg.channelIdConfigured,
    channelIdLabel: cfg.channelIdLabel,
    adminChatConfigured: cfg.adminChatConfigured,
    newsMode: cfg.newsMode,
    reviewHeader: cfg.reviewHeader,
    maxPostsPerRun: cfg.maxPostsPerRun,
    maxArticleAgeHours: cfg.maxArticleAgeHours,
    evaluated: 0,
    passed: 0,
    selected: 0,
    posted: 0,
    newsPostedPublic: 0,
    newsPostedAdmin: 0,
    newsSkipped: 0,
    failed: 0,
    postedIds: [],
    skippedByReason: {},
    criticSkippedDetails: [],
    apiErrors: [],
    newestPublishedAtMs: null,
  };

  if (dryRun || evalMode || shadowMode) {
    baseSummary.skippedReason = evalMode || shadowMode ? 'eval_shadow_mode' : 'dry_run';
    if (logger?.info) logger.info(`[LEON Telegram] Skipped publishing (${baseSummary.skippedReason}).`);
    return baseSummary;
  }

  if (!cfg.botTokenConfigured || !cfg.channelIdConfigured) {
    const missing = [];
    if (!cfg.botTokenConfigured) missing.push('TELEGRAM_BOT_TOKEN');
    if (!cfg.channelIdConfigured) missing.push('TELEGRAM_CHANNEL_ID');
    baseSummary.skippedReason = `missing_env:${missing.join(',')}`;
    if (logger?.warn) {
      logger.warn(`[LEON Telegram] Channel publishing disabled — missing env: ${missing.join(', ')}.`);
    }
    return baseSummary;
  }

  baseSummary.enabled = true;

  // Load recent Firestore articles and merge any newly processed articles by id
  const recentDocs = await fetchRecentFirestoreArticles(db, { limit: 100, logger });
  const mergedById = new Map();
  for (const doc of recentDocs) {
    if (doc && doc.id) mergedById.set(doc.id, doc);
  }
  for (const art of Array.isArray(newlyProcessedArticles) ? newlyProcessedArticles : []) {
    if (art && art.id) {
      const prev = mergedById.get(art.id) || {};
      mergedById.set(art.id, { ...prev, ...art });
    }
  }

  const allDocs = [...mergedById.values()];
  for (const doc of allDocs) {
    if (doc.translationStatus === 'done') {
      const ms = toEpochMs(doc.publishedAt);
      if (Number.isFinite(ms) && (baseSummary.newestPublishedAtMs === null || ms > baseSummary.newestPublishedAtMs)) {
        baseSummary.newestPublishedAtMs = ms;
      }
    }
  }

  let lastTelegramPostMs = null;
  for (const doc of allDocs) {
    const postedMs = toEpochMs(doc.telegramPostedAt);
    if (Number.isFinite(postedMs) && (lastTelegramPostMs === null || postedMs > lastTelegramPostMs)) {
      lastTelegramPostMs = postedMs;
    }
  }

  const selection = selectTelegramCandidates(allDocs, {
    now,
    maxPostsPerRun: cfg.maxPostsPerRun,
    maxArticleAgeHours: cfg.maxArticleAgeHours,
    smartUrgency: cfg.smartUrgency,
    maxUrgentPerRun: cfg.maxUrgentPerRun,
    fillerGapMinutes: cfg.fillerGapMinutes,
    lastTelegramPostMs,
    newsMode: cfg.newsMode,
  });

  baseSummary.evaluated = selection.evaluated;
  baseSummary.passed = selection.passed;
  baseSummary.selected = selection.selected.length;
  baseSummary.skippedByReason = selection.skippedByReason;
  baseSummary.criticSkippedDetails = selection.skippedDetails;
  baseSummary.newsSkipped = Number(selection.skippedByReason.news_mode_off || 0);

  const colRef = db ? db.collection('apps').doc('sports').collection('articles') : null;

  // Adaptive flood-safe pacing: when sending > 12 posts in a batch, pace >= 3.1s (~19 msgs/min < Telegram 20/min channel limit)
  const effectiveDelayMs =
    !cfg.explicitPostDelay && selection.selected.length > 12
      ? Math.max(cfg.postDelayMs, BURST_TELEGRAM_POST_DELAY_MS)
      : cfg.postDelayMs;

  for (let i = 0; i < selection.selected.length; i++) {
    const art = selection.selected[i];
    if (i > 0 && effectiveDelayMs > 0) {
      await sleepImpl(effectiveDelayMs);
    }

    const isNews = isRssNewsArticle(art);
    const routeToAdmin = isNews && cfg.newsMode === 'admin';
    if (routeToAdmin && !cfg.adminChatConfigured) {
      baseSummary.skippedByReason.missing_admin_chat = (baseSummary.skippedByReason.missing_admin_chat || 0) + 1;
      baseSummary.newsSkipped++;
      continue;
    }
    const targetChatId = routeToAdmin ? cfg.adminChatId : cfg.channelId;

    // Re-check Firestore immediately before sending to prevent double-posts if fast-wire & rss-sync overlap
    if (colRef) {
      try {
        const freshSnap = await colRef.doc(art.id).get();
        if (freshSnap && freshSnap.exists) {
          const freshData = freshSnap.data() || {};
          if (routeToAdmin) {
            if (freshData.telegramAdminPostedAt || freshData.telegramAdminMessageId) {
              baseSummary.skippedByReason.already_posted_admin = (baseSummary.skippedByReason.already_posted_admin || 0) + 1;
              continue;
            }
          } else if (freshData.telegramPostedAt || freshData.telegramMessageId) {
            baseSummary.skippedByReason.already_posted = (baseSummary.skippedByReason.already_posted || 0) + 1;
            continue;
          }
        }
      } catch {
        // Proceed cleanly if transient read fails
      }
    }

    const html = formatTelegramPostHtml(art, {
      includeReviewHeader: routeToAdmin || cfg.reviewHeader,
      adminEditLink: routeToAdmin,
    });
    const loud = shouldSendLoudNotification(art);
    const res = await sendTelegramMessage({
      botToken: cfg.botToken,
      chatId: targetChatId,
      text: html,
      parseMode: 'HTML',
      disableWebPagePreview: true,
      disableNotification: routeToAdmin ? true : !loud,
      timeoutMs: cfg.timeoutMs,
      fetchImpl,
      sleepImpl,
    });

    if (res.ok) {
      baseSummary.posted++;
      if (isNews) {
        if (routeToAdmin) baseSummary.newsPostedAdmin++;
        else baseSummary.newsPostedPublic++;
      }
      baseSummary.postedIds.push(art.id);
      if (colRef) {
        try {
          const postedTs = TimestampClass ? TimestampClass.fromDate(now) : now.toISOString();
          const stamp = routeToAdmin
            ? { telegramAdminPostedAt: postedTs, telegramAdminMessageId: res.messageId }
            : { telegramPostedAt: postedTs, telegramMessageId: res.messageId };
          await colRef.doc(art.id).set(stamp, { merge: true });
        } catch (writeErr) {
          if (logger?.warn) {
            logger.warn('[LEON Telegram] Posted message but failed to stamp Firestore doc', {
              articleId: art.id,
              messageId: res.messageId,
              error: writeErr?.message || String(writeErr),
            });
          }
        }
      }
    } else {
      baseSummary.failed++;
      baseSummary.apiErrors.push({
        articleId: art.id,
        tag: art.tag || '',
        status: res.status,
        errorCode: res.errorCode,
        description: res.description,
      });
      if (logger?.error) {
        logger.error('[LEON Telegram] sendMessage failed', {
          articleId: art.id,
          channel: cfg.channelIdLabel,
          status: res.status,
          errorCode: res.errorCode,
          description: res.description,
        });
      }
      // Stop immediately on fatal auth/channel config errors instead of hammering Telegram
      if (res.status === 401 || res.status === 403 || res.status === 400) {
        break;
      }
    }
  }

  if (logger?.info) {
    logger.info(
      `[LEON Telegram] channel=${cfg.channelIdLabel} | newsMode=${cfg.newsMode} | evaluated=${baseSummary.evaluated} | passed=${baseSummary.passed} | posted=${baseSummary.posted}/${baseSummary.selected} (newsPublic=${baseSummary.newsPostedPublic}, newsAdmin=${baseSummary.newsPostedAdmin}, newsSkipped=${baseSummary.newsSkipped}) | failed=${baseSummary.failed} | skipped=${JSON.stringify(baseSummary.skippedByReason)}`
    );
  }

  return baseSummary;
}

/**
 * Dead-Man's Switch: alerts `TELEGRAM_ADMIN_CHAT_ID` when:
 *   1. A fatal sync error occurs (`syncError`),
 *   2. Telegram channel posting returns an API error (`telegramSummary.apiErrors`), or
 *   3. The newest translated article in Firestore is older than `TELEGRAM_DEAD_MAN_STALE_HOURS`.
 * Uses `apps/sports/internal/telegram_state` for cooldown so admin chat is never spammed.
 */
async function checkAndNotifyDeadManSwitch({
  db,
  TimestampClass = null,
  env = process.env,
  syncSummary = null,
  telegramSummary = null,
  syncError = null,
  mode = 'sync',
  now = new Date(),
  dryRun = false,
  fetchImpl = fetch,
  sleepImpl = defaultSleep,
  logger = console,
} = {}) {
  const cfg = resolveTelegramConfig(env);
  if (dryRun) {
    return { enabled: false, status: 'dry_run', alertSent: false, reasons: [] };
  }
  if (!cfg.botTokenConfigured || !cfg.adminChatConfigured) {
    return { enabled: false, status: 'disabled_missing_env', alertSent: false, reasons: [] };
  }

  const nowMs = now instanceof Date ? now.getTime() : Number(now) || Date.now();
  const reasons = [];
  const details = [];

  if (syncError) {
    reasons.push('sync_fatal_error');
    const msg = String(syncError?.message || syncError).slice(0, 240);
    details.push(`Fatal sync error (${mode}): ${msg}`);
  }

  if (telegramSummary && Array.isArray(telegramSummary.apiErrors) && telegramSummary.apiErrors.length > 0) {
    reasons.push('telegram_api_error');
    const firstErr = telegramSummary.apiErrors[0];
    details.push(
      `Telegram channel API error (${cfg.channelIdLabel}): HTTP ${firstErr.status} / ${firstErr.description}`
    );
  }

  // Check feed staleness if not already missing DB
  let newestMs =
    telegramSummary && Number.isFinite(telegramSummary.newestPublishedAtMs)
      ? telegramSummary.newestPublishedAtMs
      : null;

  if (newestMs === null && db) {
    const recent = await fetchRecentFirestoreArticles(db, { limit: 25, logger });
    for (const doc of recent) {
      if (doc.translationStatus === 'done') {
        const ms = toEpochMs(doc.publishedAt);
        if (Number.isFinite(ms) && (newestMs === null || ms > newestMs)) {
          newestMs = ms;
        }
      }
    }
  }

  if (db) {
    const staleMs = cfg.deadManStaleHours * 3600 * 1000;
    if (newestMs === null) {
      reasons.push('feed_empty');
      details.push('No translated articles found in apps/sports/articles.');
    } else if (nowMs - newestMs > staleMs) {
      const ageHours = ((nowMs - newestMs) / 3600000).toFixed(1);
      reasons.push('feed_stale');
      details.push(`Newest translated article is ${ageHours}h old (threshold: ${cfg.deadManStaleHours}h).`);
    }
  }

  const stateRef = db
    ? db.collection('apps').doc('sports').collection(TELEGRAM_STATE_COLLECTION).doc(TELEGRAM_STATE_DOC_ID)
    : null;

  let prevState = {};
  if (stateRef) {
    try {
      const snap = await stateRef.get();
      if (snap && snap.exists) prevState = snap.data() || {};
    } catch {
      prevState = {};
    }
  }

  const nowTs = TimestampClass ? TimestampClass.fromDate(now) : now.toISOString();

  if (reasons.length === 0) {
    if (stateRef) {
      try {
        await stateRef.set(
          {
            lastHealthyCheckAt: nowTs,
            lastMode: mode,
            lastPostedCount: telegramSummary ? telegramSummary.posted : 0,
          },
          { merge: true }
        );
      } catch {
        // Non-fatal telemetry write
      }
    }
    return { enabled: true, status: 'healthy', alertSent: false, reasons: [] };
  }

  const reasonKey = reasons.join(',');
  const lastAlertMs = toEpochMs(prevState.lastAlertAt);
  const cooldownMs = cfg.alertCooldownHours * 3600 * 1000;
  const sameReasonInCooldown =
    !syncError &&
    prevState.lastAlertReason === reasonKey &&
    Number.isFinite(lastAlertMs) &&
    nowMs - lastAlertMs < cooldownMs;

  if (sameReasonInCooldown) {
    if (logger?.info) {
      logger.info(`[LEON Dead-Man's Switch] Alert suppressed by ${cfg.alertCooldownHours}h cooldown (${reasonKey}).`);
    }
    return { enabled: true, status: 'alert_cooldown', alertSent: false, reasons };
  }

  const alertLines = [
    `<b>[LEON ALERT] ${escapeTelegramHtml(reasonKey)}</b>`,
    ...details.map((d) => `• ${escapeTelegramHtml(d)}`),
  ];
  if (syncSummary) {
    alertLines.push(
      `• Sync: fetched=${syncSummary.fetched || 0}, created=${syncSummary.created || 0}, translated=${syncSummary.translated || 0}, gpuOffline=${Boolean(syncSummary.gpuOffline)}`
    );
  }
  alertLines.push(`• Time: ${escapeTelegramHtml(now.toISOString())}`);

  const sendRes = await sendTelegramMessage({
    botToken: cfg.botToken,
    chatId: cfg.adminChatId,
    text: alertLines.join('\n'),
    parseMode: 'HTML',
    disableWebPagePreview: true,
    timeoutMs: cfg.timeoutMs,
    fetchImpl,
    sleepImpl,
  });

  if (sendRes.ok && stateRef) {
    try {
      await stateRef.set(
        {
          lastAlertAt: nowTs,
          lastAlertReason: reasonKey,
          lastAlertMessageId: sendRes.messageId,
        },
        { merge: true }
      );
    } catch {
      // Non-fatal
    }
  }

  if (logger?.warn) {
    logger.warn(
      `[LEON Dead-Man's Switch] admin=${cfg.adminChatLabel} | reasons=${reasonKey} | sent=${sendRes.ok}${sendRes.ok ? '' : ` | err=${sendRes.description}`}`
    );
  }

  return {
    enabled: true,
    status: sendRes.ok ? 'alert_sent' : 'alert_failed',
    alertSent: sendRes.ok,
    reasons,
    error: sendRes.ok ? '' : sendRes.description,
  };
}

async function sendTelegramPhoto({
  botToken,
  channelId,
  pngBuffer,
  filename = 'fiska-stat-card.png',
  caption = '',
  parseMode = 'HTML',
  timeoutMs = DEFAULT_TELEGRAM_TIMEOUT_MS,
  fetchImpl = fetch,
} = {}) {
  const token = stripSurroundingQuotes(botToken);
  const target = normalizeTelegramChatId(channelId);
  if (!token || !target || !pngBuffer) {
    return { ok: false, status: 0, description: 'missing_photo_params' };
  }

  const url = `${TELEGRAM_API_BASE}/bot${token}/sendPhoto`;
  const form = new FormData();
  form.append('chat_id', target);
  form.append('parse_mode', parseMode);
  if (caption) form.append('caption', caption);
  form.append('photo', new Blob([pngBuffer], { type: 'image/png' }), filename);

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
    if (resp.ok && payload && payload.ok === true) {
      return { ok: true, status: resp.status, messageId: payload?.result?.message_id ?? null, description: '' };
    }
    return {
      ok: false,
      status: resp.status,
      description: String(payload?.description || `HTTP ${resp.status}`).replace(token, '[REDACTED]'),
    };
  } catch (err) {
    return { ok: false, status: 0, description: String(err?.message || err).replace(token, '[REDACTED]') };
  } finally {
    clearTimeout(timer);
  }
}

async function publishMatchStatCardsToTelegram({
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
  const enabledFlag = String(env?.ENABLE_TELEGRAM_STAT_CARDS ?? 'true').trim().toLowerCase() !== 'false';
  const envDryRun = String(env?.TELEGRAM_DRY_RUN || '').trim() === '1';
  if (!enabledFlag || dryRun || evalMode || shadowMode || envDryRun) {
    return { enabled: false, posted: 0, skipped: matches.length, reason: 'disabled_or_dry_run' };
  }

  const cfg = resolveTelegramConfig(env);
  if (!cfg.botTokenConfigured || !cfg.channelIdConfigured) {
    return { enabled: false, posted: 0, skipped: matches.length, reason: 'missing_env' };
  }

  const { trClubTi, trCompTi } = require('./tigrigna-nlg-templates');
  const renderPng = renderPngImpl || require('./match-card-renderer').renderMatchStatCardPng;
  const ALLOWED_LEAGUES = new Set(['PL', 'PD', 'SA']);

  let postedFixtureIds = new Set();
  const stateRef = db ? db.collection('apps').doc('sports').collection('editorial_state').doc('stat_cards') : null;
  if (stateRef) {
    try {
      const snap = await stateRef.get();
      const arr = snap && snap.exists ? snap.data()?.postedFixtureIds : [];
      if (Array.isArray(arr)) postedFixtureIds = new Set(arr.map(String));
    } catch (_) {}
  }

  let posted = 0;
  let skipped = 0;
  const newlyPosted = [];

  for (const m of Array.isArray(matches) ? matches : []) {
    const comp = String(m?.comp || m?.competition || '').toUpperCase();
    const fid = String(m?.fixtureId || m?.id || '').trim();
    if (!fid || !ALLOWED_LEAGUES.has(comp) || !m?.stats || postedFixtureIds.has(fid)) {
      skipped++;
      continue;
    }

    const homeTi = trClubTi(m.home || '');
    const awayTi = trClubTi(m.away || '');
    const compTi = trCompTi(comp);
    const scorersStr = (Array.isArray(m.scorers) ? m.scorers : [])
      .slice(0, 5)
      .map((s) => `${s.min ? `${s.min}' ` : ''}${s.player || ''}`)
      .filter(Boolean)
      .join(' · ');

    const captionLines = [
      `<b>${DEFAULT_FISKA_BRAND_TI}</b> | 📊 <b>${escapeTelegramHtml(homeTi)} ${m.homeScore}ብ${m.awayScore} ${escapeTelegramHtml(awayTi)}</b>`,
      scorersStr ? `${escapeTelegramHtml(compTi)} · ${escapeTelegramHtml(scorersStr)}` : escapeTelegramHtml(compTi),
      `<a href="${LEON_FOOTBALL_WEB_URL}?tab=results">${DEFAULT_FISKA_HANDLE}</a>`,
    ];

    const pngBuffer = renderPng(m);
    const res = await sendTelegramPhoto({
      botToken: cfg.botToken,
      channelId: cfg.channelId,
      pngBuffer,
      filename: `fiska-${fid}.png`,
      caption: captionLines.join('\n'),
      fetchImpl,
    });

    if (res.ok) {
      posted++;
      postedFixtureIds.add(fid);
      newlyPosted.push(fid);
    } else {
      skipped++;
      if (logger?.warn) logger.warn(`[Fiska Telegram] Stat card sendPhoto failed for ${fid}: ${res.description}`);
    }
  }

  if (stateRef && newlyPosted.length > 0) {
    try {
      await stateRef.set(
        { postedFixtureIds: [...postedFixtureIds].slice(-300), updatedAt: new Date().toISOString() },
        { merge: true }
      );
    } catch (_) {}
  }

  return { enabled: true, posted, skipped, newlyPosted };
}

function getIsoWeekKey(date = new Date()) {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((d - yearStart) / 86400000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

function formatPlayerCardCaptionHtml(player = {}) {
  const { trClubTi, trCompTi } = require('./tigrigna-nlg-templates');
  const mode = String(player.mode || 'MOTM').toUpperCase();
  const badgeTi = mode === 'TOP_SCORER' ? 'መራሒ ሸቶታት' : 'ኮኾብ ጸወታ';
  const name = escapeTelegramHtml(player.nameTi || player.name || 'Player');
  const clubTi = escapeTelegramHtml(trClubTi(player.club || player.team || ''));
  const compTi = escapeTelegramHtml(trCompTi(player.comp || player.competition || 'PL'));
  const stats = `${player.goals ?? 0} ሸቶ · ${player.assists ?? 0} ሓገዝ · ${player.shots ?? 0} ፈተነታት · ${player.minutes ?? 90}'`;
  return [
    `<b>${DEFAULT_FISKA_BRAND_TI}</b> | ⭐ <b>${badgeTi}፡ ${name} (${clubTi})</b>`,
    `${compTi} · ${escapeTelegramHtml(stats)}`,
    `<a href="${LEON_FOOTBALL_WEB_URL}">${DEFAULT_FISKA_HANDLE}</a>`,
  ].join('\n');
}

function formatScorersTableCaptionHtml({ comp = 'PL', scorers = [] } = {}) {
  const { trClubTi, trCompTi } = require('./tigrigna-nlg-templates');
  const compTi = escapeTelegramHtml(trCompTi(comp));
  const leader = Array.isArray(scorers) && scorers[0] ? scorers[0] : null;
  const leaderLine = leader
    ? `1. ${escapeTelegramHtml(leader.nameTi || leader.name || '')} (${escapeTelegramHtml(trClubTi(leader.club || leader.team || ''))}) — ${leader.goals ?? 0} ሸቶታት`
    : '';
  return [
    `<b>${DEFAULT_FISKA_BRAND_TI}</b> | 📊 <b>መራሕቲ ሸቶታት ${compTi}</b>`,
    ...(leaderLine ? [leaderLine] : []),
    `<a href="${LEON_FOOTBALL_WEB_URL}">${DEFAULT_FISKA_HANDLE}</a>`,
  ].join('\n');
}

async function publishPlayerCardsToTelegram({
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
  const enabledFlag = String(env?.ENABLE_TELEGRAM_STAT_CARDS ?? 'true').trim().toLowerCase() !== 'false';
  const envDryRun = String(env?.TELEGRAM_DRY_RUN || '').trim() === '1';
  if (!enabledFlag || dryRun || evalMode || shadowMode || envDryRun) {
    return { enabled: false, posted: 0, skipped: players.length, reason: 'disabled_or_dry_run' };
  }
  const cfg = resolveTelegramConfig(env);
  if (!cfg.botTokenConfigured || !cfg.channelIdConfigured) {
    return { enabled: false, posted: 0, skipped: players.length, reason: 'missing_env' };
  }

  const renderPng = renderPngImpl || require('./player-card-renderer').renderPlayerSpotlightPngWithAssets;
  let postedKeys = new Set();
  const stateRef = db ? db.collection('apps').doc('sports').collection('editorial_state').doc('player_cards') : null;
  if (stateRef) {
    try {
      const snap = await stateRef.get();
      const arr = snap && snap.exists ? snap.data()?.postedCardKeys : [];
      if (Array.isArray(arr)) postedKeys = new Set(arr.map(String));
    } catch (_) {}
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
    const dedupeKey = `player_card:${fid}:${pid}`;
    if (postedKeys.has(dedupeKey)) {
      skipped++;
      continue;
    }

    const pngBuffer = await renderPng(p);
    const caption = formatPlayerCardCaptionHtml(p);
    const res = await sendTelegramPhoto({
      botToken: cfg.botToken,
      channelId: cfg.channelId,
      pngBuffer,
      filename: `fiska-player-${pid}.png`,
      caption,
      disableNotification: !Boolean(p?.loud),
      fetchImpl,
    });

    if (res.ok) {
      posted++;
      postedKeys.add(dedupeKey);
      newlyPosted.push(dedupeKey);
    } else {
      skipped++;
      if (logger?.warn) logger.warn(`[Fiska Telegram] Player card sendPhoto failed for ${dedupeKey}: ${res.description}`);
    }
  }

  if (stateRef && newlyPosted.length > 0) {
    try {
      await stateRef.set(
        { postedCardKeys: [...postedKeys].slice(-300), updatedAt: new Date().toISOString() },
        { merge: true }
      );
    } catch (_) {}
  }

  return { enabled: true, posted, skipped, newlyPosted };
}

async function publishScorersTableToTelegram({
  db = null,
  leagues = [],
  env = process.env,
  now = new Date(),
  dryRun = false,
  evalMode = false,
  shadowMode = false,
  fetchImpl = fetch,
  renderPngImpl = null,
  logger = console,
} = {}) {
  const enabledFlag = String(env?.ENABLE_TELEGRAM_STAT_CARDS ?? 'true').trim().toLowerCase() !== 'false';
  const envDryRun = String(env?.TELEGRAM_DRY_RUN || '').trim() === '1';
  if (!enabledFlag || dryRun || evalMode || shadowMode || envDryRun) {
    return { enabled: false, posted: 0, skipped: leagues.length, reason: 'disabled_or_dry_run' };
  }
  const cfg = resolveTelegramConfig(env);
  if (!cfg.botTokenConfigured || !cfg.channelIdConfigured) {
    return { enabled: false, posted: 0, skipped: leagues.length, reason: 'missing_env' };
  }

  const renderPng = renderPngImpl || require('./player-card-renderer').renderScorersTablePngWithCrests;
  const isoWeek = getIsoWeekKey(now);
  let postedKeys = new Set();
  const stateRef = db ? db.collection('apps').doc('sports').collection('editorial_state').doc('player_cards') : null;
  if (stateRef) {
    try {
      const snap = await stateRef.get();
      const arr = snap && snap.exists ? snap.data()?.postedCardKeys : [];
      if (Array.isArray(arr)) postedKeys = new Set(arr.map(String));
    } catch (_) {}
  }

  let posted = 0;
  let skipped = 0;
  const newlyPosted = [];

  for (const lg of Array.isArray(leagues) ? leagues : []) {
    const code = String(lg?.comp || lg?.leagueCode || '').trim().toUpperCase();
    if (!code || !Array.isArray(lg?.scorers) || lg.scorers.length === 0) {
      skipped++;
      continue;
    }
    const dedupeKey = `scorers_card:${code}:${isoWeek}`;
    if (postedKeys.has(dedupeKey)) {
      skipped++;
      continue;
    }

    const pngBuffer = await renderPng(lg);
    const caption = formatScorersTableCaptionHtml(lg);
    const res = await sendTelegramPhoto({
      botToken: cfg.botToken,
      channelId: cfg.channelId,
      pngBuffer,
      filename: `fiska-scorers-${code.toLowerCase()}-${isoWeek}.png`,
      caption,
      disableNotification: true,
      fetchImpl,
    });

    if (res.ok) {
      posted++;
      postedKeys.add(dedupeKey);
      newlyPosted.push(dedupeKey);
    } else {
      skipped++;
      if (logger?.warn) logger.warn(`[Fiska Telegram] Scorers card sendPhoto failed for ${dedupeKey}: ${res.description}`);
    }
  }

  if (stateRef && newlyPosted.length > 0) {
    try {
      await stateRef.set(
        { postedCardKeys: [...postedKeys].slice(-300), updatedAt: new Date().toISOString() },
        { merge: true }
      );
    } catch (_) {}
  }

  return { enabled: true, posted, skipped, newlyPosted };
}

module.exports = {
  DEFAULT_MAX_TELEGRAM_POSTS_PER_RUN,
  MAX_ALLOWED_TELEGRAM_POSTS_PER_RUN,
  DEFAULT_TELEGRAM_MAX_ARTICLE_AGE_HOURS,
  MIN_TELEGRAM_EDITORIAL_PRIORITY,
  DEFAULT_DEAD_MAN_STALE_HOURS,
  DEFAULT_ALERT_COOLDOWN_HOURS,
  DEFAULT_TELEGRAM_POST_DELAY_MS,
  DEFAULT_TELEGRAM_TIMEOUT_MS,
  DEFAULT_TELEGRAM_RETRY_DELAYS_MS,
  TELEGRAM_STORY_BADGE_TI,
  LEON_FOOTBALL_WEB_URL,
  stripSurroundingQuotes,
  normalizeTelegramChatId,
  describeChatIdForLog,
  resolveTelegramConfig,
  escapeTelegramHtml,
  resolveTelegramStoryBadge,
  formatTelegramPostHtml,
  evaluateTelegramCandidate,
  selectTelegramCandidates,
  sendTelegramMessage,
  sendTelegramPhoto,
  fetchRecentFirestoreArticles,
  publishArticlesToTelegram,
  publishMatchStatCardsToTelegram,
  getIsoWeekKey,
  formatPlayerCardCaptionHtml,
  formatScorersTableCaptionHtml,
  publishPlayerCardsToTelegram,
  publishScorersTableToTelegram,
  decideNotificationLoudness,
  formatMorningDigestHtml,
  formatNightDigestHtml,
  checkAndNotifyDeadManSwitch,
};
