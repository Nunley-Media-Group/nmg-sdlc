import { describe, expect, it } from '@jest/globals';
import fs from 'node:fs';
import path from 'node:path';
import { fixture } from '../__fixtures__/sdlc-execute-fixture.mjs';

describe('stage time budgets under supervision (#681)', () => {
  const deliver = ({ state }) => { state.merged = true; state.closed = true; return { status: 'passed', next: null }; };
  // Writes the stage-duration history the controller reads at dispatch: `{ label: [seconds, …] }`.
  const history = (f, stages) => {
    const entries = Object.fromEntries(Object.entries(stages).map(([label, seconds]) => [label,
      seconds.map((value) => ({ ms: value * 1000, issue: 42, at: 0 }))]));
    fs.mkdirSync(path.join(f.root, '.git/nmg-sdlc'), { recursive: true });
    fs.writeFileSync(path.join(f.root, '.git/nmg-sdlc/stage-durations.json'), `${JSON.stringify({ schemaVersion: 1, stages: entries })}\n`);
  };
  const durations = (f) => JSON.parse(fs.readFileSync(path.join(f.root, '.git/nmg-sdlc/stage-durations.json'), 'utf8')).stages;
  // A stage worker that runs for exactly `seconds` on the injected clock, in the controller's slices, reporting progress
  // at each slice, then ends its turn with `finish`. The fixture stops a controller after 60 waits as a loop guard; the
  // clock bounds these runs instead, so each slice clears that log and an hour-long run takes its 30 s slices.
  const runFor = (f, clock, record, seconds, finish) => {
    const endAt = clock.now + seconds * 1000;
    f.hooks.advance = (ms) => { clock.now = Math.min(clock.now + ms, endAt); };
    Object.assign(record, {
      status: 'running',
      slices: Number.MAX_SAFE_INTEGER,
      onSlice: (_, current) => {
        f.state.waits.length = 0;
        current.lastActivityAt = clock.now;
        if (clock.now >= endAt) current.slices = 0;
      },
      onFinish: finish,
    });
  };
  const implementFor = (f, clock, record, seconds) => runFor(f, clock, record, seconds, () => {
    fs.writeFileSync(path.join(f.root, 'helper.py'), `def helper(): return ${seconds}\n`);
    f.publish('feat: implement #42');
    f.writeHandoff('implement', { status: 'passed', next: 'verify' });
  });
  const checkInsOf = (reports) => reports.filter((report) => report.kind === 'checkin');
  const supervisorWith = (checkIn) => {
    const reports = [];
    const supervise = (report) => {
      reports.push(report);
      return report.kind === 'stage' ? { action: 'accept' } : checkIn(report);
    };
    return { reports, supervise };
  };

  it('@SCN002 records only handed-back stage runs of a second or more, and still times a halted run', () => {
    const f = fixture({ dirty: true });
    const clock = { now: 0 };
    let implementRuns = 0;
    f.setWorker((context) => {
      if (context.step === 'implement') {
        implementRuns += 1;
        if (implementRuns === 1) implementFor(f, clock, context.record, 120);
        // The second implement run is halted by the supervisor at its first check-in, 300 s after dispatch.
        else runFor(f, clock, context.record, 600, () => {});
        return { handoff: false };
      }
      if (context.step === 'verify') {
        // The review hands back a failure after 40 s, so the branch goes back to implement.
        runFor(f, clock, context.record, 40, () => f.writeHandoff('verify', { status: 'failed', phase: 'review',
          reasonCode: 'review_findings', summary: 'the review found a defect' }));
        return { handoff: false };
      }
      return deliver(context);
    });
    const { supervise } = supervisorWith(() => ({ action: 'halt', text: 'worker stalled' }));
    const result = f.execute('#42', { supervise, now: () => clock.now });

    expect(result).toMatchObject({ status: 1, stderr: 'supervisor_halt: worker stalled\n' });
    expect(result.stdout).toContain('#42: time 7m40s in 3 stage runs — implement 2m00s, verify:review 40s, implement 5m00s');
    expect(durations(f)).toEqual({
      implement: [{ ms: 120_000, issue: 42, at: expect.any(Number) }],
      'verify:review': [{ ms: 40_000, issue: 42, at: expect.any(Number) }],
    });
  });

  it('@SCN004 checks a stage in on once with over_budget past its budget, whatever the interval', () => {
    const f = fixture({ dirty: true });
    history(f, { implement: [100, 100, 100] });
    const clock = { now: 0 };
    f.setWorker((context) => {
      if (context.step === 'implement') {
        implementFor(f, clock, context.record, 750);
        return { handoff: false };
      }
      if (context.step === 'verify') { context.passGate(); return { status: 'passed', next: 'deliver' }; }
      return deliver(context);
    });
    const { reports, supervise } = supervisorWith(() => ({ action: 'continue' }));
    expect(f.execute('#42', { supervise, now: () => clock.now, checkInMs: 3_600_000 })).toMatchObject({ status: 0 });

    const checkIns = checkInsOf(reports);
    expect(checkIns.filter((report) => report.reason === 'over_budget')).toHaveLength(1);
    expect(checkIns[0]).toMatchObject({ reason: 'over_budget', sinceDispatchSeconds: 150,
      budget: { expectedSeconds: 100, thresholdSeconds: 150 } });
    expect(checkIns[0].budget.elapsedSeconds).toBeGreaterThanOrEqual(150);
    expect(checkIns.map((report) => report.reason)).toEqual(['over_budget']);
  });

  it.each([
    [290, []],
    [310, ['interval']],
  ])('@SCN005 applies no budget with too little history and checks in as before, when the worker runs %i seconds', (seconds, reasons) => {
    const f = fixture({ dirty: true });
    history(f, { implement: [100, 100] });
    const clock = { now: 0 };
    f.setWorker((context) => {
      if (context.step === 'implement') {
        implementFor(f, clock, context.record, seconds);
        return { handoff: false };
      }
      if (context.step === 'verify') { context.passGate(); return { status: 'passed', next: 'deliver' }; }
      return deliver(context);
    });
    const { reports, supervise } = supervisorWith(() => ({ action: 'continue' }));
    expect(f.execute('#42', { supervise, now: () => clock.now, checkInMs: 300_000 })).toMatchObject({ status: 0 });

    const checkIns = checkInsOf(reports);
    expect(checkIns.map((report) => report.reason)).toEqual(reasons);
    checkIns.forEach((report) => expect(report).not.toHaveProperty('budget'));
  });

  it('@SCN006 carries the budget in a coinciding long_running report and sends no over_budget after it', () => {
    const f = fixture({ dirty: true });
    history(f, { implement: [2400, 2400, 2400] });
    const clock = { now: 0 };
    f.setWorker((context) => {
      if (context.step === 'implement') {
        implementFor(f, clock, context.record, 3600);
        return { handoff: false };
      }
      if (context.step === 'verify') { context.passGate(); return { status: 'passed', next: 'deliver' }; }
      return deliver(context);
    });
    const { reports, supervise } = supervisorWith(() => ({ action: 'continue' }));
    expect(f.execute('#42', { supervise, now: () => clock.now, checkInMs: 3_600_000 })).toMatchObject({ status: 0 });

    const checkIns = checkInsOf(reports);
    expect(checkIns).toHaveLength(1);
    expect(checkIns[0]).toMatchObject({ reason: 'long_running', sinceDispatchSeconds: 3600,
      longRunning: { elapsedSeconds: 3600, thresholdSeconds: 3600 }, budget: { expectedSeconds: 2400, thresholdSeconds: 3600 } });
  });
});
