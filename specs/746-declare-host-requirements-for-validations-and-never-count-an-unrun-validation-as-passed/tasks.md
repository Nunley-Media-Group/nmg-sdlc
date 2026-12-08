# Tasks: Declare host requirements for validations and never count an unrun validation as passed

**Issue**: #746
**Date**: 2026-12-08
**Status**: Approved
**Author**: Claude Code

## Implementation Tasks

### T001: Steering fields

**File(s)**: `src/sdlc-steering-runtime.mjs`, `steering/manifest.json`
**Type**: Modify
**Depends**: none
**Acceptance**:
- AC1 and FR2 hold.

### T002: Runner and full verification

**File(s)**: `src/sdlc-verification-runtime.mjs`, `scripts/sdlc-verify-full.mjs`, `references/projects-gates.md`
**Type**: Modify
**Depends**: T001
**Acceptance**:
- AC2, AC3 and AC4 hold.

### T003: Docs and tests

**File(s)**: `references/steering-schema.md`, `README.md`, `scripts/__tests__/host-requirements.test.mjs`, `CHANGELOG.md`
**Type**: Modify
**Depends**: T002
**Acceptance**:
- feature.gherkin scenarios pass.
