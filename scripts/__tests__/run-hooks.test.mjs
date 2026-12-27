import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  computeNormalizedDiffHash,
  defaultHasBinary,
  isDocsAndAssetsOnlyDiff,
  isEventStampFresh,
  isReviewStampValid,
  isTier2StampValid,
  loadHooksConfig,
  matchGlob,
} from '../lib/hooks-core.mjs';
import { runDiffHygiene } from '../lib/diff-hygiene.mjs';
import { getHookStatus, recordReviewStamp, recordTier2Stamp, runCli, runHooks } from '../run-hooks.mjs';

function makeProject(files = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'nmg-hooks-'));
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(dir, rel);
    mkdirSync(path.dirname(full), { recursive: true });
    writeFileSync(full, content);
  }
  return dir;
}

function createFakeGitRun({
  head = 'abc1111',
  baseRef = 'origin/main',
  baseSha = 'base000',
  gitDir = '.git',
  changedFiles = ['src/app.js'],
  dirtyFiles = [],
  untrackedFiles = [],
  diffText = '',
  postReviewDiff = null,
  isAncestor = true,
  upstreamDiff = null,
  commandRunner = null,
} = {}) {
  const calls = [];
  const run = (cmd, args, opts = {}) => {
    calls.push({ cmd, args, opts });
    if (cmd === 'git') {
      if (args[0] === 'rev-parse' && args[1] === '--git-dir') {
        return { status: 0, stdout: `${gitDir}\n`, stderr: '' };
      }
      if (args[0] === 'rev-parse' && args[1] === 'HEAD') {
        return { status: 0, stdout: `${head}\n`, stderr: '' };
      }
      if (args[0] === 'rev-parse' && args[1] === '--verify') {
        return args[3] === baseRef ? { status: 0, stdout: `${baseSha}\n`, stderr: '' } : { status: 1, stdout: '', stderr: '' };
      }
      if (args[0] === 'merge-base' && args[1] === '--is-ancestor') {
        return { status: isAncestor ? 0 : 1, stdout: '', stderr: '' };
      }
      if (args[0] === 'merge-base') {
        return { status: 0, stdout: `${baseSha}\n`, stderr: '' };
      }
      if (args[0] === 'diff' && args[1] === '--name-only' && args[2] === `${baseRef}...HEAD`) {
        return { status: 0, stdout: `${changedFiles.join('\n')}\n`, stderr: '' };
      }
      if (args[0] === 'diff' && args[1] === '--name-only' && args.length === 4) {
        if (upstreamDiff !== null && args[3] === baseSha) {
          return { status: 0, stdout: `${upstreamDiff.join('\n')}\n`, stderr: '' };
        }
        if (postReviewDiff !== null) {
          return { status: 0, stdout: `${postReviewDiff.join('\n')}\n`, stderr: '' };
        }
      }
      if (args[0] === 'diff' && args[1] === '-U0' && args[2] === `${baseRef}...HEAD`) {
        return { status: 0, stdout: diffText, stderr: '' };
      }
      if (args[0] === 'diff' && args[1] === '-U0') {
        return { status: 0, stdout: '', stderr: '' };
      }
      if (args[0] === 'diff' && args[1] === '--name-only') {
        return { status: 0, stdout: '', stderr: '' };
      }
      if (args[0] === 'ls-files') {
        return { status: 0, stdout: `${untrackedFiles.join('\n')}\n`, stderr: '' };
      }
      if (args[0] === 'status' && args[1] === '--porcelain') {
        const lines = [
          ...dirtyFiles.map((f) => ` M ${f}`),
          ...untrackedFiles.map((f) => `?? ${f}`),
        ];
        return { status: 0, stdout: lines.join('\n'), stderr: '' };
      }
      return { status: 0, stdout: '', stderr: '' };
    }
    if (commandRunner) {
      return commandRunner(cmd, args, opts);
    }
    return { status: 0, stdout: 'ok\n', stderr: '' };
  };
  return { run, calls };
}

test('matchGlob and isDocsAndAssetsOnlyDiff handle exclusions and globs accurately', () => {
  assert.equal(matchGlob('mobile/lib/main.dart', 'mobile/**'), true);
  assert.equal(matchGlob('docs/guide.md', 'docs/**'), true);
  assert.equal(matchGlob('web/src/index.ts', '**/*.{ts,tsx}'), true);
  assert.equal(matchGlob('web/src/index.css', '**/*.{ts,tsx}'), false);

  assert.equal(isDocsAndAssetsOnlyDiff(['README.md', 'docs/arch.md', 'assets/logo.png', 'docs/spec.pdf']), true);
  assert.equal(isDocsAndAssetsOnlyDiff(['README.md', 'CHANGELOG.md']), false);
  assert.equal(isDocsAndAssetsOnlyDiff(['README.md', 'assets/whats_new.json']), false);
  assert.equal(isDocsAndAssetsOnlyDiff(['docs/whats_new.md']), false);
  assert.equal(isDocsAndAssetsOnlyDiff(['docs/config.json']), false);
  assert.equal(isDocsAndAssetsOnlyDiff(['VERSION']), false);
  assert.equal(isDocsAndAssetsOnlyDiff([]), false);
});

test('runHooks runs built-in diff hygiene FIRST and catches skipped tests, blind suppressions, bloat, and secrets', () => {
  const skippedCall = ['it', '.skip("broken", () => {})'].join('');
  const blindSuppress = ['// ', 'eslint', '-disable-next-line'].join('');
  const justifiedSuppress = ['// ', 'eslint', '-disable-next-line no-console -- CLI logger output'].join('');
  const fakeAwsKey = ['AK', 'IA', 'IOSFODNN7TEST123'].join('');
  const bloatedLines = Array.from({ length: 810 }, (_, idx) => `export const line${idx} = ${idx};`).join('\n');

  const diffText = [
    'diff --git a/src/feature.test.js b/src/feature.test.js',
    '+++ b/src/feature.test.js',
    '@@ -1,0 +1,1 @@',
    `+${skippedCall}`,
    'diff --git a/src/service.js b/src/service.js',
    '+++ b/src/service.js',
    '@@ -1,0 +1,4 @@',
    `+${blindSuppress}`,
    `+${justifiedSuppress}`,
    `+const key = "${fakeAwsKey}";`,
    '+const ok = 1;',
  ].join('\n');

  const dir = makeProject({
    'src/service.js': `${bloatedLines}\n`,
    '.agents/sdlc-hooks.json': JSON.stringify({
      schemaVersion: 1,
      hooks: {
        'verify:tier1': [
          { id: 'repo-lint', type: 'command', command: 'echo lint', onFail: 'block' },
        ],
      },
    }),
  });

  try {
    const order = [];
    const { run } = createFakeGitRun({
      changedFiles: ['src/feature.test.js', 'src/service.js'],
      diffText,
      commandRunner: (_cmd, args) => {
        order.push(args.join(' '));
        return { status: 0, stdout: 'lint ok', stderr: '' };
      },
    });

    const result = runHooks({ projectRoot: dir, event: 'verify:tier1', run });
    assert.equal(result.ok, false);
    assert.equal(result.exitCode, 1);
    assert.equal(result.status, 'failed');

    // Built-in checks appear BEFORE repo hooks
    assert.equal(result.results[0].id, 'builtin:skipped-tests');
    assert.equal(result.results[0].status, 'failed');
    assert.equal(result.results[1].id, 'builtin:blind-suppressions');
    assert.equal(result.results[1].status, 'failed');
    assert.equal(result.results[1].findings.length, 1); // justified suppression was NOT flagged
    assert.equal(result.results[2].id, 'builtin:file-bloat');
    assert.equal(result.results[2].status, 'failed');
    assert.equal(result.results[3].id, 'builtin:hardcoded-secrets');
    assert.equal(result.results[3].status, 'failed');
    assert.equal(result.results[4].id, 'repo-lint');
    assert.equal(result.results[4].status, 'passed');
    assert.equal(order.length, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('runHooks honors builtins opt-out (false and selective disable array)', () => {
  const skippedCall = ['it', '.skip("x", () => {})'].join('');
  const blindSuppress = ['// @ts', '-ignore'].join('');
  const diffText = [
    'diff --git a/src/a.test.ts b/src/a.test.ts',
    '+++ b/src/a.test.ts',
    '@@ -1,0 +1,2 @@',
    `+${skippedCall}`,
    `+${blindSuppress}`,
  ].join('\n');

  const disabledAllDir = makeProject({
    '.agents/sdlc-hooks.json': JSON.stringify({ builtins: false, hooks: {} }),
  });
  const disabledPartialDir = makeProject({
    '.agents/sdlc-hooks.json': JSON.stringify({
      builtins: { disable: ['skipped-tests', 'blind-suppressions'] },
      hooks: {},
    }),
  });

  try {
    const { run } = createFakeGitRun({ changedFiles: ['src/a.test.ts'], diffText });
    const allRes = runHooks({ projectRoot: disabledAllDir, event: 'before:pr', run });
    assert.equal(allRes.ok, true);
    assert.equal(allRes.results[0].reason, 'builtins_disabled');

    const partialRes = runHooks({ projectRoot: disabledPartialDir, event: 'before:pr', run });
    assert.equal(partialRes.ok, true);
    assert.equal(partialRes.results.find((r) => r.id === 'builtin:skipped-tests').status, 'skipped');
    assert.equal(partialRes.results.find((r) => r.id === 'builtin:blind-suppressions').status, 'skipped');
  } finally {
    rmSync(disabledAllDir, { recursive: true, force: true });
    rmSync(disabledPartialDir, { recursive: true, force: true });
  }
});

test('runHooks filters paths, emits instructions, fails hard on missing requires, and returns exit 3 on platform mismatch', () => {
  const dir = makeProject({
    '.agents/sdlc-hooks.json': JSON.stringify({
      schemaVersion: 1,
      hooks: {
        'before:review': [
          { id: 'backend-review-note', type: 'instruction', paths: ['backend/**'], text: 'Check DB timeouts.' },
          { id: 'mobile-review-note', type: 'instruction', paths: ['mobile/**'], text: 'Check dispose guards.' },
        ],
        'before:pr': [
          { id: 'ios-pod', type: 'command', command: 'xcodebuild test', platforms: ['darwin'], onFail: 'block' },
          { id: 'lizard-check', type: 'command', command: 'lizard src', requires: ['lizard'], onFail: 'block' },
        ],
      },
    }),
  });

  try {
    const { run } = createFakeGitRun({
      changedFiles: ['backend/api.ts'],
      gitDir: '.git/worktrees/wt1',
    });

    const reviewRes = runHooks({
      projectRoot: dir,
      event: 'before:review',
      run,
      platform: 'linux',
    });
    assert.equal(reviewRes.ok, true);
    assert.equal(reviewRes.instructions.length, 1);
    assert.equal(reviewRes.instructions[0].id, 'backend-review-note');

    // On linux with missing binary 'lizard' -> missing_binary fails hard (exit 1)
    const missingBinRes = runHooks({
      projectRoot: dir,
      event: 'before:pr',
      run,
      platform: 'linux',
      hasBinary: () => false,
    });
    assert.equal(missingBinRes.exitCode, 1);
    assert.equal(missingBinRes.results.find((r) => r.id === 'ios-pod').status, 'unrunnable');
    assert.equal(missingBinRes.results.find((r) => r.id === 'lizard-check').reason, 'missing_binary');

    // On linux when binary exists, only darwin hook is unrunnable -> exit 3
    const unrunnableRes = runHooks({
      projectRoot: dir,
      event: 'before:pr',
      run,
      platform: 'linux',
      hasBinary: () => true,
      now: () => new Date('2026-12-15T12:00:00Z'),
    });
    assert.equal(unrunnableRes.exitCode, 3);
    assert.equal(unrunnableRes.status, 'unrunnable');
    assert.equal(unrunnableRes.unrunnableHooks[0].id, 'ios-pod');

    // Platform-mismatched hook with onFail: 'warn' does NOT cause exit 3
    const warnOnlyDir = makeProject({
      '.agents/sdlc-hooks.json': JSON.stringify({
        schemaVersion: 1,
        hooks: {
          'before:pr': [
            { id: 'ios-warn', type: 'command', command: 'echo ios', platforms: ['darwin'], onFail: 'warn' },
          ],
        },
      }),
    });
    try {
      const warnRes = runHooks({ projectRoot: warnOnlyDir, event: 'before:pr', run, platform: 'linux' });
      assert.equal(warnRes.exitCode, 0);
      assert.equal(warnRes.status, 'passed');
      assert.equal(warnRes.unrunnableHooks.length, 0);
    } finally {
      rmSync(warnOnlyDir, { recursive: true, force: true });
    }

    // Stamp stored inside worktree gitDir
    const stampFile = path.join(dir, '.git/worktrees/wt1/.nmg-sdlc-hook-stamp.json');
    const stamp = JSON.parse(readFileSync(stampFile, 'utf8'));
    assert.equal(stamp.events['before:pr'].status, 'unrunnable');
    assert.equal(stamp.events['before:pr'].head, 'abc1111');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('runHooks handles command failures, warnings, timeouts, and docs-only bypass vs explicit path match', () => {
  const dir = makeProject({
    '.agents/sdlc-hooks.json': JSON.stringify({
      schemaVersion: 1,
      hooks: {
        'pre-push': [
          { id: 'warn-hook', type: 'command', command: 'warn-cmd', onFail: 'warn', timeoutSec: 10 },
          { id: 'timeout-hook', type: 'command', command: 'slow-cmd', onFail: 'block', timeoutSec: 1 },
          { id: 'docs-check', type: 'command', command: 'markdownlint docs', paths: ['docs/**'], onFail: 'block' },
        ],
      },
    }),
  });

  try {
    const codeRun = createFakeGitRun({
      changedFiles: ['src/main.js'],
      commandRunner: (_cmd, args) => {
        if (args[1] === 'warn-cmd') return { status: 1, stdout: '', stderr: 'minor warning' };
        if (args[1] === 'slow-cmd') return { status: null, signal: 'SIGTERM', error: { code: 'ETIMEDOUT' }, stdout: '', stderr: '' };
        return { status: 0, stdout: 'ok', stderr: '' };
      },
    });
    const codeRes = runHooks({ projectRoot: dir, event: 'pre-push', run: codeRun.run });
    assert.equal(codeRes.exitCode, 1);
    assert.equal(codeRes.results.find((r) => r.id === 'warn-hook').status, 'warned');
    const timeoutEntry = codeRes.results.find((r) => r.id === 'timeout-hook');
    assert.equal(timeoutEntry.status, 'failed');
    assert.equal(timeoutEntry.reason, 'timeout');
    assert.match(timeoutEntry.remediation, /timeoutSec/);

    // Docs-only diff skips warn-hook and timeout-hook (no paths), STILL runs explicit paths: ['docs/**'] hook
    const executed = [];
    const docsRun = createFakeGitRun({
      changedFiles: ['docs/guide.md'],
      commandRunner: (_cmd, args) => {
        executed.push(args[1]);
        return { status: 0, stdout: 'docs ok', stderr: '' };
      },
    });
    const docsRes = runHooks({ projectRoot: dir, event: 'pre-push', run: docsRun.run });
    assert.equal(docsRes.exitCode, 0);
    assert.equal(docsRes.docsAndAssetsOnly, true);
    assert.deepEqual(executed, ['markdownlint docs']);
    assert.equal(docsRes.results.find((r) => r.id === 'warn-hook').reason, 'docs_assets_only_bypass');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('recordReviewStamp binds to HEAD and invalidates on post-review code changes', () => {
  const dir = makeProject({});
  try {
    const { run } = createFakeGitRun({ head: 'rev1111' });
    const rec = recordReviewStamp({ projectRoot: dir, verdict: 'PASS', notes: 'Clean', run });
    assert.equal(rec.ok, true);
    assert.equal(rec.review.head, 'rev1111');

    const statusOk = getHookStatus({ projectRoot: dir, run });
    assert.equal(statusOk.reviewValid, true);

    // Working tree dirty after review invalidates
    const dirtyRun = createFakeGitRun({ head: 'rev1111', dirtyFiles: ['src/app.js'] });
    assert.equal(getHookStatus({ projectRoot: dir, run: dirtyRun.run }).reviewValid, false);

    // HEAD moved to non-version commit invalidates
    const movedRun = createFakeGitRun({ head: 'rev2222' });
    assert.equal(isReviewStampValid(dir, JSON.parse(readFileSync(rec.stampPath, 'utf8')), { run: movedRun.run }).valid, false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('recordTier2Stamp and isTier2StampValid enforce verdict, evidence, HEAD binding, and invalidation', () => {
  const dir = makeProject({});
  try {
    const { run } = createFakeGitRun({ head: 't2head1' });

    // Invalid verdict fails closed
    assert.throws(
      () => recordTier2Stamp({ projectRoot: dir, verdict: 'CHANGES_REQUIRED', evidence: 'proof', run }),
      (err) => err.reasonCode === 'invalid_tier2_verdict',
    );
    // Missing/blank evidence fails closed
    assert.throws(
      () => recordTier2Stamp({ projectRoot: dir, verdict: 'PASS', evidence: '   ', run }),
      (err) => err.reasonCode === 'missing_tier2_evidence',
    );
    // Non-git repo fails closed
    const noGitRun = () => ({ status: 1, stdout: '', stderr: '' });
    assert.throws(
      () => recordTier2Stamp({ projectRoot: dir, verdict: 'PASS', evidence: 'live ok', run: noGitRun }),
      (err) => err.reasonCode === 'git_repo_required',
    );

    // Record PASS via helper
    const passRec = recordTier2Stamp({
      projectRoot: dir,
      verdict: 'pass',
      evidence: '  live API + UI verified  ',
      run,
      now: () => new Date('2026-12-26T00:00:00Z'),
    });
    assert.equal(passRec.ok, true);
    assert.equal(passRec.tier2.verdict, 'PASS');
    assert.equal(passRec.tier2.head, 't2head1');
    assert.equal(passRec.tier2.evidence, 'live API + UI verified');
    assert.equal(passRec.tier2.recordedAt, '2026-12-26T00:00:00.000Z');
    assert.equal(passRec.tier2.baseRef, 'origin/main');
    assert.equal(passRec.tier2.baseSha, 'base000');
    assert.match(passRec.tier2.diffPatchId, /^[0-9a-f]{64}$/);
    assert.deepEqual(passRec.tier2.nonVersionFiles, ['src/app.js']);

    const statusPass = getHookStatus({ projectRoot: dir, run });
    assert.equal(statusPass.tier2Valid, true);
    assert.equal(statusPass.tier2.verdict, 'PASS');
    assert.equal(statusPass.tier2Validity.reason, 'head_matches');
    assert.equal(statusPass.tier2Validity.tier2Head, 't2head1');
    assert.equal(statusPass.tier2Validity.verdict, 'PASS');

    // Dirty working tree invalidates tier2
    const dirtyRun = createFakeGitRun({ head: 't2head1', dirtyFiles: ['src/app.js'] });
    const dirtyStatus = getHookStatus({ projectRoot: dir, run: dirtyRun.run });
    assert.equal(dirtyStatus.tier2Valid, false);
    assert.equal(dirtyStatus.tier2Validity.reason, 'post_tier2_working_tree_dirty');

    // HEAD move invalidates tier2
    const movedRun = createFakeGitRun({ head: 't2head2' });
    const movedRes = isTier2StampValid(dir, JSON.parse(readFileSync(passRec.stampPath, 'utf8')), { run: movedRun.run });
    assert.equal(movedRes.valid, false);
    assert.equal(movedRes.reason, 'tier2_head_mismatch');

    // Raw stamp edge cases: missing, lowercase verdict, empty evidence
    assert.equal(isTier2StampValid(dir, {}, { run }).reason, 'missing_tier2_stamp');
    assert.equal(
      isTier2StampValid(dir, { tier2: { verdict: 'pass', head: 't2head1', evidence: 'ok' } }, { run }).reason,
      'tier2_verdict_pass',
    );
    assert.equal(
      isTier2StampValid(dir, { tier2: { verdict: 'PASS', head: 't2head1', evidence: '  ' } }, { run }).reason,
      'missing_tier2_evidence',
    );

    // Record NOT_APPLICABLE via CLI and inspect via --status
    let out = '';
    let err = '';
    const cliCode = runCli(
      ['--project', dir, '--record-tier2', '--verdict', 'NOT_APPLICABLE', '--evidence', 'Pure doc/helper refactor'],
      {
        run,
        now: () => new Date('2026-12-26T01:00:00Z'),
        stdout: { write: (s) => { out += s; } },
        stderr: { write: (s) => { err += s; } },
      },
    );
    assert.equal(cliCode, 0);
    assert.equal(err, '');
    assert.equal(JSON.parse(out).tier2.verdict, 'NOT_APPLICABLE');

    out = '';
    const statusCode = runCli(['--project', dir, '--status'], {
      run,
      stdout: { write: (s) => { out += s; } },
      stderr: { write: (s) => { err += s; } },
    });
    assert.equal(statusCode, 0);
    const parsedStatus = JSON.parse(out);
    assert.equal(parsedStatus.tier2Valid, true);
    assert.equal(parsedStatus.tier2.verdict, 'NOT_APPLICABLE');
    assert.equal(parsedStatus.tier2Validity.verdict, 'NOT_APPLICABLE');

    // CLI rejects empty --evidence and invalid --verdict with exit 2
    out = '';
    const blankEvCode = runCli(
      ['--project', dir, '--record-tier2', '--verdict', 'PASS', '--evidence', '   '],
      { run, stdout: { write: (s) => { out += s; } }, stderr: { write: (s) => { err += s; } } },
    );
    assert.equal(blankEvCode, 2);
    assert.equal(JSON.parse(out).reasonCode, 'missing_tier2_evidence');

    out = '';
    const badVerdictCode = runCli(
      ['--project', dir, '--record-tier2', '--verdict', 'SKIP', '--evidence', 'reason'],
      { run, stdout: { write: (s) => { out += s; } }, stderr: { write: (s) => { err += s; } } },
    );
    assert.equal(badVerdictCode, 2);
    assert.equal(JSON.parse(out).reasonCode, 'invalid_tier2_verdict');

    // Mutually exclusive flags rejected with exit 2
    err = '';
    const mutexCode = runCli(
      ['--project', dir, '--record-review', '--record-tier2', '--verdict', 'PASS', '--evidence', 'ok'],
      { run, stdout: { write: () => {} }, stderr: { write: (s) => { err += s; } } },
    );
    assert.equal(mutexCode, 2);
    assert.match(err, /mutually exclusive/i);

    // isEventStampFresh recognizes tier2.versionBump even without review.versionBump
    const vbRun = createFakeGitRun({
      head: 't2head2',
      dirtyFiles: [],
      postReviewDiff: ['VERSION', 'CHANGELOG.md'],
    });
    const freshWithTier2Vb = isEventStampFresh(
      dir,
      { head: 't2head1', status: 'passed' },
      {
        stamp: {
          tier2: {
            verdict: 'PASS',
            head: 't2head1',
            evidence: 'live ok',
            versionBump: { baseHead: 't2head1', allowedFiles: ['VERSION', 'CHANGELOG.md'] },
          },
        },
        run: vbRun.run,
      },
    );
    assert.equal(freshWithTier2Vb, true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('defaultHasBinary uses POSIX command -v and win32 where cleanly', () => {
  const seen = [];
  const run = (cmd, args) => {
    seen.push({ cmd, args });
    return { status: args.includes('node') ? 0 : 1, stdout: '', stderr: '' };
  };
  assert.equal(defaultHasBinary('node', { run, platform: 'linux' }), true);
  assert.equal(defaultHasBinary('missing', { run, platform: 'linux' }), false);
  assert.equal(defaultHasBinary('node', { run, platform: 'win32' }), true);
  assert.equal(seen[0].cmd, 'sh');
  assert.equal(seen[0].args[0], '-c');
  assert.equal(seen[2].cmd, 'where');
});

test('parseUnifiedDiff and runDiffHygiene do not lose hunk tracking when deleting -- lines', () => {
  const skippedCall = ['it', '.skip("after-dash-delete", () => {})'].join('');
  const diffText = [
    'diff --git a/src/query.test.js b/src/query.test.js',
    '--- a/src/query.test.js',
    '+++ b/src/query.test.js',
    '@@ -1,3 +1,3 @@',
    '--- deleted SQL or markdown divider',
    '+++ added double-plus comment',
    `+${skippedCall}`,
  ].join('\n');

  const dir = makeProject({});
  try {
    const { run } = createFakeGitRun({ changedFiles: ['src/query.test.js'], diffText });
    const res = runHooks({ projectRoot: dir, event: 'verify:tier1', run });
    assert.equal(res.exitCode, 1);
    assert.equal(res.results[0].id, 'builtin:skipped-tests');
    assert.equal(res.results[0].status, 'failed');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('runCli rejects invalid event or malformed hooks JSON with exit 2', () => {
  const dir = makeProject({ '.agents/sdlc-hooks.json': '{ broken json' });
  try {
    let out = '';
    let err = '';
    const badJsonCode = runCli(['--project', dir, '--hook', 'before:pr'], {
      stdout: { write: (s) => { out += s; } },
      stderr: { write: (s) => { err += s; } },
    });
    assert.equal(badJsonCode, 2);
    assert.equal(JSON.parse(out).reasonCode, 'invalid_hooks_config');

    out = '';
    const badEventCode = runCli(['--project', dir, '--hook', 'not:a:hook'], {
      stdout: { write: (s) => { out += s; } },
      stderr: { write: (s) => { err += s; } },
    });
    assert.equal(badEventCode, 2);
    assert.equal(JSON.parse(out).reasonCode, 'invalid_hook_event');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('AC1: recordReviewStamp and recordTier2Stamp reject disallowed dirty files and honor active versionBump allowlist', () => {
  const dir = makeProject({});
  try {
    const dirtyRun = createFakeGitRun({
      head: 'head1',
      dirtyFiles: ['src/edited.js'],
      untrackedFiles: ['tmp-debug.log'],
    });

    // CLI fails closed with exit 2 and exact files list without writing stamp
    let out = '';
    const revCode = runCli(['--project', dir, '--record-review', '--verdict', 'PASS'], {
      run: dirtyRun.run,
      stdout: { write: (s) => { out += s; } },
      stderr: { write: () => {} },
    });
    assert.equal(revCode, 2);
    const revErr = JSON.parse(out);
    assert.equal(revErr.reasonCode, 'working_tree_dirty');
    assert.deepEqual(revErr.files, ['src/edited.js', 'tmp-debug.log']);
    assert.equal(JSON.stringify(getHookStatus({ projectRoot: dir, run: dirtyRun.run }).review), 'null');

    out = '';
    const t2Code = runCli(
      ['--project', dir, '--record-tier2', '--verdict', 'PASS', '--evidence', 'live ok'],
      {
        run: dirtyRun.run,
        stdout: { write: (s) => { out += s; } },
        stderr: { write: () => {} },
      },
    );
    assert.equal(t2Code, 2);
    const t2Err = JSON.parse(out);
    assert.equal(t2Err.reasonCode, 'working_tree_dirty');
    assert.deepEqual(t2Err.files, ['src/edited.js', 'tmp-debug.log']);
    assert.equal(JSON.stringify(getHookStatus({ projectRoot: dir, run: dirtyRun.run }).tier2), 'null');

    // Existing active versionBump allowlist permits those dirty files on the same HEAD
    const stampPath = path.join(dir, '.git', '.nmg-sdlc-hook-stamp.json');
    mkdirSync(path.dirname(stampPath), { recursive: true });
    writeFileSync(
      stampPath,
      JSON.stringify({
        review: {
          verdict: 'PASS',
          head: 'head1',
          versionBump: { baseHead: 'head1', allowedFiles: ['VERSION', 'CHANGELOG.md'], bumpedAt: '2026-12-26T00:00:00Z' },
        },
      }),
    );

    const allowedDirtyRun = createFakeGitRun({
      head: 'head1',
      dirtyFiles: ['VERSION', 'CHANGELOG.md'],
    });
    const t2Rec = recordTier2Stamp({
      projectRoot: dir,
      verdict: 'PASS',
      evidence: 'live verified',
      run: allowedDirtyRun.run,
    });
    assert.equal(t2Rec.ok, true);
    assert.deepEqual(t2Rec.tier2.versionBump.allowedFiles, ['VERSION', 'CHANGELOG.md']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('AC2: recordTier2Stamp enforces fresh passing verify:tier2 hook stamp for blocking bucket hooks only', () => {
  const dir = makeProject({
    '.agents/sdlc-hooks.json': JSON.stringify({
      schemaVersion: 1,
      hooks: {
        'after:verify:tier2': [
          { id: 'smoke-live', type: 'command', command: 'echo smoke', paths: ['src/**'], onFail: 'block' },
        ],
      },
    }),
  });

  try {
    const { run } = createFakeGitRun({ head: 'h1', changedFiles: ['src/api.js'] });

    // Missing verify:tier2 stamp -> fails closed with exit 2
    let out = '';
    let code = runCli(
      ['--project', dir, '--record-tier2', '--verdict', 'PASS', '--evidence', 'live ok'],
      { run, stdout: { write: (s) => { out += s; } }, stderr: { write: () => {} } },
    );
    assert.equal(code, 2);
    const missingPayload = JSON.parse(out);
    assert.equal(missingPayload.reasonCode, 'tier2_hook_required');
    assert.equal(missingPayload.hookStatus, 'missing');
    assert.match(missingPayload.message, /run-hooks\.mjs.*--hook verify:tier2/);

    // Failed, stale, and unrunnable stamps all fail closed
    const stampPath = path.join(dir, '.git', '.nmg-sdlc-hook-stamp.json');
    mkdirSync(path.dirname(stampPath), { recursive: true });
    for (const [evStamp, expectedStatus] of [
      [{ head: 'h0', status: 'passed', exitCode: 0 }, 'stale'],
      [{ head: 'h1', status: 'failed', exitCode: 1 }, 'failed'],
      [{ head: 'h1', status: 'unrunnable', exitCode: 3, unrunnableHooks: ['smoke-live'] }, 'unrunnable'],
    ]) {
      writeFileSync(stampPath, JSON.stringify({ events: { 'verify:tier2': evStamp } }));
      out = '';
      code = runCli(
        ['--project', dir, '--record-tier2', '--verdict', 'PASS', '--evidence', 'live ok'],
        { run, stdout: { write: (s) => { out += s; } }, stderr: { write: () => {} } },
      );
      assert.equal(code, 2);
      assert.equal(JSON.parse(out).hookStatus, expectedStatus);
    }

    // Passing verify:tier2 hook stamp allows --record-tier2 --verdict PASS
    const hookRes = runHooks({ projectRoot: dir, event: 'verify:tier2', run });
    assert.equal(hookRes.exitCode, 0);
    const okRec = recordTier2Stamp({ projectRoot: dir, verdict: 'PASS', evidence: 'smoke passed', run });
    assert.equal(okRec.ok, true);

    // Non-matching path, docs-only diff, and warn/instruction-only hooks remain unaffected
    const otherRun = createFakeGitRun({ head: 'h2', changedFiles: ['lib/util.js'] });
    assert.equal(recordTier2Stamp({ projectRoot: dir, verdict: 'PASS', evidence: 'no matching hook', run: otherRun.run }).ok, true);

    const warnDir = makeProject({
      '.agents/sdlc-hooks.json': JSON.stringify({
        schemaVersion: 1,
        hooks: {
          'verify:tier2': [
            { id: 'advisory-cmd', type: 'command', command: 'echo warn', onFail: 'warn' },
            { id: 'note', type: 'instruction', text: 'Remember logs', onFail: 'block' },
          ],
        },
      }),
    });
    try {
      const warnRun = createFakeGitRun({ head: 'w1', changedFiles: ['src/app.js'] });
      assert.equal(recordTier2Stamp({ projectRoot: warnDir, verdict: 'PASS', evidence: 'warn only', run: warnRun.run }).ok, true);
    } finally {
      rmSync(warnDir, { recursive: true, force: true });
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('AC3: tier2RequiredPaths validates schema, honors ! negation, and blocks NOT_APPLICABLE on matched paths', () => {
  for (const badValue of ['src/**', [123], ['   '], {}]) {
    const badDir = makeProject({
      '.agents/sdlc-hooks.json': JSON.stringify({ tier2RequiredPaths: badValue, hooks: {} }),
    });
    try {
      assert.throws(
        () => loadHooksConfig(badDir),
        (err) => err.reasonCode === 'invalid_hooks_config',
      );
    } finally {
      rmSync(badDir, { recursive: true, force: true });
    }
  }

  const defaultDir = makeProject({ '.agents/sdlc-hooks.json': JSON.stringify({ hooks: {} }) });
  try {
    assert.deepEqual(loadHooksConfig(defaultDir).tier2RequiredPaths, []);
  } finally {
    rmSync(defaultDir, { recursive: true, force: true });
  }

  const dir = makeProject({
    '.agents/sdlc-hooks.json': JSON.stringify({
      schemaVersion: 1,
      tier2RequiredPaths: ['app/**', '!app/**/*.test.js'],
      hooks: {},
    }),
  });
  try {
    const matchRun = createFakeGitRun({ head: 'm1', changedFiles: ['app/screen.js', 'app/screen.test.js'] });
    let out = '';
    const denyCode = runCli(
      ['--project', dir, '--record-tier2', '--verdict', 'NOT_APPLICABLE', '--evidence', 'just a test'],
      { run: matchRun.run, stdout: { write: (s) => { out += s; } }, stderr: { write: () => {} } },
    );
    assert.equal(denyCode, 2);
    const denyPayload = JSON.parse(out);
    assert.equal(denyPayload.reasonCode, 'tier2_not_applicable_disallowed');
    assert.deepEqual(denyPayload.matchedPaths, ['app/screen.js']);

    // Negated test-only diff allows NOT_APPLICABLE
    const testOnlyRun = createFakeGitRun({ head: 'm2', changedFiles: ['app/screen.test.js'] });
    assert.equal(
      recordTier2Stamp({ projectRoot: dir, verdict: 'NOT_APPLICABLE', evidence: 'test-only diff', run: testOnlyRun.run }).ok,
      true,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('AC4: computeNormalizedDiffHash and clean-rebase stamp validation handle non-overlapping allow and fail-closed denies', () => {
  const diffA = [
    'diff --git a/src/app.js b/src/app.js',
    'index 1111111..2222222 100644',
    '--- a/src/app.js',
    '+++ b/src/app.js',
    '@@ -10,1 +10,1 @@ function oldContext() {',
    '-const a = 1;',
    '+const a = 2;',
    'diff --git a/VERSION b/VERSION',
    'index aaa..bbb 100644',
    '--- a/VERSION',
    '+++ b/VERSION',
    '@@ -1 +1 @@',
    '-1.0.0',
    '+1.1.0',
  ].join('\n');
  const diffB = [
    'diff --git a/VERSION b/VERSION',
    'index ccc..ddd 100644',
    '--- a/VERSION',
    '+++ b/VERSION',
    '@@ -1 +1 @@',
    '-1.0.1',
    '+1.2.0',
    'diff --git a/src/app.js b/src/app.js',
    'index 3333333..4444444 100644',
    '--- a/src/app.js',
    '+++ b/src/app.js',
    '@@ -10,1 +10,1 @@ function renamedContext() {',
    '-const a = 1;',
    '+const a = 2;',
  ].join('\n');
  assert.equal(
    computeNormalizedDiffHash(diffA, new Set(['VERSION'])),
    computeNormalizedDiffHash(diffB, new Set(['VERSION'])),
  );

  // Binary file index changes MUST alter the hash
  const binA = 'diff --git a/assets/img.png b/assets/img.png\nindex 111..222 100644\nBinary files a/assets/img.png and b/assets/img.png differ\n';
  const binB = 'diff --git a/assets/img.png b/assets/img.png\nindex 111..333 100644\nBinary files a/assets/img.png and b/assets/img.png differ\n';
  assert.notEqual(computeNormalizedDiffHash(binA), computeNormalizedDiffHash(binB));

  const dir = makeProject({});
  try {
    const initialRun = createFakeGitRun({
      head: 'pr1',
      baseSha: 'main1',
      changedFiles: ['src/app.js', 'VERSION'],
      diffText: diffA,
    });
    recordReviewStamp({ projectRoot: dir, verdict: 'PASS', notes: 'ok', run: initialRun.run });
    recordTier2Stamp({ projectRoot: dir, verdict: 'PASS', evidence: 'live ok', run: initialRun.run });
    const stamp = JSON.parse(readFileSync(path.join(dir, '.git', '.nmg-sdlc-hook-stamp.json'), 'utf8'));

    // Clean rebase onto main2 with non-overlapping upstream file and re-bumped VERSION
    const cleanRebaseRun = createFakeGitRun({
      head: 'pr2',
      baseSha: 'main2',
      changedFiles: ['src/app.js', 'VERSION'],
      diffText: diffB,
      isAncestor: true,
      upstreamDiff: ['src/unrelated.js', 'VERSION'],
    });
    const revOk = isReviewStampValid(dir, stamp, { run: cleanRebaseRun.run });
    assert.equal(revOk.valid, true);
    assert.equal(revOk.reason, 'clean_rebase_since_review');
    const t2Ok = isTier2StampValid(dir, stamp, { run: cleanRebaseRun.run });
    assert.equal(t2Ok.valid, true);
    assert.equal(t2Ok.reason, 'clean_rebase_since_tier2');

    // Overlapping upstream non-version file fails closed
    const overlapRun = createFakeGitRun({
      head: 'pr2',
      baseSha: 'main2',
      changedFiles: ['src/app.js'],
      diffText: diffB,
      isAncestor: true,
      upstreamDiff: ['src/app.js'],
    });
    const revOverlap = isReviewStampValid(dir, stamp, { run: overlapRun.run });
    assert.equal(revOverlap.valid, false);
    assert.equal(revOverlap.reason, 'review_rebase_overlap');
    assert.deepEqual(revOverlap.files, ['src/app.js']);

    // Altered PR hunk fails closed
    const editedRun = createFakeGitRun({
      head: 'pr2',
      baseSha: 'main2',
      changedFiles: ['src/app.js'],
      diffText: diffB.replace('+const a = 2;', '+const a = 99;'),
      isAncestor: true,
      upstreamDiff: ['src/unrelated.js'],
    });
    const t2Edited = isTier2StampValid(dir, stamp, { run: editedRun.run });
    assert.equal(t2Edited.valid, false);
    assert.equal(t2Edited.reason, 'post_tier2_code_changed');

    // Non-ancestor base fails closed
    const nonAncestorRun = createFakeGitRun({
      head: 'pr2',
      baseSha: 'mainX',
      changedFiles: ['src/app.js'],
      diffText: diffB,
      isAncestor: false,
      upstreamDiff: ['src/unrelated.js'],
    });
    assert.equal(isReviewStampValid(dir, stamp, { run: nonAncestorRun.run }).reason, 'review_head_mismatch');

    // Legacy stamp without baseSha/diffPatchId falls back to strict HEAD mismatch
    const legacyStamp = { review: { verdict: 'PASS', head: 'pr1' } };
    assert.equal(isReviewStampValid(dir, legacyStamp, { run: cleanRebaseRun.run }).reason, 'review_head_mismatch');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('AC5: isEventStampFresh unions allowedFiles across review & tier2 and empty verdicts normalize to missing', () => {
  const dir = makeProject({});
  try {
    const vbRun = createFakeGitRun({
      head: 'head2',
      dirtyFiles: [],
      postReviewDiff: ['VERSION', 'CHANGELOG.md', 'package.json'],
    });
    const fresh = isEventStampFresh(
      dir,
      { head: 'head1', status: 'passed' },
      {
        stamp: {
          review: {
            verdict: 'PASS',
            head: 'head1',
            versionBump: { baseHead: 'head1', allowedFiles: ['VERSION'] },
          },
          tier2: {
            verdict: 'PASS',
            head: 'head1',
            evidence: 'live ok',
            versionBump: { baseHead: 'head1', allowedFiles: ['CHANGELOG.md', 'package.json'] },
          },
        },
        run: vbRun.run,
      },
    );
    assert.equal(fresh, true);

    const { run } = createFakeGitRun({ head: 'head1' });
    assert.equal(
      isReviewStampValid(dir, { review: { verdict: '', head: 'head1' } }, { run }).reason,
      'review_verdict_missing',
    );
    assert.equal(
      isReviewStampValid(dir, { review: { verdict: '   ', head: 'head1' } }, { run }).reason,
      'review_verdict_missing',
    );
    assert.equal(
      isTier2StampValid(dir, { tier2: { verdict: '', head: 'head1', evidence: 'ok' } }, { run }).reason,
      'tier2_verdict_missing',
    );
    assert.equal(
      isTier2StampValid(dir, { tier2: { verdict: '   ', head: 'head1', evidence: 'ok' } }, { run }).reason,
      'tier2_verdict_missing',
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('runDiffHygiene handles >150k added lines without stack overflow', () => {
  const dir = makeProject({});
  try {
    const bigLines = ['diff --git a/.stitch/big.json b/.stitch/big.json', '+++ b/.stitch/big.json', '@@ -0,0 +1,160000 @@'];
    for (let i = 0; i < 160000; i += 1) bigLines.push('+"k": 1,');
    const bigDiff = `${bigLines.join('\n')}\n`;
    const fakeRun = (cmd, args) => {
      if (cmd === 'git' && args[0] === 'merge-base') return { status: 0, stdout: 'deadbeef\n' };
      if (cmd === 'git' && args[0] === 'diff' && args[1] === '-U0') return { status: 0, stdout: bigDiff };
      if (cmd === 'git' && args[0] === 'ls-files') return { status: 0, stdout: '' };
      return { status: 0, stdout: '' };
    };
    const res = runDiffHygiene({ projectRoot: dir, baseRef: 'origin/main', builtinsConfig: true, run: fakeRun });
    assert.equal(res.skipped, false);
    assert.equal(res.ok, true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('fileBloatIgnorePaths validates schema strictly and exempts matching paths only from builtin:file-bloat', () => {
  for (const badValue of ['**/project.pbxproj', [123], ['   '], {}, ['!'], ['!   '], ['!ios/keep.pbxproj']]) {
    const badDir = makeProject({
      '.agents/sdlc-hooks.json': JSON.stringify({ fileBloatIgnorePaths: badValue, hooks: {} }),
    });
    try {
      assert.throws(
        () => loadHooksConfig(badDir),
        (err) => err.reasonCode === 'invalid_hooks_config',
        `Expected invalid_hooks_config for ${JSON.stringify(badValue)}`,
      );
    } finally {
      rmSync(badDir, { recursive: true, force: true });
    }
  }

  // loadHooksConfig honors injected readFile and exists seams without touching real disk
  const enoentErr = Object.assign(new Error('not found'), { code: 'ENOENT' });
  assert.equal(loadHooksConfig('/virtual/proj', { readFile: () => { throw enoentErr; } }), null);
  assert.deepEqual(
    loadHooksConfig('/virtual/proj', {
      readFile: () => JSON.stringify({ fileBloatIgnorePaths: [' *.pbxproj '] }),
    }).fileBloatIgnorePaths,
    ['*.pbxproj'],
  );
  assert.throws(
    () => loadHooksConfig('/virtual/proj', { readFile: () => { throw new Error('EACCES'); } }),
    (err) => err.reasonCode === 'invalid_hooks_config',
  );
  assert.equal(loadHooksConfig('/virtual/proj', { exists: () => false, readFile: () => { throw new Error('should not read'); } }), null);

  const defaultDir = makeProject({ '.agents/sdlc-hooks.json': JSON.stringify({ hooks: {} }) });
  try {
    assert.deepEqual(loadHooksConfig(defaultDir).fileBloatIgnorePaths, []);
  } finally {
    rmSync(defaultDir, { recursive: true, force: true });
  }

  const bloatedContent = Array.from({ length: 820 }, (_, i) => `entry_${i} = ${i};`).join('\n');
  const extremeAddedLines = Array.from({ length: 610 }, (_, i) => `+entry_${i} = ${i};`).join('\n');
  const fakeAwsKey = ['AK', 'IA', 'IOSFODNN7TEST123'].join('');
  const skippedCall = ['it', '.skip("hidden", () => {})'].join('');
  const blindSuppress = ['// ', 'eslint', '-disable-next-line'].join('');

  // Without fileBloatIgnorePaths, a .pbxproj file is NOT hardcoded-exempt and fails builtin:file-bloat
  const noExemptDir = makeProject({
    'mobile/ios/Runner.xcodeproj/project.pbxproj': `${bloatedContent}\n`,
    '.agents/sdlc-hooks.json': JSON.stringify({ hooks: {} }),
  });
  // With fileBloatIgnorePaths, matching files skip ONLY builtin:file-bloat; other hygiene checks still fire
  const exemptDir = makeProject({
    'mobile/ios/Runner.xcodeproj/project.pbxproj': `${bloatedContent}\n`,
    'ios/keep.pbxproj': `${bloatedContent}\n`,
    'src/big.js': `${bloatedContent}\n`,
    '.agents/sdlc-hooks.json': JSON.stringify({
      fileBloatIgnorePaths: ['**/*.pbxproj', '!ios/keep.pbxproj'],
      hooks: {},
    }),
  });

  try {
    const cleanPbxDiff = [
      'diff --git a/mobile/ios/Runner.xcodeproj/project.pbxproj b/mobile/ios/Runner.xcodeproj/project.pbxproj',
      '+++ b/mobile/ios/Runner.xcodeproj/project.pbxproj',
      '@@ -1,0 +1,610 @@',
      extremeAddedLines,
    ].join('\n');
    const noExemptRes = runHooks({
      projectRoot: noExemptDir,
      event: 'verify:tier1',
      run: createFakeGitRun({
        changedFiles: ['mobile/ios/Runner.xcodeproj/project.pbxproj'],
        diffText: cleanPbxDiff,
      }).run,
    });
    assert.equal(noExemptRes.ok, false);
    assert.equal(noExemptRes.results.find((r) => r.id === 'builtin:file-bloat').status, 'failed');

    // Direct runDiffHygiene also fails safe on bare '!' or negation-only arrays
    for (const unsafeIgnore of [['!'], ['!ios/keep.pbxproj']]) {
      const directRes = runDiffHygiene({
        projectRoot: noExemptDir,
        baseRef: 'origin/main',
        builtinsConfig: true,
        fileBloatIgnorePaths: unsafeIgnore,
        run: createFakeGitRun({
          changedFiles: ['mobile/ios/Runner.xcodeproj/project.pbxproj'],
          diffText: cleanPbxDiff,
        }).run,
      });
      assert.equal(directRes.ok, false, `Expected direct runDiffHygiene to stay fail-safe for ${JSON.stringify(unsafeIgnore)}`);
    }

    // Clean diff on exempted path passes all builtins (including file-bloat)
    const exemptCleanRes = runHooks({
      projectRoot: exemptDir,
      event: 'verify:tier1',
      run: createFakeGitRun({
        changedFiles: ['mobile/ios/Runner.xcodeproj/project.pbxproj'],
        diffText: cleanPbxDiff,
      }).run,
    });
    assert.equal(exemptCleanRes.ok, true);
    assert.equal(exemptCleanRes.results.find((r) => r.id === 'builtin:file-bloat').status, 'passed');

    // Negated path and unrelated production file STILL trigger builtin:file-bloat
    const negatedAndProdDiff = [
      'diff --git a/ios/keep.pbxproj b/ios/keep.pbxproj',
      '+++ b/ios/keep.pbxproj',
      '@@ -1,0 +1,1 @@',
      '+entry = 1;',
      'diff --git a/src/big.js b/src/big.js',
      '+++ b/src/big.js',
      '@@ -1,0 +1,1 @@',
      '+export const x = 1;',
    ].join('\n');
    const negatedRes = runHooks({
      projectRoot: exemptDir,
      event: 'verify:tier1',
      run: createFakeGitRun({
        changedFiles: ['ios/keep.pbxproj', 'src/big.js'],
        diffText: negatedAndProdDiff,
      }).run,
    });
    assert.equal(negatedRes.ok, false);
    const bloatFiles = negatedRes.results.find((r) => r.id === 'builtin:file-bloat').findings.map((f) => f.file).sort();
    assert.deepEqual(bloatFiles, ['ios/keep.pbxproj', 'src/big.js']);

    // Exempted path STILL triggers hardcoded-secrets, skipped-tests, and blind-suppressions
    const dirtyPbxDiff = [
      'diff --git a/mobile/ios/Runner.xcodeproj/project.pbxproj b/mobile/ios/Runner.xcodeproj/project.pbxproj',
      '+++ b/mobile/ios/Runner.xcodeproj/project.pbxproj',
      '@@ -1,0 +1,3 @@',
      `+KEY = "${fakeAwsKey}";`,
      `+${skippedCall}`,
      `+${blindSuppress}`,
    ].join('\n');
    const securityRes = runHooks({
      projectRoot: exemptDir,
      event: 'verify:tier1',
      run: createFakeGitRun({
        changedFiles: ['mobile/ios/Runner.xcodeproj/project.pbxproj'],
        diffText: dirtyPbxDiff,
      }).run,
    });
    assert.equal(securityRes.ok, false);
    assert.equal(securityRes.results.find((r) => r.id === 'builtin:file-bloat').status, 'passed');
    assert.equal(securityRes.results.find((r) => r.id === 'builtin:hardcoded-secrets').status, 'failed');
    assert.equal(securityRes.results.find((r) => r.id === 'builtin:skipped-tests').status, 'failed');
    assert.equal(securityRes.results.find((r) => r.id === 'builtin:blind-suppressions').status, 'failed');
  } finally {
    rmSync(noExemptDir, { recursive: true, force: true });
    rmSync(exemptDir, { recursive: true, force: true });
  }
});
