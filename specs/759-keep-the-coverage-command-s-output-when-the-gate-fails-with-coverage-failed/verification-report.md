# Verification Report: Keep the coverage command's output when the gate fails with coverage_failed

**Date**: 2026-12-08
**Issue**: #759
**Verification head**: f81379e897844049638e1a044f5934f88fb60aeb
**Scope**: Implementation verification against spec

## Executive Summary

| Category | Score (1-5) |
|----------|-------------|
| Spec Compliance | 5 |
| Architecture (SOLID) | 4 |
| Security | 5 |
| Performance | 4 |
| Testability | 5 |
| Error Handling | 4 |
| **Overall** | 4.5 |

The review passed at 783df2b8 with no finding above `info`. This head adds only the version step (`VERSION`, `package.json`, `.claude-plugin/plugin.json`, `CHANGELOG.md`; version 4.57.2). Every applicable pre-merge validation passed here, including a live `/sdlc-execute` smoke delivery. The earlier gate at 10474074 failed only because the smoke provider's GitHub auth check failed in a cloud session; this run was made on a local machine where that check passes.

### Implementation Status: Pass

**Total Issues**: 0 above `info`; 4 open `info` notes

## Issue Scope

- Active issue: #759
- Spec: `specs/759-keep-the-coverage-command-s-output-when-the-gate-fails-with-coverage-failed`
- Manifest: implicit single issue
- Resolver status: `implicit_single_issue`
- Delivery: AC1-AC4; FR none; tasks T001, T002; scenarios SCN001-SCN004
- Regression: none

<!-- nmg-sdlc-issue-scope: {"issueNumber":759,"specPath":"specs/759-keep-the-coverage-command-s-output-when-the-gate-fails-with-coverage-failed","status":"implicit_single_issue","delivery":{"acceptanceCriteria":["AC1","AC2","AC3","AC4"],"functionalRequirements":[],"tasks":["T001","T002"],"scenarios":["SCN001","SCN002","SCN003","SCN004"]},"regression":{"acceptanceCriteria":[],"functionalRequirements":[],"scenarios":[]}} -->

## Delivery Validation

- Local verification: Pass
- PR evidence: Not required

## Deterministic Steering Artifact and Ceiling

- Artifact: `.nmg-sdlc/verification/759.json`, clean tree, started 2026-12-09T00:23:05Z, generated 2026-12-09T00:40:06Z, duration 1021144 ms.
- Coverage of declarations: 20 declared, 20 recorded, complete.
- Ceiling: none.
- Selection: `selected` by `claude:opus` (medium), reused from the selection stored for this head. Tests: `scripts/__tests__/test-selection-gate.test.mjs`, `scripts/__tests__/sdlc-execute-queue.test.mjs`. Surfaces: `execute` (required), `shared-references` (required). Rejection: none.
- Line coverage of the selected tests: 81 changed lines, 81 hit, 0 uncovered.
- No validation result was carried or reused: this worktree had no earlier gate record.

## Acceptance Criteria Verification

From the review record at 783df2b8. No criterion's tests mock the path under test.

| AC | Description | Status | Exercised | Evidence |
|----|-------------|--------|-----------|----------|
| AC1 | A failed coverage command leaves a log | Pass | real entry point | `src/sdlc-verification-runtime.mjs` `coverageCheck` and `coverageFailure`; `@SCN001` runs real child processes for exit 3, timeout, ENOENT and SIGTERM |
| AC2 | The end of the output is kept | Pass | real entry point | `runCoverageCommand` keeps the last 65536 stderr bytes; `@SCN002` asserts the exact log |
| AC3 | The result points to the log | Pass | real entry point | `coverageFailure` summary and `selection` evidence `artifact`; `@SCN003` |
| AC4 | Passing runs are unchanged | Pass | real entry point | An exit-0 run writes no log; `@SCN004` |

Design paths DP1-DP6, consumers C1-C4, `INTEGRATED-772` and `INTEGRATED-774` pass in the review record. `repository.contract-tests`, which holds the #774 scenario file, passed at this head.

## Task Completion

| Task | Description | Status |
|------|-------------|--------|
| T001 | Log failed coverage commands and name the log | Complete |
| T002 | Regression scenarios and changelog | Complete |

## Architecture Review

| Area | Score (1-5) |
|------|-------------|
| SOLID Principles | 4 |
| Security | 5 |
| Performance | 4 |
| Testability | 5 |
| Error Handling | 4 |

Average: 4.4. The findings behind the scores are under Remaining Issues.

## Test Coverage

| AC | Scenario | Implementation | Status |
|----|----------|----------------|--------|
| AC1 | `@SCN001` | `scripts/__tests__/test-selection-gate.test.mjs` | Implemented |
| AC2 | `@SCN002` | `scripts/__tests__/test-selection-gate.test.mjs` | Implemented |
| AC3 | `@SCN003` | `scripts/__tests__/test-selection-gate.test.mjs` | Implemented |
| AC4 | `@SCN004` | `scripts/__tests__/test-selection-gate.test.mjs` | Implemented |

- Test-layer findings: none recorded by the review; `repository.test-layers` passed.
- Test execution: Pass

## Steering Doc Verification Gates

| Gate | Tier | Selection | Status | Duration | Evidence |
|------|------|-----------|--------|----------|----------|
| repository.tests | change | claude:opus, 2 test files | Pass | 74431 ms | 155 of 155 tests passed |
| repository.contract-tests | change | - | Pass | 20833 ms | 137 of 137 tests passed |
| repository.test-layers | change | - | Pass | 123 ms | exit 0 |
| repository.plugin-surface | change | - | Pass | 3935 ms | exit 0 |
| repository.current-specs | change | - | Pass | 3464 ms | exit 0 |
| repository.version | change | - | Pass | 1853 ms | exit 0 |
| repository.skill-inventory-tests | change | - | Pass | 13203 ms | 31 of 31 tests passed |
| repository.skill-inventory | change | - | Pass | 562 ms | exit 0 |
| repository.skill-inventory-fresh | change | - | Pass | 76 ms | exit 0 |
| repository.nmg-sdlc-smoke | none | surface `execute` | Pass | 745369 ms | delivered nmg-sdlc-smoke issue 459 |

**Gate Summary**: 10/10 applicable gates passed, 0 failed, 0 incomplete.

Not run: `repository.plugin-tests` (no hooks-module path changed) and the nine `*.full` validations (full tier, run on demand by `/sdlc-verify-full`).

`git diff --check origin/main...HEAD` also exited 0.

## Smoke Lifecycle Evidence

- Provisioning: the recorded issue, https://github.com/Nunley-Media-Group/nmg-sdlc-smoke/issues/459, was reused. It was open with `spec-created`, and its spec PR 460 was merged. It was drafted and specified during the earlier gate at 10474074. This run drafted nothing.
- Delivery: headless `/sdlc-execute` with this checkout's plugin ran start, implement, review, gate and deliver, and each stage passed.
- Proof: https://github.com/Nunley-Media-Group/nmg-sdlc-smoke/pull/461 is MERGED at head 4238126d8098f2bf316a32fc54d44e3b7a885d0e, the issue is CLOSED, and the closing-PR baseline before the run was empty.
- Limit: the smoke repository registers no validations, so this delivery proves the `execute` pipeline still works. It did not trigger a failed coverage command; the scenario tests prove that behaviour.

## Fixes Applied

None in the gate phase.

## Remaining Issues

All are `info` notes from the review and do not block. F1 (no gate record at the merged head) is resolved by this run.

| Finding | Location | Issue | Reason Not Fixed |
|---------|----------|-------|------------------|
| F2 | `src/sdlc-verification-runtime.mjs` | A run that fails during setup leaves an earlier `coverage-command.log` in place; no result names it | Info only |
| F3 | `src/sdlc-verification-runtime.mjs` | Unusual terminal escape sequences can hide a failure line from the summary; the log keeps the raw output | Info only |
| F4 | `src/sdlc-verification-runtime.mjs` | On report overflow the last stdout chunk is missing from the log | Existing capture behaviour |
| F5 | `src/sdlc-verification-runtime.mjs` | A coverage command that exits 0 with an invalid report leaves no log | `design.md` keeps this behaviour |

## Recommendation

**Ready for PR**
