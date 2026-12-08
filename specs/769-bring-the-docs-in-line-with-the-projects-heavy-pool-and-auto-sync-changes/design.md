# Root Cause Analysis: Bring the docs in line with the Projects, heavy-pool and auto-sync changes

**Issue**: #769
**Date**: 2026-12-08
**Status**: Approved
**Author**: Claude Code
**Related Spec**: specs/767-fix-reconcile-recovery-and-thread-refusal-bugs/

## Root Cause

The fixes of #762, #764 and #767 and the marketplace's merged-PR release records changed behavior faster than the README and the workflow and reference text were reconciled.

## Fix

- README: Install (account install with automatic sync, local install, one copy at a time, fresh session), Quick start (standing approval, `/sdlc-run` forms), a Review instructions subsection, the merge queue's version mirrors and start's revert, Projects-thread refusals of the merge lock and gate status, `remote_delete_refused` in the cleanup table, the stale-base diff, `/sdlc-board` holders, and the marketplace sync sentence.
- `references/projects-orchestration.md`: a "What a thread cannot write" section.
- `workflows/execute/WORKFLOW.md`: version mirrors and session refusals. `workflows/verify-full`, `write-code`, `verify-code` and `references/steering-schema.md`: capacity wording.
- Regenerate `commands/sdlc-verify-code.md` and `commands/sdlc-verify-full.md`.

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #769 | 2026-12-08 | Initial design |
