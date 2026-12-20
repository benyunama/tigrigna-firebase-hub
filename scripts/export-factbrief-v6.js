#!/usr/bin/env node
'use strict';

/**
 * Offline v6 FactBrief -> Tigrigna SFT Exporter (`scripts/export-factbrief-v6.js`)
 * --------------------------------------------------------------------------------
 * Zero live Firestore writes, zero Telegram calls, zero external npm dependencies.
 *
 * Reads dry-run or logged `factBrief` + native-reviewed Tigrigna records (plus
 * optional `hudl/open-data` compact match summaries), enforces deterministic
 * quality + frozen-eval exclusion gates, and emits:
 *   - `data/v6/factbrief_sft_v6.jsonl`
 *   - `data/v6/factbrief_v6_audit.json`
 *
 * Usage:
 *   node scripts/export-factbrief-v6.js --sample
 *   node scripts/export-factbrief-v6.js --in logged_factbriefs.jsonl --eval hitl_frozen_eval.jsonl
 */

const fs = require('fs');
const path = require('path');

const { checkDialectPurity } = require('../functions/entities-normalizer');
const { buildExpandedStructuredStory } = require('../functions/story-angle-engine');
const { assignDeterministicSplit } = require('./hitl-offline-batch');

const DEFAULT_OUT_JSONL = path.resolve(__dirname, '../data/v6/factbrief_sft_v6.jsonl');
const DEFAULT_AUDIT_JSON = path.resolve(__dirname, '../data/v6/factbrief_v6_audit.json');

const SINGLE_CLUB_ANGLES = new Set([
  'KEY_ABSENCE_SHOCK',
  'SUPER_SUB_IMPACT',
  'COSTLY_PENALTY_MISS',
  'DROUGHT_BROKEN',
  'LATE_DAGGER_WINNER',
  'HAT_TRICK_HERO',
  'TEN_MAN_HEROICS',
  'RED_CARD_COLLAPSE',
]);

const REVIEWED_STATUSES = new Set(['approved', 'edited']);

function parseArgs(argv) {
  const args = {
    inPath: '',
    hudlPath: '',
    evalPath: '',
    outPath: DEFAULT_OUT_JSONL,
    auditPath: DEFAULT_AUDIT_JSON,
    sample: false,
  };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--in' && argv[i + 1]) args.inPath = argv[++i];
    else if (a === '--hudl' && argv[i + 1]) args.hudlPath = argv[++i];
    else if (a === '--eval' && argv[i + 1]) args.evalPath = argv[++i];
    else if (a === '--out' && argv[i + 1]) args.outPath = path.resolve(argv[++i]);
    else if (a === '--audit' && argv[i + 1]) args.auditPath = path.resolve(argv[++i]);
    else if (a === '--sample') args.sample = true;
  }
  return args;
}

function readJsonOrJsonl(filePath) {
  const raw = fs.readFileSync(filePath, 'utf8').trim();
  if (!raw) return [];
  if (raw.startsWith('[')) {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  }
  return raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => JSON.parse(l));
}

function loadFrozenEvalKeys(evalPath) {
  const keys = new Set();
  if (!evalPath || !fs.existsSync(evalPath)) return keys;
  const rows = readJsonOrJsonl(evalPath);
  for (const r of rows) {
    if (r?.articleId) keys.add(String(r.articleId));
    if (r?.id) keys.add(String(r.id));
    if (r?.deltaHash) keys.add(String(r.deltaHash));
  }
  return keys;
}

function checkFactBriefDigitAndMinuteParity(factBrief, tiText) {
  const ti = String(tiText || '');
  const missing = [];

  // Score check (X-Y -> XብY or X-Y)
  if (factBrief?.score && /^\d+-\d+$/.test(factBrief.score)) {
    const [a, b] = factBrief.score.split('-');
    if (!ti.includes(`${a}ብ${b}`) && !ti.includes(`${b}ብ${a}`) && !ti.includes(`${a}-${b}`)) {
      missing.push(`score:${factBrief.score}`);
    }
  }

  // Key event minutes
  for (const ev of Array.isArray(factBrief?.keyEvents) ? factBrief.keyEvents : []) {
    const min = Number(ev?.min);
    if (Number.isFinite(min) && min > 0) {
      const re = new RegExp(`(?:^|[^\\d])${min}(?:$|[^\\d])`);
      if (!re.test(ti)) missing.push(`min:${min}`);
    }
  }

  return { ok: missing.length === 0, missing };
}

function validateFactBriefRecord(record, frozenEvalKeys = new Set()) {
  const id = String(record?.articleId || record?.id || '').trim();
  const deltaHash = String(record?.deltaHash || '').trim();

  // 1. Frozen eval exclusion (explicit file set OR deterministic 15% split)
  if ((id && frozenEvalKeys.has(id)) || (deltaHash && frozenEvalKeys.has(deltaHash))) {
    return { ok: false, reason: 'excluded_frozen_eval' };
  }
  if (id && assignDeterministicSplit(id) === 'eval') {
    return { ok: false, reason: 'excluded_deterministic_eval' };
  }

  // 2. Require native-reviewed status
  const status = String(record?.reviewStatus || '').trim().toLowerCase();
  if (!REVIEWED_STATUSES.has(status)) {
    return { ok: false, reason: 'unreviewed_skipped' };
  }

  // 3. Schema check
  const fb = record?.factBrief;
  if (!fb || typeof fb !== 'object') return { ok: false, reason: 'missing_fact_brief' };
  if (!fb.angle || !fb.competition) return { ok: false, reason: 'missing_angle_or_competition' };
  if (!Array.isArray(fb.teams) || fb.teams.length !== 2) return { ok: false, reason: 'invalid_teams_length' };
  if (SINGLE_CLUB_ANGLES.has(fb.angle) && !String(fb.affectedTeam || '').trim()) {
    return { ok: false, reason: 'missing_affected_team' };
  }

  // 4. Tigrigna quality gates
  const ti = String(record?.chosen || record?.tiBody || '').trim();
  const geezCount = (ti.match(/[\u1200-\u135A]/g) || []).length;
  if (geezCount < 20) return { ok: false, reason: 'insufficient_geez' };
  if (ti.includes('፡፡')) return { ok: false, reason: 'double_geez_colon' };

  const dialect = checkDialectPurity(ti);
  if (!dialect.clean && dialect.amharicHits.length > 0) {
    return { ok: false, reason: 'amharic_marker_detected' };
  }

  const parity = checkFactBriefDigitAndMinuteParity(fb, ti);
  if (!parity.ok) {
    return { ok: false, reason: `digit_minute_parity:${parity.missing.join(',')}` };
  }

  return { ok: true, ti, factBrief: fb };
}

function buildSampleRecords() {
  const payloads = [
    {
      id: 'sample_h2h_1',
      reviewStatus: 'approved',
      phase: 'pre', competition: 'PL', home: 'Everton', away: 'Liverpool', homePos: 14, awayPos: 2,
      h2h: { total: 10, winlessStreak: 7, yearsSinceLastWin: 5, lastMeetingScore: '0-2' },
      consequenceSummary: 'Everton seek first derby win in 5 years',
    },
    {
      id: 'sample_abs_2',
      reviewStatus: 'approved',
      phase: 'pre', competition: 'CL', home: 'Real Madrid', away: 'Arsenal', homePos: 5, awayPos: 2,
      injuries: [{ player: 'Bukayo Saka', team: 'Arsenal', type: 'Missing Fixture', isKeyPlayer: true }],
      keyPlayer: 'Bukayo Saka', keyTeam: 'Arsenal', opponent: 'Real Madrid',
      consequenceSummary: 'Arsenal forced to adjust right-wing lineup',
    },
    {
      id: 'sample_sub_3',
      reviewStatus: 'edited',
      phase: 'post', competition: 'PL', home: 'Arsenal', away: 'Chelsea', homeScore: 2, awayScore: 1,
      events: [{ min: 82, type: 'Goal', player: 'Leandro Trossard', team: 'Arsenal', isSubGoal: true }],
      keyPlayer: 'Leandro Trossard', keyTeam: 'Arsenal', keyMinute: 82,
      consequenceSummary: 'Arsenal move 3 points clear at the top',
    },
    {
      id: 'sample_pen_4',
      reviewStatus: 'approved',
      phase: 'post', competition: 'SA', home: 'Inter Milan', away: 'AC Milan', homeScore: 1, awayScore: 1,
      events: [{ min: 74, type: 'Goal', detail: 'Missed Penalty', player: 'Lautaro Martinez', team: 'Inter Milan', missedPen: true }],
      keyPlayer: 'Lautaro Martinez', keyTeam: 'Inter Milan', keyMinute: 74,
      consequenceSummary: 'Inter drop two points in Serie A title race',
    },
    {
      id: 'sample_drought_5',
      reviewStatus: 'approved', // Verified affectedTeam='Valencia', 100% digit parity, zero ::
      phase: 'table', competition: 'PD', home: 'Valencia', away: 'Real Betis', homeScore: 2, awayScore: 0,
      droughtBrokenGames: 8, keyTeam: 'Valencia', opponent: 'Real Betis',
      consequenceSummary: 'Valencia end 8-match winless run',
    },
    {
      id: 'sample_late_6',
      reviewStatus: 'approved',
      phase: 'post', competition: 'PL', home: 'Liverpool', away: 'Manchester City', homeScore: 2, awayScore: 1,
      events: [{ min: 89, type: 'Goal', player: 'Mohamed Salah', team: 'Liverpool' }],
      keyPlayer: 'Mohamed Salah', keyTeam: 'Liverpool', keyMinute: 89,
      consequenceSummary: 'Liverpool claim late 3 points in title race',
    },
  ];

  return payloads.map((p, idx) => {
    const built = buildExpandedStructuredStory(p, { seedKey: `v6_sample_${idx}` });
    return {
      articleId: p.id,
      reviewStatus: p.reviewStatus,
      deltaHash: built.deltaHash,
      tiBody: built.tiBody,
      factBrief: built.factBrief,
    };
  });
}

function runExport(args) {
  let records = [];
  if (args.sample || !args.inPath) {
    records = buildSampleRecords();
  } else {
    records = readJsonOrJsonl(args.inPath);
  }
  if (args.hudlPath && fs.existsSync(args.hudlPath)) {
    records = records.concat(readJsonOrJsonl(args.hudlPath));
  }

  const frozenEvalKeys = loadFrozenEvalKeys(args.evalPath);
  const exported = [];
  const skippedByReason = {};
  const countsByAngle = {};
  const countsByCompetition = {};

  for (const rec of records) {
    const verdict = validateFactBriefRecord(rec, frozenEvalKeys);
    if (!verdict.ok) {
      skippedByReason[verdict.reason] = (skippedByReason[verdict.reason] || 0) + 1;
      continue;
    }

    const fb = verdict.factBrief;
    countsByAngle[fb.angle] = (countsByAngle[fb.angle] || 0) + 1;
    countsByCompetition[fb.competition] = (countsByCompetition[fb.competition] || 0) + 1;

    exported.push({
      articleId: String(rec.articleId || rec.id || ''),
      deltaHash: String(rec.deltaHash || ''),
      angle: fb.primaryAngle || fb.angle,
      primaryAngle: fb.primaryAngle || fb.angle,
      secondaryAngle: fb.secondaryAngle || null,
      seasonRecord: fb.seasonRecord || null,
      format: fb.format || 'ANALYTICAL_3S',
      competition: fb.competition,
      messages: [
        {
          role: 'user',
          content: `Write a concise, natural Eritrean Tigrigna football news brief strictly from this verified FactBrief JSON:\n${JSON.stringify(fb)}`,
        },
        {
          role: 'assistant',
          content: verdict.ti,
        },
      ],
      factBrief: fb,
    });
  }

  fs.mkdirSync(path.dirname(args.outPath), { recursive: true });
  fs.writeFileSync(args.outPath, exported.map((r) => JSON.stringify(r)).join('\n') + (exported.length ? '\n' : ''), 'utf8');

  const audit = {
    generatedAt: new Date().toISOString(),
    totalRead: records.length,
    exportedCount: exported.length,
    skippedCount: records.length - exported.length,
    skippedByReason,
    countsByAngle,
    countsByCompetition,
    outPath: args.outPath,
  };
  fs.mkdirSync(path.dirname(args.auditPath), { recursive: true });
  fs.writeFileSync(args.auditPath, JSON.stringify(audit, null, 2) + '\n', 'utf8');

  console.log(JSON.stringify(audit, null, 2));
  return audit;
}

if (require.main === module) {
  runExport(parseArgs(process.argv));
}

module.exports = {
  validateFactBriefRecord,
  checkFactBriefDigitAndMinuteParity,
  runExport,
};
