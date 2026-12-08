# Verification Report: Show a band above the prompt while nmg-sdlc is waiting on this session

**Date**: 2026-12-08
**Issue**: #688
**Reviewer**: Claude Code (nmg-sdlc verify worker)
**Scope**: Implementation verification against spec

**Verification head**: 24bb04e0d3f9bb9fd1224993b1d83d52f8ffcef3

---

## Executive Summary

The review of this source (head `23dd53bf702965e856a095b8671d758106dfbb07`, full mode) passed with three `info` notes and no finding above `info`. The only commit since that review is the delivery version step (`24bb04e` "feat: deliver issue #688": `VERSION`, `package.json`, `.claude-plugin/plugin.json`, `CHANGELOG.md`). The gate ran once, at the queue head `24bb04e0d3f9bb9fd1224993b1d83d52f8ffcef3`, through `sdlc-verify-steering.mjs` at the `pre-merge` tier. Every applicable required validation passed, and coverage is complete (20 declared, 20 recorded). No selection rejection.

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
**Total Issues**: 3 (all `info`; no change required)

---

## Issue Scope

- Active issue: #688
- Spec: `specs/688-show-a-band-above-the-prompt-while-nmg-sdlc-is-waiting-on-this-session`
- Manifest: `implicit single issue`
- Resolver status: `implicit_single_issue`
- Delivery: AC [AC1, AC2, AC3]; FR [FR1–FR7]; tasks [T001–T004]; scenarios [SCN001–SCN008]
- Regression: AC []; FR []; scenarios []

<!-- nmg-sdlc-issue-scope: {"issueNumber":688,"specPath":"specs/688-show-a-band-above-the-prompt-while-nmg-sdlc-is-waiting-on-this-session","status":"implicit_single_issue","delivery":{"acceptanceCriteria":["AC1","AC2","AC3"],"functionalRequirements":["FR1","FR2","FR3","FR4","FR5","FR6","FR7"],"tasks":["T001","T002","T003","T004"],"scenarios":["SCN001","SCN002","SCN003","SCN004","SCN005","SCN006","SCN007","SCN008"]},"regression":{"acceptanceCriteria":[],"functionalRequirements":[],"scenarios":[]}} -->

## Delivery Validation

- Local verification: Pass
- PR evidence: Not required

---

## Deterministic Steering Artifact and Ceiling

- Artifact: `.nmg-sdlc/verification/688.json`, identity head `24bb04e0d3f9bb9fd1224993b1d83d52f8ffcef3`, clean tree, tier `pre-merge`.
- Ceiling: none. Coverage: `declared: 20`, `recorded: 20`, `complete: true`, no missing, duplicate or unknown results.
- Gate run: started 2026-12-08T04:19:33Z, duration 803,519 ms (about 13.4 min, almost all of it the smoke delivery).
- Selection: `selected` (model opus, effort medium, reused from the stored selection at this head). Tests: `scripts/__tests__/waiting-band.test.mjs`, `scripts/__tests__/plugin-commands.test.mjs`. Surfaces: `draft-issue`, `write-spec`, `onboard-project`, `upgrade-project`, `steering`, `run-retro`, `execute`, `plugin-host`. Fallback paths named to the call: `hooks/register.test.ts`, `hooks/register.ts`, `src/host-events.d.mts`. Rejection: none.

---

## Acceptance Criteria Verification

These verdicts come from the review record `.nmg-sdlc/verification/688-review.json` (head `23dd53b`). Every criterion was tested through the real entry point. No criterion's tests mock the path under test.

| AC | Description | Status | Evidence |
|----|-------------|--------|----------|
| AC1 | A held execute report is named in the band above the prompt | Pass (real entry point) | `hooks/register.ts` announceReport/heldReport/refreshBand and the AbovePrompt hook; `src/host-events.mjs` waitingBandLines; `hooks/register.test.ts` @SCN001 #688, run in `repository.plugin-tests` |
| AC2 | A pending write-spec continuation is named in the band, issues in publication order | Pass (real entry point) | `recordPublication` → `refreshBand`; @SCN002 #688 publishes through the real Bash hook |
| AC3 | Nothing waiting draws no row | Pass (real entry point) | The AbovePrompt hook returns `next(e)` when `bandLines` is empty; @SCN003 and @SCN008 #688 |

Functional requirements FR1–FR7, design paths DP1–DP4 and consumers CN1–CN4 all passed in the review. For details, see `.nmg-sdlc/verification/688-review.md`.

---

## Task Completion

| Task | Description | Status | Notes |
|------|-------------|--------|-------|
| T001 | Band lines | Complete | `src/host-events.mjs` waitingBandLines, `src/host-events.d.mts` declaration |
| T002 | Band state and render hook | Complete | `hooks/register.ts` |
| T003 | Implement the `feature.gherkin` scenarios | Complete | `hooks/register.test.ts` @SCN001–@SCN008 #688 |
| T004 | Documentation | Complete | `README.md` "Waiting band", `CHANGELOG.md` [Unreleased] bullet ending `(#688)` |

---

## Architecture Assessment

### SOLID Compliance

| Principle | Score (1-5) | Notes |
|-----------|-------------|-------|
| Single Responsibility | 5 | Text composition is in `src/host-events.mjs`, and state and redraw are in the hooks module |
| Open/Closed | 5 | Adds a render hook without changing the existing toasts or status line |
| Liskov Substitution | 5 | Not applicable beyond the hook contract, which is honoured (`next(e)` passthrough) |
| Interface Segregation | 5 | A single `waitingBandLines(input)` function |
| Dependency Inversion | 5 | The hooks module imports Node-free helpers only |

### Layer Separation

The hooks module imports no Node built-ins. The pure line builder lives in the shared Node-free helper module, as structure steering requires.

### Dependency Flow

`hooks/register.ts` → `src/host-events.mjs`. No reverse dependency.

---

## Security Assessment

- [x] Authentication: not applicable
- [x] Authorization: not applicable
- [x] Input validation: report fields are type-checked (positive safe-integer issue, non-empty string stage) before they are shown
- [x] Injection prevention: no shell or path use of report values
- [x] Data protection: no new data is persisted

## Performance Assessment

- [x] Async patterns: the redraw runs only on change (`refreshBand` compares the joined lines)
- [x] Caching: the report read is cached per sequence number
- [x] Resource management: no new timers. The band refreshes from the existing tick and lifecycle points
- [x] Query optimization: not applicable

---

## Test Coverage

### Scenario Coverage

| AC | Scenario | Implementation | Status |
|----|----------|----------------|--------|
| AC1 | `@SCN001` | `hooks/register.test.ts` | Implemented |
| AC2 | `@SCN002` | `hooks/register.test.ts` | Implemented |
| AC3 | `@SCN003` | `hooks/register.test.ts` | Implemented |
| FR3 | `@SCN004` | `hooks/register.test.ts` | Implemented |
| FR2 | `@SCN005` | `hooks/register.test.ts` | Implemented |
| FR1 | `@SCN006` | `hooks/register.test.ts` | Implemented |
| FR5 | `@SCN007` | `hooks/register.test.ts` | Implemented |
| FR6 | `@SCN008` | `hooks/register.test.ts` | Implemented |

### Test-Layer Findings

Kept test types: `bdd`.

- Duplicate: none blocking. `scripts/__tests__/waiting-band.test.mjs` cites @SCN001–@SCN004 at the pure-function level so that the Jest per-test coverage proof reaches `src/host-events.mjs`. This is review finding F1 (info), it follows the #686 precedent, and `repository.test-layers` passed.
- Non-kept type: none
- Justified: `scripts/__tests__/waiting-band.test.mjs` (`bdd`): it is the coverage carrier for the Bun-only scenarios

---

## Steering Doc Verification Gates

These are the pre-merge results at head `24bb04e0d3f9bb9fd1224993b1d83d52f8ffcef3`. A *carried* result passed at an earlier clean head, and nothing it depends on changed since then. The only change since is the version step, which the gate does not count.

| Gate | Tier / selection | Status | Evidence |
|------|------------------|--------|----------|
| `repository.tests` | change, selected (2 tests: `waiting-band.test.mjs`, `plugin-commands.test.mjs`) + per-test coverage | Pass (carried from `23dd53bf702965e856a095b8671d758106dfbb07`, run 2026-12-08T03:42:52Z, 14,392 ms) | command exited 0; log `.nmg-sdlc/verification/688/repository.tests.log` |
| `repository.plugin-tests` | change, `changed_paths` | Pass (carried from `ca23dd3e621432c4559b82d767e72a921710718a`, run 2026-12-08T03:40:01Z) | `claude plugin test .` exited 0 (213 pass, 0 fail); log `repository.plugin-tests.log` |
| `repository.nmg-sdlc-smoke` | change, surfaces | Pass (ran at this head, 716,532 ms) | Exercised draft-issue, write-spec, onboard-project, upgrade-project, steering, run-retro and execute. The smoke run delivered smoke #450: PR #452 merged (head `dac91c1c7e10a7479c3982c06a9e6aaf1a359706`), and the issue is CLOSED |
| `repository.contract-tests` | always | Pass (carried from `23dd53b…`, 3,097 ms) | command exited 0 |
| `repository.test-layers` | always | Pass (carried from `23dd53b…`, 89 ms) | command exited 0 |
| `repository.plugin-surface` | always | Pass (carried from `23dd53b…`, 919 ms) | command exited 0 |
| `repository.current-specs` | always | Pass (carried from `23dd53b…`, 213 ms) | command exited 0 |
| `repository.version` | always (`preparedBy: verify`) | Pass (ran at this head, 100 ms) | `check-version-bump.mjs` exited 0 |
| `*.full`, skill-inventory validations | full tier / not applicable | Skipped | The full tier is not run before merge. Skill inventory is not applicable (no workflow, agent or reference changed) |

**Gate Summary**: 8/8 applicable gates passed, 0 failed, 0 incomplete (12 skipped as not applicable or full tier).

### Real Smoke Lifecycle Evidence

- The smoke issue was provisioned fresh because `draft-issue` and `write-spec` were selected. The previous record (#311) was CLOSED.
  - `/sdlc-draft-issue` created smoke #450, "Add greeting_dot_case library helper" (enhancement, milestone v3).
  - `/sdlc-write-spec #450` published the spec through PR #451 ("docs: approve spec for #450", merged), and #450 now carries `spec-created`.
- `/sdlc-onboard-project` took its already-initialized path, delegated to upgrade, and made no changes.
- `/sdlc-steering` registered three validations in the clone's manifest. Apply and validate returned `ok: true`. Nothing was pushed.
- `/sdlc-run-retro` wrote `steering/retrospective.md` and the state file in the clone. Nothing was pushed.
- `/sdlc-upgrade-project` created `steering/sdlc-models.json` and recorded kept types `bdd, unit`. I declined verification-scope and trusted-gate to keep the work small. The spec-created backfill labelled nothing new.
- Surface records and full-session transcripts are in `.nmg-sdlc/smoke/surfaces/`, each bound to head `24bb04e0d3f9bb9fd1224993b1d83d52f8ffcef3`.
- Permission blocks: Claude Code's auto mode blocked one helper command in each of two smoke sessions. In both cases the command was named by the plan I had approved. I ran it with the `!` prefix in the same session, inside the smoke clone, as `project-smoke.md` section 8 directs:
  - draft-issue: `gh issue create --title "Add greeting_dot_case library helper" --body-file <session scratchpad>/dot_case_body.md --label enhancement --milestone v3`
  - upgrade-project: `node <checkout>/scripts/sdlc-upgrade.mjs apply --root . --approve "sdlc-models,test-layers:3b6cb0bc…7cad" --kept bdd,unit`
- Classification: no nmg-sdlc defect was found. These are permission-classifier blocks, not workflow failures.

---

## Fixes Applied

None. The review of this source closed with no finding above `info`, and the gate phase does not edit source.

## Remaining Issues

### Critical Issues
None.

### High Priority
None.

### Medium Priority
None.

### Low Priority
- **F1** (info, test-quality): `scripts/__tests__/waiting-band.test.mjs` cites @SCN001–@SCN004 a second time at the pure-function level, to serve as a coverage carrier. No change required.
- **F2** (info, failure-paths): no scenario mounts the band across a submitted or failed write-spec Continue. DP4 rests on reading `submitContinuation`.
- **F3** (info, acceptance): the band was proven through the claude-code test kit mount of the AbovePrompt hook. No live TUI observation of the band was recorded, and the smoke surfaces do not assert it.

---

## Positive Observations

- The band redraws only on change and yields to surveys.
- The existing toasts and status line are untouched.
- Unreadable or partial reports degrade to the short line.

## Recommendations Summary

### Before PR (Must)
- None.

### Short Term (Should)
- None.

### Long Term (Could)
- [ ] Add a scenario that keeps the band mounted across a write-spec Continue submit and its failure (F2).

---

## Files Reviewed

| File | Issues | Notes |
|------|--------|-------|
| `hooks/register.ts` | 0 | Band state, refreshBand, AbovePrompt hook |
| `src/host-events.mjs` | 0 | waitingBandLines |
| `src/host-events.d.mts` | 0 | Declaration |
| `hooks/register.test.ts` | 0 | @SCN001–@SCN008 #688 |
| `scripts/__tests__/waiting-band.test.mjs` | 1 (info) | F1 |
| `README.md`, `CHANGELOG.md` | 0 | Documentation and citation |
| `VERSION`, `package.json`, `.claude-plugin/plugin.json` | 0 | Version step at the queue head |

---

## Recommendation

**Ready for PR**

The review passed, and every applicable pre-merge validation passed at `24bb04e0d3f9bb9fd1224993b1d83d52f8ffcef3`. That includes a live smoke delivery: smoke #450 was merged through PR #452 and closed.
