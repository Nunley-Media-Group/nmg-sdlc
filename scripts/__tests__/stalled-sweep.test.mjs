// Scenario implementations for specs/750-resume-stalled-cloud-deliveries-on-a-schedule/feature.gherkin:
// the sweep lists quiet in-flight deliveries for a scheduled task to resume, and never a live one.
import { describe, expect, it } from '@jest/globals';
import { EVIDENCE_MARKER, IN_FLIGHT_MARKER } from '../sdlc-remote-coordination.mjs';
import { stalledDeliveries } from '../sdlc-stalled.mjs';

const NOW = Date.parse('2026-12-08T12:00:00Z');
const hoursAgo = (hours) => new Date(NOW - hours * 3_600_000).toISOString();
const LOCK = 'e'.repeat(40);

/** A fake GitHub for acme/app: `issues` maps an in-flight issue to its branch, comment times and branch commit time. */
function fakeGitHub({ issues, lockHolder = null, unreadable = [] }) {
  const methods = [];
  const run = (command, args) => {
    if (command === 'git') return { status: 0, stdout: 'https://github.com/acme/app.git\n', stderr: '' };
    const method = args[args.indexOf('--method') + 1];
    const route = args[args.indexOf('--method') + 2].replace(/\?.*$/, '');
    methods.push(method);
    const reply = (value) => ({ status: 0, stdout: JSON.stringify(value), stderr: '' });
    const missing = { status: 1, stdout: '', stderr: 'HTTP 404: Not Found' };
    if (route === 'user') return reply({ login: 'me' });
    if (route === 'repos/acme/app/issues') return reply(Object.keys(issues).map((number) => ({ number: Number(number) })));
    if (route === 'repos/acme/app/git/ref/nmg-sdlc/merge-lock') return lockHolder === null ? missing : reply({ object: { sha: LOCK } });
    if (route === `repos/acme/app/git/commits/${LOCK}`) {
      return reply({ message: JSON.stringify({ issue: lockHolder, expiresAt: NOW + 3_600_000 }), tree: { sha: 'f'.repeat(40) } });
    }
    let match = /^repos\/acme\/app\/issues\/(\d+)\/comments$/.exec(route);
    if (match) {
      const number = Number(match[1]);
      if (unreadable.includes(number)) return { status: 1, stdout: '', stderr: 'HTTP 502' };
      const issue = issues[number];
      const data = JSON.stringify({ schemaVersion: 1, branch: issue.branch, declaredFiles: [] });
      return reply([
        { id: 1, user: { login: 'me' }, updated_at: issue.inFlightAt, body: `${IN_FLIGHT_MARKER}\n<!-- nmg-sdlc:in-flight-data ${data} -->` },
        ...(issue.evidenceAt ? [{ id: 2, user: { login: 'me' }, body: `${EVIDENCE_MARKER} ${JSON.stringify({ stage: 'implement', status: 'passed', head: 'a'.repeat(40), at: issue.evidenceAt })} -->` }] : []),
      ]);
    }
    match = /^repos\/acme\/app\/branches\/(.+)$/.exec(route);
    if (match) {
      const issue = Object.values(issues).find((entry) => entry.branch === decodeURIComponent(match[1]));
      return reply({ commit: { commit: { committer: { date: issue.commitAt } } } });
    }
    return missing;
  };
  return { run, methods };
}

describe('@SCN001 Quiet in-flight deliveries are stalled, with a resume command', () => {
  it('lists a quiet delivery', () => {
    const { run } = fakeGitHub({ issues: { 7: { branch: '7-thing', inFlightAt: hoursAgo(30), evidenceAt: hoursAgo(10), commitAt: hoursAgo(9) } } });
    expect(stalledDeliveries('/repo', { run, now: () => NOW })).toEqual({
      ok: true, idleHours: 6, active: [], unreadable: [],
      stalled: [{ issue: 7, branch: '7-thing', lastActivityAt: hoursAgo(9), idleHours: 9, evidence: ['implement'], resume: '/sdlc-run execute #7' }],
    });
  });
});

describe('@SCN002 A lock holder or a recently active issue is never stalled', () => {
  it('keeps both active with their reasons', () => {
    const { run } = fakeGitHub({ lockHolder: 8, issues: {
      8: { branch: '8-held', inFlightAt: hoursAgo(20), commitAt: hoursAgo(20) },
      9: { branch: '9-busy', inFlightAt: hoursAgo(20), commitAt: hoursAgo(1) },
    } });
    const result = stalledDeliveries('/repo', { run, now: () => NOW });
    expect(result.stalled).toEqual([]);
    expect(result.active.map(({ issue, reason }) => [issue, reason])).toEqual([[8, 'holds_merge_lock'], [9, 'recent_activity']]);
  });
});

describe('@SCN003 Unreadable issues are reported and nothing is written', () => {
  it('reports the issue and only reads', () => {
    const { run, methods } = fakeGitHub({ unreadable: [5], issues: { 5: { branch: '5-x', inFlightAt: hoursAgo(1), commitAt: hoursAgo(1) } } });
    const result = stalledDeliveries('/repo', { run, now: () => NOW });
    expect(result.unreadable).toEqual([{ issue: 5, branch: '', reasonCode: 'stalled_issue_unreadable' }]);
    expect(new Set(methods)).toEqual(new Set(['GET']));
  });
});
