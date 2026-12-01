# Requirements: Accept routine stage reports and check-ins without a supervisor turn

**Issue**: #682
**Date**: 2026-12-01
**Status**: Approved
**Author**: Claude Code

## User Story

**As a** developer running `/sdlc-execute`
**I want** the controller to answer reports that need no judgment on its own
**So that** each routine report does not cost a supervising-model turn and its wait

## Background

Every stage report and check-in waits for the supervising session to read it and run `decide`, even when it is a clean pass or a worker making steady progress. `fileSupervisor` (`scripts/sdlc-execute-supervisor.mjs`) writes `report-<seq>.json` and polls for `decision-<seq>.json`; `decideSession` writes the decision. No code classifies a report as routine; the judgment rules are prose in `workflows/execute/WORKFLOW.md`. The hooks module announces the lowest-numbered report that has no decision file.

A pre-merge gate in a tiered project records each validation of the other tier (in this repository `repository.tests.full` and `repository.nmg-sdlc-smoke.full`) as `applicable: false`, `effectiveStatus: "skipped"`. Those rows say the validation belongs to another kind of run, not that it was dodged.

## Acceptance Criteria

### AC1: Routine stage report accepted

**Given** a supervised stage report where `handoffFresh` is true, `handoff.status` is `passed`, `escalation` (when present) and `promptRefusal` are null, `overlaps` is absent or empty, `outsideSpecPaths` is empty and `unreadable` is absent, and `accept` is in `decisions`
**And** when the stage is `verify`: `gate` is `pass` or `pr_evidence_satisfied`, `verification.readiness` is present with no `gaps`, and `verification.nonPassing` is an empty list
**When** the controller produces the report
**Then** it writes `decision-<seq>.json` with `accept` and `auto: true` before `report-<seq>.json`, adds `#N: auto-accepted <stage> report seq <S> (routine)` to its output, and proceeds without waiting for `decide`
**And** no `report-<seq>.json` without a decision is ever visible, so the hooks module does not announce it

### AC2: Routine check-in continued

**Given** a supervised check-in report with reason `interval`, `activityChanged` true, `waiting` null or with `overdueSeconds` 0, `overBudget` not true, and `continue` in `decisions`
**When** the controller produces it
**Then** it writes `continue` with `auto: true` itself, adds `#N: auto-continued <stage> check-in seq <S> (routine)` to its output, and the worker keeps running

### AC3: Anything else goes to the supervisor

**Given** a report that fails any condition of AC1 or AC2 (including any check-in reason other than `interval`)
**When** the controller produces it
**Then** it writes only `report-<seq>.json` and waits for a `decide` from the supervising session as before

### AC4: Other-tier skips do not block; other non-passing results do

**Given** a verify stage report whose gate artifact has results
**When** `verification.nonPassing` is built
**Then** it lists every result whose `effectiveStatus` is not `passed`, except a result with `applicable: false`, `effectiveStatus: "skipped"` and a non-null `tier` other than the gate's tier (`change` for a `pre-merge` gate, `full` for a `full` gate)
**And** a result skipped because its `when` condition was false, and any failed, incomplete or `left_for_verify` result, is listed
**And** when the gate artifact cannot be read, `verification.nonPassing` is null and the report is not routine

### AC5: The supervising session sees what was auto-decided

**Given** one or more auto-decided reports since the supervising session last read output
**When** its next `wait`, `decide` or initial `supervise` call returns
**Then** that output begins with each auto line in sequence order, and each line appears in exactly one such output

## Functional Requirements

| ID | Requirement | Priority | Acceptance |
|----|-------------|----------|------------|
| FR1 | The routine check is a pure function of the report, with a test for each condition | Must | AC1, AC2, AC3, AC4 |
| FR2 | The supervising session's next `wait` output includes the auto lines | Must | AC5 |
| FR3 | `workflows/execute/WORKFLOW.md` and `README.md` describe which reports are auto-decided | Must | AC1, AC2 |
| FR4 | Check-in reports carry `activityChanged` and `overBudget`; verify stage reports carry `verification.nonPassing` | Must | AC2, AC4 |

## Out of Scope

- Auto-deciding `prompt`, `redispatch` or `halt`
- Changing the full-green gate, the merge route, or which rows the gate artifact records
- Auto-deciding reports of unsupervised runs, which have none

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #682 | 2026-12-01 | Initial feature spec |
