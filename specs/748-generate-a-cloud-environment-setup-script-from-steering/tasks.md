# Tasks: Generate a cloud environment setup script from steering

**Issue**: #748
**Date**: 2026-12-08
**Status**: Approved
**Author**: Claude Code

## Implementation Tasks

### T001: Steering key and script

**File(s)**: `src/sdlc-steering-runtime.mjs`, `scripts/sdlc-cloud-setup.mjs`
**Type**: Create
**Depends**: none
**Acceptance**:
- AC1 and AC2 hold.

### T002: Docs and tests

**File(s)**: `references/steering-schema.md`, `workflows/onboard-project/WORKFLOW.md`, `workflows/upgrade-project/WORKFLOW.md`, `README.md`, `scripts/__tests__/cloud-setup.test.mjs`, `CHANGELOG.md`
**Type**: Modify
**Depends**: T001
**Acceptance**:
- AC3 holds; feature.gherkin scenarios pass.
