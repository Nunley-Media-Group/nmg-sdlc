# Requirements: Rerun only the checks a small fix can affect after a passed gate

**Issue**: #778
**Date**: 2026-12-09
**Status**: Approved
**Author**: Claude Code
**Related Spec**: specs/650-make-delivery-fast-validate-in-implement-carry-passed-results-forward-and-show-where-the-time-went/

## User Story

**As a** developer whose change has passed the gate and then gets a small review fix
**I want** the next gate run to repeat only the checks that fix can affect
**So that** a few changed lines do not cost another full gate

## Background

Since #650 a passed result is carried to a later head when nothing the validation depends on changed. Two cases still repeat most of the gate after a small fix.

In `src/sdlc-verification-runtime.mjs`, `carriable` refuses every carry when any changed path matches `selection.fallbackPaths`, whatever the validation declares it depends on, so editing one fixture there repeats a long validation whose `changed_paths` condition and surface sources do not include it. The coverage command (`coverageCheck`) always runs every selected test unless the whole gate is carried, and nothing of the last passing coverage report is reused. A validation opted into the selection is carried whole or runs every selected test again.

This narrows #650 AC2 and AC3 in one place: a changed fallback path no longer stops the carry of a validation whose declared dependencies exclude it.

## Acceptance Criteria

### AC1: A fallback path repeats only what depends on it

**Given** a validation that passed at a clean ancestor head and declares what it depends on (a `changed_paths` condition or the sources of its surfaces)
**When** the only later changes are outside those paths, and one of them matches `selection.fallbackPaths`
**Then** its result is carried, and its result and the gate explanation name the head it came from

### AC2: A validation that declares nothing still runs

**Given** a validation with no `changed_paths` condition and no surface sources
**When** any path that is not documentation, the verification report, a `.nmg-sdlc/` file or the version step changed
**Then** it runs again, as today

### AC3: Selected tests and their coverage are reused when the fix cannot affect them

**Given** a gate that passed with a coverage report at a clean ancestor head, and a later clean head that changes a few files
**When** the gate runs at the later head
**Then** only the selected tests that the changes can affect run again, in the opted-in validation and in the coverage command, and the earlier passed results and coverage of the other selected tests are used

### AC4: Doubt means run

**Given** a selected test whose dependencies the gate cannot establish, a changed file the earlier report does not know, or a changed test, configuration file or dependency lockfile that the test uses
**When** the gate decides what to reuse
**Then** that test runs again, and a changed file the earlier report does not know runs every selected test again

### AC5: The changed-line decision is as strict as a full run

**Given** reused coverage
**When** the gate checks the changed lines at the current head
**Then** every changed executable line is still required to be hit, each reused hit is a line of a file unchanged since the earlier head (so it sits at its current position), and coverage of a file changed since the earlier head is never taken from the earlier report

### AC6: Failed and incomplete results are never reused

**Given** an earlier result or coverage check that failed, was incomplete, was rejected or was recorded on a dirty tree
**When** the gate runs again
**Then** that check runs, and none of its tests or coverage is reused

### AC7: The reuse is visible before and after the run

**Given** a gate that will reuse results
**When** `--mode preview` runs, and when the gate's artifact is written
**Then** both list which tests run, which are reused, from which head, and the reason each test runs again

## Functional Requirements

| ID | Requirement | Priority |
|----|-------------|----------|
| FR1 | Decide carry per validation from its own declared dependencies, including for fallback paths | Must |
| FR2 | Reuse passed selected tests and their coverage that the later change cannot affect | Must |
| FR3 | `--fresh true` and the full tier still run everything | Must |
| FR4 | Document the reuse rules and what a project declares to benefit from them | Must |

## Out of Scope

- Skipping a check that the change can affect
- Changing which review findings need a fix or a new review
- Project-specific test caches
- Reusing tests of an `afterCoverage: true` validation, whose dependencies no coverage report records

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #778 | 2026-12-09 | Initial feature spec |
