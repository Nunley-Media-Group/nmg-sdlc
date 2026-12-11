import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  bumpProjectVersion,
  parseVersioningMirrors,
  resolveBumpKind,
  runCli,
} from '../bump-version.mjs';

function makeProject(files = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'nmg-bump-'));
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(dir, rel);
    mkdirSync(path.dirname(full), { recursive: true });
    writeFileSync(full, content);
  }
  return dir;
}

test('resolveBumpKind follows label matrix and fails closed on BREAKING without explicit major', () => {
  assert.equal(resolveBumpKind({ labels: ['bug'] }), 'patch');
  assert.equal(resolveBumpKind({ labels: ['enhancement'] }), 'minor');
  assert.equal(resolveBumpKind({ labels: ['docs'] }), 'minor');
  assert.equal(resolveBumpKind({ labels: ['bug', 'enhancement'] }), 'minor');
  assert.equal(resolveBumpKind({ labels: ['bug'], major: true }), 'major');
  assert.equal(resolveBumpKind({ labels: ['bug'], issueBody: '**Version bump**: major\n' }), 'major');

  assert.throws(
    () => resolveBumpKind({ labels: ['enhancement'], title: 'BREAKING: drop legacy endpoint' }),
    (err) => err.reasonCode === 'major_bump_required',
  );
  assert.equal(
    resolveBumpKind({
      labels: ['enhancement'],
      title: 'BREAKING: drop legacy endpoint',
      issueBody: '**Version bump**: major',
    }),
    'major',
  );
});

test('parseVersioningMirrors parses AGENTS.md table and skips VERSION row', () => {
  const mirrors = parseVersioningMirrors(`
# Project
## Versioning
| File | Field |
| --- | --- |
| \`VERSION\` | \`-\` |
| \`package.json\` | \`version\` |
| \`pyproject.toml\` | \`project.version\` |
| \`plugin.cfg\` | \`plugin.version\` |
## Other
`);
  assert.deepEqual(mirrors, [
    { file: 'package.json', field: 'version' },
    { file: 'pyproject.toml', field: 'project.version' },
    { file: 'plugin.cfg', field: 'plugin.version' },
  ]);
});

test('bumpProjectVersion updates VERSION, JSON/TOML/INI/text mirrors, and rolls CHANGELOG', () => {
  const dir = makeProject({
    VERSION: '1.2.3\n',
    'package.json': `${JSON.stringify({ name: 'demo', version: '1.2.3' }, null, 2)}\n`,
    'pyproject.toml': '[project]\nname = "demo"\nversion = "1.2.3"\n',
    'addon.cfg': '[plugin]\nname="demo"\nversion="1.2.3"\n',
    'version.txt': 'APP_VERSION=1.2.3\n',
    'AGENTS.md': [
      '## Versioning',
      '| File | Field |',
      '| --- | --- |',
      '| `package.json` | `version` |',
      '| `pyproject.toml` | `project.version` |',
      '| `addon.cfg` | `plugin.version` |',
      '| `version.txt` | `APP_VERSION` |',
    ].join('\n'),
    'CHANGELOG.md': '# Changelog\n\n## [Unreleased]\n\n- Fixed login retry (#42)\n\n## [1.2.3] - 2026-12-01\n\n- Initial\n',
  });

  try {
    const result = bumpProjectVersion({
      projectRoot: dir,
      issueNumber: 42,
      labels: ['bug'],
      title: 'Fix login retry',
      now: () => new Date('2026-12-11T12:00:00Z'),
    });

    assert.equal(result.bump, 'patch');
    assert.equal(result.version, '1.2.4');
    assert.equal(readFileSync(path.join(dir, 'VERSION'), 'utf8'), '1.2.4\n');
    assert.equal(JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8')).version, '1.2.4');
    assert.match(readFileSync(path.join(dir, 'pyproject.toml'), 'utf8'), /version = "1\.2\.4"/);
    assert.match(readFileSync(path.join(dir, 'addon.cfg'), 'utf8'), /version="1\.2\.4"/);
    assert.equal(readFileSync(path.join(dir, 'version.txt'), 'utf8'), 'APP_VERSION=1.2.4\n');

    const changelog = readFileSync(path.join(dir, 'CHANGELOG.md'), 'utf8');
    assert.match(changelog, /## \[Unreleased\]\n\n## \[1\.2\.4\] - 2026-12-11\n\n- Fixed login retry \(#42\)/);
    assert.equal(changelog.match(/\(#42\)/g).length, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('bumpProjectVersion adds fallback bullet when [Unreleased] has no (#N) citation and supports dry-run', () => {
  const dir = makeProject({
    VERSION: '2.0.0\n',
    'CHANGELOG.md': '# Changelog\n\n## [Unreleased]\n\n- Unrelated note\n',
  });

  try {
    const dry = bumpProjectVersion({
      projectRoot: dir,
      issueNumber: 99,
      labels: ['enhancement'],
      title: 'Add dark mode',
      dryRun: true,
      now: () => new Date('2026-12-11T00:00:00Z'),
    });
    assert.equal(dry.version, '2.1.0');
    assert.equal(readFileSync(path.join(dir, 'VERSION'), 'utf8'), '2.0.0\n');

    bumpProjectVersion({
      projectRoot: dir,
      issueNumber: 99,
      labels: ['enhancement'],
      title: 'Add dark mode',
      now: () => new Date('2026-12-11T00:00:00Z'),
    });
    const changelog = readFileSync(path.join(dir, 'CHANGELOG.md'), 'utf8');
    assert.match(changelog, /- Unrelated note\n- Add dark mode \(#99\)/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('bumpProjectVersion rejects out-of-sync mirrors and path traversal', () => {
  const mismatchDir = makeProject({
    VERSION: '1.0.0\n',
    'package.json': '{"version":"0.9.0"}\n',
    'AGENTS.md': '## Versioning\n| File | Field |\n| --- | --- |\n| `package.json` | `version` |\n',
  });
  const traversalDir = makeProject({
    VERSION: '1.0.0\n',
    'AGENTS.md': '## Versioning\n| File | Field |\n| --- | --- |\n| `../outside.json` | `version` |\n',
  });

  try {
    assert.throws(
      () => bumpProjectVersion({ projectRoot: mismatchDir, issueNumber: 1, labels: ['bug'] }),
      (err) => err.reasonCode === 'mirror_mismatch',
    );
    assert.throws(
      () => bumpProjectVersion({ projectRoot: traversalDir, issueNumber: 1, labels: ['bug'] }),
      (err) => err.reasonCode === 'unsafe_mirror_path',
    );
  } finally {
    rmSync(mismatchDir, { recursive: true, force: true });
    rmSync(traversalDir, { recursive: true, force: true });
  }
});

test('runCli exits 2 on BREAKING without major approval', () => {
  const dir = makeProject({ VERSION: '1.0.0\n' });
  let out = '';
  let err = '';
  try {
    const code = runCli(['--project', dir, '--issue', '7', '--label', 'enhancement', '--title', 'BREAKING change'], {
      stdout: { write: (s) => { out += s; } },
      stderr: { write: (s) => { err += s; } },
    });
    assert.equal(code, 2);
    assert.equal(err, '');
    assert.equal(JSON.parse(out).reasonCode, 'major_bump_required');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
