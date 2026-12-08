# Design: Resolve merge conflicts between parallel deliveries automatically, honoring every relevant spec

**Issue**: #772
**Date**: 2026-12-08
**Status**: Approved
**Author**: Claude Code
**Related Spec**: specs/767-fix-reconcile-recovery-and-thread-refusal-bugs/

## Overview

- New `scripts/sdlc-conflict-context.mjs`: `conflictContext` (files, `from..to` commits, issues with specs at `to`), `branchConflictContext` (in-progress merge: conflicted or both-changed paths over `HEAD..MERGE_HEAD`; otherwise each first-parent merge since `origin/<base>` by its combined diff over `M^1..M^2`), `integratedSpecs`, and a CLI.
- `scripts/sdlc-execute.mjs`: `integrateDefault` names the merged specs before aborting a conflicted merge, and the `queue_integration_conflict` failure carries them; an implement handoff that leaves a conflict unresolved (failure `queue_integration_conflict` or a conflict reason) is routed back to implement unless its reason is `spec_contradiction`.
- `scripts/start-issue.mjs`: a content conflict in the divergent reconcile aborts the merge and passes at the pre-merge head, naming the conflicted files for implement.
- `scripts/sdlc-review.mjs`: `integrated-spec` rows, required at finalize.
- Workflows: write-code "Resolve a merge conflict" and "The implementation subject"; verify-code `INTEGRATED-M` rows; execute "Merge conflicts".

## Error and state paths

- No spec found for a merged commit: the file is still named, without specs.
- Context lookup fails: the conflict is reported without specs; the review adds no integrated rows.
- Two specs contradict: `spec_contradiction` halts with both clauses quoted, as a product decision.

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #772 | 2026-12-08 | Initial design |
