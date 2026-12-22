/**
 * LEON Football Admin Inline Editor & DPO Training Logger (`src/admin-dpo.js`)
 * ---------------------------------------------------------------------------
 * Authenticated Cloudflare Worker endpoints for immediate live article fixes,
 * hiding broken/spam items, and logging (rejected vs chosen) DPO preference
 * pairs to Firestore `apps/sports/dpo_pairs/{articleId}`.
 *
 * Zero external npm packages: uses Web Crypto API (RS256) to mint short-lived
 * Google OAuth2 access tokens from `env.FIREBASE_SERVICE_ACCOUNT_JSON`.
 */

const DEFAULT_PROJECT_ID = 'tigrigna-heritage-hub';
const OAUTH_TOKEN_URI = 'https://oauth2.googleapis.com/token';
const FIRESTORE_SCOPE = 'https://www.googleapis.com/auth/datastore';
const TOKEN_CACHE_MAX_TTL_MS = 50 * 60 * 1000;
const ALLOWED_ERROR_TAGS = new Set(['HALLUCINATION', 'ENTITY', 'GRAMMAR', 'TONE', 'TRUNCATED', 'OTHER', '']);

const tokenCache = new Map();

export function resetTokenCacheForTests() {
  tokenCache.clear();
}

function timingSafeEqualStr(a, b) {
  const enc = new TextEncoder();
  const ab = enc.encode(String(a || ''));
  const bb = enc.encode(String(b || ''));
  const len = Math.max(ab.length, bb.length);
  let diff = ab.length ^ bb.length;
  for (let i = 0; i < len; i++) {
    diff |= (ab[i] || 0) ^ (bb[i] || 0);
  }
  return diff === 0 && ab.length > 0;
}

export function verifyAdminBearer(request, env = {}) {
  const expected = String(env?.ADMIN_API_KEY || '').trim();
  if (!expected) {
    return {
      ok: false,
      status: 503,
      error: 'ADMIN_API_KEY secret is not configured on Worker.',
    };
  }
  const authHeader = String(request.headers.get('Authorization') || '').trim();
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match) {
    return {
      ok: false,
      status: 401,
      error: 'Unauthorized. Missing Bearer token.',
    };
  }
  const provided = match[1].trim();
  if (!timingSafeEqualStr(provided, expected)) {
    return {
      ok: false,
      status: 401,
      error: 'Unauthorized. Invalid admin key.',
    };
  }
  return { ok: true };
}

function bytesToBase64Url(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function utf8ToBase64Url(str) {
  return bytesToBase64Url(new TextEncoder().encode(str));
}

function base64ToBytes(b64) {
  const cleaned = String(b64 || '').replace(/[^A-Za-z0-9+/=]/g, '');
  const bin = atob(cleaned);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

export function parseServiceAccountJson(raw) {
  const trimmed = String(raw || '').trim();
  if (!trimmed) {
    throw new Error('FIREBASE_SERVICE_ACCOUNT_JSON secret is not configured.');
  }
  let jsonStr = trimmed;
  if (!trimmed.startsWith('{')) {
    const decoded = new TextDecoder().decode(base64ToBytes(trimmed)).trim();
    if (!decoded.startsWith('{')) {
      throw new Error('FIREBASE_SERVICE_ACCOUNT_JSON is neither valid JSON nor Base64 JSON.');
    }
    jsonStr = decoded;
  }
  const sa = JSON.parse(jsonStr);
  if (!sa || typeof sa !== 'object' || !sa.client_email || !sa.private_key) {
    throw new Error('FIREBASE_SERVICE_ACCOUNT_JSON must contain client_email and private_key.');
  }
  return {
    projectId: String(sa.project_id || DEFAULT_PROJECT_ID).trim() || DEFAULT_PROJECT_ID,
    clientEmail: String(sa.client_email).trim(),
    privateKeyPem: String(sa.private_key).replace(/\\n/g, '\n').trim(),
    tokenUri: String(sa.token_uri || OAUTH_TOKEN_URI).trim() || OAUTH_TOKEN_URI,
  };
}

function pemPkcs8ToDer(pem) {
  const body = String(pem || '')
    .replace(/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/g, '')
    .replace(/-----END [A-Z0-9 ]*PRIVATE KEY-----/g, '')
    .replace(/\s+/g, '');
  if (!body) {
    throw new Error('Service account private_key PEM is empty or malformed.');
  }
  return base64ToBytes(body);
}

export async function signServiceAccountJwt(sa, nowSec = Math.floor(Date.now() / 1000)) {
  const headerB64 = utf8ToBase64Url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const payloadB64 = utf8ToBase64Url(
    JSON.stringify({
      iss: sa.clientEmail,
      scope: FIRESTORE_SCOPE,
      aud: sa.tokenUri || OAUTH_TOKEN_URI,
      iat: nowSec,
      exp: nowSec + 3600,
    })
  );
  const signingInput = `${headerB64}.${payloadB64}`;
  const keyBytes = pemPkcs8ToDer(sa.privateKeyPem);
  const cryptoKey = await crypto.subtle.importKey(
    'pkcs8',
    keyBytes.buffer,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sigBuf = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    cryptoKey,
    new TextEncoder().encode(signingInput)
  );
  const sigB64 = bytesToBase64Url(new Uint8Array(sigBuf));
  return `${signingInput}.${sigB64}`;
}

export async function getFirestoreAccessToken(env = {}, fetchImpl = fetch) {
  const sa = parseServiceAccountJson(env?.FIREBASE_SERVICE_ACCOUNT_JSON);
  const cacheKey = `${sa.projectId}|${sa.clientEmail}`;
  const nowMs = Date.now();
  const cached = tokenCache.get(cacheKey);
  if (cached && cached.expiresAtMs > nowMs + 30000) {
    return { accessToken: cached.accessToken, projectId: sa.projectId };
  }

  const assertion = await signServiceAccountJwt(sa, Math.floor(nowMs / 1000));
  const formBody =
    'grant_type=' +
    encodeURIComponent('urn:ietf:params:oauth:grant-type:jwt-bearer') +
    '&assertion=' +
    encodeURIComponent(assertion);

  const resp = await fetchImpl(sa.tokenUri || OAUTH_TOKEN_URI, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: formBody,
  });

  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    throw new Error(`Google OAuth2 token exchange failed (${resp.status}): ${errText.slice(0, 180)}`);
  }

  const data = await resp.json();
  const accessToken = String(data?.access_token || '').trim();
  if (!accessToken) {
    throw new Error('Google OAuth2 response missing access_token.');
  }
  const expiresInSec = Number(data?.expires_in) || 3600;
  const ttlMs = Math.max(60000, Math.min(TOKEN_CACHE_MAX_TTL_MS, (expiresInSec - 300) * 1000));
  tokenCache.set(cacheKey, { accessToken, expiresAtMs: nowMs + ttlMs });
  return { accessToken, projectId: sa.projectId };
}

function firestoreDocUrl(projectId, docPath) {
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents/${docPath}`;
}

export function decodeFsValue(val) {
  if (!val || typeof val !== 'object') return null;
  if (val.nullValue !== undefined) return null;
  if (val.stringValue !== undefined) return String(val.stringValue);
  if (val.booleanValue !== undefined) return Boolean(val.booleanValue);
  if (val.integerValue !== undefined) return Number(val.integerValue);
  if (val.doubleValue !== undefined) return Number(val.doubleValue);
  if (val.timestampValue !== undefined) return String(val.timestampValue);
  if (val.arrayValue && Array.isArray(val.arrayValue.values)) {
    return val.arrayValue.values.map(decodeFsValue);
  }
  if (val.mapValue && val.mapValue.fields) {
    return decodeFsFields(val.mapValue.fields);
  }
  return null;
}

export function decodeFsFields(fields) {
  const out = {};
  if (!fields || typeof fields !== 'object') return out;
  for (const [k, v] of Object.entries(fields)) {
    out[k] = decodeFsValue(v);
  }
  return out;
}

export function encodeFsValue(val) {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === 'boolean') return { booleanValue: val };
  if (typeof val === 'number') {
    if (Number.isInteger(val)) return { integerValue: String(val) };
    return { doubleValue: val };
  }
  if (typeof val === 'string') return { stringValue: val };
  if (Array.isArray(val)) {
    return { arrayValue: { values: val.map(encodeFsValue) } };
  }
  if (typeof val === 'object') {
    return { mapValue: { fields: encodeFsFields(val) } };
  }
  return { stringValue: String(val) };
}

export function encodeFsFields(obj) {
  const fields = {};
  for (const [k, v] of Object.entries(obj || {})) {
    if (v === undefined) continue;
    fields[k] = encodeFsValue(v);
  }
  return fields;
}

function isValidDocId(id) {
  return typeof id === 'string' && /^[A-Za-z0-9._-]{1,128}$/.test(id);
}

function normalizeErrorTag(raw) {
  const cleaned = String(raw || '').trim().toUpperCase();
  if (!cleaned) return '';
  return ALLOWED_ERROR_TAGS.has(cleaned) ? cleaned : 'OTHER';
}

export async function fsGetDoc(projectId, accessToken, docPath, fetchImpl) {
  const resp = await fetchImpl(firestoreDocUrl(projectId, docPath), {
    method: 'GET',
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (resp.status === 404) return null;
  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    throw new Error(`Firestore GET ${docPath} failed (${resp.status}): ${errText.slice(0, 180)}`);
  }
  const doc = await resp.json();
  return decodeFsFields(doc.fields || {});
}

export async function fsPatchDoc(projectId, accessToken, docPath, dataObj, updateMaskPaths, fetchImpl, opts = {}) {
  const params = new URLSearchParams();
  if (Array.isArray(updateMaskPaths)) {
    for (const fieldPath of updateMaskPaths) {
      params.append('updateMask.fieldPaths', fieldPath);
    }
  }
  if (opts.mustExist) {
    params.append('currentDocument.exists', 'true');
  }
  const qs = params.toString();
  const url = `${firestoreDocUrl(projectId, docPath)}${qs ? `?${qs}` : ''}`;
  const resp = await fetchImpl(url, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ fields: encodeFsFields(dataObj) }),
  });
  if (resp.status === 404) {
    const notFoundErr = new Error('Document not found.');
    notFoundErr.httpStatus = 404;
    throw notFoundErr;
  }
  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    throw new Error(`Firestore PATCH ${docPath} failed (${resp.status}): ${errText.slice(0, 180)}`);
  }
  return resp.json();
}

async function fsListCollectionAll(projectId, accessToken, collectionPath, fetchImpl) {
  const docs = [];
  let pageToken = '';
  for (let page = 0; page < 50; page++) {
    const params = new URLSearchParams({ pageSize: '100' });
    if (pageToken) params.set('pageToken', pageToken);
    const url = `${firestoreDocUrl(projectId, collectionPath)}?${params.toString()}`;
    const resp = await fetchImpl(url, {
      method: 'GET',
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (resp.status === 404) break;
    if (!resp.ok) {
      const errText = await resp.text().catch(() => '');
      throw new Error(`Firestore LIST ${collectionPath} failed (${resp.status}): ${errText.slice(0, 180)}`);
    }
    const payload = await resp.json();
    if (Array.isArray(payload.documents)) {
      for (const d of payload.documents) {
        const id = String(d?.name || '').split('/').pop() || '';
        const fields = decodeFsFields(d?.fields || {});
        docs.push({ id, ...fields });
      }
    }
    pageToken = String(payload.nextPageToken || '').trim();
    if (!pageToken) break;
  }
  return docs;
}

export async function handleAdminRequest(request, pathname, env = {}, fetchImpl = fetch, corsHeaders = {}) {
  const json = (payload, status = 200, extra = {}) =>
    new Response(JSON.stringify(payload), {
      status,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        ...corsHeaders,
        ...extra,
      },
    });

  const auth = verifyAdminBearer(request, env);
  if (!auth.ok) {
    return json({ ok: false, error: auth.error }, auth.status);
  }

  if (pathname === '/api/admin/edit-article') {
    if (request.method !== 'POST') {
      return json({ ok: false, error: 'Method Not Allowed. Use POST.' }, 405);
    }
    let body;
    try {
      body = await request.json();
    } catch {
      return json({ ok: false, error: 'Invalid JSON request body.' }, 400);
    }
    const articleId = String(body?.articleId || '').trim();
    const tiTitle = typeof body?.tiTitle === 'string' ? body.tiTitle.trim() : '';
    const tiBody = typeof body?.tiBody === 'string' ? body.tiBody.trim() : '';
    const errorTag = normalizeErrorTag(body?.errorTag);

    if (!isValidDocId(articleId)) {
      return json({ ok: false, error: 'Valid articleId is required.' }, 400);
    }
    if (!tiBody || tiBody.length > 4000) {
      return json({ ok: false, error: 'tiBody must be a non-empty string up to 4000 chars.' }, 400);
    }
    if (tiTitle.length > 500) {
      return json({ ok: false, error: 'tiTitle must be at most 500 chars.' }, 400);
    }

    try {
      const { accessToken, projectId } = await getFirestoreAccessToken(env, fetchImpl);
      const articlePath = `apps/sports/articles/${encodeURIComponent(articleId)}`;
      const dpoPath = `apps/sports/dpo_pairs/${encodeURIComponent(articleId)}`;

      const [existingArticle, existingDpo] = await Promise.all([
        fsGetDoc(projectId, accessToken, articlePath, fetchImpl),
        fsGetDoc(projectId, accessToken, dpoPath, fetchImpl),
      ]);

      if (!existingArticle) {
        return json({ ok: false, error: `Article '${articleId}' not found.` }, 404);
      }

      const origArticleTiBody = String(
        existingArticle.originalTiBody ??
          existingArticle.tiBody ??
          existingArticle.tiSummary ??
          existingArticle.tiBrief ??
          existingArticle.tiTitle ??
          ''
      ).trim();

      const nowIso = new Date().toISOString();
      const articlePatch = {
        tiBody,
        tiSummary: tiBody,
        tiBrief: tiBody,
        humanEdited: true,
        editedAt: nowIso,
      };
      const articleMask = ['tiBody', 'tiSummary', 'tiBrief', 'humanEdited', 'editedAt'];
      if (!existingArticle.originalTiBody && origArticleTiBody) {
        articlePatch.originalTiBody = origArticleTiBody;
        articleMask.push('originalTiBody');
      }
      if (tiTitle) {
        articlePatch.tiTitle = tiTitle;
        articleMask.push('tiTitle');
      }

      const origEnTitle = String(existingDpo?.enTitle ?? existingArticle.enTitle ?? '').trim();
      const origEnSnippet = String(
        existingDpo?.enSnippet ??
          existingArticle.enBody ??
          existingArticle.enSummary ??
          existingArticle.enSnippet ??
          existingArticle.enTitle ??
          ''
      ).trim();
      const origRejectedTiTitle = String(
        existingDpo ? existingDpo.rejectedTiTitle ?? '' : existingArticle.tiTitle ?? ''
      ).trim();
      const origRejectedTiBody = String(
        existingDpo
          ? existingDpo.rejectedTiBody ?? ''
          : existingArticle.tiBody ?? existingArticle.tiSummary ?? existingArticle.tiBrief ?? existingArticle.tiTitle ?? ''
      ).trim();

      const dpoRecord = {
        articleId,
        enTitle: origEnTitle,
        enSnippet: origEnSnippet,
        rejectedTiTitle: origRejectedTiTitle,
        rejectedTiBody: origRejectedTiBody,
        chosenTiTitle: tiTitle || origRejectedTiTitle,
        chosenTiBody: tiBody,
        errorTag,
        modelTag: String(existingDpo?.modelTag || existingArticle.modelTag || 'full100_sft_v5').trim(),
        src: String(existingDpo?.src || existingArticle.src || '').trim(),
        tag: String(existingDpo?.tag || existingArticle.tag || '').trim(),
        sourceType: String(existingDpo?.sourceType || existingArticle.sourceType || '').trim(),
        createdAt: String(existingDpo?.createdAt || nowIso),
        updatedAt: nowIso,
      };

      await Promise.all([
        fsPatchDoc(projectId, accessToken, articlePath, articlePatch, articleMask, fetchImpl, { mustExist: true }),
        fsPatchDoc(projectId, accessToken, dpoPath, dpoRecord, null, fetchImpl),
      ]);

      return json({
        ok: true,
        articleId,
        humanEdited: true,
        editedAt: nowIso,
        preservedOriginalRejected: Boolean(existingDpo),
        article: {
          tiTitle: tiTitle || String(existingArticle.tiTitle || ''),
          tiBody,
        },
        dpo: dpoRecord,
      });
    } catch (err) {
      const status = typeof err?.httpStatus === 'number' ? err.httpStatus : 502;
      return json({ ok: false, error: err?.message || 'Failed to update article.' }, status);
    }
  }

  if (pathname === '/api/admin/hide-article') {
    if (request.method !== 'POST') {
      return json({ ok: false, error: 'Method Not Allowed. Use POST.' }, 405);
    }
    let body;
    try {
      body = await request.json();
    } catch {
      return json({ ok: false, error: 'Invalid JSON request body.' }, 400);
    }
    const articleId = String(body?.articleId || '').trim();
    const reason = String(body?.reason || 'admin_hidden').trim().slice(0, 200);
    if (!isValidDocId(articleId)) {
      return json({ ok: false, error: 'Valid articleId is required.' }, 400);
    }

    try {
      const { accessToken, projectId } = await getFirestoreAccessToken(env, fetchImpl);
      const articlePath = `apps/sports/articles/${encodeURIComponent(articleId)}`;
      const nowIso = new Date().toISOString();
      await fsPatchDoc(
        projectId,
        accessToken,
        articlePath,
        {
          hidden: true,
          translationStatus: 'hidden_by_admin',
          hiddenReason: reason,
          hiddenAt: nowIso,
        },
        ['hidden', 'translationStatus', 'hiddenReason', 'hiddenAt'],
        fetchImpl,
        { mustExist: true }
      );
      return json({
        ok: true,
        articleId,
        hidden: true,
        translationStatus: 'hidden_by_admin',
        hiddenReason: reason,
        hiddenAt: nowIso,
      });
    } catch (err) {
      const status = typeof err?.httpStatus === 'number' ? err.httpStatus : 502;
      return json({ ok: false, error: err?.message || 'Failed to hide article.' }, status);
    }
  }

  if (pathname === '/api/admin/export-dpo') {
    if (request.method !== 'GET') {
      return json({ ok: false, error: 'Method Not Allowed. Use GET.' }, 405);
    }
    const url = new URL(request.url);
    const countOnly = url.searchParams.get('countOnly') === '1';

    try {
      const { accessToken, projectId } = await getFirestoreAccessToken(env, fetchImpl);
      const rows = await fsListCollectionAll(projectId, accessToken, 'apps/sports/dpo_pairs', fetchImpl);
      rows.sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));

      if (countOnly) {
        return json({ ok: true, count: rows.length });
      }

      const ndjson = rows
        .map((r) => {
          const enRef = r.enSnippet || r.enTitle || '';
          return JSON.stringify({
            prompt: enRef
              ? `Translate this football news brief accurately into natural Eritrean Tigrigna:\n\n${enRef}`
              : '',
            chosen: r.chosenTiBody || '',
            rejected: r.rejectedTiBody || '',
            articleId: r.articleId || r.id || '',
            enTitle: r.enTitle || '',
            enSnippet: r.enSnippet || '',
            rejectedTiTitle: r.rejectedTiTitle || '',
            rejectedTiBody: r.rejectedTiBody || '',
            chosenTiTitle: r.chosenTiTitle || '',
            chosenTiBody: r.chosenTiBody || '',
            errorTag: r.errorTag || '',
            modelTag: r.modelTag || 'full100_sft_v5',
            src: r.src || '',
            tag: r.tag || '',
            sourceType: r.sourceType || '',
            createdAt: r.createdAt || '',
            updatedAt: r.updatedAt || '',
          });
        })
        .join('\n');

      return new Response(ndjson ? `${ndjson}\n` : '', {
        status: 200,
        headers: {
          'Content-Type': 'application/x-ndjson; charset=utf-8',
          'Content-Disposition': 'attachment; filename="dpo_pairs_v6.jsonl"',
          'Cache-Control': 'no-store',
          'X-Dpo-Count': String(rows.length),
          ...corsHeaders,
        },
      });
    } catch (err) {
      return json({ ok: false, error: err?.message || 'Failed to export DPO pairs.' }, 502);
    }
  }

  // 4. POST /api/admin/chat-log
  if (pathname === '/api/admin/chat-log' && request.method === 'POST') {
    let body;
    try {
      body = await request.json();
    } catch {
      return json({ ok: false, error: 'Invalid JSON body.' }, 400);
    }

    const sessionId = String(body?.sessionId || '').trim();
    const messages = Array.isArray(body?.messages) ? body.messages : [];
    const modelTag = String(body?.modelTag || 'full100_sft_v5').trim();
    if (!sessionId || !/^[a-zA-Z0-9_-]{4,80}$/.test(sessionId)) {
      return json({ ok: false, error: 'Invalid sessionId.' }, 400);
    }

    try {
      const { token, projectId } = await getGoogleAccessToken(env, fetchImpl);
      const nowIso = new Date().toISOString();

      await firestorePatchDoc(
        projectId,
        token,
        `apps/chat/sessions/${encodeURIComponent(sessionId)}`,
        {
          sessionId,
          messagesJson: JSON.stringify(messages),
          turnCount: messages.length,
          modelTag,
          updatedAt: nowIso,
        },
        null,
        fetchImpl
      );

      let dpoWritten = false;
      const editedTurnIndex = body?.editedTurnIndex;
      const rejectedReply = String(body?.rejectedReply || '').trim();
      const chosenReply = String(body?.chosenReply || '').trim();
      if (Number.isInteger(editedTurnIndex) && editedTurnIndex >= 0 && rejectedReply && chosenReply && rejectedReply !== chosenReply) {
        const dpoDocId = `${sessionId}_${editedTurnIndex}`;
        const existingDpo = await firestoreGetDoc(
          projectId,
          token,
          `apps/chat/dpo_pairs/${encodeURIComponent(dpoDocId)}`,
          fetchImpl
        );
        const origRejected = existingDpo ? String(existingDpo.rejectedReply || rejectedReply) : rejectedReply;
        const contextMsgs = messages.slice(0, editedTurnIndex);
        const prevUser = [...contextMsgs].reverse().find((m) => m.role === 'user');

        await firestorePatchDoc(
          projectId,
          token,
          `apps/chat/dpo_pairs/${encodeURIComponent(dpoDocId)}`,
          {
            sessionId,
            turnIndex: editedTurnIndex,
            messagesContextJson: JSON.stringify(contextMsgs),
            rejectedReply: origRejected,
            chosenReply,
            userRawTigrignizi: String(prevUser?.rawInput || ''),
            modelTag,
            updatedAt: nowIso,
          },
          null,
          fetchImpl
        );
        dpoWritten = true;
      }

      return json({ ok: true, sessionId, dpoWritten, updatedAt: nowIso });
    } catch (err) {
      return json({ ok: false, error: err?.message || 'Failed to log chat session.' }, 502);
    }
  }

  // 5. GET /api/admin/export-chat?format=sft|dpo
  if (pathname === '/api/admin/export-chat' && request.method === 'GET') {
    const reqUrl = new URL(request.url);
    const fmt = String(reqUrl.searchParams.get('format') || 'dpo').toLowerCase();
    try {
      const { token, projectId } = await getGoogleAccessToken(env, fetchImpl);
      const colPath = fmt === 'sft' ? 'apps/chat/sessions' : 'apps/chat/dpo_pairs';
      const rows = await firestoreListDocs(projectId, token, colPath, fetchImpl);
      const ndjson = rows
        .map((r) => {
          if (fmt === 'sft') {
            let msgs = [];
            try { msgs = JSON.parse(r.messagesJson || '[]'); } catch { msgs = []; }
            return JSON.stringify({
              sessionId: r.sessionId || r.id || '',
              modelTag: r.modelTag || 'full100_sft_v5',
              messages: msgs.map((m) => ({ role: m.role, content: m.content })),
              updatedAt: r.updatedAt || '',
            });
          }
          let ctx = [];
          try { ctx = JSON.parse(r.messagesContextJson || '[]'); } catch { ctx = []; }
          return JSON.stringify({
            sessionId: r.sessionId || '',
            turnIndex: Number(r.turnIndex || 0),
            messagesContext: ctx,
            rejected: r.rejectedReply || '',
            chosen: r.chosenReply || '',
            userRawTigrignizi: r.userRawTigrignizi || '',
            modelTag: r.modelTag || 'full100_sft_v5',
            updatedAt: r.updatedAt || '',
          });
        })
        .join('\n');

      return new Response(ndjson ? `${ndjson}\n` : '', {
        status: 200,
        headers: {
          'Content-Type': 'application/x-ndjson; charset=utf-8',
          'Content-Disposition': `attachment; filename="fiska_chat_${fmt}.jsonl"`,
          'Cache-Control': 'no-store',
          ...corsHeaders,
        },
      });
    } catch (err) {
      return json({ ok: false, error: err?.message || 'Failed to export chat data.' }, 502);
    }
  }

  // 6. POST /api/admin/wake-gpu
  if (pathname === '/api/admin/wake-gpu' && request.method === 'POST') {
    const base = String(env?.LLM_ENDPOINT_URL || '').trim().replace(/\/+$/, '');
    if (!base) {
      return json({ ok: false, awake: false, error: 'LLM_ENDPOINT_URL not configured.' }, 500);
    }
    const statusUrl = base.replace(/\/v1\/chat\/completions$/i, '') + '/status';
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 60000);
    try {
      const resp = await fetchImpl(statusUrl, {
        method: 'GET',
        headers: env?.LLM_API_KEY ? { Authorization: `Bearer ${env.LLM_API_KEY}` } : {},
        signal: ctrl.signal,
      });
      return json({ ok: resp.ok, awake: resp.ok, status: resp.status });
    } catch (err) {
      return json({ ok: false, awake: false, error: err?.name === 'AbortError' ? 'timeout' : String(err?.message || err) });
    } finally {
      clearTimeout(timer);
    }
  }

  return json({ ok: false, error: 'Admin endpoint not found.' }, 404);
}
