import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  createSmokeProvider,
  createSmokeRecoveryStore,
  inspectRecoveredDeliveryHandoff,
  inspectRecoveredVerificationEvidence,
  resolveSmokeRecoveryScope,
  validNestedOwnership,
  candidateTree,
} from '../../steering/extensions/nmg-sdlc-smoke.mjs';
import { loadSteeringRuntime } from '../../src/sdlc-steering-runtime.mjs';
import { missingCapabilities } from '../../src/sdlc-verification-runtime.mjs';

const SOURCE_ROOT = fileURLToPath(new URL('../../', import.meta.url));
const PLUGIN_ROOT = path.resolve(SOURCE_ROOT);
// The gate needs no terminal-multiplexer context: it runs with whatever environment it is given.
const BASE_ENV = Object.freeze({});
const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
// A delivery session is the headless /sdlc-execute run and carries --session-id.
// REST answers for the smoke repository (#791): the issue, its timeline and its closing pull requests, which the provider
// reads through `gh api`. `closing` lists those pull requests as { number, state, url, headRefOid }; `state` is the
// issue's state; `truncated` makes every timeline page full. A route this fake does not know answers null.
function closingRest({ state = 'OPEN', author = 'smoke-bot', labels = ['spec-created'], closing = [], truncated = false } = {}) {
  const repo = 'repos/Nunley-Media-Group/nmg-sdlc-smoke';
  return (route) => {
    const issue = new RegExp(`^${repo}/issues/(\\d+)$`).exec(route);
    if (issue) {
      return result(0, JSON.stringify({
        number: Number(issue[1]),
        state: state.toLowerCase(),
        html_url: `https://github.com/Nunley-Media-Group/nmg-sdlc-smoke/issues/${issue[1]}`,
        user: { login: author },
        labels: labels.map((name) => ({ name })),
      }));
    }
    const timeline = new RegExp(`^${repo}/issues/(\\d+)/timeline`).exec(route);
    if (timeline) {
      const events = truncated
        ? Array.from({ length: 100 }, () => ({ event: 'labeled' }))
        : closing.map((pull) => ({
          event: 'cross-referenced',
          source: { issue: { number: pull.number, pull_request: {}, html_url: pull.url, body: `Closes #${timeline[1]}`,
            repository: { full_name: 'Nunley-Media-Group/nmg-sdlc-smoke' } } },
        }));
      return result(0, JSON.stringify(events));
    }
    const pull = new RegExp(`^${repo}/pulls/(\\d+)$`).exec(route);
    const found = pull ? closing.find((entry) => entry.number === Number(pull[1])) : null;
    if (!found) return null;
    return result(0, JSON.stringify({
      number: found.number,
      html_url: found.url,
      state: found.state === 'MERGED' ? 'closed' : 'open',
      merged_at: found.state === 'MERGED' ? '2026-12-09T00:00:00Z' : null,
      head: { sha: found.headRefOid },
    }));
  };
}

const isDelivery = (call) => call.program === 'claude' && call.args.includes('--session-id');
// The exact delivery command: a fresh session id, the candidate plugin, opus, and the queue as the prompt.
const deliveryArgs = (issues, { permissionMode = 'auto' } = {}) => [
  '-p', '--session-id', expect.stringMatching(SESSION_ID), '--plugin-dir', PLUGIN_ROOT,
  '--model', 'opus', '--permission-mode', permissionMode,
  `/sdlc-execute ${issues.map((issue) => `#${issue}`).join(' ')}`,
];

function result(status = 0, stdout = '', extra = {}) {
  return { status, signal: null, stdout, stderr: '', reasonCode: status === 0 ? null : 'failed', ...extra };
}

function memoryRecoveryStore(states = new Map()) {
  return {
    read: jest.fn((key) => states.get(key) ?? null),
    write: jest.fn((key, value) => states.set(key, structuredClone(value))),
    remove: jest.fn((key) => states.delete(key)),
    states,
  };
}

const TEST_SCOPE = Object.freeze({
  recoveryKey: 'b'.repeat(64),
  projectRoot: '/plugin',
  runId: 'outer-run',
  issue: 379,
  specPath: 'specs/379-fix',
});

function harness(options = {}) {
  const config = Object.hasOwn(options, 'config') ? options.config : { issues: [7, 9] };
  const { env = BASE_ENV, override } = options;
  const calls = [];
  const rmSync = jest.fn();
  // A real clone directory: the delivery session's controller status record is a real file under it.
  const clone = fs.mkdtempSync(path.join(os.tmpdir(), 'nmg-smoke-clone-'));
  commandFixtures.push({ root: clone, marker: path.join(clone, 'absent-marker') });
  const mkdtempSync = jest.fn(() => clone);
  const deliveryHead = (issue) => `${issue}`.repeat(40).slice(0, 40);
  const configured = Array.isArray(config?.issues) ? config.issues : [11, 12];
  const readFileSync = jest.fn((file) => {
    // The controller status record is written by the session, so the provider reads it from disk.
    if (String(file).includes('/.nmg-sdlc/execute/results/')) return fs.readFileSync(file, 'utf8');
    if (options.readFile) return options.readFile(file, { configured, deliveryHead });
    const text = String(file);
    if (text.includes('/smoke-deliveries/') && options.proofAvailable?.value === false) return '{}';
    const issue = Number(text.match(/\/smoke-deliveries\/(\d+)\.json$/)?.[1]);
    return JSON.stringify({
      schemaVersion: 1,
      invocationId: TEST_SCOPE.recoveryKey,
      issue,
      pullRequest: issue,
      headSha: deliveryHead(issue),
      recordedBeforeMerge: true,
    });
  });
  // The headless delivery session leaves its controller status under the clone it ran in, as the
  // controller does. A test may write its own record first; `writeResult: false` leaves none.
  const sessionOutcome = (outcome, args, { cwd }) => {
    const flag = args.indexOf('--session-id');
    if (flag === -1 || options.writeResult === false || !Number.isSafeInteger(outcome.status)) return outcome;
    const directory = path.join(cwd, '.nmg-sdlc', 'execute', 'results');
    const file = path.join(directory, `${args[flag + 1]}.json`);
    if (!fs.existsSync(file)) {
      fs.mkdirSync(directory, { recursive: true });
      fs.writeFileSync(file, JSON.stringify({ status: outcome.status, lines: [] }));
    }
    return outcome;
  };
  const runCommand = jest.fn(async (program, args, commandOptions = {}) => {
    calls.push({ program, args, options: commandOptions });
    const overridden = await override?.(program, args, commandOptions, calls);
    if (program === 'claude') return sessionOutcome(overridden ?? result(0), args, commandOptions);
    if (overridden) return overridden;
    if (program === 'git' && args[0] === 'clone') return result();
    if (program === 'git' && args[0] === 'remote') {
      return result(0, 'https://github.com/Nunley-Media-Group/nmg-sdlc-smoke.git\n');
    }
    if (program === 'git' && args[0] === 'status') return result();
    if (program === 'git' && args[0] === 'check-ignore') return result(1);
    if (program === 'git' && ['read-tree', 'add'].includes(args[0])) return result();
    if (program === 'git' && args[0] === 'write-tree') return result(0, `${options.candidate?.value ?? 'e'.repeat(40)}\n`);
    if (program === 'git' && args[0] === 'rev-parse') return result(0, 'a'.repeat(40));
    if (program === 'git' && args[0] === 'merge-base') return result();
    if (program === 'gh' && args[0] === 'api') {
      if (args[1] === 'user') return result(0, 'smoke-bot\n');
      // The recorded issue is closed by its own pull request once this run has delivered it (#791: REST only).
      const number = Number(/\/(?:issues|pulls)\/(\d+)/.exec(args[1] ?? '')?.[1]);
      const delivered = calls.some(isDelivery);
      const closing = delivered ? [{
        number,
        state: 'MERGED',
        url: `https://github.com/Nunley-Media-Group/nmg-sdlc-smoke/pull/${number}`,
        headRefOid: deliveryHead(number),
      }] : [];
      return closingRest({ state: delivered ? 'CLOSED' : 'OPEN', closing })(args[1]) ?? result(1, '', { stderr: `unexpected route ${args[1]}` });
    }
    throw new Error(`unexpected command: ${program} ${args.join(' ')}`);
  });
  const states = options.states ?? new Map();
  const recoveryStore = memoryRecoveryStore(states);
  const scope = options.scope ?? TEST_SCOPE;
  const provider = createSmokeProvider({
    runCommand,
    mkdtempSync,
    readFileSync,
    rmSync,
    recoveryStore,
    resolveOuterScope: () => scope,
    validateNestedOwnership: options.validateNestedOwnership ?? (() => null),
    readRecoveryRecord: options.readRecoveryRecord ?? ((_read, _work, invocationId, issue) => (
      invocationId === TEST_SCOPE.recoveryKey ? {
        issue,
        invocationId,
        pullRequest: issue,
        headSha: deliveryHead(issue),
      } : null
    )),
    verifyRecoveredDelivery: options.verifyRecoveredDelivery ?? (() => true),
    verifyCurrentEvidence: options.verifyCurrentEvidence ?? (() => true),
    verifyRetainedClone: options.verifyRetainedClone ?? (async () => ({ status: 'passed', evidence: [] })),
    env,
  });
  const request = {
    identity: {
      headSha: 'a'.repeat(40),
      treeState: 'clean',
      dirtyDiffHash: null,
      specHash: 'sha256:test',
      steeringHash: 'sha256:steering',
      validationConfigHash: 'sha256:validation',
    },
    validationId: 'repository.nmg-sdlc-smoke',
    projectRoot: '/plugin',
    config,
  };
  return {
    calls, clone, deliveryHead, mkdtempSync, provider, readFileSync, recoveryStore,
    request, rmSync, runCommand, scope, states,
  };
}

function retained(resultEnvelope) {
  return resultEnvelope.evidence.some((item) => item.summary === 'retained smoke clone');
}

const commandFixtures = [];
afterEach(async () => {
  jest.restoreAllMocks();
  for (const fixture of commandFixtures.splice(0)) {
    if (fs.existsSync(fixture.marker)) {
      const { pid } = JSON.parse(fs.readFileSync(fixture.marker, 'utf8'));
      try { process.kill(-pid, 'SIGKILL'); } catch (error) {
        if (error.code !== 'ESRCH') throw error;
      }
    }
    if (fixture.foreign && fixture.foreign.exitCode === null && fixture.foreign.signalCode === null) {
      const closed = new Promise(resolve => fixture.foreign.once('close', resolve));
      fixture.foreign.kill('SIGKILL');
      await closed;
    }
    fs.rmSync(fixture.root, { recursive: true, force: true });
  }
});

async function until(predicate, detail) {
  const deadline = Date.now() + 10_000;
  while (!predicate()) {
    if (Date.now() >= deadline) throw new Error(`Did not observe ${detail}`);
    await new Promise(resolve => setTimeout(resolve, 10));
  }
}

function alive(pid) {
  try { process.kill(pid, 0); return true; } catch (error) {
    if (error.code === 'ESRCH') return false;
    throw error;
  }
}

function commandFixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nmg-smoke-command-'));
  const bin = path.join(root, 'bin');
  const work = path.join(root, 'work');
  const marker = path.join(root, 'waiting.json');
  fs.mkdirSync(bin);
  fs.mkdirSync(work);
  fs.mkdirSync(path.join(root, 'scripts'));
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'nmg-sdlc' }));
  const executable = (name, source) => {
    const file = path.join(bin, name);
    fs.writeFileSync(file, `#!/usr/bin/env node\n${source}`);
    fs.chmodSync(file, 0o755);
  };
  executable('gh', `
    const args = process.argv.slice(2);
    if (args[0] !== 'api') throw new Error('Unexpected fixture gh command');
    if (args[1] === 'user') { console.log('smoke-bot'); process.exit(0); }
    if (args[1].includes('/timeline')) { console.log('[]'); process.exit(0); }
    console.log(JSON.stringify({ number: 7, state: 'open', html_url: 'https://example.test/issues/7',
      user: { login: 'smoke-bot' }, labels: [] }));
  `);
  executable('git', `
    const args = process.argv.slice(2);
    if (args[0] === 'clone' || args[0] === 'status') process.exit(0);
    if (args[0] === 'rev-parse') console.log('${'a'.repeat(40)}');
    else if (args[0] === 'remote') console.log('https://github.com/Nunley-Media-Group/nmg-sdlc-smoke.git');
    else if (args[0] === 'check-ignore') process.exit(1);
    else if (args[0] === 'read-tree' || args[0] === 'add') process.exit(0);
    else if (args[0] === 'write-tree') console.log('${'e'.repeat(40)}');
    else throw new Error('Unexpected fixture git command');
  `);
  // The delivery session is the headless `claude` command; it records its output and holds the
  // process group open until it is killed. The controller file only has to resolve.
  executable('claude', `
    const { spawn } = require('node:child_process');
    const { renameSync, writeFileSync } = require('node:fs');
    const descendant = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {
      stdio: ['ignore', 'inherit', 'inherit'],
    });
    process.stdout.write('owned command stdout\\n');
    process.stderr.write('owned command stderr\\n');
    // Write then rename, so the test never reads a created but still empty marker.
    writeFileSync(${JSON.stringify(`${marker}.tmp`)}, JSON.stringify({ pid: process.pid, descendant: descendant.pid }));
    renameSync(${JSON.stringify(`${marker}.tmp`)}, ${JSON.stringify(marker)});
    setInterval(() => {}, 1000);
  `);
  fs.writeFileSync(path.join(root, 'scripts', 'sdlc-execute.mjs'), 'export {};\n');
  const value = { root, work, marker };
  commandFixtures.push(value);
  return value;
}

describe('nmg-sdlc mutable delivery smoke provider', () => {
  it('fails an unresolved selected controller before any remote command', async () => {
    const local = commandFixture();
    fs.unlinkSync(path.join(local.root, 'scripts/sdlc-execute.mjs'));
    const fixture = harness({ env: { ...BASE_ENV, NMG_SDLC_PLUGIN_ROOT: local.root } });
    await expect(fixture.provider(fixture.request)).resolves.toMatchObject({
      status: 'failed', summary: 'nmg-sdlc-smoke controller unresolved: sdlc-execute.mjs',
    });
    expect(fixture.runCommand).not.toHaveBeenCalled();
    expect(fixture.mkdtempSync).not.toHaveBeenCalled();
  });

  it('runs the verified checkout controller instead of an installed non-git NMG_SDLC_PLUGIN_ROOT', async () => {
    const installed = commandFixture();
    const checkout = path.resolve(SOURCE_ROOT);
    const fixture = harness({ config: { issues: [7] }, env: { ...BASE_ENV, NMG_SDLC_PLUGIN_ROOT: installed.root } });
    fixture.request.projectRoot = checkout;
    await expect(fixture.provider(fixture.request)).resolves.toMatchObject({ status: 'passed' });

    const candidate = fixture.calls.filter((call) => call.program === 'git' && call.args[0] === 'read-tree');
    expect(candidate.length).toBeGreaterThan(0);
    expect(candidate.every((call) => call.options.cwd === checkout)).toBe(true);
    const execute = fixture.calls.find(isDelivery);
    expect(execute.args[execute.args.indexOf('--plugin-dir') + 1]).toBe(checkout);
    expect(execute.options.env.NMG_SDLC_PLUGIN_ROOT).toBe(checkout);
  });


  it('registers the required production env-backed smoke queue', () => {
    const manifest = JSON.parse(fs.readFileSync(
      new URL('../../steering/manifest.json', import.meta.url),
      'utf8',
    ));
    const validation = manifest.validations.find(({ id }) => id === 'repository.nmg-sdlc-smoke');

    expect(validation).toEqual({
      id: 'repository.nmg-sdlc-smoke',
      provider: 'project.nmg-sdlc-smoke',
      required: true,
      preparedBy: 'verify',
      requires: ['tmux', 'smoke-repository'],
      when: { kind: 'always' },
      config: {
        issuesEnv: 'NMG_SDLC_SMOKE_ISSUES',
        provision: { need: expect.stringMatching(/\S/), record: '.nmg-sdlc/smoke/provisioned.json' },
      },
    });
    expect(validation.config).not.toHaveProperty('issues');
  });
  it('keeps the real outer identity and stable lookup key unchanged by external persistence', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nmg-smoke-identity-'));
    const storeRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'nmg-smoke-store-'));
    commandFixtures.push({ root, marker: path.join(root, 'absent-marker') });
    commandFixtures.push({ root: storeRoot, marker: path.join(storeRoot, 'absent-marker') });
    const specPath = 'specs/379-fixture';
    fs.mkdirSync(path.join(root, specPath), { recursive: true });
    const documents = {
      'design.md': '**Issue**: #379\nDesign\n',
      'feature.gherkin': '**Issue**: #379\nFeature: fixture\n',
      'requirements.md': '**Issue**: #379\nRequirements\n',
      'tasks.md': '**Issue**: #379\nTasks\n',
    };
    for (const [name, content] of Object.entries(documents)) {
      fs.writeFileSync(path.join(root, specPath, name), content);
    }
    for (const args of [
      ['init', '-q'],
      ['config', 'user.email', 'test@example.com'],
      ['config', 'user.name', 'Test'],
      ['add', '.'],
      ['commit', '-qm', 'fixture'],
    ]) expect(spawnSync('git', args, { cwd: root }).status).toBe(0);
    const headSha = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).stdout.trim();
    const specHash = `sha256:${createHash('sha256').update(
      ['design.md', 'feature.gherkin', 'requirements.md', 'tasks.md']
        .map((name) => `${name}\0${fs.readFileSync(path.join(root, specPath, name))}`).join('\0'),
    ).digest('hex')}`;
    const identity = {
      headSha,
      treeState: 'clean',
      dirtyDiffHash: null,
      specHash,
      steeringHash: 'sha256:steering',
      validationConfigHash: 'sha256:validation',
    };
    const verification = { runId: 'outer-run', issue: 379, specPath };
    const beforeStatus = spawnSync('git', ['status', '--porcelain=v1', '-z'], { cwd: root }).stdout;
    const before = resolveSmokeRecoveryScope({ projectRoot: root, identity, verification });
    const store = createSmokeRecoveryStore({ root: storeRoot });
    store.write(before.recoveryKey, { schemaVersion: 1, recoveryKey: before.recoveryKey, audit: identity });
    const persistedStatus = spawnSync('git', ['status', '--porcelain=v1', '-z'], { cwd: root }).stdout;
    fs.writeFileSync(path.join(root, specPath, 'verification-report.md'), 'failed verification\n');
    const after = resolveSmokeRecoveryScope({
      projectRoot: root,
      identity: { ...identity, treeState: 'dirty', dirtyDiffHash: 'sha256:failed-report' },
      verification,
    });
    const afterStatus = spawnSync('git', ['status', '--porcelain=v1', '-z'], { cwd: root }).stdout;

    expect(after).toEqual(before);
    expect(persistedStatus).toEqual(beforeStatus);
    expect(afterStatus).not.toEqual(beforeStatus);
    expect(String(afterStatus)).toContain('verification-report.md');
    expect(after.recoveryKey).toBe(before.recoveryKey);
    expect(store.read(after.recoveryKey)).toMatchObject({ audit: identity });
    expect(path.relative(root, storeRoot).startsWith('..')).toBe(true);
  });

  it('preserves another writer lock until its owner releases it', async () => {
    const storeRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'nmg-smoke-lock-'));
    commandFixtures.push({ root: storeRoot, marker: path.join(storeRoot, 'absent-marker') });
    const key = 'c'.repeat(64);
    const lockPath = path.join(storeRoot, `${key}.json.lock`);
    const releasePath = path.join(storeRoot, 'release-owner');
    const moduleUrl = new URL('../../steering/extensions/nmg-sdlc-smoke.mjs', import.meta.url).href;
    const owner = spawn(process.execPath, ['-e', `
      const fs = require('node:fs');
      (async () => {
        const { createSmokeRecoveryStore } = await import(${JSON.stringify(moduleUrl)});
        const store = createSmokeRecoveryStore({ root: ${JSON.stringify(storeRoot)} });
        store.write(${JSON.stringify(key)}, {
          toJSON() {
            process.stdout.write('locked\\n');
            const wait = new Int32Array(new SharedArrayBuffer(4));
            while (!fs.existsSync(${JSON.stringify(releasePath)})) Atomics.wait(wait, 0, 0, 10);
            return { schemaVersion: 1, recoveryKey: ${JSON.stringify(key)}, owner: true };
          },
        });
      })().catch((error) => {
        console.error(error);
        process.exitCode = 1;
      });
    `], { stdio: ['ignore', 'pipe', 'inherit'] });
    await new Promise((resolve, reject) => {
      owner.once('error', reject);
      owner.stdout.once('data', resolve);
    });

    const firstContender = createSmokeRecoveryStore({ root: storeRoot });
    const secondContender = createSmokeRecoveryStore({ root: storeRoot });
    const value = { schemaVersion: 1, recoveryKey: key, replacement: true };
    try {
      expect(() => firstContender.write(key, value)).toThrow(/EEXIST/);
      expect(fs.existsSync(lockPath)).toBe(true);
      expect(() => secondContender.write(key, value)).toThrow(/EEXIST/);
      expect(fs.existsSync(lockPath)).toBe(true);
    } finally {
      const ownerExit = new Promise((resolve) => owner.once('exit', resolve));
      fs.writeFileSync(releasePath, 'release');
      expect(await ownerExit).toBe(0);
    }

    expect(fs.existsSync(lockPath)).toBe(false);
    expect(firstContender.read(key)).toMatchObject({ owner: true });
    firstContender.write(key, value, { replace: true });
    expect(firstContender.read(key)).toEqual(value);
    expect(fs.existsSync(lockPath)).toBe(false);
  });

  it('accepts only a current deterministic verification artifact on a recovered main checkout', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nmg-smoke-verification-'));
    commandFixtures.push({ root, marker: path.join(root, 'absent-marker') });
    const directory = path.join(root, '.nmg-sdlc/verification');
    fs.mkdirSync(directory, { recursive: true });
    const verifiedHead = '23f5f71'.padEnd(40, '0');
    const finalHead = '044365a'.padEnd(40, '0');
    const artifactPath = path.join(directory, '7.json');
    const artifact = {
      schemaVersion: 1,
      issue: 7,
      ceiling: null,
      coverage: { complete: true },
      identity: { headSha: verifiedHead },
      results: [{ required: true, applicable: true, effectiveStatus: 'passed' }],
    };
    fs.writeFileSync(artifactPath, JSON.stringify(artifact));
    const recovered = { issue: 7, runId: 'nested-run', pullRequest: 7, headSha: finalHead };
    const immutable = { ...recovered, headSha: verifiedHead };

    expect(inspectRecoveredVerificationEvidence(fs.readFileSync, root, recovered, immutable)).toBe(true);
    fs.writeFileSync(artifactPath, JSON.stringify({
      ...artifact,
      identity: { headSha: finalHead },
    }));
    expect(inspectRecoveredVerificationEvidence(fs.readFileSync, root, recovered, immutable)).toBe(false);
    fs.rmSync(artifactPath);
    expect(inspectRecoveredVerificationEvidence(fs.readFileSync, root, recovered, immutable)).toBe(false);
  });

  it.each([
    undefined,
    {},
    { issues: [] },
    { issues: ['7'] },
    { issues: [0] },
    { issues: [7, 7] },
    { issues: [Number.MAX_SAFE_INTEGER + 1] },
  ])('fails invalid explicit issue config %# before cloning', async (config) => {
    const fixture = harness({ config });
    const outcome = await fixture.provider(fixture.request);

    expect(outcome).toMatchObject({ status: 'failed', summary: 'nmg-sdlc-smoke issues config invalid' });
    expect(fixture.mkdtempSync).not.toHaveBeenCalled();
    expect(fixture.runCommand).not.toHaveBeenCalled();
  });

  it('resolves a fresh explicit queue from the configured environment variable', async () => {
    const fixture = harness({
      config: { issuesEnv: 'NMG_SDLC_SMOKE_ISSUES' },
      env: { ...BASE_ENV, NMG_SDLC_SMOKE_ISSUES: '#11, 12' },
    });
    const outcome = await fixture.provider(fixture.request);

    expect(outcome.status).toBe('passed');
    const execute = fixture.calls.find((call) => isDelivery(call));
    expect(execute.args).toEqual(deliveryArgs([11, 12]));
  });

  it('fails when the reusable queue environment variable is absent or invalid', async () => {
    for (const value of [undefined, '', '#7 nope', '#7,7']) {
      const env = { ...BASE_ENV };
      if (value !== undefined) env.NMG_SDLC_SMOKE_ISSUES = value;
      const fixture = harness({ config: { issuesEnv: 'NMG_SDLC_SMOKE_ISSUES' }, env });
      await expect(fixture.provider(fixture.request)).resolves.toMatchObject({
        status: 'failed',
        summary: 'nmg-sdlc-smoke issues config invalid',
      });
      expect(fixture.runCommand).not.toHaveBeenCalled();
    }
  });

  it('rejects a bare outer NMG_SDLC_SMOKE_OWNED bypass', async () => {
    const fixture = harness({ env: { ...BASE_ENV, NMG_SDLC_SMOKE_OWNED: '1' } });
    const outcome = await fixture.provider(fixture.request);

    expect(outcome).toMatchObject({
      status: 'failed',
      summary: 'nmg-sdlc-smoke outer ownership bypass rejected',
    });
    expect(fixture.mkdtempSync).not.toHaveBeenCalled();
    expect(fixture.runCommand).not.toHaveBeenCalled();
  });

  it('suppresses recursion only with the separately validated provider token', async () => {
    const fixture = harness({
      env: {
        ...BASE_ENV,
        NMG_SDLC_SMOKE_OWNED: '1',
        NMG_SDLC_SMOKE_RECOVERY: `${'b'.repeat(64)}.${'c'.repeat(64)}`,
      },
      validateNestedOwnership: () => ({ pluginRoot: path.resolve(SOURCE_ROOT) }),
    });
    const outcome = await fixture.provider(fixture.request);

    expect(outcome).toMatchObject({
      status: 'passed',
      summary: 'nmg-sdlc-smoke nested execution blocked (satisfied by enclosing owned delivery)',
    });
    expect(fixture.mkdtempSync).not.toHaveBeenCalled();
    expect(fixture.calls).toEqual([
      expect.objectContaining({ program: 'git', args: ['remote', 'get-url', 'origin'] }),
    ]);
  });

  it('validates the propagated token from the outer invocation without reading nested run state', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nmg-smoke-owner-'));
    commandFixtures.push({ root, marker: path.join(root, 'absent-marker') });
    fs.mkdirSync(path.join(root, '.nmg-sdlc'), { recursive: true });
    fs.writeFileSync(path.join(root, '.nmg-sdlc/run.json'), JSON.stringify({
      schemaVersion: 1,
      projectRoot: fs.realpathSync(root),
      runId: 'nested-run',
      issues: [7],
      currentIssue: 7,
      currentStep: 'verify',
    }));
    const key = 'b'.repeat(64);
    const secret = 'c'.repeat(64);
    const store = memoryRecoveryStore(new Map([[
      key,
      {
        schemaVersion: 1,
        recoveryKey: key,
        tokenSecret: secret,
        clonePath: path.resolve(root),
        issues: [7],
        phase: 'running',
        nestedRunId: null,
      },
    ]]));
    const request = { projectRoot: root };

    expect(validNestedOwnership(store, `${key}.${secret}`, request, [7])).toMatchObject({
      nestedRunId: key,
    });
    expect(store.read(key)).toMatchObject({ nestedRunId: key });
    expect(validNestedOwnership(store, `${key}.${'d'.repeat(64)}`, request, [7])).toBeNull();
    expect(validNestedOwnership(store, `${key}.${secret}`, request, [8])).toBeNull();
  });

  it('accepts only the invocation-bound pre-merge receipt for retained delivery', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nmg-smoke-receipt-'));
    commandFixtures.push({ root, marker: path.join(root, 'absent-marker') });
    const receipt = path.join(root, '.nmg-sdlc/smoke-deliveries/7.json');
    fs.mkdirSync(path.dirname(receipt), { recursive: true });
    const expected = {
      issue: 7, invocationId: TEST_SCOPE.recoveryKey, pullRequest: 7, headSha: '7'.repeat(40),
    };
    const writeProof = (changes = {}) => fs.writeFileSync(receipt, JSON.stringify({
      schemaVersion: 1, ...expected, recordedBeforeMerge: true, ...changes,
    }));
    writeProof();
    expect(inspectRecoveredDeliveryHandoff(fs.readFileSync, root, expected)).toBe(true);
    for (const changes of [
      { invocationId: 'a'.repeat(64) },
      { pullRequest: 8 },
      { headSha: '8'.repeat(40) },
      { recordedBeforeMerge: false },
    ]) {
      writeProof(changes);
      expect(inspectRecoveredDeliveryHandoff(fs.readFileSync, root, expected)).toBe(false);
    }
    fs.rmSync(receipt);
    expect(inspectRecoveredDeliveryHandoff(fs.readFileSync, root, expected)).toBe(false);
  });

  it('passes with no terminal-multiplexer environment and runs only git, gh and claude', async () => {
    const fixture = harness({ env: {} });
    await expect(fixture.provider(fixture.request)).resolves.toMatchObject({ status: 'passed' });
    expect(new Set(fixture.calls.map(({ program }) => program))).toEqual(new Set(['claude', 'gh', 'git']));
  });

  it('fails closed when GitHub auth is missing', async () => {
    const noAuth = harness({ override: (program, args) => program === 'gh' && args[0] === 'api' && args[1] === 'user' ? result(1, '', { stderr: 'not logged in' }) : null });
    await expect(noAuth.provider(noAuth.request)).resolves.toMatchObject({ status: 'failed', summary: expect.stringContaining('auth') });
    expect(noAuth.mkdtempSync).not.toHaveBeenCalled();
  });

  it('retains clones rejected by origin or dirty-tree policy', async () => {
    const wrongOrigin = harness({ override: (program, args) => program === 'git' && args[0] === 'remote' ? result(0, 'https://github.com/example/other.git\n') : null });
    const originOutcome = await wrongOrigin.provider(wrongOrigin.request);
    expect(originOutcome).toMatchObject({ status: 'failed', summary: expect.stringContaining('origin not allowlisted') });
    expect(retained(originOutcome)).toBe(true);
    expect(wrongOrigin.rmSync).not.toHaveBeenCalled();

    const dirty = harness({ override: (program, args) => program === 'git' && args[0] === 'status' ? result(0, ' M README.md\n') : null });
    const dirtyOutcome = await dirty.provider(dirty.request);
    expect(dirtyOutcome).toMatchObject({ status: 'failed', summary: expect.stringContaining('clone dirty') });
    expect(retained(dirtyOutcome)).toBe(true);
    expect(dirty.rmSync).not.toHaveBeenCalled();
  });

  it('classifies clone launch failure as incomplete and retains the clone', async () => {
    const fixture = harness({ override: (program, args) => program === 'git' && args[0] === 'clone'
      ? result(null, '', { reasonCode: 'launch_failed', error: new Error('spawn failed') })
      : null });
    const outcome = await fixture.provider(fixture.request);

    expect(outcome).toMatchObject({ status: 'incomplete', summary: expect.stringContaining('launch_failed') });
    expect(retained(outcome)).toBe(true);
    expect(fixture.rmSync).not.toHaveBeenCalled();
  });

  it.each(['cancelled', 'process_lost'])('classifies execute %s as incomplete and retains the clone', async (reasonCode) => {
    const fixture = harness({ override: (program) => program === 'claude'
      ? result(null, '', { reasonCode })
      : null });
    const outcome = await fixture.provider(fixture.request);

    expect(outcome).toMatchObject({ status: 'incomplete', summary: expect.stringContaining(reasonCode) });
    expect(retained(outcome)).toBe(true);
    expect(fixture.rmSync).not.toHaveBeenCalled();
  });

  (process.platform === 'win32' ? it.skip : it).each(['SIGKILL', 'cancel', 'denied'])(
    'settles real smoke command descendant cleanup truthfully on %s and retains evidence',
    async (mode) => {
      const fixture = commandFixture();
      fixture.foreign = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {
        detached: true, stdio: 'ignore',
      });
      const controller = new AbortController();
      const provider = createSmokeProvider({
        env: {
          ...process.env, ...BASE_ENV,
          NMG_SDLC_PLUGIN_ROOT: fixture.root,
          PATH: `${path.join(fixture.root, 'bin')}${path.delimiter}${process.env.PATH}`,
        },
        mkdtempSync: () => fixture.work,
        recoveryStore: memoryRecoveryStore(),
        resolveOuterScope: () => TEST_SCOPE,
      });
      const pending = provider({
        projectRoot: fixture.root, config: { issues: [7] },
        identity: { headSha: 'fixture-head' }, signal: controller.signal,
      });
      await until(() => fs.existsSync(fixture.marker), 'the owned smoke command starting its descendant');
      const tree = JSON.parse(fs.readFileSync(fixture.marker, 'utf8'));
      if (mode === 'denied') {
        const kill = process.kill;
        jest.spyOn(process, 'kill').mockImplementation((pid, signal) => {
          if (pid === -tree.pid) throw Object.assign(new Error('fixture group termination denied'), { code: 'EPERM' });
          return kill(pid, signal);
        });
      }
      if (mode === 'cancel') controller.abort();
      else process.kill(tree.pid, 'SIGKILL');
      const outcome = await pending;
      expect(outcome.status).toBe(mode === 'SIGKILL' ? 'failed' : 'incomplete');
      expect(retained(outcome)).toBe(true);
      expect(fs.existsSync(fixture.work)).toBe(true);
      if (mode === 'denied') {
        expect(outcome.summary).toContain('cleanup_failed');
        expect(outcome.evidence).toContainEqual(expect.objectContaining({
          kind: 'command', stderr: 'fixture group termination denied',
        }));
        expect(alive(tree.descendant)).toBe(true);
      } else {
        expect(outcome.evidence).toContainEqual(expect.objectContaining({
          kind: 'command', stdout: 'owned command stdout\n', stderr: 'owned command stderr\n',
        }));
        await until(() => !alive(tree.descendant), 'the owned smoke descendant exiting before teardown');
      }
      expect(alive(fixture.foreign.pid)).toBe(true);
    },
    20_000,
  );

  it('runs the explicit issue queue once in order without picker or ad-hoc writes', async () => {
    const fixture = harness();
    const outcome = await fixture.provider(fixture.request);
    const executeCalls = fixture.calls.filter(isDelivery);

    expect(outcome.status).toBe('passed');
    expect(executeCalls).toHaveLength(1);
    expect(executeCalls[0]).toMatchObject({
      args: deliveryArgs([7, 9]),
      options: {
        cwd: fixture.clone,
        env: expect.objectContaining({
          NMG_SDLC_SMOKE_OWNED: '1',
          NMG_SDLC_SMOKE_RECOVERY: expect.stringMatching(/^[0-9a-f]{64}\.[0-9a-f]{64}$/),
        }),
      },
    });
    const persisted = fixture.states.get(fixture.scope.recoveryKey);
    expect(executeCalls[0].options.env.NMG_SDLC_SMOKE_RECOVERY).toBe(
      `${fixture.scope.recoveryKey}.${persisted.tokenSecret}`,
    );
    expect(executeCalls[0].args[executeCalls[0].args.indexOf('--session-id') + 1]).toBe(persisted.executeSessionId);
    const rendered = fixture.calls.map((call) => call.args.join(' ')).join('\n');
    expect(rendered).not.toContain('list-specified');
    expect(rendered).not.toContain('issue create');
    expect(rendered).not.toContain('sdlc-status');
  });
  it('rejects a runId-only receipt even when a nested run file exists', async () => {
    const fixture = harness({ config: { issues: [7] } });
    const baseRead = fixture.readFileSync.getMockImplementation();
    fixture.readFileSync.mockImplementation((file) => String(file).includes('/smoke-deliveries/')
      ? JSON.stringify({
        schemaVersion: 1, issue: 7, runId: 'fabricated-run', pullRequest: 7,
        headSha: fixture.deliveryHead(7), recordedBeforeMerge: true,
      })
      : baseRead(file));
    await expect(fixture.provider(fixture.request)).resolves.toMatchObject({
      status: 'failed',
      summary: 'nmg-sdlc-smoke issue #7 missing invocation delivery proof',
    });
  });

  it('rejects a receipt from another invocation despite matching issue, PR and head', async () => {
    const fixture = harness({ config: { issues: [7] } });
    const baseRead = fixture.readFileSync.getMockImplementation();
    fixture.readFileSync.mockImplementation((file) => String(file).includes('/smoke-deliveries/')
      ? JSON.stringify({
        schemaVersion: 1, issue: 7, invocationId: 'a'.repeat(64), pullRequest: 7,
        headSha: fixture.deliveryHead(7), recordedBeforeMerge: true,
      })
      : baseRead(file));
    await expect(fixture.provider(fixture.request)).resolves.toMatchObject({
      status: 'failed',
      summary: 'nmg-sdlc-smoke completed invocation run identity mismatch',
    });
  });

  it('does not accept a zero controller status without exact delivery proof', async () => {
    const fixture = harness({ override: (program, args) => (
      isDelivery({ program, args }) ? result(0, JSON.stringify({ nextAction: { command: '/sdlc-draft-issue' } })) : null
    ) });
    const baseRead = fixture.readFileSync.getMockImplementation();
    fixture.readFileSync.mockImplementation((file) => String(file).includes('/smoke-deliveries/') ? '{}' : baseRead(file));
    const outcome = await fixture.provider(fixture.request);

    expect(outcome.status).toBe('failed');
    expect(outcome.summary).toContain('missing invocation delivery proof');
    expect(retained(outcome)).toBe(true);
    expect(fixture.rmSync).not.toHaveBeenCalled();
  });

  it('takes the controller status from its result record, not from the session exit', async () => {
    const fixture = harness({
      config: { issues: [7] },
      override: (program, args, commandOptions) => {
        if (!isDelivery({ program, args })) return null;
        const directory = path.join(commandOptions.cwd, '.nmg-sdlc', 'execute', 'results');
        fs.mkdirSync(directory, { recursive: true });
        fs.writeFileSync(path.join(directory, `${args[args.indexOf('--session-id') + 1]}.json`), JSON.stringify({ status: 0, lines: ['ok'] }));
        return result(1, '', { stderr: 'session exited nonzero' });
      },
    });
    await expect(fixture.provider(fixture.request)).resolves.toMatchObject({ status: 'passed' });
    expect(fixture.states.get(fixture.scope.recoveryKey)).toMatchObject({ executeStatus: 0 });
  });

  it('counts a missing result record as a nonzero status that passes only with exact invocation proof', async () => {
    const fixture = harness({ config: { issues: [7] }, writeResult: false });
    await expect(fixture.provider(fixture.request)).resolves.toMatchObject({ status: 'passed' });
    expect(fixture.states.get(fixture.scope.recoveryKey)).toMatchObject({ executeStatus: 1 });
  });

  it('fails a missing result record when no exact invocation proof exists', async () => {
    const fixture = harness({ config: { issues: [7] }, writeResult: false, proofAvailable: { value: false } });
    await expect(fixture.provider(fixture.request)).resolves.toMatchObject({
      status: 'failed', summary: 'nmg-sdlc-smoke execute exited 1',
    });
    expect(fixture.rmSync).not.toHaveBeenCalled();
  });

  it('persists terminal proof, deletes the clone, and replays the same result without a new queue', async () => {
    const fixture = harness();
    const outcome = await fixture.provider(fixture.request);

    expect(outcome.status).toBe('passed');
    expect(outcome.evidence.filter((item) => item.kind === 'github')).toHaveLength(2);
    for (const issue of [7, 9]) {
      expect(outcome.evidence).toContainEqual(expect.objectContaining({
        summary: expect.stringMatching(new RegExp(`issue #${issue} .* CLOSED; PR .* MERGED at .+`)),
      }));
    }
    expect(fixture.rmSync).toHaveBeenCalledWith(fixture.clone, { recursive: true, force: true });

    const repeated = await fixture.provider(fixture.request);
    expect(repeated.status).toBe('passed');
    expect(fixture.calls.filter((call) => isDelivery(call))).toHaveLength(1);
    expect(fixture.mkdtempSync).toHaveBeenCalledTimes(1);
    expect(fixture.rmSync).toHaveBeenCalledTimes(1);
    expect(fixture.states.get(fixture.scope.recoveryKey)).toMatchObject({
      phase: 'terminal',
      validationId: 'repository.nmg-sdlc-smoke',
      validationConfig: { issues: [7, 9] },
      accepted: [
        { issue: 7, invocationId: fixture.scope.recoveryKey, pullRequest: 7, headSha: fixture.deliveryHead(7) },
        { issue: 9, invocationId: fixture.scope.recoveryKey, pullRequest: 9, headSha: fixture.deliveryHead(9) },
      ],
    });
  });

  it('revalidates terminal proof after an approved provider-only head advance', async () => {
    const storedHead = 'a'.repeat(40);
    const currentHead = 'b'.repeat(40);
    const scope = {
      ...TEST_SCOPE,
      specPath: 'specs/379-reject-non-canonical-spec-file-s-before-worker-dispatch',
    };
    const changedPaths = [
      'CHANGELOG.md',
      'scripts/__tests__/nmg-sdlc-smoke.test.mjs',
      'steering/extensions/nmg-sdlc-smoke.mjs',
      `${scope.specPath}/design.md`,
      `${scope.specPath}/feature.gherkin`,
      `${scope.specPath}/requirements.md`,
      `${scope.specPath}/tasks.md`,
    ];
    const fixture = harness({
      config: { issues: [7] },
      scope,
      override: (program, args) => {
        if (program === 'git' && args[0] === 'merge-base') return result();
        if (program === 'git' && args[0] === 'diff') return result(0, `${changedPaths.join('\0')}\0`);
        return null;
      },
    });
    expect((await fixture.provider(fixture.request)).status).toBe('passed');
    const terminalBefore = structuredClone(fixture.states.get(scope.recoveryKey));
    expect(terminalBefore.outerIdentity.headSha).toBe(storedHead);
    const executeCalls = fixture.calls.filter((call) => isDelivery(call)).length;
    const callsBefore = fixture.calls.length;
    fixture.request.identity = {
      ...fixture.request.identity,
      headSha: currentHead,
      specHash: 'sha256:advanced-spec',
      steeringHash: 'sha256:advanced-steering',
    };

    const advanced = await fixture.provider(fixture.request);

    expect(advanced.status).toBe('passed');
    const terminalAfter = fixture.states.get(scope.recoveryKey);
    expect(terminalAfter.outerIdentity).toEqual(terminalBefore.outerIdentity);
    expect(terminalAfter.accepted).toEqual(terminalBefore.accepted);
    expect(terminalAfter.validationHead).toBe(currentHead);
    expect(terminalAfter.validationIdentity).toEqual({
      headSha: currentHead,
      specHash: 'sha256:advanced-spec',
      steeringHash: 'sha256:advanced-steering',
      validationConfigHash: fixture.request.identity.validationConfigHash,
    });
    expect((await fixture.provider(fixture.request)).status).toBe('passed');
    expect(fixture.calls.filter((call) => isDelivery(call))).toHaveLength(executeCalls);
    expect(fixture.calls.filter((call) => call.program === 'git' && call.args[0] === 'merge-base')).toHaveLength(2);
    expect(fixture.calls.filter((call) => call.program === 'git' && call.args[0] === 'diff')).toHaveLength(2);
    // The advanced run re-reads the closing proof over REST: the issue and its closing pull request (#791).
    const reread = fixture.calls.slice(callsBefore).filter((call) => call.program === 'gh');
    expect(reread.every((call) => call.args[0] === 'api')).toBe(true);
    expect(reread.map((call) => call.args[1])).toEqual(expect.arrayContaining([
      expect.stringMatching(/\/issues\/7$/),
      expect.stringMatching(/\/pulls\/7$/),
    ]));
  });

  it.each([
    ['ancestry', 'scripts/__tests__/nmg-sdlc-smoke.test.mjs'],
    ['changed path', 'scripts/sdlc-execute.mjs'],
  ])('rejects a same-head terminal replay after %s evidence changes', async (tamper, replayPath) => {
    const currentHead = 'b'.repeat(40);
    const scope = {
      ...TEST_SCOPE,
      specPath: 'specs/379-reject-non-canonical-spec-file-s-before-worker-dispatch',
    };
    let replay = false;
    const fixture = harness({
      config: { issues: [7] },
      scope,
      override: (program, args) => {
        if (program === 'git' && args[0] === 'merge-base') {
          return result(replay && tamper === 'ancestry' ? 1 : 0);
        }
        if (program === 'git' && args[0] === 'diff') {
          const changedPath = replay ? replayPath : 'scripts/__tests__/nmg-sdlc-smoke.test.mjs';
          return result(0, `${changedPath}\0`);
        }
      },
    });
    expect((await fixture.provider(fixture.request)).status).toBe('passed');
    fixture.request.identity = {
      ...fixture.request.identity,
      headSha: currentHead,
      specHash: 'sha256:advanced-spec',
      steeringHash: 'sha256:advanced-steering',
    };
    expect((await fixture.provider(fixture.request)).status).toBe('passed');
    const terminalAfterAdvance = structuredClone(fixture.states.get(scope.recoveryKey));
    replay = true;

    expect((await fixture.provider(fixture.request)).status).toBe('failed');
    expect(fixture.states.get(scope.recoveryKey)).toEqual(terminalAfterAdvance);
  });

  it.each([
    ['non-ancestor head', null, 1],
    ['controller path', 'scripts/sdlc-execute.mjs', 0],
    ['delivery path', 'scripts/sdlc-deliver.mjs', 0],
    ['workflow path', 'workflows/verify-code/WORKFLOW.md', 0],
    ['unapproved consumer-facing path', 'README.md', 0],
  ])('rejects terminal proof advancement with %s', async (_case, changedPath, ancestryStatus) => {
    const currentHead = 'b'.repeat(40);
    const scope = {
      ...TEST_SCOPE,
      specPath: 'specs/379-reject-non-canonical-spec-file-s-before-worker-dispatch',
    };
    const fixture = harness({
      config: { issues: [7] },
      scope,
      override: (program, args) => {
        if (program === 'git' && args[0] === 'merge-base') return result(ancestryStatus);
        if (program === 'git' && args[0] === 'diff') return result(0, `${changedPath}\0`);
        return null;
      },
    });
    expect((await fixture.provider(fixture.request)).status).toBe('passed');
    const terminalBefore = structuredClone(fixture.states.get(scope.recoveryKey));
    const executeCalls = fixture.calls.filter((call) => isDelivery(call)).length;
    const remoteProofCalls = fixture.calls.filter((call) => call.program === 'gh' && call.args[0] === 'api').length;
    fixture.request.identity = {
      ...fixture.request.identity,
      headSha: currentHead,
      specHash: 'sha256:advanced-spec',
      steeringHash: 'sha256:advanced-steering',
    };

    const rejected = await fixture.provider(fixture.request);

    expect(rejected.status).toBe('failed');
    expect(fixture.states.get(scope.recoveryKey)).toEqual(terminalBefore);
    expect(fixture.calls.filter((call) => isDelivery(call))).toHaveLength(executeCalls);
    expect(fixture.calls.filter((call) => call.program === 'gh' && call.args[0] === 'api')).toHaveLength(remoteProofCalls);
  });


  it('continues a nonzero execute through exact same-invocation remote proof', async () => {
    const fixture = harness({
      config: { issues: [7] },
      runPresence: 'valid',
      override: (program) => program === 'claude' ? result(1) : null,
    });

    const outcome = await fixture.provider(fixture.request);
    expect(outcome.status).toBe('passed');
    expect(outcome.evidence).toContainEqual(expect.objectContaining({
      kind: 'github',
      summary: expect.stringContaining('PR https://github.com/Nunley-Media-Group/nmg-sdlc-smoke/pull/7 MERGED'),
    }));
    expect(fixture.calls.filter((call) => isDelivery(call))).toHaveLength(1);
  });

  it('accepts exact multi-issue nonzero proof without a nested run ledger', async () => {
    const fixture = harness({
      config: { issues: [7, 9] },
      runPresence: 'valid',
      override: (program) => program === 'claude' ? result(1) : null,
    });

    const outcome = await fixture.provider(fixture.request);
    expect(outcome.status).toBe('passed');
    expect(outcome.evidence.filter((item) => item.kind === 'github')).toHaveLength(2);
    expect(fixture.calls.filter((call) => isDelivery(call))).toHaveLength(1);
  });

  it('reuses a retained invocation receipt after remote merge without relaunching the queue', async () => {
    let merged = false;
    const fixture = harness({
      config: { issues: [7] },
      override: (program, args, _options, calls) => {
        if (program === 'claude') return result(1);
        if (program === 'gh' && args[0] === 'api'
          && !merged && calls.some((call) => isDelivery(call))) {
          return closingRest({ state: 'OPEN' })(args[1]);
        }
        return null;
      },
    });
    const initial = await fixture.provider(fixture.request);
    expect(initial.status).toBe('failed');
    expect(initial.summary).toContain('not CLOSED');
    merged = true;
    const recovered = await fixture.provider(fixture.request);
    expect(recovered.status).toBe('passed');
    expect(recovered.evidence).toContainEqual(expect.objectContaining({
      kind: 'github',
      summary: expect.stringContaining('MERGED'),
    }));
    expect(fixture.calls.filter((call) => isDelivery(call))).toHaveLength(1);
    expect(fixture.mkdtempSync).toHaveBeenCalledTimes(1);
  });

  it('relaunches a receipt-less failure only after the plugin candidate changes', async () => {
    const candidate = { value: '1'.repeat(40) };
    let launches = 0;
    const fixture = harness({
      config: { issues: [7] },
      candidate,
      readFile: () => { throw Object.assign(new Error('missing receipt'), { code: 'ENOENT' }); },
      override: (program) => {
        if (program === 'claude') {
          launches += 1;
          return result(1, '', { stderr: 'pane_layout_unavailable' });
        }
        return null;
      },
    });
    expect(await fixture.provider(fixture.request)).toMatchObject({ status: 'failed' });
    expect(await fixture.provider(fixture.request)).toMatchObject({ status: 'failed' });
    expect(launches).toBe(1);
    candidate.value = '2'.repeat(40);
    expect(await fixture.provider(fixture.request)).toMatchObject({ status: 'failed' });
    expect(launches).toBe(2);
    expect(fixture.states.get(fixture.scope.recoveryKey)).toMatchObject({ candidateTree: '2'.repeat(40) });
    fixture.request.identity = { ...fixture.request.identity, steeringHash: 'sha256:changed-provider' };
    expect(await fixture.provider(fixture.request)).toMatchObject({ status: 'failed' });
    expect(launches).toBe(3);
  });

  function partialQueue({ resumedStatus = [0], receiptsAfterResume = [7, 9], receiptsFirst = [7] } = {}) {
    const executions = [];
    const fixture = harness({
      config: { issues: [7, 9] },
      readFile: (file, { deliveryHead }) => {
        const issue = Number(String(file).match(/\/smoke-deliveries\/(\d+)\.json$/)?.[1]);
        const present = executions.length > 1 ? receiptsAfterResume : receiptsFirst;
        if (!present.includes(issue)) throw Object.assign(new Error('missing receipt'), { code: 'ENOENT' });
        return JSON.stringify({ schemaVersion: 1, invocationId: TEST_SCOPE.recoveryKey, issue,
          pullRequest: issue, headSha: deliveryHead(issue), recordedBeforeMerge: true });
      },
      override: (program, args, options) => {
        if (program !== 'claude') return null;
        executions.push({ args, token: options.env.NMG_SDLC_SMOKE_RECOVERY, cwd: options.cwd });
        return executions.length === 1 ? result(1, '', { stderr: 'dependency_unreadable' })
          : result(resumedStatus[Math.min(executions.length - 2, resumedStatus.length - 1)]);
      },
    });
    return { fixture, executions };
  }

  it('resumes only the undelivered remainder of a partially delivered queue in the retained clone', async () => {
    const { fixture, executions } = partialQueue();
    const first = await fixture.provider(fixture.request);
    expect(first).toMatchObject({ status: 'failed', summary: expect.stringContaining('execute exited 1') });
    const resumed = await fixture.provider(fixture.request);
    expect(resumed.status).toBe('passed');
    expect(executions.map(({ args }) => args.at(-1))).toEqual(['/sdlc-execute #7 #9', '/sdlc-execute #9']);
    expect(executions[1].token).toBe(executions[0].token);
    expect(executions[1].cwd).toBe(executions[0].cwd);
    expect(fixture.mkdtempSync).toHaveBeenCalledTimes(1);
    expect(resumed.evidence).toContainEqual(expect.objectContaining({
      summary: expect.stringMatching(/^claude \/sdlc-execute #9 \(resumed after #7, session [0-9a-f-]{36}\)$/),
    }));
    expect(fixture.states.get(fixture.scope.recoveryKey)).toMatchObject({ phase: 'terminal' });
  });

  it('keeps a failed resume resumable with its receipts and never redispatches delivered issues', async () => {
    const { fixture, executions } = partialQueue({ resumedStatus: [1, 0], receiptsAfterResume: [7] });
    await fixture.provider(fixture.request);
    const failedResume = await fixture.provider(fixture.request);
    expect(failedResume).toMatchObject({ status: 'failed', summary: 'nmg-sdlc-smoke resumed execute exited 1' });
    expect(fixture.states.get(fixture.scope.recoveryKey)).toMatchObject({
      phase: 'failed', executeStatus: 1, expected: [expect.objectContaining({ issue: 7 })],
    });
    const missingProof = await fixture.provider(fixture.request);
    expect(missingProof).toMatchObject({ status: 'failed', summary: expect.stringContaining('#9 missing invocation delivery proof') });
    expect(executions.map(({ args }) => args.at(-1))).toEqual(['/sdlc-execute #7 #9', '/sdlc-execute #9', '/sdlc-execute #9']);
  });

  it('does not resume when receipts are not a leading prefix of the queue', async () => {
    const { fixture, executions } = partialQueue({ receiptsFirst: [9] });
    await fixture.provider(fixture.request);
    const outcome = await fixture.provider(fixture.request);
    expect(outcome).toMatchObject({ status: 'failed', summary: expect.stringContaining('execute exited 1') });
    expect(executions).toHaveLength(1);
  });

  it('retries only cleanup after terminal proof was persisted', async () => {
    const fixture = harness();
    fixture.rmSync
      .mockImplementationOnce(() => { throw new Error('cleanup denied'); })
      .mockImplementationOnce(() => undefined);

    const first = await fixture.provider(fixture.request);
    expect(first).toMatchObject({ status: 'incomplete', summary: 'nmg-sdlc-smoke cleanup_failed' });
    expect(fixture.states.get(fixture.scope.recoveryKey).phase).toBe('cleanup_pending');

    const second = await fixture.provider(fixture.request);
    expect(second.status).toBe('passed');
    expect(fixture.states.get(fixture.scope.recoveryKey).phase).toBe('terminal');
    expect(fixture.rmSync).toHaveBeenCalledTimes(2);
    expect(fixture.calls.filter((call) => isDelivery(call))).toHaveLength(1);
    expect(fixture.mkdtempSync).toHaveBeenCalledTimes(1);
  });

  it('keeps cleanup pending across repeated cleanup failures without executing again', async () => {
    const fixture = harness();
    fixture.rmSync.mockImplementation(() => { throw new Error('cleanup denied'); });

    expect((await fixture.provider(fixture.request)).status).toBe('incomplete');
    expect((await fixture.provider(fixture.request)).status).toBe('incomplete');
    expect(fixture.states.get(fixture.scope.recoveryKey).phase).toBe('cleanup_pending');
    expect(fixture.rmSync).toHaveBeenCalledTimes(2);
    expect(fixture.calls.filter((call) => isDelivery(call))).toHaveLength(1);
    expect(fixture.mkdtempSync).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['accepted duplicate', (state) => { state.accepted = [state.accepted[0], state.accepted[0]]; }],
    ['accepted head', (state) => { state.accepted[0].headSha = 'f'.repeat(40); }],
    ['terminal baseline', (state) => { state.baselines = []; }],
  ])('rejects terminal %s tampering without clone or queue recreation', async (_name, mutate) => {
    const fixture = harness();
    expect((await fixture.provider(fixture.request)).status).toBe('passed');
    mutate(fixture.states.get(fixture.scope.recoveryKey));

    expect((await fixture.provider(fixture.request)).status).toBe('failed');
    expect(fixture.calls.filter((call) => isDelivery(call))).toHaveLength(1);
    expect(fixture.mkdtempSync).toHaveBeenCalledTimes(1);
    expect(fixture.rmSync).toHaveBeenCalledTimes(1);
  });

  it('rejects a nonzero execute exit when invocation delivery proof is missing', async () => {
    const fixture = harness({ override: (program) => (
      program === 'claude' ? result(1, '', { stderr: 'controller failed' }) : null
    ) });
    fixture.readFileSync.mockReturnValue('{}');
    const outcome = await fixture.provider(fixture.request);

    expect(outcome.status).toBe('failed');
    expect(outcome.summary).toContain('execute exited 1');
    expect(retained(outcome)).toBe(true);
    expect(fixture.rmSync).not.toHaveBeenCalled();
  });

  it('rejects a pre-existing closing PR and requires a new exact-head reference', async () => {
    const fixture = harness({ config: { issues: [7] }, override: (program, args) => {
      if (program !== 'gh' || args[0] !== 'api') return null;
      const historical = {
        number: 7,
        state: 'MERGED',
        url: 'https://github.com/Nunley-Media-Group/nmg-sdlc-smoke/pull/7',
        headRefOid: '7'.repeat(40),
      };
      return closingRest({ state: 'CLOSED', closing: [historical] })(args[1]);
    } });
    const outcome = await fixture.provider(fixture.request);

    expect(outcome.status).toBe('failed');
    expect(outcome.summary).toContain('missing new exact-head merged PR proof');
    expect(retained(outcome)).toBe(true);
    expect(fixture.rmSync).not.toHaveBeenCalled();
    expect(fixture.calls.some((call) => call.args.includes('linked:issue-7'))).toBe(false);
  });

  it('accepts an open baseline PR only when this invocation merges its receipted exact head', async () => {
    const fixture = harness({ config: { issues: [7] }, override: (program, args, _options, calls) => {
      if (program !== 'gh' || args[0] !== 'api') return null;
      const merged = calls.some((call) => isDelivery(call));
      return closingRest({ state: merged ? 'CLOSED' : 'OPEN', closing: [{
        number: 7,
        state: merged ? 'MERGED' : 'OPEN',
        url: 'https://github.com/Nunley-Media-Group/nmg-sdlc-smoke/pull/7',
        headRefOid: fixture.deliveryHead(7),
      }] })(args[1]);
    } });
    const outcome = await fixture.provider(fixture.request);
    expect(outcome.status).toBe('passed');
    expect(fixture.states.get(fixture.scope.recoveryKey).baselines).toEqual([
      expect.objectContaining({ issue: 7, pullRequests: [] }),
    ]);
  });

  it('retains failed proof and never invokes a smoke-project toolchain', async () => {
    const fixture = harness({ override: (program, args, _options, calls) => {
      if (program !== 'gh' || args[0] !== 'api' || !calls.some((call) => isDelivery(call))) return null;
      return closingRest({ state: 'CLOSED' })(args[1]);
    } });
    const outcome = await fixture.provider(fixture.request);

    expect(outcome.status).toBe('failed');
    expect(retained(outcome)).toBe(true);
    expect(fixture.rmSync).not.toHaveBeenCalled();
    expect(fixture.calls.map((call) => call.program)).not.toEqual(expect.arrayContaining(['npm', 'pytest', 'go']));
  });
});

const RECORD_PATH = '.nmg-sdlc/smoke/provisioned.json';
const RECORDED_CONFIG = Object.freeze({
  issuesEnv: 'NMG_SDLC_SMOKE_ISSUES',
  provision: { need: 'Add one small new capability.', record: RECORD_PATH },
});
const SMOKE_PR = 'https://github.com/Nunley-Media-Group/nmg-sdlc-smoke/pull';
const validRecord = (extra = {}) => ({
  schemaVersion: 1,
  repo: 'Nunley-Media-Group/nmg-sdlc-smoke',
  issue: 179,
  provisionedAt: '2026-11-08T00:00:00Z',
  ...extra,
});

// A fake GitHub holding the verify-provisioned smoke issue: its state, author, labels and the
// merged `docs: approve spec for #N` PR the recorded-issue check reads.
function recordedGitHub({
  state = 'OPEN', author = 'smoke-bot', login = 'smoke-bot', labels = ['spec-created'], specPr = true,
} = {}) {
  return (program, args, _options, calls = []) => {
    if (program !== 'gh') return null;
    if (args[0] === 'api' && args[1] === 'user') return result(0, `${login}\n`);
    if (args[0] === 'api' && args[3] === 'search/issues') {
      const number = Number(args.find((arg) => arg.startsWith('q=')).match(/#(\d+)/)[1]);
      return result(0, JSON.stringify({ items: specPr
        ? [{ number: number + 1, title: `docs: approve spec for #${number}`, html_url: `${SMOKE_PR}/${number + 1}` }]
        : [] }));
    }
    if (args[0] === 'api') {
      // Once this run has delivered the issue, its closing pull request is merged at the delivered head (#791).
      const number = Number(/\/(?:issues|pulls)\/(\d+)/.exec(args[1] ?? '')?.[1]);
      const delivered = calls.some(isDelivery);
      return closingRest({
        state: delivered ? 'CLOSED' : state,
        author,
        labels,
        closing: delivered ? [{ number, state: 'MERGED', url: `${SMOKE_PR}/${number}`, headRefOid: `${number}`.repeat(40).slice(0, 40) }] : [],
      })(args[1]);
    }
    return null;
  };
}

// `record` is the provisioning record's content: an object (written as JSON), a raw string, or
// absent (the file does not exist).
function recordedHarness(settings = {}) {
  const { github = {}, ...options } = settings;
  const record = Object.hasOwn(settings, 'record') ? settings.record : validRecord();
  delete options.record;
  const fake = recordedGitHub(github);
  const fixture = harness({
    config: RECORDED_CONFIG,
    ...options,
    override: (program, args, commandOptions, calls) => options.override?.(program, args, commandOptions, calls)
      ?? fake(program, args, commandOptions, calls),
  });
  const baseRead = fixture.readFileSync.getMockImplementation();
  fixture.readFileSync.mockImplementation((file, encoding) => {
    if (String(file) === path.join('/plugin', RECORD_PATH)) {
      if (record === undefined) throw Object.assign(new Error('ENOENT: no such file'), { code: 'ENOENT' });
      return typeof record === 'string' ? record : JSON.stringify(record);
    }
    return baseRead(file, encoding);
  });
  return fixture;
}

const callText = (call) => [call.program, ...call.args].join(' ');

describe('nmg-sdlc smoke gate delivering the verify-provisioned issue', () => {
  it('AC10: delivers the recorded issue in one headless session and never drafts or specifies', async () => {
    const fixture = recordedHarness();
    const outcome = await fixture.provider(fixture.request);

    expect(outcome).toMatchObject({ status: 'passed', summary: 'nmg-sdlc-smoke delivered #179' });
    const claude = fixture.calls.filter(({ program }) => program === 'claude');
    expect(claude).toHaveLength(1);
    expect(claude[0]).toMatchObject({
      args: deliveryArgs([179]),
      options: {
        cwd: fixture.clone,
        env: expect.objectContaining({
          NMG_SDLC_PLUGIN_ROOT: PLUGIN_ROOT,
          NMG_SDLC_SMOKE_OWNED: '1',
          NMG_SDLC_SMOKE_RECOVERY: expect.stringMatching(/^[0-9a-f]{64}\.[0-9a-f]{64}$/),
        }),
      },
    });
    for (const call of fixture.calls) {
      expect(callText(call)).not.toMatch(/sdlc-draft-issue|sdlc-write-spec|herdr/i);
      expect(call.options.env ?? {}).not.toHaveProperty('NMG_SDLC_AUTOPILOT');
    }
    expect(new Set(fixture.calls.map(({ program }) => program))).toEqual(new Set(['claude', 'gh', 'git']));
    expect(outcome.evidence).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: 'github', artifact: `${SMOKE_PR}/180` }),
    ]));
    expect(fixture.states.get(TEST_SCOPE.recoveryKey)).toMatchObject({
      phase: 'terminal', issues: [179], provisioned: { issue: 179, published: true },
    });
  });

  it('AC10: the delivery session uses the configured worker permission mode', async () => {
    const fixture = recordedHarness({ env: { ...BASE_ENV, NMG_SDLC_WORKER_PERMISSION_MODE: 'acceptEdits' } });
    await expect(fixture.provider(fixture.request)).resolves.toMatchObject({ status: 'passed' });
    expect(fixture.calls.find(isDelivery).args).toEqual(deliveryArgs([179], { permissionMode: 'acceptEdits' }));
  });

  it('AC10: takes the delivery status from the session result record', async () => {
    const fixture = recordedHarness({
      override: (program, args, commandOptions) => {
        if (!isDelivery({ program, args })) return null;
        const directory = path.join(commandOptions.cwd, '.nmg-sdlc', 'execute', 'results');
        fs.mkdirSync(directory, { recursive: true });
        fs.writeFileSync(path.join(directory, `${args[args.indexOf('--session-id') + 1]}.json`), JSON.stringify({
          schemaVersion: 1, claudeSessionId: args[args.indexOf('--session-id') + 1], status: 0, lines: ['ok'],
        }));
        return result(1, '', { stderr: 'session exited nonzero' });
      },
    });
    await expect(fixture.provider(fixture.request)).resolves.toMatchObject({ status: 'passed' });
    expect(fixture.states.get(TEST_SCOPE.recoveryKey)).toMatchObject({ executeStatus: 0 });
  });

  it('AC10: a missing result record is a nonzero status', async () => {
    const fixture = recordedHarness({ writeResult: false });
    await expect(fixture.provider(fixture.request)).resolves.toMatchObject({ status: 'passed' });
    expect(fixture.states.get(TEST_SCOPE.recoveryKey)).toMatchObject({ executeStatus: 1 });
  });

  it.each([
    ['a missing record', { record: undefined }, 'record missing'],
    ['an unparsable record', { record: '{not json' }, 'record unparsable'],
    ['a wrong repo', { record: validRecord({ repo: 'someone/else' }) }, 'record repo "someone/else"'],
    ['a non-positive issue', { record: validRecord({ issue: 0 }) }, 'record issue invalid'],
    ['a closed issue', { github: { state: 'CLOSED' } }, '#179 closed'],
    ['a missing spec-created label', { github: { labels: [] } }, '#179 no spec-created label'],
    ['an unmerged spec PR', { github: { specPr: false } }, '#179 no merged spec PR'],
    ['a foreign author', { github: { author: 'someone-else' } }, '#179 foreign author'],
  ])('AC10: fails %s as not provisioned and names the reason', async (_label, options, reason) => {
    const fixture = recordedHarness(options);
    const outcome = await fixture.provider(fixture.request);

    expect(outcome.status).toBe('failed');
    expect(outcome.summary).toContain('nmg-sdlc-smoke smoke issue not provisioned');
    expect(outcome.summary).toContain(reason);
    expect(fixture.calls.some(({ program }) => program === 'claude')).toBe(false);
    expect(fixture.calls.some(({ program, args }) => program === 'git' && args[0] === 'clone')).toBe(false);
  });

  it('AC10: fails a recorded issue that another outer request already delivered', async () => {
    const states = new Map();
    const first = recordedHarness({ states });
    await expect(first.provider(first.request)).resolves.toMatchObject({ status: 'passed' });

    const retry = recordedHarness({ states });
    const outcome = await retry.provider({
      ...retry.request,
      identity: { ...retry.request.identity, headSha: 'b'.repeat(40) },
    });

    expect(outcome).toMatchObject({
      status: 'failed', summary: 'nmg-sdlc-smoke smoke issue not provisioned: #179 already delivered',
    });
    expect(retry.calls.some(({ program }) => program === 'claude')).toBe(false);
  });

  it('AC10: the same outer request replays terminal proof for the recorded issue', async () => {
    const states = new Map();
    const first = recordedHarness({ states });
    await expect(first.provider(first.request)).resolves.toMatchObject({ status: 'passed' });

    const replay = recordedHarness({
      states,
      // The issue is closed now; the terminal path checks only the exact-head closing PR.
      github: { state: 'CLOSED' },
      override: (program, args) => (program === 'gh' && args[0] === 'api'
        ? closingRest({ state: 'CLOSED', closing: [{
          number: 179,
          state: 'MERGED',
          url: 'https://github.com/Nunley-Media-Group/nmg-sdlc-smoke/pull/179',
          headRefOid: replay.deliveryHead(179),
        }] })(args[1])
        : null),
    });
    const outcome = await replay.provider(replay.request);

    expect(outcome).toMatchObject({ status: 'passed', summary: 'nmg-sdlc-smoke delivered #179' });
    expect(replay.calls.some(({ program }) => program === 'claude')).toBe(false);
    expect(replay.calls.some(({ program, args }) => program === 'gh' && args[0] === 'issue')).toBe(false);
  });

  it('AC10: a newly recorded issue supersedes a terminal state for the previous one', async () => {
    const states = new Map();
    const first = recordedHarness({ states });
    await expect(first.provider(first.request)).resolves.toMatchObject({ status: 'passed' });

    const next = recordedHarness({ states, record: validRecord({ issue: 182 }) });
    const outcome = await next.provider({
      ...next.request,
      identity: { ...next.request.identity, headSha: 'b'.repeat(40) },
    });

    expect(outcome).toMatchObject({ status: 'passed', summary: 'nmg-sdlc-smoke delivered #182' });
    expect(next.calls.find(isDelivery).args).toEqual(deliveryArgs([182]));
    expect(states.get(TEST_SCOPE.recoveryKey)).toMatchObject({ provisioned: { issue: 182, published: true } });
  });

  it('AC10: fails the exact-head proof when the delivered PR head does not match', async () => {
    const fixture = recordedHarness({
      override: (program, args, _options, calls) => (program === 'gh' && args[0] === 'api' && calls.some(isDelivery)
        ? closingRest({ state: 'CLOSED', closing: [{ number: 179, state: 'MERGED', url: `${SMOKE_PR}/179`, headRefOid: 'f'.repeat(40) }] })(args[1])
        : null),
    });
    const outcome = await fixture.provider(fixture.request);
    expect(outcome).toMatchObject({
      status: 'failed', summary: 'nmg-sdlc-smoke issue #179 missing new exact-head merged PR proof',
    });
  });

  it('AC10: fails when the recorded issue is still open after delivery', async () => {
    const fixture = recordedHarness({
      override: (program, args) => (program === 'gh' && args[0] === 'api' ? closingRest({ state: 'OPEN' })(args[1]) : null),
    });
    const outcome = await fixture.provider(fixture.request);
    expect(outcome).toMatchObject({ status: 'failed', summary: 'nmg-sdlc-smoke issue #179 is not CLOSED' });
  });

  it('AC10: NMG_SDLC_SMOKE_ISSUES takes priority over a present record', async () => {
    const fixture = recordedHarness({ env: { ...BASE_ENV, NMG_SDLC_SMOKE_ISSUES: '#11, 12' } });
    await expect(fixture.provider(fixture.request)).resolves.toMatchObject({ status: 'passed' });

    expect(fixture.calls.find(isDelivery).args).toEqual(deliveryArgs([11, 12]));
    expect(fixture.calls.some(({ program, args }) => program === 'gh' && args[0] === 'issue')).toBe(false);
    expect(fixture.readFileSync).not.toHaveBeenCalledWith(path.join('/plugin', RECORD_PATH), expect.anything());
  });

  it('an invalid non-blank explicit value still fails without reading the record', async () => {
    const fixture = recordedHarness({ env: { ...BASE_ENV, NMG_SDLC_SMOKE_ISSUES: '#7 nope' } });

    await expect(fixture.provider(fixture.request)).resolves.toMatchObject({
      status: 'failed',
      summary: 'nmg-sdlc-smoke issues config invalid',
    });
    expect(fixture.calls).toEqual([]);
  });

  it('a provision need without a record path is an invalid config', async () => {
    const fixture = recordedHarness({ config: { issuesEnv: 'NMG_SDLC_SMOKE_ISSUES', provision: { need: 'x' } } });
    await expect(fixture.provider(fixture.request)).resolves.toMatchObject({
      status: 'failed', summary: 'nmg-sdlc-smoke issues config invalid',
    });
  });
});

describe('nmg-sdlc smoke candidate tree (#476)', () => {
  const realGit = async (program, args, options = {}) => {
    const response = spawnSync(program, args, { cwd: options.cwd, env: options.env, encoding: 'utf8' });
    return { status: response.status, stdout: response.stdout, stderr: response.stderr };
  };
  const checkout = (gitignore) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'smoke-candidate-'));
    const git = (...args) => spawnSync('git', args, { cwd: root, encoding: 'utf8' });
    git('init', '-q', '-b', 'main');
    git('config', 'user.email', 'candidate@example.test');
    git('config', 'user.name', 'Candidate');
    fs.writeFileSync(path.join(root, '.gitignore'), gitignore);
    fs.writeFileSync(path.join(root, 'plugin.mjs'), 'export {};\n');
    git('add', '.');
    git('commit', '-q', '-m', 'baseline');
    fs.mkdirSync(path.join(root, '.nmg-sdlc', 'handoffs'), { recursive: true });
    fs.writeFileSync(path.join(root, '.nmg-sdlc', 'handoffs', '1-verify.json'), '{}\n');
    fs.writeFileSync(path.join(root, 'plugin.mjs'), 'export const changed = true;\n');
    return { root, git };
  };
  const entries = (git, tree) => git('ls-tree', '-r', '--name-only', tree).stdout.trim().split('\n');

  it.each([['ignores', '.nmg-sdlc/\n'], ['does not ignore', '']])(
    'computes the working-tree candidate without .nmg-sdlc when the checkout %s it', async (_label, gitignore) => {
      const { root, git } = checkout(gitignore);
      try {
        const tree = await candidateTree(realGit, root, process.env);
        expect(tree).toMatch(/^[0-9a-f]{40}$/);
        expect(entries(git, tree)).toEqual(['.gitignore', 'plugin.mjs']);
        expect(git('show', `${tree}:plugin.mjs`).stdout).toBe('export const changed = true;\n');
      } finally {
        fs.rmSync(root, { recursive: true, force: true });
      }
    });
});

describe('@SCN011 this repository\'s smoke runs only the selected surfaces (#584 AC10)', () => {
  const HEAD = 'a'.repeat(40);
  const SMOKE_PROGRAMS = new Set(['git', 'gh', 'claude']);
  const SPEC_ISSUE = 41;

  function surfaceProject(records = {}) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nmg-smoke-surfaces-'));
    commandFixtures.push({ root, marker: path.join(root, 'absent-marker') });
    const directory = path.join(root, '.nmg-sdlc', 'smoke', 'surfaces');
    fs.mkdirSync(directory, { recursive: true });
    for (const [surface, overrides] of Object.entries(records)) {
      const transcript = `.nmg-sdlc/smoke/surfaces/${surface}.log`;
      const command = {
        'draft-issue': '/sdlc-draft-issue add a thing',
        'write-spec': `/sdlc-write-spec #${SPEC_ISSUE}`,
        'onboard-project': '/sdlc-onboard-project',
        'upgrade-project': '/sdlc-upgrade-project',
        steering: '/sdlc-steering',
        'run-retro': '/sdlc-run-retro',
      }[surface];
      const record = {
        schemaVersion: 1,
        repo: 'Nunley-Media-Group/nmg-sdlc-smoke',
        surface,
        headSha: HEAD,
        status: 'passed',
        command,
        transcript,
        ...(['draft-issue', 'write-spec'].includes(surface) ? { issue: SPEC_ISSUE } : {}),
        ...overrides,
      };
      // A saved transcript holds the session output with the final command the record names.
      fs.writeFileSync(path.join(root, transcript), `pane transcript for ${surface}\n${record.command}\n`);
      fs.writeFileSync(path.join(directory, `${surface}.json`), JSON.stringify(record));
    }
    return root;
  }

  // Surface records are read from disk; delivery receipts keep the harness's synthetic proof.
  const readSurfaceOrReceipt = (file, { deliveryHead }) => {
    if (String(file).includes(`${path.sep}smoke${path.sep}surfaces${path.sep}`)) return fs.readFileSync(file, 'utf8');
    const issue = Number(String(file).match(/\/smoke-deliveries\/(\d+)\.json$/)?.[1]);
    return JSON.stringify({
      schemaVersion: 1, invocationId: TEST_SCOPE.recoveryKey, issue, pullRequest: issue,
      headSha: deliveryHead(issue), recordedBeforeMerge: true,
    });
  };

  // The published-spec check for a write-spec record.
  const publishedSpecGh = (program, args, _options, calls = []) => {
    if (program !== 'gh') return undefined;
    if (args[0] === 'api' && args[1] === 'user') return result(0, 'smoke-bot\n');
    if (args[0] === 'api' && args[3] === 'search/issues') {
      return result(0, JSON.stringify({ items: [{
        number: 5, title: `docs: approve spec for #${SPEC_ISSUE}`,
        html_url: 'https://github.com/Nunley-Media-Group/nmg-sdlc-smoke/pull/5',
      }] }));
    }
    if (args[0] === 'api') {
      // Once this run has delivered an issue, its closing pull request is merged at the delivered head (#791).
      const number = Number(/\/(?:issues|pulls)\/(\d+)/.exec(args[1] ?? '')?.[1]);
      const delivered = calls.some(isDelivery);
      return closingRest({ state: delivered ? 'CLOSED' : 'OPEN', closing: delivered ? [{
        number, state: 'MERGED', url: `${SMOKE_PR}/${number}`, headRefOid: `${number}`.repeat(40).slice(0, 40),
      }] : [] })(args[1]);
    }
    return undefined;
  };

  function scoped(surfaces, { records, projectRoot, override, mode = 'selected' } = {}) {
    const fixture = harness({ readFile: readSurfaceOrReceipt, override: override ?? publishedSpecGh });
    const root = projectRoot ?? surfaceProject(records ?? {});
    const request = {
      ...fixture.request,
      projectRoot: root,
      changedPaths: ['workflows/draft-issue/WORKFLOW.md'],
      selection: { mode, reason: 'test selection', surfaces },
    };
    return { ...fixture, request, root };
  }

  const onlySmokePrograms = (calls) => expect(calls.every(({ program }) => SMOKE_PROGRAMS.has(program))).toBe(true);
  const deliveries = (calls) => calls.filter(isDelivery);

  it('passes selected interactive surfaces with head-bound passed records and lists their evidence, running no delivery', async () => {
    const surfaces = ['draft-issue', 'write-spec', 'onboard-project', 'upgrade-project', 'steering', 'run-retro'];
    const { provider, request, calls, root } = scoped(surfaces, {
      records: Object.fromEntries(surfaces.map((surface) => [surface, {}])),
    });

    const outcome = await provider(request);

    expect(outcome.status).toBe('passed');
    expect(outcome.summary).toBe(`nmg-sdlc-smoke exercised ${surfaces.join(', ')}`);
    for (const surface of surfaces) {
      const entry = outcome.evidence.find((item) => item.kind === 'surface' && item.summary.startsWith(`${surface} exercised`));
      expect(entry).toBeDefined();
      expect(entry.summary).toContain(HEAD);
      expect(entry.artifact).toBe(path.join(root, '.nmg-sdlc', 'smoke', 'surfaces', `${surface}.log`));
      expect(entry.summary).toContain(path.join(root, '.nmg-sdlc', 'smoke', 'surfaces', `${surface}.json`));
    }
    expect(deliveries(calls)).toHaveLength(0);
    expect(calls.some(({ program }) => program === 'claude')).toBe(false);
    expect(calls.some(({ program, args }) => program === 'git' && args[0] === 'clone')).toBe(false);
    expect(calls.some(({ program, args }) => program === 'gh' && args[0] === 'auth')).toBe(false);
    // Only the write-spec published-spec check reaches GitHub: the login, the recorded issue over REST and the spec PR search.
    expect(calls.map(({ program, args }) => (args.includes('search/issues') ? 'gh search'
      : `${program} ${args[1].replace(/\/issues\/\d+$/, '/issues/N')}`))).toEqual([
      'gh user', 'gh repos/Nunley-Media-Group/nmg-sdlc-smoke/issues/N', 'gh search',
    ]);
    onlySmokePrograms(calls);
  });

  (process.platform === 'win32' ? it.skip : it)('fails a record reached through a symlink as not exercised', async () => {
    // A symlinked record file.
    const linkedFile = scoped(['steering'], { records: { steering: {} } });
    const record = path.join(linkedFile.root, '.nmg-sdlc', 'smoke', 'surfaces', 'steering.json');
    const elsewhere = path.join(linkedFile.root, 'steering-record.json');
    fs.renameSync(record, elsewhere);
    fs.symlinkSync(elsewhere, record);
    const fileOutcome = await linkedFile.provider(linkedFile.request);
    expect(fileOutcome).toMatchObject({ status: 'failed', summary: 'nmg-sdlc-smoke surface not exercised: steering' });
    expect(fileOutcome.evidence.map((item) => item.summary)).toContain('steering: record not a regular file');

    // A symlinked record directory holding otherwise valid records.
    const linkedDirectory = scoped(['steering'], { records: { steering: {} } });
    const directory = path.join(linkedDirectory.root, '.nmg-sdlc', 'smoke', 'surfaces');
    const moved = path.join(linkedDirectory.root, 'surfaces-elsewhere');
    fs.renameSync(directory, moved);
    fs.symlinkSync(moved, directory);
    const directoryOutcome = await linkedDirectory.provider(linkedDirectory.request);
    expect(directoryOutcome).toMatchObject({ status: 'failed', summary: 'nmg-sdlc-smoke surface not exercised: steering' });
    expect(directoryOutcome.evidence.map((item) => item.summary)).toContain('steering: record directory unsafe');
  });

  it('fails a missing and a stale record with nmg-sdlc-smoke surface not exercised', async () => {
    // The stale record's head is no ancestor of the head under verification.
    const { provider, request, calls } = scoped(['steering', 'run-retro', 'onboard-project'], {
      records: { steering: {}, 'run-retro': { headSha: 'b'.repeat(40) } },
      override: (program, args) => (program === 'git' && args[0] === 'merge-base' ? result(1) : undefined),
    });

    const outcome = await provider(request);

    expect(outcome.status).toBe('failed');
    expect(outcome.summary).toBe('nmg-sdlc-smoke surface not exercised: onboard-project, run-retro');
    expect(outcome.evidence.map((item) => item.summary)).toEqual(expect.arrayContaining([
      'onboard-project: record missing',
      'run-retro: record stale',
      expect.stringMatching(/^steering exercised by \/sdlc-steering/),
    ]));
    expect(calls.map(({ program, args }) => `${program} ${args.join(' ')}`)).toEqual([`git merge-base --is-ancestor ${'b'.repeat(40)} ${HEAD}`]);
  });

  // #643 AC5: a record made at an earlier head still proves its surface while nothing a live command runs changed.
  describe('@SCN005 a surface record carried forward from an earlier head (#643)', () => {
    const realGit = (root, ...args) => {
      const run = spawnSync('git', args, { cwd: root, encoding: 'utf8' });
      return { status: run.status, signal: null, stdout: run.stdout, stderr: run.stderr };
    };
    const commit = (root, files, message) => {
      for (const [file, text] of Object.entries(files)) {
        fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
        fs.writeFileSync(path.join(root, file), text);
      }
      realGit(root, 'add', '.');
      realGit(root, 'commit', '-q', '-m', message);
      return realGit(root, 'rev-parse', 'HEAD').stdout.trim();
    };
    const manifest = (version, extra = '') => `{\n  "name": "nmg-sdlc",\n  "version": "${version}"${extra}\n}\n`;
    // A real repository whose records were made at its first commit; `later` commits follow.
    function carried(later, { surfaces = ['steering', 'run-retro'], detach = false } = {}) {
      const root = surfaceProject();
      realGit(root, 'init', '-q', '-b', 'main');
      realGit(root, 'config', 'user.email', 'test@example.com');
      realGit(root, 'config', 'user.name', 'Test');
      const recordHead = commit(root, { '.gitignore': '.nmg-sdlc/\n', 'package.json': manifest('1.0.0'), '.claude-plugin/plugin.json': manifest('1.0.0'),
        'workflows/steering/WORKFLOW.md': 'one\n' }, 'baseline');
      const recordRoot = surfaceProject(Object.fromEntries(surfaces.map((surface) => [surface, { headSha: recordHead }])));
      fs.cpSync(path.join(recordRoot, '.nmg-sdlc'), path.join(root, '.nmg-sdlc'), { recursive: true });
      if (detach) realGit(root, 'checkout', '-q', '--orphan', 'other');
      let head = recordHead;
      for (const [index, files] of later.entries()) head = commit(root, files, `later ${index}`);
      const fixture = scoped(surfaces, { projectRoot: root, override: (program, args, options) => (program === 'git' ? realGit(options.cwd, ...args) : undefined) });
      return { ...fixture, request: { ...fixture.request, identity: { ...fixture.request.identity, headSha: head } }, recordHead, head };
    }

    it('passes when only tests, specs, documentation and the version changed since the record', async () => {
      const { provider, request, recordHead, head, calls } = carried([
        { 'scripts/__tests__/a.test.mjs': 'test\n', 'hooks/register.test.ts': 'test\n', 'specs/1-a/design.md': 'spec\n', 'docs/decisions/a.md': 'adr\n' },
        { 'VERSION': '1.1.0\n', 'CHANGELOG.md': 'log\n', 'README.md': 'readme\n', 'package.json': manifest('1.1.0'), '.claude-plugin/plugin.json': manifest('1.1.0') },
      ]);
      const outcome = await provider(request);
      expect(outcome.summary).toBe('nmg-sdlc-smoke exercised steering, run-retro');
      expect(outcome.status).toBe('passed');
      expect(head).not.toBe(recordHead);
      const entry = outcome.evidence.find((item) => item.summary.startsWith('steering exercised'));
      expect(entry.summary).toContain(`at ${recordHead}, carried forward to ${head}`);
      // One ancestry check and one path listing serve both records of the same head.
      expect(calls.filter(({ args }) => args[0] === 'merge-base')).toHaveLength(1);
    });

    it.each([
      ['a workflow file changed', [{ 'workflows/steering/WORKFLOW.md': 'two\n' }], {}],
      ['a source file changed', [{ 'scripts/__tests__/a.test.mjs': 'test\n' }, { 'src/host-events.mjs': 'export {};\n' }], {}],
      ['the hooks module changed', [{ 'hooks/register.ts': 'export {};\n' }], {}],
      ['a version mirror changed another line', [{ 'package.json': manifest('1.1.0', ',\n  "type": "module"') }], {}],
      ['a test moved out of the test directory', [{ 'scripts/a.test.mjs': 'test\n' }], {}],
      ['the record head is not an ancestor of the head', [{ 'README.md': 'readme\n' }], { detach: true }],
    ])('leaves the record stale when %s', async (_name, later, options) => {
      const { provider, request } = carried(later, { surfaces: ['steering'], ...options });
      const outcome = await provider(request);
      expect(outcome).toMatchObject({ status: 'failed', summary: 'nmg-sdlc-smoke surface not exercised: steering' });
      expect(outcome.evidence.map((item) => item.summary)).toContain('steering: record stale');
    });

    it('leaves the record stale when git cannot list the changed paths', async () => {
      const fixture = scoped(['steering'], { records: { steering: { headSha: 'b'.repeat(40) } },
        override: (program, args) => (program === 'git' && args[0] === 'diff' ? result(128) : undefined) });
      const outcome = await fixture.provider(fixture.request);
      expect(outcome.evidence.map((item) => item.summary)).toContain('steering: record stale');
    });
  });

  it('fails a failed, malformed, issue-less or transcript-less record', async () => {
    const { provider, request, root } = scoped(['steering', 'run-retro', 'draft-issue', 'upgrade-project'], {
      records: {
        steering: { status: 'failed' },
        'run-retro': { transcript: '../outside.log' },
        'draft-issue': { issue: undefined },
        'upgrade-project': {},
      },
    });
    fs.writeFileSync(path.join(root, '.nmg-sdlc', 'smoke', 'surfaces', 'upgrade-project.log'), '');

    const outcome = await provider(request);

    expect(outcome.status).toBe('failed');
    expect(outcome.summary).toBe('nmg-sdlc-smoke surface not exercised: draft-issue, upgrade-project, steering, run-retro');
    expect(outcome.evidence.map((item) => item.summary).sort()).toEqual([
      'draft-issue: record issue invalid',
      'run-retro: transcript outside record directory',
      'steering: record status "failed"',
      'upgrade-project: transcript empty or not a regular file',
    ]);
  });

  it('fails a record naming another command, repository, surface or schema version', async () => {
    const { provider, request, calls } = scoped(['steering', 'run-retro', 'onboard-project', 'upgrade-project'], {
      records: {
        steering: { command: '/sdlc-run-retro' },
        'run-retro': { repo: 'Nunley-Media-Group/other' },
        'onboard-project': { surface: 'upgrade-project' },
        'upgrade-project': { schemaVersion: 2 },
      },
    });

    const outcome = await provider(request);

    expect(outcome.status).toBe('failed');
    expect(outcome.summary).toBe('nmg-sdlc-smoke surface not exercised: onboard-project, upgrade-project, steering, run-retro');
    expect(outcome.evidence.map((item) => item.summary)).toEqual(['onboard-project: record surface mismatch', 'upgrade-project: record schemaVersion invalid',
      'steering: record command invalid', 'run-retro: record repo invalid']);
    expect(calls).toHaveLength(0);
  });

  it('fails a record whose transcript file is absent', async () => {
    const { provider, request, root } = scoped(['steering'], { records: { steering: {} } });
    fs.rmSync(path.join(root, '.nmg-sdlc', 'smoke', 'surfaces', 'steering.log'));

    const outcome = await provider(request);

    expect(outcome.status).toBe('failed');
    expect(outcome.summary).toBe('nmg-sdlc-smoke surface not exercised: steering');
    expect(outcome.evidence.map((item) => item.summary)).toEqual(['steering: transcript missing']);
  });

  it('is incomplete, running no delivery, when the write-spec published-spec check cannot reach GitHub', async () => {
    const { provider, request, calls } = scoped(['write-spec', 'execute'], {
      records: { 'write-spec': {} },
      override: (program, args) => (program === 'gh' && args[0] === 'api' && args[3] === 'search/issues'
        ? result(null, '', { reasonCode: 'process_lost' })
        : publishedSpecGh(program, args)),
    });

    const outcome = await provider(request);

    expect(outcome.status).toBe('incomplete');
    expect(outcome.summary).toBe('nmg-sdlc-smoke surface not exercised: write-spec');
    expect(outcome.evidence.map((item) => item.summary)).toContain('write-spec: spec PR list process_lost');
    expect(deliveries(calls)).toHaveLength(0);
  });

  it('fails a write-spec record whose spec is not published', async () => {
    const { provider, request } = scoped(['write-spec'], {
      records: { 'write-spec': {} },
      override: (program, args) => (program === 'gh' && args[0] === 'api' && args[3] === 'search/issues'
        ? result(0, JSON.stringify({ items: [] }))
        : publishedSpecGh(program, args)),
    });

    const outcome = await provider(request);

    expect(outcome.status).toBe('failed');
    expect(outcome.summary).toBe('nmg-sdlc-smoke surface not exercised: write-spec');
    expect(outcome.evidence.map((item) => item.summary)).toContain(`write-spec: #${SPEC_ISSUE} no merged spec PR`);
  });

  it('runs exactly one full provisioned delivery when execute alone is selected', async () => {
    const { provider, request, calls } = scoped(['execute', 'status', 'plugin-host']);

    const outcome = await provider(request);

    expect(outcome.status).toBe('passed');
    expect(outcome.summary).toBe('nmg-sdlc-smoke exercised execute; nmg-sdlc-smoke delivered #7, #9');
    expect(deliveries(calls)).toHaveLength(1);
    expect(deliveries(calls)[0].args).toEqual(deliveryArgs([7, 9]));
    expect(outcome.evidence.some((item) => item.kind === 'github' && item.summary.includes('MERGED'))).toBe(true);
    onlySmokePrograms(calls);
  });

  it('checks interactive records and runs one delivery when both kinds are selected', async () => {
    const { provider, request, calls } = scoped(['run-retro', 'execute'], { records: { 'run-retro': {} } });

    const outcome = await provider(request);

    expect(outcome.status).toBe('passed');
    expect(outcome.summary).toBe('nmg-sdlc-smoke exercised run-retro, execute; nmg-sdlc-smoke delivered #7, #9');
    expect(outcome.evidence[0].summary).toMatch(/^run-retro exercised by \/sdlc-run-retro/);
    expect(deliveries(calls)).toHaveLength(1);
    onlySmokePrograms(calls);
  });

  it('runs no delivery when a selected interactive record fails alongside execute', async () => {
    const { provider, request, calls } = scoped(['steering', 'execute']);

    const outcome = await provider(request);

    expect(outcome.status).toBe('failed');
    expect(outcome.summary).toBe('nmg-sdlc-smoke surface not exercised: steering');
    expect(deliveries(calls)).toHaveLength(0);
  });

  it('passes as surface_not_selected without running anything when no smoke surface is selected', async () => {
    for (const surfaces of [[], ['status', 'plugin-host']]) {
      const { provider, request, calls } = scoped(surfaces);
      const outcome = await provider(request);
      expect(outcome).toEqual({
        schemaVersion: 1,
        status: 'passed',
        summary: 'surface_not_selected: no surface selected',
        identity: request.identity,
        evidence: [{ kind: 'selection', summary: 'surface_not_selected: no surface selected', artifact: null }],
      });
      expect(calls).toHaveLength(0);
    }
  });

  (process.platform === 'win32' ? it.skip : it)('fails a transcript reached through a symlinked directory inside the record directory', async () => {
    const { provider, request, root } = scoped(['steering'], { records: { steering: { transcript: '.nmg-sdlc/smoke/surfaces/sub/steering.log' } } });
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'nmg-smoke-outside-'));
    commandFixtures.push({ root: outside, marker: path.join(outside, 'absent-marker') });
    fs.writeFileSync(path.join(outside, 'steering.log'), 'outside transcript\n');
    fs.symlinkSync(outside, path.join(root, '.nmg-sdlc', 'smoke', 'surfaces', 'sub'));

    const outcome = await provider(request);

    expect(outcome).toMatchObject({ status: 'failed', summary: 'nmg-sdlc-smoke surface not exercised: steering' });
    expect(outcome.evidence.map((item) => item.summary)).toEqual(['steering: transcript outside record directory']);
  });

  (process.platform === 'win32' ? it.skip : it)('fails a record whose transcript is a hard link to the record', async () => {
    const { provider, request, root } = scoped(['steering'], { records: { steering: {} } });
    const directory = path.join(root, '.nmg-sdlc', 'smoke', 'surfaces');
    fs.rmSync(path.join(directory, 'steering.log'));
    fs.linkSync(path.join(directory, 'steering.json'), path.join(directory, 'steering.log'));

    const outcome = await provider(request);

    expect(outcome).toMatchObject({ status: 'failed', summary: 'nmg-sdlc-smoke surface not exercised: steering' });
    expect(outcome.evidence.map((item) => item.summary)).toEqual(['steering: transcript names the record']);
  });

  it('fails a record whose transcript is the record itself', async () => {
    const { provider, request } = scoped(['steering'], { records: { steering: { transcript: '.nmg-sdlc/smoke/surfaces/steering.json' } } });

    const outcome = await provider(request);

    expect(outcome).toMatchObject({ status: 'failed', summary: 'nmg-sdlc-smoke surface not exercised: steering' });
    expect(outcome.evidence.map((item) => item.summary)).toEqual(['steering: transcript names the record']);
  });

  it.each([
    ['its own record, however its name is cased', '.nmg-sdlc/smoke/surfaces/STEERING.json', 'steering: transcript names the record'],
    ['another surface record', '.nmg-sdlc/smoke/surfaces/draft-issue.json', 'steering: transcript names a surface record'],
  ])('fails a record whose transcript is %s', async (_name, transcript, summary) => {
    const { provider, request } = scoped(['steering'], { records: { steering: { transcript } } });

    const outcome = await provider(request);

    expect(outcome).toMatchObject({ status: 'failed', summary: 'nmg-sdlc-smoke surface not exercised: steering' });
    expect(outcome.evidence.map((item) => item.summary)).toEqual([summary]);
  });

  it('requires every interactive record and runs one delivery in all mode, where every surface is selected', async () => {
    const interactive = ['draft-issue', 'write-spec', 'onboard-project', 'upgrade-project', 'steering', 'run-retro'];
    const all = [...interactive, 'execute', 'status', 'plugin-host'];
    const complete = scoped(all, { mode: 'all', records: Object.fromEntries(interactive.map((surface) => [surface, {}])) });

    const outcome = await complete.provider(complete.request);

    expect(outcome.status).toBe('passed');
    expect(outcome.summary).toBe(`nmg-sdlc-smoke exercised ${[...interactive, 'execute'].join(', ')}; nmg-sdlc-smoke delivered #7, #9`);
    expect(deliveries(complete.calls)).toHaveLength(1);

    const partial = scoped(all, { mode: 'all', records: Object.fromEntries(interactive.slice(1).map((surface) => [surface, {}])) });
    const missing = await partial.provider(partial.request);
    expect(missing).toMatchObject({ status: 'failed', summary: 'nmg-sdlc-smoke surface not exercised: draft-issue' });
    expect(deliveries(partial.calls)).toHaveLength(0);
  });

  it('keeps one full delivery when the request carries no selection', async () => {
    for (const selection of [undefined, null]) {
      const { provider, request, calls } = harness();
      const outcome = await provider({ ...request, changedPaths: [], ...(selection === null ? { selection } : {}) });
      expect(outcome.status).toBe('passed');
      expect(outcome.summary).toBe('nmg-sdlc-smoke delivered #7, #9');
      expect(deliveries(calls)).toHaveLength(1);
      onlySmokePrograms(calls);
    }
  });

  describe('#605 @SCN002 a transcript without the sent command fails the surface', () => {
    it('fails a passed steering record whose transcript lacks its command', async () => {
      const { provider, request, root } = scoped(['steering'], { records: { steering: {} } });
      fs.writeFileSync(path.join(root, '.nmg-sdlc', 'smoke', 'surfaces', 'steering.log'), 'pane transcript for steering\n');

      const outcome = await provider(request);

      expect(outcome).toMatchObject({ status: 'failed', summary: 'nmg-sdlc-smoke surface not exercised: steering' });
      expect(outcome.evidence.map((item) => item.summary)).toEqual(['steering: transcript lacks the sent command']);
    });
  });

  describe('#605 @SCN003 a complete transcript still passes', () => {
    it('passes a draft-issue record whose transcript holds the command wrapped across lines, and names the transcript', async () => {
      const { provider, request, root } = scoped(['draft-issue'], { records: { 'draft-issue': {} } });
      const transcript = path.join(root, '.nmg-sdlc', 'smoke', 'surfaces', 'draft-issue.log');
      fs.writeFileSync(transcript, '> /sdlc-draft-issue add a\n  thing\n');

      const outcome = await provider(request);

      expect(outcome.status).toBe('passed');
      expect(outcome.summary).toBe('nmg-sdlc-smoke exercised draft-issue');
      const entry = outcome.evidence.find((item) => item.kind === 'surface' && item.summary.startsWith('draft-issue exercised'));
      expect(entry).toBeDefined();
      expect(entry.summary).toContain(`transcript ${transcript}`);
      expect(entry.artifact).toBe(transcript);
    });
  });
});

describe('#605 @SCN001 saved transcripts cover the whole session', () => {
  const snippet = fs.readFileSync(path.join(SOURCE_ROOT, 'steering/snippets/project-smoke.md'), 'utf8');

  it('empties each log before its command is sent, appends captures from the typed command through completion, and never overwrites the log', () => {
    expect(snippet).toContain(': > .nmg-sdlc/smoke/surfaces/<surface>.log');
    expect(snippet.indexOf(': > .nmg-sdlc/smoke/surfaces/<surface>.log'))
      .toBeLessThan(snippet.indexOf('Type the command with `tmux send-keys -t <session>'));
    expect(snippet).toContain('tmux capture-pane -p -J -S - -t <session> >> .nmg-sdlc/smoke/surfaces/<surface>.log');
    expect(snippet).toContain('After the command is typed and before `Enter` is sent, append a capture of the pane with `tmux capture-pane -p -J -S - -t <session> >> .nmg-sdlc/smoke/surfaces/<surface>.log`');
    expect(snippet).toContain('Append the same capture at every poll and once more when the command finishes.');
    expect(snippet).not.toContain('tmux capture-pane -p -S - -t <session> > .nmg-sdlc/smoke/surfaces/<surface>.log');
  });
});

describe('@SCN014 the smoke provider reads GitHub over REST only (#791)', () => {
  it('checks auth, the recorded issue and its closing pull requests through gh api, never GraphQL or issue and pr porcelain', async () => {
    const refused = [];
    const fixture = harness({
      config: { issues: [7] },
      override: (program, args) => {
        if (program !== 'gh') return null;
        if (args[0] === 'issue' || args[0] === 'pr' || args.includes('graphql')) {
          refused.push(args.join(' '));
          return result(1, '', { stderr: 'refused: this provider reads REST only' });
        }
        return null;
      },
    });

    await expect(fixture.provider(fixture.request)).resolves.toMatchObject({ status: 'passed' });

    expect(refused).toEqual([]);
    const gh = fixture.calls.filter(({ program }) => program === 'gh');
    expect(gh.every(({ args }) => args[0] === 'api')).toBe(true);
    const routes = gh.map(({ args }) => args[1]);
    expect(routes).toContain('user');
    expect(routes).toContain('repos/Nunley-Media-Group/nmg-sdlc-smoke/issues/7');
    expect(routes.some((route) => route.startsWith('repos/Nunley-Media-Group/nmg-sdlc-smoke/issues/7/timeline'))).toBe(true);
    expect(routes).toContain('repos/Nunley-Media-Group/nmg-sdlc-smoke/pulls/7');
  });

  it('finds a pull request that closes the issue by its full URL, and skips timeline events that name no pull request', async () => {
    const fixture = harness({
      config: { issues: [7] },
      override: (program, args) => {
        if (program !== 'gh' || !/\/issues\/7\/timeline/.test(args[1] ?? '') || !fixture.calls.some(isDelivery)) return null;
        return result(0, JSON.stringify([
          { event: 'connected' },
          { event: 'closed', commit_id: 'b'.repeat(40) },
          { event: 'cross-referenced', source: { issue: { number: 7, pull_request: {}, html_url: `${SMOKE_PR}/7`,
            body: 'Closes https://github.com/Nunley-Media-Group/nmg-sdlc-smoke/issues/7', repository: { full_name: 'Nunley-Media-Group/nmg-sdlc-smoke' } } } },
        ]));
      },
    });

    await expect(fixture.provider(fixture.request)).resolves.toMatchObject({ status: 'passed' });
  });
});

describe('@SCN014 a REST read the environment cuts short is incomplete, never failed or passed (#791)', () => {
  const lost = result(1, '', { reasonCode: 'launch_failed', stderr: 'spawn gh ENOENT' });
  const issueRead = (args) => args[0] === 'api' && args[1] === 'repos/Nunley-Media-Group/nmg-sdlc-smoke/issues/7';

  it('the auth read', async () => {
    const fixture = harness({ config: { issues: [7] }, override: (program, args) => (program === 'gh' && args[1] === 'user' ? lost : null) });
    await expect(fixture.provider(fixture.request)).resolves.toMatchObject({ status: 'incomplete', summary: 'nmg-sdlc-smoke GitHub auth launch_failed' });
    expect(fixture.mkdtempSync).not.toHaveBeenCalled();
  });

  it('the baseline read before delivery', async () => {
    const fixture = harness({ config: { issues: [7] }, override: (program, args) => (program === 'gh' && issueRead(args) ? lost : null) });
    await expect(fixture.provider(fixture.request)).resolves.toMatchObject({ status: 'incomplete', summary: 'nmg-sdlc-smoke baseline launch_failed' });
    expect(fixture.calls.filter(isDelivery)).toHaveLength(0);
  });

  it('the closing proof read after delivery', async () => {
    const fixture = harness({
      config: { issues: [7] },
      override: (program, args, _options, calls) => (program === 'gh' && issueRead(args) && calls.some(isDelivery) ? lost : null),
    });
    await expect(fixture.provider(fixture.request)).resolves.toMatchObject({ status: 'incomplete', summary: 'nmg-sdlc-smoke issue proof launch_failed' });
    expect(fixture.calls.filter(isDelivery)).toHaveLength(1);
  });
});

describe('@SCN015 the smoke snippet names no GraphQL-backed gh command (#791)', () => {
  it('reads GitHub through gh api calls, not gh issue or gh pr commands', () => {
    const snippet = fs.readFileSync(path.join(SOURCE_ROOT, 'steering/snippets/project-smoke.md'), 'utf8');
    expect(snippet).not.toMatch(/gh issue (view|list)|gh pr list|gh api graphql/);
    expect(snippet).toContain("gh api repos/Nunley-Media-Group/nmg-sdlc-smoke/issues/N --jq '{state, labels: [.labels[].name]}'");
    expect(snippet).toContain('gh api --method GET search/issues -f q=');
    expect(snippet).toContain('gh api user --jq .login');
  });
});

describe('@SCN016 smoke without access to the smoke repository is unavailable here (#791)', () => {
  it('requires the smoke-repository capability of both smoke validations, probed through gh', async () => {
    const runtime = await loadSteeringRuntime(SOURCE_ROOT, { metadataOnly: true });
    expect(runtime.capabilities['smoke-repository']).toMatchObject({ program: 'gh', args: expect.arrayContaining(['repos/Nunley-Media-Group/nmg-sdlc-smoke']) });
    for (const id of ['repository.nmg-sdlc-smoke', 'repository.nmg-sdlc-smoke.full']) {
      expect(runtime.validations.find((validation) => validation.id === id).requires).toEqual(['tmux', 'smoke-repository']);
    }
  });

  it('finds smoke-repository missing when its probe fails, while tmux is still present', async () => {
    const runtime = await loadSteeringRuntime(SOURCE_ROOT, { metadataOnly: true });
    // The probe is a fake that never reads the project root, so no directory is needed for it.
    const projectRoot = path.join(os.tmpdir(), `nmg-791-probe-${process.pid}`);
    const probe = (program) => ({ status: program === 'gh' ? 1 : 0 });
    expect(missingCapabilities({ projectRoot, capabilities: runtime.capabilities }, ['tmux', 'smoke-repository'], { env: {}, probe }))
      .toEqual(['smoke-repository']);
  });
});
