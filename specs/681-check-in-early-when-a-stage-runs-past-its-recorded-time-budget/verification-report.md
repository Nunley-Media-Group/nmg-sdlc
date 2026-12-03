# Verification Report: Check in early when a stage runs past its recorded time budget

**Date**: 2026-12-03
**Issue**: #681
**Reviewer**: Claude (nmg-sdlc verify worker, gate phase)
**Scope**: Implementation verification against spec

**Verification head**: 36fa54d4c66a0fc2e2c7d277f15ac46633e190f3

---

## Executive Summary

The review of head `d07069c565a748a5eb36e57c190850d96d43b98d` passed with no finding above `info` (`.nmg-sdlc/verification/681-review.md`). After that review, the branch head moved to `36fa54d4c66a0fc2e2c7d277f15ac46633e190f3`, a merge of `origin/main` that brings only the amended #681 spec (`requirements.md`, `design.md`, `tasks.md`: AC9–AC12, FR6–FR9, T006–T009, merged to main as PR #716). `git diff --name-only d07069c 36fa54d` lists only those three spec files, so no code, test, workflow or steering file changed since the review.

At the queue head `36fa54d`, the registered pre-merge gate ran once and passed. All 14 declared validations were recorded: 7 applicable ones passed and 7 were skipped as not applicable or `full` tier. No result was carried, because the spec hash changed with the amendment, so every applicable validation ran fresh at this head. The 12 selected Jest test files hit every changed executable line (200/200). The live smoke gate exercised `/sdlc-onboard-project` and `/sdlc-upgrade-project` and delivered the newly provisioned smoke issue #428 through PR #430, which is MERGED, and the issue is CLOSED.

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
**Total Issues**: 11 (all `info`)

---

## Issue Scope

- Active issue: #681
- Spec: `specs/681-check-in-early-when-a-stage-runs-past-its-recorded-time-budget`
- Manifest: implicit single issue
- Resolver status: `implicit_single_issue`
- Delivery: AC [AC1–AC12]; FR [FR1–FR9]; tasks [T001–T009]; scenarios [SCN001–SCN008, plus spec 584 SCN014–SCN018, spec 591 SCN017, spec 643 SCN007 for AC9–AC12]
- Regression: AC []; FR []; scenarios []

<!-- nmg-sdlc-issue-scope: {"issueNumber":681,"specPath":"specs/681-check-in-early-when-a-stage-runs-past-its-recorded-time-budget","status":"implicit_single_issue","delivery":{"acceptanceCriteria":["AC1","AC2","AC3","AC4","AC5","AC6","AC7","AC8","AC9","AC10","AC11","AC12"],"functionalRequirements":["FR1","FR2","FR3","FR4","FR5","FR6","FR7","FR8","FR9"],"tasks":["T001","T002","T003","T004","T005","T006","T007","T008","T009"],"scenarios":["SCN001","SCN002","SCN003","SCN004","SCN005","SCN006","SCN007","SCN008"]},"regression":{"acceptanceCriteria":[],"functionalRequirements":[],"scenarios":[]}} -->

## Delivery Validation

- Local verification: Pass
- PR evidence: Not required. PR #714 head is `36fa54d`, and its checks "Validate nmg-sdlc contribution evidence" and `skill-inventory-audit` both pass at that head.

---

## Deterministic Steering Artifact and Ceiling

- Artifact: `.nmg-sdlc/verification/681.json` for head `36fa54d4c66a0fc2e2c7d277f15ac46633e190f3` (clean tree), spec hash `sha256:e11b61a3…`, steering hash `sha256:25d0fa13…`. The run started at 2026-12-03T17:58:03Z and took 1097 s.
- Coverage: declared 14, recorded 14, complete: true. There were no missing, duplicate or unknown results.
- Ceiling: none. No selection rejection.
- Selection: `selected` via `claude:opus` (medium). The selection was produced by `--mode select` at `36fa54d` and reused by the gate. It names 12 tests and the surfaces `ci`, `shared-references`, `project-steering`, `upgrade-project`, `execute`, `onboard-project` and `script-assets`. All seven required surfaces were selected. The changed fallback path `steering/manifest.json` was named to the selection call.

---

## Acceptance Criteria Verification

AC1–AC8 come from the passed review record `.nmg-sdlc/verification/681-review.json` (reviewed head `d07069c`; the code they cite is unchanged at `36fa54d`). AC9–AC12 are the amendment that arrived with `36fa54d`. The review at `d07069c` checked this same code against the spec 584, 591 and 643 amendments that the new criteria cite (review finding F2, rows C4–C10), and their scenarios ran at this gate. No criterion's tests mock the path under test (`mockedEntryPoints` is empty).

| AC | Description | Status | Evidence |
|----|-------------|--------|----------|
| AC1 | Durations recorded | Pass | `scripts/sdlc-shared-state.mjs:299-310`, `scripts/sdlc-execute.mjs:1679-1684`; @SCN001, @SCN002 |
| AC2 | Which runs are recorded | Pass | `scripts/sdlc-execute.mjs:1281`, `:1564`, `:1681-1682`; @SCN002 |
| AC3 | Budget computation | Pass | `scripts/sdlc-shared-state.mjs:313-319`; @SCN003 (all Examples rows) |
| AC4 | Over-budget check-in | Pass | `scripts/sdlc-execute.mjs:1065-1068`, `:1091-1092`, `:1515-1516`; @SCN004 |
| AC5 | Too little history | Pass | `stageBudget` returns null below 3 runs; @SCN005 |
| AC6 | At most one per stage run | Pass | `scripts/sdlc-execute.mjs:1071`, `:1091`; @SCN004, @SCN006 |
| AC7 | Unreadable or unwritable history | Pass | `scripts/sdlc-shared-state.mjs:277-297`, `scripts/sdlc-execute.mjs:943-946`, `:1680-1684`; @SCN007 (read side; write side by inspection, F7) |
| AC8 | Status shows the budget | Pass | `scripts/sdlc-status.mjs:607-616`, `:631`; @SCN008 |
| AC9 | Declared conventions are followed by the implement stage | Pass | `steering/snippets/project-structure.md:229-236` declares the conventions; `workflows/write-code/WORKFLOW.md:97-99` Structure Conventions step; the 900-line assertion is gone from `scripts/__tests__/repository-surfaces.test.mjs`; spec 584 @SCN016 (`write-code-contract.test.mjs`) and @SCN018 (`repository-surfaces.test.mjs:227`) passed at this gate |
| AC10 | CI's checks run at implement and at the gate | Pass | `steering/manifest.json` registers `repository.test-layers`, `repository.plugin-surface`, `repository.current-specs` and `repository.version` (`preparedBy: "verify"`), and all four passed at this gate; `.github/workflows/nmg-sdlc-verify.yml` is deleted; spec 584 @SCN014 (`repository-surfaces.test.mjs:202`), @SCN015 (`check-version-bump.test.mjs`) and spec 591 @SCN017 (`check-test-layers.test.mjs:100`) passed |
| AC11 | No whole-suite run, and the contract tests always run | Pass | `repository.contract-tests` is `when: always` and ran (5.9 s); `repository.tests` ran only the 12 selected files; `.github/workflows/` keeps only the contribution gate, skill-inventory audit and marketplace sync; spec 584 @SCN014 passed |
| AC12 | Every project gets the model, with an upgrade path | Pass | `scripts/trusted-gate.mjs`, `scripts/sdlc-upgrade.mjs` (detect and approval-gated apply), `references/trusted-gate.md`, `workflows/upgrade-project/WORKFLOW.md`, `workflows/onboard-project/WORKFLOW.md`; spec 584 @SCN017 (`trusted-gate.test.mjs`) passed; proven live by the smoke `/sdlc-upgrade-project` exercise, which detected the CI-only steps, asked per group, and applied only the approved groups (findings G1, G2) |

Functional requirements FR1–FR5, design paths DP1–DP9 and consumers C1–C10 all have the verdict `pass` in the review record. FR6–FR9 are covered by the evidence for AC9–AC12 above.

---

## Task Completion

| Task | Description | Status | Notes |
|------|-------------|--------|-------|
| T001 | Stage-duration history and budget | Complete | `scripts/sdlc-shared-state.mjs` |
| T002 | Record durations and emit `over_budget` | Complete | `scripts/sdlc-execute.mjs` |
| T003 | Budget in status JSON | Complete | `scripts/sdlc-status.mjs` |
| T004 | Implement the `feature.gherkin` scenarios | Complete | `scripts/__tests__/sdlc-shared-state.test.mjs`, `scripts/__tests__/sdlc-execute-supervision.test.mjs`, `scripts/__tests__/sdlc-status.test.mjs` |
| T005 | Documentation | Complete | `workflows/execute/WORKFLOW.md`, `README.md`, `CHANGELOG.md` |
| T006 | Structure conventions in steering | Complete | `workflows/write-code/WORKFLOW.md`, `references/trusted-gate.md`, `steering/snippets/project-structure.md`, `scripts/__tests__/repository-surfaces.test.mjs`, `scripts/__tests__/write-code-contract.test.mjs` |
| T007 | Register CI's checks as validations and remove the CI workflow | Complete | `steering/manifest.json`, `steering/snippets/project-tech.md`, `scripts/check-version-bump.mjs`, `scripts/__tests__/check-version-bump.test.mjs`, `scripts/__tests__/check-test-layers.test.mjs`, `.github/workflows/nmg-sdlc-verify.yml` (deleted) |
| T008 | Upgrade path for every project | Complete | `scripts/trusted-gate.mjs`, `scripts/__tests__/trusted-gate.test.mjs`, `scripts/sdlc-upgrade.mjs`, `workflows/upgrade-project/WORKFLOW.md`, `workflows/onboard-project/WORKFLOW.md` |
| T009 | Specs and documentation for the trusted gate | Complete | `specs/584-…/`, `specs/591-…/`, `specs/643-…/`, `README.md`, `CONTRIBUTING.md`, `CHANGELOG.md` |

### Changed-path accounting

Every path in `git diff --name-only main...36fa54d` (44 paths) is named here:

- Product code: `scripts/sdlc-execute.mjs`, `scripts/sdlc-shared-state.mjs`, `scripts/sdlc-status.mjs` (T001–T003), `scripts/check-version-bump.mjs` (T007), `scripts/trusted-gate.mjs`, `scripts/sdlc-upgrade.mjs` (T008).
- Tests: `scripts/__tests__/check-test-layers.test.mjs`, `scripts/__tests__/check-version-bump.test.mjs`, `scripts/__tests__/repository-surfaces.test.mjs`, `scripts/__tests__/sdlc-execute-dispatch.test.mjs`, `scripts/__tests__/sdlc-execute-supervision.test.mjs`, `scripts/__tests__/sdlc-execute-supervisor.test.mjs`, `scripts/__tests__/sdlc-execute.test.mjs`, `scripts/__tests__/sdlc-shared-state.test.mjs`, `scripts/__tests__/sdlc-status.test.mjs`, `scripts/__tests__/trusted-gate.test.mjs`, `scripts/__tests__/write-code-contract.test.mjs`. All 11 were among the 12 selected test files that passed at this gate. `sdlc-execute-dispatch.test.mjs` and `sdlc-execute.test.mjs` received the #470 and #574 describe blocks moved out of the supervision file to keep it under 900 lines. `sdlc-execute-supervisor.test.mjs` has a 4-line fixture adjustment.
- Test-layer data: `scripts/test-layers-allowlist.json` (two entries removed; `repository.test-layers` passed).
- CI: `.github/workflows/nmg-sdlc-verify.yml` (deleted, T007).
- Workflows and references: `workflows/execute/WORKFLOW.md` (T005), `workflows/write-code/WORKFLOW.md` (T006), `workflows/upgrade-project/WORKFLOW.md`, `workflows/onboard-project/WORKFLOW.md` (T008), `references/trusted-gate.md` (T006/T008).
- Steering: `steering/manifest.json`, `steering/snippets/project-tech.md` (T007), `steering/snippets/project-structure.md` (T006).
- Specs: `specs/470-fix-sdlc-execute-closing-worker-panes-while-their-background-work-runs/feature.gherkin` (`# File:` header for the moved describe blocks), the `feature.gherkin` and `requirements.md` of `specs/584-scope-the-pre-merge-gate-s-tests-and-smoke-to-the-change-with-a-claude-selection-checked-by-coverage-and-a-surface-map/`, `specs/591-record-bdd-as-the-only-kept-test-layer-and-convert-the-doc-contract-tests-into-bdd-scenarios/` and `specs/643-rerun-only-what-a-gate-has-not-proven-reuse-passed-results-scope-surfaces-on-fallback-paths-and-carry-smoke-records-forward/` (T009), and `specs/681-check-in-early-when-a-stage-runs-past-its-recorded-time-budget/` `design.md`, `requirements.md`, `tasks.md` and this `verification-report.md`.
- Docs and version: `README.md`, `CONTRIBUTING.md`, `CHANGELOG.md`, `VERSION`, `package.json`, `.claude-plugin/plugin.json` (the version step; `repository.version` passed).

At review time the contribution-evidence check had listed these paths as unmatched: `scripts/__tests__/check-version-bump.test.mjs`, `scripts/__tests__/trusted-gate.test.mjs`, `scripts/__tests__/write-code-contract.test.mjs`, `scripts/check-version-bump.mjs`, `scripts/trusted-gate.mjs`, and earlier `scripts/__tests__/sdlc-execute-dispatch.test.mjs`. The amended tasks T006–T008 and the list above name each of them. The check passes at `36fa54d`.

---

## Architecture Assessment

| Area | Score (1-5) | Notes |
|------|-------------|-------|
| SOLID | 5 | History I/O and the budget math live in `sdlc-shared-state.mjs`, and execute and status consume them. Trusted-gate detection and apply are their own module (`trusted-gate.mjs`), which the upgrade orchestrator imports. |
| Security | 5 | No new input surface. The history sits under the git common directory and is written atomically under the shared-state lock. The trusted-gate apply is approval-digest-gated and restores originals on a rejected manifest. |
| Performance | 5 | One small file is read per dispatch, with at most 20 entries per label. The gate runs selected tests plus a 5.9 s contract set, never the whole suite. |
| Testability | 4 | The clock and host are injected, and the scenarios use real temp git repositories and fixture repos. The AC7 write-failure clause and the AC2 1 s filter have no scenario (F7, F8). |
| Error Handling | 4 | History read and write failures are contained. Minor trusted-gate robustness gaps: quoted CI arguments never match (F5), a manifest without a `validations` array throws (F6), and the reference does not say `cwd` is required (G2). |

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
| AC9 | spec 584 `@SCN016`, `@SCN018`; spec 643 `@SCN007` | `scripts/__tests__/write-code-contract.test.mjs`, `scripts/__tests__/repository-surfaces.test.mjs` | Implemented |
| AC10 | spec 584 `@SCN014`, `@SCN015`; spec 591 `@SCN017` | `scripts/__tests__/repository-surfaces.test.mjs`, `scripts/__tests__/check-version-bump.test.mjs`, `scripts/__tests__/check-test-layers.test.mjs` | Implemented |
| AC11 | spec 584 `@SCN014`; spec 643 `@SCN007` | `scripts/__tests__/repository-surfaces.test.mjs` | Implemented |
| AC12 | spec 584 `@SCN017` | `scripts/__tests__/trusted-gate.test.mjs` | Implemented |

- Test-layer findings: none. Only the `bdd` layer is kept, and `repository.test-layers` passed.
- Test execution: Pass

### Test Results (gate at `36fa54d4c66a0fc2e2c7d277f15ac46633e190f3`)

No result was carried or reused: the spec hash changed with the amendment, so every applicable validation ran at this head.

| Validation | Tier | Selection | Status | Duration | Notes |
|------------|------|-----------|--------|----------|-------|
| `repository.tests` | change | claude:opus, selected, 12 tests, fallback path `steering/manifest.json` | Passed (ran) | 80.9 s | Heavy slot 1, waited 0 ms. Tests: `check-test-layers`, `check-version-bump`, `repository-surfaces`, `sdlc-execute-dispatch`, `sdlc-execute-supervision`, `sdlc-execute-supervisor`, `sdlc-execute`, `sdlc-shared-state`, `sdlc-status`, `trusted-gate`, `write-code-contract`, `test-layers-contract`. Coverage: 200/200 changed lines hit, 0 uncovered. |
| `repository.contract-tests` | change | always | Passed (ran) | 5.9 s | `*-contract.test.mjs` and `repository-surfaces.test.mjs` |
| `repository.test-layers` | change | always | Passed (ran) | 0.1 s | `node scripts/check-test-layers.mjs --root .` |
| `repository.plugin-surface` | change | always | Passed (ran) | 3.1 s | `verify-plugin-surface.mjs --claude-validate` |
| `repository.current-specs` | change | always | Passed (ran) | 0.8 s | `verify-current-specs.mjs` |
| `repository.version` | change | always (`preparedBy: verify`) | Passed (ran) | 0.3 s | `check-version-bump.mjs` |
| `repository.nmg-sdlc-smoke` | — | surfaces `onboard-project`, `upgrade-project`, `execute` selected | Passed (ran) | 779.9 s | See the smoke evidence below |
| `repository.plugin-tests` | change | — | Skipped (not applicable) | — | No `hooks/` or `src/` path changed |
| `repository.tests.full`, `repository.plugin-tests.full`, `repository.nmg-sdlc-smoke.full`, `repository.test-layers.full`, `repository.plugin-surface.full`, `repository.current-specs.full` | full | — | Skipped before merge | — | `/sdlc-verify-full` only |

### Real Smoke Lifecycle Evidence

- **Provisioning.** The recorded smoke issue #425 was CLOSED, so a fresh issue was provisioned in a detached tmux session (`claude --plugin-dir <this checkout>`) in a fresh `--single-branch` clone:
  - `/sdlc-draft-issue <provision.need>` drafted #428 "Add greeting_without_punctuation library helper" (enhancement, v3), and its plan was approved. **Permission block recorded:** the smoke session's auto mode blocked the plan-named `gh issue create --title "Add greeting_without_punctuation library helper" --body-file <session scratchpad>/body.md --label enhancement --milestone v3`. That exact command was run in the same session, inside the smoke clone, with the `!` prefix (`project-smoke.md` §8). The issue was created in `Nunley-Media-Group/nmg-sdlc-smoke`.
  - `/sdlc-write-spec #428`: the spec plan was approved. Spec PR #429 "docs: approve spec for #428" merged, #428 got `spec-created`, and **Finished** was chosen.
- **`onboard-project`.** `/sdlc-onboard-project` ran in a fresh clone and detected an already-initialized project. "Delegate to upgrade" was chosen, and the plan (no file writes) was approved and completed with a clean tree. Record `.nmg-sdlc/smoke/surfaces/onboard-project.json` is at `d07069c`. The gate carried it to `36fa54d` because only spec files changed between the two heads, as the smoke steering's rule for unchanged paths allows.
- **`upgrade-project`.** `/sdlc-upgrade-project` ran in a fresh clone. It detected the `sdlc-models`, `test-layers`, `verification-scope` and `trusted-gate` categories and asked per group. The answers were: keep `bdd` and `unit`; move the gate and delete CI; configure scope; create model defaults. The plan was approved. **Permission block recorded:** auto mode blocked the plan-named `node <checkout>/scripts/sdlc-upgrade.mjs apply --root . --approve "sdlc-models,test-layers:4671fbd2…,verification-scope:02f6f15b…,trusted-gate:59875b3c…" --kept bdd,unit --scope-proposal .nmg-sdlc/plans/verification-scope.json`, so it was run with `!` inside the smoke clone and exited 0. Nothing was committed or pushed in the smoke repository. Record `.nmg-sdlc/smoke/surfaces/upgrade-project.json` is at `36fa54d`.
- **`execute`.** The gate cloned the smoke repository and recorded the empty closing-PR baseline for #428. It ran `/sdlc-execute #428` headless (session `8436e035-f569-47f7-b03a-4e539ea75a1b`) and confirmed that PR #430 is MERGED at head `8798d530cc763eb3e98ed7a3be721ec53fa55f00` and that issue #428 is CLOSED.
- **Cleanup.** The tmux sessions were killed, the clones removed, and `.nmg-sdlc/smoke/provisioned.json` records issue 428.

---

## Steering Doc Verification Gates

| Gate | Status | Evidence |
|------|--------|----------|
| Contract tests (`repository.tests`) | Pass | 12 selected tests at `36fa54d`; coverage 200/200 |
| Repository contract tests | Pass | `repository.contract-tests` |
| Kept test layers | Pass | `repository.test-layers` |
| Claude Code plugin surface | Pass | `repository.plugin-surface` |
| Current specs | Pass | `repository.current-specs` |
| Version moved | Pass | `repository.version` |
| Live smoke project | Pass | onboard and upgrade surfaces exercised; #428 delivered via PR #430 |
| Hooks module tests | Not applicable | No `hooks/` or `src/` change |
| Skill inventory | Pass (CI) | `skill-inventory-audit` check passes on PR #714 at `36fa54d` |

**Gate Summary**: 7/7 applicable registered validations passed, 0 failed, 0 incomplete

---

## Fixes Applied

None. Fixes are not made in the gate phase.

## Remaining Issues

| Severity | Category | Location | Issue | Reason Not Fixed |
|----------|----------|----------|-------|------------------|
| info | Scope | `specs/584-…/requirements.md` | F2: the owner-directed trusted-gate work ships under #681. It is now in the #681 spec as AC9–AC12 (amendment PR #716). | Resolved by the amendment |
| info | Test quality | `steering/manifest.json` | F3: no stage and no CI job runs the whole Jest suite before merge (owner decision, AC11) | By design |
| info | Failure paths | `scripts/trusted-gate.mjs:131` | F5: CI steps with quoted arguments never match a registered validation, so they are re-proposed | Fails safe |
| info | Failure paths | `scripts/trusted-gate.mjs:239` | F6: a manifest without a `validations` array throws a TypeError instead of a `trusted_gate_*` reasonCode; nothing has been written at that point | Fails safe |
| info | Testability | `scripts/__tests__/sdlc-execute-supervision.test.mjs` | F7: the AC7 write-failure clause is proven only by the try/catch at `sdlc-execute.mjs:1680-1684` | Info only |
| info | Testability | `scripts/__tests__/sdlc-execute-supervision.test.mjs` | F8: the AC2 1 s filter has no scenario case | Info only |
| info | Failure paths | `scripts/check-version-bump.mjs` | F9: it compares against the local `origin` ref without fetching | Ref is current at the queue head |
| info | nmg-sdlc (smoke) | `scripts/trusted-gate.mjs`, `references/trusted-gate.md` | G1: in the smoke `/sdlc-upgrade-project` run, the trusted-gate proposal deleted `.github/workflows/python-ci.yml` although the smoke project's approved spec #35 (AC5/FR5, SCN005) tests that the workflow exists. The workflow surfaced the conflict and asked; the file was restored. Detection does not check specs or tests that reference a CI workflow before it proposes deleting it. | Info; candidate follow-up issue |
| info | nmg-sdlc (smoke) | `references/trusted-gate.md` | G2: the session wrote the trusted-gate proposal without `cwd` on its `builtin.command` validations, and the first apply was rejected because the steering runtime requires `program`, `args`, `cwd` and `env`. The reference does not say `cwd` is mandatory. | Info; candidate doc follow-up |
| info | Smoke | `.nmg-sdlc/smoke/` | G3: both smoke permission blocks (`gh issue create` and `sdlc-upgrade.mjs apply`) were plan-named and run with `!` inside the smoke clone | Recorded per `project-smoke.md` §8 |
| info | Process | `.nmg-sdlc/verification/681-review.json` | G4: the review record is bound to `d07069c`; `36fa54d` differs only in three #681 spec files | Spec-only change since review |

## Recommendation

Ready for PR.
