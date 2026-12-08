// Scenario implementations for specs/772-resolve-merge-conflicts-honoring-every-relevant-spec/feature.gherkin.
import { afterEach, describe, expect, it } from '@jest/globals';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { branchConflictContext, integratedSpecs } from '../sdlc-conflict-context.mjs';
import { initReview } from '../sdlc-review.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (file) => fs.readFileSync(path.join(repoRoot, file), 'utf8');
const roots = [];
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });

function git(cwd, ...args) {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`git ${args.join(' ')}: ${result.stderr}`);
  return result.stdout.trim();
}
function commit(cwd, files, message) {
  for (const [file, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true });
    fs.writeFileSync(path.join(cwd, file), content);
  }
  git(cwd, 'add', '-A');
  git(cwd, 'commit', '-q', '-m', message);
}
const spec = (n) => Object.fromEntries(['requirements.md', 'design.md', 'tasks.md', 'feature.gherkin']
  .map((file) => [`specs/${n}-thing/${file}`, `**Issue**: #${n}\n**Status**: Approved\n\n### AC1: Works\n`]));

/** main gains #41's change to shared.txt (with its spec); issue branch 42 changed the same line. */
function conflicting() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'nmg-772-')));
  roots.push(root);
  git(root, 'init', '-q', '-b', 'main');
  git(root, 'config', 'user.name', 'Test');
  git(root, 'config', 'user.email', 'test@example.com');
  commit(root, { 'shared.txt': 'base\n', 'other.txt': 'other\n', ...spec(42) }, 'init');
  git(root, 'checkout', '-q', '-b', '42-thing');
  commit(root, { 'shared.txt': 'issue 42\n' }, 'feat: implement thing (#42)');
  git(root, 'checkout', '-q', 'main');
  commit(root, { 'shared.txt': 'issue 41\n', ...spec(41) }, 'feat: other thing (#41) (#90)');
  commit(root, { 'other.txt': 'unrelated\n' }, 'chore: unrelated (#43)');
  git(root, 'checkout', '-q', '42-thing');
  git(root, 'update-ref', 'refs/remotes/origin/main', git(root, 'rev-parse', 'main'));
  return root;
}

describe('@SCN001 The specs a merge meets are named from history', () => {
  it('names the merged issue whose spec exists while the merge is in progress, and leaves out PR numbers and this issue', () => {
    const root = conflicting();
    expect(spawnSync('git', ['merge', '--no-edit', 'main'], { cwd: root }).status).not.toBe(0);
    const context = branchConflictContext({ cwd: root, issue: 42 });
    expect(context.inProgress).toBe(true);
    expect(context.merges[0].files).toEqual([expect.objectContaining({ path: 'shared.txt', issues: [41] })]);
    expect(context.merges[0].specs).toEqual([{ issue: 41, dir: 'specs/41-thing', files: ['shared.txt'] }]);
  });

  it('names them for a concluded merge from its combined diff', () => {
    const root = conflicting();
    spawnSync('git', ['merge', '--no-edit', 'main'], { cwd: root });
    fs.writeFileSync(path.join(root, 'shared.txt'), 'issue 41\nissue 42\n');
    git(root, 'add', 'shared.txt');
    git(root, 'commit', '-q', '--no-edit');
    expect(integratedSpecs({ cwd: root, issue: 42 })).toEqual([{ issue: 41, dir: 'specs/41-thing', files: ['shared.txt'] }]);
  });
});

describe('@SCN002 The review checks every integrated spec again', () => {
  it('adds an INTEGRATED row for each merged issue the resolution met', () => {
    const root = conflicting();
    spawnSync('git', ['merge', '--no-edit', 'main'], { cwd: root });
    fs.writeFileSync(path.join(root, 'shared.txt'), 'issue 41\nissue 42\n');
    git(root, 'add', 'shared.txt');
    git(root, 'commit', '-q', '--no-edit');
    const { record } = initReview({ issue: 42, spec: 'specs/42-thing', cwd: root });
    expect(record.rows).toContainEqual(expect.objectContaining({ id: 'INTEGRATED-41', kind: 'integrated-spec', verdict: null }));
  });
});

describe('@SCN003 A conflict never reaches the person', () => {
  it('sends an unresolved conflict back to implement unless two specs contradict', () => {
    const execute = read('scripts/sdlc-execute.mjs');
    expect(execute).toContain("if (conflictRepair && handoff.reasonCode !== 'spec_contradiction') {");
    expect(execute).toContain("const CONFLICT_REASONS = new Set(['queue_integration_conflict', 'merge_conflict', 'branch_reconcile_failed']);");
    expect(execute).toContain('specs = conflictContext({ cwd, run, issue, from: \'HEAD\', to: ref, files }).specs;');
  });

  it('tells implement, the supervisor and the coordinator how conflicts are handled', () => {
    expect(read('workflows/write-code/WORKFLOW.md')).toContain('## Resolve a merge conflict');
    expect(read('workflows/execute/WORKFLOW.md')).toContain('- **Merge conflicts.**');
    expect(read('workflows/verify-code/WORKFLOW.md')).toContain('`INTEGRATED-M`');
    expect(read('references/projects-orchestration.md')).toContain('**Code conflicts are never the person\'s decision.**');
    expect(read('README.md')).toContain('**Conflicts between deliveries.**');
  });
});
