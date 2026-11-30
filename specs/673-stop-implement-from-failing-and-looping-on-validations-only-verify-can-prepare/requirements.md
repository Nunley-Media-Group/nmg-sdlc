# Defect Report: Implement fails and loops on validations only verify can prepare

**Issue**: #673
**Date**: 2026-11-30
**Status**: Approved
**Author**: Rich Nunley

## Reproduction

1. In a project whose `steering/manifest.json` has a required validation that only the verify worker can prepare (in nmg-sdlc: `repository.nmg-sdlc-smoke`, which needs `.nmg-sdlc/smoke/provisioned.json` and the `.nmg-sdlc/smoke/surfaces/` records), make a change that selects that validation (for example a change under `hooks/**`).
2. Run `/sdlc-execute #N`.
3. Let implement commit, push, and run its pre-handoff gate (`scripts/sdlc-verify-steering.mjs`).

## Expected vs Actual

| | Description |
|---|-------------|
| **Expected** | Implement's pre-handoff run does not run a validation that verify prepares and records no failure for it. With every other validation passing, the branch goes on to verify, which prepares and runs that validation once at the head that will merge. |
| **Actual** | The provider returns `failed` during implement, the gate record `.nmg-sdlc/verification/<N>.json` gets a `Fail` ceiling at that head, and the controller starts another implement worker on the same unchanged head. |

## Acceptance Criteria

### AC1: Implement does not fail a verify-prepared validation

**Given** a manifest validation declared `preparedBy: "verify"` and a change that selects it
**When** the registered runner runs with `--stage implement`
**Then** the validation's provider is not invoked, its result is recorded with `effectiveStatus: "left_for_verify"`, the record lists its id under `leftForVerify`, the record's `ceiling` is `null` when every other validation passed, and the runner exits 0

### AC2: The branch goes on to verify

**Given** an implement gate record at the current published head in which every validation passed except those recorded `left_for_verify`
**When** the controller routes the branch at that head
**Then** the next stage is verify, and no failure is recorded for the branch

### AC3: Verify runs it once at the merging head

**Given** a branch at a head whose gate record holds a `left_for_verify` result
**When** the registered runner runs without `--stage`
**Then** the validation's provider is invoked at that head, a `passed` result leaves the ceiling `null`, and a `failed` result sets the ceiling to `Fail`

### AC4: A left-for-verify result never permits a merge

**Given** a gate record at the current head in which a required validation is recorded `left_for_verify`
**When** delivery checks whether the head may merge
**Then** the head is not treated as green and no merge is attempted

### AC5: Other failures still return to implement

**Given** an implement gate record in which one validation is recorded `left_for_verify` and a required validation without the declaration is `failed`
**When** the controller routes the branch
**Then** the next stage is implement, and the recorded failure names the failed validation and not the left-for-verify one

### AC6: Validations without the declaration are unchanged

**Given** a manifest in which no validation declares `preparedBy`
**When** the registered runner runs with `--stage implement`
**Then** every applicable pre-merge validation runs, the record has no `left_for_verify` result and no `leftForVerify` key, and the ceiling is what a run without `--stage` produces

## Functional Requirements

| ID | Requirement | Priority |
|----|-------------|----------|
| FR1 | A validation in `steering/manifest.json` accepts the optional key `preparedBy` with the single value `"verify"`; any other value fails with `steering_validation_invalid` (`preparedBy`) | Must |
| FR2 | `scripts/sdlc-verify-steering.mjs` accepts `--stage implement` (any other value fails `invalid_arguments`). In that run an applicable `preparedBy: "verify"` validation whose surface is selected, or which is bound to no surface, is not run: it takes no heavy-job slot, is recorded `left_for_verify`, and does not raise the ceiling. A surface-bound one with no selected surface still passes as `surface_not_selected` | Must |
| FR3 | The controller routes a published head whose gate record has a `null` ceiling and only `left_for_verify` non-passing results to verify, and excludes `left_for_verify` results from the failing validations it reports | Must |
| FR4 | A run without `--stage` runs those validations at the current head and never reuses or carries a `left_for_verify` result; `registeredGateStatus` and the delivery merge check refuse a record in which a required applicable result is `left_for_verify` | Must |
| FR5 | nmg-sdlc's `repository.nmg-sdlc-smoke` and `repository.nmg-sdlc-smoke.full` validations declare `preparedBy: "verify"` | Must |
| FR6 | `workflows/write-code/WORKFLOW.md` runs the runner with `--stage implement` and describes the left-for-verify result; `references/steering-schema.md` documents `preparedBy`, `--stage implement`, the `left_for_verify` status and the `leftForVerify` key | Must |
| FR7 | Scenario tests cover the runner result, the controller routing in both directions, and the merge refusal | Must |

## Out of Scope

- Changing how the smoke provider provisions issues or records surfaces.
- Reusing a delivered smoke issue for a second delivery.
- Changing which validations a change selects.
- Carry-forward of passed results between implement and verify for validations implement does run.

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #673 | 2026-11-30 | Initial defect report |
