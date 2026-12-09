# Requirements: Plan an issue's spec hands-off when the person asks

**Issue**: #781
**Date**: 2026-12-09
**Status**: Approved
**Author**: Claude Code
**Related Spec**: specs/753-dont-ask-for-approval-again-after-a-spec-is-approved/

## User Story

**As a** person who delegates spec planning in Projects
**I want** to tell Claude to plan an issue's spec without asking me questions
**So that** spec planning does not wait on my answers

## Background

`/sdlc-run write-spec #N` with decision-card gates asks each interview question as a card and ends with an "Approve the spec-N plan?" card. The person wants an explicit, per-request way to have Claude settle those questions itself.

## Acceptance Criteria

### AC1: The opt-in is an explicit write-spec flag

**Given** `/sdlc-run write-spec --hands-off #N`
**When** the prompt is rendered
**Then** the hands-off planning rules come after the decision-card gate rules and ahead of the write-spec workflow, and `--hands-off` with any other workflow, without decision-card gates, or with a post-publication continuation is refused with `usage`

### AC2: Without the flag nothing changes

**Given** `/sdlc-run write-spec #N` without `--hands-off`
**When** the prompt is rendered
**Then** it is the decision-card gate rules followed by the workflow, as before

### AC3: Only the person turns it on

**Given** the hands-off rules and the orchestration guide
**When** a coordinator, another session, a schedule, a bot, a label or steering passes the flag without the person's own words
**Then** the spec is planned with the normal gates, and the opt-in covers only the issues the person's request names

### AC4: Questions are decided and recorded

**Given** a hands-off write-spec
**When** a material decision would have been asked
**Then** no card is asked, the decision is taken from the issue, the approved specs it touches, steering and the repository (the narrowest behavior where they are silent), and it is recorded with its evidence in a `## Assumptions` table in `requirements.md`

### AC5: The request is the approval

**Given** a hands-off write-spec whose plan passed the feasibility audit
**When** the plan is complete
**Then** it is posted for the person to read, no Approve, Revise or Stop card is asked, publication proceeds, and the request counts as standing approval for the issue's delivery

### AC6: True stops and verification are unchanged

**Given** a hands-off write-spec
**When** the issue contradicts another approved spec, or has no executable behavior
**Then** the contradiction is asked as one decision card (or stops without a decision tool) and the no-behavior stop is unchanged; execute's review and exact-head gate are unchanged

## Functional Requirements

| ID | Requirement | Priority |
|----|-------------|----------|
| FR1 | `sdlc-render-prompt.mjs --hands-off` is accepted only with `--consumer sdlc-write-spec --gates decision-cards` and no `--published` | Must |
| FR2 | `/sdlc-run` passes `--hands-off` through and strips it from the workflow's arguments; it is not bounced to the TUI | Must |
| FR3 | The README and orchestration guide document the opt-in | Must |

## Out of Scope

- A standing hands-off setting through an issue label or steering
- Hands-off draft-issue, onboarding, upgrade, steering or retro plans

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #781 | 2026-12-09 | Initial feature spec |
