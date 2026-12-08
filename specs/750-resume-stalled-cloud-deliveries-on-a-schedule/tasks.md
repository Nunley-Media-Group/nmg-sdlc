# Tasks: Resume stalled cloud deliveries on a schedule

**Issue**: #750
**Date**: 2026-12-08
**Status**: Approved
**Author**: Claude Code

## Implementation Tasks

### T001: Sweep script

**File(s)**: `scripts/sdlc-stalled.mjs`, `scripts/sdlc-remote-coordination.mjs`
**Type**: Create
**Depends**: none
**Acceptance**:
- AC1 to AC3 hold.

### T002: Docs and tests

**File(s)**: `README.md`, `references/scheduled-tasks.md`, `scripts/__tests__/stalled-sweep.test.mjs`, `CHANGELOG.md`
**Type**: Modify
**Depends**: T001
**Acceptance**:
- feature.gherkin scenarios pass.
