#!/usr/bin/env node
/**
 * Lists the deliveries GitHub records in flight that have gone quiet (#750), for a scheduled sweep to resume.
 *
 * An issue is in flight while it carries the `sdlc:in-flight` label. Its last activity is the latest of its in-flight
 * comment's update, its stage evidence times and its branch head's commit time. It is stalled when that is older than
 * `--idle-hours` (default 6) and no unexpired merge-lock lease names it; otherwise it is active. Reads only; prints
 * `{ ok, idleHours, stalled, active, unreadable }`, each row with `issue`, `branch`, `lastActivityAt`, `idleHours` and
 * `evidence` (the stages with recorded evidence), and a `resume` command for each stalled one.
 *
 * Usage: node scripts/sdlc-stalled.mjs [--project <dir>] [--idle-hours N]
 */
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { withRestFallback } from '../src/gh-rest.mjs';
import { parseGitHubRemote } from '../src/host-events.mjs';
import { IN_FLIGHT_MARKER, listRemoteInFlight, mergeLockHolder, readStageEvidence } from './sdlc-remote-coordination.mjs';
import { isCliEntry } from './plugin-controller-path.mjs';

function spawnDefaultRun(command, args, options = {}) {
  return spawnSync(command, args, { encoding: 'utf8', ...options });
}
// Cloud sessions refuse GitHub GraphQL; refused gh porcelain is answered from REST (#743).
const defaultRun = withRestFallback(spawnDefaultRun);

function apiJson(cwd, run, route) {
  const result = run('gh', ['api', '--method', 'GET', route], { cwd });
  if (result?.status !== 0) return undefined;
  try { return JSON.parse(String(result.stdout ?? '')); } catch { return undefined; }
}

const time = (value) => {
  const parsed = Date.parse(String(value ?? ''));
  return Number.isFinite(parsed) ? parsed : null;
};

/** The stalled and active in-flight deliveries of the repository at `projectRoot`. */
export function stalledDeliveries(projectRoot, { idleHours = 6, run = defaultRun, now = Date.now } = {}) {
  const remote = run('git', ['remote', 'get-url', 'origin'], { cwd: projectRoot });
  const parsed = remote?.status === 0 ? parseGitHubRemote(String(remote.stdout ?? '')) : null;
  if (!parsed) return { ok: false, reasonCode: 'stalled_repository_unknown' };
  const repo = `${parsed.owner}/${parsed.repo}`;
  const records = listRemoteInFlight(projectRoot, { run });
  if (records === null) return { ok: false, reasonCode: 'stalled_unreadable' };
  const holder = mergeLockHolder(projectRoot, { run, now });
  const at = now();
  const result = { ok: true, idleHours, stalled: [], active: [], unreadable: [] };
  for (const record of records) {
    const comments = apiJson(projectRoot, run, `repos/${repo}/issues/${record.issue}/comments?per_page=100`);
    const evidence = readStageEvidence(projectRoot, { issue: record.issue, run });
    if (!Array.isArray(comments) || evidence === null) {
      result.unreadable.push({ issue: record.issue, branch: record.branch, reasonCode: 'stalled_issue_unreadable' });
      continue;
    }
    const times = [];
    const marked = comments.find((comment) => String(comment?.body ?? '').includes(IN_FLIGHT_MARKER));
    if (marked) times.push(time(marked.updated_at ?? marked.created_at));
    for (const data of Object.values(evidence)) times.push(time(data.at));
    if (record.branch) {
      const branch = apiJson(projectRoot, run, `repos/${repo}/branches/${encodeURIComponent(record.branch)}`);
      times.push(time(branch?.commit?.commit?.committer?.date));
    }
    const last = Math.max(...times.filter((value) => value !== null), -Infinity);
    const row = {
      issue: record.issue,
      branch: record.branch,
      lastActivityAt: Number.isFinite(last) ? new Date(last).toISOString() : null,
      idleHours: Number.isFinite(last) ? Math.round(((at - last) / 3_600_000) * 10) / 10 : null,
      evidence: Object.keys(evidence).sort(),
    };
    const quiet = !Number.isFinite(last) || at - last > idleHours * 3_600_000;
    if (quiet && holder !== record.issue) result.stalled.push({ ...row, resume: `/sdlc-run execute #${record.issue}` });
    else result.active.push({ ...row, reason: holder === record.issue ? 'holds_merge_lock' : 'recent_activity' });
  }
  return result;
}

export function runCli(argv, { stdout = process.stdout, stderr = process.stderr, run = defaultRun, now = Date.now } = {}) {
  let values;
  try {
    ({ values } = parseArgs({ args: argv, options: { project: { type: 'string', default: '.' }, 'idle-hours': { type: 'string', default: '6' } }, strict: true }));
  } catch { values = null; }
  const idleHours = Number(values?.['idle-hours']);
  if (!values || !Number.isFinite(idleHours) || idleHours <= 0) {
    stderr.write('Usage: node scripts/sdlc-stalled.mjs [--project <dir>] [--idle-hours N]\n');
    return 2;
  }
  const result = stalledDeliveries(resolve(values.project), { idleHours, run, now });
  stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  return result.ok ? 0 : 1;
}

if (isCliEntry(import.meta.url)) process.exitCode = runCli(process.argv.slice(2));
