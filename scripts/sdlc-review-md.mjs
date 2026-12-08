#!/usr/bin/env node
/**
 * Offers a root `REVIEW.md` (#752): the review-only rules Claude Code's `/code-review` and GitHub Code Review read, and
 * that the verify stage's `correctness` lens follows. The template is generic (no language or framework), and an
 * existing `REVIEW.md` is the project's own: `ensure` never overwrites or edits it.
 *
 * Usage: node scripts/sdlc-review-md.mjs detect|ensure [--root <dir>]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { isCliEntry } from './plugin-controller-path.mjs';

export const REVIEW_MD = 'REVIEW.md';
export const TEMPLATE_PATH = fileURLToPath(new URL('../references/review-md-template.md', import.meta.url));

/** `{ path, status }`: `present` when the root holds a `REVIEW.md` (any file or link there counts), else `absent`. */
export function detectReviewMd(root) {
  const target = path.join(root, REVIEW_MD);
  let present = true;
  try { fs.lstatSync(target); } catch (error) { if (error?.code === 'ENOENT') present = false; else throw error; }
  return { path: REVIEW_MD, status: present ? 'present' : 'absent' };
}

/** Writes the template to `<root>/REVIEW.md` when absent: `{ path, status: 'created' | 'present' }`. */
export function ensureReviewMd(root) {
  const template = fs.readFileSync(TEMPLATE_PATH, 'utf8');
  try {
    fs.writeFileSync(path.join(root, REVIEW_MD), template, { flag: 'wx' });
  } catch (error) {
    if (error?.code === 'EEXIST') return { path: REVIEW_MD, status: 'present' };
    throw error;
  }
  return { path: REVIEW_MD, status: 'created' };
}

export function runCli(argv, { stdout = process.stdout, stderr = process.stderr } = {}) {
  let values;
  let positionals;
  try {
    ({ values, positionals } = parseArgs({ args: argv, options: { root: { type: 'string', default: '.' } }, allowPositionals: true, strict: true }));
  } catch {
    positionals = [];
  }
  const [command] = positionals;
  if (positionals.length !== 1 || !['detect', 'ensure'].includes(command)) {
    stderr.write('Usage: node scripts/sdlc-review-md.mjs detect|ensure [--root <dir>]\n');
    return 2;
  }
  const root = path.resolve(values.root);
  try {
    const result = command === 'detect' ? detectReviewMd(root) : ensureReviewMd(root);
    stdout.write(`${JSON.stringify({ ok: true, ...result })}\n`);
    return 0;
  } catch (error) {
    stderr.write(`${JSON.stringify({ ok: false, reasonCode: 'review_md_unwritable', message: String(error?.message ?? error) })}\n`);
    return 1;
  }
}

if (isCliEntry(import.meta.url)) process.exitCode = runCli(process.argv.slice(2));
