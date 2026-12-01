# Design: Accept routine stage reports and check-ins without a supervisor turn

**Issue**: #682
**Date**: 2026-12-01
**Status**: Approved
**Author**: Claude Code

## Overview

A new pure module classifies a report as routine. The file supervisor consults it before writing a report: a routine report gets its decision file first, an auto line, and no wait. The controller adds the inputs the classifier needs to its reports, records the auto line in its output, and the session `wait` paths show undelivered auto lines once. The hooks module is unchanged: it already ignores a report that has a decision file.

## Architecture

### `scripts/sdlc-execute-routine.mjs` (new)

- `routineDecision(report)` → `'accept' | 'continue' | null`. Pure; no I/O.
- Stage (`kind === 'stage'`): `accept` when all AC1 conditions hold: `handoffFresh === true`; `handoff?.status === 'passed'`; `(report.escalation ?? null) === null`; `report.promptRefusal == null`; `!report.overlaps?.length`; `Array.isArray(report.outsideSpecPaths) && report.outsideSpecPaths.length === 0`; `!('unreadable' in report)`; `report.decisions.includes('accept')`; and for `stage === 'verify'`: `['pass','pr_evidence_satisfied'].includes(report.gate)`, `report.verification?.readiness` non-null with `Array.isArray(gaps) && gaps.length === 0`, and `Array.isArray(report.verification.nonPassing) && report.verification.nonPassing.length === 0`.
- Check-in (`kind === 'checkin'`): `continue` when `reason === 'interval'`, `activityChanged === true`, `waiting === null || waiting.overdueSeconds === 0`, `overBudget !== true`, `decisions.includes('continue')`.
- Anything else, including a missing or malformed field: `null`.
- `routineLine(report, action)`: `#<issue>: auto-accepted <stage> report seq <seq> (routine)` or `#<issue>: auto-continued <stage> check-in seq <seq> (routine)`.

### `scripts/sdlc-execute.mjs`

- Check-in monitor: before `monitor.lastCheckIn = at`, compute `activityChanged = monitor.changedAt > previousLastCheckIn` (the activity time changed at some check since the previous check-in report, or since dispatch for the first). Add `activityChanged` to the check-in report.
- Add `overBudget: boolean` to every check-in report: true when #681's budget applies to the stage run and `at - dispatchedAt >= budget.thresholdMs`, whether or not the one `over_budget` report was already sent.
- `verificationSummary` gains `nonPassing`: read `.nmg-sdlc/verification/<N>.json` through `readRegularEvidence` (`MAX_GATE_ARTIFACT_BYTES`); list `{ id, effectiveStatus }` for each result whose `effectiveStatus !== 'passed'`, excluding an other-tier skip (`applicable === false`, `effectiveStatus === 'skipped'`, non-null `tier` !== gate tier, where the gate tier is `full` for an artifact `tier` of `full` and `change` otherwise; an artifact without `tier` has no other-tier rows). Unreadable or malformed artifact → `nonPassing: null`.
- `decide`: when the decision carries a `line` string, push it to `output`.

### `scripts/sdlc-execute-supervisor.mjs`

- `fileSupervisor`: after `seq += 1`, `action = routineDecision(report-with-session-and-seq)`. When non-null: `writeExclusive(decision-<seq>.json, { schemaVersion: 1, session, seq, action, auto: true })`, `writeAtomic(auto-<seq>.json, { schemaVersion: 1, session, seq, line })`, then `writeAtomic(report-<seq>.json, …)` and return `{ action, line }` without polling. Otherwise the existing write-and-poll path.
- `takeAutoLines(dir, session)`: reads `auto-<seq>.json` files in ascending seq whose `session` matches, removes each after reading, returns their lines.
- `awaitSession` prepends `takeAutoLines` output (joined with `\n`, trailing newline) to the stdout of a report, worker or running return. A terminal result is returned unchanged: the controller's own stdout already carries the lines.
- `superviseExecute`'s yielded output prepends `takeAutoLines` likewise.
- `decideSession` refuses an auto-decided report through the existing `execute_report_decided` path (the decision file already exists).

### `workflows/execute/WORKFLOW.md` and `README.md`

Under **Supervise each report**: which stage reports and check-ins the controller answers itself, the `#N: auto-…` lines that appear at the top of the next output, that `auto: true` marks those decision files, and that every other report still needs `decide`. README's check-in/stage-report paragraph gains the same summary. Workflow edits follow the skill-creator procedure.

## API / Interface Changes

- New check-in report fields `activityChanged`, `overBudget`; new verify report field `verification.nonPassing`.
- Decision files may carry `auto: true`; new session files `auto-<seq>.json`.
- New output lines `#N: auto-accepted …` / `#N: auto-continued …`.

## Error and state paths

- Any field the classifier needs is missing or of the wrong type → `null` → supervisor decides (AC3).
- Gate artifact unreadable → `nonPassing: null` → not routine.
- `writeExclusive` of an auto decision fails → the error propagates as a controller failure, as any session write failure does today.
- A `wait` interrupted after taking auto lines but before printing loses those lines from the session view; the controller output still carries them.

## Alternatives Considered

- Stop recording other-tier rows in the gate artifact: rejected by the owner; it changes the gate, finalize and recovery contracts and can block every delivery if any consumer is missed.
- Classify in the hooks module: rejected; the controller already owns the report and the decision file, and writing the decision first needs no hooks change.

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #682 | 2026-12-01 | Initial feature design |
