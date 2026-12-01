# Verification Report: Notify the person when /sdlc-execute finishes or stops

**Date**: 2026-12-01
**Issue**: #678
**Reviewer**: Claude (nmg-sdlc verify worker, gate phase)
**Scope**: Implementation verification against spec

**Verification head**: b8e4fb13e3974081e56d2f3c868ca21e945e8d66

---

## Executive Summary

The review of this change passed at `557bc1e` with no finding above `info` (five info notes, listed below). At the merge-queue head `b8e4fb1` (default branch integrated, version prepared) the pre-merge gate ran once: the contract suite and the hooks-module tests were carried from `557bc1e` because only the version files changed since, and the live smoke gate ran in full and passed, delivering smoke issue #405.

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
**Total Issues**: 5 (all `info`; none blocking, major or minor)

---

## Issue Scope

- Active issue: #678
- Spec: `specs/678-notify-the-person-when-sdlc-execute-finishes-or-stops`
- Manifest: implicit single issue
- Resolver status: `implicit_single_issue`
- Delivery: AC [AC1, AC2, AC3, AC4, AC5]; FR [FR1, FR2, FR3, FR4]; tasks [T001, T002, T003, T004]; scenarios [SCN001, SCN002, SCN003, SCN004, SCN005]
- Regression: AC []; FR []; scenarios []

<!-- nmg-sdlc-issue-scope: {"issueNumber":678,"specPath":"specs/678-notify-the-person-when-sdlc-execute-finishes-or-stops","status":"implicit_single_issue","delivery":{"acceptanceCriteria":["AC1","AC2","AC3","AC4","AC5"],"functionalRequirements":["FR1","FR2","FR3","FR4"],"tasks":["T001","T002","T003","T004"],"scenarios":["SCN001","SCN002","SCN003","SCN004","SCN005"]},"regression":{"acceptanceCriteria":[],"functionalRequirements":[],"scenarios":[]}} -->

## Delivery Validation

- Local verification: Pass
- PR evidence: Not required

---

## Deterministic Steering Artifact and Ceiling

- Artifact: `.nmg-sdlc/verification/678.json`, head `b8e4fb13e3974081e56d2f3c868ca21e945e8d66`, tier `pre-merge`, started 2026-12-01T22:26:28Z, duration 695986 ms.
- Coverage: declared 6, recorded 6, complete `true`; no missing, duplicate or unknown results.
- Ceiling: none.
- Selection: `mode: all`, reason `fallback_path` (`hooks/register.test.ts` matches `hooks/**`; `hooks/register.ts`, `src/execute-host.d.mts` and `steering/manifest.json` are also fallback paths). Every test runs; required surfaces: draft-issue, write-spec, onboard-project, upgrade-project, steering, run-retro, execute, plugin-host, project-steering. No rejection.

---

## Acceptance Criteria Verification

Evidence comes from the review record `.nmg-sdlc/verification/678-review.json` (reviewed head `557bc1e`). Every criterion is exercised through the real hooks-module entry point (`supervise` plus the bridge tick with stubbed host events). No criterion's tests mock the path under test.

| AC | Description | Status | Evidence |
|----|-------------|--------|----------|
| AC1 | Merge notification: one `$.ui.notify`, title `nmg-sdlc`, text naming each merged issue | Pass | `hooks/register.ts:567-570`, `:598-615`; `src/execute-host.mjs:216-229`; `@SCN001` in `hooks/register.test.ts:744-755` |
| AC2 | Stop notification: `/sdlc-execute stopped: <detail>` without a repeated prefix | Pass | `src/execute-host.mjs:226-228`; `@SCN002` in `hooks/register.test.ts:758-766` |
| AC3 | No surface: no notice, no toast, output and exit unchanged | Pass | `hooks/register.ts:604`; `@SCN003` in `hooks/register.test.ts:769-777` |
| AC4 | Once per session result, key = session id, `untilBack: true` | Pass | `hooks/register.ts:191`, `:602-603`; `@SCN004` in `hooks/register.test.ts:780-796` |
| AC5 | Toast fallback when notify is refused or rejects | Pass | `hooks/register.ts:608-614`; `@SCN005` in `hooks/register.test.ts:799-815` |

| FR | Status | Evidence |
|----|--------|----------|
| FR1 | Pass | `hooks/register.ts:602-609`; `@SCN001`, `@SCN004` |
| FR2 | Pass | `hooks/register.ts:608-614`; `@SCN005` |
| FR3 | Pass | `hooks/register.ts:587-595`; record path exercised by every scenario, `result.json` fallback verified by reading (info F1) |
| FR4 | Pass | `hooks/register.ts:604`; `@SCN003` |

---

## Task Completion

| Task | Description | Status | Notes |
|------|-------------|--------|-------|
| T001 | Outcome notice text | Complete | `executeOutcomeNotice` in `src/execute-host.mjs`, declared in `src/execute-host.d.mts` |
| T002 | Notify from the bridge | Complete | `notifyOutcome` in `hooks/register.ts` |
| T003 | Implement the `feature.gherkin` scenarios | Complete | `@SCN001`-`@SCN005` in `hooks/register.test.ts` |
| T004 | Documentation | Complete | README "Run notification", CHANGELOG `[Unreleased]` entry |

---

## Architecture Assessment

| Area | Score (1-5) | Notes |
|------|-------------|-------|
| SOLID Principles | 5 | Text composition is a pure helper in `src/execute-host.mjs`; the hooks module only reads the result and delivers the notice. No Node imports added to the hooks module. |
| Security | 5 | Read-only access to the session's own result record; no shell, no new inputs from untrusted sources. |
| Performance | 5 | One extra small JSON read per bridge tick at the end of a run. |
| Testability | 4 | Scenarios drive the real bridge; the `result.json` fallback and the plain "finished" text are verified by reading only (F1). |
| Error Handling | 4 | Unreadable results, refused or rejected notify, empty roster and errors in the tick are handled; fallback stop detail does not skip "stop not confirmed" lines (F2); dedupe is process-scoped (F3). |

Lens results (review at `557bc1e`): acceptance complete, failure-paths complete, test-quality complete.

---

## Test Coverage

| AC | Scenario | Implementation | Status |
|----|----------|----------------|--------|
| AC1 | `@SCN001` | `hooks/register.test.ts` | Implemented |
| AC2 | `@SCN002` | `hooks/register.test.ts` | Implemented |
| AC3 | `@SCN003` | `hooks/register.test.ts` | Implemented |
| AC4 | `@SCN004` | `hooks/register.test.ts` | Implemented |
| AC5 | `@SCN005` | `hooks/register.test.ts` | Implemented |

- Kept test layers: `bdd` only. Test-layer findings: none. The `scripts/__tests__/dual-surface-contract.test.mjs` change updates an existing contract test for the new `$.ui.notify` use; it does not restate an acceptance criterion.
- Test execution: Pass (see below).

### Test Results (pre-merge gate at `b8e4fb1`)

| Validation | Tier | Selection | Result | Duration | Provenance |
|------------|------|-----------|--------|----------|------------|
| `repository.tests` (`cd scripts && npm test`) | change | `claude:opus`, `fallback_path` (`hooks/register.test.ts`), full suite | Passed | 152722 ms (at `557bc1e`) | Carried from `557bc1e384e01c3d0d82271415e2152eb790cf40` (generated 2026-12-01T22:05:05Z); only version files changed since |
| `repository.plugin-tests` (`claude plugin test .`) | change | not opted in; ran on its `changed_paths` condition | Passed (117 pass, 0 fail) | 3680 ms (at `557bc1e`) | Carried from `557bc1e384e01c3d0d82271415e2152eb790cf40` (generated 2026-12-01T22:05:05Z) |
| `repository.nmg-sdlc-smoke` | — | surfaces draft-issue, write-spec, onboard-project, upgrade-project, steering, run-retro, execute | Passed | 695307 ms | Ran at this head |
| `repository.tests.full` | full | — | Skipped before merge | — | `/sdlc-verify-full` runs it |
| `repository.plugin-tests.full` | full | — | Skipped before merge | — | `/sdlc-verify-full` runs it |
| `repository.nmg-sdlc-smoke.full` | full | — | Skipped before merge | — | `/sdlc-verify-full` runs it |

---

## Real Smoke Lifecycle Evidence

`repository.nmg-sdlc-smoke` (repository `Nunley-Media-Group/nmg-sdlc-smoke`) summary: "nmg-sdlc-smoke exercised draft-issue, write-spec, onboard-project, upgrade-project, steering, run-retro, execute; nmg-sdlc-smoke delivered #405".

Surface records were stale at `238552f` (`steering/manifest.json` changed since), so every selected interactive surface was driven live at `b8e4fb1` in an interactive `claude --plugin-dir <checkout>` session in detached tmux against a fresh clone; each record (`.nmg-sdlc/smoke/surfaces/<surface>.json`) is head-bound to `b8e4fb1` with a whole-session transcript that contains the sent command.

| Surface | Command | Outcome |
|---------|---------|---------|
| draft-issue | `/sdlc-draft-issue <provision.need>` | Created smoke issue #405 "Add greeting_punycode library helper" (enhancement, v3) |
| write-spec | `/sdlc-write-spec #405` | Spec published; #405 labelled `spec-created`, PR #406 `docs: approve spec for #405` merged; chose "Finished" |
| onboard-project | `/sdlc-onboard-project` | Detected already-initialized; chose delegate to upgrade; no writes |
| upgrade-project | `/sdlc-upgrade-project` | Applied sdlc-models, test-layers (kept bdd, unit) and verification-scope in the clone; label backfill had nothing to add |
| steering | `/sdlc-steering` | Registered three `builtin.command` validations in the clone's manifest; `apply` and `validate` passed |
| run-retro | `/sdlc-run-retro` | Wrote `steering/retrospective.md` and `retrospective-state.json` in the clone |
| execute | gate-run `/sdlc-execute #405` (headless) | PR #407 merged at head `315df8c34ee7650e87f9cf652a2d768eddd6d95c` (2026-12-01T22:37:03Z); issue #405 CLOSED |

Provisioning record: `.nmg-sdlc/smoke/provisioned.json` names issue #405.

Recorded exceptions:

- **Permission block (upgrade-project)**: auto mode blocked the approved plan's apply command. Per `steering/snippets/project-smoke.md`, the exact plan-named command was run in the same session with the `!` prefix inside the smoke clone: `node "<checkout>/scripts/sdlc-upgrade.mjs" apply --root . --approve "sdlc-models,test-layers:359b8a46…b5db97,verification-scope:bd046d4a…25256d" --kept "bdd,unit" --scope-proposal .nmg-sdlc/plans/verification-scope.json`. It succeeded and the workflow continued with its own post-apply checks.
- **write-spec**: the smoke session reported that it ran `git pull --ff-only` on the fresh clone's `main` while in plan mode. It changed nothing (a fresh clone was already current) and the workflow then published normally. Noted as an observation of model behaviour, not an nmg-sdlc defect.

---

## Steering Doc Verification Gates

| Gate | Status | Evidence |
|------|--------|----------|
| Contract tests (`repository.tests`) | Pass | Carried from `557bc1e`; full suite, exit 0 |
| Hooks module tests (`repository.plugin-tests`) | Pass | Carried from `557bc1e`; `claude plugin test .` exit 0 |
| Live smoke project (`repository.nmg-sdlc-smoke`) | Pass | Delivered smoke #405 via PR #407; all six interactive surfaces exercised live |

**Gate Summary**: 3/3 passed, 0 failed, 0 incomplete. The three `full`-tier validations are recorded as skipped before merge.

Not run in this gate phase: no command was re-run that the runner carried. The implement stage's own pre-handoff checks (`verify-plugin-surface.mjs`, `check-test-layers.mjs`) are not registered validations and are not re-run here.

---

## Fixes Applied

None. The gate phase edits no source.

## Remaining Issues

| Severity | Category | Location | Issue | Reason Not Fixed |
|----------|----------|----------|-------|------------------|
| info | Testability | `hooks/register.test.ts`, `feature.gherkin` | F1: no scenario exercises the FR3 `result.json` fallback or the plain "/sdlc-execute finished" text | Verified by reading; not an acceptance criterion |
| info | Error handling | `hooks/register.ts` | F2: fallback stop detail takes the first non-empty line without skipping "stage worker X: stop not confirmed" lines | Reached only when the result record is missing; matches design.md |
| info | Error handling | `hooks/register.ts` | F3: `notifiedSessions` is process-scoped; a reloaded hooks module could notify again | Shared key with `untilBack` makes the second replace the first |
| info | Acceptance | `steering/manifest.json`, `tasks.md` | F4: `repository.plugin-tests` registration (person-directed) has no spec task | Spec files are read-only in this scope; change is consistent and passed |
| info | Docs | `README.md` | F5: README names the no-merge text as `/sdlc-execute finished`; code appends `: <first line>` when present | Not an acceptance criterion |

## Recommendation

Ready for PR.
