import { afterEach, describe, expect, it } from '@jest/globals';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { bumpVersion, declaredKind, fragmentBullets, kindFromLabels, planRelease, release, releaseChangelog } from '../sdlc-release.mjs';

const roots = [];
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });
const git = (cwd, ...args) => spawnSync('git', args, { cwd, encoding: 'utf8' });

function project(files) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'nmg-release-')));
  roots.push(root);
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), text);
  }
  git(root, 'init', '-q', '-b', 'main');
  git(root, 'config', 'user.email', 't@example.com');
  git(root, 'config', 'user.name', 't');
  git(root, 'add', '-A');
  git(root, 'commit', '-qm', 'base');
  return root;
}
const MANIFEST = JSON.stringify({ schemaVersion: 1, snippets: [{ id: 'project.tech', path: 'steering/snippets/project-tech.md', consumers: ['worker:implement'], slot: 'body', order: 500 }] });
const TECH = '## Versioning\n\n| File | Path | Notes |\n|---|---|---|\n| `VERSION` | file text | source |\n| `package.json` | `version` | mirror |\n';
const BASE = {
  VERSION: '1.4.2\n',
  'package.json': '{\n  "name": "x",\n  "version": "1.4.2"\n}\n',
  'CHANGELOG.md': '# Changelog\n\n## [Unreleased]\n\n## [1.4.2] - 2026-01-01\n\n- old\n',
  'steering/manifest.json': MANIFEST,
  'steering/snippets/project-tech.md': TECH,
};

describe('@SCN001 a fragment per issue, the version at release (#822 AC1, AC2)', () => {
  it('reads bullets and kinds', () => {
    expect(fragmentBullets('<!-- kind: major -->\n- one (#1)\n  more\n* two (#1)\nprose\n')).toEqual(['- one (#1)\n  more', '- two (#1)']);
    expect(declaredKind('<!-- kind: major -->\n- x')).toBe('major');
    expect(kindFromLabels([{ name: 'bug' }])).toBe('patch');
    expect(kindFromLabels(['Breaking'])).toBe('major');
    expect(kindFromLabels([])).toBe('minor');
    expect(bumpVersion('1.4.2', 'minor')).toBe('1.5.0');
    expect(bumpVersion('1.4.2', 'major')).toBe('2.0.0');
    expect(bumpVersion('1.4.2', 'patch')).toBe('1.4.3');
  });

  it('writes the new section after [Unreleased]', () => {
    expect(releaseChangelog('# C\n\n## [Unreleased]\n\n## [1.0.0] - x\n', '1.1.0', '2026-12-09', { Added: ['- a (#2)'], Fixed: [] }))
      .toBe('# C\n\n## [Unreleased]\n\n## [1.1.0] - 2026-12-09\n\n### Added\n\n- a (#2)\n\n## [1.0.0] - x\n');
  });

  it('computes the highest kind, updates VERSION and its mirrors, removes the fragments, commits and tags', () => {
    const root = project({ ...BASE, 'changes/5.md': '- fixed a thing (#5)\n', 'changes/9.md': '- added a thing (#9)\n' });
    const labels = { 5: ['bug'], 9: ['enhancement'] };
    expect(planRelease(root, { labelsOf: (issue) => labels[issue], date: '2026-12-09' })).toMatchObject({ version: '1.5.0', kind: 'minor' });
    const result = release(root, { labelsOf: (issue) => labels[issue], date: '2026-12-09' });
    expect(result).toMatchObject({ released: true, version: '1.5.0', fragments: ['changes/5.md', 'changes/9.md'] });
    expect(fs.readFileSync(path.join(root, 'VERSION'), 'utf8')).toBe('1.5.0\n');
    expect(JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version).toBe('1.5.0');
    const changelog = fs.readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8');
    expect(changelog).toContain('## [1.5.0] - 2026-12-09\n\n### Added\n\n- added a thing (#9)\n\n### Fixed\n\n- fixed a thing (#5)');
    expect(fs.existsSync(path.join(root, 'changes/5.md'))).toBe(false);
    expect(git(root, 'log', '-1', '--format=%s').stdout.trim()).toBe('chore: release v1.5.0');
    expect(git(root, 'tag').stdout.trim()).toBe('v1.5.0');
  });

  it('does nothing without fragments', () => {
    const root = project(BASE);
    expect(release(root, { labelsOf: () => [] })).toEqual({ released: false, reason: 'no changelog fragments' });
  });
});
