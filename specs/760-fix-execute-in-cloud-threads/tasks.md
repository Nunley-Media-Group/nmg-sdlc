# Tasks: Fix execute in cloud threads

**Issue**: #760
**Date**: 2026-12-08
**Status**: Approved
**Author**: Claude Code
**Related Spec**: specs/757-use-rest-for-the-execute-auth-preflight-and-draft-issue-creation-in-cloud-sessions/

## Implementation Tasks

### T001: Correct the Root Causes

**File(s)**: `scripts/sdlc-execute.mjs`, `scripts/sdlc-worktree.mjs`
**Type**: Modify
**Depends**: none
**Acceptance**:
- AC1 to AC4 hold.

### T002: Regression tests and release

**File(s)**: `scripts/__tests__/cloud-execute-fixes.test.mjs`, `CHANGELOG.md`
**Type**: Create
**Depends**: T001
**Acceptance**:
- feature.gherkin scenarios pass.
