// Scenario implementations for specs/743-use-only-githubs-rest-api-so-nmg-sdlc-works-in-cloud-threads/feature.gherkin:
// a gh command the cloud session refuses for GraphQL is answered from GitHub's REST API in the porcelain's shape,
// and every other result is returned as is.
import { describe, expect, it } from '@jest/globals';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { graphqlRefused, simpleJq, withRestFallback } from '../../src/gh-rest.mjs';

const SCRIPTS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REFUSED = { status: 1, stdout: '', stderr: 'HTTP 403: GitHub GraphQL is not available from Claude Code sessions. Use the REST API.\n' };
const BASE = 'repos/acme/app';

/** A fake spawnSync-style runner: porcelain is refused (unless `porcelain` answers it), REST answers from `routes`. */
function fakeGitHub(routes = {}, { porcelain = null } = {}) {
  const calls = [];
  const run = (command, args = [], options = {}) => {
    calls.push({ command, args, options });
    if (command === 'git' && args[0] === 'remote') return { status: 0, stdout: 'https://github.com/acme/app.git\n', stderr: '' };
    if (command === 'git' && args[0] === 'branch') return { status: 0, stdout: 'feature\n', stderr: '' };
    if (command !== 'gh') return { status: 1, stdout: '', stderr: 'unexpected command' };
    if (args[0] !== 'api' || args[1] === 'graphql') return porcelain ? porcelain(args) : REFUSED;
    const method = args[args.indexOf('--method') + 1];
    const route = args.find((arg, index) => index > 0 && args[index - 1] !== '--method' && args[index - 1] !== '-H'
      && !arg.startsWith('-') && arg !== 'api');
    const key = `${method} ${route.replace(/[?&]per_page=\d+&page=\d+$/, '')}`;
    if (!(key in routes)) return { status: 1, stdout: '', stderr: `HTTP 404: ${key}` };
    const value = typeof routes[key] === 'function' ? routes[key](options.input ? JSON.parse(options.input) : undefined) : routes[key];
    return { status: 0, stdout: value === null ? '' : JSON.stringify(value), stderr: '' };
  };
  return { run: withRestFallback(run), calls };
}

const restCalls = (calls) => calls.filter((call) => call.command === 'gh' && call.args[0] === 'api' && call.args[1] !== 'graphql');

const pull = { number: 7, title: 'Add thing', html_url: 'https://github.com/acme/app/pull/7', body: 'Closes #3', state: 'open', draft: false,
  head: { ref: 'feature', sha: 'a'.repeat(40) }, base: { ref: 'main' }, merged_at: null, mergeable: true, mergeable_state: 'clean' };

describe('@SCN001 A working command is returned as is', () => {
  it('returns the porcelain result and makes no REST call', () => {
    const { run, calls } = fakeGitHub({}, { porcelain: () => ({ status: 0, stdout: 'main\n', stderr: '' }) });
    expect(run('gh', ['repo', 'view', '--json', 'defaultBranchRef', '--jq', '.defaultBranchRef.name'])).toEqual({ status: 0, stdout: 'main\n', stderr: '' });
    expect(restCalls(calls)).toHaveLength(0);
  });
});

describe('@SCN002 Refused porcelain is answered from REST', () => {
  it('recognises the refusal', () => {
    expect(graphqlRefused(REFUSED)).toBe(true);
    expect(graphqlRefused({ status: 1, stderr: 'HTTP 502' })).toBe(false);
  });

  it('answers repo view with a --jq path', () => {
    const { run } = fakeGitHub({ [`GET ${BASE}`]: { name: 'app', full_name: 'acme/app', owner: { login: 'acme' }, default_branch: 'main' } });
    expect(run('gh', ['repo', 'view', '--json', 'defaultBranchRef', '--jq', '.defaultBranchRef.name']).stdout).toBe('main\n');
    expect(JSON.parse(run('gh', ['repo', 'view', '--json', 'nameWithOwner']).stdout)).toEqual({ nameWithOwner: 'acme/app' });
  });

  it('answers issue view with the requested fields, including the pull requests that closed it', () => {
    const { run } = fakeGitHub({
      [`GET ${BASE}/issues/3`]: { number: 3, title: 'Thing', body: 'b', state: 'closed', html_url: 'https://github.com/acme/app/issues/3', labels: [{ name: 'bug' }] },
      [`GET ${BASE}/issues/3/timeline`]: [
        { event: 'cross-referenced', source: { issue: { number: 7, body: 'Closes #3', html_url: pull.html_url, pull_request: {}, repository: { full_name: 'acme/app' } } } },
        { event: 'cross-referenced', source: { issue: { number: 8, body: 'Mentions #3', html_url: 'x', pull_request: {}, repository: { full_name: 'acme/app' } } } },
      ],
    });
    const viewed = JSON.parse(run('gh', ['issue', 'view', '3', '--json', 'number,state,labels,closedByPullRequestsReferences']).stdout);
    expect(viewed).toEqual({ number: 3, state: 'CLOSED', labels: [{ name: 'bug' }],
      closedByPullRequestsReferences: [{ number: 7, repository: { owner: { login: 'acme' }, name: 'app' }, url: pull.html_url }] });
  });

  it('answers pr view for the current branch', () => {
    const { run } = fakeGitHub({ [`GET ${BASE}/pulls?state=open&head=acme%3Afeature`]: [pull], [`GET ${BASE}/pulls/7`]: pull });
    const viewed = JSON.parse(run('gh', ['pr', 'view', '--json', 'number,state,headRefOid,mergeStateStatus,closingIssuesReferences']).stdout);
    expect(viewed).toMatchObject({ number: 7, state: 'OPEN', headRefOid: pull.head.sha, mergeStateStatus: 'CLEAN' });
    expect(viewed.closingIssuesReferences.map((ref) => ref.number)).toEqual([3]);
  });

  it('applies the --jq forms scripts use', () => {
    expect(simpleJq([{ name: 'a' }, { name: 'b' }], '.[].name')).toBe('a\nb\n');
    expect(simpleJq({ items: [{ id: 1 }] }, '.items[].id')).toBe('1\n');
    expect(simpleJq([], '.[].name')).toBe('');
  });
});

describe('@SCN003 Checks keep their exit codes', () => {
  const routes = {
    [`GET ${BASE}/pulls/7`]: pull,
    [`GET ${BASE}/commits/${pull.head.sha}/check-runs`]: { check_runs: [
      { name: 'test', status: 'completed', conclusion: 'success', details_url: 'u1' },
      { name: 'lint', status: 'in_progress', conclusion: null, details_url: 'u2' },
    ] },
    [`GET ${BASE}/commits/${pull.head.sha}/status`]: { statuses: [{ context: 'deploy', state: 'failure', target_url: 'u3' }] },
    [`GET ${BASE}/branches/main/protection/required_status_checks`]: { contexts: ['test', 'lint'] },
    [`GET ${BASE}/rules/branches/main`]: [],
  };

  it('reports every check with its bucket and fails on a failing one', () => {
    const { run } = fakeGitHub(routes);
    const result = run('gh', ['pr', 'checks', '7', '--json', 'name,bucket']);
    expect(result.status).toBe(1);
    expect(JSON.parse(result.stdout)).toEqual([{ name: 'test', bucket: 'pass' }, { name: 'lint', bucket: 'pending' }, { name: 'deploy', bucket: 'fail' }]);
  });

  it('keeps only required contexts with --required, and reports pending as 8', () => {
    const { run } = fakeGitHub(routes);
    const result = run('gh', ['pr', 'checks', '7', '--required', '--json', 'name,state']);
    expect(result.status).toBe(8);
    expect(JSON.parse(result.stdout)).toEqual([{ name: 'test', state: 'SUCCESS' }, { name: 'lint', state: 'IN_PROGRESS' }]);
  });

  it('says so when no checks are reported', () => {
    const { run } = fakeGitHub({ ...routes, [`GET ${BASE}/commits/${pull.head.sha}/check-runs`]: { check_runs: [] }, [`GET ${BASE}/commits/${pull.head.sha}/status`]: { statuses: [] } });
    const result = run('gh', ['pr', 'checks', '7', '--json', 'name']);
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/no checks reported on the 'feature' branch/);
  });
});

describe('@SCN004 Pull request writes use REST and the session routes', () => {
  it('creates from stdin, marks ready and merges at the head commit', () => {
    const seen = {};
    const { run } = fakeGitHub({
      [`POST ${BASE}/pulls`]: (body) => { seen.create = body; return { html_url: pull.html_url }; },
      [`POST ${BASE}/pulls/7/ccr/ready_for_review`]: () => { seen.ready = true; return null; },
      [`PUT ${BASE}/pulls/7/merge`]: (body) => { seen.merge = body; return { merged: true }; },
    });
    const created = run('gh', ['pr', 'create', '--draft', '--base', 'main', '--head', 'feature', '--title', 'T', '--body-file', '-'], { input: 'Body text' });
    expect(created).toEqual({ status: 0, stdout: `${pull.html_url}\n`, stderr: '' });
    expect(seen.create).toEqual({ base: 'main', head: 'feature', title: 'T', body: 'Body text', draft: true });
    expect(run('gh', ['pr', 'ready', '7']).status).toBe(0);
    expect(seen.ready).toBe(true);
    expect(run('gh', ['pr', 'merge', '7', '--squash', '--match-head-commit', pull.head.sha]).status).toBe(0);
    expect(seen.merge).toEqual({ merge_method: 'squash', sha: pull.head.sha });
  });
});

describe('@SCN005 The review-thread query is answered from REST', () => {
  it('returns reviews and threads in the GraphQL shape', () => {
    const { run } = fakeGitHub({
      [`GET ${BASE}/pulls/7/reviews`]: [{ node_id: 'R1', state: 'APPROVED', submitted_at: '2026-12-08T00:00:00Z', user: { login: 'rich', type: 'User' } }],
      [`GET ${BASE}/pulls/7/ccr/review_threads`]: [{ id: 'T1', isResolved: false, isOutdated: false,
        comments: [{ body: 'nit', path: 'a.js', line: 3, html_url: 'c', user: { login: 'bot', type: 'Bot' } }] }],
    });
    const result = run('gh', ['api', 'graphql', '-F', 'owner=acme', '-F', 'name=app', '-F', 'number=7', '-f', 'query=query { reviews(first: 100) { nodes { id } } reviewThreads(first: 100) { nodes { id } } }']);
    const pr = JSON.parse(result.stdout).data.repository.pullRequest;
    expect(pr.reviews.nodes).toEqual([{ id: 'R1', state: 'APPROVED', submittedAt: '2026-12-08T00:00:00Z', author: { login: 'rich', __typename: 'User' } }]);
    expect(pr.reviewThreads.nodes[0]).toMatchObject({ id: 'T1', isResolved: false,
      comments: { nodes: [{ body: 'nit', path: 'a.js', line: 3, url: 'c', author: { login: 'bot', __typename: 'Bot' } }] } });
  });
});

describe('@SCN006 Other failures are untouched', () => {
  it('returns a non-GraphQL failure as is', () => {
    const failure = { status: 1, stdout: '', stderr: 'HTTP 502' };
    const { run, calls } = fakeGitHub({}, { porcelain: () => failure });
    expect(run('gh', ['issue', 'view', '3', '--json', 'state'])).toBe(failure);
    expect(restCalls(calls)).toHaveLength(0);
  });

  it('returns the refusal for an untranslated GraphQL query', () => {
    const { run } = fakeGitHub({});
    expect(run('gh', ['api', 'graphql', '-f', 'query=mutation { updateProjectV2ItemFieldValue }'])).toBe(REFUSED);
  });
});

describe('@SCN007 Every script that runs gh defaults to the REST-aware runner', () => {
  const runners = /^(?:async\s+)?function (?:defaultRun|run)\(/m;
  const scripts = fs.readdirSync(SCRIPTS).filter((name) => name.endsWith('.mjs'))
    .filter((name) => !name.startsWith('exercise-') && /['"]gh['"]/.test(fs.readFileSync(path.join(SCRIPTS, name), 'utf8')));

  it.each(scripts)('%s', (name) => {
    const source = fs.readFileSync(path.join(SCRIPTS, name), 'utf8');
    expect(source).not.toMatch(runners);
    if (/\b(?:defaultRun|spawnRun)\b/.test(source)) expect(source).toMatch(/= withRestFallback\(/);
  });
});
