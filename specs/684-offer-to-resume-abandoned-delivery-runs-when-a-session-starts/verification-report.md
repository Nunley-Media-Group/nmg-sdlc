# Verification Report: Offer to resume abandoned delivery runs when a session starts

**Date**: 2026-12-03
**Issue**: #684
**Reviewer**: Claude (nmg-sdlc verify worker, gate phase)
**Scope**: Implementation verification against spec

**Verification head**: f034b574e774418a3dcf8b07f33be997e53e7778

---

## Executive Summary

At session start the hooks module now schedules a deferred, non-blocking `sdlc-status.mjs --json` run (`$.clock.after`) in sessions with a UI. When the status lists in-flight `code` runs whose controller lease is not held, it shows one `NMG SDLC: ` toast naming them in ascending issue order and suggests `/sdlc-execute #<lowest>` in the prompt box. A failed, malformed or timed-out status run, an empty list, or a headless session shows nothing. The review at `c4473b33` passed in full mode with three info notes (F1 to F3) and no finding above info. The only commit since is the version preparation at the queue head (`VERSION`, `package.json`, `.claude-plugin/plugin.json`, `CHANGELOG.md`). The gate passed at `f034b574` with complete coverage (20 declared, 20 recorded), and the live smoke delivered `Nunley-Media-Group/nmg-sdlc-smoke#438` end to end.

| Category | Score (1-5) |
|----------|-------------|
| Spec Compliance | 4 |
| Architecture (SOLID) | 4 |
| Security | 5 |
| Performance | 5 |
| Testability | 4 |
| Error Handling | 5 |
| **Overall** | 4.5 |

### Implementation Status: Pass
**Total Issues**: 3 review findings, all info (remaining, non-blocking)

---

## Issue Scope

- Active issue: #684
- Spec: `specs/684-offer-to-resume-abandoned-delivery-runs-when-a-session-starts`
- Manifest: implicit single issue
- Resolver status: `implicit_single_issue`
- Delivery: AC [AC1, AC2, AC3]; FR [FR1, FR2, FR3]; tasks [T001, T002, T003, T004]; scenarios [SCN001 to SCN006]
- Regression: none

<!-- nmg-sdlc-issue-scope: {"issueNumber":684,"specPath":"specs/684-offer-to-resume-abandoned-delivery-runs-when-a-session-starts","status":"implicit_single_issue","delivery":{"acceptanceCriteria":["AC1","AC2","AC3"],"functionalRequirements":["FR1","FR2","FR3"],"tasks":["T001","T002","T003","T004"],"scenarios":["SCN001","SCN002","SCN003","SCN004","SCN005","SCN006"]},"regression":{"acceptanceCriteria":[],"functionalRequirements":[],"scenarios":[]}} -->

## Delivery Validation

- Local verification: Pass
- PR evidence: Not required

---

## Deterministic Steering Artifact and Ceiling

- Artifact: `.nmg-sdlc/verification/684.json`, identity head `f034b574e774418a3dcf8b07f33be997e53e7778`, steering `sha256:a8ce12a7...`, spec `sha256:9e88a925...`
- Runner: `sdlc-verify-steering.mjs --tier pre-merge` (default), started 2026-12-04T02:46:55Z, duration 865 s
- Coverage: declared 20, recorded 20, complete true; no missing, duplicate or unknown results
- Ceiling: none. Selection rejection: none.
- Selection: `mode: selected` (gate:selection on claude:opus at medium effort, from the stored `--mode select` run at this head). Test: `scripts/__tests__/plugin-commands.test.mjs`. Surfaces: plugin-host, draft-issue, write-spec, onboard-project, upgrade-project, steering, run-retro, execute (all required, because `hooks/register.ts` is a source of every interactive surface and of `execute`).

---

## Acceptance Criteria Verification

| AC | Description | Status | Evidence | Exercised |
|----|-------------|--------|----------|-----------|
| AC1 | Abandoned run offered: one toast, ascending order, suggestion `/sdlc-execute #<lowest>` | Pass | `hooks/register.ts` session.start schedules `offerAbandonedRuns`; `abandonedRunsNotice` filters `kind: code`, `leaseHeld: false`, sorts, prefixes `NMG SDLC: `; `@SCN001`, `@SCN002 #684` | Mocked: the hooks test engine stubs the `sdlc-status.mjs` answer; the real session.start handler runs |
| AC2 | Nothing abandoned: no toast, no suggestion | Pass | Returns null when no entry qualifies; `@SCN003 #684` (empty list and lease-held only) | Mocked (status answer stubbed) |
| AC3 | Not a repository or status failure: nothing shown, startup not delayed | Pass | Non-zero exit, invalid JSON, wrong shape, throw and 60 s timeout all swallowed; `@SCN004`, `@SCN005 #684` | Mocked (status answer stubbed) |

Criteria whose tests mock the path under test: AC1, AC2 and AC3. Each scenario drives the real `session.start` hook through the hooks test engine and stubs the status script's answer at the host boundary, so the `inFlight` shape contract with `scripts/sdlc-status.mjs` is checked by reading the producer, not by a test (F3). The live smoke sessions loaded this checkout's hooks module at session start in seven fresh smoke clones; none had abandoned runs, and none showed the notice, matching AC2.

| FR | Status | Evidence |
|----|--------|----------|
| FR1 | Pass | `$.clock.after(1, ...)` defers the run; `@SCN005` |
| FR2 | Pass | `hasUi` gate before `process.run`; `@SCN006` |
| FR3 | Pass | Only `code` runs with `leaseHeld: false`, each issue once; `@SCN002` (dedup not separately exercised, F3) |

---

## Task Completion

| Task | Description | Status | Notes |
|------|-------------|--------|-------|
| T001 | Abandoned-run notice helper | Complete | Kept module-private in `hooks/register.ts` rather than exported from `src/host-events.mjs` as design.md names (F1, info) |
| T002 | Background check at session start | Complete | |
| T003 | Implement the `feature.gherkin` scenarios | Complete | `hooks/register.test.ts` `@SCN001`-`@SCN006 #684` |
| T004 | Documentation | Complete | `README.md`; `CHANGELOG.md` bullet ending `(#684)` |

---

## Architecture Assessment

### SOLID Compliance

| Principle | Score (1-5) | Notes |
|-----------|-------------|-------|
| Single Responsibility | 4 | Two small private functions; they sit in the large hooks module beside unrelated handlers |
| Open/Closed | 5 | Consumes the existing `sdlc-status --json` `parallel.repository.inFlight` contract; status script unchanged |
| Liskov Substitution | 5 | Not applicable beyond host event types |
| Interface Segregation | 4 | Design named a `src/host-events.mjs` export; code keeps it private (F1) |
| Dependency Inversion | 4 | Status runs as a child process, so the hooks module imports no Node built-ins |

### Layer Separation

The hooks module stays Node-free and spawns `scripts/sdlc-status.mjs`, matching the hooks-module boundary in tech steering.

### Dependency Flow

Hooks module to status script through `--json` output only; the notice depends on `issue`, `kind` and `leaseHeld` of each in-flight entry.

---

## Security Assessment

- [x] Authentication: not applicable
- [x] Authorization: suggestion only; nothing resumes automatically
- [x] Input validation: status JSON parsed in try/catch; only numeric issues reach the toast and suggestion
- [x] Injection prevention: status runs with an argument array
- [x] Data protection: no data leaves the session

---

## Performance Assessment

- [x] Async patterns: the status run is deferred with `$.clock.after`, so session start is not delayed (FR1)
- [x] Caching: not needed; one status run per session start
- [x] Resource management: 60 s timeout on the status run
- [x] Query optimization: not applicable

---

## Test Coverage

### Scenario Coverage

| Scenario | Test | Status |
|----------|------|--------|
| SCN001 Abandoned run offered (terminal, desktop) | `hooks/register.test.ts` `@SCN001 #684` | Pass (carried `repository.plugin-tests`) |
| SCN002 Several abandoned runs share one toast | `@SCN002 #684` | Pass |
| SCN003 Nothing abandoned shows nothing | `@SCN003 #684` | Pass |
| SCN004 Status failure shows nothing | `@SCN004 #684` | Pass |
| SCN005 Startup is not delayed by the check | `@SCN005 #684` | Pass |
| SCN006 A headless session skips the check | `@SCN006 #684` | Pass |

### Test-Layer Findings

The project keeps only `bdd`. Every new test is a scenario implementation citing its `@SCN` tag; `repository.test-layers` passed (carried).

---

## Exercise Test Results

Live smoke against `Nunley-Media-Group/nmg-sdlc-smoke`, each interactive surface in a fresh clone running `claude --plugin-dir <this checkout>` in a detached tmux session. Records and transcripts are under `.nmg-sdlc/smoke/surfaces/`, all at head `f034b574`.

| Surface | Command | Result |
|---------|---------|--------|
| draft-issue | `/sdlc-draft-issue <provision.need>` | Passed; created smoke issue #438 (`greeting_camel_case`) |
| write-spec | `/sdlc-write-spec #438` | Passed; spec PR #439 merged, `spec-created` applied; chose Finished |
| onboard-project | `/sdlc-onboard-project` | Passed; already onboarded, delegated to upgrade, no changes |
| upgrade-project | `/sdlc-upgrade-project` | Passed; applied local items in the clone only (contribution gate v8, stage models, test layers, verification scope); trusted gate declined; nothing pushed; `spec-created` backfill added no labels |
| steering | `/sdlc-steering` | Passed; inspect only, no change |
| run-retro | `/sdlc-run-retro` | Passed; retrospective updated locally in the clone, not committed |
| execute | gate-run `/sdlc-execute #438` | Passed; PR #440 MERGED, `headRefOid` `d2fce78bb6f36767eae4f1865ca19e04a3dfce84`; issue #438 CLOSED |

### Notes

- **Provisioning**: fresh smoke issue #438, recorded in `.nmg-sdlc/smoke/provisioned.json` and delivered by the gate.
- **Permission block**: in the draft session, auto mode blocked the plan-named `gh issue create --title "Add greeting_camel_case library helper" --body-file <session scratchpad>/issue-body.md --label enhancement --milestone v3`. The exact command was run in the same session with the `!` prefix inside the smoke clone, as `project-smoke.md` directs. This was a permission block, not an nmg-sdlc defect.
- **Smoke project observation (out of scope)**: the steering session noted that the smoke repo's tech snippet names pytest, pytest-bdd and Ruff but registers no validations for them. Not an nmg-sdlc defect.
- **Session-start notice**: no smoke clone had abandoned runs, and no session showed the notice.
- **Cleanup**: all tmux sessions killed and all scratch clones removed.

---

## Steering Doc Verification Gates

| Gate | Tier | Status | Duration | Evidence |
|------|------|--------|----------|----------|
| `repository.tests` | change, selected (1 test) | Pass (carried) | 7.1 s at `c4473b33`; no new run | carried from `c4473b33`; `plugin-commands.test.mjs` exited 0; coverage held |
| `repository.plugin-tests` | change | Pass (carried) | 4.6 s at `c4473b33`; no new run | carried from `c4473b33`; `claude plugin test .` exited 0 |
| `repository.contract-tests` | change | Pass (carried) | 3.1 s at `c4473b33`; no new run | carried from `c4473b33`; exited 0 |
| `repository.test-layers` | change | Pass (carried) | 0.1 s at `c4473b33`; no new run | carried from `c4473b33`; exited 0 |
| `repository.plugin-surface` | change | Pass (carried) | 1.7 s at `c4473b33`; no new run | carried from `c4473b33`; exited 0 |
| `repository.current-specs` | change | Pass (carried) | 0.2 s at `c4473b33`; no new run | carried from `c4473b33`; exited 0 |
| `repository.version` | change | Pass | 0.1 s | ran at `f034b574`; exited 0 (4.45.0) |
| `repository.nmg-sdlc-smoke` | always, surface-scoped | Pass | 854.3 s | Seven surfaces exercised at `f034b574`; #438 delivered by PR #440, `headRefOid` `d2fce78b`, MERGED; issue CLOSED |
| `repository.skill-inventory-tests`, `repository.skill-inventory`, `repository.skill-inventory-fresh` | change | Skipped | n/a | not applicable: no workflow, agent, reference or audit file changed |
| `*.full` validations (9) | full | Skipped before merge | n/a | full tier, run by `/sdlc-verify-full` |

Carried results ran at `c4473b33`, the reviewed head. Only the version step changed since, which never counts as a change.

---

## Fixes Applied

None in the gate phase.

---

## Remaining Issues

### Low Priority

- **F1** (info): design.md and T001 name an `abandonedRunsNotice` export in `src/host-events.mjs`; the code keeps it private in `hooks/register.ts`, like the #683 helpers. Behaviour is the same. The owner may amend design.md and tasks.md.
- **F2** (info): `offerAbandonedRuns` suggests whenever the status run answers (up to 60 s) without checking whether a turn has started, and relies on host suppression (DP4).
- **F3** (info): every #684 scenario stubs the status answer; duplicate-issue dedup and the timeout/throw path have no dedicated scenario.

---

## Positive Observations

- Startup is never blocked: the check is deferred and every failure is silent.
- The notice reuses the existing status contract with no change to `sdlc-status.mjs`.
- The live smoke showed no false notice across seven fresh sessions.

---

## Recommendations Summary

### Before PR (Must)

None.

### Short Term (Should)

- Amend design.md and tasks.md to record where the helper lives (F1).

### Long Term (Could)

- Add a scenario for duplicate in-flight entries and for a thrown status run (F3).

---

## Files Reviewed

| File | Changes |
|------|---------|
| `hooks/register.ts` | session.start check, notice helper |
| `hooks/register.test.ts` | `@SCN001`-`@SCN006 #684` |
| `README.md` | session-start notice documented |
| `CHANGELOG.md` | `[4.45.0]` bullet ending `(#684)` |
| `VERSION`, `package.json`, `.claude-plugin/plugin.json` | 4.45.0 |

---

## Recommendation

**Ready for PR.** Every applicable pre-merge validation passed or was carried at the exact queue head `f034b574`, coverage is complete, and the live smoke delivered a fresh issue end to end. Three info notes remain.
