# Defect Report: Bring nmg-sdlc's own REVIEW.md in line with Anthropic's review guidance

**Issue**: #788
**Date**: 2026-12-09
**Status**: Approved
**Author**: Claude Code
**Related Spec**: specs/752-add-a-correctness-review-lens-that-uses-code-review/

## Reproduction

1. Read the root `REVIEW.md`.
2. Compare it with https://code.claude.com/docs/en/code-review-customize.

## Expected vs Actual

| | Description |
|---|-------------|
| **Expected** | The documented sections, a rule to report every instance of a defect, and an evidence rule. |
| **Actual** | It says "plus N similar" instead of listing repeats, has no instance-sweep or evidence rule, and its headings differ from the documented structure. |

## Acceptance Criteria

### AC1: Documented structure

**Given** `REVIEW.md`
**When** a reviewer reads it
**Then** it has What Important means here, Cap the nits, Do not report, Always check and This repository, and it holds review rules only

### AC2: Every instance of a defect is reported

**Given** a review that finds a defect
**When** it reports it
**Then** `REVIEW.md` tells it to name the rule the defect breaks, search the change and the code it reaches for every other instance, and report each location; the nit cap applies to Nits alone, and "plus N similar" is gone

### AC3: Evidence for behavior claims

**Given** a finding about behavior
**When** it is reported
**Then** `REVIEW.md` requires a `file:line` citation in the source

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #788 | 2026-12-09 | Initial defect report |
