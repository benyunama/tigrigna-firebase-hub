/* =========================================================================
   LEON Core — Unified Config, Web App Sharing, WebView Guard,
   Cross-LEON Discovery Drawer & Multi-Domain LLM Client
   Parent Brand: LEON (LEON Software) · Firebase Umbrella: tigrigna-heritage-hub
   ========================================================================= */

(function (global) {
  'use strict';

  // Cloudflare Worker AI Gateway URL ($0 Firebase Spark + Cloudflare Worker stack).
  const DEFAULT_GATEWAY = 'https://leon-ai-gateway.leon-ai-gateway.workers.dev/leonAiChat';
  const WEB_BASE = 'https://tigrigna-heritage-hub.web.app';

  const LEON_CONFIG = {
    parentBrand: 'LEON',
    organization: 'LEON Software',
    attribution: 'Built by LEON · LEON Software',
    firebaseProjectId: 'tigrigna-heritage-hub',
    webBaseUrl: WEB_BASE,
    aiGatewayUrl:
      (typeof localStorage !== 'undefined' && localStorage.getItem('leon_ai_gateway_url')) ||
      DEFAULT_GATEWAY,
    apps: {
      sports: {
        appId: 'sports',
        legacyAppId: 'leon-sports',
        packageName: 'com.leonapps.sports',
        hostingTarget: 'sports',
        nameTi: 'LEON ስፖርት',
        nameEn: 'Tigrigna Sports News',
        badge: '🚴',
        webUrl: `${WEB_BASE}/sports`,
        apkUrl: '',
        shareTitle: 'LEON Sports — ዜና ስፖርት ብትግርኛ',
        shareText: `🚴 LEON Sports — ዕለታዊ ዜና ብሽክለታ፡ ኵዕሶ እግርን ኣትለቲክስን ብጽሩይ ትግርኛ!\n\n${WEB_BASE}/sports`,
        defaultAiDomain: 'leon_sports',
        discoveryEligible: true,
      },
      proverbs: {
        appId: 'proverbs',
        legacyAppId: 'tigrigna-proverbs',
        packageName: 'com.leonapps.proverbs',
        hostingTarget: 'proverbs',
        nameTi: 'ጥንታዊ ምስላታት',
        nameEn: 'Tigrigna Proverbs',
        badge: '📜',
        webUrl: `${WEB_BASE}/`,
        apkUrl: 'https://drive.google.com/file/d/1Y4q2rdJJ89QM2nKyR1Y-0rSSE1nuRIAP/view',
        shareTitle: 'ጥንታዊ ምስላታት — LEON',
        shareText: `📜 ጥንታዊ ምስላታት ትግርኛ — ዕለታዊ 5 ምስላታት ብዘይ ኢንተርነት ተጻወት!\n\n${WEB_BASE}/`,
        defaultAiDomain: 'leon_proverbs',
        discoveryEligible: true,
      },
      scramble: {
        appId: 'scramble',
        legacyAppId: 'fidel-scramble',
        packageName: 'com.leonapps.scramble',
        hostingTarget: 'scramble',
        nameTi: 'ቃል ህነጽ',
        nameEn: 'Daily Word Scramble',
        badge: '🧩',
        webUrl: `${WEB_BASE}/scramble`,
        apkUrl: 'https://drive.google.com/file/d/1nvSWTVMPjuTv-HXnZF9qfnv3AdwuViqz/view',
        shareTitle: 'ቃል ህነጽ — LEON',
        shareText: `🧩 ቃል ህነጽ — ፊደላት ግእዝ ብምትሕውዋስ 500 ደረጃታትን ዕለታዊ ጸወታን!\n\n${WEB_BASE}/scramble`,
        defaultAiDomain: 'leon_general',
        discoveryEligible: true,
      },
      riddles: {
        appId: 'riddles',
        legacyAppId: 'tigrigna-riddles',
        packageName: 'com.leonapps.riddles',
        hostingTarget: 'riddles',
        nameTi: 'ሕንቅልሕንቅሊተይ',
        nameEn: '155 Tigrigna Riddles',
        badge: '🏺',
        webUrl: `${WEB_BASE}/riddles`,
        apkUrl: 'https://drive.google.com/file/d/1UfnPtNpnIeO28JgG-Q7cEEBBXRJZJYPX/view',
        shareTitle: 'ሕንቅልሕንቅሊተይ — LEON',
        shareText: `🏺 ሕንቅልሕንቅሊተይ ሰናብ ሰናቢተይ — 155 ባህላዊ ሕንቅልሕንቅሊተይ ትግርኛ!\n\n${WEB_BASE}/riddles`,
        defaultAiDomain: 'leon_riddles',
        discoveryEligible: true,
      },
      ai: {
        appId: 'ai',
        legacyAppId: 'leon-ai',
        packageName: 'com.leonapps.ai',
        hostingTarget: 'ai',
        nameTi: 'LEON AI',
        nameEn: 'Tigrigna AI Assistant',
        badge: '✨',
        webUrl: `${WEB_BASE}/ai`,
        apkUrl: 'https://drive.google.com/file/d/1jEVkNDkjbAW3gvkhjJTpiHWkPBM7v-da/view',
        shareTitle: 'LEON AI — LEON Sports & ትግርኛ AI',
        shareText: `🚴 LEON AI — ዜና ስፖርትን ሓፈሻዊ ሓገዝን ብጽሩይ ትግርኛን እንግሊዝን!\n\n${WEB_BASE}/ai`,
        defaultAiDomain: 'leon_sports',
        discoveryEligible: true,
      },
    },
    domains: {
      leon_sports: {
        id: 'leon_sports',
        name: 'LEON Sports',
        tiName: 'LEON ስፖርት',
        icon: '🚴',
        accent: '#B45309',
        placeholder: 'ብዛዕባ ብሽክለታ፡ ኵዕሶ እግሪ፡ ኣትለቲክስ ሕተት ወይ ዜና ለጥፍ…',
      },
      leon_general: {
        id: 'leon_general',
        name: 'LEON General',
        tiName: 'LEON ሓፈሻዊ',
        icon: '✨',
        accent: '#1D4ED8',
        placeholder: 'ብትግርኛ ወይ ብእንግሊዝ ዝኾነ ሕቶ ሕተት…',
      },
      leon_proverbs: {
        id: 'leon_proverbs',
        name: 'LEON Proverbs',
        tiName: 'LEON ምስላታት',
        icon: '📜',
        accent: '#1E3A8A',
        placeholder: 'ትርጉምን ባህላዊ ኣጠቓቕማን ምስላ ሕተት…',
      },
      leon_riddles: {
        id: 'leon_riddles',
        name: 'LEON Riddles',
        tiName: 'LEON ሕንቅልሕንቅሊተይ',
        icon: '🏺',
        accent: '#B43726',
        placeholder: 'ብዛዕባ ባህላዊ ትርጉም ወይ ሓበሬታ ሕንቅልሕንቅሊተይ ሕተት…',
      },
    },
  };

  /**
   * Detect whether the app is running inside a native LEON Android WebView APK
   * (WebViewAssetLoader on appassets.androidplatform.net or native JS bridges).
   */
  function isLeonAndroidWebView() {
    try {
      const host = (global.location && global.location.hostname) || '';
      const proto = (global.location && global.location.protocol) || '';
      if (host === 'appassets.androidplatform.net' || proto === 'file:') return true;
      if (
        global.ProverbsAndroid ||
        global.RiddlesAndroid ||
        global.LeonAiAndroid ||
        (global.ScrambleEngine && !global.ScrambleEngine.__isWeb)
      ) {
        return true;
      }
      const ua = (typeof navigator !== 'undefined' && navigator.userAgent) || '';
      if (/; wv\)/i.test(ua) && /Android/i.test(ua)) return true;
    } catch (_) {}
    return false;
  }

  /**
   * Deterministic YYYY-MM-DD local date key & stable 32-bit FNV-1a hash
   * so every player in a Facebook/WhatsApp group sees the exact same Daily challenge.
   */
  function getLeonDateKey(offsetDays) {
    const d = new Date();
    if (offsetDays) d.setDate(d.getDate() + offsetDays);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function hashLeonDateKey(dateKey, salt) {
    const str = `${dateKey}|${salt || 'leon'}`;
    let h = 2166136261 >>> 0;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
    }
    return h >>> 0;
  }

  function showFallbackToast(msg) {
    if (typeof document === 'undefined' || !document.body) return;
    let el = document.getElementById('leonGlobalToast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'leonGlobalToast';
      el.className = 'leon-global-toast';
      el.setAttribute('role', 'status');
      el.setAttribute('aria-live', 'polite');
      document.body.appendChild(el);
    }
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(el._t);
    el._t = setTimeout(() => el.classList.remove('show'), 2600);
  }

  function copyTextSafe(text, onToast) {
    const notify = typeof onToast === 'function' ? onToast : showFallbackToast;
    const okMsg = '📋 ተቐዲሑ! (Copied!)';
    if (typeof navigator !== 'undefined' && navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard
        .writeText(text)
        .then(() => notify(okMsg))
        .catch(() => legacyCopy(text, notify, okMsg));
      return;
    }
    legacyCopy(text, notify, okMsg);
  }

  function legacyCopy(text, notify, okMsg) {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      notify(okMsg);
    } catch (_) {
      notify('ምቕዳሕ ኣይተኻእለን (Copy failed)');
    }
  }

  /**
   * Unified Wordle-friendly one-tap share:
   * Keeps the canonical URL cleanly on its own final line for Facebook, Messenger & WhatsApp.
   */
  function shareLeonText(opts) {
    const title = String((opts && opts.title) || 'LEON');
    const url = String((opts && opts.url) || '').trim();
    const rawBody = String((opts && opts.text) || '').trim();
    const onToast = opts && opts.onToast;
    const fullText =
      url && !rawBody.endsWith(url) && !rawBody.includes(url)
        ? `${rawBody}\n\n${url}`
        : rawBody || url;

    if (global.ScrambleEngine && !global.ScrambleEngine.__isWeb && typeof global.ScrambleEngine.shareText === 'function') {
      global.ScrambleEngine.shareText(title, fullText);
      return;
    }
    if (global.ProverbsAndroid && typeof global.ProverbsAndroid.shareText === 'function') {
      global.ProverbsAndroid.shareText(title, fullText);
      return;
    }
    if (global.RiddlesAndroid && typeof global.RiddlesAndroid.shareText === 'function') {
      global.RiddlesAndroid.shareText(title, fullText);
      return;
    }
    if (global.LeonAiAndroid && typeof global.LeonAiAndroid.shareText === 'function') {
      global.LeonAiAndroid.shareText(title, fullText);
      return;
    }
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      navigator.share({ title, text: fullText }).catch((err) => {
        if (err && err.name === 'AbortError') return;
        copyTextSafe(fullText, onToast);
      });
      return;
    }
    copyTextSafe(fullText, onToast);
  }

  function shareLeonApp(appKey, onToast) {
    const info = LEON_CONFIG.apps[appKey] || LEON_CONFIG.apps.proverbs;
    shareLeonText({
      title: info.shareTitle,
      text: info.shareText,
      url: info.webUrl,
      onToast,
    });
  }

  async function askLeonAi({
    domain = 'leon_sports',
    prompt = '',
    history = [],
    language = 'ti',
    taskMode = 'chat',
    articleContext = '',
    idToken = '',
  }) {
    const cleanPrompt = String(prompt || '').trim();
    if (!cleanPrompt) throw new Error('Empty prompt');
    const url =
      (typeof localStorage !== 'undefined' && localStorage.getItem('leon_ai_gateway_url')) ||
      LEON_CONFIG.aiGatewayUrl;

    const headers = { 'Content-Type': 'application/json' };
    if (idToken) headers.Authorization = `Bearer ${idToken}`;

    const bodyPayload = {
      domain,
      prompt: cleanPrompt,
      history: Array.isArray(history) ? history.slice(-10) : [],
      language,
    };
    if (domain === 'leon_sports' && taskMode) {
      bodyPayload.taskMode = taskMode;
    }
    const cleanCtx = String(articleContext || '').trim();
    if (domain === 'leon_sports' && cleanCtx) {
      bodyPayload.articleContext = cleanCtx;
    }

    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), 100000) : null;
    try {
      const resp = await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(bodyPayload),
        signal: ctrl ? ctrl.signal : undefined,
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        throw new Error(data.error || `LEON AI Gateway HTTP ${resp.status}`);
      }
      return data;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  function detectCurrentAppKey() {
    if (typeof document !== 'undefined') {
      const attr = document.documentElement && document.documentElement.getAttribute('data-leon-app');
      if (attr && LEON_CONFIG.apps[attr]) return attr;
    }
    const path = (global.location && global.location.pathname) || '/';
    if (path.startsWith('/sports')) return 'sports';
    if (path.startsWith('/scramble')) return 'scramble';
    if (path.startsWith('/riddles')) return 'riddles';
    if (path.startsWith('/ai')) return 'ai';
    return 'proverbs';
  }

  /**
   * Mount Web -> Native APK Install Banner and Cross-LEON Discovery Drawer
   * (strictly hidden inside Android APK WebViews).
   */
  function mountLeonWebSuite() {
    if (typeof document === 'undefined' || !document.body) return;
    if (document.getElementById('leonSuiteMounted')) return;

    const appKey = detectCurrentAppKey();
    const appInfo = LEON_CONFIG.apps[appKey];
    const inApk = isLeonAndroidWebView();

    const marker = document.createElement('div');
    marker.id = 'leonSuiteMounted';
    marker.hidden = true;
    document.body.appendChild(marker);

    // 1. Web -> Native Android APK Install Banner (ONLY in regular browsers, NEVER inside APK WebView)
    if (!inApk && appInfo && appInfo.apkUrl) {
      const dismissKey = `leon_apk_banner_dismissed_${appKey}`;
      const dismissedUntil = Number(
        (typeof localStorage !== 'undefined' && localStorage.getItem(dismissKey)) || '0'
      );
      if (Date.now() > dismissedUntil) {
        const banner = document.createElement('aside');
        banner.id = 'leonWebInstallBanner';
        banner.className = 'leon-install-banner';
        banner.setAttribute('aria-label', 'Install Android App');
        banner.innerHTML = `
          <div class="leon-install-copy">
            <span class="leon-mark">L</span>
            <div>
              <strong>${appInfo.nameTi} · Android App</strong>
              <span>100% ኦፍላይን ኣብ ሞባይልካ (Offline APK)</span>
            </div>
          </div>
          <div class="leon-install-actions">
            <a class="leon-install-cta" href="${appInfo.apkUrl}" target="_blank" rel="noopener">📥 ኣውርድ</a>
            <button type="button" class="leon-install-close" aria-label="Close">✕</button>
          </div>
        `;
        banner.querySelector('.leon-install-close').addEventListener('click', () => {
          banner.remove();
          try {
            localStorage.setItem(dismissKey, String(Date.now() + 7 * 86400000));
          } catch (_) {}
        });
        document.body.appendChild(banner);
      }
    }

    // 2. Cross-LEON Discovery Drawer (Proverbs, Scramble, Riddles, LEON AI)
    // Excluded inside native Android APKs.
    if (!inApk) {
      const fab = document.createElement('button');
      fab.id = 'leonDiscoveryFab';
      fab.type = 'button';
      fab.className = 'leon-discovery-fab';
      fab.setAttribute('aria-label', 'Explore LEON Apps');
      fab.innerHTML = `<span class="leon-mark">L</span><span>LEON Apps</span>`;

      const backdrop = document.createElement('div');
      backdrop.id = 'leonDiscoveryBackdrop';
      backdrop.className = 'leon-drawer-backdrop hidden';
      backdrop.setAttribute('role', 'dialog');
      backdrop.setAttribute('aria-modal', 'true');
      backdrop.setAttribute('aria-label', 'LEON Apps');

      const itemsHtml = ['sports', 'proverbs', 'scramble', 'riddles', 'ai']
        .map((k) => {
          const item = LEON_CONFIG.apps[k];
          const active = k === appKey;
          return `
            <a class="leon-drawer-item${active ? ' current' : ''}" href="${item.webUrl}">
              <span class="leon-drawer-ico">${item.badge}</span>
              <span class="leon-drawer-meta">
                <strong>${item.nameTi}</strong>
                <small>${item.nameEn}</small>
              </span>
              <span class="leon-drawer-tag">${active ? 'ሕጂ' : 'ክፈት →'}</span>
            </a>`;
        })
        .join('');

      backdrop.innerHTML = `
        <div class="leon-drawer-sheet">
          <div class="leon-drawer-head">
            <div class="leon-drawer-brand">
              <span class="leon-mark">L</span>
              <div>
                <strong>Built by LEON</strong>
                <small>Explore all Tigrigna games &amp; AI</small>
              </div>
            </div>
            <button type="button" class="leon-drawer-close" aria-label="Close">✕</button>
          </div>
          <div class="leon-drawer-list">${itemsHtml}</div>
          ${
            appInfo && appInfo.apkUrl
              ? `<a class="leon-drawer-apk" href="${appInfo.apkUrl}" target="_blank" rel="noopener">📱 ናይ ${appInfo.nameTi} ኣንድሮይድ ኣፕ ኣውርድ (100% ኦፍላይን)</a>`
              : ''
          }
        </div>
      `;

      const closeDrawer = () => backdrop.classList.add('hidden');
      fab.addEventListener('click', () => backdrop.classList.remove('hidden'));
      backdrop.querySelector('.leon-drawer-close').addEventListener('click', closeDrawer);
      backdrop.addEventListener('click', (e) => {
        if (e.target === backdrop) closeDrawer();
      });

      document.body.appendChild(fab);
      document.body.appendChild(backdrop);
    }
  }

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', mountLeonWebSuite, { once: true });
    } else {
      mountLeonWebSuite();
    }
  }

  global.LEON_CONFIG = LEON_CONFIG;
  global.LeonShareApp = shareLeonApp;
  global.LeonShareText = shareLeonText;
  global.LeonIsApkWebView = isLeonAndroidWebView;
  global.LeonDateKey = getLeonDateKey;
  global.LeonDateHash = hashLeonDateKey;
  global.LeonAiClient = { ask: askLeonAi };
})(typeof window !== 'undefined' ? window : globalThis);
