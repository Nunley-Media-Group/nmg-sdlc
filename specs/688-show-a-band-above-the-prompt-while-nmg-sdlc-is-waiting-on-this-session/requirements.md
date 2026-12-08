# Requirements: Show a band above the prompt while nmg-sdlc is waiting on this session

**Issue**: #688
**Date**: 2026-12-01
**Status**: Approved
**Author**: Claude Code

## User Story

**As a** developer working in a session that runs nmg-sdlc
**I want** a row above the prompt while something is waiting for the session or the empty prompt box
**So that** I know why a report or the write-spec Continue picker has not appeared

## Background

A report that needs a decision is announced only after the main loop is idle for 5 seconds, and the write-spec Continue picker waits for an empty prompt box. While a turn is running or the person is typing, nothing says these are waiting: `announceReport` in `hooks/register.ts` holds the lowest report without a decision until `mainBusy` is false and the main loop has been idle for `NOTICE_IDLE_MS`, without looking at the prompt box, and a pending write-spec continuation shows a toast (`pendingContinuationNotice`) each time it is held. Routine reports never wait: the controller decides them itself (#682), writing the decision (`auto: true`) before the report file. The status line (#686) shows running stages, not a held report, and the run notification (#678) fires only when the run ends. The hooks module draws nothing in the band above the prompt.

## Acceptance Criteria

### AC1: Report waiting

**Given** a report file with no decision that has not been announced because the main loop is busy or has been idle for less than 5 seconds
**When** the band renders
**Then** it reads `nmg-sdlc: report <seq> for #N <stage> waits for this session to go idle`

### AC2: Continuation waiting

**Given** a pending write-spec continuation
**When** the band renders
**Then** it reads `nmg-sdlc: write-spec published #N; the Continue picker opens when the prompt box is empty`

### AC3: Nothing waiting

**Given** neither condition holds
**When** the band renders
**Then** the hook returns `next(e)` and no row is shown

## Functional Requirements

| ID | Requirement | Priority | Acceptance |
|----|-------------|----------|------------|
| FR1 | Surfaces that do not draw the band keep the existing toasts: every existing toast is still shown, with its text unchanged | Must | AC2 |
| FR2 | The band redraws when the waiting state changes | Must | AC1, AC2, AC3 |
| FR3 | When both conditions hold the band shows the report row, then the continuation row | Must | AC1, AC2 |
| FR4 | Several published issues are listed as `#A, #B` in publication order; a report without a readable issue or stage reads `nmg-sdlc: report <seq> waits for this session to go idle` | Must | AC1, AC2 |
| FR5 | While a survey holds the band, the hook returns `next(e)` | Must | AC3 |
| FR6 | An auto-decided report (#682), whose decision file has `auto: true`, never shows a row | Must | AC3 |
| FR7 | The status line (#686) and the run notification (#678) are unchanged | Must | AC1, AC2, AC3 |

## Out of Scope

- Announcing reports earlier
- Changing when the Continue picker opens

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #688 | 2026-12-01 | Initial feature spec |
| #688 | 2026-12-07 | AC1 no longer names the prompt box; Background corrected for the repeated toast and auto-decided reports (#682); added FR6 and FR7 |
