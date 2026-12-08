# Tasks: Add a delivery board pane for in-flight issues

**Issue**: #687
**Date**: 2026-12-01
**Status**: Approved
**Author**: Claude Code

## Implementation Tasks

### T001: Snapshot fields and board lines

**File(s)**: `src/execute-host.mjs`, `src/execute-host.d.mts`
**Type**: Modify
**Depends**: none
**Acceptance**:
- `deliverySnapshot` entries carry `updatedAt` and `controllerAlive` as in design.md, existing fields unchanged (FR1).
- `boardLines` returns the FR4 rows and `No in-flight delivery.` when empty (AC1, AC2, AC3, FR4).

### T002: Board script

**File(s)**: `scripts/sdlc-board.mjs`
**Type**: Create
**Depends**: T001
**Acceptance**:
- `node scripts/sdlc-board.mjs --json` prints the board built from `collectParallelState` through `deliverySnapshot`, with heavy-slot holders attached by the design.md rule (AC1, FR1).

### T003: `/sdlc-board` command and pane

**File(s)**: `hooks/register.ts`
**Type**: Modify
**Depends**: T002
**Acceptance**:
- `/sdlc-board` opens the `sdlc-board` pane drawing the board lines and redraws every 3 seconds while open (AC1, FR5).
- An unplaced pane is closed and the lines are returned as the command's text (AC2).
- Closing the pane cancels the refresh; a second `/sdlc-board` starts no second timer (FR5).
- `/sdlc-board` submits no prompt, and `prompt.submit` leaves `sdlcTurn` unassigned for it as in design.md, so it causes no next-command suggestion and a running nmg-sdlc turn still suggests at its end (FR6).

### T004: Implement the `feature.gherkin` scenarios

**File(s)**: `hooks/register.test.ts`, `scripts/__tests__/sdlc-board.test.mjs`
**Type**: Modify
**Depends**: T003, T005
**Acceptance**:
- `@SCN001 #687` through `@SCN009 #687` are implemented in the files their scenarios name and cite their tags; any #686 `deliverySnapshot` test whose exact-shape assertion the new fields break is updated.
- The registered implement-stage validations (the write-code workflow's `--stage implement` command) pass, and `claude plugin test .` passes. The whole contract suite, `npm --prefix scripts test`, is not run; a test the selection misses is added to a narrow run.

### T005: Documentation and steering

**File(s)**: `README.md`, `steering/snippets/project-product.md`, `CHANGELOG.md`
**Type**: Modify
**Depends**: T003
**Acceptance**:
- README's commands reference lists `/sdlc-board` with its pane and text fallback (FR3).
- The product Won't Have line reads "A standalone or web workflow dashboard" (FR2).
- `CHANGELOG.md` `[Unreleased]` has a bullet ending `(#687)`.

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #687 | 2026-12-01 | Initial feature tasks |
| #687 | 2026-12-07 | T003 and T004 cover FR6 (`@SCN008`, `@SCN009`); T004 requires the implement-stage validations instead of the whole suite |
