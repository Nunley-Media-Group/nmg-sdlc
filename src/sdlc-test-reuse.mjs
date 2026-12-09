// The per-test coverage a passed pre-merge gate records for the next gate run at a later head (#778). A later run reuses
// a selected test's passed result and coverage only when the change cannot affect it: every changed path is a selected
// test's own file or a file an earlier selected test covered, and that test's coverage misses every changed path. Any
// doubt reruns every selected test, so a reuse never skips a check the gate cannot establish. The record is written only
// after a passing, checked gate on a clean tree; every other outcome removes it.
import { mkdirSync, existsSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { testIdPath } from "./sdlc-test-selection.mjs";

/** The record's file name, in the gate's verification log directory of the issue (or `full`). */
export const TEST_REUSE_FILE = "test-reuse.json";
/** The largest record written. A larger record is not written, so the next run reuses nothing. */
export const MAX_TEST_REUSE_BYTES = 32 * 1024 * 1024;
const HEAD_SHA = /^[0-9a-f]{40}$/;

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
 * MAX_TEST_REUSE_BYTES is written too, but readTestReuse refuses it, so the next run reuses nothing.
 */
export function writeTestReuse(root, key, record) {
  const path = testReusePath(root, key);
  mkdirSync(dirname(path), { recursive: true });
  const temporary = `${path}.${process.pid}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(record)}\n`, "utf8");
  renameSync(temporary, path);
}

/** The record of the last passed, checked gate of `key`, or null when none is readable, valid or within the size cap. */
export function readTestReuse(root, key) {
  const path = testReusePath(root, key);
  let record = null;
  // A record that is missing, unreadable or not JSON is no record at all: the next run reuses nothing.
  try {
    if (existsSync(path) && statSync(path).size <= MAX_TEST_REUSE_BYTES) record = JSON.parse(readFileSync(path, "utf8"));
  } catch {}
  const valid = record?.schemaVersion === 1 && HEAD_SHA.test(record.headSha ?? "") && record.tests && typeof record.tests === "object" && !Array.isArray(record.tests);
  return valid ? record : null;
}

/**
 * The reuse plan for the selected tests of one gate run. `carry` is the run's carry context (`fromHeadSha`, `paths`),
 * `record` the record of that earlier gate, `current` the steering and spec hashes now, `earlierSelection` the earlier
 * gate's selection, `optedIn` the applicable validations that run the selected tests (other than `afterCoverage` ones),
 * and `earlierPassed(validation)` whether each one's earlier result would be carried apart from its declared
 * dependencies. Returns `{ fromHeadSha, run, reused: [{ test, fromHeadSha }], rerun: [{ test, reason }], doubt }`: `run`
 * lists the tests to run again, and `doubt` names why every selected test runs again (null when a plan reuses on evidence).
 */
export function planTestReuse({ carry, record, current, earlierSelection, selectedTests, optedIn = [], earlierPassed = () => false }) {
  const fromHeadSha = carry?.fromHeadSha ?? null;
  const everything = (doubt) => ({ fromHeadSha, run: [...selectedTests], reused: [],
    rerun: selectedTests.map((test) => ({ test, reason: doubt })), doubt });
  if (!carry) return everything("no_carry_context");
  if (!record) return everything("no_earlier_record");
  if (record.headSha !== carry.fromHeadSha || record.steeringHash !== current.steeringHash || record.specHash !== current.specHash) return everything("record_mismatch");
  if (earlierSelection?.mode !== "selected" || earlierSelection.rejection) return everything("earlier_selection_not_checked");
  const unearned = optedIn.find((validation) => !earlierPassed(validation));
  if (unearned) return everything(`earlier_validation_not_carried: ${unearned.id}`);
  const recorded = (test) => {
    const entry = Object.hasOwn(record.tests, test) ? record.tests[test] : null;
    return entry && Array.isArray(entry.report) ? entry : null;
  };
  // A changed path is known when it is a selected test's own file or a file an earlier selected test covered.
  const selectedFiles = new Set(selectedTests.map(testIdPath).filter((file) => file !== null));
  const covered = new Set(selectedTests.flatMap((test) => {
    const entry = recorded(test);
    return entry ? entry.report.flatMap((item) => Object.keys(item?.lines ?? {})) : [];
  }));
  const unknown = carry.paths.find((path) => !selectedFiles.has(path) && !covered.has(path));
  if (unknown !== undefined) return everything(`unknown_changed_path: ${unknown}`);
  const reused = [];
  const rerun = [];
  for (const test of selectedTests) {
    const entry = recorded(test);
    const file = testIdPath(test);
    // The reason the test runs again, by the order the design gives them: not run before, dependencies unknown, its own file
    // changed, or a path its recorded coverage hit changed. A test with no reason is reused at the head it passed at.
    const hit = entry ? carry.paths.find((path) => entry.report.some((item) => Object.hasOwn(item.lines ?? {}, path))) : undefined;
    const reason = !entry ? "not_run_before"
      : file === null || !HEAD_SHA.test(entry.passedAt ?? "") || entry.report.length === 0 || entry.report.some((item) => item?.file !== file)
        ? "dependencies_unknown"
        : carry.paths.includes(file) ? "test_changed" : hit !== undefined ? `depends_on_changed: ${hit}` : null;
    if (reason) rerun.push({ test, reason });
    else reused.push({ test, fromHeadSha: entry.passedAt });
  }
  return { fromHeadSha, run: rerun.map(({ test }) => test), reused, rerun, doubt: null };
}
