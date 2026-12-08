# Root Cause Analysis: Fix reconcile, recovery and thread-refusal bugs from the #755 resume run

**Issue**: #767
**Date**: 2026-12-08
**Status**: Approved
**Author**: Claude Code
**Related Spec**: specs/764-fix-deliver-and-execute-bugs-from-the-first-projects-thread-run/

## Root Cause

1. `integrateDefaultHistory` in `scripts/start-issue.mjs` merged the default branch with a plain `git merge`, so the branch's prepared version commit conflicted with every later release.
2. `integrateDefault` in `scripts/sdlc-execute.mjs` auto-resolved only `VERSION` and `CHANGELOG.md`, not the mirrors technical steering declares.
3. `reconcileStagePublication` in `scripts/sdlc-safe-recoveries.mjs` took the newest first-parent non-merge commit as the implementation commit, which can be the controller's revert of its own version preparation.
4. Routing in `scripts/sdlc-execute.mjs` chose `start` only when no issue branch existed, so a forced start routed onward.
5. `scripts/sdlc-remote-coordination.mjs` and the branch cleanup reported every refusal with one generic code; the session proxy's refusal is permanent for the session.
6. `runSteeringValidations` in `src/sdlc-verification-runtime.mjs` diffed against the local base branch as given.

## Fix

- New `scripts/version-conflicts.mjs`: `resolveVersionConflicts` (takes the default side for `VERSION`, `CHANGELOG.md` and declared mirrors whose branch side differs from the merge base only by the version, and keeps the branch's `[Unreleased]` bullets), `conflictedPaths`, and `revertPreparedVersionLocally`. `scripts/sdlc-deliver.mjs` exports `declaredVersionArtifactPaths`.
- Start reverts an unreverted `feat|fix: deliver issue #N` before the merge, resolves version-only conflicts, and resets the local revert if the merge still fails. The merge queue uses the same resolver.
- Reconcile skips commits matching `controllerSubject(N)` (version preparation, its revert, verification and PR records).
- Routing runs `start` when `forced === 'start'`.
- `refusedBySession` recognizes the proxy refusal: `gate_status_refused_by_session` (no further posts this run), `merge_lock_refused_by_session`, and `remote_delete_refused` with the "Automatically delete head branches" hint.
- `freshestBaseRef` diffs against `refs/remotes/origin/<base>` when the local branch is its ancestor; the recorded `baseRef` is unchanged.

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #767 | 2026-12-08 | Initial design |
