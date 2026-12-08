# Tasks: Use REST for the execute auth preflight and draft-issue creation in cloud sessions

**Issue**: #757
**Date**: 2026-12-08
**Status**: Approved
**Author**: Claude Code
**Related Spec**: specs/743-use-only-githubs-rest-api-so-nmg-sdlc-works-in-cloud-threads/

## Implementation Tasks

### T001: Correct the Root Cause

**File(s)**: `scripts/sdlc-execute.mjs`, `workflows/draft-issue/WORKFLOW.md`, `README.md`, `steering/manifest.json`, `references/verification-scope.md`
**Type**: Modify
**Depends**: none
**Acceptance**:
- AC1 to AC3 hold.

### T002: Regression tests and release

**File(s)**: `scripts/__tests__/rest-auth-preflight.test.mjs`, `scripts/__tests__/sdlc-execute-dispatch.test.mjs`, `scripts/__tests__/sdlc-execute-supervisor.test.mjs`, `scripts/__tests__/execute-host.test.mjs`, `CHANGELOG.md`
**Type**: Modify
**Depends**: T001
**Acceptance**:
- feature.gherkin scenarios pass.
