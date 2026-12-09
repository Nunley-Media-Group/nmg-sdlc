// Scenario implementations for specs/741-save-stage-evidence-on-the-pull-request-so-a-lost-session-can-resume/feature.gherkin:
// stage evidence is kept on the issue so a fresh clone can resume a delivery.
import { describe, expect, it } from '@jest/globals';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { EVIDENCE_MARKER, readStageEvidence, sharedStateMode, writeStageEvidence } from '../sdlc-remote-coordination.mjs';
import { restoredReviewRecord } from '../sdlc-review.mjs';
import { env as fixtureEnv, fixture, git as fixtureGit, phasedWorker, result } from '../__fixtures__/sdlc-execute-fixture.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const HEAD = 'c'.repeat(40);
const REVIEWED = 'd'.repeat(40);

/** A fake GitHub issue-comments API for acme/app#7, as the account `me`. */
function fakeGitHub({ comments = [], refuse = false } = {}) {
  let nextId = 100;
  const writes = [];
  const run = (command, args) => {
    if (command === 'git') return { status: 0, stdout: 'https://github.com/acme/app.git\n', stderr: '' };
    const method = args[args.indexOf('--method') + 1];
    const route = args[args.indexOf('--method') + 2];
    const body = args.find((arg) => arg.startsWith('body='))?.slice(5);
    const reply = (value) => ({ status: 0, stdout: JSON.stringify(value), stderr: '' });
    if (route === 'user') return reply({ login: 'me' });
    if (method === 'GET') return reply(comments);
    if (refuse) return { status: 1, stdout: '', stderr: 'HTTP 403' };
    writes.push({ method, route });
    if (method === 'POST') { const comment = { id: nextId++, body, user: { login: 'me' } }; comments.push(comment); return reply(comment); }
    const id = Number(route.split('/').at(-1));
    const comment = comments.find((entry) => entry.id === id);
    comment.body = body;
    return reply(comment);
  };
  return { run, comments, writes };
}

describe('@SCN001 One evidence comment per stage, edited in place', () => {
  it('posts once and then edits', () => {
    const github = fakeGitHub();
    const now = () => Date.parse('2026-12-08T00:00:00Z');
    expect(writeStageEvidence('/repo', { issue: 7, stage: 'review', status: 'passed', head: HEAD, reviewedHead: REVIEWED, run: github.run, now })).toEqual({ ok: true });
    expect(writeStageEvidence('/repo', { issue: 7, stage: 'review', status: 'passed', head: HEAD, run: github.run, now })).toEqual({ ok: true });
    expect(github.writes).toEqual([{ method: 'POST', route: 'repos/acme/app/issues/7/comments' }, { method: 'PATCH', route: 'repos/acme/app/issues/comments/100' }]);
    expect(github.comments).toHaveLength(1);
    expect(github.comments[0].body).toContain(EVIDENCE_MARKER);
    const data = JSON.parse(/nmg-sdlc:evidence (\{.*\}) -->/.exec(github.comments[0].body)[1]);
    expect(data).toEqual({ stage: 'review', status: 'passed', head: HEAD, at: '2026-12-08T00:00:00.000Z' });
  });

  it('refuses an unknown stage or a malformed head', () => {
    const github = fakeGitHub();
    expect(writeStageEvidence('/repo', { issue: 7, stage: 'merge', status: 'passed', head: HEAD, run: github.run }).reasonCode).toBe('stage_evidence_invalid');
    expect(writeStageEvidence('/repo', { issue: 7, stage: 'review', status: 'passed', head: 'abc', run: github.run }).reasonCode).toBe('stage_evidence_invalid');
    expect(github.writes).toHaveLength(0);
  });
});

describe('@SCN002 Only this account\'s evidence is read', () => {
  it('ignores evidence from another account', () => {
    const marker = (stage, head) => `${EVIDENCE_MARKER} ${JSON.stringify({ stage, status: 'passed', head, at: 'x' })} -->`;
    const github = fakeGitHub({ comments: [
      { id: 1, body: marker('review', HEAD), user: { login: 'someone' } },
      { id: 2, body: marker('implement', HEAD), user: { login: 'me' } },
      { id: 3, body: 'plain comment', user: { login: 'me' } },
    ] });
    expect(readStageEvidence('/repo', { issue: 7, run: github.run })).toEqual({ implement: { stage: 'implement', status: 'passed', head: HEAD, at: 'x' } });
  });
});

describe('@SCN003 The controller restores only a passed review that still covers the head, never the gate', () => {
  it('wires evidence into routing', () => {
    const source = fs.readFileSync(path.join(repoRoot, 'scripts/sdlc-execute.mjs'), 'utf8');
    // #791: the restore decision is `restoredReviewRecord`, read in every shared-state mode.
    expect(source).toContain('const record = restoredReviewRecord({ issue, evidence: readStageEvidence(at, { issue, run })?.review, cwd: at, run });');
    expect(source).toMatch(/const restoreReview = \(at, head\) => \{\n\s+if \(evidenceRead\.has\(head\) \|\| readReview\(at, issue\)\) return;/);
    expect(source).toContain("if (step === 'verify') restoreReview(at, current.head);");
    expect(source).toContain("saveEvidence(at, 'review', 'passed', after.head, readReview(at, issue)?.headSha ?? null);");
    expect(source).toContain("saveEvidence(at, 'implement', 'passed', after.head);");
    expect(source).toContain('output.push(`#${issue}: resumed from issue evidence at review (${head.slice(0, 7)})`);');
    expect(source).not.toMatch(/readStageEvidence\([^)]*\)\?\.gate/);
  });
});

describe('@SCN004 Writes that fail never fail the stage', () => {
  it('names a refused write', () => {
    const github = fakeGitHub({ refuse: true });
    expect(writeStageEvidence('/repo', { issue: 7, stage: 'implement', status: 'passed', head: HEAD, run: github.run }))
      .toEqual({ ok: false, reasonCode: 'stage_evidence_write_refused' });
  });
});

// #791: a passed review recorded on the issue is reused on any machine. The restore rule runs on real commits, so the
// ancestry, controller commits and default-branch merges it reads are the ones a delivery produces.
const evidenceComment = (stage, status, head) => ({
  id: 1,
  body: `${EVIDENCE_MARKER} ${JSON.stringify({ stage, status, head, at: '2026-12-09T00:00:00.000Z' })} -->`,
  user: { login: 'me' },
});
/** A scratch repository on `main` with a helper that makes one commit per call; its HEAD is the returned sha. */
function scratchRepo() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nmg-evidence-791-'));
  const git = (...args) => {
    const result = spawnSync('git', args, { cwd: root, encoding: 'utf8' });
    if (result.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${result.stderr}`);
    return result.stdout.trim();
  };
  git('init', '-q', '-b', 'main');
  git('config', 'user.email', 'ci@example.com');
  git('config', 'user.name', 'ci');
  let counter = 0;
  const commit = (message, file = 'work.txt') => {
    counter += 1;
    fs.writeFileSync(path.join(root, file), `${message} ${counter}\n`);
    git('add', '-A');
    git('commit', '-q', '-m', message);
    return git('rev-parse', 'HEAD');
  };
  return { root, git, commit, cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}

describe('@SCN001 (#791) A local run reuses a passed review saved on the issue', () => {
  it('reads the issue evidence in local mode and restores the review at the current head', () => {
    const repo = scratchRepo();
    try {
      const head = repo.commit('feat: widget for #7');
      const github = fakeGitHub({ comments: [evidenceComment('review', 'passed', head)] });
      expect(sharedStateMode({})).toBe('local');
      const evidence = readStageEvidence(repo.root, { issue: 7, run: github.run })?.review;
      expect(restoredReviewRecord({ issue: 7, evidence, cwd: repo.root })).toEqual({
        schemaVersion: 1, issue: 7, rows: [], findings: [], lenses: [], status: 'passed', headSha: head, restoredFrom: 'issue-evidence',
      });
    } finally {
      repo.cleanup();
    }
  });
  it('restores the review in the controller and dispatches the gate with no review dispatch', () => {
    const f = fixture();
    // The issue records a passed review at whatever head the branch has when execute reads it at verify.
    const run = (command, args, options = {}) => {
      if (command === 'git' && args.join(' ') === 'remote get-url origin') return result('https://github.com/example/controller.git\n');
      if (command === 'gh' && args[0] === 'api' && args.at(-1) === 'user') return result({ login: 'me' });
      if (command === 'gh' && args[0] === 'api' && args.includes('repos/example/controller/issues/42/comments')) {
        return result([evidenceComment('review', 'passed', fixtureGit(options.cwd ?? f.root, 'rev-parse', 'HEAD'))]);
      }
      return f.run(command, args, options);
    };
    f.setWorker(phasedWorker());

    const outcome = f.execute('#42', { run });

    expect(outcome.stdout).toMatch(/#42: resumed from issue evidence at review \([0-9a-f]{7}\)/);
    const verifyPrompts = f.state.prompts.filter(({ name }) => name.split('-')[1] === 'verify').map(({ prompt }) => prompt);
    expect(verifyPrompts.length).toBeGreaterThan(0);
    expect(verifyPrompts.every((prompt) => prompt.includes('Verify phase: gate.'))).toBe(true);
  });
});

describe('@SCN002 (#791) A review at an ancestor head is reused after a version revert and a default-branch merge', () => {
  it('restores the review when only controller commits and a default-branch merge follow it', () => {
    const repo = scratchRepo();
    try {
      repo.commit('chore: start the project', 'README.txt');
      repo.git('checkout', '-q', '-b', 'issue');
      const reviewed = repo.commit('feat: widget for #7', 'widget.txt');
      repo.commit('feat: deliver issue #7', 'VERSION');
      repo.commit('Revert "feat: deliver issue #7"', 'VERSION');
      repo.git('checkout', '-q', 'main');
      repo.commit('fix: other work for #9', 'other.txt');
      repo.git('checkout', '-q', 'issue');
      repo.git('merge', '--no-ff', '-q', '-m', 'Merge main into issue', 'main');
      expect(restoredReviewRecord({ issue: 7, evidence: { status: 'passed', head: reviewed }, cwd: repo.root })).toMatchObject({
        status: 'passed', headSha: reviewed, restoredFrom: 'issue-evidence',
      });
    } finally {
      repo.cleanup();
    }
  });
});

describe('@SCN003 (#791) Evidence that does not cover the head is ignored', () => {
  it('restores nothing after a repair commit, or for a head that is not an ancestor', () => {
    const repo = scratchRepo();
    try {
      repo.commit('chore: start the project', 'README.txt');
      repo.git('checkout', '-q', '-b', 'issue');
      const reviewed = repo.commit('feat: widget for #7', 'widget.txt');
      repo.commit('fix: repair the widget for #7', 'widget.txt');
      expect(restoredReviewRecord({ issue: 7, evidence: { status: 'passed', head: reviewed }, cwd: repo.root })).toBeNull();

      repo.git('checkout', '-q', 'main');
      const elsewhere = repo.commit('feat: unrelated work for #8', 'elsewhere.txt');
      repo.git('checkout', '-q', 'issue');
      expect(restoredReviewRecord({ issue: 7, evidence: { status: 'passed', head: elsewhere }, cwd: repo.root })).toBeNull();
      expect(restoredReviewRecord({ issue: 7, evidence: { status: 'passed', head: 'abc' }, cwd: repo.root })).toBeNull();
    } finally {
      repo.cleanup();
    }
  });
});

describe('@SCN004 (#791) An unreadable evidence read does not stop the run', () => {
  it('restores nothing and never throws when the issue comments cannot be read', () => {
    const repo = scratchRepo();
    try {
      repo.commit('feat: widget for #7');
      const unreadable = (command) => (command === 'git'
        ? { status: 0, stdout: 'https://github.com/acme/app.git\n', stderr: '' }
        : { status: 1, stdout: '', stderr: 'HTTP 502' });
      const evidence = readStageEvidence(repo.root, { issue: 7, run: unreadable })?.review;
      expect(evidence).toBeUndefined();
      expect(() => restoredReviewRecord({ issue: 7, evidence, cwd: repo.root })).not.toThrow();
      expect(restoredReviewRecord({ issue: 7, evidence, cwd: repo.root })).toBeNull();
    } finally {
      repo.cleanup();
    }
  });
});

describe('@SCN005 (#791) A local run writes no evidence', () => {
  it('reads the issue evidence but posts and edits no comment when a review passes in local mode', () => {
    const f = fixture();
    expect(sharedStateMode(fixtureEnv)).toBe('local');
    const comments = { reads: 0, writes: [] };
    const run = (command, args, options = {}) => {
      if (command === 'git' && args.join(' ') === 'remote get-url origin') return result('https://github.com/example/controller.git\n');
      if (command === 'gh' && args[0] === 'api' && args.at(-1) === 'user') return result({ login: 'me' });
      if (command === 'gh' && args[0] === 'api' && args.some((arg) => /^repos\/example\/controller\/issues\/(?:42\/)?comments/.test(arg))) {
        const method = args.includes('--method') ? args[args.indexOf('--method') + 1] : 'GET';
        if (method === 'GET') { comments.reads += 1; return result([]); }
        comments.writes.push(method);
        return result({ id: 1, body: '', user: { login: 'me' } });
      }
      return f.run(command, args, options);
    };
    f.setWorker(phasedWorker());

    const outcome = f.execute('#42', { run });

    expect(outcome.stdout).toContain('#42: review passed');
    expect(comments.reads).toBeGreaterThan(0);
    expect(comments.writes).toEqual([]);
  });
});
