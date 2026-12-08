#!/usr/bin/env node

/** The host-wide heavy-job pool from the command line: `list` prints the capacity, holders and waiters, and
 * `run -- <command>` holds capacity while a worker-run command that steering marks as heavy runs. */
import { spawn } from 'node:child_process';
import { acquireHeavySlot, heavyPoolConfig, heavyPoolHolders, heavyPoolWaiters } from '../src/heavy-pool.mjs';
import { isCliEntry } from './plugin-controller-path.mjs';

const USAGE = 'Usage: node scripts/sdlc-heavy-pool.mjs list | run [--label TEXT] [--cost N] -- <program> [args...]';

export function parseHeavyPoolCli(argv) {
  const [sub, ...rest] = argv;
  if (sub === 'list' && rest.length === 0) return { action: 'list' };
  if (sub !== 'run') throw new Error(USAGE);
  let label = null;
  let cost = null;
  let index = 0;
  for (;;) {
    if (rest[index] === '--label' && rest[index + 1] !== undefined && label === null) { label = rest[index + 1]; index += 2; continue; }
    if (rest[index] === '--cost' && /^[1-9]\d*$/.test(rest[index + 1] ?? '') && cost === null) { cost = Number(rest[index + 1]); index += 2; continue; }
    break;
  }
  if (rest[index] !== '--' || rest.length <= index + 1 || (cost !== null && !Number.isSafeInteger(cost))) throw new Error(USAGE);
  const [program, ...args] = rest.slice(index + 1);
  return { action: 'run', label: label ?? [program, ...args].join(' ').slice(0, 200), ...(cost !== null ? { cost } : {}), program, args };
}

/** What `list` prints: `{ capacity, defaultCost, used, holders: [{ slot, pid, label, projectRoot, startedAt, alive, cost,
 * overrun }], waiters: [{ position, pid, label, projectRoot, project, cost, enqueuedAt, waitingMs }] }`. */
export function heavyPoolList(options = {}) {
  const config = heavyPoolConfig(options.env);
  const holders = heavyPoolHolders({ ...options, config });
  const used = holders.filter((holder) => holder.alive).reduce((total, holder) => total + holder.cost, 0);
  return { ...config, used, holders, waiters: heavyPoolWaiters({ ...options, config }) };
}

/** Runs one command while holding a heavy-job slot. Resolves to its exit status; the wait is written to stderr. */
export async function runHeavy({ label, cost = null, program, args, cwd = process.cwd(), env = process.env, stderr = process.stderr,
  spawnCommand = spawn, signal, ...pool } = {}) {
  const held = await acquireHeavySlot({ label, projectRoot: cwd, cost, env, signal, ...pool });
  stderr.write(`NMG_SDLC_HEAVY_SLOT: ${JSON.stringify({ slot: held.slot, cost: held.cost, capacity: held.capacity, waitedMs: held.waitedMs, label })}\n`);
  try {
    return await new Promise((resolve) => {
      let child;
      try { child = spawnCommand(program, args, { cwd, env, shell: false, stdio: 'inherit' }); } catch { return resolve(127); }
      child.once('error', () => resolve(127));
      child.once('close', (code, childSignal) => resolve(typeof code === 'number' ? code : childSignal ? 1 : 0));
    });
  } finally {
    held.release();
  }
}

async function main(argv = process.argv.slice(2)) {
  let options;
  try { options = parseHeavyPoolCli(argv); } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 2;
    return;
  }
  if (options.action === 'list') {
    process.stdout.write(`${JSON.stringify(heavyPoolList(), null, 2)}\n`);
    return;
  }
  const controller = new AbortController();
  const cancel = () => controller.abort();
  process.once('SIGINT', cancel);
  process.once('SIGTERM', cancel);
  try {
    process.exitCode = await runHeavy({ ...options, signal: controller.signal });
  } catch (error) {
    process.stderr.write(`${error.reasonCode ?? error.message}\n`);
    process.exitCode = controller.signal.aborted ? 130 : 1;
  }
}

if (isCliEntry(import.meta.url)) main();
