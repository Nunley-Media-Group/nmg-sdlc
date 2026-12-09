#!/usr/bin/env node

/** The verify review (#819). One full review, then at most one re-check of the repair.
 *
 * `init` writes the review record `.nmg-sdlc/verification/<N>-review.json` with the checklist the reviewer must judge:
 * every acceptance criterion or scenario of the spec, every error and state path the design names, and the consumers
 * of what the change introduces. After a repair of blocking findings, `init` writes a re-check instead: one row per
 * blocking finding and one row for the repair diff, and only the repair diff is in scope.
 *
 * `finalize` refuses a row or lens without a verdict, then sorts the findings. A finding blocks only when it is a
 * failed acceptance or failure-path row, or a defect with evidence (a failing test, a command that reproduces it, or
 * the exact criterion it violates). Everything else is non-blocking and goes to one follow-up issue, never back to
 * implement. A re-check finding outside the repair diff is non-blocking. The verify handoff lists both. */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { inspectIssueSpecScope, resolveSpecDir, specShapeOf } from './issue-spec-scope.mjs';
import { isCliEntry } from './plugin-controller-path.mjs';

const USAGE = 'Usage: node scripts/sdlc-review.mjs <init|finalize|status> --issue N [--spec specs/N-SLUG] [--base BRANCH] [--restart]';
const SHA = /^[0-9a-f]{40}$/;
export const REVIEW_LENSES = Object.freeze(['acceptance', 'failure-paths', 'test-quality', 'correctness']);
/** `correctness` runs Claude Code's `/code-review` skill; where the skill is missing it is recorded `not_run`. */
export const OPTIONAL_LENSES = Object.freeze(['correctness']);
export const REVIEW_VERDICTS = Object.freeze(['pass', 'fail', 'partial', 'not_applicable']);
export const EVIDENCE_KINDS = Object.freeze(['test', 'command', 'criterion']);
/** One full review and one re-check per delivery (#819 AC4). */
export const MAX_REVIEW_ROUNDS = 2;
const ROW_KINDS = Object.freeze(['acceptance', 'requirement', 'design-path', 'consumer', 'finding', 'repair', 'checklist']);
/** Row kinds whose failure is itself a blocking finding. */
const BLOCKING_ROW_KINDS = new Set(['acceptance', 'design-path', 'finding']);
const MAX_DESIGN_PATHS = 40;

function defaultRun(command, args, options = {}) { return spawnSync(command, args, { encoding: 'utf8', ...options }); }
const ok = (result) => result && !result.error && result.status === 0;
const lines = (result) => String(result?.stdout ?? '').split(/\r?\n/).filter(Boolean);
const nonEmpty = (value) => typeof value === 'string' && value.trim().length > 0;

export function reviewRecordPath(issue) { return `.nmg-sdlc/verification/${issue}-review.json`; }
export function reviewHandoffPath(issue) { return `.nmg-sdlc/handoffs/${issue}-verify.json`; }

export function readReview(cwd, issue) {
  try {
    const record = JSON.parse(readFileSync(join(cwd, reviewRecordPath(issue)), 'utf8'));
    return record && record.schemaVersion === 2 && record.issue === issue ? record : null;
  } catch { return null; }
}
function writeJson(cwd, relativePath, value) {
  const path = join(cwd, relativePath);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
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
/** `Scenario:` titles in Gherkin text, fenced or not. */
function scenarios(text) {
  return [...String(text).matchAll(/^\s*Scenario(?: Outline)?:\s*(.+)$/gm)].map((match, index) => ({ id: `S${index + 1}`, title: match[1].trim().slice(0, 200) }));
}
/** The REVIEW.md always-check rules, one row each (#808 AC1). */
export function reviewMdRules(cwd) {
  let text = '';
  try { text = readFileSync(join(cwd, 'REVIEW.md'), 'utf8'); } catch { return []; }
  const rules = [];
  let inAlways = false;
  for (const line of text.split(/\r?\n/)) {
    const heading = /^#{1,6}\s+(.*)$/.exec(line);
    if (heading) { inAlways = /always/i.test(heading[1]); continue; }
    const item = inAlways && /^\s*[-*]\s+(.+)$/.exec(line);
    if (item) rules.push(item[1].trim().slice(0, 200));
  }
  return rules.slice(0, 40);
}

/** The spec directory of `issue` (relative), its shape and file names, or null. */
export function specOf(cwd, issue, spec = null) {
  const dir = spec ? join(cwd, spec) : resolveSpecDir(cwd, issue);
  if (!dir || !existsSync(dir)) return null;
  let names = [];
  try { names = readdirSync(dir); } catch { return null; }
  const relative = dir.slice(cwd.length + 1).split('\\').join('/');
  return { path: spec ?? relative, shape: specShapeOf(names), names };
}

/** The checklist rows the spec requires, before any verdict. Both spec shapes are read (#824 AC4). */
export function checklistRows(cwd, issue, specPath) {
  const read = (name) => { try { return readFileSync(join(cwd, specPath ?? '', name), 'utf8'); } catch { return ''; } };
  const single = read('spec.md');
  const requirements = single || read('requirements.md');
  const gherkin = `${single}\n${read('feature.gherkin')}`;
  let acceptance = headings(requirements, /^#{2,4}\s+(AC[1-9]\d*)\s*[:.—-]?\s*(.*)$/gm);
  let functional = headings(requirements, /^\|\s*(FR[1-9]\d*)\s*\|\s*([^|]*)\|/gm);
  if (!single && specPath) {
    try {
      const scope = inspectIssueSpecScope({ projectRoot: cwd, issueNumber: issue, specPath });
      const narrow = (rows, ids) => (Array.isArray(ids) && ids.length ? rows.filter((row) => ids.includes(row.id)) : rows);
      if (scope.status === 'scoped') {
        acceptance = narrow(acceptance, scope.delivery?.acceptanceCriteria);
        functional = narrow(functional, scope.delivery?.functionalRequirements);
      }
    } catch { /* an unreadable scope reviews the whole spec */ }
  }
  if (!acceptance.length) acceptance = scenarios(gherkin);
  const unique = (rows) => rows.filter((row, index) => rows.findIndex((other) => other.id === row.id) === index);
  const row = (kind, id, title) => ({ id, kind, title, verdict: null, evidence: '' });
  const named = designPaths(`${read('design.md')}\n${single}`);
  return [
    ...(acceptance.length ? unique(acceptance).map(({ id, title }) => row('acceptance', id, title))
      : [row('acceptance', 'AC0', 'The issue\'s acceptance criteria (the spec names none): judge each criterion the issue states')]),
    ...unique(functional).map(({ id, title }) => row('requirement', id, title)),
    ...(named.length ? named.map((title, index) => row('design-path', `DP${index + 1}`, title))
      : [row('design-path', 'DP0', 'Error and state paths of the change: list each one as its own design-path row, or record not_applicable with the reason')]),
    ...reviewMdRules(cwd).map((title, index) => row('checklist', `RM${index + 1}`, title)),
    row('consumer', 'CONSUMERS', 'Consumers of every identifier, job name or contract this change introduces or extends: add one consumer row per consumer found, then record this row, or record not_applicable when the change introduces and extends none'),
  ];
}

function headOf(cwd, run) {
  const value = String(run('git', ['rev-parse', 'HEAD'], { cwd })?.stdout ?? '').trim();
  if (!SHA.test(value)) throw new Error('review_head_unreadable');
  return value;
}
function changedPaths(cwd, run, range) { return lines(run('git', ['diff', '--name-only', range, '--'], { cwd })).filter((path) => !path.startsWith('.nmg-sdlc/')); }

/** Writes the review record for this head. Returns `{ record, resumed }`. */
export function initReview({ issue, spec = null, base = 'main', cwd = process.cwd(), run = defaultRun, restart = false, now = () => new Date() } = {}) {
  const found = specOf(cwd, issue, spec);
  const specPath = found?.path ?? null;
  const headSha = headOf(cwd, run);
  const previous = readReview(cwd, issue);
  if (previous && previous.headSha === headSha && !restart) return { record: previous, resumed: true };
  const baseRef = ok(run('git', ['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${base}`], { cwd })) ? `origin/${base}` : base;
  const recheck = previous && previous.status === 'findings' && previous.round < MAX_REVIEW_ROUNDS && previous.blocking?.length
    && SHA.test(previous.headSha ?? '') && previous.headSha !== headSha
    && ok(run('git', ['merge-base', '--is-ancestor', previous.headSha, 'HEAD'], { cwd }));
  const record = {
    schemaVersion: 2, issue, specPath, specShape: found?.shape ?? null, headSha, baseRef: base, round: 1, mode: 'full',
    reviewedPaths: changedPaths(cwd, run, `${baseRef}...HEAD`),
    lenses: REVIEW_LENSES.map((id) => ({ id, status: 'pending', summary: '' })),
    rows: checklistRows(cwd, issue, specPath), findings: [], status: 'pending', createdAt: now().toISOString(), rounds: [],
  };
  if (recheck) {
    // The re-check verifies each blocking finding is fixed and reviews only the repair diff (#819 AC3).
    const repairPaths = changedPaths(cwd, run, `${previous.headSha}..HEAD`);
    Object.assign(record, {
      round: previous.round + 1, mode: 'recheck', previousHead: previous.headSha, reviewedPaths: repairPaths,
      lenses: [], previousBlocking: previous.blocking, rounds: previous.rounds ?? [],
      rows: [
        ...previous.blocking.map((finding) => ({ id: finding.id, kind: 'finding', title: `Fixed: ${finding.summary}`.slice(0, 300), verdict: null, evidence: '' })),
        { id: 'REPAIR', kind: 'repair', title: `Repair diff since ${previous.headSha.slice(0, 12)}: ${repairPaths.join(', ') || '(no paths)'}`, verdict: null, evidence: '' },
      ],
    });
  }
  writeJson(cwd, reviewRecordPath(issue), record);
  return { record, resumed: false };
}

function roundSummary(record) {
  return { round: record.round, headSha: record.headSha, blocking: record.blocking?.length ?? 0, nonBlocking: record.nonBlocking?.length ?? 0 };
}

function unevaluated(record) {
  const gaps = [];
  for (const row of record.rows) {
    if (!row || typeof row.id !== 'string' || !ROW_KINDS.includes(row.kind)) { gaps.push(`${row?.id ?? '(unnamed row)'} (invalid row)`); continue; }
    if (!REVIEW_VERDICTS.includes(row.verdict)) gaps.push(`${row.id} (no verdict)`);
    else if (!nonEmpty(row.evidence)) gaps.push(`${row.id} (no evidence)`);
  }
  for (const lens of record.lenses ?? []) {
    const done = lens.status === 'complete' || (OPTIONAL_LENSES.includes(lens.id) && lens.status === 'not_run');
    if (!done || !nonEmpty(lens.summary)) gaps.push(`lens ${lens.id}`);
  }
  for (const [index, finding] of (record.findings ?? []).entries()) {
    if (!finding || !nonEmpty(finding.summary)) gaps.push(`finding ${index + 1} (no summary)`);
  }
  return gaps;
}

/** Whether a finding carries proof: a failing test, a reproducing command, or the exact criterion it violates. */
export function provenEvidence(finding) {
  const evidence = finding?.evidence;
  return Boolean(evidence) && typeof evidence === 'object' && EVIDENCE_KINDS.includes(evidence.kind) && nonEmpty(evidence.detail);
}
const inScope = (finding, paths) => {
  const files = Array.isArray(finding.files) ? finding.files.map((file) => String(file).replace(/:\d+(?::\d+)?$/, '')) : [];
  return files.length > 0 && files.every((file) => paths.includes(file));
};

/** Sorts a finished record's findings into blocking and non-blocking (#819 AC1, AC3). */
export function classifyFindings(record) {
  const failedRows = record.rows.filter((row) => BLOCKING_ROW_KINDS.has(row.kind) && ['fail', 'partial'].includes(row.verdict));
  const findings = (record.findings ?? []).map((finding, index) => ({ id: finding.id ?? `F${record.round}.${index + 1}`, ...finding }));
  const blocking = [];
  const nonBlocking = [];
  for (const finding of findings) {
    const proven = provenEvidence(finding) || (finding.rows ?? []).some((id) => failedRows.some((row) => row.id === id));
    const scoped = record.mode !== 'recheck' || inScope(finding, record.reviewedPaths);
    (proven && scoped ? blocking : nonBlocking).push(scoped ? finding : { ...finding, note: 'outside the repair diff' });
  }
  // A failed acceptance or failure-path row no finding names is itself a blocking finding.
  for (const row of failedRows) {
    if (findings.some((finding) => (finding.rows ?? []).includes(row.id))) continue;
    blocking.push({ id: `R-${row.id}`, summary: `${row.id} ${row.verdict}: ${row.title}`, rows: [row.id], evidence: { kind: 'criterion', detail: row.evidence } });
  }
  return { blocking, nonBlocking };
}

export function finalizeReview({ issue, cwd = process.cwd(), run = defaultRun, now = () => new Date() } = {}) {
  const record = readReview(cwd, issue);
  if (!record) return { ok: false, reasonCode: 'review_not_started', summary: `No review record for #${issue}; run init first` };
  if (headOf(cwd, run) !== record.headSha) return { ok: false, reasonCode: 'review_head_moved', summary: 'HEAD moved after init; run init again' };
  const gaps = unevaluated(record);
  if (gaps.length) return { ok: false, reasonCode: 'review_checklist_incomplete', summary: `Unevaluated: ${gaps.join(', ')}` };
  const { blocking, nonBlocking } = classifyFindings(record);
  const finished = { ...record, blocking, nonBlocking, status: blocking.length ? 'findings' : 'passed', finishedAt: now().toISOString() };
  finished.rounds = [...(record.rounds ?? []), roundSummary(finished)];
  writeJson(cwd, reviewRecordPath(issue), finished);
  const handoff = {
    schemaVersion: 2, issue, step: 'verify', status: finished.status, round: finished.round, mode: finished.mode, headSha: finished.headSha,
    specShape: finished.specShape, blocking, nonBlocking, rounds: finished.rounds,
    summary: blocking.length ? `${blocking.length} blocking finding(s) at round ${finished.round}` : `Review passed at round ${finished.round}`,
  };
  writeJson(cwd, reviewHandoffPath(issue), handoff);
  return { ok: true, handoff };
}

function parseCli(argv) {
  const [command, ...rest] = argv;
  const options = { command, restart: false };
  for (let index = 0; index < rest.length; index += 1) {
    const key = rest[index];
    if (key === '--restart') { options.restart = true; continue; }
    const value = rest[index + 1];
    if (!['--issue', '--spec', '--base'].includes(key) || value === undefined) throw new Error('usage');
    options[key.slice(2)] = value;
    index += 1;
  }
  if (!['init', 'finalize', 'status'].includes(command) || !/^[1-9]\d*$/.test(options.issue ?? '')) throw new Error('usage');
  options.issue = Number(options.issue);
  return options;
}

export function runCli(argv = process.argv.slice(2), { cwd = process.cwd() } = {}) {
  let options;
  try { options = parseCli(argv); } catch { process.stderr.write(`${USAGE}\n`); return 2; }
  if (options.command === 'init') {
    const { record, resumed } = initReview({ issue: options.issue, spec: options.spec ?? null, base: options.base ?? 'main', restart: options.restart, cwd });
    process.stdout.write(`${JSON.stringify({ ok: true, resumed, record: reviewRecordPath(options.issue), round: record.round, mode: record.mode,
      rows: record.rows.length, reviewedPaths: record.reviewedPaths })}\n`);
    return 0;
  }
  if (options.command === 'status') {
    const record = readReview(cwd, options.issue);
    process.stdout.write(`${JSON.stringify(record ? { ok: true, status: record.status, round: record.round, gaps: unevaluated(record) } : { ok: false })}\n`);
    return record ? 0 : 1;
  }
  const result = finalizeReview({ issue: options.issue, cwd });
  process.stdout.write(`${JSON.stringify(result.ok ? { ok: true, status: result.handoff.status, handoff: reviewHandoffPath(options.issue),
    blocking: result.handoff.blocking.length, nonBlocking: result.handoff.nonBlocking.length } : result)}\n`);
  return result.ok ? 0 : 1;
}

if (isCliEntry(import.meta.url)) process.exitCode = runCli();
