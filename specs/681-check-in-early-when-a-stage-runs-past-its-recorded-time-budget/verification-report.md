# Verification Report: Check in early when a stage runs past its recorded time budget

**Date**: 2026-12-02
**Issue**: #681
**Reviewer**: Claude (nmg-sdlc verify worker, gate phase)
**Scope**: Implementation verification against spec

**Verification head**: c9d6d84e40cbf874bb19452acef672e97e1a4e1b

---

## Executive Summary

| Category | Score (1-5) |
|----------|-------------|
| Spec Compliance | 5 |
| Architecture (SOLID) | 5 |
| Security | 5 |
| Performance | 5 |
| Testability | 4 |
| Error Handling | 4 |
| **Overall** | 4.7 |

### Implementation Status: Pass
**Total Issues**: 4 (all `info`; none blocking, major or minor)

The review of source head `599eca22d530ba1800fb57c577a7a60ee8ff153d` passed in full mode with every row `pass` and four `info` notes. The branch is at the head of the merge queue with `main` integrated and the version prepared at `c9d6d84e`. The pre-merge gate ran at that head. All 6 declared validations have a result (`coverage.complete: true`), there is no ceiling and the selection was not rejected.

---

## Issue Scope

- Active issue: #681
- Spec: `specs/681-check-in-early-when-a-stage-runs-past-its-recorded-time-budget`
- Manifest: implicit single issue
- Resolver status: `implicit_single_issue`
- Delivery: AC [AC1–AC8]; FR [FR1–FR5]; tasks [T001–T005]; scenarios [SCN001–SCN008]
- Regression: AC []; FR []; scenarios []

<!-- nmg-sdlc-issue-scope: {"issueNumber":681,"specPath":"specs/681-check-in-early-when-a-stage-runs-past-its-recorded-time-budget","status":"implicit_single_issue","delivery":{"acceptanceCriteria":["AC1","AC2","AC3","AC4","AC5","AC6","AC7","AC8"],"functionalRequirements":["FR1","FR2","FR3","FR4","FR5"],"tasks":["T001","T002","T003","T004","T005"],"scenarios":["SCN001","SCN002","SCN003","SCN004","SCN005","SCN006","SCN007","SCN008"]},"regression":{"acceptanceCriteria":[],"functionalRequirements":[],"scenarios":[]}} -->

## Delivery Validation

- Local verification: Pass
- PR evidence: Not required

---

## Deterministic Steering Artifact and Ceiling

- Artifact: `.nmg-sdlc/verification/681.json`. Head `c9d6d84e40cbf874bb19452acef672e97e1a4e1b`, clean tree, tier `pre-merge`.
- Started 2026-12-02T15:29:07Z. Duration 929,312 ms (about 15 min 29 s).
- Coverage: declared 6, recorded 6, `complete: true`, nothing missing, duplicated or unknown.
- Ceiling: none.
- Selection: `selected` (claude:opus, medium) chose 6 tests and the surfaces `execute`, `status` and `script-assets`. `execute` and `script-assets` were required. There was no rejection and no guidance was supplied.

---

## Acceptance Criteria Verification

The evidence below comes from the review record `.nmg-sdlc/verification/681-review.json` at head `599eca2`. The review's three lenses (acceptance, failure-paths, test-quality) all completed.

| AC | Description | Status | Exercised | Evidence |
|----|-------------|--------|-----------|----------|
| AC1 | Durations recorded | Pass | real entry point | `scripts/sdlc-execute.mjs:1675-1683` records handed-back runs; `scripts/sdlc-shared-state.mjs:239-250` appends `{ms,issue,at}` and keeps the newest 20; @SCN001 |
| AC2 | Which runs are recorded | Pass | mocked (fixture host, injected clock) | `closeStage(true)` only after an accepted handoff (`sdlc-execute.mjs:1564`); filter `handedBack && ms>=1000`; @SCN002 |
| AC3 | Budget computation | Pass | real entry point | `stageBudget` (`sdlc-shared-state.mjs:254-259`): nearest-rank 80th percentile ×1.5, null below 3; @SCN003 (4 examples) |
| AC4 | Over-budget check-in | Pass | mocked (fixture host, injected clock) | `checkIn` (`sdlc-execute.mjs:1068-1074`) runs independently of the interval; @SCN004 |
| AC5 | Too little history | Pass | mocked (fixture host, injected clock) | null budget leaves the check-in reasons unchanged; @SCN005 |
| AC6 | At most one per stage run | Pass | mocked (fixture host, injected clock) | `monitor.budgetReported` (`sdlc-execute.mjs:1128`); a coinciding long_running report carries the budget; @SCN004, @SCN006 |
| AC7 | Unreadable or unwritable history | Pass | real entry point | read filters wrong shapes and catches errors; the record call is wrapped in try/catch; @SCN007 (4 file states) |
| AC8 | Status shows the budget | Pass | real entry point | `sdlc-status.mjs:607-616,631` adds `inFlight[].budget`; @SCN008 |

Criteria whose tests mock the path under test: AC2, AC4, AC5 and AC6. They drive the real `runExecute` through a fixture host with an injected clock, not a live `/sdlc-execute` session. The smoke gate below drove the controller live. In that run no budget was reached.

| FR | Requirement | Status | Evidence |
|----|-------------|--------|----------|
| FR1 | At most one `over_budget` check-in per stage run | Pass | `budgetReported` flag; @SCN004, @SCN006 |
| FR2 | Unreadable history is empty and never fails the run | Pass | `sdlc-shared-state.mjs:218-235`, `sdlc-execute.mjs:940-942`; @SCN007 |
| FR3 | `sdlc-status --json` shows the in-flight budget | Pass | `sdlc-status.mjs:631`; @SCN008 |
| FR4 | History written under the shared-state lock, atomically | Pass | `withLock(dir,"stage-durations")` + `writeAtomic` |
| FR5 | `over_budget` documented in WORKFLOW.md and README | Pass | `workflows/execute/WORKFLOW.md` "Over-budget stages"; `README.md` "Stage time budgets"; CHANGELOG bullet ends `(#681)` |

Design paths DP1–DP9 all pass (constants, file shape, read/record/budget functions, malformed history, swallowed lock or write failure, no git common dir, unsupervised run). The consumer rows CONSUMER-C1–C5 (`sdlc-execute.mjs`, `sdlc-status.mjs`, `workflows/execute/WORKFLOW.md`, `README.md`, `scripts/__tests__`) also pass. Every name the change introduces has a consumer.

---

## Task Completion

| Task | Description | Status |
|------|-------------|--------|
| T001 | Stage-duration history and budget | Complete |
| T002 | Record durations and emit `over_budget` | Complete |
| T003 | Budget in status JSON | Complete |
| T004 | Implement the `feature.gherkin` scenarios | Complete (SCN002/4/5/6 placed in `sdlc-execute-budget.test.mjs`; see F1) |
| T005 | Documentation | Complete |

---

## Architecture Assessment

| Area | Score (1-5) | Notes |
|------|-------------|-------|
| SOLID | 5 | History I/O and the pure `stageBudget` live in `sdlc-shared-state.mjs`. The controller and status only consume them. |
| Security | 5 | No new input surface beyond a git-common-dir JSON file. Wrong shapes are filtered, and no paths come from content. |
| Performance | 5 | History is bounded at 20 entries per label. It is read once per dispatch and written once per issue under a lock. |
| Testability | 4 | Pure budget function and injected clock. The write-failure clause of AC7 has no scenario (F3). |
| Error Handling | 4 | Read, parse, lock and write failures are swallowed as designed. A halted run now returns the stdout it already printed (F2). |

Average: 4.6.

---

## Test Coverage

| AC | Scenario | Implementation | Status |
|----|----------|----------------|--------|
| AC1 | `@SCN001` | `scripts/__tests__/sdlc-shared-state.test.mjs` | Implemented |
| AC2 | `@SCN002` | `scripts/__tests__/sdlc-execute-budget.test.mjs` | Implemented |
| AC3 | `@SCN003` | `scripts/__tests__/sdlc-shared-state.test.mjs` | Implemented |
| AC4 | `@SCN004` | `scripts/__tests__/sdlc-execute-budget.test.mjs` | Implemented |
| AC5 | `@SCN005` | `scripts/__tests__/sdlc-execute-budget.test.mjs` | Implemented |
| AC6 | `@SCN006` | `scripts/__tests__/sdlc-execute-budget.test.mjs` | Implemented |
| AC7 | `@SCN007` | `scripts/__tests__/sdlc-shared-state.test.mjs` | Implemented |
| AC8 | `@SCN008` | `scripts/__tests__/sdlc-status.test.mjs` | Implemented |

### Test-Layer Findings

Kept test types: `bdd`.

- Duplicate: none.
- Non-kept type: none.
- Justified: none. The change removed two entries from `scripts/test-layers-allowlist.json`.
- Test execution: Pass. The 6 selected tests ran with coverage of 94/94 changed executable lines.

---

## Test Results (Pre-merge Gate)

| Validation | Tier | Selection | Status | Duration | Evidence |
|------------|------|-----------|--------|----------|----------|
| `repository.tests` | change | claude:opus, `selected`, 6 tests | Pass (carried) | not re-run; carried from head `599eca22d530ba1800fb57c577a7a60ee8ff153d` (generated 2026-12-02T15:15:05Z) | `npm test --` on the 6 selected tests exited 0. Coverage: 94 changed lines, 94 hit, 0 uncovered. |
| `repository.plugin-tests` | change | n/a | Skipped (not applicable) | 0 | No `hooks/**`, `src/host-events.mjs`, `src/execute-host.mjs`, `src/stage-models.mjs` or `src/*.d.mts` change. |
| `repository.nmg-sdlc-smoke` | (untiered) | surfaces `execute` selected | Pass (ran at `c9d6d84e`) | 808,740 ms (about 13 min 29 s) | Delivered nmg-sdlc-smoke#414. Closing PR #416 `MERGED` at `c46842afe826b91a719fda7cff841335f5a4f71a`, outside the empty pre-run baseline; issue `CLOSED`. |
| `repository.tests.full` | full | n/a | Skipped before merge (full tier) | 0 | `/sdlc-verify-full` runs it on demand. |
| `repository.plugin-tests.full` | full | n/a | Skipped before merge (full tier) | 0 | Same. |
| `repository.nmg-sdlc-smoke.full` | full | n/a | Skipped before merge (full tier) | 0 | Same. |

**Gate Summary**: 2 of 2 applicable validations passed. 1 was not applicable and 3 are full-tier skips. 0 failed and 0 were incomplete.

### Real Smoke Lifecycle Evidence

- Provisioning: the recorded issues #311 (main checkout) and #386 were closed, so this worker provisioned a fresh issue. It ran the real `/sdlc-draft-issue <provision.need>` in `claude --plugin-dir <this checkout>` inside tmux session `nmg-smoke-c9d6d84e`. That created nmg-sdlc-smoke#414, "Add greeting_reversed_words library helper". The worker then ran `/sdlc-write-spec #414`, which merged spec PR #415 and added the `spec-created` label. The worker chose "Finished" at the Continue gate. It wrote `.nmg-sdlc/smoke/provisioned.json` with issue 414, killed the tmux session and removed the clone. The transcripts are `.nmg-sdlc/smoke/surfaces/draft-issue.log` and `write-spec.log`. These were provisioning only: `draft-issue` and `write-spec` were not selected surfaces, so no surface records were written.
- Delivery: the provider ran a headless `/sdlc-execute #414` with `--plugin-dir <this checkout>` (session `eef37fe6-cabe-4c7e-b5e0-f4a7aeb45516`). The controller reported `#414: MERGED and CLOSED`. It also printed the summary line this issue extends: `#414: time 12m04s in 5 stage runs — start 25s, implement 5m49s, verify:review 1m09s, verify:gate 1m32s, deliver 3m09s`. No stage reached a budget, so no `over_budget` check-in occurred.
- Observation outside this change: the smoke repository has no `steering/sdlc-models.json` and registers no validations. Its controller warned `gate runs no validations` (the #706 notice). This is a smoke-fixture configuration, not a defect of #681.
- No permission blocks occurred and no `!` command was used.

---

## Fixes Applied

None. Under `/sdlc-execute` the gate does not edit source.

## Remaining Issues

All remaining items are `info` findings from the review. None blocks the merge.

| Severity | Category | Location | Issue | Reason Not Fixed |
|----------|----------|----------|-------|------------------|
| Info | Testing | `specs/681-.../feature.gherkin`, `tasks.md` | F1: SCN002/4/5/6 are implemented in `sdlc-execute-budget.test.mjs`, but the gherkin `# File:` header and T004 name `sdlc-execute-supervision.test.mjs`. The move was forced by that file's 900-line cap. | The spec is read-only to verify. The owner can amend the header in a later spec change. |
| Info | Error Handling | `scripts/sdlc-execute.mjs:1688-1691` | F2: a failed run now returns the stdout lines it already printed, so the `#N: time` line survives a halt. This also surfaces earlier issues' lines on any failure. No consumer parses failure stdout, but README and CHANGELOG do not mention the change. | Intended behaviour for SCN002. It could be documented later. |
| Info | Testing | `scripts/__tests__/sdlc-execute-budget.test.mjs` | F3: AC7's clause that a history write failure leaves status and output unchanged rests on a try/catch and has no scenario. | No gherkin scenario covers it. It could be added in a follow-up spec. |
| Info | Testing | `scripts/sdlc-execute.mjs` | F4: the `over_budget` path is proven through the fixture host with an injected clock. The live smoke run did not reach a budget. | A live budget breach needs at least 3 recorded runs and a slow stage. That is not practical in one gate. |

---

## Positive Observations

- `stageBudget` is pure and copies its input before sorting, and its constants are exported and tested.
- History writes use the existing shared-state lock and atomic-write helpers rather than a new mechanism.
- Changed-line coverage is complete: 94 of 94 lines.

## Files Reviewed

| File | Issues |
|------|--------|
| `scripts/sdlc-shared-state.mjs` | 0 |
| `scripts/sdlc-execute.mjs` | 2 info (F2, F4) |
| `scripts/sdlc-status.mjs` | 0 |
| `scripts/__tests__/sdlc-execute-budget.test.mjs` | 1 info (F3) |
| `scripts/__tests__/sdlc-shared-state.test.mjs`, `sdlc-status.test.mjs`, `sdlc-execute-supervision.test.mjs`, `sdlc-execute-supervisor.test.mjs` | 0 |
| `scripts/test-layers-allowlist.json` | 0 |
| `workflows/execute/WORKFLOW.md`, `README.md`, `CHANGELOG.md` | 0 |
| `VERSION`, `package.json`, `.claude-plugin/plugin.json` | 0 (version step) |

---

## Recommendation

**Ready for PR**

Every acceptance criterion, functional requirement and design path passed review. Every applicable pre-merge validation passed at `c9d6d84e40cbf874bb19452acef672e97e1a4e1b`. `repository.tests` was carried from `599eca2`, and the live smoke delivery passed at this head. Only `info` notes remain.
