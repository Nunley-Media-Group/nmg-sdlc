import { describe, expect, it } from '@jest/globals';
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from '../sdlc-execute.mjs';
import { reconcileBackground } from '../../src/execute-host.mjs';
import { packageRoot } from '../../src/sdlc-workflows.mjs';
import { git, fixture } from '../__fixtures__/sdlc-execute-fixture.mjs';

describe('worker supervision while its background work runs (#470)', () => {
  const marker = (f) => path.join(f.root, '.nmg-sdlc/handoffs/42-verify.json.waiting');
  const deliver = ({ state }) => { state.merged = true; state.closed = true; return { status: 'passed', next: null }; };

  it('keeps a worker waiting on its background gate until its later handoff', () => {
    const f = fixture();
    let gateRunning = false;
    f.setWorker((context) => {
      if (context.step === 'verify') {
        fs.mkdirSync(path.dirname(marker(f)), { recursive: true });
        fs.writeFileSync(marker(f), 'sdlc-verify-steering.mjs\n');
        gateRunning = true;
        // Settled with its marker: the background gate's notification resumes the turn, and the turn then ends
        // with the passing handoff once the controller has removed the marker.
        context.record.onWait = ({ timeoutMs }, record) => {
          if (timeoutMs !== 60000 || !gateRunning) return;
          gateRunning = false;
          record.status = 'running';
          record.onFinish = () => {
            expect(fs.existsSync(marker(f))).toBe(false);
            f.passGate();
            f.writeHandoff('verify', { status: 'passed', next: 'deliver' });
          };
        };
        return { handoff: false };
      }
      if (context.step === 'deliver') return deliver(context);
      throw new Error(context.step);
    });
    expect(f.execute('#42')).toMatchObject({ status: 0 });
    expect(f.state.starts.map((entry) => entry.step)).toEqual(['verify', 'deliver']);
    expect(f.state.waits).toContainEqual({ agentId: f.state.starts[0].agentId, until: 'started', timeoutMs: 60000 });
    expect(f.state.reminders).toEqual([]);
    // Each stage's worker is stopped once its stage finishes (#638 FR3), so every spawned worker ends stopped.
    expect(f.state.stops).toEqual(f.state.starts.map((entry) => entry.agentId));
  });

  it('removes a stale waiting marker and reminds a settled worker once before it counts as stopped', () => {
    const f = fixture();
    fs.mkdirSync(path.dirname(marker(f)), { recursive: true });
    fs.writeFileSync(marker(f), 'left by an earlier invocation\n');
    f.setWorker((context) => {
      if (context.step === 'verify') return { handoff: false };
      if (context.step === 'deliver') return deliver(context);
      throw new Error(context.step);
    });
    f.setReminder(({ step, passGate }) => {
      expect(step).toBe('verify');
      passGate();
      return { status: 'passed', next: 'deliver' };
    });
    expect(f.execute('#42')).toMatchObject({ status: 0 });
    expect(f.state.reminders).toHaveLength(1);
    expect(f.state.reminders[0].prompt).toContain('.nmg-sdlc/handoffs/42-verify.json');
    expect(f.state.reminders[0].prompt).toContain('.nmg-sdlc/handoffs/42-verify.json.waiting');
    expect(f.state.starts.map((entry) => entry.step)).toEqual(['verify', 'deliver']);
  });

  it('retries verify, not an implement repair, after a verify worker settles without a handoff (missing_handoff)', () => {
    const f = fixture();
    let verifications = 0;
    f.setWorker((context) => {
      if (context.step === 'verify' && verifications++ === 0) return { handoff: false };
      if (context.step === 'verify') { context.passGate(); return { status: 'passed', next: 'deliver' }; }
      if (context.step === 'deliver') return deliver(context);
      throw new Error(context.step);
    });
    expect(f.execute('#42')).toMatchObject({ status: 0 });
    expect(f.state.reminders).toHaveLength(1);
    expect(f.state.starts.map((entry) => entry.step)).toEqual(['verify', 'verify', 'deliver']);
    expect(f.state.prompts[1].prompt).toContain('missing_handoff');
  });

  it.each([['failed', 'process_lost'], ['killed', 'process_lost']])(
    'ends a %s worker without a handoff as %s, with no reminder and no resume wait', (agentStatus, reasonCode) => {
      const f = fixture();
      let verifications = 0;
      f.setWorker((context) => {
        if (context.step === 'verify' && verifications++ === 0) {
          context.record.status = agentStatus;
          return { handoff: false };
        }
        if (context.step === 'verify') { context.passGate(); return { status: 'passed', next: 'deliver' }; }
        if (context.step === 'deliver') return deliver(context);
        throw new Error(context.step);
      });
      expect(f.execute('#42')).toMatchObject({ status: 0 });
      expect(f.state.reminders).toEqual([]);
      expect(f.state.waits.some((wait) => wait.timeoutMs !== undefined)).toBe(false);
      expect(f.state.prompts[1].prompt).toContain(reasonCode);
      expect(f.state.starts.map((entry) => entry.step)).toEqual(['verify', 'verify', 'deliver']);
    });

  it('verifies a branch with no commits once this invocation implemented it at that head', () => {
    const f = fixture({ branch: 'main' });
    f.setWorker((context) => {
      if (context.step === 'start') {
        git(context.root, 'checkout', '-b', '42-example');
        git(context.root, 'push', '-u', 'origin', '42-example');
        return { status: 'passed', next: 'implement' };
      }
      // The implement worker finds nothing left to change and publishes no commit.
      if (context.step === 'implement') return { status: 'passed', next: 'verify' };
      if (context.step === 'verify') { context.passGate(); return { status: 'passed', next: 'deliver' }; }
      if (context.step === 'deliver') return deliver(context);
      throw new Error(context.step);
    });
    expect(f.execute('#42')).toMatchObject({ status: 0 });
    expect(f.state.starts.map((entry) => entry.step)).toEqual(['start', 'implement', 'verify', 'deliver']);
  });
});

describe('Opus supervisor decisions (#491)', () => {
  const steps = (f) => f.state.starts.map((entry) => entry.step);
  const deliver = ({ state }) => { state.merged = true; state.closed = true; return { status: 'passed', next: null }; };
  // Records each report, answers it from `answer(report, index)` (default accept/continue), and captures the
  // controller state the report was taken in.
  const supervisor = (f, answer = () => null) => {
    const reports = [];
    const supervise = (report) => {
      reports.push({ ...report, stopsAtReport: [...f.state.stops], startsAtReport: f.state.starts.length });
      return answer(report, reports.length - 1) ?? { action: report.kind === 'stage' ? 'accept' : 'continue' };
    };
    return { reports, supervise };
  };
  // A verify worker that keeps running for `slices` timed waits, then writes its passing handoff. Each verify
  // spawn runs its own slices; `onSlice(n, record)` runs after each slice with the injected clock advanced.
  const runningWorker = (f, { slices, clock, onSlice = () => {} }) => {
    f.hooks.advance = (ms) => { clock.now += ms; };
    f.setWorker((context) => {
      if (context.step !== 'verify') return deliver(context);
      Object.assign(context.record, {
        status: 'running',
        slices,
        onSlice: (n, record) => onSlice(n, record),
        onFinish: () => {
          f.passGate();
          f.writeHandoff('verify', { status: 'passed', next: 'deliver' });
        },
      });
      return { handoff: false };
    });
  };

  it('returns a stage report at every boundary before the next stage starts', () => {
    const f = fixture({ dirty: true });
    f.setWorker((context) => {
      if (context.step === 'implement') {
        fs.writeFileSync(path.join(context.root, 'stray.txt'), 'outside the spec\n');
        context.publish('fix: finish #42');
        return { status: 'passed', next: 'verify' };
      }
      if (context.step === 'verify') { context.passGate(); return { status: 'passed', next: 'deliver' }; }
      return deliver(context);
    });
    const { reports, supervise } = supervisor(f);
    expect(f.execute('#42', { supervise })).toMatchObject({ status: 0 });
    expect(steps(f)).toEqual(['implement', 'verify', 'deliver']);
    expect(reports.map((report) => `${report.kind}:${report.stage}`)).toEqual(['stage:implement', 'stage:verify', 'stage:deliver']);
    reports.forEach((report, index) => {
      // A stage's worker is stopped when its stage finishes, so a later report finds every earlier worker stopped.
      expect(report.stopsAtReport).toEqual(f.state.starts.slice(0, index).map((entry) => entry.agentId));
      expect(report.startsAtReport).toBe(index + 1);
      expect(report).toMatchObject({ issue: 42, worker: f.state.starts[index].name, agentId: f.state.starts[index].agentId,
        decisions: ['accept', 'prompt', 'redispatch', 'halt'], failureHistory: [] });
      expect(report).not.toHaveProperty('pane');
      expect(report.headBefore).toMatch(/^[0-9a-f]{40}$/);
      expect(report.headAfter).toMatch(/^[0-9a-f]{40}$/);
    });
    const [implement, verify] = reports;
    expect(implement.handoff).toMatchObject({ step: 'implement', status: 'passed' });
    expect(implement.headAfter).not.toBe(implement.headBefore);
    expect(implement.commits.map((commit) => commit.subject)).toEqual(['fix: finish #42']);
    expect(implement.changedPaths).toEqual(expect.arrayContaining(['helper.py', 'stray.txt']));
    expect(implement.outsideSpecPaths).toEqual(['stray.txt']);
    expect(verify.gate).toBe('pass');
    expect(verify.verification).toMatchObject({ report: 'specs/42-example/verification-report.md',
      readiness: { status: 'pass', reasonCode: 'ordinary_pass', gaps: [] }, issues: [] });
    expect(f.state.stops).toEqual(f.state.starts.map((entry) => entry.agentId));
  });

  it('reports a verify stage with its readiness gaps and the report critical and remaining issues', () => {
    const f = fixture();
    f.setWorker((context) => {
      const report = path.join(context.root, 'specs/42-example/verification-report.md');
      fs.writeFileSync(report, '# Verification Report\n\n### Implementation Status: Fail\n\n## Critical Issues\n\n- smoke host unreachable\n\n## Remaining Issues\n\n- none in code\n\n## Notes\n\nunrelated\n');
      return { status: 'failed', next: 'implement', reasonCode: 'verification_not_ready', summary: 'smoke host unreachable', artifacts: [] };
    });
    const { reports, supervise } = supervisor(f, () => ({ action: 'halt', text: 'smoke host unreachable' }));
    expect(f.execute('#42', { supervise })).toMatchObject({ status: 1, stderr: 'supervisor_halt: smoke host unreachable\n' });
    expect(reports[0].verification.readiness).toMatchObject({ status: 'blocked', reasonCode: 'implementation_non_pass' });
    expect(reports[0].verification.readiness.gaps).toContain('issue-scope marker is malformed');
    expect(reports[0].verification.issues).toEqual(['## Critical Issues\n\n- smoke host unreachable', '## Remaining Issues\n\n- none in code']);
    expect(reports[0].gate).toBe('not_green');
  });

  it('prompts the live worker through one host append and reports its fresh handoff before continuing', () => {
    const f = fixture();
    f.setWorker((context) => {
      if (context.step === 'verify') return { status: 'failed', next: 'implement', reasonCode: 'smoke_failed', summary: 'smoke failed', artifacts: [] };
      return deliver(context);
    });
    f.hooks.onAppend = () => {
      f.passGate();
      f.writeHandoff('verify', { status: 'passed', next: 'deliver' });
      return true;
    };
    const { reports, supervise } = supervisor(f, (report, index) =>
      (index === 0 ? { action: 'prompt', text: 'the smoke host is back; rerun the gate' } : null));
    expect(f.execute('#42', { supervise })).toMatchObject({ stderr: '', status: 0 });
    expect(f.state.appends).toHaveLength(1);
    expect(f.state.appends[0].agentId).toBe(f.state.starts[0].agentId);
    expect(f.state.appends[0].prompt).toContain('the smoke host is back; rerun the gate');
    expect(f.state.appends[0].prompt).toContain('write and validate a fresh handoff at .nmg-sdlc/handoffs/42-verify.json');
    expect(reports.map((report) => [report.stage, report.handoff.status, report.handoffFresh])).toEqual([
      ['verify', 'failed', true], ['verify', 'passed', true], ['deliver', 'passed', true]]);
    expect(reports[1].stopsAtReport).toEqual([]);
    expect(steps(f)).toEqual(['verify', 'deliver']);
  });

  it('re-dispatches the stage with the supervisor guidance beside the failure evidence, stopping the old subagent first', () => {
    const f = fixture({ dirty: true });
    let implementations = 0;
    f.setWorker((context) => {
      if (context.step === 'implement' && implementations++ === 0) {
        return { status: 'failed', next: 'implement', reasonCode: 'tests_failed', summary: 'parser tests failed', artifacts: ['jest.log'] };
      }
      if (context.step === 'implement') { context.publish('fix: finish #42'); return { status: 'passed', next: 'verify' }; }
      if (context.step === 'verify') { context.passGate(); return { status: 'passed', next: 'deliver' }; }
      return deliver(context);
    });
    const { reports, supervise } = supervisor(f, (report, index) =>
      (index === 0 ? { action: 'redispatch', text: 'use the existing parser' } : null));
    expect(f.execute('#42', { supervise })).toMatchObject({ status: 0 });
    expect(steps(f)).toEqual(['implement', 'implement', 'verify', 'deliver']);
    expect(f.state.stops).toEqual(f.state.starts.map((entry) => entry.agentId));
    expect(f.state.log.slice(0, 3)).toEqual(['spawn:agent-1', 'stop:agent-1', 'spawn:agent-2']);
    expect(f.state.prompts[1].prompt).toContain('Supervisor guidance: use the existing parser');
    expect(f.state.prompts[1].prompt).toContain('tests_failed: parser tests failed');
    expect(f.state.prompts[2].prompt).not.toContain('Supervisor guidance');
    expect(reports[1].failureHistory).toEqual([expect.objectContaining({ step: 'implement', reasonCode: 'tests_failed' })]);
  });

  it('re-runs verify at the same source head after an environmental failure, held to the full gate', () => {
    const f = fixture();
    let verifications = 0;
    const heads = [];
    f.setWorker((context) => {
      if (context.step === 'verify') {
        heads.push(git(context.root, 'rev-parse', 'HEAD'));
        if (verifications++ === 0) {
          return { status: 'failed', next: 'implement', reasonCode: 'verification_not_ready', summary: 'smoke clone failed: DNS', artifacts: [] };
        }
        context.passGate();
        return { status: 'passed', next: 'deliver' };
      }
      return deliver(context);
    });
    const { supervise } = supervisor(f, (report, index) =>
      (index === 0 ? { action: 'redispatch', text: 'DNS restored on the host; rerun verification unchanged' } : null));
    expect(f.execute('#42', { supervise })).toMatchObject({ status: 0 });
    expect(steps(f)).toEqual(['verify', 'verify', 'deliver']);
    expect(heads[1]).toBe(heads[0]);
    expect(f.state.prompts[1].prompt).toContain('Supervisor guidance: DNS restored on the host');
    expect(f.state.starts.map((entry) => entry.model)).toEqual(['opus', 'opus', 'haiku']);
  });

  it('keeps an environmental verify re-run from delivering until the registered gate is green', () => {
    const f = fixture();
    let verifications = 0;
    f.setWorker((context) => {
      if (context.step === 'verify' && verifications++ < 2) {
        return { status: 'passed', next: 'deliver' };
      }
      if (context.step === 'implement') { context.publish('fix: repair #42'); return { status: 'passed', next: 'verify' }; }
      if (context.step === 'verify') { context.passGate(); return { status: 'passed', next: 'deliver' }; }
      return deliver(context);
    });
    const { reports, supervise } = supervisor(f, (report, index) =>
      (index === 0 ? { action: 'redispatch', text: 'rerun verify' } : null));
    expect(f.execute('#42', { supervise })).toMatchObject({ status: 0 });
    // The re-run passed its handoff without a green gate and was accepted: implement, never deliver.
    expect(steps(f)).toEqual(['verify', 'verify', 'implement', 'verify', 'deliver']);
    expect(reports.slice(0, 2).map((report) => report.gate)).toEqual(['not_green', 'not_green']);
  });

  it('halts with the diagnosis after stopping the stage subagent, leaving branch, worktree and remote unchanged', () => {
    const f = fixture();
    f.setWorker(() => ({ status: 'failed', next: 'implement', reasonCode: 'verification_not_ready', summary: 'disk full', artifacts: [] }));
    const snapshot = () => ({
      head: git(f.root, 'rev-parse', 'HEAD'),
      worktree: git(f.root, 'status', '--porcelain', '--', '.', ':(exclude).nmg-sdlc'),
      remote: git(f.root, 'ls-remote', 'origin', 'refs/heads/42-example'),
    });
    const before = snapshot();
    const { supervise } = supervisor(f, () => ({ action: 'halt', text: 'host disk full' }));
    expect(f.execute('#42', { supervise }))
      .toEqual({ status: 1, stdout: '', stderr: 'supervisor_halt: host disk full\n' });
    expect(steps(f)).toEqual(['verify']);
    expect(f.state.stops).toEqual([f.state.starts[0].agentId]);
    expect(f.state.log).toEqual(['spawn:agent-1', 'stop:agent-1']);
    expect(snapshot()).toEqual(before);
    expect(git(f.root, 'branch', '--show-current')).toBe('42-example');
    expect(fs.existsSync(path.join(f.root, '.nmg-sdlc/controller.lock'))).toBe(false);
  });

  it('rejects the removed --retain-worker flag with the usage line and starts nothing', () => {
    const f = fixture();
    expect(f.execute('--retain-worker #42')).toEqual({ status: 2, stdout: '',
      stderr: 'Usage: /sdlc-execute [--check-in-seconds N] [#N ...]\n' });
    expect(f.state.starts).toEqual([]);
  });

  it('never accepts a decision the report does not offer', () => {
    const f = fixture();
    expect(f.execute('#42', { supervise: () => ({ action: 'continue' }) }))
      .toMatchObject({ status: 1, stderr: 'supervisor_decision_invalid: continue\n' });
    const g = fixture();
    expect(g.execute('#42', { supervise: () => ({ action: 'halt', text: ' ' }) }))
      .toMatchObject({ status: 1, stderr: 'supervisor_decision_invalid: halt\n' });
  });

  it('checks in on a running worker each interval with its activity and marker, and continues', () => {
    const f = fixture();
    const clock = { now: 0 };
    const marker = path.join(f.root, '.nmg-sdlc/handoffs/42-verify.json.waiting');
    runningWorker(f, { slices: 4, clock, onSlice: (slice, record) => {
      if (slice === 2) {
        fs.mkdirSync(path.dirname(marker), { recursive: true });
        fs.writeFileSync(marker, 'node scripts/sdlc-verify-steering.mjs --issue 42\n');
      }
      if (slice === 3) Object.assign(record, { latestText: 'smoke delivering #237', lastActivityAt: clock.now });
    } });
    const { reports, supervise } = supervisor(f);
    expect(f.execute('#42', { supervise, now: () => clock.now, checkInMs: 1000 })).toMatchObject({ status: 0 });
    const checkIns = reports.filter((report) => report.kind === 'checkin');
    expect(checkIns.length).toBeGreaterThanOrEqual(2);
    expect(checkIns[0]).toMatchObject({ issue: 42, stage: 'verify', worker: f.state.starts[0].name,
      agentId: f.state.starts[0].agentId, reason: 'interval', waiting: null, commits: [], outsideSpecPaths: [],
      failureHistory: [], activity: { status: 'running', toolCalls: [], latestText: '' },
      decisions: ['continue', 'prompt', 'redispatch', 'halt'] });
    expect(checkIns[0]).not.toHaveProperty('paneTail');
    expect(checkIns[0].sinceDispatchSeconds).toBeGreaterThanOrEqual(1);
    expect(checkIns.some((report) => report.waiting?.command === 'node scripts/sdlc-verify-steering.mjs --issue 42')).toBe(true);
    expect(checkIns.some((report) => report.activity.latestText === 'smoke delivering #237')).toBe(true);
    checkIns.forEach((report) => expect(report.stopsAtReport).toEqual([]));
    expect(reports.at(-2)).toMatchObject({ kind: 'stage', stage: 'verify' });
    expect(steps(f)).toEqual(['verify', 'deliver']);
  });

  it('checks in on a settled worker waiting behind its marker, naming the waiting command (#556 AC6)', () => {
    const f = fixture();
    const clock = { now: 0 };
    f.hooks.advance = (ms) => { clock.now += ms; };
    const marker = path.join(f.root, '.nmg-sdlc/handoffs/42-verify.json.waiting');
    let resumeWaits = 0;
    f.setWorker((context) => {
      if (context.step !== 'verify') return deliver(context);
      fs.mkdirSync(path.dirname(marker), { recursive: true });
      fs.writeFileSync(marker, 'node scripts/sdlc-verify-steering.mjs --issue 42\n');
      // Settled idle behind its marker: the background gate's notification resumes the turn after five resume waits.
      context.record.onWait = ({ until }, record) => {
        if (until !== 'started' || record.status !== 'idle' || (resumeWaits += 1) < 5) return;
        record.status = 'running';
        record.onFinish = () => {
          f.passGate();
          f.writeHandoff('verify', { status: 'passed', next: 'deliver' });
        };
      };
      return { handoff: false };
    });
    const { reports, supervise } = supervisor(f);
    expect(f.execute('#42', { supervise, now: () => clock.now, checkInMs: 1000 })).toMatchObject({ status: 0 });
    const checkIns = reports.filter((report) => report.kind === 'checkin');
    // Behind an unchanged marker the wait between interval check-ins doubles (#648), so five waits give two.
    expect(checkIns.length).toBeGreaterThanOrEqual(2);
    checkIns.forEach((report) => expect(report).toMatchObject({ stage: 'verify', activity: { status: 'idle' },
      waiting: { command: 'node scripts/sdlc-verify-steering.mjs --issue 42' } }));
    expect(f.state.reminders).toEqual([]);
    expect(steps(f)).toEqual(['verify', 'deliver']);
  });

  it('checks in as soon as the activity stops changing, once per unchanged span', () => {
    const f = fixture();
    const clock = { now: 0 };
    runningWorker(f, { slices: 9, clock, onSlice: (slice, record) => {
      // Activity is observed once, at 30 s, and then stops changing.
      if (slice === 1) Object.assign(record, { lastActivityAt: clock.now });
    } });
    const { reports, supervise } = supervisor(f);
    // 30 s slices against a 100 s interval: the interval check-in at 120 s, the activity check-in at 150 s
    // (120 s after the last observed change), then the interval counting from 150 s, at 270 s.
    expect(f.execute('#42', { supervise, now: () => clock.now, checkInMs: 100_000 })).toMatchObject({ status: 0 });
    const checkIns = reports.filter((report) => report.kind === 'checkin');
    expect(checkIns.map((report) => [report.reason, report.sinceDispatchSeconds])).toEqual([
      ['interval', 120], ['activity_unchanged', 150], ['interval', 270]]);
    expect(checkIns[1]).toMatchObject({ activity: { status: 'running', lastActivitySecondsAgo: 120 } });
    expect(checkIns[1]).not.toHaveProperty('paneTail');
  });

  it('reports a stale waiting marker as a stall once', () => {
    const f = fixture();
    const clock = { now: Date.now() };
    const marker = path.join(f.root, '.nmg-sdlc/handoffs/42-verify.json.waiting');
    runningWorker(f, { slices: 3, clock, onSlice: (slice) => {
      if (slice !== 1) return;
      fs.mkdirSync(path.dirname(marker), { recursive: true });
      fs.writeFileSync(marker, 'npm test\nexpected-minutes: 120\n');
      const old = new Date(clock.now - 3_600_000);
      fs.utimesSync(marker, old, old);
    } });
    const { reports, supervise } = supervisor(f);
    expect(f.execute('#42', { supervise, now: () => clock.now, checkInMs: 600_000 })).toMatchObject({ status: 0 });
    const checkIns = reports.filter((report) => report.kind === 'checkin');
    expect(checkIns).toHaveLength(1);
    expect(checkIns[0]).toMatchObject({ reason: 'waiting_marker_stale',
      waiting: { command: 'npm test', expectedSeconds: 7200, overdueSeconds: 0 },
      activity: { status: 'running' } });
    expect(checkIns[0]).not.toHaveProperty('paneTail');
    expect(checkIns[0].waiting.ageSeconds).toBeGreaterThanOrEqual(3600);
  });

  it('reports a worker without a handoff as long_running at each threshold (#648 AC1)', () => {
    const f = fixture();
    const clock = { now: 0 };
    runningWorker(f, { slices: 10, clock });
    const { reports, supervise } = supervisor(f);
    // 30 s slices, a 600 s interval and a 100 s threshold: long_running at 120 s, 210 s (the 200 s mark) and 300 s.
    expect(f.execute('#42', { supervise, now: () => clock.now, checkInMs: 600_000, longRunningMs: 100_000 }))
      .toMatchObject({ status: 0 });
    const checkIns = reports.filter((report) => report.kind === 'checkin');
    expect(checkIns.map((report) => [report.reason, report.sinceDispatchSeconds])).toEqual([
      ['long_running', 120], ['long_running', 210], ['long_running', 300]]);
    expect(checkIns[0]).toMatchObject({ longRunning: { elapsedSeconds: 120, thresholdSeconds: 100 },
      decisions: ['continue', 'prompt', 'redispatch', 'halt'] });
  });

  it('carries no longRunning field on other check-ins and uses a one-hour default (#648 AC1)', async () => {
    const { LONG_RUNNING_MS, WAITING_CHECK_IN_CAP_MS } = await import('../sdlc-execute.mjs');
    expect([LONG_RUNNING_MS, WAITING_CHECK_IN_CAP_MS]).toEqual([3_600_000, 1_800_000]);
    const f = fixture();
    const clock = { now: 0 };
    runningWorker(f, { slices: 4, clock });
    const { reports, supervise } = supervisor(f);
    expect(f.execute('#42', { supervise, now: () => clock.now, checkInMs: 1000 })).toMatchObject({ status: 0 });
    const checkIns = reports.filter((report) => report.kind === 'checkin');
    expect(checkIns.length).toBeGreaterThanOrEqual(1);
    checkIns.forEach((report) => { expect(report.reason).toBe('interval'); expect(report).not.toHaveProperty('longRunning'); });
  });

  it('doubles the interval check-in wait behind an unchanged waiting marker and resets it when the marker changes (#648 AC2)', () => {
    const f = fixture();
    const clock = { now: Date.now() };
    const marker = path.join(f.root, '.nmg-sdlc/handoffs/42-verify.json.waiting');
    const write = (text) => {
      fs.mkdirSync(path.dirname(marker), { recursive: true });
      fs.writeFileSync(marker, text);
      const at = new Date(clock.now);
      fs.utimesSync(marker, at, at);
    };
    runningWorker(f, { slices: 40, clock, onSlice: (slice) => {
      if (slice === 1) write('build the dataset\nexpected-minutes: 60\n');
      if (slice === 30) write('publish the dataset\nexpected-minutes: 60\n');
    } });
    const { reports, supervise } = supervisor(f);
    // 30 s slices and a 60 s interval. After each `continue` to an interval check-in the wait doubles: 120 s, 240 s,
    // 480 s. The activity check-in at 90 s and the stale-marker check-in at 960 s are not delayed and do not double it.
    // The marker rewritten at 900 s starts over at the configured interval.
    expect(f.execute('#42', { supervise, now: () => clock.now, checkInMs: 60_000 })).toMatchObject({ status: 0 });
    const checkIns = reports.filter((report) => report.kind === 'checkin');
    expect(checkIns.map((report) => [report.reason, report.sinceDispatchSeconds])).toEqual([
      ['interval', 60], ['activity_unchanged', 90], ['interval', 210], ['interval', 450], ['interval', 900],
      ['waiting_marker_stale', 960], ['interval', 1080]]);
    expect(checkIns[4].waiting.command).toBe('publish the dataset');
  });

  it('@SCN004 @SCN005: bounds a declared wait by its expected duration, then prompts the worker to diagnose and resumes interval check-ins (#655 AC4, AC5)', () => {
    const f = fixture();
    const clock = { now: Date.now() };
    const marker = path.join(f.root, '.nmg-sdlc/handoffs/42-verify.json.waiting');
    const write = (text) => {
      fs.mkdirSync(path.dirname(marker), { recursive: true });
      fs.writeFileSync(marker, text);
      const at = new Date(clock.now);
      fs.utimesSync(marker, at, at);
    };
    runningWorker(f, { slices: 34, clock, onSlice: (slice, record) => {
      Object.assign(record, { lastActivityAt: clock.now });
      if (slice === 1) write('run the device gate\nexpected-minutes: 5\n');
      if (slice === 22) write('run the device gate\nexpected-minutes: 10\n');
    } });
    const { reports, supervise } = supervisor(f);
    // 30 s slices and a 60 s interval. The marker written at 30 s expects 5 minutes: inside them the wait doubles
    // (60 s, then 120 s after the stale-marker report at 90 s). At 330 s the marker is 5 minutes old: `wait_overdue`, at
    // once and one time, and the check-ins return to every 60 s. The marker rewritten at 660 s expects 10 minutes, so
    // the doubling starts over.
    expect(f.execute('#42', { supervise, now: () => clock.now, checkInMs: 60_000 })).toMatchObject({ status: 0 });
    const checkIns = reports.filter((report) => report.kind === 'checkin' && report.reason !== 'waiting_marker_stale');
    expect(checkIns.map((report) => [report.reason, report.sinceDispatchSeconds])).toEqual([
      ['interval', 60], ['interval', 210], ['wait_overdue', 330], ['interval', 390], ['interval', 450], ['interval', 510],
      ['interval', 570], ['interval', 630], ['interval', 690], ['interval', 840]]);
    expect(checkIns[1].waiting).toEqual({ command: 'run the device gate', ageSeconds: 180, expectedSeconds: 300, overdueSeconds: 0 });
    expect(checkIns[2]).toMatchObject({ decisions: ['continue', 'prompt', 'redispatch', 'halt'],
      waiting: { command: 'run the device gate', ageSeconds: 300, expectedSeconds: 300, overdueSeconds: 0, workerPrompted: true } });
    expect(checkIns[3].waiting).toEqual({ command: 'run the device gate', ageSeconds: 360, expectedSeconds: 300, overdueSeconds: 60 });
    expect(checkIns[8].waiting).toMatchObject({ ageSeconds: 30, expectedSeconds: 600, overdueSeconds: 0 });
    const diagnose = f.state.appends.filter((entry) => entry.prompt.includes('Diagnose now instead of waiting'));
    expect(diagnose).toHaveLength(1);
    expect(diagnose[0].prompt).toContain('.nmg-sdlc/handoffs/42-verify.json.waiting ("run the device gate") is 5 minutes old and it declared 5 minutes');
    for (const phrase of ['A process that is alive is not evidence of progress', "output or log is still growing",
      'per-case results are still appearing', 'which live process, if any, holds that lock', '`expected-minutes: N`']) {
      expect(diagnose[0].prompt).toContain(phrase);
    }
  });

  it('@SCN004 @SCN005: bounds a marker that declares no expected duration by the check-in interval and reports an undelivered prompt (#655 AC4, AC5)', () => {
    const f = fixture();
    const clock = { now: Date.now() };
    const marker = path.join(f.root, '.nmg-sdlc/handoffs/42-verify.json.waiting');
    f.hooks.onAppend = () => false;
    runningWorker(f, { slices: 8, clock, onSlice: (slice, record) => {
      Object.assign(record, { lastActivityAt: clock.now });
      if (slice !== 1) return;
      fs.mkdirSync(path.dirname(marker), { recursive: true });
      fs.writeFileSync(marker, 'npm test\nexpected-minutes: 0\n');
      const at = new Date(clock.now);
      fs.utimesSync(marker, at, at);
    } });
    const { reports, supervise } = supervisor(f);
    expect(f.execute('#42', { supervise, now: () => clock.now, checkInMs: 60_000 })).toMatchObject({ status: 0 });
    const checkIns = reports.filter((report) => report.kind === 'checkin');
    // No valid expectation: the bound is the 60 s interval, so the wait is overdue at 90 s and is never doubled.
    expect(checkIns.map((report) => [report.reason, report.sinceDispatchSeconds])).toEqual([
      ['interval', 60], ['wait_overdue', 90], ['interval', 150], ['interval', 210]]);
    expect(checkIns[1].waiting).toEqual({ command: 'npm test', ageSeconds: 60, expectedSeconds: null, overdueSeconds: 0, workerPrompted: false });
    expect(f.state.appends[0].prompt).toContain('is 1 minutes old and it declares no expected duration');
  });

  it('caps the doubled wait (#648 AC2)', () => {
    const f = fixture();
    const clock = { now: Date.now() };
    const marker = path.join(f.root, '.nmg-sdlc/handoffs/42-verify.json.waiting');
    runningWorker(f, { slices: 20, clock, onSlice: (slice, record) => {
      // Fresh activity and a fresh marker time keep the stall reports out of this sequence.
      Object.assign(record, { lastActivityAt: clock.now });
      if (slice === 1) { fs.mkdirSync(path.dirname(marker), { recursive: true }); fs.writeFileSync(marker, 'build\nexpected-minutes: 60\n'); }
    } });
    const { reports, supervise } = supervisor(f);
    const result = f.execute('#42', { supervise, now: () => clock.now, checkInMs: 60_000, waitingCheckInCapMs: 150_000 });
    expect(result).toMatchObject({ stderr: '', status: 0 });
    const at = reports.filter((report) => report.kind === 'checkin' && report.reason === 'interval')
      .map((report) => report.sinceDispatchSeconds);
    expect(at.slice(1).map((value, index) => value - at[index])).toEqual([120, 150, 150]);
  });

  it('queues check-in guidance to a busy worker and keeps waiting through it for the handoff', () => {
    const f = fixture();
    const clock = { now: 0 };
    let pending = null;
    runningWorker(f, { slices: 4, clock, onSlice: (slice) => {
      // The worker is mid tool call: the queued guidance lands only when that call finishes.
      if (slice === 3 && pending) { f.state.delivered = pending; pending = null; }
    } });
    f.hooks.onAppend = ({ text }) => { pending = text; return true; };
    const { reports, supervise } = supervisor(f, (report) =>
      (report.kind === 'checkin' && report.reason === 'interval' && !f.state.appends.length
        ? { action: 'prompt', text: 'skip the flaky retry and report the failure' } : null));
    expect(f.execute('#42', { supervise, now: () => clock.now, checkInMs: 30_000 })).toMatchObject({ status: 0 });
    expect(f.state.appends).toHaveLength(1);
    expect(f.state.appends[0]).toEqual({ agentId: f.state.starts[0].agentId, prompt: expect.stringContaining('skip the flaky retry') });
    expect(f.state.appends[0].prompt).toContain('Act on this guidance within the current step');
    expect(f.state.delivered).toBe(f.state.appends[0].prompt);
    expect(f.state.stops).toEqual(f.state.starts.map((entry) => entry.agentId));
    expect(reports.filter((report) => report.kind === 'stage').map((report) => report.stage)).toEqual(['verify', 'deliver']);
    expect(steps(f)).toEqual(['verify', 'deliver']);
  });

  it('re-dispatches a running worker from a check-in with the guidance, stopping it first', () => {
    const f = fixture();
    const clock = { now: 0 };
    // The first verify keeps working through one slice; the re-dispatched one also runs one slice and finishes.
    runningWorker(f, { slices: 1, clock });
    const { reports, supervise } = supervisor(f, (report, index) =>
      (index === 0 ? { action: 'redispatch', text: 'the worker is looping; start verification again' } : null));
    expect(f.execute('#42', { supervise, now: () => clock.now, checkInMs: 30_000 })).toMatchObject({ status: 0 });
    expect(reports[0]).toMatchObject({ kind: 'checkin', stage: 'verify' });
    expect(f.state.stops).toEqual(f.state.starts.map((entry) => entry.agentId));
    expect(f.state.log.slice(0, 3)).toEqual(['spawn:agent-1', 'stop:agent-1', 'spawn:agent-2']);
    expect(steps(f)).toEqual(['verify', 'verify', 'deliver']);
    expect(f.state.prompts[1].prompt).toContain('Supervisor guidance: the worker is looping; start verification again');
  });

  it('halts a running worker from a check-in, stopping it before the halt', () => {
    const f = fixture();
    const clock = { now: 0 };
    runningWorker(f, { slices: 5, clock });
    const { supervise } = supervisor(f, (report) =>
      (report.kind === 'checkin' ? { action: 'halt', text: 'worker is editing unrelated files' } : null));
    // A halted run still prints the time line of the stage run it closed (#681).
    expect(f.execute('#42', { supervise, now: () => clock.now, checkInMs: 30_000 }))
      .toEqual({ status: 1, stdout: '#42: time 30s in 1 stage run — verify:review 30s\n', stderr: 'supervisor_halt: worker is editing unrelated files\n' });
    expect(steps(f)).toEqual(['verify']);
    expect(f.state.stops).toEqual([f.state.starts[0].agentId]);
    expect(fs.existsSync(path.join(f.root, '.nmg-sdlc/controller.lock'))).toBe(false);
  });

  it('accepts a configurable check-in interval in the execute arguments', () => {
    expect(parseArgs('--check-in-seconds 120 #42')).toEqual({ issues: [42], defaultBacklog: false, checkInSeconds: 120 });
    expect(parseArgs('--check-in-seconds 60')).toMatchObject({ checkInSeconds: 60, defaultBacklog: true });
    for (const args of ['--check-in-seconds', '--check-in-seconds 0 #42', '--check-in-seconds 1.5', '--check-in-seconds 86401',
      '--check-in-seconds 60 --check-in-seconds 60']) {
      expect(() => parseArgs(args)).toThrow('Usage: /sdlc-execute [--check-in-seconds N] [#N ...]');
    }
  });

  it('rejects --retain-worker in parseArgs with a usage error that names the removed flag', () => {
    expect(() => parseArgs(['--retain-worker', '#1'])).toThrow('--retain-worker');
    expect(() => parseArgs('#42 --retain-worker')).toThrow('--retain-worker is removed');
  });
});

describe('idle workers, prompt refusals, restart routing and background activity (#546)', () => {
  const steps = (f) => f.state.starts.map((entry) => entry.step);
  const deliver = ({ state }) => { state.merged = true; state.closed = true; return { status: 'passed', next: null }; };
  const intentFile = (f) => path.join(f.root, '.nmg-sdlc/execute/gate-intent/42.json');
  const gateFile = (f) => path.join(f.root, '.nmg-sdlc/verification/42.json');
  const writeGate = (f, { head, generatedAt, ceiling }) => {
    fs.mkdirSync(path.dirname(gateFile(f)), { recursive: true });
    fs.writeFileSync(gateFile(f), JSON.stringify({ schemaVersion: 1, issue: 42, generatedAt,
      identity: { headSha: head }, ceiling, coverage: { complete: true }, results: [] }));
  };
  const supervisor = (f, answer = () => null) => {
    const reports = [];
    const supervise = (report) => {
      reports.push({ ...report, stopsAtReport: [...f.state.stops], startsAtReport: f.state.starts.length });
      return answer(report, reports.length - 1) ?? { action: report.kind === 'stage' ? 'accept' : 'continue' };
    };
    return { reports, supervise };
  };
  // A verify worker that settles without a handoff until `silent` runs out, then passes the gate.
  const verifyWorkerSilentUntil = (f, silent) => {
    let verifications = 0;
    f.setWorker((context) => {
      if (context.step === 'verify' && verifications++ < silent) return { handoff: false };
      if (context.step === 'verify') { context.passGate(); return { status: 'passed', next: 'deliver' }; }
      return deliver(context);
    });
  };

  it('resumes a worker that settles without a handoff through append, and reports the handoff its resumed turn wrote', () => {
    const f = fixture();
    f.setWorker((context) => {
      if (context.step === 'verify') return { handoff: false };
      if (context.step === 'deliver') return deliver(context);
      throw new Error(context.step);
    });
    f.setReminder(({ passGate }) => { passGate(); return { status: 'passed', next: 'deliver' }; });
    const { reports, supervise } = supervisor(f);
    expect(f.execute('#42', { supervise })).toMatchObject({ status: 0 });
    expect(f.state.reminders).toHaveLength(1);
    expect(f.state.waits.some((wait) => wait.until === 'started')).toBe(true);
    const verify = reports.filter((report) => report.kind === 'stage' && report.stage === 'verify');
    expect(verify).toHaveLength(1);
    expect(verify[0]).toMatchObject({ handoffFresh: true, handoff: { status: 'passed' }, workerState: 'idle', promptRefusal: null });
    expect(steps(f)).toEqual(['verify', 'deliver']);
  });

  it('holds the stage report until a tracked background command clears, and reports the commit it landed', () => {
    // A dirty worktree routes the branch to implement first.
    const f = fixture({ dirty: true });
    let landed = false;
    f.setWorker((context) => {
      if (context.step === 'implement') {
        Object.assign(context.record, {
          background: [{ taskId: 'task-1', command: 'npm test', startedAt: 0 }],
          // The commit lands while the settled worker's background command is still tracked.
          onWait: ({ until }) => {
            if (until !== 'started' || landed) return;
            landed = true;
            context.publish('fix: finish #42');
            context.record.background = [];
          },
        });
        return { status: 'passed', next: 'verify' };
      }
      if (context.step === 'verify') { context.passGate(); return { status: 'passed', next: 'deliver' }; }
      return deliver(context);
    });
    const { reports, supervise } = supervisor(f);
    expect(f.execute('#42', { supervise })).toMatchObject({ status: 0 });
    expect(landed).toBe(true);
    const implement = reports.find((report) => report.kind === 'stage' && report.stage === 'implement');
    expect(implement.commits.map((commit) => commit.subject)).toEqual(['fix: finish #42']);
    expect(implement.headAfter).not.toBe(implement.headBefore);
    expect(implement.commits[0].sha).toBe(implement.headAfter);
  });

  it('reports an undelivered prompt as stage_prompt_undelivered, and does not offer prompt on that report', () => {
    const f = fixture();
    verifyWorkerSilentUntil(f, 1);
    f.hooks.onAppend = ({ text }) => !text.includes('supervisor guidance');
    const { reports, supervise } = supervisor(f, (report, index) => {
      if (index === 0) return { action: 'prompt', text: 'rerun the gate' };
      if (index === 1) return { action: 'redispatch', text: 'start over' };
      return null;
    });
    expect(f.execute('#42', { supervise })).toMatchObject({ status: 0 });
    expect(reports[0].decisions).toContain('prompt');
    expect(reports[1]).toMatchObject({ kind: 'stage', promptRefusal: { reasonCode: 'stage_prompt_undelivered' } });
    expect(reports[1].decisions).not.toContain('prompt');
    expect(steps(f)).toEqual(['verify', 'verify', 'deliver']);
  });

  it('reports a prompt the worker never starts a turn for as stage_prompt_not_resumed, within 60 seconds', () => {
    const f = fixture();
    const clock = { now: 0 };
    f.hooks.advance = (ms) => { clock.now += ms; };
    verifyWorkerSilentUntil(f, 1);
    // The guidance is accepted, but the worker stays settled.
    f.hooks.onAppend = ({ text, record }) => {
      if (text.includes('supervisor guidance')) record.status = 'completed';
      return true;
    };
    const { reports, supervise } = supervisor(f, (report, index) => {
      if (index === 0) return { action: 'prompt', text: 'rerun the gate' };
      if (index === 1) return { action: 'redispatch', text: 'start over' };
      return null;
    });
    expect(f.execute('#42', { supervise, now: () => clock.now, checkInMs: 300_000 })).toMatchObject({ status: 0 });
    expect(f.state.appends.filter((entry) => entry.prompt.includes('supervisor guidance'))).toHaveLength(1);
    expect(reports[1]).toMatchObject({ kind: 'stage', promptRefusal: { reasonCode: 'stage_prompt_not_resumed' } });
    expect(reports[1].decisions).not.toContain('prompt');
    expect(steps(f)).toEqual(['verify', 'verify', 'deliver']);
  });

  it('dispatches verify, not implement, after a restart at an unchanged head with a verify intent and an older failed gate', () => {
    const f = fixture();
    const head = git(f.root, 'rev-parse', 'HEAD');
    const dispatchedAt = Date.now();
    fs.mkdirSync(path.dirname(intentFile(f)), { recursive: true });
    fs.writeFileSync(intentFile(f), JSON.stringify({ schemaVersion: 1, issue: 42, head, dispatchedAt }));
    writeGate(f, { head, generatedAt: new Date(dispatchedAt - 60_000).toISOString(), ceiling: 'Fail' });
    f.setWorker((context) => {
      if (context.step === 'verify') { context.passGate(); return { status: 'passed', next: 'deliver' }; }
      if (context.step === 'implement') { context.publish('fix: finish #42'); return { status: 'passed', next: 'verify' }; }
      return deliver(context);
    });
    expect(f.execute('#42')).toMatchObject({ status: 0 });
    expect(steps(f)).toEqual(['verify', 'deliver']);
  });

  it('routes a failed gate to implement once its verify report is accepted, after clearing the verify intent', () => {
    const f = fixture();
    let verifications = 0;
    let intentDuringVerify = null;
    let intentAfterVerify = null;
    f.setWorker((context) => {
      if (context.step === 'verify' && verifications++ === 0) {
        intentDuringVerify = fs.existsSync(intentFile(f));
        writeGate(f, { head: git(f.root, 'rev-parse', 'HEAD'), generatedAt: new Date().toISOString(), ceiling: 'Fail' });
        return { status: 'failed', next: 'implement', reasonCode: 'verification_not_green', summary: 'tests failed', artifacts: [] };
      }
      if (context.step === 'verify') { context.passGate(); return { status: 'passed', next: 'deliver' }; }
      if (context.step === 'implement') {
        intentAfterVerify = fs.existsSync(intentFile(f));
        context.publish('fix: finish #42');
        return { status: 'passed', next: 'verify' };
      }
      return deliver(context);
    });
    const { supervise } = supervisor(f);
    expect(f.execute('#42', { supervise })).toMatchObject({ status: 0 });
    expect(intentDuringVerify).toBe(true);
    expect(intentAfterVerify).toBe(false);
    expect(steps(f)).toEqual(['verify', 'implement', 'verify', 'deliver']);
  });

  it('names a running background command in check-ins, and does not report its unchanged activity as a stall', () => {
    const f = fixture();
    const clock = { now: 0 };
    f.hooks.advance = (ms) => { clock.now += ms; };
    f.setWorker((context) => {
      if (context.step !== 'verify') return deliver(context);
      Object.assign(context.record, {
        status: 'running', slices: 9,
        onSlice: (slice, record) => {
          if (slice !== 1) return;
          Object.assign(record, { lastActivityAt: clock.now,
            background: [{ taskId: 'task-1', command: 'npm run gate', startedAt: clock.now }] });
        },
        onFinish: () => {
          // The background command has finished by the time the worker's turn ends.
          context.record.background = [];
          f.passGate();
          f.writeHandoff('verify', { status: 'passed', next: 'deliver' });
        },
      });
      return { handoff: false };
    });
    const { reports, supervise } = supervisor(f);
    expect(f.execute('#42', { supervise, now: () => clock.now, checkInMs: 100_000 })).toMatchObject({ status: 0 });
    const checkIns = reports.filter((report) => report.kind === 'checkin');
    expect(checkIns.length).toBeGreaterThanOrEqual(1);
    expect(checkIns.map((report) => report.reason)).not.toContain('activity_unchanged');
    expect(checkIns[0].activity.background).toEqual({ command: 'npm run gate', elapsedSeconds: expect.any(Number) });
    expect(checkIns[0].activity.background.elapsedSeconds).toBeGreaterThan(0);
  });
});

// #574: a settled worker's tracked background commands are reconciled against the host's in-flight list at each
// stop event, so the settle wait returns without the worker taking another turn.
describe('a finished worker\'s exited background commands (#574)', () => {
  const steps = (f) => f.state.starts.map((entry) => entry.step);
  const supervise = (report) => ({ action: report.kind === 'stage' ? 'accept' : 'continue' });
  // A verify worker that passes its gate and writes its handoff, settled, with one tracked background command; at
  // each of its settle waits, `stopEvent(n)` returns the stop event's in-flight list the hooks module reconciles.
  const settledWithBackground = (f, stopEvent) => {
    const seen = { pauses: 0, listedAtStage: null };
    f.setWorker((context) => {
      if (context.step === 'deliver') { context.state.merged = true; context.state.closed = true; return { status: 'passed', next: null }; }
      context.passGate();
      Object.assign(context.record, {
        background: [{ taskId: 'task-1', command: 'npm run gate', startedAt: 0 }],
        onWait: ({ until }, record) => {
          if (until !== 'started') return;
          seen.pauses += 1;
          Object.assign(record, reconcileBackground(record, stopEvent(seen.pauses), seen.pauses));
        },
      });
      return { status: 'passed', next: 'deliver' };
    });
    return seen;
  };

  it('@SCN001 routes the next step once the stop event no longer lists the exited command, with no further worker turn', () => {
    const f = fixture();
    // The command has exited: the next stop event reports nothing in flight.
    const seen = settledWithBackground(f, () => []);
    expect(f.execute('#42', { supervise })).toMatchObject({ status: 0 });
    expect(seen.pauses).toBe(1);
    expect(f.state.appends).toEqual([]);
    expect(f.state.reminders).toEqual([]);
    expect(steps(f)).toEqual(['verify', 'deliver']);
  });

  it('@SCN001 the hooks module reconciles stage workers at subagent and main-loop stops, passing each stop through', () => {
    const source = fs.readFileSync(path.join(packageRoot, 'hooks/register.ts'), 'utf8');
    expect(source).toMatch(/on\('classic\.SubagentStop', async \(\$, e, next\) => \{\n\s+await reconcileWorker\(\$, e\.agent_id, e\.background_tasks\)\n\s+return next\(e\)/);
    // The main loop's stop reconciles before the headless hold decides the outcome, which reconciliation never changes.
    expect(source).toMatch(/on\('classic\.Stop', async \(\$, e, next\) => \{\n\s+await reconcileSettledWorkers\(\$, e\.background_tasks\)\n\s+const hold = await headlessHoldNotice\(\$\)\n\s+return hold === null \? next\(e\) : \{ block: hold \}/);
    expect(source.match(/on\('classic\.Stop'/g)).toHaveLength(1);
    // The main loop's stop reconciles only settled workers, all at once, keeping commands started after its list.
    expect(source).toMatch(/if \(since !== undefined && !SETTLED_AGENT_STATUSES\.includes\(record\.status\)\) return/);
    expect(source).toContain('reconcileBackground(record, inFlight, await $.clock.now(), since)');
    expect(source).toContain('Promise.all([...workers.keys()].map((agentId) => reconcileWorker($, agentId, inFlight, since)))');
    // An unchanged or missing record is never written.
    expect(source).toContain('if (reconciled !== record) await writeJsonFile($, path, reconciled)');
    expect(source).not.toMatch(/from 'node:/);
  });

  it('@SCN002 keeps waiting while the command is still listed in flight, and routes only after it is removed', () => {
    const f = fixture();
    // Two stops list the command, one stop reports no list at all, then the command exits.
    const events = [[{ id: 'task-1', type: 'shell', status: 'running' }], [{ id: 'task-1' }, { id: 'task-9' }], undefined, []];
    const seen = settledWithBackground(f, (n) => events[n - 1]);
    expect(f.execute('#42', { supervise })).toMatchObject({ status: 0 });
    expect(seen.pauses).toBe(4);
    expect(f.state.appends).toEqual([]);
    expect(steps(f)).toEqual(['verify', 'deliver']);
  });

  it('@SCN002 a listed command is kept, and a stop without a list leaves the record unchanged', () => {
    const record = { agentId: 'a', background: [{ taskId: 'task-1' }, { taskId: 'task-2' }], updatedAt: 1 };
    expect(reconcileBackground(record, [{ id: 'task-1' }, { id: 'task-2' }], 5)).toBe(record);
    expect(reconcileBackground(record, undefined, 5)).toBe(record);
    expect(reconcileBackground(record, [{ id: 'task-2' }], 5)).toEqual({ ...record, background: [{ taskId: 'task-2' }], updatedAt: 5 });
    // A command started at or after the list was taken is still running, though the list cannot name it.
    const late = { ...record, background: [{ taskId: 'task-1', startedAt: 3 }, { taskId: 'task-2', startedAt: 7 }] };
    expect(reconcileBackground(late, [], 9, 7)).toEqual({ ...late, background: [{ taskId: 'task-2', startedAt: 7 }], updatedAt: 9 });
    expect(reconcileBackground(late, [], 9, 3)).toBe(late);
  });
});

describe('stage budgets and over_budget check-ins (#681)', () => {
  const deliver = ({ state }) => { state.merged = true; state.closed = true; return { status: 'passed', next: null }; };
  const historyFile = (f) => path.resolve(f.root, git(f.root, 'rev-parse', '--git-common-dir'), 'nmg-sdlc', 'stage-durations.json');
  // Seeds the stage-duration history with the seconds each earlier stage run took, per stage label.
  const seed = (f, stages) => {
    fs.mkdirSync(path.dirname(historyFile(f)), { recursive: true });
    fs.writeFileSync(historyFile(f), JSON.stringify({ schemaVersion: 1, stages: Object.fromEntries(Object.entries(stages)
      .map(([label, seconds]) => [label, seconds.map((second, index) => ({ ms: second * 1000, issue: 41, at: index }))])) }));
  };
  const recorded = (f) => JSON.parse(fs.readFileSync(historyFile(f), 'utf8')).stages;
  // Records every report; `answer(report)` returns a decision, and the default accepts stage reports and continues check-ins.
  const supervisor = (answer = () => null) => {
    const reports = [];
    const supervise = (report) => {
      reports.push(report);
      return answer(report) ?? { action: report.kind === 'stage' ? 'accept' : 'continue' };
    };
    return { reports, supervise };
  };
  // An implement worker that runs `slices` 30 s slices of the controller's clock, then hands back passed. `onSlice(n)`
  // runs after slice n, to add work time the slices do not model.
  const timedImplement = (f, { clock, slices, onSlice = () => {} }) => {
    f.hooks.advance = (ms) => { clock.now += ms; };
    f.setWorker((context) => {
      if (context.step === 'implement') {
        Object.assign(context.record, { status: 'running', slices, onSlice,
          onFinish: () => { f.publish('fix: finish #42'); f.writeHandoff('implement', { status: 'passed', next: 'verify' }); } });
        return { handoff: false };
      }
      if (context.step === 'verify') { context.passGate(); return { status: 'passed', next: 'deliver' }; }
      return deliver(context);
    });
  };

  it('@SCN002 records only the handed-back stage runs of at least a second, and the time line still names every run (#681 AC1, AC2)', () => {
    const f = fixture({ dirty: true });
    const clock = { now: 0 };
    f.hooks.advance = (ms) => { clock.now += ms; };
    let implementRuns = 0;
    f.setWorker((context) => {
      if (context.step === 'implement') {
        implementRuns += 1;
        // The first implement run hands back after 120 s; the second runs until the supervisor halts it at 300 s.
        Object.assign(context.record, { status: 'running', slices: implementRuns === 1 ? 4 : 10,
          onFinish: () => { f.publish('fix: finish #42'); f.writeHandoff('implement', { status: 'passed', next: 'verify' }); } });
        return { handoff: false };
      }
      if (context.step === 'verify') {
        // The review hands back failed after 40 s: one 30 s slice and 10 s of its own work.
        Object.assign(context.record, { status: 'running', slices: 1, onSlice: () => { clock.now += 10_000; },
          onFinish: () => f.writeHandoff('verify', { status: 'failed', next: 'implement', reasonCode: 'review_findings', summary: 'a finding', artifacts: [] }) });
        return { handoff: false };
      }
      return deliver(context);
    });
    const { supervise } = supervisor((report) => (report.kind === 'checkin' ? { action: 'halt', text: 'stop the run' } : null));
    const result = f.execute('#42', { supervise, now: () => clock.now, checkInMs: 300_000 });

    expect(result).toMatchObject({ status: 1, stderr: 'supervisor_halt: stop the run\n' });
    expect(result.stdout).toMatch(/^#42: time 7m40s in 3 stage runs — implement 2m00s, verify:review 40s, implement 5m00s$/m);
    // The halted run is not recorded; the two handed-back runs of at least a second are.
    expect(recorded(f)).toEqual({
      implement: [{ ms: 120_000, issue: 42, at: expect.any(Number) }],
      'verify:review': [{ ms: 40_000, issue: 42, at: expect.any(Number) }],
    });
  });

  it('@SCN004 checks in once when a stage run passes its budget, and not again after continue (#681 AC4, FR1)', () => {
    const f = fixture({ dirty: true });
    seed(f, { implement: [100, 100, 100] });
    const clock = { now: 0 };
    // Thirty-second slices reach the 150 s threshold at the fifth; the worker then runs 600 s more before it hands back.
    timedImplement(f, { clock, slices: 25 });
    const { reports, supervise } = supervisor();

    expect(f.execute('#42', { supervise, now: () => clock.now, checkInMs: 3_600_000 })).toMatchObject({ status: 0 });
    const checkIns = reports.filter((report) => report.kind === 'checkin');
    expect(checkIns).toHaveLength(1);
    expect(checkIns[0]).toMatchObject({ reason: 'over_budget', stage: 'implement', sinceDispatchSeconds: 150,
      budget: { expectedSeconds: 100, thresholdSeconds: 150, elapsedSeconds: 150 }, decisions: ['continue', 'prompt', 'redispatch', 'halt'] });
  });

  it('@SCN005 with fewer than three recorded runs no budget applies and check-ins are as before (#681 AC5)', () => {
    const quiet = fixture({ dirty: true });
    seed(quiet, { implement: [100, 100] });
    const quietClock = { now: 0 };
    // 290 s: the ninth slice adds 20 s of work, so the run ends before the 300 s interval is due.
    timedImplement(quiet, { clock: quietClock, slices: 9, onSlice: (n) => { if (n === 9) quietClock.now += 20_000; } });
    const quietReports = supervisor();
    expect(quiet.execute('#42', { supervise: quietReports.supervise, now: () => quietClock.now, checkInMs: 300_000 })).toMatchObject({ status: 0 });
    expect(quietReports.reports.filter((report) => report.kind === 'checkin')).toEqual([]);

    const timed = fixture({ dirty: true });
    seed(timed, { implement: [100, 100] });
    const clock = { now: 0 };
    // 310 s: the tenth slice adds 10 s, so the 300 s interval is reached once, as an interval check-in with no budget.
    timedImplement(timed, { clock, slices: 10, onSlice: (n) => { if (n === 10) clock.now += 10_000; } });
    const { reports, supervise } = supervisor();
    expect(timed.execute('#42', { supervise, now: () => clock.now, checkInMs: 300_000 })).toMatchObject({ status: 0 });
    const checkIns = reports.filter((report) => report.kind === 'checkin');
    expect(checkIns).toHaveLength(1);
    expect(checkIns[0]).toMatchObject({ reason: 'interval', sinceDispatchSeconds: 310 });
    expect(checkIns[0]).not.toHaveProperty('budget');
  });

  it('@SCN006 a long_running report that falls at the first over-budget check carries the budget, and no over_budget follows (#681 AC6)', () => {
    const f = fixture({ dirty: true });
    seed(f, { implement: [2400, 2400, 2400] });
    const clock = { now: 0 };
    // The worker is first checked at 3600 s, where the one-hour long-running threshold and the 1.5 x 2400 s budget meet.
    // An hour of 30 s slices is more waits than the fixture allows between resets, so each slice clears its count.
    timedImplement(f, { clock, slices: 120, onSlice: () => { f.state.waits.length = 0; } });
    const { reports, supervise } = supervisor();

    expect(f.execute('#42', { supervise, now: () => clock.now, checkInMs: 100_000_000 })).toMatchObject({ status: 0 });
    const checkIns = reports.filter((report) => report.kind === 'checkin');
    expect(checkIns).toHaveLength(1);
    expect(checkIns[0]).toMatchObject({ reason: 'long_running', longRunning: { elapsedSeconds: 3600, thresholdSeconds: 3600 },
      budget: { expectedSeconds: 2400, thresholdSeconds: 3600, elapsedSeconds: 3600 } });
  });
});
