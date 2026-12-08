# Requirements: Resolve merge conflicts between parallel deliveries automatically, honoring every relevant spec

**Issue**: #772
**Date**: 2026-12-08
**Status**: Approved
**Author**: Claude Code
**Related Spec**: specs/767-fix-reconcile-recovery-and-thread-refusal-bugs/

## User Story

**As a** person delivering several issues in parallel
**I want** code conflicts between deliveries resolved without me, in a way that keeps every relevant spec satisfied
**So that** parallel delivery never stalls on a question only engineering can answer

## Acceptance Criteria

### AC1: The relevant specs are named

**Given** a merge of the default branch into an issue branch, in progress or concluded
**When** `sdlc-conflict-context.mjs` inspects it
**Then** it lists, for each conflicted (or both-changed) file, the merged-in commits and the issues whose `specs/M-*` exist, leaving out this issue and numbers with no spec

### AC2: Implement resolves conflicts against every relevant spec

**Given** a conflict with merged work
**When** implement repairs it
**Then** it resolves the conflict so this issue's spec and each merged issue's spec hold, runs both sides' tests, and never asks for intervention except `spec_contradiction`

### AC3: A conflict never reaches the person

**Given** an implement handoff that does not resolve a conflict
**When** the controller reads it
**Then** it routes back to implement unless the reason is `spec_contradiction`; the queue's conflict failure names the merged specs; start defers a content conflict to implement instead of failing

### AC4: Review and gate re-verify both specs

**Given** a branch whose merges of the default branch resolved or combined with merged work
**When** the verify review opens its checklist
**Then** it has a required `INTEGRATED-M` row for each such spec, and the gate runs at the merged head

### AC5: Docs and approval rules

**Given** the README, workflows and Projects references
**When** they describe conflicts
**Then** they say conflicts are resolved automatically and only `spec_contradiction` reaches the person

## Functional Requirements

| ID | Requirement | Priority |
|----|-------------|----------|
| FR1 | Name the specs a merge meets from Git history only, generically | Must |
| FR2 | Keep the implementation subject free of controller commits in the workflow guidance | Must |

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #772 | 2026-12-08 | Initial requirements |
