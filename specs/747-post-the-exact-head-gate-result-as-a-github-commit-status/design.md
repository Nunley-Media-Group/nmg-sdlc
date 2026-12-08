# Design: Post the exact-head gate result as a GitHub commit status

**Issue**: #747
**Date**: 2026-12-08
**Status**: Approved
**Author**: Claude Code

## Overview

`postGateStatus(cwd, { sha, state, description })` in `scripts/sdlc-remote-coordination.mjs` posts `POST repos/{o}/{r}/statuses/{sha}` with context `nmg-sdlc/gate` and returns `{ ok }` or `{ ok: false, reasonCode }` without throwing. The controller's routing in `scripts/sdlc-execute.mjs` already knows, at each published head, whether the gate is green, failed, cut off, or about to be dispatched; it posts `success`, `failure`, `error` or `pending` once per head and state, only when `sharedStateMode(env)` is `github`, and prints `#N: warning: gate commit status not posted (<reasonCode>)` once on a refused write.
