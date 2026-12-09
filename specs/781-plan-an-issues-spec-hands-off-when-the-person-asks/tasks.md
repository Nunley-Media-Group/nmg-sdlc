# Tasks: Plan an issue's spec hands-off when the person asks

**Issue**: #781
**Date**: 2026-12-09
**Status**: Approved
**Author**: Claude Code

## Implementation Tasks

### T001: Hands-off rules and rendering

**File(s)**: `references/hands-off-planning.md`, `scripts/sdlc-render-prompt.mjs`, `workflows/run/WORKFLOW.md`, `commands/sdlc-run.md`, `references/projects-gates.md`, `workflows/write-spec/templates/requirements.md`
**Type**: Modify
**Depends**: none
**Acceptance**:
- AC1, AC2, AC4, AC5 and AC6 hold.

### T002: Documentation

**File(s)**: `references/projects-orchestration.md`, `references/interactive-gates.md`, `README.md`, `CHANGELOG.md`
**Type**: Modify
**Depends**: T001
**Acceptance**:
- AC3 holds and FR3 is met.

### T003: Tests

**File(s)**: `scripts/__tests__/hands-off-planning.test.mjs`
**Type**: Create
**Depends**: T001, T002
**Acceptance**:
- feature.gherkin scenarios pass.

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #781 | 2026-12-09 | Initial tasks |
