import { afterAll, afterEach, describe, expect, it } from '@jest/globals';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { Controller, foreignWork, implementProblems, parseArgs, readRun, runIssue, stopLine, stopReport } from '../sdlc-execute.mjs';
import { acquire, currentHolder, release, tryAcquire } from '../../src/sdlc-merge-lock.mjs';
import { pluginDigest, snapshotUsable, takeSnapshot } from '../../src/sdlc-plugin-snapshot.mjs';
import { workerArgs, workerPermissionMode } from '../../src/sdlc-claude-worker.mjs';
import { collectStatus } from '../sdlc-status.mjs';

const host = fs.mkdtempSync(path.join(os.tmpdir(), 'nmg-headless-host-'));
const previousHost = process.env.NMG_SDLC_HOST_STATE_DIR;
process.env.NMG_SDLC_HOST_STATE_DIR = host;
afterAll(() => {
  if (previousHost === undefined) delete process.env.NMG_SDLC_HOST_STATE_DIR; else process.env.NMG_SDLC_HOST_STATE_DIR = previousHost;
  fs.rmSync(host, { recursive: true, force: true });
});
const roots = [];
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });

const git = (cwd, ...args) => {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`git ${args.join(' ')}: ${result.stderr}`);
  return result.stdout.trim();
};
function repo() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'nmg-headless-')));
  roots.push(root);
  git(root, 'init', '-q', '-b', 'main');
  git(root, 'config', 'user.email', 't@example.com');
  git(root, 'config', 'user.name', 't');
  fs.writeFileSync(path.join(root, 'README.md'), 'x\n');
  fs.writeFileSync(path.join(root, '.gitignore'), '.nmg-sdlc/\n');
  git(root, 'add', '-A');
  git(root, 'commit', '-qm', 'base');
  return root;
}
const write = (root, name, text) => { fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true }); fs.writeFileSync(path.join(root, name), text); };

describe('@SCN001 one controller per issue, started from a command line (#816 AC1, #823 AC4)', () => {
  it('parses issues and the standalone entry points', () => {
    expect(parseArgs(['#12', '13'])).toMatchObject({ issues: [12, 13], from: null, until: null });
    expect(parseArgs(['#12', '--from', 'deliver'])).toMatchObject({ from: 'deliver' });
    expect(parseArgs(['#12', '--until', 'review'])).toMatchObject({ until: 'review' });
    expect(() => parseArgs([])).toThrow(/usage/);
    expect(() => parseArgs(['#1', '#2', '--from', 'review'])).toThrow(/usage/);
    expect(() => parseArgs(['#1', '--supervise'])).toThrow(/unknown argument/);
  });

  it('runs workers headless with a named session, resumed for repairs (#818 AC3)', () => {
    const id = '11111111-2222-3333-4444-555555555555';
    expect(workerArgs({ sessionId: id, permissionMode: 'auto', model: 'sonnet', effort: 'high', systemPrompt: 'S', prompt: 'P' }))
      .toEqual(['-p', '--session-id', id, '--output-format', 'json', '--permission-mode', 'auto', '--model', 'sonnet', '--effort', 'high', '--append-system-prompt', 'S', 'P']);
    expect(workerArgs({ sessionId: id, resume: true, permissionMode: 'auto', systemPrompt: 'S', prompt: 'fix' }))
      .toEqual(['-p', '--resume', id, '--output-format', 'json', '--permission-mode', 'auto', 'fix']);
    expect(workerPermissionMode({ NMG_SDLC_WORKER_PERMISSION_MODE: 'bypassPermissions' })).toBe('bypassPermissions');
    expect(workerPermissionMode({ NMG_SDLC_WORKER_PERMISSION_MODE: 'nope' })).toBe('auto');
  });
});

describe('@SCN002 a stop writes one report with the resume command (#816 AC2)', () => {
  it('names the issue, stage, reason, evidence and command', () => {
    const report = stopReport(7, Object.assign(new Error('Checks failed'), { stage: 'deliver', reasonCode: 'checks_failed', evidence: 'https://x/pull/1' }));
    expect(report).toMatchObject({ issue: 7, stage: 'deliver', reasonCode: 'checks_failed', evidence: 'https://x/pull/1', resume: 'node scripts/sdlc-execute.mjs #7' });
    expect(stopLine(report)).toBe('#7 stopped at deliver: checks_failed: Checks failed Evidence: https://x/pull/1. Resume: node scripts/sdlc-execute.mjs #7');
  });

  it('stops with a report when the repository is not on GitHub, and status shows it', async () => {
    const root = repo();
    const lines = [];
    const code = await runIssue(9, { root, env: { ...process.env, NMG_SDLC_NO_SNAPSHOT: '1' }, log: (line) => lines.push(line) });
    expect(code).toBe(1);
    expect(lines.at(-1)).toMatch(/^#9 stopped at start: github_unreadable: origin is not a GitHub repository/);
    expect(readRun(root, 9).stop).toMatchObject({ reasonCode: 'github_unreadable' });
    expect(collectStatus(root)).toMatchObject({ runs: [expect.objectContaining({ issue: 9, running: false })], nextAction: { command: '/sdlc-execute #9' } });
  });
});

describe('@SCN003 implement proves its own work (#818 AC1, #808 AC2)', () => {
  const rows = [{ id: 'AC1', kind: 'acceptance' }, { id: 'DP0', kind: 'design-path' }];
  function handoff(root, value) { write(root, '.nmg-sdlc/handoffs/4-implement.json', JSON.stringify(value)); }
  function gate(root, head, ceiling = null) { write(root, '.nmg-sdlc/verification/4.json', JSON.stringify({ ceiling, identity: { headSha: head }, results: [] })); }

  it('refuses a blank row, a dirty tree and a missing gate record, and accepts a complete handoff', () => {
    const root = repo();
    const head = git(root, 'rev-parse', 'HEAD');
    const run = (command, args, options) => spawnSync(command, args, { encoding: 'utf8', ...options });
    handoff(root, { issue: 4, step: 'implement', status: 'passed', checklist: [{ row: 'AC1', file: 'a.mjs:1' }] });
    write(root, 'stray.txt', 'x');
    const problems = implementProblems({ cwd: root, issue: 4, rows, head, run });
    expect(problems.join('\n')).toMatch(/implement_checklist_incomplete: answer rows AC1, DP0/);
    expect(problems.join('\n')).toMatch(/uncommitted changes: stray.txt/);
    expect(problems.join('\n')).toMatch(/run the selected tests at the head you hand off/);
    fs.rmSync(path.join(root, 'stray.txt'));
    handoff(root, { issue: 4, step: 'implement', status: 'passed', checklist: [{ row: 'AC1', file: 'a.mjs:1', test: 't.test.mjs' }, { row: 'DP0', notApplicable: 'no paths' }] });
    gate(root, head, 'Fail');
    expect(implementProblems({ cwd: root, issue: 4, rows, head, run })).toEqual([expect.stringMatching(/the selected tests fail at/)]);
    gate(root, head);
    expect(implementProblems({ cwd: root, issue: 4, rows, head, run })).toEqual([]);
  });
});

describe('@SCN004 the merge lock is held only while merging (#821 AC5)', () => {
  it('is taken, refused to a live holder, released, and taken over from a dead holder', async () => {
    const root = repo();
    expect(tryAcquire(root, 'merge', { issue: 1 }).acquired).toBe(true);
    expect(tryAcquire(root, 'merge', { issue: 2 }, { pid: process.pid + 100000, alive: () => true }).acquired).toBe(false);
    expect(currentHolder(root, 'merge')).toMatchObject({ issue: 1, pid: process.pid });
    release(root, 'merge');
    expect(currentHolder(root, 'merge')).toBeNull();
    expect(tryAcquire(root, 'merge', { issue: 3 }, { pid: 999999, alive: () => true, startToken: () => 'a' }).acquired).toBe(true);
    const taken = await acquire(root, 'merge', { issue: 4 }, { alive: (pid) => pid === process.pid, pollMs: 1 });
    expect(taken.holder).toMatchObject({ issue: 4, takenFrom: 999999 });
    release(root, 'merge');
  });
});

describe('@SCN005 a branch holding another open issue\'s work is refused (#813, #821 AC4)', () => {
  it('finds commits shared with another open issue branch', () => {
    const origin = repo();
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'nmg-headless-clone-')));
    roots.push(root);
    git(root, 'clone', '-q', origin, '.');
    git(root, 'config', 'user.email', 't@example.com');
    git(root, 'config', 'user.name', 't');
    git(root, 'checkout', '-qb', '5-parent');
    write(root, 'p.txt', 'p');
    git(root, 'add', '-A'); git(root, 'commit', '-qm', 'parent');
    git(root, 'push', '-q', 'origin', '5-parent');
    git(root, 'checkout', '-qb', '6-child');
    write(root, 'c.txt', 'c');
    git(root, 'add', '-A'); git(root, 'commit', '-qm', 'child');
    const run = (command, args, options) => spawnSync(command, args, { encoding: 'utf8', ...options });
    expect(foreignWork({ cwd: root, run, base: 'main', issue: 6, isOpen: () => true })).toEqual([{ issue: 5, branch: '5-parent', commits: 1 }]);
    expect(foreignWork({ cwd: root, run, base: 'main', issue: 6, isOpen: () => false })).toEqual([]);
  });
});

describe('@SCN006 a delivery runs on the plugin version it started on (#823 AC1, AC2)', () => {
  it('snapshots the runtime once per digest, without tests or node_modules', () => {
    const plugin = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'nmg-plugin-')));
    roots.push(plugin);
    write(plugin, 'VERSION', '9.9.9\n');
    write(plugin, 'scripts/sdlc-execute.mjs', '// controller\n');
    write(plugin, 'scripts/__tests__/x.test.mjs', 'test\n');
    write(plugin, 'scripts/node_modules/jest/index.js', 'x\n');
    const env = { NMG_SDLC_HOST_STATE_DIR: host };
    const first = takeSnapshot(plugin, { env });
    expect(first.version).toBe('9.9.9');
    expect(snapshotUsable(first.dir)).toBe(true);
    expect(fs.existsSync(path.join(first.dir, 'scripts/__tests__'))).toBe(false);
    expect(fs.existsSync(path.join(first.dir, 'scripts/node_modules'))).toBe(false);
    expect(takeSnapshot(plugin, { env }).dir).toBe(first.dir);
    write(plugin, 'scripts/sdlc-execute.mjs', '// updated controller\n');
    expect(pluginDigest(plugin)).not.toBe(first.digest);
    expect(takeSnapshot(plugin, { env }).dir).not.toBe(first.dir);
    expect(fs.readFileSync(path.join(first.dir, 'scripts/sdlc-execute.mjs'), 'utf8')).toBe('// controller\n');
  });
});

describe('@SCN007 repairs resume the implement session with only the findings (#818 AC3, #819 AC2)', () => {
  it('sends blocking findings and gate failures back, and files the rest', async () => {
    const root = repo();
    const head = git(root, 'rev-parse', 'HEAD');
    const calls = [];
    const controller = new Controller({ issue: 3, root, run: (command, args, options) => spawnSync(command, args, { encoding: 'utf8', ...options }), log: () => {} });
    controller.state = { issue: 3, sessions: { implement: 'abc' }, worktree: root, branch: 'main', nonBlocking: [] };
    controller.save = () => {};
    controller.implement = async (message) => { calls.push(message); return head; };
    let round = 0;
    controller.reviewAndGate = async () => {
      round += 1;
      return round === 1
        ? { handoff: { blocking: [{ id: 'F1', summary: 'wrong', files: ['a.mjs'], evidence: { kind: 'test', detail: 't fails' } }], nonBlocking: [] }, gate: { passed: false, artifact: { results: [{ id: 'tests', effectiveStatus: 'failed' }] } } }
        : { handoff: { blocking: [], nonBlocking: [] }, gate: { passed: true, artifact: {} } };
    };
    await controller.verify();
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatch(/Repair \(review\)/);
    expect(calls[0]).toMatch(/F1: wrong \(a.mjs\) \[test: t fails\]/);
    expect(calls[0]).toMatch(/gate: tests: failed/);
  });

  it('lets the gate decide a finding the re-check still sees (#819 AC5)', async () => {
    const root = repo();
    const controller = new Controller({ issue: 3, root, log: () => {} });
    controller.state = { issue: 3, sessions: {}, worktree: root, nonBlocking: [], reviewRound: 2 };
    controller.save = () => {};
    controller.reviewAndGate = async () => ({ handoff: { blocking: [{ id: 'F1', summary: 'still wrong', evidence: { kind: 'test', detail: 't' } }], nonBlocking: [] }, gate: { passed: true, artifact: {} } });
    await controller.verify();
    expect(controller.state.nonBlocking).toEqual([expect.objectContaining({ id: 'F1', note: expect.stringMatching(/gate passed/) })]);
    controller.reviewAndGate = async () => ({ handoff: { blocking: [{ id: 'F2', summary: 'no proof test', evidence: { kind: 'command', detail: 'x' } }], nonBlocking: [] }, gate: { passed: true, artifact: {} } });
    await expect(controller.verify()).rejects.toMatchObject({ reasonCode: 'review_not_converged' });
  });
});

describe('the controller merges only on checks it has read (#837)', () => {
  const head = 'a'.repeat(40);
  const run = (status, name = 'ci') => ({ name, status, conclusion: status === 'completed' ? 'success' : null });
  /** A controller whose GitHub reads come from `reads`, one entry per poll (the last one repeats). */
  function waiting(reads) {
    const lines = [];
    let clock = 0;
    let poll = -1;
    const controller = new Controller({ issue: 837, root: '/nowhere', log: (line) => lines.push(line), now: () => clock,
      sleep: async (ms) => { clock += ms; },
      run: (command, args) => {
        const path = args[3];
        if (path.includes('/check-runs')) poll += 1;
        const read = reads[Math.min(poll, reads.length - 1)];
        if (read === null) return { status: 1, stdout: '', stderr: 'HTTP 502' };
        const body = path.includes('/check-runs') ? { check_runs: read.runs ?? [] }
          : path.includes('/check-suites') ? { check_suites: read.suites ?? [] }
            : path.endsWith('/status') ? { statuses: read.statuses ?? [] } : [];
        return { status: 0, stdout: JSON.stringify(body), stderr: '' };
      } });
    controller.state = { worktree: '/nowhere' };
    return { controller, lines, polls: () => poll + 1, elapsed: () => clock };
  }

  it('@SCN837-1 waits for checks that have not appeared yet', async () => {
    const late = waiting([{}, { runs: [run('queued')] }, { runs: [run('completed')] }]);
    await expect(late.controller.awaitChecks('o/r', 1, head)).resolves.toEqual({ merge: true });
    expect(late.elapsed()).toBe(120_000);
    // One check completes before the other has appeared: the first is not the whole evidence.
    const lint = run('completed', 'lint');
    const second = waiting([{}, { runs: [lint] }, { runs: [lint] }, { runs: [lint, run('queued', 'build')] },
      ...Array(6).fill({ runs: [lint, run('in_progress', 'build')] }), { runs: [lint, run('completed', 'build')] }]);
    await expect(second.controller.awaitChecks('o/r', 1, head)).resolves.toEqual({ merge: true });
    expect(second.polls()).toBe(11);
    const failed = waiting([{}, { runs: [lint] }, { runs: [lint, { name: 'build', status: 'completed', conclusion: 'failure' }] }]);
    await expect(failed.controller.awaitChecks('o/r', 1, head)).resolves.toEqual({ repair: ['CI build: failure (read its log with gh api)'] });
  });

  it('@SCN837-2 merges after the grace period when no check appears, and says so', async () => {
    const { controller, lines, elapsed } = waiting([{}]);
    await expect(controller.awaitChecks('o/r', 1, head)).resolves.toEqual({ merge: true });
    expect(elapsed()).toBe(120_000);
    expect(lines).toEqual([expect.stringMatching(/^#837: no checks ran on a{12} within 2 minutes; merging without CI/)]);
  });

  it('@SCN837-3 counts a check suite that is not completed as pending', async () => {
    const statuses = [{ context: 'lint', state: 'success' }];
    const queued = waiting([{ statuses, suites: [{ status: 'queued', latest_check_runs_count: 0 }] },
      { statuses, runs: [run('completed', 'build')], suites: [{ status: 'in_progress', latest_check_runs_count: 2 }] },
      { statuses, runs: [run('completed', 'build'), run('completed', 'test')], suites: [{ status: 'completed', latest_check_runs_count: 2 }] }]);
    await expect(queued.controller.awaitChecks('o/r', 1, head)).resolves.toEqual({ merge: true });
    expect(queued.elapsed()).toBe(120_000);
    const slow = waiting([...Array(9).fill({ statuses, runs: [run('completed', 'build')], suites: [{ status: 'in_progress', latest_check_runs_count: 2 }] }),
      { statuses, runs: [run('completed', 'build'), run('completed', 'test')], suites: [{ status: 'completed', latest_check_runs_count: 2 }] }]);
    await expect(slow.controller.awaitChecks('o/r', 1, head)).resolves.toEqual({ merge: true });
    expect(slow.polls()).toBe(10);
    const started = waiting([{ statuses, runs: [run('completed')], suites: [{ status: 'queued', latest_check_runs_count: 1 }] }]);
    await expect(started.controller.awaitChecks('o/r', 1, head)).rejects.toMatchObject({ reasonCode: 'checks_failed' });
    const silent = waiting([{ statuses, suites: [{ status: 'queued', latest_check_runs_count: 0 }] }]);
    await expect(silent.controller.awaitChecks('o/r', 1, head)).resolves.toEqual({ merge: true });
    expect(silent.elapsed()).toBe(120_000);
    expect(silent.lines).toEqual([]);
  });

  it('@SCN837-4 never merges on checks it could not read', async () => {
    const recovered = waiting([null, { runs: [run('completed')] }]);
    await expect(recovered.controller.awaitChecks('o/r', 1, head)).resolves.toEqual({ merge: true });
    expect(recovered.elapsed()).toBe(120_000);
    const unreadable = waiting([null]);
    await expect(unreadable.controller.awaitChecks('o/r', 1, head)).rejects.toMatchObject({ reasonCode: 'github_unreadable' });
    expect(unreadable.elapsed()).toBeGreaterThan(60 * 60 * 1000);
  });
});
