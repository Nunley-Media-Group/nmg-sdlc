# Defect Report: Use REST for the execute auth preflight and draft-issue creation in cloud sessions

**Issue**: #757
**Date**: 2026-12-08
**Status**: Approved
**Author**: Claude Code
**Related Spec**: specs/743-use-only-githubs-rest-api-so-nmg-sdlc-works-in-cloud-threads/

## Reproduction

1. In a Claude Code Projects thread with nmg-sdlc 4.53.0, run `/sdlc-run execute #755` on an issue with an approved spec.
2. In the same kind of thread, approve a `/sdlc-run draft-issue` plan.

## Expected vs Actual

| | Description |
|---|-------------|
| **Expected** | Execute starts its first stage worker, and draft-issue creates the issue. |
| **Actual** | `supervise` exits 1 with `gh auth status failed` (`gh auth status` calls the GH_TOKEN invalid though `gh api user` works), and the plan's `gh issue create` is refused as porcelain. |

## Acceptance Criteria

### AC1: The execute preflight uses REST

**Given** a session whose `gh api` REST calls work
**When** `runExecute` checks GitHub authentication
**Then** it runs `gh api user` and never `gh auth status`, and continues when that succeeds

### AC2: A real auth failure still stops the run

**Given** `gh api user` fails
**When** `runExecute` starts
**Then** it stops with `GitHub authentication failed (gh api user)` before any worker starts

### AC3: draft-issue creates issues over REST

**Given** the draft-issue workflow
**When** it writes the plan's `ghCreateArgs`
**Then** they call `gh api repos/{owner}/{repo}/issues --method POST`, never `gh issue create`

## Functional Requirements

| ID | Requirement | Priority |
|----|-------------|----------|
| FR1 | No nmg-sdlc runtime or workflow uses `gh auth status` as a gate | Must |
| FR2 | README's prerequisite names `gh api user` | Should |

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #757 | 2026-12-08 | Initial defect report |
