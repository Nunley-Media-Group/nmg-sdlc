import type { CommandRunResult, EngineInterface, Register, TurnStepInput } from 'claude-code'
import {
  DIRECT_COMMANDS,
  INTERACTIVE_COMMANDS,
  SDLC_MODELS,
  interactiveHeadlessMessage,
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
  waitingBandLines,
  writeSpecFinishedSelection,
  writeSpecMergeIssue,
  writeSpecMergeResult,
  writeSpecPublication,
} from '../src/host-events.mjs'
import { boardLines } from '../src/execute-host.mjs'

type Published = { issue: number; slug: string }

type Rendered = { ok: true; text: string } | { ok: false; message: string }

type Engine = EngineInterface

const ARGUMENT_HINTS: Record<string, string> = {
  'sdlc-draft-issue': '[need]',
  'sdlc-write-spec': '[#N]',
  'sdlc-onboard-project': '',
  'sdlc-upgrade-project': '',
  'sdlc-steering': '[request]',
  'sdlc-run-retro': '',
  'sdlc-execute': '[#N ...]',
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
const recordedPublications = new Set<string>()
let interactive = true
// The one prompt that asks the model to leave plan mode after Finished was sent.
let exitNudged = false
// The running command's model: main-loop requests name it until the person
// submits their own prompt or the session model changes. The session model
// itself is never set.
let modelOverride: { command: string; model: string; sessionModel: string } | null = null
// The lines the waiting band shows above the prompt (#688), as the host was last told to draw them.
let bandLines: string[] = []
// Whether the turn the person's prompt started runs an nmg-sdlc command, so its end may suggest the next one (#683).
let sdlcTurn = false
// The main-loop model requests (turn.step) so far: a suggestion read before a later request has started is dropped (#683).
let turnSeq = 0

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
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

// The request a main-loop step sends while a command's model override holds;
// any other step, or a host failure, goes out as the engine resolved it. A stage
// subagent's step runs on the model and effort its spawn request named.
async function overrideStep($: Engine, e: TurnStepInput): Promise<TurnStepInput> {
  if (e.agentId !== undefined || modelOverride === null) return e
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

// Brings the band's lines up to date (#688): the report the live bridge holds, or the one its replaced bridge still holds
// while that bridge services its own session, then the write-spec continuation. The host is asked to redraw only when the
// lines change. The band never sets the status line or a notification.
async function refreshBand($: Engine): Promise<void> {
  try {
    const lines = waitingBandLines({
      report: null,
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

// One interactive command's gates and workflow, for a typed `command.run` and for a pasted prompt alike,
// so both reach the same refusals, model gate, render, plan mode and model override.
async function runInteractive($: Engine, name: string, args: string): Promise<CommandRunResult> {
  // The roster read at command time decides: a terminal, Claude Desktop, or remote-attached surface is a UI with plan
  // mode and AskUserQuestion, whatever `isInteractive` reported (the engine clears it for every SDK-hosted session).
  const noSurface = (await $.session.surfaces()).length === 0
  const headless = !interactive || noSurface
  // An empty roster is still a UI when the host offers AskUserQuestion (an SDK-hosted session that can ask questions).
  if (noSurface && name !== 'sdlc-execute' && !(await hasUi($))) {
    return { text: interactiveHeadlessMessage(name).trimEnd(), exitCode: 2 }
  }
  // The gates have passed: this command's turn is an nmg-sdlc turn, so its end may suggest the next command (#683).
  sdlcTurn = true
  // A small issue's spec is one file that execute writes on its implementation branch: write-spec asks nothing and
  // enters no plan mode for it (#824 AC5).
  if (name === 'sdlc-write-spec') {
    const oneFile = await oneFileSpecIssue($, args)
    if (oneFile !== null) return { text: oneFile }
  }
  const rendered = await render($, ['--consumer', name, '--args', args])
  if (!rendered.ok) return { text: `NMG SDLC: /${name} could not render its workflow: ${rendered.message}` }
  startInteractiveCommand(name)
  // A new write-spec run clears any pending continuation, so the band drops its row (#688, FR2).
  void refreshBand($)
  await startModelOverride($, name)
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

// The answer to `/sdlc-write-spec #N` when issue N takes the one-file spec (#824 AC5), or null to run the workflow. Any
// other argument, or a helper that fails or answers malformed output, runs the workflow as before.
async function oneFileSpecIssue($: Engine, args: string): Promise<string | null> {
  const match = /^\s*#?([1-9]\d*)\s*$/.exec(args)
  if (!match) return null
  try {
    const { exitCode, stdout } = await $.process.run(
      ['node', `${$.plugin.root}/scripts/publish-approved-spec.mjs`, 'spec-shape', match[1]],
      { cwd: await $.session.cwd(), timeoutMs: ISSUE_LIST_TIMEOUT_MS },
    )
    if (exitCode !== 0 || typeof stdout !== 'string') return null
    const answer = JSON.parse(stdout) as { ok?: unknown; shape?: unknown; labels?: unknown }
    if (answer?.ok !== true || answer.shape !== 'one-file') return null
    const labels = Array.isArray(answer.labels) && answer.labels.length ? answer.labels.join(', ') : 'small'
    return `NMG SDLC: #${match[1]} is labelled ${labels}, so its spec is one file, specs/${match[1]}-<slug>/spec.md, that /sdlc-execute #${match[1]} writes as the first commit on the implementation branch. There is no spec pull request to write. Run /sdlc-execute #${match[1]}.`
  } catch {
    return null
  }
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
    const runs: unknown = (status as { runs?: unknown }).runs
    if (!Array.isArray(runs)) return null
    const stages = new Map<number, string>()
    for (const entry of runs as unknown[]) {
      if (entry === null || typeof entry !== 'object') continue
      const { running, issue, stage } = entry as { running?: unknown; issue?: unknown; stage?: unknown }
      if (running !== false || typeof issue !== 'number' || !Number.isSafeInteger(issue) || issue <= 0) continue
      if (typeof stage !== 'string' || stage.length === 0 || stage === 'merged' || stages.has(issue)) continue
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
    const board = JSON.parse(stdout) as { schemaVersion?: unknown; issues?: unknown } | null
    if (board?.schemaVersion !== 2 || !Array.isArray(board.issues)) return null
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
    if (e.agentId === undefined) turnSeq += 1
    return yield* next(await overrideStep($, e))
  })

  // A Glob or Grep path that names the plugin directory by placeholder is forwarded as the installed plugin's absolute
  // path. Untyped, because the host tool declarations declare no Glob or Grep input and only one untyped tool.call
  // handler may be registered.
  on('tool.call', async ($, e, next) => {
    const input = materializePluginRootToolInput(e, $.plugin.root)
    return next(input)
  })

  // Workflows name plugin scripts as `<plugin-root>/scripts/<name>.mjs`; the
  // installed plugin's absolute path replaces the placeholder before the shell
  // sees it.
  on('tool.call', { tool: 'Bash' }, async ($, e, next) => {
    const command = materializePluginRootCommand(e.command, $.plugin.root)
    // A `gh pr merge` runs only when every check on its pull request is green (#657).
    const merge = await mergeDenial($, command)
    if (merge !== null) return { deny: merge }
    // The decision-card render ends any hooks-started write-spec run, so a publication after it gets no Continue (#784, FR2).
    if (isDecisionCardWriteSpecRender(command)) {
      Object.assign(writeSpec, { active: false, pending: false, exitPending: false })
      writeSpec.backgrounded.clear()
      void refreshBand($)
    }
    const ran = await next(command === e.command ? e : { ...e, command })
    if (ran.deny !== undefined) return ran
    const stdout = ran.isError === true ? (ran.text ?? '') : (ran.result?.stdout ?? ran.text ?? '')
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

  on('turn.complete', async ($, e, next) => {
    const done = await next(e)
    if (e.agentId !== undefined) return done
    // The turn suggests the next command only when it ran an nmg-sdlc command and no goal, write-spec continuation,
    // Finished exit or execute bridge follows its end (#683).
    const suggest = sdlcTurn && !writeSpec.pending && !writeSpec.exitPending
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
