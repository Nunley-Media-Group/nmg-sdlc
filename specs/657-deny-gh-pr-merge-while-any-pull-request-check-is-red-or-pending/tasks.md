# Tasks: Deny gh pr merge while any pull request check is red or pending

**Issue**: #657
**Date**: 2026-11-29
**Status**: Approved
**Author**: Rich Nunley

## Implementation Tasks

### T001: Classify merge invocations and check results

**File(s)**: `src/host-events.mjs`, `src/host-events.d.mts`
**Type**: Modify
**Depends**: none
**Acceptance**:
- FR1/AC5: `mergeGuardInvocations` returns one entry per `gh pr merge` in command position with its target and repo, and `[]` for `gh pr view 5`, `gh pr checks 5`, `git commit -m "gh pr merge 5"`, `node …/sdlc-deliver.mjs …`, and `node …/publish-approved-spec.mjs merge --issue 1 --dir specs/1-x`.
- FR2/FR3/FR4: `mergeChecksArgv` and `mergeChecksVerdict` behave as the design's interface table states, including the deny message texts.
- The module still imports no Node built-ins.

### T002: Deny guarded merges in the hooks module

**File(s)**: `hooks/register.ts`
**Type**: Modify
**Depends**: T001
**Acceptance**:
- AC1/AC2/AC3/FR2–FR4: the Bash `tool.call` handler runs the lookup for every invocation before `next(...)`, returns the first `{ deny }`, and otherwise forwards the command unchanged; a thrown lookup is treated as an unreadable check state.
- FR5: a command with no invocation makes no `$.process.run` call.

### T003: Document the merge guard

**File(s)**: `README.md`, `CHANGELOG.md`
**Type**: Modify
**Depends**: T002
**Acceptance**:
- README states that sessions with the plugin loaded cannot run `gh pr merge` while any check on the pull request is failing, cancelled or pending, or when its checks cannot be read.
- `CHANGELOG.md` `[Unreleased]` has a bullet for the guard ending with `(#657)`.

### T004: Implement the `feature.gherkin` scenarios

**File(s)**: `hooks/register.test.ts`
**Type**: Modify
**Depends**: T002
**Acceptance**:
- Each test name starts with its `@SCN` tag and `#657`; the `process.run` stub answers `gh pr checks` argv with canned results.
- `@SCN001` (AC1): fail, cancel and pending rows (one non-required) → deny naming each check and bucket; the Bash command is not forwarded.
- `@SCN002` (AC2): all pass/skipping rows, an empty array, and the "no checks reported" answer → the command is forwarded exactly as written.
- `@SCN003` (AC3): a non-JSON error exit and a thrown lookup → deny naming the target and error.
- `@SCN004` (AC4): the `sdlc-deliver.mjs` and `publish-approved-spec.mjs merge` commands → no `gh pr checks` lookup and forwarded unchanged.
- `@SCN005` (AC5): `gh pr view 5`, `gh pr checks 5`, and `git commit -m "gh pr merge 5"` → no lookup, forwarded unchanged.
- `claude plugin test .` passes.

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #657 | 2026-11-29 | Initial feature tasks |
