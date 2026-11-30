# Requirements: Skip the contribution gate on draft pull requests

**Issue**: #674
**Date**: 2026-11-30
**Status**: Approved
**Author**: Rich Nunley

## User Story

**As a** developer opening pull requests in a project that runs the managed nmg-sdlc contribution gate
**I want** the gate to skip draft pull requests and run when a pull request is marked ready for review
**So that** a pull request still being written does not fail the gate and send a failure notification before its evidence is in place

## Background

The managed contribution gate runs on `opened`, `synchronize`, `reopened`, `edited` and `ready_for_review` whether or not the pull request is a draft. A pull request opened before its body carries the issue, spec, changed-path and verification evidence fails within seconds and sends a failure notification, even when the body is completed shortly after and the next run passes on the same head.

## Acceptance Criteria

### AC1: Draft pull requests skip the gate

**Given** a project with the current managed contribution gate
**When** a draft pull request is opened, edited, synchronized or reopened
**Then** the `Validate nmg-sdlc contribution evidence` job is skipped and no failure is reported

### AC2: The gate runs when a pull request is marked ready

**Given** a draft pull request in a project with the current managed contribution gate
**When** the pull request is marked ready for review
**Then** the gate evaluates the pull request's evidence exactly as before and passes or fails on that evidence

### AC3: Non-draft pull requests are evaluated unchanged

**Given** a pull request that is not a draft
**When** it is opened, edited, synchronized or reopened
**Then** the gate evaluates it exactly as before

### AC4: Outdated managed gates are upgraded

**Given** a project whose gate carries managed version 8 or lower
**When** `/sdlc-upgrade-project` reconciles the managed contribution gate
**Then** the workflow is replaced with the new template and reported as `updated`

## Functional Requirements

| ID | Requirement | Priority |
|----|-------------|----------|
| FR1 | The managed gate job runs only when the pull request is not a draft | Must |
| FR2 | `ready_for_review` stays a trigger so the gate runs when a draft is marked ready | Must |
| FR3 | The managed version advances to 9 so existing projects receive the change through upgrade | Must |
| FR4 | This repository's own gate matches the new template | Must |
| FR5 | The contribution guide and README state that the gate skips drafts and runs when a pull request is marked ready | Should |

## Out of Scope

- Changing which evidence the gate requires, or adding a reduced-evidence mode
- Changing how `/sdlc-execute` creates pull requests or marks them ready
- Branch protection or required-check settings

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #674 | 2026-11-30 | Initial feature spec |
