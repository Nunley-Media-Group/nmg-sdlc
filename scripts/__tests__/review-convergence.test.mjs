// Scenario implementations for specs/787-find-every-review-finding-in-the-first-round/feature.gherkin (SCN001-SCN009):
// the verify review record refuses findings and lenses that do not say what they found and checked, and counts
// rounds across hand-backs so that a review that keeps finding defects is visible.
import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { FINDING_CONFIDENCE, FINDING_ORIGINS, FINDING_REMEDIES, MAX_REVIEW_ROUNDS, finalizeReview, initReview, resetReviewRounds, runCli } from '../sdlc-review.mjs';

jest.setTimeout(60_000);

const SPEC = 'specs/42-example';
const RECORD = '.nmg-sdlc/verification/42-review.json';
const HANDOFF = '.nmg-sdlc/handoffs/42-verify.json';
const ROUNDS = '.nmg-sdlc/verification/42-review-rounds.json';

const roots = [];
afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

function git(cwd, ...args) {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`git ${args.join(' ')} failed in ${cwd}: ${result.stderr}`);
  return result.stdout.trim();
}
function commit(cwd, files, message) {
  for (const [file, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true });
    fs.writeFileSync(path.join(cwd, file), content);
  }
  git(cwd, 'add', '-A');
  git(cwd, 'commit', '-qm', message);
  return git(cwd, 'rev-parse', 'HEAD');
}

/** A repository on issue branch `42-example`, one implementation commit ahead of `main`, with an Approved spec. */
function project() {
  const cwd = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'nmg-sdlc-convergence-')));
  roots.push(cwd);
  git(cwd, 'init', '-q', '-b', 'main');
  git(cwd, 'config', 'user.name', 'Test');
  git(cwd, 'config', 'user.email', 'test@example.com');
  const header = '**Issue**: #42\n**Status**: Approved\n\n';
  commit(cwd, {
    '.gitignore': '.nmg-sdlc/\n',
    'src/app.js': 'export const app = 1;\n',
    'README.md': 'main\n',
    [`${SPEC}/requirements.md`]: `${header}# Requirements\n\n## Acceptance Criteria\n\n### AC1: The widget saves\n\nGiven a widget, when saved, then it persists.\n`,
    [`${SPEC}/design.md`]: `${header}# Design\n\n## Overview\n\n- Save the widget\n`,
    [`${SPEC}/tasks.md`]: `${header}### T001: Save the widget\n\n**File(s)**: \`src/app.js\`\n`,
    [`${SPEC}/feature.gherkin`]: `${header}Feature: Widget\n  Scenario: Save\n    Given a widget\n    When it is saved\n    Then it persists\n`,
  }, 'main');
  git(cwd, 'checkout', '-qb', '42-example');
  commit(cwd, { 'src/app.js': 'export const app = 2;\n' }, 'feat: save the widget (#42)');
  return cwd;
}

const init = (cwd) => initReview({ issue: 42, spec: SPEC, cwd });
const finalize = (cwd) => finalizeReview({ issue: 42, spec: SPEC, cwd, now: () => new Date('2026-12-09T00:00:00Z') });
const readJson = (cwd, file) => JSON.parse(fs.readFileSync(path.join(cwd, file), 'utf8'));
const refusal = (outcome) => JSON.parse(outcome.stdout.replace(/^NMG_SDLC_REVIEW_REFUSED: /, ''));
const exists = (cwd, file) => fs.existsSync(path.join(cwd, file));

/** Passes every open row and completes every lens, as a reviewer would, then applies `edit` to the record. */
function complete(cwd, edit = () => {}) {
  const record = readJson(cwd, RECORD);
  for (const row of record.rows) {
    if (row.verdict !== null) continue;
    Object.assign(row, { verdict: 'pass', evidence: `${row.id} checked against the code` });
    if (row.kind === 'acceptance') row.exercised = 'real_entry_point';
  }
  for (const lens of record.lenses) Object.assign(lens, { status: 'complete', summary: `${lens.id} reviewed`, checked: [`${lens.id} enumerated`] });
  edit(record);
  fs.writeFileSync(path.join(cwd, RECORD), `${JSON.stringify(record, null, 2)}\n`);
  return record;
}

/** A confirmed finding with every field a non-info finding needs: its class, sweep and confidence. */
const finding = (id, severity, extra = {}) => ({ id, severity, lens: 'acceptance', files: ['src/app.js'], summary: `${id} summary`,
  class: `${id} class`, sweep: `searched src/ for ${id}: nothing new`, confidence: 'high', ...extra });

describe('@SCN001 A finding without a class, sweep or confidence is refused', () => {
  it.each(['class', 'sweep', 'confidence'])('refuses a minor finding missing %s, naming that finding', (field) => {
    const cwd = project();
    init(cwd);
    complete(cwd, (record) => {
      const missing = finding('F1', 'minor');
      delete missing[field];
      record.findings = [missing];
    });

    const outcome = finalize(cwd);

    expect(outcome).toMatchObject({ status: 1, handoff: null });
    expect(refusal(outcome)).toMatchObject({ reasonCode: 'review_checklist_incomplete', unevaluated: ['finding F1 (needs class, sweep and confidence)'] });
    expect(exists(cwd, HANDOFF)).toBe(false);
  });

  it('declares the vocabularies the record and the handoff use', () => {
    expect(FINDING_ORIGINS).toEqual(['unfixed', 'regression', 'missed']);
    expect(FINDING_REMEDIES).toEqual(['fix', 'redesign']);
    expect(FINDING_CONFIDENCE).toEqual(['high', 'medium', 'low']);
    expect(MAX_REVIEW_ROUNDS).toBe(4);
  });
});

describe('@SCN002 An info note needs no class', () => {
  it('passes a review whose only finding is an info note without a class', () => {
    const cwd = project();
    init(cwd);
    complete(cwd, (record) => {
      record.findings = [{ id: 'F1', severity: 'info', lens: 'acceptance', files: ['README.md'], summary: 'Mention the setting' }];
    });

    expect(finalize(cwd)).toMatchObject({ status: 0, handoff: { status: 'passed', next: 'verify' } });
  });
});

describe('@SCN003 A redesign remedy is accepted and an unknown one refused', () => {
  it('names only the finding whose remedy is unknown as unevaluated', () => {
    const cwd = project();
    init(cwd);
    complete(cwd, (record) => {
      record.findings = [finding('F1', 'major', { remedy: 'redesign' }), finding('F2', 'major', { remedy: 'patch' })];
    });

    expect(refusal(finalize(cwd)).unevaluated).toEqual(['finding F2 (remedy must be fix or redesign)']);
  });

  it('hands a redesign finding back with its remedy', () => {
    const cwd = project();
    init(cwd);
    complete(cwd, (record) => { record.findings = [finding('F1', 'major', { remedy: 'redesign' })]; });

    expect(finalize(cwd)).toMatchObject({ status: 1, handoff: { reasonCode: 'review_findings', findings: [{ id: 'F1', remedy: 'redesign' }] } });
  });
});

describe('@SCN004 A complete lens must record what it checked', () => {
  it('refuses a complete failure-paths lens with an empty checked list, naming the lens', () => {
    const cwd = project();
    init(cwd);
    complete(cwd, (record) => { Object.assign(record.lenses.find((lens) => lens.id === 'failure-paths'), { checked: [] }); });

    expect(refusal(finalize(cwd))).toMatchObject({ reasonCode: 'review_checklist_incomplete', unevaluated: ['lens:failure-paths (checked is empty)'] });
  });
});

describe('@SCN005 A dropped lead needs a reason', () => {
  it('refuses a dropped lead with no reason', () => {
    const cwd = project();
    init(cwd);
    complete(cwd, (record) => { record.dropped = [{ lens: 'correctness', summary: 'A possible off-by-one' }]; });

    expect(refusal(finalize(cwd))).toMatchObject({ reasonCode: 'review_checklist_incomplete', unevaluated: ['dropped 1 (needs lens, summary and reason)'] });
  });

  it('passes a dropped lead that gives its reason, and lists it in the review summary', () => {
    const cwd = project();
    init(cwd);
    complete(cwd, (record) => { record.dropped = [{ lens: 'correctness', summary: 'A possible off-by-one', reason: 'the loop bound is exclusive' }]; });

    expect(finalize(cwd)).toMatchObject({ status: 0, handoff: { status: 'passed' } });
    expect(fs.readFileSync(path.join(cwd, '.nmg-sdlc/verification/42-review.md'), 'utf8'))
      .toContain('## Dropped leads\n\n- [correctness] A possible off-by-one — the loop bound is exclusive\n');
  });
});

describe('@SCN006 Rounds count consecutive hand-backs', () => {
  it('numbers a review after a round-2 hand-back as round 3, and one after a passed review as round 1', () => {
    const cwd = project();
    init(cwd);
    complete(cwd, (record) => { record.findings = [finding('F1', 'blocking')]; });
    expect(finalize(cwd).status).toBe(1);
    commit(cwd, { 'src/app.js': 'export const app = 3;\n' }, 'fix: first repair');
    expect(init(cwd).record.round).toBe(2);
    complete(cwd, (record) => { record.findings = [finding('F1', 'blocking', { origin: 'unfixed' })]; });
    expect(finalize(cwd).status).toBe(1);
    commit(cwd, { 'src/app.js': 'export const app = 4;\n' }, 'fix: second repair');
    expect(init(cwd).record.round).toBe(3);

    // A restart at the same head replaces the open review, not its round or the earlier rounds' classes.
    const restarted = initReview({ issue: 42, spec: SPEC, cwd, restart: true }).record;
    expect(restarted).toMatchObject({ round: 3, priorClasses: [{ round: 1, classes: ['F1 class'] }, { round: 2, classes: ['F1 class'] }] });
    expect(restarted.previous).toMatchObject({ status: 'findings' });

    const passed = project();
    init(passed);
    complete(passed);
    expect(finalize(passed).status).toBe(0);
    commit(passed, { 'src/app.js': 'export const app = 5;\n' }, 'fix: after a pass');
    expect(init(passed).record.round).toBe(1);
  });

  it('keeps the round from the ledger when a review left pending at an older head is followed by a repair', () => {
    const cwd = project();
    init(cwd);
    complete(cwd, (record) => { record.findings = [finding('F1', 'blocking')]; });
    expect(finalize(cwd).status).toBe(1);
    const first = git(cwd, 'rev-parse', 'HEAD');
    commit(cwd, { 'src/app.js': 'export const app = 3;\n' }, 'fix: first repair');
    // Round 2 is opened and its worker stops before finalize; a further repair moves HEAD.
    expect(init(cwd).record.round).toBe(2);
    commit(cwd, { 'src/app.js': 'export const app = 4;\n' }, 'fix: second repair');

    const { record } = init(cwd);

    expect(record).toMatchObject({ round: 2, priorClasses: [{ round: 1, classes: ['F1 class'] }], previous: { headSha: first, status: 'findings' } });
    expect(record.previousFindings.map((entry) => entry.id)).toEqual(['F1']);
    expect(readJson(cwd, '.nmg-sdlc/verification/42-review-rounds.json').entries).toHaveLength(1);
  });

  it('does not count a review finalized again at the same head, or restarted there, as a new round', () => {
    const cwd = project();
    init(cwd);
    complete(cwd, (record) => { record.findings = [finding('F1', 'blocking')]; });
    expect(finalize(cwd).status).toBe(1);
    expect(initReview({ issue: 42, spec: SPEC, cwd, restart: true }).record.round).toBe(1);
    complete(cwd, (record) => { record.findings = [finding('F1', 'blocking')]; });
    expect(finalize(cwd).status).toBe(1);
    expect(readJson(cwd, '.nmg-sdlc/verification/42-review-rounds.json').entries).toHaveLength(1);
    commit(cwd, { 'src/app.js': 'export const app = 3;\n' }, 'fix: repair');
    expect(init(cwd).record).toMatchObject({ round: 2, priorClasses: [{ round: 1, classes: ['F1 class'] }] });
  });
});

describe('@SCN006 A new line of reviews starts only by the person\'s reset or an amended spec', () => {
  /** Four review rounds that each hand back a finding, as the controller sees them before its review_not_converging stop. */
  function fourRounds() {
    const cwd = project();
    for (let round = 1; round <= 4; round += 1) {
      expect(init(cwd).record.round).toBe(round);
      complete(cwd, (record) => { record.findings = [finding(`F${round}`, 'blocking', round > 1 ? { origin: 'missed' } : {})]; });
      expect(finalize(cwd).status).toBe(1);
      commit(cwd, { 'src/app.js': `export const app = ${round + 2};\n` }, `fix: repair ${round}`);
    }
    return cwd;
  }

  it('keeps counting past the cap until the person resets, and a restart does not reset', () => {
    const cwd = fourRounds();
    expect(init(cwd).record.round).toBe(5);
    expect(initReview({ issue: 42, spec: SPEC, cwd, restart: true }).record.round).toBe(5);

    const reset = resetReviewRounds({ issue: 42, spec: SPEC, cwd, reason: 'the approach was replaced by an allowlist', now: () => new Date('2026-12-09T00:00:00Z') });

    expect(reset).toMatchObject({ status: 'reset', headSha: git(cwd, 'rev-parse', 'HEAD'), reason: 'the approach was replaced by an allowlist' });
    const resumed = initReview({ issue: 42, spec: SPEC, cwd, restart: true }).record;
    expect(resumed).toMatchObject({ round: 1, priorClasses: [] });
    // The rounds before the reset stay in the ledger as a record of what happened.
    expect(readJson(cwd, ROUNDS).entries.map((entry) => entry.status)).toEqual(['findings', 'findings', 'findings', 'findings', 'reset']);
    expect(() => resetReviewRounds({ issue: 42, spec: SPEC, cwd, reason: ' ' })).toThrow(expect.objectContaining({ reasonCode: 'review_reset_reason_missing' }));
  });

  it('records the person\'s reset from the command line, which needs a reason', () => {
    const cwd = project();
    const printed = [];
    const cwdSpy = jest.spyOn(process, 'cwd').mockReturnValue(cwd);
    const out = jest.spyOn(process.stdout, 'write').mockImplementation((text) => { printed.push(String(text)); return true; });
    const err = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
    let statuses;
    try {
      statuses = [runCli(['reset-rounds', '--issue', '42', '--spec', SPEC]), runCli(['init', '--issue', '42', '--spec', SPEC, '--reason', 'x']),
        runCli(['reset-rounds', '--issue', '42', '--spec', SPEC, '--reason', 'resume after the redesign'])];
    } finally {
      out.mockRestore();
      err.mockRestore();
      cwdSpy.mockRestore();
    }
    expect(statuses).toEqual([2, 2, 0]);
    expect(JSON.parse(printed.join(''))).toMatchObject({ ok: true, ledger: ROUNDS, reset: { status: 'reset', reason: 'resume after the redesign' } });
    expect(readJson(cwd, ROUNDS).entries).toMatchObject([{ status: 'reset' }]);
  });

  it('starts a new line when the spec is amended', () => {
    const cwd = fourRounds();
    commit(cwd, { [`${SPEC}/design.md`]: '**Issue**: #42\n**Status**: Approved\n\n# Design\n\n## Overview\n\n- Save the widget through one writer\n' }, 'docs: amend the spec (#42)');
    expect(init(cwd).record).toMatchObject({ round: 1, priorClasses: [] });
  });

  it('counts the round when the review stops after the ledger is written and before the record is', () => {
    const cwd = project();
    init(cwd);
    complete(cwd, (record) => { record.findings = [finding('F1', 'blocking')]; });
    // The record's write fails: the ledger entry written before it stays.
    const rename = fs.renameSync;
    const failing = jest.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
      if (to === path.join(cwd, RECORD)) throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' });
      return rename(from, to);
    });
    try {
      expect(() => finalize(cwd)).toThrow('ENOSPC');
    } finally {
      failing.mockRestore();
    }
    expect(readJson(cwd, RECORD).status).toBe('pending');
    expect(readJson(cwd, ROUNDS).entries).toMatchObject([{ status: 'findings', round: 1, classes: ['F1 class'], findings: [{ id: 'F1', class: 'F1 class' }] }]);
    expect(readJson(cwd, ROUNDS).entries[0].findings[0]).not.toHaveProperty('sweep');
    commit(cwd, { 'src/app.js': 'export const app = 3;\n' }, 'fix: repair');
    expect(init(cwd).record.round).toBe(2);
  });

  it('refuses to open or finalize a review over an unreadable ledger, and leaves it as it is', () => {
    const cwd = project();
    init(cwd);
    complete(cwd, (record) => { record.findings = [finding('F1', 'blocking')]; });
    fs.mkdirSync(path.dirname(path.join(cwd, ROUNDS)), { recursive: true });
    fs.writeFileSync(path.join(cwd, ROUNDS), '{ not json');

    expect(refusal(finalize(cwd))).toMatchObject({ reasonCode: 'review_rounds_unreadable' });
    expect(() => initReview({ issue: 42, spec: SPEC, cwd, restart: true })).toThrow(expect.objectContaining({ reasonCode: 'review_rounds_unreadable' }));
    expect(fs.readFileSync(path.join(cwd, ROUNDS), 'utf8')).toBe('{ not json');
    expect(exists(cwd, HANDOFF)).toBe(false);

    // Only the person's reset replaces it, and the reset says so.
    expect(resetReviewRounds({ issue: 42, spec: SPEC, cwd, reason: 'the ledger was damaged' })).toMatchObject({ replacedUnreadable: true });
    expect(initReview({ issue: 42, spec: SPEC, cwd, restart: true }).record.round).toBe(1);
  });
});

describe('@SCN007 A re-review finding needs an origin', () => {
  it('refuses a round 2 finding that has no origin', () => {
    const cwd = project();
    init(cwd);
    complete(cwd, (record) => { record.findings = [finding('F1', 'blocking')]; });
    expect(finalize(cwd).status).toBe(1);
    commit(cwd, { 'src/app.js': 'export const app = 3;\n' }, 'fix: repair');
    init(cwd);
    complete(cwd, (record) => { record.findings = [finding('F2', 'major')]; });

    expect(refusal(finalize(cwd))).toMatchObject({ reasonCode: 'review_checklist_incomplete', unevaluated: ['finding F2 (needs origin: unfixed, regression or missed)'] });
  });
});

describe('@SCN008 A missed finding marks the review as not converging', () => {
  it('lists the missed class in the handoff and tells the repair to replace the approach and add a REVIEW.md rule', () => {
    const cwd = project();
    init(cwd);
    complete(cwd, (record) => { record.findings = [finding('F1', 'blocking')]; });
    expect(finalize(cwd).status).toBe(1);
    commit(cwd, { 'src/app.js': 'export const app = 3;\n' }, 'fix: repair');
    init(cwd);
    complete(cwd, (record) => {
      record.findings = [finding('F2', 'major', { lens: 'test-quality', origin: 'missed', class: 'untracked test dependency' })];
    });

    const outcome = finalize(cwd);

    expect(outcome.handoff).toMatchObject({ status: 'failed', round: 2,
      convergence: { round: 2, notConverging: true, classes: ['untracked test dependency'] } });
    expect(outcome.handoff.summary).toMatch(/^The repair must replace the approach for each missed class \(untracked test dependency\)/);
    expect(outcome.handoff.summary).toContain('add an always-check rule for each class to the project\'s REVIEW.md');
    // The review summary carries each finding's class, sweep, confidence and origin beside the finding.
    expect(fs.readFileSync(path.join(cwd, '.nmg-sdlc/verification/42-review.md'), 'utf8'))
      .toContain('- **F2** [major, test-quality] F2 summary (files: src/app.js); class: untracked test dependency; sweep: searched src/ for F2: nothing new; confidence: high; origin: missed');
  });

  it('does not count a missed info note: the review converges and the note adds no class', () => {
    const cwd = project();
    init(cwd);
    complete(cwd, (record) => { record.findings = [finding('F1', 'blocking')]; });
    expect(finalize(cwd).status).toBe(1);
    commit(cwd, { 'src/app.js': 'export const app = 3;\n' }, 'fix: repair');
    init(cwd);
    complete(cwd, (record) => {
      record.findings = [finding('F2', 'major', { origin: 'unfixed' }), finding('F3', 'info', { origin: 'missed', class: 'wording' })];
    });

    const outcome = finalize(cwd);

    expect(outcome.handoff).toMatchObject({ round: 2, convergence: { missed: 0, classes: [], notConverging: false } });
    expect(outcome.handoff.summary).not.toMatch(/^The repair must replace/);
    commit(cwd, { 'src/app.js': 'export const app = 4;\n' }, 'fix: second repair');
    expect(init(cwd).record.priorClasses).toEqual([{ round: 1, classes: ['F1 class'] }, { round: 2, classes: ['F2 class'] }]);
  });
});

describe('@SCN009 A record from before this change counts as round 1', () => {
  it('numbers the next review round 2, carries the earlier findings, and asks only the new review for the new fields', () => {
    const cwd = project();
    init(cwd);
    complete(cwd, (record) => { record.findings = [finding('F1', 'blocking')]; });
    expect(finalize(cwd).status).toBe(1);
    // The record as the earlier plugin wrote it: no round, no class, no checked list, no dropped leads.
    const earlier = readJson(cwd, RECORD);
    delete earlier.round;
    delete earlier.priorClasses;
    delete earlier.dropped;
    earlier.findings = earlier.findings.map(({ id, severity, lens, files, summary }) => ({ id, severity, lens, files, summary }));
    earlier.lenses = earlier.lenses.map(({ id, status, summary }) => ({ id, status, summary }));
    fs.writeFileSync(path.join(cwd, RECORD), `${JSON.stringify(earlier, null, 2)}\n`);
    // The earlier plugin kept no rounds ledger: the round comes from the record alone.
    fs.rmSync(path.join(cwd, ROUNDS));
    commit(cwd, { 'src/app.js': 'export const app = 3;\n' }, 'fix: repair');

    const { record } = init(cwd);

    expect(record.round).toBe(2);
    expect(record.priorClasses).toEqual([{ round: 1, classes: [] }]);
    expect(record.previousFindings).toEqual(earlier.findings);
    // The ledger is seeded from that record once.
    expect(readJson(cwd, ROUNDS).entries).toMatchObject([{ status: 'findings', headSha: earlier.headSha }]);
  });

  it('counts the earlier rounds a record from before the ledger names, and the record itself', () => {
    const cwd = project();
    init(cwd);
    complete(cwd, (record) => {
      record.round = 3;
      record.findings = [finding('F3', 'blocking', { origin: 'missed' })];
    });
    expect(finalize(cwd).status).toBe(1);
    const earlier = readJson(cwd, RECORD);
    earlier.priorClasses = [{ round: 1, classes: ['first class'] }, { round: 2, classes: ['second class'] }];
    fs.writeFileSync(path.join(cwd, RECORD), `${JSON.stringify(earlier, null, 2)}\n`);
    fs.rmSync(path.join(cwd, ROUNDS));
    commit(cwd, { 'src/app.js': 'export const app = 3;\n' }, 'fix: repair');

    const { record } = init(cwd);

    expect(record.round).toBe(4);
    expect(record.priorClasses).toEqual([{ round: 1, classes: ['first class'] }, { round: 2, classes: ['second class'] }, { round: 3, classes: ['F3 class'] }]);
  });
});
