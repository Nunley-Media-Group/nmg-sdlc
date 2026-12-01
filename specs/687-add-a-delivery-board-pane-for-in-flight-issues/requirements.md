# Requirements: Add a delivery board pane for in-flight issues

**Issue**: #687
**Date**: 2026-12-01
**Status**: Approved
**Author**: Claude Code

## User Story

**As a** developer running several deliveries in one repository
**I want** a pane beside the chat that lists every in-flight issue and keeps it current
**So that** I can follow parallel delivery without rerunning `/sdlc-status`

## Background

Parallel `/sdlc-execute` sessions, the merge queue and the heavy-job pool are visible only through `/sdlc-status` text, which is a snapshot. `collectParallelState` in `scripts/sdlc-status.mjs` already reads in-flight records, the merge queue, leftover worktrees and heavy-pool holders, and #686 adds the shared `deliverySnapshot` function in `src/execute-host.mjs`. The hooks module opens no pane.

## Acceptance Criteria

### AC1: Board opens

**Given** an interactive session in a repository
**When** the person runs `/sdlc-board`
**Then** a pane opens listing each in-flight issue with its stage, queue position, elapsed time since its last update, whether its controller is running, and any heavy-slot holder, followed by leftover worktrees; it refreshes at least every 5 seconds while open

### AC2: Terminal fallback

**Given** a surface that cannot place the pane
**When** the person runs `/sdlc-board`
**Then** the command prints the same rows as text

### AC3: Nothing in flight

**Given** no in-flight issue and no leftover worktree
**When** the board shows
**Then** it reads `No in-flight delivery.`

## Functional Requirements

| ID | Requirement | Priority | Acceptance |
|----|-------------|----------|------------|
| FR1 | Board rows are built from the shared `deliverySnapshot` function, which also carries each in-flight record's `updatedAt` and controller liveness | Must | AC1, AC2 |
| FR2 | The Won't Have line "A visual workflow dashboard" in `steering/snippets/project-product.md` reads "A standalone or web workflow dashboard" | Must | — |
| FR3 | README's commands reference lists `/sdlc-board` | Must | — |
| FR4 | Each issue row reads `#N <stage> · <queue> · updated <elapsed> ago · controller <running\|not running>`, with ` · heavy slot <S> (<label>)` for each matching holder; `<stage>` is `unknown` when absent, `<queue>` is `queue <P>` or `not queued`, `<elapsed>` uses `formatElapsed` (or `unknown` without `updatedAt`); each leftover worktree row reads `Leftover worktree: <path> (<branch>)` | Must | AC1, AC2 |
| FR5 | Closing the pane stops its refresh; running `/sdlc-board` while it is open refreshes it without starting a second refresh timer | Must | AC1 |

## Out of Scope

- Acting on issues from the pane
- Showing other repositories' in-flight issues

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #687 | 2026-12-01 | Initial feature spec |
