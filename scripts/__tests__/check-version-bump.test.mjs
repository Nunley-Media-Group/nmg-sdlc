// @SCN015 (specs/584-…, amended for #681): the pre-merge version check that replaced CI's version-bump step.
import { afterEach, describe, expect, it } from '@jest/globals';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { UNSHIPPED_PATH, checkVersionBump, defaultBase, main } from '../check-version-bump.mjs';

const roots = [];
afterEach(() => { while (roots.length) fs.rmSync(roots.pop(), { recursive: true, force: true }); });

const git = (root, ...args) => {
  const result = spawnSync('git', ['-c', 'user.email=t@example.com', '-c', 'user.name=t', ...args], { cwd: root, encoding: 'utf8' });
  if (result.status !== 0) throw new Error(result.stderr);
  return result.stdout;
};
const write = (root, rel, text) => {
  fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  fs.writeFileSync(path.join(root, rel), text);
};

/** A repository whose `main` is at VERSION 1.2.3 and whose `HEAD` is a feature branch with the given changes. */
function branch(changes) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'nmg-version-bump-')));
  roots.push(root);
  git(root, 'init', '-q', '-b', 'main');
  write(root, 'VERSION', '1.2.3\n');
  write(root, 'scripts/tool.mjs', 'export const a = 1;\n');
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'base');
  git(root, 'checkout', '-q', '-b', 'feature');
  for (const [rel, text] of Object.entries(changes)) write(root, rel, text);
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'change');
  return root;
}

describe('@SCN015 The version check refuses an unmoved version', () => {
  it('fails when shipped files changed and VERSION did not move above the base', () => {
    const root = branch({ 'scripts/tool.mjs': 'export const a = 2;\n' });
    expect(checkVersionBump(root, 'main')).toMatchObject({ ok: false, reasonCode: 'version_not_bumped', baseVersion: '1.2.3', headVersion: '1.2.3', shipped: ['scripts/tool.mjs'] });
    const lowered = branch({ 'scripts/tool.mjs': 'export const a = 2;\n', VERSION: '1.2.2\n' });
    expect(checkVersionBump(lowered, 'main').reasonCode).toBe('version_not_bumped');
    let printed = '';
    expect(main(['--root', root, '--base', 'main'], { print: (text) => { printed += text; } })).toBe(1);
    expect(JSON.parse(printed).reasonCode).toBe('version_not_bumped');
  });

  it('passes when VERSION is above the base, or when only unshipped paths changed', () => {
    expect(checkVersionBump(branch({ 'scripts/tool.mjs': 'b\n', VERSION: '1.3.0\n' }), 'main')).toMatchObject({ ok: true, reasonCode: 'version_bumped', headVersion: '1.3.0' });
    const docs = branch({ 'README.md': '# r\n', 'specs/1-x/requirements.md': 'r\n', 'scripts/__tests__/a.test.mjs': 't\n', '.github/workflows/ci.yml': 'c\n', 'docs/a.md': 'd\n' });
    expect(checkVersionBump(docs, 'main')).toMatchObject({ ok: true, reasonCode: 'version_bump_not_needed', shipped: [] });
    for (const file of ['CHANGELOG.md', 'CONTRIBUTING.md', 'CLAUDE.md']) expect(UNSHIPPED_PATH.test(file)).toBe(true);
    expect(UNSHIPPED_PATH.test('VERSION')).toBe(false);
    let printed = '';
    expect(main(['--root', docs, '--base', 'main'], { print: (text) => { printed += text; } })).toBe(0);
  });

  it('reports an unreadable base or head and refuses bad arguments', () => {
    const root = branch({ 'scripts/tool.mjs': 'c\n' });
    expect(checkVersionBump(root, 'no-such-ref')).toMatchObject({ ok: false, reasonCode: 'version_base_unreadable' });
    let printed = '';
    expect(main(['--root', root, '--base', 'no-such-ref'], { print: (text) => { printed += text; } })).toBe(2);
    expect(main(['--bogus', 'x'], { print: (text) => { printed += text; } })).toBe(2);
    expect(printed).toContain('version_check_usage');
    fs.writeFileSync(path.join(root, 'VERSION'), 'not a version\n');
    expect(checkVersionBump(root, 'main')).toMatchObject({ ok: false, reasonCode: 'version_head_unreadable' });
    fs.rmSync(path.join(root, 'VERSION'));
    expect(checkVersionBump(root, 'main').reasonCode).toBe('version_head_unreadable');
  });

  it('defaults the base to the remote default branch, or origin/main without one', () => {
    const root = branch({ 'scripts/tool.mjs': 'd\n' });
    expect(defaultBase(root)).toBe('origin/main');
    git(root, 'update-ref', 'refs/remotes/origin/trunk', 'main');
    git(root, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/trunk');
    expect(defaultBase(root)).toBe('origin/trunk');
    let printed = '';
    expect(main(['--root', root], { print: (text) => { printed += text; } })).toBe(1);
    expect(JSON.parse(printed).base).toBe('origin/trunk');
  });
});
