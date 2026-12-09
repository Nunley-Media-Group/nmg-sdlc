# Tasks: Find every review finding in the first round

**Issue**: #787
**Date**: 2026-12-09
**Status**: Approved
**Author**: Claude Code
**Related Spec**: specs/752-add-a-correctness-review-lens-that-uses-code-review/

## Implementation Tasks

### T001: Review record

**File(s)**: `scripts/sdlc-review.mjs`
**Type**: Modify
**Depends**: none
**Acceptance**:
- AC1, AC2, AC3, AC4, AC8, AC9 and AC15 hold in the finalizer; FR1 is met.

### T002: Review model entry and round cap

**File(s)**: `src/stage-models.mjs`, `src/stage-models.d.mts`, `scripts/sdlc-models.mjs`, `scripts/sdlc-execute.mjs`, `steering/sdlc-models.json`
**Type**: Modify
**Depends**: T001
**Acceptance**:
- AC7 and AC10 hold; FR3 and FR4 are met.

### T003: Review, repair and supervision instructions

**File(s)**: `workflows/verify-code/WORKFLOW.md`, `agents/architecture-reviewer.md`, `workflows/write-code/WORKFLOW.md`, `workflows/execute/WORKFLOW.md`, `commands/sdlc-verify-code.md`
**Type**: Modify
**Depends**: T001, T002
**Acceptance**:
- AC1 to AC6, AC9 and AC11 are stated; FR2, FR5 and FR7 are met; `commands/` is regenerated with `renderAutomatedCommandMarkdown`.

### T004: REVIEW.md template, hydration and upgrade

**File(s)**: `references/review-md-template.md`, `references/review-md-hydration.md`, `scripts/sdlc-review-md.mjs`, `workflows/onboard-project/WORKFLOW.md`, `workflows/upgrade-project/WORKFLOW.md`, `scripts/sdlc-upgrade.mjs`
**Type**: Modify
**Depends**: none
**Acceptance**:
- AC12, AC13 and AC14 hold; FR6 and FR7 are met; the 4.59.0 template's sha256 is listed as superseded.

### T005: Documentation and version

**File(s)**: `README.md`, `CHANGELOG.md`, `VERSION`, `package.json`, `.claude-plugin/plugin.json`
**Type**: Modify
**Depends**: T001, T002, T003, T004
**Acceptance**:
- FR8 is met; the version mirrors move to the next minor version together, and the CHANGELOG bullet ends with `(#787)`.

### T006: Tests

**File(s)**: `scripts/__tests__/sdlc-review.test.mjs`, `scripts/__tests__/review-convergence.test.mjs`, `scripts/__tests__/correctness-lens.test.mjs`, `scripts/__tests__/sdlc-review-md.test.mjs`, `scripts/__tests__/sdlc-execute.test.mjs`, `scripts/__tests__/sdlc-models.test.mjs`
**Type**: Modify
**Depends**: T001, T002, T003, T004
**Acceptance**:
- Every feature.gherkin scenario has a test that passes, and existing review tests are updated for the new required fields.

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #787 | 2026-12-09 | Initial tasks |
| #787 | 2026-12-09 | Simplified round cap and customized REVIEW.md handling (see design Change History) |
