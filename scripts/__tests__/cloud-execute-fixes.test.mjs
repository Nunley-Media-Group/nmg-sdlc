// Scenario implementations for specs/760-fix-execute-in-cloud-threads/feature.gherkin: the defects the first
// execute run in a Projects thread hit.
import { afterEach, describe, expect, it } from '@jest/globals';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { checkout, remoteHead, stageModel } from '../sdlc-execute.mjs';
import { NETWORK_ENV, runWorktreeCommand } from '../sdlc-worktree.mjs';

const roots = [];
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });

const SHA_A = 'a'.repeat(40);
const SHA_B = 'b'.repeat(40);
const ok = (stdout) => ({ status: 0, stdout, stderr: '' });

describe('@SCN001 A merged spec branch does not hide the issue branch head', () => {
  it('asks for the full ref and picks the exact branch line', () => {
    const calls = [];
    const run = (command, args) => {
      calls.push([command, ...args]);
      return ok(`${SHA_B}\trefs/heads/spec/755-add-x\n${SHA_A}\trefs/heads/755-add-x\n`);
    };
    expect(remoteHead('/repo', run, '755-add-x')).toBe(SHA_A);
    expect(calls).toEqual([['git', 'ls-remote', '--heads', 'origin', 'refs/heads/755-add-x']]);
    expect(remoteHead('/repo', () => ok(`${SHA_B}\trefs/heads/spec/755-add-x\n`), '755-add-x')).toBeNull();
  });
});

describe('@SCN002 A detached primary checkout is accepted', () => {
  it('returns an empty branch with detachedOk and still refuses it otherwise', () => {
    const run = (command, args) => (args[0] === 'branch' ? ok('\n') : ok(`${SHA_A}\n`));
    expect(checkout('/repo', run, { detachedOk: true })).toEqual({ branch: '', head: SHA_A });
    expect(() => checkout('/repo', run)).toThrow('issue_branch_unreadable');
  });
});

describe('@SCN003 Worktree setup keeps the host proxy and certificate variables', () => {
  it('passes the network variables and nothing else outside the safe list', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nmg-760-'));
    roots.push(dir);
    fs.mkdirSync(path.join(dir, 'steering'));
    fs.writeFileSync(path.join(dir, 'steering', 'manifest.json'), JSON.stringify({ worktree: { setup: { program: 'install', args: [] } } }));
    let seen = null;
    const env = { PATH: '/bin', HTTPS_PROXY: 'http://127.0.0.1:1', NODE_EXTRA_CA_CERTS: '/ca.crt', SSL_CERT_FILE: '/ca.crt', SECRET_TOKEN: 'x' };
    const result = runWorktreeCommand('setup', dir, { env, run: (program, args, options) => { seen = options.env; return ok(''); } });
    expect(result.ok).toBe(true);
    expect(seen).toEqual({ PATH: '/bin', HTTPS_PROXY: 'http://127.0.0.1:1', NODE_EXTRA_CA_CERTS: '/ca.crt', SSL_CERT_FILE: '/ca.crt' });
    expect(NETWORK_ENV).toEqual(expect.arrayContaining(['HTTPS_PROXY', 'https_proxy', 'NO_PROXY', 'SSL_CERT_FILE', 'NODE_EXTRA_CA_CERTS']));
  });
});

describe('@SCN004 Implement after a failed start runs on its own model', () => {
  it('uses the implement entry after a start failure and the repair entry after an implement failure', () => {
    const config = { start: { model: 'haiku' }, implement: { model: 'haiku', effort: 'xhigh' }, verify: { model: 'opus' },
      deliver: { model: 'haiku' }, repair: { model: 'opus' } };
    expect(stageModel('implement', { step: 'start', reasonCode: 'worktree_setup_failed' }, config)).toBe('haiku');
    expect(stageModel('implement', { step: 'start', reasonCode: 'start_failed' }, config)).toBe('haiku');
    expect(stageModel('implement', { step: 'implement', reasonCode: 'worktree_setup_failed' }, config)).toBe('haiku');
    expect(stageModel('implement', { step: 'verify', reasonCode: 'review_failed' }, config)).toBe('opus');
  });
});
