# Verification Report: Show in-flight delivery in the status line

**Date**: 2026-12-04
**Issue**: #686
**Reviewer**: Claude (nmg-sdlc verify worker, gate phase)
**Scope**: Implementation verification against spec

**Verification head**: d514781187f67ca7813af805c203d48428a625c1

---

## Executive Summary

While `/sdlc-execute` runs in a session with a UI, the hooks-module bridge now sets the Claude Code status line to each running delivery stage: issue number, stage, elapsed time and, when queued, the merge-queue position. Several issues are joined in ascending issue order. The text is set only when it changes, and the line is cleared when no stage runs or the bridge stops. A shared `deliverySnapshot` in `src/execute-host.mjs` builds the per-issue data from the in-flight records and the merge queue.

The scoped review at `b219003a` passed with three `info` findings and nothing above `info`. The gate ran at the merge-queue head `d5147811`, with the default branch integrated and the version prepared. Coverage is complete (20 declared, 20 recorded) and there is no ceiling. Six validations were carried from `b219003a`. Two ran at this head: `repository.version` and the live `repository.nmg-sdlc-smoke`, which exercised all six interactive surfaces and delivered smoke issue #444 end to end.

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
**Total Issues**: 3 (all `info`; none blocking)

---

## Issue Scope

- Active issue: #686
- Spec: `specs/686-show-in-flight-delivery-in-the-status-line`
- Manifest: implicit single issue
- Resolver status: `implicit_single_issue`
- Delivery: AC [AC1, AC2, AC3]; FR [FR1, FR2, FR3]; tasks [T001, T002, T003, T004]; scenarios [SCN001, SCN002, SCN003, SCN004, SCN005, SCN006]
- Regression: AC []; FR []; scenarios []

<!-- nmg-sdlc-issue-scope: {"issueNumber":686,"specPath":"specs/686-show-in-flight-delivery-in-the-status-line","status":"implicit_single_issue","delivery":{"acceptanceCriteria":["AC1","AC2","AC3"],"functionalRequirements":["FR1","FR2","FR3"],"tasks":["T001","T002","T003","T004"],"scenarios":["SCN001","SCN002","SCN003","SCN004","SCN005","SCN006"]},"regression":{"acceptanceCriteria":[],"functionalRequirements":[],"scenarios":[]}} -->

## Delivery Validation

- Local verification: Pass
- PR evidence: Not required

---

## Acceptance Criteria Verification

All rows come from the review record `.nmg-sdlc/verification/686-review.json` (reviewed head `b219003a`, mode `scoped` after the repair of the `c4c5d6f0` review findings, result `passed`).

| AC | Description | Status | Evidence | Exercised |
|----|-------------|--------|----------|-----------|
| AC1 | A running stage is shown as issue, stage, elapsed time and queue position | Pass | `deliveryStatusText`/`formatElapsed` in `src/execute-host.mjs`; `refreshDeliveryStatus` and `runningWorkers` in `hooks/register.ts`; `@SCN001 #686` (42s, 4m 12s, 1h 03m, queue 2) | Mocked: stage workers are seeded agent records plus a host agent listing, not spawned subagents |
| AC2 | Several issues are joined in ascending issue order | Pass | `deliverySnapshot` sorts by issue, `deliveryStatusText` joins with ` \| `; `@SCN002 #686`, including unlisted and `stopped` records that must not show | Mocked: same seeding |
| AC3 | The line is cleared when delivery ends | Pass | `stopBridge` clears with `$.ui.status(undefined)`; the tick re-checks `state.finished` after the roster read; `@SCN003 #686` | Mocked: same seeding |

| FR | Requirement | Status | Evidence |
|----|-------------|--------|----------|
| FR1 | Shared delivery snapshot per in-flight issue, ascending order | Pass | `deliverySnapshot` in `src/execute-host.mjs`; `@SCN006 #686` and `scripts/__tests__/execute-host.test.mjs` |
| FR2 | Status set at most once per tick and only on change | Pass | `refreshDeliveryStatus` returns when the text equals the last text; `@SCN004 #686` |
| FR3 | A tick with no running worker clears a set line | Pass | `@SCN005 #686` |

Criteria whose tests mock the path under test: AC1, AC2, AC3. The hooks test kit cannot start a real subagent, so the scenarios seed agent records and the host's agent listing. The bridge tick, snapshot, text and `$.ui.status` calls run for real.

---

## Task Completion

| Task | Description | Status | Notes |
|------|-------------|--------|-------|
| T001 | Delivery snapshot and status text | Complete | `src/execute-host.mjs`, `src/execute-host.d.mts` |
| T002 | Status line from the bridge | Complete | `hooks/register.ts`. Running workers come from agent records the host lists as active, not the in-memory workers map that design.md names (F7, info) |
| T003 | Implement the `feature.gherkin` scenarios | Complete | SCN001-SCN006 in `hooks/register.test.ts`, SCN006 also in `scripts/__tests__/execute-host.test.mjs`; the attached-surface guard in `scripts/__tests__/dual-surface-contract.test.mjs` |
| T004 | Documentation | Complete | `README.md` "Status line" subsection; `CHANGELOG.md` `[Unreleased]` bullet ending `(#686)` |

---

## Architecture Assessment

### SOLID Compliance

| Principle | Score (1-5) | Notes |
|-----------|-------------|-------|
| Single Responsibility | 4 | Snapshot and text formatting live in the shared Node-free helper; the hooks module only reads state and draws |
| Open/Closed | 5 | Adds a tick step to the existing bridge; other bridge behaviour is unchanged |
| Liskov Substitution | 5 | Not applicable beyond the host status contract |
| Interface Segregation | 5 | Reads named fields of the in-flight records and queue only |
| Dependency Inversion | 4 | The running-worker source deviates from the design wording (F7) |

### Layer Separation

The hooks module imports no Node built-ins. The git common directory is resolved with a child process and cached. The shared helper stays Node-free.

### Dependency Flow

hooks module → `src/execute-host.mjs` (pure snapshot and text) → in-flight records and `merge-queue.json`, read-only. No new runtime dependency.

---

## Security Assessment

- [x] Authentication: none needed
- [x] Authorization: read-only access to shared state the controller writes
- [x] Input validation: malformed or missing records and queue fall back to an empty or null result
- [x] Injection prevention: no shell interpolation; record values are only formatted into text
- [x] Data protection: the status shows only issue numbers, stage names and times

---

## Performance Assessment

- [x] Async patterns: one snapshot per bridge tick
- [x] Caching: the git common directory is cached per bridge
- [x] Resource management: the status is set only when its text changes
- [x] Query optimization: in a headless session the line is never drawn (it re-reads the surface roster per tick while a worker runs; accepted, F9)

---

## Test Coverage

### Scenario Coverage

| AC | Scenario | Implementation | Status |
|----|----------|----------------|--------|
| AC1 | `@SCN001` | `hooks/register.test.ts` | Implemented |
| AC2 | `@SCN002` | `hooks/register.test.ts` | Implemented |
| AC3 | `@SCN003` | `hooks/register.test.ts` | Implemented |
| FR2 (AC1) | `@SCN004` | `hooks/register.test.ts` | Implemented |
| FR3 (AC3) | `@SCN005` | `hooks/register.test.ts` | Implemented |
| FR1 (AC1, AC2) | `@SCN006` | `hooks/register.test.ts`, `scripts/__tests__/execute-host.test.mjs` | Implemented |

### Test-Layer Findings

Kept test types: `bdd`.

Among the test files the branch added or changed:

- Duplicate: none
- Non-kept type: none
- Justified: none (the implement handoff lists no `justifiedTests`)

---

## Exercise Test Results

The live smoke exercise ran at head `d5147811`. Each interactive surface was driven in a fresh clone of `Nunley-Media-Group/nmg-sdlc-smoke`, in an interactive `claude --plugin-dir <this checkout>` session inside a detached tmux session. Records and transcripts are under `.nmg-sdlc/smoke/surfaces/`.

| Surface | Command | Result |
|---------|---------|--------|
| draft-issue | `/sdlc-draft-issue <provision.need>` | Passed; created smoke issue #444 (`Add greeting_constant_case library helper`, enhancement, milestone v3) |
| write-spec | `/sdlc-write-spec #444` | Passed; spec PR #445 merged, #444 labelled `spec-created`; chose Finished |
| onboard-project | `/sdlc-onboard-project` | Passed; already onboarded, chose Delegate to upgrade, no changes |
| upgrade-project | `/sdlc-upgrade-project` | Passed; applied stage models and test layers (bdd and unit kept) locally on a branch in the clone; verification scope and trusted gate declined; nothing pushed |
| steering | `/sdlc-steering` | Passed; steering valid, chose No change |
| run-retro | `/sdlc-run-retro` | Passed; wrote `steering/retrospective.md` and its state file locally |
| execute | gate: `/sdlc-execute #444` headless | Passed; PR #446 MERGED at head `4d6d9d259f5a9f11eb504b0a72823cd39c9474d7`, issue #444 CLOSED |

Notes:

- **Permission block**: in the draft session, auto mode blocked the plan-named `gh issue create --title "Add greeting_constant_case library helper" --body-file <session scratchpad>/body.md --label enhancement --milestone v3`, citing "Undermining Oversight". As `project-smoke.md` directs, that exact command was run in the same session with the `!` prefix, inside the smoke clone. This was a permission block, not an nmg-sdlc defect.
- **Status line**: the interactive smoke sessions did not run `/sdlc-execute`, and the execute smoke runs headless, where the line is not drawn by design. AC1-AC3 rest on the hooks-module scenarios.
- **Cleanup**: all five tmux sessions were killed and every scratch clone removed. `.nmg-sdlc/smoke/provisioned.json` records #444.

---

## Steering Doc Verification Gates

Gate artifact: `.nmg-sdlc/verification/686.json`. Tier `pre-merge`, started 2026-12-04T04:51:22Z, duration 804.4 s. Coverage: declared 20, recorded 20, complete. Ceiling: none. Selection: `selected` by `claude:opus` at medium (reused from the stored selection), 2 tests (`scripts/__tests__/execute-host.test.mjs`, `scripts/__tests__/dual-surface-contract.test.mjs`), no rejection. Required surfaces: execute, plugin-host, draft-issue, write-spec, onboard-project, upgrade-project, steering, run-retro. `hooks/register.ts`, `hooks/register.test.ts` and `src/execute-host.d.mts` are fallback paths, so the selection call chose their tests.

| Gate | Tier | Status | Duration | Evidence |
|------|------|--------|----------|----------|
| `repository.tests` | change, selection (2 tests) | Pass (carried from `b219003a`) | not re-run | `npm test -- __tests__/execute-host.test.mjs __tests__/dual-surface-contract.test.mjs` exited 0; 89/89 tests |
| `repository.plugin-tests` | change | Pass (carried from `b219003a`) | not re-run | `claude plugin test .` exited 0; 181 pass, 0 fail |
| `repository.contract-tests` | change | Pass (carried from `b219003a`) | not re-run | exited 0 |
| `repository.test-layers` | change | Pass (carried from `b219003a`) | not re-run | exited 0 |
| `repository.plugin-surface` | change | Pass (carried from `b219003a`) | not re-run | exited 0 |
| `repository.current-specs` | change | Pass (carried from `b219003a`) | not re-run | exited 0 |
| `repository.version` | change | Pass (ran at `d5147811`) | 0.1 s | `node scripts/check-version-bump.mjs` exited 0 |
| `repository.nmg-sdlc-smoke` | always, surface-scoped | Pass (ran at `d5147811`) | 801.0 s | Seven surfaces exercised; #444 delivered by PR #446, `headRefOid` `4d6d9d25`, MERGED; issue CLOSED |
| `repository.tests.full`, `repository.plugin-tests.full`, `repository.nmg-sdlc-smoke.full`, `repository.test-layers.full`, `repository.plugin-surface.full`, `repository.current-specs.full` | full | Skipped before merge | n/a | Full tier, run by `/sdlc-verify-full` |
| `repository.skill-inventory-tests`, `repository.skill-inventory`, `repository.skill-inventory-fresh` and their `.full` copies | change / full | Not applicable | n/a | No workflow, agent, reference or audit file changed |

Carried results: 6 passed results were carried from the clean ancestor head `b219003af6b0dec6bc5f8faee7ad363b9d524b99` (generated 2026-12-04T04:29:21Z). Only the version step, `CHANGELOG.md` and documentation changed after that head. The carried records hold no duration.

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
| Low (info F7) | Architecture | `specs/686-.../design.md` | design.md says running workers are the in-memory workers map; the code uses agent records the host lists as active. Behaviour is equivalent | Spec text revision; no code defect |
| Low (info F8) | Testing | `hooks/register.test.ts` | No scenario drives a `stopBridge` during the roster read; the `state.finished` re-check was verified by reading | Test kit limit; info only |
| Low (info F9) | Error handling | `hooks/register.ts` | After a replaced bridge clears the line, the new bridge redraws on its next text change (within a second while a stage runs) | Acceptable; info only |

---

## Positive Observations

- The text is set only when it changes, so the status line does not flicker or churn.
- Every read of shared state fails soft to an empty or partial line.
- Stale records from an earlier session are not shown, because the host must list the subagent as active.

---

## Recommendations Summary

### Before PR (Must)
- None.

### Short Term (Should)
- [ ] Amend design.md to name agent records the host lists as active as the running-worker source (F7).

### Long Term (Could)
- [ ] Add a scenario for a stop during the roster read when the test kit allows it (F8).

---

## Files Reviewed

| File | Issues | Notes |
|------|--------|-------|
| `hooks/register.ts` | 1 (info) | F9 |
| `hooks/register.test.ts` | 1 (info) | F8 |
| `src/execute-host.mjs`, `src/execute-host.d.mts` | 0 | |
| `scripts/__tests__/execute-host.test.mjs`, `scripts/__tests__/dual-surface-contract.test.mjs` | 0 | |
| `README.md` | 0 | |
| `CHANGELOG.md` | 0 | `[Unreleased]` bullet cites `(#686)` |
| `VERSION`, `package.json`, `.claude-plugin/plugin.json` | 0 | Version prepared at the queue head |

---

## Recommendation

**Ready for PR**

Every applicable pre-merge validation passed or was carried at the exact queue head `d5147811`, coverage is complete, and the live smoke delivered a fresh issue end to end. Only three info-level notes remain.
