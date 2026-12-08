# Root Cause Analysis: Fix deliver and execute bugs from the first Projects-thread run

**Issue**: #764
**Date**: 2026-12-08
**Status**: Approved
**Author**: Claude Code
**Related Spec**: specs/760-fix-execute-in-cloud-threads/

## Root Cause

1. `spawnDefaultRun` in `scripts/sdlc-deliver.mjs`, `scripts/sdlc-status.mjs` and `scripts/umbrella-publication-status.mjs` built its own spawn options and dropped `input`. Deliver also set stdin to `ignore`, which wins over `input`.
2. `scripts/sdlc-execute.mjs` read the per-issue checkout without `detachedOk` even before a worktree existed.
3. `integrateDefaultHistory` in `scripts/start-issue.mjs` proved a divergent branch only through a squash-merged PR from the issue branch itself.
4. `fileSupervisor` started its sequence at 0 for every supervise.
5. `nonPassingResults` left out only skips of another tier, so an optional validation that did not apply kept a green gate from being routine.
6. `workflows/execute/references/selection.md` predated #538 and was still registered as an extra prompt snippet for `sdlc-execute`.
7. The verify-code workflow and its report format named `gh issue comment`.

## Fix

- Forward `input` in each of those runners, and use a piped stdin when input is given.
- Read with `detachedOk: !workdir`.
- Add a fork-point proof. The merge base of the issue ref and the default head holds exactly one `specs/<issue>-*` directory. Its four files declare `**Issue**: #N` and `**Status**: Approved`, and they are byte-identical at the fork point, the branch head and the default head. The PR proof remains as the fallback, and the post-merge checks are unchanged.
- Start the sequence at the highest existing report number.
- Also leave out an optional (`required: false`) result with `applicable: false` recorded as `skipped` or `not_applicable`. A skipped required validation stays listed, as #682 AC4 requires.
- Delete the reference and its registry entry. The workflow's own section is current.
- Post through `gh api repos/{owner}/{repo}/issues/N/comments`, and regenerate `commands/sdlc-verify-code.md`.

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #764 | 2026-12-08 | Initial root cause analysis |
