# Defect Report: Fix deliver and execute bugs from the first Projects-thread run

**Issue**: #764
**Date**: 2026-12-08
**Status**: Approved
**Author**: Claude Code
**Related Spec**: specs/760-fix-execute-in-cloud-threads/

## Reproduction

1. In a Projects thread with nmg-sdlc 4.54.2, run `/sdlc-run execute #755` from a detached checkout.

## Expected vs Actual

| | Description |
|---|-------------|
| **Expected** | Start, implement, verify and deliver run, and the PR is created and merged. |
| **Actual** | Every REST body arrives empty, so `pulls` POST returns 422 and deliver opens no PR. On the way there: the per-issue loop refuses the detached checkout; start refuses a branch forked after the spec merged from `spec/<branch>`; a second supervise renumbers reports from 1; a green gate is not auto-accepted; the prompt carries a stale selection section; and the verify comment uses refused GraphQL. |

## Acceptance Criteria

### AC1: REST bodies reach gh

**Given** a REST fallback call that sends its body with `gh api --input -`
**When** any default runner in `scripts/` runs it
**Then** the body is written to the child's stdin

### AC2: Detached primary checkout in the per-issue loop

**Given** a detached primary checkout and no issue worktree yet
**When** the per-issue loop reads the checkout
**Then** it does not fail with `issue_branch_unreadable`

### AC3: A branch forked after the spec merged is integrated

**Given** an issue branch with its own commits, forked from a default commit that holds this issue's approved spec, while the default branch has moved on
**When** start integrates the default history
**Then** it merges the default branch when the spec is unchanged at the fork point, the branch head and the default head, and otherwise stays `divergent_unproven`

### AC4: A second supervise numbers on

**Given** a session directory that already holds reports 1 to 3
**When** a second supervise of that session writes a report
**Then** that report is number 4

### AC5: Optional non-applicable skips are not non-passing

**Given** a gate artifact whose only non-passing results are optional (`required: false`) `applicable: false` skips, or other-tier skips
**When** `nonPassing` is read for the verify report
**Then** it is empty, while a required validation skipped by its `when` condition is still listed (#682 AC4)

### AC6: One current selection section

**Given** the rendered `/sdlc-execute` prompt
**When** it is rendered
**Then** it has one "Select specified issues" section, and that section doesn't mention `--retain-worker`

### AC7: The verify comment uses REST

**Given** the verify-code workflow
**When** it posts the verification report
**Then** it uses `gh api .../issues/N/comments`, never `gh issue comment`

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #764 | 2026-12-08 | Initial defect report |
