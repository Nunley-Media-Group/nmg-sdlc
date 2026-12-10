// specs/833-queue-validations-that-need-the-same-exclusive-resource/spec.md: @SCN833-1 to @SCN833-6.
import { afterEach, describe, expect, it } from '@jest/globals';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { applySteeringPlan, createInitializePlan } from '../sdlc-steering.mjs';
import { loadSteeringRuntime } from '../../src/sdlc-steering-runtime.mjs';
import { runSteeringValidations } from '../../src/sdlc-verification-runtime.mjs';
import { acquireExclusiveResource, exclusiveResourceHolder, exclusiveResourceWaiters } from '../../src/exclusive-resource.mjs';
import { HOST_STATE_ENV } from '../../src/heavy-pool.mjs';

const TIMEOUT = 60_000;
const roots = [];
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });
const temp = (prefix) => { const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix))); roots.push(dir); return dir; };
const git = (root, ...args) => {
  const result = spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  if (result.status !== 0) throw new Error(result.stderr || result.stdout);
};
const node = (id, code, extra = {}) => ({ id, provider: 'builtin.command', required: true, when: { kind: 'always' },
  config: { program: process.execPath, args: ['-e', code], cwd: '.', env: [] }, ...extra });
/** A command that appends `start <tag>` to `log`, waits `delay` ms and appends `end <tag>`. */
const spanCommand = (log, tag, delay) => `const fs=require('node:fs');fs.appendFileSync(${JSON.stringify(log)},'start ${tag}\\n');`
  + `setTimeout(()=>fs.appendFileSync(${JSON.stringify(log)},'end ${tag}\\n'),${delay})`;
const lines = (log) => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean) : []);

/** A committed project on branch `work` whose manifest holds `validations`. */
async function project(validations, edit = (manifest) => manifest) {
  const root = temp('nmg-exclusive-');
  fs.mkdirSync(path.join(root, 'specs', '42-test'), { recursive: true });
  fs.writeFileSync(path.join(root, 'specs', '42-test', 'spec.md'), 'spec\n');
  fs.writeFileSync(path.join(root, '.gitignore'), '.nmg-sdlc/\n');
  await applySteeringPlan(root, createInitializePlan(root, { validations: [] }));
  const file = path.join(root, 'steering/manifest.json');
  fs.writeFileSync(file, `${JSON.stringify(edit({ ...JSON.parse(fs.readFileSync(file, 'utf8')), validations }), null, 2)}\n`);
  git(root, 'init', '-b', 'main');
  git(root, 'config', 'user.email', 'test@example.com');
  git(root, 'config', 'user.name', 'Test');
  git(root, 'add', '.');
  git(root, 'commit', '-m', 'baseline');
  git(root, 'checkout', '-b', 'work');
  return root;
}
const gate = (root, env, options = {}) => runSteeringValidations({ projectRoot: root, issue: 42, specDir: path.join(root, 'specs/42-test'), baseRef: 'main',
  verificationRunId: 'run-1', acquireExclusive: (request) => acquireExclusiveResource({ ...request, env, pollMs: 20 }), ...options });
const hostEnv = () => ({ [HOST_STATE_ENV]: temp('nmg-host-') });
const until = async (check) => { for (let tries = 0; tries < 500 && !check(); tries += 1) await new Promise((done) => { setTimeout(done, 10); }); };

describe('exclusive validation resources (#833)', () => {
  it('@SCN833-1 gates that declare the same exclusive resource never overlap', async () => {
    const env = hostEnv();
    const log = path.join(temp('nmg-log-'), 'spans.log');
    const [first, second] = await Promise.all(['a', 'b'].map((tag) => project([node('devices.run', spanCommand(log, tag, 300), { exclusive: 'devices' })])));
    const artifacts = await Promise.all([gate(first, env), gate(second, env)]);
    const spans = lines(log);
    expect(spans).toHaveLength(4);
    expect(spans[1]).toBe(spans[0].replace('start', 'end'));
    expect(spans[3]).toBe(spans[2].replace('start', 'end'));
    expect(artifacts.map((artifact) => artifact.ceiling)).toEqual([null, null]);
    const records = artifacts.map((artifact) => artifact.results[0].exclusive);
    expect(records.map((record) => record.name)).toEqual(['devices', 'devices']);
    expect(Math.max(...records.map((record) => record.waitedMs))).toBeGreaterThan(0);
    expect(Math.min(...records.map((record) => record.waitedMs))).toBe(0);
    expect(exclusiveResourceHolder('devices', { env })).toBeNull();
    expect(exclusiveResourceWaiters('devices', { env })).toEqual([]);
  }, TIMEOUT);

  it('@SCN833-2 the wait for an exclusive resource is outside the command and the heavy-job pool', async () => {
    const env = hostEnv();
    const log = path.join(temp('nmg-log-'), 'spans.log');
    const root = await project([node('devices.run', spanCommand(log, 'a', 10), { exclusive: 'devices', heavy: true })]);
    const held = await acquireExclusiveResource({ name: 'devices', label: 'other gate', env });
    expect(held.waitedMs).toBe(0);
    const explained = [];
    let slots = 0;
    const acquireSlot = async () => { slots += 1; return { slot: 1, waitedMs: 0, release() {} }; };
    const running = gate(root, env, { acquireSlot, onExplain: (text) => explained.push(text) });
    await until(() => exclusiveResourceWaiters('devices', { env }).length === 1 && explained.length > 0);
    await new Promise((done) => { setTimeout(done, 200); });
    expect(lines(log)).toEqual([]);
    expect(slots).toBe(0);
    expect(explained).toEqual([`#42: devices.run waits for the exclusive resource devices, held by other gate (pid ${process.pid})`]);
    expect(held.release()).toBe(true);
    const artifact = await running;
    expect(lines(log)).toEqual(['start a', 'end a']);
    expect(slots).toBe(1);
    expect(artifact.ceiling).toBeNull();
    expect(artifact.results[0]).toMatchObject({ effectiveStatus: 'passed', exclusive: { name: 'devices' }, heavy: { slot: 1, waitedMs: 0 } });
    expect(artifact.results[0].exclusive.waitedMs).toBeGreaterThanOrEqual(200);
    expect(exclusiveResourceHolder('devices', { env })).toBeNull();
  }, TIMEOUT);

  it('@SCN833-3 a dead holder is reclaimed and a cancelled waiter leaves no ticket', async () => {
    const env = hostEnv();
    const log = path.join(temp('nmg-log-'), 'spans.log');
    const root = await project([node('devices.run', spanCommand(log, 'a', 10), { exclusive: 'devices' })]);
    // A holder whose process has exited.
    const dead = spawnSync(process.execPath, ['-e', '']).pid;
    const dir = path.join(env[HOST_STATE_ENV], 'exclusive', 'devices');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'holder.lock'), JSON.stringify({ schemaVersion: 1, id: 'gone', pid: dead, label: 'crashed gate', startedAt: Date.now() - 1000 }));
    expect(exclusiveResourceHolder('devices', { env })).toMatchObject({ pid: dead, alive: false });
    const reclaimed = await gate(root, env);
    expect(reclaimed.ceiling).toBeNull();
    expect(lines(log)).toEqual(['start a', 'end a']);

    const held = await acquireExclusiveResource({ name: 'devices', label: 'live', env });
    const controller = new AbortController();
    // `--fresh`-style run: the passed result above must not be carried.
    const running = gate(root, env, { signal: controller.signal, reuse: false });
    await until(() => exclusiveResourceWaiters('devices', { env }).length === 1);
    controller.abort();
    const cancelled = await running;
    expect(cancelled.results[0]).toMatchObject({ effectiveStatus: 'incomplete', result: { summary: 'cancelled' } });
    expect(cancelled.ceiling).toBe('Incomplete');
    expect(lines(log)).toEqual(['start a', 'end a']);
    expect(exclusiveResourceHolder('devices', { env })).toMatchObject({ label: 'live', alive: true });
    expect(exclusiveResourceWaiters('devices', { env })).toEqual([]);
    expect(held.release()).toBe(true);
    expect(held.release()).toBe(false);
  }, TIMEOUT);

  it('@SCN833-5 the implement-stage run never waits: a busy resource leaves the validation for the controller\'s gate', async () => {
    const env = hostEnv();
    const log = path.join(temp('nmg-log-'), 'spans.log');
    const root = await project([node('devices.run', spanCommand(log, 'a', 10), { exclusive: 'devices' }), node('lint', '0')]);
    const held = await acquireExclusiveResource({ name: 'devices', label: 'other gate', env });
    const explained = [];
    const left = await gate(root, env, { stage: 'implement', onExplain: (text) => explained.push(text) });
    expect(lines(log)).toEqual([]);
    expect(left.results[0]).toMatchObject({ effectiveStatus: 'left_for_verify', exclusive: { name: 'devices', busy: true }, result: null });
    expect(left.results[1].effectiveStatus).toBe('passed');
    expect(left.leftForVerify).toEqual(['devices.run']);
    expect(left.ceiling).toBeNull();
    expect(explained).toEqual(["#42: devices.run is left for the controller's gate: the exclusive resource devices is in use"]);
    expect(exclusiveResourceWaiters('devices', { env })).toEqual([]);
    // The controller's gate at the same head carries nothing from the left result: it waits, then runs the command.
    const running = gate(root, env);
    await until(() => exclusiveResourceWaiters('devices', { env }).length === 1);
    expect(lines(log)).toEqual([]);
    expect(held.release()).toBe(true);
    const controller = await running;
    expect(lines(log)).toEqual(['start a', 'end a']);
    expect(controller.results[0]).toMatchObject({ effectiveStatus: 'passed', exclusive: { name: 'devices' } });
    expect(controller.leftForVerify).toBeUndefined();
    expect(controller.ceiling).toBeNull();
    // With the resource free, the implement-stage run takes it and runs the command itself.
    const free = await gate(root, env, { stage: 'implement', reuse: false });
    expect(free.results[0]).toMatchObject({ effectiveStatus: 'passed', exclusive: { name: 'devices', waitedMs: 0 } });
    expect(lines(log)).toHaveLength(4);
    expect(exclusiveResourceHolder('devices', { env })).toBeNull();
  }, TIMEOUT);

  it('@SCN833-6 a waiter whose ticket is removed from outside writes it again and is still served', async () => {
    const env = hostEnv();
    const dir = path.join(env[HOST_STATE_ENV], 'exclusive', 'devices');
    const held = await acquireExclusiveResource({ name: 'devices', label: 'holder', env });
    const first = acquireExclusiveResource({ name: 'devices', label: 'first', env, pollMs: 20 });
    await until(() => exclusiveResourceWaiters('devices', { env }).length === 1);
    const [before] = exclusiveResourceWaiters('devices', { env });
    for (const file of fs.readdirSync(dir)) if (file.startsWith('ticket-')) fs.rmSync(path.join(dir, file));
    await until(() => exclusiveResourceWaiters('devices', { env }).length === 1);
    expect(exclusiveResourceWaiters('devices', { env })).toEqual([before]);
    expect(held.release()).toBe(true);
    const granted = await first;
    expect(granted.waitedMs).toBeGreaterThan(0);
    expect(exclusiveResourceHolder('devices', { env })).toMatchObject({ label: 'first', alive: true });
    // The whole directory cleared while a second waiter waits: the resource is then free, and the waiter takes it.
    const second = acquireExclusiveResource({ name: 'devices', label: 'second', env, pollMs: 20 });
    await until(() => exclusiveResourceWaiters('devices', { env }).length === 1);
    fs.rmSync(dir, { recursive: true, force: true });
    const taken = await second;
    expect(exclusiveResourceHolder('devices', { env })).toMatchObject({ label: 'second', alive: true });
    expect(granted.release()).toBe(false);
    expect(taken.release()).toBe(true);
    expect(exclusiveResourceWaiters('devices', { env })).toEqual([]);
  }, TIMEOUT);

  it('@SCN833-4 the manifest accepts a resource name and refuses anything else', async () => {
    const root = await project([node('devices.run', '0', { exclusive: 'devices' })]);
    const file = path.join(root, 'steering/manifest.json');
    expect((await loadSteeringRuntime(root)).validations[0].exclusive).toBe('devices');
    const rewrite = (edit) => { const manifest = JSON.parse(fs.readFileSync(file, 'utf8')); edit(manifest); fs.writeFileSync(file, `${JSON.stringify(manifest, null, 2)}\n`); };
    for (const value of [true, '', '../devices', 'a/b', 'Devices', ['devices'], 'x'.repeat(65)]) {
      rewrite((manifest) => { manifest.validations[0].exclusive = value; });
      await expect(loadSteeringRuntime(root)).rejects.toMatchObject({ reasonCode: 'steering_validation_invalid' });
    }
    // The coverage run replaces an opted-in validation's own command, so `exclusive` needs `afterCoverage` there.
    rewrite((manifest) => {
      manifest.selection = { docPaths: ['docs/**'], fallbackPaths: ['package.json'] };
      Object.assign(manifest.validations[0], { exclusive: 'devices', tier: 'change', selection: true });
    });
    await expect(loadSteeringRuntime(root)).rejects.toMatchObject({ reasonCode: 'steering_validation_invalid' });
    rewrite((manifest) => { manifest.validations[0].afterCoverage = true; });
    expect((await loadSteeringRuntime(root)).validations[0]).toMatchObject({ exclusive: 'devices', afterCoverage: true });
  }, TIMEOUT);
});
