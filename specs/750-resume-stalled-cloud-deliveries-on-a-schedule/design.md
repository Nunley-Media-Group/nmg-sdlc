# Design: Resume stalled cloud deliveries on a schedule

**Issue**: #750
**Date**: 2026-12-08
**Status**: Approved
**Author**: Claude Code

## Overview

`scripts/sdlc-stalled.mjs` reads the in-flight registry (`listRemoteInFlight`), the merge-lock holder (`mergeLockHolder`, the issue an unexpired lease names), each issue's comments and stage evidence (#741), and its branch head's commit time, through the REST API only. The last activity is the latest of those times. An issue quiet for longer than `--idle-hours` (default 6) and not the lock holder is stalled, with `resume: "/sdlc-run execute #N"`; otherwise it is active with `reason` `holds_merge_lock` or `recent_activity`. Resuming is the scheduled task's job (#749); the controller then resumes from the branch and the evidence, and the gate runs again.
