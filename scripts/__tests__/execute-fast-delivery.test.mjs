// #650: implement validates before it hands off (@SCN006), a review with only minor findings is not repeated after a repair inside its files (@SCN007), and an issue's
// stage times are printed when it ends (@SCN008).
import { afterEach, describe, expect, it } from '@jest/globals';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { minorFindingsRepaired, stageTimingLine } from '../sdlc-execute.mjs';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const text = (file) => fs.readFileSync(path.join(repo, file), 'utf8');

const roots = [];
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });
const run = (program, args, options = {}) => spawnSync(program, args, { encoding: 'utf8', ...options });
const git = (root, ...args) => {
  const result = run('git', args, { cwd: root });
  if (result.status !== 0) throw new Error(result.stderr || result.stdout);
  return result.stdout.trim();
};
const commit = (root, file, subject = `fix: repair ${file} (#42)`) => {
  fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  fs.appendFileSync(path.join(root, file), 'line\n');
  git(root, 'add', '.');
  git(root, 'commit', '-m', subject);
};
function reviewed(findings, rows = []) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'nmg-650-')));
  roots.push(root);
  git(root, 'init', '-b', 'main');
  git(root, 'config', 'user.email', 'test@example.com');
  git(root, 'config', 'user.name', 'Test');
  commit(root, 'src/a.js', 'feat: add a (#42)');
  const record = { schemaVersion: 1, issue: 42, status: 'findings', headSha: git(root, 'rev-parse', 'HEAD'), rows, findings, lenses: [],
    reviewedPaths: ['src/a.js', 'src/b.js'] };
  return { root, record };
}
const finding = (severity, files = ['src/a.js']) => ({ id: 'F1', severity, lens: 'acceptance', files, summary: 'a finding' });
const repaired = ({ root, record }) => minorFindingsRepaired(root, (program, args, options) => run(program, args, options), record, git(root, 'rev-parse', 'HEAD'));

describe('@SCN007 a review with only minor findings is not repeated (#650 AC7)', () => {
  it('needs no second review once the repair lands inside the findings\' files', () => {
    const state = reviewed([finding('minor'), { ...finding('info'), id: 'F2' }]);
    commit(state.root, 'src/a.js');
    expect(repaired(state)).toBe(true);
    // The version step and the verification report are controller commits, not repairs.
    commit(state.root, 'VERSION', 'feat: deliver issue #42');
    expect(repaired(state)).toBe(true);
  });
  it('needs no second review when only an info note names no file: an info note names no defect (#787)', () => {
    const state = reviewed([finding('minor'), { ...finding('info', []), id: 'F2' }]);
    commit(state.root, 'src/a.js');
    expect(repaired(state)).toBe(true);
  });
  it('is reviewed again before any repair lands', () => {
    expect(repaired(reviewed([finding('minor')]))).toBe(false);
  });
  it.each([
    ['a major finding', [finding('minor'), { ...finding('major'), id: 'F2' }], [], 'src/a.js'],
    ['a blocking finding', [finding('blocking')], [], 'src/a.js'],
    ['a failing row', [finding('minor')], [{ id: 'AC1', kind: 'acceptance', verdict: 'fail', evidence: 'missing' }], 'src/a.js'],
    ['a repair outside the findings\' files', [finding('minor')], [], 'src/b.js'],
    ['a finding that names no file', [finding('minor', [])], [], 'src/a.js'],
    // An info note names no defect, so its files never widen the repair's scope (#787).
    ['a repair of a file only an info note names', [finding('minor'), { ...finding('info', ['src/b.js']), id: 'F2' }], [], 'src/b.js'],
  ])('is reviewed again with %s', (_name, findings, rows, file) => {
    const state = reviewed(findings, rows);
    commit(state.root, file);
    expect(repaired(state)).toBe(false);
  });
});

describe('@SCN008 an issue prints where its time went (#650 AC8)', () => {
  it('names each stage run and the total', () => {
    expect(stageTimingLine(42, [{ label: 'implement', ms: 754_000 }, { label: 'verify:review', ms: 185_400 }, { label: 'verify:gate', ms: 42_000 },
      { label: 'deliver', ms: 400 }])).toBe('#42: time 16m21s in 3 stage runs — implement 12m34s, verify:review 3m05s, verify:gate 42s');
  });
  it('prints nothing when no stage took a second', () => {
    expect(stageTimingLine(42, [{ label: 'implement', ms: 0 }])).toBeNull();
    expect(stageTimingLine(42, [])).toBeNull();
  });
});

describe('@SCN006 implement validates before it hands off (#650 AC6)', () => {
  it('tells the implement worker to integrate, run the registered runner and repair before the handoff', () => {
    const workflow = text('workflows/write-code/WORKFLOW.md');
    const section = workflow.slice(workflow.indexOf('## Validate Before Handoff'), workflow.indexOf('## Write Handoff'));
    expect(workflow.indexOf('## Commit and Push Implementation')).toBeLessThan(workflow.indexOf('## Validate Before Handoff'));
    for (const phrase of ['**Run what you changed.**', '**Integrate the default branch.**', 'scripts/sdlc-verify-steering.mjs" --project . --issue N',
      'follow Repair and Reverify', 'Never pass `--fresh true`', 'Write no verification report and run no finalizer', 'after three repairs based on different causes']) {
      expect(section).toContain(phrase);
    }
  });
  it('exempts the runner from the 30-minute rule and keeps the gate with verify', () => {
    expect(text('src/sdlc-prompt-snippets.mjs')).toContain("The registered pre-merge validation runner (sdlc-verify-steering.mjs) is the project's own gate, so run it when the workflow says to");
    const verify = text('workflows/verify-code/WORKFLOW.md');
    expect(verify).toContain('carried: { fromHeadSha, generatedAt }');
    expect(verify).toContain('is not repeated once the repair lands inside those files');
    const execute = text('workflows/execute/WORKFLOW.md');
    expect(execute).toContain('**Implement validates before it hands off.**');
    expect(execute).toContain('**Where the time went.**');
    const controller = text('scripts/sdlc-execute.mjs');
    expect(controller).toContain('never pass --fresh true to run them again');
  });
});

describe('the review reads recorded evidence and runs nothing (#655)', () => {
  const verify = text('workflows/verify-code/WORKFLOW.md');
  const review = verify.slice(verify.indexOf('## Phase 1: Review'), verify.indexOf('## Phase 2: Gate'));
  const readOnly = review.slice(review.indexOf('### Read; do not run'), review.indexOf('### Record every row, lens and finding'));

  it('@SCN001: forbids test, build, device and project-script runs in the review and keeps read-only inspection', () => {
    expect(readOnly).toContain('Do not start a project test suite or a single test, a build, a device, emulator or simulator run, a project test or build script, or any steering validation');
    expect(readOnly).toContain('Calling it a probe does not change that');
    expect(readOnly).toContain('`Grep`, `Read`, `git diff`, `git log`, `git show`, and the review scripts named in this phase');
    expect(readOnly).toContain('`.nmg-sdlc/verification/N.json`');
    expect(review).not.toMatch(/small probes?|a focused test|one-off script|heavy on the machine/);
    expect(verify).not.toContain('a small probe can find');
    const command = text('commands/sdlc-verify-code.md');
    expect(command).toContain('### Read; do not run');
    expect(command).toContain('Calling it a probe does not change that');
    expect(command).not.toMatch(/small probes?/);
    const agent = text('agents/architecture-reviewer.md');
    expect(agent).toContain('by reading the code, the spec and the recorded validation evidence');
    expect(agent).toContain('Start no test suite or single test, build, device or emulator run, project test or build script, or steering validation');
  });

  it('@SCN002: reports missing or stale validation evidence as a finding instead of producing it', () => {
    expect(readOnly).toContain('When that evidence is missing, was recorded for a different head, or does not prove a criterion, record a finding that names the gap');
    expect(readOnly).toContain('Implement or the gate then produces the evidence; the review does not');
    expect(text('agents/architecture-reviewer.md')).toContain('report missing or stale evidence as a finding instead of producing it');
    expect(text('README.md')).toContain('Evidence it finds missing or stale is a finding, not something it produces');
  });

  it('@SCN003: tells the worker to state an expected duration and to confirm progress before declaring a wait', () => {
    const header = text('src/sdlc-prompt-snippets.mjs');
    expect(header).toContain('with a line `expected-minutes: N` for how long it should still take');
    expect(header).toContain('confirm the command is making progress, not only that its process is alive');
    expect(header).toContain('it is not queued behind a lock that no live process holds');
    expect(text('scripts/sdlc-execute.mjs')).toContain('and you have confirmed it is making progress');
    const readme = text('README.md');
    expect(readme).toContain('`wait_overdue`');
    expect(readme).toContain('a marker that declares none is bounded by the check-in interval');
  });
});
