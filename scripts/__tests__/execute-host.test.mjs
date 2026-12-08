import { afterEach, describe, expect, it } from '@jest/globals';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  ACTIVE_AGENT_STATUSES,
  activityRecord,
  agentBody,
  checkInNotice,
  clearBackground,
  deliverySnapshot,
  deliveryStatusText,
  emptyAgentRecord,
  executeResultPath,
  executeResultText,
  formatElapsed,
  HOST_HEARTBEAT_MS,
  hostResponse,
  missingResultText,
  recordBackgroundStart,
  recordToolCall,
  recordTurnEnd,
  STAGE_AGENTS,
  summarizeToolCall,
  validateHostRequest,
  WORKER_EFFORTS,
  WORKER_PERMISSION_MODES,
} from '../../src/execute-host.mjs';
import { createFileHost } from '../sdlc-execute-host.mjs';
import { awaitWorkerHandoff } from '../sdlc-execute.mjs';

const SESSION = '00000000-0000-4000-8000-000000000538';
const NOW = 1_800_000_000_000;
const PROMPT = 'Verify #42 on its exact head. Write and validate the handoff, then stop.';
const roots = [];
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const writeJson = (file, value) => fs.writeFileSync(file, `${JSON.stringify(value)}\n`);

// A session directory named by a UUID, with a fake hooks module. Each request still unanswered when the
// controller sleeps is validated the way the hooks module validates it, then answered by `handler`. Every
// sleep advances the fake clock by the requested interval and gives `onSleep` a look at the step count.
function harness({ handler = () => ({ ok: true }), onSleep = () => {}, start = NOW, seed = () => {} } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'execute-host-'));
  roots.push(root);
  const sessionDir = path.join(root, SESSION);
  fs.mkdirSync(sessionDir);
  seed(sessionDir);
  const clock = { now: start };
  const sleeps = [];
  const served = [];
  const writeHeartbeat = (at = clock.now) => writeJson(path.join(sessionDir, 'host.json'),
    { schemaVersion: 1, claudeSessionId: SESSION, at });
  const writeAgent = (agentId, record) => writeJson(path.join(sessionDir, `agent-${agentId}.json`),
    { schemaVersion: 1, agentId, lastActivityAt: clock.now, ...record });
  const serve = () => {
    for (const name of fs.readdirSync(sessionDir)) {
      const match = /^request-([1-9]\d*)\.json$/.exec(name);
      if (!match || fs.existsSync(path.join(sessionDir, `response-${match[1]}.json`))) continue;
      const request = readJson(path.join(sessionDir, name));
      served.push(request);
      const verdict = validateHostRequest(request);
      const fields = verdict.ok ? handler(request) : { ok: false, deny: verdict.deny };
      writeJson(path.join(sessionDir, `response-${match[1]}.json`), hostResponse(request, fields));
    }
  };
  const sleep = (ms) => {
    sleeps.push(ms);
    clock.now += ms;
    onSleep(sleeps.length, clock);
    serve();
  };
  writeHeartbeat();
  const host = createFileHost({ sessionDir, now: () => clock.now, sleep });
  return { root, sessionDir, clock, sleeps, served, host, writeHeartbeat, writeAgent };
}

const spawnArgs = (root, overrides = {}) => ({
  issue: 42,
  step: 'verify',
  entry: 'verify',
  agent: 'architecture-reviewer',
  name: 's42-verify-abcdef12',
  model: 'opus',
  effort: 'high',
  permissionMode: 'auto',
  prompt: PROMPT,
  cwd: root,
  ...overrides,
});

const spawnRequest = (overrides = {}) => ({
  schemaVersion: 1,
  session: SESSION,
  n: 1,
  kind: 'spawn',
  issue: 42,
  step: 'verify',
  entry: 'verify',
  agent: 'architecture-reviewer',
  name: 's42-verify-abcdef12',
  model: 'opus',
  effort: 'high',
  permissionMode: 'auto',
  promptFile: 'request-1.prompt.md',
  cwd: '/project',
  ...overrides,
});

const denialOf = (request) => validateHostRequest(request).deny;

describe('@SCN007 validateHostRequest', () => {
  it.each([
    ['start', 'starter'],
    ['implement', 'spec-implementer'],
    ['verify', 'architecture-reviewer'],
    ['deliver', 'deliverer'],
    ['repair', 'spec-implementer'],
  ])('accepts a spawn request for the %s entry on the %s agent', (entry, agent) => {
    expect(validateHostRequest(spawnRequest({ entry, agent }))).toEqual({ ok: true });
  });

  it.each(['haiku', 'opus', 'opus[1m]', 'opencode-go/kimi-k3.1-pro', 'claude-opus-5-5'])(
    'accepts the stage model %s', (model) => {
      expect(validateHostRequest(spawnRequest({ model }))).toEqual({ ok: true });
    });

  it('accepts every worker effort and a null effort for the default', () => {
    for (const effort of [...WORKER_EFFORTS, null]) {
      expect(validateHostRequest(spawnRequest({ effort }))).toEqual({ ok: true });
    }
  });

  it('accepts every permission mode', () => {
    for (const permissionMode of WORKER_PERMISSION_MODES) {
      expect(validateHostRequest(spawnRequest({ permissionMode }))).toEqual({ ok: true });
    }
  });

  it('rejects a model that is neither an alias, a claude id, nor a provider id', () => {
    expect(validateHostRequest(spawnRequest({ model: 'not a model!' })))
      .toEqual({ ok: false, deny: 'nmg-sdlc: invalid host request: invalid model "not a model!"' });
  });

  it('rejects an effort outside the worker efforts and null', () => {
    expect(denialOf(spawnRequest({ effort: 'extreme' }))).toBe('nmg-sdlc: invalid host request: effort must be one of low, medium, high, xhigh, max or null');
    expect(denialOf(spawnRequest({ effort: 'default' }))).toContain('effort must be one of');
  });

  it('rejects a permission mode outside the five', () => {
    expect(denialOf(spawnRequest({ permissionMode: 'yolo' }))).toContain('permission mode must be one of default, acceptEdits, auto, dontAsk, bypassPermissions');
  });

  it('rejects an unknown stage agent and an unknown entry', () => {
    expect(denialOf(spawnRequest({ agent: 'reviewer' }))).toBe('nmg-sdlc: invalid host request: unknown agent "reviewer"');
    expect(denialOf(spawnRequest({ entry: 'review' }))).toBe('nmg-sdlc: invalid host request: unknown entry "review"');
  });

  it('rejects a session that is not a UUID', () => {
    expect(denialOf(spawnRequest({ session: 'not-a-uuid' }))).toBe('nmg-sdlc: invalid host request: session must be a UUID');
  });

  it('rejects an unknown request kind', () => {
    expect(denialOf({ schemaVersion: 1, session: SESSION, n: 2, kind: 'delete', agentId: 'a' }))
      .toBe('nmg-sdlc: invalid host request: unknown kind "delete"');
  });

  it('rejects input that is not an object, a wrong schema version, and a bad sequence number', () => {
    expect(denialOf(null)).toBe('nmg-sdlc: invalid host request: not an object');
    expect(denialOf(['spawn'])).toBe('nmg-sdlc: invalid host request: not an object');
    expect(denialOf(spawnRequest({ schemaVersion: 2 }))).toBe('nmg-sdlc: invalid host request: schemaVersion must be 1');
    expect(denialOf(spawnRequest({ n: 0 }))).toBe('nmg-sdlc: invalid host request: n must be a positive integer');
    expect(denialOf(spawnRequest({ n: 1.5 }))).toBe('nmg-sdlc: invalid host request: n must be a positive integer');
  });

  it('rejects a spawn without a positive issue, a name, a prompt file or a working directory', () => {
    expect(denialOf(spawnRequest({ issue: 0 }))).toContain('issue must be a positive integer');
    expect(denialOf(spawnRequest({ name: '' }))).toContain('name must be a non-empty string');
    expect(denialOf(spawnRequest({ promptFile: undefined }))).toContain('promptFile must name the instructions file');
    expect(denialOf(spawnRequest({ cwd: '' }))).toContain('cwd must be a non-empty string');
  });

  it('accepts append, send and stop with an agent id, and append and send only with non-empty text', () => {
    const base = { schemaVersion: 1, session: SESSION, n: 2, agentId: 'agent-1' };
    expect(validateHostRequest({ ...base, kind: 'append', text: 'guidance' })).toEqual({ ok: true });
    expect(validateHostRequest({ ...base, kind: 'send', text: 'resume' })).toEqual({ ok: true });
    expect(validateHostRequest({ ...base, kind: 'stop' })).toEqual({ ok: true });
    expect(denialOf({ ...base, kind: 'append', text: '' })).toBe('nmg-sdlc: invalid host request: append text must be non-empty');
    expect(denialOf({ ...base, kind: 'send', text: '  ' })).toBe('nmg-sdlc: invalid host request: send text must be non-empty');
    expect(denialOf({ ...base, kind: 'stop', agentId: '' })).toBe('nmg-sdlc: invalid host request: agentId must be a non-empty string');
  });
});

describe('@SCN007 hostResponse', () => {
  it('echoes the schema version, session and sequence number of the request it answers', () => {
    const request = { schemaVersion: 1, session: SESSION, n: 7, kind: 'spawn' };
    expect(hostResponse(request, { ok: true, agentId: 'agent-7' })).toEqual({
      schemaVersion: 1, session: SESSION, n: 7, ok: true, agentId: 'agent-7',
    });
    expect(hostResponse(request, { ok: false, deny: 'nmg-sdlc: refused' })).toEqual({
      schemaVersion: 1, session: SESSION, n: 7, ok: false, deny: 'nmg-sdlc: refused',
    });
  });
});

describe('@SCN007 summarizeToolCall', () => {
  it('summarizes a Bash call by its command', () => {
    expect(summarizeToolCall('Bash', { command: 'npm test -- --runInBand' })).toBe('npm test -- --runInBand');
  });

  it('summarizes a file tool by its file path, falling back to a path field', () => {
    expect(summarizeToolCall('Edit', { file_path: 'src/execute-host.mjs' })).toBe('src/execute-host.mjs');
    expect(summarizeToolCall('Read', { path: 'README.md' })).toBe('README.md');
  });

  it('falls back to the tool name when the input names no command or path', () => {
    expect(summarizeToolCall('Grep', { pattern: 'TODO' })).toBe('Grep');
    expect(summarizeToolCall('Bash', {})).toBe('Bash');
    expect(summarizeToolCall('', {})).toBe('tool');
    expect(summarizeToolCall(undefined)).toBe('tool');
  });

  it('truncates a summary to exactly 200 characters', () => {
    const summary = summarizeToolCall('Bash', { command: 'x'.repeat(250) });
    expect(summary).toHaveLength(200);
    expect(summary).toBe('x'.repeat(200));
    expect(summarizeToolCall('Bash', { command: 'y'.repeat(200) })).toHaveLength(200);
  });
});

describe('@SCN007 agent activity records', () => {
  it('starts an empty record pending at its first activity time', () => {
    expect(emptyAgentRecord('agent-1', 1000)).toEqual({
      schemaVersion: 1, agentId: 'agent-1', status: 'pending', toolCalls: [], latestText: '',
      lastActivityAt: 1000, turns: [], stopped: false, updatedAt: 1000,
    });
  });

  it('records tool calls, keeps only the newest ten, and moves the activity time forward', () => {
    const initial = emptyAgentRecord('agent-1', 0);
    let record = initial;
    for (let index = 1; index <= 12; index += 1) {
      record = recordToolCall(record, { tool: 'Bash', input: { command: `cmd ${index}` }, at: index * 1000 });
    }
    expect(record.toolCalls).toHaveLength(10);
    expect(record.toolCalls[0]).toEqual({ tool: 'Bash', summary: 'cmd 3', at: 3000 });
    expect(record.toolCalls.at(-1)).toEqual({ tool: 'Bash', summary: 'cmd 12', at: 12000 });
    expect(record).toMatchObject({ lastActivityAt: 12000, updatedAt: 12000 });
    expect(initial.toolCalls).toEqual([]);
  });

  it('records a turn end with its reason and status, and keeps the activity time', () => {
    const record = recordTurnEnd(emptyAgentRecord('agent-1', 0), { reason: 'end_turn', status: 'idle', at: 5000 });
    expect(record).toMatchObject({
      status: 'idle', turns: [{ reason: 'end_turn', at: 5000 }], lastActivityAt: 5000, updatedAt: 5000,
    });
    const unnamed = recordTurnEnd(record, { at: 6000 });
    expect(unnamed).toMatchObject({ status: 'idle', turns: expect.arrayContaining([{ reason: 'unknown', at: 6000 }]) });
  });

  it('reports the activity object in whole seconds since the last activity, capped in its lists', () => {
    const record = {
      status: 'running',
      toolCalls: Array.from({ length: 12 }, (_, index) => ({ tool: 'Read', summary: `f${index}`, at: index })),
      latestText: 'x'.repeat(2500),
      lastActivityAt: 1000,
    };
    const activity = activityRecord(record, 61_400);
    expect(activity).toEqual({
      status: 'running',
      toolCalls: record.toolCalls.slice(-10),
      latestText: 'x'.repeat(2000),
      lastActivitySecondsAgo: 60,
      background: null,
    });
    expect(Number.isInteger(activity.lastActivitySecondsAgo)).toBe(true);
    expect(activityRecord(record, 2_499).lastActivitySecondsAgo).toBe(1);
    expect(activityRecord(record, 2_500).lastActivitySecondsAgo).toBe(2);
  });

  it('reports an unknown, idle activity for a subagent with no record yet', () => {
    expect(activityRecord(undefined, 5000)).toEqual({
      status: 'unknown', toolCalls: [], latestText: '', lastActivitySecondsAgo: 0, background: null,
    });
  });

  it('tracks a backgrounded Bash command until the next turn after settling, and reports the oldest one', () => {
    const started = recordBackgroundStart(emptyAgentRecord('agent-1', 1000), {
      taskId: 'task-1', command: 'npm test -- --watch', at: 2000,
    });
    expect(started).toMatchObject({
      background: [{ taskId: 'task-1', command: 'npm test -- --watch', startedAt: 2000 }], updatedAt: 2000,
    });
    // The command's activity is not a new turn: the record's activity time is unchanged.
    expect(started.lastActivityAt).toBe(1000);
    const second = recordBackgroundStart(started, { taskId: 'task-2', command: `echo ${'y'.repeat(300)}`, at: 9000 });
    expect(second.background.map((entry) => entry.taskId)).toEqual(['task-1', 'task-2']);
    expect(second.background[1].command).toHaveLength(200);
    expect(activityRecord(second, 62_000).background).toEqual({ command: 'npm test -- --watch', elapsedSeconds: 60 });
    const cleared = clearBackground(second, 70_000);
    expect(cleared).toMatchObject({ background: [], updatedAt: 70_000 });
    expect(activityRecord(cleared, 70_000).background).toBeNull();
  });
});

describe('@SCN007 controller notices', () => {
  it('names the report sequence and the wait command that follows the previous report', () => {
    const text = checkInNotice({ session: SESSION, seq: 4, pluginRoot: '/opt/nmg' });
    expect(text).toContain('report 4 is waiting');
    expect(text).toContain(`wait --session ${SESSION} --after 3`);
    expect(text).toContain('/opt/nmg/scripts/sdlc-execute.mjs');
  });
});

describe('@SCN007 agentBody', () => {
  it('strips the YAML frontmatter and keeps the body', () => {
    expect(agentBody('---\nname: starter\ndescription: x\n---\n\n# Body\n\nText\n')).toBe('# Body\n\nText\n');
  });

  it('keeps a body with CRLF line endings after CRLF frontmatter', () => {
    expect(agentBody('---\r\nname: a\r\n---\r\nBody\r\n')).toBe('Body\r\n');
  });

  it('returns text without frontmatter unchanged', () => {
    expect(agentBody('# No frontmatter\n')).toBe('# No frontmatter\n');
  });

  it('removes the frontmatter of every stage agent file', () => {
    for (const agent of Object.values(STAGE_AGENTS)) {
      const source = fs.readFileSync(path.join(repoRoot, 'agents', `${agent}.md`), 'utf8');
      expect(source.startsWith('---\n')).toBe(true);
      const body = agentBody(source);
      expect(body.startsWith('---')).toBe(false);
      expect(body).not.toContain(`name: ${agent}`);
      expect(body.trim().length).toBeGreaterThan(0);
    }
  });
});

describe('@SCN007 execute result answers', () => {
  const record = (overrides = {}) => ({
    schemaVersion: 1, claudeSessionId: SESSION, session: '11111111-1111-4111-8111-111111111111',
    status: 0, lines: ['#42: MERGED and CLOSED'], completedAt: '2026-11-08T00:00:00.000Z', ...overrides,
  });

  it('answers a valid record with its lines joined and its exit status', () => {
    expect(executeResultText(record())).toEqual({ text: '#42: MERGED and CLOSED', exitCode: 0 });
    expect(executeResultText(record({ status: 1, lines: ['/sdlc-execute stopped: GitHub authentication failed (gh api user)', 'more'] })))
      .toEqual({ text: '/sdlc-execute stopped: GitHub authentication failed (gh api user)\nmore', exitCode: 1 });
  });

  it('answers null for a record that is missing, from another schema, or malformed', () => {
    expect(executeResultText(null)).toBeNull();
    expect(executeResultText(undefined)).toBeNull();
    expect(executeResultText(record({ schemaVersion: 2 }))).toBeNull();
    expect(executeResultText(record({ status: '0' }))).toBeNull();
    expect(executeResultText(record({ lines: 'MERGED' }))).toBeNull();
    expect(executeResultText(record({ lines: ['ok', 3] }))).toBeNull();
  });

  it('answers a missing record with exit 2 naming the session', () => {
    expect(missingResultText(SESSION)).toEqual({
      text: `No /sdlc-execute result is recorded for session ${SESSION}.`,
      exitCode: 2,
    });
  });

  it('places the result record under the execute results directory, named by the Claude session', () => {
    expect(executeResultPath(SESSION)).toBe(`.nmg-sdlc/execute/results/${SESSION}.json`);
  });
});

describe('@SCN007 shared constants', () => {
  it('maps each stage to its plugin agent', () => {
    expect(STAGE_AGENTS).toEqual({
      start: 'starter',
      implement: 'spec-implementer',
      verify: 'architecture-reviewer',
      deliver: 'deliverer',
    });
  });

  it('lists the worker efforts, permission modes and active statuses', () => {
    expect(WORKER_EFFORTS).toEqual(['low', 'medium', 'high', 'xhigh', 'max']);
    expect(WORKER_PERMISSION_MODES).toEqual(['default', 'acceptEdits', 'auto', 'dontAsk', 'bypassPermissions']);
    expect(ACTIVE_AGENT_STATUSES).toEqual(['pending', 'running', 'waiting']);
  });

  it('treats a supervising session as gone after 60 seconds without a heartbeat', () => {
    expect(HOST_HEARTBEAT_MS).toBe(60_000);
  });
});

describe('@SCN007 createFileHost spawn', () => {
  it('writes the spawn request and its prompt file, then returns the agent id the hooks module answered with', () => {
    const h = harness({ handler: (request) => (request.kind === 'spawn' ? { ok: true, agentId: 'agent-verify-1' } : { ok: true }) });
    expect(h.host.spawn(spawnArgs(h.root))).toEqual({ agentId: 'agent-verify-1' });

    const request = readJson(path.join(h.sessionDir, 'request-1.json'));
    expect(request).toMatchObject({
      schemaVersion: 1, session: SESSION, n: 1, kind: 'spawn', issue: 42, step: 'verify', entry: 'verify',
      agent: 'architecture-reviewer', name: 's42-verify-abcdef12', model: 'opus', effort: 'high',
      permissionMode: 'auto', promptFile: 'request-1.prompt.md', cwd: h.root,
    });
    expect(validateHostRequest(request)).toEqual({ ok: true });
    expect(fs.readFileSync(path.join(h.sessionDir, 'request-1.prompt.md'), 'utf8')).toBe(PROMPT);
    expect(readJson(path.join(h.sessionDir, 'worker.json'))).toEqual({ issue: 42, stage: 'verify', agentId: 'agent-verify-1' });
  });

  it('sends the default effort as null when the stage has none', () => {
    const h = harness({ handler: () => ({ ok: true, agentId: 'agent-1' }) });
    h.host.spawn(spawnArgs(h.root, { effort: undefined }));
    expect(readJson(path.join(h.sessionDir, 'request-1.json'))).toMatchObject({ effort: null });
    h.host.spawn(spawnArgs(h.root, { effort: null, name: 's42-verify-second' }));
    expect(readJson(path.join(h.sessionDir, 'request-2.json'))).toMatchObject({ effort: null, n: 2 });
  });

  it('numbers each request after any already in the session directory', () => {
    // The counter starts from the highest request already in the directory when the host is created.
    const h = harness({
      handler: (request) => (request.kind === 'spawn' ? { ok: true, agentId: 'agent-3' } : { ok: true }),
      seed: (dir) => writeJson(path.join(dir, 'request-2.json'),
        { schemaVersion: 1, session: SESSION, n: 2, kind: 'stop', agentId: 'agent-0' }),
    });
    expect(h.host.spawn(spawnArgs(h.root))).toEqual({ agentId: 'agent-3' });
    expect(readJson(path.join(h.sessionDir, 'request-3.json')).kind).toBe('spawn');
    expect(fs.existsSync(path.join(h.sessionDir, 'request-1.json'))).toBe(false);
  });

  it('throws worker_start_refused with the deny reason and records no running worker when the spawn is denied', () => {
    const h = harness({ handler: () => ({ ok: false, deny: 'nmg-sdlc: the stage model is not allowed for this session' }) });
    expect(() => h.host.spawn(spawnArgs(h.root)))
      .toThrow('worker_start_refused: nmg-sdlc: the stage model is not allowed for this session');
    expect(fs.existsSync(path.join(h.sessionDir, 'worker.json'))).toBe(false);
  });

  it('throws worker_start_refused when an accepted spawn returns no agent id', () => {
    const h = harness({ handler: () => ({ ok: true }) });
    expect(() => h.host.spawn(spawnArgs(h.root))).toThrow('worker_start_refused: no agent id returned');
  });

  it('answers a pre-written response for its request without waiting', () => {
    const h = harness();
    writeJson(path.join(h.sessionDir, 'response-1.json'), { schemaVersion: 1, session: SESSION, n: 1, ok: true, agentId: 'agent-pre' });
    expect(h.host.spawn(spawnArgs(h.root))).toEqual({ agentId: 'agent-pre' });
    expect(h.sleeps).toEqual([]);
  });
});

describe('@SCN007 createFileHost messages to a running subagent', () => {
  it('reports append and send as true when accepted and false when refused', () => {
    const h = harness({ handler: (request) => (request.text === 'accepted'
      ? { ok: true } : { ok: false, deny: 'nmg-sdlc: subagent busy' }) });
    expect(h.host.append({ agentId: 'agent-live', text: 'accepted' })).toBe(true);
    expect(h.host.append({ agentId: 'agent-live', text: 'refused' })).toBe(false);
    expect(h.host.send({ agentId: 'agent-live', text: 'accepted' })).toBe(true);
    expect(h.host.send({ agentId: 'agent-live', text: 'refused' })).toBe(false);
    expect(h.served.map(({ kind, agentId, text }) => ({ kind, agentId, text }))).toEqual([
      { kind: 'append', agentId: 'agent-live', text: 'accepted' },
      { kind: 'append', agentId: 'agent-live', text: 'refused' },
      { kind: 'send', agentId: 'agent-live', text: 'accepted' },
      { kind: 'send', agentId: 'agent-live', text: 'refused' },
    ]);
  });

  it('stops a subagent and reports true when the hooks module confirms the stop', () => {
    const h = harness({ handler: (request) => (request.agentId === 'agent-live'
      ? { ok: true } : { ok: false, deny: 'nmg-sdlc: stop not confirmed for agent-gone' }) });
    expect(h.host.stop('agent-live')).toBe(true);
    expect(h.served).toEqual([expect.objectContaining({ kind: 'stop', agentId: 'agent-live' })]);
  });

  it('throws worker_stop_failed with the deny reason when the stop is not confirmed', () => {
    const h = harness({ handler: () => ({ ok: false, deny: 'nmg-sdlc: stop not confirmed for agent-gone' }) });
    expect(() => h.host.stop('agent-gone')).toThrow('worker_stop_failed: nmg-sdlc: stop not confirmed for agent-gone');
  });

  it('throws worker_stop_failed with a generic reason when a refusal names none', () => {
    const h = harness({ handler: () => ({ ok: false }) });
    expect(() => h.host.stop('agent-gone')).toThrow('worker_stop_failed: stop not confirmed');
  });
});

describe('@SCN007 createFileHost waiting on a subagent', () => {
  it('wait until working returns once the subagent is running, polling in short slices', () => {
    let polls = 0;
    const h = harness({ onSleep: () => {
      polls += 1;
      if (polls === 2) h.writeAgent('agent-1', { status: 'running' });
    } });
    h.writeAgent('agent-1', { status: 'pending' });
    expect(h.host.wait({ agentId: 'agent-1', until: 'working' }))
      .toMatchObject({ timedOut: false, record: { status: 'running' } });
    expect(h.sleeps).toHaveLength(2);
    expect(h.sleeps.every((ms) => ms > 0 && ms <= 250)).toBe(true);
  });

  // Known source defect (#538): a subagent that has already settled never satisfies until: 'working', so the
  // controller's first wait after spawn does not return while the heartbeat stays fresh. The bound below makes the
  // test fail with a clear message instead of hanging.
  it('wait until working returns for a subagent that has already settled', () => {
    const h = harness({ onSleep: (count) => {
      if (count > 50) throw new Error('wait until working did not return for a settled subagent');
    } });
    h.writeAgent('agent-1', { status: 'idle' });
    expect(h.host.wait({ agentId: 'agent-1', until: 'working' })).toMatchObject({ timedOut: false, record: { status: 'idle' } });
    expect(h.sleeps).toHaveLength(0);
  });

  it('wait for a settled subagent treats a failed status as settled, and an absent record as not yet settled', () => {
    let polls = 0;
    const h = harness({ onSleep: () => {
      polls += 1;
      if (polls === 2) h.writeAgent('agent-1', { status: 'running' });
      if (polls === 3) h.writeAgent('agent-1', { status: 'failed' });
    } });
    expect(h.host.wait({ agentId: 'agent-1' })).toMatchObject({ timedOut: false, record: { status: 'failed' } });
    expect(h.sleeps).toHaveLength(3);
  });

  // A settled subagent is not started by a message until its turn does something: `until: 'started'` waits for an
  // active status or for activity recorded after the mark the controller took before its message.
  it('wait until started returns once a settled subagent records activity after the mark', () => {
    let polls = 0;
    const h = harness({ onSleep: () => {
      polls += 1;
      if (polls === 2) h.writeAgent('agent-1', { status: 'idle', lastActivityAt: NOW + 1 });
    } });
    h.writeAgent('agent-1', { status: 'idle', lastActivityAt: NOW });
    expect(h.host.wait({ agentId: 'agent-1', until: 'started', since: NOW, timeoutMs: 60_000 }))
      .toMatchObject({ timedOut: false, record: { status: 'idle', lastActivityAt: NOW + 1 } });
    expect(h.sleeps).toHaveLength(2);
  });

  it('wait until started times out for a settled subagent that does not start within its bound', () => {
    const h = harness();
    h.writeAgent('agent-1', { status: 'idle', lastActivityAt: NOW });
    expect(h.host.wait({ agentId: 'agent-1', until: 'started', since: NOW, timeoutMs: 1000 }))
      .toMatchObject({ timedOut: true, record: { status: 'idle' } });
  });

  it('wait with a timeout returns timedOut once the fake clock has passed the deadline', () => {
    const h = harness();
    h.writeAgent('agent-1', { status: 'running' });
    const response = h.host.wait({ agentId: 'agent-1', timeoutMs: 1000 });
    expect(response).toMatchObject({ timedOut: true, record: { status: 'running' } });
    expect(h.sleeps.reduce((sum, ms) => sum + ms, 0)).toBe(1000);
  });

  it('returns null from activity before the agent record exists and the record once it does', () => {
    const h = harness();
    expect(h.host.activity('agent-1')).toBeNull();
    h.writeAgent('agent-1', { status: 'running', toolCalls: [] });
    expect(h.host.activity('agent-1')).toMatchObject({ agentId: 'agent-1', status: 'running' });
  });
});

describe('@SCN007 createFileHost supervising session heartbeat', () => {
  it('reports the session alive while its heartbeat is at most 60 seconds old', () => {
    const h = harness();
    expect(h.host.hostAlive()).toBe(true);
    h.writeHeartbeat(NOW - HOST_HEARTBEAT_MS);
    expect(h.host.hostAlive()).toBe(true);
  });

  it('throws supervising_session_lost on a request when the heartbeat is older than 60 seconds', () => {
    const h = harness({ handler: () => ({ ok: true, agentId: 'agent-1' }) });
    h.writeHeartbeat(NOW - HOST_HEARTBEAT_MS - 1);
    expect(h.host.hostAlive()).toBe(false);
    let error;
    try {
      h.host.spawn(spawnArgs(h.root));
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(Error);
    expect(error.reasonCode).toBe('supervising_session_lost');
    expect(error.message).toBe('supervising_session_lost');
    expect(h.sleeps).toEqual([]);
    expect(fs.existsSync(path.join(h.sessionDir, 'worker.json'))).toBe(false);
  });

  it('throws supervising_session_lost while waiting when the heartbeat file is missing', () => {
    const h = harness();
    fs.rmSync(path.join(h.sessionDir, 'host.json'));
    expect(() => h.host.wait({ agentId: 'agent-1', until: 'working' })).toThrow('supervising_session_lost');
  });

  it('waits for the first heartbeat on a request made before the bridge has started', () => {
    const h = harness({ handler: () => ({ ok: true, agentId: 'agent-first' }) });
    // No heartbeat yet: the bridge answers the request after the controller has started waiting on it.
    fs.rmSync(path.join(h.sessionDir, 'host.json'));
    expect(h.host.spawn(spawnArgs(h.root))).toEqual({ agentId: 'agent-first' });
    expect(h.sleeps.length).toBeGreaterThan(0);
  });

  it('throws supervising_session_lost when no first heartbeat appears within one heartbeat window', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'execute-host-'));
    roots.push(root);
    const sessionDir = path.join(root, SESSION);
    fs.mkdirSync(sessionDir);
    // No bridge: nothing answers the request and no heartbeat is ever written.
    const clock = { now: NOW };
    const host = createFileHost({ sessionDir, now: () => clock.now, sleep: (ms) => { clock.now += ms; } });
    expect(() => host.spawn(spawnArgs(root))).toThrow('supervising_session_lost');
    expect(clock.now - NOW).toBeGreaterThan(HOST_HEARTBEAT_MS);
    expect(fs.existsSync(path.join(sessionDir, 'worker.json'))).toBe(false);
  });

  it('still answers a request when the heartbeat is exactly 60 seconds old', () => {
    const h = harness({ handler: () => ({ ok: true, agentId: 'agent-edge' }) });
    h.writeHeartbeat(h.clock.now - HOST_HEARTBEAT_MS);
    expect(h.host.spawn(spawnArgs(h.root))).toEqual({ agentId: 'agent-edge' });
  });
});

describe('@SCN007 createFileHost tolerates a heartbeat read mid-write', () => {
  // What a reader can see while the hooks module rewrites host.json in place: nothing yet, or the first bytes.
  const TORN = ['', '{\n  "schemaVersion": 1,\n  "claudeSessionId": "0000'];
  const hostPath = (h) => path.join(h.sessionDir, 'host.json');

  it.each(TORN)('keeps waiting on a worker when host.json reads %j between two fresh heartbeats', (torn) => {
    const h = harness({
      onSleep: (count, clock) => {
        if (count === 2) fs.writeFileSync(hostPath(h), torn);
        if (count === 12) h.writeHeartbeat(clock.now);
        if (count === 16) h.writeAgent('agent-1', { status: 'idle' });
      },
    });
    h.writeAgent('agent-1', { status: 'running' });
    expect(h.host.hostAlive()).toBe(true);
    expect(h.host.wait({ agentId: 'agent-1' })).toMatchObject({ timedOut: false, record: { status: 'idle' } });
    expect(h.host.hostAlive()).toBe(true);
  });

  it.each(TORN)('still answers a request when host.json reads %j after a fresh heartbeat', (torn) => {
    const h = harness({ handler: () => ({ ok: true, agentId: 'agent-torn' }) });
    expect(h.host.hostAlive()).toBe(true);
    fs.writeFileSync(hostPath(h), torn);
    expect(h.host.spawn(spawnArgs(h.root))).toEqual({ agentId: 'agent-torn' });
  });

  it('throws supervising_session_lost once the last heartbeat that parsed is older than the window', () => {
    const h = harness();
    h.writeAgent('agent-1', { status: 'running' });
    expect(h.host.hostAlive()).toBe(true);
    fs.writeFileSync(hostPath(h), '');
    expect(() => h.host.wait({ agentId: 'agent-1' })).toThrow('supervising_session_lost');
    expect(h.clock.now - NOW).toBeGreaterThan(HOST_HEARTBEAT_MS);
    expect(h.clock.now - NOW).toBeLessThan(HOST_HEARTBEAT_MS + 5_000);
  });

  it('throws supervising_session_lost when a parsed heartbeat is stale, whatever was read before it', () => {
    const h = harness();
    h.writeAgent('agent-1', { status: 'running' });
    expect(h.host.hostAlive()).toBe(true);
    h.writeHeartbeat(NOW - HOST_HEARTBEAT_MS - 1);
    expect(() => h.host.wait({ agentId: 'agent-1' })).toThrow('supervising_session_lost');
    expect(h.sleeps).toEqual([]);
  });

  it('treats an unparseable host.json as no heartbeat yet for a request made before the bridge has started', () => {
    const h = harness({ handler: () => ({ ok: true, agentId: 'agent-first' }) });
    fs.writeFileSync(hostPath(h), '');
    expect(h.host.spawn(spawnArgs(h.root))).toEqual({ agentId: 'agent-first' });
  });

  it('reads an agent record again when it is read mid-write', () => {
    const h = harness({
      onSleep: (count) => { if (count === 1) h.writeAgent('agent-1', { status: 'idle' }); },
    });
    fs.writeFileSync(path.join(h.sessionDir, 'agent-agent-1.json'), '{\n  "schemaVersion": 1,');
    expect(h.host.activity('agent-1')).toMatchObject({ status: 'idle' });
    expect(h.sleeps).toHaveLength(1);
  });
});

describe('@SCN007 createFileHost finish', () => {
  it('removes the running-worker marker once its turn has been observed, and tolerates a repeat', () => {
    const h = harness({ handler: () => ({ ok: true, agentId: 'agent-1' }) });
    h.host.spawn(spawnArgs(h.root));
    expect(fs.existsSync(path.join(h.sessionDir, 'worker.json'))).toBe(true);
    h.host.finish();
    expect(fs.existsSync(path.join(h.sessionDir, 'worker.json'))).toBe(false);
    expect(() => h.host.finish()).not.toThrow();
  });
});

// #550: a settled worker behind its waiting marker already counts as "working", so the controller waits for its
// next turn instead. These drive the real file host and the controller's wait with an injected clock and sleep.
describe('@SCN007 controller wait on a settled worker behind its waiting marker (#550)', () => {
  const POLL_MS = 250;
  const RESUME_MS = 60_000;
  const handoffFile = (h) => path.join(h.root, '.nmg-sdlc/handoffs/42-verify.json');
  const passed = { schemaVersion: 1, issue: 42, step: 'verify', status: 'passed', intervention: false,
    summary: 'verified', artifacts: [], next: 'deliver', reasonCode: null };
  // A worker that settled idle with a marker and no handoff. `onSleep` scripts what happens as time passes; the
  // heartbeat stays fresh, and the wait is cut off if it ever polls without the clock moving.
  function waiting({ onSleep = () => {} } = {}) {
    let waits = 0;
    const h = harness({ onSleep: (count, clock) => {
      h.writeHeartbeat(clock.now);
      onSleep(count, clock, h);
    } });
    fs.mkdirSync(path.dirname(handoffFile(h)), { recursive: true });
    fs.writeFileSync(`${handoffFile(h)}.waiting`, 'sdlc-verify-steering.mjs\n');
    h.writeAgent('agent-1', { status: 'idle' });
    const waitFor = (args) => {
      waits += 1;
      if (waits > 200) throw new Error('controller polled the settled worker without blocking');
      return h.host.wait({ agentId: 'agent-1', ...args });
    };
    const run = () => ({ status: 1, stdout: '', stderr: '' });
    const observe = () => awaitWorkerHandoff({ host: h.host, agentId: 'agent-1', cwd: h.root, issue: 42,
      step: 'verify', prior: null, run, waitFor });
    return { h, observe, waits: () => waits };
  }
  const resume = (h, clock) => {
    fs.writeFileSync(handoffFile(h), JSON.stringify(passed));
    h.writeAgent('agent-1', { status: 'idle', lastActivityAt: clock.now });
  };

  it('sleeps between every poll of an unchanged settled worker, bounded by the resume bound (AC1)', () => {
    const elapsedAt = 3 * RESUME_MS;
    const { h, observe, waits } = waiting({ onSleep: (_count, clock, harnessed) => {
      if (clock.now - NOW >= elapsedAt && !fs.existsSync(handoffFile(harnessed))) resume(harnessed, clock);
    } });
    expect(observe()).toMatchObject({ handoff: passed, state: 'idle' });
    // Every poll before the worker resumed was followed by a sleep of the host poll interval.
    expect(h.sleeps.length).toBeGreaterThanOrEqual(elapsedAt / POLL_MS);
    expect(h.sleeps.length).toBeLessThanOrEqual(elapsedAt / POLL_MS + 5);
    expect(h.sleeps.every((ms) => ms === POLL_MS)).toBe(true);
    // One bounded wait per resume bound, plus the opening waits and the final one.
    expect(waits()).toBeLessThanOrEqual(elapsedAt / RESUME_MS + 4);
  });

  it('observes the next turn and its fresh handoff within one host poll (AC2)', () => {
    let resumedAt = null;
    const { h, observe } = waiting({ onSleep: (count, clock, harnessed) => {
      if (count === 7) { resumedAt = clock.now; resume(harnessed, clock); }
    } });
    expect(observe()).toMatchObject({ handoff: passed });
    expect(h.clock.now - resumedAt).toBeLessThanOrEqual(POLL_MS);
    expect(h.sleeps).toHaveLength(7);
  });

  it('ends the wait when the marker is removed without a new turn (AC4)', () => {
    const { h, observe } = waiting({ onSleep: (count, _clock, harnessed) => {
      if (count === 3) fs.rmSync(`${handoffFile(harnessed)}.waiting`);
    } });
    // A settled worker without a marker is reminded once; the fake hooks module refuses nothing, and the worker
    // never starts, so the controller reports the settled turn without a handoff.
    expect(observe()).toMatchObject({ handoff: null, state: 'idle' });
    expect(h.sleeps.length).toBeGreaterThanOrEqual(3);
    expect(h.served.filter((request) => request.kind === 'append')).toHaveLength(1);
  });

  it.each(['failed', 'killed'])('ends the wait at the next poll when the worker becomes %s without new activity (#556 AC5)', (status) => {
    const { h, observe } = waiting({ onSleep: (count, _clock, harnessed) => {
      // The activity time stays where it was when the worker settled.
      if (count === 3) harnessed.writeAgent('agent-1', { status, lastActivityAt: NOW });
    } });
    expect(observe()).toMatchObject({ handoff: null, state: status });
    // Noticed at the poll after the stop, not when the 60-second resume bound elapses.
    expect(h.sleeps).toHaveLength(3);
    expect(h.served.filter((request) => request.kind === 'append')).toHaveLength(0);
  });

  it('still returns at once from wait until working for a settled worker (AC4)', () => {
    const h = harness();
    h.writeAgent('agent-1', { status: 'idle' });
    expect(h.host.wait({ agentId: 'agent-1', until: 'working', timeoutMs: RESUME_MS })).toMatchObject({ timedOut: false });
    expect(h.sleeps).toEqual([]);
  });

  it('ends a started wait as soon as its change probe reports a change', () => {
    let polls = 0;
    const h = harness();
    h.writeAgent('agent-1', { status: 'idle' });
    expect(h.host.wait({ agentId: 'agent-1', until: 'started', since: NOW, timeoutMs: RESUME_MS,
      changed: () => { polls += 1; return polls === 4; } })).toMatchObject({ timedOut: false });
    expect(h.sleeps).toHaveLength(3);
  });
});

// The status line of a running stage (#686): the elapsed format, the entry text joined per snapshot, and the delivery
// snapshot the bridge builds from its running stages, in-flight records and merge queue.
describe('@SCN001 #686 formatElapsed', () => {
  it('formats whole seconds, then minutes with two-digit seconds, then hours with two-digit minutes (#686)', () => {
    expect([42_000, 252_000, 3_780_000, 65_000].map(formatElapsed)).toEqual(['42s', '4m 12s', '1h 03m', '1m 05s']);
    expect([0, 999, 60_000, 3_600_000, 7_200_000].map(formatElapsed)).toEqual(['0s', '0s', '1m 00s', '1h 00m', '2h 00m']);
  });

  it('reads a negative or non-finite elapsed time as zero seconds (#686)', () => {
    expect([-5_000, Number.NaN, undefined].map(formatElapsed)).toEqual(['0s', '0s', '0s']);
  });
});

describe('@SCN002 #686 deliveryStatusText', () => {
  it('joins each running stage with its queue position in snapshot order (#686)', () => {
    const snapshot = [
      { issue: 686, stage: 'implement', queuePosition: null, startedAt: null, stageStartedAt: 0, controller: 'supervised' },
      { issue: 688, stage: 'deliver', queuePosition: 2, startedAt: null, stageStartedAt: 20_000, controller: 'supervised' },
    ];
    expect(deliveryStatusText(snapshot, 30_000)).toBe('nmg-sdlc #686 implement · 30s | nmg-sdlc #688 deliver · 10s · queue 2');
  });

  it('leaves out entries with no running stage or no stage name, and reads an empty snapshot as no text (#686)', () => {
    const idle = [
      { issue: 690, stage: 'verify', queuePosition: 1, startedAt: null, stageStartedAt: null, controller: 'unsupervised' },
      { issue: 691, stage: '  ', queuePosition: null, startedAt: null, stageStartedAt: 5, controller: 'unsupervised' },
      { issue: 692, stage: null, queuePosition: null, startedAt: null, stageStartedAt: 5, controller: 'unsupervised' },
    ];
    expect(deliveryStatusText(idle, 1_000)).toBeUndefined();
    expect(deliveryStatusText(null, 1_000)).toBeUndefined();
    expect(deliveryStatusText([null, { issue: 686, stage: 'verify', stageStartedAt: 0 }], 1_000)).toBe('nmg-sdlc #686 verify · 1s');
  });
});

describe('@SCN006 #686 deliverySnapshot', () => {
  it('reports each in-flight issue with its queue position, running stage and controller in ascending order (#686)', () => {
    const snapshot = deliverySnapshot({
      inFlight: [
        { schemaVersion: 1, issue: 690, stage: 'implement', session: 'other', startedAt: 600 },
        { schemaVersion: 1, issue: 686, stage: 'verify', session: 'S', startedAt: 500 },
      ],
      queue: { schemaVersion: 1, entries: [{ issue: 690 }, { issue: 686 }] },
      running: [{ issue: 686, step: 'verify', startedAt: 1_000 }],
      session: 'S',
    });
    expect(snapshot).toEqual([
      { issue: 686, stage: 'verify', queuePosition: 2, startedAt: 500, stageStartedAt: 1_000, controller: 'supervised', updatedAt: null, controllerAlive: null },
      { issue: 690, stage: 'implement', queuePosition: 1, startedAt: 600, stageStartedAt: null, controller: 'unsupervised', updatedAt: null, controllerAlive: null },
    ]);
  });

  it('builds an empty snapshot from absent input and skips invalid records and stages (#686)', () => {
    expect(deliverySnapshot()).toEqual([]);
    expect(deliverySnapshot(null)).toEqual([]);
    expect(deliverySnapshot({ inFlight: 'not a list', queue: 5, running: [null, { issue: 0, step: 'verify', startedAt: 1 }] })).toEqual([]);
    const snapshot = deliverySnapshot({
      inFlight: [null, { schemaVersion: 2, issue: 687, stage: 'verify' }, { schemaVersion: 1, issue: 'x' }, { schemaVersion: 1, issue: 0 }],
      queue: { schemaVersion: 2, entries: [{ issue: 687 }] },
      running: [],
      session: 'S',
    });
    expect(snapshot).toEqual([]);
  });

  it('reads the stage from the worker, else the record, else null, and reads a non-integer start as null (#686)', () => {
    const snapshot = deliverySnapshot({
      inFlight: [
        { schemaVersion: 1, issue: 701, stage: 'verify', startedAt: 'soon' },
        { schemaVersion: 1, issue: 702, stage: '' },
      ],
      queue: { schemaVersion: 1, entries: [null, { issue: 702 }] },
      running: [{ issue: 701, step: 'implement', startedAt: 9 }, { issue: 703, step: 'deliver', startedAt: 4 }],
      session: null,
    });
    expect(snapshot).toEqual([
      { issue: 701, stage: 'implement', queuePosition: null, startedAt: null, stageStartedAt: 9, controller: 'supervised', updatedAt: null, controllerAlive: null },
      { issue: 702, stage: null, queuePosition: 2, startedAt: null, stageStartedAt: null, controller: 'unsupervised', updatedAt: null, controllerAlive: null },
      { issue: 703, stage: 'deliver', queuePosition: null, startedAt: null, stageStartedAt: 4, controller: 'supervised', updatedAt: null, controllerAlive: null },
    ]);
  });

  it('keeps the latest start for an issue with several running stages, and supervises by the record session (#686)', () => {
    const snapshot = deliverySnapshot({
      inFlight: [{ schemaVersion: 1, issue: 710, stage: 'verify', session: 'S', startedAt: 3 }],
      running: [
        { issue: 710, step: 'implement', startedAt: 50 },
        { issue: 710, step: 'verify', startedAt: 20 },
        { issue: 710, step: 'deliver', startedAt: 90 },
      ],
      session: 'S',
    });
    expect(snapshot).toEqual([
      { issue: 710, stage: 'deliver', queuePosition: null, startedAt: 3, stageStartedAt: 90, controller: 'supervised', updatedAt: null, controllerAlive: null },
    ]);
    expect(deliverySnapshot({ inFlight: [{ schemaVersion: 1, issue: 711, session: 'S' }], session: '' })[0].controller)
      .toBe('unsupervised');
  });
});
