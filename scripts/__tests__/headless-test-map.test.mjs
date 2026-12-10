// The controller records the repository's test map once, before its implement worker selects tests (#832). Each
// fixture is a disposable Git project whose coverage command appends one line to `.nmg-sdlc/coverage-runs.log` per
// run, so a test counts the whole-suite runs that happened across processes.
import { afterAll, afterEach, describe, expect, it } from '@jest/globals';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { Controller } from '../sdlc-execute.mjs';
import { applySteeringPlan, createInitializePlan } from '../sdlc-steering.mjs';
import { mapRecorded, readTestMap, recordTestMap } from '../../src/sdlc-test-map.mjs';
import { ensureTestMap } from '../../src/sdlc-test-map-bootstrap.mjs';
import { runSteeringValidations } from '../../src/sdlc-verification-runtime.mjs';

const repoRoot = fileURLToPath(new URL('../../', import.meta.url));
const host = fs.mkdtempSync(path.join(os.tmpdir(), 'nmg-test-map-host-'));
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

const RUNS = '.nmg-sdlc/coverage-runs.log';
const GO = '.nmg-sdlc/coverage-go';
// The fixture coverage command: counts the run, waits for the go file when the plan asks, then prints the v1 report of
// the tests it was asked for (all of them when none is named), or exits 3 with no report.
const COVERAGE_SCRIPT = `import fs from 'node:fs';
const plan = JSON.parse(fs.readFileSync('tools/coverage-plan.json', 'utf8'));
fs.mkdirSync('.nmg-sdlc', { recursive: true });
fs.appendFileSync('${RUNS}', JSON.stringify({ args: process.argv.slice(2), all: process.env.NMG_SDLC_COVERAGE_ALL ?? null }) + '\\n');
while (plan.wait && !fs.existsSync('${GO}')) await new Promise((done) => setTimeout(done, 20));
if (plan.fail) { process.stderr.write('coverage tool crashed'); process.exit(3); }
const asked = process.argv.slice(2);
process.stdout.write(JSON.stringify({ version: 1, tests: plan.tests.filter((test) => !asked.length || asked.includes(test.id)) }));
`;
const TESTS = [
  { id: 'tests/app.test.js', file: 'tests/app.test.js', lines: ['src/app.js:1'], branches: [], outcomes: ['app works:passed'], dependenciesKnown: true },
  { id: 'tests/other.test.js', file: 'tests/other.test.js', lines: ['src/other.js:1'], branches: [], outcomes: ['other works:passed'], dependenciesKnown: true },
];

/** A project on an issue branch that changed `src/app.js`. `coverage: false` leaves out steering/test-coverage.json and
 * `selects: false` the manifest's selection. */
async function project({ plan = {}, coverage = true, selects = true } = {}) {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'nmg-832-')));
  roots.push(root);
  write(root, '.gitignore', '.nmg-sdlc/\n');
  await applySteeringPlan(root, createInitializePlan(root, { validations: [] }));
  if (coverage) {
    write(root, 'steering/test-coverage.json', `${JSON.stringify({ version: 1,
      suite: { program: process.execPath, args: ['-e', '0'] }, coverage: { program: process.execPath, args: ['tools/coverage.mjs'] } }, null, 2)}\n`);
  }
  const manifestFile = path.join(root, 'steering/manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
  manifest.validations = [{ id: 'unit.tests', provider: 'builtin.command', required: true, when: { kind: 'always' }, tier: 'change',
    ...(selects ? { selection: true } : {}), config: { program: process.execPath, args: ['-e', 'process.exitCode = 0'], cwd: '.', env: [] } }];
  if (selects) manifest.selection = { docPaths: ['docs/**'], fallbackPaths: ['package.json'] };
  fs.writeFileSync(manifestFile, `${JSON.stringify(manifest, null, 2)}\n`);
  write(root, 'tools/coverage.mjs', COVERAGE_SCRIPT);
  write(root, 'tools/coverage-plan.json', JSON.stringify({ tests: TESTS, ...plan }));
  write(root, 'tests/app.test.js', '// app test\n');
  write(root, 'tests/other.test.js', '// other test\n');
  write(root, 'src/other.js', 'o();\n');
  git(root, 'init', '-q', '-b', 'main');
  git(root, 'config', 'user.email', 't@example.com');
  git(root, 'config', 'user.name', 't');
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

/** A controller at its implement stage in `root`, whose worker records that it started and hands off `blocked`, so
 * `implement()` ends there. `atWorker` runs inside the worker. */
function controllerAt(root, { issue = 7, atWorker = async () => {}, order = [] } = {}) {
  const notes = [];
  const controller = new Controller({ issue, root, log: (line) => notes.push(line),
    run: (command, args, options) => spawnSync(command, args, { encoding: 'utf8', ...options }),
    worker: async () => {
      order.push('worker');
      await atWorker();
      write(root, `.nmg-sdlc/handoffs/${issue}-implement.json`, JSON.stringify({ issue, step: 'implement', status: 'blocked', reasonCode: 'fixture_done', summary: 'the fixture worker ends here' }));
      return { exitCode: 0, logPath: null };
    } });
  controller.state = { issue, sessions: {}, worktree: root, branch: '7-work' };
  controller.context = { issue, issueData: { title: 'T', body: '' }, base: 'main', spec: null, oneFile: true };
  controller.save = () => {};
  return { controller, order, notes };
}

// One controller in its own process, so the repository-wide lock is contended as it is between real controllers. It
// prints `waiting` when it finds the lock held and one JSON line with what its implement stage ended with.
const CHILD = `import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
const [executeUrl, bootstrapUrl, root, issue] = process.argv.slice(2);
const { Controller } = await import(executeUrl);
const { ensureTestMap } = await import(bootstrapUrl);
let worker = false;
const controller = new Controller({ issue: Number(issue), root,
  log: (line) => { if (/waiting for the test map/.test(line)) process.stdout.write('waiting\\n'); },
  run: (command, args, options) => spawnSync(command, args, { encoding: 'utf8', ...options }),
  testMap: (options) => ensureTestMap({ ...options, pollMs: 25 }),
  worker: async () => {
    worker = true;
    const file = path.join(root, '.nmg-sdlc/handoffs/' + issue + '-implement.json');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ issue: Number(issue), step: 'implement', status: 'blocked', reasonCode: 'fixture_done', summary: 'done' }));
    return { exitCode: 0, logPath: null };
  } });
controller.state = { issue: Number(issue), sessions: {}, worktree: root, branch: '7-work' };
controller.context = { issue: Number(issue), issueData: { title: 'T', body: '' }, base: 'main', spec: null, oneFile: true };
controller.save = () => {};
let reasonCode = null;
try { await controller.implement(); } catch (error) { reasonCode = error.reasonCode ?? String(error); }
process.stdout.write(JSON.stringify({ issue: Number(issue), worker, reasonCode }) + '\\n');
`;
/** Starts `count` controllers on `root` at once and lets the coverage run finish only when all the others wait. */
async function controllers(root, count) {
  const script = path.join(root, '.nmg-sdlc', 'controller-child.mjs');
  write(root, '.nmg-sdlc/controller-child.mjs', CHILD);
  let waiting = 0;
  const release = () => { if (waiting >= count - 1) write(root, GO, 'go\n'); };
  const results = await Promise.all(Array.from({ length: count }, (unused, index) => new Promise((done, fail) => {
    const child = spawn(process.execPath, [script, pathToFileURL(path.join(repoRoot, 'scripts/sdlc-execute.mjs')).href,
      pathToFileURL(path.join(repoRoot, 'src/sdlc-test-map-bootstrap.mjs')).href, root, String(index + 1)], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
      waiting += String(chunk).split('\n').filter((line) => line === 'waiting').length;
      release();
    });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.once('close', (code) => {
      const line = stdout.split('\n').filter((text) => text.startsWith('{')).at(-1);
      if (code !== 0 || !line) fail(new Error(`controller ${index + 1} exited ${code}: ${stderr}`)); else done(JSON.parse(line));
    });
  })));
  return { results, waited: waiting };
}

describe('@SCN001 the test map is recorded once before implement (#832)', () => {
  it('runs the whole suite once before the implement worker starts, and the worker\'s selection is not whole (AC1)', async () => {
    const root = await project();
    const order = [];
    let artifact = null;
    const { controller, notes } = controllerAt(root, { order, atWorker: async () => {
      order.push(`runs at worker start: ${runs(root).length}`);
      artifact = await runSteeringValidations({ projectRoot: root, issue: 7, baseRef: 'main', stage: 'implement' });
    } });
    await expect(controller.implement()).rejects.toMatchObject({ reasonCode: 'fixture_done' });
    expect(order).toEqual(['worker', 'runs at worker start: 1']);
    const [first] = runs(root);
    expect(first).toEqual({ args: [], all: '1' });
    expect(Object.keys(readTestMap(root).tests).sort()).toEqual(['tests/app.test.js', 'tests/other.test.js']);
    expect(readTestMap(root).tests['tests/app.test.js'].deps).toEqual(['src/app.js', 'tests/app.test.js']);
    const selection = artifact.results.find((result) => result.id === 'unit.tests').selection;
    expect(selection.reason).not.toBe('whole');
    expect(JSON.stringify(artifact)).not.toMatch(/no_test_map/);
    expect(runs(root).slice(1).every((run) => run.all === null)).toBe(true);
    expect(notes.join('\n')).toMatch(/#7: recording the test map: whole-suite coverage run/);
    expect(notes.join('\n')).toMatch(/#7: test map recorded: 2 tests/);
  });

  it('lets one of several controllers run the suite while the others wait and then use its map (AC2)', async () => {
    const root = await project({ plan: { wait: true } });
    const { results, waited } = await controllers(root, 3);
    expect(runs(root)).toHaveLength(1);
    expect(waited).toBe(2);
    expect(results.map((result) => result.worker)).toEqual([true, true, true]);
    expect(results.map((result) => result.reasonCode)).toEqual(['fixture_done', 'fixture_done', 'fixture_done']);
    expect(mapRecorded(readTestMap(root))).toBe(true);
  }, 60_000);

  it('runs nothing when the map is recorded, there is no coverage command, or the project selects no tests (AC3)', async () => {
    const recorded = await project();
    recordTestMap(recorded, [{ id: 'tests/app.test.js', file: 'tests/app.test.js', lines: { 'src/app.js': [] }, dependenciesKnown: true }]);
    const cases = [recorded, await project({ coverage: false }), await project({ selects: false })];
    for (const root of cases) {
      const { controller, order } = controllerAt(root);
      await expect(controller.implement()).rejects.toMatchObject({ reasonCode: 'fixture_done' });
      expect(order).toEqual(['worker']);
      expect(runs(root)).toEqual([]);
    }
    expect(await ensureTestMap({ projectRoot: recorded })).toMatchObject({ status: 'present', waited: false });
    expect(await ensureTestMap({ projectRoot: cases[1] })).toMatchObject({ status: 'not_needed' });
    expect(await ensureTestMap({ projectRoot: cases[2] })).toMatchObject({ status: 'not_needed' });
  });

  it('stops every controller with test_map_failed after one run that wrote no report (AC4)', async () => {
    const root = await project({ plan: { wait: true, fail: true } });
    const { results } = await controllers(root, 2);
    expect(runs(root)).toHaveLength(1);
    expect(results.map((result) => result.worker)).toEqual([false, false]);
    expect(results.map((result) => result.reasonCode)).toEqual(['test_map_failed', 'test_map_failed']);
    expect(mapRecorded(readTestMap(root))).toBe(false);
    // A controller started after that failure is not held by it: it runs the suite again.
    write(root, 'tools/coverage-plan.json', JSON.stringify({ tests: TESTS }));
    const { controller } = controllerAt(root);
    await expect(controller.implement()).rejects.toMatchObject({ reasonCode: 'fixture_done' });
    expect(runs(root)).toHaveLength(2);
    expect(mapRecorded(readTestMap(root))).toBe(true);
  }, 60_000);
});
