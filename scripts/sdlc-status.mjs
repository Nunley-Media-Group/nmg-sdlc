#!/usr/bin/env node

/**
 * Read-only delivery status (#816 AC5, #803).
 *
 *   sdlc-status.mjs --project <root> [--json]
 *   sdlc-status.mjs --project <root> --times [--last N] [--json]
 *   sdlc-status.mjs --project <root> --baseline N --started ISO --ended ISO [--note TEXT]
 *
 * The default report lists each delivery's run record (stage, last result, pull request, plugin version), the merge
 * lock holder, and the next command to run. `--times` reports where delivery time goes from the time ledger.
 * `--baseline` records one plain-loop delivery to compare against (the only write this script makes).
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { isCliEntry } from './plugin-controller-path.mjs';
import { processAlive, sharedStateDir } from './sdlc-shared-state.mjs';
import { readLedgers, recordBaseline, timesReport } from '../src/sdlc-ledger.mjs';
import { currentHolder } from '../src/sdlc-merge-lock.mjs';

export function parseIssueBranch(branch) {
  if (typeof branch !== 'string') return null;
  const match = branch.match(/^(\d+)-(.+)$/)
    ?? branch.match(/^(?:feature\/|issue\/)(\d+)[-/](.+)$/)
    ?? branch.match(/^issue-(\d+)(?:-(.+))?$/);
  if (!match) return null;
  const issueNumber = Number(match[1]);
  if (!Number.isInteger(issueNumber) || issueNumber <= 0) return null;
  return { issueNumber, slug: match[2] ?? null };
}

function readJson(path) { try { return JSON.parse(readFileSync(path, 'utf8')); } catch { return null; } }

/** Every run record of this repository, with whether its controller is alive. */
export function listRuns(root) {
  let dir;
  try { dir = join(sharedStateDir(root), 'runs'); } catch { return []; }
  let names = [];
  try { names = readdirSync(dir).filter((name) => /^\d+\.json$/.test(name)); } catch { return []; }
  const runLock = (issue) => { try { return currentHolder(root, `run-${issue}`); } catch { return null; } };
  return names.map((name) => readJson(join(dir, name))).filter((record) => Number.isSafeInteger(record?.issue))
    .map((record) => {
      const holder = runLock(record.issue);
      return { issue: record.issue, stage: record.merged ? 'merged' : record.stage ?? 'start', branch: record.branch ?? null,
        worktree: record.worktree ?? null, pr: record.pr ?? record.merged ?? null, pluginVersion: record.pluginVersion ?? null,
        running: Boolean(holder && processAlive(holder.pid)), stop: record.stop ?? null, reviewRounds: record.reviewRounds ?? [],
        repairs: record.repairs ?? 0, updatedAt: record.updatedAt ?? null };
    }).sort((a, b) => a.issue - b.issue);
}

export function collectStatus(root) {
  const runs = listRuns(root);
  let mergeLock = null;
  try { mergeLock = currentHolder(root, 'merge'); } catch { /* none */ }
  const stopped = runs.filter((run) => run.stage !== 'merged' && !run.running);
  const next = stopped[0];
  return {
    schemaVersion: 2, runs, mergeLock: mergeLock ? { issue: mergeLock.issue ?? null, pid: mergeLock.pid, since: mergeLock.acquiredAt } : null,
    nextAction: next ? { command: ['spec_missing', 'spec_not_approved'].includes(next.stop?.reasonCode) ? `/sdlc-write-spec #${next.issue}` : `/sdlc-execute #${next.issue}`, reason: next.stop ? `${next.stop.reasonCode}: ${next.stop.summary}` : `stopped at ${next.stage}`, manualRepairRequired: false } : null,
  };
}

export function renderText(status) {
  const lines = [];
  if (!status.runs.length) lines.push('No deliveries recorded.');
  for (const run of status.runs) {
    const state = run.stage === 'merged' ? `merged (PR #${run.pr})` : run.running ? `running: ${run.stage}` : `stopped at ${run.stage}`;
    lines.push(`#${run.issue} ${state}${run.pluginVersion ? ` on ${run.pluginVersion}` : ''}${run.repairs ? `, ${run.repairs} repair(s)` : ''}`);
    if (run.stop && run.stage !== 'merged' && !run.running) lines.push(`  ${run.stop.reasonCode}: ${run.stop.summary}`, `  resume: ${run.stop.resume}`);
  }
  if (status.mergeLock) lines.push(`Merge lock: #${status.mergeLock.issue} (pid ${status.mergeLock.pid}) since ${status.mergeLock.since}`);
  if (status.nextAction) lines.push(`Next: ${status.nextAction.command}`);
  return `${lines.join('\n')}\n`;
}

const USAGE = 'Usage: sdlc-status.mjs --project <root> [--json] | --times [--last N] | --baseline N --started ISO --ended ISO [--note TEXT]';

export function runCli(argv, { stdout = process.stdout, stderr = process.stderr } = {}) {
  let values;
  try {
    ({ values } = parseArgs({ args: argv, strict: true, options: {
      project: { type: 'string' }, json: { type: 'boolean', default: false }, times: { type: 'boolean', default: false },
      last: { type: 'string' }, baseline: { type: 'string' }, started: { type: 'string' }, ended: { type: 'string' }, note: { type: 'string' },
    } }));
  } catch { stderr.write(`${USAGE}\n`); return 2; }
  const root = values.project ?? process.cwd();
  if (values.baseline !== undefined) {
    const issue = Number(values.baseline);
    if (!Number.isSafeInteger(issue) || issue <= 0 || Number.isNaN(Date.parse(values.started ?? '')) || Number.isNaN(Date.parse(values.ended ?? ''))) {
      stderr.write(`${USAGE}\n`);
      return 2;
    }
    recordBaseline(root, issue, { startedAt: new Date(values.started).toISOString(), endedAt: new Date(values.ended).toISOString(), note: values.note ?? null });
    stdout.write(`Recorded a baseline delivery for #${issue}.\n`);
    return 0;
  }
  if (values.times) {
    const last = values.last === undefined ? null : Number(values.last);
    if (last !== null && (!Number.isSafeInteger(last) || last <= 0)) { stderr.write(`${USAGE}\n`); return 2; }
    const report = timesReport(readLedgers(root), { last });
    stdout.write(values.json ? `${JSON.stringify(report.summary, null, 2)}\n` : `${report.lines.join('\n')}\n`);
    return 0;
  }
  const status = collectStatus(root);
  stdout.write(values.json ? `${JSON.stringify(status, null, 2)}\n` : renderText(status));
  return 0;
}

if (isCliEntry(import.meta.url)) process.exitCode = runCli(process.argv.slice(2));
