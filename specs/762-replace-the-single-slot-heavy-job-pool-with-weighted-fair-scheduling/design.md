# Design: Replace the single-slot heavy-job pool with weighted, fair scheduling

**Issue**: #762
**Date**: 2026-12-08
**Status**: Approved
**Author**: Claude Code

## Overview

- `src/heavy-pool.mjs`:
  - `heavyPoolConfig(env)` reads `heavyJobCapacity`, `heavyJobDefaultCost` and the legacy `heavyJobSlots` on every call.
  - `heavyJobCost` clamps a cost to the capacity.
  - Holders keep the `heavy-jobs/slot-<k>.lock` files, now with `cost`, so earlier versions still see them as held slots.
  - Waiters write `heavy-queue/ticket-<id>.json` atomically.
  - Each poll takes the `heavy-queue/queue.reclaim` lock (the existing reclaim guard). It prunes dead tickets, orders tickets with `heavyGrantOrder` (round-robin by least recently granted project, then FIFO), and grants this ticket only when it and every ticket ahead of it fit in the free capacity. It then writes the lowest free slot lock and records the project's grant time in `heavy-queue/grants.json`.
  - After the write, capacity is checked again and the grant is undone if it no longer fits (because of an earlier version's lock or a replaced dead holder).
- `heavyPoolHolders` adds `cost` and `overrun`, and `heavyPoolWaiters` lists tickets in grant order.
- `src/sdlc-verification-runtime.mjs`: the coverage check takes capacity only when `coverage.heavy` is set. A validation's `heavy` may be a cost.
- `src/test-coverage.mjs` and `src/sdlc-steering-runtime.mjs` accept the new `heavy` values.
- `scripts/sdlc-heavy-pool.mjs` gains `--cost` and the richer `list`. `src/host-events.mjs` approves the wrapper with `--cost`.
- Status (`host.heavyCapacity`, `heavyDefaultCost`, `waiters[]`) and the board (`heavyWaits`) show the queue.
- `scripts/jest-global-setup.mjs` and `jest-global-teardown.mjs` isolate the host state directory.

## Error and State Paths

- **A waiter crashes.** Its ticket fails the pid and start-token check, and the next poll removes it.
- **The queue lock is held by a crashed process.** The reclaim guard breaks it, as for slot locks.
- **A ticket or temporary file is left half-written.** It is removed once it is older than 10 s.
- **Cancellation or an exception while waiting.** The ticket is removed in `finally`.
- **The configuration shrinks below current use.** No holder is evicted, and waiters wait until use falls.

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #762 | 2026-12-08 | Initial design |
