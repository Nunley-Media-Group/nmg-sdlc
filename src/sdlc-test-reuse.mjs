// The per-test coverage a passed pre-merge gate records for the next gate run at a later head (#778). A later run reuses
// a selected test's passed result and coverage only when the change cannot affect it: every changed path is a selected
// test's own file or a file an earlier selected test covered or read, no configuration file changed, and that test's coverage and reads miss every changed path. Any
// doubt reruns every selected test, so a reuse never skips a check the gate cannot establish. The record is written only
// when the selection checks of a gate on a clean tree pass and every applicable opted-in validation passed (a later
// project provider may still fail the gate), and only within MAX_TEST_REUSE_BYTES; every other outcome removes it.
import { mkdirSync, existsSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { testIdPath } from "./sdlc-test-selection.mjs";

/** The record's file name, in the gate's verification log directory of the issue (or `full`). */
export const TEST_REUSE_FILE = "test-reuse.json";
/** The largest record written or read. A larger record is not written (and not read), so the next run reuses nothing. */
export const MAX_TEST_REUSE_BYTES = 32 * 1024 * 1024;
/** A commit id: SHA-1 (40 hex digits) or SHA-256 (64). */
const HEAD_SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

/** The record path of one gate's key (an issue number, or `full`). */
export function testReusePath(root, key) {
  return join(root, ".nmg-sdlc", "verification", String(key), TEST_REUSE_FILE);
}

/** Removes the record of `key`; a record that cannot be removed is refused by the head check of the next run. */
export function removeTestReuse(root, key) {
  try { rmSync(testReusePath(root, key), { force: true }); } catch { /* the next run's head check refuses a stale record */ }
}

/**
 * Writes the record `{ schemaVersion, headSha, steeringHash, specHash, tests, executableLines }` of a passed, checked
 * gate, where `tests` maps each selected test id to `{ passedAt, report: [{ id, file, lines }] }`. A record over
 * MAX_TEST_REUSE_BYTES is not written. Never throws: a record that cannot be serialized or written (a full disk, a
 * read-only directory) is removed instead, so the next run reuses nothing and the gate's own result is unchanged.
 * Returns whether the record was written.
 */
export function writeTestReuse(root, key, record) {
  const path = testReusePath(root, key);
  const temporary = `${path}.${process.pid}.tmp`;
  try {
    const text = `${JSON.stringify(record)}\n`;
    // An over-cap record takes the same path as a failed write: whatever record exists is removed.
    if (Buffer.byteLength(text, "utf8") > MAX_TEST_REUSE_BYTES) throw new RangeError("test-reuse record over the size cap");
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(temporary, text, "utf8");
    renameSync(temporary, path);
    return true;
  } catch {
    try { rmSync(temporary, { force: true }); } catch { /* nothing more to clean */ }
    removeTestReuse(root, key);
    return false;
  }
}

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
/** A lines set: each path maps to an array of `[from, to]` whole-number ranges, as the coverage check merges them. */
const isLineSet = (value) => isObject(value) && Object.values(value).every((ranges) => Array.isArray(ranges)
  && ranges.every((range) => Array.isArray(range) && range.length === 2 && range.every(Number.isSafeInteger)));
/** One recorded report entry: `{ id, file, lines, dependenciesKnown?, reads? }`, where `reads` lists the files the test read
 * as text, the paths it checked or listed (a listed directory stands for every path under it), and only an entry with
 * `dependenciesKnown: true` may be reused. */
const isReportItem = (item) => isObject(item) && typeof item.id === "string" && typeof item.file === "string" && isLineSet(item.lines)
  && (!Object.hasOwn(item, "dependenciesKnown") || typeof item.dependenciesKnown === "boolean")
  && (!Object.hasOwn(item, "reads") || (Array.isArray(item.reads) && item.reads.every((file) => typeof file === "string")));
const isTestEntry = (entry) => isObject(entry) && typeof entry.passedAt === "string" && Array.isArray(entry.report) && entry.report.every(isReportItem);
/** The files one report entry depends on: those its coverage hit and those it read as text. */
const dependencyFiles = (item) => [...Object.keys(item?.lines ?? {}), ...(Array.isArray(item?.reads) ? item.reads : [])];
/** Whether a changed path is one the entry depends on: a covered or read file, or a path under a directory it listed. */
const dependsOn = (item, path) => dependencyFiles(item).some((file) => file === path || path.startsWith(`${file}/`));
/** Every report entry that shares an id is the same entry, as the gate writes them, so a run may keep any one of them. */
const consistentIds = (tests) => {
  const seen = new Map();
  return Object.values(tests).every((entry) => entry.report.every((item) => {
    const text = JSON.stringify(item);
    if (!seen.has(item.id)) seen.set(item.id, text);
    return seen.get(item.id) === text;
  }));
};

/**
 * The record of the last passed, checked gate of `key`, or null when none is readable, valid or within the size cap. The
 * whole shape is checked, down to each report entry's line ranges and the executable lines, so a record the coverage
 * check could not merge is no record at all and never turns a gate into a runtime error.
 */
export function readTestReuse(root, key) {
  const path = testReusePath(root, key);
  let record = null;
  // A record that is missing, unreadable or not JSON is no record at all: the next run reuses nothing.
  try {
    if (existsSync(path) && statSync(path).size <= MAX_TEST_REUSE_BYTES) record = JSON.parse(readFileSync(path, "utf8"));
  } catch {}
  const valid = record?.schemaVersion === 1 && HEAD_SHA.test(record.headSha ?? "") && isObject(record.tests)
    && Object.values(record.tests).every(isTestEntry) && consistentIds(record.tests)
    && (record.executableLines == null || isLineSet(record.executableLines));
  return valid ? record : null;
}

/**
 * The reuse plan for the selected tests of one gate run. `carry` is the run's carry context (`fromHeadSha`, `paths`,
 * `untraced`, `changedSince`),
 * `record` the record of that earlier gate, `current` the steering and spec hashes now, `earlierSelection` the earlier
 * gate's selection, `optedIn` the applicable validations that run the selected tests (other than `afterCoverage` ones),
 * `earlierPassed(validation)` whether each one's earlier result would be carried apart from its declared
 * dependencies, and `configuration(path)` whether a changed path configures how tests or their coverage run (the
 * coverage command's own configuration and files, and `selection.fallbackPaths`). Returns `{ fromHeadSha, run, reused: [{ test, fromHeadSha }], rerun: [{ test, reason }], doubt }`: `run`
 * lists the tests to run again, and `doubt` names why every selected test runs again (null when a plan reuses on evidence).
 */
export function planTestReuse({ carry, record, current, earlierSelection, selectedTests, optedIn = [], earlierPassed = () => false,
  configuration = () => false }) {
  const fromHeadSha = carry?.fromHeadSha ?? null;
  const everything = (doubt) => ({ fromHeadSha, run: [...selectedTests], reused: [],
    rerun: selectedTests.map((test) => ({ test, reason: doubt })), doubt });
  if (!carry) return everything("no_carry_context");
  if (!record) return everything("no_earlier_record");
  if (record.headSha !== carry.fromHeadSha || record.steeringHash !== current.steeringHash || record.specHash !== current.specHash) return everything("record_mismatch");
  if (earlierSelection?.mode !== "selected" || earlierSelection.rejection) return everything("earlier_selection_not_checked");
  const unearned = optedIn.find((validation) => !earlierPassed(validation));
  if (unearned) return everything(`earlier_validation_not_carried: ${unearned.id}`);
  // A changed configuration file, lockfile or coverage command file may change how every test runs or how its coverage
  // was collected, whether or not a test imports it, so every selected test runs again (AC4).
  const configured = carry.paths.find((path) => configuration(path));
  if (configured !== undefined) return everything(`configuration_changed: ${configured}`);
  const recorded = (test) => {
    const entry = Object.hasOwn(record.tests, test) ? record.tests[test] : null;
    return entry && Array.isArray(entry.report) ? entry : null;
  };
  // A changed path is known when it is a selected test's own file or a file an earlier selected test covered or read.
  // The documentation and version-only files changed since (`carry.untraced`) must be known too: no carry counts them,
  // but a test may read one as data, so an unplaced one reruns every selected test (AC4). Only a file a report names
  // exactly places a path; a path under a directory a test listed reruns that test but is not placed by it.
  const selectedFiles = new Set(selectedTests.map(testIdPath).filter((file) => file !== null));
  const covered = new Set(selectedTests.flatMap((test) => {
    const entry = recorded(test);
    return entry ? entry.report.flatMap(dependencyFiles) : [];
  }));
  const unknown = [...carry.paths, ...(carry.untraced ?? [])].find((path) => !selectedFiles.has(path) && !covered.has(path));
  if (unknown !== undefined) return everything(`unknown_changed_path: ${unknown}`);
  const changedSince = [...new Set([...(carry.changedSince ?? []), ...carry.paths])].sort();
  const reused = [];
  const rerun = [];
  for (const test of selectedTests) {
    const entry = recorded(test);
    const file = testIdPath(test);
    // The reason the test runs again, by the order the design gives them: not run before, dependencies unknown (also when
    // the report says its coverage may miss code it runs, such as code in a child process, and whenever the report does
    // not acknowledge the dependency contract with `dependenciesKnown: true`, as a command written before #778 never
    // does, so such a command's tests are never reused), its own file
    // changed, or a path its recorded coverage hit, or a file it read as text, changed. A test with no reason is reused at
    // the head it passed at. A read leaves no coverage line, so a test that reads a source another test imports runs
    // again when that source changes (AC4). Both checks read every path changed since the record's head (`changedSince`),
    // documentation and version-only files included: the coverage check drops a reused test's hits in those files, so a
    // test that hit one runs again rather than lose them (AC4, AC5).
    const hit = entry ? changedSince.find((path) => entry.report.some((item) => dependsOn(item, path))) : undefined;
    const reason = !entry ? "not_run_before"
      : file === null || !HEAD_SHA.test(entry.passedAt ?? "") || entry.report.length === 0
        || entry.report.some((item) => item?.file !== file || item.dependenciesKnown !== true)
        ? "dependencies_unknown"
        : changedSince.includes(file) ? "test_changed" : hit !== undefined ? `depends_on_changed: ${hit}` : null;
    if (reason) rerun.push({ test, reason });
    else reused.push({ test, fromHeadSha: entry.passedAt });
  }
  return { fromHeadSha, run: rerun.map(({ test }) => test), reused, rerun, doubt: null };
}

/**
 * Moves the record of `key` to `headSha` when the whole gate is carried there (#778): the carried artifact names that
 * head, so the record must too, or the next run's head check refuses it. The record moves only when none of its tests,
 * and none of its executable lines, touch a file changed since its head (`carry.changedSince`), so every recorded line
 * still sits where the record says, and no documentation or version-only file changed in between; otherwise, or
 * without a record of the carried head, the record is removed.
 */
export function carryTestReuse(root, key, record, carry, headSha) {
  const changed = new Set(carry?.changedSince ?? []);
  // A changed documentation or version-only file (`carry.untraced`) stops the move as well: the next run's plan would no
  // longer see it among the changed paths, so a test that reads it as data would be reused (AC4).
  const touches = (lines) => Object.keys(lines && typeof lines === "object" && !Array.isArray(lines) ? lines : {}).some((file) => changed.has(file));
  const movable = record && carry && record.headSha === carry.fromHeadSha && HEAD_SHA.test(headSha ?? "")
    && Object.values(record.tests).every((entry) => !Array.isArray(entry?.report)
      || !entry.report.some((item) => [...changed].some((path) => dependsOn(item, path))))
    && !touches(record.executableLines) && !(carry.untraced ?? []).length;
  if (!movable) {
    removeTestReuse(root, key);
    return false;
  }
  return writeTestReuse(root, key, { ...record, headSha });
}
