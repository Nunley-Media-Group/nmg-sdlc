# Tasks: Rerun only the checks a small fix can affect after a passed gate

**Issue**: #778
**Date**: 2026-12-09
**Status**: Approved
**Author**: Claude Code
**Related Spec**: specs/650-make-delivery-fast-validate-in-implement-carry-passed-results-forward-and-show-where-the-time-went/

## Implementation Tasks

### T001: Carry each validation by its own declared dependencies

**File(s)**: `src/sdlc-verification-runtime.mjs`
**Type**: Modify
**Depends**: none
**Acceptance**:
- AC1 and AC2 hold as the design describes: a changed fallback path stops only the carry of a validation that depends on it.

### T002: Record per-test coverage and plan which selected tests run again

**File(s)**: `src/sdlc-test-reuse.mjs`, `src/sdlc-verification-runtime.mjs`
**Type**: Create, Modify
**Depends**: T001
**Acceptance**:
- The reuse record is written only after a passing, checked, unrejected gate on a clean tree and removed otherwise (AC6).
- The plan reruns exactly the tests the design's reasons name and reuses the rest; an unknown changed path reruns every selected test (AC3, AC4).
- `--fresh true` and the full tier reuse nothing (FR3).

### T003: Run only the planned tests and merge the reused coverage

**File(s)**: `src/sdlc-verification-runtime.mjs`
**Type**: Modify
**Depends**: T002
**Acceptance**:
- Opted-in validations and the coverage command get only the planned tests; an empty plan runs neither and records the earlier passed result (AC3).
- Reused coverage never covers a file changed since the earlier head, and every changed executable line must still be hit (AC5).

### T004: Show the reuse in the preview, the explanation and the artifact

**File(s)**: `src/sdlc-selection-explanation.mjs`, `src/sdlc-verification-runtime.mjs`
**Type**: Modify
**Depends**: T003
**Acceptance**:
- AC7 holds as the design describes.

### T005: Document the reuse rules

**File(s)**: `README.md`, `references/steering-schema.md`, `workflows/verify-code/WORKFLOW.md`, `CHANGELOG.md`
**Type**: Modify
**Depends**: T004
**Acceptance**:
- The docs state the per-validation carry, the per-test reuse and its doubt rules, and that a project benefits by declaring `changed_paths` conditions or surface sources and a per-test coverage command (FR4).
- `CHANGELOG.md` `[Unreleased]` has a bullet that ends with `(#778)`.

### T006: Implement the `feature.gherkin` scenarios

**File(s)**: `scripts/__tests__/gate-test-reuse.test.mjs`
**Type**: Create
**Depends**: T001, T002, T003, T004
**Acceptance**:
- Each scenario of `feature.gherkin` is implemented once, citing its `@SCN` tag, and passes.

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #778 | 2026-12-09 | Initial tasks |
