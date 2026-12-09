#!/usr/bin/env node

/**
 * The headless smoke (#823 AC5): delivers one fixture issue through `node scripts/sdlc-execute.mjs #N`, with no hooks
 * module and no host session, in a disposable clone of a smoke repository, and checks the result.
 *
 *   node scripts/smoke-headless.mjs --repository OWNER/NAME [--issue N] [--keep]
 *
 * Without `--issue` it files a new small fixture issue (labelled `small`, so the spec is one file written on the
 * implementation branch). It passes when the controller exits 0, the pull request is merged, the issue is closed, and
 * the run record and the time ledger record the delivery.
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { isCliEntry } from './plugin-controller-path.mjs';

const pluginRoot = resolve(import.meta.dirname, '..');
const run = (command, args, options = {}) => spawnSync(command, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, ...options });
const ok = (result) => result && !result.error && result.status === 0;
const json = (result) => { try { return JSON.parse(result.stdout); } catch { return null; } };

export function fixtureIssue(stamp) {
  const name = `smoke_${stamp}`;
  return {
    title: `Add the ${name} greeting helper`,
    body: [
      `Add a public library function \`greeting_${name}(name: str) -> str\` that returns the greeting for \`name\` followed by \` [${stamp}]\`.`,
      '',
      '## Acceptance Criteria',
      '',
      '### AC1: Suffixed greeting',
      '',
      '**Given** the name "Ada"',
      `**When** \`greeting_${name}("Ada")\` is called`,
      `**Then** it returns the same text as \`greet("Ada")\` followed by \` [${stamp}]\``,
      '',
      'This is an automated nmg-sdlc headless smoke fixture.',
    ].join('\n'),
  };
}

export function runSmoke({ repository, issue = null, keep = false, env = process.env, log = (line) => process.stderr.write(`${line}\n`) }) {
  const fail = (reason, extra = {}) => ({ ok: false, reason, repository, issue, ...extra });
  const dir = mkdtempSync(join(tmpdir(), 'nmg-sdlc-smoke-'));
  try {
    if (!ok(run('gh', ['repo', 'clone', repository, dir, '--', '--quiet']))) {
      if (!ok(run('git', ['clone', '--quiet', `https://github.com/${repository}.git`, dir]))) return fail('clone_failed');
    }
    if (!issue) {
      run('gh', ['api', '-X', 'POST', `repos/${repository}/labels`, '-f', 'name=small', '-f', 'color=c2e0c6'], { cwd: dir });
      const fixture = fixtureIssue(Date.now().toString(36));
      const created = json(run('gh', ['api', '-X', 'POST', `repos/${repository}/issues`, '-f', `title=${fixture.title}`, '-f', `body=${fixture.body}`, '-f', 'labels[]=small'], { cwd: dir }));
      if (!created?.number) return fail('issue_create_failed');
      issue = created.number;
      log(`smoke: filed #${issue} in ${repository}`);
    }
    const started = Date.now();
    const controller = run(process.execPath, [join(pluginRoot, 'scripts', 'sdlc-execute.mjs'), `#${issue}`], { cwd: dir, env, stdio: ['ignore', 'inherit', 'inherit'], timeout: 3 * 60 * 60 * 1000 });
    const minutes = Math.round((Date.now() - started) / 6000) / 10;
    if (controller.status !== 0) return fail('controller_stopped', { minutes });
    const data = json(run('gh', ['api', `repos/${repository}/issues/${issue}`], { cwd: dir }));
    if (data?.state !== 'closed') return fail('issue_not_closed', { minutes });
    const common = resolve(dir, String(run('git', ['rev-parse', '--git-common-dir'], { cwd: dir }).stdout).trim());
    let record;
    let ledger;
    try { record = JSON.parse(readFileSync(join(common, 'nmg-sdlc', 'runs', `${issue}.json`), 'utf8')); } catch { return fail('run_record_missing', { minutes }); }
    try { ledger = JSON.parse(readFileSync(join(common, 'nmg-sdlc', 'ledger', `${issue}.json`), 'utf8')); } catch { return fail('ledger_missing', { minutes }); }
    const pr = json(run('gh', ['api', `repos/${repository}/pulls/${record.merged}`], { cwd: dir }));
    if (!pr?.merged) return fail('pull_request_not_merged', { minutes, pr: record.merged });
    const delivery = ledger.deliveries.at(-1);
    return { ok: true, repository, issue, pr: pr.html_url, minutes, pluginVersion: record.pluginVersion, snapshot: record.snapshot ?? null,
      reviewRounds: record.reviewRounds ?? [], repairs: record.repairs ?? 0, runs: delivery?.runs?.length ?? 0 };
  } finally {
    if (!keep) rmSync(dir, { recursive: true, force: true });
  }
}

if (isCliEntry(import.meta.url)) {
  const { values } = parseArgs({ options: { repository: { type: 'string' }, issue: { type: 'string' }, keep: { type: 'boolean', default: false } } });
  if (!/^[\w.-]+\/[\w.-]+$/.test(values.repository ?? '')) {
    process.stderr.write('Usage: smoke-headless.mjs --repository OWNER/NAME [--issue N] [--keep]\n');
    process.exitCode = 2;
  } else {
    const result = runSmoke({ repository: values.repository, issue: values.issue ? Number(values.issue) : null, keep: values.keep });
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    process.exitCode = result.ok ? 0 : 1;
  }
}
