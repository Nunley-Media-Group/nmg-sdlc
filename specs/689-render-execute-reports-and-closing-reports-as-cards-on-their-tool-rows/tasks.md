# Tasks: Render execute reports and closing reports as cards on their tool rows

**Issue**: #689
**Date**: 2026-12-01
**Status**: Approved
**Author**: Claude Code

## Implementation Tasks

### T001: Card parser

**File(s)**: `src/execute-report-cards.mjs`, `src/execute-report-cards.d.mts`, `scripts/sdlc-closing-report.mjs`
**Type**: Create
**Depends**: none
**Acceptance**:
- `parseExecuteOutput` and `isExecuteReportCommand` behave as described in design.md (FR2, FR3, FR4, FR5).
- `CLOSING_REPORT_LINE` is defined once in the new module and `sdlc-closing-report.mjs` re-exports that object (FR2).

### T002: Tool-row cards

**File(s)**: `hooks/register.ts`
**Type**: Modify
**Depends**: T001
**Acceptance**:
- A matching Bash row draws the original row followed by its report and closing cards (AC1, AC2, FR1, FR4).
- Every other row, a running call, and output that does not parse return `next(e)` unchanged (AC3).

### T003: Implement the `feature.gherkin` scenarios

**File(s)**: `hooks/register.test.ts`, `scripts/__tests__/execute-report-cards.test.mjs`
**Type**: Modify
**Depends**: T002
**Acceptance**:
- `@SCN001 #689` through `@SCN007 #689` are implemented in the files their scenarios name and cite their tags.
- `npm --prefix scripts test` and `claude plugin test .` pass.

### T004: Documentation

**File(s)**: `README.md`, `CHANGELOG.md`
**Type**: Modify
**Depends**: T002
**Acceptance**:
- `README.md` describes the report card and the closing-report card on `/sdlc-execute` tool rows.
- `CHANGELOG.md` `[Unreleased]` has a bullet ending `(#689)`.

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #689 | 2026-12-01 | Initial feature tasks |
