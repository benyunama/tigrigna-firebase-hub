/**
 * Tigrigna Heritage Hub — Reusable Multi-App Offline-First Anti-Spam Feedback Module
 * ----------------------------------------------------------------------------------
 * Connects to shared Firestore project `tigrigna-heritage-hub` via write-only
 * collection: `apps/{appId}/feedback/{feedbackId}`.
 *
 * Security & Anti-Spam Protections (mirrored 1-to-1 in firestore.rules):
 *   - Write-only from clients (zero public read/list/update/delete).
 *   - Length bounds: 10..500 chars trimmed message; optional senderName 0..40 chars.
 *   - Blocks URLs (http/https/www/TLDs), emails (@), HTML tags (< >), and char-flood spam.
 *   - Client-side rate limit: 60s cooldown, max 5 submissions per 24h, duplicate guard.
 *   - 100% Offline-First: queues in localStorage outbox if offline & auto-flushes online.
 */
(function (global) {
  'use strict';

  const DEFAULT_CFG = {
    projectId: 'tigrigna-heritage-hub',
    apiKey: 'AIzaSyAQFIA9yPys52BEvA87YY8vxMcvpLpDO0g',
    appId: 'proverbs',
    appVersion: '4.0.0',
    minLen: 10,
    maxLen: 500,
    maxNameLen: 40,
    cooldownMs: 60 * 1000,
    maxPerDay: 5,
  };

  let cfg = Object.assign({}, DEFAULT_CFG);
  let listenerBound = false;

  const ALLOWED_CATEGORIES = new Set(['feedback', 'bug', 'correction', 'other']);
  const RE_HAS_LETTER = /[\u1200-\u135AA-Za-z]/;
  const RE_ALLOWED_MSG = /^[\u1200-\u137CA-Za-z0-9\s.,?!:;"'\u2018\u2019\u201C\u201D\u00AB\u00BB()/\u2013\u2014\u2026+%#&-]+$/;
  const RE_SPAM_LINK_HTML = /(https?:\/\/|www\.|<|>|@|\.(?:com|net|org|io|xyz|ru|cn|info|biz|co|me|app|dev|tv|gg)(?:\/|\s|$))/i;
  const RE_CHAR_FLOOD = /(.)\1{6,}/;

  function kOutbox() { return `thh_fb_outbox_${cfg.appId}`; }
  function kRate() { return `thh_fb_rate_${cfg.appId}`; }
  function kClientId() { return 'thh_anon_client_id'; }

  function readJson(key, fb) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fb;
    } catch (_) {
      return fb;
    }
  }
  function writeJson(key, val) {
    try { localStorage.setItem(key, JSON.stringify(val)); } catch (_) {}
  }

  function getOrCreateClientId() {
    let cid = '';
    try { cid = localStorage.getItem(kClientId()) || ''; } catch (_) {}
    if (/^[A-Za-z0-9_-]{8,64}$/.test(cid)) return cid;
    const r = Math.random().toString(36).slice(2, 10) + Math.random().toString(36).slice(2, 10);
    cid = ('thh_' + Date.now().toString(36) + '_' + r).slice(0, 32);
    try { localStorage.setItem(kClientId(), cid); } catch (_) {}
    return cid;
  }

  function generateId() {
    const r = Math.random().toString(36).slice(2, 10) + Math.random().toString(36).slice(2, 8);
    return `fb_${Date.now().toString(36)}_${r}`;
  }

  function isOnline() {
    return typeof navigator === 'undefined' ? true : navigator.onLine !== false;
  }

  function getOutbox() { return readJson(kOutbox(), []); }
  function setOutbox(arr) { writeJson(kOutbox(), arr); }

  function getRateState() {
    const now = Date.now();
    const st = readJson(kRate(), { timestamps: [], lastHash: '' });
    const recent = (st.timestamps || []).filter(ts => now - ts < 24 * 3600 * 1000);
    return { timestamps: recent, lastHash: st.lastHash || '' };
  }

  function recordRateHit(msgHash) {
    const st = getRateState();
    st.timestamps.push(Date.now());
    st.lastHash = msgHash;
    writeJson(kRate(), st);
  }

  function simpleHash(s) {
    return String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();
  }

  function checkRateLimit(msg) {
    const st = getRateState();
    const now = Date.now();
    if (st.timestamps.length >= cfg.maxPerDay) {
      return {
        ok: false,
        code: 'DAILY_LIMIT',
        messageTi: `ሎሚ ${cfg.maxPerDay} ርእይቶታት ሰዲድካ ኣለኻ — ጽባሕ ደጊምካ ፈትን።`,
        messageEn: `Daily limit (${cfg.maxPerDay} comments/day) reached. Please try again tomorrow.`,
      };
    }
    const lastTs = st.timestamps.length ? st.timestamps[st.timestamps.length - 1] : 0;
    const waitMs = cfg.cooldownMs - (now - lastTs);
    if (waitMs > 0) {
      const secs = Math.ceil(waitMs / 1000);
      return {
        ok: false,
        code: 'COOLDOWN',
        messageTi: `በጃኻ ካልእ ርእይቶ ቅድሚ ምስዳድካ ${secs} ካልኢት ተጸበ።`,
        messageEn: `Please wait ${secs}s before sending another comment.`,
      };
    }
    if (st.lastHash && st.lastHash === simpleHash(msg)) {
      return {
        ok: false,
        code: 'DUPLICATE',
        messageTi: 'እዚ ርእይቶ ድሮ ተላኢኹ እዩ።',
        messageEn: 'This exact comment was already sent.',
      };
    }
    return { ok: true };
  }

  function validateFeedback(input) {
    const message = String((input && input.message) || '').trim().replace(/\s+/g, ' ');
    const senderName = String((input && input.senderName) || '').trim().replace(/\s+/g, ' ');
    const rawCat = String((input && input.category) || 'feedback').trim().toLowerCase();
    const category = ALLOWED_CATEGORIES.has(rawCat) ? rawCat : 'feedback';

    if (!message) {
      return { ok: false, code: 'EMPTY', messageTi: 'በጃኻ ርእይቶኻ ጸሓፍ።', messageEn: 'Please enter your comment.' };
    }
    if (message.length < cfg.minLen) {
      return {
        ok: false,
        code: 'TOO_SHORT',
        messageTi: `ብውሑዱ ${cfg.minLen} ፊደላት ጸሓፍ።`,
        messageEn: `Please write at least ${cfg.minLen} characters.`,
      };
    }
    if (message.length > cfg.maxLen) {
      return {
        ok: false,
        code: 'TOO_LONG',
        messageTi: `ዝለዓለ ${cfg.maxLen} ፊደላት ጥራይ ይፍቀድ።`,
        messageEn: `Maximum ${cfg.maxLen} characters allowed.`,
      };
    }
    if (RE_SPAM_LINK_HTML.test(message)) {
      return {
        ok: false,
        code: 'SPAM_LINK',
        messageTi: 'ሊንክ (URL)፡ ኢመይል (@) ወይ HTML ኣይፍቀድን።',
        messageEn: 'Links (URLs), email addresses, and HTML tags are not allowed.',
      };
    }
    if (!RE_HAS_LETTER.test(message)) {
      return {
        ok: false,
        code: 'NO_LETTERS',
        messageTi: 'ርእይቶኻ ብትግርኛ ወይ ብእንግሊዝኛ ቃላት ክጽሓፍ ኣለዎ።',
        messageEn: 'Comment must contain Tigrigna (Ge\'ez) or English text.',
      };
    }
    if (!RE_ALLOWED_MSG.test(message)) {
      return {
        ok: false,
        code: 'INVALID_CHARS',
        messageTi: 'ዘይፍቀዱ ምልክታት ኣለዉ — ብትግርኛ ወይ እንግሊዝኛ ጥራይ ጸሓፍ።',
        messageEn: 'Unsupported characters detected. Use Tigrigna or English text only.',
      };
    }
    if (RE_CHAR_FLOOD.test(message)) {
      return {
        ok: false,
        code: 'SPAM_REPEAT',
        messageTi: 'ተደጋጋሚ ፊደላት ኣይፍቀድን — ንጹር ርእይቶ ጸሓፍ።',
        messageEn: 'Repeated character spam is not allowed.',
      };
    }
    if (senderName.length > cfg.maxNameLen) {
      return {
        ok: false,
        code: 'NAME_TOO_LONG',
        messageTi: `ስም ካብ ${cfg.maxNameLen} ፊደላት ክሓልፍ የብሉን።`,
        messageEn: `Name must be ${cfg.maxNameLen} characters or less.`,
      };
    }
    if (senderName && RE_SPAM_LINK_HTML.test(senderName)) {
      return {
        ok: false,
        code: 'NAME_SPAM',
        messageTi: 'ኣብ ስም ሊንክ ወይ ኢመይል ኣይፍቀድን።',
        messageEn: 'Links or email addresses are not allowed in the name field.',
      };
    }

    return { ok: true, cleaned: { message, category, senderName } };
  }

  async function sendToFirestore(entry) {
    const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(cfg.projectId)}/databases/(default)/documents:commit?key=${encodeURIComponent(cfg.apiKey)}`;
    const docPath = `projects/${cfg.projectId}/databases/(default)/documents/apps/${cfg.appId}/feedback/${entry.id}`;
    const body = {
      writes: [
        {
          currentDocument: { exists: false },
          update: {
            name: docPath,
            fields: {
              message: { stringValue: entry.message },
              category: { stringValue: entry.category },
              senderName: { stringValue: entry.senderName || '' },
              status: { stringValue: 'new' },
              clientId: { stringValue: entry.clientId },
              appVersion: { stringValue: entry.appVersion },
            },
          },
          updateTransforms: [
            { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
          ],
        },
      ],
    };

    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), 12000) : null;
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: controller ? controller.signal : undefined,
      });
      if (!res.ok) {
        const err = new Error(`Firestore HTTP ${res.status}`);
        err.status = res.status;
        try { err.detail = await res.text(); } catch (_) {}
        throw err;
      }
      return await res.json();
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async function submitFeedback(input) {
    const check = validateFeedback(input);
    if (!check.ok) return check;

    const rate = checkRateLimit(check.cleaned.message);
    if (!rate.ok) return rate;

    const entry = {
      id: generateId(),
      message: check.cleaned.message,
      category: check.cleaned.category,
      senderName: check.cleaned.senderName,
      clientId: getOrCreateClientId(),
      appVersion: cfg.appVersion,
      queuedAt: Date.now(),
    };

    if (!isOnline()) {
      const q = getOutbox();
      q.push(entry);
      setOutbox(q);
      recordRateHit(simpleHash(entry.message));
      return { ok: true, mode: 'queued', id: entry.id };
    }

    try {
      await sendToFirestore(entry);
      recordRateHit(simpleHash(entry.message));
      return { ok: true, mode: 'sent', id: entry.id };
    } catch (err) {
      if (err && (err.status === 400 || err.status === 403)) {
        return {
          ok: false,
          code: 'RULE_REJECTED',
          status: err.status,
          messageTi: 'ርእይቶኻ ብሰርቨር ኣይተቐበለን — ሊንክ ወይ ዘይፍቀዱ ምልክታት ከም ዘየለዉ ኣረጋግጽ።',
          messageEn: 'Rejected by server anti-spam rules. Please remove any links or special characters.',
        };
      }
      const q = getOutbox();
      q.push(entry);
      setOutbox(q);
      recordRateHit(simpleHash(entry.message));
      return { ok: true, mode: 'queued', id: entry.id };
    }
  }

  async function flushOutbox() {
    const q = getOutbox();
    if (!q.length || !isOnline()) return { sent: 0, remaining: q.length };
    const remaining = [];
    let sent = 0;
    for (const item of q) {
      try {
        await sendToFirestore(item);
        sent++;
      } catch (err) {
        if (err && (err.status === 400 || err.status === 403)) continue;
        remaining.push(item);
      }
    }
    setOutbox(remaining);
    return { sent, remaining: remaining.length };
  }

  function init(userConfig) {
    cfg = Object.assign({}, DEFAULT_CFG, userConfig || {});
    if (!listenerBound && typeof window !== 'undefined') {
      listenerBound = true;
      window.addEventListener('online', () => {
        flushOutbox().then(res => {
          if (res.sent > 0 && typeof cfg.onOutboxFlushed === 'function') {
            cfg.onOutboxFlushed(res);
          }
        });
      });
    }
    return api;
  }

  const api = {
    init,
    validateFeedback,
    submitFeedback,
    flushOutbox,
    getOutbox,
    isOnline,
    getConfig: () => Object.assign({}, cfg),
  };

  global.TigrignaFeedback = api;
})(typeof window !== 'undefined' ? window : globalThis);
