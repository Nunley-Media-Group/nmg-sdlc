# Tasks: Add nmg-sdlc actions to the right-click menu on GitHub issue links

**Issue**: #690
**Date**: 2026-12-01
**Status**: Approved
**Author**: Claude Code

## Implementation Tasks

### T001: Remote and link matching

**File(s)**: `src/host-events.mjs`, `src/host-events.d.mts`
**Type**: Modify
**Depends**: none
**Acceptance**:
- `parseGitHubRemote` and `issueLinkNumber` behave as described in design.md (FR2, FR3).

### T002: Context-menu rows

**File(s)**: `hooks/register.ts`
**Type**: Modify
**Depends**: T001
**Acceptance**:
- A menu opened on an issue link of the session's repository answers the three rows, and picking one fills the prompt box with its command without submitting (AC1).
- Any other link or target returns `next(e)` (AC2).
- `git remote get-url origin` runs at most once per session and only after a menu is opened on a link (FR1, AC3).

### T003: Implement the `feature.gherkin` scenarios

**File(s)**: `hooks/register.test.ts`
**Type**: Modify
**Depends**: T002
**Acceptance**:
- `@SCN001 #690` through `@SCN006 #690` are implemented and cite their tags.
- The registered implement-stage validations (the write-code workflow's `--stage implement` command) and `claude plugin test .` pass. The whole contract suite, `npm --prefix scripts test`, is not run.

### T004: Documentation

**File(s)**: `README.md`, `CHANGELOG.md`
**Type**: Modify
**Depends**: T002
**Acceptance**:
- `README.md` describes the three menu rows on issue links in Claude Desktop and that the terminal uses the typed commands.
- `CHANGELOG.md` `[Unreleased]` has a bullet ending `(#690)`.

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #690 | 2026-12-01 | Initial feature tasks |
| #690 | 2026-12-07 | T003 requires the registered implement-stage validations and `claude plugin test .`, not the whole contract suite |
