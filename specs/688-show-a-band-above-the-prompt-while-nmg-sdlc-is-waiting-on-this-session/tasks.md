# Tasks: Show a band above the prompt while nmg-sdlc is waiting on this session

**Issue**: #688
**Date**: 2026-12-01
**Status**: Approved
**Author**: Claude Code

## Implementation Tasks

### T001: Band lines

**File(s)**: `src/host-events.mjs`, `src/host-events.d.mts`
**Type**: Modify
**Depends**: none
**Acceptance**:
- `waitingBandLines` returns the lines described in design.md (AC1, AC2, AC3, FR3, FR4).

### T002: Band state and render hook

**File(s)**: `hooks/register.ts`
**Type**: Modify
**Depends**: T001
**Acceptance**:
- The `AbovePrompt` hook draws the report and continuation rows and returns `next(e)` when nothing waits, a survey holds the band, or the row is another plugin's (AC1, AC2, AC3, FR3, FR5).
- A change of the waiting state calls `$.ui.invalidate('ui.render')`; an unchanged state does not (FR2).
- Every existing toast call and its text is unchanged (FR1).
- A report with a decision file, including an auto decision with `auto: true` (#682), is never `waiting` and draws no row (FR6).
- The status line (`refreshDeliveryStatus`, `clearDeliveryStatus`) and the run notification (`notifyOutcome`) are unchanged (FR7).

### T003: Implement the `feature.gherkin` scenarios

**File(s)**: `hooks/register.test.ts`
**Type**: Modify
**Depends**: T002
**Acceptance**:
- `@SCN001 #688` through `@SCN008 #688` are implemented and cite their tags.
- The registered implement-stage validations (the write-code workflow's `--stage implement` command) and `claude plugin test .` pass. The whole contract suite, `npm --prefix scripts test`, is not run.

### T004: Documentation

**File(s)**: `README.md`, `CHANGELOG.md`
**Type**: Modify
**Depends**: T002
**Acceptance**:
- `README.md` describes the band, its two rows, and that the toasts remain.
- `CHANGELOG.md` `[Unreleased]` has a bullet ending `(#688)`.

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #688 | 2026-12-01 | Initial feature tasks |
| #688 | 2026-12-07 | Added FR6 and FR7 acceptance and `@SCN008`; replaced the whole-suite run with the implement-stage validations |
