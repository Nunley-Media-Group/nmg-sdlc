// The fallback replay audit: @SCN001 to @SCN006 (#660 AC1 to AC6, FR1 to FR5).
import { afterEach, describe, expect, it } from '@jest/globals';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { applySteeringPlan, createInitializePlan } from '../sdlc-steering.mjs';
import { main } from '../fallback-replay-audit.mjs';

const roots = [];
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });

const BASE_TIME = Date.parse('2026-11-01T00:00:00Z');
const ok = (stdout) => ({ status: 0, stdout, stderr: '' });
const USAGE = 'Usage: fallback-replay-audit.mjs [N] [--root DIR] [--out PATH]';

function git(root, ...args) {
  const result = spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  if (result.status !== 0) throw new Error(result.stderr || result.stdout);
  return result.stdout.trim();
}

/** A merged pull request of the fixture: its number, the paths its commit changes, and its merge time. */
function pr(number, paths) {
  return { number, paths, mergedAt: new Date(BASE_TIME + number * 60_000).toISOString() };
}

/** Changes a path: an existing file gets a newline appended (keeping JSON valid), a missing one is created. */
function touch(root, name) {
  const file = path.join(root, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (fs.existsSync(file)) fs.appendFileSync(file, '\n');
  else fs.writeFileSync(file, 'x\n');
}

/**
 * A committed project on `main` whose manifest declares `fallbackPaths`, followed by one commit per merged pull request.
 * Each commit is that pull request's merge commit; its changed paths are the pull request's `paths`.
 */
async function project({ fallbackPaths, pullRequests = [] }) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'nmg-660-replay-')));
  roots.push(root);
  fs.writeFileSync(path.join(root, '.gitignore'), '.nmg-sdlc/\n');
  await applySteeringPlan(root, createInitializePlan(root, { validations: [] }));
  const manifestPath = path.join(root, 'steering/manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  manifest.selection = { docPaths: ['docs/**'], fallbackPaths };
  fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  git(root, 'init', '-b', 'main');
  git(root, 'config', 'user.email', 'test@example.com');
  git(root, 'config', 'user.name', 'Test');
  git(root, 'config', 'commit.gpgsign', 'false');
  git(root, 'add', '.');
  git(root, 'commit', '-m', 'baseline');
  for (const pullRequest of pullRequests) {
    for (const name of pullRequest.paths) touch(root, name);
    git(root, 'add', '-A');
    git(root, 'commit', '-m', `change for #${pullRequest.number}`);
    pullRequest.oid = git(root, 'rev-parse', 'HEAD');
  }
  return root;
}

/** The `gh pr list --json` answer for fixture pull requests, in the order given. */
function listed(pullRequests) {
  return pullRequests.map((pullRequest) => ({
    number: pullRequest.number,
    title: `Change ${pullRequest.number}`,
    mergedAt: pullRequest.mergedAt,
    mergeCommit: { oid: pullRequest.oid },
  }));
}

/**
 * A runner that answers `gh` from the given answers and passes `git` through to the real git. Every call is recorded,
 * so a test can observe each command the audit ran.
 */
function runner({ prList }) {
  const calls = [];
  const run = (command, args, options = {}) => {
    calls.push({ command, args: [...args] });
    if (command === 'gh') {
      if (args[0] === 'repo') return ok(JSON.stringify({ defaultBranchRef: { name: 'main' } }));
      if (args[0] === 'pr') return prList(args);
      return { status: 1, stdout: '', stderr: `unexpected gh ${args.join(' ')}` };
    }
    const result = spawnSync(command, args, { cwd: options.cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    return { status: result.status ?? 1, stdout: result.stdout ?? '', stderr: result.stderr ?? '' };
  };
  return { calls, run };
}

/** Output sinks for `main`. */
function capture() {
  const out = [];
  const err = [];
  return { out, err, stdout: (text) => out.push(text), stderr: (text) => err.push(text) };
}

/**
 * Puts a `gh` first on PATH that answers `repo view` and `pr list` with the given JSON, for a run that uses the audit's
 * own runner (git stays the real git). Returns the function that restores PATH.
 */
function fakeGhOnPath({ repo, pullRequests }) {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'nmg-660-gh-'));
  roots.push(bin);
  fs.writeFileSync(path.join(bin, 'repo.json'), JSON.stringify(repo));
  fs.writeFileSync(path.join(bin, 'pr.json'), JSON.stringify(pullRequests));
  const script = path.join(bin, 'gh');
  fs.writeFileSync(script, `#!/bin/sh\ncase "$1" in\n  repo) cat "${bin}/repo.json" ;;\n  pr) cat "${bin}/pr.json" ;;\n  *) echo "unexpected gh $*" >&2; exit 1 ;;\nesac\n`);
  fs.chmodSync(script, 0o755);
  const previous = process.env.PATH;
  process.env.PATH = `${bin}${path.delimiter}${previous}`;
  return () => { process.env.PATH = previous; };
}

const reportPathOf = (root) => path.join(root, '.nmg-sdlc', 'fallback-replay.json');
const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));

/** Every tracked file's bytes, so a test can prove the audit changed none of them. */
function trackedSnapshot(root) {
  const files = git(root, 'ls-files').split('\n').filter(Boolean);
  return Object.fromEntries(files.map((file) => [file, fs.readFileSync(path.join(root, file), 'base64')]));
}

describe('fallback replay audit', () => {
  it('@SCN001 replays the 40 most recently merged pull requests by default', async () => {
    const pullRequests = Array.from({ length: 45 }, (_, index) => pr(101 + index, [`hooks/file-${index + 1}.ts`]));
    const root = await project({ fallbackPaths: ['hooks/**', '.gitignore'], pullRequests });
    // gh answers oldest first, so the audit must order the listing itself.
    const { calls, run } = runner({ prList: () => ok(JSON.stringify(listed(pullRequests).reverse())) });
    const io = capture();

    expect(await main([], { run, stdout: io.stdout, stderr: io.stderr, cwd: root })).toBe(0);

    const report = readJson(reportPathOf(root));
    expect(report.count).toBe(40);
    expect(report.replayed).toBe(40);
    const newestFirst = pullRequests.slice().reverse().slice(0, 40).map((entry) => entry.number);
    expect(report.pullRequests.map((entry) => entry.number)).toEqual(newestFirst);
    for (const entry of report.pullRequests) expect(Object.keys(entry.hits)).toEqual(['hooks/**']);
    const listing = calls.find((call) => call.command === 'gh' && call.args[0] === 'pr').args;
    expect(listing).toEqual(expect.arrayContaining(['--state', 'merged', '--base', 'main', '--limit', '120']));
  });

  it('@SCN002 replays the count argument and rejects a count that is not a positive whole number', async () => {
    const pullRequests = Array.from({ length: 10 }, (_, index) => pr(201 + index, [`hooks/f${index}.ts`]));
    const root = await project({ fallbackPaths: ['hooks/**'], pullRequests });
    const first = runner({ prList: () => ok(JSON.stringify(listed(pullRequests))) });
    expect(await main(['3'], { run: first.run, stdout: capture().stdout, stderr: capture().stderr, cwd: root })).toBe(0);
    expect(readJson(reportPathOf(root)).pullRequests.map((entry) => entry.number)).toEqual([210, 209, 208]);

    // Any other argument, such as an unknown option, is the same usage error.
    for (const argv of [['0'], ['-1'], ['abc'], ['--bogus']]) {
      fs.rmSync(reportPathOf(root), { force: true });
      const attempt = runner({ prList: () => ok(JSON.stringify(listed(pullRequests))) });
      const io = capture();
      expect(await main(argv, { run: attempt.run, stdout: io.stdout, stderr: io.stderr, cwd: root })).toBe(2);
      expect(io.err.join('')).toContain(USAGE);
      expect(attempt.calls).toEqual([]);
      expect(fs.existsSync(reportPathOf(root))).toBe(false);
    }
  });

  it.each([
    ['VERSION', ['VERSION'], 'yes'],
    ['.gitignore', ['.gitignore'], 'yes'],
    ['.github/workflows/**', ['.github/workflows/ci.yml'], 'yes'],
    ['steering/**', ['steering/snippets/notes.md'], 'yes'],
    ['docs/**', ['docs/decisions/0001.md'], 'yes'],
    ['steering/manifest.json', ['steering/manifest.json'], 'no'],
    ['hooks/**', ['hooks/register.ts'], 'no'],
    // One glob matched by a non-code and a code path: non-code-only needs every forcing path to be non-code.
    ['steering/**', ['steering/snippets/notes.md', 'steering/manifest.json'], 'no'],
  ])('@SCN003 groups a hit on %s by that glob with its non-code-only share (paths %j, non-code %s)', async (glob, changed, nonCode) => {
    const pullRequest = pr(301, changed);
    const root = await project({ fallbackPaths: [glob], pullRequests: [pullRequest] });
    const { run } = runner({ prList: () => ok(JSON.stringify(listed([pullRequest]))) });

    expect(await main([], { run, stdout: capture().stdout, stderr: capture().stderr, cwd: root })).toBe(0);

    const onlyNonCode = nonCode === 'yes' ? 1 : 0;
    expect(readJson(reportPathOf(root)).groups).toEqual([{
      glob,
      pullRequests: [301],
      hitCount: 1,
      nonCodeOnlyCount: onlyNonCode,
      nonCodeOnlyShare: onlyNonCode,
    }]);
  });

  it('@SCN004 writes the JSON report to the default or --out path and prints the table and hit line', async () => {
    const pullRequests = [pr(401, ['hooks/a.ts']), pr(402, ['.gitignore']), pr(403, ['hooks/b.ts', 'README.md'])];
    const root = await project({ fallbackPaths: ['hooks/**', '.gitignore'], pullRequests });
    // The default path runs with the audit's own runner: real git, and a gh on PATH that answers from the fixture.
    const restorePath = fakeGhOnPath({ repo: { defaultBranchRef: { name: 'main' } }, pullRequests: listed(pullRequests) });
    const defaultIo = capture();
    let defaultStatus;
    try {
      defaultStatus = await main([], { stdout: defaultIo.stdout, stderr: defaultIo.stderr, cwd: root });
    } finally {
      restorePath();
    }
    expect(defaultStatus).toBe(0);
    const { run } = runner({ prList: () => ok(JSON.stringify(listed(pullRequests))) });
    const report = readJson(reportPathOf(root));
    expect(Object.keys(report).sort()).toEqual(['count', 'defaultBranch', 'fallbackPaths', 'groups', 'hitPullRequests', 'pullRequests', 'replayed', 'schemaVersion']);
    expect(report).toMatchObject({
      schemaVersion: 1,
      count: 40,
      replayed: 3,
      defaultBranch: 'main',
      fallbackPaths: ['hooks/**', '.gitignore'],
      hitPullRequests: 3,
      groups: [
        { glob: 'hooks/**', pullRequests: [403, 401], hitCount: 2, nonCodeOnlyCount: 0, nonCodeOnlyShare: 0 },
        { glob: '.gitignore', pullRequests: [402], hitCount: 1, nonCodeOnlyCount: 1, nonCodeOnlyShare: 1 },
      ],
    });
    expect(report.pullRequests[0]).toEqual(expect.objectContaining({ number: 403, mergeCommit: pullRequests[2].oid }));
    expect(report.pullRequests[0].changedPaths.sort()).toEqual(['README.md', 'hooks/b.ts']);
    const table = defaultIo.out.join('');
    expect(table).toMatch(/^Fallback glob\s+Pull requests hit\s+Non-code-only\s+Non-code-only share$/m);
    expect(table).toMatch(/^hooks\/\*\*\s+2\s+0\s+0%$/m);
    expect(table).toMatch(/^\.gitignore\s+1\s+1\s+100%$/m);
    expect(table).toContain('3 of 3 replayed pull requests hit a fallback path.');

    const customOut = path.join(root, 'reports', 'replay.json');
    const customIo = capture();
    expect(await main(['--out', customOut], { run, stdout: customIo.stdout, stderr: customIo.stderr, cwd: root })).toBe(0);
    expect(readJson(customOut)).toEqual(report);
  });

  it('@SCN005 runs only git and gh reads and changes no tracked file, after success and after failure', async () => {
    const pullRequests = [pr(501, ['hooks/c.ts'])];
    const root = await project({ fallbackPaths: ['hooks/**'], pullRequests });
    const before = trackedSnapshot(root);

    const success = runner({ prList: () => ok(JSON.stringify(listed(pullRequests))) });
    expect(await main([], { run: success.run, stdout: capture().stdout, stderr: capture().stderr, cwd: root })).toBe(0);
    expect(new Set(success.calls.map((call) => call.command))).toEqual(new Set(['git', 'gh']));
    expect(trackedSnapshot(root)).toEqual(before);
    expect(git(root, 'status', '--porcelain')).toBe('');

    fs.rmSync(reportPathOf(root), { force: true });
    const failure = runner({ prList: () => ({ status: 1, stdout: '', stderr: 'HTTP 500' }) });
    expect(await main([], { run: failure.run, stdout: capture().stdout, stderr: capture().stderr, cwd: root })).toBe(1);
    expect(failure.calls.every((call) => call.command === 'git' || call.command === 'gh')).toBe(true);
    expect(trackedSnapshot(root)).toEqual(before);
    expect(git(root, 'status', '--porcelain')).toBe('');
  });

  it('@SCN006 exits 1 naming what could not be read and writes no report', async () => {
    const pullRequests = [pr(601, ['hooks/d.ts'])];
    const root = await project({ fallbackPaths: ['hooks/**'], pullRequests });

    const listFails = runner({ prList: () => ({ status: 1, stdout: '', stderr: 'HTTP 500' }) });
    const listIo = capture();
    expect(await main([], { run: listFails.run, stdout: listIo.stdout, stderr: listIo.stderr, cwd: root })).toBe(1);
    expect(listIo.err.join('')).toContain('could not read gh pr list');
    expect(fs.existsSync(reportPathOf(root))).toBe(false);

    const absent = 'a'.repeat(40);
    const missingCommit = runner({ prList: () => ok(JSON.stringify([{ number: 602, title: 'Gone', mergedAt: pullRequests[0].mergedAt, mergeCommit: { oid: absent } }])) });
    const absentIo = capture();
    expect(await main([], { run: missingCommit.run, stdout: absentIo.stdout, stderr: absentIo.stderr, cwd: root })).toBe(1);
    expect(absentIo.err.join('')).toContain(`could not read git history for #602 (${absent})`);
    expect(fs.existsSync(reportPathOf(root))).toBe(false);

    const noMergeCommit = runner({ prList: () => ok(JSON.stringify([{ number: 603, title: 'Unmerged', mergedAt: pullRequests[0].mergedAt, mergeCommit: null }])) });
    const noMergeIo = capture();
    expect(await main([], { run: noMergeCommit.run, stdout: noMergeIo.stdout, stderr: noMergeIo.stderr, cwd: root })).toBe(1);
    expect(noMergeIo.err.join('')).toContain('could not read git history for #603 (none)');
    expect(fs.existsSync(reportPathOf(root))).toBe(false);

    const notJson = runner({ prList: () => ok('not a list') });
    const notJsonIo = capture();
    expect(await main([], { run: notJson.run, stdout: notJsonIo.stdout, stderr: notJsonIo.stderr, cwd: root })).toBe(1);
    expect(notJsonIo.err.join('')).toContain('could not read gh pr list');
    expect(fs.existsSync(reportPathOf(root))).toBe(false);

    // Without the manifest the replay cannot name the fallback globs it matches, so the audit names it and stops.
    const bare = await project({ fallbackPaths: ['hooks/**'] });
    fs.rmSync(path.join(bare, 'steering/manifest.json'));
    const manifestIo = capture();
    expect(await main([], { run: runner({ prList: () => ok('[]') }).run, stdout: manifestIo.stdout, stderr: manifestIo.stderr, cwd: bare })).toBe(1);
    expect(manifestIo.err.join('')).toContain('could not read steering/manifest.json (steering_manifest_missing)');
    expect(fs.existsSync(reportPathOf(bare))).toBe(false);
  });
});
