# Defect Report: Fix interactive commands refused in Claude Desktop sessions whose surface roster is empty

**Issue**: #645
**Date**: 2026-11-28
**Status**: Approved
**Author**: Claude Code
**Related Spec**: specs/638-run-interactive-commands-in-claude-desktop-and-remote-sessions-and-dispose-of-finished-sdlc-execute-stage-workers/

## Reproduction

1. Install nmg-sdlc 4.26.0 and open a Code session in Claude Desktop (an SDK-hosted session: `session.start` reports `surface: null` and `isInteractive: false`).
2. Run `/sdlc-draft-issue` as the first message.
3. The session prints `Run /sdlc-draft-issue in the TUI.` and nothing else happens.

A hooks module loaded with `--plugin-dir` on Claude Code 2.1.331 reads the same state: in an SDK-hosted stream-json session whose host answers questions, `$.session.surfaces()` is `[]`, `$.tool.list()` includes `AskUserQuestion`, and `$.command.run({ command: 'plan' })` rejects with `no command named /plan in this session`. Under `claude -p`, `$.session.surfaces()` is `[]` and `$.tool.list()` has no `AskUserQuestion`.

## Expected vs Actual

| | Description |
|---|-------------|
| **Expected** | In a session that can ask the person questions, an interactive `/sdlc-*` command renders its workflow, enters plan mode, and submits the workflow as the person's prompt, whether or not a surface is attached |
| **Actual** | The command prints `Run /<command> in the TUI.` and exits 2 whenever the surface roster is empty, which it is in Claude Desktop. Past that gate, plan mode could not be entered there either, because the session has no `/plan` command |

## Acceptance Criteria

### AC1: Interactive commands run in an SDK-hosted session that can ask questions

**Given** a session whose `$.session.surfaces()` is empty, whose `$.tool.list()` includes `AskUserQuestion`, and where `$.command.run({ command: 'plan' })` rejects
**When** an interactive `/sdlc-*` command runs
**Then** the hooks module renders the workflow, enters plan mode by calling the `EnterPlanMode` tool, and submits the workflow as the person's prompt
**And** it does not print `Run /<command> in the TUI.`

### AC2: Headless runs keep refusing

**Given** a session whose `$.session.surfaces()` is empty and whose `$.tool.list()` does not include `AskUserQuestion`, or rejects
**When** an interactive `/sdlc-*` command runs
**Then** it prints `Run /<command> in the TUI.` and exits 2
**And** no workflow is rendered and neither `/plan` nor `EnterPlanMode` is called

### AC3: Sessions where /plan runs are unchanged

**Given** a session where builtin `/plan` runs
**When** an interactive `/sdlc-*` command runs or a write-spec Continue is due
**Then** plan mode is entered through builtin `/plan`
**And** the `EnterPlanMode` tool is not called

### AC4: The write-spec Continue follows the same rule

**Given** a merged write-spec publication and an empty prompt box
**When** the turn ends in a session as in AC1
**Then** the hooks module enters plan mode through `EnterPlanMode` and submits the Continue prompt
**And** in a session as in AC2 it shows the pending-continuation toast instead

### AC5: A failed plan-mode entry is reported

**Given** a session as in AC1 whose `EnterPlanMode` call rejects or is denied
**When** an interactive `/sdlc-*` command runs
**Then** no workflow prompt is submitted
**And** the toast `NMG SDLC: /<command> could not enter plan mode; run it again.` is shown

## Functional Requirements

| ID | Requirement | Priority |
|----|-------------|----------|
| FR1 | A session has a UI for interactive commands when its surface roster is non-empty or its tool list includes `AskUserQuestion`. `runInteractive` and `submitContinuation` use the same test | Must |
| FR2 | `submitInPlanMode` runs builtin `/plan` and, when that rejects, calls the `EnterPlanMode` tool. A rejected or denied tool call returns the existing could-not-enter-plan-mode outcome | Must |
| FR3 | `/sdlc-execute` is unchanged: `headlessRun` keeps the value `!interactive || roster empty`, and execute is never refused by this gate | Must |
| FR4 | `README.md`, `references/claude-code-tooling.md` and `references/interactive-gates.md` state the corrected rule | Should |

## Out of Scope

- Changing what `/sdlc-execute` treats as headless
- Drawing new UI in Claude Desktop
- Changing the refusal text or its exit code

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #645 | 2026-11-28 | Initial defect report |
