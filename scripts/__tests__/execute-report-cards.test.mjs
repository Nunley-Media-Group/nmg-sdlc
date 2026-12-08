import { describe, expect, it } from '@jest/globals';
import fs from 'node:fs';
import { builtinModules } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CLOSING_REPORT_LINE as CARD_LINE, parseExecuteOutput } from '../../src/execute-report-cards.mjs';
import { CLOSING_REPORT_LINE } from '../sdlc-closing-report.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const DECISIONS = 'Answer with exactly one command:';

/** A report block as the controller prints it: the header, the JSON, then the decide commands. */
function reportBlock(issue, { stage = 'verify', kind = 'stage', json } = {}) {
  const body = typeof json === 'string' ? json : JSON.stringify({ session: 's1', seq: 1, kind, issue, stage, decisions: ['accept'], ...json }, null, 2);
  return [
    `NMG_SDLC_EXECUTE_REPORT: session s1 seq 1 (${kind} report for #${issue} ${stage})`,
    body,
    DECISIONS,
    '  node "sdlc-execute.mjs" decide --session s1 --seq 1 accept',
    '',
  ].join('\n');
}

/** The closing-report lines a delivered issue prints after its `MERGED and CLOSED` line. */
function closingLines(issue) {
  return [
    `#${issue}: MERGED and CLOSED`,
    `#${issue}: AC1 Running stage shown — SCN001 passed`,
    `#${issue}: validations not run: none`,
    `#${issue}: open related issues: none`,
  ];
}

describe('execute report cards', () => {
  // @SCN004 (FR4): several blocks in one output each give a card, in output order.
  it('@SCN004 #689 several blocks in one output each give a card, in order', () => {
    const output = [
      reportBlock(686),
      reportBlock(688, { json: '{ "issue": 688, "stage": "verify", ' }),
      reportBlock(690),
      ...closingLines(686),
      ...closingLines(688),
    ].join('\n');
    const parsed = parseExecuteOutput(output);
    expect(parsed.reports.map(report => report.issue)).toEqual([686, 690]);
    expect(parsed.closings.map(closing => closing.issue)).toEqual([686, 688]);
    for (const closing of parsed.closings) {
      expect(closing.criteria).toEqual([{ id: 'AC1', title: 'Running stage shown', evidence: 'SCN001 passed' }]);
    }
  });

  // @SCN005 (FR2): the closing-report line forms are parsed into a criterion, the lists and the unreadable parts.
  it('@SCN005 #689 closing-report line forms are parsed', () => {
    const output = [
      '#686: MERGED and CLOSED',
      '#686: AC2 Title — with a dash — evidence text',
      '#686: validations not run: none',
      '#686: open related issues: none',
      '#686: closing report: related issues could not be read',
    ].join('\n');
    const [closing] = parseExecuteOutput(output).closings;
    expect(closing.criteria).toEqual([{ id: 'AC2', title: 'Title — with a dash', evidence: 'evidence text' }]);
    expect(closing.validationsNotRun).toEqual([]);
    expect(closing.openRelated).toEqual([]);
    expect(closing.unreadable).toEqual(['related issues']);
  });

  // @SCN006 (FR2): the closing-report line forms have one definition, shared by the script and the card module.
  it('@SCN006 #689 the line forms have one definition', () => {
    expect(CLOSING_REPORT_LINE).toBe(CARD_LINE);
    const source = fs.readFileSync(path.join(ROOT, 'src', 'execute-report-cards.mjs'), 'utf8');
    const specifiers = [...source.matchAll(/(?:^|\n)\s*(?:import|export)[^'"\n]*from\s+['"]([^'"]+)['"]/g)].map(match => match[1]);
    const builtins = new Set([...builtinModules, ...builtinModules.map(name => `node:${name}`)]);
    expect(specifiers.filter(specifier => builtins.has(specifier))).toEqual([]);
    expect(source).not.toMatch(/require\(\s*['"](?:node:)?[a-z_/]+['"]\s*\)/);
  });

  // @SCN007 (FR2): input that is not a report yields null, without throwing.
  it.each([
    ['a non-string value', 42],
    ['an empty string', ''],
    ['NMG_SDLC_EXECUTE_RUNNING output', 'NMG_SDLC_EXECUTE_RUNNING: session s1 has no new report yet; the controller is still working.\n'],
    ['closing-report lines with no MERGED and CLOSED line', '#686: AC1 Title — evidence\n#686: validations not run: none\n'],
  ])('@SCN007 #689 input that is not a report yields null: %s', (_label, input) => {
    expect(() => parseExecuteOutput(input)).not.toThrow();
    expect(parseExecuteOutput(input)).toBeNull();
  });

  // @SCN010 (FR6, AC1): the non-passing count and the budget are read only from their own fields.
  it.each([
    ['verification.nonPassing with 2 entries', { verification: { issues: [], nonPassing: [{}, {}] } }, 2, null],
    ['verification.nonPassing an empty array', { verification: { issues: [], nonPassing: [] } }, 0, null],
    ['verification.nonPassing null', { verification: { issues: [], nonPassing: null } }, null, null],
    ['no verification', {}, null, null],
    ['reason "over_budget" and budget with expectedSeconds 1800, thresholdSeconds 3600 and elapsedSeconds 5400',
      { reason: 'over_budget', budget: { expectedSeconds: 1800, thresholdSeconds: 3600, elapsedSeconds: 5400 } }, null,
      { elapsedSeconds: 5400, thresholdSeconds: 3600 }],
    ['reason "interval", overBudget true and no budget', { reason: 'interval', overBudget: true }, null, null],
    ['reason "long_running" and budget with thresholdSeconds 3600 and elapsedSeconds 5400',
      { reason: 'long_running', budget: { thresholdSeconds: 3600, elapsedSeconds: 5400 } }, null, null],
    ['reason "over_budget" and no budget', { reason: 'over_budget' }, null, null],
  ])('@SCN010 #689 the report reads nonPassing and budget only from their own fields: %s', (_label, fields, nonPassing, budget) => {
    const [report] = parseExecuteOutput(reportBlock(686, { json: JSON.stringify({ session: 's1', seq: 1, kind: 'checkin', issue: 686, stage: 'verify', decisions: ['continue'], ...fields }) })).reports;
    expect(report.nonPassing).toBe(nonPassing);
    expect(report.budget).toEqual(budget);
  });
});
