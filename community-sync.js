/**
 * Tigrigna Heritage Hub — Reusable Multi-App Offline-First Community Sync Module
 * -------------------------------------------------------------------------------
 * Zero-dependency client for Firestore REST API (tigrigna-heritage-hub).
 * Drop into any Tigrigna language app (tigrigna-proverbs, tigrigna-riddles,
 * tigrigna-plants, awdi-qalat, liqe-qalat, etc.) by passing a unique `appId`.
 *
 * Schema:
 *   apps/{appId}/submissions/{submissionId}
 *     - text            : string (10..280 chars, strictly Ge'ez script)
 *     - meaning         : string (0..400 chars, optional, no URLs/HTML)
 *     - theme           : string (1..40 chars, lowercase slug)
 *     - contributorName : string (0..40 chars, optional, "" = Anonymous)
 *     - status          : "pending" (enforced by Firestore Security Rules)
 *     - clientId        : string (8..64 chars, anonymous local device token)
 *     - appVersion      : string (1..24 chars)
 *     - createdAt       : server timestamp (REQUEST_TIME)
 */
(function (global) {
  'use strict';

  const DEFAULT_CONFIG = {
    projectId: 'tigrigna-heritage-hub',
    apiKey: 'AIzaSyAQFIA9yPys52BEvA87YY8vxMcvpLpDO0g',
    appId: 'tigrigna-proverbs',
    appVersion: '5.6.0',
    minLen: 10,
    maxLen: 280,
    maxMeaningLen: 400,
    maxNameLen: 40,
    fetchLimit: 100
  };

  let cfg = Object.assign({}, DEFAULT_CONFIG);
  let initialized = false;
  let onlineListenerBound = false;

  const RE_HAS_GEEZ = /[\u1200-\u135A]/;
  const RE_GEEZ_SYLLABLES = /[\u1200-\u135A]/g;
  const RE_ALLOWED_TEXT = /^[\u1200-\u137C0-9\s.,?!:;"'\u2018\u2019\u201C\u201D\u00AB\u00BB()/\u2013\u2014\u2026-]+$/;
  const RE_LATIN_OR_HTML = /[A-Za-z<>]/;
  const RE_LINK_OR_HTML = /(https?:\/\/|www\.|<|>)/i;
  const RE_SLUG = /^[a-z0-9_-]{1,40}$/;

  function kOutbox() { return `thh_outbox_${cfg.appId}`; }
  function kApproved() { return `thh_approved_${cfg.appId}`; }
  function kMeta() { return `thh_meta_${cfg.appId}`; }
  function kClientId() { return 'thh_anon_client_id'; }

  function readJson(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (_) {
      return fallback;
    }
  }

  function writeJson(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch (_) {}
  }

  function getOrCreateClientId() {
    let cid = '';
    try { cid = localStorage.getItem(kClientId()) || ''; } catch (_) {}
    if (/^[A-Za-z0-9_-]{8,64}$/.test(cid)) return cid;
    const rand = Math.random().toString(36).slice(2, 10) + Math.random().toString(36).slice(2, 10);
    cid = ('thh_' + Date.now().toString(36) + '_' + rand).slice(0, 32);
    try { localStorage.setItem(kClientId(), cid); } catch (_) {}
    return cid;
  }

  function generateSubmissionId() {
    const r = Math.random().toString(36).slice(2, 10) + Math.random().toString(36).slice(2, 8);
    return `sub_${Date.now().toString(36)}_${r}`;
  }

  function getMeta() {
    return Object.assign({ joined: false, lastSyncAt: 0, lastCount: 0 }, readJson(kMeta(), {}));
  }

  function saveMeta(patch) {
    const next = Object.assign(getMeta(), patch);
    writeJson(kMeta(), next);
    return next;
  }

  /**
   * Validates Ge'ez script, length bounds, and anti-spam rules.
   * Mirrors firestore.rules 1-to-1 for instant offline client feedback.
   */
  function validateContribution(input) {
    const text = String((input && input.text) || '').trim().replace(/\s+/g, ' ');
    const meaning = String((input && input.meaning) || '').trim().replace(/\s+/g, ' ');
    const contributorName = String((input && input.contributorName) || '').trim().replace(/\s+/g, ' ');
    let theme = String((input && input.theme) || 'general').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
    if (!theme || !RE_SLUG.test(theme)) theme = 'general';

    if (!text) {
      return { ok: false, code: 'EMPTY', messageTi: 'በጃኻ ምስላኻ ብፊደል ግእዝ ጸሓፍ።', messageEn: 'Please write your proverb in Ge\'ez script.' };
    }
    if (RE_LATIN_OR_HTML.test(text) || RE_LINK_OR_HTML.test(text)) {
      return { ok: false, code: 'NON_GEEZ_LATIN', messageTi: 'ብፊደል ግእዝ (ትግርኛ) ጥራይ ጸሓፍ — ፊደል እንግሊዝ ወይ ሊንክ ኣይፍቀድን።', messageEn: 'Please use Ge\'ez script only (no Latin letters or links).' };
    }
    if (!RE_HAS_GEEZ.test(text)) {
      return { ok: false, code: 'NO_GEEZ', messageTi: 'ጽሑፍካ ብፊደል ግእዝ (ሀ–ፐ) ክጽሓፍ ኣለዎ።', messageEn: 'Text must be written in Ge\'ez script.' };
    }
    if (!RE_ALLOWED_TEXT.test(text)) {
      return { ok: false, code: 'INVALID_CHARS', messageTi: 'ብፊደል ግእዝን ስሩዕ ምልክታት ጽሑፍን ጥራይ ጸሓፍ።', messageEn: 'Only Ge\'ez script, numbers, and standard punctuation are allowed.' };
    }
    if (text.length < cfg.minLen) {
      return { ok: false, code: 'TOO_SHORT', messageTi: `ምሉእ ምስላ ጸሓፍ (ብውሑዱ ${cfg.minLen} ፊደላት)።`, messageEn: `Please write a full proverb (at least ${cfg.minLen} characters).` };
    }
    if (text.length > cfg.maxLen) {
      return { ok: false, code: 'TOO_LONG', messageTi: `ኣዝዩ ነዊሕ እዩ (ዝለዓለ ${cfg.maxLen} ፊደላት)።`, messageEn: `Too long (maximum ${cfg.maxLen} characters).` };
    }

    const nonSpace = text.replace(/\s+/g, '');
    const geezMatches = text.match(RE_GEEZ_SYLLABLES) || [];
    const geezRatio = nonSpace.length ? geezMatches.length / nonSpace.length : 0;
    const words = text.split(/[\s፡።፣፤፥፦?!.,;:"'«»()/-]+/).filter(w => RE_HAS_GEEZ.test(w));

    if (geezRatio < 0.6 || words.length < 2) {
      return { ok: false, code: 'NOT_ENOUGH_GEEZ', messageTi: 'ምሉእ ሓሳብ ዝሓዘ ምስላ ትግርኛ ጸሓፍ (ብውሑዱ 2 ቃላት)።', messageEn: 'Please enter a complete Tigrigna proverb (at least 2 Ge\'ez words).' };
    }

    if (meaning.length > cfg.maxMeaningLen) {
      return { ok: false, code: 'MEANING_TOO_LONG', messageTi: `ትርጕም ካብ ${cfg.maxMeaningLen} ፊደላት ክሓልፍ የብሉን።`, messageEn: `Meaning must be ${cfg.maxMeaningLen} characters or less.` };
    }
    if (meaning && RE_LINK_OR_HTML.test(meaning)) {
      return { ok: false, code: 'MEANING_SPAM', messageTi: 'ኣብ ትርጕም ሊንክ (URL) ኣይፍቀድን።', messageEn: 'Links are not allowed in the meaning field.' };
    }

    if (contributorName.length > cfg.maxNameLen) {
      return { ok: false, code: 'NAME_TOO_LONG', messageTi: `ስም ካብ ${cfg.maxNameLen} ፊደላት ክሓልፍ የብሉን።`, messageEn: `Name must be ${cfg.maxNameLen} characters or less.` };
    }
    if (contributorName && RE_LINK_OR_HTML.test(contributorName)) {
      return { ok: false, code: 'NAME_SPAM', messageTi: 'ኣብ ስም ሊንክ (URL) ኣይፍቀድን።', messageEn: 'Links are not allowed in the name field.' };
    }

    return {
      ok: true,
      cleaned: { text, meaning, theme, contributorName }
    };
  }

  function isOnline() {
    return typeof navigator === 'undefined' ? true : navigator.onLine !== false;
  }

  function getOutbox() {
    return readJson(kOutbox(), []);
  }

  function setOutbox(list) {
    writeJson(kOutbox(), list);
  }

  function getCachedApproved() {
    return readJson(kApproved(), []);
  }

  async function sendDocToFirestore(entry) {
    const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(cfg.projectId)}/databases/(default)/documents:commit?key=${encodeURIComponent(cfg.apiKey)}`;
    const docPath = `projects/${cfg.projectId}/databases/(default)/documents/apps/${cfg.appId}/submissions/${entry.id}`;
    const body = {
      writes: [
        {
          currentDocument: { exists: false },
          update: {
            name: docPath,
            fields: {
              text: { stringValue: entry.text },
              meaning: { stringValue: entry.meaning || '' },
              theme: { stringValue: entry.theme || 'general' },
              contributorName: { stringValue: entry.contributorName || '' },
              status: { stringValue: 'pending' },
              clientId: { stringValue: entry.clientId },
              appVersion: { stringValue: entry.appVersion }
            }
          },
          updateTransforms: [
            {
              fieldPath: 'createdAt',
              setToServerValue: 'REQUEST_TIME'
            }
          ]
        }
      ]
    };

    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), 12000) : null;
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: controller ? controller.signal : undefined
      });
      if (!res.ok) {
        let detail = '';
        try { detail = await res.text(); } catch (_) {}
        const err = new Error(`Firestore HTTP ${res.status}`);
        err.status = res.status;
        err.detail = detail;
        throw err;
      }
      return await res.json();
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  /**
   * Submits a contribution to Firestore if online, or queues it in localStorage
   * outbox if offline / unreachable so zero contributions are ever lost.
   */
  async function submitContribution(input) {
    const check = validateContribution(input);
    if (!check.ok) return check;

    const entry = {
      id: generateSubmissionId(),
      text: check.cleaned.text,
      meaning: check.cleaned.meaning,
      theme: check.cleaned.theme,
      contributorName: check.cleaned.contributorName,
      clientId: getOrCreateClientId(),
      appVersion: cfg.appVersion,
      queuedAt: Date.now()
    };

    if (!isOnline()) {
      const q = getOutbox();
      q.push(entry);
      setOutbox(q);
      return { ok: true, mode: 'queued', id: entry.id, entry };
    }

    try {
      await sendDocToFirestore(entry);
      saveMeta({ joined: true });
      return { ok: true, mode: 'sent', id: entry.id, entry };
    } catch (err) {
      // Only queue on network/5xx errors; surface 400/403 rule rejections honestly
      if (err && (err.status === 400 || err.status === 403)) {
        return {
          ok: false,
          code: 'RULE_REJECTED',
          status: err.status,
          messageTi: 'ጽሑፍካ ብሰርቨር ኣይተቐበለን — በጃኻ ብፊደል ግእዝ (10–280 ፊደላት) ከም ዝኾነ ኣረጋግጽ።',
          messageEn: 'Submission rejected by server rules. Please verify Ge\'ez script and length.'
        };
      }
      const q = getOutbox();
      q.push(entry);
      setOutbox(q);
      return { ok: true, mode: 'queued', id: entry.id, entry };
    }
  }

  /**
   * Flushes any offline-queued contributions when connectivity returns.
   */
  async function flushOutbox() {
    const q = getOutbox();
    if (!q.length || !isOnline()) return { sent: 0, remaining: q.length };

    const remaining = [];
    let sent = 0;
    for (const item of q) {
      try {
        await sendDocToFirestore(item);
        sent++;
      } catch (err) {
        // Drop permanently invalid docs (400/403) so they don't block queue forever;
        // keep network/transient failures for next retry
        if (err && (err.status === 400 || err.status === 403)) {
          continue;
        }
        remaining.push(item);
      }
    }
    setOutbox(remaining);
    return { sent, remaining: remaining.length };
  }

  function decodeFirestoreDoc(doc) {
    const f = doc.fields || {};
    const str = k => (f[k] && typeof f[k].stringValue === 'string') ? f[k].stringValue : '';
    const id = (doc.name || '').split('/').pop() || '';
    const createdAt = (f.createdAt && f.createdAt.timestampValue) || doc.createTime || '';
    return {
      remoteId: id,
      text: str('text'),
      meaning: str('meaning'),
      theme: str('theme') || 'wisdom',
      contributorName: str('contributorName'),
      createdAt
    };
  }

  /**
   * Pulls approved community contributions from Firestore and caches them locally
   * so they remain 100% available offline afterward.
   */
  async function syncApproved(opts) {
    const options = opts || {};
    if (!isOnline()) {
      return { ok: false, offline: true, items: getCachedApproved(), meta: getMeta() };
    }

    const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(cfg.projectId)}/databases/(default)/documents/apps/${encodeURIComponent(cfg.appId)}:runQuery?key=${encodeURIComponent(cfg.apiKey)}`;
    const limit = Math.min(100, Math.max(1, Number(options.limit) || cfg.fetchLimit));
    const orderedBody = {
      structuredQuery: {
        from: [{ collectionId: 'submissions' }],
        where: {
          fieldFilter: {
            field: { fieldPath: 'status' },
            op: 'EQUAL',
            value: { stringValue: 'approved' }
          }
        },
        orderBy: [{ field: { fieldPath: 'createdAt' }, direction: 'DESCENDING' }],
        limit
      }
    };
    const fallbackBody = {
      structuredQuery: {
        from: [{ collectionId: 'submissions' }],
        where: {
          fieldFilter: {
            field: { fieldPath: 'status' },
            op: 'EQUAL',
            value: { stringValue: 'approved' }
          }
        },
        limit
      }
    };

    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), 12000) : null;
    try {
      let res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(orderedBody),
        signal: controller ? controller.signal : undefined
      });
      if (res.status === 400) {
        // Resilient fallback if composite index is still building
        res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(fallbackBody),
          signal: controller ? controller.signal : undefined
        });
      }
      if (!res.ok) {
        let detail = '';
        try { detail = await res.text(); } catch (_) {}
        return { ok: false, status: res.status, detail, items: getCachedApproved(), meta: getMeta() };
      }
      const rows = await res.json();
      const items = (Array.isArray(rows) ? rows : [])
        .filter(r => r && r.document)
        .map(r => decodeFirestoreDoc(r.document))
        .filter(x => x.text && RE_HAS_GEEZ.test(x.text))
        .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));

      writeJson(kApproved(), items);
      const meta = saveMeta({ joined: true, lastSyncAt: Date.now(), lastCount: items.length });
      return { ok: true, items, meta };
    } catch (err) {
      return { ok: false, error: String(err), items: getCachedApproved(), meta: getMeta() };
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  function leaveCommunity() {
    saveMeta({ joined: false });
  }

  function init(userConfig) {
    cfg = Object.assign({}, DEFAULT_CONFIG, userConfig || {});
    initialized = true;
    if (!onlineListenerBound && typeof window !== 'undefined') {
      onlineListenerBound = true;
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
    validateContribution,
    submitContribution,
    flushOutbox,
    syncApproved,
    getCachedApproved,
    getOutbox,
    getMeta,
    leaveCommunity,
    isOnline,
    getConfig: () => Object.assign({}, cfg),
    isInitialized: () => initialized
  };

  global.TigrignaCommunity = api;
})(typeof window !== 'undefined' ? window : globalThis);
