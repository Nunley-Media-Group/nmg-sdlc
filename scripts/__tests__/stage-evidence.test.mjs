// Scenario implementations for specs/741-save-stage-evidence-on-the-pull-request-so-a-lost-session-can-resume/feature.gherkin:
// stage evidence is kept on the issue so a fresh clone can resume a delivery.
import { describe, expect, it } from '@jest/globals';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { EVIDENCE_MARKER, readStageEvidence, writeStageEvidence } from '../sdlc-remote-coordination.mjs';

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

describe('@SCN003 The controller restores only a passed review at the current head, never the gate', () => {
  it('wires evidence into routing', () => {
    const source = fs.readFileSync(path.join(repoRoot, 'scripts/sdlc-execute.mjs'), 'utf8');
    expect(source).toContain("if (review?.status !== 'passed' || review.head !== head) return;");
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
