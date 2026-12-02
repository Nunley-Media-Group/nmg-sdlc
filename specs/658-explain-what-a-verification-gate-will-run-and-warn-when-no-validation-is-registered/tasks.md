# Tasks: Explain what a verification gate will run and warn when no validation is registered

**Issue**: #658
**Date**: 2026-11-29
**Status**: Approved
**Author**: Claude Code

## Implementation Tasks

### T001: Explanation module

**File(s)**: `src/sdlc-selection-explanation.mjs`
**Type**: Create
**Depends**: none
**Acceptance**:
- Exports `nonCodeKind`, `fallbackForcers` and `explainSelection`, which behave as design.md specifies (FR1, FR2, FR3).
- Reuses `fallbackPathsOf` from `src/sdlc-test-selection.mjs` and `matches` from `src/sdlc-glob.mjs`, and makes no selection call.

### T002: Gate integration and warning

**File(s)**: `src/sdlc-verification-runtime.mjs`, `scripts/sdlc-verify-steering.mjs`
**Type**: Modify
**Depends**: T001
**Acceptance**:
- `runSteeringValidations` calls `onExplain` once, before any validation executes, on the carried, selection-only and full gate paths. A throwing callback never changes the result (FR1).
- A manifest with zero validations writes `warnings: [{ reasonCode: "no_validation_registered", ... }]` into the artifact. The ceiling is unchanged, and the CLI prints the warning on stderr and in its gate-mode stdout JSON (FR4).
- `--mode select` stdout keeps `ok` and `selection` unchanged, and the explanation is written to stderr (FR5). Since #680 stdout also carries it as `explanation`.

### T003: Documentation

**File(s)**: `README.md`, `CHANGELOG.md`
**Type**: Modify
**Depends**: T002
**Acceptance**:
- `README.md`, next to the `--mode select` paragraph, describes the stderr explanation, the fallback-glob and non-code flag, and the `no_validation_registered` warning.
- `CHANGELOG.md` `[Unreleased]` gains a bullet ending `(#658)`.

### T004: Implement the `feature.gherkin` scenarios

**File(s)**: `scripts/__tests__/test-selection-gate.test.mjs`
**Type**: Modify
**Depends**: T002
**Acceptance**:
- `@SCN001` (AC1): a gate run with a stubbed selection and a recording provider gets one `onExplain` call before the first provider request. The text names every validation and each selected test with a reason, and `--mode select` produces it too.
- `@SCN002` (AC2): a change to a fallback path yields `every test runs` and the path with its glob.
- `@SCN003` (AC3): each example class (documentation, steering text, workflow file, ignore file, `VERSION`) gets its `nonCodeKind`, and a code path gets `null`. An explanation forced only by such paths carries the non-code flag; one forced by a code path does not.
- `@SCN004` (AC4): a zero-validation manifest yields an artifact `warnings` entry `no_validation_registered`, `ceiling: null`, and the CLI's stderr `warning:` line.
- `@SCN005` (AC5): the `--mode select` CLI's stdout parses as JSON with exactly the keys `ok` and `selection`, and its stderr holds the explanation.
- Each describe or test name cites its `@SCN` tag. `npm --prefix scripts test -- __tests__/test-selection-gate.test.mjs` passes.

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #658 | 2026-11-29 | Initial feature tasks |
| #680 | 2026-12-01 | `--mode select` stdout gains `explanation` (#680 AC8, FR3) |
