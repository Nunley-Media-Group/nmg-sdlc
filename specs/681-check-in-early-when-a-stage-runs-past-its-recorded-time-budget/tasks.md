# Tasks: Check in early when a stage runs past its recorded time budget

**Issue**: #681
**Date**: 2026-12-01
**Status**: Approved
**Author**: Claude Code

## Implementation Tasks

### T001: Stage-duration history and budget

**File(s)**: `scripts/sdlc-shared-state.mjs`
**Type**: Modify
**Depends**: none
**Acceptance**:
- `recordStageDurations`, `readStageDurations` and `stageBudget` behave as design.md describes (AC1, AC3, AC7).
- Recording runs under `withLock` and writes atomically (FR4).

### T002: Record durations and emit `over_budget`

**File(s)**: `scripts/sdlc-execute.mjs`
**Type**: Modify
**Depends**: T001
**Acceptance**:
- When an issue's run ends, its handed-back stage runs of at least 1 second are recorded, and a recording failure changes neither status nor output (AC1, AC2, AC7).
- A supervised stage whose label has a budget gets one `over_budget` check-in with the `budget` object once the threshold is reached; a coinciding `long_running` report carries it instead (AC4, AC6).
- A label with fewer than 3 durations gets no budget (AC5).

### T003: Budget in status JSON

**File(s)**: `scripts/sdlc-status.mjs`
**Type**: Modify
**Depends**: T001
**Acceptance**:
- Each `parallel.repository.inFlight` entry of `sdlc-status --json` has `budget` as AC8 states; the text output is unchanged.

### T004: Implement the `feature.gherkin` scenarios

**File(s)**: `scripts/__tests__/sdlc-shared-state.test.mjs`, `scripts/__tests__/sdlc-execute-supervision.test.mjs`, `scripts/__tests__/sdlc-status.test.mjs`
**Type**: Modify
**Depends**: T002, T003
**Acceptance**:
- `@SCN001`, `@SCN003` and `@SCN007` in `scripts/__tests__/sdlc-shared-state.test.mjs` use a temporary git repository.
- `@SCN002`, `@SCN004`, `@SCN005` and `@SCN006` in `scripts/__tests__/sdlc-execute-supervision.test.mjs` drive the controller with an injected clock and supervisor.
- `@SCN008` in `scripts/__tests__/sdlc-status.test.mjs`.
- `npm --prefix scripts test -- sdlc-shared-state sdlc-execute-supervision sdlc-status` passes.

### T005: Documentation

**File(s)**: `workflows/execute/WORKFLOW.md`, `README.md`, `CHANGELOG.md`
**Type**: Modify
**Depends**: T002
**Acceptance**:
- `workflows/execute/WORKFLOW.md` describes the `over_budget` check-in, its `budget` object, that it is never delayed, and how to answer it (measure progress before `continue`).
- `README.md` documents the stage-duration history, the budget rule and the status `budget` field.
- `CHANGELOG.md` `[Unreleased]` has a bullet ending `(#681)`.

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #681 | 2026-12-01 | Initial feature tasks |
