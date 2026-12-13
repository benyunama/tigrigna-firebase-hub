// LEON Sports (/sports) — Cached Tigrigna Sports News Feed & Grounded Q&A Drawer

const CATEGORY_LABELS = {
  cycling: '🚴 ብሽክለታ',
  football: '⚽ ኩዕሶ እግሪ',
  athletics: '🏃 ኣትለቲክስ',
  other: '🏅 ስፖርት',
};

// Built-in sample preview cards shown ONLY when Firestore `apps/sports/articles` has 0 cached documents yet.
const SAMPLE_PREVIEW_ARTICLES = [
  {
    articleId: 'sample-biniam-turin',
    category: 'cycling',
    isEritreaSpotlight: true,
    sourceName: 'Cyclingnews',
    sourceUrl: 'https://www.cyclingnews.com/',
    publishedAt: new Date(Date.now() - 45 * 60000).toISOString(),
    enTitle: 'Biniam Girmay wins 184 km Stage 3 sprint in Turin',
    enSnippet:
      'Eritrean sprinter Biniam Girmay edged past Jasper Philipsen and Dylan Groenewegen in a dramatic sprint finish in Turin to claim the points classification jersey.',
    tiTitle: 'ቢንያም ግርማይ ኣብ ቱሪን ዝተኻየደ 184 ኪ.ሜ. መበል 3 መድረኽ ተዓዊቱ',
    tiBrief: [
      'ኤርትራዊ ተቐዳዳማይ ቢንያም ግርማይ ኣብ ከተማ ቱሪን ዝተኻየደ 184 ኪ.ሜ. መበል 3 መድረኽ ብቕልጡፍ ውድድር ተዓዊቱ።',
      'ንጃስፐር ፊሊፕሰንን ዲላን ግሮነወገንን ብምቕዳም ቀዳማይ ደረጃ ሒዙ።',
      'በዚ ዓወት እዚ ድማ መሪሕነት ነጥቢ (Points Jersey) ክውንን ክኢሉ።',
    ],
    tiTranslation:
      'ኤርትራዊ ተቐዳዳማይ ቢንያም ግርማይ ኣብ ከተማ ቱሪን ዝተኻየደ 184 ኪ.ሜ. መበል 3 መድረኽ ተዓዊቱ። ንጃስፐር ፊሊፕሰንን ዲላን ግሮነወገንን ቀዲሙ ቀዳማይ ብምውጻእ ድማ ማልያ ነጥቢ ክወስድ ክኢሉ።',
    translationStatus: 'done',
    modelTag: 'full100_sft_v3',
  },
  {
    articleId: 'sample-arsenal-bayern',
    category: 'football',
    isEritreaSpotlight: false,
    sourceName: 'BBC Sport Football',
    sourceUrl: 'https://www.bbc.com/sport/football',
    publishedAt: new Date(Date.now() - 2 * 3600000).toISOString(),
    enTitle: 'Arsenal beat Bayern Munich 2-1 in London Champions League clash',
    enSnippet:
      "Bukayo Saka opened the scoring in the 34th minute, Harry Kane equalized before halftime, and Gabriel Martinelli sealed the 2-1 victory in the 78th minute.",
    tiTitle: 'ኣርሰናል ኣብ ለንደን ንባየርን ሙኒክ 2-1 ስዒራታ',
    tiBrief: [
      'ኣርሰናል ኣብ ለንደን ኣብ ዝተኻየደ ጸወታ ሻምፕዮንስ ሊግ ንባየርን ሙኒክ 2-1 ስዒራታ።',
      'ቡካዮ ሳካ ኣብ መበል 34 ደቒቕ ቀዳመይቲ ሽቶ ኣመዝጊቡ፤ ሃሪ ኬን ድማ ቅድሚ ዕረፍቲ ማዕረ ገይሩ።',
      'ጋብሪኤል ማርቲነሊ ኣብ መበል 78 ደቒቕ ካልአይቲ ሽቶ ብምምዝጋብ ዓወት ኣርሰናል ኣረጋጊጹ።',
    ],
    tiTranslation:
      'ኣርሰናል ኣብ ለንደን ንባየርን ሙኒክ 2-1 ስዒራታ። ቡካዮ ሳካ ኣብ 34 ደቒቕ ቀዳመይቲ ሽቶ ኣመዝጊቡ፤ ጋብሪኤል ማርቲነሊ ድማ ኣብ 78 ደቒቕ ዓወት ጋንትኡ ኣረጋጊጹ።',
    translationStatus: 'done',
    modelTag: 'full100_sft_v3',
  },
  {
    articleId: 'sample-aron-kifle',
    category: 'athletics',
    isEritreaSpotlight: true,
    sourceName: 'BBC Sport Athletics',
    sourceUrl: 'https://www.bbc.com/sport/athletics',
    publishedAt: new Date(Date.now() - 5 * 3600000).toISOString(),
    enTitle: 'Eritrean runner Aron Kifle wins Valencia half-marathon in 59:14',
    enSnippet:
      'Eritrean athlete Aron Kifle crossed the line first in 59 minutes and 14 seconds in Valencia ahead of more than 12,000 runners.',
    tiTitle: 'ኤርትራዊ ኣትሌት ኣሮን ክፍለ ፍርቂ ማራቶን ቫለንስያ ብ59:14 ተዓዊቱ',
    tiBrief: [
      'ኤርትራዊ ኣትሌት ኣሮን ክፍለ ኣብ ኣህጉራዊ ውድድር ፍርቂ ማራቶን ከተማ ቫለንስያ ቀዳማይ ወጺኡ።',
      'ነቲ ውድድር ብ59 ደቒቕን 14 ካልኢትን ብምዝዛም ዓወት ኣመዝጊቡ።',
      'ኣብቲ ውድድር ልዕሊ 12,000 ጐየይቲ ተሳቲፎም ነይሮም።',
    ],
    tiTranslation:
      'ኤርትራዊ ኣትሌት ኣሮን ክፍለ ኣብ ከተማ ቫለንስያ ዝተኻየደ ውድድር ፍርቂ ማራቶን ብ59 ደቒቕን 14 ካልኢትን ቀዳማይ ወጺኡ።',
    translationStatus: 'done',
    modelTag: 'full100_sft_v3',
  },
];

const state = {
  category: 'all',
  articles: [],
  usingSamplePreview: false,
  cardLang: {}, // articleId -> 'ti' | 'en'
  qaArticle: null,
  qaLang: 'ti',
  qaHistory: [],
  qaBusy: false,
};

function formatRelativeTime(isoStr) {
  if (!isoStr) return '';
  const ts = new Date(isoStr).getTime();
  if (Number.isNaN(ts)) return '';
  const diffMin = Math.max(0, Math.floor((Date.now() - ts) / 60000));
  if (diffMin < 1) return 'ሕጂ (Just now)';
  if (diffMin < 60) return `ቅድሚ ${diffMin} ደቒቕ`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `ቅድሚ ${diffHr} ሰዓት`;
  const diffDays = Math.floor(diffHr / 24);
  return `ቅድሚ ${diffDays} መዓልቲ`;
}

function decodeFirestoreValue(val) {
  if (!val || typeof val !== 'object') return null;
  if ('stringValue' in val) return val.stringValue;
  if ('booleanValue' in val) return Boolean(val.booleanValue);
  if ('timestampValue' in val) return val.timestampValue;
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return Number(val.doubleValue);
  if ('arrayValue' in val) {
    const arr = val.arrayValue && Array.isArray(val.arrayValue.values) ? val.arrayValue.values : [];
    return arr.map(decodeFirestoreValue).filter((x) => x !== null && x !== '');
  }
  return null;
}

function parseFirestoreDoc(doc) {
  const fields = (doc && doc.fields) || {};
  const id = String((doc && doc.name) || '').split('/').pop() || '';
  const read = (k, fb) => {
    const v = decodeFirestoreValue(fields[k]);
    return v === null || v === undefined ? fb : v;
  };
  return {
    articleId: read('articleId', id),
    category: read('category', 'other'),
    isEritreaSpotlight: Boolean(read('isEritreaSpotlight', false)),
    sourceName: read('sourceName', 'LEON Sports'),
    sourceUrl: read('sourceUrl', ''),
    publishedAt: read('publishedAt', ''),
    enTitle: read('enTitle', ''),
    enSnippet: read('enSnippet', ''),
    tiTitle: read('tiTitle', ''),
    tiBrief: Array.isArray(read('tiBrief', [])) ? read('tiBrief', []) : [],
    tiTranslation: read('tiTranslation', ''),
    translationStatus: read('translationStatus', 'pending'),
    modelTag: read('modelTag', ''),
  };
}

const FEED_CACHE_KEY = 'leon_sports_feed_cache_v1';
const FEED_CACHE_TTL_MS = 5 * 60 * 1000; // 5-minute session cache to protect Spark daily Firestore read quota

function readCachedFeed() {
  try {
    const raw = sessionStorage.getItem(FEED_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || !Array.isArray(parsed.articles) || typeof parsed.ts !== 'number') return null;
    if (Date.now() - parsed.ts > FEED_CACHE_TTL_MS) return null;
    return parsed;
  } catch (_) {
    return null;
  }
}

function writeCachedFeed(articles) {
  try {
    sessionStorage.setItem(FEED_CACHE_KEY, JSON.stringify({ ts: Date.now(), articles }));
  } catch (_) {}
}

async function fetchFromFirestoreRest() {
  const projectId = (window.LEON_CONFIG && window.LEON_CONFIG.firebaseProjectId) || 'tigrigna-heritage-hub';
  const url =
    `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}` +
    `/databases/(default)/documents/apps/sports/articles?pageSize=30&orderBy=publishedAt%20desc`;
  const resp = await fetch(url, { method: 'GET' });
  if (!resp.ok) throw new Error(`Firestore REST HTTP ${resp.status}`);
  const data = await resp.json();
  const docs = Array.isArray(data.documents) ? data.documents : [];
  return docs.map(parseFirestoreDoc);
}

async function loadFeed({ forceRefresh = false } = {}) {
  const countEl = document.getElementById('feedCountLabel');
  const noticeEl = document.getElementById('feedNoticeBanner');
  countEl.textContent = 'ዜናታት ይጽዓን ኣሎ…';

  let loaded = [];
  let fromCache = false;
  let updatedTs = Date.now();

  if (!forceRefresh) {
    const cached = readCachedFeed();
    if (cached && cached.articles.length > 0) {
      loaded = cached.articles;
      updatedTs = cached.ts;
      fromCache = true;
    }
  }

  if (!fromCache) {
    try {
      loaded = await fetchFromFirestoreRest();
      if (loaded.length > 0) {
        writeCachedFeed(loaded);
      }
    } catch (_) {
      loaded = [];
    }
  }

  if (loaded.length > 0) {
    // Only display articles that passed the round-trip faithfulness gate (`translationStatus === 'done'`)
    const verified = loaded.filter(
      (a) => a.translationStatus === 'done' && Boolean(a.tiTitle) && Array.isArray(a.tiBrief) && a.tiBrief.length > 0
    );
    state.articles = verified.sort((a, b) => new Date(b.publishedAt || 0) - new Date(a.publishedAt || 0));
    if (state.articles.length > 0) {
      state.usingSamplePreview = false;
      noticeEl.classList.add('hidden');
    } else {
      state.articles = SAMPLE_PREVIEW_ARTICLES;
      state.usingSamplePreview = true;
      noticeEl.textContent =
        '📡 ናይ መርኣዪ ዜናታት (Sample Preview) — ዝተረጋገጹ ዜናታት ምስ ተሰናድኡ ኣብዚ ክረኣዩ እዮም።';
      noticeEl.classList.remove('hidden');
    }
  } else {
    state.articles = SAMPLE_PREVIEW_ARTICLES;
    state.usingSamplePreview = true;
    noticeEl.textContent =
      '📡 ናይ መርኣዪ ዜናታት (Sample Preview) — ቀዳማይ RSS Sync ምስ ተኻየደ ናይ ቀጥታ ዜናታት ኣብዚ ክረኣዩ እዮም።';
    noticeEl.classList.remove('hidden');
  }

  document.getElementById('feedUpdatedLabel').textContent = state.usingSamplePreview
    ? 'Preview Mode'
    : `ዝተሓደሰ: ${new Date(updatedTs).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
  renderArticles();
}

function getFilteredArticles() {
  if (state.category === 'all') return state.articles;
  return state.articles.filter((a) => a.category === state.category);
}

function buildWhatsAppShareUrl(article, lang) {
  const isEn = lang === 'en';
  const title = isEn ? article.enTitle : article.tiTitle || article.enTitle;
  const bullets = !isEn && Array.isArray(article.tiBrief) && article.tiBrief.length
    ? article.tiBrief.map((b) => `• ${b}`).join('\n')
    : article.enSnippet;
  const shareUrl = (window.LEON_CONFIG?.apps?.sports?.webUrl) || 'https://tigrigna-heritage-hub.web.app/sports';
  const msg = `🚴 LEON Sports (${article.sourceName})\n${title}\n\n${bullets}\n\n${shareUrl}`;
  return `https://wa.me/?text=${encodeURIComponent(msg)}`;
}

function renderArticles() {
  const listEl = document.getElementById('articlesList');
  const emptyEl = document.getElementById('emptyState');
  const countEl = document.getElementById('feedCountLabel');

  const items = getFilteredArticles();
  countEl.textContent = `${items.length} ዜናታት`;
  listEl.innerHTML = '';

  if (items.length === 0) {
    emptyEl.classList.remove('hidden');
    return;
  }
  emptyEl.classList.add('hidden');

  for (const art of items) {
    const hasTi = Boolean(art.tiTitle || (art.tiBrief && art.tiBrief.length) || art.tiTranslation);
    const activeLang = state.cardLang[art.articleId] || (hasTi ? 'ti' : 'en');
    const showEn = activeLang === 'en' || !hasTi;

    const card = document.createElement('article');
    card.className = `article-card${art.isEritreaSpotlight ? ' spotlight' : ''}`;

    const top = document.createElement('div');
    top.className = 'card-top';

    const catPill = document.createElement('span');
    catPill.className = 'pill-cat';
    catPill.textContent = CATEGORY_LABELS[art.category] || CATEGORY_LABELS.other;
    top.appendChild(catPill);

    if (art.isEritreaSpotlight) {
      const erPill = document.createElement('span');
      erPill.className = 'pill-er';
      erPill.textContent = '🇪🇷 ኤርትራ';
      top.appendChild(erPill);
    }

    const srcPill = document.createElement('span');
    srcPill.className = 'pill-src';
    srcPill.textContent = art.sourceName;
    top.appendChild(srcPill);

    const timeEl = document.createElement('span');
    timeEl.className = 'card-time';
    timeEl.textContent = formatRelativeTime(art.publishedAt);
    top.appendChild(timeEl);
    card.appendChild(top);

    if (!hasTi && art.translationStatus === 'pending') {
      const pend = document.createElement('span');
      pend.className = 'pending-note';
      pend.textContent = '⏳ ትርጉም ትግርኛ ኣብ መስርሕ (Translation pending)';
      card.appendChild(pend);
    }

    const titleEl = document.createElement('h2');
    titleEl.className = 'card-title';
    titleEl.textContent = showEn ? art.enTitle : art.tiTitle || art.enTitle;
    card.appendChild(titleEl);

    if (!showEn && Array.isArray(art.tiBrief) && art.tiBrief.length > 0) {
      const ul = document.createElement('ul');
      ul.className = 'card-bullets';
      for (const bullet of art.tiBrief.slice(0, 3)) {
        const li = document.createElement('li');
        li.textContent = bullet;
        ul.appendChild(li);
      }
      card.appendChild(ul);
    } else {
      const p = document.createElement('p');
      p.className = 'card-snippet';
      p.textContent = showEn ? art.enSnippet : art.tiTranslation || art.enSnippet;
      card.appendChild(p);
    }

    const actions = document.createElement('div');
    actions.className = 'card-actions';

    // 1-tap EN / TI toggle
    const langBtn = document.createElement('button');
    langBtn.type = 'button';
    langBtn.className = `act-btn${!showEn ? ' lang-active' : ''}`;
    langBtn.textContent = showEn ? '🌐 ትግርኛ (TI)' : '🌐 English (EN)';
    langBtn.disabled = !hasTi;
    langBtn.addEventListener('click', () => {
      state.cardLang[art.articleId] = showEn ? 'ti' : 'en';
      renderArticles();
    });
    actions.appendChild(langBtn);

    // Read Original external link (strict copyright attribution)
    if (art.sourceUrl) {
      const origLink = document.createElement('a');
      origLink.className = 'act-btn';
      origLink.href = art.sourceUrl;
      origLink.target = '_blank';
      origLink.rel = 'noopener noreferrer';
      origLink.textContent = 'Read Original ↗';
      actions.appendChild(origLink);
    }

    // WhatsApp Share button
    const waLink = document.createElement('a');
    waLink.className = 'act-btn';
    waLink.href = buildWhatsAppShareUrl(art, activeLang);
    waLink.target = '_blank';
    waLink.rel = 'noopener noreferrer';
    waLink.textContent = '💬 WhatsApp';
    actions.appendChild(waLink);

    // Ask LEON Sports Grounded Q&A Drawer trigger
    const askBtn = document.createElement('button');
    askBtn.type = 'button';
    askBtn.className = 'act-btn ask-btn';
    askBtn.textContent = '🎯 Ask LEON Sports';
    askBtn.addEventListener('click', () => openQaDrawer(art));
    actions.appendChild(askBtn);

    card.appendChild(actions);
    listEl.appendChild(card);
  }
}

function openQaDrawer(article) {
  state.qaArticle = article;
  state.qaHistory = [];
  state.qaBusy = false;

  document.getElementById('qaDrawerTitle').textContent = '🎯 Ask LEON Sports';
  document.getElementById('qaArticleRef').textContent = `${article.sourceName} · Grounded strictly in this article`;
  document.getElementById('qaContextPreview').textContent = article.tiTitle
    ? `${article.tiTitle}\n${article.enTitle} — ${article.enSnippet}`
    : `${article.enTitle} — ${article.enSnippet}`;

  const chipsEl = document.getElementById('qaQuickPrompts');
  chipsEl.innerHTML = '';
  const quickQs = [
    'ቀንዲ ፍጻመ እዚ ዜና እንታይ እዩ፧',
    'ኣብዚ ዜና ዝተጠቕሱ ኣስማትን ቁጽርታትን ዘርዝር።',
    'What are the key facts in this report?',
  ];
  for (const q of quickQs) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'qa-chip';
    b.textContent = q;
    b.addEventListener('click', () => submitQaQuestion(q));
    chipsEl.appendChild(b);
  }

  renderQaMessages();
  document.getElementById('qaBackdrop').classList.remove('hidden');
  document.getElementById('qaInput').focus();
}

function closeQaDrawer() {
  document.getElementById('qaBackdrop').classList.add('hidden');
}

function renderQaMessages() {
  const box = document.getElementById('qaMessages');
  box.innerHTML = '';
  if (state.qaHistory.length === 0) {
    const hint = document.createElement('div');
    hint.className = 'qa-msg assistant';
    hint.textContent = 'ብዛዕባ እዚ ዜና ዝኾነ ሕቶ ሕተት — ካብዚ ጽሑፍ ወጻኢ ኣይግምትን።';
    box.appendChild(hint);
    return;
  }
  for (const m of state.qaHistory) {
    const d = document.createElement('div');
    d.className = `qa-msg ${m.role}`;
    d.textContent = m.content;
    box.appendChild(d);
  }
  box.scrollTop = box.scrollHeight;
}

async function submitQaQuestion(rawText) {
  const prompt = String(rawText || '').trim();
  if (!prompt || state.qaBusy || !state.qaArticle) return;

  const art = state.qaArticle;
  const articleContext = [
    `Source: ${art.sourceName}`,
    `Title (EN): ${art.enTitle}`,
    art.enSnippet ? `Summary (EN): ${art.enSnippet}` : '',
    art.tiTitle ? `Title (TI): ${art.tiTitle}` : '',
    art.tiTranslation ? `Translation (TI): ${art.tiTranslation}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  state.qaHistory.push({ role: 'user', content: prompt });
  state.qaHistory.push({ role: 'assistant', content: '🚴 LEON Sports ይምርምር ኣሎ…' });
  state.qaBusy = true;
  document.getElementById('qaInput').value = '';
  document.getElementById('btnQaSend').disabled = true;
  renderQaMessages();

  try {
    const res = await window.LeonAiClient.ask({
      domain: 'leon_sports',
      taskMode: 'grounded_qa',
      articleContext,
      prompt,
      language: state.qaLang,
    });
    state.qaHistory[state.qaHistory.length - 1] = {
      role: 'assistant',
      content: res.reply || 'መልሲ ኣይተረኽበን።',
    };
  } catch (err) {
    state.qaHistory[state.qaHistory.length - 1] = {
      role: 'assistant',
      content: `☁️ ኣብዚ እዋን ምስ LEON Sports AI ምርኻብ ኣይተኻእለን (${err.message || 'offline'})።`,
    };
  } finally {
    state.qaBusy = false;
    document.getElementById('btnQaSend').disabled = false;
    renderQaMessages();
  }
}

function init() {
  const theme = localStorage.getItem('leon_sports_theme') || 'light';
  document.documentElement.setAttribute('data-theme', theme);
  document.getElementById('btnTheme').textContent = theme === 'dark' ? '☀' : '☾';

  document.querySelectorAll('.cat-pill').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.category = btn.dataset.cat || 'all';
      document.querySelectorAll('.cat-pill').forEach((b) =>
        b.classList.toggle('active', b.dataset.cat === state.category)
      );
      renderArticles();
    });
  });

  document.getElementById('btnRefreshFeed').addEventListener('click', () => loadFeed({ forceRefresh: true }));

  document.getElementById('btnShareSports').addEventListener('click', () => {
    window.LeonShareApp?.('sports');
  });

  document.getElementById('btnTheme').addEventListener('click', () => {
    const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    localStorage.setItem('leon_sports_theme', next);
    document.getElementById('btnTheme').textContent = next === 'dark' ? '☀' : '☾';
  });

  document.getElementById('btnCloseQa').addEventListener('click', closeQaDrawer);
  document.getElementById('qaBackdrop').addEventListener('click', (e) => {
    if (e.target.id === 'qaBackdrop') closeQaDrawer();
  });

  document.querySelectorAll('.qa-lang-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.qaLang = btn.dataset.qalang || 'ti';
      document.querySelectorAll('.qa-lang-btn').forEach((b) =>
        b.classList.toggle('active', b.dataset.qalang === state.qaLang)
      );
    });
  });

  document.getElementById('qaForm').addEventListener('submit', (e) => {
    e.preventDefault();
    submitQaQuestion(document.getElementById('qaInput').value);
  });

  loadFeed();
}

init();
