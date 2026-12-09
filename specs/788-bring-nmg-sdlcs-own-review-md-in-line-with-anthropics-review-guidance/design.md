# Root Cause Analysis: Bring nmg-sdlc's own REVIEW.md in line with Anthropic's review guidance

**Issue**: #788
**Date**: 2026-12-09
**Status**: Approved
**Author**: Claude Code
**Related Spec**: specs/752-add-a-correctness-review-lens-that-uses-code-review/

## Root Cause

`REVIEW.md` was written from the #752 template, before the documented structure and evidence advice were checked, and its "plus N similar" line was written for pull-request comments. In the verify review/repair loop the repair fixes only listed findings, so unlisted repeats come back in the next round.

## Fix Strategy

Rewrite the root `REVIEW.md` only. The plugin template and onboard/upgrade hydration are #787.

## Error and State Paths

- None: a documentation file, read from the default branch after merge

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #788 | 2026-12-09 | Initial root cause analysis |
