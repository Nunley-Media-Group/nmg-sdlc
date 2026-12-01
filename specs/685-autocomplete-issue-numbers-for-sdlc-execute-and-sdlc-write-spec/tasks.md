# Tasks: Autocomplete issue numbers for /sdlc-execute and /sdlc-write-spec

**Issue**: #685
**Date**: 2026-12-01
**Status**: Approved
**Author**: Claude Code

## Implementation Tasks

### T001: Pure list and autocomplete helpers

**File(s)**: `src/host-events.mjs`, `src/host-events.d.mts`
**Type**: Modify
**Depends**: none
**Acceptance**:
- `issueListFromHelper` and `issueAutocomplete` behave as described in design.md (AC1, AC2, AC3, FR2).

### T002: Cached lists and the autocomplete hook

**File(s)**: `hooks/register.ts`
**Type**: Modify
**Depends**: T001
**Acceptance**:
- In a session with a UI, both helpers run in the background after `session.start` returns (FR1).
- A `#` token after `/sdlc-execute ` or `/sdlc-write-spec ` adds `#N` rows with titles, filtered by the typed digit prefix, after the rows from `next(e)` (AC1, AC2).
- A failed or unloaded list adds no rows, and other prompts pass through unchanged (AC3, FR2).
- An ask whose list is at least 5 minutes old starts exactly one background reload and answers from the cached list without waiting (FR1).
- A headless session runs neither helper (FR3).

### T003: Implement the `feature.gherkin` scenarios

**File(s)**: `hooks/register.test.ts`
**Type**: Modify
**Depends**: T002
**Acceptance**:
- The test engine answers the `list-specified` and `missing-spec-created` `process.run` calls with configurable exit codes and stdout, and can fire `prompt.autocomplete` with a given text and token.
- `@SCN001 #685` through `@SCN007 #685` are implemented and cite their tags.
- `npm --prefix scripts test` and `claude plugin test .` pass.

### T004: Documentation

**File(s)**: `README.md`, `CHANGELOG.md`
**Type**: Modify
**Depends**: T002
**Acceptance**:
- `README.md` describes `#` autocomplete for both commands, where each list comes from, the 5-minute refresh, and that nothing is offered until a list loads.
- `CHANGELOG.md` `[Unreleased]` has a bullet ending `(#685)`.

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #685 | 2026-12-01 | Initial feature tasks |
