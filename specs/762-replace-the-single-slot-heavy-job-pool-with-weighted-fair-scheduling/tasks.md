# Tasks: Replace the single-slot heavy-job pool with weighted, fair scheduling

**Issue**: #762
**Date**: 2026-12-08
**Status**: Approved
**Author**: Claude Code

## Implementation Tasks

### T001: Weighted, fair pool

**File(s)**: `src/heavy-pool.mjs`, `scripts/sdlc-heavy-pool.mjs`, `src/host-events.mjs`
**Type**: Modify
**Depends**: none
**Acceptance**:
- AC2, AC3, AC4, AC5 and AC6 hold.

### T002: Opt-in coverage and cost marks

**File(s)**: `src/sdlc-verification-runtime.mjs`, `src/test-coverage.mjs`, `src/sdlc-steering-runtime.mjs`
**Type**: Modify
**Depends**: T001
**Acceptance**:
- AC1 holds.

### T003: Status, board and test isolation

**File(s)**: `scripts/sdlc-status.mjs`, `scripts/sdlc-board.mjs`, `src/execute-host.mjs`, `scripts/jest-global-setup.mjs`, `scripts/jest-global-teardown.mjs`, `scripts/jest.config.mjs`
**Type**: Modify
**Depends**: T001
**Acceptance**:
- AC4 and AC7 hold.

### T004: Docs, tests and release

**File(s)**: `README.md`, `references/steering-schema.md`, `workflows/execute/WORKFLOW.md`, `workflows/verify-code/WORKFLOW.md`, `workflows/write-code/WORKFLOW.md`, `commands/sdlc-verify-code.md`, `CHANGELOG.md`, `scripts/__tests__/heavy-pool-fair-queue.test.mjs`, `scripts/__tests__/sdlc-heavy-pool.test.mjs`, `scripts/__tests__/sdlc-status.test.mjs`, `scripts/__tests__/test-selection-gate.test.mjs`, `scripts/__tests__/validation-tiers.test.mjs`, `VERSION`, `package.json`, `.claude-plugin/plugin.json`
**Type**: Modify
**Depends**: T001, T002, T003
**Acceptance**:
- feature.gherkin scenarios pass.
