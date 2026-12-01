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

A report is announced only after the main loop is idle for 5 seconds, and the write-spec Continue picker waits for an empty prompt box. While the person is typing or a turn is running, nothing says these are waiting: `announceReport` in `hooks/register.ts` holds the report silently, and a pending write-spec continuation shows only a one-time toast. The hooks module draws nothing in the band above the prompt.

## Acceptance Criteria

### AC1: Report waiting

**Given** a report file with no decision that has not been announced because the main loop is busy or the box has a draft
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

## Out of Scope

- Announcing reports earlier
- Changing when the Continue picker opens

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #688 | 2026-12-01 | Initial feature spec |
