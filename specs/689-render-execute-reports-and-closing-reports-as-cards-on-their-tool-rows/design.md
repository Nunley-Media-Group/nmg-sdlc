# Design: Render execute reports and closing reports as cards on their tool rows

**Issue**: #689
**Date**: 2026-12-01
**Status**: Approved
**Author**: Claude Code

## Overview

A pure parser turns a controller command's stdout into card data. A `ui.render` hook on Bash tool rows draws the original row and, under it, one card per parsed report or delivered issue. Nothing the controller prints changes.

## Architecture

- `src/execute-report-cards.mjs` (new, no Node built-ins) with `src/execute-report-cards.d.mts`:
  - `CLOSING_REPORT_LINE`: the regular expression moved unchanged from `scripts/sdlc-closing-report.mjs`, which now imports and re-exports it.
  - `isExecuteReportCommand(command)`: true when the string matches `sdlc-execute\.mjs["']?\s+(supervise|wait|decide)\b`.
  - `parseExecuteOutput(stdout)` → `{ reports, closings }` or `null` when both would be empty or `stdout` is not a string. Never throws.
    - `reports`: for each line `NMG_SDLC_EXECUTE_REPORT: session <S> seq <Q> (<kind> report for #<N> <stage>)`, the lines after it up to the next line that is exactly `Answer with exactly one command:` are parsed as JSON. A block whose JSON does not parse or is not an object is skipped. Each entry is `{ issue, stage, kind, gate, findings, reason, decisions }` from the JSON: `gate` is the string or `null`; `findings` is `verification.issues.length` when that is an array, else `null`; `reason` is the string or `null`; `decisions` is the string entries of `decisions`, else `[]`.
    - `closings`: for each line `#<N>: MERGED and CLOSED`, the entry `{ issue, criteria, validationsNotRun, openRelated, unreadable }` built from the lines for the same `#<N>` that match `CLOSING_REPORT_LINE`: `AC<k> <title> — <evidence>` (split at the last ` — `) → `criteria: [{ id, title, evidence }]`; `validations not run: <list>` → the comma-separated entries, `[]` for `none`; `open related issues: <list>` → the numbers, `[]` for `none`; `closing report: <part> could not be read` → `unreadable: [<part>]`.
- `hooks/register.ts`: `on('ui.render', { component: 'ToolUse' }, …)`:
  - Returns `next(e)` unless `e.props.tool` is `Bash`, `e.props.isRunning` is false, `e.props.input.command` is a string passing `isExecuteReportCommand`, `e.props.output.stdout` is a string, and `parseExecuteOutput` returns non-null.
  - Otherwise returns a column `Box` whose first child is `await next(e)` and whose following children are the cards.
  - Report card rows: `#<issue> <stage> · <kind> report`; `gate: <gate>` when non-null; `findings: <n>` when non-null; `check-in reason: <reason>` when non-null; `decisions: <a, b, c>`.
  - Closing card rows: `#<issue> MERGED and CLOSED`; one two-column row per criterion (`<id> <title>` | `<evidence>`); `validations not run: <list or none>`; `open related issues: <#A, #B or none>`; one row `closing report: <part> could not be read` per unreadable part.

## API / Interface Changes

- New module `src/execute-report-cards.mjs`; `scripts/sdlc-closing-report.mjs` keeps exporting `CLOSING_REPORT_LINE` (same object).
- No command, CLI, or output format changes.

## Error and state paths

- Non-Bash row, other command, running call, missing or non-string stdout, or nothing parsed: `next(e)` unchanged (AC3).
- One malformed report block among several: that block is skipped; the rest draw.

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #689 | 2026-12-01 | Initial feature design |
