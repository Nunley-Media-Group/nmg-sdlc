# Tasks: Don't ask for approval again after a spec is approved

**Issue**: #753
**Date**: 2026-12-08
**Status**: Approved
**Author**: Claude Code

## Implementation Tasks

### T001: Gate and orchestration rules

**File(s)**: `references/projects-gates.md`, `references/projects-orchestration.md`, `references/scheduled-tasks.md`, `README.md`, `CHANGELOG.md`
**Type**: Modify
**Depends**: none
**Acceptance**:
- AC1 to AC4 hold.

### T002: Tests

**File(s)**: `scripts/__tests__/spec-approval-go-ahead.test.mjs`
**Type**: Create
**Depends**: T001
**Acceptance**:
- feature.gherkin scenarios pass.
