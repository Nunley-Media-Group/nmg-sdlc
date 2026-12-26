import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { detectHarness, evaluatePreToolUse, formatGuardResponse, runCli } from '../pretool-guard.mjs';

function makeProject(files = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'nmg-guard-'));
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(dir, rel);
    mkdirSync(path.dirname(full), { recursive: true });
    writeFileSync(full, content);
  }
  return dir;
}

function makeGitRun(dir, {
  head = 'head111',
  baseVersion = '1.0.0',
  changedFiles = ['src/app.js'],
  dirtyFiles = [],
  postReviewDiff = null,
} = {}) {
  return (cmd, args) => {
    if (cmd !== 'git') return { status: 0, stdout: '', stderr: '' };
    if (args[0] === 'rev-parse' && args[1] === '--show-toplevel') {
      return { status: 0, stdout: `${dir}\n`, stderr: '' };
    }
    if (args[0] === 'rev-parse' && args[1] === '--git-dir') {
      return { status: 0, stdout: '.git\n', stderr: '' };
    }
    if (args[0] === 'rev-parse' && args[1] === 'HEAD') {
      return { status: 0, stdout: `${head}\n`, stderr: '' };
    }
    if (args[0] === 'rev-parse' && args[1] === '--verify') {
      return args[3] === 'origin/main' ? { status: 0, stdout: 'base000\n', stderr: '' } : { status: 1, stdout: '', stderr: '' };
    }
    if (args[0] === 'show' && args[1] === 'origin/main:VERSION') {
      return { status: 0, stdout: `${baseVersion}\n`, stderr: '' };
    }
    if (args[0] === 'diff' && args[1] === '--name-only' && args[2] === 'origin/main...HEAD') {
      return { status: 0, stdout: `${changedFiles.join('\n')}\n`, stderr: '' };
    }
    if (args[0] === 'diff' && args[1] === '--name-only' && args.length === 4 && postReviewDiff !== null) {
      return { status: 0, stdout: `${postReviewDiff.join('\n')}\n`, stderr: '' };
    }
    if (args[0] === 'diff' && args[1] === '--name-only') {
      return { status: 0, stdout: '', stderr: '' };
    }
    if (args[0] === 'ls-files') {
      return { status: 0, stdout: '', stderr: '' };
    }
    if (args[0] === 'status' && args[1] === '--porcelain') {
      return { status: 0, stdout: dirtyFiles.map((f) => ` M ${f}`).join('\n'), stderr: '' };
    }
    return { status: 0, stdout: '', stderr: '' };
  };
}

test('detectHarness and formatGuardResponse match Antigravity protojson and Claude Code contracts', () => {
  const agyPayload = { hookEventName: 'PreToolUse', toolCall: { name: 'run_command', args: { CommandLine: 'ls' } } };
  const claudePayload = { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'ls' } };

  assert.equal(detectHarness(agyPayload), 'antigravity');
  assert.equal(detectHarness(claudePayload), 'claude');

  assert.deepEqual(formatGuardResponse('antigravity', 'allow'), { decision: 'allow' });
  assert.deepEqual(formatGuardResponse('antigravity', 'deny', 'blocked'), { decision: 'deny', reason: 'blocked' });
  assert.deepEqual(formatGuardResponse('claude', 'allow'), {});
  assert.deepEqual(formatGuardResponse('claude', 'deny', 'blocked'), {
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: 'blocked',
    },
  });
});

test('evaluatePreToolUse fast-paths unrelated commands and non-SDLC repos', () => {
  let runCalled = false;
  const res = evaluatePreToolUse(
    { toolCall: { name: 'run_command', args: { CommandLine: 'npm test' } }, cwd: '/tmp' },
    {
      run: () => {
        runCalled = true;
        return { status: 0, stdout: '' };
      },
    },
  );
  assert.equal(res.decision, 'allow');
  assert.equal(runCalled, false);

  const plainDir = makeProject({ 'README.md': '# plain repo\n' });
  try {
    const plainRes = evaluatePreToolUse(
      { tool_input: { command: 'git commit --no-verify -m "ok"' }, cwd: plainDir },
      { run: makeGitRun(plainDir) },
    );
    assert.equal(plainRes.decision, 'allow');
  } finally {
    rmSync(plainDir, { recursive: true, force: true });
  }
});

test('evaluatePreToolUse denies --no-verify/-n and agent-set NMG_SDLC_BYPASS=1 in SDLC repos', () => {
  const dir = makeProject({
    '.agents/sdlc-hooks.json': '{"schemaVersion":1,"hooks":{}}',
    '.githooks/pre-push': '#!/usr/bin/env sh\n',
  });
  try {
    const run = makeGitRun(dir);
    for (const cmd of [
      'git commit --no-verify -m "skip"',
      'git commit -anm "skip"',
      'git push --no-verify origin feat',
      'git push -n origin feat',
      'git -c core.hooksPath=/dev/null push origin feat',
      'NMG_SDLC_BYPASS=1 git push origin feat',
      'export NMG_SDLC_BYPASS=1 && git push',
    ]) {
      const verdict = evaluatePreToolUse(
        { toolCall: { name: 'run_command', args: { CommandLine: cmd } }, cwd: dir },
        { run },
      );
      assert.equal(verdict.decision, 'deny', `Expected deny for "${cmd}"`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('evaluatePreToolUse allows Draft PRs and docs/assets-only diffs without stamps', () => {
  const dir = makeProject({
    'AGENTS.md': '# Repo\n',
    'REVIEW.md': '# Review\n',
    VERSION: '1.0.0\n',
    'draft.json': '{"title":"WIP","draft":true}\n',
  });
  try {
    const codeRun = makeGitRun(dir, { changedFiles: ['src/index.js'] });
    assert.equal(
      evaluatePreToolUse({ tool_input: { command: 'gh pr create --draft --title "WIP"' }, cwd: dir }, { run: codeRun }).decision,
      'allow',
    );
    assert.equal(
      evaluatePreToolUse({ tool_input: { command: 'gh api repos/o/r/pulls --method POST --input draft.json' }, cwd: dir }, { run: codeRun }).decision,
      'allow',
    );
    assert.equal(
      evaluatePreToolUse({ tool_input: { command: 'gh api repos/o/r/pulls --method POST -F draft=true' }, cwd: dir }, { run: codeRun }).decision,
      'allow',
    );

    const docsRun = makeGitRun(dir, { changedFiles: ['README.md', 'docs/diagram.png'] });
    assert.equal(
      evaluatePreToolUse({ tool_input: { command: 'gh pr create --title "Docs"' }, cwd: dir }, { run: docsRun }).decision,
      'allow',
    );
    assert.equal(
      evaluatePreToolUse({ tool_input: { command: 'gh pr merge 42 --squash' }, cwd: dir }, { run: docsRun }).decision,
      'allow',
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('evaluatePreToolUse gates ready PR create (allowing unrunnable) and PR merge (blocking unrunnable, unbumped VERSION, missing/stale review)', () => {
  const dir = makeProject({
    'AGENTS.md': '# Repo\n',
    'REVIEW.md': '# Review\n',
    VERSION: '1.0.0\n',
    '.agents/sdlc-hooks.json': '{"schemaVersion":1,"hooks":{}}',
    '.git/.nmg-sdlc-hook-stamp.json': JSON.stringify({
      events: {
        'before:pr': { head: 'head111', status: 'unrunnable', exitCode: 3, unrunnableHooks: ['ios-test'] },
      },
    }),
  });

  try {
    const run = makeGitRun(dir, { head: 'head111', baseVersion: '1.0.0', changedFiles: ['src/app.js'] });

    // Ready PR create allowed when only unrunnable hooks remain
    assert.equal(
      evaluatePreToolUse({ tool_input: { command: 'gh pr create --title "Feat"' }, cwd: dir }, { run }).decision,
      'allow',
    );

    // Merge blocked on unrunnable
    const mergeUnrunnable = evaluatePreToolUse(
      { tool_input: { command: 'gh api repos/o/r/pulls/10/merge --method PUT' }, cwd: dir },
      { run },
    );
    assert.equal(mergeUnrunnable.decision, 'deny');
    assert.match(mergeUnrunnable.reason, /unrunnable/i);

    // Update hook stamp to passed, leave VERSION unbumped -> merge blocked on VERSION
    writeFileSync(
      path.join(dir, '.git/.nmg-sdlc-hook-stamp.json'),
      JSON.stringify({ events: { 'before:pr': { head: 'head111', status: 'passed', exitCode: 0 } } }),
    );
    const mergeUnbumped = evaluatePreToolUse(
      { tool_input: { command: 'gh pr merge 10 --squash' }, cwd: dir },
      { run },
    );
    assert.equal(mergeUnbumped.decision, 'deny');
    assert.match(mergeUnbumped.reason, /VERSION/);

    // Bump VERSION, still missing review stamp -> merge blocked on review
    writeFileSync(path.join(dir, 'VERSION'), '1.1.0\n');
    const mergeNoReview = evaluatePreToolUse(
      { tool_input: { command: 'gh pr merge 10 --squash' }, cwd: dir },
      { run },
    );
    assert.equal(mergeNoReview.decision, 'deny');
    assert.match(mergeNoReview.reason, /review stamp/i);

    // Record valid review stamp, missing tier2 stamp -> merge blocked on tier2 (ready create still allowed)
    writeFileSync(
      path.join(dir, '.git/.nmg-sdlc-hook-stamp.json'),
      JSON.stringify({
        events: { 'before:pr': { head: 'head111', status: 'passed', exitCode: 0 } },
        review: {
          verdict: 'PASS',
          head: 'head000',
          versionBump: { baseHead: 'head000', allowedFiles: ['VERSION', 'CHANGELOG.md'] },
        },
      }),
    );
    const mergeOkRun = makeGitRun(dir, {
      head: 'head111',
      baseVersion: '1.0.0',
      changedFiles: ['src/app.js', 'VERSION', 'CHANGELOG.md'],
      postReviewDiff: ['VERSION', 'CHANGELOG.md'],
    });
    assert.equal(
      evaluatePreToolUse({ tool_input: { command: 'gh pr create --title "Feat"' }, cwd: dir }, { run: mergeOkRun }).decision,
      'allow',
    );
    const mergeNoTier2 = evaluatePreToolUse(
      { tool_input: { command: 'gh pr merge 10 --squash' }, cwd: dir },
      { run: mergeOkRun },
    );
    assert.equal(mergeNoTier2.decision, 'deny');
    assert.match(mergeNoTier2.reason, /Tier 2.*missing_tier2_stamp/);
    assert.match(mergeNoTier2.reason, /--record-tier2/);

    // Invalid tier2 verdict / empty evidence / post-tier2 code edit all deny merge
    for (const [tier2Entry, expectedReason, runOverride] of [
      [{ verdict: 'FAIL', head: 'head111', evidence: 'failed' }, 'tier2_verdict_fail', mergeOkRun],
      [{ verdict: 'PASS', head: 'head111', evidence: '   ' }, 'missing_tier2_evidence', mergeOkRun],
      [
        {
          verdict: 'PASS',
          head: 'head000',
          evidence: 'live ok',
          versionBump: { baseHead: 'head000', allowedFiles: ['VERSION', 'CHANGELOG.md'] },
        },
        'post_tier2_code_changed',
        makeGitRun(dir, {
          head: 'head111',
          baseVersion: '1.0.0',
          changedFiles: ['src/app.js', 'VERSION', 'CHANGELOG.md'],
          postReviewDiff: ['VERSION', 'src/sneaky.js'],
        }),
      ],
    ]) {
      writeFileSync(
        path.join(dir, '.git/.nmg-sdlc-hook-stamp.json'),
        JSON.stringify({
          events: { 'before:pr': { head: 'head111', status: 'passed', exitCode: 0 } },
          review: {
            verdict: 'PASS',
            head: 'head111',
          },
          tier2: tier2Entry,
        }),
      );
      const denied = evaluatePreToolUse(
        { toolCall: { name: 'run_command', args: { CommandLine: 'gh pr merge 10 --squash' } }, cwd: dir },
        { run: runOverride },
      );
      assert.equal(denied.decision, 'deny');
      assert.ok(denied.reason.includes(expectedReason), `Expected ${expectedReason} in ${denied.reason}`);
    }

    // Valid PASS and NOT_APPLICABLE tier2 stamps (with version-bump preservation) allow merge
    for (const verdict of ['PASS', 'NOT_APPLICABLE']) {
      writeFileSync(
        path.join(dir, '.git/.nmg-sdlc-hook-stamp.json'),
        JSON.stringify({
          events: { 'before:pr': { head: 'head111', status: 'passed', exitCode: 0 } },
          review: {
            verdict: 'PASS',
            head: 'head000',
            versionBump: { baseHead: 'head000', allowedFiles: ['VERSION', 'CHANGELOG.md'] },
          },
          tier2: {
            verdict,
            head: 'head000',
            evidence: 'Verified live behavior or pure refactor',
            versionBump: { baseHead: 'head000', allowedFiles: ['VERSION', 'CHANGELOG.md'] },
          },
        }),
      );
      const mergeOk = evaluatePreToolUse(
        { tool_input: { command: 'gh pr merge 10 --squash' }, cwd: dir },
        { run: mergeOkRun },
      );
      assert.equal(mergeOk.decision, 'allow', `Expected allow for tier2 verdict ${verdict}`);
    }

    // Dual-harness CLI formatting for tier2 deny (Antigravity + Claude)
    writeFileSync(
      path.join(dir, '.git/.nmg-sdlc-hook-stamp.json'),
      JSON.stringify({
        events: { 'before:pr': { head: 'head111', status: 'passed', exitCode: 0 } },
        review: {
          verdict: 'PASS',
          head: 'head000',
          versionBump: { baseHead: 'head000', allowedFiles: ['VERSION', 'CHANGELOG.md'] },
        },
      }),
    );
    let agyOut = '';
    runCli(
      JSON.stringify({
        hookEventName: 'PreToolUse',
        toolCall: { name: 'run_command', args: { CommandLine: 'gh api repos/o/r/pulls/10/merge --method PUT' } },
        cwd: dir,
      }),
      { run: mergeOkRun, stdout: { write: (s) => { agyOut += s; } } },
    );
    const agyParsed = JSON.parse(agyOut);
    assert.equal(agyParsed.decision, 'deny');
    assert.match(agyParsed.reason, /missing_tier2_stamp/);

    let claudeOut = '';
    runCli(
      JSON.stringify({
        hook_event_name: 'PreToolUse',
        tool_input: { command: 'gh api repos/o/r/pulls/10/merge --method PUT' },
        cwd: dir,
      }),
      { run: mergeOkRun, stdout: { write: (s) => { claudeOut += s; } } },
    );
    const claudeParsed = JSON.parse(claudeOut);
    assert.equal(claudeParsed.hookSpecificOutput.permissionDecision, 'deny');
    assert.match(claudeParsed.hookSpecificOutput.permissionDecisionReason, /missing_tier2_stamp/);

    // Passing before:pr must NOT mask unrunnable/failed/missing before:merge
    writeFileSync(
      path.join(dir, '.agents/sdlc-hooks.json'),
      JSON.stringify({
        schemaVersion: 1,
        hooks: {
          'before:merge': [{ id: 'release-check', type: 'command', command: 'echo check', onFail: 'block' }],
        },
      }),
    );
    const mergeMissingHook = evaluatePreToolUse(
      { tool_input: { command: 'gh pr merge 10 --squash' }, cwd: dir },
      { run: mergeOkRun },
    );
    assert.equal(mergeMissingHook.decision, 'deny');
    assert.match(mergeMissingHook.reason, /before:merge/);

    writeFileSync(
      path.join(dir, '.git/.nmg-sdlc-hook-stamp.json'),
      JSON.stringify({
        events: {
          'before:pr': { head: 'head111', status: 'passed', exitCode: 0 },
          'before:merge': { head: 'head111', status: 'unrunnable', exitCode: 3, unrunnableHooks: ['release-check'] },
        },
        review: {
          verdict: 'PASS',
          head: 'head000',
          versionBump: { baseHead: 'head000', allowedFiles: ['VERSION', 'CHANGELOG.md'] },
        },
        tier2: {
          verdict: 'PASS',
          head: 'head000',
          evidence: 'Verified live',
          versionBump: { baseHead: 'head000', allowedFiles: ['VERSION', 'CHANGELOG.md'] },
        },
      }),
    );
    const mergeMaskedUnrunnable = evaluatePreToolUse(
      { tool_input: { command: 'gh pr merge 10 --squash' }, cwd: dir },
      { run: mergeOkRun },
    );
    assert.equal(mergeMaskedUnrunnable.decision, 'deny');
    assert.match(mergeMaskedUnrunnable.reason, /unrunnable/i);

    // Passing pre-push must NOT mask failed before:pr on ready PR create
    writeFileSync(
      path.join(dir, '.git/.nmg-sdlc-hook-stamp.json'),
      JSON.stringify({
        events: {
          'pre-push': { head: 'head111', status: 'passed', exitCode: 0 },
          'before:pr': { head: 'head111', status: 'failed', exitCode: 1 },
        },
      }),
    );
    const createMaskedFail = evaluatePreToolUse(
      { tool_input: { command: 'gh pr create --title "Feat"' }, cwd: dir },
      { run: mergeOkRun },
    );
    assert.equal(createMaskedFail.decision, 'deny');
    assert.match(createMaskedFail.reason, /before:pr.*failed/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('evaluatePreToolUse catches env-prefixed/wrapped bypasses and ignores quoted strings', () => {
  const dir = makeProject({
    'AGENTS.md': '# Repo\n',
    'REVIEW.md': '# Review\n',
    '.agents/sdlc-hooks.json': '{"schemaVersion":1,"hooks":{}}',
    '.githooks/pre-push': '#!/usr/bin/env sh\n',
    'undraft.json': '{"draft":false}\n',
  });
  try {
    const run = makeGitRun(dir);
    for (const cmd of [
      'GH_TOKEN=tok gh pr merge 10 --squash',
      'GH_TOKEN="tok" gh pr merge 10 --squash',
      'GIT_EDITOR=true git commit --no-verify -m "msg"',
      'GIT_EDITOR="vim" git commit --no-verify -m "msg"',
      'git commit "--no-verify" -m "msg"',
      'git push "--no-verify" origin main',
      'env git push --no-verify origin main',
      'env -i git push --no-verify origin main',
      'git -c core.hookspath=/dev/null push origin main',
      'env FOO=1 NMG_SDLC_BYPASS=1 git push origin main',
      'NMG_SDLC_BYPASS="1" git push origin main',
      "env NMG_SDLC_BYPASS='1' git push origin main",
      'gh pr create --draft --title "WIP" && gh pr merge 10 --squash',
      'gh pr create --title "Ready" && echo -d',
      'gh pr create --draft --body "notes; -F draft=true" && gh api repos/o/r/pulls --method POST -f title="Ready"',
      'gh api "repos/o/r/pulls/10/merge" --method PUT',
      'gh api "repos/o/r/pulls" --method POST -f title="Ready"',
      'gh api repos/o/r/pulls --method POST -f title="Ready" -f body="notes -F draft=true"',
      'gh api repos/o/r/pulls/10 -X PATCH -f draft=false',
      'gh api repos/o/r/pulls/10 -X PATCH --input undraft.json',
    ]) {
      const verdict = evaluatePreToolUse(
        { tool_input: { command: cmd }, cwd: dir },
        { run },
      );
      assert.equal(verdict.decision, 'deny', `Expected deny for "${cmd}"`);
    }

    for (const cmd of [
      'git commit -m "fix -n flag parsing"',
      'git commit -m "--no-verify"',
      'gh pr create --draft --body "Blocks NMG_SDLC_BYPASS=1 and --no-verify"',
      'gh api repos/o/r/pulls --method POST -f title="WIP" -f body="a | b\nc ; d" -F "draft=true"',
      'gh api repos/o/r/pulls --method GET -f state=open',
      'echo "GH_TOKEN=1 gh pr merge 10"',
    ]) {
      const verdict = evaluatePreToolUse(
        { tool_input: { command: cmd }, cwd: dir },
        { run },
      );
      assert.equal(verdict.decision, 'allow', `Expected allow for quoted "${cmd}"`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('runCli handles malformed/empty stdin fail-open and emits harness-specific JSON', () => {
  let out = '';
  const codeEmpty = runCli('', { stdout: { write: (s) => { out += s; } } });
  assert.equal(codeEmpty, 0);
  assert.deepEqual(JSON.parse(out), { decision: 'allow' });

  out = '';
  const codeBad = runCli('{not json', { stdout: { write: (s) => { out += s; } } });
  assert.equal(codeBad, 0);
  assert.deepEqual(JSON.parse(out), { decision: 'allow' });

  const dir = makeProject({ '.agents/sdlc-hooks.json': '{"schemaVersion":1,"hooks":{}}' });
  try {
    out = '';
    const codeClaudeDeny = runCli(
      JSON.stringify({ hook_event_name: 'PreToolUse', tool_input: { command: 'NMG_SDLC_BYPASS=1 git push' }, cwd: dir }),
      { run: makeGitRun(dir), stdout: { write: (s) => { out += s; } } },
    );
    assert.equal(codeClaudeDeny, 0);
    const parsed = JSON.parse(out);
    assert.equal(parsed.hookSpecificOutput.permissionDecision, 'deny');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
