// This repository's scoped-verification adoption: @SCN013 (repository adoption).
import { describe, expect, it } from '@jest/globals';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadSteeringRuntime } from '../../src/sdlc-steering-runtime.mjs';
import { matches } from '../../src/sdlc-glob.mjs';
import { requiredSurfaces } from '../../src/sdlc-test-selection.mjs';
import { expandEntries, loadTestCoverageConfig, validateCoverageReport } from '../test-coverage.mjs';
import { detectVerificationScope } from '../verification-scope.mjs';
import { detectTrustedGate } from '../trusted-gate.mjs';
import { checkTestLayers } from '../check-test-layers.mjs';
import { jestArguments } from '../jest-per-test-coverage.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const PLUGIN_DIRS = ['workflows/', 'agents/', 'references/', 'commands/', 'hooks/', '.claude-plugin/'];

/** Tracked files plus untracked, non-ignored ones, so a file added on a branch is checked before its commit. */
function repositoryFiles() {
  const result = spawnSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: repoRoot, encoding: 'utf8' });
  if (result.status !== 0) throw new Error(result.stderr);
  return [...new Set(result.stdout.split('\0').filter(Boolean))].filter((file) => fs.existsSync(path.join(repoRoot, file)));
}

describe('@SCN013 This repository adopts scoped verification', () => {
  it('maps every tracked plugin file to at least one surface', async () => {
    const runtime = await loadSteeringRuntime(repoRoot, { metadataOnly: true });
    const pluginFiles = repositoryFiles().filter((file) => PLUGIN_DIRS.some((dir) => file.startsWith(dir)));
    expect(pluginFiles.length).toBeGreaterThan(50);
    const unmapped = pluginFiles.filter((file) => !runtime.surfaces.some((surface) => matches(file, surface.sources)));
    expect(unmapped).toEqual([]);
  });

  it('opts repository.tests into the selection and binds the smoke to its seven surfaces', async () => {
    const runtime = await loadSteeringRuntime(repoRoot, { metadataOnly: true });
    expect(runtime.validations.find((validation) => validation.id === 'repository.tests')).toMatchObject({ tier: 'change', selection: true });
    expect(runtime.selection.docPaths).toEqual(expect.arrayContaining(['README.md', 'CHANGELOG.md', 'specs/**']));
    expect(runtime.selection.fallbackPaths).toEqual(['hooks/**', 'tsconfig.json', '.gitignore', 'scripts/package.json', 'scripts/package-lock.json',
      'steering/manifest.json', 'steering/extensions/**', 'src/*.d.mts', 'scripts/jest-child-process-probe.cjs',
      'scripts/jest-resolve-probe.cjs']);
    // Delivery's version commit changes only doc paths, so it forces no full run and requires no surface.
    expect(runtime.selection.docPaths).toEqual(expect.arrayContaining(['VERSION', 'CHANGELOG.md', 'package.json', '.claude-plugin/plugin.json']));
    expect(requiredSurfaces(runtime.surfaces, ['VERSION', 'CHANGELOG.md', 'package.json', '.claude-plugin/plugin.json'], runtime.selection.docPaths)).toEqual([]);
    expect(runtime.selection.coveragePaths).toEqual(expect.arrayContaining(['src/**/*.mjs', 'scripts/*.mjs']));
    expect(runtime.surfaces.filter((surface) => surface.validations.includes('repository.nmg-sdlc-smoke')).map(({ id }) => id))
      .toEqual(['draft-issue', 'write-spec', 'onboard-project', 'upgrade-project', 'steering', 'run-retro', 'execute']);
  });

  it.each(['references/steering-schema.md', 'README.md', 'steering/snippets/project-tech.md'])('documents the selection, its escalation and surface skips in %s', (rel) => {
    const text = fs.readFileSync(path.join(repoRoot, rel), 'utf8');
    for (const term of ['gate:selection', 'selection_escalation', 'surface_not_selected']) expect(text).toContain(term);
  });

  it('directs the verify worker to select, exercise only the selected surfaces and provision only for execute, draft-issue or write-spec', () => {
    const snippet = fs.readFileSync(path.join(repoRoot, 'steering/snippets/project-smoke.md'), 'utf8');
    for (const required of [
      'scripts/sdlc-verify-steering.mjs --project . --issue N --spec specs/N-SLUG --base main --mode select',
      'When no smoke surface is selected, do nothing more here: the gate records `surface_not_selected`.',
      'Provision (steps 2–5) only when `execute`, `draft-issue` or `write-spec` is selected.',
      'When `draft-issue` or `write-spec` is selected, provision a fresh smoke issue',
      '.nmg-sdlc/smoke/surfaces/<surface>.json',
      'Surface records are bound to the head they were made at.',
    ]) {
      expect(snippet).toContain(required);
    }
    for (const heading of ['Select', 'Exercise surfaces']) {
      expect(snippet).toMatch(new RegExp(`^## \\d\\. ${heading}$`, 'm'));
    }
  });

  it('leaves nothing for verification-scope detection to propose', () => {
    expect(detectVerificationScope(repoRoot)).toBeNull();
  });
});

const coverageScript = path.join(repoRoot, 'scripts', 'jest-per-test-coverage.mjs');
const subjectTest = 'scripts/__tests__/sdlc-models.test.mjs';
function runCoverage(args) {
  const env = { ...process.env };
  delete env.JEST_WORKER_ID;
  return spawnSync(process.execPath, [coverageScript, ...args], { cwd: repoRoot, env, shell: false, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
}

describe('@SCN013 This repository adopts scoped verification: the Jest per-test coverage command', () => {
  it('declares the suite and the per-test coverage command in steering/test-coverage.json', () => {
    expect(loadTestCoverageConfig(repoRoot)).toEqual({ config: { version: 1,
      suite: { program: 'npm', args: ['--prefix', 'scripts', 'test', '--'] },
      coverage: { program: 'node', args: ['scripts/jest-per-test-coverage.mjs'] } } });
  });

  it('prints a valid per-test report with repository-relative src/ coverage and executable lines for the ids the gate appends', () => {
    const run = runCoverage([`./${subjectTest}`]);
    expect(run.status).toBe(0);
    const report = validateCoverageReport(JSON.parse(run.stdout));
    expect(report.tests).toHaveLength(1);
    const [test] = report.tests;
    // The report is held in its compact range form; the assertions read its entries expanded.
    const lines = expandEntries('lines', test.lines);
    const branches = expandEntries('branches', test.branches);
    const executableLines = expandEntries('lines', report.executableLines);
    expect(test).toMatchObject({ id: subjectTest, file: subjectTest });
    expect(lines.some((line) => /^src\/stage-models\.mjs:\d+$/.test(line))).toBe(true);
    expect(lines.some((line) => /^scripts\/sdlc-models\.mjs:\d+$/.test(line))).toBe(true);
    expect([...lines, ...executableLines].some((line) => /node_modules|__tests__|__fixtures__/.test(line) || path.isAbsolute(line))).toBe(false);
    const executable = new Set(executableLines);
    expect(lines.filter((line) => !executable.has(line))).toEqual([]);
    // Only the statements this test file runs are hit: other executable statements of the covered modules are not.
    expect(executableLines.filter((line) => line.startsWith('scripts/sdlc-models.mjs:') && !lines.includes(line)).length).toBeGreaterThan(0);
    expect(branches.some((branch) => /^(src\/stage-models|scripts\/sdlc-models)\.mjs:\d+:\d+$/.test(branch))).toBe(true);
    for (const outcome of test.outcomes) expect(outcome).not.toContain(subjectTest);
    expect(test.outcomes.some((outcome) => outcome.endsWith(':passed'))).toBe(true);
  }, 120000);

  it('runs each selected test file by path, behind ./ when it would read as an option', () => {
    const tail = (file) => jestArguments(file, '/tmp/results.json', '/tmp/cov').slice(-2);
    expect(tail('scripts/__tests__/a.test.mjs')).toEqual(['--runTestsByPath', '__tests__/a.test.mjs']);
    expect(tail('scripts/--config=evil.json')).toEqual(['--runTestsByPath', './--config=evil.json']);
  });
});

describe('this repository runs its contract suite in parallel and checks it before the implement handoff (#642)', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(repoRoot, 'steering', 'manifest.json'), 'utf8'));
  it.each(['repository.tests', 'repository.tests.full'])('@SCN004 %s runs Jest with its parallel workers in a heavy-job slot', (id) => {
    const validation = manifest.validations.find((entry) => entry.id === id);
    expect(validation.config).toMatchObject({ program: 'npm', args: ['test', '--'], cwd: 'scripts' });
    expect(validation.heavy).toBe(true);
  });

  it('@SCN004 the coverage suite command runs Jest with its parallel workers', () => {
    expect(loadTestCoverageConfig(repoRoot).config.suite).toEqual({ program: 'npm', args: ['--prefix', 'scripts', 'test', '--'] });
  });

  it('@SCN006 technical steering runs the selected tests, not the whole contract suite, before a passed implement handoff', () => {
    const tech = fs.readFileSync(path.join(repoRoot, 'steering', 'snippets', 'project-tech.md'), 'utf8');
    const start = tech.indexOf('### Checks Before the Implement Handoff');
    expect(start).toBeGreaterThanOrEqual(0);
    const section = tech.slice(start, tech.indexOf('\n## ', start));
    for (const required of ['Before writing a passed implement handoff', '--stage implement', 'Do not run the whole contract suite',
      'claude plugin test .', 'scripts/verify-plugin-surface.mjs', 'scripts/check-test-layers.mjs', 'Repair every failure before the handoff']) {
      expect(section).toContain(required);
    }
    expect(section).not.toContain('sdlc-heavy-pool.mjs run');
  });
});

describe('this repository scopes fallback surfaces and keeps its suite parallel (#643)', () => {
  const INTERACTIVE = ['draft-issue', 'write-spec', 'onboard-project', 'upgrade-project', 'steering', 'run-retro'];
  const SMOKE = [...INTERACTIVE, 'execute'];

  it('@SCN006 a change to the hooks module or the smoke provider requires every surface it serves', async () => {
    const runtime = await loadSteeringRuntime(repoRoot, { metadataOnly: true });
    const docPaths = runtime.selection.docPaths;
    const bound = (paths) => requiredSurfaces(runtime.surfaces, paths, docPaths).filter((id) => SMOKE.includes(id));
    expect(bound(['hooks/register.ts'])).toEqual(SMOKE);
    expect(bound(['hooks/hooks.json'])).toEqual(SMOKE);
    expect(bound(['steering/extensions/nmg-sdlc-smoke.mjs'])).toEqual(['execute']);
    // Fallback paths that no live command reads require no smoke surface of their own.
    for (const file of ['.gitignore', 'tsconfig.json', 'scripts/package.json', 'scripts/package-lock.json', 'steering/manifest.json',
      'hooks/register.test.ts', 'src/host-events.d.mts']) {
      expect(matches(file, runtime.selection.fallbackPaths)).toBe(true);
      expect(bound([file])).toEqual([]);
    }
  });

  it('@SCN006 smoke steering tells the verify worker which earlier surface records still count', () => {
    const smoke = fs.readFileSync(path.join(repoRoot, 'steering', 'snippets', 'project-smoke.md'), 'utf8');
    for (const required of ['A record made at an earlier head still proves its surface', 'git diff --name-only <record head> <head>',
      'scripts/__tests__/', 'only its `"version"` line changed', 'do not exercise that surface again', 'Any other changed path makes the record stale']) {
      expect(smoke).toContain(required);
    }
  });

  it('@SCN007 the /sdlc-execute controller tests are spread over four files that share one fixture module', () => {
    const files = ['sdlc-execute.test.mjs', 'sdlc-execute-dispatch.test.mjs', 'sdlc-execute-supervision.test.mjs', 'sdlc-execute-queue.test.mjs'];
    let cases = 0;
    for (const file of files) {
      const text = fs.readFileSync(path.join(repoRoot, 'scripts', '__tests__', file), 'utf8');
      expect(text).toContain("from '../__fixtures__/sdlc-execute-fixture.mjs'");
      cases += (text.match(/^\s*(?:\(process\.platform[^\n]*\)|it|it\.each\([^\n]*)\(/gm) ?? []).length;
    }
    expect(cases).toBeGreaterThanOrEqual(120);
    // The fixture module is no test file: Jest collects only files under a __tests__ directory or named *.test.mjs.
    expect(fs.existsSync(path.join(repoRoot, 'scripts', '__fixtures__', 'sdlc-execute-fixture.mjs'))).toBe(true);
  });

  it('@SCN007 CI runs no job that selects tests by a name no test has, and no whole-suite job', () => {
    const dir = path.join(repoRoot, '.github', 'workflows');
    for (const file of fs.readdirSync(dir)) {
      const workflow = fs.readFileSync(path.join(dir, file), 'utf8');
      expect(workflow).not.toContain('--testNamePattern');
      expect(workflow).not.toContain('checkpoint-portability');
      expect(workflow).not.toMatch(/run: npm test\s*$/m);
    }
  });
});

describe('this repository is on the trusted-gate model (#681)', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(repoRoot, 'steering', 'manifest.json'), 'utf8'));
  const byId = (id) => manifest.validations.find((entry) => entry.id === id);
  const workflows = () => fs.readdirSync(path.join(repoRoot, '.github', 'workflows'))
    .map((file) => fs.readFileSync(path.join(repoRoot, '.github', 'workflows', file), 'utf8')).join('\n');

  it('@SCN014 the registered validations run what CI ran, and the repository contract tests always run beside the selection', async () => {
    const runtime = await loadSteeringRuntime(repoRoot, { metadataOnly: true });
    expect(runtime.validations.map(({ id }) => id)).toEqual(expect.arrayContaining(['repository.test-layers', 'repository.plugin-surface',
      'repository.current-specs', 'repository.version', 'repository.contract-tests']));
    const always = { provider: 'builtin.command', required: true, when: { kind: 'always' }, tier: 'change' };
    expect(byId('repository.test-layers')).toMatchObject({ ...always, config: { program: 'node', args: ['scripts/check-test-layers.mjs', '--root', '.'], cwd: '.' } });
    expect(byId('repository.plugin-surface')).toMatchObject({ ...always,
      config: { program: 'node', args: ['scripts/verify-plugin-surface.mjs', '--root', '.', '--label', 'repository', '--claude-validate'] } });
    expect(byId('repository.current-specs')).toMatchObject({ ...always, config: { program: 'node', args: ['scripts/verify-current-specs.mjs'] } });
    // The version is prepared at the head of the merge queue, after implement, so only the gate runs the check.
    expect(byId('repository.version')).toMatchObject({ ...always, preparedBy: 'verify', config: { program: 'node', args: ['scripts/check-version-bump.mjs'] } });
    const contract = byId('repository.contract-tests');
    expect(contract).toMatchObject({ ...always, config: { program: 'npm', cwd: 'scripts' } });
    expect(contract.selection).toBeUndefined();
    const patterns = contract.config.args.slice(2).map((pattern) => new RegExp(pattern));
    const tests = fs.readdirSync(path.join(repoRoot, 'scripts', '__tests__'));
    const alwaysRun = tests.filter((file) => patterns.some((pattern) => pattern.test(file)));
    expect(alwaysRun).toEqual(expect.arrayContaining(['repository-surfaces.test.mjs', 'changelog-citation-contract.test.mjs']));
    expect(alwaysRun.length).toBeLessThan(25);
    for (const id of ['repository.test-layers.full', 'repository.plugin-surface.full', 'repository.current-specs.full']) expect(byId(id).tier).toBe('full');
    // CI keeps no step the gate now runs: the verify workflow is gone.
    expect(fs.existsSync(path.join(repoRoot, '.github', 'workflows', 'nmg-sdlc-verify.yml'))).toBe(false);
    for (const moved of ['check-test-layers.mjs', 'verify-current-specs.mjs', '--claude-validate', 'must be above']) expect(workflows()).not.toContain(moved);
  });

  it('@SCN018 structure steering declares the controller test file convention and detection proposes nothing for it', () => {
    const structure = fs.readFileSync(path.join(repoRoot, 'steering', 'snippets', 'project-structure.md'), 'utf8');
    const section = structure.slice(structure.indexOf('## File-Size and Code-Shape Conventions'));
    expect(section.startsWith('## File-Size and Code-Shape Conventions')).toBe(true);
    for (const file of ['sdlc-execute.test.mjs', 'sdlc-execute-dispatch.test.mjs', 'sdlc-execute-supervision.test.mjs', 'sdlc-execute-queue.test.mjs']) {
      expect(section).toContain(`scripts/__tests__/${file}`);
    }
    expect(section).toContain('under 900 lines');
    // The skill-inventory audit now runs as registered validations, so no CI step is left to move.
    expect(detectTrustedGate(repoRoot)).toBeNull();
    expect(fs.existsSync(path.join(repoRoot, '.github', 'workflows', 'skill-inventory-audit.yml'))).toBe(false);
  });
});

describe('this repository runs the skill-inventory audit as registered validations (#718)', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(repoRoot, 'steering', 'manifest.json'), 'utf8'));
  const byId = (id) => manifest.validations.find((entry) => entry.id === id);
  const commands = {
    'repository.skill-inventory-tests': { program: 'npm', args: ['test', '--', 'skill-inventory-audit\\.test\\.mjs$'], cwd: 'scripts' },
    'repository.skill-inventory': { program: 'node', args: ['scripts/skill-inventory-audit.mjs', '--check'], cwd: '.' },
    'repository.skill-inventory-fresh': { program: 'node', args: ['scripts/check-skill-inventory-fresh.mjs'], cwd: '.' },
  };

  it('@SCN003 the gate runs the audit at both tiers', () => {
    const audited = ['workflows/execute/WORKFLOW.md', 'agents/starter.md', 'references/trusted-gate.md', 'workflows/execute/references/x.md',
      'scripts/skill-inventory.baseline.json', 'scripts/skill-inventory-audit.mjs', 'scripts/check-skill-inventory-fresh.mjs',
      'scripts/__fixtures__/audit-canary/good/x.md', 'scripts/__tests__/skill-inventory-audit.test.mjs'];
    for (const [id, config] of Object.entries(commands)) {
      const change = byId(id);
      expect(change).toMatchObject({ provider: 'builtin.command', required: true, tier: 'change', config });
      expect(change.when.kind).toBe('changed_paths');
      for (const file of audited) expect(matches(file, change.when.include)).toBe(true);
      expect(matches('README.md', change.when.include)).toBe(false);
      expect(byId(`${id}.full`)).toMatchObject({ provider: 'builtin.command', required: true, tier: 'full', when: { kind: 'always' }, config });
    }
  });

  it('@SCN004 CI no longer runs the audit', () => {
    expect(fs.existsSync(path.join(repoRoot, '.github', 'workflows', 'skill-inventory-audit.yml'))).toBe(false);
    expect(detectTrustedGate(repoRoot)).toBeNull();
    const read = (file) => fs.readFileSync(path.join(repoRoot, file), 'utf8');
    expect(read('README.md')).toContain('CI keeps only the contribution gate and the post-merge marketplace sync.');
    expect(read('CONTRIBUTING.md')).toContain('it keeps only the contribution gate.');
    const tech = read('steering/snippets/project-tech.md');
    expect(tech).toContain('the managed contribution-evidence gate and the marketplace pointer sync');
    for (const id of Object.keys(commands)) expect(tech).toContain(`\`${id}\``);
  });
});

describe('this repository keeps only the bdd test layer (#719)', () => {
  it('@SCN001 the kept set is exactly bdd', () => {
    const layers = JSON.parse(fs.readFileSync(path.join(repoRoot, 'steering', 'test-layers.json'), 'utf8'));
    expect(layers.kept).toEqual(['bdd']);
  });

  it('@SCN002 no test breaks the kept-layer rule', () => {
    expect(checkTestLayers(repoRoot)).toMatchObject({ ok: true, kept: ['bdd'], violations: [] });
    // Every former unit test file implements a scenario of spec 719, so the shrink-only allowlist is empty.
    expect(JSON.parse(fs.readFileSync(path.join(repoRoot, 'scripts', 'test-layers-allowlist.json'), 'utf8'))).toEqual({ version: 1, files: [] });
  });
});
