import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  CLEARED_MARKER,
  MANIFEST_PATH,
  allocateBaselineSlot,
  buildSlotPath,
  checkWritebackGuard,
  clearBaseline,
  snapshotBaseline,
  validateBaselineSourceUri,
} from '../lib/stitch-baseline.mjs';
import { runCli } from '../stitch-baseline.mjs';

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

function makeFakeStitchServer(initialFiles = {}, { conflictOncePaths = new Set() } = {}) {
  const files = new Map();
  let seq = 1;
  for (const [k, v] of Object.entries(initialFiles)) {
    files.set(k, { content: v.content, etag: v.etag ?? `"e${seq++}"` });
  }
  const calls = [];
  const conflicted = new Set();

  const run = (cmd, args) => {
    calls.push({ cmd, args });
    if (cmd === 'git') return { status: 0, stdout: 'git@github.com:Nunley-Media-Group/demo.git\n' };
    if (cmd === 'gh') {
      const joined = args.join(' ');
      if (joined.includes('graphql')) throw new Error('GraphQL forbidden');
      if (joined.includes('dependencies/blocked_by') && args.includes('GET')) {
        return { status: 0, stdout: JSON.stringify([[]]) };
      }
      if (joined.includes('dependencies/blocked_by') && args.includes('POST')) {
        return { status: 0, stdout: JSON.stringify({}) };
      }
      const m = /issues\/(\d+)$/.exec(args.find((a) => /repos\/.*\/issues\/\d+$/.test(a)) ?? '');
      if (m) {
        const num = Number(m[1]);
        return { status: 0, stdout: JSON.stringify({ id: num * 10, number: num, state: 'open', title: `Issue ${num}` }) };
      }
      return { status: 0, stdout: JSON.stringify([]) };
    }
    if (cmd !== 'stitch') throw new Error(`Unexpected command ${cmd}`);
    if (args[0] === 'status') {
      return {
        status: 0,
        stdout: JSON.stringify({ authenticated: true, user: 'dev@example.com', experiments: { canvas: true }, canvas: { present: true } }),
      };
    }
    if (args[0] === 'get' && args[1] === 'file') {
      const target = args[2];
      const entry = files.get(target);
      if (!entry) {
        if (args.includes('--allow-missing')) {
          return { status: 0, stdout: JSON.stringify({ success: true, data: { path: target, missing: true } }) };
        }
        return { status: 1, stdout: JSON.stringify({ success: false, error: { code: 'NOT_FOUND', message: 'Missing' } }) };
      }
      return { status: 0, stdout: JSON.stringify({ success: true, data: { path: target, content: entry.content, etag: entry.etag } }) };
    }
    if (args[0] === 'copy' && args[1] === 'file') {
      const src = args[2];
      const dst = args[3];
      const entry = files.get(src);
      if (!entry) return { status: 1, stdout: JSON.stringify({ success: false, error: { code: 'NOT_FOUND', message: 'No src' } }) };
      const newEtag = `"copy-${seq++}"`;
      files.set(dst, { content: entry.content, etag: newEtag });
      return { status: 0, stdout: JSON.stringify({ success: true, data: { path: dst, etag: newEtag } }) };
    }
    if (args[0] === 'save' && args[1] === 'file') {
      const target = args[2];
      if (conflictOncePaths.has(target) && !conflicted.has(target)) {
        conflicted.add(target);
        return { status: 1, stdout: JSON.stringify({ success: false, error: { code: 'ETAG_CONFLICT', message: 'Stale etag' } }) };
      }
      const contentIdx = args.indexOf('--content');
      const fileIdx = args.indexOf('--file');
      const content = contentIdx !== -1 ? args[contentIdx + 1] : readFileSync(args[fileIdx + 1], 'utf8');
      const newEtag = `"save-${seq++}"`;
      files.set(target, { content, etag: newEtag });
      return { status: 0, stdout: JSON.stringify({ success: true, data: { path: target, etag: newEtag } }) };
    }
    throw new Error(`Unexpected stitch call: ${args.join(' ')}`);
  };

  return { files, calls, run };
}

function issueWithNode(number, nodeId, projectId = 'proj_1') {
  return {
    number,
    title: `Issue ${number}`,
    labels: ['enhancement'],
    milestone: null,
    body: `## Design Reference\n- Project ID: \`${projectId}\`\n| Node | Title | Link |\n| --- | --- | --- |\n| \`${nodeId}\` | Shared | https://stitch.google.com/projects/${projectId}?node-id=${nodeId} |\n`,
  };
}

test('validateBaselineSourceUri, buildSlotPath, and allocateBaselineSlot enforce bounded safe slots', () => {
  assert.equal(validateBaselineSourceUri('screens/home.html'), 'screens/home.html');
  assert.throws(() => validateBaselineSourceUri('../escape.html'), /safe relative path/);
  assert.throws(() => validateBaselineSourceUri('/etc/passwd'), /safe relative path/);
  assert.throws(() => validateBaselineSourceUri('.'), /safe relative path/);
  assert.throws(() => validateBaselineSourceUri('./'), /safe relative path/);
  assert.throws(() => validateBaselineSourceUri('manifest.json'), /manifest\.json/);
  assert.throws(() => validateBaselineSourceUri('screens/../manifest.json'), /safe relative path/);
  assert.throws(() => validateBaselineSourceUri('screens/../.baselines/screens/home.html'), /safe relative path/);
  assert.throws(() => validateBaselineSourceUri('.baselines/screens/home.html'), /must not already live under/);

  assert.equal(buildSlotPath('screens/home.html', 1), '.baselines/screens/home.html');
  assert.equal(buildSlotPath('screens/home.html', 2), '.baselines/slot-2/screens/home.html');
  assert.throws(() => buildSlotPath('screens/home.html', 0), /positive integer/);

  const slot1 = allocateBaselineSlot([], { ownerIssue: 1013, nodeId: 'node_x', sourceUri: 'screens/x.html' });
  assert.deepEqual({ slotPath: slot1.slotPath, reused: slot1.reused, slotExists: slot1.slotExists }, {
    slotPath: '.baselines/screens/x.html',
    reused: false,
    slotExists: false,
  });

  const active1 = { issueNumber: 1013, nodeId: 'node_x', sourceUri: 'screens/x.html', slotPath: '.baselines/screens/x.html', etag: '"e1"', status: 'active' };
  const reuse = allocateBaselineSlot([active1], { ownerIssue: 1013, nodeId: 'node_x', sourceUri: 'screens/x.html' });
  assert.equal(reuse.reused, true);
  assert.equal(reuse.slotPath, '.baselines/screens/x.html');

  const slot2 = allocateBaselineSlot([active1], { ownerIssue: 1021, nodeId: 'node_x', sourceUri: 'screens/x.html' });
  assert.equal(slot2.slotPath, '.baselines/slot-2/screens/x.html');
  assert.equal(slot2.slotExists, false);

  const active2 = { issueNumber: 1021, nodeId: 'node_x', sourceUri: 'screens/x.html', slotPath: '.baselines/slot-2/screens/x.html', etag: '"e2"', status: 'active' };
  assert.throws(
    () => allocateBaselineSlot([active1, active2], { ownerIssue: 1025, nodeId: 'node_x', sourceUri: 'screens/x.html', maxSlots: 2 }),
    (err) => err.reasonCode === 'baseline_slots_exhausted',
  );

  // Cleared slot 1 is reused before creating any extra file.
  const cleared1 = { ...active1, status: 'cleared', etag: null };
  const recycled = allocateBaselineSlot([cleared1, active2], { ownerIssue: 1025, nodeId: 'node_x', sourceUri: 'screens/x.html', maxSlots: 2 });
  assert.equal(recycled.slotPath, '.baselines/screens/x.html');
  assert.equal(recycled.slotExists, true);
});

test('AC3: snapshotBaseline is copy-on-write, rings cleanly across stacked issues, retries ETAG_CONFLICT, wires deps, and clears safely', () => {
  // 1. Non-colliding screen -> zero Stitch calls and zero files created
  const emptyServer = makeFakeStitchServer({ 'screens/x.html': { content: '<html>v1</html>', etag: '"e1"' } });
  const noCol = snapshotBaseline({
    projectRoot: '/repo',
    stitchProject: 'proj_1',
    issueNumber: 1021,
    nodeId: 'node_x',
    sourceUri: 'screens/x.html',
    openIssues: [issueWithNode(1021, 'node_x')],
    hasBinary: () => true,
    run: emptyServer.run,
  });
  assert.equal(noCol.ok, true);
  assert.equal(noCol.status, 'no_collision');
  assert.equal(noCol.copied, false);
  assert.equal(emptyServer.calls.filter((c) => c.cmd === 'stitch').length, 0);

  // 2. First collision (#1021 modifying screen owned by #1013) -> slot 1 + manifest + ETAG_CONFLICT retry + wireDeps
  const server = makeFakeStitchServer(
    { 'screens/x.html': { content: '<html>v1-1013</html>', etag: '"e1"' } },
    { conflictOncePaths: new Set([MANIFEST_PATH]) },
  );
  const snap1 = snapshotBaseline({
    projectRoot: '/repo',
    stitchProject: 'proj_1',
    issueNumber: 1021,
    nodeId: 'node_x',
    sourceUri: 'screens/x.html',
    openIssues: [issueWithNode(1013, 'node_x'), issueWithNode(1021, 'node_x')],
    wireDeps: true,
    hasBinary: () => true,
    run: server.run,
    now: () => '2026-12-27T19:00:00Z',
  });
  assert.equal(snap1.ok, true);
  assert.equal(snap1.status, 'snapshotted');
  assert.equal(snap1.ownerIssue, 1013);
  assert.equal(snap1.slotPath, '.baselines/screens/x.html');
  assert.equal(server.files.get('.baselines/screens/x.html').content, '<html>v1-1013</html>');
  assert.deepEqual(snap1.dependencyPlan, [{ issue: 1021, blockedBy: 1013 }]);
  assert.ok(snap1.wiredDeps?.applied.length === 1);

  // Re-running with unchanged source ETag is idempotent (reused, no extra copy).
  const reused = snapshotBaseline({
    projectRoot: '/repo',
    stitchProject: 'proj_1',
    issueNumber: 1021,
    nodeId: 'node_x',
    sourceUri: 'screens/x.html',
    openIssues: [issueWithNode(1013, 'node_x'), issueWithNode(1021, 'node_x')],
    hasBinary: () => true,
    run: server.run,
  });
  assert.equal(reused.status, 'reused');
  assert.equal(reused.copied, false);

  // 3. #1021 updates live screen to e2; #1025 snapshots -> allocates slot-2 for #1021 without clobbering #1013's e1 baseline!
  server.files.set('screens/x.html', { content: '<html>v2-1021</html>', etag: '"e2"' });
  const snap2 = snapshotBaseline({
    projectRoot: '/repo',
    stitchProject: 'proj_1',
    issueNumber: 1025,
    nodeId: 'node_x',
    sourceUri: 'screens/x.html',
    openIssues: [issueWithNode(1013, 'node_x'), issueWithNode(1021, 'node_x'), issueWithNode(1025, 'node_x')],
    hasBinary: () => true,
    run: server.run,
    now: () => '2026-12-27T19:05:00Z',
  });
  assert.equal(snap2.ok, true);
  assert.equal(snap2.ownerIssue, 1021);
  assert.equal(snap2.slotPath, '.baselines/slot-2/screens/x.html');
  assert.equal(server.files.get('.baselines/screens/x.html').content, '<html>v1-1013</html>');
  assert.equal(server.files.get('.baselines/slot-2/screens/x.html').content, '<html>v2-1021</html>');

  // 4. 4th stacked issue exceeds maxSlots=2 -> fails closed with baseline_slots_exhausted
  server.files.set('screens/x.html', { content: '<html>v3-1025</html>', etag: '"e3"' });
  const exhausted = snapshotBaseline({
    projectRoot: '/repo',
    stitchProject: 'proj_1',
    issueNumber: 1029,
    nodeId: 'node_x',
    sourceUri: 'screens/x.html',
    openIssues: [issueWithNode(1013, 'node_x'), issueWithNode(1021, 'node_x'), issueWithNode(1025, 'node_x')],
    hasBinary: () => true,
    run: server.run,
  });
  assert.equal(exhausted.ok, false);
  assert.equal(exhausted.reasonCode, 'baseline_slots_exhausted');

  // 5. Dry-run clear reports without mutating; real clear overwrites slot 1 with <!-- cleared -->
  const dryClear = clearBaseline({
    projectRoot: '/repo',
    stitchProject: 'proj_1',
    issueNumber: 1013,
    dryRun: true,
    hasBinary: () => true,
    run: server.run,
  });
  assert.equal(dryClear.status, 'dry_run');
  assert.equal(server.files.get('.baselines/screens/x.html').content, '<html>v1-1013</html>');

  const cleared = clearBaseline({
    projectRoot: '/repo',
    stitchProject: 'proj_1',
    issueNumber: 1013,
    hasBinary: () => true,
    run: server.run,
    now: () => '2026-12-27T19:10:00Z',
  });
  assert.equal(cleared.ok, true);
  assert.equal(cleared.status, 'cleared');
  assert.deepEqual(cleared.cleared, ['.baselines/screens/x.html']);
  assert.equal(server.files.get('.baselines/screens/x.html').content, CLEARED_MARKER);

  // Clearing again is an idempotent no-op
  const clearNoop = clearBaseline({
    projectRoot: '/repo',
    stitchProject: 'proj_1',
    issueNumber: 1013,
    hasBinary: () => true,
    run: server.run,
  });
  assert.equal(clearNoop.status, 'no_entries');

  // 6. Now #1029 can reuse the cleared slot 1 via save file (even with >16KB HTML using temp --file).
  const bigHtml = `<html>${'A'.repeat(20 * 1024)}</html>`;
  server.files.set('screens/x.html', { content: bigHtml, etag: '"e3-big"' });
  const recycledSnap = snapshotBaseline({
    projectRoot: '/repo',
    stitchProject: 'proj_1',
    issueNumber: 1029,
    nodeId: 'node_x',
    sourceUri: 'screens/x.html',
    openIssues: [issueWithNode(1021, 'node_x'), issueWithNode(1025, 'node_x')],
    hasBinary: () => true,
    run: server.run,
    now: () => '2026-12-27T19:15:00Z',
  });
  assert.equal(recycledSnap.ok, true);
  assert.equal(recycledSnap.slotPath, '.baselines/screens/x.html');
  assert.equal(server.files.get('.baselines/screens/x.html').content, bigHtml);
  assert.ok(server.calls.some((c) => c.cmd === 'stitch' && c.args[0] === 'save' && c.args.includes('--file')));
});

test('AC4: checkWritebackGuard blocks live overwrite on future issue ownership, --diverged, ETag drift, or unavailable REST API', () => {
  const server = makeFakeStitchServer({ 'screens/x.html': { content: '<html>v2</html>', etag: '"e2"' } });

  // Blocked when another open issue #1021 owns node_x
  const ownedBlock = checkWritebackGuard({
    projectRoot: '/repo',
    stitchProject: 'proj_1',
    issueNumber: 1013,
    nodeId: 'node_x',
    sourceUri: 'screens/x.html',
    pinnedEtag: '"e2"',
    openIssues: [issueWithNode(1013, 'node_x'), issueWithNode(1021, 'node_x')],
    hasBinary: () => true,
    run: server.run,
  });
  assert.equal(ownedBlock.allowed, false);
  assert.equal(ownedBlock.exitCode, 1);
  assert.equal(ownedBlock.target, 'baseline_only');
  assert.equal(ownedBlock.reasonCode, 'future_issue_owns_node');

  // Blocked when live ETag drifted from pinnedEtag
  const etagBlock = checkWritebackGuard({
    projectRoot: '/repo',
    stitchProject: 'proj_1',
    issueNumber: 1013,
    nodeId: 'node_x',
    sourceUri: 'screens/x.html',
    pinnedEtag: '"e1"',
    openIssues: [issueWithNode(1013, 'node_x')],
    hasBinary: () => true,
    run: server.run,
  });
  assert.equal(etagBlock.allowed, false);
  assert.equal(etagBlock.exitCode, 1);
  assert.equal(etagBlock.reasonCode, 'live_etag_diverged');

  // Blocked when explicit diverged flag is true
  const divBlock = checkWritebackGuard({
    projectRoot: '/repo',
    stitchProject: 'proj_1',
    issueNumber: 1013,
    nodeId: 'node_x',
    diverged: true,
    openIssues: [issueWithNode(1013, 'node_x')],
    hasBinary: () => true,
    run: server.run,
  });
  assert.equal(divBlock.allowed, false);
  assert.equal(divBlock.reasonCode, 'live_etag_diverged');

  // Fails closed when open GitHub issues cannot be fetched
  const ghErr = checkWritebackGuard({
    projectRoot: '/repo',
    stitchProject: 'proj_1',
    issueNumber: 1013,
    nodeId: 'node_x',
    hasBinary: () => true,
    run: () => ({ status: 1, stderr: 'no git remote' }),
  });
  assert.equal(ghErr.ok, false);
  assert.equal(ghErr.allowed, false);
  assert.equal(ghErr.reasonCode, 'open_issues_unavailable');

  // Allowed when only #1013 owns node_x and live ETag matches
  const allowed = checkWritebackGuard({
    projectRoot: '/repo',
    stitchProject: 'proj_1',
    issueNumber: 1013,
    nodeId: 'node_x',
    sourceUri: 'screens/x.html',
    pinnedEtag: '"e2"',
    openIssues: [issueWithNode(1013, 'node_x')],
    hasBinary: () => true,
    run: server.run,
  });
  assert.equal(allowed.ok, true);
  assert.equal(allowed.allowed, true);
  assert.equal(allowed.exitCode, 0);
  assert.equal(allowed.target, 'live');
});

test('stitch-baseline CLI supports --help, validates args, and reads --open-issues-json', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'stitch-baseline-cli-'));
  try {
    const out = makeStream();
    const err = makeStream();
    assert.equal(runCli(['--help'], { stdout: out, stderr: err }), 0);
    assert.match(out.toString(), /stitch-baseline\.mjs/);
    assert.equal(runCli([], { stdout: out, stderr: err }), 2);
    assert.equal(runCli(['bogus'], { stdout: out, stderr: err }), 2);
    assert.equal(runCli(['snapshot'], { stdout: out, stderr: err }), 2);
    assert.equal(runCli(['clear'], { stdout: out, stderr: err }), 2);
    assert.equal(runCli(['check-writeback'], { stdout: out, stderr: err }), 2);

    const issuesPath = path.join(dir, 'issues.json');
    writeFileSync(issuesPath, JSON.stringify([issueWithNode(1021, 'node_shared')]));
    const wbOut = makeStream();
    assert.equal(
      runCli(
        ['check-writeback', '--project', dir, '--stitch-project', 'proj_1', '--issue', '1013', '--node', 'node_shared', '--open-issues-json', issuesPath, '--json'],
        { cwd: dir, stdout: wbOut, stderr: err, hasBinary: () => false },
      ),
      1,
    );
    assert.equal(JSON.parse(wbOut.toString()).reasonCode, 'future_issue_owns_node');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('review regressions: preserved baselines, concurrent slot conflict, clear safety, retries, corrupt manifest, wireDeps env/timeout, and fail-closed writeback', () => {
  // 1. Preserves existing active owner baseline instead of clobbering when live moved ahead
  const preserveServer = makeFakeStitchServer({ 'screens/x.html': { content: '<html>v1</html>', etag: '"e1"' } });
  const first = snapshotBaseline({
    projectRoot: '/repo',
    stitchProject: 'proj_1',
    issueNumber: 1021,
    nodeId: 'node_x',
    sourceUri: 'screens/x.html',
    openIssues: [issueWithNode(1013, 'node_x'), issueWithNode(1021, 'node_x')],
    hasBinary: () => true,
    run: preserveServer.run,
  });
  assert.equal(first.status, 'snapshotted');
  preserveServer.files.set('screens/x.html', { content: '<html>v2</html>', etag: '"e2"' });
  const preserved = snapshotBaseline({
    projectRoot: '/repo',
    stitchProject: 'proj_1',
    issueNumber: 1021,
    nodeId: 'node_x',
    sourceUri: 'screens/x.html',
    openIssues: [issueWithNode(1013, 'node_x'), issueWithNode(1021, 'node_x')],
    hasBinary: () => true,
    run: preserveServer.run,
  });
  assert.equal(preserved.ok, true);
  assert.equal(preserved.status, 'preserved');
  assert.equal(preserved.copied, false);
  assert.equal(preserveServer.files.get('.baselines/screens/x.html').content, '<html>v1</html>');

  // 2. Dry-run snapshot does not mutate Stitch files
  const dryServer = makeFakeStitchServer({ 'screens/x.html': { content: '<html>v1</html>', etag: '"e1"' } });
  const drySnap = snapshotBaseline({
    projectRoot: '/repo',
    stitchProject: 'proj_1',
    issueNumber: 1021,
    nodeId: 'node_x',
    sourceUri: 'screens/x.html',
    openIssues: [issueWithNode(1013, 'node_x')],
    dryRun: true,
    hasBinary: () => true,
    run: dryServer.run,
  });
  assert.equal(drySnap.status, 'dry_run');
  assert.equal(dryServer.files.has('.baselines/screens/x.html'), false);

  // 3. ALREADY_EXISTS fallback + slot ETAG_CONFLICT retry + wireDeps forwards env.GH_HOST and timeoutMs
  let slotConflicted = false;
  let manifestSaves = 0;
  const ghOptsSeen = [];
  const edgeRun = (cmd, args, opts) => {
    if (cmd === 'git') return { status: 0, stdout: 'https://git.corp.example.com/org/repo.git\n' };
    if (cmd === 'gh') {
      ghOptsSeen.push({ args, opts });
      if (args.includes('dependencies/blocked_by') && args.includes('GET')) return { status: 0, stdout: JSON.stringify([[]]) };
      if (args.includes('dependencies/blocked_by') && args.includes('POST')) return { status: 0, stdout: JSON.stringify({}) };
      const m = /issues\/(\d+)$/.exec(args.find((a) => /repos\/.*\/issues\/\d+$/.test(a)) ?? '');
      if (m) return { status: 0, stdout: JSON.stringify({ id: Number(m[1]) * 10, number: Number(m[1]), state: 'open', title: 'T' }) };
      return { status: 0, stdout: '[]' };
    }
    if (args[0] === 'status') return { status: 0, stdout: JSON.stringify({ authenticated: true }) };
    if (args[0] === 'get' && args[1] === 'file') {
      if (args[2] === 'screens/x.html') return { status: 0, stdout: JSON.stringify({ success: true, data: { content: '<html/>', etag: '"e1"' } }) };
      if (args[2] === '.baselines/screens/x.html') return { status: 0, stdout: JSON.stringify({ success: true, data: { content: 'old', etag: '"s1"' } }) };
      return { status: 0, stdout: JSON.stringify({ success: true, data: { missing: true } }) };
    }
    if (args[0] === 'copy') return { status: 1, stdout: JSON.stringify({ success: false, error: { code: 'ALREADY_EXISTS', message: 'exists' } }) };
    if (args[0] === 'save' && args[2] === '.baselines/screens/x.html') {
      if (!slotConflicted) {
        slotConflicted = true;
        return { status: 1, stdout: JSON.stringify({ success: false, error: { code: 'ETAG_CONFLICT', message: 'stale' } }) };
      }
      return { status: 0, stdout: JSON.stringify({ success: true, data: { etag: '"s2"' } }) };
    }
    if (args[0] === 'save' && args[2] === MANIFEST_PATH) {
      manifestSaves += 1;
      return { status: 0, stdout: JSON.stringify({ success: true, data: { etag: '"m1"' } }) };
    }
    throw new Error(`Unexpected ${cmd} ${args.join(' ')}`);
  };
  const fallbackSnap = snapshotBaseline({
    projectRoot: '/repo',
    stitchProject: 'proj_1',
    issueNumber: 1021,
    nodeId: 'node_x',
    sourceUri: 'screens/x.html',
    openIssues: [issueWithNode(1013, 'node_x')],
    wireDeps: true,
    timeoutSec: 12,
    env: { GH_HOST: 'git.corp.example.com' },
    hasBinary: () => true,
    run: edgeRun,
  });
  assert.equal(fallbackSnap.ok, true);
  assert.equal(slotConflicted, true);
  assert.equal(manifestSaves, 1);
  assert.ok(ghOptsSeen.some((g) => g.opts?.timeout === 12_000));
  assert.ok(ghOptsSeen.some((g) => g.opts?.env?.GH_HOST === 'git.corp.example.com'));

  // 4. Repeated ETAG_CONFLICT throws etag_conflict (not stitch_save_failed) + copy failure + unavailable CLI
  const repeatConflictRun = (_cmd, args) => {
    if (args[0] === 'status') return { status: 0, stdout: JSON.stringify({ authenticated: true }) };
    if (args[0] === 'get' && args[2] === 'screens/x.html') return { status: 0, stdout: JSON.stringify({ success: true, data: { content: '<html/>', etag: '"e1"' } }) };
    if (args[0] === 'get') return { status: 0, stdout: JSON.stringify({ success: true, data: { missing: true } }) };
    if (args[0] === 'copy') return { status: 0, stdout: JSON.stringify({ success: true, data: { etag: '"c1"' } }) };
    if (args[0] === 'save') return { status: 1, stdout: JSON.stringify({ success: false, error: { code: 'ETAG_CONFLICT', message: 'conflict' } }) };
    return { status: 0, stdout: '{}' };
  };
  const etagRes = snapshotBaseline({
    projectRoot: '/repo',
    stitchProject: 'proj_1',
    issueNumber: 1021,
    nodeId: 'node_x',
    sourceUri: 'screens/x.html',
    openIssues: [issueWithNode(1013, 'node_x')],
    hasBinary: () => true,
    run: repeatConflictRun,
  });
  assert.equal(etagRes.ok, false);
  assert.equal(etagRes.reasonCode, 'etag_conflict');

  const copyFailRes = snapshotBaseline({
    projectRoot: '/repo',
    stitchProject: 'proj_1',
    issueNumber: 1021,
    nodeId: 'node_x',
    sourceUri: 'screens/x.html',
    openIssues: [issueWithNode(1013, 'node_x')],
    hasBinary: () => true,
    run: (_cmd, args) => {
      if (args[0] === 'status') return { status: 0, stdout: JSON.stringify({ authenticated: true }) };
      if (args[0] === 'get' && args[2] === 'screens/x.html') return { status: 0, stdout: JSON.stringify({ success: true, data: { content: '<html/>', etag: '"e1"' } }) };
      if (args[0] === 'get') return { status: 0, stdout: JSON.stringify({ success: true, data: { missing: true } }) };
      return { status: 1, stdout: JSON.stringify({ success: false, error: { code: 'SERVER_ERROR', message: 'boom' } }) };
    },
  });
  assert.equal(copyFailRes.reasonCode, 'stitch_copy_failed');

  const unavailRes = snapshotBaseline({
    projectRoot: '/repo',
    stitchProject: 'proj_1',
    issueNumber: 1021,
    nodeId: 'node_x',
    sourceUri: 'screens/x.html',
    openIssues: [issueWithNode(1013, 'node_x')],
    hasBinary: () => false,
  });
  assert.equal(unavailRes.ok, false);
  assert.equal(unavailRes.reasonCode, 'unavailable');

  // 5. Concurrent manifest occupant triggers baseline_slot_conflict
  let manReads = 0;
  const raceRes = snapshotBaseline({
    projectRoot: '/repo',
    stitchProject: 'proj_1',
    issueNumber: 1021,
    nodeId: 'node_x',
    sourceUri: 'screens/x.html',
    openIssues: [issueWithNode(1013, 'node_x')],
    hasBinary: () => true,
    run: (_cmd, args) => {
      if (args[0] === 'status') return { status: 0, stdout: JSON.stringify({ authenticated: true }) };
      if (args[0] === 'get' && args[2] === 'screens/x.html') return { status: 0, stdout: JSON.stringify({ success: true, data: { content: '<html/>', etag: '"e1"' } }) };
      if (args[0] === 'get' && args[2] === MANIFEST_PATH) {
        manReads += 1;
        if (manReads === 1) return { status: 0, stdout: JSON.stringify({ success: true, data: { missing: true } }) };
        return {
          status: 0,
          stdout: JSON.stringify({
            success: true,
            data: {
              etag: '"m-race"',
              content: JSON.stringify({
                schemaVersion: 1,
                entries: [{ issueNumber: 9999, nodeId: 'node_other', sourceUri: 'screens/x.html', slotPath: '.baselines/screens/x.html', status: 'active' }],
              }),
            },
          }),
        };
      }
      if (args[0] === 'copy') return { status: 0, stdout: JSON.stringify({ success: true, data: { etag: '"c1"' } }) };
      return { status: 0, stdout: '{}' };
    },
  });
  assert.equal(raceRes.ok, false);
  assert.equal(raceRes.reasonCode, 'baseline_slot_conflict');

  // 5b. ALREADY_EXISTS after another issue claimed slot in manifest MUST NOT overwrite winner's file
  let existsManReads = 0;
  let overwroteWinner = false;
  const existsRaceRes = snapshotBaseline({
    projectRoot: '/repo',
    stitchProject: 'proj_1',
    issueNumber: 1021,
    nodeId: 'node_x',
    sourceUri: 'screens/x.html',
    openIssues: [issueWithNode(1013, 'node_x')],
    hasBinary: () => true,
    run: (_cmd, args) => {
      if (args[0] === 'status') return { status: 0, stdout: JSON.stringify({ authenticated: true }) };
      if (args[0] === 'get' && args[2] === 'screens/x.html') return { status: 0, stdout: JSON.stringify({ success: true, data: { content: '<html>STALE-B</html>', etag: '"e2"' } }) };
      if (args[0] === 'get' && args[2] === MANIFEST_PATH) {
        existsManReads += 1;
        if (existsManReads === 1) return { status: 0, stdout: JSON.stringify({ success: true, data: { missing: true } }) };
        return {
          status: 0,
          stdout: JSON.stringify({
            success: true,
            data: {
              etag: '"m-winner"',
              content: JSON.stringify({
                schemaVersion: 1,
                entries: [{ issueNumber: 9999, nodeId: 'node_winner', sourceUri: 'screens/x.html', slotPath: '.baselines/screens/x.html', etag: '"e1"', status: 'active' }],
              }),
            },
          }),
        };
      }
      if (args[0] === 'copy') return { status: 1, stdout: JSON.stringify({ success: false, error: { code: 'ALREADY_EXISTS', message: 'exists' } }) };
      if (args[0] === 'save') {
        overwroteWinner = true;
        return { status: 0, stdout: JSON.stringify({ success: true, data: { etag: '"s-bad"' } }) };
      }
      return { status: 0, stdout: '{}' };
    },
  });
  assert.equal(existsRaceRes.ok, false);
  assert.equal(existsRaceRes.reasonCode, 'baseline_slot_conflict');
  assert.equal(overwroteWinner, false);

  // 6. Corrupt manifest cases (invalid JSON, JSON array, empty existing file) and clearBaseline traversal rejection
  for (const badContent of ['{bad', '[]', '   ']) {
    const serverBad = makeFakeStitchServer({ [MANIFEST_PATH]: { content: badContent, etag: '"m1"' } });
    const res = clearBaseline({
      projectRoot: '/repo',
      stitchProject: 'proj_1',
      issueNumber: 1013,
      hasBinary: () => true,
      run: serverBad.run,
    });
    assert.equal(res.ok, false, `Expected manifest_corrupt for ${JSON.stringify(badContent)}`);
    assert.equal(res.reasonCode, 'manifest_corrupt');
  }
  const evilClearServer = makeFakeStitchServer({
    [MANIFEST_PATH]: {
      content: JSON.stringify({
        schemaVersion: 1,
        entries: [{ issueNumber: 1013, nodeId: 'node_x', sourceUri: 'screens/x.html', slotPath: '.baselines/../screens/live.html', status: 'active' }],
      }),
      etag: '"m1"',
    },
    'screens/live.html': { content: '<html>KEEP-ME</html>', etag: '"l1"' },
  });
  const evilClear = clearBaseline({
    projectRoot: '/repo',
    stitchProject: 'proj_1',
    issueNumber: 1013,
    hasBinary: () => true,
    run: evilClearServer.run,
  });
  assert.equal(evilClear.ok, false);
  assert.equal(evilClear.reasonCode, 'invalid_slot_path');
  assert.equal(evilClearServer.files.get('screens/live.html').content, '<html>KEEP-ME</html>');

  // 7. checkWritebackGuard fails closed when pinnedEtag cannot be verified, rejects empty stitchProject, ignores N/A
  const unverifCli = checkWritebackGuard({
    projectRoot: '/repo',
    stitchProject: 'proj_1',
    issueNumber: 1013,
    nodeId: 'node_x',
    sourceUri: 'screens/x.html',
    pinnedEtag: '"e1"',
    openIssues: [issueWithNode(1013, 'node_x')],
    hasBinary: () => false,
  });
  assert.equal(unverifCli.ok, false);
  assert.equal(unverifCli.allowed, false);
  assert.equal(unverifCli.exitCode, 1);
  assert.equal(unverifCli.reasonCode, 'live_etag_unverifiable');

  const unverifNullEtag = checkWritebackGuard({
    projectRoot: '/repo',
    stitchProject: 'proj_1',
    issueNumber: 1013,
    nodeId: 'node_x',
    sourceUri: 'screens/x.html',
    pinnedEtag: '"e1"',
    openIssues: [issueWithNode(1013, 'node_x')],
    hasBinary: () => true,
    run: (_cmd, args) =>
      args[0] === 'status'
        ? { status: 0, stdout: JSON.stringify({ authenticated: true }) }
        : { status: 0, stdout: JSON.stringify({ success: true, data: { missing: true } }) },
  });
  assert.equal(unverifNullEtag.reasonCode, 'live_etag_unverifiable');

  const emptyProj = checkWritebackGuard({
    projectRoot: '/repo',
    stitchProject: '',
    issueNumber: 1013,
    nodeId: 'node_x',
    openIssues: [issueWithNode(1013, 'node_x')],
  });
  assert.equal(emptyProj.exitCode, 2);
  assert.equal(emptyProj.reasonCode, 'invalid_argument');

  const naPinned = checkWritebackGuard({
    projectRoot: '/repo',
    stitchProject: 'proj_1',
    issueNumber: 1013,
    nodeId: 'node_x',
    sourceUri: 'screens/x.html',
    pinnedEtag: 'N/A',
    openIssues: [issueWithNode(1013, 'node_x')],
    hasBinary: () => false,
  });
  assert.equal(naPinned.ok, true);
  assert.equal(naPinned.allowed, true);
});
