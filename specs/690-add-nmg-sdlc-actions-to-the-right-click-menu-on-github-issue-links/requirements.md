# Requirements: Add nmg-sdlc actions to the right-click menu on GitHub issue links

**Issue**: #690
**Date**: 2026-12-01
**Status**: Approved
**Author**: Claude Code

## User Story

**As a** developer using Claude Desktop
**I want** right-clicking an issue link in this repository to offer Execute, Write spec and Status
**So that** I can start the next step from the link

## Background

Issue links appear throughout nmg-sdlc output, but acting on one means typing the command and number. `#` autocomplete (#685) shortens the typing once a command is in the prompt box; it does not start from a link. The hooks module adds no rows to the transcript's context menu.

## Acceptance Criteria

### AC1: Menu rows

**Given** a right-click on a link to `https://github.com/<owner>/<repo>/issues/N` for this session's repository
**When** the menu renders
**Then** it shows rows `Execute #N`, `Write spec #N` and `Status`, and choosing one fills the prompt box with `/sdlc-execute #N`, `/sdlc-write-spec #N` or `/sdlc-status` without submitting it

### AC2: Other links

**Given** a right-click on any other link or target
**When** the menu renders
**Then** the hook returns `next(e)` and adds no rows

### AC3: Surfaces without the menu

**Given** a terminal surface
**When** the person wants the same action
**Then** typing the command works as today, and the hook causes no error

## Functional Requirements

| ID | Requirement | Priority | Acceptance |
|----|-------------|----------|------------|
| FR1 | This repository's owner and name are resolved from the session's `origin` git remote once per session, on the first menu opened on a link; the result, including a failure, is reused for the rest of the session | Must | AC1, AC2, AC3 |
| FR2 | HTTPS, `git@github.com:<owner>/<repo>` and `ssh://git@github.com/<owner>/<repo>` remotes are recognized, with or without a trailing `.git`; any other remote, or none, adds no rows | Must | AC1, AC2 |
| FR3 | Owner and repository names match without regard to case, and an issue link followed by `/`, `?` or `#` and more text still matches | Must | AC1 |

## Out of Scope

- Menu rows for pull request links
- Submitting the filled command
- Showing only the rows an issue is eligible for, from the #685 issue lists

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #690 | 2026-12-01 | Initial feature spec |
| #690 | 2026-12-07 | Background notes the `#` autocomplete (#685); Out of Scope adds eligibility-filtered rows |
