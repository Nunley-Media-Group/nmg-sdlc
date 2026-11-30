# Requirements: Add a headless runner that executes a list of /sdlc commands and records JSON results

**Issue**: #661
**Date**: 2026-11-29
**Status**: Approved
**Author**: Claude Code

## User Story

**As a** plugin developer running smoke checks against a project
**I want** a runner that executes a list of headless-capable `/sdlc-*` commands in order and records a JSON result per run
**So that** automated smoke runs produce structured results without opening interactive sessions

## Background

`scripts/exercise-claude.mjs` runs one command under `claude -p --plugin-dir <repo root>` in stream-json mode (`runExercise`) and prints plain text. It reports an interactive command that Claude Code refuses under `-p` as reason `interactive_only` with exit 2 (`INTERACTIVE_ONLY_EXIT`). `INTERACTIVE_COMMANDS`, `DIRECT_COMMANDS` and `parseInteractiveSlash` are in `src/host-events.mjs`. `/sdlc-execute` is listed in `INTERACTIVE_COMMANDS` but is a direct command that runs headless. There is no runner for an ordered list of commands with structured per-command results.

## Acceptance Criteria

### AC1: Commands run in order

**Given** a project directory and a list of commands such as `/sdlc-execute #N`, `/sdlc-status`, `/sdlc-verify-code`, `/sdlc-verify-full`
**When** the runner executes the list
**Then** it runs each command headless against the project through `runExercise`, one at a time, in the given order

### AC2: One JSON result file per run

**Given** a command has finished
**When** its result is recorded
**Then** one JSON file records the command, status, exit code, duration in milliseconds and result text, written by default under `<project>/.nmg-sdlc/smoke-runs/`, or under the directory given by `--out`

### AC3: Stop at the first failure

**Given** a command in the list fails (non-zero exit that is not `interactive_only`)
**When** the runner records it
**Then** its result file is written with status `failed`, no later command runs, and the runner exits non-zero

### AC4: Interactive-only commands are skipped

**Given** a listed command that is in `INTERACTIVE_COMMANDS` and cannot run headless
**When** the runner reaches it
**Then** its result is recorded with status `interactive_only` and exit code 2, it is not counted as a failure, and the runner continues with the next command

### AC5: All succeed

**Given** every listed command succeeds or is `interactive_only`
**When** the list completes
**Then** the runner exits zero

## Functional Requirements

| ID | Requirement | Priority |
|----|-------------|----------|
| FR1 | Run a list of commands headless against a project directory in order, reusing `runExercise` from `scripts/exercise-claude.mjs` | Must |
| FR2 | Write one JSON result file per run with command, status, exit code, duration and result text | Must |
| FR3 | Default the output directory to `<project>/.nmg-sdlc/smoke-runs/`, overridable with `--out` | Must |
| FR4 | Stop at the first failing command and exit non-zero | Must |
| FR5 | Record headless-incapable `INTERACTIVE_COMMANDS` entries as `interactive_only` and continue; `DIRECT_COMMANDS` entries run headless | Must |

## Out of Scope

- Changing the existing smoke validation provider
- Running interactive commands through native plan mode
- Provisioning smoke issues
- Changing the behavior of `scripts/exercise-claude.mjs` for a single command

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #661 | 2026-11-29 | Initial feature spec |
