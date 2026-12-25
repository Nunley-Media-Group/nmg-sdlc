import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { WorktreeCleanupError, cleanupWorktree, runCli } from '../cleanup-worktree.mjs';
import { parseWorktreePorcelain, resolveDefaultBranch } from '../lib/worktree-cleanup.mjs';

const PLUGIN_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const SHA_A = '1111111111111111111111111111111111111111';
const SHA_B = '2222222222222222222222222222222222222222';
const SHA_C = '3333333333333333333333333333333333333333';

function ok(stdout = '') {
  return { status: 0, stdout, stderr: '' };
}

function fail(stderr = '', status = 1) {
  return { status, stdout: '', stderr };
}

function createBuffers() {
  const out = [];
  const err = [];
  return {
    stdout: { write: (s) => out.push(s) },
    stderr: { write: (s) => err.push(s) },
    getOut: () => out.join(''),
    getErr: () => err.join(''),
  };
}

function makePorcelain({
  primary = '/repo',
  linked = '/wt-101',
  linkedHead = SHA_B,
  linkedBranch = 'refs/heads/feat/101',
  detached = false,
  locked = false,
  lockReason = null,
} = {}) {
  const lines = [
    `worktree ${primary}`,
    `HEAD ${SHA_A}`,
    'branch refs/heads/main',
    '',
    `worktree ${linked}`,
    `HEAD ${linkedHead}`,
  ];
  if (detached) {
    lines.push('detached');
  } else if (linkedBranch) {
    lines.push(`branch ${linkedBranch}`);
  }
  if (locked) {
    lines.push(lockReason ? `locked ${lockReason}` : 'locked');
  }
  return `${lines.join('\n')}\n`;
}

function makeFakeRun(overrides = {}) {
  const calls = [];
  const handler = (cmd, args, opts = {}) => {
    calls.push({ cmd, args, cwd: opts.cwd, timeout: opts.timeout });
    const key = `${cmd} ${args.join(' ')}`;
    if (typeof overrides.custom === 'function') {
      const customResult = overrides.custom(cmd, args, opts, calls);
      if (customResult !== undefined) return customResult;
    }
    if (key in overrides) {
      const value = overrides[key];
      return typeof value === 'function' ? value(cmd, args, opts) : value;
    }
    if (cmd === 'git' && args[0] === 'rev-parse' && args[1] === '--show-toplevel') {
      return ok(`${opts.cwd}\n`);
    }
    if (cmd === 'git' && args[0] === 'worktree' && args[1] === 'list') {
      return ok(overrides.porcelain ?? makePorcelain());
    }
    if (cmd === 'git' && args[0] === 'status' && args[1] === '--porcelain') {
      return ok(overrides.status ?? '');
    }
    if (cmd === 'git' && args[0] === 'symbolic-ref') {
      return ok('origin/main\n');
    }
    if (cmd === 'git' && args[0] === 'fetch') {
      return overrides.fetch ?? ok('');
    }
    if (cmd === 'git' && args[0] === 'merge-base' && args[1] === '--is-ancestor') {
      return overrides.isAncestor ?? ok('');
    }
    if (cmd === 'git' && args[0] === 'remote' && args[1] === 'get-url') {
      return overrides.remoteUrl ?? ok('https://github.com/acme/demo.git\n');
    }
    if (cmd === 'git' && args[0] === 'worktree' && args[1] === 'remove') {
      return overrides.worktreeRemove ?? ok('');
    }
    if (cmd === 'git' && args[0] === 'branch') {
      return overrides.branchDelete ?? ok('');
    }
    if (cmd === 'git' && args[0] === 'worktree' && args[1] === 'prune') {
      return overrides.worktreePrune ?? ok('');
    }
    if (cmd === 'gh' && args[0] === 'api') {
      return overrides.ghApi ?? fail('gh unavailable', 1);
    }
    throw new Error(`Unexpected command in mock: ${key} (cwd=${opts.cwd})`);
  };
  return { run: handler, calls };
}

const identityRealpath = (p) => p;

function gitReal(cwd, args) {
  const res = spawnSync('git', args, { cwd, encoding: 'utf8' });
  assert.equal(res.status, 0, `git ${args.join(' ')} failed: ${res.stderr}`);
  return res.stdout.trim();
}

function setupRealGitSandbox() {
  const base = mkdtempSync(path.join(tmpdir(), 'nmg-wt-cleanup-'));
  const bareDir = path.join(base, 'origin.git');
  const primaryDir = path.join(base, 'primary');
  gitReal(base, ['init', '--bare', '-b', 'main', bareDir]);
  gitReal(base, ['clone', bareDir, primaryDir]);
  gitReal(primaryDir, ['config', 'user.email', 'test@example.com']);
  gitReal(primaryDir, ['config', 'user.name', 'Test User']);
  writeFileSync(path.join(primaryDir, 'README.md'), '# Demo\n');
  gitReal(primaryDir, ['add', 'README.md']);
  gitReal(primaryDir, ['commit', '-m', 'init']);
  gitReal(primaryDir, ['push', '-u', 'origin', 'main']);
  gitReal(primaryDir, ['remote', 'set-head', 'origin', 'main']);
  return { base, bareDir, primaryDir };
}

test('parseWorktreePorcelain parses primary, linked branch, detached, locked, bare, and prunable entries', () => {
  const raw = [
    'worktree /repo',
    `HEAD ${SHA_A}`,
    'branch refs/heads/main',
    '',
    'worktree /wt-locked',
    `HEAD ${SHA_B}`,
    'branch refs/heads/feat/42',
    'locked awaiting review',
    '',
    'worktree /wt-detached',
    `HEAD ${SHA_C}`,
    'detached',
    'locked',
    'prunable gitdir file points to non-existent location',
    '',
    'worktree /bare.git',
    'bare',
    '',
  ].join('\n');

  const entries = parseWorktreePorcelain(raw);
  assert.equal(entries.length, 4);
  assert.deepEqual(entries[0], {
    path: '/repo',
    head: SHA_A,
    branchRef: 'refs/heads/main',
    branch: 'main',
    detached: false,
    bare: false,
    locked: false,
    lockReason: null,
    prunable: false,
  });
  assert.equal(entries[1].branch, 'feat/42');
  assert.equal(entries[1].locked, true);
  assert.equal(entries[1].lockReason, 'awaiting review');
  assert.equal(entries[2].detached, true);
  assert.equal(entries[2].locked, true);
  assert.equal(entries[2].lockReason, null);
  assert.equal(entries[2].prunable, true);
  assert.equal(entries[3].bare, true);
});

test('AC1: clean linked worktree merged via git ancestry is removed with -d and pruned', () => {
  const { run, calls } = makeFakeRun();
  const result = cleanupWorktree({
    worktreePath: '/wt-101',
    run,
    realpath: identityRealpath,
  });

  assert.equal(result.ok, true);
  assert.equal(result.status, 'cleaned');
  assert.equal(result.mergeProof, 'git_ancestry');
  assert.equal(result.branch, 'feat/101');
  assert.equal(result.branchDeleted, true);
  assert.equal(result.branchDeleteFlag, '-d');
  assert.equal(result.pruned, true);
  assert.equal(result.baseBranch, 'main');
  assert.deepEqual(result.warnings, []);

  const removeCall = calls.find((c) => c.cmd === 'git' && c.args[0] === 'worktree' && c.args[1] === 'remove');
  assert.deepEqual(removeCall.args, ['worktree', 'remove', '/wt-101']);
  assert.equal(removeCall.cwd, '/repo');
  const branchCall = calls.find((c) => c.cmd === 'git' && c.args[0] === 'branch');
  assert.deepEqual(branchCall.args, ['branch', '-d', 'feat/101']);
  assert.equal(branchCall.cwd, '/repo');
  const pruneCall = calls.find((c) => c.cmd === 'git' && c.args[0] === 'worktree' && c.args[1] === 'prune');
  assert.equal(pruneCall.cwd, '/repo');
  assert.equal(calls.some((c) => c.cmd === 'gh'), false);
  assert.equal(calls.every((c) => typeof c.timeout === 'number' && c.timeout > 0), true);
});

test('AC2 (with --pr): squash-merged PR verified via REST removes worktree and deletes branch with -D', () => {
  const { run, calls } = makeFakeRun({
    isAncestor: fail('', 1),
    ghApi: ok(
      JSON.stringify({
        number: 101,
        merged: true,
        merged_at: '2026-12-25T12:00:00Z',
        base: { ref: 'main' },
        head: { sha: SHA_B },
        html_url: 'https://github.com/acme/demo/pull/101',
      }),
    ),
  });

  const result = cleanupWorktree({
    worktreePath: '/wt-101',
    prNumber: 101,
    run,
    realpath: identityRealpath,
  });

  assert.equal(result.ok, true);
  assert.equal(result.status, 'cleaned');
  assert.equal(result.mergeProof, 'github_pr');
  assert.equal(result.prNumber, 101);
  assert.equal(result.branchDeleted, true);
  assert.equal(result.branchDeleteFlag, '-D');
  assert.equal(result.pruned, true);

  const ghCall = calls.find((c) => c.cmd === 'gh');
  assert.deepEqual(ghCall.args, ['api', '--method', 'GET', 'repos/acme/demo/pulls/101']);
  const branchCall = calls.find((c) => c.cmd === 'git' && c.args[0] === 'branch');
  assert.deepEqual(branchCall.args, ['branch', '-D', 'feat/101']);
});

test('AC2 (without --pr): resolves squash-merged PR by branch name via REST', () => {
  const { run, calls } = makeFakeRun({
    isAncestor: fail('', 1),
    ghApi: ok(
      JSON.stringify([
        {
          number: 202,
          merged_at: '2026-12-25T12:30:00Z',
          base: { ref: 'main' },
          head: { sha: SHA_B },
          html_url: 'https://github.com/acme/demo/pull/202',
        },
      ]),
    ),
  });

  const result = cleanupWorktree({
    worktreePath: '/wt-101',
    run,
    realpath: identityRealpath,
  });

  assert.equal(result.ok, true);
  assert.equal(result.status, 'cleaned');
  assert.equal(result.mergeProof, 'github_pr');
  assert.equal(result.prNumber, 202);
  assert.equal(result.branchDeleteFlag, '-D');

  const ghCall = calls.find((c) => c.cmd === 'gh');
  assert.ok(ghCall.args.includes('repos/acme/demo/pulls'));
  assert.ok(ghCall.args.includes('head=acme:feat/101'));
  assert.ok(ghCall.args.includes('base=main'));
});

test('AC3: unmerged branch fails safe without removing worktree or branch', () => {
  const { run, calls } = makeFakeRun({
    isAncestor: fail('', 1),
    ghApi: ok(JSON.stringify([])),
  });

  const result = cleanupWorktree({
    worktreePath: '/wt-101',
    run,
    realpath: identityRealpath,
  });

  assert.equal(result.ok, true);
  assert.equal(result.status, 'skipped');
  assert.equal(result.reasonCode, 'not_merged');
  assert.match(result.manualCommand, /git -C "\/repo" worktree remove "\/wt-101"/);
  assert.equal(calls.some((c) => c.args[0] === 'worktree' && c.args[1] === 'remove'), false);
  assert.equal(calls.some((c) => c.args[0] === 'branch'), false);
});

test('AC3: post-merge local commits (head.sha mismatch) and wrong base branch fail safe', () => {
  const mismatchRun = makeFakeRun({
    isAncestor: fail('', 1),
    ghApi: ok(
      JSON.stringify([
        {
          number: 303,
          merged_at: '2026-12-25T12:00:00Z',
          base: { ref: 'main' },
          head: { sha: SHA_C },
        },
      ]),
    ),
  });
  const mismatchResult = cleanupWorktree({
    worktreePath: '/wt-101',
    run: mismatchRun.run,
    realpath: identityRealpath,
  });
  assert.equal(mismatchResult.status, 'skipped');
  assert.equal(mismatchResult.reasonCode, 'not_merged');
  assert.match(mismatchResult.detail, /does not match merged PR #303 head/);

  const wrongBaseRun = makeFakeRun({
    isAncestor: fail('', 1),
    ghApi: ok(
      JSON.stringify({
        number: 304,
        merged: true,
        merged_at: '2026-12-25T12:00:00Z',
        base: { ref: 'develop' },
        head: { sha: SHA_B },
      }),
    ),
  });
  const wrongBaseResult = cleanupWorktree({
    worktreePath: '/wt-101',
    prNumber: 304,
    run: wrongBaseRun.run,
    realpath: identityRealpath,
  });
  assert.equal(wrongBaseResult.status, 'skipped');
  assert.equal(wrongBaseResult.reasonCode, 'not_merged');
  assert.match(wrongBaseResult.detail, /develop/);
});

test('AC4: dirty or locked worktree fails safe without force removal', () => {
  const dirty = makeFakeRun({
    status: ' M src/app.js\n?? notes.txt\nA  staged.js\nR  old.js -> new.js\n',
  });
  const dirtyResult = cleanupWorktree({
    worktreePath: '/wt-101',
    run: dirty.run,
    realpath: identityRealpath,
  });
  assert.equal(dirtyResult.ok, true);
  assert.equal(dirtyResult.status, 'skipped');
  assert.equal(dirtyResult.reasonCode, 'dirty_worktree');
  assert.deepEqual(dirtyResult.dirtyFiles, ['src/app.js', 'notes.txt', 'staged.js', 'new.js']);
  assert.match(dirtyResult.manualCommand, /worktree remove/);
  assert.equal(dirty.calls.some((c) => c.args[1] === 'remove'), false);

  const locked = makeFakeRun({
    porcelain: makePorcelain({ locked: true, lockReason: 'external disk' }),
  });
  const lockedResult = cleanupWorktree({
    worktreePath: '/wt-101',
    run: locked.run,
    realpath: identityRealpath,
  });
  assert.equal(lockedResult.ok, true);
  assert.equal(lockedResult.status, 'skipped');
  assert.equal(lockedResult.reasonCode, 'worktree_locked');
  assert.equal(lockedResult.lockReason, 'external disk');
  assert.equal(locked.calls.some((c) => c.args[1] === 'remove'), false);
});

test('AC5: primary repository checkout is never removed', () => {
  const { run, calls } = makeFakeRun();
  const result = cleanupWorktree({
    worktreePath: '/repo',
    run,
    realpath: identityRealpath,
  });
  assert.equal(result.ok, true);
  assert.equal(result.status, 'skipped');
  assert.equal(result.reasonCode, 'primary_worktree');
  assert.equal(calls.some((c) => c.args[1] === 'remove'), false);
  assert.equal(calls.some((c) => c.args[0] === 'branch'), false);
});

test('AC6: detached HEAD, offline REST fallback, and fetch warning resilience', () => {
  // Detached HEAD merged by ancestry -> removes worktree, skips branch deletion
  const detachedMerged = makeFakeRun({
    porcelain: makePorcelain({ detached: true, linkedBranch: null }),
  });
  const detachedRes = cleanupWorktree({
    worktreePath: '/wt-101',
    run: detachedMerged.run,
    realpath: identityRealpath,
  });
  assert.equal(detachedRes.status, 'cleaned');
  assert.equal(detachedRes.branchDeleted, false);
  assert.equal(detachedMerged.calls.some((c) => c.args[0] === 'branch'), false);

  // Detached HEAD not ancestor without --pr -> skipped not_merged
  const detachedUnmerged = makeFakeRun({
    porcelain: makePorcelain({ detached: true, linkedBranch: null }),
    isAncestor: fail('', 1),
  });
  const detachedUnmergedRes = cleanupWorktree({
    worktreePath: '/wt-101',
    run: detachedUnmerged.run,
    realpath: identityRealpath,
  });
  assert.equal(detachedUnmergedRes.status, 'skipped');
  assert.equal(detachedUnmergedRes.reasonCode, 'not_merged');

  // Offline/timeout gh when ancestry is false -> merge_verification_unavailable
  const offline = makeFakeRun({
    isAncestor: fail('', 1),
    ghApi: { status: null, stdout: '', stderr: '', error: { code: 'ETIMEDOUT', message: 'timed out' } },
  });
  const offlineRes = cleanupWorktree({
    worktreePath: '/wt-101',
    run: offline.run,
    realpath: identityRealpath,
  });
  assert.equal(offlineRes.ok, true);
  assert.equal(offlineRes.status, 'skipped');
  assert.equal(offlineRes.reasonCode, 'merge_verification_unavailable');
  assert.match(offlineRes.detail, /timed out/i);

  // Non-GitHub remote when ancestry is false -> merge_verification_unavailable
  const nonGh = makeFakeRun({
    isAncestor: fail('', 1),
    remoteUrl: ok('https://gitlab.example.com/team/repo.git\n'),
  });
  const nonGhRes = cleanupWorktree({
    worktreePath: '/wt-101',
    run: nonGh.run,
    realpath: identityRealpath,
  });
  assert.equal(nonGhRes.status, 'skipped');
  assert.equal(nonGhRes.reasonCode, 'merge_verification_unavailable');

  // Fetch fails offline but local origin/main proves ancestry -> cleans with warning
  const fetchWarn = makeFakeRun({
    fetch: fail('Could not resolve host: github.com', 128),
  });
  const fetchWarnRes = cleanupWorktree({
    worktreePath: '/wt-101',
    run: fetchWarn.run,
    realpath: identityRealpath,
  });
  assert.equal(fetchWarnRes.status, 'cleaned');
  assert.equal(fetchWarnRes.warnings.length, 1);
  assert.match(fetchWarnRes.warnings[0], /Fetch of origin\/main failed/);
});

test('dry-run, main-branch guard, remove failure, and branch delete warning paths', () => {
  // Never delete baseBranch even if checked out in linked worktree
  const mainInWt = makeFakeRun({
    porcelain: makePorcelain({ linkedBranch: 'refs/heads/main' }),
  });
  const mainInWtRes = cleanupWorktree({
    worktreePath: '/wt-101',
    run: mainInWt.run,
    realpath: identityRealpath,
  });
  assert.equal(mainInWtRes.status, 'cleaned');
  assert.equal(mainInWtRes.branchDeleted, false);
  assert.equal(mainInWt.calls.some((c) => c.args[0] === 'branch'), false);

  // dry-run performs zero mutations
  const dry = makeFakeRun();
  const dryRes = cleanupWorktree({
    worktreePath: '/wt-101',
    dryRun: true,
    run: dry.run,
    realpath: identityRealpath,
  });
  assert.equal(dryRes.status, 'dry_run');
  assert.equal(dryRes.wouldDeleteBranch, true);
  assert.equal(dryRes.branchDeleteFlag, '-d');
  assert.equal(dry.calls.some((c) => c.args[1] === 'remove'), false);
  assert.equal(dry.calls.some((c) => c.args[0] === 'branch'), false);

  // worktree remove failure returns ok: false and CLI exits 1
  const io = createBuffers();
  const rmFail = makeFakeRun({ worktreeRemove: fail('permission denied', 128) });
  const exitCode = runCli(['--worktree', '/wt-101'], {
    run: rmFail.run,
    realpath: identityRealpath,
    stdout: io.stdout,
    stderr: io.stderr,
  });
  assert.equal(exitCode, 1);
  const parsed = JSON.parse(io.getOut());
  assert.equal(parsed.ok, false);
  assert.equal(parsed.reasonCode, 'worktree_remove_failed');

  // branch delete failure records warning and still prunes
  const brFail = makeFakeRun({ branchDelete: fail('cannot delete branch', 1) });
  const brFailRes = cleanupWorktree({
    worktreePath: '/wt-101',
    run: brFail.run,
    realpath: identityRealpath,
  });
  assert.equal(brFailRes.ok, true);
  assert.equal(brFailRes.status, 'cleaned');
  assert.equal(brFailRes.branchDeleted, false);
  assert.equal(brFailRes.pruned, true);
  assert.equal(brFailRes.warnings.length, 1);
});

test('resolveDefaultBranch falls back from origin/HEAD to main and master and respects explicit override', () => {
  const withOverride = resolveDefaultBranch('/repo', {
    preferredBase: 'origin/release',
    run: () => {
      throw new Error('should not call git');
    },
  });
  assert.deepEqual(withOverride, { baseBranch: 'release', remoteRef: 'refs/remotes/origin/release' });

  const withMaster = resolveDefaultBranch('/repo', {
    run: (_cmd, args) => {
      if (args[0] === 'symbolic-ref') return fail('', 1);
      if (args[3] === 'refs/remotes/origin/main') return fail('', 1);
      if (args[3] === 'refs/remotes/origin/master') return ok(`${SHA_A}\n`);
      return fail('', 1);
    },
  });
  assert.deepEqual(withMaster, { baseBranch: 'master', remoteRef: 'refs/remotes/origin/master' });
});

test('error, fallback, and CLI exit-0 branch coverage', () => {
  // --pr mode: unmerged PR (merged_at null)
  const unmergedPr = makeFakeRun({
    isAncestor: fail('', 1),
    ghApi: ok(JSON.stringify({ number: 77, merged_at: null, base: { ref: 'main' }, head: { sha: SHA_B } })),
  });
  const unmergedPrRes = cleanupWorktree({ worktreePath: '/wt-101', prNumber: 77, run: unmergedPr.run, realpath: identityRealpath });
  assert.equal(unmergedPrRes.status, 'skipped');
  assert.equal(unmergedPrRes.reasonCode, 'not_merged');
  assert.match(unmergedPrRes.detail, /PR #77 is not merged/);

  // --pr mode: head.sha mismatch
  const mismatchPr = makeFakeRun({
    isAncestor: fail('', 1),
    ghApi: ok(JSON.stringify({ number: 78, merged_at: '2026-12-25T12:00:00Z', base: { ref: 'main' }, head: { sha: SHA_C } })),
  });
  const mismatchPrRes = cleanupWorktree({ worktreePath: '/wt-101', prNumber: 78, run: mismatchPr.run, realpath: identityRealpath });
  assert.equal(mismatchPrRes.status, 'skipped');
  assert.equal(mismatchPrRes.reasonCode, 'not_merged');
  assert.match(mismatchPrRes.detail, /does not match merged PR #78 head/);

  // Branch lookup: non-array pulls response -> merge_verification_unavailable
  const nonArrayPulls = makeFakeRun({
    isAncestor: fail('', 1),
    ghApi: ok(JSON.stringify({ message: 'unexpected object' })),
  });
  const nonArrayRes = cleanupWorktree({ worktreePath: '/wt-101', run: nonArrayPulls.run, realpath: identityRealpath });
  assert.equal(nonArrayRes.status, 'skipped');
  assert.equal(nonArrayRes.reasonCode, 'merge_verification_unavailable');
  assert.match(nonArrayRes.detail, /non-array/);

  // git worktree list failure and empty output throw WorktreeCleanupError
  const listFail = makeFakeRun({ custom: (_cmd, args) => (args[0] === 'worktree' && args[1] === 'list' ? fail('not a git repo', 128) : undefined) });
  assert.throws(
    () => cleanupWorktree({ worktreePath: '/wt-101', run: listFail.run, realpath: identityRealpath }),
    (err) => err instanceof WorktreeCleanupError && err.reasonCode === 'git_worktree_list_failed',
  );
  const listEmpty = makeFakeRun({ porcelain: '' });
  assert.throws(
    () => cleanupWorktree({ worktreePath: '/wt-101', run: listEmpty.run, realpath: identityRealpath }),
    (err) => err instanceof WorktreeCleanupError && err.reasonCode === 'git_worktree_list_failed',
  );

  // worktree_not_found
  const notFound = cleanupWorktree({ worktreePath: '/wt-missing', run: makeFakeRun().run, realpath: identityRealpath });
  assert.equal(notFound.status, 'skipped');
  assert.equal(notFound.reasonCode, 'worktree_not_found');

  // git_status_failed
  const statusFail = makeFakeRun({ status: '', custom: (_cmd, args) => (args[0] === 'status' ? fail('stat error', 128) : undefined) });
  const statusFailRes = cleanupWorktree({ worktreePath: '/wt-101', run: statusFail.run, realpath: identityRealpath });
  assert.equal(statusFailRes.status, 'skipped');
  assert.equal(statusFailRes.reasonCode, 'git_status_failed');

  // Dirty linked worktree on `main` without --base does not suggest deleting `main`
  const dirtyMain = makeFakeRun({
    porcelain: makePorcelain({ linkedBranch: 'refs/heads/main' }),
    status: ' M file.txt\n',
  });
  const dirtyMainRes = cleanupWorktree({ worktreePath: '/wt-101', run: dirtyMain.run, realpath: identityRealpath });
  assert.equal(dirtyMainRes.reasonCode, 'dirty_worktree');
  assert.doesNotMatch(dirtyMainRes.manualCommand, /branch -d/);

  // Missing HEAD in porcelain falls back to `git rev-parse HEAD`
  const noHeadPorcelain = 'worktree /repo\nHEAD ' + SHA_A + '\nbranch refs/heads/main\n\nworktree /wt-101\nbranch refs/heads/feat/101\n';
  const headFallback = makeFakeRun({
    porcelain: noHeadPorcelain,
    custom: (_cmd, args) => (args[0] === 'rev-parse' && args[1] === 'HEAD' ? ok(`${SHA_B}\n`) : undefined),
  });
  const headFallbackRes = cleanupWorktree({ worktreePath: '/wt-101', run: headFallback.run, realpath: identityRealpath });
  assert.equal(headFallbackRes.status, 'cleaned');

  // Missing HEAD fallback failure -> missing_head skip
  const headMissing = makeFakeRun({
    porcelain: noHeadPorcelain,
    custom: (_cmd, args) => (args[0] === 'rev-parse' && args[1] === 'HEAD' ? fail('no HEAD', 128) : undefined),
  });
  const headMissingRes = cleanupWorktree({ worktreePath: '/wt-101', run: headMissing.run, realpath: identityRealpath });
  assert.equal(headMissingRes.status, 'skipped');
  assert.equal(headMissingRes.reasonCode, 'missing_head');

  // default_branch_not_found
  const noDefaultBranch = makeFakeRun({
    custom: (_cmd, args) => {
      if (args[0] === 'symbolic-ref') return fail('', 1);
      if (args[0] === 'rev-parse' && args[1] === '--verify') return fail('', 1);
      return undefined;
    },
  });
  const noDefaultRes = cleanupWorktree({ worktreePath: '/wt-101', run: noDefaultBranch.run, realpath: identityRealpath });
  assert.equal(noDefaultRes.status, 'skipped');
  assert.equal(noDefaultRes.reasonCode, 'default_branch_not_found');

  // git worktree prune failure records warning
  const pruneFail = makeFakeRun({ worktreePrune: fail('prune denied', 1) });
  const pruneFailRes = cleanupWorktree({ worktreePath: '/wt-101', run: pruneFail.run, realpath: identityRealpath });
  assert.equal(pruneFailRes.ok, true);
  assert.equal(pruneFailRes.status, 'cleaned');
  assert.equal(pruneFailRes.pruned, false);
  assert.match(pruneFailRes.warnings[0], /git worktree prune failed/);

  // runCli exits 0 for cleaned and skipped outcomes
  const cleanIo = createBuffers();
  assert.equal(runCli(['--worktree', '/wt-101'], { run: makeFakeRun().run, realpath: identityRealpath, stdout: cleanIo.stdout, stderr: cleanIo.stderr }), 0);
  assert.equal(JSON.parse(cleanIo.getOut()).status, 'cleaned');

  const skipIo = createBuffers();
  assert.equal(runCli(['--worktree', '/repo'], { run: makeFakeRun().run, realpath: identityRealpath, stdout: skipIo.stdout, stderr: skipIo.stderr }), 0);
  assert.equal(JSON.parse(skipIo.getOut()).reasonCode, 'primary_worktree');
});

test('CLI argument validation and help output', () => {
  const helpIo = createBuffers();
  assert.equal(runCli(['--help'], { stdout: helpIo.stdout, stderr: helpIo.stderr }), 0);
  assert.match(helpIo.getOut(), /cleanup-worktree\.mjs/);

  const badPrIo = createBuffers();
  assert.equal(runCli(['--pr', 'abc'], { stdout: badPrIo.stdout, stderr: badPrIo.stderr }), 2);
  assert.equal(JSON.parse(badPrIo.getOut()).reasonCode, 'invalid_pr_number');

  const zeroPrIo = createBuffers();
  assert.equal(runCli(['--pr', '0'], { stdout: zeroPrIo.stdout, stderr: zeroPrIo.stderr }), 2);
  assert.equal(JSON.parse(zeroPrIo.getOut()).reasonCode, 'invalid_pr_number');

  const unknownIo = createBuffers();
  assert.equal(runCli(['--bogus'], { stdout: unknownIo.stdout, stderr: unknownIo.stderr }), 2);
  assert.match(unknownIo.getErr(), /Argument error/);

  assert.throws(
    () => cleanupWorktree({ worktreePath: '/wt-101', prNumber: -1, run: makeFakeRun().run }),
    WorktreeCleanupError,
  );
});

test('AC7: sdlc-deliver docs wire after:merge before cleanup and primary-root handoff', () => {
  const skillText = readFileSync(path.join(PLUGIN_ROOT, 'skills', 'sdlc-deliver', 'SKILL.md'), 'utf8');
  const afterMergeIdx = skillText.indexOf('Run `after:merge` hooks');
  const cleanupIdx = skillText.indexOf('scripts/cleanup-worktree.mjs');
  assert.ok(afterMergeIdx > -1, 'SKILL.md must mention after:merge hooks');
  assert.ok(cleanupIdx > afterMergeIdx, 'SKILL.md must invoke cleanup-worktree.mjs after after:merge hooks');
  assert.match(skillText, /primary repository root/i);
  assert.match(skillText, /never force-delete/i);

  const adaptersText = readFileSync(
    path.join(PLUGIN_ROOT, 'skills', 'sdlc-deliver', 'references', 'harness-adapters.md'),
    'utf8',
  );
  assert.match(adaptersText, /cleanup-worktree\.mjs/);
  assert.match(adaptersText, /cd <primary-repo-root>/);
});

test('integration: real local git bare remote + linked worktree merge-commit, squash-merge, dirty, locked, and primary', () => {
  const { base, primaryDir } = setupRealGitSandbox();
  try {
    // 1. Merge-commit ancestry cleanup
    const mergedWt = path.join(base, 'wt-merged');
    gitReal(primaryDir, ['worktree', 'add', '-b', 'feat/merged', mergedWt]);
    writeFileSync(path.join(mergedWt, 'merged.txt'), 'done\n');
    gitReal(mergedWt, ['add', 'merged.txt']);
    gitReal(mergedWt, ['commit', '-m', 'feat: merged']);
    gitReal(primaryDir, ['merge', '--no-ff', 'feat/merged', '-m', 'merge feat/merged']);
    gitReal(primaryDir, ['push', 'origin', 'main']);

    const mergedRes = cleanupWorktree({ worktreePath: mergedWt, projectRoot: primaryDir });
    assert.equal(mergedRes.ok, true);
    assert.equal(mergedRes.status, 'cleaned');
    assert.equal(mergedRes.mergeProof, 'git_ancestry');
    assert.equal(mergedRes.branchDeleted, true);
    assert.equal(existsSync(mergedWt), false);
    assert.equal(spawnSync('git', ['show-ref', '--verify', 'refs/heads/feat/merged'], { cwd: primaryDir }).status === 0, false);

    // 2. Squash-merge verified via stubbed gh REST call
    const squashWt = path.join(base, 'wt-squash');
    gitReal(primaryDir, ['worktree', 'add', '-b', 'feat/squash', squashWt]);
    writeFileSync(path.join(squashWt, 'squash.txt'), 'squashed\n');
    gitReal(squashWt, ['add', 'squash.txt']);
    gitReal(squashWt, ['commit', '-m', 'feat: squash']);
    const squashHead = gitReal(squashWt, ['rev-parse', 'HEAD']);
    gitReal(primaryDir, ['remote', 'set-url', 'origin', 'https://github.com/acme/demo.git']);
    const wrappedRun = (cmd, args, opts) => {
      if (cmd === 'git' && args[0] === 'fetch') return ok('');
      if (cmd === 'gh' && args[0] === 'api') {
        return ok(
          JSON.stringify({
            number: 55,
            merged: true,
            merged_at: '2026-12-25T15:00:00Z',
            base: { ref: 'main' },
            head: { sha: squashHead },
          }),
        );
      }
      return spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, ...opts });
    };

    const squashRes = cleanupWorktree({
      worktreePath: squashWt,
      projectRoot: primaryDir,
      prNumber: 55,
      run: wrappedRun,
    });
    assert.equal(squashRes.ok, true);
    assert.equal(squashRes.status, 'cleaned');
    assert.equal(squashRes.mergeProof, 'github_pr');
    assert.equal(squashRes.branchDeleted, true);
    assert.equal(squashRes.branchDeleteFlag, '-D');
    assert.equal(existsSync(squashWt), false);

    // Restore local bare remote URL for remaining checks
    gitReal(primaryDir, ['remote', 'set-url', 'origin', path.join(base, 'origin.git')]);

    // 3. Dirty linked worktree is preserved
    const dirtyWt = path.join(base, 'wt-dirty');
    gitReal(primaryDir, ['worktree', 'add', '-b', 'feat/dirty', dirtyWt]);
    writeFileSync(path.join(dirtyWt, 'untracked.tmp'), 'keep me\n');
    const dirtyRes = cleanupWorktree({ worktreePath: dirtyWt, projectRoot: primaryDir });
    assert.equal(dirtyRes.status, 'skipped');
    assert.equal(dirtyRes.reasonCode, 'dirty_worktree');
    assert.ok(dirtyRes.dirtyFiles.includes('untracked.tmp'));
    assert.equal(existsSync(dirtyWt), true);

    // 4. Locked linked worktree is preserved
    const lockedWt = path.join(base, 'wt-locked');
    gitReal(primaryDir, ['worktree', 'add', '-b', 'feat/locked', lockedWt]);
    gitReal(primaryDir, ['worktree', 'lock', '--reason', 'active build', lockedWt]);
    const lockedRes = cleanupWorktree({ worktreePath: lockedWt, projectRoot: primaryDir });
    assert.equal(lockedRes.status, 'skipped');
    assert.equal(lockedRes.reasonCode, 'worktree_locked');
    assert.equal(lockedRes.lockReason, 'active build');
    assert.equal(existsSync(lockedWt), true);

    // 5. Primary checkout is never removed
    const primaryRes = cleanupWorktree({ worktreePath: primaryDir });
    assert.equal(primaryRes.status, 'skipped');
    assert.equal(primaryRes.reasonCode, 'primary_worktree');
    assert.equal(existsSync(primaryDir), true);

    // Verify nested subdir inside primary resolves as primary_worktree
    const subDir = path.join(primaryDir, 'nested', 'dir');
    mkdirSync(subDir, { recursive: true });
    const nestedRes = cleanupWorktree({ worktreePath: subDir });
    assert.equal(nestedRes.status, 'skipped');
    assert.equal(nestedRes.reasonCode, 'primary_worktree');
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});
