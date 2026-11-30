# Requirements: Add a replay audit that shows which merged pull requests hit whole-suite fallback paths

**Issue**: #660
**Date**: 2026-11-29
**Status**: Approved
**Author**: Claude Code

## User Story

**As a** project maintainer tuning test selection
**I want** a script that replays recent merged pull requests against the manifest's fallback paths
**So that** I can see which fallback paths force whole-suite runs and how often only non-code files caused it

## Background

`fallbackPathsOf` in `src/sdlc-test-selection.mjs` returns the manifest-level `selection.fallbackPaths` globs plus the `fallbackPaths` of each validation that sets `selection: true`. `resolveChangeSelection` runs every test when a changed path matches one of them (`reason: "fallback_path"`). Each gate decides this from its own diff. No script looks across past pull requests to show how often each fallback glob forced a whole-suite run, or how often only non-code files forced it.

## Acceptance Criteria

### AC1: Replay the last 40 merged pull requests by default

**Given** a GitHub-hosted project whose `steering/manifest.json` declares fallback paths and whose default branch has merged pull requests
**When** `node scripts/fallback-replay-audit.mjs` runs with no count argument
**Then** it replays the 40 most recently merged pull requests into the default branch (or all of them when fewer exist), computes each one's changed paths from git, and reports, for each pull request, the fallback globs its changed paths match

### AC2: Count argument

**Given** a positive whole-number count argument N
**When** the script runs with N
**Then** it replays the N most recently merged pull requests
**And** a count that is not a positive whole number exits with status 2 and prints the usage line without reading any history

### AC3: Grouped by responsible fallback glob with the non-code-only share

**Given** replayed pull requests whose changed paths match fallback globs
**When** the report is produced
**Then** each fallback glob that at least one pull request hit has one group listing those pull requests
**And** each group shows how many of its pull requests were forced only by non-code files, and that count as a share of the group, where a pull request is non-code-only for a glob when every changed path matching that glob is a documentation file, steering text, workflow file, ignore file, or `VERSION`

### AC4: JSON report plus a text table

**Given** a completed replay
**When** the script finishes
**Then** it writes the JSON report to `.nmg-sdlc/fallback-replay.json`, or to the path given with `--out`
**And** it prints a text table with one row per group (fallback glob, pull requests hit, non-code-only pull requests, non-code-only share) and a line stating how many replayed pull requests hit any fallback glob

### AC5: Read-only

**Given** any run of the script
**When** it completes or fails
**Then** the only commands it has run are `git` and `gh` reads, it has run no test and made no model call, and `steering/manifest.json` and every other tracked file are byte-for-byte unchanged

### AC6: History unavailable

**Given** the `gh` listing fails, or a replayed pull request's merge commit or its first parent is missing from local git history
**When** the script runs
**Then** it exits with status 1 and an error naming what could not be read (the `gh` command, or the pull request number and commit)
**And** it writes no report

## Functional Requirements

| ID | Requirement | Priority |
|----|-------------|----------|
| FR1 | Read the last N (default 40) pull requests merged into the default branch with `gh`, and each one's changed paths with `git diff` between its merge commit and that commit's first parent | Must |
| FR2 | Match changed paths against `fallbackPathsOf(runtime)` using `matches` from `src/sdlc-glob.mjs`, so the audit agrees with live selection | Must |
| FR3 | Group hits by fallback glob and report the non-code-only count and share per group, using one deterministic path classifier in its own module | Must |
| FR4 | Write a JSON report and print a short text table | Must |
| FR5 | Run no tests and no model call, and write nothing but the report file | Must |

## Out of Scope

- Proposing or applying changes to fallback paths
- Re-running gates, selection, or tests against historical commits
- Projects not hosted on GitHub
- Explaining a live gate's selection (#658)

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #660 | 2026-11-29 | Initial feature spec |
