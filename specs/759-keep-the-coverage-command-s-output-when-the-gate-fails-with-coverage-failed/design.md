# Root Cause Analysis: Keep the coverage command's output when the gate fails with coverage_failed

**Issue**: #759
**Date**: 2026-12-08
**Status**: Approved
**Author**: Claude Code
**Related Spec**: specs/584-scope-the-pre-merge-gate-s-tests-and-smoke-to-the-change-with-a-claude-selection-checked-by-coverage-and-a-surface-map/

## Root Cause

1. `coverageCheck` in `src/sdlc-verification-runtime.mjs` builds the failed summary from `response.error.message` or the exit status only. It ignores the `stdout` and `stderr` that `runCoverageCommand` returns and writes no log, unlike `commandProvider`, which writes `<logDir>/<validationId>.log` through `writeCommandLog`.
2. `runCoverageCommand` keeps only the first 64 KiB of `stderr`, but a test runner usually reports its failure at the end.

## Fix

- `runCoverageCommand` keeps the last 64 KiB of `stderr`, dropping the oldest chunks, and returns `stderrTruncated`, the number of bytes it dropped.
- `runSteeringValidations` passes `logDir` (`.nmg-sdlc/verification/<key>`, the directory of the validation logs) to `coverageCheck`.
- When the coverage command cannot start, exits non-zero, is ended by a signal, times out or overflows its report cap, `coverageCheck` writes `<logDir>/coverage-command.log`. The log has `== status ==` (for example `exited 1`, `timed out after 3600 s` or `start failed: <message>`), then `== stdout ==` with `tailBounded(stdout)`, then `== stderr ==` with `[truncated N bytes]` first when `stderrTruncated` is positive.
- The failed summary becomes `coverage_failed: <reason>; log: <path>; stderr: <tail>`. `<tail>` holds up to the last 5 non-empty `stderr` lines joined by ` | `, and is cut to its last 1000 characters. `; stderr: …` is left out when `stderr` is empty, and `; log: …` is left out when the log cannot be written.
- `coverageCheck` returns `artifact` with the log path. The `selection` evidence entries that the gate writes for `coverage_failed` results carry it as `artifact`.
- A successful coverage run, a cancelled one and an invalid report keep their current behavior and write no log.

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #759 | 2026-12-08 | Initial design |
