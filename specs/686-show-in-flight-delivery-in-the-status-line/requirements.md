# Requirements: Show in-flight delivery in the status line

**Issue**: #686
**Date**: 2026-12-01
**Status**: Approved
**Author**: Claude Code

## User Story

**As a** developer supervising `/sdlc-execute`
**I want** the issue, stage, queue position and elapsed time in the status line
**So that** I can see where delivery is at a glance on any surface

## Background

While `/sdlc-execute` runs, the only view of progress is the transcript. The hooks module knows each stage worker's issue and step and ticks its execute bridge every second, and the controller records in-flight issues and the merge queue under the git common directory, but nothing is shown in the status line.

## Acceptance Criteria

### AC1: Running stage shown

**Given** this session's execute bridge has a running stage worker for issue N
**When** the bridge ticks
**Then** the status line reads `nmg-sdlc #N <stage> · <elapsed>`, with ` · queue <P>` added while the issue is at merge-queue position P, where `<stage>` is the worker's step and `<elapsed>` is the time since that stage worker started, written as `<s>s` under a minute, `<m>m <ss>s` under an hour, and `<h>h <mm>m` from an hour on

### AC2: Several issues

**Given** running stage workers for several issues
**When** the bridge ticks
**Then** one entry per issue is joined with ` | ` in ascending issue-number order

### AC3: Cleared at end

**Given** the bridge has set a status line
**When** `result.json` appears or the bridge is abandoned
**Then** the status entry is cleared

## Functional Requirements

| ID | Requirement | Priority | Acceptance |
|----|-------------|----------|------------|
| FR1 | A shared delivery-snapshot function returns, for each in-flight issue, its issue number, stage, merge-queue position (or null), delivery start time (or null), current stage start time (or null), and controller state (`supervised` when its in-flight record names the live bridge's session, otherwise `unsupervised`), in ascending issue order | Must | AC1, AC2 |
| FR2 | The status text is set at most once per bridge tick and only when it differs from the text last set | Must | AC1 |
| FR3 | A tick with no running stage worker clears a status line the bridge had set | Must | AC3 |

## Out of Scope

- Showing other sessions' runs in the status line

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #686 | 2026-12-01 | Initial feature spec |
