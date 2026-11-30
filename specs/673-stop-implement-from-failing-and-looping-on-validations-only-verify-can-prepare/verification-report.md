# Verification Report: Implement fails and loops on validations only verify can prepare

**Date**: 2026-11-30
**Issue**: #673
**Reviewer**: Claude (nmg-sdlc verify worker)
**Scope**: Implementation verification against spec
**Verification head**: 6564be59dcad6c5afa2119be3b40ead5e64fd7a3

---

## Executive Summary

The review of this change passed at 530ea8db943c082e1abb6ce40239be76b09c6325 with no finding above `info` (8 info notes). The pre-merge gate ran at the queue head 6564be59dcad6c5afa2119be3b40ead5e64fd7a3 (default branch integrated, version prepared). Both required change-tier validations passed: `repository.tests` was carried from 530ea8d, and `repository.nmg-sdlc-smoke` delivered smoke issue #402 live.

| Category | Score (1-5) |
|----------|-------------|
| Spec Compliance | 5 |
| Architecture (SOLID) | 5 |
| Security | 5 |
| Performance | 4 |
| Testability | 4 |
| Error Handling | 5 |
| **Overall** | 4.7 |

### Implementation Status: Pass
**Total Issues**: 8 (all `info`; no blocking, major or minor)

---

## Issue Scope

- Active issue: #673
- Spec: `specs/673-stop-implement-from-failing-and-looping-on-validations-only-verify-can-prepare`
- Manifest: implicit single issue
- Resolver status: `implicit_single_issue`
- Delivery: AC [AC1-AC6]; FR [FR1-FR7]; tasks [T001-T005]; scenarios [SCN001-SCN006]
- Regression: AC []; FR []; scenarios []

<!-- nmg-sdlc-issue-scope: {"issueNumber":673,"specPath":"specs/673-stop-implement-from-failing-and-looping-on-validations-only-verify-can-prepare","status":"implicit_single_issue","delivery":{"acceptanceCriteria":["AC1","AC2","AC3","AC4","AC5","AC6"],"functionalRequirements":["FR1","FR2","FR3","FR4","FR5","FR6","FR7"],"tasks":["T001","T002","T003","T004","T005"],"scenarios":["SCN001","SCN002","SCN003","SCN004","SCN005","SCN006"]},"regression":{"acceptanceCriteria":[],"functionalRequirements":[],"scenarios":[]}} -->

## Delivery Validation

- Local verification: Pass
- PR evidence: Not required

---

## Deterministic Steering Artifact and Ceiling

- Artifact: `.nmg-sdlc/verification/673.json` at head 6564be59dcad6c5afa2119be3b40ead5e64fd7a3 (steering sha256:67397620…, spec sha256:3af60eb8…)
- Ceiling: `null`
- Coverage: declared 4, recorded 4, complete true; no missing, duplicate or unknown
- Gate started 2026-11-30T19:18:58Z, duration 834104 ms
- Selection: mode `all`, reason `fallback_path` (`steering/manifest.json` changed; this is a real manifest change adding `preparedBy`, not docs-only), model opus/medium. Required surfaces: execute, shared-references, project-steering, script-assets. No rejection.

---

## Acceptance Criteria Verification

All from the review record `.nmg-sdlc/verification/673-review.json` (reviewed head 530ea8d; changes since are version-only). Every criterion is exercised through its real entry point; no criterion's tests mock the path under test.

| AC | Description | Status | Evidence |
|----|-------------|--------|----------|
| AC1 | Implement does not fail a verify-prepared validation | Pass | `src/sdlc-verification-runtime.mjs:733-736`, `scripts/sdlc-verify-steering.mjs:28-29`; @SCN001; implement record at 530ea8d showed `leftForVerify: [repository.nmg-sdlc-smoke]`, ceiling null |
| AC2 | The branch goes on to verify | Pass | `scripts/verification-readiness.mjs:314-322`, `scripts/sdlc-execute.mjs:794,878`; @SCN002; this run itself routed implement to verify |
| AC3 | Verify runs it once at the merging head | Pass | `priorPassedResults` passed-only; @SCN003; this gate ran the smoke provider at 6564be5 (passed) |
| AC4 | A left-for-verify result never permits a merge | Pass | `scripts/sdlc-deliver.mjs:1354-1360`, `scripts/sdlc-execute.mjs:792-794`; @SCN004 |
| AC5 | Other failures still return to implement | Pass | `gateFailing` (`scripts/sdlc-execute.mjs:845-849`); @SCN005 |
| AC6 | Validations without the declaration are unchanged | Pass | `preparedBy === "verify"` guard (733); @SCN006 |

---

## Task Completion

| Task | Description | Status | Notes |
|------|-------------|--------|-------|
| T001 | Accept the `preparedBy` declaration | Complete | `src/sdlc-steering-runtime.mjs:13-15,280` |
| T002 | Record left-for-verify in an implement-stage run | Complete | runtime + CLI + readiness |
| T003 | Route to verify and refuse the merge | Complete | sdlc-execute, sdlc-deliver |
| T004 | Declare the smoke validations and document the contract | Complete | `steering/manifest.json:146,183`, `workflows/write-code/WORKFLOW.md`, `references/steering-schema.md`, CHANGELOG |
| T005 | Implement the Regression Scenarios | Complete | @SCN001-@SCN006 |

---

## Architecture Assessment

| Area | Score (1-5) | Notes |
|------|-------------|-------|
| SOLID | 5 | Status is introduced in the runtime and consumed through existing gates; no new responsibilities leak into callers |
| Security | 5 | Closed enum for `preparedBy`; `--stage` accepts only `implement`; no new shell surface |
| Performance | 4 | F3: an implement rerun disables carry of smoke, so a repair after a gate failure reruns the smoke delivery |
| Testability | 4 | F1, F2, F7: untested `registeredGateStatus` guard, narrow SCN005 negative assertion, untested invalid-value paths |
| Error Handling | 5 | Left-for-verify never counts as pass; deliver, finalize and routing all refuse it |

---

## Test Coverage

| AC | Scenario | Implementation | Status |
|----|----------|----------------|--------|
| AC1 | `@SCN001` | `scripts/__tests__/sdlc-verification-runtime.test.mjs` | Implemented |
| AC2 | `@SCN002` | `scripts/__tests__/sdlc-execute.test.mjs` | Implemented |
| AC3 | `@SCN003` | `scripts/__tests__/sdlc-verification-runtime.test.mjs` | Implemented |
| AC4 | `@SCN004` | `scripts/__tests__/sdlc-deliver.test.mjs` | Implemented |
| AC5 | `@SCN005` | `scripts/__tests__/sdlc-execute.test.mjs` | Implemented |
| AC6 | `@SCN006` | `scripts/__tests__/sdlc-verification-runtime.test.mjs` | Implemented |

Kept test layers: `bdd`. Test-layer findings: no duplicates and no non-kept types. Changes to `nmg-sdlc-smoke.test.mjs` and `scripts/test-layers-allowlist.json` update existing tests for the new manifest key.

---

## Test Results (Steering Verification Gates)

| Validation | Tier | Selection | Status | Duration | Evidence |
|------------|------|-----------|--------|----------|----------|
| repository.tests | change | claude:opus, fallback_path (`steering/manifest.json`), every test | Pass (carried) | 164079 ms at the source head | **Carried** from head 530ea8db943c082e1abb6ce40239be76b09c6325 (generated 2026-11-30T19:11:23Z); only VERSION, CHANGELOG.md, package.json and .claude-plugin/plugin.json version lines changed since. `npm test` exit 0 (2259 passed / 2 skipped per implement handoff) |
| repository.nmg-sdlc-smoke | — | surface `execute` selected | Pass (ran) | 833677 ms | Real delivery of nmg-sdlc-smoke #402 through this checkout's `/sdlc-execute`: PR #404 MERGED at 2026-11-30T19:31:12Z, headRefOid 6f394ac8bcd681fdd0c2c72f9acacaa7ef8a3148, issue #402 CLOSED |
| repository.tests.full | full | — | Skipped (full tier, `/sdlc-verify-full`) | — | — |
| repository.nmg-sdlc-smoke.full | full | — | Skipped (full tier, `/sdlc-verify-full`) | — | — |

**Gate Summary**: 2/2 applicable required passed (1 carried, 1 ran), 0 failed, 0 incomplete.

### Real Smoke Lifecycle Evidence

- Provisioning: no record existed in this checkout and the previous recorded issue (#311) was closed. Open issue #402 (spec-created, spec PR #403 merged, authored by the gh user, provisioned earlier today by the #659 verification and never delivered) was reused instead of drafting a new one; `.nmg-sdlc/smoke/provisioned.json` records it.
- The smoke run exercised the new behaviour on the execute surface: implement in the smoke delivery used `--stage implement` from this checkout's write-code workflow, and the run reached verify and deliver with no implement loop.
- No interactive surface was selected, so no tmux surface exercise was required.

---

## Fixes Applied

None. Verification under `/sdlc-execute` does not edit source.

## Remaining Issues

| Severity | Category | Location | Issue | Reason Not Fixed |
|----------|----------|----------|-------|------------------|
| info | Testability | `scripts/__tests__/sdlc-execute.test.mjs` | F1: `registeredGateStatus` guard (sdlc-execute.mjs:794) has no dedicated test | Info only; deliver still refuses the merge |
| info | Testability | `scripts/__tests__/sdlc-execute.test.mjs` | F2: @SCN005 negative assertion matches one exact string | Info only |
| info | Performance | `src/sdlc-verification-runtime.mjs` | F3: an implement rerun replaces carriable smoke with left_for_verify, so the gate reruns smoke after a repair | By design |
| info | Error Handling | `steering/manifest.json` | F4: installed plugin versions before this release reject `preparedBy` (steering_manifest_unknown_key); install the release or use --plugin-dir after merge | Self-hosting version skew |
| info | Spec Compliance | `scripts/verification-readiness.mjs` | F5: returned `leftForVerify` has no reader | Info only |
| info | Process | `workflows/write-code/WORKFLOW.md` | F6: implement handoff does not record the skill-creator invocation; skill inventory and plugin-surface checks passed | Info only |
| info | Testability | `scripts/__tests__/sdlc-verification-runtime.test.mjs` | F7: surface-bound path and invalid `preparedBy`/`--stage` values have no scenario test | Kept layer is bdd only |
| info | Documentation | `references/steering-schema.md` | F8: an indented paragraph now renders under the `preparedBy` bullet | Info only |

## Recommendation

Ready for PR.
