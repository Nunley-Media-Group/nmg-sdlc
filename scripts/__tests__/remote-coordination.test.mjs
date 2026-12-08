// Scenario implementations for specs/740-share-the-merge-lock-and-in-flight-registry-across-clones-through-github/feature.gherkin:
// the merge lock is a compare-and-swap ref written through GitHub's REST API, the in-flight registry is a label plus a
// marked comment, and the shared-state mode follows the session.
import { describe, expect, it } from '@jest/globals';
import {
  acquireMergeLock, clearRemoteInFlight, markInFlight, releaseMergeLock, remoteInFlightOverlaps, sharedStateMode,
} from '../sdlc-remote-coordination.mjs';

const REPO = 'acme/app';
const LOCK = 'refs/nmg-sdlc/merge-lock';

/**
 * A fake GitHub shared by every clone: git objects, refs with fast-forward-only updates, issue labels and comments.
 * `hooks.beforeRefWrite` runs before a ref write is applied, so a test can let another clone win the race.
 */
function fakeGithub() {
  const commits = new Map();
  const refs = new Map();
  const labels = new Map();
  const comments = new Map();
  let nextSha = 1;
  let nextComment = 1;
  const sha = () => (nextSha++).toString(16).padStart(40, '0');
  const hooks = { beforeRefWrite: null, refuseRefCreate: false };
  const writes = [];
  const ancestors = (start) => {
    const seen = new Set();
    for (let at = start; at; at = commits.get(at)?.parents[0]) seen.add(at);
    return seen;
  };
  const reply = (status, value) => ({ status: status < 400 ? 0 : 1, stdout: value === undefined ? '' : JSON.stringify(value), stderr: status < 400 ? '' : `gh: HTTP ${status}` });
  const field = (args, name) => args.find((arg) => arg.startsWith(`${name}=`))?.slice(name.length + 1);
  const run = (command, args, options = {}) => {
    if (command === 'git' && args.join(' ') === 'remote get-url origin') return { status: 0, stdout: `git@github.com:${REPO}.git\n`, stderr: '' };
    if (command !== 'gh' || args[0] !== 'api') return { status: 1, stdout: '', stderr: 'unexpected' };
    const method = args[args.indexOf('--method') + 1];
    const path = args.find((arg) => arg.startsWith('repos/'));
    const body = options.input ? JSON.parse(options.input) : null;
    const route = path.slice(`repos/${REPO}/`.length);
    if (route === 'git/ref/nmg-sdlc/merge-lock' && method === 'GET') {
      return refs.has(LOCK) ? reply(200, { ref: LOCK, object: { sha: refs.get(LOCK) } }) : reply(404, { message: 'Not Found' });
    }
    if (route.startsWith('git/commits/') && method === 'GET') {
      const commit = commits.get(route.slice('git/commits/'.length));
      return commit ? reply(200, { sha: commit.sha, message: commit.message, tree: { sha: commit.tree } }) : reply(404);
    }
    if (route === 'git/trees' && method === 'POST') return reply(201, { sha: 'e'.repeat(40) });
    if (route === 'git/commits' && method === 'POST') {
      const commit = { sha: sha(), message: body.message, tree: body.tree, parents: body.parents };
      commits.set(commit.sha, commit);
      return reply(201, { sha: commit.sha });
    }
    if ((route === 'git/refs' && method === 'POST') || (route === 'git/refs/nmg-sdlc/merge-lock' && method === 'PATCH')) {
      const before = hooks.beforeRefWrite;
      hooks.beforeRefWrite = null;
      before?.();
      if (method === 'POST') {
        if (hooks.refuseRefCreate) return reply(403, { message: 'Resource not accessible by integration' });
        if (refs.has(LOCK)) return reply(422, { message: 'Reference already exists' });
      } else if (body.force !== false || !ancestors(body.sha).has(refs.get(LOCK))) {
        return reply(422, { message: 'Update is not a fast forward' });
      }
      refs.set(LOCK, body.sha);
      writes.push(JSON.parse(commits.get(body.sha).message));
      return reply(200, { ref: LOCK, object: { sha: body.sha } });
    }
    const issue = /^issues\/(\d+)\//.exec(route)?.[1];
    if (route.endsWith('/labels') && method === 'POST') {
      labels.set(Number(issue), field(args, 'labels[]'));
      return reply(200, [{ name: field(args, 'labels[]') }]);
    }
    if (/\/labels\/sdlc%3Ain-flight$/.test(route) && method === 'DELETE') {
      return labels.delete(Number(issue)) ? reply(200, []) : reply(404, { message: 'Label does not exist' });
    }
    if (route.endsWith('/comments') && method === 'GET') return reply(200, comments.get(Number(issue)) ?? []);
    if (route.endsWith('/comments') && method === 'POST') {
      comments.set(Number(issue), [...(comments.get(Number(issue)) ?? []), { id: nextComment++, body: field(args, 'body') }]);
      return reply(201, {});
    }
    if (route.startsWith('issues/comments/') && method === 'PATCH') {
      const id = Number(route.slice('issues/comments/'.length));
      for (const list of comments.values()) for (const comment of list) if (comment.id === id) comment.body = field(args, 'body');
      return reply(200, {});
    }
    if (route === 'issues' && method === 'GET') {
      return reply(200, [...labels.keys()].map((number) => ({ number, labels: [{ name: labels.get(number) }] })));
    }
    return reply(404, { message: `no route ${method} ${route}` });
  };
  return { run, hooks, writes, labels };
}

const clock = (start = 1_000_000) => {
  let time = start;
  return { now: () => time, advance: (ms) => { time += ms; } };
};

describe('@SCN001 Only one clone holds the merge lock', () => {
  it('reports the holder until it releases, then hands the lock over', () => {
    const github = fakeGithub();
    const { now } = clock();
    expect(acquireMergeLock('/a', { issue: 1, branch: '1-a', run: github.run, now })).toEqual({ status: 'acquired', reclaimedFrom: null });
    const blocked = acquireMergeLock('/b', { issue: 2, branch: '2-b', run: github.run, now });
    expect(blocked.status).toBe('held');
    expect(blocked.holder).toMatchObject({ issue: 1, branch: '1-a' });
    expect(releaseMergeLock('/a', { issue: 1, run: github.run, now })).toBe(true);
    expect(acquireMergeLock('/b', { issue: 2, branch: '2-b', run: github.run, now })).toEqual({ status: 'acquired', reclaimedFrom: null });
    expect(releaseMergeLock('/a', { issue: 1, run: github.run, now })).toBe(false);
  });
});

describe('@SCN002 A lost race is not an acquisition', () => {
  it.each([['a free lock that does not exist yet', false], ['a released lock', true]])('%s', (_case, releasedFirst) => {
    const github = fakeGithub();
    const { now } = clock();
    if (releasedFirst) {
      acquireMergeLock('/c', { issue: 9, branch: '9-c', run: github.run, now });
      releaseMergeLock('/c', { issue: 9, run: github.run, now });
    }
    // Clone A writes between clone B's read and clone B's write.
    github.hooks.beforeRefWrite = () => {
      expect(acquireMergeLock('/a', { issue: 1, branch: '1-a', run: github.run, now }).status).toBe('acquired');
    };
    const result = acquireMergeLock('/b', { issue: 2, branch: '2-b', run: github.run, now });
    expect(result.status).toBe('held');
    expect(result.holder).toMatchObject({ issue: 1 });
  });
});

describe('@SCN003 An expired lease is reclaimed', () => {
  it('takes over the lock and names the previous holder', () => {
    const github = fakeGithub();
    const time = clock();
    acquireMergeLock('/a', { issue: 1, branch: '1-a', leaseMs: 1000, run: github.run, now: time.now });
    time.advance(1001);
    expect(acquireMergeLock('/b', { issue: 2, branch: '2-b', leaseMs: 1000, run: github.run, now: time.now }))
      .toEqual({ status: 'acquired', reclaimedFrom: 1 });
  });
});

describe('@SCN004 The holder renews its own lease only past half of it', () => {
  it('writes nothing early and a renewed lease late', () => {
    const github = fakeGithub();
    const time = clock();
    acquireMergeLock('/a', { issue: 1, branch: '1-a', leaseMs: 1000, run: github.run, now: time.now });
    expect(github.writes).toHaveLength(1);
    time.advance(400);
    expect(acquireMergeLock('/a', { issue: 1, branch: '1-a', leaseMs: 1000, run: github.run, now: time.now }).status).toBe('acquired');
    expect(github.writes).toHaveLength(1);
    time.advance(200);
    expect(acquireMergeLock('/a', { issue: 1, branch: '1-a', leaseMs: 1000, run: github.run, now: time.now }).status).toBe('acquired');
    expect(github.writes).toHaveLength(2);
    expect(github.writes[1]).toMatchObject({ issue: 1, acquiredAt: github.writes[0].acquiredAt, expiresAt: time.now() + 1000 });
  });
});

describe('@SCN005 In-flight records are shared and cleaned up through GitHub', () => {
  it('reports overlaps from the marked comment until the label is removed', () => {
    const github = fakeGithub();
    expect(markInFlight('/a', { issue: 7, branch: '7-x', declaredFiles: ['src/shared.mjs'], run: github.run })).toBe(true);
    // Marking again with the same record leaves one comment.
    expect(markInFlight('/a', { issue: 7, branch: '7-x', declaredFiles: ['src/shared.mjs'], run: github.run })).toBe(true);
    expect(remoteInFlightOverlaps('/b', { issue: 8, declaredFiles: ['src/shared.mjs', 'src/b.mjs'], run: github.run }))
      .toEqual([{ issue: 7, branch: '7-x', files: ['src/shared.mjs'] }]);
    expect(clearRemoteInFlight('/a', { issue: 7, run: github.run })).toBe(true);
    expect(clearRemoteInFlight('/a', { issue: 7, run: github.run })).toBe(true);
    expect(remoteInFlightOverlaps('/b', { issue: 8, declaredFiles: ['src/shared.mjs'], run: github.run })).toEqual([]);
  });
});

describe('@SCN006 The shared-state mode follows the session', () => {
  it.each([
    ['true', '', 'github'],
    ['', '', 'local'],
    ['', 'github', 'github'],
    ['true', 'local', 'local'],
  ])('CLAUDE_CODE_REMOTE=%j NMG_SDLC_SHARED_STATE=%j is %s', (remote, chosen, mode) => {
    const env = {};
    if (remote) env.CLAUDE_CODE_REMOTE = remote;
    if (chosen) env.NMG_SDLC_SHARED_STATE = chosen;
    expect(sharedStateMode(env)).toBe(mode);
  });
});

describe('@SCN007 GitHub refusing the lock falls back to local state', () => {
  it('reports the lock unavailable', () => {
    const github = fakeGithub();
    github.hooks.refuseRefCreate = true;
    expect(acquireMergeLock('/a', { issue: 1, branch: '1-a', run: github.run })).toEqual({ status: 'unavailable', reasonCode: 'merge_lock_write_refused' });
  });
});
