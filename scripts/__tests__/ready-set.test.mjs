import assert from 'node:assert/strict';
import test from 'node:test';
import { READY_SET_UNAVAILABLE, runCli } from '../ready-set.mjs';

function makeFakeRun({ issues = [], prs = [], blockers = {}, failIssues = false } = {}) {
  return (cmd, args) => {
    if (cmd === 'git' && args[0] === 'remote') {
      return { status: 0, stdout: 'git@github.com:Nunley-Media-Group/demo.git\n', stderr: '' };
    }
    if (cmd !== 'gh' || args[0] !== 'api') {
      return { status: 1, stdout: '', stderr: 'Unexpected command' };
    }
    const joined = args.join(' ');
    if (joined.includes('repos/Nunley-Media-Group/demo/issues?')) {
      return { status: 1, stdout: '', stderr: 'unexpected query string' };
    }
    if (joined.includes('repos/Nunley-Media-Group/demo/issues -f')) {
      return failIssues
        ? { status: 1, stdout: '', stderr: 'API unavailable' }
        : { status: 0, stdout: JSON.stringify(issues), stderr: '' };
    }
    if (joined.includes('repos/Nunley-Media-Group/demo/pulls -f')) {
      return { status: 0, stdout: JSON.stringify(prs), stderr: '' };
    }
    const singleIssue = joined.match(/repos\/Nunley-Media-Group\/demo\/issues\/(\d+)$/);
    if (singleIssue) {
      const found = issues.find((i) => i.number === Number(singleIssue[1]));
      return found
        ? { status: 0, stdout: JSON.stringify(found), stderr: '' }
        : { status: 1, stdout: '', stderr: 'not found' };
    }
    const depGet = joined.match(/issues\/(\d+)\/dependencies\/blocked_by/);
    if (depGet) {
      return { status: 0, stdout: JSON.stringify([blockers[Number(depGet[1])] ?? []]), stderr: '' };
    }
    return { status: 1, stdout: '', stderr: `Unhandled: ${joined}` };
  };
}

test('runCli classifies ready, inFlight, and blocked open issues without specs/ or spec-created', () => {
  const run = makeFakeRun({
    issues: [
      { id: 1, number: 10, state: 'open', title: 'Add CarPlay nav', body: 'carplay feature', labels: [{ name: 'enhancement' }], milestone: { title: 'v2' } },
      { id: 2, number: 11, state: 'open', title: 'Add Android Auto nav', body: 'carplay sibling', labels: [{ name: 'enhancement' }], milestone: { title: 'v2' } },
      { id: 3, number: 12, state: 'open', title: 'In-flight fix', body: '', labels: [{ name: 'bug' }], milestone: null },
      { id: 4, number: 13, state: 'open', title: 'Pull request row', body: '', pull_request: {} },
    ],
    prs: [{ number: 55, head: { ref: '12-in-flight-fix' }, body: 'Closes #12' }],
    blockers: {
      10: [],
      11: [{ id: 1, number: 10, state: 'open', title: 'Add CarPlay nav' }],
      12: [],
    },
  });

  let out = '';
  const code = runCli(['--project', '/repo'], {
    run,
    stdout: { write: (s) => { out += s; } },
    stderr: { write: () => {} },
  });
  assert.equal(code, 0);
  const parsed = JSON.parse(out);
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.ready.map((i) => i.number), [10]);
  assert.deepEqual(parsed.inFlight.map((i) => i.number), [12]);
  assert.deepEqual(parsed.blocked.map((i) => [i.number, i.blockedBy]), [[11, [10]]]);

  let filteredOut = '';
  const filteredCode = runCli(['--project', '/repo', '--filter', 'v2'], {
    run,
    stdout: { write: (s) => { filteredOut += s; } },
    stderr: { write: () => {} },
  });
  assert.equal(filteredCode, 0);
  const filtered = JSON.parse(filteredOut);
  assert.deepEqual(filtered.ready.map((i) => i.number), [10]);
  assert.deepEqual(filtered.inFlight, []);
  assert.deepEqual(filtered.blocked.map((i) => i.number), [11]);
});

test('runCli fails closed with ready_set_unavailable on GitHub REST failure', () => {
  const run = makeFakeRun({ failIssues: true });
  let out = '';
  const code = runCli(['--project', '/repo'], {
    run,
    stdout: { write: (s) => { out += s; } },
    stderr: { write: () => {} },
  });
  assert.equal(code, 1);
  const parsed = JSON.parse(out);
  assert.equal(parsed.ok, false);
  assert.equal(parsed.reasonCode, READY_SET_UNAVAILABLE);
});
