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

The status line (#686) shows only the stages this session's own `/sdlc-execute` run has running, and a session start offers abandoned runs once (#684). Other sessions' deliveries, the merge queue, the heavy-job pool and leftover worktrees are visible only through `/sdlc-status` text, which is a snapshot. `collectParallelState` in `scripts/sdlc-status.mjs` reads in-flight records, the merge queue, leftover worktrees and heavy-pool holders. `deliverySnapshot` in `src/execute-host.mjs` (#686) returns one entry per issue with `stage`, `queuePosition`, `startedAt`, `stageStartedAt` and `controller`; it carries no `updatedAt` and no controller liveness. The hooks module opens no pane. Every `sdlc-*` command name marks its turn as an nmg-sdlc turn for the next-command suggestion (`isSdlcCommandName` in `hooks/register.ts`, #683).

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
| FR1 | Board rows are built from the shared `deliverySnapshot` function, which also carries each in-flight record's `updatedAt` and controller liveness; the status line's text (#686) is unchanged | Must | AC1, AC2 |
| FR2 | The Won't Have line "A visual workflow dashboard" in `steering/snippets/project-product.md` reads "A standalone or web workflow dashboard" | Must | — |
| FR3 | README's commands reference lists `/sdlc-board` | Must | — |
| FR4 | Each issue row reads `#N <stage> · <queue> · updated <elapsed> ago · controller <running\|not running>`, with ` · heavy slot <S> (<label>)` for each matching holder; `<stage>` is `unknown` when absent, `<queue>` is `queue <P>` or `not queued`, `<elapsed>` uses `formatElapsed` (or `unknown` without `updatedAt`); each leftover worktree row reads `Leftover worktree: <path> (<branch>)` | Must | AC1, AC2 |
| FR5 | Closing the pane stops its refresh; running `/sdlc-board` while it is open refreshes it without starting a second refresh timer | Must | AC1 |
| FR6 | `/sdlc-board` starts no model turn and does not cause a next-command suggestion (#683), neither after it runs nor at the end of a later turn that no `/sdlc-*` prompt started; a suggestion due at the end of an nmg-sdlc turn that is running when `/sdlc-board` runs is still made | Must | AC1, AC2 |

## Out of Scope

- Acting on issues from the pane
- Showing other repositories' in-flight issues

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #687 | 2026-12-01 | Initial feature spec |
| #687 | 2026-12-07 | Background brought up to date with #683, #684 and #686; FR1 keeps the status line text; FR6 added (no model turn, no next-command suggestion) |
