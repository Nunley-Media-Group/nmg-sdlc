# Tasks: Notify the person when /sdlc-execute finishes or stops

**Issue**: #678
**Date**: 2026-12-01
**Status**: Approved
**Author**: Claude Code
**Related Spec**: specs/638-run-interactive-commands-in-claude-desktop-and-remote-sessions-and-dispose-of-finished-sdlc-execute-stage-workers/

## Implementation Tasks

### T001: Outcome notice text

**File(s)**: `src/execute-host.mjs`
**Type**: Modify
**Depends**: none
**Acceptance**:
- `executeOutcomeNotice({ status, lines })` returns the merged, finished, and stopped texts described in design.md, and `null` for a malformed input (AC1, AC2).

### T002: Notify from the bridge

**File(s)**: `hooks/register.ts`
**Type**: Modify
**Depends**: T001
**Acceptance**:
- When `tick` sees `result.json`, the bridge stops and `notifyOutcome` reads the result record (matching `session`) or falls back to the session directory's `result.json` (AC1, AC2).
- `$.ui.notify` is called with title `nmg-sdlc`, `key` set to the supervised session id, and `untilBack: true`, at most once per supervised session id across bridges (AC4).
- A resolved `isSent: false` or a rejection shows the same text with `$.ui.toast` (AC5).
- Nothing is raised when `$.session.surfaces()` is empty (AC3).

### T003: Implement the `feature.gherkin` scenarios

**File(s)**: `hooks/register.test.ts`
**Type**: Modify
**Depends**: T002
**Acceptance**:
- The test engine stubs `ui.notify`, records each call's text and options, and answers with a configurable result or deny.
- `@SCN001 #678` (AC1) runs on the terminal and desktop rosters; `@SCN002 #678` (AC2), `@SCN003 #678` (AC3, empty roster), `@SCN004 #678` (AC4) and `@SCN005 #678` (AC5) drive a supervised session whose result record and `result.json` are written into the stubbed files.
- `claude plugin test .` passes.

### T004: Documentation

**File(s)**: `README.md`, `CHANGELOG.md`
**Type**: Modify
**Depends**: T002
**Acceptance**:
- `README.md` describes the end-of-run notification, its texts, the toast fallback, and that headless runs raise none.
- `CHANGELOG.md` `[Unreleased]` has a bullet ending `(#678)`.

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #678 | 2026-12-01 | Initial feature tasks |
