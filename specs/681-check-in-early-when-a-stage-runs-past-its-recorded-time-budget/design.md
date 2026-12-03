# Design: Check in early when a stage runs past its recorded time budget

**Issue**: #681
**Date**: 2026-12-01
**Status**: Approved
**Author**: Claude Code

## Overview

The shared-state module gains a stage-duration history and a pure budget function. The controller records an issue's handed-back stage runs when the issue ends, reads the budget of a stage when it dispatches it, and adds one `over_budget` reason to the check-in monitor. The status CLI reads the same history for its in-flight entries.

## Architecture

### `scripts/sdlc-shared-state.mjs`

- Constants: `STAGE_DURATION_KEEP = 20`, `STAGE_BUDGET_MIN = 3`, `STAGE_BUDGET_PERCENTILE = 0.8`, `STAGE_BUDGET_FACTOR = 1.5`.
- File `stage-durations.json` in `sharedStateDir`: `{ schemaVersion: 1, stages: { "<label>": [{ ms, issue, at }] } }`. An entry is valid when `ms` is a non-negative safe integer; invalid entries and a file of any other shape are dropped on read.
- `readStageDurations(cwd, { run })`: returns `{ "<label>": [ms, …] }` in recorded order. It reads `join(gitCommonDir(cwd), 'nmg-sdlc')` without creating the directory, and returns `{}` on any read or parse failure.
- `recordStageDurations(cwd, entries, { run, now })`: `entries` is `[{ label, ms, issue }]`. Under `withLock(dir, 'stage-durations', …)` it reads the valid current history, appends each entry with `at: now()`, keeps the last 20 per label, and writes with `writeAtomic`. An empty `entries` writes nothing.
- `stageBudget(durations)`: pure. Returns `null` for fewer than 3 durations; otherwise `{ expectedMs, thresholdMs }` with `expectedMs = sorted[ceil(0.8 × n) − 1]` and `thresholdMs = 1.5 × expectedMs`.

### `scripts/sdlc-execute.mjs`

- `stageTimes` entries gain `handedBack`. The stage timing is closed with `handedBack: true` where the worker returned a handoff, and `false` on every other close (the next dispatch after a lost handoff or redispatch, and the `finally` that ends the issue). `stageTimingLine` is unchanged.
- In the issue's `finally`, after the timing line: `recordStageDurations(cwd, stageTimes.filter((t) => t.handedBack && t.ms >= 1000).map(({ label, ms }) => ({ label, ms, issue })), { run, now })` inside `try/catch`, so a failure never changes the result.
- At dispatch, when the run is supervised: `budget = stageBudget(readStageDurations(cwd, { run })[label] ?? [])` inside `try/catch` (a failure means no budget). The label is the one given to `openStage`. `superviseWorker` receives `budget`.
- Check-in monitor: new field `budgetReported: false`. In `checkIn`, `overBudget = Boolean(budget) && !monitor.budgetReported && at - dispatchedAt >= budget.thresholdMs`. The reason order becomes `long_running`, `over_budget`, `wait_overdue`, `interval`, `activity_unchanged`, `waiting_marker_stale`. When `overBudget` holds and the reason is `long_running` or `over_budget`, the report carries `budget: { expectedSeconds, thresholdSeconds, elapsedSeconds }` (rounded seconds) and `monitor.budgetReported` is set. `monitor.lastCheckIn` is updated as for every report. The waiting-marker doubling never delays it.
- `over_budget` uses the existing `CHECK_IN_DECISIONS`.

### `scripts/sdlc-status.mjs`

- `collectParallelState` accepts `now = Date.now`, reads `readStageDurations` once (failure → `{}`), and adds `budget` to each `repository.inFlight` entry: `null` unless the controller is alive, `updatedAt` is a safe integer and `stageBudget` of the record's own `stage` label is not null; otherwise `{ expectedSeconds, thresholdSeconds, elapsedSeconds, overBudget }` with `elapsedSeconds` from `now() − updatedAt` and `overBudget = elapsed ≥ threshold`. The budget uses the recorded stage label, not the displayed `queue-head` / `queued` value.
- `renderParallel` is unchanged.

## API / Interface Changes

- New exports of `scripts/sdlc-shared-state.mjs`: `readStageDurations`, `recordStageDurations`, `stageBudget` and the four constants.
- New check-in reason `over_budget` and report field `budget`.
- New `budget` field on `sdlc-status --json` `parallel.repository.inFlight[]`.

## Data / Storage Changes

New file `<git-common-dir>/nmg-sdlc/stage-durations.json` and its transient `stage-durations.lock` directory. Nothing is committed.

## Error and state paths

- Missing, unparseable or wrongly shaped history: empty on read; replaced by a valid file on the next record (AC7).
- Lock timeout or write failure while recording: swallowed; the run's status and output are unchanged (AC7).
- No git common directory at dispatch: no budget (AC5 behavior).
- Unsupervised run: durations are recorded, no budget is read.

## Alternatives Considered

- Recording every closed stage timing: rejected by the owner; cut-off runs would distort the budget.
- A separate `over_budget` report after a coinciding `long_running`: rejected, since two reports about the same elapsed time would ask the supervisor twice.

## Trusted gate (owner direction, 2026-12-03)

The goal is that verify is trusted: a green registered gate at the exact head is the merge evidence.

- **Conventions.** `workflows/write-code/WORKFLOW.md` gains a Structure Conventions step that checks each changed file against the project's `## File-Size and Code-Shape Conventions` section. `references/trusted-gate.md` documents the section. This repository declares the controller test file limit in `steering/snippets/project-structure.md`; the line-count assertion leaves `scripts/__tests__/repository-surfaces.test.mjs`.
- **Validations.** `steering/manifest.json` registers `repository.test-layers`, `repository.plugin-surface`, `repository.current-specs`, `repository.version` (`scripts/check-version-bump.mjs`, `preparedBy: "verify"`) and `repository.contract-tests`, each `when: always`, with full-tier copies of the three cheap checks. `.github/workflows/nmg-sdlc-verify.yml` is deleted.
- **Upgrade path.** `scripts/trusted-gate.mjs` is an upgrade item wired into `scripts/sdlc-upgrade.mjs`: it detects a missing conventions section and CI-only merge-blocking steps, and applies only an approved, current proposal. The upgrade-project and onboard-project workflows describe it.
- **Scenarios.** This spec's `feature.gherkin` is unchanged. The scenarios for AC9–AC12 are in specs 584, 591 and 643, beside the tests that carry their tags.

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #681 | 2026-12-01 | Initial feature design |
| #681 | 2026-12-03 | Trusted gate section for AC9–AC12 (owner direction during delivery) |
