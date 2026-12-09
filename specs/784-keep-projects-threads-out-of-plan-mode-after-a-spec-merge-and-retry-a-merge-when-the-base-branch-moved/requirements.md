# Defect Report: Keep Projects threads out of plan mode after a spec merge, and retry a merge when the base branch moved

**Issue**: #784
**Date**: 2026-12-09
**Status**: Approved
**Author**: Claude Code
**Related Spec**: specs/438-return-write-spec-to-native-plan-mode-after-merged-publication/

## Reproduction

1. In a session with the nmg-sdlc hooks module loaded and a surface attached, run write-spec through `/sdlc-run write-spec #N`, which renders the workflow with `sdlc-render-prompt.mjs --gates decision-cards` and never runs the hooks-registered `/sdlc-write-spec` command.
2. Publish the approved spec with `publish-approved-spec.mjs merge --issue N --dir specs/N-slug` and let the call return the merged JSON.
3. End the turn with an empty prompt box: the hooks module runs `/plan` (or calls `EnterPlanMode`) and submits the post-publication Continue prompt.
4. Separately, run `publish-approved-spec.mjs merge` for two ready spec pull requests at the same moment: GitHub refuses one `gh pr merge` with `Base branch was modified. Review and try the merge again.` and that run fails with `pr_merge_failed`.

## Expected vs Actual

| | Description |
|---|-------------|
| **Expected** | A write-spec run with decision-card gates gets no Continue prompt and keeps its permission mode; a merge refused only because the base branch moved is retried after readiness and the exact head are checked again. |
| **Actual** | The hooks module records every merged publication, whatever started write-spec, and switches the session to plan mode at the turn end; the merge helper calls `gh pr merge` once and fails on a moved base branch. |

## Acceptance Criteria

### AC1: No plan mode after a publication with decision-card gates

**Given** a session that runs write-spec with decision-card gates
**When** a spec publication merges and the turn ends
**Then** the hooks module submits no Continue prompt, and the session keeps its permission mode

### AC2: The TUI continuation is unchanged

**Given** `/sdlc-write-spec` was started as a typed command
**When** a spec publication merges and the turn ends
**Then** the Continue prompt opens in plan mode as today

### AC3: A modified base branch is retried

**Given** a ready spec pull request and another merge that lands at the same moment
**When** GitHub refuses the merge because the base branch was modified
**Then** the script checks readiness and the exact head again and retries a bounded number of times, and then either merges or fails with `pr_merge_failed`

### AC4: Other merge failures are not retried

**Given** a merge refused for another reason
**When** the script runs
**Then** it fails at once, as today

## Functional Requirements

| ID | Requirement | Priority |
|----|-------------|----------|
| FR1 | The hooks module records a merged write-spec publication, marks the Continue prompt pending, and shows the pending-continuation toast or band row only while a write-spec run that the hooks module started (the typed or pasted `/sdlc-write-spec` command, or its own Continue prompt) is active. | Must |
| FR2 | A Bash call that renders the write-spec workflow with `--gates decision-cards` (`sdlc-render-prompt.mjs --consumer sdlc-write-spec ... --gates decision-cards`) ends any hooks-started write-spec run in that session, so its later publications are not recorded and no Continue prompt or plan mode follows. | Must |
| FR3 | `publish-approved-spec.mjs merge` treats a `gh pr merge` failure whose output contains `Base branch was modified` (case-insensitive), on a pull request not already merged at the ready head, as retryable: it waits one readiness poll interval, waits for readiness again at the same exact head, and runs `gh pr merge --squash --match-head-commit <head>` again, for at most 3 retries (4 merge attempts in all). | Must |
| FR4 | When the retries are spent, the helper fails with `pr_merge_failed` and reports the attempt count; a head change during a retry fails with `pr_head_changed`, and a readiness failure fails with its existing reason code. | Must |
| FR5 | Any other `gh pr merge` failure fails with `pr_merge_failed` after one attempt, as before. | Must |

## Out of Scope

- The merge of implementation pull requests, which the merge queue serializes
- Changing the decision-card gate rules or the TUI Continue/Finished flow

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #784 | 2026-12-09 | Initial defect report |
