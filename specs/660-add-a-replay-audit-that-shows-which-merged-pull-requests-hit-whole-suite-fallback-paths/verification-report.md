# Verification Report: Replay audit for whole-suite fallback paths

**Date**: 2026-11-30
**Issue**: #660
**Reviewer**: Claude (nmg-sdlc verify worker, gate phase)
**Scope**: Implementation verification against spec

**Verification head**: 40f1b7f0e18a2bfd325cd626f4d4746e2c199366

---

## Executive Summary

The replay audit (`scripts/fallback-replay-audit.mjs`, with the classifier `src/sdlc-path-classes.mjs`) meets every acceptance criterion and functional requirement. The review closed at `b4ceab96089dde96c2f5c1321485f7ec0cdd82d5` with no finding above `info`. The gate ran at the queue head `40f1b7f0`. That head adds only the version commit (`VERSION`, `package.json`, `.claude-plugin/plugin.json`, `CHANGELOG.md`) on top of `b4ceab9`, so the whole passed gate record was carried from `b4ceab9`.

| Category | Score (1-5) |
|----------|-------------|
| Spec Compliance | 5 |
| Architecture (SOLID) | 5 |
| Security | 5 |
| Performance | 4 |
| Testability | 4 |
| Error Handling | 4 |
| **Overall** | 4.5 |

### Implementation Status: Pass
**Total Issues**: 5 (all `info`, none blocking)

---

## Issue Scope

- Active issue: #660
- Spec: `specs/660-add-a-replay-audit-that-shows-which-merged-pull-requests-hit-whole-suite-fallback-paths`
- Manifest: `implicit single issue`
- Resolver status: `implicit_single_issue`
- Delivery: AC [AC1, AC2, AC3, AC4, AC5, AC6]; FR [FR1, FR2, FR3, FR4, FR5]; tasks [T001, T002, T003, T004]; scenarios [SCN001, SCN002, SCN003, SCN004, SCN005, SCN006]
- Regression: AC []; FR []; scenarios []

<!-- nmg-sdlc-issue-scope: {"issueNumber":660,"specPath":"specs/660-add-a-replay-audit-that-shows-which-merged-pull-requests-hit-whole-suite-fallback-paths","status":"implicit_single_issue","delivery":{"acceptanceCriteria":["AC1","AC2","AC3","AC4","AC5","AC6"],"functionalRequirements":["FR1","FR2","FR3","FR4","FR5"],"tasks":["T001","T002","T003","T004"],"scenarios":["SCN001","SCN002","SCN003","SCN004","SCN005","SCN006"]},"regression":{"acceptanceCriteria":[],"functionalRequirements":[],"scenarios":[]}} -->

## Delivery Validation

- Local verification: Pass
- PR evidence: Not required

---

## Deterministic Steering Artifact and Ceiling

- Artifact: `.nmg-sdlc/verification/660.json`, head `40f1b7f0e18a2bfd325cd626f4d4746e2c199366`, clean tree. Gate run started 2026-11-30T05:15:26Z and took 135 ms.
- Ceiling: none. Coverage: declared 4, recorded 4, complete `true`; no missing, duplicate or unknown results.
- Whole record carried: `carried.fromHeadSha` = `b4ceab96089dde96c2f5c1321485f7ec0cdd82d5` (generated 2026-11-30T05:11:43Z). Changed since then: `.claude-plugin/plugin.json`, `CHANGELOG.md`, `VERSION`, `package.json`. These are the version step and doc paths, so the record was carried with no new selection call and no new coverage run.
- Selection (stored by `--mode select` at this head, then reused by the gate): mode `selected`, reason `selected`, model `opus` at `medium` effort, tests [`scripts/__tests__/fallback-replay-audit.test.mjs`], surfaces [], required surfaces [], rejection `null`, guidance supplied `false`. No changed path matched `fallbackPaths`.

---

## Acceptance Criteria Verification

The evidence comes from the review record `.nmg-sdlc/verification/660-review.json` at `b4ceab9`. Every criterion's scenario drives the real `main()` entry point against a real git repository. No criterion's tests mock the path under test (`mockedEntryPoints` is empty).

| AC | Description | Status | Evidence |
|----|-------------|--------|----------|
| AC1 | Replay the last 40 merged pull requests by default | Pass | `scripts/fallback-replay-audit.mjs:23` DEFAULT_COUNT 40; `:112-117` `gh pr list --state merged --base <default>` sorted newest-first; @SCN001 (real entry point) |
| AC2 | Count argument | Pass | `parseArguments` `:50-72`; `main` `:193-197` exits 2 with usage and reads no history; @SCN002 (real entry point) |
| AC3 | Grouped by responsible fallback glob with the non-code-only share | Pass | `:136-149` one group per glob, every-path non-code-only rule; classifier in `src/sdlc-path-classes.mjs`; @SCN003, including the mixed-path case (real entry point) |
| AC4 | JSON report plus a text table | Pass | `main` `:205-212` writes `.nmg-sdlc/fallback-replay.json` or `--out`; `renderTable` `:166-184`; @SCN004 (real entry point) |
| AC5 | Read-only | Pass | only `gh`/`git` argument-array calls (`:37-46`); the report is the only write; @SCN005 (real entry point) |
| AC6 | History unavailable | Pass | `ghJson` `:74-82`, `changedPathsOf` `:98-104`, and `main` exit 1 with no report written; @SCN006 (real entry point) |

Functional requirements FR1-FR5 all passed review. Design paths DP1-DP7 all passed. Consumers C1-C4 all passed: the README section, the CHANGELOG bullet, the test import, and the manifest `coveragePaths`.

---

## Task Completion

| Task | Description | Status | Notes |
|------|-------------|--------|-------|
| T001 | Add the non-code path classifier | Complete | `src/sdlc-path-classes.mjs` |
| T002 | Add the replay audit CLI | Complete | `scripts/fallback-replay-audit.mjs` |
| T003 | Document the audit | Complete | `README.md` "Audit the fallback paths", `CHANGELOG.md` (#660) |
| T004 | Implement the `feature.gherkin` scenarios | Complete | `scripts/__tests__/fallback-replay-audit.test.mjs` |

---

## Architecture Assessment

| Area | Score (1-5) | Notes |
|------|-------------|-------|
| SOLID | 5 | Classifier split into its own module. The audit reuses `fallbackPathsOf` and `matches` instead of duplicating glob logic. The runner is injectable. |
| Security | 5 | No shell: `spawnSync` argument arrays. Count input is validated. The only write is the report file. |
| Performance | 4 | Bounded window of max(100, 3N) for `gh pr list`; one `git diff` per pull request. I2 records an edge-of-window approximation. |
| Testability | 4 | Scenarios drive `main()` against real git with a stubbed `gh`. I4 notes two design paths that no test drives. |
| Error Handling | 4 | Named exit 1 and exit 2 paths write nothing on failure. I3 notes that a report write failure surfaces as a stack trace. |

Average: 4.4 (architecture areas); overall 4.5 including spec compliance.

---

## Test Coverage

Kept test types: `bdd` only.

| AC | Scenario | Implementation | Status |
|----|----------|----------------|--------|
| AC1 | `@SCN001` | `scripts/__tests__/fallback-replay-audit.test.mjs` | Implemented |
| AC2 | `@SCN002` | `scripts/__tests__/fallback-replay-audit.test.mjs` | Implemented |
| AC3 | `@SCN003` | `scripts/__tests__/fallback-replay-audit.test.mjs` | Implemented |
| AC4 | `@SCN004` | `scripts/__tests__/fallback-replay-audit.test.mjs` | Implemented |
| AC5 | `@SCN005` | `scripts/__tests__/fallback-replay-audit.test.mjs` | Implemented |
| AC6 | `@SCN006` | `scripts/__tests__/fallback-replay-audit.test.mjs` | Implemented |

- Test-layer findings: no duplicates, no non-kept types, and no justified tests (implement handoff `justifiedTests: []`).

---

## Test Results

| Validation | Tier | Selection | Result | Ran at | Duration |
|------------|------|-----------|--------|--------|----------|
| `repository.tests` | change | `claude:opus`, reason `selected`, 1 test selected | Passed. Carried from `b4ceab9`, not rerun. `npm test -- __tests__/fallback-replay-audit.test.mjs`: 1 suite, 13/13 tests passed. Coverage passed with no selection rejection. | `b4ceab96089dde96c2f5c1321485f7ec0cdd82d5` | Jest 3.997 s at the original run; 0 s rerun here (carried) |
| `repository.nmg-sdlc-smoke` | none | reason `surface_not_selected` | Passed. Carried from `b4ceab9`: no bound smoke surface is selected for this change. | `b4ceab96089dde96c2f5c1321485f7ec0cdd82d5` | not run (no surface) |
| `repository.tests.full` | full | none | Skipped before merge (full tier; `/sdlc-verify-full` runs it) | n/a | n/a |
| `repository.nmg-sdlc-smoke.full` | full | none | Skipped before merge (full tier) | n/a | n/a |

Log: `.nmg-sdlc/verification/660/repository.tests.log`.

### Real Smoke Lifecycle Evidence

The selection picked no smoke surface (`surfaces: []`), and the change touches no file under `workflows/`, `agents/`, `references/`, `commands/`, `hooks/` or `.claude-plugin/` beyond the version line. So `repository.nmg-sdlc-smoke` passed as `surface_not_selected`. No smoke issue was provisioned and no surface was exercised. No plugin exercise was required, since `workflows/` and `agents/` are unchanged.

---

## Steering Doc Verification Gates

| Gate | Status | Evidence |
|------|--------|----------|
| Contract tests (`repository.tests`) | Pass | Carried from `b4ceab9`; selected test passed and coverage passed |
| Live smoke project (`repository.nmg-sdlc-smoke`) | Pass | `surface_not_selected` |
| Full-tier copies | Skipped | Full tier, not run before merge |

**Gate Summary**: 2/2 pre-merge gates passed, 0 failed, 0 incomplete. 2 full-tier gates were skipped by design.

---

## Fixes Applied

| Severity | Category | Location | Original Issue | Fix Applied | Routing |
|----------|----------|----------|----------------|-------------|---------|
| minor | Testability | `scripts/__tests__/fallback-replay-audit.test.mjs` | F1 (earlier review): no case proved the every-path non-code-only rule | Implement added a mixed-path @SCN003 case (`b4ceab9`) | `direct` |

## Remaining Issues

| Severity | Category | Location | Issue | Reason Not Fixed |
|----------|----------|----------|-------|------------------|
| info | Accuracy | `scripts/fallback-replay-audit.mjs` | I1: for rebase-merged multi-commit pull requests, `<oid>^1..<oid>` reports only the last commit's paths | Follows FR1 as written |
| info | Performance | `scripts/fallback-replay-audit.mjs` | I2: the `gh pr list` window is in creation order, so an old pull request merged recently can fall outside it | Matches the design's window |
| info | Error handling | `scripts/fallback-replay-audit.mjs:208-209` | I3: a report write failure exits 1 with a stack trace | The design names no message for it; implement recorded this as deliberate |
| info | Testability | `scripts/__tests__/fallback-replay-audit.test.mjs` | I4: the `gh repo view` failure and the zero-hit line are not driven by any test | Not acceptance criteria; only `bdd` tests are kept |
| info | Coverage tooling | `src/sdlc-path-classes.mjs` | I5: recorded changed-line coverage lists only lines 1-3 | Coverage-tool observation; the classifier is exercised end to end by @SCN003 |

## Recommendation

Ready for PR.
