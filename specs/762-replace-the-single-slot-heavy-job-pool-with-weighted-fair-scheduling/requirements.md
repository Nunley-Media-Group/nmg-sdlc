# Requirements: Replace the single-slot heavy-job pool with weighted, fair scheduling

**Issue**: #762
**Date**: 2026-12-08
**Status**: Approved
**Author**: Claude Code

## User Story

**As a** person running nmg-sdlc deliveries for several projects on one machine
**I want** heavy jobs to share the machine by weight and take turns fairly across projects
**So that** one project's delivery does not sit for minutes behind another project's job, and cheap commands never wait

## Acceptance Criteria

### AC1: The coverage slot is opt-in

**Given** `steering/test-coverage.json` whose `coverage` command is not marked `heavy`
**When** the gate runs the coverage check
**Then** the command starts without taking heavy-job capacity, and a command marked `heavy: true` or `heavy: <cost>` takes that capacity

### AC2: Weighted capacity

**Given** a pool whose capacity is `heavyJobCapacity` (default: the CPU count)
**When** jobs declare costs (`heavy: <n>`, `--cost <n>`) or none (the default cost, half the capacity)
**Then** jobs run side by side while their costs fit, a job costing more than the capacity runs alone, and a legacy `heavyJobSlots: N` means capacity N at cost 1

### AC3: Fair queue

**Given** waiters from several projects
**When** capacity frees up
**Then** projects (keyed by git common directory) take turns, each project is first in, first out, no ticket is served ahead of a blocked one, and a dead waiter's ticket is skipped and removed

### AC4: Live configuration and visibility

**Given** a waiter and a changed `config.json`
**When** the waiter polls
**Then** it sees the new capacity, and `/sdlc-status`, `sdlc-heavy-pool.mjs list` and the board show holders (with cost and overrun) and waiters in queue order

### AC5: No lease expiry

**Given** a live holder that has run longer than an hour
**When** others wait
**Then** it keeps its capacity and is reported as an overrun

### AC6: Compatibility

**Given** a live `slot-N.lock` written by an earlier plugin version
**When** a new job asks for capacity
**Then** that lock counts at the default cost; the merge queue and exact-head gate are unchanged

### AC7: Tests never touch the real host state

**Given** the contract test suite
**When** it runs without `NMG_SDLC_HOST_STATE_DIR`
**Then** the Jest global setup gives it a throwaway host state directory and the teardown removes it

## Functional Requirements

| ID | Requirement | Priority |
|----|-------------|----------|
| FR1 | No repository- or language-specific behavior in the pool | Must |
| FR2 | Grants are made under a queue lock; a busy lock is retried within milliseconds, not a whole poll | Must |
| FR3 | README, steering schema and workflows describe capacity, cost, the queue and the opt-in coverage mark | Must |

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #762 | 2026-12-08 | Initial requirements |
