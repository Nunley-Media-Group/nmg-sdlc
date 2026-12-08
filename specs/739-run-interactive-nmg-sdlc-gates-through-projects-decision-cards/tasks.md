# Tasks: Run interactive nmg-sdlc gates through Projects decision cards

**Issue**: #739
**Date**: 2026-12-08
**Status**: Approved
**Author**: Claude Code

## Implementation Tasks

### T001: Decision-card gate rules

**File(s)**: `references/projects-gates.md`
**Type**: Create
**Depends**: none
**Acceptance**:
- AC1 to AC7 are stated.

### T002: Render with the gate rules

**File(s)**: `scripts/sdlc-render-prompt.mjs`
**Type**: Modify
**Depends**: T001
**Acceptance**:
- `--gates decision-cards` prepends the rules; other values are usage errors; no flag is unchanged.

### T003: Docs and tests

**File(s)**: `references/interactive-gates.md`, `README.md`, `scripts/__tests__/decision-card-gates.test.mjs`, `CHANGELOG.md`
**Type**: Modify
**Depends**: T002
**Acceptance**:
- feature.gherkin scenarios pass.
