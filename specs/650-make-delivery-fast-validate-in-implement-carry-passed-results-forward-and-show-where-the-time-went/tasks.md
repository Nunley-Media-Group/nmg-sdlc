# Tasks: Make delivery fast: validate in implement, carry passed results forward, and show where the time went

**Issue**: #650
**Date**: 2026-11-29
**Status**: Approved
**Author**: Claude Code

## Implementation Tasks

### T001: Carry-forward and durations in the verification runtime

**File(s)**: `src/sdlc-verification-runtime.mjs`, `src/sdlc-test-selection.mjs`
**Type**: Modify
**Depends**: none
**Acceptance**:
- FR1, FR2, FR3 as designed. `versionOnlyBetween` is exported from `src/sdlc-test-selection.mjs`.

### T002: Runtime tests

**File(s)**: `scripts/__tests__/test-selection-gate.test.mjs`, `scripts/__tests__/validation-tiers.test.mjs`
**Type**: Modify
**Depends**: T001
**Acceptance**:
- `@SCN001`, `@SCN004`, `@SCN005`: the whole gate is carried over the version step and documentation, the registered-result checks accept it, and durations are recorded.
- `@SCN002`: a validation whose declared paths did not change is carried and the others run.
- `@SCN003`: nothing is carried for a changed fallback path, a dirty tree, a fresh run, a non-ancestor head or a gate that did not pass; an opted-in validation is carried only when the earlier run ran every test now selected inside its paths.
- The #643 "head moved" case moves the head with a fallback path, since a documentation commit is now carried.
- `scripts/__tests__/validation-tiers.test.mjs` expects `durationMs` among a result's keys.

### T003: Controller: minor-only review and stage times

**File(s)**: `scripts/sdlc-execute.mjs`, `scripts/__tests__/execute-fast-delivery.test.mjs`
**Type**: Modify, Create
**Depends**: none
**Acceptance**:
- FR5, FR6. `minorFindingsRepaired` and `stageTimingLine` are exported. `@SCN007` and `@SCN008` pass.

### T004: Workflow text and worker header

**File(s)**: `workflows/write-code/WORKFLOW.md`, `workflows/verify-code/WORKFLOW.md`, `workflows/execute/WORKFLOW.md`, `src/sdlc-prompt-snippets.mjs`, `scripts/__tests__/sdlc-prompt-snippets.test.mjs`, `scripts/__tests__/execute-fast-delivery.test.mjs`, `commands/sdlc-verify-code.md`
**Type**: Modify
**Depends**: T001, T003
**Acceptance**:
- FR4. `@SCN006` asserts the text. The rendered worker header expected by `scripts/__tests__/sdlc-prompt-snippets.test.mjs` includes the exemption. `commands/sdlc-verify-code.md` is regenerated from the verify workflow.

### T005: Documentation and version

**File(s)**: `README.md`, `CHANGELOG.md`, `VERSION`, `package.json`, `.claude-plugin/plugin.json`
**Type**: Modify
**Depends**: T001–T004
**Acceptance**:
- README describes validate-once, the carry rule, durations and the timing line. Version is 4.28.0 in all three files, with a CHANGELOG entry.

### T006: Spec

**File(s)**: `specs/650-make-delivery-fast-validate-in-implement-carry-passed-results-forward-and-show-where-the-time-went/requirements.md`, `specs/650-make-delivery-fast-validate-in-implement-carry-passed-results-forward-and-show-where-the-time-went/design.md`, `specs/650-make-delivery-fast-validate-in-implement-carry-passed-results-forward-and-show-where-the-time-went/tasks.md`, `specs/650-make-delivery-fast-validate-in-implement-carry-passed-results-forward-and-show-where-the-time-went/feature.gherkin`
**Type**: Create
**Depends**: none
**Acceptance**:
- The four spec files declare `**Issue**: #650`.
