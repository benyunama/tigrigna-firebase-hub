# Fiska Sport / Tigrigna LLM: playbook for Antigravity

**Version 3.3, 22 Dec 2026.** New in 3.3 (Nebyu's decisions): the Ethiopian Premier League is dropped everywhere; no paid match statistics (use free sources, show stats only when they exist); no Telegram discussion group for now (17.6). New in 3.2: Part 17 (Telegram post format, notification budget with silent posts, rules for stat and projection posts) and Part 18 (website). Version 3.1 removed Golden Tigrigna (not native text); version 3 replaced version 2. It lives in the repo root as `GUARDRAILS.md`; read all of it at the start of every session. New in version 3:
- Part 14: fact-first news, replacing translation of RSS text;
- Part 15: automatic scoring of RSS sources;
- Part 16: automation policy;
- updates to rule 5, Parts 12–13 and the stage plan.

**Content now runs without Nebyu's review (Part 16).** Wherever an older line says Nebyu approves, confirms or writes language content, follow Part 16 instead. Production actions still need his yes (rule 3). Nebyu (a native Tigrigna speaker) can override any language decision at any time; otherwise the Part 16.2 rules decide. Tigrigna words given in this file are starting proposals, checked against those rules.

Contents:
- Part 1: standing rules
- Part 2: check what's deployed
- Part 3: publishing guards (G1–G11)
- Part 4: translation pipeline improvements
- Part 5: house style and terminology
- Part 6: content and source policy
- Part 7: data and training for v6
- Part 8: evaluation
- Part 9: later work (chat, bulletin script, voice)
- Part 10: commands
- Part 11: test fixtures from the audit
- Part 12: angle engine for structured stories
- Part 13: model scoreboard
- Part 14: fact-first news
- Part 15: RSS sources, scored and trialled
- Part 16: automation policy
- Part 17: Telegram posts, notifications, stat-post rules
- Part 18: website

---

## 0. Context: what the audit found (212 published NEWS items, 16–20 Dec 2026, `full100_sft_v5`)

- **Serious meaning errors in 18 of a random 30 (60%, 95% CI 42–75%)**, all published. The most common types are:
  - **Reversals:** resigned → "denied the rumours"; squandered lead → "came from behind"; "ended in exasperation" → "pleased with winning"; "club legend" → ጸላኢ (enemy).
  - **Invented or swapped entities:** St Andrew's → Stamford Bridge; Köln → RB Leipzig; Villa → Valencia; Getafe/Osasuna invented; Vinícius inserted as the subject of an Ángel Carvajal story; Gary → ጋረዝ O'Neil.
  - **Literal idioms.**
- **Weekdays:** of 45 items with a weekday in the English, 17 (38%) had a *different* day in the Tigrigna and 6 dropped it.
- **Filter leaks:**
  - 15 women's-football items were published, although `WOMENS_FOOTBALL_HARD_BLOCK_RE` matches 14 of them on the stored text;
  - 18 items carried promo or live-blog text ("Seguir leyendo", "Transfer Talk has the latest", whole "live"/"as it happened" pages).
- **Headline repeated in the body** in 44 of the 133 stitched leads.
- **Invented numbers written as words** ("ብሸሞንተ ነጥቢ"). Digit parity can't see them.
- **Inconsistent spelling even for entities the normaliser covers**, counted across the 212 items:

  | Item | Variants (count) |
  |---|---|
  | Juventus | ጁቨንቱስ 8 / ጁቬንቱስ 10 |
  | goal | ሸቶ 32 / ሽቶ 16 |
  | Spain | ስጳኛ 14 / እስጳኛ 11 |
  | Italy | ኢጣልያ 15 / ኢጣሊያ 6 |
  | Serie A | ሰሪ ኣ 14 / ሰሪ’ኣ 6 |
  | La Liga | ላ ሊጋ 10 / ላ’ሊጋ 6 / ላሊጋ 1 |
  | Premier League | ፕሪምየር ሊግ 31 / ፕሪመር ሊግ 4 |
  | season | ዓመተ-ውድድር 9 / ወቕቲ 8 / ዓመተ-ስፖርት 5 |
  | Endrick | ኤንድሪክ 8 / ኢንድረክ 6 |
  | Real Sociedad | ሶስየዳድ 8 / ሶሴዳድ 2 |
  | Fernandes | four spellings |

- **The template stories were clean**: xG, projections, tables, HT/FT and match cards. The model is reliable when it writes from structured facts, and unreliable on free-text RSS.
- **Why errors reach readers:** `sports-feed.js` "ALWAYS publishes the best candidate". Items that fail the critic after a retry still go out as `done`.
- **Where the code runs:** both GitHub workflows run the code on GitHub (`origin/main`, 4784b08 at the time of the audit), so local changes do nothing until they're pushed.
- **Women's filter timing:** the women's-football filter was first committed on 21 Dec 2026 (`56a8fc5`), after all the leaked items. It runs in the RSS loop and in `telegram-publisher.js`, but **not in the ESPN JSON path** (that loop only runs `isEditorialClickbaitOrFluff` and `cleanTruncatedExcerpt`). Whether it works on new items hasn't been checked yet: re-export after a day of syncs and count.
- **Public access:** `apps/sports/articles` can be read publicly over Firestore's REST API (`scripts/export-public-articles.js`).
- **What's missing from the records:** articles store neither the raw model output for each sentence nor the critic's verdicts, so you can't tell which stage caused an error.
- **What already exists for structured stories** (checked on 22 Dec from the files; verify before relying on it):
  - `functions/story-angle-engine.js` has about 50 angles, priorities, anti-repetition and a fact verifier; `functions/tigrigna-nlg-templates.js` rotates 2–3 variants per archetype. Its data comes from football-data.org, ESPN, FPL, fotmob and clubelo.
  - `functions/api-football.js` calls only `/fixtures`, `/fixtures/headtohead` and `/injuries` (12 calls per sync).
  - TheSportsDB, which Nebyu pays for, isn't used anywhere in the repo.
  - `hitl_frozen_eval.jsonl` is 0 bytes.
  - `scripts/compare-models-firestore.js` compares published articles by `modelTag` (observational, not a controlled test).

---

## Part 1. Standing rules (follow these for all work in this repo, now and later)

1. **Never publish a guard failure.** A failed guard or critic check after retry → `translationStatus: 'needs_review'`. Never `done`, never posted to Telegram, never shown to the public.
2. **Never weaken a guard to make a test pass.** Don't loosen thresholds or regexes, or skip a check, to get green tests. If a guard looks wrong, stop and explain why.
3. **Production actions need Nebyu's explicit "yes" in chat.** This covers `git push`, `firebase deploy`, running a workflow, and any Firestore write beyond the normal sync.
   - Scripts that change data default to `--dry-run`, and write only with `--apply`.
   - Never use `purge_existing`.
   - Never delete: set `hidden: true` instead.
4. **Never touch the frozen eval split** (`hitl_frozen_eval.jsonl`, the 15% hash split in `hitl-offline-batch.js`), or any held-out challenge set. Never train on them, edit them or regenerate them.
5. **Language decisions are made by documented rules (Part 16.2)** and logged in `config/decisions_log.jsonl`. This covers spellings of names, word lists, terminology, house-style rules and idiom rewrites. Nebyu's overrides in `config/overrides_ti.json` always win, but he is never a blocking step.
6. **Never train on model output**, even output that passed every check. Training data comes only from native-written text (Hadas Ertra and other native sources), Hadas Ertra fact sheet → article pairs, and Nebyu's edits if he makes any. **Golden Tigrigna is not native text and is never used** (Nebyu, 22 Dec).
7. **No secrets** in code, commits, logs or chat.
8. **Every guard logs why it fired** (`{guard, passed, reason, evidence}`) to the admin-only trace (G9).
9. **Before each commit:** `npm --prefix functions run build` passes, and you show Nebyu a summary of the diff.
10. **Change one thing at a time and measure it.** Every pipeline or model change is A/B tested on the challenge set (Part 8) before production. Report n and confidence intervals, not single numbers.
11. **The repo must match production.** Your audit found Worker and Hosting changes (`gateway-core.js`, `admin-dpo.js`, `chat.js`, `tigrignizi.js`, `match-card-renderer.js`, …) deployed or tested without being committed. Before any new work:
    - list every uncommitted change and what is actually deployed;
    - with Nebyu's OK, commit them in logical commits.

    From now on, nothing is deployed that isn't committed.
12. **"Verified" means you checked it in this session.** In every report, give file and line or command output for anything marked verified, and say "assumed" otherwise.

## Part 2. First: check what is actually deployed

```powershell
cd C:\Users\a3225485\.gemini\antigravity\scratch\tigrigna-firebase-hub
git status
git fetch origin
git log --oneline -10
git log --oneline origin/HEAD..HEAD
git diff origin/HEAD --stat
git log -S "WOMENS_FOOTBALL_HARD_BLOCK_RE" --oneline -- functions/sports-feed.js
```

Check every ingestion path in `functions/sports-feed.js` (the RSS loop around line 2270, the ESPN JSON loop around line 2479, Google News, MATCH/fast-wire) and confirm each one calls the women's, politics, promo, freshness and junk filters. Report:
- unpushed commits;
- which paths skip which filters.

Don't push.

---

## Part 3. Publishing guards (implement in this order)

### G0. Telegram routing setting for RSS news (prepare it now; it matters when the channel opens to readers)

- Add an environment setting, `TELEGRAM_NEWS_MODE`, with values `public` (**default for now**), `admin` and `off`:
  - read it in `functions/telegram-publisher.js`;
  - pass it from both workflows: `${{ vars.TELEGRAM_NEWS_MODE || 'public' }}`.
- **`admin`:** RSS NEWS items (`type === 'NEWS'` / `sourceType === 'rss'`) go **only** to `TELEGRAM_ADMIN_CHAT_ID` (Nebyu's private chat), never to the public channel.
  - Use the normal post format, plus a first line `🔎 REVIEW · {src} · retry={retryCount}` and the `?admin=1` edit link for that article.
  - Record them in a separate field (`telegramAdminMessageId`), so `already_posted` logic for the public channel is unaffected.
- **`public`:** today's behaviour (RSS NEWS goes to the public channel).
- **`off`:** RSS NEWS isn't posted to Telegram at all.
- **In every mode:**
  - template stories (structured MATCH, results, tables, xG, projections, other `leon-data` / NLG items) still go to the **public** channel;
  - RSS news still appears on the website.
- Log in each run how many NEWS items went to the admin chat, to the public channel, or were skipped.
- **Tests:**
  - `admin` → an RSS NEWS item calls the admin chat only, and a MATCH item calls the public channel;
  - `public` → both go to the public channel;
  - `off` → no call for NEWS.
- **Context:** the Telegram channel is currently private, and Nebyu is its only reader, so it works as his review feed. `public` mode keeps today's behaviour. **Before the channel is opened to readers,** Nebyu switches to `admin` (a GitHub repo variable) until G1 is at phase 2 or 3 and the weekly audit improves.
- **Add the `🔎 REVIEW` first line in `public` mode too**, while the channel is private. Make it removable with `TELEGRAM_REVIEW_HEADER=false`.
- Show Nebyu the diff before pushing. This isn't urgent and can go with the rest of stage 1.
- **Note:** the website `fiskasport.web.app` is public, so RSS news shown there can be seen by anyone. G1's later phases cover that.
- **Later (stage 2):** a Telegram inline "✅ Publish" button in the admin chat that forwards an approved item to the public channel and records the approval.

### Stage plan

- **Stage 1 (now):**
  - Part 2 and rule 11;
  - G0 (routing setting, default `public`);
  - G1 phase 1;
  - G2, G3, G6, G8, G9, G10;
  - G11 dry-run only;
  - Part 12.1 (angle coverage map: report only);
  - Part 13.1–13.4: model registry, the adapter check, re-run perplexity and bleed on `v5_sft` alone, and a first scoreboard on the suites that already exist.

  Then stop and report.
- **Stage 2 (after Nebyu's yes to the Stage 1 report):**
  - Part 12.2–12.7: adapters, history store, detectors, automated template building and tests, with the new engine in shadow (`ANGLE_ENGINE=v2` writes to the admin trace only);
  - Part 14: fact-first news in shadow (ask Nebyu once for the extraction and back-translation provider and secrets), including G7 as its judge;
  - Part 15.1–15.3: source scorecard, tiers, trial lane;
  - Part 16.2 decision rules and 16.4 weekly automated audit;
  - G1 phase 2.
- **Stage 3:**
  - G1 phase 3, G4, G5;
  - switch RSS news to fact-first (Part 14.9 rule) and the angle engine to v2, each after Nebyu's yes;
  - Part 12.8 learning log;
  - Part 13.6 blind rating only if Nebyu provides ratings.
- **Stage 4:** Part 4 (D1–D7) A/B tests and Part 7 (v6), each judged on the Part 13 scoreboard.

### G1. Hold on failure

- **Where:** `functions/sports-feed.js` (translate function around lines 3250–3470; writes near `translationStatus: 'done'` around lines 4080 and 4163) and `functions/telegram-publisher.js`.
- **Hold rule:** any failed critic, pre-publish or new guard after retry → `needs_review` with `holdReasons: [...]`. Don't publish the "least bad" candidate.
- **Telegram:** posts only `done && hidden !== true`.
- **Public web:** shows only `done`.
- **`?admin=1`:** lists `needs_review` items with their reasons, plus **Approve** and **Edit** buttons.
  - Approve → `done`.
  - Edit → keep `originalTiBody` (first edit only), save `editedTiBody`, `editedAt`, `editedBy` and `editErrorTypes` (see Part 7), then → `done`.
- **Rules:** check `firestore.rules`, so `needs_review` items aren't exposed through public queries.
- **Tests:** a candidate failing any guard produces `needs_review` and no Telegram call. An approved item becomes `done` and is posted once.
- **Roll out in phases.** "Always publish" was chosen because the critic used to give false positives on RSS prose, so measure the review load before enforcing:
  - **Phase 1 (2–3 days), shadow:** record `wouldHold` and `holdReasons` in the trace, but publish as now. Report the daily count of items that would be held, and the top reasons.
  - **Phase 2:** held items stay on the website marked "unreviewed" but are **not posted to Telegram**.
  - **Phase 3:** held items are never published; they're hidden automatically after 48 h (Part 16.3).

  Ask Nebyu before moving to each phase. If a reason fires on clean text, fix that check rather than dropping the hold.

### G2. Selection filters on every path

- **One shared function:** `shouldRejectSource({title, snippet, url, categories})`, called by every ingestion path.
- **Women's football:**
  - the existing regex;
  - RSS `<category>`;
  - URL path (`/womens`, `/wsl`, `women-s-super-league`);
  - at publish time, a Tigrigna check: `ደቂ ኣንስትዮ`, `ዋይኤስኤል` → hold.
- **Promo and live blogs:**
  - reject pages whose title or URL matches `live|liveblog|as it happened|minute-by-minute|matchday live`;
  - **strip** these tails before summarising: `Seguir leyendo.`, `Transfer Talk has the latest.`, `Read more…`, `Follow (all|our|the) …`, `… live on Sky.`, "…on the Football Italia Liveblog", "our AS USA app…".
- **Junk or thin sources:** reject briefs with fewer than 12 content words, no proper noun, or mostly quotation (e.g. "Repeat after me: I am happy…").
- **Low-information formats** (see Part 6): `Photo:`, "N things to look out for", "Ranking the 50 best…", tactical-analysis teasers, opinion columns.

### G3. Weekday lock

- **Config:** `config/weekdays_ti.json` (pending for Nebyu):

  ```json
  {"monday":"ሰኑይ","tuesday":"ሰሉስ","wednesday":"ረቡዕ","thursday":"ሓሙስ","friday":"ዓርቢ","saturday":"ቀዳም","sunday":"ሰንበት","weekend":"ቀዳመ-ሰንበት"}
  ```

- **Check:** in the Tigrigna, first mask ቀዳመ-ሰንበት / ቀዳመ ሰንበት (weekend), then match weekdays, including ones with a ብ- prefix.
  - The set of Tigrigna weekdays must equal the set in the English.
  - Exactly one English weekday and one wrong Tigrigna weekday → automatic repair.
  - Otherwise → hold.
  - A weekday that appears only in the Tigrigna → hold.

### G4. Numbers written as words, and rank phrases

- **Config:** `config/numbers_ti.json` (pending), with:
  - cardinals: ክልተ 2, ሰለስተ 3, ኣርባዕተ 4, ሓሙሽተ 5, ሽዱሽተ 6, ሸውዓተ 7, ሸሞንተ 8, ትሽዓተ 9, ዓሰርተ 10, ዕስራ 20, ሰላሳ 30, ሚእቲ 100 (ሓደ counts only before a counted noun);
  - ordinals in masculine and feminine forms (ቀዳማይ/ቀዳመይቲ, ካልኣይ/ካልኣይቲ, ሳልሳይ/ሳልሰይቲ, ራብዓይ/ራብዐይቲ …) and `መበል N`.

  Nebyu completes the spelling variants.
- **Check:** convert these words to numbers, then run the existing `checkNumberRetention`. Every number in the Tigrigna needs support in the English: a digit, a number word, or "brace" = 2, "hat-trick" = 3, "double", "pair", "both", "twice".
- **Rank phrases:** `config/rank_phrases.json` maps "bottom" → 20th, "second bottom" / "second from bottom" → 19th of 20, "top four", "relegation zone", "top of the table", "bottom three".
  - Rewrite these in the English before translation (D1).
  - After translation, check that the Tigrigna rank agrees.

### G5. Entity lock (people, clubs, competitions, venues)

- **Normaliser fix:** `config/entities_ti.json` maps English → Ge'ez (e.g. `"juventus": "ጁቬንቱስ"`, `"real sociedad": "ሪያል ሶሴዳድ"`), but its Tigrigna-side `tiVariants` list has only 27 hand-added entries. Nothing rewrites the variants the model actually produces: ጁቨንቱስ, ሶስየዳድ, ሰሪ’ኣ, ላ’ሊጋ, ላሊጋ, ፕሪመር ሊግ, ኢጣሊያ, ሽቶ, and so on.
  - Generate `config/ti_variants_pending.json` automatically: for every canonical Ge'ez entity, collect near-matches (edit distance ≤ 2, same first letter) found in all stored `tiBody` text, with counts.
  - Nebyu approves them, and they're merged into `tiVariants`.
  - Re-run the replay and report one spelling per entity.
- **People:**
  - build `config/people_ti_pending.json` from FPL `bootstrap-static`, football-data squads, and RSS headline names: `{en, ti_proposed, aliases_ti, role, approved:false}`;
  - pre-fill `aliases_ti` with every Ge'ez spelling already used in Firestore for that person, so Nebyu just chooses one;
  - approved names: the canonical form must appear, aliases are rewritten, and a missing or substituted name → hold;
  - unapproved names: publish, and add the name to the pending list.
- **Clubs, competitions, venues:** add a `venues` section (Stamford Bridge, Old Trafford, St Andrew's, Anfield, Bernabéu, Camp Nou/Spotify Camp Nou, San Siro, Diego Armando Maradona, Amex, Craven Cottage, St James' Park, …). Any club, competition or venue in the Tigrigna that's absent from the English → hold.
- **Shadow experiment:** placeholder protection (`⟦P1⟧`, `⟦D1⟧` replaced before translation, canonical Ge'ez inserted after; validate that every placeholder comes back exactly once, otherwise fall back). Measure how often the model breaks placeholders on 50 archived briefs before using it.

### G6. Headline duplication

- If at least 50% of the headline's words (3+ letters) appear in the body, don't stitch the headline on.
- Translate the headline separately into `tiTitle`.

### G7. Meaning check by back-translation (shadow first)

- **Module:** `functions/meaning-check.js`.
  - Translate the Tigrigna back to English with an **independent** model, set by `BT_PROVIDER` / `BT_API_KEY` from GitHub secrets. Ask Nebyu which provider to use and to add the secret.
  - A judge prompt returns JSON: `{who_did_what_ok, polarity_ok, rank_position_ok, numbers_ok, entities_ok, invented_facts:[…], verdict, reason}`.
- **Phase A:** log only, capped at about 40 calls per run.
- **Phase B:** after Nebyu reviews 50 verdicts, a `fail` → `needs_review`.

### G8. Script and dialect check on the final text

- Re-run the mixed Ge'ez/Latin check on the **final** `tiBody`, after all repairs. Example of what got through: "ታ Tsuhiro ሳካሞቶ".
- Allow only whitelisted Latin: acronyms in brackets (UCL, VAR, FIFA, EFL, USMNT, WSL), digits, scores.
- Keep the existing Amharic and Tigray-form checks.

### G9. Traces (admin-only)

- **Collection:** `apps/sports/article_traces/{articleId}`, readable only by the service account and admin.
- **Fields:** `enBodySent`, prompt template ids, `rawTiLines`, `repairedTiLines`, `criticVerdicts` for each attempt (`passed`, `severity`, `reasons`), `guardResults`, `retryCount`, `modelTag`, `ts`.

### G10. Regression tests and offline replay

- **Tests:** `functions/test-guards.js` (add it to `npm test`), using the fixtures in Part 11. The tests check that guards fire; they don't check model output.
- **Replay:** `scripts/replay-guards.js --in fiska_news.jsonl` prints counts and article ids for each guard. Expected roughly: about 15 women's-football items, about 18 promo, about 17 wrong-day, about 44 duplicated leads. Explain any large difference before changing anything.

### G11. Retroactive cleanup

- **Script:** `scripts/hide-flagged-articles.js`. It previews by default (ids and reasons).
- `--apply` sets `hidden: true`, and only after Nebyu says yes.
- Also list the Telegram message ids of posts already sent, for Nebyu to remove by hand.

---

## Part 4. Translation pipeline improvements (A/B test each on the challenge set)

**D1. Rewrite into plain English before translating.**
- Add a deterministic step, plus an optional strong English model, that rewrites the brief into literal, explicit English before the Tigrigna model sees it:
  - **idioms** (`config/idiom_rewrites.json`, Nebyu extends it):
    - "writing on the wall" → "is likely to be sacked";
    - "drift down the Thames" → drop it;
    - "moved into a different world" → "played far better";
    - "squandering a lead" → "after leading, conceded";
    - "fight for the colours of Los Blancos" → "play for Real Madrid";
    - "Christmas list" → "transfer target list";
    - "had the bit between their teeth", "turned a corner", "dark horse", "bottle it", "park the bus", …
  - **rank phrases** (G4);
  - **pronouns** resolved to names;
  - **nicknames** resolved to the club or player: Blancos/Los Blancos → Real Madrid, Blaugrana → Barcelona, Rossoneri → AC Milan, Nerazzurri → Inter, Bianconeri → Juventus, Giallorossi → Roma, Viola → Fiorentina, Selecao → Brazil national team, Hammers → West Ham, Gunners → Arsenal, Red Devils → Manchester United, Toffees → Everton, Spurs → Tottenham;
  - **casual phrases** expanded: "last-gasp" → "in the last minute", "brace" → "two goals";
  - **things to remove:** bylines, "via TuttoMercatoWeb", "According to X on X", "this of course comes…".
- Keep the original English for the meaning check (G7).

**D2. Translate one sentence at a time, but with context.** Keep sentence-level calls, which the digit and entity checks rely on. Add to every call:
- the full plain-English brief, as context only;
- the previous Tigrigna sentence.

This lets the model resolve references and gender/number agreement. Compare against the current mode on the challenge set.

**D3. Inference settings.**
- **Translation:** temperature 0 is fine. Better still, best-of-3 at temperature 0.5–0.7, then:
  - discard every candidate that fails a guard;
  - rank the rest by back-translation agreement (G7);
  - break ties by length closeness to the English.

  This costs about 3× GPU, so test it on shadow traffic first.
- **Chat:** `repetition_penalty` ≤ 1.05, or 1.0 with a ban on repeated n-grams. 1.12 penalises frequent Tigrigna function words and affixes (ኣብ, ን-, -ን).
- **Length:** trim to the last `።`, never mid-sentence.

**D4. Use the same chat template for training and serving.**
- Gemma's turn markers (`<start_of_turn>` / `<end_of_turn>`, or the Gemma-4 equivalents in the tokenizer's template) and the `<eos>` / `<turn|>` stop IDs `[1, 106]` must match training exactly.
- Mask the loss on user turns.
- End every assistant turn with the end-of-turn token. Missing turn ends are the usual cause of echoed fragments; `chat.js` currently strips them, which is a sign of this.

**D5. Write from facts where possible.**
- Structured stories (results, tables, xG, fixtures, transfers confirmed by an API) are already clean. Extend `story-angle-engine.js`, and keep templates as the fallback.
- For RSS transfer or injury news, also try: extract `{who, club_from, club_to, fee, status (confirmed|rumour), source}` in English → generate the Tigrigna from those facts → fact-lock against the extracted facts. A/B test this against plain translation.

**D6. Cross-check against your own data.**
- When an RSS item contains a score that football-data has for the same match, they must agree. Example: an English source said Real Madrid won 4-0, but the result was 3-0. If they disagree → drop or hold the item.
- Use the API's scorers and minutes, not the RSS text.

**D7. Headlines.** Translate them separately (`tiTitle`), keep them to 12 words or fewer, without quotation marks unless they report speech. The Telegram format stays as it is.

---

## Part 5. House style and terminology (proposals; Nebyu confirms)

**Register.** Eritrean Tigrigna news register (Hadas Ertra) with a lively sports tone:
- never Amharic forms (e.g. ትኽክለኛነት);
- never Tigray-only forms (እንት-);
- no first person ("ክመርጽ ከለኹ" appeared for "as we pick": write "ብመሰረት ጸብጻብ The Athletic…" instead).

**Formats already in use (keep them):**
- scores `XብY`;
- minutes `ኣብ መበል N ደቒቕ`;
- clubs take **feminine singular** agreement (ተዓዊታ, ስዒራ);
- **player plurals are masculine** (ዘመዝገብዎም, not ዘመዝገብወን);
- no `ይ` ordinal after 10;
- `፡` not `፣`;
- no `፡፡`;
- sentence end `።`.

**Gender agreement.**
- Men's football: player and coach verbs are masculine.
- Women's football is excluded, so a feminine verb with a person's name is a flag to check.
- A national team (ሃገራዊት ጋንታ) takes feminine agreement, like clubs.

**Attribution verbs** (vary them; never invent who said something):
- ገሊጹ / ገሊጻ (stated);
- ኣፍሊጡ (announced);
- ኣረጋጊጹ (confirmed);
- ተኣሚኑ (admitted);
- ክብል ገሊጹ (said, before a quote);
- ይግለጽ / ብመሰረት ጸብጻባት (reportedly), **always for rumours**.

**Uncertainty must survive translation.**
- "could", "is set to", "is considering", "reports suggest" → a hedged Tigrigna verb (ይኽእል, ይሓስብ ኣሎ, ይግለጽ). Never a plain past-tense fact.
- Make "confirmed" versus "rumour" an explicit field (D5).

**Quotes.** Use “ ” consistently. Translate the meaning, not word for word. Don't invent quotes, and keep quote boundaries where the English has them.

**Terminology:** a single canonical term each (`config/terms_ti.json`, pending). The variants found:

| English | Variants seen (count) | Proposal to confirm |
|---|---|---|
| goal | ሸቶ 32 / ሽቶ 16 | ሸቶ |
| season | ዓመተ-ውድድር 9 / ወቕቲ 8 / ዓመተ-ስፖርት 5 | one of these |
| match / game | ጸወታ 85 / ግጥም 24 | ጸወታ for "match"? ግጥም for "fixture"? |
| Premier League | ፕሪምየር ሊግ 31 / ፕሪመር ሊግ 4 | ፕሪምየር ሊግ |
| Serie A | ሰሪ ኣ 14 / ሰሪ’ኣ 6 | |
| La Liga | ላ ሊጋ 10 / ላ’ሊጋ 6 / ላሊጋ 1 | ላ ሊጋ |
| Italy | ኢጣልያ 15 / ኢጣሊያ 6 | |
| Spain | ስጳኛ 14 / እስጳኛ 11 | |

Other core terms to fix in the same file: transfer window, loan, contract, relegation, table, semi-final, half-time, full-time, penalty (ፍጹም ቅላዕ), red card, injury (መጉዳእቲ / መጕዳእቲ), substitute, goalkeeper (ሓላው ማዕጾ?), defender, midfielder, forward, coach (ኣሰልጣኒ), manager, referee, VAR, clean sheet, brace, hat-trick, equaliser, own goal, assist, xG.

The normaliser rewrites variants to the canonical term after translation. A replay over the 212 items should then show one spelling per term.

**Transliterating foreign names (principles; Nebyu decides individual names).**
- Follow how the name is said in **its own language**, not how English spells it:
  - Spanish J/G before e/i → ሀ / ሂ (Gila → ሂላ);
  - Spanish/Portuguese "ch" → ቸ;
  - Italian "ch" → ኪ/ከ;
  - Italian "gn" → ኝ;
  - German "W" → ቨ / ቭ;
  - Portuguese final "-es" → -ሽ / -ዝ (Fernandes);
  - French silent final consonants are dropped (Mbappé → ምባፔ).
- One spelling per person, permanently, stored in `people_ti.json`.

**Must never appear in the Tigrigna:**
- weekdays, nationalities, venues, opponents, fees or ages not in the English;
- the English source's own errors (D6);
- "ምንጪ:" lines (by Nebyu's choice).

Do keep the publisher's name in the admin trace. Nebyu may also choose to show a short source credit in posts (see Part 6).

---

## Part 6. Content and source policy

**Prefer:**
- factual reports and confirmed news (BBC, Sky, Guardian match reports, official club announcements);
- structured API data.

**Skip or down-rank** (these produced most of the junk and errors):
- `Photo:` stories, listicles ("10 things…", "Ranking the 50 best…");
- tactical analysis from two-sentence teasers;
- opinion columns;
- Diario AS EN columns and pages that end with "Seguir leyendo";
- celebrity or social-media fluff;
- second-hand rewrites from aggregator blogs (Get Spanish Football News had errors in its own English: "Barcelona star Livaković", 4-0 against an actual 3-0).

**Rumour handling.**
- Show the rumour badge.
- Use hedged verbs.
- Name the reporting outlet in the Tigrigna ("ብመሰረት ESPN…").
- Never upgrade a rumour to a fact.

**Duplicate and repeat limits.**
- xG and projection cards: at most one per team per day, unless a value changes by at least 1.0 (the Man United xG card was posted 6 times in one day).
- Dedup the same story across outlets within 12 hours (already in place; also cluster by entity plus event).

**Story shape.**
- 2–3 sentences, one fact per sentence.
- The lead answers who, what, competition and result.
- The second sentence gives context.
- The third, if used, gives a quote or what comes next.

**Priorities.** Keep the Horn of Africa boost for Eritrean and Ethiopian riders and runners. Keep politics and women's football excluded (Nebyu's editorial choice).

**Transparency (Nebyu decides):**
- consider a short source credit in posts (outlet name, no link);
- consider an occasional "ብ AI ዝተተርጎመ" (AI-translated) note in the channel description.

---

## Part 7. Data and training for v6

**Base rule:** always fine-tune from the untouched Stage-1 CPT adapter (`gemma4_tigrigna_stage1_cpt_lora_full100`), never stacked on an earlier SFT adapter.

**Record what was actually done first.** Your audit couldn't answer these, because they live in the Colab notebook and Drive (Google account benyunama, folder `Tigrigna_Model_Factory`):
- the CPT LoRA rank and alpha, target modules, and whether the embedding and output layers were trainable;
- the CPT token count;
- the SFT loss masking;
- the DPO pairs, β, learning rate, steps and any NLL term;
- the n and split behind chrF++ 45.99, Amharic bleed 0/14 and perplexity 4.282.

These have now been recovered into `TRAINING_LOG.md` in the repo root. Read it before planning v6, and re-check the flagged item (whether the "post-SFT" numbers were measured on the DPO adapter).

**Data, in priority order:**
1. **Nebyu's edits** from `?admin=1` (original → edited), each tagged with `editErrorTypes`. These are also the DPO pairs.

   Error types: `reversal`, `invented_fact`, `invented_entity`, `entity_substitution`, `wrong_day`, `number_word`, `rank`, `idiom_literal`, `agreement`, `name_spelling`, `terminology`, `omission`, `garbled`, `style`, `script_leak`, `filter_leak`.

   Highest weight.
2. **Targeted sets** of about 100–200 rows each, built from native Hadas Ertra sentences that match each category (Nebyu's own rows are welcome but optional):
   - rank phrases;
   - idioms → plain Tigrigna;
   - weekdays and dates;
   - hedged rumour language;
   - reported speech and quotes;
   - masculine-plural player agreement;
   - sentences where invention is easy (venues, opponents, nationalities: the correct output adds nothing).
3. **Hadas Ertra reverse extraction, scaled up** from 180 to several thousand items:
   - fact sheet → original native article, sports first;
   - all lengths, not only 2–4 sentences;
   - pair headlines with their lead paragraphs;
   - temporal firewall (`issue_date < 2026-10-01`);
   - spot-check 100 for OCR noise.
4. **Excluded: Golden Tigrigna.** It is not native-written text, and Nebyu has deleted it from the repo. Don't use it for training or evaluation. Check whether `stage2_sft_eritrean_clean_v5.jsonl` or any other training or eval file contains its rows, and report how many (don't edit the frozen eval split; rule 4). Headline training comes from Hadas Ertra headline → lead pairs (item 3).
5. **The v4 base** (8,550 rows) to keep general fluency and 0% Amharic bleed.
6. **Document-level rows** (whole brief → whole article) at about 25–30% of the SFT mix. The current 4% is too little to judge whole-brief mode.

**Avoid:**
- unreviewed model output;
- upsampling the same 85 gold items more than 4× (memorisation);
- train/eval leakage: split by **event** (match id, or transfer subject plus date), not `articleId`, because one event appears in many articles.

**DPO:**
- use (model output = rejected, Nebyu edit = chosen);
- add an NLL/SFT term on the chosen answers (RPO-style), a moderate β, few steps;
- check output length and repetition against SFT;
- choose models by blind human preference and challenge-set results, not chrF alone. The last DPO run lost 9 chrF points, possibly because of drift, not because DPO can't help.

**Capacity checks:**
- confirm whether the embedding and output layers were trainable during LoRA CPT;
- measure tokens per Tigrigna word (Gemma tokenizer fertility on Ge'ez);
- report both before deciding on LoRA rank or vocabulary changes.

---

## Part 8. Evaluation

**Challenge set:** `eval/challenge_v1.jsonl`, frozen.
- About 150 English inputs: roughly 15 per category, covering reversal, rank, idiom, weekday, number words, entity substitution, venue invention, rumour hedging, quotes, agreement, and junk/promo (expected: rejected).
- References come from native text where possible (Hadas Ertra sentences with an English equivalent), or from Nebyu if he chooses; otherwise score with the automated judge (Part 14.9).
- Start from `fiska_sample30_review.csv` once Nebyu has labelled it.
- **Report:** pass rate per category, overall serious-error rate with a 95% CI, chrF++ with paired-bootstrap CIs.

**Human evaluation:** blind pairwise comparison (old vs new) on 50 items, by Nebyu plus one or two other native speakers if possible.

**Weekly production audit:**
- 30 random published NEWS items, rated serious / minor / clean. The baseline is **60% serious**.
- Also track: % held for review, % edited by Nebyu, edit distance per edit (HTER), guard counts.

**Release gate:** see Part 13.8 (paired comparison against the production model on the same items).

---

## Part 9. Later work (after translation quality is fixed)

**Bulletin script mode** (for a spoken anchor):
- from the same `factBrief`: short spoken sentences, numbers written out as words, no brackets or abbreviations;
- an opening and a closing, with links between items ("ናብ ካልእ ዜና…").

**Text-to-speech front end:**
- expand scores (2ብ1 → ክልተ ብሓደ), minutes, ordinals, dates, money and percentages into words;
- give foreign names their spoken spellings;
- turn punctuation into pauses;
- keep a lexicon for gemination;
- convert back to digits and re-run Fact-Lock after expansion.

Nebyu will record his own voice for a fine-tuned Piper model.

**Chat (Fiska):**
- a separate LoRA adapter branched from the CPT adapter, served alongside the sports one, routed by profile;
- multi-turn SFT from corrected playground sessions;
- a few hundred "ኣይፈልጥን" (don't know) / grounding examples;
- retrieval (BM25 over pre-October-2026 Hadas Ertra) for factual questions;
- don't mix chat data into the sports adapter.

---

## Part 10. Commands

```powershell
cd C:\Users\a3225485\.gemini\antigravity\scratch\tigrigna-firebase-hub
npm --prefix functions run build                       # lint + tests (baseline and before every commit)
node functions/test-guards.js                           # new guard tests
node scripts/replay-guards.js --in fiska_news.jsonl     # offline replay on the audit export (read-only)
node scripts/hide-flagged-articles.js --dry-run         # cleanup preview (read-only)
node scripts/export-public-articles.js --type NEWS --out fiska_news_after.jsonl   # fresh read-only export
node functions/test-angles.js                           # angle detector tests (Part 12.7)
node scripts/render-template-review.js                  # renders and auto-tests template variants (Parts 12.7, 14.5)
node scripts/seed-history.js --dry-run                  # history store preview (Part 12.3)
node scripts/ab-models.js --models v4,v5_sft,v5_dpo --suite gold_news_v1   # blind sheet (Part 13.6)
node scripts/eval-report.js                             # scoreboard table (Part 13.7)
```

Ask Nebyu first, every time:

```powershell
git push
firebase deploy --only functions,firestore:rules,hosting
node scripts/hide-flagged-articles.js --apply
gh workflow run sync-sports-feed.yml
node scripts/seed-history.js --apply
# also: raising the API-Football call budget, adding new GitHub secrets, switching ANGLE_ENGINE to v2
```

**Report after each stage:**
1. the deployed-code check;
2. for each guard: files changed, tests added, pass or fail;
3. the replay counts;
4. the language decisions made by the Part 16.2 rules this stage, with evidence counts;
5. open questions (back-translation provider, when to enforce G7, best-of-n cost);
6. the angle coverage map (`angle_coverage.md`) and API coverage for Ethiopia and Eritrea;
7. the current `eval/SCOREBOARD.md`.

---

## Part 11. Test fixtures from the audit (English → bad Tigrigna → expected result)

**Women's football (G2, reject):**
- "Birmingham beat West Ham to end five-game losing run" (WSL in snippet)
- "WSL: Man City thrash Everton as Russo nets in Arsenal win"
- "Spurs end Man Utd's unbeaten run to boost European hopes" (WSL)
- "Arsenal sweep past Charlton for third win in a row under Clarke-Reed"
- "Arsenal vs. PSG in UWCL, no repeat of Barcelona vs. OL Lyonnes final"
- "Why Arsenal spent £850k to make Cushing manager" (the regex misses this one; use the category or URL signal)

**Promo and pages (G2):**
- "…European football. Seguir leyendo." → strip
- "…Transfer Talk has the latest." → strip
- "Deportivo vs Real Madrid live online: score, stats, goals & updates" → reject
- "Conference League: league phase finale – as it happened" → reject

**Junk (G2):**
- "Fernandes defiant despite Manchester United 'disaster': Repeat after me: I am happy. I am proud. I am a wonderful human being." → reject

**Weekdays (G3):**
- "on Sunday evening" + "ብረቡዕ ምሸት" → repair to ሰንበት
- "Saturday's 1-1 draw" + "ሰንበት ምሸት" → repair to ቀዳም
- "on Thursday evening" + "ረቡዕ ምሸት" → repair to ሓሙስ

**Numbers and rank (G4):**
- "sitting second bottom" + "ካብ መወዳእታ ብሸሞንተ ነጥቢ … ኣብ ካልኣይ ደረጃ" → hold

**Entities (G5):**
- "at St Andrew's" + "ኣብ ስታንፎርድ ብሪጅ" → hold
- "from Manchester City to FC Köln" + "ናብ ኣርቢ ላይፕዚግ" → hold
- "dead-ball plan for Villa" + "ንቫለንሽያ" → hold
- "Gary O'Neil" + "ጋረዝ ኦኒል" → hold
- "the Croatian will be going nowhere" + "እቲ ክሮኤሽያዊ ኣሰልጣኒ ካብ ኦልድ ትራፎርድ" → hold
- "next two fixtures in the Copa del Rey" + "ኣንጻር ገታፈን ኦሳሱናን" → hold
- "Ángel Carvajal … first senior appearance" + Tigrigna naming ቪንስየስ ጁንየር as the subject → hold
- "victory over Real Sociedad" + "ንእንግሊዛዊት ክለብ ሪያል ሶሴዳድ" → hold (invented nationality)

**Agreement (style check, flag it):**
- "Ndoye and Delap on target" + "ብዘመዝገብወን" (feminine plural for two men) → flag

**Script (G8):**
- "ተቐያሪ ታ Tsuhiro ሳካሞቶ" → hold

**Headline duplication (G6):**
- "Man City to face Everton, Liverpool land Palace in EFL Cup semis: Holders Manchester City will face Everton…" → don't stitch the headline

**Meaning check (G7, verdict must be `fail`):**
- "reports that the coach had handed in his resignation" + "…ንዝተዘርግሐ ወረታት ነጺጉዎ" (denied the rumours)
- "Palace edge off bottom despite squandering lead" + "ካብ ድሕሪት ተበጊሳ" (came from behind)
- "500th match … ended in exasperation" + "ምዕዋቱ ኣሰንቢዱዎ" (pleased with winning)
- "namesake of club legend Dani" + "ናይ ክለብ ጸላኢ ዳኒ" (club enemy)
- "lost at home to Real Madrid C" + "ካብ ሜዳኣ ወጻኢ … ተሳዕረት" (lost away)
- "Fenerbahçe … most active suitors … formal offer expected soon" + "ቀንዲ ግዳይ … ወግዓዊ ሕቶ ግን ገና ኣይቀረበን" (main victim … no offer yet)

---

## Part 12. Angle engine for structured stories (template news first)

**Goal.** Structured stories (results, previews, tables, player and team facts) are the cleanest content Fiska publishes. Make them the backbone of the channel: every post leads with one *angle* chosen from the data, written from an approved Tigrigna template, so posts vary because matches vary.

**Input:** `config/angles_catalog.json` (136 angles in 10 groups, from Nebyu). Each angle has `code`, `trigger_en`, `priority` (1–5), `needs_history`, `needs_match_stats`, `sources` (API-Football and TheSportsDB endpoints), `existing_engine_codes` and `templates_ti_file`. Top-level sections hold scoring, merge and suppress rules, cooldowns and learning settings. Read the whole file before planning.

**12.1 First, map what already exists (report, change nothing).**
- `functions/story-angle-engine.js` already has about 50 angles (SHOCK_UPSET, LATE_DAGGER_WINNER, GOLDEN_BOOT_RACE, …), `editorialPriority` 0–100, `selectWithEditorialAntiRepetition`, `verifyFactBriefTigrigna` and `renderStructuredStoryHybrid`. `functions/tigrigna-nlg-templates.js` has hash-rotated variants (2–3 per archetype) and `skeletonId`.
- `existing_engine_codes` in the catalog is a **name-based guess**. For each catalog angle report: already implemented (which function, which trigger thresholds), partly implemented (what differs), or missing. Output `angle_coverage.md` with one row per catalog code.
- Report the data sources the engine uses today (football-data.org, ESPN, FPL, fotmob, clubelo) versus the two APIs Nebyu pays for.

**12.2 Data adapters.**
- `functions/api-football.js` currently calls only `/fixtures`, `/fixtures/headtohead` and `/injuries`, with a budget of 12 calls per sync. Add the endpoints the catalog needs (`/fixtures/events`, `/fixtures/statistics`, `/fixtures/lineups`, `/fixtures/players`, `/standings`, `/players/topscorers`, `/players/topassists`, `/sidelined`, `/transfers`, `/coachs`, `/trophies`, `/odds`, `/predictions`).
  - **No paid statistics (Nebyu, 22 Dec).** Stay within the current API-Football plan and its daily limit. Never raise the call budget or upgrade a plan. Spend calls on what the angles need most (fixtures, events of finished matches in covered leagues, standings) and cache finished matches permanently.
  - **Match statistics** (possession, shots, saves, ratings) are used only when a free source already provides them (ESPN summary, or API-Football within the existing limit). Angles that need them switch off when they're missing (`needs_match_stats`), and the website shows no empty stat boxes.
  - Cache by endpoint: fixtures in play 60 s, standings after each result, squads/players/coaches 24 h, odds 30 min before kickoff.
- **TheSportsDB is not used anywhere in the repo yet.** Add `functions/thesportsdb.js` (v1; key from `THESPORTSDB_KEY`, a GitHub secret Nebyu adds; never in code). Use it for TV (`lookuptv`, `eventstv`), highlights (`eventshighlights`), birthdays and honours (`lookupplayer`, `lookuphonours`, `lookupmilestones`), and national-team fixtures (the Ethiopian Premier League is **not** covered; Nebyu, 22 Dec). Its table endpoint works only for featured leagues. Cache answers for 24 h.
- Check whether API-Football covers Eritrea and Ethiopia national-team fixtures (AFCON and World Cup qualifiers, CECAFA). Report coverage; don't guess. **The Ethiopian Premier League is out of scope:** remove it from feeds, adapters, angles (HR_LOCAL_LEAGUE_RESULT, HR_LOCAL_DERBY are retired in `angles_catalog.json`) and the website.
- Both adapters return one normalised match object: `{fixture, status, events[], stats|null, lineups|null, players[]|null, standingsBefore, standingsAfter, h2h[], odds|null, prediction|null, source}`. Missing data is `null`, never a default value.
- When both APIs give the same fact and disagree (score, scorer, minute), hold the story.

**12.3 History store (needed by 42 angles).**
- Neither API keeps streaks, running goal counts, standings history or poll results. Add:
  - `apps/sports/history/teams/{teamId}`: results list per season, current runs;
  - `apps/sports/history/players/{playerId}`: club goals and appearances, scoring run, last goal date;
  - `apps/sports/history/standings/{leagueId}_{season}_{round}`: snapshot after each round.
- Seed from API-Football for the current season with `scripts/seed-history.js` (`--dry-run` default, `--apply` only after Nebyu's yes). Career milestones: seed from TheSportsDB `lookupmilestones` and API-Football career data. Where the two disagree, switch PL_MILESTONE off for that player.

**12.4 Detection, scoring, selection.**
- One pure function per angle (`trigger_fn` in the catalog), input = normalised match object + history; output `{fired, facts, evidence}`. No network calls inside detectors.
- Score = `priority × context_weight` (followed club 1.5, Horn link 2.0). Apply `filters`, `suppress_rules`, `merge_rules`, `cooldowns` exactly as in the catalog. One lead angle; up to 2 support lines that add a different fact.
- Editorial config files (resolved automatically by Part 16.2; `horn_players.json` is built from API nationality fields plus players named in the Horn Google News feeds, and checked against API-Football player records): `config/derbies.json`, `config/follow_clubs.json` (start from `DEFAULT_FAVORITE_CLUBS`), `config/horn_players.json` (player IDs with nationality or heritage), `config/african_follow.json`.

**12.5 Templates and Tigrigna grammar.**
- One file per angle: `config/templates_ti/{CODE}.json` with variants `{id, status: pending|approved, text_ti, slots[], gloss_en}` (see `template_schema_example` in the catalog). Variants are built and accepted automatically by the method in Part 14.5 (house-style phrasing, Hadas Ertra patterns, model drafts that pass fact-lock and back-translation on 20+ synthetic matches). Only accepted variants render. Target 5–8 variants per angle that differ in what the sentence leads with (consequence, scorer, score, contrast), not synonyms.
- Grammar comes from data, not from the model:
  - `entities_ti.json` gains `gender` and `number` per entity (clubs and national teams feminine singular; players masculine; see Part 5);
  - `config/verbs_ti.json`: each slot verb (win, lose, draw, score, lead, beat, sign, sack …) with its forms by gender, number and tense, built automatically from forms attested in Hadas Ertra (Part 16.2);
  - weekdays, dates, minutes, ordinals and scores are computed in code (G3 config, `XብY`, `ኣብ መበል N ደቒቕ`).
- If an angle has no approved variant, fall back to the next angle, finally FT_STANDARD. Never ask the LLM to write the fact sentence. An optional colour sentence from the model is allowed only behind `ANGLE_COLOUR_LINE=on`, and it must contain no number, name or date (checked).
- Before publishing, `verifyFactBriefTigrigna` (or its successor) checks that every slot value in the Tigrigna matches the data. Failure → `needs_review`.

**12.6 Shadow first, then switch.**
- Build the new engine beside the old one behind `ANGLE_ENGINE=v2` (default `v1`). For 7 days, v2 writes its chosen angle, support lines and rendered text to the admin trace only. Report daily: angle distribution, posts per day, how often v1 and v2 chose the same story, and any verify failures.
- Switch only with Nebyu's yes.

**12.7 Tests.**
- `functions/test-angles.js` (add to `npm test`): for every catalog code, at least one stored match where it must fire and one where it must not. Edge cases: 0–0, own goal, penalty shootout, extra time, abandoned and postponed, a player scoring twice, a red card in stoppage time, missing statistics, women's fixtures (must be filtered before detection).
- `scripts/render-template-review.js` renders every accepted variant against its test matches and runs the automated acceptance (Part 14.5). Snapshot the accepted renders; a code change that alters one fails the tests.

**12.8 Learning log.**
- Write `apps/sports/angle_log/{postId}`: `angleCode`, `variantId`, `leagueId`, `ts`, then reactions and forwards. Check what the Telegram Bot API returns for channel posts: if view counts aren't available to the bot, log reactions and forwards and report how views could be added (weekly export or another API). Don't build the monthly priority update or the 80/20 variant bandit until there are 30 posts per angle.

**12.9 Odds angles.** Label posts 18+, present odds as information, and keep sponsor betting links out of automatic posts (Nebyu places those by hand).

---

## Part 13. Model scoreboard: compare every model on the same tests

**Goal.** One table that shows every model version against the same frozen tests, so progress (or regression) is visible after each training run, and so model decisions rest on enough items to mean something.

**13.1 Model registry: `eval/models.json`.**
Register at least these, with adapter path, adapter file hash, training data version and date:
1. `base`: Gemma-4-E4B with no adapter (the floor);
2. `cpt`: Stage-1 CPT adapter alone;
3. `v4`;
4. `v5_sft` (production);
5. `v5_dpo` (discarded, kept for comparison);
6. every future candidate (`v6_*`).

Optional ceiling: one strong commercial translator. Ask Nebyu which one, and to add its key as a secret, before using it.

**13.2 Frozen test suites (versioned; never edited, a change makes a new file such as `_v2`).**

| Suite | n | Use |
|---|---|---|
| `eval/challenge_v1.jsonl` (Part 8) | about 150 | Primary: pass rate per error category |
| `eval/gold_news_v1.jsonl` | 30 now, grow to 100+ | Real RSS briefs with Nebyu's corrected Tigrigna as references; split by event |
| Hadas Ertra frozen headlines | 50 | Headline quality (chrF++); pre-October-2026 headlines held out from all training |
| Benchmark A (live RSS) / B (Hadas Ertra) | 15 / 10 | Continuity with past numbers only; too small to decide anything |
| Q4 parallel pairs | 12, 22, 17 | Continuity only |
| Q4 perplexity pages | 100 TI + 100 EN | Tigrigna fluency, English forgetting |
| Amharic-bleed prompts | 50 | Report hit counts, not only a percentage |

- `hitl_frozen_eval.jsonl` in the repo root is **0 bytes**. Report why and what it was meant to hold. Don't regenerate it (rule 4); Nebyu decides.
- `gold_news_v1` exists only if Nebyu corrects `fiska_sample30_review.csv` (optional). Until then, the automated judge (Part 16.4) is the primary decision metric, reported as an estimate.

**13.3 Metrics per model per suite.**
- chrF++ (sacrebleu; record the signature);
- number fidelity, including number words (G4 logic);
- entity fidelity: approved spellings present, nothing invented (G5 logic);
- weekday fidelity (G3 logic);
- invention rate: clubs, venues, people or nationalities in the Tigrigna that aren't in the English;
- script and dialect: Latin leaks, Amharic and Tigray-form marker rate (G8 logic);
- guard hold rate and critic pass rate (the production checks, same version for all models);
- TI and EN perplexity;
- speed: tokens per second and seconds per brief on the serving GPU;
- **human blind rating** on `gold_news_v1` when it exists; otherwise the automated back-translation judge (Part 14.9) gives the serious-error estimate (primary decision metric).

**13.4 Protocol (identical for every model).**
- Same prompt templates, chat template (D4), decoding settings (temperature 0, same max tokens), pipeline mode (sentence-by-sentence or whole brief, recorded), guard version and seed.
- **Before every run, assert the active adapter's name and hash match the registry entry**, and log them. The past "post-SFT" numbers were probably measured on the DPO adapter (see `TRAINING_LOG.md`); this check prevents a repeat. Re-run perplexity and bleed on `v5_sft` alone as the first job.
- Save raw outputs: `eval/runs/{date}_{model}_{suite}/outputs.jsonl`, so they can be re-scored when a metric changes, without GPU time.
- Append scores to `eval/scoreboard.csv` (one row per model × suite × metric): `date, model, adapter_hash, suite, suite_hash, n, metric, value, ci_low, ci_high, git_commit`. Never overwrite rows.
- Work out where generation should run (Colab GPU notebook writing to Drive, or the serving endpoint). Report the choice and its cost before building it.

**13.5 Statistics.**
- Rates (serious-error, pass, hold): Wilson 95% CI.
- Model vs production model on the same items: **paired** comparison. Paired bootstrap (2,000 resamples) for chrF++ and rate differences; McNemar for pass/fail. Report n every time.
- Say "not decidable" when the CI of the difference includes 0. With 30 items, only large differences (about 25 percentage points) are decidable; that is why `gold_news` must grow to 100+.

**13.6 Blind human rating (`scripts/ab-models.js`; replaces the planned `ab-three-models.js`).**
- `node scripts/ab-models.js --models v4,v5_sft,v5_dpo --suite gold_news_v1` writes `ab_blind_sheet.csv` (shuffled rows: `row_id`, `enBody`, `tiBody`, empty `severity`, `error_types`, `notes`; no model names) and a separate `ab_key.csv`.
- If Nebyu rates it (optional), `scripts/ab-score.js` joins the key and writes each model's serious-error rate with CI and the paired differences into the scoreboard.

**13.7 Report.**
- `node scripts/eval-report.js` prints a markdown table: models as columns, metrics as rows, current production model first, best value per row marked, CIs in brackets, and "not decidable" where it applies. Save it as `eval/SCOREBOARD.md` after every run.

**13.8 Release gate (replaces the last line of Part 8).** A new model goes live only if, against the production model on the same items:
- its serious-error rate (human rating, or the automated judge's estimate until human ratings exist) is lower, with the paired 95% CI of the difference below 0;
- number, entity and weekday fidelity are not lower (paired CI does not exclude a drop larger than 2 percentage points);
- Amharic bleed and invention rate are not higher;
- English perplexity hasn't risen by more than 20% (forgetting check).

Then ask Nebyu.

`scripts/compare-models-firestore.js` compares published articles by `modelTag`. That is observational (different stories per model), so keep it for monitoring only, not for model decisions.

---

## Part 14. Fact-first news: replace translation of RSS text (fully automated)

**Why.** Translating English news sentence by sentence is where the errors come from: 18 of 30 audited RSS items had serious errors, while the template stories were clean. A post from 22 Dec shows the pattern:

- "City winger Doku" became ናይ ከተማ (a town) instead of Manchester City;
- his £200,000 Mercedes became ብሽክለታ (a bicycle);
- "caught speeding" became an unclear phrase;
- the headline was repeated as the body's first sentence.

The goal is to share the **information**, not to reproduce the English wording. RSS news is reduced to checked facts in English and rewritten in Tigrigna from those facts. No human step is in the loop; quality comes from automated checks.

**14.1 Pipeline (every RSS item).**
1. **Source filter:** G2 and Part 15.
2. **English clean-up:** strip promo tails (G2), resolve nicknames, idioms and rank phrases (D1, G4). For example "City" → Manchester City, "Los Blancos" → Real Madrid.
3. **Route match reports.** If the item is a match report and API-Football has the fixture, drop the RSS item and let the angle engine (Part 12) write the story from data.
4. **Classify the story type** (14.2).
5. **Extract the facts in English** into that type's frame (14.3).
6. **Validate the frame against the source** (14.4). Invalid → not published.
7. **Deduplicate by frame:** same type, same main person or club, same event within 24 h = one story. Keep the most complete frame and list every outlet that reported it.
8. **Render the Tigrigna from the frame** (14.5).
9. **Check:** fact-lock (every name, club, number and date in the Tigrigna equals a frame value), hard rules, G3, G8, and the back-translation meaning check (G7).
10. **Publish or hold** (14.8).

**14.2 Story types and their frames.** Required fields are marked `*`; a frame missing one is held.

| Type | Fields |
|---|---|
| TRANSFER | `player*`, `from_club`, `to_club*`, `fee`, `fee_type` (permanent, loan, free, undisclosed), `contract_until`, `status*` (confirmed, agreed, talks, interest, rumour), `reported_by*` |
| INJURY | `player*`, `club*`, `injury`, `expected_out`, `matches_missed`, `status*` |
| MANAGER_CHANGE | `coach*`, `club*`, `change*` (appointed, sacked, resigned, left, interim), `replaces`, `contract_until` |
| CONTRACT | `player*`, `club*`, `until`, `status*` (signed, offered, talks) |
| DISCIPLINE | `who*`, `club`, `body*` (court, league, FA, UEFA, FIFA, club), `offence*`, `penalty*` (fine, ban, suspension), `amount`, `matches` |
| STATEMENT | `speaker*`, `role*`, `club`, `topic*`, `paraphrase_en*` (one plain sentence) |
| TEAM_NEWS | `club*`, `opponent`, `match_date`, `absentees[]`, `returns[]` |
| RECORD | `who*`, `record*`, `number` |
| AWARD | `who*`, `award*`, `awarded_by` |
| OTHER | not published; logged with its title for the weekly report |

Every frame also carries: `certainty*` (confirmed, reported, rumour), `source_outlet*`, `source_url*`, `published_at*` (from the feed, never guessed) and `evidence` (see 14.4).

The 22 Dec item becomes:
- type DISCIPLINE; who: Jérémy Doku (winger, Manchester City);
- body: court; offence: speeding in his £200,000 Mercedes;
- penalty: fine; amount: more than £1,000;
- certainty: confirmed; source: ESPN; offence date not stated, so it is left out.

**14.3 Extraction.**
- Use a strong **English** model, chosen by `EXTRACT_PROVIDER` / `EXTRACT_API_KEY` (GitHub secrets). Ask Nebyu once which provider to use and to add the secret; the back-translation judge (G7, `BT_PROVIDER`) can be the same account but must be a different call.
- Settings: temperature 0, JSON-schema output, one call per item, a daily cost cap (`EXTRACT_DAILY_USD_CAP`, report the expected cost first).
- The prompt asks only for facts stated in the text, with an evidence quote for each field. It forbids filling a field from general knowledge.
- If the provider fails or the cap is reached, the item is held. It is never sent down the old translation path as a fallback.

**14.4 Frame validation (code, no model).**
- Every string field's `evidence` must appear in the cleaned English text (case- and accent-insensitive). Every value must be supported by its evidence.
- Numbers, fees and dates match exactly ("more than £1,000" stays "more than"; no rounding).
- Names map to `entities_ti.json` / `people_ti.json` canonical entries. Unknown people are allowed but logged for 16.2.
- `certainty` must agree with hedge words in the English ("could", "is set to", "reportedly", "in talks", "according to") → never `confirmed` when any hedge applies to the main event.
- Women's football, politics and off-topic items fail here too (second line of defence after G2).

**14.5 Rendering the Tigrigna (automated).**
- **One template file per type**, `config/templates_ti/news/{TYPE}.json`, with 4–6 variants that differ in what leads (person, consequence, number). The variants are built automatically:
  1. reuse the house-style phrasing already in `tigrigna-nlg-templates.js` and the canonical terms;
  2. mine the pre-October-2026 Hadas Ertra sports text for sentences expressing each event (signing, injury, sacking, fine, award …) and turn them into slot patterns;
  3. let the model draft extra variants from synthetic frames.
- **A variant is accepted only if**, on at least 20 synthetic frames of its type:
  - it passes every hard rule and G8;
  - fact-lock passes;
  - the independent back-translation recovers the event type, polarity, certainty and every slot value.

  Rejected variants are logged with the failing frames. Re-run the acceptance test whenever the model, the checks or the term lists change.
- **Agreement:** verb forms by gender and number come from `config/verbs_ti.json`, built automatically from forms attested in Hadas Ertra (16.2). Clubs and national teams are feminine singular, players masculine (Part 5).
- **Certainty wording is fixed per value:** rumour or reported → ይግለጽ / ብመሰረት {outlet} with the reporting outlet named; talks → ኣብ ዘተ ይርከብ; confirmed → plain past tense, plus the [ወግዓዊ] badge only when the source is the club or competition itself.
- **Later (v6):** the Tigrigna model may write the sentence from the frame (fact-to-text), trained on Hadas Ertra fact sheet → article pairs (Part 7). That output goes through the same fact-lock and back-translation checks, and falls back to the template when either fails. Compare it with templates on the scoreboard before using it.

**14.6 One narrative: no separate title.**
- **Stop joining "Title: description"** for RSS, and stop translating a separate `tiTitle`.
- **Telegram post:**
  - line 1, in bold: the lead sentence (who did what, 20 words or fewer); this *is* the headline;
  - line 2, optional: one context sentence (one number, or what happens next);
  - line 3: badge ([ወረ] / [ወግዓዊ] / [መጉዳእቲ] …), `— {outlet}`, time, link.
- **Website:** the same lead sentence plus up to two more from the frame. `tiTitle` = the lead sentence (for cards), cut at a word boundary.
- The EN button shows the English lead sentence rendered from the same frame, not the outlet's text.

**14.7 Editorial choices made by rule (no human step).**
- Skip OTHER.
- Skip STATEMENT unless the speaker is a coach, captain or club or league official, or the statement is about a transfer, injury or sacking.
- Skip DISCIPLINE items about private life unless a court, league or club issued the penalty.
- A rumour needs a named outlet. If two outlets in the source list report the same rumour within 24 h, add "ብዙሓት ጸብጻባት" (several reports).

**14.8 Publish rule.** Publish only if all of these pass:
- frame valid;
- fact-lock;
- hard rules, G3 and G8;
- back-translation verdict `pass`.

Otherwise the item is `needs_review` (see 16.3). Phase it like G1:
1. shadow (both pipelines run; only the old one publishes);
2. fact-first publishes and the old pipeline is switched off for RSS.

**14.9 Measurement (automated).**
- **Shadow for 7 days.** For each RSS item, store both outputs (old translation, fact-first) in the trace.
- **Automated judge:** an independent model back-translates both and returns `{event_ok, polarity_ok, entities_ok, numbers_ok, certainty_ok, invented:[…], verdict}`.
- Report daily: publish rate, hold reasons, verdict pass rates per pipeline, a paired difference with 95% CI, and frames per story type.
- **Switch rule:** fact-first's serious-error estimate is lower with the paired CI below 0, and it publishes at least 60% as many items as the old pipeline. Then ask Nebyu for the switch (one yes).
- When Nebyu's corrected sheet exists, use it to check how well the automated judge agrees with a native speaker. Until then, report the judge's numbers as estimates.

---

## Part 15. RSS sources: scored, trialled and promoted automatically

**What's there now.** `config/feeds.opml` has 14 football feeds plus cycling and athletics feeds. The 212 audited items came from 10 football feeds; ESPN's JSON news covers 4 leagues. Each run takes at most 3 items per source.

**15.1 Source scorecard (weekly, automated).**
- From `article_traces` and frames, write `eval/source_scorecard.md` and `.csv` with one row per source:
  - items fetched, rejected (G2) and published;
  - hold rate with reasons;
  - frame-valid rate and share of OTHER;
  - back-translation fail rate;
  - duplicate rate (how often it only repeats a story another source broke).
- Sort by hold rate.

**15.2 Automatic tiers.**
- **Core:** hold rate at or below the median of all sources. Normal per-run cap (3).
- **Probation:** hold rate above the median, or above 40%. Cap 1 per run, and its items publish only when another source confirms the same frame.
- **Off:** hold rate above 60% for two weeks, or its English contains factual errors caught by D6 (score mismatch with API data). Stop fetching; keep it in the OPML, commented out, with the reason and date.
- **Start these three on probation:**
  - Get Spanish Football News (errors in its own English, e.g. 4-0 against an actual 3-0);
  - Diario AS English (promo tails, columns);
  - Marca English (rarely usable).

**15.3 Trial lane for new sources.**
- New feeds go into `config/feeds_trial.opml`. They're fetched, framed and checked, but never published, for 7 days.
- Promote to Core or Probation by the 15.2 rule. Drop if fewer than 5 valid frames in 7 days.
- Add these to the trial now (find and test the working feed URL for each; drop any without a working RSS):
  - **Horn of Africa (top priority):** Google News search feeds built like the existing Horn cycling and athletics ones, for:
    - the Ethiopia national team (Walias);
    - the Eritrea national team (Red Sea Boys);
    - Eritrean and Ethiopian players abroad (from `config/horn_players.json`).
  - **Africa:** BBC Sport African football; CAF's own news; AFCON and CAF club competitions.
  - **More leagues, original reporting:** official Bundesliga English news; The Independent football; official club news feeds where they exist (source for [ወግዓዊ]).
- **Never add:** tabloids, fan blogs, aggregators that rewrite others, betting-tip sites, listicle sites.

**15.4 Volume.** Keep `MAX_NEW_ARTICLES_PER_RUN` and the per-source cap. More sources should mean better choice of stories, not more posts: the dedup step (14.1) merges the same story across outlets.

---

## Part 16. Automation policy (no human in the content loop)

Nebyu has decided that content runs without his review. Where earlier parts say "Nebyu approves", "Nebyu confirms", "pending for Nebyu" or "Nebyu writes", apply the rules below instead. His overrides, if he ever makes any, go in `config/overrides_ti.json` and always win. He is never a blocking step for content.

**16.1 What still needs Nebyu's yes** (rule 3, unchanged; these are one-word replies, not content work):
- `git push`, `firebase deploy`, running a workflow;
- adding a GitHub secret or a paid provider, raising an API budget or cost cap;
- Firestore writes beyond the normal sync, and any `--apply`;
- switching a phase (G1 phases, `ANGLE_ENGINE=v2`, fact-first going live).

**16.2 Language decisions by rule.** Record every decision with its evidence in `config/decisions_log.jsonl`.
- **Spelling of a name or term:**
  1. the form used most in pre-October-2026 Hadas Ertra;
  2. if none, the form in `entities_ti.json` / `tigrigna-nlg-templates.js`;
  3. if none, the most frequent form in Fiska's own published text;
  4. if none, the transliteration rules in Part 5.

  This replaces the `*_pending.json` approval step: generate the pending list, resolve it by these rules weekly, and merge.
- **Terminology:** the same order. Don't use a variant that occurs fewer than 3 times in Hadas Ertra when a more common one exists.
- **Verb forms and agreement:** only forms attested in Hadas Ertra with the required gender and number.
- **Idiom rewrites (D1):** added automatically when the extraction step flags a phrase it had to interpret; log them.

**16.3 Held items.**
- With nobody reviewing, `needs_review` items are **never published automatically**. After 48 h they become `hidden: true`, and the reason stays in the trace.
- The admin page still lists them, in case Nebyu wants to approve one.

**16.4 Weekly automated audit** (replaces the manual 30-item audit in Part 8).
- Sample 30 published items at random.
- Run the independent back-translation judge.
- Report the serious-error estimate with a 95% CI against the 60% baseline, plus the top error types and the source scorecard.
- Post the summary to Nebyu's admin Telegram chat every Monday.

**16.5 Training data stays clean (rule 6, unchanged).**
- Model outputs, even ones that passed every check, are **not** training data. Training uses native-written Tigrigna (Hadas Ertra and other native text; never Golden Tigrigna) and the automatically built fact sheet → article pairs from Hadas Ertra.
- Nebyu's edits are used if he ever makes any.

**16.6 Known limit.** The automated judge is itself a model: it will miss some errors and flag some correct text. Report its numbers as estimates. If Nebyu later corrects `fiska_sample30_review.csv`, measure the judge's agreement with him and tune the thresholds.

---

## Part 17. Telegram posts: format, notifications and stat-post rules

**What the channel looks like now (22 Dec):**
- Every post starts with "ፊስካ ስፖርት | ⚽", which wastes the line people see in the notification.
- The headline is repeated as the body's first sentence (posts 1 and 2 on 22 Dec).
- Every post uses the same ⚽.
- Bodies run to four sentences.
- The footer is `@FiskaSport` instead of the website.
- The title-chance post (Arsenal 83.3%) repeats with almost the same numbers.

**17.1 Post format (all post types).**
- **No channel prefix.** Telegram already shows the channel name. Line 1 is the story.
- **Line 1:** one type emoji + the **bold** lead sentence (who did what, 20 words or fewer). This is the headline. Never repeat it in the body.
- **Line 2 (optional):** one context sentence. One number, or what happens next.
- **Line 3, meta:** league flag + league name in Tigrigna · badge · outlet name (full name, not a code like GFNS).
- **Line 4:** `🌐 fiskasport.com/n/{id}` (the article's own page, Part 18.6). **Remove `@FiskaSport`.** Forwarded posts already show the channel name.
- **Hashtags:** at most 2, in Tigrigna, chosen from a fixed list: one league (#ፕሪምየር_ሊግ, #ላ_ሊጋ, #ሰሪ_ኣ, #ሻምፒዮንስ_ሊግ) and, for big clubs, one club. Check that Telegram makes them tappable.
- **Link previews off** (`link_preview_options.is_disabled = true`) for news. They cost data and repeat the text. Allowed for article pages that have a proper `og:image`.
- **Total length:** 350 characters or fewer for news.

**17.2 Emoji set (one per post, plus the flag; never more than 2 emojis besides the flag).**

| Post type | Emoji |
|---|---|
| Full-time result | ✅ |
| Goal (live) | ⚽ |
| Red card, ban, fine | 🟥 |
| Transfer rumour, talks | 🔁 |
| Transfer or contract signed | ✍️ |
| Injury | 🚑 |
| Coach appointed or sacked | 📋 |
| Statement or quote | 🎙️ |
| Stats, projection, xG | 📊 |
| Title, trophy, award | 🏆 |
| Upset, late winner, comeback | 🔥 |
| Fixtures, week ahead | 📅 |
| Poll | 🗳️ |
| Birthday | 🎂 |

- **League flags:** 🏴󠁧󠁢󠁥󠁮󠁧󠁿 Premier League, 🇪🇸 La Liga, 🇮🇹 Serie A, ⭐ Champions League, 🇪🇷 / 🇪🇹 national teams.
  - The England flag is a special emoji sequence that some Android and Windows devices show as a plain black flag. Test it on an older Android phone; if it fails, write the league name without the flag.
- **Badges:** 🟡 ወረ (rumour or report), ✅ ወግዓዊ (official, from the club or competition itself), 🚑 for injury.

**17.3 Post types and their layouts.**
- **Result:**
  ```
  ✅ **ቸልሲ 0–2 ኣስቶን ቪላ**
  ⚽ ኣሊሶን 9', 37'
  🏴 ፕሪምየር ሊግ · ውጽኢት
  🌐 fiskasport.com/m/{fixtureId}
  ```
  For priority-5 matches, send it as a photo with the existing PNG result card (`sendPhoto`, card 80 KB or less) and the same text as the caption.
- **Half-time:** only for matches with priority 4 or higher, always silent. Others: no half-time post.
- **Live goals:** one live post per big match, **edited** (`editMessageText`) as goals come in, not a new post per goal. The full-time post is a new message.
- **Polls:** native Telegram polls for predictions (`sendPoll`), before priority-4+ matches; the result post after the match quotes how readers voted (angle AU_POLL_RESULT).
- **Digests:**
  - Morning digest at 08:00 Eritrea/Ethiopia time (UTC+3): the 5 most important stories since midnight, one line each, each with its link.
  - Night digest at 23:30: the day's results in one post.
  - Digests replace single posts for low-priority items (17.5).
- **Corrections:** fix errors by editing the message. Hidden or held articles never reach Telegram.

**17.4 Rules for stat posts: projections, title chances, xG.** The same projection keeps getting posted. New rules:

1. **When a league's projection may post:**
   - after the round of fixtures has finished (the last match of the round); and
   - at most once per league per 7 days (default: the morning after the weekend's last match).
2. **Extra posts between those** only for a real change:
   - a team's title chance moves 10 percentage points or more since the last *posted* value;
   - it crosses 50%, 75%, 90% or 99%;
   - the favourite changes;
   - a team enters or leaves the relegation-risk top 3.
3. **Never post the same rounded numbers twice.** Hash the rounded values per league; skip if unchanged.
4. **Season timing:**
   - no title-chance posts before matchday 10 (too noisy);
   - when a team's chance is above 99%, switch to "points needed to clinch" (factual, from the table), then TB_TITLE_CLINCHED;
   - same for relegation.
5. **Content:**
   - round to whole percent;
   - top 3 for the title, plus the single biggest mover with its change since the last post (▲/▼);
   - one combined weekly post per league (title, top four, relegation); never separate posts for each;
   - name the model it comes from (e.g. "ብመሰረት ሞዴል {source}") and say it's an estimate (ግምት).
6. **xG, expected points and over-performance cards:**
   - at most 1 per team per 7 days;
   - only when the gap is 5 or more (points or goals);
   - always silent.
7. **Notifications:** projection posts are silent unless rule 2 triggered them.
8. **Log every skipped stat post** with its reason (`unchanged`, `cooldown`, `too_early`) in the trace.

**17.5 Silent posts and the notification budget.** Telegram sends a message without sound or vibration when `disable_notification: true` is set (`sendMessage`, `sendPhoto`, `sendPoll`). Use that to keep loud posts to **15 per day** (day = 00:00–24:00 UTC+3).

- **Score each post** as in Part 12.4 (priority × context weight). For fact-first news, map the type to a priority:
  - 5: confirmed coach change or confirmed transfer at a big club;
  - 4: confirmed transfer elsewhere, a long injury to a key player;
  - 3: other injuries;
  - 2: rumours, statements;
  - Horn link ×2 as before.
- **Loud** only if all hold:
  - score 6 or more;
  - not quiet hours (00:00–07:00 UTC+3);
  - at least 20 minutes since the last loud post;
  - the loud budget isn't used up.
- **Reserve 4 loud slots for 18:00–24:00 UTC+3**, when most European matches end. Before 18:00, a post can be loud only if more than 4 loud slots remain.
- **Always loud** (still counted): an Eritrea or Ethiopia national-team result, a Horn player scoring, the morning digest, a title clinched, a final's result. In quiet hours, these too are silent except the national teams and finals.
- **Everything else is silent.** Silent posts still appear in the channel.
- **Total posts:** 30 or fewer per day, loud and silent together. Low-priority items above that go into the night digest instead.
- **State:** keep the counter in `apps/sports/telegram_budget/{date}`; log `loud | silent` and the reason on each post.
- **Report:** a daily count of loud, silent and digested posts.

**17.6 Community (no discussion group for now; Nebyu, 22 Dec).**
- **Don't link a discussion group yet.** In Telegram a linked group adds a comment button under every channel post. That means comments on every story, and those comments need moderation. With an Eritrean, Ethiopian and Tigrayan audience, unmoderated comments risk political and ethnic fights, and nobody is moderating (Part 16). Revisit at about 1,000 subscribers.
- **Engagement without comments:**
  - reactions, allowed set ⚽ 🔥 👏 😂 😢;
  - one prediction poll per weekend, plus polls before priority-4+ matches (17.3), with the result post quoting how readers voted;
  - a pinned welcome post in the channel, in Tigrigna: what Fiska covers, when the digests come, the website link.
- **If Nebyu later asks for comments**, prepare it as an option, not a default:
  - a moderation bot in the group: remove links and media from new members, slow mode, a Tigrigna/English keyword filter for insults and political terms, automatic mute after 2 removals;
  - comments open only on results and polls, if Telegram allows closing comments per post (test whether deleting the group's automatic copy of a post closes its comments; report before relying on it).

---

## Part 18. Website (fiskasport.com): one clean news app

**Checked on 22 Dec (on `fiskasport.web.app`; `fiskasport.com` is blocked as "high-risk" on Nebyu's university network, which often happens to new domains):**
- **Good:** first load is about 34 KB in 8 requests, the `lang` attribute is `ti`, the canonical URL points to `fiskasport.com`, and it uses a proper Ethiopic font.
- **Problems:**
  - It looks like a terminal: bracketed buttons, a GMT clock, `[LIVE]`, `[REFRESH]`, `[SFX ON]`.
  - Source codes (GFNS, ASEN, PROJ·PL) mean nothing to readers.
  - Headlines are repeated in the body.
  - No `h1` and no `og:image`.
  - No web app manifest or service worker, so it can't be installed.
  - Each story links straight to the outlet instead of its own page.
  - Old errors are still visible (e.g. the Doku "bicycle" item).
  - One item starts mid-text ("ይኹን እምበር፡ …", "However, …"), with no context.

**18.1 Nebyu's requests (do all of these):**
1. Show the website instead of the `@FiskaSport` handle in Telegram posts (Part 17.1).
2. **One feed:** remove the ALL / football / cycling / athletics category chips and post everything in one stream.
3. Replace the old icon with the **new logo** everywhere: favicon, apple-touch-icon, web app icons, `og:image`, header, Telegram channel photo.
4. Explain why some matches have stats and others don't (data source per league, thresholds), and what it would take to cover every match in the leagues we cover.
5. The **@fiskasport** handles are claimed: add social links (Telegram, TikTok, Facebook, Instagram, YouTube, X) as two small cards next to the website link (in the footer and the About section).
6. **Full localisation:** when TI is on, every label is in Tigrigna (results, fixtures, tables, stats, buttons, dates, status words); when EN is on, every label is in English. No mixed labels. Keep the strings in one file, `public/i18n.json`.
7. **Installable web app,** with a prompt asking the user to install it (18.4).
8. **Remove the Bundesliga and Ligue 1** from tables, fixtures, projections, stats and data fetching (this also saves API calls). Leagues: Premier League, La Liga, Serie A, Champions League, and national-team matches of Eritrea and Ethiopia. **Also remove the Ethiopian Premier League** (Nebyu, 22 Dec) from tables, fixtures, feeds, angles and the league filter.
9. **Remove `[SFX ON]`** and simplify the page.
10. **Flags:** England, Spain and Italy for the three leagues (plus ⭐ for the Champions League, and Eritrea and Ethiopia for national-team matches only). Use small SVG flags on the website, not emoji, because Windows doesn't show flag emoji.

**18.2 Layout and readability.**
- **Drop the terminal style:** no brackets, no GMT clock, no `[LIVE]` or `[REFRESH]`.
- **Cards:** the bold lead sentence (18 px) + one context line (16 px), line height about 1.6, page width 680 px or less, generous spacing. Tap a card to open its article page.
- **Time:** relative time in Tigrigna ("ቅድሚ 2 ሰዓት") and clock times in the reader's local time, defaulting to UTC+3. Fixtures say "ሎሚ" (today) / "ጽባሕ" (tomorrow) with Tigrigna weekday names.
- **Labels:** the outlet's full name, the badge (ወረ / ወግዓዊ) and a Tigrigna type label (ውጽኢት, ዕረፍቲ, ስታቲስቲክስ, ግምት) instead of codes.
- **Theme:** follow the device's light or dark setting.
- **Refresh:** refresh automatically every 3 minutes; show a "ሓደሽቲ ዜናታት (N)" pill instead of jumping the page.
- **Share:** Web Share API, opening the article's own page; the EN button becomes a small toggle per card.

**18.3 Navigation.**
- **Mobile bottom tab bar:** ዜና (news) · ውጽኢት (results) · መደብ (fixtures) · ሰንጠረዥ (tables) · ስታቲስቲክስ (stats). Desktop: the same tabs at the top.
- **League filter:** a row of flag chips under the tabs: PL / La Liga / Serie A / UCL / Horn (Eritrea and Ethiopia national teams, Horn players abroad). This filters by league, not by sport.
- **Results and fixtures:** score rows with team names in Tigrigna, the score in bold, the minute or status. Don't use club crests (rights and data cost); a small coloured dot per team is enough.

**18.4 Installable app (PWA).**
- **`manifest.webmanifest`:**
  - name ፊስካ ስፖርት, short_name ፊስካ;
  - new-logo icons at 192 and 512 px (including maskable);
  - `display: standalone`, `lang: ti`, theme and background colours.
- **Service worker:** cache the app shell and the last feed, so the app opens offline and on slow networks. This matters for low-bandwidth readers.
- **Install prompt:**
  - **Android/Chrome:** keep the `beforeinstallprompt` event and show a small Tigrigna banner ("ፊስካ ኣብ ተሌፎንካ ኣውርድ", Install Fiska on your phone) on the second visit or after 2 stories are opened. Show it at most once a week; never block reading.
  - **iPhone:** show the two-step "Share → Add to Home Screen" hint in Tigrigna instead.
- Web push notifications: later, only if Nebyu asks.

**18.5 Content quality on the site.**
- G1 phase 2 shows held items on the website marked "unreviewed". Since nobody reviews (Part 16), move the **website** to phase 3 now: held items are not shown. Ask Nebyu before switching (rule 3).
- Hide items whose text starts with a connective or mid-sentence ("ይኹን እምበር", "ግን", "However", "But", "Meanwhile", a lowercase first word). Add the same check to G2 for new items.
- Run the G11 cleanup (`hide-flagged-articles --apply`) so old flagged items, like the Doku "bicycle", disappear.

**18.6 Article pages, sharing and search.**
- **Each story gets its own page:** `fiskasport.com/n/{id}` (news) and `/m/{fixtureId}` (matches), with the lead, the full Tigrigna text, the badge, the time and "ምንጪ: {outlet} ↗" linking to the original. Telegram posts and the Share button link here.
- **Per page:**
  - `<h1>`;
  - `og:title` (the lead sentence), `og:description`;
  - an `og:image` generated from the new logo plus the headline (1200×630, cached);
  - `twitter:card = summary_large_image`;
  - `NewsArticle` JSON-LD with the original source in `isBasedOn`;
  - hreflang ti/en.
- **Site-wide:** add `robots.txt` and `sitemap.xml` (an automated fetch of `robots.txt` on `fiskasport.com` failed on 22 Dec).

**18.7 Footer and About.**
- One line on what Fiska is, and the social links (18.1 item 5).
- A contact or advertising email address.
- An AI note: "ብ AI ዝተዳለወ ትሕዝቶ" (content prepared with AI) with a link explaining how stories are made and checked.
- The source-credit policy.
- A sticky "ኣብ ተሌግራም ተኸተሉና" (follow us on Telegram) button.

**18.8 Limits to keep.**
- First load 100 KB or less (today about 34 KB), no tracking scripts besides one privacy-friendly page-view counter (sponsors will ask for numbers), tap targets 44 px or more, good contrast in both themes, and `lang="en"` on English text.

**18.9 Order of work.**
1. 18.5 (quality) and 18.1 items 1, 2, 8 and 9;
2. 18.2 and 18.3 (layout, navigation, localisation, flags, logo);
3. 18.6 (article pages, needed for Telegram links);
4. 18.4 (installable app);
5. 18.7.

Show Nebyu a screenshot of the new home page on a phone before deploying.
