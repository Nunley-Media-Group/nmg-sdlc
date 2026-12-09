#!/usr/bin/env node

/**
 * The delivery board's data (#687, #816 AC5), read without changing anything: each delivery's run record with its stage,
 * last result and whether its controller is running, the merge lock holder, and the live heavy-job slots whose label
 * names the issue.
 * Usage: sdlc-board.mjs --json
 */
import { parseArgs } from 'node:util';
import { isCliEntry } from './plugin-controller-path.mjs';
import { collectStatus } from './sdlc-status.mjs';
import { heavyPoolHolders, heavyPoolWaiters } from '../src/heavy-pool.mjs';

const EMPTY_BOARD = { schemaVersion: 2, issues: [], mergeLock: null };

export function sdlcBoard(cwd, { env = process.env } = {}) {
  let status;
  try { status = collectStatus(cwd); } catch { return EMPTY_BOARD; }
  let holders = [];
  let waiters = [];
  try { holders = heavyPoolHolders({ env }).filter((holder) => holder.alive !== false); } catch { /* no pool */ }
  try { waiters = heavyPoolWaiters({ env }); } catch { /* no pool */ }
  const names = (issue) => (job) => job.issue === issue || new RegExp(`(^|[^\\d])#${issue}(?!\\d)`).test(String(job.label ?? ''));
  const issues = status.runs.filter((run) => run.stage !== 'merged').map((run) => {
    const heavyWaits = waiters.filter(names(run.issue)).map((waiter) => ({ position: waiter.position, label: waiter.label, waitingMs: waiter.waitingMs }));
    return { ...run, heavySlots: holders.filter(names(run.issue)).map((holder) => ({ slot: holder.slot, label: holder.label })),
      ...(heavyWaits.length ? { heavyWaits } : {}) };
  });
  return { schemaVersion: 2, issues, mergeLock: status.mergeLock };
}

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
