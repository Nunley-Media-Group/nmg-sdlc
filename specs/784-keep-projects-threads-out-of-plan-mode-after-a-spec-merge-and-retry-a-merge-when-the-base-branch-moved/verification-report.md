# Verification Report: Keep Projects threads out of plan mode after a spec merge, and retry a merge when the base branch moved

**Issue**: #784
**Date**: 2026-12-08
**Status**: Pass
**Verification head**: f5cdb96ede1e850ef42ab9f07ca33af8c04af7bd

## Executive Summary

The gate passed at the merge-queue head `f5cdb96ede1e850ef42ab9f07ca33af8c04af7bd`, with `main` integrated and version 4.59.1 prepared.

- Coverage is complete (20 declared, 20 recorded), the ceiling is null, and the selection was not rejected.
- Nine results were carried from `6a365ad8320458fe166bd45579c03b24c19641a8`. Two ran at this head: `repository.version` and the live `repository.nmg-sdlc-smoke`.
- The smoke run exercised all six interactive surfaces and delivered smoke issue #465 end to end.
- The review at `87d73df76b48015dd4eadd6b91bd25d1c80c79c4` returned two `minor` and three `info` findings. Implement repaired both minor findings in `6a365ad`, inside the files they named, so the review was not repeated.

### Implementation Status: Pass
**Total Issues**: 3 (all info)

## Delivery Validation

- Local verification: Pass
- PR evidence: Not required

## Deterministic Steering Artifact and Ceiling

- Artifact: `.nmg-sdlc/verification/784.json`, tier `pre-merge`.
- Run: started 2026-12-09T03:37:36Z and took 941,724 ms (about 15.7 min).
- Coverage: declared 20, recorded 20, complete, with no missing, duplicate or unknown results.
- Ceiling: none.
- Selection: `selected`, by `claude:opus` at medium effort, reused from the stored selection.
  - Tests: `scripts/__tests__/publish-approved-spec.test.mjs` and `scripts/__tests__/plugin-commands.test.mjs`.
  - Fallback paths named to the call: `hooks/register.test.ts` and `hooks/register.ts`.
  - Required surfaces, all selected: draft-issue, write-spec, onboard-project, upgrade-project, steering, run-retro, execute, plugin-host and project-steering.
  - Rejection: none.
- Selected-test line coverage: the artifact records 0 changed executable lines, 0 hit and 0 uncovered, so it adds no line-level proof for this change. The scenario tests are the evidence.

## Issue Scope

<!-- nmg-sdlc-issue-scope: {"issueNumber":784,"specPath":"specs/784-keep-projects-threads-out-of-plan-mode-after-a-spec-merge-and-retry-a-merge-when-the-base-branch-moved","status":"implicit_single_issue","delivery":{"acceptanceCriteria":["AC1","AC2","AC3","AC4"],"functionalRequirements":["FR1","FR2","FR3","FR4","FR5"],"tasks":["T001","T002","T003","T004"],"scenarios":["SCN001","SCN002","SCN003","SCN004"]},"regression":{"acceptanceCriteria":[],"functionalRequirements":[],"scenarios":[]}} -->

- Active issue: #784
- Spec: `specs/784-keep-projects-threads-out-of-plan-mode-after-a-spec-merge-and-retry-a-merge-when-the-base-branch-moved`
- Manifest: implicit single issue
- Resolver status: `implicit_single_issue`
- Delivery: AC1-AC4; FR1-FR5; tasks T001-T004; scenarios SCN001-SCN004
- Regression: none

## Acceptance Criteria

Evidence comes from the review record `.nmg-sdlc/verification/784-review.json`, the carried test results and the live smoke run. No criterion's tests mock the path under test.

| AC | Description | Status | Exercised | Evidence |
|----|-------------|--------|-----------|----------|
| AC1 | No plan mode after a publication with decision-card gates | Pass | real entry point | @SCN001 drives the real `tool.call` and `turn.complete` handlers in both variants, one starting from a pending continuation. No live Projects thread was run |
| AC2 | The TUI continuation is unchanged | Pass | real entry point | @SCN002. Also seen live: after the typed `/sdlc-write-spec #465`, whose merge ran in the background, the session entered plan mode with the Continue prompt, and Finished ended it |
| AC3 | A modified base branch is retried | Pass | real entry point | @SCN003 runs the real CLI with a stub `gh`: refused once (2 attempts) and always (4 attempts). GitHub did not refuse a merge this way in the smoke run |
| AC4 | Other merge failures are not retried | Pass | real entry point | @SCN004 runs the real CLI and asserts one merge call |

| FR | Status | Evidence |
|----|--------|----------|
| FR1 | Pass | Recording, pending state and toast are guarded on `writeSpec.active`. The stale band row (F1) was repaired in `6a365ad` and is asserted by @SCN001 |
| FR2 | Pass | `isDecisionCardWriteSpecRender` matches the render command and clears the run state |
| FR3 | Pass | Case-insensitive match, readiness checked again at the same head, at most 3 retries |
| FR4 | Pass | `attempts` is in the `pr_merge_failed` JSON; head changes and readiness failures keep their reason codes |
| FR5 | Pass | Any other refusal fails on the first attempt |

## Task Completion

| Task | Status |
|------|--------|
| T001 Record publications only during a hooks-started write-spec run | Complete: `hooks/register.ts` |
| T002 Retry a merge refused because the base branch was modified | Complete: `scripts/publish-approved-spec.mjs` |
| T003 Implement the regression scenarios | Complete: `hooks/register.test.ts`, `scripts/__tests__/publish-approved-spec.test.mjs` |
| T004 Record the change | Complete: `CHANGELOG.md`, `steering/snippets/project-tech.md` |

## Architecture Review

Scores come from the review lenses and the repair of F1 and F2.

| Area | Score (1-5) | Notes |
|------|-------------|-------|
| SOLID Principles | 5 | One guard on the existing run flag; the retry stays inside `mergeSpec` |
| Security | 5 | Every retry keeps `--match-head-commit` at the exact ready head |
| Performance | 5 | At most 3 retries, one poll interval apart |
| Testability | 5 | Scenarios drive the real handlers and the real CLI |
| Error Handling | 4 | Failure paths are bounded and named; a narrow reporting window remains (F5) |

**Average**: 4.8

## Test Coverage

| AC | Scenario | Implementation | Status |
|----|----------|----------------|--------|
| AC1 | @SCN001 | `hooks/register.test.ts` | Implemented |
| AC2 | @SCN002 | `hooks/register.test.ts` | Implemented |
| AC3 | @SCN003 | `scripts/__tests__/publish-approved-spec.test.mjs` | Implemented |
| AC4 | @SCN004 | `scripts/__tests__/publish-approved-spec.test.mjs` | Implemented |

Test layers: the project keeps `bdd` only, and `repository.test-layers` passed. The implement handoff lists no `justifiedTests`.

## Test Results (Steering Verification Gates)

| Validation | Tier | Selection | Status | Ran at | Duration |
|------------|------|-----------|--------|--------|----------|
| `repository.tests` | change | selected (2 tests) | Pass, carried | `6a365ad8` | 149.0 s there; not re-run |
| `repository.plugin-tests` | change | `changed_paths` | Pass, carried (245 pass, 0 fail) | `6a365ad8` | not re-run |
| `repository.contract-tests` | change | always | Pass, carried | `6a365ad8` | not re-run |
| `repository.test-layers` | change | always | Pass, carried | `6a365ad8` | not re-run |
| `repository.plugin-surface` | change | always | Pass, carried | `6a365ad8` | not re-run |
| `repository.current-specs` | change | always | Pass, carried | `6a365ad8` | not re-run |
| `repository.skill-inventory-tests` | change | `changed_paths` | Pass, carried | `6a365ad8` | not re-run |
| `repository.skill-inventory` | change | `changed_paths` | Pass, carried | `6a365ad8` | not re-run |
| `repository.skill-inventory-fresh` | change | `changed_paths` | Pass, carried | `6a365ad8` | not re-run |
| `repository.version` | change | always | Pass, ran (4.59.0 to 4.59.1) | `f5cdb96e` | 0.1 s |
| `repository.nmg-sdlc-smoke` | none | surfaces selected | Pass, ran | `f5cdb96e` | 772.1 s |
| nine `*.full` copies | full | n/a | Skipped before merge | n/a | Run by `/sdlc-verify-full` |

During implement, the first `repository.plugin-tests` run failed: the existing #686 @SCN004 test timed out while the host was heavily loaded. The implement handoff records that later runs at the same head passed. That test was not changed and may time out again under heavy load.

## Real Smoke Lifecycle Evidence (`repository.nmg-sdlc-smoke`)

Each interactive surface was driven live with `claude --plugin-dir <this checkout>` in a detached tmux session, in clones of `Nunley-Media-Group/nmg-sdlc-smoke`. write-spec continued in the draft-issue session and clone, as `project-smoke.md` directs. Records and transcripts are under `.nmg-sdlc/smoke/surfaces/`, bound to this head.

| Surface | Command | Result |
|---------|---------|--------|
| draft-issue | `/sdlc-draft-issue <provision.need>` | Created smoke issue #465, "Add greeting_codepoint_sum library helper" |
| write-spec | `/sdlc-write-spec #465` | Spec PR #466 merged with both checks green, and #465 carries `spec-created`. The Continue prompt opened in plan mode, and Finished was chosen |
| onboard-project | `/sdlc-onboard-project` | Project already initialized. The plan to delegate to upgrade was approved, with no file changes |
| upgrade-project | `/sdlc-upgrade-project` | Kept bdd and unit, created stage models and `REVIEW.md`, and declined verification scope and trusted gate to keep the work small. The apply completed in the clone |
| steering | `/sdlc-steering` | Registered three validations in the clone; apply and validate succeeded |
| run-retro | `/sdlc-run-retro` | Wrote `steering/retrospective.md` and `steering/retrospective-state.json` in the clone |
| execute | gate: `/sdlc-execute #465` (session 3acd41d4-6dc5-430a-8fd4-6bd209f347f9) | PR https://github.com/Nunley-Media-Group/nmg-sdlc-smoke/pull/467 MERGED at `b867c73e273c05102c2929a0e38635f6583d006c`; issue #465 CLOSED |

Events in the smoke sessions:

- **draft-issue, permission block.** Auto mode denied the issue-creation call twice ("Destructive or Unwanted Actions"). The verify worker, operating the session as `project-smoke.md` directs, replied that the approved plan covers creating this one issue in the smoke repository, and told the session to stop if it was blocked again. The permission check then allowed the call. That reply came from the worker, not from a person. No `!` command was used and no permission setting was changed.
- **write-spec, connection loss.** The API connection dropped once during discovery. The same session was told to continue, and it completed the workflow.

Cleanup: the worker's tmux sessions were killed and its clones removed. `.nmg-sdlc/smoke/provisioned.json` records #465, which is now delivered.

## Fixes Applied

None in this phase. Implement repaired these review findings in `6a365ad`:

| Severity | Location | Issue | Fix | Routing |
|----------|----------|-------|-----|---------|
| minor (F1) | `hooks/register.ts`, `hooks/register.test.ts` | The waiting band stayed stale after a decision-card render | The band is refreshed, and @SCN001 asserts that the row is gone | direct |
| minor (F2) | `workflows/write-spec/references/publish.md` | The merge contract omitted the retry and the run condition for the Continue prompt | Both are documented | `skill-creator` |

## Remaining Issues

| Severity | Finding | Reason Not Fixed |
|----------|---------|------------------|
| info (F3) | A typed run whose process restarts before its merge gets no Continue prompt | FR1 and the design prescribe the in-memory gate |
| info (F4) | The render match reads command text, so a quoted mention or a failed render also ends a typed run | The design prescribes a text match |
| info (F5) | A pull request merged by someone else during the retry wait is reported as `pr_head_changed` | The window already exists in the first readiness wait, and a rerun recognizes the merge |

## Recommendation

**Ready for PR.** Every applicable required pre-merge validation passed or was carried at the exact queue head. Not seen live: a decision-card run in a Projects thread (AC1) and a real GitHub moved-base refusal (AC3). Both are proven by their scenarios.
