#!/usr/bin/env node
/**
 * Safely validate & merge extracted Whisper rules into `public/rules/video-rules.json`.
 * Uses Machine A's official `validateVideoRules` validator from `src/contracts/schemas.js`.
 *
 * Usage:
 *   node training/merge_video_rules.mjs training/candidate-rules.json [--dry-run]
 */

import fs from 'node:fs';
import path from 'node:path';
import { validateVideoRules } from '../src/contracts/schemas.js';

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const candidatePath = args.find((a) => !a.startsWith('--'));

if (!candidatePath) {
  console.error('Usage: node training/merge_video_rules.mjs <candidate-rules.json> [--dry-run]');
  process.exit(1);
}

const targetPath = path.resolve('public/rules/video-rules.json');
const existing = JSON.parse(fs.readFileSync(targetPath, 'utf8'));
const candidate = JSON.parse(fs.readFileSync(path.resolve(candidatePath), 'utf8'));

const candCheck = validateVideoRules(candidate);
if (!candCheck.valid) {
  console.error('Candidate rules failed schema validation:', candCheck.errors);
  process.exit(1);
}

const byId = new Map(existing.rules.map((r) => [r.id, r]));
let added = 0;
let updated = 0;
const conflicts = [];

for (const rule of candidate.rules) {
  const existingMetric = existing.rules.find(
    (r) => r.metric === rule.metric && r.id !== rule.id && JSON.stringify(r.threshold) !== JSON.stringify(rule.threshold)
  );
  if (existingMetric && !rule.conflictFlag) {
    conflicts.push({ candidateId: rule.id, existingId: existingMetric.id, metric: rule.metric });
  }
  if (byId.has(rule.id)) {
    byId.set(rule.id, rule);
    updated += 1;
  } else {
    byId.set(rule.id, rule);
    added += 1;
  }
}

const merged = {
  version: candidate.version || existing.version,
  rules: Array.from(byId.values()),
};

const mergedCheck = validateVideoRules(merged);
if (!mergedCheck.valid) {
  console.error('Merged rules failed schema validation:', mergedCheck.errors);
  process.exit(1);
}

console.log(`Validated merged rules: total=${merged.rules.length} (added=${added}, updated=${updated})`);
if (conflicts.length > 0) {
  console.warn('Potential metric threshold conflicts (review conflictFlag):', conflicts);
}

if (!dryRun) {
  fs.writeFileSync(targetPath, JSON.stringify(merged, null, 2) + '\n', 'utf8');
  console.log(`Updated ${targetPath}`);
} else {
  console.log('Dry run only — no files written.');
}
