// REST fallback for the `gh` porcelain nmg-sdlc runs (#743).
//
// Claude Code cloud sessions, including Projects threads, refuse GitHub GraphQL: `gh repo view`, `gh issue view`,
// `gh pr checks`, `gh pr list` and similar commands fail there with HTTP 403. `withRestFallback(run)` wraps a
// spawnSync-style `run(command, args, options)`: every command runs as written first, so a local session behaves
// exactly as before, and only a `gh` command refused for GraphQL is answered again from GitHub's REST API, in the
// shape the porcelain prints (the `--json` fields it was asked for, `--jq` paths, `gh pr checks` exit codes).
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { parseGitHubRemote } from './host-events.mjs';

const GRAPHQL_REFUSED = /GraphQL is not available|graphql[^\n]*(?:403|forbidden|not available)/i;
const PAGE = 100;
const MAX_PAGES = 30;

function spawnRun(command, args, options = {}) {
  return spawnSync(command, args, { encoding: 'utf8', ...options });
}

/** Whether a `gh` result is the cloud session's GraphQL refusal. */
export function graphqlRefused(result) {
  return result?.status !== 0 && GRAPHQL_REFUSED.test(`${result?.stderr ?? ''}\n${result?.stdout ?? ''}`);
}

const done = (value, status = 0, stderr = '') => ({ status, stdout: typeof value === 'string' ? value : `${JSON.stringify(value)}\n`, stderr });
const failed = (message, status = 1) => ({ status, stdout: '', stderr: `${message}\n` });

class RestError extends Error {}

function optionValue(args, ...names) {
  for (let index = 0; index < args.length; index += 1) {
    for (const name of names) {
      if (args[index] === name) return args[index + 1];
      if (args[index].startsWith(`${name}=`)) return args[index].slice(name.length + 1);
    }
  }
  return undefined;
}
const hasFlag = (args, name) => args.includes(name);
function positionals(args, valued) {
  const out = [];
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg.startsWith('-')) {
      if (valued.includes(arg)) index += 1;
      continue;
    }
    out.push(arg);
  }
  return out;
}
const VALUED = ['--json', '--jq', '-q', '--repo', '-R', '--state', '--label', '--limit', '-L', '--head', '--base', '--title',
  '--body', '--body-file', '--add-label', '--reason', '--description', '--color', '--match-head-commit', '-t', '-b', '-B', '-H'];

/** A REST client over `run`: `get`, `getPages`, `send`. */
function restClient(run, options) {
  const call = (method, path, body) => {
    const args = ['api', '--method', method, '-H', 'Accept: application/vnd.github+json', path];
    if (body !== undefined) args.push('--input', '-');
    const result = run('gh', args, { ...options, ...(body !== undefined ? { input: JSON.stringify(body) } : {}) });
    if (result?.status !== 0) throw new RestError(String(result?.stderr || result?.stdout || `${method} ${path} failed`).trim());
    const text = String(result.stdout ?? '').trim();
    if (!text) return null;
    try { return JSON.parse(text); } catch { throw new RestError(`${method} ${path} returned invalid JSON`); }
  };
  return {
    get: (path) => call('GET', path),
    send: (method, path, body) => call(method, path, body),
    getPages(path) {
      const rows = [];
      const join = path.includes('?') ? '&' : '?';
      for (let page = 1; page <= MAX_PAGES; page += 1) {
        const value = call('GET', `${path}${join}per_page=${PAGE}&page=${page}`);
        const items = Array.isArray(value) ? value : Array.isArray(value?.check_runs) ? value.check_runs : null;
        if (!items) throw new RestError(`${path} did not return a list`);
        rows.push(...items);
        if (items.length < PAGE) return rows;
      }
      return rows;
    },
  };
}

function repository(run, options, args) {
  const named = optionValue(args, '--repo', '-R');
  const fromName = named ? /^(?:https:\/\/github\.com\/)?([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/.exec(named) : null;
  if (fromName) return { owner: fromName[1], repo: fromName[2] };
  const remote = run('git', ['remote', 'get-url', 'origin'], options);
  const parsed = remote?.status === 0 ? parseGitHubRemote(String(remote.stdout ?? '')) : null;
  if (!parsed) throw new RestError('the origin remote does not name a GitHub repository');
  return parsed;
}

// --- Shapes ------------------------------------------------------------------------------------------------------

const CLOSING = /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s*:?\s+(?:([\w.-]+)\/([\w.-]+))?#(\d+)\b/gi;
function closingReferences(body, owner, repo) {
  const refs = new Map();
  for (const match of String(body ?? '').matchAll(CLOSING)) {
    const sameRepo = !match[1] || (match[1].toLowerCase() === owner.toLowerCase() && match[2].toLowerCase() === repo.toLowerCase());
    if (!sameRepo) continue;
    const number = Number(match[3]);
    refs.set(number, { number, repository: { owner: { login: owner }, name: repo }, url: `https://github.com/${owner}/${repo}/issues/${number}` });
  }
  return [...refs.values()];
}

const MERGE_STATES = { clean: 'CLEAN', dirty: 'DIRTY', unstable: 'UNSTABLE', blocked: 'BLOCKED', behind: 'BEHIND', draft: 'DRAFT', has_hooks: 'HAS_HOOKS' };

function pullShape(client, { owner, repo }, raw, fields) {
  const state = raw.merged_at ? 'MERGED' : String(raw.state ?? '').toUpperCase();
  const shape = {
    number: raw.number,
    title: raw.title,
    url: raw.html_url,
    body: raw.body ?? '',
    state,
    isDraft: raw.draft === true,
    headRefName: raw.head?.ref,
    headRefOid: raw.head?.sha,
    baseRefName: raw.base?.ref,
    mergedAt: raw.merged_at ?? null,
    mergeCommit: raw.merged_at && raw.merge_commit_sha ? { oid: raw.merge_commit_sha } : null,
    mergeStateStatus: MERGE_STATES[raw.mergeable_state] ?? 'UNKNOWN',
    mergeable: raw.mergeable === true ? 'MERGEABLE' : raw.mergeable === false ? 'CONFLICTING' : 'UNKNOWN',
  };
  if (fields.includes('closingIssuesReferences')) shape.closingIssuesReferences = closingReferences(raw.body, owner, repo);
  if (fields.includes('files')) {
    shape.files = client.getPages(`repos/${owner}/${repo}/pulls/${raw.number}/files`).map((file) => ({ path: file.filename, additions: file.additions, deletions: file.deletions }));
  }
  return shape;
}

function issueShape(client, { owner, repo }, raw, fields) {
  const shape = {
    number: raw.number,
    title: raw.title,
    body: raw.body ?? '',
    url: raw.html_url,
    state: String(raw.state ?? '').toUpperCase(),
    labels: (raw.labels ?? []).map((label) => ({ name: typeof label === 'string' ? label : label?.name })),
    // Projects (v2) items are only readable through GraphQL; an unreadable board is read as no board.
    projectItems: [],
  };
  if (fields.includes('closedByPullRequestsReferences')) {
    // The REST timeline names the merged pull requests that referenced the issue; those whose body closes it count.
    const events = client.getPages(`repos/${owner}/${repo}/issues/${raw.number}/timeline`);
    const refs = new Map();
    for (const event of events) {
      const source = event?.source?.issue;
      if (event?.event !== 'cross-referenced' || !source?.pull_request) continue;
      const sameRepo = String(source.repository?.full_name ?? '').toLowerCase() === `${owner}/${repo}`.toLowerCase();
      if (!sameRepo || !closingReferences(source.body, owner, repo).some((ref) => ref.number === raw.number)) continue;
      refs.set(source.number, { number: source.number, repository: { owner: { login: owner }, name: repo }, url: source.html_url });
    }
    shape.closedByPullRequestsReferences = [...refs.values()];
  }
  return shape;
}

function pick(value, fields) {
  if (!fields.length) return value;
  return Object.fromEntries(fields.map((field) => [field, value[field] ?? null]));
}

/** Applies a `--jq` filter of the forms gh scripts here use: `.a.b`, `.a[].b`, `.[].a`, `.[]`. */
export function simpleJq(value, filter) {
  const steps = String(filter).trim().replace(/^\./, '').split(/\.(?![^[]*\])/).filter(Boolean);
  let current = [value];
  let spread = false;
  for (const step of steps) {
    const match = /^([^[\]]*)(\[\])?$/.exec(step);
    if (!match) throw new RestError(`unsupported --jq filter: ${filter}`);
    const [, key, each] = match;
    current = current.map((item) => (key ? item?.[key] : item));
    if (each) {
      current = current.flatMap((item) => (Array.isArray(item) ? item : []));
      spread = true;
    }
  }
  if (!steps.length) current = [value];
  return `${current.map((item) => (typeof item === 'string' ? item : JSON.stringify(item ?? null))).join('\n')}${current.length || !spread ? '\n' : ''}`;
}

function output(value, args) {
  const jq = optionValue(args, '--jq', '-q');
  return done(jq ? simpleJq(value, jq) : value);
}
const jsonFields = (args) => String(optionValue(args, '--json') ?? '').split(',').filter(Boolean);

// --- Checks ------------------------------------------------------------------------------------------------------

const RUN_STATES = { queued: 'QUEUED', in_progress: 'IN_PROGRESS', waiting: 'WAITING', requested: 'REQUESTED', pending: 'PENDING' };
const CONCLUSIONS = { success: 'SUCCESS', failure: 'FAILURE', neutral: 'NEUTRAL', skipped: 'SKIPPED', cancelled: 'CANCELLED',
  timed_out: 'TIMED_OUT', action_required: 'ACTION_REQUIRED', stale: 'STALE', startup_failure: 'STARTUP_FAILURE' };
const STATUS_STATES = { success: 'SUCCESS', pending: 'PENDING', failure: 'FAILURE', error: 'ERROR' };

/** gh's bucket for a check state. */
export function checkBucket(state) {
  if (['SUCCESS', 'NEUTRAL'].includes(state)) return 'pass';
  if (state === 'SKIPPED') return 'skipping';
  if (state === 'CANCELLED') return 'cancel';
  if (['FAILURE', 'ERROR', 'TIMED_OUT', 'ACTION_REQUIRED', 'STARTUP_FAILURE', 'STALE'].includes(state)) return 'fail';
  return 'pending';
}

function requiredContexts(client, { owner, repo }, base) {
  const names = new Set();
  try {
    const protection = client.get(`repos/${owner}/${repo}/branches/${encodeURIComponent(base)}/protection/required_status_checks`);
    for (const context of protection?.contexts ?? []) names.add(context);
    for (const check of protection?.checks ?? []) if (check?.context) names.add(check.context);
  } catch { /* no classic protection */ }
  try {
    for (const rule of client.getPages(`repos/${owner}/${repo}/rules/branches/${encodeURIComponent(base)}`)) {
      if (rule?.type !== 'required_status_checks') continue;
      for (const check of rule.parameters?.required_status_checks ?? []) if (check?.context) names.add(check.context);
    }
  } catch { /* no rulesets */ }
  return names;
}

function prChecks(client, repo, args) {
  const [number] = positionals(args.slice(2), VALUED);
  const pr = client.get(`repos/${repo.owner}/${repo.repo}/pulls/${Number(number)}`);
  const sha = pr?.head?.sha;
  const runs = client.getPages(`repos/${repo.owner}/${repo.repo}/commits/${sha}/check-runs`).map((run) => {
    const state = run.status === 'completed' ? (CONCLUSIONS[run.conclusion] ?? 'FAILURE') : (RUN_STATES[run.status] ?? 'PENDING');
    return { name: run.name, state, bucket: checkBucket(state), link: run.details_url ?? run.html_url ?? '', event: '', workflow: '',
      description: run.output?.title ?? '', startedAt: run.started_at ?? null, completedAt: run.completed_at ?? null };
  });
  const combined = client.get(`repos/${repo.owner}/${repo.repo}/commits/${sha}/status`);
  const statuses = (combined?.statuses ?? []).map((status) => {
    const state = STATUS_STATES[status.state] ?? 'PENDING';
    return { name: status.context, state, bucket: checkBucket(state), link: status.target_url ?? '', event: '', workflow: '',
      description: status.description ?? '', startedAt: status.created_at ?? null, completedAt: status.updated_at ?? null };
  });
  let checks = [...runs, ...statuses];
  const required = hasFlag(args, '--required');
  if (required) {
    const names = requiredContexts(client, repo, pr.base?.ref);
    checks = checks.filter((check) => names.has(check.name));
  }
  if (!checks.length) return failed(`no ${required ? 'required ' : ''}checks reported on the '${pr.head?.ref}' branch`);
  const fields = jsonFields(args);
  const value = checks.map((check) => pick(check, fields));
  const status = checks.some((check) => check.bucket === 'fail' || check.bucket === 'cancel') ? 1
    : checks.some((check) => check.bucket === 'pending') ? 8 : 0;
  const out = output(value, args);
  return { ...out, status };
}

// --- Commands ----------------------------------------------------------------------------------------------------

function currentBranch(run, options) {
  const branch = run('git', ['branch', '--show-current'], options);
  const name = branch?.status === 0 ? String(branch.stdout ?? '').trim() : '';
  if (!name) throw new RestError('could not determine the current branch');
  return name;
}

function bodyText(args, options = {}) {
  const file = optionValue(args, '--body-file', '-F');
  if (file === '-') return String(options.input ?? '');
  if (file !== undefined) return readFileSync(file, 'utf8');
  return optionValue(args, '--body', '-b');
}

function translate(run, options, args) {
  const client = restClient(run, options);
  const [group, verb] = args;
  const repo = repository(run, options, args);
  const base = `repos/${repo.owner}/${repo.repo}`;
  const fields = jsonFields(args);
  const rest = positionals(args.slice(2), VALUED);

  if (group === 'repo' && verb === 'view') {
    const raw = client.get(base);
    const shape = { name: raw.name, owner: { login: raw.owner?.login }, nameWithOwner: raw.full_name, url: raw.html_url,
      defaultBranchRef: { name: raw.default_branch }, isPrivate: raw.private === true, visibility: String(raw.visibility ?? '').toUpperCase() };
    return output(pick(shape, fields), args);
  }
  if (group === 'issue' && verb === 'view') {
    const raw = client.get(`${base}/issues/${Number(rest[0])}`);
    return output(pick(issueShape(client, repo, raw, fields), fields), args);
  }
  if (group === 'issue' && verb === 'list') {
    const state = optionValue(args, '--state') ?? 'open';
    const label = optionValue(args, '--label');
    const limit = Number(optionValue(args, '--limit', '-L') ?? 30);
    const query = `state=${state === 'all' ? 'all' : state}${label ? `&labels=${encodeURIComponent(label)}` : ''}`;
    const rows = client.getPages(`${base}/issues?${query}`).filter((row) => !row.pull_request).slice(0, limit);
    return output(rows.map((row) => pick(issueShape(client, repo, row, fields), fields)), args);
  }
  if (group === 'issue' && verb === 'edit') {
    const number = Number(String(rest[0]).replace(/^.*\//, ''));
    const label = optionValue(args, '--add-label');
    if (label) client.send('POST', `${base}/issues/${number}/labels`, { labels: label.split(',') });
    return done(`https://github.com/${repo.owner}/${repo.repo}/issues/${number}\n`);
  }
  if (group === 'issue' && verb === 'close') {
    const number = Number(String(rest[0]).replace(/^.*\//, ''));
    const reason = optionValue(args, '--reason');
    client.send('PATCH', `${base}/issues/${number}`, { state: 'closed', ...(reason ? { state_reason: reason === 'not planned' ? 'not_planned' : 'completed' } : {}) });
    return done('');
  }
  if (group === 'label' && verb === 'list') {
    return output(client.getPages(`${base}/labels`).map((label) => pick({ name: label.name, description: label.description ?? '', color: label.color }, fields)), args);
  }
  if (group === 'label' && verb === 'create') {
    client.send('POST', `${base}/labels`, { name: rest[0], ...(optionValue(args, '--description', '-d') ? { description: optionValue(args, '--description', '-d') } : {}) });
    return done('');
  }
  if (group === 'pr' && verb === 'view') {
    const number = rest[0] ? Number(String(rest[0]).replace(/^.*\//, '')) : null;
    let raw;
    if (number) raw = client.get(`${base}/pulls/${number}`);
    else {
      const branch = currentBranch(run, options);
      const open = client.getPages(`${base}/pulls?state=open&head=${encodeURIComponent(`${repo.owner}:${branch}`)}`);
      if (!open.length) return failed(`no pull requests found for branch "${branch}"`);
      raw = client.get(`${base}/pulls/${open[0].number}`);
    }
    return output(pick(pullShape(client, repo, raw, fields), fields), args);
  }
  if (group === 'pr' && verb === 'list') {
    const head = optionValue(args, '--head', '-H');
    const state = optionValue(args, '--state') ?? 'open';
    const limit = Number(optionValue(args, '--limit', '-L') ?? 30);
    const query = `state=${state === 'merged' ? 'closed' : state === 'all' ? 'all' : state}${head ? `&head=${encodeURIComponent(`${repo.owner}:${head}`)}` : ''}`;
    let rows = client.getPages(`${base}/pulls?${query}`);
    if (state === 'merged') rows = rows.filter((row) => row.merged_at);
    // The list endpoint omits mergeability; a field that needs it reads each pull request.
    const detailed = fields.some((field) => ['mergeStateStatus', 'mergeable'].includes(field));
    rows = rows.slice(0, limit).map((row) => (detailed ? client.get(`${base}/pulls/${row.number}`) : row));
    return output(rows.map((row) => pick(pullShape(client, repo, row, fields), fields)), args);
  }
  if (group === 'pr' && verb === 'create') {
    const created = client.send('POST', `${base}/pulls`, {
      base: optionValue(args, '--base', '-B'), head: optionValue(args, '--head', '-H'), title: optionValue(args, '--title', '-t'),
      body: bodyText(args, options) ?? '', draft: hasFlag(args, '--draft') || hasFlag(args, '-d'),
    });
    return done(`${created.html_url}\n`);
  }
  if (group === 'pr' && verb === 'edit') {
    const body = bodyText(args, options);
    client.send('PATCH', `${base}/pulls/${Number(rest[0])}`, { ...(body !== undefined ? { body } : {}), ...(optionValue(args, '--title', '-t') ? { title: optionValue(args, '--title', '-t') } : {}) });
    return done('');
  }
  if (group === 'pr' && verb === 'ready') {
    // Only GraphQL marks a pull request ready; Claude Code cloud sessions expose that mutation as a REST route.
    client.send('POST', `${base}/pulls/${Number(rest[0])}/ccr/ready_for_review`, {});
    return done('');
  }
  if (group === 'pr' && verb === 'merge') {
    const method = hasFlag(args, '--squash') ? 'squash' : hasFlag(args, '--rebase') ? 'rebase' : 'merge';
    const sha = optionValue(args, '--match-head-commit');
    client.send('PUT', `${base}/pulls/${Number(rest[0])}/merge`, { merge_method: method, ...(sha ? { sha } : {}) });
    return done('');
  }
  if (group === 'pr' && verb === 'checks') return prChecks(client, repo, args);
  if (group === 'run' && verb === 'view') {
    const raw = client.get(`${base}/actions/runs/${Number(rest[0])}`);
    return output(pick({ event: raw.event, headSha: raw.head_sha, status: raw.status, conclusion: raw.conclusion, name: raw.name, url: raw.html_url }, fields), args);
  }
  return null;
}

/**
 * The review-thread query of the deliver stage, answered from REST: reviews from `pulls/{n}/reviews`, threads from the
 * cloud session's `pulls/{n}/ccr/review_threads` route. Returns null for any other GraphQL query.
 */
function translateGraphql(run, options, args) {
  const query = optionValue(args, '-f', '--raw-field') ?? '';
  const fieldValue = (name) => {
    for (let index = 0; index < args.length - 1; index += 1) {
      if (['-f', '-F', '--field', '--raw-field'].includes(args[index]) && args[index + 1].startsWith(`${name}=`)) return args[index + 1].slice(name.length + 1);
    }
    return undefined;
  };
  const text = fieldValue('query') ?? query;
  if (!/reviewThreads/.test(text) || !/reviews\(/.test(text)) return null;
  const client = restClient(run, options);
  const owner = fieldValue('owner');
  const name = fieldValue('name');
  const number = Number(fieldValue('number'));
  const reviews = client.getPages(`repos/${owner}/${name}/pulls/${number}/reviews`).map((review) => ({
    id: review.node_id ?? String(review.id), state: review.state, submittedAt: review.submitted_at ?? null,
    author: { login: review.user?.login ?? null, __typename: review.user?.type === 'Bot' ? 'Bot' : 'User' },
  }));
  const threads = client.get(`repos/${owner}/${name}/pulls/${number}/ccr/review_threads`);
  const nodes = (Array.isArray(threads) ? threads : threads?.threads ?? []).map((thread) => ({
    id: thread.id ?? thread.node_id,
    isResolved: thread.isResolved ?? thread.is_resolved ?? false,
    isOutdated: thread.isOutdated ?? thread.is_outdated ?? false,
    comments: { pageInfo: { hasNextPage: false }, nodes: (thread.comments?.nodes ?? thread.comments ?? []).map((comment) => ({
      body: comment.body, path: comment.path, line: comment.line ?? comment.original_line ?? null, url: comment.url ?? comment.html_url,
      author: { login: comment.author?.login ?? comment.user?.login ?? null, __typename: comment.author?.__typename ?? (comment.user?.type === 'Bot' ? 'Bot' : 'User') },
    })) },
  }));
  return done({ data: { repository: { pullRequest: {
    reviews: { pageInfo: { hasNextPage: false }, nodes: reviews },
    reviewThreads: { pageInfo: { hasNextPage: false }, nodes },
  } } } });
}

/**
 * Wraps `run` so a `gh` command that the session refuses for GraphQL is answered from the REST API instead. Every
 * other command, and every `gh` command that succeeds or fails for another reason, returns exactly what `run` did.
 */
export function withRestFallback(run = spawnRun) {
  const wrapped = (command, args = [], options = {}) => {
    const result = run(command, args, options);
    if (command !== 'gh' || !graphqlRefused(result)) return result;
    try {
      const translated = args[0] === 'api' && args[1] === 'graphql'
        ? translateGraphql(run, options, args)
        : translate(run, options, args);
      return translated ?? result;
    } catch (error) {
      return failed(`gh REST fallback (${args.slice(0, 2).join(' ')}): ${error.message}`);
    }
  };
  wrapped.restFallback = true;
  return wrapped;
}

/** A spawnSync-style runner with the REST fallback, for scripts' default `run`. */
export const restAwareRun = withRestFallback(spawnRun);
