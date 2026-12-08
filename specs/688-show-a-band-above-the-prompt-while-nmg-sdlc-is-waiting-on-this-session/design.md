# Design: Show a band above the prompt while nmg-sdlc is waiting on this session

**Issue**: #688
**Date**: 2026-12-01
**Status**: Approved
**Author**: Claude Code

## Overview

The hooks module keeps the lines the band should show, recomputes them whenever the waiting state can change, and asks the host to redraw when they differ. A `ui.render` hook for `AbovePrompt` draws them. Announce timing, the Continue submission, every toast, the status line (#686) and the run notification (#678) are unchanged.

## Architecture

- `src/host-events.mjs` (no Node built-ins) gains the pure export `waitingBandLines({ report, published, continuationPending })`:
  - `report` is `null` or `{ seq, issue, stage }`. With a positive safe-integer `issue` and a non-empty string `stage` it yields `nmg-sdlc: report <seq> for #<issue> <stage> waits for this session to go idle`; otherwise `nmg-sdlc: report <seq> waits for this session to go idle`.
  - `continuationPending` true with a non-empty `published` yields `nmg-sdlc: write-spec published <#A, #B>; the Continue picker opens when the prompt box is empty`.
  - Returns the report line first, then the continuation line; an empty array when neither holds. Declared in `src/host-events.d.mts`.
- `hooks/register.ts`:
  - `Bridge` gains `waiting: { seq, issue, stage } | null`. `announceReport` sets it to the lowest undecided, unannounced report (reading `report-<seq>.json` with `readJsonFile` once per seq for `issue` and `stage`) when it returns because `mainBusy` is true or the main loop has been idle for less than `NOTICE_IDLE_MS`, and to `null` when nothing is pending, the lowest pending report was already announced, or it announces. On the announcing path it is set to `null` before the bounded `$.prompt.submit`, so a submit that is slow or fails leaves no row. `stopBridge` sets it to `null`, which covers `abandonBridge`.
  - A report with a decision file is never `waiting`: `announceReport` already drops every seq that has a `decision-<seq>.json`. `fileSupervisor` (`scripts/sdlc-execute-supervisor.mjs`) writes a routine report's decision, with `auto: true`, before its report file (#682), so an auto-decided report is never seen without its decision (FR6). No new check of `auto` is added.
  - Module state `bandLines: string[]`. `refreshBand($)` computes `waitingBandLines` from the live bridge's `waiting` (or, when that is `null`, the `waiting` of its `previous` bridge, which still services its own session), `writeSpec.published` and `writeSpec.pending`; when the joined text differs from the stored one it stores the lines and calls `$.ui.invalidate('ui.render')`. Errors are swallowed.
  - `refreshBand` is called in the `finally` of each bridge pass (`tick`), so a pass that returns early or throws from a `bounded(...)` engine call after `announceReport` still refreshes; in `stopBridge` and at the end of `abandonBridge`; after `recordPublication`; and at the end of `submitContinuation` on every path. A timer period that finds a pass still running writes only the heartbeat (`heartbeat`) and does not refresh the band.
  - `refreshBand` never calls `$.ui.status` or `$.ui.notify`, and `refreshDeliveryStatus`, `clearDeliveryStatus` and `notifyOutcome` are not changed (FR7).
  - `on('ui.render', { component: 'AbovePrompt' }, …)`: returns `next(e)` when `e.plugin` is not this plugin, `e.props.hasSurvey` is true, or `bandLines` is empty; otherwise a column `Box` with one `Text` per line.

## API / Interface Changes

- New export `waitingBandLines` in `src/host-events.mjs`.
- No command, CLI, or file format changes.

## Error and state paths

- Report file unreadable or without `issue` / `stage`: the short report line (FR4).
- Report announced, decided, or bridge ended: the report row is removed on the next refresh.
- Report auto-decided (#682): its decision file exists before its report file, so it is never `waiting` and no row is drawn (FR6).
- Continuation submitted: `writeSpec.pending` is false, so the continuation row is removed; a failed submission sets it pending again and the row returns.

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #688 | 2026-12-01 | Initial feature design |
| #688 | 2026-12-07 | Fitted `waiting` and the `refreshBand` call sites to the bounded bridge pass; added the FR6 and FR7 mechanisms |
