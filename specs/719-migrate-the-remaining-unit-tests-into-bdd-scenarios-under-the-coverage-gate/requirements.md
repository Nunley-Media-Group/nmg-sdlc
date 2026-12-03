# Requirements: Migrate the remaining unit tests into BDD scenarios under the coverage gate

**Issue**: #719
**Date**: 2026-12-03
**Status**: Approved
**Author**: Claude Code
**Related Spec**: specs/572-add-an-sdlc-upgrade-project-item-that-migrates-non-kept-test-layers-into-bdd-scenarios-under-a-coverage-guarantee/

## User Story

**As a** maintainer of nmg-sdlc
**I want** the remaining unit tests migrated into BDD scenarios under the coverage gate
**So that** `bdd`, the only kept test layer in `steering/test-layers.json`, is the single acceptance layer without losing coverage

## Background

`/sdlc-upgrade-project` reports a `test-layers` item: `bdd` and `unit` test files, recorded kept set `[bdd]`, `steering/test-coverage.json` present. The owner confirmed `bdd` as the only kept type, so the unit files are migration candidates. The migration commands of `scripts/sdlc-upgrade.mjs` decide, batch by batch, what may be deleted.

## Acceptance Criteria

### AC1: The kept set is recorded

**Given** the approved `test-layers` item
**When** `sdlc-upgrade.mjs apply --kept bdd` runs
**Then** `steering/test-layers.json` records `[bdd]` and the inventory is written

### AC2: A unit test is deleted only in an accepted batch

**Given** the batches listed by `test-layers-candidates`
**When** each batch is begun, edited and gated one at a time
**Then** a unit test is deleted only in a batch the gate accepts, with kept-type tests still covering every line, branch and asserted outcome it covered

### AC3: A refused batch changes nothing

**Given** a batch the gate refuses
**When** the gate returns
**Then** the pre-batch tree is restored, the refusal is recorded, and its tests stay in place

### AC4: Coverage does not regress

**Given** the finished migration
**When** `test-layers-report` runs
**Then** it reports before and after test count, lines, branches and outcomes, and no after-coverage count is below its baseline

### AC5: Unmatched tests stay

**Given** tests the candidates command lists as `unmatched`
**When** the migration ends
**Then** they are still in place and are listed in the delivery report

### AC6: Every remaining unit test file implements a scenario

**Given** the 36 unit test files the migration listed as unmatched
**When** each is paired with one scenario of this spec, named by a `# File:` header and cited by its `@SCN` tag in the test
**Then** the inventory types every one as `bdd`, `scripts/test-layers-allowlist.json` lists no file, and no assertion is changed or removed

## Functional Requirements

| ID | Requirement | Priority |
|----|-------------|----------|
| FR1 | Record the kept set through the approved upgrade item | Must |
| FR2 | Run every deletion through `test-layers-batch begin` and `gate`, one batch at a time | Must |
| FR3 | Leave refused batches and unmatched tests in place | Must |
| FR4 | Report before and after coverage with `test-layers-report`; never hide `test_layers_coverage_regressed` | Must |
| FR5 | Pair each unmatched unit test file with one scenario (`@SCN003` to `@SCN038`) and empty `scripts/test-layers-allowlist.json` | Must |

## Out of Scope

- Moving the skill-inventory audit into registered validations (#718)
- Changing the migration commands or the coverage gate
- Deleting a test the gate does not accept

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #719 | 2026-12-03 | Initial requirements |
| #719 | 2026-12-03 | Add AC6 and FR5: pair the 36 unmatched unit test files with scenarios |
