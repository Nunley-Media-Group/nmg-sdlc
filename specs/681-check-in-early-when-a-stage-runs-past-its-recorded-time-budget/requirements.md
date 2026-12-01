# Requirements: Check in early when a stage runs past its recorded time budget

**Issue**: #681
**Date**: 2026-12-01
**Status**: Approved
**Author**: Claude Code

## User Story

**As a** developer supervising `/sdlc-execute`
**I want** a check-in as soon as a stage runs much longer than that stage usually takes
**So that** a stalled worker is noticed without waiting for the next fixed interval

## Background

Check-ins come on a fixed interval (default 300 s) or after a fixed one-hour long-running threshold. Neither reflects how long a stage normally takes in this repository. The controller (`scripts/sdlc-execute.mjs`) times each dispatched stage in memory (`stageTimes`, `openStage`, `closeStage`) under a label such as `implement`, `verify:review` or `verify:gate`, prints them as the `#N: time` line, and keeps nothing across issues. Its check-in reasons are `long_running`, `wait_overdue`, `interval`, `activity_unchanged` and `waiting_marker_stale`. Repository-wide state lives under the git common directory (`scripts/sdlc-shared-state.mjs`).

## Acceptance Criteria

### AC1: Durations recorded

**Given** an issue whose execute run ends, merged or stopped
**When** the controller closes its stage timings
**Then** each recorded stage run's label and duration are appended to `<git-common-dir>/nmg-sdlc/stage-durations.json` as `{ ms, issue, at }` under its stage label, and only the most recent 20 entries per label are kept

### AC2: Which runs are recorded

**Given** stage runs of an issue that ended in different ways
**When** the durations are recorded
**Then** a run is recorded only when its worker handed back a handoff, passed or failed, and it lasted at least 1 second; a run cut off by a halt, a redispatch, a lost handoff or the controller stopping is not recorded

### AC3: Budget computation

**Given** the recorded durations of one stage label
**When** its budget is computed
**Then** with fewer than 3 durations there is no budget, and otherwise the expected duration is the nearest-rank 80th percentile (the element at position `ceil(0.8 × n)` of the durations sorted ascending) and the threshold is 1.5 × the expected duration

### AC4: Over-budget check-in

**Given** a supervised stage whose label has a budget when it is dispatched
**When** the time since its worker was dispatched reaches the threshold
**Then** the controller emits a check-in report with reason `over_budget` and a `budget` object `{ expectedSeconds, thresholdSeconds, elapsedSeconds }` at the next check, whatever the check-in interval, a waiting marker or the last check-in time

### AC5: Too little history

**Given** a stage label with fewer than 3 recorded durations
**When** the stage runs
**Then** no budget applies, no `over_budget` report is emitted, and check-ins behave as before

### AC6: At most one per stage run

**Given** a stage run that has passed its threshold
**When** it keeps running after an `over_budget` report answered `continue`
**Then** no second `over_budget` report is emitted for that run
**And** when `long_running` is due at the same check as the first over-budget observation, one `long_running` report carries the `budget` object and no `over_budget` report follows

### AC7: Unreadable or unwritable history

**Given** a history file that is missing, not JSON, or of another shape
**When** a stage is dispatched or an issue's durations are recorded
**Then** the history is treated as empty, the run does not fail, and recording replaces it with a valid file
**And** a failure to write the history does not change the run's exit status or output

### AC8: Status shows the budget

**Given** an in-flight issue whose controller is alive and whose recorded stage label has a budget
**When** `sdlc-status --json` runs
**Then** that in-flight entry has `budget: { expectedSeconds, thresholdSeconds, elapsedSeconds, overBudget }`, with elapsed time measured from the record's `updatedAt`
**And** an entry without a budget, or whose controller is not running, has `budget: null`

## Functional Requirements

| ID | Requirement | Priority | Acceptance |
|----|-------------|----------|------------|
| FR1 | At most one `over_budget` check-in per stage run | Must | AC6 |
| FR2 | An unreadable history file is treated as empty and does not fail the run | Must | AC7 |
| FR3 | `sdlc-status --json` shows each in-flight stage's budget when one applies | Should | AC8 |
| FR4 | The history is written under the shared-state lock with an atomic write | Must | AC1 |
| FR5 | `over_budget` is documented in `workflows/execute/WORKFLOW.md` and `README.md` | Must | AC4 |

## Out of Scope

- Changing `--check-in-seconds` or the one-hour long-running threshold
- Showing the budget in the text output of `/sdlc-status`
- Budgets for unsupervised runs, which have no check-ins
- Configuring the history size, the percentile or the factor

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #681 | 2026-12-01 | Initial feature spec |
