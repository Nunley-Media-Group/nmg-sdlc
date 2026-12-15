import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const PLUGIN_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const PRE_PUSH_TEMPLATE = path.join(PLUGIN_ROOT, 'skills', 'sdlc-onboard', 'templates', 'githooks-pre-push');

function git(cwd, args) {
  const res = spawnSync('git', args, { cwd, encoding: 'utf8' });
  assert.equal(res.status, 0, `git ${args.join(' ')} failed: ${res.stderr}`);
  return res.stdout.trim();
}

function setupRepo(hooksConfig) {
  const base = mkdtempSync(path.join(tmpdir(), 'nmg-prepush-'));
  const repoDir = path.join(base, 'repo');
  const emptyHome = path.join(base, 'home');
  mkdirSync(repoDir, { recursive: true });
  mkdirSync(emptyHome, { recursive: true });

  git(repoDir, ['init', '-b', 'main']);
  git(repoDir, ['config', 'user.email', 'test@example.com']);
  git(repoDir, ['config', 'user.name', 'Test User']);

  writeFileSync(path.join(repoDir, 'README.md'), '# Demo\n');
  mkdirSync(path.join(repoDir, '.githooks'), { recursive: true });
  copyFileSync(PRE_PUSH_TEMPLATE, path.join(repoDir, '.githooks', 'pre-push'));
  chmodSync(path.join(repoDir, '.githooks', 'pre-push'), 0o755);
  mkdirSync(path.join(repoDir, '.agents'), { recursive: true });
  writeFileSync(path.join(repoDir, '.agents', 'sdlc-hooks.json'), JSON.stringify(hooksConfig, null, 2));

  git(repoDir, ['add', '.']);
  git(repoDir, ['commit', '-m', 'init']);
  git(repoDir, ['config', 'core.hooksPath', '.githooks']);
  return { base, repoDir, emptyHome };
}

function runPrePush(cwd, envOverrides = {}) {
  const env = { ...process.env, ...envOverrides };
  if (!('NMG_SDLC_PLUGIN_ROOT' in envOverrides)) {
    delete env.NMG_SDLC_PLUGIN_ROOT;
  }
  return spawnSync('sh', [path.join(cwd, '.githooks', 'pre-push')], {
    cwd,
    env,
    encoding: 'utf8',
  });
}

test('githooks/pre-push embedded fallback works in a git worktree and handles pass, fail, missing binary, and unrunnable', () => {
  const { base, repoDir, emptyHome } = setupRepo({
    schemaVersion: 1,
    hooks: {
      'pre-push': [
        { id: 'code-check', type: 'command', command: 'node -e "process.exit(0)"', onFail: 'block' },
        { id: 'other-os', type: 'command', command: 'echo never', platforms: ['plan9-fake'], onFail: 'block' },
      ],
    },
  });

  try {
    const wtDir = path.join(base, 'wt-feat');
    git(repoDir, ['worktree', 'add', '-b', 'feat/wt', wtDir]);
    mkdirSync(path.join(wtDir, 'src'), { recursive: true });
    writeFileSync(path.join(wtDir, 'src', 'index.js'), 'export const x = 1;\n');
    git(wtDir, ['add', 'src/index.js']);
    git(wtDir, ['commit', '-m', 'add code']);

    // Embedded fallback (no NMG_SDLC_PLUGIN_ROOT, clean HOME) -> platform mismatch warns and exits 0
    const resUnrunnable = runPrePush(wtDir, { HOME: emptyHome });
    assert.equal(resUnrunnable.status, 0, resUnrunnable.stderr);
    assert.match(resUnrunnable.stderr, /unrunnable/i);

    const wtGitDir = git(wtDir, ['rev-parse', '--git-dir']);
    const resolvedWtGitDir = path.isAbsolute(wtGitDir) ? wtGitDir : path.resolve(wtDir, wtGitDir);
    const stampPath = path.join(resolvedWtGitDir, '.nmg-sdlc-hook-stamp.json');
    assert.equal(existsSync(stampPath), true);
    const stamp = JSON.parse(readFileSync(stampPath, 'utf8'));
    assert.equal(stamp.events['pre-push'].status, 'unrunnable');

    // Platform-mismatched hook with onFail: 'warn' exits 0 with passed stamp
    writeFileSync(
      path.join(wtDir, '.agents', 'sdlc-hooks.json'),
      JSON.stringify({
        schemaVersion: 1,
        hooks: {
          'pre-push': [
            { id: 'warn-os', type: 'command', command: 'echo never', platforms: ['plan9-fake'], onFail: 'warn' },
          ],
        },
      }),
    );
    const resWarnOnly = runPrePush(wtDir, { HOME: emptyHome });
    assert.equal(resWarnOnly.status, 0, resWarnOnly.stderr);
    assert.equal(JSON.parse(readFileSync(stampPath, 'utf8')).events['pre-push'].status, 'passed');

    // Update config: missing requires binary fails hard (exit 1)
    writeFileSync(
      path.join(wtDir, '.agents', 'sdlc-hooks.json'),
      JSON.stringify({
        schemaVersion: 1,
        hooks: {
          'pre-push': [
            { id: 'missing-tool', type: 'command', command: 'echo x', requires: ['definitely-missing-bin-xyz'], onFail: 'block' },
          ],
        },
      }),
    );
    const resMissingBin = runPrePush(wtDir, { HOME: emptyHome });
    assert.equal(resMissingBin.status, 1);
    assert.match(resMissingBin.stderr, /missing required binary/i);

    // Update config: passing hook via NMG_SDLC_PLUGIN_ROOT delegation
    writeFileSync(
      path.join(wtDir, '.agents', 'sdlc-hooks.json'),
      JSON.stringify({
        schemaVersion: 1,
        hooks: {
          'pre-push': [
            { id: 'pass-hook', type: 'command', command: 'node -e "process.exit(0)"', onFail: 'block' },
          ],
        },
      }),
    );
    const resPlugin = runPrePush(wtDir, { HOME: emptyHome, NMG_SDLC_PLUGIN_ROOT: PLUGIN_ROOT });
    assert.equal(resPlugin.status, 0, resPlugin.stderr);
    const updatedStamp = JSON.parse(readFileSync(stampPath, 'utf8'));
    assert.equal(updatedStamp.events['pre-push'].status, 'passed');

    // Blocking command failure via NMG_SDLC_PLUGIN_ROOT exits 1
    writeFileSync(
      path.join(wtDir, '.agents', 'sdlc-hooks.json'),
      JSON.stringify({
        schemaVersion: 1,
        hooks: {
          'pre-push': [
            { id: 'fail-hook', type: 'command', command: 'node -e "process.exit(2)"', onFail: 'block' },
          ],
        },
      }),
    );
    const resFail = runPrePush(wtDir, { HOME: emptyHome, NMG_SDLC_PLUGIN_ROOT: PLUGIN_ROOT });
    assert.equal(resFail.status, 1);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});
