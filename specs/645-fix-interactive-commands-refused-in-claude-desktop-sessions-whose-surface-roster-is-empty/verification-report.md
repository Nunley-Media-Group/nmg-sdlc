# Verification Report: Fix interactive commands refused in Claude Desktop sessions whose surface roster is empty

**Date**: 2026-11-29
**Issue**: #645
**Reviewer**: Claude (nmg-sdlc verify worker, gate phase)
**Scope**: Implementation verification against spec
**Verification head**: 5d65625d5d784b1b03b6ad71e118bf742daae9a5

---

## Executive Summary

The review checklist passed at `76641dc` with no finding above `info`. The pre-merge gate ran once at the merge-queue head `5d65625d5d784b1b03b6ad71e118bf742daae9a5`. The default branch was integrated and version 4.26.1 was already prepared. Every applicable required validation passed. Coverage is complete (4 declared, 4 recorded), and the gate set no ceiling and no selection rejection.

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
**Total Issues**: 3 (all `info`; none blocking)

---

## Issue Scope

- Active issue: #645
- Spec: `specs/645-fix-interactive-commands-refused-in-claude-desktop-sessions-whose-surface-roster-is-empty`
- Manifest: `implicit single issue`
- Resolver status: `implicit_single_issue`
- Delivery: AC [AC1, AC2, AC3, AC4, AC5]; FR [FR1, FR2, FR3, FR4]; tasks [T001, T002, T003]; scenarios [SCN001, SCN002, SCN003, SCN004, SCN005]
- Regression: AC []; FR []; scenarios []

<!-- nmg-sdlc-issue-scope: {"issueNumber":645,"specPath":"specs/645-fix-interactive-commands-refused-in-claude-desktop-sessions-whose-surface-roster-is-empty","status":"implicit_single_issue","delivery":{"acceptanceCriteria":["AC1","AC2","AC3","AC4","AC5"],"functionalRequirements":["FR1","FR2","FR3","FR4"],"tasks":["T001","T002","T003"],"scenarios":["SCN001","SCN002","SCN003","SCN004","SCN005"]},"regression":{"acceptanceCriteria":[],"functionalRequirements":[],"scenarios":[]}} -->

## Delivery Validation

- Local verification: Pass
- PR evidence: Not required

---

## Deterministic Steering Artifact and Ceiling

- Artifact: `.nmg-sdlc/verification/645.json`, gate tier `pre-merge`, identity head `5d65625d5d784b1b03b6ad71e118bf742daae9a5`, tree clean.
- Coverage: `declared: 4`, `recorded: 4`, `complete: true`; no missing, duplicate or unknown results.
- Ceiling: none.
- Selection: `mode: all`, `reason: fallback_path` (`hooks/register.test.ts`), model `haiku` at `xhigh`, no rejection. Required surfaces: draft-issue, write-spec, onboard-project, upgrade-project, steering, run-retro, execute, plugin-host, shared-references.
- Changed paths: `.claude-plugin/plugin.json`, `CHANGELOG.md`, `README.md`, `VERSION`, `hooks/register.test.ts`, `hooks/register.ts`, `package.json`, `references/claude-code-tooling.md`, `references/interactive-gates.md`, `scripts/__tests__/plugin-commands.test.mjs`.

---

## Acceptance Criteria Verification

These verdicts come from the review record `.nmg-sdlc/verification/645-review.json`, which passed in full mode.

| AC | Description | Status | Exercised | Evidence |
|----|-------------|--------|-----------|----------|
| AC1 | Interactive commands run in an SDK-hosted session that can ask questions | Pass | real entry point | `hooks/register.ts` `hasUi` (empty roster, AskUserQuestion listed) and the `submitInPlanMode` EnterPlanMode fallback; `@SCN001` in `hooks/register.test.ts`; live `claude -p --plugin-dir` stream-json probe entered plan mode with no "in the TUI" text. A negative probe of the new tests against the unfixed module had 4 failures. |
| AC2 | Headless runs keep refusing | Pass | real entry point | When the roster is empty and `hasUi` is false the command refuses (a `tool.list` rejection also gives false); `@SCN002` loops all six commands; a live `claude -p` probe printed `Run /sdlc-draft-issue in the TUI.` and exited 2 |
| AC3 | Sessions where /plan runs are unchanged | Pass | mocked | EnterPlanMode is reached only in the `/plan` catch; `@SCN003` (command and write-spec Continue) |
| AC4 | The write-spec Continue follows the same rule | Pass | mocked | `submitContinuation` uses `hasUi`; `@SCN004` two tests |
| AC5 | A failed plan-mode entry is reported | Pass | mocked | An EnterPlanMode rejection or `{deny}` returns false and shows the existing could-not-enter-plan-mode toast; `@SCN005` both examples |

Criteria whose tests mock the path under test: **AC3, AC4, AC5**. They are covered by the real hooks module under the claude-code testing kit, with the host session mocked. All six interactive surfaces were also driven live in the CLI by the smoke gate (see below).

| FR | Status | Evidence |
|----|--------|----------|
| FR1 | Pass | `hasUi` defined once and used by `runInteractive` and `submitContinuation` |
| FR2 | Pass | `/plan`, then the `EnterPlanMode` tool call; deny and reject log and return false |
| FR3 | Pass | `headless` semantics for `/sdlc-execute` unchanged |
| FR4 | Pass | README, `references/claude-code-tooling.md`, `references/interactive-gates.md`, CHANGELOG `[Unreleased]` bullet ending `(#645)` |

---

## Task Completion

| Task | Description | Status | Notes |
|------|-------------|--------|-------|
| T001 | Correct the Root Cause | Complete | `hooks/register.ts` |
| T002 | Implement the Regression Scenarios | Complete | `hooks/register.test.ts` `@SCN001`–`@SCN005`; `scripts/__tests__/plugin-commands.test.mjs` updated |
| T003 | Correct the Documentation | Complete | README, two shared references, CHANGELOG |

---

## Architecture Assessment

| Area | Score (1-5) | Notes |
|------|-------------|-------|
| SOLID | 5 | One `hasUi` predicate shared by both callers; `submitInPlanMode` owns entering plan mode |
| Security | 5 | No new inputs or shell use; the hooks module still imports no Node built-ins |
| Performance | 5 | One extra `tool.list` call, made only when the roster is empty (info F1: the roster is read twice) |
| Testability | 4 | Real module under the testing kit; no test asserts that a non-empty roster skips `tool.list` (info F2) |
| Error Handling | 5 | `tool.list` rejection, `/plan` rejection, and EnterPlanMode reject or deny all fail closed |

---

## Test Coverage

| AC | Scenario | Implementation | Status |
|----|----------|----------------|--------|
| AC1 | `@SCN001` | `hooks/register.test.ts` | Implemented |
| AC2 | `@SCN002` | `hooks/register.test.ts` | Implemented |
| AC3 | `@SCN003` | `hooks/register.test.ts` | Implemented |
| AC4 | `@SCN004` | `hooks/register.test.ts` | Implemented |
| AC5 | `@SCN005` | `hooks/register.test.ts` | Implemented |

- Kept test types: `bdd`.
- Test-layer findings: no duplicates, no non-kept types. `scripts/__tests__/plugin-commands.test.mjs` is an existing contract test whose source-text assertion was updated to the new gate line.
- Test execution: Pass.

---

## Test Results

| Validation | Tier | Selection | Status | Evidence |
|------------|------|-----------|--------|----------|
| `repository.tests` | change | `{ provider: claude:haiku, reason: fallback_path, fallbackPath: hooks/register.test.ts, selectedCount: null }` | Passed | `npm test --` in `scripts/` exited 0 (heavy slot 1, waited 0 ms): 94 suites passed, 1 skipped; 2172 tests passed, 2 skipped |
| `repository.nmg-sdlc-smoke` | null | null | Passed | All seven smoke surfaces exercised; #390 delivered (below) |
| `repository.tests.full` | full | null | Skipped before merge | Full tier runs only under `/sdlc-verify-full` |
| `repository.nmg-sdlc-smoke.full` | full | null | Skipped before merge | Full tier runs only under `/sdlc-verify-full` |

### Real Smoke Lifecycle Evidence (`repository.nmg-sdlc-smoke`)

Every record and transcript is at head `5d65625d5d784b1b03b6ad71e118bf742daae9a5`, under `.nmg-sdlc/smoke/surfaces/`. Each surface ran in an interactive `claude --plugin-dir <worktree>` session inside a detached tmux session, against a fresh clone of `Nunley-Media-Group/nmg-sdlc-smoke`:

- **draft-issue**: `/sdlc-draft-issue <provision need>` entered native plan mode and created issue #390 (enhancement, milestone v3).
- **write-spec**: `/sdlc-write-spec #390` published the spec and merged spec PR #391 ("docs: approve spec for #390"). The run ended by choosing Finished when it offered more issues.
- **onboard-project**: found the clone already onboarded and handed off to upgrade (Delegate to upgrade). It wrote no files.
- **upgrade-project**: the detector found 7 items, and the approved apply (`sdlc-models`, `test-layers`, `verification-scope`) completed inside the clone. Auto mode blocked one combined detect-then-apply command, and the session split it into separate steps itself, so no `!` workaround was needed. The session also wrote its own `pgrep -f` wait loop, which never ended because the pattern matched its own command line. The operator pressed Esc and pointed it at `detect.json`. That loop is the session's own invention, not plugin behaviour.
- **steering**: one approved snippet edit; `sdlc-steering.mjs apply` and `validate` succeeded.
- **run-retro**: wrote only `steering/retrospective.md` and `steering/retrospective-state.json`.
- **execute**: the gate cloned the smoke repository, recorded the closing-PR baseline for #390, and ran `/sdlc-execute #390` in a headless session (id 063a9e0e-4fb5-4980-87b1-d5c9bd182666). Proof: issue #390 is `CLOSED`, and PR #392 is `MERGED` at `d09aba1226be6866f25dc2047a40bca9d59f1e2a`, matching the invocation's pre-merge delivery proof.

---

## Steering Doc Verification Gates

| Gate | Status | Evidence |
|------|--------|----------|
| Contract tests (`repository.tests`) | Pass | Full suite (fallback path), exit 0 |
| Live smoke project (`repository.nmg-sdlc-smoke`) | Pass | Seven surfaces exercised; #390 closed by PR #392 merged at its exact head |

**Gate Summary**: 2/2 applicable gates passed, 0 failed, 0 incomplete (2 full-tier validations skipped before merge)

---

## Fixes Applied

None. Under `/sdlc-execute` the gate phase does not edit source.

## Remaining Issues

The review recorded these `info` notes. None of them blocks the merge.

| Severity | Category | Location | Issue | Reason Not Fixed |
|----------|----------|----------|-------|------------------|
| Low | Performance | `hooks/register.ts` | F1: `runInteractive` reads `$.session.surfaces()`, and `hasUi` reads it again on an empty roster. The nearby comment still names Claude Desktop as an attached surface. | `info` only; harmless extra host call |
| Low | Testing | `hooks/register.test.ts` | F2: no test asserts that a non-empty roster makes no `tool.list` call | `info` only; the path is evident from the code and no scenario names it |
| Low | Documentation | `steering/snippets/project-product.md` | F3: still says interactive commands enter plan mode on any attached surface | Outside FR4 scope |

---

## Recommendation

**Ready for PR**

All five acceptance criteria and four functional requirements are met. The gate at the queue head is green, with complete coverage, a full contract-suite pass, and live smoke covering all six interactive surfaces plus an exact-head delivery of #390.
