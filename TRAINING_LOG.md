# Training log, recovered from Drive (benyunama, `Tigrigna_Model_Factory`)

Sources: `04_train_gemma4_tigrigna_colab.ipynb` (current settings and saved cell outputs) and the four `eval_canary10_*.json` files. These answer Antigravity's open questions Q17–Q23. Saved in the repo root as `TRAINING_LOG.md`.

## Settings (from the notebook code)

| Stage | Settings |
|---|---|
| Base | `unsloth/gemma-4-E4B`, 4-bit, max sequence length 2048 |
| Stage-1 CPT (`..._stage1_cpt_lora_full100`) | LoRA r=64, alpha=64, **rsLoRA**, dropout 0; targets q/k/v/o, gate/up/down **plus `embed_tokens` and `lm_head` (trainable)**; embedding LR 1e-5; LR 5e-5; 1 epoch; batch 2×8; packing on; about **121.9M tokens (91.67% Tigrigna / 8.33% English replay)**. Saved result: Q4 TI perplexity **3.357**, Amharic bleed 0% |
| Stage-2A SFT v5 (`..._final_lora_full100_sft_v5`, in production) | Starts from the untouched CPT adapter; embeddings and lm_head **frozen**; LR 1.5e-5; 2 epochs; batch 2×8; no packing; **`train_on_responses_only` (loss masked on prompts; verified in the notebook)**; data `stage2_sft_eritrean_clean_v5.jsonl` (11.7 MB) |
| Stage-2B DPO (`..._v5_dpo`, discarded) | TRL DPO; **β 0.1**; LR 5e-6; 2 epochs; batch 1×8; max length 1024 / prompt 512; **no NLL/RPO term**; data `v5_football_gold_dpo.jsonl` (0.15 MB; the pair count wasn't in the saved output) |

## Evaluation sets and their sizes

| Set | n |
|---|---|
| Q4-2026 perplexity | 100 Tigrigna pages + 100 English pages from `holdout_eval_pool_2026Q4.jsonl` |
| Amharic bleed | 50 prompts; the score is a count of marker words (14 Tigrigna markers, 0 Amharic for v5) |
| Q4 parallel chrF++ | 12, 22 and 17 ("clean17") sentence pairs |
| Benchmark A (live RSS football) | **15 stories** (`eval_football_live.jsonl`) |
| Benchmark B (Hadas Ertra anchor) | **10 stories** |

## Production run results (saved notebook outputs)

| Measure | v4 | v5-SFT | v5-DPO |
|---|---|---|---|
| Benchmark A chrF++ (n=15) | 34.75 | **45.99** | 36.58 |
| Benchmark A digit exactness | 60.0% | 93.3% | 93.3% |
| Benchmark B chrF++ (n=10) | – | 28.11 | 26.47 |
| Benchmark B digit exactness | – | 50.0% | 70.0% |
| Q4 clean17 chrF++ EN→TI / TI→EN | – | 35.67 / 55.67 | 37.91 / 56.83 |

Reported "post-SFT" figures: Q4 TI perplexity **4.282**, EN perplexity 9.712, Amharic bleed 0% (AM 0 / TI 14). Q4 12 pairs: 29.71 / 50.68. Q4 22 pairs: 34.43 / 50.71.

**Check this:** when DPO runs, Cell 7 evaluates the **active adapter, which is v5-DPO**. The log header reads "Active: v5-DPO", and v5-SFT is swapped in only later, for Benchmark A/B and clean17. So the 4.282 perplexity, the 0% bleed, and the 12/22/clean17 numbers printed before the swap are probably **DPO's numbers, not those of the production SFT model**. Re-run perplexity and bleed on v5-SFT alone to confirm.

## Earlier canary run (`run_tag: canary10`, CPT on about 10% of the data, the first SFT)

| Measure | Pre-CPT | Post-CPT | Post-SFT |
|---|---|---|---|
| Q4 TI perplexity | 10.066 | 4.911 | 9.016 |
| Q4 EN perplexity | 12.995 | 8.928 | 28.446 |
| Amharic bleed | 0% (0 vs 7 hits) | 18.75% (3 vs 13) | 15.38% (2 vs 11) |
| reasoning_20, the 10 questions with a checkable answer (my scoring) | 5/10 | 6/10 | 5/10 |
| Q4 chrF++, 12 pairs, EN→TI / TI→EN | – | – | 20.96 / 36.06 |

Notes on the canary run:
- After CPT, the scored questions correct were: solar kWh, area ×4, 16-team cup, aggregate 3-2, basketball 25, whales.
- Post-SFT errors include: football points "35" (correct: 18), marathon "21 hours 45 minutes" (correct: about 127 minutes), aggregate "3-1" (correct: 3-2), train speed "90" (correct: 80 km/h).
- The Amharic-bleed hit counts are so small that one or two words change the rate by 10–20 percentage points.
