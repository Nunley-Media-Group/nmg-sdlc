// Follow-ups to the first recording of the test map (#850, from the review of #832). Each fixture is a disposable Git
// project whose coverage command appends one line to `.nmg-sdlc/coverage-runs.log` per run, with its pid, so a test
// counts the whole-suite runs that happened across processes and can tell whether one is still running.
import { afterAll, afterEach, describe, expect, it } from '@jest/globals';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { Controller, readRun } from '../sdlc-execute.mjs';
import { applySteeringPlan, createInitializePlan } from '../sdlc-steering.mjs';
import { acquireHeavySlot } from '../../src/heavy-pool.mjs';
import { openLedger } from '../../src/sdlc-ledger.mjs';
import { mapRecorded, readTestMap, recordTestMap, sharedDir } from '../../src/sdlc-test-map.mjs';
import { ensureTestMap } from '../../src/sdlc-test-map-bootstrap.mjs';
import { runSteeringValidations } from '../../src/sdlc-verification-runtime.mjs';

const repoRoot = fileURLToPath(new URL('../../', import.meta.url));
const host = fs.mkdtempSync(path.join(os.tmpdir(), 'nmg-test-map-followups-host-'));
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
const write = (root, name, text) => { fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true }); fs.writeFileSync(path.join(root, name), text); };
const until = async (condition, what) => {
  for (let tries = 0; tries < 1000; tries += 1) {
    if (condition()) return;
    await new Promise((done) => setTimeout(done, 20));
  }
  throw new Error(`timed out waiting for ${what}`);
};
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

const RUNS = '.nmg-sdlc/coverage-runs.log';
const GO = '.nmg-sdlc/coverage-go';
const LOG = '.nmg-sdlc/verification/test-map.log';
// The fixture coverage command: counts the run, waits for the go file when the plan asks, then prints the v1 report of
// its plan's tests and exits with the plan's `exit` status, or exits 3 with no report when the plan says `fail`.
const COVERAGE_SCRIPT = `import fs from 'node:fs';
const plan = JSON.parse(fs.readFileSync('tools/coverage-plan.json', 'utf8'));
fs.mkdirSync('.nmg-sdlc', { recursive: true });
fs.appendFileSync('${RUNS}', JSON.stringify({ pid: process.pid, all: process.env.NMG_SDLC_COVERAGE_ALL ?? null }) + '\\n');
while (plan.wait && !fs.existsSync('${GO}')) await new Promise((done) => setTimeout(done, 20));
if (plan.fail) { process.stderr.write('coverage tool crashed'); process.exit(3); }
process.stdout.write(JSON.stringify({ version: 1, tests: plan.tests }));
process.exitCode = plan.exit ?? 0;
`;
const TESTS = [
  { id: 'tests/app.test.js', file: 'tests/app.test.js', lines: ['src/app.js:1'], branches: [], outcomes: ['app works:passed'], dependenciesKnown: true },
  { id: 'tests/other.test.js', file: 'tests/other.test.js', lines: ['src/other.js:1'], branches: [], outcomes: ['other works:passed'], dependenciesKnown: true },
];
const REPORT = JSON.stringify({ version: 1, tests: TESTS });

/** A project on issue branch `7-work` that changed `src/app.js`, with `origin` on GitHub. `heavy` marks the coverage
 * command heavy. */
async function project({ plan = {}, heavy = false } = {}) {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'nmg-850-')));
  roots.push(root);
  write(root, '.gitignore', '.nmg-sdlc/\n');
  await applySteeringPlan(root, createInitializePlan(root, { validations: [] }));
  write(root, 'steering/test-coverage.json', `${JSON.stringify({ version: 1, suite: { program: process.execPath, args: ['-e', '0'] },
    coverage: { program: process.execPath, args: ['tools/coverage.mjs'], ...(heavy ? { heavy: true } : {}) } }, null, 2)}\n`);
  const manifestFile = path.join(root, 'steering/manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
  manifest.validations = [{ id: 'unit.tests', provider: 'builtin.command', required: true, when: { kind: 'always' }, tier: 'change', selection: true,
    config: { program: process.execPath, args: ['-e', 'process.exitCode = 0'], cwd: '.', env: [] } }];
  manifest.selection = { docPaths: ['docs/**'], fallbackPaths: ['package.json'] };
  fs.writeFileSync(manifestFile, `${JSON.stringify(manifest, null, 2)}\n`);
  write(root, 'tools/coverage.mjs', COVERAGE_SCRIPT);
  write(root, 'tools/coverage-plan.json', JSON.stringify({ tests: TESTS, ...plan }));
  write(root, 'tests/app.test.js', '// app test\n');
  write(root, 'tests/other.test.js', '// other test\n');
  write(root, 'src/other.js', 'o();\n');
  git(root, 'init', '-q', '-b', 'main');
  git(root, 'config', 'user.email', 't@example.com');
  git(root, 'config', 'user.name', 't');
  git(root, 'remote', 'add', 'origin', 'https://github.com/o/r.git');
  git(root, 'add', '.');
  git(root, 'commit', '-qm', 'baseline');
  git(root, 'checkout', '-qb', '7-work');
  write(root, 'src/app.js', 'a();\n');
  git(root, 'add', '.');
  git(root, 'commit', '-qm', 'change src/app.js');
  return root;
}
const runs = (root) => {
  try { return fs.readFileSync(path.join(root, RUNS), 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)); } catch { return []; }
};
const record = (root) => JSON.parse(fs.readFileSync(path.join(sharedDir(root), 'test-map-record.json'), 'utf8'));

/** `run` for a controller: git runs for real, and GitHub answers for repository o/r and its open `small` issue #7. */
const githubRun = (command, args, options) => {
  if (command !== 'gh') return spawnSync(command, args, { encoding: 'utf8', ...options });
  const body = { 'repos/o/r': { default_branch: 'main' }, 'repos/o/r/issues/7': { state: 'open', title: 'T', body: '', labels: [{ name: 'small' }] } }[args[3]];
  return body ? { status: 0, stdout: JSON.stringify(body), stderr: '' } : { status: 1, stdout: '', stderr: 'not found' };
};

/** A controller at its implement stage in `root`, whose worker records that it started and hands off `blocked`, so
 * `implement()` ends there. */
function controllerAt(root, { issue = 7, ...options } = {}) {
  const notes = [];
  const order = [];
  const controller = new Controller({ issue, root, log: (line) => notes.push(line), run: githubRun,
    worker: async () => {
      order.push('worker');
      write(root, `.nmg-sdlc/handoffs/${issue}-implement.json`, JSON.stringify({ issue, step: 'implement', status: 'blocked', reasonCode: 'fixture_done', summary: 'the fixture worker ends here' }));
      return { exitCode: 0, logPath: null };
    }, ...options });
  controller.state = { issue, sessions: {}, worktree: root, branch: '7-work' };
  controller.context = { issue, issueData: { title: 'T', body: '' }, base: 'main', spec: null, oneFile: true };
  controller.save = () => {};
  return { controller, order, notes };
}

// One controller in its own process, as a real one runs: `runIssue` in `root` for issue 7 (the mode `run`), or only the
// implement stage in a worktree (the mode `implement`). It prints `waiting` when it finds the recording lock held and
// one JSON line with what it ended with.
const CHILD = `import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
const [executeUrl, bootstrapUrl, root, issue, mode] = process.argv.slice(2);
const { Controller, runIssue } = await import(executeUrl);
const { ensureTestMap } = await import(bootstrapUrl);
const number = Number(issue);
const run = (command, args, options) => {
  if (command !== 'gh') return spawnSync(command, args, { encoding: 'utf8', ...options });
  const body = { 'repos/o/r': { default_branch: 'main' }, ['repos/o/r/issues/' + issue]: { state: 'open', title: 'T', body: '', labels: [{ name: 'small' }] } }[args[3]];
  return body ? { status: 0, stdout: JSON.stringify(body), stderr: '' } : { status: 1, stdout: '', stderr: 'not found' };
};
const options = { run, log: (line) => { if (/waiting for the test map/.test(line)) process.stdout.write('waiting\\n'); },
  testMap: (request) => ensureTestMap({ ...request, pollMs: 25 }),
  worker: async () => {
    const file = path.join(root, '.nmg-sdlc/handoffs/' + issue + '-implement.json');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ issue: number, step: 'implement', status: 'blocked', reasonCode: 'fixture_done', summary: 'done' }));
    return { exitCode: 0, logPath: null };
  } };
if (mode === 'run') {
  const code = await runIssue(number, { root, env: { ...process.env, NMG_SDLC_NO_SNAPSHOT: '1' }, ...options,
    start: async () => ({ handoff: { status: 'passed', branch: '7-work', worktree: root } }) });
  process.stdout.write(JSON.stringify({ code }) + '\\n');
} else {
  const controller = new Controller({ issue: number, root, ...options });
  controller.state = { issue: number, sessions: {}, worktree: root, branch: 'work' };
  controller.context = { issue: number, issueData: { title: 'T', body: '' }, base: 'main', spec: null, oneFile: true };
  controller.save = () => {};
  let stop = null;
  try { await controller.implement(); } catch (error) { stop = { reasonCode: error.reasonCode ?? String(error), evidence: error.evidence ?? null }; }
  process.stdout.write(JSON.stringify({ root, ...stop }) + '\\n');
}
`;
/** Starts one controller process on `root`. Resolves `{ child, done }`; `done` resolves `{ code, signal, result, stdout }`. */
function startController(root, issue, mode, onWaiting = () => {}) {
  write(root, '.nmg-sdlc/controller-child.mjs', CHILD);
  const child = spawn(process.execPath, [path.join(root, '.nmg-sdlc', 'controller-child.mjs'), pathToFileURL(path.join(repoRoot, 'scripts/sdlc-execute.mjs')).href,
    pathToFileURL(path.join(repoRoot, 'src/sdlc-test-map-bootstrap.mjs')).href, root, String(issue), mode], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (chunk) => { stdout += chunk; if (String(chunk).split('\n').includes('waiting')) onWaiting(); });
  child.stderr.on('data', (chunk) => { stderr += chunk; });
  const done = new Promise((resolve) => child.once('close', (code, signal) => {
    const line = stdout.split('\n').filter((text) => text.startsWith('{')).at(-1);
    resolve({ code, signal, result: line ? JSON.parse(line) : null, stdout, stderr });
  }));
  return { child, done };
}

describe('@SCN001 follow-ups to the first test-map recording (#850)', () => {
  it('ends the whole-suite run and releases the lock when the controller gets SIGTERM (AC1)', async () => {
    const root = await project({ plan: { wait: true } });
    const { child, done } = startController(root, 7, 'run');
    await until(() => runs(root).length === 1, 'the coverage run to start');
    const [{ pid }] = runs(root);
    child.kill('SIGTERM');
    const ended = await done;
    expect(ended).toMatchObject({ code: null, signal: 'SIGTERM' });
    expect(readRun(root, 7).stop).toMatchObject({ stage: 'implement', reasonCode: 'test_map_failed', summary: expect.stringMatching(/stopped/) });
    await until(() => !alive(pid), 'the coverage command to end');
    expect(fs.existsSync(path.join(sharedDir(root), 'test-map-record.held.json'))).toBe(false);
    expect(mapRecorded(readTestMap(root))).toBe(false);
    // The next controller is held by nothing the stopped one left: it runs the suite once.
    write(root, 'tools/coverage-plan.json', JSON.stringify({ tests: TESTS }));
    const { controller, notes } = controllerAt(root);
    await expect(controller.implement()).rejects.toMatchObject({ reasonCode: 'fixture_done' });
    expect(runs(root)).toHaveLength(2);
    expect(notes.join('\n')).not.toMatch(/waiting for the test map/);
    expect(mapRecorded(readTestMap(root))).toBe(true);
  }, 60_000);

  it('records nothing from a signal-ended run and names a non-zero exit beside the recorded map (AC2)', async () => {
    const killed = async () => ({ status: null, signal: 'SIGKILL', stdout: REPORT, stderr: '' });
    const first = await project();
    const outcome = await ensureTestMap({ projectRoot: first, issue: 7, runCoverage: killed });
    expect(outcome).toMatchObject({ status: 'failed', tests: 0, summary: expect.stringMatching(/ended by SIGKILL/) });
    expect(mapRecorded(readTestMap(first))).toBe(false);

    const artifact = await runSteeringValidations({ projectRoot: first, issue: 7, baseRef: 'main', stage: 'implement', runCoverage: killed });
    expect(artifact.results.find((result) => result.id === 'unit.tests')).toMatchObject({ effectiveStatus: 'failed', selection: { reason: 'whole' } });
    expect(mapRecorded(readTestMap(first))).toBe(false);

    const exited = await project({ plan: { exit: 3 } });
    const { controller, order, notes } = controllerAt(exited);
    await expect(controller.implement()).rejects.toMatchObject({ reasonCode: 'fixture_done' });
    expect(order).toEqual(['worker']);
    expect(Object.keys(readTestMap(exited).tests)).toHaveLength(2);
    expect(notes.join('\n')).toMatch(/#7: test map recorded: 2 tests \(the coverage command exited 3/);
    expect(notes.join('\n')).toContain(path.join(exited, LOG));
  });

  it('cites the log in the worktree of the controller that ran the suite, or none when nothing ran (AC3)', async () => {
    const root = await project({ plan: { wait: true, fail: true } });
    const second = `${root}-second`;
    roots.push(second);
    git(root, 'worktree', 'add', '-q', '-b', '8-work', second);
    const started = [startController(root, 7, 'implement', () => { for (const dir of [root, second]) write(dir, GO, 'go\n'); }),
      startController(second, 8, 'implement', () => { for (const dir of [root, second]) write(dir, GO, 'go\n'); })];
    const results = (await Promise.all(started.map((item) => item.done))).map((ended) => ended.result);
    const holder = [root, second].find((dir) => runs(dir).length === 1);
    expect(runs(root).length + runs(second).length).toBe(1);
    const log = path.join(holder, LOG);
    expect(results).toEqual([{ root, reasonCode: 'test_map_failed', evidence: log }, { root: second, reasonCode: 'test_map_failed', evidence: log }]);
    expect(fs.readFileSync(log, 'utf8')).toMatch(/coverage tool crashed/);
    expect(record(root)).toMatchObject({ status: 'failed', log });

    const heavy = await project({ heavy: true });
    const refused = await ensureTestMap({ projectRoot: heavy, issue: 7, acquireSlot: async () => { throw new Error('the pool is unreadable'); } });
    expect(refused).toMatchObject({ status: 'failed', log: null, summary: expect.stringMatching(/the pool is unreadable/) });
    expect(record(heavy)).toMatchObject({ status: 'failed', log: null });
    expect(fs.existsSync(path.join(heavy, LOG))).toBe(false);
    const { controller } = controllerAt(heavy, { testMap: async () => refused });
    await expect(controller.implement()).rejects.toMatchObject({ reasonCode: 'test_map_failed', evidence: null });
  }, 60_000);

  it.each(['review', 'deliver'])('records the map before the first gate of a delivery started with --from %s (AC4)', async (from) => {
    const root = await project();
    const reached = [];
    const stage = async (name) => { reached.push(`${name} after ${runs(root).length} run, map ${mapRecorded(readTestMap(root))}`); throw new Error(`${name} reached`); };
    const { controller, notes } = controllerAt(root, { from, gate: () => stage('gate'), worker: async () => ({ exitCode: 0, logPath: null }) });
    controller.state = undefined;
    controller.save = () => {};
    controller.start = async () => ({ handoff: { status: 'passed', branch: '7-work', worktree: root } });
    controller.deliver = () => stage('deliver');
    await expect(controller.execute()).rejects.toThrow(from === 'review' ? 'gate reached' : 'deliver reached');
    expect(reached).toEqual([`${from === 'review' ? 'gate' : 'deliver'} after 1 run, map true`]);
    expect(runs(root)).toEqual([{ pid: expect.any(Number), all: '1' }]);
    expect(notes.join('\n')).toMatch(/#7: test map recorded: 2 tests/);
  });

  it('notes a run that reported no tests in the controller that ran it (AC5)', async () => {
    const root = await project({ plan: { tests: [] } });
    const { controller, order, notes } = controllerAt(root);
    await expect(controller.implement()).rejects.toMatchObject({ reasonCode: 'fixture_done' });
    expect(order).toEqual(['worker']);
    expect(runs(root)).toHaveLength(1);
    expect(notes.join('\n')).toMatch(/#7: test map not recorded: the whole-suite coverage run reported no tests/);
    expect(record(root)).toMatchObject({ status: 'empty' });
    expect(mapRecorded(readTestMap(root))).toBe(false);
  });

  it('gives the ledger a test-map run only when the controller records or waits (AC6)', async () => {
    const labels = async (root) => {
      const { controller } = controllerAt(root);
      controller.ledger = openLedger(root, 7);
      await expect(controller.implement()).rejects.toMatchObject({ reasonCode: 'fixture_done' });
      return controller.ledger.delivery.runs.map((run) => run.label);
    };
    const recorded = await project();
    recordTestMap(recorded, [{ id: 'tests/app.test.js', file: 'tests/app.test.js', lines: { 'src/app.js': [] }, dependenciesKnown: true }]);
    expect(await labels(recorded)).toEqual(['implement']);
    expect(runs(recorded)).toEqual([]);
    const unrecorded = await project();
    expect(await labels(unrecorded)).toEqual(['test-map', 'implement']);
    expect(runs(unrecorded)).toHaveLength(1);
  });

  it('keeps the recorded map and carries on when the per-test results cannot be written (AC7)', async () => {
    const root = await project();
    fs.mkdirSync(path.join(sharedDir(root), 'test-results.json', 'in-the-way'), { recursive: true });
    const { controller, order, notes } = controllerAt(root);
    await expect(controller.implement()).rejects.toMatchObject({ reasonCode: 'fixture_done' });
    expect(order).toEqual(['worker']);
    expect(Object.keys(readTestMap(root).tests)).toHaveLength(2);
    expect(notes.join('\n')).toMatch(/#7: test map recorded: 2 tests; the per-test results were not written/);
    expect(record(root)).toMatchObject({ status: 'recorded', tests: 2 });
  });

  it('lists the recording module in the execute surface and documents who asks for the whole suite (AC8)', () => {
    const read = (name) => fs.readFileSync(path.join(repoRoot, name), 'utf8');
    const manifest = JSON.parse(read('steering/manifest.json'));
    expect(manifest.surfaces.find((surface) => surface.id === 'execute').sources).toContain('src/sdlc-test-map-bootstrap.mjs');
    const paragraphs = (name) => read(name).split('\n').filter((line) => line.includes('NMG_SDLC_COVERAGE_ALL'));
    for (const name of ['README.md', 'references/steering-schema.md', 'references/verification-scope.md', 'workflows/upgrade-project/references/test-layer-migration.md']) {
      const text = paragraphs(name).join('\n');
      expect(`${name}: ${text}`).toMatch(/first recording/);
      expect(`${name}: ${text}`).toMatch(/whole[- ]suite/);
      expect(`${name}: ${text}`).not.toMatch(/gate never sets|never sets that variable|which only the test-layer migration sets/);
    }
    expect(paragraphs('references/steering-schema.md').join('\n')).toMatch(/one-hour timeout[^.]*\(the first recording has no time limit\)/);
    expect(read('references/steering-schema.md')).toMatch(/The map keeps at most 50 000 tests/);
    for (const name of ['README.md', 'workflows/execute/WORKFLOW.md']) {
      const row = read(name).split('\n').find((line) => line.startsWith('| `test_map_failed`'));
      expect(row).toMatch(/worktree of the controller that ran/);
      expect(row).toMatch(/signal/);
    }
  });

  it('holds a heavy-job slot for the run and takes over a dead controller\'s lock (AC9)', async () => {
    const root = await project({ heavy: true });
    const dead = spawnSync(process.execPath, ['-e', '']).pid;
    fs.mkdirSync(sharedDir(root), { recursive: true });
    const lock = path.join(sharedDir(root), 'test-map-record.held.json');
    fs.writeFileSync(lock, JSON.stringify({ issue: 3, pid: dead, host: os.hostname(), start: 'gone', acquiredAt: new Date().toISOString() }));
    const slots = [];
    const { controller, order, notes } = controllerAt(root, { testMap: (request) => ensureTestMap({ ...request, pollMs: 25,
      acquireSlot: async (wanted) => {
        const held = await acquireHeavySlot(wanted);
        slots.push({ label: wanted.label, issue: wanted.issue, runsAtGrant: runs(root).length, lockPid: JSON.parse(fs.readFileSync(lock, 'utf8')).pid });
        return { ...held, release: () => { slots.push({ runsAtRelease: runs(root).length }); held.release(); } };
      } }) });
    await expect(controller.implement()).rejects.toMatchObject({ reasonCode: 'fixture_done' });
    expect(slots).toEqual([{ label: 'test map (#7)', issue: 7, runsAtGrant: 0, lockPid: process.pid }, { runsAtRelease: 1 }]);
    expect(order).toEqual(['worker']);
    expect(notes.join('\n')).not.toMatch(/waiting for the test map/);
    expect(fs.existsSync(lock)).toBe(false);
    expect(Object.keys(readTestMap(root).tests)).toHaveLength(2);
  });
});
