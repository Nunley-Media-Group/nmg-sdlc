# Design: Add a delivery board pane for in-flight issues

**Issue**: #687
**Date**: 2026-12-01
**Status**: Approved
**Author**: Claude Code

## Overview

`/sdlc-board` is a hooks-module command that runs outside plan mode. It reads the board from a Node child script, opens a pane titled `Delivery board`, and redraws it every 3 seconds while open. When the pane is not placed, it closes the pane and prints the same lines as the command's text. It submits no prompt, so it starts no model turn, and it leaves the next-command suggestion state (#683) as it found it.

## Architecture

- `src/execute-host.mjs` (no Node built-ins):
  - `deliverySnapshot` (from #686) entries gain `updatedAt` (the record's `updatedAt` when a safe integer, else `null`) and `controllerAlive` (the record's `alive` when boolean, else `null`). Existing fields and ordering are unchanged. `deliveryStatusText` reads neither new field, so the status line's text is unchanged (FR1).
  - New `boardLines(board, now)`: `board` is `{ issues, leftoverWorktrees }` where each issue is a snapshot entry plus `heavySlots: [{ slot, label }]`. Returns the FR4 lines, issues first in snapshot order, then leftover worktrees in input order; `['No in-flight delivery.']` when both are empty. Invalid input yields fewer lines, never a throw.
- `scripts/sdlc-board.mjs` (new CLI, `--json`, cwd = project): calls `collectParallelState(cwd)`; builds the snapshot with `deliverySnapshot({ inFlight: repository in-flight records from listInFlight (with alive, updatedAt, stage, session), queue: { schemaVersion: 1, entries: listMergeQueue(cwd) }, running: [], session: null })`; attaches to each issue the alive holders whose label contains `#N` as a whole token and whose `projectRoot` is null or realpath-equal to the issue's worktree; prints `{ schemaVersion: 1, issues, leftoverWorktrees }` and exits 0. Outside a git repository it prints `{ schemaVersion: 1, issues: [], leftoverWorktrees: [] }`.
- `hooks/register.ts`:
  - `session.start` registers `sdlc-board` (`description: "Show in-flight delivery in a pane"`), separate from `INTERACTIVE_COMMANDS`; it enters no plan mode and has no model gate.
  - `readBoard($)`: `$.process.run(['node', '<plugin-root>/scripts/sdlc-board.mjs', '--json'], { cwd: await $.session.cwd() })`; non-zero or malformed output → the previous lines, or `['NMG SDLC: delivery board unavailable.']` when none.
  - `command.run` for `sdlc-board`: reads the board and computes `boardLines` with `$.clock.now()`; `$.ui.open({ id: 'sdlc-board', title: 'Delivery board' })`. `isPlaced: true` → store the lines, start `$.clock.every(3000, refresh)` unless one is running, return `{}`. `isPlaced: false` → `$.ui.close({ id: 'sdlc-board' })` and return `{ text: lines.join('\n') }`.
  - `refresh`: reads the board, stores lines, `$.ui.invalidate('ui.render')`.
  - `ui.render` for `{ component: 'Pane', requestId: 'sdlc-board' }`: a `Box` (column) of one `Text` per stored line.
  - `ui.close` for `sdlc-board`: cancels the refresh timer, then `next(e)`.
  - Next-command suggestion (#683, FR6). `isSdlcCommandName` matches `sdlc-board`, and the `prompt.submit` hook assigns `sdlcTurn = isSdlcCommandName(e.command?.name)` for every composer or bridge prompt, so without a change the board would set `sdlcTurn` with no turn of its own to clear it.
    - New `isBoardCommandName(name)`: true for `sdlc-board` and `nmg-sdlc:sdlc-board` only.
    - `prompt.submit`: when `isBoardCommandName(e.command?.name)`, `sdlcTurn` is not assigned, neither set nor cleared; every other prompt is handled as before.
    - The board's `command.run` handler is not `runInteractive`: it never sets `sdlcTurn`, and it calls neither `$.prompt.submit` nor `$.command.run`. Its `{}` and `{ text }` answers start no model turn, so no `turn.step` or `turn.complete` follows from it and `turnSeq` does not move.
    - `turn.complete` and `suggestNext` are unchanged.

## API / Interface Changes

- New command `/sdlc-board`; new script `scripts/sdlc-board.mjs --json`.
- `deliverySnapshot` entries gain `updatedAt` and `controllerAlive`; new export `boardLines` with its declaration in `src/execute-host.d.mts`.

## Error and state paths

- No surface (`claude -p`) or a surface that places no panes: `isPlaced: false` → text fallback (AC2).
- Script failure mid-refresh: last good lines stay drawn.
- Unreadable shared state: `collectParallelState`'s own fallbacks yield fewer rows.
- `/sdlc-board` while no turn runs and `sdlcTurn` is false: it stays false and no turn starts; a later turn that no `/sdlc-*` prompt started (a task notification, a scheduled trigger, a peer message) ends with `sdlcTurn` false, so `suggestNext` is not called (FR6).
- `/sdlc-board` while an nmg-sdlc turn runs (`sdlcTurn` true): it stays true, and that turn's end suggests as #683 specifies (FR6).
- `/sdlc-board` while a plain-prompt turn runs: `sdlcTurn` stays false; that turn's end suggests nothing.

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #687 | 2026-12-01 | Initial feature design |
| #687 | 2026-12-07 | `sdlcTurn` handling for `/sdlc-board` (FR6); status line text stated unchanged |
