# Defect Report: Keep the coverage command's output when the gate fails with coverage_failed

**Issue**: #759
**Date**: 2026-12-08
**Status**: Approved
**Author**: Claude Code
**Related Spec**: specs/584-scope-the-pre-merge-gate-s-tests-and-smoke-to-the-change-with-a-claude-selection-checked-by-coverage-and-a-surface-map/

## Reproduction

1. In a project with a valid `steering/test-coverage.json`, make a selected test fail only when the coverage command runs it.
2. Run the gate with `scripts/sdlc-verify-steering.mjs`.

## Expected vs Actual

| | Description |
|---|-------------|
| **Expected** | The evidence directory has a log of the coverage command, and the result names it, as it does for each validation. |
| **Actual** | `.nmg-sdlc/verification/<issue>/` has a log for each validation and none for coverage. Every opted-in validation fails with the same summary, `coverage_failed: coverage command failed: exited 1`. |

## Acceptance Criteria

### AC1: A failed coverage command leaves a log

**Given** the coverage command exits non-zero, times out or cannot start
**When** the gate records its results
**Then** the gate's evidence directory has `coverage-command.log`, with a `== status ==` section that gives the exit status, timeout or start error, followed by the `== stdout ==` and `== stderr ==` sections that the validation logs use

### AC2: The end of the output is kept

**Given** the coverage command writes more than 64 KiB to `stderr`
**When** it fails
**Then** the log keeps the last 64 KiB of `stderr`, after a `[truncated N bytes]` line that counts the bytes that were cut

### AC3: The result points to the log

**Given** a `coverage_failed` result from a failed coverage command
**When** it is read in the gate's artifact
**Then** its summary has the log's repository-relative path and up to the last 5 non-empty `stderr` lines, at most 1000 characters of them, keeping the end; and its `selection` evidence entry has the log path as `artifact`

### AC4: Passing runs are unchanged

**Given** the coverage command succeeds
**When** the gate finishes
**Then** no coverage log is written, and the coverage decision and the selected tests are the same as before

## Out of Scope

- Retrying a failed coverage command
- Changing how coverage is collected or checked

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #759 | 2026-12-08 | Initial defect report |
