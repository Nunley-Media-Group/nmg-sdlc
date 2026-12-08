import { afterEach, describe, expect, it } from '@jest/globals';
import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createConnection } from 'node:net';
import { fileURLToPath, pathToFileURL } from 'node:url';

import {
  awaitSession, decideSession, fileSupervisor, removeSessionDirectory, resultLines, SESSION_LOST, sessionDirectory,
  sessionWatchdog, superviseExecute,
} from '../sdlc-execute-supervisor.mjs';
import { headlessHold, headlessHoldNotice, validateHostRequest } from '../../src/execute-host.mjs';
import { enterMergeQueue, listMergeQueue } from '../sdlc-shared-state.mjs';
import { STAGE_MODEL_DEFAULTS, STAGE_MODELS_PATH } from '../sdlc-models.mjs';

const EXECUTE = fileURLToPath(new URL('../sdlc-execute.mjs', import.meta.url));
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const REPORT = /^NMG_SDLC_EXECUTE_REPORT: session ([0-9a-f-]{36}) seq (\d+) \((\w+) report for #42 (\w+)\)$/m;
const SESSION_LINE = /^NMG_SDLC_EXECUTE_SESSION: ([0-9a-f-]{36})$/m;
const CLAUDE_HEARTBEAT = 'fixture-claude-session';
const posix = process.platform === 'win32' ? describe.skip : describe;

const fixtures = [];
const tempDirs = [];
const pause = () => new Promise((resolve) => setTimeout(resolve, 20));

async function until(read, detail) {
  const deadline = Date.now() + 20_000;
  for (;;) {
    const value = read();
    if (value) return value;
    if (Date.now() >= deadline) throw new Error(`Did not observe ${detail}`);
    await pause();
  }
}

function alive(pid) {
  try { process.kill(pid, 0); return true; } catch (error) {
    if (error.code === 'ESRCH') return false;
    throw error;
  }
}

// A pid that is absent or no longer running.
const gone = (pid) => pid === null || pid === undefined || !alive(pid);

function sendSignal(pid, sig) {
  try { process.kill(pid, sig); } catch (error) {
    if (error.code !== 'ESRCH') throw error;
  }
}

function descendantTree(rootPid) {
  const snapshot = spawnSync('ps', ['-axo', 'pid=,ppid='], { encoding: 'utf8' });
  if (snapshot.status !== 0) throw new Error(snapshot.stderr);
  const parents = snapshot.stdout.trim().split('\n').map((line) => line.trim().split(/\s+/).map(Number));
  const owned = new Set([rootPid]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const [pid, ppid] of parents) {
      if (owned.has(ppid) && !owned.has(pid)) {
        owned.add(pid);
        changed = true;
      }
    }
  }
  return [...owned];
}

async function refusesConnection(port) {
  return new Promise((resolve) => {
    const socket = createConnection({ host: '127.0.0.1', port });
    socket.once('connect', () => { socket.destroy(); resolve(false); });
    socket.once('error', (error) => {
      socket.destroy();
      resolve(error.code === 'ECONNREFUSED');
    });
  });
}

function git(cwd, args) {
  const result = spawnSync('git', args, {
    cwd, encoding: 'utf8', env: {
      ...process.env, GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 'test@example.com',
      GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 'test@example.com',
    },
  });
  if (result.status !== 0) throw new Error(result.stderr);
  return result.stdout.trim();
}

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

function writeAtomic(file, value) {
  const temporary = `${file}.${process.pid}.${randomUUID()}.tmp`;
  fs.writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`);
  fs.renameSync(temporary, file);
}

function tempDir() {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sdlc-session-')));
  tempDirs.push(dir);
  return dir;
}

function sessionDirsOf(root) {
  try {
    return fs.readdirSync(path.join(root, '.nmg-sdlc', 'execute')).filter((name) => UUID.test(name));
  } catch { return []; }
}

// The one session directory a fixture root holds, or null once it has been removed.
function sessionDirOf(root) {
  const [session] = sessionDirsOf(root);
  return session ? path.join(root, '.nmg-sdlc', 'execute', session) : null;
}

function requestNumbers(dir) {
  try {
    return fs.readdirSync(dir).map((name) => Number(/^request-([1-9]\d*)\.json$/.exec(name)?.[1]))
      .filter(Number.isSafeInteger);
  } catch { return []; }
}

// Every request the controller or supervisor wrote into a session directory that still exists.
function requestsOf(dir) {
  return requestNumbers(dir).map((n) => readJson(path.join(dir, `request-${n}.json`))).filter(Boolean);
}

// The agent ids a session directory asks to stop.
const stopsIn = (dir) => requestsOf(dir).filter((request) => request.kind === 'stop').map((request) => request.agentId);

const workerStarted = (value) => {
  const dir = sessionDirOf(value.root);
  return dir !== null && fs.existsSync(path.join(dir, 'worker.json'));
};

// The hooks module, in-process: it answers each request the controller writes into the session directory,
// keeps the session heartbeat (host.json) fresh, and writes each stage subagent's handoff when it settles.
// Modes: `running` keeps the subagent working; `reports` settles each subagent one second after spawn,
// with a failed implement handoff; `stall` never answers a spawn request. A `paused` responder writes no
// heartbeat and answers nothing until it is unpaused, as the hooks module's bridge does before supervise returns.
function startResponder(root, { mode, denyStop, paused = false }) {
  const responder = { spawns: [], stops: [], invalid: [], other: [], handled: new Set(), flips: [], attempts: 0, paused };
  const answer = (dir, session, n, fields) => writeAtomic(path.join(dir, `response-${n}.json`),
    { schemaVersion: 1, session, n, ...fields });
  const writeAgent = (dir, agentId, status, at) => writeAtomic(path.join(dir, `agent-${agentId}.json`), {
    schemaVersion: 1, agentId, status, toolCalls: [], latestText: '', lastActivityAt: at, turns: [], stopped: false, updatedAt: at,
  });
  const serve = (dir, session, n, request) => {
    const verdict = validateHostRequest(request);
    if (!verdict.ok) {
      responder.invalid.push(request);
      answer(dir, session, n, { ok: false, deny: verdict.deny });
      return;
    }
    if (request.kind === 'spawn') {
      responder.spawns.push(request);
      if (mode === 'stall') return;
      const agentId = `agent-${n}`;
      const at = Date.now();
      writeAgent(dir, agentId, 'running', at);
      if (mode === 'reports') {
        responder.attempts += 1;
        responder.flips.push({ dir, agentId, request, attempt: responder.attempts, at: at + 1000 });
      }
      answer(dir, session, n, { ok: true, agentId });
    } else if (request.kind === 'stop') {
      responder.stops.push(request);
      answer(dir, session, n, denyStop ? { ok: false, deny: 'nmg-sdlc: stop refused by fixture' } : { ok: true });
    } else {
      responder.other.push(request);
      answer(dir, session, n, { ok: true });
    }
  };
  const tick = () => {
    if (responder.paused) return;
    for (const session of sessionDirsOf(root)) {
      const dir = path.join(root, '.nmg-sdlc', 'execute', session);
      try {
        writeAtomic(path.join(dir, 'host.json'), { schemaVersion: 1, claudeSessionId: CLAUDE_HEARTBEAT, at: Date.now() });
        for (const n of requestNumbers(dir)) {
          const key = `${session}:${n}`;
          if (responder.handled.has(key)) continue;
          const request = readJson(path.join(dir, `request-${n}.json`));
          if (!request) continue;
          responder.handled.add(key);
          serve(dir, session, n, request);
        }
      } catch { /* the session directory ended while it was being served */ }
    }
    const now = Date.now();
    const due = responder.flips.filter((flip) => flip.at <= now);
    responder.flips = responder.flips.filter((flip) => flip.at > now);
    for (const flip of due) {
      try {
        const { request } = flip;
        const handoffs = path.join(request.cwd, '.nmg-sdlc', 'handoffs');
        fs.mkdirSync(handoffs, { recursive: true });
        writeAtomic(path.join(handoffs, `${request.issue}-${request.step}.json`), {
          schemaVersion: 1, issue: request.issue, step: request.step, status: 'failed', intervention: false,
          summary: `attempt ${flip.attempt}`, artifacts: [], next: request.step, reasonCode: 'tests_failed',
        });
        writeAgent(flip.dir, flip.agentId, 'idle', Date.now());
      } catch { /* the session directory ended before the subagent settled */ }
    }
  };
  responder.timer = setInterval(() => {
    try { tick(); } catch { /* keep serving */ }
  }, 20);
  responder.stop = () => clearInterval(responder.timer);
  return responder;
}

async function fixture({ mode = 'running', denyStop = false, ghAuthFails = false, inheritedPipes = false,
  holdBootstrap = false, startupFailure = false, probePeer = false, ancestorModule = false,
  claudeSession = null, waitSeconds = 540, checkIn = null, bridgeAfterSupervise = false, ghHangs = false,
  session = null, inProcess = false } = {}) {
  // An ancestor `"type": "module"` package.json (as a system temporary directory may hold) must not
  // change how the extensionless fixture commands load.
  const parent = ancestorModule ? fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sdlc-module-'))) : null;
  if (parent) fs.writeFileSync(path.join(parent, 'package.json'), '{"type":"module"}\n');
  const root = parent ? path.join(parent, 'project')
    : fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sdlc-cancel-')));
  fs.mkdirSync(root, { recursive: true });
  const runtime = path.join(root, '.nmg-sdlc');
  const bin = path.join(runtime, 'bin');
  fs.mkdirSync(bin, { recursive: true });
  fs.writeFileSync(path.join(bin, 'package.json'), '{"type":"commonjs"}\n');
  const spec = path.join(root, 'specs/42-ship-it');
  fs.mkdirSync(spec, { recursive: true });
  for (const file of ['requirements.md', 'design.md', 'tasks.md', 'feature.gherkin']) {
    fs.writeFileSync(path.join(spec, file), '**Issue**: #42\n**Status**: Approved\n');
  }
  fs.writeFileSync(path.join(root, '.gitignore'), '.nmg-sdlc/\n');
  // The project commits its stage configuration, so controller output carries no missing-file warning.
  fs.mkdirSync(path.join(root, path.dirname(STAGE_MODELS_PATH)), { recursive: true });
  fs.writeFileSync(path.join(root, STAGE_MODELS_PATH), `${JSON.stringify(STAGE_MODEL_DEFAULTS, null, 2)}\n`);
  git(root, ['init', '-b', 'main']);
  git(root, ['add', '.gitignore', STAGE_MODELS_PATH]);
  git(root, ['commit', '-m', 'chore: baseline']);
  git(root, ['checkout', '-b', '42-ship-it']);
  git(root, ['add', 'specs']);
  git(root, ['commit', '-m', 'fixture']);
  const origin = path.join(runtime, 'origin.git');
  git(root, ['init', '--bare', origin]);
  git(root, ['remote', 'add', 'origin', origin]);
  // The default branch is published on origin behind the issue branch, as a real repository has it.
  git(root, ['push', 'origin', 'main']);
  git(root, ['push', '-u', 'origin', '42-ship-it']);
  // Uncommitted partial work makes the controller dispatch the implement subagent.
  fs.writeFileSync(path.join(root, 'partial.txt'), 'in progress\n');

  const leasePath = path.join(runtime, 'controller.lock');
  const supervisorPath = path.join(runtime, 'supervisor.json');
  const bootstrapReady = path.join(runtime, 'bootstrap-ready');
  const bootstrapRelease = path.join(runtime, 'bootstrap-release');
  const controllerStarted = path.join(runtime, 'controller-started.json');
  const descendantPath = path.join(runtime, 'descendant.pid');
  const peerRefused = path.join(runtime, 'peer-refused');
  const extraClosed = path.join(runtime, 'extra-closed');
  const ghHung = path.join(runtime, 'gh-hung');

  const preload = path.join(bin, 'controller-fixture.mjs');
  fs.writeFileSync(preload, `
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { createConnection } from 'node:net';
if (process.argv[2] === 'bootstrap') {
  if (${holdBootstrap}) {
    const hold = setInterval(() => {
      if (fs.existsSync(${JSON.stringify(bootstrapRelease)})) clearInterval(hold);
    }, 20);
    process.once('disconnect', () => fs.writeFileSync(${JSON.stringify(bootstrapReady)}, String(process.pid)));
  }
  if (${probePeer}) {
    const port = Number(process.env.SDLC_EXECUTE_BRIDGE_PORT);
    await new Promise((resolve, reject) => {
      const intruder = createConnection({ host: '127.0.0.1', port });
      intruder.once('error', reject);
      intruder.once('connect', () => intruder.write(JSON.stringify({ type: 'authenticate', nonce: 'wrong' })+'\\n'));
      intruder.once('data', () => reject(new Error('Unauthenticated peer was accepted')));
      intruder.once('close', () => {
        fs.writeFileSync(${JSON.stringify(peerRefused)}, '');
        resolve();
      });
    });
    const extra = createConnection({ host: '127.0.0.1', port });
    extra.on('error', () => {});
    extra.once('close', () => fs.writeFileSync(${JSON.stringify(extraClosed)}, ''));
  }
}
if (process.argv[2] === 'supervisor') {
  fs.writeFileSync(${JSON.stringify(supervisorPath)}, JSON.stringify({
    pid: process.pid, bootstrapPid: process.ppid, port: Number(process.env.SDLC_EXECUTE_BRIDGE_PORT),
  }));
  if (${startupFailure}) process.exit(17);
}
if (process.argv[2] === 'controller') {
  fs.writeFileSync(${JSON.stringify(controllerStarted)}, JSON.stringify({
    pid: process.pid, supervisorPid: process.ppid,
    bridgeSecretsPresent: ['SDLC_EXECUTE_BRIDGE_PORT', 'SDLC_EXECUTE_BRIDGE_NONCE'].some(key => key in process.env),
  }));
  // An owned descendant of the controller, as a stage command would be; it shares the controller's process group.
  const descendant = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {
    stdio: ${inheritedPipes} ? ['ignore', 'inherit', 'inherit'] : 'ignore',
  });
  // Unreferenced, so a controller that ends on its own (no worker to wait for) is not held open by its descendant.
  descendant.unref();
  fs.writeFileSync(${JSON.stringify(descendantPath)}, String(descendant.pid));
}
`);
  const command = (name, content) => {
    const file = path.join(bin, name);
    fs.writeFileSync(file, `#!/usr/bin/env node\n${content}`);
    fs.chmodSync(file, 0o755);
  };
  // A hanging `gh pr list` holds the controller in a synchronous step, with its lease, where it checks no heartbeat.
  command('gh', `const args = process.argv.slice(2);
if (${ghHangs} && args[0] === 'pr' && args[1] === 'list') {
  require('node:fs').writeFileSync(${JSON.stringify(ghHung)}, '');
  setInterval(() => {}, 1000);
  return;
}
const out = value => { console.log(typeof value === 'string' ? value : JSON.stringify(value)); process.exit(0); };
if (args[0] === 'auth') process.exit(1);
if (args[0] === 'api' && args[1] === 'user') { if (${ghAuthFails}) process.exit(1); out('octocat'); }
if (args[0] === 'repo') out(args.includes('--jq') ? 'main' : {nameWithOwner:'acme/widgets'});
if (args[0] === 'api' && args.includes('--paginate')) out([[]]);
if (args[0] === 'pr' && args[1] === 'list') out([]);
if (args[0] === 'api') out({id:4200,number:42,state:'open',title:'Ship It',repository_url:'https://api.github.com/repos/acme/widgets'});
if (args[0] === 'issue' && args.some(arg => arg.includes('labels'))) out({number:42,labels:[{name:'spec-created'}]});
if (args[0] === 'issue') out({title:'Ship It'});
throw new Error('Unexpected gh command: '+args.join(' '));\n`);

  const childEnv = {
    ...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH}`,
    NODE_OPTIONS: `${process.env.NODE_OPTIONS || ''} --import=${pathToFileURL(preload).href}`,
  };
  // Only the fixture's own Claude session id reaches the launcher; an ambient one must not leak in.
  delete childEnv.NMG_SDLC_CLAUDE_SESSION_ID;
  delete childEnv.NMG_SDLC_EXECUTE_SESSION;
  if (claudeSession) childEnv.NMG_SDLC_CLAUDE_SESSION_ID = claudeSession;

  const responder = startResponder(root, { mode, denyStop, paused: bridgeAfterSupervise });
  const args = ['supervise', ...(session ? ['--session', session] : []),
    ...(checkIn ? ['--check-in-seconds', String(checkIn)] : []),
    '--wait-seconds', String(waitSeconds), '#42'];
  // An in-process fixture is driven by the test's own `superviseExecute` call, so no CLI child is started for it.
  const child = inProcess ? { pid: null, exitCode: 0, signalCode: null }
    : spawn('node', [EXECUTE, ...args], { cwd: root, detached: true, stdio: ['ignore', 'pipe', 'pipe'], env: childEnv });
  let stdout = '';
  let stderr = '';
  if (!inProcess) {
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
  }
  const done = inProcess ? Promise.resolve(null) : new Promise((resolve) => child.once('close', (code, exitSignal) => {
    // The hooks module starts its bridge once the supervise call has returned its session line.
    responder.paused = false;
    resolve({ code, signal: exitSignal, stdout, stderr });
  }));
  const value = {
    root, parent, childEnv, runtime, child, done, responder, foreign: null,
    leasePath, supervisorPath, bootstrapReady, bootstrapRelease, controllerStarted, descendantPath,
    peerRefused, extraClosed, ghHung,
    sessionDir: () => sessionDirOf(root),
    controllerPid: () => readJson(controllerStarted)?.pid ?? null,
    descendantPid: () => {
      try { return Number(fs.readFileSync(descendantPath, 'utf8')); } catch { return null; }
    },
  };
  fixtures.push(value);
  return value;
}

const cli = (value, args) => new Promise((resolve) => {
  const child = spawn('node', [EXECUTE, ...args], { cwd: value.root, stdio: ['ignore', 'pipe', 'pipe'], env: value.childEnv });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (chunk) => { stdout += chunk; });
  child.stderr.on('data', (chunk) => { stderr += chunk; });
  child.once('close', (code) => resolve({ code, stdout, stderr }));
});

function cliSync(cwd, args) {
  const response = spawnSync('node', [EXECUTE, ...args], { cwd, encoding: 'utf8' });
  return { code: response.status, stdout: response.stdout, stderr: response.stderr };
}

const reportOf = (stdout) => {
  const header = REPORT.exec(stdout);
  if (!header) throw new Error(`no report in: ${stdout}`);
  return { session: header[1], seq: Number(header[2]), kind: header[3], stage: header[4] };
};

// The session id a supervise invocation names on its first line.
const sessionOf = (stdout) => {
  const line = SESSION_LINE.exec(stdout);
  if (!line) throw new Error(`no session line in: ${stdout}`);
  return line[1];
};

const PROTOCOL = /^NMG_SDLC_EXECUTE_(WORKER|REPORT|RUNNING):/m;

// Asks `wait` again while it answers with a protocol line; the first answer that is not one is the terminal result.
async function awaitTerminal(value, session, first) {
  let response = first;
  const deadline = Date.now() + 60_000;
  while (PROTOCOL.test(response.stdout)) {
    if (Date.now() >= deadline) throw new Error(`controller still running: ${response.stdout}`);
    response = await cli(value, ['wait', '--session', session, '--wait-seconds', '5']);
  }
  return response;
}

// `wait` answers with the worker while its subagent runs and with the pending report once one exists, so the
// supervising session asks again until a report after `after` is pending.
async function awaitReport(value, session, after) {
  const deadline = Date.now() + 60_000;
  for (;;) {
    const response = await cli(value, ['wait', '--session', session, '--after', String(after), '--wait-seconds', '5']);
    if (response.code !== 0) throw new Error(`wait failed: ${response.stderr}`);
    if (REPORT.test(response.stdout)) return { ...reportOf(response.stdout), stdout: response.stdout };
    if (Date.now() >= deadline) throw new Error(`no report after ${after}: ${response.stdout}`);
    await pause();
  }
}

afterEach(async () => {
  for (const value of fixtures.splice(0)) {
    value.responder.stop();
    if (value.child.exitCode === null && value.child.signalCode === null) sendSignal(value.child.pid, 'SIGKILL');
    // The controller leads its own process group, as does its descendant's group when it has one.
    const controller = value.controllerPid();
    if (controller) sendSignal(-controller, 'SIGKILL');
    const descendant = value.descendantPid();
    if (descendant) sendSignal(descendant, 'SIGKILL');
    if (fs.existsSync(value.supervisorPath)) {
      const supervisor = readJson(value.supervisorPath);
      // Exact fixture-recorded PIDs only; these are fallback cleanup, never proof.
      for (const pid of [supervisor?.bootstrapPid, supervisor?.pid]) if (pid) sendSignal(pid, 'SIGKILL');
    }
    if (value.foreign && value.foreign.exitCode === null && value.foreign.signalCode === null) {
      const exited = new Promise((resolve) => value.foreign.once('close', resolve));
      sendSignal(-value.foreign.pid, 'SIGKILL');
      await exited;
    }
    fs.rmSync(value.parent ?? value.root, { recursive: true, force: true });
  }
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

posix('execute CLI cancellation of its stage subagent and lease', () => {
  it('survives host cancellation of the invoking process tree and releases the lease it held', async () => {
    // Stall mode keeps the launcher attached: a launcher yields as soon as its subagent runs.
    const value = await fixture({ mode: 'stall' });
    await until(() => value.responder.spawns.length > 0, 'the spawn request written');
    const supervisor = readJson(value.supervisorPath);
    value.foreign = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { detached: true, stdio: 'ignore' });
    // Only the launcher's descendants by OS ancestry: the detached daemon and controller are not among them.
    const captured = descendantTree(value.child.pid);
    for (const pid of captured) sendSignal(pid, 'SIGKILL');
    expect((await value.done).signal).toBe('SIGKILL');
    await until(() => !fs.existsSync(value.leasePath), 'the lease released after the launcher tree was cancelled');
    expect(captured).not.toContain(supervisor.pid);
    expect(captured).not.toContain(value.controllerPid());
    await until(() => [supervisor.pid, value.controllerPid(), value.descendantPid()].every(gone),
      'the daemon, controller and descendant exiting before teardown');
    expect(alive(value.foreign.pid)).toBe(true);
    expect(await refusesConnection(supervisor.port)).toBe(true);
  }, 30_000);

  it.each(['bootstrap-loss', 'daemon-startup'])('fails %s before creating controller ownership', async (failure) => {
    const value = await fixture({ holdBootstrap: failure === 'bootstrap-loss', startupFailure: failure === 'daemon-startup' });
    const supervisor = await until(() => readJson(value.supervisorPath), 'the fixture supervisor starting');
    if (failure === 'bootstrap-loss') {
      await until(() => fs.existsSync(value.bootstrapReady), 'authenticated readiness before bootstrap loss');
      sendSignal(supervisor.bootstrapPid, 'SIGKILL');
    }
    const result = await value.done;
    expect(result.code).toBe(1);
    expect(result.stderr).toContain('controller_supervisor_startup_failed');
    expect(fs.existsSync(value.controllerStarted)).toBe(false);
    expect(fs.existsSync(value.leasePath)).toBe(false);
    expect(value.responder.spawns).toEqual([]);
    await until(() => !alive(supervisor.pid) && !alive(supervisor.bootstrapPid), 'failed startup processes exiting');
    expect(await refusesConnection(supervisor.port)).toBe(true);
  }, 30_000);

  it('rejects unauthenticated peers without surrendering invocation ownership', async () => {
    const value = await fixture({ mode: 'stall', probePeer: true, holdBootstrap: true });
    await until(() => fs.existsSync(value.bootstrapReady), 'the ready bootstrap held before exit');
    const supervisor = await until(() => readJson(value.supervisorPath), 'the supervisor recorded');
    const unsafeTree = descendantTree(value.child.pid);
    expect(unsafeTree).toContain(supervisor.bootstrapPid);
    expect(unsafeTree).toContain(supervisor.pid);
    expect(fs.existsSync(value.controllerStarted)).toBe(false);
    expect(fs.existsSync(value.leasePath)).toBe(false);
    fs.writeFileSync(value.bootstrapRelease, '');
    await until(() => fs.existsSync(value.controllerStarted), 'the controller starting after release');
    await until(() => value.responder.spawns.length > 0, 'the controller requesting its subagent');
    await until(() => !alive(supervisor.bootstrapPid), 'the bootstrap exiting after handing off');
    expect(fs.existsSync(value.peerRefused)).toBe(true);
    expect(fs.existsSync(value.extraClosed)).toBe(true);
    expect(readJson(value.controllerStarted).bridgeSecretsPresent).toBe(false);
    expect(await refusesConnection(supervisor.port)).toBe(true);
    value.child.kill('SIGTERM');
    expect((await value.done).code).toBe(143);
    await until(() => !fs.existsSync(value.leasePath), 'the lease released after cancellation');
    await until(() => [supervisor.pid, value.controllerPid(), value.descendantPid()].every(gone),
      'the owned processes exiting after cancellation');
  }, 30_000);

  it('releases the daemon and listener after an ordinary controller error result', async () => {
    const value = await fixture({ ghAuthFails: true });
    const result = await value.done;
    expect(result.code).toBe(1);
    expect(result.stdout.split('\n')[0]).toMatch(/^NMG_SDLC_EXECUTE_SESSION: [0-9a-f-]{36}$/);
    expect(result.stderr).toContain('GitHub authentication failed (gh api user)');
    expect(fs.existsSync(value.leasePath)).toBe(false);
    expect(value.responder.spawns).toEqual([]);
    expect(sessionDirOf(value.root)).toBeNull();
    const supervisor = readJson(value.supervisorPath);
    await until(() => !alive(supervisor.pid) && !alive(supervisor.bootstrapPid), 'normal daemon completion');
    expect(await refusesConnection(supervisor.port)).toBe(true);
  }, 30_000);

  it.each([['SIGINT', 130], ['SIGTERM', 143], ['SIGKILL', null]])(
    'a %s to the invoking process cancels its controller while the launcher is still attached', async (sig, exitCode) => {
      // Stall mode: no subagent starts, so the launcher stays attached until the signal reaches it.
      const value = await fixture({ mode: 'stall' });
      await until(() => value.responder.spawns.length > 0, 'the spawn request written');
      value.foreign = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { detached: true, stdio: 'ignore' });
      value.child.kill(sig);
      const result = await value.done;
      expect(result.code).toBe(exitCode);
      await until(() => !fs.existsSync(value.leasePath), 'durable cancellation after launcher exit');
      await until(() => [value.controllerPid(), value.descendantPid()].every(gone), 'the controller and descendant exiting');
      expect(alive(value.foreign.pid)).toBe(true);
      expect(value.responder.stops).toEqual([]);
    }, 30_000);

  it('forwards SIGTERM from a blocked wait to the session daemon, which returns its cancelled result', async () => {
    const value = await fixture({ mode: 'stall', waitSeconds: 2 });
    const started = await value.done;
    expect(started.code).toBe(0);
    expect(started.stdout).toContain('NMG_SDLC_EXECUTE_RUNNING');
    const session = sessionOf(started.stdout);
    await until(() => value.responder.spawns.length > 0, 'the spawn request written');
    const waiting = spawn('node', [EXECUTE, 'wait', '--session', session, '--wait-seconds', '20'],
      { cwd: value.root, stdio: ['ignore', 'pipe', 'pipe'], env: value.childEnv });
    let stdout = '';
    waiting.stdout.on('data', (chunk) => { stdout += chunk; });
    const closed = new Promise((resolve) => waiting.once('close', (code) => resolve(code)));
    await new Promise((resolve) => setTimeout(resolve, 1000));
    waiting.kill('SIGTERM');
    expect(await closed).toBe(143);
    expect(stdout).toBe('');
    expect(fs.existsSync(value.leasePath)).toBe(false);
    expect(await cli(value, ['wait', '--session', session]))
      .toMatchObject({ code: 2, stderr: `execute_session_unknown: ${session}\n` });
  }, 30_000);

  it('returns from supervise while the first spawn waits on a bridge that starts only after it, then starts the subagent', async () => {
    const begun = Date.now();
    const value = await fixture({ bridgeAfterSupervise: true, waitSeconds: 120 });
    const started = await value.done;
    expect(started.code).toBe(0);
    expect(Date.now() - begun).toBeLessThan(25_000);
    expect(started.stdout.split('\n')[0]).toMatch(/^NMG_SDLC_EXECUTE_SESSION: [0-9a-f-]{36}$/);
    expect(started.stdout).toContain('NMG_SDLC_EXECUTE_RUNNING');
    expect(started.stderr).not.toContain('supervising_session_lost');
    const session = sessionOf(started.stdout);
    const dir = path.join(value.root, '.nmg-sdlc', 'execute', session);
    const waited = await cli(value, ['wait', '--session', session, '--wait-seconds', '20']);
    expect(waited.code).toBe(0);
    expect(JSON.parse(/^NMG_SDLC_EXECUTE_WORKER: (.+)$/m.exec(waited.stdout)[1]))
      .toEqual({ issue: 42, stage: 'implement', agentId: 'agent-1' });
    expect(value.responder.spawns).toHaveLength(1);
    sendSignal(readJson(path.join(dir, 'daemon.json')).pid, 'SIGTERM');
    const outcome = await until(() => readJson(path.join(dir, 'result.json')), 'the daemon recording its cancelled result');
    expect(outcome).toMatchObject({ session, status: 143 });
    expect(outcome.stderr).not.toContain('supervising_session_lost');
  }, 60_000);

  it('cancels a running subagent when its supervising daemon is terminated, then reports the terminal result', async () => {
    const value = await fixture({ waitSeconds: 2 });
    const started = await value.done;
    expect(started.code).toBe(0);
    const session = sessionOf(started.stdout);
    const dir = path.join(value.root, '.nmg-sdlc', 'execute', session);
    await until(() => fs.existsSync(path.join(dir, 'worker.json')), 'the running subagent recorded');
    const waited = await cli(value, ['wait', '--session', session, '--wait-seconds', '5']);
    expect(waited.code).toBe(0);
    expect(JSON.parse(/^NMG_SDLC_EXECUTE_WORKER: (.+)$/m.exec(waited.stdout)[1]))
      .toEqual({ issue: 42, stage: 'implement', agentId: 'agent-1' });
    sendSignal(readJson(path.join(dir, 'daemon.json')).pid, 'SIGTERM');
    const outcome = await until(() => readJson(path.join(dir, 'result.json')), 'the daemon recording its cancelled result');
    expect(outcome).toMatchObject({ session, status: 143 });
    expect(stopsIn(dir)).toEqual(['agent-1']);
    expect(fs.existsSync(value.leasePath)).toBe(false);
    expect(value.responder.invalid).toEqual([]);
    expect(await cli(value, ['wait', '--session', session])).toMatchObject({ code: 143, stdout: '' });
    expect(await cli(value, ['wait', '--session', session]))
      .toMatchObject({ code: 2, stderr: `execute_session_unknown: ${session}\n` });
  }, 30_000);

  it('preserves a replacement controller lease and requests no stop it cannot prove is its own', async () => {
    const value = await fixture({ waitSeconds: 1 });
    const started = await value.done;
    expect(started.code).toBe(0);
    const session = sessionOf(started.stdout);
    const dir = path.join(value.root, '.nmg-sdlc', 'execute', session);
    await until(() => fs.existsSync(path.join(dir, 'worker.json')), 'the running subagent recorded');
    const replacement = { ...readJson(value.leasePath), runId: 'replacement' };
    fs.writeFileSync(value.leasePath, JSON.stringify(replacement));
    sendSignal(readJson(path.join(dir, 'daemon.json')).pid, 'SIGINT');
    const outcome = await until(() => readJson(path.join(dir, 'result.json')), 'the daemon recording its cancelled result');
    expect(outcome).toMatchObject({ status: 130, stderr: expect.stringContaining('controller_cleanup_ownership_mismatch') });
    expect(readJson(value.leasePath)).toEqual(replacement);
    expect(stopsIn(dir)).toEqual([]);
  }, 30_000);

  it.each([false, true])('cleans the controller descendants after its direct SIGKILL (inherited pipes: %s)', async (inheritedPipes) => {
    const value = await fixture({ inheritedPipes, waitSeconds: 2 });
    const started = await value.done;
    expect(started.code).toBe(0);
    const session = sessionOf(started.stdout);
    const dir = path.join(value.root, '.nmg-sdlc', 'execute', session);
    await until(() => fs.existsSync(path.join(dir, 'worker.json')), 'the running subagent recorded');
    value.foreign = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { detached: true, stdio: 'ignore' });
    sendSignal(value.controllerPid(), 'SIGKILL');
    const outcome = await until(() => readJson(path.join(dir, 'result.json')), 'the daemon recording the controller loss');
    expect(outcome.status).toBe(1);
    expect(fs.existsSync(value.leasePath)).toBe(false);
    expect(stopsIn(dir)).toEqual(['agent-1']);
    await until(() => gone(value.descendantPid()), 'the owned descendant exiting before teardown');
    expect(alive(value.foreign.pid)).toBe(true);
  }, 30_000);

  it('runs the commonjs fixture commands under an ancestor "type": "module" package.json', async () => {
    const value = await fixture({ mode: 'stall', ancestorModule: true });
    expect(JSON.parse(fs.readFileSync(path.join(value.parent, 'package.json'), 'utf8'))).toEqual({ type: 'module' });
    expect(JSON.parse(fs.readFileSync(path.join(value.runtime, 'bin/package.json'), 'utf8'))).toEqual({ type: 'commonjs' });
    await until(() => fs.existsSync(value.controllerStarted), 'the commonjs-hosted controller starting');
    value.child.kill('SIGTERM');
    expect((await value.done).code).toBe(143);
    await until(() => !fs.existsSync(value.leasePath), 'the lease released after cancellation');
  }, 30_000);

  it('prints the session line, yields stage reports across invocations, and halts with its subagent stopped', async () => {
    const value = await fixture({ mode: 'reports', waitSeconds: 20 });
    const started = await value.done;
    expect(started.code).toBe(0);
    expect(started.stdout.split('\n')[0]).toMatch(/^NMG_SDLC_EXECUTE_SESSION: [0-9a-f-]{36}$/);
    const session = sessionOf(started.stdout);
    // The launcher yields the running subagent at once; the supervising session then waits for its report.
    const first = await awaitReport(value, session, 0);
    expect(first).toMatchObject({ seq: 1, kind: 'stage', stage: 'implement' });
    expect(first.stdout).toContain(`decide --session ${session} --seq 1 accept`);
    expect(first.stdout).toContain(`decide --session ${session} --seq 1 halt --text "<guidance or diagnosis>"`);
    const sessionDir = path.join(value.root, '.nmg-sdlc', 'execute', session);
    const lease = readJson(value.leasePath);
    expect(() => process.kill(lease.pid, 0)).not.toThrow();
    // The controller outlives the invocation that started it and still holds its lease.
    expect(readJson(path.join(sessionDir, 'report-1.json'))).toMatchObject({ session, seq: 1,
      kind: 'stage', issue: 42, stage: 'implement', agentId: 'agent-1',
      handoff: { status: 'failed', reasonCode: 'tests_failed' } });
    expect(readJson(path.join(sessionDir, 'report-1.json'))).not.toHaveProperty('pane');

    // `wait` re-prints a pending report without answering it.
    const pending = await cli(value, ['wait', '--session', session, '--after', '0', '--wait-seconds', '5']);
    expect(pending.code).toBe(0);
    expect(reportOf(pending.stdout)).toEqual({ session, seq: 1, kind: 'stage', stage: 'implement' });

    const invalid = await cli(value, ['decide', '--session', session, '--seq', '1', 'continue']);
    expect(invalid).toMatchObject({ code: 2, stderr: expect.stringContaining('execute_decision_invalid: continue') });

    const accepted = await cli(value, ['decide', '--session', session, '--seq', '1', 'accept', '--wait-seconds', '20']);
    expect(accepted.code).toBe(0);
    const next = await awaitReport(value, session, 1);
    expect(next).toMatchObject({ session, seq: 2, kind: 'stage', stage: 'implement' });
    expect(readJson(value.leasePath)).toEqual(lease);
    // The accepted stage's worker is stopped (request 2) before the next worker is requested (request 3).
    expect(readJson(path.join(sessionDir, 'report-2.json'))).toMatchObject({ agentId: 'agent-3',
      failureHistory: [expect.objectContaining({ step: 'implement', reasonCode: 'tests_failed' })] });

    const again = await cli(value, ['decide', '--session', session, '--seq', '1', 'accept']);
    expect(again).toMatchObject({ code: 2, stderr: expect.stringContaining('execute_report_decided') });

    const haltDecided = await cli(value, ['decide', '--session', session, '--seq', '2', 'halt', '--text', 'tests need a fixture fix outside the spec']);
    const halted = await awaitTerminal(value, session, haltDecided);
    expect(halted).toEqual({ code: 1, stdout: expect.any(String), stderr: 'supervisor_halt: tests need a fixture fix outside the spec\n' });
    // A halted run still prints the stage time lines it closed (#681). Their seconds come from this run's real clock.
    expect(halted.stdout).toMatch(/^#42: time \S+ in 2 stage runs — implement \S+, implement \S+\n$/);
    // The controller stops the running subagent before it exits, and waits for the hooks module to confirm.
    expect(value.responder.stops.map((request) => request.agentId)).toEqual(['agent-1', 'agent-3']);
    expect(value.responder.invalid).toEqual([]);
    expect(fs.existsSync(value.leasePath)).toBe(false);
    expect(fs.existsSync(sessionDir)).toBe(false);
    await until(() => gone(value.controllerPid()), 'the supervised controller exiting after its halt');
  }, 60_000);

  it('reports a check-in with the subagent activity and no pane, and surfaces a refused stop as worker_stop_failed', async () => {
    const value = await fixture({ denyStop: true, checkIn: 1, waitSeconds: 30 });
    const yielded = await value.done;
    expect(yielded.code).toBe(0);
    const session = sessionOf(yielded.stdout);
    const sessionDir = path.join(value.root, '.nmg-sdlc', 'execute', session);
    // The first check-in sees the subagent's activity move since dispatch, so it is routine (#682 AC2): the controller
    // continues it itself. The supervisor is asked about the next check-in, whose activity has not moved since.
    const first = await awaitReport(value, session, 0);
    expect(first).toMatchObject({ kind: 'checkin', seq: 2, stage: 'implement' });
    expect(readJson(path.join(sessionDir, 'decision-1.json'))).toEqual({ schemaVersion: 1, session, seq: 1, action: 'continue', auto: true });
    const body = readJson(path.join(sessionDir, 'report-2.json'));
    expect(body).toMatchObject({ kind: 'checkin', reason: 'interval', issue: 42, stage: 'implement', agentId: 'agent-1',
      activity: { status: 'running', toolCalls: [], latestText: '', lastActivitySecondsAgo: expect.any(Number) },
      decisions: ['continue', 'prompt', 'redispatch', 'halt'] });
    expect(body).not.toHaveProperty('pane');
    expect(body).not.toHaveProperty('paneTail');
    const decided = await cli(value, ['decide', '--session', session, '--seq', '2', 'halt', '--text', 'stop the subagent']);
    const refused = await awaitTerminal(value, session, decided);
    expect(refused).toMatchObject({ code: 1, stderr: expect.stringContaining('worker_stop_failed: nmg-sdlc: stop refused by fixture') });
    expect(fs.existsSync(value.leasePath)).toBe(false);
    // The refused stop is attempted twice (#638 AC6) before the run fails with worker_stop_failed.
    expect(value.responder.stops.map((request) => request.agentId)).toEqual(['agent-1', 'agent-1']);
  }, 60_000);

  it('records the terminal result under the Claude session that ran /sdlc-execute', async () => {
    const claude = randomUUID();
    const value = await fixture({ ghAuthFails: true, claudeSession: claude });
    const result = await value.done;
    const session = /^NMG_SDLC_EXECUTE_SESSION: ([0-9a-f-]{36})$/m.exec(result.stdout)[1];
    const record = readJson(path.join(value.root, '.nmg-sdlc', 'execute', 'results', `${claude}.json`));
    expect(record).toMatchObject({ schemaVersion: 1, claudeSessionId: claude, session, status: 1,
      lines: ['/sdlc-execute stopped: GitHub authentication failed (gh api user)'] });
    expect(Object.keys(record).sort()).toEqual(['claudeSessionId', 'completedAt', 'lines', 'schemaVersion', 'session', 'status']);
    expect(Number.isNaN(Date.parse(record.completedAt))).toBe(false);
  }, 30_000);
});

describe('execute CLI argument and session usage', () => {
  // @SCN002 (AC2): the hooks module names the supervise session before the command runs.
  it('@SCN002 supervise --session runs under the given session id', async () => {
    const session = randomUUID();
    const claude = randomUUID();
    const value = await fixture({ ghAuthFails: true, claudeSession: claude, session });
    const result = await value.done;
    expect(SESSION_LINE.exec(result.stdout)?.[1]).toBe(session);
    expect(readJson(path.join(value.root, '.nmg-sdlc', 'execute', 'results', `${claude}.json`)))
      .toMatchObject({ session, status: 1 });
  }, 30_000);

  it('refuses the removed --retain-worker flag before any session starts', () => {
    const dir = tempDir();
    const response = cliSync(dir, ['supervise', '--retain-worker', '#42']);
    expect(response.code).toBe(2);
    expect(response.stderr).toContain('--retain-worker is removed');
    expect(fs.existsSync(path.join(dir, '.nmg-sdlc'))).toBe(false);
  });

  it('answers an out-of-range check-in interval with usage', () => {
    const response = cliSync(tempDir(), ['supervise', '--check-in-seconds', '0', '#42']);
    expect(response).toMatchObject({ code: 2, stderr: expect.stringContaining('Usage: /sdlc-execute') });
  });

  it('exits 2 with the session requirement for the unsupervised run', () => {
    expect(cliSync(tempDir(), ['run', '#42']))
      .toEqual({ code: 2, stdout: '', stderr: 'execute requires /sdlc-execute in a Claude Code session\n' });
    expect(cliSync(tempDir(), ['run', '--unknown']))
      .toEqual({ code: 2, stdout: '', stderr: 'execute requires /sdlc-execute in a Claude Code session\n' });
  });

  it('rejects a non-integer --after with usage', () => {
    expect(cliSync(tempDir(), ['wait', '--session', '00000000-0000-4000-8000-000000000491', '--after', 'x']))
      .toMatchObject({ code: 2, stderr: '--after requires a non-negative report sequence\n' });
  });

  it('accepts a non-negative --after and reports an ended session as unknown', () => {
    expect(cliSync(tempDir(), ['wait', '--session', '00000000-0000-4000-8000-000000000491', '--after', '0']))
      .toMatchObject({ code: 2, stderr: 'execute_session_unknown: 00000000-0000-4000-8000-000000000491\n' });
  });
});

describe('fileSupervisor (file transport)', () => {
  const session = '00000000-0000-4000-8000-000000000491';
  const report = { kind: 'stage', issue: 42, stage: 'verify', decisions: ['accept', 'prompt', 'redispatch', 'halt'] };

  it('writes each report and returns the decision written for it', () => {
    const dir = tempDir();
    const supervise = fileSupervisor({ dir, session, sleep: () => fs.writeFileSync(path.join(dir, 'decision-1.json'),
      JSON.stringify({ session, seq: 1, action: 'redispatch', text: 'retry' })) });
    expect(supervise(report)).toEqual({ action: 'redispatch', text: 'retry' });
    expect(readJson(path.join(dir, 'report-1.json'))).toEqual({ schemaVersion: 1, session, seq: 1, ...report });
  });

  it('keeps waiting while the supervising heartbeat is fresh', () => {
    const dir = tempDir();
    let clock = 1_000_000;
    let sleeps = 0;
    const beat = () => fs.writeFileSync(path.join(dir, 'host.json'),
      JSON.stringify({ schemaVersion: 1, claudeSessionId: CLAUDE_HEARTBEAT, at: clock }));
    beat();
    const supervise = fileSupervisor({ dir, session, now: () => clock, pollMs: 500, hostCheckMs: 15_000, sleep: () => {
      clock += 500;
      sleeps += 1;
      beat();
      if (sleeps === 100) {
        fs.writeFileSync(path.join(dir, 'decision-1.json'),
          JSON.stringify({ session, seq: 1, action: 'prompt', text: 'check the gate' }));
      }
    } });
    expect(supervise(report)).toEqual({ action: 'prompt', text: 'check the gate' });
    expect(sleeps).toBe(100);
  });

  it.each(['', '{\n  "schemaVersion": 1,\n  "claudeSess'])(
    'keeps waiting when host.json reads %j between two fresh heartbeats', (torn) => {
      const dir = tempDir();
      let clock = 1_000_000;
      let sleeps = 0;
      const hostPath = path.join(dir, 'host.json');
      const beat = () => fs.writeFileSync(hostPath,
        JSON.stringify({ schemaVersion: 1, claudeSessionId: CLAUDE_HEARTBEAT, at: clock }));
      beat();
      const supervise = fileSupervisor({ dir, session, now: () => clock, pollMs: 500, hostCheckMs: 15_000, sleep: (ms) => {
        // The re-reads of an unparseable heartbeat sleep too; only the decision poll advances the script.
        clock += ms ?? 500;
        if (ms !== 500) return;
        sleeps += 1;
        // Fresh at the first check, mid-write at the second, fresh again before the third.
        if (sleeps === 29) beat();
        if (sleeps === 31) fs.writeFileSync(hostPath, torn);
        if (sleeps === 80) beat();
        if (sleeps === 100) {
          fs.writeFileSync(path.join(dir, 'decision-1.json'),
            JSON.stringify({ session, seq: 1, action: 'prompt', text: 'check the gate' }));
        }
      } });
      expect(supervise(report)).toEqual({ action: 'prompt', text: 'check the gate' });
      expect(sleeps).toBe(100);
    });

  it('halts once the last heartbeat that parsed is older than the window, though host.json is unparseable', () => {
    const dir = tempDir();
    let clock = 1_000_000;
    let polls = 0;
    const hostPath = path.join(dir, 'host.json');
    fs.writeFileSync(hostPath, JSON.stringify({ schemaVersion: 1, claudeSessionId: CLAUDE_HEARTBEAT, at: clock }));
    const supervise = fileSupervisor({ dir, session, now: () => clock, pollMs: 500, hostCheckMs: 15_000, sleep: (ms) => {
      clock += ms;
      if (ms !== 500) return;
      polls += 1;
      if (polls === 31) fs.writeFileSync(hostPath, '');
    } });
    expect(supervise(report)).toEqual({ action: 'halt', text: 'supervising session ended' });
    expect(clock - 1_000_000).toBeGreaterThan(60_000);
    expect(clock - 1_000_000).toBeLessThan(80_000);
  });

  it('halts with supervising session ended once the heartbeat goes stale', () => {
    const dir = tempDir();
    let clock = 1_000_000;
    fs.writeFileSync(path.join(dir, 'host.json'),
      JSON.stringify({ schemaVersion: 1, claudeSessionId: CLAUDE_HEARTBEAT, at: clock - 120_000 }));
    let sleeps = 0;
    const supervise = fileSupervisor({ dir, session, now: () => clock, pollMs: 500, hostCheckMs: 15_000, sleep: () => {
      clock += 500;
      sleeps += 1;
    } });
    expect(supervise(report)).toEqual({ action: 'halt', text: 'supervising session ended' });
    expect(sleeps).toBe(30);
  });

  it('halts when the session has no heartbeat record at all', () => {
    const dir = tempDir();
    let clock = 0;
    const supervise = fileSupervisor({ dir, session, now: () => clock, pollMs: 500, hostCheckMs: 1000, sleep: () => {
      clock += 500;
    } });
    expect(supervise(report)).toEqual({ action: 'halt', text: 'supervising session ended' });
  });

  // A passed, fresh implement stage report that no routine condition holds back (#682).
  const routineStage = { kind: 'stage', issue: 42, stage: 'implement', worker: 'implement', agentId: 'agent-1',
    commits: [], changedPaths: [], outsideSpecPaths: [], failureHistory: [], handoffFresh: true,
    handoff: { status: 'passed', next: 'verify' }, workerState: 'idle', headBefore: 'a'.repeat(40), headAfter: 'b'.repeat(40),
    gate: 'unavailable', promptRefusal: null, decisions: ['accept', 'prompt', 'redispatch', 'halt'] };
  // An interval check-in with new activity, no waiting marker and no budget (#682).
  const routineCheckIn = { kind: 'checkin', issue: 42, stage: 'implement', worker: 'implement', agentId: 'agent-1',
    commits: [], changedPaths: [], outsideSpecPaths: [], failureHistory: [], reason: 'interval', activityChanged: true,
    overBudget: false, waiting: null, sinceDispatchSeconds: 300, activity: { status: 'running' },
    decisions: ['continue', 'prompt', 'redispatch', 'halt'] };
  // A session directory whose daemon is this process, so `awaitSession` reads it as a live controller (#682).
  const liveSession = () => {
    const cwd = tempDir();
    const dir = sessionDirectory(cwd, session);
    fs.mkdirSync(dir, { recursive: true });
    writeAtomic(path.join(dir, 'daemon.json'), { schemaVersion: 1, session, pid: process.pid });
    return { cwd, dir };
  };

  it('@SCN001 answers a routine stage report with its auto accept, without polling for a decision (#682 AC1)', async () => {
    const { cwd, dir } = liveSession();
    const supervise = fileSupervisor({ dir, session, sleep: () => { throw new Error('a routine report polled'); } });
    expect(supervise(routineStage)).toEqual({ action: 'accept', line: '#42: auto-accepted implement report seq 1 (routine)' });
    expect(readJson(path.join(dir, 'decision-1.json'))).toEqual({ schemaVersion: 1, session, seq: 1, action: 'accept', auto: true });
    expect(readJson(path.join(dir, 'report-1.json'))).toEqual({ schemaVersion: 1, session, seq: 1, ...routineStage });
    // No wait returns report 1 as pending: its decision exists, and its auto line is what the session sees.
    expect((await awaitSession({ cwd, session, waitMs: 0 })).stdout)
      .toMatch(/^#42: auto-accepted implement report seq 1 \(routine\)\nNMG_SDLC_EXECUTE_RUNNING: /);
    // The session cannot decide an auto-decided report again.
    expect(await decideSession({ cwd, session, seq: 1, action: 'accept' }))
      .toMatchObject({ status: 2, stderr: `execute_report_decided: session ${session} seq 1\n` });
  });

  it('@SCN001 writes the auto decision before the report, so a report never appears without its decision (#682 AC1)', () => {
    const dir = tempDir();
    // A report path that cannot be written makes the report write fail: the decision written before it must exist.
    fs.mkdirSync(path.join(dir, 'report-1.json'));
    const supervise = fileSupervisor({ dir, session, sleep: () => { throw new Error('a routine report polled'); } });
    expect(() => supervise(routineStage)).toThrow();
    expect(readJson(path.join(dir, 'decision-1.json'))).toEqual({ schemaVersion: 1, session, seq: 1, action: 'accept', auto: true });
  });

  it('@SCN003 answers a routine check-in with its auto continue, without polling (#682 AC2)', () => {
    const dir = tempDir();
    const supervise = fileSupervisor({ dir, session, sleep: () => { throw new Error('a routine check-in polled'); } });
    expect(supervise(routineCheckIn)).toEqual({ action: 'continue', line: '#42: auto-continued implement check-in seq 1 (routine)' });
    expect(readJson(path.join(dir, 'decision-1.json'))).toEqual({ schemaVersion: 1, session, seq: 1, action: 'continue', auto: true });
  });

  it('@SCN005 leaves a non-routine failed verify report waiting for decide, with only the report written (#682 AC3)', () => {
    const dir = tempDir();
    const failed = { ...routineStage, stage: 'verify', handoff: { status: 'failed' }, gate: 'not_green',
      decisions: ['accept', 'prompt', 'redispatch', 'halt'] };
    let entriesWhenPolled = null;
    const supervise = fileSupervisor({ dir, session, sleep: () => {
      entriesWhenPolled ??= fs.readdirSync(dir).sort();
      fs.writeFileSync(path.join(dir, 'decision-1.json'), JSON.stringify({ session, seq: 1, action: 'halt', text: 'stop' }));
    } });
    expect(supervise(failed)).toEqual({ action: 'halt', text: 'stop' });
    expect(entriesWhenPolled).toEqual(['report-1.json']);
  });
});

describe('@SCN007 auto-decided reports in the session output (#682)', () => {
  const session = '00000000-0000-4000-8000-000000000682';
  const routineStage = { kind: 'stage', issue: 42, stage: 'implement', worker: 'implement', agentId: 'agent-1',
    commits: [], changedPaths: [], outsideSpecPaths: [], failureHistory: [], handoffFresh: true,
    handoff: { status: 'passed', next: 'verify' }, workerState: 'idle', headBefore: 'a'.repeat(40), headAfter: 'b'.repeat(40),
    gate: 'unavailable', promptRefusal: null, decisions: ['accept', 'prompt', 'redispatch', 'halt'] };

  it('@SCN007 shows each auto line once, in sequence order, ahead of the next report that needs decide (#682 AC5)', async () => {
    const cwd = tempDir();
    const dir = sessionDirectory(cwd, session);
    fs.mkdirSync(dir, { recursive: true });
    writeAtomic(path.join(dir, 'daemon.json'), { schemaVersion: 1, session, pid: process.pid });
    const supervise = fileSupervisor({ dir, session, sleep: () => { throw new Error('a routine report polled'); } });
    supervise(routineStage);
    supervise(routineStage);
    writeAtomic(path.join(dir, 'report-3.json'), { schemaVersion: 1, session, seq: 3,
      ...routineStage, handoff: { status: 'failed' }, decisions: ['accept', 'redispatch', 'halt'] });

    const first = await awaitSession({ cwd, session, waitMs: 0 });
    expect(first.stdout).toMatch(/^#42: auto-accepted implement report seq 1 \(routine\)\n#42: auto-accepted implement report seq 2 \(routine\)\n/);
    expect(first.stdout).toMatch(/\nNMG_SDLC_EXECUTE_REPORT: session 00000000-0000-4000-8000-000000000682 seq 3 \(stage report for #42 implement\)\n/);
    // A second wait does not repeat the auto lines.
    expect((await awaitSession({ cwd, session, waitMs: 0 })).stdout).toMatch(/^NMG_SDLC_EXECUTE_REPORT: session /);
  });

  // The initial supervise call runs the yield in this process (not in a CLI child), so its coverage is recorded here.
  // The session directory is seeded the way a controller leaves it: an auto decision whose line is pending, and a
  // report that still needs a decision. The stalled subagent keeps the controller waiting, so only the yield runs.
  const seedSession = (value, sessionId, { report }) => {
    const dir = sessionDirectory(value.root, sessionId);
    fs.mkdirSync(dir, { recursive: true });
    writeAtomic(path.join(dir, 'auto-1.json'), { schemaVersion: 1, session: sessionId, seq: 1,
      line: '#42: auto-accepted implement report seq 1 (routine)' });
    if (report) {
      writeAtomic(path.join(dir, 'report-2.json'), { schemaVersion: 1, session: sessionId, seq: 2,
        ...routineStage, handoff: { status: 'failed' }, decisions: ['accept', 'redispatch', 'halt'] });
    }
    return dir;
  };

  it('@SCN007 the initial supervise output begins with each pending auto line once, ahead of the pending report (#682 AC5)', async () => {
    const value = await fixture({ mode: 'stall', inProcess: true });
    const sessionId = randomUUID();
    const dir = seedSession(value, sessionId, { report: true });

    const first = await superviseExecute({ args: '#42', cwd: value.root, env: value.childEnv, session: sessionId, waitMs: 60_000 });
    const header = `#42: auto-accepted implement report seq 1 (routine)\nNMG_SDLC_EXECUTE_REPORT: session ${sessionId} seq 2 (stage report for #42 implement)\n`;
    expect({ status: first.status, stderr: first.stderr }).toEqual({ status: 0, stderr: '' });
    expect(first.stdout.slice(0, header.length)).toBe(header);
    expect(first.stdout.match(/auto-accepted/g)).toHaveLength(1);
    expect(fs.existsSync(path.join(dir, 'auto-1.json'))).toBe(false);
  }, 60_000);

  it('@SCN007 a supervise call that yields the running notice shows the pending auto line once, ahead of it (#682 AC5)', async () => {
    const value = await fixture({ mode: 'stall', inProcess: true });
    const sessionId = randomUUID();
    const dir = seedSession(value, sessionId, { report: false });

    const running = await superviseExecute({ args: '#42', cwd: value.root, env: value.childEnv, session: sessionId, waitMs: 1000 });
    expect(running.status).toBe(0);
    expect(running.stdout.startsWith(`#42: auto-accepted implement report seq 1 (routine)\nNMG_SDLC_EXECUTE_RUNNING: session ${sessionId} has no new report yet`))
      .toBe(true);
    expect(fs.existsSync(path.join(dir, 'auto-1.json'))).toBe(false);
  }, 60_000);
});

describe('resultLines', () => {
  it('@SCN006 names each stage worker whose stop was not confirmed, after the run\'s own lines, on either outcome', () => {
    const unconfirmed = 'stage worker agent-1: stop not confirmed';
    expect(resultLines({ status: 0, stdout: `#42: MERGED and CLOSED\n${unconfirmed}\n`, stderr: '' }))
      .toEqual(['#42: MERGED and CLOSED', unconfirmed]);
    expect(resultLines({ status: 0, stdout: `No open spec-created issues.\n${unconfirmed}\n`, stderr: '' }))
      .toEqual(['No open spec-created issues.', unconfirmed]);
    expect(resultLines({ status: 1, stdout: `${unconfirmed}\n`, stderr: 'worker_stop_failed: nmg-sdlc: stop refused by fixture\n' }))
      .toEqual(['/sdlc-execute stopped: worker_stop_failed: nmg-sdlc: stop refused by fixture', unconfirmed]);
  });

  it('@SCN004 keeps the MERGED line, the closing report and the timing line in output order on success (#659 AC4)', () => {
    const stdout = [
      '#42: verify passed',
      '#42: MERGED and CLOSED',
      '#42: AC1 First criterion — scenario 1 in a.test.mjs',
      '#42: validations not run: none',
      '#42: branch cleanup: deleted 42-example and fast-forwarded main',
      '#42: time 3m00s in 2 stage runs — implement 2m00s, verify 1m00s',
      '',
    ].join('\n');
    expect(resultLines({ status: 0, stdout, stderr: '' })).toEqual([
      '#42: MERGED and CLOSED',
      '#42: AC1 First criterion — scenario 1 in a.test.mjs',
      '#42: validations not run: none',
      '#42: time 3m00s in 2 stage runs — implement 2m00s, verify 1m00s',
    ]);
  });

  it('lists the output lines when nothing merged', () => {
    expect(resultLines({ status: 0, stdout: 'No open spec-created issues.\n', stderr: '' }))
      .toEqual(['No open spec-created issues.']);
    expect(resultLines({ status: 0, stdout: '', stderr: '' })).toEqual([]);
  });

  it('names the first diagnostic line of a stopped run', () => {
    expect(resultLines({ status: 1, stdout: '', stderr: 'gh auth status failed\nextra\n' }))
      .toEqual(['/sdlc-execute stopped: gh auth status failed']);
    expect(resultLines({ status: 1, stdout: 'supervisor_halt: host disk full\n', stderr: '' }))
      .toEqual(['/sdlc-execute stopped: supervisor_halt: host disk full']);
    expect(resultLines({ status: 2, stdout: '', stderr: '' })).toEqual(['/sdlc-execute stopped: controller_failed']);
  });
});

describe('removeSessionDirectory', () => {
  // Stands in for the hooks-module bridge: it keeps landing heartbeats in the directory until the directory is gone.
  const WRITER = `
    const fs = require('node:fs');
    const path = require('node:path');
    const dir = process.argv[1];
    let n = 0;
    for (;;) {
      const temporary = path.join(dir, 'host.json.' + (n++) + '.tmp');
      try { fs.writeFileSync(temporary, '{}'); fs.renameSync(temporary, path.join(dir, 'host.json')); }
      catch { process.exit(0); }
      if (n === 1) fs.writeFileSync(dir + '.ready', '');
    }`;

  it('removes a session directory that a concurrent heartbeat writer keeps writing into', async () => {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const dir = path.join(tempDir(), 'session');
      fs.mkdirSync(dir);
      for (let i = 0; i < 200; i += 1) fs.writeFileSync(path.join(dir, `report-${i}.json`), '{}');
      const writer = spawn(process.execPath, ['-e', WRITER, dir], { stdio: 'ignore' });
      try {
        await until(() => fs.existsSync(`${dir}.ready`), 'the heartbeat writer starting');
        expect(removeSessionDirectory(dir)).toBe(true);
        expect(fs.existsSync(dir)).toBe(false);
        expect(fs.readdirSync(path.dirname(dir)).filter((name) => name.startsWith('.removing-'))).toEqual([]);
      } finally {
        writer.kill('SIGKILL');
      }
    }
  }, 60_000);

  it('reports a missing directory as removed', () => {
    expect(removeSessionDirectory(path.join(tempDir(), 'absent'))).toBe(true);
  });
});

// A session directory with a live daemon (this process) and a running stage subagent behind its waiting marker.
function heldSession() {
  const root = tempDir();
  const session = randomUUID();
  const dir = path.join(root, '.nmg-sdlc', 'execute', session);
  fs.mkdirSync(dir, { recursive: true });
  writeAtomic(path.join(dir, 'daemon.json'), { schemaVersion: 1, session, pid: process.pid });
  writeAtomic(path.join(dir, 'worker.json'), { issue: 42, stage: 'verify', agentId: 'agent-1' });
  return { root, session, dir };
}

describe('@SCN001 a headless run survives a worker waiting on a background command', () => {
  const pluginRoot = '/opt/nmg';
  const session = '00000000-0000-4000-8000-000000000564';
  const command = `node "${pluginRoot}/scripts/sdlc-execute.mjs" wait --session ${session} --after 2 --hold`;

  it('blocks the main-loop stop of a live, unfinished headless run with the exact holding wait command', () => {
    const names = ['daemon.json', 'worker.json', 'report-1.json', 'decision-1.json', 'report-2.json', 'decision-2.json'];
    const hold = headlessHold({ headless: true, session, names, daemonAlive: true, pluginRoot });
    expect(hold).toBe(headlessHoldNotice({ session, after: 2, pluginRoot }));
    expect(hold.endsWith(`Run: ${command}`)).toBe(true);
    expect(headlessHold({ headless: true, session, names: ['daemon.json'], daemonAlive: true, pluginRoot }))
      .toContain('--after 0 --hold');
  });

  it('lets the stop through in the TUI, after the result is recorded, once the daemon is gone, or with no session', () => {
    const names = ['daemon.json', 'worker.json'];
    expect(headlessHold({ headless: false, session, names, daemonAlive: true, pluginRoot })).toBeNull();
    expect(headlessHold({ headless: true, session, names: [...names, 'result.json'], daemonAlive: true, pluginRoot })).toBeNull();
    expect(headlessHold({ headless: true, session, names, daemonAlive: false, pluginRoot })).toBeNull();
    expect(headlessHold({ headless: true, session: null, names, daemonAlive: true, pluginRoot })).toBeNull();
  });

  it('registers the hold on the main loop classic.Stop in the hooks module', () => {
    const source = fs.readFileSync(fileURLToPath(new URL('../../hooks/register.ts', import.meta.url)), 'utf8');
    const stop = source.indexOf("on('classic.Stop'");
    expect(stop).toBeGreaterThan(0);
    expect(source.slice(stop, stop + 300)).toContain('return hold === null ? next(e) : { block: hold }');
    expect(source).toContain('return headlessHold({');
    expect(source).toContain('daemonAlive: await daemonAlive($, state.dir)');
  });

  it('keeps a holding wait open while the worker runs and returns the next report', async () => {
    const { root, session, dir } = heldSession();
    expect((await awaitSession({ cwd: root, session, waitMs: 5000 })).stdout).toMatch(/^NMG_SDLC_EXECUTE_WORKER: /);
    const begun = Date.now();
    setTimeout(() => writeAtomic(path.join(dir, 'report-1.json'), { schemaVersion: 1, session, seq: 1, kind: 'stage',
      issue: 42, stage: 'verify', decisions: ['accept', 'halt'] }), 700);
    const held = await awaitSession({ cwd: root, session, waitMs: 10_000, hold: true });
    expect(Date.now() - begun).toBeGreaterThanOrEqual(600);
    expect(held.status).toBe(0);
    expect(reportOf(held.stdout)).toEqual({ session, seq: 1, kind: 'stage', stage: 'verify' });
  });

  it('returns the terminal result, a holding running notice at its deadline, or the supervisor loss', async () => {
    const finished = heldSession();
    setTimeout(() => writeAtomic(path.join(finished.dir, 'result.json'),
      { schemaVersion: 1, session: finished.session, status: 0, stdout: '#42: MERGED and CLOSED\n', stderr: '' }), 300);
    expect(await awaitSession({ cwd: finished.root, session: finished.session, waitMs: 10_000, hold: true }))
      .toEqual({ status: 0, stdout: '#42: MERGED and CLOSED\n', stderr: '' });

    const running = heldSession();
    const deadline = await awaitSession({ cwd: running.root, session: running.session, after: 3, waitMs: 500, hold: true });
    expect(deadline.stdout).toContain('NMG_SDLC_EXECUTE_RUNNING');
    expect(deadline.stdout).toContain(`wait --session ${running.session} --after 3 --hold\n`);

    const lost = heldSession();
    const gonePid = spawnSync(process.execPath, ['-e', 'process.stdout.write(String(process.pid))'], { encoding: 'utf8' });
    writeAtomic(path.join(lost.dir, 'daemon.json'), { schemaVersion: 1, session: lost.session, pid: Number(gonePid.stdout) });
    expect(await awaitSession({ cwd: lost.root, session: lost.session, waitMs: 5000, hold: true }))
      .toEqual({ status: 1, stdout: '', stderr: 'controller_supervisor_lost\n' });
  });

  it('accepts --hold on the wait command line', () => {
    const session2 = '00000000-0000-4000-8000-000000000491';
    expect(cliSync(tempDir(), ['wait', '--session', session2, '--after', '0', '--hold']))
      .toMatchObject({ code: 2, stderr: `execute_session_unknown: ${session2}\n` });
  });
});

describe('@SCN002 a lost session does not leave an orphaned controller', () => {
  const beat = (dir, at) => fs.writeFileSync(path.join(dir, 'host.json'),
    JSON.stringify({ schemaVersion: 1, claudeSessionId: CLAUDE_HEARTBEAT, at }));

  it('cancels only once a heartbeat that was seen fresh has gone stale', () => {
    const dir = tempDir();
    let clock = 1_000_000;
    let lost = 0;
    const check = sessionWatchdog({ dir, now: () => clock, onLost: () => { lost += 1; } });
    // A session that never wrote a heartbeat is never lost.
    expect(check()).toBe(false);
    beat(dir, clock - 120_000);
    expect(check()).toBe(false);
    // A fresh heartbeat keeps the run going.
    for (let i = 0; i < 10; i += 1) {
      beat(dir, clock);
      clock += 15_000;
      expect(check()).toBe(false);
    }
    clock += 61_000;
    expect(check()).toBe(true);
    expect(check()).toBe(true);
    expect(lost).toBe(1);
  });

  it.each(['', '{\n  "schemaVersion": 1,\n  "claudeSess'])(
    'does not cancel when host.json reads %j between two fresh heartbeats', (torn) => {
      const dir = tempDir();
      let clock = 1_000_000;
      let lost = 0;
      const check = sessionWatchdog({ dir, now: () => clock, sleep: () => {}, onLost: () => { lost += 1; } });
      beat(dir, clock);
      expect(check()).toBe(false);
      clock += 15_000;
      fs.writeFileSync(path.join(dir, 'host.json'), torn);
      expect(check()).toBe(false);
      clock += 15_000;
      beat(dir, clock);
      expect(check()).toBe(false);
      expect(lost).toBe(0);
    });

  it('cancels once the last heartbeat that parsed is older than the window, though host.json is unparseable or gone', () => {
    const dir = tempDir();
    let clock = 1_000_000;
    let lost = 0;
    const check = sessionWatchdog({ dir, now: () => clock, sleep: () => {}, onLost: () => { lost += 1; } });
    beat(dir, clock);
    expect(check()).toBe(false);
    fs.writeFileSync(path.join(dir, 'host.json'), '');
    clock += 60_000;
    expect(check()).toBe(false);
    fs.rmSync(path.join(dir, 'host.json'));
    clock += 1;
    expect(check()).toBe(true);
    expect(lost).toBe(1);
  });

  posix('yielded daemon', () => {
    it('terminates its controller, releases the lease and queue entry, and records supervising_session_lost', async () => {
      const claude = randomUUID();
      const value = await fixture({ ghHangs: true, waitSeconds: 1, claudeSession: claude });
      const started = await value.done;
      expect(started.code).toBe(0);
      expect(started.stdout).toContain('NMG_SDLC_EXECUTE_RUNNING');
      const session = sessionOf(started.stdout);
      const dir = path.join(value.root, '.nmg-sdlc', 'execute', session);
      await until(() => fs.existsSync(value.ghHung) && fs.existsSync(value.leasePath), 'the controller held in a step with its lease');
      const controller = value.controllerPid();
      enterMergeQueue(value.root, { issue: 42, branch: '42-ship-it', worktree: value.root, pid: controller });
      // The session goes away after its heartbeat was seen fresh.
      value.responder.stop();
      beat(dir, Date.now() - 120_000);
      const outcome = await until(() => readJson(path.join(dir, 'result.json')), 'the daemon recording the lost session');
      expect(outcome).toMatchObject({ session, status: 1 });
      expect(outcome.stderr.split('\n')[0]).toBe(SESSION_LOST);
      expect(fs.existsSync(value.leasePath)).toBe(false);
      expect(listMergeQueue(value.root)).toEqual([]);
      await until(() => gone(controller), 'the controller exiting');
      expect(readJson(path.join(value.root, '.nmg-sdlc', 'execute', 'results', `${claude}.json`)).lines)
        .toEqual(['/sdlc-execute stopped: supervising_session_lost']);
      // The released lease can be taken again: a later run resumes from branch evidence.
      const { acquireControllerLease } = await import('../sdlc-controller-lease.mjs');
      expect(() => acquireControllerLease({ projectRoot: value.root, runId: randomUUID() })).not.toThrow();
    }, 60_000);
  });
});
