# Design: Offer to resume abandoned delivery runs when a session starts

**Issue**: #684
**Date**: 2026-12-01
**Status**: Approved
**Author**: Claude Code

## Overview

After `session.start` returns, the hooks module runs `scripts/sdlc-status.mjs --project <cwd> --json` in the background, picks the abandoned `code` runs from `parallel.repository.inFlight`, and raises one toast plus one prompt-box suggestion. The status script and its output are unchanged.

## Architecture

- `src/host-events.mjs` (no Node built-ins) gains the pure helper `abandonedRunsNotice({ exitCode, stdout })`:
  - returns `null` unless `exitCode === 0`, `stdout` parses as a JSON object, and `parallel.repository.inFlight` is an array;
  - keeps entries with `kind === "code"`, `leaseHeld === false`, a positive safe-integer `issue`, and a non-empty string `stage`; deduplicates by issue (first entry wins) and sorts ascending;
  - returns `null` when none remain; otherwise `{ toast, suggestion }` where `toast` is `NMG SDLC: ` + the clauses `#N stopped at <stage> (controller not running); /sdlc-execute #N resumes it.` joined with one space, and `suggestion` is `/sdlc-execute #<lowest>`. Never throws.
- `hooks/register.ts`:
  - `session.start`: after the existing work, `$.clock.after(1, () => { void offerAbandonedRuns($) })`, so the handler returns without waiting.
  - `offerAbandonedRuns($)`: one `try/catch` that swallows every error: return unless `hasUi($)`; run `['node', `${$.plugin.root}/scripts/sdlc-status.mjs`, '--project', await $.session.cwd(), '--json']` with `$.process.run` and `ABANDONED_STATUS_TIMEOUT_MS = 60_000`; compute `abandonedRunsNotice`; when non-null, `$.ui.toast(toast)` and `void $.prompt.suggest({ text: suggestion })`.

## API / Interface Changes

- New export `abandonedRunsNotice` in `src/host-events.mjs` and its declaration in `src/host-events.d.mts`.
- No command, CLI, or file format changes.

## Error and state paths

- Not a git repository (status exits non-zero, or `parallel` is null), non-zero exit, timeout, thrown `process.run`, or invalid JSON: nothing shown (AC3).
- No qualifying entry: nothing shown (AC2); the existing session-start test that expects no toast keeps passing with a status answer that has no abandoned entries.
- Headless (`hasUi` false): the status script never runs (FR2).
- The host already hides a suggestion while the box holds text or a turn runs.

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #684 | 2026-12-01 | Initial feature design |
