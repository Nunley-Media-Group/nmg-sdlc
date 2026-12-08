// #762: the heavy-job pool is a weighted capacity with a fair queue, the coverage slot is opt-in, and no test writes
// the machine's real ~/.nmg-sdlc.
import { afterEach, describe, expect, it } from '@jest/globals';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  HEAVY_OVERRUN_MS, HOST_STATE_ENV, acquireHeavySlot, heavyGrantOrder, heavyJobCost, heavyPoolConfig, heavyPoolHolders, heavyPoolWaiters,
} from '../../src/heavy-pool.mjs';
import { validateTestCoverageConfig } from '../../src/test-coverage.mjs';
import { boardLines } from '../../src/execute-host.mjs';

const roots = [];
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });

/** A private host state directory with `config` as its config.json. */
function host(config) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'nmg-762-host-')));
  roots.push(dir);
  if (config) fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify(config));
  return { dir, env: { [HOST_STATE_ENV]: dir } };
}
const setConfig = (h, config) => fs.writeFileSync(path.join(h.dir, 'config.json'), JSON.stringify(config));
const tick = (ms = 5) => new Promise((done) => { setTimeout(done, ms); });
function deadPid() {
  return Number(spawnSync(process.execPath, ['-e', 'process.stdout.write(String(process.pid))'], { encoding: 'utf8' }).stdout);
}
/** Acquires in this process with a short poll, recording the order in which jobs were granted. */
function job(h, granted, name, options = {}) {
  return acquireHeavySlot({ label: name, env: h.env, pollMs: 10, ...options }).then((held) => { granted.push(name); return held; });
}

describe('@SCN001 weighted capacity', () => {
  it('defaults the capacity to the CPU count and an undeclared job to half of it', () => {
    expect(heavyPoolConfig(host().env, { cpuCount: () => 8 })).toEqual({ capacity: 8, defaultCost: 4 });
    expect(heavyPoolConfig(host().env, { cpuCount: () => 1 })).toEqual({ capacity: 1, defaultCost: 1 });
    expect(heavyPoolConfig(host().env, { cpuCount: () => 5 })).toEqual({ capacity: 5, defaultCost: 3 });
  });

  it('reads heavyJobCapacity and heavyJobDefaultCost, keeps a legacy heavyJobSlots as capacity N at cost 1, and caps the default', () => {
    expect(heavyPoolConfig(host({ heavyJobCapacity: 16 }).env)).toEqual({ capacity: 16, defaultCost: 8 });
    expect(heavyPoolConfig(host({ heavyJobCapacity: 16, heavyJobDefaultCost: 3 }).env)).toEqual({ capacity: 16, defaultCost: 3 });
    expect(heavyPoolConfig(host({ heavyJobSlots: 2 }).env)).toEqual({ capacity: 2, defaultCost: 1 });
    expect(heavyPoolConfig(host({ heavyJobSlots: 2, heavyJobCapacity: 10 }).env)).toEqual({ capacity: 10, defaultCost: 5 });
    expect(heavyPoolConfig(host({ heavyJobCapacity: 4, heavyJobDefaultCost: 9 }).env)).toEqual({ capacity: 4, defaultCost: 4 });
    for (const invalid of [0, -1, 1.5, '4', null, true]) {
      expect(heavyPoolConfig(host({ heavyJobCapacity: invalid }).env, { cpuCount: () => 6 })).toEqual({ capacity: 6, defaultCost: 3 });
    }
  });

  it('charges a declared cost, the default for none, and the whole capacity for more than it', () => {
    const config = { capacity: 8, defaultCost: 4 };
    expect([heavyJobCost(3, config), heavyJobCost(null, config), heavyJobCost(0, config), heavyJobCost(20, config)]).toEqual([3, 4, 4, 8]);
  });

  it('runs jobs side by side while their costs fit, and makes the next one wait', async () => {
    const h = host({ heavyJobCapacity: 4 });
    const a = await acquireHeavySlot({ label: 'a', cost: 2, env: h.env, sleep: async () => { throw new Error('should not wait'); } });
    const b = await acquireHeavySlot({ label: 'b', cost: 2, env: h.env, sleep: async () => { throw new Error('should not wait'); } });
    expect([a.cost, b.cost, a.capacity]).toEqual([2, 2, 4]);
    const granted = [];
    const c = job(h, granted, 'c', { cost: 1 });
    await tick(50);
    expect(granted).toEqual([]);
    a.release();
    expect((await c).waitedMs).toBeGreaterThan(0);
    b.release();
    (await c).release();
  });

  it('runs a job that costs more than the capacity alone', async () => {
    const h = host({ heavyJobCapacity: 2 });
    const small = await acquireHeavySlot({ label: 'small', cost: 1, env: h.env });
    const granted = [];
    const big = job(h, granted, 'big', { cost: 50 });
    await tick(50);
    expect(granted).toEqual([]);
    small.release();
    const held = await big;
    expect([held.cost, held.capacity]).toEqual([2, 2]);
    held.release();
  });
});

describe('@SCN002 fair queue', () => {
  const ticket = (id, project, enqueuedAt) => ({ id, project, enqueuedAt });

  it('alternates projects and keeps each project first in, first out', () => {
    const order = heavyGrantOrder([ticket('a1', 'A', 1), ticket('a2', 'A', 2), ticket('a3', 'A', 3), ticket('b1', 'B', 4), ticket('c1', 'C', 5), ticket('b2', 'B', 6)]);
    expect(order.map(({ id }) => id)).toEqual(['a1', 'b1', 'c1', 'a2', 'b2', 'a3']);
  });

  it('puts the project served least recently first', () => {
    const tickets = [ticket('a1', 'A', 1), ticket('b1', 'B', 2)];
    expect(heavyGrantOrder(tickets, { A: 100, B: 50 }).map(({ id }) => id)).toEqual(['b1', 'a1']);
    expect(heavyGrantOrder(tickets, { B: 50 }).map(({ id }) => id)).toEqual(['a1', 'b1']);
  });

  it('serves a project that queued one job between the jobs of a project that queued many', async () => {
    const h = host({ heavyJobCapacity: 1 });
    const blocker = await acquireHeavySlot({ label: 'blocker', env: h.env, project: 'Z' });
    const granted = [];
    const waits = [];
    for (const [name, project] of [['a1', 'A'], ['a2', 'A'], ['a3', 'A'], ['b1', 'B']]) {
      waits.push(job(h, granted, name, { project }).then(async (held) => { await tick(15); held.release(); }));
      await tick(3);
    }
    expect(heavyPoolWaiters({ env: h.env }).map(({ label, position }) => [position, label])).toEqual([[1, 'a1'], [2, 'b1'], [3, 'a2'], [4, 'a3']]);
    blocker.release();
    await Promise.all(waits);
    expect(granted).toEqual(['a1', 'b1', 'a2', 'a3']);
  });

  it('never lets smaller jobs pass a large job that is waiting for capacity', async () => {
    const h = host({ heavyJobCapacity: 4 });
    const running = await acquireHeavySlot({ label: 'running', cost: 2, env: h.env, project: 'A' });
    const granted = [];
    const big = job(h, granted, 'big', { cost: 4, project: 'B' });
    await tick(5);
    const small = job(h, granted, 'small', { cost: 1, project: 'C' });
    await tick(80);
    // Two units are free and the small job would fit, but the large job is ahead of it.
    expect(granted).toEqual([]);
    running.release();
    const heldBig = await big;
    await tick(40);
    expect(granted).toEqual(['big']);
    heldBig.release();
    (await small).release();
    expect(granted).toEqual(['big', 'small']);
  });

  it('skips the ticket of a waiter whose process died and removes it', async () => {
    const h = host({ heavyJobCapacity: 1 });
    const queue = path.join(h.dir, 'heavy-queue');
    fs.mkdirSync(queue, { recursive: true });
    const dead = path.join(queue, 'ticket-dead.json');
    fs.writeFileSync(dead, JSON.stringify({ schemaVersion: 1, id: 'dead', pid: deadPid(), label: 'crashed waiter', projectRoot: null, project: 'A', cost: 1, enqueuedAt: 1 }));
    expect(heavyPoolWaiters({ env: h.env })).toEqual([]);
    const held = await acquireHeavySlot({ label: 'next', env: h.env, project: 'A', sleep: async () => { throw new Error('should not wait'); } });
    expect(fs.existsSync(dead)).toBe(false);
    held.release();
  });

  it('removes its ticket when the wait is cancelled', async () => {
    const h = host({ heavyJobCapacity: 1 });
    const held = await acquireHeavySlot({ label: 'held', env: h.env });
    const controller = new AbortController();
    await expect(acquireHeavySlot({ label: 'waiting', env: h.env, signal: controller.signal, sleep: async () => controller.abort() }))
      .rejects.toMatchObject({ reasonCode: 'cancelled' });
    expect(fs.readdirSync(path.join(h.dir, 'heavy-queue')).filter((name) => name.startsWith('ticket-'))).toEqual([]);
    held.release();
  });

  it('groups the worktrees of one repository into one project by git common directory', async () => {
    const repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'nmg-762-repo-')));
    roots.push(repo);
    const git = (...args) => spawnSync('git', args, { cwd: repo, encoding: 'utf8' });
    git('init', '-q', '-b', 'main');
    git('-c', 'user.email=t@example.com', '-c', 'user.name=T', 'commit', '-q', '--allow-empty', '-m', 'base');
    const tree = path.join(repo, 'wt');
    git('worktree', 'add', '-q', tree, '-b', 'work');
    const h = host({ heavyJobCapacity: 1 });
    const blocker = await acquireHeavySlot({ label: 'blocker', env: h.env, project: 'other' });
    const first = acquireHeavySlot({ label: 'one', projectRoot: repo, env: h.env, pollMs: 10 });
    const second = acquireHeavySlot({ label: 'two', projectRoot: tree, env: h.env, pollMs: 10 });
    await tick(30);
    expect(heavyPoolWaiters({ env: h.env }).map(({ project }) => project)).toEqual([path.join(repo, '.git'), path.join(repo, '.git')]);
    blocker.release();
    (await first).release();
    (await second).release();
  });
});

describe('@SCN003 configuration, holders and overruns', () => {
  it('lets a waiter see a capacity change on its next poll', async () => {
    const h = host({ heavyJobCapacity: 1 });
    const held = await acquireHeavySlot({ label: 'held', env: h.env });
    let polls = 0;
    const waiter = await acquireHeavySlot({ label: 'waiter', env: h.env, sleep: async () => { polls += 1; if (polls === 2) setConfig(h, { heavyJobCapacity: 2 }); } });
    expect([waiter.capacity, waiter.slot]).toEqual([2, 2]);
    held.release();
    waiter.release();
  });

  it('reports a holder past the overrun time and never takes its capacity away', async () => {
    const h = host({ heavyJobCapacity: 1 });
    const started = Date.now() - HEAVY_OVERRUN_MS - 1_000;
    const held = await acquireHeavySlot({ label: 'long suite', env: h.env, now: () => started });
    expect(heavyPoolHolders({ env: h.env })).toMatchObject([{ label: 'long suite', alive: true, overrun: true, cost: 1 }]);
    const controller = new AbortController();
    let polls = 0;
    await expect(acquireHeavySlot({ label: 'waiter', env: h.env, signal: controller.signal, sleep: async () => { polls += 1; if (polls === 3) controller.abort(); } }))
      .rejects.toMatchObject({ reasonCode: 'cancelled' });
    expect(heavyPoolHolders({ env: h.env })).toMatchObject([{ label: 'long suite', alive: true }]);
    held.release();
  });

  it('counts a live lock left by an earlier plugin version at the default cost', async () => {
    const h = host({ heavyJobCapacity: 4, heavyJobDefaultCost: 3 });
    fs.mkdirSync(path.join(h.dir, 'heavy-jobs'), { recursive: true });
    fs.writeFileSync(path.join(h.dir, 'heavy-jobs', 'slot-1.lock'), JSON.stringify({ schemaVersion: 1, pid: process.pid, label: 'old version', projectRoot: null, startedAt: Date.now() }));
    const controller = new AbortController();
    await expect(acquireHeavySlot({ label: 'needs two', cost: 2, env: h.env, signal: controller.signal, sleep: async () => controller.abort() }))
      .rejects.toMatchObject({ reasonCode: 'cancelled' });
    const fits = await acquireHeavySlot({ label: 'needs one', cost: 1, env: h.env });
    expect(fits.slot).toBe(2);
    fits.release();
  });
});

describe('@SCN004 opt-in heavy marks', () => {
  const base = { version: 1, suite: { program: 'npm', args: ['test'] }, coverage: { program: 'npm', args: ['run', 'cov'] } };

  it('accepts a coverage command marked heavy with true or a positive cost, and keeps an unmarked one unmarked', () => {
    expect(validateTestCoverageConfig(base).coverage).toEqual({ program: 'npm', args: ['run', 'cov'] });
    expect(validateTestCoverageConfig({ ...base, coverage: { ...base.coverage, heavy: true } }).coverage.heavy).toBe(true);
    expect(validateTestCoverageConfig({ ...base, coverage: { ...base.coverage, heavy: 6 } }).coverage.heavy).toBe(6);
    for (const invalid of [false, 0, 1.5, '2']) {
      expect(() => validateTestCoverageConfig({ ...base, coverage: { ...base.coverage, heavy: invalid } })).toThrow(/coverage\.heavy/);
    }
    expect(() => validateTestCoverageConfig({ ...base, suite: { ...base.suite, heavy: true } })).toThrow(/suite\.heavy/);
  });
});

describe('@SCN005 waiters on the board and test isolation', () => {
  it('shows a heavy-job wait on the issue row', () => {
    const now = 1_000_000;
    expect(boardLines({ issues: [{ issue: 9, stage: 'verify', queuePosition: null, updatedAt: now - 5_000, controllerAlive: true,
      heavySlots: [], heavyWaits: [{ position: 2, label: 'coverage (#9)', waitingMs: 65_000 }] }], leftoverWorktrees: [] }, now))
      .toEqual(['#9 verify · not queued · updated 5s ago · controller running · waiting for heavy job 2 (coverage (#9), 1m 05s)']);
  });

  it('runs every test with a throwaway host state directory, never the real ~/.nmg-sdlc', () => {
    const dir = process.env[HOST_STATE_ENV];
    expect(typeof dir).toBe('string');
    expect(path.resolve(dir).startsWith(path.join(os.homedir(), '.nmg-sdlc'))).toBe(false);
  });
});
