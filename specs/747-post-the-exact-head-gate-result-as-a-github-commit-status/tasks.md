# Tasks: Post the exact-head gate result as a GitHub commit status

**Issue**: #747
**Date**: 2026-12-08
**Status**: Approved
**Author**: Claude Code

## Implementation Tasks

### T001: Status writer and controller wiring

**File(s)**: `scripts/sdlc-remote-coordination.mjs`, `scripts/sdlc-execute.mjs`
**Type**: Modify
**Depends**: none
**Acceptance**:
- AC1, AC2 and AC4 hold.

### T002: Docs and tests

**File(s)**: `README.md`, `scripts/__tests__/gate-status.test.mjs`, `CHANGELOG.md`
**Type**: Modify
**Depends**: T001
**Acceptance**:
- AC3 holds; feature.gherkin scenarios pass.
