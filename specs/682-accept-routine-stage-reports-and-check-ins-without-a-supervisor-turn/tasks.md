# Tasks: Accept routine stage reports and check-ins without a supervisor turn

**Issue**: #682
**Date**: 2026-12-01
**Status**: Approved
**Author**: Claude Code

## Implementation Tasks

### T001: Routine classifier

**File(s)**: `scripts/sdlc-execute-routine.mjs`
**Type**: Create
**Depends**: none
**Acceptance**:
- `routineDecision` and `routineLine` behave as design.md describes; any missing or malformed field yields `null` (AC1, AC2, AC3, FR1).

### T002: Report inputs and controller output

**File(s)**: `scripts/sdlc-execute.mjs`
**Type**: Modify
**Depends**: T001
**Acceptance**:
- Check-in reports carry `activityChanged` and `overBudget`; verify stage reports carry `verification.nonPassing` with other-tier skips excluded (AC2, AC4, FR4).
- A decision's `line` is added to the controller output (AC1, AC2).

### T003: Auto decisions in the file supervisor and session output

**File(s)**: `scripts/sdlc-execute-supervisor.mjs`
**Type**: Modify
**Depends**: T001
**Acceptance**:
- A routine report's decision (with `auto: true`) and auto line are written before the report, and no poll follows (AC1, AC2).
- A non-routine report keeps the write-and-poll path (AC3).
- `wait`, `decide` and the initial `supervise` output begin with each undelivered auto line once (AC5, FR2).

### T004: Document auto-decided reports

**File(s)**: `workflows/execute/WORKFLOW.md`, `README.md`
**Type**: Modify
**Depends**: T003
**Acceptance**:
- Both describe which reports are auto-decided, the auto lines, and that every other report still needs `decide` (FR3).
- Edits to `workflows/execute/WORKFLOW.md` first invoke the `skill-creator` skill with the `Skill` tool.

### T005: Implement the `feature.gherkin` scenarios

**File(s)**: `scripts/__tests__/sdlc-execute-routine.test.mjs`, `scripts/__tests__/sdlc-execute-supervisor.test.mjs`, `scripts/__tests__/sdlc-execute-supervision.test.mjs`
**Type**: Create, Modify
**Depends**: T001, T002, T003, T004
**Acceptance**:
- Each `@SCN` scenario is implemented by one test that cites its tag, in the file the Gherkin `# File:` header names.
- `npm --prefix scripts test` passes.

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #682 | 2026-12-01 | Initial task breakdown |
