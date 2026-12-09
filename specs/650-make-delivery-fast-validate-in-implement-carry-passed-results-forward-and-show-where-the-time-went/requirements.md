# Requirements: Make delivery fast: validate in implement, carry passed results forward, and show where the time went

**Issue**: #650
**Date**: 2026-11-29
**Status**: Approved
**Author**: Claude Code

## User Story

**As a** maintainer delivering issues with `/sdlc-execute`
**I want** a change to meet the pre-merge validations once, while the implementer still holds its context, and to see where a delivery's time went
**So that** verification still proves the change meets the spec without the delivery taking hours

## Background

Measured over 16 days of `/sdlc-execute` runs in three projects: implement has a median of 11–19 minutes and the review 3–5 minutes, while a passing merge-queue gate takes 20–25 minutes and is the first time the change meets the validations. Gate attempts that did not pass cost about 14 hours in that period, each followed by a new implement stage, a new review and a new gate. 10 of 22 failed reviews had only `minor` findings and each cost a second review. A verification record held no durations.

The validations themselves are not reduced. What changes is when they first run and when a result that still holds is run again.

## Acceptance Criteria

### AC1: A whole passed gate is carried over changes no validation depends on

**Given** a passed pre-merge record at head A and a clean head B that descends from A with the same spec, steering and validation configuration
**When** the only paths changed between A and B match `docPaths`, are the verification report, are under `.nmg-sdlc/`, or are files whose whole change is the project version step
**Then** the runner writes a passing record at B in which every applicable result is carried, with `carried: { fromHeadSha, generatedAt }` on each and on the record
**And** no provider runs, no selection call is made and no coverage run is made

### AC2: A validation is carried when its declared paths did not change

**Given** other paths changed between A and B
**When** a validation's `changed_paths` condition and the `sources` of its surfaces match none of them (a changed fallback path outside them no longer stops the carry, #778)
**Then** its passed result is carried and the other validations run
**And** a validation that declares neither a `changed_paths` condition nor a surface runs

### AC3: A result is never carried when it may no longer hold

**Given** a prior record
**When** the tree is dirty, the earlier head is not an ancestor, the spec, steering or validation configuration differs, the earlier result did not pass, a fallback path the validation depends on changed (#778: only a validation that declares neither a `changed_paths` condition nor surface sources depends on every path), or the run is `--fresh true`
**Then** nothing is carried from it
**And** an opted-in validation of a `selected` run is carried only when the earlier run ran every test now selected inside the validation's paths

### AC4: A carried record satisfies the registered-result checks

**Given** a record with carried results at head B
**When** the controller and delivery inspect it
**Then** `inspectVerificationArtifactRepair` reports no gap and `matchesRegisteredResults` accepts it for B

### AC5: Records carry durations

**Given** a pre-merge run
**When** it writes its record
**Then** each result that ran has `durationMs` and the record has `startedAt` and `durationMs`

### AC6: Implement validates before it hands off

**Given** the implement workflow and worker header
**When** the worker has committed and pushed the implementation
**Then** it is told to exercise what it changed, integrate the default branch, run the registered runner, repair what fails through Repair and Reverify, and hand off when the runner passes
**And** the runner is exempt from the 30-minute rule, and the report and finalizer stay with verify

### AC7: A review with only minor findings is not repeated

**Given** a review that returned only `minor` (and `info`) findings, each naming its files, with no failing row
**When** a repair lands that touches only those files
**Then** `/sdlc-execute` dispatches the gate phase without a second review and says so
**And** a `major` or `blocking` finding, a failing row, a finding that names no file, or a repair outside those files is reviewed again

### AC8: An issue prints where its time went

**Given** an issue whose stages were dispatched
**When** the issue ends, for any reason
**Then** the controller prints one line with the total and each stage run's elapsed time, omitting runs under a second

## Functional Requirements

| ID | Requirement | Priority | Notes |
|----|-------------|----------|-------|
| FR1 | Whole-gate carry-forward in the verification runtime | Must | AC1, AC3, AC4 |
| FR2 | Per-validation carry-forward by declared dependency | Must | AC2, AC3, AC4 |
| FR3 | Durations in the verification record | Must | AC5 |
| FR4 | Implement workflow section "Validate Before Handoff" and worker-header exemption | Must | AC6 |
| FR5 | Controller skips a second review after a scoped repair of minor-only findings | Must | AC7 |
| FR6 | Controller prints stage times when an issue ends | Must | AC8 |

## Out of Scope

- Reducing or weakening any project validation, selection check or coverage check.
- Running the gate phase without a worker, or removing the verification report.
- Carrying results across a change of spec, steering or validation configuration.
- A cap or timeout on any stage.
