// Pure protocol for /sdlc-execute stage subagents, shared by the Node controller (scripts/sdlc-execute-host.mjs)
// and the hooks module (hooks/register.ts). Node-free: no imports, so Claude Code's plugin environment can load it.

import { isValidStageModel } from './stage-models.mjs';

/** Stage name → the plugin agent file (agents/<name>.md) whose body is that stage subagent's system prompt. */
export const STAGE_AGENTS = Object.freeze({
  start: 'starter',
  implement: 'spec-implementer',
  verify: 'architecture-reviewer',
  deliver: 'deliverer',
});
const STAGE_ENTRIES = Object.freeze(['start', 'implement', 'verify', 'deliver', 'repair']);
const AGENT_NAMES = Object.freeze(Object.values(STAGE_AGENTS));
export const WORKER_EFFORTS = Object.freeze(['low', 'medium', 'high', 'xhigh', 'max']);
export const WORKER_PERMISSION_MODES = Object.freeze(['default', 'acceptEdits', 'auto', 'dontAsk', 'bypassPermissions']);
export const REQUEST_KINDS = Object.freeze(['spawn', 'append', 'send', 'stop']);
/** A supervising session whose heartbeat is older than this is gone. */
export const HOST_HEARTBEAT_MS = 60_000;

/** Whether a supervising session's heartbeat record (`host.json`) was written within the heartbeat window. */
export function heartbeatFresh(record, now) {
  return Number.isSafeInteger(record?.at) && now() - record.at <= HOST_HEARTBEAT_MS;
}
// The hooks module rewrites its files (`host.json`, `agent-<id>.json`) in place, so a read can land mid-write and
// see an empty or partial file.
const REWRITE_REREADS = 4;
const REWRITE_REREAD_MS = 25;

/**
 * Reads a JSON record that its writer rewrites in place. `readText` returns the file's text, or null when it is
 * absent. Text that does not parse to an object was probably read mid-write, so it is read again a few times,
 * `sleep` apart; null when the file is absent or still unparseable.
 */
export function readRewrittenJson(readText, sleep) {
  for (let attempt = 0; ; attempt += 1) {
    const text = readText();
    if (typeof text !== 'string') return null;
    try {
      const record = JSON.parse(text);
      if (record !== null && typeof record === 'object') return record;
    } catch {
      // Read mid-write: read again.
    }
    if (attempt >= REWRITE_REREADS) return null;
    sleep(REWRITE_REREAD_MS);
  }
}

/**
 * A long-lived reader's view of one session's heartbeat. It keeps the last record that parsed, so a read that
 * finds the file absent or unparseable changes nothing: the session is alive while the last parsed heartbeat is
 * within the window, and gone once that heartbeat is older, whether a newer one could be read or not.
 * `alive()` reads and answers; `known()` is whether any record has parsed yet.
 */
export function heartbeatMonitor(readText, now, sleep) {
  let last = null;
  return {
    alive() {
      last = readRewrittenJson(readText, sleep) ?? last;
      return heartbeatFresh(last, now);
    },
    known: () => last !== null,
  };
}
/** Agent statuses that mean the subagent is still doing work. */
export const ACTIVE_AGENT_STATUSES = Object.freeze(['pending', 'running', 'waiting']);
/** Agent statuses that mean the subagent's turn has ended. */
export const SETTLED_AGENT_STATUSES = Object.freeze(['idle', 'completed', 'failed', 'killed']);
const RECENT_TOOL_CALLS = 10;
const LATEST_TEXT_CHARS = 2000;
const SUMMARY_CHARS = 200;
const SESSION_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const STOP_DENIAL = 'nmg-sdlc: this /sdlc-execute stage worker was stopped';

const isPositiveInteger = (value) => Number.isSafeInteger(value) && value > 0;
const nonEmpty = (value) => typeof value === 'string' && value.trim().length > 0;

/** `{ ok: true }`, or `{ ok: false, deny }` naming the first field the request breaks. */
export function validateHostRequest(request) {
  const deny = (reason) => ({ ok: false, deny: `nmg-sdlc: invalid host request: ${reason}` });
  if (!request || typeof request !== 'object' || Array.isArray(request)) return deny('not an object');
  if (request.schemaVersion !== 1) return deny('schemaVersion must be 1');
  if (!SESSION_RE.test(String(request.session ?? ''))) return deny('session must be a UUID');
  if (!isPositiveInteger(request.n)) return deny('n must be a positive integer');
  if (!REQUEST_KINDS.includes(request.kind)) return deny(`unknown kind ${JSON.stringify(request.kind)}`);
  if (request.kind === 'spawn') {
    if (!isPositiveInteger(request.issue)) return deny('issue must be a positive integer');
    if (!STAGE_ENTRIES.includes(request.entry)) return deny(`unknown entry ${JSON.stringify(request.entry)}`);
    if (!AGENT_NAMES.includes(request.agent)) return deny(`unknown agent ${JSON.stringify(request.agent)}`);
    if (!nonEmpty(request.name)) return deny('name must be a non-empty string');
    if (!isValidStageModel(request.model)) return deny(`invalid model ${JSON.stringify(request.model)}`);
    if (request.effort !== null && !WORKER_EFFORTS.includes(request.effort)) {
      return deny(`effort must be one of ${WORKER_EFFORTS.join(', ')} or null`);
    }
    if (!WORKER_PERMISSION_MODES.includes(request.permissionMode)) {
      return deny(`permission mode must be one of ${WORKER_PERMISSION_MODES.join(', ')}`);
    }
    if (!nonEmpty(request.promptFile)) return deny('promptFile must name the instructions file');
    if (!nonEmpty(request.cwd)) return deny('cwd must be a non-empty string');
    return { ok: true };
  }
  if (!nonEmpty(request.agentId)) return deny('agentId must be a non-empty string');
  if (request.kind === 'append' || request.kind === 'send') {
    if (!nonEmpty(request.text)) return deny(`${request.kind} text must be non-empty`);
  }
  return { ok: true };
}

/** The response the hooks module writes for request `n`. */
export function hostResponse(request, fields) {
  return { schemaVersion: 1, session: request.session, n: request.n, ...fields };
}

/** The denial text a refused stop or spawn returns to the controller. */
export function stoppedWorkerDenial() {
  return STOP_DENIAL;
}

/** A tool call's one-line summary: the Bash command, a file path, or the tool name; at most 200 characters. */
export function summarizeToolCall(tool, input = {}) {
  const name = typeof tool === 'string' && tool ? tool : 'tool';
  const detail = name === 'Bash' ? input?.command : (input?.file_path ?? input?.path);
  const text = typeof detail === 'string' && detail.length > 0 ? detail : name;
  return text.slice(0, SUMMARY_CHARS);
}

/** A new agent record for a subagent the hooks module started. */
export function emptyAgentRecord(agentId, at) {
  return {
    schemaVersion: 1,
    agentId,
    status: 'pending',
    toolCalls: [],
    latestText: '',
    lastActivityAt: at,
    turns: [],
    stopped: false,
    updatedAt: at,
  };
}

/** The record with one more tool call (the newest ten kept) and its activity time. */
export function recordToolCall(record, { tool, input, at }) {
  const call = { tool: typeof tool === 'string' ? tool : 'tool', summary: summarizeToolCall(tool, input), at };
  const toolCalls = [...(record.toolCalls ?? []), call].slice(-RECENT_TOOL_CALLS);
  return { ...record, toolCalls, lastActivityAt: at, updatedAt: at };
}

/** The record after a turn ended: its reason and status, and the activity time. */
export function recordTurnEnd(record, { reason, status, at }) {
  const turns = [...(record.turns ?? []), { reason: typeof reason === 'string' ? reason : 'unknown', at }].slice(-RECENT_TOOL_CALLS);
  return { ...record, status: typeof status === 'string' ? status : record.status, turns, lastActivityAt: at, updatedAt: at };
}

/** The record with a backgrounded Bash command added: its task id, a command summary and its start time. */
export function recordBackgroundStart(record, { taskId, command, at }) {
  const entry = { taskId: String(taskId ?? ''), command: summarizeToolCall('Bash', { command }), startedAt: at };
  return { ...record, background: [...(Array.isArray(record.background) ? record.background : []), entry], updatedAt: at };
}

/** The record with its backgrounded commands dropped, once the worker has settled and started a new turn. */
export function clearBackground(record, at) {
  return { ...record, background: [], updatedAt: at };
}

/** The record with only the backgrounded commands the host still reports in flight: given a stop event's
 * `background_tasks` array, every entry whose task id is not listed is dropped and `updatedAt` set to `at`. An entry
 * started at or after `since`, when given, is kept, because the list was taken before it started. A missing list, or
 * one that drops nothing, leaves the record unchanged. */
export function reconcileBackground(record, inFlight, at, since) {
  if (!Array.isArray(inFlight) || !Array.isArray(record.background)) return record;
  const ids = new Set(inFlight.map((task) => task?.id));
  const background = record.background.filter((entry) => ids.has(entry.taskId)
    || (Number.isFinite(since) && Number.isFinite(entry.startedAt) && entry.startedAt >= since));
  return background.length === record.background.length ? record : { ...record, background, updatedAt: at };
}

/** The task id of a Bash call that the timeout or `run_in_background` moved to the background, or null. */
export function backgroundTaskOf(tool, result) {
  const taskId = result?.backgroundTaskId;
  return tool === 'Bash' && typeof taskId === 'string' && taskId.length > 0 ? taskId : null;
}

/** The record as one of the worker's model steps starts: running, and a settled worker's next turn ends the
 * background commands it was tracking. */
export function recordStepStart(record, at) {
  const kept = SETTLED_AGENT_STATUSES.includes(record.status) ? clearBackground(record, at) : record;
  return { ...kept, status: 'running', lastActivityAt: at, updatedAt: at };
}

/** The activity object a check-in report carries: the status, recent tool calls, latest text, seconds since activity,
 * and the oldest running background command with its elapsed seconds (or null). */
export function activityRecord(record, now) {
  const seconds = Math.max(0, Math.round((now - (record?.lastActivityAt ?? now)) / 1000));
  const oldest = Array.isArray(record?.background) ? record.background[0] : undefined;
  return {
    status: record?.status ?? 'unknown',
    toolCalls: (record?.toolCalls ?? []).slice(-RECENT_TOOL_CALLS),
    latestText: String(record?.latestText ?? '').slice(0, LATEST_TEXT_CHARS),
    lastActivitySecondsAgo: seconds,
    background: oldest ? {
      command: oldest.command,
      elapsedSeconds: Math.max(0, Math.round((now - (oldest.startedAt ?? now)) / 1000)),
    } : null,
  };
}

/** The prompt that tells the supervising session to fetch and answer a waiting report. */
export function checkInNotice({ session, seq, pluginRoot }) {
  return `nmg-sdlc /sdlc-execute report ${seq} is waiting. Run: node "${pluginRoot}/scripts/sdlc-execute.mjs" wait --session ${session} --after ${seq - 1}`;
}

/** The reason that blocks a headless run's main-loop stop: it names the holding `wait` that returns only on the next
 * report, the terminal result, supervisor loss, or the bounded wait deadline. */
export function headlessHoldNotice({ session, after, pluginRoot }) {
  return `nmg-sdlc /sdlc-execute is still running in this headless session, so it must not end yet. Run: node "${pluginRoot}/scripts/sdlc-execute.mjs" wait --session ${session} --after ${after} --hold`;
}

/** The hold notice for a headless run's main-loop stop, or null when the stop may proceed: a TUI run, no supervised
 * session, a recorded result (`result.json` among the session directory's `names`), or a daemon that is gone. The
 * notice's `--after` is the highest decided report sequence. */
export function headlessHold({ headless, session, names, daemonAlive, pluginRoot }) {
  if (!headless || !session || !daemonAlive || !Array.isArray(names) || names.includes('result.json')) return null;
  const decided = names.map((name) => Number(/^decision-([1-9]\d*)\.json$/.exec(name)?.[1])).filter(Number.isSafeInteger);
  return headlessHoldNotice({ session, after: Math.max(0, ...decided), pluginRoot });
}

/** Removes the leading YAML frontmatter from an agent file, leaving the system prompt body. */
export function agentBody(text) {
  const source = String(text ?? '');
  const match = /^---\r?\n[\s\S]*?\r?\n---\r?\n?/.exec(source);
  return (match ? source.slice(match[0].length) : source).replace(/^\r?\n/, '');
}

/** The `/sdlc-execute --result` answer: the recorded lines and exit status, or null when no record exists. */
export function executeResultText(record) {
  if (!record || record.schemaVersion !== 1 || !Number.isInteger(record.status)
    || !Array.isArray(record.lines) || !record.lines.every((line) => typeof line === 'string')) return null;
  return { text: record.lines.join('\n'), exitCode: record.status };
}

/** Repo-relative result record path for a Claude session. */
export function executeResultPath(claudeSessionId) {
  return `.nmg-sdlc/execute/results/${claudeSessionId}.json`;
}

/** The answer when no result record exists for a Claude session. */
export function missingResultText(claudeSessionId) {
  return { text: `No /sdlc-execute result is recorded for session ${claudeSessionId}.`, exitCode: 2 };
}

/** The notice that closes a supervised run's outcome (#678), or null for a malformed status or lines. A zero status
 * names the issues whose `#N: MERGED and CLOSED` lines it recorded, in line order and without repeats; without such a
 * line it reads `/sdlc-execute finished`, with the first non-empty line when one exists. A non-zero status reads
 * `/sdlc-execute stopped: <detail>`, where the detail is the first non-empty line without its stop prefix. */
export function executeOutcomeNotice(outcome) {
  const { status, lines } = outcome ?? {};
  if (!Number.isInteger(status) || !Array.isArray(lines) || !lines.every((line) => typeof line === 'string')) return null;
  const rows = lines.map((line) => line.trim()).filter((line) => line.length > 0);
  if (status === 0) {
    const issues = [...new Set(rows.map((row) => /^#(\d+): MERGED and CLOSED$/.exec(row)?.[1])
      .filter((issue) => issue !== undefined))];
    if (issues.length > 0) return `${issues.map((issue) => `#${issue}`).join(', ')} merged and closed`;
    return rows.length > 0 ? `/sdlc-execute finished: ${rows[0]}` : '/sdlc-execute finished';
  }
  const detail = rows.map((row) => row.replace(/^\/sdlc-execute stopped:\s*/, ''))
    .find((row) => row.length > 0) ?? 'controller_failed';
  return `/sdlc-execute stopped: ${detail}`;
}

/** An elapsed time for the status line (#686): whole seconds below a minute (`42s`), minutes and two-digit seconds
 * below an hour (`4m 12s`), then hours and two-digit minutes (`1h 03m`). */
export function formatElapsed(ms) {
  const seconds = Number.isFinite(ms) ? Math.max(0, Math.floor(ms / 1000)) : 0;
  if (seconds < 60) return `${seconds}s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, '0')}s`;
  return `${Math.floor(seconds / 3600)}h ${String(Math.floor((seconds % 3600) / 60)).padStart(2, '0')}m`;
}

/** The delivery snapshot (#686): one entry per issue that appears in a valid in-flight record (`schemaVersion: 1`, a
 * positive safe-integer `issue`) or among the running stage workers, in ascending issue order. `inFlight` is the parsed
 * in-flight records, `queue` the parsed merge queue (or null), `running` the `{ issue, step, startedAt }` of this
 * bridge's running stage workers (the latest start wins per issue), and `session` the live bridge's session. Invalid
 * input yields fewer entries, never a throw. */
export function deliverySnapshot(input) {
  const { inFlight, queue, running, session } = input ?? {};
  const records = new Map();
  for (const record of Array.isArray(inFlight) ? inFlight : []) {
    if (record?.schemaVersion === 1 && isPositiveInteger(record.issue)) records.set(record.issue, record);
  }
  const workers = new Map();
  for (const worker of Array.isArray(running) ? running : []) {
    if (!isPositiveInteger(worker?.issue)) continue;
    const previous = workers.get(worker.issue);
    if (previous === undefined || worker.startedAt > previous.startedAt) workers.set(worker.issue, worker);
  }
  const entries = queue?.schemaVersion === 1 && Array.isArray(queue.entries) ? queue.entries : [];
  const issues = [...new Set([...records.keys(), ...workers.keys()])].sort((left, right) => left - right);
  return issues.map((issue) => {
    const record = records.get(issue);
    const worker = workers.get(issue);
    const index = entries.findIndex((entry) => entry?.issue === issue);
    const supervised = worker !== undefined || (nonEmpty(session) && record?.session === session);
    return {
      issue,
      stage: nonEmpty(worker?.step) ? worker.step : nonEmpty(record?.stage) ? record.stage : null,
      queuePosition: index >= 0 ? index + 1 : null,
      startedAt: Number.isSafeInteger(record?.startedAt) ? record.startedAt : null,
      stageStartedAt: Number.isSafeInteger(worker?.startedAt) ? worker.startedAt : null,
      controller: supervised ? 'supervised' : 'unsupervised',
      // The record's last update and its controller's liveness, for the delivery board (#687); the status line reads neither.
      updatedAt: Number.isSafeInteger(record?.updatedAt) ? record.updatedAt : null,
      controllerAlive: typeof record?.alive === 'boolean' ? record.alive : null,
    };
  });
}

/** The status line for a delivery snapshot at `now` (#686): one `nmg-sdlc #N <stage> · <elapsed>` per entry with a
 * running stage, plus ` · queue <P>` at a merge-queue position, joined with ` | `; undefined when no entry has one. */
export function deliveryStatusText(snapshot, now) {
  const parts = (Array.isArray(snapshot) ? snapshot : [])
    .filter((entry) => Number.isSafeInteger(entry?.stageStartedAt) && nonEmpty(entry.stage))
    .map((entry) => `nmg-sdlc #${entry.issue} ${entry.stage} · ${formatElapsed(now - entry.stageStartedAt)}`
      + (Number.isSafeInteger(entry.queuePosition) ? ` · queue ${entry.queuePosition}` : ''));
  return parts.length > 0 ? parts.join(' | ') : undefined;
}

/** The delivery board's rows at `now` (#687), from `board` = `{ issues, leftoverWorktrees }`: each issue is a delivery
 * snapshot entry with `heavySlots: [{ slot, label }]` and optional `heavyWaits: [{ position, label, waitingMs }]`, each
 * leftover worktree a `{ path, branch }`. One row per issue in snapshot order (`#N <stage> · <queue> · updated <elapsed>
 * ago · controller <running|not running>`, then a ` · heavy slot <S> (<label>)` for each holder and a ` · waiting for
 * heavy job <P> (<label>, <elapsed>)` for each waiter), then one `Leftover worktree: <path> (<branch>)` row per worktree in
 * input order; `No in-flight delivery.` when both are empty. Invalid input yields fewer rows, never a throw. */
export function boardLines(board, now) {
  const issues = Array.isArray(board?.issues) ? board.issues.filter((entry) => isPositiveInteger(entry?.issue)) : [];
  const worktrees = Array.isArray(board?.leftoverWorktrees)
    ? board.leftoverWorktrees.filter((worktree) => nonEmpty(worktree?.path))
    : [];
  const rows = [
    ...issues.map((entry) => {
      const stage = nonEmpty(entry.stage) ? entry.stage : 'unknown';
      const queue = isPositiveInteger(entry.queuePosition) ? `queue ${entry.queuePosition}` : 'not queued';
      const elapsed = Number.isSafeInteger(entry.updatedAt) ? formatElapsed(now - entry.updatedAt) : 'unknown';
      const controller = entry.controllerAlive === true ? 'running' : 'not running';
      const slots = (Array.isArray(entry.heavySlots) ? entry.heavySlots : [])
        .filter((holder) => Number.isSafeInteger(holder?.slot) && typeof holder?.label === 'string')
        .map((holder) => ` · heavy slot ${holder.slot} (${holder.label})`);
      const waits = (Array.isArray(entry.heavyWaits) ? entry.heavyWaits : [])
        .filter((waiter) => isPositiveInteger(waiter?.position) && typeof waiter?.label === 'string' && Number.isSafeInteger(waiter?.waitingMs))
        .map((waiter) => ` · waiting for heavy job ${waiter.position} (${waiter.label}, ${formatElapsed(waiter.waitingMs)})`);
      return `#${entry.issue} ${stage} · ${queue} · updated ${elapsed} ago · controller ${controller}${slots.join('')}${waits.join('')}`;
    }),
    ...worktrees.map((worktree) => `Leftover worktree: ${worktree.path} (${worktree.branch})`),
  ];
  return rows.length > 0 ? rows : ['No in-flight delivery.'];
}
