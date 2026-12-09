# Requirements: Stop repeating a passed review on another machine, repair minor findings in place, and run smoke in cloud threads

**Issue**: #791
**Date**: 2026-12-09
**Status**: Approved
**Author**: Claude Code
**Related Spec**: specs/741-save-stage-evidence-on-the-pull-request-so-a-lost-session-can-resume/

## User Story

**As a** person delivering an issue through `/sdlc-execute`, in a cloud Projects thread or on my own machine
**I want** a passed review to carry over when a run moves to another machine, minor findings repaired without another loop, and the live smoke validation to run in a cloud thread
**So that** a delivery does not spend an hour repeating work it has already done

## Background

In the #778 delivery the cloud review passed at 04:49Z. The gate could not finish in the cloud thread because `repository.nmg-sdlc-smoke` cannot run there, so the run moved to a Mac, which then:

1. Reviewed again from scratch for 14 minutes. The passed review was saved on the issue as stage evidence (#741), but `restoreReview` in `scripts/sdlc-execute.mjs` reads that evidence only in the `github` shared-state mode, and only when its head equals the current head. On the Mac the mode is `local`, and the head had moved: the queue reverted the prepared version and merged the default branch.
2. Sent 3 minor findings back to implement. Implement integrates and runs every pre-merge validation again before the gate, and one repair reached a file outside its finding's files, so a full review followed too.
3. Was needed at all only because the smoke provider and its steering use GitHub GraphQL (`gh auth status`, `closedByPullRequestsReferences`, `gh issue view`, `gh pr list`, `gh issue list`), which cloud sessions refuse, and the thread could not reach `Nunley-Media-Group/nmg-sdlc-smoke`. Nested `claude` sessions and `tmux` already work in cloud threads, and the smoke repository is now in the project's repository list.

## Acceptance Criteria

### AC1: A passed review recorded on the issue is reused on any machine

**Given** an issue whose stage evidence records a passed review settled at head H, and a checkout with no review record of its own
**When** `/sdlc-execute` reaches verify, in either shared-state mode
**Then** it restores that review and goes to the gate phase without a review dispatch, provided H is the current head, or H is an ancestor of it and only default-branch merges and controller commits (version preparation and its revert, the verification report) came after H. The output says `#N: resumed from issue evidence at review (<head7>)`

### AC2: Evidence that does not cover the head is ignored

**Given** stage evidence whose review head is not an ancestor of the current head, or with a repair commit after it, or written by another GitHub account, or unreadable
**When** `/sdlc-execute` reaches verify
**Then** nothing is restored and the review runs as today; a read failure never stops the run

### AC3: Writing evidence is unchanged

**Given** a local (`local` mode) run
**When** a stage passes
**Then** no evidence comment is written, as today; only reading is added to that mode

### AC4: Minor findings are repaired in the same review dispatch

**Given** a review whose rows all pass and whose findings are only `minor` and `info`, each `minor` one naming its files
**When** the review is finalized
**Then** the review worker repairs every `minor` finding inside the files the findings name, in the same dispatch, runs the narrow checks that cover those files, commits and pushes the repair through the implement publication helper, and settles the review; the branch then goes to the gate with no implement dispatch and no second review, and the output says `#N: minor review findings repaired in place; review not repeated`

### AC5: A minor repair that needs other files becomes a follow-up

**Given** a `minor` finding whose repair needs a file outside the files the findings name
**When** the review worker settles the review
**Then** it files a follow-up issue for that finding in the same repository (through REST), linked to this issue, and the review record, its summary and the handoff list it as `deferred` with the follow-up's URL; it is not repaired on this branch

### AC6: Anything else still goes back to implement

**Given** a review with a `blocking` or `major` finding, or a `fail` or `partial` row, or an in-place repair that was not settled (the worker failed, the repair reached outside the findings' files, or it was not pushed)
**When** the controller reads the review handoff
**Then** the issue goes back to implement with `review_findings` and every finding, as today

### AC7: The gate stays strict

**Given** a review settled by an in-place repair or a restored review
**When** the gate runs
**Then** it runs the pre-merge validations at the head that merges, carrying only the results whose dependencies did not change, exactly as for any other head

### AC8: Smoke uses only GitHub's REST API

**Given** `repository.nmg-sdlc-smoke` or `repository.nmg-sdlc-smoke.full`
**When** the provider runs, and when a verify worker follows `steering/snippets/project-smoke.md`
**Then** no step uses GitHub GraphQL or a `gh` command that needs it: the auth check reads `gh api user`, the closing pull requests of a smoke issue come from the REST issue timeline, and issue and pull request reads and lists use `gh api`

### AC9: Smoke declares the smoke repository as a host requirement

**Given** a host where the GitHub API refuses `Nunley-Media-Group/nmg-sdlc-smoke` or gives no push access to it
**When** the gate selects a smoke validation
**Then** it is `unavailable_here` naming the missing capability, never passed, and the run finishes on a host that has it, reusing the review (AC1)

### AC10: Smoke runs in a cloud thread

**Given** a cloud Projects thread with the smoke repository attached, `tmux` and a signed-in `claude`
**When** the gate runs `repository.nmg-sdlc-smoke` for a change that selects a smoke surface
**Then** the validation runs there end to end and its result counts like a result from any other host

## Functional Requirements

| ID | Requirement | Priority |
|----|-------------|----------|
| FR1 | `scripts/sdlc-execute.mjs`: `restoreReview` reads stage evidence in both modes and restores a passed review whose head is the current head or an ancestor covered by `reviewCurrent`'s rule; writing stays `github`-only | Must |
| FR2 | `scripts/sdlc-review.mjs`: `finalize` marks a minor-only review `repairInPlace` (handoff still `failed`/`review_findings`/`implement` until settled); a new `settle` command checks the repair (head moved, pushed, inside the findings' files, or every unrepaired finding deferred with a follow-up URL) and rewrites the handoff as passed with `next: "verify"` | Must |
| FR3 | `workflows/verify-code/WORKFLOW.md`, `agents/architecture-reviewer.md`, `workflows/execute/WORKFLOW.md`: the in-place repair, follow-ups and settle steps; the controller message for AC4 | Must |
| FR4 | `steering/extensions/nmg-sdlc-smoke.mjs` and `steering/snippets/project-smoke.md`: REST only | Must |
| FR5 | `steering/manifest.json`: a `smoke-repository` capability probe and `requires` on both smoke validations | Must |
| FR6 | Nothing added to the plugin names a language, framework or test runner; smoke changes stay in this repository's steering | Must |
| FR7 | README, CHANGELOG and generated `commands/` files updated; version files bumped by delivery | Must |

## Out of Scope

- Writing stage evidence from local runs
- Restoring a gate result (the gate always runs at the head that merges)
- Deferring `major` or `blocking` findings
- The review's round counting and convergence (#787)

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #791 | 2026-12-09 | Initial feature spec |
