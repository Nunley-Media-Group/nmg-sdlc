import { afterEach, describe, expect, it, jest } from '@jest/globals';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { applySteeringPlan, createInitializePlan } from '../sdlc-steering.mjs';
import { evaluateCondition, runSteeringValidations, validationResultCoverage, verificationCeiling } from '../../src/sdlc-verification-runtime.mjs';
import {
  acquireControllerLease,
  releaseControllerLease,
} from '../sdlc-controller-lease.mjs';

const SCRIPTS_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const VERIFY_SCRIPT = path.join(SCRIPTS_ROOT, 'sdlc-verify-steering.mjs');
const STEERING_SCRIPT = path.join(SCRIPTS_ROOT, 'sdlc-steering.mjs');
const CURRENT_SPECS_SCRIPT = path.join(SCRIPTS_ROOT, 'verify-current-specs.mjs');

function run(root, program, args) {
  const result = spawnSync(program, args, { cwd: root, encoding: 'utf8', shell: false });
  if (result.status !== 0) throw new Error(result.stderr || result.stdout);
}
async function fixture(validations) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nmg-verification-'));
  fs.mkdirSync(path.join(root, 'specs', '42-test'), { recursive: true });
  for (const name of ['requirements.md', 'design.md', 'tasks.md', 'feature.gherkin']) fs.writeFileSync(path.join(root, 'specs', '42-test', name), `${name}\n`);
  fs.writeFileSync(path.join(root, 'evidence.json'), '{"ok":true}\n');
  await applySteeringPlan(root, createInitializePlan(root, { validations }));
  run(root, 'git', ['init']);
  run(root, 'git', ['config', 'user.email', 'test@example.com']);
  run(root, 'git', ['config', 'user.name', 'Test']);
  run(root, 'git', ['add', '.']);
  run(root, 'git', ['commit', '-m', 'test fixture']);
  return root;
}
function command(id, code, required = true, when = { kind: 'always' }) {
  return { id, provider: 'builtin.command', required, when, config: { program: process.execPath, args: ['-e', code], cwd: '.', env: [] } };
}

const processFixtures = [];
afterEach(async () => {
  jest.restoreAllMocks();
  for (const child of processFixtures.splice(0)) {
    const closed = new Promise(resolve => child.once('close', resolve));
    try { process.kill(-child.pid, 'SIGKILL'); } catch (error) {
      if (error.code !== 'ESRCH') throw error;
    }
    if (child.exitCode === null && child.signalCode === null) await closed;
  }
});

async function untilGone(pid) {
  const deadline = Date.now() + 5000;
  for (;;) {
    try { process.kill(pid, 0); } catch (error) {
      if (error.code === 'ESRCH') return;
      throw error;
    }
    if (Date.now() >= deadline) throw new Error(`Owned descendant ${pid} survived cleanup`);
    await new Promise(resolve => setTimeout(resolve, 10));
  }
}


describe('validation result coverage', () => {
  it('treats zero declarations and zero results as complete', () => {
    expect(validationResultCoverage([], [])).toEqual({
      declared: 0,
      recorded: 0,
      complete: true,
      missing: [],
      duplicate: [],
      unknown: [],
    });
  });

  it('fails closed for missing, duplicate, and unknown result ids', () => {
    const validations = [{ id: 'required.one' }, { id: 'required.two' }];
    const results = [
      { id: 'required.one' },
      { id: 'required.one' },
      { id: 'unknown.result' },
    ];
    const coverage = validationResultCoverage(validations, results);
    expect(coverage).toEqual({
      declared: 2,
      recorded: 3,
      complete: false,
      missing: ['required.two'],
      duplicate: ['required.one'],
      unknown: ['unknown.result'],
    });
    expect(verificationCeiling([], coverage)).toBe('Incomplete');
  });
});
describe('deterministic verification runtime', () => {
  it('records complete coverage when the manifest declares no validations', async () => {
    const root = await fixture([]);
    const artifact = await runSteeringValidations({ projectRoot: root, issue: 42, specDir: path.join(root, 'specs', '42-test'), baseRef: 'HEAD' });
    expect(artifact).toMatchObject({
      ceiling: null,
      coverage: {
        declared: 0,
        recorded: 0,
        complete: true,
        missing: [],
        duplicate: [],
        unknown: [],
      },
      results: [],
    });
    const cli = spawnSync(process.execPath, [
      VERIFY_SCRIPT,
      '--project', root,
      '--issue', '42',
      '--spec', 'specs/42-test',
      '--base', 'HEAD',
    ], { cwd: root, encoding: 'utf8', shell: false });
    expect(cli.status).toBe(0);
    expect(JSON.parse(cli.stdout)).toMatchObject({
      ok: true,
      ceiling: null,
      issue: 42,
      coverage: {
        declared: 0,
        recorded: 0,
        complete: true,
      },
    });
  });

  it('runs audited CLIs through a linked plugin path while imports stay inert', async () => {
    const root = await fixture([]);
    const installRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'nmg-linked-plugin-'));
    const linkedPlugin = path.join(installRoot, 'nmg-sdlc');
    fs.symlinkSync(path.dirname(SCRIPTS_ROOT), linkedPlugin, process.platform === 'win32' ? 'junction' : 'dir');
    const linkedSteering = path.join(linkedPlugin, 'scripts', path.basename(STEERING_SCRIPT));
    const linkedVerifier = path.join(linkedPlugin, 'scripts', path.basename(VERIFY_SCRIPT));
    const linkedCurrentSpecs = path.join(linkedPlugin, 'scripts', path.basename(CURRENT_SPECS_SCRIPT));
    const artifactPath = path.join(root, '.nmg-sdlc', 'verification', '42.json');

    const importOnly = spawnSync(process.execPath, [
      '--input-type=module',
      '--eval',
      [
        `await import(${JSON.stringify(pathToFileURL(linkedSteering).href)});`,
        `await import(${JSON.stringify(pathToFileURL(linkedVerifier).href)});`,
        `await import(${JSON.stringify(pathToFileURL(linkedCurrentSpecs).href)});`,
      ].join('\n'),
    ], { cwd: root, encoding: 'utf8', shell: false });
    expect(importOnly.status).toBe(0);
    expect(importOnly.stdout).toBe('');
    expect(fs.existsSync(artifactPath)).toBe(false);

    const inspect = spawnSync(process.execPath, [
      linkedSteering,
      'inspect',
      '--project', root,
    ], { cwd: root, encoding: 'utf8', shell: false });
    expect(inspect.status).toBe(0);
    expect(JSON.parse(inspect.stdout)).toMatchObject({
      ok: true,
      state: 'valid',
      manifest: { schemaVersion: 1 },
    });

    const currentSpecs = spawnSync(process.execPath, [
      linkedCurrentSpecs,
      path.dirname(SCRIPTS_ROOT),
    ], { cwd: root, encoding: 'utf8', shell: false });
    expect(currentSpecs.status).toBe(0);
    expect(currentSpecs.stdout).toContain('Current spec verification passed:');

    const verify = spawnSync(process.execPath, [
      linkedVerifier,
      '--project', root,
      '--issue', '42',
      '--spec', 'specs/42-test',
      '--base', 'HEAD',
    ], { cwd: root, encoding: 'utf8', shell: false });
    expect(verify.status).toBe(0);
    expect(JSON.parse(verify.stdout)).toMatchObject({
      ok: true,
      issue: 42,
      coverage: { complete: true },
    });
    expect(fs.existsSync(artifactPath)).toBe(true);
  });

  it('rejects an unscoped verifier under an execute lease and accepts the exact run id', async () => {
    const root = await fixture([]);
    const lease = acquireControllerLease({
      projectRoot: root,
      runId: 'execute-run',
      controllerPaneId: 'execute-pane',
    });
    const artifactPath = path.join(root, '.nmg-sdlc/verification/42.json');
    const args = [
      VERIFY_SCRIPT,
      '--project', root,
      '--issue', '42',
      '--spec', 'specs/42-test',
      '--base', 'HEAD',
    ];

    const rejected = spawnSync(process.execPath, args, {
      cwd: root,
      encoding: 'utf8',
      shell: false,
    });
    expect(rejected.status).toBe(1);
    expect(JSON.parse(rejected.stdout)).toMatchObject({
      ok: false,
      reasonCode: 'controller_lease_held',
    });
    expect(fs.existsSync(artifactPath)).toBe(false);

    const scoped = spawnSync(process.execPath, [
      ...args,
      '--controller-run-id', 'execute-run',
    ], { cwd: root, encoding: 'utf8', shell: false });
    expect(scoped.status).toBe(0);
    expect(JSON.parse(scoped.stdout)).toMatchObject({ ok: true, issue: 42 });
    expect(releaseControllerLease(lease)).toBe(true);
  });

  it('runs every applicable validation and writes identity-bound evidence', async () => {
    const root = await fixture([
      command('required.pass', 'process.stdout.write("ok")'),
      { id: 'artifact.pass', provider: 'builtin.artifact', required: true, when: { kind: 'always' }, config: { path: 'evidence.json', checks: ['nonempty', 'json'] } },
      command('not.changed', 'process.exit(9)', true, { kind: 'changed_paths', include: ['src/**'] }),
    ]);
    const artifact = await runSteeringValidations({
      projectRoot: root,
      issue: 42,
      specDir: path.join(root, 'specs', '42-test'),
      baseRef: 'HEAD',
      verificationRunId: 'outer-verification-run',
    });
    expect(artifact.ceiling).toBeNull();
    expect(artifact.coverage).toEqual({
      declared: 3,
      recorded: 3,
      complete: true,
      missing: [],
      duplicate: [],
      unknown: [],
    });
    expect(artifact.results.map(({ effectiveStatus }) => effectiveStatus)).toEqual(['passed', 'passed', 'skipped']);
    expect(artifact.results[0].request.identity).toEqual(expect.objectContaining({ headSha: expect.stringMatching(/^[a-f0-9]{40}$/), treeState: 'clean', specHash: expect.stringMatching(/^sha256:/), steeringHash: expect.stringMatching(/^sha256:/), validationConfigHash: expect.stringMatching(/^sha256:/) }));
    expect(artifact.results[0].request.verification).toEqual({
      runId: 'outer-verification-run',
      issue: 42,
      specPath: 'specs/42-test',
    });
    expect(fs.existsSync(path.join(root, '.nmg-sdlc', 'verification', '42.json'))).toBe(true);
  });

  it('hashes untracked directories and preserves complete rename paths', async () => {
    const root = await fixture([
      command('renamed.path', 'process.stdout.write("ok")', true, {
        kind: 'changed_paths',
        include: ['renamed/**'],
      }),
    ]);
    fs.writeFileSync(path.join(root, 'old.txt'), 'tracked\n');
    run(root, 'git', ['add', 'old.txt']);
    run(root, 'git', ['commit', '-m', 'tracked rename source']);
    fs.mkdirSync(path.join(root, 'renamed'));
    run(root, 'git', ['mv', 'old.txt', 'renamed/destination.txt']);
    fs.mkdirSync(path.join(root, 'untracked', 'nested'), { recursive: true });
    fs.writeFileSync(path.join(root, 'untracked', 'nested', 'evidence.txt'), 'evidence\n');

    const artifact = await runSteeringValidations({
      projectRoot: root,
      issue: 42,
      specDir: path.join(root, 'specs', '42-test'),
      baseRef: 'HEAD',
    });
    expect(artifact.results[0].effectiveStatus).toBe('passed');
    expect(artifact.results[0].request.identity).toMatchObject({
      treeState: 'dirty',
      dirtyDiffHash: expect.stringMatching(/^sha256:/),
    });
  });

  it('records identity for a tracked diff larger than the default child-process buffer', async () => {
    const root = await fixture([command('large.pass', 'process.exit(0)')]);
    fs.writeFileSync(path.join(root, 'evidence.json'), `${'x'.repeat(2 * 1024 * 1024)}\n`);
    const artifact = await runSteeringValidations({ projectRoot: root, issue: 42, specDir: path.join(root, 'specs', '42-test'), baseRef: 'HEAD' });
    expect(artifact.runtimeError).toBeUndefined();
    expect(artifact.ceiling).toBeNull();
    expect(artifact.results[0].request.identity).toMatchObject({ treeState: 'dirty', dirtyDiffHash: expect.stringMatching(/^sha256:/) });
  });

  it('caps required failures while optional failures remain recorded', async () => {
    const root = await fixture([command('required.fail', 'process.exit(2)'), command('optional.fail', 'process.exit(3)', false)]);
    const artifact = await runSteeringValidations({ projectRoot: root, issue: 42, specDir: path.join(root, 'specs', '42-test'), baseRef: 'HEAD' });
    expect(artifact.ceiling).toBe('Fail');
    expect(artifact.results.map(({ effectiveStatus }) => effectiveStatus)).toEqual(['failed', 'failed']);
    expect(verificationCeiling([artifact.results[1]])).toBeNull();
  });

  it('ignores a legacy timeout and preserves eventual success', async () => {
    const validations = [
      { ...command('required.slow', 'setTimeout(() => process.stdout.write("done"), 40)'), timeoutMs: 1 },
      { id: 'external.bad', provider: 'builtin.external-evidence', required: true, when: { kind: 'always' }, config: { path: 'evidence.json' } },
    ];
    const root = await fixture(validations);
    const artifact = await runSteeringValidations({ projectRoot: root, issue: 42, specDir: path.join(root, 'specs', '42-test'), baseRef: 'HEAD' });
    expect(artifact.ceiling).toBe('Incomplete');
    expect(artifact.results.map(({ effectiveStatus }) => effectiveStatus)).toEqual(['passed', 'incomplete']);
    expect(artifact.results[0].request).not.toHaveProperty('timeoutMs');
    expect(artifact.results[0].result.evidence[0].stdout).toBe('done');
  });

  it('passes an immutable request to a trusted extension provider', async () => {
    const root = await fixture([]);
    fs.mkdirSync(path.join(root, 'steering', 'extensions'), { recursive: true });
    fs.writeFileSync(path.join(root, 'steering', 'extensions', 'real-provider.mjs'), [
      'export const extension = Object.freeze({',
      '  schemaVersion: 1,',
      '  id: "test.extension",',
      '  providers: Object.freeze({',
      '    "project.real": async (request) => {',
      '      await new Promise((resolve) => setTimeout(resolve, 30));',
      '      return {',
      '        schemaVersion: 1,',
      '        status: Object.isFrozen(request) && Object.isFrozen(request.config) && request.signal === undefined ? "passed" : "failed",',
      '        summary: "extension provider ran",',
      '        identity: request.identity,',
      '        evidence: [{ kind: "extension", summary: request.validationId, artifact: null }],',
      '      };',
      '    },',
      '  }),',
      '});',
      '',
    ].join('\n'));
    const manifestPath = path.join(root, 'steering', 'manifest.json');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    manifest.extensions.push({ id: 'test.extension', path: 'steering/extensions/real-provider.mjs', providers: ['project.real'] });
    manifest.validations.push({ id: 'extension.pass', provider: 'project.real', required: true, when: { kind: 'always' }, timeoutMs: 1, config: { value: 1 } });
    fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
    run(root, 'git', ['add', '.']);
    run(root, 'git', ['commit', '-m', 'register extension']);

    const artifact = await runSteeringValidations({ projectRoot: root, issue: 42, specDir: path.join(root, 'specs', '42-test'), baseRef: 'HEAD' });
    expect(artifact.ceiling).toBeNull();
    expect(artifact.results[0].effectiveStatus).toBe('passed');

    const controller = new AbortController();
    setTimeout(() => controller.abort(), 5);
    const cancelled = await runSteeringValidations({
      projectRoot: root,
      issue: 42,
      specDir: path.join(root, 'specs', '42-test'),
      baseRef: 'HEAD',
      signal: controller.signal,
    });
    expect(cancelled.ceiling).toBe('Incomplete');
    expect(cancelled.results[0].result.summary).toBe('cancelled');
  });
  it('defers required project providers (never passes them) when a required local builtin.command fails or is incomplete, and invokes them normally once local required commands are green', async () => {
    const root = await fixture([]);
    fs.mkdirSync(path.join(root, 'steering', 'extensions'), { recursive: true });
    fs.writeFileSync(path.join(root, 'steering', 'extensions', 'defer-test-provider.mjs'), [
      'export const extension = Object.freeze({',
      '  schemaVersion: 1,',
      '  id: "test.defer",',
      '  providers: Object.freeze({',
      '    "project.defertest": (request) => ({',
      '      schemaVersion: 1,',
      '      status: "passed",',
      '      summary: "project provider invoked",',
      '      identity: request.identity,',
      '      evidence: [{ kind: "extension", summary: request.validationId, artifact: null }],',
      '    }),',
      '  }),',
      '});',
      '',
    ].join('\n'));
    const manifestPath = path.join(root, 'steering', 'manifest.json');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    manifest.extensions.push({ id: 'test.defer', path: 'steering/extensions/defer-test-provider.mjs', providers: ['project.defertest'] });
    // failing local required cmd + project
    manifest.validations = [
      command('repository.tests', 'process.exit(42)'),
      { id: 'repository.nmg-sdlc-smoke', provider: 'project.defertest', required: true, when: { kind: 'always' }, config: {} },
    ];
    fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
    run(root, 'git', ['add', '.']);
    run(root, 'git', ['commit', '-m', 'setup defer test']);

    const failedLocal = await runSteeringValidations({ projectRoot: root, issue: 42, specDir: path.join(root, 'specs', '42-test'), baseRef: 'HEAD' });
    expect(failedLocal.ceiling).toBe('Incomplete');
    expect(failedLocal.results.map(r => ({id: r.id, effectiveStatus: r.effectiveStatus}))).toEqual([
      { id: 'repository.tests', effectiveStatus: 'failed' },
      { id: 'repository.nmg-sdlc-smoke', effectiveStatus: 'incomplete' },
    ]);
    const smokeResult = failedLocal.results.find(r => r.id === 'repository.nmg-sdlc-smoke');
    expect(smokeResult.result.summary).toBe('deferred until required local validations pass');
    expect(smokeResult.required).toBe(true);

    // now fix the local cmd to pass, should invoke provider
    manifest.validations[0] = command('repository.tests', 'process.exit(0)');
    fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
    run(root, 'git', ['add', '.']);
    run(root, 'git', ['commit', '-m', 'fix local to green']);

    const greenLocal = await runSteeringValidations({ projectRoot: root, issue: 42, specDir: path.join(root, 'specs', '42-test'), baseRef: 'HEAD' });
    expect(greenLocal.ceiling).toBeNull();
    expect(greenLocal.results.map(r => ({id: r.id, effectiveStatus: r.effectiveStatus}))).toEqual([
      { id: 'repository.tests', effectiveStatus: 'passed' },
      { id: 'repository.nmg-sdlc-smoke', effectiveStatus: 'passed' },
    ]);
    expect(greenLocal.results[1].result.summary).toBe('project provider invoked');
  });


  (process.platform === 'win32' ? it.skip : it).each(['cancel', 'SIGKILL', 'denied'])(
    'settles owned descendant cleanup truthfully on command %s',
    async (mode) => {
      const source = `
        const { spawn } = require('node:child_process');
        const descendant = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {
          stdio: ['ignore', 'inherit', 'inherit'],
        });
        process.stderr.write('owned stderr\\n');
        process.stdout.write(JSON.stringify({ pid: descendant.pid }) + '\\n');
        setInterval(() => {}, 1000);
      `;
      const root = await fixture([command('required.owned.tree', source)]);
      const foreign = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { detached: true, stdio: 'ignore' });
      processFixtures.push(foreign);
      const controller = new AbortController();
      let owned;
      let ready;
      const treeReady = new Promise(resolve => { ready = resolve; });
      const pending = runSteeringValidations({
        projectRoot: root, issue: 42, specDir: path.join(root, 'specs', '42-test'),
        baseRef: 'HEAD', signal: controller.signal,
        spawnCommand: (program, args, options) => {
          owned = spawn(program, args, options);
          processFixtures.push(owned);
          let output = '';
          let tree;
          let stderrReady = false;
          const markReady = () => { if (tree && stderrReady) ready(tree); };
          owned.stdout.on('data', chunk => {
            output += chunk;
            if (output.includes('\n')) {
              tree = JSON.parse(output.trim());
              markReady();
            }
          });
          owned.stderr.on('data', () => { stderrReady = true; markReady(); });
          return owned;
        },
      });
      const descendant = await treeReady;
      if (mode === 'denied') {
        const kill = process.kill;
        jest.spyOn(process, 'kill').mockImplementation((pid, signal) => {
          if (pid === -owned.pid) throw Object.assign(new Error('fixture group termination denied'), { code: 'EPERM' });
          return kill(pid, signal);
        });
      }
      if (mode === 'cancel') controller.abort();
      else owned.kill('SIGKILL');
      const artifact = await pending;
      expect(artifact.ceiling).toBe(mode === 'SIGKILL' ? 'Fail' : 'Incomplete');
      expect(artifact.results[0].effectiveStatus).toBe(mode === 'SIGKILL' ? 'failed' : 'incomplete');
      if (mode === 'denied') {
        expect(artifact.results[0].result.summary).toContain('process-loss cleanup failed');
      } else {
        expect(artifact.results[0].result.summary).toBe(mode === 'cancel' ? 'command cancelled' : 'command exited by signal SIGKILL');
      }
      expect(artifact.results[0].result.evidence[0].stdout).toContain(String(descendant.pid));
      expect(artifact.results[0].result.evidence[0].stderr).toContain('owned stderr');
      if (mode === 'denied') {
        expect(() => process.kill(descendant.pid, 0)).not.toThrow();
      } else {
        await untilGone(descendant.pid);
        expect(() => process.kill(descendant.pid, 0)).toThrow();
      }
      expect(() => process.kill(foreign.pid, 0)).not.toThrow();
    },
    15_000,
  );

  (process.platform === 'win32' ? it.skip : it)('lets a cancelled command\'s shell EXIT trap release its lock (#652 AC3)', async () => {
    const lock = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'nmg-lock-')), 'lock');
    // A manifest command may not be a shell, so the leader starts the shell that holds the lock, as a test script would.
    const script = `mkdir '${lock}'; trap "rmdir '${lock}'" EXIT; echo ready; sleep 600 & wait`;
    const root = await fixture([command('required.locked',
      `require('node:child_process').spawnSync('bash', ['-c', ${JSON.stringify(script)}], { stdio: 'inherit' })`)]);
    const controller = new AbortController();
    let ready;
    const started = new Promise(resolve => { ready = resolve; });
    const pending = runSteeringValidations({
      projectRoot: root, issue: 42, specDir: path.join(root, 'specs', '42-test'), baseRef: 'HEAD', signal: controller.signal,
      spawnCommand: (program, args, options) => {
        const owned = spawn(program, args, options);
        processFixtures.push(owned);
        owned.stdout.once('data', ready);
        return owned;
      },
    });
    await started;
    expect(fs.existsSync(lock)).toBe(true);
    controller.abort();
    const artifact = await pending;
    expect(artifact.results[0].result.summary).toBe('command cancelled');
    expect(fs.existsSync(lock)).toBe(false);
  }, 15_000);

  it('drains both output streams before recording normal command completion', async () => {
    const root = await fixture([command('required.drained', `
      process.stdout.write('o'.repeat(60000) + 'stdout-end');
      process.stderr.write('e'.repeat(60000) + 'stderr-end');
    `)]);
    const artifact = await runSteeringValidations({
      projectRoot: root, issue: 42, specDir: path.join(root, 'specs', '42-test'), baseRef: 'HEAD',
    });
    expect(artifact.results[0].effectiveStatus).toBe('passed');
    expect(artifact.results[0].result.evidence[0].stdout).toBe('o'.repeat(60000) + 'stdout-end');
    expect(artifact.results[0].result.evidence[0].stderr).toBe('e'.repeat(60000) + 'stderr-end');
  });

  it('does not launch a command when cancellation is already explicit', async () => {
    const root = await fixture([command('required.pre.cancelled', 'process.stdout.write("unexpected")')]);
    const controller = new AbortController();
    controller.abort();
    const artifact = await runSteeringValidations({
      projectRoot: root,
      issue: 42,
      specDir: path.join(root, 'specs', '42-test'),
      baseRef: 'HEAD',
      signal: controller.signal,
    });
    expect(artifact.results[0].result.summary).toBe('command cancelled');
    expect(artifact.results[0].result.evidence).toEqual([]);
  });

  it('classifies confirmed command process loss as incomplete', async () => {
    const root = await fixture([command('required.process.lost', 'unused')]);
    const spawnCommand = () => {
      const child = new EventEmitter();
      child.pid = undefined;
      child.exitCode = null;
      child.signalCode = null;
      child.stdout = new PassThrough();
      child.stderr = new PassThrough();
      queueMicrotask(() => child.emit('close', null, null));
      return child;
    };
    const artifact = await runSteeringValidations({
      projectRoot: root,
      issue: 42,
      specDir: path.join(root, 'specs', '42-test'),
      baseRef: 'HEAD',
      spawnCommand,
    });
    expect(artifact.ceiling).toBe('Incomplete');
    expect(artifact.results[0].result.summary).toBe('command process lost');
  });

  it('records an incomplete artifact when the base ref cannot be diffed', async () => {
    const root = await fixture([command('changed.pass', 'process.exit(0)', true, { kind: 'changed_paths', include: ['src/**'] })]);
    const artifact = await runSteeringValidations({ projectRoot: root, issue: 42, specDir: path.join(root, 'specs', '42-test'), baseRef: 'missing-base-ref' });
    expect(artifact).toMatchObject({ ceiling: 'Incomplete', changedPaths: [], results: [] });
    expect(artifact).not.toHaveProperty('coverage');
    expect(artifact.runtimeError.summary).toContain('missing-base-ref');
  });

  it('replaces stale success evidence when identity setup fails', async () => {
    const root = await fixture([command('required.pass', 'process.exit(0)')]);
    const artifactPath = path.join(root, '.nmg-sdlc', 'verification', '42.json');
    fs.mkdirSync(path.dirname(artifactPath), { recursive: true });
    fs.writeFileSync(artifactPath, '{"ceiling":null,"stale":true}\n');
    fs.rmSync(path.join(root, 'specs', '42-test', 'design.md'));

    const artifact = await runSteeringValidations({ projectRoot: root, issue: 42, specDir: path.join(root, 'specs', '42-test'), baseRef: 'HEAD' });
    expect(artifact).toMatchObject({ ceiling: 'Incomplete', results: [] });
    expect(artifact).not.toHaveProperty('coverage');
    expect(JSON.parse(fs.readFileSync(artifactPath, 'utf8'))).not.toHaveProperty('stale');
  });

  it('evaluates the closed condition kinds before provider launch', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nmg-condition-'));
    fs.writeFileSync(path.join(root, 'exists.txt'), 'x');
    expect(evaluateCondition({ kind: 'always' }, { projectRoot: root, paths: [] })).toBe(true);
    expect(evaluateCondition({ kind: 'changed_paths', include: ['src/**'], exclude: ['src/generated/**'] }, { projectRoot: root, paths: ['src/a.mjs'] })).toBe(true);
    expect(evaluateCondition({ kind: 'changed_paths', include: ['src/**'], exclude: ['src/generated/**'] }, { projectRoot: root, paths: ['src/generated/a.mjs'] })).toBe(false);
    expect(evaluateCondition({ kind: 'path_exists', path: 'exists.txt' }, { projectRoot: root, paths: [] })).toBe(true);
    expect(evaluateCondition({ kind: 'glob_exists', root: '.', pattern: '*.txt' }, { projectRoot: root, paths: [] })).toBe(true);
  });
});

describe('gate evidence for large command output (#546)', () => {
  // A ~5 MB run whose test-runner failure lines come first, then a long run of progress lines, then a final summary.
  const LARGE_FAILING_RUN = [
    'let size = 0; const out = [];',
    'const push = (line) => { out.push(line); size += line.length + 1; };',
    'push("FAILED tests/test_x.py::test_case_0 - AssertionError");',
    'push("FAILED tests/test_x.py::test_case_1 - AssertionError");',
    'push("  ● Parser › rejects bad input");',
    'push("not ok 2 - tap case");',
    'for (let i = 0; size < 5_000_000; i += 1) push(`progress line ${i} ${".".repeat(60)}`);',
    'push("== 2 failed in 12.00s ==");',
    'process.stdout.write(out.join("\\n") + "\\n");',
    'process.exitCode = 1;',
  ].join('\n');

  it('names the failing test lines in the evidence and the summary, and links a log of the full output', async () => {
    const root = await fixture([command('repository.tests', LARGE_FAILING_RUN)]);
    const artifact = await runSteeringValidations({ projectRoot: root, issue: 42, specDir: path.join(root, 'specs', '42-test'), baseRef: 'HEAD' });
    const entry = artifact.results.find((item) => item.id === 'repository.tests');
    expect(entry.result.status).toBe('failed');
    const [evidence] = entry.result.evidence;
    const expectedFailures = [
      'FAILED tests/test_x.py::test_case_0 - AssertionError',
      'FAILED tests/test_x.py::test_case_1 - AssertionError',
      '● Parser › rejects bad input',
      'not ok 2 - tap case',
    ];
    expect(evidence.failures).toEqual(expectedFailures);
    expect(entry.result.summary).toContain(`failures: ${expectedFailures.join(' | ')}`);
    expect(evidence.headSha).toBe(spawnSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).stdout.trim());
    expect(evidence.artifact).toBe('.nmg-sdlc/verification/42/repository.tests.log');
    const log = fs.readFileSync(path.join(root, evidence.artifact), 'utf8');
    expect(log.startsWith('== stdout ==\nFAILED tests/test_x.py::test_case_0')).toBe(true);
    expect(log).toContain('== 2 failed in 12.00s ==\n\n== stderr ==\n');
    expect(log.length).toBeGreaterThan(5_000_000);
    // stdout keeps only the last 65536 characters behind a marker that counts what was cut.
    expect(evidence.stdout).toMatch(/^\[truncated \d+ characters\]\n/);
    const kept = evidence.stdout.slice(evidence.stdout.indexOf('\n') + 1);
    expect(kept).toHaveLength(65536);
    expect(kept.endsWith('== 2 failed in 12.00s ==\n')).toBe(true);
    expect(evidence.stderr).toBe('');
  });

  it('keeps a passing run free of failure lines and its full log', async () => {
    const root = await fixture([command('repository.tests', 'process.stdout.write("all green\\n");')]);
    const artifact = await runSteeringValidations({ projectRoot: root, issue: 42, specDir: path.join(root, 'specs', '42-test'), baseRef: 'HEAD' });
    const [evidence] = artifact.results.find((item) => item.id === 'repository.tests').result.evidence;
    expect(evidence).toMatchObject({ kind: 'command', failures: [], stdout: 'all green\n', stderr: '' });
    expect(fs.readFileSync(path.join(root, evidence.artifact), 'utf8')).toBe('== stdout ==\nall green\n\n== stderr ==\n');
  });
});

describe('implement leaves verify-prepared validations for verify (#673)', () => {
  // A command that appends to a marker outside the project each time it runs, so a test can tell whether it ran.
  const markerDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'nmg-prepared-marker-'));
  function markedCommand(id, marker, { exitCode = 0, preparedBy = 'verify', when = { kind: 'always' } } = {}) {
    const code = `require('node:fs').appendFileSync(${JSON.stringify(marker)}, 'ran\\n'); process.exit(${exitCode});`;
    return { ...command(id, code, true, when), ...(preparedBy ? { preparedBy } : {}) };
  }
  // A change that selects the validation: `evidence.json` differs from the committed fixture.
  const selectedByChange = { kind: 'changed_paths', include: ['evidence.json'] };
  const specDirOf = (root) => path.join(root, 'specs', '42-test');

  it('@SCN001 implement does not run a verify-prepared validation, records it left for verify, and exits 0', async () => {
    const marker = path.join(markerDir(), 'ran.txt');
    const root = await fixture([markedCommand('prepared.check', marker, { when: selectedByChange })]);
    fs.writeFileSync(path.join(root, 'evidence.json'), '{"ok":false}\n');
    const artifact = await runSteeringValidations({ projectRoot: root, issue: 42, specDir: specDirOf(root), baseRef: 'HEAD', stage: 'implement' });
    expect(fs.existsSync(marker)).toBe(false);
    expect(artifact).toMatchObject({
      ceiling: null,
      leftForVerify: ['prepared.check'],
      results: [{ id: 'prepared.check', applicable: true, effectiveStatus: 'left_for_verify', preparedBy: 'verify', result: null }],
    });
    const cli = spawnSync(process.execPath, [
      VERIFY_SCRIPT, '--project', root, '--issue', '42', '--spec', 'specs/42-test', '--base', 'HEAD', '--stage', 'implement',
    ], { cwd: root, encoding: 'utf8', shell: false });
    expect(cli.status).toBe(0);
    expect(JSON.parse(cli.stdout)).toMatchObject({ ok: true, ceiling: null, leftForVerify: ['prepared.check'] });
    expect(fs.existsSync(marker)).toBe(false);
  });

  it.each([
    ['passed', null, 0],
    ['failed', 'Fail', 1],
  ])('@SCN003 verify runs a left-for-verify validation at the merging head; a %s result gives ceiling %s', async (status, ceiling, exitCode) => {
    const marker = path.join(markerDir(), 'ran.txt');
    const root = await fixture([markedCommand('prepared.check', marker, { exitCode, when: selectedByChange })]);
    fs.writeFileSync(path.join(root, 'evidence.json'), '{"ok":false}\n');
    const implement = await runSteeringValidations({ projectRoot: root, issue: 42, specDir: specDirOf(root), baseRef: 'HEAD', stage: 'implement' });
    expect(implement.leftForVerify).toEqual(['prepared.check']);
    expect(fs.existsSync(marker)).toBe(false);
    const verify = await runSteeringValidations({ projectRoot: root, issue: 42, specDir: specDirOf(root), baseRef: 'HEAD' });
    expect(fs.existsSync(marker)).toBe(true);
    expect(verify).toMatchObject({
      ceiling,
      results: [{ id: 'prepared.check', effectiveStatus: status, result: { status } }],
    });
    expect(Object.hasOwn(verify, 'leftForVerify')).toBe(false);
  });

  it('@SCN006 implement runs every applicable validation when no validation declares preparedBy', async () => {
    const marker = path.join(markerDir(), 'ran.txt');
    const root = await fixture([markedCommand('plain.check', marker, { preparedBy: null })]);
    const implement = await runSteeringValidations({ projectRoot: root, issue: 42, specDir: specDirOf(root), baseRef: 'HEAD', stage: 'implement' });
    expect(fs.existsSync(marker)).toBe(true);
    expect(implement.results.some((entry) => entry.effectiveStatus === 'left_for_verify')).toBe(false);
    expect(Object.hasOwn(implement, 'leftForVerify')).toBe(false);
    const plain = await runSteeringValidations({ projectRoot: root, issue: 42, specDir: specDirOf(root), baseRef: 'HEAD' });
    expect(implement.ceiling).toBe(plain.ceiling);
    expect(implement.ceiling).toBe(null);
    expect(implement.results).toEqual([expect.objectContaining({ id: 'plain.check', effectiveStatus: 'passed' })]);
  });
});
