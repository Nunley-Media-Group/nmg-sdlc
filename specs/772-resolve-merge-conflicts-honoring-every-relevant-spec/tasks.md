# Tasks: Resolve merge conflicts between parallel deliveries automatically, honoring every relevant spec

**Issue**: #772
**Date**: 2026-12-08
**Status**: Approved
**Author**: Claude Code
**Related Spec**: specs/767-fix-reconcile-recovery-and-thread-refusal-bugs/

## Implementation Tasks

### T001: Name the specs a merge meets

**File(s)**: `scripts/sdlc-conflict-context.mjs`
**Type**: Create
**Depends**: none
**Acceptance**:
- AC1 holds.

### T002: Route conflicts to spec-honoring repair

**File(s)**: `scripts/sdlc-execute.mjs`, `scripts/start-issue.mjs`, `scripts/sdlc-review.mjs`, `workflows/write-code/WORKFLOW.md`, `workflows/verify-code/WORKFLOW.md`, `workflows/execute/WORKFLOW.md`, `commands/sdlc-verify-code.md`
**Type**: Modify
**Depends**: T001
**Acceptance**:
- AC2, AC3 and AC4 hold.

### T003: Docs, tests and release

**File(s)**: `README.md`, `references/projects-orchestration.md`, `references/projects-gates.md`, `scripts/__tests__/conflict-resolution-specs.test.mjs`, `scripts/__tests__/start-issue-controller.test.mjs`, `scripts/__tests__/sdlc-safe-recoveries.test.mjs`, `scripts/__tests__/thread-reconcile-fixes.test.mjs`, `CHANGELOG.md`, `VERSION`, `package.json`, `.claude-plugin/plugin.json`
**Type**: Modify
**Depends**: T002
**Acceptance**:
- AC5 holds and the scenarios pass.

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #772 | 2026-12-08 | Initial tasks |
