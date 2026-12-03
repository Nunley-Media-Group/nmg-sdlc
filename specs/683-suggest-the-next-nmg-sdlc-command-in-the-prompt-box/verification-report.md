# Verification Report: Suggest the next nmg-sdlc command in the prompt box

**Date**: 2026-12-03
**Issue**: #683
**Reviewer**: Claude (nmg-sdlc verify worker, gate phase)
**Scope**: Implementation verification against spec

**Verification head**: 95e388da20ec5f046a8d559abad13b99cc17b312

---

## Executive Summary

The hooks module now runs `sdlc-status.mjs --json` without awaiting it at the end of a main-loop turn that ran an `/sdlc-*` command, and passes `nextAction.command` to `$.prompt.suggest`. It makes no suggestion for a manual repair, a failed status run, a headless session, an active execute bridge, text in the prompt box, or a later turn that no `/sdlc-*` prompt started. The review at `0be7d639` found one minor finding (F1) and two info notes (F2, F3). Commit `2d4b5db` repaired F1 inside the files the finding named, so the branch went to the gate without a second review. The gate passed at the queue head `95e388da` with complete coverage (14 declared, 14 recorded), and the live smoke delivery of `Nunley-Media-Group/nmg-sdlc-smoke#431` passed.

| Category | Score (1-5) |
|----------|-------------|
| Spec Compliance | 5 |
| Architecture (SOLID) | 4 |
| Security | 5 |
| Performance | 5 |
| Testability | 4 |
| Error Handling | 5 |
| **Overall** | 4.7 |

### Implementation Status: Pass
**Total Issues**: 3 review findings (1 minor, repaired in `2d4b5db`; 2 info, remaining)

---

## Issue Scope

- Active issue: #683
- Spec: `specs/683-suggest-the-next-nmg-sdlc-command-in-the-prompt-box`
- Manifest: implicit single issue
- Resolver status: `implicit_single_issue`
- Delivery: AC [AC1, AC2, AC3]; FR [FR1, FR2, FR3, FR4]; tasks [T001, T002, T003, T004]; scenarios [SCN001 to SCN007]
- Regression: none

<!-- nmg-sdlc-issue-scope: {"issueNumber":683,"specPath":"specs/683-suggest-the-next-nmg-sdlc-command-in-the-prompt-box","status":"implicit_single_issue","delivery":{"acceptanceCriteria":["AC1","AC2","AC3"],"functionalRequirements":["FR1","FR2","FR3","FR4"],"tasks":["T001","T002","T003","T004"],"scenarios":["SCN001","SCN002","SCN003","SCN004","SCN005","SCN006","SCN007"]},"regression":{"acceptanceCriteria":[],"functionalRequirements":[],"scenarios":[]}} -->

## Delivery Validation

- Local verification: Pass
- PR evidence: Not required

---

## Deterministic Steering Artifact and Ceiling

- Artifact: `.nmg-sdlc/verification/683.json`, identity head `95e388da20ec5f046a8d559abad13b99cc17b312`, steering `sha256:f7e595b2...`, spec `sha256:db1bd3ca...`
- Runner: `sdlc-verify-steering.mjs --tier pre-merge` (default), started 2026-12-03T19:22:20Z, duration 796 s
- Coverage: declared 14, recorded 14, complete true; no missing, duplicate or unknown results
- Ceiling: none. Selection rejection: none.
- Selection: `mode: selected` (gate:selection on claude:opus, reused from the stored `--mode select` run at this head). Test: `scripts/__tests__/plugin-commands.test.mjs`. Surfaces: plugin-host, draft-issue, write-spec, onboard-project, upgrade-project, steering, run-retro, execute, project-steering (all required, because `hooks/register.ts` is a source of every interactive surface and of `execute`).

---

## Acceptance Criteria Verification

From the review record `.nmg-sdlc/verification/683-review.json` (reviewed at `0be7d639`; F1 repair in `2d4b5db` reviewed against the diff here).

| AC | Description | Status | Evidence | Exercised |
|----|-------------|--------|----------|-----------|
| AC1 | After an nmg-sdlc command, the hooks module runs `sdlc-status.mjs --project <cwd> --json` and suggests `nextAction.command` | Pass | `hooks/register.ts` runInteractive and `prompt.submit` set `sdlcTurn`; `turn.complete` calls `void suggestNext`; `@SCN001 #683` | Real hooks-module entry point (`claude plugin test`), status run and `prompt.suggest` stubbed at the host boundary. Also observed live in smoke sessions (see below). |
| AC2 | A manual repair makes no suggestion | Pass | `statusSuggestion` returns null unless `manualRepairRequired === false`; `@SCN002 #683` | Real hooks-module entry point, status output stubbed |
| AC3 | A status failure makes no suggestion and shows no error | Pass | Non-zero exit, thrown run and unparsable JSON yield null inside a silent try/catch; `@SCN003 #683` | Real hooks-module entry point, status output stubbed |

| FR | Status | Evidence |
|----|--------|----------|
| FR1 | Pass (after repair) | Review F1 (minor): `sdlcTurn` survived into later non-composer turns. `2d4b5db` clears `sdlcTurn` once the suggestion is attempted (`hooks/register.ts`, `turn.complete`) and adds `@SCN004 #683 a <kind> turn after an nmg-sdlc turn runs no status and suggests nothing` |
| FR2 | Pass | `hasUi($)` gate before the status run; `@SCN005 #683` |
| FR3 | Pass | Bridge and non-empty prompt box exclusions; `@SCN006`, `@SCN007 #683` |
| FR4 | Pass | `void suggestNext(...)` is not awaited; `turnSeq` comparison drops a stale result. Read-verified only (F3) |

Criteria whose tests mock the path under test: AC1 to AC3 scenarios stub the `sdlc-status.mjs` child process and `$.prompt.suggest` at the host boundary; the handlers themselves run for real. AC1 was also observed end to end in the live smoke sessions.

---

## Task Completion

| Task | Description | Status | Notes |
|------|-------------|--------|-------|
| T001 | Pure helpers | Complete | Helpers kept module-private in `hooks/register.ts` rather than exported from `src/host-events.mjs` (F2, info; recorded in the implement handoff) |
| T002 | Suggest from the hooks module | Complete | |
| T003 | Implement the `feature.gherkin` scenarios | Complete | `hooks/register.test.ts` `@SCN001`-`@SCN007 #683` |
| T004 | Documentation | Complete | `README.md`, `CHANGELOG.md` bullet ending `(#683)` |

---

## Architecture Assessment

### SOLID Compliance

| Principle | Score (1-5) | Notes |
|-----------|-------------|-------|
| Single Responsibility | 4 | Suggestion logic is a small set of helpers in the hooks module; it lives beside unrelated handlers in a large file |
| Open/Closed | 5 | Reads the existing `sdlc-status` `nextAction` contract; no change to status |
| Liskov Substitution | 5 | Not applicable beyond the host event types |
| Interface Segregation | 4 | Design named `src/host-events.mjs` exports; code keeps them private (F2) |
| Dependency Inversion | 4 | Status runs as a child process, so the hooks module imports no Node built-ins |

### Layer Separation

The hooks module stays Node-free and spawns `scripts/sdlc-status.mjs` as a child process, matching the hooks-module boundary in tech steering.

### Dependency Flow

Hooks module to status script through `--json` output only; the suggestion depends on `nextAction.command` and `manualRepairRequired`.

---

## Security Assessment

- [x] Authentication: not applicable
- [x] Authorization: suggestion only; nothing is submitted automatically
- [x] Input validation: status JSON is parsed in try/catch; only a string command is suggested
- [x] Injection prevention: status runs with an argument array; no shell interpolation
- [x] Data protection: no data leaves the session

---

## Performance Assessment

- [x] Async patterns: the status run is not awaited, so the turn end is not delayed (FR4)
- [x] Caching: not needed; one status run per nmg-sdlc turn
- [x] Resource management: 60 s timeout on the status run; one attempt per nmg-sdlc turn after the F1 repair
- [x] Query optimization: not applicable

---

## Test Coverage

### Scenario Coverage

| AC / FR | Scenario | Implementation | Status |
|---------|----------|----------------|--------|
| AC1 | `@SCN001` | `hooks/register.test.ts` (`@SCN001 #683`) | Implemented |
| AC2 | `@SCN002` | `hooks/register.test.ts` (`@SCN002 #683`) | Implemented |
| AC3 | `@SCN003` | `hooks/register.test.ts` (`@SCN003 #683`) | Implemented |
| FR1 | `@SCN004` | `hooks/register.test.ts` (`@SCN004 #683`, two tests) | Implemented |
| FR2 | `@SCN005` | `hooks/register.test.ts` (`@SCN005 #683`) | Implemented |
| FR3 | `@SCN006`, `@SCN007` | `hooks/register.test.ts` (`@SCN006 #683`, `@SCN007 #683`) | Implemented |

### Test-Layer Findings

Kept test types: `bdd`.

- Duplicate: none
- Non-kept type: none
- Justified: none

Test execution: Pass (`repository.plugin-tests`, carried from `2d4b5db`).

---

## Exercise Test Results

Live smoke against `Nunley-Media-Group/nmg-sdlc-smoke`, each surface in a fresh clone running `claude --plugin-dir <this checkout>` in a detached tmux session. Records and transcripts are under `.nmg-sdlc/smoke/surfaces/`, all at head `95e388da`.

| Surface | Command | Result | Suggestion seen in the prompt box at turn end |
|---------|---------|--------|-----------------------------------------------|
| draft-issue | `/sdlc-draft-issue <provision.need>` | Passed; created smoke issue #433 | `/sdlc-write-spec #433` |
| write-spec | `/sdlc-write-spec #431` | Passed; spec PR #432 merged, #431 labelled `spec-created`; chose Finished | `/sdlc-execute #431` |
| onboard-project | `/sdlc-onboard-project` | Passed; already onboarded, no changes | `/sdlc-draft-issue` |
| upgrade-project | `/sdlc-upgrade-project` | Passed; applied stage models, test layers (bdd and unit kept) and verification scope locally in the clone; trusted gate declined; nothing pushed; spec-created backfill changed nothing on GitHub | `/sdlc-verify-code` |
| steering | `/sdlc-steering` | Passed; chose No change | `/sdlc-draft-issue` |
| run-retro | `/sdlc-run-retro` | Passed; retrospective updated locally in the clone, not committed | `/sdlc-draft-issue` |
| execute | gate-run `/sdlc-execute #431` | Passed; PR #434 MERGED at `71b90d6814be89b41686761fd2ba050a8a780936`, issue #431 CLOSED | n/a (headless) |

AC1 evaluation from the exercise: Pass. Each suggestion matched the `sdlc-status` `nextAction` for the clone's state and appeared only after the `/sdlc-*` turn ended.

### Notes

- **Provisioning**: fresh smoke issue #431 (`greeting_without_whitespace`), recorded in `.nmg-sdlc/smoke/provisioned.json` and delivered by the gate.
- **Re-driven draft**: the first `/sdlc-draft-issue` run created #431, but this worker captured its transcript before the typed command rendered, so that transcript did not contain the sent command. No passed record was written for it. `/sdlc-draft-issue` was driven once more in a fresh clone with the capture taken after the command was visible, which created #433. #433 is open with no spec and is not in the provisioning record.
- **Permission blocks**: in both draft sessions, auto mode blocked the plan-named `gh issue create --title ... --body-file <session scratchpad>/body.md --label enhancement --milestone v3`. Each time the exact command was run in the same session with the `!` prefix inside the smoke clone, as `project-smoke.md` directs. This was a permission block, not an nmg-sdlc defect.
- **Observation, within spec**: during `/sdlc-write-spec`, a turn ended while the publication merge helper was still running in the background, and the prompt box briefly offered `/sdlc-draft-issue`. When the merge finished, the Continue flow re-entered plan mode as designed. This follows AC1: the suggestion is computed at the end of each nmg-sdlc turn.
- **Cleanup**: all tmux sessions killed and all scratch clones removed.

---

## Steering Doc Verification Gates

| Gate | Tier | Status | Duration | Evidence |
|------|------|--------|----------|----------|
| `repository.tests` | change, selection 1 test (`plugin-commands.test.mjs`) | Pass (carried) | ran at `2d4b5db`; no new run | carried from `2d4b5db6f84b1bd7f6e747d2fcf02a0e356c94cc` (generated 2026-12-03T18:39:52Z); command exited 0 |
| `repository.plugin-tests` | change | Pass (carried) | ran at `2d4b5db`; no new run | carried from `2d4b5db6`; `claude plugin test .` exited 0 |
| `repository.contract-tests` | change | Pass (carried) | ran at `2d4b5db`; no new run | carried from `2d4b5db6`; exited 0 |
| `repository.test-layers` | change | Pass (carried) | ran at `2d4b5db`; no new run | carried from `2d4b5db6`; exited 0 |
| `repository.plugin-surface` | change | Pass (carried) | ran at `2d4b5db`; no new run | carried from `2d4b5db6`; exited 0 |
| `repository.current-specs` | change | Pass (carried) | ran at `2d4b5db`; no new run | carried from `2d4b5db6`; exited 0 |
| `repository.version` | change | Pass | 0.1 s | `check-version-bump.mjs` exited 0 at `95e388da` |
| `repository.nmg-sdlc-smoke` | always, surface-scoped | Pass | 786.6 s | Seven surfaces exercised at `95e388da`; #431 delivered by PR #434, `headRefOid` `71b90d68`, MERGED; issue CLOSED |
| `repository.tests.full`, `repository.plugin-tests.full`, `repository.nmg-sdlc-smoke.full`, `repository.test-layers.full`, `repository.plugin-surface.full`, `repository.current-specs.full` | full | Skipped before merge | n/a | full tier, run by `/sdlc-verify-full` |

**Gate Summary**: 8/8 applicable pre-merge gates passed (6 carried, 2 run at this head), 0 failed, 0 incomplete; 6 full-tier gates skipped before merge by design.

---

## Fixes Applied

| Severity | Category | Location | Original Issue | Fix Applied | Routing |
|----------|----------|----------|----------------|-------------|---------|
| minor | Error Handling | `hooks/register.ts` (`turn.complete`) | F1: `sdlcTurn` survived into later task-notification, scheduled or peer turns, which re-ran status and suggested, against FR1 | `2d4b5db` clears `sdlcTurn` once the suggestion is attempted; `@SCN004 #683` covers later non-composer turns | direct (implement stage) |

## Remaining Issues

### Low Priority

| Field | Value |
|-------|-------|
| **Severity** | Low (review `info`, F2) |
| **Category** | Architecture |
| **Location** | `hooks/register.ts`; `specs/683-.../design.md`, T001 |
| **Issue** | Design places `isSdlcCommandName` and `statusSuggestion` as `src/host-events.mjs` exports; the code keeps them module-private in the hooks module |
| **Impact** | Design text differs from the code; behaviour is unchanged |
| **Reason Not Fixed** | Recorded implement deviation that avoids a Jest coverage gap |

| Field | Value |
|-------|-------|
| **Severity** | Low (review `info`, F3) |
| **Category** | Testing |
| **Location** | `hooks/register.ts` (`turnSeq` check in `suggestNext`) |
| **Issue** | No scenario exercises the FR4 stale-result drop or the non-delayed turn end |
| **Impact** | That path is verified by reading only |
| **Reason Not Fixed** | `feature.gherkin` has no scenario for it; a kept-layer test would need a spec change |

---

## Positive Observations

- Every failure path is silent and closed: no toast, no log, no suggestion.
- The live smoke showed the suggestion working across every interactive surface, with the command matching each clone's lifecycle state.

---

## Recommendations Summary

### Before PR (Must)
- None

### Short Term (Should)
- Align `design.md` T001 with the module-private helpers (F2) in a later spec change.

### Long Term (Could)
- Add a scenario for the FR4 stale-result drop (F3).

---

## Files Reviewed

| File | Issues | Notes |
|------|--------|-------|
| `hooks/register.ts` | 2 (F1 repaired, F2 info) | Suggestion helpers and `turn.complete` wiring |
| `hooks/register.test.ts` | 1 (F3 info) | `@SCN001`-`@SCN007 #683` |
| `steering/snippets/project-selection.md` | 0 | Bun hooks tests are not Jest ids |
| `README.md`, `CHANGELOG.md` | 0 | Docs and `(#683)` citation |
| `VERSION`, `package.json`, `.claude-plugin/plugin.json` | 0 | Version prepared at the queue head |

---

## Recommendation

**Ready for PR**

Every applicable pre-merge validation passed or was carried at the exact queue head `95e388da`, coverage is complete, and the live smoke delivered a fresh issue end to end. The only remaining items are two info-level notes.
