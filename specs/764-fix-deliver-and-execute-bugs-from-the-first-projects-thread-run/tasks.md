# Tasks: Fix deliver and execute bugs from the first Projects-thread run

**Issue**: #764
**Date**: 2026-12-08
**Status**: Approved
**Author**: Claude Code
**Related Spec**: specs/760-fix-execute-in-cloud-threads/

## Implementation Tasks

### T001: Correct the Root Causes

**File(s)**: `scripts/sdlc-deliver.mjs`, `scripts/sdlc-status.mjs`, `scripts/umbrella-publication-status.mjs`, `scripts/sdlc-execute.mjs`, `scripts/start-issue.mjs`, `scripts/sdlc-execute-supervisor.mjs`, `src/sdlc-prompt-snippets.mjs`, `workflows/execute/references/selection.md`, `workflows/verify-code/WORKFLOW.md`, `workflows/verify-code/references/report-format.md`, `commands/sdlc-verify-code.md`
**Type**: Modify
**Depends**: none
**Acceptance**:
- AC1 to AC7 hold.

### T002: Regression tests and release

**File(s)**: `scripts/__tests__/thread-deliver-fixes.test.mjs`, `scripts/__tests__/start-issue-controller.test.mjs`, `scripts/__tests__/exercise-manual-pipeline.test.mjs`, `CHANGELOG.md`, `VERSION`, `package.json`, `.claude-plugin/plugin.json`
**Type**: Create
**Depends**: T001
**Acceptance**:
- feature.gherkin scenarios pass.
