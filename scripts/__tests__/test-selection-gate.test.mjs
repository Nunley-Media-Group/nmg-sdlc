// The pre-merge gate's selection checks and surface binding: @SCN001, @SCN002, @SCN004-@SCN010
// (#584 AC1, AC2, AC4, AC5, AC5a, AC6, AC7, AC8, AC9), plus `--mode select`. The selection explanation scenarios
// are the describes tagged `@SCN001`-`@SCN004 (#658 ACn)`, and the gate preview scenarios those tagged `(#680 ACn)`;
// their tags reuse numbers from the #584 scenarios. The `--mode select` key set of #658 AC5 is superseded by #680 AC8.
// The coverage-log scenarios of #759 are the describes tagged `@SCN001`-`@SCN004 (#759 ACn)`, reusing those numbers too.
import { afterEach, describe, expect, it, jest } from '@jest/globals';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { applySteeringPlan, createInitializePlan } from '../sdlc-steering.mjs';
import { runSteeringValidations } from '../../src/sdlc-verification-runtime.mjs';
import { MAX_UNTRACKED_FILE_BYTES, writeGuidance } from '../../src/sdlc-test-selection.mjs';
import { main as verifySteering } from '../sdlc-verify-steering.mjs';
import { explainSelection } from '../../src/sdlc-selection-explanation.mjs';
import { matchesRegisteredResults } from '../sdlc-finalize-verification.mjs';
import { inspectVerificationArtifactRepair } from '../verification-readiness.mjs';

// The readiness check the controller and recovery read the artifact with.
const readiness = (artifact) => inspectVerificationArtifactRepair(artifact, {
  expectedIssueNumber: artifact.issue, expectedHeadSha: artifact.identity.headSha });

const roots = [];
const calls = [];
let answer = null;
const providerRequests = [];
afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
  calls.length = 0;
  slots.length = 0;
  slotCosts.length = 0;
  providerRequests.length = 0;
  answer = null;
  delete globalThis.__nmg584Provider;
});
const runSelection = (call) => {
  calls.push(call);
  return { status: 0, stdout: JSON.stringify({ type: 'result', structured_output: answer }) };
};
const git = (root, ...args) => {
  const result = spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  if (result.status !== 0) throw new Error(result.stderr || result.stdout);
  return result.stdout.trim();
};
// Records its arguments; exits 1 while a `fail-tests` marker exists, as failing selected tests do.
const RECORD_ARGS = "const fs=require('node:fs');fs.writeFileSync('ran.json', JSON.stringify(process.argv.slice(1)));process.exitCode=fs.existsSync('fail-tests')?1:0";
const tests = { id: 'unit.tests', provider: 'builtin.command', required: true, when: { kind: 'always' }, tier: 'change',
  config: { program: process.execPath, args: ['-e', RECORD_ARGS], cwd: '.', env: [] } };
const site = { id: 'site.smoke', provider: 'project.site', required: true, when: { kind: 'always' }, config: {} };
const plain = { id: 'lint', provider: 'project.site', required: true, when: { kind: 'always' }, config: {} };
// Prints the prepared coverage report and records the tests it was given.
const COVERAGE = "const fs=require('node:fs');fs.writeFileSync('coverage-args.json',JSON.stringify(process.argv.slice(1)));process.stdout.write(fs.readFileSync('coverage-report.json','utf8'))";
const EXTENSION = `export const extension = Object.freeze({ schemaVersion: 1, id: 'test.site',
  providers: Object.freeze({ 'project.site': (request) => globalThis.__nmg584Provider(request) }) });\n`;

/**
 * A committed project on branch `work` with the test file tests/app.test.js: unit.tests opts into the selection,
 * site.smoke is bound to the `site` surface.
 */
async function project({ selection = { docPaths: ['docs/**'], fallbackPaths: ['package.json'] }, coverage = true, baseline = {}, validations = [],
  registered = null, surfaces = null, coverageHeavy } = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'nmg-584-gate-')));
  roots.push(root);
  fs.mkdirSync(path.join(root, 'specs', '42-test'), { recursive: true });
  for (const name of ['requirements.md', 'design.md', 'tasks.md', 'feature.gherkin']) fs.writeFileSync(path.join(root, 'specs', '42-test', name), `${name}\n`);
  fs.writeFileSync(path.join(root, '.gitignore'), '.nmg-sdlc/\nran.json\ncoverage-args.json\ncoverage-report.json\nfail-tests\n');
  await applySteeringPlan(root, createInitializePlan(root, { validations: [] }));
  fs.mkdirSync(path.join(root, 'steering/extensions'), { recursive: true });
  fs.writeFileSync(path.join(root, 'steering/extensions/site.mjs'), EXTENSION);
  if (coverage) {
    fs.writeFileSync(path.join(root, 'steering/test-coverage.json'), `${JSON.stringify({ version: 1,
      suite: { program: process.execPath, args: ['-e', '0'] }, coverage: { program: process.execPath, args: ['-e', COVERAGE],
        ...(coverageHeavy !== undefined ? { heavy: coverageHeavy } : {}) } }, null, 2)}\n`);
  }
  const file = path.join(root, 'steering/manifest.json');
  const manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
  manifest.extensions = [{ id: 'test.site', path: 'steering/extensions/site.mjs', providers: ['project.site'] }];
  // `registered` replaces the default validations, for a project that registers only the validations a test names.
  manifest.validations = registered ?? [{ ...tests, selection: true }, ...validations, site, plain];
  manifest.selection = selection;
  manifest.surfaces = surfaces ?? [{ id: 'app', sources: ['src/**'] }, { id: 'site', sources: ['site/**'], validations: ['site.smoke'] }, { id: 'other', sources: ['other/**'] }];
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
  globalThis.__nmg584Provider = (request) => {
    providerRequests.push(JSON.parse(JSON.stringify(request)));
    return { schemaVersion: 1, status: 'passed', summary: 'ok', identity: request.identity, evidence: [{ kind: 'test', summary: 'ok' }] };
  };
  return root;
}
const change = (root, file, content = 'one\ntwo\n') => {
  fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  fs.writeFileSync(path.join(root, file), content);
  git(root, 'add', '.');
  git(root, 'commit', '-m', `change ${file}`);
};
const report = (root, value) => fs.writeFileSync(path.join(root, 'coverage-report.json'), JSON.stringify(value));
const ranWith = (root) => (fs.existsSync(path.join(root, 'ran.json')) ? JSON.parse(fs.readFileSync(path.join(root, 'ran.json'), 'utf8')) : null);
const slots = [];
const slotCosts = [];
const acquireSlot = async ({ label, cost }) => { slots.push(label); slotCosts.push(cost ?? null); return { slot: 1, waitedMs: 0, release: () => {} }; };
const verify = (root, extra = {}) => runSteeringValidations({ projectRoot: root, issue: 42, specDir: path.join(root, 'specs/42-test'), baseRef: 'main',
  verificationRunId: 'run-1', runSelection, models: {}, acquireSlot, ...extra });
const testReport = (lines, extra = {}) => ({ version: 1, ...extra, tests: [{ id: 'tests/app.test.js', file: 'tests/app.test.js', lines, branches: [], outcomes: [] }] });
const NONE = { uncovered: [], missingSurfaces: [], unaccounted: [], truncated: 0 };
const byId = (artifact) => Object.fromEntries(artifact.results.map((result) => [result.id, result]));
const TIMEOUT = 30_000;
// The log a failed coverage command leaves in the gate's evidence directory for issue 42 (#759).
const COVERAGE_LOG = '.nmg-sdlc/verification/42/coverage-command.log';
const readCoverageLog = (root) => fs.readFileSync(path.join(root, COVERAGE_LOG), 'utf8');
// Makes the coverage command `program args` and selects the test for the changed src/app.js.
const coverageRun = (root, program, args) => {
  fs.writeFileSync(path.join(root, 'steering/test-coverage.json'), `${JSON.stringify({ version: 1, suite: { program: process.execPath, args: ['-e', '0'] },
    coverage: { program, args } }, null, 2)}\n`);
  change(root, 'src/app.js', 'a();\n');
  answer = { mode: 'selected', tests: ['tests/app.test.js'], surfaces: ['app'] };
};
const selectionEvidence = (artifact) => byId(artifact)['unit.tests'].result.evidence.find((entry) => entry.kind === 'selection');

describe('@SCN004 changed lines must be covered by the selected tests (#584 AC4)', () => {
  it('rejects an uncovered changed executable line as selection_uncovered and records coverage', async () => {
    const root = await project();
    change(root, 'src/app.js', 'const a = 1;\nconst b = 2;\n');
    answer = { mode: 'selected', tests: ['tests/app.test.js'], surfaces: ['app'] };
    report(root, { version: 1, executableLines: ['src/app.js:1', 'src/app.js:2'],
      tests: [{ id: 'tests/app.test.js', file: 'tests/app.test.js', lines: ['src/app.js:1'], branches: [], outcomes: [] }] });
    const artifact = await verify(root);
    expect(JSON.parse(fs.readFileSync(path.join(root, 'coverage-args.json'), 'utf8'))).toEqual(['tests/app.test.js']);
    // The coverage command is not marked heavy, so it takes no heavy-job capacity (#762).
    expect(slots).toEqual([]);
    const unit = byId(artifact)['unit.tests'];
    expect(unit.coverage).toEqual({ changedLines: ['src/app.js:1', 'src/app.js:2'], hitLines: ['src/app.js:1'], uncovered: ['src/app.js:2'],
      counts: { changedLines: 2, hitLines: 1, uncovered: 1 } });
    expect(unit.effectiveStatus).toBe('failed');
    expect(unit.result.summary).toBe('selection_uncovered: src/app.js:2');
    expect(artifact.selection.rejection).toEqual({ ...NONE, reasonCode: 'selection_uncovered', uncovered: ['src/app.js:2'] });
    // The failed required tests defer the project providers, so the gate is incomplete as well as failing.
    expect(artifact.ceiling).toBe('Incomplete');
    expect(byId(artifact).lint.effectiveStatus).toBe('incomplete');
    expect(providerRequests).toEqual([]);
  }, TIMEOUT);

  it('takes heavy-job capacity for the coverage command only when test-coverage.json marks it heavy (#762)', async () => {
    for (const [heavy, cost] of [[true, null], [3, 3]]) {
      const root = await project({ coverageHeavy: heavy });
      change(root, 'src/app.js', 'const a = 1;\n');
      answer = { mode: 'selected', tests: ['tests/app.test.js'], surfaces: ['app'] };
      report(root, testReport(['src/app.js:1']));
      slots.length = 0;
      slotCosts.length = 0;
      await verify(root);
      expect(slots).toEqual(['coverage (#42)']);
      expect(slotCosts).toEqual([cost]);
    }
  }, TIMEOUT);

  it('ignores a changed blank line without executableLines, and passes a fully covered change', async () => {
    const root = await project();
    change(root, 'src/app.js', 'a();\n\nb();\n');
    answer = { mode: 'selected', tests: ['tests/app.test.js'], surfaces: ['app'] };
    report(root, { version: 1, tests: [{ id: 'tests/app.test.js', file: 'tests/app.test.js', lines: ['src/app.js:1', 'src/app.js:3'], branches: [], outcomes: [] }] });
    const artifact = await verify(root);
    const unit = byId(artifact)['unit.tests'];
    expect(unit.coverage).toEqual({ changedLines: ['src/app.js:1', 'src/app.js:3'], hitLines: ['src/app.js:1', 'src/app.js:3'], uncovered: [],
      counts: { changedLines: 2, hitLines: 2, uncovered: 0 } });
    expect(unit.effectiveStatus).toBe('passed');
    expect(artifact.selection.rejection).toBeNull();
    expect(artifact.ceiling).toBeNull();
  }, TIMEOUT);

  it('fails the opted-in result as coverage_failed when the coverage report is invalid, without escalating', async () => {
    const root = await project();
    change(root, 'src/app.js');
    answer = { mode: 'selected', tests: ['tests/app.test.js'], surfaces: ['app'] };
    report(root, { version: 2 });
    const artifact = await verify(root);
    expect(byId(artifact)['unit.tests']).toMatchObject({ effectiveStatus: 'failed', selection: { reason: 'coverage_failed' } });
    expect(artifact.selection.rejection).toBeNull();
  }, TIMEOUT);

  it('counts only a modified file\'s changed lines since the merge base, across several commits, plus untracked files', async () => {
    const root = await project({ baseline: { 'src/lib.js': 'l1();\nl2();\nl3();\nl4();\nl5();\n' } });
    change(root, 'src/lib.js', 'l1();\nl2();\nL3();\nl4();\nl5();\n');
    change(root, 'src/lib.js', 'l1();\nl2();\nL3();\nl4();\nL5();\n');
    fs.writeFileSync(path.join(root, 'src/new.js'), 'n1();\nn2();\n');
    answer = { mode: 'selected', tests: ['tests/app.test.js'], surfaces: ['app'] };
    report(root, testReport(['src/lib.js:3', 'src/lib.js:5', 'src/new.js:1', 'src/new.js:2']));
    const artifact = await verify(root);
    expect(byId(artifact)['unit.tests'].coverage).toMatchObject({ changedLines: ['src/lib.js:3', 'src/lib.js:5', 'src/new.js:1', 'src/new.js:2'], uncovered: [] });
    expect(artifact.ceiling).toBeNull();
  }, TIMEOUT);

  it('checks only the changed lines executableLines lists', async () => {
    const root = await project();
    change(root, 'src/app.js', '// a comment\nrun();\n');
    answer = { mode: 'selected', tests: ['tests/app.test.js'], surfaces: ['app'] };
    report(root, testReport(['src/app.js:2'], { executableLines: ['src/app.js:2'] }));
    const artifact = await verify(root);
    expect(byId(artifact)['unit.tests'].coverage).toMatchObject({ changedLines: ['src/app.js:2'], hitLines: ['src/app.js:2'], uncovered: [] });
    expect(artifact.ceiling).toBeNull();
  }, TIMEOUT);

  it('finds the changed lines of a path holding a space whatever the diff prefix configuration', async () => {
    const root = await project();
    git(root, 'config', 'diff.mnemonicPrefix', 'true');
    git(root, 'config', 'diff.noprefix', 'true');
    change(root, 'src/my app.js', 'one();\n++ two;\n');
    change(root, 'src/q"t.js', 'q();\n');
    answer = { mode: 'selected', tests: ['tests/app.test.js'], surfaces: ['app'] };
    report(root, testReport(['src/my app.js:1', 'src/q"t.js:1']));
    const artifact = await verify(root);
    expect(artifact.selection.rejection).toEqual({ ...NONE, reasonCode: 'selection_uncovered', uncovered: ['src/my app.js:2'] });
    expect(byId(artifact)['unit.tests'].coverage.changedLines).toEqual(['src/my app.js:1', 'src/my app.js:2', 'src/q"t.js:1']);
  }, TIMEOUT);

  it.each([
    ['a directory', 'tests/'],
    ['a package name', 'com.example.AppTest'],
  ])('counts the lines every test of the coverage run hits as covered when the selected test is %s', async (_name, id) => {
    const root = await project();
    change(root, 'src/app.js', 'a();\nb();\n');
    answer = { mode: 'selected', tests: [id], surfaces: ['app'] };
    report(root, testReport(['src/app.js:1', 'src/app.js:2']));
    const artifact = await verify(root);
    expect(JSON.parse(fs.readFileSync(path.join(root, 'coverage-args.json'), 'utf8'))).toEqual([id]);
    expect(byId(artifact)['unit.tests'].coverage.uncovered).toEqual([]);
    expect(artifact.selection.rejection).toBeNull();
    expect(artifact.ceiling).toBeNull();
  }, TIMEOUT);

  it('runs no coverage and records an ordinary failure when the selected tests fail', async () => {
    const root = await project();
    change(root, 'lib/util.js');
    fs.writeFileSync(path.join(root, 'fail-tests'), '');
    answer = { mode: 'selected', tests: ['tests/app.test.js'], surfaces: [] };
    report(root, testReport(['lib/util.js:1', 'lib/util.js:2']));
    const artifact = await verify(root);
    expect(fs.existsSync(path.join(root, 'coverage-args.json'))).toBe(false);
    expect(byId(artifact)['unit.tests']).toMatchObject({ effectiveStatus: 'failed', selection: { reason: 'selected' } });
    expect(artifact.selection.rejection).toBeNull();
    expect(byId(artifact).lint.effectiveStatus).toBe('incomplete');
  }, TIMEOUT);

  it('fails the gate when a selected test of an opted-in validation that is not required fails, as the selection went unchecked', async () => {
    const root = await project();
    const file = path.join(root, 'steering/manifest.json');
    const manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
    manifest.validations[0].required = false;
    fs.writeFileSync(file, `${JSON.stringify(manifest, null, 2)}\n`);
    change(root, 'lib/util.js');
    fs.writeFileSync(path.join(root, 'fail-tests'), '');
    answer = { mode: 'selected', tests: ['tests/app.test.js'], surfaces: [] };
    const artifact = await verify(root);
    expect(fs.existsSync(path.join(root, 'coverage-args.json'))).toBe(false);
    expect(byId(artifact)['unit.tests']).toMatchObject({ required: false, effectiveStatus: 'failed' });
    expect(artifact.selection.rejection).toBeNull();
    expect(artifact.ceiling).toBe('Fail');
    expect(readiness(artifact)).toMatchObject({ status: 'repairable', gaps: [], failedLocal: ['unit.tests'] });
  }, TIMEOUT);

  it('fails a coverage command that exits non-zero as coverage_failed, never as an unaccounted path', async () => {
    const root = await project();
    change(root, 'lib/util.js');
    answer = { mode: 'selected', tests: ['tests/app.test.js'], surfaces: [] };
    const artifact = await verify(root);
    expect(byId(artifact)['unit.tests']).toMatchObject({ effectiveStatus: 'failed', selection: { reason: 'coverage_failed' } });
    expect(byId(artifact)['unit.tests'].result.summary)
      .toMatch(new RegExp(`^coverage_failed: coverage command failed: exited 1; log: ${COVERAGE_LOG.replaceAll('.', '\\.')}; stderr: .+$`));
    expect(artifact.selection.rejection).toBeNull();
  }, TIMEOUT);

  it('runs the coverage command with a timeout and the gate\'s abort signal', async () => {
    const root = await project();
    change(root, 'src/app.js', 'a();\n');
    answer = { mode: 'selected', tests: ['tests/app.test.js'], surfaces: ['app'] };
    const runs = [];
    const controller = new AbortController();
    const runCoverage = async (program, args, options) => {
      runs.push({ args, timeout: options.timeout, signal: options.signal, env: Object.keys(options.env).sort() });
      return { status: 0, stdout: JSON.stringify(testReport(['src/app.js:1'])) };
    };
    const artifact = await verify(root, { runCoverage, signal: controller.signal });
    expect(runs).toEqual([{ args: ['-e', expect.any(String), 'tests/app.test.js'], timeout: 3_600_000, signal: controller.signal,
      env: ['HOME', 'LANG', 'LC_ALL', 'PATH', 'TMPDIR', 'CI', 'TEMP', 'TMP', 'NMG_SDLC_COVERAGE_OUTPUT', 'NMG_SDLC_COVERAGE_DEPENDENCIES']
        .filter((key) => key.startsWith('NMG_SDLC_COVERAGE_') || process.env[key] !== undefined).sort() }]);
    expect(artifact.ceiling).toBeNull();
  }, TIMEOUT);

  it('bounds the recorded coverage and rejection lists, counting what it leaves out', async () => {
    const root = await project();
    change(root, 'src/app.js', Array.from({ length: 300 }, (_, i) => `f${i}();`).join('\n') + '\n');
    answer = { mode: 'selected', tests: ['tests/app.test.js'], surfaces: ['app'] };
    report(root, testReport([], { executableLines: Array.from({ length: 300 }, (_, i) => `src/app.js:${i + 1}`) }));
    const artifact = await verify(root);
    const unit = byId(artifact)['unit.tests'];
    expect(unit.coverage.uncovered).toHaveLength(200);
    expect(unit.coverage.counts).toEqual({ changedLines: 300, hitLines: 0, uncovered: 300 });
    expect(artifact.selection.rejection.uncovered).toHaveLength(200);
    expect(artifact.selection.rejection.truncated).toBe(100);
    expect(unit.result.summary).toMatch(/, and 250 more$/);
  }, TIMEOUT);

  it('counts only added lines when diff.interHunkContext would merge two hunks', async () => {
    const root = await project({ baseline: { 'src/app.js': 'l1();\nl2();\nl3();\nl4();\nl5();\nl6();\nl7();\n' } });
    git(root, 'config', 'diff.interHunkContext', '5');
    change(root, 'src/app.js', 'l1();\nL2();\nl3();\nl4();\nl5();\nL6();\nl7();\n');
    answer = { mode: 'selected', tests: ['tests/app.test.js'], surfaces: ['app'] };
    report(root, testReport(['src/app.js:2', 'src/app.js:6']));
    const artifact = await verify(root);
    expect(byId(artifact)['unit.tests'].coverage).toMatchObject({ changedLines: ['src/app.js:2', 'src/app.js:6'], uncovered: [] });
    expect(artifact.ceiling).toBeNull();
  }, TIMEOUT);

  it('counts only the lines a commit edits in a file it renames as changed', async () => {
    const body = (first) => `${first}\n${Array.from({ length: 9 }, (_, index) => `line${index + 2}();`).join('\n')}\n`;
    const root = await project({ baseline: { 'src/old.js': body('line1();') } });
    git(root, 'mv', 'src/old.js', 'src/new.js');
    change(root, 'src/new.js', body('LINE1();'));
    answer = { mode: 'selected', tests: ['tests/app.test.js'], surfaces: ['app'] };
    report(root, testReport(['src/new.js:1'], { executableLines: ['src/new.js:1', 'src/new.js:2'] }));
    const artifact = await verify(root);
    expect(artifact.changedPaths).toEqual(['src/new.js', 'src/old.js']);
    // The move keeps line 2, which no selected test hits: it is not a change the selection must cover.
    expect(byId(artifact)['unit.tests'].coverage).toMatchObject({ changedLines: ['src/new.js:1'], uncovered: [] });
    expect(artifact.selection.rejection).toBeNull();
  }, TIMEOUT);

  (process.platform === 'win32' ? it.skip : it)('never reads an untracked symlink into its target\'s lines', async () => {
    const root = await project({ baseline: { 'src/target.js': 't1();\nt2();\n' } });
    change(root, 'src/app.js', 'a();\n');
    fs.symlinkSync('target.js', path.join(root, 'src/link.js'));
    answer = { mode: 'selected', tests: ['tests/app.test.js'], surfaces: ['app'] };
    report(root, testReport(['src/app.js:1', 'src/link.js:1'], { executableLines: ['src/app.js:1', 'src/link.js:1', 'src/link.js:2'] }));
    const artifact = await verify(root);
    expect(artifact.changedPaths).toEqual(['src/app.js', 'src/link.js']);
    expect(byId(artifact)['unit.tests'].coverage).toMatchObject({ changedLines: ['src/app.js:1'], uncovered: [] });
    expect(artifact.selection.rejection).toBeNull();
  }, TIMEOUT);

  it('takes no changed lines from an untracked file over the size cap', async () => {
    const root = await project();
    change(root, 'src/app.js', 'a();\n');
    fs.writeFileSync(path.join(root, 'src/big.js'), 'b();\n'.repeat(Math.ceil((MAX_UNTRACKED_FILE_BYTES + 1) / 5)));
    answer = { mode: 'selected', tests: ['tests/app.test.js'], surfaces: ['app'] };
    report(root, testReport(['src/app.js:1', 'src/big.js:1'], { executableLines: ['src/app.js:1', 'src/big.js:1', 'src/big.js:2'] }));
    const artifact = await verify(root);
    expect(artifact.changedPaths).toEqual(['src/app.js', 'src/big.js']);
    expect(byId(artifact)['unit.tests'].coverage).toMatchObject({ changedLines: ['src/app.js:1'], uncovered: [] });
    expect(artifact.selection.rejection).toBeNull();
  }, TIMEOUT);

  it('checks each file of a new untracked directory', async () => {
    const root = await project();
    fs.mkdirSync(path.join(root, 'src/newdir'), { recursive: true });
    fs.writeFileSync(path.join(root, 'src/newdir/a.js'), 'a();\nb();\n');
    answer = { mode: 'selected', tests: ['tests/app.test.js'], surfaces: ['app'] };
    report(root, testReport(['src/newdir/a.js:1'], { executableLines: ['src/newdir/a.js:1', 'src/newdir/a.js:2'] }));
    const artifact = await verify(root);
    expect(artifact.changedPaths).toEqual(['src/newdir/a.js']);
    expect(artifact.selection.rejection).toEqual({ ...NONE, reasonCode: 'selection_uncovered', uncovered: ['src/newdir/a.js:2'] });
  }, TIMEOUT);

  it('runs the real coverage command with only the safe environment', async () => {
    const root = await project({ selection: { docPaths: ['docs/**', 'steering/**'], fallbackPaths: ['package.json'] } });
    const ENV_COVERAGE = "const fs=require('node:fs');fs.writeFileSync('coverage-args.json',JSON.stringify(Object.keys(process.env).filter((key)=>key.startsWith('NMG_584'))));process.stdout.write(fs.readFileSync('coverage-report.json','utf8'))";
    fs.writeFileSync(path.join(root, 'steering/test-coverage.json'), `${JSON.stringify({ version: 1, suite: { program: process.execPath, args: ['-e', '0'] },
      coverage: { program: process.execPath, args: ['-e', ENV_COVERAGE] } }, null, 2)}\n`);
    change(root, 'src/app.js', 'a();\n');
    answer = { mode: 'selected', tests: ['tests/app.test.js'], surfaces: ['app'] };
    report(root, testReport(['src/app.js:1']));
    process.env.NMG_584_SECRET = 'secret';
    let artifact;
    try { artifact = await verify(root); } finally { delete process.env.NMG_584_SECRET; }
    expect(JSON.parse(fs.readFileSync(path.join(root, 'coverage-args.json'), 'utf8'))).toEqual([]);
    expect(artifact.ceiling).toBeNull();
  }, TIMEOUT);

  (process.platform === 'win32' ? it.skip : it)('records an aborted coverage run as incomplete, even when not required, and stops its whole process group', async () => {
    const root = await project();
    const manifestFile = path.join(root, 'steering/manifest.json');
    const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
    manifest.validations[0].required = false;
    fs.writeFileSync(manifestFile, `${JSON.stringify(manifest, null, 2)}\n`);
    const HANG = "const { spawn } = require('node:child_process'); const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' }); require('node:fs').writeFileSync('grandchild.pid', String(child.pid)); setTimeout(() => {}, 60000);";
    fs.writeFileSync(path.join(root, 'steering/test-coverage.json'), `${JSON.stringify({ version: 1, suite: { program: process.execPath, args: ['-e', '0'] },
      coverage: { program: process.execPath, args: ['-e', HANG] } }, null, 2)}\n`);
    fs.appendFileSync(path.join(root, '.gitignore'), 'grandchild.pid\n');
    change(root, 'src/app.js', 'a();\n');
    answer = { mode: 'selected', tests: ['tests/app.test.js'], surfaces: ['app'] };
    const controller = new AbortController();
    const running = verify(root, { signal: controller.signal });
    const pidFile = path.join(root, 'grandchild.pid');
    for (let tries = 0; !fs.existsSync(pidFile) && tries < 200; tries += 1) await new Promise((done) => setTimeout(done, 50));
    const pid = Number(fs.readFileSync(pidFile, 'utf8'));
    controller.abort();
    const artifact = await running;
    expect(byId(artifact)['unit.tests']).toMatchObject({ required: false, effectiveStatus: 'incomplete', result: { summary: 'coverage cancelled' } });
    expect(artifact.selection.rejection).toBeNull();
    expect(artifact.ceiling).toBe('Incomplete');
    expect(readiness(artifact)).toMatchObject({ gaps: [], incomplete: ['lint', 'unit.tests'] });
    let alive = true;
    for (let tries = 0; alive && tries < 100; tries += 1) {
      try { process.kill(pid, 0); await new Promise((done) => setTimeout(done, 50)); } catch { alive = false; }
    }
    expect(alive).toBe(false);
  }, TIMEOUT);
  it('compares a selected test in normalized form with the report and passes it normalized to the coverage command', async () => {
    const root = await project();
    change(root, 'src/app.js', 'a();\n');
    answer = { mode: 'selected', tests: ['./tests//app.test.js'], surfaces: ['app'] };
    report(root, testReport(['src/app.js:1']));
    const artifact = await verify(root);
    expect(JSON.parse(fs.readFileSync(path.join(root, 'coverage-args.json'), 'utf8'))).toEqual(['tests/app.test.js']);
    expect(ranWith(root)).toEqual(['tests/app.test.js']);
    expect(artifact.selection.rejection).toBeNull();
    expect(artifact.ceiling).toBeNull();
  }, TIMEOUT);

  it('rebases the selected tests onto the opted-in command\'s cwd while the coverage command reads them from the root', async () => {
    const root = await project({ selection: { docPaths: ['docs/**', 'steering/**'] } });
    const file = path.join(root, 'steering/manifest.json');
    const manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
    manifest.validations[0].config.cwd = 'tests';
    fs.writeFileSync(file, `${JSON.stringify(manifest, null, 2)}\n`);
    change(root, 'src/app.js', 'a();\n');
    answer = { mode: 'selected', tests: ['tests/app.test.js'], surfaces: ['app'] };
    report(root, testReport(['src/app.js:1']));
    const artifact = await verify(root);
    expect(JSON.parse(fs.readFileSync(path.join(root, 'tests/ran.json'), 'utf8'))).toEqual(['app.test.js']);
    expect(JSON.parse(fs.readFileSync(path.join(root, 'coverage-args.json'), 'utf8'))).toEqual(['tests/app.test.js']);
    expect(artifact.selection.tests).toEqual(['tests/app.test.js']);
    expect(artifact.ceiling).toBeNull();
  }, TIMEOUT);

  it('never rebases a selected test into an option-shaped argument', async () => {
    const root = await project({ selection: { docPaths: ['docs/**', 'steering/**'] }, baseline: { 'tests/-x.test.js': '// x\n' } });
    const file = path.join(root, 'steering/manifest.json');
    const manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
    manifest.validations[0].config.cwd = 'tests';
    fs.writeFileSync(file, `${JSON.stringify(manifest, null, 2)}\n`);
    change(root, 'src/app.js', 'a();\n');
    answer = { mode: 'selected', tests: ['tests/-x.test.js'], surfaces: ['app'] };
    report(root, { version: 1, tests: [{ id: 'tests/-x.test.js', file: 'tests/-x.test.js', lines: ['src/app.js:1'], branches: [], outcomes: [] }] });
    const artifact = await verify(root);
    expect(JSON.parse(fs.readFileSync(path.join(root, 'tests/ran.json'), 'utf8'))).toEqual(['./-x.test.js']);
    expect(artifact.ceiling).toBeNull();
  }, TIMEOUT);

  /** A coverage command whose leader starts a descendant that holds its stdout, records the pid and exits at once. */
  const LEADER_EXITS = "const { spawn } = require('node:child_process'); const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: ['ignore', 'inherit', 'ignore'] }); require('node:fs').writeFileSync('grandchild.pid', String(child.pid)); process.exit(0);";
  const coverageCommand = (root, code) => {
    fs.writeFileSync(path.join(root, 'steering/test-coverage.json'), `${JSON.stringify({ version: 1, suite: { program: process.execPath, args: ['-e', '0'] },
      coverage: { program: process.execPath, args: ['-e', code] } }, null, 2)}\n`);
    fs.appendFileSync(path.join(root, '.gitignore'), 'grandchild.pid\n');
    change(root, 'src/app.js', 'a();\n');
    answer = { mode: 'selected', tests: ['tests/app.test.js'], surfaces: ['app'] };
  };
  const dead = async (root) => {
    const pid = Number(fs.readFileSync(path.join(root, 'grandchild.pid'), 'utf8'));
    for (let tries = 0; tries < 100; tries += 1) {
      try { process.kill(pid, 0); } catch { return true; }
      await new Promise((done) => setTimeout(done, 50));
    }
    return false;
  };

  (process.platform === 'win32' ? it.skip : it)('settles an abort at once when the leader exited and a descendant holds its output, and stops the descendant', async () => {
    const root = await project();
    coverageCommand(root, LEADER_EXITS);
    const controller = new AbortController();
    const running = verify(root, { signal: controller.signal });
    const pidFile = path.join(root, 'grandchild.pid');
    for (let tries = 0; !fs.existsSync(pidFile) && tries < 200; tries += 1) await new Promise((done) => setTimeout(done, 50));
    await new Promise((done) => setTimeout(done, 300));
    const aborted = Date.now();
    controller.abort();
    const artifact = await running;
    expect(Date.now() - aborted).toBeLessThan(5000);
    expect(byId(artifact)['unit.tests']).toMatchObject({ effectiveStatus: 'incomplete', selection: { reason: 'coverage_cancelled' }, result: { summary: 'coverage cancelled' } });
    expect(await dead(root)).toBe(true);
  }, TIMEOUT);

  (process.platform === 'win32' ? it.skip : it)('fails a coverage run that outlives its timeout as coverage_failed, stopping a descendant that holds its output', async () => {
    const root = await project();
    coverageCommand(root, LEADER_EXITS);
    const started = Date.now();
    const artifact = await verify(root, { limits: { coverage: { timeoutMs: 1500 } } });
    expect(Date.now() - started).toBeLessThan(15000);
    expect(byId(artifact)['unit.tests']).toMatchObject({ effectiveStatus: 'failed', selection: { reason: 'coverage_failed' },
      result: { summary: `coverage_failed: coverage command timed out after 1.5 s; log: ${COVERAGE_LOG}` } });
    expect(artifact.selection.rejection).toBeNull();
    expect(await dead(root)).toBe(true);
  }, TIMEOUT);

  it('fails a coverage report larger than its cap as coverage_failed', async () => {
    const root = await project();
    coverageCommand(root, "process.stdout.write('x'.repeat(8192)); setTimeout(() => {}, 60000);");
    const artifact = await verify(root, { limits: { coverage: { maxOutputBytes: 1024 } } });
    expect(byId(artifact)['unit.tests']).toMatchObject({ effectiveStatus: 'failed', selection: { reason: 'coverage_failed' },
      result: { summary: `coverage_failed: coverage report exceeded 1024 bytes; log: ${COVERAGE_LOG}` } });
  }, TIMEOUT);
});

describe('@SCN001 a failed coverage command leaves a log (#759 AC1)', () => {
  it('keeps the exit status, stdout and stderr of a coverage command that exits non-zero', async () => {
    const root = await project();
    coverageRun(root, process.execPath, ['-e', "process.stdout.write('out-line\\n'); process.stderr.write('err-line\\n'); process.exitCode = 3;"]);
    const artifact = await verify(root);
    expect(readCoverageLog(root)).toBe('== status ==\nexited 3\n== stdout ==\nout-line\n\n== stderr ==\nerr-line\n');
    expect(selectionEvidence(artifact)).toMatchObject({ kind: 'selection', artifact: COVERAGE_LOG });
  }, TIMEOUT);

  (process.platform === 'win32' ? it.skip : it)('keeps the timeout in the status of a coverage command that runs past its timeout', async () => {
    const root = await project();
    coverageRun(root, process.execPath, ['-e', 'setTimeout(() => {}, 60000);']);
    const artifact = await verify(root, { limits: { coverage: { timeoutMs: 1500 } } });
    expect(readCoverageLog(root)).toBe('== status ==\ntimed out after 1.5 s\n== stdout ==\n\n== stderr ==\n');
    expect(selectionEvidence(artifact)).toMatchObject({ kind: 'selection', artifact: COVERAGE_LOG });
  }, TIMEOUT);

  it('keeps the start error in the status of a coverage command that cannot start', async () => {
    const root = await project();
    coverageRun(root, path.join(root, 'no-such-coverage-program'), []);
    const artifact = await verify(root);
    expect(readCoverageLog(root)).toMatch(/^== status ==\nstart failed: spawn .*ENOENT\n== stdout ==\n\n== stderr ==\n$/);
    expect(selectionEvidence(artifact)).toMatchObject({ kind: 'selection', artifact: COVERAGE_LOG });
  }, TIMEOUT);

  (process.platform === 'win32' ? it.skip : it)('keeps the signal in the status of a coverage command ended by a signal', async () => {
    const root = await project();
    coverageRun(root, process.execPath, ['-e', "process.stderr.write('killed\\n'); process.kill(process.pid, 'SIGTERM');"]);
    const artifact = await verify(root);
    expect(readCoverageLog(root)).toBe('== status ==\nended by signal SIGTERM\n== stdout ==\n\n== stderr ==\nkilled\n');
    expect(byId(artifact)['unit.tests'].result.summary)
      .toBe(`coverage_failed: coverage command failed: ended by signal SIGTERM; log: ${COVERAGE_LOG}; stderr: killed`);
  }, TIMEOUT);
  it('removes an earlier log when a later run does not reach the coverage command', async () => {
    const root = await project();
    coverageRun(root, process.execPath, ['-e', "process.stderr.write('boom\\n'); process.exitCode = 1;"]);
    await verify(root);
    expect(fs.existsSync(path.join(root, COVERAGE_LOG))).toBe(true);
    // Failing selected tests stop the run before the coverage command, so this run's results name no log.
    fs.writeFileSync(path.join(root, 'fail-tests'), '');
    const artifact = await verify(root);
    expect(byId(artifact)['unit.tests']).toMatchObject({ effectiveStatus: 'failed' });
    expect(fs.existsSync(path.join(root, COVERAGE_LOG))).toBe(false);
  }, TIMEOUT);

  it('reserves the coverage-command log name: a validation with that id is refused', async () => {
    const root = await project({ registered: [{ ...tests, id: 'coverage-command' }] });
    const artifact = await verify(root);
    expect(artifact.runtimeError).toMatchObject({ reasonCode: 'steering_manifest_invalid' });
  }, TIMEOUT);
});

describe('@SCN002 the end of a long stderr is kept (#759 AC2)', () => {
  it('keeps the last 64 KiB of stderr behind a line that counts the bytes cut', async () => {
    const root = await project();
    // 70013 bytes of stderr: 4477 are cut, and the last 65536 are kept.
    coverageRun(root, process.execPath, ['-e', "process.stderr.write('a'.repeat(70000) + 'END-OF-STDERR'); process.exitCode = 1;"]);
    await verify(root);
    expect(readCoverageLog(root)).toBe(`== status ==\nexited 1\n== stdout ==\n\n== stderr ==\n[truncated 4477 bytes]\n${'a'.repeat(65536 - 13)}END-OF-STDERR`);
  }, TIMEOUT);

  it('never starts the kept stderr inside a UTF-8 character, counting its cut bytes as truncated', async () => {
    const root = await project();
    // 65540 bytes: the 4 oldest end inside the second two-byte character, so its last byte is cut too.
    coverageRun(root, process.execPath, ['-e', "process.stderr.write('a' + '\\u00e9'.repeat(32768) + 'END'); process.exitCode = 1;"]);
    await verify(root);
    expect(readCoverageLog(root)).toBe(`== status ==\nexited 1\n== stdout ==\n\n== stderr ==\n[truncated 5 bytes]\n${'\u00e9'.repeat(32766)}END`);
  }, TIMEOUT);
});

describe('@SCN003 the coverage_failed result points to the log (#759 AC3)', () => {
  it('names the log and the last 5 non-empty stderr lines in the summary, and the evidence entry names the log', async () => {
    const root = await project();
    coverageRun(root, process.execPath, ['-e', "process.stderr.write('line-1\\nline-2\\n\\nline-3\\nline-4\\nline-5\\nline-6\\nline-7\\n'); process.exitCode = 1;"]);
    const artifact = await verify(root);
    expect(byId(artifact)['unit.tests']).toMatchObject({ effectiveStatus: 'failed', selection: { reason: 'coverage_failed' } });
    expect(byId(artifact)['unit.tests'].result.summary)
      .toBe(`coverage_failed: coverage command failed: exited 1; log: ${COVERAGE_LOG}; stderr: line-3 | line-4 | line-5 | line-6 | line-7`);
    expect(selectionEvidence(artifact)).toMatchObject({ kind: 'selection', artifact: COVERAGE_LOG });
  }, TIMEOUT);

  it('cuts the stderr part of the summary to its last 1000 characters', async () => {
    const root = await project();
    const lines = [1, 2, 3, 4, 5].map((n) => `L${n}-${'x'.repeat(300)}`);
    coverageRun(root, process.execPath, ['-e', `process.stderr.write(${JSON.stringify(`${lines.join('\n')}\n`)}); process.exitCode = 1;`]);
    const artifact = await verify(root);
    expect(byId(artifact)['unit.tests'].result.summary)
      .toBe(`coverage_failed: coverage command failed: exited 1; log: ${COVERAGE_LOG}; stderr: ${lines.join(' | ').slice(-1000)}`);
  }, TIMEOUT);

  it('quotes stderr lines split at carriage returns and without terminal codes or control bytes, and records the test failure lines', async () => {
    const root = await project();
    coverageRun(root, process.execPath, ['-e', "process.stderr.write('progress 1\\rprogress 2\\n\\u001b]8;;https://example.test\\u0007\\u001b[31mFAILED tests/app.test.js\\u001b[0m\\u001b]8;;\\u0007\\u0008\\n'); process.exitCode = 1;"]);
    const artifact = await verify(root);
    expect(byId(artifact)['unit.tests'].result.summary)
      .toBe(`coverage_failed: coverage command failed: exited 1; log: ${COVERAGE_LOG}; stderr: progress 1 | progress 2 | FAILED tests/app.test.js`);
    expect(selectionEvidence(artifact).failures).toEqual(['FAILED tests/app.test.js']);
  }, TIMEOUT);

  it('never starts the 1000-character stderr part inside a surrogate pair', async () => {
    const root = await project();
    // 999 characters after the astral character: the 1000-character cut keeps only its low surrogate, which is dropped.
    coverageRun(root, process.execPath, ['-e', `process.stderr.write(${JSON.stringify(`\u{1F600}${'y'.repeat(999)}\n`)}); process.exitCode = 1;`]);
    const artifact = await verify(root);
    expect(byId(artifact)['unit.tests'].result.summary)
      .toBe(`coverage_failed: coverage command failed: exited 1; log: ${COVERAGE_LOG}; stderr: ${'y'.repeat(999)}`);
  }, TIMEOUT);

  it('records the test failure lines of the logged stdout tail only', async () => {
    const root = await project();
    // A failure line before the last 64 Ki characters of stdout is not in the log, so it is not recorded either.
    coverageRun(root, process.execPath, ['-e', "process.stdout.write('not ok 1 early\\n' + 'z'.repeat(70000) + '\\nnot ok 2 late\\n'); process.exitCode = 1;"]);
    const artifact = await verify(root);
    expect(selectionEvidence(artifact).failures).toEqual(['not ok 2 late']);
  }, TIMEOUT);

  it('leaves the log out of the summary and the evidence entry when it cannot be written', async () => {
    const root = await project();
    coverageRun(root, process.execPath, ['-e', "process.stderr.write('boom\\n'); process.exitCode = 1;"]);
    // A file where the evidence directory belongs makes the log unwritable.
    fs.mkdirSync(path.join(root, '.nmg-sdlc/verification'), { recursive: true });
    fs.writeFileSync(path.join(root, '.nmg-sdlc/verification/42'), 'not a directory\n');
    const artifact = await verify(root);
    expect(byId(artifact)['unit.tests'].result.summary).toBe('coverage_failed: coverage command failed: exited 1; stderr: boom');
    expect(selectionEvidence(artifact).artifact).toBeNull();
  }, TIMEOUT);
});

describe('@SCN004 a passing coverage run is unchanged (#759 AC4)', () => {
  it('writes no coverage log, and keeps the coverage decision and the selected tests', async () => {
    const root = await project();
    change(root, 'src/app.js', 'a();\n');
    answer = { mode: 'selected', tests: ['tests/app.test.js'], surfaces: ['app'] };
    report(root, { version: 1, executableLines: ['src/app.js:1'],
      tests: [{ id: 'tests/app.test.js', file: 'tests/app.test.js', lines: ['src/app.js:1'], branches: [], outcomes: [] }] });
    // A log an earlier failed run left is removed by the later run.
    fs.mkdirSync(path.dirname(path.join(root, COVERAGE_LOG)), { recursive: true });
    fs.writeFileSync(path.join(root, COVERAGE_LOG), 'stale\n');
    const artifact = await verify(root);
    expect(fs.existsSync(path.join(root, COVERAGE_LOG))).toBe(false);
    expect(JSON.parse(fs.readFileSync(path.join(root, 'coverage-args.json'), 'utf8'))).toEqual(['tests/app.test.js']);
    expect(byId(artifact)['unit.tests']).toMatchObject({ effectiveStatus: 'passed', selection: { reason: 'selected' }, coverage: { uncovered: [] } });
    expect(artifact.selection.rejection).toBeNull();
  }, TIMEOUT);
});

describe('@SCN004 an afterCoverage validation waits behind the selection checks (#584 AC4)', () => {
  // Stands for a device run: appends its id to late.log each time it starts, and exits 1 while `fail-late` exists.
  const LATE = "const fs=require('node:fs');fs.appendFileSync('late.log','late\\n');process.exitCode=fs.existsSync('fail-late')?1:0";
  const device = { id: 'device.tests', provider: 'builtin.command', required: true, when: { kind: 'always' }, tier: 'change', selection: true,
    afterCoverage: true, config: { program: process.execPath, args: ['-e', LATE], cwd: '.', env: [] } };
  // Fails when the device validation has already started, so a passing coverage check proves the order.
  const COVERAGE_FIRST = "const fs=require('node:fs');if(fs.existsSync('late.log'))process.exit(7);process.stdout.write(fs.readFileSync('coverage-report.json','utf8'))";
  const lateRuns = (root) => (fs.existsSync(path.join(root, 'late.log')) ? fs.readFileSync(path.join(root, 'late.log'), 'utf8').split('\n').filter(Boolean).length : 0);
  const coverageFirst = (root) => {
    fs.writeFileSync(path.join(root, 'steering/test-coverage.json'), `${JSON.stringify({ version: 1,
      suite: { program: process.execPath, args: ['-e', '0'] }, coverage: { program: process.execPath, args: ['-e', COVERAGE_FIRST] } }, null, 2)}\n`);
    fs.appendFileSync(path.join(root, '.gitignore'), 'late.log\nfail-late\n');
    // Committed on main, so the work branch starts from it and the change under test is the only changed path.
    git(root, 'checkout', 'main');
    git(root, 'add', '.');
    git(root, 'commit', '-m', 'coverage command that checks the order');
    git(root, 'checkout', '-B', 'work');
  };
  const prepared = async (extra = {}) => {
    const root = await project({ validations: [device], ...extra });
    coverageFirst(root);
    return root;
  };

  it('reports uncovered changed lines without starting the validation', async () => {
    const root = await prepared();
    change(root, 'src/app.js', 'const a = 1;\nconst b = 2;\n');
    answer = { mode: 'selected', tests: ['tests/app.test.js'], surfaces: ['app'] };
    report(root, { version: 1, executableLines: ['src/app.js:1', 'src/app.js:2'],
      tests: [{ id: 'tests/app.test.js', file: 'tests/app.test.js', lines: ['src/app.js:1'], branches: [], outcomes: [] }] });
    const artifact = await verify(root);
    expect(artifact.selection.rejection).toEqual({ ...NONE, reasonCode: 'selection_uncovered', uncovered: ['src/app.js:2'] });
    expect(lateRuns(root)).toBe(0);
    expect(ranWith(root)).toContain('tests/app.test.js');
    const late = byId(artifact)['device.tests'];
    expect(late).toMatchObject({ applicable: true, effectiveStatus: 'failed', selection: { reason: 'selected' } });
    expect(late.result.summary).toBe('selection_uncovered: src/app.js:2');
    expect(late.durationMs).toBeUndefined();
    expect(byId(artifact)['unit.tests'].effectiveStatus).toBe('failed');
    expect(artifact.coverage.complete).toBe(true);
    expect(artifact.ceiling).not.toBeNull();
  }, TIMEOUT);

  it('runs the validation after a clean coverage check, and a green gate holds its passed result', async () => {
    const root = await prepared();
    change(root, 'src/app.js', 'a();\nb();\n');
    answer = { mode: 'selected', tests: ['tests/app.test.js'], surfaces: ['app'] };
    report(root, testReport(['src/app.js:1', 'src/app.js:2']));
    const artifact = await verify(root);
    // The coverage command exits 7 when the validation started before it.
    expect(artifact.selection.rejection).toBeNull();
    expect(lateRuns(root)).toBe(1);
    const late = byId(artifact)['device.tests'];
    expect(late).toMatchObject({ effectiveStatus: 'passed', selection: { reason: 'selected', selectedCount: 1 } });
    expect(late.request.command.args.at(-1)).toBe('tests/app.test.js');
    expect(late.coverage.counts).toEqual({ changedLines: 2, hitLines: 2, uncovered: 0 });
    expect(artifact.ceiling).toBeNull();
    expect(readiness(artifact)).toMatchObject({ gaps: [], failedLocal: [], failedExternal: [], incomplete: [] });
    // The results stay in manifest order.
    expect(artifact.results.map((result) => result.id)).toEqual(['unit.tests', 'device.tests', 'site.smoke', 'lint']);
  }, TIMEOUT);

  it('fails the gate when the validation fails after a clean coverage check', async () => {
    const root = await prepared();
    change(root, 'src/app.js', 'a();\n');
    fs.writeFileSync(path.join(root, 'fail-late'), '');
    answer = { mode: 'selected', tests: ['tests/app.test.js'], surfaces: ['app'] };
    report(root, testReport(['src/app.js:1']));
    const artifact = await verify(root);
    expect(lateRuns(root)).toBe(1);
    expect(byId(artifact)['device.tests'].effectiveStatus).toBe('failed');
    expect(artifact.selection.rejection).toBeNull();
    expect(byId(artifact)['unit.tests'].effectiveStatus).toBe('passed');
    // A failed required local command defers the project providers.
    expect(byId(artifact).lint.effectiveStatus).toBe('incomplete');
    expect(artifact.ceiling).not.toBeNull();
  }, TIMEOUT);

  it('caps the ceiling when a validation that is not required fails after the checks', async () => {
    const root = await prepared({ validations: [{ ...device, required: false }] });
    change(root, 'src/app.js', 'a();\n');
    fs.writeFileSync(path.join(root, 'fail-late'), '');
    answer = { mode: 'selected', tests: ['tests/app.test.js'], surfaces: ['app'] };
    report(root, testReport(['src/app.js:1']));
    const artifact = await verify(root);
    expect(byId(artifact)['device.tests'].effectiveStatus).toBe('failed');
    expect(artifact.ceiling).toBe('Fail');
  }, TIMEOUT);

  it('runs the validation when a selected test failed, so every ordinary failure is reported at once', async () => {
    const root = await prepared();
    change(root, 'src/app.js', 'a();\n');
    fs.writeFileSync(path.join(root, 'fail-tests'), '');
    answer = { mode: 'selected', tests: ['tests/app.test.js'], surfaces: ['app'] };
    report(root, testReport(['src/app.js:1']));
    const artifact = await verify(root);
    expect(byId(artifact)['unit.tests'].effectiveStatus).toBe('failed');
    expect(lateRuns(root)).toBe(1);
    expect(byId(artifact)['device.tests'].effectiveStatus).toBe('passed');
    expect(artifact.selection.rejection).toBeNull();
    expect(artifact.ceiling).not.toBeNull();
  }, TIMEOUT);

  it('does not start the validation when the coverage command fails, and the gate is not green', async () => {
    const root = await prepared();
    change(root, 'src/app.js', 'a();\n');
    answer = { mode: 'selected', tests: ['tests/app.test.js'], surfaces: ['app'] };
    report(root, { version: 2 });
    const artifact = await verify(root);
    expect(lateRuns(root)).toBe(0);
    expect(byId(artifact)['device.tests']).toMatchObject({ effectiveStatus: 'failed', selection: { reason: 'coverage_failed' } });
    expect(byId(artifact)['unit.tests']).toMatchObject({ effectiveStatus: 'failed', selection: { reason: 'coverage_failed' } });
    expect(artifact.selection.rejection).toBeNull();
    expect(artifact.ceiling).not.toBeNull();
  }, TIMEOUT);

  it('checks coverage first when it is the only opted-in validation that applies', async () => {
    const root = await prepared({ registered: [device, plain], surfaces: [{ id: 'app', sources: ['src/**'] }] });
    change(root, 'src/app.js', 'const a = 1;\nconst b = 2;\n');
    answer = { mode: 'selected', tests: ['tests/app.test.js'], surfaces: ['app'] };
    report(root, { version: 1, executableLines: ['src/app.js:1', 'src/app.js:2'],
      tests: [{ id: 'tests/app.test.js', file: 'tests/app.test.js', lines: ['src/app.js:1'], branches: [], outcomes: [] }] });
    const rejected = await verify(root);
    expect(rejected.selection.rejection.reasonCode).toBe('selection_uncovered');
    expect(lateRuns(root)).toBe(0);
    report(root, testReport(['src/app.js:1', 'src/app.js:2'], { executableLines: ['src/app.js:1', 'src/app.js:2'] }));
    const passed = await verify(root);
    expect(lateRuns(root)).toBe(1);
    expect(passed.ceiling).toBeNull();
  }, TIMEOUT);

  it('runs the validation in place when the gate makes no selection checks', async () => {
    const root = await prepared();
    change(root, 'docs/guide.md', 'text\n');
    answer = { mode: 'selected', tests: [], surfaces: [] };
    const artifact = await verify(root);
    expect(lateRuns(root)).toBe(0);
    expect(byId(artifact)['device.tests']).toMatchObject({ effectiveStatus: 'passed', selection: { reason: 'selection_empty' } });
    expect(artifact.ceiling).toBeNull();
  }, TIMEOUT);

  it('says in the explanation that the validation waits for the coverage check', async () => {
    const root = await prepared();
    change(root, 'src/app.js', 'a();\n');
    answer = { mode: 'selected', tests: ['tests/app.test.js'], surfaces: ['app'] };
    report(root, testReport(['src/app.js:1']));
    const lines = [];
    await verify(root, { onExplain: (text) => lines.push(text) });
    expect(lines.join('\n')).toContain('  device.tests: runs the 1 selected test(s) once the coverage check passes');
    expect(lines.join('\n')).toContain('  unit.tests: runs the 1 selected test(s)\n');
  }, TIMEOUT);

  it.each([
    ['a value other than true', { afterCoverage: false, selection: true }],
    ['a validation that does not opt into the selection', { afterCoverage: true }],
  ])('refuses afterCoverage on %s', async (_name, keys) => {
    const { selection: _selection, afterCoverage: _afterCoverage, ...bare } = device;
    const root = await project({ validations: [{ ...bare, ...keys }] });
    change(root, 'src/app.js', 'a();\n');
    answer = { mode: 'selected', tests: ['tests/app.test.js'], surfaces: ['app'] };
    const artifact = await verify(root);
    expect(artifact.ceiling).toBe('Incomplete');
    expect(artifact.runtimeError).toMatchObject({ reasonCode: 'steering_validation_invalid', summary: 'steering_validation_invalid: afterCoverage' });
  }, TIMEOUT);
});

describe('@SCN005 changed surfaces must be selected (#584 AC5)', () => {
  it('rejects an answer that omits a matched surface before anything runs, naming it', async () => {
    const root = await project();
    change(root, 'site/index.html');
    answer = { mode: 'selected', tests: ['tests/app.test.js'], surfaces: [] };
    const artifact = await verify(root);
    expect(artifact.selection.rejection).toEqual({ ...NONE, reasonCode: 'selection_surface_missing', missingSurfaces: ['site'] });
    expect(ranWith(root)).toBeNull();
    const results = byId(artifact);
    expect(results['unit.tests']).toMatchObject({ effectiveStatus: 'failed', result: { summary: 'selection_surface_missing: site' } });
    expect(results['site.smoke']).toMatchObject({ effectiveStatus: 'failed' });
    // The failed required test validation defers the project providers, as any failed local command does.
    expect(providerRequests).toEqual([]);
    expect(results.lint.effectiveStatus).toBe('incomplete');
  }, TIMEOUT);

  it('requires the surface a committed rename moves a file out of', async () => {
    const root = await project({ baseline: { 'site/a.js': 'a();\n' } });
    fs.mkdirSync(path.join(root, 'lib'));
    git(root, 'mv', 'site/a.js', 'lib/a.js');
    git(root, 'commit', '-m', 'move');
    answer = { mode: 'selected', tests: ['tests/app.test.js'], surfaces: [] };
    report(root, testReport(['lib/a.js:1']));
    const artifact = await verify(root);
    expect(artifact.changedPaths).toEqual(['lib/a.js', 'site/a.js']);
    expect(artifact.selection.rejection).toEqual({ ...NONE, reasonCode: 'selection_surface_missing', missingSurfaces: ['site'] });
  }, TIMEOUT);

  it('fails the gate on a missing surface even when the rejection fails no applicable validation', async () => {
    const root = await project({ surfaces: [{ id: 'app', sources: ['src/**'] }, { id: 'other', sources: ['other/**'] }] });
    const file = path.join(root, 'steering/manifest.json');
    const manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
    manifest.validations[0].when = { kind: 'path_exists', path: 'nothing-here' };
    fs.writeFileSync(file, `${JSON.stringify(manifest, null, 2)}\n`);
    change(root, 'other/a.js');
    answer = { mode: 'selected', tests: [], surfaces: ['app'] };
    const artifact = await verify(root);
    expect(artifact.selection.rejection).toMatchObject({ reasonCode: 'selection_surface_missing', missingSurfaces: ['other'] });
    expect(artifact.results.filter((result) => result.effectiveStatus === 'failed')).toEqual([]);
    expect(artifact.ceiling).toBe('Fail');
    expect(readiness(artifact)).toMatchObject({ status: 'intervention', gaps: [] });
  }, TIMEOUT);

  it('accepts the matched surface plus an extra one', async () => {
    const root = await project();
    change(root, 'site/index.html');
    answer = { mode: 'selected', tests: [], surfaces: ['site', 'other'] };
    const artifact = await verify(root);
    expect(artifact.selection).toMatchObject({ rejection: null, requiredSurfaces: ['site'], surfaces: ['site', 'other'] });
    expect(artifact.ceiling).toBeNull();
  }, TIMEOUT);
});

describe('@SCN006 @SCN001 surface-bound validations run only for selected surfaces (#584 AC5a, AC1)', () => {
  it('rejects a manifest that binds an opted-in validation to a surface, so an unselected surface never skips the selected tests', async () => {
    const root = await project({ surfaces: [{ id: 'app', sources: ['src/**'], validations: ['unit.tests'] }] });
    change(root, 'src/app.js');
    answer = { mode: 'selected', tests: ['tests/app.test.js'], surfaces: [] };
    const artifact = await verify(root);
    expect(artifact.ceiling).toBe('Incomplete');
    expect(artifact.runtimeError).toMatchObject({ reasonCode: 'steering_manifest_invalid' });
    expect(ranWith(root)).toBeNull();
  }, TIMEOUT);

  it('passes a bound validation as surface_not_selected without running it, and runs unbound ones with the scoped request', async () => {
    const root = await project();
    change(root, 'src/app.js');
    answer = { mode: 'selected', tests: ['tests/app.test.js'], surfaces: ['app'] };
    report(root, { version: 1, tests: [{ id: 'tests/app.test.js', file: 'tests/app.test.js', lines: ['src/app.js:1', 'src/app.js:2'], branches: [], outcomes: [] }] });
    const artifact = await verify(root);
    const results = byId(artifact);
    expect(results['site.smoke']).toMatchObject({ effectiveStatus: 'passed', selection: { reason: 'surface_not_selected' } });
    expect(results['site.smoke'].result.evidence[0].summary).toBe('surface_not_selected: no bound surface selected');
    expect(providerRequests).toHaveLength(1);
    expect(providerRequests[0]).toMatchObject({ validationId: 'lint', changedPaths: ['src/app.js'],
      selection: { mode: 'selected', reason: 'selected', surfaces: ['app'] } });
    // The artifact records the changed paths once, at its top level, not in every stored request.
    expect(artifact.changedPaths).toEqual(['src/app.js']);
    expect(results.lint.request).toMatchObject({ validationId: 'lint', selection: { surfaces: ['app'] } });
    expect(Object.hasOwn(results.lint.request, 'changedPaths')).toBe(false);
    expect(artifact.ceiling).toBeNull();
  }, TIMEOUT);

  it('passes bound builtin.command and builtin.artifact validations as surface_not_selected without running them', async () => {
    const command = { id: 'cmd.smoke', provider: 'builtin.command', required: true, when: { kind: 'always' },
      config: { program: process.execPath, args: ['-e', "require('node:fs').writeFileSync('cmd-ran', '');process.exit(1)"], cwd: '.', env: [] } };
    const artifactCheck = { id: 'artifact.check', provider: 'builtin.artifact', required: true, when: { kind: 'always' }, config: { path: 'missing.json', checks: ['json'] } };
    const root = await project({ validations: [command, artifactCheck], surfaces: [{ id: 'app', sources: ['src/**'] },
      { id: 'site', sources: ['site/**'], validations: ['site.smoke', 'cmd.smoke', 'artifact.check'] }] });
    change(root, 'src/app.js');
    answer = { mode: 'selected', tests: ['tests/app.test.js'], surfaces: ['app'] };
    report(root, testReport(['src/app.js:1', 'src/app.js:2']));
    const artifact = await verify(root);
    const results = byId(artifact);
    for (const id of ['cmd.smoke', 'artifact.check', 'site.smoke']) {
      expect(results[id]).toMatchObject({ effectiveStatus: 'passed', selection: { reason: 'surface_not_selected' } });
    }
    expect(fs.existsSync(path.join(root, 'cmd-ran'))).toBe(false);
    expect(artifact.ceiling).toBeNull();
  }, TIMEOUT);

  it('runs a bound validation with the selected surfaces in its request when one of them is selected', async () => {
    const root = await project();
    change(root, 'site/index.html');
    answer = { mode: 'selected', tests: [], surfaces: ['site'] };
    await verify(root);
    const request = providerRequests.find((item) => item.validationId === 'site.smoke');
    expect(request.selection).toEqual({ mode: 'selected', reason: 'selected', surfaces: ['site'] });
    expect(request.changedPaths).toEqual(['site/index.html']);
  }, TIMEOUT);
});

describe('@SCN007 every changed path must be accounted for (#584 AC6)', () => {
  it('rejects a path outside coverage, the selected surfaces, docPaths and fallbackPaths, naming it', async () => {
    const root = await project();
    change(root, 'src/app.js');
    change(root, 'tools/build.sh');
    answer = { mode: 'selected', tests: ['tests/app.test.js'], surfaces: ['app'] };
    report(root, { version: 1, tests: [{ id: 'tests/app.test.js', file: 'tests/app.test.js', lines: ['src/app.js:1', 'src/app.js:2'], branches: [], outcomes: [] }] });
    const artifact = await verify(root);
    expect(artifact.selection.rejection).toEqual({ ...NONE, reasonCode: 'selection_unaccounted', unaccounted: ['tools/build.sh'] });
    const results = byId(artifact);
    expect(results['unit.tests']).toMatchObject({ effectiveStatus: 'failed', result: { summary: 'selection_unaccounted: tools/build.sh' } });
    expect(results['site.smoke']).toMatchObject({ effectiveStatus: 'failed' });
    expect(results.lint.effectiveStatus).toBe('incomplete');
  }, TIMEOUT);

  it('accounts for a changed selected test file and a docs path in a non-empty selection, but not an unselected test file', async () => {
    const root = await project();
    change(root, 'src/app.js', 'a();\n');
    change(root, 'tests/app.test.js', 'test();\n');
    change(root, 'docs/guide.md');
    answer = { mode: 'selected', tests: ['tests/app.test.js'], surfaces: ['app'] };
    report(root, testReport(['src/app.js:1']));
    expect((await verify(root)).ceiling).toBeNull();
    change(root, 'tests/other.test.js', 'test();\n');
    expect((await verify(root)).selection.rejection).toEqual({ ...NONE, reasonCode: 'selection_unaccounted', unaccounted: ['tests/other.test.js'] });
  }, TIMEOUT);

  it('accounts for a deleted file, whether code, a test or a script, since nothing of it is left to cover', async () => {
    const root = await project({ selection: { docPaths: ['docs/**'], coveragePaths: ['lib/**'] },
      baseline: { 'lib/old.js': 'gone();\n', 'tools/old.sh': 'x\n', 'tests/old.test.js': '// old\n' } });
    change(root, 'src/app.js', 'a();\n');
    for (const file of ['lib/old.js', 'tools/old.sh', 'tests/old.test.js']) fs.rmSync(path.join(root, file));
    answer = { mode: 'selected', tests: ['tests/app.test.js', 'tests/old.test.js'], surfaces: ['app'] };
    report(root, testReport(['src/app.js:1']));
    const artifact = await verify(root);
    expect(artifact.selection.tests).toEqual(['tests/app.test.js']);
    expect(artifact.selection.rejection).toBeNull();
    expect(artifact.ceiling).toBeNull();
  }, TIMEOUT);

  it('accounts for the file of a report test that a runner names without a path', async () => {
    const root = await project({ baseline: { 'pkg/app_test.go': 'package app\n' } });
    change(root, 'pkg/app.go', 'package app\nfunc A() {}\n');
    change(root, 'pkg/app_test.go', 'package app\nfunc TestA() {}\n');
    answer = { mode: 'selected', tests: ['TestA'], surfaces: [] };
    report(root, { version: 1, tests: [{ id: 'TestA', file: 'pkg/app_test.go', lines: ['pkg/app.go:1', 'pkg/app.go:2'], branches: [], outcomes: [] }] });
    const artifact = await verify(root);
    expect(artifact.selection.rejection).toBeNull();
    expect(artifact.ceiling).toBeNull();
  }, TIMEOUT);

  it('accounts for a changed path through any selected surface, including one that binds no validation', async () => {
    const root = await project({ selection: { docPaths: ['docs/**'], coveragePaths: ['src/**'] } });
    change(root, 'src/app.js', 'a();\n');
    change(root, 'src/b.js', 'b();\n');
    answer = { mode: 'selected', tests: ['tests/app.test.js'], surfaces: ['app'] };
    report(root, testReport(['src/app.js:1']));
    const artifact = await verify(root);
    expect(artifact.selection.rejection).toBeNull();
    expect(artifact.ceiling).toBeNull();
  }, TIMEOUT);

  it('fails a surface-bound local command that already ran when a path is unaccounted', async () => {
    const build = { id: 'build', provider: 'builtin.command', required: true, when: { kind: 'always' }, tier: 'change',
      config: { program: process.execPath, args: ['-e', '0'], cwd: '.', env: [] } };
    const root = await project({ validations: [build], surfaces: [{ id: 'app', sources: ['src/**'], validations: ['build'] },
      { id: 'site', sources: ['site/**'], validations: ['site.smoke'] }] });
    change(root, 'src/app.js', 'a();\n');
    change(root, 'tools/build.sh');
    answer = { mode: 'selected', tests: ['tests/app.test.js'], surfaces: ['app'] };
    report(root, testReport(['src/app.js:1']));
    const artifact = await verify(root);
    expect(byId(artifact).build).toMatchObject({ effectiveStatus: 'failed', result: { summary: 'selection_unaccounted: tools/build.sh' } });
  }, TIMEOUT);

  it('accounts for a covered path outside every selected surface and docPaths', async () => {
    const root = await project();
    change(root, 'lib/util.js', 'u();\n');
    answer = { mode: 'selected', tests: ['tests/app.test.js'], surfaces: [] };
    report(root, testReport(['lib/util.js:1']));
    const artifact = await verify(root);
    expect(artifact.selection.rejection).toBeNull();
    expect(artifact.ceiling).toBeNull();
  }, TIMEOUT);

  it('accounts for a changed selected test without a coverage config, naming the config state in the evidence', async () => {
    // The config file itself is documentation here, so writing an invalid one leaves every changed path accounted for.
    const root = await project({ coverage: false, selection: { docPaths: ['docs/**', 'steering/test-coverage.json'], fallbackPaths: ['package.json'] } });
    change(root, 'src/app.js', 'a();\n');
    change(root, 'tests/app.test.js', 'test();\n');
    answer = { mode: 'selected', tests: ['tests/app.test.js'], surfaces: ['app'] };
    const artifact = await verify(root);
    expect(artifact.selection.rejection).toBeNull();
    expect(byId(artifact)['unit.tests'].result.evidence.map((item) => item.summary)).toContain('coverage_skipped: steering/test-coverage.json is missing');
    fs.writeFileSync(path.join(root, 'steering/test-coverage.json'), '{ not json');
    const invalid = await verify(root);
    expect(byId(invalid)['unit.tests'].result.evidence.map((item) => item.summary))
      .toContainEqual(expect.stringMatching(/^coverage_skipped: steering\/test-coverage\.json is invalid: /));
    expect(byId(invalid)['unit.tests'].effectiveStatus).toBe('passed');
    expect(invalid.selection.rejection).toBeNull();
    expect(invalid.ceiling).toBeNull();
  }, TIMEOUT);

  it('reports a failing required command as an ordinary failure instead of checking the paths', async () => {
    const check = { id: 'check', provider: 'builtin.command', required: true, when: { kind: 'always' }, tier: 'change',
      config: { program: process.execPath, args: ['-e', 'process.exitCode = 1'], cwd: '.', env: [] } };
    const root = await project({ validations: [check] });
    change(root, 'src/app.js', 'a();\n');
    change(root, 'tools/build.sh');
    answer = { mode: 'selected', tests: ['tests/app.test.js'], surfaces: ['app'] };
    report(root, testReport(['src/app.js:1']));
    const artifact = await verify(root);
    expect(artifact.selection.rejection).toBeNull();
    expect(byId(artifact).check.effectiveStatus).toBe('failed');
    expect(artifact.ceiling).toBe('Incomplete');
  }, TIMEOUT);
});

describe('@SCN008 a redispatch reruns the gate with the supervisor guidance (#584 AC7)', () => {
  it('puts guidance for the current head in the selection prompt and records guidanceSupplied, ignoring another head', async () => {
    const root = await project();
    change(root, 'src/app.js', 'a();\n');
    answer = { mode: 'selected', tests: ['tests/app.test.js'], surfaces: ['app'] };
    report(root, testReport(['src/app.js:1']));
    writeGuidance(root, 42, '0'.repeat(40), 'stale guidance');
    expect((await verify(root)).selection.guidanceSupplied).toBe(false);
    writeGuidance(root, 42, git(root, 'rev-parse', 'HEAD'), 'select the hooks tests');
    const artifact = await verify(root);
    expect(calls).toHaveLength(2);
    expect(calls[0].input).not.toContain('Supervisor guidance:');
    expect(calls[1].input).toContain('Supervisor guidance:\nselect the hooks tests');
    expect(artifact.selection).toMatchObject({ guidanceSupplied: true, reused: false });
  }, TIMEOUT);
});

describe('@SCN009 only a docs-only change may select nothing (#584 AC8)', () => {
  it('passes the opted-in validation as selection_empty and gives providers no surfaces', async () => {
    const root = await project();
    change(root, 'docs/guide.md');
    answer = { mode: 'selected', tests: [], surfaces: [] };
    const artifact = await verify(root);
    expect(byId(artifact)['unit.tests']).toMatchObject({ effectiveStatus: 'passed', selection: { reason: 'selection_empty', fallbackPath: null, selectedCount: 0 } });
    expect(artifact.selection).toMatchObject({ reason: 'selection_empty', rejection: null, surfaces: [] });
    expect(ranWith(root)).toBeNull();
    expect(providerRequests.find((item) => item.validationId === 'lint').selection).toEqual({ mode: 'selected', reason: 'selection_empty', surfaces: [] });
    expect(artifact.ceiling).toBeNull();
  }, TIMEOUT);

  it('requires no surface for a doc path that a surface\'s sources also match, as a version commit changes', async () => {
    const root = await project({ selection: { docPaths: ['docs/**', 'VERSION', 'host/plugin.json'] },
      surfaces: [{ id: 'host', sources: ['host/**'] }, { id: 'site', sources: ['site/**'], validations: ['site.smoke'] }],
      baseline: { 'VERSION': '1.0.0\n', 'host/plugin.json': '{"version":"1.0.0"}\n' } });
    change(root, 'VERSION', '1.1.0\n');
    change(root, 'host/plugin.json', '{"version":"1.1.0"}\n');
    answer = { mode: 'selected', tests: [], surfaces: [] };
    const artifact = await verify(root);
    expect(artifact.selection).toMatchObject({ reason: 'selection_empty', requiredSurfaces: [], rejection: null });
    expect(artifact.ceiling).toBeNull();
    change(root, 'host/hook.js', 'h();\n');
    expect((await verify(root)).selection.rejection).toMatchObject({ reasonCode: 'selection_surface_missing', missingSurfaces: ['host'] });
  }, TIMEOUT);

  it('lets a change that only deletes code select nothing, since nothing of it is left to cover', async () => {
    const root = await project({ baseline: { 'lib/old.js': 'gone();\n' } });
    fs.rmSync(path.join(root, 'lib/old.js'));
    git(root, 'commit', '-am', 'delete lib/old.js');
    answer = { mode: 'selected', tests: [], surfaces: [] };
    const artifact = await verify(root);
    expect(artifact.changedPaths).toEqual(['lib/old.js']);
    expect(artifact.selection).toMatchObject({ reason: 'selection_empty', rejection: null });
    expect(artifact.ceiling).toBeNull();
  }, TIMEOUT);

  it('rejects an empty selection for a change with a code path as selection_empty_code_change', async () => {
    const root = await project();
    change(root, 'docs/guide.md');
    change(root, 'lib/x.js');
    answer = { mode: 'selected', tests: [], surfaces: [] };
    const artifact = await verify(root);
    expect(artifact.selection).toMatchObject({ reason: 'selection_empty', rejection: { reasonCode: 'selection_empty_code_change', unaccounted: ['lib/x.js'] } });
    expect(byId(artifact)['unit.tests'].effectiveStatus).toBe('failed');
  }, TIMEOUT);

  it('rejects an empty selection as selection_empty_code_change when no docPaths are declared', async () => {
    const root = await project({ selection: { fallbackPaths: ['package.json'] } });
    change(root, 'docs/guide.md');
    answer = { mode: 'selected', tests: [], surfaces: [] };
    const artifact = await verify(root);
    expect(artifact.selection).toMatchObject({ reason: 'selection_empty', rejection: { reasonCode: 'selection_empty_code_change', unaccounted: ['docs/guide.md'] } });
  }, TIMEOUT);
});

describe('@SCN010 a fallback path is never a reason to run every test (#584 AC9)', () => {
  it('fails a fallback-path selection whose call keeps failing as selection_failed, running no test', async () => {
    const root = await project();
    change(root, 'package.json', '{}\n');
    const artifact = await verify(root);
    expect(calls).toHaveLength(3);
    expect(artifact.selection).toMatchObject({ mode: 'failed', reason: 'selection_failed', fallbackPath: 'package.json', tests: [], surfaces: [],
      rejection: { reasonCode: 'selection_failed' } });
    expect(artifact.selection.detail).toEqual(expect.any(String));
    expect(ranWith(root)).toBeNull();
    expect(byId(artifact)['unit.tests']).toMatchObject({ effectiveStatus: 'failed', selection: { reason: 'selection_failed' } });
    expect(artifact.ceiling).not.toBeNull();
    // A failed call is not stored, so the next run asks again.
    await verify(root, { reuse: false });
    expect(calls).toHaveLength(6);
  }, TIMEOUT);

  it('refuses an `all` answer on a fallback path and asks again', async () => {
    const root = await project();
    change(root, 'package.json', '{}\n');
    answer = { mode: 'all', tests: [], surfaces: [] };
    const artifact = await verify(root);
    expect(artifact.selection).toMatchObject({ mode: 'failed', reason: 'selection_failed', tests: [], attempts: 3 });
    expect(artifact.selection.detail).toContain('there is no all answer');
    expect(calls[1].input).toContain('Previous answer rejected:');
    expect(ranWith(root)).toBeNull();
  }, TIMEOUT);
});

describe('a fallback-path run runs only what the call names (#643)', () => {
  it('@SCN003 runs only the tests and surfaces the call names, telling it which changed paths are fallback paths', async () => {
    const root = await project();
    change(root, 'package.json', '{}\n');
    change(root, 'site/index.html', '<p>one</p>\n');
    answer = { mode: 'selected', tests: ['tests/app.test.js'], surfaces: ['site', 'other'] };
    report(root, testReport([], { executableLines: [] }));
    const artifact = await verify(root);
    expect(calls).toHaveLength(1);
    expect(calls[0].input).toContain('Fallback paths:\nThese changed paths are build, dependency, harness or configuration files whose reach the diff does not show:\n- package.json\n');
    expect(calls[0].input).not.toContain('Leave `tests` empty');
    expect(artifact.selection).toMatchObject({ mode: 'selected', reason: 'selected', fallbackPath: 'package.json', tests: ['tests/app.test.js'],
      surfaces: ['site', 'other'], requiredSurfaces: ['site'], rejection: null, detail: null });
    expect(ranWith(root)).toEqual(['tests/app.test.js']);
    expect(artifact.ceiling).toBeNull();
    expect(providerRequests.map((request) => request.selection.surfaces)).toEqual([['site', 'other'], ['site', 'other']]);
  }, TIMEOUT);

  it('@SCN003 passes a surface-bound validation as surface_not_selected when the fallback change touches no surface', async () => {
    const root = await project();
    change(root, 'package.json', '{}\n');
    answer = { mode: 'selected', tests: ['tests/app.test.js'], surfaces: [] };
    report(root, testReport([], { executableLines: [] }));
    const artifact = await verify(root);
    expect(artifact.selection).toMatchObject({ mode: 'selected', fallbackPath: 'package.json', surfaces: [] });
    expect(ranWith(root)).toEqual(['tests/app.test.js']);
    expect(byId(artifact)['site.smoke']).toMatchObject({ effectiveStatus: 'passed', selection: { reason: 'surface_not_selected' } });
    expect(byId(artifact)['unit.tests']).toMatchObject({ effectiveStatus: 'passed', selection: { reason: 'selected', selectedCount: 1 } });
    expect(artifact.ceiling).toBeNull();
    // The stored selection is reused while the change is unchanged.
    const again = await verify(root);
    expect(calls).toHaveLength(1);
    expect(again.selection).toMatchObject({ mode: 'selected', surfaces: [], reused: true });
  }, TIMEOUT);

  it('@SCN004 asks the call even when no surface binds a validation', async () => {
    const root = await project({ surfaces: [{ id: 'app', sources: ['src/**'] }, { id: 'other', sources: ['other/**'] }] });
    change(root, 'package.json', '{}\n');
    answer = { mode: 'selected', tests: ['tests/app.test.js'], surfaces: [] };
    report(root, testReport([], { executableLines: [] }));
    const artifact = await verify(root);
    expect(calls).toHaveLength(1);
    expect(artifact.selection).toMatchObject({ mode: 'selected', fallbackPath: 'package.json', tests: ['tests/app.test.js'], surfaces: [] });
    expect(ranWith(root)).toEqual(['tests/app.test.js']);
  }, TIMEOUT);
});

describe('a gate rerun reuses what already passed (#643)', () => {
  const failLintOnce = () => {
    let lintRuns = 0;
    const passing = globalThis.__nmg584Provider;
    globalThis.__nmg584Provider = (request) => {
      if (request.validationId !== 'lint') return passing(request);
      lintRuns += 1;
      providerRequests.push(JSON.parse(JSON.stringify(request)));
      return { schemaVersion: 1, status: lintRuns === 1 ? 'failed' : 'passed', summary: 'lint', identity: request.identity, evidence: [{ kind: 'test', summary: 'lint' }] };
    };
  };
  const ranIds = () => providerRequests.map((request) => request.validationId);
  // A fallback path and a site page change; the call selects the site surface and no test.
  const fallbackChange = (root) => {
    change(root, 'package.json', '{}\n');
    change(root, 'site/index.html', '<p>one</p>\n');
    answer = { mode: 'selected', tests: [], surfaces: ['site'] };
  };

  it('@SCN001 runs only the validation that failed when the gate reruns at an unchanged head', async () => {
    const root = await project();
    fallbackChange(root);
    failLintOnce();
    const first = await verify(root);
    expect(first.ceiling).toBe('Fail');
    expect(ranWith(root)).toBeNull();
    expect(ranIds()).toEqual(['site.smoke', 'lint']);
    fs.rmSync(path.join(root, 'ran.json'), { force: true });
    providerRequests.length = 0;
    const second = await verify(root, { verificationRunId: 'run-2' });
    expect(second.ceiling).toBeNull();
    // The full command and the surface-bound provider are not run again; only the failed validation is.
    expect(ranWith(root)).toBeNull();
    expect(ranIds()).toEqual(['lint']);
    expect(slots).toEqual([]);
    const results = byId(second);
    // The call named no test, so the opted-in command has nothing to run or reuse.
    expect(results['unit.tests']).toMatchObject({ effectiveStatus: 'passed', selection: { reason: 'selection_empty' } });
    expect(results['site.smoke']).toMatchObject({ effectiveStatus: 'passed', reused: { generatedAt: first.generatedAt } });
    expect(results.lint.reused).toBeUndefined();
    // A reused result carries this run's request, so every result of the artifact names one run.
    expect(second.results.map((entry) => entry.request.verification.runId)).toEqual(['run-2', 'run-2', 'run-2']);
    expect(results['site.smoke'].result).toEqual(byId(first)['site.smoke'].result);
    // A third run keeps the time of the run that produced the result.
    const third = await verify(root, { verificationRunId: 'run-3' });
    expect(byId(third)['site.smoke'].reused).toEqual({ generatedAt: first.generatedAt });
    expect(byId(third).lint.reused).toEqual({ generatedAt: second.generatedAt });
  }, TIMEOUT);

  // A head that moves only by a fallback path is not in this table: #778 AC1 carries the validations whose declared paths
  // it does not touch (gate-test-reuse.test.mjs, @SCN001).
  it.each([
    ['the working tree changed', (root) => fs.writeFileSync(path.join(root, 'site/index.html'), '<p>two</p>\n'), {}],
    ['the spec changed', (root) => fs.writeFileSync(path.join(root, 'specs/42-test/design.md'), 'changed\n'), {}],
    ['reuse is turned off', () => {}, { reuse: false }],
  ])('@SCN002 reuses nothing when %s', async (_name, edit, extra) => {
    // The spec is a doc path, so its edit needs no test and still moves the gate.
    const root = await project({ selection: { docPaths: ['docs/**', 'specs/**'], fallbackPaths: ['package.json'] } });
    fallbackChange(root);
    await verify(root);
    fs.rmSync(path.join(root, 'ran.json'), { force: true });
    providerRequests.length = 0;
    edit(root);
    const second = await verify(root, extra);
    expect(ranWith(root)).toBeNull();
    expect(ranIds()).toEqual(['site.smoke', 'lint']);
    expect(second.results.every((entry) => entry.reused === undefined)).toBe(true);
    expect(second.ceiling).toBeNull();
  }, TIMEOUT);

  it('@SCN002 always runs the selected tests and their coverage check, and reuses the other passed results', async () => {
    const root = await project();
    change(root, 'src/app.js', 'const a = 1;\n');
    answer = { mode: 'selected', tests: ['tests/app.test.js'], surfaces: ['app'] };
    report(root, testReport(['src/app.js:1'], { executableLines: ['src/app.js:1'] }));
    const first = await verify(root);
    expect(first.ceiling).toBeNull();
    fs.rmSync(path.join(root, 'ran.json'), { force: true });
    fs.rmSync(path.join(root, 'coverage-args.json'));
    providerRequests.length = 0;
    const second = await verify(root);
    expect(ranWith(root)).toEqual(['tests/app.test.js']);
    expect(JSON.parse(fs.readFileSync(path.join(root, 'coverage-args.json'), 'utf8'))).toEqual(['tests/app.test.js']);
    expect(byId(second)['unit.tests'].reused).toBeUndefined();
    expect(byId(second).lint.reused).toEqual({ generatedAt: first.generatedAt });
    expect(ranIds()).toEqual([]);
    expect(second.ceiling).toBeNull();
  }, TIMEOUT);

  it('@SCN002 --fresh true runs every validation again, and any other value is refused', async () => {
    const root = await project();
    fallbackChange(root);
    const args = ['--project', root, '--issue', '42', '--spec', 'specs/42-test', '--base', 'main'];
    const write = jest.spyOn(process.stdout, 'write').mockImplementation(() => true);
    try {
      await verifySteering(args, { runSelection, models: {} });
      providerRequests.length = 0;
      await verifySteering(args, { runSelection, models: {} });
      expect(ranIds()).toEqual([]);
      await verifySteering([...args, '--fresh', 'true'], { runSelection, models: {} });
      expect(ranIds()).toEqual(['site.smoke', 'lint']);
      await expect(verifySteering([...args, '--fresh', 'yes'], { runSelection, models: {} })).rejects.toThrow('invalid_arguments');
    } finally {
      write.mockRestore();
      process.exitCode = 0;
    }
  }, TIMEOUT);

  it('@SCN002 never reuses a result that did not pass, or one of a run that failed to start', async () => {
    const root = await project();
    fallbackChange(root);
    // The call names a test here, so the failing test command fails the first gate.
    answer = { mode: 'selected', tests: ['tests/app.test.js'], surfaces: ['site'] };
    report(root, testReport([], { executableLines: [] }));
    fs.writeFileSync(path.join(root, 'fail-tests'), '');
    const first = await verify(root);
    expect(byId(first)['unit.tests'].effectiveStatus).toBe('failed');
    fs.rmSync(path.join(root, 'fail-tests'));
    fs.rmSync(path.join(root, 'ran.json'), { force: true });
    const second = await verify(root);
    expect(ranWith(root)).toEqual(['tests/app.test.js']);
    expect(second.results.every((entry) => entry.reused === undefined)).toBe(true);
    expect(second.ceiling).toBeNull();
    fs.writeFileSync(path.join(root, '.nmg-sdlc/verification/42.json'), '{ not json');
    fs.rmSync(path.join(root, 'ran.json'), { force: true });
    const third = await verify(root);
    expect(ranWith(root)).toEqual(['tests/app.test.js']);
    expect(third.results.every((entry) => entry.reused === undefined)).toBe(true);
  }, TIMEOUT);
});

describe('a fallback path changed only by the project version step (#642)', () => {
  const manifestJson = (version, extra = {}) => `${JSON.stringify({ name: 'demo', version, ...extra }, null, 2)}\n`;
  const versioned = () => project({ selection: { docPaths: ['docs/**', 'VERSION'], fallbackPaths: ['package.json', 'app.yaml'] },
    baseline: { 'VERSION': '1.0.0\n', 'package.json': manifestJson('1.0.0'), 'app.yaml': 'name: demo\nversion: 1.0.0+7\n' } });
  const coveredChange = (root) => {
    change(root, 'src/app.js', 'const a = 1;\n');
    answer = { mode: 'selected', tests: ['tests/app.test.js'], surfaces: ['app'] };
    report(root, { version: 1, executableLines: ['src/app.js:1'], tests: [{ id: 'tests/app.test.js', file: 'tests/app.test.js', lines: ['src/app.js:1'], branches: [], outcomes: [] }] });
  };

  it('@SCN001 asks Claude and runs the selected tests when the version mirrors only move to the new version', async () => {
    const root = await versioned();
    coveredChange(root);
    fs.writeFileSync(path.join(root, 'app.yaml'), 'name: demo\nversion: 1.1.0+8\n');
    fs.writeFileSync(path.join(root, 'package.json'), manifestJson('1.1.0'));
    change(root, 'VERSION', '1.1.0\n');
    const artifact = await verify(root);
    expect(calls).toHaveLength(1);
    expect(artifact.selection).toMatchObject({ mode: 'selected', reason: 'selected', fallbackPath: null, rejection: null,
      versionOnlyPaths: ['app.yaml', 'package.json'] });
    expect(artifact.changedPaths).toEqual(['VERSION', 'app.yaml', 'package.json', 'src/app.js']);
    expect(ranWith(root)).toEqual(['tests/app.test.js']);
    expect(byId(artifact)['unit.tests'].effectiveStatus).toBe('passed');
  }, TIMEOUT);

  it('@SCN002 selects nothing for the version step alone', async () => {
    const root = await versioned();
    fs.writeFileSync(path.join(root, 'package.json'), manifestJson('1.1.0'));
    change(root, 'VERSION', '1.1.0\n');
    answer = { mode: 'selected', tests: [], surfaces: [] };
    const artifact = await verify(root);
    expect(artifact.selection).toMatchObject({ mode: 'selected', reason: 'selection_empty', rejection: null, versionOnlyPaths: ['package.json'] });
    expect(ranWith(root)).toBeNull();
  }, TIMEOUT);

  it.each([
    ['another line of the file changes with the version', (root) => {
      fs.writeFileSync(path.join(root, 'package.json'), manifestJson('1.1.0', { dependencies: { left: '2.0.0' } }));
      change(root, 'VERSION', '1.1.0\n');
    }],
    ['a line moves between versions that are not the project version step', (root) => {
      fs.writeFileSync(path.join(root, 'package.json'), manifestJson('1.2.0'));
      change(root, 'VERSION', '1.1.0\n');
    }],
    ['the project version did not change', (root) => {
      change(root, 'package.json', manifestJson('1.1.0'));
    }],
    ['the file also holds an uncommitted edit', (root) => {
      fs.writeFileSync(path.join(root, 'package.json'), manifestJson('1.1.0'));
      change(root, 'VERSION', '1.1.0\n');
      fs.writeFileSync(path.join(root, 'package.json'), manifestJson('1.1.0', { private: true }));
    }],
    ['the version only gains a prefix or suffix that is not build metadata', (root) => {
      fs.writeFileSync(path.join(root, 'package.json'), manifestJson('1.1.0-rc.1'));
      change(root, 'VERSION', '1.1.0\n');
    }],
  ])('@SCN003 asks the call about the fallback path, and runs only what it names, when %s', async (_name, edit) => {
    const root = await versioned();
    coveredChange(root);
    edit(root);
    const artifact = await verify(root);
    expect(calls).toHaveLength(1);
    expect(calls[0].input).toContain('Fallback paths:');
    expect(artifact.selection).toMatchObject({ mode: 'selected', reason: 'selected', fallbackPath: 'package.json', tests: ['tests/app.test.js'] });
    expect(artifact.selection.versionOnlyPaths).toBeUndefined();
    expect(ranWith(root)).toEqual(['tests/app.test.js']);
  }, TIMEOUT);
});

describe('@SCN010 an unsafe answer runs nothing (#584 AC9)', () => {
  it('fails an id that becomes an option once normalized as selection_failed, never appending it', async () => {
    const root = await project();
    change(root, 'src/app.js');
    answer = { mode: 'selected', tests: ['./--config=evil.json'], surfaces: ['app'] };
    const artifact = await verify(root);
    expect(artifact.selection).toMatchObject({ mode: 'failed', reason: 'selection_failed', tests: [],
      detail: 'unsafe test entry (an option, an absolute path or a path with ..): ./--config=evil.json' });
    expect(ranWith(root)).toBeNull();
  }, TIMEOUT);

  (process.platform === 'win32' ? it.skip : it)('fails a test reached through a symlinked directory as selection_failed', async () => {
    const root = await project();
    const outside = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'nmg-584-outside-')));
    roots.push(outside);
    fs.writeFileSync(path.join(outside, 'evil.test.js'), '// outside\n');
    fs.symlinkSync(outside, path.join(root, 'link'));
    change(root, 'src/app.js');
    answer = { mode: 'selected', tests: ['link/evil.test.js'], surfaces: ['app'] };
    const artifact = await verify(root);
    expect(artifact.selection).toMatchObject({ mode: 'failed', reason: 'selection_failed', tests: [] });
    expect(artifact.selection.detail).toContain('link/evil.test.js');
    expect(ranWith(root)).toBeNull();
  }, TIMEOUT);
});

describe('@SCN001 --mode select stores the selection the gate reuses (#584 AC1, FR2)', () => {
  it('refuses an option-shaped base ref before reading the project or asking Claude', async () => {
    // `--all` passes the ref-name character check, so only the leading-dash guard refuses it.
    for (const base of ['--all', '-p']) {
      await expect(verifySteering(['--project', '/nonexistent', '--issue', '42', '--spec', 'specs/42-test', '--base', base, '--mode', 'select'], { runSelection }))
        .rejects.toThrow('invalid_arguments');
    }
    expect(calls).toEqual([]);
  });

  it('asks Claude once for a select run followed by a gate run with the same binding', async () => {
    const root = await project();
    change(root, 'src/app.js');
    answer = { mode: 'selected', tests: ['tests/app.test.js'], surfaces: ['app'] };
    report(root, { version: 1, tests: [{ id: 'tests/app.test.js', file: 'tests/app.test.js', lines: ['src/app.js:1', 'src/app.js:2'], branches: [], outcomes: [] }] });
    const writes = [];
    const write = process.stdout.write;
    process.stdout.write = (chunk) => { writes.push(String(chunk)); return true; };
    try {
      await verifySteering(['--project', root, '--issue', '42', '--spec', 'specs/42-test', '--base', 'main', '--mode', 'select'], { runSelection, models: {} });
    } finally { process.stdout.write = write; }
    const printed = JSON.parse(writes.join(''));
    expect(printed).toMatchObject({ ok: true, selection: { mode: 'selected', tests: ['tests/app.test.js'], surfaces: ['app'] } });
    expect(fs.existsSync(path.join(root, '.nmg-sdlc/verification/42.json'))).toBe(false);
    expect(ranWith(root)).toBeNull();
    const artifact = await verify(root);
    expect(calls).toHaveLength(1);
    expect(artifact.selection).toMatchObject({ reused: true, tests: ['tests/app.test.js'] });
  }, TIMEOUT);
});

describe('@SCN002 the gate reads the selection model from steering/sdlc-models.json (#584 AC2)', () => {
  it('fails the gate as stage_models_invalid with the steering/sdlc-models.json diagnostic', async () => {
    const root = await project();
    change(root, 'src/app.js');
    fs.writeFileSync(path.join(root, 'steering/sdlc-models.json'), JSON.stringify({ version: 1, selection: { model: 'haiku', effort: 'huge' } }));
    const artifact = await runSteeringValidations({ projectRoot: root, issue: 42, specDir: path.join(root, 'specs/42-test'), baseRef: 'main', runSelection });
    expect(artifact.ceiling).toBe('Incomplete');
    expect(artifact.runtimeError.reasonCode).toBe('stage_models_invalid');
    expect(artifact.runtimeError.summary).toContain('steering/sdlc-models.json: selection.effort = "huge"');
    expect(calls).toHaveLength(0);
  }, TIMEOUT);

  it('prints the diagnostic beside the reason code when --mode select fails on the model file', async () => {
    const root = await project();
    change(root, 'src/app.js');
    fs.writeFileSync(path.join(root, 'steering/sdlc-models.json'), JSON.stringify({ version: 1, selection: { model: 'haiku', effort: 'huge' } }));
    const cli = spawnSync(process.execPath, [fileURLToPath(new URL('../sdlc-verify-steering.mjs', import.meta.url)), '--project', root, '--issue', '42', '--spec', 'specs/42-test',
      '--base', 'main', '--mode', 'select'], { encoding: 'utf8' });
    expect(cli.status).toBe(1);
    const printed = JSON.parse(cli.stdout);
    expect(printed).toMatchObject({ ok: false, reasonCode: 'stage_models_invalid' });
    expect(printed.summary).toContain('selection.effort = "huge"');
  }, TIMEOUT);

  it('calls Claude with the configured selection model and effort', async () => {
    const root = await project();
    change(root, 'site/index.html');
    fs.writeFileSync(path.join(root, 'steering/sdlc-models.json'), JSON.stringify({ version: 1, selection: { model: 'sonnet', effort: 'high' } }));
    answer = { mode: 'selected', tests: [], surfaces: ['site'] };
    const artifact = await runSteeringValidations({ projectRoot: root, issue: 42, specDir: path.join(root, 'specs/42-test'), baseRef: 'main', runSelection, acquireSlot });
    expect(calls[0].args.slice(0, 5)).toEqual(['-p', '--model', 'sonnet', '--effort', 'high']);
    expect(artifact.selection).toMatchObject({ model: 'sonnet', effort: 'high' });
  }, TIMEOUT);
});

describe('a passed result is carried to a later head when nothing it depends on changed (#650)', () => {
  const ranIds = () => providerRequests.map((request) => request.validationId);
  const head = (root) => git(root, 'rev-parse', 'HEAD');
  const scoped = (id, include) => ({ id, provider: 'project.site', required: true, when: { kind: 'changed_paths', include }, config: {} });
  const versioned = { VERSION: '1.0.0\n', 'package.json': '{ "version": "1.0.0" }\n', 'tests/more.test.js': '// more\n' };
  const selection = { docPaths: ['docs/**'], fallbackPaths: ['package.json', 'build.json'] };
  const registered = (root, artifact) => matchesRegisteredResults(root, artifact, { issue: 42, specPath: 'specs/42-test', gateHead: head(root),
    reportPath: 'specs/42-test/verification-report.md', run: () => ({ status: 0, stdout: 'main\n', stderr: '' }) });
  // A fallback path and a site page change; the call names the app test and the site surface, and the app test
  // covers the code files the tests below change beside it.
  const codeLines = ['web/a.js:1', 'api/a.js:1', 'api/b.js:1'];
  const fallbackChange = (root) => {
    change(root, 'build.json', '{}\n');
    change(root, 'site/index.html', '<p>one</p>\n');
    answer = { mode: 'selected', tests: ['tests/app.test.js'], surfaces: ['site'] };
    report(root, testReport(codeLines, { executableLines: codeLines }));
  };
  const versionStep = (root) => {
    fs.writeFileSync(path.join(root, 'VERSION'), '1.1.0\n');
    fs.writeFileSync(path.join(root, 'package.json'), '{ "version": "1.1.0" }\n');
    change(root, 'docs/CHANGELOG.md', '## 1.1.0\n');
  };

  it('@SCN001 @SCN004 @SCN005 carries the whole gate over the version step and documentation, running nothing and asking nothing', async () => {
    const root = await project({ selection, baseline: versioned });
    fallbackChange(root);
    const first = await verify(root);
    expect(first.ceiling).toBeNull();
    expect(typeof first.durationMs).toBe('number');
    expect(first.results.every((entry) => typeof entry.durationMs === 'number')).toBe(true);
    const asked = calls.length;
    fs.rmSync(path.join(root, 'ran.json'));
    providerRequests.length = 0;
    versionStep(root);
    const second = await verify(root, { verificationRunId: 'run-2' });
    expect(second.ceiling).toBeNull();
    expect(ranWith(root)).toBeNull();
    expect(ranIds()).toEqual([]);
    expect(calls).toHaveLength(asked);
    expect(second.identity.headSha).toBe(head(root));
    expect(second.carried).toMatchObject({ fromHeadSha: first.identity.headSha, generatedAt: first.generatedAt,
      changedSince: ['VERSION', 'docs/CHANGELOG.md', 'package.json'] });
    for (const entry of second.results) {
      expect(entry).toMatchObject({ effectiveStatus: 'passed', carried: { fromHeadSha: first.identity.headSha, generatedAt: first.generatedAt },
        reused: { generatedAt: first.generatedAt } });
      expect(entry.request.identity.headSha).toBe(head(root));
      expect(entry.request.verification.runId).toBe('run-2');
      expect(entry.result.identity).toEqual(entry.request.identity);
    }
    expect(second.selection).toMatchObject({ mode: 'selected', reason: 'selected', tests: ['tests/app.test.js'], versionOnlyPaths: ['package.json'] });
    // The controller's and delivery's checks accept the carried record at the new head.
    expect(readiness(second).gaps).toEqual([]);
    expect(registered(root, second)).toBe(true);
    // A second carry keeps the head and time of the run that produced the results.
    change(root, 'docs/notes.md', 'note\n');
    const third = await verify(root, { verificationRunId: 'run-3' });
    expect(ranIds()).toEqual([]);
    expect(byId(third).lint.carried).toEqual({ fromHeadSha: first.identity.headSha, generatedAt: first.generatedAt });
  }, TIMEOUT);

  it('@SCN002 @SCN004 carries a validation whose declared paths did not change and runs the others', async () => {
    const root = await project({ selection, validations: [scoped('web.tests', ['web/**']), scoped('api.tests', ['api/**'])] });
    change(root, 'web/a.js', 'a\n');
    change(root, 'api/a.js', 'a\n');
    fallbackChange(root);
    const first = await verify(root);
    expect(first.ceiling).toBeNull();
    fs.rmSync(path.join(root, 'ran.json'));
    providerRequests.length = 0;
    change(root, 'api/b.js', 'b\n');
    const second = await verify(root, { verificationRunId: 'run-2' });
    expect(second.ceiling).toBeNull();
    // web.tests (web/**) and site.smoke (the site surface) are carried; api.tests and the validations that declare
    // no dependency run again.
    expect(ranIds()).toEqual(['api.tests', 'lint']);
    expect(ranWith(root)).toEqual(['tests/app.test.js']);
    expect(second.carried).toBeUndefined();
    const results = byId(second);
    expect(results['web.tests'].carried).toEqual({ fromHeadSha: first.identity.headSha, generatedAt: first.generatedAt });
    expect(results['site.smoke'].carried).toEqual({ fromHeadSha: first.identity.headSha, generatedAt: first.generatedAt });
    expect(results['api.tests'].carried).toBeUndefined();
    expect(results.lint.carried).toBeUndefined();
    expect(readiness(second).gaps).toEqual([]);
    expect(registered(root, second)).toBe(true);
  }, TIMEOUT);

  // A fallback path changed is not in this table: #778 AC1 carries a validation whose declared paths it does not touch
  // (gate-test-reuse.test.mjs, @SCN001), and runs one that declares nothing (@SCN002).
  it.each([
    ['the tree is dirty', (root) => { change(root, 'docs/notes.md', 'note\n'); fs.writeFileSync(path.join(root, 'docs/notes.md'), 'edited\n'); }, {}],
    ['a fresh run is asked for', (root) => change(root, 'docs/notes.md', 'note\n'), { reuse: false }],
    ['the earlier head is not an ancestor', (root) => { git(root, 'commit', '--amend', '-m', 'rewritten'); }, {}],
  ])('@SCN003 carries nothing when %s', async (_name, edit, extra) => {
    const root = await project({ selection, validations: [scoped('web.tests', ['web/**'])] });
    change(root, 'web/a.js', 'a\n');
    fallbackChange(root);
    expect((await verify(root)).ceiling).toBeNull();
    providerRequests.length = 0;
    edit(root);
    const second = await verify(root, extra);
    expect(ranIds()).toEqual(['web.tests', 'site.smoke', 'lint']);
    expect(second.results.every((entry) => entry.carried === undefined)).toBe(true);
  }, TIMEOUT);

  it('@SCN003 carries nothing from a gate that did not pass', async () => {
    const root = await project({ selection });
    fallbackChange(root);
    fs.writeFileSync(path.join(root, 'fail-tests'), '');
    expect((await verify(root)).ceiling).not.toBeNull();
    fs.rmSync(path.join(root, 'fail-tests'));
    fs.rmSync(path.join(root, 'ran.json'));
    change(root, 'docs/notes.md', 'note\n');
    const second = await verify(root);
    expect(ranWith(root)).toEqual(['tests/app.test.js']);
    expect(second.carried).toBeUndefined();
    expect(second.ceiling).toBeNull();
  }, TIMEOUT);

  it('@SCN003 carries an opted-in validation only when the earlier gate ran every test now selected inside its paths', async () => {
    const RECORD_SCOPED = "const fs=require('node:fs');fs.mkdirSync('.nmg-sdlc',{recursive:true});fs.writeFileSync('.nmg-sdlc/scoped.json', JSON.stringify(process.argv.slice(1)))";
    const optedScoped = { id: 'scoped.tests', provider: 'builtin.command', required: true, selection: true, tier: 'change',
      when: { kind: 'changed_paths', include: ['src/**', 'tests/**'] }, config: { program: process.execPath, args: ['-e', RECORD_SCOPED], cwd: '.', env: [] } };
    const ranScoped = (root) => fs.existsSync(path.join(root, '.nmg-sdlc/scoped.json'));
    const root = await project({ selection, validations: [optedScoped], baseline: { 'tests/more.test.js': '// more\n' } });
    change(root, 'src/app.js', 'const a = 1;\n');
    answer = { mode: 'selected', tests: ['tests/app.test.js'], surfaces: ['app'] };
    report(root, testReport(['src/app.js:1'], { executableLines: ['src/app.js:1'] }));
    const first = await verify(root);
    expect(first.ceiling).toBeNull();
    expect(ranScoped(root)).toBe(true);
    fs.rmSync(path.join(root, '.nmg-sdlc/scoped.json'));
    // A change outside its paths, with the same tests selected: carried.
    change(root, 'other/x.js', 'x\n');
    answer = { mode: 'selected', tests: ['tests/app.test.js'], surfaces: ['app', 'other'] };
    const second = await verify(root, { verificationRunId: 'run-2' });
    expect(second.ceiling).toBeNull();
    expect(ranScoped(root)).toBe(false);
    expect(byId(second)['scoped.tests']).toMatchObject({ carried: { fromHeadSha: first.identity.headSha }, selection: { reason: 'selected' } });
    expect(byId(second)['unit.tests'].carried).toBeUndefined();
    // A test the earlier gate did not run is now selected inside its paths: it runs.
    change(root, 'other/y.js', 'y\n');
    answer = { mode: 'selected', tests: ['tests/app.test.js', 'tests/more.test.js'], surfaces: ['app', 'other'] };
    const third = await verify(root, { verificationRunId: 'run-3' });
    expect(ranScoped(root)).toBe(true);
    expect(byId(third)['scoped.tests'].carried).toBeUndefined();
  }, TIMEOUT);
});

// Captures what `fn` writes to stdout and stderr, so a CLI's output can be asserted without printing it.
async function captureOutput(fn) {
  const out = [];
  const err = [];
  const stdoutWrite = process.stdout.write;
  const stderrWrite = process.stderr.write;
  process.stdout.write = (chunk) => { out.push(String(chunk)); return true; };
  process.stderr.write = (chunk) => { err.push(String(chunk)); return true; };
  try {
    await fn();
  } finally {
    process.stdout.write = stdoutWrite;
    process.stderr.write = stderrWrite;
  }
  return { stdout: out.join(''), stderr: err.join('') };
}

// A project whose manifest registers no validation and no selection: the gate has nothing to run or to select.
async function emptyProject() {
  const root = await project();
  const file = path.join(root, 'steering/manifest.json');
  const manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
  manifest.validations = [];
  delete manifest.selection;
  manifest.surfaces = [{ id: 'app', sources: ['src/**'] }];
  fs.writeFileSync(file, `${JSON.stringify(manifest, null, 2)}\n`);
  git(root, 'add', '.');
  git(root, 'commit', '-m', 'register no validation');
  return root;
}

describe('@SCN001 the selection is explained before any validation runs (#658 AC1)', () => {
  it('prints one explanation before the first provider request, naming each validation and selected test with its reason', async () => {
    const root = await project();
    change(root, 'src/app.js');
    answer = { mode: 'selected', tests: ['tests/app.test.js'], surfaces: ['app'] };
    report(root, { version: 1, tests: [{ id: 'tests/app.test.js', file: 'tests/app.test.js', lines: ['src/app.js:1', 'src/app.js:2'], branches: [], outcomes: [] }] });
    const explained = [];
    const artifact = await verify(root, { onExplain: (text) => explained.push({ text, requests: providerRequests.length, ranBefore: ranWith(root) }) });
    expect(explained).toHaveLength(1);
    expect(explained[0]).toMatchObject({ requests: 0, ranBefore: null });
    const { text } = explained[0];
    expect(text).toMatch(/^Gate selection for #42: 1 changed path\(s\)\n/);
    expect(text).toContain('Surfaces: app (required)');
    expect(text).toContain('1 test(s) selected by the gate:selection call (claude:');
    expect(text).toContain('\n    tests/app.test.js\n');
    expect(text).toContain('  unit.tests: runs the 1 selected test(s)');
    expect(text).toContain('  site.smoke: passes without running: no bound surface selected');
    expect(text).toContain('  lint: runs: always');
    expect(artifact.selection).toMatchObject({ mode: 'selected', tests: ['tests/app.test.js'] });
    // The explanation is advisory: a hook that throws leaves the gate's result unchanged.
    const again = await verify(root, { onExplain: () => { throw new Error('printing failed'); } });
    expect(again.ceiling).toBe(artifact.ceiling);
  }, TIMEOUT);

  it('gives --mode select the same explanation on stderr', async () => {
    const root = await project();
    change(root, 'src/app.js');
    answer = { mode: 'selected', tests: ['tests/app.test.js'], surfaces: ['app'] };
    const { stderr } = await captureOutput(() => verifySteering(['--project', root, '--issue', '42', '--spec', 'specs/42-test', '--base', 'main', '--mode', 'select'], { runSelection, models: {} }));
    expect(stderr).toMatch(/^Gate selection for #42: 1 changed path\(s\)\n/);
    expect(stderr).toContain('  unit.tests: runs the 1 selected test(s)');
    expect(stderr).toContain('  lint: runs: always');
    expect(ranWith(root)).toBeNull();
  }, TIMEOUT);

  it('lists each registered validation with whether it runs and why', () => {
    const runtime = { selection: null, surfaces: [], validations: [
      { id: 'docs.lint', when: { kind: 'changed_paths', include: ['docs/**'] } },
      { id: 'never.runs', when: { kind: 'changed_paths', include: ['zzz/**'] } },
      { id: 'always.runs', when: { kind: 'always' } },
      { id: 'exists.runs', when: { kind: 'path_exists', path: 'x' } },
    ] };
    const text = explainSelection({ issue: 42, runtime, paths: ['docs/guide.md'], applies: (validation) => validation.id !== 'never.runs' });
    expect(text).toContain('  docs.lint: runs: changed path `docs/guide.md` matches its condition');
    expect(text).toContain('  never.runs: not run: not applicable to this change');
    expect(text).toContain('  always.runs: runs: always');
    expect(text).toContain('  exists.runs: runs: condition path_exists holds');
  });

  it('explains a failed selection: no test runs and the gate rejects it', () => {
    const runtime = { selection: { docPaths: [] }, surfaces: [], validations: [{ id: 'unit.tests', when: { kind: 'always' }, selection: true }] };
    const failed = explainSelection({ issue: 42, runtime, paths: ['src/app.js'], applies: () => true,
      selection: { mode: 'failed', reason: 'selection_failed', tests: [], surfaces: [], requiredSurfaces: [], model: 'opus', fallbackPath: null,
        attempts: 3, detail: 'claude exited 1' }, selectedSurfaces: [] });
    expect(failed).toContain('Tests:\n  no test runs: the selection call failed after 3 attempt(s): claude exited 1; the gate rejects the selection as selection_failed\n');
    expect(failed).toContain('  unit.tests: fails: the selection call failed (selection_failed)');
    expect(failed).not.toContain('every test runs');
  });
});

describe('@SCN002 a changed fallback path names its glob and the tests the call chose (#658 AC2)', () => {
  it('lists the selected tests and names each changed fallback path with the glob it matched', async () => {
    const root = await project({ selection: { docPaths: ['docs/**'], fallbackPaths: ['package.json', 'config/**'] } });
    change(root, 'package.json', '{}\n');
    change(root, 'config/app.json', '{}\n');
    answer = { mode: 'selected', tests: ['tests/app.test.js'], surfaces: ['other'] };
    report(root, testReport([], { executableLines: [] }));
    const explained = [];
    const artifact = await verify(root, { onExplain: (text) => explained.push(text) });
    expect(artifact.selection).toMatchObject({ mode: 'selected', reason: 'selected', tests: ['tests/app.test.js'] });
    expect(explained).toHaveLength(1);
    expect(explained[0]).toContain('Tests:\n  1 test(s) selected by the gate:selection call (claude:opus)\n    tests/app.test.js\n');
    expect(explained[0]).toContain('  changed path `package.json` matches fallback glob `package.json`: its tests were chosen by the selection call');
    expect(explained[0]).toContain('  changed path `config/app.json` matches fallback glob `config/**`: its tests were chosen by the selection call');
    expect(explained[0]).not.toContain('every test runs');
  }, TIMEOUT);
});

describe('@SCN004 a manifest with zero validations warns without failing (#658 AC4)', () => {
  it('records no_validation_registered in the artifact, prints it on the CLI, and leaves the ceiling null', async () => {
    const root = await emptyProject();
    change(root, 'src/app.js');
    const explained = [];
    const artifact = await verify(root, { onExplain: (text) => explained.push(text) });
    const warning = { reasonCode: 'no_validation_registered', summary: 'steering/manifest.json registers no validation, so the gate ran nothing' };
    expect(artifact.warnings).toEqual([warning]);
    expect(artifact.ceiling).toBeNull();
    expect(artifact.results).toEqual([]);
    expect(explained[0]).toContain('Tests:\n  no change selection is declared');
    expect(explained[0]).toContain('warning: no_validation_registered: steering/manifest.json registers no validation, so the gate runs nothing');
    const { stdout, stderr } = await captureOutput(() => verifySteering(['--project', root, '--issue', '42', '--spec', 'specs/42-test', '--base', 'main'], { runSelection, models: {} }));
    expect(stderr).toContain(`warning: ${warning.reasonCode}: ${warning.summary}\n`);
    expect(JSON.parse(stdout)).toMatchObject({ ok: true, ceiling: null, warnings: [warning] });
  }, TIMEOUT);
});

describe('@SCN004 the preview content follows the selection (#680 AC4)', () => {
  // A project that registers only the selection validation, so every applicable validation is the one under test.
  const selectionOnly = (selection, surfaces = [{ id: 'app', sources: ['src/**'] }]) => project({
    registered: [{ ...tests, selection: true }], surfaces, selection });
  const fallbacks = { docPaths: ['docs/**'], fallbackPaths: ['.gitignore', 'package.json', 'steering/**'] };
  const SELECTED_TEST = { mode: 'selected', tests: ['tests/app.test.js'], surfaces: ['app'] };
  const NO_TEST = { mode: 'selected', tests: [], surfaces: [] };

  // `asks` is whether the selection call is made: every change with a declared selection is sent to it, fallback paths
  // included.
  it.each([
    ['a source file with one selected test', () => selectionOnly({ docPaths: ['docs/**'] }), (root) => change(root, 'src/app.js'),
      SELECTED_TEST, { selected: ['unit.tests'], empty: false, asks: true }],
    ['only the fallback paths ".gitignore" and a steering text file', () => selectionOnly(fallbacks),
      (root) => { change(root, '.gitignore', 'x\n'); change(root, 'steering/notes.md', 'notes\n'); },
      SELECTED_TEST, { selected: ['unit.tests'], empty: false, asks: true }],
    ['a fallback source file and ".gitignore"', () => selectionOnly(fallbacks),
      (root) => { change(root, 'package.json', '{}\n'); change(root, '.gitignore', 'x\n'); },
      SELECTED_TEST, { selected: ['unit.tests'], empty: false, asks: true }],
    ['only a documentation file', () => selectionOnly({ docPaths: ['docs/**'] }), (root) => change(root, 'docs/readme.md', 'docs\n'),
      NO_TEST, { selected: [], empty: true, asks: true }],
    ['no validation registered', () => emptyProject(), (root) => change(root, 'src/app.js'),
      null, { selected: [], empty: true, asks: false }],
  ])('@SCN004 previews %s with the selected and empty values the selection gives', async (_name, setup, edit, given, expected) => {
    const root = await setup();
    edit(root);
    answer = given;
    const { preview, explanation } = await verify(root, { previewOnly: true });
    expect(preview).toMatchObject({ headSha: git(root, 'rev-parse', 'HEAD'), selected: expected.selected, empty: expected.empty });
    expect(preview).not.toHaveProperty('nonCodeWholeSuite');
    // Each validation's reason is the reason the explanation prints for it.
    for (const entry of preview.validations) expect(explanation.split('\n')).toContain(`  ${entry.id}: ${entry.reason}`);
    expect(calls).toHaveLength(expected.asks ? 1 : 0);
  }, TIMEOUT);
});

describe('@SCN005 a gate that carries every result is previewed as carried (#680 AC5)', () => {
  const versioned = { VERSION: '1.0.0\n', 'package.json': '{ "version": "1.0.0" }\n', 'tests/more.test.js': '// more\n' };
  const selection = { docPaths: ['docs/**'], fallbackPaths: ['package.json', 'build.json'] };
  it('previews every applicable validation as carried from the earlier head, with no selection call and no empty warning', async () => {
    const root = await project({ selection, baseline: versioned });
    change(root, 'build.json', '{}\n');
    change(root, 'site/index.html', '<p>one</p>\n');
    answer = { mode: 'selected', tests: [], surfaces: ['site'] };
    const first = await verify(root);
    expect(first.ceiling).toBeNull();
    const asked = calls.length;
    // The first gate ran the selected tests; the preview must not run them again, so the marker starts clear.
    fs.rmSync(path.join(root, 'ran.json'), { force: true });
    fs.writeFileSync(path.join(root, 'VERSION'), '1.1.0\n');
    fs.writeFileSync(path.join(root, 'package.json'), '{ "version": "1.1.0" }\n');
    change(root, 'docs/CHANGELOG.md', '## 1.1.0\n');
    const { preview, explanation } = await verify(root, { previewOnly: true, verificationRunId: 'run-2' });
    const carriedReason = `carried: passed at ${first.identity.headSha}, nothing it depends on changed`;
    expect(preview).toMatchObject({ carriedFrom: first.identity.headSha, selected: [], empty: false });
    expect(preview.validations.length).toBeGreaterThan(0);
    for (const entry of preview.validations) expect(entry).toMatchObject({ runs: false, carried: true, reason: carriedReason });
    expect(explanation.split('\n')).toContain(`  unit.tests: ${carriedReason}`);
    expect(explanation).not.toContain('warning');
    expect(calls).toHaveLength(asked);
    expect(ranWith(root)).toBeNull();
    // The preview wrote no gate artifact: the record still names the earlier head.
    expect(JSON.parse(fs.readFileSync(path.join(root, '.nmg-sdlc/verification/42.json'), 'utf8')).identity.headSha).toBe(first.identity.headSha);
  }, TIMEOUT);
});

describe('@SCN006 the preview changes nothing the gate does (#680 AC6)', () => {
  // A project whose branch changes one source file that the one selected test covers.
  const selectingProject = async () => {
    const root = await project();
    change(root, 'src/app.js');
    answer = { mode: 'selected', tests: ['tests/app.test.js'], surfaces: ['app'] };
    report(root, { version: 1, tests: [{ id: 'tests/app.test.js', file: 'tests/app.test.js', lines: ['src/app.js:1', 'src/app.js:2'], branches: [], outcomes: [] }] });
    return root;
  };

  it('@SCN006 writes no gate artifact, leaves one selection call for the gate to reuse, and runs what a gate without a preview runs', async () => {
    const previewed = await selectingProject();
    await verify(previewed, { previewOnly: true });
    expect(fs.existsSync(path.join(previewed, '.nmg-sdlc/verification/42.json'))).toBe(false);
    expect(calls).toHaveLength(1);
    expect(ranWith(previewed)).toBeNull();
    const gated = await verify(previewed);
    expect(calls).toHaveLength(1);
    expect(gated.selection).toMatchObject({ reused: true, tests: ['tests/app.test.js'] });
    const plain = await selectingProject();
    const without = await verify(plain);
    expect(calls).toHaveLength(2);
    expect(gated.ceiling).toBe(without.ceiling);
    expect(gated.results.map(({ id, effectiveStatus }) => [id, effectiveStatus]))
      .toEqual(without.results.map(({ id, effectiveStatus }) => [id, effectiveStatus]));
  }, TIMEOUT);
});

describe('@SCN008 the command line returns the explanation and the preview (#680 AC8)', () => {
  it('@SCN008 --mode select prints exactly the keys ok, selection and explanation on stdout, and the same explanation on stderr', async () => {
    const root = await project();
    change(root, 'src/app.js');
    answer = { mode: 'selected', tests: ['tests/app.test.js'], surfaces: ['app'] };
    const { stdout, stderr } = await captureOutput(() => verifySteering(['--project', root, '--issue', '42', '--spec', 'specs/42-test', '--base', 'main', '--mode', 'select'], { runSelection, models: {} }));
    const printed = JSON.parse(stdout);
    expect(Object.keys(printed).sort()).toEqual(['explanation', 'ok', 'selection']);
    expect(printed).toMatchObject({ ok: true, selection: { mode: 'selected', tests: ['tests/app.test.js'], surfaces: ['app'] } });
    expect(printed.explanation).toMatch(/^Gate selection for #42: 1 changed path\(s\)\n/);
    expect(stderr).toContain(`${printed.explanation}\n`);
  }, TIMEOUT);

  it('@SCN008 --mode preview prints ok, the preview and the explanation, and runs no validation', async () => {
    const root = await project();
    change(root, 'src/app.js');
    answer = { mode: 'selected', tests: ['tests/app.test.js'], surfaces: ['app'] };
    const { stdout } = await captureOutput(() => verifySteering(['--project', root, '--issue', '42', '--spec', 'specs/42-test', '--base', 'main', '--mode', 'preview'], { runSelection, models: {} }));
    const printed = JSON.parse(stdout);
    expect(Object.keys(printed).sort()).toEqual(['explanation', 'ok', 'preview']);
    expect(printed).toMatchObject({ ok: true, preview: { selected: expect.arrayContaining(['unit.tests']), empty: false } });
    expect(printed.explanation).toMatch(/^Gate selection for #42: 1 changed path\(s\)\n/);
    expect(ranWith(root)).toBeNull();
    expect(fs.existsSync(path.join(root, '.nmg-sdlc/verification/42.json'))).toBe(false);
  }, TIMEOUT);

  it('@SCN008 --mode preview --tier full fails with invalid_arguments', async () => {
    await expect(verifySteering(['--project', '/nonexistent', '--issue', '42', '--spec', 'specs/42-test', '--mode', 'preview', '--tier', 'full'], { runSelection, models: {} }))
      .rejects.toThrow('invalid_arguments');
    expect(calls).toEqual([]);
  });
});
