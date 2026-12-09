# Design: Default the execute implement stage to sonnet at high effort

**Issue**: #810
**Date**: 2026-12-09
**Status**: Approved
**Author**: Claude Code
**Related Spec**: specs/568-default-the-execute-implement-stage-to-haiku-at-xhigh-effort-and-verify-to-opus-at-medium-effort/

## Overview

A data change to the two tables in `src/stage-models.mjs`, plus the repository configuration, documentation and tests that repeat the `implement` default. The table-driven machinery from #561 and #568 needs no logic change.

## Architecture

`src/stage-models.mjs` stays the single source of the defaults and the superseded table; `scripts/sdlc-models.mjs` re-exports them, and `scripts/sdlc-execute.mjs` (`stageModel`, `stageEffort`) and `scripts/sdlc-upgrade.mjs` consume them unchanged.

- `ensure` / `completeStageModels` copy `STAGE_MODEL_DEFAULTS[name]` for an absent entry → AC1, AC2.
- `stageModel` / `stageEffort` resolve a fresh implement to the `implement` entry and a repair implement after a failed verify to the `repair` entry → AC5.
- `staleStageDefaults` matches an entry only when both `model` and `effort` equal a pair in `SUPERSEDED_STAGE_MODEL_DEFAULTS[name]`; `refreshStageModelDefaults` replaces only those entries with the current default, keeping other values and key order → AC3, AC4.
- The upgrade detector emits `sdlc-models-defaults` with `entries` from `staleStageDefaults`; its description renders `implement from <old> to sonnet/high`.

## API / Interface Changes

| Interface | Before | After |
|-----------|--------|-------|
| `STAGE_MODEL_DEFAULTS.implement` | `{ model: 'haiku', effort: 'xhigh' }` | `{ model: 'sonnet', effort: 'high' }` |
| `SUPERSEDED_STAGE_MODEL_DEFAULTS.implement` | `[opus/medium]` | `[opus/medium, haiku/xhigh]` (appended; the current default never appears in its own list, so refresh cannot oscillate) |

`verify`'s superseded list (`[opus/high]`) and every other default are unchanged. `src/stage-models.d.mts` is shape-only and needs no change.

## Data / Storage Changes

The repository's `steering/sdlc-models.json`: `implement` → `{ "model": "sonnet", "effort": "high" }`; other entries and key order unchanged.

## Documentation Changes

- `README.md`: the stage model table row for `implement` (default `sonnet`, effort `high`); the Per-project stage models prose names the earlier-default examples `implement` `haiku`/`xhigh` and `opus`/`medium`, and `verify` `opus`/`high`; the JSON example uses `"implement": { "model": "sonnet", "effort": "high" }`.
- `workflows/onboard-project/WORKFLOW.md`: the `ensure` sentence states `implement` `sonnet`/`high`, `verify` `opus`/`medium`.
- `workflows/upgrade-project/references/detection.md` item 17: earlier plugin defaults are `implement` `haiku`/`xhigh` or `opus`/`medium`, and `verify` `opus`/`high`.

## Alternatives Considered

| Option | Decision | Reason |
|--------|----------|--------|
| Change only the tables and the files repeating them | Selected | Detection, completion, refresh and execute resolution are already table-driven |
| Leave `haiku`/`xhigh` out of the superseded list | Rejected | Projects created under #568's default would never be offered the new default |

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #810 | 2026-12-09 | Initial feature design |
