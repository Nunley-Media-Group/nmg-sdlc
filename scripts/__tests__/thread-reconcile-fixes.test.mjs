// Scenario implementations for specs/767-fix-reconcile-recovery-and-thread-refusal-bugs/feature.gherkin.
import { afterEach, describe, expect, it } from '@jest/globals';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { conflictedPaths, resolveVersionConflicts, revertPreparedVersionLocally } from '../version-conflicts.mjs';
import { controllerSubject } from '../sdlc-safe-recoveries.mjs';
import { acquireMergeLock, postGateStatus, refusedBySession } from '../sdlc-remote-coordination.mjs';
import { freshestBaseRef } from '../../src/sdlc-verification-runtime.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const roots = [];
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });

const run = (command, args, options = {}) => spawnSync(command, args, { encoding: 'utf8', ...options });
function git(cwd, ...args) {
  const result = run('git', args, { cwd });
  if (result.status !== 0) throw new Error(`git ${args.join(' ')}: ${result.stderr}`);
  return result.stdout.trim();
}
function write(cwd, files) {
  for (const [file, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true });
    fs.writeFileSync(path.join(cwd, file), content);
  }
}
function commit(cwd, files, message) {
  write(cwd, files);
  git(cwd, 'add', '-A');
  git(cwd, 'commit', '-m', message);
  return git(cwd, 'rev-parse', 'HEAD');
}
const TECH = `# Tech\n\n## Versioning\n\n| File | Path | Notes |\n|------|------|-------|\n| \`VERSION\` | file text | Source |\n| \`package.json\` | \`version\` | Mirror |\n`;
const MANIFEST = JSON.stringify({ schemaVersion: 1, snippets: [{ id: 'project.tech', path: 'steering/snippets/project-tech.md', consumers: ['worker:deliver'] }] });
const pkg = (version, extra = '') => `{\n  "name": "app",\n  "version": "${version}"${extra}\n}\n`;
const changelog = (unreleased, released = '') => `# Changelog\n\n## [Unreleased]\n${unreleased}${released}`;

/** A repository at 1.0.0 whose issue branch adds a feature, then prepares 1.1.0 (`feat: deliver issue #42`), while main
 * moves to 1.0.1 with its own release. */
function preparedBranch({ branchPackageExtra = '' } = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'nmg-767-')));
  roots.push(root);
  git(root, 'init', '-q', '-b', 'main');
  git(root, 'config', 'user.name', 'Test');
  git(root, 'config', 'user.email', 'test@example.com');
  commit(root, { VERSION: '1.0.0\n', 'package.json': pkg('1.0.0'), 'CHANGELOG.md': changelog('\n', '## [1.0.0]\n\n- First\n'),
    'steering/manifest.json': MANIFEST, 'steering/snippets/project-tech.md': TECH }, 'init');
  git(root, 'checkout', '-q', '-b', '42-feature');
  commit(root, { 'src/feature.txt': 'feature\n', 'CHANGELOG.md': changelog('\n### Changed\n\n- Feature (#42)\n', '\n## [1.0.0]\n\n- First\n') }, 'feat: implement #42');
  commit(root, { VERSION: '1.1.0\n', 'package.json': pkg('1.1.0', branchPackageExtra),
    'CHANGELOG.md': changelog('\n', '## [1.1.0]\n\n### Changed\n\n- Feature (#42)\n\n## [1.0.0]\n\n- First\n') }, 'feat: deliver issue #42');
  git(root, 'checkout', '-q', 'main');
  commit(root, { VERSION: '1.0.1\n', 'package.json': pkg('1.0.1'), 'CHANGELOG.md': changelog('\n', '## [1.0.1]\n\n### Fixed\n\n- Other (#41)\n\n## [1.0.0]\n\n- First\n') }, 'fix: deliver issue #41');
  git(root, 'checkout', '-q', '42-feature');
  return root;
}

describe('@SCN001 A conflict confined to version artifacts and declared mirrors resolves to the default side', () => {
  it('takes main\'s VERSION and package.json and keeps the branch\'s changelog bullet after the prepared version is reverted', () => {
    const root = preparedBranch();
    expect(revertPreparedVersionLocally(root, run, 42, 'main')).toBe('reverted');
    expect(git(root, 'log', '-1', '--format=%s')).toBe('Revert "feat: deliver issue #42"');
    expect(run('git', ['merge', '--no-edit', 'main'], { cwd: root }).status).not.toBe(0);
    const files = conflictedPaths(root, run);
    expect(files.length).toBeGreaterThan(0);
    expect(resolveVersionConflicts(root, run, files)).toMatchObject({ resolved: true });
    git(root, 'commit', '--no-edit');
    expect(fs.readFileSync(path.join(root, 'VERSION'), 'utf8')).toBe('1.0.1\n');
    expect(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).toBe(pkg('1.0.1'));
    const log = fs.readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8');
    expect(log).toContain('- Feature (#42)');
    expect(log).toContain('## [1.0.1]');
    expect(fs.readFileSync(path.join(root, 'src/feature.txt'), 'utf8')).toBe('feature\n');
  });

  it('resolves the mirror when the branch\'s prepared version is still in place', () => {
    const root = preparedBranch();
    expect(run('git', ['merge', '--no-edit', 'main'], { cwd: root }).status).not.toBe(0);
    const files = conflictedPaths(root, run);
    expect(files).toEqual(expect.arrayContaining(['VERSION', 'package.json']));
    expect(resolveVersionConflicts(root, run, files)).toMatchObject({ resolved: true });
  });

  it('leaves a mirror the branch changed beyond its version as a real conflict', () => {
    const root = preparedBranch({ branchPackageExtra: ',\n  "private": true' });
    expect(run('git', ['merge', '--no-edit', 'main'], { cwd: root }).status).not.toBe(0);
    expect(resolveVersionConflicts(root, run, conflictedPaths(root, run))).toEqual({ resolved: false });
    run('git', ['merge', '--abort'], { cwd: root });
  });

  it('wires the shared resolver into start-issue and the merge queue', () => {
    const start = fs.readFileSync(path.join(repoRoot, 'scripts/start-issue.mjs'), 'utf8');
    const execute = fs.readFileSync(path.join(repoRoot, 'scripts/sdlc-execute.mjs'), 'utf8');
    expect(start).toContain('const reverted = revertPreparedVersionLocally(cwd, run, issue, defaultHead);');
    expect(start).toContain('const resolution = resolveVersionConflicts(cwd, run, conflictedPaths(cwd, run));');
    expect(execute).toContain('const resolution = resolveVersionConflicts(cwd, run, files);');
  });
});

describe('@SCN002 The controller\'s own commits are never taken as the implementation commit', () => {
  it('matches version preparation, its revert and the record commits for this issue only', () => {
    const subject = controllerSubject(755);
    for (const line of ['feat: deliver issue #755', 'fix: deliver issue #755', 'Revert "feat: deliver issue #755"',
      'docs: record verification for #755', 'docs: record PR evidence for #755']) expect(subject.test(line)).toBe(true);
    for (const line of ['feat: deliver issue #7551', 'feat: implement #755', 'fix: review finding F5 (#755)']) expect(subject.test(line)).toBe(false);
  });
});

describe('@SCN003 A redispatched start runs start again', () => {
  it('routes a forced start to start even where a branch exists', () => {
    const execute = fs.readFileSync(path.join(repoRoot, 'scripts/sdlc-execute.mjs'), 'utf8');
    expect(execute).toContain("if (!branchIssue || forced === 'start') {");
  });
});

describe('@SCN004 Writes the cloud session refuses are named and not retried', () => {
  const PROXY = '{"message":"Write access to this GitHub API path is not permitted through this proxy."}';
  it('recognizes the session proxy refusal', () => {
    expect(refusedBySession(`${PROXY}\ngh: HTTP 403`)).toBe(true);
    expect(refusedBySession('gh: HTTP 403')).toBe(false);
  });
  it('names a refused gate status and merge lock', () => {
    const refused = (command, args) => (command === 'git'
      ? { status: 0, stdout: 'git@github.com:acme/app.git\n', stderr: '' }
      : args.includes('GET') ? { status: 1, stdout: '{"message":"Not Found"}', stderr: 'gh: Not Found (HTTP 404)' }
        : { status: 1, stdout: PROXY, stderr: 'gh: HTTP 403' });
    expect(postGateStatus('/repo', { sha: 'b'.repeat(40), state: 'pending', run: refused }))
      .toEqual({ ok: false, reasonCode: 'gate_status_refused_by_session' });
    expect(acquireMergeLock('/repo', { issue: 1, branch: '1-a', run: refused }))
      .toEqual({ status: 'unavailable', reasonCode: 'merge_lock_refused_by_session' });
  });
});

describe('@SCN005 Validations diff against origin\'s default branch when the local one is stale', () => {
  it('prefers origin/main only when local main is behind it', () => {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'nmg-767-base-')));
    roots.push(root);
    git(root, 'init', '-q', '-b', 'main');
    git(root, 'config', 'user.name', 'Test');
    git(root, 'config', 'user.email', 'test@example.com');
    const old = commit(root, { 'a.txt': 'a\n' }, 'a');
    const fresh = commit(root, { 'b.txt': 'b\n' }, 'b');
    git(root, 'update-ref', 'refs/remotes/origin/main', fresh);
    git(root, 'update-ref', 'refs/heads/main', old);
    expect(freshestBaseRef(root, 'main')).toBe('refs/remotes/origin/main');
    git(root, 'update-ref', 'refs/heads/main', fresh);
    commit(root, { 'c.txt': 'c\n' }, 'local only');
    expect(freshestBaseRef(root, 'main')).toBe('main');
    expect(freshestBaseRef(root, 'origin/main')).toBe('origin/main');
    expect(freshestBaseRef(root, 'other')).toBe('other');
  });
});
