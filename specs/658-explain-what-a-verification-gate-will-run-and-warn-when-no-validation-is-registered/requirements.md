# Requirements: Explain what a verification gate will run and warn when no validation is registered

**Issue**: #658
**Date**: 2026-11-29
**Status**: Approved
**Author**: Claude Code


> **Amended in 4.37.0:** the selection call now chooses the tests for every change, fallback paths included, and has no `all` answer. Nothing runs the whole suite: a call that fails 3 times is rejected as `selection_failed`. Where the text below says that a fallback path, a failed call or an `all` answer runs every test, or that a whole-suite run is flagged, the scenarios in `feature.gherkin` and `references/steering-schema.md` state the current behavior.

## User Story

**As a** developer running a verification gate
**I want** a readable explanation of which validations and tests the current diff selects and why, and a visible warning when no validation is registered
**So that** I can see a whole-suite run or an empty gate before it costs time or passes silently

## Background

`scripts/sdlc-verify-steering.mjs --mode select` stores the change selection and prints `{ ok, selection }` as JSON. `resolveChangeSelection` in `src/sdlc-test-selection.mjs` records `mode`, `reason` (`selected`, `selection_empty`, `fallback_path`, `selection_failed`, `selection_all`) and only the first matching `fallbackPath`, not the glob it matched. In `src/sdlc-verification-runtime.mjs`, `validationResultCoverage` returns `complete: true` and `verificationCeiling` returns `null` when the manifest registers zero validations, so such a gate passes with nothing in its output to show that nothing ran.

## Acceptance Criteria

### AC1: Selection explanation printed before the gate runs

**Given** a diff and a project manifest with registered validations
**When** the gate's selection is resolved (including `--mode select`)
**Then** a readable explanation lists each registered validation and each selected test with the reason it runs or does not, before any validation runs

### AC2: Fallback-forced whole-suite run is named

**Given** a changed path that matches a fallback path
**When** the selection is explained
**Then** the explanation states that every test runs and names each changed path that matches a fallback glob, together with that glob

### AC3: Non-code-only fallback is flagged

**Given** every changed path that forced the whole-suite run is a non-code file (documentation, steering text, workflow file, ignore file, or `VERSION`)
**When** the selection is explained
**Then** the explanation flags that only non-code files forced the whole-suite run, and it names each path's non-code class

### AC4: Zero registered validations is a visible warning

**Given** a project whose `steering/manifest.json` registers zero validations
**When** the gate runs
**Then** the gate artifact records a `no_validation_registered` warning, the gate CLI prints that warning, and the gate ceiling is unchanged by it

### AC5: Existing JSON output stays compatible

**Given** a consumer that reads `{ ok, selection }` from `--mode select`
**When** the explanation is added
**Then** stdout is still a JSON object whose `ok` and `selection` fields keep the same names and meanings, and the explanation is written to stderr. Since #680 the same explanation text is also carried on stdout as an `explanation` field beside `selection`, so stdout is `{ ok, selection, explanation }`

## Functional Requirements

| ID | Requirement | Priority |
|----|-------------|----------|
| FR1 | Produce a human-readable selection explanation that lists each registered validation and each selected test with its reason, and print it on stderr before any validation runs | Must |
| FR2 | Name every changed path that matches a fallback glob, with the glob, when a fallback path forces every test | Must |
| FR3 | Flag a fallback-forced run whose forcing paths are all non-code files, classified deterministically from the path (documentation, steering text, workflow file, ignore file, `VERSION`) | Must |
| FR4 | Record a `no_validation_registered` warning in the gate artifact, print it from the gate CLI, and leave the ceiling unchanged | Must |
| FR5 | Keep the existing `--mode select` stdout JSON fields `ok` and `selection` unchanged; #680 adds `explanation` beside them | Must |

## Out of Scope

- Changing which tests, surfaces or validations are selected
- Changing fallback path globs in any manifest
- Failing a gate that has zero registered validations
- Changing the selection call's prompt or answer schema

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #658 | 2026-11-29 | Initial feature spec |
| #680 | 2026-12-01 | AC5 and FR5: `--mode select` stdout gains an `explanation` field beside `ok` and `selection` (#680 AC8, FR3) |
