# Design: Add a replay audit that shows which merged pull requests hit whole-suite fallback paths

**Issue**: #660
**Date**: 2026-11-29
**Status**: Approved
**Author**: Claude Code

## Overview

A new zero-dependency CLI, `scripts/fallback-replay-audit.mjs`, lists recent merged pull requests with `gh`, reads each one's changed paths from local git, matches them against the steering runtime's fallback globs with the selection resolver's own matcher, and writes a grouped report. A new module, `src/sdlc-path-classes.mjs`, holds the non-code path classifier so the gate explanation work (#658) can reuse it.

## Architecture

1. Parse arguments: optional positional count (default 40), `--root DIR` (default cwd), `--out PATH` (default `<root>/.nmg-sdlc/fallback-replay.json`).
2. Load the runtime with `loadSteeringRuntime(root, { metadataOnly: true })` (`src/sdlc-steering-runtime.mjs`) and take `fallbackPathsOf(runtime)` (`src/sdlc-test-selection.mjs`). Extension modules are not imported.
3. `gh repo view --json defaultBranchRef` gives the default branch.
4. `gh pr list --state merged --base <default> --limit <max(100, 3 × N)> --json number,title,mergedAt,mergeCommit`; sort by `mergedAt` descending and take the first N.
5. For each pull request, `git diff --name-only --no-renames -z <oid>^1 <oid>` gives its changed paths (both sides of a rename are listed).
6. For each changed path, `matches(path, [glob])` per fallback glob; a pull request's `hits` maps each matched glob to the changed paths matching it (its forcing paths for that glob).
7. Group by glob; a pull request counts as non-code-only for a glob when `isNonCodePath` holds for every forcing path of that glob.
8. Write the JSON report (creating its parent directory), then print the table.

All commands run through one injectable runner (`spawnSync` with argument arrays, never a shell), so tests stub `gh` and observe every command the script runs. `main(argv, { run, stdout, stderr, cwd })` is exported and returns the exit code; the file runs `main` only when executed directly.

## API / Interface Changes

| Interface | Input | Output / Error | Behavior |
|-----------|-------|----------------|----------|
| `node scripts/fallback-replay-audit.mjs [N] [--root DIR] [--out PATH]` | N: positive whole number, default 40 | Exit 0 with report written and table printed; exit 2 with `Usage: fallback-replay-audit.mjs [N] [--root DIR] [--out PATH]` for a bad argument; exit 1 with `fallback-replay-audit: could not read <what>` | Read-only replay |
| `isNonCodePath(path)` in `src/sdlc-path-classes.mjs` | repository-relative POSIX path | `boolean` | Deterministic from the path |
| `nonCodeClassOf(path)` in `src/sdlc-path-classes.mjs` | same | `"docs" \| "steering-text" \| "workflow" \| "ignore" \| "version" \| null` | Same rules, naming the class |

Error `<what>` values: `gh repo view`, `gh pr list`, `steering/manifest.json (<reasonCode>)`, and `git history for #<number> (<oid>)` (also used when `mergeCommit` is missing, with `<oid>` `none`).

### Non-code classes (first match wins)

| Class | Rule |
|-------|------|
| `version` | basename is `VERSION` |
| `ignore` | basename matches `^\.[A-Za-z0-9_-]*ignore$` (`.gitignore`, `.npmignore`, `.dockerignore`, …) |
| `workflow` | `.github/workflows/*.yml` or `*.yaml`, or a `.md` file under `workflows/` |
| `steering-text` | a `.md` or `.txt` file under `steering/` |
| `docs` | extension `.md`, `.mdx`, `.markdown`, `.rst`, `.adoc`, or `.txt`; basename `LICENSE`, `LICENSE.*`, or `COPYING`; or any file under `docs/` |

Everything else (for example `steering/manifest.json`, `tsconfig.json`, `hooks/register.ts`, `scripts/package.json`) is code.

## Data / Storage Changes

JSON report (`schemaVersion: 1`), written only to the report path:

```json
{
  "schemaVersion": 1,
  "count": 40,
  "replayed": 40,
  "defaultBranch": "main",
  "fallbackPaths": ["hooks/**", ".gitignore"],
  "pullRequests": [
    { "number": 656, "title": "…", "mergedAt": "…", "mergeCommit": "<oid>", "changedPaths": ["…"],
      "hits": { ".gitignore": [".gitignore"] } }
  ],
  "groups": [
    { "glob": ".gitignore", "pullRequests": [656], "hitCount": 1, "nonCodeOnlyCount": 1, "nonCodeOnlyShare": 1 }
  ],
  "hitPullRequests": 1
}
```

`groups` lists only globs with at least one hit, ordered by `hitCount` descending, then glob. `nonCodeOnlyShare` is `nonCodeOnlyCount / hitCount`. The table prints the share as a whole percentage. A run with no hit prints `0 of <replayed> replayed pull requests hit a fallback path.` and no rows.

## Alternatives Considered

| Option | Decision | Reason |
|--------|----------|--------|
| Changed paths from `gh pr view --json files` | Rejected | Capped at 100 files per pull request; git gives the exact merged diff |
| A new glob matcher | Rejected | Would diverge from live selection; `src/sdlc-glob.mjs` is the shared matcher |
| Classifier inside the script | Rejected | #658 needs the same classification; a module keeps one definition |
| Write the report under `steering/` or the repository root | Rejected | Must change no tracked file; `.nmg-sdlc/` is git-ignored runtime state |

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #660 | 2026-11-29 | Initial feature design |
