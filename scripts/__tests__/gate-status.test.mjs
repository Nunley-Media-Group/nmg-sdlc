// Scenario implementations for specs/747-post-the-exact-head-gate-result-as-a-github-commit-status/feature.gherkin:
// the pre-merge gate's state is posted on its exact head as the nmg-sdlc/gate commit status.
import { describe, expect, it } from '@jest/globals';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GATE_STATUS_CONTEXT, postGateStatus } from '../sdlc-remote-coordination.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (file) => fs.readFileSync(path.join(repoRoot, file), 'utf8');
const SHA = 'b'.repeat(40);

function fakeRun({ refuse = false } = {}) {
  const posts = [];
  const run = (command, args, options = {}) => {
    if (command === 'git') return { status: 0, stdout: 'git@github.com:acme/app.git\n', stderr: '' };
    posts.push({ method: args[args.indexOf('--method') + 1], path: args[3], body: JSON.parse(options.input) });
    return refuse ? { status: 1, stdout: '', stderr: 'HTTP 403' } : { status: 0, stdout: '{"id":1}', stderr: '' };
  };
  return { run, posts };
}

describe('@SCN001 Each gate state is posted on the exact head', () => {
  it.each(['pending', 'success', 'failure', 'error'])('posts %s', (state) => {
    const { run, posts } = fakeRun();
    expect(postGateStatus('/repo', { sha: SHA, state, description: '#7: gate', run })).toEqual({ ok: true });
    expect(posts).toEqual([{ method: 'POST', path: `repos/acme/app/statuses/${SHA}`,
      body: { state, context: GATE_STATUS_CONTEXT, description: '#7: gate' } }]);
    expect(GATE_STATUS_CONTEXT).toBe('nmg-sdlc/gate');
  });
});

describe('@SCN002 A refused or invalid write never throws', () => {
  it('names a refused write', () => {
    const { run } = fakeRun({ refuse: true });
    expect(postGateStatus('/repo', { sha: SHA, state: 'success', run })).toEqual({ ok: false, reasonCode: 'gate_status_write_refused' });
  });

  it('rejects an invalid head or state without calling GitHub', () => {
    const { run, posts } = fakeRun();
    expect(postGateStatus('/repo', { sha: 'abc', state: 'success', run }).reasonCode).toBe('gate_status_invalid');
    expect(postGateStatus('/repo', { sha: SHA, state: 'green', run }).reasonCode).toBe('gate_status_invalid');
    expect(posts).toHaveLength(0);
  });
});

describe('@SCN003 The controller posts once per head and state, only with GitHub shared state', () => {
  it('wires the gate states into routing', () => {
    const source = read('scripts/sdlc-execute.mjs');
    expect(source).toContain("if (sharedStateMode(env) !== 'github' || gateStatusRefused || gateStates.has(`${sha}:${state}`)) return;");
    expect(source).toContain("if (liveFailure) gateCommitState = liveFailure.rerunGate ? 'error' : 'failure';");
    expect(source).toContain("if (phase === 'gate') gateCommitState = 'pending';");
    expect(source).toContain('output.push(`#${issue}: warning: gate commit status not posted (${posted.reasonCode})${gateStatusRefused');
  });
});

describe('@SCN004 The README explains the opt-in ruleset and its limit', () => {
  it('documents the status, the ruleset and its limit', () => {
    const readme = read('README.md');
    expect(readme).toContain('commit status `nmg-sdlc/gate` through the REST statuses API');
    expect(readme).toContain('add a branch ruleset on the default branch that requires the `nmg-sdlc/gate` status');
    expect(readme).toContain('Anyone with write access can post a commit status');
  });
});
