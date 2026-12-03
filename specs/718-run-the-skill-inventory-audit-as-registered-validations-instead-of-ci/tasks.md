# Tasks: Run the skill-inventory audit as registered validations instead of CI

**Issue**: #718
**Date**: 2026-12-03
**Status**: Approved
**Author**: Claude Code
**Related Spec**: specs/681-check-in-early-when-a-stage-runs-past-its-recorded-time-budget/

## Implementation Tasks

### T001: Add the Freshness Script

**File(s)**: `scripts/check-skill-inventory-fresh.mjs`
**Type**: Create
**Depends**: none
**Acceptance**:
- FR3: exits 0 on a matching baseline, 1 with the regenerate guidance on a stale one, 2 on an argument or I/O error.

### T002: Register the Validations and Delete the Workflow

**File(s)**: `steering/manifest.json`, `.github/workflows/skill-inventory-audit.yml`
**Type**: Modify
**Depends**: T001
**Acceptance**:
- FR1/FR2: the six validations are registered and the steering runtime validates the manifest.
- FR4: the workflow is deleted and `scripts/trusted-gate.mjs detect --root .` returns `item: null`.

### T003: Implement the Scenarios

**File(s)**: `scripts/__tests__/check-skill-inventory-fresh.test.mjs`, `scripts/__tests__/repository-surfaces.test.mjs`
**Type**: Modify
**Depends**: T002
**Acceptance**:
- Each `describe` cites its scenario tag; the three test files named in `feature.gherkin` pass.

### T004: Document and Release

**File(s)**: `README.md`, `CONTRIBUTING.md`, `steering/snippets/project-tech.md`, `CHANGELOG.md`, `VERSION`, `package.json`, `.claude-plugin/plugin.json`
**Type**: Modify
**Depends**: T002
**Acceptance**:
- FR5: each document names only the contribution gate and the marketplace sync as CI.
- `CHANGELOG.md` gains a `### Changed` bullet ending `(#718)`; the three version files read `4.43.0`.

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #718 | 2026-12-03 | Initial tasks |
