# Requirements: Notify the person when /sdlc-execute finishes or stops

**Issue**: #678
**Date**: 2026-12-01
**Status**: Approved
**Author**: Claude Code
**Related Spec**: specs/638-run-interactive-commands-in-claude-desktop-and-remote-sessions-and-dispose-of-finished-sdlc-execute-stage-workers/

## User Story

**As a** developer running `/sdlc-execute` in the background
**I want** a system notification when the run merges an issue or stops
**So that** I learn the outcome without watching the session

## Background

`/sdlc-execute` runs for long periods with no one watching. The hooks module's execute bridge (`hooks/register.ts`, `tick`) ends when `result.json` appears in the supervised session directory, but it never reads the result and raises no notification. The controller records the terminal result in `.nmg-sdlc/execute/results/<claudeSessionId>.json` (`status` and `lines`, including each `#N: MERGED and CLOSED` line or a leading `/sdlc-execute stopped: <detail>` line) before it writes the session directory's `result.json` (`status`, `stdout`, `stderr`).

## Acceptance Criteria

### AC1: Merge notification

**Given** a session with at least one attached surface supervising `/sdlc-execute`
**When** the controller writes `result.json` with status 0 and the result lines contain `#N: MERGED and CLOSED`
**Then** the hooks module calls `$.ui.notify` once with title `nmg-sdlc` and text naming each merged issue, `#638 merged and closed` for one issue and `#638, #639 merged and closed` for two

### AC2: Stop notification

**Given** a session with at least one attached surface supervising `/sdlc-execute`
**When** the controller writes `result.json` with a non-zero status
**Then** the hooks module calls `$.ui.notify` once with title `nmg-sdlc` and text `/sdlc-execute stopped: <detail>`, where `<detail>` is the first stop or failure line of the result without a repeated `/sdlc-execute stopped: ` prefix

### AC3: No surface

**Given** a headless session (`claude -p`) or a session whose surface roster is empty
**When** the controller writes `result.json`
**Then** no notification and no toast are raised, and the run's output and exit code are unchanged

### AC4: Once per session result

**Given** a supervised session whose result has already been notified
**When** the bridge sees that session's `result.json` again, including from a bridge restarted for the same session
**Then** no further notification is raised, and the notification that was raised used the supervised session id as its `key` and `untilBack: true`

### AC5: Toast fallback

**Given** a session with at least one attached surface supervising `/sdlc-execute`
**When** `$.ui.notify` resolves with `isSent: false` or rejects
**Then** the hooks module shows the same text once with `$.ui.toast`

## Functional Requirements

| ID | Requirement | Priority | Acceptance |
|----|-------------|----------|------------|
| FR1 | Notify exactly once per execute session result, using the supervised session id as the notification `key` and `untilBack: true` | Must | AC1, AC2, AC4 |
| FR2 | When `$.ui.notify` is refused or unavailable on the surface, show the same text with `$.ui.toast` | Must | AC5 |
| FR3 | Read the outcome from the session's result record when its `session` matches the bridge's session, otherwise from the session directory's `result.json` | Must | AC1, AC2 |
| FR4 | Raise nothing when the session has no attached surface | Must | AC3 |

## Out of Scope

- Notifications for individual stage reports handled by the supervising session
- Sounds
- Notifications for `/sdlc-write-spec` or other commands

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #678 | 2026-12-01 | Initial feature spec |
