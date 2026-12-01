# Tasks: Approve registered validation commands that stage workers run in their worktree

**Issue**: #679
**Date**: 2026-12-01
**Status**: Approved
**Author**: Claude Code

## Implementation Tasks

### T001: Command and manifest matching helpers

**File(s)**: `src/host-events.mjs`, `src/host-events.d.mts`
**Type**: Modify
**Depends**: none
**Acceptance**:
- `simpleCommandArgv`, `splitCdPrefix`, `registeredCommandValidations` and `registeredValidationMatch` behave as design.md describes (AC1, AC2, AC3, AC4, AC5, AC6).
- `src/host-events.mjs` still imports no Node built-ins.

### T002: `tool.check` hook and worker worktree

**File(s)**: `hooks/register.ts`
**Type**: Modify
**Depends**: T001
**Acceptance**:
- `WorkerSpec` keeps the spawn request's `cwd`.
- The `tool.check` hook for `Bash` returns `next(e)`'s verdict unless that verdict is `ask` and the command matches a registered validation for a running stage worker, in which case it answers `allow` (AC1, AC2, AC3, AC4, AC5, AC6, AC7).
- Each allow adds an `auto-approved validation <id>` tool-call summary to the worker's agent record (AC8).

### T003: Implement the `feature.gherkin` scenarios

**File(s)**: `hooks/register.test.ts`
**Type**: Modify
**Depends**: T002
**Acceptance**:
- `@SCN001 #679` to `@SCN008 #679` start a stage worker through the existing spawn-request helpers with a worktree `cwd`, place a `steering/manifest.json` in the stubbed files under that worktree, and issue the worker's Bash call with `$.tool.call({ tool: 'Bash', command, agentId })`.
- The engine stub's own `tool.check` verdict is configurable (`ask` by default, `deny` for `@SCN007`), and each scenario asserts whether the command reached the stubbed Bash.
- `claude plugin test .` passes.

### T004: Documentation

**File(s)**: `README.md`, `CHANGELOG.md`
**Type**: Modify
**Depends**: T002
**Acceptance**:
- `README.md` states which worker commands are approved (the registered argv, the `cd <dir> &&` form, the pool wrapper, selected test paths) and that everything else follows the normal permission flow.
- `CHANGELOG.md` `[Unreleased]` has a bullet ending `(#679)`.

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #679 | 2026-12-01 | Initial feature tasks |
