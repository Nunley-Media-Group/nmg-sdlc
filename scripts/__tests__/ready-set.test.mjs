// Scenario implementations for specs/742-list-the-issues-ready-to-spec-or-execute-with-a-projects-orchestration-playbook/feature.gherkin:
// the ready set sorts open issues into ready to spec, ready to execute and blocked, reports overlaps between ready
// issues, fails closed when GitHub cannot be read, and the orchestration playbook documents its use.
import { afterEach, describe, expect, it } from '@jest/globals';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { computeReadySet, readySetClient, runCli } from '../sdlc-ready-set.mjs';

const REPO = 'acme/app';
const roots = [];

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

const ok = (value) => ({ status: 0, stdout: JSON.stringify(value), stderr: '' });
const fail = { status: 1, stdout: '', stderr: 'HTTP 502' };
const issueRow = (number, { title = `Issue ${number}`, labels = [], pr = false, state = 'open' } = {}) => ({
  id: 1000 + number,
  number,
  title,
  state,
  labels: labels.map((name) => ({ name })),
  repository_url: `https://api.github.com/repos/${REPO}`,
  html_url: `https://github.com/${REPO}/${pr ? 'pull' : 'issues'}/${number}`,
  ...(pr ? { pull_request: {} } : {}),
});

// A project checkout whose `specs/` holds a spec directory for each listed issue, with the given declared files.
function project(specs = {}) {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'nmg-742-')));
  roots.push(root);
  for (const [number, files] of Object.entries(specs)) {
    const dir = path.join(root, 'specs', `${number}-issue-${number}`);
    fs.mkdirSync(dir, { recursive: true });
    const tasks = files.map((file, index) => `### T00${index + 1}: Task\n\n**File(s)**: \`${file}\`\n`).join('\n');
    fs.writeFileSync(path.join(dir, 'tasks.md'), `# Tasks\n\n${tasks}`);
  }
  return root;
}

// A fake `run` answering the origin remote, the open-issues pages and each issue's blocked-by relation.
function github({ issues, blockers = {}, failPages = false, failBlockedBy = null, remote = `https://github.com/${REPO}.git` }) {
  const rows = new Map(issues.map((row) => [row.number, row]));
  return (command, args) => {
    if (command === 'git' && args.join(' ') === 'remote get-url origin') return { status: 0, stdout: `${remote}\n`, stderr: '' };
    if (command !== 'gh' || args[0] !== 'api') return fail;
    const endpoint = args.find((arg) => arg.startsWith('repos/'));
    if (endpoint === `repos/${REPO}/issues`) return failPages ? fail : ok(issues);
    const blocked = /^repos\/acme\/app\/issues\/(\d+)\/dependencies\/blocked_by$/.exec(endpoint);
    if (blocked) {
      const number = Number(blocked[1]);
      if (number === failBlockedBy) return fail;
      return ok([(blockers[number] ?? []).map((blocker) => issueRow(blocker.number, { state: blocker.state }))]);
    }
    const single = /^repos\/acme\/app\/issues\/(\d+)$/.exec(endpoint);
    if (single) return rows.has(Number(single[1])) ? ok(rows.get(Number(single[1]))) : ok(issueRow(Number(single[1])));
    return fail;
  };
}

function readySet(root, options) {
  const run = github(options);
  return computeReadySet(root, { client: readySetClient(root, run) });
}

function cli(root, options) {
  let out = '';
  const code = runCli(['--project', root], { stdout: { write: (text) => { out += text; } }, stderr: { write: () => {} }, run: github(options) });
  return { code, json: JSON.parse(out) };
}

describe('@SCN001 Open issues are sorted into ready to spec and ready to execute', () => {
  it('lists the unspecced issue for spec, the specced issue for execute, and skips pull requests', () => {
    const root = project({ 10: ['src/a.mjs'] });
    const set = readySet(root, { issues: [issueRow(10, { labels: ['spec-created'] }), issueRow(12), issueRow(14, { pr: true })] });
    expect(set.ok).toBe(true);
    expect(set.repository).toBe(REPO);
    expect(set.ready.spec).toEqual([{ number: 12, title: 'Issue 12', blockedBy: [] }]);
    expect(set.ready.execute).toEqual([{ number: 10, title: 'Issue 10', blockedBy: [], specDir: 'specs/10-issue-10', overlaps: [] }]);
    expect(JSON.stringify(set)).not.toContain('"number":14');
  });
});

describe('@SCN002 A spec-created issue that cannot run yet is blocked', () => {
  it.each([
    ['issue 13 is blocked by open issue 10', { 13: [] }, { 13: [{ number: 10, state: 'open' }] }, 'dependency_blocked', [10]],
    ['the checkout has no spec directory for 13', {}, {}, 'spec_missing', []],
  ])('%s', (_condition, specs, blockers, reasonCode, blockedBy) => {
    const root = project(specs);
    const set = readySet(root, { issues: [issueRow(13, { labels: ['spec-created'] })], blockers });
    expect(set.blocked).toEqual([{ number: 13, title: 'Issue 13', blockedBy, reasonCode }]);
    expect(set.ready.execute).toEqual([]);
  });

  it('a closed blocker does not block', () => {
    const root = project({ 13: [] });
    const set = readySet(root, { issues: [issueRow(13, { labels: ['spec-created'] })], blockers: { 13: [{ number: 10, state: 'closed' }] } });
    expect(set.blocked).toEqual([]);
    expect(set.ready.execute.map((row) => row.number)).toEqual([13]);
  });
});

describe('@SCN003 Ready issues that declare the same file overlap', () => {
  it('lists each overlap on both rows', () => {
    const root = project({ 10: ['src/shared.mjs', 'src/a.mjs'], 11: ['src/shared.mjs'] });
    const set = readySet(root, { issues: [10, 11].map((number) => issueRow(number, { labels: ['spec-created'] })) });
    const byNumber = Object.fromEntries(set.ready.execute.map((row) => [row.number, row]));
    expect(byNumber[10].overlaps).toEqual([{ issue: 11, files: ['src/shared.mjs'] }]);
    expect(byNumber[11].overlaps).toEqual([{ issue: 10, files: ['src/shared.mjs'] }]);
  });
});

describe('@SCN004 An unreadable GitHub answer fails closed', () => {
  it.each([
    ['the open-issues page request fails', { failPages: true }],
    ['the blocked-by request for an issue fails', { failBlockedBy: 12 }],
    ['origin is not a GitHub remote', { remote: 'https://gitlab.com/acme/app.git' }],
  ])('%s', (_failure, options) => {
    const root = project();
    const { code, json } = cli(root, { issues: [issueRow(12)], ...options });
    expect(code).toBe(1);
    expect(json).toMatchObject({ ok: false, reasonCode: 'ready_set_unavailable' });
  });
});

describe('@SCN005 The orchestration playbook covers threads, handoffs, ordering and the person\'s decisions', () => {
  const playbook = fs.readFileSync(fileURLToPath(new URL('../../references/projects-orchestration.md', import.meta.url)), 'utf8');

  it('names the ready-set command and each topic', () => {
    expect(playbook).toContain('scripts/sdlc-ready-set.mjs --project .');
    expect(playbook).toMatch(/## One thread per issue per phase/);
    expect(playbook).toMatch(/Hands back/);
    expect(playbook).toMatch(/## Ordering/);
    expect(playbook).toMatch(/\*\*Blockers\.\*\*/);
    expect(playbook).toMatch(/\*\*Overlaps\.\*\*/);
    expect(playbook).toMatch(/## Decisions only the person makes/);
  });
});
