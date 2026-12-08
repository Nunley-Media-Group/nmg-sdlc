# Tasks: Fix reconcile, recovery and thread-refusal bugs from the #755 resume run

**Issue**: #767
**Date**: 2026-12-08
**Status**: Approved
**Author**: Claude Code
**Related Spec**: specs/764-fix-deliver-and-execute-bugs-from-the-first-projects-thread-run/

## Implementation Tasks

### T001: Correct the Root Causes

**File(s)**: `scripts/version-conflicts.mjs`, `scripts/sdlc-deliver.mjs`, `scripts/start-issue.mjs`, `scripts/sdlc-execute.mjs`, `scripts/sdlc-safe-recoveries.mjs`, `scripts/sdlc-remote-coordination.mjs`, `src/sdlc-verification-runtime.mjs`
**Type**: Modify
**Depends**: none
**Acceptance**:
- AC1 to AC6 hold.

### T002: Regression tests and release

**File(s)**: `scripts/__tests__/thread-reconcile-fixes.test.mjs`, `scripts/__tests__/start-issue-controller.test.mjs`, `scripts/__tests__/sdlc-execute-dispatch.test.mjs`, `scripts/__tests__/gate-status.test.mjs`, `CHANGELOG.md`, `VERSION`, `package.json`, `.claude-plugin/plugin.json`
**Type**: Create
**Depends**: T001
**Acceptance**:
- feature.gherkin scenarios pass.

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #767 | 2026-12-08 | Initial tasks |
