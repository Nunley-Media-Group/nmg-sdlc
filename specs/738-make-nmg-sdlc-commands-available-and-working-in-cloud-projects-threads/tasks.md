# Tasks: Make nmg-sdlc commands available and working in cloud Projects threads

**Issue**: #738
**Date**: 2026-12-08
**Status**: Approved
**Author**: Claude Code

## Implementation Tasks

### T001: /sdlc-run command

**File(s)**: `workflows/run/WORKFLOW.md`, `commands/sdlc-run.md`, `src/host-events.mjs`, `src/sdlc-commands.mjs`, `src/sdlc-prompt-snippets.mjs`, `steering/manifest.json`, `scripts/verify-current-specs.mjs`, `scripts/__tests__/plugin-commands.test.mjs`
**Type**: Create
**Depends**: none
**Acceptance**:
- AC2 and AC3 hold; the plugin surface validation passes.

### T002: Merge guard ignores here-document bodies

**File(s)**: `src/host-events.mjs`, `src/host-events.d.mts`
**Type**: Modify
**Depends**: none
**Acceptance**:
- AC4 holds.

### T003: Docs and tests

**File(s)**: `README.md`, `references/interactive-gates.md`, `references/projects-orchestration.md`, `scripts/__tests__/sdlc-run-command.test.mjs`, `CHANGELOG.md`
**Type**: Modify
**Depends**: T001, T002
**Acceptance**:
- AC1 holds; feature.gherkin scenarios pass.
