// Scenario implementations for specs/712-…/feature.gherkin: the test-layer migration asks the coverage command for
// every test with NMG_SDLC_COVERAGE_ALL=1, this repository's command honors it, and the pre-merge gate never sends it.
import { afterEach, describe, expect, it } from '@jest/globals';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { applySteeringPlan, createInitializePlan } from '../sdlc-steering.mjs';
import { runSteeringValidations } from '../../src/sdlc-verification-runtime.mjs';
import { requestedTestFiles } from '../jest-per-test-coverage.mjs';
import { COVERAGE_ALL_ENV } from '../test-coverage.mjs';
import { beginTestLayersBatch, gateTestLayersBatch, testLayersCandidates, testLayersReport } from '../upgrade-test-layers.mjs';

const coverageScript = fileURLToPath(new URL('../jest-per-test-coverage.mjs', import.meta.url));
const CALLS = '.nmg-sdlc/coverage-calls.ndjson';
const roots = [];
const savedSignal = process.env[COVERAGE_ALL_ENV];

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
  if (savedSignal === undefined) delete process.env[COVERAGE_ALL_ENV];
  else process.env[COVERAGE_ALL_ENV] = savedSignal;
});

const TESTS = [
  { id: 'cart.feature:add', file: 'features/cart.feature', lines: ['src/cart.js:1'], branches: [], outcomes: ['adds-item'] },
  { id: 'cart.test.js:add', file: 'test/cart.test.js', lines: ['src/cart.js:1'], branches: [], outcomes: ['adds-item'] },
];
// Reports every listed test whose file still exists, whatever it is given. With `record` it first appends the signal
// and its own arguments to an ignored log, so a test can read what each run received.
const coverageSource = (record) => `import fs from 'node:fs';
${record ? `fs.mkdirSync('.nmg-sdlc', { recursive: true });
fs.appendFileSync(${JSON.stringify(CALLS)}, JSON.stringify({ all: process.env.${COVERAGE_ALL_ENV} ?? null, args: process.argv.slice(2) }) + '\\n');` : ''}
const tests = ${JSON.stringify(TESTS)}.filter((test) => fs.existsSync(test.file));
process.stdout.write(JSON.stringify({ version: 1, tests }));
`;

const write = (root, rel, text) => {
  const target = path.join(root, ...rel.split('/'));
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, text);
};

const git = (root, ...args) => {
  const result = spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  if (result.status !== 0) throw new Error(result.stderr || result.stdout);
  return result.stdout.trim();
};

const tempRoot = (prefix) => {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  roots.push(root);
  return root;
};

// A committed project that keeps only bdd, with one scenario and one unit test it covers entirely.
function migrationProject({ record }) {
  const root = tempRoot('nmg-712-migration-');
  const files = {
    '.gitignore': '.nmg-sdlc/\n',
    'features/cart.feature': 'Feature: Cart\n',
    'test/cart.test.js': '// fixture\n',
    'src/cart.js': 'export const cart = [];\n',
    'tools/suite.mjs': 'process.exit(0);\n',
    'tools/coverage.mjs': coverageSource(record),
    'steering/test-layers.json': `${JSON.stringify({ version: 1, kept: ['bdd'] }, null, 2)}\n`,
    'steering/test-coverage.json': `${JSON.stringify({ version: 1,
      suite: { program: process.execPath, args: ['tools/suite.mjs'] },
      coverage: { program: process.execPath, args: ['tools/coverage.mjs', '--configured'] } }, null, 2)}\n`,
  };
  for (const [rel, text] of Object.entries(files)) write(root, rel, text);
  git(root, 'init', '-q');
  git(root, '-c', 'user.email=t@example.com', '-c', 'user.name=t', 'add', '-A');
  git(root, '-c', 'user.email=t@example.com', '-c', 'user.name=t', 'commit', '-q', '-m', 'fixture');
  return root;
}

const calls = (root) => fs.readFileSync(path.join(root, ...CALLS.split('/')), 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line));

const EXPECTED_BATCHES = [{ id: 'batch-001', file: 'test/cart.test.js', type: 'unit', feature: 'features/cart.feature',
  tests: [{ id: 'cart.test.js:add', label: 'duplicate', coveredBy: ['cart.feature:add'] }] }];

// A repository layout like this one: Jest test files under scripts/, plus files the whole-suite run must leave out.
function scriptsRoot() {
  const root = tempRoot('nmg-712-scripts-');
  for (const rel of [
    'scripts/__tests__/b.test.mjs',
    'scripts/__tests__/a.test.mjs',
    'scripts/__tests__/nested/helper.mjs',
    'scripts/tools/c.spec.mjs',
    'scripts/__tests__/__fixtures__/fixture.test.mjs',
    'scripts/node_modules/pkg/__tests__/dep.test.mjs',
    'scripts/__tests__/notes.md',
    'scripts/tool.mjs',
    'hooks/register.test.ts',
  ]) write(root, rel, '\n');
  return root;
}

const ALL_FILES = [
  'scripts/__tests__/a.test.mjs',
  'scripts/__tests__/b.test.mjs',
  'scripts/__tests__/nested/helper.mjs',
  'scripts/tools/c.spec.mjs',
];

describe('@SCN001 The migration names whole-suite coverage on every coverage run', () => {
  it('sets NMG_SDLC_COVERAGE_ALL=1 and passes only the configured arguments for candidates, begin, gate and report', () => {
    delete process.env[COVERAGE_ALL_ENV];
    const root = migrationProject({ record: true });

    expect(testLayersCandidates(root)).toMatchObject({ ok: true, batches: EXPECTED_BATCHES });
    expect(beginTestLayersBatch(root, 'batch-001')).toMatchObject({ ok: true, status: 'begun' });
    fs.rmSync(path.join(root, 'test/cart.test.js'));
    expect(gateTestLayersBatch(root, 'batch-001')).toMatchObject({ ok: true, status: 'accepted' });
    expect(testLayersReport(root)).toMatchObject({ ok: true });

    expect(calls(root)).toEqual(Array.from({ length: 4 }, () => ({ all: '1', args: ['--configured'] })));
    expect(process.env[COVERAGE_ALL_ENV]).toBeUndefined();
  });
});

describe("@SCN002 This repository's coverage command reports every Jest test file on the signal", () => {
  it('lists every Jest test file under scripts/, sorted, and nothing Jest does not run', () => {
    expect(requestedTestFiles([], { [COVERAGE_ALL_ENV]: '1' }, scriptsRoot())).toEqual({ files: ALL_FILES });
  });
});

describe('@SCN003 No test ids and no signal is still a usage error', () => {
  it.each([
    ['unset', {}],
    ['empty', { [COVERAGE_ALL_ENV]: '' }],
    ['0', { [COVERAGE_ALL_ENV]: '0' }],
    ['true', { [COVERAGE_ALL_ENV]: 'true' }],
  ])('refuses a run with no ids when the signal is %s', (_state, env) => {
    expect(requestedTestFiles([], env, scriptsRoot())).toEqual({ usage: 'jest-per-test-coverage: no test files given' });
  });

  it('exits 2 with "no test files given" from the command line', () => {
    const env = { ...process.env };
    delete env[COVERAGE_ALL_ENV];
    const run = spawnSync(process.execPath, [coverageScript], { env, encoding: 'utf8' });
    expect(run.status).toBe(2);
    expect(run.stderr).toContain('jest-per-test-coverage: no test files given');
    expect(run.stdout).toBe('');
  });

  it("never passes the signal to the pre-merge gate's coverage command, even when the validation forwards it", async () => {
    const root = tempRoot('nmg-712-gate-');
    for (const name of ['requirements.md', 'design.md', 'tasks.md', 'feature.gherkin']) write(root, `specs/42-test/${name}`, `${name}\n`);
    write(root, '.gitignore', '.nmg-sdlc/\n');
    await applySteeringPlan(root, createInitializePlan(root, { validations: [] }));
    write(root, 'steering/test-coverage.json', `${JSON.stringify({ version: 1,
      suite: { program: process.execPath, args: ['-e', '0'] }, coverage: { program: process.execPath, args: ['-e', '0'] } }, null, 2)}\n`);
    const manifestFile = path.join(root, 'steering/manifest.json');
    const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
    manifest.validations = [{ id: 'unit.tests', provider: 'builtin.command', required: true, when: { kind: 'always' }, tier: 'change',
      selection: true, config: { program: process.execPath, args: ['-e', 'process.exitCode = 0'], cwd: '.', env: [COVERAGE_ALL_ENV] } }];
    manifest.selection = { docPaths: ['docs/**'], fallbackPaths: ['package.json'] };
    manifest.surfaces = [{ id: 'app', sources: ['src/**'] }];
    fs.writeFileSync(manifestFile, `${JSON.stringify(manifest, null, 2)}\n`);
    write(root, 'tests/app.test.js', '// app test\n');
    git(root, 'init', '-b', 'main');
    git(root, 'config', 'user.email', 'test@example.com');
    git(root, 'config', 'user.name', 'Test');
    git(root, 'add', '.');
    git(root, 'commit', '-m', 'baseline');
    git(root, 'checkout', '-b', 'work');
    write(root, 'src/app.js', 'a();\n');
    git(root, 'add', '.');
    git(root, 'commit', '-m', 'change src/app.js');

    process.env[COVERAGE_ALL_ENV] = '1';
    const seen = [];
    const runCoverage = async (program, args, { env }) => {
      seen.push({ args, signal: Object.hasOwn(env, COVERAGE_ALL_ENV) });
      return { status: 0, stdout: JSON.stringify({ version: 1, tests: [{ id: 'tests/app.test.js', file: 'tests/app.test.js',
        lines: ['src/app.js:1'], branches: [], outcomes: [] }] }) };
    };
    const artifact = await runSteeringValidations({ projectRoot: root, issue: 42, specDir: path.join(root, 'specs/42-test'),
      baseRef: 'main', verificationRunId: 'run-1', models: {}, runCoverage,
      runSelection: () => ({ status: 0, stdout: JSON.stringify({ type: 'result',
        structured_output: { mode: 'selected', tests: ['tests/app.test.js'], surfaces: ['app'] } }) }),
      acquireSlot: async () => ({ slot: 1, waitedMs: 0, release: () => {} }) });

    expect(seen).toEqual([{ args: ['-e', '0', 'tests/app.test.js'], signal: false }]);
    expect(artifact.results.find((result) => result.id === 'unit.tests')).toMatchObject({ effectiveStatus: 'passed' });
  });
});

describe('@SCN004 Named tests win over the signal', () => {
  it('reports only the named file or directory when ids are given with the signal', () => {
    const root = scriptsRoot();
    const env = { [COVERAGE_ALL_ENV]: '1' };
    expect(requestedTestFiles(['scripts/__tests__/b.test.mjs::a case'], env, root)).toEqual({ files: ['scripts/__tests__/b.test.mjs'] });
    expect(requestedTestFiles(['scripts/tools/'], env, root)).toEqual({ files: ['scripts/tools/c.spec.mjs'] });
    expect(requestedTestFiles(['../outside.test.mjs'], env, root))
      .toEqual({ usage: 'jest-per-test-coverage: not a repository-relative path: "../outside.test.mjs"' });
  });
});

describe('@SCN005 A coverage command that already reports every test is unchanged', () => {
  it('lists the same candidates and baseline from a command that never reads the signal', () => {
    const result = testLayersCandidates(migrationProject({ record: false }));
    expect(result).toMatchObject({ ok: true, kept: ['bdd'], batches: EXPECTED_BATCHES, unmatched: [],
      baseline: { testCount: 2, lines: 1, branches: 0, outcomes: 1 } });
  });
});
