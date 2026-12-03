# Defect Report: test-layers-candidates fails here: the coverage command gets no test ids and no whole-suite signal

**Issue**: #712
**Date**: 2026-12-02
**Status**: Approved
**Author**: Claude Code
**Related Spec**: specs/572-add-an-sdlc-upgrade-project-item-that-migrates-non-kept-test-layers-into-bdd-scenarios-under-a-coverage-guarantee/

## Reproduction

1. On `main` at 4.40.0, with `steering/test-layers.json` `kept: ["bdd"]` and `steering/test-coverage.json` naming `node scripts/jest-per-test-coverage.mjs` as the coverage command.
2. Run `node scripts/sdlc-upgrade.mjs test-layers-candidates --root .`.

## Expected vs Actual

| | Description |
|---|-------------|
| **Expected** | The suite and the coverage command run, the baseline is recorded and the batches are listed. |
| **Actual** | After the suite passes (about 166 s), the command exits 1 with `{"ok":false,"reasonCode":"test_layers_coverage_failed","status":2,"message":"jest-per-test-coverage: no test files given …"}`. |

## Acceptance Criteria

### AC1: The migration names whole-suite coverage

**Given** the test-layer migration runs the coverage command (candidates, batch begin, batch gate, report)
**When** the command starts
**Then** its environment holds `NMG_SDLC_COVERAGE_ALL=1` and its arguments are exactly the configured `coverage.args`

### AC2: This repository's coverage command reports every Jest test file on that signal

**Given** `NMG_SDLC_COVERAGE_ALL=1` and no test arguments
**When** `node scripts/jest-per-test-coverage.mjs` runs
**Then** it reports every Jest test file under `scripts/`, as if each had been named

### AC3: The gate cannot get whole-suite coverage by accident

**Given** no test arguments and no `NMG_SDLC_COVERAGE_ALL=1`
**When** `node scripts/jest-per-test-coverage.mjs` runs
**Then** it still exits 2 with `no test files given`
**And** the pre-merge gate's coverage call never sets `NMG_SDLC_COVERAGE_ALL`, even when a validation's declared `env` names it

### AC4: Named tests win

**Given** `NMG_SDLC_COVERAGE_ALL=1` and one or more test arguments
**When** the coverage command runs
**Then** it reports only the named tests

### AC5: Existing coverage commands keep working

**Given** a project whose coverage command already reports every test when it gets no arguments
**When** the migration runs it
**Then** the candidates and the baseline are unchanged

### AC6: The contract is documented

**Given** `references/verification-scope.md`, `references/steering-schema.md`, `workflows/upgrade-project/references/test-layer-migration.md` and `README.md`
**When** a project writes its coverage command
**Then** they state that the migration runs the command with no test ids and `NMG_SDLC_COVERAGE_ALL=1`, that the command must then report every test, and that the gate never sets the variable

## Functional Requirements

| ID | Requirement | Priority |
|----|-------------|----------|
| FR1 | Every coverage run of the test-layer migration sets `NMG_SDLC_COVERAGE_ALL=1` and adds no arguments | Must |
| FR2 | `scripts/jest-per-test-coverage.mjs` with no ids and the signal reports every Jest test file under `scripts/` | Must |
| FR3 | `scripts/jest-per-test-coverage.mjs` with no ids and no signal exits 2; with ids it ignores the signal | Must |
| FR4 | The pre-merge gate's coverage environment never holds `NMG_SDLC_COVERAGE_ALL` | Must |
| FR5 | The references and `README.md` document the signal | Must |

## Out of Scope

- Running the test-layer migration of this repository's 38 unit test files
- Passing the inventoried test files as arguments: it would break coverage commands that cannot take `.feature` paths, and can exceed the argument-length limit

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #712 | 2026-12-02 | Initial defect report |
