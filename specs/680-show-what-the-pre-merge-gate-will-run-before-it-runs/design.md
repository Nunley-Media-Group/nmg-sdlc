# Design: Show what the pre-merge gate will run before it runs

**Issue**: #680
**Date**: 2026-12-01
**Status**: Approved
**Author**: Claude Code
**Related Spec**: specs/658-explain-what-a-verification-gate-will-run-and-warn-when-no-validation-is-registered/

## Overview

The explanation module gains a structured form of what it already prints. The verification runtime gains a preview mode that follows the gate's path up to the explanation and returns that structure without running or recording anything. The CLI exposes it as `--mode preview`. The controller calls the CLI once per gate dispatch, prints three kinds of line from the result, and attaches the object to the gate's stage report.

## Architecture

### `src/sdlc-selection-explanation.mjs`

- Extract the per-validation reason logic of `validationLines` into `validationReasons(args)`, returning `[{ id, applicable, reason, runs, carried }]` for every registered validation. `runs` is true for the reasons `runs every test`, `runs the <n> selected test(s)` and every `runs: …` reason; false for `not run: not applicable to this change`, `carried: …`, `runs no test (none selected)` and `passes without running: …`. `carried` is true only for the `carried: …` reason. `validationLines` is rebuilt on it and prints the same text as before.
- New export `selectionPreview(args)` taking the same arguments as `explainSelection` plus `headSha`. It returns `{ headSha, validations, selected, nonCodeWholeSuite, nonCodePaths, empty, carriedFrom }`:
  - `validations`: the applicable entries of `validationReasons`, as `{ id, reason, runs, carried }`;
  - `selected`: ids with `runs: true`;
  - `nonCodePaths`: when `selection.mode === 'all'` and `selection.reason === 'fallback_path'` and no `carriedFrom`, the `fallbackForcers` of `selectionPaths` as `{ path, kind }` when there is at least one and every one has a non-null `nonCodeKind`; otherwise `[]`;
  - `nonCodeWholeSuite`: `nonCodePaths.length > 0`;
  - `empty`: no entry has `runs` and none has `carried`;
  - `carriedFrom`: the argument or `null`.

### `src/sdlc-verification-runtime.mjs`

- `runSteeringValidations` accepts `previewOnly = false`. It is honoured only for the `change` tier with an issue.
- With `previewOnly`, `prior` and `carry` are computed as for a real gate. In the fully carried branch it returns `{ preview, explanation }` built with `carriedFrom`, before `writeVerificationArtifact`. Otherwise it resolves the change selection as the gate does (which stores it), builds the explanation and `selectionPreview` at the existing `explain(...)` point, and returns `{ selection, preview, explanation }` before any validation runs.
- `selectOnly` additionally returns `explanation`.
- A failure in `previewOnly` is rethrown like `selectOnly`'s and writes no artifact.
- `headSha` is the checkout's `HEAD` as the runtime's identity helpers already read it.

### `scripts/sdlc-verify-steering.mjs`

- `--mode` accepts `select` or `preview`; either is refused with `--tier full`.
- `--mode select` prints `{ ok: true, selection, explanation }`.
- `--mode preview` passes `previewOnly: true` and prints `{ ok: true, preview, explanation }`. The explanation still goes to stderr through `onExplain`.

### `scripts/sdlc-execute.mjs`

- New helper `gatePreview({ cwd, issue, spec, base, runId, run })`: runs `process.execPath` with the plugin's `scripts/sdlc-verify-steering.mjs`, `--project <cwd> --issue <N> --spec <spec> --base <base> --mode preview --controller-run-id <runId>`, in `cwd`. It returns `{ preview }` when the exit status is 0 and stdout parses to `{ ok: true, preview }` with an array `validations`; otherwise `{ reasonCode }` from the JSON's `reasonCode`, or `gate_preview_failed`.
- New pure helper `gatePreviewLines(issue, preview)`:
  1. `#N: gate will run: <selected joined by ", " or "nothing">`, followed by ` — <id>: <reason>; …` over `preview.validations` when that list is not empty;
  2. when `preview.nonCodeWholeSuite`: `#N: gate whole-suite forced by non-code files: <path> (<kind>), …`;
  3. when `preview.empty`: `#N: warning: gate runs no validations`.
- In the dispatch loop, for `step === 'verify'` with `phase === 'gate'`, after queue-head integration, version preparation and `bindGuidance`, and before the worker is spawned: call `gatePreview` once for the current head, push its lines (or `#N: gate preview unavailable: <reasonCode>`) to `output`, and pass the preview to the stage supervision so `decide({ kind: 'stage', … })` includes `gatePreview` on that dispatch's stage reports. A head already previewed in this invocation is not previewed again.

## API / Interface Changes

- New exports: `validationReasons`, `selectionPreview` (`src/sdlc-selection-explanation.mjs`); `gatePreviewLines` (`scripts/sdlc-execute.mjs`).
- `runSteeringValidations` option `previewOnly`; `--mode preview`; `explanation` in `--mode select` JSON.
- Stage report field `gatePreview` on gate dispatches.

## Data / Storage Changes

None beyond the selection cache the gate already writes. A preview writes no `.nmg-sdlc/verification/<N>.json`.

## Error and state paths

- Preview command exits non-zero, prints invalid JSON, or lacks `preview.validations`: `#N: gate preview unavailable: <reasonCode>`; the gate is dispatched (AC7).
- Selection call fails inside the preview: the selection resolves to `mode: all` with `reason: selection_failed`, as it does for the gate, and the preview reports `runs every test`.
- No validation registered: `validations` is empty, `empty` is true (AC3).
- Fully carried gate: no selection call (AC5).

## Alternatives Considered

- Calling `selectOnly` for the preview: rejected, because it skips the carry check, so it would spend a selection call the gate would not make and would describe a carried gate as running tests.
- Parsing the explanation text in the controller: rejected in favour of a structured object from the module that owns the text.

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #680 | 2026-12-01 | Initial feature design |
