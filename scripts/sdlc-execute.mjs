#!/usr/bin/env node

/** The headless execute controller (#815).
 *
 *   node scripts/sdlc-execute.mjs #N [#M ...]
 *
 * One controller per issue, no supervising session (#816). Start and deliver are scripts (#817). Implement is one
 * `claude -p` session that proves its own selected tests; every repair resumes that session (#818). Review and the
 * gate run in parallel on the same head; only proven defects go back, and the re-check covers only the repair (#819).
 * The merge lock is held only while merging (#821), and a branch holding another open issue's unmerged work is
 * refused (#813). The delivery runs on a snapshot of the plugin version it started on (#823). Every stop writes one
 * report naming the issue, the stage, the reason, the evidence and the command that resumes it; running the same
 * command again resumes from the branch, the pull request and the run record. */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defaultPromptRegistry, renderPrompt } from '../src/sdlc-prompt-snippets.mjs';
import { withRestFallback } from '../src/gh-rest.mjs';
import { parseGitHubRemote } from '../src/host-events.mjs';
import { newSessionId, runWorker, workerLogPath } from '../src/sdlc-claude-worker.mjs';
import { acquire, release, tryAcquire } from '../src/sdlc-merge-lock.mjs';
import { RUN_SCHEMA, pluginVersion, snapshotUsable, takeSnapshot } from '../src/sdlc-plugin-snapshot.mjs';
import { openLedger } from '../src/sdlc-ledger.mjs';
import { implementHandoffPath } from '../src/sdlc-handoff-tests.mjs';
import { TEST_MAP_RECORD_LOG, ensureTestMap } from '../src/sdlc-test-map-bootstrap.mjs';
import { createIssueDependencyClient, issueDependencyStatus, readDependencyGraph } from './issue-dependencies.mjs';
import { isSpecApproved } from './issue-spec-scope.mjs';
import { SMALL_LABELS, SPEC_CREATED_LABEL } from './spec-created-label.mjs';
import { isCliEntry, materializeControllerPaths } from './plugin-controller-path.mjs';
import { loadStageModels } from './sdlc-models.mjs';
import { MAX_REVIEW_ROUNDS, checklistRows, readReview, reviewHandoffPath, specOf } from './sdlc-review.mjs';
import { sharedStateDir } from './sdlc-shared-state.mjs';
import { fastForwardPrimary, removeWorktree } from './sdlc-worktree.mjs';
import { startIssue } from './start-issue.mjs';

const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SHA = /^[0-9a-f]{40}$/;
/** Implement runs allowed to answer the controller's own checks (handoff, checklist, gate record) per round. */
export const IMPLEMENT_CHECK_ATTEMPTS = 3;
/** Repairs from outside implement (review, gate, CI, bot threads, merge conflicts) before the run stops. */
export const MAX_REPAIRS = 4;
export { SMALL_LABELS };
const CHECK_POLL_MS = 20_000;
const CHECK_WAIT_MS = 60 * 60 * 1000;
// How long after the wait starts checks may still appear: no head merges sooner (#837).
const CHECK_GRACE_MS = 2 * 60 * 1000;
const LIST_PAGE = 100;
const LIST_MAX_PAGES = 30;
export const STOP_REASONS = Object.freeze(['start_failed', 'spec_missing', 'spec_not_approved', 'implement_failed', 'implement_checklist_incomplete',
  'implement_gate_missing', 'review_failed', 'review_not_converged', 'gate_failed', 'repairs_exhausted', 'foreign_unmerged_work',
  'dependency_blocked', 'merge_conflict', 'checks_failed', 'human_review', 'merge_refused', 'plugin_version_changed', 'issue_running',
  'github_unreadable', 'test_map_failed']);

function spawnRun(command, args, options = {}) { return spawnSync(command, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, ...options }); }
const defaultRun = withRestFallback(spawnRun);
const ok = (result) => result && !result.error && (result.status ?? 0) === 0;
const out = (result) => String(result?.stdout ?? '').trim();
const json = (result) => { try { return JSON.parse(result.stdout); } catch { return null; } };

class Stop extends Error {
  constructor(stage, reasonCode, summary, evidence = null) { super(summary); Object.assign(this, { stage, reasonCode, evidence }); }
}

// --- arguments ----------------------------------------------------------------------------------------------------

const USAGE = 'usage: node scripts/sdlc-execute.mjs #N [#M ...] | #N [--from review|deliver] [--until review]';

export function parseArgs(argv) {
  const issues = [];
  const options = { issues, dryRun: false, from: null, until: null };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (/^#?[1-9]\d*$/.test(arg)) issues.push(Number(arg.replace('#', '')));
    else if (arg === '--dry-run') options.dryRun = true;
    // `--from review` reviews and delivers a branch implemented by hand (/sdlc-verify-code); `--from deliver` only
    // delivers it (/sdlc-open-pr). `--until review` stops once the review and the gate pass.
    else if (arg === '--from' && ['review', 'deliver'].includes(argv[index + 1])) options.from = argv[index += 1];
    else if (arg === '--until' && argv[index + 1] === 'review') options.until = argv[index += 1];
    else throw new Error(`${USAGE} (unknown argument ${arg})`);
  }
  if (!issues.length || ((options.from || options.until) && issues.length !== 1)) throw new Error(USAGE);
  return options;
}

// --- run record ---------------------------------------------------------------------------------------------------

export function runRecordPath(root, issue) { return join(sharedStateDir(root), 'runs', `${issue}.json`); }
export function readRun(root, issue) {
  try { return JSON.parse(readFileSync(runRecordPath(root, issue), 'utf8')); } catch { return null; }
}
function saveRun(root, record) {
  const path = runRecordPath(root, record.issue);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify({ ...record, updatedAt: new Date().toISOString() }, null, 2)}\n`);
}
export function stopReportPath(root, issue) { return join(sharedStateDir(root), 'runs', `${issue}-stop.json`); }
export function resumeCommand(issue) { return `node ${join(packageRoot, 'scripts', 'sdlc-execute.mjs')} #${issue}`; }

/** One stop report (#816 AC2): issue, stage, reason, evidence and the command that resumes it. */
export function stopReport(issue, stop) {
  return { issue, stage: stop.stage, reasonCode: stop.reasonCode, summary: stop.message, evidence: stop.evidence ?? null,
    resume: `node scripts/sdlc-execute.mjs #${issue}`, stoppedAt: new Date().toISOString() };
}
export function stopLine(report) {
  return `#${report.issue} stopped at ${report.stage}: ${report.reasonCode}: ${report.summary}${report.evidence ? ` Evidence: ${report.evidence}.` : ''} Resume: ${report.resume}`;
}

// --- git and GitHub -----------------------------------------------------------------------------------------------

function git(cwd, args, run) { return run('git', args, { cwd }); }
function headOf(cwd, run) {
  const head = out(git(cwd, ['rev-parse', 'HEAD'], run));
  if (!SHA.test(head)) throw new Stop('implement', 'implement_failed', `HEAD of ${cwd} is unreadable`);
  return head;
}
function repository(cwd, run) {
  const parsed = parseGitHubRemote(out(git(cwd, ['remote', 'get-url', 'origin'], run)));
  if (!parsed) throw new Stop('start', 'github_unreadable', 'origin is not a GitHub repository');
  return `${parsed.owner}/${parsed.repo}`;
}
function api(run, cwd, path, { method = 'GET', fields = {}, raw = {} } = {}) {
  const args = ['api', '-X', method, path];
  for (const [key, value] of Object.entries(fields)) args.push('-f', `${key}=${value}`);
  for (const [key, value] of Object.entries(raw)) args.push('-F', `${key}=${value}`);
  return run('gh', args, { cwd });
}
function apiJson(run, cwd, path, options) {
  const result = api(run, cwd, path, options);
  if (!ok(result)) return null;
  return json(result);
}
/** Every page of one GitHub list (`key` names the array of an object answer), or `{ error }` with the endpoint, gh's
 * message and whether waiting can change it: an HTTP 4xx other than 408, 429 and a rate-limited 403 cannot (#844). */
function readList(run, cwd, path, key = null) {
  const rows = [];
  for (let page = 1; page <= LIST_MAX_PAGES; page += 1) {
    const result = api(run, cwd, `${path}?per_page=${LIST_PAGE}&page=${page}`);
    const body = ok(result) ? json(result) : null;
    const items = key ? body?.[key] : body;
    if (!Array.isArray(items)) {
      if (ok(result)) return { error: { path, message: 'the answer is not a list', permanent: false } };
      const stderr = String(result?.stderr ?? '');
      const message = stderr.split(/\r?\n/).map((line) => line.trim()).find(Boolean) ?? String(result?.error?.message ?? `exit ${result?.status ?? 'unknown'}`);
      const status = Number(/\bHTTP (\d{3})\b/.exec(stderr)?.[1] ?? 0);
      const permanent = status >= 400 && status < 500 && status !== 408 && status !== 429 && !(status === 403 && /rate limit/i.test(stderr));
      return { error: { path, message, permanent } };
    }
    rows.push(...items);
    if (items.length < LIST_PAGE) return { rows };
  }
  return { error: { path, message: `more than ${LIST_MAX_PAGES * LIST_PAGE} entries`, permanent: true } };
}
const GREEN_CONCLUSIONS = ['success', 'neutral', 'skipped'];
const suiteName = (suite) => `${suite.app?.slug ?? 'check'} suite`;
/** Whether a person's latest review that approves, requests changes or was dismissed requests changes (#844 AC4). */
function changesRequested(reviews) {
  const latest = new Map();
  const deciding = reviews.filter((review) => ['APPROVED', 'CHANGES_REQUESTED', 'DISMISSED'].includes(review.state));
  deciding.sort((a, b) => String(a.submitted_at ?? '').localeCompare(String(b.submitted_at ?? '')));
  for (const review of deciding) latest.set(review.user?.login, review.state);
  return [...latest.values()].includes('CHANGES_REQUESTED');
}
/** The failing checks of one read. A completed suite with no check run and a failing conclusion is a workflow that
 * failed at startup or was cancelled before it created a job (#844 AC2). */
function failingChecks({ runs, suites, statuses }) {
  return [...runs.filter((check) => check.status === 'completed' && !GREEN_CONCLUSIONS.includes(check.conclusion)).map((check) => `${check.name}: ${check.conclusion}`),
    ...statuses.filter((status) => ['failure', 'error'].includes(status.state)).map((status) => `${status.context}: ${status.state}`),
    ...suites.filter((suite) => suite.status === 'completed' && suite.latest_check_runs_count === 0 && suite.conclusion && !GREEN_CONCLUSIONS.includes(suite.conclusion))
      .map((suite) => `${suiteName(suite)}: ${suite.conclusion}`)];
}
/** What still holds the merge in one read. A suite that is not completed holds it while it has check runs. With none,
 * a GitHub Actions suite is a queued workflow run and holds it too (GitHub creates one only for a run); any other
 * app may never report, so its suite holds it only while `young(suite)` (#837 AC3, #844 AC1). */
function pendingChecks({ runs, suites, statuses }, young) {
  return [...runs.filter((check) => check.status !== 'completed').map((check) => `${check.name}: ${check.status}`),
    ...statuses.filter((status) => status.state === 'pending').map((status) => `${status.context}: pending`),
    ...suites.filter((suite) => suite.status !== 'completed' && (suite.latest_check_runs_count > 0 || suite.app?.slug === 'github-actions' || young(suite)))
      .map((suite) => `${suiteName(suite)}: ${suite.status}`)];
}
function defaultBranch(cwd, run, repo) {
  const name = apiJson(run, cwd, `repos/${repo}`)?.default_branch;
  if (!name) throw new Stop('start', 'github_unreadable', `Cannot read the default branch of ${repo}`);
  return name;
}
function dirtyPaths(cwd, run) {
  return String(git(cwd, ['status', '--porcelain'], run).stdout ?? '').split('\n').filter(Boolean)
    .map((line) => line.slice(3)).filter((path) => !path.startsWith('.nmg-sdlc'));
}
function pushHead(cwd, run, branch) {
  return ok(git(cwd, ['push', 'origin', `HEAD:refs/heads/${branch}`], run));
}

/** Commits on this branch that another open issue's branch also holds (#813, #821 AC4). Returns `[{ issue, branch, commits }]`. */
export function foreignWork({ cwd, run, base, issue, isOpen }) {
  git(cwd, ['fetch', '--quiet', '--no-tags', 'origin'], run);
  const ours = new Set(String(git(cwd, ['rev-list', '--no-merges', `origin/${base}..HEAD`], run).stdout ?? '').split('\n').filter(Boolean));
  if (!ours.size) return [];
  const branches = String(git(cwd, ['for-each-ref', '--format=%(refname:short)', 'refs/remotes/origin'], run).stdout ?? '')
    .split('\n').map((ref) => ref.trim().replace(/^origin\//, '')).filter((name) => /^[1-9]\d*-/.test(name));
  const found = [];
  for (const branch of branches) {
    const other = Number(branch.split('-')[0]);
    if (other === issue) continue;
    const theirs = String(git(cwd, ['rev-list', '--no-merges', `origin/${base}..origin/${branch}`], run).stdout ?? '').split('\n').filter(Boolean);
    const shared = theirs.filter((sha) => ours.has(sha));
    if (shared.length && isOpen(other)) found.push({ issue: other, branch, commits: shared.length });
  }
  return found;
}

// --- prompts ------------------------------------------------------------------------------------------------------

function renderWorkflow(consumer, cwd, vars, root) {
  const { text } = renderPrompt(defaultPromptRegistry(root, { projectRoot: cwd, consumer }), { consumer, vars });
  return materializeControllerPaths(text, root).trimEnd();
}
function agentBody(root, name) {
  try { return readFileSync(join(root, 'agents', `${name}.md`), 'utf8').replace(/^---[\s\S]*?---\s*/, '').trim(); } catch { return ''; }
}
function rowsText(rows) {
  return rows.map((row) => `- ${row.id} (${row.kind}): ${row.title}`).join('\n');
}
function gateCommand(root, issue, base, spec) {
  return `node ${join(root, 'scripts', 'sdlc-verify-steering.mjs')} --project . --issue ${issue} --base ${base}${spec ? ` --spec ${spec}` : ''} --stage implement`;
}

export function implementPrompt({ root, cwd, issue, issueData, base, spec, oneFile, rows }) {
  const workflow = renderWorkflow('worker:implement', cwd, { issue: String(issue), step: 'implement', handoffPath: implementHandoffPath(issue) }, root);
  return [
    workflow,
    '',
    `## Issue #${issue}: ${issueData.title}`,
    '',
    String(issueData.body ?? '').slice(0, 30_000),
    '',
    '## Spec',
    '',
    spec ? `The spec is \`${spec.path}\` (${spec.shape === 'one-file' ? 'one file, spec.md' : 'feature: requirements.md and feature.gherkin'}).`
      : oneFile ? `There is no spec yet. Write \`specs/${issue}-<slug>/spec.md\` first, as the first commit on this branch, in the one-file shape the write-code workflow describes.`
        : 'No spec.',
    '',
    '## The review checklist',
    '',
    'The review will judge every row below. Your handoff must answer each one with the `file:line` that satisfies it and the scenario or test that shows it, or `notApplicable` with the reason.',
    '',
    rowsText(rows),
    '',
    '## Prove your work',
    '',
    `Before the handoff, commit everything, then run the change's selected tests at that head: \`${gateCommand(root, issue, base, spec?.path)}\`. It must pass at the head you hand off; the controller reads its record and refuses the handoff otherwise.`,
  ].join('\n');
}

export function reviewPrompt({ root, cwd, issue, issueData, base, spec, round }) {
  const workflow = renderWorkflow('worker:verify', cwd, { issue: String(issue), step: 'verify', handoffPath: reviewHandoffPath(issue) }, root);
  const init = `node ${join(root, 'scripts', 'sdlc-review.mjs')} init --issue ${issue} --base ${base}${spec ? ` --spec ${spec.path}` : ''}`;
  const finalize = `node ${join(root, 'scripts', 'sdlc-review.mjs')} finalize --issue ${issue}`;
  return [
    workflow,
    '',
    `## Issue #${issue}: ${issueData.title}`,
    '',
    String(issueData.body ?? '').slice(0, 30_000),
    '',
    `## This review (round ${round} of ${MAX_REVIEW_ROUNDS})`,
    '',
    `Start with \`${init}\`, judge every row and lens in \`.nmg-sdlc/verification/${issue}-review.json\`, then run \`${finalize}\`.`,
  ].join('\n');
}

// --- the gate -----------------------------------------------------------------------------------------------------

/** Runs the steering validations at the worktree's head. Resolves `{ passed, artifact, output }`. */
export function runGate({ root, cwd, issue, base, spec, stage = null, env = process.env }) {
  const args = [join(root, 'scripts', 'sdlc-verify-steering.mjs'), '--project', cwd, '--issue', String(issue), '--base', base];
  if (spec) args.push('--spec', spec);
  if (stage) args.push('--stage', stage);
  return new Promise((resolvePromise) => {
    const child = spawn(process.execPath, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr = `${stderr}${chunk}`.slice(-64 * 1024); });
    child.once('close', (code) => {
      const artifact = readGateArtifact(cwd, issue);
      resolvePromise({ passed: code === 0 && artifact?.ceiling === null, artifact, output: `${stdout}\n${stderr}`.trim() });
    });
  });
}
export function readGateArtifact(cwd, issue) {
  try { return JSON.parse(readFileSync(join(cwd, '.nmg-sdlc', 'verification', `${issue}.json`), 'utf8')); } catch { return null; }
}
/** Whether the recorded gate passed at exactly `head`. */
export function gatePassedAt(cwd, issue, head) {
  const artifact = readGateArtifact(cwd, issue);
  return Boolean(artifact) && artifact.ceiling === null && artifact.identity?.headSha === head;
}
export function gateFailures(artifact) {
  if (!artifact) return ['no gate record was written'];
  if (artifact.runtimeError) return [`${artifact.runtimeError.reasonCode}: ${artifact.runtimeError.summary}`];
  return (artifact.results ?? []).filter((entry) => !['pass', 'not_applicable', 'skipped'].includes(entry.effectiveStatus))
    .map((entry) => `${entry.id}: ${entry.effectiveStatus}${entry.result?.summary ? ` (${String(entry.result.summary).slice(0, 2000)})` : ''}`);
}

// --- implement handoff --------------------------------------------------------------------------------------------

function readJsonFile(path) { try { return JSON.parse(readFileSync(path, 'utf8')); } catch { return null; } }

/** What is wrong with an implement handoff, or `[]` (#808 AC2, #818 AC1). */
export function implementProblems({ cwd, issue, rows, head, run }) {
  const handoff = readJsonFile(join(cwd, implementHandoffPath(issue)));
  if (!handoff || handoff.issue !== issue || handoff.step !== 'implement') return [`write ${implementHandoffPath(issue)} (step "implement", issue ${issue})`];
  if (handoff.status !== 'passed') return [`handoff status is ${handoff.status}: ${handoff.summary ?? ''}`];
  const problems = [];
  const answered = new Map((Array.isArray(handoff.checklist) ? handoff.checklist : []).map((entry) => [entry?.row, entry]));
  const blank = rows.filter((row) => {
    const entry = answered.get(row.id);
    if (!entry) return true;
    if (typeof entry.notApplicable === 'string' && entry.notApplicable.trim()) return false;
    const has = (value) => (typeof value === 'string' && value.trim()) || (Array.isArray(value) && value.length);
    return !(has(entry.file) || has(entry.files)) || !(has(entry.test) || has(entry.tests));
  }).map((row) => row.id);
  if (blank.length) problems.push(`implement_checklist_incomplete: answer rows ${blank.join(', ')} with file:line and test, or notApplicable with the reason`);
  const dirty = dirtyPaths(cwd, run);
  if (dirty.length) problems.push(`commit or remove uncommitted changes: ${dirty.slice(0, 20).join(', ')}`);
  if (!gatePassedAt(cwd, issue, head)) {
    const artifact = readGateArtifact(cwd, issue);
    problems.push(artifact?.identity?.headSha === head
      ? `the selected tests fail at ${head.slice(0, 12)}: ${gateFailures(artifact).join('; ')}`
      : `run the selected tests at the head you hand off (${head.slice(0, 12)}); the last record is for ${artifact?.identity?.headSha?.slice(0, 12) ?? 'no head'}`);
  }
  return problems;
}

// --- the controller -----------------------------------------------------------------------------------------------

export class Controller {
  constructor({ issue, root, env = process.env, run = defaultRun, worker = runWorker, gate = runGate, log = (line) => process.stderr.write(`${line}\n`),
    now = Date.now, sleep = (ms) => new Promise((done) => setTimeout(done, ms)), start = startIssue, pluginRoot = packageRoot, from = null, until = null,
    testMap = ensureTestMap }) {
    Object.assign(this, { issue, root, env, run, worker, gate, log, now, sleep, start, pluginRoot, from, until, testMap });
  }

  save() { saveRun(this.root, this.state); }
  note(line) { this.log(`#${this.issue}: ${line}`); }

  /** Runs one stage. `start` and `deliver` are scripts and get their own ledger run; worker stages record theirs in
   * startWorker. */
  async runStage(stage, action) {
    this.state.stage = stage;
    this.save();
    const scripted = stage === 'start' || stage === 'deliver';
    if (scripted) this.ledger?.startRun?.({ label: stage, reason: this.pendingReason ?? 'first' });
    try { return await action(); } finally { if (scripted) this.ledger?.endRun?.(); }
  }

  models() {
    try { return loadStageModels(this.state.worktree ?? this.root); } catch { return null; }
  }

  async startWorker(role, prompt, { resume = false, systemPrompt = null, entry = role }) {
    const cwd = this.state.worktree;
    const sessions = this.state.sessions;
    const fresh = !resume || !sessions[role];
    if (fresh) sessions[role] = newSessionId();
    this.state.workerRuns = (this.state.workerRuns ?? 0) + 1;
    this.save();
    const config = this.models();
    // The review worker takes the optional `review` entry when the project sets one, else `verify`.
    const chosen = entry === 'verify' && config?.review ? config.review : config?.[entry];
    const model = chosen?.model ?? null;
    const effort = chosen?.effort ?? null;
    const logPath = workerLogPath(cwd, this.issue, role, this.state.workerRuns);
    const reason = role === 'review' ? (fresh ? 'first' : 'recheck') : (this.pendingReason ?? (fresh ? 'first' : 'checklist_incomplete'));
    this.ledger?.startRun?.({ label: role, reason, model, effort, session: sessions[role] });
    this.note(`${fresh ? 'starting' : 'resuming'} ${role} worker${model ? ` on ${model}` : ''} (log ${logPath})`);
    const result = await this.worker({ cwd, logPath, env: { ...this.env, NMG_SDLC_PLUGIN_ROOT: this.pluginRoot }, sessionId: sessions[role],
      resume: !fresh, model, effort, prompt, systemPrompt: fresh ? systemPrompt : null });
    this.ledger?.endRun?.({ exitCode: result.exitCode });
    // A session the host cannot resume gets a new one with the first session's written summary (#818 AC4).
    if (!fresh && result.exitCode !== 0 && /No conversation found|session.*not found/i.test(safeTail(logPath))) {
      sessions[role] = null;
      const summary = readJsonFile(join(cwd, implementHandoffPath(this.issue)))?.notes;
      return this.startWorker(role, `${prompt}\n\n## Summary from the earlier session\n\n${JSON.stringify(summary ?? {}, null, 2)}`,
        { resume: false, systemPrompt, entry: role === 'implement' ? 'repair' : entry });
    }
    return result;
  }

  /** Records the repository's test map when it has none (#832): one whole-suite coverage run, shared by every
   * controller that starts while it runs, so no implement worker selects tests without a map. */
  async recordTestMap() {
    this.state.stage = 'implement';
    this.save();
    this.ledger?.startRun?.({ label: 'test-map', reason: 'first' });
    let outcome;
    try {
      outcome = await this.testMap({ projectRoot: this.state.worktree, issue: this.issue, onNote: (line) => this.note(line) });
    } finally { this.ledger?.endRun?.(); }
    if (outcome.status === 'failed') throw new Stop('implement', 'test_map_failed', outcome.summary, TEST_MAP_RECORD_LOG);
    if (outcome.status === 'recorded') this.note(`test map recorded: ${outcome.summary}`);
    else if (outcome.waited) this.note(`test map ${outcome.status === 'present' ? 'recorded by another controller' : `not recorded: ${outcome.summary}`}`);
  }

  async implement(message = null) {
    const { issue, issueData, base, spec, oneFile } = this.context;
    if (message === null) await this.recordTestMap();
    // A repair resumes the session that produced the head; with no such session (a branch implemented by hand) a new
    // session gets the whole implement prompt and the repair.
    const hasSession = Boolean(this.state.sessions.implement);
    const full = () => implementPrompt({ root: this.pluginRoot, cwd: this.state.worktree, issue, issueData, base, spec, oneFile, rows: this.rows() });
    let prompt = message === null ? full() : hasSession ? message : `${full()}\n\n## Repair\n\n${message}`;
    let resume = message !== null && hasSession;
    for (let attempt = 1; ; attempt += 1) {
      const result = await this.runStage('implement', () => this.startWorker('implement', prompt, { resume, systemPrompt: agentBody(this.pluginRoot, 'spec-implementer') }));
      this.refreshSpec();
      const head = headOf(this.state.worktree, this.run);
      const problems = implementProblems({ cwd: this.state.worktree, issue, rows: this.rows(), head, run: this.run });
      if (!problems.length) {
        if (!pushHead(this.state.worktree, this.run, this.state.branch)) throw new Stop('implement', 'implement_failed', `Could not push ${this.state.branch}`);
        this.state.implementedHead = head;
        this.save();
        return head;
      }
      const handoff = readJsonFile(join(this.state.worktree, implementHandoffPath(issue)));
      if (handoff?.status === 'blocked' || handoff?.intervention === true) {
        throw new Stop('implement', handoff.reasonCode ?? 'implement_failed', handoff.summary ?? 'Implement needs a person', implementHandoffPath(issue));
      }
      if (attempt >= IMPLEMENT_CHECK_ATTEMPTS) {
        const code = problems.some((problem) => problem.startsWith('implement_checklist_incomplete')) ? 'implement_checklist_incomplete'
          : problems.some((problem) => /selected tests/.test(problem)) ? 'implement_gate_missing' : 'implement_failed';
        throw new Stop('implement', code, `${problems.join('; ')} (worker exit ${result.exitCode})`, result.logPath);
      }
      prompt = `The controller cannot accept the handoff yet:\n${problems.map((problem) => `- ${problem}`).join('\n')}\nFix these, then write the handoff again.`;
      resume = true;
    }
  }

  rows() { return checklistRows(this.state.worktree, this.issue, this.context.spec?.path ?? null); }
  refreshSpec() {
    const found = specOf(this.state.worktree, this.issue);
    this.context.spec = found;
  }

  async reviewAndGate(round) {
    const { issue, issueData, base } = this.context;
    const cwd = this.state.worktree;
    const head = headOf(cwd, this.run);
    const reviewMessage = round === 1
      ? reviewPrompt({ root: this.pluginRoot, cwd, issue, issueData, base, spec: this.context.spec, round })
      : `Implement repaired the blocking findings. Re-check: run \`node ${join(this.pluginRoot, 'scripts', 'sdlc-review.mjs')} init --issue ${issue} --base ${base}\`; it lists one row per blocking finding and one row for the repair diff. Confirm each finding is fixed and review only the repair diff; you cannot raise a finding outside it. Where a blocking finding is still there and a test shows it, commit that failing test to the branch and push it. Then finalize.`;
    const [review, gate] = await this.runStage('review', () => Promise.all([
      this.startWorker('review', reviewMessage, { resume: round > 1, systemPrompt: agentBody(this.pluginRoot, 'architecture-reviewer'), entry: 'verify' }),
      this.gate({ root: this.pluginRoot, cwd, issue, base, spec: this.context.spec?.path ?? null, env: this.env }),
    ]));
    this.ledger?.recordGate?.(gate.artifact);
    const handoff = readJsonFile(join(cwd, reviewHandoffPath(issue)));
    const record = readReview(cwd, issue);
    if (!handoff || handoff.issue !== issue || record?.round !== round || !['passed', 'findings'].includes(handoff.status)) {
      throw new Stop('review', 'review_failed', `The review did not finish round ${round} (worker exit ${review.exitCode})`, review.logPath);
    }
    this.ledger?.review?.({ round, blocking: handoff.blocking.length, nonBlocking: handoff.nonBlocking.length,
      implementModel: this.models()?.implement?.model ?? null, implementEffort: this.models()?.implement?.effort ?? null });
    this.state.nonBlocking = [...(this.state.nonBlocking ?? []), ...handoff.nonBlocking];
    this.state.reviewRounds = [...(this.state.reviewRounds ?? []), { round, blocking: handoff.blocking.length, nonBlocking: handoff.nonBlocking.length }];
    this.save();
    // A re-check that committed a failing test moved the head: the gate has to run again there.
    const headNow = headOf(cwd, this.run);
    const finalGate = headNow === head ? gate : await this.gate({ root: this.pluginRoot, cwd, issue, base, spec: this.context.spec?.path ?? null, env: this.env });
    return { handoff, gate: finalGate };
  }

  async repair(kind, lines) {
    this.state.repairs = (this.state.repairs ?? 0) + 1;
    this.save();
    if (this.state.repairs > MAX_REPAIRS) throw new Stop(this.state.stage, 'repairs_exhausted', `${MAX_REPAIRS} repairs did not settle the delivery; last: ${kind}`);
    this.pendingReason = { review: 'review_findings', gate: 'gate_failed', merge_conflict: 'merge_conflict', checks: 'pr_review' }[kind] ?? 'gate_failed';
    const message = `Repair (${kind}). Fix only these, keep the rest of the change as it is, prove it with the selected tests, and write the handoff again:\n${lines.map((line) => `- ${line}`).join('\n')}`;
    try { return await this.implement(message); } finally { this.pendingReason = null; }
  }

  /** Review and gate until both pass, with one full review and one re-check (#819). */
  async verify() {
    for (let round = this.state.reviewRound ?? 1; ; round += 1) {
      this.state.reviewRound = round;
      this.save();
      const { handoff, gate } = await this.reviewAndGate(round);
      const failures = gate.passed ? [] : gateFailures(gate.artifact);
      if (!handoff.blocking.length && !failures.length) return;
      if (round >= MAX_REVIEW_ROUNDS) {
        // AC5: a finding the re-check still sees is decided by the gate; a passing gate delivers with it filed.
        if (failures.length) throw new Stop('review', 'gate_failed', failures.join('; '), `.nmg-sdlc/verification/${this.issue}.json`);
        if (handoff.blocking.every((finding) => finding.evidence?.kind === 'test')) {
          this.state.nonBlocking = [...this.state.nonBlocking, ...handoff.blocking.map((finding) => ({ ...finding, note: 'still open after the re-check; the gate passed' }))];
          this.save();
          return;
        }
        throw new Stop('review', 'review_not_converged', handoff.blocking.map((finding) => finding.summary).join('; '), reviewHandoffPath(this.issue));
      }
      await this.repair('review', [
        ...handoff.blocking.map((finding) => `${finding.id}: ${finding.summary}${finding.files?.length ? ` (${finding.files.join(', ')})` : ''}${finding.evidence ? ` [${finding.evidence.kind}: ${finding.evidence.detail}]` : ''}`),
        ...failures.map((failure) => `gate: ${failure}`),
      ]);
    }
  }

  followUpIssue(repo) {
    const findings = this.state.nonBlocking ?? [];
    if (!findings.length || this.state.followUp) return this.state.followUp ?? null;
    const body = [`Non-blocking review findings from delivering #${this.issue}. None was sent back to implement (#819).`, '',
      ...findings.map((finding) => `- ${finding.summary}${finding.files?.length ? ` (${finding.files.join(', ')})` : ''}${finding.note ? ` — ${finding.note}` : ''}`)].join('\n');
    const created = apiJson(this.run, this.state.worktree, `repos/${repo}/issues`, { method: 'POST', fields: { title: `Follow-ups from #${this.issue}`, body } });
    if (created?.html_url) { this.state.followUp = created.html_url; this.save(); }
    return this.state.followUp ?? null;
  }

  prBody(repo) {
    const { issue } = this;
    const cwd = this.state.worktree;
    const gate = readGateArtifact(cwd, issue);
    const handoff = readJsonFile(join(cwd, implementHandoffPath(issue)));
    const review = readReview(cwd, issue);
    const results = (gate?.results ?? []).map((entry) => `| ${entry.id} | ${entry.effectiveStatus} |`);
    const report = [
      `Closes #${issue}`, '', handoff?.summary ?? '', '',
      '## Verification', '',
      `Spec: ${this.context.spec ? `\`${this.context.spec.path}\` (${this.context.spec.shape})` : 'none'}`,
      `Review: ${(this.state.reviewRounds ?? []).map((round) => `round ${round.round}: ${round.blocking} blocking, ${round.nonBlocking} non-blocking`).join('; ') || 'not run'}`,
      `Gate at \`${gate?.identity?.headSha?.slice(0, 12) ?? '?'}\`: ${gate?.ceiling === null ? 'pass' : gate?.ceiling ?? 'missing'}${gate?.selection ? ` (${gate.selection.whole ? `whole suite: ${(gate.selection.wholeReasons ?? []).join(', ')}` : `${gate.selection.tests?.length ?? 0} selected tests`})` : ''}`,
      '', '| Validation | Result |', '| --- | --- |', ...results,
      '', 'Changed paths, each covered by the review checklist and the gate above:', '',
      ...String(git(cwd, ['diff', '--name-only', `origin/${this.context.base}...HEAD`], this.run).stdout ?? '').split('\n').filter(Boolean).slice(0, 200).map((path) => `- \`${path}\`: verified`),
      ...(this.state.followUp ? ['', `Non-blocking findings: ${this.state.followUp}`] : []),
      ...(review?.rows?.length ? ['', '<details><summary>Review checklist</summary>', '',
        ...review.rows.map((row) => `- ${row.id} ${row.verdict ?? '?'}: ${row.title}`), '', '</details>'] : []),
    ].join('\n');
    // The verification report is a run artifact, not a committed spec file (#824 AC3).
    const path = join(cwd, '.nmg-sdlc', 'verification', `${issue}-report.md`);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, `${report}\n`);
    return report;
  }

  isOpen(repo, number) {
    const data = apiJson(this.run, this.state.worktree, `repos/${repo}/issues/${number}`);
    return data ? data.state === 'open' : true;
  }

  /** Merge the default branch in, refuse foreign work and open blockers, re-gate what the merge affects. */
  async integrate(repo) {
    const { base } = this.context;
    const cwd = this.state.worktree;
    if (!ok(git(cwd, ['fetch', '--quiet', '--no-tags', 'origin', base], this.run))) throw new Stop('deliver', 'github_unreadable', `Cannot fetch ${base}`);
    const before = headOf(cwd, this.run);
    const merged = git(cwd, ['merge', '--no-edit', `origin/${base}`], this.run);
    if (!ok(merged)) {
      const conflicted = String(git(cwd, ['diff', '--name-only', '--diff-filter=U'], this.run).stdout ?? '').split('\n').filter(Boolean);
      if (!conflicted.length) throw new Stop('deliver', 'merge_conflict', out(merged) || 'merge failed', null);
      // Conflicts never reach a person: implement resolves them honouring the incoming and merged specs.
      await this.repair('merge_conflict', [`Merging origin/${base} conflicts in ${conflicted.join(', ')}. Resolve every conflict honouring this issue's spec and the specs of the merged work, commit the merge, and prove it with the selected tests.`]);
    }
    const blockers = [];
    try {
      const status = issueDependencyStatus(readDependencyGraph(createIssueDependencyClient({ cwd, run: this.run }), [this.issue]), this.issue);
      if (status.status !== 'eligible') blockers.push(status.reasonCode ?? 'blocked');
    } catch { /* unreadable dependency evidence does not block a delivery that started eligible */ }
    if (blockers.length) throw new Stop('deliver', 'dependency_blocked', `#${this.issue} has an open blocker: ${blockers.join(', ')}`);
    const foreign = foreignWork({ cwd, run: this.run, base, issue: this.issue, isOpen: (number) => this.isOpen(repo, number) });
    if (foreign.length) {
      throw new Stop('deliver', 'foreign_unmerged_work', `The branch holds unmerged commits of ${foreign.map((entry) => `#${entry.issue} (${entry.commits} on ${entry.branch})`).join(', ')}; merge those first or rebuild this branch from ${base}`);
    }
    const head = headOf(cwd, this.run);
    if (head !== before || !gatePassedAt(cwd, this.issue, head)) {
      const gate = await this.gate({ root: this.pluginRoot, cwd, issue: this.issue, base, spec: this.context.spec?.path ?? null, env: this.env });
      this.ledger?.recordGate?.(gate.artifact);
      if (!gate.passed) return { repair: gateFailures(gate.artifact) };
    }
    if (!pushHead(cwd, this.run, this.state.branch)) throw new Stop('deliver', 'merge_refused', `Could not push ${this.state.branch}`);
    return { head };
  }

  pullRequest(repo) {
    const cwd = this.state.worktree;
    const owner = repo.split('/')[0];
    const existing = apiJson(this.run, cwd, `repos/${repo}/pulls?state=open&head=${owner}:${encodeURIComponent(this.state.branch)}`);
    const body = this.prBody(repo);
    if (Array.isArray(existing) && existing[0]) {
      api(this.run, cwd, `repos/${repo}/pulls/${existing[0].number}`, { method: 'PATCH', fields: { body } });
      return existing[0].number;
    }
    const created = apiJson(this.run, cwd, `repos/${repo}/pulls`, { method: 'POST',
      fields: { title: `${this.context.issueData.title} (#${this.issue})`, head: this.state.branch, base: this.context.base, body } });
    if (!created?.number) throw new Stop('deliver', 'github_unreadable', 'Could not create the pull request');
    return created.number;
  }

  /** One read of the head's checks and reviews, every page of each, or `{ error }` for the first list that could not
   * be read (#837 AC4, #844 AC3). */
  readChecks(repo, pr, head) {
    const lists = { runs: [`repos/${repo}/commits/${head}/check-runs`, 'check_runs'], suites: [`repos/${repo}/commits/${head}/check-suites`, 'check_suites'],
      statuses: [`repos/${repo}/commits/${head}/status`, 'statuses'], reviews: [`repos/${repo}/pulls/${pr}/reviews`], comments: [`repos/${repo}/pulls/${pr}/comments`] };
    const evidence = {};
    for (const [name, [path, key]] of Object.entries(lists)) {
      const read = readList(this.run, this.state.worktree, path, key);
      if (read.error) return read;
      evidence[name] = read.rows;
    }
    return evidence;
  }

  /** Waits for the head's checks and review threads. Returns `{ merge }`, `{ repair }` or throws a stop. */
  async awaitChecks(repo, pr, head) {
    const begun = this.now();
    const deadline = begun + CHECK_WAIT_MS;
    const url = `https://github.com/${repo}/pull/${pr}`;
    const short = head.slice(0, 12);
    const firstSeen = new Map();
    const polls = { read: 0, failed: 0 };
    let lastError = null;
    let stillPending = [];
    try {
      for (;;) {
        const evidence = this.readChecks(repo, pr, head);
        if (evidence.error) {
          polls.failed += 1;
          lastError = `${evidence.error.path}: ${evidence.error.message}`;
          if (evidence.error.permanent) throw new Stop('deliver', 'github_unreadable', `Cannot read the checks of ${short}: ${lastError}; waiting will not change it`, url);
        } else {
          polls.read += 1;
          const { runs, statuses, reviews, comments } = evidence;
          const bot = (user) => user?.type === 'Bot' || /\[bot\]$/.test(user?.login ?? '');
          if (changesRequested(reviews.filter((review) => !bot(review.user)))
            || comments.some((comment) => !bot(comment.user) && comment.commit_id === head)) {
            throw new Stop('deliver', 'human_review', `A person reviewed pull request #${pr}; their review decides the next step`, url);
          }
          // GitHub moves a comment's commit_id to the new head while its line is in the diff, so a thread already
          // sent to repair is told by its id (#844 AC5).
          const sent = this.state.botThreads ?? [];
          const botThreads = comments.filter((comment) => bot(comment.user) && comment.commit_id === head && !comment.in_reply_to_id && !sent.includes(comment.id));
          if (botThreads.length) {
            this.state.botThreads = [...sent, ...botThreads.map((comment) => comment.id)];
            return { repair: botThreads.map((comment) => `${comment.path}:${comment.line ?? comment.original_line ?? ''} ${String(comment.body).slice(0, 1500)}`) };
          }
          const failing = failingChecks(evidence);
          if (failing.length) return { repair: failing.map((line) => `CI ${line} (read its log with gh api)`) };
          // GitHub creates check runs some seconds after a push, one workflow or app at a time, so no head is green
          // until the grace period ends (#837).
          const now = this.now();
          for (const suite of evidence.suites) if (!firstSeen.has(suite.id)) firstSeen.set(suite.id, now);
          stillPending = pendingChecks(evidence, (suite) => now - firstSeen.get(suite.id) < CHECK_GRACE_MS);
          if (!stillPending.length && now - begun >= CHECK_GRACE_MS) {
            if (!runs.length && !statuses.length) this.note(`no checks ran on ${short} within ${CHECK_GRACE_MS / 60_000} minutes; merging without CI`);
            return { merge: true };
          }
        }
        if (this.now() > deadline) {
          // The reason is what most polls saw, not the last one (#844 AC7).
          const total = polls.read + polls.failed;
          const failures = polls.failed ? `${polls.failed} of ${total} reads failed, the last with ${lastError}` : '';
          const pending = stillPending.length ? `still pending: ${stillPending.slice(0, 10).join(', ')}${stillPending.length > 10 ? ` and ${stillPending.length - 10} more` : ''}` : '';
          if (polls.failed > polls.read) throw new Stop('deliver', 'github_unreadable', `Cannot read the checks of ${short}: ${[failures, pending && `at the last read ${pending}`].filter(Boolean).join('; ')}`, url);
          throw new Stop('deliver', 'checks_failed', `Checks on ${short} did not finish within an hour${[pending, failures].filter(Boolean).map((part) => `; ${part}`).join('')}`, url);
        }
        await this.sleep(CHECK_POLL_MS);
      }
    } finally { this.ledger?.addSeconds?.('checksWait', (this.now() - begun) / 1000); }
  }

  async deliver(repo) {
    for (;;) {
      const waitStart = this.now();
      await acquire(this.root, 'merge', { issue: this.issue, branch: this.state.branch },
        { onWait: (holder) => this.note(`waiting for the merge lock held by #${holder?.issue ?? '?'} (pid ${holder?.pid})`) });
      let outcome;
      try {
        const integrated = await this.runStage('deliver', async () => {
          this.ledger?.addSeconds?.('mergeLockWait', (this.now() - waitStart) / 1000);
          return this.integrate(repo);
        });
        if (integrated.repair) outcome = { kind: 'gate', repair: integrated.repair };
        else {
          this.followUpIssue(repo);
          const pr = this.pullRequest(repo);
          this.state.pr = pr;
          this.save();
          this.ledger?.startRun?.({ label: 'deliver', reason: 'first' });
          const checks = await this.awaitChecks(repo, pr, integrated.head).finally(() => this.ledger?.endRun?.());
          if (checks.repair) outcome = { kind: 'checks', repair: checks.repair };
          else {
            const merged = api(this.run, this.state.worktree, `repos/${repo}/pulls/${pr}/merge`, { method: 'PUT', fields: { sha: integrated.head, merge_method: 'squash' } });
            if (!ok(merged)) throw new Stop('deliver', 'merge_refused', out(merged) || String(merged.stderr ?? '').trim(), `https://github.com/${repo}/pull/${pr}`);
            outcome = { merged: pr };
          }
        }
      } finally { release(this.root, 'merge'); }
      if (outcome.merged) return outcome.merged;
      // A delivery that is repairing holds nothing (#821 AC3).
      await this.repair(outcome.kind ?? 'gate', outcome.repair);
    }
  }

  cleanup(repo) {
    const cwd = this.state.worktree;
    if (this.isOpen(repo, this.issue)) api(this.run, cwd, `repos/${repo}/issues/${this.issue}`, { method: 'PATCH', fields: { state: 'closed' } });
    api(this.run, cwd, `repos/${repo}/git/refs/heads/${this.state.branch}`, { method: 'DELETE' });
    if (cwd !== this.root) {
      try { removeWorktree({ cwd: this.root, branch: this.state.branch, run: this.run }); } catch { /* left for a later prune */ }
    }
    try { fastForwardPrimary({ cwd: this.root, base: this.context.base, run: this.run }); } catch { /* the primary checkout may be elsewhere */ }
  }

  async execute() {
    const { issue, root, run } = this;
    const lock = tryAcquire(root, `run-${issue}`, { issue });
    if (!lock.acquired) throw new Stop(readRun(root, issue)?.stage ?? 'start', 'issue_running', `Another controller (pid ${lock.holder?.pid}) is delivering #${issue}`);
    try {
      this.state = readRun(root, issue) ?? { issue, schema: RUN_SCHEMA, sessions: {}, startedAt: new Date(this.now()).toISOString() };
      this.state.sessions ??= {};
      this.state.pluginVersion ??= pluginVersion(this.pluginRoot);
      this.state.stop = null;
      this.save();
      this.ledger = openLedger(root, issue, { pluginVersion: this.state.pluginVersion, warn: (line) => this.note(line) });
      const repo = repository(root, run);
      const base = defaultBranch(root, run, repo);
      const issueData = apiJson(run, root, `repos/${repo}/issues/${issue}`);
      if (!issueData) throw new Stop('start', 'github_unreadable', `Cannot read issue #${issue}`);
      if (issueData.state === 'closed' && this.state.merged) { this.note('already delivered'); return { merged: this.state.merged }; }
      this.context = { issue, issueData, base, repo, spec: null, oneFile: false };

      if (!this.state.worktree || !existsSync(this.state.worktree)) {
        const started = await this.runStage('start', async () => this.start({ issue, cwd: root, run }));
        if (started.handoff.status !== 'passed') throw new Stop('start', started.handoff.reasonCode ?? 'start_failed', started.handoff.summary, started.handoffPath);
        Object.assign(this.state, { branch: started.handoff.branch, worktree: started.handoff.worktree ?? root });
        this.save();
      }
      this.refreshSpec();
      const labels = (issueData.labels ?? []).map((label) => String(label.name ?? label).toLowerCase());
      if (!this.context.spec) {
        if (!labels.some((label) => SMALL_LABELS.includes(label))) {
          throw new Stop('implement', 'spec_missing', `#${issue} is a feature with no approved spec; run /sdlc-write-spec #${issue} first`);
        }
        this.context.oneFile = true;
      } else if (!isSpecApproved(join(this.state.worktree, this.context.spec.path), issue)) {
        throw new Stop('implement', 'spec_not_approved', `${this.context.spec.path} is not approved for #${issue}`, this.context.spec.path);
      }

      if (this.from && !this.state.implementedHead) {
        // A branch implemented outside the controller: its head is the implemented head.
        this.state.implementedHead = headOf(this.state.worktree, run);
        if (this.from === 'deliver') this.state.verified = true;
        this.save();
      }
      if (!this.state.implementedHead) await this.implement();
      if (!this.state.verified) {
        await this.verify();
        this.state.verified = true;
        this.save();
      }
      if (this.until === 'review') { this.note('review and gate passed'); return { verified: true }; }
      const pr = await this.deliver(repo);
      Object.assign(this.state, { merged: pr, stage: 'merged' });
      this.save();
      this.cleanup(repo);
      this.ledger?.finish?.('merged');
      this.note(`merged in https://github.com/${repo}/pull/${pr}`);
      return { merged: pr };
    } finally { release(root, `run-${issue}`); }
  }
}

function safeTail(path) {
  try { return readFileSync(path, 'utf8').slice(-4000); } catch { return ''; }
}

/** Runs one issue: snapshot, controller, stop report. Returns the exit code. */
export async function runIssue(issue, { root = process.cwd(), env = process.env, log = (line) => process.stderr.write(`${line}\n`), ...options } = {}) {
  const run = options.run ?? defaultRun;
  // The delivery runs on the plugin version it started on (#823).
  if (!env.NMG_SDLC_NO_SNAPSHOT && env.NMG_SDLC_SNAPSHOT_ROOT !== packageRoot) {
    const record = readRun(root, issue);
    let dir = null;
    if (record?.snapshot && !record.merged) {
      if (snapshotUsable(record.snapshot)) dir = record.snapshot;
      else if (record.schema !== RUN_SCHEMA) {
        const report = stopReport(issue, new Stop(record.stage ?? 'start', 'plugin_version_changed',
          `The snapshot of ${record.pluginVersion} is gone and this plugin's run schema differs; restart the delivery or reinstall ${record.pluginVersion}`, runRecordPath(root, issue)));
        writeStop(root, issue, report);
        log(stopLine(report));
        return 1;
      } else log(`#${issue}: the snapshot of ${record.pluginVersion} is gone; continuing on the installed ${pluginVersion(packageRoot)}, whose run schema matches`);
    } else {
      const snapshot = takeSnapshot(packageRoot, { env });
      dir = snapshot.dir;
      saveRun(root, { ...(record?.merged ? {} : record ?? {}), issue, schema: RUN_SCHEMA, sessions: record?.merged ? {} : record?.sessions ?? {},
        snapshot: dir, pluginVersion: snapshot.version });
    }
    if (dir && dir !== packageRoot) {
      const passthrough = [...(options.from ? ['--from', options.from] : []), ...(options.until ? ['--until', options.until] : [])];
      const child = spawnSync(process.execPath, [join(dir, 'scripts', 'sdlc-execute.mjs'), `#${issue}`, ...passthrough], { cwd: root, stdio: 'inherit', env: { ...env, NMG_SDLC_SNAPSHOT_ROOT: dir } });
      return child.status ?? 1;
    }
  }
  const controller = new Controller({ issue, root, env, log, ...options, run });
  try {
    await controller.execute();
    try { writeFileSync(stopReportPath(root, issue), ''); } catch { /* none */ }
    return 0;
  } catch (error) {
    const stop = error instanceof Stop ? error : new Stop(controller.state?.stage ?? 'start', 'implement_failed', String(error?.stack ?? error));
    const report = stopReport(issue, stop);
    if (controller.state) { controller.state.stop = report; saveRun(root, controller.state); }
    controller.ledger?.finish?.(`stopped:${stop.reasonCode}`);
    writeStop(root, issue, report);
    log(stopLine(report));
    return 1;
  }
}

function writeStop(root, issue, report) {
  const path = stopReportPath(root, issue);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(report, null, 2)}\n`);
}

/** Open issues /sdlc-execute can take: an approved feature spec (`spec-created`) or a small change implement specs itself. */
export function listSpecifiedIssues({ cwd = process.cwd(), run = (cmd, args) => spawnSync(cmd, args, { cwd, encoding: 'utf8' }) } = {}) {
  const seen = new Map();
  for (const label of [SPEC_CREATED_LABEL, ...SMALL_LABELS]) {
    const response = run('gh', ['issue', 'list', '--state', 'open', '--label', label, '--limit', '100', '--json', 'number,title']);
    if (response.status !== 0) throw new Error('issues_unreadable');
    for (const issue of JSON.parse(response.stdout || '[]')) {
      if (Number.isSafeInteger(issue?.number) && issue.number > 0) seen.set(issue.number, String(issue.title ?? ''));
    }
  }
  return [...seen].map(([number, title]) => ({ number, title })).sort((a, b) => a.number - b.number);
}

export async function main(argv = process.argv.slice(2), { root = process.cwd(), env = process.env } = {}) {
  if (argv[0] === 'list-specified') {
    try {
      process.stdout.write(`${JSON.stringify({ ok: true, issues: listSpecifiedIssues({ cwd: root }) })}\n`);
      return 0;
    } catch {
      process.stdout.write(`${JSON.stringify({ ok: false, reasonCode: 'issues_unreadable' })}\n`);
      return 1;
    }
  }
  let options;
  try { options = parseArgs(argv); } catch (error) { process.stderr.write(`${error.message}\n`); return 2; }
  if (options.dryRun) {
    for (const issue of options.issues) process.stdout.write(`${JSON.stringify({ issue, run: readRun(root, issue) })}\n`);
    return 0;
  }
  if (options.issues.length === 1) return runIssue(options.issues[0], { root, env, from: options.from, until: options.until });
  // Any number of issues run at once, one controller each (#816 AC1).
  const codes = await Promise.all(options.issues.map((issue) => new Promise((done) => {
    const child = spawn(process.execPath, [fileURLToPath(import.meta.url), `#${issue}`], { cwd: root, env, stdio: 'inherit' });
    child.once('close', (code) => done(code ?? 1));
  })));
  return Math.max(...codes);
}

if (isCliEntry(import.meta.url)) main().then((code) => { process.exitCode = code; });
