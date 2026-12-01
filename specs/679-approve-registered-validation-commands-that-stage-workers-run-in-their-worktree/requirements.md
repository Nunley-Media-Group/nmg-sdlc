# Requirements: Approve registered validation commands that stage workers run in their worktree

**Issue**: #679
**Date**: 2026-12-01
**Status**: Approved
**Author**: Claude Code

## User Story

**As a** developer running `/sdlc-execute` in auto permission mode
**I want** stage workers' registered validation commands to run without a permission block
**So that** delivery doesn't stop on a validation the project already declared

## Background

Stage workers run with `NMG_SDLC_WORKER_PERMISSION_MODE` (default `auto`). The auto-mode classifier sometimes blocks a validation command that `steering/manifest.json` registers, which stops delivery until the person reruns it by hand. `hooks/register.ts` registers no `tool.check` hook. Validations are declared in `steering/manifest.json` `validations[]`; a `builtin.command` config is `{ program, args[], cwd?, env[] }`, and a `selection: true` validation runs with test paths appended to its `args`. A `tool.check` hook sees the Bash command text and the worker's `agentId`, but not the command's working directory, so the directory is established from the command itself or from the registered `cwd`.

## Acceptance Criteria

### AC1: Registered command allowed with an explicit directory

**Given** a stage worker for issue N whose worktree's `steering/manifest.json` registers a `builtin.command` validation
**When** the worker runs the Bash command `cd <dir> && <program> <args>`, where `<dir>` resolves to the worktree joined with the validation's `cwd` and `<program> <args>` equals the validation's `program` and `args`
**Then** the `tool.check` hook answers `allow` and the command runs with no permission prompt or auto-mode block

### AC2: Bare command allowed only at the worktree root

**Given** a stage worker for issue N and a registered `builtin.command` validation
**When** the worker runs the bare command `<program> <args>` with no `cd` prefix
**Then** the hook answers `allow` when the validation's `cwd` is absent, empty or `.`, and answers with the engine's verdict when the validation's `cwd` names a subdirectory

### AC3: Selected test paths

**Given** a registered `builtin.command` validation with `selection: true`
**When** the worker's command is the registered `program` and `args` followed by one or more repository-relative paths
**Then** the hook answers `allow`; the same trailing paths on a validation without `selection: true`, or a trailing token that is absolute, begins with `-`, or has a `..` segment, get the engine's verdict

### AC4: Heavy-job pool wrapper

**Given** a stage worker for issue N and a registered `builtin.command` validation
**When** the worker's command, after its optional `cd <dir> &&` prefix, is `node <plugin-root>/scripts/sdlc-heavy-pool.mjs run --label <label> -- <program> <args>` with the installed plugin's script path and a registered `program` and `args`
**Then** the hook answers `allow` under the same directory rules as AC1 and AC2

### AC5: Anything else gets the engine's verdict

**Given** a Bash command that has any shell operator other than the single `cd <dir> &&` prefix (`;`, `&&`, `||`, `|`, redirection, `$(`, backticks, a variable expansion, a glob, an environment assignment or a line break), uses a different program or arguments, names a directory outside the worker's worktree or one that is not the validation's registered directory, comes from the main session, or comes from a subagent that is not a running stage worker
**When** it is checked
**Then** the hook returns the result of `next(e)` unchanged

### AC6: Unreadable manifest

**Given** `steering/manifest.json` in the worker's worktree is missing, is not valid JSON, has no `validations` array, or has a malformed `builtin.command` entry
**When** the worker runs any command
**Then** the hook returns the result of `next(e)` and allows nothing

### AC7: Never loosens a decided verdict and never denies

**Given** a worker command that matches a registered validation
**When** the engine's own verdict from `next(e)` is `deny`
**Then** the hook returns that `deny` unchanged; the hook itself never produces a `deny`

### AC8: Approval recorded

**Given** the hook allowed a worker's command as validation `<id>`
**When** the worker's agent record is read
**Then** its recent tool calls include a `Bash` entry whose summary is `auto-approved validation <id>`

## Functional Requirements

| ID | Requirement | Priority | Acceptance |
|----|-------------|----------|------------|
| FR1 | Read the registered validations from the issue worktree's own `steering/manifest.json` on each check | Must | AC1, AC6 |
| FR2 | Never answer `deny`; the hook only turns the engine's `ask` into `allow` or returns the engine's verdict | Must | AC5, AC7 |
| FR3 | Record each allow in the worker's agent record tool-call summary as `auto-approved validation <id>` | Should | AC8 |
| FR4 | Keep each stage worker's worktree path from its spawn request and use it as the only allowed root | Must | AC1, AC5 |
| FR5 | Accept the heavy-job pool wrapper only with the installed plugin's own `scripts/sdlc-heavy-pool.mjs` path | Must | AC4 |

## Out of Scope

- Approving unregistered commands, git or gh operations, or main-session commands
- Commands run inside a smoke clone
- Changing the worker permission mode
- Validations of providers other than `builtin.command`

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #679 | 2026-12-01 | Initial feature spec |
