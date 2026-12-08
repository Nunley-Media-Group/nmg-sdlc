#!/usr/bin/env node
/**
 * Prints the setup script for a Claude Code cloud environment from the project's steering (#748). The commands come
 * only from `steering/manifest.json`: `cloud.setup` (run once when the environment is built), falling back to
 * `worktree.setup`, and `cloud.session` (run at the start of each session). Nothing language-specific is added, and
 * the script holds no secret or environment value: a command names only the environment keys it passes through.
 *
 * Usage: node scripts/sdlc-cloud-setup.mjs [--project <dir>]
 */
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { readManifestOptions } from '../src/sdlc-steering-runtime.mjs';
import { isCliEntry } from './plugin-controller-path.mjs';

/** One shell word for `value`: bare when it holds only safe characters, otherwise single-quoted. */
export function shellWord(value) {
  const text = String(value);
  return /^[A-Za-z0-9_@%+=:,./-]+$/.test(text) ? text : `'${text.replaceAll("'", `'\\''`)}'`;
}

/** The shell line for a steering command, run from the repository root (or its `cwd` under it) in a subshell. */
export function commandLine({ program, args = [], cwd }) {
  const words = [program, ...args].map(shellWord).join(' ');
  return cwd && cwd !== '.' ? `(cd ${shellWord(cwd)} && ${words})` : words;
}

/** `{ setup, session }` script text for the project at `projectRoot`, from its steering. */
export function cloudSetup(projectRoot) {
  const options = readManifestOptions(projectRoot);
  const setup = options.cloud?.setup?.length ? [...options.cloud.setup] : options.worktree?.setup ? [options.worktree.setup] : [];
  const session = [...(options.cloud?.session ?? [])];
  const script = (commands, note) => [
    '#!/bin/bash',
    `# ${note}`,
    'set -euo pipefail',
    'cd "$(git rev-parse --show-toplevel 2>/dev/null || pwd)"',
    ...commands.map(commandLine),
    '',
  ].join('\n');
  return {
    setup: setup.length ? script(setup, 'nmg-sdlc cloud setup: paste into the cloud environment\'s setup script (Project settings).') : null,
    session: session.length ? script(session, 'nmg-sdlc per-session commands: run at the start of each cloud session, not in the setup script.') : null,
  };
}

export function runCli(argv, { stdout = process.stdout, stderr = process.stderr } = {}) {
  let values;
  try {
    ({ values } = parseArgs({ args: argv, options: { project: { type: 'string', default: '.' } }, strict: true }));
  } catch {
    stderr.write('Usage: node scripts/sdlc-cloud-setup.mjs [--project <dir>]\n');
    return 2;
  }
  let result;
  try {
    result = cloudSetup(resolve(values.project));
  } catch (error) {
    stderr.write(`${JSON.stringify({ ok: false, reasonCode: error?.reasonCode ?? 'steering_manifest_invalid', message: String(error?.message ?? error) })}\n`);
    return 1;
  }
  // Repository hooks do not run in cloud sessions, so per-session commands are printed for a thread to run first.
  stdout.write(result.setup ?? '# steering declares no setup command (cloud.setup or worktree.setup)\n');
  if (result.session) stdout.write(`\n${result.session}`);
  return 0;
}

if (isCliEntry(import.meta.url)) process.exitCode = runCli(process.argv.slice(2));
