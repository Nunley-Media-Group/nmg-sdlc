// The closing report for one delivered issue: how each acceptance criterion was proven, which registered validations
// did not run, and which referenced issues are still open. It reads the artifacts the delivery left in the issue's
// checkout and never throws, so a missing or unreadable source is reported in place of its lines and delivery proceeds.
import { lstatSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

import { ISSUE_SPEC_MARKDOWN_LIMIT_BYTES, resolveSpecDir } from './issue-spec-scope.mjs';
import { checklistRows, readReview } from './sdlc-review.mjs';

const MAX_GATE_ARTIFACT_BYTES = 4 * 1024 * 1024;
const MAX_EVIDENCE = 200;
const MAX_RELATED_LOOKUPS = 50;
const SPEC_FILES = Object.freeze(['requirements.md', 'design.md', 'tasks.md', 'feature.gherkin']);
const ACCEPTANCE_HEADING = /^## Acceptance Criteria Verification\s*$/;

/** Every line form the closing report emits, for the headless result record to keep. */
export const CLOSING_REPORT_LINE = /^#\d+: (?:AC[1-9]\d* .* — .+|validations not run: (?:none|.+)|open related issues: (?:none|#\d+(?:, #\d+)*)|closing report: (?:acceptance criteria|acceptance evidence|verification artifact|related issues|report) could not be read)$/;

function ok(result) { return result && !result.error && result.status === 0; }
function unreadable(issue, part) { return `#${issue}: closing report: ${part} could not be read`; }

/** The text of a regular file under `root`, or null when it is absent, unsafe, oversized or unreadable. */
function readRegular(root, relativePath, maxBytes) {
  try {
    const base = resolve(root);
    const parts = relativePath.split('/');
    let current = base;
    parts.forEach((part, index) => {
      current = join(current, part);
      const stat = lstatSync(current);
      const last = index === parts.length - 1;
      if (last ? (!stat.isFile() || stat.size > maxBytes) : !stat.isDirectory()) throw new Error('unsafe_path');
    });
    return readFileSync(current, 'utf8');
  } catch { return null; }
}

/** The spec directory relative to the checkout, or null when no single spec directory matches the issue. */
function specRelativePath(cwd, issue) {
  let dir = null;
  try { dir = resolveSpecDir(cwd, issue); } catch { dir = null; }
  return dir ? relative(resolve(cwd), resolve(dir)) : null;
}

/** The evidence text reduced to one line and cut to the report's width. */
function oneLine(value) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  return text.length > MAX_EVIDENCE ? `${text.slice(0, MAX_EVIDENCE - 1)}…` : text;
}

/** The Evidence cell of the Pass row for `id` in the verification report's acceptance table, or ''. */
function reportEvidence(text, id) {
  if (text === null) return '';
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((line) => ACCEPTANCE_HEADING.test(line));
  if (start < 0) return '';
  for (const line of lines.slice(start + 1)) {
    if (/^## /.test(line)) break;
    if (!line.trimStart().startsWith('|')) continue;
    // Cells are split on the bare pipes; any pipe inside the Evidence cell stays part of it.
    const cells = line.split('|').slice(1, -1).map((cell) => cell.trim());
    if (cells[0] !== id || cells[2] !== 'Pass') continue;
    const evidence = oneLine(cells.slice(3).join('|'));
    if (evidence) return evidence;
  }
  return '';
}

/** The review record's passing acceptance evidence for `id`, else the verification report's, else `not verified`. */
function evidenceFor(id, review, reportText) {
  const passing = (review?.rows ?? []).find((row) => row?.kind === 'acceptance' && row.id === id
    && row.verdict === 'pass' && oneLine(row.evidence));
  if (passing) return oneLine(passing.evidence);
  return reportEvidence(reportText, id) || 'not verified';
}

function acceptanceLines(cwd, issue) {
  const specRel = specRelativePath(cwd, issue);
  const requirements = specRel === null ? null
    : readRegular(cwd, `${specRel}/requirements.md`, ISSUE_SPEC_MARKDOWN_LIMIT_BYTES);
  if (requirements === null) return [unreadable(issue, 'acceptance criteria')];
  const rows = checklistRows(cwd, issue, specRel).filter((row) => row.kind === 'acceptance');
  const review = readReview(cwd, issue);
  const reportText = readRegular(cwd, `${specRel}/verification-report.md`, ISSUE_SPEC_MARKDOWN_LIMIT_BYTES);
  const lines = rows.map((row) => `#${issue}: ${row.id} ${row.title} — ${evidenceFor(row.id, review, reportText)}`);
  if (!review && reportText === null) lines.push(unreadable(issue, 'acceptance evidence'));
  return lines;
}

function isGateEntry(entry) {
  return Boolean(entry) && typeof entry === 'object' && typeof entry.id === 'string' && typeof entry.effectiveStatus === 'string';
}
/** The gate artifact's results, or null when it is absent, unsafe or malformed. */
function gateResults(cwd, issue) {
  try {
    const text = readRegular(cwd, `.nmg-sdlc/verification/${issue}.json`, MAX_GATE_ARTIFACT_BYTES);
    const artifact = text === null ? null : JSON.parse(text);
    return Array.isArray(artifact?.results) && artifact.results.every(isGateEntry) ? artifact.results : null;
  } catch { return null; }
}

function validationLines(cwd, issue) {
  const results = gateResults(cwd, issue);
  if (!results) return [unreadable(issue, 'verification artifact')];
  const notRun = results.filter((entry) => entry.effectiveStatus !== 'passed')
    .map((entry) => `${entry.id} (${entry.effectiveStatus})`);
  return [`#${issue}: validations not run: ${notRun.length ? notRun.join(', ') : 'none'}`];
}

/** The issue numbers the spec files and the issue body reference, excluding the delivered issue, ascending. */
function referencedNumbers(texts, issue) {
  const numbers = new Set();
  const self = Number(issue);
  for (const text of texts) {
    // A whole `#N` token only, so a hex colour such as `#1e1e1e` or an `&#39;` entity is not looked up.
    for (const match of String(text).matchAll(/(?<![\w&])#(\d+)\b/g)) {
      const number = Number(match[1]);
      if (number > 0 && number !== self) numbers.add(number);
    }
  }
  return [...numbers].sort((a, b) => a - b).slice(0, MAX_RELATED_LOOKUPS);
}

function relatedLines(cwd, issue, run) {
  const specRel = specRelativePath(cwd, issue);
  const specTexts = specRel === null ? []
    : SPEC_FILES.map((name) => readRegular(cwd, `${specRel}/${name}`, ISSUE_SPEC_MARKDOWN_LIMIT_BYTES) ?? '');
  const body = run('gh', ['issue', 'view', String(issue), '--json', 'body'], { cwd });
  if (!ok(body)) return [unreadable(issue, 'related issues')];
  let bodyText = '';
  try { bodyText = JSON.parse(String(body.stdout)).body ?? ''; } catch { return [unreadable(issue, 'related issues')]; }
  const open = [];
  for (const number of referencedNumbers([...specTexts, bodyText], issue)) {
    const view = run('gh', ['issue', 'view', String(number), '--json', 'number,state,url'], { cwd });
    if (!ok(view)) return [unreadable(issue, 'related issues')];
    let record = null;
    try { record = JSON.parse(String(view.stdout)); } catch { return [unreadable(issue, 'related issues')]; }
    if (record?.state === 'OPEN' && String(record.url ?? '').includes('/issues/')) open.push(number);
  }
  return [`#${issue}: open related issues: ${open.length ? open.map((number) => `#${number}`).join(', ') : 'none'}`];
}

/** The closing report lines for one delivered issue. `cwd` is the issue's checkout and `run` runs `gh`. The guard keeps
 * an unexpected failure from escaping: it is the report's own line, so the delivery is never blocked. */
export function closingReport({ cwd, issue, run } = {}) {
  try { return [...acceptanceLines(cwd, issue), ...validationLines(cwd, issue), ...relatedLines(cwd, issue, run)]; } catch { return [`#${issue}: closing report: report could not be read`]; }
}
