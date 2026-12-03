# Tasks: Migrate the remaining unit tests into BDD scenarios under the coverage gate

**Issue**: #719
**Date**: 2026-12-03
**Status**: Approved
**Author**: Claude Code
**Related Spec**: specs/572-add-an-sdlc-upgrade-project-item-that-migrates-non-kept-test-layers-into-bdd-scenarios-under-a-coverage-guarantee/

## Implementation Tasks

### T001: Record the Kept Set and the Baseline

**File(s)**: `steering/test-layers.json`
**Type**: Modify
**Depends**: none
**Acceptance**:
- FR1: the approved `test-layers` item is applied with `--kept bdd` and `test-layers-candidates` records the baseline.

### T002: Migrate Batch by Batch

**File(s)**: `scripts/__tests__/`, `specs/`
**Type**: Modify
**Depends**: T001
**Acceptance**:
- FR2: every deletion is inside a batch that `test-layers-batch gate` accepted.
- FR3: refused batches and unmatched tests are unchanged.

### T003: Implement the Scenarios and Report

**File(s)**: `scripts/__tests__/repository-surfaces.test.mjs`
**Type**: Modify
**Depends**: T002
**Acceptance**:
- FR4: `test-layers-report` shows no after-coverage count below its baseline; its numbers are in the pull request.
- No shipped file changes, so `scripts/check-version-bump.mjs` reports `version_bump_not_needed` and `CHANGELOG.md` is unchanged.

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #719 | 2026-12-03 | Initial tasks |
