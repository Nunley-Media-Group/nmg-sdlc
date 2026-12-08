# Tasks: Keep the coverage command's output when the gate fails with coverage_failed

**Issue**: #759
**Date**: 2026-12-08
**Status**: Approved
**Author**: Claude Code
**Related Spec**: specs/584-scope-the-pre-merge-gate-s-tests-and-smoke-to-the-change-with-a-claude-selection-checked-by-coverage-and-a-surface-map/

## Implementation Tasks

### T001: Log failed coverage commands and name the log

**File(s)**: `src/sdlc-verification-runtime.mjs`
**Type**: Modify
**Depends**: none
**Acceptance**:
- AC1 to AC4 hold as the design describes.

### T002: Regression scenarios and changelog

**File(s)**: `scripts/__tests__/test-selection-gate.test.mjs`, `CHANGELOG.md`
**Type**: Modify
**Depends**: T001
**Acceptance**:
- The feature.gherkin scenarios pass, and the existing `coverage_failed` summary assertion matches the new summary.
- `CHANGELOG.md` `[Unreleased]` has a bullet that ends with `(#759)`.

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #759 | 2026-12-08 | Initial tasks |
