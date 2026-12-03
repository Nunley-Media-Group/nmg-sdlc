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

### AC9: Declared conventions are followed by the implement stage

**Given** a project whose structure steering has a `## File-Size and Code-Shape Conventions` section
**When** the implement stage changes files
**Then** before handing off it checks each changed file against that section and repairs or reports any breach
**And** a project without the section behaves as before
**And** in this repository the 900-line assertion on the four `/sdlc-execute` controller test files is removed from `scripts/__tests__/repository-surfaces.test.mjs` and declared in `steering/snippets/project-structure.md`

Scenario: spec 584 `@SCN018`; spec 643 `@SCN007`.

### AC10: CI's checks run at implement and at the gate

**Given** the checks `.github/workflows/nmg-sdlc-verify.yml` ran: test layers, plugin surface, current specs and the version moved past the base branch
**When** the implement stage and the pre-merge gate run
**Then** each is a registered validation: `repository.test-layers`, `repository.plugin-surface`, `repository.current-specs`, and `repository.version`
**And** `repository.version` runs at the gate only, because the version is prepared at the head of the merge queue after implement
**And** `.github/workflows/nmg-sdlc-verify.yml` is removed

Scenario: spec 584 `@SCN014`; spec 591 `@SCN017`.

### AC11: No whole-suite run, and the contract tests always run

**Given** a change at the pre-merge gate
**When** the gate runs its tests
**Then** it runs the selected tests and always runs `repository.contract-tests`: the `*-contract.test.mjs` files and `repository-surfaces.test.mjs`
**And** no stage and no CI job runs the whole Jest suite

Scenario: spec 584 `@SCN014`; spec 643 `@SCN007`.

### AC12: Every project gets the model, with an upgrade path

**Given** a project that uses nmg-sdlc and has no conventions section, or has merge-blocking checks that run only in CI
**When** `/sdlc-upgrade-project` audits it
**Then** the trusted-gate item reports those findings and applies repairs only on per-group approval, and never rewrites a project's CI workflow without it
**And** onboarding guidance gives a new project the same model

Scenario: spec 584 `@SCN015`, `@SCN016`, `@SCN017`.

## Functional Requirements

| ID | Requirement | Priority | Acceptance |
|----|-------------|----------|------------|
| FR1 | At most one `over_budget` check-in per stage run | Must | AC6 |
| FR2 | An unreadable history file is treated as empty and does not fail the run | Must | AC7 |
| FR3 | `sdlc-status --json` shows each in-flight stage's budget when one applies | Should | AC8 |
| FR4 | The history is written under the shared-state lock with an atomic write | Must | AC1 |
| FR5 | `over_budget` is documented in `workflows/execute/WORKFLOW.md` and `README.md` | Must | AC4 |
| FR6 | A green registered gate at the exact head is sufficient evidence to merge; no CI job runs a check the gate does not | Must | AC10, AC11 |
| FR7 | File-size and code-shape conventions are declared in structure steering, not asserted by a test | Must | AC9 |
| FR8 | The always-run contract test set is declared in steering and stays small | Must | AC11 |
| FR9 | `/sdlc-upgrade-project` and onboarding carry the model to every project | Must | AC12 |

## Out of Scope

- Changing `--check-in-seconds` or the one-hour long-running threshold
- Showing the budget in the text output of `/sdlc-status`
- Budgets for unsupervised runs, which have no check-ins
- Configuring the history size, the percentile or the factor

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #681 | 2026-12-01 | Initial feature spec |
| #681 | 2026-12-03 | Owner direction during delivery: AC9–AC12 and FR6–FR9 (verify is trusted). Their scenarios are in specs 584, 591 and 643, where the tests are kept |
