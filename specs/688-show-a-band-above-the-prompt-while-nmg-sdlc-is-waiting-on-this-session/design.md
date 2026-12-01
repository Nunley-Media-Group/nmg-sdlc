# Design: Show a band above the prompt while nmg-sdlc is waiting on this session

**Issue**: #688
**Date**: 2026-12-01
**Status**: Approved
**Author**: Claude Code

## Overview

The hooks module keeps the lines the band should show, recomputes them whenever the waiting state can change, and asks the host to redraw when they differ. A `ui.render` hook for `AbovePrompt` draws them. Announce timing, the Continue submission and every toast are unchanged.

## Architecture

- `src/host-events.mjs` (no Node built-ins) gains the pure export `waitingBandLines({ report, published, continuationPending })`:
  - `report` is `null` or `{ seq, issue, stage }`. With a positive safe-integer `issue` and a non-empty string `stage` it yields `nmg-sdlc: report <seq> for #<issue> <stage> waits for this session to go idle`; otherwise `nmg-sdlc: report <seq> waits for this session to go idle`.
  - `continuationPending` true with a non-empty `published` yields `nmg-sdlc: write-spec published <#A, #B>; the Continue picker opens when the prompt box is empty`.
  - Returns the report line first, then the continuation line; an empty array when neither holds. Declared in `src/host-events.d.mts`.
- `hooks/register.ts`:
  - `Bridge` gains `waiting: { seq, issue, stage } | null`. `announceReport` sets it to the lowest undecided, unannounced report (reading `report-<seq>.json` with `readJsonFile` once per seq for `issue` and `stage`) when it returns without announcing, and to `null` when it announces or nothing is pending. Stopping or abandoning the bridge sets it to `null`.
  - Module state `bandLines: string[]`. `refreshBand($)` computes `waitingBandLines` from the live bridge's `waiting`, `writeSpec.published` and `writeSpec.pending`; when the joined text differs from the stored one it stores the lines and calls `$.ui.invalidate('ui.render')`. Errors are swallowed.
  - `refreshBand` is called after `announceReport` in each bridge tick, after the bridge stops, after `recordPublication`, and at the end of `submitContinuation` on every path.
  - `on('ui.render', { component: 'AbovePrompt' }, …)`: returns `next(e)` when `e.plugin` is not this plugin, `e.props.hasSurvey` is true, or `bandLines` is empty; otherwise a column `Box` with one `Text` per line.

## API / Interface Changes

- New export `waitingBandLines` in `src/host-events.mjs`.
- No command, CLI, or file format changes.

## Error and state paths

- Report file unreadable or without `issue` / `stage`: the short report line (FR4).
- Report announced, decided, or bridge ended: the report row is removed on the next refresh.
- Continuation submitted: `writeSpec.pending` is false, so the continuation row is removed; a failed submission sets it pending again and the row returns.

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #688 | 2026-12-01 | Initial feature design |
