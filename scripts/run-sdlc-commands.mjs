#!/usr/bin/env node

/**
 * Runs an ordered list of /sdlc-* commands headless against a project and records one JSON result per command (#661).
 *
 * Each command runs through `runExercise` from exercise-claude.mjs, one at a time, in the given order. A command that
 * cannot run headless (an interactive command outside DIRECT_COMMANDS) is recorded `interactive_only` without launching
 * Claude Code. The list stops after the first `failed` or `cancelled` result, so later commands never run.
 *
 * Usage:
 *   node scripts/run-sdlc-commands.mjs --cwd <project> [--out <dir>] [--model <model>] -- "/sdlc-execute #12" "/sdlc-status"
 *
 * Writes one file per result to `<out>` (default `<project>/.nmg-sdlc/smoke-runs/`), named `<runId>-<NN>-<name>.json`,
 * and prints the summary JSON on stdout.
 *
 * Exit status: 0 when every result is `passed` or `interactive_only`; 1 at the first `failed`; 130 when cancelled;
 * 2 for a usage error (no command runs).
 */

import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { DIRECT_COMMANDS, interactiveHeadlessMessage, parseInteractiveSlash } from "../src/host-events.mjs";
import { INTERACTIVE_ONLY_EXIT, runExercise } from "./exercise-claude.mjs";
import { isCliEntry } from "./plugin-controller-path.mjs";

const EXIT_BY_STATUS = { passed: 0, failed: 1, interactive_only: INTERACTIVE_ONLY_EXIT, cancelled: 130 };
const VALUE_FLAGS = new Set(["--cwd", "--out", "--model"]);

export function usage() {
  return "Usage: node scripts/run-sdlc-commands.mjs --cwd <project> [--out <dir>] [--model <model>] -- \"/sdlc-<command> [args]\" [\"/sdlc-<command> [args]\" ...]\n";
}

/** Values of one invocation; every argv element after `--` is one command. Throws `Error` on a usage error. */
export function parseRunnerArgs(argv) {
  const values = { cwd: process.cwd(), commands: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === "--") {
      values.commands = argv.slice(i + 1);
      break;
    }
    if (token === "--help" || token === "-h") { values.help = true; continue; }
    if (!VALUE_FLAGS.has(token)) throw new Error(`Unknown argument: ${token}`);
    const value = argv[++i];
    if (value === undefined || value.startsWith("--")) throw new Error(`${token} requires a value`);
    values[token.slice(2)] = value;
  }
  if (values.help) return values;
  if (values.commands.length === 0) throw new Error("A -- followed by at least one /sdlc-* command is required");
  const invalid = values.commands.find((command) => !command.trim() || !command.startsWith("/"));
  if (invalid !== undefined) throw new Error(`Each command must be a /sdlc-* slash command, got ${JSON.stringify(invalid)}`);
  return values;
}

/** True when the command runs under `claude -p`: not an interactive command, or one the plugin runs headless. */
export function canRunHeadless(command) {
  const slash = parseInteractiveSlash(command);
  return slash === null || DIRECT_COMMANDS.includes(slash.command);
}

/** The command's first token without its leading slash, safe in a file name; `command` when nothing remains. */
function commandName(command) {
  const token = command.trim().split(/\s+/)[0].slice(1);
  return token.replace(/[^A-Za-z0-9._-]/g, "-") || "command";
}

function resultRecord(command, { status, durationMs, resultText, reasonCode, startedAt }) {
  return {
    command,
    status,
    exitCode: EXIT_BY_STATUS[status],
    durationMs,
    resultText,
    ...(reasonCode ? { reasonCode } : {}),
    startedAt,
  };
}

async function runOne(command, { cwd, model, runCommand, spawnProcess, now, signal }) {
  const startedAt = new Date(now()).toISOString();
  if (!canRunHeadless(command)) {
    const resultText = interactiveHeadlessMessage(parseInteractiveSlash(command).command).trim();
    return resultRecord(command, { status: "interactive_only", durationMs: 0, resultText, reasonCode: "headless_unsupported", startedAt });
  }
  if (signal?.aborted) return resultRecord(command, { status: "cancelled", durationMs: 0, resultText: "Claude Code exercise cancelled", reasonCode: "cancelled", startedAt });
  const started = now();
  try {
    const outcome = await runCommand({ cwd, message: command, model, spawnProcess, signal });
    return resultRecord(command, { status: "passed", durationMs: now() - started, resultText: outcome?.text ?? "", startedAt });
  } catch (error) {
    const status = error?.reasonCode === "interactive_only" || error?.reasonCode === "cancelled" ? error.reasonCode : "failed";
    return resultRecord(command, {
      status,
      durationMs: now() - started,
      resultText: error?.text || error?.message || String(error),
      reasonCode: error?.reasonCode,
      startedAt,
    });
  }
}

/**
 * Runs `commands` in order and writes one result file per run. Resolves with `{ ok, exitCode, outDir, results }`
 * and never throws for a command failure: the failure is recorded and the list stops.
 */
export async function runCommandList({
  cwd = process.cwd(),
  out,
  model,
  commands,
  runCommand = runExercise,
  spawnProcess,
  now = Date.now,
  signal,
}) {
  const projectDir = resolve(cwd);
  const outDir = out ? resolve(out) : join(projectDir, ".nmg-sdlc", "smoke-runs");
  await mkdir(outDir, { recursive: true });
  const runId = new Date(now()).toISOString().replace(/[:.]/g, "-");
  const results = [];
  let exitCode = 0;
  for (const [index, command] of commands.entries()) {
    const entry = await runOne(command, { cwd: projectDir, model, runCommand, spawnProcess, now, signal });
    const file = join(outDir, `${runId}-${String(index + 1).padStart(2, "0")}-${commandName(command)}.json`);
    await writeFile(file, `${JSON.stringify(entry, null, 2)}\n`);
    results.push({ command, status: entry.status, exitCode: entry.exitCode, file });
    if (entry.status === "failed" || entry.status === "cancelled") {
      exitCode = entry.exitCode;
      break;
    }
  }
  return { ok: exitCode === 0, exitCode, outDir, results };
}

/** CLI body: parses argv, runs the list, prints the summary JSON, and resolves with the exit status. `io` injects the runner for tests. */
export async function main(argv, io = {}) {
  let values;
  try {
    values = parseRunnerArgs(argv);
  } catch (error) {
    process.stderr.write(`${error.message}\n${usage()}`);
    return 2;
  }
  if (values.help) { process.stdout.write(usage()); return 0; }
  const controller = new AbortController();
  const cancel = () => controller.abort();
  process.once("SIGINT", cancel);
  process.once("SIGTERM", cancel);
  try {
    const summary = await runCommandList({ ...values, runCommand: io.runCommand, spawnProcess: io.spawnProcess, signal: controller.signal });
    process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
    return summary.exitCode;
  } finally {
    process.removeListener("SIGINT", cancel);
    process.removeListener("SIGTERM", cancel);
  }
}

if (isCliEntry(import.meta.url)) main(process.argv.slice(2)).then((code) => { process.exitCode = code; });
