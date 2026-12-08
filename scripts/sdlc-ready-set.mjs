#!/usr/bin/env node

/**
 * The ready set: which open issues can have a spec written now, and which can be executed now, for a coordinator that
 * starts one session per issue per phase (#742).
 *
 * Usage: node scripts/sdlc-ready-set.mjs --project <repo-root>
 *
 * Prints one JSON object. `ready.spec` lists open issues without `spec-created`. `ready.execute` lists open issues with
 * `spec-created`, a spec directory in the checkout and no open blocker in GitHub's official blocked-by relation, each
 * with the other ready-to-execute issues whose declared spec files it shares. `blocked` lists the `spec-created` issues
 * that are not ready, with the reason. Any GitHub read that fails prints `ready_set_unavailable` and exits 1: the
 * ready set is never guessed.
 */
import { spawnSync } from 'node:child_process';
import { relative, sep } from 'node:path';
import { parseArgs } from 'node:util';
import { parseGitHubRemote } from '../src/host-events.mjs';
import { readBlockedBy } from './issue-dependencies.mjs';
import { resolveSpecDir } from './issue-spec-scope.mjs';
import { isCliEntry } from './plugin-controller-path.mjs';
import { declaredSpecEntries } from './sdlc-safe-recoveries.mjs';
import { declaredOverlap } from './sdlc-shared-state.mjs';
import { SPEC_CREATED_LABEL } from './spec-created-label.mjs';
import { withRestFallback } from '../src/gh-rest.mjs';

export const READY_SET_UNAVAILABLE = 'ready_set_unavailable';
const PAGE_SIZE = 100;
const MAX_PAGES = 50;

function spawnDefaultRun(command, args, options = {}) {
  return spawnSync(command, args, { encoding: 'utf8', ...options });
}
// Cloud sessions refuse GitHub GraphQL; refused gh porcelain is answered from REST (#743).
const defaultRun = withRestFallback(spawnDefaultRun);

class ReadySetError extends Error {
  constructor(message) {
    super(message);
    this.reasonCode = READY_SET_UNAVAILABLE;
  }
}

/** Every open issue of the repository (pull requests excluded), as `{ number, title, labels }`, by REST pages. */
export function listOpenIssues(client) {
  const issues = [];
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const response = client.run('gh', ['api', '--method', 'GET', `repos/${client.repository}/issues`,
      '-f', 'state=open', '-f', `per_page=${PAGE_SIZE}`, '-f', `page=${page}`], { cwd: client.cwd });
    if (response?.status !== 0) throw new ReadySetError(`open issues unreadable (page ${page})`);
    let rows;
    try { rows = JSON.parse(String(response.stdout ?? '')); } catch { throw new ReadySetError(`open issues unreadable (page ${page})`); }
    if (!Array.isArray(rows)) throw new ReadySetError(`open issues unreadable (page ${page})`);
    for (const row of rows) {
      if (row?.pull_request) continue;
      if (!Number.isSafeInteger(row?.number) || row.number <= 0 || typeof row?.title !== 'string') {
        throw new ReadySetError('open issues unreadable (invalid row)');
      }
      const labels = Array.isArray(row.labels) ? row.labels.map((label) => (typeof label === 'string' ? label : label?.name)).filter(Boolean) : [];
      issues.push({ number: row.number, title: row.title, labels });
    }
    if (rows.length < PAGE_SIZE) return issues.sort((left, right) => left.number - right.number);
  }
  throw new ReadySetError('open issues unreadable (too many pages)');
}

/**
 * An issue-dependency client for the repository that `origin` names. The repository comes from the remote URL, not
 * from `gh repo view`, so the ready set needs only GitHub's REST API.
 */
export function readySetClient(cwd, run = defaultRun) {
  const remote = run('git', ['remote', 'get-url', 'origin'], { cwd });
  const repository = remote?.status === 0 ? parseGitHubRemote(String(remote.stdout ?? '')) : null;
  if (!repository) throw new ReadySetError('origin is not a GitHub repository');
  return { cwd, run, repository: `${repository.owner}/${repository.repo}`, issueCache: new Map(), blockedByCache: new Map() };
}

function openBlockers(client, number) {
  try {
    return readBlockedBy(client, number).filter((blocker) => blocker.state === 'OPEN').map((blocker) => blocker.number);
  } catch (error) {
    throw new ReadySetError(`blocked-by relation of #${number} unreadable: ${error?.reasonCode ?? error?.message}`);
  }
}

/**
 * The ready set of the repository at `projectRoot`. `client` is an issue-dependency client (see
 * `readySetClient`); tests pass one built on a fake `run`.
 */
export function computeReadySet(projectRoot, { client } = {}) {
  const issues = listOpenIssues(client);
  const spec = [];
  const execute = [];
  const blocked = [];
  for (const issue of issues) {
    const blockedBy = openBlockers(client, issue.number);
    if (!issue.labels.includes(SPEC_CREATED_LABEL)) {
      spec.push({ number: issue.number, title: issue.title, blockedBy });
      continue;
    }
    const resolved = resolveSpecDir(projectRoot, issue.number, { detailed: true });
    if (!resolved.dir) {
      blocked.push({ number: issue.number, title: issue.title, blockedBy, reasonCode: resolved.reasonCode ?? 'spec_missing' });
    } else if (blockedBy.length > 0) {
      blocked.push({ number: issue.number, title: issue.title, blockedBy, reasonCode: 'dependency_blocked' });
    } else {
      const specDir = relative(projectRoot, resolved.dir).split(sep).join('/');
      execute.push({ number: issue.number, title: issue.title, blockedBy, specDir, declaredFiles: declaredSpecEntries(projectRoot, specDir) });
    }
  }
  for (const row of execute) {
    row.overlaps = execute
      .filter((other) => other.number !== row.number)
      .map((other) => ({ issue: other.number, files: declaredOverlap(row.declaredFiles, other.declaredFiles) }))
      .filter((overlap) => overlap.files.length > 0);
  }
  return {
    ok: true,
    repository: client.repository,
    ready: { spec, execute: execute.map(({ declaredFiles, ...row }) => row) },
    blocked,
  };
}

function usage() {
  return 'Usage: sdlc-ready-set.mjs --project <repo-root>\n';
}

export function runCli(argv, { stdout = process.stdout, stderr = process.stderr, run = defaultRun } = {}) {
  let values;
  try {
    values = parseArgs({ args: argv, options: { project: { type: 'string' }, help: { type: 'boolean', default: false } }, strict: true, allowPositionals: false }).values;
  } catch (error) {
    stderr.write(`Argument error: ${error.message}\n${usage()}`);
    return 2;
  }
  if (values.help) {
    stdout.write(usage());
    return 0;
  }
  if (!values.project) {
    stderr.write(`Argument error: --project <repo-root> is required\n${usage()}`);
    return 2;
  }
  try {
    const client = readySetClient(values.project, run);
    stdout.write(`${JSON.stringify(computeReadySet(values.project, { client }), null, 2)}\n`);
    return 0;
  } catch (error) {
    stdout.write(`${JSON.stringify({ ok: false, reasonCode: READY_SET_UNAVAILABLE, message: String(error?.message ?? error) })}\n`);
    return 1;
  }
}

if (isCliEntry(import.meta.url)) process.exitCode = runCli(process.argv.slice(2));
