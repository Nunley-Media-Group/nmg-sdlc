import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';

import { INTERACTIVE_ONLY_EXIT } from '../exercise-claude.mjs';
import { canRunHeadless, main, parseRunnerArgs, runCommandList, usage } from '../run-sdlc-commands.mjs';

let workdir;
beforeEach(() => {
  workdir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-sdlc-commands-'));
});
afterEach(() => {
  jest.restoreAllMocks();
  fs.rmSync(workdir, { recursive: true, force: true });
});

/** An injected `runCommand` that records each call and answers with `reply(message)`, which may throw. */
function stubRunner(reply = () => ({ text: 'ok' })) {
  const calls = [];
  const runCommand = async (options) => {
    calls.push(options);
    return reply(options.message);
  };
  return { calls, runCommand, messages: () => calls.map((call) => call.message) };
}

/** A fake `claude -p` child that answers each stream-json user frame with a successful result, as exercise-claude.test.mjs does. */
function fakeClaude(launches) {
  return (program, args, options) => {
    const launch = { program, cwd: options.cwd, frames: [] };
    launches.push(launch);
    const child = new EventEmitter();
    child.pid = undefined;
    child.exitCode = null;
    child.signalCode = null;
    child.stdin = new PassThrough();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.stdin.setEncoding('utf8');
    let input = '';
    child.stdin.on('data', (chunk) => {
      input += chunk;
      for (let end = input.indexOf('\n'); end >= 0; end = input.indexOf('\n')) {
        launch.frames.push(JSON.parse(input.slice(0, end)));
        input = input.slice(end + 1);
        child.stdout.write(`${JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: 'done' })}\n`);
      }
    });
    return child;
  };
}

function readRecords(dir) {
  return fs.readdirSync(dir).sort().map((name) => JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8')));
}

function makeProject() {
  const project = path.join(workdir, 'project');
  fs.mkdirSync(project, { recursive: true });
  return project;
}

describe('@SCN001 Commands run in order (#661 AC1)', () => {
  it('runs each listed command headless through runExercise in the project directory, one at a time, in list order', async () => {
    const project = makeProject();
    const launches = [];
    const values = parseRunnerArgs(['--cwd', project, '--', '/sdlc-execute #1', '/sdlc-status', '/sdlc-verify-code', '/sdlc-verify-full']);

    const summary = await runCommandList({ ...values, spawnProcess: fakeClaude(launches) });

    expect(launches.map((launch) => launch.frames[0].message.content[0].text)).toEqual([
      '/sdlc-execute #1', '/sdlc-status', '/sdlc-verify-code', '/sdlc-verify-full',
    ]);
    expect(launches.every((launch) => launch.program === 'claude' && launch.cwd === project)).toBe(true);
    expect(summary).toMatchObject({ ok: true, exitCode: 0 });
    expect(summary.results.map((result) => result.command)).toEqual([
      '/sdlc-execute #1', '/sdlc-status', '/sdlc-verify-code', '/sdlc-verify-full',
    ]);
  });
});

describe('@SCN002 One JSON result file per run (#661 AC2)', () => {
  it.each([
    ['without "--out"', () => [], (project) => path.join(project, '.nmg-sdlc', 'smoke-runs')],
    ['with "--out <dir>"', () => ['--out', path.join(workdir, 'results')], () => path.join(workdir, 'results')],
  ])('writes one JSON file per run under the default or --out directory when started %s', async (_label, extraArgs, directoryOf) => {
    const project = makeProject();
    let tick = 1_000;
    const now = () => (tick += 10);
    const stub = stubRunner(() => ({ text: 'status report' }));
    const values = parseRunnerArgs(['--cwd', project, ...extraArgs(), '--', '/sdlc-status']);

    const summary = await runCommandList({ ...values, runCommand: stub.runCommand, now });

    const directory = directoryOf(project);
    expect(summary.outDir).toBe(directory);
    const [file] = fs.readdirSync(directory);
    expect(file).toMatch(/^\d{4}-\d{2}-\d{2}T[\d-]+Z-01-sdlc-status\.json$/);
    expect(JSON.parse(fs.readFileSync(path.join(directory, file), 'utf8'))).toEqual({
      command: '/sdlc-status',
      status: 'passed',
      exitCode: 0,
      durationMs: 10,
      resultText: 'status report',
      startedAt: expect.any(String),
    });
  });

  // A malformed "--out" starts no run, so no result file or directory is written; the usage error is the failure side of this start option.
  it.each([
    ['with no directory', ['--out']],
    ['followed by "--" instead of a directory', ['--out', '--', '/sdlc-status']],
  ])('records no result file and exits 2 with the usage on stderr when "--out" is given %s', async (_label, outArgs) => {
    const project = makeProject();
    const stub = stubRunner();
    const stdout = jest.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const stderr = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);

    const code = await main(['--cwd', project, ...outArgs], { runCommand: stub.runCommand });

    expect(code).toBe(2);
    expect(stderr.mock.calls.map(([text]) => text).join('')).toBe(`--out requires a value\n${usage()}`);
    expect(stub.calls).toEqual([]);
    expect(stdout).not.toHaveBeenCalled();
    expect(fs.existsSync(path.join(project, '.nmg-sdlc'))).toBe(false);
  });
});

describe('@SCN003 Stop at the first failure (#661 AC3)', () => {
  it('records the second command as failed, never runs the third, and exits non-zero', async () => {
    const project = makeProject();
    const outDir = path.join(workdir, 'out');
    const stub = stubRunner((message) => {
      if (message === '/sdlc-verify-code') throw Object.assign(new Error('verification crashed'), { reasonCode: 'command_failed', text: 'verify failed' });
      return { text: 'ok' };
    });
    jest.spyOn(process.stdout, 'write').mockImplementation(() => true);

    const code = await main(['--cwd', project, '--out', outDir, '--', '/sdlc-status', '/sdlc-verify-code', '/sdlc-verify-full'], { runCommand: stub.runCommand });

    expect(stub.messages()).toEqual(['/sdlc-status', '/sdlc-verify-code']);
    expect(code).toBe(1);
    expect(JSON.parse(process.stdout.write.mock.calls[0][0])).toMatchObject({ ok: false, exitCode: 1 });
    const records = readRecords(outDir);
    expect(records.map((record) => [record.command, record.status, record.exitCode])).toEqual([
      ['/sdlc-status', 'passed', 0],
      ['/sdlc-verify-code', 'failed', 1],
    ]);
    expect(records[1]).toMatchObject({ reasonCode: 'command_failed', resultText: 'verify failed' });
  });
});

describe('@SCN004 Interactive-only commands are skipped (#661 AC4)', () => {
  it('records an interactive command that cannot run headless as interactive_only without launching it, then continues', async () => {
    const project = makeProject();
    const outDir = path.join(workdir, 'out');
    const stub = stubRunner();

    const summary = await runCommandList({
      cwd: project,
      out: outDir,
      commands: ['/sdlc-draft-issue', '/sdlc-execute #1', '/sdlc-status'],
      runCommand: stub.runCommand,
    });

    expect(canRunHeadless('/sdlc-draft-issue')).toBe(false);
    expect(canRunHeadless('/sdlc-execute #1')).toBe(true);
    expect(stub.messages()).toEqual(['/sdlc-execute #1', '/sdlc-status']);
    expect(summary).toMatchObject({ ok: true, exitCode: 0 });
    const [skipped] = readRecords(outDir);
    expect(skipped).toEqual({
      command: '/sdlc-draft-issue',
      status: 'interactive_only',
      exitCode: INTERACTIVE_ONLY_EXIT,
      durationMs: 0,
      resultText: 'Run /sdlc-draft-issue in the TUI.',
      reasonCode: 'headless_unsupported',
      startedAt: expect.any(String),
    });
  });

  it('records a runtime interactive_only refusal the same way and still runs the next command', async () => {
    const project = makeProject();
    const outDir = path.join(workdir, 'out');
    const stub = stubRunner((message) => {
      if (message === '/sdlc-execute #1') throw Object.assign(new Error('refused'), { reasonCode: 'interactive_only', exitCode: INTERACTIVE_ONLY_EXIT, text: 'Run /sdlc-execute in the TUI.\n' });
      return { text: 'ok' };
    });

    const summary = await runCommandList({
      cwd: project,
      out: outDir,
      commands: ['/sdlc-execute #1', '/sdlc-status'],
      runCommand: stub.runCommand,
    });

    expect(stub.messages()).toEqual(['/sdlc-execute #1', '/sdlc-status']);
    expect(summary).toMatchObject({ ok: true, exitCode: 0 });
    const [refused, status] = readRecords(outDir);
    expect(refused).toMatchObject({
      command: '/sdlc-execute #1',
      status: 'interactive_only',
      exitCode: INTERACTIVE_ONLY_EXIT,
      reasonCode: 'interactive_only',
      resultText: 'Run /sdlc-execute in the TUI.\n',
    });
    expect(status).toMatchObject({ command: '/sdlc-status', status: 'passed', exitCode: 0 });
  });
});

describe('@SCN005 All succeed (#661 AC5)', () => {
  it('exits zero when every listed command succeeds or is interactive_only', async () => {
    const project = makeProject();
    const stub = stubRunner();
    jest.spyOn(process.stdout, 'write').mockImplementation(() => true);

    const code = await main(
      ['--cwd', project, '--out', path.join(workdir, 'out'), '--', '/sdlc-status', '/sdlc-draft-issue', '/sdlc-verify-full'],
      { runCommand: stub.runCommand },
    );

    expect(code).toBe(0);
    expect(stub.messages()).toEqual(['/sdlc-status', '/sdlc-verify-full']);
  });
});
