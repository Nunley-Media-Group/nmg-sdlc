# Defect Report: Fix execute in cloud threads: spec branch shadows the remote head, detached checkout, setup proxy, repair model

**Issue**: #760
**Date**: 2026-12-08
**Status**: Approved
**Author**: Claude Code
**Related Spec**: specs/757-use-rest-for-the-execute-auth-preflight-and-draft-issue-creation-in-cloud-sessions/

## Reproduction

1. In a Projects thread with nmg-sdlc 4.54.1, run `/sdlc-run execute #755`; #755's merged `spec/755-...` branch is still on the remote.

## Expected vs Actual

| | Description |
|---|-------------|
| **Expected** | Start, implement, verify and deliver run, and the issue merges. |
| **Actual** | `supervise` stops with `issue_branch_unreadable` (detached checkout); after a workaround, start's `npm ci` fails with `SELF_SIGNED_CERT_IN_CHAIN`; the redispatched implement runs on the `repair` entry; and execute stops with `implementation_not_published` though the branch is pushed. |

## Acceptance Criteria

### AC1: The remote head is the issue branch's own

**Given** the remote holds `refs/heads/<branch>` and `refs/heads/spec/<branch>`
**When** execute reads the branch's remote head
**Then** it asks for `refs/heads/<branch>` and returns that ref's SHA

### AC2: A detached primary checkout is accepted

**Given** a primary checkout on a detached HEAD
**When** `supervise` starts an explicit issue run
**Then** it does not stop with `issue_branch_unreadable`

### AC3: Setup keeps network trust

**Given** the host sets proxy and trusted-certificate variables
**When** the worktree setup command runs
**Then** it receives those variables, and still no other variable the manifest did not name

### AC4: Implement after a failed start is not a repair

**Given** a failed start, or `worktree_setup_failed`
**When** implement is dispatched next
**Then** it runs on the `implement` model entry

## Functional Requirements

| ID | Requirement | Priority |
|----|-------------|----------|
| FR1 | The network variables are a fixed list of standard proxy and CA names | Must |

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #760 | 2026-12-08 | Initial defect report |
