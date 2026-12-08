# Requirements: List the issues ready to spec or execute, with a Projects orchestration playbook

**Issue**: #742
**Date**: 2026-12-08
**Status**: Approved
**Author**: Claude Code

## User Story

**As a** Claude Code Projects coordinator delegating nmg-sdlc work to parallel threads
**I want** a machine-readable list of the issues that can be specced or executed right now, and a written playbook for splitting nmg-sdlc work into threads
**So that** I start one thread per issue per phase, in a safe order, without asking the person what is ready

## Background

In Projects, a coordinator in the project chat starts threads that each run one piece of work and report back. nmg-sdlc's own commands assume one person in one session choosing the next command. Cloud threads reach GitHub only through its REST API: `gh` commands that use GraphQL, such as `gh repo view`, are unavailable there.

## Acceptance Criteria

### AC1: Ready set

**Given** a repository with open issues
**When** `node scripts/sdlc-ready-set.mjs --project <root>` runs
**Then** its JSON has `ready.spec` (open issues without `spec-created`) and `ready.execute` (open issues with `spec-created` whose GitHub blocked-by issues are all closed), each row with `number`, `title` and `blockedBy`

### AC2: Blocked issues are listed separately

**Given** an open `spec-created` issue with an open blocker, or with no spec directory in the checkout
**When** the ready set is computed
**Then** it appears in `blocked` with its open blocker numbers and `reasonCode` `dependency_blocked` or `spec_missing`, not in `ready.execute`

### AC3: Overlaps between ready issues

**Given** two ready-to-execute issues whose specs declare the same file
**When** the ready set is computed
**Then** each row lists the other issue and the shared files under `overlaps`

### AC4: Unreadable GitHub data

**Given** GitHub cannot be read
**When** the ready set is computed
**Then** it prints `reasonCode: "ready_set_unavailable"`, exits 1 and never guesses a ready set

### AC5: Orchestration playbook

**Given** the plugin's references
**When** a coordinator looks for how to run nmg-sdlc across threads
**Then** `references/projects-orchestration.md` describes one thread per issue per phase, what each thread hands back, how to order threads by blockers and overlaps, and which decisions only the person can make

## Functional Requirements

| ID | Requirement | Priority |
|----|-------------|----------|
| FR1 | Read blockers only from GitHub's official blocked-by relation | Must |
| FR2 | Read declared files with the same `declaredSpecEntries` reader the start-stage overlap check uses | Must |
| FR3 | Document the ready set and the playbook in the README | Must |
| FR4 | Read GitHub only through its REST API, taking the repository from the `origin` remote | Must |

## Out of Scope

- Starting threads automatically
- Showing the ready set in the board pane or in `/sdlc-status`

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #742 | 2026-12-08 | Initial requirements |
