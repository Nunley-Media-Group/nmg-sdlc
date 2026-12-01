# Tasks: Show what the pre-merge gate will run before it runs

**Issue**: #680
**Date**: 2026-12-01
**Status**: Approved
**Author**: Claude Code
**Related Spec**: specs/658-explain-what-a-verification-gate-will-run-and-warn-when-no-validation-is-registered/

## Implementation Tasks

### T001: Structured selection preview

**File(s)**: `src/sdlc-selection-explanation.mjs`
**Type**: Modify
**Depends**: none
**Acceptance**:
- `validationReasons` and `selectionPreview` return the structures design.md describes (AC4, AC5).
- `explainSelection` prints the same text as before for every input.

### T002: Preview mode in the runtime and CLI

**File(s)**: `src/sdlc-verification-runtime.mjs`, `scripts/sdlc-verify-steering.mjs`
**Type**: Modify
**Depends**: T001
**Acceptance**:
- `runSteeringValidations({ previewOnly: true })` returns `{ preview, explanation }` after the gate's own carry check and selection resolution, runs no validation and writes no gate artifact (AC4, AC5, AC6).
- `--mode preview` prints `{ ok: true, preview, explanation }`; `--mode select` prints `explanation` beside `selection`; both refuse `--tier full` (AC8).

### T003: Controller preview lines and stage report

**File(s)**: `scripts/sdlc-execute.mjs`
**Type**: Modify
**Depends**: T002
**Acceptance**:
- Before each gate dispatch at the queue head the controller runs the preview once for that head and pushes the `gatePreviewLines` output (AC1, AC2, AC3, AC5).
- The gate dispatch's stage reports carry `gatePreview` (AC1).
- A failed preview pushes `#N: gate preview unavailable: <reasonCode>` and the gate is still dispatched, with no `gatePreview` on the report (AC7).

### T004: Implement the `feature.gherkin` scenarios

**File(s)**: `scripts/__tests__/test-selection-gate.test.mjs`, `scripts/__tests__/sdlc-execute-queue.test.mjs`
**Type**: Modify
**Depends**: T003
**Acceptance**:
- `@SCN004`, `@SCN005`, `@SCN006` and `@SCN008` in `scripts/__tests__/test-selection-gate.test.mjs` drive `runSteeringValidations` and the CLI `main` against a temporary project with a stubbed selection call.
- `@SCN001`, `@SCN002`, `@SCN003` and `@SCN007` in `scripts/__tests__/sdlc-execute-queue.test.mjs` drive the controller to the queue head with a fake `run` that answers the preview command, and assert the output lines and the stage report.
- `npm --prefix scripts test -- test-selection-gate sdlc-execute-queue` passes.

### T005: Documentation

**File(s)**: `workflows/execute/WORKFLOW.md`, `README.md`, `CHANGELOG.md`
**Type**: Modify
**Depends**: T003
**Acceptance**:
- `workflows/execute/WORKFLOW.md` describes the three preview lines, the unavailable line and the `gatePreview` report field, and tells the supervising session to pass the non-code and empty-gate lines on to the person.
- `README.md` documents the preview lines, `--mode preview` and the `explanation` field.
- `CHANGELOG.md` `[Unreleased]` has a bullet ending `(#680)`.

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #680 | 2026-12-01 | Initial feature tasks |
