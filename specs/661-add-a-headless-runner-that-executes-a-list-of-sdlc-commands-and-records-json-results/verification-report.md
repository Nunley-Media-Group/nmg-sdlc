# Verification Report: Add a headless runner that executes a list of /sdlc commands and records JSON results

**Date**: 2026-11-29
**Issue**: #661
**Reviewer**: Claude (nmg-sdlc verify worker, gate phase)
**Scope**: Implementation verification against spec
**Verification head**: 202916632b6064cc2abdff5b77d7f3c3253ab9bc

---

## Executive Summary

The review of head `0e3525003adda8e36f87396d4ef0f51bb3459301` passed in full mode with no finding above `info`. The gate ran at the merge-queue head `202916632b6064cc2abdff5b77d7f3c3253ab9bc`, which adds only the version step (`VERSION`, `package.json`, `.claude-plugin/plugin.json`, `CHANGELOG.md`) on top of the reviewed head. Because no counted path changed, the runner carried the whole passed gate record from `0e35250`. It made no new selection call and no new coverage run.

| Category | Score (1-5) |
|----------|-------------|
| Spec Compliance | 5 |
| Architecture (SOLID) | 5 |
| Security | 5 |
| Performance | 5 |
| Testability | 4 |
| Error Handling | 4 |
| **Overall** | 4.67 |

### Implementation Status: Pass
**Total Issues**: 4 (all `info`; none block)

---

## Issue Scope

- Active issue: #661
- Spec: `specs/661-add-a-headless-runner-that-executes-a-list-of-sdlc-commands-and-records-json-results`
- Manifest: implicit single issue
- Resolver status: `implicit_single_issue`
- Delivery: AC [AC1, AC2, AC3, AC4, AC5]; FR [FR1, FR2, FR3, FR4, FR5]; tasks [T001, T002, T003]; scenarios [SCN001, SCN002, SCN003, SCN004, SCN005]
- Regression: AC []; FR []; scenarios []

<!-- nmg-sdlc-issue-scope: {"issueNumber":661,"specPath":"specs/661-add-a-headless-runner-that-executes-a-list-of-sdlc-commands-and-records-json-results","status":"implicit_single_issue","delivery":{"acceptanceCriteria":["AC1","AC2","AC3","AC4","AC5"],"functionalRequirements":["FR1","FR2","FR3","FR4","FR5"],"tasks":["T001","T002","T003"],"scenarios":["SCN001","SCN002","SCN003","SCN004","SCN005"]},"regression":{"acceptanceCriteria":[],"functionalRequirements":[],"scenarios":[]}} -->

## Delivery Validation

- Local verification: Pass
- PR evidence: Not required

---

## Deterministic Steering Artifact and Ceiling

- Artifact: `.nmg-sdlc/verification/661.json`, identity head `202916632b6064cc2abdff5b77d7f3c3253ab9bc`, tier `pre-merge`
- Ceiling: none (`null`)
- Coverage: declared 4, recorded 4, complete `true`; none missing, duplicated or unknown
- Whole-record carry: `carried.fromHeadSha` = `0e3525003adda8e36f87396d4ef0f51bb3459301` (generated 2026-11-30T05:40:01.766Z). The changed paths since then are `.claude-plugin/plugin.json`, `CHANGELOG.md`, `VERSION` and `package.json`, which are the version step and doc paths, so none of them counts as a change.
- Selection: mode `selected`, reason `selected`. Selected tests: `scripts/__tests__/run-sdlc-commands.test.mjs` and `scripts/__tests__/changelog-citation-contract.test.mjs`. Surfaces: none. Rejection: none.
- This gate run took 147 ms, started at 2026-11-30T05:43:56.273Z. It carried every result and ran no validation.

---

## Acceptance Criteria Verification

The evidence comes from the review record `.nmg-sdlc/verification/661-review.md` at `0e35250`. Each AC's test drives the real entry point, and no AC's test mocks the path under test.

| AC | Description | Status | Evidence |
|----|-------------|--------|----------|
| AC1 | Commands run in order | Pass | `scripts/run-sdlc-commands.mjs:122-131` runs each command in turn through `runExercise`. `@SCN001` (`scripts/__tests__/run-sdlc-commands.test.mjs:66-83`) drives the real `runExercise` with a fake `claude` child. |
| AC2 | One JSON result file per run | Pass | `scripts/run-sdlc-commands.mjs:67-77,117,124-125`. `@SCN002` (`:85-110`) checks the default and `--out` directories and the exact file content. |
| AC3 | Stop at the first failure | Pass | `scripts/run-sdlc-commands.mjs:91,127-130,152`. `@SCN003` (`:132-153`) runs through `main()`: the third command never runs and the exit code is 1. |
| AC4 | Interactive-only commands are skipped | Pass | `scripts/run-sdlc-commands.mjs:56-59,81-83,91`. `@SCN004` (`:156-211`) covers the pre-launch skip and the runtime `interactive_only` path, and confirms `/sdlc-execute` runs. |
| AC5 | All succeed | Pass | `scripts/run-sdlc-commands.mjs:121,132`. `@SCN005` (`:214-227`) runs through `main()` and gets exit 0. |

Functional requirements FR1 through FR5 pass, as do design paths DP1 through DP5 and consumers CN1 through CN3. The review record has the evidence for each.

---

## Task Completion

| Task | Description | Status | Notes |
|------|-------------|--------|-------|
| T001 | Command-list runner | Complete | `scripts/run-sdlc-commands.mjs` |
| T002 | Implement the `feature.gherkin` scenarios | Complete | `scripts/__tests__/run-sdlc-commands.test.mjs` |
| T003 | Changelog | Complete | `CHANGELOG.md` `[Unreleased]` bullet ends with `(#661)` |

---

## Architecture Assessment

The scores come from the three review lenses: acceptance, failure-paths and test-quality, all complete.

| Area | Score (1-5) | Notes |
|------|-------------|-------|
| SOLID | 5 | The runner has one job. It reuses `runExercise`, `parseInteractiveSlash` and `DIRECT_COMMANDS`, and takes `runCommand` as an injected dependency. |
| Security | 5 | Commands go to the child as argument arrays, and the output path is resolved explicitly. There is no shell interpolation. |
| Performance | 5 | The run is sequential, as the spec requires, and has no unbounded scans. |
| Testability | 4 | Scenario tests use real file I/O and a fake `claude` child. The cancelled/130 path has no scenario (F3, info). |
| Error Handling | 4 | Stable exit codes cover usage, failure and cancellation. There is no friendly handler for I/O failures at the CLI entry (F1, info), and an abort between commands has an edge case (F2, info). |

---

## Test Coverage

### Scenario Coverage

| AC | Scenario | Implementation | Status |
|----|----------|----------------|--------|
| AC1 | `@SCN001` | `scripts/__tests__/run-sdlc-commands.test.mjs` | Implemented |
| AC2 | `@SCN002` | `scripts/__tests__/run-sdlc-commands.test.mjs` | Implemented |
| AC3 | `@SCN003` | `scripts/__tests__/run-sdlc-commands.test.mjs` | Implemented |
| AC4 | `@SCN004` | `scripts/__tests__/run-sdlc-commands.test.mjs` | Implemented |
| AC5 | `@SCN005` | `scripts/__tests__/run-sdlc-commands.test.mjs` | Implemented |

### Test-Layer Findings

Kept test types: `bdd`

- Duplicate: none
- Non-kept type: none
- Justified: none

---

## Test Results

| Validation | Tier | Selection | Status | Duration | Evidence |
|------------|------|-----------|--------|----------|----------|
| `repository.tests` | change | `claude:opus`, reason `selected`, 2 tests selected, no fallback path | Pass (carried from `0e3525003adda8e36f87396d4ef0f51bb3459301`) | 1679 ms at the carried head. Not rerun here. | `npm test -- __tests__/run-sdlc-commands.test.mjs __tests__/changelog-citation-contract.test.mjs` exited 0: 2 suites, 15 tests passed. Log: `.nmg-sdlc/verification/661/repository.tests.log` |
| `repository.nmg-sdlc-smoke` | none (untiered) | `claude:opus`, reason `surface_not_selected` | Pass (carried from `0e3525003adda8e36f87396d4ef0f51bb3459301`) | Not rerun here | No bound smoke surface is selected: the change touches only `scripts/` and version or doc files. |
| `repository.tests.full` | full | none | Skipped before merge | n/a | `/sdlc-verify-full` runs the full tier on demand. |
| `repository.nmg-sdlc-smoke.full` | full | none | Skipped before merge | n/a | `/sdlc-verify-full` runs the full tier on demand. |

### Real Smoke Lifecycle Evidence

No smoke surface was selected (`selection.surfaces` is empty), so no smoke issue was provisioned and no interactive surface was exercised. `repository.nmg-sdlc-smoke` passed as `surface_not_selected`.

### Exercise Test Results

Not applicable. The diff does not touch `workflows/` or `agents/`.

---

## Steering Doc Verification Gates

| Gate | Status | Evidence |
|------|--------|----------|
| Contract tests (`repository.tests`) | Pass | Carried from `0e35250`. The selected tests passed, and the selection and coverage checks raised no rejection. |
| Live smoke project (`repository.nmg-sdlc-smoke`) | Pass | `surface_not_selected` |
| Full-tier copies | Skipped (pre-merge) | `/sdlc-verify-full` runs them on demand. |

**Gate Summary**: 2 of 2 applicable pre-merge gates passed, 0 failed, 0 incomplete. The 2 full-tier gates are skipped by tier.

---

## Fixes Applied

None. The verify stage edited no source.

## Remaining Issues

The only remaining items are `info` notes from the review. None blocks merge.

| Severity | Category | Location | Issue | Reason Not Fixed |
|----------|----------|----------|-------|------------------|
| info | Error Handling | `scripts/run-sdlc-commands.mjs:159` | An `mkdir` or `writeFile` failure at the CLI entry surfaces as an unhandled rejection with exit 1, not as a stderr message (F1). | The design names no I/O-failure exit code. This is a candidate follow-up. |
| info | Error Handling | `scripts/run-sdlc-commands.mjs` | An abort between commands is recorded only at the next headless command. If every remaining command is skipped, the run exits 0 (F2). | It is an edge case outside the ACs. |
| info | Testing | `scripts/__tests__/run-sdlc-commands.test.mjs` | The cancelled/130 path has no scenario (F3). | No AC names cancellation, and the project keeps only `bdd` tests. |
| info | Docs | `CONTRIBUTING.md` | The new list runner is not documented next to `exercise-claude.mjs` (F4). | The spec tasks no docs. |

---

## Recommendation

**Ready for PR**

Every acceptance criterion, functional requirement and task is satisfied. Coverage of the registered pre-merge gate is complete, every applicable required result passed (carried from the reviewed head, since only the version step changed), and no ceiling applies.
