# Verification Report: Rerun only the checks a small fix can affect after a passed gate

**Date**: 2026-12-09
**Issue**: #778
**Reviewer**: Claude (nmg-sdlc verify worker, gate phase)
**Scope**: Pre-merge gate at the merge-queue head, after a passed review

**Verification head**: 5bef0bf941f02a039e5107d95dc240d941c59199

---

## Executive Summary

| Category | Score (1-5) |
|----------|-------------|
| Spec Compliance | 5 |
| Architecture (SOLID) | 4 |
| Security | 5 |
| Performance | 5 |
| Testability | 5 |
| Error Handling | 4 |
| **Overall** | 4.7 |

### Implementation Status: Pass
**Total Issues**: 0 blocking, 0 major, 0 minor; 8 info notes (F17, F21-F26 and the note below), none requiring a change.

The review of this source closed as passed at `def04c4271e4e19a79d0572b4fb78f64c910f5e9` (full review, four lenses complete, no finding above `info`). Since then the branch integrated `main` (#793 among others) and delivery prepared version 4.61.0 (`5bef0bf`). This gate ran the registered pre-merge validations once at `5bef0bf`: every required applicable validation passed, coverage of declared results is complete (20 declared, 20 recorded), and no selection rejection or ceiling was recorded.

---

## Issue Scope

- Active issue: #778
- Spec: `specs/778-rerun-only-the-checks-a-small-fix-can-affect-after-a-passed-gate`
- Manifest: implicit single issue
- Resolver status: `implicit_single_issue`
- Delivery: AC [AC1-AC7]; FR [FR1-FR4]; tasks [T001-T006]; scenarios [SCN001-SCN008]
- Regression: none

<!-- nmg-sdlc-issue-scope: {"issueNumber":778,"specPath":"specs/778-rerun-only-the-checks-a-small-fix-can-affect-after-a-passed-gate","status":"implicit_single_issue","delivery":{"acceptanceCriteria":["AC1","AC2","AC3","AC4","AC5","AC6","AC7"],"functionalRequirements":["FR1","FR2","FR3","FR4"],"tasks":["T001","T002","T003","T004","T005","T006"],"scenarios":["SCN001","SCN002","SCN003","SCN004","SCN005","SCN006","SCN007","SCN008"]},"regression":{"acceptanceCriteria":[],"functionalRequirements":[],"scenarios":[]}} -->

## Delivery Validation

- Local verification: Pass
- PR evidence: Not required

---

## Deterministic Steering Artifact and Ceiling

- Artifact: `.nmg-sdlc/verification/778.json`, identity head `5bef0bf941f02a039e5107d95dc240d941c59199`, tier `pre-merge`, started 2026-12-09T07:56:02Z, duration 979.4 s.
- Coverage: `declared: 20`, `recorded: 20`, `complete: true`; no missing, duplicate or unknown results.
- Ceiling: none.
- Selection: `selected` by the `gate:selection` call (`claude:opus`, effort `medium`), reused from the stored selection for this head (prompt fragments `plugin.gate.selection`, `project.selection`; no guidance supplied; 1 attempt; no rejection). 22 changed paths; fallback paths `scripts/jest-child-process-probe.cjs`, `scripts/jest-resolve-probe.cjs`, `steering/manifest.json` were named to the call.
  - Tests: `scripts/__tests__/gate-test-reuse.test.mjs`, `repository-surfaces.test.mjs`, `test-selection-gate.test.mjs`, `jest-per-test-coverage.test.mjs`, `coverage-report-v2.test.mjs`.
  - Surfaces (all required and selected): `execute`, `shared-references`, `project-steering`.
  - Changed-line coverage: 553 changed executable lines, 553 hit, 0 uncovered.

---

## Acceptance Criteria Verification

From the passed review record `.nmg-sdlc/verification/778-review.json` (head `def04c4`). No criterion's tests mock the path under test (`mockedEntryPoints: []`); every scenario drives `runSteeringValidations` against a real temporary git repository, stubbing only the Claude selection call.

| AC | Description | Status | Exercised | Evidence |
|----|-------------|--------|-----------|----------|
| AC1 | A fallback path repeats only what depends on it | Pass | real entry point | `carriable` checks only the validation's own dependencies (`src/sdlc-verification-runtime.mjs`); @SCN001 in `scripts/__tests__/gate-test-reuse.test.mjs` |
| AC2 | A validation that declares nothing still runs | Pass | real entry point | `dependsOn` true for every counted path when nothing is declared; @SCN002 |
| AC3 | Selected tests and their coverage are reused when the fix cannot affect them | Pass | real entry point | `planTestReuse` (`src/sdlc-test-reuse.mjs`), runtime reuse/merge of coverage; @SCN003 |
| AC4 | Doubt means run | Pass | real entry point | doubt reasons (record mismatch, unchecked earlier selection, uncarried earlier validation, configuration change, unknown dependencies); @SCN004 |
| AC5 | The changed-line decision is as strict as a full run | Pass | real entry point | reused lines dropped for files changed since; non-blank rule for files only reused tests cover; @SCN005 |
| AC6 | Failed and incomplete results are never reused | Pass | real entry point | record removed at run start and on error; written only after a checked, unrejected, all-passed clean gate; @SCN006 |
| AC7 | The reuse is visible before and after the run | Pass | real entry point | `selectionPreview` / `explainSelection` name reused and rerun tests (`src/sdlc-selection-explanation.mjs`); @SCN008 |

Functional requirements FR1-FR4: Pass (FR3 `--fresh true` and full tier reuse nothing, @SCN007; FR4 documented in `references/steering-schema.md` "Reuse across heads"). Design paths DP1-DP6, consumers CONSUMER-1..6, and integrated merged specs #781 and #788: Pass.

---

## Task Completion

| Task | Description | Status |
|------|-------------|--------|
| T001 | Carry each validation by its own declared dependencies | Complete |
| T002 | Record per-test coverage and plan which selected tests run again | Complete |
| T003 | Run only the planned tests and merge the reused coverage | Complete |
| T004 | Show the reuse in the preview, the explanation and the artifact | Complete |
| T005 | Document the reuse rules | Complete |
| T006 | Implement the `feature.gherkin` scenarios | Complete |

---

## Architecture Assessment

Scores come from the four review lenses (acceptance, failure-paths, test-quality, correctness: all `complete`).

- **SOLID (4)**: reuse planning lives in its own module (`src/sdlc-test-reuse.mjs`), the runtime only consumes the plan; the probes are isolated Jest setup/resolver files. The runtime remains a large module.
- **Security (5)**: no new external input beyond repository-relative paths; record reads are size-capped (32 MiB) and shape-validated; repository paths with backslashes or under `.git` mark dependencies unknown.
- **Performance (5)**: the change's purpose; reuse skips unaffected selected tests and their coverage, and carries validations per their declared dependencies.
- **Testability (5)**: @SCN001-@SCN008 exercise the real runner and a project-style coverage program in temp git repositories.
- **Error handling (4)**: every doubt falls toward rerunning; recording fails closed. Info notes F22/F23 describe a narrow form difference (synchronous throw instead of rejection when the mark cannot be written) and an unrecorded relative Buffer symlink target; neither makes reuse unsafe in practice.

---

## Test Coverage

### Scenario Coverage

| AC | Scenario | Implementation | Status |
|----|----------|----------------|--------|
| AC1 | `@SCN001` | `scripts/__tests__/gate-test-reuse.test.mjs` | Implemented |
| AC2 | `@SCN002` | `scripts/__tests__/gate-test-reuse.test.mjs` | Implemented |
| AC3 | `@SCN003` | `scripts/__tests__/gate-test-reuse.test.mjs` | Implemented |
| AC4 | `@SCN004` | `scripts/__tests__/gate-test-reuse.test.mjs` | Implemented |
| AC5 | `@SCN005` | `scripts/__tests__/gate-test-reuse.test.mjs` | Implemented |
| AC6 | `@SCN006` | `scripts/__tests__/gate-test-reuse.test.mjs` | Implemented |
| FR3 | `@SCN007` | `scripts/__tests__/gate-test-reuse.test.mjs` | Implemented |
| AC7 | `@SCN008` | `scripts/__tests__/gate-test-reuse.test.mjs` | Implemented |

### Test-Layer Findings

Kept test types: `bdd`.

- Duplicate: none
- Non-kept type: none (`repository.test-layers` passed)
- Justified: none

- Test execution: Pass

---

## Exercise Test Results

Live exercise of the selected `execute` surface ran through the registered smoke gate (below). Provisioning for it, required because the previously recorded smoke issue #473 was already delivered and closed, drove the real interactive commands in a detached tmux `claude --plugin-dir <this checkout>` session against a fresh clone of `Nunley-Media-Group/nmg-sdlc-smoke`:

| Command | Result |
|---------|--------|
| `/sdlc-draft-issue <provision.need>` | Plan approved for one small issue (`greeting_morse` helper); issue #476 created (enhancement, milestone v3) |
| `/sdlc-write-spec #476` | Spec plan approved; spec PR #477 `docs: approve spec for #476` merged; #476 labelled `spec-created`; `Finished` chosen at the next-spec question |

Permission block recorded per `steering/snippets/project-smoke.md` section 8: auto mode in the smoke session blocked the approved plan's own issue-create command. That exact command was run in the same session with the `!` prefix inside the smoke clone, targeting only `Nunley-Media-Group/nmg-sdlc-smoke`:

```
gh api repos/{owner}/{repo}/issues --method POST -f "title=Add greeting_morse library helper" -F body=@<draft body file> -f "labels[]=enhancement" -F milestone=1 --jq '{number, url: .html_url, labels: [.labels[].name], milestone: .milestone.title}'
```

The workflow then continued from its output. This is a host permission behaviour, not an nmg-sdlc defect. The tmux session and clone were removed and `.nmg-sdlc/smoke/provisioned.json` records issue 476.

---

## Steering Doc Verification Gates

Results of `sdlc-verify-steering.mjs` (pre-merge tier) at `5bef0bf`. "Carried" results passed at the clean ancestor `dda57f81dc8a4e2de97774cafc2a9366257f60c9` (implement, generated 2026-12-09T07:40:41Z) and were carried because nothing they depend on changed since (only the version step: `VERSION`, `package.json`, `.claude-plugin/plugin.json`, `CHANGELOG.md`).

| Validation | Tier | Selection | Status | Duration / provenance | Evidence |
|------------|------|-----------|--------|----------------------|----------|
| `repository.tests` | change | `claude:opus`, selected, 5 tests | Pass (carried) | carried from `dda57f8` | 5 suites, 254 tests passed at `dda57f8`; changed-line coverage 553/553 at this head |
| `repository.contract-tests` | change | - | Pass (carried) | carried from `dda57f8` | 22 suites, 140 tests passed |
| `repository.test-layers` | change | - | Pass (carried) | carried from `dda57f8` | `{"ok": true, "violations": []}` |
| `repository.plugin-surface` | change | - | Pass (carried) | carried from `dda57f8` | `claude plugin validate passed`; surface validation passed |
| `repository.current-specs` | change | - | Pass (carried) | carried from `dda57f8` | 213 genuine issue specs verified |
| `repository.skill-inventory-tests` | change | - | Pass (carried) | carried from `dda57f8` | 31 tests passed |
| `repository.skill-inventory` | change | - | Pass (carried) | carried from `dda57f8` | clean, 91 items mapped |
| `repository.skill-inventory-fresh` | change | - | Pass (carried) | carried from `dda57f8` | baseline matches fresh scan |
| `repository.version` | change | - | Pass (ran) | 0.2 s | `version_bumped` 4.60.0 -> 4.61.0 |
| `repository.nmg-sdlc-smoke` | - | surface `execute` selected | Pass (ran) | 836.6 s | smoke #476 delivered: PR #478 MERGED at head `24286a1c9a2f8cbd42e121bb450c8ec429bef9ff`, issue #476 CLOSED; spec PR #477 merged before the run |
| `repository.plugin-tests` | change | - | Not applicable | - | no `hooks/**`, `src/host-events.mjs` or other declared path changed |
| `*.full` copies (tests, plugin-tests, smoke, test-layers, plugin-surface, current-specs, skill-inventory x3) | full | - | Skipped before merge | - | run by `/sdlc-verify-full` |

**Gate Summary**: 10/10 applicable required validations passed (8 carried, 2 ran), 0 failed, 0 incomplete.

---

## Fixes Applied

None in the gate phase.

## Remaining Issues

No blocking, major or minor issues. Info notes from the review, all accepted as recorded:

- F17, F25: whole-gate carries across doc/version-only changes are conservative about the reuse record (record dropped), never permissive about results beyond the #650 design.
- F21: git-ignored files a test reads are outside the diff the plan reads (same head model as #650, documented).
- F22, F23: probe edge forms (relative Buffer symlink target; synchronous throw on mark failure). Fail-closed holds.
- F24: directory copy/rename marks dependencies unknown, losing reuse only.
- F26: consuming projects whose `changed_paths` validations omit their toolchain files are now carried across a toolchain change (intended by AC1; CHANGELOG migration bullet; this repository's manifest declares its toolchain files).

---

## Recommendation

**Ready for PR / merge.** Every applicable required pre-merge validation passed at `5bef0bf941f02a039e5107d95dc240d941c59199`, the selection was accepted with full changed-line coverage, and the live `execute` smoke delivered a fresh smoke issue end to end.
