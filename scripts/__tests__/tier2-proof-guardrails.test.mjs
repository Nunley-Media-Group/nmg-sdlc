import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { encodePng } from '../lib/png-diff.mjs';
import {
  fileMatchesPatterns,
  loadHooksConfig,
  matchesAnyPath,
  validateVisualParityReports,
} from '../lib/hooks-core.mjs';
import {
  getMatchedMotionVideoPaths,
  getMatchedRequiredLiveSurfaces,
  isUnscriptedCheckRequired,
  parseLiveCaptureArgs,
  validateLiveSurfaceCaptures,
  validateMotionClip,
  validateUnscriptedCheck,
} from '../lib/tier2-proof-gate.mjs';
import { evaluatePreToolUse } from '../pretool-guard.mjs';
import { recordTier2Stamp, runCli } from '../run-hooks.mjs';
import { runVisualParityCheck } from '../visual-parity-check.mjs';

function makeProject(files = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'nmg-t2-guardrails-'));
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

function makeSolidPng(width, height, [r, g, b, a = 255]) {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    data[i * 4] = r;
    data[i * 4 + 1] = g;
    data[i * 4 + 2] = b;
    data[i * 4 + 3] = a;
  }
  return encodePng({ width, height, data });
}

function makeGitRun(
  dir,
  {
    head = 'head111',
    baseRef = 'origin/main',
    baseSha = 'base000',
    baseVersion = '1.0.0',
    changedFiles = ['mobile/lib/map.dart'],
  } = {},
) {
  return (cmd, args) => {
    if (cmd === 'git') {
      if (args[0] === 'rev-parse' && args[1] === '--show-toplevel') return { status: 0, stdout: `${dir}\n`, stderr: '' };
      if (args[0] === 'rev-parse' && args[1] === '--git-dir') return { status: 0, stdout: '.git\n', stderr: '' };
      if (args[0] === 'rev-parse' && args[1] === 'HEAD') return { status: 0, stdout: `${head}\n`, stderr: '' };
      if (args[0] === 'rev-parse' && args[1] === '--verify') {
        return args[3] === baseRef ? { status: 0, stdout: `${baseSha}\n`, stderr: '' } : { status: 1, stdout: '', stderr: '' };
      }
      if (args[0] === 'merge-base') return { status: 0, stdout: `${baseSha}\n`, stderr: '' };
      if (args[0] === 'show' && args[1] === `${baseRef}:VERSION`) return { status: 0, stdout: `${baseVersion}\n`, stderr: '' };
      if (args[0] === 'diff' && args[1] === '--name-only' && args[2] === `${baseRef}...HEAD`) {
        return { status: 0, stdout: `${changedFiles.join('\n')}\n`, stderr: '' };
      }
      if (args[0] === 'diff' && args[1] === '-U0') return { status: 0, stdout: '', stderr: '' };
      if (args[0] === 'diff' && args[1] === '--name-only') return { status: 0, stdout: '', stderr: '' };
      if (args[0] === 'ls-files') return { status: 0, stdout: '', stderr: '' };
      if (args[0] === 'status' && args[1] === '--porcelain') return { status: 0, stdout: '', stderr: '' };
      return { status: 0, stdout: '', stderr: '' };
    }
    return { status: 0, stdout: '', stderr: '' };
  };
}

function seedPassingPreMergeStamp(dir, head = 'head111', extra = {}) {
  const stampPath = path.join(dir, '.git', '.nmg-sdlc-hook-stamp.json');
  mkdirSync(path.dirname(stampPath), { recursive: true });
  const stamp = {
    events: {
      'before:pr': { head, status: 'passed', exitCode: 0, docsAndAssetsOnly: false, unrunnableHooks: [], timestamp: '2026-12-28T00:00:00Z' },
    },
    review: { verdict: 'PASS', head, notes: 'ok', recordedAt: '2026-12-28T00:00:00Z' },
    ...extra,
  };
  writeFileSync(stampPath, JSON.stringify(stamp, null, 2));
  return stampPath;
}

function mergePayload(dir) {
  return {
    cwd: dir,
    toolCall: { args: { CommandLine: 'gh pr merge 42 --squash' } },
  };
}

// =========================================================================
// Guardrail 1: No self-relaxed visual-parity thresholds
// =========================================================================

test('visual-parity-check detects CLI threshold relaxation against surface/default config', () => {
  const dir = makeProject({
    '.agents/sdlc-hooks.json': JSON.stringify({
      visualParity: {
        default: { maxMeanDeltaE: 3.0 },
        surfaces: {
          carplay: { maxMeanDeltaE: 2.0, verticalOffsetSearchPx: 4 },
        },
      },
      hooks: {},
    }),
    'registry.json': JSON.stringify({
      screens: [{ screenId: 'cp-nav', surface: 'carplay', thresholds: { maxMeanDeltaE: 1.5 } }],
    }),
    'mock.png': makeSolidPng(16, 16, [100, 120, 140]),
    'live.png': makeSolidPng(16, 16, [100, 120, 140]),
  });

  try {
    // 1. No CLI overrides -> not relaxed
    const rNone = runVisualParityCheck({
      mockPath: 'mock.png',
      livePath: 'live.png',
      outPath: 'out1.png',
      reportPath: 'rep1.json',
      projectPath: dir,
      surface: 'carplay',
      cwd: dir,
    }).report;
    assert.equal(rNone.thresholdRelaxed, false);
    assert.deepEqual(rNone.thresholdOverrides, {});

    // 2. Equal / tighter CLI overrides -> not relaxed
    const rEqual = runVisualParityCheck({
      mockPath: 'mock.png',
      livePath: 'live.png',
      outPath: 'out2.png',
      projectPath: dir,
      surface: 'carplay',
      maxMeanDeltaE: 2.0,
      deltaEThreshold: 1.8,
      verticalOffsetSearchPx: 4,
      cwd: dir,
    }).report;
    assert.equal(rEqual.thresholdRelaxed, false);
    assert.deepEqual(rEqual.thresholdOverrides, {});

    // 3. Registry lowers to 1.5, CLI passes 1.9 (still <= configured surface 2.0) -> not relaxed
    const rReg = runVisualParityCheck({
      mockPath: 'mock.png',
      livePath: 'live.png',
      outPath: 'out3.png',
      projectPath: dir,
      registryPath: 'registry.json',
      screenId: 'cp-nav',
      maxMeanDeltaE: 1.9,
      cwd: dir,
    }).report;
    assert.equal(rReg.thresholdRelaxed, false);
    assert.deepEqual(rReg.thresholdOverrides, {});

    // 4. CLI loosens carplay maxMeanDeltaE (2.5 > 2.0, even though < DEFAULT 3.5!) and verticalOffsetSearchPx (8 > 4)
    const rRelaxed = runVisualParityCheck({
      mockPath: 'mock.png',
      livePath: 'live.png',
      outPath: 'out4.png',
      reportPath: 'rep4.json',
      projectPath: dir,
      surface: 'carplay',
      maxMeanDeltaE: 2.5,
      verticalOffsetSearchPx: 8,
      cwd: dir,
    }).report;
    assert.equal(rRelaxed.thresholdRelaxed, true);
    assert.deepEqual(rRelaxed.thresholdOverrides, {
      maxMeanDeltaE: { configured: 2.0, used: 2.5 },
      verticalOffsetSearchPx: { configured: 4, used: 8 },
    });

    // 5. Fallback to default surface config when surface omitted
    const rDefault = runVisualParityCheck({
      mockPath: 'mock.png',
      livePath: 'live.png',
      outPath: 'out5.png',
      projectPath: dir,
      deltaEThreshold: 4.0,
      maxMeanDeltaE: 3.1,
      cwd: dir,
    }).report;
    assert.equal(rDefault.thresholdRelaxed, true);
    assert.deepEqual(rDefault.thresholdOverrides, {
      deltaEThreshold: { configured: 2.3, used: 4.0 },
      maxMeanDeltaE: { configured: 3.0, used: 3.1 },
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('validateVisualParityReports, run-hooks --record-tier2, and pretool-guard fail closed on relaxed thresholds unless reasoned', () => {
  const dir = makeProject({
    VERSION: '1.1.0',
    '.agents/sdlc-hooks.json': JSON.stringify({
      visualParityRequiredPaths: ['mobile/lib/**'],
      hooks: {},
    }),
    'composite.png': makeSolidPng(8, 8, [10, 20, 30]),
    'relaxed.json': JSON.stringify({
      schemaVersion: 1,
      ok: true,
      verdict: 'PASS',
      screenId: 'nav-hud',
      compositePath: 'composite.png',
      thresholdRelaxed: true,
      thresholdOverrides: { maxMeanDeltaE: { configured: 3.5, used: 7.0 } },
      color: { meanDeltaE: 5.2, mismatchFraction: 0.04 },
    }),
    'tampered.json': JSON.stringify({
      schemaVersion: 1,
      ok: true,
      verdict: 'PASS',
      screenId: 'tampered',
      compositePath: 'composite.png',
      thresholdRelaxed: false,
      thresholdOverrides: { maxMismatchFraction: { configured: 0.05, used: 0.2 } },
    }),
    'clean.json': JSON.stringify({
      schemaVersion: 1,
      ok: true,
      verdict: 'PASS',
      screenId: 'clean-screen',
      compositePath: 'composite.png',
    }),
  });

  try {
    // Direct helper checks
    const failNoReason = validateVisualParityReports(dir, ['relaxed.json'], { inspected: true });
    assert.equal(failNoReason.ok, false);
    assert.equal(failNoReason.reasonCode, 'visual_parity_threshold_relaxed');

    const failBlank = validateVisualParityReports(dir, ['relaxed.json'], { inspected: true, allowThresholdOverrideReason: '   ' });
    assert.equal(failBlank.ok, false);
    assert.equal(failBlank.reasonCode, 'visual_parity_threshold_relaxed');

    const failTampered = validateVisualParityReports(dir, ['tampered.json'], { inspected: true });
    assert.equal(failTampered.ok, false);
    assert.equal(failTampered.reasonCode, 'visual_parity_threshold_relaxed');

    const okLegacy = validateVisualParityReports(dir, ['clean.json'], { inspected: true });
    assert.equal(okLegacy.ok, true);
    assert.equal(okLegacy.thresholdOverrideReason, null);

    const okReasoned = validateVisualParityReports(dir, ['relaxed.json'], {
      inspected: true,
      allowThresholdOverrideReason: '  Font AA drift accepted in #887  ',
    });
    assert.equal(okReasoned.ok, true);
    assert.equal(okReasoned.thresholdOverrideReason, 'Font AA drift accepted in #887');
    assert.equal(okReasoned.summaries[0].thresholdRelaxed, true);

    // CLI --record-tier2 without override reason -> exit 2
    const run = makeGitRun(dir, { changedFiles: ['mobile/lib/map.dart'] });
    const out1 = makeStream();
    const code1 = runCli([
      '--project', dir, '--record-tier2', '--verdict', 'PASS', '--evidence', 'live check',
      '--visual-parity-report', 'relaxed.json', '--visual-parity-inspected',
    ], { run, stdout: out1, stderr: makeStream() });
    assert.equal(code1, 2);
    assert.equal(JSON.parse(out1.toString()).reasonCode, 'visual_parity_threshold_relaxed');

    // CLI --record-tier2 WITH override reason -> exit 0 + audited in stamp
    const out2 = makeStream();
    const code2 = runCli([
      '--project', dir, '--record-tier2', '--verdict', 'PASS', '--evidence', 'live check',
      '--visual-parity-report', 'relaxed.json', '--visual-parity-inspected',
      '--allow-threshold-override-reason', 'Confirmed subpixel AA only',
    ], { run, stdout: out2, stderr: makeStream() });
    assert.equal(code2, 0);
    const stampPath = seedPassingPreMergeStamp(dir, 'head111', {
      tier2: JSON.parse(out2.toString()).tier2,
    });
    assert.equal(JSON.parse(out2.toString()).tier2.visualParity.thresholdOverrideReason, 'Confirmed subpixel AA only');

    // pretool-guard allows when reason is present
    assert.equal(evaluatePreToolUse(mergePayload(dir), { run }).decision, 'allow');

    // pretool-guard denies if reason is stripped from stamp (even when required=false!)
    const tamperedStamp = JSON.parse(readFileSync(stampPath, 'utf8'));
    tamperedStamp.tier2.visualParity.required = false;
    tamperedStamp.tier2.visualParity.thresholdOverrideReason = '';
    writeFileSync(stampPath, JSON.stringify(tamperedStamp));
    const denied = evaluatePreToolUse(mergePayload(dir), { run: makeGitRun(dir, { changedFiles: ['other/file.js'] }) });
    assert.equal(denied.decision, 'deny');
    assert.match(denied.reason, /visual_parity_threshold_relaxed/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('voluntary relaxed report without override reason fails closed on --record-tier2', () => {
  const dir = makeProject({
    '.agents/sdlc-hooks.json': JSON.stringify({ hooks: {} }),
    'composite.png': makeSolidPng(8, 8, [10, 20, 30]),
    'relaxed.json': JSON.stringify({
      schemaVersion: 1,
      ok: true,
      verdict: 'PASS',
      compositePath: 'composite.png',
      thresholdRelaxed: true,
      thresholdOverrides: { deltaEThreshold: { configured: 2.3, used: 5.0 } },
    }),
  });
  try {
    assert.throws(
      () => recordTier2Stamp({
        projectRoot: dir,
        verdict: 'PASS',
        evidence: 'manual check',
        visualParityReports: ['relaxed.json'],
        visualParityInspected: true,
        run: makeGitRun(dir, { changedFiles: ['src/app.js'] }),
      }),
      (err) => err.reasonCode === 'visual_parity_threshold_relaxed',
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// =========================================================================
// Config parsing validation for Guardrails 2, 3, 4
// =========================================================================

test('loadHooksConfig validates motionVideoRequiredPaths, requiredLiveSurfaces, and requireUnscriptedCheck', () => {
  const defaultsDir = makeProject({ '.agents/sdlc-hooks.json': JSON.stringify({ hooks: {} }) });
  const validDir = makeProject({
    '.agents/sdlc-hooks.json': JSON.stringify({
      motionVideoRequiredPaths: ['mobile/lib/map/**'],
      requiredLiveSurfaces: {
        'android-auto': ['mobile/android/**/auto/**'],
        carplay: ['mobile/ios/**/CarPlay/**'],
      },
      requireUnscriptedCheck: true,
      hooks: {},
    }),
  });
  const badMotionDir = makeProject({ '.agents/sdlc-hooks.json': JSON.stringify({ motionVideoRequiredPaths: 'foo/**', hooks: {} }) });
  const badSurfacesArrayDir = makeProject({ '.agents/sdlc-hooks.json': JSON.stringify({ requiredLiveSurfaces: ['a'], hooks: {} }) });
  const badSurfacesKeyDir = makeProject({ '.agents/sdlc-hooks.json': JSON.stringify({ requiredLiveSurfaces: { '   ': ['a'] }, hooks: {} }) });
  const badSurfacesDupDir = makeProject({ '.agents/sdlc-hooks.json': JSON.stringify({ requiredLiveSurfaces: { carplay: ['a'], ' carplay ': ['b'] }, hooks: {} }) });
  const badSurfacesValDir = makeProject({ '.agents/sdlc-hooks.json': JSON.stringify({ requiredLiveSurfaces: { carplay: ['ok', ''] }, hooks: {} }) });
  const badUnscriptedDir = makeProject({ '.agents/sdlc-hooks.json': JSON.stringify({ requireUnscriptedCheck: 'true', hooks: {} }) });

  try {
    const def = loadHooksConfig(defaultsDir);
    assert.deepEqual(def.motionVideoRequiredPaths, []);
    assert.deepEqual(def.requiredLiveSurfaces, {});
    assert.equal(def.requireUnscriptedCheck, false);

    const valid = loadHooksConfig(validDir);
    assert.deepEqual(valid.motionVideoRequiredPaths, ['mobile/lib/map/**']);
    assert.deepEqual(valid.requiredLiveSurfaces, {
      'android-auto': ['mobile/android/**/auto/**'],
      carplay: ['mobile/ios/**/CarPlay/**'],
    });
    assert.equal(valid.requireUnscriptedCheck, true);

    for (const bad of [badMotionDir, badSurfacesArrayDir, badSurfacesKeyDir, badSurfacesDupDir, badSurfacesValDir, badUnscriptedDir]) {
      assert.throws(() => loadHooksConfig(bad), (err) => err.reasonCode === 'invalid_hooks_config');
    }
  } finally {
    for (const d of [defaultsDir, validDir, badMotionDir, badSurfacesArrayDir, badSurfacesKeyDir, badSurfacesDupDir, badSurfacesValDir, badUnscriptedDir]) {
      rmSync(d, { recursive: true, force: true });
    }
  }
});

// =========================================================================
// Guardrail 2: Mandatory motion-video sensor
// =========================================================================

test('validateMotionClip enforces extension, existence, non-empty size, path safety, and inspection', () => {
  const dir = makeProject({
    'clip.mp4': Buffer.from('fake-video-bytes'),
    'clip.MOV': Buffer.from('fake-mov-bytes'),
    'clip.webm': Buffer.from('fake-webm-bytes'),
    'empty.mp4': Buffer.alloc(0),
    'still.png': makeSolidPng(4, 4, [0, 0, 0]),
  });

  try {
    assert.equal(validateMotionClip(dir, { motionClipPath: '', inspected: true }).reasonCode, 'motion_clip_required');
    assert.equal(validateMotionClip(dir, { motionClipPath: '../escape.mp4', inspected: true }).reasonCode, 'motion_clip_required');
    assert.equal(validateMotionClip(dir, { motionClipPath: 'still.png', inspected: true }).reasonCode, 'motion_clip_required');
    assert.equal(validateMotionClip(dir, { motionClipPath: 'missing.mp4', inspected: true }).reasonCode, 'motion_clip_required');
    assert.equal(validateMotionClip(dir, { motionClipPath: 'empty.mp4', inspected: true }).reasonCode, 'motion_clip_required');
    assert.equal(validateMotionClip(dir, { motionClipPath: 'clip.mp4', inspected: false }).reasonCode, 'motion_clip_uninspected');

    for (const name of ['clip.mp4', 'clip.MOV', 'clip.webm']) {
      const ok = validateMotionClip(dir, { motionClipPath: name, inspected: true });
      assert.equal(ok.ok, true);
      assert.ok(ok.sizeBytes > 0);
      assert.equal(ok.inspected, true);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('run-hooks and pretool-guard enforce motionVideoRequiredPaths end-to-end', () => {
  const dir = makeProject({
    VERSION: '1.1.0',
    '.agents/sdlc-hooks.json': JSON.stringify({
      motionVideoRequiredPaths: ['mobile/lib/map/**'],
      hooks: {},
    }),
    'captures/map.mp4': Buffer.from('motion-data'),
  });
  try {
    const run = makeGitRun(dir, { changedFiles: ['mobile/lib/map/camera.dart'] });

    // Missing clip -> motion_clip_required
    const out1 = makeStream();
    assert.equal(runCli(['--project', dir, '--record-tier2', '--verdict', 'PASS', '--evidence', 'ok'], { run, stdout: out1, stderr: makeStream() }), 2);
    assert.equal(JSON.parse(out1.toString()).reasonCode, 'motion_clip_required');

    // Present clip, not inspected -> motion_clip_uninspected
    const out2 = makeStream();
    assert.equal(runCli(['--project', dir, '--record-tier2', '--verdict', 'PASS', '--evidence', 'ok', '--motion-clip', 'captures/map.mp4'], { run, stdout: out2, stderr: makeStream() }), 2);
    assert.equal(JSON.parse(out2.toString()).reasonCode, 'motion_clip_uninspected');

    // Valid clip + inspected -> pass
    const out3 = makeStream();
    assert.equal(runCli([
      '--project', dir, '--record-tier2', '--verdict', 'PASS', '--evidence', 'ok',
      '--motion-clip', 'captures/map.mp4', '--motion-clip-inspected',
    ], { run, stdout: out3, stderr: makeStream() }), 0);
    const t2 = JSON.parse(out3.toString()).tier2;
    assert.equal(t2.motionVideo.required, true);
    assert.equal(t2.motionVideo.inspected, true);
    assert.deepEqual(t2.motionVideo.matchedPaths, ['mobile/lib/map/camera.dart']);

    // pretool-guard allows valid stamp
    const stampPath = seedPassingPreMergeStamp(dir, 'head111', { tier2: t2 });
    assert.equal(evaluatePreToolUse(mergePayload(dir), { run }).decision, 'allow');

    // Uninspected in stamp -> deny
    const badStamp = JSON.parse(readFileSync(stampPath, 'utf8'));
    badStamp.tier2.motionVideo.inspected = false;
    writeFileSync(stampPath, JSON.stringify(badStamp));
    const denyUninspected = evaluatePreToolUse(mergePayload(dir), { run });
    assert.equal(denyUninspected.decision, 'deny');
    assert.match(denyUninspected.reason, /motion_clip_uninspected/);

    // Missing clip on disk -> deny
    badStamp.tier2.motionVideo.inspected = true;
    writeFileSync(stampPath, JSON.stringify(badStamp));
    unlinkSync(path.join(dir, 'captures/map.mp4'));
    const denyMissing = evaluatePreToolUse(mergePayload(dir), { run });
    assert.equal(denyMissing.decision, 'deny');
    assert.match(denyMissing.reason, /motion_clip_required/);

    // Unrelated file does not require clip
    const unrelatedRun = makeGitRun(dir, { changedFiles: ['api/src/index.ts'] });
    const out4 = makeStream();
    assert.equal(runCli(['--project', dir, '--record-tier2', '--verdict', 'PASS', '--evidence', 'api test'], { run: unrelatedRun, stdout: out4, stderr: makeStream() }), 0);
    assert.equal(JSON.parse(out4.toString()).tier2.motionVideo.required, false);

    // NOT_APPLICABLE is allowed when tier2RequiredPaths is not set
    const outNa = makeStream();
    assert.equal(runCli(['--project', dir, '--record-tier2', '--verdict', 'NOT_APPLICABLE', '--evidence', 'comment only'], { run, stdout: outNa, stderr: makeStream() }), 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// =========================================================================
// Guardrail 3: Required live surface / head-unit capture sensor
// =========================================================================

test('parseLiveCaptureArgs and validateLiveSurfaceCaptures validate syntax, files, and coverage', () => {
  const dir = makeProject({
    'aa.png': makeSolidPng(4, 4, [255, 0, 0]),
    'cp=screen.png': makeSolidPng(4, 4, [0, 255, 0]),
    'empty.png': Buffer.alloc(0),
  });
  try {
    assert.equal(parseLiveCaptureArgs(['noequals']).ok, false);
    assert.equal(parseLiveCaptureArgs(['=file.png']).ok, false);
    assert.equal(parseLiveCaptureArgs(['carplay=']).ok, false);
    assert.equal(parseLiveCaptureArgs(['carplay=a.png', 'carplay=b.png']).ok, false);
    assert.deepEqual(parseLiveCaptureArgs(['carplay=cp=screen.png']).entries, { carplay: 'cp=screen.png' });

    assert.equal(validateLiveSurfaceCaptures(dir, { requiredSurfaces: ['carplay'], rawCaptures: ['carplay=../escape.png'] }).reasonCode, 'live_surface_capture_required');
    assert.equal(validateLiveSurfaceCaptures(dir, { requiredSurfaces: ['carplay'], rawCaptures: ['carplay=empty.png'] }).reasonCode, 'live_surface_capture_required');
    assert.equal(validateLiveSurfaceCaptures(dir, { requiredSurfaces: ['carplay'], rawCaptures: ['carplay=missing.png'] }).reasonCode, 'live_surface_capture_required');

    const missingOne = validateLiveSurfaceCaptures(dir, { requiredSurfaces: ['android-auto', 'carplay'], rawCaptures: ['android-auto=aa.png'] });
    assert.equal(missingOne.ok, false);
    assert.equal(missingOne.reasonCode, 'live_surface_capture_required');
    assert.deepEqual(missingOne.missingSurfaces, ['carplay']);

    const okAll = validateLiveSurfaceCaptures(dir, { requiredSurfaces: ['android-auto', 'carplay'], rawCaptures: ['android-auto=aa.png', 'carplay=cp=screen.png'] });
    assert.equal(okAll.ok, true);
    assert.ok(okAll.captures['android-auto'].sizeBytes > 0);
    assert.ok(okAll.captures.carplay.sizeBytes > 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('run-hooks and pretool-guard enforce requiredLiveSurfaces end-to-end', () => {
  const dir = makeProject({
    VERSION: '1.1.0',
    '.agents/sdlc-hooks.json': JSON.stringify({
      requiredLiveSurfaces: {
        'android-auto': ['mobile/android/**/auto/**'],
        carplay: ['mobile/ios/**/CarPlay/**'],
        empty: [],
      },
      hooks: {},
    }),
    'captures/aa.png': makeSolidPng(4, 4, [255, 0, 0]),
    'captures/cp.mp4': Buffer.from('carplay-video'),
  });
  try {
    const bothFiles = ['mobile/android/app/auto/Screen.kt', 'mobile/ios/Runner/CarPlay/Scene.swift'];
    const hooksConfig = loadHooksConfig(dir);
    assert.deepEqual(getMatchedRequiredLiveSurfaces(hooksConfig, bothFiles, false, matchesAnyPath), ['android-auto', 'carplay']);
    assert.deepEqual(getMatchedRequiredLiveSurfaces(hooksConfig, bothFiles, true, matchesAnyPath), []);

    const run = makeGitRun(dir, { changedFiles: bothFiles });

    // Missing both -> live_surface_capture_required
    const out1 = makeStream();
    assert.equal(runCli(['--project', dir, '--record-tier2', '--verdict', 'PASS', '--evidence', 'ok'], { run, stdout: out1, stderr: makeStream() }), 2);
    assert.equal(JSON.parse(out1.toString()).reasonCode, 'live_surface_capture_required');

    // Only one provided -> live_surface_capture_required
    const out2 = makeStream();
    assert.equal(runCli([
      '--project', dir, '--record-tier2', '--verdict', 'PASS', '--evidence', 'ok',
      '--live-capture', 'android-auto=captures/aa.png',
    ], { run, stdout: out2, stderr: makeStream() }), 2);
    assert.equal(JSON.parse(out2.toString()).reasonCode, 'live_surface_capture_required');

    // Both provided -> pass
    const out3 = makeStream();
    assert.equal(runCli([
      '--project', dir, '--record-tier2', '--verdict', 'PASS', '--evidence', 'ok',
      '--live-capture', 'android-auto=captures/aa.png',
      '--live-capture', 'carplay=captures/cp.mp4',
    ], { run, stdout: out3, stderr: makeStream() }), 0);
    const t2 = JSON.parse(out3.toString()).tier2;
    assert.deepEqual(t2.liveSurfaces.required, ['android-auto', 'carplay']);
    assert.ok(t2.liveSurfaces.captures['android-auto'].path.endsWith('aa.png'));
    assert.ok(t2.liveSurfaces.captures.carplay.path.endsWith('cp.mp4'));

    // pretool-guard allows valid captures
    const stampPath = seedPassingPreMergeStamp(dir, 'head111', { tier2: t2 });
    assert.equal(evaluatePreToolUse(mergePayload(dir), { run }).decision, 'allow');

    // Deleting one capture denies merge
    unlinkSync(path.join(dir, 'captures/cp.mp4'));
    const denyMissing = evaluatePreToolUse(mergePayload(dir), { run });
    assert.equal(denyMissing.decision, 'deny');
    assert.match(denyMissing.reason, /live_surface_capture_required/);

    // Removing required surface entry from stamp denies merge
    const stamp = JSON.parse(readFileSync(stampPath, 'utf8'));
    delete stamp.tier2.liveSurfaces.captures['android-auto'];
    writeFileSync(stampPath, JSON.stringify(stamp));
    assert.equal(evaluatePreToolUse(mergePayload(dir), { run }).decision, 'deny');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// =========================================================================
// Guardrail 4: Mandatory unscripted adversarial verifier check
// =========================================================================

test('isUnscriptedCheckRequired triggers for all four path lists and skips docs-only/disabled', () => {
  const cfg = {
    requireUnscriptedCheck: true,
    tier2RequiredPaths: ['api/src/**'],
    visualParityRequiredPaths: ['mobile/lib/ui/**'],
    motionVideoRequiredPaths: ['mobile/lib/map/**'],
    requiredLiveSurfaces: { carplay: ['mobile/ios/**/CarPlay/**'] },
  };

  assert.equal(isUnscriptedCheckRequired({ ...cfg, requireUnscriptedCheck: false }, ['api/src/a.ts'], false, matchesAnyPath), false);
  assert.equal(isUnscriptedCheckRequired(cfg, ['api/src/a.ts'], true, matchesAnyPath), false);
  assert.equal(isUnscriptedCheckRequired(cfg, ['scripts/util.mjs'], false, matchesAnyPath), false);

  for (const file of [
    'api/src/routes.ts',
    'mobile/lib/ui/banner.dart',
    'mobile/lib/map/overlay.dart',
    'mobile/ios/Runner/CarPlay/Template.swift',
  ]) {
    assert.equal(isUnscriptedCheckRequired(cfg, [file], false, matchesAnyPath), true, `Expected trigger for ${file}`);
  }

  assert.equal(getMatchedMotionVideoPaths(cfg, ['mobile/lib/map/overlay.dart'], false, fileMatchesPatterns).length, 1);
  assert.equal(validateUnscriptedCheck({ required: true, summary: '   ' }).reasonCode, 'unscripted_check_required');
  assert.equal(validateUnscriptedCheck({ required: true, summary: 'Tested offline toggle mid-route' }).summary, 'Tested offline toggle mid-route');
});

test('run-hooks and pretool-guard enforce requireUnscriptedCheck end-to-end', () => {
  const dir = makeProject({
    VERSION: '1.1.0',
    '.agents/sdlc-hooks.json': JSON.stringify({
      requireUnscriptedCheck: true,
      tier2RequiredPaths: ['api/src/**'],
      hooks: {},
    }),
  });
  try {
    const run = makeGitRun(dir, { changedFiles: ['api/src/server.ts'] });

    // Missing -> unscripted_check_required
    const out1 = makeStream();
    assert.equal(runCli(['--project', dir, '--record-tier2', '--verdict', 'PASS', '--evidence', 'api cases'], { run, stdout: out1, stderr: makeStream() }), 2);
    assert.equal(JSON.parse(out1.toString()).reasonCode, 'unscripted_check_required');

    // Whitespace only -> unscripted_check_required
    const out2 = makeStream();
    assert.equal(runCli([
      '--project', dir, '--record-tier2', '--verdict', 'PASS', '--evidence', 'api cases',
      '--unscripted-check', '   ',
    ], { run, stdout: out2, stderr: makeStream() }), 2);
    assert.equal(JSON.parse(out2.toString()).reasonCode, 'unscripted_check_required');

    // Valid summary -> pass + stored in stamp
    const out3 = makeStream();
    assert.equal(runCli([
      '--project', dir, '--record-tier2', '--verdict', 'PASS', '--evidence', 'api cases',
      '--unscripted-check', 'Sent malformed payload with negative lat and verified 400 response',
    ], { run, stdout: out3, stderr: makeStream() }), 0);
    const t2 = JSON.parse(out3.toString()).tier2;
    assert.equal(t2.unscriptedCheck.required, true);
    assert.equal(t2.unscriptedCheck.summary, 'Sent malformed payload with negative lat and verified 400 response');

    // pretool-guard allows valid stamp
    const stampPath = seedPassingPreMergeStamp(dir, 'head111', { tier2: t2 });
    assert.equal(evaluatePreToolUse(mergePayload(dir), { run }).decision, 'allow');

    // Clearing summary in stamp denies merge
    const stamp = JSON.parse(readFileSync(stampPath, 'utf8'));
    stamp.tier2.unscriptedCheck.summary = '';
    writeFileSync(stampPath, JSON.stringify(stamp));
    const deny = evaluatePreToolUse(mergePayload(dir), { run });
    assert.equal(deny.decision, 'deny');
    assert.match(deny.reason, /unscripted_check_required/);

    // Non-matching file passes without --unscripted-check
    const otherRun = makeGitRun(dir, { changedFiles: ['tools/helper.mjs'] });
    const out4 = makeStream();
    assert.equal(runCli(['--project', dir, '--record-tier2', '--verdict', 'PASS', '--evidence', 'smoke'], { run: otherRun, stdout: out4, stderr: makeStream() }), 0);
    assert.equal(JSON.parse(out4.toString()).tier2.unscriptedCheck.required, false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// =========================================================================
// Full backward compatibility
// =========================================================================

test('configs omitting new guardrail fields behave identically to 6.15.0', () => {
  const dir = makeProject({
    VERSION: '1.1.0',
    '.agents/sdlc-hooks.json': JSON.stringify({ hooks: {} }),
  });
  try {
    const run = makeGitRun(dir, { changedFiles: ['src/app.js'] });
    const out = makeStream();
    assert.equal(runCli(['--project', dir, '--record-tier2', '--verdict', 'PASS', '--evidence', 'live ok'], { run, stdout: out, stderr: makeStream() }), 0);
    const t2 = JSON.parse(out.toString()).tier2;
    assert.equal(t2.motionVideo.required, false);
    assert.deepEqual(t2.liveSurfaces.required, []);
    assert.equal(t2.unscriptedCheck.required, false);
    seedPassingPreMergeStamp(dir, 'head111', { tier2: t2 });
    assert.equal(evaluatePreToolUse(mergePayload(dir), { run }).decision, 'allow');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
