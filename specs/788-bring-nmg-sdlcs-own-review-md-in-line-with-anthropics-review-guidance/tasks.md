# Tasks: Bring nmg-sdlc's own REVIEW.md in line with Anthropic's review guidance

**Issue**: #788
**Date**: 2026-12-09
**Status**: Approved
**Author**: Claude Code
**Related Spec**: specs/752-add-a-correctness-review-lens-that-uses-code-review/

## Implementation Tasks

### T001: Rewrite REVIEW.md

**File(s)**: `REVIEW.md`
**Type**: Modify
**Depends**: none
**Acceptance**:
- AC1, AC2 and AC3 hold.

### T002: Release

**File(s)**: `CHANGELOG.md`
**Type**: Modify
**Depends**: T001
**Acceptance**:
- The CHANGELOG `[Unreleased]` bullet ends with `(#788)`; `REVIEW.md` ships nothing, so the version does not move.

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #788 | 2026-12-09 | Initial tasks |
