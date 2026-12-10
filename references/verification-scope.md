# Verification Scope Configuration

Read this when `/sdlc-onboard-project` or `/sdlc-upgrade-project` reports a `verification-scope` item. It configures scoped pre-merge verification: one headless Claude selection per gate run, checked by changed-line coverage and a surface map. See `steering-schema.md` for the keys.

## Detect

```bash
node "<plugin-root>/scripts/verification-scope.mjs" detect --root .
```

It prints `{ ok: true, item }`. A `null` item means the configuration is complete: propose nothing. Otherwise the item is digest-bound (`verification-scope:<sha256>`) and lists `findings`:

| Finding | Condition |
|---------|-----------|
| `selection_missing` | No top-level `selection` in `steering/manifest.json` |
| `doc_paths_missing` | `selection` declares no `docPaths`, so no change can be docs-only |
| `selection_command_legacy` | A validation's `selection` is a `{ program, args }` command (named in `legacySelections`); the steering runtime now rejects it |
| `test_coverage_missing` / `test_coverage_invalid` | A `builtin.command` validation exists and `steering/test-coverage.json` is absent or invalid |
| `surfaces_missing` | No `surfaces` map |
| `unaccounted_paths` | Tracked files outside `.nmg-sdlc/`, plus `steering/test-coverage.json` and every non-ignored file its `suite` and `coverage` commands name while they are still untracked, that no `selection.coveragePaths`, surface `sources`, `docPaths` or `fallbackPaths` glob matches. Listed even when `selection` or `surfaces` is missing, so the first proposal sees every path. `unaccountedPaths` holds at most 200 of them and `unaccountedCount` the full count: when the count is larger, choose globs that cover whole directories, not single files |

`pluginProject` is true when `.claude-plugin/plugin.json` exists.

## Derive the proposal

Derive the proposal from the project's structure, read-only, and show it in full in the plan. It is a JSON object `{ selection, surfaces, optIn, testCoverage? }`:

- `selection`: `{ docPaths, fallbackPaths, coveragePaths }`.
  - `docPaths`: documentation and release text a test cannot exercise, such as `README.md`, `CHANGELOG.md`, `REVIEW.md`, `docs/**` and `specs/**`.
  - `fallbackPaths`: files whose reach no diff shows, such as dependency manifests and lockfiles, build and test-runner configuration, CI-invisible tooling, and `steering/manifest.json`. A change to one runs the opted-in validations' whole commands.
  - `coveragePaths`: source and test globs that the coverage command reports on.
- `surfaces`: one entry per independently exercisable part of the product, `{ id, sources, validations? }`. Bind a surface to the validations that exercise it live (for example a smoke or end-to-end provider). Never bind an `optIn` validation to a surface: the steering runtime rejects a validation that is both opted in and named in a surface's `validations`, and the apply restores the original files. Validations not bound to any surface keep running for every change.
  - For a Claude Code plugin (`pluginProject: true`): one surface per command, per agent and per hooks module, with the sources of the workflow, agent file, scripts and references each one uses.
  - Otherwise: one surface per feature or user-facing area, per entry point (CLI, server, worker, job) and per non-code asset group (templates, migrations, static assets, infrastructure).
  - Together with `coveragePaths`, `docPaths` and `fallbackPaths`, the surfaces must account for every path in `unaccountedPaths`, and for each file the apply or the plan adds: `steering/test-coverage.json` and any coverage wrapper script (put both under `fallbackPaths`, since the diff of a coverage command does not show which tests it changes). Also account for the files other approved items of the same upgrade create, such as `steering/sdlc-models.json`, `steering/test-layers.json`, `CHANGELOG.md` or `REVIEW.md`: detection does not list untracked files beyond the coverage config and its wrapper, so they never fail the apply, but once committed a later detection would list them.
- `optIn`: the `change`-tier `builtin.command` test validations to set `selection: true` on. Include every id in `legacySelections`: a legacy command `selection` is converted to `true` only for an opted-in validation, and one left out keeps its command form, which the steering runtime rejects (`verification_scope_apply_invalid`). A missing `tier` becomes `change`.
- `testCoverage`: when the coverage config is missing or invalid, `{ version: 1, suite, coverage }` with stack-appropriate argument-array commands. `coverage` takes test identifiers as trailing arguments, which is how the pre-merge gate runs it, and prints the per-test report `{ version: 1, tests: [{ id, file, lines, branches, outcomes }], executableLines? }`, with repository-relative `path:N` lines. Prefer the test runner's native per-test or per-file coverage, for example Jest or Vitest with V8 coverage, `coverage.py` contexts with pytest, `go test -coverprofile` per package, or `cargo llvm-cov`. When no runner offers per-test data, write a small wrapper that runs each test file with coverage and merges the results.

  A whole-suite run passes no test identifiers and sets `NMG_SDLC_COVERAGE_ALL=1` in the command's environment, and the command must then report every test. Three callers do: the test-layer migration, the controller's first recording of the test map, and a gate run whose selection is whole. A gate run of selected tests does not set that variable. A command should treat a run with no identifiers and no `NMG_SDLC_COVERAGE_ALL=1` as an error or an empty report, not as the whole suite: the gate counts every line the report hits as covered by the selected tests.

  A command with a large suite may instead stream a v2 report to the file named by `NMG_SDLC_COVERAGE_OUTPUT`, a fresh file the plugin creates for each run. When that file exists after the command exits 0 it is the report; otherwise stdout is read as v1, so a command that writes no file keeps the v1 form. The v2 report is newline-delimited JSON, one test per line: line 1 is the header `{"version":2}` with an optional `executableLines`, and each later non-empty line is one test `{ "id", "file", "lines", "branches", "outcomes" }`. `lines` maps each repository-relative path to its `[from, to]` line ranges (1 ≤ from ≤ to), `branches` maps each path to its `[line, fromIndex, toIndex]` branch triples, and `outcomes` is a string array. The 256 MiB cap applies only to a v1 report on stdout. A malformed line refuses with the consumer's coverage reason code and a message that begins with its line number.

## Plan and apply

The plan shows the full proposal JSON and the exact argv. After approval, write the proposal to `.nmg-sdlc/plans/verification-scope.json`, then run:

```bash
node "<plugin-root>/scripts/verification-scope.mjs" apply --root . --approve verification-scope:<sha256> --proposal .nmg-sdlc/plans/verification-scope.json
```

Inside a full upgrade apply, pass the same file to `scripts/sdlc-upgrade.mjs apply` with `--scope-proposal .nmg-sdlc/plans/verification-scope.json`.

Apply fails with `verification_scope_plan_stale`, before any write, when the manifest, the coverage config or the tracked files changed after detection; detect again and re-plan. It validates the result with the steering runtime and restores the original files on failure. A target that is a symlink, or under a symlinked directory, fails `verification_scope_target_invalid` before any write. A proposal that leaves any finding (such as an unaccounted path or a missing coverage config) fails with `verification_scope_proposal_incomplete`, naming `remainingFindings` and `unaccountedPaths`, and restores the original files: re-plan with those paths accounted for. A repeat `detect` after a successful apply therefore returns no item.

## Project selection conventions

The gate selects tests from the test map, with no model call (see `steering-schema.md`, Scoped Selection). Give it what it needs to stay precise: a per-test `coverage` command whose report names each test's `file`, `lines` and `reads`; path-shaped test ids; the toolchain files in `fallbackPaths`; and a `selection.rules` entry for each dependency coverage cannot see, such as a test that reads a fixture, a device run or a deployed-stack suite. When the project has a test type the gate cannot see by name, such as Robot Framework suites or end-to-end scenarios, declare its globs under the matching type in the `paths` map of `steering/test-layers.json` (for example `"e2e": ["robot/**/*.robot"]`) so a changed file of that type is recognized as a test.
