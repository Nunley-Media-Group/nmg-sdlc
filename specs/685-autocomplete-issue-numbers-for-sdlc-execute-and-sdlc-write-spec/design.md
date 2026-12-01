# Design: Autocomplete issue numbers for /sdlc-execute and /sdlc-write-spec

**Issue**: #685
**Date**: 2026-12-01
**Status**: Approved
**Author**: Claude Code

## Overview

The hooks module keeps two cached issue lists, loaded in the background from the existing helpers, and adds a `prompt.autocomplete` hook for `#` tokens that answers `/sdlc-execute` and `/sdlc-write-spec` arguments from those caches. Neither helper changes.

## Architecture

- `src/host-events.mjs` (no Node built-ins) gains pure helpers:
  - `issueListFromHelper({ exitCode, stdout })`: returns the `issues` array as `[{ number, title }]` only when `exitCode === 0`, `stdout` parses as an object with `ok: true`, and every row has a positive safe-integer `number` and a string `title`; otherwise `null`. Never throws.
  - `issueAutocomplete({ text, token, start }, lists)`: returns `null` unless `token` matches `^#\d*$` and the text before `start`, with leading whitespace removed, is exactly `/sdlc-execute` or `/sdlc-write-spec` followed by whitespace and any earlier argument tokens; picks `lists.execute` or `lists.writeSpec`; returns `null` when that list is `null`; otherwise the rows `{ text: "#N", label: "#N", description: title }` for every issue whose decimal number starts with the typed digits, in ascending number order.
- `hooks/register.ts`:
  - module state `issueLists = { execute: null, writeSpec: null }`, `loadedAt = { execute: 0, writeSpec: 0 }`, `loading = { execute: false, writeSpec: false }`, and `ISSUE_LIST_TTL_MS = 300_000`, `ISSUE_LIST_TIMEOUT_MS = 120_000`.
  - `loadIssueList($, which)`: returns at once when `loading[which]`; sets it; runs `['node', `${$.plugin.root}/scripts/sdlc-execute.mjs`, 'list-specified']` or `['node', `${$.plugin.root}/scripts/publish-approved-spec.mjs`, 'missing-spec-created']` with `$.process.run` in the session cwd; stores `issueListFromHelper` only when it is non-null (a failed reload keeps the last good list) and sets `loadedAt[which]`; clears `loading[which]` in `finally`; swallows every error.
  - `session.start`: after the existing work, `$.clock.after(1, …)` checks `hasUi($)` and, when true, starts `void loadIssueList` for both lists.
  - `on('prompt.autocomplete', { token: /^#/ }, …)`: computes `issueAutocomplete(e, issueLists)`; when the matched list is stale (`now - loadedAt >= ISSUE_LIST_TTL_MS`) and `hasUi`, starts `void loadIssueList` for it; returns `next(e)` unchanged when the rows are `null`, otherwise `{ suggestions: [...(await next(e)).suggestions, ...rows] }`.

## API / Interface Changes

- New exports `issueListFromHelper` and `issueAutocomplete` in `src/host-events.mjs` and their declarations in `src/host-events.d.mts`.
- No command, CLI, or file format changes; `ARGUMENT_HINTS` stays.

## Error and state paths

- Helper exits non-zero, times out, throws, or prints invalid JSON: the cache keeps its last value (initially `null`), so no rows are added (AC3).
- List not loaded yet: no rows added (AC3).
- Other commands, plain prompts, or non-`#` tokens: `next(e)` passes unchanged (FR2).
- Headless: no list ever loads (FR3).

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #685 | 2026-12-01 | Initial feature design |
