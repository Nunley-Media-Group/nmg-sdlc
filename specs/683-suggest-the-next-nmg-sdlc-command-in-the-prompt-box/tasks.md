# Tasks: Suggest the next nmg-sdlc command in the prompt box

**Issue**: #683
**Date**: 2026-12-01
**Status**: Approved
**Author**: Claude Code

## Implementation Tasks

### T001: Pure helpers

**File(s)**: `src/host-events.mjs`, `src/host-events.d.mts`
**Type**: Modify
**Depends**: none
**Acceptance**:
- `isSdlcCommandName` and `statusSuggestion` behave as described in design.md (AC1, AC2, AC3).

### T002: Suggest from the hooks module

**File(s)**: `hooks/register.ts`
**Type**: Modify
**Depends**: T001
**Acceptance**:
- A main-loop turn that ran an `/sdlc-*` command ends with an empty box in a session with a UI and no active execute bridge: the status script runs with `--project <cwd> --json`, without delaying `turn.complete`, and `$.prompt.suggest` receives `nextAction.command` (AC1, FR4).
- `manualRepairRequired: true`, a non-zero exit, or invalid JSON makes no suggestion and shows nothing (AC2, AC3).
- No status run and no suggestion after a turn with no `/sdlc-*` command, in a headless session, while an execute bridge is active, or with text in the box (FR1, FR2, FR3).

### T003: Implement the `feature.gherkin` scenarios

**File(s)**: `hooks/register.test.ts`
**Type**: Modify
**Depends**: T002
**Acceptance**:
- The test engine stubs `prompt.suggest` (recording each text) and answers the `sdlc-status.mjs` `process.run` with a configurable exit code and stdout.
- `@SCN001 #683` through `@SCN007 #683` are implemented and cite their tags.
- `npm --prefix scripts test` and `claude plugin test .` pass.

### T004: Documentation

**File(s)**: `README.md`, `CHANGELOG.md`
**Type**: Modify
**Depends**: T002
**Acceptance**:
- `README.md` describes the prompt-box suggestion, when it appears, and when it does not.
- `CHANGELOG.md` `[Unreleased]` has a bullet ending `(#683)`.

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #683 | 2026-12-01 | Initial feature tasks |
