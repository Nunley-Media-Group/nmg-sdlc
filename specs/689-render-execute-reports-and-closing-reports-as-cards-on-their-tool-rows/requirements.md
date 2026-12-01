# Requirements: Render execute reports and closing reports as cards on their tool rows

**Issue**: #689
**Date**: 2026-12-01
**Status**: Approved
**Author**: Claude Code

## User Story

**As a** developer watching `/sdlc-execute`
**I want** each controller report and closing report drawn as a short card on its Bash row
**So that** I can read a stage's outcome without parsing JSON

## Background

Controller output in the transcript is a header line, a JSON block and decide commands, or `#N:` closing-report lines. `reportOutput` in `scripts/sdlc-execute-supervisor.mjs` prints `NMG_SDLC_EXECUTE_REPORT: …`, the report JSON and the decide commands; closing-report lines match `CLOSING_REPORT_LINE` in `scripts/sdlc-closing-report.mjs`. The hooks module draws nothing on tool rows.

## Acceptance Criteria

### AC1: Report card

**Given** a Bash row whose command runs `sdlc-execute.mjs` `supervise`, `wait` or `decide` and whose output has an `NMG_SDLC_EXECUTE_REPORT` block
**When** the row renders
**Then** under the original row a card shows the issue, stage, report kind, gate, finding count, check-in reason when present, and the allowed decisions

### AC2: Closing report card

**Given** that output contains `#N: MERGED and CLOSED` and closing-report lines
**When** the row renders
**Then** the card shows a table of acceptance criteria with their evidence, the validations not run, and the open related issues

### AC3: Other rows unchanged

**Given** any other row, or output that does not parse
**When** it renders
**Then** the hook returns `next(e)` unchanged

## Functional Requirements

| ID | Requirement | Priority | Acceptance |
|----|-------------|----------|------------|
| FR1 | The original row stays in the rendered tree | Must | AC1, AC2 |
| FR2 | Parsing lives in a pure, Node-free function that uses the closing-report line forms `sdlc-closing-report.mjs` exports, with one definition of those forms | Must | AC1, AC2, AC3 |
| FR3 | The gate and finding count are shown only when the report carries a `gate` string and a `verification.issues` array; the finding count is that array's length | Must | AC1 |
| FR4 | Each report block and each delivered issue in one output gets its own card, in output order | Must | AC1, AC2 |
| FR5 | A `closing report: <part> could not be read` line is shown as its own row of that issue's card | Must | AC2 |

## Out of Scope

- Interactive decide buttons
- Changing the controller's printed output

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #689 | 2026-12-01 | Initial feature spec |
