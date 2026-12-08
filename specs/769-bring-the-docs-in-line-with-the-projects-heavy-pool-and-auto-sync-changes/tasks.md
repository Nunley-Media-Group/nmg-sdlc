# Tasks: Bring the docs in line with the Projects, heavy-pool and auto-sync changes

**Issue**: #769
**Date**: 2026-12-08
**Status**: Approved
**Author**: Claude Code
**Related Spec**: specs/767-fix-reconcile-recovery-and-thread-refusal-bugs/

## Implementation Tasks

### T001: Reconcile the documentation

**File(s)**: `README.md`, `references/projects-orchestration.md`, `references/steering-schema.md`, `workflows/execute/WORKFLOW.md`, `workflows/verify-code/WORKFLOW.md`, `workflows/verify-full/WORKFLOW.md`, `workflows/write-code/WORKFLOW.md`, `commands/sdlc-verify-code.md`, `commands/sdlc-verify-full.md`
**Type**: Modify
**Depends**: none
**Acceptance**:
- AC1 to AC4 hold.

### T002: Release

**File(s)**: `CHANGELOG.md`, `VERSION`, `package.json`, `.claude-plugin/plugin.json`
**Type**: Modify
**Depends**: T001
**Acceptance**:
- The release records the documentation fix.

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #769 | 2026-12-08 | Initial tasks |
