# Tasks: Keep Projects threads out of plan mode after a spec merge, and retry a merge when the base branch moved

**Issue**: #784
**Date**: 2026-12-09
**Status**: Approved
**Author**: Claude Code
**Related Spec**: specs/438-return-write-spec-to-native-plan-mode-after-merged-publication/

## Implementation Tasks

### T001: Record publications only during a hooks-started write-spec run

**File(s)**: `hooks/register.ts`, `steering/snippets/project-tech.md`
**Type**: Modify
**Depends**: none
**Acceptance**:
- `recordPublication` records nothing, leaves `writeSpec.pending` false and draws no band row when `writeSpec.active` is false; a backgrounded merge issue is tracked only while `writeSpec.active` is true (FR1).
- A Bash call that runs `sdlc-render-prompt.mjs` with `--consumer sdlc-write-spec` and `--gates decision-cards` sets `writeSpec.active`, `writeSpec.pending` and `writeSpec.exitPending` to false and clears `writeSpec.backgrounded` (FR2).
- A typed or pasted `/sdlc-write-spec` run and the hooks module's Continue prompt behave as before (AC2).
- The `write-spec Continue` row of the Hooks Module table in `steering/snippets/project-tech.md` says publications are recorded only during a write-spec run the hooks module started.
- `claude plugin test .` passes.

### T002: Retry a merge refused because the base branch was modified

**File(s)**: `scripts/publish-approved-spec.mjs`
**Type**: Modify
**Depends**: none
**Acceptance**:
- A `gh pr merge` failure matching `/base branch was modified/i`, on a pull request `mergedPrAtHead` does not prove merged, is retried at most 3 times; before each retry the helper waits `READINESS_POLL_MS` and runs `awaitPublicationReady` at the same exact head (FR3).
- A spent budget fails with `pr_merge_failed` and `attempts: 4`; a head change fails with `pr_head_changed`; readiness failures keep their reason codes (FR4).
- Any other merge failure fails with `pr_merge_failed` after one attempt (FR5).

### T003: Implement the regression scenarios

**File(s)**: `hooks/register.test.ts`, `scripts/__tests__/publish-approved-spec.test.mjs`
**Type**: Modify
**Depends**: T001, T002
**Acceptance**:
- `@SCN001` (AC1): in `hooks/register.test.ts`, for a session with no typed write-spec run and for a session whose earlier typed `/sdlc-write-spec` run is followed by a decision-card write-spec render, a merged publication and an empty-box turn end run no `/plan`, no `EnterPlanMode`, submit no prompt, and show no pending-continuation toast.
- `@SCN002` (AC2): in `hooks/register.test.ts`, a typed `/sdlc-write-spec` run's merged publication still submits one Continue prompt in plan mode at the turn end.
- `@SCN003` (AC3): in `scripts/__tests__/publish-approved-spec.test.mjs`, with the fake `gh` refusing `pr merge` with `Base branch was modified. Review and try the merge again.` once, `merge` checks readiness again and reports `merged: true` after two merge attempts at the same head; refused every time, it fails with `pr_merge_failed` after 4 attempts.
- `@SCN004` (AC4): in `scripts/__tests__/publish-approved-spec.test.mjs`, a merge refused with another message fails with `pr_merge_failed` after exactly one merge attempt.
- Each scenario fails without its fix and passes with it; `cd scripts && npm test -- publish-approved-spec` and `claude plugin test .` pass.

### T004: Record the change

**File(s)**: `CHANGELOG.md`, `VERSION` (delivery-owner only), `package.json` (delivery-owner only), `.claude-plugin/plugin.json` (delivery-owner only)
**Type**: Modify
**Depends**: T003
**Acceptance**:
- An `[Unreleased]` bullet says a write-spec run with decision-card gates no longer gets a plan-mode Continue prompt after a spec merge, and `publish-approved-spec.mjs merge` retries a merge refused because the base branch was modified, ending with `(#784)`.

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #784 | 2026-12-09 | Initial defect tasks |
