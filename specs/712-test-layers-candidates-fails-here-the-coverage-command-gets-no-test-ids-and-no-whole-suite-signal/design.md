# Root Cause Analysis: test-layers-candidates fails here: the coverage command gets no test ids and no whole-suite signal

**Issue**: #712
**Date**: 2026-12-02
**Status**: Approved
**Author**: Claude Code
**Related Spec**: specs/572-add-an-sdlc-upgrade-project-item-that-migrates-non-kept-test-layers-into-bdd-scenarios-under-a-coverage-guarantee/

## Root Cause

The coverage command of `steering/test-coverage.json` has two callers that disagree. `coverageCheck` in `src/sdlc-verification-runtime.mjs` (the pre-merge gate) appends the selected test ids to `coverage.args`. `collectCoverage` in `scripts/upgrade-test-layers.mjs` (the test-layer migration) runs `coverage.args` alone and expects a report for every test. This repository's command, `scripts/jest-per-test-coverage.mjs`, was written for the gate (#584, #590): `main` exits 2 with `no test files given` when it gets no ids. Nothing told it that the caller wanted the whole suite, so every migration step failed with `test_layers_coverage_failed`.

## Affected Code

| File | Symbol / Area | Role |
|------|---------------|------|
| `src/test-coverage.mjs` | `COVERAGE_ALL_ENV` | Names the signal |
| `scripts/upgrade-test-layers.mjs` | `collectCoverage` | Runs the coverage command for candidates, batch begin, batch gate and report |
| `scripts/jest-per-test-coverage.mjs` | `requestedTestFiles`, `main` | Decides which test files one run reports |
| `src/sdlc-verification-runtime.mjs` | `coverageCheck` | Builds the gate's coverage environment |

## Fix Strategy

Add the signal `NMG_SDLC_COVERAGE_ALL`. `collectCoverage` sets it to `1` beside `NMG_SDLC_COVERAGE_OUTPUT` and still passes only `coverage.args`. `scripts/jest-per-test-coverage.mjs` gains `requestedTestFiles(ids, env, root)`: named ids are reported as before; no ids with the signal expands `scripts/` to its Jest test files through the existing `expandTestPaths`; no ids without the signal stays the usage error. `coverageCheck` deletes the variable from the environment it builds, so a validation that forwards it in `env` cannot turn an empty selection into whole-suite coverage.

## Changes

| File | Change | Behavioral reason |
|------|--------|-------------------|
| `src/test-coverage.mjs` | Export `COVERAGE_ALL_ENV` | AC1 |
| `scripts/upgrade-test-layers.mjs` | `collectCoverage` sets `NMG_SDLC_COVERAGE_ALL=1` | AC1, AC5 |
| `scripts/jest-per-test-coverage.mjs` | Add `requestedTestFiles`; `main` uses it | AC2, AC3, AC4 |
| `src/sdlc-verification-runtime.mjs` | `coverageCheck` removes the signal from its environment | AC3 |
| `references/verification-scope.md`, `references/steering-schema.md`, `workflows/upgrade-project/references/test-layer-migration.md`, `README.md` | Document the signal | AC6 |
| `CHANGELOG.md`, `VERSION`, `package.json`, `.claude-plugin/plugin.json` | `### Fixed` bullet ending `(#712)`; 4.40.1 | Records and releases the fix |

## Blast Radius

A coverage command that ignores the variable behaves as before, so projects whose command already reports every test with no arguments are unaffected. The gate's coverage call is unchanged except that it can no longer carry the variable. In this repository a whole-suite run happens only when the variable is `1` and no id is named.

## Alternatives Considered

| Option | Decision | Reason |
|--------|----------|--------|
| Environment signal set by the migration | Selected | No argument change; existing commands keep working; the gate cannot trigger it |
| Pass every inventoried test file as an argument | Rejected | Breaks commands that cannot take `.feature` paths or non-Jest files such as `hooks/register.test.ts`; can exceed the argument-length limit |
| Treat no arguments as the whole suite in `scripts/jest-per-test-coverage.mjs` | Rejected | A gate run that names no test would count whole-suite coverage for its selection |

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #712 | 2026-12-02 | Initial defect design |
