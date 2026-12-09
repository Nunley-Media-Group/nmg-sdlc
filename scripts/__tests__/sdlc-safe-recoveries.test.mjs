import { afterEach, describe, expect, test } from '@jest/globals';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  assertInitialStagePublication,
  publicationPathDenied,
  reconcileStagePublication,
  resolveRecoveryOwner,
} from '../sdlc-safe-recoveries.mjs';

const roots = [];
const report = 'specs/42-feature/verification-report.md';
const subject = 'docs: record verification for #42';

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sdlc-publication-'));
  roots.push(root);
  const remote = path.join(root, 'remote.git');
  const work = path.join(root, 'work');
  fs.mkdirSync(work);
  const git = (cwd, ...args) => {
    const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
    if (result.status !== 0) throw new Error(`git ${args.join(' ')}: ${result.stderr}`);
    return result.stdout.trim();
  };
  git(root, 'init', '--bare', remote);
  git(work, 'init', '-b', '42-feature');
  git(work, 'config', 'user.name', 'Fixture');
  git(work, 'config', 'user.email', 'fixture@example.test');
  const put = (file, content) => {
    const target = path.join(work, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content);
  };
  put('.gitignore', '.nmg-sdlc/\n');
  put(report, 'initial\n');
  git(work, 'add', '.');
  git(work, 'commit', '-m', 'chore: initialize');
  git(work, 'remote', 'add', 'origin', remote);
  git(work, 'push', '-u', 'origin', '42-feature');
  const calls = [];
  const run = (command, args, options) => {
    calls.push([command, ...args]);
    return spawnSync(command, args, { encoding: 'utf8', ...options });
  };
  const publish = () => reconcileStagePublication({
    cwd: work, issue: 42, step: 'verify', expectedSubject: subject, allowedPaths: [report], run,
  });
  return { root, work, remote, git: (...args) => git(work, ...args), put, run, calls, publish };
}

describe('live publication evidence', () => {
  test('a malformed stale run and consumed ledger cannot veto an exact-head publication or acknowledgment', () => {
    const f = fixture();
    f.put('.nmg-sdlc/run.json', '{bad');
    f.put('.nmg-sdlc/safe-recoveries.json', '{bad');
    expect(resolveRecoveryOwner({ cwd: f.work, issue: 42, step: 'verify', run: f.run }))
      .toBe('42:42-feature:verify');
    expect(() => assertInitialStagePublication({ cwd: f.work, issue: 42, step: 'verify', run: f.run }))
      .not.toThrow();
    f.put(report, 'verified result\n');
    f.git('add', report);
    f.git('commit', '-m', subject);
    expect(f.publish()).toMatchObject({ passed: true, pushed: true });
    const head = f.git('rev-parse', 'HEAD');
    expect(f.git('rev-parse', 'origin/42-feature')).toBe(head);
    f.calls.length = 0;
    expect(f.publish()).toMatchObject({ passed: true, ack: true });
    expect(f.calls.some(([command, operation]) => command === 'git' && operation === 'push')).toBe(false);
  });

  test('failed push acknowledgment reconciles from remote without a second push', () => {
    const f = fixture();
    f.put(report, 'new report\n');
    f.git('add', report);
    f.git('commit', '-m', subject);
    f.git('push', 'origin', 'HEAD:refs/heads/42-feature');
    f.calls.length = 0;
    expect(f.publish()).toMatchObject({ passed: true, ack: true });
    expect(f.calls.some(([command, operation]) => command === 'git' && operation === 'push')).toBe(false);
  });

  test('rejects a commit that edits outside approved publication paths', () => {
    const f = fixture();
    f.put(report, 'new report\n');
    f.put('src/unapproved.js', 'export const value = 1;\n');
    f.git('add', report, 'src/unapproved.js');
    f.git('commit', '-m', subject);
    expect(f.publish()).toMatchObject({ passed: false });
    expect(f.git('rev-parse', 'origin/42-feature')).not.toBe(f.git('rev-parse', 'HEAD'));
  });

  test('approved spec input and runtime receipt paths remain denied', () => {
    expect(publicationPathDenied('specs/42-feature/requirements.md', {
      spec: 'specs/42-feature', readOnlyPaths: ['specs/42-feature/requirements.md'],
    })).toBe(true);
    expect(publicationPathDenied('.nmg-sdlc/run.json', { spec: 'specs/42-feature' })).toBe(true);
    for (const file of ['.nmg-sdlc', '.nmg-sdlc/', '.nmg-sdlc/plans/steering-update.plan.json',
      '.nmg-sdlc/handoffs/42-implement.json', '.nmg-sdlc/verification/42.json']) {
      expect(publicationPathDenied(file, { spec: 'specs/42-feature' })).toBe(true);
    }
    expect(publicationPathDenied('src/nmg-sdlc/runtime.mjs', { spec: 'specs/42-feature' })).toBe(false);
    expect(publicationPathDenied('.nmg-sdlc-notes.md', { spec: 'specs/42-feature' })).toBe(false);
  });

  test('another issue\'s spec documents are writable; this issue\'s spec and other spec paths are not', () => {
    const scope = { spec: 'specs/42-feature', readOnlyPaths: ['specs/42-feature/requirements.md'] };
    for (const file of ['specs/658-old-feature/design.md', 'specs/658-old-feature/requirements.md',
      'specs/658-old-feature/feature.gherkin']) {
      expect(publicationPathDenied(file, scope)).toBe(false);
    }
    for (const file of ['specs', 'specs/README.md', 'specs/42-feature/requirements.md', 'specs/42-feature/notes.md',
      'specs/42-renamed/design.md', 'specs/658-old-feature/data.json', 'specs/658-old-feature/fixtures/design.md']) {
      expect(publicationPathDenied(file, scope)).toBe(true);
    }
    expect(publicationPathDenied('specs/658-old-feature/design.md', {})).toBe(true);
  });
});

const script = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'sdlc-safe-recoveries.mjs');
const spec = 'specs/42-parser';
const fixSubject = 'fix: repair the parser (#42)';

// A bare origin whose HEAD names main, and an issue branch with a pushed fix commit.
function mergeFixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sdlc-integration-'));
  roots.push(root);
  const remote = path.join(root, 'remote.git');
  const work = path.join(root, 'work');
  fs.mkdirSync(work);
  const git = (...args) => {
    const result = spawnSync('git', args, { cwd: work, encoding: 'utf8' });
    if (result.status !== 0) throw new Error(`git ${args.join(' ')}: ${result.stderr}`);
    return result.stdout.trim();
  };
  const put = (file, content) => {
    const target = path.join(work, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content);
  };
  spawnSync('git', ['init', '--bare', '--initial-branch=main', remote], { encoding: 'utf8' });
  git('init', '-b', 'main');
  git('config', 'user.name', 'Fixture');
  git('config', 'user.email', 'fixture@example.test');
  put('.gitignore', '.nmg-sdlc/\n');
  for (const file of ['requirements.md', 'design.md', 'feature.gherkin']) {
    put(`${spec}/${file}`, '**Issue**: #42\n**Status**: Approved\n');
  }
  put(`${spec}/tasks.md`, '**Issue**: #42\n**Status**: Approved\n\n### T001: Fix the parser\n\n'
    + '**File(s)**: `src/app.js`\n**Type**: Modify\n**Depends**: none\n**Acceptance**:\n- parses\n');
  put('src/app.js', 'export const value = 0;\n');
  git('add', '.');
  git('commit', '-m', 'chore: initialize');
  git('remote', 'add', 'origin', remote);
  git('push', '-u', 'origin', 'main');
  git('remote', 'set-head', 'origin', '-a');
  git('checkout', '-b', '42-parser');
  put('src/app.js', 'export const value = 1;\n');
  git('commit', '-am', fixSubject);
  git('push', '-u', 'origin', '42-parser');
  const advanceMain = (files) => {
    git('checkout', 'main');
    for (const [file, content] of Object.entries(files)) put(file, content);
    git('add', '.');
    git('commit', '-m', 'feat: another change (#77)');
    git('push', 'origin', 'main');
    git('checkout', '42-parser');
    git('fetch', 'origin');
  };
  const cli = (action, subject = fixSubject) => spawnSync(process.execPath, [
    script, action, '--issue', '42', '--step', 'implement', '--spec', spec, '--subject', subject,
  ], { cwd: work, encoding: 'utf8' });
  const reconcile = (allowedPaths) => reconcileStagePublication({
    cwd: work, issue: 42, step: 'implement', spec, expectedSubject: fixSubject, allowedPaths,
  });
  return { work, git, put, advanceMain, cli, reconcile };
}
