# Tasks: Name no container or Kubernetes runtime in nmg-sdlc

**Issue**: #776
**Date**: 2026-12-09
**Status**: Approved
**Author**: Claude Code
**Related Spec**: specs/526-let-sdlc-execute-take-safe-actions-to-keep-delivery-moving-instead-of-halting/

## Implementation Tasks

### T001: Make the Safe-actions runtime example runtime-neutral

**File(s)**: `workflows/execute/WORKFLOW.md`, `scripts/__tests__/execute-safe-remediation-contract.test.mjs`
**Type**: Modify
**Depends**: none
**Acceptance**:
- AC1 and AC2 hold: the first Safe-actions example defers to the project's steering and start command, falls back to the project's own files or active context, forbids starting or switching to a different runtime, and names no product.
- The #526 SCN002 assertion checks the new text and still expects nine examples.

### T002: Implement the `feature.gherkin` scenarios

**File(s)**: `scripts/__tests__/runtime-neutral-contract.test.mjs`
**Type**: Create
**Depends**: T001
**Acceptance**:
- `@SCN001` (AC1): the rendered Safe-actions runtime example names the project's steering and its command and no product.
- `@SCN002` (AC2): the same example sends the supervisor to the project's own files or active context and forbids a different runtime.
- `@SCN003` (AC3): no shipped file under `workflows/`, `references/`, `commands/`, `agents/`, `hooks/`, `scripts/` or `src/` (besides the test itself) names a guarded runtime product or command.
- `cd scripts && npm test -- runtime-neutral-contract execute-safe-remediation-contract` passes.

### T003: Record the change

**File(s)**: `CHANGELOG.md`
**Type**: Modify
**Depends**: T002
**Acceptance**:
- An `[Unreleased]` bullet says the execute workflow names no container or Kubernetes runtime and defers to project steering, ending with `(#776)`.

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #776 | 2026-12-09 | Initial feature tasks |
