# Requirements: Run the skill-inventory audit as registered validations instead of CI

**Issue**: #718
**Date**: 2026-12-03
**Status**: Approved
**Author**: Claude Code
**Related Spec**: specs/681-check-in-early-when-a-stage-runs-past-its-recorded-time-budget/

## User Story

**As a** maintainer of nmg-sdlc
**I want** the skill-inventory audit to run as registered validations instead of a separate CI workflow
**So that** a green registered gate at the exact head is the whole merge evidence, as the trusted-gate model requires

## Background

`/sdlc-upgrade-project` reported a `trusted-gate` item with `ci_only_checks`: `.github/workflows/skill-inventory-audit.yml` ran three merge-blocking checks that no registered validation ran (the canary Jest test, `node scripts/skill-inventory-audit.mjs --check`, and an inline baseline-freshness diff). The owner approved moving them into `steering/manifest.json` and deleting the workflow.

## Acceptance Criteria

### AC1: The change tier runs the audit when audited files change

**Given** a change to a workflow entrypoint, an agent, a reference, the baseline, the audit scripts, the canary fixtures or the audit test
**When** the change-tier gate runs
**Then** `repository.skill-inventory-tests`, `repository.skill-inventory` and `repository.skill-inventory-fresh` run and are required

### AC2: The full tier always runs the audit

**Given** `/sdlc-verify-full`
**When** the full-tier validations run
**Then** the `.full` copies of those three validations run

### AC3: A matching baseline passes the freshness check

**Given** a committed baseline equal to a fresh scan except for `generated_at`
**When** `node scripts/check-skill-inventory-fresh.mjs` runs
**Then** it exits 0

### AC4: A stale baseline fails the freshness check

**Given** a committed baseline that differs from a fresh scan
**When** `node scripts/check-skill-inventory-fresh.mjs` runs
**Then** it exits 1, names the regenerate command and prints at most 80 differing lines

### AC5: CI no longer runs the audit

**Given** this repository
**When** trusted-gate detection runs
**Then** `.github/workflows/skill-inventory-audit.yml` is absent and detection proposes nothing

### AC6: The documents agree

**Given** `README.md`, `CONTRIBUTING.md` and `steering/snippets/project-tech.md`
**When** a contributor reads what CI keeps
**Then** they name only the contribution gate and the marketplace sync, and name the audit among the registered validations

## Functional Requirements

| ID | Requirement | Priority |
|----|-------------|----------|
| FR1 | `steering/manifest.json` registers three required change-tier `builtin.command` validations scoped to the paths the workflow watched, plus `scripts/check-skill-inventory-fresh.mjs` | Must |
| FR2 | `steering/manifest.json` registers a required, always-run full-tier copy of each | Must |
| FR3 | `scripts/check-skill-inventory-fresh.mjs` compares a fresh `scan` with the committed baseline, ignoring `generated_at`, and exits 0, 1 or 2 | Must |
| FR4 | `.github/workflows/skill-inventory-audit.yml` is deleted | Must |
| FR5 | `README.md`, `CONTRIBUTING.md` and tech steering describe the new placement | Must |

## Out of Scope

- Test-layer migration of the remaining unit tests (#719)
- Changing what the audit extracts or how the baseline is generated

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #718 | 2026-12-03 | Initial requirements |
