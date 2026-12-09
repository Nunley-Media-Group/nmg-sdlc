#!/usr/bin/env node
/** Per-test coverage command for this repository (declared by steering/test-coverage.json).
 *
 * Usage: node scripts/jest-per-test-coverage.mjs <repo-relative test file or directory>...
 *        NMG_SDLC_COVERAGE_ALL=1 node scripts/jest-per-test-coverage.mjs
 *
 * A directory stands for the Jest test files under it (`.mjs` files under `__tests__/`, or named `*.test.mjs` or
 * `*.spec.mjs`, outside node_modules and __fixtures__), so a selected directory runs as its test files.
 *
 * Runs Jest once per test file, from scripts/, with V8 coverage rooted at the repository so src/ files count, and
 * prints one JSON report `{ version: 1, tests, executableLines }` (see validateCoverageReport in test-coverage.mjs).
 *
 * Derivation rules (V8 coverage converted by Jest to istanbul format, one statement per source line):
 * - `lines`: `path:N` for every statement whose count is above 0, keyed by its start line N (1-based). A statement
 *   spanning several lines counts for its start line only.
 * - `branches`: `path:N:K` for every branch location whose count is above 0, where N is the location's start line and
 *   K its 0-based start column. The column, unlike a branch's ordinal, stays stable across runs that compile a
 *   different set of functions.
 * - `executableLines`: the union over all runs of `path:N` for every statement start line, whatever its count.
 * - Lines that are empty or whitespace-only in the source are never executable or covered.
 * - Paths are repository-relative; files outside the repository, under node_modules, __tests__ or __fixtures__, or
 *   whose path holds a colon, are left out.
 * - `dependenciesKnown`: reported on every test only when NMG_SDLC_COVERAGE_DEPENDENCIES=1, which only a gate that
 *   reads the key sets. `false` when the test started a child process, a worker thread or a cluster worker, copied a
 *   directory, made a relative symlink, used fs.glob, failed to resolve a relative module, listed or checked the
 *   repository root, listed a directory above it recursively, touched a path under .git (git state changes with every head), or when its reads log is missing
 *   or held a path that could not be recorded (scripts/jest-child-process-probe.cjs, loaded as a Jest setup file, and
 *   scripts/jest-resolve-probe.cjs, loaded as the Jest resolver, record these): V8 coverage sees only the Jest process,
 *   so such a test's `lines` may miss code it runs, and no later gate reuses it (#778). `true` otherwise: it
 *   acknowledges the dependency contract, and a gate reuses only a test that reports it.
 * - `reads`: the sorted repository-relative paths the test read as text, opened, checked, listed, resolved, watched,
 *   copied, linked or renamed through fs (and their real paths), and every module file Jest resolved for it, recorded
 *   by the setup file and the resolver (see scripts/jest-child-process-probe.cjs for the calls), plus the files of this
 *   command itself (toolFiles(): this file, its probes, the Jest configuration and the modules they load, and the
 *   scripts/ package files), so a change to how coverage is collected reruns every test. A source a test reads without
 *   importing it leaves no coverage line, so a later gate reruns the test when one of these paths changed, or a path
 *   under a directory it listed (#778). Files outside the repository, under node_modules, or whose path holds a colon
 *   are left out. Reported, like `dependenciesKnown`, only when NMG_SDLC_COVERAGE_DEPENDENCIES=1.
 * - `outcomes`: `<it title>:<status>` from Jest's --json results, where the title is the `it` block's own title without the
 *   file path or enclosing describe titles, so a moved `it` block keeps its outcome in another file; a suite that fails
 *   to run reports `(suite):failed`.
 *
 * Arguments are the selected test ids: each is read as a path with any `::` suffix, a leading `./`, `.` segments and a
 * trailing `/` removed. With no arguments and NMG_SDLC_COVERAGE_ALL=1, which the test-layer migration sets, every Jest
 * test file under scripts/ is reported; named ids always win over that signal. Exit status: 2 for a usage error (no
 * arguments without that signal, or a path that is not repository-relative); 1 when Jest produced no
 * results or coverage for a file, or when any test failed (the report is still printed when it can be built); 0
 * otherwise. */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isCliEntry } from './plugin-controller-path.mjs';
import { COVERAGE_ALL_ENV, COVERAGE_DEPENDENCIES_ENV } from './test-coverage.mjs';

const scriptsDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptsDir, '..');
const jestBin = path.join(scriptsDir, 'node_modules', 'jest', 'bin', 'jest.js');
const childProcessProbe = path.join(scriptsDir, 'jest-child-process-probe.cjs');
const resolveProbe = path.join(scriptsDir, 'jest-resolve-probe.cjs');
/** The file the probe creates when the test starts a child process; see scripts/jest-child-process-probe.cjs. */
export const CHILD_PROCESS_MARKER_ENV = 'NMG_SDLC_CHILD_PROCESS_MARKER';
/** The file the probe appends each path the test reads to; see scripts/jest-child-process-probe.cjs. */
export const FILE_READS_LOG_ENV = 'NMG_SDLC_FILE_READS_LOG';
const RUN_TIMEOUT_MS = 10 * 60 * 1000;
const EXCLUDED_SEGMENTS = new Set(['node_modules', '__tests__', '__fixtures__']);

function usage(message) {
  process.stderr.write(`${message}\nusage: node scripts/jest-per-test-coverage.mjs <repo-relative test file>...\n`);
  process.exit(2);
}

/** Each repository-relative directory replaced by the sorted Jest test files under it; any other path is kept. */
function expandTestPaths(files, root = repoRoot) {
  const isTest = (relative) => relative.endsWith('.mjs')
    && (relative.split('/').includes('__tests__') || /\.(test|spec)\.mjs$/.test(relative));
  const walk = (relative) => fs.readdirSync(path.join(root, relative), { withFileTypes: true })
    .filter((entry) => !['node_modules', '__fixtures__'].includes(entry.name))
    .flatMap((entry) => {
      const child = `${relative}/${entry.name}`;
      if (entry.isDirectory()) return walk(child);
      return entry.isFile() && isTest(child) ? [child] : [];
    });
  return files.flatMap((file) => {
    const relative = file.replace(/\/+$/, '');
    let stat = null;
    try {
      stat = fs.lstatSync(path.join(root, relative));
    } catch {
      // A missing path is reported by Jest like any other.
    }
    return stat?.isDirectory() ? walk(relative).sort() : [file];
  });
}

export function isRepoRelative(file) {
  return typeof file === 'string' && file.length > 0 && !path.isAbsolute(file) && !file.includes('\\')
    && !file.split('/').some((segment) => segment === '' || segment === '.' || segment === '..');
}

/** Whether a path relative to the repository leaves it: `..` or a path under it, never a name that only starts with `..`. */
const isOutside = (relative) => relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative);

/** Repository-relative POSIX path for an absolute file, or null when it must be left out. */
function reportPath(absolute, root = repoRoot) {
  const relative = path.relative(root, absolute);
  if (!relative || isOutside(relative)) return null;
  const posix = relative.split(path.sep).join('/');
  if (posix.includes(':') || posix.split('/').some((segment) => EXCLUDED_SEGMENTS.has(segment))) return null;
  return posix;
}

const sourceLinesCache = new Map();
function blankLines(absolute) {
  if (!sourceLinesCache.has(absolute)) {
    let blank = new Set();
    try {
      const lines = fs.readFileSync(absolute, 'utf8').split('\n');
      blank = new Set(lines.flatMap((text, index) => (text.trim() === '' ? [index + 1] : [])));
    } catch {
      // An unreadable source keeps every reported line.
    }
    sourceLinesCache.set(absolute, blank);
  }
  return sourceLinesCache.get(absolute);
}

/** The sorted repository-relative paths of a reads log, without node_modules or colon paths; [] when none. A path the
 * log names that is the repository root itself (a test that listed or checked the whole repository) depends on every
 * file, as does a recursive listing (a `*`-prefixed entry) of the root or a directory above it, and a path under .git depends on git state, which changes with every head, and a path holding a backslash is no
 * repository-relative path a report may name: no path list can say any of them, so the answer is then null, and the
 * test is reported with `dependenciesKnown: false`. So is a log that cannot be read: the setup file creates it as it
 * loads, so a missing log means the reads were lost (#778). */
export function readPaths(log, root = repoRoot) {
  let text = '';
  try {
    text = fs.readFileSync(log, 'utf8');
  } catch {
    return null;
  }
  const files = new Set();
  for (const absolute of text.split('\n')) {
    if (!absolute) continue;
    // `*<directory>` is a recursive listing, also logged as a plain path: one of a directory holding the repository
    // walked every repository path.
    if (absolute.startsWith('*')) {
      if (!isOutside(path.relative(absolute.slice(1), root))) return null;
      continue;
    }
    const relative = path.relative(root, absolute);
    if (!relative) return null;
    if (isOutside(relative)) continue;
    const posix = relative.split(path.sep).join('/');
    if (posix.split('/')[0] === '.git') return null;
    // A repository path holding a backslash is no repository-relative path the gate accepts in `reads`, and a changed
    // path reaches the gate with its backslashes turned into slashes: no entry could name it, so the reads are unknown.
    if (posix.includes('\\')) return null;
    if (posix.includes(':') || posix.split('/').some((segment) => segment === 'node_modules')) continue;
    files.add(posix);
  }
  return [...files].sort();
}

/** The relative modules and files a source names: static and dynamic imports, require calls and `new URL(...,
 * import.meta.url)` references whose specifier starts with `./` or `../`. */
const LOCAL_REFERENCE = /(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*|\bnew\s+URL\s*\(\s*|\bpath\.join\(\s*scriptsDir\s*,\s*)['"](\.{0,2}\/?[^'"\n]+\.(?:mjs|cjs|js|json))['"]/g;

/**
 * The repository-relative files of this coverage command (#778): this file, its probes, scripts/jest.config.mjs and the
 * Jest global setup and teardown it names, every local module they load, and the scripts/ package files. Each test's
 * `reads` names them, so a later gate reruns every test after a change to how its coverage was collected, even when a
 * test imports one of them in-process.
 */
export function toolFiles(root = repoRoot) {
  const scripts = path.join(root, 'scripts');
  const found = new Set();
  const visit = (absolute) => {
    if (found.has(absolute) || !fs.existsSync(absolute)) return;
    found.add(absolute);
    if (!/\.(mjs|cjs|js)$/.test(absolute)) return;
    let text = '';
    try { text = fs.readFileSync(absolute, 'utf8'); } catch { return; }
    for (const [, specifier] of text.matchAll(LOCAL_REFERENCE)) {
      if (specifier.startsWith('./') || specifier.startsWith('../')) visit(path.resolve(path.dirname(absolute), specifier));
      else if (!specifier.includes('/')) visit(path.join(path.dirname(absolute), specifier));
    }
  };
  for (const name of ['jest-per-test-coverage.mjs', 'jest-child-process-probe.cjs', 'jest-resolve-probe.cjs', 'jest.config.mjs',
    'package.json', 'package-lock.json']) visit(path.join(scripts, name));
  return [...found].map((absolute) => path.relative(root, absolute).split(path.sep).join('/'))
    .filter((relative) => relative && !isOutside(relative) && !relative.split('/').includes('node_modules')).sort();
}

/** The test path relative to scripts/; one that would start with `-` keeps a leading `./`, so Jest never reads it as an option. */
function testPathArg(file) {
  const relative = path.relative(scriptsDir, path.join(repoRoot, file)).split(path.sep).join('/');
  return relative.startsWith('-') ? `./${relative}` : relative;
}

/** The node argv that runs one test file under Jest with V8 coverage, by path. `--setupFiles` names only the probe and
 * replaces any `setupFiles` of scripts/jest.config.mjs (which sets none): a setup file the suite needs must be added here
 * too, or coverage runs would silently drop it. `--resolver` likewise replaces any `resolver` of the configuration (which
 * sets none); the probe resolver defers to Jest's default one. */
export function jestArguments(file, resultsFile, coverageDir) {
  return [
    '--experimental-vm-modules', jestBin,
    `--rootDir=${repoRoot}`, `--roots=${scriptsDir}`,
    '--runInBand', '--ci', '--coverage', '--coverageProvider=v8', '--coverageReporters=json', `--setupFiles=${childProcessProbe}`, `--resolver=${resolveProbe}`,
    '--json', `--outputFile=${resultsFile}`, `--coverageDirectory=${coverageDir}`,
    '--runTestsByPath', testPathArg(file),
  ];
}

/** Runs one test file under Jest in `tmp`; `spawn` is spawnSync, replaceable so the marker handling can be tested. */
export function runJest(file, tmp, spawn = spawnSync) {
  const env = { ...process.env };
  delete env.JEST_WORKER_ID;
  const resultsFile = path.join(tmp, 'results.json');
  const coverageDir = path.join(tmp, 'cov');
  // The probe records child processes and file reads only for a gate that reads `dependenciesKnown` and `reads`.
  const asked = process.env[COVERAGE_DEPENDENCIES_ENV] === '1';
  const marker = asked ? path.join(tmp, 'child-process') : null;
  const readsLog = asked ? path.join(tmp, 'reads.log') : null;
  if (marker) env[CHILD_PROCESS_MARKER_ENV] = marker;
  else delete env[CHILD_PROCESS_MARKER_ENV];
  if (readsLog) env[FILE_READS_LOG_ENV] = readsLog;
  else delete env[FILE_READS_LOG_ENV];
  const args = jestArguments(file, resultsFile, coverageDir);
  const run = spawn(process.execPath, args, {
    cwd: scriptsDir, env, shell: false, encoding: 'utf8', timeout: RUN_TIMEOUT_MS, maxBuffer: 256 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const read = (target) => {
    try {
      return JSON.parse(fs.readFileSync(target, 'utf8'));
    } catch {
      return null;
    }
  };
  const reads = readsLog === null ? [] : readPaths(readsLog);
  // The command's own files are among every test's reads, so a change to them reruns every test (#778).
  const tools = asked ? toolFiles() : [];
  return { run, results: read(resultsFile), coverage: read(path.join(coverageDir, 'coverage-final.json')),
    spawned: (marker !== null && fs.existsSync(marker)) || reads === null, reads: reads === null ? [] : [...new Set([...reads, ...tools])].sort(), asked };
}

/**
 * Derives one test's report entry from Jest's --json results and istanbul-format coverage. Adds every statement start
 * line to `executable`; returns `{ test, failed }`. `root` is the repository the reported paths are relative to.
 */
export function collect(file, results, coverage, executable, root = repoRoot) {
  const lines = new Set();
  const branches = new Set();
  for (const [absolute, data] of Object.entries(coverage)) {
    const relative = reportPath(data.path ?? absolute, root);
    if (!relative) continue;
    const blank = blankLines(data.path ?? absolute);
    for (const [id, location] of Object.entries(data.statementMap ?? {})) {
      const line = location.start.line;
      if (!(line >= 1) || blank.has(line)) continue;
      executable.add(`${relative}:${line}`);
      if (data.s?.[id] > 0) lines.add(`${relative}:${line}`);
    }
    for (const [id, branch] of Object.entries(data.branchMap ?? {})) {
      (branch.locations ?? []).forEach((location, index) => {
        const line = location.start.line;
        if (!(line >= 1) || blank.has(line) || !(data.b?.[id]?.[index] > 0)) return;
        branches.add(`${relative}:${line}:${Math.max(0, location.start.column ?? 0)}`);
      });
    }
  }
  const outcomes = new Set();
  let failed = !results.success;
  for (const suite of results.testResults ?? []) {
    if (suite.testExecError || (suite.status === 'failed' && (suite.assertionResults ?? []).length === 0)) {
      outcomes.add('(suite):failed');
      failed = true;
    }
    for (const assertion of suite.assertionResults ?? []) {
      outcomes.add(`${assertion.title}:${assertion.status}`);
      if (assertion.status === 'failed') failed = true;
    }
  }
  return {
    test: { id: file, file, lines: [...lines].sort(), branches: [...branches].sort(), outcomes: [...outcomes].sort() },
    failed,
  };
}

/**
 * The repository-relative path a selected test id names, in the form the gate compares: without a `::` node suffix
 * (Jest runs whole files), a leading `./`, `.` segments or a trailing `/`. Null when it is no repository-relative path.
 */
function testFileArgument(id) {
  const target = String(id).split('::')[0];
  if (target.includes('\\') || path.posix.isAbsolute(target)) return null;
  const normalized = path.posix.normalize(target).replace(/^\.\//, '').replace(/\/+$/, '');
  return isRepoRelative(normalized) ? normalized : null;
}

/**
 * The test files one run reports, as `{ files }`, or `{ usage }` with the message of a usage error. Named ids are
 * reported as given. With no ids, NMG_SDLC_COVERAGE_ALL=1 stands for every Jest test file under scripts/; without it
 * the run is a usage error, so a caller that names nothing never gets the whole suite by accident.
 */
export function requestedTestFiles(ids, env = process.env, root = repoRoot) {
  if (ids.length === 0) {
    if (env[COVERAGE_ALL_ENV] !== '1') return { usage: 'jest-per-test-coverage: no test files given' };
    return { files: expandTestPaths(['scripts'], root) };
  }
  const files = [];
  for (const id of ids) {
    const file = testFileArgument(id);
    if (file === null) return { usage: `jest-per-test-coverage: not a repository-relative path: ${JSON.stringify(id)}` };
    files.push(file);
  }
  return { files: [...new Set(expandTestPaths(files, root))] };
}

/** Prints the report of `ids`; `run` is runJest, replaceable so the report can be tested without Jest. */
export function main(ids, { run: runFile = runJest } = {}) {
  const request = requestedTestFiles(ids);
  if (request.usage) usage(request.usage);
  const unique = request.files;
  if (unique.length === 0) {
    process.stderr.write('jest-per-test-coverage: the given directories hold no test files\n');
    process.exitCode = 1;
    return;
  }
  const executable = new Set();
  const tests = [];
  let status = 0;
  for (const file of unique) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nmg-sdlc-jest-coverage-'));
    try {
      const { run, results, coverage, spawned, reads = [], asked = false } = runFile(file, tmp);
      if (!results || !coverage || (results.testResults ?? []).length === 0) {
        process.stderr.write(`jest-per-test-coverage: Jest produced no results or coverage for ${file}`
          + ` (exit ${run.status ?? run.signal ?? run.error?.message})\n${(run.stderr ?? '').slice(-4000)}\n`);
        status = 1;
        continue;
      }
      const { test, failed } = collect(file, results, coverage, executable);
      if (failed) {
        process.stderr.write(`jest-per-test-coverage: tests failed in ${file}\n${(run.stderr ?? '').slice(-4000)}\n`);
        status = 1;
      }
      // A gate that asks for the key gets it on every test: `true` acknowledges the dependency contract (#778).
      tests.push({ ...test, ...(asked || spawned ? { dependenciesKnown: !spawned } : {}), ...(reads.length ? { reads } : {}) });
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  }
  process.stdout.write(`${JSON.stringify({ version: 1, tests, executableLines: [...executable].sort() })}\n`);
  process.exitCode = status;
}

if (isCliEntry(import.meta.url)) main(process.argv.slice(2));
