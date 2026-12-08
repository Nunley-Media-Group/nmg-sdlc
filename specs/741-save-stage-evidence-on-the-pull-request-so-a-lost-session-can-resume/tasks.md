# Tasks: Save stage evidence on the pull request so a lost session can resume

**Issue**: #741
**Date**: 2026-12-08
**Status**: Approved
**Author**: Claude Code

## Implementation Tasks

### T001: Evidence on the issue

**File(s)**: `scripts/sdlc-remote-coordination.mjs`
**Type**: Modify
**Depends**: none
**Acceptance**:
- AC1, AC3, FR1 and FR2 hold for the helpers.

### T002: Save and restore in the controller

**File(s)**: `scripts/sdlc-execute.mjs`
**Type**: Modify
**Depends**: T001
**Acceptance**:
- AC2 and AC4 hold.

### T003: Docs and tests

**File(s)**: `README.md`, `scripts/__tests__/stage-evidence.test.mjs`, `CHANGELOG.md`
**Type**: Modify
**Depends**: T002
**Acceptance**:
- feature.gherkin scenarios pass.
