# Design: Save stage evidence on the pull request so a lost session can resume

**Issue**: #741
**Date**: 2026-12-08
**Status**: Approved
**Author**: Claude Code

## Overview

`scripts/sdlc-remote-coordination.mjs` adds `writeStageEvidence` and `readStageEvidence`. Comments are read through the REST issue-comments API and kept only when their author is the account `GET user` names and their marker holds a known stage and a 40-hex head. A write edits the stage's existing comment or posts a new one, and returns `{ ok }` or a reason without throwing.

`scripts/sdlc-execute.mjs`, when `sharedStateMode(env)` is `github`, saves `implement` evidence when an implement handoff passes and `review` evidence (with the reviewed head) when a review passes. Before deciding the verify phase at a head, a clone with no review record reads the evidence once per head and, when the passed review still covers this head (the same head, or an ancestor with only default-branch merges and controller commits since, #791), writes a minimal passed review record (`restoredFrom: "issue-evidence"`), so `reviewCurrent` sends the branch to the gate. The gate's own records are never restored.
