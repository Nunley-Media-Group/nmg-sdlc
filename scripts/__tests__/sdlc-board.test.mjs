import { afterAll, describe, expect, it } from '@jest/globals';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { boardLines } from '../../src/execute-host.mjs';
import { HOST_STATE_ENV } from '../../src/heavy-pool.mjs';
import { runBoardCli, sdlcBoard } from '../sdlc-board.mjs';
import { enterMergeQueue, recordInFlight } from '../sdlc-shared-state.mjs';

const SCRIPT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'sdlc-board.mjs');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const temporary = [];

afterAll(() => {
  for (const dir of temporary) fs.rmSync(dir, { recursive: true, force: true });
});

/** A repository with a private host state directory, the issue worktrees, and a controller that has exited. */
function repository() {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'nmg-sdlc-board-')));
  temporary.push(base);
  const project = path.join(base, 'project');
  const host = path.join(base, 'host-state');
  const trees = { 686: path.join(base, 'wt-686'), 690: path.join(base, 'wt-690') };
  for (const dir of [project, host, ...Object.values(trees)]) fs.mkdirSync(dir, { recursive: true });
  execFileSync('git', ['init', '--quiet', project]);
  // A child that has exited leaves a process id that no live controller holds.
  const dead = spawnSync(process.execPath, ['-e', '']).pid;
  return { base, project, host, trees, dead, env: { ...process.env, [HOST_STATE_ENV]: host } };
}

describe('sdlc-board', () => {
  it('@SCN006 #687 the board script builds rows through the delivery snapshot', () => {
    const f = repository();
    const alive = process.pid;
    // In-flight records for issues 690 (dead controller) and 686 (live controller), with their update times.
    recordInFlight(f.project, { issue: 690, branch: '690-board', worktree: f.trees[690], stage: 'implement', pid: f.dead },
      { env: f.env, now: () => 1_000 });
    recordInFlight(f.project, { issue: 686, branch: '686-board', worktree: f.trees[686], stage: 'verify', pid: alive },
      { env: f.env, now: () => 2_000 });
    // The merge queue lists 690 then 686.
    enterMergeQueue(f.project, { issue: 690, branch: '690-board', worktree: f.trees[690], pid: alive }, { now: () => 1_000, env: f.env });
    enterMergeQueue(f.project, { issue: 686, branch: '686-board', worktree: f.trees[686], pid: alive }, { now: () => 2_000, env: f.env });
    // Two alive heavy-pool holders: one labelled for #686, one for #6860, which names another issue.
    fs.writeFileSync(path.join(f.host, 'config.json'), JSON.stringify({ heavyJobSlots: 2 }));
    fs.mkdirSync(path.join(f.host, 'heavy-jobs'));
    const holder = (label, projectRoot = null) => ({ schemaVersion: 1, pid: alive, label, projectRoot, startedAt: 1_700_000_000_000 });
    // The #686 holder runs in its worktree, so its project root is compared with the issue's worktree by realpath.
    fs.writeFileSync(path.join(f.host, 'heavy-jobs', 'slot-1.lock'), `${JSON.stringify(holder('implement #686', f.trees[686]))}\n`);
    fs.writeFileSync(path.join(f.host, 'heavy-jobs', 'slot-2.lock'), `${JSON.stringify(holder('implement #6860'))}\n`);

    const run = spawnSync(process.execPath, [SCRIPT, '--json'], { cwd: f.project, encoding: 'utf8', env: f.env });
    expect(run.status).toBe(0);
    const board = JSON.parse(run.stdout);
    expect(board.schemaVersion).toBe(1);
    expect(board.leftoverWorktrees).toEqual([]);
    expect(board.issues.map(({ issue, queuePosition, updatedAt, controllerAlive }) => ({ issue, queuePosition, updatedAt, controllerAlive })))
      .toEqual([
        { issue: 686, queuePosition: 2, updatedAt: 2_000, controllerAlive: true },
        { issue: 690, queuePosition: 1, updatedAt: 1_000, controllerAlive: false },
      ]);
    // Only the holder whose label names `#686` as a whole token is attached to issue 686.
    expect(board.issues[0].heavySlots).toEqual([{ slot: 1, label: 'implement #686' }]);
    expect(board.issues[1].heavySlots).toEqual([]);
    // The rows the pane draws from this board, a minute after the records' updates.
    expect(boardLines(board, 67_000)).toEqual([
      '#686 verify · queue 2 · updated 1m 05s ago · controller running · heavy slot 1 (implement #686)',
      '#690 implement · queue 1 · updated 1m 06s ago · controller not running',
    ]);
    // The same command line and board function, run in this process so the coverage gate records their lines: the
    // `--json` board, the usage errors, and an empty board outside a git repository.
    const printed = [];
    const stdout = { write: (text) => printed.push(text) };
    const stderr = { write: (text) => printed.push(text) };
    expect(runBoardCli(['--json'], { cwd: f.project, env: f.env, stdout })).toBe(0);
    expect(JSON.parse(printed.join(''))).toEqual(board);
    expect(runBoardCli([], { cwd: f.project, env: f.env, stderr })).toBe(2);
    expect(runBoardCli(['--bogus'], { cwd: f.project, env: f.env, stderr })).toBe(2);
    expect(printed.join('')).toContain('Usage: sdlc-board.mjs --json');
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'nmg-sdlc-board-outside-'));
    temporary.push(outside);
    expect(sdlcBoard(outside, { env: f.env })).toEqual({ schemaVersion: 1, issues: [], leftoverWorktrees: [] });
  });

  it('@SCN007 #687 documentation and steering name the board', () => {
    const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
    const product = fs.readFileSync(path.join(ROOT, 'steering', 'snippets', 'project-product.md'), 'utf8');
    const commands = readme.slice(readme.indexOf('## All public commands'))
      .split('\n').filter((line) => line.startsWith('| `/sdlc-board` |'));
    expect(commands).toHaveLength(1);
    expect(product).toContain('- A standalone or web workflow dashboard');
    expect(product).not.toContain('A visual workflow dashboard');
  });
});
