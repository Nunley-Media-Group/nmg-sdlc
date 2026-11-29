# Tasks: Stop /sdlc-execute from spending hours on work nobody approved

**Issue**: #648
**Date**: 2026-11-29
**Status**: Approved
**Author**: Claude Code

## Implementation Tasks

### T001: Long-running reports and declared-wait backoff

**File(s)**: `scripts/sdlc-execute.mjs`
**Type**: Modify
**Depends**: none
**Acceptance**:
- FR1, FR2 as designed. `LONG_RUNNING_MS` and `WAITING_CHECK_IN_CAP_MS` are exported.

### T002: Controller tests

**File(s)**: `scripts/__tests__/sdlc-execute-supervision.test.mjs`
**Type**: Modify
**Depends**: T001
**Acceptance**:
- `@SCN001` (AC1): a worker past the threshold is reported `long_running` at each threshold with `longRunning`, and other check-ins carry no `longRunning`.
- `@SCN002` (AC2): the wait doubles behind an unchanged marker, stall reports are not delayed and do not double it, a rewritten marker starts over, and the wait is capped.
- The #556 AC6 test expects at least two check-ins behind an unchanged marker instead of three.

### T003: Workflow text and worker prompt

**File(s)**: `workflows/execute/WORKFLOW.md`, `src/sdlc-prompt-snippets.mjs`, `scripts/__tests__/execute-safe-remediation-contract.test.mjs`, `scripts/__tests__/sdlc-prompt-snippets.test.mjs`
**Type**: Modify
**Depends**: T001
**Acceptance**:
- FR3, FR4. `@SCN003`–`@SCN006` assert the text in a contract test.
- The rendered worker header expected by `scripts/__tests__/sdlc-prompt-snippets.test.mjs` includes the new sentence.

### T004: Documentation and version

**File(s)**: `README.md`, `CHANGELOG.md`, `VERSION`, `package.json`, `.claude-plugin/plugin.json`
**Type**: Modify
**Depends**: T001, T003
**Acceptance**:
- `README.md` describes `long_running` and the backoff. `CHANGELOG.md` has a 4.27.0 entry ending `(#648)`. The three version files read 4.27.0.

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #648 | 2026-11-29 | Initial tasks |
