# Tasks: Keep project test runs out of the review and stop a declared wait from hiding a stall

**Issue**: #655
**Date**: 2026-11-29
**Status**: Approved
**Author**: Claude Code

## Implementation Tasks

### T001: Review text

**File(s)**: `workflows/verify-code/WORKFLOW.md`, `agents/architecture-reviewer.md`, `commands/sdlc-verify-code.md`
**Type**: Modify
**Depends**: none
**Acceptance**:
- FR1 as designed. `commands/sdlc-verify-code.md` equals the output of `renderAutomatedCommandMarkdown`.

### T002: Bounded wait in the controller

**File(s)**: `scripts/sdlc-execute.mjs`
**Type**: Modify
**Depends**: none
**Acceptance**:
- FR3, FR4 as designed. `WAIT_EXPECTED_MAX_MINUTES` is exported. The handoff reminder asks for the expected duration and confirmed progress.

### T003: Worker prompt and supervisor workflow

**File(s)**: `src/sdlc-prompt-snippets.mjs`, `workflows/execute/WORKFLOW.md`
**Type**: Modify
**Depends**: T002
**Acceptance**:
- FR2, FR5.

### T004: Tests

**File(s)**: `scripts/__tests__/sdlc-execute-supervision.test.mjs`, `scripts/__tests__/execute-fast-delivery.test.mjs`, `scripts/__tests__/execute-safe-remediation-contract.test.mjs`, `scripts/__tests__/sdlc-prompt-snippets.test.mjs`
**Type**: Modify
**Depends**: T001, T002, T003
**Acceptance**:
- `@SCN001`, `@SCN002` and `@SCN003` assert the review, agent, worker header and README text in `scripts/__tests__/execute-fast-delivery.test.mjs`.
- `@SCN004` and `@SCN005` drive the controller in `scripts/__tests__/sdlc-execute-supervision.test.mjs`: doubling inside the bound, one `wait_overdue` with the worker prompt, interval check-ins after it, a rewritten marker, a marker with no valid expectation, and an undelivered prompt.
- `@SCN006` asserts the **Overdue waits** section in `scripts/__tests__/execute-safe-remediation-contract.test.mjs`.
- The #648 tests give their markers an expected duration, and the rendered worker header expected by `scripts/__tests__/sdlc-prompt-snippets.test.mjs` includes the new text.

### T005: Documentation and version

**File(s)**: `README.md`, `CHANGELOG.md`, `VERSION`, `package.json`, `.claude-plugin/plugin.json`
**Type**: Modify
**Depends**: T001, T002, T003
**Acceptance**:
- `README.md` describes the review rule, the bound and `wait_overdue`. `CHANGELOG.md` has a 4.28.3 entry whose bullets end `(#655)`. The three version files read 4.28.3.

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #655 | 2026-11-29 | Initial tasks |
