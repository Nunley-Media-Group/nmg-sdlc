// The first recording of the repository's test map (#832).
//
// A project with a per-test coverage command and no test map runs every opted-in suite whole at each gate. The
// controller records the map itself, once, before its implement worker selects tests: one whole-suite coverage run with
// no time limit, taken under a repository-wide lock, so controllers that start together share that one run. The
// controller's abort signal (SIGINT, SIGTERM) stops the run's whole process group and releases the lock (#850).
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { acquireHeavySlot } from "./heavy-pool.mjs";
import { acquire, release } from "./sdlc-merge-lock.mjs";
import { loadSteeringRuntime } from "./sdlc-steering-runtime.mjs";
import { mapRecorded, readTestMap, sharedDir } from "./sdlc-test-map.mjs";
import { coverageSalt, failedReportTests, recordCoverageReport, runCoverageCommand, runCoverageEnv } from "./sdlc-verification-runtime.mjs";
import { COVERAGE_ALL_ENV, COVERAGE_DEPENDENCIES_ENV, COVERAGE_OUTPUT_ENV, createCoverageOutput, loadTestCoverageConfig, readCoverageRun,
  removeCoverageOutput } from "./test-coverage.mjs";

/** The lock held for the whole first recording, `<git-common-dir>/nmg-sdlc/test-map-record.held.json`. */
export const TEST_MAP_RECORD_LOCK = "test-map-record";
/** What the last first-recording run ended with, `{ status, summary, tests, log, issue, at }`, read by the controllers
 * that waited. `log` is the absolute path of the run's log in the worktree it ran in, or null when none was written. */
export const TEST_MAP_RECORD_FILE = "test-map-record.json";
/** The run's output, under the root of the worktree that ran it; a failed recording cites its absolute path. */
export const TEST_MAP_RECORD_LOG = ".nmg-sdlc/verification/test-map.log";
const LOG_TAIL = 65536;

function readOutcome(root) {
  try {
    const value = JSON.parse(readFileSync(join(sharedDir(root), TEST_MAP_RECORD_FILE), "utf8"));
    return ["recorded", "empty", "failed"].includes(value?.status) && Number.isSafeInteger(value.at) ? value : null;
  } catch { return null; }
}
function writeOutcome(root, outcome) {
  const path = join(sharedDir(root), TEST_MAP_RECORD_FILE);
  const temporary = `${path}.${process.pid}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(outcome, null, 2)}\n`, "utf8");
  renameSync(temporary, path);
}
/** Writes the run's log and returns its absolute path, or null when it could not be written. */
function writeLog(root, ran) {
  try {
    const path = join(root, TEST_MAP_RECORD_LOG);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, `== stdout ==\n${String(ran.stdout ?? "").slice(-LOG_TAIL)}\n== stderr ==\n${String(ran.stderr ?? "")}\n== status ==\n${ran.signal ?? ran.status}\n`, "utf8");
    return path;
  } catch { return null; /* the log is evidence only */ }
}

/** What a first recording needs, or the reason there is none to make: the project must select tests and have a valid
 * coverage command. Steering accepts `selection: true` only on a change-tier validation, so every one counted here is
 * one the gate selects for. An unreadable steering or coverage file is the gate's to report, not a reason to run the
 * suite. */
async function recordingPlan(root) {
  let runtime;
  try { runtime = await loadSteeringRuntime(root); } catch { return { reason: "steering is unreadable" }; }
  const opted = runtime.validations.filter((validation) => validation.selection === true);
  if (!runtime.selection || !opted.length) return { reason: "the project selects no tests" };
  let config = null;
  try { config = loadTestCoverageConfig(root).config ?? null; } catch { /* invalid */ }
  if (!config) return { reason: "steering/test-coverage.json is missing or invalid" };
  return { runtime, opted, config };
}

/** One whole-suite coverage run, recorded. Resolves `{ status: "recorded" | "empty" | "failed" | "cancelled", summary,
 * tests, log }`. A run that a signal ended records nothing, whatever it reported: its report may miss tests. */
async function recordOnce(root, { runtime, opted, config }, { issue, signal, runCoverage, acquireSlot }) {
  const cost = config.coverage.heavy ?? opted.map((validation) => validation.heavy).find((value) => value === true || Number.isSafeInteger(value));
  const envKeys = [...new Set(opted.flatMap((validation) => validation.config?.env ?? []))];
  const output = createCoverageOutput();
  let held = null;
  let log = null;
  const cancelled = () => ({ status: "cancelled", tests: 0, log, summary: "the whole-suite coverage run was stopped with the controller" });
  try {
    if (cost === true || Number.isSafeInteger(cost)) {
      held = await acquireSlot({ label: `test map${issue ? ` (#${issue})` : ""}`, projectRoot: root, issue, cost: cost === true ? null : cost, signal });
    }
    // No time limit: the first recording runs every test, however long the suite takes.
    const ran = await runCoverage(config.coverage.program, [...config.coverage.args], { cwd: root, signal, timeout: 0,
      env: runCoverageEnv(envKeys, { [COVERAGE_OUTPUT_ENV]: output.file, [COVERAGE_DEPENDENCIES_ENV]: "1", [COVERAGE_ALL_ENV]: "1" }) });
    log = writeLog(root, ran);
    if (ran.cancelled) return cancelled();
    const command = [config.coverage.program, ...config.coverage.args].join(" ");
    if (ran.signal) return { status: "failed", tests: 0, log, summary: `the whole-suite coverage run (${command}) was ended by ${ran.signal}, so nothing is recorded from it` };
    let report = null;
    let reportError = ran.overflow ? "the report on stdout is too large" : ran.error ? String(ran.error.message ?? ran.error) : null;
    if (!reportError) {
      try { report = readCoverageRun({ outputFile: output.file, stdout: ran.stdout }); } catch (error) { reportError = String(error?.message ?? error).slice(0, 500); }
    }
    if (!report) return { status: "failed", tests: 0, log, summary: `the whole-suite coverage run (${command}) exited ${ran.status} with no readable report: ${reportError}` };
    if (!report.tests.length) return { status: "empty", tests: 0, log, summary: "the whole-suite coverage run reported no tests" };
    const head = spawnSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8", shell: false });
    let resultsError = null;
    try {
      recordCoverageReport(root, report, { salt: coverageSalt(runtime, config), failedTests: failedReportTests(report),
        headSha: head.status === 0 ? head.stdout.trim() : null });
    } catch (error) {
      // The map is written before the per-test results: once it stands, a failed results write costs only reuse.
      if (!mapRecorded(readTestMap(root))) throw error;
      resultsError = String(error?.message ?? error).slice(0, 300);
    }
    const count = `${report.tests.length} test${report.tests.length === 1 ? "" : "s"}`;
    return { status: "recorded", tests: report.tests.length, log, summary: `${count}${ran.status === 0 ? ""
      : ` (the coverage command exited ${ran.status}, so its report may miss tests${log ? `; log: ${log}` : ""})`}${resultsError
      ? `; the per-test results were not written: ${resultsError}` : ""}` };
  } catch (error) {
    if (error?.reasonCode === "cancelled") return cancelled();
    return { status: "failed", tests: 0, log, summary: `the test map could not be recorded: ${String(error?.reasonCode ?? error?.message ?? error).slice(0, 500)}` };
  } finally {
    held?.release();
    removeCoverageOutput(output);
  }
}

/**
 * Makes sure the repository has a test map before tests are selected. Resolves `{ status, waited, tests, summary, log }`:
 * - `not_needed`: the project selects no tests or has no valid coverage command; nothing ran;
 * - `present`: the map is recorded (by an earlier run, or by the run this call waited for);
 * - `recorded`: this call ran the whole suite once and recorded the map;
 * - `empty`: the run reported no tests, so there is nothing to record;
 * - `failed`: the run gave no readable report or a signal ended it. A call that waited for that run gets the same
 *   result, with the same `log`, and runs nothing;
 * - `cancelled`: `signal` aborted while this call waited or ran. Nothing is written for the calls that wait: the next
 *   one runs the suite itself.
 * Only the holder of the repository-wide lock runs the suite; every other call waits for it. `onWork` is called once,
 * before this call first waits or runs; a call that finds the map, or needs none, never calls it.
 */
export async function ensureTestMap({ projectRoot, issue = null, signal, runCoverage = runCoverageCommand, acquireSlot = acquireHeavySlot,
  onNote = () => {}, onWork = () => {}, now = Date.now, pollMs } = {}) {
  const root = resolve(projectRoot);
  const plan = await recordingPlan(root);
  if (plan.reason) return { status: "not_needed", waited: false, tests: 0, log: null, summary: plan.reason };
  const present = (waited) => ({ status: "present", waited, tests: Object.keys(readTestMap(root).tests).length, log: null, summary: "the test map is recorded" });
  if (mapRecorded(readTestMap(root))) return present(false);
  const startedAt = now();
  let waited = false;
  try {
    await acquire(root, TEST_MAP_RECORD_LOCK, { issue }, { signal, ...(pollMs ? { pollMs } : {}), onWait: (holder) => {
      waited = true;
      onWork();
      onNote(`waiting for the test map that ${holder?.issue ? `#${holder.issue}` : "another controller"} (pid ${holder?.pid}) is recording`);
    } });
  } catch (error) {
    if (!signal?.aborted) throw error;
    return { status: "cancelled", waited, tests: 0, log: null, summary: "the controller was stopped while it waited for the test map" };
  }
  try {
    if (mapRecorded(readTestMap(root))) return present(waited);
    // The run this call waited for ended without a map: its outcome stands, and the suite is not run again.
    const earlier = waited ? readOutcome(root) : null;
    if (earlier && earlier.at >= startedAt && earlier.status !== "recorded") {
      return { status: earlier.status, waited, tests: 0, log: typeof earlier.log === "string" ? earlier.log : null, summary: earlier.summary };
    }
    if (!waited) onWork();
    onNote("recording the test map: whole-suite coverage run, once for this repository");
    const outcome = await recordOnce(root, plan, { issue, signal, runCoverage, acquireSlot });
    if (outcome.status !== "cancelled") {
      try { writeOutcome(root, { ...outcome, issue, at: now() }); } catch { /* a waiter then runs the suite itself */ }
    }
    return { ...outcome, waited };
  } finally { release(root, TEST_MAP_RECORD_LOCK); }
}
