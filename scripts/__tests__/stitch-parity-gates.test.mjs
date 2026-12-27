import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  isVisualParityRequired,
  loadDesignParityConfig,
  loadHooksConfig,
  resolveSafeArtifactPath,
  validateVisualParityReports,
} from '../lib/hooks-core.mjs';
import { validateVisualParityThresholds } from '../lib/visual-parity-gate.mjs';
import { evaluatePreToolUse } from '../pretool-guard.mjs';
import { recordTier2Stamp, runCli, runHooks } from '../run-hooks.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

function makeProject(files = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'nmg-vp-gates-'));
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(dir, rel);
    mkdirSync(path.dirname(full), { recursive: true });
    writeFileSync(full, content);
  }
  return dir;
}

function makeStream() {
  let buf = '';
  return {
    write(chunk) {
      buf += String(chunk);
    },
    toString() {
      return buf;
    },
  };
}

function makeGitRun(
  dir,
  {
    head = 'head111',
    baseRef = 'origin/main',
    baseSha = 'base000',
    baseVersion = '1.0.0',
    changedFiles = ['mobile/lib/screen.dart'],
    dirtyFiles = [],
    untrackedFiles = [],
    commandRunner = null,
  } = {},
) {
  const calls = [];
  const run = (cmd, args, opts = {}) => {
    calls.push({ cmd, args, opts });
    if (cmd === 'git') {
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
        return args[3] === baseRef ? { status: 0, stdout: `${baseSha}\n`, stderr: '' } : { status: 1, stdout: '', stderr: '' };
      }
      if (args[0] === 'merge-base') {
        return { status: 0, stdout: `${baseSha}\n`, stderr: '' };
      }
      if (args[0] === 'show' && args[1] === `${baseRef}:VERSION`) {
        return { status: 0, stdout: `${baseVersion}\n`, stderr: '' };
      }
      if (args[0] === 'diff' && args[1] === '--name-only' && args[2] === `${baseRef}...HEAD`) {
        return { status: 0, stdout: `${changedFiles.join('\n')}\n`, stderr: '' };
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
    if (commandRunner) return commandRunner(cmd, args, opts);
    return { status: 0, stdout: '{"ok":true,"violations":[]}\n', stderr: '' };
  };
  return { run, calls };
}

test('loadHooksConfig validates requireVisualParity and visualParityRequiredPaths strictly', () => {
  const defaultDir = makeProject({ '.agents/sdlc-hooks.json': JSON.stringify({ hooks: {} }) });
  const validDir = makeProject({
    '.agents/sdlc-hooks.json': JSON.stringify({
      requireVisualParity: true,
      visualParityRequiredPaths: ['mobile/lib/**', '!mobile/lib/generated/**'],
      hooks: {},
    }),
  });
  const badBoolDir = makeProject({
    '.agents/sdlc-hooks.json': JSON.stringify({ requireVisualParity: 'yes', hooks: {} }),
  });
  const badPathsTypeDir = makeProject({
    '.agents/sdlc-hooks.json': JSON.stringify({ visualParityRequiredPaths: 'mobile/**', hooks: {} }),
  });
  const badPathsEntryDir = makeProject({
    '.agents/sdlc-hooks.json': JSON.stringify({ visualParityRequiredPaths: ['mobile/**', '   '], hooks: {} }),
  });

  try {
    const def = loadHooksConfig(defaultDir);
    assert.equal(def.requireVisualParity, false);
    assert.deepEqual(def.visualParityRequiredPaths, []);

    const valid = loadHooksConfig(validDir);
    assert.equal(valid.requireVisualParity, true);
    assert.deepEqual(valid.visualParityRequiredPaths, ['mobile/lib/**', '!mobile/lib/generated/**']);

    for (const dir of [badBoolDir, badPathsTypeDir, badPathsEntryDir]) {
      assert.throws(() => loadHooksConfig(dir), (err) => err.reasonCode === 'invalid_hooks_config');
    }
  } finally {
    for (const dir of [defaultDir, validDir, badBoolDir, badPathsTypeDir, badPathsEntryDir]) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

test('loadDesignParityConfig returns null when absent, parses object, and throws on invalid JSON or non-object', () => {
  const absentDir = makeProject({});
  const validDir = makeProject({ '.stitch/design-parity.json': JSON.stringify({ enforce: true, designMd: 'DESIGN.md' }) });
  const badJsonDir = makeProject({ '.stitch/design-parity.json': '{not json' });
  const arrayDir = makeProject({ '.stitch/design-parity.json': '[]' });

  try {
    assert.equal(loadDesignParityConfig(absentDir), null);
    assert.deepEqual(loadDesignParityConfig(validDir), { enforce: true, designMd: 'DESIGN.md' });
    assert.throws(() => loadDesignParityConfig(badJsonDir), (err) => err.reasonCode === 'invalid_design_parity_config');
    assert.throws(() => loadDesignParityConfig(arrayDir), (err) => err.reasonCode === 'invalid_design_parity_config');
  } finally {
    for (const dir of [absentDir, validDir, badJsonDir, arrayDir]) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

test('isVisualParityRequired honors docsOnly, requireVisualParity, and path globs with negation', () => {
  assert.equal(isVisualParityRequired(null, ['mobile/lib/a.dart'], false), false);
  assert.equal(
    isVisualParityRequired({ requireVisualParity: false, visualParityRequiredPaths: [] }, ['mobile/lib/a.dart'], false),
    false,
  );
  assert.equal(isVisualParityRequired({ requireVisualParity: true }, ['mobile/lib/a.dart'], false), true);
  assert.equal(isVisualParityRequired({ requireVisualParity: true }, ['README.md'], true), false);

  const pathCfg = { requireVisualParity: false, visualParityRequiredPaths: ['mobile/lib/**', '!mobile/lib/**/*.g.dart'] };
  assert.equal(isVisualParityRequired(pathCfg, ['mobile/lib/home.dart'], false), true);
  assert.equal(isVisualParityRequired(pathCfg, ['mobile/lib/home.g.dart'], false), false);
  assert.equal(isVisualParityRequired(pathCfg, ['api/src/index.ts'], false), false);
  assert.equal(isVisualParityRequired(pathCfg, ['docs/home.md'], true), false);
});

test('validateVisualParityReports covers all failure codes and valid relative/absolute paths', () => {
  const extDir = makeProject({ 'ext-diff.png': 'pngdata' });
  const absComposite = path.join(extDir, 'ext-diff.png');
  const dir = makeProject({
    'artifacts/home-3up.png': 'pngdata',
    'artifacts/bad-json.json': '{broken',
    'artifacts/bad-schema.json': JSON.stringify({ schemaVersion: 2, ok: true, verdict: 'PASS', compositePath: 'artifacts/home-3up.png' }),
    'artifacts/no-composite.json': JSON.stringify({ schemaVersion: 1, ok: true, verdict: 'PASS', compositePath: '   ' }),
    'artifacts/escape-composite.json': JSON.stringify({ schemaVersion: 1, ok: true, verdict: 'PASS', compositePath: '../escape.png' }),
    'artifacts/fail.json': JSON.stringify({ schemaVersion: 1, ok: false, verdict: 'FAIL', screenId: 'home', compositePath: 'artifacts/home-3up.png' }),
    'artifacts/ok-false.json': JSON.stringify({ schemaVersion: 1, ok: false, verdict: 'PASS', screenId: 'home', compositePath: 'artifacts/home-3up.png' }),
    'artifacts/missing-png.json': JSON.stringify({ schemaVersion: 1, ok: true, verdict: 'PASS', screenId: 'home', compositePath: 'artifacts/gone.png' }),
    'artifacts/pass-rel.json': JSON.stringify({
      schemaVersion: 1,
      ok: true,
      verdict: 'PASS',
      screenId: 'home',
      compositePath: 'artifacts/home-3up.png',
      color: { meanDeltaE: 1.2, mismatchFraction: 0.01 },
    }),
    'artifacts/pass-abs.json': JSON.stringify({
      schemaVersion: 1,
      ok: true,
      verdict: 'PASS',
      screenId: 'detail',
      compositePath: absComposite,
      color: { meanDeltaE: 0.8, mismatchFraction: 0.005 },
    }),
  });

  try {
    assert.equal(validateVisualParityReports(dir, []).reasonCode, 'visual_parity_required');
    assert.equal(validateVisualParityReports(dir, ['artifacts/missing.json']).reasonCode, 'visual_parity_missing_report');
    assert.equal(validateVisualParityReports(dir, ['../outside.json']).reasonCode, 'visual_parity_invalid_report');
    assert.equal(validateVisualParityReports(dir, ['artifacts/bad-json.json']).reasonCode, 'visual_parity_invalid_report');
    assert.equal(validateVisualParityReports(dir, ['artifacts/bad-schema.json']).reasonCode, 'visual_parity_invalid_report');
    assert.equal(validateVisualParityReports(dir, ['artifacts/no-composite.json']).reasonCode, 'visual_parity_invalid_report');
    assert.equal(validateVisualParityReports(dir, ['artifacts/escape-composite.json']).reasonCode, 'visual_parity_invalid_report');
    assert.equal(resolveSafeArtifactPath(dir, '..report.json'), path.join(dir, '..report.json'));
    assert.equal(resolveSafeArtifactPath(dir, '..'), null);
    assert.equal(validateVisualParityReports(dir, ['artifacts/fail.json']).reasonCode, 'visual_parity_failed');
    assert.equal(validateVisualParityReports(dir, ['artifacts/ok-false.json']).reasonCode, 'visual_parity_failed');
    assert.equal(validateVisualParityReports(dir, ['artifacts/missing-png.json']).reasonCode, 'visual_parity_missing_artifact');

    const uninspected = validateVisualParityReports(dir, ['artifacts/pass-rel.json'], { inspected: false });
    assert.equal(uninspected.ok, false);
    assert.equal(uninspected.reasonCode, 'visual_parity_uninspected');

    const valid = validateVisualParityReports(dir, ['artifacts/pass-rel.json', 'artifacts/pass-abs.json'], { inspected: true });
    assert.equal(valid.ok, true);
    assert.equal(valid.summaries.length, 2);
    assert.equal(valid.summaries[0].screenId, 'home');
    assert.equal(valid.summaries[0].compositePath, path.join(dir, 'artifacts/home-3up.png'));
    assert.equal(valid.summaries[0].meanDeltaE, 1.2);
    assert.equal(valid.summaries[1].screenId, 'detail');
    assert.equal(valid.summaries[1].compositePath, absComposite);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(extDir, { recursive: true, force: true });
  }
});

test('runHooks auto-runs design-token-parity only on verify:tier1/pre-push when enforce=true and !docsOnly', () => {
  const unconfiguredDir = makeProject({ '.agents/sdlc-hooks.json': JSON.stringify({ hooks: {} }) });
  const disabledDir = makeProject({
    '.agents/sdlc-hooks.json': JSON.stringify({ hooks: {} }),
    '.stitch/design-parity.json': JSON.stringify({ enforce: false }),
  });
  const enforcedDir = makeProject({
    '.agents/sdlc-hooks.json': JSON.stringify({ hooks: {} }),
    '.stitch/design-parity.json': JSON.stringify({ enforce: true }),
  });

  try {
    const unconf = makeGitRun(unconfiguredDir);
    const unconfRes = runHooks({ projectRoot: unconfiguredDir, event: 'verify:tier1', run: unconf.run });
    assert.equal(unconfRes.ok, true);
    assert.equal(unconf.calls.some((c) => c.args.some((a) => String(a).includes('design-token-parity.mjs'))), false);
    assert.equal(unconfRes.results.some((r) => r.id === 'builtin:design-token-parity'), false);

    const disabled = makeGitRun(disabledDir);
    const disabledRes = runHooks({ projectRoot: disabledDir, event: 'verify:tier1', run: disabled.run });
    assert.equal(disabledRes.ok, true);
    assert.equal(disabled.calls.some((c) => c.args.some((a) => String(a).includes('design-token-parity.mjs'))), false);

    // docs-only skips parity gate
    const docsOnly = makeGitRun(enforcedDir, { changedFiles: ['README.md'] });
    const docsRes = runHooks({ projectRoot: enforcedDir, event: 'verify:tier1', run: docsOnly.run });
    assert.equal(docsRes.ok, true);
    assert.equal(docsOnly.calls.some((c) => c.args.some((a) => String(a).includes('design-token-parity.mjs'))), false);

    // unrelated event skips parity gate
    const reviewGit = makeGitRun(enforcedDir);
    runHooks({ projectRoot: enforcedDir, event: 'before:review', run: reviewGit.run });
    assert.equal(reviewGit.calls.some((c) => c.args.some((a) => String(a).includes('design-token-parity.mjs'))), false);

    // verify:tier1 passes when parity script exits 0
    const passGit = makeGitRun(enforcedDir, {
      commandRunner: (_cmd, args) => {
        assert.ok(args[0].endsWith('design-token-parity.mjs'));
        assert.ok(args.includes('--json'));
        return { status: 0, stdout: JSON.stringify({ ok: true, violations: [] }), stderr: '' };
      },
    });
    const passRes = runHooks({ projectRoot: enforcedDir, event: 'verify:tier1', run: passGit.run });
    assert.equal(passRes.ok, true);
    assert.equal(passRes.results.find((r) => r.id === 'builtin:design-token-parity').status, 'passed');

    // pre-push fails cleanly with parsed violations when parity script exits 1
    const failGit = makeGitRun(enforcedDir, {
      commandRunner: () => ({
        status: 1,
        stdout: JSON.stringify({ ok: false, violations: [{ code: 'missing_font_weight', message: 'Inter w800 missing' }] }),
        stderr: '',
      }),
    });
    const failRes = runHooks({ projectRoot: enforcedDir, event: 'pre-push', run: failGit.run });
    assert.equal(failRes.ok, false);
    assert.equal(failRes.exitCode, 1);
    const parityEntry = failRes.results.find((r) => r.id === 'builtin:design-token-parity');
    assert.equal(parityEntry.status, 'failed');
    assert.equal(parityEntry.reason, 'design_token_parity_failed');
    assert.equal(parityEntry.findings.length, 1);

    // timeout reports timedOut: true
    const timeoutGit = makeGitRun(enforcedDir, {
      commandRunner: () => ({ status: null, error: { code: 'ETIMEDOUT' }, stdout: '', stderr: '' }),
    });
    const timeoutRes = runHooks({ projectRoot: enforcedDir, event: 'verify:tier1', run: timeoutGit.run });
    assert.equal(timeoutRes.ok, false);
    assert.equal(timeoutRes.results.find((r) => r.id === 'builtin:design-token-parity').reason, 'timeout');
  } finally {
    for (const dir of [unconfiguredDir, disabledDir, enforcedDir]) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

test('run-hooks --record-tier2 enforces visual parity reports and persists visualParity on stamp.tier2', () => {
  const dir = makeProject({
    '.agents/sdlc-hooks.json': JSON.stringify({
      visualParityRequiredPaths: ['mobile/lib/**'],
      hooks: {},
    }),
    'artifacts/home-3up.png': 'png',
    'artifacts/pass.json': JSON.stringify({
      schemaVersion: 1,
      ok: true,
      verdict: 'PASS',
      screenId: 'home',
      compositePath: 'artifacts/home-3up.png',
      color: { meanDeltaE: 1.1, mismatchFraction: 0.01 },
    }),
    'artifacts/fail.json': JSON.stringify({
      schemaVersion: 1,
      ok: false,
      verdict: 'FAIL',
      screenId: 'home',
      compositePath: 'artifacts/home-3up.png',
    }),
  });

  try {
    const uiGit = makeGitRun(dir, { changedFiles: ['mobile/lib/home.dart'] });
    const apiGit = makeGitRun(dir, { changedFiles: ['api/src/routes.ts'] });

    // Missing report when visualParityRequiredPaths matches -> exit 2 visual_parity_required
    const missOut = makeStream();
    assert.equal(
      runCli(['--project', dir, '--record-tier2', '--verdict', 'PASS', '--evidence', 'ui tested'], {
        run: uiGit.run,
        stdout: missOut,
      }),
      2,
    );
    assert.equal(JSON.parse(missOut.toString()).reasonCode, 'visual_parity_required');

    // NOT_APPLICABLE disallowed when visual parity is required
    const naOut = makeStream();
    assert.equal(
      runCli(['--project', dir, '--record-tier2', '--verdict', 'NOT_APPLICABLE', '--evidence', 'skip'], {
        run: uiGit.run,
        stdout: naOut,
      }),
      2,
    );
    assert.equal(JSON.parse(naOut.toString()).reasonCode, 'visual_parity_required');

    // FAIL report rejected
    const failOut = makeStream();
    assert.equal(
      runCli(
        [
          '--project', dir, '--record-tier2', '--verdict', 'PASS', '--evidence', 'ui tested',
          '--visual-parity-report', 'artifacts/fail.json', '--visual-parity-inspected',
        ],
        { run: apiGit.run, stdout: failOut },
      ),
      2,
    );
    assert.equal(JSON.parse(failOut.toString()).reasonCode, 'visual_parity_failed');

    // Uninspected report rejected
    const uninspOut = makeStream();
    assert.equal(
      runCli(
        [
          '--project', dir, '--record-tier2', '--verdict', 'PASS', '--evidence', 'ui tested',
          '--visual-parity-report', 'artifacts/pass.json',
        ],
        { run: uiGit.run, stdout: uninspOut },
      ),
      2,
    );
    assert.equal(JSON.parse(uninspOut.toString()).reasonCode, 'visual_parity_uninspected');

    // --require-visual-parity forces check even on non-matching path
    const reqFlagOut = makeStream();
    assert.equal(
      runCli(
        ['--project', dir, '--record-tier2', '--verdict', 'PASS', '--evidence', 'api', '--require-visual-parity'],
        { run: apiGit.run, stdout: reqFlagOut },
      ),
      2,
    );
    assert.equal(JSON.parse(reqFlagOut.toString()).reasonCode, 'visual_parity_required');

    // Passing report + --visual-parity-inspected succeeds and persists visualParity metadata
    const okOut = makeStream();
    assert.equal(
      runCli(
        [
          '--project', dir, '--record-tier2', '--verdict', 'PASS', '--evidence', 'ui + diff verified',
          '--visual-parity-report', 'artifacts/pass.json', '--visual-parity-inspected',
        ],
        { run: uiGit.run, stdout: okOut },
      ),
      0,
    );
    const savedStamp = JSON.parse(readFileSync(path.join(dir, '.git/.nmg-sdlc-hook-stamp.json'), 'utf8'));
    assert.equal(savedStamp.tier2.visualParity.required, true);
    assert.equal(savedStamp.tier2.visualParity.inspected, true);
    assert.equal(savedStamp.tier2.visualParity.reports.length, 1);
    assert.equal(savedStamp.tier2.visualParity.reports[0].screenId, 'home');
    assert.equal(savedStamp.tier2.visualParity.reports[0].verdict, 'PASS');

    // Unconfigured path with no flags succeeds normally
    const apiRec = recordTier2Stamp({
      projectRoot: dir,
      verdict: 'PASS',
      evidence: 'api live ok',
      run: apiGit.run,
    });
    assert.equal(apiRec.tier2.visualParity.required, false);
    assert.deepEqual(apiRec.tier2.visualParity.reports, []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('pretool-guard blocks gh pr merge on missing, uninspected, failed, or deleted visual parity artifacts and allows valid PASS', () => {
  const dir = makeProject({
    'AGENTS.md': '# Repo\n',
    'REVIEW.md': '# Review\n',
    VERSION: '1.1.0\n',
    '.agents/sdlc-hooks.json': JSON.stringify({
      visualParityRequiredPaths: ['mobile/lib/**'],
      hooks: {},
    }),
    'artifacts/home-3up.png': 'png',
  });

  const writeStamp = (tier2Extra = {}) => {
    const stampPath = path.join(dir, '.git/.nmg-sdlc-hook-stamp.json');
    mkdirSync(path.dirname(stampPath), { recursive: true });
    writeFileSync(
      stampPath,
      JSON.stringify({
        events: { 'before:pr': { head: 'head111', status: 'passed', exitCode: 0 } },
        review: { verdict: 'PASS', head: 'head111' },
        tier2: { verdict: 'PASS', head: 'head111', evidence: 'live verified', ...tier2Extra },
      }),
    );
  };

  try {
    const uiRun = makeGitRun(dir, { changedFiles: ['mobile/lib/home.dart'] }).run;
    const apiRun = makeGitRun(dir, { changedFiles: ['api/src/index.ts'] }).run;
    const mergePayload = { tool_input: { command: 'gh pr merge 42 --squash' }, cwd: dir };

    // Unconfigured path with no visualParity.required stays allowed
    writeStamp();
    assert.equal(evaluatePreToolUse(mergePayload, { run: apiRun }).decision, 'allow');

    // Configured UI path with no reports -> visual_parity_required
    const noReports = evaluatePreToolUse(mergePayload, { run: uiRun });
    assert.equal(noReports.decision, 'deny');
    assert.match(noReports.reason, /visual_parity_required/);

    // Non-matching path where stamp itself marks visualParity.required=true -> denied
    writeStamp({ visualParity: { required: true, inspected: false, reports: [] } });
    const stampReq = evaluatePreToolUse(mergePayload, { run: apiRun });
    assert.equal(stampReq.decision, 'deny');
    assert.match(stampReq.reason, /visual_parity_required/);

    // Uninspected -> visual_parity_uninspected
    writeStamp({
      visualParity: {
        required: true,
        inspected: false,
        reports: [{ screenId: 'home', verdict: 'PASS', ok: true, compositePath: 'artifacts/home-3up.png' }],
      },
    });
    const uninsp = evaluatePreToolUse(mergePayload, { run: uiRun });
    assert.equal(uninsp.decision, 'deny');
    assert.match(uninsp.reason, /visual_parity_uninspected/);

    // Stored FAIL verdict -> visual_parity_failed
    writeStamp({
      visualParity: {
        required: true,
        inspected: true,
        reports: [{ screenId: 'home', verdict: 'FAIL', ok: false, compositePath: 'artifacts/home-3up.png' }],
      },
    });
    const failed = evaluatePreToolUse(mergePayload, { run: uiRun });
    assert.equal(failed.decision, 'deny');
    assert.match(failed.reason, /visual_parity_failed/);

    // Traversal compositePath -> visual_parity_missing_artifact
    writeStamp({
      visualParity: {
        required: true,
        inspected: true,
        reports: [{ screenId: 'home', verdict: 'PASS', ok: true, compositePath: '../escape.png' }],
      },
    });
    const escape = evaluatePreToolUse(mergePayload, { run: uiRun });
    assert.equal(escape.decision, 'deny');
    assert.match(escape.reason, /visual_parity_missing_artifact/);

    // Directory path at compositePath -> visual_parity_missing_artifact
    mkdirSync(path.join(dir, 'artifacts/dir-not-file.png'), { recursive: true });
    writeStamp({
      visualParity: {
        required: true,
        inspected: true,
        reports: [{ screenId: 'home', verdict: 'PASS', ok: true, compositePath: 'artifacts/dir-not-file.png' }],
      },
    });
    const dirComposite = evaluatePreToolUse(mergePayload, { run: uiRun });
    assert.equal(dirComposite.decision, 'deny');
    assert.match(dirComposite.reason, /visual_parity_missing_artifact/);

    // Valid PASS, inspected=true, existing composite PNG -> allow
    writeStamp({
      visualParity: {
        required: true,
        inspected: true,
        reports: [{ screenId: 'home', verdict: 'PASS', ok: true, compositePath: 'artifacts/home-3up.png' }],
      },
    });
    assert.equal(evaluatePreToolUse(mergePayload, { run: uiRun }).decision, 'allow');

    // Deleting the composite PNG after stamping -> visual_parity_missing_artifact
    unlinkSync(path.join(dir, 'artifacts/home-3up.png'));
    const deleted = evaluatePreToolUse(mergePayload, { run: uiRun });
    assert.equal(deleted.decision, 'deny');
    assert.match(deleted.reason, /visual_parity_missing_artifact/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('rules, AGENTS.md, and skills codify Stitch Canvas hygiene, visual-parity workflow, and zero Claude-only globals', () => {
  const read = (rel) => readFileSync(path.join(REPO_ROOT, rel), 'utf8');

  const rules = read('rules/AGENTS.md');
  const agents = read('AGENTS.md');
  const draftSkill = read('skills/sdlc-draft-issue/SKILL.md');
  const stitchAuthoring = read('skills/sdlc-draft-issue/references/stitch-authoring.md');
  const deliverSkill = read('skills/sdlc-deliver/SKILL.md');
  const verifyStd = read('skills/sdlc-deliver/references/verification-standards.md');
  const reviewerPrompt = read('skills/sdlc-deliver/references/reviewer-prompt.md');
  const prTpl = read('skills/sdlc-deliver/references/pr-template.md');

  assert.ok(Buffer.byteLength(rules, 'utf8') < 24000, 'rules/AGENTS.md must stay < 24KB');
  assert.ok(agents.split(/\r?\n/).length <= 150, 'AGENTS.md must stay <= 150 lines');

  for (const [name, content] of [
    ['rules/AGENTS.md', rules],
    ['skills/sdlc-draft-issue/SKILL.md', draftSkill],
    ['skills/sdlc-draft-issue/references/stitch-authoring.md', stitchAuthoring],
    ['skills/sdlc-deliver/SKILL.md', deliverSkill],
    ['skills/sdlc-deliver/references/verification-standards.md', verifyStd],
    ['skills/sdlc-deliver/references/reviewer-prompt.md', reviewerPrompt],
  ]) {
    const flat = content.replace(/\s+/g, ' ');
    assert.match(flat, /only ever reflect the current and intended future state/i, `${name} must state Canvas current/intended future state rule`);
    assert.match(flat, /superseded candidate nodes/i, `${name} must require removing superseded candidate nodes`);
    assert.match(flat, /design-token-parity\.mjs"?\s+--check-stitch-hygiene/, `${name} must reference --check-stitch-hygiene`);
    assert.doesNotMatch(content, /CLAUDE_PLUGIN_ROOT|AskUserQuestion|ExitPlanMode/, `${name} must have zero Claude-only globals`);
  }

  for (const [name, content] of [
    ['rules/AGENTS.md', rules],
    ['skills/sdlc-deliver/SKILL.md', deliverSkill],
    ['skills/sdlc-deliver/references/verification-standards.md', verifyStd],
    ['skills/sdlc-deliver/references/reviewer-prompt.md', reviewerPrompt],
    ['skills/sdlc-draft-issue/SKILL.md', draftSkill],
    ['skills/sdlc-draft-issue/references/stitch-authoring.md', stitchAuthoring],
  ]) {
    const flat = content.replace(/\s+/g, ' ');
    assert.match(flat, /stale mocks?/i, `${name} must address stale mocks`);
    assert.match(flat, /git log/i, `${name} must ground intent in git log`);
    assert.match(flat, /GitHub issue/i, `${name} must ground intent in GitHub issue history`);
    assert.match(flat, /--etag/i, `${name} must require ETag concurrency when updating stale mocks`);
  }
  for (const [name, content] of [
    ['rules/AGENTS.md', rules],
    ['skills/sdlc-deliver/SKILL.md', deliverSkill],
    ['skills/sdlc-deliver/references/verification-standards.md', verifyStd],
  ]) {
    const flat = content.replace(/\s+/g, ' ');
    assert.match(flat, /never pause to ask/i, `${name} must forbid pausing to ask about stale mocks`);
    assert.match(flat, /fail closed means/i, `${name} must define fail-closed as remediation`);
    assert.match(flat, /failing Draft PR/i, `${name} must forbid halting at a failing Draft PR`);
  }

  for (const entry of [
    'stitch-extract-contract.mjs',
    'design-token-parity.mjs',
    'visual-parity-check.mjs',
    'lib/stitch-contract.mjs',
    'lib/font-parity.mjs',
    'lib/png-diff.mjs',
  ]) {
    assert.match(agents, new RegExp(entry.replace('.', '\\.')), `AGENTS.md must list ${entry}`);
  }

  for (const [name, content] of [
    ['skills/sdlc-deliver/SKILL.md', deliverSkill],
    ['skills/sdlc-deliver/references/verification-standards.md', verifyStd],
    ['skills/sdlc-deliver/references/reviewer-prompt.md', reviewerPrompt],
    ['skills/sdlc-deliver/references/pr-template.md', prTpl],
  ]) {
    assert.match(content, /visual-parity-check\.mjs/, `${name} must reference visual-parity-check.mjs`);
    assert.match(content, /\[Mock \| Live \| Heatmap \+ Alignment Guides\]/, `${name} must reference 3-up composite layout`);
    assert.doesNotMatch(content, /CLAUDE_PLUGIN_ROOT|AskUserQuestion|ExitPlanMode/, `${name} must have zero Claude-only globals`);
  }

  for (const [name, content] of [
    ['skills/sdlc-deliver/SKILL.md', deliverSkill],
    ['skills/sdlc-deliver/references/verification-standards.md', verifyStd],
    ['skills/sdlc-deliver/references/reviewer-prompt.md', reviewerPrompt],
  ]) {
    assert.match(content, /--visual-parity-report/, `${name} must reference --visual-parity-report`);
    assert.match(content, /--visual-parity-inspected/, `${name} must reference --visual-parity-inspected`);
    assert.match(content, /--record-tier2/, `${name} must reference --record-tier2`);
  }
});

test('loadHooksConfig validates visualParity default and surfaces fail-closed', () => {
  const defaultDir = makeProject({ '.agents/sdlc-hooks.json': JSON.stringify({ hooks: {} }) });
  const validDir = makeProject({
    '.agents/sdlc-hooks.json': JSON.stringify({
      visualParity: {
        default: {
          deltaEThreshold: 2.5,
          maxMeanDeltaE: 4,
          maxMismatchFraction: 0.08,
          maxAlignDeltaDp: 6,
          aspectTolerance: 0.05,
          verticalOffsetSearchPx: 16,
        },
        surfaces: {
          mobile: { verticalOffsetSearchPx: 20 },
          ios: { maxMeanDeltaE: 4.5, verticalOffsetSearchPx: 24 },
          android: { maxMeanDeltaE: 5, verticalOffsetSearchPx: 22 },
          carplay: { maxAlignDeltaDp: 3 },
          'android-auto': { maxAlignDeltaDp: 3 },
          web: { verticalOffsetSearchPx: 0 },
        },
      },
      hooks: {},
    }),
  });

  const invalidCases = [
    { visualParity: true },
    { visualParity: null },
    { visualParity: [] },
    { visualParity: { extra: {} } },
    { visualParity: { default: null } },
    { visualParity: { default: [] } },
    { visualParity: { default: { maxMeanDeltaE: -0.1 } } },
    { visualParity: { default: { maxMeanDeltaE: '4' } } },
    { visualParity: { default: { unknownField: 1 } } },
    { visualParity: { default: { verticalOffsetSearchPx: 12.5 } } },
    { visualParity: { default: { verticalOffsetSearchPx: -1 } } },
    { visualParity: { default: { verticalOffsetSearchPx: '10' } } },
    { visualParity: { surfaces: null } },
    { visualParity: { surfaces: 'mobile' } },
    { visualParity: { surfaces: { desktop: { maxMeanDeltaE: 4 } } } },
    { visualParity: { surfaces: { ios: null } } },
    { visualParity: { surfaces: { ios: { maxMismatchFraction: -0.01 } } } },
  ];

  const emptyVpDir = makeProject({ '.agents/sdlc-hooks.json': JSON.stringify({ visualParity: {}, hooks: {} }) });
  const defaultOnlyDir = makeProject({
    '.agents/sdlc-hooks.json': JSON.stringify({ visualParity: { default: { maxMeanDeltaE: 4 } }, hooks: {} }),
  });
  const surfacesOnlyDir = makeProject({
    '.agents/sdlc-hooks.json': JSON.stringify({ visualParity: { surfaces: { ios: { maxMeanDeltaE: 4 } } }, hooks: {} }),
  });

  const badDirs = invalidCases.map((cfg) =>
    makeProject({ '.agents/sdlc-hooks.json': JSON.stringify({ ...cfg, hooks: {} }) }),
  );

  try {
    assert.equal(loadHooksConfig(defaultDir).visualParity, null);
    assert.deepEqual(loadHooksConfig(emptyVpDir).visualParity, { default: {}, surfaces: {} });
    assert.deepEqual(loadHooksConfig(defaultOnlyDir).visualParity, { default: { maxMeanDeltaE: 4 }, surfaces: {} });
    assert.deepEqual(loadHooksConfig(surfacesOnlyDir).visualParity, { default: {}, surfaces: { ios: { maxMeanDeltaE: 4 } } });
    const valid = loadHooksConfig(validDir);
    assert.equal(valid.visualParity.default.verticalOffsetSearchPx, 16);
    assert.equal(valid.visualParity.surfaces.ios.verticalOffsetSearchPx, 24);
    assert.equal(valid.visualParity.surfaces['android-auto'].maxAlignDeltaDp, 3);
    assert.equal(valid.visualParity.surfaces.web.verticalOffsetSearchPx, 0);

    for (let i = 0; i < badDirs.length; i += 1) {
      assert.throws(
        () => loadHooksConfig(badDirs[i]),
        (err) => err.reasonCode === 'invalid_hooks_config',
        `Expected invalid_hooks_config for case ${i}: ${JSON.stringify(invalidCases[i])}`,
      );
    }

    for (const nonFinite of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      assert.throws(
        () => validateVisualParityThresholds({ maxMeanDeltaE: nonFinite }, 'test'),
        (err) => err.reasonCode === 'invalid_hooks_config',
      );
    }
  } finally {
    rmSync(defaultDir, { recursive: true, force: true });
    rmSync(validDir, { recursive: true, force: true });
    rmSync(emptyVpDir, { recursive: true, force: true });
    rmSync(defaultOnlyDir, { recursive: true, force: true });
    rmSync(surfacesOnlyDir, { recursive: true, force: true });
    for (const dir of badDirs) rmSync(dir, { recursive: true, force: true });
  }
});
