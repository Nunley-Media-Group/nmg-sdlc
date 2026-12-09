// Where each delivery's time goes (#803): `<git-common-dir>/nmg-sdlc/ledger/<N>.json`, written by /sdlc-execute as it
// runs, and read by `sdlc-status --times`. The ledger is a record only: a write that fails prints one warning and never
// changes routing or a gate result.
import { mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

export const LEDGER_DIR = "ledger";
/** Why a stage run was dispatched. */
export const DISPATCH_REASONS = Object.freeze(["first", "review_findings", "gate_failed", "environment", "pr_review", "merge_conflict", "checklist_incomplete", "resume", "recheck"]);
/** The categories of time a stage run records, in seconds. */
export const TIME_CATEGORIES = Object.freeze(["validations", "coverage", "heavyWait", "mergeLockWait", "checksWait"]);
/** Why a validation result did not pass. */
export const FAILURE_CAUSES = Object.freeze(["code", "environment", "flaky"]);

function commonDir(root) {
  const result = spawnSync("git", ["rev-parse", "--git-common-dir"], { cwd: root, encoding: "utf8" });
  if (result.status !== 0) throw new Error("git_common_dir_unreadable");
  return join(root, result.stdout.trim()).replace(/^(.*)\/\.\/?/, "$1/");
}
export function ledgerDir(root) {
  const value = spawnSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd: root, encoding: "utf8" });
  const dir = value.status === 0 && value.stdout.trim() ? value.stdout.trim() : commonDir(root);
  return join(dir, "nmg-sdlc", LEDGER_DIR);
}
function readJson(path) {
  try { return JSON.parse(readFileSync(path, "utf8")); } catch { return null; }
}
export function readLedger(root, issue) {
  const value = readJson(join(ledgerDir(root), `${issue}.json`));
  return value?.version === 1 && Array.isArray(value.deliveries) ? value : { version: 1, issue, deliveries: [] };
}
/** Every recorded ledger, newest delivery last. */
export function readLedgers(root) {
  let names = [];
  try { names = readdirSync(ledgerDir(root)).filter((name) => /^\d+\.json$/.test(name)); } catch { return []; }
  return names.map((name) => readJson(join(ledgerDir(root), name))).filter((value) => value?.version === 1 && Array.isArray(value.deliveries));
}

/**
 * The ledger of one delivery. Every method records and returns; none throws. `warn` is called at most once, with the
 * reason the ledger could not be written.
 */
export function openLedger(root, issue, { pluginVersion = null, kind = "nmg-sdlc", now = () => new Date(), warn = () => {} } = {}) {
  let warned = false;
  const document = readLedger(root, issue);
  const delivery = { kind, startedAt: now().toISOString(), endedAt: null, outcome: null, pluginVersion, runs: [], failures: [], reviews: [] };
  document.deliveries.push(delivery);
  const save = () => {
    try {
      const dir = ledgerDir(root);
      mkdirSync(dir, { recursive: true });
      const path = join(dir, `${issue}.json`);
      const temporary = `${path}.${process.pid}.tmp`;
      writeFileSync(temporary, `${JSON.stringify(document, null, 2)}\n`);
      renameSync(temporary, path);
    } catch (error) {
      if (!warned) { warned = true; try { warn(`#${issue}: warning: time ledger not written (${error.code ?? error.message})`); } catch { /* advisory */ } }
    }
  };
  save();
  let current = null;
  return {
    delivery,
    /** Starts a stage run; ends the previous one if it is still open. */
    startRun({ label, model = null, effort = null, reason = "first", session = null }) {
      if (current) this.endRun();
      current = { label, model, effort, reason: DISPATCH_REASONS.includes(reason) ? reason : "first", session, start: now().toISOString(), end: null,
        seconds: Object.fromEntries(TIME_CATEGORIES.map((category) => [category, 0])) };
      delivery.runs.push(current);
      save();
      return current;
    },
    endRun(extra = {}) {
      if (!current) return;
      Object.assign(current, extra, { end: now().toISOString() });
      current = null;
      save();
    },
    addSeconds(category, seconds) {
      if (!current || !TIME_CATEGORIES.includes(category) || !Number.isFinite(seconds) || seconds <= 0) return;
      current.seconds[category] = Math.round((current.seconds[category] + seconds) * 10) / 10;
      save();
    },
    /** Records the time spent in a gate artifact's validations, coverage run and heavy-pool waits, and its failures. */
    recordGate(artifact) {
      if (!artifact || !Array.isArray(artifact.results)) return;
      for (const entry of artifact.results) {
        if (!entry.applicable || !Number.isFinite(entry.durationMs)) continue;
        const category = entry.selection?.reason === "selected" || entry.selection?.reason === "whole" ? "coverage" : "validations";
        this.addSeconds(category, entry.durationMs / 1000);
        if (entry.heavy?.waitedMs) this.addSeconds("heavyWait", entry.heavy.waitedMs / 1000);
        for (const test of entry.flaky ?? []) this.failure({ validation: entry.id, case: test, cause: "flaky" });
        if (entry.effectiveStatus !== "passed" && entry.effectiveStatus !== "left_for_verify") {
          const cause = entry.environment?.exhausted || entry.unavailableHere ? "environment" : "code";
          const cases = entry.failedTests ?? entry.cases?.filter((item) => item.status === "failed").map((item) => item.id) ?? [];
          if (cases.length) for (const id of cases.slice(0, 50)) this.failure({ validation: entry.id, case: id, cause });
          else this.failure({ validation: entry.id, case: null, cause });
        }
        if (entry.environment?.failures?.length && !entry.environment.exhausted) this.failure({ validation: entry.id, case: null, cause: "environment" });
      }
    },
    failure({ validation, case: caseId = null, cause }) {
      delivery.failures.push({ at: now().toISOString(), validation, case: caseId, cause: FAILURE_CAUSES.includes(cause) ? cause : "code",
        run: current?.label ?? null });
      save();
    },
    /** A review round's findings: the first pass is what #808 compares across implement models. */
    review({ round, blocking, nonBlocking, bySeverity = {}, implementModel = null, implementEffort = null }) {
      delivery.reviews.push({ round, blocking, nonBlocking, bySeverity, implementModel, implementEffort, at: now().toISOString() });
      save();
    },
    finish(outcome) {
      if (current) this.endRun();
      delivery.endedAt = now().toISOString();
      delivery.outcome = outcome;
      save();
    },
  };
}

/** Records a delivery made without nmg-sdlc (the plain-loop baseline of #815): its start and merge times. */
export function recordBaseline(root, issue, { startedAt, endedAt, note = null }) {
  const document = readLedger(root, issue);
  document.deliveries.push({ kind: "baseline", startedAt, endedAt, outcome: "merged", note, runs: [], failures: [], reviews: [] });
  const dir = ledgerDir(root);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${issue}.json`), `${JSON.stringify(document, null, 2)}\n`);
}

const minutes = (ms) => Math.round(ms / 6000) / 10;
const median = (values) => {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};
const span = (start, end) => (start && end ? Math.max(0, Date.parse(end) - Date.parse(start)) : 0);

/** The `--times` report over the last `last` deliveries (all when null): text lines and a summary object. */
export function timesReport(ledgers, { last = null } = {}) {
  const deliveries = ledgers.flatMap((ledger) => ledger.deliveries.map((delivery) => ({ issue: ledger.issue, ...delivery })))
    .filter((delivery) => delivery.endedAt).sort((a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt));
  const plugin = deliveries.filter((delivery) => delivery.kind !== "baseline");
  const baseline = deliveries.filter((delivery) => delivery.kind === "baseline");
  const chosen = last ? plugin.slice(-last) : plugin;
  const lines = [];
  const totals = { stages: {}, categories: Object.fromEntries(TIME_CATEGORIES.map((category) => [category, 0])), implementRuns: 0, reviewRounds: 0,
    validationFailures: 0, environmentFailures: 0, flaky: 0 };
  const firstPass = {};
  for (const delivery of chosen) {
    const stages = {};
    for (const run of delivery.runs) {
      const ms = span(run.start, run.end);
      const label = run.label.split(":")[0];
      stages[label] = (stages[label] ?? 0) + ms;
      totals.stages[label] = (totals.stages[label] ?? 0) + ms;
      for (const category of TIME_CATEGORIES) totals.categories[category] += run.seconds?.[category] ?? 0;
      if (label === "implement") totals.implementRuns += 1;
    }
    totals.reviewRounds += delivery.reviews.length;
    for (const failure of delivery.failures) {
      if (failure.cause === "flaky") totals.flaky += 1;
      else { totals.validationFailures += 1; if (failure.cause === "environment") totals.environmentFailures += 1; }
    }
    const first = delivery.reviews.find((review) => review.round === 1);
    if (first) {
      const model = `${first.implementModel ?? "unknown"}${first.implementEffort ? `/${first.implementEffort}` : ""}`;
      firstPass[model] ??= { passes: 0, findings: 0, blocking: 0 };
      firstPass[model].passes += 1;
      firstPass[model].findings += (first.blocking ?? 0) + (first.nonBlocking ?? 0);
      firstPass[model].blocking += first.blocking ?? 0;
    }
    const total = span(delivery.startedAt, delivery.endedAt);
    const parts = Object.entries(stages).map(([label, ms]) => `${label} ${minutes(ms)}m`).join(", ");
    lines.push(`#${delivery.issue}: ${minutes(total)}m start to ${delivery.outcome ?? "end"} — ${parts || "no stage runs"}; implement runs ${delivery.runs.filter((run) => run.label === "implement").length}, review rounds ${delivery.reviews.length}`);
  }
  const startToMerge = chosen.filter((delivery) => delivery.outcome === "merged").map((delivery) => span(delivery.startedAt, delivery.endedAt));
  const baselineSpans = baseline.map((delivery) => span(delivery.startedAt, delivery.endedAt));
  const summary = {
    deliveries: chosen.length,
    medianStartToMergeMinutes: startToMerge.length ? minutes(median(startToMerge)) : null,
    baselineMedianMinutes: baselineSpans.length ? minutes(median(baselineSpans)) : null,
    stagesMinutes: Object.fromEntries(Object.entries(totals.stages).map(([label, ms]) => [label, minutes(ms)])),
    categoriesMinutes: Object.fromEntries(Object.entries(totals.categories).map(([category, seconds]) => [category, Math.round(seconds / 6) / 10])),
    implementRuns: totals.implementRuns,
    reviewRounds: totals.reviewRounds,
    firstPassFindingsByModel: firstPass,
    machineFailureShare: totals.validationFailures ? Math.round((totals.environmentFailures / totals.validationFailures) * 100) / 100 : 0,
    flaky: totals.flaky,
  };
  lines.push(`total: ${summary.deliveries} deliveries; median start to merge ${summary.medianStartToMergeMinutes ?? "n/a"}m${summary.baselineMedianMinutes !== null ? ` (plain-loop baseline ${summary.baselineMedianMinutes}m)` : ""}`);
  lines.push(`stages: ${Object.entries(summary.stagesMinutes).map(([label, value]) => `${label} ${value}m`).join(", ") || "none"}`);
  lines.push(`time in: ${Object.entries(summary.categoriesMinutes).map(([category, value]) => `${category} ${value}m`).join(", ")}`);
  lines.push(`implement runs ${summary.implementRuns}, review rounds ${summary.reviewRounds}, flaky ${summary.flaky}, validation failures for the machine ${Math.round(summary.machineFailureShare * 100)}%`);
  for (const [model, value] of Object.entries(firstPass)) {
    lines.push(`first-pass review findings with implement ${model}: ${Math.round((value.findings / value.passes) * 10) / 10} per issue (${Math.round((value.blocking / value.passes) * 10) / 10} blocking) over ${value.passes}`);
  }
  return { lines, summary };
}
