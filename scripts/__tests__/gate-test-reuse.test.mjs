// The pre-merge gate reruns only the checks a small fix can affect after a passed gate (#778): @SCN001-@SCN008 of
// feature.gherkin. A passed result carries to a later head when nothing it declares changed (AC1, AC2); a selected test
// and its coverage are reused when the change cannot affect them (AC3 to AC6); the preview and the artifact list the
// reuse (AC7). The coverage command here reports only the tests it is given, as a per-test run does.
import { afterEach, describe, expect, it, jest } from '@jest/globals';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { applySteeringPlan, createInitializePlan } from '../sdlc-steering.mjs';
import { runSteeringValidations } from '../../src/sdlc-verification-runtime.mjs';
import { testReusePath } from '../../src/sdlc-test-reuse.mjs';
import { matches } from '../../src/sdlc-glob.mjs';
import { CHILD_PROCESS_MARKER_ENV, FILE_READS_LOG_ENV, jestArguments, main as coverageMain, readPaths, runJest, toolFiles } from '../jest-per-test-coverage.mjs';

const scriptsDir = fileURLToPath(new URL('..', import.meta.url));
const repoDir = path.dirname(scriptsDir);
const roots = [];
let answer = null;
const providerRequests = [];
afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
  answer = null;
  providerRequests.length = 0;
  delete globalThis.__nmg778Provider;
});

const runSelection = () => ({ status: 0, stdout: JSON.stringify({ type: 'result', structured_output: answer }) });
const acquireSlot = async () => ({ slot: 1, waitedMs: 0, release: () => {} });
const git = (root, ...args) => {
  const result = spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  if (result.status !== 0) throw new Error(result.stderr || result.stdout);
  return result.stdout.trim();
};
// Records the test ids it was given, and exits 1 while a `fail-tests` marker exists.
const RECORD_ARGS = "const fs=require('node:fs');fs.writeFileSync('ran.json',JSON.stringify(process.argv.slice(1)));process.exitCode=fs.existsSync('fail-tests')?1:0";
// Records the ids it was given and prints the prepared report keeping only those tests; exits 1 while `fail-coverage` exists.
const COVERAGE_BY_ID = "const fs=require('node:fs');const ids=process.argv.slice(1);fs.writeFileSync('coverage-args.json',JSON.stringify(ids));fs.writeFileSync('coverage-env.json',JSON.stringify(process.env.NMG_SDLC_COVERAGE_DEPENDENCIES??null));if(fs.existsSync('fail-coverage'))process.exit(1);const r=JSON.parse(fs.readFileSync('coverage-report.json','utf8'));r.tests=r.tests.filter((t)=>ids.some((i)=>i.split('::')[0]===t.id));process.stdout.write(JSON.stringify(r))";
const tests = { id: 'unit.tests', provider: 'builtin.command', required: true, when: { kind: 'always' }, tier: 'change',
  config: { program: process.execPath, args: ['-e', RECORD_ARGS], cwd: '.', env: [] } };
const site = { id: 'site.smoke', provider: 'project.site', required: true, when: { kind: 'always' }, config: {} };
const plain = { id: 'lint', provider: 'project.site', required: true, when: { kind: 'always' }, config: {} };
const scoped = (id, include) => ({ id, provider: 'project.site', required: true, when: { kind: 'changed_paths', include }, config: {} });
const EXTENSION = `export const extension = Object.freeze({ schemaVersion: 1, id: 'test.site',
  providers: Object.freeze({ 'project.site': (request) => globalThis.__nmg778Provider(request) }) });\n`;
const IGNORED = ['.nmg-sdlc/', 'ran.json', 'coverage-args.json', 'coverage-env.json', 'coverage-report.json', 'fail-tests', 'fail-coverage'];
const DEFAULT_SELECTION = { docPaths: ['docs/**'], fallbackPaths: ['package.json'] };

/** A committed project on branch `work`, with unit.tests opted into the selection, site.smoke bound to the `site` surface. */
async function project({ selection = DEFAULT_SELECTION, validations = [], baseline = {} } = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'nmg-778-gate-')));
  roots.push(root);
  fs.mkdirSync(path.join(root, 'specs', '42-test'), { recursive: true });
  for (const name of ['requirements.md', 'design.md', 'tasks.md', 'feature.gherkin']) fs.writeFileSync(path.join(root, 'specs', '42-test', name), `${name}\n`);
  fs.writeFileSync(path.join(root, '.gitignore'), `${IGNORED.join('\n')}\n`);
  await applySteeringPlan(root, createInitializePlan(root, { validations: [] }));
  fs.mkdirSync(path.join(root, 'steering/extensions'), { recursive: true });
  fs.writeFileSync(path.join(root, 'steering/extensions/site.mjs'), EXTENSION);
  fs.writeFileSync(path.join(root, 'steering/test-coverage.json'), `${JSON.stringify({ version: 1,
    suite: { program: process.execPath, args: ['-e', '0'] }, coverage: { program: process.execPath, args: ['-e', COVERAGE_BY_ID] } }, null, 2)}\n`);
  const file = path.join(root, 'steering/manifest.json');
  const manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
  manifest.extensions = [{ id: 'test.site', path: 'steering/extensions/site.mjs', providers: ['project.site'] }];
  manifest.validations = [{ ...tests, selection: true }, ...validations, site, plain];
  manifest.selection = selection;
  manifest.surfaces = [{ id: 'app', sources: ['src/**'] }, { id: 'site', sources: ['site/**'], validations: ['site.smoke'] }, { id: 'other', sources: ['other/**'] }];
  fs.writeFileSync(file, `${JSON.stringify(manifest, null, 2)}\n`);
  for (const [name, text] of Object.entries({ 'tests/app.test.js': '// app test\n', ...baseline })) {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), text);
  }
  git(root, 'init', '-b', 'main');
  git(root, 'config', 'user.email', 'test@example.com');
  git(root, 'config', 'user.name', 'Test');
  git(root, 'add', '.');
  git(root, 'commit', '-m', 'baseline');
  git(root, 'checkout', '-b', 'work');
  globalThis.__nmg778Provider = (request) => {
    providerRequests.push(JSON.parse(JSON.stringify(request)));
    return { schemaVersion: 1, status: 'passed', summary: 'ok', identity: request.identity, evidence: [{ kind: 'test', summary: 'ok' }] };
  };
  return root;
}
/** Commits one file change on the work branch. */
const change = (root, file, content = 'one\ntwo\n') => {
  fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  fs.writeFileSync(path.join(root, file), content);
  git(root, 'add', '.');
  git(root, 'commit', '-m', `change ${file}`);
};
// A coverage command that answers NMG_SDLC_COVERAGE_DEPENDENCIES reports `dependenciesKnown` on every test (#778).
const testEntry = (id, lines) => ({ id, file: id, lines, branches: [], outcomes: [], dependenciesKnown: true });
const writeReport = (root, entries, executableLines = []) => fs.writeFileSync(path.join(root, 'coverage-report.json'), JSON.stringify({ version: 1, executableLines, tests: entries }));
const verify = (root, extra = {}) => runSteeringValidations({ projectRoot: root, issue: 42, specDir: path.join(root, 'specs/42-test'), baseRef: 'main',
  verificationRunId: 'run-1', runSelection, models: {}, acquireSlot, ...extra });
const ranWith = (root) => (fs.existsSync(path.join(root, 'ran.json')) ? JSON.parse(fs.readFileSync(path.join(root, 'ran.json'), 'utf8')) : null);
const coverageArgs = (root) => (fs.existsSync(path.join(root, 'coverage-args.json')) ? JSON.parse(fs.readFileSync(path.join(root, 'coverage-args.json'), 'utf8')) : null);
const ranIds = () => providerRequests.map((request) => request.validationId);
/** Forgets what the last run executed, before the next run is observed. */
const reset = (root) => {
  for (const name of ['ran.json', 'coverage-args.json']) fs.rmSync(path.join(root, name), { force: true });
  providerRequests.length = 0;
};
const byId = (artifact) => Object.fromEntries(artifact.results.map((result) => [result.id, result]));
const TIMEOUT = 30_000;
const TWO = ['tests/app.test.js', 'tests/other.test.js'];

/**
 * A project whose first gate passes with two selected tests: app covers src/a.mjs and other covers src/b.mjs, each
 * changed on the work branch.
 */
async function gatedProject(extra = {}) {
  const root = await project({ baseline: { 'tests/other.test.js': '// other\n' }, ...extra });
  change(root, 'src/a.mjs', 'a();\n');
  change(root, 'src/b.mjs', 'b();\n');
  answer = { mode: 'selected', tests: TWO, surfaces: ['app'] };
  writeReport(root, [testEntry('tests/app.test.js', ['src/a.mjs:1']), testEntry('tests/other.test.js', ['src/b.mjs:1'])], ['src/a.mjs:1', 'src/b.mjs:1']);
  return root;
}

describe('@SCN001 a changed fallback path outside a validation\'s declared paths carries its result (#778 AC1)', () => {
  it('@SCN001 carries the validation, names the head it came from, and runs no test for it', async () => {
    const root = await project({ selection: { docPaths: ['docs/**'], fallbackPaths: ['build.json'] }, validations: [scoped('web.tests', ['web/**'])] });
    change(root, 'web/a.js', 'a();\n');
    answer = { mode: 'selected', tests: ['tests/app.test.js'], surfaces: ['app'] };
    writeReport(root, [testEntry('tests/app.test.js', ['web/a.js:1'])], ['web/a.js:1']);
    const first = await verify(root);
    expect(first.ceiling).toBeNull();
    expect(byId(first)['web.tests'].effectiveStatus).toBe('passed');
    reset(root);
    change(root, 'build.json', '{"a":1}\n');
    const explained = [];
    const second = await verify(root, { verificationRunId: 'run-2', onExplain: (text) => explained.push(text) });
    expect(second.ceiling).toBeNull();
    expect(byId(second)['web.tests']).toMatchObject({ effectiveStatus: 'passed', carried: { fromHeadSha: first.identity.headSha } });
    expect(ranIds()).not.toContain('web.tests');
    expect(explained[0].split('\n')).toContain(`  web.tests: carried: passed at ${first.identity.headSha}, nothing it depends on changed`);
  }, TIMEOUT);
});

describe('@SCN001 this repository declares the toolchain files its path-scoped validations run under (#778 AC1)', () => {
  // A changed fallback path now stops only the carries of the validations that declare it, so each path-scoped validation
  // of this repository names the lockfile, runner configuration and imported files it runs under.
  const manifest = JSON.parse(fs.readFileSync(path.join(repoDir, 'steering', 'manifest.json'), 'utf8'));
  const include = (id) => manifest.validations.find((entry) => entry.id === id).when.include;
  it.each([
    ['repository.skill-inventory-tests', ['scripts/package.json', 'scripts/package-lock.json', 'scripts/jest.config.mjs',
      'scripts/jest-global-setup.mjs', 'scripts/jest-global-teardown.mjs', 'scripts/plugin-controller-path.mjs']],
    ['repository.skill-inventory', ['scripts/plugin-controller-path.mjs']],
    ['repository.skill-inventory-fresh', ['scripts/plugin-controller-path.mjs']],
    ['repository.plugin-tests', ['tsconfig.json', 'hooks/register.test.ts', 'src/execute-host.mjs', 'src/stage-models.mjs']],
  ])('@SCN001 %s depends on the files its command runs under', (id, files) => {
    for (const file of files) expect([id, file, matches(file, include(id))]).toEqual([id, file, true]);
  });
});

describe('@SCN002 a validation that declares nothing runs again (#778 AC2)', () => {
  it('@SCN002 runs the validation again when a path that is not documentation changed', async () => {
    const root = await project();
    change(root, 'src/a.mjs', 'a();\n');
    answer = { mode: 'selected', tests: ['tests/app.test.js'], surfaces: ['app'] };
    writeReport(root, [testEntry('tests/app.test.js', ['src/a.mjs:1'])], ['src/a.mjs:1']);
    const first = await verify(root);
    expect(first.ceiling).toBeNull();
    reset(root);
    change(root, 'src/a.mjs', 'a2();\n');
    const second = await verify(root, { verificationRunId: 'run-2' });
    expect(second.ceiling).toBeNull();
    expect(ranIds()).toContain('lint');
    expect(byId(second).lint.carried).toBeUndefined();
  }, TIMEOUT);
});

describe('@SCN003 only the affected selected tests run again (#778 AC3)', () => {
  it('@SCN003 runs in the validation and the coverage command only the test the change affects, and reuses the other', async () => {
    const root = await gatedProject();
    const first = await verify(root);
    expect(first.ceiling).toBeNull();
    reset(root);
    change(root, 'src/a.mjs', 'a2();\n');
    const second = await verify(root, { verificationRunId: 'run-2' });
    expect(second.ceiling).toBeNull();
    expect(ranWith(root)).toEqual(['tests/app.test.js']);
    expect(coverageArgs(root)).toEqual(['tests/app.test.js']);
    expect(byId(second)['unit.tests'].tests).toEqual({ ran: ['tests/app.test.js'], reused: ['tests/other.test.js'] });
    expect(second.selection.reuse).toMatchObject({ fromHeadSha: first.identity.headSha, run: ['tests/app.test.js'],
      reused: [{ test: 'tests/other.test.js', fromHeadSha: first.identity.headSha }], doubt: null });
  }, TIMEOUT);
});

describe('@SCN003 reuse across a carried gate and a whole carry (#778 AC3)', () => {
  it('@SCN003 keeps the record at the head a whole-gate carry names, so the next small fix still reuses', async () => {
    const root = await gatedProject({ selection: { docPaths: ['docs/**', 'specs/**'], fallbackPaths: ['package.json'] } });
    expect((await verify(root)).ceiling).toBeNull();
    reset(root);
    // The verification report is no change any test reads, so the record moves with the whole carry.
    change(root, 'specs/42-test/verification-report.md', 'report\n');
    const carried = await verify(root, { verificationRunId: 'run-2' });
    expect(carried.carried).toBeDefined();
    const record = JSON.parse(fs.readFileSync(testReusePath(root, 42), 'utf8'));
    expect(record.headSha).toBe(carried.identity.headSha);
    reset(root);
    change(root, 'src/a.mjs', 'a2();\n');
    const third = await verify(root, { verificationRunId: 'run-3' });
    expect(third.ceiling).toBeNull();
    expect(third.selection.reuse).toMatchObject({ fromHeadSha: carried.identity.headSha, run: ['tests/app.test.js'], doubt: null });
    expect(ranWith(root)).toEqual(['tests/app.test.js']);
    reset(root);
    // A whole carry of that gate runs and reuses no test at its head, so its artifact lists no reuse of the run it carries.
    change(root, 'specs/42-test/verification-report.md', 'report 2\n');
    const fourth = await verify(root, { verificationRunId: 'run-4' });
    expect(fourth.carried).toMatchObject({ fromHeadSha: third.identity.headSha });
    expect(fourth.selection).toMatchObject({ mode: 'selected' });
    expect(fourth.selection.reuse).toBeUndefined();
  }, TIMEOUT);

  it('@SCN003 removes the record when a whole-gate carry crosses a file a recorded test covered, so the next fix reuses nothing', async () => {
    const root = await project({ baseline: { 'docs/guide.mjs': 'g();\n', 'tests/other.test.js': '// other\n' } });
    change(root, 'src/a.mjs', 'a();\n');
    answer = { mode: 'selected', tests: TWO, surfaces: ['app'] };
    writeReport(root, [testEntry('tests/app.test.js', ['src/a.mjs:1']), testEntry('tests/other.test.js', ['docs/guide.mjs:1'])],
      ['src/a.mjs:1', 'docs/guide.mjs:1']);
    expect((await verify(root)).ceiling).toBeNull();
    reset(root);
    // A documentation change alone carries the whole gate, but the record's hit in it no longer sits where it says.
    change(root, 'docs/guide.mjs', '\ng();\n');
    const carried = await verify(root, { verificationRunId: 'run-2' });
    expect(carried.carried).toBeDefined();
    expect(fs.existsSync(testReusePath(root, 42))).toBe(false);
    reset(root);
    change(root, 'src/a.mjs', 'a2();\n');
    writeReport(root, [testEntry('tests/app.test.js', ['src/a.mjs:1']), testEntry('tests/other.test.js', ['docs/guide.mjs:2'])],
      ['src/a.mjs:1', 'docs/guide.mjs:2']);
    const third = await verify(root, { verificationRunId: 'run-3' });
    expect(third.ceiling).toBeNull();
    expect(third.selection.reuse).toBeUndefined();
    expect(ranWith(root)).toEqual(TWO);
  }, TIMEOUT);

  it('@SCN003 removes the record when a whole-gate carry crosses a documentation file, so a test that reads it as data runs after the next fix', async () => {
    const root = await gatedProject();
    expect((await verify(root)).ceiling).toBeNull();
    reset(root);
    change(root, 'docs/notes.md', 'notes\n');
    const carried = await verify(root, { verificationRunId: 'run-2' });
    expect(carried.carried).toBeDefined();
    expect(fs.existsSync(testReusePath(root, 42))).toBe(false);
    reset(root);
    change(root, 'src/a.mjs', 'a2();\n');
    const third = await verify(root, { verificationRunId: 'run-3' });
    expect(third.ceiling).toBeNull();
    expect(ranWith(root)).toEqual(TWO);
  }, TIMEOUT);

  it('@SCN003 records no per-test run for an opted-in validation carried whole', async () => {
    const webUnit = { ...tests, id: 'web.unit', selection: true, when: { kind: 'changed_paths', include: ['web/**'] } };
    const root = await gatedProject({ validations: [webUnit] });
    change(root, 'web/page.js', 'p();\n');
    writeReport(root, [testEntry('tests/app.test.js', ['src/a.mjs:1', 'web/page.js:1']), testEntry('tests/other.test.js', ['src/b.mjs:1'])],
      ['src/a.mjs:1', 'src/b.mjs:1', 'web/page.js:1']);
    const first = await verify(root);
    expect(first.ceiling).toBeNull();
    reset(root);
    change(root, 'src/a.mjs', 'a2();\n');
    const second = await verify(root, { verificationRunId: 'run-2' });
    expect(second.ceiling).toBeNull();
    expect(byId(second)['web.unit']).toMatchObject({ effectiveStatus: 'passed', carried: { fromHeadSha: first.identity.headSha } });
    expect(byId(second)['web.unit'].tests).toBeUndefined();
    expect(byId(second)['unit.tests'].tests).toEqual({ ran: ['tests/app.test.js'], reused: ['tests/other.test.js'] });
  }, TIMEOUT);
});

describe('@SCN004 doubt runs the test (#778 AC4)', () => {
  it('@SCN004 reruns a selected test whose own file changed, and reuses the others', async () => {
    const root = await gatedProject();
    expect((await verify(root)).ceiling).toBeNull();
    reset(root);
    change(root, 'tests/other.test.js', '// other changed\n');
    const second = await verify(root, { verificationRunId: 'run-2' });
    expect(second.ceiling).toBeNull();
    expect(ranWith(root)).toEqual(['tests/other.test.js']);
    expect(second.selection.reuse.rerun).toEqual([{ test: 'tests/other.test.js', reason: 'test_changed' }]);
    expect(second.selection.reuse.reused.map((entry) => entry.test)).toEqual(['tests/app.test.js']);
  }, TIMEOUT);

  it('@SCN004 reruns a selected test the report has no coverage for, and the test that depends on the changed file', async () => {
    const root = await project({ baseline: { 'tests/other.test.js': '// other\n', 'tests/nocov.test.js': '// nocov\n' } });
    change(root, 'src/a.mjs', 'a();\n');
    change(root, 'src/b.mjs', 'b();\n');
    answer = { mode: 'selected', tests: [...TWO, 'tests/nocov.test.js'], surfaces: ['app'] };
    writeReport(root, [testEntry('tests/app.test.js', ['src/a.mjs:1']), testEntry('tests/other.test.js', ['src/b.mjs:1'])], ['src/a.mjs:1', 'src/b.mjs:1']);
    expect((await verify(root)).ceiling).toBeNull();
    reset(root);
    change(root, 'src/b.mjs', 'b2();\n');
    const second = await verify(root, { verificationRunId: 'run-2' });
    expect(second.ceiling).toBeNull();
    expect(ranWith(root)).toEqual(['tests/other.test.js', 'tests/nocov.test.js']);
    expect(second.selection.reuse.rerun).toEqual([
      { test: 'tests/other.test.js', reason: 'depends_on_changed: src/b.mjs' },
      { test: 'tests/nocov.test.js', reason: 'dependencies_unknown' },
    ]);
    expect(second.selection.reuse.reused.map((entry) => entry.test)).toEqual(['tests/app.test.js']);
  }, TIMEOUT);

  it.each([
    ['a null report entry', (record) => { record.tests['tests/other.test.js'].report = [null]; }],
    ['a line range that is not an array', (record) => { record.tests['tests/other.test.js'].report[0].lines = { 'src/b.mjs': 5 }; }],
    ['executable lines that are not ranges', (record) => { record.executableLines = { 'src/a.mjs': 5 }; }],
  ])('@SCN004 reads a record holding %s as no record, reruns every selected test, and keeps the gate free of a runtime error', async (_name, breakRecord) => {
    const root = await gatedProject();
    expect((await verify(root)).ceiling).toBeNull();
    const file = testReusePath(root, 42);
    const record = JSON.parse(fs.readFileSync(file, 'utf8'));
    breakRecord(record);
    fs.writeFileSync(file, JSON.stringify(record));
    reset(root);
    change(root, 'src/a.mjs', 'a2();\n');
    const second = await verify(root, { verificationRunId: 'run-2' });
    expect(second.runtimeError).toBeUndefined();
    expect(second.ceiling).toBeNull();
    expect(second.selection.reuse).toBeUndefined();
    expect(ranWith(root)).toEqual(TWO);
    expect(coverageArgs(root)).toEqual(TWO);
  }, TIMEOUT);

  it('@SCN004 reruns a test whose report says its coverage may miss code it runs, such as code in a child process', async () => {
    const root = await gatedProject();
    // tests/other.test.js runs src/a.mjs in a child process its coverage cannot see: only src/b.mjs is in its lines.
    writeReport(root, [testEntry('tests/app.test.js', ['src/a.mjs:1']), { ...testEntry('tests/other.test.js', ['src/b.mjs:1']), dependenciesKnown: false }],
      ['src/a.mjs:1', 'src/b.mjs:1']);
    expect((await verify(root)).ceiling).toBeNull();
    reset(root);
    change(root, 'src/a.mjs', 'a2();\n');
    const second = await verify(root, { verificationRunId: 'run-2' });
    expect(second.ceiling).toBeNull();
    expect(ranWith(root)).toEqual(TWO);
    expect(coverageArgs(root)).toEqual(TWO);
    // The gate asks for the key, so a command never sends it to a gate that cannot read it.
    expect(JSON.parse(fs.readFileSync(path.join(root, 'coverage-env.json'), 'utf8'))).toBe('1');
    expect(second.selection.reuse).toMatchObject({ doubt: null, reused: [] });
    expect(second.selection.reuse.rerun).toEqual([
      { test: 'tests/app.test.js', reason: 'depends_on_changed: src/a.mjs' },
      { test: 'tests/other.test.js', reason: 'dependencies_unknown' },
    ]);
  }, TIMEOUT);

  it('@SCN004 reuses no test of a coverage command written before #778, which never acknowledges the dependency contract', async () => {
    const root = await gatedProject();
    // An older command never sees NMG_SDLC_COVERAGE_DEPENDENCIES: it reports neither dependenciesKnown nor reads, so a
    // test that drives src/a.mjs in a child process would look as if it depended on src/b.mjs only.
    const older = (id, lines) => ({ id, file: id, lines, branches: [], outcomes: [] });
    writeReport(root, [older('tests/app.test.js', ['src/a.mjs:1']), older('tests/other.test.js', ['src/b.mjs:1'])], ['src/a.mjs:1', 'src/b.mjs:1']);
    expect((await verify(root)).ceiling).toBeNull();
    reset(root);
    change(root, 'src/a.mjs', 'a2();\n');
    const second = await verify(root, { verificationRunId: 'run-2' });
    expect(second.ceiling).toBeNull();
    expect(ranWith(root)).toEqual(TWO);
    expect(coverageArgs(root)).toEqual(TWO);
    expect(second.selection.reuse).toMatchObject({ doubt: null, reused: [] });
    expect(second.selection.reuse.rerun).toEqual([
      { test: 'tests/app.test.js', reason: 'dependencies_unknown' },
      { test: 'tests/other.test.js', reason: 'dependencies_unknown' },
    ]);
  }, TIMEOUT);

  it('@SCN004 reruns a test that listed a directory when a path under it changed', async () => {
    const root = await gatedProject();
    // tests/other.test.js lists src/ (as a test that checks every source file would), which names no single file.
    writeReport(root, [testEntry('tests/app.test.js', ['src/a.mjs:1']), { ...testEntry('tests/other.test.js', ['src/b.mjs:1']), reads: ['src'] }],
      ['src/a.mjs:1', 'src/b.mjs:1']);
    expect((await verify(root)).ceiling).toBeNull();
    reset(root);
    change(root, 'src/a.mjs', 'a2();\n');
    const second = await verify(root, { verificationRunId: 'run-2' });
    expect(second.ceiling).toBeNull();
    expect(ranWith(root)).toEqual(TWO);
    expect(second.selection.reuse.rerun).toEqual([
      { test: 'tests/app.test.js', reason: 'depends_on_changed: src/a.mjs' },
      { test: 'tests/other.test.js', reason: 'depends_on_changed: src/a.mjs' },
    ]);
  }, TIMEOUT);

  it('@SCN004 reruns a test that reads a changed source as text while another selected test imports it', async () => {
    const root = await gatedProject();
    // tests/app.test.js imports src/a.mjs, so it is covered; tests/other.test.js only reads src/a.mjs as text, which
    // leaves no coverage line, and covers src/b.mjs.
    writeReport(root, [testEntry('tests/app.test.js', ['src/a.mjs:1']), { ...testEntry('tests/other.test.js', ['src/b.mjs:1']), reads: ['src/a.mjs'] }],
      ['src/a.mjs:1', 'src/b.mjs:1']);
    expect((await verify(root)).ceiling).toBeNull();
    expect(JSON.parse(fs.readFileSync(testReusePath(root, 42), 'utf8')).tests['tests/other.test.js'].report[0].reads).toEqual(['src/a.mjs']);
    reset(root);
    change(root, 'src/a.mjs', 'a2();\n');
    const second = await verify(root, { verificationRunId: 'run-2' });
    expect(second.ceiling).toBeNull();
    expect(ranWith(root)).toEqual(TWO);
    expect(coverageArgs(root)).toEqual(TWO);
    expect(second.selection.reuse).toMatchObject({ doubt: null, reused: [] });
    expect(second.selection.reuse.rerun).toEqual([
      { test: 'tests/app.test.js', reason: 'depends_on_changed: src/a.mjs' },
      { test: 'tests/other.test.js', reason: 'depends_on_changed: src/a.mjs' },
    ]);
  }, TIMEOUT);

  it.each([
    ['reads a file through readFileSync', `require("node:fs").readFileSync(${JSON.stringify('PROBE')});process.stdout.write("r")`, 'r'],
    ['reads a file through fs.promises.readFile', `require("node:fs/promises").readFile(${JSON.stringify('PROBE')}).then(()=>process.stdout.write("p"))`, 'p'],
    ['reads a file through openSync and readSync', `const fs=require("node:fs");const fd=fs.openSync(${JSON.stringify('PROBE')});fs.readSync(fd,Buffer.alloc(1));fs.closeSync(fd);process.stdout.write("o")`, 'o'],
    ['reads a file through fs.promises.open', `require("node:fs/promises").open(${JSON.stringify('PROBE')}).then((h)=>h.readFile().then(()=>h.close())).then(()=>process.stdout.write("h"))`, 'h'],
    ['copies a file elsewhere through copyFileSync', `const fs=require("node:fs");fs.copyFileSync(${JSON.stringify('PROBE')},${JSON.stringify('PROBE')}+".copy");process.stdout.write("c")`, 'c'],
    ['copies a file elsewhere through fs.promises.cp', `require("node:fs/promises").cp(${JSON.stringify('PROBE')},${JSON.stringify('PROBE')}+".cp").then(()=>process.stdout.write("k"))`, 'k'],
    ['checks a file through existsSync', `process.stdout.write(String(require("node:fs").existsSync(${JSON.stringify('PROBE')})))`, 'true'],
    ['checks a file through statSync', `process.stdout.write(String(require("node:fs").statSync(${JSON.stringify('PROBE')}).isFile()))`, 'true'],
    ['checks a file through fs.promises.access', `require("node:fs/promises").access(${JSON.stringify('PROBE')}).then(()=>process.stdout.write("a"))`, 'a'],
    ['lists its directory through readdirSync', `const path=require("node:path");process.stdout.write(String(require("node:fs").readdirSync(path.dirname(${JSON.stringify('PROBE')})).length>0))`, 'true', true],
    ['resolves a file through realpathSync.native', `process.stdout.write(String(require("node:fs").realpathSync.native(${JSON.stringify('PROBE')}).length>0))`, 'true'],
    ['resolves a file through fs.promises.realpath', `require("node:fs/promises").realpath(${JSON.stringify('PROBE')}).then(()=>process.stdout.write("rp"))`, 'rp'],
    ['watches a file through watchFile', `const fs=require("node:fs");fs.watchFile(${JSON.stringify('PROBE')},()=>{});fs.unwatchFile(${JSON.stringify('PROBE')});process.stdout.write("w")`, 'w'],
    ['reads a file through new fs.ReadStream', `const fs=require("node:fs");new fs.ReadStream(${JSON.stringify('PROBE')}).on("close",()=>process.stdout.write("s")).resume()`, 's'],
    ['reads a file through a stream class that subclasses fs.ReadStream the legacy way, as graceful-fs does', `const fs=require("node:fs"),R=fs.ReadStream;function S(){return R.apply(this,arguments),this}S.prototype=Object.create(R.prototype);new S(${JSON.stringify('PROBE')}).on("close",()=>process.stdout.write("g")).resume()`, 'g'],
    ['loads it as an env file through process.loadEnvFile', `process.loadEnvFile(${JSON.stringify('PROBE')});process.stdout.write("e")`, 'e'],
    ['reads a file through a symbolic link outside its directory, whose real path is recorded', `const fs=require("node:fs"),l=${JSON.stringify('PROBE')}+".link";fs.symlinkSync(${JSON.stringify('PROBE')},l);fs.readFileSync(l);fs.rmSync(l);process.stdout.write("y")`, 'y'],
    ['lists its directory through fs.promises.opendir', `const path=require("node:path");require("node:fs/promises").opendir(path.dirname(${JSON.stringify('PROBE')})).then((d)=>d.close()).then(()=>process.stdout.write("l"))`, 'l', true],
    // A recursive listing is logged once more with a `*` prefix, so a walk of a directory above the repository is unknown.
    ['lists its directory recursively through readdirSync', `const path=require("node:path");process.stdout.write(String(require("node:fs").readdirSync(path.dirname(${JSON.stringify('PROBE')}),{recursive:true}).length>0))`, 'true', 'recursive'],
    ['watches its directory recursively through fs.watch', `const path=require("node:path");require("node:fs").watch(path.dirname(${JSON.stringify('PROBE')}),{recursive:true}).close();process.stdout.write("rw")`, 'rw', 'recursive'],
  ])('@SCN004 has the repository coverage command record a file a test %s, so its report names the file it read', (_name, code, output, directory = false) => {
    const probe = path.join(scriptsDir, 'jest-child-process-probe.cjs');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nmg-778-reads-'));
    roots.push(dir);
    const log = path.join(dir, 'reads.log');
    const read = path.join(dir, 'source.mjs');
    fs.writeFileSync(read, 'export {};\n');
    const run = spawnSync(process.execPath, ['--require', probe, '-e', code.replaceAll('PROBE', read.replaceAll('\\', '\\\\'))],
      { encoding: 'utf8', env: { ...process.env, NMG_SDLC_FILE_READS_LOG: log } });
    expect(run.status).toBe(0);
    expect(run.stdout).toBe(output);
    const logged = fs.readFileSync(log, 'utf8').split('\n');
    expect(logged).toContain(directory ? dir : read);
    if (directory === 'recursive') expect(logged).toContain(`*${dir}`);
  }, TIMEOUT);

  it.each([
    ['copies a directory, which names no single file it depends on', (dir) => `require("node:fs").cpSync(${JSON.stringify(dir)},${JSON.stringify(dir)}+"-copy",{recursive:true});process.stdout.write("d")`, (dir) => path.join(dir, 'reads.log'), 'd'],
    ['looks up a package.json through module.findPackageJSON, which reads files no wrapped fs call sees', (dir) => `const fs=require("node:fs");fs.writeFileSync(${JSON.stringify(path.join(dir, 'package.json'))},"{}");require("node:module").findPackageJSON(require("node:url").pathToFileURL(${JSON.stringify(path.join(dir, 'source.mjs'))}));process.stdout.write("j")`, (dir) => path.join(dir, 'reads.log'), 'j'],
    ['reads a file the reads log cannot record', (dir) => `require("node:fs").readFileSync(${JSON.stringify(path.join(dir, 'source.mjs'))});process.stdout.write("f")`, (dir) => path.join(dir, 'no-such-dir', 'reads.log'), 'f'],
  ])('@SCN004 has the repository coverage command mark a test that %s, so it is never reused', (_name, code, logOf, output) => {
    const probe = path.join(scriptsDir, 'jest-child-process-probe.cjs');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nmg-778-unknown-'));
    roots.push(dir);
    fs.writeFileSync(path.join(dir, 'source.mjs'), 'export {};\n');
    const marker = path.join(os.tmpdir(), `${path.basename(dir)}-marker`);
    roots.push(marker);
    const run = spawnSync(process.execPath, ['--require', probe, '-e', code(dir)],
      { encoding: 'utf8', env: { ...process.env, [CHILD_PROCESS_MARKER_ENV]: marker, NMG_SDLC_FILE_READS_LOG: logOf(dir) } });
    roots.push(`${dir}-copy`);
    expect(run.status).toBe(0);
    expect(run.stdout).toBe(output);
    expect(fs.existsSync(marker)).toBe(true);
  }, TIMEOUT);

  it('@SCN004 has the repository coverage command refuse a read it can record neither in the reads log nor as a marker, so the test fails', () => {
    const probe = path.join(scriptsDir, 'jest-child-process-probe.cjs');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nmg-778-closed-'));
    roots.push(dir);
    const read = path.join(dir, 'source.mjs');
    fs.writeFileSync(read, 'export {};\n');
    const run = spawnSync(process.execPath, ['--require', probe, '-e', `require("node:fs").readFileSync(${JSON.stringify(read)});process.stdout.write("read")`],
      { encoding: 'utf8', env: { ...process.env, [FILE_READS_LOG_ENV]: path.join(dir, 'gone', 'reads.log'), [CHILD_PROCESS_MARKER_ENV]: path.join(dir, 'gone', 'marker') } });
    expect(run.status).not.toBe(0);
    expect(run.stdout).toBe('');
    expect(run.stderr).toContain('cannot be recorded');
  }, TIMEOUT);

  it.each([
    ['a relative path', '../missing.json', true],
    ['a POSIX absolute path', '/nmg-778/missing.json', true],
    ['a file: URL', 'file:///nmg-778/missing.json', true],
    ['a Windows drive path', 'C:\\nmg-778\\missing.json', true],
    ['a package name', 'nmg-778-missing-package', false],
  ])('@SCN004 has the repository coverage resolver mark a test whose request for %s does not resolve, unless it names a package', (_name, request, marked) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nmg-778-resolve-'));
    roots.push(dir);
    const marker = path.join(dir, 'marker');
    const code = `const r=require(${JSON.stringify(path.join(scriptsDir, 'jest-resolve-probe.cjs'))});`
      + `try{r(${JSON.stringify(request)},{defaultResolver:()=>{throw new Error("none")}})}catch(e){process.stdout.write(e.message)}`;
    const run = spawnSync(process.execPath, ['-e', code],
      { encoding: 'utf8', env: { ...process.env, [FILE_READS_LOG_ENV]: path.join(dir, 'reads.log'), [CHILD_PROCESS_MARKER_ENV]: marker } });
    expect(run.status).toBe(0);
    expect(run.stdout).toBe('none');
    expect(fs.existsSync(marker)).toBe(marked);
  }, TIMEOUT);

  it('@SCN004 has the repository coverage command read a lost reads log, a path under .git, the repository root and a recursive listing above it as unknown reads', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nmg-778-log-'));
    roots.push(dir);
    const log = path.join(dir, 'reads.log');
    expect(readPaths(log)).toBeNull();
    fs.writeFileSync(log, `${path.join(repoDir, 'src', 'data.mjs')}\n`);
    expect(readPaths(log)).toEqual(['src/data.mjs']);
    fs.appendFileSync(log, `${path.join(repoDir, '.git', 'HEAD')}\n`);
    expect(readPaths(log)).toBeNull();
    fs.writeFileSync(log, `${path.join(repoDir, '.gitignore')}\n`);
    expect(readPaths(log)).toEqual(['.gitignore']);
    // A recorded repository path holding a backslash is no path a report's reads may name, so the test's reads are unknown
    // rather than a report the gate refuses whole.
    fs.appendFileSync(log, `${path.join(repoDir, 'fixtures\\x')}\n`);
    expect(readPaths(log)).toBeNull();
    // A plain listing of a directory above the repository reads none of it; a recursive one walked every repository path.
    fs.writeFileSync(log, `${path.dirname(repoDir)}\n*${path.join(repoDir, 'src')}\n${path.join(repoDir, 'src')}\n`);
    expect(readPaths(log)).toEqual(['src']);
    fs.appendFileSync(log, `*${path.dirname(repoDir)}\n${path.dirname(repoDir)}\n`);
    expect(readPaths(log)).toBeNull();
  });

  it.each([
    ['starts no child process', 'process.stdout.write("none")', false, 'none'],
    ['runs code through spawnSync', 'const cp=require("node:child_process");process.stdout.write(cp.spawnSync(process.execPath,["-e","process.stdout.write(\'x\')"],{encoding:"utf8"}).stdout)', true, 'x'],
    ['runs code through a promisified execFile', 'const cp=require("node:child_process");require("node:util").promisify(cp.execFile)(process.execPath,["-e","process.stdout.write(\'y\')"]).then((r)=>process.stdout.write(r.stdout))', true, 'y'],
    ['starts a worker thread', 'const {Worker}=require("node:worker_threads");new Worker("process.exitCode=0",{eval:true}).on("exit",()=>process.stdout.write("w"))', true, 'w'],
    ['forks a cluster worker', 'const fs=require("node:fs"),cluster=require("node:cluster"),w=require("node:path").join(require("node:os").tmpdir(),`nmg-778-worker-${process.pid}.cjs`);fs.writeFileSync(w,"");cluster.setupPrimary({exec:w});cluster.fork().on("exit",()=>{fs.rmSync(w);process.stdout.write("k")})', true, 'k'],
    // fs.globSync exists from Node 22; on an older Node the test starts nothing the marker could miss.
    ['matches files through fs.globSync, which names a pattern and no path', 'const fs=require("node:fs");if(fs.globSync)fs.globSync("*.none");process.stdout.write("g")', typeof fs.globSync === 'function', 'g'],
  ])('@SCN004 has the repository coverage command mark a test that %s, so its report can say its coverage is incomplete', (_name, code, marked, output) => {
    const probe = path.join(scriptsDir, 'jest-child-process-probe.cjs');
    expect(jestArguments('scripts/__tests__/x.test.mjs', '/r.json', '/cov')).toContain(`--setupFiles=${probe}`);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nmg-778-probe-'));
    roots.push(dir);
    const marker = path.join(dir, 'marker');
    const run = spawnSync(process.execPath, ['--require', probe, '-e', code], { encoding: 'utf8', env: { ...process.env, [CHILD_PROCESS_MARKER_ENV]: marker } });
    expect(run.status).toBe(0);
    expect(run.stdout).toBe(output);
    expect(fs.existsSync(marker)).toBe(marked);
  }, TIMEOUT);

  it.each([
    ['asks for the key: every test is reported with dependenciesKnown', '1', true],
    ['does not ask for the key: no test has it', undefined, false],
  ])('@SCN004 has the repository coverage command report a test that started a child process, and the repository files a test read, when the gate %s', (_name, asked, reported) => {
    const saved = process.env.NMG_SDLC_COVERAGE_DEPENDENCIES;
    const savedExitCode = process.exitCode;
    if (asked === undefined) delete process.env.NMG_SDLC_COVERAGE_DEPENDENCIES; else process.env.NMG_SDLC_COVERAGE_DEPENDENCIES = asked;
    const written = [];
    const write = jest.spyOn(process.stdout, 'write').mockImplementation((text) => { written.push(String(text)); return true; });
    try {
      // A Jest run of each test file, faked: `spawns` starts a child process, so the probe creates its marker; `quiet` does not.
      const fakeJest = (_program, args, options) => {
        const option = (name) => args.find((arg) => arg.startsWith(`--${name}=`)).slice(name.length + 3);
        const marker = options.env[CHILD_PROCESS_MARKER_ENV];
        if (args.at(-1).includes('spawns') && marker) fs.writeFileSync(marker, 'child process\n');
        // `lists` lists the repository root itself, which stands for every file: its reads cannot be named.
        if (args.at(-1).includes('lists') && options.env[FILE_READS_LOG_ENV]) fs.writeFileSync(options.env[FILE_READS_LOG_ENV], `${repoDir}\n`);
        // `quiet` reads a repository source as text, a file outside the repository and an installed module: only the source is reported.
        const readsLog = options.env[FILE_READS_LOG_ENV];
        if (args.at(-1).includes('quiet') && readsLog) {
          fs.writeFileSync(readsLog, [path.join(repoDir, 'src', 'data.mjs'), path.join(os.tmpdir(), 'elsewhere.mjs'),
            path.join(scriptsDir, 'node_modules', 'x.js'), path.join(repoDir, 'src', 'data.mjs'), ''].join('\n'));
        }
        fs.writeFileSync(option('outputFile'), JSON.stringify({ success: true, testResults: [{ assertionResults: [{ title: 'works', status: 'passed' }] }] }));
        fs.mkdirSync(option('coverageDirectory'), { recursive: true });
        fs.writeFileSync(path.join(option('coverageDirectory'), 'coverage-final.json'), '{}');
        return { status: 0, stdout: '', stderr: '' };
      };
      // Every test but `lost` has the reads log the setup file creates as it loads; `lost` lost it, so its reads are unknown.
      const runFake = (program, args, options) => {
        if (!args.at(-1).includes('lost') && options.env[FILE_READS_LOG_ENV]) fs.appendFileSync(options.env[FILE_READS_LOG_ENV], '');
        return fakeJest(program, args, options);
      };
      coverageMain(['scripts/__tests__/spawns.test.mjs', 'scripts/__tests__/quiet.test.mjs', 'scripts/__tests__/lists.test.mjs',
        'scripts/__tests__/lost.test.mjs'], { run: (file, tmp) => runJest(file, tmp, runFake) });
    } finally {
      write.mockRestore();
      if (saved === undefined) delete process.env.NMG_SDLC_COVERAGE_DEPENDENCIES; else process.env.NMG_SDLC_COVERAGE_DEPENDENCIES = saved;
    }
    expect(process.exitCode ?? 0).toBe(0);
    process.exitCode = savedExitCode;
    const report = JSON.parse(written.join(''));
    expect(report.tests.map((test) => [test.id, test.dependenciesKnown, test.reads])).toEqual([
      ['scripts/__tests__/spawns.test.mjs', reported ? false : undefined, reported ? toolFiles() : undefined],
      // The command's own files are among every test's reads, so a change to them reruns every test (#778).
      ['scripts/__tests__/quiet.test.mjs', reported ? true : undefined, reported ? [...toolFiles(), 'src/data.mjs'].sort() : undefined],
      ['scripts/__tests__/lists.test.mjs', reported ? false : undefined, undefined],
      ['scripts/__tests__/lost.test.mjs', reported ? false : undefined, undefined],
    ]);
    if (reported) expect(toolFiles()).toEqual(expect.arrayContaining(['scripts/jest-per-test-coverage.mjs', 'scripts/jest-child-process-probe.cjs',
      'scripts/jest-resolve-probe.cjs', 'scripts/jest.config.mjs', 'scripts/test-coverage.mjs', 'scripts/package-lock.json']));
  }, TIMEOUT);

  it('@SCN004 keeps a passing gate passing when its record cannot be written, and the next run reuses nothing', async () => {
    const root = await gatedProject();
    // A directory where the record belongs makes its write fail, as a full disk or a read-only directory would.
    fs.mkdirSync(testReusePath(root, 42), { recursive: true });
    const first = await verify(root);
    expect(first.runtimeError).toBeUndefined();
    expect(first.ceiling).toBeNull();
    reset(root);
    change(root, 'src/a.mjs', 'a2();\n');
    const second = await verify(root, { verificationRunId: 'run-2' });
    expect(second.ceiling).toBeNull();
    expect(second.selection.reuse).toBeUndefined();
    expect(ranWith(root)).toEqual(TWO);
  }, TIMEOUT);

  it('@SCN004 runs every selected test again when a configuration file (a selection fallback path) changed', async () => {
    const root = await gatedProject({ selection: { docPaths: ['docs/**'], fallbackPaths: ['config/**'] } });
    expect((await verify(root)).ceiling).toBeNull();
    reset(root);
    change(root, 'config/x.json', '{"a":1}\n');
    const second = await verify(root, { verificationRunId: 'run-2' });
    expect(second.ceiling).toBeNull();
    expect(ranWith(root)).toEqual(TWO);
    expect(second.selection.reuse).toMatchObject({ reused: [], doubt: 'configuration_changed: config/x.json' });
  }, TIMEOUT);

  it.each([
    ['names as an argument', [], 'tools/coverage.cjs', `process.argv.splice(1, 1);${COVERAGE_BY_ID};0\n`],
    // An option that carries its file after `=` names that file as well.
    ['names after an option\'s =', ['--config=tools/coverage.json'], 'tools/coverage.json', '{"changed":true}\n'],
  ])('@SCN004 runs every selected test again when a file the coverage command %s changed, even while a selected test imports it', async (_name, extra, changed, content) => {
    // The coverage command is a repository file that steering/test-coverage.json names.
    const root = await project({ baseline: { 'tests/other.test.js': '// other\n', 'tools/coverage.json': '{}\n',
      'tools/coverage.cjs': `process.argv.splice(1, ${1 + extra.length});${COVERAGE_BY_ID}\n`,
      'steering/test-coverage.json': `${JSON.stringify({ version: 1, suite: { program: process.execPath, args: ['-e', '0'] },
        coverage: { program: process.execPath, args: ['tools/coverage.cjs', ...extra] } }, null, 2)}\n` } });
    change(root, 'src/a.mjs', 'a();\n');
    change(root, 'src/b.mjs', 'b();\n');
    answer = { mode: 'selected', tests: TWO, surfaces: ['app'] };
    // tests/app.test.js imports the coverage command's own files in-process, so the report knows them.
    writeReport(root, [testEntry('tests/app.test.js', ['src/a.mjs:1', 'tools/coverage.cjs:1', 'tools/coverage.json:1']), testEntry('tests/other.test.js', ['src/b.mjs:1'])],
      ['src/a.mjs:1', 'src/b.mjs:1', 'tools/coverage.cjs:1', 'tools/coverage.json:1']);
    expect((await verify(root)).ceiling).toBeNull();
    expect(coverageArgs(root)).toEqual(TWO);
    reset(root);
    change(root, changed, content);
    const second = await verify(root, { verificationRunId: 'run-2' });
    expect(second.ceiling).toBeNull();
    expect(ranWith(root)).toEqual(TWO);
    expect(coverageArgs(root)).toEqual(TWO);
    expect(second.selection.reuse).toMatchObject({ reused: [], doubt: `configuration_changed: ${changed}` });
  }, TIMEOUT);

  it.each([
    ['a documentation file', { 'docs/readme.md': 'readme\n' }, 'docs/readme.md'],
    // The version step: VERSION (a documentation path here) and its package.json mirror, whose whole change is the version.
    ['the version step', { VERSION: '1.0.1\n', 'package.json': '{"version":"1.0.1"}\n' }, 'VERSION'],
  ])('@SCN004 runs every selected test again when %s, which no test covered, changed beside code, since a test may read it as data', async (_name, files, unknown) => {
    const root = await gatedProject({ selection: { docPaths: ['docs/**', 'VERSION'], fallbackPaths: ['package.json'] },
      baseline: { 'tests/other.test.js': '// other\n', VERSION: '1.0.0\n', 'package.json': '{"version":"1.0.0"}\n' } });
    expect((await verify(root)).ceiling).toBeNull();
    reset(root);
    for (const [file, content] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
      fs.writeFileSync(path.join(root, file), content);
    }
    change(root, 'src/a.mjs', 'a2();\n');
    const second = await verify(root, { verificationRunId: 'run-2' });
    expect(second.ceiling).toBeNull();
    expect(ranWith(root)).toEqual(TWO);
    expect(coverageArgs(root)).toEqual(TWO);
    expect(second.selection.reuse).toMatchObject({ reused: [], doubt: `unknown_changed_path: ${unknown}` });
    if (files['package.json']) expect(second.selection.versionOnlyPaths).toEqual(['package.json']);
  }, TIMEOUT);

  it('@SCN004 runs the real coverage command over a Jest test that imports spawnSync from node:child_process, and reports dependenciesKnown false', () => {
    // A throwaway copy of the coverage command and the Jest setup it loads, outside this repository, so no other test
    // or scan of scripts/ ever sees the fixture tests; it shares this repository's installed Jest.
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'nmg-778-coverage-')));
    roots.push(root);
    fs.mkdirSync(path.join(root, 'scripts', '__tests__'), { recursive: true });
    fs.mkdirSync(path.join(root, 'src'));
    for (const name of ['jest-per-test-coverage.mjs', 'jest-child-process-probe.cjs', 'jest-resolve-probe.cjs', 'plugin-controller-path.mjs', 'test-coverage.mjs',
      'jest.config.mjs', 'jest-global-setup.mjs', 'jest-global-teardown.mjs', 'package.json']) fs.copyFileSync(path.join(scriptsDir, name), path.join(root, 'scripts', name));
    fs.copyFileSync(path.join(repoDir, 'src', 'test-coverage.mjs'), path.join(root, 'src', 'test-coverage.mjs'));
    // A junction needs no symlink privilege on Windows; elsewhere the type is ignored.
    fs.symlinkSync(path.join(scriptsDir, 'node_modules'), path.join(root, 'scripts', 'node_modules'), 'junction');
    fs.writeFileSync(path.join(root, 'src', 'data.mjs'), 'export const data = 1;\n');
    fs.writeFileSync(path.join(root, 'scripts/__tests__/reads.test.mjs'), "import { it, expect } from '@jest/globals';\nimport { readFileSync } from 'node:fs';\n"
      + "it('reads', () => { expect(readFileSync(new URL('../../src/data.mjs', import.meta.url), 'utf8')).toContain('data'); });\n");
    fs.writeFileSync(path.join(root, 'scripts/__tests__/spawns.test.mjs'), "import { it, expect } from '@jest/globals';\nimport { spawnSync } from 'node:child_process';\n"
      + "it('spawns', () => { expect(spawnSync(process.execPath, ['-e', '0']).status).toBe(0); });\n");
    fs.writeFileSync(path.join(root, 'scripts/__tests__/quiet.test.mjs'), "import { it, expect } from '@jest/globals';\nit('quiet', () => { expect(1).toBe(1); });\n");
    // `resolves` only resolves a file and loads a JSON module, which Jest reads through its own file system; `missing`
    // resolves a relative file that does not exist, which no path list can name.
    fs.writeFileSync(path.join(root, 'src', 'config.json'), '{"data":1}\n');
    fs.writeFileSync(path.join(root, 'src', 'shape.json'), '{"shape":1}\n');
    fs.writeFileSync(path.join(root, 'scripts/__tests__/resolves.test.mjs'), "import { it, expect } from '@jest/globals';\nimport { createRequire } from 'node:module';\n"
      + "const require = createRequire(import.meta.url);\n"
      + "it('resolves', () => { expect(require.resolve('../../src/config.json')).toContain('config.json'); expect(require('../../src/shape.json').shape).toBe(1); });\n");
    fs.writeFileSync(path.join(root, 'scripts/__tests__/missing.test.mjs'), "import { it, expect } from '@jest/globals';\nimport { createRequire } from 'node:module';\n"
      + "it('missing', () => { expect(() => createRequire(import.meta.url).resolve('../../src/none.json')).toThrow(); });\n");
    const run = spawnSync(process.execPath, ['scripts/jest-per-test-coverage.mjs', 'scripts/__tests__/spawns.test.mjs', 'scripts/__tests__/quiet.test.mjs',
      'scripts/__tests__/reads.test.mjs', 'scripts/__tests__/resolves.test.mjs', 'scripts/__tests__/missing.test.mjs'],
    { cwd: root, encoding: 'utf8', env: { ...process.env, NMG_SDLC_COVERAGE_DEPENDENCIES: '1' } });
    expect(run.status).toBe(0);
    const report = JSON.parse(run.stdout);
    expect(report.tests.map((test) => [test.id, test.dependenciesKnown])).toEqual([
      ['scripts/__tests__/spawns.test.mjs', false],
      ['scripts/__tests__/quiet.test.mjs', true],
      ['scripts/__tests__/reads.test.mjs', true],
      ['scripts/__tests__/resolves.test.mjs', true],
      ['scripts/__tests__/missing.test.mjs', false],
    ]);
    const resolvedReads = report.tests.find((test) => test.id === 'scripts/__tests__/resolves.test.mjs').reads;
    expect(resolvedReads).toEqual(expect.arrayContaining(['src/config.json', 'src/shape.json']));
    // The coverage command's own files are among every test's reads, so a change to them reruns every test.
    expect(report.tests.find((test) => test.id === 'scripts/__tests__/quiet.test.mjs').reads)
      .toEqual(expect.arrayContaining(['scripts/jest-per-test-coverage.mjs', 'scripts/jest-child-process-probe.cjs', 'scripts/jest-resolve-probe.cjs']));
    // The source read as text is among the reads of the test that read it, and of no other test.
    const readsOf = Object.fromEntries(report.tests.map((test) => [test.id, test.reads ?? []]));
    expect(readsOf['scripts/__tests__/reads.test.mjs']).toContain('src/data.mjs');
    expect(readsOf['scripts/__tests__/quiet.test.mjs']).not.toContain('src/data.mjs');
    expect(readsOf['scripts/__tests__/spawns.test.mjs']).not.toContain('src/data.mjs');
  }, 120_000);

  it('@SCN004 keeps each report entry once when two selected ids name one test file, across reusing gates', async () => {
    const root = await gatedProject();
    answer = { mode: 'selected', tests: ['tests/app.test.js::A', 'tests/app.test.js::B', 'tests/other.test.js'], surfaces: ['app'] };
    expect((await verify(root)).ceiling).toBeNull();
    for (const [run, content] of [['run-2', 'b2();\n'], ['run-3', 'b3();\n']]) {
      reset(root);
      change(root, 'src/b.mjs', content);
      const next = await verify(root, { verificationRunId: run });
      expect(next.ceiling).toBeNull();
      expect(next.selection.reuse).toMatchObject({ run: ['tests/other.test.js'], doubt: null });
      const record = JSON.parse(fs.readFileSync(testReusePath(root, 42), 'utf8'));
      expect(record.tests['tests/app.test.js::A'].report).toEqual([expect.objectContaining({ id: 'tests/app.test.js' })]);
      expect(record.tests['tests/app.test.js::B'].report).toHaveLength(1);
    }
  }, TIMEOUT);
});

describe('@SCN005 reused coverage is checked as strictly as a full run (#778 AC5)', () => {
  it('@SCN005 reruns a test whose recorded hits include a file changed since the earlier head, and requires its changed line from that run', async () => {
    const root = await project({ selection: { docPaths: ['docs/**'], fallbackPaths: ['package.json'] }, baseline: { 'docs/guide.mjs': 'g();\n', 'tests/other.test.js': '// other\n' } });
    change(root, 'src/a.mjs', 'a();\n');
    answer = { mode: 'selected', tests: TWO, surfaces: ['app'] };
    writeReport(root, [testEntry('tests/app.test.js', ['src/a.mjs:1']), testEntry('tests/other.test.js', ['docs/guide.mjs:1'])],
      ['src/a.mjs:1', 'docs/guide.mjs:1']);
    expect((await verify(root)).ceiling).toBeNull();
    reset(root);
    // docs/guide.mjs is a documentation path, so it is no counted change, but the reused test hit it: that test runs
    // again rather than lose those hits, and this run's report is the only coverage of the changed file.
    change(root, 'docs/guide.mjs', 'g2();\n');
    change(root, 'src/a.mjs', 'a2();\n');
    writeReport(root, [testEntry('tests/app.test.js', ['src/a.mjs:1']), testEntry('tests/other.test.js', [])], ['src/a.mjs:1', 'docs/guide.mjs:1']);
    const second = await verify(root, { verificationRunId: 'run-2' });
    expect(second.selection.reuse.rerun).toEqual([
      { test: 'tests/app.test.js', reason: 'depends_on_changed: src/a.mjs' },
      { test: 'tests/other.test.js', reason: 'depends_on_changed: docs/guide.mjs' },
    ]);
    expect(coverageArgs(root)).toEqual(TWO);
    // The changed line no test of this run hits fails the selection, exactly as a full run of both tests would.
    expect(second.ceiling).not.toBeNull();
    expect(byId(second)['unit.tests'].effectiveStatus).toBe('failed');
    expect(second.selection.rejection).toMatchObject({ reasonCode: 'selection_uncovered', uncovered: ['docs/guide.mjs:1'] });
  }, TIMEOUT);

  it('@SCN005 checks a changed line by the non-blank-line rule when this run\'s report has no executable lines but the record has them', async () => {
    const root = await gatedProject();
    expect((await verify(root)).ceiling).toBeNull();
    reset(root);
    // The fresh report of this run names no executable lines, so the recorded set, which cannot speak for the changed
    // src/a.mjs, does not exempt its unhit changed line.
    change(root, 'src/a.mjs', 'a2();\nmore();\n');
    fs.writeFileSync(path.join(root, 'coverage-report.json'), JSON.stringify({ version: 1,
      tests: [testEntry('tests/app.test.js', ['src/a.mjs:1']), testEntry('tests/other.test.js', ['src/b.mjs:1'])] }));
    const second = await verify(root, { verificationRunId: 'run-2' });
    expect(second.selection.reuse).toMatchObject({ doubt: null, run: ['tests/app.test.js'] });
    expect(coverageArgs(root)).toEqual(['tests/app.test.js']);
    expect(second.ceiling).not.toBeNull();
    expect(second.selection.rejection).toMatchObject({ reasonCode: 'selection_uncovered', uncovered: ['src/a.mjs:2'] });
  }, TIMEOUT);

  it('@SCN005 checks a file only a reused test hits by the non-blank-line rule when the record has no executable lines but this run\'s report has them', async () => {
    const root = await project({ baseline: { 'tests/other.test.js': '// other\n' } });
    change(root, 'src/a.mjs', 'a();\n');
    change(root, 'src/b.mjs', 'b();\nb2();\n');
    answer = { mode: 'selected', tests: TWO, surfaces: ['app'] };
    // The first report names no executable lines, so its record keeps none; app hits src/b.mjs:2 and other src/b.mjs:1.
    fs.writeFileSync(path.join(root, 'coverage-report.json'), JSON.stringify({ version: 1,
      tests: [testEntry('tests/app.test.js', ['src/a.mjs:1', 'src/b.mjs:2']), testEntry('tests/other.test.js', ['src/b.mjs:1'])] }));
    expect((await verify(root)).ceiling).toBeNull();
    reset(root);
    // app runs again and no longer reaches src/b.mjs; this run's executable lines name only the file it loaded. The
    // reused other test is the only one hitting src/b.mjs, whose unhit changed line fails as a full run would fail it.
    change(root, 'src/a.mjs', 'a2();\n');
    writeReport(root, [testEntry('tests/app.test.js', ['src/a.mjs:1']), testEntry('tests/other.test.js', ['src/b.mjs:1'])], ['src/a.mjs:1']);
    const second = await verify(root, { verificationRunId: 'run-2' });
    expect(second.selection.reuse).toMatchObject({ doubt: null, run: ['tests/app.test.js'] });
    expect(coverageArgs(root)).toEqual(['tests/app.test.js']);
    expect(second.ceiling).not.toBeNull();
    expect(second.selection.rejection).toMatchObject({ reasonCode: 'selection_uncovered', uncovered: ['src/b.mjs:2'] });
  }, TIMEOUT);

  it('@SCN005 passes when the rerun test hits the changed line of a file only a reused hit knew', async () => {
    const root = await project({ selection: { docPaths: ['docs/**'], fallbackPaths: ['package.json'] }, baseline: { 'docs/guide.mjs': 'g();\n', 'tests/other.test.js': '// other\n' } });
    change(root, 'src/a.mjs', 'a();\n');
    answer = { mode: 'selected', tests: TWO, surfaces: ['app'] };
    writeReport(root, [testEntry('tests/app.test.js', ['src/a.mjs:1']), testEntry('tests/other.test.js', ['docs/guide.mjs:1'])],
      ['src/a.mjs:1', 'docs/guide.mjs:1']);
    expect((await verify(root)).ceiling).toBeNull();
    reset(root);
    change(root, 'docs/guide.mjs', 'g2();\n');
    change(root, 'src/a.mjs', 'a2();\n');
    const second = await verify(root, { verificationRunId: 'run-2' });
    expect(second.ceiling).toBeNull();
    expect(second.selection.rejection).toBeNull();
    // The record keeps the changed file's hit from this run, so a later change to it still reruns that test.
    const record = JSON.parse(fs.readFileSync(testReusePath(root, 42), 'utf8'));
    expect(Object.keys(record.tests['tests/other.test.js'].report[0].lines)).toEqual(['docs/guide.mjs']);
  }, TIMEOUT);
});

describe('@SCN006 failed, incomplete, rejected or dirty results are never reused (#778 AC6)', () => {
  const recordPath = (root) => testReusePath(root, 42);
  it.each([
    ['the opted-in result failed', async (root) => {
      fs.writeFileSync(path.join(root, 'fail-tests'), '');
      return () => fs.rmSync(path.join(root, 'fail-tests'));
    }],
    ['the coverage command failed', async (root) => {
      fs.writeFileSync(path.join(root, 'fail-coverage'), '');
      return () => fs.rmSync(path.join(root, 'fail-coverage'));
    }],
    ['the selection was rejected', async (root) => {
      answer = { mode: 'selected', tests: TWO, surfaces: [] };
      // The stored selection of an unchanged diff is reused, so the fixed answer is asked for only once it is removed.
      return () => {
        fs.rmSync(path.join(root, '.nmg-sdlc/verification/selection-42.json'), { force: true });
        answer = { mode: 'selected', tests: TWO, surfaces: ['app'] };
      };
    }],
    ['the tree was dirty', async (root) => {
      fs.writeFileSync(path.join(root, 'src/b.mjs'), 'b3();\n');
      return () => {
        git(root, 'add', '.');
        git(root, 'commit', '-m', 'edit b');
      };
    }],
  ])('@SCN006 runs every selected test and reads no reuse record when %s', async (_name, breakRun) => {
    const root = await gatedProject();
    const restore = await breakRun(root);
    const first = await verify(root);
    expect(fs.existsSync(recordPath(root))).toBe(false);
    restore();
    reset(root);
    const second = await verify(root, { verificationRunId: 'run-2' });
    expect(second.ceiling).toBeNull();
    expect(ranWith(root)).toEqual(TWO);
    expect(second.selection?.reuse?.reused ?? []).toEqual([]);
  }, TIMEOUT);
});

describe('@SCN007 a fresh run reuses nothing (#778 FR3)', () => {
  it('@SCN007 runs every selected test and carries nothing when reuse is turned off by --fresh true', async () => {
    const root = await gatedProject();
    expect((await verify(root)).ceiling).toBeNull();
    reset(root);
    change(root, 'src/a.mjs', 'a2();\n');
    const second = await verify(root, { reuse: false, verificationRunId: 'run-2' });
    expect(second.ceiling).toBeNull();
    expect(ranWith(root)).toEqual(TWO);
    expect(second.selection.reuse).toBeUndefined();
    expect(second.results.every((entry) => entry.carried === undefined && entry.reused === undefined)).toBe(true);
  }, TIMEOUT);
});

describe('@SCN008 the preview and the artifact list the reuse (#778 AC7)', () => {
  it('@SCN008 lists the reused tests with their head and each rerun reason, in the preview and in the artifact', async () => {
    const root = await gatedProject();
    const first = await verify(root);
    expect(first.ceiling).toBeNull();
    reset(root);
    change(root, 'src/a.mjs', 'a2();\n');
    const previewed = await verify(root, { previewOnly: true });
    const reuse = { fromHeadSha: first.identity.headSha, run: ['tests/app.test.js'],
      reused: [{ test: 'tests/other.test.js', fromHeadSha: first.identity.headSha }],
      rerun: [{ test: 'tests/app.test.js', reason: 'depends_on_changed: src/a.mjs' }], doubt: null };
    expect(previewed.preview.reuse).toEqual(reuse);
    expect(previewed.explanation.split('\n')).toEqual(expect.arrayContaining([
      `    tests/other.test.js: reused from ${first.identity.headSha}`,
      '    tests/app.test.js: runs again (depends_on_changed: src/a.mjs)',
      '  unit.tests: runs 1 of the 2 selected test(s); 1 reused from ' + first.identity.headSha,
    ]));
    // A preview runs nothing and removes no record, so the gate that follows reuses the same tests.
    expect(fs.existsSync(testReusePath(root, 42))).toBe(true);
    reset(root);
    const artifact = await verify(root, { verificationRunId: 'run-2' });
    expect(artifact.selection.reuse).toEqual(reuse);
    expect(ranWith(root)).toEqual(['tests/app.test.js']);
  }, TIMEOUT);

  it('@SCN008 names the head each reused test passed at in the validation reason, not only the carry head', async () => {
    const root = await gatedProject();
    const first = await verify(root);
    expect(first.ceiling).toBeNull();
    reset(root);
    change(root, 'src/a.mjs', 'a2();\n');
    const second = await verify(root, { verificationRunId: 'run-2' });
    expect(second.ceiling).toBeNull();
    reset(root);
    change(root, 'src/a.mjs', 'a3();\n');
    const previewed = await verify(root, { previewOnly: true });
    expect(previewed.preview.reuse).toMatchObject({ fromHeadSha: second.identity.headSha,
      reused: [{ test: 'tests/other.test.js', fromHeadSha: first.identity.headSha }] });
    expect(previewed.explanation.split('\n')).toEqual(expect.arrayContaining([
      `    tests/other.test.js: reused from ${first.identity.headSha}`,
      `  unit.tests: runs 1 of the 2 selected test(s); 1 reused from ${first.identity.headSha}`,
    ]));
  }, TIMEOUT);

  it('@SCN008 names an afterCoverage validation as running every selected test, and never shows an implement-left validation as carried', async () => {
    const after = { ...tests, id: 'unit.after', selection: true, afterCoverage: true };
    const prepared = { ...scoped('web.release', ['web/**']), preparedBy: 'verify' };
    const root = await gatedProject({ validations: [after, prepared] });
    const first = await verify(root);
    expect(first.ceiling).toBeNull();
    reset(root);
    change(root, 'src/a.mjs', 'a2();\n');
    const previewed = await verify(root, { previewOnly: true, stage: 'implement' });
    const lines = previewed.explanation.split('\n');
    expect(lines).toContain('  every selected test still runs in unit.after (afterCoverage)');
    expect(previewed.preview.validations.find((entry) => entry.id === 'web.release')?.carried ?? false).toBe(false);
    expect(lines.some((line) => line.startsWith('  web.release: carried'))).toBe(false);
  }, TIMEOUT);
});
