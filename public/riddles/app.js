// ሕንቅልሕንቅሊተይ — Offline Interactive Tigrigna Riddles Game

const STORE_KEY = 'tigrigna_riddles_v2';
const FONT_STEPS = ['sm', 'md', 'lg', 'xl'];
const OPT_LETTERS = ['ሀ', 'ለ', 'ሐ', 'መ'];

const state = {
  meta: null,
  riddles: [],
  activeTab: 'quiz',
  soundOn: true,

  // Persisted progress
  solved: new Set(),
  favs: new Set(),
  bestStreak: 0,
  totalAnswered: 0,
  totalCorrect: 0,

  // Quiz session
  endlessMode: false,
  roundSize: 10,
  quizQueue: [],
  quizIndex: 0,
  quizScore: 0,
  quizStreak: 0,
  quizRoundBestStreak: 0,
  quizAnswered: false,
  quizHintUsed: false,
  quizResults: [],
  currentOptions: [],

  // Classic deck
  deck: [],
  deckIdx: 0,
  deckUnsolvedOnly: false,
  cardRevealed: false,
  cardHintShown: false,

  // Browse
  browseQuery: '',
  browseFilter: 'all',
  openBrowseIds: new Set(),
};

function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function shuffle(arr) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

// Subtle Web Audio API chime (zero external audio files needed)
let audioCtx = null;
function playTone(ok) {
  if (!state.soundOn) return;
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    const now = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    if (ok) {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(523.25, now);
      osc.frequency.setValueAtTime(659.25, now + 0.08);
      osc.frequency.setValueAtTime(783.99, now + 0.16);
      gain.gain.setValueAtTime(0.12, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.34);
      osc.start(now);
      osc.stop(now + 0.35);
    } else {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(280, now);
      osc.frequency.linearRampToValueAtTime(200, now + 0.22);
      gain.gain.setValueAtTime(0.11, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.26);
      osc.start(now);
      osc.stop(now + 0.27);
    }
  } catch (_) {}
}

let toastTimer = null;
function showToast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), 2400);
}

function saveProgress() {
  localStorage.setItem(
    STORE_KEY,
    JSON.stringify({
      solved: [...state.solved],
      favs: [...state.favs],
      bestStreak: state.bestStreak,
      totalAnswered: state.totalAnswered,
      totalCorrect: state.totalCorrect,
      soundOn: state.soundOn,
    })
  );
}

function loadProgress() {
  try {
    const raw = JSON.parse(localStorage.getItem(STORE_KEY) || '{}');
    state.solved = new Set(raw.solved || []);
    state.favs = new Set(raw.favs || []);
    state.bestStreak = Number(raw.bestStreak || 0);
    state.totalAnswered = Number(raw.totalAnswered || 0);
    state.totalCorrect = Number(raw.totalCorrect || 0);
    state.soundOn = raw.soundOn !== false;
  } catch (_) {}
}

function getLocalDateKey() {
  if (window.LeonDateKey) return window.LeonDateKey(0);
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function shareRiddleText(title, text) {
  const webUrl = window.LEON_CONFIG?.apps?.riddles?.webUrl || 'https://tigrigna-heritage-hub.web.app/riddles';
  if (window.LeonShareText) {
    window.LeonShareText({ title, text, url: webUrl, onToast: showToast });
    return;
  }
  if (window.RiddlesAndroid && typeof window.RiddlesAndroid.shareText === 'function') {
    window.RiddlesAndroid.shareText(title, `${text}\n\n${webUrl}`);
    return;
  }
  if (navigator.share) {
    navigator.share({ title, text: `${text}\n\n${webUrl}` }).catch(() => {});
    return;
  }
  navigator.clipboard?.writeText(`${text}\n\n${webUrl}`).then(
    () => showToast('📋 ተቐዲሑ! (Copied!)'),
    () => showToast('ምቕዳሕ ኣይተኻእለን')
  );
}

// --- Init ---
async function init() {
  loadProgress();
  initPrefs();
  bindEvents();

  const data = await fetch('./data/riddles.json').then((r) => r.json());
  state.meta = data;
  state.riddles = data.riddles || [];

  document.getElementById('aboutAuthor').textContent = data.author_ti || '';
  document.getElementById('aboutSource').textContent = data.source_ti || '';

  setupDailyRiddle();
  startQuizRound();
  rebuildDeck(false);
  renderBrowse();
  renderStats();
}

function initPrefs() {
  const theme = localStorage.getItem('tr_theme') || 'light';
  document.documentElement.setAttribute('data-theme', theme);
  document.getElementById('themeToggle').textContent = theme === 'dark' ? '☀' : '☾';

  const font = localStorage.getItem('tr_font') || 'md';
  document.documentElement.setAttribute('data-font', font);

  document.getElementById('soundToggle').textContent = state.soundOn ? '🔊' : '🔇';
}

function bindEvents() {
  document.querySelectorAll('[data-tab]').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  document.getElementById('themeToggle').addEventListener('click', () => {
    const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    localStorage.setItem('tr_theme', next);
    document.getElementById('themeToggle').textContent = next === 'dark' ? '☀' : '☾';
  });

  document.getElementById('soundToggle').addEventListener('click', () => {
    state.soundOn = !state.soundOn;
    document.getElementById('soundToggle').textContent = state.soundOn ? '🔊' : '🔇';
    saveProgress();
    showToast(state.soundOn ? 'ድምጺ ተኸፊቱ' : 'ድምጺ ተዓጽዩ');
  });

  document.getElementById('btnShareAppTop')?.addEventListener('click', () => {
    if (window.LeonShareApp) window.LeonShareApp('riddles', showToast);
  });
  document.getElementById('btnAboutShareRiddles')?.addEventListener('click', () => {
    if (window.LeonShareApp) window.LeonShareApp('riddles', showToast);
  });

  document.getElementById('fontUp').addEventListener('click', () => stepFont(1));
  document.getElementById('fontDown').addEventListener('click', () => stepFont(-1));

  // Quiz controls
  document.getElementById('modeSwitchBtn').addEventListener('click', () => {
    state.endlessMode = !state.endlessMode;
    document.getElementById('modeSwitchBtn').textContent = state.endlessMode ? 'ዘይውዳእ ጸወታ' : '10 ሕቶታት';
    startQuizRound();
  });
  document.getElementById('btnQuizHint').addEventListener('click', useQuizHint);
  document.getElementById('btnQuizAi')?.addEventListener('click', askLeonRiddleAi);
  document.getElementById('btnCloseQuizAi')?.addEventListener('click', () => {
    document.getElementById('quizAiBar')?.classList.add('hidden');
  });
  document.getElementById('btnQuizNext').addEventListener('click', nextQuizQuestion);
  document.getElementById('btnQuizShare').addEventListener('click', () => {
    const r = state.quizQueue[state.quizIndex];
    if (!r) return;
    shareRiddleText(
      'ሕንቅልሕንቅሊተይ — LEON',
      `🏺 ሕንቅልሕንቅሊተይ? (#${r.id})\n«${r.question}»\n\nመልሱ ትፈልጦ ዶ?`
    );
  });
  document.getElementById('btnQuizFav').addEventListener('click', () => {
    const r = state.quizQueue[state.quizIndex];
    if (!r) return;
    toggleFav(r.id);
    updateQuizFavBtn(r.id);
  });
  document.getElementById('btnPlayAgain').addEventListener('click', startQuizRound);
  document.getElementById('btnShareScore').addEventListener('click', () => {
    const today = getLocalDateKey();
    const grid = (state.quizResults || []).join('') || '🟩'.repeat(state.quizScore) + '🟥'.repeat(Math.max(0, state.roundSize - state.quizScore));
    shareRiddleText(
      'ሕንቅልሕንቅሊተይ ውጽኢት — LEON',
      `🏺 ሕንቅልሕንቅሊተይ · ${today}\nውጽኢት: ${state.quizScore}/${state.roundSize} · 🔥 ${state.quizRoundBestStreak}\n${grid}`
    );
  });

  // Classic deck controls
  document.getElementById('btnDeckShuffle').addEventListener('click', () => {
    rebuildDeck(true);
    showToast('ካርድታት ተሓዊሶም (Shuffled)');
  });
  document.getElementById('btnDeckUnsolved').addEventListener('click', (e) => {
    state.deckUnsolvedOnly = !state.deckUnsolvedOnly;
    e.currentTarget.classList.toggle('active', state.deckUnsolvedOnly);
    rebuildDeck(false);
  });
  document.getElementById('btnCardHint').addEventListener('click', () => {
    state.cardHintShown = true;
    renderCurrentCard();
  });
  document.getElementById('btnCardReveal').addEventListener('click', () => {
    state.cardRevealed = !state.cardRevealed;
    renderCurrentCard();
  });
  document.getElementById('btnCardPrev').addEventListener('click', () => stepCard(-1));
  document.getElementById('btnCardNext').addEventListener('click', () => stepCard(1));
  document.getElementById('btnCardSolved').addEventListener('click', () => {
    const r = state.deck[state.deckIdx];
    if (!r) return;
    if (state.solved.has(r.id)) state.solved.delete(r.id);
    else state.solved.add(r.id);
    saveProgress();
    renderCurrentCard();
    renderBrowse();
    renderStats();
  });
  document.getElementById('btnCardFav').addEventListener('click', () => {
    const r = state.deck[state.deckIdx];
    if (!r) return;
    toggleFav(r.id);
    renderCurrentCard();
  });
  document.getElementById('btnCardShare').addEventListener('click', () => {
    const r = state.deck[state.deckIdx];
    if (!r) return;
    shareRiddleText('ሕንቅልሕንቅሊተይ', `ሕንቅልሕንቅሊተይ?\n«${r.question}»\n\nመልሱ ትፈልጦ ዶ?`);
  });

  // Browse controls
  document.getElementById('browseSearch').addEventListener('input', (e) => {
    state.browseQuery = e.target.value.trim();
    renderBrowse();
  });
  document.querySelectorAll('#browseFilters .chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      document.querySelectorAll('#browseFilters .chip').forEach((c) => c.classList.remove('active'));
      chip.classList.add('active');
      state.browseFilter = chip.dataset.bfilter;
      renderBrowse();
    });
  });

  // Reset progress
  document.getElementById('btnResetProgress').addEventListener('click', () => {
    if (!confirm('ኩሉ ዝተፈትሑ ሕንቅልሕንቅሊተይን ነጥብታትን ክድምሰሱ ዶ?')) return;
    state.solved.clear();
    state.favs.clear();
    state.bestStreak = 0;
    state.totalAnswered = 0;
    state.totalCorrect = 0;
    saveProgress();
    startQuizRound();
    renderCurrentCard();
    renderBrowse();
    renderStats();
    showToast('ገስጋስ ተደምሲሱ');
  });

  // Android native back button hook
  window.__riddlesHandleBack = () => {
    if (state.activeTab !== 'quiz') {
      switchTab('quiz');
      return true;
    }
    return false;
  };
}

function stepFont(delta) {
  const cur = document.documentElement.getAttribute('data-font') || 'md';
  const idx = Math.max(0, Math.min(FONT_STEPS.length - 1, FONT_STEPS.indexOf(cur) + delta));
  document.documentElement.setAttribute('data-font', FONT_STEPS[idx]);
  localStorage.setItem('tr_font', FONT_STEPS[idx]);
}

function switchTab(tab) {
  state.activeTab = tab;
  document.querySelectorAll('.tab-panel').forEach((p) => p.classList.remove('active'));
  document.getElementById(`tab-${tab}`).classList.add('active');
  document.querySelectorAll('[data-tab]').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  document.getElementById('mainContent').scrollTop = 0;
  if (tab === 'stats') renderStats();
  if (tab === 'browse') renderBrowse();
}

function toggleFav(id) {
  if (state.favs.has(id)) {
    state.favs.delete(id);
    showToast('ካብ ዝተዓቀቡ ተኣልዩ');
  } else {
    state.favs.add(id);
    showToast('★ ተዓቂቡ');
  }
  saveProgress();
  renderBrowse();
}

// --- Quiz Game Mode ---
function startQuizRound() {
  // Prioritize unsolved riddles first so players discover new ones!
  const unsolved = shuffle(state.riddles.filter((r) => !state.solved.has(r.id)));
  const solved = shuffle(state.riddles.filter((r) => state.solved.has(r.id)));
  const ordered = [...unsolved, ...solved];
  state.quizQueue = state.endlessMode ? ordered : ordered.slice(0, state.roundSize);
  state.quizIndex = 0;
  state.quizScore = 0;
  state.quizStreak = 0;
  state.quizRoundBestStreak = 0;
  state.quizResults = [];

  document.getElementById('quizSummaryArea').classList.add('hidden');
  document.getElementById('quizCardArea').classList.remove('hidden');
  renderQuizQuestion();
}

function buildOptionsFor(riddle) {
  // Choose 3 distinct distractors with distinct answer text (preferring similar word length)
  const usedAns = new Set([riddle.answer]);
  const sameLen = shuffle(state.riddles.filter((x) => x.id !== riddle.id && Math.abs(x.word_count - riddle.word_count) <= 1));
  const others = shuffle(state.riddles.filter((x) => x.id !== riddle.id));
  const distractors = [];
  for (const cand of [...sameLen, ...others]) {
    if (usedAns.has(cand.answer)) continue;
    usedAns.add(cand.answer);
    distractors.push(cand.answer);
    if (distractors.length === 3) break;
  }
  return shuffle([
    { text: riddle.answer, isCorrect: true, eliminated: false },
    ...distractors.map((t) => ({ text: t, isCorrect: false, eliminated: false })),
  ]);
}

function renderQuizQuestion() {
  const r = state.quizQueue[state.quizIndex];
  if (!r) {
    showQuizSummary();
    return;
  }

  state.quizAnswered = false;
  state.quizHintUsed = false;
  state.currentOptions = buildOptionsFor(r);

  const total = state.quizQueue.length;
  document.getElementById('hudScore').textContent = state.quizScore;
  document.getElementById('hudStreak').textContent = state.quizStreak;
  document.getElementById('hudRound').textContent = state.endlessMode
    ? `${state.quizIndex + 1} / ${total}`
    : `${state.quizIndex + 1} / ${state.roundSize}`;
  document.getElementById('quizProgressBar').style.width = `${((state.quizIndex + 1) / total) * 100}%`;
  document.getElementById('quizRiddleNum').textContent = `#${r.id}`;
  document.getElementById('quizQuestion').textContent = r.question;

  const hintBox = document.getElementById('quizHintBox');
  hintBox.classList.add('hidden');
  hintBox.textContent = '';

  const aiBar = document.getElementById('quizAiBar');
  if (aiBar) aiBar.classList.add('hidden');

  const fb = document.getElementById('quizFeedback');
  fb.classList.add('hidden');
  fb.className = 'feedback-banner hidden';

  document.getElementById('btnQuizNext').classList.add('hidden');
  const hintBtn = document.getElementById('btnQuizHint');
  hintBtn.disabled = false;
  hintBtn.style.opacity = '1';

  updateQuizFavBtn(r.id);
  renderQuizOptions();
}

async function askLeonRiddleAi() {
  const r = state.quizQueue[state.quizIndex];
  const bar = document.getElementById('quizAiBar');
  const replyEl = document.getElementById('quizAiReply');
  if (!r || !bar || !replyEl) return;
  bar.classList.remove('hidden');
  replyEl.textContent = '✨ LEON Riddles AI ይሓስብ ኣሎ...';

  const prompt = state.quizAnswered
    ? `ነዚ ባህላዊ ሕንቅልሕንቅሊተይ ትግርኛን መልሱን ብሓጺር ባህላዊ መብርሂ ግለጽ፦\nሕንቅልሕንቅሊተይ: ${r.question}\nመልሲ: ${r.answer}`
    : `ነዚ ሕንቅልሕንቅሊተይ ትግርኛ መልሱ ከይነገርካ ሓጺር ባህላዊ ሓበሬታ (clue) ሃብ፦\n${r.question}`;

  try {
    if (!window.LeonAiClient) throw new Error('offline');
    const res = await window.LeonAiClient.ask({
      domain: 'leon_riddles',
      prompt,
      language: 'ti',
    });
    replyEl.textContent = res.reply || 'መልሲ ኣይተረኽበን።';
  } catch (_) {
    replyEl.textContent = `📡 ኢንተርነት የለን ወይ LEON AI ኣይተራኸበን — ኦፍላይን ሓበሬታ፡ ${r.hint || 'ኣብ ካርድታት ርአ።'}`;
  }
}

function updateQuizFavBtn(id) {
  const btn = document.getElementById('btnQuizFav');
  const isFav = state.favs.has(id);
  btn.textContent = isFav ? '★ ዝተዓቀበ' : '☆ ዓቅብ';
  btn.classList.toggle('active-state', isFav);
}

function renderQuizOptions() {
  const container = document.getElementById('quizOptions');
  container.innerHTML = state.currentOptions
    .map(
      (opt, i) => `
      <button class="opt-btn${opt.eliminated ? ' eliminated' : ''}" data-opt="${i}" ${opt.eliminated || state.quizAnswered ? 'disabled' : ''}>
        <span class="opt-letter">${OPT_LETTERS[i]}</span>
        <span>${esc(opt.text)}</span>
      </button>`
    )
    .join('');

  container.querySelectorAll('.opt-btn').forEach((btn) => {
    btn.addEventListener('click', () => handleQuizAnswer(Number(btn.dataset.opt)));
  });
}

function useQuizHint() {
  if (state.quizAnswered || state.quizHintUsed) return;
  const r = state.quizQueue[state.quizIndex];
  state.quizHintUsed = true;

  // Show first-letter hint + eliminate 2 wrong options (50/50!)
  const hintBox = document.getElementById('quizHintBox');
  hintBox.textContent = `💡 ሓበሬታ፡ ${r.hint}`;
  hintBox.classList.remove('hidden');

  let removed = 0;
  for (const opt of shuffle(state.currentOptions)) {
    if (!opt.isCorrect && !opt.eliminated && removed < 2) {
      opt.eliminated = true;
      removed++;
    }
  }
  const hintBtn = document.getElementById('btnQuizHint');
  hintBtn.disabled = true;
  hintBtn.style.opacity = '0.5';
  renderQuizOptions();
}

async function askLeonRiddleAi() {
  const r = state.quizQueue[state.quizIndex];
  const bar = document.getElementById('quizAiBar');
  const replyEl = document.getElementById('quizAiReply');
  if (!r || !bar || !replyEl) return;
  bar.classList.remove('hidden');
  replyEl.textContent = '✨ LEON Riddles AI ይሓስብ ኣሎ...';

  const prompt = state.quizAnswered
    ? `ነዚ ባህላዊ ሕንቅልሕንቅሊተይ ትግርኛን መልሱን ብሓጺር ባህላዊ መብርሂ ግለጽ፦\nሕንቅልሕንቅሊተይ: ${r.question}\nመልሲ: ${r.answer}`
    : `ነዚ ሕንቅልሕንቅሊተይ ትግርኛ መልሱ ከይነገርካ ሓጺር ባህላዊ ሓበሬታ (clue) ሃብ፦\n${r.question}`;

  try {
    if (!window.LeonAiClient) throw new Error('offline');
    const res = await window.LeonAiClient.ask({
      domain: 'leon_riddles',
      prompt,
      language: 'ti',
    });
    replyEl.textContent = res.reply || 'መልሲ ኣይተረኽበን።';
  } catch (_) {
    replyEl.textContent = `📡 ኢንተርነት የለን ወይ LEON AI ኣይተራኸበን — ኦፍላይን ሓበሬታ፡ ${r.hint || 'ኣብ ካርድታት ርአ።'}`;
  }
}

function handleQuizAnswer(idx) {
  if (state.quizAnswered) return;
  state.quizAnswered = true;
  const r = state.quizQueue[state.quizIndex];
  const chosen = state.currentOptions[idx];

  state.totalAnswered++;
  const buttons = document.querySelectorAll('#quizOptions .opt-btn');
  buttons.forEach((btn, i) => {
    btn.disabled = true;
    if (state.currentOptions[i].isCorrect) btn.classList.add('correct');
    else if (i === idx) btn.classList.add('wrong');
  });

  const fb = document.getElementById('quizFeedback');
  if (chosen.isCorrect) {
    state.quizScore++;
    state.quizStreak++;
    state.totalCorrect++;
    state.solved.add(r.id);
    state.quizResults.push(state.quizHintUsed ? '🟨' : '🟩');
    if (state.quizStreak > state.quizRoundBestStreak) state.quizRoundBestStreak = state.quizStreak;
    if (state.quizStreak > state.bestStreak) state.bestStreak = state.quizStreak;
    playTone(true);
    fb.className = 'feedback-banner ok';
    fb.textContent = `✓ ብሉጽ! ቅኑዕ መልሲ — «${r.answer}»`;
  } else {
    state.quizStreak = 0;
    state.quizResults.push('🟥');
    playTone(false);
    fb.className = 'feedback-banner bad';
    fb.textContent = `✗ እቲ ቅኑዕ መልሲ — «${r.answer}»`;
  }

  document.getElementById('hudScore').textContent = state.quizScore;
  document.getElementById('hudStreak').textContent = state.quizStreak;
  document.getElementById('btnQuizNext').classList.remove('hidden');
  saveProgress();
}

function nextQuizQuestion() {
  state.quizIndex++;
  if (state.quizIndex >= state.quizQueue.length) {
    if (state.endlessMode) {
      startQuizRound();
    } else {
      showQuizSummary();
    }
  } else {
    renderQuizQuestion();
    document.getElementById('mainContent').scrollTop = 0;
  }
}

function showQuizSummary() {
  document.getElementById('quizCardArea').classList.add('hidden');
  document.getElementById('quizSummaryArea').classList.remove('hidden');

  const pct = Math.round((state.quizScore / state.roundSize) * 100);
  let medal = '👏';
  let title = 'ጽቡቕ ፈተነ!';
  if (pct >= 90) { medal = '🏆'; title = 'ብሉጽ ሊቅ ሕንቅልሕንቅሊተይ!'; }
  else if (pct >= 70) { medal = '🥇'; title = 'ኣዝዩ ጽቡቕ ውጽኢት!'; }
  else if (pct >= 50) { medal = '⭐'; title = 'ጽቡቕ ኣሎ — ቀጽሎ!'; }

  document.getElementById('summaryMedal').textContent = medal;
  document.getElementById('summaryTitle').textContent = title;
  document.getElementById('summarySub').textContent = `ካብ ${state.roundSize} ሕንቅልሕንቅሊተይ ${state.quizScore} (${pct}%) ብትኽክል መሊስካ ኣለኻ።`;
  document.getElementById('sumCorrect').textContent = `${state.quizScore}/${state.roundSize}`;
  document.getElementById('sumBestStreak').textContent = state.quizRoundBestStreak;
  document.getElementById('sumTotalSolved').textContent = `${state.solved.size}/${state.riddles.length}`;
}

// --- Daily Riddle (Deterministic YYYY-MM-DD seed) & Classic Cards ---
function setupDailyRiddle() {
  const dateKey = getLocalDateKey();
  const seed = window.LeonDateHash
    ? window.LeonDateHash(dateKey, 'leon-riddles-daily')
    : Array.from(dateKey).reduce((a, ch) => ((a * 31) + ch.charCodeAt(0)) >>> 0, 7);
  const daily = state.riddles[seed % state.riddles.length];
  if (!daily) return;

  document.getElementById('dailyDateLabel').textContent = `${dateKey} · #${daily.id}`;
  document.getElementById('dailyQuestion').textContent = daily.question;
  const ansWrap = document.getElementById('dailyAnswerWrap');
  ansWrap.textContent = `መልሲ፡ ${daily.answer}`;

  document.getElementById('btnDailyReveal').addEventListener('click', (e) => {
    const hidden = ansWrap.classList.toggle('hidden');
    e.currentTarget.textContent = hidden ? 'መልሲ ርአ' : 'መልሲ ሕባእ';
  });
  document.getElementById('btnDailyShare').addEventListener('click', () => {
    shareRiddleText(
      'ሕንቅልሕንቅሊተይ ናይ ሎሚ — LEON',
      `🏺 ሕንቅልሕንቅሊተይ ናይ ሎሚ (${dateKey} · #${daily.id})\n«${daily.question}»\n\nመልሱ ትፈልጦ ዶ?`
    );
  });
}

function rebuildDeck(doShuffle) {
  let pool = state.deckUnsolvedOnly
    ? state.riddles.filter((r) => !state.solved.has(r.id))
    : [...state.riddles];
  if (!pool.length) {
    pool = [...state.riddles];
    showToast('ኩሉ ሕንቅልሕንቅሊተይ ፈቲሕካዮ ኣለኻ! 🏆');
  }
  state.deck = doShuffle ? shuffle(pool) : pool;
  state.deckIdx = 0;
  state.cardRevealed = false;
  state.cardHintShown = false;
  renderCurrentCard();
}

function stepCard(delta) {
  if (!state.deck.length) return;
  state.deckIdx = (state.deckIdx + delta + state.deck.length) % state.deck.length;
  state.cardRevealed = false;
  state.cardHintShown = false;
  renderCurrentCard();
}

function renderCurrentCard() {
  const r = state.deck[state.deckIdx];
  if (!r) return;

  document.getElementById('deckCounter').textContent = `${state.deckIdx + 1} / ${state.deck.length}`;
  document.getElementById('cardNum').textContent = `#${r.id}`;
  document.getElementById('cardQuestion').textContent = r.question;

  const isSolved = state.solved.has(r.id);
  document.getElementById('cardSolvedBadge').classList.toggle('hidden', !isSolved);

  const hintBox = document.getElementById('cardHintBox');
  hintBox.textContent = `💡 ሓበሬታ፡ ${r.hint}`;
  hintBox.classList.toggle('hidden', !state.cardHintShown);

  const ansBox = document.getElementById('cardAnswerBox');
  document.getElementById('cardAnswerText').textContent = r.answer;
  ansBox.classList.toggle('hidden', !state.cardRevealed);
  document.getElementById('btnCardReveal').textContent = state.cardRevealed ? '🙈 መልሲ ሕባእ' : '👁 መልሲ ርአ';

  const solvedBtn = document.getElementById('btnCardSolved');
  solvedBtn.textContent = isSolved ? '✓ ተፈቲሑ' : '✓ ፈሊጠዮ';
  solvedBtn.classList.toggle('solved-state', isSolved);

  const favBtn = document.getElementById('btnCardFav');
  const isFav = state.favs.has(r.id);
  favBtn.textContent = isFav ? '★' : '☆';
  favBtn.classList.toggle('active-state', isFav);
}

// --- Browse All 155 ---
function renderBrowse() {
  const total = state.riddles.length;
  const solvedN = state.solved.size;
  document.getElementById('bCountAll').textContent = total;
  document.getElementById('bCountSolved').textContent = solvedN;
  document.getElementById('bCountUnsolved').textContent = total - solvedN;
  document.getElementById('bCountFav').textContent = state.favs.size;

  const q = state.browseQuery.toLowerCase();
  const filtered = state.riddles.filter((r) => {
    if (state.browseFilter === 'solved' && !state.solved.has(r.id)) return false;
    if (state.browseFilter === 'unsolved' && state.solved.has(r.id)) return false;
    if (state.browseFilter === 'fav' && !state.favs.has(r.id)) return false;
    if (!q) return true;
    return r.question.toLowerCase().includes(q) || r.answer.toLowerCase().includes(q);
  });

  const list = document.getElementById('browseList');
  if (!filtered.length) {
    list.innerHTML = `<div class="panel-card" style="text-align:center;color:var(--text-muted)">ዝተረኽበ ሕንቅልሕንቅሊተይ የለን።</div>`;
    return;
  }

  list.innerHTML = filtered
    .map((r) => {
      const open = state.openBrowseIds.has(r.id);
      const flags = `${state.solved.has(r.id) ? '✓ ' : ''}${state.favs.has(r.id) ? '★ ' : ''}#${r.id}`;
      return `
        <div class="browse-item" data-bid="${r.id}">
          <div class="browse-item-head">
            <div class="browse-q">${esc(r.question)}</div>
            <div class="browse-meta">${flags}</div>
          </div>
          ${
            open
              ? `<div class="browse-ans">
                   <span>መልሲ፡ ${esc(r.answer)}</span>
                   <button class="btn-mini" data-bshare="${r.id}">📤</button>
                 </div>`
              : ''
          }
        </div>`;
    })
    .join('');

  list.querySelectorAll('.browse-item').forEach((item) => {
    item.addEventListener('click', (e) => {
      const shareBtn = e.target.closest('[data-bshare]');
      if (shareBtn) {
        e.stopPropagation();
        const r = state.riddles.find((x) => x.id === Number(shareBtn.dataset.bshare));
        if (r) shareRiddleText('ሕንቅልሕንቅሊተይ', `ሕንቅልሕንቅሊተይ?\n«${r.question}»\n\nመልሱ ትፈልጦ ዶ?`);
        return;
      }
      const id = Number(item.dataset.bid);
      if (state.openBrowseIds.has(id)) state.openBrowseIds.delete(id);
      else state.openBrowseIds.add(id);
      renderBrowse();
    });
  });
}

// --- Stats & Badges ---
function renderStats() {
  const solvedN = state.solved.size;
  const total = state.riddles.length || 155;
  const pct = Math.round((solvedN / total) * 100);

  let rank = { icon: '🌱', title: 'ጀማሪ ሕንቅልሕንቅሊተይ', desc: `ካብ ${total} ሕንቅልሕንቅሊተይ ${solvedN} (${pct}%) ፈቲሕካ ኣለኻ` };
  if (solvedN >= 155) rank = { icon: '👑', title: 'ማህደር ጥበብ (Master)', desc: 'ኩሎም 155 ሕንቅልሕንቅሊተይ ብዓወት ፈቲሕካዮም!' };
  else if (solvedN >= 100) rank = { icon: '🦁', title: 'ሊቅ ሕንቅልሕንቅሊተይ', desc: rank.desc };
  else if (solvedN >= 50) rank = { icon: '🌟', title: 'ፈላጢ ባህላዊ ጥበብ', desc: rank.desc };
  else if (solvedN >= 15) rank = { icon: '🔥', title: 'ንጡፍ ተጻዋታይ', desc: rank.desc };

  document.getElementById('rankIcon').textContent = rank.icon;
  document.getElementById('rankTitle').textContent = rank.title;
  document.getElementById('rankDesc').textContent = rank.desc;
  document.getElementById('overallProgressBar').style.width = `${pct}%`;

  document.getElementById('stSolved').textContent = `${solvedN} / ${total}`;
  document.getElementById('stBestStreak').textContent = state.bestStreak;
  document.getElementById('stAccuracy').textContent =
    state.totalAnswered > 0 ? `${Math.round((state.totalCorrect / state.totalAnswered) * 100)}%` : '—';

  const badges = [
    { ico: '🌱', name: 'ቀዳማይ ስጉምቲ', req: '5 ሕንቅልሕንቅሊተይ ፍታሕ', ok: solvedN >= 5 },
    { ico: '🔥', name: '5 ብተኸታታሊ', req: '5 ተኸታታሊ ቅኑዕ መልሲ', ok: state.bestStreak >= 5 },
    { ico: '⭐', name: '10 ብተኸታታሊ', req: '10 ተኸታታሊ ቅኑዕ መልሲ', ok: state.bestStreak >= 10 },
    { ico: '📚', name: 'ፍርቂ ጉዕዞ', req: '75 ሕንቅልሕንቅሊተይ ፍታሕ', ok: solvedN >= 75 },
    { ico: '🏆', name: 'ሊቅ ጥበብ', req: '120 ሕንቅልሕንቅሊተይ ፍታሕ', ok: solvedN >= 120 },
    { ico: '👑', name: 'ማህደር ጥበብ', req: 'ኩሎም 155 ፍታሕ', ok: solvedN >= total },
  ];

  document.getElementById('badgesGrid').innerHTML = badges
    .map(
      (b) => `
      <div class="badge-card${b.ok ? ' unlocked' : ''}">
        <div class="badge-ico">${b.ico}</div>
        <div class="badge-nm">${b.name}</div>
        <div class="badge-req">${b.req}</div>
      </div>`
    )
    .join('');
}

init();
