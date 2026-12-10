// The first recording of the repository's test map (#832).
//
// A project with a per-test coverage command and no test map runs every opted-in suite whole at each gate. The
// controller records the map itself, once, before its implement worker selects tests: one whole-suite coverage run with
// no time limit, taken under a repository-wide lock, so controllers that start together share that one run.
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
/** What the last first-recording run ended with, `{ status, summary, tests, at }`, read by the controllers that waited. */
export const TEST_MAP_RECORD_FILE = "test-map-record.json";
/** The run's output, under the project root, named as the evidence of a failed recording. */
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
function writeLog(root, ran) {
  try {
    const path = join(root, TEST_MAP_RECORD_LOG);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, `== stdout ==\n${String(ran.stdout ?? "").slice(-LOG_TAIL)}\n== stderr ==\n${String(ran.stderr ?? "")}\n== status ==\n${ran.status}\n`, "utf8");
  } catch { /* the log is evidence only */ }
}

/** What a first recording needs, or the reason there is none to make: the project must select tests and have a valid
 * coverage command. An unreadable steering or coverage file is the gate's to report, not a reason to run the suite. */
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

/** One whole-suite coverage run, recorded. Resolves `{ status: "recorded" | "empty" | "failed", summary, tests }`. */
async function recordOnce(root, { runtime, opted, config }, { issue, signal, runCoverage, acquireSlot }) {
  const cost = config.coverage.heavy ?? opted.map((validation) => validation.heavy).find((value) => value === true || Number.isSafeInteger(value));
  const envKeys = [...new Set(opted.flatMap((validation) => validation.config?.env ?? []))];
  const output = createCoverageOutput();
  let held = null;
  try {
    if (cost === true || Number.isSafeInteger(cost)) {
      held = await acquireSlot({ label: `test map${issue ? ` (#${issue})` : ""}`, projectRoot: root, issue, cost: cost === true ? null : cost, signal });
    }
    // No time limit: the first recording runs every test, however long the suite takes.
    const ran = await runCoverage(config.coverage.program, [...config.coverage.args], { cwd: root, signal, timeout: 0,
      env: runCoverageEnv(envKeys, { [COVERAGE_OUTPUT_ENV]: output.file, [COVERAGE_DEPENDENCIES_ENV]: "1", [COVERAGE_ALL_ENV]: "1" }) });
    writeLog(root, ran);
    let report = null;
    let reportError = ran.cancelled ? "the run was cancelled" : ran.overflow ? "the report on stdout is too large" : ran.error ? String(ran.error.message ?? ran.error) : null;
    if (!reportError) {
      try { report = readCoverageRun({ outputFile: output.file, stdout: ran.stdout }); } catch (error) { reportError = String(error?.message ?? error).slice(0, 500); }
    }
    if (!report) {
      return { status: "failed", tests: 0, summary: `the whole-suite coverage run (${[config.coverage.program, ...config.coverage.args].join(" ")}) exited ${ran.status} with no readable report: ${reportError}` };
    }
    if (!report.tests.length) return { status: "empty", tests: 0, summary: "the whole-suite coverage run reported no tests" };
    const head = spawnSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8", shell: false });
    recordCoverageReport(root, report, { salt: coverageSalt(runtime, config), failedTests: failedReportTests(report),
      headSha: head.status === 0 ? head.stdout.trim() : null });
    return { status: "recorded", tests: report.tests.length, summary: `${report.tests.length} test${report.tests.length === 1 ? "" : "s"}` };
  } catch (error) {
    return { status: "failed", tests: 0, summary: `the test map could not be recorded: ${String(error?.reasonCode ?? error?.message ?? error).slice(0, 500)}` };
  } finally {
    held?.release();
    removeCoverageOutput(output);
  }
}

/**
 * Makes sure the repository has a test map before tests are selected. Resolves `{ status, waited, tests, summary }`:
 * - `not_needed`: the project selects no tests or has no valid coverage command; nothing ran;
 * - `present`: the map is recorded (by an earlier run, or by the run this call waited for);
 * - `recorded`: this call ran the whole suite once and recorded the map;
 * - `empty`: the run reported no tests, so there is nothing to record;
 * - `failed`: the run gave no readable report. A call that waited for that run gets the same result and runs nothing.
 * Only the holder of the repository-wide lock runs the suite; every other call waits for it.
 */
export async function ensureTestMap({ projectRoot, issue = null, signal, runCoverage = runCoverageCommand, acquireSlot = acquireHeavySlot,
  onNote = () => {}, now = Date.now, pollMs } = {}) {
  const root = resolve(projectRoot);
  const plan = await recordingPlan(root);
  if (plan.reason) return { status: "not_needed", waited: false, tests: 0, summary: plan.reason };
  const present = (waited) => ({ status: "present", waited, tests: Object.keys(readTestMap(root).tests).length, summary: "the test map is recorded" });
  if (mapRecorded(readTestMap(root))) return present(false);
  const startedAt = now();
  let waited = false;
  await acquire(root, TEST_MAP_RECORD_LOCK, { issue }, { signal, ...(pollMs ? { pollMs } : {}),
    onWait: (holder) => { waited = true; onNote(`waiting for the test map that ${holder?.issue ? `#${holder.issue}` : "another controller"} (pid ${holder?.pid}) is recording`); } });
  try {
    if (mapRecorded(readTestMap(root))) return present(waited);
    // The run this call waited for ended without a map: its outcome stands, and the suite is not run again.
    const earlier = waited ? readOutcome(root) : null;
    if (earlier && earlier.at >= startedAt && earlier.status !== "recorded") return { status: earlier.status, waited, tests: 0, summary: earlier.summary };
    onNote("recording the test map: whole-suite coverage run, once for this repository");
    const outcome = await recordOnce(root, plan, { issue, signal, runCoverage, acquireSlot });
    try { writeOutcome(root, { ...outcome, issue, at: now() }); } catch { /* a waiter then runs the suite itself */ }
    return { ...outcome, waited };
  } finally { release(root, TEST_MAP_RECORD_LOCK); }
}
