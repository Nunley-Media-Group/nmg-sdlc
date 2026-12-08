# Tasks: List the issues ready to spec or execute, with a Projects orchestration playbook

**Issue**: #742
**Date**: 2026-12-08
**Status**: Approved
**Author**: Claude Code

## Implementation Tasks

### T001: Share the declared-file reader

**File(s)**: `scripts/sdlc-safe-recoveries.mjs`, `scripts/sdlc-execute.mjs`
**Type**: Modify
**Depends**: none
**Acceptance**:
- `declaredSpecEntries` is exported from `scripts/sdlc-safe-recoveries.mjs` and the start-stage overlap check still uses it (FR2).

### T002: Ready-set script

**File(s)**: `scripts/sdlc-ready-set.mjs`
**Type**: Create
**Depends**: T001
**Acceptance**:
- AC1 to AC4 and FR1, FR4 hold as described in design.md.

### T003: Orchestration playbook and docs

**File(s)**: `references/projects-orchestration.md`, `README.md`, `CHANGELOG.md`, `VERSION`, `package.json`, `.claude-plugin/plugin.json`
**Type**: Create
**Depends**: T002
**Acceptance**:
- AC5 and FR3 hold; `CHANGELOG.md` gains an `[Unreleased]` bullet ending `(#742)`.

### T004: Implement the `feature.gherkin` scenarios

**File(s)**: `scripts/__tests__/ready-set.test.mjs`
**Type**: Create
**Depends**: T002, T003
**Acceptance**:
- Each `describe` cites its scenario tag, `@SCN001` to `@SCN005`, and `cd scripts && npx jest __tests__/ready-set.test.mjs` passes.

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #742 | 2026-12-08 | Initial tasks |
