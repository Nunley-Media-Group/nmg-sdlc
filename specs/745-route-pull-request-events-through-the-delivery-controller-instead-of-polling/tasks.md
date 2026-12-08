# Tasks: Route pull request events through the delivery controller instead of polling

**Issue**: #745
**Date**: 2026-12-08
**Status**: Approved
**Author**: Claude Code

## Implementation Tasks

### T001: Contract text

**File(s)**: `references/projects-gates.md`, `workflows/execute/WORKFLOW.md`, `agents/deliverer.md`, `references/projects-orchestration.md`, `README.md`
**Type**: Modify
**Depends**: none
**Acceptance**:
- AC1 to AC5 are stated.

### T002: Tests

**File(s)**: `scripts/__tests__/delivery-branch-ownership.test.mjs`, `CHANGELOG.md`
**Type**: Create
**Depends**: T001
**Acceptance**:
- feature.gherkin scenarios pass.
