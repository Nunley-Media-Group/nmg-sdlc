# Requirements: Stop /sdlc-execute from spending hours on work nobody approved

**Issue**: #648
**Date**: 2026-11-29
**Status**: Approved
**Author**: Claude Code

> **Amended in 4.39.0:** a finding that the spec is wrong is repaired, not halted on: the supervisor accepts the failed review, prompts the repair worker with the fix and tells the person in one line. A long-running stage continues while its work is needed for the change to work properly and is progressing, and a worker may start a command over 30 minutes that the change needs. Only shared or production systems, money, unregenerable data and credentials still halt. Where the text below says otherwise, the scenarios in `feature.gherkin` state the current behavior.

## User Story

**As a** maintainer delivering issues with `/sdlc-execute`
**I want** the controller and its supervising session to notice when a stage has run for hours, and to stop for a decision when the approved spec turns out to be wrong
**So that** a delivery does not spend most of a day on work nobody approved

## Background

One delivery in a consumer project on 2026-11-29: implement took 35 minutes and the review 7 minutes. The implement repair then ran 9.5 hours and was stopped by the owner while less than half done. The review had found that a statement in the approved design was false. Its remedy was an infrastructure rebuild that the spec did not declare, that takes 8 to 13 hours, and that publishes to production storage. The supervising session sent that remedy to the repair worker with `prompt`. While the worker waited behind its waiting marker, the controller sent an `interval` check-in every 300 seconds, about 80 identical reports, each answered `continue`. No report said the stage had run for hours. Earlier, on the failed review, the supervising session chose `redispatch` to reach implement, and the controller reran the review.

## Acceptance Criteria

### AC1: A stage without a handoff for an hour is reported as long-running

**Given** a stage worker that has run for one hour without a handoff
**When** the next check-in opportunity comes
**Then** the report's reason is `long_running` and it carries `longRunning: { elapsedSeconds, thresholdSeconds }`
**And** the same report is sent at each further hour
**And** no other check-in carries `longRunning`

### AC2: Interval check-ins back off during a declared wait

**Given** a worker whose waiting marker is unchanged and whose last `interval` check-in was answered `continue`
**When** the controller schedules the next `interval` check-in
**Then** the wait doubles after each such answer, up to 30 minutes
**And** it returns to the configured interval when the marker changes or is removed
**And** `activity_unchanged`, `waiting_marker_stale` and `long_running` reports are not delayed and do not lengthen the wait

### AC3: The supervising session decides a long-running report deliberately

**Given** a `long_running` report
**When** the supervising session follows the execute workflow
**Then** it names the operation that is taking the time
**And** it halts with the elapsed time when the approved spec does not require that operation, when it will take hours more, or when it builds for or publishes to a shared or production system

### AC4: A finding that the spec is wrong halts for a decision

**Given** a failed review whose finding shows a statement of the approved spec is false, or whose remedy needs work the spec does not declare
**When** the supervising session follows the execute workflow
**Then** it halts with the finding and the options instead of sending the remedy to the repair worker

### AC5: The decision table says what redispatch does on a failed verify

**Given** a failed verify stage report
**When** the supervising session reads the decision table
**Then** it says that `redispatch` runs verify again at the same head and that `accept` routes the branch to the implement repair

### AC6: A worker does not start an undeclared long command

**Given** a stage worker about to start one command it expects to run longer than 30 minutes that the spec's tasks do not name
**When** it follows its spawn prompt
**Then** it does not start the command and reports it in its handoff as needing a decision

## Functional Requirements

| ID | Requirement | AC |
|----|-------------|----|
| FR1 | `scripts/sdlc-execute.mjs` sends a `long_running` check-in at `LONG_RUNNING_MS` (3 600 000) since dispatch and at each further multiple | AC1 |
| FR2 | `scripts/sdlc-execute.mjs` doubles the wait before the next `interval` check-in after each `continue` to one behind an unchanged waiting marker, capped at `WAITING_CHECK_IN_CAP_MS` (1 800 000) or the interval when that is longer | AC2 |
| FR3 | `workflows/execute/WORKFLOW.md` has a **Long-running stages** section and a **A finding that the spec is wrong** section, and its decision table states the verify behavior of `redispatch` | AC3, AC4, AC5 |
| FR4 | The stage worker spawn prompt in `src/sdlc-prompt-snippets.mjs` tells the worker not to start an undeclared command over 30 minutes | AC6 |

## Out of Scope

- A wall-clock deadline for a stage. Canonical commands still have none; the report asks for a decision.
- A flag for the long-running threshold or the backoff cap.
- Changes to review severity or to what a review may prescribe.
