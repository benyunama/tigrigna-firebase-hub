# Fiska Sport Model Scoreboard (Part 13)

Generated from `eval/scoreboard.csv` & `eval/models.json`. Production model: **`v5_sft`**.

> **Adapter check (Part 13.4):** `TRAINING_LOG.md` flagged that Cell 7 "post-SFT" Q4 TI perplexity (`4.282`) and Amharic bleed (`0/14`) were likely measured while `v5_dpo` was active. Those figures are **excluded** from `v5_sft` until re-run on `v5_sft` alone in Colab GPU with adapter SHA-256 verification.
>
> **Frozen eval note:** `hitl_frozen_eval.jsonl` in the repo root is `0 bytes` (never populated by `hitl-offline-batch.js` because no offline batch was run yet). Left untouched per Rule 4.

| Suite :: Metric | **v5_sft** (prod) | base | cpt | v4 | v5_dpo |
|---|---|---|---|---|---|
| q4_perplexity_ti :: ti_perplexity (n=100) | — | — | 3.357 | — | — |
| amharic_bleed_50 :: amharic_bleed_pct (n=50) | — | — | 0.0 | — | — |
| benchmark_a_live_rss :: chrf_pp (n=15) | 45.99 | — | — | 34.75 | 36.58 |
| benchmark_a_live_rss :: digit_exact_pct (n=15) | 93.3 | — | — | 60.0 | 93.3 |
| benchmark_b_hadas :: chrf_pp (n=10) | 28.11 | — | — | — | 26.47 |
| benchmark_b_hadas :: digit_exact_pct (n=10) | 50.0 | — | — | — | 70.0 |
| q4_clean17 :: chrf_pp_en_ti (n=17) | 35.67 | — | — | — | 37.91 |
| q4_clean17 :: chrf_pp_ti_en (n=17) | 55.67 | — | — | — | 56.83 |
| audit_news_sample30 :: serious_error_pct (n=30) | 60.0 [42.3–75.4] | — | — | — | — |
