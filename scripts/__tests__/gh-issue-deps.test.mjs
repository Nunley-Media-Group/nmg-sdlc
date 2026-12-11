import assert from 'node:assert/strict';
import test from 'node:test';
import { applyDependencies, createDependencyClient, readBlockedBy, runCli } from '../gh-issue-deps.mjs';

function makeFakeRun(handlers) {
  const calls = [];
  const run = (cmd, args) => {
    calls.push([cmd, ...args]);
    for (const handler of handlers) {
      const result = handler(cmd, args);
      if (result !== undefined) return result;
    }
    return { status: 1, stdout: '', stderr: `Unexpected call: ${cmd} ${args.join(' ')}` };
  };
  return { run, calls };
}

function baseHandlers({ issues, blockers = {}, onPost = null, onDelete = null }) {
  return [
    (cmd, args) => {
      if (cmd === 'git' && args[0] === 'remote') {
        return { status: 0, stdout: 'https://github.com/Nunley-Media-Group/demo.git\n', stderr: '' };
      }
      return undefined;
    },
    (cmd, args) => {
      if (cmd !== 'gh' || args[0] !== 'api') return undefined;
      const joined = args.join(' ');
      if (joined.includes('graphql')) throw new Error('GraphQL must never be called');
      const issueMatch = joined.match(/repos\/Nunley-Media-Group\/demo\/issues\/(\d+)$/);
      if (issueMatch) {
        const issue = issues[Number(issueMatch[1])];
        return issue
          ? { status: 0, stdout: JSON.stringify(issue), stderr: '' }
          : { status: 1, stdout: '', stderr: '404 Not Found' };
      }
      const depGet = joined.match(/--method GET .*issues\/(\d+)\/dependencies\/blocked_by/);
      if (depGet) {
        const rows = blockers[Number(depGet[1])] ?? [];
        return { status: 0, stdout: JSON.stringify([rows]), stderr: '' };
      }
      const depPost = joined.match(/--method POST .*issues\/(\d+)\/dependencies\/blocked_by/);
      if (depPost && onPost) return onPost(Number(depPost[1]), args);
      if (depPost) return { status: 0, stdout: '{}', stderr: '' };
      const depDel = joined.match(/--method DELETE .*issues\/(\d+)\/dependencies\/blocked_by\/(\d+)/);
      if (depDel && onDelete) return onDelete(Number(depDel[1]), Number(depDel[2]));
      if (depDel) return { status: 0, stdout: '', stderr: '' };
      return undefined;
    },
  ];
}

test('createDependencyClient resolves repository strictly from git remote', () => {
  const { run, calls } = makeFakeRun(baseHandlers({ issues: {} }));
  const client = createDependencyClient({ cwd: '/repo', run });
  assert.equal(client.repository, 'Nunley-Media-Group/demo');
  assert.deepEqual(calls, [['git', 'remote', 'get-url', 'origin']]);
});

test('readBlockedBy returns sorted normalized blockers using REST API only', () => {
  const { run } = makeFakeRun(
    baseHandlers({
      issues: { 10: { id: 100, number: 10, state: 'open', title: 'Child' } },
      blockers: {
        10: [
          { id: 300, number: 3, state: 'open', title: 'Three' },
          { id: 200, number: 2, state: 'closed', title: 'Two' },
        ],
      },
    }),
  );
  const client = createDependencyClient({ cwd: '/repo', run });
  const blockers = readBlockedBy(client, 10);
  assert.deepEqual(
    blockers.map((b) => [b.number, b.state]),
    [
      [2, 'CLOSED'],
      [3, 'OPEN'],
    ],
  );
});

test('applyDependencies preflights cycles before posting any edge', () => {
  let posted = 0;
  const { run } = makeFakeRun(
    baseHandlers({
      issues: {
        1: { id: 101, number: 1, state: 'open', title: 'One' },
        2: { id: 102, number: 2, state: 'open', title: 'Two' },
      },
      blockers: { 1: [{ id: 102, number: 2, state: 'open', title: 'Two' }], 2: [] },
      onPost: () => {
        posted += 1;
        return { status: 0, stdout: '{}', stderr: '' };
      },
    }),
  );
  const client = createDependencyClient({ cwd: '/repo', run });
  assert.throws(
    () => applyDependencies(client, [{ issue: 2, blockedBy: 1 }]),
    (err) => err.reasonCode === 'dependency_cycle',
  );
  assert.equal(posted, 0);
});

test('applyDependencies rolls back applied edges when a later POST fails', () => {
  const deleted = [];
  let postCount = 0;
  const { run } = makeFakeRun(
    baseHandlers({
      issues: {
        1: { id: 101, number: 1, state: 'open', title: 'One' },
        2: { id: 102, number: 2, state: 'open', title: 'Two' },
        3: { id: 103, number: 3, state: 'open', title: 'Three' },
      },
      onPost: () => {
        postCount += 1;
        return postCount === 1
          ? { status: 0, stdout: '{}', stderr: '' }
          : { status: 1, stdout: '', stderr: 'Server error' };
      },
      onDelete: (issue, blockerId) => {
        deleted.push([issue, blockerId]);
        return { status: 0, stdout: '', stderr: '' };
      },
    }),
  );

  const client = createDependencyClient({ cwd: '/repo', run });
  assert.throws(
    () =>
      applyDependencies(client, [
        { issue: 2, blockedBy: 1 },
        { issue: 3, blockedBy: 2 },
      ]),
    (err) => err.reasonCode === 'dependency_apply_failed',
  );
  assert.deepEqual(deleted, [[2, 101]]);
});

test('runCli applies inline JSON plan cleanly', () => {
  const { run } = makeFakeRun(
    baseHandlers({
      issues: {
        1: { id: 101, number: 1, state: 'open', title: 'One' },
        2: { id: 102, number: 2, state: 'open', title: 'Two' },
      },
    }),
  );
  let out = '';
  const code = runCli(['apply', '--project', '/repo', '--plan', '{"edges":[{"issue":2,"blockedBy":1}]}'], {
    run,
    stdout: { write: (s) => { out += s; } },
    stderr: { write: () => {} },
  });
  assert.equal(code, 0);
  const parsed = JSON.parse(out);
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.applied, [{ issue: 2, blockedBy: 1 }]);
});

test('applyDependencies catches 3-hop transitive cycles across open blockers', () => {
  let posted = 0;
  const { run } = makeFakeRun(
    baseHandlers({
      issues: {
        1: { id: 101, number: 1, state: 'open', title: 'One' },
        2: { id: 102, number: 2, state: 'open', title: 'Two' },
        3: { id: 103, number: 3, state: 'open', title: 'Three' },
      },
      blockers: {
        1: [],
        2: [{ id: 101, number: 1, state: 'open', title: 'One' }],
        3: [{ id: 102, number: 2, state: 'open', title: 'Two' }],
      },
      onPost: () => {
        posted += 1;
        return { status: 0, stdout: '{}', stderr: '' };
      },
    }),
  );
  const client = createDependencyClient({ cwd: '/repo', run });
  assert.throws(
    () => applyDependencies(client, [{ issue: 1, blockedBy: 3 }]),
    (err) => err.reasonCode === 'dependency_cycle',
  );
  assert.equal(posted, 0);
});
