#!/usr/bin/env node

/**
 * Coordination shared through GitHub, for clones that share no disk (#740): each Claude Code Projects thread is a
 * cloud session with its own clone, so the merge queue and in-flight records under the git common directory are
 * invisible to every other thread.
 *
 * - The merge lock is the ref `refs/nmg-sdlc/merge-lock` on GitHub. Its commit (an empty tree) carries the holder as
 *   JSON in its message. It is taken, renewed and released only by fast-forward-only ref updates through the REST API,
 *   an atomic compare-and-swap, so two clones can never both hold it.
 * - An in-flight issue carries the `sdlc:in-flight` label and one marked comment that records its branch and the
 *   files its spec declares; overlap checks read them through GitHub's REST API.
 *
 * `sharedStateMode(env)` decides whether a run uses them: `github` in a Claude Code cloud session
 * (`CLAUDE_CODE_REMOTE=true`) or when `NMG_SDLC_SHARED_STATE=github`, and `local` when `NMG_SDLC_SHARED_STATE=local`
 * or outside a cloud session.
 */
import { spawnSync } from 'node:child_process';
import { parseGitHubRemote } from '../src/host-events.mjs';
import { declaredOverlap } from './sdlc-shared-state.mjs';
import { withRestFallback } from '../src/gh-rest.mjs';

export const MERGE_LOCK_REF = 'refs/nmg-sdlc/merge-lock';
export const IN_FLIGHT_LABEL = 'sdlc:in-flight';
export const IN_FLIGHT_MARKER = '<!-- nmg-sdlc:in-flight -->';
/** How long a merge lock holds without renewal. A holder renews it at every stage it starts at the queue head. */
export const MERGE_LOCK_LEASE_MS = 2 * 60 * 60 * 1000;
const DATA_RE = /<!-- nmg-sdlc:in-flight-data (\{.*?\}) -->/s;

function spawnDefaultRun(command, args, options = {}) {
  return spawnSync(command, args, { encoding: 'utf8', ...options });
}
// Cloud sessions refuse GitHub GraphQL; refused gh porcelain is answered from REST (#743).
const defaultRun = withRestFallback(spawnDefaultRun);
const ok = (result) => result?.status === 0;
/** Whether GitHub's answer is a Claude Code cloud session's proxy refusing the write: a Projects thread may write only
 * its own branch and a few REST paths, so ref, git-data and commit-status writes are refused there, whatever the token. */
export function refusedBySession(text) {
  return /not permitted through this proxy/i.test(String(text ?? ''));
}
const out = (result) => String(result?.stdout ?? '').trim();

/** `github` or `local`: whether this run shares its merge lock and in-flight records through GitHub. */
export function sharedStateMode(env = process.env) {
  const chosen = String(env?.NMG_SDLC_SHARED_STATE ?? '').trim().toLowerCase();
  if (chosen === 'github' || chosen === 'local') return chosen;
  return env?.CLAUDE_CODE_REMOTE === 'true' ? 'github' : 'local';
}

// --- Merge lock ------------------------------------------------------------------------------------------------

/**
 * The lock is a chain of commits on `refs/nmg-sdlc/merge-lock`, written only through GitHub's REST git-data API (cloud
 * sessions may not push refs outside their own branch). Each write is a new commit whose parent is the commit the writer
 * observed, applied as a fast-forward-only ref update (`force: false`), so GitHub accepts it only when the ref still
 * points at what the writer read: an atomic compare-and-swap. Release is a write too (`released: true`), so no step
 * ever deletes the ref.
 */
const REF_PATH = MERGE_LOCK_REF.replace(/^refs\//, '');

function api(cwd, run, method, path, body) {
  const args = ['api', '--method', method, path];
  if (body !== undefined) args.push('--input', '-');
  const response = run('gh', args, { cwd, ...(body !== undefined ? { input: JSON.stringify(body) } : {}) });
  let json;
  try { json = JSON.parse(String(response?.stdout ?? '')); } catch { json = undefined; }
  return { ok: ok(response), json, text: `${response?.stdout ?? ''}${response?.stderr ?? ''}` };
}

/** `{ sha, holder }` of the lock, `{ sha: null }` when the ref does not exist, or `null` when GitHub is unreadable. */
function readLock(cwd, run, repo) {
  const ref = api(cwd, run, 'GET', `repos/${repo}/git/ref/${REF_PATH}`);
  if (!ref.ok) return /\b404\b|Not Found/.test(ref.text) ? { sha: null, holder: null } : null;
  const sha = ref.json?.object?.sha;
  if (typeof sha !== 'string' || !/^[0-9a-f]{40}$/.test(sha)) return null;
  const commit = api(cwd, run, 'GET', `repos/${repo}/git/commits/${sha}`);
  if (!commit.ok) return null;
  let holder = null;
  try { holder = JSON.parse(String(commit.json?.message ?? '')); } catch { holder = null; }
  const valid = Number.isSafeInteger(holder?.issue) && Number.isSafeInteger(holder?.expiresAt);
  return { sha, holder: valid ? holder : null, tree: commit.json?.tree?.sha ?? null };
}

/** Writes `holder` as the lock's next commit after `observed`. Returns `true` when written, `false` when another
 * writer moved the ref first, `'session'` when this cloud session's proxy refused it, and `null` when GitHub refused the
 * write for another reason. */
function writeLock(cwd, run, repo, observed, holder) {
  let tree = observed?.tree;
  if (!tree) {
    const created = api(cwd, run, 'POST', `repos/${repo}/git/trees`, { tree: [] });
    tree = created.ok ? created.json?.sha : null;
    if (!tree) return refusedBySession(created.text) ? 'session' : null;
  }
  const commit = api(cwd, run, 'POST', `repos/${repo}/git/commits`,
    { message: JSON.stringify(holder), tree, parents: observed?.sha ? [observed.sha] : [] });
  const sha = commit.ok ? commit.json?.sha : null;
  if (!sha) return refusedBySession(commit.text) ? 'session' : null;
  const written = observed?.sha
    ? api(cwd, run, 'PATCH', `repos/${repo}/git/refs/${REF_PATH}`, { sha, force: false })
    : api(cwd, run, 'POST', `repos/${repo}/git/refs`, { ref: MERGE_LOCK_REF, sha });
  if (written.ok) return true;
  if (refusedBySession(written.text)) return 'session';
  // Not a fast forward, or the ref was created meanwhile: another writer won the race.
  return /\b422\b|not a fast forward|Reference already exists/i.test(written.text) ? false : null;
}

/**
 * Takes, renews or reclaims the merge lock for `issue`. Returns one of:
 * - `{ status: 'acquired', reclaimedFrom }`: this issue holds the lock; `reclaimedFrom` names the issue whose expired
 *   lease it took over, or null;
 * - `{ status: 'held', holder }`: another issue holds an unexpired lease (or won the race); wait and try again;
 * - `{ status: 'unavailable', reasonCode }`: GitHub cannot hold the lock here; the caller falls back to local state.
 */
export function acquireMergeLock(cwd, { issue, branch, session = null, leaseMs = MERGE_LOCK_LEASE_MS, run = defaultRun, now = Date.now } = {}) {
  const repo = repository(cwd, run);
  if (!repo) return { status: 'unavailable', reasonCode: 'merge_lock_repository_unknown' };
  const observed = readLock(cwd, run, repo);
  if (!observed) return { status: 'unavailable', reasonCode: 'merge_lock_unreadable' };
  const { holder } = observed;
  const time = now();
  const live = holder && !holder.released && holder.expiresAt > time;
  if (live && holder.issue !== issue) return { status: 'held', holder };
  // The holder's own lock is renewed only when less than half its lease remains.
  if (live && holder.expiresAt - time > leaseMs / 2) return { status: 'acquired', reclaimedFrom: null };
  const next = { schemaVersion: 1, issue, branch, session, acquiredAt: live ? holder.acquiredAt : time, expiresAt: time + leaseMs };
  const written = writeLock(cwd, run, repo, observed, next);
  if (written === 'session') return { status: 'unavailable', reasonCode: 'merge_lock_refused_by_session' };
  if (written === null) return { status: 'unavailable', reasonCode: 'merge_lock_write_refused' };
  if (!written) return { status: 'held', holder: readLock(cwd, run, repo)?.holder ?? null };
  const reclaimed = holder && !holder.released && holder.issue !== issue;
  return { status: 'acquired', reclaimedFrom: reclaimed ? holder.issue : null };
}

/** Releases the merge lock when `issue` holds it. Returns whether it was released; never throws. */
export function releaseMergeLock(cwd, { issue, run = defaultRun, now = Date.now } = {}) {
  try {
    const repo = repository(cwd, run);
    const observed = repo ? readLock(cwd, run, repo) : null;
    if (!observed?.holder || observed.holder.released || observed.holder.issue !== issue) return false;
    return writeLock(cwd, run, repo, observed, { ...observed.holder, released: true, releasedAt: now() }) === true;
  } catch { return false; }
}

// --- In-flight registry ------------------------------------------------------------------------------------------

function repository(cwd, run) {
  const remote = run('git', ['remote', 'get-url', 'origin'], { cwd });
  const parsed = ok(remote) ? parseGitHubRemote(out(remote)) : null;
  return parsed ? `${parsed.owner}/${parsed.repo}` : null;
}

function apiJson(cwd, run, args) {
  const response = run('gh', ['api', ...args], { cwd });
  if (!ok(response)) return undefined;
  try { return JSON.parse(String(response.stdout ?? '')); } catch { return undefined; }
}

function inFlightComment(cwd, run, repo, issue) {
  const comments = apiJson(cwd, run, ['--method', 'GET', `repos/${repo}/issues/${issue}/comments`, '-f', 'per_page=100']);
  if (!Array.isArray(comments)) return undefined;
  return comments.find((comment) => String(comment?.body ?? '').includes(IN_FLIGHT_MARKER)) ?? null;
}

export function inFlightCommentBody({ branch, declaredFiles }) {
  const data = JSON.stringify({ schemaVersion: 1, branch, declaredFiles: [...(declaredFiles ?? [])].sort() });
  return `${IN_FLIGHT_MARKER}\nnmg-sdlc is delivering this issue on \`${branch || '(branch not created yet)'}\`. `
    + 'Other deliveries read this comment to report file overlaps.\n'
    + `<!-- nmg-sdlc:in-flight-data ${data} -->\n`;
}

/** Labels `issue` in flight and records its branch and declared files in its marked comment. Returns whether both
 * writes succeeded; never throws. */
export function markInFlight(cwd, { issue, branch, declaredFiles, run = defaultRun } = {}) {
  try {
    const repo = repository(cwd, run);
    if (!repo) return false;
    if (apiJson(cwd, run, ['--method', 'POST', `repos/${repo}/issues/${issue}/labels`, '-f', `labels[]=${IN_FLIGHT_LABEL}`]) === undefined) return false;
    const body = inFlightCommentBody({ branch, declaredFiles });
    const existing = inFlightComment(cwd, run, repo, issue);
    if (existing === undefined) return false;
    if (existing && existing.body === body) return true;
    const written = existing
      ? apiJson(cwd, run, ['--method', 'PATCH', `repos/${repo}/issues/comments/${existing.id}`, '-f', `body=${body}`])
      : apiJson(cwd, run, ['--method', 'POST', `repos/${repo}/issues/${issue}/comments`, '-f', `body=${body}`]);
    return written !== undefined;
  } catch { return false; }
}

/** Removes the in-flight label from `issue`. Returns whether it is gone; never throws. */
export function clearRemoteInFlight(cwd, { issue, run = defaultRun } = {}) {
  try {
    const repo = repository(cwd, run);
    if (!repo) return false;
    const removed = run('gh', ['api', '--method', 'DELETE', `repos/${repo}/issues/${issue}/labels/${encodeURIComponent(IN_FLIGHT_LABEL)}`], { cwd });
    return ok(removed) || /404|Label does not exist/.test(String(removed?.stderr ?? ''));
  } catch { return false; }
}

/** The other open in-flight issues on GitHub, as `[{ issue, branch, declaredFiles }]`; `null` when unreadable. */
export function listRemoteInFlight(cwd, { run = defaultRun } = {}) {
  const repo = repository(cwd, run);
  if (!repo) return null;
  const issues = apiJson(cwd, run, ['--method', 'GET', `repos/${repo}/issues`, '-f', 'state=open', '-f', `labels=${IN_FLIGHT_LABEL}`, '-f', 'per_page=100']);
  if (!Array.isArray(issues)) return null;
  const records = [];
  for (const row of issues) {
    if (row?.pull_request || !Number.isSafeInteger(row?.number)) continue;
    const comment = inFlightComment(cwd, run, repo, row.number);
    const match = comment ? DATA_RE.exec(String(comment.body ?? '')) : null;
    let data = null;
    try { data = match ? JSON.parse(match[1]) : null; } catch { data = null; }
    records.push({ issue: row.number, branch: typeof data?.branch === 'string' ? data.branch : '',
      declaredFiles: Array.isArray(data?.declaredFiles) ? data.declaredFiles.filter((entry) => typeof entry === 'string') : [] });
  }
  return records.sort((left, right) => left.issue - right.issue);
}

/** The in-flight issues on GitHub whose declared files overlap `declaredFiles`, as `[{ issue, branch, files }]`. */
export function remoteInFlightOverlaps(cwd, { issue, declaredFiles, run = defaultRun } = {}) {
  return (listRemoteInFlight(cwd, { run }) ?? [])
    .filter((record) => record.issue !== issue)
    .map((record) => ({ issue: record.issue, branch: record.branch, files: declaredOverlap(declaredFiles, record.declaredFiles) }))
    .filter((overlap) => overlap.files.length > 0);
}

/** The commit status context the pre-merge gate posts (#747). A branch ruleset may require it. */
export const GATE_STATUS_CONTEXT = 'nmg-sdlc/gate';
const GATE_STATES = new Set(['pending', 'success', 'failure', 'error']);

/**
 * Posts the gate's state on commit `sha` through the REST statuses API: `pending` when the gate starts, `success` or
 * `failure` when it finishes, `error` when it was cut off. Returns `{ ok: true }`, or `{ ok: false, reasonCode }`;
 * a refused write never throws, so it can never fail a delivery.
 */
export function postGateStatus(cwd, { sha, state, description = '', run = defaultRun } = {}) {
  if (!/^[0-9a-f]{40}$/.test(String(sha ?? '')) || !GATE_STATES.has(state)) return { ok: false, reasonCode: 'gate_status_invalid' };
  try {
    const repo = repository(cwd, run);
    if (!repo) return { ok: false, reasonCode: 'gate_status_repository_unknown' };
    const written = api(cwd, run, 'POST', `repos/${repo}/statuses/${sha}`,
      { state, context: GATE_STATUS_CONTEXT, description: String(description).slice(0, 140) });
    if (written.ok) return { ok: true };
    return { ok: false, reasonCode: refusedBySession(written.text) ? 'gate_status_refused_by_session' : 'gate_status_write_refused' };
  } catch {
    return { ok: false, reasonCode: 'gate_status_write_refused' };
  }
}

// --- Stage evidence ----------------------------------------------------------------------------------------------

/**
 * Stage evidence on the issue (#741): one comment per stage, edited in place by a later run of that stage, holding only
 * statuses and SHAs, so a session whose container was reclaimed can resume from a fresh clone. Only comments written by
 * the account this session runs as are read back.
 */
export const EVIDENCE_MARKER = '<!-- nmg-sdlc:evidence';
const EVIDENCE_RE = /<!-- nmg-sdlc:evidence (\{.*?\}) -->/s;
const SHA_RE = /^[0-9a-f]{40}$/;
const EVIDENCE_STAGES = new Set(['start', 'implement', 'review', 'gate', 'deliver']);

export function evidenceCommentBody({ stage, status, head, reviewedHead = null, at }) {
  const data = { stage, status, head, ...(reviewedHead ? { reviewedHead } : {}), at };
  return `nmg-sdlc ${stage}: ${status} at \`${head.slice(0, 7)}\`.\n\n${EVIDENCE_MARKER} ${JSON.stringify(data)} -->\n`;
}

function evidenceComments(cwd, run, repo, issue) {
  const login = apiJson(cwd, run, ['--method', 'GET', 'user'])?.login;
  if (typeof login !== 'string' || !login) return undefined;
  const comments = apiJson(cwd, run, ['--method', 'GET', `repos/${repo}/issues/${issue}/comments`, '-f', 'per_page=100']);
  if (!Array.isArray(comments)) return undefined;
  return comments.flatMap((comment) => {
    if (comment?.user?.login !== login) return [];
    const match = EVIDENCE_RE.exec(String(comment.body ?? ''));
    if (!match) return [];
    try {
      const data = JSON.parse(match[1]);
      return EVIDENCE_STAGES.has(data?.stage) && SHA_RE.test(String(data?.head ?? '')) ? [{ id: comment.id, body: comment.body, data }] : [];
    } catch { return []; }
  });
}

/** Writes or edits the issue's evidence comment for `stage`. Returns `{ ok }` or `{ ok: false, reasonCode }`; never throws. */
export function writeStageEvidence(cwd, { issue, stage, status, head, reviewedHead = null, run = defaultRun, now = Date.now } = {}) {
  if (!EVIDENCE_STAGES.has(stage) || !SHA_RE.test(String(head ?? '')) || (reviewedHead !== null && !SHA_RE.test(String(reviewedHead)))
    || typeof status !== 'string' || !/^[a-z_]+$/.test(status)) return { ok: false, reasonCode: 'stage_evidence_invalid' };
  try {
    const repo = repository(cwd, run);
    if (!repo) return { ok: false, reasonCode: 'stage_evidence_repository_unknown' };
    const existing = evidenceComments(cwd, run, repo, issue);
    if (existing === undefined) return { ok: false, reasonCode: 'stage_evidence_unreadable' };
    const body = evidenceCommentBody({ stage, status, head, reviewedHead, at: new Date(now()).toISOString() });
    const prior = existing.find((comment) => comment.data.stage === stage);
    const written = prior
      ? apiJson(cwd, run, ['--method', 'PATCH', `repos/${repo}/issues/comments/${prior.id}`, '-f', `body=${body}`])
      : apiJson(cwd, run, ['--method', 'POST', `repos/${repo}/issues/${issue}/comments`, '-f', `body=${body}`]);
    return written === undefined ? { ok: false, reasonCode: 'stage_evidence_write_refused' } : { ok: true };
  } catch {
    return { ok: false, reasonCode: 'stage_evidence_write_refused' };
  }
}

/** The issue's evidence by stage (`{ [stage]: data }`), or null when GitHub cannot be read. Never throws. */
export function readStageEvidence(cwd, { issue, run = defaultRun } = {}) {
  try {
    const repo = repository(cwd, run);
    if (!repo) return null;
    const comments = evidenceComments(cwd, run, repo, issue);
    if (comments === undefined) return null;
    return Object.fromEntries(comments.map((comment) => [comment.data.stage, comment.data]));
  } catch { return null; }
}

/** The issue whose unexpired lease holds the merge lock, `null` when none does, or `undefined` when unreadable. */
export function mergeLockHolder(cwd, { run = defaultRun, now = Date.now } = {}) {
  try {
    const repo = repository(cwd, run);
    if (!repo) return undefined;
    const lock = readLock(cwd, run, repo);
    if (lock === null) return undefined;
    const holder = lock.holder;
    return holder && !holder.released && holder.expiresAt > now() ? holder.issue : null;
  } catch { return undefined; }
}
