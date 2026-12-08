# Tasks: Share the merge lock and in-flight registry across clones through GitHub

**Issue**: #740
**Date**: 2026-12-08
**Status**: Approved
**Author**: Claude Code

## Implementation Tasks

### T001: GitHub-shared coordination module

**File(s)**: `scripts/sdlc-remote-coordination.mjs`
**Type**: Create
**Depends**: none
**Acceptance**:
- `sharedStateMode`, `acquireMergeLock`, `releaseMergeLock`, `markInFlight`, `clearRemoteInFlight` and `remoteInFlightOverlaps` behave as design.md describes (AC2, AC3, FR1, FR6).

### T002: Execute integration

**File(s)**: `scripts/sdlc-execute.mjs`, `scripts/jest-global-setup.mjs`
**Type**: Modify
**Depends**: T001
**Acceptance**:
- In `github` mode the queue head waits for the lock, `leaveQueue` releases it, the start overlap check reads GitHub, and delivery or a stop clears the label (AC1, AC4, AC5, FR2).
- An unavailable lock prints one warning and the run continues on local state (AC6).

### T003: Document

**File(s)**: `README.md`, `workflows/execute/WORKFLOW.md`, `CHANGELOG.md`
**Type**: Modify
**Depends**: T002
**Acceptance**:
- FR5: Parallel delivery documents the GitHub-shared mode and its output lines; `CHANGELOG.md` gains an `[Unreleased]` bullet ending `(#740)`.

### T004: Implement the `feature.gherkin` scenarios

**File(s)**: `scripts/__tests__/remote-coordination.test.mjs`
**Type**: Create
**Depends**: T001, T002
**Acceptance**:
- Each `describe` cites its scenario tag, `@SCN001` to `@SCN007`, and the file passes.

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #740 | 2026-12-08 | Initial tasks |
