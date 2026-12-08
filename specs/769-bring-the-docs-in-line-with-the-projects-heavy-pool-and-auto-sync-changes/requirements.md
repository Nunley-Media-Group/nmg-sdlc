# Defect Report: Bring the docs in line with the Projects, heavy-pool and auto-sync changes

**Issue**: #769
**Date**: 2026-12-08
**Status**: Approved
**Author**: Claude Code
**Related Spec**: specs/767-fix-reconcile-recovery-and-thread-refusal-bugs/

## Reproduction

1. Read the README Install, Quick start, Parallel delivery and Post-delivery branch cleanup sections, `references/projects-orchestration.md`, and the heavy-pool wording in the workflows, after 4.56.1.

## Expected vs Actual

| | Description |
|---|-------------|
| **Expected** | The documentation describes the current behavior. |
| **Actual** | Install covers only a local install; Quick start omits Projects threads and the standing spec approval; the merge queue names only `VERSION` and `CHANGELOG.md`; nothing says what a Projects thread's session refuses; the cleanup table lacks `remote_delete_refused`; heavy-job text still speaks of slots; and the REVIEW.md paragraph sits under Per-project stage models. |

## Acceptance Criteria

### AC1: Install and Quick start are current

**Given** the README
**When** a reader installs or starts
**Then** it describes the claude.ai account install with automatic sync, the local install as the alternative, that a session loads plugins at start, and the `/sdlc-run` forms for Projects threads

### AC2: Delivery docs match 4.56.1

**Given** the README, `workflows/execute/WORKFLOW.md` and `references/projects-orchestration.md`
**When** they describe the merge queue, shared state, the gate commit status and branch cleanup
**Then** they name the version-mirror resolution, the session refusals and `remote_delete_refused`, and the stale-base diff

### AC3: Heavy-pool wording is capacity

**Given** the workflows and `references/steering-schema.md`
**When** they describe a heavy validation
**Then** they speak of capacity and cost, not slots

### AC4: Generated commands stay in sync

**Given** workflow text changed
**When** `commands/*.md` are compared with `renderAutomatedCommandMarkdown`
**Then** they match

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #769 | 2026-12-08 | Initial defect report |
