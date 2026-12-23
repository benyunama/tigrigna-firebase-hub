#!/usr/bin/env node
'use strict';

/**
 * 100% Read-Only Dry-Run: Preview Part 14 Gemini Fact-First Extraction +
 * Zero-Latin Deterministic Tigrigna + G7 Back-Translation Judge on Live Social RSS items.
 *
 * Usage:
 *   EXTRACT_PROVIDER=gemini EXTRACT_API_KEY=... BT_PROVIDER=gemini BT_API_KEY=... node scripts/test-social-gemini-dry-run.js
 */

const { SOCIAL_RSS_FEEDS, fetchRssFeedItems } = require('../functions/sports-feed');
const { runFactFirstShadow, resolveExtractConfig } = require('../functions/fact-first-news');

async function main() {
  const cfg = resolveExtractConfig(process.env);
  console.log(`[SOCIAL GEMINI DRY-RUN] provider=${cfg.provider} configured=${cfg.configured}`);
  if (!cfg.configured) {
    console.error('ERROR: EXTRACT_API_KEY is not set.');
    process.exit(1);
  }

  const targetIds = ['bsky_fabrizio', 'bsky_optajoe', 'bsky_athletic', 'bsky_plbriefly', 'mast_pl', 'mast_laliga'];
  const samples = [];
  for (const id of targetIds) {
    const feed = SOCIAL_RSS_FEEDS.find((f) => f.id === id);
    if (!feed) continue;
    try {
      const items = await fetchRssFeedItems(feed, { activeLeagues: 'ALL' });
      const take = id === 'bsky_fabrizio' ? 2 : 1;
      for (const it of items.slice(0, take)) samples.push(it);
    } catch (err) {
      console.log(`[SKIP] ${id}: ${err.message}`);
    }
    if (samples.length >= 6) break;
  }

  console.log(`\n=== GEMINI FACT-FIRST SOCIAL RSS PREVIEW (${samples.length} items) ===`);
  let wouldPublish = 0;
  for (let i = 0; i < samples.length; i++) {
    const it = samples[i];
    try {
      const res = await runFactFirstShadow({
        enTitle: it.enTitle,
        enSnippet: it.enBody || it.enSummary || '',
        sourceOutlet: it.src || it.tag || '',
        sourceUrl: it.url || '',
        publishedAt: it.publishedAt ? new Date(it.publishedAt).toISOString() : new Date().toISOString(),
      });
      if (res.status === 'would_publish') wouldPublish++;
      console.log(`\n[${i + 1}] ${it.src} (${it.tag}) | status=${res.status} | reason=${res.reason || 'ok'} | model=${res.modelUsed || ''}`);
      console.log(`  EN: ${it.enBody}`);
      console.log(`  TI: ${res.tiText || '(held)'}`);
      if (res.btVerdict) {
        console.log(`  G7: verdict=${res.btVerdict.verdict} | reason=${res.btVerdict.reason || ''}`);
      }
    } catch (err) {
      console.log(`\n[${i + 1}] ${it.src} (${it.tag}) | status=error | reason=${err?.message || String(err)}`);
      console.log(`  EN: ${it.enBody}`);
    }
  }
  console.log(`\nSUMMARY: ${wouldPublish}/${samples.length} would_publish`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
