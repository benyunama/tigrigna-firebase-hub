// ቃል ህነጽ (Fidel Scramble v4.0) — 500 Locked-Key Levels · Google Sign-In · Global Leaderboard · 1h-Locked Testimony Wall · Alive Celebrations & Audio · Fast Revision · Word-of-Day Notifications

const ROUND_SIZE = 5;
const MS_15M = 15 * 60 * 1000;
const MS_4H = 4 * 60 * 60 * 1000;
const MS_1H = 60 * 60 * 1000;

const DECOY_POOL = [
  'መ', 'ሰ', 'በ', 'ረ', 'ተ', 'ነ', 'ላ', 'ማ', 'ሪ', 'ቲ', 'ና', 'ሓ', 'ኣ', 'ካ', 'ገ', 'ደ',
  'ም', 'ር', 'ት', 'ን', 'ብ', 'ስ', 'ል', 'ድ', 'ዝ', 'ይ', 'ወ', 'ዓ', 'ቀ', 'ፈ', 'ጸ', 'ጠ'
];

const FALLBACK_CATEGORIES = [
  { id: 'animals',    ti: '🦁 እንስሳታት', count: 192 },
  { id: 'plants',     ti: '🌿 ኣትክልትን ኣእዋምን', count: 143 },
  { id: 'food',       ti: '🍽️ መግብን መስተን', count: 109 },
  { id: 'body_med',   ti: '🫀 ኣካላትን ሕክምናን', count: 204 },
  { id: 'geo_space',  ti: '🌍 ጂኦግራፍን ጠፈርን', count: 953 },
  { id: 'sci_tech',   ti: '🔬 ሳይንስ፡ ማቴን ቴክን', count: 216 },
  { id: 'home_gear',  ti: '🏠 ገዛ፡ ክዳንን መጓዓዝያን', count: 239 },
  { id: 'arts_sport', ti: '🎭 ሙዚቃ፡ ስፖርትን ስነ-ጽሑፍን', count: 299 },
  { id: 'people_law', ti: '⚖️ ሰባት፡ ሕግን ቍጠባን', count: 351 },
  { id: 'loanwords',  ti: '🌐 ልቓሕ ቃላት', count: 551 },
  { id: 'mind_lang',  ti: '💬 ሓሳብ፡ ስምዒትን ህይወትን', count: 9177 },
  { id: 'actions',    ti: '⚡ ግስታት (ተግባራት)', count: 2549 },
  { id: 'qualities',  ti: '🎨 ቅጽላትን ባህርያትን', count: 5830 },
];

// 10 Progressive Worlds x 50 Levels = 500 Locked-Key Levels (2,500 curated progressive words)
const WORLDS = [
  { id: 1, start: 1,   end: 50,  title: '🌱 ዓለም 1 · ፈላሚ መገዲ',     sub: 'ቀሊል 3–4 ፊደል' },
  { id: 2, start: 51,  end: 100, title: '🌿 ዓለም 2 · ዕለታዊ ቃላት',    sub: 'ቀሊል 4–5 ፊደል' },
  { id: 3, start: 101, end: 150, title: '🦁 ዓለም 3 · ዓለም ተፈጥሮ',    sub: 'እንስሳታት፡ ኣትክልትን መግብን' },
  { id: 4, start: 151, end: 200, title: '🏠 ዓለም 4 · ገዛን ሰባትን',    sub: 'ኣካላት፡ ገዛን ሕግን' },
  { id: 5, start: 201, end: 250, title: '🌍 ዓለም 5 · ዓለምን ባህልን',   sub: 'ጂኦግራፊ፡ ስነ-ጥበብን ልቓሕን' },
  { id: 6, start: 251, end: 300, title: '⚡ ዓለም 6 · ማእከላይ ተግባራት', sub: 'ማእከላይ 3–4 ፊደል' },
  { id: 7, start: 301, end: 350, title: '🔬 ዓለም 7 · ሳይንስን ሓሳብን',  sub: 'ማእከላይ 5 ፊደል' },
  { id: 8, start: 351, end: 400, title: '⛰️ ዓለም 8 · ጽንኩር ቃላት',    sub: 'ከቢድ 4–5 ፊደል' },
  { id: 9, start: 401, end: 450, title: '🌑 ዓለም 9 · ዝዓመቘ ቃላት',    sub: '6 ፊደል · ሊቃውንቲ' },
  { id: 10, start: 451, end: 500, title: '👑 ዓለም 10 · ጫፍ ሊቃውንቲ', sub: '7+ ፊደል · ዝኸበደ ደረጃ' },
];

const WALL_CAT_LABELS = {
  testimony: '🌟 ምስክርነት',
  feedback: '💡 ርእይቶ',
  suggestion: '✨ ሓሳብ',
  greeting: '👋 ሰላምታ',
};

function safeReadJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch (_) {
    return fallback;
  }
}

function getDateKeyOffset(daysOffset = 0) {
  const d = new Date();
  d.setDate(d.getDate() + daysOffset);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

const state = {
  stats: null,
  activeTab: 'play',
  tierMode: 'levels', // 'levels' | 'daily' | 'letters' | 'categories'
  inLevelPlay: false, // true when playing a level or WOTD inside 'levels' mode
  activeLevelNum: 0,  // >0 when playing Level N (1..500)
  roundIsWotd: false,
  deck: 'animals',
  lenFilter: 0,
  diffFilter: Number(localStorage.getItem('fs_diff') || '0'),
  tiOnly: localStorage.getItem('fs_ti_only') === '1',
  decoysOn: localStorage.getItem('fs_decoys') !== '0',
  soundOn: localStorage.getItem('fs_sound') !== '0',

  // Persistent progression
  progress: safeReadJson('fs_progress_v3', {}),
  totalCorrect: Number(localStorage.getItem('fs_total_correct') || '0'),
  roundCounter: Number(localStorage.getItem('fs_round_counter') || '0'),
  savedMap: safeReadJson('fs_saved_v2', {}),
  daily: safeReadJson('fs_daily_v1', { streak: 0, bestStreak: 0, lastDate: '', completed: {} }),
  levels: safeReadJson('fs_levels_v1', { unlocked: 1, xp: 0, stars: {} }),
  playerAlias: localStorage.getItem('fs_player_alias') || '',
  expandedWorlds: new Set(),

  // Cloud & social state
  cloud: { signedIn: false, uid: '', isAnonymous: true, provider: 'anonymous', email: '', displayName: '', syncStatus: 'idle', lastSyncedAt: 0 },
  cloudAuthMode: 'signUp',
  socialSub: 'board',
  wallCategory: 'testimony',
  wallLastPostedAtMs: Number(localStorage.getItem('fs_wall_last_ms') || '0'),
  leaderboardItems: [],
  wallItems: [],
  seenRecent: [],

  // Active 5-word round state
  roundPuzzles: [],
  roundResults: [],
  roundIdx: 0,
  roundComplete: false,
  roundIsDaily: false,
  roundSnapshot: null,
  roundAbandoned: false,
  pendingLeaveAction: null,
  skipLeftInRound: 1,
  shuffleLeftInRound: 1,

  // Active word state
  current: null,
  defInspect: null,
  targetChars: [],
  tiles: [],
  slots: [],
  lockedSlots: new Set(),
  cursorSlot: 0,
  hintUsedThisWord: false,
  inlineDefOpen: false,
  done: false,
  wasWrongOrSkipped: false,
  badFlash: false,
};

// =========================================================================
// IMMERSIVE HARMONIC AUDIO ENGINE (Marimba/Kalimba + Celebratory Chimes)
// =========================================================================
let audioCtx = null;
const PENTATONIC = [392.0, 440.0, 523.25, 587.33, 659.25, 783.99, 880.0, 1046.5];

function getAudio() {
  if (!state.soundOn) return null;
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return null;
    if (!audioCtx) audioCtx = new Ctx();
    if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
    return audioCtx;
  } catch (_) {
    return null;
  }
}

function playTone(freq, dur = 0.09, type = 'sine', gainVal = 0.08, delaySec = 0) {
  const ctx = getAudio();
  if (!ctx) return;
  try {
    const now = ctx.currentTime + delaySec;
    const osc = ctx.createOscillator();
    const overtone = ctx.createOscillator();
    const gain = ctx.createGain();
    const overGain = ctx.createGain();

    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    overtone.type = 'sine';
    overtone.frequency.setValueAtTime(freq * 2, now);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(gainVal, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + dur);

    overGain.gain.setValueAtTime(0.0001, now);
    overGain.gain.linearRampToValueAtTime(gainVal * 0.22, now + 0.01);
    overGain.gain.exponentialRampToValueAtTime(0.0008, now + dur * 0.65);

    osc.connect(gain);
    overtone.connect(overGain);
    gain.connect(ctx.destination);
    overGain.connect(ctx.destination);

    osc.start(now);
    overtone.start(now);
    osc.stop(now + dur + 0.02);
    overtone.stop(now + dur + 0.02);
  } catch (_) {}
}

function playTileNote(filledCount) {
  const idx = Math.min(PENTATONIC.length - 1, Math.max(0, filledCount - 1));
  playTone(PENTATONIC[idx], 0.11, 'triangle', 0.09);
}

function playWin() {
  playTone(523.25, 0.14, 'triangle', 0.09, 0);
  playTone(659.25, 0.16, 'triangle', 0.09, 0.065);
  playTone(783.99, 0.22, 'sine', 0.1, 0.13);
  playTone(1046.5, 0.28, 'sine', 0.08, 0.2);
}

function playGrandFanfare() {
  const notes = [523.25, 659.25, 783.99, 1046.5, 880.0, 1046.5, 1318.5];
  const times = [0, 0.08, 0.16, 0.25, 0.36, 0.45, 0.56];
  notes.forEach((f, i) => playTone(f, i === notes.length - 1 ? 0.5 : 0.18, 'triangle', 0.1, times[i]));
}

function playErr() {
  playTone(230, 0.13, 'sawtooth', 0.06, 0);
  playTone(175, 0.2, 'triangle', 0.08, 0.09);
}

function triggerHaptic(kind = 'tap') {
  try {
    if (window.ScrambleEngine && typeof window.ScrambleEngine.haptic === 'function') {
      window.ScrambleEngine.haptic(kind);
      return;
    }
    if (navigator.vibrate) {
      navigator.vibrate(kind === 'err' ? [25, 35, 25] : kind === 'win' ? [18, 25, 30] : 10);
    }
  } catch (_) {}
}

function triggerWrongShake() {
  const card = document.getElementById('stageCard');
  if (!card) return;
  card.classList.remove('shake');
  void card.offsetWidth;
  card.classList.add('shake');
}

// =========================================================================
// ALIVE VISUAL FX: Evaporating Points, Floating Balloons & Confetti
// =========================================================================
function spawnEvaporatingPoints(text = '+20 ⚡') {
  const layer = document.getElementById('fxLayer');
  if (!layer) return;
  const el = document.createElement('div');
  el.className = 'float-pts';
  el.textContent = text;
  layer.appendChild(el);
  setTimeout(() => el.remove(), 1250);
}

function spawnBalloons(count = 4) {
  const layer = document.getElementById('fxLayer');
  if (!layer) return;
  const icons = ['🎈', '🎉', '🎈', '✨', '🎈', '🌟', '🎈'];
  for (let i = 0; i < count; i++) {
    const b = document.createElement('div');
    b.className = 'fx-balloon';
    b.textContent = icons[i % icons.length];
    b.style.left = `${8 + Math.random() * 82}%`;
    b.style.fontSize = `${26 + Math.floor(Math.random() * 14)}px`;
    b.style.animationDelay = `${(Math.random() * 0.65).toFixed(2)}s`;
    b.style.animationDuration = `${(2.0 + Math.random() * 1.1).toFixed(2)}s`;
    layer.appendChild(b);
    setTimeout(() => b.remove(), 3600);
  }
}

function launchConfetti(pieceCount = 42) {
  const layer = document.getElementById('confettiLayer');
  if (!layer) return;
  const colors = ['#059669', '#F59E0B', '#EF4444', '#10B981', '#FBBF24', '#3B82F6', '#EC4899'];
  layer.innerHTML = '';
  for (let i = 0; i < pieceCount; i++) {
    const piece = document.createElement('div');
    piece.className = 'confetti-piece';
    piece.style.left = `${Math.random() * 100}%`;
    piece.style.background = colors[i % colors.length];
    piece.style.animationDelay = `${(Math.random() * 0.55).toFixed(2)}s`;
    piece.style.animationDuration = `${(1.3 + Math.random() * 0.85).toFixed(2)}s`;
    layer.appendChild(piece);
  }
  layer.classList.remove('hidden');
  setTimeout(() => {
    layer.classList.add('hidden');
    layer.innerHTML = '';
  }, 2600);
}

function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function shuffle(arr) {
  const c = [...arr];
  for (let i = c.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [c[i], c[j]] = [c[j], c[i]];
  }
  return c;
}

let toastTimer = null;
function showToast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), 2600);
}

function shareText(title, text) {
  if (window.LeonShareText) {
    window.LeonShareText({ title, text, onToast: showToast });
    return;
  }
  if (window.ScrambleEngine && typeof window.ScrambleEngine.shareText === 'function') {
    window.ScrambleEngine.shareText(title, text);
    return;
  }
  if (navigator.share) {
    navigator.share({ title, text }).catch(() => {});
    return;
  }
  navigator.clipboard?.writeText(text).then(() => showToast('📋 ተቐዲሑ! (Copied!)'));
}

function hasNative() {
  return Boolean(window.ScrambleEngine && typeof window.ScrambleEngine.getStatsJson === 'function');
}

function persist() {
  try {
    localStorage.setItem('fs_progress_v3', JSON.stringify(state.progress));
    localStorage.setItem('fs_total_correct', String(state.totalCorrect));
    localStorage.setItem('fs_round_counter', String(state.roundCounter));
    localStorage.setItem('fs_saved_v2', JSON.stringify(state.savedMap));
    localStorage.setItem('fs_daily_v1', JSON.stringify(state.daily));
    localStorage.setItem('fs_levels_v1', JSON.stringify(state.levels));
    localStorage.setItem('fs_player_alias', state.playerAlias || '');
    localStorage.setItem('fs_wall_last_ms', String(state.wallLastPostedAtMs || 0));
  } catch (_) {}
}

function getAllRevisionRecords() {
  return Object.values(state.progress)
    .filter((r) => r && r.word && r.everWrong && !r.mastered)
    .sort((a, b) => (a.nextDueAt || 0) - (b.nextDueAt || 0));
}

// Frequent Spaced Revision: due if time elapsed (15m / 4h) OR if enough rounds passed!
function isRecordDueForRevision(r, now = Date.now()) {
  if (!r || !r.everWrong || r.mastered) return false;
  const dueByTime = (r.nextDueAt || 0) > 0 && now >= r.nextDueAt;
  const dueByRounds = typeof r.nextDueRound === 'number' && state.roundCounter >= r.nextDueRound;
  return dueByTime || dueByRounds;
}

function getDueRevisionRecords(now = Date.now()) {
  return getAllRevisionRecords().filter((r) => isRecordDueForRevision(r, now));
}

function getCooldownWordSet(now = Date.now()) {
  const s = new Set();
  for (const r of Object.values(state.progress)) {
    if (r && r.word && r.everWrong && !r.mastered && !isRecordDueForRevision(r, now)) {
      s.add(r.word);
    }
  }
  return s;
}

function getMasteredRecords() {
  return Object.values(state.progress)
    .filter((r) => r && r.word && r.mastered)
    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}

function getSavedRecords() {
  return Object.values(state.savedMap)
    .filter((r) => r && r.word)
    .sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0));
}

function formatWaitRemaining(nextDueAt, now = Date.now()) {
  const diffMs = Math.max(0, nextDueAt - now);
  const mins = Math.max(1, Math.ceil(diffMs / (60 * 1000)));
  if (mins < 60) return `ድሕሪ ${mins} ደቒቕ`;
  const hrs = Math.ceil(mins / 60);
  return `ድሕሪ ${hrs} ሰዓት`;
}

function totalEarnedStars() {
  return Object.values(state.levels?.stars || {}).reduce((acc, v) => acc + Number(v || 0), 0);
}

function updateStreakUi() {
  const today = getDateKeyOffset(0);
  const yesterday = getDateKeyOffset(-1);
  let activeStreak = state.daily?.streak || 0;
  if (state.daily?.lastDate && state.daily.lastDate !== today && state.daily.lastDate !== yesterday) {
    activeStreak = 0;
  }
  const hdr = document.getElementById('hdrStreak');
  if (activeStreak > 0) {
    hdr.textContent = `🔥 ${activeStreak}`;
    hdr.classList.remove('hidden');
  } else {
    hdr.classList.add('hidden');
  }
  document.getElementById('hdrSub').textContent = `🔑 ደረጃ ${state.levels.unlocked || 1} · ⚡ ${state.levels.xp || 0} XP`;
  document.getElementById('dailyDateLbl').textContent = `📅 ዕለታዊ ጸወታ · ${today}`;
  document.getElementById('dailyStreakLbl').textContent = `🔥 ${activeStreak} መዓልቲ`;
}

function updateVaultStats() {
  const goneThrough = Object.keys(state.progress).length;
  const mastered = getMasteredRecords().length;
  const revision = getAllRevisionRecords().length;
  const saved = Object.keys(state.savedMap).length;

  document.getElementById('statGoneThrough').textContent = goneThrough.toLocaleString();
  document.getElementById('statMastered').textContent = mastered.toLocaleString();
  document.getElementById('statTotalCorrect').textContent = state.totalCorrect.toLocaleString();

  document.getElementById('missedCnt').textContent = revision;
  document.getElementById('masteredCnt').textContent = mastered;
  document.getElementById('savedCnt').textContent = saved;
}

// Frequent Spaced-Repetition & Mastery Rules:
// - First-try correct -> Mastered immediately!
// - Wrong/skipped -> reopens in 15 MINUTES (or after 2 rounds, whichever comes first!)
// - Revised & right 1st time -> reopens in 4 HOURS (or after 4 rounds)
// - Revised & right 2nd time -> MASTERED!
function recordOutcome(puzzle, isCorrect) {
  const key = puzzle.word;
  const now = Date.now();
  const prev = state.progress[key] || {
    word: puzzle.word,
    prompt: puzzle.prompt,
    badge: puzzle.badge || '🧩 ቃል ህነጽ',
    deck: puzzle.deck || '',
    flen: puzzle.flen || Array.from(puzzle.word).length,
    detail: puzzle.detail || '',
    pos: puzzle.pos || '',
    seen: true,
    everWrong: false,
    streak: 0,
    mastered: false,
    nextDueAt: 0,
    nextDueRound: 0,
    wrongs: 0,
    updatedAt: now,
  };

  prev.word = puzzle.word;
  prev.prompt = puzzle.prompt;
  prev.badge = puzzle.badge || prev.badge;
  prev.deck = puzzle.deck || prev.deck;
  prev.flen = puzzle.flen || Array.from(puzzle.word).length;
  if (puzzle.detail) prev.detail = puzzle.detail;
  if (puzzle.pos) prev.pos = puzzle.pos;
  prev.seen = true;
  prev.updatedAt = now;

  if (isCorrect) {
    state.totalCorrect++;
    state.levels.xp = (state.levels.xp || 0) + 20;
    prev.streak = (prev.streak || 0) + 1;
    if (!prev.everWrong) {
      prev.mastered = true;
      prev.nextDueAt = 0;
      prev.nextDueRound = 0;
    } else if (prev.streak >= 2) {
      prev.mastered = true;
      prev.nextDueAt = 0;
      prev.nextDueRound = 0;
      state.levels.xp += 15;
      showToast('🏆 ቃል ተማሂርካዮ! (+15 XP)');
    } else {
      prev.mastered = false;
      prev.nextDueAt = now + MS_4H;
      prev.nextDueRound = state.roundCounter + 4;
      showToast('✓ ጽቡቕ! ድሕሪ 4 ሰዓት (ወይ 4 ዙር) ንመወዳእታ ክለሳ ክመጽእ እዩ');
    }
  } else {
    prev.everWrong = true;
    prev.streak = 0;
    prev.mastered = false;
    prev.wrongs = (prev.wrongs || 0) + 1;
    // Frequent spaced revision: 15 minutes OR 2 rounds!
    prev.nextDueAt = now + MS_15M;
    prev.nextDueRound = state.roundCounter + 2;
  }

  state.progress[key] = prev;
  persist();
  updateStreakUi();
  updateVaultStats();
}

function getCategoryList() {
  return (state.stats && Array.isArray(state.stats.categories) && state.stats.categories.length)
    ? state.stats.categories
    : FALLBACK_CATEGORIES;
}

// =========================================================================
// 500-LEVEL LOCKED-KEYS MAP RENDERER (WITH SHADED/FOGGED FAR-OFF WORLDS!)
// =========================================================================
function renderLevelsMap() {
  const unlocked = Math.max(1, Math.min(500, Number(state.levels.unlocked || 1)));
  const starsMap = state.levels.stars || {};
  const totalStars = totalEarnedStars();
  const xp = Number(state.levels.xp || 0);

  document.getElementById('jLevelVal').textContent = `${unlocked} / 500`;
  document.getElementById('jStarsVal').textContent = totalStars.toLocaleString();
  document.getElementById('jXpVal').textContent = xp.toLocaleString();
  document.getElementById('btnPlayCurrentLevel').textContent = `🔑 ደረጃ ${unlocked} ጀምር`;

  const currentWorldIdx = Math.min(WORLDS.length - 1, Math.floor((unlocked - 1) / 50));
  const container = document.getElementById('worldsContainer');

  container.innerHTML = WORLDS.map((w, wIdx) => {
    const isCurrentWorld = wIdx === currentWorldIdx;
    const isPastWorld = wIdx < currentWorldIdx;
    const distAhead = wIdx - currentWorldIdx;

    // Far-off difficult worlds are progressively shaded & fogged out!
    let shadeCls = '';
    if (isCurrentWorld) shadeCls = ' current-world';
    else if (distAhead === 1) shadeCls = ' shaded-mid';
    else if (distAhead >= 2) shadeCls = ' shaded-far';

    let clearedInWorld = 0;
    for (let lv = w.start; lv <= w.end; lv++) {
      if ((starsMap[String(lv)] || 0) > 0) clearedInWorld++;
    }

    // Show full 50 nodes when expanded or current world (first 25 or around current level),
    // and compact preview of 10 locked nodes on far-off fogged worlds so DOM stays ultra-fast!
    const isExpanded = state.expandedWorlds.has(w.id);
    let showStart = w.start;
    let showEnd = w.end;
    let hasMoreBtn = false;

    if (!isExpanded) {
      if (isCurrentWorld) {
        const blockStart = w.start + Math.floor((unlocked - w.start) / 20) * 20;
        showStart = Math.max(w.start, blockStart - 5);
        showEnd = Math.min(w.end, showStart + 24);
        hasMoreBtn = (showStart > w.start || showEnd < w.end);
      } else if (isPastWorld) {
        showStart = w.start;
        showEnd = w.start + 9;
        hasMoreBtn = true;
      } else {
        showStart = w.start;
        showEnd = w.start + 9;
        hasMoreBtn = distAhead <= 1;
      }
    }

    let nodesHtml = '';
    for (let lv = showStart; lv <= showEnd; lv++) {
      const st = Number(starsMap[String(lv)] || 0);
      const isDone = st > 0;
      const isCurr = lv === unlocked;
      const isLocked = lv > unlocked;
      const cls = isCurr ? 'unlocked-curr' : isDone ? 'done' : isLocked ? 'locked' : 'done';
      const ico = isCurr ? '🔑' : isDone ? '🔓' : '🔒';
      const starsStr = isDone ? '★'.repeat(st) + '☆'.repeat(3 - st) : isCurr ? 'ጀምር' : '';
      nodesHtml += `
        <button class="lvl-node ${cls}" data-lvl="${lv}" ${isLocked ? 'data-locked="1"' : ''} type="button">
          <span class="lvl-ico">${ico}</span>
          <span class="lvl-num">${lv}</span>
          ${starsStr ? `<span class="lvl-stars">${starsStr}</span>` : ''}
        </button>`;
    }

    const fogVeil = distAhead >= 2
      ? `<div class="world-fog-veil">🌫️ ጽንኩር ጫፍ (${w.start}–${w.end}) — ቅድም ዝቐደሙ ደረጃታት ክፈት</div>`
      : '';
    const toggleBtn = hasMoreBtn
      ? `<button class="world-toggle-btn" data-expand-world="${w.id}" type="button">▼ ኩሎም 50 ደረጃታት ርአ (${w.start}–${w.end})</button>`
      : isExpanded
        ? `<button class="world-toggle-btn" data-expand-world="${w.id}" type="button">▲ ኣሕጽር</button>`
        : '';

    return `
      <div class="world-card${shadeCls}">
        <div class="world-head">
          <div>
            <div class="world-title">${esc(w.title)}</div>
            <div class="world-sub">${esc(w.sub)} · ደረጃ ${w.start}–${w.end}</div>
          </div>
          <span class="world-badge">${clearedInWorld}/50</span>
        </div>
        <div class="level-grid">${nodesHtml}</div>
        ${fogVeil}
        ${toggleBtn}
      </div>`;
  }).join('');

  container.querySelectorAll('[data-lvl]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const lv = Number(btn.dataset.lvl);
      if (btn.dataset.locked === '1') {
        playErr();
        triggerHaptic('err');
        showToast(`🔒 ቅድም ደረጃ ${state.levels.unlocked} ወድእ!`);
        return;
      }
      playTileNote(3);
      triggerHaptic('tap');
      launchLevel(lv);
    });
  });

  container.querySelectorAll('[data-expand-world]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const wid = Number(btn.dataset.expandWorld);
      if (state.expandedWorlds.has(wid)) state.expandedWorlds.delete(wid);
      else state.expandedWorlds.add(wid);
      renderLevelsMap();
    });
  });
}

function launchLevel(levelNum) {
  if (!hasNative() || typeof window.ScrambleEngine.levelRoundJson !== 'function') return;
  const puzzles = JSON.parse(window.ScrambleEngine.levelRoundJson(levelNum));
  if (!puzzles.length) return;
  state.inLevelPlay = true;
  state.activeLevelNum = levelNum;
  state.roundIsWotd = false;
  showActiveQuizSurface(true, `🔑 ደረጃ ${levelNum}`);
  startNewRound(puzzles, false, levelNum, false);
}

function launchWordOfDayQuiz() {
  if (!hasNative() || typeof window.ScrambleEngine.wordOfTheDayJson !== 'function') return;
  const today = getDateKeyOffset(0);
  const raw = window.ScrambleEngine.wordOfTheDayJson(today);
  const wotd = JSON.parse(raw || '{}');
  if (!wotd || !wotd.word) {
    showToast('ናይ ሎሚ ቃል ኣይተረኽበን');
    return;
  }
  switchTab('play');
  applyTierModeUi('levels');
  state.inLevelPlay = true;
  state.activeLevelNum = 0;
  state.roundIsWotd = true;
  showActiveQuizSurface(true, `✨ ናይ ሎሚ ቃል · ${today}`);
  startNewRound([wotd], false, 0, true);
}

function showActiveQuizSurface(showLevelBar, barTitle = '') {
  document.getElementById('levelsMapView').classList.add('hidden');
  document.getElementById('activeQuizWrap').classList.remove('hidden');
  const bar = document.getElementById('levelPlayBar');
  bar.classList.toggle('hidden', !showLevelBar);
  if (barTitle) document.getElementById('levelPlayTitle').textContent = barTitle;
}

function showLevelsMapSurface() {
  state.inLevelPlay = false;
  state.activeLevelNum = 0;
  state.roundIsWotd = false;
  document.getElementById('activeQuizWrap').classList.add('hidden');
  document.getElementById('levelsMapView').classList.remove('hidden');
  renderLevelsMap();
}

function init() {
  const theme = localStorage.getItem('fs_theme') || 'light';
  document.documentElement.setAttribute('data-theme', theme);
  document.getElementById('themeToggle').textContent = theme === 'dark' ? '☀' : '☾';
  document.getElementById('soundToggle').textContent = state.soundOn ? '🔊' : '🔇';
  document.getElementById('decoyToggle').classList.toggle('off', !state.decoysOn);

  document.querySelectorAll('#diffPills [data-diff]').forEach((b) =>
    b.classList.toggle('active', Number(b.dataset.diff) === state.diffFilter)
  );
  document.getElementById('tiOnlyToggle').classList.toggle('active', state.tiOnly);

  if (hasNative()) {
    state.stats = JSON.parse(window.ScrambleEngine.getStatsJson());
  }

  renderCategoryChips();
  bindEvents();
  initCloudSyncBridge();
  initNotificationBridge();
  updateStreakUi();
  updateVaultStats();
  applyTierModeUi('levels');
  showLevelsMapSurface();

  // Keep 1-hour wall cooldown banner ticking live every 30s
  setInterval(updateWallCooldownUi, 30000);
}

function renderCategoryChips() {
  const cats = getCategoryList();
  const strip = document.getElementById('categoryStrip');
  if (!cats.some((c) => c.id === state.deck)) {
    state.deck = cats[0]?.id || 'animals';
  }

  strip.innerHTML = cats
    .map((c) => {
      const active = c.id === state.deck ? ' active' : '';
      return `<button class="f-chip${active}" data-cat="${esc(c.id)}">${esc(c.ti)}</button>`;
    })
    .join('');

  strip.querySelectorAll('[data-cat]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const nextCat = btn.dataset.cat;
      if (state.deck === nextCat && !state.roundAbandoned) return;
      guardLeaveRound(() => {
        strip.querySelectorAll('[data-cat]').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        state.deck = nextCat;
        startNewRound();
      });
    });
  });
}

function applyTierModeUi(mode) {
  state.tierMode = mode;
  document.querySelectorAll('[data-tmode]').forEach((x) => x.classList.toggle('active', x.dataset.tmode === mode));
  document.getElementById('dailyBanner').classList.toggle('hidden', mode !== 'daily');
  document.getElementById('letterStrip').classList.toggle('hidden', mode !== 'letters');
  document.getElementById('categoryStrip').classList.toggle('hidden', mode !== 'categories');
  document.getElementById('modeOptsBar').classList.toggle('hidden', mode === 'daily' || mode === 'levels');
  if (mode !== 'levels') {
    state.inLevelPlay = false;
    state.activeLevelNum = 0;
    state.roundIsWotd = false;
    showActiveQuizSurface(false);
  }
}

function hasActiveRoundProgress() {
  if (state.activeTab !== 'play') return false;
  if (state.tierMode === 'levels' && !state.inLevelPlay) return false;
  if (state.roundComplete || state.roundAbandoned || !state.roundPuzzles.length) return false;
  const anyAnswered = state.roundResults.some((r) => r !== null);
  const anyUserTile = state.slots.some((s, i) => s !== null && !state.lockedSlots.has(i));
  return Boolean(
    anyAnswered ||
    anyUserTile ||
    state.hintUsedThisWord ||
    state.inlineDefOpen ||
    state.shuffleLeftInRound < 1 ||
    state.skipLeftInRound < 1
  );
}

function discardActiveRound() {
  if (state.roundSnapshot) {
    try {
      state.progress = JSON.parse(state.roundSnapshot.progress);
      state.totalCorrect = state.roundSnapshot.totalCorrect;
      state.levels.xp = state.roundSnapshot.xp;
      persist();
      updateStreakUi();
      updateVaultStats();
    } catch (_) {}
  }
  state.roundSnapshot = null;
  state.roundResults = [];
  state.roundPuzzles = [];
  state.current = null;
  state.done = false;
  state.roundComplete = false;
  state.roundAbandoned = true;
}

function closeLeaveModal() {
  state.pendingLeaveAction = null;
  document.getElementById('leaveModal').classList.add('hidden');
}

function guardLeaveRound(onProceed) {
  if (!hasActiveRoundProgress()) {
    onProceed();
    return;
  }
  state.pendingLeaveAction = () => {
    discardActiveRound();
    onProceed();
  };
  document.getElementById('leaveModal').classList.remove('hidden');
}

function bindEvents() {
  document.getElementById('btnLeaveCancel').addEventListener('click', closeLeaveModal);
  document.getElementById('btnLeaveConfirm').addEventListener('click', () => {
    const fn = state.pendingLeaveAction;
    closeLeaveModal();
    if (typeof fn === 'function') fn();
  });
  document.getElementById('leaveModal').addEventListener('click', (e) => {
    if (e.target === e.currentTarget) closeLeaveModal();
  });

  // Levels map actions
  document.getElementById('btnPlayCurrentLevel').addEventListener('click', () => {
    launchLevel(state.levels.unlocked || 1);
  });
  document.getElementById('btnPlayWotd').addEventListener('click', launchWordOfDayQuiz);
  document.getElementById('btnBackToMap').addEventListener('click', () => {
    guardLeaveRound(() => showLevelsMapSurface());
  });
  document.getElementById('btnSummaryMap').addEventListener('click', () => {
    applyTierModeUi('levels');
    showLevelsMapSurface();
  });

  // Share App & Web URL buttons
  document.getElementById('btnShareScrambleApp')?.addEventListener('click', () => {
    window.LeonShareApp?.('scramble', showToast);
  });
  document.getElementById('btnAboutShareScramble')?.addEventListener('click', () => {
    window.LeonShareApp?.('scramble', showToast);
  });

  // Quick Bell icon -> open Notifications settings in My Words
  document.getElementById('notifQuickBtn').addEventListener('click', () => {
    guardLeaveRound(() => {
      switchTab('vault');
      selectVaultSubTab('notif');
    });
  });

  // Google Sign-In & Social Profile
  const triggerGoogleSignIn = () => {
    if (window.ScrambleEngine && typeof window.ScrambleEngine.cloudSignInGoogle === 'function') {
      window.ScrambleEngine.cloudSignInGoogle();
    } else {
      showToast('Google Sign-In ኣብ Android app ይሰርሕ');
    }
  };
  document.getElementById('btnSocialGoogle').addEventListener('click', triggerGoogleSignIn);
  document.getElementById('btnCloudGoogle').addEventListener('click', triggerGoogleSignIn);

  document.getElementById('btnSaveAlias').addEventListener('click', () => {
    const val = document.getElementById('playerAliasInput').value.trim().slice(0, 28);
    if (!val) {
      showToast('ሽም ኣእቱ');
      return;
    }
    state.playerAlias = val;
    persist();
    renderCloudUi();
    pushToCloudNow();
    showToast('✓ ሽምካ ተዓቂቡ!');
    setTimeout(() => window.ScrambleEngine?.cloudFetchLeaderboard?.(), 900);
  });

  // Social sub-tabs (Leaderboard vs Community Wall)
  document.querySelectorAll('[data-ssub]').forEach((b) =>
    b.addEventListener('click', () => {
      document.querySelectorAll('[data-ssub]').forEach((x) => x.classList.remove('active'));
      b.classList.add('active');
      state.socialSub = b.dataset.ssub;
      document.getElementById('sBoardView').classList.toggle('hidden', state.socialSub !== 'board');
      document.getElementById('sWallView').classList.toggle('hidden', state.socialSub !== 'wall');
      if (state.socialSub === 'board') {
        window.ScrambleEngine?.cloudFetchLeaderboard?.();
      } else {
        updateWallCooldownUi();
        window.ScrambleEngine?.cloudFetchWall?.();
        window.ScrambleEngine?.cloudFetchWallCooldown?.();
      }
    })
  );
  document.getElementById('btnRefreshBoard').addEventListener('click', () => {
    window.ScrambleEngine?.cloudFetchLeaderboard?.();
    showToast('🔄 ዓለማዊ ዝርዝር ይሕደስ ኣሎ…');
  });
  document.getElementById('btnRefreshWall').addEventListener('click', () => {
    window.ScrambleEngine?.cloudFetchWall?.();
    showToast('🔄 መድረኽ ሓሳባት ይሕደስ ኣሎ…');
  });

  document.querySelectorAll('#wallCatPills [data-wcat]').forEach((b) =>
    b.addEventListener('click', () => {
      document.querySelectorAll('#wallCatPills [data-wcat]').forEach((x) => x.classList.remove('active'));
      b.classList.add('active');
      state.wallCategory = b.dataset.wcat;
    })
  );

  document.getElementById('btnSendWallPost').addEventListener('click', () => {
    if (getWallLockRemainingMs() > 0) {
      updateWallCooldownUi();
      showToast('⏳ ኣብ 1 ሰዓት ሓንሳብ ጥራይ ክትጽሕፍ ትኽእል');
      return;
    }
    const msg = document.getElementById('wallMsgInput').value.trim();
    if (msg.length < 5) {
      showToast('ብውሑዱ 5 ፊደላት ዘለዎ መልእኽቲ ጽሓፍ');
      return;
    }
    const name = getEffectiveDisplayName();
    document.getElementById('btnSendWallPost').disabled = true;
    window.ScrambleEngine?.cloudSubmitWallPost?.(name, msg, state.wallCategory, state.levels.unlocked || 1);
  });

  // Notification Settings events
  document.getElementById('notifFreqSelect').addEventListener('change', () => {
    const freq = document.getElementById('notifFreqSelect').value;
    document.getElementById('notifTimeWrap').classList.toggle('hidden', freq === 'never');
  });
  document.getElementById('btnSaveNotif').addEventListener('click', () => {
    const freq = document.getElementById('notifFreqSelect').value;
    const timeVal = document.getElementById('notifTimeInput').value || '09:00';
    const [hStr, mStr] = timeVal.split(':');
    const h = Number(hStr || 9);
    const m = Number(mStr || 0);
    if (window.ScrambleEngine && typeof window.ScrambleEngine.notifSaveSettings === 'function') {
      const updated = JSON.parse(window.ScrambleEngine.notifSaveSettings(freq, h, m));
      renderNotifSettingsUi(updated);
      showToast(freq === 'never' ? '🔕 መዘኻኸሪ ተዓጽዩ (Never)' : `🔔 መዘኻኸሪ ተዓቂቡ (${timeVal})`);
    }
  });
  document.getElementById('btnTestNotif').addEventListener('click', () => {
    if (window.ScrambleEngine && typeof window.ScrambleEngine.notifTestNow === 'function') {
      const ok = window.ScrambleEngine.notifTestNow();
      if (ok) showToast('🔔 ናይ ሎሚ ቃል መዘኻኸሪ ተላኢኹ!');
    }
  });
  document.getElementById('btnNotifPlayWotd').addEventListener('click', launchWordOfDayQuiz);

  // Firebase Cloud Sync & Email Account events
  const openAuthModal = () => {
    document.getElementById('cloudEmailInput').value = '';
    document.getElementById('cloudPassInput').value = '';
    document.getElementById('cloudAuthErr').classList.add('hidden');
    setCloudAuthMode('signUp');
    document.getElementById('cloudAuthModal').classList.remove('hidden');
  };
  document.getElementById('btnCloudOpenAuth').addEventListener('click', openAuthModal);
  document.getElementById('btnCloudSyncNow').addEventListener('click', () => {
    pushToCloudNow();
    showToast('☁️ ናብ ክላውድ ይዕቀብ ኣሎ…');
  });
  document.getElementById('btnCloudSyncNow2').addEventListener('click', () => {
    pushToCloudNow();
    showToast('☁️ ናብ ክላውድ ይዕቀብ ኣሎ…');
  });
  document.getElementById('btnCloudSignOut').addEventListener('click', () => {
    window.ScrambleEngine?.cloudSignOut?.();
  });
  document.getElementById('tabAuthSignUp').addEventListener('click', () => setCloudAuthMode('signUp'));
  document.getElementById('tabAuthSignIn').addEventListener('click', () => setCloudAuthMode('signIn'));
  document.getElementById('btnCloudAuthCancel').addEventListener('click', () => {
    document.getElementById('cloudAuthModal').classList.add('hidden');
  });
  document.getElementById('cloudAuthModal').addEventListener('click', (e) => {
    if (e.target === e.currentTarget) document.getElementById('cloudAuthModal').classList.add('hidden');
  });
  document.getElementById('btnCloudAuthSubmit').addEventListener('click', () => {
    const email = document.getElementById('cloudEmailInput').value.trim();
    const pass = document.getElementById('cloudPassInput').value;
    const errEl = document.getElementById('cloudAuthErr');
    if (!email || pass.length < 6) {
      errEl.textContent = 'ቅኑዕ ኢመይልን ካብ 6 ፊደል ንላዕሊ መሕለፊ ቃልን ኣእቱ።';
      errEl.classList.remove('hidden');
      return;
    }
    errEl.classList.add('hidden');
    document.getElementById('btnCloudAuthSubmit').disabled = true;
    if (state.cloudAuthMode === 'signUp') {
      window.ScrambleEngine?.cloudSignUpEmail?.(email, pass);
    } else {
      window.ScrambleEngine?.cloudSignInEmail?.(email, pass);
    }
  });

  // Offline Backup & Restore
  document.getElementById('btnExportBackup').addEventListener('click', exportBackupCode);
  document.getElementById('btnOpenRestore').addEventListener('click', () => {
    document.getElementById('restoreCodeInput').value = '';
    document.getElementById('restoreModal').classList.remove('hidden');
  });
  document.getElementById('btnRestoreCancel').addEventListener('click', () => {
    document.getElementById('restoreModal').classList.add('hidden');
  });
  document.getElementById('restoreModal').addEventListener('click', (e) => {
    if (e.target === e.currentTarget) document.getElementById('restoreModal').classList.add('hidden');
  });
  document.getElementById('btnRestoreApply').addEventListener('click', () => {
    const code = document.getElementById('restoreCodeInput').value.trim();
    if (applyRestoreCode(code)) {
      document.getElementById('restoreModal').classList.add('hidden');
    }
  });

  document.querySelectorAll('[data-tab]').forEach((b) =>
    b.addEventListener('click', () => {
      const targetTab = b.dataset.tab;
      if (targetTab === state.activeTab) return;
      if (state.activeTab === 'play') {
        guardLeaveRound(() => switchTab(targetTab));
      } else {
        switchTab(targetTab);
      }
    })
  );
  document.getElementById('brandHome').addEventListener('click', () => {
    if (state.activeTab === 'play') {
      guardLeaveRound(() => {
        applyTierModeUi('levels');
        showLevelsMapSurface();
      });
    } else {
      switchTab('play');
    }
  });

  document.getElementById('themeToggle').addEventListener('click', () => {
    const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    localStorage.setItem('fs_theme', next);
    document.getElementById('themeToggle').textContent = next === 'dark' ? '☀' : '☾';
  });

  document.getElementById('soundToggle').addEventListener('click', () => {
    state.soundOn = !state.soundOn;
    localStorage.setItem('fs_sound', state.soundOn ? '1' : '0');
    document.getElementById('soundToggle').textContent = state.soundOn ? '🔊' : '🔇';
  });

  document.getElementById('decoyToggle').addEventListener('click', () => {
    state.decoysOn = !state.decoysOn;
    localStorage.setItem('fs_decoys', state.decoysOn ? '1' : '0');
    document.getElementById('decoyToggle').classList.toggle('off', !state.decoysOn);
    showToast(state.decoysOn ? '🎯 ኣታለልቲ ፊደላት ተኸፊቶም (+2)' : 'ኣታለልቲ ፊደላት ተዓጽዮም');
    if (!state.roundComplete && state.current && !state.done) {
      setupWordBoard(state.current);
    }
  });

  document.querySelectorAll('[data-tmode]').forEach((b) =>
    b.addEventListener('click', () => {
      const mode = b.dataset.tmode;
      if (state.tierMode === mode && !state.roundAbandoned && (mode !== 'levels' || !state.inLevelPlay)) return;
      guardLeaveRound(() => {
        applyTierModeUi(mode);
        if (mode === 'levels') showLevelsMapSurface();
        else if (mode === 'daily') startDailyMode();
        else startNewRound();
      });
    })
  );

  document.querySelectorAll('#letterStrip [data-len]').forEach((b) =>
    b.addEventListener('click', () => {
      const nextLen = Number(b.dataset.len);
      if (state.lenFilter === nextLen && !state.roundAbandoned) return;
      guardLeaveRound(() => {
        document.querySelectorAll('#letterStrip [data-len]').forEach((x) => x.classList.remove('active'));
        b.classList.add('active');
        state.lenFilter = nextLen;
        startNewRound();
      });
    })
  );

  document.querySelectorAll('#diffPills [data-diff]').forEach((b) =>
    b.addEventListener('click', () => {
      const nextDiff = Number(b.dataset.diff);
      if (state.diffFilter === nextDiff && !state.roundAbandoned) return;
      guardLeaveRound(() => {
        document.querySelectorAll('#diffPills [data-diff]').forEach((x) => x.classList.remove('active'));
        b.classList.add('active');
        state.diffFilter = nextDiff;
        localStorage.setItem('fs_diff', String(nextDiff));
        startNewRound();
      });
    })
  );

  document.getElementById('tiOnlyToggle').addEventListener('click', (e) => {
    const btn = e.currentTarget;
    guardLeaveRound(() => {
      state.tiOnly = !state.tiOnly;
      localStorage.setItem('fs_ti_only', state.tiOnly ? '1' : '0');
      btn.classList.toggle('active', state.tiOnly);
      showToast(state.tiOnly ? 'ብትርጉም ትግርኛ ጥራይ ጸወታ ተኸፊቱ' : 'እንግሊዝ → ትግርኛ ጸወታ ተመሊሱ');
      startNewRound();
    });
  });

  document.getElementById('btnHint').addEventListener('click', useRandomHint);
  document.getElementById('btnDefHelp').addEventListener('click', toggleInlineDefHelp);
  document.getElementById('btnShuffle').addEventListener('click', reshuffleTray);
  document.getElementById('btnClear').addEventListener('click', clearUnlockedSlots);
  document.getElementById('btnSkip').addEventListener('click', skipPuzzle);
  document.getElementById('btnNextWord').addEventListener('click', advanceRound);
  document.getElementById('btnPlayNextRound').addEventListener('click', () => {
    if (state.roundIsWotd) {
      applyTierModeUi('levels');
      showLevelsMapSurface();
    } else if (state.activeLevelNum > 0) {
      const nextLv = Math.min(500, state.levels.unlocked || 1);
      launchLevel(nextLv);
    } else if (state.tierMode === 'daily') {
      applyTierModeUi('levels');
      showLevelsMapSurface();
    } else {
      startNewRound();
    }
  });
  document.getElementById('btnShareDaily').addEventListener('click', shareDailyResult);

  document.getElementById('btnDefWord').addEventListener('click', () => {
    if (!state.current) return;
    state.inlineDefOpen = !state.inlineDefOpen;
    renderInlineDefBox();
  });
  document.getElementById('btnSaveWord').addEventListener('click', (e) => {
    if (!state.current) return;
    toggleSave(state.current);
    e.currentTarget.textContent = isSaved(state.current.word) ? '★ ዕቁብ' : '☆ ዓቅብ';
  });
  document.getElementById('btnShareWord').addEventListener('click', () => {
    if (!state.current) return;
    const p = state.current;
    const scrambled = shuffle(Array.from(p.word)).join(' · ');
    shareText(
      'ቃል ህነጽ',
      `🧩 ነዞም ፊደላት ኣወሃሂድካ ቃል ህነጽ!\n${p.prompt}\nፊደላት: [ ${scrambled} ]\n\n— ቃል ህነጽ`
    );
  });

  document.querySelectorAll('[data-vsub]').forEach((b) =>
    b.addEventListener('click', () => selectVaultSubTab(b.dataset.vsub))
  );

  document.getElementById('btnDrillMissed').addEventListener('click', () => {
    const due = getDueRevisionRecords();
    if (!due.length) {
      showToast('⏳ ድሕሪ 15 ደቒቕ (ወይ 2 ዙር) ንክለሳ ይኽፈት');
      return;
    }
    const items = shuffle(due)
      .slice(0, ROUND_SIZE)
      .map((r) => ({
        id: 0,
        word: r.word,
        prompt: r.prompt,
        badge: r.badge || '🧩 ቃል ህነጽ',
        deck: r.deck || '',
        flen: r.flen || Array.from(r.word).length,
        detail: r.detail || '',
        pos: r.pos || '',
        _isReview: true,
      }));
    state.roundAbandoned = false;
    applyTierModeUi('letters');
    switchTab('play');
    startNewRound(items);
  });

  const defSearchInput = document.getElementById('defSearchInput');
  const defSearchClear = document.getElementById('defSearchClear');
  let defSearchTimer = null;
  defSearchInput.addEventListener('input', () => {
    const q = defSearchInput.value.trim();
    defSearchClear.classList.toggle('hidden', !q);
    clearTimeout(defSearchTimer);
    defSearchTimer = setTimeout(() => renderDefSearchResults(q), 140);
  });
  defSearchClear.addEventListener('click', () => {
    defSearchInput.value = '';
    defSearchClear.classList.add('hidden');
    renderDefSearchResults('');
  });

  window.__scrambleHandleBack = () => {
    if (!document.getElementById('cloudAuthModal').classList.contains('hidden')) {
      document.getElementById('cloudAuthModal').classList.add('hidden');
      return true;
    }
    if (!document.getElementById('restoreModal').classList.contains('hidden')) {
      document.getElementById('restoreModal').classList.add('hidden');
      return true;
    }
    if (!document.getElementById('leaveModal').classList.contains('hidden')) {
      closeLeaveModal();
      return true;
    }
    if (state.activeTab !== 'play') {
      switchTab('play');
      return true;
    }
    if (state.tierMode === 'levels' && state.inLevelPlay) {
      guardLeaveRound(() => showLevelsMapSurface());
      return true;
    }
    if (hasActiveRoundProgress()) {
      guardLeaveRound(() => {
        window.ScrambleEngine?.exitApp?.();
      });
      return true;
    }
    return false;
  };
}

function selectVaultSubTab(v) {
  document.querySelectorAll('[data-vsub]').forEach((x) => x.classList.toggle('active', x.dataset.vsub === v));
  document.getElementById('vMissedView').classList.toggle('hidden', v !== 'missed');
  document.getElementById('vMasteredView').classList.toggle('hidden', v !== 'mastered');
  document.getElementById('vCatsView').classList.toggle('hidden', v !== 'cats');
  document.getElementById('vSavedView').classList.toggle('hidden', v !== 'saved');
  document.getElementById('vNotifView').classList.toggle('hidden', v !== 'notif');
  document.getElementById('vAboutView').classList.toggle('hidden', v !== 'about');
  if (v === 'missed') renderVaultList('missed');
  if (v === 'mastered') renderVaultList('mastered');
  if (v === 'cats') renderCategoryMastery();
  if (v === 'saved') renderVaultList('saved');
  if (v === 'notif' && window.ScrambleEngine?.notifGetSettingsJson) {
    try { renderNotifSettingsUi(JSON.parse(window.ScrambleEngine.notifGetSettingsJson())); } catch (_) {}
  }
}

function switchTab(tab) {
  state.activeTab = tab;
  document.querySelectorAll('.tab-panel').forEach((p) => p.classList.remove('active'));
  document.getElementById(`tab-${tab}`).classList.add('active');
  document.querySelectorAll('[data-tab]').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  document.getElementById('mainContent').scrollTop = 0;

  if (tab === 'play') {
    if (state.tierMode === 'levels' && (!state.inLevelPlay || state.roundAbandoned)) {
      showLevelsMapSurface();
    } else if (state.roundAbandoned) {
      if (state.tierMode === 'daily') startDailyMode();
      else startNewRound();
    }
  }
  if (tab === 'social') {
    renderCloudUi();
    updateWallCooldownUi();
    window.ScrambleEngine?.cloudFetchLeaderboard?.();
    if (state.socialSub === 'wall') {
      window.ScrambleEngine?.cloudFetchWall?.();
      window.ScrambleEngine?.cloudFetchWallCooldown?.();
    }
  }
  if (tab === 'def') {
    if (!state.defInspect && state.current) {
      state.defInspect = resolveFullPuzzle(state.current);
    }
    renderDefTab();
  }
  if (tab === 'vault') {
    updateVaultStats();
    renderVaultList('missed');
    renderVaultList('mastered');
    renderCategoryMastery();
    renderVaultList('saved');
  }
}

function resolveFullPuzzle(p) {
  if (!p) return null;
  if (p.detail && p.pos) return p;
  if (p.word && window.ScrambleEngine && typeof window.ScrambleEngine.getByWordJson === 'function') {
    try {
      const full = JSON.parse(window.ScrambleEngine.getByWordJson(p.word));
      if (full && full.word) return { ...p, ...full };
    } catch (_) {}
  }
  return p;
}

function isActiveUnsolvedWord(word) {
  return Boolean(!state.done && !state.roundComplete && state.current && word && word === state.current.word);
}

function openDefinitionFor(puzzle) {
  state.defInspect = resolveFullPuzzle(puzzle);
  switchTab('def');
}

function formatTekieDefHtml(p, masked) {
  const raw = String(p.detail || '').trim();
  const w = String(p.word || '');
  if (!raw) {
    return masked
      ? `<span class="def-src-note">ነዚ ቃል ተወሳኺ መግለጺ የብሉን — ዓይነት ቃልን ምድብን ከም ሓገዝ ተጠቐም።</span>`
      : `<span class="def-src-note">ተወሳኺ መግለጺ ኣይተረኽበን።</span>`;
  }
  const authorHtml = ` <span class="def-author">- ተክአ ተስፋይ</span>`;
  if (masked && w) {
    const blocks = '⬜'.repeat(Array.from(w).length);
    const parts = raw.split(w);
    const stripped = parts.join('').replace(/[ ።፤፣፡.,;:\-()0-9]+/g, '');
    if (stripped.length < 2) {
      const posTxt = p.pos ? ` (${esc(p.pos)})` : '';
      return `ነዚ ቃል ብዘይ መልሱ ተወሳኺ መግለጺ የብሉን — ዓይነት ቃል${posTxt} እና ምድብ (${esc(p.badge || '')}) ከም ሓገዝ ተጠቐም። ምስ መለስካ ሙሉእ ትርጉም ክረአ እዩ።`;
    }
    const body = parts.map((seg) => esc(seg)).join(`<span class="def-mask">${blocks}</span>`);
    return `"${body}"${authorHtml}`;
  }
  if (w) {
    const parts = raw.split(w);
    if (parts.length > 1) {
      const body = parts.map((seg) => esc(seg)).join(`<mark class="def-hl">${esc(w)}</mark>`);
      return `"${body}"${authorHtml}`;
    }
  }
  return `"${esc(raw)}"${authorHtml}`;
}

function renderDefTab() {
  const card = document.getElementById('defFocusCard');
  const p = resolveFullPuzzle(state.defInspect || state.current);
  if (!p) {
    card.innerHTML = `<p>ትርጉም ንምርኣይ ጸወታ ጀምር ወይ ኣብ ታሕቲ ቃል ድለ።</p>`;
  } else {
    state.defInspect = p;
    const masked = isActiveUnsolvedWord(p.word);
    const flen = p.flen || Array.from(p.word).length;
    const headTiHtml = masked
      ? `<div class="def-head-ti masked">${'⬜ '.repeat(flen).trim()}</div>`
      : `<div class="def-head-ti">${esc(p.word)}</div>`;
    const hintPillHtml = masked
      ? `<span class="def-hint-pill">🔒 ሓገዝ ትርጉም · መልሲ ተሓቢኡ</span>`
      : '';
    const posPillHtml = p.pos ? `<span class="pos-pill">${esc(p.pos)}</span>` : '';
    const defHtml = formatTekieDefHtml(p, masked);
    const saveBtnHtml = masked
      ? ''
      : `<button class="ctrl-btn" id="btnDefSave">${isSaved(p.word) ? '★ ዕቁብ' : '☆ ዓቅብ'}</button>`;

    card.innerHTML = `
      <div class="def-meta-row">
        <span class="deck-badge">${esc(p.badge || '🧩 ቃል ህነጽ')}</span>
        ${posPillHtml}
        ${hintPillHtml}
      </div>
      <div class="def-head-en">${esc(p.prompt)}</div>
      ${headTiHtml}
      <div class="def-body">${defHtml}</div>
      <div id="defLeonAiReply" class="leon-ai-reply hidden"></div>
      <div class="def-actions">
        ${saveBtnHtml}
        ${masked ? '' : `<button class="ctrl-btn" id="btnDefLeonAi" type="button">✨ LEON AI</button>`}
        <button class="btn-primary flex1" id="btnDefBackPlay">← ናብ ጸወታ ተመለስ</button>
      </div>`;

    document.getElementById('btnDefBackPlay').addEventListener('click', () => switchTab('play'));
    const aiBtn = document.getElementById('btnDefLeonAi');
    if (aiBtn) {
      aiBtn.addEventListener('click', async () => {
        const replyEl = document.getElementById('defLeonAiReply');
        if (!window.LeonAiClient) return;
        aiBtn.disabled = true;
        replyEl.textContent = '✨ LEON AI ይሓስብ ኣሎ…';
        replyEl.classList.remove('hidden');
        try {
          const res = await window.LeonAiClient.ask({
            domain: 'leon_general',
            language: 'bi',
            prompt: `Give a short natural Eritrean Tigrigna example sentence using the word "${p.word}" (${p.prompt}) and translate it into English.`,
          });
          replyEl.textContent = res.reply || 'መልሲ ኣይተረኽበን።';
        } catch (err) {
          replyEl.textContent = '☁️ LEON AI ንምጥቃም ኢንተርነት የድሊ።';
        } finally {
          aiBtn.disabled = false;
        }
      });
    }
    const svBtn = document.getElementById('btnDefSave');
    if (svBtn) {
      svBtn.addEventListener('click', () => {
        toggleSave(p);
        svBtn.textContent = isSaved(p.word) ? '★ ዕቁብ' : '☆ ዓቅብ';
      });
    }
  }

  const roundBox = document.getElementById('defRoundBox');
  const chipsEl = document.getElementById('defRoundChips');
  const shown = [];
  state.roundPuzzles.forEach((rp, idx) => {
    const isAnswered = state.roundResults[idx] !== null;
    const isCurr = !state.roundComplete && idx === state.roundIdx;
    if (isAnswered || isCurr) shown.push({ rp, isAnswered, isCurr });
  });

  if (shown.length) {
    roundBox.classList.remove('hidden');
    chipsEl.innerHTML = shown
      .map(({ rp, isAnswered }, i) => {
        const active = p && p.word === rp.word ? ' active' : '';
        const label = isAnswered ? `${rp.prompt} · ${rp.word}` : `🧩 ${rp.prompt} (ህሉው)`;
        return `<button class="f-chip${active}" data-dchip="${i}">${esc(label)}</button>`;
      })
      .join('');
    chipsEl.querySelectorAll('[data-dchip]').forEach((b) => {
      b.addEventListener('click', () => {
        const item = shown[Number(b.dataset.dchip)];
        if (!item) return;
        state.defInspect = resolveFullPuzzle(item.rp);
        renderDefTab();
      });
    });
  } else {
    roundBox.classList.add('hidden');
  }

  const q = document.getElementById('defSearchInput').value.trim();
  renderDefSearchResults(q);
}

function renderDefSearchResults(query) {
  const out = document.getElementById('defSearchResults');
  if (!query || !window.ScrambleEngine?.searchPuzzlesJson) {
    out.innerHTML = '';
    return;
  }
  let hits = [];
  try {
    hits = JSON.parse(window.ScrambleEngine.searchPuzzlesJson(query, 25));
  } catch (_) {}
  if (!hits.length) {
    out.innerHTML = `<div class="about-card"><p>ዝተረኽበ ቃል የለን።</p></div>`;
    return;
  }
  out.innerHTML = hits
    .map((h, i) => {
      const masked = isActiveUnsolvedWord(h.word);
      const tiDisp = masked ? '⬜'.repeat(Array.from(h.word).length) : h.word;
      const snippet = formatTekieDefHtml(h, masked);
      return `
        <div class="w-card">
          <div class="w-head">
            <div>
              <div class="w-pr">${esc(h.prompt)}${h.pos ? ` <span class="pos-pill">${esc(h.pos)}</span>` : ''}</div>
              <div class="w-ti">${esc(tiDisp)}</div>
              <div class="w-det">${snippet}</div>
            </div>
            <button class="ctrl-btn" data-dhit="${i}">📖</button>
          </div>
        </div>`;
    })
    .join('');
  out.querySelectorAll('[data-dhit]').forEach((b) => {
    b.addEventListener('click', () => {
      const h = hits[Number(b.dataset.dhit)];
      if (!h) return;
      state.defInspect = h;
      renderDefTab();
      document.getElementById('mainContent').scrollTop = 0;
    });
  });
}

function fetchDueRevisionPuzzles(maxCount) {
  if (maxCount <= 0) return [];
  const due = getDueRevisionRecords().slice(0, maxCount);
  return due.map((r) => resolveFullPuzzle({
    id: 0,
    word: r.word,
    prompt: r.prompt,
    badge: r.badge || '🧩 ቃል ህነጽ',
    deck: r.deck || '',
    flen: r.flen || Array.from(r.word).length,
    detail: r.detail || '',
    pos: r.pos || '',
    _isReview: true,
  }));
}

function fetchRoundPuzzles() {
  if (!hasNative()) return [];
  const activeDeck = state.tierMode === 'categories' ? state.deck : 'all';
  const activeLen = state.tierMode === 'letters' ? state.lenFilter : 0;
  const tiFlag = state.tiOnly ? 1 : 0;

  const dueRev = state.tiOnly ? [] : fetchDueRevisionPuzzles(2);
  const dueWords = new Set(dueRev.map((x) => x.word));
  const cooldownWords = getCooldownWordSet();
  const needFresh = Math.max(0, ROUND_SIZE - dueRev.length);
  const exclIds = new Set(state.seenRecent.slice(-80));

  let fresh = [];
  if (needFresh > 0) {
    const fetchCount = Math.min(20, needFresh + 8);
    let rawBatch = [];
    if (typeof window.ScrambleEngine.nextRoundFilteredJson === 'function') {
      rawBatch = JSON.parse(
        window.ScrambleEngine.nextRoundFilteredJson(activeDeck, activeLen, state.diffFilter, tiFlag, fetchCount, [...exclIds].join(','))
      );
    } else if (typeof window.ScrambleEngine.nextRoundJson === 'function') {
      rawBatch = JSON.parse(window.ScrambleEngine.nextRoundJson(activeDeck, activeLen, fetchCount, [...exclIds].join(',')));
    }
    const pickedWords = new Set(dueWords);
    for (const p of rawBatch) {
      if (!p || !p.word || pickedWords.has(p.word) || cooldownWords.has(p.word)) continue;
      pickedWords.add(p.word);
      fresh.push(p);
      if (fresh.length >= needFresh) break;
    }
    if (fresh.length < needFresh) {
      for (const p of rawBatch) {
        if (!p || !p.word || pickedWords.has(p.word)) continue;
        pickedWords.add(p.word);
        fresh.push(p);
        if (fresh.length >= needFresh) break;
      }
    }
  }
  return shuffle([...dueRev, ...fresh]).slice(0, ROUND_SIZE);
}

function startDailyMode() {
  updateStreakUi();
  const today = getDateKeyOffset(0);
  const doneRec = state.daily?.completed?.[today];
  if (doneRec && Array.isArray(doneRec.pairs) && doneRec.pairs.length) {
    state.roundIsDaily = true;
    state.activeLevelNum = 0;
    state.roundIsWotd = false;
    state.roundComplete = true;
    state.roundAbandoned = false;
    state.roundSnapshot = null;
    state.roundPuzzles = doneRec.pairs.map((x) => resolveFullPuzzle(x));
    state.roundResults = doneRec.pairs.map((x) => (x.ok ? 'win' : 'lose'));
    renderSummaryView(true, doneRec, false);
    return;
  }
  if (!hasNative() || typeof window.ScrambleEngine.dailyRoundJson !== 'function') {
    startNewRound();
    return;
  }
  const dailyPuzzles = JSON.parse(window.ScrambleEngine.dailyRoundJson(today));
  if (!dailyPuzzles.length) {
    startNewRound();
    return;
  }
  startNewRound(dailyPuzzles, true, 0, false);
}

function startNewRound(customList = null, isDaily = false, levelNum = 0, isWotd = false) {
  const puzzles = customList && customList.length ? customList.slice(0, ROUND_SIZE) : fetchRoundPuzzles();
  if (!puzzles.length) return;

  state.roundSnapshot = {
    progress: JSON.stringify(state.progress),
    totalCorrect: state.totalCorrect,
    xp: state.levels.xp || 0,
  };
  state.roundAbandoned = false;
  state.roundIsDaily = Boolean(isDaily);
  state.activeLevelNum = Number(levelNum || 0);
  state.roundIsWotd = Boolean(isWotd);
  state.roundPuzzles = puzzles;
  state.roundResults = new Array(puzzles.length).fill(null);
  state.roundIdx = 0;
  state.roundComplete = false;
  state.skipLeftInRound = 1;
  state.shuffleLeftInRound = 1;

  for (const p of puzzles) {
    if (p.id) state.seenRecent.push(p.id);
  }

  document.getElementById('roundSummaryCard').classList.add('hidden');
  document.getElementById('gameBoardWrap').classList.remove('hidden');

  renderProgressBar();
  setupWordBoard(state.roundPuzzles[0]);
}

function isPureTigrignaActive() {
  return Boolean(state.tiOnly && !state.roundIsDaily && state.activeLevelNum === 0 && !state.roundIsWotd);
}

function updateActionButtons() {
  const btnHint = document.getElementById('btnHint');
  const btnDefHelp = document.getElementById('btnDefHelp');
  const helpRow = document.getElementById('helpRow');
  const btnShuffle = document.getElementById('btnShuffle');
  const btnSkip = document.getElementById('btnSkip');

  const hasHintableSlot = !state.done && !state.hintUsedThisWord && state.targetChars.some((ch, i) => {
    if (state.lockedSlots.has(i)) return false;
    const tIdx = state.slots[i];
    return tIdx === null || state.tiles[tIdx].ch !== ch;
  });

  btnHint.textContent = `💡 ፍንጪ (${state.hintUsedThisWord ? 0 : 1})`;
  btnHint.disabled = !hasHintableSlot;

  const hideDefBtn = isPureTigrignaActive();
  btnDefHelp.classList.toggle('hidden', hideDefBtn);
  helpRow.classList.toggle('controls-1', hideDefBtn);
  helpRow.classList.toggle('controls-2', !hideDefBtn);
  btnDefHelp.textContent = state.inlineDefOpen ? '📖 ትርጉም ✓' : '📖 ትርጉም';
  btnDefHelp.classList.toggle('active', state.inlineDefOpen);
  btnDefHelp.disabled = state.done;

  btnShuffle.textContent = `🔀 ሓውስ (${state.shuffleLeftInRound})`;
  btnShuffle.disabled = state.done || state.shuffleLeftInRound <= 0;

  btnSkip.textContent = `⏭ ሕለፍ (${state.skipLeftInRound})`;
  btnSkip.disabled = state.done || state.skipLeftInRound <= 0;
}

function renderInlineDefBox() {
  const box = document.getElementById('inlineDefBox');
  if (!state.inlineDefOpen || !state.current || isPureTigrignaActive()) {
    box.classList.add('hidden');
    return;
  }
  const p = resolveFullPuzzle(state.current);
  state.current = p;
  const masked = !state.done;
  const posHtml = p.pos ? `<span class="pos-pill">${esc(p.pos)}</span>` : '';
  const bodyHtml = formatTekieDefHtml(p, masked);
  box.innerHTML = `
    <div class="inline-def-head">
      <span>📖 ትርጉም</span>
      ${posHtml}
    </div>
    <div>${bodyHtml}</div>`;
  box.classList.remove('hidden');
}

function toggleInlineDefHelp() {
  if (!state.current || state.done || isPureTigrignaActive()) return;
  state.inlineDefOpen = !state.inlineDefOpen;
  playTone(460, 0.06, 'sine', 0.06);
  triggerHaptic('tap');
  updateActionButtons();
  renderInlineDefBox();
}

function renderProgressBar() {
  const total = state.roundPuzzles.length || ROUND_SIZE;
  const wins = state.roundResults.filter((r) => r === 'win').length;
  const stepNum = state.roundComplete ? total : Math.min(total, state.roundIdx + 1);

  document.getElementById('roundStepLbl').textContent = state.roundComplete
    ? `ዙር ተዛዚሙ (${total}/${total})`
    : `ቃል ${stepNum} ካብ ${total}`;
  document.getElementById('roundScoreLbl').textContent = `ነጥቢ: ${wins} / ${total}`;

  const bar = document.getElementById('progress5Col');
  bar.style.gridTemplateColumns = `repeat(${total}, 1fr)`;
  let html = '';
  for (let i = 0; i < total; i++) {
    const res = state.roundResults[i];
    if (res === 'win') {
      html += `<div class="pcol win" aria-label="Word ${i + 1} correct">✓</div>`;
    } else if (res === 'lose') {
      html += `<div class="pcol lose" aria-label="Word ${i + 1} wrong">✕</div>`;
    } else if (!state.roundComplete && i === state.roundIdx) {
      html += `<div class="pcol active" aria-label="Word ${i + 1} current">${i + 1}</div>`;
    } else {
      html += `<div class="pcol" aria-label="Word ${i + 1} pending">${i + 1}</div>`;
    }
  }
  bar.innerHTML = html;
}

function findNextEmptySlot(startFrom = 0) {
  const n = state.slots.length;
  for (let offset = 0; offset < n; offset++) {
    const idx = (startFrom + offset) % n;
    if (!state.lockedSlots.has(idx) && state.slots[idx] === null) return idx;
  }
  return -1;
}

function revealSlotAt(slotPos) {
  const needed = state.targetChars[slotPos];
  if (needed === undefined) return false;

  if (state.slots[slotPos] !== null) {
    const oldIdx = state.slots[slotPos];
    state.tiles[oldIdx].used = false;
    state.slots[slotPos] = null;
  }

  let tileIdx = state.tiles.findIndex((t) => !t.used && t.ch === needed);

  if (tileIdx === -1) {
    for (let i = 0; i < state.slots.length; i++) {
      if (i === slotPos || state.lockedSlots.has(i)) continue;
      const idx = state.slots[i];
      if (idx !== null && state.tiles[idx].ch === needed) {
        state.slots[i] = null;
        state.tiles[idx].used = false;
        tileIdx = idx;
        break;
      }
    }
  }

  if (tileIdx === -1) return false;
  state.tiles[tileIdx].used = true;
  state.slots[slotPos] = tileIdx;
  state.lockedSlots.add(slotPos);
  return true;
}

function renderStagePrompt() {
  const p = state.current;
  if (!p) return;
  const lblEl = document.getElementById('pPromptLabel');
  const txtEl = document.getElementById('pPromptText');
  if (isPureTigrignaActive()) {
    const posTag = p.pos ? ` · ${p.pos}` : '';
    lblEl.textContent = `በዚ ትርጉም ቃል ህነጽ${posTag}`;
    txtEl.classList.add('ti-mode');
    txtEl.innerHTML = formatTekieDefHtml(p, !state.done);
  } else {
    lblEl.textContent = 'ነዚ ቃል ብትግርኛ ህነጾ';
    txtEl.classList.remove('ti-mode');
    txtEl.textContent = p.prompt;
  }
}

function setupWordBoard(p) {
  p = resolveFullPuzzle(p);
  state.current = p;
  state.defInspect = p;
  state.targetChars = Array.from(p.word);
  state.slots = new Array(state.targetChars.length).fill(null);
  state.lockedSlots = new Set();
  state.hintUsedThisWord = false;
  state.inlineDefOpen = false;
  state.done = false;
  state.wasWrongOrSkipped = false;
  state.badFlash = false;

  const decoys = [];
  if (state.decoysOn) {
    let guard = 0;
    while (decoys.length < 2 && guard < 40) {
      guard++;
      const pick = DECOY_POOL[Math.floor(Math.random() * DECOY_POOL.length)];
      if (!state.targetChars.includes(pick) && !decoys.includes(pick)) decoys.push(pick);
    }
  }
  let combined = shuffle([...state.targetChars, ...decoys]);
  if (!state.decoysOn && combined.join('') === p.word && combined.length > 1) {
    [combined[0], combined[1]] = [combined[1], combined[0]];
  }
  state.tiles = combined.map((ch, i) => ({ id: i, ch, used: false }));

  const autoHintCount = state.targetChars.length >= 5 ? 2 : 0;
  if (autoHintCount > 0) {
    const positions = shuffle([...Array(state.targetChars.length).keys()]).slice(0, autoHintCount);
    for (const pos of positions) revealSlotAt(pos);
  }
  state.cursorSlot = findNextEmptySlot(0);

  document.getElementById('pBadge').textContent = p.badge || '🧩 ቃል ህነጽ';
  const rec = state.progress[p.word];
  const revPill = document.getElementById('pReviewBadge');
  if (p._isReview || (rec && rec.everWrong && !rec.mastered)) {
    const st = rec ? rec.streak || 0 : 0;
    revPill.textContent = `🔁 ክለሳ (${st}/2)`;
    revPill.classList.remove('hidden');
  } else {
    revPill.classList.add('hidden');
  }

  document.getElementById('pDecoyState').textContent = state.decoysOn
    ? `${state.targetChars.length} ፊደል + 2`
    : `${state.targetChars.length} ፊደል`;

  renderStagePrompt();

  const hintNote = document.getElementById('autoHintNote');
  if (autoHintCount > 0) {
    hintNote.textContent = '💡 2 ፍንጪ ፊደላት ብሃንደበት ተዋሂቦም';
    hintNote.classList.remove('hidden');
  } else {
    hintNote.classList.add('hidden');
  }

  document.getElementById('inlineDefBox').classList.add('hidden');
  document.getElementById('statusLine').classList.add('hidden');
  document.getElementById('revealCard').classList.add('hidden');
  document.getElementById('playControls').classList.remove('hidden');

  updateActionButtons();
  renderBoard();
}

function renderBoard() {
  const slotsEl = document.getElementById('answerSlots');
  const len = state.targetChars.length;
  const smallCls = len >= 6 ? ' len6' : '';
  let html = '';
  for (let i = 0; i < len; i++) {
    const tIdx = state.slots[i];
    const ch = tIdx !== null ? state.tiles[tIdx].ch : '';
    const isLocked = state.lockedSlots.has(i);
    let cls = 'slot-btn' + smallCls;
    if (state.done) {
      cls += state.wasWrongOrSkipped ? ' bad-reveal' : ' ok';
    } else if (state.badFlash && !isLocked) {
      cls += ' bad';
    } else if (isLocked) {
      cls += ' locked';
    } else if (ch) {
      cls += ' filled';
    } else if (i === state.cursorSlot) {
      cls += ' cursor';
    }
    html += `<button class="${cls}" data-slot="${i}"${isLocked ? ' aria-label="Hint letter locked"' : ''}>${esc(ch)}</button>`;
  }
  slotsEl.innerHTML = html;

  slotsEl.querySelectorAll('.slot-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (state.done) return;
      const pos = Number(btn.dataset.slot);
      if (state.lockedSlots.has(pos)) return;
      if (state.slots[pos] !== null) {
        const removed = state.slots[pos];
        state.slots[pos] = null;
        state.tiles[removed].used = false;
        state.cursorSlot = pos;
        state.badFlash = false;
        document.getElementById('statusLine').classList.add('hidden');
        playTone(310, 0.06, 'sine', 0.06);
        triggerHaptic('tap');
        updateActionButtons();
        renderBoard();
      } else {
        state.cursorSlot = pos;
        playTone(420, 0.04, 'sine', 0.04);
        triggerHaptic('tap');
        renderBoard();
      }
    });
  });

  const trayEl = document.getElementById('tileTray');
  trayEl.innerHTML = state.tiles
    .map(
      (t, idx) =>
        `<button class="f-tile${t.used ? ' used' : ''}" data-tidx="${idx}">${esc(t.ch)}</button>`
    )
    .join('');
  trayEl.querySelectorAll('.f-tile').forEach((btn) => {
    btn.addEventListener('click', () => tapTile(Number(btn.dataset.tidx)));
  });
}

function checkCompletion() {
  if (state.slots.some((s) => s === null)) return;

  const built = state.slots.map((idx) => state.tiles[idx].ch).join('');
  const st = document.getElementById('statusLine');
  if (built === state.current.word) {
    state.done = true;
    state.wasWrongOrSkipped = false;
    state.roundResults[state.roundIdx] = 'win';
    recordOutcome(state.current, true);
    renderProgressBar();

    const streakWins = state.roundResults.filter((r) => r === 'win').length;
    st.className = 'status-line ok';
    st.textContent = streakWins >= 3 ? `✓ ብሉጽ! (+20 XP · 🔥 ${streakWins})` : '✓ ቅኑዕ! (+20 XP)';
    st.classList.remove('hidden');

    playWin();
    triggerHaptic('win');
    spawnEvaporatingPoints(streakWins >= 4 ? '+20 ⚡ 🔥' : '+20 ⚡');
    spawnBalloons(3);
    showReveal();
  } else {
    state.done = true;
    state.wasWrongOrSkipped = true;
    state.badFlash = true;
    state.roundResults[state.roundIdx] = 'lose';
    recordOutcome(state.current, false);
    renderProgressBar();

    state.slots = new Array(state.targetChars.length).fill(null);
    state.lockedSlots = new Set();
    state.tiles.forEach((t) => (t.used = false));
    for (let i = 0; i < state.targetChars.length; i++) {
      revealSlotAt(i);
    }

    st.className = 'status-line bad';
    st.textContent = `✕ ጌጋ! ቅኑዕ መልሲ: ${state.current.word}`;
    st.classList.remove('hidden');
    playErr();
    triggerHaptic('err');
    triggerWrongShake();
    showReveal();
  }
}

function tapTile(tIdx) {
  if (state.done) return;
  const tile = state.tiles[tIdx];
  if (!tile || tile.used) return;

  let targetPos = state.cursorSlot;
  if (
    targetPos < 0 ||
    targetPos >= state.slots.length ||
    state.lockedSlots.has(targetPos) ||
    state.slots[targetPos] !== null
  ) {
    targetPos = findNextEmptySlot(0);
  }
  if (targetPos === -1) return;

  tile.used = true;
  state.slots[targetPos] = tIdx;
  state.cursorSlot = findNextEmptySlot(targetPos + 1);
  state.badFlash = false;
  document.getElementById('statusLine').classList.add('hidden');
  const filledCount = state.slots.filter((x) => x !== null).length;
  playTileNote(filledCount);
  triggerHaptic('tap');

  checkCompletion();
  updateActionButtons();
  renderBoard();
}

function useRandomHint() {
  if (state.done || state.hintUsedThisWord) return;
  const candidates = [];
  for (let i = 0; i < state.targetChars.length; i++) {
    if (state.lockedSlots.has(i)) continue;
    const tIdx = state.slots[i];
    if (tIdx === null || state.tiles[tIdx].ch !== state.targetChars[i]) {
      candidates.push(i);
    }
  }
  if (!candidates.length) return;

  state.hintUsedThisWord = true;
  const pickPos = candidates[Math.floor(Math.random() * candidates.length)];
  revealSlotAt(pickPos);
  if (state.cursorSlot === pickPos || state.slots[state.cursorSlot] !== null) {
    state.cursorSlot = findNextEmptySlot(pickPos + 1);
  }
  state.badFlash = false;
  document.getElementById('statusLine').classList.add('hidden');
  playTone(620, 0.1, 'triangle', 0.08);
  triggerHaptic('tap');

  checkCompletion();
  updateActionButtons();
  renderBoard();
}

function reshuffleTray() {
  if (state.done || state.shuffleLeftInRound <= 0) return;
  state.shuffleLeftInRound--;
  const unused = state.tiles.filter((t) => !t.used);
  const shuffled = shuffle(unused.map((t) => t.ch));
  let k = 0;
  for (const t of state.tiles) {
    if (!t.used) t.ch = shuffled[k++];
  }
  playTone(430, 0.06, 'sine', 0.06);
  triggerHaptic('tap');
  updateActionButtons();
  renderBoard();
}

function clearUnlockedSlots() {
  if (state.done) return;
  for (let i = 0; i < state.slots.length; i++) {
    if (state.lockedSlots.has(i)) continue;
    const idx = state.slots[i];
    if (idx !== null) {
      state.tiles[idx].used = false;
      state.slots[i] = null;
    }
  }
  state.cursorSlot = findNextEmptySlot(0);
  state.badFlash = false;
  document.getElementById('statusLine').classList.add('hidden');
  playTone(290, 0.06, 'sine', 0.05);
  triggerHaptic('tap');
  updateActionButtons();
  renderBoard();
}

function skipPuzzle() {
  if (!state.current || state.done || state.skipLeftInRound <= 0) return;
  state.skipLeftInRound--;
  state.done = true;
  state.wasWrongOrSkipped = true;
  state.roundResults[state.roundIdx] = 'lose';
  recordOutcome(state.current, false);
  renderProgressBar();

  state.slots = new Array(state.targetChars.length).fill(null);
  state.lockedSlots = new Set();
  state.tiles.forEach((t) => (t.used = false));
  for (let i = 0; i < state.targetChars.length; i++) {
    revealSlotAt(i);
  }

  const st = document.getElementById('statusLine');
  st.className = 'status-line bad';
  st.textContent = '✕ ተሓሊፉ (Skipped)';
  st.classList.remove('hidden');
  playErr();
  triggerHaptic('err');
  updateActionButtons();
  renderBoard();
  showReveal();
}

function showReveal() {
  const p = state.current;
  const isLast = state.roundIdx >= state.roundPuzzles.length - 1;
  renderStagePrompt();
  renderInlineDefBox();
  document.getElementById('playControls').classList.add('hidden');
  document.getElementById('btnDefWord').classList.toggle('hidden', isPureTigrignaActive());
  document.getElementById('revEn').textContent = p.prompt;
  document.getElementById('revWord').textContent = p.word;
  document.getElementById('btnSaveWord').textContent = isSaved(p.word) ? '★ ዕቁብ' : '☆ ዓቅብ';
  document.getElementById('btnNextWord').textContent = isLast ? 'ውጽኢት ርአ →' : 'ቀጻሊ ቃል →';
  document.getElementById('revealCard').classList.remove('hidden');
}

function advanceRound() {
  if (state.roundIdx + 1 < state.roundPuzzles.length) {
    state.roundIdx++;
    renderProgressBar();
    setupWordBoard(state.roundPuzzles[state.roundIdx]);
  } else {
    showRoundSummary();
  }
}

function showRoundSummary() {
  state.roundComplete = true;
  state.roundSnapshot = null;
  state.roundCounter++;

  const total = state.roundPuzzles.length;
  const wins = state.roundResults.filter((r) => r === 'win').length;
  const grid = state.roundResults.map((r) => (r === 'win' ? '🟩' : '🟥')).join('');

  let unlockedNewLevel = false;
  if (state.activeLevelNum > 0) {
    const passed = wins >= 3;
    const earnedStars = wins >= 5 ? 3 : wins === 4 ? 2 : wins === 3 ? 1 : 0;
    if (earnedStars > 0) {
      if (!state.levels.stars) state.levels.stars = {};
      const prevStars = Number(state.levels.stars[String(state.activeLevelNum)] || 0);
      if (earnedStars > prevStars) state.levels.stars[String(state.activeLevelNum)] = earnedStars;
    }
    if (passed && state.activeLevelNum >= (state.levels.unlocked || 1) && state.activeLevelNum < 500) {
      state.levels.unlocked = state.activeLevelNum + 1;
      state.levels.xp = (state.levels.xp || 0) + 30;
      unlockedNewLevel = true;
    }
  }

  if (wins === total && total >= 5) {
    state.levels.xp = (state.levels.xp || 0) + 50;
  }

  let dailyRec = null;
  if (state.roundIsDaily) {
    const today = getDateKeyOffset(0);
    const yesterday = getDateKeyOffset(-1);
    if (!state.daily.completed) state.daily.completed = {};
    if (state.daily.lastDate !== today) {
      state.daily.streak = state.daily.lastDate === yesterday ? (state.daily.streak || 0) + 1 : 1;
      state.daily.bestStreak = Math.max(state.daily.bestStreak || 0, state.daily.streak);
      state.daily.lastDate = today;
    }
    dailyRec = {
      date: today,
      score: wins,
      total,
      grid,
      pairs: state.roundPuzzles.map((p, i) => ({
        word: p.word,
        prompt: p.prompt,
        badge: p.badge || '',
        deck: p.deck || '',
        detail: p.detail || '',
        pos: p.pos || '',
        ok: state.roundResults[i] === 'win',
      })),
    };
    state.daily.completed[today] = dailyRec;
  }

  persist();
  updateStreakUi();
  scheduleCloudPush();

  // Grand Celebration on 5/5 or Level Unlock!
  if (wins === total && total > 0) {
    playGrandFanfare();
    triggerHaptic('win');
    launchConfetti(52);
    spawnBalloons(14);
    spawnEvaporatingPoints(total >= 5 ? '+50 🏆 ፍጹም!' : '🏆 ብሉጽ!');
  } else if (unlockedNewLevel) {
    playWin();
    triggerHaptic('win');
    spawnBalloons(7);
    spawnEvaporatingPoints(`🔓 ደረጃ ${state.levels.unlocked}!`);
  }

  renderSummaryView(state.roundIsDaily, dailyRec, unlockedNewLevel);
}

function renderSummaryView(isDaily, dailyRec, unlockedNewLevel) {
  renderProgressBar();
  const total = state.roundPuzzles.length;
  const wins = state.roundResults.filter((r) => r === 'win').length;
  const grid = dailyRec?.grid || state.roundResults.map((r) => (r === 'win' ? '🟩' : '🟥')).join('');

  const trophyEl = document.getElementById('summaryTrophy');
  if (wins === total && total > 0) {
    trophyEl.textContent = '🏆';
    trophyEl.classList.remove('hidden');
  } else if (unlockedNewLevel) {
    trophyEl.textContent = '🔓';
    trophyEl.classList.remove('hidden');
  } else {
    trophyEl.classList.add('hidden');
  }

  document.getElementById('summaryKicker').textContent = state.roundIsWotd
    ? `✨ ናይ ሎሚ ቃል · ${getDateKeyOffset(0)}`
    : state.activeLevelNum > 0
      ? `🔑 ደረጃ ${state.activeLevelNum} ተዛዚሙ`
      : isDaily
        ? `📅 ዕለታዊ ጸወታ · ${getDateKeyOffset(0)}`
        : 'ዙር ተዛዚሙ · Round Complete';
  document.getElementById('summaryScore').textContent = `${wins} / ${total}`;

  const starsEl = document.getElementById('summaryStars');
  if (state.activeLevelNum > 0) {
    const st = wins >= 5 ? 3 : wins === 4 ? 2 : wins === 3 ? 1 : 0;
    starsEl.textContent = '★'.repeat(st) + '☆'.repeat(3 - st);
    starsEl.classList.remove('hidden');
  } else {
    starsEl.classList.add('hidden');
  }

  const unlockEl = document.getElementById('summaryUnlockBanner');
  if (unlockedNewLevel) {
    unlockEl.textContent = `🔓 ደረጃ ${state.levels.unlocked} ተኸፊቱ! (+30 XP)`;
    unlockEl.classList.remove('hidden');
  } else {
    unlockEl.classList.add('hidden');
  }

  const gridEl = document.getElementById('summaryEmojiGrid');
  if (isDaily) {
    gridEl.textContent = grid;
    gridEl.classList.remove('hidden');
  } else {
    gridEl.classList.add('hidden');
  }

  let msg = 'ጽቡቕ ፈተነ — ደጊምካ ፈትን!';
  if (wins === total) msg = '🎉 ብሉጽ! ፍጹም ውጽኢት ኣመዝጊብካ!';
  else if (wins >= 4) msg = '🌟 ኣዝዩ ጽቡቕ ውጽኢት!';
  else if (wins >= 3) msg = '👍 ጽቡቕ ስራሕ! ቀጻሊ ደረጃ ተኸፊቱ!';
  else if (state.activeLevelNum > 0) msg = '🔑 ቀጻሊ ደረጃ ንምኽፋት 3/5 ወይ ንላዕሊ የድሊ!';
  document.getElementById('summaryMsg').textContent = msg;

  const listEl = document.getElementById('summaryList');
  listEl.innerHTML = state.roundPuzzles
    .map((p, idx) => {
      const ok = state.roundResults[idx] === 'win';
      const saved = isSaved(p.word);
      return `
        <div class="sum-row ${ok ? 'win' : 'lose'}">
          <div class="sum-left">
            <span class="sum-dot">${ok ? '✓' : '✕'}</span>
            <div class="sum-pair">
              <span class="sum-en">${esc(p.prompt)}</span>
              <span class="sum-ti">${esc(p.word)}</span>
            </div>
          </div>
          <div class="row-actions">
            <button class="ctrl-btn" data-sum-def="${idx}" title="ትርጉም">📖</button>
            <button class="ctrl-btn" data-sum-save="${idx}">${saved ? '★' : '☆'}</button>
          </div>
        </div>`;
    })
    .join('');

  listEl.querySelectorAll('[data-sum-def]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const p = state.roundPuzzles[Number(btn.dataset.sumDef)];
      if (p) openDefinitionFor(p);
    });
  });

  listEl.querySelectorAll('[data-sum-save]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const p = state.roundPuzzles[Number(btn.dataset.sumSave)];
      if (!p) return;
      toggleSave(p);
      btn.textContent = isSaved(p.word) ? '★' : '☆';
    });
  });

  document.getElementById('btnSummaryMap').classList.toggle('hidden', state.activeLevelNum === 0 && !state.roundIsWotd);
  document.getElementById('btnShareDaily').classList.toggle('hidden', !isDaily);
  document.getElementById('btnPlayNextRound').textContent = state.roundIsWotd
    ? '🗺️ ናብ ደረጃታት'
    : state.activeLevelNum > 0
      ? (wins >= 3 ? `🔑 ቀጻሊ ደረጃ (${Math.min(500, state.levels.unlocked)})` : `↺ ደረጃ ${state.activeLevelNum} ድገም`)
      : isDaily
        ? '🗺️ ናብ ደረጃታት'
        : '▶ ቀጻሊ 5 ቃላት';

  document.getElementById('gameBoardWrap').classList.add('hidden');
  document.getElementById('roundSummaryCard').classList.remove('hidden');
}

function shareDailyResult() {
  const today = getDateKeyOffset(0);
  const rec = state.daily?.completed?.[today];
  const wins = rec ? rec.score : state.roundResults.filter((r) => r === 'win').length;
  const total = rec ? rec.total : state.roundPuzzles.length;
  const grid = rec ? rec.grid : state.roundResults.map((r) => (r === 'win' ? '🟩' : '🟥')).join('');
  const streak = state.daily?.streak || 1;
  const webUrl = window.LEON_CONFIG?.apps?.scramble?.webUrl || 'https://tigrigna-heritage-hub.web.app/scramble';
  const text = `🧩 ቃል ህነጽ · ዕለታዊ (${today})\nውጽኢት: ${wins}/${total} · 🔥 ${streak}\n${grid}\n\n${webUrl}`;
  shareText('ቃል ህነጽ · ዕለታዊ', text);
}

function isSaved(word) {
  return Boolean(word && state.savedMap[word]);
}

function toggleSave(puzzle) {
  if (!puzzle || !puzzle.word) return;
  if (state.savedMap[puzzle.word]) {
    delete state.savedMap[puzzle.word];
  } else {
    state.savedMap[puzzle.word] = {
      word: puzzle.word,
      prompt: puzzle.prompt,
      badge: puzzle.badge || '🧩 ቃል ህነጽ',
      deck: puzzle.deck || '',
      flen: puzzle.flen || Array.from(puzzle.word).length,
      detail: puzzle.detail || '',
      pos: puzzle.pos || '',
      savedAt: Date.now(),
    };
    showToast('ቃል ተዓቂቡ!');
  }
  persist();
  updateVaultStats();
  scheduleCloudPush();
}

function renderCategoryMastery() {
  const listEl = document.getElementById('catProgressList');
  if (!listEl) return;
  const cats = getCategoryList();
  const masteredByDeck = {};
  for (const r of Object.values(state.progress)) {
    if (r && r.mastered && r.deck) {
      masteredByDeck[r.deck] = (masteredByDeck[r.deck] || 0) + 1;
    }
  }

  listEl.innerHTML = cats
    .map((c) => {
      const m = masteredByDeck[c.id] || 0;
      const tot = c.count || 1;
      const pct = Math.min(100, Math.round((m / tot) * 100));
      return `
        <div class="cat-prog-card" data-jump-cat="${esc(c.id)}">
          <div class="cat-prog-head">
            <span>${esc(c.ti)}</span>
            <span class="cat-prog-cnt">${m} / ${tot} (${pct}%)</span>
          </div>
          <div class="cat-prog-track">
            <div class="cat-prog-fill" style="width:${pct}%"></div>
          </div>
        </div>`;
    })
    .join('');

  listEl.querySelectorAll('[data-jump-cat]').forEach((card) => {
    card.addEventListener('click', () => {
      const catId = card.dataset.jumpCat;
      state.deck = catId;
      state.roundAbandoned = false;
      applyTierModeUi('categories');
      document.querySelectorAll('#categoryStrip [data-cat]').forEach((b) =>
        b.classList.toggle('active', b.dataset.cat === catId)
      );
      switchTab('play');
      startNewRound();
    });
  });
}

function renderVaultList(which) {
  const now = Date.now();
  let records = [];
  let listEl = null;
  let emptyText = '';

  if (which === 'missed') {
    records = getAllRevisionRecords();
    const dueCount = records.filter((r) => isRecordDueForRevision(r, now)).length;
    listEl = document.getElementById('missedList');
    emptyText = 'ንክለሳ ዝጽበዩ ቃላት የለዉን — ብሉጽ!';

    const drillBtn = document.getElementById('btnDrillMissed');
    if (!records.length) {
      drillBtn.classList.add('hidden');
    } else {
      drillBtn.classList.remove('hidden');
      if (dueCount > 0) {
        drillBtn.disabled = false;
        drillBtn.textContent = `🔁 ድሉዋት ክለሳ ፈትን (${Math.min(ROUND_SIZE, dueCount)})`;
      } else {
        const soonest = records[0]?.nextDueAt || (now + MS_15M);
        drillBtn.disabled = true;
        drillBtn.textContent = `⏳ ${formatWaitRemaining(soonest, now)} ንክለሳ ይኽፈት`;
      }
    }
  } else if (which === 'mastered') {
    records = getMasteredRecords();
    listEl = document.getElementById('masteredList');
    emptyText = 'ክሳብ ሕጂ ዝተማህሩ ቃላት የለዉን — ጸወታ ጀምር!';
  } else {
    records = getSavedRecords();
    listEl = document.getElementById('savedList');
    emptyText = 'ክሳብ ሕጂ ዝተዓቀበ ቃል የለን።';
  }

  if (!records.length) {
    listEl.innerHTML = `<div class="about-card"><p>${emptyText}</p></div>`;
    return;
  }

  const slice = records.slice(0, 150);
  listEl.innerHTML = slice
    .map((p, i) => {
      let tagHtml = '';
      if (which === 'missed') {
        const st = p.streak || 0;
        if (!isRecordDueForRevision(p, now)) {
          const waitStr = formatWaitRemaining(p.nextDueAt || now + MS_15M, now);
          tagHtml = `<span class="mastery-tag rev">⏳ ${esc(waitStr)} ይኽፈት (${st}/2)</span>`;
        } else {
          tagHtml = `<span class="mastery-tag rev">🔁 ንክለሳ ድሉው (${st}/2)</span>`;
        }
      } else if (which === 'mastered') {
        tagHtml = `<span class="mastery-tag ok">🏆 ዝተማህረ</span>`;
      }
      return `
        <div class="w-card">
          <div class="w-head">
            <div>
              <div class="w-ti">${esc(p.word)}</div>
              <div class="w-pr">${esc(p.prompt)}</div>
              ${tagHtml}
            </div>
            <div class="row-actions">
              <button class="ctrl-btn" data-def-idx="${i}" title="ትርጉም">📖</button>
              <button class="ctrl-btn" data-sv-idx="${i}">${isSaved(p.word) ? '★' : '☆'}</button>
            </div>
          </div>
        </div>`;
    })
    .join('');

  listEl.querySelectorAll('[data-def-idx]').forEach((b) =>
    b.addEventListener('click', () => {
      const rec = slice[Number(b.dataset.defIdx)];
      if (rec) openDefinitionFor(rec);
    })
  );

  listEl.querySelectorAll('[data-sv-idx]').forEach((b) =>
    b.addEventListener('click', () => {
      const rec = slice[Number(b.dataset.svIdx)];
      if (!rec) return;
      toggleSave(rec);
      renderVaultList(which);
    })
  );
}

// =========================================================================
// GLOBAL LEADERBOARD & 1-HOUR LOCKOUT COMMUNITY TESTIMONY WALL
// =========================================================================
function getEffectiveDisplayName() {
  if (state.playerAlias && state.playerAlias.trim()) return state.playerAlias.trim();
  if (state.cloud?.displayName && state.cloud.displayName.trim()) return state.cloud.displayName.trim();
  if (state.cloud?.email) return state.cloud.email.split('@')[0].slice(0, 24);
  return 'ተጻዋታይ';
}

function getWallLockRemainingMs() {
  if (!state.wallLastPostedAtMs) return 0;
  return Math.max(0, state.wallLastPostedAtMs + MS_1H - Date.now());
}

function updateWallCooldownUi() {
  const remMs = getWallLockRemainingMs();
  const locked = remMs > 0;
  const banner = document.getElementById('wallCooldownBanner');
  const pill = document.getElementById('wallLockPill');
  const input = document.getElementById('wallMsgInput');
  const sendBtn = document.getElementById('btnSendWallPost');
  if (!banner) return;

  if (locked) {
    const mins = Math.max(1, Math.ceil(remMs / 60000));
    document.getElementById('wallLockMins').textContent = String(mins);
    banner.classList.remove('hidden');
    pill.textContent = `🔒 ${mins} ደቒቕ`;
    input.disabled = true;
    sendBtn.disabled = true;
    sendBtn.textContent = `🔒 ድሕሪ ${mins} ደቒቕ ይኽፈት`;
  } else {
    banner.classList.add('hidden');
    pill.textContent = '✓ ድሉው';
    input.disabled = false;
    sendBtn.disabled = false;
    sendBtn.textContent = '📨 ናብ መድረኽ ስደድ';
  }
}

function renderLeaderboardList(items, ok) {
  const out = document.getElementById('leaderboardList');
  if (!out) return;
  if (!ok) {
    out.innerHTML = `<div class="about-card"><p>☁️ ዓለማዊ ዝርዝር ንምርኣይ ኢንተርነት የድሊ።</p></div>`;
    return;
  }
  if (!items || !items.length) {
    out.innerHTML = `<div class="about-card"><p>🏆 ቀዳማይ ንምዃን ብ Google እቶ እሞ ደረጃ 1 ጀምር!</p></div>`;
    return;
  }
  out.innerHTML = items
    .map((u, idx) => {
      const medal = idx === 0 ? '🥇' : idx === 1 ? '🥈' : idx === 2 ? '🥉' : `#${idx + 1}`;
      const provBadge = u.provider === 'google' ? ' · G' : '';
      return `
        <div class="lb-card${u.isMe ? ' me' : ''}">
          <div class="lb-left">
            <div class="lb-rank">${medal}</div>
            <div>
              <div class="lb-name">${esc(u.displayName)}${u.isMe ? ' (ንስኻ)' : ''}${provBadge}</div>
              <div class="lb-meta">🏆 ${u.masteredCount || 0} ቃላት · 🔥 ${u.dailyStreak || 0}</div>
            </div>
          </div>
          <div class="lb-right">
            <div class="lb-lvl">🔑 ደረጃ ${u.unlockedLevel || 1}</div>
            <div class="lb-xp">⚡ ${(u.xp || 0).toLocaleString()} XP</div>
          </div>
        </div>`;
    })
    .join('');
}

function formatRelativeTime(ms) {
  if (!ms) return '';
  const diffMin = Math.max(0, Math.floor((Date.now() - ms) / 60000));
  if (diffMin < 1) return 'ሕጂ';
  if (diffMin < 60) return `ቅድሚ ${diffMin} ደቒቕ`;
  const hrs = Math.floor(diffMin / 60);
  if (hrs < 24) return `ቅድሚ ${hrs} ሰዓት`;
  const days = Math.floor(hrs / 24);
  return `ቅድሚ ${days} መዓልቲ`;
}

function renderWallPosts(items, ok) {
  const out = document.getElementById('wallPostsList');
  if (!out) return;
  if (!ok) {
    out.innerHTML = `<div class="about-card"><p>☁️ መድረኽ ሓሳባት ንምንባብ ኢንተርነት የድሊ።</p></div>`;
    return;
  }
  if (!items || !items.length) {
    out.innerHTML = `<div class="about-card"><p>💬 ክሳብ ሕጂ መልእኽቲ የለን — ቀዳማይ ምስክርነትካ ጽሓፍ!</p></div>`;
    return;
  }
  out.innerHTML = items
    .map((post) => {
      const catLbl = WALL_CAT_LABELS[post.category] || '🌟 ምስክርነት';
      const delBtn = post.isMine
        ? `<button class="mini-pill" data-del-post="${esc(post.id)}" type="button">🗑</button>`
        : '';
      return `
        <div class="wall-post-card">
          <div class="wall-post-head">
            <span class="wall-author">${esc(post.authorName)} · <span class="pos-pill">🔑 Lv ${post.authorLevel || 1}</span></span>
            <span class="pos-pill">${esc(catLbl)}</span>
          </div>
          <div class="wall-msg">${esc(post.message)}</div>
          <div class="wall-foot">
            <span>${esc(formatRelativeTime(post.createdAtMs))}</span>
            ${delBtn}
          </div>
        </div>`;
    })
    .join('');

  out.querySelectorAll('[data-del-post]').forEach((b) =>
    b.addEventListener('click', () => {
      window.ScrambleEngine?.cloudDeleteWallPost?.(b.dataset.delPost);
      showToast('መልእኽቲ ተሰሪዙ');
    })
  );
}

// =========================================================================
// NOTIFICATION SETTINGS BRIDGE (Word of the Day Quiz)
// =========================================================================
function renderNotifSettingsUi(cfg) {
  if (!cfg) return;
  const sel = document.getElementById('notifFreqSelect');
  const timeIn = document.getElementById('notifTimeInput');
  const note = document.getElementById('notifStatusNote');
  if (!sel || !timeIn) return;
  sel.value = cfg.frequency || 'daily';
  const hh = String(cfg.hour ?? 9).padStart(2, '0');
  const mm = String(cfg.minute ?? 0).padStart(2, '0');
  timeIn.value = `${hh}:${mm}`;
  document.getElementById('notifTimeWrap').classList.toggle('hidden', sel.value === 'never');
  note.textContent = sel.value === 'never'
    ? '🔕 መዘኻኸሪ ተዓጽዩ ኣሎ — ፈጺሙ ኣይክመጻካን እዩ።'
    : `✓ መዘኻኸሪ ኣብ ሰዓት ${hh}:${mm} ተዳልዩ ኣሎ።`;
}

function initNotificationBridge() {
  window.__onNotifSettings = (jsonStr) => {
    try { renderNotifSettingsUi(JSON.parse(jsonStr)); } catch (_) {}
  };
  window.__onNotifToast = (jsonStr) => {
    try { showToast(JSON.parse(jsonStr).msg || ''); } catch (_) {}
  };
  window.__onOpenWordOfDay = () => {
    launchWordOfDayQuiz();
  };
  if (window.ScrambleEngine && typeof window.ScrambleEngine.notifGetSettingsJson === 'function') {
    try { renderNotifSettingsUi(JSON.parse(window.ScrambleEngine.notifGetSettingsJson())); } catch (_) {}
  }
}

// =========================================================================
// OFFLINE BACKUP & RESTORE (QH3:)
// =========================================================================
function utf8ToBase64(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

function base64ToUtf8(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

function exportBackupCode() {
  try {
    const slimProgress = {};
    for (const [k, r] of Object.entries(state.progress)) {
      if (!r || !r.word) continue;
      slimProgress[k] = {
        word: r.word, prompt: r.prompt, badge: r.badge, deck: r.deck, flen: r.flen,
        seen: 1, everWrong: r.everWrong ? 1 : 0, streak: r.streak || 0,
        mastered: r.mastered ? 1 : 0, nextDueAt: r.nextDueAt || 0,
        wrongs: r.wrongs || 0, updatedAt: r.updatedAt || 0,
      };
    }
    const slimSaved = {};
    for (const [k, r] of Object.entries(state.savedMap)) {
      if (!r || !r.word) continue;
      slimSaved[k] = { word: r.word, prompt: r.prompt, badge: r.badge, deck: r.deck, flen: r.flen, savedAt: r.savedAt || 0 };
    }
    const payload = {
      v: 3,
      tc: state.totalCorrect,
      p: slimProgress,
      s: slimSaved,
      l: state.levels,
      d: { streak: state.daily?.streak || 0, bestStreak: state.daily?.bestStreak || 0, lastDate: state.daily?.lastDate || '' },
    };
    const code = 'QH3:' + utf8ToBase64(JSON.stringify(payload));
    navigator.clipboard?.writeText(code).catch(() => {});
    shareText('ቃል ህነጽ · Backup Code', code);
    showToast('✓ ናይ ዕቀባ ኮድ ተዳልዩ!');
  } catch (_) {
    showToast('ኮድ ምድላው ኣይተኻእለን');
  }
}

function applyRestoreCode(raw) {
  try {
    const clean = String(raw || '').trim();
    if (!clean.startsWith('QH3:')) {
      showToast('ቅኑዕ ኮድ ኣይኮነን (ብ QH3: ዝጅምር ክኸውን ኣለዎ)');
      return false;
    }
    const obj = JSON.parse(base64ToUtf8(clean.slice(4)));
    if (!obj || obj.v !== 3 || typeof obj.p !== 'object') {
      showToast('ቅኑዕ ኮድ ኣይኮነን');
      return false;
    }
    const restoredProgress = {};
    for (const [k, r] of Object.entries(obj.p || {})) {
      if (!r || !r.word) continue;
      restoredProgress[k] = {
        word: r.word, prompt: r.prompt, badge: r.badge || '🧩 ቃል ህነጽ', deck: r.deck || '',
        flen: r.flen || Array.from(r.word).length, detail: '', pos: '',
        seen: true, everWrong: Boolean(r.everWrong), streak: Number(r.streak || 0),
        mastered: Boolean(r.mastered), nextDueAt: Number(r.nextDueAt || 0),
        wrongs: Number(r.wrongs || 0), updatedAt: Number(r.updatedAt || 0),
      };
    }
    state.progress = { ...state.progress, ...restoredProgress };
    state.totalCorrect = Math.max(state.totalCorrect, Number(obj.tc || 0));
    state.savedMap = { ...state.savedMap, ...(obj.s || {}) };
    if (obj.l && typeof obj.l === 'object') {
      state.levels.unlocked = Math.max(state.levels.unlocked || 1, Number(obj.l.unlocked || 1));
      state.levels.xp = Math.max(state.levels.xp || 0, Number(obj.l.xp || 0));
      state.levels.stars = { ...(state.levels.stars || {}), ...(obj.l.stars || {}) };
    }
    if (obj.d && typeof obj.d === 'object') {
      state.daily.streak = Math.max(state.daily.streak || 0, Number(obj.d.streak || 0));
      state.daily.bestStreak = Math.max(state.daily.bestStreak || 0, Number(obj.d.bestStreak || 0));
      if (obj.d.lastDate && obj.d.lastDate > (state.daily.lastDate || '')) {
        state.daily.lastDate = obj.d.lastDate;
      }
    }
    persist();
    updateStreakUi();
    updateVaultStats();
    renderLevelsMap();
    renderVaultList('missed');
    renderVaultList('mastered');
    renderCategoryMastery();
    renderVaultList('saved');
    showToast('✓ ውጽኢትካ ብዓወት ተመሊሱ!');
    scheduleCloudPush();
    return true;
  } catch (_) {
    showToast('ኮድ ምንባብ ኣይተኻእለን — ደጊምካ ፈትን');
    return false;
  }
}

// =========================================================================
// NATIVE FIREBASE AUTH + FIRESTORE CLOUD SYNC (tigrigna-heritage-hub)
// =========================================================================
let cloudPushTimer = null;

function buildSlimCloudPayload() {
  const slimProgress = {};
  for (const [k, r] of Object.entries(state.progress)) {
    if (!r || !r.word) continue;
    slimProgress[k] = {
      w: r.word, pr: r.prompt, b: r.badge || '', dk: r.deck || '',
      fl: r.flen || Array.from(r.word).length, ew: r.everWrong ? 1 : 0,
      st: r.streak || 0, m: r.mastered ? 1 : 0, nd: r.nextDueAt || 0,
      wr: r.wrongs || 0, u: r.updatedAt || 0,
    };
  }
  const slimSaved = {};
  for (const [k, r] of Object.entries(state.savedMap)) {
    if (!r || !r.word) continue;
    slimSaved[k] = {
      w: r.word, pr: r.prompt, b: r.badge || '', dk: r.deck || '',
      fl: r.flen || Array.from(r.word).length, sa: r.savedAt || 0,
    };
  }
  const dailySummary = {
    streak: state.daily?.streak || 0,
    bestStreak: state.daily?.bestStreak || 0,
    lastDate: state.daily?.lastDate || '',
    completed: {},
  };
  const doneDates = Object.keys(state.daily?.completed || {}).sort().slice(-14);
  for (const dt of doneDates) {
    const rec = state.daily.completed[dt];
    if (rec) {
      dailySummary.completed[dt] = {
        date: dt, score: rec.score || 0, total: rec.total || 5, grid: rec.grid || '',
        pairs: (rec.pairs || []).map((x) => ({
          word: x.word, prompt: x.prompt, badge: x.badge || '', deck: x.deck || '', ok: Boolean(x.ok),
        })),
      };
    }
  }
  return JSON.stringify({ v: 3, p: slimProgress, s: slimSaved, d: dailySummary, l: state.levels });
}

function pushToCloudNow() {
  if (!window.ScrambleEngine || typeof window.ScrambleEngine.cloudPushProgress !== 'function') return;
  try {
    const payloadJson = buildSlimCloudPayload();
    if (payloadJson.length > 395000) return;
    const req = {
      totalCorrect: state.totalCorrect,
      masteredCount: getMasteredRecords().length,
      seenCount: Object.keys(state.progress).length,
      dailyStreak: state.daily?.streak || 0,
      bestStreak: state.daily?.bestStreak || 0,
      lastDailyDate: state.daily?.lastDate || '',
      unlockedLevel: state.levels.unlocked || 1,
      xp: state.levels.xp || 0,
      displayName: getEffectiveDisplayName(),
      avatarEmoji: '🧩',
      payloadJson,
      appVersion: '4.2.0',
    };
    window.ScrambleEngine.cloudPushProgress(JSON.stringify(req));
  } catch (_) {}
}

function scheduleCloudPush() {
  clearTimeout(cloudPushTimer);
  cloudPushTimer = setTimeout(pushToCloudNow, 1200);
}

function setCloudAuthMode(mode) {
  state.cloudAuthMode = mode;
  document.getElementById('tabAuthSignUp').classList.toggle('active', mode === 'signUp');
  document.getElementById('tabAuthSignIn').classList.toggle('active', mode === 'signIn');
  document.getElementById('btnCloudAuthSubmit').textContent = mode === 'signUp' ? 'ኣካውንት ፍጠር' : 'እቶ (Sign In)';
  document.getElementById('cloudAuthErr').classList.add('hidden');
}

function renderCloudUi() {
  const pill = document.getElementById('cloudStatusPill');
  const desc = document.getElementById('cloudAccountDesc');
  const guestAct = document.getElementById('cloudGuestActions');
  const signedAct = document.getElementById('cloudSignedActions');
  const spName = document.getElementById('spName');
  const spSub = document.getElementById('spSub');
  const btnSocGoogle = document.getElementById('btnSocialGoogle');
  const aliasInput = document.getElementById('playerAliasInput');

  const c = state.cloud || {};
  const isNamed = Boolean(c.signedIn && !c.isAnonymous && (c.email || c.displayName));
  const label = getEffectiveDisplayName();

  if (spName) {
    const provTag = c.provider === 'google' ? ' · Google ✓' : isNamed ? ' · Email ✓' : ' (Guest)';
    spName.textContent = `${label}${provTag}`;
  }
  if (spSub) {
    spSub.textContent = `🔑 ደረጃ ${state.levels.unlocked || 1} · ⚡ ${(state.levels.xp || 0).toLocaleString()} XP`;
  }
  if (btnSocGoogle) {
    btnSocGoogle.classList.toggle('hidden', c.provider === 'google');
  }
  if (aliasInput && !aliasInput.value && state.playerAlias) {
    aliasInput.value = state.playerAlias;
  }

  if (!pill) return;
  guestAct.classList.toggle('hidden', isNamed);
  signedAct.classList.toggle('hidden', !isNamed);

  pill.className = 'cloud-status-pill';
  if (c.syncStatus === 'syncing') {
    pill.classList.add('syncing');
    pill.textContent = '☁️ ይዕቀብ ኣሎ…';
  } else if (c.syncStatus === 'synced') {
    pill.classList.add('ok');
    pill.textContent = isNamed ? `✓ ${c.email || c.displayName} · ተዓቂቡ` : '✓ ብኣውቶማቲክ ተዓቂቡ (Guest)';
  } else if (c.signedIn) {
    pill.classList.add('ok');
    pill.textContent = isNamed ? `☁️ ${c.email || c.displayName}` : '☁️ ብኣውቶማቲክ ተራኺቡ';
  } else {
    pill.textContent = '☁️ ኦፍላይን (ምስ ተራኸብካ ይዕቀብ)';
  }

  desc.textContent = isNamed
    ? `ኣካውንትካ (${c.email || c.displayName}) ምስ Firebase ክላውድ ተኣሲሩ ኣሎ — ኣብ ዝኾነ ቴሌፎን ኩሉ ደረጃታትካን ውጽኢትካን ይምለስ።`
    : 'ውጽኢትካ ብኣውቶማቲክ ኣብ ክላውድ ይዕቀብ። ብ Google ወይ ብኢመይል ምስ ኣተኻ ኣብ ዓለማዊ ደረጃ ትረአን ኣብ ካልእ ቴሌፎን ትቕጽልን።';
}

function mergeCloudPull(pullObj) {
  if (!pullObj || !pullObj.found) {
    if (Object.keys(state.progress).length > 0 || state.totalCorrect > 0 || (state.levels.unlocked || 1) > 1) {
      pushToCloudNow();
    }
    return;
  }
  try {
    const parsed = JSON.parse(pullObj.payloadJson || '{}');
    let localHadNewer = false;

    const cloudProg = parsed.p || {};
    for (const [k, cr] of Object.entries(cloudProg)) {
      if (!cr || !cr.w) continue;
      const expanded = {
        word: cr.w, prompt: cr.pr || '', badge: cr.b || '🧩 ቃል ህነጽ', deck: cr.dk || '',
        flen: cr.fl || Array.from(cr.w).length, detail: '', pos: '',
        seen: true, everWrong: Boolean(cr.ew), streak: Number(cr.st || 0),
        mastered: Boolean(cr.m), nextDueAt: Number(cr.nd || 0),
        wrongs: Number(cr.wr || 0), updatedAt: Number(cr.u || 0),
      };
      const loc = state.progress[k];
      if (!loc) {
        state.progress[k] = expanded;
      } else if (expanded.mastered && !loc.mastered) {
        state.progress[k] = { ...loc, ...expanded, detail: loc.detail || '', pos: loc.pos || '' };
      } else if ((expanded.updatedAt || 0) > (loc.updatedAt || 0)) {
        state.progress[k] = { ...loc, ...expanded, detail: loc.detail || '', pos: loc.pos || '' };
      } else if ((loc.updatedAt || 0) > (expanded.updatedAt || 0)) {
        localHadNewer = true;
      }
    }
    for (const k of Object.keys(state.progress)) {
      if (!cloudProg[k]) localHadNewer = true;
    }

    const cloudSaved = parsed.s || {};
    for (const [k, cs] of Object.entries(cloudSaved)) {
      if (!cs || !cs.w) continue;
      if (!state.savedMap[k]) {
        state.savedMap[k] = {
          word: cs.w, prompt: cs.pr || '', badge: cs.b || '🧩 ቃል ህነጽ', deck: cs.dk || '',
          flen: cs.fl || Array.from(cs.w).length, detail: '', pos: '', savedAt: Number(cs.sa || 0),
        };
      }
    }

    if (parsed.l && typeof parsed.l === 'object') {
      const cUnl = Number(parsed.l.unlocked || 1);
      const cXp = Number(parsed.l.xp || 0);
      if (cUnl > (state.levels.unlocked || 1)) state.levels.unlocked = cUnl;
      else if ((state.levels.unlocked || 1) > cUnl) localHadNewer = true;
      if (cXp > (state.levels.xp || 0)) state.levels.xp = cXp;
      else if ((state.levels.xp || 0) > cXp) localHadNewer = true;
      const mergedStars = { ...(state.levels.stars || {}) };
      for (const [lv, st] of Object.entries(parsed.l.stars || {})) {
        mergedStars[lv] = Math.max(Number(mergedStars[lv] || 0), Number(st || 0));
      }
      state.levels.stars = mergedStars;
    }

    const cloudTc = Number(pullObj.totalCorrect || 0);
    if (cloudTc > state.totalCorrect) state.totalCorrect = cloudTc;
    else if (state.totalCorrect > cloudTc) localHadNewer = true;

    const cd = parsed.d || {};
    if (!state.daily.completed) state.daily.completed = {};
    state.daily.streak = Math.max(state.daily.streak || 0, Number(pullObj.dailyStreak || cd.streak || 0));
    state.daily.bestStreak = Math.max(state.daily.bestStreak || 0, Number(pullObj.bestStreak || cd.bestStreak || 0));
    const cloudLast = String(pullObj.lastDailyDate || cd.lastDate || '');
    if (cloudLast > (state.daily.lastDate || '')) state.daily.lastDate = cloudLast;
    for (const [dt, rec] of Object.entries(cd.completed || {})) {
      if (!state.daily.completed[dt]) state.daily.completed[dt] = rec;
    }

    persist();
    updateStreakUi();
    updateVaultStats();
    renderCloudUi();
    if (state.tierMode === 'levels' && !state.inLevelPlay) renderLevelsMap();
    if (state.activeTab === 'vault') {
      renderVaultList('missed');
      renderVaultList('mastered');
      renderCategoryMastery();
      renderVaultList('saved');
    }
    if (localHadNewer) scheduleCloudPush();
  } catch (_) {}
}

function initCloudSyncBridge() {
  window.__onCloudState = (jsonStr) => {
    try {
      state.cloud = JSON.parse(jsonStr);
      if (!state.playerAlias && state.cloud.displayName) {
        state.playerAlias = state.cloud.displayName.slice(0, 28);
        persist();
      }
      renderCloudUi();
    } catch (_) {}
  };
  window.__onCloudPull = (jsonStr) => {
    try { mergeCloudPull(JSON.parse(jsonStr)); } catch (_) {}
  };
  window.__onCloudAuthResult = (jsonStr) => {
    try {
      const res = JSON.parse(jsonStr);
      const submitBtn = document.getElementById('btnCloudAuthSubmit');
      if (submitBtn) submitBtn.disabled = false;
      if (res.ok) {
        document.getElementById('cloudAuthModal').classList.add('hidden');
        showToast(res.message || '✓ ተዓዊቱ!');
        pushToCloudNow();
        if (state.activeTab === 'social') {
          setTimeout(() => window.ScrambleEngine?.cloudFetchLeaderboard?.(), 900);
        }
      } else {
        const errEl = document.getElementById('cloudAuthErr');
        if (!document.getElementById('cloudAuthModal').classList.contains('hidden')) {
          errEl.textContent = res.message || 'ምእታው ኣይተኻእለን';
          errEl.classList.remove('hidden');
        } else {
          showToast(res.message || 'ምእታው ኣይተኻእለን');
        }
      }
      renderCloudUi();
    } catch (_) {}
  };
  window.__onLeaderboardData = (jsonStr) => {
    try {
      const res = JSON.parse(jsonStr);
      state.leaderboardItems = res.items || [];
      renderLeaderboardList(state.leaderboardItems, Boolean(res.ok));
    } catch (_) {}
  };
  window.__onWallData = (jsonStr) => {
    try {
      const res = JSON.parse(jsonStr);
      state.wallItems = res.items || [];
      renderWallPosts(state.wallItems, Boolean(res.ok));
    } catch (_) {}
  };
  window.__onWallCooldown = (jsonStr) => {
    try {
      const res = JSON.parse(jsonStr);
      const serverMs = Number(res.lastPostedAtMs || 0);
      if (serverMs > state.wallLastPostedAtMs) {
        state.wallLastPostedAtMs = serverMs;
        persist();
      }
      updateWallCooldownUi();
    } catch (_) {}
  };
  window.__onWallPostResult = (jsonStr) => {
    try {
      const res = JSON.parse(jsonStr);
      if (res.ok) {
        document.getElementById('wallMsgInput').value = '';
        state.wallLastPostedAtMs = Number(res.postedAtMs || Date.now());
        persist();
        spawnBalloons(4);
      }
      updateWallCooldownUi();
      showToast(res.message || '');
    } catch (_) {}
  };

  if (window.ScrambleEngine && typeof window.ScrambleEngine.cloudGetAuthStateJson === 'function') {
    try {
      state.cloud = JSON.parse(window.ScrambleEngine.cloudGetAuthStateJson());
    } catch (_) {}
  }
  renderCloudUi();
}

if (window.__leonWebEngineReady) {
  window.__leonWebEngineReady.then(() => init());
} else {
  init();
}
