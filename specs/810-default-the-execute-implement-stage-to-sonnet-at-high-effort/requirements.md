# Requirements: Default the execute implement stage to sonnet at high effort

**Issue**: #810
**Date**: 2026-12-09
**Status**: Approved
**Author**: Claude Code
**Related Spec**: specs/568-default-the-execute-implement-stage-to-haiku-at-xhigh-effort-and-verify-to-opus-at-medium-effort/

## User Story

**As a** developer running `/sdlc-execute`
**I want** the plugin's default `implement` stage to run on `sonnet` at `high` effort
**So that** the first implement run gets more of the work right, and fewer deliveries need a second implement run after review

## Background

#568 set the plugin default for the execute `implement` stage to `haiku`/`xhigh`. Implement is the stage that decides delivery time, and most deliveries needed a second implement run after review. This change makes `sonnet`/`high` the plugin default for `implement` and supersedes #568's `implement` default; every other stage default stays as #568 and later issues set them.

`src/stage-models.mjs` holds `STAGE_MODEL_DEFAULTS` and `SUPERSEDED_STAGE_MODEL_DEFAULTS`. `scripts/sdlc-models.mjs` (`ensure`, `completeStageModels`, `staleStageDefaults`, `refreshStageModelDefaults`), `scripts/sdlc-execute.mjs` (`stageModel`, `stageEffort`) and `scripts/sdlc-upgrade.mjs` read them, so the change is to these tables plus the files that repeat them. `sonnet` and `high` are already accepted values. A project that chose `haiku`/`xhigh` on purpose is offered the move on upgrade and keeps its value by declining.

## Acceptance Criteria

### AC1: The new default applies when the file is absent

**Given** a project without `steering/sdlc-models.json`
**When** `sdlc-models.mjs ensure` creates it, or execute resolves stage models with the plugin defaults
**Then** `implement` is `sonnet`/`high`, and `start` (`haiku`/`default`), `verify` (`opus`/`medium`), `deliver` (`haiku`/`xhigh`), `repair` (`opus`/`default`) and the optional `selection` default (`opus`/`medium`) are unchanged

### AC2: A missing implement entry is completed with the new default

**Given** a valid `steering/sdlc-models.json` that lacks the `implement` entry
**When** upgrade completes the file
**Then** the added entry is `implement` `sonnet`/`high`, and every existing value is unchanged

### AC3: Upgrade offers to move entries holding an earlier default

**Given** a valid `steering/sdlc-models.json` whose `implement` is `haiku`/`xhigh` or `opus`/`medium`
**When** `/sdlc-upgrade-project` runs detection
**Then** it emits the `sdlc-models-defaults` refresh finding naming `implement` from its current value to `sonnet/high`, and on approval the refresh writes `implement` `sonnet`/`high` while keeping every other value and the key order

### AC4: The current default and project-chosen values are never offered

**Given** a valid `steering/sdlc-models.json` whose `implement` is `sonnet`/`high`, or any value that is not an earlier plugin default
**When** `/sdlc-upgrade-project` runs detection or the refresh runs
**Then** no `sdlc-models-defaults` finding is emitted for `implement`, and the refresh reports `already-current` without writing

### AC5: A repair re-dispatch still runs on the repair entry

**Given** a delivery whose verify fails and sends implement again
**When** execute starts the implement runs with the plugin defaults
**Then** the first implement run uses `sonnet`/`high` and each repair implement run uses the `repair` entry (`opus`/`default`)

### AC6: Repository configuration and documentation state the new default

**Given** the nmg-sdlc repository
**When** its `steering/sdlc-models.json`, `README.md`, `workflows/onboard-project/WORKFLOW.md` and `workflows/upgrade-project/references/detection.md` are read
**Then** they state `implement` `sonnet`/`high` as the default, and the earlier-default examples name `implement` `haiku`/`xhigh` and `opus`/`medium`

## Functional Requirements

| ID | Requirement | Priority |
|----|-------------|----------|
| FR1 | `STAGE_MODEL_DEFAULTS.implement` is `sonnet`/`high`; every other default is unchanged | Must |
| FR2 | `SUPERSEDED_STAGE_MODEL_DEFAULTS.implement` lists `opus`/`medium` and `haiku`/`xhigh`, and never `sonnet`/`high` | Must |
| FR3 | Upgrade detection and the approved refresh move only entries whose `model` and `effort` both equal a listed earlier default | Must |
| FR4 | The repository's `steering/sdlc-models.json` uses `implement` `sonnet`/`high` | Must |
| FR5 | README, onboarding workflow and upgrade detection reference state the new default and the earlier-default examples | Must |
| FR6 | Tests assert the new default, the superseded list, the refresh, and the execute model and effort sequences | Must |
| FR7 | `CHANGELOG.md` `[Unreleased]` says the default changed, that upgrade offers the move, and that a project keeps its own value by declining | Must |

## Out of Scope

- Changing the `start`, `verify`, `deliver`, `repair`, `selection` or `review` defaults
- Changing the models of the standalone `/sdlc-*` commands
- Changing the `steering/sdlc-models.json` schema, validation, or accepted model and effort values
- Choosing a model per issue size or per task

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #810 | 2026-12-09 | Initial feature spec |
