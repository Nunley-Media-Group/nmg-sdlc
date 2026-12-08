# Tasks: Use only GitHub's REST API so nmg-sdlc works in cloud threads

**Issue**: #743
**Date**: 2026-12-08
**Status**: Approved
**Author**: Claude Code

## Implementation Tasks

### T001: REST fallback runner

**File(s)**: `src/gh-rest.mjs`
**Type**: Create
**Depends**: none
**Acceptance**:
- `withRestFallback` answers refused commands as design.md describes (AC1 to AC5).

### T002: Default runners use the fallback

**File(s)**: `scripts/issue-dependencies.mjs`, `scripts/publish-approved-spec.mjs`, `scripts/sdlc-deliver.mjs`, `scripts/sdlc-execute.mjs`, `scripts/sdlc-finalize-verification.mjs`, `scripts/sdlc-ready-set.mjs`, `scripts/sdlc-remote-coordination.mjs`, `scripts/sdlc-safe-recoveries.mjs`, `scripts/sdlc-status.mjs`, `scripts/sdlc-upgrade.mjs`, `scripts/sdlc-verify-full.mjs`, `scripts/sdlc-worktree.mjs`, `scripts/spec-created-label.mjs`, `scripts/start-issue.mjs`, `scripts/umbrella-publication-status.mjs`
**Type**: Modify
**Depends**: T001
**Acceptance**:
- Each script's default `run` is `withRestFallback(...)` (FR1).

### T003: Tests

**File(s)**: `scripts/__tests__/gh-rest.test.mjs`
**Type**: Create
**Depends**: T001
**Acceptance**:
- feature.gherkin scenarios pass.

### T004: Changelog

**File(s)**: `CHANGELOG.md`
**Type**: Modify
**Depends**: T002
**Acceptance**:
- An `[Unreleased]` bullet ends with `(#743)`.
