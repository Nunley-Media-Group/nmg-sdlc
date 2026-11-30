# Requirements: Deny gh pr merge while any pull request check is red or pending

**Issue**: #657
**Date**: 2026-11-29
**Status**: Approved
**Author**: Rich Nunley

## User Story

**As a** developer running Claude Code sessions with nmg-sdlc loaded
**I want** a `gh pr merge` call to be denied while any check on that pull request is failing or still pending
**So that** no session merges a pull request past a red or unfinished check, required or not

## Background

A session can run `gh pr merge` through the Bash tool while a check on the pull request is red or still running, including checks that are not marked required. The hooks module's Bash `tool.call` handler (`hooks/register.ts`) sees every such call before it runs, so it can read the pull request's checks first and deny the call.

## Acceptance Criteria

### AC1: Merge denied on a failing or pending check

**Given** a pull request with at least one check whose `gh pr checks` bucket is `fail`, `cancel` or `pending`, required or not
**When** a session with the plugin loaded runs a Bash command that invokes `gh pr merge` for that pull request
**Then** the call is denied before it runs, and the denial message names each such check with its bucket

### AC2: Green or check-less pull request merges unchanged

**Given** a pull request whose checks are all in the `pass` or `skipping` bucket, or which has no checks
**When** a session runs `gh pr merge` for it
**Then** the command runs exactly as written

### AC3: Unreadable check state fails closed

**Given** the pull request's checks cannot be read (gh exits with an error other than "no checks reported", prints output that is not a JSON array, or the lookup itself throws)
**When** a session runs `gh pr merge` for it
**Then** the call is denied and the denial names the target and the lookup error

### AC4: Controller merges keep working

**Given** the delivery controller (`scripts/sdlc-deliver.mjs`) and the spec publication helper (`scripts/publish-approved-spec.mjs merge`) invoked through Bash
**When** they run
**Then** the guard makes no check lookup and passes the command through unchanged

### AC5: Commands that are not merges are untouched

**Given** a Bash command that does not invoke `gh pr merge` in command position (for example `gh pr view 5`, `gh pr checks 5`, or `git commit -m "gh pr merge 5"`)
**When** a session runs it
**Then** the guard makes no check lookup and does not deny or alter it

## Functional Requirements

| ID | Requirement | Priority |
|----|-------------|----------|
| FR1 | Detect each `gh pr merge` invocation in command position of a Bash command (after `;`, `&&`, `\|\|`, `\|`, a newline, or leading `VAR=value` assignments), ignoring text inside quotes, and extract its target (number, URL, or branch; none means the current branch) and any `-R`/`--repo` value | Must |
| FR2 | For each invocation, read checks with `gh pr checks [<target>] [--repo <repo>] --json name,bucket` and deny when any check's bucket is `fail`, `cancel` or `pending`, naming every such check | Must |
| FR3 | Deny, naming the target and error, when the check state cannot be read | Must |
| FR4 | Let the command run unchanged when every check is `pass` or `skipping`, or gh reports no checks | Must |
| FR5 | Make no lookup for commands without a `gh pr merge` invocation, including the delivery and publication helper commands | Must |

## Out of Scope

- An in-session flag or setting to override the guard
- Merges made through the GitHub web UI, `gh api`, or any command other than `gh pr merge`
- Resolving a target-less merge against a directory other than the session's working directory (`cd <dir> && gh pr merge`); such a lookup reads the session directory's branch and fails closed when it has no pull request
- Changing the delivery controller's or publication helper's own merge-readiness checks

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #657 | 2026-11-29 | Initial feature spec |
