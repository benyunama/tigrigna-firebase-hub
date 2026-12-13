'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const gateway = require('./gateway-utils');
const {
  DEFAULT_MODEL_TAG,
  ACTIVE_DOMAINS,
  DOMAIN_PROFILES,
  SPORTS_TASK_MODES,
  SINGLE_SENTENCE_TRANSLATE_INSTRUCTION,
  GEEZ_ONLY_HEADLINE_INSTRUCTION,
  isValidDomain,
  cleanHeadlineForTranslation,
  hasSufficientGeez,
  splitIntoSentences,
  selectTopBriefSentences,
  checkNumberRetention,
  parseBriefOutput,
  resolveRuntimeConfig,
  buildCompletionsUrl,
  buildChatPayload,
  sanitizeResponseMojibake,
  isSleepingHttpStatus,
  buildSleepingErrorMessage,
  extractAssistantReply,
  executeTranslateNews,
  executeBrief3Bullets,
} = gateway;

async function main() {
  // 1. Active domains strictly scoped + generic unknown-domain rejection + no unused 1-shot constants
  const expectedDomains = ['leon_general', 'leon_proverbs', 'leon_riddles', 'leon_sports'];
  assert.deepEqual(Object.keys(DOMAIN_PROFILES).sort(), expectedDomains);
  assert.deepEqual([...ACTIVE_DOMAINS].sort(), expectedDomains);
  assert.equal(isValidDomain('leon_sports'), true);
  assert.equal(isValidDomain('leon_general'), true);
  assert.equal(isValidDomain('leon_proverbs'), true);
  assert.equal(isValidDomain('leon_riddles'), true);
  assert.equal(isValidDomain('unknown_mode'), false);
  assert.equal(isValidDomain(''), false);
  assert.equal(gateway.BRIEF_FEWSHOT_USER, undefined);
  assert.equal(gateway.BRIEF_FEWSHOT_ASSISTANT, undefined);
  for (const profile of Object.values(DOMAIN_PROFILES)) {
    assert.equal(profile.disclaimer, undefined);
  }

  // 2. Default LLM_MODEL_TAG === 'full100_sft_v4' + env var priority
  assert.equal(DEFAULT_MODEL_TAG, 'full100_sft_v4');
  const cfgDefault = resolveRuntimeConfig({});
  assert.equal(cfgDefault.modelTag, 'full100_sft_v4');
  assert.equal(cfgDefault.timeoutMs, 25000);

  const cfgNew = resolveRuntimeConfig({
    LLM_ENDPOINT_URL: 'https://demo.trycloudflare.com',
    LLM_API_KEY: 'tok-new',
    LLM_MODEL_TAG: 'full100_sft_v4',
    LEON_GEMMA4_ENDPOINT: 'https://legacy.example.com',
    LEON_GEMMA4_MODEL: 'old-model',
  });
  assert.equal(cfgNew.endpointBase, 'https://demo.trycloudflare.com');
  assert.equal(cfgNew.apiKey, 'tok-new');
  assert.equal(cfgNew.modelTag, 'full100_sft_v4');

  // 3. splitIntoSentences: abbreviations, decimals, times, goal minutes, and Ge'ez
  const trickyEn =
    "Mr. Biniam Girmay beat rivals in the U.S. vs. Italy showdown over 184.5 km near St. Peter's Square. " +
    "Dr. Rossi noted a 59:14 split and Bukayo Saka scored at 34' v. Bayern! Did Arsenal win 2-1?";
  const enSents = splitIntoSentences(trickyEn);
  assert.equal(enSents.length, 3);
  assert.ok(enSents[0].includes('Mr. Biniam Girmay') && enSents[0].includes('U.S. vs. Italy') && enSents[0].includes('184.5 km') && enSents[0].includes("St. Peter's"));
  assert.ok(enSents[1].includes('Dr. Rossi') && enSents[1].includes('59:14') && enSents[1].includes("34' v. Bayern!"));
  assert.equal(enSents[2], 'Did Arsenal win 2-1?');

  const tiSents = splitIntoSentences('ተቐዳዳማይ ናትናኤል ኣብ መድረኽ 4 ተዓዊቱ። እቲ ቅድድም 172 ኪ.ሜ. ነይሩ።');
  assert.equal(tiSents.length, 2);

  // 4. selectTopBriefSentences prioritizes number/score/time-bearing sentences in original order
  const fiveSents = [
    'Fans packed the stadium in London.',
    'The atmosphere was electric throughout the evening.',
    'Arsenal defeated Bayern Munich 2-1 in the Champions League.',
    "Bukayo Saka scored in the 34th minute.",
    "Gabriel Martinelli sealed the victory in the 78th minute.",
  ];
  const top3 = selectTopBriefSentences(fiveSents, 3);
  assert.equal(top3.length, 3);
  assert.deepEqual(top3, [fiveSents[2], fiveSents[3], fiveSents[4]]);

  // 5. checkNumberRetention: scores, minutes, times, decimals, comma numbers, and missing detection
  const retOk = checkNumberRetention(
    "Arsenal beat Bayern 2-1 with goals in 34' and 78' before 12,000 fans after 184.5 km (59:14).",
    'ኣርሰናል ንባየርን 2-1 ብምስዓር ኣብ 34ን 78ን ደቒቕ ኣብ ቅድሚ 12000 ተዓዘብቲ ድሕሪ 184.5 ኪ.ሜ. (59:14) ተዓዊታ።'
  );
  assert.equal(retOk.preserved, true);
  assert.deepEqual(retOk.missingNumbers, []);

  const retMiss = checkNumberRetention(
    "Biniam Girmay won the 184 km Stage 3 sprint in Turin. Saka scored at 34' and Martinelli at 78'.",
    'ቢንያም ግርማይ ኣብ መድረኽ 3 ቀዳማይ ወጺኡ።'
  );
  assert.equal(retMiss.preserved, false);
  assert.deepEqual(retMiss.missingNumbers, ['184', '34', '78']);

  // Publisher brand numbers like "France 24" must NOT trigger false-positive missingNumbers
  const retPublisher = checkNumberRetention(
    'France 24 reports Senegal won AFCON 2025 in Rabat.',
    'ሰኔጋል ኣብ ራባት ዋንጫ ኣፍሪቃ 2025 ተዓዊታ።'
  );
  assert.equal(retPublisher.preserved, true);
  assert.deepEqual(retPublisher.missingNumbers, []);
  assert.deepEqual(retPublisher.inventedNumbers, []);

  // Bidirectional check catches invented numbers not in source (e.g. hallucinated "12" or "23")
  const retInvented = checkNumberRetention(
    'Rangers prepare for the Scottish League Cup final.',
    'ኣሰልጣኒ ሮቤርቶ ዲ ዘርቢ ንመበል 12 ግዜኡ ተሳቲፉ።'
  );
  assert.equal(retInvented.preserved, false);
  assert.deepEqual(retInvented.inventedNumbers, ['12']);

  // Spelled-out English number ("four") permits "4" without false positive
  const retSpelled = checkNumberRetention(
    'UCI issues roadmap over next four years.',
    'UCI ኣብ ዝቕጽል 4 ዓመታት መርሓ ኣውጺኡ።'
  );
  assert.equal(retSpelled.preserved, true);

  // Headline cleaner & Ge'ez script guard
  assert.equal(
    cleanHeadlineForTranslation('Biniam Girmay wins Stage 3 sprint - BBC Sport'),
    'Biniam Girmay wins Stage 3 sprint.'
  );
  assert.equal(
    cleanHeadlineForTranslation('Tadej Pogacar attacks on climb | Cyclingnews'),
    'Tadej Pogacar attacks on climb.'
  );
  assert.equal(hasSufficientGeez('AFCON 2025: CAS gives title back to Senegal'), false);
  assert.equal(hasSufficientGeez('ሰኔጋል ዋንጫ ኣፍሪቃ 2025 ተዓዊታ'), true);

  // 6. Tightened grounded_qa prompt requires complete answers with all numbers, times, scores, and cities + strict abstention
  assert.ok(SPORTS_TASK_MODES.grounded_qa.directive.includes('EVERY part'));
  assert.ok(SPORTS_TASK_MODES.grounded_qa.directive.includes('finish times'));
  assert.ok(SPORTS_TASK_MODES.grounded_qa.directive.includes('እዚ ሓበሬታ ኣብዚ ዝተዋህበ ጽሑፍ የለን'));
  const qaPayload = buildChatPayload({
    modelTag: 'full100_sft_v4',
    profile: DOMAIN_PROFILES.leon_sports,
    language: 'ti',
    history: [],
    prompt: 'ኣሮን ክፍለ ኣብ ኣየነይቲ ከተማን ብኸመይ ግዜን እዩ ተዓዊቱ፧',
    taskMode: 'grounded_qa',
    articleContext: 'ኣብ ከተማ ቫለንስያ፡ ኣሮን ክፍለ ብ59 ደቒቕን 14 ካልኢትን ተዓዊቱ።',
    temperature: 0.6,
  });
  assert.equal(qaPayload.temperature, 0.0);
  assert.ok(qaPayload.messages[1].content.includes('answer every part completely'));

  // 7. parseBriefOutput normalizes -, *, and numbered bullets to •
  const parsedMix = parseBriefOutput(
    'ኣርእስቲ፡ ኣርሰናል ንባየርን 2-1 ስዒራታ\n- ኣርሰናል ኣብ ለንደን 2-1 ተዓዊታ።\n* ቡካዮ ሳካ ኣብ 34 ደቒቕ ኣመዝጊቡ።\n3. ጋብሪኤል ማርቲነሊ ኣብ 78 ደቒቕ ዓወት ኣረጋጊጹ።'
  );
  assert.equal(parsedMix.headline, 'ኣርሰናል ንባየርን 2-1 ስዒራታ');
  assert.equal(parsedMix.bullets.length, 3);
  assert.ok(parsedMix.formatted.includes('• ኣርሰናል ኣብ ለንደን 2-1 ተዓዊታ።'));
  assert.ok(parsedMix.formatted.includes('• ቡካዮ ሳካ ኣብ 34 ደቒቕ ኣመዝጊቡ።'));
  assert.ok(parsedMix.formatted.includes('• ጋብሪኤል ማርቲነሊ ኣብ 78 ደቒቕ ዓወት ኣረጋጊጹ።'));

  // 8. executeTranslateNews splits multi-sentence text into individual temp=0.0 calls
  const transCalls = [];
  const transRes = await executeTranslateNews({
    sourceText:
      'Biniam Girmay won the 184 km Stage 3 sprint in Turin. He edged past Jasper Philipsen at the finish line.',
    modelTag: 'full100_sft_v4',
    completionsUrl: 'https://demo.trycloudflare.com/v1/chat/completions',
    apiKey: 'tok',
    callUpstream: async ({ payload }) => {
      transCalls.push(payload);
      if (transCalls.length === 1) {
        return { reply: 'ቢንያም ግርማይ ኣብ ቱሪን ዝተኻየደ 184 ኪ.ሜ. መበል 3 መድረኽ ተዓዊቱ።', model: 'full100_sft_v4' };
      }
      return { reply: 'ኣብ መወዳእታ መስመር ንጃስፐር ፊሊፕሰን ቀዲሙ።', model: 'full100_sft_v4' };
    },
  });
  assert.equal(transCalls.length, 2);
  assert.equal(transCalls[0].temperature, 0.0);
  assert.ok(transCalls[0].messages[1].content.startsWith(SINGLE_SENTENCE_TRANSLATE_INSTRUCTION));
  assert.equal(transRes.meta.sentenceCount, 2);
  assert.equal(transRes.meta.preserved, true);
  assert.deepEqual(transRes.meta.missingNumbers, []);
  assert.ok(transRes.reply.includes('184') && transRes.reply.includes('ቱሪን'));

  // 9. executeBrief3Bullets uses deterministic sentence-split as PRIMARY path (zero wasted 1-shot calls)
  const briefCalls = [];
  const briefRes = await executeBrief3Bullets({
    title: 'Arsenal beat Bayern Munich 2-1 in London',
    text:
      "Arsenal defeated Bayern Munich 2-1 at Emirates Stadium in London. " +
      "Bukayo Saka scored in the 34th minute. " +
      "Gabriel Martinelli sealed the 2-1 victory in the 78th minute.",
    modelTag: 'full100_sft_v4',
    completionsUrl: 'https://demo.trycloudflare.com/v1/chat/completions',
    apiKey: 'tok',
    callUpstream: async ({ payload }) => {
      briefCalls.push(payload);
      assert.equal(payload.temperature, 0.0);
      assert.equal(payload.messages.length, 2); // strictly single-sentence [system, user], never 4-turn 1-shot
      const replies = [
        'ኣርሰናል ኣብ ለንደን ንባየርን ሙኒክ 2-1 ስዒራታ።',
        'ኣርሰናል ኣብ ሜዳ ኤሚሬትስ ንባየርን ሙኒክ 2-1 ስዒራታ።',
        'ቡካዮ ሳካ ኣብ መበል 34 ደቒቕ ሽቶ ኣመዝጊቡ።',
        'ጋብሪኤል ማርቲነሊ ኣብ መበል 78 ደቒቕ ናይ 2-1 ዓወት ኣረጋጊጹ።',
      ];
      return { reply: replies[briefCalls.length - 1], model: 'full100_sft_v4' };
    },
  });
  assert.equal(briefCalls.length, 4); // 1 title + 3 body sentences, zero wasted calls
  assert.equal(briefRes.brief.mode, 'sentence_split_deterministic');
  assert.equal(briefRes.brief.headline, 'ኣርሰናል ኣብ ለንደን ንባየርን ሙኒክ 2-1 ስዒራታ');
  assert.equal(briefRes.brief.bullets.length, 3);
  assert.ok(briefRes.reply.startsWith('ኣርእስቲ፡ ኣርሰናል'));
  assert.equal(briefRes.meta.preserved, true);
  assert.deepEqual(briefRes.meta.missingNumbers, []);

  // Body-only brief reuses sentence 1 translation for headline without duplicate LLM call
  let bodyOnlyCalls = 0;
  const bodyOnlyRes = await executeBrief3Bullets({
    text: "Biniam Girmay won Stage 3 over 184 km in Turin. He finished ahead of Jasper Philipsen.",
    modelTag: 'full100_sft_v4',
    completionsUrl: 'https://demo.trycloudflare.com/v1/chat/completions',
    apiKey: 'tok',
    callUpstream: async () => {
      bodyOnlyCalls++;
      return bodyOnlyCalls === 1
        ? { reply: 'ቢንያም ግርማይ ኣብ ቱሪን 184 ኪ.ሜ. መበል 3 መድረኽ ተዓዊቱ።', model: 'full100_sft_v4' }
        : { reply: 'ንጃስፐር ፊሊፕሰን ቀዲሙ ቀዳማይ ወጺኡ።', model: 'full100_sft_v4' };
    },
  });
  assert.equal(bodyOnlyCalls, 2); // sentence 1 cached between headline & bullet 1
  assert.equal(bodyOnlyRes.brief.mode, 'sentence_split_deterministic');
  assert.equal(bodyOnlyRes.brief.bullets.length, 2);
  assert.equal(bodyOnlyRes.meta.preserved, true);

  // Headline Ge'ez guard: echoed English triggers 1 Ge'ez-only retry; if still Latin, falls back to bullet 1
  let echoCalls = 0;
  const echoRetryRes = await executeBrief3Bullets({
    title: 'AFCON 2025: CAS gives title back to Senegal - BBC Sport',
    text: 'CAS ruled Senegal are 2025 AFCON champions.',
    modelTag: 'full100_sft_v4',
    completionsUrl: 'https://demo.trycloudflare.com/v1/chat/completions',
    apiKey: 'tok',
    callUpstream: async ({ payload }) => {
      echoCalls++;
      if (echoCalls === 1) {
        return { reply: 'AFCON 2025: CAS gives title back to Senegal.', model: 'full100_sft_v4' };
      }
      if (echoCalls === 2) {
        assert.ok(payload.messages[1].content.startsWith(GEEZ_ONLY_HEADLINE_INSTRUCTION));
        return { reply: 'CAS ዋንጫ ኣፍሪቃ 2025 ንሰኔጋል መሊሱላ።', model: 'full100_sft_v4' };
      }
      return { reply: 'ቤት ፍርዲ ስፖርት ሰኔጋል ዕውትቲ ዋንጫ ኣፍሪቃ 2025 ምዃና ወሲኑ።', model: 'full100_sft_v4' };
    },
  });
  assert.equal(echoCalls, 3);
  assert.equal(hasSufficientGeez(echoRetryRes.brief.headline), true);

  let fbEchoCalls = 0;
  const echoFallbackRes = await executeBrief3Bullets({
    title: 'AFCON 2025 verdict',
    text: 'Senegal retain the 2025 title.',
    modelTag: 'full100_sft_v4',
    completionsUrl: 'https://demo.trycloudflare.com/v1/chat/completions',
    apiKey: 'tok',
    callUpstream: async () => {
      fbEchoCalls++;
      if (fbEchoCalls <= 2) {
        return { reply: 'AFCON 2025 verdict', model: 'full100_sft_v4' };
      }
      return { reply: 'ሰኔጋል ዋንጫ ኣፍሪቃ 2025 ዓቂባ።', model: 'full100_sft_v4' };
    },
  });
  assert.equal(echoFallbackRes.brief.headline, 'ሰኔጋል ዋንጫ ኣፍሪቃ 2025 ዓቂባ');

  // 10. Mojibake sanitizer, /status URL normalization, sleeping GPU checks & zero-purge guard
  assert.equal(
    sanitizeResponseMojibake('ðŸŽ‰ ቢንያም ግርማይ ኣብ 184 ኪ.ሜ. â€” ቀዳማይ ወጺኡÃ©።\ufffd'),
    'ቢንያም ግርማይ ኣብ 184 ኪ.ሜ. ቀዳማይ ወጺኡ።'
  );
  assert.equal(
    extractAssistantReply({ choices: [{ message: { content: '  ðŸŽ‰ ሰላም ዓለም!  ' } }] }),
    'ሰላም ዓለም!'
  );
  assert.equal(
    buildCompletionsUrl('https://demo.trycloudflare.com'),
    'https://demo.trycloudflare.com/v1/chat/completions'
  );
  assert.equal(
    buildCompletionsUrl('https://demo.trycloudflare.com/v1'),
    'https://demo.trycloudflare.com/v1/chat/completions'
  );
  assert.equal(
    buildCompletionsUrl('https://demo.trycloudflare.com/status'),
    'https://demo.trycloudflare.com/v1/chat/completions'
  );
  assert.equal(buildCompletionsUrl('ftp://bad.example.com'), null);

  assert.equal(isSleepingHttpStatus(502), true);
  assert.equal(isSleepingHttpStatus(503), true);
  assert.equal(isSleepingHttpStatus(504), true);
  assert.equal(isSleepingHttpStatus(530), true);
  assert.equal(isSleepingHttpStatus(400), false);
  assert.ok(buildSleepingErrorMessage('ti').includes('ደቂሱ'));
  assert.ok(buildSleepingErrorMessage('en').includes('sleeping or offline'));

  const blockedTerms = [
    [112, 104, 97, 114, 109, 97, 99, 121],
    [112, 104, 97, 114, 109, 97, 99, 105, 115, 116],
    [104, 101, 97, 108, 116, 104],
    [109, 101, 100, 105, 99, 97, 108],
    [99, 108, 105, 110, 105, 99, 97, 108],
    [100, 111, 115, 97, 103, 101],
    [109, 101, 100, 105, 99, 97, 116, 105, 111, 110],
  ].map((codes) => String.fromCharCode(...codes));
  const forbidden = new RegExp(`(?:${blockedTerms.join('|')})`, 'i');
  for (const fn of ['gateway-utils.js', 'index.js', 'sports-feed.js', 'test-gateway.js', 'test-sports-feed.js']) {
    const content = fs.readFileSync(path.join(__dirname, fn), 'utf8');
    assert.equal(forbidden.test(content), false, `Forbidden token found in ${fn}`);
  }

  console.log('ALL leonAiChat v3 LEON Sports gateway unit checks PASSED (10/10).');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
