# Requirements: Autocomplete issue numbers for /sdlc-execute and /sdlc-write-spec

**Issue**: #685
**Date**: 2026-12-01
**Status**: Approved
**Author**: Claude Code

## User Story

**As a** developer typing an nmg-sdlc command
**I want** `#` to offer the issues that command can take, with titles
**So that** I don't have to look issue numbers up on GitHub

## Background

`/sdlc-execute` and `/sdlc-write-spec` take `#N` arguments, but the prompt box offers only the static argument hint the hooks module registers. `scripts/sdlc-execute.mjs list-specified` already returns the issues `/sdlc-execute` can take, and `scripts/publish-approved-spec.mjs missing-spec-created` returns the open issues without the `spec-created` label.

## Acceptance Criteria

### AC1: Execute candidates

**Given** the prompt box holds `/sdlc-execute ` followed by a token starting with `#`
**When** autocomplete is asked
**Then** it offers the eligible issues from `list-specified` whose number starts with the typed digits, each as `#N` with its title

### AC2: Write-spec candidates

**Given** the prompt box holds `/sdlc-write-spec ` followed by a `#` token
**When** autocomplete is asked
**Then** it offers the open issues without the `spec-created` label from `missing-spec-created` whose number starts with the typed digits, each as `#N` with its title

### AC3: Unavailable list

**Given** `gh` is unavailable (the helper exits non-zero or prints invalid JSON) or the list has not loaded yet
**When** autocomplete is asked
**Then** it offers nothing of its own and the box behaves as today

## Functional Requirements

| ID | Requirement | Priority | Acceptance |
|----|-------------|----------|------------|
| FR1 | Both lists load in the background at session start; an ask whose list is older than 5 minutes starts one background reload, with at most one reload per list in flight; autocomplete answers from the cached list without waiting on `gh` | Must | AC1, AC2, AC3 |
| FR2 | A `#` token in any other prompt, or a non-`#` token, passes to `next(e)` with nothing added | Must | AC1, AC2 |
| FR3 | Headless sessions (no attached surface and no `AskUserQuestion` tool) do not load the lists | Must | AC3 |

## Out of Scope

- Autocomplete for other commands

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #685 | 2026-12-01 | Initial feature spec |
