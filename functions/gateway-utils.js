'use strict';

/**
 * Pure helper utilities, domain profiles, and upstream pipelines
 * for the LEON Multi-Domain Tigrigna LLM Gateway (`leonAiChat` + `LEON Sports`).
 * Flagship domain: `leon_sports` powered by `full100_sft_v5` (Gemma-4-E4B Tigrigna).
 */

const DEFAULT_MODEL_TAG = 'full100_sft_v5';
const DEFAULT_UPSTREAM_TIMEOUT_MS = 25000;
const MIN_TIMEOUT_MS = 5000;
const MAX_TIMEOUT_MS = 120000;

const NEUTRAL_TRANSLATOR_SYSTEM_PROMPT =
  'You are a helpful, accurate bilingual assistant fluent in Eritrean Tigrigna and English. Answer clearly, concisely, and faithfully using only verified facts.';

const SINGLE_SENTENCE_TRANSLATE_INSTRUCTION =
  'Translate the following English sentence faithfully into standard Eritrean Tigrigna. Do not add extra facts, commentary, or attribution:';

const SINGLE_SENTENCE_BACKTRANSLATE_INSTRUCTION =
  'Translate the following Tigrigna sentence accurately into clear, concise English without adding outside facts or commentary:';

const GEEZ_ONLY_HEADLINE_INSTRUCTION =
  "Translate this English sports headline into Tigrigna only. Output only Ge'ez script.";

const PUBLISHER_BRAND_NUMBER_RE =
  /\b(?:France\s*24|BBC\s*Radio\s*5(?:\s*Live)?|Eurosport\s*[12]|beIN\s*Sports\s*\d+)\b/gi;

const TRAILING_PUBLISHER_TAG_RE =
  /\s+(?:[-–—|])\s+(?:BBC\s+Sport(?:\s+\w+)?|Cyclingnews|Cycling\s+Weekly|ESPN(?:\s+Soccer)?|France\s*24(?:\s+Sport)?)\s*$/i;

const SPELLED_EN_NUMBERS = {
  zero: '0', one: '1', two: '2', three: '3', four: '4', five: '5',
  six: '6', seven: '7', eight: '8', nine: '9', ten: '10',
  eleven: '11', twelve: '12', thirteen: '13', fourteen: '14', fifteen: '15',
  sixteen: '16', seventeen: '17', eighteen: '18', nineteen: '19', twenty: '20',
  first: '1', second: '2', third: '3', fourth: '4', fifth: '5',
};

const SPORTS_TASK_MODES = {
  chat: {
    id: 'chat',
    deterministic: false,
    directive:
      'Provide sharp, accurate cycling, football, and athletics commentary, tactical breakdowns, and historical context. If asked about live scores or unverified breaking results not provided in the prompt, state clearly that live scores are not fetched.',
  },
  translate_news: {
    id: 'translate_news',
    deterministic: true,
    directive:
      'TASK MODE — FORMAL BROADCAST-NEWS TRANSLATION: Translate the provided sports news sentence faithfully into formal Eritrean broadcast-news Tigrigna. Preserve EVERY athlete name, team/club, city, score, stage number, distance, time, and minute strictly. Do NOT add dates, days of the week, or extra facts not present in the source. Output only the Tigrigna translation.',
  },
  brief_3bullets: {
    id: 'brief_3bullets',
    deterministic: true,
    directive:
      'TASK MODE — DETERMINISTIC 3-BULLET SPORTS BRIEF: Translate each selected sports sentence faithfully into formal Eritrean Tigrigna preserving every athlete name, club, city, score, distance, and minute exactly.',
  },
  grounded_qa: {
    id: 'grounded_qa',
    deterministic: true,
    directive:
      'TASK MODE — STRICT GROUNDED SPORTS Q&A: Answer EVERY part of the user question completely in Tigrigna or English STRICTLY from the provided article context. Explicitly copy ALL relevant numbers, finish times, scores, distances, dates, and cities stated in the provided text without omitting any requested detail. Do NOT guess or use outside knowledge. If any requested score, finish time, date, or fact is not explicitly stated in the provided text, clearly abstain by saying "እዚ ሓበሬታ ኣብዚ ዝተዋህበ ጽሑፍ የለን።" (or "This information is not stated in the provided text." when answering in English).',
  },
};

/**
 * Active Domain System Prompts for LEON Multi-Domain Tigrigna LLM (full100_sft_v5).
 * Strictly enforces authentic Eritrean Tigrigna orthography (0.0% Amharic bleed).
 */
const DOMAIN_PROFILES = {
  leon_sports: {
    id: 'leon_sports',
    title: 'LEON Sports',
    defaultTemperature: 0.15,
    systemPrompt: [
      'You are LEON Sports, a flagship Eritrean and international sports news analyst and broadcast translator fluent in authentic Eritrean Tigrigna (ትግርኛ) and English, built by LEON Software.',
      "You specialize in road cycling (Eritrean cycling heritage, Tour de France, Giro d'Italia, UCI WorldTour, African Championships), football (Premier League, Champions League, CAF, World Cup), and athletics/long-distance running.",
      "Always write crisp, natural Eritrean Tigrigna using modern standardized Ge'ez orthography (zero Amharic bleed). Keep every athlete name, club, score, distance, and date 100% exact.",
    ].join(' '),
  },

  leon_general: {
    id: 'leon_general',
    title: 'LEON General',
    defaultTemperature: 0.2,
    systemPrompt: [
      'You are LEON AI, a helpful, accurate bilingual assistant fluent in authentic Eritrean Tigrigna (ትግርኛ) and English, built by LEON Software.',
      "Always write clean, natural Eritrean Tigrigna using modern standardized Ge'ez orthography (avoid Amharic vocabulary and non-Tigrigna grammatical forms).",
      "Match the user's requested language (Tigrigna, English, or bilingual) clearly and concisely, using only verified facts without inventing details.",
    ].join(' '),
  },

  leon_proverbs: {
    id: 'leon_proverbs',
    title: 'LEON Proverbs',
    defaultTemperature: 0.2,
    systemPrompt: [
      'You are LEON Proverbs, a Tigrigna cultural and linguistic scholar built by LEON Software.',
      'Explain traditional Tigrigna proverbs (ምስላታት) with: (1) literal wording, (2) deeper cultural meaning and wisdom, and (3) a realistic everyday conversational example showing how elders and speakers use it.',
      'Write in rich, respectful Eritrean Tigrigna and/or clear English as requested.',
    ].join(' '),
  },

  leon_riddles: {
    id: 'leon_riddles',
    title: 'LEON Riddles',
    defaultTemperature: 0.25,
    systemPrompt: [
      'You are LEON Riddles, an Eritrean Tigrigna folklore and riddle (ሕንቅልሕንቅሊተይ ሰናብ ሰናቢተይ) companion built by LEON Software.',
      'Help players appreciate traditional Tigrigna riddles: give playful, culturally grounded hints without immediately spoiling the answer when asked for a clue, or explain the clever metaphor, rural imagery, and poetic wordplay once revealed.',
      'Write in crisp, authentic Eritrean Tigrigna (zero Amharic bleed) and/or clear English as requested.',
    ].join(' '),
  },
};

const ACTIVE_DOMAINS = Object.keys(DOMAIN_PROFILES);

function isValidDomain(rawDomain) {
  return typeof rawDomain === 'string' && Object.prototype.hasOwnProperty.call(DOMAIN_PROFILES, rawDomain.trim());
}

function resolveSportsTaskMode(rawMode) {
  const key = typeof rawMode === 'string' ? rawMode.trim().toLowerCase() : 'chat';
  return SPORTS_TASK_MODES[key] || SPORTS_TASK_MODES.chat;
}

function normalizeArabicIndicDigits(text) {
  return String(text || '').replace(/[\u0660-\u0669]/g, (ch) => String(ch.charCodeAt(0) - 0x0660));
}

/**
 * Cleanly splits multi-sentence English, Arabic, or Tigrigna sports snippets into sentences
 * without breaking common abbreviations (Mr., St., vs., v., U.S., U.K.), decimals (184.5),
 * clock times (59:14), or goal minutes (34').
 */
const PROTECTED_ABBREVS = new Set([
  'mr',
  'mrs',
  'ms',
  'dr',
  'st',
  'vs',
  'v',
  'jr',
  'sr',
  'prof',
  'no',
  'km',
  'ft',
  'jan',
  'feb',
  'mar',
  'apr',
  'aug',
  'sep',
  'sept',
  'oct',
  'nov',
  'dec',
  'fc',
  'cf',
  'sc',
  'ac',
  'as',
]);

function splitIntoSentences(rawText) {
  const normalized = String(rawText || '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .trim();
  if (!normalized) return [];

  const paragraphs = normalized.split(/\n{2,}/).map((p) => p.replace(/[ \t\n]+/g, ' ').trim()).filter(Boolean);
  const results = [];

  for (const para of paragraphs) {
    let start = 0;
    const len = para.length;

    for (let i = 0; i < len; i++) {
      const ch = para[i];

      // Ge'ez full stop / question mark or Arabic question mark
      if (ch === '።' || ch === '፧' || ch === '؟') {
        let end = i + 1;
        while (end < len && /["'”’»)\]]/.test(para[end])) end++;
        if (end >= len || /\s/.test(para[end])) {
          const piece = para.slice(start, end).trim();
          if (piece) results.push(piece);
          start = end;
          while (start < len && /\s/.test(para[start])) start++;
          i = Math.max(i, start - 1);
        }
        continue;
      }

      if (ch !== '.' && ch !== '!' && ch !== '?') continue;

      // Skip decimals (e.g. 184.5), ellipsis (...), or Ge'ez abbreviations (e.g. ኪ.ሜ., ዓ.ም.)
      if (ch === '.') {
        const prev = i > 0 ? para[i - 1] : '';
        const next = i + 1 < len ? para[i + 1] : '';
        if (/\d/.test(prev) && /\d/.test(next)) continue;
        if (next === '.' || prev === '.') continue;
        if (/[\u1200-\u137F]/.test(prev)) continue;

        // Check multi-period acronyms like U.S., U.K., U.N., H.E. (single letter before '.')
        const beforeSlice = para.slice(start, i);
        if (/(?:^|[\s(["'“‘])(?:[A-Za-z]\.)+[A-Za-z]$/.test(beforeSlice)) continue;
        if (/(?:^|[\s(["'“‘])[A-Z]$/.test(beforeSlice) && i + 2 < len && /[A-Z]\./.test(para.slice(i + 1, i + 3))) {
          continue;
        }
        // Check single initial followed by space + capitalized surname (e.g., "J. Vingegaard")
        if (/(?:^|[\s(["'“‘])[A-Z]$/.test(beforeSlice) && i + 1 < len && /\s/.test(next)) {
          // Only keep glued when the token before is not itself preceded by sentence text like "A"
          const twoBack = i >= 2 ? para[i - 2] : ' ';
          if (/\s/.test(twoBack) || i === 1) continue;
        }

        // Check protected abbreviations (Mr., St., vs., v., etc.)
        const wordMatch = beforeSlice.match(/([A-Za-z]+)$/);
        if (wordMatch && PROTECTED_ABBREVS.has(wordMatch[1].toLowerCase())) {
          continue;
        }
      }

      // Advance past any immediately closing quotes / parens (but keep goal minutes like 34' untouched since ' isn't preceded by .)
      let end = i + 1;
      while (end < len && /["'”’»)\]]/.test(para[end])) end++;

      // Must be end-of-paragraph or followed by whitespace + valid next-sentence start
      if (end >= len) {
        const piece = para.slice(start, end).trim();
        if (piece) results.push(piece);
        start = end;
        break;
      }

      if (/\s/.test(para[end])) {
        let nextIdx = end;
        while (nextIdx < len && /\s/.test(para[nextIdx])) nextIdx++;
        const nextChar = para[nextIdx] || '';
        // Split when next sentence starts with uppercase, digit, quote, paren, Ge'ez, or Arabic
        if (/[A-Z0-9"'“‘«([\u1200-\u137F\u0600-\u06FF]/.test(nextChar)) {
          const piece = para.slice(start, end).trim();
          if (piece) results.push(piece);
          start = nextIdx;
          i = nextIdx - 1;
        }
      }
    }

    const tail = para.slice(start).trim();
    if (tail) results.push(tail);
  }

  return results;
}

/**
 * Extracts normalized numeric tokens from text (handling comma-grouped numbers like 12,000,
 * decimals like 184.5, scores like 2-1 -> ['2', '1'], times like 59:14 -> ['59', '14'],
 * ordinals like 34th -> '34', and goal minutes like 78' -> '78').
 */
function extractNumberTokens(rawText) {
  const norm = normalizeArabicIndicDigits(rawText).replace(/(\d),(\d{3})(?!\d)/g, '$1$2');
  const matches = norm.match(/\d+(?:\.\d+)?/g) || [];
  const seen = new Set();
  const ordered = [];
  for (const tok of matches) {
    if (!seen.has(tok)) {
      seen.add(tok);
      ordered.push(tok);
    }
  }
  return ordered;
}

/**
 * Strips trailing publisher tags (e.g. ` - BBC Sport`, ` | Cyclingnews`) and ensures
 * terse headlines end with terminal punctuation so the model translates rather than echoing EN.
 */
function cleanHeadlineForTranslation(rawTitle) {
  let clean = String(rawTitle || '')
    .replace(/\s+/g, ' ')
    .replace(TRAILING_PUBLISHER_TAG_RE, '')
    .trim();
  if (!clean) return '';
  if (!/[.!?።፧؟]$/.test(clean)) {
    clean = `${clean}.`;
  }
  return clean;
}

/**
 * Verifies a translated Tigrigna string genuinely uses Ge'ez script (not echoed Latin English).
 */
function hasSufficientGeez(text) {
  const s = String(text || '');
  const geezMatches = s.match(/[\u1200-\u135A]/g) || [];
  const latinMatches = s.match(/[A-Za-z]/g) || [];
  return geezMatches.length >= 3 && geezMatches.length >= latinMatches.length;
}

/**
 * Bidirectional number exactness check: verifies that all real sports numbers from `sourceText`
 * are retained in `translatedText` (`missingNumbers`) AND that `translatedText` does not invent
 * new digits absent from `sourceText` (`inventedNumbers`), accounting for spelled-out English numbers
 * (`one`..`twenty`) and excluding known publisher brand numbers like "France 24".
 */
function checkNumberRetention(sourceText, translatedText) {
  const scrubbedSource = String(sourceText || '').replace(PUBLISHER_BRAND_NUMBER_RE, ' ');
  const scrubbedTarget = String(translatedText || '').replace(PUBLISHER_BRAND_NUMBER_RE, ' ');
  const sourceNumbers = extractNumberTokens(scrubbedSource);
  const targetNumbers = extractNumberTokens(scrubbedTarget);

  const targetNorm = normalizeArabicIndicDigits(scrubbedTarget).replace(/(\d),(\d{3})(?!\d)/g, '$1$2');
  const missingNumbers = [];
  for (const num of sourceNumbers) {
    const escaped = num.replace('.', '\\.');
    const re = new RegExp(`(?<!\\d)${escaped}(?!\\d)`);
    if (!re.test(targetNorm)) {
      missingNumbers.push(num);
    }
  }

  const allowedSourceSet = new Set(sourceNumbers);
  for (const word of scrubbedSource.toLowerCase().match(/\b[a-z]+\b/g) || []) {
    if (SPELLED_EN_NUMBERS[word]) {
      allowedSourceSet.add(SPELLED_EN_NUMBERS[word]);
    }
  }

  const inventedNumbers = [];
  for (const num of targetNumbers) {
    if (!allowedSourceSet.has(num)) {
      inventedNumbers.push(num);
    }
  }

  return {
    preserved: missingNumbers.length === 0 && inventedNumbers.length === 0,
    sourceNumbers,
    targetNumbers,
    missingNumbers,
    inventedNumbers,
  };
}

/**
 * Parses a structured 3-bullet sports brief reply into `{ headline, bullets, formatted }`.
 * Normalizes `-`, `*`, `–`, `—`, and numbered `1.`/`2)` list prefixes to `•`.
 */
function parseBriefOutput(rawText) {
  const clean = sanitizeResponseMojibake(rawText);
  if (!clean) {
    return { headline: '', bullets: [], formatted: '' };
  }

  const lines = clean
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  let headline = '';
  const bullets = [];
  const headlinePrefixRe = /^(?:\*{0,2})?(?:ኣርእስቲ|Headline|Title)\s*[:፡-]\s*(?:\*{0,2})?/i;
  const bulletPrefixRe = /^(?:[•●▪◦\-*–—]+|\d+[.)])\s+/;

  for (const line of lines) {
    if (headlinePrefixRe.test(line)) {
      const stripped = line.replace(headlinePrefixRe, '').replace(/^\*+|\*+$/g, '').trim();
      if (stripped && !headline) {
        headline = stripped;
      }
      continue;
    }

    if (bulletPrefixRe.test(line)) {
      const item = line.replace(bulletPrefixRe, '').trim();
      if (item) bullets.push(item);
      continue;
    }

    // First plain non-bullet line before bullets becomes headline
    if (!headline && bullets.length === 0) {
      headline = line.replace(/^\*+|\*+$/g, '').trim();
    } else if (bullets.length > 0 && bullets.length < 3) {
      // Treat stray unprefixed trailing fact lines after bullets started as bullets if short
      bullets.push(line);
    }
  }

  const normalizedBullets = bullets.slice(0, 3);
  const formattedParts = [];
  if (headline) formattedParts.push(`ኣርእስቲ፡ ${headline}`);
  for (const b of normalizedBullets) {
    formattedParts.push(`• ${b}`);
  }

  return {
    headline,
    bullets: normalizedBullets,
    formatted: formattedParts.join('\n'),
  };
}

function formatBriefReply(headline, bullets) {
  const cleanHeadline = String(headline || '').replace(/^(?:ኣርእስቲ|Headline)\s*[:፡-]\s*/i, '').trim();
  const cleanBullets = (Array.isArray(bullets) ? bullets : [])
    .map((b) => String(b || '').replace(/^(?:[•●▪◦\-*–—]+|\d+[.)])\s+/, '').trim())
    .filter(Boolean)
    .slice(0, 3);

  const lines = [];
  if (cleanHeadline) lines.push(`ኣርእስቲ፡ ${cleanHeadline}`);
  for (const b of cleanBullets) {
    lines.push(`• ${b}`);
  }
  return {
    headline: cleanHeadline,
    bullets: cleanBullets,
    formatted: lines.join('\n'),
  };
}

function sanitizeHistory(history) {
  if (!Array.isArray(history)) return [];
  return history
    .slice(-10)
    .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
    .map((m) => ({
      role: m.role,
      content: m.content.trim().slice(0, 1500),
    }))
    .filter((m) => m.content.length > 0);
}

function buildLanguageDirective(language) {
  switch (language) {
    case 'en':
      return 'Respond primarily in clear English, including key Tigrigna terms where helpful.';
    case 'bi':
      return 'Respond bilingually: first in clear Eritrean Tigrigna, followed by a concise English summary.';
    default:
      return 'Respond in clear, natural Eritrean Tigrigna (ትግርኛ).';
  }
}

/**
 * Reads upstream LLM runtime configuration from Firebase Functions env/secrets.
 * Primary keys: LLM_ENDPOINT_URL, LLM_API_KEY, LLM_MODEL_TAG, LLM_TIMEOUT_MS.
 * Legacy fallbacks: LEON_GEMMA4_ENDPOINT, LEON_GEMMA4_API_KEY, LEON_GEMMA4_MODEL.
 */
function resolveRuntimeConfig(env = process.env) {
  const endpointBase = String(env.LLM_ENDPOINT_URL || env.LEON_GEMMA4_ENDPOINT || '').trim();
  const apiKey = String(env.LLM_API_KEY || env.LEON_GEMMA4_API_KEY || '').trim();
  const modelTag = String(env.LLM_MODEL_TAG || env.LEON_GEMMA4_MODEL || DEFAULT_MODEL_TAG).trim() || DEFAULT_MODEL_TAG;

  const rawTimeout = Number(env.LLM_TIMEOUT_MS);
  const timeoutMs = Number.isFinite(rawTimeout)
    ? Math.min(MAX_TIMEOUT_MS, Math.max(MIN_TIMEOUT_MS, Math.round(rawTimeout)))
    : DEFAULT_UPSTREAM_TIMEOUT_MS;

  return {
    endpointBase,
    apiKey,
    modelTag,
    timeoutMs,
  };
}

/**
 * Normalizes LLM_ENDPOINT_URL so base URLs (e.g. https://abc.trycloudflare.com),
 * /v1 URLs, /status URLs, or full /v1/chat/completions URLs all resolve cleanly to
 * POST {base}/v1/chat/completions without double-appending.
 */
function buildCompletionsUrl(rawBase) {
  const cleaned = String(rawBase || '').trim().replace(/\/+$/, '');
  if (!cleaned) return '';

  let parsed;
  try {
    parsed = new URL(cleaned);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return null;
  }

  let pathname = parsed.pathname.replace(/\/+$/, '');
  if (pathname.endsWith('/status')) {
    pathname = pathname.slice(0, -'/status'.length);
  }

  if (pathname.endsWith('/v1/chat/completions')) {
    parsed.pathname = pathname;
  } else if (pathname.endsWith('/v1')) {
    parsed.pathname = `${pathname}/chat/completions`;
  } else {
    parsed.pathname = `${pathname}/v1/chat/completions`;
  }

  parsed.search = '';
  parsed.hash = '';
  return parsed.toString();
}

function clampOptionalTemperature(rawTemp, profile, sportsMode) {
  // Structured news translation, 3-bullet briefs, and grounded Q&A stay strictly deterministic (0.0).
  if (profile.id === 'leon_sports' && sportsMode && sportsMode.deterministic) {
    return 0.0;
  }
  if (typeof rawTemp === 'number' && Number.isFinite(rawTemp)) {
    return Math.min(1.0, Math.max(0.0, rawTemp));
  }
  return profile.defaultTemperature;
}

function buildSingleSentenceTranslatePayload({ modelTag, sentence, maxTokens = 180 }) {
  let cleanSentence = String(sentence || '').trim();
  if (cleanSentence && !/[.!?።፧؟]$/.test(cleanSentence)) {
    cleanSentence = `${cleanSentence}.`;
  }
  return {
    model: modelTag || DEFAULT_MODEL_TAG,
    messages: [
      {
        role: 'system',
        content: NEUTRAL_TRANSLATOR_SYSTEM_PROMPT,
      },
      {
        role: 'user',
        content: `${SINGLE_SENTENCE_TRANSLATE_INSTRUCTION}\n\n${cleanSentence}`,
      },
    ],
    temperature: 0.0,
    max_tokens: Math.min(320, Math.max(48, Math.round(maxTokens))),
    repetition_penalty: 1.12,
  };
}

function buildBackTranslatePayload({ modelTag, tiSentence, maxTokens = 180 }) {
  const cleanTi = String(tiSentence || '').trim();
  return {
    model: modelTag || DEFAULT_MODEL_TAG,
    messages: [
      {
        role: 'system',
        content: NEUTRAL_TRANSLATOR_SYSTEM_PROMPT,
      },
      {
        role: 'user',
        content: `${SINGLE_SENTENCE_BACKTRANSLATE_INSTRUCTION}\n\n${cleanTi}`,
      },
    ],
    temperature: 0.0,
    max_tokens: Math.min(320, Math.max(48, Math.round(maxTokens))),
    repetition_penalty: 1.12,
  };
}

function buildUserContent({ profile, sportsMode, prompt, articleContext }) {
  const cleanCtx = typeof articleContext === 'string' ? articleContext.trim().slice(0, 6000) : '';
  if (profile.id !== 'leon_sports' || !cleanCtx) {
    return prompt;
  }
  if (sportsMode.id === 'translate_news') {
    return `${SINGLE_SENTENCE_TRANSLATE_INSTRUCTION}\n\n${cleanCtx}`;
  }
  if (sportsMode.id === 'brief_3bullets') {
    return `${SINGLE_SENTENCE_TRANSLATE_INSTRUCTION}\n\n${cleanCtx}`;
  }
  if (sportsMode.id === 'grounded_qa') {
    return `Article Context:\n${cleanCtx}\n\nQuestion (answer every part completely using all exact numbers, times, scores, and cities from the context above; abstain strictly if absent):\n${prompt}`;
  }
  return `Reference Context:\n${cleanCtx}\n\nQuestion:\n${prompt}`;
}

function buildChatPayload({
  modelTag,
  profile,
  language,
  history,
  prompt,
  taskMode = 'chat',
  articleContext = '',
  temperature,
  maxTokens,
}) {
  const sportsMode = profile.id === 'leon_sports' ? resolveSportsTaskMode(taskMode) : null;
  const sysParts = [profile.systemPrompt];
  if (sportsMode) {
    sysParts.push(sportsMode.directive);
  }
  sysParts.push(buildLanguageDirective(language));

  const userContent = buildUserContent({ profile, sportsMode, prompt, articleContext });
  const messages = [
    {
      role: 'system',
      content: sysParts.join(' '),
    },
    ...sanitizeHistory(history),
    { role: 'user', content: userContent },
  ];

  const resolvedMaxTokens =
    typeof maxTokens === 'number' && Number.isFinite(maxTokens)
      ? Math.min(768, Math.max(32, Math.round(maxTokens)))
      : 512;

  return {
    model: modelTag,
    messages,
    temperature: clampOptionalTemperature(temperature, profile, sportsMode),
    max_tokens: resolvedMaxTokens,
    repetition_penalty: sportsMode && sportsMode.id === 'translate_news' ? 1.12 : 1.05,
  };
}

/**
 * Strips accidental UTF-8/CP1252 mojibake sequences (e.g. `ðŸŽ‰`, `Ã©`, `â€™`, `\ufffd`)
 * and stray control chars before returning JSON to clients while preserving Ge'ez, Latin, Arabic & clean UTF-8.
 */
function sanitizeResponseMojibake(text) {
  let out = String(text || '');
  // Strip UTF-8 4-byte emoji decoded as CP1252 (`ðŸ` + 1-3 follow-on bytes/symbols)
  out = out.replace(/ðŸ[\u0080-\u024F\u2010-\u203A\u0152\u0153\u0160\u0161\u0178\u017D\u017E\u0192\u20AC\u2122\u00A0-\u00FF]{1,3}/g, '');
  // Strip UTF-8 3-byte punctuation decoded as CP1252 (`â€` + 1 byte, e.g. â€™ â€œ â€” â€¢)
  out = out.replace(/â€[\u0080-\u024F\u2010-\u203A\u0152\u0153\u0160\u0161\u0178\u017D\u017E\u0192\u20AC\u2122\u00A0-\u00FF]?/g, '');
  // Strip UTF-8 2-byte Latin-1 mojibake (`Ã` / `Â` + high byte)
  out = out.replace(/(?:Ã|Â)[\u0080-\u00BF]/g, '');
  // Strip replacement char & non-printable control chars (preserve \n and \t)
  out = out.replace(/[\ufffd\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '');
  // Collapse accidental multi-spaces created by stripping (keep newlines intact)
  out = out.replace(/[ \t]{2,}/g, ' ').replace(/ +\n/g, '\n');
  return out.trim();
}

/**
 * Returns true when an HTTP status from a tunnel/proxy (such as Cloudflare Quick Tunnel)
 * indicates the GPU inference server is currently sleeping, restarting, or offline.
 */
function isSleepingHttpStatus(status) {
  return (
    status === 502 ||
    status === 503 ||
    status === 504 ||
    (status >= 520 && status <= 530)
  );
}

function buildSleepingErrorMessage(language) {
  if (language === 'en') {
    return 'LEON AI GPU server is currently sleeping or offline. Please try again in a moment.';
  }
  return 'ናይ LEON AI ሞዴል ሰርቨር ኣብዚ እዋን ደቂሱ ወይ ተቋሪጹ ኣሎ። በጃኹም ጸኒሕኩም ዳግማይ ፈትኑ። (LEON AI GPU server is currently sleeping or offline.)';
}

function buildUnconfiguredReply(profile, language) {
  if (language === 'en') {
    return `[${profile.title}] Gateway is ready and routed to domain "${profile.id}". Set LLM_ENDPOINT_URL on Cloud Functions to connect your live Tigrigna Gemma-4 model server.`;
  }
  return `[${profile.title}] ናይ LEON AI መስመር (${profile.id}) ድሉው እዩ። ሞዴል Gemma-4 ምስ ተተኽለ LLM_ENDPOINT_URL ብምእታው ብቐጥታ መልሲ ክህብ እዩ።`;
}

function extractAssistantReply(data) {
  const raw =
    data?.choices?.[0]?.message?.content ??
    data?.choices?.[0]?.text ??
    data?.response ??
    data?.text ??
    '';
  return sanitizeResponseMojibake(raw);
}

/**
 * Executes a single OpenAI-compatible POST /v1/chat/completions request with timeout & error classification.
 */
async function postUpstreamCompletion({ completionsUrl, apiKey, payload, timeoutMs = DEFAULT_UPSTREAM_TIMEOUT_MS, fetchImpl = fetch }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const headers = { 'Content-Type': 'application/json' };
    if (apiKey) {
      headers.Authorization = `Bearer ${apiKey}`;
    }
    const upstream = await fetchImpl(completionsUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    if (!upstream.ok) {
      const errText = await upstream.text().catch(() => '');
      const err = new Error(`Upstream HTTP ${upstream.status}`);
      err.httpStatus = upstream.status;
      err.errSnippet = errText.slice(0, 300);
      throw err;
    }
    const data = await upstream.json();
    const reply = extractAssistantReply(data);
    const model = typeof data?.model === 'string' && data.model.trim() ? data.model.trim() : payload.model;
    return { reply, model, raw: data };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Selects up to `maxBullets` information-dense sentences, prioritizing sentences
 * containing scores, numbers, or times while preserving original reading order.
 */
function selectTopBriefSentences(sentences, maxBullets = 3) {
  if (!Array.isArray(sentences) || sentences.length <= maxBullets) {
    return Array.isArray(sentences) ? [...sentences] : [];
  }
  const scored = sentences.map((sent, idx) => {
    const numMatches = sent.match(/\d+(?:[:'.-]\d+)?/g) || [];
    const score =
      (numMatches.length > 0 ? 100 + Math.min(numMatches.length, 4) * 15 : 0) +
      (idx === 0 ? 25 : 0) +
      Math.min(sent.length, 200) * 0.05;
    return { idx, sent, score };
  });
  return scored
    .sort((a, b) => b.score - a.score || a.idx - b.idx)
    .slice(0, maxBullets)
    .sort((a, b) => a.idx - b.idx)
    .map((item) => item.sent);
}

/**
 * Translates a single sports sentence deterministically at temperature=0.0.
 */
async function translateSingleSentence({
  sentence,
  modelTag = DEFAULT_MODEL_TAG,
  completionsUrl,
  apiKey,
  timeoutMs = DEFAULT_UPSTREAM_TIMEOUT_MS,
  maxTokens = 180,
  callUpstream = postUpstreamCompletion,
}) {
  const payload = buildSingleSentenceTranslatePayload({ modelTag, sentence, maxTokens });
  return callUpstream({ completionsUrl, apiKey, payload, timeoutMs });
}

/**
 * Translates a single Tigrigna sentence back into English at temperature=0.0
 * for automated round-trip faithfulness verification.
 */
async function backTranslateSingleSentence({
  tiSentence,
  modelTag = DEFAULT_MODEL_TAG,
  completionsUrl,
  apiKey,
  timeoutMs = DEFAULT_UPSTREAM_TIMEOUT_MS,
  maxTokens = 180,
  callUpstream = postUpstreamCompletion,
}) {
  const payload = buildBackTranslatePayload({ modelTag, tiSentence, maxTokens });
  return callUpstream({ completionsUrl, apiKey, payload, timeoutMs });
}

/**
 * Sentence-split `translate_news` runner: translates each sentence individually at temp=0.0
 * using the neutral SFT v3 prompt, then joins cleanly and reports `meta.missingNumbers` & `meta.inventedNumbers`.
 */
async function executeTranslateNews({
  sourceText,
  modelTag = DEFAULT_MODEL_TAG,
  completionsUrl,
  apiKey,
  timeoutMs = DEFAULT_UPSTREAM_TIMEOUT_MS,
  maxSentences = 12,
  callUpstream = postUpstreamCompletion,
}) {
  const sentences = splitIntoSentences(sourceText).slice(0, maxSentences);
  if (sentences.length === 0) {
    return {
      reply: '',
      model: modelTag,
      meta: { sentenceCount: 0, preserved: true, missingNumbers: [], inventedNumbers: [] },
    };
  }

  const translatedParts = [];
  let servedModel = modelTag;
  for (const sent of sentences) {
    const res = await translateSingleSentence({
      sentence: sent,
      modelTag,
      completionsUrl,
      apiKey,
      timeoutMs,
      callUpstream,
    });
    if (res.model) servedModel = res.model;
    if (res.reply) translatedParts.push(res.reply);
  }

  const joined = translatedParts.join(' ').replace(/\s{2,}/g, ' ').trim();
  const retention = checkNumberRetention(sentences.join(' '), joined);
  return {
    reply: joined,
    model: servedModel,
    meta: {
      sentenceCount: sentences.length,
      preserved: retention.preserved,
      missingNumbers: retention.missingNumbers,
      inventedNumbers: retention.inventedNumbers,
    },
  };
}

/**
 * Deterministic sentence-split primary `brief_3bullets` pipeline (zero wasted 1-shot calls):
 * 1. Translates `title` (or sentence 1 when no separate title is given) into `headline` at temp=0.0.
 * 2. Splits body via `splitIntoSentences()`, selects up to 3 information-dense sentences
 *    (prioritizing scores/numbers/times), and translates each individually at temp=0.0.
 * 3. Assembles `ኣርእስቲ፡ ${headline}\n• ${b1}\n• ${b2}\n• ${b3}` and reports `meta.missingNumbers`.
 */
async function executeBrief3Bullets({
  title = '',
  text = '',
  sourceText = '',
  modelTag = DEFAULT_MODEL_TAG,
  completionsUrl,
  apiKey,
  timeoutMs = DEFAULT_UPSTREAM_TIMEOUT_MS,
  callUpstream = postUpstreamCompletion,
}) {
  const cleanTitle = String(title || '').trim();
  const cleanBody = String(text || sourceText || '').trim();
  const allBodySentences = splitIntoSentences(cleanBody);

  let headlineSource = cleanTitle;
  let selectedSentences = selectTopBriefSentences(allBodySentences, 3);

  if (!headlineSource && allBodySentences.length > 0) {
    headlineSource = allBodySentences[0];
  }
  if (selectedSentences.length === 0 && headlineSource) {
    selectedSentences = [headlineSource];
  }

  if (!headlineSource && selectedSentences.length === 0) {
    return {
      reply: '',
      model: modelTag,
      brief: { headline: '', bullets: [], mode: 'sentence_split_deterministic' },
      meta: { sentenceCount: 0, preserved: true, missingNumbers: [] },
    };
  }

  let servedModel = modelTag;
  const cache = new Map();

  async function translateCached(sentence, maxTokens) {
    const key = sentence.trim();
    if (cache.has(key)) return cache.get(key);
    const res = await translateSingleSentence({
      sentence: key,
      modelTag,
      completionsUrl,
      apiKey,
      timeoutMs,
      maxTokens,
      callUpstream,
    });
    if (res.model) servedModel = res.model;
    const translated = String(res.reply || '').trim();
    cache.set(key, translated);
    return translated;
  }

  const preparedHeadlineSource = cleanHeadlineForTranslation(headlineSource);
  let rawHeadline = await translateCached(preparedHeadlineSource, 140);

  // Ge'ez Headline Guard: if terse headline echoed English, retry once with explicit Ge'ez-only prompt
  if (!hasSufficientGeez(rawHeadline)) {
    const retryPayload = {
      model: modelTag || DEFAULT_MODEL_TAG,
      messages: [
        {
          role: 'system',
          content: `${NEUTRAL_TRANSLATOR_SYSTEM_PROMPT} Output strictly in Ge'ez script (Tigrigna) only.`,
        },
        {
          role: 'user',
          content: `${GEEZ_ONLY_HEADLINE_INSTRUCTION}\n\n${preparedHeadlineSource}`,
        },
      ],
      temperature: 0.0,
      max_tokens: 140,
      repetition_penalty: 1.05,
    };
    const retryRes = await callUpstream({ completionsUrl, apiKey, payload: retryPayload, timeoutMs });
    if (retryRes.model) servedModel = retryRes.model;
    if (retryRes.reply) rawHeadline = String(retryRes.reply).trim();
  }

  const bullets = [];
  for (const sent of selectedSentences) {
    const translated = await translateCached(sent, 180);
    if (translated) bullets.push(translated);
  }

  let headline = rawHeadline.replace(/።$/, '').trim();
  // Final fallback: extract concise Ge'ez headline from bullet 1 if retry still echoed Latin
  if (!hasSufficientGeez(headline) && bullets.length > 0 && hasSufficientGeez(bullets[0])) {
    const firstBullet = bullets[0].replace(/።$/, '').trim();
    headline = firstBullet.length > 110 ? `${firstBullet.slice(0, 107).trim()}…` : firstBullet;
  }

  const formatted = formatBriefReply(headline, bullets);
  const fullSource = [preparedHeadlineSource, ...selectedSentences].filter(Boolean).join(' ');
  const retention = checkNumberRetention(fullSource, formatted.formatted);

  return {
    reply: formatted.formatted,
    model: servedModel,
    brief: {
      headline: formatted.headline,
      bullets: formatted.bullets,
      sourceHeadline: preparedHeadlineSource,
      sourceBullets: selectedSentences,
      mode: 'sentence_split_deterministic',
    },
    meta: {
      sentenceCount: selectedSentences.length,
      preserved: retention.preserved,
      missingNumbers: retention.missingNumbers,
      inventedNumbers: retention.inventedNumbers,
    },
  };
}

module.exports = {
  DEFAULT_MODEL_TAG,
  DEFAULT_UPSTREAM_TIMEOUT_MS,
  NEUTRAL_TRANSLATOR_SYSTEM_PROMPT,
  SINGLE_SENTENCE_TRANSLATE_INSTRUCTION,
  SINGLE_SENTENCE_BACKTRANSLATE_INSTRUCTION,
  GEEZ_ONLY_HEADLINE_INSTRUCTION,
  ACTIVE_DOMAINS,
  SPORTS_TASK_MODES,
  DOMAIN_PROFILES,
  isValidDomain,
  resolveSportsTaskMode,
  normalizeArabicIndicDigits,
  cleanHeadlineForTranslation,
  hasSufficientGeez,
  splitIntoSentences,
  selectTopBriefSentences,
  extractNumberTokens,
  checkNumberRetention,
  parseBriefOutput,
  formatBriefReply,
  sanitizeHistory,
  buildLanguageDirective,
  resolveRuntimeConfig,
  buildCompletionsUrl,
  clampOptionalTemperature,
  buildSingleSentenceTranslatePayload,
  buildBackTranslatePayload,
  buildUserContent,
  buildChatPayload,
  sanitizeResponseMojibake,
  isSleepingHttpStatus,
  buildSleepingErrorMessage,
  buildUnconfiguredReply,
  extractAssistantReply,
  postUpstreamCompletion,
  translateSingleSentence,
  backTranslateSingleSentence,
  executeTranslateNews,
  executeBrief3Bullets,
};
