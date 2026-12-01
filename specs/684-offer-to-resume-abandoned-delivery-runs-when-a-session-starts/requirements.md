# Requirements: Offer to resume abandoned delivery runs when a session starts

**Issue**: #684
**Date**: 2026-12-01
**Status**: Approved
**Author**: Claude Code

## User Story

**As a** developer returning to a repository
**I want** to be told at session start which issues were left mid-delivery
**So that** I can resume them without discovering them through `/sdlc-status`

## Background

A crashed or closed session leaves an in-flight issue whose controller is no longer running. `scripts/sdlc-status.mjs --json` reports it in `parallel.repository.inFlight[]` with `leaseHeld: false`, its `kind`, and its `stage`. The hooks module's `session.start` handler (`hooks/register.ts`) registers commands and shows nothing, so the issue goes unnoticed until the person runs `/sdlc-status`.

## Acceptance Criteria

### AC1: Abandoned run offered

**Given** an interactive session starting in a repository with one or more in-flight `code` issues whose `leaseHeld` is false
**When** the session starts
**Then** one toast reads `NMG SDLC: ` followed by `#N stopped at <stage> (controller not running); /sdlc-execute #N resumes it.` for each such issue in ascending issue order, joined with a single space, and the lowest such issue's `/sdlc-execute #N` is suggested in the prompt box

### AC2: Nothing abandoned

**Given** no in-flight `code` issue with `leaseHeld` false
**When** the session starts
**Then** no toast or suggestion is shown

### AC3: Not a repository or status failure

**Given** the cwd is not a git repository, or the status script fails
**When** the session starts
**Then** nothing is shown and startup is not delayed

## Functional Requirements

| ID | Requirement | Priority | Acceptance |
|----|-------------|----------|------------|
| FR1 | The check runs in the background after `session.start` returns, so `session.start` resolves before the status script answers | Must | AC1, AC3 |
| FR2 | Headless sessions (no attached surface and no `AskUserQuestion` tool) skip the check without running the status script | Must | AC2 |
| FR3 | In-flight entries whose `kind` is `spec`, or whose `leaseHeld` is true, are never offered; each issue appears once | Must | AC1, AC2 |

## Out of Scope

- Resuming automatically
- Removing leftover worktrees

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #684 | 2026-12-01 | Initial feature spec |
