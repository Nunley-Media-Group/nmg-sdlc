# Verification Report: Deny gh pr merge while any pull request check is red or pending

**Date**: 2026-11-29
**Issue**: #657
**Reviewer**: Claude (nmg-sdlc verify worker)
**Scope**: Implementation verification against spec

**Verification head**: 20bd507841f533c74bc1d5841c019cb3b3a19343

---

## Executive Summary

| Category | Score (1-5) |
|----------|-------------|
| Spec Compliance | 5 |
| Architecture (SOLID) | 5 |
| Security | 4 |
| Performance | 5 |
| Testability | 4 |
| Error Handling | 5 |
| **Overall** | 4.7 |

### Implementation Status: Pass
**Total Issues**: 5 (all `info`; none blocking, major or minor)

The review of head `99f72b564a777b77a63fd1a4e843583999ce7220` was a full review and passed. Since then the only change is the delivery version step (`VERSION`, `package.json`, `.claude-plugin/plugin.json`, `CHANGELOG.md`, 4.29.0), which `20bd507` adds. The pre-merge gate ran at `20bd507841f533c74bc1d5841c019cb3b3a19343`. Both pre-merge validations passed there, and no result was carried from an earlier head.

---

## Issue Scope

- Active issue: #657
- Spec: `specs/657-deny-gh-pr-merge-while-any-pull-request-check-is-red-or-pending`
- Manifest: implicit single issue
- Resolver status: `implicit_single_issue`
- Delivery: AC [AC1, AC2, AC3, AC4, AC5]; FR [FR1, FR2, FR3, FR4, FR5]; tasks [T001, T002, T003, T004]; scenarios [SCN001, SCN002, SCN003, SCN004, SCN005]
- Regression: AC []; FR []; scenarios []

<!-- nmg-sdlc-issue-scope: {"issueNumber":657,"specPath":"specs/657-deny-gh-pr-merge-while-any-pull-request-check-is-red-or-pending","status":"implicit_single_issue","delivery":{"acceptanceCriteria":["AC1","AC2","AC3","AC4","AC5"],"functionalRequirements":["FR1","FR2","FR3","FR4","FR5"],"tasks":["T001","T002","T003","T004"],"scenarios":["SCN001","SCN002","SCN003","SCN004","SCN005"]},"regression":{"acceptanceCriteria":[],"functionalRequirements":[],"scenarios":[]}} -->

## Delivery Validation

- Local verification: Pass
- PR evidence: Not required

---

## Deterministic Steering Artifact and Ceiling

- Artifact: `.nmg-sdlc/verification/657.json`, generated at head `20bd507841f533c74bc1d5841c019cb3b3a19343` with a clean tree.
- Tier: `pre-merge`. Started 2026-11-30T04:00:51Z; total duration 1,183,710 ms (about 19.7 min).
- Ceiling: none.
- Coverage: declared 4, recorded 4, complete. Nothing is missing, duplicated or unknown.
- Selection: mode `all`, reason `fallback_path`. The fallback path is `hooks/register.test.ts`. Required surfaces: `draft-issue`, `write-spec`, `onboard-project`, `upgrade-project`, `steering`, `run-retro`, `execute`, `plugin-host`. Model `opus`, effort `medium`. Rejection: none.
- Carried results: none. Every pre-merge result ran fresh at this head.

---

## Acceptance Criteria Verification

The evidence comes from the review record (`.nmg-sdlc/verification/657-review.md`, head `99f72b5`). Every acceptance test drives the real hooks-module Bash `tool.call` handler and stubs only the `gh` process. No criterion's tests mock the path under test.

| AC | Description | Status | Exercised | Evidence |
|----|-------------|--------|-----------|----------|
| AC1 | Merge denied on a failing or pending check | Pass | real entry point | `hooks/register.ts` (lines 919-921) calls `mergeDenial` before `next()`. `src/host-events.mjs` `mergeChecksVerdict` denies with "checks not green: <name> (<bucket>)". The @SCN001 examples are fail, cancel and pending on a non-required check. |
| AC2 | Green or check-less pull request merges unchanged | Pass | real entry point | @SCN002 covers three cases: pass plus skipping rows, `[]`, and the "no checks reported" exit 1. Each forwards the command unchanged. |
| AC3 | Unreadable check state fails closed | Pass | real entry point | `mergeDenial` turns a thrown lookup into exit -1. The verdict then denies with "could not read checks", naming the target. @SCN003 covers the error exit, a thrown lookup and non-array JSON. |
| AC4 | Controller merges keep working | Pass | real entry point | For `sdlc-deliver.mjs` and `publish-approved-spec.mjs merge`, @SCN004 asserts that no `gh` lookup runs and the command forwards unchanged. |
| AC5 | Commands that are not merges are untouched | Pass | real entry point | @SCN005: `gh pr view`, `gh pr checks` and a commit message that contains "gh pr merge" make no lookup. |

| FR | Status | Evidence |
|----|--------|----------|
| FR1 | Pass | `shellTokens`, `commandWordLists` and `mergeInvocation` in `src/host-events.mjs`. These find the target and `-R`/`--repo` after assignments and separators. |
| FR2 | Pass | `mergeChecksArgv` builds `gh pr checks [target] [--repo repo] --json name,bucket`, with a 30 s timeout. The output names every non-green check. |
| FR3 | Pass | The fallback denial names the target or "the current branch", plus the first stderr line or the exit code. |
| FR4 | Pass | All checks pass or skipping, an empty list, or no checks reported: the command continues unchanged. |
| FR5 | Pass | When the command is not a merge, no lookup runs. |

---

## Task Completion

| Task | Description | Status | Notes |
|------|-------------|--------|-------|
| T001 | Classify merge invocations and check results | Complete | `src/host-events.mjs`, `src/host-events.d.mts` |
| T002 | Deny guarded merges in the hooks module | Complete | `hooks/register.ts` |
| T003 | Document the merge guard | Complete | README "Merge guard" section; CHANGELOG `[Unreleased]` bullet ends with `(#657)`, rolled to 4.29.0 by delivery |
| T004 | Implement the `feature.gherkin` scenarios | Complete | `hooks/register.test.ts` @SCN001-@SCN005 |

---

## Architecture Assessment

### SOLID Compliance

| Principle | Score (1-5) | Notes |
|-----------|-------------|-------|
| Single Responsibility | 5 | Pure classifiers live in `src/host-events.mjs`. The hooks module only runs the lookup and denies. |
| Open/Closed | 5 | The guard is added before the existing Bash handler logic. Existing branches are unchanged. |
| Liskov Substitution | 5 | Not applicable beyond the typed declarations, which match the runtime. |
| Interface Segregation | 5 | Three small exports: `mergeGuardInvocations`, `mergeChecksArgv`, `mergeChecksVerdict`. |
| Dependency Inversion | 5 | The hooks module still imports no Node built-ins. The process runner is the host's. |

### Layer Separation

The change respects the hooks-module boundary. Node-free helpers sit in `src/host-events.mjs`, and `hooks/register.ts` consumes them.

### Dependency Flow

`hooks/register.ts` depends on `src/host-events.mjs` and the host process API. Nothing depends in the other direction.

---

## Security Assessment

- [x] Authentication: unchanged. The `gh` lookup uses the user's existing CLI auth.
- [x] Authorization: the guard only denies and never broadens permission.
- [x] Input validation: the command text is tokenized, not evaluated, and the lookup argv is an argument array (no shell interpolation).
- [x] Injection prevention: the target and repo go into the argv as separate elements.
- [x] Data protection: no secrets are logged.

Scope note F1 (info): wrapper forms such as `env`, `sudo`, `xargs` and `bash -c` are not detected. This matches FR1 as written.

---

## Performance Assessment

- [x] Async patterns: one lookup per merge invocation, with a 30 s timeout.
- [x] Caching: not needed.
- [x] Resource management: non-merge commands start no process.
- [x] Query optimization: the lookup requests only `name,bucket`.

---

## Test Coverage

### Scenario Coverage

| AC | Scenario | Implementation | Status |
|----|----------|----------------|--------|
| AC1 | `@SCN001` | `hooks/register.test.ts` | Implemented |
| AC2 | `@SCN002` | `hooks/register.test.ts` | Implemented |
| AC3 | `@SCN003` | `hooks/register.test.ts` | Implemented |
| AC4 | `@SCN004` | `hooks/register.test.ts` | Implemented |
| AC5 | `@SCN005` | `hooks/register.test.ts` | Implemented |

### Test-Layer Findings

The only kept test type is `bdd`.

Among the test files the branch added or changed:

- Duplicate: none
- Non-kept type: none
- Justified: none

Test execution: Pass. Through its own handler suite, the full Jest run below includes `hooks/register.test.ts`. The implement handoff also recorded `claude plugin test .` with 110 passing at `99f72b5`. That run is implement's evidence, and the gate did not repeat it.

---

## Steering Doc Verification Gates

| Gate | Tier / Selection | Status | Duration | Evidence |
|------|------------------|--------|----------|----------|
| `repository.tests` | `change`; selection `claude:opus`, reason `fallback_path` (`hooks/register.test.ts`), full suite | Pass (ran at `20bd507`) | 159,840 ms | `npm test --` exited 0: 95 suites passed and 1 skipped; 2209 tests passed and 2 skipped. Heavy pool slot 1, waited 0 ms. Log: `.nmg-sdlc/verification/657/repository.tests.log` |
| `repository.nmg-sdlc-smoke` | `tier: null`, `selection: null` | Pass (ran at `20bd507`) | 1,023,301 ms | It exercised `draft-issue`, `write-spec`, `onboard-project`, `upgrade-project`, `steering`, `run-retro` and `execute`, and delivered smoke #393. Merged PR #395 has head `dd3769cc8766ffd7103a55112d319da2bcb0b670`, and issue #393 is CLOSED. |
| `repository.tests.full` | `full` | Skipped before merge | — | `/sdlc-verify-full` runs it on demand |
| `repository.nmg-sdlc-smoke.full` | `full` | Skipped before merge | — | `/sdlc-verify-full` runs it on demand |

**Gate Summary**: 2 of 2 applicable pre-merge gates passed; 0 failed; 0 incomplete. The 2 `full`-tier gates were skipped before merge.

### Real Smoke Lifecycle Evidence

Each interactive surface was driven live at head `20bd507841f533c74bc1d5841c019cb3b3a19343`. Each ran in an interactive `claude --plugin-dir <this checkout>` session inside a detached tmux session, against a fresh single-branch clone of `Nunley-Media-Group/nmg-sdlc-smoke`. Every record and transcript is under `.nmg-sdlc/smoke/surfaces/`.

| Surface | Command | Result |
|---------|---------|--------|
| `draft-issue` | `/sdlc-draft-issue <provision.need>` | Passed. It drafted smoke issue #393 (Enhancement, milestone v3), and `.nmg-sdlc/smoke/provisioned.json` records #393. |
| `write-spec` | `/sdlc-write-spec #393` | Passed. #393 has `spec-created`, and spec PR #394 (`docs: approve spec for #393`) is merged. The run ended with "Finished". |
| `onboard-project` | `/sdlc-onboard-project` | Passed. It found the project already onboarded, delegated to upgrade, and left the clone clean. |
| `upgrade-project` | `/sdlc-upgrade-project` | Passed. Detect ran, apply ran, and a re-detect came back clean. The apply's own contract-mandated `spec-created` label backfill was the only remote write. |
| `steering` | `/sdlc-steering` | Passed. It made a one-sentence `project.tech` update, and apply and validate both returned ok. |
| `run-retro` | `/sdlc-run-retro` | Passed. It wrote the retrospective files inside the clone. |
| `execute` | `/sdlc-execute #393`, run by the provider | Passed. #393 was delivered through merged PR #395 and is CLOSED. |

No session needed the `!` permission workaround, and no nmg-sdlc defect was seen on any surface. The run made nothing in the smoke repository by hand.

---

## Fixes Applied

| Severity | Category | Location | Original Issue | Fix Applied | Routing |
|----------|----------|----------|----------------|-------------|---------|
| — | — | — | None. The review passed with only `info` findings. | — | — |

## Remaining Issues

### Critical Issues
None.

### High Priority
None.

### Medium Priority
None.

### Low Priority
These are `info` notes from the review record. They are not defects.

| ID | Category | Location | Issue | Reason Not Fixed |
|----|----------|----------|-------|------------------|
| F1 | Security | `src/host-events.mjs` | Wrapper forms (`env X=1`, `sudo`, `command`, `time`, `nohup`, `xargs`, `bash -c`) are not detected as merges. | Outside FR1 as written; a scope note. |
| F2 | Testing | `hooks/register.test.ts`, `feature.gherkin` | No scenario covers the `-R/--repo` parsing variants, URL or branch targets, a merge with no target, or compound commands. | These would need new scenarios; the parser reads correctly on inspection. |
| F3 | Error Handling | `src/host-events.mjs` | Any bucket other than pass or skipping is denied, which is slightly stricter than the design's list. | It fails closed, which fits the issue's intent. |
| F4 | Error Handling | `src/host-events.mjs` | Unquoted comment or here-doc text containing `gh pr merge` triggers a lookup and can produce a false denial. | It fails closed and is rare. |
| F5 | Testing | `.nmg-sdlc/verification/657.json` | The gate artifact was absent at review time. | Resolved: the gate produced it at `20bd507`. |

---

## Positive Observations

- The classifiers are pure, and tests drive the real hooks-module handler. A stray lookup would deny, so the "no lookup" scenarios would fail on a regression.
- Every error path fails closed and says which check or lookup was the cause.

---

## Recommendations Summary

### Before PR (Must)
- [x] None outstanding.

### Short Term (Should)
- [ ] Consider adding scenarios for the FR1 parsing variants (F2).

### Long Term (Could)
- [ ] Consider detecting wrapper forms and comment text (F1, F4).

---

## Files Reviewed

| File | Issues | Notes |
|------|--------|-------|
| `hooks/register.ts` | 0 | Merge guard wired before `next()` |
| `src/host-events.mjs` | 3 (info) | F1, F3, F4 |
| `src/host-events.d.mts` | 0 | Declarations match the runtime |
| `hooks/register.test.ts` | 1 (info) | F2 |
| `README.md`, `CHANGELOG.md` | 0 | Merge guard documented; bullet cites (#657) |
| `VERSION`, `package.json`, `.claude-plugin/plugin.json` | 0 | Version step 4.29.0, kept in sync |

---

## Recommendation

**Ready for PR**

Every acceptance criterion and functional requirement is implemented and tested through the real entry point. Both applicable pre-merge gates, the full contract suite and the full live smoke lifecycle, passed fresh at `20bd507841f533c74bc1d5841c019cb3b3a19343`.
