# Requirements: Show what the pre-merge gate will run before it runs

**Issue**: #680
**Date**: 2026-12-01
**Status**: Approved
**Author**: Claude Code
**Related Spec**: specs/658-explain-what-a-verification-gate-will-run-and-warn-when-no-validation-is-registered/


> **Amended in 4.37.0:** the selection call now chooses the tests for every change, fallback paths included, and has no `all` answer. Nothing runs the whole suite: a call that fails 3 times is rejected as `selection_failed`. Where the text below says that a fallback path, a failed call or an `all` answer runs every test, or that a whole-suite run is flagged, the scenarios in `feature.gherkin` and `references/steering-schema.md` state the current behavior.

## User Story

**As a** developer supervising `/sdlc-execute`
**I want** the controller to say which validations the gate will run and why, before it dispatches the gate
**So that** I can see a whole-suite run caused by non-code files, or a gate that would validate nothing

## Background

The gate's selection reasons exist but are visible only in a worker's stderr. `explainSelection` in `src/sdlc-selection-explanation.mjs` lists each validation with its reason, names the paths that force a whole-suite run, and warns when no validation is registered. `runSteeringValidations` produces it before running, and only `scripts/sdlc-verify-steering.mjs` prints it, to stderr. `resolveChangeSelection` caches its selection in `.nmg-sdlc/verification/selection-<N>.json`. The controller dispatches the gate at the head of the merge queue after integrating the default branch and preparing the version.

## Acceptance Criteria

### AC1: Preview line and stage report

**Given** an issue at the head of the merge queue whose branch is integrated and versioned
**When** the controller is about to dispatch the gate
**Then** it prints `#N: gate will run: <id>, <id> — <id>: <reason>; <id>: <reason>`, naming the validations that will run and giving the reason of every applicable validation, and the stage report of that gate dispatch carries a `gatePreview` object with those ids and reasons

### AC2: Non-code whole-suite flagged

**Given** a preview whose whole-suite run is forced only by non-code paths
**When** the controller prints the preview
**Then** it also prints `#N: gate whole-suite forced by non-code files: <path> (<kind>), <path> (<kind>)` and the report's `gatePreview.nonCodeWholeSuite` is `true`

### AC3: Empty gate warned

**Given** a preview in which no validation runs and none is carried
**When** the controller prints the preview
**Then** it prints `#N: gate will run: nothing` followed by any applicable reasons, then `#N: warning: gate runs no validations`, and `gatePreview.empty` is `true`

### AC4: Preview content

**Given** a project with registered validations and a changed branch
**When** the preview is computed for issue N
**Then** it is `{ headSha, validations: [{ id, reason, runs, carried }], selected, nonCodeWholeSuite, nonCodePaths, empty, carriedFrom }`, where `validations` lists every applicable validation with the same reason text the explanation prints, `selected` is the ids with `runs: true`, `nonCodeWholeSuite` is true exactly when the selection is a fallback-path whole-suite run and every forcing path is a non-code path, `nonCodePaths` lists those paths with their kind, and `empty` is true exactly when no validation has `runs: true` and none has `carried: true`

### AC5: Carried gate

**Given** a gate that would carry every applicable result from an earlier head
**When** the preview is computed and printed
**Then** every validation has `runs: false` and `carried: true`, `carriedFrom` is that head, `empty` is `false`, no selection call is made, and the controller prints `#N: gate will run: nothing — <id>: carried: passed at <sha>, nothing it depends on changed` without the empty-gate warning

### AC6: The preview changes nothing the gate does

**Given** a preview computed for issue N at a head
**When** the gate then runs at that head
**Then** the preview wrote no gate artifact, the gate's selection is the stored one (`reused: true`) with no second selection call, and the gate runs the same validations it would have run without a preview

### AC7: Preview unavailable

**Given** the preview command fails or prints no valid preview
**When** the controller is about to dispatch the gate
**Then** it prints `#N: gate preview unavailable: <reasonCode>`, dispatches the gate as usual, and the stage report has no `gatePreview`

### AC8: Command-line output

**Given** `sdlc-verify-steering.mjs` run for an issue
**When** it is run with `--mode select`
**Then** its JSON has `explanation`, the explanation text, beside `selection`
**And when** it is run with `--mode preview`
**Then** its JSON is `{ "ok": true, "preview": <the AC4 object>, "explanation": <text> }` and no validation runs

## Functional Requirements

| ID | Requirement | Priority | Acceptance |
|----|-------------|----------|------------|
| FR1 | The preview reuses the cached selection, so the gate does not resolve selection a second time | Must | AC6 |
| FR2 | The preview does not change which validations the gate runs and writes no gate artifact | Must | AC6 |
| FR3 | `--mode select` JSON includes the explanation text | Should | AC8 |
| FR4 | The preview follows the gate's own carry check, so a carried gate is previewed as carried | Must | AC5 |
| FR5 | A failed preview never blocks or fails the gate dispatch | Must | AC7 |
| FR6 | The new controller lines and `gatePreview` are documented in `workflows/execute/WORKFLOW.md` and `README.md` | Must | AC1, AC2, AC3 |

## Out of Scope

- Changing selection rules or fallback paths
- Previews for the review dispatch, the implement stage, or `/sdlc-verify-full`
- Adding `gatePreview` to check-in reports

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #680 | 2026-12-01 | Initial feature spec |
