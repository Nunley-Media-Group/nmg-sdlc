# Design: Stop repeating a passed review on another machine, repair minor findings in place, and run smoke in cloud threads

**Issue**: #791
**Date**: 2026-12-09
**Status**: Approved
**Author**: Claude Code
**Related Spec**: specs/741-save-stage-evidence-on-the-pull-request-so-a-lost-session-can-resume/

## Overview

Three independent changes, each removing a repeat of work already done.

1. **Reuse a passed review on any machine (AC1 to AC3).** `restoreReview` in `scripts/sdlc-execute.mjs` drops its `sharedStateMode(env) !== 'github'` guard and its `review.head === head` test. It still runs only when this checkout has no review record, still reads once per head, and still never throws. It restores when the evidence is `status: "passed"` and its `head` is the current head or an ancestor of it (`git merge-base --is-ancestor`). The restored record's `headSha` is the evidence `head`, and `reviewCurrent` then decides as it does for any passed record: the head itself, or an ancestor with no repair paths since (`repairPathsSince` already skips merges and controller commits). `readStageEvidence` already counts only comments by the authenticated `gh api user` login. `saveEvidence` keeps its `github` guard, so a local run writes nothing.
2. **Repair minor findings in place (AC4 to AC7).** The review worker that found them repairs them in the same dispatch and settles the review; the existing `minorFindingsRepaired` route then takes the branch to the gate. Anything that does not settle falls back to today's implement hand-back.
3. **Smoke over REST, with a declared host requirement (AC8 to AC10).** This repository's steering only.

## Minor findings in place

### finalize

`finalizeReview` is unchanged for a review with a `blocking` or `major` finding or a failing row. When every row passes and the returned findings are all `minor` (each naming `files`), it writes the same failed handoff as today (`status: "failed"`, `reasonCode: "review_findings"`, `next: "implement"`, every finding), and adds `repairInPlace: [<minor finding ids>]` to the handoff and the record. The failed handoff is the fallback: if the worker stops, crashes, or cannot settle, the controller routes to implement exactly as today (AC6).

### The worker's repair

After a finalize with `repairInPlace`, the review worker (verify-code Phase 1, `agents/architecture-reviewer.md`):

1. Repairs each listed finding inside the union of the findings' `files`. Under #787 it repairs the finding's whole class and every instance its sweep found.
2. Runs the narrow checks that cover the changed files (the tests the spec's tasks and feature files name for them). The pre-merge validations stay with the gate.
3. A finding whose repair needs any other file is not repaired: the worker files a follow-up issue with `gh api --method POST repos/{owner}/{repo}/issues` (title from the finding, body with the finding, its files, the reviewed head and `Follow-up from #N`) and passes it to `settle` as `--follow-up <id>=<issue url>`.
4. Commits the repair with subject `fix: repair minor review findings for #N` through the implement publication helper (`sdlc-safe-recoveries.mjs bind --step implement --subject ...`, commit, push, `reconcile`), the same boundary write-code uses, so denied paths and scope are checked.
5. Runs `node "/root/.claude/plugins/synced/f44b475c-2582-4488-a48a-57844aa661d6_4652cac7-bd25-4ec1-b47c-31cb03759003/nmg-sdlc/scripts/sdlc-review.mjs" settle --issue N --spec specs/N-SLUG [--follow-up ID=URL ...] [--controller-run-id R]` and prints its `NMG_SDLC_HANDOFF:` line.

### settle

`settleReview` (new, in `scripts/sdlc-review.mjs`, under the controller lease like `init` and `finalize`) refuses with `review_settle_refused` and leaves the failed handoff in place unless all of these hold:

- the record is `status: "findings"` with a non-empty `repairInPlace`, finalized at an ancestor of `HEAD`;
- every `repairInPlace` finding is either repaired (the repair changed at least one of its files) or has a `--follow-up` whose URL names an issue in this repository;
- `repairScope(record, repairPathsSince(record.headSha))` is `scoped`, or the repair is empty and every finding is deferred;
- the branch is clean and its upstream equals `HEAD`.

On success it records `settledAt`, `settledHead` and `deferred: [{ id, url }]` on the record, appends the deferred list and the repair paths to the review summary, and rewrites `.nmg-sdlc/handoffs/N-verify.json` as `status: "passed"`, `phase: "review"`, `next: "verify"`, with the summary naming the repaired and deferred findings. When nothing was repaired (every finding deferred), the record becomes `status: "passed"` at its own head.

### Controller

No new routing. On a passed review handoff the controller already requires `reviewCurrent(after.head)`; for a `findings` record that is `minorFindingsRepaired`, which now ignores `deferred` findings when it checks that each finding is minor and that the repair stays in scope. The message for this path becomes `#N: minor review findings repaired in place; review not repeated`. Stage evidence is saved as today with `head` = the settled head.

A settled review is not a new round under #787: `round` counts reviews, and `settle` opens none.

## Smoke over REST

`steering/extensions/nmg-sdlc-smoke.mjs`:

- The `gh auth status` preflight becomes `gh api user --jq .login`, with the same incomplete/failed mapping.
- `closingPrArgs` and `closingIssue` read `repos/{owner}/{repo}/issues/{n}` and its `timeline` pages through `gh api`. A closing pull request is a `cross-referenced` or `connected` event whose source is a pull request in the smoke repository that is merged and whose body or the `closed` event names the issue, matching what `src/gh-rest.mjs` does for `closedByPullRequestsReferences`. The returned shape (`state`, `url`, `pullRequests[{ number, url, state, headRefOid }]`) is unchanged, so its callers do not change. An unreadable or over-long timeline gives `null` as a truncated GraphQL page does today.
- The `gh issue view` and `gh pr list` calls in `publishedSpec` become `gh api repos/{owner}/{repo}/issues/{n}` and `gh api "search/issues?q=repo:{owner}/{repo}+is:pr+is:merged+in:title+docs:+approve+spec+for+%23N"` (or a paged `pulls?state=closed` filter on `merged_at` and the exact title), with the same checks.

`steering/snippets/project-smoke.md`: every `gh issue view`, `gh issue list --author @me` and `gh pr list` instruction is rewritten as the matching `gh api` call.

`steering/manifest.json`: a top-level `capabilities.smoke-repository` probe `{ "program": "gh", "args": ["api", "repos/Nunley-Media-Group/nmg-sdlc-smoke", "--jq", "if .permissions.push then \"ok\" else error(\"no push access\") end"] }`, and `"requires": ["tmux", "smoke-repository"]` on both smoke validations. The runner's existing host-requirement path (#746) then reports `unavailable_here: this host lacks smoke-repository` where the session cannot reach it.

## Alternatives Considered

| Option | Why not |
|--------|---------|
| Write stage evidence from local runs too | Adds issue comments to every local user's issues; the costly direction is cloud to Mac, which reading alone fixes |
| Dispatch implement in a light mode for minor findings | Still a worker start and context load; the reviewer already holds the context |
| Fix minor findings in the gate phase | The gate holds the merge lock; edits there lengthen every queued delivery's wait |
| Pass minor findings without repair | Leaves known defects on the default branch with no record |

## Risks

- An in-place repair is not reviewed again. This is the rule `minorFindingsRepaired` already applies to minor repairs inside their files; the gate still validates the head.
- A follow-up issue is created before `settle`; when `settle` then refuses, the follow-up stays open and the hand-back to implement repairs the finding anyway. The implement summary names the follow-up so it can be closed.
