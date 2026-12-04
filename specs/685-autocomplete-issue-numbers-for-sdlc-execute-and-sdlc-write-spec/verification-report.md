# Verification Report: Autocomplete issue numbers for /sdlc-execute and /sdlc-write-spec

**Date**: 2026-12-04
**Issue**: #685
**Reviewer**: Claude (nmg-sdlc verify worker, gate phase)
**Scope**: Implementation verification against spec

**Verification head**: 4837c599cff31f4bb286a74a8afac27448e29cb1

---

## Executive Summary

The hooks module now registers a `prompt.autocomplete` hook for a `#` token. After `/sdlc-execute ` it offers the eligible issues from `sdlc-execute.mjs list-specified`. After `/sdlc-write-spec ` it offers the open issues without `spec-created` from `publish-approved-spec.mjs missing-spec-created`. Each row is `#N` with the issue title. Both lists load in the background at session start in a session with a UI, and a list older than 5 minutes reloads once in the background. When a helper fails, prints malformed output or has not loaded yet, the hook adds nothing.

The review at `c1b1c547` passed with four `info` findings and nothing above `info`. The gate ran at the merge-queue head `4837c599`, with the default branch integrated and the version prepared. Coverage is complete (20 declared, 20 recorded) and there is no ceiling. Six validations were carried from `c1b1c547`. Two ran at this head: `repository.version` and the live `repository.nmg-sdlc-smoke`, which exercised all six interactive surfaces and delivered smoke issue #441 end to end.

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
**Total Issues**: 4 (all `info`; none blocking)

---

## Issue Scope

- Active issue: #685
- Spec: `specs/685-autocomplete-issue-numbers-for-sdlc-execute-and-sdlc-write-spec`
- Manifest: implicit single issue
- Resolver status: `implicit_single_issue`
- Delivery: AC [AC1, AC2, AC3]; FR [FR1, FR2, FR3]; tasks [T001, T002, T003, T004]; scenarios [SCN001, SCN002, SCN003, SCN004, SCN005, SCN006, SCN007]
- Regression: AC []; FR []; scenarios []

<!-- nmg-sdlc-issue-scope: {"issueNumber":685,"specPath":"specs/685-autocomplete-issue-numbers-for-sdlc-execute-and-sdlc-write-spec","status":"implicit_single_issue","delivery":{"acceptanceCriteria":["AC1","AC2","AC3"],"functionalRequirements":["FR1","FR2","FR3"],"tasks":["T001","T002","T003","T004"],"scenarios":["SCN001","SCN002","SCN003","SCN004","SCN005","SCN006","SCN007"]},"regression":{"acceptanceCriteria":[],"functionalRequirements":[],"scenarios":[]}} -->

## Delivery Validation

- Local verification: Pass
- PR evidence: Not required

---

## Acceptance Criteria Verification

All acceptance rows come from the review record `.nmg-sdlc/verification/685-review.json` (reviewed head `c1b1c547`, mode `full`, result `passed`).

| AC | Description | Status | Evidence | Exercised |
|----|-------------|--------|----------|-----------|
| AC1 | `/sdlc-execute #<digits>` offers eligible issues from `list-specified` whose number starts with the typed digits, as `#N` plus title | Pass | `hooks/register.ts` prompt.autocomplete hook and `loadIssueList`; `@SCN001 #685` in `hooks/register.test.ts` | Real entry point: the host `$.prompt.autocomplete` event through the registered hook chain |
| AC2 | `/sdlc-write-spec #<digits>` offers open issues without `spec-created` from `missing-spec-created`, as `#N` plus title | Pass | Same hook, write-spec list; `@SCN002 #685` on terminal and desktop rosters | Real entry point |
| AC3 | Unavailable or unloaded list offers nothing and the box behaves as today | Pass | `issueListFromHelper` returns null on non-zero exit, invalid JSON, `ok !== true` or a malformed row; the hook returns `next(e)` unchanged; `@SCN003 #685` | Real entry point |

| FR | Requirement | Status | Evidence |
|----|-------------|--------|----------|
| FR1 | Background load at session start; one background reload when a list is older than 5 minutes | Pass | `session.start` schedules `startIssueLists` via `$.clock.after(1)`; `reloadStaleIssueList` single-flight; `@SCN005`, `@SCN006` |
| FR2 | A `#` token in another prompt, or a non-`#` token, passes through | Pass | Token and prefix guards in `issueAutocompleteList`; `@SCN004` |
| FR3 | Headless sessions load no list | Pass | `hasUi` gate on load and reload; `@SCN007` |

Criteria whose tests mock the path under test: none. The scenarios stub the two helper child processes and the GitHub data at the host boundary, and the hooks themselves run for real.

---

## Task Completion

| Task | Description | Status | Notes |
|------|-------------|--------|-------|
| T001 | Pure list and autocomplete helpers | Complete | Kept module-private in `hooks/register.ts` rather than exported from `src/host-events.mjs` (finding F1, info) |
| T002 | Cached lists and the autocomplete hook | Complete | |
| T003 | Implement the `feature.gherkin` scenarios | Complete | SCN001-SCN007 in `hooks/register.test.ts`. The task names `npm --prefix scripts test`, which technical steering forbids before merge; the registered validations ran instead (F3, info) |
| T004 | Documentation | Complete | `README.md` issue-number autocomplete subsection; `CHANGELOG.md` `[Unreleased]` bullet ending `(#685)` |

---

## Architecture Assessment

### SOLID Compliance

| Principle | Score (1-5) | Notes |
|-----------|-------------|-------|
| Single Responsibility | 4 | Parsing, filtering and caching are separate functions, but they live in the hooks module rather than the shared helper module the design named (F1) |
| Open/Closed | 5 | Adds one hook and delegates to `next(e)`; existing autocomplete behaviour is unchanged |
| Liskov Substitution | 5 | Not applicable beyond the host hook contract, which it honours |
| Interface Segregation | 5 | Reads only `{ number, title }` from each helper |
| Dependency Inversion | 4 | Depends on the helper CLIs' JSON output, not their internals |

### Layer Separation

The hooks module imports no Node built-ins. GitHub access runs in the existing helper scripts as child processes, which follows technical steering.

### Dependency Flow

hooks module → helper CLIs (`sdlc-execute.mjs list-specified`, `publish-approved-spec.mjs missing-spec-created`) → `gh`. No new runtime dependency.

---

## Security Assessment

- [x] Authentication: uses the existing `gh` session through the helpers; no new credential handling
- [x] Authorization: read-only list calls
- [x] Input validation: helper output is parsed and each row is validated (safe positive integer number, string title) before use
- [x] Injection prevention: helpers run with argument arrays; typed digits are only compared as a prefix
- [x] Data protection: titles are shown only in the local prompt box

---

## Performance Assessment

- [x] Async patterns: lists load in the background; the autocomplete answer reads only the cache and never awaits a helper
- [x] Caching: 5-minute cache with one background reload in flight at a time
- [x] Resource management: 120 s helper timeout; a session-generation guard drops a stale load
- [x] Query optimization: no load in headless sessions

---

## Test Coverage

### Scenario Coverage

| AC | Scenario | Implementation | Status |
|----|----------|----------------|--------|
| AC1 | `@SCN001` | `hooks/register.test.ts` | Implemented |
| AC2 | `@SCN002` | `hooks/register.test.ts` | Implemented |
| AC3 | `@SCN003` | `hooks/register.test.ts` | Implemented |
| FR2 (AC1, AC2) | `@SCN004` | `hooks/register.test.ts` | Implemented |
| FR1 | `@SCN005`, `@SCN006` | `hooks/register.test.ts` | Implemented |
| FR3 (AC3) | `@SCN007` | `hooks/register.test.ts` | Implemented |

### Test-Layer Findings

Kept test types: `bdd`.

Among the test files the branch added or changed:

- Duplicate: none
- Non-kept type: none
- Justified: none

---

## Exercise Test Results

The live smoke exercise ran at head `4837c599`. Each interactive surface was driven in a fresh clone of `Nunley-Media-Group/nmg-sdlc-smoke`, in an interactive `claude --plugin-dir <this checkout>` session inside a detached tmux session. Records and transcripts are under `.nmg-sdlc/smoke/surfaces/`.

| Surface | Command | Result |
|---------|---------|--------|
| draft-issue | `/sdlc-draft-issue <provision.need>` | Passed; created smoke issue #441 (`Add greeting_pascal_case library helper`, enhancement, milestone v3) |
| write-spec | `/sdlc-write-spec #441` | Passed; spec PR #442 merged, #441 labelled `spec-created`; chose Finished |
| onboard-project | `/sdlc-onboard-project` | Passed; already onboarded, chose Exit, no changes |
| upgrade-project | `/sdlc-upgrade-project` | Passed; applied stage models, test layers (bdd and unit kept), verification scope and trusted-gate structure conventions locally in the clone. CI steps were kept and nothing was pushed |
| steering | `/sdlc-steering` | Passed; updated the `project.product` snippet locally; apply and validate both `ok: true` |
| run-retro | `/sdlc-run-retro` | Passed; wrote `steering/retrospective.md` and its state file locally |
| execute | gate: `/sdlc-execute #441` headless | Passed; PR #443 MERGED at `a79edca7cc7c5d23ac7e8897e0ab7c6875dd4359`, issue #441 CLOSED |

Notes:

- **Permission block**: in the draft session, auto mode blocked the plan-named `gh issue create --title "Add greeting_pascal_case library helper" --body-file <session scratchpad>/body.md --label enhancement --milestone v3`, citing "Undermining Oversight". As `project-smoke.md` directs, that exact command was run in the same session with the `!` prefix, inside the smoke clone. This was a permission block, not an nmg-sdlc defect.
- **Prompt-box autocomplete**: `/sdlc-write-spec #441` was typed in full, so the drive did not inspect the `#` suggestion menu. AC1-AC3 rest on the hooks-module scenarios.
- **Cleanup**: all five tmux sessions were killed and every scratch clone removed. `.nmg-sdlc/smoke/provisioned.json` records #441.

---

## Steering Doc Verification Gates

Gate artifact: `.nmg-sdlc/verification/685.json`. Tier `pre-merge`, started 2026-12-04T03:40:13Z, duration 692.1 s. Coverage: declared 20, recorded 20, complete. Ceiling: none. Selection: `selected` by `claude:opus` at medium, 1 test (`scripts/__tests__/plugin-commands.test.mjs`), no rejection. Required surfaces: plugin-host, draft-issue, write-spec, onboard-project, upgrade-project, steering, run-retro, execute. `hooks/register.ts` and `hooks/register.test.ts` are fallback paths, so the selection call chose their tests.

| Gate | Tier | Status | Duration | Evidence |
|------|------|--------|----------|----------|
| `repository.tests` | change, selection (1 test) | Pass (carried from `c1b1c547`) | not re-run; 7.8 s at `c1b1c547` | `npm test -- __tests__/plugin-commands.test.mjs` exited 0 |
| `repository.plugin-tests` | change | Pass (carried from `c1b1c547`) | not re-run; 5.0 s at `c1b1c547` | `claude plugin test .`: 171 pass, including 12 #685 tests |
| `repository.contract-tests` | change | Pass (carried from `c1b1c547`) | not re-run | exited 0 |
| `repository.test-layers` | change | Pass (carried from `c1b1c547`) | not re-run | exited 0 |
| `repository.plugin-surface` | change | Pass (carried from `c1b1c547`) | not re-run | exited 0 |
| `repository.current-specs` | change | Pass (carried from `c1b1c547`) | not re-run | exited 0 |
| `repository.version` | change | Pass (ran at `4837c599`) | 0.1 s | `node scripts/check-version-bump.mjs` exited 0 |
| `repository.nmg-sdlc-smoke` | always, surface-scoped | Pass (ran at `4837c599`) | 683.1 s | Seven surfaces exercised; #441 delivered by PR #443, `headRefOid` `a79edca7`, MERGED; issue CLOSED |
| `repository.tests.full`, `repository.plugin-tests.full`, `repository.nmg-sdlc-smoke.full`, `repository.test-layers.full`, `repository.plugin-surface.full`, `repository.current-specs.full` | full | Skipped before merge | n/a | Full tier, run by `/sdlc-verify-full` |
| `repository.skill-inventory-tests`, `repository.skill-inventory`, `repository.skill-inventory-fresh` and their `.full` copies | change / full | Not applicable | n/a | No workflow, agent, reference or audit file changed |

Carried results: 6 passed results were carried from the clean ancestor head `c1b1c54756cdea6e9201283ca4601abb12a00fe8` (generated 2026-12-04T03:14:50Z). Nothing they depend on changed after that head, apart from the version step and documentation. The carried records hold no duration; the 7.8 s and 5.0 s figures come from the review's reading of the `c1b1c547` evidence.

**Gate Summary**: 8/8 applicable pre-merge gates passed (6 carried, 2 run at this head), 0 failed, 0 incomplete. The full-tier copies are skipped before merge by design, and the skill-inventory gates do not apply.

---

## Fixes Applied

| Severity | Category | Location | Original Issue | Fix Applied | Routing |
|----------|----------|----------|----------------|-------------|---------|
| — | — | — | None in verification | — | — |

## Remaining Issues

### Critical Issues
None.

### High Priority
None.

### Medium Priority
None.

### Low Priority

| Severity | Category | Location | Issue | Reason Not Fixed |
|----------|----------|----------|-------|------------------|
| Low (info F1) | Architecture | `specs/685-.../design.md`, `tasks.md` | The design names exports in `src/host-events.mjs`; the helpers are module-private in `hooks/register.ts`. Behaviour matches | Spec text revision; no code defect |
| Low (info F2) | Testing | `hooks/register.test.ts` | No scenario proves that a failed reload keeps the last good list, or that out-of-order rows are sorted. Both behaviours are implemented | Info only |
| Low (info F3) | Testing | `specs/685-.../tasks.md` | T003 names the whole Jest suite, which steering forbids before merge | The registered validations ran instead |
| Low (info F4) | Documentation | `steering/snippets/project-tech.md` | The Hooks Module table does not mention `#` autocomplete | Optional steering follow-up |

---

## Positive Observations

- The autocomplete answer never waits on GitHub, so typing does not stall.
- Every failure path is silent and falls back to the host's own suggestions.
- The scenarios drive the real registered hooks through the test engine's host events.

---

## Recommendations Summary

### Before PR (Must)
- None.

### Short Term (Should)
- [ ] Amend design.md and tasks.md T001 to name where the helpers live (F1).

### Long Term (Could)
- [ ] Add a scenario for keeping the last good list after a failed reload (F2).
- [ ] Mention `#` autocomplete in the technical steering Hooks Module table (F4).

---

## Files Reviewed

| File | Issues | Notes |
|------|--------|-------|
| `hooks/register.ts` | 1 (info) | F1 location deviation |
| `hooks/register.test.ts` | 1 (info) | F2 |
| `README.md` | 0 | |
| `CHANGELOG.md` | 0 | `[Unreleased]` bullet cites `(#685)` |
| `VERSION`, `package.json`, `.claude-plugin/plugin.json` | 0 | Version prepared at the queue head |

---

## Recommendation

**Ready for PR**

Every applicable pre-merge validation passed or was carried at the exact queue head `4837c599`, coverage is complete, and the live smoke delivered a fresh issue end to end. Only four info-level notes remain.
