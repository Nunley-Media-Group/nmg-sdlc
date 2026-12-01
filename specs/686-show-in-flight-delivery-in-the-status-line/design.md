# Design: Show in-flight delivery in the status line

**Issue**: #686
**Date**: 2026-12-01
**Status**: Approved
**Author**: Claude Code

## Overview

Each bridge tick builds a delivery snapshot from the controller's shared-state files and this session's running stage workers, renders one status text, and sets it with `$.ui.status` when it changed. Ending the bridge clears it. The controller and its files are unchanged.

## Architecture

- `src/execute-host.mjs` (no Node built-ins) gains pure exports:
  - `deliverySnapshot({ inFlight, queue, running, session })`: `inFlight` is the parsed in-flight records, `queue` the parsed `merge-queue.json` (or null), `running` an array of `{ issue, step, startedAt }` for this bridge's running stage workers, `session` the live bridge session. Returns one entry per issue that appears in a valid in-flight record (`schemaVersion: 1`, positive safe-integer `issue`) or in `running`: `{ issue, stage, queuePosition, startedAt, stageStartedAt, controller }`. `stage` is the running worker's `step`, else the record's `stage`, else `null`; `queuePosition` is the 1-based index of the issue in a `schemaVersion: 1` queue's `entries`, else `null`; `startedAt` is the record's `startedAt` when a safe integer, else `null`; `stageStartedAt` is the running worker's `startedAt`, else `null`; `controller` is `supervised` when the record's `session` equals `session` or the issue has a running worker, else `unsupervised`. Sorted by issue ascending; invalid input yields fewer entries, never a throw.
  - `formatElapsed(ms)`: whole seconds `s` → `${s}s` below 60; `${m}m ${ss}s` below 3600 with two-digit seconds; `${h}h ${mm}m` from 3600 with two-digit minutes.
  - `deliveryStatusText(snapshot, now)`: entries with a non-null `stageStartedAt` and `stage`, each `nmg-sdlc #N <stage> · <formatElapsed(now - stageStartedAt)>` plus ` · queue <P>` when `queuePosition` is non-null, joined with ` | `; `undefined` when there are none.
- `hooks/register.ts`:
  - `WorkerSpec` gains `startedAt` (the clock at spawn), and `Bridge` gains `commonDir: string | null | undefined` and `statusText: string | undefined`.
  - Running workers for a bridge: entries of `workers` whose `dir` is the bridge's `dir`, that are not in `stopped`, and whose agent record status (`agent-<id>.json`, already maintained) is not in `SETTLED_AGENT_STATUSES`; when an issue has several, the latest `startedAt` wins.
  - `refreshDeliveryStatus($, state, now)`, called at the end of each `tick` after `refreshLatestText`: resolves `state.commonDir` once with `$.process.run(['git', 'rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd: state.cwd })` (failure → `null`); reads `<commonDir>/nmg-sdlc/in-flight/*.json` and `<commonDir>/nmg-sdlc/merge-queue.json` with `$.fs` (unreadable → empty / null); builds the snapshot and text; when the text differs from `state.statusText`, calls `$.ui.status(text)` and stores it. Errors are swallowed.
  - `stopBridge(state)` (the path for `result.json` and for `abandonBridge`): when `state.statusText !== undefined`, calls `$.ui.status(undefined)` and resets it. `stopBridge` gains the engine argument where it lacks one.

## API / Interface Changes

- New exports `deliverySnapshot`, `formatElapsed` and `deliveryStatusText` in `src/execute-host.mjs` and their declarations in `src/execute-host.d.mts`; `deliverySnapshot` is the function a later board pane reuses.
- No command, CLI, or file format changes.

## Error and state paths

- Git common directory unresolvable, or shared-state files missing or malformed: the snapshot is built from running workers only (no queue position).
- No running worker: text is `undefined`; a previously set line is cleared once (FR3).
- Unchanged text: no `$.ui.status` call (FR2).
- Bridge replaced by a pending bridge: the replaced bridge's `stopBridge` clears its own line; the new bridge sets its own on its next tick.

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #686 | 2026-12-01 | Initial feature design |
