import type { CommandRunResult, EngineInterface, Register, TurnStepInput } from 'claude-code'
import {
  DIRECT_COMMANDS,
  INTERACTIVE_COMMANDS,
  SDLC_MODELS,
  executeGoalCondition,
  executeGoalRequest,
  executeGoalStoppedLine,
  executeModelRefusal,
  interactiveHeadlessMessage,
  isExecuteSuperviseCommand,
  issueLinkNumber,
  materializePluginRootCommand,
  materializePluginRootPath,
  materializePluginRootToolInput,
  mergeChecksArgv,
  mergeChecksCwd,
  mergeChecksVerdict,
  mergeGuardInvocations,
  parseGitHubRemote,
  parseInteractiveSlash,
  type GitHubRepository,
  registeredCommandValidations,
  registeredValidationMatch,
  waitingBandLines,
  writeSpecFinishedSelection,
  writeSpecMergeIssue,
  writeSpecMergeResult,
  writeSpecPublication,
} from '../src/host-events.mjs'
import {
  ACTIVE_AGENT_STATUSES,
  agentBody,
  backgroundTaskOf,
  boardLines,
  checkInNotice,
  deliverySnapshot,
  deliveryStatusText,
  emptyAgentRecord,
  executeOutcomeNotice,
  executeResultPath,
  executeResultText,
  headlessHold,
  HOST_HEARTBEAT_MS,
  hostResponse,
  missingResultText,
  reconcileBackground,
  recordBackgroundStart,
  recordStepStart,
  recordToolCall,
  recordTurnEnd,
  SETTLED_AGENT_STATUSES,
  stoppedWorkerDenial,
  validateHostRequest,
  type AgentRecord,
} from '../src/execute-host.mjs'
import {
  executeCards,
  type ExecuteClosingCard,
  type ExecuteReportCard,
} from '../src/execute-report-cards.mjs'

type Published = { issue: number; slug: string }

// The props of a `ToolUse` row that the report cards read (#689).
type ToolUseRowProps = {
  tool?: unknown
  isRunning?: unknown
  input?: { command?: unknown } | null
  output?: { stdout?: unknown } | null
}

// Whether a Bash command runs the controller's `supervise`, `wait` or `decide` subcommand, from any spelling of the script
// path (#689). It is defined here, not in the Jest-covered `src/execute-report-cards.mjs`, because only this module reads
// it and the hooks suite exercises both its matching and its refusing rows.
const EXECUTE_REPORT_COMMAND = /sdlc-execute\.mjs["']?\s+(supervise|wait|decide)\b/

function isExecuteReportCommand(command: unknown): boolean {
  return typeof command === 'string' && EXECUTE_REPORT_COMMAND.test(command)
}

// The text rows of a report card (#689, AC1, FR3, FR6): the gate and the finding count show only together, as the report
// carries them; the non-passing count shows when the report carries its list.
function reportRows(card: ExecuteReportCard): string[] {
  const rows = [`#${card.issue} ${card.stage} · ${card.kind} report`]
  if (card.gate !== null && card.findings !== null) rows.push(`gate: ${card.gate}`, `findings: ${card.findings}`)
  if (card.nonPassing !== null) rows.push(`non-passing validations: ${card.nonPassing}`)
  if (card.reason !== null) rows.push(`check-in reason: ${card.reason}`)
  if (card.budget !== null) rows.push(`budget: ${card.budget.elapsedSeconds}s elapsed, threshold ${card.budget.thresholdSeconds}s`)
  rows.push(`decisions: ${card.decisions.length > 0 ? card.decisions.join(', ') : 'none'}`)
  return rows
}

type Rendered = { ok: true; text: string } | { ok: false; message: string }

type Engine = EngineInterface

// A controller request's answer: `agentId` on a started subagent or a delivered message, `deny` on a refusal.
type Fields = { ok: boolean; agentId?: string; deny?: string }

// A request the controller wrote into the execute session directory.
type Request = {
  kind: string
  session: string
  n: number
  issue?: number
  step?: string
  entry?: string
  agent?: string
  name?: string
  model?: string
  effort?: string | null
  permissionMode?: string
  promptFile?: string
  cwd?: string
  agentId?: string
  text?: string
}

// One bounded wait on an engine call: the timer period at which it ends, and the rejection that ends it.
type Bound = { at: number; expire: () => void }

// A stage subagent this session started, the settings its turns run on, and the worktree its spawn request named.
type WorkerSpec = { dir: string; issue: number; step: string; model: string; effort: string | null; cwd: string }

// A report the waiting band names (#688): its seq, and the issue and stage its report file names. Either is unknown when
// the file does not read or names none.
type WaitingReport = { seq: number; issue: unknown; stage: unknown }

// One /sdlc-execute session the hooks module services: its directory, the requests answered, and the
// reports already announced to the supervising session.
type Bridge = {
  session: string
  cwd: string
  dir: string
  claudeSessionId: string
  busy: boolean
  finished: boolean
  // When the bridge started: a directory that supervise has not created yet is waited for up to HOST_HEARTBEAT_MS.
  startedAt: number
  // When the last heartbeat was written; null until the directory exists and the first one is written. It moves only
  // after a write that succeeded, so a failed write is tried again on the next timer period.
  heartbeatAt: number | null
  // A heartbeat write is in flight: the timer and the bridge pass never write two at once.
  beating: boolean
  // The session directory has been listed, so a heartbeat may be written there. Writing earlier would create the
  // directory before supervise does, and supervise refuses a session whose directory exists.
  dirSeen: boolean
  // The timer periods counted so far, and the bounded engine calls still waited on (see `bounded`).
  periods: number
  bounds: Set<Bound>
  // The bridge this one replaced before its session directory existed: it keeps servicing its own session until
  // this one's directory appears, and is the live bridge again if it never does.
  previous: Bridge | null
  latestAt: number
  handled: Set<number>
  announced: Set<number>
  cancel: () => void
  // The git common directory the shared delivery state lives under (#686): undefined until first needed, null when git
  // cannot name it.
  commonDir: string | null | undefined
  // The status line this bridge last set (#686); undefined when it set none, or has cleared its line.
  statusText: string | undefined
  // The report this bridge holds for the band (#688): the lowest undecided report it has not announced because the main
  // loop is busy or has been idle for less than NOTICE_IDLE_MS. Null when none waits, or once it is announced.
  waiting: WaitingReport | null
}

const ARGUMENT_HINTS: Record<string, string> = {
  'sdlc-draft-issue': '[need]',
  'sdlc-write-spec': '[#N]',
  'sdlc-onboard-project': '',
  'sdlc-upgrade-project': '',
  'sdlc-steering': '[request]',
  'sdlc-run-retro': '',
  'sdlc-execute': '[--check-in-seconds N] [#N ...]',
}

// Names every published issue, so a held Continue stays visible to the person.
function pendingContinuationNotice(published: Published[]): string {
  const issues = published.map(({ issue }) => `#${issue}`).join(', ')
  return `NMG SDLC: write-spec published ${issues}; the Continue picker opens in plan mode after the next turn that ends with an empty prompt box.`
}

const FINISHED_EXIT_NOTICE =
  'NMG SDLC: write-spec finished, but plan mode is still active; Shift+Tab exits it.'
const FINISHED_EXIT_PROMPT =
  'write-spec Finished: call ExitPlanMode now as your only action, with no other output.'
const RENDER_TIMEOUT_MS = 120_000
// The merge guard's check lookup for one `gh pr merge` (#657).
const MERGE_CHECKS_TIMEOUT_MS = 30_000
// The plugin's name as the host reports it on a ui.render event (#688).
const PLUGIN_NAME = 'nmg-sdlc'

// The stage subagent bridge: the controller's request channel is serviced at this tick, the heartbeat is
// written at HEARTBEAT_MS, a worker's latest text refreshed at LATEST_TEXT_MS, and a waiting report is
// announced once the main loop has been idle for NOTICE_IDLE_MS.
const BRIDGE_TICK_MS = 1_000
const HEARTBEAT_MS = 15_000
const LATEST_TEXT_MS = 15_000
const NOTICE_IDLE_MS = 5_000
// The longest the bridge waits on one engine call that the heartbeat or the controller's requests sit behind. A call
// that has not answered by then is treated as failed, so one call that never answers cannot stop the bridge.
const ENGINE_CALL_TIMEOUT_MS = 30_000
// Registering and starting a stage subagent may take longer than the other calls.
const SPAWN_TIMEOUT_MS = 120_000
const LATEST_TEXT_CHARS = 2_000
// Tools a stage subagent may never call: it has no user to answer and no plan mode to enter or leave.
const SUBAGENT_DISALLOWED = ['AskUserQuestion', 'EnterPlanMode', 'ExitPlanMode']
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
const SESSION_LINE = new RegExp(`^NMG_SDLC_EXECUTE_SESSION: (${UUID})$`, 'm')
// A command that runs the controller's supervise: `[env] [NAME=value ...] <node> [flags] <path>/sdlc-execute.mjs
// supervise` at the start of the command or after a shell separator outside quotes (see withExecuteSession), so a
// search or a quoted string that only mentions the text never matches. Node may be named by any path.
const NODE_PROGRAM = String.raw`(?:"[^"\n]*[\\/]node(?:\.exe)?"|'[^'\n]*[\\/]node(?:\.exe)?'|(?:[^\s"';&|()]*[\\/])?node(?:\.exe)?)`
const EXECUTE_SCRIPT = String.raw`(?:"[^"\n]*sdlc-execute\.mjs"|'[^'\n]*sdlc-execute\.mjs'|[^\s"';&|]*sdlc-execute\.mjs)`
const CONTROLLER_SUPERVISE = new RegExp(String.raw`(?:^|[;&|(\n])\s*(?:env\s+(?:-\S+\s+)*)?(?:[A-Za-z_]\w*=\S*\s+)*` +
  String.raw`${NODE_PROGRAM}\s+(?:-[^\s"';&|]*\s+)*${EXECUTE_SCRIPT}\s+supervise\b`, 'g')
// A `--session <uuid>` the supervise call already passes, read from its arguments.
const GIVEN_SESSION = new RegExp(`^[^|;&\\n]*?\\s--session\\s+["']?(${UUID})`)
const REQUEST_FILE = /^request-([1-9]\d*)\.json$/
const REPORT_FILE = /^report-([1-9]\d*)\.json$/
const DECISION_FILE = /^decision-([1-9]\d*)\.json$/
// A stage subagent's agent record in the bridge directory: the file name carries the agent id (#686).
const AGENT_RECORD_FILE = /^agent-(.+)\.json$/
const RESULT_FILE = 'result.json'
// Exits 0 while the pid named by its argument is running; the hooks module imports no Node built-ins.
const PID_ALIVE_SCRIPT = 'try{process.kill(Number(process.argv[1]),0)}catch(e){process.exit(e.code==="EPERM"?0:1)}'
const PID_CHECK_TIMEOUT_MS = 10_000
// The `sdlc-status.mjs --json` run behind the prompt-box suggestion (#683).
const STATUS_TIMEOUT_MS = 60_000
// The `sdlc-status.mjs --json` run behind the session-start notice of abandoned runs (#684).
const ABANDONED_STATUS_TIMEOUT_MS = 60_000

// One write-spec run per process: plan approval may clear context, so
// published[] must outlive the conversation. Each new /sdlc-write-spec
// invocation starts a fresh list.
const writeSpec = {
  published: [] as Published[],
  // Merges whose Bash call moved to the background, by issue, until their
  // result is read in a later call.
  backgrounded: new Set<number>(),
  pending: false,
  // A write-spec session (the command or its continuation) is running.
  active: false,
  // A Finished selection awaits the end of its reply turn.
  exitPending: false,
}
// The /sdlc-execute run in this session. supervise is refused until its goal is
// set; pendingIssues holds the issues a `goal` helper result named, until the
// turn that ran that helper completes.
const execute = {
  active: false,
  goalSet: false,
  pendingIssues: null as number[] | null,
}
const recordedPublications = new Set<string>()
let interactive = true
// The one prompt that asks the model to leave plan mode after Finished was sent.
let exitNudged = false
// The running command's model: main-loop requests name it until the person
// submits their own prompt or the session model changes. The session model
// itself is never set.
let modelOverride: { command: string; model: string; sessionModel: string } | null = null
// Stage subagents this session started, by agentId, and the agentIds whose stop was requested.
const workers = new Map<string, WorkerSpec>()
const stopped = new Set<string>()
// Agent record writes per agent, in order, so concurrent hook events never interleave a read and write.
const agentQueues = new Map<string, Promise<unknown>>()
let bridge: Bridge | null = null
// The supervised sessions whose run outcome was already notified (#678), so a session's result is raised once across bridges.
const notifiedSessions = new Set<string>()
// Whether the main loop is mid-turn, and when it last became idle; a report is announced only after idleness.
let mainBusy = false
let mainIdleSince = 0
// The lines the waiting band shows above the prompt (#688), as the host was last told to draw them.
let bandLines: string[] = []
// A headless /sdlc-execute run has no UI; its goal handshake completes before its turn ends.
let headlessRun = false
// Whether the turn the person's prompt started runs an nmg-sdlc command, so its end may suggest the next one (#683).
let sdlcTurn = false
// The main-loop model requests (turn.step) so far: a suggestion read before a later request has started is dropped (#683).
let turnSeq = 0

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

// `work`, or a rejection once `ms` of the bridge's timer periods have passed without its answer. The call itself is
// not cancelled: only the wait ends, so the caller can go on. The bound is counted in the periods the bridge timer
// already fires, so it costs no engine call of its own; a bridge whose timer has stopped waits without a bound.
async function bounded<T>(state: Bridge, work: Promise<T>, ms: number, what: string): Promise<T> {
  let wait: Bound | undefined
  const expired = new Promise<never>((_, reject) => {
    wait = {
      at: state.periods + Math.ceil(ms / BRIDGE_TICK_MS),
      expire: () => reject(new Error(`${what} did not answer within ${ms / 1000} seconds`)),
    }
    state.bounds.add(wait)
  })
  // A late rejection of `work` after the timeout has no other handler.
  work.catch(() => undefined)
  try {
    return await Promise.race([work, expired])
  } finally {
    if (wait !== undefined) state.bounds.delete(wait)
  }
}

// Counts one bridge timer period and ends every bounded wait whose period has come.
function countPeriod(state: Bridge): void {
  state.periods += 1
  for (const wait of state.bounds) {
    if (wait.at > state.periods) continue
    state.bounds.delete(wait)
    wait.expire()
  }
}

function refusal(deny: string): Fields {
  return { ok: false, deny }
}

// The first denial for a `gh pr merge` in a Bash command, or null when every merge in it may run (#657). Each
// merge's checks are read first; a lookup that throws is an unreadable check state. The lookup runs where the merge
// will: in the directory an earlier `cd` of the command names, else in the calling stage worker's worktree (`base`),
// else in the session's directory. gh then resolves a number or the current branch against that directory's repository.
async function mergeDenial($: Engine, command: string, base?: string): Promise<string | null> {
  for (const invocation of mergeGuardInvocations(command)) {
    let result: { exitCode: number; stdout: string; stderr: string }
    try {
      const cwd = mergeChecksCwd(invocation, base ?? (invocation.cwd === null ? undefined : await $.session.cwd()))
      result = await $.process.run(mergeChecksArgv(invocation), {
        timeoutMs: MERGE_CHECKS_TIMEOUT_MS, ...(cwd === null ? {} : { cwd }),
      })
    } catch (error) {
      result = { exitCode: -1, stdout: '', stderr: errorText(error) }
    }
    const verdict = mergeChecksVerdict(invocation, result)
    if (verdict.deny !== undefined) return verdict.deny
  }
  return null
}

async function render($: Engine, args: string[]): Promise<Rendered> {
  const script = `${$.plugin.root}/scripts/sdlc-render-prompt.mjs`
  try {
    const cwd = await $.session.cwd()
    const { exitCode, stdout, stderr } = await $.process.run(
      ['node', script, '--project', cwd, ...args],
      { timeoutMs: RENDER_TIMEOUT_MS },
    )
    if (exitCode === 0 && stdout.length > 0) return { ok: true, text: stdout }
    let message = stderr.trim() || `prompt render exited ${exitCode}`
    try {
      // A diagnostic beyond the bare reason code, such as the file and field of an invalid setting, is shown too.
      const parsed = JSON.parse(message)
      const reasonCode = typeof parsed.reasonCode === 'string' ? parsed.reasonCode : message
      message = typeof parsed.message === 'string' && parsed.message.length > 0 && parsed.message !== reasonCode
        ? `${reasonCode}: ${parsed.message}`
        : reasonCode
    } catch { /* plain text */ }
    return { ok: false, message }
  } catch (error) {
    return { ok: false, message: errorText(error) }
  }
}

// A session has a UI for interactive commands when a surface is attached, or when the host offers AskUserQuestion,
// which only a session that can answer questions lists (`claude -p` lists neither). The roster is read first, so a
// session with a surface makes no tool-list call.
async function hasUi($: Engine): Promise<boolean> {
  if ((await $.session.surfaces()).length > 0) return true
  try {
    return (await $.tool.list()).some(({ name }) => name === 'AskUserQuestion')
  } catch {
    return false
  }
}

// Enter native plan mode with `text` as its first turn: a bare `/plan` enables
// plan mode (and only shows the plan when plan mode is already on), then the
// text is submitted as the person's own prompt. A session with no `/plan`
// command (an SDK-hosted one) enters plan mode through the EnterPlanMode tool.
async function submitInPlanMode($: Engine, text: string): Promise<boolean> {
  try {
    await $.command.run({ command: 'plan', args: '' })
  } catch (error) {
    $.ui.log(`NMG SDLC: /plan failed: ${errorText(error)}`, { to: 'debug' })
    try {
      const entered = await $.tool.call({ tool: 'EnterPlanMode' })
      if (entered.deny !== undefined) {
        $.ui.log(`NMG SDLC: EnterPlanMode denied: ${entered.deny}`, { to: 'debug' })
        return false
      }
    } catch (error) {
      $.ui.log(`NMG SDLC: EnterPlanMode failed: ${errorText(error)}`, { to: 'debug' })
      return false
    }
  }
  await $.prompt.submit({ text, asUser: true })
  return true
}

function startInteractiveCommand(command: string): void {
  if (command === 'sdlc-write-spec') {
    Object.assign(writeSpec, { published: [], backgrounded: new Set<number>(), pending: false, active: true, exitPending: false })
    exitNudged = false
  } else {
    Object.assign(writeSpec, { active: false, exitPending: false })
  }
  if (command === 'sdlc-execute') Object.assign(execute, { active: true, goalSet: false, pendingIssues: null })
  else Object.assign(execute, { active: false, pendingIssues: null })
}

// A command without a table model (`/sdlc-execute`) keeps the session model.
async function startModelOverride($: Engine, command: string): Promise<void> {
  const model = SDLC_MODELS.commands[command]
  try {
    modelOverride = model ? { command, model, sessionModel: await $.session.model() } : null
  } catch {
    modelOverride = null
  }
}

// `/sdlc-execute` supervises its workers only on an Opus or Fable session; an
// unreadable model is refused as `unknown`.
async function executeRefusal($: Engine): Promise<string | null> {
  let model: string | undefined
  try { model = await $.session.model() } catch { /* unknown */ }
  return executeModelRefusal(model)
}

// The request a main-loop step sends while a command's model override holds;
// any other step, or a host failure, goes out as the engine resolved it. A stage
// subagent's step runs on the model and effort its spawn request named.
async function overrideStep($: Engine, e: TurnStepInput): Promise<TurnStepInput> {
  if (e.agentId !== undefined) {
    const worker = workers.get(e.agentId)
    if (worker === undefined) return e
    return { ...e, model: worker.model, ...(worker.effort !== null ? { effort: worker.effort } : {}) } as TurnStepInput
  }
  if (modelOverride === null) return e
  try {
    if ((await $.session.model()) !== modelOverride.sessionModel) {
      modelOverride = null
      return e
    }
  } catch {
    return e
  }
  return { ...e, model: modelOverride.model }
}

// A decision-card write-spec render (`/sdlc-run write-spec`) is not a hooks-started run, so its
// publications get no Continue prompt (#784, FR2).
function isDecisionCardWriteSpecRender(command: string): boolean {
  return /sdlc-render-prompt\.mjs/.test(command)
    && /--consumer[=\s]+["']?sdlc-write-spec(?![\w-])/.test(command)
    && /--gates[=\s]+["']?decision-cards(?![\w-])/.test(command)
}

// Records one merged publication once per tool call and per issue, and marks
// the Continue prompt pending. Only a write-spec run the hooks module started
// records publications (#784, FR1).
function recordPublication($: Engine, toolUseId: string, publication: Published): void {
  if (!writeSpec.active || recordedPublications.has(toolUseId)) return
  recordedPublications.add(toolUseId)
  if (writeSpec.published.some(({ issue }) => issue === publication.issue)) return
  writeSpec.published.push({ issue: publication.issue, slug: publication.slug })
  writeSpec.pending = true
  void refreshBand($)
}

// A backgrounded merge's sole JSON result arrives in a later Bash or Read
// call; it counts once, while its issue is still outstanding.
function recordBackgrounded($: Engine, toolUseId: string, text: unknown): void {
  const result = writeSpecMergeResult(text)
  if (result === null || !writeSpec.backgrounded.has(result.issue)) return
  writeSpec.backgrounded.delete(result.issue)
  recordPublication($, toolUseId, { issue: result.issue, slug: result.slug })
}

// A merged write-spec publication is recorded from its merge result; the
// Continue prompt is submitted in plan mode once the turn ends, so
// post-merge remediation finishes first. Any host failure keeps it pending.
async function submitContinuation($: Engine): Promise<void> {
  try {
    const box = await $.prompt.read()
    // Plan mode needs a UI; hasUi decides, as it does for interactive commands.
    if (!(await hasUi($)) || box.text !== '') {
      $.ui.toast(pendingContinuationNotice(writeSpec.published))
      return
    }
    writeSpec.pending = false
    const rendered = await render($, [
      '--consumer', 'sdlc-write-spec',
      '--published', JSON.stringify(writeSpec.published),
    ])
    if (!rendered.ok || !(await submitInPlanMode($, rendered.text))) {
      writeSpec.pending = true
      $.ui.toast(pendingContinuationNotice(writeSpec.published))
      return
    }
    writeSpec.active = true
  } catch {
    writeSpec.pending = true
    $.ui.toast(pendingContinuationNotice(writeSpec.published))
  } finally {
    await refreshBand($)
  }
}

// Sets the run's /goal once its issues are known. supervise stays refused until
// the goal is set; a failure keeps it refused and has the session print the
// goal_unavailable stop line instead.
async function setExecuteGoal($: Engine, issues: number[]): Promise<void> {
  try {
    const condition = executeGoalCondition(issues)
    if (condition === null) throw new Error('goal issues are invalid')
    if (!(await $.command.list()).some(({ name }) => name === 'goal')) throw new Error('goal command unavailable')
    // Set before the goal's own turn, so that turn's supervise passes the gate.
    execute.goalSet = true
    await $.command.run({ command: 'goal', args: condition })
  } catch (error) {
    execute.goalSet = false
    void $.prompt.submit({
      text: `NMG SDLC: setting the /goal failed. Print exactly this line and stop without running supervise: ${executeGoalStoppedLine(errorText(error))}`,
    })
  }
}

// ---------------------------------------------------------------------------
// Stage subagents: the controller's request channel, the worker records and the
// supervising session's heartbeat, reports and check-in notices.
// ---------------------------------------------------------------------------

function agentPath(dir: string, agentId: string): string {
  return `${dir}/agent-${agentId}.json`
}

async function readJsonFile<T>($: Engine, path: string): Promise<T | null> {
  try {
    return JSON.parse(await $.fs.read(path)) as T
  } catch {
    return null
  }
}

async function writeJsonFile($: Engine, path: string, value: unknown): Promise<void> {
  await $.fs.write(path, `${JSON.stringify(value, null, 2)}\n`)
}

// Runs `job` after the agent's earlier record writes, so a read and its write never interleave with another.
function queueAgent(agentId: string, job: () => Promise<void>): Promise<void> {
  const next = (agentQueues.get(agentId) ?? Promise.resolve()).then(job)
  agentQueues.set(agentId, next.catch(() => undefined))
  return next
}

async function updateAgent(
  $: Engine,
  dir: string,
  agentId: string,
  change: (record: AgentRecord) => AgentRecord,
): Promise<void> {
  const path = agentPath(dir, agentId)
  const current = (await readJsonFile<AgentRecord>($, path)) ?? emptyAgentRecord(agentId, await $.clock.now())
  await writeJsonFile($, path, change(current))
}

// A stop event lists the session's in-flight background tasks, so a settled worker's tracked commands that have
// exited are dropped without the worker taking another turn. A missing record, or one with nothing to drop, is not
// written. With `since` (the main loop's stop), only a settled worker is reconciled, and a command it started at or
// after `since` is kept, since the stop's list predates it. A failure is ignored: the stop's outcome never depends
// on it.
async function reconcileWorker($: Engine, agentId: string, inFlight: unknown, since?: number): Promise<void> {
  const worker = workers.get(agentId)
  if (worker === undefined) return
  await queueAgent(agentId, async () => {
    const path = agentPath(worker.dir, agentId)
    const record = await readJsonFile<AgentRecord>($, path)
    if (record === null || !Array.isArray(record.background) || record.background.length === 0) return
    if (since !== undefined && !SETTLED_AGENT_STATUSES.includes(record.status)) return
    const reconciled = reconcileBackground(record, inFlight, await $.clock.now(), since)
    if (reconciled !== record) await writeJsonFile($, path, reconciled)
  }).catch(() => undefined)
}

// The main loop's stop reconciles every settled stage worker at once, against the list taken at that stop.
async function reconcileSettledWorkers($: Engine, inFlight: unknown): Promise<void> {
  try {
    const since = await $.clock.now()
    await Promise.all([...workers.keys()].map((agentId) => reconcileWorker($, agentId, inFlight, since)))
  } catch {
    // The headless hold still decides the stop.
  }
}

function executeDir(cwd: string, session: string): string {
  return `${cwd}/.nmg-sdlc/execute/${session}`
}

// For a command that runs the controller's supervise: the command with `--session <session>` after its supervise
// token, and the session it runs under; a command that already passes `--session <uuid>` keeps it. Any other
// command gets null.
function withExecuteSession(command: string, session: string): { command: string; session: string } | null {
  const match = [...command.matchAll(CONTROLLER_SUPERVISE)].find((candidate) => unquoted(command, candidate.index))
  if (match === undefined) return null
  const end = match.index + match[0].length
  const given = GIVEN_SESSION.exec(command.slice(end))?.[1]
  if (given !== undefined) return { command, session: given }
  return { command: `${command.slice(0, end)} --session ${session}${command.slice(end)}`, session }
}

// True when position `at` of a shell command lies outside every quoted string.
function unquoted(command: string, at: number): boolean {
  let quote: string | null = null
  for (let i = 0; i < at; i++) {
    const c = command[i]
    if (quote === "'") {
      if (c === "'") quote = null
    } else if (c === '\\') {
      i++
    } else if (quote === '"') {
      if (c === '"') quote = null
    } else if (c === '"' || c === "'") {
      quote = c
    }
  }
  return quote === null
}

// Clears the status line the bridge set (#686). A bridge that set none clears nothing; a refused clear is ignored.
function clearDeliveryStatus($: Engine, state: Bridge): void {
  if (state.statusText === undefined) return
  state.statusText = undefined
  try {
    $.ui.status(undefined)
  } catch {
    // The line is left to the host.
  }
}

function stopBridge($: Engine, state: Bridge): void {
  state.finished = true
  state.waiting = null
  if (bridge === state) bridge = null
  if (!state.busy) state.cancel()
  clearDeliveryStatus($, state)
  void refreshBand($)
}

// Ends a bridge whose session never started. The bridge it replaced, still servicing its own session, is the live
// bridge again.
function abandonBridge($: Engine, state: Bridge): void {
  const previous = state.previous
  state.previous = null
  stopBridge($, state)
  if (previous !== null && !previous.finished && bridge === null) bridge = previous
  void refreshBand($)
}

// Starts servicing one supervised session's directory. The supervise call's session id is chosen before the
// command runs, so the bridge can start before supervise has created the directory: such a `pending` bridge keeps
// the bridge it replaces servicing its own session until the new directory appears. A bridge for a session that
// has announced itself ends the earlier one at once.
async function startBridge($: Engine, session: string, pending = false): Promise<void> {
  if (bridge?.session === session) return
  const replaced = bridge
  const previous = pending && replaced !== null ? (replaced.previous ?? replaced) : null
  if (replaced !== null) {
    for (const old of [replaced, replaced.previous]) if (old !== null && old !== previous) stopBridge($, old)
    replaced.previous = null
  }
  const cwd = await $.session.cwd()
  const claudeSessionId = await $.session.id()
  const state: Bridge = {
    session, cwd, dir: executeDir(cwd, session), claudeSessionId,
    busy: false, finished: false, startedAt: await $.clock.now(), heartbeatAt: null, beating: false, dirSeen: false, periods: 0, bounds: new Set(),
    previous, latestAt: 0,
    handled: new Set(), announced: new Set(), cancel: () => undefined, commonDir: undefined, statusText: undefined, waiting: null,
  }
  bridge = state
  // A period starts a pass, which writes the heartbeat first. While a pass is still running, the period writes the
  // heartbeat itself: a pass that waits on a slow engine call must not make the controller see the session as lost.
  const timer = $.clock.every(BRIDGE_TICK_MS, () => {
    countPeriod(state)
    if (state.finished) return
    if (state.busy) void heartbeat($, state)
    else void tick($, state)
  })
  state.cancel = () => timer.cancel()
  await tick($, state)
}

// Writes the session heartbeat when none was written within HEARTBEAT_MS. It runs from the bridge timer on its own,
// outside the pass's busy gate, and at the start of each pass. Nothing is written before the session directory has
// been seen. `heartbeatAt` moves only after the write succeeded, so a failed or unanswered write is tried again on
// the next period. It never throws.
async function heartbeat($: Engine, state: Bridge): Promise<void> {
  if (state.finished || state.beating) return
  state.beating = true
  try {
    if (!state.dirSeen) {
      await bounded(state, $.fs.list(state.dir), ENGINE_CALL_TIMEOUT_MS, 'the session directory listing')
      state.dirSeen = true
    }
    const now = await $.clock.now()
    if (state.finished || (state.heartbeatAt !== null && now - state.heartbeatAt < HEARTBEAT_MS)) return
    await bounded(
      state, writeJsonFile($, `${state.dir}/host.json`, { schemaVersion: 1, claudeSessionId: state.claudeSessionId, at: now }),
      ENGINE_CALL_TIMEOUT_MS, 'the heartbeat write',
    )
    state.heartbeatAt = now
  } catch {
    // The next period tries again.
  } finally {
    state.beating = false
  }
}

// One bridge pass: heartbeat, the controller's requests in order, the announcement of a waiting report, and
// each worker's latest text. A directory that supervise has not created yet is waited for, writing nothing,
// until HOST_HEARTBEAT_MS has passed; a directory missing after that, or a terminal result, ends the bridge.
async function tick($: Engine, state: Bridge): Promise<void> {
  if (state.busy) return
  state.busy = true
  try {
    let names: string[]
    try {
      names = (await $.fs.list(state.dir)).map((entry) => entry.name)
    } catch {
      if ((await $.clock.now()) - state.startedAt > HOST_HEARTBEAT_MS) abandonBridge($, state)
      return
    }
    // The session has started: the bridge it replaced is no longer needed.
    if (state.previous !== null) {
      stopBridge($, state.previous)
      state.previous = null
    }
    state.dirSeen = true
    // The first heartbeat is written as soon as the directory exists: the controller treats a session with no
    // fresh heartbeat as gone.
    await heartbeat($, state)
    const now = await $.clock.now()
    await serviceRequests($, state, names)
    if (names.includes(RESULT_FILE)) {
      stopBridge($, state)
      await notifyOutcome($, state)
      return
    }
    await announceReport($, state, names)
    await refreshLatestText($, state, now)
    await refreshDeliveryStatus($, state, names, now)
  } catch {
    // The next tick retries; a refused request was already answered with its deny.
  } finally {
    state.busy = false
    if (state.finished) state.cancel()
    void refreshBand($)
  }
}

// The terminal outcome of a supervised run (#678): the result record the controller writes under this Claude session
// when its session is the bridge's, else the session directory's result.json. Null when neither reads.
type Outcome = { status: unknown; lines: unknown }

async function executeOutcome($: Engine, state: Bridge): Promise<Outcome | null> {
  const record = await readJsonFile<{ schemaVersion?: unknown; session?: unknown; status?: unknown; lines?: unknown }>(
    $, `${state.cwd}/${executeResultPath(state.claudeSessionId)}`)
  if (record?.schemaVersion === 1 && record.session === state.session) return { status: record.status, lines: record.lines }
  const result = await readJsonFile<{ status?: unknown; stdout?: unknown; stderr?: unknown }>($, `${state.dir}/result.json`)
  if (result === null) return null
  const stdout = typeof result.stdout === 'string' ? result.stdout : ''
  const stderr = typeof result.stderr === 'string' ? result.stderr : ''
  return { status: result.status, lines: (result.status === 0 ? stdout : `${stderr}\n${stdout}`).split(/\r?\n/) }
}

// Raises a supervised run's outcome once per session (#678) as a `$.ui.notify` keyed by the supervised session and held
// until the person is back. A refused or rejected notification shows the same text as a toast. A session with no
// attached surface raises nothing. The session is recorded before anything else can fail, so no bridge notifies it twice.
async function notifyOutcome($: Engine, state: Bridge): Promise<void> {
  if (notifiedSessions.has(state.session)) return
  notifiedSessions.add(state.session)
  if ((await bounded(state, $.session.surfaces(), ENGINE_CALL_TIMEOUT_MS, 'the surface roster')).length === 0) return
  const outcome = await executeOutcome($, state)
  const text = outcome === null ? null : executeOutcomeNotice(outcome)
  if (text === null) return
  try {
    const sent = await bounded(
      state, $.ui.notify(text, { title: 'nmg-sdlc', key: state.session, untilBack: true }), ENGINE_CALL_TIMEOUT_MS, 'the notification')
    if (sent?.isSent !== false) return
  } catch {
    // A rejected notification falls through to the toast below.
  }
  $.ui.toast(text)
}

// Answers the controller's requests in number order, once each.
async function serviceRequests($: Engine, state: Bridge, names: string[]): Promise<void> {
  const numbers = names
    .map((name) => REQUEST_FILE.exec(name)?.[1])
    .filter((value): value is string => value !== undefined)
    .map(Number)
    .sort((left, right) => left - right)
  for (const n of numbers) {
    if (state.handled.has(n)) continue
    state.handled.add(n)
    await answerRequest($, state, n)
  }
}

async function answerRequest($: Engine, state: Bridge, n: number): Promise<void> {
  const responsePath = `${state.dir}/response-${n}.json`
  const request = await readJsonFile<Request>($, `${state.dir}/request-${n}.json`)
  const checked = validateHostRequest(request)
  let fields: Fields
  if (request === null || !checked.ok) {
    fields = refusal(checked.ok ? 'nmg-sdlc: invalid host request' : checked.deny)
  } else {
    try {
      fields = await serviceRequest($, state, request)
    } catch (error) {
      fields = refusal(`nmg-sdlc: request ${n} failed: ${errorText(error)}`)
    }
  }
  await writeJsonFile($, responsePath, hostResponse({ session: state.session, n }, fields))
}

async function serviceRequest($: Engine, state: Bridge, request: Request): Promise<Fields> {
  if (request.kind === 'spawn') return spawnWorker($, state, request)
  const agentId = request.agentId ?? ''
  if (request.kind === 'append') return appendToWorker($, state, agentId, request.text ?? '')
  if (request.kind === 'send') return sendToWorker($, state, agentId, request.text ?? '')
  return stopWorker($, state, agentId)
}

// Registers `execute-<entry>` with the request's model, effort and permission mode, and the stage agent's body as its
// system prompt, then starts the subagent with the controller's prompt file.
async function spawnWorker($: Engine, state: Bridge, request: Request): Promise<Fields> {
  const issue = request.issue ?? 0
  const step = request.step ?? ''
  const entry = request.entry ?? ''
  const name = `execute-${entry}`
  const definition = await readFile($, `${$.plugin.root}/agents/${request.agent ?? ''}.md`)
  if (definition === null) return refusal(`nmg-sdlc: stage agent definition agents/${request.agent ?? ''}.md is missing`)
  const prompt = await readFile($, `${state.dir}/${request.promptFile ?? ''}`)
  if (prompt === null) return refusal(`nmg-sdlc: stage prompt ${request.promptFile ?? ''} is unreadable`)
  try {
    await bounded(state, $.agent.register({
      name,
      description: `nmg-sdlc ${step} stage for #${issue}`,
      prompt: agentBody(definition),
      model: request.model ?? '',
      ...(request.effort ? { effort: request.effort } : {}),
      permissionMode: request.permissionMode ?? 'auto',
      disallowedTools: SUBAGENT_DISALLOWED,
    }), SPAWN_TIMEOUT_MS, 'the stage agent registration')
  } catch (error) {
    return refusal(`nmg-sdlc: stage agent registration rejected: ${errorText(error)}`)
  }
  let started: Awaited<ReturnType<Engine['agent']['spawn']>>
  const startedAt = await $.clock.now()
  const spawning = $.agent.spawn({
    prompt,
    subagentType: `nmg-sdlc:${name}`,
    description: `${step} #${issue}`,
    name: request.name,
    cwd: request.cwd,
  })
  try {
    started = await bounded(state, spawning, SPAWN_TIMEOUT_MS, 'the stage spawn')
  } catch (error) {
    // A spawn that answers after its refusal was sent started a subagent the controller does not know: it is stopped.
    void spawning.then((late) => {
      const lateId = 'agentId' in late ? late.agentId : undefined
      if (typeof lateId !== 'string') return undefined
      stopped.add(lateId)
      return $.tool.call({ tool: 'TaskStop', task_id: lateId } as never)
    }).catch(() => undefined)
    return refusal(`nmg-sdlc: stage spawn refused: ${errorText(error)}`)
  }
  const agentId = 'agentId' in started ? started.agentId : undefined
  if (typeof agentId !== 'string') {
    return refusal(`nmg-sdlc: stage spawn refused: ${'deny' in started && typeof started.deny === 'string' ? started.deny : 'no agent id'}`)
  }
  workers.set(agentId, {
    dir: state.dir, issue, step, model: request.model ?? '', effort: request.effort ?? null, cwd: request.cwd ?? '',
  })
  const at = await $.clock.now()
  // The record names the stage it runs and when it started, so the status line reads the bridge's running stages from
  // the bridge directory (#686).
  await queueAgent(agentId, () => writeJsonFile($, agentPath(state.dir, agentId), {
    ...emptyAgentRecord(agentId, at), status: 'running', issue, step, startedAt,
  }))
  return { ok: true, agentId }
}

async function readFile($: Engine, path: string): Promise<string | null> {
  try {
    return await $.fs.read(path)
  } catch {
    return null
  }
}

// The guidance enters the running subagent's conversation before its next model request; when the loop has
// ended, the same text resumes it as a message.
async function appendToWorker($: Engine, state: Bridge, agentId: string, text: string): Promise<Fields> {
  if (stopped.has(agentId)) return refusal(stoppedWorkerDenial())
  try {
    const row = await bounded(
      state, $.session.append({ agentId, message: { type: 'user', content: [{ type: 'text', text }] } }),
      ENGINE_CALL_TIMEOUT_MS, 'the append')
    // A refused append answers without a stored row's uuid; only a stored row counts as delivered.
    if (row && typeof row.uuid === 'string') return { ok: true }
  } catch {
    // A loop that has ended refuses the append; the message below resumes it.
  }
  return sendToWorker($, state, agentId, text)
}

async function sendToWorker($: Engine, state: Bridge, agentId: string, text: string): Promise<Fields> {
  if (stopped.has(agentId)) return refusal(stoppedWorkerDenial())
  try {
    const sent = await bounded(state, $.session.send({ to: { agentId }, text }), ENGINE_CALL_TIMEOUT_MS, 'the message')
    return sent.isDelivered ? { ok: true } : refusal(sent.reason ?? 'nmg-sdlc: message not delivered')
  } catch (error) {
    return refusal(`nmg-sdlc: message not delivered: ${errorText(error)}`)
  }
}

// Stops the subagent: its further tool calls are denied from now on. The stop is confirmed unless the subagent
// is still pending, running or waiting after TaskStop; a settled (idle) or no longer listed subagent is stopped.
// A failed list read confirms nothing: the subagent's status is unknown. The agent record is marked stopped: a worker
// this module spawned under its own session, or one it never saw spawn (an earlier session's, after a resume) whose
// record the requesting session already keeps; no record is created for an unknown id.
async function stopWorker($: Engine, state: Bridge, agentId: string): Promise<Fields> {
  const requestDir = state.dir
  stopped.add(agentId)
  try {
    await bounded(state, $.tool.call({ tool: 'TaskStop', task_id: agentId } as never), ENGINE_CALL_TIMEOUT_MS, 'the stop')
  } catch {
    // The status check below decides whether the stop held.
  }
  const listed = await bounded(state, $.agent.list(), ENGINE_CALL_TIMEOUT_MS, 'the agent list').catch(() => null)
  const status = listed?.find((agent) => agent.id === agentId)?.status
  const dir = workers.get(agentId)?.dir
    ?? ((await readJsonFile<AgentRecord>($, agentPath(requestDir, agentId))) === null ? undefined : requestDir)
  if (dir !== undefined) {
    const at = await $.clock.now()
    await queueAgent(agentId, () => updateAgent($, dir, agentId, (record) => ({
      ...record, status: status ?? record.status, stopped: true, updatedAt: at,
    })))
  }
  if (listed === null) return refusal(`nmg-sdlc: stop not confirmed for ${agentId}: status unknown`)
  if (status === undefined || !(ACTIVE_AGENT_STATUSES as readonly string[]).includes(status)) return { ok: true }
  return refusal(`nmg-sdlc: stop not confirmed for ${agentId}: status ${status}`)
}

// Once a report waits, the supervising session is prompted to fetch it, after the main loop has been idle.
async function announceReport($: Engine, state: Bridge, names: string[]): Promise<void> {
  const decided = new Set(names
    .map((name) => DECISION_FILE.exec(name)?.[1])
    .filter((value): value is string => value !== undefined)
    .map(Number))
  const pending = names
    .map((name) => REPORT_FILE.exec(name)?.[1])
    .filter((value): value is string => value !== undefined)
    .map(Number)
    .filter((seq) => !decided.has(seq))
    .sort((left, right) => left - right)
  const seq = pending[0]
  if (seq === undefined || state.announced.has(seq)) {
    state.waiting = null
    return
  }
  if (mainBusy || (await $.clock.now()) - mainIdleSince < NOTICE_IDLE_MS) {
    state.waiting = await heldReport($, state, seq)
    return
  }
  // Once announced, the report is no longer held, so the band stops naming it before the prompt is submitted (#688).
  state.waiting = null
  state.announced.add(seq)
  await bounded(
    state, $.prompt.submit({ text: checkInNotice({ session: state.session, seq, pluginRoot: $.plugin.root }) }),
    ENGINE_CALL_TIMEOUT_MS, 'the check-in notice')
}

// The report a bridge holds for the band (#688), read from its report file once per seq. Its issue and stage stay unknown
// when the file does not read.
async function heldReport($: Engine, state: Bridge, seq: number): Promise<WaitingReport> {
  if (state.waiting?.seq === seq) return state.waiting
  const report = await readJsonFile<{ issue?: unknown; stage?: unknown }>($, `${state.dir}/report-${seq}.json`)
  return { seq, issue: report?.issue, stage: report?.stage }
}

// Brings the band's lines up to date (#688): the report the live bridge holds, or the one its replaced bridge still holds
// while that bridge services its own session, then the write-spec continuation. The host is asked to redraw only when the
// lines change. The band never sets the status line or a notification.
async function refreshBand($: Engine): Promise<void> {
  try {
    const lines = waitingBandLines({
      report: bridge?.waiting ?? bridge?.previous?.waiting ?? null,
      published: writeSpec.published,
      continuationPending: writeSpec.pending,
    })
    if (lines.join('\n') === bandLines.join('\n')) return
    bandLines = lines
    await $.ui.invalidate('ui.render')
  } catch {
    // The band is drawn again at its next change.
  }
}

// Refreshes each running worker's latest transcript text at most every LATEST_TEXT_MS.
async function refreshLatestText($: Engine, state: Bridge, now: number): Promise<void> {
  if (now - state.latestAt < LATEST_TEXT_MS) return
  state.latestAt = now
  for (const [agentId, worker] of workers) {
    if (stopped.has(agentId) || worker.dir !== state.dir) continue
    const messages = await bounded(state, $.session.messages({ agentId }), ENGINE_CALL_TIMEOUT_MS, 'the worker transcript').catch(() => null)
    if (!Array.isArray(messages)) continue
    const latest = [...messages].reverse().find((message) => message.role === 'assistant' && message.text.length > 0)
    if (latest === undefined) continue
    const text = latest.text.slice(0, LATEST_TEXT_CHARS)
    await queueAgent(agentId, () => updateAgent($, worker.dir, agentId, (record) => ({ ...record, latestText: text, updatedAt: now })))
  }
}

// The stage workers this bridge started that are still running (#686), read from the agent records in the bridge
// directory. A record names its stage's issue, step and start, written when the worker spawned; it counts while its
// status has not settled, it is not marked stopped, its worker was not stopped here, and the host lists that subagent
// as active. A record an earlier session left behind (the directory is reused after a resume) names a subagent this
// session does not list, so a worker whose session died mid-turn is never shown as running. An unreadable record, one
// that names no stage, or a failed list read is not a running worker. The supervising session's `names` are the
// directory listing this tick read.
async function runningWorkers($: Engine, state: Bridge, names: string[]): Promise<{ issue: number; step: string; startedAt: number }[]> {
  const candidates: { agentId: string; issue: number; step: string; startedAt: number }[] = []
  for (const name of names) {
    const agentId = AGENT_RECORD_FILE.exec(name)?.[1]
    if (agentId === undefined || stopped.has(agentId)) continue
    const record = await readJsonFile<{ status?: unknown; stopped?: unknown; issue?: unknown; step?: unknown; startedAt?: unknown }>($, `${state.dir}/${name}`)
    if (record === null || record.stopped === true) continue
    if (typeof record.status === 'string' && SETTLED_AGENT_STATUSES.includes(record.status)) continue
    const { issue, step, startedAt } = record
    if (!Number.isSafeInteger(issue) || (issue as number) <= 0 || typeof step !== 'string' || !Number.isSafeInteger(startedAt)) continue
    candidates.push({ agentId, issue: issue as number, step, startedAt: startedAt as number })
  }
  if (candidates.length === 0) return []
  const listed = await bounded(state, $.agent.list(), ENGINE_CALL_TIMEOUT_MS, 'the agent list').catch(() => [])
  const active = new Set(listed
    .filter((agent) => (ACTIVE_AGENT_STATUSES as readonly string[]).includes(agent.status))
    .map((agent) => agent.id))
  return candidates.filter(({ agentId }) => active.has(agentId)).map(({ issue, step, startedAt }) => ({ issue, step, startedAt }))
}

// The git common directory the shared delivery state lives under (#686), resolved once per bridge: null when git cannot
// name it, so the status line then shows the running workers alone.
async function gitCommonDir($: Engine, state: Bridge): Promise<string | null> {
  if (state.commonDir !== undefined) return state.commonDir
  let commonDir: string | null = null
  try {
    const { exitCode, stdout } = await $.process.run(['git', 'rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd: state.cwd, timeoutMs: ENGINE_CALL_TIMEOUT_MS })
    if (exitCode === 0 && stdout.trim().length > 0) commonDir = stdout.trim()
  } catch {
    // Unresolved: the status line falls back to the running workers.
  }
  state.commonDir = commonDir
  return commonDir
}

// The in-flight issue records under the common directory (#686); an unreadable directory has none.
async function readInFlight($: Engine, commonDir: string): Promise<unknown[]> {
  const dir = `${commonDir}/nmg-sdlc/in-flight`
  let names: string[]
  try {
    names = (await $.fs.list(dir)).map((entry) => entry.name).filter((name) => name.endsWith('.json'))
  } catch {
    return []
  }
  const records = await Promise.all(names.map((name) => readJsonFile<unknown>($, `${dir}/${name}`)))
  return records.filter((record) => record !== null)
}

// Keeps this bridge's status line at the delivery text of its running stage workers (#686). The line is set only when
// its text changed, and a tick with no running worker clears a line this bridge had set. The shared state is read only
// while a worker runs, since the text needs a running stage's start. A failure leaves the line as it is for the next
// tick: the status line never fails the bridge.
async function refreshDeliveryStatus($: Engine, state: Bridge, names: string[], now: number): Promise<void> {
  try {
    const running = await runningWorkers($, state, names)
    let text: string | undefined
    if (running.length > 0) {
      const commonDir = await gitCommonDir($, state)
      const inFlight = commonDir === null ? [] : await readInFlight($, commonDir)
      const queue = commonDir === null ? null : await readJsonFile<unknown>($, `${commonDir}/nmg-sdlc/merge-queue.json`)
      text = deliveryStatusText(deliverySnapshot({ inFlight, queue, running, session: state.session }), now)
    }
    // A bridge that ended while this tick read the state keeps its line cleared.
    if (state.finished || text === state.statusText) return
    // Only a session with an attached surface shows the line, as the run notification does (#678): the roster read is
    // the fallback for a headless session, which draws no line and so has none to clear later.
    if (text !== undefined && (await bounded(state, $.session.surfaces(), ENGINE_CALL_TIMEOUT_MS, 'the surface roster')).length === 0) return
    // The bridge may have ended, and cleared its line, while the roster was read: it is not drawn again.
    if (state.finished) return
    $.ui.status(text)
    state.statusText = text
  } catch {
    // The next tick retries.
  }
}

async function daemonAlive($: Engine, dir: string): Promise<boolean> {
  const pid = (await readJsonFile<{ pid?: unknown }>($, `${dir}/daemon.json`))?.pid
  if (!Number.isSafeInteger(pid) || (pid as number) <= 0) return false
  try {
    const { exitCode } = await $.process.run(['node', '-e', PID_ALIVE_SCRIPT, String(pid)], { timeoutMs: PID_CHECK_TIMEOUT_MS })
    return exitCode === 0
  } catch {
    return false
  }
}

// A headless run ends when its main loop stops with no turn running, even while a stage worker waits on a
// background command. While the supervised session's daemon is alive and no result is recorded, the stop is
// blocked with the hold notice, whose foreground `wait --hold` keeps the session alive.
async function headlessHoldNotice($: Engine): Promise<string | null> {
  const state = bridge
  if (!headlessRun || state === null) return null
  let names: string[]
  try {
    names = (await $.fs.list(state.dir)).map((entry) => entry.name)
  } catch {
    return null
  }
  return headlessHold({
    headless: headlessRun, session: state.session, names,
    daemonAlive: await daemonAlive($, state.dir), pluginRoot: $.plugin.root,
  })
}

// `/sdlc-execute --result`: the recorded lines and exit status for this Claude session, or the no-record answer.
async function executeResult($: Engine): Promise<{ text: string; exitCode: number }> {
  const claudeSessionId = await $.session.id()
  const record = await readJsonFile<unknown>($, executeResultPath(claudeSessionId))
  return executeResultText(record) ?? missingResultText(claudeSessionId)
}

// One interactive command's gates and workflow, for a typed `command.run` and for a pasted prompt alike,
// so both reach the same refusals, model gate, render, plan mode and model override.
async function runInteractive($: Engine, name: string, args: string): Promise<CommandRunResult> {
  // `--result` reads the recorded outcome of an earlier run; it mutates nothing and needs no model gate.
  if (name === 'sdlc-execute' && args.trim() === '--result') return executeResult($)
  // The roster read at command time decides: a terminal, Claude Desktop, or remote-attached surface is a UI with plan
  // mode and AskUserQuestion, whatever `isInteractive` reported (the engine clears it for every SDK-hosted session).
  const noSurface = (await $.session.surfaces()).length === 0
  const headless = !interactive || noSurface
  // An empty roster is still a UI when the host offers AskUserQuestion (an SDK-hosted session that can ask questions).
  if (noSurface && name !== 'sdlc-execute' && !(await hasUi($))) {
    return { text: interactiveHeadlessMessage(name).trimEnd(), exitCode: 2 }
  }
  if (name === 'sdlc-execute') {
    const modelRefusal = await executeRefusal($)
    if (modelRefusal !== null) return { text: modelRefusal, exitCode: 1 }
  }
  // The gates have passed: this command's turn is an nmg-sdlc turn, so its end may suggest the next command (#683).
  sdlcTurn = true
  const rendered = await render($, ['--consumer', name, '--args', args])
  if (!rendered.ok) return { text: `NMG SDLC: /${name} could not render its workflow: ${rendered.message}` }
  startInteractiveCommand(name)
  // A new write-spec run clears any pending continuation, so the band drops its row (#688, FR2).
  void refreshBand($)
  await startModelOverride($, name)
  headlessRun = headless
  // Neither `/plan` nor the workflow prompt can start from inside this
  // command's own dispatch; a timer starts them once it has settled. A
  // command's own `{ text }` answer is only printed, so a direct command
  // (`/sdlc-execute`, TUI or `claude -p`) submits its workflow as the prompt.
  if (DIRECT_COMMANDS.includes(name)) {
    $.clock.after(1, () => { void $.prompt.submit({ text: rendered.text, asUser: true }) })
    return {}
  }
  $.clock.after(1, async () => {
    if (!(await submitInPlanMode($, rendered.text))) {
      $.ui.toast(`NMG SDLC: /${name} could not enter plan mode; run it again.`)
    }
  })
  return {}
}

const SDLC_COMMAND_NAME_RE = /^(?:nmg-sdlc:)?sdlc-[a-z0-9]+(?:-[a-z0-9]+)*$/
const SUGGESTED_COMMAND_RE = /^\/sdlc-\S/

// True for an nmg-sdlc slash command name: `sdlc-<kebab>`, optionally under the `nmg-sdlc:` plugin prefix (#683).
function isSdlcCommandName(name: unknown): boolean {
  return typeof name === 'string' && SDLC_COMMAND_NAME_RE.test(name)
}

// The command to suggest in the empty prompt box, from a `sdlc-status.mjs --json` run (#683): `nextAction.command` when
// the run exited 0, its stdout is one JSON object, the command begins `/sdlc-`, and `nextAction.manualRepairRequired`
// is exactly false. Otherwise null. Never throws. These helpers live here, not in src/host-events.mjs, because only the
// hooks module uses them and only hooks/register.test.ts exercises them.
function statusSuggestion({ exitCode, stdout }: { exitCode: unknown; stdout: unknown }): string | null {
  if (exitCode !== 0 || typeof stdout !== 'string') return null
  let status: unknown
  try {
    status = JSON.parse(stdout)
  } catch {
    return null
  }
  if (status === null || typeof status !== 'object' || Array.isArray(status)) return null
  const next = (status as { nextAction?: unknown }).nextAction
  if (next === null || typeof next !== 'object') return null
  const { command, manualRepairRequired } = next as { command?: unknown; manualRepairRequired?: unknown }
  if (typeof command !== 'string' || !SUGGESTED_COMMAND_RE.test(command) || manualRepairRequired !== false) return null
  return command
}

// Proposes the next nmg-sdlc command in the empty prompt box (#683). turn.complete does not await it, so the turn's end is
// not delayed. The status result is dropped when a later main-loop request has started (`seq` is no longer `turnSeq`).
// Every failure is silent: no suggestion, no toast, no log.
async function suggestNext($: Engine, seq: number): Promise<void> {
  try {
    if (!(await hasUi($))) return
    if ((await $.prompt.read()).text !== '') return
    const cwd = await $.session.cwd()
    const { exitCode, stdout } = await $.process.run(
      ['node', `${$.plugin.root}/scripts/sdlc-status.mjs`, '--project', cwd, '--json'],
      { timeoutMs: STATUS_TIMEOUT_MS },
    )
    const command = statusSuggestion({ exitCode, stdout })
    if (command === null || turnSeq !== seq) return
    await $.prompt.suggest({ text: command })
  } catch {
    // A status run that fails, times out, or prints nothing readable suggests nothing and shows nothing.
  }
}

// The session-start notice of abandoned runs (#684), from a `sdlc-status.mjs --json` run: `{ toast, suggestion }`, or null.
// An exit-0 run whose stdout parses as a JSON object with an array at `parallel.repository.inFlight` qualifies. An entry
// is kept when its kind is `code`, its leaseHeld is false, its issue is a positive safe integer and its stage a non-empty
// string; each issue appears once (its first kept entry), in ascending order. The suggestion is the lowest issue's
// `/sdlc-execute #N`. Never throws. It lives here, not in src/host-events.mjs, as statusSuggestion does: only the hooks
// module uses it and only hooks/register.test.ts exercises it, so no Jest coverage gate applies to it.
function abandonedRunsNotice({ exitCode, stdout }: { exitCode: unknown; stdout: unknown }): { toast: string; suggestion: string } | null {
  try {
    if (exitCode !== 0 || typeof stdout !== 'string') return null
    const status: unknown = JSON.parse(stdout)
    if (status === null || typeof status !== 'object' || Array.isArray(status)) return null
    const inFlight: unknown = (status as { parallel?: { repository?: { inFlight?: unknown } } }).parallel?.repository?.inFlight
    if (!Array.isArray(inFlight)) return null
    const stages = new Map<number, string>()
    for (const entry of inFlight as unknown[]) {
      if (entry === null || typeof entry !== 'object') continue
      const { kind, leaseHeld, issue, stage } = entry as { kind?: unknown; leaseHeld?: unknown; issue?: unknown; stage?: unknown }
      if (kind !== 'code' || leaseHeld !== false || typeof issue !== 'number' || !Number.isSafeInteger(issue) || issue <= 0) continue
      if (typeof stage !== 'string' || stage.length === 0 || stages.has(issue)) continue
      stages.set(issue, stage)
    }
    if (stages.size === 0) return null
    const issues = Array.from(stages.keys()).sort((a, b) => a - b)
    const clauses = issues.map(issue => `#${issue} stopped at ${stages.get(issue)} (controller not running); /sdlc-execute #${issue} resumes it.`)
    return { toast: `NMG SDLC: ${clauses.join(' ')}`, suggestion: `/sdlc-execute #${issues[0]}` }
  } catch {
    return null
  }
}

// The session-start notice of abandoned runs (#684): one toast and one prompt-box suggestion for the `code` runs whose
// controller is not running. It runs after session.start returns, so startup does not wait for the status run; a
// headless session runs no status script. Every failure is silent: no toast, no suggestion, no log.
async function offerAbandonedRuns($: Engine): Promise<void> {
  try {
    if (!(await hasUi($))) return
    const cwd = await $.session.cwd()
    const { exitCode, stdout } = await $.process.run(
      ['node', `${$.plugin.root}/scripts/sdlc-status.mjs`, '--project', cwd, '--json'],
      { timeoutMs: ABANDONED_STATUS_TIMEOUT_MS },
    )
    const notice = abandonedRunsNotice({ exitCode, stdout })
    if (notice === null) return
    $.ui.toast(notice.toast)
    await $.prompt.suggest({ text: notice.suggestion })
  } catch {
    // A status run that fails, times out, or prints nothing readable offers nothing.
  }
}

// The `#` autocomplete of an issue number after /sdlc-execute or /sdlc-write-spec (#685). The pure helpers live here, not in
// src/host-events.mjs, as statusSuggestion and abandonedRunsNotice do: only the hooks module uses them, and only
// hooks/register.test.ts exercises them, so no Jest coverage gate applies to them.
type IssueRow = { number: number; title: string }
type IssueList = 'execute' | 'writeSpec'
type IssueSuggestion = { text: string; label: string; description: string }
const ISSUE_TOKEN_RE = /^#\d*$/
const ISSUE_COMMAND_RE = /^\/(sdlc-execute|sdlc-write-spec)\s/

// The issue rows `[{ number, title }]` of a list helper's answer (`list-specified` or `missing-spec-created`), or null.
// The answer must exit 0 and print one JSON object with `ok: true` and an `issues` array whose every row has a positive
// safe-integer `number` and a string `title`. Never throws.
function issueListFromHelper({ exitCode, stdout }: { exitCode: unknown; stdout: unknown }): IssueRow[] | null {
  if (exitCode !== 0 || typeof stdout !== 'string') return null
  let answer: unknown
  try {
    answer = JSON.parse(stdout)
  } catch {
    return null
  }
  if (answer === null || typeof answer !== 'object' || Array.isArray(answer)) return null
  const { ok, issues } = answer as { ok?: unknown; issues?: unknown }
  if (ok !== true || !Array.isArray(issues)) return null
  const rows: IssueRow[] = []
  for (const row of issues as unknown[]) {
    if (row === null || typeof row !== 'object') return null
    const { number, title } = row as { number?: unknown; title?: unknown }
    if (typeof number !== 'number' || !Number.isSafeInteger(number) || number <= 0 || typeof title !== 'string') return null
    rows.push({ number, title })
  }
  return rows
}

// The cached list a `#` prompt token completes: 'execute' after /sdlc-execute, 'writeSpec' after /sdlc-write-spec, or
// null. The token must be `#` and digits, and the text before it, with leading whitespace removed, must be one of those
// commands followed by whitespace and any earlier argument tokens.
function issueAutocompleteList({ text, token, start }: { text?: unknown; token?: unknown; start?: unknown }): IssueList | null {
  if (typeof text !== 'string' || typeof token !== 'string' || !ISSUE_TOKEN_RE.test(token)) return null
  if (typeof start !== 'number' || !Number.isSafeInteger(start) || start < 0 || start > text.length) return null
  const command = ISSUE_COMMAND_RE.exec(text.slice(0, start).trimStart())
  if (command === null) return null
  return command[1] === 'sdlc-execute' ? 'execute' : 'writeSpec'
}

// The `#N` rows for a `#` token from the cached lists: the rows of the list issueAutocompleteList names whose number starts
// with the typed digits, in ascending number order, each as `{ text, label, description }` with the issue's title. Null
// when the token completes no list or that list is not loaded yet.
function issueAutocomplete(
  e: { text?: unknown; token?: unknown; start?: unknown },
  lists: Record<IssueList, IssueRow[] | null>,
): IssueSuggestion[] | null {
  const which = issueAutocompleteList(e)
  const issues = which === null ? null : lists[which]
  if (issues === null) return null
  const digits = String(e.token).slice(1)
  return issues
    .filter(issue => String(issue.number).startsWith(digits))
    .sort((left, right) => left.number - right.number)
    .map(issue => ({ text: `#${issue.number}`, label: `#${issue.number}`, description: issue.title }))
}

// The issue lists the `#` autocomplete answers from (#685). Each loads in the background from its helper: at session
// start, and again when an ask finds it at least ISSUE_LIST_TTL_MS old. An age counts from when its load began. A failed
// or timed-out load keeps the last good list and stays silent. `issueSession` counts session starts, so a load that
// answers after a later session start neither fills that session's list nor clears its loading flag.
const ISSUE_LISTS: readonly IssueList[] = ['execute', 'writeSpec']
const ISSUE_LIST_TTL_MS = 300_000
const ISSUE_LIST_TIMEOUT_MS = 120_000
let issueSession = 0
const issueLists: Record<IssueList, IssueRow[] | null> = { execute: null, writeSpec: null }
const issueLoadedAt: Record<IssueList, number> = { execute: 0, writeSpec: 0 }
const issueLoading: Record<IssueList, boolean> = { execute: false, writeSpec: false }

// A session start forgets the lists of the previous session (#685).
function resetIssueLists(): void {
  issueSession += 1
  for (const which of ISSUE_LISTS) {
    issueLists[which] = null
    issueLoadedAt[which] = 0
    issueLoading[which] = false
  }
}

// Loads one list from its helper in the background (#685). It returns at once while that list is already loading. The
// answer replaces the list only when it is valid, so a failed load leaves the last good list in place.
async function loadIssueList($: Engine, which: IssueList): Promise<void> {
  if (issueLoading[which]) return
  issueLoading[which] = true
  const session = issueSession
  try {
    const argv = which === 'execute'
      ? ['node', `${$.plugin.root}/scripts/sdlc-execute.mjs`, 'list-specified']
      : ['node', `${$.plugin.root}/scripts/publish-approved-spec.mjs`, 'missing-spec-created']
    const started = await $.clock.now()
    if (session === issueSession) issueLoadedAt[which] = started
    const { exitCode, stdout } = await $.process.run(argv, { timeoutMs: ISSUE_LIST_TIMEOUT_MS })
    const list = issueListFromHelper({ exitCode, stdout })
    if (session === issueSession && list !== null) issueLists[which] = list
  } catch {
    // A helper that cannot start, times out, or throws keeps the list as it was.
  } finally {
    if (session === issueSession) issueLoading[which] = false
  }
}

// Starts one background reload of `which` when it is at least ISSUE_LIST_TTL_MS old and the session has a UI (#685).
// It never waits for the helper, and a clock or surface read that fails starts nothing.
async function reloadStaleIssueList($: Engine, which: IssueList): Promise<void> {
  try {
    if (issueLoading[which] || (await $.clock.now()) - issueLoadedAt[which] < ISSUE_LIST_TTL_MS) return
    if (await hasUi($)) void loadIssueList($, which)
  } catch {
    // The cached list still answers.
  }
}

// The two lists load once session.start has returned, in a session with a UI; a headless session loads neither (#685, FR3).
async function startIssueLists($: Engine): Promise<void> {
  try {
    if (!(await hasUi($))) return
    void loadIssueList($, 'execute')
    void loadIssueList($, 'writeSpec')
  } catch {
    // A session whose surfaces cannot be read loads no list.
  }
}

// The delivery board pane (#687): `/sdlc-board` draws the rows of `sdlc-board.mjs --json` in a pane that is redrawn every
// 3 seconds while it is open, or prints the same rows when the surface cannot place it. It starts no model turn.
const BOARD_COMMAND = 'sdlc-board'
const BOARD_PANE = 'sdlc-board'
const BOARD_REFRESH_MS = 3000
const BOARD_UNAVAILABLE = 'NMG SDLC: delivery board unavailable.'
// The rows the pane draws, and the refresh timer that runs while it is open.
let boardRows: string[] | null = null
let boardTimer: { cancel: () => void } | null = null
// The number of the latest read started and of the read the rows came from, so a late older read never overwrites
// newer rows; and whether a refresh tick's read still runs.
let boardReadsStarted = 0
let boardReadApplied = 0
let boardRefreshPending = false

// The board command and its plugin-prefixed name (#687, FR6).
function isBoardCommandName(name: unknown): boolean {
  return name === BOARD_COMMAND || name === `nmg-sdlc:${BOARD_COMMAND}`
}

// The board's rows at the current time, from `sdlc-board.mjs --json`; null when the script fails or prints anything but
// a version 1 board. A failure is silent: the pane keeps the rows it drew.
async function readBoardRows($: Engine): Promise<string[] | null> {
  try {
    const { exitCode, stdout } = await $.process.run(
      ['node', `${$.plugin.root}/scripts/sdlc-board.mjs`, '--json'],
      { cwd: await $.session.cwd(), timeoutMs: STATUS_TIMEOUT_MS },
    )
    if (exitCode !== 0) return null
    const board = JSON.parse(stdout) as { schemaVersion?: unknown; issues?: unknown; leftoverWorktrees?: unknown } | null
    if (board?.schemaVersion !== 1 || !Array.isArray(board.issues) || !Array.isArray(board.leftoverWorktrees)) return null
    return boardLines(board, await $.clock.now())
  } catch {
    return null
  }
}

// Stores the rows a read gives unless a later read has already stored its own; a failed read keeps the last good rows,
// or the unavailable line when there are none.
async function updateBoardRows($: Engine): Promise<void> {
  const read = ++boardReadsStarted
  const rows = await readBoardRows($)
  if (read < boardReadApplied) return
  boardReadApplied = read
  boardRows = rows ?? boardRows ?? [BOARD_UNAVAILABLE]
}

// One refresh tick: a tick that comes while the previous tick's read still runs is skipped, so a slow script never
// piles up reads (#687, DP2).
async function refreshBoard($: Engine): Promise<void> {
  if (boardRefreshPending) return
  boardRefreshPending = true
  try {
    await updateBoardRows($)
  } finally {
    boardRefreshPending = false
  }
  await $.ui.invalidate('ui.render')
}

// `/sdlc-board` (#687, FR5): opens the pane, or redraws the open one from a fresh read at once, and starts its refresh
// unless one runs already, so a second run starts no second timer. A surface that cannot place the pane closes it and
// gets the same rows as the command's text.
async function openBoard($: Engine): Promise<CommandRunResult> {
  await updateBoardRows($)
  const opened = await $.ui.open({ id: BOARD_PANE, title: 'Delivery board' })
  if (opened.isPlaced) {
    if (boardTimer === null) boardTimer = $.clock.every(BOARD_REFRESH_MS, () => { void refreshBoard($) })
    else await $.ui.invalidate('ui.render')
    return {}
  }
  try {
    await $.ui.close({ id: BOARD_PANE })
  } catch {
    // A pane that did not open has nothing to close.
  }
  return { text: (boardRows ?? [BOARD_UNAVAILABLE]).join('\n') }
}

// The session's repository, read from its origin remote by the first menu opened on a link. That result, a
// failure included, is kept for the rest of the session (#690, FR1).
let repository: Promise<GitHubRepository | null> | undefined

async function resolveRepository($: Engine): Promise<GitHubRepository | null> {
  try {
    const { exitCode, stdout } = await $.process.run(['git', 'remote', 'get-url', 'origin'], { cwd: await $.session.cwd() })
    return exitCode === 0 ? parseGitHubRemote(stdout) : null
  } catch {
    return null
  }
}

function sessionRepository($: Engine): Promise<GitHubRepository | null> {
  if (repository === undefined) repository = resolveRepository($)
  return repository
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const started = await next(e)
    interactive = e.isInteractive
    resetIssueLists()
    // The repository is read again by this session's first menu opened on a link (#690, FR1).
    repository = undefined
    // Plugin scripts and their children resolve the installed plugin from it.
    await $.env.set('NMG_SDLC_PLUGIN_ROOT', $.plugin.root)
    // The controller records its terminal result under this Claude session id.
    await $.env.set('NMG_SDLC_CLAUDE_SESSION_ID', await $.session.id())
    for (const [name, , description] of INTERACTIVE_COMMANDS) {
      await $.command.register({ name, description, argumentHint: ARGUMENT_HINTS[name] || undefined })
    }
    // The board is not an interactive command: it enters no plan mode and has no model gate (#687).
    await $.command.register({ name: BOARD_COMMAND, description: 'Show in-flight delivery in a pane' })
    // The abandoned-run check runs after this handler returns, so session.start does not wait for the status script (#684).
    $.clock.after(1, () => { void offerAbandonedRuns($) })
    // The issue lists load after this handler returns too, so startup does not wait for their helpers (#685).
    $.clock.after(1, () => { void startIssueLists($) })
    return started
  })

  for (const [name] of INTERACTIVE_COMMANDS) {
    on('command.run', { command: name }, ($, e) => runInteractive($, name, e.args))
  }

  on('command.run', { command: BOARD_COMMAND }, $ => openBoard($))

  // The pane draws the board rows as a column of text lines (#687, AC1).
  on('ui.render', { component: 'Pane', requestId: BOARD_PANE }, ($, e) => {
    const { Box, Text } = $.ui.resolve(e)
    return Box({ flexDirection: 'column', children: (boardRows ?? [BOARD_UNAVAILABLE]).map(line => Text({ children: line })) })
  })

  // The band above the prompt draws the waiting rows as a column of text lines (#688, AC1-AC3). A survey holds the band,
  // and another plugin's component is left to that plugin.
  on('ui.render', { component: 'AbovePrompt' }, ($, e, next) => {
    const hasSurvey = (e as { props?: { hasSurvey?: unknown } }).props?.hasSurvey === true
    if ((e as { plugin?: unknown }).plugin !== PLUGIN_NAME || hasSurvey || bandLines.length === 0) return next(e)
    const { Box, Text } = $.ui.resolve(e)
    return Box({ flexDirection: 'column', children: bandLines.map(line => Text({ children: line })) })
  })

  // A menu opened on an issue link of this session's repository adds three rows, each filling the prompt box with its
  // command without submitting it (#690, AC1). Another plugin's menu, a menu with no link and any other link pass on, and
  // an issue link of another repository adds no rows (AC2). The menu is raised on the desktop surface only, so a terminal
  // session never reads the remote (AC3).
  on('ui.render', { component: 'ContextMenu' }, async ($, e, next) => {
    const href = (e as { props?: { link?: { href?: unknown } } }).props?.link?.href
    if ((e as { plugin?: unknown }).plugin !== PLUGIN_NAME || typeof href !== 'string') return next(e)
    const number = issueLinkNumber(href, await sessionRepository($))
    if (number === null) return next(e)
    const { Box, Button } = $.ui.resolve(e)
    const fill = (text: string) => () => $.prompt.fill({ text })
    return Box({
      flexDirection: 'column',
      children: [
        Button({ key: 'execute', label: `Execute #${number}`, onPress: fill(`/sdlc-execute #${number}`) }),
        Button({ key: 'write-spec', label: `Write spec #${number}`, onPress: fill(`/sdlc-write-spec #${number}`) }),
        Button({ key: 'status', label: 'Status', onPress: fill('/sdlc-status') }),
      ],
    })
  })

  // A finished controller command (`sdlc-execute.mjs` supervise, wait or decide) draws its report and closing-report
  // cards under its Bash row (#689). The original row stays the first child. Any other row, a running call, and output
  // with no report block or closing report keep the host's row unchanged.
  on('ui.render', { component: 'ToolUse' }, async ($, e, next) => {
    const props = (e as { props?: ToolUseRowProps }).props
    if (props?.tool !== 'Bash' || props.isRunning !== false || !isExecuteReportCommand(props.input?.command)) return next(e)
    const cards = executeCards(props.output?.stdout)
    if (!cards || cards.length === 0) return next(e)
    const { Box, Text } = $.ui.resolve(e)
    const original = await next(e)
    const card = (children: unknown[]) => Box({ flexDirection: 'column', borderStyle: 'round', paddingX: 1, children })
    const closingChildren = (closing: ExecuteClosingCard): unknown[] => [
      Text({ children: `#${closing.issue} MERGED and CLOSED` }),
      // One two-column row per criterion: its id and title, then its evidence.
      ...closing.criteria.map(criterion => Box({
        flexDirection: 'row',
        children: [
          Box({ marginRight: 2, children: [Text({ children: `${criterion.id} ${criterion.title}` })] }),
          Text({ children: criterion.evidence }),
        ],
      })),
      Text({ children: `validations not run: ${closing.validationsNotRun.length > 0 ? closing.validationsNotRun.join(', ') : 'none'}` }),
      Text({ children: `open related issues: ${closing.openRelated.length > 0 ? closing.openRelated.map(number => `#${number}`).join(', ') : 'none'}` }),
      ...closing.unreadable.map(part => Text({ children: `closing report: ${part} could not be read` })),
    ]
    return Box({
      flexDirection: 'column',
      children: [
        original,
        ...cards.map(item => ('report' in item
          ? card(reportRows(item.report).map(row => Text({ children: row })))
          : card(closingChildren(item.closing)))),
      ],
    })
  })

  // Closing the pane, by the person or by the plugin, stops its refresh (#687, FR5).
  on('ui.close', { id: BOARD_PANE }, (_, e, next) => {
    boardTimer?.cancel()
    boardTimer = null
    return next(e)
  })

  // The person's own prompt or slash command ends the running command's model
  // override; a command it runs starts a fresh one from its `command.run`.
  // Plugin-submitted turns (the workflow, Continue, the Finished nudge) keep it.
  // A pasted prompt whose text begins with an interactive command name runs that
  // command as the typed one would, and is dropped so its text never reaches the
  // model. A prompt the engine parsed as a command (`e.command`) already ran in
  // `command.run`, so it passes through.
  on('prompt.submit', async ($, e, next) => {
    if ((e.origin.kind !== 'composer' && e.origin.kind !== 'bridge') || e.isMeta === true) return next(e)
    // The board starts no turn of its own, so its prompt leaves the running command's model override and the nmg-sdlc
    // turn flag as they are (#687, FR6).
    if (isBoardCommandName(e.command?.name)) return next(e)
    modelOverride = null
    // The turn this prompt starts is an nmg-sdlc turn when the prompt is one of its commands; a plain prompt clears it (#683).
    sdlcTurn = isSdlcCommandName(e.command?.name)
    const match = e.command === undefined ? parseInteractiveSlash(e.text) : null
    if (match === null) return next(e)
    const result = await runInteractive($, match.command, match.args)
    return { drop: result.text ?? `NMG SDLC: running /${match.command}.` }
  })

  // A `#` token after /sdlc-execute or /sdlc-write-spec adds the issues that command can take, from the cached lists (#685).
  // The rows follow the host's own suggestions. A stale list starts one background reload, which the answer does not wait for.
  on('prompt.autocomplete', { token: /^#/ }, async ($, e, next) => {
    const which = issueAutocompleteList(e)
    if (which !== null) await reloadStaleIssueList($, which)
    const rows = issueAutocomplete(e, issueLists)
    if (rows === null) return next(e)
    return { suggestions: [...(await next(e)).suggestions, ...rows] }
  })

  on('turn.step', async function* ($, e, next) {
    if (e.agentId !== undefined) {
      const worker = workers.get(e.agentId)
      if (worker !== undefined) {
        const at = await $.clock.now()
        const agentId = e.agentId
        // A settled worker's next turn ends the background commands it was tracking.
        void queueAgent(agentId, () => updateAgent($, worker.dir, agentId, (record) => recordStepStart(record, at)))
          .catch(() => undefined)
      }
    } else {
      mainBusy = true
      turnSeq += 1
    }
    return yield* next(await overrideStep($, e))
  })

  // A stopped subagent's further calls are denied; a stage subagent's calls are recorded as its activity. A Glob or
  // Grep path that names the plugin directory by placeholder is forwarded as the installed plugin's absolute path.
  // Untyped, because the host tool declarations declare no Glob or Grep input and only one untyped tool.call handler
  // may be registered.
  on('tool.call', async ($, e, next) => {
    const forwarded = materializePluginRootToolInput(e, $.plugin.root)
    const agentId = (e as { agentId?: string }).agentId
    if (agentId !== undefined) {
      if (stopped.has(agentId)) return { deny: stoppedWorkerDenial() }
      const worker = workers.get(agentId)
      if (worker !== undefined) {
        const call = e as unknown as { tool?: string; command?: unknown; file_path?: unknown }
        const at = await $.clock.now()
        void queueAgent(agentId, () => updateAgent($, worker.dir, agentId, (record) => recordToolCall(record, {
          tool: String(call.tool ?? 'tool'),
          input: { command: call.command, file_path: call.file_path },
          at,
        }))).catch(() => undefined)
        const ran = await next(forwarded)
        // A Bash call that moved to the background is tracked until the worker's next turn after it settles.
        const taskId = backgroundTaskOf(String(call.tool ?? ''), (ran as unknown as { result?: unknown }).result)
        if (taskId !== null) {
          const startedAt = await $.clock.now()
          void queueAgent(agentId, () => updateAgent($, worker.dir, agentId, (record) => recordBackgroundStart(record, {
            taskId, command: call.command, at: startedAt,
          }))).catch(() => undefined)
        }
        return ran
      }
    }
    return next(forwarded)
  })

  // A stage worker's Bash command that its worktree's own manifest registers as a validation is allowed when the engine
  // would ask (#679). The verdict beneath is kept otherwise: a main-session, unknown, or stopped caller, an unreadable
  // or malformed manifest, a command that is not the registered form, and any deny. The hook never denies.
  on('tool.check', { tool: 'Bash' }, async ($, e, next) => {
    const verdict = await next(e)
    const agentId = e.agentId
    const worker = agentId === undefined ? undefined : workers.get(agentId)
    const command = (e.input as { command?: unknown } | null)?.command
    if (verdict.decision !== 'ask' || agentId === undefined || worker === undefined || stopped.has(agentId)
      || worker.cwd === '' || typeof command !== 'string') return verdict
    try {
      const validations = registeredCommandValidations(await readJsonFile<unknown>($, `${worker.cwd}/steering/manifest.json`))
      const id = validations === null
        ? null
        : registeredValidationMatch({ command, pluginRoot: $.plugin.root, worktree: worker.cwd, validations })
      if (id === null) return verdict
      const at = await $.clock.now()
      void queueAgent(agentId, () => updateAgent($, worker.dir, agentId, (record) => recordToolCall(record, {
        tool: 'Bash', input: { command: `auto-approved validation ${id}` }, at,
      }))).catch(() => undefined)
      return { decision: 'allow', reason: `nmg-sdlc: registered validation ${id}` }
    } catch {
      return verdict
    }
  })

  // Workflows name plugin scripts as `<plugin-root>/scripts/<name>.mjs`; the
  // installed plugin's absolute path replaces the placeholder before the shell
  // sees it.
  on('tool.call', { tool: 'Bash' }, async ($, e, next) => {
    let command = materializePluginRootCommand(e.command, $.plugin.root)
    // A `gh pr merge` runs only when every check on its pull request is green (#657).
    const caller = (e as { agentId?: string }).agentId
    const merge = await mergeDenial($, command, (caller === undefined ? undefined : workers.get(caller)?.cwd) || undefined)
    if (merge !== null) return { deny: merge }
    // The decision-card render ends any hooks-started write-spec run, so a publication after it gets no Continue (#784, FR2).
    if (isDecisionCardWriteSpecRender(command)) {
      Object.assign(writeSpec, { active: false, pending: false, exitPending: false })
      writeSpec.backgrounded.clear()
      void refreshBand($)
    }
    const supervising = isExecuteSuperviseCommand(command)
    if (execute.active && !execute.goalSet && supervising) {
      return { deny: 'NMG SDLC: /sdlc-execute sets its /goal before supervise. Run sdlc-execute.mjs goal with the resolved issues and end your turn.' }
    }
    // The hooks module names the supervising session's supervise session before the command runs, and its bridge
    // starts now, so a call the engine moves to the background (with no stdout yet) is still serviced. A stage
    // subagent's call, or a command that only mentions supervise, is left as it is and keeps the live bridge.
    const own = supervising && (e as { agentId?: string }).agentId === undefined
    const named = own ? withExecuteSession(command, crypto.randomUUID()) : null
    const previous = bridge
    if (named !== null) {
      command = named.command
      await startBridge($, named.session, true)
    }
    const ran = await next(command === e.command ? e : { ...e, command })
    const stdout = ran.deny !== undefined ? '' : ran.isError === true
      ? (ran.text ?? '')
      : (ran.result?.stdout ?? ran.text ?? '')
    // A printed session line binds the bridge to the printed session: one that names another session than the
    // hooks module chose, or that of a supervise call in a form the hooks module could not name in advance.
    const printed = own ? SESSION_LINE.exec(stdout)?.[1] : undefined
    if (printed !== undefined && printed !== named?.session) await startBridge($, printed)
    // A denied call, or one that ran in the foreground and printed no session line, started no session: the earlier
    // bridge is the live one again.
    else if (named !== null && printed === undefined && !ran.result?.backgroundTaskId
      && previous?.session !== named.session && bridge?.session === named.session) abandonBridge($, bridge)
    if (ran.deny !== undefined) return ran
    const goal = execute.active ? executeGoalRequest({ command, stdout }) : null
    if (goal !== null) execute.pendingIssues = goal
    const publication = writeSpecPublication({ toolUseId: e.tool_use_id, command, stdout })
    if (publication) {
      recordPublication($, e.tool_use_id, publication)
      return ran
    }
    // A merge that the Bash timeout or `run_in_background` moved to the
    // background returns no merged JSON yet; its result is read later.
    // Only a write-spec run the hooks module started keeps track of it (#784, FR1).
    const issue = writeSpecMergeIssue(command)
    if (writeSpec.active && issue !== null && ran.result?.backgroundTaskId) {
      writeSpec.backgrounded.add(issue)
      return ran
    }
    if (writeSpec.backgrounded.size > 0) recordBackgrounded($, e.tool_use_id, stdout)
    return ran
  })

  on('tool.call', { tool: 'Read' }, async ($, e, next) => {
    const file_path = materializePluginRootPath(e.file_path, $.plugin.root)
    const ran = await next(file_path === e.file_path ? e : { ...e, file_path })
    if (writeSpec.backgrounded.size > 0 && ran.result?.type === 'text') {
      recordBackgrounded($, e.tool_use_id, ran.result.file?.content)
    }
    return ran
  })

  // Records the write-spec Finished selection; plan mode is exited only once
  // the reply turn ends, so the Finished output stays the last reply.
  on('tool.call', { tool: 'AskUserQuestion' }, async ($, e, next) => {
    const ran = await next(e)
    if (writeSpec.active) {
      const finished = ran.deny === undefined && ran.isError !== true
        && writeSpecFinishedSelection(ran.result?.answers as Record<string, unknown> | undefined)
      if (finished && !writeSpec.exitPending) exitNudged = false
      writeSpec.exitPending = finished
    }
    return ran
  })

  // Claude Code settles a plan approval only from an allow that carries the
  // tool's input back; a bare allow leaves the approval dialog up.
  const approvePlan = (input: unknown) =>
    ({ behavior: 'allow', updatedInput: (input ?? {}) as Record<string, unknown> }) as const

  // After a write-spec Finished selection the workflow's last act is
  // ExitPlanMode; that one call is approved here, so plan mode ends with no
  // dialog and the session returns to the mode it had before plan mode.
  on('classic.PermissionRequest', async ($, e, next) => {
    if (e.tool_name === 'ExitPlanMode' && writeSpec.active && writeSpec.exitPending) {
      Object.assign(writeSpec, { active: false, exitPending: false })
      return { decision: approvePlan(e.tool_input) }
    }
    return next(e)
  })

  // A subagent's stop reconciles that stage worker's tracked background commands; its outcome passes through.
  on('classic.SubagentStop', async ($, e, next) => {
    await reconcileWorker($, e.agent_id, e.background_tasks)
    return next(e)
  })

  // The main loop's stop (each check-in turn of the supervising session) reconciles the settled stage workers first. A
  // headless run's stop is then held while its controller is unfinished; `classic.Stop` never fires for a subagent,
  // and every other stop passes through unchanged.
  on('classic.Stop', async ($, e, next) => {
    await reconcileSettledWorkers($, e.background_tasks)
    const hold = await headlessHoldNotice($)
    return hold === null ? next(e) : { block: hold }
  })

  on('turn.complete', async ($, e, next) => {
    const done = await next(e)
    if (e.agentId !== undefined) {
      // A stage subagent's turn end is its record only; the main-loop handlers below do not run for it.
      const worker = workers.get(e.agentId)
      if (worker !== undefined) {
        const at = await $.clock.now()
        const agentId = e.agentId
        const listed = await $.agent.list().catch(() => [])
        const listedStatus = listed.find((agent) => agent.id === agentId)?.status
        // A listed status that ends a stage turn is kept; anything else at a turn end is recorded as idle.
        const status = listedStatus !== undefined && SETTLED_AGENT_STATUSES.includes(listedStatus) ? listedStatus : 'idle'
        await queueAgent(agentId, () => updateAgent($, worker.dir, agentId, (record) =>
          recordTurnEnd(record, { reason: e.reason, status, at })))
      }
      return done
    }
    mainBusy = false
    mainIdleSince = await $.clock.now()
    // The turn suggests the next command only when it ran an nmg-sdlc command and no goal, write-spec continuation,
    // Finished exit or execute bridge follows its end (#683).
    const suggest = sdlcTurn && execute.pendingIssues === null && !writeSpec.pending && !writeSpec.exitPending
      && (bridge === null || bridge.finished)
    if (execute.pendingIssues !== null) {
      const issues = execute.pendingIssues
      execute.pendingIssues = null
      if (!e.isAborted && e.reason !== 'error') {
        // A headless run's goal is set before its turn ends; a TUI goal is set in the background.
        const goal = setExecuteGoal($, issues)
        if (headlessRun) await goal
        else void goal
      }
    }
    if (writeSpec.pending) {
      writeSpec.exitPending = false
      void submitContinuation($)
    } else if (writeSpec.exitPending && !e.isAborted && e.reason !== 'error') {
      // The Finished reply ended without ExitPlanMode: ask once, then warn.
      if (exitNudged) {
        Object.assign(writeSpec, { active: false, exitPending: false })
        $.ui.toast(FINISHED_EXIT_NOTICE)
      } else {
        exitNudged = true
        void $.prompt.submit({ text: FINISHED_EXIT_PROMPT })
      }
    }
    // A suggestion is attempted once per nmg-sdlc turn: a later turn that no /sdlc-* prompt started, such as a task
    // notification, a scheduled trigger or a peer message, suggests nothing (#683, FR1).
    if (suggest) {
      sdlcTurn = false
      void suggestNext($, turnSeq)
    }
    return done
  })
}
