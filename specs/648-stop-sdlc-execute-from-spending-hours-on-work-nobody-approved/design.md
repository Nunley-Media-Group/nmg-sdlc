# Design: Stop /sdlc-execute from spending hours on work nobody approved

**Issue**: #648
**Date**: 2026-11-29
**Status**: Approved
**Author**: Claude Code

## Overview

Two small controller changes make elapsed time visible and stop repeating an answered question. Three workflow-text changes tell the supervising session and the worker where the person's decision is needed.

## Controller (`scripts/sdlc-execute.mjs`, `superviseWorker`)

- `monitor` gains `longRunningAt` (dispatch time plus the threshold), `waitingMarker` (the marker's modification time last seen) and `waitingContinues`.
- `checkIn` resets `waitingContinues` when the marker's modification time differs from `waitingMarker`, including when the marker appears or goes.
- The wait before an `interval` check-in is `interval` without a marker, else `min(interval * 2^waitingContinues, max(interval, cap))`.
- The reason is `long_running` when the time has reached `longRunningAt`; otherwise the existing order (`interval`, `activity_unchanged`, `waiting_marker_stale`). A `long_running` report moves `longRunningAt` to the next multiple of the threshold after now, and adds `longRunning: { elapsedSeconds, thresholdSeconds }` to the report.
- A `continue` to an `interval` check-in with a marker increments `waitingContinues`. No other answer or reason does.
- `executeIssues` accepts `longRunningMs` and `waitingCheckInCapMs` for tests, as it accepts `checkInMs`. There is no command-line flag.

The report shape is otherwise unchanged, so the supervisor process and the hooks module pass the new reason and field through without change.

## Workflow text

- `workflows/execute/WORKFLOW.md`: the `continue` row names the backoff; the `redispatch` row says it reruns verify on a failed verify report and that `accept` routes to the repair; **Long-running stages** and **A finding that the spec is wrong** sit before **Gates stay with the controller**. Both use `halt`, which the table already reserves for a product or spec decision and for shared or production systems.
- `src/sdlc-prompt-snippets.mjs`: one sentence in the stage worker spawn prompt.
- `README.md`: the check-in report paragraph names `long_running` and the backoff.

## Steering alignment

- Product: `/sdlc-execute` stays autonomous; it asks only for decisions that are the person's.
- Technical: Node.js ESM, no platform-specific code, no wall-clock deadline (a report, not a timeout). `VERSION`, `package.json` and `.claude-plugin/plugin.json` move together to 4.27.0.
- Structure: runner behavior in `scripts/`, workflow text in `workflows/execute/`.

## Risks

| Risk | Mitigation |
|------|------------|
| A hung background command is noticed later because interval check-ins back off | `activity_unchanged` and `waiting_marker_stale` are not delayed, the cap is 30 minutes, and `long_running` arrives each hour |
| A supervising session halts a legitimately long stage | The rule allows `continue` when the spec's tasks require the operation |
