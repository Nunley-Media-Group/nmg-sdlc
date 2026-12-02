# Verification Report: Show what the pre-merge gate will run before it runs

**Date**: 2026-12-02
**Issue**: #680
**Reviewer**: nmg-sdlc verify worker (gate phase)
**Scope**: Pre-merge gate at the merge-queue head, with the default branch integrated and the version prepared

**Verification head**: 7ddc2edf0094cb3666356f7f2229c7dbdf218988

---

## Executive Summary

The review of this source passed earlier (reviewed head `1cd2cc41f62402f0b4d4f95edc92c69fa926adbd`, mode `full`, no finding above `info`). The gate ran the registered pre-merge validations once at `7ddc2edf0094cb3666356f7f2229c7dbdf218988`. Every applicable required validation passed and coverage is complete.

| Category | Score (1-5) |
|----------|-------------|
| Spec Compliance | 5 |
| Architecture (SOLID) | 4 |
| Security | 5 |
| Performance | 4 |
| Testability | 5 |
| Error Handling | 4 |
| **Overall** | 4.5 |

### Implementation Status: Pass

**Total Issues**: 5 `info` notes from the review; none blocking, major or minor.

---

## Issue Scope

- Active issue: #680
- Spec: `specs/680-show-what-the-pre-merge-gate-will-run-before-it-runs`
- Manifest: implicit single issue
- Resolver status: `implicit_single_issue`
- Delivery: AC [AC1–AC8]; FR [FR1–FR6]; tasks [T001–T005]; scenarios [SCN001–SCN008]
- Regression: AC []; FR []; scenarios []

<!-- nmg-sdlc-issue-scope: {"issueNumber":680,"specPath":"specs/680-show-what-the-pre-merge-gate-will-run-before-it-runs","status":"implicit_single_issue","delivery":{"acceptanceCriteria":["AC1","AC2","AC3","AC4","AC5","AC6","AC7","AC8"],"functionalRequirements":["FR1","FR2","FR3","FR4","FR5","FR6"],"tasks":["T001","T002","T003","T004","T005"],"scenarios":["SCN001","SCN002","SCN003","SCN004","SCN005","SCN006","SCN007","SCN008"]},"regression":{"acceptanceCriteria":[],"functionalRequirements":[],"scenarios":[]}} -->

## Delivery Validation

- Local verification: Pass
- PR evidence: Not required

---

## Deterministic Steering Artifact and Ceiling

- Artifact: `.nmg-sdlc/verification/680.json` (schema 1, tier `pre-merge`)
- Identity: head `7ddc2edf0094cb3666356f7f2229c7dbdf218988`, steering `sha256:630a3cfa…`, spec `sha256:b48bd56b…`
- Ceiling: none
- Coverage: declared 6, recorded 6, complete `true`; no missing, duplicate or unknown results
- Started `2026-12-02T14:30:57.219Z`, duration 954068 ms (about 15.9 minutes)
- Selection: `mode: selected`, reason `selected`, model `opus` at `medium`, 3 tests, surfaces `execute`, `project-steering`, `script-assets` (all required); no rejection. The stored selection from `--mode select` was reused by the gate.

---

## Acceptance Criteria Verification

From the review record `.nmg-sdlc/verification/680-review.json` (reviewed head `1cd2cc4`). Every criterion is exercised through its real entry point. No criterion's tests mock the path under test.

| AC | Description | Status | Evidence |
|----|-------------|--------|----------|
| AC1 | Controller prints what the gate will run before dispatching it | Pass | `scripts/sdlc-execute.mjs` `runGatePreview` / `gatePreviewLines` (841–866), dispatch loop (1459–1471); @SCN001 in `scripts/__tests__/sdlc-execute-queue.test.mjs` |
| AC2 | Whole suite forced by non-code files is flagged | Pass | `src/sdlc-selection-explanation.mjs` `selectionPreview` `nonCodeWholeSuite`; @SCN002, @SCN004 |
| AC3 | A gate that would run nothing is warned about | Pass | `gatePreviewLines` empty branch; @SCN003, @SCN004 rows 4–5 |
| AC4 | Structured preview with per-validation reasons | Pass | `selectionPreview` / shared `validationReasons`; @SCN004 outline |
| AC5 | Fully carried gate is reported as carried, with no selection call | Pass | `src/sdlc-verification-runtime.mjs` fully-carried branch (657–668); @SCN005 in both test files |
| AC6 | Preview runs no validation, writes no artifact, and its selection is reused | Pass | @SCN006 in `scripts/__tests__/test-selection-gate.test.mjs` |
| AC7 | Preview failure never blocks the gate | Pass | `runGatePreview` failure path; @SCN007 outline |
| AC8 | `--mode preview` / `--mode select` CLI contract | Pass | `scripts/sdlc-verify-steering.mjs`; @SCN008 |

Functional requirements FR1–FR6 and design paths DP1–DP4 passed in the review, and so did every consumer row (`gatePreview` stage report, `--mode preview`, the `explanation` field in `--mode select` JSON and the docs that consume it, and the #658 spec amendment).

---

## Task Completion

| Task | Description | Status |
|------|-------------|--------|
| T001 | Structured selection preview | Complete |
| T002 | Preview mode in the runtime and CLI | Complete |
| T003 | Controller preview lines and stage report | Complete |
| T004 | Implement the `feature.gherkin` scenarios | Complete |
| T005 | Documentation | Complete |

---

## Architecture Assessment

Scores come from the review lenses.

| Area | Score | Notes |
|------|-------|-------|
| SOLID | 4 | Preview reasons are shared with the explanation text (`validationReasons`), so there is one source. The preview reuses the gate's prior/carry computation instead of duplicating it. |
| Security | 5 | No new input surface beyond a validated `--mode` value; the subprocess uses argument arrays. |
| Performance | 4 | The preview's selection call is cached and reused by the gate (one Claude call per gate run). A fully carried gate makes no selection call. |
| Testability | 5 | The scenarios drive `runExecute`, `runSteeringValidations` and the CLI `main` against temp projects. |
| Error Handling | 4 | A preview failure prints `gate preview unavailable` and the dispatch continues. See info notes F1–F4 on how visible and how precise the preview is. |

### Review notes (info only)

- F1: Under supervision, the preview reaches the supervising session only after the gate settles. The spec's Out of Scope excludes check-ins, so this is as specified.
- F2: When only some results are carried, the preview reports those validations as running. FR4 covers only a fully carried gate.
- F3: The structured preview does not show a selection rejection; the explanation text carries it.
- F4: The `gatePreviews` cache is keyed by head only.
- F5: The test citing #658 AC5 was replaced by the #680 @SCN008 select test, as the file header documents.

---

## Test Results

| Validation | Tier | Selection | Status | Duration | Notes |
|------------|------|-----------|--------|----------|-------|
| `repository.tests` | change | `claude:opus`, reason `selected`, 3 tests | Passed (carried) | carried; no new run | Carried from head `751901d2809126828d037a12a784effa8a5019e7` (generated 2026-12-02T03:17:06Z); nothing it depends on changed since. Selected: `sdlc-execute-queue.test.mjs`, `sdlc-execute.test.mjs`, `test-selection-gate.test.mjs`. Coverage: 127 of 127 changed executable lines hit, 0 uncovered. |
| `repository.plugin-tests` | change | none | Not applicable | — | No `hooks/**`, `src/host-events.mjs`, `src/execute-host.mjs`, `src/stage-models.mjs` or `src/*.d.mts` change |
| `repository.nmg-sdlc-smoke` | none | surface `execute` selected | Passed | 828771 ms | Real delivery of smoke issue #411 (below) |
| `repository.tests.full` | full | none | Skipped before merge | — | `/sdlc-verify-full` runs it on demand |
| `repository.plugin-tests.full` | full | none | Skipped before merge | — | `/sdlc-verify-full` runs it on demand |
| `repository.nmg-sdlc-smoke.full` | full | none | Skipped before merge | — | `/sdlc-verify-full` runs it on demand |

### Implement-stage checks (from the implement handoff, not rerun here)

- `npm --prefix scripts test`: exit 0 at `1cd2cc4` (2274 passed)
- `node scripts/verify-plugin-surface.mjs --root . --label repository` and `node scripts/check-test-layers.mjs --root .`: passed

---

## Real Smoke Lifecycle Evidence

- Selection: `execute` was the only smoke surface selected, so no interactive surface record was required. The recorded issues (#311 in the main checkout, #386 in another worktree) were closed, so a fresh issue was provisioned.
- Provisioning: in a fresh `--single-branch` clone of `Nunley-Media-Group/nmg-sdlc-smoke`, ran `/sdlc-draft-issue <provision.need>` in an interactive `claude --plugin-dir <this checkout>` session inside tmux. The plan proposed one issue, `greeting_octal`, which was approved.
  - Permission block: the session's auto mode blocked the plan-named `gh issue create` call (`[Destructive or Unwanted Actions]`). Per `steering/snippets/project-smoke.md` §8, the same command (with the plan's body written to a `--body-file`) was run with the `!` prefix in that session inside the smoke clone. It created issue #411.
  - `/sdlc-write-spec #411` published the spec (PR #412 `docs: approve spec for #411` merged; issue labelled `spec-created`). `Finished — stop writing specs` was chosen.
  - `.nmg-sdlc/smoke/provisioned.json` records issue 411. The tmux session and the clone were removed afterwards.
- Gate delivery: recorded the closing-PR baseline for #411 (none), then ran headless `/sdlc-execute #411` (session `a13de425-c498-4f46-b766-7673aac2f88c`) with `NMG_SDLC_SMOKE_OWNED=1`. Proof: issue #411 is `CLOSED`, and PR #413 is `MERGED` at `41952e996e08b03bb92b40dc46d35b07b9583692`, outside the baseline.

---

## Fixes Applied

None in the gate phase.

## Remaining Issues

None blocking. The info notes F1–F5 above are for possible follow-up.

## Recommendations

- Consider surfacing the gate preview to the supervising session before the gate settles (F1). Today the supervisor cannot act on a whole-suite or empty-gate warning before the gate runs.
- The smoke session's auto mode blocks `gh issue create` during `/sdlc-draft-issue`. A narrow permission allowance in the smoke harness would remove the manual `!` step.
