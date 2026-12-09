// The repository's test map and per-test results (#820), shared by every worktree under the git common directory.
//
// The map says which files each test depends on: the files its recorded coverage touched, the files it read, and its own
// file. It is written from the coverage the gate's own test run records, so no test runs twice to produce it, and a new
// file is placed in it before any test runs (see sdlc-test-selection.mjs). A result is kept per test with a digest of
// the content of every file the test depends on, so after a repair or a merge of the default branch only the tests whose
// dependencies changed run again.
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { withLock } from "../scripts/sdlc-shared-state.mjs";

export const TEST_MAP_FILE = "test-map.json";
export const TEST_RESULTS_FILE = "test-results.json";
/** The most tests one map or results file keeps; the oldest entries go first. */
export const MAX_TESTS = 50_000;

function git(root, args) {
  const result = spawnSync("git", args, { cwd: root, encoding: "utf8", shell: false, maxBuffer: 1024 * 1024 * 1024 });
  if (result.error || result.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${result.error?.message ?? result.stderr}`);
  return result.stdout;
}
/** `<git-common-dir>/nmg-sdlc`, created on demand. */
export function sharedDir(root) {
  const dir = resolve(root, git(root, ["rev-parse", "--git-common-dir"]).trim(), "nmg-sdlc");
  mkdirSync(dir, { recursive: true });
  return dir;
}
function readJson(path) {
  try { return JSON.parse(readFileSync(path, "utf8")); } catch { return null; }
}
function writeAtomic(path, value) {
  mkdirSync(dirname(path), { recursive: true });
  const temporary = `${path}.${process.pid}.${Date.now().toString(36)}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(value)}\n`, "utf8");
  renameSync(temporary, path);
}
const plainObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

/** The map `{ version: 1, tests: { [id]: { file, deps, known, at } } }`, or an empty one. */
export function readTestMap(root) {
  const value = readJson(join(sharedDir(root), TEST_MAP_FILE));
  if (value?.version !== 1 || !plainObject(value.tests)) return { version: 1, tests: {} };
  const tests = {};
  for (const [id, entry] of Object.entries(value.tests)) {
    if (plainObject(entry) && typeof entry.file === "string" && Array.isArray(entry.deps) && entry.deps.every((dep) => typeof dep === "string")) {
      tests[id] = { file: entry.file, deps: entry.deps, known: entry.known === true, at: Number(entry.at) || 0 };
    }
  }
  return { version: 1, tests };
}

/** The files a coverage report's test depends on: its own file, every file its lines touch, and every file it read. */
export function testDependencies(test) {
  return [...new Set([test.file, ...Object.keys(test.lines ?? {}), ...(test.reads ?? [])].filter(Boolean))].sort();
}

function bounded(tests) {
  const entries = Object.entries(tests);
  if (entries.length <= MAX_TESTS) return tests;
  return Object.fromEntries(entries.sort((left, right) => (right[1].at ?? 0) - (left[1].at ?? 0)).slice(0, MAX_TESTS));
}

/** Merges the tests of one coverage report into the map: each test's entry is replaced by what this run recorded. */
export function recordTestMap(root, reportTests, { now = Date.now } = {}) {
  if (!reportTests.length) return;
  const dir = sharedDir(root);
  withLock(dir, "test-map", () => {
    const map = readTestMap(root);
    for (const test of reportTests) {
      map.tests[test.id] = { file: test.file, deps: testDependencies(test), known: test.dependenciesKnown === true, at: now() };
    }
    writeAtomic(join(dir, TEST_MAP_FILE), { version: 1, tests: bounded(map.tests) });
  });
}

/** The content digest of each path at the working tree: its git blob id, `missing` for an absent path, `dir` for a
 * directory. Read in one `git hash-object` call. */
export function contentIds(root, paths) {
  const unique = [...new Set(paths)].sort();
  const ids = new Map();
  const files = [];
  for (const path of unique) {
    let stat = null;
    try { stat = lstatSync(join(root, path)); } catch { /* missing */ }
    if (!stat) ids.set(path, "missing");
    else if (stat.isDirectory()) ids.set(path, "dir");
    else if (stat.isSymbolicLink()) ids.set(path, `link:${createHash("sha256").update(path).digest("hex")}`);
    else files.push(path);
  }
  for (let index = 0; index < files.length; index += 2000) {
    const batch = files.slice(index, index + 2000);
    const out = spawnSync("git", ["hash-object", "--no-filters", "--stdin-paths"], { cwd: root, encoding: "utf8", input: `${batch.join("\n")}\n`, maxBuffer: 256 * 1024 * 1024 });
    const lines = out.status === 0 ? out.stdout.split("\n").filter(Boolean) : [];
    batch.forEach((path, position) => ids.set(path, lines[position] ?? `unreadable:${Date.now()}`));
  }
  return ids;
}

/** A digest of the content of every dependency, plus `salt` (the validation configuration and the steering). */
export function dependencyDigest(deps, ids, salt = "") {
  const hash = createHash("sha256").update(salt);
  for (const dep of [...deps].sort()) hash.update(`${dep}\0${ids.get(dep) ?? "missing"}\n`);
  return `sha256:${hash.digest("hex")}`;
}

/** `{ [id]: { digest, status, at, headSha } }`. */
export function readTestResults(root) {
  const value = readJson(join(sharedDir(root), TEST_RESULTS_FILE));
  if (value?.version !== 1 || !plainObject(value.tests)) return {};
  return Object.fromEntries(Object.entries(value.tests).filter(([, entry]) => plainObject(entry) && typeof entry.digest === "string"
    && ["passed", "failed"].includes(entry.status)));
}

/** Records each test's result with its dependency digest. Only a test whose dependencies are known is ever reused. */
export function recordTestResults(root, entries, { now = Date.now } = {}) {
  if (!entries.length) return;
  const dir = sharedDir(root);
  withLock(dir, "test-results", () => {
    const current = readTestResults(root);
    for (const { id, digest, status, headSha } of entries) current[id] = { digest, status, headSha: headSha ?? null, at: now() };
    writeAtomic(join(dir, TEST_RESULTS_FILE), { version: 1, tests: bounded(current) });
  });
}

/** Whether the map holds anything, so selection can use it. A project with none runs its whole suites (#820 AC6). */
export function mapRecorded(map) {
  return Object.keys(map.tests).length > 0;
}

export function existsInTree(root, path) {
  return existsSync(join(root, path));
}
