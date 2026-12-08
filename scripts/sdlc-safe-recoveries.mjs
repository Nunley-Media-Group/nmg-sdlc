#!/usr/bin/env node

/**
 * Approved publication scope and exact-commit remote reconciliation.
 * Runtime checkpoint and historical recovery files never grant or veto work.
 */

import { spawnSync } from 'node:child_process';
import { isCliEntry } from './plugin-controller-path.mjs';
import { enterControllerLease, releaseControllerLease } from './sdlc-controller-lease.mjs';
import { inspectIssueSpecScope } from './issue-spec-scope.mjs';
import { parseIssueBranch } from './sdlc-status.mjs';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { withRestFallback } from '../src/gh-rest.mjs';


function commandSucceeded(result) {
  return result && !result.error && result.status === 0;
}

function spawnDefaultRun(command, args, options = {}) {
  return spawnSync(command, args, { encoding: 'utf8', ...options });
}
// Cloud sessions refuse GitHub GraphQL; refused gh porcelain is answered from REST (#743).
const defaultRun = withRestFallback(spawnDefaultRun);

function safeError(reasonCode, details = {}) {
  return Object.assign(new Error(reasonCode), { reasonCode, ...details });
}


function porcelainEntries(output) {
  const text = String(output ?? '');
  if (!text) return [];
  if (!text.endsWith('\0')) throw safeError('publication_state_unreadable');
  const records = text.slice(0, -1).split('\0');
  const entries = [];
  for (let index = 0; index < records.length; index += 1) {
    const record = records[index];
    if (!/^(?:[ MADRCUT]{2}|\?\?|!!) /.test(record) || record.startsWith('   ')) {
      throw safeError('publication_state_unreadable');
    }
    const status = record.slice(0, 2);
    const paths = [record.slice(3)];
    if (!paths[0] || isAbsolute(paths[0]) || paths[0].split('/').includes('..')) {
      throw safeError('publication_state_unreadable');
    }
    if (status.includes('R') || status.includes('C')) {
      const source = records[++index];
      if (!source || isAbsolute(source) || source.split('/').includes('..')) {
        throw safeError('publication_state_unreadable');
      }
      paths.push(source);
    }
    entries.push({ status, paths });
  }
  return entries;
}

function nonRuntimePath(path) {
  return path !== '.nmg-sdlc' && !path.startsWith('.nmg-sdlc/');
}

function porcelainPaths(output) {
  return porcelainEntries(output).flatMap(({ paths }) => paths.filter(nonRuntimePath));
}

function hasStagedNonRuntimeEntry(output) {
  return porcelainEntries(output).some(({ status, paths }) =>
    /[MADRCUT]/.test(status[0]) && paths.some(nonRuntimePath));
}

/** Subjects of the commits the execute controller itself makes for `issue`, reverts included. */
export function controllerSubject(issue) {
  return new RegExp(`^(?:Revert "?)?(?:(?:feat|fix): deliver issue #${issue}|docs: record (?:verification|PR evidence) for #${issue})(?!\\d)`);
}

function getExpectedSubject(step, issue) {
  if (step === 'verify') return `docs: record verification for #${issue}`;
  if (step === 'deliver') return `docs: record PR evidence for #${issue}`;
  // implement: caller supplies conventional subject
  return null;
}

function validImplementationSubject(subject, issue) {
  return typeof subject === 'string'
    && subject === subject.trim()
    && !/[\r\n]/.test(subject)
    && /^(feat|fix|docs|chore)(\([^)]+\))?!?: [^\r\n]+$/.test(subject)
    && new RegExp(`#${issue}(?!\\d)`).test(subject);
}


export function resolveRecoveryOwner({
  cwd = process.cwd(), issue, step, branch: expectedBranch, run = defaultRun,
} = {}) {
  if (!Number.isSafeInteger(Number(issue)) || Number(issue) <= 0
    || !['implement', 'verify', 'deliver'].includes(step)) {
    throw safeError('invalid_recovery_params');
  }
  const root = realpathSync(cwd);
  const observed = run('git', ['branch', '--show-current'], { cwd: root });
  const branch = String(observed?.stdout ?? '').trim();
  if (!commandSucceeded(observed) || parseIssueBranch(branch)?.issueNumber !== Number(issue)
    || (expectedBranch !== undefined && expectedBranch !== branch)) {
    throw safeError('publication_branch_mismatch');
  }
  return `${Number(issue)}:${branch}:${step}`;
}


export function assertInitialStagePublication({ cwd = process.cwd(), ownerId, issue, step, run = defaultRun } = {}) {
  const branch = run('git', ['branch', '--show-current'], { cwd });
  if (!commandSucceeded(branch) || parseIssueBranch(String(branch.stdout ?? '').trim())?.issueNumber !== Number(issue)) {
    throw safeError('publication_branch_mismatch');
  }
  const upstream = run('git', ['rev-parse', '--verify', '@{u}'], { cwd });
  if (commandSucceeded(upstream)) {
    const divergence = run('git', ['rev-list', '--left-right', '--count', '@{u}...HEAD'], { cwd });
    if (!commandSucceeded(divergence) || !/^0\s+0$/.test(String(divergence.stdout ?? '').trim())) {
      throw safeError('publication_dirty_partial');
    }
  }
}

const SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

function gitOrUnproven(run, cwd, args) {
  const result = run('git', args, { cwd });
  if (!commandSucceeded(result)) throw safeError('publication_scope_unproven');
  return String(result.stdout ?? '');
}

function commitParents(run, cwd, sha) {
  const [self, ...parents] = gitOrUnproven(run, cwd, ['rev-list', '--parents', '-n', '1', sha]).trim().split(/\s+/);
  if (self !== sha || !parents.every((parent) => SHA.test(parent))) throw safeError('publication_scope_unproven');
  return parents;
}

function isAncestor(run, cwd, sha, ref) {
  const result = run('git', ['merge-base', '--is-ancestor', sha, ref], { cwd });
  if (result && !result.error && result.status === 0) return true;
  if (result && !result.error && result.status === 1) return false;
  throw safeError('publication_scope_unproven');
}

// The fetched default branch ref; called only after a merge has been observed.
export function integrationBaseRef(run, cwd, remote) {
  if (typeof remote !== 'string' || !/^[A-Za-z0-9._-]+$/.test(remote) || remote.startsWith('-')) {
    throw safeError('publication_scope_unproven');
  }
  let name = '';
  const symbolic = run('git', ['symbolic-ref', '--short', `refs/remotes/${remote}/HEAD`], { cwd });
  if (commandSucceeded(symbolic) && String(symbolic.stdout).trim().startsWith(`${remote}/`)) {
    name = String(symbolic.stdout).trim().slice(remote.length + 1);
  } else {
    const viewed = run('gh', ['repo', 'view', '--json', 'defaultBranchRef', '--jq', '.defaultBranchRef.name'], { cwd });
    if (commandSucceeded(viewed)) name = String(viewed.stdout).trim();
  }
  if (!/^[A-Za-z0-9._/-]+$/.test(name) || name.startsWith('-')
    || !commandSucceeded(run('git', ['check-ref-format', '--branch', name], { cwd }))) {
    throw safeError('publication_scope_unproven');
  }
  const baseRef = `refs/remotes/${remote}/${name}`;
  gitOrUnproven(run, cwd, ['fetch', '--no-tags', remote, `refs/heads/${name}:${baseRef}`]);
  return baseRef;
}

// The merged-in default-branch commit of an integration merge, or null.
export function integrationParent(run, cwd, sha, baseRef) {
  const parents = commitParents(run, cwd, sha);
  if (parents.length !== 2) return null;
  return isAncestor(run, cwd, parents[1], baseRef) && !isAncestor(run, cwd, parents[0], baseRef)
    ? parents[1]
    : null;
}

function mergeHeads(run, cwd) {
  const location = gitOrUnproven(run, cwd, ['rev-parse', '--git-path', 'MERGE_HEAD']).trim();
  const file = isAbsolute(location) ? location : join(cwd, location);
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8').split('\n').map((line) => line.trim()).filter(Boolean);
}

export function mergeInProgress(run, cwd) {
  return mergeHeads(run, cwd).length > 0;
}

// The single MERGE_HEAD of an in-progress integration merge, or null.
export function inProgressIntegration(run, cwd, baseRef) {
  const heads = mergeHeads(run, cwd);
  if (heads.length !== 1 || !SHA.test(heads[0])) return null;
  const head = gitOrUnproven(run, cwd, ['rev-parse', 'HEAD']).trim();
  return isAncestor(run, cwd, heads[0], baseRef) && !isAncestor(run, cwd, head, baseRef) ? heads[0] : null;
}

function nulPaths(output) {
  return output ? output.split('\0').filter(Boolean) : [];
}

// The issue's own changes: the diff from the merged-in default-branch commit.
export function integrationChangeSet(run, cwd, base, { worktree = false } = {}) {
  if (!SHA.test(base)) throw safeError('publication_scope_unproven');
  const paths = new Set();
  if (worktree) {
    if (gitOrUnproven(run, cwd, ['ls-files', '-u', '-z'])) throw safeError('publication_scope_unproven');
    for (const file of nulPaths(gitOrUnproven(run, cwd, ['diff', '--name-only', '--no-renames', '-z', base]))) paths.add(file);
    for (const file of nulPaths(gitOrUnproven(run, cwd, ['ls-files', '--others', '--exclude-standard', '-z']))) paths.add(file);
  } else {
    for (const file of nulPaths(gitOrUnproven(run, cwd, ['diff', '--name-only', '--no-renames', '-z', base, 'HEAD']))) paths.add(file);
  }
  return [...paths].filter(nonRuntimePath).sort();
}

// Newest first-parent integration merge among the commits a publication would claim.
function newestIntegrationMerge(run, cwd, commits, getBaseRef) {
  for (const sha of commits) {
    if (commitParents(run, cwd, sha).length !== 2) continue;
    const base = integrationParent(run, cwd, sha, getBaseRef());
    if (base) return { sha, base };
  }
  return null;
}

function claimedCommits(run, cwd) {
  const upstream = run('git', ['rev-parse', '--verify', '@{u}'], { cwd });
  const ahead = commandSucceeded(upstream)
    ? gitOrUnproven(run, cwd, ['rev-list', '--first-parent', '@{u}..HEAD']).trim().split('\n').filter(Boolean)
    : [];
  return ahead.length ? ahead : [gitOrUnproven(run, cwd, ['rev-parse', 'HEAD']).trim()];
}

function branchRemote(run, cwd) {
  const branch = gitOrUnproven(run, cwd, ['branch', '--show-current']).trim();
  const configured = run('git', ['config', '--get', `branch.${branch}.remote`], { cwd });
  const remote = commandSucceeded(configured) ? String(configured.stdout).trim() : '';
  return remote && remote !== '.' ? remote : 'origin';
}

// Changed paths a bind or reconcile checks: the integration change set during an
// in-progress merge of the default branch, otherwise the dirty non-runtime paths.
export function observeDirtyPublicationPaths({ cwd = process.cwd(), step, run = defaultRun } = {}) {
  const status = run('git', ['status', '--porcelain=v1', '-z'], { cwd });
  if (!commandSucceeded(status)) throw safeError('publication_scope_unproven');
  if (step !== 'implement' || !mergeInProgress(run, cwd)) {
    return { paths: porcelainPaths(status.stdout), status: status.stdout, integration: false };
  }
  const base = inProgressIntegration(run, cwd, integrationBaseRef(run, cwd, branchRemote(run, cwd)));
  if (!base) throw safeError('publication_scope_unproven');
  return { paths: integrationChangeSet(run, cwd, base, { worktree: true }), status: status.stdout, integration: true };
}

// Committed paths a clean reconcile claims: the integration change set when a
// claimed first-parent commit is an integration merge, otherwise HEAD's own diff.
export function observeCommittedPublicationPaths({ cwd = process.cwd(), step, run = defaultRun } = {}) {
  if (step === 'implement') {
    const commits = claimedCommits(run, cwd);
    if (commits.some((sha) => commitParents(run, cwd, sha).length > 1)) {
      let baseRef;
      const merge = newestIntegrationMerge(run, cwd, commits, () => {
        baseRef ??= integrationBaseRef(run, cwd, branchRemote(run, cwd));
        return baseRef;
      });
      if (merge) return integrationChangeSet(run, cwd, merge.base);
    }
  }
  const names = gitOrUnproven(run, cwd, ['diff-tree', '--no-commit-id', '--name-only', '--no-renames', '-r', '-z', 'HEAD']);
  if (!names.endsWith('\0')) throw safeError('publication_scope_unproven');
  return names.slice(0, -1).split('\0');
}

// Concludes a resolved in-progress integration merge of the default branch with git's own merge message.
// Every refusal happens before `git commit`; nothing is pushed. Returns the new HEAD commit.
export function commitIntegrationMerge({ cwd = process.cwd(), spec, scope, run = defaultRun } = {}) {
  if (!mergeInProgress(run, cwd)) throw safeError('merge_not_in_progress');
  const base = inProgressIntegration(run, cwd, integrationBaseRef(run, cwd, branchRemote(run, cwd)));
  if (!base) throw safeError('publication_scope_unproven');
  if (gitOrUnproven(run, cwd, ['ls-files', '-u', '-z']).length) throw safeError('merge_unresolved');
  const unstaged = [
    ...nulPaths(gitOrUnproven(run, cwd, ['diff', '--name-only', '-z'])),
    ...nulPaths(gitOrUnproven(run, cwd, ['ls-files', '--others', '--exclude-standard', '-z'])),
  ];
  if (unstaged.some(nonRuntimePath)) throw safeError('merge_unstaged');
  const changes = integrationChangeSet(run, cwd, base, { worktree: true });
  const denied = changes.find((file) => publicationPathDenied(file, { spec, readOnlyPaths: scope.readOnlyPaths }));
  if (denied) throw safeError('publication_scope_unproven', { entry: denied });
  const committed = run('git', ['commit', '--no-edit'], { cwd });
  if (!commandSucceeded(committed)) throw safeError('merge_commit_failed');
  return gitOrUnproven(run, cwd, ['rev-parse', 'HEAD']).trim();
}

export function reconcileStagePublication({
  cwd = process.cwd(), issue, step, spec, expectedSubject, allowedPaths = [], ownerId, run = defaultRun,
} = {}) {
  const issueNumber = Number(issue);
  const outcomePolicy = step === 'implement';
  const readOnlyPaths = outcomePolicy && new RegExp(`^specs/${issueNumber}-[^/\\\\]+$`).test(spec ?? '')
    ? SPEC_INPUT_FILES.map((file) => `${spec}/${file}`)
    : [];
  const observedAllowedPaths = Array.isArray(allowedPaths) ? [...new Set(allowedPaths)].sort() : [];
  if (!Number.isSafeInteger(issueNumber) || issueNumber <= 0
    || !['implement', 'verify', 'deliver'].includes(step)
    || typeof expectedSubject !== 'string' || !expectedSubject.trim()
    || !Array.isArray(allowedPaths) || allowedPaths.length === 0
    || !allowedPaths.every(validPublicationPath)
    || (outcomePolicy && (!readOnlyPaths.length
      || allowedPaths.some((file) => publicationPathDenied(file, { spec, readOnlyPaths }))))) {
    throw safeError('invalid_reconcile_params');
  }
  const root = realpathSync(cwd);
  const reasonCode = step === 'verify' ? 'verification_publish_failed'
    : step === 'implement' ? 'implementation_failed' : 'delivery_publish_failed';
  const fail = (summary) => ({ passed: false, reasonCode, summary });
  const git = (args) => {
    const result = run('git', args, { cwd: root });
    if (!commandSucceeded(result)) throw safeError(reasonCode);
    return String(result.stdout ?? '');
  };
  try {
    const branch = git(['branch', '--show-current']).trim();
    if (parseIssueBranch(branch)?.issueNumber !== issueNumber) return fail(`Branch does not belong to #${issueNumber}`);
    if (porcelainPaths(git(['status', '--porcelain=v1', '-z'])).length) {
      return fail('Publication recovery requires a clean non-runtime worktree');
    }
    const remote = git(['config', '--get', `branch.${branch}.remote`]).trim();
    const mergeRef = git(['config', '--get', `branch.${branch}.merge`]).trim();
    if (!remote || remote === '.' || remote.startsWith('-') || mergeRef !== `refs/heads/${branch}`) {
      return fail('Publication upstream does not identify the issue branch');
    }
    const upstream = git(['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}']).trim();
    if (upstream !== `${remote}/${branch}`) return fail('Publication upstream identity mismatch');
    git(['fetch', '--no-tags', remote, mergeRef]);
    const remoteHead = git(['rev-parse', 'FETCH_HEAD']).trim();
    if (!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(remoteHead)
      || remoteHead !== git(['rev-parse', '@{u}']).trim()) return fail('Publication upstream observation is inconsistent');
    const head = git(['rev-parse', 'HEAD']).trim();
    if (!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(head)) return fail('Publication HEAD is unreadable');
    const countText = git(['rev-list', '--left-right', '--count', '@{u}...HEAD']).trim();
    if (!/^\d+\s+\d+$/.test(countText)) return fail('Publication divergence is unreadable');
    const counts = countText.split(/\s+/).map(Number);
    if (counts.length !== 2 || counts.some((n) => !Number.isSafeInteger(n) || n < 0) || counts[0] !== 0) {
      return fail('Publication branch is divergent or behind');
    }
    if ((counts[1] === 0) !== (remoteHead === head)) return fail('Publication divergence contradicts exact upstream identity');
    // Live exact-head remote evidence, not an old allowance, decides whether to push.
    // Only first-parent commits are claimed: a merged-in default branch's own commits are not.
    const commits = counts[1] === 0 ? [head] : git(['rev-list', '--first-parent', '@{u}..HEAD']).trim().split('\n');
    const claimedCount = counts[1] === 0 ? 1 : Number(git(['rev-list', '--first-parent', '--count', '@{u}..HEAD']).trim());
    if (commits.length !== claimedCount || !commits.includes(head)) return fail('Publication commits are unreadable');
    const deniedPath = (file) => outcomePolicy && publicationPathDenied(file, { spec, readOnlyPaths });
    let observedCommitPaths = new Set();
    let baseRef;
    let integration = null;
    let stageCommits = 0;
    for (const sha of commits) {
      if (!SHA.test(sha)) return fail('Publication commits are unreadable');
      const parents = git(['rev-list', '--parents', '-n', '1', sha]).trim().split(/\s+/);
      if (outcomePolicy && parents.length > 2 && parents[0] === sha) {
        // An integration merge of the default branch needs no stage subject.
        baseRef ??= integrationBaseRef(run, root, remote);
        const base = integrationParent(run, root, sha, baseRef);
        if (!base) return fail('Publication merge is not an integration of the default branch');
        integration ??= { sha, base };
        continue;
      }
      if (git(['log', '-1', '--format=%s', sha]).trim() !== expectedSubject) {
        return fail('Publication commit subject is not the expected stage subject');
      }
      // Reject other merge commits: an empty default diff-tree is not scope proof.
      if (parents.length !== 2 || parents[0] !== sha
        || !SHA.test(parents[1]) || parents[1].length !== sha.length) {
        return fail('Publication commit is not a proven single-parent stage commit');
      }
      const names = git(['diff-tree', '--no-commit-id', '--name-only', '--no-renames', '-r', '-z', sha]);
      if (!names.endsWith('\0')) return fail('Publication changed-path observation is incomplete');
      const paths = names.slice(0, -1).split('\0');
      // Every observed path must also be an allowed one: the set-equality check below proves it.
      if (!paths.length || paths.some(deniedPath)) {
        return fail('Publication commit exceeds approved scope');
      }
      stageCommits += 1;
      for (const file of paths) observedCommitPaths.add(file);
    }
    if (integration) {
      // The issue's own changes are the diff from the merged-in default-branch commit.
      observedCommitPaths = new Set(integrationChangeSet(run, root, integration.base));
      if (!observedCommitPaths.size || [...observedCommitPaths].some(deniedPath)) {
        return fail('Publication commit exceeds approved scope');
      }
      if (!stageCommits) {
        const mergeBase = git(['merge-base', 'HEAD', baseRef]).trim();
        // The controller's own commits (version preparation, its revert, verification and PR records) are not the
        // implementation commit, so the newest commit that is not one of them carries the stage subject.
        const controller = controllerSubject(issueNumber);
        const latest = git(['log', '--first-parent', '--no-merges', '--format=%H%x09%s', `${mergeBase}..HEAD`])
          .split('\n').map((line) => line.split('\t')).find(([sha, subject = '']) => SHA.test(sha) && !controller.test(subject))?.[0] ?? '';
        if (!SHA.test(latest) || git(['log', '-1', '--format=%s', latest]).trim() !== expectedSubject
          || !validImplementationSubject(expectedSubject, issueNumber)) {
          return fail('Publication commit subject is not the expected stage subject');
        }
      }
    }
    if (JSON.stringify([...observedCommitPaths].sort()) !== JSON.stringify(observedAllowedPaths)) {
      return fail('Publication commit exceeds approved scope');
    }
    if (counts[1] === 0 && remoteHead === head) return { passed: true, ack: true };
    git(['push', remote, `HEAD:${mergeRef}`]);
    git(['fetch', '--no-tags', remote, mergeRef]);
    if (git(['rev-parse', 'FETCH_HEAD']).trim() !== head
      || git(['rev-parse', '@{u}']).trim() !== head
      || git(['rev-parse', 'HEAD']).trim() !== head
      || porcelainPaths(git(['status', '--porcelain=v1', '-z'])).length) {
      return fail('Publication exact-head postcondition failed');
    }
    return { passed: true, pushed: true };
  } catch (error) {
    return fail(`Publication stopped for #${issueNumber}: ${error.reasonCode ?? error.message}`);
  }
}

function validPublicationPath(file) {
  const firstGlob = typeof file === 'string' ? file.search(/[*?\[]/) : -1;
  return typeof file === 'string' && file.length > 0 && !isAbsolute(file)
    && !file.includes('\\') && !file.includes('\0') && !/^[!:^]/.test(file)
    && !/^[A-Za-z][A-Za-z0-9+.-]*:/.test(file)
    && !file.split('/').some((part) => part === '..' || part === '.')
    && file !== '.nmg-sdlc' && !file.startsWith('.nmg-sdlc/')
    && (firstGlob < 0 || (firstGlob > 0 && /[A-Za-z0-9_-]/.test(file.slice(0, firstGlob))));
}

// Another issue's spec documents may be amended when a change makes them false;
// the current issue's own spec inputs stay read-only through readOnlyPaths.
function otherIssueSpecDocument(file, spec) {
  const match = /^specs\/(\d+-[^/\\]+)\/[^/\\]+\.(?:md|gherkin)$/.exec(file);
  return Boolean(match) && typeof spec === 'string' && `specs/${match[1]}` !== spec
    && /^specs\/\d+-[^/\\]+$/.test(spec)
    && match[1].split('-')[0] !== spec.slice('specs/'.length).split('-')[0];
}

export function publicationPathDenied(file, { spec, readOnlyPaths = [] } = {}) {
  const verificationReport = typeof spec === 'string' ? `${spec}/verification-report.md` : null;
  return !Array.isArray(readOnlyPaths)
    || !validPublicationPath(file)
    || readOnlyPaths.includes(file)
    || ((file === 'specs' || file.startsWith('specs/')) && file !== verificationReport
      && !otherIssueSpecDocument(file, spec));
}

export const PUBLICATION_FILE_SYNTAX = 'Each admitted task must contain exactly one canonical `**File(s)**:` declaration using repository-relative paths as `path`, comma/semicolon-separated lists, or bounded directory/glob entries; parenthetical notes must be an exact supported operation or documented non-operation note.';

function publicationFileDeclarations(value) {
  const declarations = [];
  let pathText = '';
  let notes = '';
  let parentheses = 0;
  let quoted = false;
  const finish = () => {
    // Parse the whole declaration, never mine paths from surrounding prose.
    const match = /^(?:plus new\s+)?(?:`([^`]+)`|([^\s`(),;]+))$/.exec(pathText.trim());
    const declared = match?.[1] ?? match?.[2];
    if (!declared || !validPublicationPath(declared)
      || (!match[1] && !/[/.]/.test(declared) && !/^[A-Z][A-Z0-9_-]*$/.test(declared))) {
      throw safeError('publication_scope_unproven');
    }
    declarations.push({ path: declared, note: notes.trim() });
    pathText = '';
    notes = '';
  };
  for (const character of value) {
    if (character === '`') quoted = !quoted;
    if (!quoted && character === '(') {
      parentheses += 1;
      pathText += parentheses === 1 ? ' ' : '';
    } else if (!quoted && character === ')') {
      if (--parentheses < 0) throw safeError('publication_scope_unproven');
    } else if (!quoted && parentheses === 0 && /[,;]/.test(character)) {
      finish();
    } else if (parentheses > 0) notes += character;
    else pathText += character;
  }
  if (quoted || parentheses !== 0) throw safeError('publication_scope_unproven');
  finish();
  return declarations;
}

function isDeliveryOwnerOnly(note) {
  return note.trim().toLowerCase().replace(/[\s-]+/g, ' ') === 'delivery owner only';
}

/** The spec's declared files: its own directory plus every task `**File(s)**:` entry. `tasks.md` is read from the
 * working tree, or, given a `ref`, as committed on that ref. */
export function declaredSpecEntries(cwd, specPath, { ref = null, run = defaultRun } = {}) {
  if (!specPath) return [];
  const entries = [`${specPath}/`];
  let tasks = '';
  if (ref) {
    const shown = run('git', ['show', `${ref}:${specPath}/tasks.md`], { cwd });
    if (shown?.status !== undefined && shown.status !== 0) return entries;
    tasks = String(shown.stdout ?? '');
  } else {
    try { tasks = readFileSync(join(cwd, specPath, 'tasks.md'), 'utf8'); } catch { return entries; }
  }
  for (const match of tasks.matchAll(/^\*\*File\(s\)\*\*:\s*(.+)$/gm)) {
    try { entries.push(...publicationFileEntries(match[1])); } catch { /* an unparsable declaration declares nothing */ }
  }
  return entries;
}
export function publicationFileEntries(value) {
  const entries = [];
  for (const { path, note } of publicationFileDeclarations(value)) {
    if (isDeliveryOwnerOnly(note)) continue;
    pathAnnotationOperation(note);
    entries.push(path);
  }
  return entries;
}

function markdownFence(line) {
  const match = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
  if (!match || (match[1][0] === '`' && match[2].includes('`'))) return null;
  return { marker: match[1][0], length: match[1].length };
}

function closesMarkdownFence(line, fence) {
  const match = /^ {0,3}(`+|~+)[ \t]*$/.exec(line);
  return !!match && match[1][0] === fence.marker && match[1].length >= fence.length;
}

function codeSpanSourceLines(lines) {
  const visibleLines = [];
  let fence = null;
  let inComment = false;
  for (const sourceLine of lines) {
    if (fence) {
      if (closesMarkdownFence(sourceLine, fence)) fence = null;
      visibleLines.push(' '.repeat(sourceLine.length));
      continue;
    }
    const chars = sourceLine.split('');
    let offset = 0;
    while (offset < sourceLine.length) {
      if (inComment) {
        const end = sourceLine.indexOf('-->', offset);
        const limit = end === -1 ? sourceLine.length : end + 3;
        chars.fill(' ', offset, limit);
        offset = limit;
        if (end === -1) break;
        inComment = false;
        continue;
      }
      const start = sourceLine.indexOf('<!--', offset);
      if (start === -1) break;
      chars.fill(' ', start, start + 4);
      inComment = true;
      offset = start + 4;
    }
    const visible = chars.join('');
    fence = markdownFence(visible);
    visibleLines.push(fence ? ' '.repeat(sourceLine.length) : visible);
  }
  return visibleLines;
}


function escapedBacktick(line, offset) {
  let backslashes = 0;
  for (let index = offset - 1; index >= 0 && line[index] === '\\'; index -= 1) backslashes += 1;
  return backslashes % 2 === 1;
}

function codeSpanDelimiters(lines) {
  const roles = new Map();
  const remaining = [];
  const key = (line, offset) => `${line}:${offset}`;
  for (const [lineIndex, line] of lines.entries()) {
    const runs = [];
    for (let offset = 0; offset < line.length;) {
      if (line[offset] !== '`') {
        offset += 1;
        continue;
      }
      const delimiter = /^`+/.exec(line.slice(offset))[0];
      if (!escapedBacktick(line, offset)) runs.push({ line: lineIndex, offset, length: delimiter.length });
      offset += delimiter.length;
    }
    if (!/^\*\*[^*]+\*\*:/.test(line)) {
      remaining.push(...runs);
      continue;
    }
    for (let index = 0; index < runs.length;) {
      const opener = runs[index];
      let close = index + 1;
      while (close < runs.length && runs[close].length !== opener.length) close += 1;
      if (close === runs.length) {
        remaining.push(opener);
        index += 1;
        continue;
      }
      roles.set(key(opener.line, opener.offset), 'open');
      roles.set(key(runs[close].line, runs[close].offset), 'close');
      index = close + 1;
    }
  }
  for (let index = 0; index < remaining.length;) {
    const opener = remaining[index];
    let close = index + 1;
    while (close < remaining.length && remaining[close].length !== opener.length) close += 1;
    if (close === remaining.length) {
      index += 1;
      continue;
    }
    roles.set(key(opener.line, opener.offset), 'open');
    roles.set(key(remaining[close].line, remaining[close].offset), 'close');
    index = close + 1;
  }
  return roles;
}


function stripHtmlComments(line, inComment, codeSpan, delimiterRole) {
  let visible = '';
  let offset = 0;
  while (offset < line.length) {
    if (inComment) {
      const end = line.indexOf('-->', offset);
      if (end === -1) return { line: visible, inComment: true, codeSpan };
      inComment = false;
      offset = end + 3;
      continue;
    }
    if (line[offset] === '`') {
      const delimiter = /^`+/.exec(line.slice(offset))[0];
      visible += delimiter;
      const role = delimiterRole(offset);
      if (codeSpan === 0 && role === 'open') codeSpan = delimiter.length;
      else if (codeSpan === delimiter.length && role === 'close') codeSpan = 0;
      offset += delimiter.length;
      continue;
    }
    if (codeSpan > 0) {
      visible += line[offset++];
      continue;
    }
    if (line.startsWith('<!--', offset)) {
      inComment = true;
      offset += 4;
      continue;
    }
    visible += line[offset++];
  }
  return { line: visible, inComment, codeSpan };
}

const DELIVERY_TASK_HEADING = /^#{2,3}[ \t]+(T0*[1-9]\d*):/;

export function visitVisiblePublicationMarkdownLines(sourceLines, visit) {
  const codeSpanRoles = codeSpanDelimiters(codeSpanSourceLines(sourceLines));
  let fence = null;
  let inHtmlComment = false;
  let codeSpan = 0;
  for (const [index, sourceLine] of sourceLines.entries()) {
    if (fence) {
      if (closesMarkdownFence(sourceLine, fence)) fence = null;
      continue;
    }
    const startsInCodeSpan = codeSpan > 0;
    const stripped = stripHtmlComments(
      sourceLine,
      inHtmlComment,
      codeSpan,
      (offset) => codeSpanRoles.get(`${index}:${offset}`),
    );
    inHtmlComment = stripped.inComment;
    codeSpan = stripped.codeSpan;
    if (startsInCodeSpan) continue;
    fence = markdownFence(stripped.line);
    if (fence) {
      codeSpan = 0;
      continue;
    }
    visit(index, stripped.line);
  }
}

const WRITABLE_OPERATIONS = new Map([
  ['create', 'Create'],
  ['modify', 'Modify'],
  ['delete', 'Delete'],
  ['download untracked', 'Download untracked'],
  ['generate untracked', 'Generate untracked'],
]);

const NON_OPERATION_NOTES = new Set([
  'as needed',
  'existing shared helpers as needed for one authoritative classifier',
  'as applicable',
  'existing fixtures only as needed',
  'only if audit requires it',
  'see `notes.txt`; not authority',
  'existing affected command/surface tests',
  'after `skill://skill-creator`',
  'workflows after `skill://skill-creator`',
]);
const READ_ONLY_OPERATIONS = new Set(['Read-only', 'Acquire']);
const UNTRACKED_OPERATIONS = new Set(['Download untracked', 'Generate untracked']);
const SPEC_INPUT_FILES = ['requirements.md', 'design.md', 'tasks.md', 'feature.gherkin'];

function pathAnnotationOperation(note) {
  const normalized = note.trim().replace(/\s+/g, ' ').toLowerCase();
  if (!normalized || NON_OPERATION_NOTES.has(normalized)) return null;
  const operation = WRITABLE_OPERATIONS.get(normalized);
  if (operation) return operation;
  throw safeError('publication_scope_unproven');
}

function declaredOperation(note, typeValue) {
  const pathOperation = pathAnnotationOperation(note);
  if (pathOperation) return pathOperation;
  const typeText = String(typeValue ?? '').trim();
  if (!typeText) return 'Modify';
  const operations = new Set();
  for (const match of typeText.matchAll(/\b(Create|Modify|Delete)\b/gi)) {
    operations.add(WRITABLE_OPERATIONS.get(match[1].toLowerCase()));
  }
  const residue = typeText
    .replace(/\b(?:Create|Modify|Delete|or)\b/gi, '')
    .replace(/[\/|,\s]+/g, '');
  if (residue || operations.size !== 1) throw safeError('publication_scope_unproven');
  return operations.values().next().value;
}

function readOnlyFileEntries(value) {
  const entries = [];
  for (const match of String(value).matchAll(/`([^`]+)`/g)) {
    if (validPublicationPath(match[1])) entries.push(match[1]);
  }
  if (entries.length) return entries;
  try {
    return publicationFileEntries(value);
  } catch {
    return [];
  }
}

function acquireInputEntries(value) {
  const command = String(value).replace(/^`|`$/g, '');
  if (!/\s--[a-z][a-z-]*\s/i.test(command)) return readOnlyFileEntries(value);
  const entries = [];
  for (const match of command.matchAll(/--([a-z][a-z-]*)\s+(?:"([^"]+)"|'([^']+)'|([^\s`]+))/gi)) {
    const [, rawFlag, doubleQuoted, singleQuoted, plain] = match;
    const flag = rawFlag.toLowerCase();
    if (/^(?:output|output-dir)$/.test(flag)
      || /^(?:branch|candidate|commit|format|issue|ref|repo|repository|sha)$/.test(flag)) continue;
    const candidate = doubleQuoted ?? singleQuoted ?? plain;
    const pathShaped = /[/.]/.test(candidate) || /^[A-Z][A-Z0-9_-]*$/.test(candidate);
    if (!candidate.includes('$') && pathShaped && validPublicationPath(candidate)) entries.push(candidate);
  }
  return entries;
}

export function parseDeliveryTaskFileLines(content, {
  spec = 'tasks.md',
  taskIds,
  structured = false,
} = {}) {
  const explicitTaskIds = taskIds != null;
  const acceptedTasks = new Set(taskIds ?? []);
  const sourceLines = String(content).split(/\r?\n/);
  const acceptedTaskLines = new Map();
  const expectedTaskCounts = new Map();
  for (const [index, line] of sourceLines.entries()) {
    const taskId = DELIVERY_TASK_HEADING.exec(line)?.[1];
    if (!taskId || (explicitTaskIds && !acceptedTasks.has(taskId))) continue;
    acceptedTasks.add(taskId);
    if (!acceptedTaskLines.has(taskId)) acceptedTaskLines.set(taskId, index + 1);
    expectedTaskCounts.set(taskId, (expectedTaskCounts.get(taskId) ?? 0) + 1);
  }
  const validatedTaskCounts = new Map();
  const entries = [];
  const taskOperations = [];
  let task = null;
  const locatedFailure = (taskValue, detail = {}) => safeError('publication_scope_unproven', {
    spec,
    taskId: taskValue.id,
    line: detail.line ?? taskValue.line,
    ...(detail.entry ? { entry: detail.entry } : {}),
    syntax: PUBLICATION_FILE_SYNTAX,
  });
  const finishTask = () => {
    if (!task || !acceptedTasks.has(task.id)) return;
    const nearMiss = task.nearMisses[0];
    if (nearMiss) throw locatedFailure(task, nearMiss);
    if (task.declarations.length !== 1) {
      const duplicate = task.declarations[1];
      throw locatedFailure(task, duplicate ?? {});
    }
    if (structured && task.types.length > 1) throw locatedFailure(task, task.types[1]);
    const [declaration] = task.declarations;
    let declared;
    try {
      declared = publicationFileDeclarations(declaration.value);
    } catch {
      throw locatedFailure(task, { line: declaration.line, entry: declaration.value });
    }
    const operations = [];
    try {
      for (const item of declared) {
        if (isDeliveryOwnerOnly(item.note)) continue;
        if (!structured) {
          pathAnnotationOperation(item.note);
          entries.push(item.path);
          continue;
        }
        const operation = declaredOperation(item.note, task.types[0]?.value);
        operations.push({
          path: item.path,
          operation,
          provenance: {
            label: 'File(s)',
            line: declaration.line,
            declaration: declaration.value,
          },
        });
      }
    } catch {
      throw locatedFailure(task, { line: declaration.line, entry: declaration.value });
    }
    for (const input of task.readOnly) {
      for (const path of readOnlyFileEntries(input.value)) {
        operations.push({
          path,
          operation: 'Read-only',
          provenance: { label: 'Read-only', line: input.line, declaration: input.value },
        });
      }
    }
    for (const input of task.acquire) {
      for (const path of acquireInputEntries(input.value)) {
        operations.push({
          path,
          operation: 'Acquire',
          provenance: { label: 'Acquire', line: input.line, declaration: input.value },
        });
      }
    }
    taskOperations.push({ taskId: task.id, operations });
    validatedTaskCounts.set(task.id, (validatedTaskCounts.get(task.id) ?? 0) + 1);
  };
  visitVisiblePublicationMarkdownLines(sourceLines, (index, line) => {
    const heading = DELIVERY_TASK_HEADING.exec(line);
    if (heading) {
      finishTask();
      task = {
        id: heading[1],
        line: index + 1,
        declarations: [],
        nearMisses: [],
        types: [],
        readOnly: [],
        acquire: [],
      };
      return;
    }
    if (/^#{1,3}(?:[ \t]+|$)/.test(line)) {
      finishTask();
      task = null;
      return;
    }
    if (!task || !acceptedTasks.has(task.id)) return;
    const metadata = /^\*\*([^*]+)\*\*:\s*(.*)$/.exec(line);
    if (!metadata) return;
    const [, label, value] = metadata;
    const detail = { line: index + 1, value: value.trim(), entry: line.trim() };
    if (label === 'File(s)') task.declarations.push(detail);
    else if (label === 'Type') task.types.push(detail);
    else if (label === 'Read-only') task.readOnly.push(detail);
    else if (label === 'Acquire') task.acquire.push(detail);
    else if (['file', 'files'].includes(label.replace(/[^A-Za-z]/g, '').toLowerCase())) {
      task.nearMisses.push(detail);
    }
  });
  finishTask();
  for (const taskId of acceptedTasks) {
    const expected = expectedTaskCounts.get(taskId) ?? 1;
    if (validatedTaskCounts.get(taskId) === expected) continue;
    throw safeError('publication_scope_unproven', {
      spec,
      taskId,
      line: acceptedTaskLines.get(taskId),
      syntax: PUBLICATION_FILE_SYNTAX,
    });
  }
  return structured ? taskOperations : entries;
}

function observePublicationPaths(run, cwd, pattern) {
  const paths = new Set();
  const current = run('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z', '--', pattern], { cwd });
  if (!commandSucceeded(current)) throw safeError('publication_scope_unproven');
  for (const file of String(current.stdout ?? '').split('\0').filter(Boolean)) paths.add(file);
  const upstream = run('git', ['rev-parse', '--verify', '@{u}'], { cwd });
  const revisions = commandSucceeded(upstream) ? ['@{u}..HEAD', 'HEAD'] : ['HEAD'];
  for (const revision of revisions) {
    const history = run('git', ['log', '--format=', '--name-only', '--no-renames', '-z', ...(revision === 'HEAD' ? ['-1'] : []), revision, '--', pattern], { cwd });
    if (!commandSucceeded(history)) throw safeError('publication_scope_unproven');
    for (const file of String(history.stdout ?? '').split('\0').filter(Boolean)) paths.add(file);
  }
  for (const file of paths) {
    if (!validPublicationPath(file)) throw safeError('publication_scope_unproven');
  }
  return paths;
}

// Approved task operations are optional implementation hints. Approved spec
// documents remain immutable inputs; outcome policy decides mutation authority.
export function inspectPublicationScope({ cwd = process.cwd(), issue, spec, step, run = defaultRun } = {}) {
  const issueNumber = Number(issue);
  if (!Number.isSafeInteger(issueNumber) || issueNumber <= 0
    || !['implement', 'verify'].includes(step)
    || !new RegExp(`^specs/${issueNumber}-[^/\\\\]+$`).test(spec ?? '')) throw safeError('spec_not_approved');
  const issueScope = inspectIssueSpecScope({ projectRoot: cwd, issueNumber, specPath: spec });
  if (!['scoped', 'implicit_single_issue'].includes(issueScope.status)) throw safeError('spec_not_approved');
  const documents = {};
  const specInputs = [];
  for (const file of SPEC_INPUT_FILES) {
    const path = `${spec}/${file}`;
    const content = readFileSync(join(cwd, path), 'utf8');
    if (!/^\*\*Status\*\*:\s*Approved\s*$/m.test(content)
      || !new RegExp(`^\\*\\*Issue\\*\\*:\\s*#${issueNumber}\\s*$`, 'm').test(content)) throw safeError('spec_not_approved');
    documents[file] = content;
    specInputs.push(path);
  }
  if (step === 'verify') {
    const report = `${spec}/verification-report.md`;
    return {
      trackedWritablePaths: [report],
      untrackedEvidencePaths: [],
      taskOperations: [],
      readOnlyPaths: specInputs.sort(),
      allowedPaths: [report],
    };
  }
  let taskOperations = [];
  const tracked = new Set();
  const untracked = new Set();
  try {
    taskOperations = parseDeliveryTaskFileLines(documents['tasks.md'], {
      spec: `${spec}/tasks.md`,
      taskIds: issueScope.delivery.tasks,
      structured: true,
    });
    const verificationReport = `${spec}/verification-report.md`;
    for (const task of taskOperations) {
      for (const operation of task.operations) {
        if (READ_ONLY_OPERATIONS.has(operation.operation)) continue;
        if ((operation.path === 'specs' || operation.path.startsWith('specs/'))
          && operation.path !== verificationReport) continue;
        const target = UNTRACKED_OPERATIONS.has(operation.operation) ? untracked : tracked;
        const expands = operation.path.endsWith('/') || /[*?\[]/.test(operation.path);
        if (!expands) target.add(operation.path);
        const matches = observePublicationPaths(run, cwd, operation.path);
        if (expands && matches.size === 0) throw safeError('publication_scope_unproven');
        for (const file of matches) {
          if (!publicationPathDenied(file, { spec, readOnlyPaths: specInputs })) target.add(file);
        }
      }
    }
    for (const path of tracked) {
      if (untracked.has(path)) throw safeError('publication_scope_unproven');
    }
  } catch (error) {
    if (error.reasonCode !== 'publication_scope_unproven') throw error;
    taskOperations = [];
    tracked.clear();
    untracked.clear();
  }
  const allowed = new Set(tracked);
  for (const path of untracked) allowed.add(path);
  return {
    mutationPolicy: 'outcome',
    trackedWritablePaths: [...tracked].sort(),
    untrackedEvidencePaths: [...untracked].sort(),
    taskOperations,
    readOnlyPaths: specInputs.sort(),
    allowedPaths: [...allowed].sort(),
  };
}

export function probePublicationScope({
  cwd = process.cwd(), issue, spec, step, run = defaultRun,
} = {}) {
  const issueNumber = Number(issue);
  if (!Number.isSafeInteger(issueNumber) || issueNumber <= 0 || step !== 'implement') {
    throw safeError('invalid_recovery_params');
  }
  const root = realpathSync(cwd);
  const ownerId = resolveRecoveryOwner({ cwd: root, issue: issueNumber, step, run });
  const branch = run('git', ['branch', '--show-current'], { cwd: root }).stdout.trim();
  return {
    passed: true,
    ownerId,
    binding: { actualBranch: branch },
    scope: inspectPublicationScope({ cwd: root, issue: issueNumber, spec, step, run }),
  };
}

function runCli(argv = process.argv.slice(2)) {
  const action = argv[0];
  const options = {};
  const keys = { '--issue': 'issue', '--step': 'step', '--spec': 'spec', '--subject': 'expectedSubject', '--controller-run-id': 'controllerRunId' };
  for (let index = 1; index < argv.length; index += 2) {
    const key = keys[argv[index]];
    if (!key || Object.hasOwn(options, key) || !argv[index + 1]) return 2;
    options[key] = argv[index + 1];
  }
  if (!['probe', 'bind', 'reconcile', 'commit-merge'].includes(action) || !/^[1-9]\d*$/.test(options.issue ?? '')
    || !['implement', 'verify'].includes(options.step)) return 2;
  if (action === 'commit-merge' && (options.step !== 'implement' || !options.spec
    || Object.hasOwn(options, 'expectedSubject'))) return 2;
  if (action === 'probe') {
    const suppliedKeys = Object.keys(options).sort().join(',');
    if (options.step !== 'implement'
      || !['issue,spec,step', 'controllerRunId,issue,spec,step'].includes(suppliedKeys)) return 2;
    try {
      const outcome = probePublicationScope({ ...options, cwd: process.cwd() });
      process.stdout.write(`NMG_SDLC_PUBLICATION: ${JSON.stringify(outcome)}\n`);
      return 0;
    } catch (error) {
      process.stderr.write(`${error.reasonCode ?? error.message}\n`);
      if (error.reasonCode === 'publication_scope_unproven') {
        for (const key of ['spec', 'taskId', 'line', 'entry', 'syntax']) {
          if (error[key] != null) process.stderr.write(`${key}: ${error[key]}\n`);
        }
      }
      return 1;
    }
  }
  let lease;
  try {
    const cwd = process.cwd();
    const suppliedSubject = Object.hasOwn(options, 'expectedSubject');
    if (action !== 'commit-merge' && options.step === 'implement' && !validImplementationSubject(options.expectedSubject, options.issue)) {
      throw safeError('publication_subject_unproven');
    }
    lease = enterControllerLease({ projectRoot: cwd, runId: options.controllerRunId });
    const branch = defaultRun('git', ['branch', '--show-current'], { cwd });
    if (!commandSucceeded(branch) || parseIssueBranch(String(branch.stdout ?? '').trim())?.issueNumber !== Number(options.issue)) throw safeError('publication_branch_mismatch');
    const scope = inspectPublicationScope({ ...options, cwd });
    if (action === 'commit-merge') {
      // Decided before the dirty-path observation: unmerged conflict entries are this action's refusal, not a scope fault.
      const controllerRunId = lease.owned ? lease.lease.record.runId : lease.lease.runId;
      const ownerId = resolveRecoveryOwner({ ...options, cwd, controllerRunId });
      const commit = commitIntegrationMerge({ cwd, spec: options.spec, scope });
      process.stdout.write(`NMG_SDLC_PUBLICATION: ${JSON.stringify({ passed: true, commit, ownerId, scope })}\n`);
      return 0;
    }
    const denied = (paths) => paths.find((file) => publicationPathDenied(file, {
      spec: options.spec,
      readOnlyPaths: scope.readOnlyPaths,
    }));
    const dirty = observeDirtyPublicationPaths({ cwd, step: options.step });
    const observedPaths = dirty.paths;
    const deniedPath = denied(observedPaths);
    if (deniedPath) throw safeError('publication_scope_unproven', { entry: deniedPath });
    // An in-progress integration merge stages the default branch's files; the
    // staged-entry rule applies only outside it.
    if (options.step === 'implement' && action === 'bind' && !dirty.integration
      && ((!suppliedSubject && observedPaths.length)
        || (suppliedSubject && hasStagedNonRuntimeEntry(dirty.status)))) {
      throw safeError('publication_subject_unproven');
    }
    const controllerRunId = lease.owned ? lease.lease.record.runId : lease.lease.runId;
    const ownerId = resolveRecoveryOwner({
      ...options,
      cwd,
      controllerRunId,
      bindSubject: options.step === 'implement' && action === 'bind' && suppliedSubject,
    });
    if (observedPaths.length && action === 'reconcile') assertInitialStagePublication({ ...options, cwd, ownerId });
    let outcome = { passed: true, ownerId, scope };
    if (action === 'reconcile') {
      const expectedSubject = options.step === 'implement' ? options.expectedSubject : getExpectedSubject(options.step, options.issue);
      let allowedPaths = observedPaths;
      if (!allowedPaths.length) {
        allowedPaths = observeCommittedPublicationPaths({ cwd, step: options.step });
        if (!allowedPaths.length) throw safeError('publication_scope_unproven');
        const deniedHeadPath = denied(allowedPaths);
        if (deniedHeadPath) throw safeError('publication_scope_unproven', { entry: deniedHeadPath });
      }
      outcome = {
        ...reconcileStagePublication({
          ...options, cwd, ownerId, allowedPaths, expectedSubject,
        }),
        ownerId,
        scope,
      };
    }
    process.stdout.write(`NMG_SDLC_PUBLICATION: ${JSON.stringify(outcome)}\n`);
    return outcome.passed ? 0 : 1;
  } catch (error) {
    process.stderr.write(`${error.reasonCode ?? error.message}\n`);
    if (error.reasonCode === 'publication_scope_unproven') {
      for (const key of ['spec', 'taskId', 'line', 'entry', 'syntax']) {
        if (error[key] != null) process.stderr.write(`${key}: ${error[key]}\n`);
      }
    }
    return 1;
  } finally {
    if (lease?.owned) releaseControllerLease(lease.lease);
  }
}

if (isCliEntry(import.meta.url)) process.exitCode = runCli();
