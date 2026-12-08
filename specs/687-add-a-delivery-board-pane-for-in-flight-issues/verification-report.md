# Verification Report: Add a delivery board pane for in-flight issues

**Date**: 2026-12-07
**Issue**: #687
**Reviewer**: Claude Code (nmg-sdlc verify worker)
**Scope**: Implementation verification against spec

**Verification head**: 967e075339248420a977c158a5f23fe8d6083cf9

---

## Executive Summary

The review passed at c52300b61eea3b12ef35e1c3d04b7361ced3b7db with only `info` findings. The pre-merge gate ran once at 967e075339248420a977c158a5f23fe8d6083cf9: the queue head, with `main` merged in and version 4.49.0 prepared. All 9 applicable required validations passed. Coverage is complete (20 declared, 20 recorded), the ceiling is null, and the selection was not rejected. Seven results were carried from c52300b, because nothing they depend on changed after that head. Two ran fresh: `repository.version` and the live `repository.nmg-sdlc-smoke`.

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
**Total Issues**: 4 (all `info`, none blocking)

---

## Deterministic Steering Artifact and Ceiling

- **Artifact**: `.nmg-sdlc/verification/687.json`, head 967e075339248420a977c158a5f23fe8d6083cf9, clean tree.
- **Tier**: pre-merge.
- **Ceiling**: none.
- **Coverage**: `{ declared: 20, recorded: 20, complete: true }`, with nothing missing, duplicated or unknown.
- **Gate run**: durationMs 703653.
- **Selection**: `gate:selection` prompt (claude:opus, medium), reused from the stored selection.
  - **Tests**: `scripts/__tests__/sdlc-board.test.mjs`, `execute-host.test.mjs`, `dual-surface-contract.test.mjs` and `plugin-commands.test.mjs`.
  - **Surfaces**: draft-issue, write-spec, onboard-project, upgrade-project, steering, run-retro, execute, plugin-host and project-steering. All of them are required, because `hooks/register.ts` and `hooks/register.test.ts` changed.
  - **Rejection**: none.

---

## Issue Scope

- Active issue: #687
- Spec: `specs/687-add-a-delivery-board-pane-for-in-flight-issues`
- Manifest: implicit single issue
- Resolver status: `implicit_single_issue`
- Delivery: AC [AC1, AC2, AC3]; FR [FR1–FR6]; tasks [T001–T005]; scenarios [SCN001–SCN009]
- Regression: none

<!-- nmg-sdlc-issue-scope: {"issueNumber":687,"specPath":"specs/687-add-a-delivery-board-pane-for-in-flight-issues","status":"implicit_single_issue","delivery":{"acceptanceCriteria":["AC1","AC2","AC3"],"functionalRequirements":["FR1","FR2","FR3","FR4","FR5","FR6"],"tasks":["T001","T002","T003","T004","T005"],"scenarios":["SCN001","SCN002","SCN003","SCN004","SCN005","SCN006","SCN007","SCN008","SCN009"]},"regression":{"acceptanceCriteria":[],"functionalRequirements":[],"scenarios":[]}} -->

## Delivery Validation

- Local verification: Pass
- PR evidence: Not required

---

## Acceptance Criteria Verification

The evidence below comes from the passed review record `.nmg-sdlc/verification/687-review.md`, at head c52300b. In that review, no criterion's tests mock the path under test.

| AC | Description | Status | Exercised | Evidence |
|----|-------------|--------|-----------|----------|
| AC1 | `/sdlc-board` opens the `sdlc-board` pane with in-flight rows, redrawn every 3 s | Pass | real entry point | `hooks/register.ts` openBoard/readBoardRows/ui.render (L1317-1395, L1421-1434); @SCN001, @SCN002, @SCN006 |
| AC2 | A surface that cannot place the pane gets the same rows as text | Pass | real entry point | `isPlaced:false` branch closes the pane and returns `{ text }`; @SCN003 |
| AC3 | An empty board reads "No in-flight delivery." | Pass | real entry point | `src/execute-host.mjs` boardLines (L334-352); @SCN004 |

| FR | Status | Evidence |
|----|--------|----------|
| FR1 | Pass | deliverySnapshot adds `updatedAt` and `controllerAlive`; deliveryStatusText is unchanged |
| FR2 | Pass | `steering/snippets/project-product.md` L109; @SCN007 |
| FR3 | Pass | README commands table row for `/sdlc-board`; @SCN007 |
| FR4 | Pass | boardLines row format, including the heavy-slot and leftover-worktree rows; @SCN001, @SCN006 |
| FR5 | Pass | close cancels the refresh timer, and a rerun starts no second timer; @SCN005, @SCN002 |
| FR6 | Pass | The board prompt returns before modelOverride and sdlcTurn are touched; @SCN008, @SCN009 |

Design paths DP1–DP6 and consumers C1–C8 all passed in the review record.

---

## Task Completion

| Task | Status | Notes |
|------|--------|-------|
| T001–T005 | Complete | The acceptance lens found every task produced the files it lists |

---

## Architecture Assessment

| Area | Score (1-5) | Notes |
|------|-------------|-------|
| SOLID | 5 | Rows are formatted in `src/execute-host.mjs` (boardLines) and collected in `scripts/sdlc-board.mjs`. The hooks module only draws them and imports no Node built-ins. |
| Security | 5 | The board is read-only. The script runs as a child process with an argument array, and heavy-slot holders are matched by realpath and a whole-token `#N`. |
| Performance | 5 | Refresh ticks are skipped while a read is still running, and a sequence guard stops a stale read from overwriting newer rows. |
| Testability | 4 | Scenarios drive the real command through the hooks test kit, and @SCN006 runs the real script. A person-origin close and the leftover-worktree mapping are only covered indirectly (I1, I3). |
| Error Handling | 4 | A failed read keeps the last rows, and running outside git gives an empty board. A rejected `$.ui.open` is not caught (I4). |

---

## Test Coverage

| AC | Scenario | Implementation | Status |
|----|----------|----------------|--------|
| AC1 | `@SCN001`, `@SCN002`, `@SCN006` | `hooks/register.test.ts`, `scripts/__tests__/sdlc-board.test.mjs` | Implemented |
| AC2 | `@SCN003` | `hooks/register.test.ts` | Implemented |
| AC3 | `@SCN004` | `hooks/register.test.ts` | Implemented |
| FR2/FR3 | `@SCN007` | `scripts/__tests__/sdlc-board.test.mjs` | Implemented |
| FR5 | `@SCN005` | `hooks/register.test.ts` | Implemented |
| FR6 | `@SCN008`, `@SCN009` | `hooks/register.test.ts` | Implemented |

- **Kept test types**: `bdd`.
- **Test-layer findings**: no duplicates and no test types the project does not keep. `repository.test-layers` passed.
- **Test execution**: Pass. See the next section.

---

## Test Results (pre-merge gate)

"Carried" means the result passed at c52300b61eea3b12ef35e1c3d04b7361ced3b7db and was reused here because no path it depends on changed after that head. The gate did not run carried validations again, so their durations are the ones recorded at the earlier head and are not listed here.

| Validation | Tier | Selection | Status | Ran at | Duration |
|------------|------|-----------|--------|--------|----------|
| `repository.tests` | change | claude:opus, selected, 4 tests (fallback path `hooks/register.test.ts`) | Pass, carried | c52300b6 | carried |
| `repository.plugin-tests` (`claude plugin test .`) | change | — | Pass, carried | c52300b6 | carried |
| `repository.contract-tests` | change | — | Pass, carried | c52300b6 | carried |
| `repository.test-layers` | change | — | Pass, carried | c52300b6 | carried |
| `repository.plugin-surface` | change | — | Pass, carried | c52300b6 | carried |
| `repository.current-specs` | change | — | Pass, carried | c52300b6 | carried |
| `repository.version` | change | — | Pass, ran | 967e0753 | 104 ms |
| `repository.nmg-sdlc-smoke` | none | surfaces selected | Pass, ran | 967e0753 | 674645 ms (about 11.2 min) |
| `repository.skill-inventory*` (3) | change | — | Skipped: not applicable (no workflow, agent, reference or audit change) | — | — |
| `*.full` (9) | full | — | Skipped: full tier is not run before merge | — | — |

---

## Live Smoke Lifecycle Evidence (`repository.nmg-sdlc-smoke`)

Each interactive surface was driven live with `claude --plugin-dir <this checkout>` in a detached tmux session against a fresh clone of `Nunley-Media-Group/nmg-sdlc-smoke`. Each one has a record bound to head 967e0753 under `.nmg-sdlc/smoke/surfaces/`.

| Surface | Command | Result |
|---------|---------|--------|
| draft-issue | `/sdlc-draft-issue <provision.need>` | Created smoke issue #447, "Add greeting_train_case library helper" |
| write-spec | `/sdlc-write-spec #447` | Spec PR #448 merged; #447 labeled `spec-created`; "Finished" chosen |
| onboard-project | `/sdlc-onboard-project` | Detected an already-initialized project; delegated to upgrade; tree stayed clean |
| upgrade-project | `/sdlc-upgrade-project` | Applied `sdlc-models` and `test-layers` (kept bdd and unit); declined verification-scope and trusted-gate |
| steering | `/sdlc-steering` | Registered a `lint` builtin.command validation; apply and validate both succeeded |
| run-retro | `/sdlc-run-retro` | Rewrote `steering/retrospective.md` and its state file from the one defect spec |
| execute | gate: `claude -p ... /sdlc-execute #447` | PR https://github.com/Nunley-Media-Group/nmg-sdlc-smoke/pull/449 MERGED at ea69e6db2e297642d2f83abb780685d3ca1bad4f; issue #447 CLOSED |

**Permission blocks.** Auto mode in the smoke sessions blocked two helper commands that the approved plans named. Each one was run once, exactly as the plan named it, with the `!` prefix in the same session inside its smoke clone, as `steering/snippets/project-smoke.md` §8 allows:

1. The draft-issue plan's `gh issue create --title "Add greeting_train_case library helper" --body-file <scratch body> --label enhancement --milestone v3`.
2. The upgrade plan's `node <plugin-root>/scripts/sdlc-upgrade.mjs apply --root . --approve "sdlc-models,test-layers:b7cf8d2a…" --kept bdd,unit`.

In both cases the workflow continued from the command's output and finished.

**An earlier attempt was abandoned.** It drafted no issue, and its tmux sessions were killed before the surfaces were exercised again from fresh clones.

---

## Steering Doc Verification Gates

| Gate | Status | Evidence |
|------|--------|----------|
| Contract tests (`repository.tests`) | Pass | 4 selected tests exited 0 (carried from c52300b6) |
| Live smoke project | Pass | #447 delivered, PR #449 MERGED, issue CLOSED |
| Hooks module tests | Pass | `claude plugin test .` exited 0 (carried) |
| Repository contract tests | Pass | exited 0 (carried) |
| Kept test layers | Pass | exited 0 (carried) |
| Claude Code plugin surface | Pass | exited 0 (carried) |
| Current specs | Pass | exited 0 (carried) |
| Version moved | Pass | `check-version-bump.mjs` exited 0 at 967e0753 (4.49.0) |
| Skill inventory | Not applicable | no workflow, agent, reference or audit file changed |

**Gate Summary**: 8/8 applicable gates passed, 0 failed, 0 incomplete

---

## Fixes Applied

None in this phase. The gate phase changes no source.

## Remaining Issues

All four are `info` findings from the review. None blocks the merge.

| Severity | Category | Location | Issue | Reason Not Fixed |
|----------|----------|----------|-------|------------------|
| Low (info) | Testing | `hooks/register.test.ts` | I1: @SCN005 closes the pane through a plugin-origin close; a person-origin close is covered by reading the code | The test kit cannot press the person close mark |
| Low (info) | Spec | `specs/638-…/tasks.md` L73 | I2: the #638 task text still describes a toast/log-only `$.ui` roster | A historical neighboring spec; the amended gherkin step and test are consistent |
| Low (info) | Testing | `scripts/__tests__/sdlc-board.test.mjs` | I3: the leftover-worktree mapping is exercised only through stubbed board JSON | Info only |
| Low (info) | Error Handling | `hooks/register.ts` | I4: a rejected `$.ui.open` is not caught | Unlikely with a plugin-namespaced pane id |

---

## Recommendation

**Ready for PR**

The review passed. Every applicable required validation passed at the exact queue head 967e075339248420a977c158a5f23fe8d6083cf9, and the live smoke delivery proved the plugin end to end.
