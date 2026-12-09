# Root Cause Analysis: Keep Projects threads out of plan mode after a spec merge, and retry a merge when the base branch moved

**Issue**: #784
**Date**: 2026-12-09
**Status**: Approved
**Author**: Claude Code
**Related Spec**: specs/438-return-write-spec-to-native-plan-mode-after-merged-publication/

## Root Cause

**Plan mode.** The Bash `tool.call` handler in `hooks/register.ts` classifies every finished `publish-approved-spec.mjs merge` call with `writeSpecPublication` (or `recordBackgrounded` for a backgrounded merge read later) and calls `recordPublication`, which sets `writeSpec.pending`. It does not look at `writeSpec.active`, the flag that `startInteractiveCommand('sdlc-write-spec')` and `submitContinuation` set for a write-spec run the hooks module itself started. At `turn.complete`, a pending continuation calls `submitContinuation`, whose only guard is `hasUi` and an empty prompt box; a Projects thread on the person's own computer has a surface, so `submitInPlanMode` runs `/plan` (or `EnterPlanMode`) and submits the Continue prompt. `/sdlc-run write-spec` renders the workflow itself with `--gates decision-cards` and never starts a hooks-module write-spec run, so the hooks module records a publication the decision-card rules say gets no Continue prompt.

**Merge race.** `mergeSpec` in `scripts/publish-approved-spec.mjs` waits for readiness (`awaitPublicationReady`), runs `gh pr merge <pr> --squash --match-head-commit <head>` once, and fails with `pr_merge_failed` unless `mergedPrAtHead` proves the merge. GitHub refuses a merge with `Base branch was modified. Review and try the merge again.` when another pull request lands on the base branch in the same moment; a second attempt succeeds, but the helper never makes one.

## Affected Code

| File | Symbol / Area | Role |
|------|---------------|------|
| `hooks/register.ts` | `recordPublication`, `recordBackgrounded`, Bash `tool.call` handler | Record publications and mark the Continue prompt pending regardless of who started write-spec |
| `hooks/register.ts` | `submitContinuation`, `turn.complete` | Enter plan mode for a pending continuation |
| `scripts/publish-approved-spec.mjs` | `mergeSpec` | Single `gh pr merge` attempt |

## Fix Strategy

1. In `hooks/register.ts`, `recordPublication` returns without recording (and without setting `writeSpec.pending` or refreshing the band) when `writeSpec.active` is false. A backgrounded merge issue is only tracked in `writeSpec.backgrounded` while `writeSpec.active` is true.
2. In the Bash `tool.call` handler, a command that runs `sdlc-render-prompt.mjs` with `--consumer sdlc-write-spec` and `--gates decision-cards` sets `writeSpec.active`, `writeSpec.pending` and `writeSpec.exitPending` to false and clears `writeSpec.backgrounded`, so a hooks-started run earlier in the same session cannot carry a Continue prompt into the decision-card run. The match lives in `hooks/register.ts` (a small regular expression over the command text), so no shared module changes.
3. In `scripts/publish-approved-spec.mjs`, `mergeSpec` wraps the merge in a bounded loop: `MERGE_RETRY_LIMIT = 3`. After a failed `gh pr merge` that `mergedPrAtHead` does not prove, a failure whose stdout or stderr matches `/base branch was modified/i` with retries left waits `READINESS_POLL_MS`, runs `awaitPublicationReady(pr, branch, base, head)` again (which fails with `pr_head_changed` on a moved head and with its existing codes on readiness failures), and merges again at that head. Any other failure, or a spent budget, fails with `pr_merge_failed` and adds `attempts` to the failure JSON.

## Changes

| File | Change | Behavioral reason |
|------|--------|-------------------|
| `hooks/register.ts` | Guard `recordPublication` and backgrounded tracking on `writeSpec.active`; end a hooks-started write-spec run on a decision-card write-spec render | AC1, AC2, FR1, FR2 |
| `hooks/register.test.ts` | `@SCN001`, `@SCN002` scenarios for #784 | AC1, AC2 |
| `scripts/publish-approved-spec.mjs` | Bounded retry of a base-branch-modified merge refusal after readiness and exact head are checked again | AC3, AC4, FR3-FR5 |
| `scripts/__tests__/publish-approved-spec.test.mjs` | `@SCN003`, `@SCN004` scenarios for #784, with the test's fake `gh` able to refuse `pr merge` with a chosen message a chosen number of times | AC3, AC4 |
| `steering/snippets/project-tech.md` | The `write-spec Continue` row of the Hooks Module table says publications are recorded only during a write-spec run the hooks module started | Keeps steering truthful |
| `CHANGELOG.md` | `[Unreleased]` bullet ending `(#784)` | Release note |

## Blast Radius

- Typed `/sdlc-write-spec` runs, pasted `/sdlc-write-spec` prompts and the hooks module's own Continue prompts keep `writeSpec.active` true, so their Continue/Finished flow, toast and band row are unchanged.
- A merge result seen in a session with no hooks-started write-spec run (decision-card runs, a person running the helper by hand) no longer produces a pending-continuation toast or band row.
- The merge helper's success path, readiness rules, exact-head `--match-head-commit`, and every reason code other than the added `attempts` field on `pr_merge_failed` are unchanged. A retry can add at most 3 poll intervals plus readiness waits to a raced publication.

## Alternatives Considered

| Option | Decision | Reason |
|--------|----------|--------|
| Gate on `writeSpec.active` and end the run on a decision-card render | Selected | Uses state the hooks module already keeps; covers a thread with no typed run and one with an earlier typed run |
| Have `/sdlc-run` pass a flag to the merge helper that the hooks module reads | Rejected | Changes the helper's command line and output contract for a hooks-module concern |
| Retry every `gh pr merge` failure | Rejected | AC4: other refusals must fail at once |
| Retry without checking readiness and head again | Rejected | AC3 requires readiness and the exact head again before each retry |

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #784 | 2026-12-09 | Initial defect design |
