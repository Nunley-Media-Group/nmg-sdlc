# Tasks: Add a replay audit that shows which merged pull requests hit whole-suite fallback paths

**Issue**: #660
**Date**: 2026-11-29
**Status**: Approved
**Author**: Claude Code

## Implementation Tasks

### T001: Add the non-code path classifier

**File(s)**: `src/sdlc-path-classes.mjs`
**Type**: Create
**Depends**: none
**Acceptance**:
- Exports `nonCodeClassOf(path)` and `isNonCodePath(path)` implementing the class table in design.md, deterministic from the path alone, with no Node built-in imports beyond `node:path` `posix` if needed
- `steering/manifest.json`, `tsconfig.json`, `hooks/register.ts`, and `scripts/package.json` classify as code

### T002: Add the replay audit CLI

**File(s)**: `scripts/fallback-replay-audit.mjs`
**Type**: Create
**Depends**: T001
**Acceptance**:
- Implements the argument parsing, default count 40, `--root`, `--out`, usage exit 2, and exit 1 error messages in design.md (AC2, AC6)
- Lists merged pull requests into the default branch with `gh`, sorts by `mergedAt` descending, takes N, and reads changed paths with `git diff --name-only --no-renames -z <oid>^1 <oid>` (AC1, FR1)
- Matches with `fallbackPathsOf` and `matches` from `src/sdlc-glob.mjs` (FR2), groups by glob with the non-code-only count and share using `isNonCodePath` (AC3, FR3)
- Writes the JSON report in design.md to the report path and prints the table and hit line (AC4, FR4)
- Runs every command through one injectable runner using argument arrays; runs only `git` and `gh`; writes no file but the report, and none on failure (AC5, FR5)
- Exports `main(argv, deps)` returning the exit code, and calls it only when run directly

### T003: Document the audit

**File(s)**: `README.md`, `CHANGELOG.md`
**Type**: Modify
**Depends**: T002
**Acceptance**:
- `README.md` "Configure steering and verification" describes `node scripts/fallback-replay-audit.mjs [N] [--root DIR] [--out PATH]`, its default of 40, the report path, the table columns, and the non-code classes
- `CHANGELOG.md` `[Unreleased]` has an `### Added` bullet for the audit ending with `(#660)`

### T004: Implement the `feature.gherkin` scenarios

**File(s)**: `scripts/__tests__/fallback-replay-audit.test.mjs`
**Type**: Create
**Depends**: T002
**Acceptance**:
- Fixtures: a temporary git repository with a `steering/manifest.json` declaring fallback globs and commits standing in for merged pull requests, and a stubbed runner that answers `gh` calls with fixture JSON and passes `git` calls to real git
- `@SCN001` (AC1): with 45 fixture pull requests and no count, 40 are replayed in `mergedAt` order and each reports the globs its changed paths match
- `@SCN002` (AC2): count `3` replays 3; counts `0`, `-1`, `abc` exit 2 with the usage line and the runner records no `gh` or `git` call
- `@SCN003` (AC3): Scenario Outline over forcing paths from every non-code class and code paths, asserting grouping, `nonCodeOnlyCount`, and `nonCodeOnlyShare`
- `@SCN004` (AC4): the default and `--out` report paths hold the JSON shape in design.md, and stdout holds the table rows and hit line
- `@SCN005` (AC5): every recorded command is `git` or `gh`, none is a test runner or `claude`, and the manifest and tracked files are byte-identical after success and after failure
- `@SCN006` (AC6): a failing `gh pr list`, and a pull request whose merge commit is absent from the repository, each exit 1 naming what could not be read, and no report file exists
- `cd scripts && npx jest __tests__/fallback-replay-audit.test.mjs` passes

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #660 | 2026-11-29 | Initial feature tasks |
