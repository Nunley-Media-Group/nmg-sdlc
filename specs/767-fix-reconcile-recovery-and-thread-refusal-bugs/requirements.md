# Defect Report: Fix reconcile, recovery and thread-refusal bugs from the #755 resume run

**Issue**: #767
**Date**: 2026-12-08
**Status**: Approved
**Author**: Claude Code
**Related Spec**: specs/764-fix-deliver-and-execute-bugs-from-the-first-projects-thread-run/

## Reproduction

1. In a Projects thread with nmg-sdlc 4.55.1, resume `/sdlc-run execute #755` on a branch that already prepared its version while main released another version.

## Expected vs Actual

| | Description |
|---|-------------|
| **Expected** | Start reconciles the branch, the merge queue integrates the default branch, reconcile accepts the implementation commit, a redispatched start reruns start, refused thread writes are named plainly, and validations diff against the fresh default branch. |
| **Actual** | Start fails with `branch_reconcile_failed`; the queue raises `queue_integration_conflict` on `package.json` and `.claude-plugin/plugin.json`; reconcile rejects every subject because it reads the controller's own revert commit; a redispatched start starts a verify review; the gate status, merge lock and remote branch delete fail with generic codes and are retried; and a stale local `main` makes main's newer commits count as the issue's change. |

## Acceptance Criteria

### AC1: Version-only conflicts resolve in start and in the merge queue

**Given** an issue branch whose merge of the default branch conflicts only in `VERSION`, `CHANGELOG.md` and version mirrors declared in technical steering, where the branch changed those mirrors only in their version
**When** start reconciles the branch or the merge queue integrates the default branch
**Then** the default branch's side is taken, the branch's `[Unreleased]` changelog bullets are kept, and start first reverts the branch's own prepared version commit

### AC2: A mirror changed beyond its version stays a conflict

**Given** a conflicted mirror that the branch changed in more than its version
**When** the conflict is examined
**Then** it is not resolved automatically

### AC3: Controller commits are not the implementation commit

**Given** an integration merge with no stage commit, after the controller's own commits such as `Revert "feat: deliver issue #N"`
**When** safe recoveries reconcile the publication
**Then** the newest first-parent commit that is not a controller commit must carry the stage subject

### AC4: A redispatched start reruns start

**Given** a failed start whose run left an issue branch
**When** the supervisor redispatches it
**Then** start runs again with the guidance

### AC5: Session refusals are named

**Given** a cloud session whose proxy refuses commit-status and git-data writes and pushes to other branches
**When** the gate status, merge lock or remote branch delete is refused
**Then** the reason names the session refusal, the gate status is not retried, and the branch cleanup line says how to have GitHub delete the branch

### AC6: Validations diff against a fresh default branch

**Given** a local default branch behind its remote-tracking ref
**When** a validation run diffs the change against that base
**Then** it diffs against `origin/<base>`; a local branch that is ahead or diverged is kept

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #767 | 2026-12-08 | Initial defect report |
