# Design: Report acceptance evidence, skipped validations, and open related issues after each delivery

**Issue**: #659
**Date**: 2026-11-29
**Status**: Approved
**Author**: Claude Code
**Related Spec**: specs/650-make-delivery-fast-validate-in-implement-carry-passed-results-forward-and-show-where-the-time-went/

## Overview

A new module `scripts/sdlc-closing-report.mjs` builds the closing report lines for one delivered issue from the issue's checkout. The controller pushes those lines right after `#N: MERGED and CLOSED`, before the delivered worktree is cleaned up. `resultLines` keeps those lines and the timing line on success.

## Architecture

- `closingReport({ cwd, issue, run })` → `string[]`. `cwd` is the issue's checkout (`at` in the controller: the issue worktree, or the primary checkout for an off-branch delivery). It never throws: the whole body is wrapped so an unexpected error yields `#N: closing report: report could not be read`.
- Parts, in order:
  1. **Acceptance criteria.** `resolveSpecDir(cwd, issue)` (`scripts/issue-spec-scope.mjs`) and `checklistRows(cwd, issue, specPath)` (`scripts/sdlc-review.mjs`) filtered to `kind === 'acceptance'`. Evidence per AC: the `readReview(cwd, issue)` acceptance row with `verdict === 'pass'` and non-empty `evidence`; else the row of the `## Acceptance Criteria Verification` table in `<specDir>/verification-report.md` whose AC cell equals the id and whose Status cell is `Pass`, taking its last cell (Evidence); else `not verified`. Evidence text is reduced to one line (whitespace collapsed) and cut to 200 characters with `…`. Line: `#N: AC1 <title> — <evidence>`.
  2. **Validations not run.** The gate artifact `.nmg-sdlc/verification/<N>.json` (read with the same size cap and regular-file check as `readGateArtifact`), `results[]` entries with `effectiveStatus !== 'passed'`. Line: `#N: validations not run: <id> (<status>), ...` or `... none`.
  3. **Open related issues.** `#(\d+)` matches in the four spec files plus the issue body from `gh issue view N --json body`; deduplicated, `N` removed, ascending, at most 50 looked up. Each with `gh issue view M --json number,state,url`; open when `state === 'OPEN'` and `url` contains `/issues/`. Line: `#N: open related issues: #M, ...` or `... none`. Any failed lookup makes the part unreadable.
- Unreadable part line: `#N: closing report: <part> could not be read`, where `<part>` is `acceptance criteria` (no spec dir or no requirements.md), `acceptance evidence` (neither review record nor verification report readable — the AC lines are still listed as `not verified`), `verification artifact`, or `related issues`.
- Export `CLOSING_REPORT_LINE`, a regex matching the report line forms, for `resultLines`.

## API / Interface Changes

- `scripts/sdlc-execute.mjs`: after each `output.push(\`#${issue}: MERGED and CLOSED\`)` (the `completed` branch, before `cleanupDeliveredWorktree` / `cleanupInsideWorktree` / `cleanupDeliveredBranch`, and the `closedIssueDelivery` branch), push `...closingReport({ cwd: at, issue, run })` (`cwd` in the off-branch branch).
- `scripts/sdlc-execute-supervisor.mjs` `resultLines`: on status 0 keep lines matching `^#\d+: MERGED and CLOSED$`, `^#\d+: time .+$` (the `stageTimingLine` form) or `CLOSING_REPORT_LINE`, in output order, when any `MERGED and CLOSED` line exists; the no-merge fallback and failure branch are unchanged. Update the doc comment.

## Data / Storage Changes

None. The report reads existing artifacts only and is printed to controller stdout; the headless result record stores it through `resultLines`.

## Error and state paths

| Condition | Report output | Delivery |
|-----------|---------------|----------|
| Spec dir or requirements.md unreadable | `closing report: acceptance criteria could not be read` | MERGED and CLOSED |
| Review record and verification report both unreadable | AC lines with `not verified` plus `closing report: acceptance evidence could not be read` | MERGED and CLOSED |
| Gate artifact absent, unsafe or malformed | `closing report: verification artifact could not be read` | MERGED and CLOSED |
| `gh issue view` fails for the body or any related number | `closing report: related issues could not be read` | MERGED and CLOSED |
| Unexpected exception | `closing report: report could not be read` | MERGED and CLOSED |

## Alternatives Considered

- Building the report in the supervisor from artifacts: rejected, the delivered worktree holding the artifacts is removed by the controller before the supervisor sees the result.

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #659 | 2026-11-29 | Initial feature design |
| #659 | 2026-11-29 | Spec revised before delivery |
