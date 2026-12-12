// ጥንታዊ ምስላታት v5.0.0 — Cultural Mastery, Real-Life Dilemmas, Proverb Clashes & Tilfi Poster Studio

const AUTHOR_EMAIL = 'benyunama@gmail.com';
const FONT_STEPS = ['sm', 'md', 'lg', 'xl'];
const OPT_LETTERS = ['ሀ', 'ለ', 'ሐ'];
const V2_OPT_LETTERS = ['A', 'B', 'C', 'D'];
const V2_ROLE_META = {
  bullseye: { pill: '🎯 ልክዕ ኣብ ዒላማኡ!', short: '🎯 ዒላማ' },
  theme_trap: { pill: '🟡 ቀረባ፡ ግን ካልእ ኣንፈት', short: '🟡 ካልእ ኣንፈት' },
  tone_trap: { pill: '🔥 ኣዝዩ ተሪር / ዘይምጥን ቃና', short: '🔥 ዘይምጥን ቃና' },
  keyword_bait: { pill: '🕸️ መጻወድያ ቃል', short: '🕸️ መጻወድያ ቃል' },
};
const V2_MODE_KICKERS = {
  standard: '🎭 ህያው ኣጋጣሚ — ኣብዚ ዕላል እንታይ ምበልካ?',
  micro_fable: '🦊 ሓጺር ምስላዊ ዛንታ — ነዚ ኣጋጣሚ ዝገልጽ ምስላ ምረጽ!',
  chain: '🎬 ተኸታታሊ ዛንታ — ቅኑዕ ምስላ ኣብ ዒላማኡ ኣውዕል!',
  expose_hypocrite: '🔥 ኣቃልዖ! — ዝተጠምዘዘ ምስላ ብሓቀኛ ምስላ ኣቃልዖ!',
};
const DIFF_LABELS = { 1: '⭐ ቀሊል', 2: '⭐⭐ ማእከላይ', 3: '⭐⭐⭐ ከቢድ' };
const SRS_DAYS = [0, 1, 3, 7, 21, 60];
const KRAR_NOTES = [293.66, 329.63, 392.0, 440.0, 523.25, 587.33, 659.25, 783.99];

const RANKS = [
  { name: 'ጀማሪ', ico: '🌱', min: 0 },
  { name: 'ፈላጢ ምስላ', ico: '🕯️', min: 50 },
  { name: 'ኣንባቢ', ico: '📖', min: 200 },
  { name: 'ተዛራቢ', ico: '🗣️', min: 500 },
  { name: 'ሊቀ ምስላ', ico: '🌟', min: 1000 },
  { name: 'ዓቃቢ ቅርሲ', ico: '👑', min: 1800 },
];

const STREAK_TIERS = [
  { min: 0, tier: 0, label: '✨ ጀማሪ' },
  { min: 3, tier: 1, label: '🔥 ንቑሕ (×3)' },
  { min: 5, tier: 2, label: '🔥🔥 ብሉጽ (×5)' },
  { min: 10, tier: 3, label: '⚡🔥 መምህር (×10)' },
  { min: 20, tier: 4, label: '👑🔥 ሊቀ ምስላ (×20)' },
];

const POSTER_PALETTES = {
  indigo: {
    bg1: '#0D1F38', bg2: '#1D3B64',
    accent: '#F5B942', accent2: '#FDE68A',
    text: '#FFFBEB', sub: '#CBD5E1',
    pillBg: 'rgba(245, 185, 66, 0.16)', pillBorder: 'rgba(245, 185, 66, 0.55)',
    cardBg: 'rgba(255, 255, 255, 0.06)',
  },
  emerald: {
    bg1: '#07241D', bg2: '#134E3E',
    accent: '#FACC15', accent2: '#A7F3D0',
    text: '#F0FDF4', sub: '#BBF7D0',
    pillBg: 'rgba(250, 204, 21, 0.15)', pillBorder: 'rgba(250, 204, 21, 0.55)',
    cardBg: 'rgba(255, 255, 255, 0.06)',
  },
  parchment: {
    bg1: '#FBF5E4', bg2: '#EFE2BF',
    accent: '#991B1B', accent2: '#1E3A5F',
    text: '#1C1917', sub: '#57534E',
    pillBg: 'rgba(153, 27, 27, 0.10)', pillBorder: 'rgba(153, 27, 27, 0.45)',
    cardBg: 'rgba(30, 58, 95, 0.06)',
  },
  obsidian: {
    bg1: '#0B0D12', bg2: '#1A1F2C',
    accent: '#EAB308', accent2: '#FDE047',
    text: '#F8FAFC', sub: '#94A3B8',
    pillBg: 'rgba(234, 179, 8, 0.14)', pillBorder: 'rgba(234, 179, 8, 0.55)',
    cardBg: 'rgba(255, 255, 255, 0.05)',
  },
};

const MEDALS = [
  { id: 'first', ico: '🌱', name: 'ፈላሚ', desc: '1ይ ምስላ መሊኽካ', check: s => s.mastered.size >= 1 },
  { id: 'placed', ico: '🧪', name: 'ተፈቲኑ', desc: 'ፈተና ደረጃ ወዲእካ', check: s => Boolean(s.evalProfile) },
  { id: 'dil10', ico: '🎭', name: 'በዓል ኩነት', desc: '10 ናይ ሓቂ ኩነታት መሊስካ', check: s => s.dilemmasSolved.size >= 10 },
  { id: 'clash5', ico: '⚔️', name: 'ፈላስፋ', desc: '5 ውድድር ጥበብ መዚንካ', check: s => Object.keys(s.clashVotes).length >= 5 },
  { id: 'poster1', ico: '🖼️', name: 'ሰኣሊ ጥልፊ', desc: 'ናይ መጀመርታ ጥልፊ ስእሊ ሰሪሕካ', check: s => s.postersShared >= 1 },
  { id: 'spoken5', ico: '🗣️', name: 'ተዛራቢ', desc: '5 ምስላ ኣብ ዘረባ ተጠቒምካ', check: s => s.spoken.size >= 5 },
  { id: 's5', ico: '🔥', name: '5 ተኸታታሊ', desc: '5 ብዘይ ጌጋ', check: s => s.bestStreak >= 5 },
  { id: 's15', ico: '⚡', name: '15 ተኸታታሊ', desc: '15 ብዘይ ጌጋ', check: s => s.bestStreak >= 15 },
  { id: 'goal1', ico: '🎯', name: 'ዕላማ ሎሚ', desc: '5 ምስላ ኣብ ሓንቲ መዓልቲ', check: s => s.todayCount >= 5 },
  { id: 'm100', ico: '📖', name: '100 ምስላታት', desc: '100 ምስላ መሊኽካ', check: s => s.mastered.size >= 100 },
  { id: 'm500', ico: '🏛️', name: '500 ምስላታት', desc: '500 ምስላ መሊኽካ', check: s => s.mastered.size >= 500 },
  { id: 'notes5', ico: '✍️', name: 'ጸሓፊ ትርጕም', desc: '5 ናይ ባዕልኻ መዘኻኸሪ ጽሒፍካ', check: s => Object.keys(s.notes).length >= 5 },
];

const state = {
  data: null,
  proverbs: [],
  couplets: [],
  themes: [],
  scenarioCats: [],
  scenarios: [],
  scenariosV2: [],
  v2Chains: [],
  clashes: [],
  themeMap: new Map(),
  byId: new Map(),
  activeTab: 'train',
  trainMode: 'blank',
  soundOn: localStorage.getItem('tp3_sound') !== '0',

  // Persistent Progress (fully backward-compatible with v3.1 & v4.0!)
  mastered: new Set(JSON.parse(localStorage.getItem('tp3_mastered') || '[]')),
  saved: new Set(JSON.parse(localStorage.getItem('tp3_saved') || '[]')),
  spoken: new Set(JSON.parse(localStorage.getItem('tp4_spoken') || '[]')),
  srs: JSON.parse(localStorage.getItem('tp4_srs') || '{}'),
  notes: JSON.parse(localStorage.getItem('tp4_notes') || '{}'),
  evalProfile: JSON.parse(localStorage.getItem('tp4_eval') || 'null'),
  unlockedMedals: new Set(JSON.parse(localStorage.getItem('tp3_medals') || '[]')),

  // v5.0+ Creative Modes, User-Created & Optional Community Proverbs
  userProverbs: JSON.parse(localStorage.getItem('tp5_user_proverbs') || '[]'),
  communityProverbs: [],
  dilemmasSolved: new Set(JSON.parse(localStorage.getItem('tp5_dilemmas') || '[]')),
  v2Solved: new Set(JSON.parse(localStorage.getItem('tp5_v2_solved') || '[]')),
  v2FirstTryRight: new Set(JSON.parse(localStorage.getItem('tp5_v2_first_try') || '[]')),
  v2Attempted: new Set(JSON.parse(localStorage.getItem('tp5_v2_attempted') || '[]')),
  clashVotes: JSON.parse(localStorage.getItem('tp5_clash_votes') || '{}'), // { [clashId]: 'A' | 'B' | 'BOTH' }
  clashNotes: JSON.parse(localStorage.getItem('tp5_clash_notes') || '{}'), // { [clashId]: "text" }
  postersShared: Number(localStorage.getItem('tp5_posters') || '0'),

  totalAns: Number(localStorage.getItem('tp3_ans') || '0'),
  totalCor: Number(localStorage.getItem('tp3_cor') || '0'),
  bestStreak: Number(localStorage.getItem('tp3_bstreak') || '0'),
  bestSurvival: Number(localStorage.getItem('tp3_bsurv') || '0'),
  dayStreak: Number(localStorage.getItem('tp3_daystreak') || '1'),
  lastPlayDate: localStorage.getItem('tp3_lastdate') || '',
  todayCount: Number(localStorage.getItem('tp3_todaycnt') || '0'),

  // Active Train filters & state
  trainTheme: 'ALL',
  trainDiff: 0,
  streak: 0,
  bCurrent: null,
  bOptions: [],
  bAnswered: false,

  // Match 4x4 state
  mItems: [],
  mSelLeft: null,
  mMatchedIds: new Set(),
  mErrors: 0,

  // Recall / SRS state
  rCurrent: null,
  rRevealed: false,

  // Exam state
  exActive: false,
  exType: 'placement',
  exIdx: 0,
  exTotal: 12,
  exDiff: 2,
  exStreak: 0,
  exHearts: 3,
  exSeen: new Set(),
  exLog: [],
  exCur: null,
  exCurMode: 'blank',
  exQStart: 0,
  exAnswered: false,

  // #2 Dilemma Arena state (Scenarios v2 + Legacy Classic)
  dilActive: false,
  v2Tab: 'live', // 'live' | 'chains' | 'hypocrite' | 'classic'
  v2Queue: [],
  v2Idx: 0,
  v2Cur: null,
  v2Choices: [],
  v2TriedIndices: new Set(),
  v2Resolved: false,
  v2FirstAttemptDone: false,
  v2ActiveChainId: null,
  v2ChainSession: { firstTryRight: 0, trapsHit: 0, stepsDone: new Set() },

  dilCat: 'ALL',
  dilOrder: [],
  dilIdx: 0,
  dilCur: null,
  dilOptions: [],
  dilAnswered: false,

  // #4 Clash Arena state
  clashActive: false,
  clashIdx: 0,

  // #7 Poster Studio state
  posterMode: 'single', // 'single' | 'clash'
  posterProverbId: null,
  posterClashId: null,
  posterPalette: localStorage.getItem('tp5_pal') || 'indigo',

  // Library state
  libQuery: '',
  libTheme: 'ALL',
  libFidel: 'ALL',
  libDiff: 0,
  libStatus: 'all',
  libLimit: 60,
  noteModalId: null,
};

/* ==================== AUDIO, HAPTICS & NATIVE BRIDGE ==================== */
let audioCtx = null;
function playKrar(idx = 0, dur = 0.14) {
  if (!state.soundOn) return;
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    if (!audioCtx) audioCtx = new Ctx();
    const osc = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    osc.type = 'triangle';
    osc.frequency.value = KRAR_NOTES[Math.min(idx, KRAR_NOTES.length - 1)];
    g.gain.setValueAtTime(0.09, audioCtx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + dur);
    osc.connect(g); g.connect(audioCtx.destination);
    osc.start(); osc.stop(audioCtx.currentTime + dur);
  } catch (_) {}
}
function playWrong() {
  if (!state.soundOn) return;
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    if (!audioCtx) audioCtx = new Ctx();
    const osc = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(175, audioCtx.currentTime);
    osc.frequency.linearRampToValueAtTime(125, audioCtx.currentTime + 0.15);
    g.gain.setValueAtTime(0.05, audioCtx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + 0.17);
    osc.connect(g); g.connect(audioCtx.destination);
    osc.start(); osc.stop(audioCtx.currentTime + 0.17);
  } catch (_) {}
}
function playFanfare() {
  if (!state.soundOn) return;
  [0, 2, 4, 7].forEach((n, i) => setTimeout(() => playKrar(n, 0.22), i * 85));
}
function buzz(ms = 16) { try { if (navigator.vibrate) navigator.vibrate(ms); } catch (_) {} }

function nativeBridge() {
  return window.ProverbsAndroid || window.AndroidBridge || null;
}
function nativeShareText(title, text) {
  const webUrl = window.LEON_CONFIG?.apps?.proverbs?.webUrl || 'https://tigrigna-heritage-hub.web.app/';
  if (window.LeonShareText) {
    window.LeonShareText({ title, text, url: webUrl, onToast: toast });
    return;
  }
  const b = nativeBridge();
  if (b && b.shareText) {
    b.shareText(title, `${text}\n\n${webUrl}`);
  } else if (navigator.share) {
    navigator.share({ title, text: `${text}\n\n${webUrl}` }).catch(() => {});
  } else if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(`${text}\n\n${webUrl}`).then(() => toast('📋 ተቐዲሑ! (Copied!)'));
  } else {
    toast(text);
  }
}

function nativeSendEmail(to, subject, body) {
  const b = nativeBridge();
  if (b && b.sendEmail) {
    b.sendEmail(to, subject, body);
  } else {
    const url = `mailto:${encodeURIComponent(to)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
    window.location.href = url;
  }
}

function toast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(window._tT);
  window._tT = setTimeout(() => el.classList.add('hidden'), 2000);
}

function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function esc(s) {
  return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function todayStr() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function dayHash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

function persist() {
  localStorage.setItem('tp3_mastered', JSON.stringify(Array.from(state.mastered)));
  localStorage.setItem('tp3_saved', JSON.stringify(Array.from(state.saved)));
  localStorage.setItem('tp4_spoken', JSON.stringify(Array.from(state.spoken)));
  localStorage.setItem('tp4_srs', JSON.stringify(state.srs));
  localStorage.setItem('tp4_notes', JSON.stringify(state.notes));
  if (state.evalProfile) localStorage.setItem('tp4_eval', JSON.stringify(state.evalProfile));
  localStorage.setItem('tp3_medals', JSON.stringify(Array.from(state.unlockedMedals)));
  localStorage.setItem('tp5_user_proverbs', JSON.stringify(state.userProverbs));
  localStorage.setItem('tp5_dilemmas', JSON.stringify(Array.from(state.dilemmasSolved)));
  localStorage.setItem('tp5_v2_solved', JSON.stringify(Array.from(state.v2Solved)));
  localStorage.setItem('tp5_v2_first_try', JSON.stringify(Array.from(state.v2FirstTryRight)));
  localStorage.setItem('tp5_v2_attempted', JSON.stringify(Array.from(state.v2Attempted)));
  localStorage.setItem('tp5_clash_votes', JSON.stringify(state.clashVotes));
  localStorage.setItem('tp5_clash_notes', JSON.stringify(state.clashNotes));
  localStorage.setItem('tp5_posters', String(state.postersShared));
  localStorage.setItem('tp5_pal', state.posterPalette);
  localStorage.setItem('tp3_ans', String(state.totalAns));
  localStorage.setItem('tp3_cor', String(state.totalCor));
  localStorage.setItem('tp3_bstreak', String(state.bestStreak));
  localStorage.setItem('tp3_bsurv', String(state.bestSurvival));
  localStorage.setItem('tp3_daystreak', String(state.dayStreak));
  localStorage.setItem('tp3_lastdate', state.lastPlayDate);
  localStorage.setItem('tp3_todaycnt', String(state.todayCount));
  localStorage.setItem('tp3_sound', state.soundOn ? '1' : '0');
}

function syncDaily() {
  const t = todayStr();
  if (state.lastPlayDate && state.lastPlayDate !== t) {
    const diff = Math.round((new Date(t + 'T00:00:00') - new Date(state.lastPlayDate + 'T00:00:00')) / 86400000);
    state.dayStreak = diff === 1 ? state.dayStreak + 1 : 1;
    state.todayCount = 0;
  }
  state.lastPlayDate = t;
  persist();
}

/* ==================== SRS & COMPLETION HELPERS ==================== */
function recordOutcome(id, grade) {
  const k = String(id);
  const cur = state.srs[k] || { box: 0, due: Date.now() };
  let nextBox = cur.box;
  if (grade === 0) nextBox = 0;
  else if (grade === 1) nextBox = Math.max(1, cur.box);
  else nextBox = Math.min(5, cur.box + 1);

  const days = SRS_DAYS[nextBox] || 0;
  state.srs[k] = { box: nextBox, due: Date.now() + days * 86400000 };

  if (grade >= 2) {
    state.mastered.add(id);
    state.totalCor += 1;
    state.streak += 1;
    if (state.streak > state.bestStreak) state.bestStreak = state.streak;
  } else if (grade === 1) {
    state.totalCor += 1;
  } else {
    state.streak = 0;
  }
  state.totalAns += 1;
  const prevToday = state.todayCount;
  state.todayCount += 1;
  if (prevToday < 5 && state.todayCount >= 5) {
    spawnWisdomCrest(true, '🎯 ዕላማ ሎሚ (5/5) ተዓዊቱ!');
    playKrar(5, 0.28);
    setTimeout(() => playKrar(7, 0.36), 130);
  }
  checkMedals();
  persist();
  updateGlobalChrome();
}

function getDueSrsIds() {
  const now = Date.now();
  return Object.entries(state.srs)
    .filter(([, v]) => v.due <= now && v.box < 5)
    .sort((a, b) => a[1].box - b[1].box || a[1].due - b[1].due)
    .map(([id]) => Number(id));
}

function checkMedals() {
  for (const m of MEDALS) {
    if (!state.unlockedMedals.has(m.id) && m.check(state)) {
      state.unlockedMedals.add(m.id);
      playFanfare();
      toast(`🏅 ሓድሽ ኒሻን: ${m.ico} ${m.name}!`);
    }
  }
}

function getRank(n) {
  let r = RANKS[0];
  for (const x of RANKS) if (n >= x.min) r = x;
  return r;
}

function getThemeLabel(tid) {
  const t = state.themeMap.get(tid);
  return t ? `${t.ico} ${t.ti}` : '🧠 ጥበብ';
}

function updateGlobalChrome() {
  const total = state.proverbs.length || 2302;
  const pct = ((state.mastered.size / total) * 100).toFixed(1);
  document.getElementById('hdrSub').textContent = `${state.mastered.size.toLocaleString()} / ${total.toLocaleString()} (${pct}%) · v5.6.1`;

  document.getElementById('dgLabel').textContent = `🎯 ዕላማ ሎሚ: ${Math.min(state.todayCount, 5)} / 5`;
  document.getElementById('dgFill').style.width = `${Math.min(100, (state.todayCount / 5) * 100)}%`;
  document.getElementById('dayStreakBadge').textContent = `🔥 ${state.dayStreak} መዓልቲ`;

  let st = STREAK_TIERS[0];
  for (const x of STREAK_TIERS) if (state.streak >= x.min) st = x;
  const pill = document.getElementById('streakRankPill');
  pill.className = `streak-rank-pill tier-${st.tier}`;
  pill.textContent = st.label;

  const bStage = document.getElementById('blankStage');
  bStage.classList.remove('aura-2', 'aura-3', 'aura-4');
  if (st.tier >= 2) bStage.classList.add(`aura-${st.tier}`);

  const dueCnt = getDueSrsIds().length;
  document.getElementById('srsTabCnt').textContent = `(${dueCnt})`;

  // Hub v5 counters
  const v2Tot = state.scenariosV2.length || 15;
  const clTot = state.clashes.length || 18;
  document.getElementById('hubDilemmaProg').textContent = `${state.v2Solved.size} / ${v2Tot}`;
  document.getElementById('hubClashProg').textContent = `${Object.keys(state.clashVotes).length} / ${clTot}`;

  if (state.evalProfile) {
    document.getElementById('coachKicker').textContent = `🏆 ደረጃኻ: ${state.evalProfile.levelName} (${state.evalProfile.score}/${state.evalProfile.total})`;
    document.getElementById('coachMsg').textContent = `ምኽሪ: ${state.evalProfile.recShort}`;
    document.getElementById('btnCoachAction').textContent = '▶ ጀምር';
    const le = document.getElementById('lastEvalBox');
    le.classList.remove('hidden');
    le.innerHTML = `<strong>ናይ መወዳእታ ውጽኢትካ:</strong> ${esc(state.evalProfile.levelName)} (${state.evalProfile.score}/${state.evalProfile.total})<br/>📌 ${esc(state.evalProfile.recShort)}`;
  } else {
    document.getElementById('coachKicker').textContent = '🧪 ደረጃኻ ገና ኣይተፈተነን';
    document.getElementById('coachMsg').textContent = '12 ሕቶታት ፈተና ደረጃ ወሲድካ ብልክዕ ዝሰማምዓካ ልምምድ ጀምር!';
    document.getElementById('btnCoachAction').textContent = '🧪 ፈትን';
  }
  document.getElementById('survBestLbl').textContent = state.bestSurvival;
}

/* ==================== DAILY 3 FOR REAL SPEECH ==================== */
function renderDailyPocket() {
  if (!state.themes.length) return;
  const seed = dayHash(todayStr());
  const theme = state.themes[seed % state.themes.length];
  const pool = state.proverbs.filter(p => p.theme === theme.id);
  const picks = [];
  for (let i = 0; i < 3 && i < pool.length; i++) {
    picks.push(pool[(seed + i * 37) % pool.length]);
  }
  const doneCnt = picks.filter(p => state.spoken.has(p.id)).length;
  document.getElementById('pocketDoneCnt').textContent = String(doneCnt);

  document.getElementById('pocketBody').innerHTML =
    `<div style="font-size:11.5px;color:var(--muted);font-weight:700">ናይ ሎሚ ዓውዲ: ${esc(theme.ico + ' ' + theme.ti)} (${esc(theme.en)})</div>` +
    picks.map(p => {
      const used = state.spoken.has(p.id);
      return `
        <div class="pocket-item">
          <div>${esc(p.full)}</div>
          <div class="pocket-actions">
            <button class="pocket-btn" onclick="openProverbPoster(${p.id})" title="ጥልፊ ስእሊ">🖼️</button>
            <button class="pocket-btn ${used ? 'used' : ''}" onclick="toggleSpoken(${p.id})">${used ? '✓' : '🗣️'}</button>
          </div>
        </div>
      `;
    }).join('') +
    `<div style="margin-top:8px;display:flex;justify-content:flex-end">
       <button type="button" class="pocket-btn" onclick="shareDailyProverbsResult()" style="width:auto;padding:5px 11px;font-size:12px">📤 ናይ ሎሚ ውጽኢት ኣካፍል</button>
     </div>`;
}

window.shareDailyProverbsResult = function() {
  const today = todayStr();
  const done = Math.min(state.todayCount, 5);
  const grid = '🟨'.repeat(done) + '⬜'.repeat(Math.max(0, 5 - done));
  nativeShareText(
    'ጥንታዊ ምስላታት · ዕለታዊ',
    `📜 ጥንታዊ ምስላታት · ${today}\nዕላማ ሎሚ: ${done}/5 · 🔥 ${state.dayStreak} መዓልቲ\n${grid}`
  );
};

window.toggleSpoken = function(id) {
  if (state.spoken.has(id)) {
    state.spoken.delete(id);
  } else {
    state.spoken.add(id);
    state.mastered.add(id);
    playKrar(5);
    toast('🗣️ ብሉጽ! ኣብ ዕለታዊ ዘረባኻ ተመዝጊቡ!');
  }
  checkMedals();
  persist();
  renderDailyPocket();
  updateGlobalChrome();
  if (state.activeTab === 'library') renderLibrary();
  if (state.activeTab === 'atlas') renderAtlas();
};

/* ==================== TRAINING POOL SELECTOR ==================== */
function getFilteredPool(coupletsOnly = false) {
  let pool = coupletsOnly ? state.couplets : state.proverbs;
  if (state.trainTheme !== 'ALL') pool = pool.filter(p => p.theme === state.trainTheme);
  if (state.trainDiff > 0) pool = pool.filter(p => p.diff === state.trainDiff);
  if (!pool.length) pool = coupletsOnly ? state.couplets : state.proverbs;
  return pool;
}

function pickSmartProverb(coupletsOnly = false, excludeId = null) {
  const pool = getFilteredPool(coupletsOnly);
  const unseen = pool.filter(p => !state.mastered.has(p.id) && p.id !== excludeId);
  const src = unseen.length ? unseen : pool.filter(p => p.id !== excludeId);
  if (!src.length) return pool[0];
  return src[Math.floor(Math.random() * src.length)];
}

/* ==================== TIER 1: RHYMING BLANK ==================== */
function loadBlankQuestion() {
  const prevId = state.bCurrent ? state.bCurrent.id : null;
  const p = pickSmartProverb(false, prevId);
  state.bCurrent = p;
  state.bAnswered = false;
  state.bOptions = shuffle([
    { text: p.a, ok: true },
    { text: p.b, ok: false },
    { text: p.c, ok: false },
  ]);

  document.getElementById('bThemePill').textContent = getThemeLabel(p.theme);
  document.getElementById('bDiffPill').textContent = DIFF_LABELS[p.diff] || 'ማእከላይ';
  document.getElementById('bNumPill').textContent = `#${p.id}`;
  document.getElementById('bHintLine').classList.add('hidden');
  document.getElementById('bFeedback').classList.add('hidden');
  document.getElementById('bTools').classList.remove('hidden');

  const qHtml = esc(p.q).replace(/____/, '<span id="bSlot" class="blank-slot">_____</span>');
  document.getElementById('bQuestion').innerHTML = qHtml;

  const optBox = document.getElementById('bOptions');
  optBox.innerHTML = '';
  state.bOptions.forEach((opt, i) => {
    const btn = document.createElement('button');
    btn.className = 'opt-btn';
    btn.innerHTML = `<span class="opt-ltr">${OPT_LETTERS[i]}</span><span>${esc(opt.text)}</span>`;
    btn.onclick = () => answerBlank(i);
    optBox.appendChild(btn);
  });
}

function spawnWisdomCrest(ok, customMsg = '') {
  const el = document.createElement('div');
  el.className = `wisdom-crest-fx ${ok ? 'ok' : 'bad'}`;
  if (customMsg) {
    el.textContent = customMsg;
  } else if (ok) {
    const praises = ['✦ ቅኑዕ ጥበብ! ✦', '🌿 ብሉጽ ኣበሃህላ!', '📜 ወርቂ ምስላ!'];
    el.textContent = praises[Math.floor(Math.random() * praises.length)];
  } else {
    el.textContent = '📜 ኣስተውዕል · ናብ ክለሳ ተወሲኹ';
  }
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 1320);

  const stage = document.querySelector('#tab-train .quiz-card, #tab-train .stage-card, #bCard');
  if (stage) {
    stage.classList.remove('proverb-bloom-ok', 'proverb-bloom-bad');
    void stage.offsetWidth;
    stage.classList.add(ok ? 'proverb-bloom-ok' : 'proverb-bloom-bad');
  }
}

function answerBlank(idx) {
  if (state.bAnswered || !state.bCurrent) return;
  state.bAnswered = true;
  const p = state.bCurrent;
  const ok = state.bOptions[idx].ok;

  const slot = document.getElementById('bSlot');
  if (slot) {
    slot.textContent = p.a;
    slot.classList.add(ok ? 'filled-ok' : 'filled-bad');
  }
  document.querySelectorAll('#bOptions .opt-btn').forEach((b, i) => {
    if (state.bOptions[i].ok) b.classList.add('correct');
    else if (i === idx) b.classList.add('wrong');
  });

  recordOutcome(p.id, ok ? 2 : 0);
  if (ok) {
    playKrar(Math.min(7, state.streak - 1));
    setTimeout(() => playKrar(Math.min(7, state.streak + 1), 0.2), 95);
    buzz(15);
    spawnWisdomCrest(true);
  } else {
    playWrong();
    buzz(35);
    spawnWisdomCrest(false);
  }

  const fb = document.getElementById('bFeedback');
  fb.classList.remove('hidden', 'ok', 'bad');
  fb.classList.add(ok ? 'ok' : 'bad');
  document.getElementById('bFbHead').textContent = ok ? '✓ ቅኑዕ መልሲ!' : '✗ ጌጋ — ኣብ SRS ክለሳ ተወሲኹ';
  document.getElementById('bFbFull').textContent = p.full;
  const userNote = state.notes[String(p.id)];
  const noteEl = document.getElementById('bFbUserNote');
  if (userNote) {
    noteEl.textContent = `✍️ ${userNote}`;
    noteEl.classList.remove('hidden');
  } else {
    noteEl.classList.add('hidden');
  }
  document.getElementById('bBtnSpoken').classList.toggle('on', state.spoken.has(p.id));
  document.getElementById('bBtnNote').classList.toggle('on', Boolean(userNote));
  document.getElementById('bBtnSave').textContent = state.saved.has(p.id) ? '★ ተዓቂቡ' : '☆ ዓቅብ';
  document.getElementById('bTools').classList.add('hidden');
}

/* ==================== TIER 2: 4x4 COUPLET MATCH ==================== */
function loadMatchRound() {
  const pool = getFilteredPool(true);
  const unseen = pool.filter(p => !state.mastered.has(p.id));
  const src = shuffle(unseen.length >= 4 ? unseen : pool);
  state.mItems = src.slice(0, 4);
  state.mSelLeft = null;
  state.mMatchedIds = new Set();
  state.mErrors = 0;

  document.getElementById('mMatched').textContent = '0 / 4';
  document.getElementById('mErrors').textContent = '0';
  document.getElementById('matchDoneBar').classList.add('hidden');

  const leftCol = document.getElementById('matchLeft');
  const rightCol = document.getElementById('matchRight');
  leftCol.innerHTML = '';
  rightCol.innerHTML = '';

  const leftOrder = shuffle(state.mItems);
  // Guarantee a strict random derangement so NO match ever sits directly across from its pair!
  let rightOrder = shuffle(state.mItems);
  if (state.mItems.length > 1) {
    let tries = 0;
    while (rightOrder.some((p, i) => p.id === leftOrder[i].id) && tries < 64) {
      rightOrder = shuffle(state.mItems);
      tries += 1;
    }
    if (rightOrder.some((p, i) => p.id === leftOrder[i].id)) {
      rightOrder = leftOrder.slice(1).concat(leftOrder[0]);
    }
  }

  leftOrder.forEach(p => {
    const b = document.createElement('button');
    b.className = 'match-tile';
    b.dataset.id = String(p.id);
    b.textContent = p.h1 + '…';
    b.onclick = () => {
      if (state.mMatchedIds.has(p.id)) return;
      state.mSelLeft = p.id;
      document.querySelectorAll('#matchLeft .match-tile').forEach(x => x.classList.toggle('selected', x.dataset.id === String(p.id)));
      playKrar(0, 0.08);
    };
    leftCol.appendChild(b);
  });

  rightOrder.forEach(p => {
    const b = document.createElement('button');
    b.className = 'match-tile';
    b.dataset.id = String(p.id);
    b.textContent = '…' + p.h2;
    b.onclick = () => {
      if (state.mMatchedIds.has(p.id) || state.mSelLeft === null) return;
      if (state.mSelLeft === p.id) {
        state.mMatchedIds.add(p.id);
        document.querySelector(`#matchLeft .match-tile[data-id="${p.id}"]`).classList.add('matched');
        document.querySelector(`#matchLeft .match-tile[data-id="${p.id}"]`).classList.remove('selected');
        b.classList.add('matched');
        state.mSelLeft = null;
        recordOutcome(p.id, 2);
        playKrar(state.mMatchedIds.size + 1);
        buzz(15);
        document.getElementById('mMatched').textContent = `${state.mMatchedIds.size} / 4`;
        if (state.mMatchedIds.size === state.mItems.length) {
          playFanfare();
          document.getElementById('matchDoneBar').classList.remove('hidden');
        }
      } else {
        state.mErrors += 1;
        document.getElementById('mErrors').textContent = String(state.mErrors);
        b.classList.add('shake');
        playWrong(); buzz(35);
        setTimeout(() => b.classList.remove('shake'), 420);
      }
    };
    rightCol.appendChild(b);
  });
}

/* ==================== TIER 3 & 4: ZERO-CHOICE ACTIVE RECALL & SRS ==================== */
function loadRecallCard(isSrsMode = false) {
  const exp = document.getElementById('recallExplain');
  exp.innerHTML = isSrsMode
    ? '🧠 <strong>ክለሳ SRS:</strong> ሎሚ ክትክልሶም ዘለካ ምስላታት — መጀመርታ ብቃልካ ዘክሮም፡ ድሕሪኡ ገምግም!'
    : '🗣️ <strong>ብዘይ ምርጫ ቀጽሎ!</strong> ነቲ 2ይ ክፋል ብቃልካ በሎ፡ ድሕሪኡ «መልሲ ርአ» ጠዊቕካ ብሓቂ ገምግም!';

  let p = null;
  if (isSrsMode) {
    const due = getDueSrsIds();
    const pickId = due.find(id => state.byId.has(id) && (!state.rCurrent || id !== state.rCurrent.id)) || due[0];
    p = pickId ? state.byId.get(pickId) : null;
  } else {
    p = pickSmartProverb(true, state.rCurrent ? state.rCurrent.id : null);
  }

  if (!p) {
    document.getElementById('recallEmpty').classList.remove('hidden');
    document.getElementById('recallCardWrap').classList.add('hidden');
    return;
  }

  document.getElementById('recallEmpty').classList.add('hidden');
  document.getElementById('recallCardWrap').classList.remove('hidden');

  state.rCurrent = p;
  state.rRevealed = false;
  const srsInfo = state.srs[String(p.id)];
  const curBox = srsInfo ? srsInfo.box : 0;

  document.getElementById('rThemePill').textContent = getThemeLabel(p.theme);
  document.getElementById('rDiffPill').textContent = DIFF_LABELS[p.diff] || 'ማእከላይ';
  document.getElementById('rSrsPill').textContent = srsInfo ? `SRS Box ${curBox}/5` : 'ሓድሽ';

  document.getElementById('rFirstHalf').textContent = p.h1 ? `${p.h1}፡ _____` : p.q;
  document.getElementById('rFullText').textContent = p.full;

  const noteBox = document.getElementById('rNotePreview');
  if (state.notes[String(p.id)]) {
    noteBox.textContent = '✍️ ' + state.notes[String(p.id)];
    noteBox.classList.remove('hidden');
  } else {
    noteBox.classList.add('hidden');
  }

  const nextDays = SRS_DAYS[Math.min(5, curBox + 1)] || 3;
  document.getElementById('gNextInt').textContent = `ድሕሪ ${nextDays} መዓልቲ`;

  document.getElementById('rAnswerBox').classList.add('hidden');
  document.getElementById('recallGradeBar').classList.add('hidden');
  document.getElementById('recallPostRow').classList.add('hidden');
  document.getElementById('btnRevealRecall').classList.remove('hidden');
  document.getElementById('rBtnSpoken').classList.toggle('on', state.spoken.has(p.id));
  document.getElementById('rBtnSave').textContent = state.saved.has(p.id) ? '★ ተዓቂቡ' : '☆ ዓቅብ';
}

/* ==================== TAB 2 VIEW HELPER ==================== */
function showTab2View(viewId) {
  ['examHub', 'dilemmaArena', 'clashArena', 'examArena', 'examResult'].forEach(id => {
    document.getElementById(id).classList.toggle('hidden', id !== viewId);
  });
  state.dilActive = (viewId === 'dilemmaArena');
  state.clashActive = (viewId === 'clashArena');
  state.exActive = (viewId === 'examArena');
  document.getElementById('mainContent').scrollTop = 0;
}

/* ==================== #2 SCENARIOS v2 ENGINE (LIVE + CHAINS + EXPOSE HYPOCRITE + CLASSIC) ==================== */
function indexV2Chains() {
  const byChain = new Map();
  for (const card of state.scenariosV2) {
    if (card.chain && card.chain.id) {
      if (!byChain.has(card.chain.id)) {
        byChain.set(card.chain.id, {
          id: card.chain.id,
          title: card.chain.title,
          total: card.chain.total,
          cards: [],
        });
      }
      byChain.get(card.chain.id).cards.push(card);
    }
  }
  state.v2Chains = Array.from(byChain.values()).map(ch => {
    ch.cards.sort((a, b) => (a.chain.step || 0) - (b.chain.step || 0));
    return ch;
  });
}

function getV2FirstTryAccuracyPct() {
  if (!state.v2Attempted.size) return 0;
  return Math.round((state.v2FirstTryRight.size / state.v2Attempted.size) * 100);
}

function updateV2Hud(progText) {
  document.getElementById('dilProg').textContent = progText;
  const acc = getV2FirstTryAccuracyPct();
  document.getElementById('dilCtxPill').textContent = state.v2Attempted.size
    ? `🎯 1ይ ፈተነ: ${state.v2FirstTryRight.size}/${state.v2Attempted.size} (${acc}%)`
    : '🎯 1ይ ፈተነ: —';
}

function startDilemmas() {
  showTab2View('dilemmaArena');
  if (state.scenariosV2.length) {
    setV2Tab('live');
  } else {
    setV2Tab('classic');
  }
}

function setV2Tab(tabName) {
  state.v2Tab = tabName;
  document.querySelectorAll('#v2SubTabs .v2-tab').forEach(b => {
    b.classList.toggle('active', b.dataset.v2tab === tabName);
  });

  const isClassic = (tabName === 'classic');
  document.getElementById('v2View').classList.toggle('hidden', isClassic);
  document.getElementById('v1ClassicView').classList.toggle('hidden', !isClassic);

  if (isClassic) {
    buildDilemmaCatChips();
    rebuildDilemmaQueue();
    renderDilemma();
    return;
  }

  document.getElementById('v2ChainSummary').classList.add('hidden');

  if (tabName === 'chains') {
    state.v2ActiveChainId = null;
    document.getElementById('v2ChainPicker').classList.remove('hidden');
    document.getElementById('v2CardWrap').classList.add('hidden');
    renderV2ChainPicker();
    return;
  }

  document.getElementById('v2ChainPicker').classList.add('hidden');
  document.getElementById('v2CardWrap').classList.remove('hidden');
  document.getElementById('v2ChainHeader').classList.add('hidden');

  const pool = tabName === 'hypocrite'
    ? state.scenariosV2.filter(c => c.mode === 'expose_hypocrite')
    : state.scenariosV2.filter(c => c.mode === 'standard' || c.mode === 'micro_fable');

  const unsolved = pool.filter(c => !state.v2Solved.has(c.id));
  const solved = pool.filter(c => state.v2Solved.has(c.id));
  state.v2Queue = [...unsolved, ...solved];
  state.v2Idx = 0;
  renderV2Card();
}

function renderV2ChainPicker() {
  const list = document.getElementById('v2ChainList');
  const totalChains = state.v2Chains.length;
  updateV2Hud(`🎬 ${totalChains} ተኸታተልቲ ዛንታታት`);

  list.innerHTML = state.v2Chains.map(ch => {
    const doneCnt = ch.cards.filter(c => state.v2Solved.has(c.id)).length;
    const firstScene = ch.cards[0] ? ch.cards[0].scene.slice(0, 92) + '…' : '';
    return `
      <div class="v2-chain-card" data-chain-id="${esc(ch.id)}" role="button" tabindex="0">
        <div class="v2-chain-card-top">
          <span class="v5-badge" style="margin:0">🎬 ${ch.total} ክፋላት</span>
          <span class="v5-badge" style="margin:0">✓ ${doneCnt} / ${ch.total}</span>
        </div>
        <h3>${esc(ch.title)}</h3>
        <p>${esc(firstScene)}</p>
        <span class="v5-cta">${doneCnt >= ch.total ? '🔄 ነዚ ዛንታ ድገሞ' : '▶ ዛንታ ጀምር (1 / ' + ch.total + ')'}</span>
      </div>
    `;
  }).join('');

  list.querySelectorAll('.v2-chain-card').forEach(el => {
    el.onclick = () => startV2Chain(el.dataset.chainId);
  });
}

function startV2Chain(chainId) {
  const ch = state.v2Chains.find(x => x.id === chainId);
  if (!ch || !ch.cards.length) return;
  state.v2ActiveChainId = chainId;
  state.v2Queue = ch.cards.slice();
  state.v2Idx = 0;
  state.v2ChainSession = { firstTryRight: 0, trapsHit: 0, stepsDone: new Set() };

  document.getElementById('v2ChainPicker').classList.add('hidden');
  document.getElementById('v2ChainSummary').classList.add('hidden');
  document.getElementById('v2CardWrap').classList.remove('hidden');
  renderV2Card();
}

function renderV2ChainStepper(card) {
  const hdr = document.getElementById('v2ChainHeader');
  if (!card || !card.chain) {
    hdr.classList.add('hidden');
    return;
  }
  hdr.classList.remove('hidden');
  document.getElementById('v2ChainTitle').textContent = card.chain.title;
  const pillsEl = document.getElementById('v2ChainSteps');
  const html = [];
  for (let s = 1; s <= card.chain.total; s++) {
    const isCur = s === card.chain.step;
    const isDone = s < card.chain.step || state.v2ChainSession.stepsDone.has(s);
    const cls = isCur ? 'cur' : (isDone ? 'done' : '');
    html.push(`<span class="v2-step-pill ${cls}">${s}/${card.chain.total}</span>`);
    if (s < card.chain.total) html.push('<span style="font-size:10px;color:var(--muted)">→</span>');
  }
  pillsEl.innerHTML = html.join('');
}

function renderV2Card() {
  if (!state.v2Queue.length) return;
  const total = state.v2Queue.length;
  const card = state.v2Queue[state.v2Idx % total];
  state.v2Cur = card;
  state.v2TriedIndices = new Set();
  state.v2Resolved = false;
  state.v2FirstAttemptDone = false;

  // ALWAYS Fisher-Yates shuffle the 4 choices at runtime!
  state.v2Choices = shuffle(card.choices.map(c => ({ ...c })));

  // HUD & Progress bar
  if (card.chain) {
    updateV2Hud(`${card.chain.title} · ${card.chain.step} / ${card.chain.total}`);
    document.getElementById('v2BarFill').style.width = `${((card.chain.step - 1) / card.chain.total) * 100}%`;
    renderV2ChainStepper(card);
  } else {
    const solvedInTab = state.v2Queue.filter(c => state.v2Solved.has(c.id)).length;
    const lbl = state.v2Tab === 'hypocrite' ? 'ኣቃልዖ!' : 'ኣጋጣሚ';
    updateV2Hud(`${lbl} ${(state.v2Idx % total) + 1} / ${total}`);
    document.getElementById('v2BarFill').style.width = `${(solvedInTab / total) * 100}%`;
    renderV2ChainStepper(null);
  }

  // Stage styling & zero-spoiler scene + prompt
  const stageBox = document.getElementById('v2StageBox');
  stageBox.classList.toggle('hypocrite-stage', card.mode === 'expose_hypocrite');
  document.getElementById('v2Kicker').textContent = V2_MODE_KICKERS[card.mode] || V2_MODE_KICKERS.standard;
  document.getElementById('v2FirstTryBadge').classList.toggle('hidden', !state.v2FirstTryRight.has(card.id));
  document.getElementById('v2SceneText').textContent = card.scene;
  document.getElementById('v2PromptText').textContent = card.prompt;

  // Expose the Hypocrite: lookup villain's misused proverb strictly from proverbs.json!
  const hypBox = document.getElementById('v2HypocriteBox');
  if (card.mode === 'expose_hypocrite' && card.hypocrite_pid) {
    const hypP = state.byId.get(card.hypocrite_pid);
    document.getElementById('v2HypocriteQuote').textContent = hypP ? `«${hypP.full}»` : '';
    hypBox.classList.remove('hidden');
  } else {
    hypBox.classList.add('hidden');
  }

  // Reset Reaction Card
  const rCard = document.getElementById('v2ReactionCard');
  rCard.className = 'v2-reaction-card hidden';
  document.getElementById('v2BullseyeReveal').classList.add('hidden');
  document.getElementById('v2TrapActions').classList.add('hidden');
  document.getElementById('v2DoneActions').classList.add('hidden');

  // Render 4 shuffled proverb buttons (lookup strictly from proverbs.json by pid!)
  const optBox = document.getElementById('v2Options');
  optBox.innerHTML = '';
  state.v2Choices.forEach((choice, i) => {
    const prov = state.byId.get(choice.pid);
    const provText = prov ? prov.full : `#${choice.pid}`;
    const btn = document.createElement('button');
    btn.className = 'opt-btn v2-opt-btn';
    btn.dataset.idx = String(i);
    btn.innerHTML = `
      <div class="v2-opt-main">
        <span class="opt-ltr">${V2_OPT_LETTERS[i]}</span>
        <span>${esc(provText)}</span>
      </div>
    `;
    btn.onclick = () => pickV2Choice(i);
    optBox.appendChild(btn);
  });
}

function getV2BullseyeChoice() {
  if (!state.v2Choices.length) return null;
  const idx = state.v2Choices.findIndex(c => c.role === 'bullseye');
  return idx >= 0 ? { idx, choice: state.v2Choices[idx] } : null;
}

function markV2OptionButton(idx, choice) {
  const btn = document.querySelector(`#v2Options .opt-btn[data-idx="${idx}"]`);
  if (!btn) return;
  btn.classList.remove('v2-bullseye', 'v2-theme_trap', 'v2-tone_trap', 'v2-keyword_bait');
  btn.classList.add(`v2-${choice.role}`);
  const meta = V2_ROLE_META[choice.role] || V2_ROLE_META.keyword_bait;
  let badge = btn.querySelector('.v2-opt-badge');
  if (!badge) {
    badge = document.createElement('span');
    badge.className = 'v2-opt-badge';
    btn.appendChild(badge);
  }
  badge.textContent = meta.short;
}

function showV2Reaction(choice, isResolvedNow) {
  const meta = V2_ROLE_META[choice.role] || V2_ROLE_META.keyword_bait;
  const rCard = document.getElementById('v2ReactionCard');
  rCard.className = `v2-reaction-card role-${choice.role}`;

  const pill = document.getElementById('v2RolePill');
  pill.className = `v2-role-pill role-${choice.role}`;
  pill.textContent = meta.pill;

  document.getElementById('v2ReactionText').textContent = choice.reaction;

  const bullInfo = getV2BullseyeChoice();
  const bullP = bullInfo ? state.byId.get(bullInfo.choice.pid) : null;

  if (isResolvedNow) {
    document.getElementById('v2TrapActions').classList.add('hidden');
    document.getElementById('v2DoneActions').classList.remove('hidden');
    if (bullP) {
      document.getElementById('v2BullseyeProverb').textContent = `«${bullP.full}»`;
      document.getElementById('v2BullseyeReveal').classList.remove('hidden');
      document.getElementById('v2BtnSpoken').classList.toggle('on', state.spoken.has(bullP.id));
    }
    const isLastChainStep = Boolean(state.v2Cur && state.v2Cur.chain && state.v2Cur.chain.step >= state.v2Cur.chain.total);
    document.getElementById('v2BtnNext').textContent = isLastChainStep
      ? '🏆 ውጽኢት ዛንታ ርአ →'
      : (state.v2Cur && state.v2Cur.chain ? `ቀጻሊ ክፋል (${state.v2Cur.chain.step + 1}/${state.v2Cur.chain.total}) →` : 'ቀጻሊ ኣጋጣሚ →');
  } else {
    document.getElementById('v2BullseyeReveal').classList.add('hidden');
    document.getElementById('v2TrapActions').classList.remove('hidden');
    document.getElementById('v2DoneActions').classList.add('hidden');
  }
  rCard.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

function pickV2Choice(idx) {
  const card = state.v2Cur;
  if (!card) return;
  const choice = state.v2Choices[idx];
  if (!choice) return;

  const isBullseye = (choice.role === 'bullseye');
  const bullInfo = getV2BullseyeChoice();
  const bullPid = bullInfo ? bullInfo.choice.pid : choice.pid;

  // Record FIRST-TRY accuracy separately for score & streaks!
  if (!state.v2FirstAttemptDone) {
    state.v2FirstAttemptDone = true;
    state.v2Attempted.add(card.id);
    if (isBullseye) {
      state.v2FirstTryRight.add(card.id);
      if (card.chain) state.v2ChainSession.firstTryRight += 1;
      document.getElementById('v2FirstTryBadge').classList.remove('hidden');
    }
    recordOutcome(bullPid, isBullseye ? 2 : 0);
  }

  if (!isBullseye && !state.v2TriedIndices.has(idx) && card.chain) {
    state.v2ChainSession.trapsHit += 1;
  }
  state.v2TriedIndices.add(idx);
  markV2OptionButton(idx, choice);

  if (isBullseye) {
    state.v2Resolved = true;
    state.v2Solved.add(card.id);
    if (card.chain) {
      state.v2ChainSession.stepsDone.add(card.chain.step);
      renderV2ChainStepper(card);
      document.getElementById('v2BarFill').style.width = `${(card.chain.step / card.chain.total) * 100}%`;
    } else {
      const solvedInTab = state.v2Queue.filter(c => state.v2Solved.has(c.id)).length;
      document.getElementById('v2BarFill').style.width = `${(solvedInTab / state.v2Queue.length) * 100}%`;
    }
    playKrar(Math.min(7, state.streak + 1));
    buzz(16);
    persist();
    updateGlobalChrome();
  } else {
    playWrong();
    buzz(32);
  }

  updateV2Hud(
    card.chain
      ? `${card.chain.title} · ${card.chain.step} / ${card.chain.total}`
      : `${state.v2Tab === 'hypocrite' ? 'ኣቃልዖ!' : 'ኣጋጣሚ'} ${(state.v2Idx % state.v2Queue.length) + 1} / ${state.v2Queue.length}`
  );
  showV2Reaction(choice, state.v2Resolved);
}

function revealV2Bullseye() {
  const card = state.v2Cur;
  const bullInfo = getV2BullseyeChoice();
  if (!card || !bullInfo) return;

  if (!state.v2FirstAttemptDone) {
    state.v2FirstAttemptDone = true;
    state.v2Attempted.add(card.id);
    recordOutcome(bullInfo.choice.pid, 0);
  }
  state.v2Resolved = true;
  state.v2Solved.add(card.id);
  if (card.chain) {
    state.v2ChainSession.stepsDone.add(card.chain.step);
    renderV2ChainStepper(card);
    document.getElementById('v2BarFill').style.width = `${(card.chain.step / card.chain.total) * 100}%`;
  }
  markV2OptionButton(bullInfo.idx, bullInfo.choice);
  playKrar(3, 0.14);
  persist();
  updateGlobalChrome();
  showV2Reaction(bullInfo.choice, true);
}

function advanceV2Card() {
  const card = state.v2Cur;
  if (card && card.chain) {
    if (state.v2Idx + 1 >= state.v2Queue.length) {
      showV2ChainSummary();
      return;
    }
    state.v2Idx += 1;
    renderV2Card();
    return;
  }
  state.v2Idx = (state.v2Idx + 1) % Math.max(1, state.v2Queue.length);
  renderV2Card();
}

function showV2ChainSummary() {
  const ch = state.v2Chains.find(x => x.id === state.v2ActiveChainId);
  if (!ch) { setV2Tab('chains'); return; }

  playFanfare();
  document.getElementById('v2CardWrap').classList.add('hidden');
  document.getElementById('v2ChainSummary').classList.remove('hidden');

  const fRight = state.v2ChainSession.firstTryRight;
  const tot = ch.cards.length;
  document.getElementById('v2SumTitle').textContent = ch.title;
  document.getElementById('v2SumFirst').textContent = `${fRight} / ${tot}`;
  document.getElementById('v2SumTraps').textContent = String(state.v2ChainSession.trapsHit);
  document.getElementById('v2SumIco').textContent = fRight === tot ? '👑' : (fRight >= 2 ? '🏆' : '🎬');
  document.getElementById('v2SumRank').textContent = fRight === tot ? 'ሊቀ ጥበብ' : (fRight >= 2 ? 'ብሉጽ' : 'ተለማማዲ');

  const provBox = document.getElementById('v2SumProverbs');
  provBox.innerHTML = ch.cards.map(c => {
    const bc = c.choices.find(x => x.role === 'bullseye');
    const p = bc ? state.byId.get(bc.pid) : null;
    if (!p) return '';
    return `
      <div class="v2-sum-item">
        <span>${c.chain.step}. «${esc(p.full)}»</span>
        <button class="pocket-btn" onclick="openProverbPoster(${p.id})" title="ጥልፊ ስእሊ">🖼️</button>
      </div>
    `;
  }).join('');
}

/* ==================== LEGACY CLASSIC SCENARIOS (Backward-Compatible, #64 & #83 suppressed) ==================== */
function buildDilemmaCatChips() {
  const strip = document.getElementById('dilCatStrip');
  const cats = state.scenarioCats.length ? state.scenarioCats : [{ id: 'ALL', ti: '🌍 ኩሉ' }];
  strip.innerHTML = cats.map(c => {
    const cnt = c.id === 'ALL' ? state.scenarios.length : state.scenarios.filter(s => s.cat === c.id).length;
    return `<button class="f-chip ${state.dilCat === c.id ? 'active' : ''}" data-dcat="${c.id}">${esc(c.ti)} (${cnt})</button>`;
  }).join('');
  strip.querySelectorAll('.f-chip').forEach(b => {
    b.onclick = () => {
      state.dilCat = b.dataset.dcat;
      buildDilemmaCatChips();
      rebuildDilemmaQueue();
      renderDilemma();
    };
  });
}

function rebuildDilemmaQueue() {
  const pool = state.dilCat === 'ALL'
    ? state.scenarios
    : state.scenarios.filter(s => s.cat === state.dilCat);
  const unsolved = shuffle(pool.filter(s => !state.dilemmasSolved.has(s.id)));
  const solved = shuffle(pool.filter(s => state.dilemmasSolved.has(s.id)));
  state.dilOrder = [...unsolved, ...solved];
  state.dilIdx = 0;
}

function renderDilemma() {
  const total = state.dilOrder.length;
  if (!total) return;
  const sc = state.dilOrder[state.dilIdx % total];
  state.dilCur = sc;
  state.dilAnswered = false;

  const ansP = state.byId.get(sc.pid);
  const d1 = state.byId.get(sc.d[0]);
  const d2 = state.byId.get(sc.d[1]);
  state.dilOptions = shuffle([
    { p: ansP, ok: true },
    { p: d1, ok: false },
    { p: d2, ok: false },
  ].filter(x => x.p));

  const solvedInPool = state.dilOrder.filter(s => state.dilemmasSolved.has(s.id)).length;
  document.getElementById('dilProg').textContent = `ኩነት ${(state.dilIdx % total) + 1} / ${total} (ዝተመለሱ: ${solvedInPool})`;
  document.getElementById('dilCtxPill').textContent = sc.ctx;
  document.getElementById('dilKicker').textContent = sc.news
    ? '📰 ኣብ ሓዳስ ኤርትራ ዝተራእየ ህያው ምስላ — ኣብዚ ኩነት እንታይ ምበልካ?'
    : '🎭 ናይ ሓቂ ኩነት — ኣብዚ ኣጋጣሚ ኣየናይ ምስላ ምበልካ?';
  document.getElementById('dilBarFill').style.width = `${(solvedInPool / total) * 100}%`;
  document.getElementById('dilSituation').textContent = sc.sit;
  document.getElementById('dilFeedback').classList.add('hidden');

  const optBox = document.getElementById('dilOptions');
  optBox.innerHTML = '';
  state.dilOptions.forEach((opt, i) => {
    const b = document.createElement('button');
    b.className = 'opt-btn';
    b.innerHTML = `<span class="opt-ltr">${OPT_LETTERS[i]}</span><span>${esc(opt.p.full)}</span>`;
    b.onclick = () => answerDilemma(i);
    optBox.appendChild(b);
  });
}

function answerDilemma(idx) {
  if (state.dilAnswered || !state.dilCur) return;
  state.dilAnswered = true;
  const sc = state.dilCur;
  const ok = state.dilOptions[idx].ok;
  const ansP = state.byId.get(sc.pid);

  document.querySelectorAll('#dilOptions .opt-btn').forEach((b, i) => {
    if (state.dilOptions[i].ok) b.classList.add('correct');
    else if (i === idx) b.classList.add('wrong');
  });

  if (ok) {
    state.dilemmasSolved.add(sc.id);
    playKrar(Math.min(7, state.streak + 1));
    buzz(16);
  } else {
    playWrong();
    buzz(40);
  }
  recordOutcome(sc.pid, ok ? 2 : 0);

  const fb = document.getElementById('dilFeedback');
  fb.classList.remove('hidden', 'ok', 'bad');
  fb.classList.add(ok ? 'ok' : 'bad');
  document.getElementById('dilFbHead').textContent = ok
    ? '✓ ብልክዕ ኣብ ቦታኡ ኣውዒልካዮ!'
    : '✗ ቅኑዕ ምስላ ነዚ ኩነት እዚ እዩ:';
  document.getElementById('dilFbProverb').textContent = `«${ansP.full}»`;
  document.getElementById('dilFbWhy').textContent = `💡 ${sc.why}`;
  document.getElementById('dilBtnSpoken').classList.toggle('on', state.spoken.has(sc.pid));
  const solvedInPool = state.dilOrder.filter(s => state.dilemmasSolved.has(s.id)).length;
  document.getElementById('dilBarFill').style.width = `${(solvedInPool / state.dilOrder.length) * 100}%`;
}

/* ==================== #4 PROVERB VS COUNTER-PROVERB PHILOSOPHICAL CLASH ==================== */
function startClashes() {
  if (!state.clashes.length) return;
  // Jump to first unvoted clash if any
  const firstUnvoted = state.clashes.findIndex(c => !state.clashVotes[String(c.id)]);
  state.clashIdx = firstUnvoted >= 0 ? firstUnvoted : 0;
  showTab2View('clashArena');
  renderClash();
}

function renderClash() {
  const total = state.clashes.length;
  if (!total) return;
  const cl = state.clashes[state.clashIdx];
  const pA = state.byId.get(cl.idA);
  const pB = state.byId.get(cl.idB);
  const vote = state.clashVotes[String(cl.id)] || '';

  document.getElementById('clashCounter').textContent = `ውድድር ${state.clashIdx + 1} / ${total}`;
  document.getElementById('clashTitle').textContent = cl.title;
  document.getElementById('clashSub').textContent = cl.sub;
  document.getElementById('clashPrompt').textContent = cl.prompt;

  document.getElementById('clashLabelA').textContent = cl.labelA;
  document.getElementById('clashTextA').textContent = `«${pA ? pA.full : ''}»`;
  document.getElementById('clashLabelB').textContent = cl.labelB;
  document.getElementById('clashTextB').textContent = `«${pB ? pB.full : ''}»`;

  document.getElementById('clashCardA').classList.toggle('voted-a', vote === 'A');
  document.getElementById('clashCardB').classList.toggle('voted-b', vote === 'B');
  document.getElementById('btnVoteA').classList.toggle('active', vote === 'A');
  document.getElementById('btnVoteB').classList.toggle('active', vote === 'B');
  document.getElementById('btnVoteBoth').classList.toggle('active', vote === 'BOTH');

  document.getElementById('btnVoteA').textContent = vote === 'A' ? '✓ እዚ መሪጸ' : '👍 እዚ ይስማዕኒ';
  document.getElementById('btnVoteB').textContent = vote === 'B' ? '✓ እዚ መሪጸ' : '👍 እዚ ይስማዕኒ';
  document.getElementById('btnVoteBoth').textContent = vote === 'BOTH'
    ? '✓ ክልቲኡ ብእዋኑ ቅኑዕ እዩ (ተመሪጹ)'
    : '⚖️ ክልቲኡ ብእዋኑ ቅኑዕ እዩ';

  document.getElementById('clashNoteInput').value = state.clashNotes[String(cl.id)] || '';
}

function voteClash(choice) {
  const cl = state.clashes[state.clashIdx];
  if (!cl) return;
  state.clashVotes[String(cl.id)] = choice;
  // Weighing both proverbs counts toward engagement & daily goal!
  state.mastered.add(cl.idA);
  state.mastered.add(cl.idB);
  const prevToday = state.todayCount;
  state.todayCount += 1;
  if (prevToday < 5 && state.todayCount >= 5) {
    spawnWisdomCrest(true, '🎯 ዕላማ ሎሚ (5/5) ተዓዊቱ!');
    playKrar(5, 0.28);
    setTimeout(() => playKrar(7, 0.36), 130);
  }
  playKrar(choice === 'A' ? 3 : choice === 'B' ? 5 : 7);
  buzz(14);
  checkMedals();
  persist();
  updateGlobalChrome();
  renderClash();
  toast(choice === 'BOTH' ? '⚖️ ሚዛናዊ ጥበብ ተመዝጊቡ!' : `⚔️ ምርጫኻ (${choice}) ተመዝጊቡ!`);
}

/* ==================== #7 ONE-TAP «ጥልፊ» CALLIGRAPHY POSTER ENGINE ==================== */
function drawTilfiBand(ctx, y, x1, x2, h, c1, c2) {
  // Authentic woven Eritrean Tilfi geometric border (diamonds + interlocking cross-stitches)
  const step = 36;
  const cy = y + h / 2;
  ctx.save();
  ctx.strokeStyle = c1;
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(x1, y); ctx.lineTo(x2, y);
  ctx.moveTo(x1, y + h); ctx.lineTo(x2, y + h);
  ctx.stroke();

  for (let x = x1 + step / 2; x <= x2 - step / 2; x += step) {
    // Outer diamond
    ctx.strokeStyle = c1;
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(x, cy - h * 0.38);
    ctx.lineTo(x + step * 0.42, cy);
    ctx.lineTo(x, cy + h * 0.38);
    ctx.lineTo(x - step * 0.42, cy);
    ctx.closePath();
    ctx.stroke();

    // Inner cross-diamond fill
    ctx.fillStyle = c2;
    ctx.beginPath();
    ctx.moveTo(x, cy - h * 0.16);
    ctx.lineTo(x + step * 0.18, cy);
    ctx.lineTo(x, cy + h * 0.16);
    ctx.lineTo(x - step * 0.18, cy);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

function drawCornerMedallion(ctx, cx, cy, r, c1, c2) {
  ctx.save();
  ctx.strokeStyle = c1;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(cx, cy - r); ctx.lineTo(cx + r, cy);
  ctx.lineTo(cx, cy + r); ctx.lineTo(cx - r, cy);
  ctx.closePath();
  ctx.stroke();

  ctx.fillStyle = c2;
  ctx.beginPath();
  ctx.arc(cx, cy, r * 0.28, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function wrapCanvasLines(ctx, text, maxW) {
  const words = String(text || '').trim().split(/\s+/);
  const lines = [];
  let cur = '';
  for (const w of words) {
    const test = cur ? `${cur} ${w}` : w;
    if (ctx.measureText(test).width > maxW && cur) {
      lines.push(cur);
      cur = w;
    } else {
      cur = test;
    }
  }
  if (cur) lines.push(cur);
  return lines;
}

function drawRoundedRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function renderPosterCanvas() {
  const canvas = document.getElementById('posterCanvas');
  const ctx = canvas.getContext('2d');
  const W = canvas.width;
  const H = canvas.height;
  const pal = POSTER_PALETTES[state.posterPalette] || POSTER_PALETTES.indigo;
  const includeNote = document.getElementById('posterIncludeNote').checked;

  // 1. Rich vertical heritage gradient background
  const grad = ctx.createLinearGradient(0, 0, W, H);
  grad.addColorStop(0, pal.bg1);
  grad.addColorStop(1, pal.bg2);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);

  // Subtle radial glow in center
  const rad = ctx.createRadialGradient(W / 2, H * 0.48, 40, W / 2, H * 0.48, 560);
  rad.addColorStop(0, 'rgba(255, 255, 255, 0.08)');
  rad.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = rad;
  ctx.fillRect(0, 0, W, H);

  // 2. Outer frame & corner medallions
  ctx.strokeStyle = pal.accent;
  ctx.lineWidth = 4;
  ctx.strokeRect(42, 42, W - 84, H - 84);
  ctx.lineWidth = 1.5;
  ctx.globalAlpha = 0.55;
  ctx.strokeRect(56, 56, W - 112, H - 112);
  ctx.globalAlpha = 1;

  drawCornerMedallion(ctx, 76, 76, 18, pal.accent, pal.accent2);
  drawCornerMedallion(ctx, W - 76, 76, 18, pal.accent, pal.accent2);
  drawCornerMedallion(ctx, 76, H - 76, 18, pal.accent, pal.accent2);
  drawCornerMedallion(ctx, W - 76, H - 76, 18, pal.accent, pal.accent2);

  // 3. Top & Bottom authentic geometric Tilfi friezes
  drawTilfiBand(ctx, 114, 92, W - 92, 44, pal.accent, pal.accent2);
  drawTilfiBand(ctx, H - 180, 92, W - 92, 44, pal.accent, pal.accent2);

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  if (state.posterMode === 'clash') {
    const cl = state.clashes.find(x => x.id === state.posterClashId);
    if (!cl) return;
    const pA = state.byId.get(cl.idA);
    const pB = state.byId.get(cl.idB);
    const note = includeNote ? (state.clashNotes[String(cl.id)] || '') : '';

    // Header pill
    drawRoundedRect(ctx, W / 2 - 270, 198, 540, 56, 28);
    ctx.fillStyle = pal.pillBg; ctx.fill();
    ctx.strokeStyle = pal.pillBorder; ctx.lineWidth = 2; ctx.stroke();
    ctx.fillStyle = pal.accent;
    ctx.font = '700 28px "Noto Sans Ethiopic", sans-serif';
    ctx.fillText('⚔️ ውድድር ጥበብ · PROVERB CLASH', W / 2, 226);

    ctx.fillStyle = pal.text;
    ctx.font = '700 42px "Noto Sans Ethiopic", sans-serif';
    ctx.fillText(cl.title, W / 2, 305);

    // Card A
    drawRoundedRect(ctx, 108, 365, W - 216, 260, 26);
    ctx.fillStyle = pal.cardBg; ctx.fill();
    ctx.strokeStyle = pal.pillBorder; ctx.lineWidth = 2.5; ctx.stroke();

    ctx.fillStyle = pal.accent;
    ctx.font = '700 26px "Noto Sans Ethiopic", sans-serif';
    ctx.fillText(`🅰️  ${cl.labelA}`, W / 2, 412);

    ctx.fillStyle = pal.text;
    ctx.font = '700 44px "Noto Sans Ethiopic", sans-serif';
    const linesA = wrapCanvasLines(ctx, `«${pA ? pA.full : ''}»`, W - 290);
    const startYA = 515 - ((linesA.length - 1) * 60) / 2;
    linesA.forEach((ln, i) => ctx.fillText(ln, W / 2, startYA + i * 60));

    // VS badge
    ctx.fillStyle = pal.accent;
    ctx.beginPath(); ctx.arc(W / 2, 668, 36, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = pal.bg1;
    ctx.font = '700 28px "Noto Sans Ethiopic", sans-serif';
    ctx.fillText('VS', W / 2, 670);

    // Card B
    drawRoundedRect(ctx, 108, 712, W - 216, 260, 26);
    ctx.fillStyle = pal.cardBg; ctx.fill();
    ctx.strokeStyle = pal.pillBorder; ctx.lineWidth = 2.5; ctx.stroke();

    ctx.fillStyle = pal.accent2;
    ctx.font = '700 26px "Noto Sans Ethiopic", sans-serif';
    ctx.fillText(`🅱️  ${cl.labelB}`, W / 2, 758);

    ctx.fillStyle = pal.text;
    ctx.font = '700 44px "Noto Sans Ethiopic", sans-serif';
    const linesB = wrapCanvasLines(ctx, `«${pB ? pB.full : ''}»`, W - 290);
    const startYB = 862 - ((linesB.length - 1) * 60) / 2;
    linesB.forEach((ln, i) => ctx.fillText(ln, W / 2, startYB + i * 60));

    // Optional personal reflection
    if (note) {
      ctx.fillStyle = pal.sub;
      ctx.font = '400 29px "Noto Sans Ethiopic", sans-serif';
      const nLines = wrapCanvasLines(ctx, `✍️ ${note}`, W - 220).slice(0, 2);
      nLines.forEach((ln, i) => ctx.fillText(ln, W / 2, 1045 + i * 42));
    } else {
      ctx.fillStyle = pal.sub;
      ctx.font = '700 30px "Noto Sans Ethiopic", sans-serif';
      ctx.fillText('ንዓኻ ሎሚ ኣየናይ ይስማዕካ?', W / 2, 1055);
    }
  } else {
    // SINGLE PROVERB CALLIGRAPHY POSTER
    const p = state.byId.get(state.posterProverbId);
    if (!p) return;
    const themeLbl = getThemeLabel(p.theme);
    const note = includeNote ? (state.notes[String(p.id)] || '') : '';

    // Theme Badge Pill
    drawRoundedRect(ctx, W / 2 - 220, 210, 440, 58, 29);
    ctx.fillStyle = pal.pillBg; ctx.fill();
    ctx.strokeStyle = pal.pillBorder; ctx.lineWidth = 2; ctx.stroke();
    ctx.fillStyle = pal.accent;
    ctx.font = '700 29px "Noto Sans Ethiopic", sans-serif';
    ctx.fillText(themeLbl, W / 2, 239);

    // Decorative Quote Ornament
    ctx.fillStyle = pal.accent;
    ctx.globalAlpha = 0.25;
    ctx.font = '700 130px serif';
    ctx.fillText('«', W / 2, 360);
    ctx.globalAlpha = 1;

    // Auto-sized crisp Ethiopic proverb text
    const len = p.full.length;
    const fSize = len <= 28 ? 72 : len <= 45 ? 62 : len <= 65 ? 54 : 46;
    const lineH = Math.round(fSize * 1.45);
    ctx.fillStyle = pal.text;
    ctx.font = `700 ${fSize}px "Noto Sans Ethiopic", sans-serif`;
    const lines = wrapCanvasLines(ctx, `«${p.full}»`, W - 210);
    const centerY = note ? 610 : 665;
    const startY = centerY - ((lines.length - 1) * lineH) / 2;
    lines.forEach((ln, i) => ctx.fillText(ln, W / 2, startY + i * lineH));

    // Gold divider diamond below proverb
    const divY = startY + lines.length * lineH + 34;
    ctx.strokeStyle = pal.accent;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(W / 2 - 140, divY); ctx.lineTo(W / 2 - 22, divY);
    ctx.moveTo(W / 2 + 22, divY); ctx.lineTo(W / 2 + 140, divY);
    ctx.stroke();
    drawCornerMedallion(ctx, W / 2, divY, 10, pal.accent, pal.accent2);

    // Optional Personal Reflection Note
    if (note) {
      drawRoundedRect(ctx, 130, divY + 46, W - 260, 150, 20);
      ctx.fillStyle = pal.cardBg; ctx.fill();
      ctx.strokeStyle = pal.pillBorder; ctx.lineWidth = 1.8; ctx.stroke();

      ctx.fillStyle = pal.sub;
      ctx.font = '400 30px "Noto Sans Ethiopic", sans-serif';
      const nLines = wrapCanvasLines(ctx, note, W - 320).slice(0, 3);
      const ny = divY + 121 - ((nLines.length - 1) * 42) / 2;
      nLines.forEach((ln, i) => ctx.fillText(ln, W / 2, ny + i * 42));
    }
  }

  // 4. Heritage Footer
  ctx.fillStyle = pal.accent;
  ctx.font = '700 30px "Noto Sans Ethiopic", sans-serif';
  ctx.fillText('ጥንታዊ ምስላታት', W / 2, H - 102);
  ctx.fillStyle = pal.sub;
  ctx.font = '400 22px "Noto Sans Ethiopic", sans-serif';
  ctx.fillText('2,302 መሰረታውያን ምስላታት ትግርኛ', W / 2, H - 68);
}

window.openProverbPoster = function(id) {
  const p = state.byId.get(id);
  if (!p) return;
  state.posterMode = 'single';
  state.posterProverbId = id;
  state.posterClashId = null;

  const hasNote = Boolean(state.notes[String(id)]);
  document.getElementById('posterNoteToggleWrap').classList.toggle('hidden', !hasNote);
  document.getElementById('posterIncludeNote').checked = hasNote;
  syncPaletteButtons();
  document.getElementById('posterModal').classList.remove('hidden');

  const draw = () => renderPosterCanvas();
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(draw);
  else draw();
};

window.openClashPoster = function(clashId) {
  const cl = state.clashes.find(x => x.id === clashId);
  if (!cl) return;
  state.posterMode = 'clash';
  state.posterClashId = clashId;
  state.posterProverbId = null;

  const hasNote = Boolean(state.clashNotes[String(clashId)]);
  document.getElementById('posterNoteToggleWrap').classList.toggle('hidden', !hasNote);
  document.getElementById('posterIncludeNote').checked = hasNote;
  syncPaletteButtons();
  document.getElementById('posterModal').classList.remove('hidden');

  const draw = () => renderPosterCanvas();
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(draw);
  else draw();
};

function syncPaletteButtons() {
  document.querySelectorAll('#posterPalettes .pal-btn').forEach(b => {
    b.classList.toggle('active', b.dataset.pal === state.posterPalette);
  });
}

function getCurrentPosterCaption() {
  if (state.posterMode === 'clash') {
    const cl = state.clashes.find(x => x.id === state.posterClashId);
    if (!cl) return 'ጥንታዊ ምስላታት';
    const pA = state.byId.get(cl.idA);
    const pB = state.byId.get(cl.idB);
    return `⚔️ ${cl.title}\n🅰️ «${pA ? pA.full : ''}»\nVS\n🅱️ «${pB ? pB.full : ''}»\n— ጥንታዊ ምስላታት`;
  }
  const p = state.byId.get(state.posterProverbId);
  if (!p) return 'ጥንታዊ ምስላታት';
  const note = state.notes[String(p.id)] ? `\n${state.notes[String(p.id)]}` : '';
  return `«${p.full}»${note}\n— ጥንታዊ ምስላታት`;
}

function sharePosterImage() {
  renderPosterCanvas();
  const canvas = document.getElementById('posterCanvas');
  const dataUrl = canvas.toDataURL('image/png');
  const caption = getCurrentPosterCaption();

  state.postersShared += 1;
  checkMedals();
  persist();
  updateGlobalChrome();

  const b = nativeBridge();
  if (b && b.shareImageBase64) {
    b.shareImageBase64(dataUrl, caption);
  } else {
    // Desktop / browser fallback: download PNG cleanly
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = 'tilfi_proverb.png';
    a.click();
    toast('🖼️ ጥልፊ ስእሊ ተዳልዩ!');
  }
}

/* ==================== TAB 2: ADAPTIVE LEVEL EXAM + DAILY 10 + SURVIVAL ==================== */
function startExam(type) {
  state.exType = type;
  state.exIdx = 0;
  state.exTotal = type === 'placement' ? 12 : (type === 'daily10' ? 10 : 999);
  state.exDiff = 2;
  state.exStreak = 0;
  state.exHearts = 3;
  state.exSeen = new Set();
  state.exLog = [];

  showTab2View('examArena');
  nextExamQuestion();
}

function nextExamQuestion() {
  if (state.exIdx >= state.exTotal || (state.exType === 'survival' && state.exHearts <= 0)) {
    finishExam();
    return;
  }
  state.exIdx += 1;
  state.exAnswered = false;
  state.exQStart = Date.now();

  const isRecallQ = state.exType === 'placement' && state.exIdx >= 9;
  state.exCurMode = isRecallQ ? 'recall' : 'blank';

  let p = null;
  if (state.exType === 'daily10') {
    const seed = dayHash(todayStr() + '_d10');
    p = state.proverbs[(seed + state.exIdx * 197) % state.proverbs.length];
  } else {
    const targetDiff = state.exType === 'placement' ? state.exDiff : (state.exIdx <= 3 ? 1 : state.exIdx <= 8 ? 2 : 3);
    const basePool = isRecallQ ? state.couplets : state.proverbs;
    const cands = basePool.filter(x => x.diff === targetDiff && !state.exSeen.has(x.id));
    const fb = basePool.filter(x => !state.exSeen.has(x.id));
    const src = cands.length ? cands : fb;
    p = src[Math.floor(Math.random() * src.length)];
  }
  state.exCur = p;
  state.exSeen.add(p.id);

  document.getElementById('exProgress').textContent = state.exType === 'survival'
    ? `❤️`.repeat(state.exHearts) + ` · ዙር ${state.exIdx}`
    : `ሕቶ ${state.exIdx} / ${state.exTotal}`;
  document.getElementById('exRightStat').textContent = DIFF_LABELS[p.diff] || 'ማእከላይ';
  document.getElementById('exBarFill').style.width = state.exType === 'survival'
    ? '100%' : `${((state.exIdx - 1) / state.exTotal) * 100}%`;

  document.getElementById('exThemePill').textContent = getThemeLabel(p.theme);
  document.getElementById('exKindPill').textContent = isRecallQ ? '🗣️ ብዘይ ምርጫ (ቀጽሎ!)' : '🧩 ምስላ መልእ';
  document.getElementById('exRecallReveal').classList.add('hidden');
  document.getElementById('exSelfGrade').classList.add('hidden');

  const optBox = document.getElementById('exOptions');
  optBox.innerHTML = '';

  if (isRecallQ) {
    document.getElementById('exPrompt').textContent = `${p.h1}፡ _____`;
    document.getElementById('exRecallFull').textContent = p.full;
    document.getElementById('exBtnReveal').classList.remove('hidden');
  } else {
    document.getElementById('exBtnReveal').classList.add('hidden');
    document.getElementById('exPrompt').innerHTML = esc(p.q).replace(/____/, '<span class="blank-slot">_____</span>');
    const opts = shuffle([{ text: p.a, ok: true }, { text: p.b, ok: false }, { text: p.c, ok: false }]);
    opts.forEach((opt, i) => {
      const b = document.createElement('button');
      b.className = 'opt-btn';
      b.innerHTML = `<span class="opt-ltr">${OPT_LETTERS[i]}</span><span>${esc(opt.text)}</span>`;
      b.onclick = () => {
        if (state.exAnswered) return;
        state.exAnswered = true;
        const ms = Date.now() - state.exQStart;
        document.querySelectorAll('#exOptions .opt-btn').forEach((el, j) => {
          if (opts[j].ok) el.classList.add('correct');
          else if (j === i) el.classList.add('wrong');
        });
        logExamAnswer(opt.ok ? 2 : 0, ms);
        setTimeout(nextExamQuestion, 780);
      };
      optBox.appendChild(b);
    });
  }
}

function logExamAnswer(grade, ms) {
  const p = state.exCur;
  const ok = grade >= 2;
  state.exLog.push({ id: p.id, diff: p.diff, theme: p.theme, mode: state.exCurMode, grade, ok, ms });
  recordOutcome(p.id, grade);

  if (ok) {
    state.exStreak += 1;
    if (state.exType === 'placement' && state.exStreak >= 2) {
      state.exDiff = Math.min(3, state.exDiff + 1);
      state.exStreak = 0;
    }
    playKrar(Math.min(7, state.exLog.filter(x => x.ok).length));
    buzz(15);
  } else {
    state.exStreak = 0;
    if (state.exType === 'placement') state.exDiff = Math.max(1, state.exDiff - 1);
    if (state.exType === 'survival') state.exHearts -= 1;
    playWrong(); buzz(40);
  }
}

function finishExam() {
  showTab2View('examResult');

  const total = state.exLog.length || 1;
  const cor = state.exLog.filter(x => x.ok).length;
  const partial = state.exLog.filter(x => x.grade === 1).length;
  const avgSec = (state.exLog.reduce((a, x) => a + x.ms, 0) / total / 1000).toFixed(1);

  if (state.exType === 'survival' && cor > state.bestSurvival) {
    state.bestSurvival = cor;
  }

  let pts = 0, maxPts = 0;
  const byDiff = { 1: [0, 0], 2: [0, 0], 3: [0, 0] };
  const themeMiss = {};
  let recallOk = 0, recallTot = 0;

  state.exLog.forEach(x => {
    const w = x.diff + (x.mode === 'recall' ? 1.5 : 0);
    maxPts += w;
    if (x.grade === 2) pts += w;
    else if (x.grade === 1) pts += w * 0.5;
    byDiff[x.diff][1] += 1;
    if (x.ok) byDiff[x.diff][0] += 1;
    else themeMiss[x.theme] = (themeMiss[x.theme] || 0) + 1;
    if (x.mode === 'recall') { recallTot += 1; if (x.ok) recallOk += 1; }
  });

  const ratio = maxPts ? (pts / maxPts) : 0;
  let tierNum = 1, levelName = 'ጀማሪ ምስላ', ico = '🌱', recMode = 'blank', recDiff = 1, recShort = '', advice = '';

  if (ratio >= 0.88 && recallOk >= 3) {
    tierNum = 5; levelName = 'ዓቃቢ ቅርሲ (Master)'; ico = '👑'; recMode = 'recall'; recDiff = 3;
    recShort = 'ቀጽሎ! (ከቢድ ⭐⭐⭐) + 🎭 ኩነታት';
    advice = 'ብሉጽ ደረጃ! ኣብ ከበድቲ ምስላታትን ብዘይ ምርጫ ምቕጻልን ዓቢ ብቕዓት ኣርኢኻ። ሕጂ ብ«ቀጽሎ!»፡ «ኩነታት»ን «ውድድር ጥበብ»ን ኣዕምቘ!';
  } else if (ratio >= 0.72) {
    tierNum = 4; levelName = 'ሊቀ ምስላ (Advanced)'; ico = '🌟'; recMode = 'recall'; recDiff = 3;
    recShort = 'ቀጽሎ! (ብዘይ ምርጫ) & ከበድቲ ዓውድታት';
    advice = 'ኣዝዩ ጽቡቕ መሰረት ኣለካ! ካብ ተራ 3-ምርጫ ወጺእካ ብ«ቀጽሎ!» (ብዘይ ምርጫ) ከምኡ’ውን ብ«ኩነታት» ንዕለታዊ ዘረባኻ ኣዕምቘ።';
  } else if (ratio >= 0.54) {
    tierNum = 3; levelName = 'ተዛራቢ ምስላ (Upper-Mid)'; ico = '🗣️'; recMode = 'match'; recDiff = 2;
    recShort = 'መን ናብ መን (4×4) & ማእከላይ ⭐⭐';
    advice = 'ጽቡቕ ፍልጠት ኣለካ — ነቶም ምስላታት ብምሉኦም ኣብ ኣእምሮኻ ንምትሓዝ «መን ናብ መን» (4×4) ከምኡ’ውን 1 ዓውዲ ኣብ ሰሙን ጀምር።';
  } else if (ratio >= 0.35) {
    tierNum = 2; levelName = 'ኣንባቢ ምስላ (Intermediate)'; ico = '📖'; recMode = 'blank'; recDiff = 2;
    recShort = 'ምስላ መልእ (ማእከላይ ⭐⭐) + SRS ክለሳ';
    advice = 'ጽቡቕ ጅማሬ! ብማእከላይ ደረጃ «ምስላ መልእ» እናተለማመድካ ዝተጋገኻዮም ብSRS ደጋግሞም።';
  } else {
    tierNum = 1; levelName = 'ጀማሪ ምስላ (Foundation)'; ico = '🌱'; recMode = 'blank'; recDiff = 1;
    recShort = 'ምስላ መልእ (ቀሊል ⭐ 608 መሰረታውያን)';
    advice = 'ካብቶም 608 መሰረታውያን (ቀሊል ⭐) ምስላታት ጀምር — ኣብ መዓልቲ 10 ጥራይ እንተመሊኽካ ኣብ 2 ወርሒ ኩሎም መሰረታውያን ክትውድእ ኢኻ!';
  }

  const weakTheme = Object.entries(themeMiss).sort((a, b) => b[1] - a[1])[0]?.[0] || 'ALL';
  if (weakTheme !== 'ALL') {
    advice += ` (ፍሉይ ትኵረት ዝደሊ ዓውዲ: ${getThemeLabel(weakTheme)})`;
  }

  if (state.exType === 'placement') {
    state.evalProfile = {
      tierNum, levelName, score: cor, total, avgSec, recMode, recDiff,
      recTheme: weakTheme, recShort, date: todayStr(),
    };
    checkMedals();
  }
  persist();
  updateGlobalChrome();

  document.getElementById('resIco').textContent = ico;
  document.getElementById('resKicker').textContent = state.exType === 'placement' ? '🧪 ውጽኢት ፈተና ደረጃ' : (state.exType === 'daily10' ? '📅 ውጽኢት ናይ ሎሚ 10' : '❤️ ውጽኢት 3-ህይወት');
  document.getElementById('resLevelTitle').textContent = levelName;
  document.getElementById('resScore').textContent = `${cor}/${total}` + (partial ? ` (+${partial})` : '');
  document.getElementById('resSpeed').textContent = `${avgSec}s`;
  document.getElementById('resTierNum').textContent = `${tierNum}/5`;

  document.getElementById('resBreakdown').innerHTML =
    `⭐ ቀሊል: <strong>${byDiff[1][0]}/${byDiff[1][1]}</strong> · ` +
    `⭐⭐ ማእከላይ: <strong>${byDiff[2][0]}/${byDiff[2][1]}</strong> · ` +
    `⭐⭐⭐ ከቢድ: <strong>${byDiff[3][0]}/${byDiff[3][1]}</strong>` +
    (recallTot ? `<br/>🗣️ ቀጽሎ (ብዘይ ምርጫ): <strong>${recallOk}/${recallTot}</strong>` : '');
  document.getElementById('resAdvice').innerHTML = `<strong>📌 ዝተመኽረ መደብ:</strong> ${esc(advice)}`;
  playFanfare();
}

function launchRecommended() {
  if (!state.evalProfile) {
    switchTab('exam');
    startExam('placement');
    return;
  }
  state.trainMode = state.evalProfile.recMode || 'blank';
  state.trainDiff = state.evalProfile.recDiff || 0;
  state.trainTheme = state.evalProfile.recTheme || 'ALL';
  document.getElementById('trainThemeSel').value = state.trainTheme;
  document.getElementById('trainDiffSel').value = String(state.trainDiff);
  switchTab('train');
  setTrainMode(state.trainMode);
}

/* ==================== TAB 3: LIBRARY & PERSONAL NOTES ==================== */
function renderLibrary() {
  const q = state.libQuery.trim().toLowerCase();
  const list = state.proverbs.filter(p => {
    if (state.libTheme !== 'ALL' && p.theme !== state.libTheme) return false;
    if (state.libFidel !== 'ALL' && p.fidel !== state.libFidel) return false;
    if (state.libDiff > 0 && p.diff !== state.libDiff) return false;
    if (state.libStatus === 'mine' && !p.custom) return false;
    if (state.libStatus === 'community' && !p.community) return false;
    if (state.libStatus === 'unseen' && state.mastered.has(p.id)) return false;
    if (state.libStatus === 'mastered' && !state.mastered.has(p.id)) return false;
    if (state.libStatus === 'srs' && !state.srs[String(p.id)]) return false;
    if (state.libStatus === 'spoken' && !state.spoken.has(p.id)) return false;
    if (state.libStatus === 'saved' && !state.saved.has(p.id)) return false;
    if (state.libStatus === 'noted' && !state.notes[String(p.id)]) return false;
    if (q && !p.full.toLowerCase().includes(q) && !(state.notes[String(p.id)] || '').toLowerCase().includes(q)) return false;
    return true;
  });

  document.getElementById('libCountLbl').textContent = `${list.length.toLocaleString()} ምስላታት`;
  const shown = list.slice(0, state.libLimit);
  document.getElementById('btnLoadMore').classList.toggle('hidden', list.length <= state.libLimit);

  document.getElementById('libList').innerHTML = shown.map(p => {
    const isMast = state.mastered.has(p.id);
    const isSpk = state.spoken.has(p.id);
    const isSav = state.saved.has(p.id);
    const inSrs = Boolean(state.srs[String(p.id)]);
    const note = state.notes[String(p.id)] || '';
    return `
      <div class="p-card">
        <div class="p-card-top">
          <span class="meta-pill">${esc(getThemeLabel(p.theme))}</span>
          <span class="meta-pill ${p.community ? 'comm' : 'diff'}">${p.custom ? '✨ ናተይ' : p.community ? '🌍 ሕብረተሰብ' : DIFF_LABELS[p.diff]}</span>
          ${isMast ? '<span class="meta-pill" style="background:var(--ok-soft);color:var(--ok)">✓ ተመሊኹ</span>' : ''}
        </div>
        <div class="p-card-txt">${esc(p.full)}</div>
        ${p.contributorName ? `<div class="p-credit-line">✍️ ኣበርካቲ: ${esc(p.contributorName)}</div>` : ''}
        ${p.community && p.meaning && !note ? `<div class="p-note-box">💡 ${esc(p.meaning)}</div>` : ''}
        ${note ? `<div class="p-note-box">✍️ ${esc(note)}</div>` : ''}
        <div class="p-card-actions">
          <button class="fb-mini ${isSpk ? 'on' : ''}" onclick="toggleSpoken(${p.id})">${isSpk ? '🗣️ ተጠቒመሉ' : '🗣️ ኣብ ዘረባ'}</button>
          <button class="fb-mini tilfi-btn" onclick="openProverbPoster(${p.id})">🖼️ ስእሊ</button>
          <button class="fb-mini ${note ? 'on' : ''}" onclick="openNoteModal(${p.id})">✍️</button>
          <button class="fb-mini ${inSrs ? 'on' : ''}" onclick="toggleLibSrs(${p.id})">${inSrs ? '🧠' : '+SRS'}</button>
          <button class="fb-mini ${isSav ? 'on' : ''}" onclick="toggleLibSave(${p.id})">${isSav ? '★' : '☆'}</button>
          <button class="fb-mini" onclick="shareProverb(${p.id})">📤</button>
          ${p.custom ? `<button class="fb-mini" onclick="deleteUserProverb(${p.id})">🗑️</button>` : ''}
        </div>
      </div>
    `;
  }).join('');
}

window.toggleLibSrs = function(id) {
  const k = String(id);
  if (state.srs[k]) delete state.srs[k];
  else state.srs[k] = { box: 0, due: Date.now() };
  persist(); updateGlobalChrome(); renderLibrary();
};
window.toggleLibSave = function(id) {
  if (state.saved.has(id)) state.saved.delete(id);
  else state.saved.add(id);
  persist(); renderLibrary();
};
window.shareProverb = function(id) {
  const p = state.byId.get(id);
  if (!p) return;
  const note = state.notes[String(id)] ? `\n${state.notes[String(id)]}` : '';
  nativeShareText('ጥንታዊ ምስላ', `«${p.full}»${note}\n— ጥንታዊ ምስላታት`);
};
window.openNoteModal = function(id) {
  const p = state.byId.get(id);
  if (!p) return;
  state.noteModalId = id;
  document.getElementById('noteProverbText').textContent = p.full;
  document.getElementById('noteTextarea').value = state.notes[String(id)] || '';
  document.getElementById('noteModal').classList.remove('hidden');
};

/* ==================== TAB 4: FULL 2,302 COMPLETION ATLAS ==================== */
function renderAtlas() {
  const total = state.proverbs.length || 2302;
  const mast = state.mastered.size;
  const learningOnly = Object.keys(state.srs).filter(id => !state.mastered.has(Number(id))).length;
  const unseen = Math.max(0, total - mast - learningOnly);
  const pct = ((mast / total) * 100).toFixed(1);
  const rank = getRank(mast);

  document.getElementById('atlasPctTitle').textContent = `${pct}% ተመሊኹ`;
  document.getElementById('atlasRankBadge').textContent = `${rank.ico} ${rank.name}`;
  document.getElementById('mbMastered').style.width = `${(mast / total) * 100}%`;
  document.getElementById('mbLearning').style.width = `${(learningOnly / total) * 100}%`;
  document.getElementById('atMastered').textContent = mast.toLocaleString();
  document.getElementById('atLearning').textContent = learningOnly.toLocaleString();
  document.getElementById('atUnseen').textContent = unseen.toLocaleString();

  document.getElementById('atSpoken').textContent = state.spoken.size.toLocaleString();
  document.getElementById('atDilemmas').textContent = `${state.dilemmasSolved.size}/${state.scenarios.length || 160}`;
  document.getElementById('atClashes').textContent = `${Object.keys(state.clashVotes).length}/${state.clashes.length || 18}`;
  document.getElementById('atPosters').textContent = state.postersShared.toLocaleString();

  const acc = state.totalAns ? Math.round((state.totalCor / state.totalAns) * 100) : 0;
  document.getElementById('atAcc').textContent = `${acc}%`;
  document.getElementById('atBestStrk').textContent = state.bestStreak.toLocaleString();
  document.getElementById('atNoted').textContent = Object.keys(state.notes).length.toLocaleString();

  const diffBox = document.getElementById('diffProgressList');
  diffBox.innerHTML = [1, 2, 3].map(d => {
    const allD = state.proverbs.filter(p => p.diff === d);
    const doneD = allD.filter(p => state.mastered.has(p.id)).length;
    const dp = allD.length ? ((doneD / allD.length) * 100).toFixed(1) : '0.0';
    return `
      <div class="prog-card" onclick="jumpTrain('ALL', ${d})">
        <div class="prog-top"><span>${DIFF_LABELS[d]}</span><small>${doneD} / ${allD.length} (${dp}%)</small></div>
        <div class="dg-track"><div class="dg-fill" style="width:${dp}%"></div></div>
      </div>
    `;
  }).join('');

  const thBox = document.getElementById('themeProgressList');
  thBox.innerHTML = state.themes.map(t => {
    const allT = state.proverbs.filter(p => p.theme === t.id);
    const doneT = allT.filter(p => state.mastered.has(p.id)).length;
    const tp = allT.length ? ((doneT / allT.length) * 100).toFixed(1) : '0.0';
    return `
      <div class="prog-card" onclick="jumpTrain('${t.id}', 0)">
        <div class="prog-top"><span>${t.ico} ${esc(t.ti)}</span><small>${doneT} / ${allT.length} (${tp}%) →</small></div>
        <div class="dg-track"><div class="dg-fill" style="width:${tp}%"></div></div>
      </div>
    `;
  }).join('');

  const fidels = Array.from(new Set(state.proverbs.map(p => p.fidel)));
  document.getElementById('fidelHeatGrid').innerHTML = fidels.map(fd => {
    const allF = state.proverbs.filter(p => p.fidel === fd);
    const doneF = allF.filter(p => state.mastered.has(p.id)).length;
    const fp = allF.length ? Math.round((doneF / allF.length) * 100) : 0;
    const cls = fp >= 80 ? 'lvl3' : fp >= 30 ? 'lvl2' : fp > 0 ? 'lvl1' : '';
    return `<div class="fheat ${cls}" onclick="jumpLibFidel('${esc(fd)}')"><strong>${esc(fd)}</strong><small>${fp}%</small></div>`;
  }).join('');

  document.getElementById('medalsCount').textContent = String(state.unlockedMedals.size);
  document.getElementById('medalsGrid').innerHTML = MEDALS.map(m => {
    const on = state.unlockedMedals.has(m.id);
    return `
      <div class="medal-tile ${on ? 'unlocked' : ''}">
        <span class="medal-ico">${m.ico}</span>
        <div><strong>${esc(m.name)}</strong><small>${esc(m.desc)}</small></div>
      </div>
    `;
  }).join('');
}

window.jumpTrain = function(themeId, diff) {
  state.trainTheme = themeId;
  state.trainDiff = diff;
  document.getElementById('trainThemeSel').value = themeId;
  document.getElementById('trainDiffSel').value = String(diff);
  switchTab('train');
  setTrainMode(state.trainMode === 'srs' ? 'blank' : state.trainMode);
};

window.jumpLibFidel = function(fd) {
  state.libFidel = fd;
  state.libTheme = 'ALL';
  switchTab('library');
  buildLibChips();
  renderLibrary();
};

/* ==================== MODE, TAB & ANDROID BACK HANDLER ==================== */
function setTrainMode(mode) {
  state.trainMode = mode;
  document.querySelectorAll('.tier-btn').forEach(b => b.classList.toggle('active', b.dataset.tmode === mode));
  document.getElementById('trainFilters').classList.toggle('hidden', mode === 'srs');
  document.getElementById('modeBlank').classList.toggle('hidden', mode !== 'blank');
  document.getElementById('modeMatch').classList.toggle('hidden', mode !== 'match');
  document.getElementById('modeRecall').classList.toggle('hidden', mode !== 'recall' && mode !== 'srs');

  if (mode === 'blank') loadBlankQuestion();
  else if (mode === 'match') loadMatchRound();
  else loadRecallCard(mode === 'srs');
}

function switchTab(tab) {
  state.activeTab = tab;
  document.querySelectorAll('.tab-panel').forEach(p => p.classList.remove('active'));
  document.querySelectorAll('.nav-btn').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
  document.getElementById('tab-' + tab).classList.add('active');
  document.getElementById('mainContent').scrollTop = 0;

  if (tab === 'library') renderLibrary();
  else if (tab === 'atlas') renderAtlas();
  else updateGlobalChrome();
}

/* ==================== USER-CREATED & COMMUNITY CROWDSOURCED PROVERBS ==================== */
function normalizeProverbKey(str) {
  return String(str || '').trim().replace(/[\s፡።፣፤፥፦?!.,;:"'«»-]+/g, '');
}

function hydrateCommunityProverbs() {
  if (!window.TigrignaCommunity) {
    state.communityProverbs = [];
    return;
  }
  const raw = window.TigrignaCommunity.getCachedApproved() || [];
  const base = (state.data && state.data.proverbs) ? state.data.proverbs : [];
  const seen = new Set();
  base.forEach(p => seen.add(normalizeProverbKey(p.full)));
  state.userProverbs.forEach(p => seen.add(normalizeProverbKey(p.full)));

  const built = [];
  raw.forEach(item => {
    const key = normalizeProverbKey(item.text);
    if (!key || seen.has(key)) return;
    seen.add(key);
    const obj = buildUserProverbObject(item.text, item.theme, '', '', '');
    obj.id = 900000 + (fnv1a(item.remoteId || item.text) % 90000);
    obj.custom = false;
    obj.community = true;
    obj.remoteId = item.remoteId || '';
    obj.meaning = item.meaning || '';
    obj.contributorName = item.contributorName || '';
    built.push(obj);
  });
  state.communityProverbs = built;
}

function rebuildProverbIndex() {
  const base = (state.data && state.data.proverbs) ? state.data.proverbs : [];
  hydrateCommunityProverbs();
  state.proverbs = [...state.userProverbs, ...state.communityProverbs, ...base];
  state.couplets = state.proverbs.filter(p => p.h1 && p.h2);
  state.byId = new Map();
  state.proverbs.forEach(p => state.byId.set(p.id, p));
}

function renderCommunityBanner() {
  const pill = document.getElementById('commStatusPill');
  const desc = document.getElementById('commDesc');
  const btnSync = document.getElementById('btnCommSync');
  const btnLeave = document.getElementById('btnCommLeave');
  const outboxEl = document.getElementById('commOutboxNote');
  if (!pill || !window.TigrignaCommunity) return;

  const meta = window.TigrignaCommunity.getMeta();
  const outbox = window.TigrignaCommunity.getOutbox();
  const commCount = state.communityProverbs.length;

  if (meta.joined) {
    pill.textContent = '✓ ተጸንቢርካ';
    pill.classList.add('joined');
    btnLeave.classList.remove('hidden');
    btnSync.textContent = '🔄 ናይ ሕብረተሰብ ኣሐድስ';
    desc.textContent = commCount > 0
      ? `${commCount.toLocaleString()} ዝተረጋገጹ ናይ ሕብረተሰብ ምስላታት ኣብ ሞባይልካ ተዓቂቦም ኣለዉ — ብዘይ ኢንተርነት ክትጻወተሎም ትኽእል ኢኻ።`
      : 'ምስ ናይ ሓባር ቅርሲ ትግርኛ ተጸንቢርካ ኣለኻ። ሓደስቲ ዝተረጋገጹ ምስላታት ምስ ተወሰኹ ብቐጥታ ክወርዱ እዮም።';
  } else {
    pill.textContent = '100% ኦፍላይን';
    pill.classList.remove('joined');
    btnLeave.classList.add('hidden');
    btnSync.textContent = '✨ ሕብረተሰብ ተጸንበር / ኣሐድስ';
    desc.textContent = 'እዚ ኣፕ 100% ብዘይ ኢንተርነት ይሰርሕ። እንተ ደሊኻ፡ ካልኦት ተዛረብቲ ትግርኛ ዘበርከቱዎም ምስላታት ኣውሪድካ ብዘይ ኢንተርነት ክትጻወተሎም ትኽእል ኢኻ።';
  }

  if (outbox.length > 0) {
    outboxEl.classList.remove('hidden');
    outboxEl.textContent = `⏳ ${outbox.length} ምስላ ንምስዳድ ይጽበ ኣሎ — ኢንተርነት ምስ ረኸብካ ባዕሉ ክስደድ እዩ።`;
  } else {
    outboxEl.classList.add('hidden');
  }
}

async function syncCommunityProverbs(interactive) {
  if (!window.TigrignaCommunity) return;
  const btn = document.getElementById('btnCommSync');
  if (interactive && btn) {
    btn.disabled = true;
    btn.textContent = '⏳ ይሓድስ ኣሎ...';
  }
  try {
    const flushed = await window.TigrignaCommunity.flushOutbox();
    const res = await window.TigrignaCommunity.syncApproved();
    rebuildProverbIndex();
    updateGlobalChrome();
    renderCommunityBanner();
    if (state.activeTab === 'library') renderLibrary();

    if (interactive) {
      if (res.ok) {
        const extra = flushed.sent > 0 ? ` (${flushed.sent} ዝጽበ ዝነበረ ተላኢኹ)` : '';
        toast(res.items.length > 0
          ? `🌍 ${res.items.length} ናይ ሕብረተሰብ ምስላታት ተሓዲሶም!${extra}`
          : `✓ ተራኺቡ — ዛጊት ሓድሽ ዝተረጋገጸ ምስላ የለን${extra}`);
      } else if (res.offline) {
        toast('📴 ኢንተርነት የለን — እዚ ኣፕ 100% ኦፍላይን ይቕጽል!');
      } else {
        toast('⚠️ ምስ ሕብረተሰብ ምርኻብ ኣይተኻእለን — ጸኒሕካ ፈትን።');
      }
    }
  } finally {
    if (interactive && btn) {
      btn.disabled = false;
      renderCommunityBanner();
    }
  }
}

function buildUserProverbObject(fullRaw, theme, ansRaw, w1Raw, w2Raw) {
  const full = fullRaw.trim().replace(/\s+/g, ' ');
  const words = full.split(/[\s፡።፣፤፥፦?!"]+/).filter(w => w.length >= 2);
  const a = ansRaw.trim() || (words.length ? words[words.length - 1] : full.slice(0, 4));
  const q = full.includes(a) ? full.replace(a, '____') : `${full} ____`;

  // Auto-pick 2 real Tigrigna words of similar length if distractors omitted
  let b = w1Raw.trim();
  let c = w2Raw.trim();
  if (!b || !c) {
    const base = (state.data && state.data.proverbs) || [];
    const pool = shuffle(base).map(x => x.a).filter(x => x && x !== a && Math.abs(x.length - a.length) <= 3);
    if (!b) b = pool[0] || 'ሓቂ';
    if (!c) c = pool.find(x => x !== b) || 'ጥበብ';
  }

  const obj = {
    id: 100000 + Date.now() % 899999,
    q, a, b, c,
    diff: 2,
    full,
    fidel: full[0] || 'ሀ',
    theme: theme || 'wisdom',
    custom: true,
  };
  for (const sep of ['፡', '፥', ':']) {
    if (full.includes(sep)) {
      const idx = full.indexOf(sep);
      const h1 = full.slice(0, idx).trim();
      const h2 = full.slice(idx + 1).trim();
      if (h1.length >= 3 && h2.length >= 3) {
        obj.h1 = h1;
        obj.h2 = h2;
      }
      break;
    }
  }
  return obj;
}

window.deleteUserProverb = function(id) {
  state.userProverbs = state.userProverbs.filter(p => p.id !== id);
  delete state.notes[String(id)];
  state.mastered.delete(id);
  persist();
  rebuildProverbIndex();
  updateGlobalChrome();
  renderLibrary();
  toast('🗑️ ምስላ ተደምሲሱ');
};

function updateAddProverbValidation() {
  const fullEl = document.getElementById('apFull');
  const noteEl = document.getElementById('apNote');
  const nameEl = document.getElementById('apName');
  const bar = document.getElementById('apValBar');
  const msg = document.getElementById('apValMsg');
  const cnt = document.getElementById('apCharCount');
  const conn = document.getElementById('apConnHint');
  if (!fullEl || !bar) return;

  const raw = fullEl.value;
  const trimmed = raw.trim().replace(/\s+/g, ' ');
  cnt.textContent = `${trimmed.length} / 280`;

  const online = window.TigrignaCommunity ? window.TigrignaCommunity.isOnline() : navigator.onLine;
  if (conn) {
    conn.textContent = online
      ? '🟢 ኦንላይን — «ዓቅብን ኣበርክትን» እንተ ጠዊቕካ ብቐጥታ ናብ ናይ ሓባር ቅርሲ ትግርኛ ይስደድ።'
      : '📴 ኦፍላይን — ኣብ ኣፕካ ተዓቂቡ፡ ኢንተርነት ምስ ረኸብካ ባዕሉ ናብ ቅርሲ ክስደድ እዩ።';
  }

  if (!trimmed) {
    bar.className = 'val-bar neutral';
    msg.textContent = '✍️ ብፊደል ግእዝ ጸሓፍ (10–280 ፊደላት)';
    return;
  }

  const check = window.TigrignaCommunity
    ? window.TigrignaCommunity.validateContribution({
        text: raw,
        meaning: noteEl ? noteEl.value : '',
        contributorName: nameEl ? nameEl.value : '',
        theme: document.getElementById('apTheme').value || 'wisdom'
      })
    : { ok: trimmed.length >= 10 && trimmed.length <= 280 };

  if (check.ok) {
    bar.className = 'val-bar valid';
    msg.textContent = '✅ ቅኑዕ ፊደል ግእዝ — ንምዕቃብን ምብርካትን ድሉው እዩ!';
  } else {
    bar.className = 'val-bar invalid';
    msg.textContent = `⚠️ ${check.messageTi || 'በጃኻ ብፊደል ግእዝ ጸሓፍ።'}`;
  }
}

function openAddProverbModal() {
  document.getElementById('apFull').value = '';
  document.getElementById('apAnswer').value = '';
  document.getElementById('apWrong1').value = '';
  document.getElementById('apWrong2').value = '';
  document.getElementById('apNote').value = '';
  const nameEl = document.getElementById('apName');
  if (nameEl) nameEl.value = localStorage.getItem('thh_last_name') || '';
  const adv = document.getElementById('apAdvDetails');
  if (adv) adv.open = false;
  updateAddProverbValidation();
  document.getElementById('addProverbModal').classList.remove('hidden');
}

async function saveUserProverb(alsoSubmit) {
  const full = document.getElementById('apFull').value.trim();
  const theme = document.getElementById('apTheme').value || 'wisdom';
  const ans = document.getElementById('apAnswer').value;
  const w1 = document.getElementById('apWrong1').value;
  const w2 = document.getElementById('apWrong2').value;
  const note = document.getElementById('apNote').value.trim();
  const name = (document.getElementById('apName') ? document.getElementById('apName').value : '').trim();

  if (window.TigrignaCommunity) {
    const check = window.TigrignaCommunity.validateContribution({
      text: full,
      meaning: note,
      contributorName: name,
      theme
    });
    if (!check.ok) {
      updateAddProverbValidation();
      toast(`⚠️ ${check.messageTi}`);
      return;
    }
  } else if (full.length < 10) {
    toast('⚠️ በጃኻ ምሉእ ምስላ ብፊደል ግእዝ ጸሓፍ (ብውሑዱ 10 ፊደላት)!');
    return;
  }

  if (name) {
    try { localStorage.setItem('thh_last_name', name); } catch (_) {}
  }

  const obj = buildUserProverbObject(full, theme, ans, w1, w2);
  if (name) obj.contributorName = name;
  state.userProverbs.unshift(obj);
  if (note) state.notes[String(obj.id)] = note;
  persist();
  rebuildProverbIndex();
  updateGlobalChrome();

  if (!alsoSubmit || !window.TigrignaCommunity) {
    document.getElementById('addProverbModal').classList.add('hidden');
    playFanfare();
    toast('✨ ሓድሽ ምስላኻ ኣብ ኣፕ ተዓቂቡ — ሕጂ ኣብ ጸወታ ክኣቱ እዩ!');
    renderCommunityBanner();
    if (state.activeTab === 'library') renderLibrary();
    return;
  }

  const subBtn = document.getElementById('btnSaveAndSubmitProv');
  const origLabel = subBtn.textContent;
  subBtn.disabled = true;
  subBtn.textContent = '⏳ ይልእኽ ኣሎ...';
  try {
    const res = await window.TigrignaCommunity.submitContribution({
      text: full,
      meaning: note,
      contributorName: name,
      theme
    });
    document.getElementById('addProverbModal').classList.add('hidden');
    renderCommunityBanner();
    if (state.activeTab === 'library') renderLibrary();
    if (res.ok && res.mode === 'sent') {
      playFanfare();
      toast('🌍 የቐንየልና! ምስላኻ ተዓቂቡን ናብ ናይ ሓባር ቅርሲ ትግርኛ ተላኢኹን!');
    } else if (res.ok && res.mode === 'queued') {
      playFanfare();
      toast('📴 ኣብ ኣፕ ተዓቂቡ — ኢንተርነት ምስ ረኸብካ ባዕሉ ክስደድ እዩ!');
    } else {
      toast(`💾 ኣብ ኣፕ ተዓቂቡ (${res.messageTi || 'ምስዳድ ኣይተኻእለን'})`);
    }
  } finally {
    subBtn.disabled = false;
    subBtn.textContent = origLabel;
  }
}

window.__proverbsHandleBack = function() {
  for (const mid of ['posterModal', 'noteModal', 'addProverbModal']) {
    if (!document.getElementById(mid).classList.contains('hidden')) {
      document.getElementById(mid).classList.add('hidden');
      return true;
    }
  }
  if (state.activeTab === 'exam' && document.getElementById('examHub').classList.contains('hidden')) {
    showTab2View('examHub');
    return true;
  }
  if (state.activeTab !== 'train') {
    switchTab('train');
    return true;
  }
  return false;
};

function buildLibChips() {
  const tStrip = document.getElementById('libThemeStrip');
  tStrip.innerHTML = `<button class="f-chip ${state.libTheme === 'ALL' ? 'active' : ''}" data-th="ALL">ኩሉ ዓውዲ</button>` +
    state.themes.map(t => `<button class="f-chip ${state.libTheme === t.id ? 'active' : ''}" data-th="${t.id}">${t.ico} ${esc(t.ti)}</button>`).join('');
  tStrip.querySelectorAll('.f-chip').forEach(b => {
    b.onclick = () => {
      state.libTheme = b.dataset.th;
      state.libLimit = 60;
      buildLibChips();
      renderLibrary();
    };
  });

  const fidels = Array.from(new Set(state.proverbs.map(p => p.fidel)));
  const fStrip = document.getElementById('libFidelStrip');
  fStrip.innerHTML = `<button class="f-chip ${state.libFidel === 'ALL' ? 'active' : ''}" data-fd="ALL">ኩሉ</button>` +
    fidels.map(fd => `<button class="f-chip ${state.libFidel === fd ? 'active' : ''}" data-fd="${esc(fd)}">${esc(fd)}</button>`).join('');
  fStrip.querySelectorAll('.f-chip').forEach(b => {
    b.onclick = () => {
      state.libFidel = b.dataset.fd;
      state.libLimit = 60;
      buildLibChips();
      renderLibrary();
    };
  });
}

/* ==================== BOOTSTRAP ==================== */
async function init() {
  syncDaily();
  const savedTheme = localStorage.getItem('tp3_theme') || 'light';
  const savedFont = localStorage.getItem('tp3_font') || 'md';
  document.documentElement.dataset.theme = savedTheme;
  document.documentElement.dataset.font = savedFont;
  document.getElementById('soundToggle').textContent = state.soundOn ? '🔊' : '🔇';

  const [resp, respV2] = await Promise.all([
    fetch('./data/proverbs.json'),
    fetch('./data/scenarios_v2.json').catch(() => null),
  ]);
  const data = await resp.json();
  let v2Data = { scenarios: [] };
  if (respV2 && respV2.ok) {
    try { v2Data = await respV2.json(); } catch (_) {}
  }
  state.data = data;
  state.themes = data.themes || [];
  state.scenarioCats = data.scenario_cats || [];
  state.scenariosV2 = v2Data.scenarios || [];
  const replacedLegacyIds = new Set(
    state.scenariosV2.map(c => c.replaces_legacy_id).filter(Boolean)
  );
  state.scenarios = (data.scenarios || []).filter(s => !replacedLegacyIds.has(s.id));
  indexV2Chains();
  state.clashes = data.clashes || [];
  state.themes.forEach(t => state.themeMap.set(t.id, t));

  // Initialize shared Tigrigna Heritage Hub client (100% offline-first, opt-in sync)
  if (window.TigrignaCommunity) {
    window.TigrignaCommunity.init({
      appId: 'proverbs',
      appVersion: '5.7.0',
      onOutboxFlushed: res => {
        renderCommunityBanner();
        toast(`🌍 ${res.sent} ዝጽበ ዝነበረ ምስላ ብዓወት ተላኢኹ!`);
      }
    });
  }

  rebuildProverbIndex();
  renderCommunityBanner();

  // Gently flush offline outbox and refresh approved community proverbs ONLY if already opted in
  if (window.TigrignaCommunity && window.TigrignaCommunity.isOnline()) {
    const cMeta = window.TigrignaCommunity.getMeta();
    if (window.TigrignaCommunity.getOutbox().length > 0) {
      window.TigrignaCommunity.flushOutbox().then(res => {
        if (res.sent > 0) {
          renderCommunityBanner();
          toast(`🌍 ${res.sent} ዝጽበ ዝነበረ ምስላ ናብ ቅርሲ ተላኢኹ!`);
        }
      });
    }
    if (cMeta.joined && (Date.now() - (cMeta.lastSyncAt || 0) > 6 * 3600 * 1000)) {
      syncCommunityProverbs(false);
    }
  }

  const apThemeSel = document.getElementById('apTheme');
  apThemeSel.innerHTML = state.themes.map(t => `<option value="${t.id}">${t.ico} ${esc(t.ti)}</option>`).join('');

  const tSel = document.getElementById('trainThemeSel');
  tSel.innerHTML = '<option value="ALL">🌍 ኩሉ 12 ዓውድታት</option>' +
    state.themes.map(t => `<option value="${t.id}">${t.ico} ${esc(t.ti)} (${t.count})</option>`).join('');
  tSel.onchange = () => { state.trainTheme = tSel.value; setTrainMode(state.trainMode); };

  const dSel = document.getElementById('trainDiffSel');
  dSel.onchange = () => { state.trainDiff = Number(dSel.value); setTrainMode(state.trainMode); };

  buildLibChips();
  renderDailyPocket();
  updateGlobalChrome();

  // Header controls
  document.getElementById('brandHome').onclick = () => switchTab('train');
  document.getElementById('btnOpenAddProverb').onclick = openAddProverbModal;
  const hdrAddBtn = document.getElementById('btnHdrAddProverb');
  if (hdrAddBtn) hdrAddBtn.onclick = openAddProverbModal;
  document.getElementById('btnAtlasAdd').onclick = openAddProverbModal;
  document.getElementById('btnCommAdd').onclick = openAddProverbModal;
  document.getElementById('btnCommSync').onclick = () => syncCommunityProverbs(true);
  document.getElementById('btnCommLeave').onclick = () => {
    if (window.TigrignaCommunity) window.TigrignaCommunity.leaveCommunity();
    renderCommunityBanner();
    toast('📴 ናብ 100% ኦፍላይን ተመሊስካ — ዝወረዱ ምስላታት ግን ተዓቂቦም ኣለዉ።');
  };
  document.getElementById('apFull').oninput = updateAddProverbValidation;
  document.getElementById('apNote').oninput = updateAddProverbValidation;
  document.getElementById('apName').oninput = updateAddProverbValidation;
  document.getElementById('btnCloseAddProv').onclick = () => document.getElementById('addProverbModal').classList.add('hidden');
  document.getElementById('btnSaveLocalProv').onclick = () => saveUserProverb(false);
  document.getElementById('btnSaveAndSubmitProv').onclick = () => saveUserProverb(true);
  document.getElementById('btnExportMine').onclick = () => {
    const mine = state.userProverbs;
    const noted = Object.entries(state.notes).map(([id, text]) => {
      const p = state.byId.get(Number(id));
      return p ? `• #${p.id}: ${p.full}\n  ✍️ ${text}` : '';
    }).filter(Boolean);
    if (!mine.length && !noted.length) {
      toast('➕ ቅድም ናይ ባዕልኻ ምስላ ወይ መዘኻኸሪ ወስኽ!');
      return;
    }
    const out =
      `ጥንታዊ ምስላታት — ናተይ ዝዓቀብኩዎም ምስላታትን ትርጕማትን\n\n` +
      (mine.length ? `✨ ሓደስቲ ምስላታት (${mine.length}):\n` + mine.map(p => `• ${p.full}`).join('\n') + '\n\n' : '') +
      (noted.length ? `✍️ መዘኻኸሪታት (${noted.length}):\n` + noted.join('\n') : '');
    nativeShareText('ናተይ ምስላታት ትግርኛ', out);
  };
  document.getElementById('themeToggle').onclick = () => {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    localStorage.setItem('tp3_theme', next);
  };
  document.getElementById('soundToggle').onclick = () => {
    state.soundOn = !state.soundOn;
    document.getElementById('soundToggle').textContent = state.soundOn ? '🔊' : '🔇';
    persist();
    if (state.soundOn) playKrar(2);
  };
  document.getElementById('fontDown').onclick = () => {
    const idx = Math.max(0, FONT_STEPS.indexOf(document.documentElement.dataset.font) - 1);
    document.documentElement.dataset.font = FONT_STEPS[idx];
    localStorage.setItem('tp3_font', FONT_STEPS[idx]);
  };
  document.getElementById('fontUp').onclick = () => {
    const idx = Math.min(FONT_STEPS.length - 1, FONT_STEPS.indexOf(document.documentElement.dataset.font) + 1);
    document.documentElement.dataset.font = FONT_STEPS[idx];
    localStorage.setItem('tp3_font', FONT_STEPS[idx]);
  };

  // Bottom Nav
  document.querySelectorAll('.nav-btn').forEach(b => b.onclick = () => switchTab(b.dataset.tab));

  // Coach & Pocket
  document.getElementById('btnCoachAction').onclick = launchRecommended;
  document.getElementById('btnTogglePocket').onclick = () => {
    const body = document.getElementById('pocketBody');
    const open = body.classList.toggle('hidden');
    document.getElementById('pocketArrow').textContent = open ? '▾' : '▴';
  };

  // 4 Recall Modes
  document.querySelectorAll('.tier-btn').forEach(b => b.onclick = () => setTrainMode(b.dataset.tmode));
  document.getElementById('bBtnHint').onclick = () => {
    if (!state.bCurrent) return;
    const h = document.getElementById('bHintLine');
    h.textContent = `💡 ፍንጪ: ብ «${state.bCurrent.a.slice(0, 1)}…» ይጅምር (${state.bCurrent.a.length} ፊደላት)`;
    h.classList.remove('hidden');
  };
  document.getElementById('bBtnSkip').onclick = loadBlankQuestion;
  document.getElementById('bBtnNext').onclick = loadBlankQuestion;
  document.getElementById('bBtnSpoken').onclick = () => {
    if (!state.bCurrent) return;
    window.toggleSpoken(state.bCurrent.id);
    document.getElementById('bBtnSpoken').classList.toggle('on', state.spoken.has(state.bCurrent.id));
  };
  document.getElementById('bBtnNote').onclick = () => {
    if (state.bCurrent) window.openNoteModal(state.bCurrent.id);
  };
  document.getElementById('bBtnPoster').onclick = () => { if (state.bCurrent) window.openProverbPoster(state.bCurrent.id); };
  document.getElementById('bBtnSave').onclick = () => {
    if (!state.bCurrent) return;
    const id = state.bCurrent.id;
    if (state.saved.has(id)) state.saved.delete(id); else state.saved.add(id);
    document.getElementById('bBtnSave').textContent = state.saved.has(id) ? '★ ተዓቂቡ' : '☆ ዓቅብ';
    persist();
  };

  document.getElementById('btnNextMatch').onclick = loadMatchRound;

  // Recall grading
  document.getElementById('btnRevealRecall').onclick = () => {
    state.rRevealed = true;
    document.getElementById('rAnswerBox').classList.remove('hidden');
    document.getElementById('btnRevealRecall').classList.add('hidden');
    document.getElementById('recallGradeBar').classList.remove('hidden');
    document.getElementById('recallPostRow').classList.remove('hidden');
    playKrar(2, 0.1);
  };
  document.querySelectorAll('#recallGradeBar .grade-btn').forEach(b => {
    b.onclick = () => {
      if (!state.rCurrent) return;
      const g = Number(b.dataset.grade);
      recordOutcome(state.rCurrent.id, g);
      if (g >= 2) playKrar(Math.min(7, state.streak)); else if (g === 0) playWrong();
      loadRecallCard(state.trainMode === 'srs');
    };
  });
  document.getElementById('rBtnSpoken').onclick = () => {
    if (!state.rCurrent) return;
    window.toggleSpoken(state.rCurrent.id);
    document.getElementById('rBtnSpoken').classList.toggle('on', state.spoken.has(state.rCurrent.id));
  };
  document.getElementById('rBtnPoster').onclick = () => { if (state.rCurrent) window.openProverbPoster(state.rCurrent.id); };
  document.getElementById('rBtnSave').onclick = () => {
    if (!state.rCurrent) return;
    const id = state.rCurrent.id;
    if (state.saved.has(id)) state.saved.delete(id); else state.saved.add(id);
    document.getElementById('rBtnSave').textContent = state.saved.has(id) ? '★ ተዓቂቡ' : '☆ ዓቅብ';
    persist();
  };

  // #2 Scenarios v2 + Legacy Classic controls
  document.getElementById('btnStartDilemma').onclick = startDilemmas;
  document.getElementById('btnQuitDilemma').onclick = () => showTab2View('examHub');
  document.querySelectorAll('#v2SubTabs .v2-tab').forEach(b => {
    b.onclick = () => setV2Tab(b.dataset.v2tab);
  });
  document.getElementById('btnV2BackToChains').onclick = () => setV2Tab('chains');
  document.getElementById('btnV2ShowBullseye').onclick = revealV2Bullseye;
  document.getElementById('v2BtnNext').onclick = advanceV2Card;
  document.getElementById('v2BtnSpoken').onclick = () => {
    const bull = getV2BullseyeChoice();
    if (!bull) return;
    window.toggleSpoken(bull.choice.pid);
    document.getElementById('v2BtnSpoken').classList.toggle('on', state.spoken.has(bull.choice.pid));
  };
  document.getElementById('v2BtnPoster').onclick = () => {
    const bull = getV2BullseyeChoice();
    if (bull) window.openProverbPoster(bull.choice.pid);
  };
  document.getElementById('btnV2ReplayChain').onclick = () => {
    if (state.v2ActiveChainId) startV2Chain(state.v2ActiveChainId);
  };
  document.getElementById('btnV2MoreChains').onclick = () => setV2Tab('chains');

  document.getElementById('dilBtnSpoken').onclick = () => {
    if (!state.dilCur) return;
    window.toggleSpoken(state.dilCur.pid);
    document.getElementById('dilBtnSpoken').classList.toggle('on', state.spoken.has(state.dilCur.pid));
  };
  document.getElementById('dilBtnPoster').onclick = () => { if (state.dilCur) window.openProverbPoster(state.dilCur.pid); };
  document.getElementById('dilBtnNext').onclick = () => { state.dilIdx += 1; renderDilemma(); };

  // #4 Proverb Clash controls
  document.getElementById('btnStartClash').onclick = startClashes;
  document.getElementById('btnQuitClash').onclick = () => showTab2View('examHub');
  document.getElementById('btnVoteA').onclick = () => voteClash('A');
  document.getElementById('btnVoteB').onclick = () => voteClash('B');
  document.getElementById('btnVoteBoth').onclick = () => voteClash('BOTH');
  document.getElementById('btnClashPoster').onclick = () => {
    const cl = state.clashes[state.clashIdx];
    if (cl) window.openClashPoster(cl.id);
  };
  document.getElementById('clashPosterA').onclick = () => {
    const cl = state.clashes[state.clashIdx];
    if (cl) window.openProverbPoster(cl.idA);
  };
  document.getElementById('clashPosterB').onclick = () => {
    const cl = state.clashes[state.clashIdx];
    if (cl) window.openProverbPoster(cl.idB);
  };
  document.getElementById('btnSaveClashNote').onclick = () => {
    const cl = state.clashes[state.clashIdx];
    if (!cl) return;
    const val = document.getElementById('clashNoteInput').value.trim();
    if (val) state.clashNotes[String(cl.id)] = val;
    else delete state.clashNotes[String(cl.id)];
    persist();
    toast('💾 ርእይቶኻ ተዓቂቡ!');
  };
  document.getElementById('btnClashPrev').onclick = () => {
    state.clashIdx = (state.clashIdx - 1 + state.clashes.length) % state.clashes.length;
    renderClash();
  };
  document.getElementById('btnClashNext').onclick = () => {
    state.clashIdx = (state.clashIdx + 1) % state.clashes.length;
    renderClash();
  };

  // Exam controls
  document.getElementById('btnStartPlacement').onclick = () => startExam('placement');
  document.getElementById('btnStartDaily10').onclick = () => startExam('daily10');
  document.getElementById('btnStartSurvival').onclick = () => startExam('survival');
  document.getElementById('btnQuitExam').onclick = () => showTab2View('examHub');
  document.getElementById('exBtnReveal').onclick = () => {
    document.getElementById('exRecallReveal').classList.remove('hidden');
    document.getElementById('exBtnReveal').classList.add('hidden');
    document.getElementById('exSelfGrade').classList.remove('hidden');
  };
  document.querySelectorAll('#exSelfGrade .grade-btn').forEach(b => {
    b.onclick = () => {
      if (state.exAnswered) return;
      state.exAnswered = true;
      logExamAnswer(Number(b.dataset.eg), Date.now() - state.exQStart);
      nextExamQuestion();
    };
  });
  document.getElementById('btnFollowRec').onclick = launchRecommended;
  document.getElementById('btnExamBack').onclick = () => showTab2View('examHub');
  document.getElementById('btnShareExam').onclick = () => {
    const today = todayStr();
    const title = document.getElementById('resLevelTitle').textContent;
    const sc = document.getElementById('resScore').textContent;
    const grid = (state.exLog || []).map(x => (x.grade === 2 ? '🟩' : (x.grade === 1 ? '🟨' : '🟥'))).join('');
    const label = state.exType === 'daily10' ? `ዕለታዊ (${today})` : title;
    nativeShareText(
      'ጥንታዊ ምስላታት — LEON',
      `📜 ጥንታዊ ምስላታት · ${label}\nውጽኢት: ${sc} · 🔥 ${state.dayStreak}\n${grid}`
    );
  };

  // #7 Poster Studio Modal controls
  document.getElementById('btnClosePoster').onclick = () => document.getElementById('posterModal').classList.add('hidden');
  document.querySelectorAll('#posterPalettes .pal-btn').forEach(b => {
    b.onclick = () => {
      state.posterPalette = b.dataset.pal;
      persist();
      syncPaletteButtons();
      renderPosterCanvas();
      playKrar(1, 0.08);
    };
  });
  document.getElementById('posterIncludeNote').onchange = renderPosterCanvas;
  document.getElementById('btnSharePosterImg').onclick = sharePosterImage;
  document.getElementById('btnSharePosterText').onclick = () => nativeShareText('ጥንታዊ ምስላታት', getCurrentPosterCaption());

  // Library & Notes Modal
  document.getElementById('libSearch').oninput = e => { state.libQuery = e.target.value; state.libLimit = 60; renderLibrary(); };
  document.getElementById('libStatusSel').onchange = e => { state.libStatus = e.target.value; state.libLimit = 60; renderLibrary(); };
  document.getElementById('libDiffSel').onchange = e => { state.libDiff = Number(e.target.value); state.libLimit = 60; renderLibrary(); };
  document.getElementById('btnLoadMore').onclick = () => { state.libLimit += 60; renderLibrary(); };

  const btnShareHdr = document.getElementById('btnShareProverbsApp');
  if (btnShareHdr) btnShareHdr.onclick = () => window.LeonShareApp?.('proverbs', toast);
  const btnShareAbout = document.getElementById('btnAboutShareProverbs');
  if (btnShareAbout) btnShareAbout.onclick = () => window.LeonShareApp?.('proverbs', toast);

  document.getElementById('btnCloseNote').onclick = () => document.getElementById('noteModal').classList.add('hidden');
  document.getElementById('btnAskElder').onclick = () => {
    const p = state.byId.get(state.noteModalId);
    if (!p) return;
    nativeShareText(
      'ንዓቢ ሕተት',
      `ሰላም! እዚ ጥንታዊ ምስላ ትግርኛ ኣበይ ኣጋጣሚ እዩ ዝበሃል? ትርጕሙ ንገሩኒ:\n\n«${p.full}»\n\n— ጥንታዊ ምስላታት`
    );
  };
  const btnLeonAiProv = document.getElementById('btnAskLeonAiProverb');
  if (btnLeonAiProv) {
    btnLeonAiProv.onclick = async () => {
      const p = state.byId.get(state.noteModalId);
      const out = document.getElementById('leonProverbAiReply');
      if (!p || !out || !window.LeonAiClient) return;
      btnLeonAiProv.disabled = true;
      out.textContent = '✨ LEON AI ትርጉም ይሓስብ ኣሎ…';
      out.classList.remove('hidden');
      try {
        const res = await window.LeonAiClient.ask({
          domain: 'leon_proverbs',
          language: 'bi',
          prompt: `Explain the traditional Tigrigna proverb: «${p.full}»`,
        });
        out.textContent = res.reply || 'መልሲ ኣይተረኽበን።';
      } catch (_) {
        out.textContent = '☁️ LEON AI ንምጥቃም ኢንተርነት የድሊ።';
      } finally {
        btnLeonAiProv.disabled = false;
      }
    };
  }
  document.getElementById('btnSubmitNote').onclick = () => {
    const p = state.byId.get(state.noteModalId);
    const val = document.getElementById('noteTextarea').value.trim();
    if (!p || !val) {
      toast('✍️ ቅድም ትርጕም ወይ ዛንታ ኣብቲ ሳንዱቕ ጸሓፍ!');
      return;
    }
    state.notes[String(p.id)] = val;
    persist();
    const body =
      `ትርጕም ምስላ ኣበርክቶ (Proverb Meaning Contribution)\n` +
      `==========================================\n` +
      `Proverb #${p.id}: ${p.full}\n` +
      `Meaning / Story / Context:\n${val}\n\n` +
      `Sent from ጥንታዊ ምስላታት v5.3`;
    nativeSendEmail(AUTHOR_EMAIL, `Meaning for Proverb #${p.id}`, body);
  };
  document.getElementById('btnSaveNote').onclick = () => {
    if (!state.noteModalId) return;
    const val = document.getElementById('noteTextarea').value.trim();
    if (val) state.notes[String(state.noteModalId)] = val;
    else delete state.notes[String(state.noteModalId)];
    checkMedals(); persist();
    document.getElementById('noteModal').classList.add('hidden');
    toast('💾 መዘኻኸሪ ተዓቂቡ!');
    if (state.bCurrent && state.bCurrent.id === state.noteModalId && state.bAnswered) {
      const updated = state.notes[String(state.noteModalId)];
      const el = document.getElementById('bFbUserNote');
      if (updated) { el.textContent = `✍️ ${updated}`; el.classList.remove('hidden'); }
      else el.classList.add('hidden');
      document.getElementById('bBtnNote').classList.toggle('on', Boolean(updated));
    }
    if (state.activeTab === 'library') renderLibrary();
  };
  document.getElementById('btnDeleteNote').onclick = () => {
    if (!state.noteModalId) return;
    delete state.notes[String(state.noteModalId)];
    persist();
    document.getElementById('noteModal').classList.add('hidden');
    renderLibrary();
  };

  setTrainMode('blank');
}

document.addEventListener('DOMContentLoaded', init);
