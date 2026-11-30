# Tasks: Report acceptance evidence, skipped validations, and open related issues after each delivery

**Issue**: #659
**Date**: 2026-11-29
**Status**: Approved
**Author**: Claude Code
**Related Spec**: specs/650-make-delivery-fast-validate-in-implement-carry-passed-results-forward-and-show-where-the-time-went/

## Implementation Tasks

### T001: Closing report module

**File(s)**: `scripts/sdlc-closing-report.mjs`
**Type**: Create
**Depends**: none
**Acceptance**:
- `closingReport({ cwd, issue, run })` returns the AC, validations-not-run and open-related-issues lines and the unreadable-part lines described in design.md, and never throws (AC1, AC2, AC3, AC5).
- `CLOSING_REPORT_LINE` matches every line form it emits.

### T002: Controller and result lines

**File(s)**: `scripts/sdlc-execute.mjs`, `scripts/sdlc-execute-supervisor.mjs`
**Type**: Modify
**Depends**: T001
**Acceptance**:
- Both `MERGED and CLOSED` branches push the closing report right after that line, before any worktree or branch cleanup (AC1, AC5).
- `resultLines` keeps the `MERGED and CLOSED`, closing report and timing lines on success and drops other progress lines (AC4).

### T003: Implement the `feature.gherkin` scenarios

**File(s)**: `scripts/__tests__/sdlc-closing-report.test.mjs`, `scripts/__tests__/sdlc-execute-supervisor.test.mjs`
**Type**: Create; Modify
**Depends**: T002
**Acceptance**:
- `@SCN001` (AC1), `@SCN002` (AC2), `@SCN003` (AC3) and `@SCN005` (AC5) in `scripts/__tests__/sdlc-closing-report.test.mjs` drive `closingReport` against a temporary checkout with fixture spec files, review record, verification report and gate artifact, and a fake `run` for `gh`.
- `@SCN004` (AC4) in `scripts/__tests__/sdlc-execute-supervisor.test.mjs` asserts `resultLines` keeps the MERGED, report and timing lines; the existing expectation that only the `MERGED and CLOSED` line is kept is updated.
- `npm --prefix scripts test -- sdlc-closing-report sdlc-execute-supervisor` passes.

### T004: Documentation

**File(s)**: `README.md`, `CHANGELOG.md`
**Type**: Modify
**Depends**: T002
**Acceptance**:
- `README.md` describes the closing report lines after `#N: MERGED and CLOSED` and that the headless result keeps them with the timing line.
- `CHANGELOG.md` `[Unreleased]` has a bullet ending `(#659)`.

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #659 | 2026-11-29 | Initial feature tasks |
| #659 | 2026-11-29 | Spec revised before delivery |
