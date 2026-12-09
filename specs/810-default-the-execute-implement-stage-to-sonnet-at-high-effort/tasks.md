# Tasks: Default the execute implement stage to sonnet at high effort

**Issue**: #810
**Date**: 2026-12-09
**Status**: Approved
**Author**: Claude Code
**Related Spec**: specs/568-default-the-execute-implement-stage-to-haiku-at-xhigh-effort-and-verify-to-opus-at-medium-effort/

## Implementation Tasks

### T001: Change the implement default and the superseded table

**File(s)**: `src/stage-models.mjs`
**Type**: Modify
**Depends**: none
**Acceptance**:
- FR1/AC1: `STAGE_MODEL_DEFAULTS.implement` is `sonnet`/`high`; `start`, `verify`, `deliver`, `repair`, `SELECTION_MODEL_DEFAULT` and `REVIEW_MODEL_DEFAULT` are unchanged
- FR2: `SUPERSEDED_STAGE_MODEL_DEFAULTS.implement` is `[opus/medium, haiku/xhigh]`; `verify` stays `[opus/high]`; no stage's current default appears in its own superseded list

### T002: Update the repository stage models file

**File(s)**: `steering/sdlc-models.json`
**Type**: Modify
**Depends**: T001
**Acceptance**:
- FR4/AC6: `implement` is `sonnet`/`high`; other entries and key order unchanged; the file passes `validateStageModels`

### T003: Update documentation and workflow references

**File(s)**: `README.md`, `workflows/onboard-project/WORKFLOW.md`, `workflows/upgrade-project/references/detection.md`
**Type**: Modify
**Depends**: T001
**Acceptance**:
- FR5/AC6: the README stage model table, Per-project stage models prose and JSON example, the onboarding `ensure` sentence and detection item 17 state `implement` `sonnet`/`high` as the default
- The earlier-default examples name `implement` `haiku`/`xhigh` and `opus`/`medium`

### T004: Implement the `feature.gherkin` scenarios

**File(s)**: `scripts/__tests__/sdlc-models.test.mjs`, `scripts/__tests__/readme-sdlc-models-contract.test.mjs`, `scripts/__tests__/sdlc-execute.test.mjs`
**Type**: Modify
**Depends**: T001, T002, T003
**Acceptance**:
- `@SCN001` (AC1): `ensure` on a project without the file, and `STAGE_MODEL_DEFAULTS`, give `implement` `sonnet`/`high` with every other stage and `SELECTION_MODEL_DEFAULT` unchanged; the tests that cited #568's scenarios for these defaults cite this spec's tags and #810
- `@SCN002` (AC2): completing a valid file that lacks `implement` adds `sonnet`/`high` and leaves existing values unchanged
- `@SCN003` (AC3): a file with `implement` `haiku`/`xhigh`, and one with `opus`/`medium`, each yield an `sdlc-models-defaults` item naming `implement` whose description reads `implement from <old> to sonnet/high`; the approved refresh writes `sonnet`/`high` and keeps other values and key order; `SUPERSEDED_STAGE_MODEL_DEFAULTS` is asserted exactly (FR2)
- `@SCN004` (AC4): a file holding `implement` `sonnet`/`high`, or a project-chosen value such as `haiku`/`high`, yields no `sdlc-models-defaults` item and the refresh reports `already-current` without writing
- `@SCN005` (AC5): in `scripts/__tests__/sdlc-execute.test.mjs`, the start-implement-verify-deliver and fresh-implement-then-repair sequences expect the first implement on `sonnet` at `high` and each repair implement on `opus` with no effort flag; the tests cite `@SCN005` and #810
- `@SCN006` (AC6): the checked-in `steering/sdlc-models.json`, the README table row and JSON example, the onboarding sentence and detection item 17 are asserted to state the new default and earlier-default examples
- `cd scripts && npm test -- sdlc-models readme-sdlc-models-contract sdlc-execute cloud-execute-fixes` exits 0

### T005: Add the CHANGELOG entry

**File(s)**: `CHANGELOG.md`
**Type**: Modify
**Depends**: T004
**Acceptance**:
- FR7: `[Unreleased]` has a bullet saying the `implement` default is now `sonnet`/`high`, that `/sdlc-upgrade-project` offers to move an `implement` entry holding `haiku`/`xhigh` or `opus`/`medium`, and that a project keeps its own value by declining, ending with `(#810)`

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #810 | 2026-12-09 | Initial feature tasks |
