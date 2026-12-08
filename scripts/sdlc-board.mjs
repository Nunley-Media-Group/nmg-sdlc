#!/usr/bin/env node

/**
 * The delivery board's data (#687), read without changing anything: each in-flight issue of this repository as a
 * delivery snapshot entry, with its record's last update, its controller's liveness and the live heavy-job slots whose
 * label names the issue, then the worktrees left by crashed or abandoned runs.
 * Usage: sdlc-board.mjs --json
 */

import fs from 'node:fs';
import { parseArgs } from 'node:util';
import { isCliEntry } from './plugin-controller-path.mjs';
import { deliverySnapshot } from '../src/execute-host.mjs';
import { collectParallelState } from './sdlc-status.mjs';
import { listInFlight, listMergeQueue } from './sdlc-shared-state.mjs';

/** The board outside a git repository, or when its state cannot be read at all. */
const EMPTY_BOARD = { schemaVersion: 1, issues: [], leftoverWorktrees: [] };

const attempt = (read, fallback) => {
  try { return read(); } catch { return fallback; }
};

const realOf = (target) => attempt(() => fs.realpathSync(target), target);

/** This repository's board: `{ schemaVersion: 1, issues, leftoverWorktrees }`. Each issue is a delivery snapshot entry
 * plus `heavySlots: [{ slot, label }]`, the alive holders whose label names `#N` as a whole token and whose project
 * root is null or the issue's worktree, and, when it has any, `heavyWaits: [{ position, label, waitingMs }]`, the
 * waiters matched the same way. A leftover worktree is `{ path, branch }`. */
export function sdlcBoard(cwd, { env = process.env } = {}) {
  const state = attempt(() => collectParallelState(cwd, { env }), null);
  if (state === null) return EMPTY_BOARD;
  const records = attempt(() => listInFlight(cwd), []);
  const queue = attempt(() => listMergeQueue(cwd), []);
  const snapshot = deliverySnapshot({ inFlight: records, queue: { schemaVersion: 1, entries: queue }, running: [], session: null });
  const holders = state.host.holders.filter((holder) => holder.alive);
  const issues = snapshot.map((entry) => {
    const worktree = records.find((record) => record.issue === entry.issue)?.worktree;
    const mine = (job) => job.label.split(/\s+/).includes(`#${entry.issue}`)
      && (job.projectRoot === null || (typeof worktree === 'string' && realOf(job.projectRoot) === realOf(worktree)));
    const heavySlots = holders.filter(mine).map((holder) => ({ slot: holder.slot, label: holder.label }));
    const heavyWaits = (state.host.waiters ?? []).filter(mine)
      .map((waiter) => ({ position: waiter.position, label: waiter.label, waitingMs: waiter.waitingMs }));
    return { ...entry, heavySlots, ...(heavyWaits.length ? { heavyWaits } : {}) };
  });
  const leftoverWorktrees = state.repository.leftoverWorktrees.map(({ path: location, branch }) => ({ path: location, branch }));
  return { schemaVersion: 1, issues, leftoverWorktrees };
}

/** The command line (`--json`) over `sdlcBoard`: prints the board and returns the exit status, 2 for a usage error. */
export function runBoardCli(argv, { cwd = process.cwd(), stdout = process.stdout, stderr = process.stderr, env } = {}) {
  let values;
  try {
    ({ values } = parseArgs({ args: argv, options: { json: { type: 'boolean' } }, strict: true, allowPositionals: false }));
  } catch (error) {
    stderr.write(`${error.message}\n`);
    return 2;
  }
  if (values.json !== true) {
    stderr.write('Usage: sdlc-board.mjs --json\n');
    return 2;
  }
  stdout.write(`${JSON.stringify(sdlcBoard(cwd, env === undefined ? {} : { env }), null, 2)}\n`);
  return 0;
}

if (isCliEntry(import.meta.url)) process.exitCode = runBoardCli(process.argv.slice(2));
