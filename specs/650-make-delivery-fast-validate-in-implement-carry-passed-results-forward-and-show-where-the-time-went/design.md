# Design: Make delivery fast: validate in implement, carry passed results forward, and show where the time went

**Issue**: #650
**Date**: 2026-11-29
**Status**: Approved
**Author**: Claude Code

## Overview

The verification runtime already reuses a passed result for an identical request at the same head (#643). This change adds a second, wider rule for a later head, and uses it so that the validations implement runs are the ones the merge-queue gate records.

## Carry-forward (`src/sdlc-verification-runtime.mjs`)

`carryContext(root, key, runtime, specDir)` reads the last record of the issue and returns null unless it is a schema-1 pre-merge record without a runtime error, written at a head that is a strict ancestor of the current head, for the same `steeringHash` and `specHash`, and the current tree is clean. It returns `{ fromHeadSha, artifact, changedSince, paths }`, where `changedSince` is `git diff --name-only A HEAD` and `paths` leaves out `.nmg-sdlc/` files, the spec's `verification-report.md`, `docPaths` matches and files whose whole change between the two heads is the version step (`versionOnlyBetween` in `src/sdlc-test-selection.mjs`, the two-commit form of `versionOnlyChanges`).

A validation is carriable when its earlier entry passed with evidence, its recorded identity is the carried head on a clean tree with the same `validationConfigHash`, its provider is `builtin.command` or a project provider (as for same-head reuse), and no path in `paths` is one it depends on or a fallback path. It depends on the paths of its `changed_paths` condition and the `sources` of the surfaces that bind it; a validation with neither depends on every path.

- **Whole gate.** When `paths` is empty and the earlier record passed with complete coverage and no selection rejection, every applicable validation must be carriable; then the record is written at once with the earlier selection, before any selection call. Otherwise the run proceeds normally.
- **Per validation.** In `execute`, after rejections, unselected surfaces and deferrals are handled, a carriable validation is carried. An opted-in validation also needs the earlier run to have run every test now selected inside its paths: the earlier selection was `all`, or it was `selected` and holds each such test.

A carried entry has this run's request (the earlier request with the current identity and run id), the earlier result with the current identity, `reused: { generatedAt }` and `carried: { fromHeadSha, generatedAt }`; a result carried twice keeps the head and time of the run that produced it. This shape is what `matchesRegisteredResults` and `inspectVerificationArtifactRepair` already require of a result at the gate head.

`--fresh true` (`reuse: false`) reads no prior record, so nothing is carried.

## Durations

`execute` records `durationMs` on a result that ran. The record gets `startedAt` and `durationMs`.

## Implement (`workflows/write-code/WORKFLOW.md`, `src/sdlc-prompt-snippets.mjs`)

A new section, "Validate Before Handoff", sits between "Commit and Push Implementation" and "Write Handoff". The worker header's 30-minute rule names the runner as its one exception. A record that failed at the handed-off head is already routed back to implement by the controller, so no controller change is needed for a worker that hands off with a failing run.

## Controller (`scripts/sdlc-execute.mjs`)

- `reviewCurrent` returns `minorFindingsRepaired(...)` for a record whose status is `findings`: every finding is `minor` or `info` and names files, `reviewFindings` adds no implied blocking finding for a failing row, the reviewed head is an ancestor, and `repairScope(record, repairPathsSince(...)).scoped` holds. The first gate dispatch after that prints one line.
- Each dispatch opens a stage timer that closes when its handoff is read, the next stage is dispatched, or the issue ends. `stageTimingLine` prints the runs of at least a second.
- The review and gate phase instructions describe the new order.

## Alternatives Considered

- **Skip the queue-head gate when implement passed.** Rejected: the record must exist at the head delivery merges, and the runner is where the rule for what still holds belongs.
- **Carry by file disjointness alone.** Rejected: the project already declares what each validation depends on; anything undeclared runs.

## Risks

- A semantic dependency the project did not declare (validation A depends on paths outside its `changed_paths` condition and surfaces) would be carried. The same declaration already decides whether the validation runs at all, and `fallbackPaths` and `--fresh true` remain.
- Implement stages take longer, by the duration of the validations. The merge-queue gate and failed-gate cycles they replace are longer.
