#!/usr/bin/env node
/** Pre-merge check that the version moved past the base branch when shipped plugin files changed.
 *
 * Usage: node scripts/check-version-bump.mjs [--root <dir>] [--base <ref>]
 *
 * Registered as the `repository.version` validation (`preparedBy: "verify"`): the version is prepared at the head of
 * the merge queue, after implement, so only the gate runs it. `--base` defaults to the remote default branch
 * (`origin/HEAD`), or `origin/main` when that is not set. A change that touches only specs, CI, tests, docs or the
 * top-level Markdown files ships nothing and needs no bump. Otherwise `VERSION` must be above the base branch's
 * `VERSION`, or Claude Code does not pick the change up on update.
 *
 * Prints one JSON object. Exit status: 0 when the check passes, 1 when the version did not move, 2 for a usage error
 * or an unreadable base. */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { isCliEntry } from './plugin-controller-path.mjs';

/** Paths that ship nothing in the plugin, so a change to only these needs no version bump. */
export const UNSHIPPED_PATH = /^(specs\/|\.github\/|scripts\/__tests__\/|docs\/)|^(CHANGELOG|README|CONTRIBUTING|CLAUDE)\.md$/;

function git(root, args) {
  const result = spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  return result.status === 0 ? result.stdout : null;
}

/** The remote default branch, `origin/HEAD`'s target, or `origin/main` when the remote names none. */
export function defaultBase(root) {
  return git(root, ['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD'])?.trim() || 'origin/main';
}

function parseVersion(text) {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(String(text ?? '').trim());
  return match ? match.slice(1).map(Number) : null;
}

/** `{ ok, reasonCode, base, baseVersion, headVersion, shipped }` for the checkout at `root` against `base`. */
export function checkVersionBump(root, base = defaultBase(root)) {
  const baseVersion = parseVersion(git(root, ['show', `${base}:VERSION`]));
  const changed = git(root, ['diff', '--name-only', `${base}...HEAD`]);
  if (!baseVersion || changed === null) return { ok: false, reasonCode: 'version_base_unreadable', base };
  const shipped = changed.split('\n').filter((file) => file && !UNSHIPPED_PATH.test(file));
  let headText = null;
  try { headText = fs.readFileSync(path.join(root, 'VERSION'), 'utf8'); } catch { /* reported as unreadable below */ }
  const headVersion = parseVersion(headText);
  const report = { base, baseVersion: baseVersion.join('.'), headVersion: headVersion?.join('.') ?? null, shipped: shipped.slice(0, 20) };
  if (!shipped.length) return { ok: true, reasonCode: 'version_bump_not_needed', ...report };
  if (!headVersion) return { ok: false, reasonCode: 'version_head_unreadable', ...report };
  const order = baseVersion[0] - headVersion[0] || baseVersion[1] - headVersion[1] || baseVersion[2] - headVersion[2];
  return order < 0 ? { ok: true, reasonCode: 'version_bumped', ...report } : { ok: false, reasonCode: 'version_not_bumped', ...report };
}

/** Runs the check for `argv`, prints its JSON result and returns the exit status. */
export function main(argv = process.argv.slice(2), { print = (text) => process.stdout.write(text) } = {}) {
  const options = { root: process.cwd(), base: null };
  for (let index = 0; index < argv.length; index += 2) {
    const key = { '--root': 'root', '--base': 'base' }[argv[index]];
    const value = argv[index + 1];
    if (!key || !value || value.startsWith('-')) {
      print(`${JSON.stringify({ ok: false, reasonCode: 'version_check_usage', usage: 'node scripts/check-version-bump.mjs [--root <dir>] [--base <ref>]' })}\n`);
      return 2;
    }
    options[key] = value;
  }
  const root = path.resolve(options.root);
  const result = checkVersionBump(root, options.base ?? defaultBase(root));
  print(`${JSON.stringify(result, null, 2)}\n`);
  if (result.ok) return 0;
  return result.reasonCode === 'version_not_bumped' || result.reasonCode === 'version_head_unreadable' ? 1 : 2;
}

if (isCliEntry(import.meta.url)) process.exitCode = main();
