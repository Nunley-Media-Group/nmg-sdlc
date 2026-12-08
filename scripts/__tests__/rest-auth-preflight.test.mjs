// Scenario implementations for specs/757-use-rest-for-the-execute-auth-preflight-and-draft-issue-creation-in-cloud-sessions/feature.gherkin:
// cloud sessions refuse `gh auth status` and `gh issue create` though REST works, so neither gates nmg-sdlc.
import { describe, expect, it } from '@jest/globals';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runExecute } from '../sdlc-execute.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const AUTH_FAILED = 'GitHub authentication failed (gh api user)';

/** Runs `runExecute` with a fake runner where `gh auth status` fails as in a cloud session and `gh api user` answers `userStatus`. */
function execute(userStatus) {
  const calls = [];
  const run = (command, args) => {
    calls.push([command, ...args]);
    if (command === 'gh' && args[0] === 'api' && args[1] === 'user') return { status: userStatus, stdout: userStatus ? '' : '{"login":"octocat"}', stderr: '' };
    if (command === 'gh' && args[0] === 'auth') return { status: 1, stdout: '', stderr: 'The token in GH_TOKEN is invalid' };
    return { status: 1, stdout: '', stderr: 'unavailable in this test' };
  };
  const response = runExecute({ args: '#42', cwd: '/nonexistent-nmg-sdlc-root', env: {},
    host: { spawn: () => { throw new Error('spawn_called'); } }, run });
  return { response, calls };
}

describe('@SCN001 The execute preflight passes where gh auth status fails but REST works', () => {
  it('never runs gh auth status and does not stop on authentication', () => {
    const { response, calls } = execute(0);
    expect(calls[0]).toEqual(['gh', 'api', 'user']);
    expect(calls.some(([command, sub]) => command === 'gh' && sub === 'auth')).toBe(false);
    expect(response.stderr).not.toContain(AUTH_FAILED);
  });
});

describe('@SCN002 A real auth failure still stops the run', () => {
  it('stops with the REST diagnosis before any worker starts', () => {
    const { response, calls } = execute(1);
    expect(response.status).toBe(1);
    expect(response.stderr).toBe(`${AUTH_FAILED}\n`);
    expect(calls).toEqual([['gh', 'api', 'user']]);
  });
});

describe('@SCN003 draft-issue creates issues over REST', () => {
  it('uses gh api for ghCreateArgs and forbids gh issue create', () => {
    const workflow = fs.readFileSync(path.join(repoRoot, 'workflows/draft-issue/WORKFLOW.md'), 'utf8');
    expect(workflow).toContain('`["gh","api","repos/{owner}/{repo}/issues","--method","POST",');
    expect(workflow).toContain('Never `gh issue create`');
    expect(workflow).not.toContain('["gh","issue","create"');
  });
});
