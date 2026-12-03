# Design: Run the skill-inventory audit as registered validations instead of CI

**Issue**: #718
**Date**: 2026-12-03
**Status**: Approved
**Author**: Claude Code
**Related Spec**: specs/681-check-in-early-when-a-stage-runs-past-its-recorded-time-budget/

## Overview

The three checks of the CI workflow become `builtin.command` validations, registered through the approved `trusted-gate` upgrade item (`scripts/trusted-gate.mjs apply`), which also deletes the workflow. Two checks already were single commands. The third was an inline shell and Node script; it becomes `scripts/check-skill-inventory-fresh.mjs`.

## Components

| File | Symbol / Area | Role |
|------|---------------|------|
| `scripts/check-skill-inventory-fresh.mjs` | `compareBaseline`, `runFreshnessCheck` | Compares `scan(repoRoot)` from `scripts/skill-inventory-audit.mjs` with the committed baseline after normalizing `generated_at`; prints the regenerate guidance and at most 80 differing lines |
| `steering/manifest.json` | `validations` | `repository.skill-inventory-tests`, `repository.skill-inventory`, `repository.skill-inventory-fresh` at the change tier with `when: changed_paths`, and `.full` copies with `when: always` |
| `.github/workflows/skill-inventory-audit.yml` | whole file | Deleted |
| `scripts/__tests__/repository-surfaces.test.mjs` | spec 584 `@SCN018` | Expects trusted-gate detection to return no item |

## Validation Scope

The change-tier `include` list is the workflow's `paths` filter without the workflow file itself, plus the new script: `workflows/**/WORKFLOW.md`, `agents/**/*.md`, `**/references/**`, `scripts/skill-inventory.baseline.json`, `scripts/skill-inventory-audit.mjs`, `scripts/check-skill-inventory-fresh.mjs`, `scripts/__fixtures__/audit-canary/**`, `scripts/__tests__/skill-inventory-audit.test.mjs`. The audit therefore runs for the same changes as before, at implement and at the gate.

## Alternatives Considered

| Option | Decision | Reason |
|--------|----------|--------|
| Register the checks and delete the workflow | Selected | One source of merge evidence; implement sees a stale baseline before handoff |
| Keep the audit in CI | Rejected | The owner approved the move; CI would stay a second opinion the gate does not run |
| Always run the change-tier audit | Rejected | The workflow was path-scoped; unrelated changes cannot alter the inventory |

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #718 | 2026-12-03 | Initial design |
