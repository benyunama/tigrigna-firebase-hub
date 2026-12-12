// LEON AI (com.leonapps.ai) — Flagship LEON Sports News Analyst & Bilingual Assistant
// Active Domains: LEON Sports (Featured) | LEON General

const SPORTS_MODE_META = {
  chat: {
    label: '💬 ዕላል (Chat)',
    placeholder: 'ብዛዕባ ብሽክለታ፡ ኵዕሶ እግሪ፡ ኣትለቲክስ ሕተት…',
    needsArticle: false,
  },
  translate_news: {
    label: '📰 ዜና ተርጕም (EN→TI)',
    placeholder: 'መምርሒ ጽሓፍ (ወይ ኣብ ላዕሊ ዜና ለጢፍካ "ናብ ጽሩይ ትግርኛ ተርጕሞ" በል)…',
    needsArticle: true,
    ctxLabel: '📰 ዝትርጐም ናይ ስፖርት ዜና (EN / AR Article to Translate)',
  },
  brief_3bullets: {
    label: '⚡ 3-ነጥቢ ጸብጻብ',
    placeholder: 'መምርሒ ጽሓፍ (ንኣብነት፡ "ብ3 ነጥቢ ጸምቊ")…',
    needsArticle: true,
    ctxLabel: '⚡ ናይ ጸወታ ወይ ቅድድም ዜና ኣብዚ ለጥፍ (Article for 3-Bullet Brief)',
  },
  grounded_qa: {
    label: '🎯 ካብ ጽሑፍ ሕተት',
    placeholder: 'ብዛዕባ እቲ ኣብ ላዕሊ ዝተለጠፈ ጽሑፍ ሕቶኻ ጽሓፍ…',
    needsArticle: true,
    ctxLabel: '🎯 ምንጪ ጽሑፍ ኣብዚ ለጥፍ (Grounded Article Context)',
  },
};

const DOMAIN_META = {
  leon_sports: {
    icon: '🚴',
    title: 'LEON Sports',
    sub: '🚴 LEON Sports · Cycling, Football & Athletics Analyst',
    desc: 'ዜናታት ቅድድም ብሽክለታ፡ ኵዕሶ እግርን ኣትለቲክስን ብጽሩይ ትግርኛ ተርጕም፡ ብ3 ነጥቢ ጸምቊ፡ ወይ ካብ ጽሑፍ ሕተት።',
    starters: [
      {
        label: '📰 Translate Sports Article (EN → TI)',
        mode: 'translate_news',
        featured: true,
        article:
          'Eritrean sprinter Biniam Girmay won the 184 km Stage 3 sprint in Turin on Tuesday, edging past Jasper Philipsen and Dylan Groenewegen in a dramatic finish.',
        prompt: 'ነዚ ናይ ስፖርት ዜና ናብ ጽሩይን ስሩዕን ኤርትራዊ ትግርኛ ተርጕሞ።',
      },
      {
        label: '⚡ 3-Bullet Tigrigna Match/Race Brief',
        mode: 'brief_3bullets',
        featured: true,
        article:
          'Arsenal defeated Bayern Munich 2-1 in London on Wednesday night. Bukayo Saka opened the scoring in the 34th minute, Harry Kane equalized before halftime, and Gabriel Martinelli sealed the victory in the 78th minute.',
        prompt: 'ነዚ ዜና ኵዕሶ እግሪ ብሓደ ኣርእስትን 3 ንጹራት ነጥብታትን ብትግርኛ ጸምቊ።',
      },
      {
        label: '🎯 Ask About This Article',
        mode: 'grounded_qa',
        featured: true,
        article:
          'ተቐዳዳማይ ናትናኤል ተስፋጽዮን ኣብ መበል 4 መድረኽ ኣህጉራዊ ቅድድም ብሽክለታ ኣብ ጣልያን ቀዳማይ ወጺኡ። እቲ ቅድድም 168 ኪሎሜተር ዝርሕቐቱ ነይሩ።',
        prompt: 'ርሕቐት እቲ ቅድድም ክንደይ ኪሎሜተር ነይሩ?',
      },
      {
        label: '🚴 ኣብ Tour de France ቀጠልያ ማልያ (Green Jersey) ከመይ ትዕወት?',
        mode: 'chat',
        featured: false,
        prompt: 'ኣብ Tour de France፡ ቀጠልያ ማልያ (Green Jersey) ከመይ ትዕወት?',
      },
    ],
  },
  leon_general: {
    icon: '✨',
    title: 'LEON General',
    sub: '✨ LEON General · ትግርኛ & EN',
    desc: 'ብትግርኛን ብእንግሊዝን ዝኾነ ሕቶ ሕተት — ትርጉም፡ ጽሑፍ፡ ታሪኽን ሓፈሻዊ ፍልጠትን።',
    starters: [
      { label: 'ብዛዕባ ታሪኽ ስነ-ጽሑፍ ትግርኛ ሓጺር መግለጺ ሃበኒ።', prompt: 'ብዛዕባ ታሪኽ ስነ-ጽሑፍ ትግርኛ ሓጺር መግለጺ ሃበኒ።' },
      { label: 'Translate into Eritrean Tigrigna: "Knowledge grows when shared."', prompt: 'Translate into natural Eritrean Tigrigna: "Knowledge grows when shared."' },
      { label: 'ኣብ ኣስመራ ዝርከቡ ታሪኻዊ ህንጻታት ዘርዝረለይ።', prompt: 'ኣብ ኣስመራ ዝርከቡ ታሪኻዊ ህንጻታት ዘርዝረለይ።' },
    ],
  },
};

const DOMAIN_LIST = Object.keys(DOMAIN_META);

function resolveInitialDomain() {
  const saved = localStorage.getItem('leon_ai_domain');
  if (saved && DOMAIN_LIST.includes(saved)) return saved;
  localStorage.setItem('leon_ai_domain', 'leon_sports');
  return 'leon_sports';
}

const state = {
  domain: resolveInitialDomain(),
  sportsMode: localStorage.getItem('leon_sports_mode') || 'chat',
  language: localStorage.getItem('leon_ai_lang') || 'ti',
  threads: JSON.parse(localStorage.getItem('leon_ai_threads_v1') || '{}'),
  busy: false,
};
if (!SPORTS_MODE_META[state.sportsMode]) state.sportsMode = 'chat';

function saveThreads() {
  try {
    localStorage.setItem('leon_ai_threads_v1', JSON.stringify(state.threads));
  } catch (_) {}
}

function getHistory() {
  if (!Array.isArray(state.threads[state.domain])) state.threads[state.domain] = [];
  return state.threads[state.domain];
}

function renderSportsMode() {
  const isSports = state.domain === 'leon_sports';
  const modeBar = document.getElementById('sportsModeBar');
  const ctxWrap = document.getElementById('articleCtxWrap');
  const ctxLabel = document.getElementById('articleCtxLabel');
  const promptInput = document.getElementById('promptInput');

  modeBar.classList.toggle('hidden', !isSports);
  if (!isSports) {
    ctxWrap.classList.add('hidden');
    return;
  }

  const mMeta = SPORTS_MODE_META[state.sportsMode] || SPORTS_MODE_META.chat;
  document.querySelectorAll('.mode-chip').forEach((b) =>
    b.classList.toggle('active', b.dataset.mode === state.sportsMode)
  );
  ctxWrap.classList.toggle('hidden', !mMeta.needsArticle);
  if (mMeta.ctxLabel) ctxLabel.textContent = mMeta.ctxLabel;
  promptInput.placeholder = mMeta.placeholder;
}

function renderDomain() {
  const meta = DOMAIN_META[state.domain] || DOMAIN_META.leon_sports;
  document.querySelectorAll('.dom-pill').forEach((b) =>
    b.classList.toggle('active', b.dataset.domain === state.domain)
  );
  document.getElementById('domainSubtitle').textContent = meta.sub;
  document.getElementById('welcomeIco').textContent = meta.icon;
  document.getElementById('welcomeTitle').textContent = meta.title;
  document.getElementById('welcomeDesc').textContent = meta.desc;

  const cfgDom = window.LEON_CONFIG?.domains?.[state.domain];
  if (cfgDom?.placeholder) {
    document.getElementById('promptInput').placeholder = cfgDom.placeholder;
  }

  const startersEl = document.getElementById('starterChips');
  startersEl.innerHTML = '';
  meta.starters.forEach((s) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `starter-btn${s.featured ? ' featured' : ''}`;
    btn.textContent = s.label;
    btn.addEventListener('click', () => {
      if (state.domain === 'leon_sports' && s.mode) {
        state.sportsMode = s.mode;
        localStorage.setItem('leon_sports_mode', state.sportsMode);
        renderSportsMode();
      }
      if (s.article) {
        document.getElementById('articleContextInput').value = s.article;
      }
      sendPrompt(s.prompt);
    });
    startersEl.appendChild(btn);
  });

  renderSportsMode();
  renderMessages();
}

function renderMessages() {
  const hist = getHistory();
  const list = document.getElementById('messagesList');
  document.getElementById('welcomeCard').classList.toggle('hidden', hist.length > 0);
  list.innerHTML = '';
  for (const m of hist) {
    const div = document.createElement('div');
    div.className = `msg ${m.role}`;
    div.textContent = m.content;
    list.appendChild(div);
  }
  const sc = document.getElementById('chatScroll');
  sc.scrollTop = sc.scrollHeight;
}

async function sendPrompt(text) {
  const clean = String(text || '').trim();
  const isSports = state.domain === 'leon_sports';
  const mode = isSports ? state.sportsMode : 'chat';
  const articleEl = document.getElementById('articleContextInput');
  const articleCtx = isSports && SPORTS_MODE_META[mode]?.needsArticle ? articleEl.value.trim() : '';

  if (!clean || state.busy) return;

  const hist = getHistory();
  const priorTurns = hist.map((m) => ({ role: m.role, content: m.content }));
  const displayUser = articleCtx
    ? `[${SPORTS_MODE_META[mode].label}]\n${clean}\n\n— ጽሑፍ —\n${articleCtx.slice(0, 260)}${articleCtx.length > 260 ? '…' : ''}`
    : clean;
  hist.push({ role: 'user', content: displayUser });
  saveThreads();
  renderMessages();

  const input = document.getElementById('promptInput');
  input.value = '';
  state.busy = true;
  document.getElementById('btnSend').disabled = true;

  hist.push({ role: 'assistant', content: '🚴 LEON Sports ይሓስብ ኣሎ…' });
  renderMessages();

  try {
    const res = await window.LeonAiClient.ask({
      domain: state.domain,
      prompt: clean,
      history: mode === 'chat' ? priorTurns : [],
      language: state.language,
      taskMode: mode,
      articleContext: articleCtx,
    });
    hist[hist.length - 1] = {
      role: 'assistant',
      content: res.reply || 'መልሲ ኣይተረኽበን።',
    };
  } catch (err) {
    hist[hist.length - 1] = {
      role: 'assistant',
      content: `☁️ ምስ LEON AI Gateway ምርኻብ ኣይተኻእለን (${err.message || 'offline'})። ኢንተርነትካ ወይ ኣብ ⚙ ዘሎ Gateway URL ኣረጋግጽ።`,
    };
  } finally {
    state.busy = false;
    document.getElementById('btnSend').disabled = false;
    saveThreads();
    renderMessages();
  }
}

function init() {
  const theme = localStorage.getItem('leon_ai_theme') || 'light';
  document.documentElement.setAttribute('data-theme', theme);
  document.getElementById('btnTheme').textContent = theme === 'dark' ? '☀' : '☾';

  document.querySelectorAll('.dom-pill').forEach((b) =>
    b.addEventListener('click', () => {
      if (!DOMAIN_META[b.dataset.domain]) return;
      state.domain = b.dataset.domain;
      localStorage.setItem('leon_ai_domain', state.domain);
      renderDomain();
    })
  );

  document.querySelectorAll('.mode-chip').forEach((b) =>
    b.addEventListener('click', () => {
      state.sportsMode = b.dataset.mode;
      localStorage.setItem('leon_sports_mode', state.sportsMode);
      renderSportsMode();
    })
  );

  document.getElementById('btnClearArticleCtx').addEventListener('click', () => {
    document.getElementById('articleContextInput').value = '';
  });

  document.querySelectorAll('[data-lang]').forEach((b) => {
    b.classList.toggle('active', b.dataset.lang === state.language);
    b.addEventListener('click', () => {
      state.language = b.dataset.lang;
      localStorage.setItem('leon_ai_lang', state.language);
      document.querySelectorAll('[data-lang]').forEach((x) =>
        x.classList.toggle('active', x.dataset.lang === state.language)
      );
    });
  });

  document.getElementById('chatForm').addEventListener('submit', (e) => {
    e.preventDefault();
    sendPrompt(document.getElementById('promptInput').value);
  });

  document.getElementById('btnShareAiApp')?.addEventListener('click', () => {
    window.LeonShareApp?.('ai');
  });
  document.getElementById('btnWelcomeShareAi')?.addEventListener('click', () => {
    window.LeonShareApp?.('ai');
  });

  document.getElementById('btnNewChat').addEventListener('click', () => {
    state.threads[state.domain] = [];
    saveThreads();
    renderMessages();
  });

  document.getElementById('btnTheme').addEventListener('click', () => {
    const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    localStorage.setItem('leon_ai_theme', next);
    document.getElementById('btnTheme').textContent = next === 'dark' ? '☀' : '☾';
  });

  document.getElementById('btnGatewayCfg').addEventListener('click', () => {
    document.getElementById('gatewayUrlInput').value =
      localStorage.getItem('leon_ai_gateway_url') || window.LEON_CONFIG.aiGatewayUrl;
    document.getElementById('cfgModal').classList.remove('hidden');
  });
  document.getElementById('btnCfgCancel').addEventListener('click', () => {
    document.getElementById('cfgModal').classList.add('hidden');
  });
  document.getElementById('btnCfgSave').addEventListener('click', () => {
    const v = document.getElementById('gatewayUrlInput').value.trim();
    if (v) localStorage.setItem('leon_ai_gateway_url', v);
    else localStorage.removeItem('leon_ai_gateway_url');
    document.getElementById('cfgModal').classList.add('hidden');
  });

  renderDomain();
}

init();
