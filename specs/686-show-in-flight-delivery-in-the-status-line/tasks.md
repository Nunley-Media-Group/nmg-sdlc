# Tasks: Show in-flight delivery in the status line

**Issue**: #686
**Date**: 2026-12-01
**Status**: Approved
**Author**: Claude Code

## Implementation Tasks

### T001: Delivery snapshot and status text

**File(s)**: `src/execute-host.mjs`, `src/execute-host.d.mts`
**Type**: Modify
**Depends**: none
**Acceptance**:
- `deliverySnapshot`, `formatElapsed` and `deliveryStatusText` behave as described in design.md (AC1, AC2, FR1).

### T002: Status line from the bridge

**File(s)**: `hooks/register.ts`
**Type**: Modify
**Depends**: T001
**Acceptance**:
- Each bridge tick with running stage workers sets `$.ui.status` to the text from `deliveryStatusText`, including the queue position read from `merge-queue.json` (AC1, AC2).
- The text is set only when it changed (FR2), and a tick with no running worker clears a line the bridge had set (FR3).
- `result.json` and an abandoned bridge clear the line (AC3).

### T003: Implement the `feature.gherkin` scenarios

**File(s)**: `hooks/register.test.ts`
**Type**: Modify
**Depends**: T002
**Acceptance**:
- The test engine records each `ui.status` call, answers the `git rev-parse --git-common-dir` `process.run`, and serves in-flight and merge-queue files through its stubbed `fs`.
- `@SCN001 #686` through `@SCN006 #686` are implemented and cite their tags.
- `npm --prefix scripts test` and `claude plugin test .` pass.

### T004: Documentation

**File(s)**: `README.md`, `CHANGELOG.md`
**Type**: Modify
**Depends**: T002
**Acceptance**:
- `README.md` describes the `/sdlc-execute` status line, its text, the elapsed format, and when it clears.
- `CHANGELOG.md` `[Unreleased]` has a bullet ending `(#686)`.

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #686 | 2026-12-01 | Initial feature tasks |
