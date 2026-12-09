import { afterEach, describe, expect, it } from '@jest/globals';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { MAX_REVIEW_ROUNDS, checklistRows, classifyFindings, finalizeReview, initReview, readReview, reviewHandoffPath, reviewRecordPath, specOf } from '../sdlc-review.mjs';

const roots = [];
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });

const git = (cwd, ...args) => {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
  if (result.status !== 0) throw new Error(result.stderr);
  return result.stdout.trim();
};
function repo(files) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'nmg-review-')));
  roots.push(root);
  git(root, 'init', '-q', '-b', 'main');
  git(root, 'config', 'user.email', 't@example.com');
  git(root, 'config', 'user.name', 't');
  write(root, { 'README.md': 'x\n', ...files });
  git(root, 'add', '-A');
  git(root, 'commit', '-qm', 'base');
  return root;
}
function write(root, files) {
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), text);
  }
}
function commit(root, files, message = 'change') {
  write(root, files);
  git(root, 'add', '-A');
  git(root, 'commit', '-qm', message);
}
const ONE_FILE = '# Fix\n\n**Issue**: #7\n**Status**: Approved\n\n## Acceptance Criteria\n\n### AC1: Works\n\n### AC2: Fails closed\n\n## Error paths\n\n- empty input\n';
function judge(root, issue, change) {
  const record = readReview(root, issue);
  for (const row of record.rows) Object.assign(row, { verdict: 'pass', evidence: 'read src/a.mjs:1' });
  for (const lens of record.lenses) Object.assign(lens, { status: 'complete', summary: 'done' });
  change?.(record);
  fs.writeFileSync(path.join(root, reviewRecordPath(issue)), JSON.stringify(record));
}

describe('@SCN001 the review reads both spec shapes (#824 AC4)', () => {
  it('builds rows from a one-file spec', () => {
    const root = repo({ 'specs/7-fix/spec.md': ONE_FILE });
    expect(specOf(root, 7)).toMatchObject({ path: 'specs/7-fix', shape: 'one-file' });
    const ids = checklistRows(root, 7, 'specs/7-fix').map((row) => row.id);
    expect(ids).toEqual(expect.arrayContaining(['AC1', 'AC2', 'DP1', 'CONSUMERS']));
  });

  it('falls back to scenarios when the spec names no AC headings', () => {
    const root = repo({ 'specs/7-fix/requirements.md': '**Issue**: #7\n', 'specs/7-fix/feature.gherkin': 'Feature: x\n  Scenario: one\n  Scenario: two\n' });
    expect(specOf(root, 7).shape).toBe('feature');
    expect(checklistRows(root, 7, 'specs/7-fix').filter((row) => row.kind === 'acceptance').map((row) => row.id)).toEqual(['S1', 'S2']);
  });

  it('adds one row per REVIEW.md always-check rule (#808 AC1)', () => {
    const root = repo({ 'specs/7-fix/spec.md': ONE_FILE, 'REVIEW.md': '# Review\n\n## Always check\n\n- every write is atomic\n- no shell strings\n\n## Other\n\n- not this\n' });
    const rules = checklistRows(root, 7, 'specs/7-fix').filter((row) => row.kind === 'checklist').map((row) => row.title);
    expect(rules).toEqual(['every write is atomic', 'no shell strings']);
  });
});

describe('@SCN002 only proven defects block (#819 AC1, AC2)', () => {
  it('blocks a finding with evidence or a failed acceptance row, and files the rest as non-blocking', () => {
    const record = { round: 1, mode: 'full', reviewedPaths: [], rows: [{ id: 'AC1', kind: 'acceptance', verdict: 'fail', evidence: 'x' }, { id: 'CONSUMERS', kind: 'consumer', verdict: 'fail', evidence: 'y' }],
      findings: [
        { summary: 'crash on empty input', files: ['a.mjs'], evidence: { kind: 'command', detail: 'node a.mjs "" exits 1' } },
        { summary: 'could be cleaner', files: ['a.mjs'] },
        { summary: 'AC1 not met', rows: ['AC1'] },
      ] };
    const { blocking, nonBlocking } = classifyFindings(record);
    expect(blocking.map((finding) => finding.summary)).toEqual(['crash on empty input', 'AC1 not met']);
    expect(nonBlocking.map((finding) => finding.summary)).toEqual(['could be cleaner']);
  });

  it('turns a failed acceptance row no finding names into a blocking finding', () => {
    const { blocking } = classifyFindings({ round: 1, mode: 'full', rows: [{ id: 'AC2', kind: 'acceptance', title: 't', verdict: 'partial', evidence: 'half' }], findings: [] });
    expect(blocking).toEqual([expect.objectContaining({ id: 'R-AC2', evidence: { kind: 'criterion', detail: 'half' } })]);
  });

  it('keeps a re-check finding outside the repair diff non-blocking (#819 AC3)', () => {
    const { blocking, nonBlocking } = classifyFindings({ round: 2, mode: 'recheck', reviewedPaths: ['a.mjs'], rows: [],
      findings: [{ summary: 'old code', files: ['b.mjs'], evidence: { kind: 'test', detail: 't' } }, { summary: 'new bug', files: ['a.mjs:3'], evidence: { kind: 'test', detail: 't' } }] });
    expect(blocking.map((finding) => finding.summary)).toEqual(['new bug']);
    expect(nonBlocking[0]).toMatchObject({ summary: 'old code', note: 'outside the repair diff' });
  });
});

describe('@SCN003 one full review and one re-check (#819 AC3, AC4)', () => {
  it('refuses an incomplete checklist, then hands back blocking findings, then re-checks only the repair', () => {
    expect(MAX_REVIEW_ROUNDS).toBe(2);
    const root = repo({ 'specs/7-fix/spec.md': ONE_FILE, 'a.mjs': 'export const a = 1;\n' });
    git(root, 'checkout', '-qb', '7-fix');
    commit(root, { 'a.mjs': 'export const a = 2;\n' });
    expect(initReview({ issue: 7, cwd: root }).record).toMatchObject({ round: 1, mode: 'full', specShape: 'one-file' });
    expect(finalizeReview({ issue: 7, cwd: root })).toMatchObject({ ok: false, reasonCode: 'review_checklist_incomplete' });
    judge(root, 7, (record) => record.findings.push({ id: 'F1', summary: 'wrong value', files: ['a.mjs'], evidence: { kind: 'test', detail: 'a.test fails' } }, { summary: 'naming', files: ['a.mjs'] }));
    const first = finalizeReview({ issue: 7, cwd: root });
    expect(first.handoff).toMatchObject({ status: 'findings', round: 1 });
    expect(first.handoff.blocking).toHaveLength(1);
    expect(first.handoff.nonBlocking).toHaveLength(1);
    expect(JSON.parse(fs.readFileSync(path.join(root, reviewHandoffPath(7)), 'utf8')).blocking[0].id).toBe('F1');

    commit(root, { 'a.mjs': 'export const a = 3;\n', 'b.mjs': 'x\n' }, 'repair');
    const recheck = initReview({ issue: 7, cwd: root }).record;
    expect(recheck).toMatchObject({ round: 2, mode: 'recheck', reviewedPaths: ['a.mjs', 'b.mjs'], lenses: [] });
    expect(recheck.rows.map((row) => row.id)).toEqual(['F1', 'REPAIR']);
    judge(root, 7);
    const second = finalizeReview({ issue: 7, cwd: root });
    expect(second.handoff).toMatchObject({ status: 'passed', round: 2 });
    expect(second.handoff.rounds.map((round) => round.blocking)).toEqual([1, 0]);
  });
});
