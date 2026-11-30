# Design: Add a headless runner that executes a list of /sdlc commands and records JSON results

**Issue**: #661
**Date**: 2026-11-29
**Status**: Approved
**Author**: Claude Code

## Overview

A new Node ESM script, `scripts/run-sdlc-commands.mjs`, loops over a command list and calls `runExercise` from `scripts/exercise-claude.mjs` once per command, so there is no second `claude -p` launcher. Each outcome is written to its own JSON file. The loop stops at the first failure.

## Architecture

1. `parseRunnerArgs(argv)` reads `--cwd <project>` (default `process.cwd()`), `--out <dir>`, `--model <model>`, `--help`/`-h`, then `--`. Every argv element after `--` is one command (for example `"/sdlc-execute #12"`). A missing `--` list, an empty or non-`/`-prefixed command, a flag without a value, or an unknown flag is a usage error (exit 2, usage on stderr).
2. `canRunHeadless(command)`: `parseInteractiveSlash(command)` (from `src/host-events.mjs`) is null → true; the parsed command is in `DIRECT_COMMANDS` → true; otherwise false.
3. `runCommandList({ cwd, out, model, commands, runCommand = runExercise, spawnProcess, now = Date.now, signal })`:
   - resolves `cwd`; `outDir` = `resolve(out)` when given, else `join(cwd, ".nmg-sdlc", "smoke-runs")`; creates it with `mkdir -p` semantics;
   - takes `runId` from the start time as an ISO string with `:` and `.` replaced by `-`;
   - for each command in order: when `canRunHeadless` is false, records `interactive_only` without launching; otherwise awaits `runCommand({ cwd, message: command, model, spawnProcess, signal })` and times it with `now`;
   - writes the record, then stops after a `failed` or `cancelled` record.
4. `main(argv)` wires SIGINT/SIGTERM to an `AbortController`, prints the summary JSON to stdout, and returns the exit code. The CLI entry uses `isCliEntry` from `scripts/plugin-controller-path.mjs`, as `exercise-claude.mjs` does.

## API / Interface Changes

| Interface | Input | Output / Error | Behavior |
|-----------|-------|----------------|----------|
| `node scripts/run-sdlc-commands.mjs --cwd <project> [--out <dir>] [--model <model>] -- "<cmd>" ["<cmd>" ...]` | command list | exit 0 when every record is `passed` or `interactive_only`; 1 at the first `failed`; 130 when cancelled; 2 on usage error | Runs the list in order; stdout is the summary JSON |
| `runCommandList(options)` (export) | as above | `{ ok, exitCode, outDir, results: [{ command, status, exitCode, file }] }` | Never throws for a command failure; records it |
| `canRunHeadless(command)` (export) | command string | boolean | Classification in Architecture step 2 |
| `parseRunnerArgs(argv)`, `usage()` (exports) | argv | values object / usage text | Throws `Error` on usage errors |

## Data / Storage Changes

One file per run at `<outDir>/<runId>-<NN>-<name>.json`, where `NN` is the 1-based position zero-padded to two digits and `name` is the command's first token without its leading `/`, with characters outside `[A-Za-z0-9._-]` replaced by `-`. Content (2-space JSON, trailing newline):

| Field | Value |
|-------|-------|
| `command` | the command exactly as listed |
| `status` | `passed`, `failed`, `interactive_only` or `cancelled` |
| `exitCode` | 0 for `passed`; `INTERACTIVE_ONLY_EXIT` (2) for `interactive_only`; 1 for `failed`; 130 for `cancelled` |
| `durationMs` | elapsed milliseconds from `now()` before and after the run (0 when not launched) |
| `resultText` | `runExercise` text on success; the error's `text` when present, else its `message`, otherwise; the headless refusal `interactiveHeadlessMessage(<command>)` trimmed for a skipped command |
| `reasonCode` | the error's `reasonCode` for `failed`, `cancelled` and runtime `interactive_only`; `headless_unsupported` for a command skipped before launch; absent for `passed` |
| `startedAt` | ISO time the command started |

An error from `runCommand` whose `reasonCode` is `interactive_only` is recorded as `interactive_only` and the list continues; `cancelled` is recorded as `cancelled` and stops with exit 130; any other error is `failed`. The default output directory sits inside the git-ignored `.nmg-sdlc/`.

## Alternatives Considered

| Option | Decision | Reason |
|--------|----------|--------|
| Extend `exercise-claude.mjs` with a list mode | Rejected | Keeps the single-command CLI and its tests unchanged; the runner imports `runExercise` instead |
| Launch every interactive command and detect the refusal | Rejected | Spends a Claude Code launch to learn what `parseInteractiveSlash` and `DIRECT_COMMANDS` already say; the runtime refusal is still handled |
| One directory per run | Rejected | A flat `<runId>-<NN>-<name>.json` name already keeps runs apart and sorts in order |

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #661 | 2026-11-29 | Initial feature design |
