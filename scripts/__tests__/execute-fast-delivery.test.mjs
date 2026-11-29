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
  it('is reviewed again before any repair lands', () => {
    expect(repaired(reviewed([finding('minor')]))).toBe(false);
  });
  it.each([
    ['a major finding', [finding('minor'), { ...finding('major'), id: 'F2' }], [], 'src/a.js'],
    ['a blocking finding', [finding('blocking')], [], 'src/a.js'],
    ['a failing row', [finding('minor')], [{ id: 'AC1', kind: 'acceptance', verdict: 'fail', evidence: 'missing' }], 'src/a.js'],
    ['a repair outside the findings\' files', [finding('minor')], [], 'src/b.js'],
    ['a finding that names no file', [finding('minor', [])], [], 'src/a.js'],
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
    expect(text('src/sdlc-prompt-snippets.mjs')).toContain('The registered pre-merge validation runner (sdlc-verify-steering.mjs) is the one exception');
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
