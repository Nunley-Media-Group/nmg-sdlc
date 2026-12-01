# Design: Notify the person when /sdlc-execute finishes or stops

**Issue**: #678
**Date**: 2026-12-01
**Status**: Approved
**Author**: Claude Code
**Related Spec**: specs/638-run-interactive-commands-in-claude-desktop-and-remote-sessions-and-dispose-of-finished-sdlc-execute-stage-workers/

## Overview

The bridge in `hooks/register.ts` already detects the terminal `result.json` in `tick` and calls `stopBridge`. At that point it now reads the outcome, builds one notice text with a pure helper, and raises it through `$.ui.notify`, falling back to `$.ui.toast`. Nothing about the controller, its output, or its exit code changes.

## Architecture

- `src/execute-host.mjs` (imported by the hooks module, no Node built-ins) gains `executeOutcomeNotice({ status, lines })`:
  - returns `null` unless `status` is an integer and `lines` is an array of strings;
  - status 0 with lines matching `/^#(\d+): MERGED and CLOSED$/`: `#A, #B merged and closed` (issue numbers in line order, deduplicated);
  - status 0 without such a line: `/sdlc-execute finished`, plus `: <first non-empty line>` when one exists;
  - non-zero status: `/sdlc-execute stopped: <detail>`, where `<detail>` is the first non-empty trimmed line with a leading `/sdlc-execute stopped: ` removed, or `controller_failed` when none.
- `hooks/register.ts`:
  - a module-level `notifiedSessions = new Set<string>()`;
  - in `tick`, when `names.includes(RESULT_FILE)`: call `stopBridge(state)`, then `await notifyOutcome($, state)` before returning;
  - `notifyOutcome($, state)`: return if `notifiedSessions.has(state.session)`; add it; return if `(await $.session.surfaces()).length === 0`; read the outcome (below); return if `executeOutcomeNotice` gives `null`; call `$.ui.notify(text, { title: 'nmg-sdlc', key: state.session, untilBack: true })`; if it resolves `isSent: false` or rejects, `$.ui.toast(text)`.
  - Outcome source: `readJsonFile` of `${state.cwd}/${executeResultPath(state.claudeSessionId)}`; use `{ status, lines }` when `schemaVersion === 1` and `session === state.session`. Otherwise `readJsonFile` of `${state.dir}/result.json` and use `{ status, lines }` with `lines` = `stdout` split on newlines for status 0, and `${stderr}\n${stdout}` split on newlines otherwise.

## API / Interface Changes

- New export `executeOutcomeNotice` in `src/execute-host.mjs`.
- No command, CLI, or file format changes.

## Data / Storage Changes

None. Both result files are read only.

## Error and state paths

- Unreadable or malformed result in both sources: no notification; the bridge still stops.
- `$.ui.notify` rejects (hook deny or write failure) or resolves `isSent: false`: toast with the same text.
- Empty surface roster (`claude -p`, SDK without a client): nothing raised (AC3).
- The session id is recorded before any await that could fail, so a second bridge or tick for the same session never notifies again (AC4).
- Notification errors are caught inside `tick`'s existing `try`, so they never affect the controller.

## Alternatives Considered

- Gating on `interactive` / `headlessRun`: rejected, because a Claude Desktop roster reports `isInteractive: false` and would lose its notification.

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #678 | 2026-12-01 | Initial feature design |
