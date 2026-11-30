import { afterEach, describe, expect, it } from '@jest/globals';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { closingReport } from '../sdlc-closing-report.mjs';

const SPEC = 'specs/42-report-closing-evidence';
const tempDirs = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

const REQUIREMENTS = `**Issue**: #42
**Status**: Approved

## Acceptance Criteria

### AC1: First criterion

The first behavior.

### AC2: Second criterion

The second behavior.

### AC3: Third criterion

The third behavior.
`;

const REVIEW = {
  schemaVersion: 1,
  issue: 42,
  rows: [
    { id: 'AC1', kind: 'acceptance', title: 'First criterion', verdict: 'pass', evidence: 'scenario 1 in a.test.mjs' },
    { id: 'AC2', kind: 'acceptance', title: 'Second criterion', verdict: null, evidence: '' },
    { id: 'AC3', kind: 'acceptance', title: 'Third criterion', verdict: null, evidence: '' },
  ],
  findings: [],
  lenses: [],
};

const VERIFICATION_REPORT = `# Verification Report

## Acceptance Criteria Verification

| AC | Description | Status | Evidence |
|----|-------------|--------|----------|
| AC1 | First criterion | Pass | \`scripts/a.mjs\` |
| AC2 | Second criterion | Pass | check ci/build |
| AC3 | Third criterion | Fail | not yet |

## Task Completion
`;

const GATE = {
  schemaVersion: 1,
  issue: 42,
  results: [
    { id: 'repository.tests', effectiveStatus: 'passed' },
    { id: 'repository.nmg-sdlc-smoke', effectiveStatus: 'skipped' },
    { id: 'repository.exercise', effectiveStatus: 'incomplete' },
  ],
};

// A delivered checkout for issue 42 with its spec, review record, verification report and gate artifact.
function deliveredCheckout({ requirements = REQUIREMENTS, design = '# Design\n' } = {}) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'closing-report-'));
  tempDirs.push(cwd);
  const spec = path.join(cwd, SPEC);
  fs.mkdirSync(spec, { recursive: true });
  fs.writeFileSync(path.join(spec, 'requirements.md'), requirements);
  fs.writeFileSync(path.join(spec, 'design.md'), design);
  fs.writeFileSync(path.join(spec, 'tasks.md'), '# Tasks\n');
  fs.writeFileSync(path.join(spec, 'feature.gherkin'), 'Feature: closing report\n');
  fs.writeFileSync(path.join(spec, 'verification-report.md'), VERIFICATION_REPORT);
  const verification = path.join(cwd, '.nmg-sdlc', 'verification');
  fs.mkdirSync(verification, { recursive: true });
  fs.writeFileSync(path.join(verification, '42-review.json'), JSON.stringify(REVIEW));
  fs.writeFileSync(path.join(verification, '42.json'), JSON.stringify(GATE));
  return cwd;
}

// A fake `gh issue view` that answers the body and the state of each referenced issue.
function fakeGh({ body = '', states = {}, pulls = [], fail = () => false } = {}) {
  return (command, args) => {
    if (command !== 'gh' || args[0] !== 'issue' || args[1] !== 'view') throw new Error(`unexpected command: ${command} ${args.join(' ')}`);
    if (fail(args)) return { status: 1, stdout: '', stderr: 'fixture lookup failed' };
    if (args[4] === 'body') return { status: 0, stdout: JSON.stringify({ body }), stderr: '' };
    const number = Number(args[2]);
    const kind = pulls.includes(number) ? 'pull' : 'issues';
    return { status: 0, stdout: JSON.stringify({ number, state: states[number] ?? 'OPEN', url: `https://github.com/example/repo/${kind}/${number}` }), stderr: '' };
  };
}

describe('closingReport', () => {
  it('@SCN001 lists each acceptance criterion with its evidence (#659 AC1)', () => {
    const cwd = deliveredCheckout();
    const lines = closingReport({ cwd, issue: 42, run: fakeGh() });
    expect(lines.filter((line) => /^#42: AC\d+ /.test(line))).toEqual([
      '#42: AC1 First criterion — scenario 1 in a.test.mjs',
      '#42: AC2 Second criterion — check ci/build',
      '#42: AC3 Third criterion — not verified',
    ]);
  });

  it('@SCN002 names the registered validations that did not run (#659 AC2)', () => {
    const cwd = deliveredCheckout();
    const lines = closingReport({ cwd, issue: 42, run: fakeGh() });
    expect(lines).toContain('#42: validations not run: repository.nmg-sdlc-smoke (skipped), repository.exercise (incomplete)');
  });

  it('@SCN003 lists referenced issues that are still open, excluding the delivered issue (#659 AC3)', () => {
    const cwd = deliveredCheckout({ requirements: `${REQUIREMENTS}\nDepends on #7, #9 and #42.\n` });
    // #15 is an open pull request, which is not a related issue.
    const run = fakeGh({ body: 'Follows #12 and #15 in colour #1e1e1e.', states: { 7: 'OPEN', 9: 'CLOSED', 12: 'OPEN', 15: 'OPEN' }, pulls: [15] });
    const lines = closingReport({ cwd, issue: 42, run });
    expect(lines).toContain('#42: open related issues: #7, #12');
  });

  it.each([
    ['spec directory', 'acceptance criteria', (cwd) => fs.rmSync(path.join(cwd, SPEC), { recursive: true, force: true }), fakeGh()],
    ['review record and verification report', 'acceptance evidence', (cwd) => {
      fs.rmSync(path.join(cwd, '.nmg-sdlc', 'verification', '42-review.json'));
      fs.rmSync(path.join(cwd, SPEC, 'verification-report.md'));
    }, fakeGh()],
    ['gate artifact', 'verification artifact', (cwd) => fs.rmSync(path.join(cwd, '.nmg-sdlc', 'verification', '42.json')), fakeGh()],
    ['gh issue view lookup', 'related issues', () => {}, fakeGh({ body: 'Follows #12.', fail: (args) => args[2] === '12' })],
  ])('@SCN005 reports an unreadable %s without blocking delivery (#659 AC5)', (source, part, damage, run) => {
    const cwd = deliveredCheckout();
    damage(cwd);
    let lines;
    expect(() => { lines = closingReport({ cwd, issue: 42, run }); }).not.toThrow();
    expect(lines).toContain(`#42: closing report: ${part} could not be read`);
  });
});
