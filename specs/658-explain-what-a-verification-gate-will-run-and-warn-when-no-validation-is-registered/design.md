# Design: Explain what a verification gate will run and warn when no validation is registered

**Issue**: #658
**Date**: 2026-11-29
**Status**: Approved
**Author**: Claude Code

## Overview

A new module `src/sdlc-selection-explanation.mjs` builds a plain-text explanation from data the gate already holds: the loaded runtime, the changed paths, the resolved selection, the docs-only and rejection outcome, and the version-only paths. `runSteeringValidations` calls an optional `onExplain(text)` callback once, after the selection is resolved and before any validation executes. `scripts/sdlc-verify-steering.mjs` writes that text to stderr, so stdout keeps its JSON. A manifest with zero validations adds a `warnings` entry to the gate artifact, and the CLI prints it.

## Architecture

- `src/sdlc-selection-explanation.mjs` (new). Its only imports are `fallbackPathsOf` from `./sdlc-test-selection.mjs` and `matches` from `./sdlc-glob.mjs`.
  - `nonCodeKind(path)` returns `"VERSION"`, `"ignore file"`, `"workflow file"`, `"steering text"`, `"documentation"` or `null`, checked in that order:
    - basename `VERSION`;
    - basename matching `^\.[A-Za-z0-9_-]*ignore$` (`.gitignore`, `.npmignore`, `.dockerignore`, …);
    - a path under `.github/workflows/` ending `.yml` or `.yaml`;
    - a path under `steering/` ending `.md` or `.txt`;
    - an extension of `.md`, `.mdx`, `.markdown`, `.rst`, `.txt` or `.adoc`.
    The result depends only on the POSIX path string.
  - `fallbackForcers(paths, runtime)` returns `[{ path, glob }]`: one entry per changed path that matches any glob of `fallbackPathsOf(runtime)`. `glob` is the first glob `g` in that list for which `matches(path, [g])` holds.
  - `explainSelection({ issue, runtime, paths, selectionPaths, versionOnly, applies, selection, selectedSurfaces, docsOnly, rejection, carriedFrom })` returns the explanation text (lines joined with `\n`), in this order:
    1. The header `Gate selection for #<issue>: <k> changed path(s)`.
    2. A `Tests:` section:
       - **Selection is null:** `no change selection is declared; validations run their full commands`.
       - **Mode `all`, reason `fallback_path`:** `every test runs`, then one line per forcer: ``changed path `<path>` matches fallback glob `<glob>` ``. When every forcer has a non-null `nonCodeKind`, it adds `only non-code files forced the whole-suite run: <path> (<kind>), …`.
       - **Mode `all`, reason `selection_failed`:** `every test runs: the selection call failed: <detail>`.
       - **Mode `all`, reason `selection_all`:** `every test runs: the selection call answered all`.
       - **Mode `selected` with tests:** `<n> test(s) selected by the gate:selection call (claude:<model>)`, plus `, reused from the stored selection` when `selection.reused`, followed by one indented line per test.
       - **Mode `selected` with none:** `no test selected` (adding ` (docs-only change)` when `docsOnly`).
       - Each path in `versionOnly` adds ``version-only change to `<path>` forces nothing``.
    3. A `Surfaces:` line listing `selectedSurfaces`, each required one marked `(required)`, or `none`.
    4. A `Validations:` section, one line per registered validation in manifest order, as `<id>: <reason>`:
       - `!applies(v)` → `not run: not applicable to this change`.
       - `v.selection === true` with a selection → `runs every test`, `runs the <n> selected test(s)`, or `runs no test (none selected)`.
       - Bound to a surface, with a selection → `runs: surface <ids> selected` or `passes without running: no bound surface selected`.
       - `when.kind === "changed_paths"` → ``runs: changed path `<first matching path>` matches its condition``.
       - `always` → `runs: always`; any other kind → `runs: condition <kind> holds`.
       - When `carriedFrom` is set, every applicable line is instead `carried: passed at <carriedFrom>, nothing it depends on changed`.
    5. `Rejection: <rejectionSummary(rejection)>` when a rejection is set.
    6. When `runtime.validations.length === 0`, the single line `warning: no_validation_registered: steering/manifest.json registers no validation, so the gate runs nothing`, in place of the Validations section.
- `src/sdlc-verification-runtime.mjs`:
  - `runSteeringValidations` accepts `onExplain` (default no-op). It calls it once:
    - on the carry fast path, just before writing the carried artifact, with `carriedFrom: carry.fromHeadSha`;
    - otherwise right after the selection block (the current `docsOnly`/`rejection` computation) and before `if (selectOnly) return`. The selection-only and the full gate path therefore both explain before any `execute(...)` call.
  - A throw from `onExplain` is caught and ignored. Printing never changes a gate result.
  - When `runtime.validations.length === 0`, the written artifact gets `warnings: [{ reasonCode: "no_validation_registered", summary: "steering/manifest.json registers no validation, so the gate ran nothing" }]`. Otherwise the artifact has no `warnings` key. `ceiling` and `coverage` are computed exactly as today.
- `scripts/sdlc-verify-steering.mjs`:
  - Passes `onExplain: (text) => process.stderr.write(`${text}\n`)`.
  - `--mode select` stdout keeps `ok` and `selection` unchanged. Since #680 it is `{ ok: true, selection, explanation }`.
  - Gate mode adds `warnings` to its stdout JSON only when the artifact has warnings, and prints each one on stderr as `warning: <reasonCode>: <summary>`.

## API / Interface Changes

| Interface | Input | Output / Error | Behavior |
|-----------|-------|----------------|----------|
| `runSteeringValidations({ onExplain })` | `(text: string) => void` | none | Called once, before any validation runs |
| `explainSelection(...)` | gate state listed above | `string` | Deterministic explanation text |
| `nonCodeKind(path)` | POSIX path | class string or `null` | Deterministic classification |
| `fallbackForcers(paths, runtime)` | changed paths, runtime | `[{ path, glob }]` | Each fallback-forcing path with its glob |
| `sdlc-verify-steering.mjs` stderr | — | explanation text; `warning:` lines | Human-readable; stdout JSON unchanged except the gate-mode `warnings` key |
| Gate artifact `.nmg-sdlc/verification/<N>.json` | — | `warnings` (only when non-empty) | `no_validation_registered` entry for zero validations |

## Alternatives Considered

| Option | Decision | Reason |
|--------|----------|--------|
| Print the explanation on stderr | Selected | Callers parse stdout as one JSON object (AC5) |
| Add an `explanation` field to the `--mode select` JSON | Rejected in #658, adopted by #680 | #658 kept stdout exactly `{ ok, selection }`; #680 AC8 adds `explanation` beside them |
| Ask the selection call for a per-test rationale | Rejected | Changes the answer schema, and the issue requires no second call |
| Fail a gate with zero validations | Rejected | Out of scope; the warning is non-failing |

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #658 | 2026-11-29 | Initial feature design |
| #680 | 2026-12-01 | `--mode select` stdout is `{ ok, selection, explanation }` (#680 AC8, FR3) |
