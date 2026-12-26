import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  findInternalLeakReasons,
  normalizeChangelogSection,
  validateUserFacingBullets,
} from '../lib/changelog-guard.mjs';
import { computeNormalizedDiffHash, isReviewStampValid, isTier2StampValid } from '../lib/hooks-core.mjs';
import {
  bumpProjectVersion,
  findUndeclaredVersionMirrors,
  parseVersioningMirrors,
  resolveBumpKind,
  rollChangelog,
  runCli,
} from '../bump-version.mjs';
import { evaluatePreToolUse } from '../pretool-guard.mjs';
import { recordReviewStamp, recordTier2Stamp, runHooks } from '../run-hooks.mjs';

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
    assert.match(
      changelog,
      /## \[Unreleased\]\n\n## \[1\.2\.4\] - 2026-12-11\n\n### Internal\n\n- Fixed login retry \(#42\)/,
    );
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
    assert.match(changelog, /### Internal\n\n- Unrelated note\n- Add dark mode \(#99\)/);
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

test('bump-version fails closed with undeclared_mirrors and allows --allow-no-mirrors override', () => {
  const dir = makeProject({
    VERSION: '0.72.0\n',
    'AGENTS.md': '# Repo Rules\n\nNo versioning section yet.\n',
    'CHANGELOG.md': '# Changelog\n\n## [Unreleased]\n',
    'package.json': '{"name":"root","version":"0.72.0"}\n',
    'web/package.json': '{"name":"web","version":"0.72.0"}\n',
    'mobile/pubspec.yaml': 'name: mobile\nversion: 0.72.0+20\n',
    'pyproject.toml': '[project]\nname = "api"\nversion = "0.72.0"\n',
    'deploy/helm/app/Chart.yaml': 'apiVersion: v2\nname: app\nversion: 0.1.0\nappVersion: "0.72.0"\n',
  });

  let out = '';
  let err = '';
  try {
    const failCode = runCli(
      ['--project', dir, '--issue', '853', '--label', 'enhancement', '--title', 'Harden mirrors'],
      {
        stdout: { write: (s) => { out += s; } },
        stderr: { write: (s) => { err += s; } },
      },
    );
    assert.equal(failCode, 1);
    assert.equal(err, '');
    const payload = JSON.parse(out);
    assert.equal(payload.ok, false);
    assert.equal(payload.reasonCode, 'undeclared_mirrors');
    for (const expectedPath of [
      'package.json',
      'web/package.json',
      'mobile/pubspec.yaml',
      'pyproject.toml',
      'deploy/helm/app/Chart.yaml',
    ]) {
      assert.ok(payload.message.includes(expectedPath), `Expected ${expectedPath} in ${payload.message}`);
    }
    assert.equal(readFileSync(path.join(dir, 'VERSION'), 'utf8'), '0.72.0\n');
    assert.equal(readFileSync(path.join(dir, 'CHANGELOG.md'), 'utf8'), '# Changelog\n\n## [Unreleased]\n');

    assert.throws(
      () => bumpProjectVersion({ projectRoot: dir, issueNumber: 853, labels: ['enhancement'], dryRun: true }),
      (e) => e.reasonCode === 'undeclared_mirrors',
    );

    out = '';
    err = '';
    const okCode = runCli(
      ['--project', dir, '--issue', '853', '--label', 'enhancement', '--title', 'Harden mirrors', '--allow-no-mirrors'],
      {
        stdout: { write: (s) => { out += s; } },
        stderr: { write: (s) => { err += s; } },
        now: () => new Date('2026-12-12T00:00:00Z'),
      },
    );
    assert.equal(okCode, 0);
    assert.equal(err, '');
    assert.equal(JSON.parse(out).version, '0.73.0');
    assert.equal(readFileSync(path.join(dir, 'VERSION'), 'utf8'), '0.73.0\n');
    assert.match(readFileSync(path.join(dir, 'CHANGELOG.md'), 'utf8'), /### Internal\n\n- Harden mirrors \(#853\)/);
    assert.equal(JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8')).version, '0.72.0');

    const directResult = bumpProjectVersion({
      projectRoot: dir,
      issueNumber: 854,
      labels: ['bug'],
      title: 'Follow-up patch',
      allowNoMirrors: true,
      now: () => new Date('2026-12-12T00:00:00Z'),
    });
    assert.equal(directResult.version, '0.73.1');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('findUndeclaredVersionMirrors ignores heavy dirs, deep manifests, malformed JSON, and non-matches, and detects Chart.yaml version', () => {
  const depth8Chart = `${'a/'.repeat(8)}Chart.yaml`;
  const depth9Chart = `${'b/'.repeat(9)}Chart.yaml`;
  const dir = makeProject({
    VERSION: '0.72.0\n',
    'CHANGELOG.md': '# Changelog\n\n## [Unreleased]\n',
    'node_modules/pkg/package.json': '{"version":"0.72.0"}\n',
    '.git/Chart.yaml': 'appVersion: "0.72.0"\n',
    '.venv/pyproject.toml': '[project]\nversion = "0.72.0"\n',
    'build/package.json': '{"version":"0.72.0"}\n',
    'dist/package.json': '{"version":"0.72.0"}\n',
    '.dart_tool/pubspec.yaml': 'version: 0.72.0\n',
    'vendor/Chart.yaml': 'version: 0.72.0\n',
    'target/Chart.yaml': 'version: 0.72.0\n',
    'nested/deep/package.json': '{"version":"0.72.0"}\n',
    'nested/deep/pubspec.yaml': 'version: 0.72.0\n',
    'package.json': '{ invalid json\n',
    'pyproject.toml': '[project]\n# version = "0.72.0"\nversion = "0.72.01"\n',
    'other/pubspec.yaml': 'version: 0.72.01\n# version: 0.72.0\n',
    [depth8Chart]: 'apiVersion: v2\nname: ok-chart\nversion: 0.72.0\n',
    [depth9Chart]: 'apiVersion: v2\nname: too-deep\nversion: 0.72.0\n',
  });

  try {
    assert.deepEqual(findUndeclaredVersionMirrors(dir, '0.72.0'), [depth8Chart]);
    assert.throws(
      () => bumpProjectVersion({ projectRoot: dir, issueNumber: 12, labels: ['bug'], title: 'Catch depth 8 Chart' }),
      (e) => e.reasonCode === 'undeclared_mirrors' && e.message.includes(depth8Chart),
    );
    const res = bumpProjectVersion({
      projectRoot: dir,
      issueNumber: 12,
      labels: ['bug'],
      title: 'Ignore heavy and mismatched manifests',
      allowNoMirrors: true,
      now: () => new Date('2026-12-12T00:00:00Z'),
    });
    assert.equal(res.version, '0.72.1');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('bumpProjectVersion updates YAML/YML mirrors deterministically with Flutter +build, quotes, and comments', () => {
  const dir = makeProject({
    VERSION: '0.72.0\n',
    'CHANGELOG.md': '# Changelog\n\n## [Unreleased]\n',
    'AGENTS.md': [
      '## Versioning',
      '| File | Field |',
      '| --- | --- |',
      '| `mobile/pubspec.yaml` | `version` |',
      '| `deploy/helm/app/Chart.yaml` | `appVersion` |',
      '| `deploy/service.yml` | `version` |',
    ].join('\n'),
    'mobile/pubspec.yaml': [
      'name: mobile',
      '# version: 0.72.0',
      'version: 0.72.0+20 # flutter build',
      'dependencies:',
      '  my_version: 0.72.0',
      '  dep_pkg: ^0.72.0',
      '  other: 0.72.01',
      '',
    ].join('\n'),
    'deploy/helm/app/Chart.yaml': [
      'apiVersion: v2',
      'name: app',
      'version: 0.1.0',
      '# appVersion: "0.72.0"',
      'appVersion: "0.72.0" # app release',
      '',
    ].join('\n'),
    'deploy/service.yml': "name: svc\r\nversion: '0.72.0+5' # yml single quote\r\n",
  });

  try {
    const res = bumpProjectVersion({
      projectRoot: dir,
      issueNumber: 853,
      labels: ['enhancement'],
      title: 'Support YAML mirrors',
      now: () => new Date('2026-12-12T00:00:00Z'),
    });
    assert.equal(res.version, '0.73.0');

    const pubspec = readFileSync(path.join(dir, 'mobile/pubspec.yaml'), 'utf8');
    assert.equal(
      pubspec,
      [
        'name: mobile',
        '# version: 0.72.0',
        'version: 0.73.0+20 # flutter build',
        'dependencies:',
        '  my_version: 0.72.0',
        '  dep_pkg: ^0.72.0',
        '  other: 0.72.01',
        '',
      ].join('\n'),
    );

    const chart = readFileSync(path.join(dir, 'deploy/helm/app/Chart.yaml'), 'utf8');
    assert.equal(
      chart,
      [
        'apiVersion: v2',
        'name: app',
        'version: 0.1.0',
        '# appVersion: "0.72.0"',
        'appVersion: "0.73.0" # app release',
        '',
      ].join('\n'),
    );

    const serviceYml = readFileSync(path.join(dir, 'deploy/service.yml'), 'utf8');
    assert.equal(serviceYml, "name: svc\r\nversion: '0.73.0+5' # yml single quote\r\n");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('bumpProjectVersion updates multiple declared fields in the same YAML file without overwriting', () => {
  const dir = makeProject({
    VERSION: '0.72.0\n',
    'CHANGELOG.md': '# Changelog\n\n## [Unreleased]\n',
    'AGENTS.md': [
      '## Versioning',
      '| File | Field |',
      '| --- | --- |',
      '| `deploy/helm/app/Chart.yaml` | `version` |',
      '| `deploy/helm/app/Chart.yaml` | `appVersion` |',
    ].join('\n'),
    'deploy/helm/app/Chart.yaml': 'apiVersion: v2\nname: app\nversion: 0.72.0\nappVersion: "0.72.0"\n',
  });

  try {
    const res = bumpProjectVersion({
      projectRoot: dir,
      issueNumber: 853,
      labels: ['enhancement'],
      title: 'Multi-field Chart bump',
      now: () => new Date('2026-12-12T00:00:00Z'),
    });
    assert.equal(res.version, '0.73.0');
    assert.deepEqual(res.updatedFiles, ['VERSION', 'CHANGELOG.md', 'deploy/helm/app/Chart.yaml']);
    assert.equal(
      readFileSync(path.join(dir, 'deploy/helm/app/Chart.yaml'), 'utf8'),
      'apiVersion: v2\nname: app\nversion: 0.73.0\nappVersion: "0.73.0"\n',
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('YAML mirror updates fail closed with mirror_mismatch on empty field, boundary violations, missing keys, and duplicates', () => {
  const emptyFieldDir = makeProject({
    VERSION: '0.72.0\n',
    'AGENTS.md': '## Versioning\n| File | Field |\n| --- | --- |\n| `pubspec.yaml` | `` |\n',
    'pubspec.yaml': 'version: 0.72.0\n',
  });
  try {
    assert.throws(
      () => bumpProjectVersion({ projectRoot: emptyFieldDir, issueNumber: 853, labels: ['enhancement'] }),
      (err) => err.reasonCode === 'mirror_mismatch',
    );
  } finally {
    rmSync(emptyFieldDir, { recursive: true, force: true });
  }
  const badContents = [
    ['prefix collision', 'version: 0.72.01\n'],
    ['prerelease suffix', 'version: 0.72.0-beta.1\n'],
    ['non-digit build suffix', 'version: 0.72.0+abc\n'],
    ['unspaced comment', 'version: 0.72.0#notcomment\n'],
    ['mismatched quotes', 'version: "0.72.0\'\n'],
    ['missing key (comment only)', '# version: 0.72.0\n'],
    ['duplicate matching keys', 'version: 0.72.0\n  version: 0.72.0\n'],
  ];

  for (const [label, yamlContent] of badContents) {
    const dir = makeProject({
      VERSION: '0.72.0\n',
      'AGENTS.md': '## Versioning\n| File | Field |\n| --- | --- |\n| `pubspec.yaml` | `version` |\n',
      'pubspec.yaml': yamlContent,
    });
    try {
      assert.throws(
        () => bumpProjectVersion({ projectRoot: dir, issueNumber: 853, labels: ['enhancement'] }),
        (err) => err.reasonCode === 'mirror_mismatch',
        `Expected mirror_mismatch for ${label}`,
      );
      assert.equal(readFileSync(path.join(dir, 'VERSION'), 'utf8'), '0.72.0\n');
      assert.equal(readFileSync(path.join(dir, 'pubspec.yaml'), 'utf8'), yamlContent);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

test('bumpProjectVersion chains before:version and after:version hooks, honors --skip-hooks/--dry-run, and preserves review stamp', () => {
  const eventsSeen = [];
  const dir = makeProject({
    VERSION: '1.0.0\n',
    'CHANGELOG.md': '# Changelog\n\n## [Unreleased]\n',
    'AGENTS.md': '## Versioning\n| File | Field |\n| --- | --- |\n| `package.json` | `version` |\n',
    'package.json': '{"name":"demo","version":"1.0.0"}\n',
    '.agents/sdlc-hooks.json': JSON.stringify({
      schemaVersion: 1,
      hooks: {
        'before:version': [
          { id: 'pre-ver', type: 'command', command: 'echo pre', onFail: 'block' },
        ],
        'after:version': [
          { id: 'post-ver', type: 'command', command: 'echo post', outputs: ['whats_new.json'], onFail: 'block' },
        ],
      },
    }),
    '.git/.nmg-sdlc-hook-stamp.json': JSON.stringify({
      review: { verdict: 'PASS', head: 'rev100' },
      tier2: {
        verdict: 'PASS',
        head: 'rev100',
        evidence: 'live smoke passed',
        versionBump: { baseHead: 'rev100', allowedFiles: ['PREEXISTING_OUTPUT.txt'] },
      },
    }),
  });

  try {
    let currentHead = 'rev100';
    let postReviewDiff = [];
    let dirtyFiles = [];
    const makeRun = ({ failBefore = false, failAfter = false } = {}) => (cmd, args, opts) => {
      if (cmd === 'git') {
        if (args[0] === 'rev-parse' && args[1] === '--git-dir') return { status: 0, stdout: '.git\n', stderr: '' };
        if (args[0] === 'rev-parse' && args[1] === 'HEAD') return { status: 0, stdout: `${currentHead}\n`, stderr: '' };
        if (args[0] === 'rev-parse' && args[1] === '--verify') return { status: 1, stdout: '', stderr: '' };
        if (args[0] === 'status' && args[1] === '--porcelain') {
          return { status: 0, stdout: dirtyFiles.map((f) => ` M ${f}`).join('\n'), stderr: '' };
        }
        if (args[0] === 'diff' && args[1] === '--name-only' && args.length === 4) {
          return { status: 0, stdout: `${postReviewDiff.join('\n')}\n`, stderr: '' };
        }
        return { status: 0, stdout: '', stderr: '' };
      }
      const ev = opts?.env?.NMG_SDLC_HOOK_EVENT;
      eventsSeen.push({ ev, next: opts?.env?.NMG_SDLC_NEXT_VERSION });
      if (ev === 'before:version' && failBefore) return { status: 1, stdout: '', stderr: 'pre failed' };
      if (ev === 'after:version' && failAfter) return { status: 1, stdout: '', stderr: 'post failed' };
      if (ev === 'after:version') {
        writeFileSync(path.join(dir, 'whats_new.json'), `{"version":"${opts?.env?.NMG_SDLC_NEXT_VERSION}"}\n`);
        dirtyFiles = ['VERSION', 'CHANGELOG.md', 'package.json', 'whats_new.json'];
      }
      return { status: 0, stdout: 'ok', stderr: '' };
    };

    // Failing before:version aborts before writing VERSION
    assert.throws(
      () => bumpProjectVersion({ projectRoot: dir, issueNumber: 858, labels: ['enhancement'], run: makeRun({ failBefore: true }) }),
      (err) => err.reasonCode === 'before_version_hook_failed',
    );
    assert.equal(readFileSync(path.join(dir, 'VERSION'), 'utf8'), '1.0.0\n');

    // Failing after:version rolls back VERSION, package.json, and CHANGELOG.md
    assert.throws(
      () => bumpProjectVersion({ projectRoot: dir, issueNumber: 858, labels: ['enhancement'], run: makeRun({ failAfter: true }) }),
      (err) => err.reasonCode === 'after_version_hook_failed',
    );
    assert.equal(readFileSync(path.join(dir, 'VERSION'), 'utf8'), '1.0.0\n');
    assert.equal(JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8')).version, '1.0.0');
    assert.equal(readFileSync(path.join(dir, 'CHANGELOG.md'), 'utf8'), '# Changelog\n\n## [Unreleased]\n');

    // dryRun and skipHooks do not execute hooks
    eventsSeen.length = 0;
    bumpProjectVersion({ projectRoot: dir, issueNumber: 858, labels: ['enhancement'], dryRun: true, run: makeRun() });
    bumpProjectVersion({ projectRoot: dir, issueNumber: 858, labels: ['enhancement'], skipHooks: true, run: makeRun() });
    assert.equal(eventsSeen.length, 0);
    // Reset version back to 1.0.0 for full hook-chaining run
    writeFileSync(path.join(dir, 'VERSION'), '1.0.0\n');
    writeFileSync(path.join(dir, 'package.json'), '{"name":"demo","version":"1.0.0"}\n');
    writeFileSync(path.join(dir, 'CHANGELOG.md'), '# Changelog\n\n## [Unreleased]\n');

    // Full run executes before:version then after:version and preserves review stamp
    const res = bumpProjectVersion({
      projectRoot: dir,
      issueNumber: 858,
      labels: ['enhancement'],
      title: 'Hook chaining',
      run: makeRun(),
      now: () => new Date('2026-12-15T00:00:00Z'),
    });
    assert.equal(res.version, '1.1.0');
    assert.deepEqual(eventsSeen, [
      { ev: 'before:version', next: '1.1.0' },
      { ev: 'after:version', next: '1.1.0' },
    ]);
    assert.equal(JSON.parse(readFileSync(path.join(dir, 'whats_new.json'), 'utf8')).version, '1.1.0');

    // Review and tier2 stamps remain valid while dirty with only version + mirror + after:version output
    const stampAfterBump = JSON.parse(readFileSync(path.join(dir, '.git/.nmg-sdlc-hook-stamp.json'), 'utf8'));
    assert.equal(isReviewStampValid(dir, stampAfterBump, { run: makeRun() }).valid, true);
    assert.equal(isTier2StampValid(dir, stampAfterBump, { run: makeRun() }).valid, true);
    assert.ok(stampAfterBump.tier2.versionBump.allowedFiles.includes('PREEXISTING_OUTPUT.txt'));
    assert.ok(stampAfterBump.tier2.versionBump.allowedFiles.includes('whats_new.json'));

    // Review and tier2 stamps remain valid after committing only those allowed files
    currentHead = 'rev200';
    dirtyFiles = [];
    postReviewDiff = ['VERSION', 'CHANGELOG.md', 'package.json', 'whats_new.json'];
    assert.equal(isReviewStampValid(dir, stampAfterBump, { run: makeRun() }).valid, true);
    const tier2AfterCommit = isTier2StampValid(dir, stampAfterBump, { run: makeRun() });
    assert.equal(tier2AfterCommit.valid, true);
    assert.equal(tier2AfterCommit.reason, 'version_bump_only_since_tier2');

    // Review and tier2 stamps invalidate if an unapproved source file changed post-review / post-tier2
    postReviewDiff = ['VERSION', 'src/sneaky.js'];
    assert.equal(isReviewStampValid(dir, stampAfterBump, { run: makeRun() }).valid, false);
    const tier2Invalid = isTier2StampValid(dir, stampAfterBump, { run: makeRun() });
    assert.equal(tier2Invalid.valid, false);
    assert.equal(tier2Invalid.reason, 'post_tier2_code_changed');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('AC1/AC2/AC3/AC4: rollChangelog separates Features, Bug Fixes, and Internal subsections deterministically', () => {
  const dir = makeProject({
    VERSION: '1.0.0\n',
    'CHANGELOG.md': '# Changelog\n\n## [Unreleased]\n',
  });

  try {
    // AC1: --section features --entry adds under ### Features without duplicating (#N)
    let code = runCli(
      [
        '--project',
        dir,
        '--issue',
        '101',
        '--label',
        'enhancement',
        '--title',
        'feat(nav): wire Overture Maps places-index',
        '--section',
        'features',
        '--entry',
        'Expanded place search with broader points of interest (#101)',
        '--allow-no-mirrors',
      ],
      { stdout: { write: () => {} }, stderr: { write: () => {} }, now: () => new Date('2026-12-16T00:00:00Z') },
    );
    assert.equal(code, 0);

    // AC1: --section fixes --entry adds under ### Bug Fixes and appends (#N)
    code = runCli(
      [
        '--project',
        dir,
        '--issue',
        '102',
        '--label',
        'bug',
        '--title',
        'fix(splash): prevent SplashScreen blocking on cold start',
        '--section',
        'fixes',
        '--entry',
        'Faster app startup with fewer launch delays',
        '--allow-no-mirrors',
      ],
      { stdout: { write: () => {} }, stderr: { write: () => {} }, now: () => new Date('2026-12-16T00:00:00Z') },
    );
    assert.equal(code, 0);

    // AC2: --section internal without --entry routes title under ### Internal
    code = runCli(
      [
        '--project',
        dir,
        '--issue',
        '103',
        '--label',
        'bug',
        '--title',
        'Fix GitHub Actions workflow WARP User-Agent',
        '--section',
        'internal',
        '--allow-no-mirrors',
      ],
      { stdout: { write: () => {} }, stderr: { write: () => {} }, now: () => new Date('2026-12-16T00:00:00Z') },
    );
    assert.equal(code, 0);

    // AC2: --section internal with --entry uses the provided internal summary
    code = runCli(
      [
        '--project',
        dir,
        '--issue',
        '105',
        '--label',
        'bug',
        '--title',
        'Original internal issue title',
        '--section',
        'internal',
        '--entry',
        'Update CI workflow timeout configuration',
        '--allow-no-mirrors',
      ],
      { stdout: { write: () => {} }, stderr: { write: () => {} }, now: () => new Date('2026-12-16T00:00:00Z') },
    );
    assert.equal(code, 0);

    // AC3: uncurated fallback with no --section/--entry defaults safely to ### Internal
    code = runCli(
      [
        '--project',
        dir,
        '--issue',
        '104',
        '--label',
        'bug',
        '--title',
        'Refactor Helm Chart.yaml and ESLint checks',
        '--allow-no-mirrors',
      ],
      { stdout: { write: () => {} }, stderr: { write: () => {} }, now: () => new Date('2026-12-16T00:00:00Z') },
    );
    assert.equal(code, 0);

    const cl = readFileSync(path.join(dir, 'CHANGELOG.md'), 'utf8');
    assert.match(
      cl,
      /## \[1\.1\.0\] - 2026-12-16\n\n### Features\n\n- Expanded place search with broader points of interest \(#101\)/,
    );
    assert.equal(cl.match(/\(#101\)/g).length, 1);
    assert.match(
      cl,
      /## \[1\.1\.1\] - 2026-12-16\n\n### Bug Fixes\n\n- Faster app startup with fewer launch delays \(#102\)/,
    );
    assert.match(
      cl,
      /## \[1\.1\.2\] - 2026-12-16\n\n### Internal\n\n- Fix GitHub Actions workflow WARP User-Agent \(#103\)/,
    );
    assert.match(
      cl,
      /## \[1\.1\.3\] - 2026-12-16\n\n### Internal\n\n- Update CI workflow timeout configuration \(#105\)/,
    );
    assert.match(
      cl,
      /## \[1\.1\.4\] - 2026-12-16\n\n### Internal\n\n- Refactor Helm Chart\.yaml and ESLint checks \(#104\)/,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }

  // AC4 + FR1: --section features without --entry succeeds when [Unreleased] already cites #N under ### Features,
  // and unrecognized ### subsections route safely into ### Internal.
  const preCuratedWithSectionFlag = rollChangelog(
    [
      '# Changelog',
      '',
      '## [Unreleased]',
      '',
      '### Features',
      '',
      '- Saved places appear faster in search (#201)',
      '',
      '### Security Notes',
      '',
      '- Rotate deploy token (#201)',
      '',
    ].join('\n'),
    {
      nextVersion: '1.2.0',
      date: '2026-12-16',
      issueNumber: 201,
      title: 'Ignored title',
      section: 'features',
    },
  );
  assert.match(
    preCuratedWithSectionFlag,
    /### Features\n\n- Saved places appear faster in search \(#201\)\n\n### Internal\n\n- Rotate deploy token \(#201\)/,
  );

  // AC4: Curated [Unreleased] subsections preserved in canonical order with no duplicate fallback
  const curated = rollChangelog(
    [
      '# Changelog',
      '',
      '## [Unreleased]',
      '',
      '### Internal',
      '',
      '- Migrate Helm release chart (#200)',
      '',
      '### Bug Fixes',
      '',
      '- Fixed distance units on vehicle displays (#200)',
      '',
      '### Features',
      '',
      '- Live weather radar on your route map (#200)',
      '',
      '## [1.0.0] - 2026-12-01',
      '',
      '### Features',
      '',
      '- Initial release (#1)',
      '',
    ].join('\n'),
    {
      nextVersion: '1.1.0',
      date: '2026-12-16',
      issueNumber: 200,
      title: 'Technical title that should not be added',
    },
  );
  assert.equal(
    curated,
    [
      '# Changelog',
      '',
      '## [Unreleased]',
      '',
      '## [1.1.0] - 2026-12-16',
      '',
      '### Features',
      '',
      '- Live weather radar on your route map (#200)',
      '',
      '### Bug Fixes',
      '',
      '- Fixed distance units on vehicle displays (#200)',
      '',
      '### Internal',
      '',
      '- Migrate Helm release chart (#200)',
      '',
      '## [1.0.0] - 2026-12-01',
      '',
      '### Features',
      '',
      '- Initial release (#1)',
      '',
    ].join('\n'),
  );
});

test('AC5: user-facing sections fail closed on internal/technical leaks and invalid section options without mutating disk', () => {
  assert.equal(normalizeChangelogSection('Features'), 'features');
  assert.equal(normalizeChangelogSection('Bug Fixes'), 'fixes');
  assert.equal(normalizeChangelogSection('Internal'), 'internal');
  assert.equal(normalizeChangelogSection('unknown-section'), null);

  for (const cleanCopy of [
    'Weather alerts along your route',
    'Hands-free Siri and Google Assistant voice navigation',
    'Faster app startup',
    'Dark map theme',
    'CarPlay and Android Auto route guidance',
    'Automatic app update prompts',
    'Separate plain-language release notes from internal changes when bumping versions',
  ]) {
    assert.deepEqual(findInternalLeakReasons(cleanCopy), [], `Expected clean copy to pass: ${cleanCopy}`);
  }

  for (const leakyCopy of [
    'Fix `WhatsNewService` state persistence',
    'Update scripts/bump-version.mjs logic',
    'Fix precipitation_radar_test timing',
    'Fix SCN210 cached tile race',
    'Guard against MAP_NOT_READY flood',
    'Publish via GitHub Actions workflow',
    'Fix ESLint and SwiftLint issues',
    'Harden Terraform DOKS and Helm charts',
  ]) {
    assert.ok(findInternalLeakReasons(leakyCopy).length > 0, `Expected leak detection for: ${leakyCopy}`);
  }

  assert.equal(
    validateUserFacingBullets({
      features: ['Weather alerts along your route (#1)'],
      fixes: ['Faster app startup (#2)'],
      internal: ['Fix `bump-version.mjs` Helm ESLint check (#3)'],
    }).ok,
    true,
  );

  const dir = makeProject({
    VERSION: '1.0.0\n',
    'package.json': '{"name":"demo","version":"1.0.0"}\n',
    'AGENTS.md': '## Versioning\n| File | Field |\n| --- | --- |\n| `package.json` | `version` |\n',
    'CHANGELOG.md': '# Changelog\n\n## [Unreleased]\n',
  });

  try {
    // Reject invalid --section
    let out = '';
    const badSecCode = runCli(
      ['--project', dir, '--issue', '300', '--section', 'marketing', '--entry', 'New theme'],
      { stdout: { write: (s) => { out += s; } }, stderr: { write: () => {} } },
    );
    assert.equal(badSecCode, 1);
    assert.equal(JSON.parse(out).reasonCode, 'invalid_changelog_section');

    // Reject --entry without --section
    out = '';
    const missingSecCode = runCli(
      ['--project', dir, '--issue', '301', '--entry', 'New theme'],
      { stdout: { write: (s) => { out += s; } }, stderr: { write: () => {} } },
    );
    assert.equal(missingSecCode, 1);
    assert.equal(JSON.parse(out).reasonCode, 'changelog_section_required');

    // Reject --section features without --entry when [Unreleased] lacks curated entry
    out = '';
    const missingEntryCode = runCli(
      ['--project', dir, '--issue', '302', '--section', 'features'],
      { stdout: { write: (s) => { out += s; } }, stderr: { write: () => {} } },
    );
    assert.equal(missingEntryCode, 1);
    assert.equal(JSON.parse(out).reasonCode, 'changelog_entry_required');

    // Reject leak via --section features --entry
    out = '';
    const leakCliCode = runCli(
      [
        '--project',
        dir,
        '--issue',
        '303',
        '--label',
        'enhancement',
        '--section',
        'features',
        '--entry',
        'Update GitHub Actions workflow and `SplashScreen`',
      ],
      { stdout: { write: (s) => { out += s; } }, stderr: { write: () => {} } },
    );
    assert.equal(leakCliCode, 1);
    const leakPayload = JSON.parse(out);
    assert.equal(leakPayload.reasonCode, 'changelog_internal_leak');
    assert.match(leakPayload.message, /### Features/);
    assert.equal(readFileSync(path.join(dir, 'VERSION'), 'utf8'), '1.0.0\n');
    assert.equal(JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8')).version, '1.0.0');
    assert.equal(readFileSync(path.join(dir, 'CHANGELOG.md'), 'utf8'), '# Changelog\n\n## [Unreleased]\n');

    // Reject leak in curated [Unreleased] ### Bug Fixes
    writeFileSync(
      path.join(dir, 'CHANGELOG.md'),
      '# Changelog\n\n## [Unreleased]\n\n### Bug Fixes\n\n- Fix ioredis Valkey reconnects (#304)\n',
    );
    assert.throws(
      () =>
        bumpProjectVersion({
          projectRoot: dir,
          issueNumber: 304,
          labels: ['bug'],
          title: 'Fix Valkey',
        }),
      (err) => err.reasonCode === 'changelog_internal_leak',
    );
    assert.equal(readFileSync(path.join(dir, 'VERSION'), 'utf8'), '1.0.0\n');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('AC4: bumpProjectVersion preserves valid review and tier2 stamps across a clean rebase', () => {
  const dir = makeProject({
    VERSION: '1.0.0\n',
    'package.json': '{"name":"demo","version":"1.0.0"}\n',
    'AGENTS.md': '## Versioning\n| File | Field |\n| --- | --- |\n| `package.json` | `version` |\n',
    'CHANGELOG.md': '# Changelog\n\n## [Unreleased]\n',
    '.agents/sdlc-hooks.json': JSON.stringify({ schemaVersion: 1, hooks: {} }),
  });

  const prDiff = [
    'diff --git a/src/feat.js b/src/feat.js',
    'index 111..222 100644',
    '--- a/src/feat.js',
    '+++ b/src/feat.js',
    '@@ -1 +1 @@',
    '-export const x = 1;',
    '+export const x = 2;',
  ].join('\n');

  try {
    const patchId = computeNormalizedDiffHash(prDiff, new Set(['VERSION', 'CHANGELOG.md', 'package.json']));
    mkdirSync(path.join(dir, '.git'), { recursive: true });
    writeFileSync(
      path.join(dir, '.git/.nmg-sdlc-hook-stamp.json'),
      JSON.stringify({
        review: {
          verdict: 'PASS',
          head: 'pr1',
          baseRef: 'origin/main',
          baseSha: 'main1',
          diffPatchId: patchId,
          nonVersionFiles: ['src/feat.js'],
        },
        tier2: {
          verdict: 'PASS',
          head: 'pr1',
          evidence: 'live ok',
          baseRef: 'origin/main',
          baseSha: 'main1',
          diffPatchId: patchId,
          nonVersionFiles: ['src/feat.js'],
        },
      }),
    );

    let currentHead = 'pr2';
    let dirtyFiles = [];
    let currentDiff = prDiff;
    const makeRun = () => (cmd, args) => {
      if (cmd !== 'git') return { status: 0, stdout: '', stderr: '' };
      if (args[0] === 'rev-parse' && args[1] === '--git-dir') return { status: 0, stdout: '.git\n', stderr: '' };
      if (args[0] === 'rev-parse' && args[1] === 'HEAD') return { status: 0, stdout: `${currentHead}\n`, stderr: '' };
      if (args[0] === 'rev-parse' && args[1] === '--verify') {
        return args[3] === 'origin/main' ? { status: 0, stdout: 'main2\n', stderr: '' } : { status: 1, stdout: '', stderr: '' };
      }
      if (args[0] === 'merge-base' && args[1] === '--is-ancestor') return { status: 0, stdout: '', stderr: '' };
      if (args[0] === 'merge-base') return { status: 0, stdout: 'main2\n', stderr: '' };
      if (args[0] === 'diff' && args[1] === '--name-only' && args[2] === 'origin/main...HEAD') {
        return { status: 0, stdout: 'src/feat.js\nVERSION\n', stderr: '' };
      }
      if (args[0] === 'diff' && args[1] === '--name-only' && args[2] === 'main1' && args[3] === 'main2') {
        return { status: 0, stdout: 'src/other.js\nVERSION\n', stderr: '' };
      }
      if (args[0] === 'diff' && args[1] === '--name-only' && args.length === 4) {
        return { status: 0, stdout: 'src/other.js\nVERSION\nCHANGELOG.md\npackage.json\n', stderr: '' };
      }
      if (args[0] === 'diff' && args[1] === '-U0' && args[2] === 'origin/main...HEAD') {
        return { status: 0, stdout: currentDiff, stderr: '' };
      }
      if (args[0] === 'status' && args[1] === '--porcelain') {
        return { status: 0, stdout: dirtyFiles.map((f) => ` M ${f}`).join('\n'), stderr: '' };
      }
      return { status: 0, stdout: '', stderr: '' };
    };

    const res = bumpProjectVersion({
      projectRoot: dir,
      issueNumber: 873,
      labels: ['enhancement'],
      title: 'Re-bump after rebase',
      run: makeRun(),
    });
    assert.equal(res.version, '1.1.0');

    const updated = JSON.parse(readFileSync(path.join(dir, '.git/.nmg-sdlc-hook-stamp.json'), 'utf8'));
    assert.equal(updated.review.versionBump.baseHead, 'pr1');
    assert.equal(updated.review.versionBump.bumpedFromHead, 'pr2');
    assert.equal(updated.tier2.versionBump.baseHead, 'pr1');
    assert.equal(updated.tier2.versionBump.bumpedFromHead, 'pr2');

    // Valid while dirty with bumped files
    dirtyFiles = ['VERSION', 'CHANGELOG.md', 'package.json'];
    assert.equal(isReviewStampValid(dir, updated, { run: makeRun() }).reason, 'clean_rebase_since_review');
    assert.equal(isTier2StampValid(dir, updated, { run: makeRun() }).reason, 'clean_rebase_since_tier2');

    // Valid after committing bumped files
    currentHead = 'pr3';
    dirtyFiles = [];
    assert.equal(isReviewStampValid(dir, updated, { run: makeRun() }).reason, 'clean_rebase_since_review');
    assert.equal(isTier2StampValid(dir, updated, { run: makeRun() }).reason, 'clean_rebase_since_tier2');

    // Invalid if PR code hunk changes after rebase
    currentDiff = prDiff.replace('+export const x = 2;', '+export const x = 3;');
    assert.equal(isReviewStampValid(dir, updated, { run: makeRun() }).reason, 'post_review_code_changed');
    assert.equal(isTier2StampValid(dir, updated, { run: makeRun() }).reason, 'post_tier2_code_changed');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('integration: real git rebase/merge, dirty-tree rejection, verify:tier2 hook, and tier2RequiredPaths', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'nmg-tier2-int-'));
  const bare = path.join(root, 'origin.git');
  const work = path.join(root, 'work');
  const upstream = path.join(root, 'upstream');
  const git = (cwd, args) => {
    const res = spawnSync('git', args, { cwd, encoding: 'utf8' });
    assert.equal(res.status, 0, `git ${args.join(' ')} failed: ${res.stderr}`);
    return res.stdout.trim();
  };

  try {
    git(root, ['init', '--bare', '-b', 'main', bare]);
    git(root, ['clone', bare, work]);
    git(work, ['config', 'user.email', 'test@example.com']);
    git(work, ['config', 'user.name', 'Test User']);

    writeFileSync(path.join(work, 'VERSION'), '1.0.0\n');
    writeFileSync(path.join(work, 'package.json'), '{"name":"demo","version":"1.0.0"}\n');
    writeFileSync(path.join(work, 'CHANGELOG.md'), '# Changelog\n\n## [Unreleased]\n');
    writeFileSync(
      path.join(work, 'AGENTS.md'),
      '## Versioning\n| File | Field |\n| --- | --- |\n| `package.json` | `version` |\n',
    );
    mkdirSync(path.join(work, '.agents'), { recursive: true });
    writeFileSync(
      path.join(work, '.agents/sdlc-hooks.json'),
      JSON.stringify({
        schemaVersion: 1,
        tier2RequiredPaths: ['src/**'],
        hooks: {
          'verify:tier2': [
            { id: 'smoke', type: 'command', command: 'node -e "process.exit(0)"', paths: ['src/**'], onFail: 'block' },
          ],
        },
      }),
    );
    mkdirSync(path.join(work, 'src'), { recursive: true });
    writeFileSync(path.join(work, 'src/feature.js'), 'export const v = 1;\n');
    writeFileSync(path.join(work, 'src/other.js'), 'export const o = 1;\n');
    git(work, ['add', '.']);
    git(work, ['commit', '-m', 'init']);
    git(work, ['push', '-u', 'origin', 'main']);

    // Feature branch edit
    git(work, ['checkout', '-b', 'feat/100']);
    writeFileSync(path.join(work, 'src/feature.js'), 'export const v = 2;\n');
    git(work, ['add', 'src/feature.js']);
    git(work, ['commit', '-m', 'feat: update feature']);

    // Dirty tree rejected on recordReviewStamp
    writeFileSync(path.join(work, 'stray.txt'), 'dirty\n');
    assert.throws(
      () => recordReviewStamp({ projectRoot: work, verdict: 'PASS' }),
      (err) => err.reasonCode === 'working_tree_dirty' && err.details.files.includes('stray.txt'),
    );
    rmSync(path.join(work, 'stray.txt'));

    // tier2RequiredPaths blocks NOT_APPLICABLE
    assert.throws(
      () => recordTier2Stamp({ projectRoot: work, verdict: 'NOT_APPLICABLE', evidence: 'skip' }),
      (err) => err.reasonCode === 'tier2_not_applicable_disallowed',
    );

    // verify:tier2 hook enforced before PASS
    assert.throws(
      () => recordTier2Stamp({ projectRoot: work, verdict: 'PASS', evidence: 'live ok' }),
      (err) => err.reasonCode === 'tier2_hook_required',
    );

    // Record clean review, verify:tier2 hook, tier2 PASS, and bump version
    recordReviewStamp({ projectRoot: work, verdict: 'PASS' });
    assert.equal(runHooks({ projectRoot: work, event: 'verify:tier2' }).exitCode, 0);
    recordTier2Stamp({ projectRoot: work, verdict: 'PASS', evidence: 'live smoke ok' });
    bumpProjectVersion({ projectRoot: work, issueNumber: 100, labels: ['enhancement'], title: 'Feature' });
    git(work, ['add', 'VERSION', 'CHANGELOG.md', 'package.json']);
    git(work, ['commit', '-m', 'chore: bump 1.1.0']);

    // Advance origin/main with unrelated non-overlapping change
    git(root, ['clone', bare, upstream]);
    git(upstream, ['config', 'user.email', 'up@example.com']);
    git(upstream, ['config', 'user.name', 'Upstream']);
    writeFileSync(path.join(upstream, 'src/other.js'), 'export const o = 2;\n');
    git(upstream, ['add', 'src/other.js']);
    git(upstream, ['commit', '-m', 'upstream: unrelated change']);
    git(upstream, ['push', 'origin', 'main']);

    // Rebase onto newer origin/main -> review, tier2, and verify:tier2 stay valid; before:pr required on new HEAD
    git(work, ['fetch', 'origin']);
    git(work, ['rebase', 'origin/main']);
    assert.equal(
      evaluatePreToolUse({ tool_input: { command: 'gh pr merge 1 --squash' }, cwd: work }).decision,
      'deny',
    );
    assert.equal(runHooks({ projectRoot: work, event: 'before:pr' }).exitCode, 0);
    assert.equal(
      evaluatePreToolUse({ tool_input: { command: 'gh pr merge 1 --squash' }, cwd: work }).decision,
      'allow',
    );

    // Merge origin/main after another non-overlapping upstream commit -> still allowed after before:pr
    writeFileSync(path.join(upstream, 'src/other.js'), 'export const o = 3;\n');
    git(upstream, ['add', 'src/other.js']);
    git(upstream, ['commit', '-m', 'upstream: second unrelated change']);
    git(upstream, ['push', 'origin', 'main']);
    git(work, ['fetch', 'origin']);
    git(work, ['merge', '--no-edit', 'origin/main']);
    assert.equal(runHooks({ projectRoot: work, event: 'before:pr' }).exitCode, 0);
    assert.equal(
      evaluatePreToolUse({ tool_input: { command: 'gh pr merge 1 --squash' }, cwd: work }).decision,
      'allow',
    );

    // Overlapping upstream commit -> denied on merge
    writeFileSync(path.join(upstream, 'src/feature.js'), 'export const v = 99;\n');
    git(upstream, ['add', 'src/feature.js']);
    git(upstream, ['commit', '-m', 'upstream: overlap feature']);
    git(upstream, ['push', 'origin', 'main']);
    git(work, ['fetch', 'origin']);
    git(work, ['merge', '-X', 'ours', '--no-edit', 'origin/main']);
    assert.equal(runHooks({ projectRoot: work, event: 'before:pr' }).exitCode, 0);
    const overlapVerdict = evaluatePreToolUse(
      { toolCall: { name: 'run_command', args: { CommandLine: 'gh pr merge 1 --squash' } }, cwd: work },
    );
    assert.equal(overlapVerdict.decision, 'deny');
    assert.match(overlapVerdict.reason, /review_rebase_overlap.*src\/feature\.js/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
