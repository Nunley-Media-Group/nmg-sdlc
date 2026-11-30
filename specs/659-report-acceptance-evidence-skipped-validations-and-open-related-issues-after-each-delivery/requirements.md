# Requirements: Report acceptance evidence, skipped validations, and open related issues after each delivery

**Issue**: #659
**Date**: 2026-11-29
**Status**: Approved
**Author**: Claude Code
**Related Spec**: specs/650-make-delivery-fast-validate-in-implement-carry-passed-results-forward-and-show-where-the-time-went/

## User Story

**As a** developer running `/sdlc-execute`
**I want** a closing report for each delivered issue showing how each acceptance criterion was proven, which registered validations did not run, and which related issues are still open
**So that** I can see verification gaps and follow-up work without reading the verification artifacts

## Background

A delivered issue ends with `#N: MERGED and CLOSED` and a timing line (`#N: time ...`). Nothing summarizes which acceptance criteria were proven by what evidence, which registered validations were skipped, or what related work remains open. `resultLines` in `scripts/sdlc-execute-supervisor.mjs` keeps only the `MERGED and CLOSED` lines on success, so the headless result record (`.nmg-sdlc/execute/results/<session>.json`) drops the timing line and anything else printed per issue.

The evidence sources are the issue's review record (`.nmg-sdlc/verification/<N>-review.json`), its gate artifact (`.nmg-sdlc/verification/<N>.json`) and its `specs/<N>-<slug>/verification-report.md`, read from the issue's checkout before the delivered worktree is removed. Open state of related issues comes from `gh issue view`.

## Acceptance Criteria

### AC1: Each acceptance criterion with its evidence

**Given** an issue delivered by `/sdlc-execute` whose spec has acceptance criteria
**When** delivery completes
**Then** the closing report has one `#N: ACk <title> — <evidence>` line per acceptance criterion, where the evidence is the passing review-record row's evidence or, failing that, the Pass row's Evidence cell of `verification-report.md`, and is `not verified` when neither source has a passing entry for it

### AC2: Registered validations that did not run

**Given** the gate artifact for the delivered issue records validations whose `effectiveStatus` is not `passed`
**When** the closing report is produced
**Then** it has one `#N: validations not run: <id> (<status>), ...` line naming each such validation id and status, or `#N: validations not run: none` when every recorded validation passed

### AC3: Open related issues

**Given** the spec files or the issue body reference other issue numbers `#M`
**When** the closing report is produced
**Then** it has one `#N: open related issues: #M, ...` line listing, in ascending order, the referenced numbers that `gh issue view` reports as open issues (not pull requests), excluding the delivered issue itself, or `#N: open related issues: none`

### AC4: Report and timing line in the headless result

**Given** `/sdlc-execute` runs headless and delivers an issue
**When** the result record is written
**Then** `resultLines` keeps, in output order, the `#N: MERGED and CLOSED` line, the closing report lines and the `#N: time ...` timing line for that issue, and still drops other per-issue progress lines such as branch cleanup

### AC5: Missing evidence source does not block delivery

**Given** the spec, the review record and verification report, the gate artifact, or the related-issue lookup cannot be read
**When** the closing report is produced
**Then** the report has a `#N: closing report: <part> could not be read` line for each unreadable part in place of that part's lines, and the delivery still ends as `#N: MERGED and CLOSED` with controller exit status 0

## Functional Requirements

| ID | Requirement | Priority |
|----|-------------|----------|
| FR1 | Map each spec acceptance criterion to its recorded evidence or "not verified" | Must |
| FR2 | List registered validations that did not run for the delivered head | Must |
| FR3 | List open issues referenced as `#N` in the spec files or issue body, excluding the delivered issue | Must |
| FR4 | Include the timing line and closing report in `resultLines` output for successful runs | Must |
| FR5 | Report an unreadable source in the report without changing the delivery outcome | Must |

## Out of Scope

- Creating, labeling, or commenting on related issues
- Changing what counts as passing verification
- Using the GitHub dependency graph to find related issues

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #659 | 2026-11-29 | Initial feature spec |
| #659 | 2026-11-29 | Spec revised before delivery |
