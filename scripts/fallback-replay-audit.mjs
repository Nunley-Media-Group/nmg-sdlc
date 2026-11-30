#!/usr/bin/env node
/** Replays recent merged pull requests against the steering runtime's whole-suite fallback paths (#660).
 *
 * Usage: node scripts/fallback-replay-audit.mjs [N] [--root DIR] [--out PATH]
 *
 * Reads the N most recently merged pull requests (default 40) into the default branch with `gh`, each one's changed
 * paths from git (its merge commit against its first parent), and matches them with the selection resolver's own
 * fallback globs. Groups the pull requests by the glob they hit, with how many of each group were forced only by
 * non-code files. Writes the JSON report to PATH (default `<root>/.nmg-sdlc/fallback-replay.json`) and prints a text
 * table. Runs only `git` and `gh` reads: no test, no model call, and no tracked file changes.
 *
 * Exit status: 0 when the report is written, 1 when history cannot be read (no report is written), 2 for a usage
 * error (no history is read). */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { matches } from "../src/sdlc-glob.mjs";
import { isNonCodePath } from "../src/sdlc-path-classes.mjs";
import { loadSteeringRuntime } from "../src/sdlc-steering-runtime.mjs";
import { fallbackPathsOf } from "../src/sdlc-test-selection.mjs";
import { isCliEntry } from "./plugin-controller-path.mjs";

const DEFAULT_COUNT = 40;
const SCHEMA_VERSION = 1;
const USAGE = "Usage: fallback-replay-audit.mjs [N] [--root DIR] [--out PATH]";
const REPORT_RELATIVE_PATH = path.join(".nmg-sdlc", "fallback-replay.json");
const MAX_OUTPUT_BYTES = 64 * 1024 * 1024;

/** A history read that failed; `what` names it for the exit-1 message. */
class AuditError extends Error {
  constructor(what) {
    super(what);
    this.what = what;
  }
}

// The environment is passed explicitly, so a harness that swaps process.env (the test runner does) reaches the child too.
function defaultRun(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: options.cwd,
    env: process.env,
    encoding: "utf8",
    maxBuffer: MAX_OUTPUT_BYTES,
    stdio: ["ignore", "pipe", "pipe"],
  });
  return { status: result.status ?? 1, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
}

/** Parses the argument vector; `{ error: true }` for anything that is not the documented shape. */
function parseArguments(argv) {
  const options = { count: DEFAULT_COUNT, root: ".", out: null };
  let countArgument = null;
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--root" || argument === "--out") {
      const value = argv[index + 1];
      if (value === undefined || value.startsWith("--")) return { error: true };
      if (argument === "--root") options.root = value;
      else options.out = value;
      index += 1;
    } else if (countArgument === null && !argument.startsWith("--")) {
      countArgument = argument;
    } else {
      return { error: true };
    }
  }
  if (countArgument !== null) {
    if (!/^\d+$/.test(countArgument) || Number(countArgument) < 1) return { error: true };
    options.count = Number(countArgument);
  }
  return { options };
}

function ghJson(run, root, args, what) {
  const result = run("gh", args, { cwd: root });
  if (result.status !== 0) throw new AuditError(what);
  try {
    return JSON.parse(result.stdout);
  } catch {
    throw new AuditError(what);
  }
}

async function loadFallbackPaths(root) {
  try {
    const runtime = await loadSteeringRuntime(root, { metadataOnly: true });
    return [...new Set(fallbackPathsOf(runtime))];
  } catch (error) {
    throw new AuditError(`steering/manifest.json (${error.reasonCode ?? error.code ?? "unreadable"})`);
  }
}

/** Newest merge first; ties broken by the higher pull request number so the order is deterministic. */
function newestFirst(left, right) {
  return Date.parse(right.mergedAt) - Date.parse(left.mergedAt) || right.number - left.number;
}

function changedPathsOf(run, root, pullRequest) {
  const oid = pullRequest.mergeCommit?.oid;
  if (!oid) throw new AuditError(`git history for #${pullRequest.number} (none)`);
  const result = run("git", ["diff", "--name-only", "--no-renames", "-z", `${oid}^1`, oid], { cwd: root });
  if (result.status !== 0) throw new AuditError(`git history for #${pullRequest.number} (${oid})`);
  return { oid, changedPaths: result.stdout.split("\0").filter(Boolean) };
}

/** Builds the report in memory; nothing is written until every history read has succeeded. */
async function buildReport({ count, root, run }) {
  const fallbackPaths = await loadFallbackPaths(root);
  const repository = ghJson(run, root, ["repo", "view", "--json", "defaultBranchRef"], "gh repo view");
  const defaultBranch = repository?.defaultBranchRef?.name;
  if (!defaultBranch) throw new AuditError("gh repo view");
  const listed = ghJson(run, root, [
    "pr", "list", "--state", "merged", "--base", defaultBranch,
    "--limit", String(Math.max(100, 3 * count)),
    "--json", "number,title,mergedAt,mergeCommit",
  ], "gh pr list");
  const replayed = [...listed].sort(newestFirst).slice(0, count);

  const pullRequests = replayed.map((pullRequest) => {
    const { oid, changedPaths } = changedPathsOf(run, root, pullRequest);
    const hits = {};
    for (const glob of fallbackPaths) {
      const forcing = changedPaths.filter((changed) => matches(changed, [glob]));
      if (forcing.length > 0) hits[glob] = forcing;
    }
    return {
      number: pullRequest.number,
      title: pullRequest.title,
      mergedAt: pullRequest.mergedAt,
      mergeCommit: oid,
      changedPaths,
      hits,
    };
  });

  const groups = [];
  for (const glob of fallbackPaths) {
    const hitting = pullRequests.filter((pullRequest) => Object.hasOwn(pullRequest.hits, glob));
    if (hitting.length === 0) continue;
    const nonCodeOnly = hitting.filter((pullRequest) => pullRequest.hits[glob].every(isNonCodePath));
    groups.push({
      glob,
      pullRequests: hitting.map((pullRequest) => pullRequest.number),
      hitCount: hitting.length,
      nonCodeOnlyCount: nonCodeOnly.length,
      nonCodeOnlyShare: nonCodeOnly.length / hitting.length,
    });
  }
  groups.sort((left, right) => right.hitCount - left.hitCount || left.glob.localeCompare(right.glob));

  return {
    schemaVersion: SCHEMA_VERSION,
    count,
    replayed: pullRequests.length,
    defaultBranch,
    fallbackPaths,
    pullRequests,
    groups,
    hitPullRequests: pullRequests.filter((pullRequest) => Object.keys(pullRequest.hits).length > 0).length,
  };
}

/** The text table: one row per group, then the hit line. Without a hit only the hit line is printed. */
function renderTable(report) {
  const lines = [];
  if (report.groups.length > 0) {
    const header = ["Fallback glob", "Pull requests hit", "Non-code-only", "Non-code-only share"];
    const rows = report.groups.map((group) => [
      group.glob,
      String(group.hitCount),
      String(group.nonCodeOnlyCount),
      `${Math.round(group.nonCodeOnlyShare * 100)}%`,
    ]);
    const table = [header, ...rows];
    const widths = header.map((_, column) => Math.max(...table.map((row) => row[column].length)));
    for (const row of table) lines.push(row.map((cell, column) => cell.padEnd(widths[column])).join("  ").trimEnd());
  }
  lines.push(`${report.hitPullRequests} of ${report.replayed} replayed pull requests hit a fallback path.`);
  return `${lines.join("\n")}\n`;
}

/** Runs the audit; returns the process exit status. `deps` injects the runner, the output streams and the cwd. */
export async function main(argv, deps = {}) {
  const run = deps.run ?? defaultRun;
  const stdout = deps.stdout ?? ((text) => process.stdout.write(text));
  const stderr = deps.stderr ?? ((text) => process.stderr.write(text));
  const cwd = deps.cwd ?? process.cwd();

  const parsed = parseArguments(argv);
  if (parsed.error) {
    stderr(`${USAGE}\n`);
    return 2;
  }
  const root = path.resolve(cwd, parsed.options.root);
  const reportPath = parsed.options.out === null
    ? path.join(root, REPORT_RELATIVE_PATH)
    : path.resolve(cwd, parsed.options.out);

  let report;
  try {
    report = await buildReport({ count: parsed.options.count, root, run });
  } catch (error) {
    if (!(error instanceof AuditError)) throw error;
    stderr(`fallback-replay-audit: could not read ${error.what}\n`);
    return 1;
  }

  try {
    fs.mkdirSync(path.dirname(reportPath), { recursive: true });
    fs.writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`);
  } catch {
    stderr(`fallback-replay-audit: could not write ${reportPath}\n`);
    return 1;
  }
  stdout(renderTable(report));
  stdout(`Report written to ${reportPath}\n`);
  return 0;
}

if (isCliEntry(import.meta.url)) main(process.argv.slice(2)).then((status) => { process.exitCode = status; });
