# Design: Share the merge lock and in-flight registry across clones through GitHub

**Issue**: #740
**Date**: 2026-12-08
**Status**: Approved
**Author**: Claude Code

## Overview

A new module, `scripts/sdlc-remote-coordination.mjs`, shares the two pieces of repository-wide state that clones without a common disk must agree on: who may integrate and merge now (the merge lock), and which issues are in flight with which files (the in-flight registry). `scripts/sdlc-execute.mjs` uses it beside the existing local queue and records when the run's shared-state mode is `github`.

## Mode

`sharedStateMode(env)` is `github` when `NMG_SDLC_SHARED_STATE=github`, or when `CLAUDE_CODE_REMOTE=true` (every Claude Code cloud session, including Projects threads) and `NMG_SDLC_SHARED_STATE` is not `local`. Otherwise it is `local` and nothing changes. `scripts/jest-global-setup.mjs` clears both variables so the suite runs as a local session wherever it runs.

## Merge lock

Cloud sessions cannot push refs outside their own branch, so every lock operation uses GitHub's REST git-data API:

| Step | Call |
|------|------|
| Read | `GET repos/{r}/git/ref/nmg-sdlc/merge-lock`, then `GET repos/{r}/git/commits/{sha}`; the commit message is the holder JSON `{ schemaVersion, issue, branch, session, acquiredAt, expiresAt, released? }` |
| Write | `POST git/trees` (empty tree, once), `POST git/commits` with the observed commit as parent, then `PATCH git/refs/nmg-sdlc/merge-lock` with `force: false`, or `POST git/refs` when the ref does not exist |

A fast-forward-only update succeeds only when the ref still points at the observed commit, so a write is an atomic compare-and-swap. A `422` means another writer moved the ref first (`held`); any other refusal is `unavailable`.

`acquireMergeLock` returns `held` while another issue's unreleased lease is unexpired, renews its own lease when less than half remains, and otherwise writes a new holder (reclaiming an expired lease). `releaseMergeLock` writes `released: true` when this issue holds the lock. The lease is 2 hours; the holder renews it at each stage it starts at the head of its local queue.

## In-flight registry

| Operation | Calls |
|-----------|-------|
| `markInFlight` | `POST repos/{r}/issues/{n}/labels` with `sdlc:in-flight` (GitHub creates a missing label); find the issue comment containing `<!-- nmg-sdlc:in-flight -->` and `PATCH` it, or `POST` one, holding `<!-- nmg-sdlc:in-flight-data {branch, declaredFiles} -->` |
| `clearRemoteInFlight` | `DELETE repos/{r}/issues/{n}/labels/sdlc%3Ain-flight` (a missing label counts as removed) |
| `remoteInFlightOverlaps` | `GET repos/{r}/issues?state=open&labels=sdlc:in-flight`, each issue's marked comment, then `declaredOverlap` |

## Execute integration

| Point in `runExecute` | Change |
|--------------------------|--------|
| Local queue head reached | `holdMergeLock`: acquire or renew; on `held` print `#N: waiting for merge lock held by #M` once, sleep 30 s and observe again; on `unavailable` print one warning and continue on local state only |
| `leaveQueue` | Also releases the lock |
| Start overlap check | Adds `remoteInFlightOverlaps` for issues the local records do not name; `inFlight` with declared files calls `markInFlight` and warns once when it fails |
| `MERGED and CLOSED`, and the per-issue `finally` | `clearRemoteInFlight` |

The repository comes from the `origin` remote (`parseGitHubRemote`), so no GraphQL call is made.

## Alternatives Considered

| Option | Decision | Reason |
|--------|----------|--------|
| `git push --force-with-lease` to `refs/nmg-sdlc/merge-lock` | Rejected | Cloud sessions' git proxy refuses pushes outside the session branch (HTTP 403), observed 2026-12-08 |
| A lock label on an issue | Rejected | Adding a label is not a compare-and-swap; two clones could both add it |
| GitHub's hosted merge queue | Rejected | Out of scope; it changes the gate that runs at the exact head |

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #740 | 2026-12-08 | Initial design |
