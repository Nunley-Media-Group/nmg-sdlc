# Design: Suggest the next nmg-sdlc command in the prompt box

**Issue**: #683
**Date**: 2026-12-01
**Status**: Approved
**Author**: Claude Code

## Overview

At the end of a main-loop turn that ran an `/sdlc-*` command, the hooks module reads `nextAction` from `scripts/sdlc-status.mjs --json` in the background and proposes `nextAction.command` with `$.prompt.suggest`. Nothing about the status script, its output, or any command changes.

## Architecture

- `src/host-events.mjs` (no Node built-ins) gains two pure helpers:
  - `isSdlcCommandName(name)`: true for `sdlc-<kebab>` with an optional `nmg-sdlc:` prefix (covers the hooks-module commands and the file-backed `/sdlc-status`, `/sdlc-verify-code`, `/sdlc-open-pr`, `/sdlc-verify-full`).
  - `statusSuggestion({ exitCode, stdout })`: returns `nextAction.command` only when `exitCode === 0`, `stdout` parses as a JSON object, `nextAction.command` is a non-empty string beginning `/sdlc-`, and `nextAction.manualRepairRequired === false`; otherwise `null`. Never throws.
- `hooks/register.ts`:
  - module state `sdlcTurn = false` and `turnSeq = 0`.
  - `runInteractive` sets `sdlcTurn = true` once its gates pass (typed and pasted commands alike).
  - `prompt.submit` (composer/bridge, non-meta): sets `sdlcTurn = isSdlcCommandName(e.command?.name)` when `e.command` is present; a plain prompt with no command clears it. Plugin-submitted turns (workflow, Continue) keep it.
  - `turn.step` main-loop branch increments `turnSeq`.
  - `turn.complete` main-loop branch, after the existing goal / write-spec handling: when `sdlcTurn` is true, no goal was scheduled at this turn end, `writeSpec.pending` and `writeSpec.exitPending` are false, and no unfinished `bridge` exists, call `void suggestNext($, turnSeq)`.
  - `suggestNext($, seq)`: inside one `try/catch` that swallows every error: return unless `hasUi($)`; return unless `(await $.prompt.read()).text === ''`; run `['node', `${$.plugin.root}/scripts/sdlc-status.mjs`, '--project', cwd, '--json']` with `$.process.run` and `STATUS_TIMEOUT_MS = 60_000`; compute `statusSuggestion`; return when `null` or `turnSeq !== seq`; `void $.prompt.suggest({ text })`. No toast, notify, or log on any failure path.

## API / Interface Changes

- New exports `isSdlcCommandName` and `statusSuggestion` in `src/host-events.mjs` (and its `.d.mts` declaration).
- No command, CLI, or file format changes.

## Error and state paths

- Status exit non-zero, timeout, thrown `process.run`, empty or invalid JSON, missing `nextAction`: no suggestion, nothing shown (AC3).
- `manualRepairRequired` true or not `false`: no suggestion (AC2).
- Headless (`hasUi` false): status never runs (FR2).
- Execute bridge active, Continue pending, Finished nudge pending, or text in the box: status never runs (FR3).
- A later main-loop turn started before status returns: result dropped (FR4); the host also hides a suggestion while a turn runs or the box holds text.

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #683 | 2026-12-01 | Initial feature design |
