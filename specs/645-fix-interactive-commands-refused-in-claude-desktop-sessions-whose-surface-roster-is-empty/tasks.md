# Tasks: Fix interactive commands refused in Claude Desktop sessions whose surface roster is empty

**Issue**: #645
**Date**: 2026-11-28
**Status**: Approved
**Author**: Claude Code
**Related Spec**: specs/638-run-interactive-commands-in-claude-desktop-and-remote-sessions-and-dispose-of-finished-sdlc-execute-stage-workers/

## Implementation Tasks

### T001: Correct the Root Cause

**File(s)**: `hooks/register.ts`
**Type**: Modify
**Depends**: none
**Acceptance**:
- FR1: `hasUi($)` returns true for a non-empty `$.session.surfaces()` without calling `$.tool.list()`; otherwise it returns whether `$.tool.list()` has a tool named `AskUserQuestion`, and false when that call rejects.
- FR1: `runInteractive` refuses a non-execute command with `{ text: interactiveHeadlessMessage(name).trimEnd(), exitCode: 2 }` only when `hasUi` is false. `submitContinuation` shows the pending-continuation toast when `hasUi` is false or the prompt box is not empty.
- FR2: `submitInPlanMode` runs `$.command.run({ command: 'plan', args: '' })`; when it rejects, it calls `$.tool.call({ tool: 'EnterPlanMode' })`. It returns false, after a debug log, when that call rejects or answers `{ deny }`; otherwise it submits the prompt and returns true.
- FR3: `headlessRun` is still `!interactive || roster empty`, and `/sdlc-execute` is never refused by `hasUi`.
- The module still imports no Node built-ins.

### T002: Implement the Regression Scenarios

**File(s)**: `hooks/register.test.ts`
**Type**: Modify
**Depends**: T001
**Acceptance**:
- The `engine` world answers `tool.list` from a `tools` name list (default: includes `AskUserQuestion` exactly when the world is interactive or has a surface), can make `command.run` of `plan` reject, and records each `EnterPlanMode` tool call.
- `@SCN001` (AC1): with an empty roster, `AskUserQuestion` listed and `/plan` rejecting, `/sdlc-draft-issue` renders its workflow, records one `EnterPlanMode` call, submits the workflow as the person's prompt, shows no toast, and its result does not contain `in the TUI`.
- `@SCN002` (AC2): with an empty roster and no `AskUserQuestion`, and again with `tool.list` rejecting, every interactive command except `/sdlc-execute` answers `Run /<command> in the TUI.` with exit code 2, renders nothing, and records no `/plan` run and no `EnterPlanMode` call.
- `@SCN003` (AC3): with a `terminal` roster where `/plan` runs, an interactive command and a write-spec Continue each record `/plan` and no `EnterPlanMode` call.
- `@SCN004` (AC4): after a merged publication with an empty prompt box, the AC1 session records an `EnterPlanMode` call and the Continue prompt; the AC2 session shows the pending-continuation toast and submits nothing.
- `@SCN005` (AC5): in the AC1 session, when `EnterPlanMode` rejects, and again when it answers `{ deny }`, no prompt is submitted and the toast is `NMG SDLC: /sdlc-draft-issue could not enter plan mode; run it again.`
- Each test cites its `@SCN` tag and `#645` in its title. `@SCN001` fails without T001 and passes with it.
- The existing #638 surface-roster tests still pass. `claude plugin test .` passes.

### T003: Correct the Documentation

**File(s)**: `README.md`, `references/claude-code-tooling.md`, `references/interactive-gates.md`, `CHANGELOG.md`
**Type**: Modify
**Depends**: T001
**Acceptance**:
- FR4: each of the three documents states that an interactive command runs in a session with an attached surface or with the `AskUserQuestion` tool, such as Claude Desktop, and is refused only in a session with neither.
- FR4: `references/interactive-gates.md` states that plan mode is entered through builtin `/plan`, or through the `EnterPlanMode` tool where the session has no `/plan` command.
- `CHANGELOG.md` has one `[Unreleased]` bullet under `### Fixed` that ends with `(#645)`.
- `node scripts/skill-inventory-audit.mjs --check` and `node scripts/verify-plugin-surface.mjs --root . --label repository` exit 0.

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #645 | 2026-11-28 | Initial defect tasks |
