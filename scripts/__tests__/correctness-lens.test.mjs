// Scenario implementations for specs/752-add-a-correctness-review-lens-that-uses-code-review/feature.gherkin:
// the verify review's `correctness` lens runs /code-review read-only, and onboard and upgrade offer a REVIEW.md.
import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { OPTIONAL_LENSES, REVIEW_LENSES, finalizeReview, initReview } from '../sdlc-review.mjs';
import { TEMPLATE_PATH, detectReviewMd, ensureReviewMd, runCli } from '../sdlc-review-md.mjs';

jest.setTimeout(60_000);

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (file) => fs.readFileSync(path.join(REPO, file), 'utf8');
const SPEC = 'specs/42-example';
const RECORD = '.nmg-sdlc/verification/42-review.json';

const roots = [];
afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});
function tempDir() {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'nmg-sdlc-correctness-')));
  roots.push(dir);
  return dir;
}
function git(cwd, ...args) {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${result.stderr}`);
  return result.stdout.trim();
}
function write(cwd, files) {
  for (const [file, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true });
    fs.writeFileSync(path.join(cwd, file), content);
  }
}

/** A repository on an issue branch with a one-criterion spec and one implementation commit. */
function project() {
  const cwd = tempDir();
  git(cwd, 'init', '-q', '-b', 'main');
  git(cwd, 'config', 'user.email', 'test@example.com');
  git(cwd, 'config', 'user.name', 'Test');
  const header = '**Issue**: #42\n**Status**: Approved\n\n';
  write(cwd, {
    [`${SPEC}/requirements.md`]: `${header}# Requirements\n\n## Acceptance Criteria\n\n### AC1: The widget saves\n\nGiven a widget, when saved, then it persists.\n`,
    [`${SPEC}/design.md`]: `${header}# Design\n\n## Overview\n\n- Save the widget\n`,
    [`${SPEC}/tasks.md`]: `${header}### T001: Save the widget\n\n**File(s)**: \`src/app.js\`\n`,
    [`${SPEC}/feature.gherkin`]: `${header}Feature: Widget\n  Scenario: Save\n    Given a widget\n    When it is saved\n    Then it persists\n`,
    '.gitignore': '.nmg-sdlc/\n',
    'src/app.js': 'export const app = 1;\n',
  });
  git(cwd, 'add', '-A');
  git(cwd, 'commit', '-qm', 'chore: base');
  git(cwd, 'checkout', '-qb', '42-example');
  write(cwd, { 'src/app.js': 'export const app = 2;\n' });
  git(cwd, 'commit', '-qam', 'feat: save the widget (#42)');
  initReview({ issue: 42, spec: SPEC, cwd, now: () => new Date('2026-12-08T00:00:00Z') });
  return cwd;
}
/** Fills every row and lens, then applies `edit` to the record. */
function complete(cwd, edit = () => {}) {
  const file = path.join(cwd, RECORD);
  const record = JSON.parse(fs.readFileSync(file, 'utf8'));
  for (const row of record.rows) {
    Object.assign(row, { verdict: 'pass', evidence: `${row.id} holds` });
    if (row.kind === 'acceptance') row.exercised = 'real_entry_point';
  }
  for (const lens of record.lenses) Object.assign(lens, { status: 'complete', summary: `${lens.id} reviewed` });
  edit(record);
  fs.writeFileSync(file, `${JSON.stringify(record, null, 2)}\n`);
}
const finalize = (cwd) => finalizeReview({ issue: 42, spec: SPEC, cwd, now: () => new Date('2026-12-08T00:00:00Z') });
const refusal = (outcome) => JSON.parse(outcome.stdout.replace(/^NMG_SDLC_REVIEW_REFUSED: /, ''));
const correctness = (record) => record.lenses.find((lens) => lens.id === 'correctness');

describe('@SCN001 A new review record has the correctness lens and needs it evaluated', () => {
  it('adds correctness as the fourth lens and refuses to finalize while it is pending or missing', () => {
    expect(REVIEW_LENSES).toEqual(['acceptance', 'failure-paths', 'test-quality', 'correctness']);
    const cwd = project();
    complete(cwd, (record) => { correctness(record).status = 'pending'; });
    expect(refusal(finalize(cwd)).unevaluated).toEqual(['lens:correctness (not complete)']);

    complete(cwd, (record) => { record.lenses = record.lenses.filter((lens) => lens.id !== 'correctness'); });
    expect(refusal(finalize(cwd)).unevaluated).toEqual(['lens:correctness (not complete)']);
  });
});

describe('@SCN002 The correctness lens may be not run only with a reason', () => {
  it('passes not_run with a summary, refuses it without one, and allows it on no other lens', () => {
    expect(OPTIONAL_LENSES).toEqual(['correctness']);
    const cwd = project();
    complete(cwd, (record) => { Object.assign(correctness(record), { status: 'not_run', summary: '  ' }); });
    expect(refusal(finalize(cwd)).unevaluated).toEqual(['lens:correctness (not_run needs a summary saying why)']);

    complete(cwd, (record) => { Object.assign(record.lenses[0], { status: 'not_run', summary: 'skipped' }); });
    expect(refusal(finalize(cwd)).unevaluated).toEqual(['lens:acceptance (not complete)']);

    complete(cwd, (record) => { Object.assign(correctness(record), { status: 'not_run', summary: 'The code-review skill is not available here' }); });
    expect(finalize(cwd)).toMatchObject({ status: 0, handoff: { status: 'passed' } });
  });
});

describe('@SCN003 A blocking correctness finding goes back to implement', () => {
  it('fails the handoff back to implement', () => {
    const cwd = project();
    complete(cwd, (record) => {
      record.findings.push({ id: 'F1', severity: 'blocking', lens: 'correctness', files: ['src/app.js'], summary: 'Off-by-one drops the last widget' });
    });
    expect(finalize(cwd)).toMatchObject({ handoff: { status: 'failed' } });
  });
});

describe('@SCN004 The verify workflow runs /code-review read-only', () => {
  it('invokes code-review at medium without --fix or --comment and follows REVIEW.md', () => {
    const workflow = read('workflows/verify-code/WORKFLOW.md');
    expect(workflow).toContain('### Run the four lenses');
    expect(workflow).toContain('`medium <diff target>`');
    expect(workflow).toContain('Never pass `--fix` or `--comment`');
    expect(workflow).toContain('`correctness` is the only lens that may be `not_run`');
    expect(workflow).toContain('`REVIEW.md`');
  });
});

describe('@SCN005 REVIEW.md is created when absent and never overwritten', () => {
  it('creates the language-agnostic template once and leaves an existing file unchanged', () => {
    const root = tempDir();
    expect(detectReviewMd(root)).toEqual({ path: 'REVIEW.md', status: 'absent' });
    expect(ensureReviewMd(root)).toEqual({ path: 'REVIEW.md', status: 'created' });
    const template = fs.readFileSync(TEMPLATE_PATH, 'utf8');
    expect(fs.readFileSync(path.join(root, 'REVIEW.md'), 'utf8')).toBe(template);
    for (const stackWord of /\b(javascript|typescript|python|java|rust|golang|ruby|npm|node|jest|react)\b/i.exec(template) ?? []) {
      throw new Error(`template names a stack: ${stackWord}`);
    }
    expect(template).toContain('`specs/`');
    expect(template).toContain('`.nmg-sdlc/`');

    fs.writeFileSync(path.join(root, 'REVIEW.md'), 'our own rules\n');
    expect(detectReviewMd(root).status).toBe('present');
    expect(ensureReviewMd(root)).toEqual({ path: 'REVIEW.md', status: 'present' });
    expect(fs.readFileSync(path.join(root, 'REVIEW.md'), 'utf8')).toBe('our own rules\n');
  });

  it('prints JSON from the command line and rejects an unknown command', () => {
    const root = tempDir();
    const out = [];
    const err = [];
    const io = { stdout: { write: (text) => out.push(text) }, stderr: { write: (text) => err.push(text) } };
    expect(runCli(['ensure', '--root', root], io)).toBe(0);
    expect(JSON.parse(out.join(''))).toEqual({ ok: true, path: 'REVIEW.md', status: 'created' });
    expect(runCli(['overwrite', '--root', root], io)).toBe(2);
    expect(err.join('')).toContain('Usage');
  });
});

describe('@SCN006 Onboard and upgrade offer REVIEW.md', () => {
  it('runs sdlc-review-md in both workflows and never overwrites an existing file', () => {
    const onboard = read('workflows/onboard-project/WORKFLOW.md');
    const upgrade = read('workflows/upgrade-project/WORKFLOW.md');
    expect(onboard).toContain('scripts/sdlc-review-md.mjs detect --root .');
    expect(onboard).toContain('scripts/sdlc-review-md.mjs ensure --root .');
    expect(onboard).toContain('An existing `REVIEW.md` is the project\'s own and is never changed');
    expect(upgrade).toContain('scripts/sdlc-review-md.mjs" detect --root .');
    expect(upgrade).toContain('"<plugin-root>/scripts/sdlc-review-md.mjs","ensure","--root","."');
    expect(upgrade).toContain('never overwritten or edited');
  });
});
