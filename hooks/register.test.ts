import type { On } from 'claude-code'
import { describe, expect, mock, test, type Engine } from 'claude-code/testing'
import {
  activityRecord,
  backgroundTaskOf,
  deliverySnapshot,
  emptyAgentRecord,
  executeResultPath,
  recordBackgroundStart,
  recordStepStart,
  recordToolCall,
  recordTurnEnd,
} from '../src/execute-host.mjs'
import { registeredCommandValidations, registeredValidationMatch } from '../src/host-events.mjs'

const ROOT_TOKEN = '<plugin-root>'
const FINISHED = 'Finished — stop writing specs'
const CONTINUE_HEAD = 'Post-publication continuation.'
const CWD = '/project'
const SESSION_ID = '6f1d3c2a-9b7e-4d8f-8a1b-2c3d4e5f6a7b'
const STOP_DENIAL = 'nmg-sdlc: this /sdlc-execute stage worker was stopped'
const AGENT_BODY = '# Spec Implementer\n\nImplement the approved spec.\n'
const AGENT_FILE = `---\nname: spec-implementer\ndescription: Implement approved spec tasks.\n---\n\n${AGENT_BODY}`
// The git common directory `git rev-parse --git-common-dir` names, under which the shared delivery state lives (#686).
const COMMON_DIR = '/project/.git'
const SHARED_DIR = `${COMMON_DIR}/nmg-sdlc`

// The host's own suggestion, which a `prompt.autocomplete` answer keeps before the issue rows (#685).
const HOST_SUGGESTION = { text: 'host', label: 'host', description: 'the host suggestion' }

type AutocompleteRow = { text: string; label: string; description: string }
type IssueListHelper = 'list-specified' | 'missing-spec-created'
// A list helper's answer: its exit code and stdout, or 'pending' for a run that has not answered (#685).
type IssueAnswer = { exitCode: number; stdout: string } | 'pending'

type World = {
  plans: string[]
  prompts: { text: string; asUser?: true }[]
  toasts: string[]
  // What `prompt.suggest` was given, in order (#683).
  suggestions: string[]
  // How the `sdlc-status.mjs --json` run answers (#683): an exit code and stdout, or a rejected run.
  status: { exitCode: number; stdout: string } | { throws: string }
  // How `ui.notify` answers (#678): sent, refused as `isSent: false`, or denied so the call rejects.
  notify: 'sent' | 'refused' | 'denied'
  notices: Record<string, unknown>[]
  renders: string[][]
  // The `sdlc-status.mjs --json` runs (#683, #684), kept apart from the renders so a render test sees only workflow renders.
  statusRuns: string[][]
  draft: string
  renderFails: boolean
  renderStderr?: string
  bash: { command: string; stdout: string; isError?: true; deny?: string; backgroundTaskId?: string; timedOutAfterMs?: number }[]
  bashInputs: Record<string, unknown>[]
  files: Record<string, string>
  writes: string[]
  seen: string[]
  envSet: Record<string, string | undefined>
  sessionModel: string
  // The surface roster `session.surfaces` answers with, read at command time; independent of `isInteractive`.
  surfaces: string[]
  // The tool names `tool.list` answers with. Unset, the list holds AskUserQuestion while the session has a surface (#645).
  tools?: string[]
  toolsFail: boolean
  // Whether builtin `/plan` rejects, as in an SDK-hosted session with no `/plan` command.
  planFails: boolean
  // How the EnterPlanMode tool answers: entered, a rejected call, or a `{ deny }`.
  enterPlanMode: 'entered' | 'rejects' | 'denied'
  enterPlanCalls: number
  steps: { model: string; effort?: unknown; agentId?: string }[]
  origins: string[]
  configWrites: string[]
  modelFails: boolean
  registered: Record<string, unknown>[]
  registrations: Record<string, unknown>[]
  spawns: Record<string, unknown>[]
  spawnDeny?: string
  // A spawn that never answers, as an engine call that hangs does.
  spawnHangs?: true
  // Whether a write of the session heartbeat `host.json` is refused.
  heartbeatWriteFails?: true
  // The working directory each `gh pr checks` lookup of the merge guard ran in; undefined is the session's own (#657).
  checkDirs: (string | undefined)[]
  // The status line texts `ui.status` was given, in order; undefined clears the line (#686).
  statuses: (string | undefined)[]
  // How the `sdlc-board.mjs --json` run answers, and the runs made (#687); whether `ui.open` places the pane, the panes
  // opened and the panes closed.
  // `'pending'` is a run that has not answered yet.
  board: { exitCode: number; stdout: string } | { throws: string } | 'pending'
  boardRuns: string[][]
  paneSeat: boolean
  opens: string[]
  closes: string[]
  // The engine's own tool.check verdict for a Bash call: `allow` unless a test asks or denies it (#679).
  check: 'allow' | 'ask' | 'deny'
  // The permission requests the engine raised for an ask, counted (#679).
  asks: number
  registerDeny?: string
  appended: Record<string, unknown>[]
  appendDeny: boolean
  sends: { to: unknown; text: string }[]
  sendDelivered: boolean
  stops: string[]
  stopStatus: string
  listFails: boolean
  // How the merge guard's `gh pr checks` lookup answers: its exit code, stdout and stderr, or a thrown error. Unset,
  // the lookup throws, so a test that expects no lookup or a denial fails on an unexpected one (#657).
  checks?: { exitCode: number; stdout: string; stderr: string } | { throws: string }
  agents: Record<string, string>
  messages: Record<string, { role: 'user' | 'assistant'; text: string; toolUses: never[] }[]>
  // The host's own suggestions, which a `prompt.autocomplete` answer keeps before the issue rows (#685).
  base: AutocompleteRow[]
  // How the `list-specified` and `missing-spec-created` helpers answer (#685), and the runs the hooks module made, in order.
  lists: Record<IssueListHelper, IssueAnswer>
  listRuns: IssueListHelper[]
  // The `ui.invalidate` calls made, as JSON, in order; a redraw of the band names `ui.render` (#688).
  invalidations: string[]
  // How `git remote get-url origin` answers (#690): an exit code and stdout, or a rejected run; the runs made, in order.
  remote: { exitCode: number; stdout: string } | { throws: string }
  remoteRuns: string[][]
  // The text each `prompt.fill` was given, in order (#690).
  fills: string[]
  clock: ReturnType<typeof mock.clock>
}

// The kit resolves a relative path under its own working directory, and the module's stage paths are absolute
// under CWD. Lookups use the `.nmg-sdlc/` part of a path, so a relative record and its absolute stand-in match.
function fsKey(path: string): string {
  const at = path.indexOf('/.nmg-sdlc/')
  if (at >= 0) return `${CWD}${path.slice(at)}`
  if (path.startsWith('.nmg-sdlc/')) return `${CWD}/${path}`
  return path
}

// The engine beneath the plugin: every `$` call the module makes is answered
// here, and what it asked for is recorded on the returned world.
function engine(on: On, { interactive = true, surfaces = interactive ? ['terminal'] : [], env = {} as Record<string, string> }:
  { interactive?: boolean; surfaces?: string[]; env?: Record<string, string> } = {}): World {
  const world: World = {
    plans: [], prompts: [], toasts: [], suggestions: [], status: { exitCode: 0, stdout: statusJson('/sdlc-execute #683') },
    notify: 'sent', notices: [], renders: [], statusRuns: [], draft: '', renderFails: false, bash: [], bashInputs: [],
    files: {}, writes: [], seen: [], envSet: {},
    sessionModel: 'claude-sonnet-5-5', surfaces: [...surfaces], toolsFail: false, planFails: false, enterPlanMode: 'entered', enterPlanCalls: 0,
    steps: [], origins: [], configWrites: [], modelFails: false, check: 'allow', asks: 0,
    registered: [], registrations: [], spawns: [], spawnDeny: 'no subagent starts under the test kit',
    appended: [], appendDeny: false, sends: [], sendDelivered: true,
    stops: [], stopStatus: 'killed', listFails: false, agents: {}, messages: {},
    base: [HOST_SUGGESTION],
    lists: { 'list-specified': listAnswer([]), 'missing-spec-created': listAnswer([]) },
    listRuns: [],
    checkDirs: [],
    statuses: [],
    board: { exitCode: 0, stdout: boardJson([]) }, boardRuns: [], paneSeat: true, opens: [], closes: [],
    invalidations: [],
    remote: { exitCode: 0, stdout: 'https://github.com/Nunley-Media-Group/nmg-sdlc.git\n' }, remoteRuns: [], fills: [],
    clock: mock.clock(on),
  }
  mock.env(on, env)
  on('env.set', (_, e) => { world.envSet[e.name] = e.value; return { value: { isSet: true } } as never })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.id', () => ({ value: SESSION_ID }))
  on('command.register', (_, e) => { world.registered.push({ ...e }); return { value: { command: e.name } } })
  on('command.list', () => ({ value: [{ name: 'goal' }] as never }))
  on('session.cwd', () => ({ value: CWD }))
  on('session.surfaces', () => ({ value: [...world.surfaces] as never }))
  // A session with a surface offers AskUserQuestion; one with an empty roster offers it only when a test lists it (#645).
  on('tool.list', () => {
    if (world.toolsFail) throw new Error('the tool list is unavailable')
    const names = world.tools ?? ['Bash', 'Read', ...(world.surfaces.length > 0 ? ['AskUserQuestion'] : [])]
    return { value: names.map(name => ({ name, description: name, mcp: false })) as never }
  })
  on('session.model', () => {
    if (world.modelFails) throw new Error('host unavailable')
    return { value: world.sessionModel }
  })
  on('session.messages', (_, e) => ({ value: (world.messages[e.agentId ?? ''] ?? []) as never }))
  // A refusal stands for a loop that has ended; otherwise the row is kept below, as a session keeps it.
  on('session.append', (_, e, next) => {
    if (world.appendDeny) return { deny: 'the agent loop has ended' } as never
    world.appended.push({ ...e })
    return next(e)
  })
  on('session.send', (_, e) => {
    world.sends.push({ to: e.to, text: e.text })
    return (world.sendDelivered ? { isDelivered: true } : { isDelivered: false, reason: 'the agent is not running' }) as never
  })
  on('agent.register', (_, e) => {
    world.registrations.push({ ...e })
    return world.registerDeny === undefined ? { value: { agent: e.name } } : { deny: world.registerDeny } as never
  })
  // A hook that answers without `next` starts no subagent, so a spawn is passed on to the kit's own start.
  on('agent.spawn', async (_, e, next) => {
    world.spawns.push({ ...e })
    if (world.spawnHangs) return new Promise(() => {}) as never
    if (world.spawnDeny !== undefined) return { deny: world.spawnDeny } as never
    const started = await next(e)
    if (typeof started.agentId === 'string') world.agents[started.agentId] = 'running'
    return started
  })
  on('agent.list', () => world.listFails ? { deny: 'the agent list is unavailable' } as never : ({
    value: Object.entries(world.agents).map(([id, status]) => ({ id, description: id, status })) as never,
  }))
  on('fs.read', (_, e) => {
    const text = world.files[fsKey(e.path)]
    return text === undefined ? { deny: `no such file: ${e.path}` } as never : { value: text }
  })
  on('fs.write', (_, e) => {
    if (world.heartbeatWriteFails && e.path.endsWith('/host.json')) return { deny: 'the disk refused the write' } as never
    world.writes.push(fsKey(e.path))
    world.files[fsKey(e.path)] = e.text
    return { value: undefined }
  })
  on('fs.list', (_, e) => {
    const dir = fsKey(e.path)
    const entries = Object.keys(world.files)
      .filter(file => file.startsWith(`${dir}/`) && !file.slice(dir.length + 1).includes('/'))
      .map(file => ({ name: file.slice(dir.length + 1), kind: 'file' as const }))
    return entries.length === 0 ? { deny: `no such directory: ${dir}` } as never : { value: entries as never }
  })
  on('config.set', (_, e) => { world.configWrites.push(JSON.stringify(e)); return {} as never })
  on('turn.step', async function* (_, e) {
    world.steps.push({ model: e.model, ...(e.effort === undefined ? {} : { effort: e.effort }), ...(e.agentId === undefined ? {} : { agentId: e.agentId }) })
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'end_turn', usage: null } as never
  })
  on('prompt.read', () => ({ value: { text: world.draft, cursor: world.draft.length } }))
  on('ui.toast', (_, e) => { world.toasts.push(e.text); return { value: undefined } })
  on('ui.status', (_, e) => { world.statuses.push(e.text); return { value: undefined } })
  on('ui.open', (_, e) => {
    world.opens.push(e.id)
    return { value: (world.paneSeat ? { isPlaced: true } : { isPlaced: false, reason: 'the surface places no pane' }) as never }
  })
  on('ui.close', (_, e) => { world.closes.push(e.id); return { value: undefined } as never })
  on('ui.notify', (_, e) => {
    world.notices.push({ ...e })
    if (world.notify === 'denied') return { deny: 'the notification was denied' } as never
    return { value: { isSent: world.notify === 'sent' } as never }
  })
  on('ui.log', () => ({ value: undefined }))
  on('ui.invalidate', (_, e, next) => { world.invalidations.push(JSON.stringify(e)); return next(e) })
  on('prompt.suggest', (_, e) => { world.suggestions.push(e.text); return { isShown: true } as never })
  // The prompt box takes the text a context-menu row fills it with; the fill is not submitted (#690).
  on('prompt.fill', (_, e) => { world.fills.push(e.text); return { isFilled: true } as never })
  // The host's own answer to a `#` ask, which the hooks module keeps and adds the issue rows to (#685).
  on('prompt.autocomplete', () => ({ suggestions: world.base.map(item => ({ ...item })) }) as never)
  on('process.run', (_, e) => {
    // The git common directory the status line reads the shared delivery state from (#686); not a workflow render.
    if (e.argv[0] === 'git' && e.argv.includes('--git-common-dir')) {
      return { value: { exitCode: 0, stdout: `${COMMON_DIR}\n`, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
    }
    if (e.argv[1]?.endsWith('/scripts/sdlc-status.mjs')) {
      world.statusRuns.push([...e.argv])
      // A rejected run stands for a status script that cannot start (#683).
      const answer = world.status
      if ('throws' in answer) return { deny: answer.throws } as never
      return { value: { ...answer, isStdoutTruncated: false, isStderrTruncated: false } }
    }
    // The board's data run (#687): its answer is the board document the pane and the text fallback draw from.
    if (e.argv[1]?.endsWith('/scripts/sdlc-board.mjs')) {
      world.boardRuns.push([...e.argv])
      const answer = world.board
      if (answer === 'pending') return new Promise(() => {}) as never
      if ('throws' in answer) return { deny: answer.throws } as never
      return { value: { ...answer, isStdoutTruncated: false, isStderrTruncated: false } }
    }
    const helper = issueListHelper([...e.argv])
    if (helper !== null) {
      world.listRuns.push(helper)
      const answer = world.lists[helper]
      // A run that has not answered yet never resolves, as a helper that is still running does (#685).
      if (answer === 'pending') return new Promise(() => {}) as never
      return { value: { ...answer, isStdoutTruncated: false, isStderrTruncated: false } }
    }
    // The origin remote an issue-link context menu reads (#690): a rejected run stands for a git that cannot start.
    if (e.argv[0] === 'git' && e.argv[1] === 'remote') {
      world.remoteRuns.push([...e.argv])
      const answer = world.remote
      if ('throws' in answer) return { deny: answer.throws } as never
      return { value: { ...answer, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
    }
    world.renders.push([...e.argv])
    if (e.argv[0] === 'gh' && e.argv[1] === 'pr' && e.argv[2] === 'checks') {
      // A refusal stands for a command that cannot start, so the run rejects with its reason.
      world.checkDirs.push(e.init?.cwd)
      const answer = world.checks
      if (answer === undefined) return { deny: 'gh pr checks is not stubbed' } as never
      if ('throws' in answer) return { deny: answer.throws } as never
      return { value: { ...answer, isStdoutTruncated: false, isStderrTruncated: false } }
    }
    if (world.renderFails) {
      const stderr = world.renderStderr ?? '{"ok":false,"reasonCode":"project_runtime_invalid"}'
      return { value: { exitCode: 2, stdout: '', stderr, isStdoutTruncated: false, isStderrTruncated: false } }
    }
    const published = e.argv.indexOf('--published')
    const consumer = e.argv[e.argv.indexOf('--consumer') + 1]
    const stdout = published >= 0
      ? `${CONTINUE_HEAD} published[] = ${e.argv[published + 1]}\n\n# Write Spec`
      : `# ${consumer} workflow`
    return { value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on('command.run', (_, e) => {
    world.plans.push(`/${e.command}${e.args ? ` ${e.args}` : ''}`)
    if (e.command === 'plan' && world.planFails) throw new Error('no command named /plan in this session')
    return {}
  })
  on('prompt.submit', (_, e) => { world.origins.push(e.origin.kind); world.prompts.push({ text: e.text, ...(e.origin.kind === 'plugin' && e.origin.asUser ? { asUser: true as const } : {}) }); return { text: e.text } })
  on('tool.call', { tool: 'Bash' }, (_, e) => {
    world.seen.push(e.command)
    world.bashInputs.push({ ...e })
    // A supervise call carries the session id the hooks module chose; its canned answer is keyed without it.
    const asked = e.command.replace(/ --session [0-9a-f-]{36}/, '')
    const answer = world.bash.find(item => item.command === asked)
    if (answer?.deny !== undefined) return { deny: answer.deny }
    if (answer?.isError) return { isError: true, result: answer.stdout, text: answer.stdout }
    const background = answer?.backgroundTaskId === undefined
      ? {}
      : { backgroundTaskId: answer.backgroundTaskId, timedOutAfterMs: answer.timedOutAfterMs }
    return { result: { stdout: answer?.stdout ?? '', stderr: '', interrupted: false, ...background } }
  })
  // The engine's own verdict for a Bash call, beneath the hooks that may change it (#679).
  on('tool.check', { tool: 'Bash' }, () => ({ decision: world.check }) as never)
  on('tool.call', { tool: 'TaskStop' }, (_, e) => {
    const id = String((e as { task_id?: unknown }).task_id)
    world.stops.push(id)
    // TaskStop changes only a running subagent; a settled or unlisted one is left as it is.
    if (world.agents[id] === 'running') world.agents[id] = world.stopStatus
    return { result: {} as never }
  })
  on('tool.call', { tool: 'EnterPlanMode' }, () => {
    world.enterPlanCalls += 1
    if (world.enterPlanMode === 'rejects') throw new Error('EnterPlanMode is unavailable')
    if (world.enterPlanMode === 'denied') return { deny: 'the person declined plan mode' } as never
    return { result: { message: 'Entered plan mode' } } as never
  })
  on('tool.call', { tool: 'AskUserQuestion' }, (_, e) => ({
    result: { questions: e.questions, answers: e.answers ?? {} },
  }))
  on('tool.call', { tool: 'Read' }, (_, e) => ({ result: { type: 'text', file: { filePath: e.file_path, content: world.files[e.file_path] ?? '', numLines: 0, startLine: 1, totalLines: 0 } } }))
  on('classic.PermissionRequest', () => {
    world.asks += 1
    return {}
  })
  on('turn.complete', (_, e) => ({ text: e.answer }))
  return world
}

type Dollar = Engine

// The session start, then its deferred work: the abandoned-run check (#684) is a one-millisecond clock timer, so its
// status run happens when the clock advances, after the start has returned.
async function sessionStart($: Dollar, world: World, interactive = true) {
  await $.session.start({ cwd: CWD, surface: interactive ? 'terminal' : null, isInteractive: interactive })
  await world.clock.settle()
  await world.clock.advance(5)
}

async function start($: Dollar, world: World, interactive = true) {
  await sessionStart($, world, interactive)
  // The session start's own status run (#684) is not the turn a test checks, so the status runs it left are dropped.
  world.statusRuns.length = 0
}

async function run($: Dollar, world: World, command: string, args = '') {
  const result = await $.command.run({
    command, args, origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 120 },
  })
  await world.clock.advance(5)
  return result
}

async function endTurn($: Dollar, world: World, extra: Record<string, unknown> = {}) {
  await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 't', reason: 'answer', ...extra } as never)
  await world.clock.advance(5)
}

async function ask($: Dollar, answer: string) {
  const question = 'Write another spec?'
  return $.tool.call({
    tool: 'AskUserQuestion',
    questions: [{ question, header: 'Next', multiSelect: false, options: [{ label: FINISHED, description: 'stop' }, { label: 'Continue', description: 'more' }] }],
    answers: { [question]: answer },
  } as never)
}

// One model request of the current turn: main's unless `agentId` is given.
async function step($: Dollar, world: World, extra: { agentId?: string; model?: string; effort?: 'low' | 'medium' | 'high' | 'xhigh' | 'max' } = {}) {
  const stream = $.turn.step({ turnId: 't', index: 0, model: world.sessionModel, effort: 'high', messageCount: 1, ...extra })
  for await (const _chunk of stream) { /* drain */ }
  return world.steps.at(-1)
}

// The person's own Enter at the prompt (or Remote Control's `bridge`).
async function typed($: Dollar, world: World, text: string, kind: 'composer' | 'bridge' = 'composer') {
  await $.prompt.submit({ text, wait: false, origin: { kind } })
  await world.clock.advance(5)
}

function mergeCommand(root: string, issue: number) {
  return `node ${JSON.stringify(`${root}/scripts/publish-approved-spec.mjs`)} merge --issue ${issue} --dir specs/${issue}-slug-${issue}`
}

// The `sdlc-status.mjs --json` document that names a next action (#683).
function statusJson(command: string, manualRepairRequired = false): string {
  return `${JSON.stringify({ nextAction: { command, reason: 'test', manualRepairRequired } }, null, 2)}\n`
}

// The `sdlc-board.mjs --json` document the board draws from (#687).
function boardJson(issues: unknown[], leftoverWorktrees: { path: string; branch: string }[] = []): string {
  return `${JSON.stringify({ schemaVersion: 1, issues, leftoverWorktrees }, null, 2)}\n`
}

// The argv of each status run the hooks module made, in order (#683, #684).
function statusRuns(world: World): string[][] {
  return world.statusRuns
}

// The person's typed `/<command>` for a command the hooks module does not register: the engine parses it, so the
// prompt carries the command (#683).
async function typedCommand($: Dollar, world: World, command: string) {
  await $.prompt.submit({ text: `/${command}`, command: { name: command, args: '' }, wait: false, origin: { kind: 'composer' } } as never)
  await world.clock.advance(5)
}

// A main-loop turn of the current prompt: its model request, then its end, with the background status run settled (#683).
async function sdlcTurnEnd($: Dollar, world: World) {
  await step($, world)
  await endTurn($, world)
  await world.clock.settle()
}

// Each /sdlc-execute session gets its own id, so a bridge left by an earlier test never answers this one.
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const executeDir = (session: string) => `${CWD}/.nmg-sdlc/execute/${session}`

// The controller's request n, written into the session directory as the controller writes it.
function writeRequest(world: World, session: string, n: number, fields: Record<string, unknown>): void {
  world.files[`${executeDir(session)}/request-${n}.json`] = JSON.stringify({ schemaVersion: 1, session, n, ...fields })
}

function spawnRequest(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    kind: 'spawn', issue: 42, step: 'implement', entry: 'implement', agent: 'spec-implementer', name: 'implement #42',
    model: 'claude-opus-5-5', effort: 'high', permissionMode: 'acceptEdits', promptFile: 'prompt-1.md', cwd: '/project/.worktrees/42',
    ...overrides,
  }
}

// The host's answer to request n, or undefined before the bridge has answered it.
function response(world: World, session: string, n: number): Record<string, unknown> | undefined {
  const text = world.files[`${executeDir(session)}/response-${n}.json`]
  return text === undefined ? undefined : JSON.parse(text)
}

// The plugin root the commands resolve to; a Bash call through the hooks module shows it.
async function pluginRoot($: Dollar, world: World) {
  await $.tool.call({ tool: 'Bash', command: `node "${ROOT_TOKEN}/scripts/sdlc-status.mjs"` })
  return /^node "(.+)\/scripts\//.exec(world.seen.at(-1) ?? '')?.[1] ?? ''
}

function controller(root: string, args: string) {
  return `node "${root}/scripts/sdlc-execute.mjs" ${args}`
}

// Starts /sdlc-execute for one issue and sets its goal, as the execute workflow does before supervise.
async function startExecute($: Dollar, world: World, root: string, issue = 42) {
  world.sessionModel = 'claude-opus-5-5'
  await run($, world, 'sdlc-execute', `#${issue}`)
  const goal = controller(root, `goal #${issue}`)
  world.bash.push({ command: goal, stdout: `${JSON.stringify({ ok: true, issues: [issue], condition: 'x' })}\n` })
  await $.tool.call({ tool: 'Bash', command: goal, tool_use_id: `goal-${issue}` } as never)
  await endTurn($, world)
  world.plans.length = 0
  world.prompts.length = 0
}

// Runs `supervise`, which announces `session`; the bridge answers the requests already written.
async function supervise($: Dollar, world: World, root: string, session: string, issue = 42) {
  const command = controller(root, `supervise #${issue}`)
  world.bash.push({ command, stdout: `NMG_SDLC_EXECUTE_SESSION: ${session}\nNMG_SDLC_EXECUTE_WORKER: {"issue":${issue}}\n` })
  await $.tool.call({ tool: 'Bash', command, tool_use_id: `supervise-${session}` } as never)
}

describe('interactive commands', () => {
  test('@SCN003 a session with no attached surface fails closed without rendering', async ($, on) => {
    const world = engine(on, { interactive: false })
    await start($, world, false)
    const result = await run($, world, 'sdlc-draft-issue', 'a parser bug')
    expect(result).toEqual(expect.objectContaining({ text: 'Run /sdlc-draft-issue in the TUI.', exitCode: 2 }))
    expect(world.renders).toEqual([])
    expect(world.plans).toEqual([])
    expect(world.prompts).toEqual([])
  })

  test('each interactive command enters plan mode, then submits its workflow as the person', async ($, on) => {
    const world = engine(on)
    await start($, world)
    for (const command of ['sdlc-draft-issue', 'sdlc-write-spec', 'sdlc-onboard-project', 'sdlc-upgrade-project', 'sdlc-steering', 'sdlc-run-retro']) {
      world.plans.length = 0
      world.prompts.length = 0
      await run($, world, command, '#7')
      expect(world.renders.at(-1)).toEqual(expect.arrayContaining(['--consumer', command, '--args', '#7', '--project', '/project']))
      expect(world.plans).toEqual(['/plan'])
      expect(world.prompts).toEqual([{ text: `# ${command} workflow`, asUser: true }])
    }
  })

  test('sdlc-execute submits its workflow as the person without entering plan mode', async ($, on) => {
    const world = engine(on)
    world.sessionModel = 'claude-opus-5-5'
    await start($, world)
    await run($, world, 'sdlc-execute', '#7 --check-in-seconds 60')
    expect(world.renders.at(-1)).toEqual(expect.arrayContaining(['--consumer', 'sdlc-execute', '--args', '#7 --check-in-seconds 60', '--project', '/project']))
    expect(world.plans).toEqual([])
    expect(world.prompts).toEqual([{ text: '# sdlc-execute workflow', asUser: true }])
  })

  // A command's own `{ text }` answer is only printed: under `claude -p` the run would end with no model turn.
  test('a headless sdlc-execute submits its rendered workflow as the prompt, with no refusal, no preamble and no printed text', async ($, on) => {
    const world = engine(on, { interactive: false })
    world.sessionModel = 'claude-opus-5-5'
    await start($, world, false)
    const result = await run($, world, 'sdlc-execute', '#42')
    expect(result).toEqual({})
    expect(world.renders.at(-1)).toEqual(expect.arrayContaining(['--consumer', 'sdlc-execute', '--args', '#42']))
    expect(world.plans).toEqual([])
    expect(world.prompts).toEqual([{ text: '# sdlc-execute workflow', asUser: true }])
  })

  test('a headless sdlc-execute on a non-Opus session is still refused before rendering', async ($, on) => {
    const world = engine(on, { interactive: false })
    await start($, world, false)
    const result = await run($, world, 'sdlc-execute', '#42')
    expect(result).toEqual(expect.objectContaining({ exitCode: 1 }))
    expect(world.renders).toEqual([])
    expect(world.prompts).toEqual([])
  })

  // @SCN002 (AC2): an invalid steering/test-layers.json reaches the user with the file and field.
  test('@SCN002 a test-layers render failure shows its reason and the diagnostic naming the file and field', async ($, on) => {
    const world = engine(on)
    await start($, world)
    world.renderFails = true
    world.renderStderr = `${JSON.stringify({ ok: false, reasonCode: 'test_layers_invalid',
      message: 'steering/test-layers.json: kept = ["unit"]: must include bdd, the acceptance layer' })}\n`
    const result = await run($, world, 'sdlc-write-spec')
    expect(result).toEqual(expect.objectContaining({ text: 'NMG SDLC: /sdlc-write-spec could not render its workflow: '
      + 'test_layers_invalid: steering/test-layers.json: kept = ["unit"]: must include bdd, the acceptance layer' }))
    expect(world.plans).toEqual([])
    expect(world.prompts).toEqual([])
  })

  test('a render failure reports its reason and leaves the mode alone', async ($, on) => {
    const world = engine(on)
    await start($, world)
    world.renderFails = true
    const result = await run($, world, 'sdlc-steering')
    expect(result).toEqual(expect.objectContaining({ text: 'NMG SDLC: /sdlc-steering could not render its workflow: project_runtime_invalid' }))
    expect(world.plans).toEqual([])
    expect(world.prompts).toEqual([])
  })

  test('session start records the plugin root and the Claude session id, and shows no Herdr toast', async ($, on) => {
    const world = engine(on, { env: { HERDR_ENV: '1' } })
    await start($, world)
    expect(world.toasts).toEqual([])
    expect(world.envSet.NMG_SDLC_PLUGIN_ROOT).toMatch(/^\/.+/)
    expect(world.envSet.NMG_SDLC_CLAUDE_SESSION_ID).toBe(SESSION_ID)
  })

  test('the execute argument hint names --check-in-seconds and no longer --retain-worker', async ($, on) => {
    const world = engine(on)
    await start($, world)
    const execute = world.registered.find(({ name }) => name === 'sdlc-execute')
    expect(execute?.argumentHint).toBe('[--check-in-seconds N] [#N ...]')
    expect(world.registered.map(({ argumentHint }) => String(argumentHint ?? '')).join(' ')).not.toContain('--retain-worker')
  })
})

// A merged write-spec publication, recorded as the module records a `publish-approved-spec.mjs merge` Bash result.
async function publish($: Dollar, world: World, issue: number) {
  const root = await pluginRoot($, world)
  world.bash.push({ command: mergeCommand(root, issue), stdout: `{"ok":true,"merged":true,"pr":${issue + 1},"issue":${issue},"dir":"specs/${issue}-slug-${issue}"}` })
  await $.tool.call({ tool: 'Bash', command: mergeCommand(root, issue), tool_use_id: `p${issue}` } as never)
}

// An SDK-hosted session with an empty roster: the host offers AskUserQuestion and has no `/plan` command (#645).
function sdkHosted(on: On): World {
  const world = engine(on, { interactive: false, surfaces: [] })
  world.tools = ['Bash', 'Read', 'AskUserQuestion']
  world.planFails = true
  return world
}

const INTERACTIVE_COMMANDS = ['sdlc-draft-issue', 'sdlc-write-spec', 'sdlc-onboard-project', 'sdlc-upgrade-project', 'sdlc-steering', 'sdlc-run-retro']

describe('interactive commands on an empty surface roster (#645)', () => {
  test('@SCN001 #645 an interactive command renders, enters plan mode by EnterPlanMode and submits its workflow in an SDK-hosted session that can ask questions', async ($, on) => {
    const world = sdkHosted(on)
    await start($, world, false)
    const result = await run($, world, 'sdlc-draft-issue', 'a parser bug')
    expect(JSON.stringify(result ?? {})).not.toContain('in the TUI')
    expect(world.renders.at(-1)).toEqual(expect.arrayContaining(['--consumer', 'sdlc-draft-issue', '--args', 'a parser bug']))
    expect(world.plans).toEqual(['/plan'])
    expect(world.enterPlanCalls).toBe(1)
    expect(world.prompts).toEqual([{ text: '# sdlc-draft-issue workflow', asUser: true }])
    expect(world.toasts).toEqual([])
  })

  // @SCN002 (AC2): a headless session, whose tool list lacks AskUserQuestion, refuses every interactive command.
  for (const command of INTERACTIVE_COMMANDS) {
    test(`@SCN002 #645 /${command} is refused in a session whose tool list lacks AskUserQuestion, with no /plan and no EnterPlanMode`, async ($, on) => {
      const world = engine(on, { interactive: false })
      await start($, world, false)
      const result = await run($, world, command)
      expect(result).toEqual(expect.objectContaining({ text: `Run /${command} in the TUI.`, exitCode: 2 }))
      expect(world.renders).toEqual([])
      expect(world.plans).toEqual([])
      expect(world.enterPlanCalls).toBe(0)
      expect(world.prompts).toEqual([])
    })
  }

  test('@SCN002 #645 /sdlc-draft-issue is refused, with nothing rendered, when the tool list read rejects', async ($, on) => {
    const world = sdkHosted(on)
    world.toolsFail = true
    await start($, world, false)
    const result = await run($, world, 'sdlc-draft-issue', 'a parser bug')
    expect(result).toEqual(expect.objectContaining({ text: 'Run /sdlc-draft-issue in the TUI.', exitCode: 2 }))
    expect(world.renders).toEqual([])
    expect(world.plans).toEqual([])
    expect(world.enterPlanCalls).toBe(0)
    expect(world.prompts).toEqual([])
  })

  test('@SCN003 #645 a session where /plan runs enters plan mode through /plan and never through EnterPlanMode', async ($, on) => {
    const world = engine(on)
    await start($, world)
    await run($, world, 'sdlc-draft-issue', 'a parser bug')
    expect(world.plans).toEqual(['/plan'])
    expect(world.enterPlanCalls).toBe(0)
    expect(world.prompts).toEqual([{ text: '# sdlc-draft-issue workflow', asUser: true }])
  })

  test('@SCN003 #645 a write-spec Continue in a session where /plan runs enters plan mode through /plan and never through EnterPlanMode', async ($, on) => {
    const world = engine(on)
    await start($, world)
    await run($, world, 'sdlc-write-spec', '#460')
    world.plans.length = 0
    world.prompts.length = 0
    await publish($, world, 460)
    await endTurn($, world)
    expect(world.plans).toEqual(['/plan'])
    expect(world.enterPlanCalls).toBe(0)
    expect(world.prompts).toHaveLength(1)
    expect(world.prompts[0]?.text).toContain('published[] = [{"issue":460,"slug":"slug-460"}]')
  })

  test('@SCN004 #645 a merged publication in an SDK-hosted session enters plan mode by EnterPlanMode and submits the Continue', async ($, on) => {
    const world = sdkHosted(on)
    await start($, world, false)
    await run($, world, 'sdlc-write-spec', '#470')
    world.plans.length = 0
    world.prompts.length = 0
    world.enterPlanCalls = 0
    await publish($, world, 470)
    await endTurn($, world)
    expect(world.plans).toEqual(['/plan'])
    expect(world.enterPlanCalls).toBe(1)
    expect(world.prompts).toHaveLength(1)
    expect(world.prompts[0]?.text).toContain('published[] = [{"issue":470,"slug":"slug-470"}]')
  })

  test('@SCN004 #645 a merged publication in a session that cannot ask questions shows the pending-continuation toast and submits nothing', async ($, on) => {
    const world = sdkHosted(on)
    await start($, world, false)
    await run($, world, 'sdlc-write-spec', '#480')
    world.plans.length = 0
    world.prompts.length = 0
    world.enterPlanCalls = 0
    await publish($, world, 480)
    world.tools = ['Bash', 'Read']
    await endTurn($, world)
    expect(world.plans).toEqual([])
    expect(world.enterPlanCalls).toBe(0)
    expect(world.prompts).toEqual([])
    expect(world.toasts.at(-1)).toContain('NMG SDLC: write-spec published #480;')
  })

  // @SCN005 (AC5): a failed EnterPlanMode call submits no workflow and says so.
  for (const [label, enterPlanMode] of [['rejects', 'rejects'], ['is denied', 'denied']] as const) {
    test(`@SCN005 #645 a session whose EnterPlanMode call ${label} submits no workflow and shows the could-not-enter-plan-mode toast`, async ($, on) => {
      const world = sdkHosted(on)
      world.enterPlanMode = enterPlanMode
      await start($, world, false)
      await run($, world, 'sdlc-draft-issue', 'a parser bug')
      expect(world.enterPlanCalls).toBe(1)
      expect(world.prompts).toEqual([])
      expect(world.toasts.at(-1)).toBe('NMG SDLC: /sdlc-draft-issue could not enter plan mode; run it again.')
    })
  }
})

// The surface rosters a hooks-module command runs on (#638): a TUI, a Claude Desktop, a mixed remote-attached roster, and
// a session with no surface. `isInteractive` follows each roster as the engine reports it.
const ROSTERS = [
  { label: 'terminal', interactive: true, surfaces: ['terminal'] },
  { label: 'desktop', interactive: false, surfaces: ['desktop'] },
  { label: 'mixed', interactive: false, surfaces: ['terminal', 'mobile'] },
  { label: 'empty', interactive: false, surfaces: [] as string[] },
]

describe('surface rosters (#638)', () => {
  test('@SCN001 an interactive command runs in a Claude Desktop session that reported isInteractive false', async ($, on) => {
    const world = engine(on, { interactive: false, surfaces: ['desktop'] })
    await start($, world, false)
    const result = await run($, world, 'sdlc-draft-issue', 'a parser bug')
    expect(JSON.stringify(result ?? {})).not.toContain('in the TUI')
    expect(world.toasts).toEqual([])
    expect(world.renders.at(-1)).toEqual(expect.arrayContaining(['--consumer', 'sdlc-draft-issue', '--args', 'a parser bug']))
    expect(world.plans).toEqual(['/plan'])
    expect(world.prompts).toEqual([{ text: '# sdlc-draft-issue workflow', asUser: true }])
  })

  for (const surfaces of [['terminal', 'mobile'], ['mobile']]) {
    test(`@SCN002 an interactive command runs in a session whose surface roster is ${surfaces.join(' and ')}`, async ($, on) => {
      const world = engine(on, { interactive: false, surfaces })
      await start($, world, false)
      await run($, world, 'sdlc-steering', 'tighten the tech snippet')
      expect(world.renders.at(-1)).toEqual(expect.arrayContaining(['--consumer', 'sdlc-steering']))
      expect(world.plans).toEqual(['/plan'])
      expect(world.prompts).toEqual([{ text: '# sdlc-steering workflow', asUser: true }])
    })
  }

  test('@SCN007 every registered hooks-module command reaches the same workflow submission on a terminal roster and a desktop roster', async ($, on) => {
    const world = engine(on, { surfaces: ['terminal'] })
    await start($, world)
    world.sessionModel = 'claude-opus-5-5'
    // `/sdlc-board` (#687) is registered too, but it draws a pane and submits no workflow, so it is left out here.
    const names = world.registered.map((entry) => String(entry.name)).filter((name) => name !== 'sdlc-board').sort()
    expect(names).toEqual(['sdlc-draft-issue', 'sdlc-execute', 'sdlc-onboard-project', 'sdlc-run-retro', 'sdlc-steering',
      'sdlc-upgrade-project', 'sdlc-write-spec'])
    const submissions = async () => {
      const seen: Record<string, unknown> = {}
      for (const name of names) {
        world.plans.length = 0
        world.prompts.length = 0
        world.renders.length = 0
        const result = await run($, world, name, name === 'sdlc-execute' ? '#42' : '#7')
        seen[name] = {
          refused: JSON.stringify(result ?? {}).includes('in the TUI'),
          renders: world.renders.map((argv) => argv.join(' ')),
          plans: [...world.plans],
          prompts: world.prompts.map((prompt) => prompt.text),
        }
      }
      return seen
    }
    const terminal = await submissions()
    world.surfaces = ['desktop']
    await start($, world, false)
    const desktop = await submissions()
    expect(Object.keys(desktop).sort()).toEqual(names)
    expect(desktop).toEqual(terminal)
    for (const name of names) {
      expect(terminal[name]).toEqual(expect.objectContaining({ refused: false, prompts: [`# ${name} workflow`] }))
    }
  })

})

describe('pasted interactive commands', () => {
  // AC1: a person's pasted prompt beginning with a registered command runs that command, with the whole remaining text as its arguments.
  test('a pasted multi-line /sdlc-draft-issue runs the command and never reaches the model', async ($, on) => {
    const world = engine(on)
    await start($, world)
    await typed($, world, '/sdlc-draft-issue Fix X\nline two\nline three')
    expect(world.renders.at(-1)).toEqual(expect.arrayContaining(['--consumer', 'sdlc-draft-issue', '--args', 'Fix X\nline two\nline three']))
    expect(world.plans).toEqual(['/plan'])
    expect(world.prompts).toEqual([{ text: '# sdlc-draft-issue workflow', asUser: true }])
  })

  test('a bridge prompt with leading blank lines runs the command the same way', async ($, on) => {
    const world = engine(on)
    await start($, world)
    await typed($, world, '\n\n/sdlc-draft-issue Fix X\nline two\nline three', 'bridge')
    expect(world.renders.at(-1)).toEqual(expect.arrayContaining(['--consumer', 'sdlc-draft-issue', '--args', 'Fix X\nline two\nline three']))
    expect(world.plans).toEqual(['/plan'])
    expect(world.prompts).toEqual([{ text: '# sdlc-draft-issue workflow', asUser: true }])
  })

  test('a pasted /sdlc-execute submits its workflow as the person, with the same drop answer as a typed run', async ($, on) => {
    const world = engine(on)
    world.sessionModel = 'claude-opus-5-5'
    await start($, world)
    const result = await $.prompt.submit({ text: '/sdlc-execute #7', wait: false, origin: { kind: 'composer' } } as never)
    expect(result).toEqual({ drop: 'NMG SDLC: running /sdlc-execute.' })
    await world.clock.advance(5)
    expect(world.renders.at(-1)).toEqual(expect.arrayContaining(['--consumer', 'sdlc-execute', '--args', '#7']))
    expect(world.plans).toEqual([])
    expect(world.prompts).toEqual([{ text: '# sdlc-execute workflow', asUser: true }])
  })

  // AC2: typed commands, plugin-submitted or isMeta prompts, and text that does not begin with a registered name pass through unchanged.
  test('typed, plugin, isMeta and non-matching prompts reach the engine unchanged, with no render', async ($, on) => {
    const world = engine(on)
    await start($, world)
    await $.prompt.submit({ text: '/sdlc-draft-issue x', wait: false, origin: { kind: 'composer' }, command: { name: 'sdlc-draft-issue', args: 'x' } } as never)
    await $.prompt.submit({ text: '/sdlc-draft-issue x', wait: false, origin: { kind: 'plugin', name: 'other-plugin' } } as never)
    await $.prompt.submit({ text: '/sdlc-draft-issue x', wait: false, isMeta: true, origin: { kind: 'composer' } } as never)
    await typed($, world, '/sdlc-unknown x')
    await typed($, world, 'please run /sdlc-draft-issue later')
    await typed($, world, '/sdlc-draft-issuex y')
    await world.clock.advance(5)
    expect(world.prompts).toEqual([
      { text: '/sdlc-draft-issue x' },
      { text: '/sdlc-draft-issue x' },
      { text: '/sdlc-draft-issue x' },
      { text: '/sdlc-unknown x' },
      { text: 'please run /sdlc-draft-issue later' },
      { text: '/sdlc-draft-issuex y' },
    ])
    expect(world.renders).toEqual([])
    expect(world.plans).toEqual([])
  })

  test('a composer prompt that is not a pasted command still ends an active model override', async ($, on) => {
    const world = engine(on)
    await start($, world)
    await run($, world, 'sdlc-draft-issue')
    expect(await step($, world)).toEqual({ model: 'opus', effort: 'high' })
    await typed($, world, '/sdlc-unknown x')
    expect(await step($, world)).toEqual({ model: 'claude-sonnet-5-5', effort: 'high' })
  })

  // AC3: a headless session refuses a pasted interactive command with the same answer as the typed command.
  test('a pasted interactive command in a headless session gets the typed refusal, with no render and no prompt', async ($, on) => {
    const world = engine(on, { interactive: false })
    await start($, world, false)
    const result = await $.prompt.submit({ text: '/sdlc-draft-issue a parser bug', wait: false, origin: { kind: 'composer' } } as never)
    expect(result).toEqual({ drop: 'Run /sdlc-draft-issue in the TUI.' })
    await world.clock.advance(5)
    expect(world.renders).toEqual([])
    expect(world.plans).toEqual([])
    expect(world.prompts).toEqual([])
  })
})

describe('/sdlc-execute --result', () => {
  test('answers the recorded lines and exit status, before any model gate, and mutates nothing', async ($, on) => {
    const world = engine(on)
    world.sessionModel = 'claude-sonnet-5-5'
    await start($, world)
    world.files[`${CWD}/${executeResultPath(SESSION_ID)}`] = JSON.stringify({
      schemaVersion: 1, status: 1, lines: ['#7: MERGED and CLOSED', '/sdlc-execute stopped: halted'],
    })
    const result = await run($, world, 'sdlc-execute', '--result')
    expect(result).toEqual({ text: '#7: MERGED and CLOSED\n/sdlc-execute stopped: halted', exitCode: 1 })
    expect(world.renders).toEqual([])
    expect(world.plans).toEqual([])
    expect(world.prompts).toEqual([])
    expect(world.writes).toEqual([])
  })

  test('answers exit 2 with the no-record line when no result exists, and mutates nothing', async ($, on) => {
    const world = engine(on)
    await start($, world)
    const result = await run($, world, 'sdlc-execute', '--result')
    expect(result).toEqual({ text: `No /sdlc-execute result is recorded for session ${SESSION_ID}.`, exitCode: 2 })
    expect(world.renders).toEqual([])
    expect(world.writes).toEqual([])
  })
})

// #678: a supervised run's outcome is raised once per session: `$.ui.notify` keyed by the supervised session, a toast
// when the notification is refused or rejected, and nothing on a roster with no surface. Each test uses its own session
// id, because a session that was notified stays notified for the whole test process.
describe('run outcome notifications (#678)', () => {
  // The controller's result record and the session directory's result.json, as the controller writes them at the end.
  function finish(world: World, session: string, status: number, lines: string[]): void {
    world.files[`${CWD}/${executeResultPath(SESSION_ID)}`] = JSON.stringify({
      schemaVersion: 1, claudeSessionId: SESSION_ID, session, status, lines, completedAt: '2026-12-01T00:00:00.000Z',
    })
    world.files[`${executeDir(session)}/result.json`] = JSON.stringify({ schemaVersion: 1, session, status, stdout: lines.join('\n'), stderr: '' })
  }

  // Starts a supervised /sdlc-execute run on the world's roster and returns its plugin root, with the setup's toasts cleared.
  async function supervisedRun($: Dollar, world: World, interactive: boolean, session: string): Promise<string> {
    await start($, world, interactive)
    const root = await pluginRoot($, world)
    await startExecute($, world, root)
    await supervise($, world, root, session)
    world.toasts.length = 0
    return root
  }

  // @SCN001 #678 (AC1, FR1): a merged run notifies once, keyed by its supervised session and held until the person is back.
  const NOTIFYING = ROSTERS.filter(({ label }) => label === 'terminal' || label === 'desktop')
  NOTIFYING.forEach((roster, index) => {
    test(`@SCN001 #678 a merged run raises one notification naming each merged issue on a ${roster.label} roster`, async ($, on) => {
      const world = engine(on, { interactive: roster.interactive, surfaces: roster.surfaces })
      const session = uuid(41 + index)
      await supervisedRun($, world, roster.interactive, session)
      finish(world, session, 0, ['#638: MERGED and CLOSED', '#639: MERGED and CLOSED'])
      await world.clock.advance(1_000)
      expect(world.notices).toEqual([expect.objectContaining({ text: '#638, #639 merged and closed', title: 'nmg-sdlc', key: session, untilBack: true })])
      expect(world.toasts).toEqual([])
    })
  })

  // @SCN002 #678 (AC2): a stopped run notifies its first stop line without the repeated prefix.
  test('@SCN002 #678 a stopped run raises one notification with its first stop line', async ($, on) => {
    const world = engine(on)
    const session = uuid(43)
    await supervisedRun($, world, true, session)
    finish(world, session, 1, ['/sdlc-execute stopped: verify_failed: #42'])
    await world.clock.advance(1_000)
    expect(world.notices).toEqual([expect.objectContaining({ text: '/sdlc-execute stopped: verify_failed: #42', title: 'nmg-sdlc', key: session, untilBack: true })])
    expect(world.toasts).toEqual([])
  })

  // @SCN003 #678 (AC3): a session with no attached surface, such as a headless run, raises no notification and no toast.
  test('@SCN003 #678 a session whose surface roster is empty raises no notification and no toast', async ($, on) => {
    const world = engine(on, { interactive: false, surfaces: [] })
    const session = uuid(44)
    await supervisedRun($, world, false, session)
    finish(world, session, 0, ['#638: MERGED and CLOSED'])
    await world.clock.advance(1_000)
    expect(world.notices).toEqual([])
    expect(world.toasts).toEqual([])
  })

  // @SCN004 #678 (AC4): a bridge restarted for an already notified session notifies nothing more.
  test('@SCN004 #678 a bridge restarted for an already notified session raises no second notification', async ($, on) => {
    const world = engine(on)
    const session = uuid(45)
    const root = await supervisedRun($, world, true, session)
    finish(world, session, 0, ['#638: MERGED and CLOSED'])
    await world.clock.advance(1_000)
    expect(world.notices).toHaveLength(1)

    // A supervise rerun for the same session starts a new bridge, which finds the same result.json.
    const writesBefore = world.writes.length
    const command = controller(root, `supervise #42 --session ${session}`)
    world.bash.push({ command: controller(root, 'supervise #42'), stdout: `NMG_SDLC_EXECUTE_SESSION: ${session}\n` })
    await $.tool.call({ tool: 'Bash', command, tool_use_id: `supervise-again-${session}` } as never)
    await world.clock.advance(1_000)
    expect(world.writes.slice(writesBefore)).toContain(`${executeDir(session)}/host.json`)
    expect(world.notices).toEqual([expect.objectContaining({ text: '#638 merged and closed', title: 'nmg-sdlc', key: session, untilBack: true })])
    expect(world.toasts).toEqual([])
  })

  // @SCN005 #678 (AC5, FR2): a notification that is refused or rejected shows the same text once as a toast.
  const UNDELIVERED = [
    { label: 'resolves isSent false as "refused"', notify: 'refused' as const },
    { label: 'rejects with a deny', notify: 'denied' as const },
  ]
  UNDELIVERED.forEach(({ label, notify }, index) => {
    test(`@SCN005 #678 a notification that ${label} shows the same text once as a toast`, async ($, on) => {
      const world = engine(on)
      world.notify = notify
      const session = uuid(46 + index)
      await supervisedRun($, world, true, session)
      finish(world, session, 1, ['/sdlc-execute stopped: verify_failed: #42'])
      await world.clock.advance(1_000)
      expect(world.notices).toHaveLength(1)
      expect(world.toasts).toEqual(['/sdlc-execute stopped: verify_failed: #42'])
    })
  })
})

describe('headless runs', () => {
  // AC9: autopilot is removed, so NMG_SDLC_AUTOPILOT=1 no longer lets an interactive command run headless.
  for (const command of ['sdlc-draft-issue', 'sdlc-write-spec']) {
    test(`with NMG_SDLC_AUTOPILOT=1 a headless /${command} still fails closed without rendering`, async ($, on) => {
      const world = engine(on, { interactive: false, env: { NMG_SDLC_AUTOPILOT: '1' } })
      await start($, world, false)
      const result = await run($, world, command, '#5')
      expect(result).toEqual(expect.objectContaining({ text: `Run /${command} in the TUI.`, exitCode: 2 }))
      expect(world.renders).toEqual([])
      expect(world.plans).toEqual([])
      expect(world.prompts).toEqual([])
    })
  }

  test('a backgrounded write-spec merge is left in the background', async ($, on) => {
    const world = engine(on, { interactive: false })
    await start($, world, false)
    const root = await pluginRoot($, world)
    const merge = mergeCommand(root, 9)
    await $.tool.call({ tool: 'Bash', command: merge, run_in_background: true } as never)
    expect(world.bashInputs.at(-1)).toMatchObject({ command: merge, run_in_background: true })
    expect(world.bashInputs.at(-1)).not.toHaveProperty('timeout')
  })
})

describe('stage subagents', () => {
  // The test kit starts no subagent: a spawn is answered as refused here, so these tests verify the registration,
  // the spawn request and the answers the controller gets. A started worker's id, step override and records need
  // a subagent the kit does not start, so they are not asserted here.
  test('a spawn request registers the stage agent and sends its spawn, with no process launch', async ($, on) => {
    const world = engine(on)
    await start($, world)
    const root = await pluginRoot($, world)
    await startExecute($, world, root)
    const session = uuid(1)
    world.files[`${root}/agents/spec-implementer.md`] = AGENT_FILE
    world.files[`${executeDir(session)}/prompt-1.md`] = 'Implement #42 now.'
    writeRequest(world, session, 1, spawnRequest())
    const rendersBefore = world.renders.length
    await supervise($, world, root, session)

    expect(world.registrations).toEqual([{
      name: 'execute-implement',
      description: 'nmg-sdlc implement stage for #42',
      prompt: AGENT_BODY,
      model: 'claude-opus-5-5',
      effort: 'high',
      permissionMode: 'acceptEdits',
      disallowedTools: ['AskUserQuestion', 'EnterPlanMode', 'ExitPlanMode'],
    }])
    // The spawn reaches the engine as the Agent tool's call, in the background, on the stage's agent type.
    expect(world.spawns).toEqual([{
      tool: 'Agent',
      prompt: 'Implement #42 now.',
      description: 'implement #42',
      run_in_background: true,
      subagent_type: 'nmg-sdlc:execute-implement',
      name: 'implement #42',
      cwd: '/project/.worktrees/42',
    }])
    expect(world.renders.length).toBe(rendersBefore)
    expect(response(world, session, 1)).toEqual({
      schemaVersion: 1, session, n: 1, ok: false, deny: 'nmg-sdlc: stage spawn refused: no subagent starts under the test kit',
    })
  })

  test('a null effort is left off the registration', async ($, on) => {
    const world = engine(on)
    await start($, world)
    const root = await pluginRoot($, world)
    await startExecute($, world, root)
    const session = uuid(2)
    world.files[`${root}/agents/spec-implementer.md`] = AGENT_FILE
    world.files[`${executeDir(session)}/prompt-1.md`] = 'Implement #42 now.'
    writeRequest(world, session, 1, spawnRequest({ effort: null }))
    await supervise($, world, root, session)

    expect(world.registrations).toEqual([expect.objectContaining({ name: 'execute-implement', model: 'claude-opus-5-5', permissionMode: 'acceptEdits' })])
    expect(world.registrations[0]).not.toHaveProperty('effort')
  })

  test('a denied spawn, a missing agent file and a rejected registration each answer ok false', async ($, on) => {
    const world = engine(on)
    await start($, world)
    const root = await pluginRoot($, world)
    await startExecute($, world, root)
    const session = uuid(3)
    world.files[`${root}/agents/spec-implementer.md`] = AGENT_FILE
    world.files[`${executeDir(session)}/prompt-1.md`] = 'Implement #42 now.'
    world.spawnDeny = 'the concurrency limit is reached'
    writeRequest(world, session, 1, spawnRequest())
    writeRequest(world, session, 2, spawnRequest({ agent: 'deliverer', name: 'deliver #42', entry: 'deliver', step: 'deliver' }))
    await supervise($, world, root, session)

    expect(response(world, session, 1)).toEqual({
      schemaVersion: 1, session, n: 1, ok: false, deny: 'nmg-sdlc: stage spawn refused: the concurrency limit is reached',
    })
    expect(response(world, session, 2)).toEqual({
      schemaVersion: 1, session, n: 2, ok: false, deny: 'nmg-sdlc: stage agent definition agents/deliverer.md is missing',
    })

    world.spawnDeny = undefined
    world.registerDeny = 'the name execute-implement is taken'
    writeRequest(world, session, 3, spawnRequest())
    await world.clock.advance(1_000)
    expect(response(world, session, 3)).toEqual(expect.objectContaining({ n: 3, ok: false }))
    expect(String(response(world, session, 3)?.deny)).toMatch(/^nmg-sdlc: stage agent registration rejected: .*the name execute-implement is taken/)
    // Only request 1 reached the spawn: request 2's agent file is missing, and request 3 was refused at registration.
    expect(world.spawns).toHaveLength(1)
  })

  test('a worker turn end does not run the main loop handlers: the pending goal waits for the main loop', async ($, on) => {
    const world = engine(on)
    await start($, world)
    const root = await pluginRoot($, world)
    world.sessionModel = 'claude-opus-5-5'
    await run($, world, 'sdlc-execute', '#42')
    const goal = controller(root, 'goal #42')
    world.bash.push({ command: goal, stdout: `${JSON.stringify({ ok: true, issues: [42], condition: 'x' })}\n` })
    await $.tool.call({ tool: 'Bash', command: goal, tool_use_id: 'goal-42' } as never)
    world.plans.length = 0

    await endTurn($, world, { agentId: 'worker-1' })
    expect(world.plans).toEqual([])

    await endTurn($, world)
    expect(world.plans).toEqual([expect.stringMatching(/^\/goal /)])
  })

  test('the first heartbeat is written with the Claude session id when the bridge starts', async ($, on) => {
    const world = engine(on)
    await start($, world)
    const root = await pluginRoot($, world)
    await startExecute($, world, root)
    const session = uuid(7)
    world.files[`${executeDir(session)}/notes.txt`] = ''
    await supervise($, world, root, session)
    expect(JSON.parse(world.files[`${executeDir(session)}/host.json`] ?? 'null'))
      .toEqual({ schemaVersion: 1, claudeSessionId: SESSION_ID, at: expect.any(Number) })
  })

  // The heartbeat is the controller's only sign that the supervising session is alive: after 60 s without one the
  // run ends as `supervising_session_lost`. A bridge pass that waits on an engine call must not hold it back.
  test('the heartbeat keeps being written while a bridge pass waits on an engine call that does not answer', async ($, on) => {
    const world = engine(on)
    await start($, world)
    const root = await pluginRoot($, world)
    await startExecute($, world, root)
    const session = uuid(60)
    const beatAt = () => JSON.parse(world.files[`${executeDir(session)}/host.json`] ?? '{}').at as number | undefined
    world.files[`${executeDir(session)}/notes.txt`] = ''
    await supervise($, world, root, session)
    const first = beatAt()
    expect(first).toEqual(expect.any(Number))

    // The pass that answers this request waits on a spawn that never answers.
    world.files[`${root}/agents/spec-implementer.md`] = AGENT_FILE
    world.files[`${executeDir(session)}/prompt-1.md`] = 'Implement #42 now.'
    world.spawnHangs = true
    writeRequest(world, session, 1, spawnRequest())
    await world.clock.advance(1_000)
    expect(world.spawns).toHaveLength(1)
    expect(response(world, session, 1)).toBeUndefined()

    for (let second = 0; second < 16; second += 1) await world.clock.advance(1_000)
    const second = beatAt()
    expect(second).toBeGreaterThan(first ?? 0)
    for (let elapsed = 0; elapsed < 16; elapsed += 1) await world.clock.advance(1_000)
    expect(beatAt()).toBeGreaterThan(second ?? 0)
  })

  test('a spawn that does not answer is refused after its bound, and the bridge answers the next request', async ($, on) => {
    const world = engine(on)
    await start($, world)
    const root = await pluginRoot($, world)
    await startExecute($, world, root)
    const session = uuid(61)
    world.files[`${root}/agents/spec-implementer.md`] = AGENT_FILE
    world.files[`${executeDir(session)}/prompt-1.md`] = 'Implement #42 now.'
    world.files[`${executeDir(session)}/notes.txt`] = ''
    await supervise($, world, root, session)
    world.spawnHangs = true
    writeRequest(world, session, 1, spawnRequest())
    await world.clock.advance(1_000)
    expect(response(world, session, 1)).toBeUndefined()

    await world.clock.advance(121_000)
    await world.clock.advance(1_000)
    expect(response(world, session, 1)).toEqual({
      schemaVersion: 1, session, n: 1, ok: false,
      deny: 'nmg-sdlc: stage spawn refused: the stage spawn did not answer within 120 seconds',
    })
    writeRequest(world, session, 2, { kind: 'stop', agentId: 'worker-1' })
    await world.clock.advance(1_000)
    expect(response(world, session, 2)).toEqual({ schemaVersion: 1, session, n: 2, ok: true })
  })

  test('a heartbeat write that fails is tried again on the next tick, not after the heartbeat interval', async ($, on) => {
    const world = engine(on)
    await start($, world)
    const root = await pluginRoot($, world)
    await startExecute($, world, root)
    const session = uuid(62)
    world.files[`${executeDir(session)}/notes.txt`] = ''
    world.heartbeatWriteFails = true
    await supervise($, world, root, session)
    await world.clock.advance(1_000)
    expect(world.files[`${executeDir(session)}/host.json`]).toBeUndefined()

    world.heartbeatWriteFails = undefined
    await world.clock.advance(1_000)
    expect(JSON.parse(world.files[`${executeDir(session)}/host.json`] ?? 'null'))
      .toEqual({ schemaVersion: 1, claudeSessionId: SESSION_ID, at: expect.any(Number) })
    // The failed writes did not stop the bridge: it still answers the controller.
    writeRequest(world, session, 1, { kind: 'stop', agentId: 'worker-1' })
    await world.clock.advance(1_000)
    expect(response(world, session, 1)).toEqual({ schemaVersion: 1, session, n: 1, ok: true })
  })

  // The `goal` helper prints the supervise command with its session id, so the call the session's permission review
  // saw is the call that runs: the hooks module changes nothing in it and bridges the session it names.
  test('the supervise command the goal helper prints runs exactly as written and its session is bridged', async ($, on) => {
    const world = engine(on)
    await start($, world)
    const root = await pluginRoot($, world)
    await startExecute($, world, root)
    const session = uuid(63)
    const command = controller(root, `supervise --session ${session} "#42" --check-in-seconds 60`)
    world.files[`${executeDir(session)}/notes.txt`] = ''
    world.bash.push({ command: controller(root, 'supervise "#42" --check-in-seconds 60'), stdout: '', backgroundTaskId: 'task-63', timedOutAfterMs: 120000 })
    world.seen.length = 0
    world.bashInputs.length = 0
    await $.tool.call({ tool: 'Bash', command, tool_use_id: 'supervise-as-printed' } as never)
    expect(world.seen).toEqual([command])
    expect(world.bashInputs[0]?.command).toBe(command)
    expect(JSON.parse(world.files[`${executeDir(session)}/host.json`] ?? 'null'))
      .toEqual({ schemaVersion: 1, claudeSessionId: SESSION_ID, at: expect.any(Number) })
  })

  test('an append request appends guidance to a worker, and a denied append is sent instead', async ($, on) => {
    const world = engine(on)
    await start($, world)
    const root = await pluginRoot($, world)
    await startExecute($, world, root)
    const session = uuid(8)
    world.files[`${executeDir(session)}/notes.txt`] = ''
    await supervise($, world, root, session)

    writeRequest(world, session, 2, { kind: 'append', agentId: 'worker-1', text: 'Use the parser helper.' })
    await world.clock.advance(1_000)
    expect(response(world, session, 2)).toEqual({ schemaVersion: 1, session, n: 2, ok: true })
    expect(world.appended).toEqual([expect.objectContaining({
      agentId: 'worker-1',
      message: { type: 'user', content: [{ type: 'text', text: 'Use the parser helper.' }] },
    })])

    world.appendDeny = true
    writeRequest(world, session, 3, { kind: 'append', agentId: 'worker-1', text: 'Stop and report.' })
    await world.clock.advance(1_000)
    expect(response(world, session, 3)).toEqual({ schemaVersion: 1, session, n: 3, ok: true })
    // The send's address reaches the engine as the agent id.
    expect(world.sends).toEqual([{ to: 'worker-1', text: 'Stop and report.' }])

    world.sendDelivered = false
    writeRequest(world, session, 4, { kind: 'append', agentId: 'worker-1', text: 'One more thing.' })
    await world.clock.advance(1_000)
    expect(response(world, session, 4)).toEqual({ schemaVersion: 1, session, n: 4, ok: false, deny: 'the agent is not running' })
  })

  // #638 AC5: a stage worker's stop is confirmed on every roster the engine can report. The kit starts no subagent, so
  // the worker is one the test lists as running, as the stop test below does.
  for (const roster of ROSTERS) {
    test(`@SCN005 a stop request is confirmed on a ${roster.label} roster`, async ($, on) => {
      const world = engine(on, { interactive: roster.interactive, surfaces: roster.surfaces })
      await start($, world, roster.interactive)
      const root = await pluginRoot($, world)
      await startExecute($, world, root)
      const session = uuid(3)
      await supervise($, world, root, session)
      world.agents['worker-1'] = 'running'
      writeRequest(world, session, 1, { kind: 'stop', agentId: 'worker-1' })
      await world.clock.advance(1_000)
      expect(world.stops).toEqual(['worker-1'])
      expect(response(world, session, 1)).toEqual({ schemaVersion: 1, session, n: 1, ok: true })
      expect(world.agents['worker-1']).toBe('killed')
    })
  }

  // #638 AC4: the hooks-level stop marks the finished worker's agent record stopped. The kit starts no subagent, so the
  // worker's record is the one its spawn would have written in the session directory, and the list shows it running.
  test('@SCN004 a stop of a finished stage worker sets stopped true on its agent record', async ($, on) => {
    const world = engine(on)
    await start($, world)
    const root = await pluginRoot($, world)
    await startExecute($, world, root)
    const session = uuid(31)
    const recordPath = `${executeDir(session)}/agent-worker-31.json`
    world.files[recordPath] = JSON.stringify({ ...emptyAgentRecord('worker-31', 0), status: 'running' })
    await supervise($, world, root, session)
    world.agents['worker-31'] = 'running'

    writeRequest(world, session, 1, { kind: 'stop', agentId: 'worker-31' })
    await world.clock.advance(1_000)
    expect(world.stops).toEqual(['worker-31'])
    expect(response(world, session, 1)).toEqual({ schemaVersion: 1, session, n: 1, ok: true })
    expect(JSON.parse(world.files[recordPath] ?? '{}')).toEqual(expect.objectContaining({ status: 'killed', stopped: true }))
    // A stop of an id with no record creates none.
    writeRequest(world, session, 2, { kind: 'stop', agentId: 'worker-unknown' })
    await world.clock.advance(1_000)
    expect(world.files[`${executeDir(session)}/agent-worker-unknown.json`]).toBeUndefined()
  })

  test('a stop request calls TaskStop, reports the worker killed, and denies its later tool calls', async ($, on) => {
    const world = engine(on)
    await start($, world)
    const root = await pluginRoot($, world)
    await startExecute($, world, root)
    const session = uuid(9)
    world.files[`${executeDir(session)}/notes.txt`] = ''
    await supervise($, world, root, session)

    world.agents['worker-1'] = 'running'
    writeRequest(world, session, 2, { kind: 'stop', agentId: 'worker-1' })
    await world.clock.advance(1_000)
    expect(world.stops).toEqual(['worker-1'])
    expect(response(world, session, 2)).toEqual({ schemaVersion: 1, session, n: 2, ok: true })

    world.seen.length = 0
    const denied = await $.tool.call({ tool: 'Bash', command: 'ls', agentId: 'worker-1' } as never)
    expect(denied).toEqual(expect.objectContaining({ deny: STOP_DENIAL }))
    expect(world.seen).toEqual([])
  })

  test('@SCN001 a stop of a worker still running after TaskStop answers ok false', async ($, on) => {
    const world = engine(on)
    await start($, world)
    const root = await pluginRoot($, world)
    await startExecute($, world, root)
    const session = uuid(10)
    world.files[`${executeDir(session)}/notes.txt`] = ''
    await supervise($, world, root, session)

    world.agents['worker-1'] = 'running'
    world.stopStatus = 'running'
    writeRequest(world, session, 2, { kind: 'stop', agentId: 'worker-1' })
    await world.clock.advance(1_000)
    expect(response(world, session, 2)).toEqual({
      schemaVersion: 1, session, n: 2, ok: false, deny: 'nmg-sdlc: stop not confirmed for worker-1: status running',
    })
  })

  // @SCN001 (AC1): only a listed status or an absent listing confirms a stop; a failed list read does not.
  test('@SCN001 a stop whose agent list read fails answers ok false with status unknown', async ($, on) => {
    const world = engine(on)
    await start($, world)
    const root = await pluginRoot($, world)
    await startExecute($, world, root)
    const session = uuid(19)
    world.files[`${executeDir(session)}/notes.txt`] = ''
    await supervise($, world, root, session)

    world.agents['worker-1'] = 'running'
    world.stopStatus = 'running'
    world.listFails = true
    writeRequest(world, session, 2, { kind: 'stop', agentId: 'worker-1' })
    await world.clock.advance(1_000)
    expect(response(world, session, 2)).toEqual({
      schemaVersion: 1, session, n: 2, ok: false, deny: 'nmg-sdlc: stop not confirmed for worker-1: status unknown',
    })
  })

  // @SCN001 (AC1): a worker that has written its handoff and settled is already stopped.
  test('@SCN001 a stop of an idle or no longer listed worker is confirmed, and its later calls stay denied', async ($, on) => {
    const world = engine(on)
    await start($, world)
    const root = await pluginRoot($, world)
    await startExecute($, world, root)
    const session = uuid(12)
    world.files[`${executeDir(session)}/notes.txt`] = ''
    await supervise($, world, root, session)

    world.agents['worker-idle'] = 'idle'
    writeRequest(world, session, 2, { kind: 'stop', agentId: 'worker-idle' })
    writeRequest(world, session, 3, { kind: 'stop', agentId: 'worker-gone' })
    await world.clock.advance(1_000)
    expect(world.stops).toEqual(['worker-idle', 'worker-gone'])
    expect(world.agents).toEqual({ 'worker-idle': 'idle' })
    expect(response(world, session, 2)).toEqual({ schemaVersion: 1, session, n: 2, ok: true })
    expect(response(world, session, 3)).toEqual({ schemaVersion: 1, session, n: 3, ok: true })

    world.seen.length = 0
    for (const agentId of ['worker-idle', 'worker-gone']) {
      expect(await $.tool.call({ tool: 'Bash', command: 'ls', agentId } as never)).toEqual(expect.objectContaining({ deny: STOP_DENIAL }))
    }
    writeRequest(world, session, 4, { kind: 'send', agentId: 'worker-idle', text: 'Continue.' })
    await world.clock.advance(1_000)
    expect(response(world, session, 4)).toEqual({ schemaVersion: 1, session, n: 4, ok: false, deny: STOP_DENIAL })
    expect(world.seen).toEqual([])
    expect(world.sends).toEqual([])
  })

  // @SCN002 (AC2): a supervise rerun the engine moves to the background prints no session line, yet is bridged.
  test('@SCN002 a backgrounded supervise rerun after a finished session is bridged under the session the hooks module named', async ($, on) => {
    const world = engine(on)
    await start($, world)
    const root = await pluginRoot($, world)
    await startExecute($, world, root)
    const finished = uuid(13)
    world.files[`${executeDir(finished)}/result.json`] = '{"status":1}'
    await supervise($, world, root, finished)

    const command = controller(root, 'supervise #42 --check-in-seconds 60')
    world.bash.push({ command, stdout: '', backgroundTaskId: 'task-9', timedOutAfterMs: 120000 })
    await $.tool.call({ tool: 'Bash', command, tool_use_id: 'supervise-rerun' } as never)
    const ran = world.seen.at(-1) ?? ''
    const session = /supervise --session ([0-9a-f-]{36}) #42 --check-in-seconds 60$/.exec(ran)?.[1] ?? ''
    expect(session).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/)
    expect(session).not.toBe(finished)

    // Until supervise creates the directory, the bridge waits and writes nothing into it.
    await world.clock.advance(5_000)
    expect(world.writes.filter((path) => path.startsWith(`${executeDir(session)}/`))).toEqual([])

    world.files[`${root}/agents/spec-implementer.md`] = AGENT_FILE
    world.files[`${executeDir(session)}/prompt-1.md`] = 'Implement #42 now.'
    writeRequest(world, session, 1, spawnRequest())
    await world.clock.advance(1_000)
    expect(JSON.parse(world.files[`${executeDir(session)}/host.json`] ?? 'null'))
      .toEqual({ schemaVersion: 1, claudeSessionId: SESSION_ID, at: expect.any(Number) })
    expect(world.spawns).toHaveLength(1)
    expect(response(world, session, 1)).toEqual(expect.objectContaining({ session, n: 1 }))
  })

  test('@SCN002 a supervise session directory still missing after the heartbeat window ends its bridge', async ($, on) => {
    const world = engine(on)
    await start($, world)
    const root = await pluginRoot($, world)
    await startExecute($, world, root)
    const command = controller(root, 'supervise #42')
    world.bash.push({ command, stdout: '', backgroundTaskId: 'task-10', timedOutAfterMs: 120000 })
    await $.tool.call({ tool: 'Bash', command, tool_use_id: 'supervise-missing' } as never)
    const session = /supervise --session ([0-9a-f-]{36}) #42$/.exec(world.seen.at(-1) ?? '')?.[1] ?? ''
    expect(session).not.toBe('')

    await world.clock.advance(61_000)
    world.files[`${executeDir(session)}/notes.txt`] = ''
    writeRequest(world, session, 1, { kind: 'stop', agentId: 'worker-1' })
    await world.clock.advance(1_000)
    expect(world.files[`${executeDir(session)}/host.json`]).toBeUndefined()
    expect(response(world, session, 1)).toBeUndefined()
  })

  // @SCN002 (AC2): only the supervising session's own supervise call is named in advance; nothing else rebinds.
  test('@SCN002 a command that only mentions supervise, or a stage subagent\'s supervise call, leaves the command and the live bridge unchanged', async ($, on) => {
    const world = engine(on)
    await start($, world)
    const root = await pluginRoot($, world)
    await startExecute($, world, root)
    const live = uuid(14)
    world.files[`${executeDir(live)}/notes.txt`] = ''
    await supervise($, world, root, live)

    const search = 'grep -rn "sdlc-execute.mjs supervise" README.md'
    const echoed = `echo "${controller(root, 'supervise #42')}"`
    // A shell separator inside a quoted string is no command boundary.
    const quoted = `echo "a; node ${root}/scripts/sdlc-execute.mjs supervise"`
    const message = `git commit -m "fix: x; node ${root}/scripts/sdlc-execute.mjs supervise #42"`
    const subagent = controller(root, 'supervise #42')
    const commands = [search, echoed, quoted, message]
    world.bash.push(...commands.map(command => ({ command, stdout: '' })), { command: subagent, stdout: '' })
    world.seen.length = 0
    for (const command of commands) await $.tool.call({ tool: 'Bash', command, tool_use_id: 'mention' } as never)
    await $.tool.call({ tool: 'Bash', command: subagent, tool_use_id: 'subagent', agentId: 'worker-7' } as never)
    expect(world.seen).toEqual([...commands, subagent])

    writeRequest(world, live, 2, { kind: 'stop', agentId: 'worker-1' })
    await world.clock.advance(1_000)
    expect(response(world, live, 2)).toEqual({ schemaVersion: 1, session: live, n: 2, ok: true })
  })

  // @SCN002 (AC2): a supervise call that starts no session leaves the earlier session bridged.
  test('@SCN002 a supervise call refused in the foreground with no session line keeps the earlier session bridged', async ($, on) => {
    const world = engine(on)
    await start($, world)
    const root = await pluginRoot($, world)
    await startExecute($, world, root)
    const live = uuid(15)
    world.files[`${executeDir(live)}/notes.txt`] = ''
    await supervise($, world, root, live)
    writeRequest(world, live, 2, { kind: 'stop', agentId: 'worker-1' })
    await world.clock.advance(1_000)

    const command = controller(root, 'supervise --bogus #42')
    world.bash.push({ command, stdout: 'Usage: sdlc-execute.mjs supervise [--session UUID] [#N ...]', isError: true })
    await $.tool.call({ tool: 'Bash', command, tool_use_id: 'supervise-refused' } as never)
    expect(world.seen.at(-1)).toMatch(/supervise --session [0-9a-f-]{36} --bogus #42$/)

    writeRequest(world, live, 3, { kind: 'stop', agentId: 'worker-2' })
    await world.clock.advance(1_000)
    expect(response(world, live, 2)).toEqual({ schemaVersion: 1, session: live, n: 2, ok: true })
    expect(response(world, live, 3)).toEqual({ schemaVersion: 1, session: live, n: 3, ok: true })
    expect(world.stops).toEqual(['worker-1', 'worker-2'])
  })

  // @SCN002 (AC2): a supervise call the engine denies starts no session, so the earlier session stays bridged.
  test('@SCN002 a supervise call the engine denies keeps the earlier session bridged', async ($, on) => {
    const world = engine(on)
    await start($, world)
    const root = await pluginRoot($, world)
    await startExecute($, world, root)
    const live = uuid(16)
    world.files[`${executeDir(live)}/notes.txt`] = ''
    await supervise($, world, root, live)

    const command = controller(root, 'supervise #42 --check-in-seconds 60')
    world.bash.push({ command, stdout: '', deny: 'denied by permission rule' })
    const ran = await $.tool.call({ tool: 'Bash', command, tool_use_id: 'supervise-denied' } as never)
    expect(ran).toEqual(expect.objectContaining({ deny: 'denied by permission rule' }))

    writeRequest(world, live, 2, { kind: 'stop', agentId: 'worker-1' })
    await world.clock.advance(1_000)
    expect(response(world, live, 2)).toEqual({ schemaVersion: 1, session: live, n: 2, ok: true })
  })

  // @SCN002 (AC2): until a backgrounded supervise call creates its session, the earlier session is still serviced.
  test('@SCN002 a backgrounded supervise call that never creates its session leaves the earlier session bridged throughout', async ($, on) => {
    const world = engine(on)
    await start($, world)
    const root = await pluginRoot($, world)
    await startExecute($, world, root)
    const live = uuid(17)
    world.files[`${executeDir(live)}/notes.txt`] = ''
    await supervise($, world, root, live)

    const command = controller(root, 'supervise #42')
    world.bash.push({ command, stdout: '', backgroundTaskId: 'task-11', timedOutAfterMs: 120000 })
    await $.tool.call({ tool: 'Bash', command, tool_use_id: 'supervise-lost' } as never)
    const named = /supervise --session ([0-9a-f-]{36}) #42$/.exec(world.seen.at(-1) ?? '')?.[1] ?? ''
    expect(named).not.toBe('')

    writeRequest(world, live, 2, { kind: 'stop', agentId: 'worker-1' })
    await world.clock.advance(1_000)
    expect(response(world, live, 2)).toEqual({ schemaVersion: 1, session: live, n: 2, ok: true })
    await world.clock.advance(61_000)
    writeRequest(world, live, 3, { kind: 'stop', agentId: 'worker-2' })
    await world.clock.advance(1_000)
    expect(response(world, live, 3)).toEqual({ schemaVersion: 1, session: live, n: 3, ok: true })
    expect(world.files[`${executeDir(named)}/host.json`]).toBeUndefined()
  })

  // @SCN002 (AC2): every spelling of the supervising session's supervise call is bridged.
  test('@SCN002 a supervise call with leading space, env assignments, node flags or a node path is named, and a form that cannot be named is bound from its session line', async ($, on) => {
    const world = engine(on)
    await start($, world)
    const root = await pluginRoot($, world)
    await startExecute($, world, root)
    const script = `"${root}/scripts/sdlc-execute.mjs"`
    const forms = [
      `  node ${script} supervise #42`,
      `env NMG_X=1 node ${script} supervise #42`,
      `node --no-warnings ${script} supervise #42`,
      `/usr/local/bin/node ${script} supervise #42`,
      `cd /project && "/opt/node 20/bin/node" ${script} supervise #42`,
    ]
    world.bash.push(...forms.map(command => ({ command, stdout: '' })))
    for (const command of forms) {
      await $.tool.call({ tool: 'Bash', command, tool_use_id: 'form' } as never)
      const ran = world.seen.at(-1) ?? ''
      expect(ran).toMatch(/ supervise --session [0-9a-f-]{36} #42$/)
      expect(ran.replace(/ --session [0-9a-f-]{36}/, '')).toBe(command)
    }

    // A node flag with a separate value hides the script from the matcher; the printed session line binds it.
    const unnamed = `node -r ./preload.mjs ${script} supervise #42`
    const printed = uuid(18)
    world.files[`${executeDir(printed)}/notes.txt`] = ''
    world.bash.push({ command: unnamed, stdout: `NMG_SDLC_EXECUTE_SESSION: ${printed}\n` })
    await $.tool.call({ tool: 'Bash', command: unnamed, tool_use_id: 'unnamed' } as never)
    expect(world.seen.at(-1)).toBe(unnamed)
    writeRequest(world, printed, 1, { kind: 'stop', agentId: 'worker-1' })
    await world.clock.advance(1_000)
    expect(response(world, printed, 1)).toEqual({ schemaVersion: 1, session: printed, n: 1, ok: true })
  })

  // The kit starts no subagent, so the module's worker map stays empty; this drives the record transitions the
  // module's tool.call, turn.complete and turn.step hooks apply to a worker, with the Bash result the engine returns.
  test('a stage worker\'s backgrounded Bash call is recorded, kept through its turn end, and cleared on its next turn', async ($, on) => {
    const world = engine(on)
    await start($, world)
    world.bash.push({ command: 'npm test', stdout: '', backgroundTaskId: 'task-7', timedOutAfterMs: 120000 })
    const backgrounded = await $.tool.call({ tool: 'Bash', command: 'npm test', agentId: 'worker-7' } as never)
    const foreground = await $.tool.call({ tool: 'Bash', command: 'git status', agentId: 'worker-7' } as never)
    const taskId = backgroundTaskOf('Bash', (backgrounded as unknown as { result?: unknown }).result)
    expect(taskId).toBe('task-7')
    expect(backgroundTaskOf('Bash', (foreground as unknown as { result?: unknown }).result)).toBeNull()
    expect(backgroundTaskOf('Read', { backgroundTaskId: 'task-7' })).toBeNull()

    let record = recordStepStart(emptyAgentRecord('worker-7', 1_000), 1_000)
    record = recordToolCall(record, { tool: 'Bash', input: { command: 'npm test' }, at: 2_000 })
    record = recordBackgroundStart(record, { taskId: String(taskId), command: 'npm test', at: 2_000 })
    expect(record.background).toEqual([{ taskId: 'task-7', command: expect.stringContaining('npm test'), startedAt: 2_000 }])
    // A step while the worker is still running keeps the command tracked.
    record = recordStepStart(record, 3_000)
    expect(record.background).toHaveLength(1)

    // The worker settles with its command still running: the entry stays, and a check-in names it.
    record = recordTurnEnd(record, { reason: 'answer', status: 'idle', at: 4_000 })
    expect(record).toMatchObject({ status: 'idle', background: [expect.objectContaining({ taskId: 'task-7' })] })
    expect(activityRecord(record, 64_000).background).toEqual({ command: expect.stringContaining('npm test'), elapsedSeconds: 62 })

    // Its next turn ends the background commands it was tracking.
    record = recordStepStart(record, 70_000)
    expect(record).toMatchObject({ status: 'running', background: [], lastActivityAt: 70_000 })
    expect(activityRecord(record, 71_000).background).toBeNull()
  })

  test('an undelivered report is not announced while the main loop is mid-turn', async ($, on) => {
    const world = engine(on)
    await start($, world)
    const root = await pluginRoot($, world)
    await startExecute($, world, root)
    const session = uuid(11)
    world.files[`${executeDir(session)}/report-1.json`] = '{"schemaVersion":1,"seq":1}'

    await step($, world)
    await supervise($, world, root, session)
    await world.clock.advance(10_000)
    await world.clock.advance(10_000)
    expect(world.prompts).toEqual([])
  })
})

describe('plugin-root materialization', () => {
  test('Bash commands and Read paths reach the engine with the plugin path', async ($, on) => {
    const world = engine(on)
    await start($, world)
    await $.tool.call({ tool: 'Bash', command: `node ${ROOT_TOKEN}/scripts/sdlc-status.mjs --json` })
    await $.tool.call({ tool: 'Bash', command: 'node "${NMG_SDLC_PLUGIN_ROOT}/scripts/exercise-claude.mjs" --cwd .' })
    await $.tool.call({ tool: 'Bash', command: 'node scripts/check.mjs' })
    const seen = world.seen
    expect(seen[0]).toMatch(/^node "\/.+\/scripts\/sdlc-status\.mjs" --json$/)
    expect(seen[1]).toMatch(/^node "\/.+\/scripts\/exercise-claude\.mjs" --cwd \.$/)
    expect(seen[2]).toBe('node scripts/check.mjs')
    expect(seen.join('\n')).not.toContain('plugin-root')
    expect(seen.join('\n')).not.toContain('NMG_SDLC_PLUGIN_ROOT')

    const read = await $.tool.call({ tool: 'Read', file_path: `${ROOT_TOKEN}/references/claude-code-tooling.md` })
    expect(JSON.stringify(read)).not.toContain(ROOT_TOKEN)
  })

  test('Glob and Grep paths reach the engine with the plugin path', async ($, on) => {
    const world = engine(on)
    const paths: Record<string, string[]> = { Glob: [], Grep: [] }
    for (const tool of ['Glob', 'Grep'] as const) {
      on('tool.call', { tool } as never, ((_: unknown, e: { path?: string }) => {
        paths[tool].push(String(e.path))
        return { result: { type: 'text', text: '' } }
      }) as never)
    }
    await start($, world)
    await $.tool.call({ tool: 'Grep', pattern: 'x', path: `${ROOT_TOKEN}/workflows` } as never)
    await $.tool.call({ tool: 'Glob', pattern: '**/*.md', path: `${ROOT_TOKEN}/workflows` } as never)
    await $.tool.call({ tool: 'Grep', pattern: 'x', path: '/abs/workflows' } as never)
    expect(paths.Grep[0]).toMatch(/^\/.+\/workflows$/)
    expect(paths.Glob[0]).toMatch(/^\/.+\/workflows$/)
    expect(paths.Grep[0]).not.toContain(ROOT_TOKEN)
    expect(paths.Glob[0]).not.toContain(ROOT_TOKEN)
    expect(paths.Grep[1]).toBe('/abs/workflows')
  })
})

describe('write-spec continuation', () => {
  test('a merged publication submits one plan-mode Continue prompt after the turn ends', async ($, on) => {
    const world = engine(on)
    await start($, world)
    await run($, world, 'sdlc-write-spec', '#400')
    await $.tool.call({ tool: 'Bash', command: 'node "<plugin-root>/scripts/sdlc-status.mjs"' })
    const root = /^node "(.+)\/scripts\//.exec(world.seen.at(-1) ?? '')?.[1] ?? ''
    world.plans.length = 0
    world.prompts.length = 0

    world.bash.push(
      { command: mergeCommand(root, 400), stdout: '{"ok":true,"merged":true,"pr":401,"issue":400,"dir":"specs/400-slug-400"}' },
      { command: mergeCommand(root, 401), stdout: '{"ok":false,"reasonCode":"pr_merge_failed"}', isError: true },
      { command: mergeCommand(root, 403), stdout: '{"merged":true' },
      { command: mergeCommand(root, 402), stdout: 'Exit code 1\n{"ok":false,"reasonCode":"default_checkout_failed","merged":true,"pr":403,"issue":402,"dir":"specs/402-slug-402"}', isError: true },
    )
    await $.tool.call({ tool: 'Bash', command: mergeCommand(root, 400), tool_use_id: 'p400' } as never)
    await $.tool.call({ tool: 'Bash', command: mergeCommand(root, 400), tool_use_id: 'p400' } as never)
    await $.tool.call({ tool: 'Bash', command: mergeCommand(root, 401), tool_use_id: 'f401' } as never)
    await $.tool.call({ tool: 'Bash', command: mergeCommand(root, 403), tool_use_id: 'm403' } as never)
    await $.tool.call({ tool: 'Bash', command: `${mergeCommand(root, 400)} && echo done`, tool_use_id: 'x400' } as never)
    await endTurn($, world, { agentId: 'sub-agent' })
    expect(world.prompts).toEqual([])

    await endTurn($, world)
    expect(world.plans).toEqual(['/plan'])
    expect(world.prompts).toHaveLength(1)
    expect(world.prompts[0]?.text).toContain('published[] = [{"issue":400,"slug":"slug-400"}]')
    expect(world.prompts[0]?.asUser).toBe(true)

    await endTurn($, world)
    expect(world.prompts).toHaveLength(1)

    await $.tool.call({ tool: 'Bash', command: mergeCommand(root, 402), tool_use_id: 'p402' } as never)
    await endTurn($, world)
    expect(world.prompts).toHaveLength(2)
    expect(world.prompts[1]?.text).toContain('"issue":400')
    expect(world.prompts[1]?.text).toContain('"issue":402')
  })

  test('a draft in the prompt box keeps the continuation pending until a later empty turn end', async ($, on) => {
    const world = engine(on)
    await start($, world)
    await run($, world, 'sdlc-write-spec')
    await $.tool.call({ tool: 'Bash', command: 'node "<plugin-root>/scripts/sdlc-status.mjs"' })
    const root = /^node "(.+)\/scripts\//.exec(world.seen.at(-1) ?? '')?.[1] ?? ''
    world.prompts.length = 0
    world.bash.push({ command: mergeCommand(root, 420), stdout: '{"ok":true,"merged":true,"pr":421,"issue":420,"dir":"specs/420-slug-420"}' })
    await $.tool.call({ tool: 'Bash', command: mergeCommand(root, 420), tool_use_id: 'p420' } as never)

    world.draft = 'my draft'
    await endTurn($, world)
    expect(world.prompts).toEqual([])
    expect(world.toasts.at(-1)).toContain('NMG SDLC: write-spec published #420;')

    world.draft = ''
    await endTurn($, world)
    expect(world.prompts).toHaveLength(1)
    expect(world.prompts[0]?.text).toContain('"issue":420')
  })
})

// #784: a decision-card write-spec render (`/sdlc-run write-spec`) is not a hooks-started run, so its merged
// publications get no Continue prompt, plan mode or toast; a typed /sdlc-write-spec run keeps its Continue.
describe('write-spec decision-card runs (#784)', () => {
  const decisionCardRender = (root: string) =>
    `node "${root}/scripts/sdlc-render-prompt.mjs" --consumer sdlc-write-spec --project "${CWD}" --gates decision-cards`

  for (const [earlier, typedRun] of [['no typed /sdlc-write-spec run', false], ['an earlier typed /sdlc-write-spec run', true]] as const) {
    test(`@SCN001 #784 a merged publication after a decision-card render enters no plan mode, submits no Continue and shows no toast with ${earlier}`, async ($, on) => {
      const world = engine(on)
      await start($, world)
      if (typedRun) {
        // A draft in the prompt box leaves the typed run's Continue pending, so the band names it until the render.
        await run($, world, 'sdlc-write-spec', '#460')
        await publish($, world, 460)
        world.draft = 'my draft'
        await endTurn($, world)
        expect(await bandRows($)).toEqual(['nmg-sdlc: write-spec published #460; the Continue picker opens when the prompt box is empty'])
        world.draft = ''
      }
      const root = await pluginRoot($, world)
      await $.tool.call({ tool: 'Bash', command: decisionCardRender(root) } as never)
      expect(await bandRows($)).toEqual([])
      world.plans.length = 0
      world.prompts.length = 0
      world.toasts.length = 0
      world.enterPlanCalls = 0
      await publish($, world, 470)
      await endTurn($, world)
      expect(world.plans).toEqual([])
      expect(world.enterPlanCalls).toBe(0)
      expect(world.prompts).toEqual([])
      expect(world.toasts.filter((text) => text.includes('write-spec published'))).toEqual([])
    })
  }

  test('@SCN002 #784 a typed /sdlc-write-spec run still submits one Continue prompt in plan mode after its merge', async ($, on) => {
    const world = engine(on)
    await start($, world)
    await run($, world, 'sdlc-write-spec', '#784')
    world.plans.length = 0
    world.prompts.length = 0
    await publish($, world, 784)
    await endTurn($, world)
    expect(world.plans).toEqual(['/plan'])
    expect(world.prompts).toHaveLength(1)
    expect(world.prompts[0]?.text).toContain('published[] = [{"issue":784,"slug":"slug-784"}]')
    expect(world.prompts[0]?.asUser).toBe(true)
  })
})

describe('write-spec Finished', () => {
  test('a Finished answer approves the reply\'s own ExitPlanMode, once', async ($, on) => {
    const world = engine(on)
    await start($, world)
    await run($, world, 'sdlc-write-spec')
    expect(await $.classic.PermissionRequest({ tool_name: 'ExitPlanMode', tool_input: {} })).toEqual({})

    await ask($, FINISHED)
    // Claude Code dismisses a plan approval only for an allow that carries the input back.
    expect(await $.classic.PermissionRequest({ tool_name: 'ExitPlanMode', tool_input: { plan: '# Spec' } }))
      .toEqual({ decision: { behavior: 'allow', updatedInput: { plan: '# Spec' } } })
    expect(await $.classic.PermissionRequest({ tool_name: 'ExitPlanMode', tool_input: {} })).toEqual({})
  })

  test('non-Finished answers and other commands never approve ExitPlanMode', async ($, on) => {
    const world = engine(on)
    await start($, world)
    await run($, world, 'sdlc-write-spec')
    for (const answer of ['Continue', '#12', `${FINISHED} please`]) {
      await ask($, answer)
      expect(await $.classic.PermissionRequest({ tool_name: 'ExitPlanMode', tool_input: {} })).toEqual({})
    }
    await ask($, FINISHED)
    await ask($, 'Continue')
    expect(await $.classic.PermissionRequest({ tool_name: 'ExitPlanMode', tool_input: {} })).toEqual({})

    await run($, world, 'sdlc-draft-issue')
    await ask($, FINISHED)
    expect(await $.classic.PermissionRequest({ tool_name: 'ExitPlanMode', tool_input: {} })).toEqual({})
  })

  test('a Finished reply that ends without ExitPlanMode is asked once, then warned', async ($, on) => {
    const world = engine(on)
    await start($, world)
    await run($, world, 'sdlc-write-spec')
    world.prompts.length = 0
    await ask($, FINISHED)
    await endTurn($, world)
    expect(world.prompts).toEqual([{ text: 'write-spec Finished: call ExitPlanMode now as your only action, with no other output.' }])
    await endTurn($, world)
    expect(world.prompts).toHaveLength(1)
    expect(world.toasts.at(-1)).toBe('NMG SDLC: write-spec finished, but plan mode is still active; Shift+Tab exits it.')
  })

  test('an interrupted Finished reply does not prompt', async ($, on) => {
    const world = engine(on)
    await start($, world)
    await run($, world, 'sdlc-write-spec')
    world.prompts.length = 0
    await ask($, FINISHED)
    await endTurn($, world, { isAborted: true, reason: 'aborted' })
    expect(world.prompts).toEqual([])
  })
})

// #638 AC8 and the write-spec Continue: the toast-raising paths and the Continue reach the same outcome on a terminal
// roster and on a Claude Desktop roster whose session reported isInteractive false; with no surface the Continue waits.
describe('write-spec on terminal and desktop rosters (#638)', () => {
  const DUAL = ROSTERS.filter(({ label }) => label === 'terminal' || label === 'desktop')

  for (const roster of DUAL) {
    test(`@SCN008 the pending-continuation notice reaches the same outcome on a ${roster.label} roster`, async ($, on) => {
      const world = engine(on, { interactive: roster.interactive, surfaces: roster.surfaces })
      await start($, world, roster.interactive)
      await run($, world, 'sdlc-write-spec')
      world.prompts.length = 0
      world.plans.length = 0
      await publish($, world, 430)
      world.draft = 'my draft'
      await endTurn($, world)
      expect(world.plans).toEqual([])
      expect(world.prompts).toEqual([])
      expect(world.toasts.at(-1)).toContain('NMG SDLC: write-spec published #430;')
    })

    test(`@SCN008 the Finished exit warning reaches the same outcome on a ${roster.label} roster`, async ($, on) => {
      const world = engine(on, { interactive: roster.interactive, surfaces: roster.surfaces })
      await start($, world, roster.interactive)
      await run($, world, 'sdlc-write-spec')
      world.prompts.length = 0
      await ask($, FINISHED)
      await endTurn($, world)
      await endTurn($, world)
      expect(world.prompts).toEqual([{ text: 'write-spec Finished: call ExitPlanMode now as your only action, with no other output.' }])
      expect(world.toasts.at(-1)).toBe('NMG SDLC: write-spec finished, but plan mode is still active; Shift+Tab exits it.')
    })
  }

  for (const roster of DUAL) {
    test(`@SCN001 a merged publication submits the plan-mode Continue on a ${roster.label} roster`, async ($, on) => {
      const world = engine(on, { interactive: roster.interactive, surfaces: roster.surfaces })
      await start($, world, roster.interactive)
      await run($, world, 'sdlc-write-spec', '#440')
      world.plans.length = 0
      world.prompts.length = 0
      await publish($, world, 440)
      await endTurn($, world)
      expect(world.plans).toEqual(['/plan'])
      expect(world.prompts).toHaveLength(1)
      expect(world.prompts[0]?.text).toContain('published[] = [{"issue":440,"slug":"slug-440"}]')
    })
  }

  test('@SCN003 with no attached surface a merged publication keeps the Continue pending and shows the notice', async ($, on) => {
    const world = engine(on, { interactive: true })
    await start($, world)
    await run($, world, 'sdlc-write-spec', '#450')
    world.plans.length = 0
    world.prompts.length = 0
    await publish($, world, 450)
    world.surfaces = []
    await endTurn($, world)
    expect(world.plans).toEqual([])
    expect(world.prompts).toEqual([])
    expect(world.toasts.at(-1)).toContain('NMG SDLC: write-spec published #450;')

    world.surfaces = ['desktop']
    await endTurn($, world)
    expect(world.plans).toEqual(['/plan'])
    expect(world.prompts).toHaveLength(1)
  })
})

describe('plan and question gates', () => {
  // AC9: NMG_SDLC_AUTOPILOT is not read; every plan and question goes to the person.
  for (const [label, env] of [['without', {}], ['with', { NMG_SDLC_AUTOPILOT: '1' }]] as const) {
    test(`${label} NMG_SDLC_AUTOPILOT=1, questions, plans and plan entry go to the person`, async ($, on) => {
      const world = engine(on, { env })
      await start($, world)
      const questions = [{ question: 'Which kind?', header: 'Kind', multiSelect: false, options: [{ label: 'Bug', description: '' }, { label: 'Feature (Recommended)', description: '' }] }]
      expect(await $.classic.PermissionRequest({ tool_name: 'AskUserQuestion', tool_input: { questions } })).toEqual({})
      expect(await $.classic.PermissionRequest({ tool_name: 'ExitPlanMode', tool_input: { plan: '# Draft' } })).toEqual({})
      expect(await $.classic.PermissionRequest({ tool_name: 'EnterPlanMode', tool_input: {} })).toEqual({})
    })
  }

  test('with NMG_SDLC_AUTOPILOT=1 the write-spec Finished approval is unchanged', async ($, on) => {
    const world = engine(on, { env: { NMG_SDLC_AUTOPILOT: '1' } })
    await start($, world)
    await run($, world, 'sdlc-write-spec', '#5')
    await ask($, FINISHED)
    expect(await $.classic.PermissionRequest({ tool_name: 'ExitPlanMode', tool_input: { plan: '# Done' } }))
      .toEqual({ decision: { behavior: 'allow', updatedInput: { plan: '# Done' } } })
  })
})

describe('step models', () => {
  test('hooks-registered commands run on their model without changing the session model', async ($, on) => {
    const world = engine(on)
    await start($, world)
    await typed($, world, '/sdlc-write-spec #7')
    await run($, world, 'sdlc-write-spec', '#7')
    expect(world.origins.at(-1)).toBe('plugin')
    expect(await step($, world)).toEqual({ model: 'opus', effort: 'high' })

    // write-spec Continue, submitted by the hooks module after a merge.
    await $.tool.call({ tool: 'Bash', command: `node "${ROOT_TOKEN}/scripts/sdlc-status.mjs"` })
    const root = /^node "(.+)\/scripts\//.exec(world.seen.at(-1) ?? '')?.[1] ?? ''
    world.bash.push({ command: mergeCommand(root, 7), stdout: '{"ok":true,"merged":true,"pr":8,"issue":7,"dir":"specs/7-slug-7"}' })
    await $.tool.call({ tool: 'Bash', command: mergeCommand(root, 7), tool_use_id: 'p7' } as never)
    await endTurn($, world)
    expect(world.prompts.at(-1)?.text).toContain(CONTINUE_HEAD)
    expect(world.origins.at(-1)).toBe('plugin')
    expect(await step($, world)).toEqual({ model: 'opus', effort: 'high' })

    // The Finished nudge, submitted when the Finished reply ends without ExitPlanMode.
    await ask($, FINISHED)
    await endTurn($, world)
    expect(world.prompts.at(-1)?.text).toContain('call ExitPlanMode now')
    expect(world.origins.at(-1)).toBe('plugin')
    expect(await step($, world)).toEqual({ model: 'opus', effort: 'high' })

    expect(await step($, world, { agentId: 'sub-agent', model: 'claude-haiku-5-5' }))
      .toEqual({ model: 'claude-haiku-5-5', effort: 'high', agentId: 'sub-agent' })

    // A composer-typed command clears the old override before its own command.run sets the new one.
    await typed($, world, '/sdlc-status')
    await run($, world, 'sdlc-draft-issue')
    expect(await step($, world)).toEqual({ model: 'opus', effort: 'high' })

    // Nothing set the session model: no /model run and no settings write.
    expect(world.sessionModel).toBe('claude-sonnet-5-5')
    expect(world.plans.filter(plan => plan.startsWith('/model'))).toEqual([])
    expect(world.configWrites).toEqual([])
  })

  test('the override ends when the user moves on or picks a model', async ($, on) => {
    const world = engine(on)
    await start($, world)
    await run($, world, 'sdlc-draft-issue')
    expect(await step($, world)).toEqual({ model: 'opus', effort: 'high' })
    await $.prompt.submit({ text: 'reminder', wait: false, isMeta: true, origin: { kind: 'composer' } })
    await $.prompt.submit({ text: 'done', wait: false, origin: { kind: 'task-notification' } })
    expect(await step($, world)).toEqual({ model: 'opus', effort: 'high' })
    await typed($, world, 'thanks, something else now')
    expect(await step($, world)).toEqual({ model: 'claude-sonnet-5-5', effort: 'high' })

    await run($, world, 'sdlc-draft-issue')
    await typed($, world, 'from my phone', 'bridge')
    expect(await step($, world)).toEqual({ model: 'claude-sonnet-5-5', effort: 'high' })

    await run($, world, 'sdlc-draft-issue')
    world.sessionModel = 'claude-haiku-5-5'
    expect(await step($, world)).toEqual({ model: 'claude-haiku-5-5', effort: 'high' })
    world.sessionModel = 'claude-sonnet-5-5'
    expect(await step($, world)).toEqual({ model: 'claude-sonnet-5-5', effort: 'high' })

    world.renderFails = true
    await run($, world, 'sdlc-steering')
    expect(await step($, world)).toEqual({ model: 'claude-sonnet-5-5', effort: 'high' })
  })

  test('a headless refusal sets no override', async ($, on) => {
    const world = engine(on, { interactive: false })
    await start($, world, false)
    await run($, world, 'sdlc-write-spec', '#7')
    expect(await step($, world)).toEqual({ model: 'claude-sonnet-5-5', effort: 'high' })
  })

  test('a failing session model read never blocks or rewrites a request', async ($, on) => {
    const world = engine(on)
    await start($, world)
    await run($, world, 'sdlc-draft-issue')
    world.modelFails = true
    expect(await step($, world)).toEqual({ model: 'claude-sonnet-5-5', effort: 'high' })
  })
})

describe('sdlc-execute session model', () => {
  const refusal = (model: string) =>
    `/sdlc-execute requires an Opus session (current: ${model}). Switch with /model opus and run /sdlc-execute again.`

  for (const model of ['claude-opus-5-5', 'claude-fable-5-1', 'Opus 5.5']) {
    test(`a ${model} session runs sdlc-execute on its own model`, async ($, on) => {
      const world = engine(on)
      world.sessionModel = model
      await start($, world)
      await typed($, world, '/sdlc-execute #42')
      const result = await run($, world, 'sdlc-execute', '#42')
      expect(result).toEqual({})
      expect(world.prompts.at(-1)).toEqual({ text: '# sdlc-execute workflow', asUser: true })
      expect(await step($, world)).toEqual({ model, effort: 'high' })
    })
  }

  for (const model of ['claude-sonnet-5-5', 'claude-haiku-5-5']) {
    test(`a ${model} session is told to switch and stopped before anything renders`, async ($, on) => {
      const world = engine(on)
      world.sessionModel = model
      await start($, world)
      const result = await run($, world, 'sdlc-execute', '#42')
      expect(result).toEqual(expect.objectContaining({ text: refusal(model), exitCode: 1 }))
      expect(world.renders).toEqual([])
      expect(world.prompts).toEqual([])
      expect(world.plans).toEqual([])
      expect(world.seen).toEqual([])
    })
  }

  test('an unreadable session model fails closed as unknown', async ($, on) => {
    const world = engine(on)
    await start($, world)
    world.modelFails = true
    const result = await run($, world, 'sdlc-execute')
    expect(result).toEqual(expect.objectContaining({ text: refusal('unknown'), exitCode: 1 }))
    expect(world.renders).toEqual([])
    expect(world.prompts).toEqual([])
  })
})

describe('write-spec publication recognition', () => {
  const mergedJson = (issue: number) =>
    JSON.stringify({ ok: true, merged: true, pr: issue + 1, issue, dir: `specs/${issue}-slug-${issue}` })

  // Starts a write-spec run and returns the plugin root its commands resolve to.
  async function startWriteSpec($: Dollar, world: World) {
    await start($, world)
    await run($, world, 'sdlc-write-spec')
    await $.tool.call({ tool: 'Bash', command: 'node "<plugin-root>/scripts/sdlc-status.mjs"' })
    const root = /^node "(.+)\/scripts\//.exec(world.seen.at(-1) ?? '')?.[1] ?? ''
    world.plans.length = 0
    world.prompts.length = 0
    return root
  }

  test('a merge quoted differently from the verbatim command submits one Continue prompt', async ($, on) => {
    const world = engine(on)
    const root = await startWriteSpec($, world)
    const merge = `node '${root}//scripts/publish-approved-spec.mjs' merge --issue 430 --dir specs/430-slug-430`
    world.bash.push({ command: merge, stdout: mergedJson(430) })
    await $.tool.call({ tool: 'Bash', command: merge, tool_use_id: 'q430' } as never)
    await endTurn($, world)
    expect(world.plans).toEqual(['/plan'])
    expect(world.prompts).toHaveLength(1)
    expect(world.prompts[0]?.text).toContain('published[] = [{"issue":430,"slug":"slug-430"}]')
  })

  test('a backgrounded merge records its publication once, when its result is read back', async ($, on) => {
    const world = engine(on)
    const root = await startWriteSpec($, world)
    const merge = mergeCommand(root, 440)
    world.bash.push(
      { command: merge, stdout: '', backgroundTaskId: 'task-440', timedOutAfterMs: 120000 },
      { command: 'cat /tmp/task-440.output', stdout: `${mergedJson(440)}\n` },
    )
    await $.tool.call({ tool: 'Bash', command: merge, tool_use_id: 'b440' } as never)
    await endTurn($, world)
    expect(world.plans).toEqual([])
    expect(world.prompts).toEqual([])

    await $.tool.call({ tool: 'Bash', command: 'cat /tmp/task-440.output', tool_use_id: 'c440' } as never)
    await endTurn($, world)
    expect(world.plans).toEqual(['/plan'])
    expect(world.prompts).toHaveLength(1)
    expect(world.prompts[0]?.text).toContain('published[] = [{"issue":440,"slug":"slug-440"}]')

    await $.tool.call({ tool: 'Bash', command: 'cat /tmp/task-440.output', tool_use_id: 'c440again' } as never)
    await endTurn($, world)
    expect(world.prompts).toHaveLength(1)
  })

  test('a backgrounded merge is also recognized from a Read of its output', async ($, on) => {
    const world = engine(on)
    const root = await startWriteSpec($, world)
    const merge = mergeCommand(root, 450)
    world.bash.push({ command: merge, stdout: '', backgroundTaskId: 'task-450' })
    world.files['/tmp/task-450.output'] = `${mergedJson(450)}\n`
    await $.tool.call({ tool: 'Bash', command: merge, tool_use_id: 'b450' } as never)
    await $.tool.call({ tool: 'Read', file_path: '/tmp/task-450.output', tool_use_id: 'r450' } as never)
    await endTurn($, world)
    expect(world.prompts).toHaveLength(1)
    expect(world.prompts[0]?.text).toContain('published[] = [{"issue":450,"slug":"slug-450"}]')
  })

  test('unrelated merged JSON schedules nothing, and another issue leaves a backgrounded merge outstanding', async ($, on) => {
    const world = engine(on)
    const root = await startWriteSpec($, world)
    world.bash.push({ command: 'cat /tmp/other.json', stdout: mergedJson(460) })
    await $.tool.call({ tool: 'Bash', command: 'cat /tmp/other.json', tool_use_id: 'u460' } as never)
    await endTurn($, world)
    expect(world.prompts).toEqual([])

    const merge = mergeCommand(root, 470)
    world.bash.push(
      { command: merge, stdout: '', backgroundTaskId: 'task-470' },
      { command: 'cat /tmp/task-470.output', stdout: mergedJson(471) },
      { command: 'cat /tmp/task-470-final.output', stdout: mergedJson(470) },
    )
    await $.tool.call({ tool: 'Bash', command: merge, tool_use_id: 'b470' } as never)
    await $.tool.call({ tool: 'Bash', command: 'cat /tmp/task-470.output', tool_use_id: 'c470' } as never)
    await endTurn($, world)
    expect(world.prompts).toEqual([])

    await $.tool.call({ tool: 'Bash', command: 'cat /tmp/task-470-final.output', tool_use_id: 'f470' } as never)
    await endTurn($, world)
    expect(world.prompts).toHaveLength(1)
    expect(world.prompts[0]?.text).toContain('published[] = [{"issue":470,"slug":"slug-470"}]')
  })

  test('a render failure keeps the Continue pending, names the issue, and submits on a later empty turn end', async ($, on) => {
    const world = engine(on)
    const root = await startWriteSpec($, world)
    const merge = mergeCommand(root, 480)
    world.bash.push({ command: merge, stdout: mergedJson(480) })
    await $.tool.call({ tool: 'Bash', command: merge, tool_use_id: 'p480' } as never)
    world.renderFails = true
    await endTurn($, world)
    expect(world.prompts).toEqual([])
    expect(world.toasts.at(-1)).toBe('NMG SDLC: write-spec published #480; the Continue picker opens in plan mode after the next turn that ends with an empty prompt box.')

    world.renderFails = false
    await endTurn($, world)
    expect(world.prompts).toHaveLength(1)
    expect(world.prompts[0]?.text).toContain('published[] = [{"issue":480,"slug":"slug-480"}]')
  })

  test('after a Finished selection no continuation follows the last publication', async ($, on) => {
    const world = engine(on)
    const root = await startWriteSpec($, world)
    const merge = mergeCommand(root, 490)
    world.bash.push({ command: merge, stdout: mergedJson(490) })
    await $.tool.call({ tool: 'Bash', command: merge, tool_use_id: 'p490' } as never)
    await endTurn($, world)
    expect(world.prompts).toHaveLength(1)

    world.prompts.length = 0
    await ask($, FINISHED)
    await endTurn($, world)
    expect(world.prompts.map(({ text }) => text).join('\n')).not.toContain(CONTINUE_HEAD)
    expect(world.prompts[0]?.text).toContain('call ExitPlanMode now')
  })
})

describe('merge guard (#657)', () => {
  const MERGE = 'gh pr merge 42 --squash'
  const CHECKS_ARGV = ['gh', 'pr', 'checks', '42', '--json', 'name,bucket']
  // The `gh` commands the hooks module looked up, in order.
  const lookups = (world: World) => world.renders.filter(argv => argv[0] === 'gh')

  for (const bucket of ['fail', 'cancel', 'pending']) {
    test(`@SCN001 #657: a merge is denied while a check is in the ${bucket} bucket`, async ($, on) => {
      const world = engine(on)
      await start($, world)
      world.checks = {
        exitCode: 1,
        stdout: JSON.stringify([{ name: 'Validate contribution evidence', bucket }, { name: 'build', bucket: 'pass' }]),
        stderr: '',
      }
      const result = await $.tool.call({ tool: 'Bash', command: MERGE } as never)
      expect(result).toEqual(expect.objectContaining({
        deny: expect.stringContaining(`Validate contribution evidence (${bucket})`),
      }))
      expect(world.seen).not.toContain(MERGE)
      expect(lookups(world)).toEqual([CHECKS_ARGV])
    })
  }

  const greenAnswers: [string, NonNullable<World['checks']>][] = [
    ['rows in the pass and skipping buckets', { exitCode: 0, stdout: JSON.stringify([{ name: 'build', bucket: 'pass' }, { name: 'docs', bucket: 'skipping' }]), stderr: '' }],
    ['an empty array', { exitCode: 0, stdout: '[]', stderr: '' }],
    ['"no checks reported on the \'x\' branch"', { exitCode: 1, stdout: '', stderr: "no checks reported on the 'x' branch" }],
  ]
  for (const [answer, checks] of greenAnswers) {
    test(`@SCN002 #657: a merge answered by ${answer} runs exactly as written`, async ($, on) => {
      const world = engine(on)
      await start($, world)
      world.checks = checks
      const result = await $.tool.call({ tool: 'Bash', command: MERGE } as never)
      expect((result as { deny?: unknown }).deny).toBeUndefined()
      expect(world.seen.at(-1)).toBe(MERGE)
      expect(lookups(world)).toEqual([CHECKS_ARGV])
    })
  }

  const unreadableAnswers: [string, NonNullable<World['checks']>, string][] = [
    ['exits 1 with "could not resolve to a PullRequest"', { exitCode: 1, stdout: '', stderr: 'could not resolve to a PullRequest' }, 'could not resolve to a PullRequest'],
    ['throws "gh: command not found"', { throws: 'gh: command not found' }, 'gh: command not found'],
    ['prints output that is not a JSON array', { exitCode: 0, stdout: '{"checks":[]}', stderr: '' }, 'exit 0'],
  ]
  for (const [failure, checks, error] of unreadableAnswers) {
    test(`@SCN003 #657: a merge is denied when the check lookup ${failure}`, async ($, on) => {
      const world = engine(on)
      await start($, world)
      world.checks = checks
      const result = await $.tool.call({ tool: 'Bash', command: MERGE } as never)
      // The denial names pull request 42 and the lookup's error, which a host may wrap in its own prefix.
      expect(result).toEqual(expect.objectContaining({
        deny: expect.stringMatching(/gh pr merge denied for 42: could not read checks: .*/),
      }))
      expect((result as { deny: string }).deny).toContain(error)
      expect(world.seen).not.toContain(MERGE)
    })
  }

  // The lookup runs where the merge will run, so a number is resolved against the repository the command is in, not
  // the session's. Before, `cd <another repository> && gh pr merge <n>` was looked up in the session's repository.
  const GREEN = { exitCode: 0, stdout: '[]', stderr: '' }
  const placed: [string, string, string[], string | undefined][] = [
    ['a merge after `cd` to an absolute directory', 'cd "/work/other repo" && gh pr merge 727 --squash', ['gh', 'pr', 'checks', '727', '--json', 'name,bucket'], '/work/other repo'],
    ['a merge after `cd` to a relative directory', 'cd sub/tree; gh pr merge 727', ['gh', 'pr', 'checks', '727', '--json', 'name,bucket'], `${CWD}/sub/tree`],
    ['a merge after two `cd` commands', 'cd /work && cd other && gh pr merge 727', ['gh', 'pr', 'checks', '727', '--json', 'name,bucket'], '/work/other'],
    ['a merge after a `cd` the shell expands', 'cd "$OTHER" && gh pr merge 727', ['gh', 'pr', 'checks', '727', '--json', 'name,bucket'], undefined],
    ['a merge that names its repository with --repo', 'gh pr merge 727 --repo owner/name --squash', ['gh', 'pr', 'checks', '727', '--repo', 'owner/name', '--json', 'name,bucket'], undefined],
    ['a merge that names its repository with -R', 'cd /work/other && gh pr merge -R owner/name 727', ['gh', 'pr', 'checks', '727', '--repo', 'owner/name', '--json', 'name,bucket'], '/work/other'],
    ['a merge of a pull request URL', 'gh pr merge https://github.com/owner/name/pull/727 --squash', ['gh', 'pr', 'checks', 'https://github.com/owner/name/pull/727', '--json', 'name,bucket'], undefined],
    ['a merge with no `cd` before it', 'git fetch && gh pr merge 727', ['gh', 'pr', 'checks', '727', '--json', 'name,bucket'], undefined],
  ]
  for (const [label, command, argv, dir] of placed) {
    test(`#657: ${label} has its checks read ${dir === undefined ? 'in the session directory' : `in ${dir}`}`, async ($, on) => {
      const world = engine(on)
      await start($, world)
      world.checks = GREEN
      const result = await $.tool.call({ tool: 'Bash', command } as never)
      expect((result as { deny?: unknown }).deny).toBeUndefined()
      expect(world.seen.at(-1)).toBe(command)
      expect(lookups(world)).toEqual([argv])
      expect(world.checkDirs).toEqual([dir])
    })
  }

  const controllerMerges = [
    'node /plugin/scripts/sdlc-deliver.mjs deliver --issue 42',
    'node /plugin/scripts/publish-approved-spec.mjs merge --issue 42 --dir specs/42-example',
  ]
  for (const command of controllerMerges) {
    test(`@SCN004 #657: the controller command ${command} runs without a check lookup`, async ($, on) => {
      const world = engine(on)
      await start($, world)
      const result = await $.tool.call({ tool: 'Bash', command, tool_use_id: 'controller' } as never)
      expect((result as { deny?: unknown }).deny).toBeUndefined()
      expect(world.seen.at(-1)).toBe(command)
      expect(lookups(world)).toEqual([])
    })
  }

  const notMerges = ['gh pr view 5', 'gh pr checks 5', 'git commit -m "gh pr merge 5"']
  for (const command of notMerges) {
    test(`@SCN005 #657: the command ${command} is not a merge and runs without a check lookup`, async ($, on) => {
      const world = engine(on)
      await start($, world)
      const result = await $.tool.call({ tool: 'Bash', command } as never)
      expect((result as { deny?: unknown }).deny).toBeUndefined()
      expect(world.seen.at(-1)).toBe(command)
      expect(lookups(world)).toEqual([])
    })
  }
})

// The approve path through a live stage worker is NOT exercised by this suite (#679, by the person's decision). The test
// kit starts no subagent, so a spawn is answered with no agent id and no worker reaches the allow branch of the Bash
// tool.check hook. The matcher rules that branch depends on are checked with the pure helpers, from the feature's
// examples. The hook is checked only where the kit reaches it: its refusal paths, which keep the engine's verdict.
describe('registered validations for stage workers (#679)', () => {
  const WORKER_TREE = '/work/wt-42'
  const PLUGIN_ROOT = '/plugin'
  const TESTS_VALIDATION = { id: 'repository.tests', provider: 'builtin.command', selection: true, config: { program: 'npm', args: ['test', '--'], cwd: 'scripts' } }
  const LINT_VALIDATION = { id: 'repository.lint', provider: 'builtin.command', config: { program: 'npm', args: ['run', 'lint'] } }
  const WORKER_MANIFEST = { schemaVersion: 1, validations: [TESTS_VALIDATION, LINT_VALIDATION] }
  const LINT = 'npm run lint'

  // The validation the worktree's manifest registers for a command, or null, with the manifest read as the hook reads it.
  function matchOf(command: string): string | null {
    const validations = registeredCommandValidations(WORKER_MANIFEST)
    expect(validations).not.toBeNull()
    return registeredValidationMatch({ command, pluginRoot: PLUGIN_ROOT, worktree: WORKER_TREE, validations: validations ?? [] })
  }

  // @SCN005 (AC5), through the real hook: a main-session call and a call from an agent that is no worker keep the engine's ask.
  test('@SCN005 #679: a main-session call of a registered command keeps the engine verdict', async ($, on) => {
    const world = engine(on)
    await start($, world)
    world.check = 'ask'
    await $.tool.call({ tool: 'Bash', command: LINT } as never)
    expect(world.asks).toBe(1)
    expect(world.seen).not.toContain(LINT)
  })

  test('@SCN005 #679: a subagent that is no worker keeps the engine verdict', async ($, on) => {
    const world = engine(on)
    await start($, world)
    world.check = 'ask'
    await $.tool.call({ tool: 'Bash', command: LINT, agentId: 'agent-not-a-worker' } as never)
    expect(world.asks).toBe(1)
    expect(world.seen).not.toContain(LINT)
  })

  // The stop guard of the tool.call handler answers before tool.check runs, so this test reaches the stop refusal, not the
  // hook's own stopped branch.
  test('@SCN005 #679: a stopped worker\'s registered command is refused before the engine check', async ($, on) => {
    const world = engine(on)
    await start($, world)
    const root = await pluginRoot($, world)
    await startExecute($, world, root)
    const session = uuid(33)
    world.files[`${executeDir(session)}/notes.txt`] = ''
    await supervise($, world, root, session)
    world.agents['worker-stopped'] = 'running'
    writeRequest(world, session, 2, { kind: 'stop', agentId: 'worker-stopped' })
    await world.clock.advance(1_000)
    world.seen.length = 0
    const result = await $.tool.call({ tool: 'Bash', command: LINT, agentId: 'worker-stopped' } as never)
    expect(result).toEqual(expect.objectContaining({ deny: STOP_DENIAL }))
    expect(world.seen).toEqual([])
  })

  // @SCN007 (AC7), through the real hook. The hook returns any verdict other than ask before it looks up a worker, so an
  // agent id that is no worker reaches the same return path a worker's deny would.
  test('@SCN007 #679: the engine\'s deny is returned unchanged and the command does not run', async ($, on) => {
    const world = engine(on)
    await start($, world)
    world.check = 'deny'
    const result = await $.tool.call({ tool: 'Bash', command: LINT, agentId: 'agent-not-a-worker' } as never)
    // The engine's refusal stands unchanged: an error result with the engine's text, and no permission request.
    expect(result).toEqual(expect.objectContaining({ isError: true, text: 'Permission to use Bash has been denied.' }))
    expect(world.asks).toBe(0)
    expect(world.seen).not.toContain(LINT)
  })

  // @SCN001 (AC1): a registered command with its registered directory matches its validation.
  for (const command of [
    'cd /work/wt-42/scripts && npm test --',
    'cd scripts && npm test --',
    'cd "/work/wt-42/./scripts/" && npm test -- ',
  ]) {
    test(`@SCN001 #679: the registered command ${command} matches repository.tests`, async () => {
      expect(matchOf(command)).toBe('repository.tests')
    })
  }

  // @SCN001 (AC1) in a Windows worktree: a drive-letter worktree and directory resolve as the POSIX ones do.
  test('@SCN001 #679: a registered command in a Windows drive-letter worktree matches its validation', async () => {
    const validations = registeredCommandValidations(WORKER_MANIFEST) ?? []
    const windowsMatch = (command: string, worktree = 'C:\\work\\wt-42') =>
      registeredValidationMatch({ command, pluginRoot: 'C:\\plugin', worktree, validations })
    expect(windowsMatch('cd scripts && npm test --')).toBe('repository.tests')
    expect(windowsMatch('cd "C:\\work\\wt-42\\scripts" && npm test --')).toBe('repository.tests')
    expect(windowsMatch('cd "c:/work/wt-42/scripts" && npm test --')).toBe('repository.tests')
    expect(windowsMatch(LINT)).toBe('repository.lint')
    expect(windowsMatch('cd scripts && node "C:\\plugin\\scripts\\sdlc-heavy-pool.mjs" run --label x -- npm test --')).toBe('repository.tests')
    expect(windowsMatch(LINT, 'C:/work/wt-42')).toBe('repository.lint')
    expect(windowsMatch('cd "D:\\work\\wt-42\\scripts" && npm test --')).toBeNull()
    expect(windowsMatch('cd "C:\\work\\wt-42\\scripts\\..\\.." && npm run lint')).toBeNull()
    expect(windowsMatch(LINT, 'work\\wt-42')).toBeNull()
  })

  // @SCN002 (AC2): a bare command matches only a validation registered at the worktree root.
  test('@SCN002 #679: a bare registered command matches only a validation registered at the worktree root', async () => {
    expect(matchOf(LINT)).toBe('repository.lint')
    expect(matchOf('npm test --')).toBeNull()
  })

  // @SCN003 (AC3): selected test paths match only a selection validation.
  test('@SCN003 #679: selected test paths match only a selection validation', async () => {
    expect(matchOf('cd scripts && npm test -- __tests__/a.test.mjs __tests__/b.test.mjs')).toBe('repository.tests')
    expect(matchOf('npm run lint src/a.mjs')).toBeNull()
    expect(matchOf('cd scripts && npm test -- ../outside.test.mjs')).toBeNull()
  })

  // @SCN004 (AC4, FR5): the heavy-job pool wrapper of the installed plugin matches; another plugin path does not.
  test('@SCN004 #679: the heavy-job pool wrapper around a registered command matches, another plugin path does not', async () => {
    expect(matchOf(`cd scripts && node ${ROOT_TOKEN}/scripts/sdlc-heavy-pool.mjs run --label 'implement #42' -- npm test --`)).toBe('repository.tests')
    expect(matchOf('cd scripts && node /tmp/sdlc-heavy-pool.mjs run --label x -- npm test --')).toBeNull()
  })

  // @SCN005 (AC5), matcher level: every other command matches no validation.
  const otherCommands = [
    'cd scripts && npm test -- ; rm -rf .',
    'cd scripts && npm test -- | tee out.log',
    'cd scripts && npm test -- > out.log',
    'cd scripts && npm test -- $(cat list)',
    'cd scripts && npm install',
    'cd /work/other && npm test --',
    'cd /work/wt-42/scripts/../.. && npm run lint',
    'CI=1 npm run lint',
  ]
  for (const command of otherCommands) {
    test(`@SCN005 #679: the command ${command} matches no registered validation`, async () => {
      expect(matchOf(command)).toBeNull()
    })
  }

  // @SCN006 (AC6): an unreadable manifest registers nothing. A missing or unparsable file is read as null by the hook.
  test('@SCN006 #679: an unreadable manifest registers nothing', async () => {
    expect(registeredCommandValidations(null)).toBeNull()
    expect(registeredCommandValidations({ schemaVersion: 1 })).toBeNull()
    expect(registeredCommandValidations({
      validations: [{ id: 'repository.lint', provider: 'builtin.command', config: { program: 'bash', args: ['run', 'lint'] } }],
    })).toBeNull()
  })

  // @SCN008 (AC8) is not exercised: the agent-record entry is written only on an allow, which needs the approve path above.
})

describe('prompt-box suggestion (#683)', () => {
  const SCN001_CASES = [
    { roster: ROSTERS[0], command: 'sdlc-draft-issue' },
    { roster: ROSTERS[1], command: 'sdlc-draft-issue' },
    { roster: ROSTERS[0], command: 'sdlc-status' },
  ]
  for (const { roster, command } of SCN001_CASES) {
    // @SCN001 (AC1, FR4): a main-loop turn that ran an nmg-sdlc command runs the status script and suggests its next command.
    test(`@SCN001 #683 the next command is suggested after a ${command} turn on a ${roster.label} roster`, async ($, on) => {
      const world = engine(on, { interactive: roster.interactive, surfaces: roster.surfaces })
      await start($, world, roster.interactive)
      if (command === 'sdlc-status') await typedCommand($, world, command)
      else await run($, world, command, '#683')
      await sdlcTurnEnd($, world)
      expect(statusRuns(world)).toEqual([expect.arrayContaining(['--project', CWD, '--json'])])
      expect(statusRuns(world)[0]?.[1]).toMatch(/\/scripts\/sdlc-status\.mjs$/)
      expect(world.suggestions).toEqual(['/sdlc-execute #683'])
    })
  }

  // @SCN002 (AC2): a manual repair makes no suggestion.
  test('@SCN002 #683 a manual repair makes no suggestion', async ($, on) => {
    const world = engine(on)
    await start($, world)
    world.status = { exitCode: 0, stdout: statusJson('/sdlc-verify-code', true) }
    await typedCommand($, world, 'sdlc-status')
    await sdlcTurnEnd($, world)
    expect(statusRuns(world)).toHaveLength(1)
    expect(world.suggestions).toEqual([])
  })

  // @SCN003 (AC3): a status failure makes no suggestion and shows nothing.
  for (const [failure, status] of [
    ['exits 1', { exitCode: 1, stdout: '' }],
    ['exits 0 and prints "not json"', { exitCode: 0, stdout: 'not json' }],
  ] as const) {
    test(`@SCN003 #683 a status run that ${failure} makes no suggestion and shows nothing`, async ($, on) => {
      const world = engine(on)
      await start($, world)
      world.status = { ...status }
      await typedCommand($, world, 'sdlc-status')
      await sdlcTurnEnd($, world)
      expect(statusRuns(world)).toHaveLength(1)
      expect(world.suggestions).toEqual([])
      expect(world.toasts).toEqual([])
    })
  }

  // @SCN004 (FR1): a turn from a plain typed prompt runs no status and suggests nothing.
  test('@SCN004 #683 a turn from a plain typed prompt runs no status and suggests nothing', async ($, on) => {
    const world = engine(on)
    await start($, world)
    await typed($, world, 'why does the parser fail on tabs?')
    await sdlcTurnEnd($, world)
    expect(statusRuns(world)).toEqual([])
    expect(world.suggestions).toEqual([])
  })

  // @SCN004 (FR1): a later turn that no /sdlc-* prompt started, after an nmg-sdlc turn already suggested, runs no status.
  for (const kind of ['task-notification', 'scheduled-trigger', 'peer-send-message'] as const) {
    test(`@SCN004 #683 a ${kind} turn after an nmg-sdlc turn runs no status and suggests nothing`, async ($, on) => {
      const world = engine(on)
      await start($, world)
      await typedCommand($, world, 'sdlc-status')
      await sdlcTurnEnd($, world)
      expect(world.suggestions).toEqual(['/sdlc-execute #683'])
      await $.prompt.submit({ text: 'done', wait: false, origin: { kind } } as never)
      await world.clock.advance(5)
      await sdlcTurnEnd($, world)
      expect(statusRuns(world)).toHaveLength(1)
      expect(world.suggestions).toEqual(['/sdlc-execute #683'])
    })
  }

  // @SCN005 (FR2): a headless session, whose tool list lacks AskUserQuestion, runs no status and suggests nothing.
  test('@SCN005 #683 a headless session runs no status and suggests nothing', async ($, on) => {
    const world = engine(on, { interactive: false, surfaces: [] })
    world.tools = ['Bash', 'Read']
    await start($, world, false)
    await typedCommand($, world, 'sdlc-status')
    await sdlcTurnEnd($, world)
    expect(statusRuns(world)).toEqual([])
    expect(world.suggestions).toEqual([])
  })

  // @SCN006 (FR3): a main-loop turn of an /sdlc-execute run whose bridge is active runs no status and suggests nothing.
  test('@SCN006 #683 a main-loop turn of an active execute bridge runs no status and suggests nothing', async ($, on) => {
    const world = engine(on)
    await start($, world)
    const root = await pluginRoot($, world)
    await startExecute($, world, root)
    await supervise($, world, root, uuid(683))
    world.renders.length = 0
    world.statusRuns.length = 0
    await sdlcTurnEnd($, world)
    expect(statusRuns(world)).toEqual([])
    expect(world.suggestions).toEqual([])
  })

  // @SCN007 (FR3): text in the prompt box makes no suggestion.
  test('@SCN007 #683 text in the prompt box makes no suggestion', async ($, on) => {
    const world = engine(on)
    await start($, world)
    world.draft = 'draft'
    await typedCommand($, world, 'sdlc-status')
    await sdlcTurnEnd($, world)
    expect(statusRuns(world)).toEqual([])
    expect(world.suggestions).toEqual([])
  })
})

describe('abandoned-run notice at session start (#684)', () => {
  // The `sdlc-status.mjs --json` answer that lists the given in-flight entries (#684).
  function statusWithInFlight(entries: Record<string, unknown>[]) {
    return { exitCode: 0, stdout: `${JSON.stringify({ parallel: { repository: { inFlight: entries } } }, null, 2)}\n` }
  }

  // One in-flight entry of a run: a `code` run whose controller is not running unless a test says otherwise (#684).
  function abandonedRun(issue: number, stage: string, extra: Record<string, unknown> = {}) {
    return { issue, kind: 'code', stage, leaseHeld: false, branch: `${issue}-run`, worktree: `/worktrees/${issue}`, ...extra }
  }

  const SINGLE_TOAST = 'NMG SDLC: #684 stopped at verify (controller not running); /sdlc-execute #684 resumes it.'

  // @SCN001 (AC1): one abandoned code run is offered as one toast and one prompt-box suggestion.
  for (const roster of ROSTERS.filter(({ label }) => label === 'terminal' || label === 'desktop')) {
    test(`@SCN001 #684 one abandoned run is offered at session start on a ${roster.label} roster`, async ($, on) => {
      const world = engine(on, { interactive: roster.interactive, surfaces: roster.surfaces })
      world.status = statusWithInFlight([abandonedRun(684, 'verify')])
      await start($, world, roster.interactive)
      expect(world.toasts).toEqual([SINGLE_TOAST])
      expect(world.suggestions).toEqual(['/sdlc-execute #684'])
    })
  }

  // @SCN002 (AC1, FR3): several abandoned runs share one toast in ascending order; a lease-held run and a spec run are left out.
  test('@SCN002 #684 several abandoned runs share one toast in ascending order', async ($, on) => {
    const world = engine(on)
    world.status = statusWithInFlight([
      abandonedRun(686, 'implement'),
      abandonedRun(684, 'verify'),
      abandonedRun(690, 'verify', { leaseHeld: true }),
      abandonedRun(685, 'verify', { kind: 'spec' }),
    ])
    await start($, world)
    expect(world.toasts).toEqual([
      'NMG SDLC: #684 stopped at verify (controller not running); /sdlc-execute #684 resumes it. '
        + '#686 stopped at implement (controller not running); /sdlc-execute #686 resumes it.',
    ])
    expect(world.suggestions).toEqual(['/sdlc-execute #684'])
  })

  // @SCN003 (AC2): with no abandoned code run, nothing is shown.
  for (const entries of [[], [abandonedRun(690, 'verify', { leaseHeld: true })]]) {
    test(`@SCN003 #684 nothing abandoned shows nothing (${entries.length} in-flight entries, none abandoned)`, async ($, on) => {
      const world = engine(on)
      world.status = statusWithInFlight(entries)
      await start($, world)
      expect(world.toasts).toEqual([])
      expect(world.suggestions).toEqual([])
    })
  }

  // @SCN004 (AC3): a status failure or a non-repository cwd shows nothing and startup is not affected.
  for (const [failure, status] of [
    ['exits 1 because the cwd is not a git repository', { exitCode: 1, stdout: '' }],
    ['exits 0 and prints "not json"', { exitCode: 0, stdout: 'not json' }],
  ] as const) {
    test(`@SCN004 #684 a status run that ${failure} shows nothing`, async ($, on) => {
      const world = engine(on)
      world.status = { ...status }
      await start($, world)
      expect(world.toasts).toEqual([])
      expect(world.suggestions).toEqual([])
    })
  }

  // @SCN005 (FR1): session.start resolves before the status script answers; the check runs after it.
  test('@SCN005 #684 session.start resolves before the status script answers', async ($, on) => {
    const world = engine(on)
    world.status = statusWithInFlight([abandonedRun(684, 'verify')])
    // Only the start itself, without settling the clock: the deferred check has not run when it resolves.
    await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
    expect(statusRuns(world)).toEqual([])
    expect(world.toasts).toEqual([])
    await world.clock.advance(5)
    expect(statusRuns(world)).toHaveLength(1)
    expect(world.toasts).toEqual([SINGLE_TOAST])
  })

  // @SCN006 (FR2): a headless session, whose tool list lacks AskUserQuestion, runs no status script and shows nothing.
  test('@SCN006 #684 a headless session runs no status script and shows nothing', async ($, on) => {
    const world = engine(on, { interactive: false, surfaces: [] })
    world.tools = ['Bash', 'Read']
    world.status = statusWithInFlight([abandonedRun(684, 'verify')])
    await sessionStart($, world, false)
    expect(statusRuns(world)).toEqual([])
    expect(world.toasts).toEqual([])
    expect(world.suggestions).toEqual([])
  })
})

// The answer of a list helper that prints the given issue rows (#685).
function listAnswer(issues: [number, string][]): IssueAnswer {
  return { exitCode: 0, stdout: `${JSON.stringify({ ok: true, issues: issues.map(([number, title]) => ({ number, title })) })}\n` }
}

// The list helper an argv runs, if any (#685).
function issueListHelper(argv: string[]): IssueListHelper | null {
  if (argv[1]?.endsWith('/scripts/sdlc-execute.mjs') && argv[2] === 'list-specified') return 'list-specified'
  if (argv[1]?.endsWith('/scripts/publish-approved-spec.mjs') && argv[2] === 'missing-spec-created') return 'missing-spec-created'
  return null
}

// The suggestions of one `#` ask: `prompt.autocomplete` for `token` in `text`, with the cursor at the token (#685).
async function autocomplete($: Dollar, text: string, token: string): Promise<AutocompleteRow[]> {
  const answer = await $.prompt.autocomplete({ text, token, start: text.lastIndexOf(token) } as never)
  return (answer as unknown as { suggestions: AutocompleteRow[] }).suggestions
}

function issueRow(number: number, title: string): AutocompleteRow {
  return { text: `#${number}`, label: `#${number}`, description: title }
}

describe('issue autocomplete (#685)', () => {
  // @SCN001 (AC1, FR1): /sdlc-execute offers the eligible issues whose number starts with the typed digits.
  test('@SCN001 #685 /sdlc-execute offers eligible issues matching the typed digits', async ($, on) => {
    const world = engine(on)
    world.lists['list-specified'] = listAnswer([[683, 'Suggest the next command'], [690, 'Right-click actions']])
    await start($, world)
    expect(await autocomplete($, '/sdlc-execute #68', '#68')).toEqual([HOST_SUGGESTION, issueRow(683, 'Suggest the next command')])
  })

  // @SCN002 (AC2): /sdlc-write-spec offers the open issues missing spec-created, on a terminal and a desktop roster.
  for (const roster of ROSTERS.filter(({ label }) => label === 'terminal' || label === 'desktop')) {
    test(`@SCN002 #685 /sdlc-write-spec offers issues missing spec-created on a ${roster.label} roster`, async ($, on) => {
      const world = engine(on, { interactive: roster.interactive, surfaces: roster.surfaces })
      world.lists['missing-spec-created'] = listAnswer([[686, 'Status line'], [687, 'Delivery board']])
      await start($, world, roster.interactive)
      expect(await autocomplete($, '/sdlc-write-spec #', '#')).toEqual([
        HOST_SUGGESTION, issueRow(686, 'Status line'), issueRow(687, 'Delivery board'),
      ])
    })
  }

  // @SCN003 (AC3): a list-specified helper that fails, or has not answered, adds no rows; the host's answer stands.
  const UNAVAILABLE: [string, IssueAnswer][] = [
    ['exits 1', { exitCode: 1, stdout: '' }],
    ['exits 0 and prints "not json"', { exitCode: 0, stdout: 'not json' }],
    ['has not answered yet', 'pending'],
  ]
  for (const [state, answer] of UNAVAILABLE) {
    test(`@SCN003 #685 a list-specified helper that ${state} adds no rows`, async ($, on) => {
      const world = engine(on)
      world.lists['list-specified'] = answer
      await start($, world)
      expect(await autocomplete($, '/sdlc-execute #', '#')).toEqual([HOST_SUGGESTION])
    })
  }

  // @SCN004 (FR2): a `#` token in another prompt, or a token without `#`, passes through with nothing added.
  const PASSING: [string, string][] = [['fix #68', '#68'], ['/sdlc-status #68', '#68'], ['/sdlc-execute 68', '68']]
  for (const [text, token] of PASSING) {
    test(`@SCN004 #685 "${text}" passes through unchanged`, async ($, on) => {
      const world = engine(on)
      world.lists['list-specified'] = listAnswer([[683, 'Suggest the next command']])
      world.lists['missing-spec-created'] = listAnswer([[686, 'Status line']])
      await start($, world)
      expect(await autocomplete($, text, token)).toEqual([HOST_SUGGESTION])
    })
  }

  // @SCN005 (FR1): session.start resolves before either helper answers, and each helper runs once after it returns.
  test('@SCN005 #685 the lists load in the background at session start', async ($, on) => {
    const world = engine(on)
    world.lists = { 'list-specified': 'pending', 'missing-spec-created': 'pending' }
    // Both helpers stay pending, so this start resolves only because it does not wait for them.
    await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
    expect(world.listRuns).toEqual([])
    await world.clock.advance(5)
    expect(world.listRuns).toEqual(['list-specified', 'missing-spec-created'])
  })

  // @SCN006 (FR1): an ask that finds a list at least 5 minutes old starts one background reload and answers from the cache.
  test('@SCN006 #685 a stale list reloads once in the background', async ($, on) => {
    const world = engine(on)
    world.lists['list-specified'] = listAnswer([[683, 'Suggest the next command'], [690, 'Right-click actions']])
    await start($, world)
    await world.clock.advance(300_000)
    // The reload stays pending, so both asks must answer from the list the session start loaded.
    world.lists['list-specified'] = 'pending'
    const runsBefore = world.listRuns.filter(helper => helper === 'list-specified').length
    const cached = [HOST_SUGGESTION, issueRow(683, 'Suggest the next command'), issueRow(690, 'Right-click actions')]
    expect(await autocomplete($, '/sdlc-execute #', '#')).toEqual(cached)
    expect(await autocomplete($, '/sdlc-execute #', '#')).toEqual(cached)
    await world.clock.settle()
    expect(world.listRuns.filter(helper => helper === 'list-specified')).toHaveLength(runsBefore + 1)
  })

  // @SCN007 (FR3): a headless session, whose tool list lacks AskUserQuestion, loads no list.
  test('@SCN007 #685 a headless session loads no list', async ($, on) => {
    const world = engine(on, { interactive: false, surfaces: [] })
    world.tools = ['Bash', 'Read']
    await sessionStart($, world, false)
    expect(world.listRuns).toEqual([])
    expect(await autocomplete($, '/sdlc-execute #', '#')).toEqual([HOST_SUGGESTION])
  })
})

// The merge queue under the shared state directory, whose entries are the given issues in queue order (#686).
function mergeQueue(world: World, issues: number[]): void {
  world.files[`${SHARED_DIR}/merge-queue.json`] = JSON.stringify({
    schemaVersion: 1,
    entries: issues.map((issue) => ({ issue, branch: `${issue}-slug`, worktree: `/project/.worktrees/${issue}`, session: null, pid: 1, enqueuedAt: 0 })),
  })
}

// Seeds a stage worker's agent record in the bridge directory, as the bridge writes it when a stage spawns, and lists
// that subagent as running, as the host lists a started one (#686). The test kit starts no subagent, so the record and
// the listing stand for the started worker: its stage and the time it started.
function seedStage(world: World, session: string, agentId: string, stage: { issue: number; step: string; startedAt: number; status?: string; stopped?: boolean }): void {
  world.files[`${executeDir(session)}/agent-${agentId}.json`] = JSON.stringify({
    ...emptyAgentRecord(agentId, 0), status: stage.status ?? 'running', issue: stage.issue, step: stage.step, startedAt: stage.startedAt,
    ...(stage.stopped === undefined ? {} : { stopped: stage.stopped }),
  })
  world.agents[agentId] = 'running'
}

// A supervised /sdlc-execute run for issue 686 whose bridge is serviced, with its status line not yet set (#686). The
// clock's now is the bridge's start, the origin of its one-second ticks, so a stage seeded at that time is on a tick.
async function bridgedRun($: Dollar, world: World, session: string): Promise<number> {
  await start($, world)
  const root = await pluginRoot($, world)
  await startExecute($, world, root, 686)
  world.files[`${executeDir(session)}/notes.txt`] = ''
  await supervise($, world, root, session, 686)
  return world.clock.now()
}

describe('delivery status line (#686)', () => {
  // @SCN001 (AC1): a running stage shows its issue, stage and elapsed time, with its merge-queue position while queued.
  const SHOWN = [
    { elapsed: '42 seconds', seconds: 42, queued: false, text: 'nmg-sdlc #686 verify · 42s' },
    { elapsed: '252 seconds', seconds: 252, queued: false, text: 'nmg-sdlc #686 verify · 4m 12s' },
    { elapsed: '3780 seconds', seconds: 3780, queued: false, text: 'nmg-sdlc #686 verify · 1h 03m' },
    { elapsed: '65 seconds', seconds: 65, queued: true, text: 'nmg-sdlc #686 verify · 1m 05s · queue 2' },
  ]
  // Each simulated second of the status clock runs one bridge tick, so an hour of simulated time needs more than the
  // runner's default five-second budget. The long cases time out at that budget on the unchanged base as well.
  SHOWN.forEach(({ elapsed, seconds, queued, text }) => {
    test(`@SCN001 #686 a verify worker started ${elapsed} ago reads "${text}" on the bridge tick`, { timeoutMs: 60_000 }, async ($, on) => {
      const world = engine(on)
      const session = uuid(61)
      const started = await bridgedRun($, world, session)
      // The stage started one second short of its elapsed time before the bridge did, so a single tick shows it: stepping
      // the mock clock through an hour of one-second ticks outruns the test timeout on a loaded machine.
      seedStage(world, session, 'worker-686', { issue: 686, step: 'verify', startedAt: started - (seconds - 1) * 1_000 })
      // Issue 690 is queued ahead of 686, so 686 is at position 2.
      if (queued) mergeQueue(world, [690, 686])
      await world.clock.advance(1_000)
      expect(world.statuses.at(-1)).toBe(text)
    })
  })

  test('@SCN002 #686 running stages for several issues are joined in ascending issue order', async ($, on) => {
    const world = engine(on)
    const session = uuid(62)
    const started = await bridgedRun($, world, session)
    seedStage(world, session, 'worker-688', { issue: 688, step: 'deliver', startedAt: started })
    // Records an earlier session left running in the reused directory are not this bridge's running stages: one names a
    // subagent the host no longer lists, the other one an earlier stop marked stopped.
    seedStage(world, session, 'earlier-690', { issue: 690, step: 'verify', startedAt: started })
    delete world.agents['earlier-690']
    seedStage(world, session, 'earlier-691', { issue: 691, step: 'verify', startedAt: started, stopped: true })
    await world.clock.advance(20_000)
    seedStage(world, session, 'worker-686', { issue: 686, step: 'implement', startedAt: started + 20_000 })
    await world.clock.advance(10_000)
    expect(world.statuses.at(-1)).toBe('nmg-sdlc #686 implement · 10s | nmg-sdlc #688 deliver · 30s')
  })

  test('@SCN003 #686 the status line is cleared when result.json appears', async ($, on) => {
    const world = engine(on)
    const session = uuid(63)
    const started = await bridgedRun($, world, session)
    seedStage(world, session, 'worker-686', { issue: 686, step: 'verify', startedAt: started })
    await world.clock.advance(2_000)
    expect(world.statuses).toContain('nmg-sdlc #686 verify · 2s')
    world.files[`${executeDir(session)}/result.json`] = JSON.stringify({ schemaVersion: 1, session, status: 0, stdout: '', stderr: '' })
    await world.clock.advance(1_000)
    expect(world.statuses.at(-1)).toBeUndefined()
  })

  test('@SCN003 #686 the status line is cleared when the bridge is abandoned after its directory is gone', async ($, on) => {
    const world = engine(on)
    const session = uuid(64)
    const started = await bridgedRun($, world, session)
    seedStage(world, session, 'worker-686', { issue: 686, step: 'verify', startedAt: started })
    await world.clock.advance(2_000)
    expect(world.statuses).toContain('nmg-sdlc #686 verify · 2s')
    for (const key of Object.keys(world.files)) if (key.startsWith(`${executeDir(session)}/`)) delete world.files[key]
    await world.clock.advance(61_000)
    expect(world.statuses.at(-1)).toBeUndefined()
  })

  test('@SCN004 #686 an unchanged status text is not set again', { timeoutMs: 60_000 }, async ($, on) => {
    const world = engine(on)
    const session = uuid(65)
    const started = await bridgedRun($, world, session)
    seedStage(world, session, 'worker-686', { issue: 686, step: 'verify', startedAt: started - 3_779_000 })
    await world.clock.advance(1_000)
    expect(world.statuses.at(-1)).toBe('nmg-sdlc #686 verify · 1h 03m')
    const calls = world.statuses.length
    // Thirty more seconds keep the text at "1h 03m", so the bridge ticks without setting it again.
    await world.clock.advance(30_000)
    expect(world.statuses).toHaveLength(calls)
  })

  test('@SCN005 #686 a tick with no running worker clears the line', async ($, on) => {
    const world = engine(on)
    const session = uuid(66)
    const started = await bridgedRun($, world, session)
    seedStage(world, session, 'worker-686', { issue: 686, step: 'verify', startedAt: started })
    await world.clock.advance(2_000)
    expect(world.statuses).toContain('nmg-sdlc #686 verify · 2s')
    seedStage(world, session, 'worker-686', { issue: 686, step: 'verify', startedAt: started, status: 'idle' })
    await world.clock.advance(1_000)
    expect(world.statuses.at(-1)).toBeUndefined()
  })

  // @SCN006 (FR1): the snapshot pairs each in-flight issue with its queue position, running stage and controller.
  test('@SCN006 #686 the delivery snapshot reports each in-flight issue', () => {
    const snapshot = deliverySnapshot({
      inFlight: [
        { schemaVersion: 1, issue: 686, stage: 'verify', session: 'S', startedAt: 500 },
        { schemaVersion: 1, issue: 690, stage: 'implement', session: 'other', startedAt: 600 },
      ],
      queue: { schemaVersion: 1, entries: [{ issue: 690 }, { issue: 686 }] },
      running: [{ issue: 686, step: 'verify', startedAt: 1_000 }],
      session: 'S',
    })
    expect(snapshot).toEqual([
      { issue: 686, stage: 'verify', queuePosition: 2, startedAt: 500, stageStartedAt: 1_000, controller: 'supervised', updatedAt: null, controllerAlive: null },
      { issue: 690, stage: 'implement', queuePosition: 1, startedAt: 600, stageStartedAt: null, controller: 'unsupervised', updatedAt: null, controllerAlive: null },
    ])
  })
})

// The delivery board pane (#687): what `/sdlc-board` draws, its text fallback, its refresh, and its effect on the
// next-command suggestion. The pane is mounted under the `sdlc-board` request id the hooks module draws it with.
describe('#687 the delivery board', () => {
  const BOARD_PANE = {
    plugin: 'nmg-sdlc',
    component: 'Pane',
    requestId: 'sdlc-board',
    props: { title: 'Delivery board', isFocused: false, bodyColumns: 100, placement: 'dock', scroll: { offset: 0, bodyRows: 20 }, view: {} },
  } as const
  const ROWS = [
    '#686 verify · queue 2 · updated 1m 05s ago · controller running · heavy slot 1 (implement #686)',
    '#690 implement · not queued · updated 42s ago · controller not running',
    'Leftover worktree: /wt/688 (688-x)',
  ]

  // Issue 686 in verify (queue 2, controller alive, holding heavy slot 1), issue 690 unqueued with its controller
  // stopped, and a leftover worktree; the update times are read from the mock clock.
  function sampleBoard(world: World): string {
    const now = world.clock.now()
    return boardJson([
      { issue: 686, stage: 'verify', queuePosition: 2, updatedAt: now - 65_000, controllerAlive: true, heavySlots: [{ slot: 1, label: 'implement #686' }] },
      { issue: 690, stage: 'implement', queuePosition: null, updatedAt: now - 42_000, controllerAlive: false, heavySlots: [] },
    ], [{ path: '/wt/688', branch: '688-x' }])
  }

  // @SCN001 (AC1, FR4): the pane lists each in-flight issue with its stage, queue, update age, controller and heavy slot, then the leftover worktrees.
  test('@SCN001 #687 the board pane lists in-flight issues and leftover worktrees', async ($, on) => {
    const world = engine(on)
    await start($, world)
    world.board = { exitCode: 0, stdout: sampleBoard(world) }
    await run($, world, 'sdlc-board')
    const ui = await $.ui.mount({ ...BOARD_PANE, surface: 'terminal' })
    expect((await ui.findAll({ type: 'Text' })).map(found => found.text)).toEqual(ROWS)
    await ui.unmount()
  })

  // @SCN002 (AC1, FR5): the open pane is redrawn from a fresh read within 5 seconds.
  test('@SCN002 #687 the open board refreshes within 5 seconds', async ($, on) => {
    const world = engine(on)
    await start($, world)
    world.board = { exitCode: 0, stdout: sampleBoard(world) }
    await run($, world, 'sdlc-board')
    const ui = await $.ui.mount({ ...BOARD_PANE, surface: 'terminal' })
    const now = world.clock.now()
    world.board = { exitCode: 0, stdout: boardJson([
      { issue: 686, stage: 'deliver', queuePosition: null, updatedAt: now - 65_000, controllerAlive: true, heavySlots: [] },
    ]) }
    await world.clock.advance(3_000)
    const rows = (await ui.findAll({ type: 'Text' })).map(found => found.text)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatch(/^#686 deliver · not queued · updated \d+m \d+s ago · controller running$/)
    await ui.unmount()
  })

  // @SCN002 (FR5): running /sdlc-board while the pane is open redraws it at once from a fresh read, and starts no second
  // refresh timer, so one tick later the script has run exactly once more.
  test('@SCN002 #687 a rerun of /sdlc-board refreshes the open pane at once and starts no second timer', async ($, on) => {
    const world = engine(on)
    await start($, world)
    world.board = { exitCode: 0, stdout: sampleBoard(world) }
    await run($, world, 'sdlc-board')
    const ui = await $.ui.mount({ ...BOARD_PANE, surface: 'terminal' })
    const now = world.clock.now()
    world.board = { exitCode: 0, stdout: boardJson([
      { issue: 686, stage: 'deliver', queuePosition: null, updatedAt: now, controllerAlive: true, heavySlots: [] },
    ]) }
    await run($, world, 'sdlc-board')
    expect((await ui.findAll({ type: 'Text' })).map(found => found.text)).toEqual(['#686 deliver · not queued · updated 0s ago · controller running'])
    const runsAfterRerun = world.boardRuns.length
    await world.clock.advance(3_000)
    expect(world.boardRuns).toHaveLength(runsAfterRerun + 1)
    await ui.unmount()
  })

  // @SCN002 (DP2): a failed refresh read keeps the rows the pane drew, and a tick is skipped while the previous tick's
  // read still runs, so a slow script never piles up reads.
  test('@SCN002 #687 a failed refresh read keeps the last good rows, and a slow read skips later ticks', async ($, on) => {
    const world = engine(on)
    await start($, world)
    world.board = { exitCode: 0, stdout: sampleBoard(world) }
    await run($, world, 'sdlc-board')
    const ui = await $.ui.mount({ ...BOARD_PANE, surface: 'terminal' })
    world.board = { exitCode: 1, stdout: '' }
    await world.clock.advance(3_000)
    world.board = { exitCode: 0, stdout: 'not json' }
    await world.clock.advance(3_000)
    expect((await ui.findAll({ type: 'Text' })).map(found => found.text)).toEqual(ROWS)
    world.board = 'pending'
    const runsBeforeSlowRead = world.boardRuns.length
    await world.clock.advance(12_000)
    expect(world.boardRuns).toHaveLength(runsBeforeSlowRead + 1)
    await ui.unmount()
  })

  // @SCN002 (DP2): a first read that fails leaves the pane with the unavailable line.
  test('@SCN002 #687 a board whose first read fails reads NMG SDLC: delivery board unavailable.', async ($, on) => {
    const world = engine(on)
    await start($, world)
    world.board = { exitCode: 2, stdout: '' }
    await run($, world, 'sdlc-board')
    const ui = await $.ui.mount({ ...BOARD_PANE, surface: 'terminal' })
    expect((await ui.findAll({ type: 'Text' })).map(found => found.text)).toEqual(['NMG SDLC: delivery board unavailable.'])
    await ui.unmount()
  })

  // @SCN003 (AC2): a surface that cannot place the pane closes it and prints the same rows as the command's text.
  test('@SCN003 #687 a surface that cannot place the pane gets the rows as text', async ($, on) => {
    const world = engine(on)
    await start($, world)
    world.paneSeat = false
    world.board = { exitCode: 0, stdout: sampleBoard(world) }
    const result = await run($, world, 'sdlc-board')
    expect(world.closes).toEqual(['sdlc-board'])
    expect(result.text).toBe(ROWS.join('\n'))
  })

  // @SCN004 (AC3): with nothing in flight and no leftover worktree the pane reads "No in-flight delivery.".
  test('@SCN004 #687 nothing in flight reads No in-flight delivery.', async ($, on) => {
    const world = engine(on)
    await start($, world)
    world.board = { exitCode: 0, stdout: boardJson([]) }
    await run($, world, 'sdlc-board')
    const ui = await $.ui.mount({ ...BOARD_PANE, surface: 'terminal' })
    expect((await ui.findAll({ type: 'Text' })).map(found => found.text)).toEqual(['No in-flight delivery.'])
    await ui.unmount()
  })

  // @SCN005 (FR5): closing the pane stops its refresh, so the board script is not run again. The test kit cannot press
  // the person's close mark, so the pane is closed the way the hooks module closes it: an open the surface cannot place.
  test('@SCN005 #687 closing the pane stops the refresh', async ($, on) => {
    const world = engine(on)
    await start($, world)
    world.board = { exitCode: 0, stdout: sampleBoard(world) }
    await run($, world, 'sdlc-board')
    const ui = await $.ui.mount({ ...BOARD_PANE, surface: 'terminal' })
    const runsWhileOpen = world.boardRuns.length
    await world.clock.advance(3_000)
    expect(world.boardRuns.length).toBeGreaterThan(runsWhileOpen)
    world.paneSeat = false
    await run($, world, 'sdlc-board')
    expect(world.closes).toEqual(['sdlc-board'])
    const runsAtClose = world.boardRuns.length
    await world.clock.advance(10_000)
    expect(world.boardRuns).toHaveLength(runsAtClose)
    await ui.unmount()
  })

  // @SCN008 (FR6): the board starts no model turn and causes no next-command suggestion, typed or run, nor at the end of a
  // later turn that no nmg-sdlc prompt started.
  test('@SCN008 #687 the board starts no model turn and causes no next-command suggestion', async ($, on) => {
    const world = engine(on)
    await start($, world)
    world.board = { exitCode: 0, stdout: sampleBoard(world) }
    await typedCommand($, world, 'sdlc-board')
    await run($, world, 'sdlc-board')
    await world.clock.settle()
    expect(world.steps).toEqual([])
    expect(world.prompts.filter(prompt => prompt.text !== '/sdlc-board')).toEqual([])
    expect(statusRuns(world)).toEqual([])
    expect(world.suggestions).toEqual([])
    await $.prompt.submit({ text: 'done', wait: false, origin: { kind: 'task-notification' } } as never)
    await world.clock.advance(5)
    await sdlcTurnEnd($, world)
    expect(statusRuns(world)).toEqual([])
    expect(world.suggestions).toEqual([])
  })

  // @SCN009 (FR6): the board leaves a running nmg-sdlc turn's suggestion in place.
  test('@SCN009 #687 the board leaves a running nmg-sdlc turn\'s suggestion in place', async ($, on) => {
    const world = engine(on)
    await start($, world)
    world.board = { exitCode: 0, stdout: sampleBoard(world) }
    await run($, world, 'sdlc-draft-issue', 'a parser bug')
    await typedCommand($, world, 'sdlc-board')
    await run($, world, 'sdlc-board')
    // The running command keeps its model override: its next step still goes out on the command's model.
    expect(await step($, world)).toEqual({ model: 'opus', effort: 'high' })
    await sdlcTurnEnd($, world)
    expect(statusRuns(world)).toHaveLength(1)
    expect(world.suggestions).toEqual(['/sdlc-execute #683'])
  })
})

// The waiting band above the prompt (#688): a held report and a pending write-spec continuation, drawn as text rows
// above the prompt. The module keeps its bridge and write-spec state across tests, so each test starts with a fresh
// write-spec run and ends the bridge it started.
const BAND = { plugin: 'nmg-sdlc', component: 'AbovePrompt' } as const
const REPORT_686 = JSON.stringify({ schemaVersion: 1, seq: 3, issue: 686, stage: 'verify' })
const REPORT_ROW = 'nmg-sdlc: report 3 for #686 verify waits for this session to go idle'
const CONTINUE_ROW = 'nmg-sdlc: write-spec published #687; the Continue picker opens when the prompt box is empty'

// The text rows a mounted band draws.
async function bandText(ui: { findAll(query: { type: string }): Promise<{ text: string }[]> }): Promise<string[]> {
  return (await ui.findAll({ type: 'Text' })).map(found => found.text)
}

// The rows the band draws, read from a freshly mounted AbovePrompt.
async function bandRows($: Dollar, props: Record<string, unknown> = {}): Promise<string[]> {
  const ui = await $.ui.mount({ ...BAND, props: { hasSurvey: false, ...props }, surface: 'terminal' } as never)
  try {
    return await bandText(ui)
  } finally {
    await ui.unmount()
  }
}

// The band's redraw requests so far: `ui.invalidate` calls that name the render (#688).
function bandRedraws(world: World): number {
  return world.invalidations.filter(call => call.includes('ui.render')).length
}

// The start of a band test: a fresh write-spec run, so no continuation from an earlier test is still pending.
async function bandStart($: Dollar, world: World) {
  await start($, world)
  await run($, world, 'sdlc-write-spec')
}

// Ends the bridge a test started, as its run's result does, so the next test starts with no held report.
async function endBridge(world: World, session: string) {
  world.files[`${executeDir(session)}/result.json`] = JSON.stringify({ schemaVersion: 1, session, status: 0, stdout: '', stderr: '' })
  await world.clock.advance(1_000)
}

describe('waiting band above the prompt (#688)', () => {
  // @SCN001 (AC1): a held report names its issue and stage; a report file that does not read names neither.
  const REPORTS = [
    { file: 'names issue 686 and stage "verify"', content: REPORT_686, text: REPORT_ROW },
    { file: 'is unreadable', content: 'not json', text: 'nmg-sdlc: report 3 waits for this session to go idle' },
  ]
  REPORTS.forEach(({ file, content, text }, index) => {
    test(`@SCN001 #688 a held report whose file ${file} reads "${text}"`, async ($, on) => {
      const world = engine(on)
      await bandStart($, world)
      const root = await pluginRoot($, world)
      await startExecute($, world, root, 686)
      const session = uuid(90 + index)
      world.files[`${executeDir(session)}/report-3.json`] = content
      // The main loop is busy, so the report is held rather than announced.
      await step($, world)
      try {
        await supervise($, world, root, session, 686)
        await world.clock.advance(1_000)
        expect(await bandRows($)).toEqual([text])
      } finally {
        await endBridge(world, session)
      }
    })
  })

  // @SCN002 (AC2, FR4): a pending continuation names each published issue, in publication order.
  const CONTINUATIONS: [number[], string][] = [[[687], '#687'], [[687, 688], '#687, #688']]
  CONTINUATIONS.forEach(([issues, listed]) => {
    test(`@SCN002 #688 a pending continuation for ${issues.join(' and ')} reads "nmg-sdlc: write-spec published ${listed}; the Continue picker opens when the prompt box is empty"`, async ($, on) => {
      const world = engine(on)
      await bandStart($, world)
      for (const issue of issues) await publish($, world, issue)
      expect(await bandRows($)).toEqual([`nmg-sdlc: write-spec published ${listed}; the Continue picker opens when the prompt box is empty`])
    })
  })

  // @SCN003 (AC3): with neither condition held, the hook returns next(e) and no row is shown.
  test('@SCN003 #688 with nothing held and no continuation pending no row is shown', async ($, on) => {
    const world = engine(on)
    await bandStart($, world)
    expect(await bandRows($)).toEqual([])
  })

  // @SCN004 (FR3): the report row is shown first, then the continuation row.
  test('@SCN004 #688 a held report is shown above a pending continuation', async ($, on) => {
    const world = engine(on)
    await bandStart($, world)
    // The box holds a draft, so the continuation stays pending through the turn that starts the run.
    world.draft = 'my draft'
    await publish($, world, 687)
    const root = await pluginRoot($, world)
    await startExecute($, world, root, 686)
    const session = uuid(92)
    world.files[`${executeDir(session)}/report-3.json`] = REPORT_686
    await step($, world)
    try {
      await supervise($, world, root, session, 686)
      await world.clock.advance(1_000)
      expect(await bandRows($)).toEqual([REPORT_ROW, CONTINUE_ROW])
    } finally {
      await endBridge(world, session)
    }
  })

  // @SCN005 (FR2): the band redraws when the held report is announced, and a later tick with no change does not.
  test('@SCN005 #688 the band redraws when the held report is announced, and an unchanged tick does not redraw', async ($, on) => {
    const world = engine(on)
    await bandStart($, world)
    const root = await pluginRoot($, world)
    await startExecute($, world, root, 686)
    const session = uuid(93)
    world.files[`${executeDir(session)}/report-3.json`] = REPORT_686
    await step($, world)
    try {
      await supervise($, world, root, session, 686)
      await world.clock.advance(1_000)
      const ui = await $.ui.mount({ ...BAND, props: { hasSurvey: false }, surface: 'terminal' } as never)
      try {
        expect(await bandText(ui)).toEqual([REPORT_ROW])
        const held = bandRedraws(world)
        // The main loop goes idle; once it has been idle for 5 seconds the report is announced and no longer held.
        await endTurn($, world)
        await world.clock.advance(6_000)
        expect(await bandText(ui)).toEqual([])
        expect(bandRedraws(world)).toBe(held + 1)
        // A later tick with nothing changed does not redraw.
        await world.clock.advance(3_000)
        expect(bandRedraws(world)).toBe(held + 1)
      } finally {
        await ui.unmount()
      }
    } finally {
      await endBridge(world, session)
    }
  })

  // @SCN006 (FR1): the existing continuation toast keeps its text, and the band names the issue.
  test('@SCN006 #688 the pending-continuation toast keeps its text and the band names #687', async ($, on) => {
    const world = engine(on)
    await bandStart($, world)
    world.draft = 'my draft'
    await publish($, world, 687)
    await endTurn($, world)
    expect(world.toasts.at(-1)).toBe('NMG SDLC: write-spec published #687; the Continue picker opens in plan mode after the next turn that ends with an empty prompt box.')
    expect(await bandRows($)).toEqual([CONTINUE_ROW])
  })

  // @SCN007 (AC3, FR5): a survey holds the band, so the band yields and draws no row while it is up.
  test('@SCN007 #688 a survey holds the band, so a pending continuation draws no row', async ($, on) => {
    const world = engine(on)
    await bandStart($, world)
    await publish($, world, 687)
    expect(await bandRows($)).toEqual([CONTINUE_ROW])
    expect(await bandRows($, { hasSurvey: true })).toEqual([])
  })

  // @SCN008 (AC3, FR6): an auto-decided report (#682) has its decision file, so it is never held and draws no row.
  test('@SCN008 #688 an auto-decided report draws no row while the main loop is busy', async ($, on) => {
    const world = engine(on)
    await bandStart($, world)
    const root = await pluginRoot($, world)
    await startExecute($, world, root, 686)
    const session = uuid(94)
    world.files[`${executeDir(session)}/report-3.json`] = REPORT_686
    world.files[`${executeDir(session)}/decision-3.json`] = JSON.stringify({ schemaVersion: 1, session, seq: 3, action: 'continue', auto: true })
    await step($, world)
    try {
      await supervise($, world, root, session, 686)
      await world.clock.advance(1_000)
      expect(await bandRows($)).toEqual([])
    } finally {
      await endBridge(world, session)
    }
  })
})

// The report and closing-report cards drawn under a finished controller command's Bash row (#689). The row the host
// draws stays first, and each card follows it in output order.
const TOOL_ROW_ID = 'row-689'
const TOOL_PLUGIN = 'nmg-sdlc'
const CONTROLLER = '/project/scripts/sdlc-execute.mjs'
const SESSION = '6f1d3c2a-9b7e-4d8f-8a1b-2c3d4e5f6a7b'
const DECIDE_LINE = `  node "${CONTROLLER}" decide --session ${SESSION} --seq 1 accept`
const CLOSING_TEXT = [
  '#686: MERGED and CLOSED',
  '#686: AC1 Running stage shown — SCN001 passed',
  '#686: validations not run: repository.nmg-sdlc-smoke (skipped)',
  '#686: open related issues: #687, #690',
].join('\n')
// The rows only a report or closing card draws; the host's own row shows none of them.
const CARD_ROW = /( · (stage|checkin) report$)|(MERGED and CLOSED$)|^(gate|findings|non-passing validations|check-in reason|budget|decisions|validations not run|open related issues):|could not be read$/

function controllerCommand(subcommand: string): string {
  return `node "${CONTROLLER}" ${subcommand} --session ${SESSION}`
}

// A controller report block as `reportOutput` prints it: the header, the JSON and the decide commands.
function reportText(issue: number, kind: string, stage: string, fields: Record<string, unknown>, decisions: string[]): string {
  const json = JSON.stringify({ session: SESSION, seq: 1, kind, issue, stage, decisions, ...fields }, null, 2)
  return [
    `NMG_SDLC_EXECUTE_REPORT: session ${SESSION} seq 1 (${kind} report for #${issue} ${stage})`,
    json,
    'Answer with exactly one command:',
    DECIDE_LINE,
    '',
  ].join('\n')
}

// A finished Bash row whose command printed `stdout`, as the host hands the row's props to `ui.render`.
function toolRow(command: string, stdout: string | undefined, props: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    tool_use_id: TOOL_ROW_ID,
    tool: 'Bash',
    input: { command },
    output: stdout === undefined ? undefined : { stdout },
    isRunning: false,
    isErrored: false,
    isInterrupted: false,
    ...props,
  }
}

// Mounts a tool row and reads what it draws: whether the host row is kept beneath, and the text rows in document order.
async function mountToolRow($: Dollar, props: Record<string, unknown>): Promise<{ kept: boolean; texts: string[] }> {
  const ui = await $.ui.mount({ plugin: TOOL_PLUGIN, component: 'ToolUse', props, surface: 'terminal' } as never)
  try {
    const kept = await ui.keepsBeneath()
    const texts = (await ui.findAll({ type: 'Text' })).map(found => found.text)
    return { kept, texts }
  } finally {
    await ui.unmount()
  }
}

describe('execute report cards (#689)', () => {
  // @SCN001 (AC1, FR3, FR6): a report block is drawn as a card under the original row.
  const REPORT_CASES: [string, string, string, Record<string, unknown>, string[], string[]][] = [
    ['a green gate with two findings', 'wait', 'stage', { gate: 'green', verification: { issues: [{ id: 'a' }, { id: 'b' }] } }, ['accept', 'guide'],
      ['#686 verify · stage report', 'gate: green', 'findings: 2', 'decisions: accept, guide']],
    ['a not_green gate with one finding and three non-passing validations', 'wait', 'stage',
      { gate: 'not_green', verification: { issues: [{ id: 'a' }], nonPassing: [{}, {}, {}] } }, ['accept', 'guide'],
      ['#686 verify · stage report', 'gate: not_green', 'findings: 1', 'non-passing validations: 3', 'decisions: accept, guide']],
    ['an over-budget check-in', 'wait', 'checkin',
      { reason: 'over_budget', budget: { expectedSeconds: 1800, thresholdSeconds: 3600, elapsedSeconds: 5400 } }, ['continue', 'stop'],
      ['#686 verify · checkin report', 'check-in reason: over_budget', 'budget: 5400s elapsed, threshold 3600s', 'decisions: continue, stop']],
    ['a supervised stage-over-budget check-in', 'supervise', 'checkin', { reason: 'stage over budget' }, ['continue', 'stop'],
      ['#686 verify · checkin report', 'check-in reason: stage over budget', 'decisions: continue, stop']],
    ['a decide stage report with no gate and no verification', 'decide', 'stage', {}, ['accept'], ['#686 verify · stage report', 'decisions: accept']],
  ]
  for (const [label, subcommand, kind, fields, decisions, rows] of REPORT_CASES) {
    test(`@SCN001 #689 ${label} from ${subcommand} is drawn as a card under the original row`, async ($, on) => {
      await start($, engine(on))
      const stdout = reportText(686, kind, 'verify', fields, decisions)
      const { kept, texts } = await mountToolRow($, toolRow(controllerCommand(subcommand), stdout))
      expect(kept).toBe(true)
      expect(texts).toEqual(expect.arrayContaining(rows))
      // A gate row shows only when the case names one.
      expect(texts.some(text => text.startsWith('gate:'))).toBe(rows.some(row => row.startsWith('gate:')))
    })
  }

  // @SCN002 (AC2, FR5): a closing report is drawn as a card under the original row.
  test('@SCN002 #689 a closing report is drawn as a card', async ($, on) => {
    await start($, engine(on))
    const { kept, texts } = await mountToolRow($, toolRow(controllerCommand('wait'), CLOSING_TEXT))
    expect(kept).toBe(true)
    expect(texts).toEqual(expect.arrayContaining([
      '#686 MERGED and CLOSED',
      'AC1 Running stage shown',
      'SCN001 passed',
      'validations not run: repository.nmg-sdlc-smoke (skipped)',
      'open related issues: #687, #690',
    ]))
  })

  // @SCN003 (AC3): any other row, a running call, and output that does not parse keep the host's row unchanged.
  const MALFORMED = [
    `NMG_SDLC_EXECUTE_REPORT: session ${SESSION} seq 1 (stage report for #686 verify)`,
    '{ "issue": 686,',
    'Answer with exactly one command:',
    DECIDE_LINE,
    '',
  ].join('\n')
  const RUNNING = `NMG_SDLC_EXECUTE_RUNNING: session ${SESSION} has no new report yet; the controller is still working.\n`
  const REPORT = reportText(686, 'stage', 'verify', { gate: 'green', verification: { issues: [] } }, ['accept'])
  const UNCHANGED: [string, Record<string, unknown>][] = [
    ['a Read row', { tool: 'Read', input: { file_path: '/project/README.md' }, output: { stdout: REPORT } }],
    ['a Bash row running "git status"', toolRow('git status', REPORT)],
    ['a Bash row running sdlc-execute.mjs wait that is still running', toolRow(controllerCommand('wait'), undefined, { isRunning: true })],
    ['a Bash row running sdlc-execute.mjs wait whose output has no report or closing lines', toolRow(controllerCommand('wait'), RUNNING)],
    ['a Bash row running sdlc-execute.mjs wait whose report block JSON is malformed', toolRow(controllerCommand('wait'), MALFORMED)],
  ]
  for (const [label, props] of UNCHANGED) {
    test(`@SCN003 #689 ${label} is returned unchanged, with no card`, async ($, on) => {
      await start($, engine(on))
      const { kept, texts } = await mountToolRow($, props)
      expect(kept).toBe(true)
      expect(texts.filter(text => CARD_ROW.test(text))).toEqual([])
    })
  }

  // @SCN008 (AC4, FR1): auto-decision lines before a report block or closing report stay in the original row.
  test('@SCN008 #689 auto-decision lines stay in the original row, and only the cards follow it', async ($, on) => {
    await start($, engine(on))
    const stdout = [
      '#686: auto-accepted implement report seq 1 (routine)',
      '#686: auto-continued verify check-in seq 2 (routine)',
      reportText(686, 'stage', 'verify', { gate: 'green', verification: { issues: [] } }, ['accept']),
      '#685: MERGED and CLOSED',
      '#685: validations not run: none',
      '#685: open related issues: none',
      '#685: closing report: related issues could not be read',
    ].join('\n')
    const { kept, texts } = await mountToolRow($, toolRow(controllerCommand('wait'), stdout))
    expect(kept).toBe(true)
    // One report card for #686, then one closing card for #685 (FR4, output order), whose unreadable part is its own row (FR5).
    const cardHeaders = texts.filter(text => / · (stage|checkin) report$|MERGED and CLOSED$/.test(text))
    expect(cardHeaders).toEqual(['#686 verify · stage report', '#685 MERGED and CLOSED'])
    const closingAt = texts.indexOf('#685 MERGED and CLOSED')
    expect(texts.indexOf('closing report: related issues could not be read')).toBeGreaterThan(closingAt)
    // Nothing from an auto-decision line sits inside a card: every row from the first card on is a card row or its text.
    const first = texts.findIndex(text => CARD_ROW.test(text))
    expect(texts.slice(first).filter(text => /auto-(accepted|continued)/.test(text))).toEqual([])
  })

  // @SCN009 (AC4): auto-decision lines with no report block or closing report get no card.
  test('@SCN009 #689 auto-decision lines alone get no card', async ($, on) => {
    await start($, engine(on))
    const stdout = ['#686: auto-accepted implement report seq 1 (routine)', RUNNING].join('\n')
    const { kept, texts } = await mountToolRow($, toolRow(controllerCommand('wait'), stdout))
    expect(kept).toBe(true)
    expect(texts.filter(text => CARD_ROW.test(text))).toEqual([])
  })
})

// The issue-link context menu (#690): the desktop menu opened on a link of the session's repository.
const MENU_PLUGIN = 'nmg-sdlc'
const MENU_REPO_HREF = 'https://github.com/Nunley-Media-Group/nmg-sdlc/issues/690'
// The rows of the menu for issue 690: each Button's key and label, and the command its pick fills the box with.
const MENU_ROWS = [
  { key: 'execute', label: 'Execute #690', command: '/sdlc-execute #690' },
  { key: 'write-spec', label: 'Write spec #690', command: '/sdlc-write-spec #690' },
  { key: 'status', label: 'Status', command: '/sdlc-status' },
] as const

// A menu opened on selected text, with no link under the pointer (#690, @SCN003).
const MENU_SELECTION = { selection: { text: 'Execute #690' } }

// Mounts the context menu on the desktop surface, opened on the link `href` or with the props given, and reads the
// Buttons it draws.
async function menuButtons($: Dollar, href: string | object | undefined): Promise<{ key: string | undefined; label: unknown }[]> {
  const props = typeof href === 'string' ? { link: { href } } : href ?? {}
  const ui = await $.ui.mount({ plugin: MENU_PLUGIN, component: 'ContextMenu', props, surface: 'desktop' } as never)
  try {
    return (await ui.findAll({ type: 'Button' })).map(found => ({ key: found.key, label: found.props.label }))
  } finally {
    await ui.unmount()
  }
}

// Mounts the context menu opened on `href` and picks the row with `key`.
async function pickMenuRow($: Dollar, href: string, key: string): Promise<void> {
  const ui = await $.ui.mount({ plugin: MENU_PLUGIN, component: 'ContextMenu', props: { link: { href } }, surface: 'desktop' } as never)
  try {
    await ui.press({ key })
  } finally {
    await ui.unmount()
  }
}

describe('issue link context menu (#690)', () => {
  // @SCN001 (AC1, FR2, FR3): an issue link of this repository gets the three rows, whatever form the origin remote takes.
  const REMOTE_FORMS: [string, string][] = [
    ['https://github.com/Nunley-Media-Group/nmg-sdlc.git', MENU_REPO_HREF],
    ['git@github.com:Nunley-Media-Group/nmg-sdlc.git', 'https://github.com/nunley-media-group/NMG-SDLC/issues/690'],
    ['ssh://git@github.com/Nunley-Media-Group/nmg-sdlc', 'https://github.com/Nunley-Media-Group/nmg-sdlc/issues/690#issuecomment-1'],
  ]
  for (const [remote, href] of REMOTE_FORMS) {
    test(`@SCN001 #690 an issue link ${href} with origin ${remote} gets three rows`, async ($, on) => {
      const world = engine(on)
      world.remote = { exitCode: 0, stdout: `${remote}\n` }
      await start($, world)
      expect(await menuButtons($, href)).toEqual(MENU_ROWS.map(({ key, label }) => ({ key, label })))
    })
  }

  // @SCN002 (AC1): picking a row fills the prompt box with its command, and no prompt is submitted.
  for (const { label, key, command } of MENU_ROWS) {
    test(`@SCN002 #690 picking "${label}" fills the prompt box with "${command}" without submitting`, async ($, on) => {
      const world = engine(on)
      await start($, world)
      expect(await menuButtons($, MENU_REPO_HREF)).toHaveLength(MENU_ROWS.length)
      await pickMenuRow($, MENU_REPO_HREF, key)
      expect(world.fills).toEqual([command])
      expect(world.prompts).toEqual([])
    })
  }

  // @SCN003 (AC2): another link or target adds no rows, and the host's menu is left as it is.
  const OTHER_TARGETS: [string, string | object][] = [
    ['a link to https://github.com/Nunley-Media-Group/nmg-sdlc/pull/700', 'https://github.com/Nunley-Media-Group/nmg-sdlc/pull/700'],
    ['a link to https://github.com/Nunley-Media-Group/other-repo/issues/690', 'https://github.com/Nunley-Media-Group/other-repo/issues/690'],
    ['a link to https://github.com/Nunley-Media-Group/nmg-sdlc/issues/690abc', 'https://github.com/Nunley-Media-Group/nmg-sdlc/issues/690abc'],
    ['a link to https://example.com/issues/690', 'https://example.com/issues/690'],
    ['selected text with no link', MENU_SELECTION],
  ]
  for (const [target, href] of OTHER_TARGETS) {
    test(`@SCN003 #690 the menu on ${target} adds no rows`, async ($, on) => {
      const world = engine(on)
      await start($, world)
      expect(await menuButtons($, href)).toEqual([])
      expect(world.fills).toEqual([])
      // A menu with no link never reads the remote.
      if (typeof href !== 'string') expect(world.remoteRuns).toEqual([])
    })
  }

  // @SCN004 (AC2, FR1, FR2): an origin remote that cannot be read, or is not on GitHub, adds no rows, and that failed
  // resolution is kept: a later menu on an issue link does not run git again.
  const UNUSABLE_REMOTES: [string, World['remote']][] = [
    ['git remote get-url origin exits non-zero', { exitCode: 2, stdout: '' }],
    ['git remote get-url origin cannot start', { throws: 'git is not available' }],
    ['the origin remote is "https://gitlab.com/group/nmg-sdlc.git"', { exitCode: 0, stdout: 'https://gitlab.com/group/nmg-sdlc.git\n' }],
  ]
  for (const [state, remote] of UNUSABLE_REMOTES) {
    test(`@SCN004 #690 an unusable remote (${state}) adds no rows`, async ($, on) => {
      const world = engine(on)
      world.remote = remote
      await start($, world)
      expect(await menuButtons($, MENU_REPO_HREF)).toEqual([])
      expect(await menuButtons($, MENU_REPO_HREF)).toEqual([])
      expect(world.remoteRuns).toEqual([['git', 'remote', 'get-url', 'origin']])
    })
  }

  // @SCN005 (FR1): the repository is resolved once per session, however many menus open on an issue link.
  test('@SCN005 #690 the repository is resolved once per session', async ($, on) => {
    const world = engine(on)
    await start($, world)
    for (let opened = 0; opened < 3; opened += 1) {
      expect(await menuButtons($, MENU_REPO_HREF)).toHaveLength(MENU_ROWS.length)
    }
    expect(world.remoteRuns).toEqual([['git', 'remote', 'get-url', 'origin']])
  })

  // @SCN006 (AC3, FR1): a terminal-only session that runs a command and opens menus on targets without a link never reads the remote.
  test('@SCN006 #690 a terminal session never resolves the remote', async ($, on) => {
    const world = engine(on)
    await start($, world)
    await typedCommand($, world, 'sdlc-status')
    expect(await menuButtons($, undefined)).toEqual([])
    expect(world.remoteRuns).toEqual([])
  })
})
