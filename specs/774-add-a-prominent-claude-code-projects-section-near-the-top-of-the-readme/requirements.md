# Defect Report: Add a prominent Claude Code Projects section near the top of the README

**Issue**: #774
**Date**: 2026-12-08
**Status**: Approved
**Author**: Claude Code
**Related Spec**: specs/769-bring-the-docs-in-line-with-the-projects-heavy-pool-and-auto-sync-changes/

## Reproduction

1. Open the README and look for how nmg-sdlc works with Claude Code Projects orchestration.

## Expected vs Actual

| | Description |
|---|-------------|
| **Expected** | A clearly titled section near the top says that nmg-sdlc works in Projects and how. |
| **Actual** | Projects is covered only in scattered sentences and a subsection deep inside "Execute the approved work", so a reader cannot find it. |

## Acceptance Criteria

### AC1: A Projects section near the top

**Given** the README
**When** a reader opens it
**Then** the introduction links to a top-level "Claude Code Projects compatibility" section placed before "How it runs in Claude Code"

### AC2: The section matches current behavior

**Given** that section
**When** a reader follows it
**Then** it covers `/sdlc-run` in threads, spec approval as the only ask, halts as decision cards, the review inside the execute thread, the exact-head gate with CI as a backstop, scheduled tasks, GitHub-shared in-flight records, conflict resolution against every relevant spec, the weighted fair heavy-job pool, release sync, and the thread refusals, each as the code and references now behave, in project-generic terms

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #774 | 2026-12-08 | Initial defect report |
