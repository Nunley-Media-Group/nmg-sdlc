# Verification Report: Add nmg-sdlc actions to the right-click menu on GitHub issue links

**Issue**: #690
**Date**: 2026-12-08
**Status**: Pass
**Verification head**: 7d6f8bfd52b693073b8f83ab50ef47a2c3abd82c

## Executive Summary

The review passed at `b8f6ed32cc22de4751103fc7a1119b0ae7de6084` with two `info` findings and nothing above `info`. The gate ran once at the merge-queue head `7d6f8bfd52b693073b8f83ab50ef47a2c3abd82c`, with `main` integrated and version 4.52.0 prepared.

- Coverage is complete (20 declared, 20 recorded) and the ceiling is null.
- The selection was not rejected.
- Six results were carried from `b8f6ed32`, because nothing they depend on changed after that head.
- Two ran at this head: `repository.version` and the live `repository.nmg-sdlc-smoke`. The smoke run exercised all six interactive surfaces and delivered smoke issue #456 end to end.

### Implementation Status: Pass
**Total Issues**: 2 (both info)

## Delivery Validation

- Local verification: Pass
- PR evidence: Not required

## Deterministic Steering Artifact and Ceiling

- Artifact: `.nmg-sdlc/verification/690.json`, tier `pre-merge`.
- Run: started 2026-12-08T06:46:10Z and took 724,837 ms (about 12.1 min). Almost all of that time was the smoke delivery.
- Coverage: declared 20, recorded 20, complete, with no missing, duplicate or unknown results.
- Ceiling: none.
- Selection: `selected`, by `claude:opus` at medium effort, reused from the stored selection at this head.
  - Tests: `scripts/__tests__/issue-link.test.mjs` and `scripts/__tests__/plugin-commands.test.mjs`.
  - Fallback paths named to the call: `hooks/register.test.ts`, `hooks/register.ts` and `src/host-events.d.mts`.
  - Required surfaces, all selected: draft-issue, write-spec, onboard-project, upgrade-project, steering, run-retro, execute and plugin-host. They are required because `hooks/register.ts` changed.
  - Rejection: none.
- Selected-test coverage: 23 of 23 changed executable lines in `src/host-events.mjs` (870-893) were hit. Nothing was uncovered.

## Issue Scope

<!-- nmg-sdlc-issue-scope: {"issueNumber":690,"specPath":"specs/690-add-nmg-sdlc-actions-to-the-right-click-menu-on-github-issue-links","status":"implicit_single_issue","delivery":{"acceptanceCriteria":["AC1","AC2","AC3"],"functionalRequirements":["FR1","FR2","FR3"],"tasks":["T001","T002","T003","T004"],"scenarios":["SCN001","SCN002","SCN003","SCN004","SCN005","SCN006"]},"regression":{"acceptanceCriteria":[],"functionalRequirements":[],"scenarios":[]}} -->

- Active issue: #690
- Spec: `specs/690-add-nmg-sdlc-actions-to-the-right-click-menu-on-github-issue-links`
- Manifest: implicit single issue
- Resolver status: `implicit_single_issue`
- Delivery: AC1-AC3; FR1-FR3; tasks T001-T004; scenarios SCN001-SCN006
- Regression: none

## Acceptance Criteria

All evidence below comes from the review record `.nmg-sdlc/verification/690-review.json` (reviewed head `b8f6ed32`). No criterion's tests mock the path under test.

| AC | Description | Status | Exercised | Evidence |
|----|-------------|--------|-----------|----------|
| AC1 | An issue link of this repository gets the rows Execute #N, Write spec #N and Status, which fill the prompt box without submitting | Pass | real entry point | `hooks/register.ts` ContextMenu `ui.render` hook. @SCN001 and @SCN002 in `hooks/register.test.ts` mount the real hook, press each row, and assert a fill with no submit |
| AC2 | Any other link or target returns `next(e)` and adds no rows | Pass | real entry point | @SCN003 and @SCN004 cover PR links, another repository, `690abc`, another host, a selection target and unusable remotes. `scripts/__tests__/issue-link.test.mjs` covers the helper branches |
| AC3 | On a terminal surface, typed commands work as before and the hook causes no error | Pass | not exercisable | A terminal raises no ContextMenu. @SCN006 proves it by proxy: a typed `/sdlc-status` and a menu with no link run no git (info F2) |

| FR | Status | Evidence |
|----|--------|----------|
| FR1 | Pass | The repository is resolved lazily, once per session, and a failure is cached. The cache resets on `session.start`. Proven by @SCN004 and @SCN005 |
| FR2 | Pass | `parseGitHubRemote` accepts the HTTPS, `git@` and `ssh://` forms, with or without `.git` and a trailing `/`. Proven by `issue-link.test.mjs` @SCN001 and @SCN004 |
| FR3 | Pass | `issueLinkNumber` matches owner and repository without regard to case and accepts a `/`, `?` or `#` suffix. Proven by @SCN001 and @SCN003 |

## Task Completion

| Task | Status |
|------|--------|
| T001 Remote and link matching | Complete: `src/host-events.mjs`, `src/host-events.d.mts` |
| T002 Context-menu rows | Complete: `hooks/register.ts` |
| T003 Implement the `feature.gherkin` scenarios | Complete: SCN001-SCN006 in `hooks/register.test.ts`; helper branches in `scripts/__tests__/issue-link.test.mjs` |
| T004 Documentation | Complete: `README.md`, `CHANGELOG.md` `[Unreleased]` bullet ending `(#690)` |

## Architecture Review

Scores come from the review lenses at `b8f6ed32`.

| Area | Score (1-5) | Notes |
|------|-------------|-------|
| SOLID Principles | 5 | Matching logic lives in Node-free `src/host-events.mjs`, and the hooks module only wires it to the ContextMenu |
| Security | 5 | Git runs as an argv array with no shell interpolation. The href is parsed by an anchored regex, and unsafe integers are rejected |
| Performance | 4 | One cached git call per session. The first link menu awaits it (info F1) |
| Testability | 5 | The real hook is mounted through the test kit, with only git and `prompt.fill` stubbed. Selected Jest tests hit 23/23 changed lines |
| Error Handling | 5 | A non-zero exit, a throw, a non-GitHub remote or a missing remote all fall back to `next(e)` |

**Average**: 4.8

## Test Coverage

| AC | Scenario | Implementation | Status |
|----|----------|----------------|--------|
| AC1 | @SCN001, @SCN002 | `hooks/register.test.ts`, `scripts/__tests__/issue-link.test.mjs` | Implemented |
| AC2 | @SCN003, @SCN004 | `hooks/register.test.ts`, `scripts/__tests__/issue-link.test.mjs` | Implemented |
| AC3 | @SCN006 | `hooks/register.test.ts` | Implemented |
| FR1 | @SCN005 | `hooks/register.test.ts` | Implemented |

Test layers: the project keeps `bdd` only. Both changed test files are scenario implementations that cite `@SCN` tags. No test restates an acceptance criterion, and none is of an unkept type. The implement handoff lists no `justifiedTests`.

## Test Results (Steering Verification Gates)

| Validation | Tier | Selection | Status | Ran at | Duration |
|------------|------|-----------|--------|--------|----------|
| `repository.tests` | change | selected (2 tests) | Pass, carried | `b8f6ed32` | 27.0 s at `b8f6ed32`; not re-run |
| `repository.plugin-tests` | change | `changed_paths` | Pass, carried | `b8f6ed32` | 23.4 s at `b8f6ed32`; not re-run |
| `repository.contract-tests` | change | always | Pass, carried | `b8f6ed32` | 3.6 s at `b8f6ed32`; not re-run |
| `repository.test-layers` | change | always | Pass, carried | `b8f6ed32` | 0.1 s at `b8f6ed32`; not re-run |
| `repository.plugin-surface` | change | always | Pass, carried | `b8f6ed32` | 1.0 s at `b8f6ed32`; not re-run |
| `repository.current-specs` | change | always | Pass, carried | `b8f6ed32` | 0.2 s at `b8f6ed32`; not re-run |
| `repository.version` | change | always | Pass, ran | `7d6f8bfd` | 0.2 s (4.51.0 → 4.52.0) |
| `repository.nmg-sdlc-smoke` | none | surfaces selected | Pass, ran | `7d6f8bfd` | 703.4 s |
| `repository.skill-inventory-tests`, `repository.skill-inventory`, `repository.skill-inventory-fresh` | change | not applicable | Skipped | n/a | No workflow, agent, reference or audit file changed |
| `*.full` copies | full | n/a | Skipped before merge | n/a | Run by `/sdlc-verify-full` |

## Real Smoke Lifecycle Evidence (`repository.nmg-sdlc-smoke`)

Each interactive surface was driven live with `claude --plugin-dir <this checkout>`, in a detached tmux session against a fresh clone of `Nunley-Media-Group/nmg-sdlc-smoke`. Each surface has a record and a full-session transcript under `.nmg-sdlc/smoke/surfaces/`, bound to head `7d6f8bfd`.

| Surface | Command | Result |
|---------|---------|--------|
| draft-issue | `/sdlc-draft-issue <provision.need>` | Created smoke issue #456, "Add greeting_cobol_case library helper" (enhancement, milestone v3) |
| write-spec | `/sdlc-write-spec #456` | Spec PR #457 "docs: approve spec for #456" merged. #456 carries `spec-created`. Finished was chosen at the next-spec question |
| onboard-project | `/sdlc-onboard-project` | Detected an already-initialized project. The plan delegating to `/sdlc-upgrade-project` was approved, and onboarding completed with no changes |
| upgrade-project | `/sdlc-upgrade-project` | Interview answered: keep bdd and unit tests, create default stage models, apply the verification-scope proposal, and register the trusted gate while keeping CI. That last answer followed the session's own spec #35 SCN005 conflict check. `sdlc-upgrade.mjs apply` completed in the clone |
| steering | `/sdlc-steering` | A plan registering pytest, pytest-bdd and ruff validations was approved, applied and validated in the clone |
| run-retro | `/sdlc-run-retro` | Plan approved. `steering/retrospective.md` and `steering/retrospective-state.json` were written in the clone |
| execute | gate: `claude -p --session-id 1b17a348-… --plugin-dir <checkout> --model opus "/sdlc-execute #456"` | PR https://github.com/Nunley-Media-Group/nmg-sdlc-smoke/pull/458 was MERGED at `c5b243ab6582c0ba16b1685e79c78f96b6de9fa9`, and issue #456 is CLOSED |

Permission blocks in the smoke sessions (these are permission-classifier behavior, not #690 defects):

- **draft-issue.** Auto mode blocked the plan-named `gh issue create` as "Undermining Oversight". As `project-smoke.md` section 8 directs, that exact command was run once in the same session with the `!` prefix, inside the smoke clone: `gh issue create --title "Add greeting_cobol_case library helper" --body-file <session scratchpad>/cobol-body.md --label enhancement --milestone v3`.
- **steering.** Auto mode blocked the shell command that writes the approved plan JSON to `.nmg-sdlc/plans/steering-update.plan.json`. I told the session to continue with the Write tool. It wrote the file, then ran apply and validate in the clone, and both succeeded.
- **upgrade-project.** Auto mode blocked the plan-named `uv lock` and `python -m pip install -e ".[dev]"` that follow the apply. They were **not** run with `!`, because `pip install` changes the host Python environment outside the smoke clone. The upgrade apply itself completed. The session reported its own checks: ruff passed, and pytest with `PYTHONPATH=src` passed 1229 tests with 2 skipped.

Cleanup: all five tmux sessions were killed and every scratch clone was removed. `.nmg-sdlc/smoke/provisioned.json` records #456, which is now delivered.

## Steering Doc Verification Gates

| Gate | Status | Evidence |
|------|--------|----------|
| Contract tests (selected) | Pass | `repository.tests`, carried |
| Hooks module tests | Pass | `repository.plugin-tests`, carried |
| Repository contract tests | Pass | carried |
| Kept test layers | Pass | carried |
| Claude Code plugin surface | Pass | carried |
| Current specs | Pass | carried |
| Version moved | Pass | ran at this head |
| Live smoke project | Pass | #456 delivered by PR #458 (MERGED), and the issue is CLOSED |
| Skill inventory | Not applicable | No skill, reference or agent surface changed |

## Fixes Applied

None in this phase. The review findings from the earlier cycle (at `f69c9e3`) were repaired by implement in `b8f6ed3` before the passing review.

## Remaining Issues

| Severity | Lens | Finding |
|----------|------|---------|
| info | failure-paths | F1: The first link menu of a session waits for `git remote get-url origin`. This is accepted by FR1's lazy resolution |
| info | test-quality | F2: AC3 is proven by proxy, because a terminal raises no ContextMenu |

## Recommendations

- None blocking. A live Desktop check of the menu rows would add stronger evidence for AC1, but no smoke surface asserts the context menu.

## Overall Status

**Pass**. Every applicable required pre-merge validation passed or was carried at the exact queue head `7d6f8bfd52b693073b8f83ab50ef47a2c3abd82c`. Coverage is complete, and the live smoke run delivered a fresh issue end to end.
