#!/usr/bin/env node

/**
 * Skill inventory baseline freshness.
 *
 * Regenerates the skill inventory from the current tree and compares it with the
 * committed `scripts/skill-inventory.baseline.json`, ignoring `generated_at`.
 * `skill-inventory-audit.mjs --check` only catches baseline items missing from the
 * tree; this check also catches new or changed items the baseline does not record.
 *
 * Exit codes: 0 — baseline matches; 1 — baseline is stale; 2 — argument or I/O error.
 */

import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { isCliEntry } from './plugin-controller-path.mjs';
import { scan } from './skill-inventory-audit.mjs';

const DEFAULT_BASELINE = 'scripts/skill-inventory.baseline.json';
const REPO_ROOT_DEFAULT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MAX_DIFF_LINES = 80;

function normalizedLines(inventory) {
  return JSON.stringify({ ...inventory, generated_at: '<normalized>' }, null, 2).split('\n');
}

/**
 * Compares a fresh inventory with the committed one, ignoring `generated_at`.
 * Returns `{ fresh: true }` or `{ fresh: false, diff }`, where `diff` lists the
 * differing lines as `- committed` / `+ fresh` pairs, at most 80 lines.
 */
export function compareBaseline(freshInventory, committedInventory) {
  const fresh = normalizedLines(freshInventory);
  const committed = normalizedLines(committedInventory);
  const diff = [];
  for (let i = 0; i < Math.max(fresh.length, committed.length) && diff.length < MAX_DIFF_LINES; i += 1) {
    if (fresh[i] === committed[i]) continue;
    if (committed[i] !== undefined) diff.push(`- ${committed[i]}`);
    if (fresh[i] !== undefined) diff.push(`+ ${fresh[i]}`);
  }
  return diff.length === 0 ? { fresh: true } : { fresh: false, diff: diff.slice(0, MAX_DIFF_LINES) };
}

export function runFreshnessCheck(repoRoot, baselinePath) {
  const committed = JSON.parse(fs.readFileSync(baselinePath, 'utf8'));
  const result = compareBaseline(scan(repoRoot), committed);
  if (result.fresh) {
    console.log('Baseline matches fresh scan — no drift.');
    return 0;
  }
  console.error('::error::Committed baseline differs from a fresh scan of this tree.');
  console.error('This change edited skill or reference text and needs a committed baseline refresh,');
  console.error('or a prior merge rotted the baseline and it needs rebaselining.');
  console.error('Regenerate with: node scripts/skill-inventory-audit.mjs --baseline');
  console.error('');
  console.error(`Diff (first ${MAX_DIFF_LINES} lines):`);
  for (const line of result.diff) console.error(line);
  return 1;
}

export function main(argv) {
  let values;
  try {
    ({ values } = parseArgs({
      args: argv,
      options: { baseline: { type: 'string' }, 'repo-root': { type: 'string' } },
      strict: true,
    }));
  } catch (err) {
    console.error(`Argument error: ${err.message}`);
    return 2;
  }
  const repoRoot = values['repo-root'] ? path.resolve(values['repo-root']) : REPO_ROOT_DEFAULT;
  const baselinePath = values.baseline ? path.resolve(values.baseline) : path.join(repoRoot, DEFAULT_BASELINE);
  try {
    return runFreshnessCheck(repoRoot, baselinePath);
  } catch (err) {
    console.error(err.message);
    return 2;
  }
}

if (isCliEntry(import.meta.url)) process.exit(main(process.argv.slice(2)));
