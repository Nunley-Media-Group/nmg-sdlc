# Requirements: Suggest the next nmg-sdlc command in the prompt box

**Issue**: #683
**Date**: 2026-12-01
**Status**: Approved
**Author**: Claude Code

## User Story

**As a** developer moving an issue through nmg-sdlc
**I want** the next recommended command shown dim in the empty prompt box
**So that** I can take it with Tab instead of running `/sdlc-status` and typing it

## Background

`scripts/sdlc-status.mjs` already computes `nextAction { command, reason, manualRepairRequired }` and prints it with `--json`. The hooks module (`hooks/register.ts`) never calls `$.prompt.suggest`, so nothing offers that command in the prompt box.

## Acceptance Criteria

### AC1: Suggestion after an nmg-sdlc command

**Given** an interactive session in a git repository with no execute bridge active
**When** a main-loop turn that ran an `/sdlc-*` command ends and the prompt box is empty
**Then** the hooks module runs `sdlc-status.mjs --project <cwd> --json` and calls `$.prompt.suggest` with `nextAction.command`

### AC2: Manual repair

**Given** `nextAction.manualRepairRequired` is true
**When** that turn ends
**Then** no suggestion is made

### AC3: Status failure

**Given** the status script exits non-zero or prints invalid JSON
**When** that turn ends
**Then** no suggestion is made and no error is shown

## Functional Requirements

| ID | Requirement | Priority | Acceptance |
|----|-------------|----------|------------|
| FR1 | Do not run the status script or suggest after a main-loop turn that ran no `/sdlc-*` command | Must | AC1 |
| FR2 | Do not run the status script or suggest in a headless session (no attached surface and no `AskUserQuestion` tool) | Must | AC1 |
| FR3 | Do not run the status script or suggest while an execute bridge is active or when the prompt box holds text at turn end | Must | AC1 |
| FR4 | Run the status script without awaiting it in the `turn.complete` handler, so the turn end is not delayed, and drop its result when a later main-loop turn has started | Must | AC1 |

## Out of Scope

- Submitting the suggested command automatically
- Suggestions after stage subagent turns

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #683 | 2026-12-01 | Initial feature spec |
