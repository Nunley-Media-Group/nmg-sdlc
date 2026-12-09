#!/usr/bin/env node

/** The verify review checklist. `init` builds the checklist a review must complete: every acceptance criterion and
 * functional requirement of the issue's delivery scope, every error and state path the design names, and the
 * consumers of anything the change introduces or extends. `finalize` writes the verify handoff: it refuses while
 * any row or lens has no verdict, hands every finding back to implement in one handoff when a blocking one exists,
 * and otherwise passes the review. After a repair, `init` scopes the next review to the listed findings and the
 * repair diff unless the repair reaches files outside the findings' scope. A minor-only review is handed back marked for
 * repair in place (#791): the review worker repairs it, files a follow-up for any finding it cannot repair here, and
 * `settle` then closes the review. No validation runs here. */
import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { inspectIssueSpecScope, isSpecApproved, resolveSpecDir } from './issue-spec-scope.mjs';
import { isCliEntry } from './plugin-controller-path.mjs';
import { enterControllerLease, releaseControllerLease } from './sdlc-controller-lease.mjs';
import { declaredOverlap } from './sdlc-shared-state.mjs';
import { integratedSpecs } from './sdlc-conflict-context.mjs';
import { assertWritableTarget, writeFileSafely } from './sdlc-safe-write.mjs';

const USAGE = 'Usage: node scripts/sdlc-review.mjs <init|finalize|settle|status> --issue N --spec specs/N-SLUG [--base BRANCH] [--restart] [--follow-up ID=URL]... [--controller-run-id ID]';
const SHA = /^[0-9a-f]{40}$/;
export const REVIEW_LENSES = Object.freeze(['acceptance', 'failure-paths', 'test-quality', 'correctness']);
/** Lenses a host may lack the tool for: `correctness` runs Claude Code's `/code-review` skill, so where that skill is
 * missing it is recorded `not_run` with a summary saying why (#752). Every other lens must be `complete`. */
export const OPTIONAL_LENSES = Object.freeze(['correctness']);
export const REVIEW_VERDICTS = Object.freeze(['pass', 'fail', 'partial', 'not_applicable']);
export const REVIEW_SEVERITIES = Object.freeze(['blocking', 'major', 'minor', 'info']);
/** How a confirmed finding was reached in a re-review (#787): `unfixed` is an earlier finding the repair left in place,
 * `regression` a defect the repair diff introduced, `missed` a defect present at the earlier reviewed head that no
 * earlier round named. */
export const FINDING_ORIGINS = Object.freeze(['unfixed', 'regression', 'missed']);
/** `fix` repairs each instance; `redesign` replaces an approach that cannot close its class by listing cases (#787). */
export const FINDING_REMEDIES = Object.freeze(['fix', 'redesign']);
export const FINDING_CONFIDENCE = Object.freeze(['high', 'medium', 'low']);
/** The number of consecutive review hand-backs with findings in one `/sdlc-execute` run at which the controller stops
 * the run: the repair has not converged (#787 AC10). The controller counts them in its own run state. */
export const MAX_REVIEW_ROUNDS = 4;
export const EXERCISED = Object.freeze(['real_entry_point', 'mocked', 'not_exercisable']);
const ROW_KINDS = Object.freeze(['acceptance', 'requirement', 'design-path', 'consumer', 'repair', 'integrated-spec']);
const FAILING_VERDICTS = ['fail', 'partial'];
const MAX_DESIGN_PATHS = 40;
// Commits the controller and finalizers make: they are not part of a repair.
const CONTROLLER_SUBJECT = /^(?:Revert "?)?(?:(?:feat|fix): deliver issue #\d+|docs: record (?:verification|PR evidence) for #\d+)/;

function defaultRun(command, args, options = {}) {
  return spawnSync(command, args, { encoding: 'utf8', ...options });
}
function ok(result) { return result && !result.error && result.status === 0; }
function lines(result) { return String(result?.stdout ?? '').split(/\r?\n/).filter(Boolean); }
const nonEmpty = (value) => typeof value === 'string' && value.trim().length > 0;
/** A `checked` entry is a non-empty string or a non-empty object (a trace or a matrix cell, #787 AC4). */
const checkedEntry = (value) => nonEmpty(value)
  || (value !== null && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length > 0);
const checkedList = (value) => Array.isArray(value) && value.length > 0 && value.every(checkedEntry);
/** An optional finding field left out: absent, null or an empty string. */
const absent = (value) => value === undefined || value === null || value === '';
/** The findings that are defects: every finding but an `info` note, which names no defect and no defect class (#787).
 * Every consumer of finding classes, convergence and hand-back findings filters through this one helper. */
export function defectFindings(findings) {
  return (Array.isArray(findings) ? findings : []).filter((finding) => finding && finding.severity !== 'info');
}
/** The distinct classes of a round's defect findings (`defectFindings`), in the order they were recorded. */
export function defectClasses(findings) {
  return [...new Set(defectFindings(findings).map((finding) => finding.class).filter(nonEmpty))];
}
/** `round` counts the reviews of one line of repairs; `missed` counts the defects an earlier round did not name,
 * so an `info` note never marks a review as not converging (#787). */
function convergenceOf(round, findings) {
  const missed = defectFindings(findings).filter((finding) => finding.origin === 'missed');
  return { round, missed: missed.length, classes: defectClasses(missed), notConverging: round >= 2 && missed.length > 0 };
}

/**
 * Whether a review closed with findings that are still open (#787 AC8): status `findings` and not settled in place. A
 * review settled in place (#791) wrote a passed handoff and the controller reset its round count, so the next review
 * reads it as passed and is round 1. This is the one test of a closed review's outcome that the round reads.
 */
export function closedWithFindings(record) {
  return record?.status === 'findings' && !record.settledAt && !record.settledHead;
}

/** The first of `relativePaths` under `cwd` that exists and is not a regular file, or null when every one may be written. */
function unsafeTarget(cwd, relativePaths) {
  for (const relativePath of relativePaths) {
    try { assertWritableTarget(join(cwd, relativePath)); } catch { return relativePath; }
  }
  return null;
}

export function reviewRecordPath(issue) { return `.nmg-sdlc/verification/${issue}-review.json`; }
export function reviewSummaryPath(issue) { return `.nmg-sdlc/verification/${issue}-review.md`; }
/** The stored review record for an issue, or null when it is absent, unsafe or malformed. */
export function readReview(cwd, issue) {
  const path = join(cwd, reviewRecordPath(issue));
  try {
    const stat = lstatSync(path);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 4 * 1024 * 1024) return null;
    const record = JSON.parse(readFileSync(path, 'utf8'));
    return record?.schemaVersion === 1 && record.issue === issue && Array.isArray(record.rows)
      && Array.isArray(record.findings) && Array.isArray(record.lenses) ? record : null;
  } catch { return null; }
}
function writeJson(cwd, relativePath, value) {
  writeFileSafely(join(cwd, relativePath), typeof value === 'string' ? value : `${JSON.stringify(value, null, 2)}\n`);
}

function headings(text, pattern) {
  return [...String(text).matchAll(pattern)].map((match) => ({ id: match[1], title: (match[2] ?? '').trim().slice(0, 200) }));
}
/** The error and state paths a design names: table rows and list items under headings that mention them. */
export function designPaths(design) {
  const paths = [];
  let inSection = false;
  let depth = 0;
  for (const line of String(design).split(/\r?\n/)) {
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      const relevant = /\b(?:errors?|failures?|states?|edge cases?|recovery)\b/i.test(heading[2]);
      if (relevant) { inSection = true; depth = heading[1].length; } else if (inSection && heading[1].length <= depth) inSection = false;
      continue;
    }
    if (!inSection) continue;
    const row = /^\|\s*([^|]+?)\s*\|/.exec(line);
    const item = /^\s*(?:[-*]|\d+\.)\s+(.+)$/.exec(line);
    const text = (row && !/^:?-{2,}/.test(row[1]) ? row[1] : item?.[1])?.replace(/[`*_]/g, '').trim();
    if (!text || /^(?:path|state|error|condition|scenario|case|failure|from|trigger|#)$/i.test(text)) continue;
    if (!paths.includes(text.slice(0, 200))) paths.push(text.slice(0, 200));
    if (paths.length === MAX_DESIGN_PATHS) break;
  }
  return paths;
}

/** The checklist rows the spec requires, before any verdict. */
export function checklistRows(cwd, issue, specPath) {
  const read = (name) => { try { return readFileSync(join(cwd, specPath, name), 'utf8'); } catch { return ''; } };
  const requirements = read('requirements.md');
  let acceptance = headings(requirements, /^#{2,4}\s+(AC[1-9]\d*)\s*[:.—-]?\s*(.*)$/gm);
  let functional = headings(requirements, /^\|\s*(FR[1-9]\d*)\s*\|\s*([^|]*)\|/gm);
  try {
    // A cumulative spec is reviewed for this issue's delivery slice only.
    const scope = inspectIssueSpecScope({ projectRoot: cwd, issueNumber: issue, specPath });
    const narrow = (rows, ids) => (Array.isArray(ids) && ids.length ? rows.filter((row) => ids.includes(row.id)) : rows);
    if (scope.status === 'scoped') {
      acceptance = narrow(acceptance, scope.delivery?.acceptanceCriteria);
      functional = narrow(functional, scope.delivery?.functionalRequirements);
    }
  } catch { /* an unreadable scope reviews the whole spec */ }
  const unique = (rows) => rows.filter((row, index) => rows.findIndex((other) => other.id === row.id) === index);
  const row = (kind, id, title) => ({ id, kind, title, verdict: null, evidence: '', ...(kind === 'acceptance' ? { exercised: null } : {}) });
  const named = designPaths(read('design.md'));
  return [
    ...unique(acceptance).map(({ id, title }) => row('acceptance', id, title)),
    ...unique(functional).map(({ id, title }) => row('requirement', id, title)),
    ...(named.length ? named.map((title, index) => row('design-path', `DP${index + 1}`, title))
      : [row('design-path', 'DP0', 'No error or state path was extracted from design.md: list each one the design names as its own design-path row, or record not_applicable with the reason')]),
    row('consumer', 'CONSUMERS', 'Consumers of every identifier, job name or contract this change introduces or extends: add one consumer row per consumer found, then record this row, or record not_applicable when the change introduces and extends none'),
  ];
}

/**
 * One `integrated-spec` row per already-merged issue whose work this branch's merges of the default branch resolved
 * or combined with (#772): its acceptance criteria that touch those files must still hold at this head.
 */
function integratedSpecRows(cwd, run, issue, base) {
  let specs = [];
  try { specs = integratedSpecs({ cwd, run, issue, base }); } catch { return []; }
  return specs.map((spec) => ({ id: `INTEGRATED-${spec.issue}`, kind: 'integrated-spec', verdict: null, evidence: '',
    title: `Merged work of #${spec.issue} (${spec.dir}) meets this branch in ${spec.files.join(', ')}: every acceptance criterion of that spec that these files serve still holds at this head, and its tests run in the gate` }));
}

function changedSince(cwd, run, base) {
  const response = run('git', ['diff', '--name-only', `${base}...HEAD`], { cwd });
  return ok(response) ? lines(response).filter((path) => !path.startsWith('.nmg-sdlc/')).sort() : [];
}
/** The paths the branch's own commits changed since `since`, leaving out merges of the default branch and controller commits. */
export function repairPathsSince(cwd, run, since) {
  const log = run('git', ['log', '--first-parent', '--no-merges', '--format=%H%x09%s', `${since}..HEAD`], { cwd });
  if (!ok(log)) return null;
  const paths = new Set();
  for (const line of lines(log)) {
    const [sha, ...subject] = line.split('\t');
    if (CONTROLLER_SUBJECT.test(subject.join('\t'))) continue;
    const changed = run('git', ['diff-tree', '--no-commit-id', '--name-only', '-r', sha], { cwd });
    if (!ok(changed)) return null;
    for (const path of lines(changed)) if (!path.startsWith('.nmg-sdlc/')) paths.add(path);
  }
  return [...paths].sort();
}

/**
 * Whether the next review after `previous` may be scoped: the repair touches only files inside the prior defect
 * findings' scope (their files, or the files the prior review covered when it had none). An `info` note names no
 * defect, so its files never widen the scope (`defectFindings`, #787).
 */
export function repairScope(previous, repairPaths) {
  const findingFiles = [...new Set(defectFindings(previous.findings).flatMap((finding) => finding.files ?? []))];
  const scope = findingFiles.length ? findingFiles : previous.reviewedPaths ?? [];
  const inside = declaredOverlap(repairPaths, scope);
  const outside = repairPaths.filter((path) => !inside.includes(path));
  return { scoped: repairPaths.length > 0 && outside.length === 0, outside, scope };
}

/**
 * Whether a passed review settled at `reviewedSha` still covers `head`: it is that head, or an ancestor with only
 * default-branch merges and controller commits (version preparation, its revert, the verification report) since.
 */
export function passedReviewCovers(cwd, run, reviewedSha, head) {
  if (!SHA.test(reviewedSha ?? '')) return false;
  if (reviewedSha === head) return true;
  if (!ok(run('git', ['merge-base', '--is-ancestor', reviewedSha, 'HEAD'], { cwd }))) return false;
  const repair = repairPathsSince(cwd, run, reviewedSha);
  return Array.isArray(repair) && repair.length === 0;
}

/**
 * The review record to restore from an issue's stage evidence (#791), or null. Evidence restores only a passed review
 * that still covers the checkout's HEAD; a stale, unreadable or missing review restores nothing and never throws. The
 * restored record keeps the evidence head, so the same coverage rule then decides the gate.
 */
export function restoredReviewRecord({ issue, evidence, cwd = process.cwd(), run = defaultRun } = {}) {
  if (evidence?.status !== 'passed' || !SHA.test(evidence.head ?? '')) return null;
  let current;
  try { current = head(cwd, run); } catch { return null; }
  if (!passedReviewCovers(cwd, run, evidence.head, current)) return null;
  return { schemaVersion: 1, issue, rows: [], findings: [], lenses: [], status: 'passed', headSha: evidence.head, restoredFrom: 'issue-evidence' };
}

/**
 * How the next review after a repair is scoped. `{ mode: 'scoped', priorHead, findings, repairPaths }` when the prior
 * review returned findings and every repaired path is one of the findings' files; otherwise `{ mode: 'full' }`,
 * naming `outsidePaths` when the repair reached outside them.
 */
export function reviewScope({ issue, cwd = process.cwd(), run = defaultRun } = {}) {
  const previous = readReview(cwd, issue);
  const findings = previous ? reviewFindings(previous) : [];
  if (!previous || !findings.length || !SHA.test(previous.headSha ?? '')
    || !ok(run('git', ['merge-base', '--is-ancestor', previous.headSha, 'HEAD'], { cwd }))) return { mode: 'full' };
  const repairPaths = repairPathsSince(cwd, run, previous.headSha);
  if (!repairPaths) return { mode: 'full' };
  const scope = repairScope(previous, repairPaths);
  return scope.outside.length ? { mode: 'full', priorHead: previous.headSha, outsidePaths: scope.outside }
    : { mode: 'scoped', priorHead: previous.headSha, findings, repairPaths };
}

function head(cwd, run) {
  const response = run('git', ['rev-parse', 'HEAD'], { cwd });
  const sha = String(response?.stdout ?? '').trim();
  if (!ok(response) || !SHA.test(sha)) throw Object.assign(new Error('review head is unreadable'), { reasonCode: 'review_head_unreadable' });
  return sha;
}

/** Creates the review checklist for the current HEAD, or returns the one already open for it. */
export function initReview({ issue, spec, base = 'main', cwd = process.cwd(), run = defaultRun, restart = false, now = () => new Date() } = {}) {
  const specPath = String(spec ?? '').split('\\').join('/').replace(/\/$/, '');
  const headSha = head(cwd, run);
  const previous = readReview(cwd, issue);
  if (previous && previous.headSha === headSha && previous.specPath === specPath && !restart) {
    return { record: previous, resumed: true };
  }
  const rows = [...checklistRows(cwd, issue, specPath), ...integratedSpecRows(cwd, run, issue, base)];
  const baseRef = ok(run('git', ['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${base}`], { cwd })) ? `origin/${base}` : base;
  const reviewedPaths = changedSince(cwd, run, baseRef);
  const record = {
    schemaVersion: 1, issue, specPath, headSha, baseRef: base, mode: 'full', previous: null,
    round: 1, priorClasses: [], reviewedPaths, repairPaths: [], previousFindings: [],
    lenses: REVIEW_LENSES.map((id) => ({ id, status: 'pending', summary: '', checked: [] })),
    rows, findings: [], dropped: [], status: 'pending', createdAt: now().toISOString(),
  };
  const finalized = previous && ['passed', 'findings'].includes(previous.status) && previous.specPath === specPath
    && SHA.test(previous.headSha ?? '') && previous.headSha !== headSha
    && ok(run('git', ['merge-base', '--is-ancestor', previous.headSha, 'HEAD'], { cwd }));
  if (finalized) {
    const repairPaths = repairPathsSince(cwd, run, previous.headSha);
    const scope = repairPaths ? repairScope(previous, repairPaths) : { scoped: false, outside: [] };
    // A review settled in place counts as passed (`closedWithFindings`), so the review after it is round 1.
    record.previous = { headSha: previous.headSha, status: closedWithFindings(previous) ? 'findings' : 'passed' };
    // A review after one that closed with findings is the next round; the round is informational, and the controller
    // never reads it to stop a run (#787 AC8, AC10). A record from before #787 has no round and counts as round 1 (AC15).
    if (closedWithFindings(previous)) {
      const earlier = Number.isInteger(previous.round) && previous.round >= 1 ? previous.round : 1;
      record.round = earlier + 1;
      record.priorClasses = [...(Array.isArray(previous.priorClasses) ? previous.priorClasses : []),
        { round: earlier, classes: defectClasses(previous.findings) }];
    }
    record.repairPaths = repairPaths ?? [];
    record.previousFindings = previous.findings;
    if (scope.scoped) {
      // Rows a prior finding named, and rows that did not pass, are checked again; the rest keep their verdicts.
      const recheck = new Set(previous.findings.flatMap((finding) => finding.rows ?? []));
      const carried = new Map(previous.rows.filter((row) => row.kind !== 'repair').map((row) => [row.id, row]));
      record.mode = 'scoped';
      record.rows = [
        ...rows.filter((row) => !carried.has(row.id)),
        ...[...carried.values()].map((row) => (recheck.has(row.id) || !['pass', 'not_applicable'].includes(row.verdict)
          ? { ...row, verdict: null, evidence: '', carried: false, ...(row.kind === 'acceptance' ? { exercised: null } : {}) }
          : { ...row, carried: true })),
        { id: 'REPAIR', kind: 'repair', title: `Repair diff since ${previous.headSha.slice(0, 12)}: ${record.repairPaths.join(', ')}`, verdict: null, evidence: '' },
      ];
    } else {
      record.scopeEscape = scope.outside;
    }
  } else if (previous && previous.specPath === specPath && previous.previous?.status === 'findings'
    && SHA.test(previous.previous.headSha ?? '') && (previous.headSha === headSha || previous.status === 'pending')
    && ok(run('git', ['merge-base', '--is-ancestor', previous.previous.headSha, 'HEAD'], { cwd }))) {
    // A review restarted at its head, or left pending before a further repair, is redone in full: it keeps the round,
    // the earlier rounds' classes and the hand-back it continues, whose findings it confirms fixed.
    record.round = recordRound(previous);
    record.priorClasses = Array.isArray(previous.priorClasses) ? previous.priorClasses : [];
    record.previous = { headSha: previous.previous.headSha, status: 'findings' };
    record.repairPaths = repairPathsSince(cwd, run, previous.previous.headSha) ?? [];
    record.previousFindings = Array.isArray(previous.previousFindings) ? previous.previousFindings : [];
  }
  writeJson(cwd, reviewRecordPath(issue), record);
  return { record, resumed: false };
}

/** The record's round: a review after a hand-back with findings is at least round 2, whatever the record says, so a
 * record edited without its round still needs every finding's origin (#787 AC8). */
export function recordRound(record) {
  const round = Number.isInteger(record.round) && record.round >= 1 ? record.round : 1;
  return record.previous?.status === 'findings' ? Math.max(round, 2) : round;
}

function unevaluated(record, required) {
  const gaps = [];
  for (const id of required) if (!record.rows.some((row) => row.id === id)) gaps.push(`${id} (row removed)`);
  for (const row of record.rows) {
    if (!row || typeof row.id !== 'string' || !ROW_KINDS.includes(row.kind)) { gaps.push(`${row?.id ?? '(unnamed row)'} (invalid row)`); continue; }
    if (!REVIEW_VERDICTS.includes(row.verdict)) gaps.push(`${row.id} (no verdict)`);
    else if (typeof row.evidence !== 'string' || !row.evidence.trim()) gaps.push(`${row.id} (no evidence)`);
    else if (row.kind === 'acceptance' && row.verdict !== 'not_applicable' && !EXERCISED.includes(row.exercised)) gaps.push(`${row.id} (exercised not recorded)`);
  }
  if (!record.rows.some((row) => row?.kind === 'design-path')) gaps.push('design-path (no row)');
  for (const id of REVIEW_LENSES) {
    const lens = record.lenses.find((entry) => entry?.id === id);
    if (lens?.status === 'complete') {
      // A complete lens says what it checked: an empty list is no evidence the lens ran (#787 AC4).
      if (!checkedList(lens.checked)) gaps.push(`lens:${id} (checked needs at least one entry, each a non-empty string or object)`);
      continue;
    }
    if (OPTIONAL_LENSES.includes(id) && lens?.status === 'not_run' && typeof lens.summary === 'string' && lens.summary.trim()) continue;
    gaps.push(`lens:${id} (${OPTIONAL_LENSES.includes(id) && lens?.status === 'not_run' ? 'not_run needs a summary saying why' : 'not complete'})`);
  }
  if (record.dropped !== undefined && !Array.isArray(record.dropped)) gaps.push('dropped (must be a list)');
  // A refuted lead names its lens and the reason it was dropped, so no lead disappears without one (#787 AC1).
  (Array.isArray(record.dropped) ? record.dropped : []).forEach((lead, index) => {
    if (!lead || !REVIEW_LENSES.includes(lead.lens) || !nonEmpty(lead.summary) || !nonEmpty(lead.reason)) gaps.push(`dropped ${index + 1} (needs lens, summary and reason)`);
  });
  const round = recordRound(record);
  record.findings.forEach((finding, index) => {
    const name = finding?.id ?? index + 1;
    if (!finding || typeof finding.summary !== 'string' || !finding.summary.trim() || !REVIEW_SEVERITIES.includes(finding.severity)
      || !REVIEW_LENSES.includes(finding.lens) || !Array.isArray(finding.files) || !finding.files.every((file) => typeof file === 'string' && file)) {
      gaps.push(`finding ${name} (needs summary, severity, lens and files)`);
      return;
    }
    // An info note needs only the current fields; every other finding says its class, sweep and confidence (#787 AC2).
    if (finding.severity === 'info') return;
    if (!nonEmpty(finding.class) || !nonEmpty(finding.sweep) || !FINDING_CONFIDENCE.includes(finding.confidence)) {
      gaps.push(`finding ${name} (needs class, sweep and confidence)`);
    }
    if (!absent(finding.remedy) && !FINDING_REMEDIES.includes(finding.remedy)) gaps.push(`finding ${name} (remedy must be fix or redesign)`);
    // From round 2 every finding says whether the repair left it, reintroduced it, or missed it (#787 AC8).
    if (!FINDING_ORIGINS.includes(finding.origin) && (round >= 2 || !absent(finding.origin))) {
      gaps.push(`finding ${name} (needs origin: unfixed, regression or missed)`);
    }
  });
  return gaps;
}

/** Every finding of the review: the recorded ones, plus one for each failing row that no defect finding names. */
export function reviewFindings(record) {
  // Only a defect finding accounts for a failing row: a row that only an info note names is still a blocking finding,
  // so its repair is reviewed again (#787).
  const named = new Set(defectFindings(record.findings).flatMap((finding) => finding.rows ?? []));
  const implied = record.rows.filter((row) => FAILING_VERDICTS.includes(row.verdict) && !named.has(row.id))
    .map((row) => ({ id: `row:${row.id}`, lens: row.kind === 'design-path' ? 'failure-paths' : 'acceptance', severity: 'blocking',
      rows: [row.id], files: [], summary: `${row.id} is ${row.verdict}: ${row.evidence}` }));
  return [...record.findings.map((finding, index) => ({ id: finding.id ?? `F${index + 1}`, rows: [], ...finding })), ...implied];
}

const cell = (value) => String(value ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
/** One finding of the summary: its id, severity and lens, then the class, sweep, confidence, origin and remedy it records. */
function findingLine(finding) {
  const fields = ['class', 'sweep', 'confidence', 'origin', 'remedy'].filter((name) => nonEmpty(finding[name]))
    .map((name) => `${name}: ${cell(finding[name])}`);
  return `- **${finding.id}** [${finding.severity}, ${finding.lens}] ${cell(finding.summary)}${finding.files.length ? ` (files: ${finding.files.join(', ')})` : ''}${fields.length ? `; ${fields.join('; ')}` : ''}`;
}

function summaryMarkdown(record, findings) {
  const mocked = record.rows.filter((row) => row.exercised === 'mocked').map((row) => row.id);
  return [
    `# Review checklist for #${record.issue}`, '',
    `**Reviewed head**: ${record.headSha}`,
    `**Round**: ${recordRound(record)}`,
    `**Mode**: ${record.mode}${record.previous ? ` (previous review at ${record.previous.headSha}: ${record.previous.status})` : ''}`,
    `**Result**: ${record.status}`, '',
    '| Row | Kind | Verdict | Exercised | Evidence |', '|-----|------|---------|-----------|----------|',
    ...record.rows.map((row) => `| ${cell(row.id)} | ${row.kind} | ${row.verdict}${row.carried ? ' (carried)' : ''} | ${row.exercised ?? '—'} | ${cell(row.evidence)} |`),
    '', '## Lenses', '',
    ...record.lenses.map((lens) => `- ${lens.id}: ${lens.status}${lens.summary ? ` — ${cell(lens.summary)}` : ''}`),
    '', '## Findings', '',
    ...(findings.length ? findings.map(findingLine) : ['None.']),
    '', '## Criteria whose tests mock the path under test', '',
    mocked.length ? mocked.map((id) => `- ${id}`).join('\n') : 'None.', '',
    '## Dropped leads', '',
    ...((record.dropped ?? []).length ? record.dropped.map((lead) => `- [${lead.lens}] ${cell(lead.summary)} — ${cell(lead.reason)}`) : ['None.']),
    '',
  ].join('\n');
}

/** The finding fields a repair needs: its class, sweep, confidence, origin and remedy, beside the finding itself (#787). */
function handoffFinding({ id, severity, lens, files, summary, class: defect, sweep, confidence, origin, remedy }) {
  return { id, severity, lens, files, summary, class: defect, sweep, confidence, origin, remedy };
}

function reviewHandoff(issue, status, summary, fields) {
  return { schemaVersion: 1, issue, step: 'verify', phase: 'review', status, intervention: false, summary,
    artifacts: [reviewRecordPath(issue), reviewSummaryPath(issue)], next: status === 'passed' ? 'verify' : 'implement',
    reasonCode: status === 'passed' ? null : 'review_findings', ...fields };
}

/**
 * Closes the review and writes the verify handoff. Returns `{ status, stdout, stderr, handoff }`: status 0 for a
 * passed review, 1 for a hand-back with findings, and 1 with no handoff when the checklist is refused.
 */
export function finalizeReview({ issue, spec, cwd = process.cwd(), run = defaultRun, now = () => new Date() } = {}) {
  const specPath = String(spec ?? '').split('\\').join('/').replace(/\/$/, '');
  const refuse = (reasonCode, detail) => ({ status: 1, handoff: null, stderr: '',
    stdout: `NMG_SDLC_REVIEW_REFUSED: ${JSON.stringify({ issue, reasonCode, ...detail })}\n` });
  const specDir = resolveSpecDir(cwd, issue);
  if (specDir !== resolve(cwd, specPath) || !isSpecApproved(specDir, issue)) return refuse('spec_not_approved', {});
  const record = readReview(cwd, issue);
  if (!record || record.specPath !== specPath) return refuse('review_record_missing', { record: reviewRecordPath(issue) });
  if (record.headSha !== head(cwd, run)) return refuse('review_head_changed', { reviewedHead: record.headSha });
  const required = [...checklistRows(cwd, issue, specPath), ...integratedSpecRows(cwd, run, issue, record.baseRef ?? 'main')]
    .filter((row) => ['acceptance', 'requirement', 'consumer', 'integrated-spec'].includes(row.kind)).map((row) => row.id);
  const gaps = unevaluated(record, required);
  // A review with a row, lens or finding left unevaluated cannot be handed back or passed.
  if (gaps.length) return refuse('review_checklist_incomplete', { unevaluated: gaps });
  const findings = reviewFindings(record);
  // Every finding goes back in one handoff; only an `info` note leaves the review passed.
  const failing = record.rows.some((row) => FAILING_VERDICTS.includes(row.verdict));
  const returned = failing ? findings : defectFindings(findings);
  const blocking = findings.filter((finding) => finding.severity === 'blocking');
  const mocked = record.rows.filter((row) => row.exercised === 'mocked').map((row) => row.id);
  const round = recordRound(record);
  const convergence = convergenceOf(round, findings);
  // A review that keeps finding defects no earlier round named tells the repair to change approach, not to patch again (#787 AC9).
  const repairNote = convergence.notConverging
    ? `The repair must replace the approach for each missed class (${convergence.classes.join('; ') || 'none named'}) with one that holds by construction, fix every instance of each class, and add an always-check rule for each class to the project's REVIEW.md. `
    : '';
  const handoffPath = `.nmg-sdlc/handoffs/${issue}-verify.json`;
  // Every target is checked before the first write, so the record never closes without its summary and handoff.
  const unsafe = unsafeTarget(cwd, [handoffPath, reviewRecordPath(issue), reviewSummaryPath(issue)]);
  if (unsafe === handoffPath) return refuse('handoff_target_unsafe', {});
  if (unsafe) return refuse('review_target_unsafe', { target: unsafe });
  // A review whose rows all pass and whose findings are all `minor`, each naming its files, is handed back marked for
  // repair in place (#791): the review worker repairs them and settles the review. Anything else is handed back as before.
  // A not-converging review goes to implement instead: its repair adds a REVIEW.md rule, outside the findings' files (#787 AC9).
  const repairInPlace = !failing && !convergence.notConverging && returned.length > 0 && returned.every((finding) => finding.severity === 'minor' && finding.files.length > 0)
    ? returned.map((finding) => finding.id) : [];
  record.status = returned.length ? 'findings' : 'passed';
  if (repairInPlace.length) record.repairInPlace = repairInPlace;
  else delete record.repairInPlace;
  record.mockedEntryPoints = mocked;
  record.finalizedAt = now().toISOString();
  writeJson(cwd, reviewRecordPath(issue), record);
  writeJson(cwd, reviewSummaryPath(issue), summaryMarkdown(record, findings));
  const listed = findings.map((finding) => `${finding.id} [${finding.severity}] ${finding.summary}`).join('; ').slice(0, 6000);
  const handoff = returned.length
    ? reviewHandoff(issue, 'failed', `${repairNote}Review of #${issue} at ${record.headSha.slice(0, 12)} found ${findings.length} finding(s), ${blocking.length} blocking, with no validation run: ${listed}`,
      { reviewHead: record.headSha, mockedEntryPoints: mocked, round, convergence, ...(repairInPlace.length ? { repairInPlace } : {}),
        findings: findings.map(handoffFinding) })
    : reviewHandoff(issue, 'passed', `Review of #${issue} passed at ${record.headSha.slice(0, 12)}${findings.length ? ` with ${findings.length} non-blocking finding(s): ${listed}` : ''}${mocked.length ? `; criteria tested through mocks: ${mocked.join(', ')}` : ''}`,
      { reviewHead: record.headSha, mockedEntryPoints: mocked, round, convergence });
  writeJson(cwd, handoffPath, handoff);
  return { status: returned.length ? 1 : 0, stdout: `NMG_SDLC_HANDOFF: ${handoffPath}\n`, stderr: '', handoff, handoffPath };
}

/** The `owner/repo` of the origin remote, lowercased, or null when it is not a GitHub remote. */
function originRepository(cwd, run) {
  const remote = run('git', ['remote', 'get-url', 'origin'], { cwd });
  const match = ok(remote) ? /github\.com[:/]([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/.exec(String(remote.stdout ?? '').trim()) : null;
  return match ? `${match[1]}/${match[2]}`.toLowerCase() : null;
}

/**
 * Names the follow-up issues a refused settle was given in the summary of the failed review handoff `finalize` wrote,
 * which the controller hands to implement as the `review_findings` evidence: the issues stay open, and implement, which
 * repairs those findings anyway, can name them to be closed (#791). Any other handoff is left as it is.
 */
function recordFollowUps(cwd, issue, followUps, reason) {
  const filed = followUps.filter(({ url }) => /^https:\/\/github\.com\/[^/\s]+\/[^/\s]+\/issues\/\d+$/.test(String(url)));
  if (!filed.length) return;
  const handoffPath = `.nmg-sdlc/handoffs/${issue}-verify.json`;
  const absolute = join(cwd, handoffPath);
  try {
    if (!existsSync(absolute) || lstatSync(absolute).isSymbolicLink() || !lstatSync(absolute).isFile()) return;
    const handoff = JSON.parse(readFileSync(absolute, 'utf8'));
    if (handoff?.issue !== issue || handoff.status !== 'failed' || handoff.reasonCode !== 'review_findings') return;
    const named = filed.map(({ id, url }) => `${id} ${url}`).join(', ');
    if (typeof handoff.summary !== 'string' || handoff.summary.includes(named)) return;
    handoff.summary = `${handoff.summary}; settle refused (${reason}); follow-up issues filed and still open: ${named}`;
    writeJson(cwd, handoffPath, handoff);
  } catch { /* an unreadable handoff is left for the controller to report */ }
}

/**
 * Closes a review that was handed back for repair in place (#791). Refuses with `review_settle_refused`, leaving the
 * failed handoff as it is, unless the review was marked for repair in place and finalized at an ancestor of HEAD; the
 * repair changed a file of every finding it did not defer; the repair stays inside the files of the findings it
 * repaired; the branch is clean and pushed; and every finding that was not repaired has a follow-up issue in this
 * repository. Returns the same shape as `finalizeReview`.
 */
export function settleReview({ issue, spec, followUps = [], cwd = process.cwd(), run = defaultRun, now = () => new Date() } = {}) {
  const specPath = String(spec ?? '').split('\\').join('/').replace(/\/$/, '');
  const refuse = (reason, detail = {}) => {
    recordFollowUps(cwd, issue, followUps, reason);
    return { status: 1, handoff: null, stderr: '',
      stdout: `NMG_SDLC_REVIEW_REFUSED: ${JSON.stringify({ issue, reasonCode: 'review_settle_refused', reason, ...detail })}\n` };
  };
  const specDir = resolveSpecDir(cwd, issue);
  if (specDir !== resolve(cwd, specPath) || !isSpecApproved(specDir, issue)) return refuse('spec_not_approved');
  const record = readReview(cwd, issue);
  if (!record || record.specPath !== specPath) return refuse('review_record_missing', { record: reviewRecordPath(issue) });
  if (record.status !== 'findings' || !Array.isArray(record.repairInPlace) || !record.repairInPlace.length) return refuse('not_marked_repair_in_place');
  let current;
  try { current = head(cwd, run); } catch { return refuse('review_head_unreadable'); }
  if (!SHA.test(record.headSha ?? '') || !ok(run('git', ['merge-base', '--is-ancestor', record.headSha, 'HEAD'], { cwd }))) return refuse('review_not_ancestor');
  const findings = reviewFindings(record);
  const inPlace = record.repairInPlace.map((id) => findings.find((finding) => finding.id === id));
  if (inPlace.some((finding) => !finding)) return refuse('repair_in_place_finding_missing');
  // A follow-up names a finding handed back for repair in place and an issue in this repository.
  const repository = originRepository(cwd, run);
  const deferred = new Map();
  for (const { id, url } of followUps) {
    if (!record.repairInPlace.includes(id)) return refuse('follow_up_not_in_repair_in_place', { id });
    const match = /^https:\/\/github\.com\/([^/\s]+)\/([^/\s]+)\/issues\/\d+$/.exec(String(url));
    if (!match || !repository || `${match[1]}/${match[2]}`.toLowerCase() !== repository) return refuse('follow_up_not_in_repository', { id, url });
    deferred.set(id, url);
  }
  const repair = repairPathsSince(cwd, run, record.headSha);
  if (!repair) return refuse('repair_unreadable');
  const repaired = inPlace.filter((finding) => !deferred.has(finding.id));
  // A finding that is not deferred must have been repaired: the repair changed at least one of its files.
  // Matched as the scope check is, so a finding that names a directory or a glob is repaired by a file inside it.
  const unrepaired = repaired.filter((finding) => declaredOverlap(repair, finding.files).length === 0);
  if (unrepaired.length) return refuse('finding_unrepaired', { findings: unrepaired.map((finding) => finding.id) });
  // The repair stays inside the files of the findings it repaired; a repair that repaired no finding is not in place.
  const outside = repaired.length ? repairScope({ ...record, findings: repaired }, repair).outside : repair;
  if (repair.length && (!repaired.length || outside.length)) return refuse('repair_outside_findings', { outside });
  const dirty = run('git', ['status', '--porcelain'], { cwd });
  if (!ok(dirty) || lines(dirty).length) return refuse('branch_not_clean');
  const upstream = run('git', ['rev-parse', '--verify', '--quiet', '@{u}'], { cwd });
  if (!ok(upstream) || String(upstream.stdout ?? '').trim() !== current) return refuse('repair_not_pushed');
  const handoffPath = `.nmg-sdlc/handoffs/${issue}-verify.json`;
  // Every target is checked before the first write, so the record never settles without its summary and handoff.
  const unsafe = unsafeTarget(cwd, [handoffPath, reviewRecordPath(issue), reviewSummaryPath(issue)]);
  if (unsafe === handoffPath) return refuse('handoff_target_unsafe');
  if (unsafe) return refuse('review_target_unsafe', { target: unsafe });
  const deferredList = inPlace.filter((finding) => deferred.has(finding.id)).map((finding) => ({ id: finding.id, url: deferred.get(finding.id) }));
  const repairedIds = repaired.map((finding) => finding.id);
  record.settledAt = now().toISOString();
  record.settledHead = current;
  record.settledPaths = repair;
  record.deferred = deferredList;
  // Nothing was repaired: every finding is deferred, so the review passes at the head it reviewed.
  if (!repair.length) record.status = 'passed';
  const summaryPath = join(cwd, reviewSummaryPath(issue));
  const priorSummary = existsSync(summaryPath) ? readFileSync(summaryPath, 'utf8') : '';
  const addition = ['', '## Settled', '', `- Settled head: ${current}`, `- Repaired in place: ${repairedIds.join(', ') || 'none'}`,
    `- Repair paths: ${repair.join(', ') || 'none'}`, ...deferredList.map(({ id, url }) => `- Deferred: ${id} to ${url}`), ''].join('\n');
  const summary = `Review of #${issue} settled at ${current.slice(0, 12)}: ${repairedIds.length ? `repaired in place ${repairedIds.join(', ')}` : 'no repair needed'}${deferredList.length ? `; deferred to follow-up ${deferredList.map(({ id, url }) => `${id} ${url}`).join(', ')}` : ''}`;
  const handoff = reviewHandoff(issue, 'passed', summary, { reviewHead: current, settledHead: current, repairInPlace: record.repairInPlace,
    deferred: deferredList, mockedEntryPoints: record.mockedEntryPoints ?? [] });
  writeJson(cwd, reviewRecordPath(issue), record);
  writeJson(cwd, reviewSummaryPath(issue), `${priorSummary}${addition}`);
  writeJson(cwd, handoffPath, handoff);
  return { status: 0, stdout: `NMG_SDLC_HANDOFF: ${handoffPath}\n`, stderr: '', handoff, handoffPath };
}

function parseCli(argv) {
  const [command, ...rest] = argv;
  if (!['init', 'finalize', 'settle', 'status'].includes(command)) return null;
  const options = { command, restart: false, followUps: [] };
  for (let index = 0; index < rest.length; index += 1) {
    if (rest[index] === '--restart') { options.restart = true; continue; }
    if (rest[index] === '--follow-up') {
      // `--follow-up ID=URL`, repeated once per finding deferred to a follow-up issue; only `settle` takes them.
      const pair = rest[index + 1];
      const split = typeof pair === 'string' ? pair.indexOf('=') : -1;
      if (command !== 'settle' || split <= 0) return null;
      options.followUps.push({ id: pair.slice(0, split), url: pair.slice(split + 1) });
      index += 1;
      continue;
    }
    const name = { '--issue': 'issue', '--spec': 'spec', '--base': 'base', '--controller-run-id': 'controllerRunId' }[rest[index]];
    if (!name || rest[index + 1] === undefined || options[name] !== undefined) return null;
    options[name] = rest[index += 1];
  }
  if (!/^#?[1-9]\d*$/.test(options.issue ?? '')) return null;
  options.issue = Number(String(options.issue).replace(/^#/, ''));
  if (!new RegExp(`^specs/${options.issue}-[^/]+/?$`).test(String(options.spec ?? '').split('\\').join('/'))) return null;
  return options;
}

export function runCli(argv = process.argv.slice(2)) {
  const options = parseCli(argv);
  if (!options) { process.stderr.write(`${USAGE}\n`); return 2; }
  if (options.command === 'status') {
    const record = readReview(process.cwd(), options.issue);
    process.stdout.write(`${JSON.stringify(record ? { ok: true, status: record.status, mode: record.mode, headSha: record.headSha,
      rows: record.rows.length, findings: record.findings.length } : { ok: false, reasonCode: 'review_record_missing' })}\n`);
    return record ? 0 : 1;
  }
  let leaseContext;
  try { leaseContext = enterControllerLease({ projectRoot: process.cwd(), runId: options.controllerRunId }); } catch (error) {
    process.stdout.write(`${error?.reasonCode ?? 'controller_lease_held'}\n`);
    return 1;
  }
  try {
    if (options.command === 'init') {
      const { record, resumed } = initReview(options);
      process.stdout.write(`${JSON.stringify({ ok: true, resumed, record: reviewRecordPath(options.issue), mode: record.mode, round: recordRound(record),
        headSha: record.headSha, rows: record.rows.map(({ id, kind, verdict, carried }) => ({ id, kind, verdict, ...(carried ? { carried } : {}) })),
        lenses: REVIEW_LENSES, repairPaths: record.repairPaths, previousFindings: record.previousFindings,
        ...(record.scopeEscape?.length ? { fullReviewBecause: record.scopeEscape } : {}) }, null, 2)}\n`);
      return 0;
    }
    const outcome = options.command === 'settle' ? settleReview(options) : finalizeReview(options);
    process.stdout.write(outcome.stdout);
    return outcome.status;
  } catch (error) {
    process.stdout.write(`${JSON.stringify({ ok: false, reasonCode: error.reasonCode ?? 'review_failed', summary: error.message })}\n`);
    return 1;
  } finally {
    if (leaseContext?.owned) releaseControllerLease(leaseContext.lease);
  }
}

if (isCliEntry(import.meta.url)) process.exitCode = runCli();
