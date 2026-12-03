# Tasks: test-layers-candidates fails here: the coverage command gets no test ids and no whole-suite signal

**Issue**: #712
**Date**: 2026-12-02
**Status**: Approved
**Author**: Claude Code
**Related Spec**: specs/572-add-an-sdlc-upgrade-project-item-that-migrates-non-kept-test-layers-into-bdd-scenarios-under-a-coverage-guarantee/

## Implementation Tasks

### T001: Correct the Root Cause

**File(s)**: `src/test-coverage.mjs`, `scripts/upgrade-test-layers.mjs`, `scripts/jest-per-test-coverage.mjs`, `src/sdlc-verification-runtime.mjs`
**Type**: Modify
**Depends**: none
**Acceptance**:
- FR1: `collectCoverage` runs the coverage command with `NMG_SDLC_COVERAGE_ALL=1` and exactly the configured `coverage.args`.
- FR2/FR3: `requestedTestFiles` returns every Jest test file under `scripts/` for no ids with the signal, the usage error for no ids without it, and only the named files when ids are given.
- FR4: `coverageCheck` removes `NMG_SDLC_COVERAGE_ALL` from the environment it passes to the coverage command.

### T002: Implement the Regression Scenarios

**File(s)**: `scripts/__tests__/coverage-all-signal.test.mjs`
**Type**: Create
**Depends**: T001
**Acceptance**:
- Each `describe` cites its scenario tag, `@SCN001` to `@SCN005`.
- `cd scripts && npx jest --runInBand __tests__/coverage-all-signal.test.mjs` passes.

### T003: Document and Release

**File(s)**: `references/verification-scope.md`, `references/steering-schema.md`, `workflows/upgrade-project/references/test-layer-migration.md`, `README.md`, `CHANGELOG.md`, `VERSION`, `package.json`, `.claude-plugin/plugin.json`
**Type**: Modify
**Depends**: T001
**Acceptance**:
- FR5: each document names `NMG_SDLC_COVERAGE_ALL=1`, who sets it and what the command must then report.
- `CHANGELOG.md` gains a `### Fixed` bullet ending `(#712)`; the three version files read `4.40.1`.

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #712 | 2026-12-02 | Initial defect tasks |
