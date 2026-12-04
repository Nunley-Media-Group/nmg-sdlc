import { afterEach, describe, expect, it } from '@jest/globals';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { nonPassingResults } from '../sdlc-execute.mjs';
import { routineDecision } from '../sdlc-execute-routine.mjs';

const tempDirs = [];
afterEach(() => {
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

// A passed, fresh stage report that no routine condition holds back (#682).
const stageReport = (stage = 'implement') => ({ kind: 'stage', issue: 42, stage, worker: stage, agentId: 'agent-1',
  commits: [], changedPaths: [], outsideSpecPaths: [], failureHistory: [], handoffFresh: true,
  handoff: { status: 'passed', next: 'verify' }, workerState: 'idle', headBefore: 'a'.repeat(40), headAfter: 'b'.repeat(40),
  gate: stage === 'verify' ? 'pass' : 'unavailable', promptRefusal: null,
  ...(stage === 'verify' ? { verification: { report: 'specs/42-example/verification-report.md',
    readiness: { status: 'pass', reasonCode: null, gaps: [] }, issues: [], nonPassing: [] } } : {}),
  decisions: ['accept', 'prompt', 'redispatch', 'halt'] });
// A verify stage report whose nonPassing list is `nonPassing`.
const verifyWith = (nonPassing) => {
  const report = stageReport('verify');
  report.verification.nonPassing = nonPassing;
  return report;
};
// An interval check-in with new activity, no waiting marker and no budget (#682).
const checkIn = () => ({ kind: 'checkin', issue: 42, stage: 'implement', worker: 'implement', agentId: 'agent-1',
  commits: [], changedPaths: [], outsideSpecPaths: [], failureHistory: [], reason: 'interval', activityChanged: true,
  overBudget: false, waiting: null, sinceDispatchSeconds: 300, activity: { status: 'running' },
  decisions: ['continue', 'prompt', 'redispatch', 'halt'] });
// A project root whose gate artifact is `artifact` (or no artifact at all when null).
function projectWithGate(artifact) {
  const cwd = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sdlc-routine-')));
  tempDirs.push(cwd);
  if (artifact) {
    fs.mkdirSync(path.join(cwd, '.nmg-sdlc', 'verification'), { recursive: true });
    fs.writeFileSync(path.join(cwd, '.nmg-sdlc', 'verification', '42.json'),
      JSON.stringify({ schemaVersion: 1, issue: 42, ...artifact }));
  }
  return cwd;
}

describe('routine stage reports and check-ins (#682)', () => {
  it('@SCN002 an otherwise routine implement or verify stage report, and an interval check-in, are routine (#682 AC1, AC2)', () => {
    expect(routineDecision(stageReport('implement'))).toBe('accept');
    expect(routineDecision(stageReport('verify'))).toBe('accept');
    expect(routineDecision(checkIn())).toBe('continue');
    expect(routineDecision({ ...checkIn(), waiting: { command: 'npm test', ageSeconds: 60, expectedSeconds: 600, overdueSeconds: 0 } }))
      .toBe('continue');
  });

  it.each([
    { stage: 'implement', condition: 'handoffFresh is false', mutate: (r) => { r.handoffFresh = false; } },
    { stage: 'implement', condition: 'the handoff status is failed', mutate: (r) => { r.handoff = { status: 'failed', next: null }; } },
    { stage: 'verify', condition: 'escalation is an object', mutate: (r) => { r.escalation = { reason: 'selection' }; } },
    { stage: 'implement', condition: 'promptRefusal is an object', mutate: (r) => { r.promptRefusal = { reasonCode: 'stage_prompt_undelivered' }; } },
    { stage: 'implement', condition: 'overlaps has one entry', mutate: (r) => { r.overlaps = [{ issue: 7 }]; } },
    { stage: 'implement', condition: 'outsideSpecPaths has one path', mutate: (r) => { r.outsideSpecPaths = ['scripts/x.mjs']; } },
    { stage: 'implement', condition: 'unreadable is true', mutate: (r) => { r.unreadable = true; } },
    { stage: 'implement', condition: 'accept is not in decisions', mutate: (r) => { r.decisions = ['prompt', 'redispatch', 'halt']; } },
    { stage: 'verify', condition: 'gate is not_green', mutate: (r) => { r.gate = 'not_green'; } },
    { stage: 'verify', condition: 'verification.readiness has one gap', mutate: (r) => { r.verification.readiness.gaps = ['AC1']; } },
    { stage: 'verify', condition: 'verification.readiness is null', mutate: (r) => { r.verification.readiness = null; } },
    { stage: 'verify', condition: 'verification.nonPassing has one entry', mutate: (r) => { r.verification.nonPassing = [{ id: 'repository.tests', effectiveStatus: 'failed' }]; } },
    { stage: 'verify', condition: 'verification.nonPassing is null', mutate: (r) => { r.verification.nonPassing = null; } },
  ])('@SCN002 an otherwise routine $stage stage report is not routine when $condition (#682 AC1, AC3)', ({ stage, mutate }) => {
    const report = stageReport(stage);
    mutate(report);
    expect(routineDecision(report)).toBeNull();
  });

  it.each([
    { condition: 'the reason is activity_unchanged', mutate: (r) => { r.reason = 'activity_unchanged'; } },
    { condition: 'the reason is over_budget', mutate: (r) => { r.reason = 'over_budget'; } },
    { condition: 'the reason is long_running', mutate: (r) => { r.reason = 'long_running'; } },
    { condition: 'the reason is wait_overdue', mutate: (r) => { r.reason = 'wait_overdue'; } },
    { condition: 'activityChanged is false', mutate: (r) => { r.activityChanged = false; } },
    { condition: 'waiting.overdueSeconds is 30', mutate: (r) => { r.waiting = { command: 'npm test', ageSeconds: 900, expectedSeconds: 600, overdueSeconds: 30 }; } },
    { condition: 'overBudget is true', mutate: (r) => { r.overBudget = true; } },
    { condition: 'continue is not in decisions', mutate: (r) => { r.decisions = ['prompt', 'redispatch', 'halt']; } },
    { condition: 'the report is neither a stage report nor a check-in', mutate: (r) => { r.kind = 'other'; } },
  ])('@SCN004 an interval check-in is not routine when $condition (#682 AC2, AC3)', ({ mutate }) => {
    const report = checkIn();
    mutate(report);
    expect(routineDecision(report)).toBeNull();
  });

  it('@SCN006 leaves other-tier skips out of the non-passing list, so an otherwise routine verify report is accepted (#682 AC4)', () => {
    const preMerge = projectWithGate({ tier: 'pre-merge', results: [
      { id: 'repository.tests', tier: 'change', required: true, applicable: true, effectiveStatus: 'passed' },
      { id: 'repository.tests.full', tier: 'full', required: true, applicable: false, effectiveStatus: 'skipped' },
      { id: 'repository.nmg-sdlc-smoke.full', tier: 'full', required: true, applicable: false, effectiveStatus: 'skipped' },
    ] });
    expect(nonPassingResults(preMerge, 42)).toEqual([]);
    expect(routineDecision(verifyWith(nonPassingResults(preMerge, 42)))).toBe('accept');

    // A full gate leaves out the change-tier rows it does not run, and keeps every other non-passing result.
    const full = projectWithGate({ tier: 'full', results: [
      { id: 'repository.tests', tier: 'change', required: true, applicable: false, effectiveStatus: 'skipped' },
      { id: 'repository.nmg-sdlc-smoke.full', tier: 'full', required: true, applicable: true, effectiveStatus: 'failed' },
    ] });
    expect(nonPassingResults(full, 42)).toEqual([{ id: 'repository.nmg-sdlc-smoke.full', effectiveStatus: 'failed' }]);
  });

  it('@SCN006 lists a change-tier result skipped by its when condition, so the verify report is not routine (#682 AC4)', () => {
    const cwd = projectWithGate({ tier: 'pre-merge', results: [
      { id: 'repository.tests', tier: 'change', required: true, applicable: false, effectiveStatus: 'skipped' },
    ] });
    const nonPassing = nonPassingResults(cwd, 42);
    expect(nonPassing).toEqual([{ id: 'repository.tests', effectiveStatus: 'skipped' }]);
    expect(routineDecision(verifyWith(nonPassing))).toBeNull();
  });

  it('@SCN006 gives a null non-passing list, and no routine verify report, when the gate artifact cannot be read or is malformed (#682 AC4)', () => {
    expect(nonPassingResults(projectWithGate(null), 42)).toBeNull();
    expect(routineDecision(verifyWith(null))).toBeNull();
    // A result without a status is malformed evidence, not a passing result.
    expect(nonPassingResults(projectWithGate({ tier: 'pre-merge', results: [{ id: 'repository.tests' }] }), 42)).toBeNull();
  });

  it('@SCN008 names the auto-accepted and auto-continued lines in the execute workflow and README, and says every other report still needs decide (#682 FR3)', () => {
    const workflow = fs.readFileSync(new URL('../../workflows/execute/WORKFLOW.md', import.meta.url), 'utf8');
    const readme = fs.readFileSync(new URL('../../README.md', import.meta.url), 'utf8');
    for (const doc of [workflow, readme]) {
      expect(doc).toContain('#N: auto-accepted');
      expect(doc).toContain('#N: auto-continued');
      expect(doc).toContain('every other report still needs `decide`');
    }
    expect(workflow).toContain('`auto: true`');
  });
});
