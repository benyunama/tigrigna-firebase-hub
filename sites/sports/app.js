// LEON Sports (/sports) — Football-Only Tigrigna Match Reports, News, Scores & Grounded Q&A

const SOURCE_TYPE_LABELS = {
  'football-data': '🏟️ ጸብጻብ ጸወታ',
  rss: '⚽ ዜና ኩዕሶ እግሪ',
};

// Built-in football preview cards shown ONLY when Firestore `apps/sports/articles` has 0 cached documents yet.
const SAMPLE_PREVIEW_ARTICLES = [
  {
    articleId: 'sample-arsenal-bayern',
    category: 'football',
    sourceType: 'football-data',
    isEritreaSpotlight: false,
    sourceName: 'UEFA Champions League (football-data.org)',
    sourceUrl: 'https://www.football-data.org/',
    publishedAt: new Date(Date.now() - 45 * 60000).toISOString(),
    enTitle: 'Arsenal beat Bayern Munich 2-1 in UEFA Champions League',
    enSnippet:
      'Arsenal defeated Bayern Munich 2-1 at Emirates Stadium in London. Bukayo Saka opened the scoring in the 34th minute and Gabriel Martinelli sealed the victory in the 78th minute.',
    tiTitle: 'ኣርሰናል ኣብ ሻምፕዮንስ ሊግ ንባየርን ሙኒክ 2-1 ስዒራታ',
    tiBrief: [
      'ኣርሰናል ኣብ ሜዳ ኤሚሬትስ ንባየርን ሙኒክ 2-1 ብምስዓር ተዓዊታ።',
      'ቡካዮ ሳካ ኣብ መበል 34 ደቒቕ ቀዳመይቲ ሽቶ ኣመዝጊቡ፤ ሃሪ ኬን ድማ ቅድሚ ዕረፍቲ ማዕረ ገይሩ።',
      'ጋብሪኤል ማርቲነሊ ኣብ መበል 78 ደቒቕ ካልአይቲ ሽቶ ብምምዝጋብ ዓወት ኣርሰናል ኣረጋጊጹ።',
    ],
    tiTranslation:
      'ኣርሰናል ኣብ ሜዳ ኤሚሬትስ ንባየርን ሙኒክ 2-1 ስዒራታ። ቡካዮ ሳካ ኣብ 34 ደቒቕ ቀዳመይቲ ሽቶ ኣመዝጊቡ፤ ጋብሪኤል ማርቲነሊ ድማ ኣብ 78 ደቒቕ ዓወት ጋንትኡ ኣረጋጊጹ።',
    translationStatus: 'done',
    modelTag: 'full100_sft_v4',
  },
  {
    articleId: 'sample-liverpool-chelsea',
    category: 'football',
    sourceType: 'football-data',
    isEritreaSpotlight: false,
    sourceName: 'Premier League (football-data.org)',
    sourceUrl: 'https://www.football-data.org/',
    publishedAt: new Date(Date.now() - 2 * 3600000).toISOString(),
    enTitle: 'Liverpool beat Chelsea 3-1 in Premier League',
    enSnippet:
      'Liverpool defeated Chelsea 3-1 at Anfield in the Premier League. Mohamed Salah scored in the 22nd minute and Cody Gakpo added two goals in the second half.',
    tiTitle: 'ሊቨርፑል ኣብ ፕሪምየር ሊግ ንቸልሲ 3-1 ስዒራታ',
    tiBrief: [
      'ሊቨርፑል ኣብ ሜዳ ኣንፊልድ ንቸልሲ 3-1 ብምስዓር ሰለስተ ነጥቢ ሓፊሳ።',
      'መሓመድ ሳላሕ ኣብ 22 ደቒቕ ቀዳመይቲ ሽቶ ኣመዝጊቡ።',
      'ኮዲ ጋክፖ ኣብ ካልኣይ እብረ ክልተ ሽቶታት ብምውሳኽ ዓወት ጋንትኡ ኣረጋጊጹ።',
    ],
    tiTranslation:
      'ሊቨርፑል ኣብ ሜዳ ኣንፊልድ ንቸልሲ 3-1 ስዒራታ። መሓመድ ሳላሕ ኣብ 22 ደቒቕ ቀዳመይቲ ሽቶ ኣመዝጊቡ፤ ኮዲ ጋክፖ ድማ ክልተ ሽቶታት ወሲኹ።',
    translationStatus: 'done',
    modelTag: 'full100_sft_v4',
  },
  {
    articleId: 'sample-afcon-senegal',
    category: 'football',
    sourceType: 'rss',
    isEritreaSpotlight: true,
    sourceName: 'BBC Sport Football',
    sourceUrl: 'https://www.bbc.com/sport/football',
    publishedAt: new Date(Date.now() - 4 * 3600000).toISOString(),
    enTitle: 'AFCON 2025: CAS confirms Senegal as champions',
    enSnippet:
      'The Court of Arbitration for Sport confirmed Senegal as 2025 Africa Cup of Nations champions following an appeal review.',
    tiTitle: 'ኣፍኮን 2025፡ ቤት ፍርዲ ስፖርት (CAS) ንሰነጋል ሻምፕዮን ምዃና ኣረጋጊጹ',
    tiBrief: [
      'ኣህጉራዊ ቤት ፍርዲ ስፖርት (CAS) ንሰነጋል ሻምፕዮን ዋንጫ ኣፍሪቃ 2025 ምዃና ኣረጋጊጹ።',
      'እቲ ውሳነ ድሕሪ ዝተገብረ ሕጋዊ ይግባይ እዩ ተዋሂቡ።',
    ],
    tiTranslation:
      'ኣህጉራዊ ቤት ፍርዲ ስፖርት (CAS) ንሰነጋል ሻምፕዮን ዋንጫ ኣፍሪቃ 2025 ምዃና ኣረጋጊጹ።',
    translationStatus: 'done',
    modelTag: 'full100_sft_v4',
  },
];

const state = {
  category: 'all',
  articles: [],
  usingSamplePreview: false,
  cardLang: {}, // articleId -> 'ti' | 'en'
  scoresLeague: 'pl',
  scoresSubTab: 'recent', // 'recent' | 'upcoming' | 'table'
  scoresByLeague: {},
  scoresLoading: false,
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
    category: read('category', 'football'),
    sourceType: read('sourceType', 'rss'),
    isEritreaSpotlight: Boolean(read('isEritreaSpotlight', false)),
    sourceName: read('sourceName', 'LEON Sports'),
    sourceUrl: read('sourceUrl', ''),
    publishedAt: read('publishedAt', ''),
    enTitle: read('enTitle', ''),
    enSnippet: read('enSnippet', ''),
    enSummary: read('enSummary', ''),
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
    // Keep football articles with completed Tigrigna headline & brief
    const footballOnly = loaded.filter(
      (a) =>
        (a.category === 'football' || a.sourceType === 'football-data') &&
        a.translationStatus === 'done' &&
        Boolean(a.tiTitle) &&
        Array.isArray(a.tiBrief) &&
        a.tiBrief.length > 0
    );
    state.articles = footballOnly.sort((a, b) => new Date(b.publishedAt || 0) - new Date(a.publishedAt || 0));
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
  if (state.category === 'match_reports') {
    return state.articles.filter((a) => a.sourceType === 'football-data');
  }
  if (state.category === 'football_news') {
    return state.articles.filter((a) => a.sourceType !== 'football-data');
  }
  return state.articles.filter((a) => a.category === state.category);
}

function buildWhatsAppShareUrl(article, lang) {
  const isEn = lang === 'en';
  const title = isEn ? article.enTitle : article.tiTitle || article.enTitle;
  const bullets = !isEn && Array.isArray(article.tiBrief) && article.tiBrief.length
    ? article.tiBrief.map((b) => `• ${b}`).join('\n')
    : article.enSnippet;
  const shareUrl = (window.LEON_CONFIG?.apps?.sports?.webUrl) || 'https://tigrigna-heritage-hub.web.app/sports';
  const msg = `⚽ LEON Sports (${article.sourceName})\n${title}\n\n${bullets}\n\n${shareUrl}`;
  return `https://wa.me/?text=${encodeURIComponent(msg)}`;
}

function getScoresEndpointBase() {
  const gw = (window.LEON_CONFIG && window.LEON_CONFIG.aiGatewayUrl) ||
    'https://leon-ai-gateway.leon-ai-gateway.workers.dev/leonAiChat';
  return gw.replace(/\/leonAiChat\/?$/i, '').replace(/\/+$/, '');
}

const SCORES_CACHE_PREFIX = 'leon_sports_scores_v1_';
const SCORES_CACHE_TTL_MS = 10 * 60 * 1000;

async function loadScores(leagueKey, { forceRefresh = false } = {}) {
  const key = leagueKey || state.scoresLeague || 'pl';
  state.scoresLeague = key;
  const bodyEl = document.getElementById('scoresBody');
  const countEl = document.getElementById('feedCountLabel');
  const updatedEl = document.getElementById('feedUpdatedLabel');

  if (!forceRefresh) {
    if (state.scoresByLeague[key]) {
      renderScoresView();
      return;
    }
    try {
      const raw = sessionStorage.getItem(SCORES_CACHE_PREFIX + key);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.ts && Date.now() - parsed.ts < SCORES_CACHE_TTL_MS && parsed.data) {
          state.scoresByLeague[key] = parsed.data;
          renderScoresView();
          return;
        }
      }
    } catch (_) {}
  }

  state.scoresLoading = true;
  countEl.textContent = 'ውጽኢታት ይጽዓን ኣሎ…';
  if (bodyEl) {
    bodyEl.innerHTML = '<div class="empty-state"><div class="empty-ico">⚽</div><p>ውጽኢታትን ሰንጠረዥን ይጽዓን ኣሎ…</p></div>';
  }

  try {
    const url = `${getScoresEndpointBase()}/sportsScores?league=${encodeURIComponent(key)}`;
    const resp = await fetch(url, { method: 'GET' });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const data = await resp.json();
    state.scoresByLeague[key] = data;
    try {
      sessionStorage.setItem(SCORES_CACHE_PREFIX + key, JSON.stringify({ ts: Date.now(), data }));
    } catch (_) {}
    if (updatedEl && data.fetchedAt) {
      updatedEl.textContent = `${data.provider || 'API'} · ${new Date(data.fetchedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
    }
  } catch (err) {
    if (bodyEl) {
      bodyEl.innerHTML = `<div class="empty-state"><div class="empty-ico">📡</div><h3>ውጽኢታት ምጽዓን ኣይተኻእለን</h3><p>${err.message || 'Offline'}</p></div>`;
    }
    countEl.textContent = '0 ውጽኢታት';
  } finally {
    state.scoresLoading = false;
    if (state.scoresByLeague[key]) renderScoresView();
  }
}

function buildMatchArticleForQa(m, league) {
  const scoreTxt = m.homeScore !== null && m.awayScore !== null ? `${m.homeScore}-${m.awayScore}` : 'vs (upcoming)';
  const enTitle = `${m.homeTeam} ${scoreTxt} ${m.awayTeam} (${league.name})`;
  const tiTitle = `${m.homeTeamTi} ${scoreTxt} ${m.awayTeamTi} (${league.tiName})`;
  const enSnippet = [
    `Competition: ${league.name}`,
    `Match: ${m.homeTeam} vs ${m.awayTeam}`,
    m.homeScore !== null && m.awayScore !== null ? `Final Score: ${m.homeTeam} ${m.homeScore} - ${m.awayScore} ${m.awayTeam}` : `Status: ${m.status || 'Scheduled'}`,
    m.date ? `Date: ${m.date}${m.time ? ' ' + m.time + ' UTC' : ''}` : '',
    m.venue ? `Venue: ${m.venue}` : '',
    m.round ? `Round: ${m.round}` : '',
  ].filter(Boolean).join('. ');
  return {
    articleId: `match-${m.id}`,
    category: 'football',
    sourceName: `${league.name} Official Stats`,
    enTitle,
    tiTitle,
    enSnippet,
    tiTranslation: '',
  };
}

function renderScoresView() {
  const data = state.scoresByLeague[state.scoresLeague];
  const bodyEl = document.getElementById('scoresBody');
  const countEl = document.getElementById('feedCountLabel');
  const updatedEl = document.getElementById('feedUpdatedLabel');
  if (!bodyEl) return;
  if (!data) {
    loadScores(state.scoresLeague);
    return;
  }

  const league = data.league || { name: 'Football', tiName: 'ኩዕሶ እግሪ', flag: '⚽' };
  if (updatedEl && data.fetchedAt) {
    updatedEl.textContent = `${data.provider || 'API'} · ${new Date(data.fetchedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
  }

  bodyEl.innerHTML = '';

  if (state.scoresSubTab === 'table') {
    const rows = Array.isArray(data.table) ? data.table : [];
    countEl.textContent = `${league.flag || ''} ${league.tiName} · ${rows.length} ጋንታታት`;
    if (rows.length === 0) {
      bodyEl.innerHTML = '<div class="empty-state"><div class="empty-ico">🏆</div><h3>ሰንጠረዥ ኣብዚ ሊግ ገና ኣይተረኽበን</h3><p>ካልእ ሊግ ወይ ዝተዛዘሙ ጸወታታት ርአ።</p></div>';
      return;
    }
    const wrap = document.createElement('div');
    wrap.className = 'standings-wrap';
    const tbl = document.createElement('table');
    tbl.className = 'standings-tbl';
    tbl.innerHTML = '<thead><tr><th>#</th><th class="col-team">ጋንታ (Club)</th><th>P</th><th>W</th><th>D</th><th>L</th><th>GD</th><th>Pts</th></tr></thead>';
    const tb = document.createElement('tbody');
    for (const r of rows) {
      const tr = document.createElement('tr');
      const badgeHtml = r.badge ? `<img class="team-badge" src="${r.badge}" alt="" loading="lazy" />` : '';
      tr.innerHTML =
        `<td>${r.rank}</td>` +
        `<td class="col-team"><div class="st-team-cell">${badgeHtml}<span>${r.teamTi}</span></div></td>` +
        `<td>${r.played}</td><td>${r.won}</td><td>${r.drawn}</td><td>${r.lost}</td>` +
        `<td>${r.gd > 0 ? '+' + r.gd : r.gd}</td><td class="st-pts">${r.points}</td>`;
      tb.appendChild(tr);
    }
    tbl.appendChild(tb);
    wrap.appendChild(tbl);
    bodyEl.appendChild(wrap);
    return;
  }

  const list = state.scoresSubTab === 'upcoming'
    ? (Array.isArray(data.upcoming) ? data.upcoming : [])
    : (Array.isArray(data.recent) ? data.recent : []);
  countEl.textContent = `${league.flag || ''} ${league.tiName} · ${list.length} ጸወታታት`;

  if (list.length === 0) {
    bodyEl.innerHTML = '<div class="empty-state"><div class="empty-ico">📅</div><h3>ኣብዚ እዋን ጸወታ ኣይተረኽበን</h3><p>ካልእ ሊግ ምረጽ።</p></div>';
    return;
  }

  const grid = document.createElement('div');
  grid.className = 'matches-grid';

  for (const m of list) {
    const card = document.createElement('article');
    card.className = 'match-card';

    const meta = document.createElement('div');
    meta.className = 'match-meta';
    meta.innerHTML = `<span>${m.date || ''}${m.time ? ' · ' + m.time + ' UTC' : ''}</span><span>${m.status || ''}</span>`;
    card.appendChild(meta);

    const row = document.createElement('div');
    row.className = 'match-row';

    const home = document.createElement('div');
    home.className = 'match-team home';
    if (m.homeBadge) {
      const img = document.createElement('img');
      img.className = 'team-badge';
      img.src = m.homeBadge;
      img.alt = '';
      img.loading = 'lazy';
      home.appendChild(img);
    }
    const hWrap = document.createElement('div');
    hWrap.className = 'team-name-wrap';
    hWrap.innerHTML = `<span class="team-name-ti">${m.homeTeamTi}</span>${m.homeTeamTi !== m.homeTeam ? `<span class="team-name-en">${m.homeTeam}</span>` : ''}`;
    home.appendChild(hWrap);

    const scoreBox = document.createElement('div');
    scoreBox.className = 'match-score-box';
    scoreBox.textContent = m.homeScore !== null && m.awayScore !== null ? `${m.homeScore} - ${m.awayScore}` : 'VS';

    const away = document.createElement('div');
    away.className = 'match-team away';
    const aWrap = document.createElement('div');
    aWrap.className = 'team-name-wrap';
    aWrap.innerHTML = `<span class="team-name-ti">${m.awayTeamTi}</span>${m.awayTeamTi !== m.awayTeam ? `<span class="team-name-en">${m.awayTeam}</span>` : ''}`;
    away.appendChild(aWrap);
    if (m.awayBadge) {
      const img = document.createElement('img');
      img.className = 'team-badge';
      img.src = m.awayBadge;
      img.alt = '';
      img.loading = 'lazy';
      away.appendChild(img);
    }

    row.appendChild(home);
    row.appendChild(scoreBox);
    row.appendChild(away);
    card.appendChild(row);

    const foot = document.createElement('div');
    foot.className = 'match-foot';
    const venueSpan = document.createElement('span');
    venueSpan.textContent = m.venue ? `🏟️ ${m.venue}` : (m.round ? `Round ${m.round}` : league.name);
    const askBtn = document.createElement('button');
    askBtn.type = 'button';
    askBtn.className = 'act-btn ask-btn';
    askBtn.textContent = '🎯 Ask LEON Sports';
    askBtn.addEventListener('click', () => openQaDrawer(buildMatchArticleForQa(m, league)));
    foot.appendChild(venueSpan);
    foot.appendChild(askBtn);
    card.appendChild(foot);

    grid.appendChild(card);
  }

  bodyEl.appendChild(grid);
}

function renderArticles() {
  const listEl = document.getElementById('articlesList');
  const scoresEl = document.getElementById('scoresView');
  const emptyEl = document.getElementById('emptyState');
  const countEl = document.getElementById('feedCountLabel');

  if (state.category === 'scores') {
    listEl.classList.add('hidden');
    emptyEl.classList.add('hidden');
    if (scoresEl) scoresEl.classList.remove('hidden');
    renderScoresView();
    return;
  }

  if (scoresEl) scoresEl.classList.add('hidden');
  listEl.classList.remove('hidden');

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
    catPill.textContent = SOURCE_TYPE_LABELS[art.sourceType] || SOURCE_TYPE_LABELS.rss;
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
  state.qaHistory.push({ role: 'assistant', content: '⚽ LEON Sports ይምርምር ኣሎ…' });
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

  document.getElementById('btnRefreshFeed').addEventListener('click', () => {
    if (state.category === 'scores') {
      loadScores(state.scoresLeague, { forceRefresh: true });
    } else {
      loadFeed({ forceRefresh: true });
    }
  });

  document.querySelectorAll('.league-chip').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.scoresLeague = btn.dataset.league || 'pl';
      document.querySelectorAll('.league-chip').forEach((b) =>
        b.classList.toggle('active', b.dataset.league === state.scoresLeague)
      );
      loadScores(state.scoresLeague);
    });
  });

  document.querySelectorAll('.scores-subtab').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.scoresSubTab = btn.dataset.ssub || 'recent';
      document.querySelectorAll('.scores-subtab').forEach((b) =>
        b.classList.toggle('active', b.dataset.ssub === state.scoresSubTab)
      );
      renderScoresView();
    });
  });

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
