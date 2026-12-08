#!/usr/bin/env node

/**
 * Which other issues' specs a merge of the default branch interacts with (#772). When parallel deliveries edit the same
 * files, the branch that merges second resolves the overlap. It must honor every relevant spec: its own, and the spec
 * of each already-merged issue whose commits touched those files. This module names those specs, generically, from Git
 * history: a commit subject's `#M` counts when the merged-in tree holds `specs/M-*`.
 *
 * - While a merge is in progress (`MERGE_HEAD` exists), the files are the conflicted paths, or every path both sides
 *   changed when none is conflicted, and the commits are `HEAD..MERGE_HEAD`.
 * - Otherwise, for each merge of the default branch on the branch since `origin/<base>`, the files are the paths the
 *   merge result changed against every parent (its combined diff: resolved conflicts and both-sided edits), and the
 *   commits are `<merge>^1..<merge>^2`.
 *
 * Usage: node scripts/sdlc-conflict-context.mjs --project . --issue N [--base main]
 */
import { spawnSync } from 'node:child_process';
import { isCliEntry } from './plugin-controller-path.mjs';

const defaultRun = (command, args, options = {}) => spawnSync(command, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, ...options });
const ok = (result) => result?.status === 0;
const lines = (result) => String(result?.stdout ?? '').split(/\r?\n/).map((line) => line.trim()).filter(Boolean);

/** The `specs/M-*` directory at `ref` for issue `M`, or null when there is none or more than one. */
function specDir(cwd, run, ref, number) {
  const listed = run('git', ['ls-tree', '-d', '--name-only', ref, 'specs/'], { cwd });
  if (!ok(listed)) return null;
  const dirs = lines(listed).filter((dir) => dir.startsWith(`specs/${number}-`));
  return dirs.length === 1 ? dirs[0] : null;
}

/**
 * For each of `files`, the commits in `from..to` that touched it and the issues whose specs exist at `to`, leaving out
 * `issue` itself. Returns `{ files: [{ path, commits, issues }], specs: [{ issue, dir, files }] }`.
 */
export function conflictContext({ cwd = process.cwd(), run = defaultRun, issue, from, to, files }) {
  const specs = new Map();
  const dirs = new Map();
  const dirFor = (number) => {
    if (!dirs.has(number)) dirs.set(number, specDir(cwd, run, to, number));
    return dirs.get(number);
  };
  const rows = [];
  for (const path of [...new Set(files)].sort()) {
    const log = run('git', ['log', '--format=%H%x09%s', `${from}..${to}`, '--', path], { cwd });
    const commits = ok(log) ? lines(log).map((line) => { const [sha, subject = ''] = line.split('\t'); return { sha, subject }; }) : [];
    const issues = [];
    for (const { subject } of commits) {
      for (const match of subject.matchAll(/#(\d+)(?!\d)/g)) {
        const number = Number(match[1]);
        if (number === Number(issue) || issues.includes(number) || !dirFor(number)) continue;
        issues.push(number);
      }
    }
    for (const number of issues) {
      const entry = specs.get(number) ?? { issue: number, dir: dirFor(number), files: [] };
      entry.files.push(path);
      specs.set(number, entry);
    }
    rows.push({ path, commits, issues });
  }
  return { files: rows, specs: [...specs.values()].sort((a, b) => a.issue - b.issue) };
}

/** The paths both `ours` and `theirs` changed since their merge base. */
function bothChanged(cwd, run, ours, theirs) {
  const base = run('git', ['merge-base', ours, theirs], { cwd });
  if (!ok(base)) return [];
  const mergeBase = lines(base)[0];
  const changed = (ref) => new Set(lines(run('git', ['diff', '--name-only', '--no-renames', mergeBase, ref], { cwd })));
  const left = changed(ours);
  return [...changed(theirs)].filter((path) => left.has(path));
}

/** The context of the merge in progress, or of each merge of `origin/<base>` (or `base`) on the branch. */
export function branchConflictContext({ cwd = process.cwd(), run = defaultRun, issue, base = 'main' } = {}) {
  if (ok(run('git', ['rev-parse', '--verify', '--quiet', 'MERGE_HEAD'], { cwd }))) {
    const conflicted = lines(run('git', ['diff', '--name-only', '--diff-filter=U'], { cwd }));
    const files = conflicted.length ? conflicted : bothChanged(cwd, run, 'HEAD', 'MERGE_HEAD');
    return { inProgress: true, merges: [{ merge: null, ...conflictContext({ cwd, run, issue, from: 'HEAD', to: 'MERGE_HEAD', files }) }] };
  }
  const remote = `refs/remotes/origin/${base}`;
  const baseRef = ok(run('git', ['rev-parse', '--verify', '--quiet', remote], { cwd })) ? remote : base;
  const merges = lines(run('git', ['rev-list', '--merges', '--first-parent', `${baseRef}..HEAD`], { cwd }));
  const result = [];
  for (const merge of merges) {
    const files = lines(run('git', ['diff-tree', '--cc', '--name-only', '--no-commit-id', merge], { cwd }));
    if (!files.length) continue;
    result.push({ merge, ...conflictContext({ cwd, run, issue, from: `${merge}^1`, to: `${merge}^2`, files }) });
  }
  return { inProgress: false, merges: result };
}

/** Every spec the branch's merges interact with, merged across merges: `[{ issue, dir, files }]`. */
export function integratedSpecs(options) {
  const byIssue = new Map();
  for (const merge of branchConflictContext(options).merges) {
    for (const spec of merge.specs) {
      const entry = byIssue.get(spec.issue) ?? { issue: spec.issue, dir: spec.dir, files: [] };
      entry.files = [...new Set([...entry.files, ...spec.files])].sort();
      byIssue.set(spec.issue, entry);
    }
  }
  return [...byIssue.values()].sort((a, b) => a.issue - b.issue);
}

function parseArgs(argv) {
  const options = { cwd: process.cwd(), base: 'main' };
  for (let index = 0; index < argv.length; index += 1) {
    const key = { '--project': 'cwd', '--issue': 'issue', '--base': 'base' }[argv[index]];
    if (!key || argv[index + 1] === undefined) throw new Error(`invalid_arguments: ${argv[index]}`);
    options[key] = argv[index += 1];
  }
  if (!/^\d+$/.test(String(options.issue ?? ''))) throw new Error('invalid_arguments: --issue N is required');
  options.issue = Number(options.issue);
  return options;
}

if (isCliEntry(import.meta.url)) {
  try {
    process.stdout.write(`${JSON.stringify(branchConflictContext(parseArgs(process.argv.slice(2))), null, 2)}\n`);
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exit(2);
  }
}
