# Verification Report: Check in early when a stage runs past its recorded time budget

**Date**: 2026-12-03
**Issue**: #681
**Reviewer**: Claude (nmg-sdlc verify worker, gate phase)
**Scope**: Implementation verification against spec

**Verification head**: 8001da0c3b56725f4293d6afd9dc6a165b1ac35a

---

## Executive Summary

The review of head `7115cfc5a50ac08abb84980f74f0619f9f88b0dd` passed with no finding above `info`. A first gate passed at `898a3ada`. Since then, commit `8001da0c` moved the #470 and #574 describe blocks out of `sdlc-execute-supervision.test.mjs` into `sdlc-execute-dispatch.test.mjs` and `sdlc-execute.test.mjs`, which keeps that file under the 900-line limit. It also amended the spec 470 file header to match. No production code changed. At the queue head `8001da0c`, the pre-merge gate ran again and passed. The 7 selected contract tests ran fresh (none were carried) and covered every changed executable line (97/97). The live smoke delivery of the newly provisioned smoke issue #425 merged PR #427 and closed the issue.

| Category | Score (1-5) |
|----------|-------------|
| Spec Compliance | 5 |
| Architecture (SOLID) | 5 |
| Security | 5 |
| Performance | 5 |
| Testability | 4 |
| Error Handling | 5 |
| **Overall** | 4.8 |

### Implementation Status: Pass
**Total Issues**: 3 (all `info`)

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

- Artifact: `.nmg-sdlc/verification/681.json` for head `8001da0c3b56725f4293d6afd9dc6a165b1ac35a` (clean tree). The run started at 2026-12-03T16:42:26Z and took 1005 s.
- Coverage: declared 6, recorded 6, complete: true. There were no missing, duplicate or unknown results.
- Ceiling: none. No selection rejection.
- Selection: `selected` via `claude:opus` (medium). The selection was stored by `--mode select` before the gate and reused by it. It names 7 tests and the surfaces `execute` and `script-assets`, and both required surfaces were selected.

---

## Acceptance Criteria Verification

These come from the passed review record `.nmg-sdlc/verification/681-review.json`. Every criterion is exercised through its real entry point. No criterion's tests mock the path under test (`mockedEntryPoints` is empty).

| AC | Description | Status | Evidence |
|----|-------------|--------|----------|
| AC1 | Durations recorded | Pass | `scripts/sdlc-shared-state.mjs:300-310`, `scripts/sdlc-execute.mjs:1676-1684`; @SCN001, @SCN002 |
| AC2 | Which runs are recorded | Pass | `scripts/sdlc-execute.mjs:1280-1284`, `:1564`, `:1682`; @SCN002 |
| AC3 | Budget computation | Pass | `scripts/sdlc-shared-state.mjs:314-319`; @SCN003 (all Examples rows) |
| AC4 | Over-budget check-in | Pass | `scripts/sdlc-execute.mjs:1065-1069`, `:1091-1092`, `:1148`; @SCN004 |
| AC5 | Too little history | Pass | `stageBudget` returns null below 3 runs; @SCN005 |
| AC6 | At most one per stage run | Pass | `scripts/sdlc-execute.mjs:1071`, `:1091`; @SCN004, @SCN006 |
| AC7 | Unreadable or unwritable history | Pass | `scripts/sdlc-shared-state.mjs:278-296`, `scripts/sdlc-execute.mjs:943-946`, `:1680-1684`; @SCN007 (read side; write side by inspection, F1) |
| AC8 | Status shows the budget | Pass | `scripts/sdlc-status.mjs:607-615`, `:631`, `:753`; @SCN008 |

Functional requirements FR1–FR5, design paths DP1–DP9 and consumers C1–C5 all have the verdict `pass` in the review record.

---

## Task Completion

| Task | Description | Status | Notes |
|------|-------------|--------|-------|
| T001 | Stage-duration history and budget | Complete | `scripts/sdlc-shared-state.mjs` |
| T002 | Record durations and emit `over_budget` | Complete | `scripts/sdlc-execute.mjs` |
| T003 | Budget in status JSON | Complete | `scripts/sdlc-status.mjs` |
| T004 | Implement the `feature.gherkin` scenarios | Complete | supervision, shared-state and status tests |
| T005 | Documentation | Complete | `workflows/execute/WORKFLOW.md`, `README.md`, `CHANGELOG.md` |

---

## Architecture Assessment

| Area | Score (1-5) | Notes |
|------|-------------|-------|
| SOLID | 5 | History I/O and the budget math live in `sdlc-shared-state.mjs`. Execute and status consume them, and the dependency direction is unchanged. |
| Security | 5 | No new input surface. The file sits under the git common directory and is written atomically under the shared-state lock. |
| Performance | 5 | One small file is read per dispatch, with at most 20 entries per label. |
| Testability | 4 | The clock and host are injected and the scenarios use real temp git repositories. The write-failure clause and the 1 s filter have no scenario (F1, F2). |
| Error Handling | 5 | A read failure gives `{}`, so there is no budget. A record failure is swallowed and leaves exit status and output unchanged. |

---

## Test Coverage

| AC | Scenario | Implementation | Status |
|----|----------|----------------|--------|
| AC1 | `@SCN001` | `scripts/__tests__/sdlc-shared-state.test.mjs` | Implemented |
| AC2 | `@SCN002` | `scripts/__tests__/sdlc-execute-supervision.test.mjs` | Implemented |
| AC3 | `@SCN003` | `scripts/__tests__/sdlc-shared-state.test.mjs` | Implemented |
| AC4 | `@SCN004` | `scripts/__tests__/sdlc-execute-supervision.test.mjs` | Implemented |
| AC5 | `@SCN005` | `scripts/__tests__/sdlc-execute-supervision.test.mjs` | Implemented |
| AC6 | `@SCN006` | `scripts/__tests__/sdlc-execute-supervision.test.mjs` | Implemented |
| AC7 | `@SCN007` | `scripts/__tests__/sdlc-shared-state.test.mjs` | Implemented |
| AC8 | `@SCN008` | `scripts/__tests__/sdlc-status.test.mjs` | Implemented |

- Test-layer findings: none. Only the `bdd` layer is kept. The branch removed two entries from `scripts/test-layers-allowlist.json` and adds no non-kept test type.
- Test execution: Pass

### Test Results (gate at `8001da0c3b56725f4293d6afd9dc6a165b1ac35a`)

No result was carried or reused in this run. Every applicable validation ran at this head.

| Validation | Tier | Selection | Status | Duration | Notes |
|------------|------|-----------|--------|----------|-------|
| `repository.tests` | change | claude:opus, selected, 7 tests | Passed (ran) | 89.4 s | Selected tests: `sdlc-execute-dispatch`, `sdlc-execute-supervision`, `sdlc-execute-supervisor`, `sdlc-execute`, `sdlc-shared-state`, `sdlc-status`, `test-layers-contract`. Coverage: 97/97 changed lines hit, 0 uncovered. |
| `repository.plugin-tests` | change | — | Skipped (not applicable) | — | No `hooks/` or `src/` path changed |
| `repository.nmg-sdlc-smoke` | — | surface `execute` selected | Passed (ran) | 704.8 s | Delivered smoke issue #425: PR #427 MERGED with head `b5939e8b85469c3e3a89c29fd7c1b3481571a7de`, and the issue is CLOSED |
| `repository.tests.full` | full | — | Skipped before merge | — | `/sdlc-verify-full` only |
| `repository.plugin-tests.full` | full | — | Skipped before merge | — | `/sdlc-verify-full` only |
| `repository.nmg-sdlc-smoke.full` | full | — | Skipped before merge | — | `/sdlc-verify-full` only |

### Real Smoke Lifecycle Evidence

- The selection named `execute` and no interactive smoke surface. The recorded smoke issue #422 had already been delivered and was CLOSED, so a fresh issue was provisioned. This used the real interactive workflows in a detached tmux session (`claude --plugin-dir <this checkout>`) in a fresh `--single-branch` clone:
  - `/sdlc-draft-issue <provision.need>`: smoke issue #425 "Add greeting_without_vowels library helper" (enhancement, milestone v3) was drafted, and its plan was approved. **Permission block recorded:** the smoke session's auto mode blocked the plan-named `gh issue create --title "Add greeting_without_vowels library helper" --body-file <session scratchpad>/body.md --label enhancement --milestone v3`. That exact command, scoped with `-R Nunley-Media-Group/nmg-sdlc-smoke`, was then run in the same session with the `!` prefix, as `steering/snippets/project-smoke.md` §8 permits. The command stayed inside the smoke repository.
  - `/sdlc-write-spec #425`: the spec plan was approved. Spec PR #426 "docs: approve spec for #425" merged, and #425 got the `spec-created` label. **Finished** was chosen.
- Provisioning record: `.nmg-sdlc/smoke/provisioned.json` (issue 425). The tmux session was killed and the clone was removed.
- The gate cloned the smoke repository and recorded the empty closing-PR baseline for #425. It then ran `/sdlc-execute #425` headless (session `2dcd749e-9de6-47c5-9f84-a059f6e19d41`) and confirmed that PR #427 MERGED (2026-12-03T16:57:33Z) and that the issue is CLOSED.

---

## Steering Doc Verification Gates

| Gate | Status | Evidence |
|------|--------|----------|
| Contract tests (`repository.tests`) | Pass | 7 selected tests ran at `8001da0c`; coverage 97/97 |
| Live smoke project | Pass | #425 delivered via PR #427 |
| Hooks module tests | Not applicable | No hooks/src change |
| Claude Code plugin surface / skill inventory / git hygiene | Pass (implement evidence) | Recorded in the implement handoff; not re-run in this gate |

**Gate Summary**: 2/2 applicable registered validations passed, 0 failed, 0 incomplete

---

## Fixes Applied

None. Fixes are not made in the gate phase.

## Remaining Issues

| Severity | Category | Location | Issue | Reason Not Fixed |
|----------|----------|----------|-------|------------------|
| info | Testability | `scripts/__tests__/sdlc-execute-supervision.test.mjs` | F1: the AC7 write-failure clause is proven only by inspecting the try/catch at `sdlc-execute.mjs:1680-1684` | Info only; the approved @SCN007 covers the read side |
| info | Testability | `scripts/__tests__/sdlc-execute-supervision.test.mjs` | F2: the AC2 1 s filter (`ms >= 1000`) has no scenario case | Info only |
| info | Acceptance | `scripts/sdlc-execute.mjs:1692-1693` | F3: a halted run now prints its closed stage time lines, which @SCN002 requires but design.md does not name | Info only; consumers updated |

## Recommendation

Ready for PR.
