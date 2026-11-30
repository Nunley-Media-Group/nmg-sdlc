# Tasks: Implement fails and loops on validations only verify can prepare

**Issue**: #673
**Date**: 2026-11-30
**Status**: Approved
**Author**: Rich Nunley

## Implementation Tasks

### T001: Accept the `preparedBy` declaration

**File(s)**: `src/sdlc-steering-runtime.mjs`
**Type**: Modify
**Depends**: none
**Acceptance**:
- A validation record with `preparedBy: "verify"` loads, and the loaded validation exposes the value (FR1).
- Any other `preparedBy` value fails with `steering_validation_invalid` naming `preparedBy` (FR1).
- A manifest without the key loads exactly as before (AC6).

### T002: Record left-for-verify in an implement-stage run

**File(s)**: `scripts/sdlc-verify-steering.mjs`, `src/sdlc-verification-runtime.mjs`, `scripts/verification-readiness.mjs`
**Type**: Modify
**Depends**: T001
**Acceptance**:
- The runner accepts `--stage implement` and refuses any other `--stage` value with `invalid_arguments` (FR2).
- With `--stage implement`, an applicable `preparedBy: "verify"` validation that is selected, or bound to no surface, is not run and takes no heavy-job slot; its entry has `applicable: true`, `effectiveStatus: "left_for_verify"` and `result: null`; the artifact lists its id in top-level `leftForVerify`; the ceiling ignores it; the runner prints `leftForVerify` and exits 0 when the ceiling is `null` (AC1, FR2).
- A surface-bound `preparedBy: "verify"` validation with no selected surface still passes as `surface_not_selected` (FR2).
- Without `--stage`, the same validation's provider runs at the current head and a prior `left_for_verify` entry is neither reused nor carried (AC3, FR4).
- With no `preparedBy` in the manifest, a `--stage implement` run writes no `left_for_verify` result and no `leftForVerify` key (AC6).
- `inspectVerificationArtifactRepair` accepts the status, computes the expected ceiling without it, and returns the required applicable ids as `leftForVerify` (FR2, FR3).

### T003: Route to verify and refuse the merge

**File(s)**: `scripts/sdlc-execute.mjs`, `scripts/sdlc-deliver.mjs`
**Type**: Modify
**Depends**: T002
**Acceptance**:
- A published head whose gate record has a `null` ceiling and a `left_for_verify` result routes to verify with no recorded failure (AC2, FR3).
- `gateFailing` excludes `left_for_verify` results, so a record with a failed required validation beside one routes to implement and names only the failed validation (AC5, FR3).
- `registeredGateStatus` returns no green status for a record in which a required applicable result is not `passed`, and the delivery merge check refuses such a record without attempting a merge (AC4, FR4).

### T004: Declare the smoke validations and document the contract

**File(s)**: `steering/manifest.json`, `workflows/write-code/WORKFLOW.md`, `references/steering-schema.md`, `CHANGELOG.md`
**Type**: Modify
**Depends**: T002
**Acceptance**:
- `repository.nmg-sdlc-smoke` and `repository.nmg-sdlc-smoke.full` declare `preparedBy: "verify"`, and the manifest validates (FR5).
- `workflows/write-code/WORKFLOW.md` step 3 runs the runner with `--stage implement`, and steps 4–5 state that a left-for-verify validation is not a failure, is not repaired, and is named in the handoff summary (FR6).
- `references/steering-schema.md` documents `preparedBy`, `--stage implement`, the `left_for_verify` status and the `leftForVerify` key (FR6).
- `CHANGELOG.md` `[Unreleased]` has one bullet for this fix ending with `(#673)`.
- `node scripts/skill-inventory-audit.mjs --check` exits 0.

### T005: Implement the Regression Scenarios

**File(s)**: `scripts/__tests__/sdlc-verification-runtime.test.mjs`, `scripts/__tests__/sdlc-execute.test.mjs`, `scripts/__tests__/sdlc-deliver.test.mjs`
**Type**: Modify
**Depends**: T003, T004
**Acceptance**:
- `@SCN001` (AC1): in `sdlc-verification-runtime.test.mjs`, an implement-stage run of a fixture manifest with a selected `preparedBy: "verify"` project-provider validation asserts the provider was not invoked, the `left_for_verify` entry, `leftForVerify`, and a `null` ceiling. It fails without the fix.
- `@SCN002` (AC2): in `sdlc-execute.test.mjs`, a gate record with a `null` ceiling and a `left_for_verify` result at the published head routes to verify.
- `@SCN003` (AC3): in `sdlc-verification-runtime.test.mjs`, a run without `--stage` over a prior `left_for_verify` record invokes the provider; a passed result gives a `null` ceiling and a failed result gives `Fail`.
- `@SCN004` (AC4): in `sdlc-deliver.test.mjs`, a gate record at the current head with a required `left_for_verify` result is refused and no merge command runs.
- `@SCN005` (AC5): in `sdlc-execute.test.mjs`, a gate record with one `left_for_verify` result and one failed required validation routes to implement and the failure names only the failed validation.
- `@SCN006` (AC6): in `sdlc-verification-runtime.test.mjs`, an implement-stage run of a manifest without `preparedBy` invokes every applicable provider and writes no `left_for_verify` result.
- Each test cites its `@SCN` tag, and `npm --prefix scripts test -- __tests__/sdlc-verification-runtime.test.mjs __tests__/sdlc-execute.test.mjs __tests__/sdlc-deliver.test.mjs` passes.

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #673 | 2026-11-30 | Initial defect tasks |
