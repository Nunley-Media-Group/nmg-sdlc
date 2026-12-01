# Tasks: Offer to resume abandoned delivery runs when a session starts

**Issue**: #684
**Date**: 2026-12-01
**Status**: Approved
**Author**: Claude Code

## Implementation Tasks

### T001: Abandoned-run notice helper

**File(s)**: `src/host-events.mjs`, `src/host-events.d.mts`
**Type**: Modify
**Depends**: none
**Acceptance**:
- `abandonedRunsNotice` returns the toast and suggestion described in design.md for qualifying entries and `null` otherwise (AC1, AC2, AC3, FR3).

### T002: Background check at session start

**File(s)**: `hooks/register.ts`
**Type**: Modify
**Depends**: T001
**Acceptance**:
- `session.start` resolves before the status script answers, then the status script runs with `--project <cwd> --json` (FR1).
- Qualifying entries raise exactly one toast and one `$.prompt.suggest` with the lowest issue's `/sdlc-execute #N` (AC1).
- No qualifying entry, a status failure, or a non-repository cwd raises nothing (AC2, AC3).
- A headless session never runs the status script (FR2).

### T003: Implement the `feature.gherkin` scenarios

**File(s)**: `hooks/register.test.ts`
**Type**: Modify
**Depends**: T002
**Acceptance**:
- The test engine stubs `prompt.suggest` (recording each text) and answers the `sdlc-status.mjs` `process.run` with a configurable exit code and stdout; by default it answers with no abandoned entries, so the existing session-start no-toast test stays meaningful.
- `@SCN001 #684` through `@SCN006 #684` are implemented and cite their tags.
- `npm --prefix scripts test` and `claude plugin test .` pass.

### T004: Documentation

**File(s)**: `README.md`, `CHANGELOG.md`
**Type**: Modify
**Depends**: T002
**Acceptance**:
- `README.md` describes the session-start notice, its text, the suggestion, and that headless sessions skip it.
- `CHANGELOG.md` `[Unreleased]` has a bullet ending `(#684)`.

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #684 | 2026-12-01 | Initial feature tasks |
