# Tasks: Add a correctness review lens that uses /code-review

**Issue**: #752
**Date**: 2026-12-08
**Status**: Approved
**Author**: Claude Code

## Implementation Tasks

### T001: Correctness lens

**File(s)**: `scripts/sdlc-review.mjs`, `workflows/verify-code/WORKFLOW.md`, `agents/architecture-reviewer.md`, `scripts/__tests__/sdlc-review.test.mjs`
**Type**: Modify
**Depends**: none
**Acceptance**:
- AC1 to AC4 hold.

### T002: REVIEW.md template and offer

**File(s)**: `references/review-md-template.md`, `scripts/sdlc-review-md.mjs`, `workflows/onboard-project/WORKFLOW.md`, `workflows/upgrade-project/WORKFLOW.md`, `REVIEW.md`
**Type**: Create
**Depends**: none
**Acceptance**:
- AC5 holds.

### T003: Docs, tests and release

**File(s)**: `README.md`, `CHANGELOG.md`, `scripts/__tests__/correctness-lens.test.mjs`, `scripts/skill-inventory.baseline.json`, `VERSION`, `package.json`, `.claude-plugin/plugin.json`, `scripts/package.json`
**Type**: Modify
**Depends**: T001, T002
**Acceptance**:
- feature.gherkin scenarios pass.
