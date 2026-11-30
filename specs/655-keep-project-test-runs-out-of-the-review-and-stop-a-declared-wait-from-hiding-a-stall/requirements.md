# Requirements: Keep project test runs out of the review and stop a declared wait from hiding a stall

**Issue**: #655
**Date**: 2026-11-29
**Status**: Approved
**Author**: Claude Code

## User Story

**As a** maintainer delivering issues with `/sdlc-execute`
**I want** the review to judge a change from recorded evidence, and a declared wait to carry a bound the controller enforces
**So that** a delivery does not repeat validations in review or sit behind a stalled command while every check-in is answered `continue`

## Background

One delivery in a consumer project on 4.28.0 showed both defects.

In the `verify:review` phase the reviewer started a long project build and test script as a "probe". The script took a build lock. The review text allowed "small probes (a focused test, a one-off script, a single command)" and described heavy probes. Since 4.28.0 (#650) implement runs the validations and the gate carries their passed results, so a run in review repeats that work.

Later a cancelled run left a stale lock. The next run's four processes waited on it for 23 minutes and produced nothing. The worker had written its waiting marker, which names a command and nothing else. Behind that marker the controller doubles the time between `interval` check-ins (#648), a tracked background command suppresses `activity_unchanged`, and no report said how long the wait should have taken.

What existed before this change: `waiting_marker_stale` is sent once when a marker is one check-in interval old, and `long_running` each hour. Neither states an expectation, and neither tells the worker to act.

## Acceptance Criteria

### AC1: The review starts no test, build, device run or project script

**Given** the review phase text in `workflows/verify-code/WORKFLOW.md`, the generated `commands/sdlc-verify-code.md` and `agents/architecture-reviewer.md`
**When** a reviewer follows it
**Then** it starts no project test suite or single test, build, device or emulator run, project test or build script, or steering validation
**And** it reads the code, the spec and the recorded validation evidence
**And** read-only inspection (Git, `Grep`, `Read`, result records, the review scripts) stays allowed

### AC2: Missing or stale evidence is a finding

**Given** validation evidence the reviewer believes is missing, recorded for a different head, or not proving a criterion
**When** the reviewer records the review
**Then** it records a finding that names the gap
**And** it does not produce that evidence itself

### AC3: The worker states an expected duration and confirms progress

**Given** a stage worker about to end its turn while a background command runs
**When** it follows its spawn prompt
**Then** it writes the awaited command and a line `expected-minutes: N` to the waiting marker
**And** before it writes the marker, and each time it writes it again, it confirms the command is making progress and not only alive

### AC4: The doubling applies only inside the declared bound

**Given** a waiting marker
**When** the controller schedules the next `interval` check-in
**Then** the wait doubles only while the marker is younger than its expected duration
**And** a marker with no valid expected duration is bounded by the check-in interval

### AC5: An overdue wait prompts the worker and is reported

**Given** a waiting marker older than its bound
**When** the next check-in opportunity comes
**Then** the controller, once for that marker, sends the worker a prompt to diagnose instead of waiting: output growth, per-case results and lock holders
**And** it sends the supervising session a `wait_overdue` check-in whose `waiting` object carries `expectedSeconds`, `overdueSeconds` and `workerPrompted`
**And** that report is not delayed
**And** the controller reads no process CPU figures

### AC6: The supervising session does not continue an overdue wait by reflex

**Given** a `wait_overdue` check-in, or an `interval` check-in whose `overdueSeconds` is above zero
**When** the supervising session follows the execute workflow
**Then** it answers `continue` only with evidence of progress since the last report

### AC7: Tests and both hosts

**Given** the changes for AC1–AC6
**When** the test suite runs
**Then** tests cover each criterion
**And** the prompt and the report travel through the existing subagent prompt and check-in report paths, so the behavior is the same in Claude Desktop and the CLI

## Functional Requirements

| ID | Requirement | AC |
|----|-------------|----|
| FR1 | `workflows/verify-code/WORKFLOW.md` has a **Read; do not run** section in the review phase and no longer allows probes; `agents/architecture-reviewer.md` states the same rule; `commands/sdlc-verify-code.md` is regenerated | AC1, AC2 |
| FR2 | The stage worker spawn prompt in `src/sdlc-prompt-snippets.mjs` and the handoff reminder in `scripts/sdlc-execute.mjs` ask for `expected-minutes: N` and for confirmed progress | AC3 |
| FR3 | `scripts/sdlc-execute.mjs` reads `expected-minutes: N` (1 to `WAIT_EXPECTED_MAX_MINUTES`, 1440) from the waiting marker and applies the #648 doubling only while the marker is younger than that, or than the check-in interval when the marker declares none | AC4 |
| FR4 | `scripts/sdlc-execute.mjs` sends the diagnose prompt and the `wait_overdue` check-in once per marker modification time | AC5 |
| FR5 | `workflows/execute/WORKFLOW.md` has an **Overdue waits** section; `README.md` describes the bound, the report and the review rule | AC6 |

## Out of Scope

- Process-level CPU or I/O monitoring in the plugin. The worker and the supervising session measure progress; the controller compares a marker's age with its declared bound.
- A wall-clock deadline that stops a command. The controller prompts and reports; it stops nothing.
- The plugin exercise run that the review phase prescribes for plugin changes.
- Removing `waiting_marker_stale`.

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #655 | 2026-11-29 | Initial requirements |
