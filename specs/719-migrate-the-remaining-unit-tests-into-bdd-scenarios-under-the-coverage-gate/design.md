# Design: Migrate the remaining unit tests into BDD scenarios under the coverage gate

**Issue**: #719
**Date**: 2026-12-03
**Status**: Approved
**Author**: Claude Code
**Related Spec**: specs/572-add-an-sdlc-upgrade-project-item-that-migrates-non-kept-test-layers-into-bdd-scenarios-under-a-coverage-guarantee/

## Overview

No production code changes. The migration is the batch loop of `workflows/upgrade-project/references/test-layer-migration.md`, run against this repository with the kept set `[bdd]`. Each batch is one unit test file. The gate in `scripts/sdlc-upgrade.mjs` accepts a batch only when kept-type tests still cover every line, branch and asserted outcome of each deleted test, and otherwise restores the pre-batch tree.

## Components

| File | Symbol / Area | Role |
|------|---------------|------|
| `steering/test-layers.json` | `kept` | Records `[bdd]`; unchanged when already recorded |
| `scripts/__tests__/` | unit test files listed as batches | Tests the gate accepts are converted into scenarios or deleted as duplicates |
| `specs/*/feature.gherkin` | paired features | Gain the scenarios that replace converted tests |
| `scripts/__tests__/repository-surfaces.test.mjs` | `@SCN001`, `@SCN002` of this spec | Checks the recorded kept set and that the kept-layer check reports no violation |

## Procedure

1. `sdlc-upgrade.mjs apply --approve test-layers:<digest> --kept bdd`.
2. `sdlc-upgrade.mjs test-layers-candidates --root .` records the baseline and lists batches and unmatched tests.
3. Per batch: `test-layers-batch begin`, edit only that batch's file and its paired feature, `test-layers-batch gate`.
4. `sdlc-upgrade.mjs test-layers-report --root .`.

## Alternatives Considered

| Option | Decision | Reason |
|--------|----------|--------|
| Gated batch migration | Selected | The gate proves coverage is kept for each deletion |
| Delete unit files by hand | Rejected | No proof that a kept-type test covers what is removed |
| Add `unit` to the kept set | Rejected | The owner chose `bdd` only |

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #719 | 2026-12-03 | Initial design |
