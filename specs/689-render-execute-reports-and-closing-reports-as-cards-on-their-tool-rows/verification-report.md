# Verification Report: Render execute reports and closing reports as cards on their tool rows

**Issue**: #689
**Verification head**: 36ee861f93052ce444424f6072aaedfe9499391b
**Date**: 2026-12-07

## Verification Report

### Implementation Status: Pass

### Executive Summary

The change adds `src/execute-report-cards.mjs`, a Node-free parser of `/sdlc-execute` report blocks and closing-report lines, and a ToolUse render hook in `hooks/register.ts` that draws one card per report and one closing card per delivered issue beneath the host's own tool row. `scripts/sdlc-closing-report.mjs` now re-exports `CLOSING_REPORT_LINE` from the shared module. The review (full mode, head 5f3e94fc) passed every acceptance criterion and functional requirement and raised one minor finding (F1: the hooks tests did not trigger on the new hooks-imported module). Commit 220b2a60 fixed it inside the files the finding named, so the review was not repeated. The pre-merge gate at the queue head passed every applicable required validation. Coverage of the selected tests is complete: 118 of 118 changed executable lines were hit.

### Issue Scope

- Active issue: #689
- Spec: `specs/689-render-execute-reports-and-closing-reports-as-cards-on-their-tool-rows`
- Manifest: implicit single issue
- Resolver status: `implicit_single_issue`
- Delivery: AC [AC1, AC2, AC3, AC4]; FR [FR1–FR6]; tasks [T001–T004]; scenarios [SCN001–SCN010]
- Regression: none

<!-- nmg-sdlc-issue-scope: {"issueNumber":689,"specPath":"specs/689-render-execute-reports-and-closing-reports-as-cards-on-their-tool-rows","status":"implicit_single_issue","delivery":{"acceptanceCriteria":["AC1","AC2","AC3","AC4"],"functionalRequirements":["FR1","FR2","FR3","FR4","FR5","FR6"],"tasks":["T001","T002","T003","T004"],"scenarios":["SCN001","SCN002","SCN003","SCN004","SCN005","SCN006","SCN007","SCN008","SCN009","SCN010"]},"regression":{"acceptanceCriteria":[],"functionalRequirements":[],"scenarios":[]}} -->

### Delivery Validation

- Local verification: Pass
- PR evidence: Not required

### Deterministic Steering Artifact and Ceiling

- Artifact: `.nmg-sdlc/verification/689.json`, identity head `36ee861f93052ce444424f6072aaedfe9499391b`, tier `pre-merge` (the `change` tier ran and the `full` tier was skipped).
- Coverage: declared 20, recorded 20, complete. None missing, duplicated or unknown.
- Ceiling: none. No selection rejection.
- Gate run: 910 s in total. Most of that time was the live smoke delivery.
- Selection: `selected` by `gate:selection` (claude opus, medium). The same stored selection was reused from the select run. It selected 4 tests:
  - `execute-report-cards.test.mjs`
  - `sdlc-closing-report.test.mjs`
  - `plugin-commands.test.mjs`
  - `repository-surfaces.test.mjs`
- Selected surfaces: draft-issue, write-spec, onboard-project, upgrade-project, steering, run-retro, execute, plugin-host and project-steering. They were all required because `hooks/register.ts` changed.

### Acceptance Criteria

All four criteria come from the review record. None of their tests mock the path under test, so `mockedEntryPoints` is empty.

- [x] AC1: Report card. `hooks/register.ts` `reportRows` draws the report title, gate and findings, non-passing count, check-in reason, budget row and decisions. The data comes from `reportEntry` in `src/execute-report-cards.mjs`. Exercised through the real ToolUse render hook (@SCN001).
- [x] AC2: Closing report card. The card shows the MERGED row, the criterion rows in two columns, validations that did not run, open related issues and parts that could not be read. The data comes from `closingEntry`. Exercised through the real hook (@SCN002, @SCN005).
- [x] AC3: Other rows unchanged. For a non-Bash row, another command, a running row, non-string output or output that parses to no cards, the hook returns `next(e)` unchanged (@SCN003).
- [x] AC4: Auto-decision lines stay in the host row and add no card (@SCN008, @SCN009).

Every functional requirement passed review:

- FR1: the host row is kept.
- FR2: the shared regex is a single Node-free definition, re-exported as the same object.
- FR3: gate and findings appear only together.
- FR4: cards appear in output order.
- FR5: parts that could not be read get their own rows.
- FR6: a non-passing row appears only when the count is known.

### Architecture Review

| Area | Score (1-5) |
|------|-------------|
| SOLID Principles | 5 |
| Security | 5 |
| Performance | 5 |
| Testability | 4 |
| Error Handling | 5 |

Average: 4.8. Testability is 4 because of info finding F3: no hooks scenario asserts the drawn "could not be read" row, and none asserts the relative order of report and closing cards. Commit 220b2a60 pinned the card order. The parser scenarios cover both cases at the data level.

### Test Coverage

| AC | Scenario | Implementation | Status |
|----|----------|----------------|--------|
| AC1 | `@SCN001`, `@SCN010` | `hooks/register.test.ts`, `scripts/__tests__/execute-report-cards.test.mjs` | Implemented |
| AC2 | `@SCN002`, `@SCN005`, `@SCN006` | `hooks/register.test.ts`, `scripts/__tests__/execute-report-cards.test.mjs` | Implemented |
| AC3 | `@SCN003`, `@SCN007` | `hooks/register.test.ts`, `scripts/__tests__/execute-report-cards.test.mjs` | Implemented |
| AC4 | `@SCN008`, `@SCN009` | `hooks/register.test.ts` | Implemented |

- `@SCN004` covers FR4, ordering and malformed blocks.
- Test-layer findings: none. The project keeps only `bdd`, and every added test implements a scenario. `repository.test-layers` passed.
- Test execution: Pass.

### Test Results

Results marked carried passed at head `220b2a60e217078c23483b6648f1b0784021f188` (generated 2026-12-08T04:55:10Z) and were carried to this head, because only the version step and CHANGELOG changed since. The durations shown for them are from that run.

| Validation | Tier | Selection | Result | Duration |
|------------|------|-----------|--------|----------|
| repository.tests | change | selected: 4 tests; coverage 118/118 changed lines hit, none uncovered | Pass (carried from 220b2a60) | 17.2 s |
| repository.plugin-tests | change | not opted in; triggered by `hooks/**` | Pass (carried from 220b2a60) | 14.2 s |
| repository.contract-tests | change | always | Pass (carried from 220b2a60) | 12.4 s |
| repository.test-layers | change | always | Pass (carried from 220b2a60) | 0.1 s |
| repository.plugin-surface | change | always | Pass (carried from 220b2a60) | 1.5 s |
| repository.current-specs | change | always | Pass (carried from 220b2a60) | 0.3 s |
| repository.version | change | always (`preparedBy: verify`) | Pass (ran at this head) | 0.2 s |
| repository.nmg-sdlc-smoke | change | surfaces: all 7 smoke surfaces | Pass (ran at this head) | 596.9 s |

Not applicable to this change: the `*.full` copies and the three skill-inventory validations, because no workflow, agent, reference or audit file changed.

### Live Smoke Lifecycle Evidence (repository.nmg-sdlc-smoke)

Each interactive surface was driven live in `claude --plugin-dir <this checkout>` inside a detached tmux session, against a fresh clone of `Nunley-Media-Group/nmg-sdlc-smoke`. Each surface has a record bound to head 36ee861f and a transcript under `.nmg-sdlc/smoke/surfaces/`.

- **draft-issue**: `/sdlc-draft-issue <provision.need>` created smoke issue #453, "Add greeting_path_case library helper".
  - Permission block: auto mode blocked the `gh issue create` that the approved plan names (ghCreateArgs) as "Undermining Oversight". Per `project-smoke.md`, that exact command was run in the same session with `!` inside the smoke clone: `gh issue create --title "Add greeting_path_case library helper" --body-file <scratchpad>/issue-body.md --label enhancement --milestone v3`.
- **write-spec**: `/sdlc-write-spec #453` published spec PR #454 (`docs: approve spec for #453`, MERGED). Issue #453 carries `spec-created`. Finished was chosen at the next-spec prompt.
- **onboard-project**: `/sdlc-onboard-project` detected an already-initialized project. "Delegate to upgrade" was chosen, the plan was approved, and nothing was written.
- **upgrade-project**: `/sdlc-upgrade-project` ran detect and the interview. Kept types were bdd and unit; trusted gate was "Conventions only"; scoped gate was configured; stage models were left absent. The plan was approved.
  - Permission block: auto mode blocked the plan-named full `sdlc-upgrade.mjs apply --root . --approve "test-layers:c87b0eca…,verification-scope:aa72a97a…,trusted-gate:59875b3c…" --kept bdd,unit --scope-proposal .nmg-sdlc/plans/verification-scope.json`. It was run with `!` in the same session inside the smoke clone and exited 0.
  - The workflow then finished its remaining steps locally. Nothing was committed or pushed.
- **steering**: `/sdlc-steering` inspected steering and reported it valid. "No change" was chosen, so the workflow ended without a plan.
- **run-retro**: `/sdlc-run-retro` planned an update to the retrospective for defect spec #219. The plan was approved and applied locally, and its checks passed. Nothing was committed.
- **execute**: the gate's provider delivered the provisioned issue #453 with `claude -p --plugin-dir <checkout> --model opus "/sdlc-execute #453"`. Closing PR #455 (headRefOid `3c6e7b3c0263618a4cc1e15d7b9a2a282eeec2ed`) is MERGED and issue #453 is CLOSED. The provider matched both against the invocation's pre-merge delivery proof.

The smoke clones and tmux sessions were removed. `.nmg-sdlc/smoke/provisioned.json` records issue #453, which is now delivered.

### Steering Doc Verification Gates

| Gate | Status | Evidence |
|------|--------|----------|
| Contract tests (selected) | Pass | repository.tests, carried, coverage complete |
| Hooks module tests | Pass | repository.plugin-tests (`claude plugin test .`), carried |
| Live smoke project | Pass | repository.nmg-sdlc-smoke; #453 delivered by PR #455 |
| Repository contract tests | Pass | repository.contract-tests, carried |
| Kept test layers | Pass | repository.test-layers, carried |
| Claude Code plugin surface | Pass | repository.plugin-surface, carried |
| Current specs | Pass | repository.current-specs, carried |
| Version moved | Pass | repository.version at 36ee861f |

**Gate Summary**: 8/8 passed, 0 failed, 0 incomplete

### Fixes Applied

| Severity | Category | Location | Issue | Fix | Routing |
|----------|----------|----------|-------|-----|---------|
| minor | consumers | `steering/manifest.json`, `steering/snippets/project-tech.md`, `README.md` | F1: `repository.plugin-tests` did not trigger on `src/execute-report-cards.mjs` | Implement added the module to the `changed_paths` trigger and to the module lists (commit 220b2a60). It also pinned the card order in `hooks/register.test.ts`. | direct (implement stage) |

### Remaining Issues

| Severity | Category | Location | Issue | Reason Not Fixed |
|----------|----------|----------|-------|------------------|
| info | acceptance | `hooks/register.ts` | F2: `isExecuteReportCommand` lives in the hooks module, not in `src/execute-report-cards.mjs` as `design.md` says. This is a recorded deviation, and the behavior matches the design. | Info only |
| info | test-quality | `hooks/register.test.ts` | F3: the drawn "could not be read" row is not asserted at the hook level. | Covered at the data level by @SCN005 |
| info | smoke | smoke session | Auto mode in the smoke sessions blocked two commands named by approved plans (`gh issue create` in draft-issue, `sdlc-upgrade.mjs apply` in upgrade-project). Both were run with `!` per steering. | This is a permission-classifier behavior, not a #689 defect |

### Recommendation

Ready for PR.
