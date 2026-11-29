# Root Cause Analysis: Fix interactive commands refused in Claude Desktop sessions whose surface roster is empty

**Issue**: #645
**Date**: 2026-11-28
**Status**: Approved
**Author**: Claude Code
**Related Spec**: specs/638-run-interactive-commands-in-claude-desktop-and-remote-sessions-and-dispose-of-finished-sdlc-execute-stage-workers/

## Root Cause

`runInteractive` in `hooks/register.ts` refuses a non-execute command when `$.session.surfaces()` is empty, and `submitContinuation` skips the write-spec Continue on the same test. #638 assumed the roster of a Claude Desktop session includes `desktop`. The roster holds only attached surfaces: an SDK-hosted session draws nowhere until a client attaches (`ui_attach`, or its first ask to draw). nmg-sdlc draws nothing, so the roster of a Desktop session is empty when a command runs. The #638 tests stub the roster as `['desktop']`, so they pass.

Past the gate, `submitInPlanMode` enters plan mode only through `$.command.run({ command: 'plan' })`. An SDK-hosted session has no `/plan` command, so the call rejects and the command ends with the could-not-enter-plan-mode toast.

## Affected Code

| File | Symbol / Area | Role |
|------|---------------|------|
| `hooks/register.ts` | `runInteractive` | Refuses interactive commands when the roster is empty |
| `hooks/register.ts` | `submitContinuation` | Skips the write-spec Continue when the roster is empty |
| `hooks/register.ts` | `submitInPlanMode` | Enters plan mode through builtin `/plan` only |
| `hooks/register.test.ts` | `engine` world, surface-roster tests | Stubs a `desktop` roster the real host does not report |

## Fix Strategy

Add `hasUi($)` in `hooks/register.ts`: true when `$.session.surfaces()` is non-empty; otherwise true when `$.tool.list()` includes a tool named `AskUserQuestion`; false when that call rejects. The host offers `AskUserQuestion` only where someone can answer it, and the interactive workflows need exactly that tool. The roster is read first, so a session with a surface makes no `tool.list` call.

`runInteractive` reads the roster once. It refuses a non-execute command only when the roster is empty and `hasUi` is false. `headlessRun` keeps `!interactive || roster empty`, so execute is unchanged. `submitContinuation` replaces its roster test with `!(await hasUi($))`.

`submitInPlanMode` keeps running builtin `/plan` first. When that rejects, it calls `$.tool.call({ tool: 'EnterPlanMode' })`. A rejection or a `{ deny }` answer logs to debug as today and returns false. The `EnterPlanMode` call is idempotent in the host: a second call in plan mode answers `Entered plan mode` again.

## Changes

| File | Change | Behavioral reason |
|------|--------|-------------------|
| `hooks/register.ts` | Add `hasUi`; use it in `runInteractive` and `submitContinuation` | AC1, AC2, AC4, FR1, FR3 |
| `hooks/register.ts` | `submitInPlanMode` falls back to the `EnterPlanMode` tool when `/plan` rejects | AC1, AC3, AC4, AC5, FR2 |
| `hooks/register.test.ts` | World gains the session's tool names, a switch that makes `/plan` reject, and a record of `EnterPlanMode` calls; add the regression scenarios | AC1–AC5 |
| `README.md`, `references/claude-code-tooling.md`, `references/interactive-gates.md` | Say that a session with an attached surface or `AskUserQuestion` runs interactive commands, and that plan mode is entered through `/plan` or `EnterPlanMode` | FR4 |

## Blast Radius

Sessions with a non-empty roster take the same path as before and make no new host call. A `claude -p` run has no `AskUserQuestion` tool and keeps the refusal. An SDK client that enables `AskUserQuestion` now runs interactive commands; that is the intended outcome, because such a host answers the questions. `/sdlc-execute` reads only `headlessRun` and the model gate, which do not change.

## Alternatives Considered

| Option | Decision | Reason |
|--------|----------|--------|
| Detect the UI by the `AskUserQuestion` tool when the roster is empty | Selected | It is the capability the workflows need, and it differs between Desktop and `claude -p` |
| Read `CLAUDE_CODE_ENTRYPOINT` through `$.env.get` | Rejected | An undocumented host variable that names one host, not a capability |
| Check `$.command.list()` for `plan` before choosing the entry | Rejected | Trying `/plan` and falling back also covers a `/plan` that is listed but fails |

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #645 | 2026-11-28 | Initial defect design |
