# Tasks: Add a headless runner that executes a list of /sdlc commands and records JSON results

**Issue**: #661
**Date**: 2026-11-29
**Status**: Approved
**Author**: Claude Code

## Implementation Tasks

### T001: Command-list runner

**File(s)**: `scripts/run-sdlc-commands.mjs`
**Type**: Create
**Depends**: none
**Acceptance**:
- FR1–FR5 as designed: `parseRunnerArgs`, `usage`, `canRunHeadless` and `runCommandList` are exported; `runCommandList` calls `runExercise` from `scripts/exercise-claude.mjs` and accepts injected `runCommand`, `spawnProcess` and `now`.
- The CLI prints the summary JSON and exits 0, 1, 130 or 2 as designed.

### T002: Implement the `feature.gherkin` scenarios

**File(s)**: `scripts/__tests__/run-sdlc-commands.test.mjs`
**Type**: Create
**Depends**: T001
**Acceptance**:
- One `describe` per scenario, named by its tag, drives `runCommandList` with a stubbed `claude` child (`spawnProcess`, as in `scripts/__tests__/exercise-claude.test.mjs`) or an injected `runCommand`, in a temporary project directory.
- `@SCN001` (AC1): the stub sees the commands in list order, each with `cwd` set to the project.
- `@SCN002` (AC2): one file per run with `command`, `status`, `exitCode`, `durationMs`, `resultText`; default directory `<project>/.nmg-sdlc/smoke-runs/`, and the `--out` directory when given.
- `@SCN003` (AC3): a failing second command is recorded `failed`, the third never launches, exit code non-zero.
- `@SCN004` (AC4): `/sdlc-draft-issue` is recorded `interactive_only` with exit code 2 without launching, a runtime `interactive_only` refusal is recorded the same way, `/sdlc-execute #1` is launched, and the next command still runs.
- `@SCN005` (AC5): a list of passing and `interactive_only` commands exits 0.
- `npm --prefix scripts test -- run-sdlc-commands` passes.

### T003: Changelog

**File(s)**: `CHANGELOG.md`
**Type**: Modify
**Depends**: T001
**Acceptance**:
- `## [Unreleased]` has a `### Added` bullet describing `scripts/run-sdlc-commands.mjs` that ends with `(#661)`.

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #661 | 2026-11-29 | Initial feature tasks |
