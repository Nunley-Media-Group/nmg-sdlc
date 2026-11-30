# Tasks: Skip the contribution gate on draft pull requests

**Issue**: #674
**Date**: 2026-11-30
**Status**: Approved
**Author**: Rich Nunley

## Implementation Tasks

### T001: Skip draft pull requests in the managed gate template

**File(s)**: `references/contribution-gate.md`
**Type**: Modify
**Depends**: none
**Acceptance**:
- FR1/AC1/AC3: the `contribution-gate` job carries `if: github.event.pull_request.draft == false`.
- FR2/AC2: the trigger list still includes `ready_for_review`.
- FR3/AC4: the managed version header and the Current numeric version constant read 9.

### T002: Mirror the template in this repository's gate

**File(s)**: `.github/workflows/nmg-sdlc-contribution-gate.yml`
**Type**: Modify
**Depends**: T001
**Acceptance**:
- FR4: the workflow equals the template in `references/contribution-gate.md`.

### T003: Document the draft skip

**File(s)**: `README.md`, `CONTRIBUTING.md`, `references/contribution-guide.md`, `CHANGELOG.md`
**Type**: Modify
**Depends**: T001
**Acceptance**:
- FR5: README, CONTRIBUTING.md and the contribution guide template state that the gate skips draft pull requests and runs when a pull request is marked ready for review.
- `CHANGELOG.md` `[Unreleased]` has a bullet for the change ending with `(#674)`.

### T004: Implement the `feature.gherkin` scenarios

**File(s)**: `scripts/__tests__/contribution-gate-contract.test.mjs`, `scripts/__tests__/exercise-contribution-gate.test.mjs`
**Type**: Modify
**Depends**: T002
**Acceptance**:
- `@SCN001` (AC1, AC3): the template and the live workflow carry the job condition on the `contribution-gate` job.
- `@SCN002` (AC2): the trigger list includes `ready_for_review`.
- `@SCN003` (AC4): the contract and the exercise expect managed version 9, and a version 8 gate is reported as `updated`.
- `npm test` (from `scripts/`) passes.

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #674 | 2026-11-30 | Initial feature tasks |
