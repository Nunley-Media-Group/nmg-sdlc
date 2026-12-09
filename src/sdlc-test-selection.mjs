// The pre-merge gate's test selection (#820): a function of the changed paths, with no model call. The same input always
// gives the same selection, and every selected test carries the reasons it was selected.
//
// A test is selected when:
// - it is itself a changed test file (`test_changed`);
// - the test map records that it depends on a changed path (`depends_on: <path>`);
// - a steering rule (`selection.rules`) maps a changed path to it (`rule: <glob>`);
// - a changed path the map does not know yet (a new file) is placed before any test runs (`new_file: <path>`): the tests
//   the implement handoff names for the rows that file satisfies, and the tests that reference the file by path or module
//   name. Those placements are written to the map at once and replaced by the run's own coverage.
// Whole suites run only when a changed path matches `fallbackPaths` (build, dependency or runner configuration), when no
// test map has been recorded yet (#820 AC6), or when a changed source file is tied to no test by any of the above; that
// last case is reported as `unmapped`, because it usually means code was added without a test.
import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, readFileSync, readdirSync } from "node:fs";
import { join, posix } from "node:path";
import { matches } from "./sdlc-glob.mjs";
import { declaredTestType, loadTestLayers } from "../scripts/test-layers.mjs";

/** The most test files the inventory and the reference scan consider. */
export const MAX_TEST_INVENTORY = 20_000;
/** The most bytes of one test file the reference scan reads. */
export const MAX_SCAN_BYTES = 1024 * 1024;
/** Module stems too generic to identify a file by name alone; the scan uses the parent directory with them. */
const GENERIC_STEMS = new Set(["index", "main", "mod", "__init__", "init", "lib", "app", "util", "utils", "types", "test", "tests", "spec", "config", "setup", "common", "helpers", "constants"]);

function git(projectRoot, args) {
  const result = spawnSync("git", args, { cwd: projectRoot, encoding: "utf8", shell: false, maxBuffer: 1024 * 1024 * 1024 });
  if (result.error || result.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${result.error?.message ?? result.stderr}`);
  return result.stdout;
}

export function fallbackPathsOf(runtime) {
  return [...(runtime.selection?.fallbackPaths ?? []),
    ...runtime.validations.filter((validation) => validation.selection === true).flatMap((validation) => validation.fallbackPaths ?? [])];
}

/** A test id split at its first `::` node suffix: `[target, suffix]`. */
function splitTestId(test) {
  const at = test.indexOf("::");
  return at < 0 ? [test, ""] : [test.slice(0, at), test.slice(at)];
}
/**
 * The project path a path-shaped test id names (one whose target, before any `::` node suffix, holds a `/`),
 * normalized: POSIX-normalized, without a leading `./`, a trailing `/` or a trailing `/...` package wildcard. Null for
 * any other id, such as a test or package name, which the gate passes through without interpreting.
 */
export function testIdPath(test) {
  const [target] = splitTestId(String(test));
  if (!target.includes("/")) return null;
  return posix.normalize(target).replace(/^\.\//, "").replace(/(^|\/)\.\.\.$/, "").replace(/\/+$/, "") || ".";
}
function fileShaped(test) {
  const target = testIdPath(test);
  return target !== null && /\.[A-Za-z0-9]+$/.test(target.split("/").at(-1));
}
/** A file-shaped id with its path normalized, keeping any `::` suffix; any other id unchanged, as its runner reads it. */
export function normalizeTestId(test) {
  return fileShaped(test) ? `${testIdPath(test)}${splitTestId(test)[1]}` : test;
}
/**
 * A test id as a command running from `cwd` (project-relative) reads it: a path-shaped id, which names a path from
 * the project root, is rebased onto `cwd`, keeping a leading `./` and any `::` suffix; any other id is unchanged.
 */
export function rebaseTestId(test, cwd = ".") {
  const base = posix.normalize(String(cwd || ".").split("\\").join("/")).replace(/\/+$/, "") || ".";
  if (base === "." || testIdPath(test) === null) return test;
  const [target, suffix] = splitTestId(test);
  const trailing = /(^|\/)\.\.\.$/.test(target) ? "/..." : target.endsWith("/") ? "/" : "";
  const relative = posix.relative(base, testIdPath(test)) || ".";
  const lead = (target.startsWith("./") && !relative.startsWith("..")) || relative.startsWith("-") ? "./" : "";
  return `${lead}${relative}${trailing}${suffix}`;
}
/** The project-relative paths the path-shaped ids name. */
export function selectedTestPaths(tests) {
  return [...new Set(tests.map(testIdPath).filter((target) => target !== null))];
}
/** Whether an id is safe to append to a command: not option-shaped, not absolute, no `..` segment. */
export function safeTestId(test) {
  const value = String(test ?? "");
  if (!value || value.length > 1024 || value.startsWith("-") || value.startsWith("/") || /^[A-Za-z]:/.test(value)) return false;
  const target = testIdPath(value);
  return target === null || (!target.split("/").includes("..") && target !== "." && !target.startsWith("-"));
}

const TEST_DIRECTORY = /(^|\/)(__tests__|tests?|spec)\//;
/** Base names, without their extension, of test files in common stacks: `a.test`, `a_test`, `a.spec`, `test_a`, `ATest`. */
const TEST_NAME = /^test_|[._](test|tests|spec|specs)$|[a-z0-9](Test|Tests|Spec)$/;
const DATA_FILE = /\.(md|markdown|txt|json|ya?ml|snap|lock|toml|csv|html?|css|svg|png|jpe?g|gif|ini|cfg)$/i;
/** Whether a path is named like a test file: a code file under a test directory, or named like a test. */
export function testLike(path) {
  if (DATA_FILE.test(path) || path.includes("/__fixtures__/") || path.includes("/fixtures/")) return false;
  const name = path.split("/").at(-1).replace(/\.[^.]*$/, "");
  return TEST_NAME.test(name) || (TEST_DIRECTORY.test(path) && /\.(m?[jt]sx?|cjs|py|go|rb|rs|java|kt|dart|swift|cs|php|robot|feature|ex|exs|scala|c|cc|cpp|h)$/i.test(path));
}
function declaredTestLayers(projectRoot) {
  try {
    const { config } = loadTestLayers(projectRoot);
    return config.paths && Object.values(config.paths).some((globs) => globs.length) ? config : null;
  } catch { return null; }
}
/** The project's test files, tracked or untracked, outside `docPaths`: files named like tests, and every file under the
 * path globs steering declares for a test type. */
export function testInventory(projectRoot, runtime) {
  let listed;
  try { listed = git(projectRoot, ["ls-files", "-z", "--cached", "--others", "--exclude-standard"]).split("\0").filter(Boolean); } catch { return { files: [], omitted: 0 }; }
  const docPaths = runtime?.selection?.docPaths ?? [];
  const layers = declaredTestLayers(projectRoot);
  const typed = (path) => {
    if (!layers) return false;
    try { return Boolean(declaredTestType(layers, path)); } catch { return false; }
  };
  const files = [...new Set(listed)].filter((path) => !matches(path, docPaths) && (typed(path) || testLike(path))
    && existsSync(join(projectRoot, path))).sort();
  return { files: files.slice(0, MAX_TEST_INVENTORY), omitted: Math.max(0, files.length - MAX_TEST_INVENTORY) };
}

function escapeRegex(value) { return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }
/** The names a test would use to reach `path`: its path without extension, and its module stem (with its directory
 * when the stem alone is generic). */
export function referenceNames(path) {
  const withoutExt = path.replace(/\.[^./]+$/, "");
  const segments = withoutExt.split("/");
  const stem = segments.at(-1);
  const names = new Set([path, withoutExt]);
  if (stem && stem.length >= 3 && !GENERIC_STEMS.has(stem.toLowerCase())) names.add(stem);
  else if (segments.length >= 2) names.add(`${segments.at(-2)}/${stem}`);
  return [...names];
}
function readBounded(root, path) {
  try {
    const stat = lstatSync(join(root, path));
    if (!stat.isFile()) return "";
    const buffer = readFileSync(join(root, path));
    return buffer.subarray(0, MAX_SCAN_BYTES).toString("utf8");
  } catch { return ""; }
}
/** The test files that reference `path` by its path or module name. */
export function referencingTests(root, path, testFiles, cache = new Map()) {
  const patterns = referenceNames(path).map((name) => new RegExp(`(^|[^A-Za-z0-9_])${escapeRegex(name)}([^A-Za-z0-9_]|$)`));
  return testFiles.filter((test) => {
    if (test === path) return false;
    if (!cache.has(test)) cache.set(test, readBounded(root, test));
    const text = cache.get(test);
    return patterns.some((pattern) => pattern.test(text));
  });
}

/** The steering rules `selection.rules: [{ paths, tests, validation? }]` that match `path`. */
function matchingRules(runtime, path) {
  return (runtime.selection?.rules ?? []).filter((rule) => matches(path, rule.paths));
}

/**
 * The selection for one change. `paths` are the changed paths (deleted ones included), `map` the test map, `named` the
 * tests the implement handoff names per file (`{ [path]: [test] }`). Returns
 * `{ whole, wholeReasons, tests, reasons, unmapped, provisional, ruleTests }`:
 * - `whole`: the opted-in suites run in full; `wholeReasons` says why;
 * - `tests`: the selected test ids, each with its reasons in `reasons[id]`;
 * - `provisional`: the map placements made for new files, `{ [test]: [path] }`, written before any test runs;
 * - `ruleTests`: `{ [validationId]: [test] }` for rules that name the validation that runs them.
 */
export function selectTests({ root, runtime, paths, map, named = {}, inventory = null }) {
  const docPaths = runtime.selection?.docPaths ?? [];
  const fallback = fallbackPathsOf(runtime);
  const relevant = paths.filter((path) => !path.startsWith(".nmg-sdlc/") && !matches(path, docPaths));
  const reasons = new Map();
  const add = (test, reason) => {
    if (!safeTestId(test)) return;
    if (!reasons.has(test)) reasons.set(test, []);
    if (!reasons.get(test).includes(reason)) reasons.get(test).push(reason);
  };
  const wholeReasons = [];
  const unmapped = [];
  const provisional = {};
  const ruleTests = {};
  if (!relevant.length) return { whole: false, wholeReasons, tests: [], reasons: {}, unmapped, provisional, ruleTests };
  const mapped = Object.keys(map.tests).length > 0;
  if (!mapped) wholeReasons.push("no_test_map: no coverage has been recorded for this repository yet");
  const files = inventory ?? testInventory(root, runtime).files;
  const testSet = new Set(files);
  const isTest = (path) => testSet.has(path) || testLike(path);
  // Which tests depend on each path, from the map.
  const dependents = new Map();
  for (const [id, entry] of Object.entries(map.tests)) {
    for (const dep of entry.deps) {
      if (!dependents.has(dep)) dependents.set(dep, []);
      dependents.get(dep).push(id);
    }
  }
  const scanCache = new Map();
  for (const path of relevant) {
    const exists = existsSync(join(root, path));
    if (matches(path, fallback)) {
      wholeReasons.push(`fallback_path: ${path}`);
      continue;
    }
    let placed = false;
    if (exists && isTest(path)) { add(path, "test_changed"); placed = true; }
    for (const test of dependents.get(path) ?? []) {
      const entry = map.tests[test];
      if (existsSync(join(root, testIdPath(test) ?? entry.file))) { add(test, `depends_on: ${path}`); placed = true; }
    }
    for (const rule of matchingRules(runtime, path)) {
      for (const test of rule.tests) {
        if (rule.validation) (ruleTests[rule.validation] ??= new Set()).add(test);
        else add(test, `rule: ${rule.paths.join(", ")}`);
      }
      placed = true;
    }
    if (placed || !exists || !mapped) continue;
    // A path the map does not know: a new file, or one no recorded test reached. Place it before any test runs.
    const candidates = new Set([...(named[path] ?? []).filter((test) => existsSync(join(root, testIdPath(test) ?? test))),
      ...referencingTests(root, path, files, scanCache)]);
    for (const test of candidates) {
      add(test, `new_file: ${path}`);
      (provisional[test] ??= []).push(path);
    }
    if (!candidates.size) {
      unmapped.push(path);
      wholeReasons.push(`unmapped: ${path} is reached by no recorded, named or referencing test`);
    }
  }
  const tests = [...reasons.keys()].sort();
  return { whole: wholeReasons.length > 0, wholeReasons, tests, reasons: Object.fromEntries(tests.map((test) => [test, reasons.get(test)])),
    unmapped, provisional, ruleTests: Object.fromEntries(Object.entries(ruleTests).map(([id, set]) => [id, [...set].sort()])) };
}

/** The lines the gate prints for a selection: why each test runs, and why any suite runs whole. */
export function selectionLines(selection, { reused = [], ran = [] } = {}) {
  const lines = [];
  for (const reason of selection.wholeReasons) lines.push(`whole suite: ${reason}`);
  for (const test of selection.tests) {
    const state = reused.includes(test) ? " (result reused: dependencies unchanged)" : "";
    lines.push(`selected ${test}: ${selection.reasons[test].join("; ")}${state}`);
  }
  for (const [validation, tests] of Object.entries(selection.ruleTests ?? {})) lines.push(`selected for ${validation}: ${tests.join(", ")} (rule)`);
  if (!selection.whole && !selection.tests.length && !Object.keys(selection.ruleTests ?? {}).length) lines.push("selected no tests: no code path changed");
  if (ran.length) lines.push(`ran ${ran.length} test${ran.length === 1 ? "" : "s"}`);
  return lines;
}

/** Whether `path` names a directory listing under `root` (used by callers that expand ids). */
export function isDirectory(root, path) {
  try { return lstatSync(join(root, path)).isDirectory(); } catch { return false; }
}
export function listDirectory(root, path) {
  try { return readdirSync(join(root, path)); } catch { return []; }
}
