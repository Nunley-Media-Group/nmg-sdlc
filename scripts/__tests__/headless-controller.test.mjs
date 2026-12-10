import { afterAll, afterEach, describe, expect, it } from '@jest/globals';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { Controller, STOP_REASONS, foreignWork, implementProblems, parseArgs, readRun, runIssue, stopLine, stopReport } from '../sdlc-execute.mjs';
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

const head = 'a'.repeat(40);
const run = (status, name = 'ci') => ({ name, status, conclusion: status === 'completed' ? 'success' : null });
const LISTS = { 'check-runs': 'runs', 'check-suites': 'suites', status: 'statuses', reviews: 'reviews', comments: 'comments' };
/** A controller whose GitHub reads come from `reads`, one entry per poll (the last one repeats): the lists by name,
 * `null` (every read answers 502) or `{ fail }` (every read fails with that gh error). */
function waiting(reads, state = {}) {
  const lines = [];
  let clock = 0;
  let poll = -1;
  const controller = new Controller({ issue: 837, root: '/nowhere', log: (line) => lines.push(line), now: () => clock,
    sleep: async (ms) => { clock += ms; },
    run: (command, args) => {
      const [path, query = ''] = args[3].split('?');
      const page = Number(/(?:^|&)page=(\d+)/.exec(query)?.[1] ?? 1);
      const name = LISTS[path.split('/').pop()];
      if (name === 'runs' && page === 1) poll += 1;
      const read = reads[Math.min(poll, reads.length - 1)];
      if (read === null || read.fail) return { status: 1, stdout: '', stderr: read?.fail ?? 'HTTP 502' };
      const rows = (read[name] ?? []).slice((page - 1) * 100, page * 100);
      const body = name === 'runs' ? { check_runs: rows } : name === 'suites' ? { check_suites: rows } : name === 'statuses' ? { statuses: rows } : rows;
      return { status: 0, stdout: JSON.stringify(body), stderr: '' };
    } });
  controller.state = { worktree: '/nowhere', ...state };
  return { controller, lines, polls: () => poll + 1, elapsed: () => clock };
}

describe('the controller merges only on checks it has read (#837)', () => {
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

describe('what the controller reads before it merges (#844)', () => {
  const suite = (id, slug, status, conclusion = null, count = 0) => ({ id, app: { slug }, status, conclusion, latest_check_runs_count: count });
  const person = { login: 'ann', type: 'User' };
  const bot = { login: 'coderabbitai[bot]', type: 'Bot' };

  it('@SCN844-1 judges a queued suite with no check run by its app', async () => {
    const queued = waiting([...Array(9).fill({ suites: [suite(1, 'github-actions', 'queued')] }),
      { runs: [run('completed')], suites: [suite(1, 'github-actions', 'completed', 'success', 1)] }]);
    await expect(queued.controller.awaitChecks('o/r', 1, head)).resolves.toEqual({ merge: true });
    expect(queued.elapsed()).toBe(180_000);
    // Another app's suite first read 80 seconds into the wait holds the merge for its own 2 minutes.
    const late = waiting([...Array(4).fill({}), { suites: [suite(2, 'claude', 'queued')] }]);
    await expect(late.controller.awaitChecks('o/r', 1, head)).resolves.toEqual({ merge: true });
    expect(late.elapsed()).toBe(200_000);
  });

  it('@SCN844-2 sends a completed suite that failed without a check run to repair', async () => {
    const { controller, elapsed } = waiting([{ suites: [suite(1, 'other', 'completed', 'neutral'), suite(2, 'github-actions', 'completed', 'startup_failure')] }]);
    await expect(controller.awaitChecks('o/r', 1, head)).resolves.toEqual({ repair: ['CI github-actions suite: startup_failure (read its log with gh api)'] });
    expect(elapsed()).toBe(0);
  });

  it('@SCN844-3 reads every page', async () => {
    const runs = [...Array(100).fill(run('completed')), { name: 'e2e', status: 'completed', conclusion: 'failure' }];
    await expect(waiting([{ runs }]).controller.awaitChecks('o/r', 1, head)).resolves.toEqual({ repair: ['CI e2e: failure (read its log with gh api)'] });
    const comments = [...Array(100).fill({ id: 1, user: person, commit_id: 'b'.repeat(40) }), { id: 2, user: person, commit_id: head }];
    await expect(waiting([{ comments }]).controller.awaitChecks('o/r', 1, head)).rejects.toMatchObject({ reasonCode: 'human_review' });
  });

  it('@SCN844-4 lets a person\'s latest review decide', async () => {
    const review = (state, minute) => ({ user: person, state, submitted_at: `2026-01-01T00:0${minute}:00Z` });
    const approved = waiting([{ reviews: [review('CHANGES_REQUESTED', 1), review('APPROVED', 2)] }]);
    await expect(approved.controller.awaitChecks('o/r', 1, head)).resolves.toEqual({ merge: true });
    const requested = waiting([{ reviews: [review('APPROVED', 1), review('CHANGES_REQUESTED', 2)] }]);
    await expect(requested.controller.awaitChecks('o/r', 1, head)).rejects.toMatchObject({ reasonCode: 'human_review' });
    const commented = waiting([{ reviews: [review('CHANGES_REQUESTED', 1), review('COMMENTED', 2)] }]);
    await expect(commented.controller.awaitChecks('o/r', 1, head)).rejects.toMatchObject({ reasonCode: 'human_review' });
  });

  it('@SCN844-5 sends a bot\'s review thread to repair once', async () => {
    const next = 'b'.repeat(40);
    const thread = (id, commit, body) => ({ id, user: bot, commit_id: commit, path: 'src/a.mjs', line: id, body });
    const first = waiting([{ comments: [thread(7, head, 'rename it')] }]);
    await expect(first.controller.awaitChecks('o/r', 1, head)).resolves.toEqual({ repair: ['src/a.mjs:7 rename it'] });
    const { botThreads } = first.controller.state;
    expect(botThreads).toEqual([7]);
    const moved = waiting([{ comments: [thread(7, next, 'rename it'), thread(8, next, 'guard it')] }], { botThreads });
    await expect(moved.controller.awaitChecks('o/r', 1, next)).resolves.toEqual({ repair: ['src/a.mjs:8 guard it'] });
    expect(moved.controller.state.botThreads).toEqual([7, 8]);
    const settled = waiting([{ comments: [thread(7, next, 'rename it')] }], { botThreads });
    await expect(settled.controller.awaitChecks('o/r', 1, next)).resolves.toEqual({ merge: true });
  });

  it('@SCN844-6 stops at once on a read failure that waiting cannot change', async () => {
    for (const fail of ['gh: Bad credentials (HTTP 401)', 'gh: Not Found (HTTP 404)', 'gh: Resource not accessible by integration (HTTP 403)']) {
      const { controller, elapsed } = waiting([{ fail }]);
      const stop = await controller.awaitChecks('o/r', 1, head).catch((error) => error);
      expect(stop).toMatchObject({ reasonCode: 'github_unreadable' });
      expect(stop.message).toContain(`repos/o/r/commits/${head}/check-runs: ${fail}`);
      expect(elapsed()).toBe(0);
    }
    for (const fail of ['gh: API rate limit exceeded for installation (HTTP 403)', 'gh: Server Error (HTTP 500)', 'gh: Too Many Requests (HTTP 429)']) {
      const { controller, polls } = waiting([{ fail }, { runs: [run('completed')] }]);
      await expect(controller.awaitChecks('o/r', 1, head)).resolves.toEqual({ merge: true });
      expect(polls()).toBeGreaterThan(1);
    }
  });

  it('@SCN844-7 says at the one-hour limit what was pending and what most polls saw', async () => {
    const pending = { runs: [run('in_progress', 'build')], statuses: [{ context: 'deploy', state: 'pending' }], suites: [suite(1, 'github-actions', 'queued')] };
    const named = 'still pending: build: in_progress, deploy: pending, github-actions suite: queued';
    const slow = await waiting([pending]).controller.awaitChecks('o/r', 1, head).catch((error) => error);
    expect(slow).toMatchObject({ reasonCode: 'checks_failed' });
    expect(slow.message).toContain(named);
    // The wait makes 182 polls. One failed read at the end is not what the hour saw, and the reverse.
    const flaky = await waiting([...Array(181).fill(pending), null]).controller.awaitChecks('o/r', 1, head).catch((error) => error);
    expect(flaky).toMatchObject({ reasonCode: 'checks_failed' });
    expect(flaky.message).toContain(named);
    expect(flaky.message).toContain(`1 of 182 reads failed, the last with repos/o/r/commits/${head}/check-runs: HTTP 502`);
    const down = await waiting([...Array(181).fill(null), pending]).controller.awaitChecks('o/r', 1, head).catch((error) => error);
    expect(down).toMatchObject({ reasonCode: 'github_unreadable' });
    expect(down.message).toContain(`181 of 182 reads failed, the last with repos/o/r/commits/${head}/check-runs: HTTP 502`);
    expect(down.message).toContain(named);
  });

  it('@SCN844-8 lists every stop reason in the execute workflow', () => {
    const workflow = fs.readFileSync(new URL('../../workflows/execute/WORKFLOW.md', import.meta.url), 'utf8');
    const rows = workflow.split('\n').filter((line) => line.startsWith('| `'));
    for (const reason of STOP_REASONS) expect(rows.filter((row) => row.split('|')[1].includes(`\`${reason}\``))).toHaveLength(1);
    expect(rows.find((row) => row.split('|')[1].includes('`checks_failed`'))).toMatch(/failed or did not finish within the hour/);
  });
});
