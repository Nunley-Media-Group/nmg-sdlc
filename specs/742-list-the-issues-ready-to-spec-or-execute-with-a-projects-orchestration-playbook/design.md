# Design: List the issues ready to spec or execute, with a Projects orchestration playbook

**Issue**: #742
**Date**: 2026-12-08
**Status**: Approved
**Author**: Claude Code

## Overview

A new deterministic script, `scripts/sdlc-ready-set.mjs`, answers which open issues a coordinator can hand to a thread now. A new reference, `references/projects-orchestration.md`, tells the coordinator how to use it.

## Components

| File | Change | Requirement |
|------|--------|-------------|
| `scripts/sdlc-ready-set.mjs` | New: `readySetClient`, `listOpenIssues`, `computeReadySet`, `runCli` | AC1 to AC4, FR1, FR4 |
| `scripts/sdlc-safe-recoveries.mjs` | Now exports `declaredSpecEntries`, moved from `scripts/sdlc-execute.mjs` | FR2 |
| `scripts/sdlc-execute.mjs` | Imports `declaredSpecEntries` instead of defining it | FR2 |
| `references/projects-orchestration.md` | New playbook | AC5 |
| `README.md`, `CHANGELOG.md` | Document the script and the playbook | FR3 |

## Data Flow

1. `readySetClient` reads `git remote get-url origin` and parses it with `parseGitHubRemote` from `src/host-events.mjs`. It returns the client shape `scripts/issue-dependencies.mjs` expects, so no `gh repo view` (GraphQL) call is made.
2. `listOpenIssues` pages `GET repos/{repo}/issues?state=open&per_page=100` until a short page, skipping pull requests. A failed or malformed page throws `ready_set_unavailable`.
3. For each issue, `readBlockedBy` reads the official blocked-by relation (REST). Open blockers become `blockedBy`.
4. An issue without `spec-created` goes to `ready.spec`. An issue with it goes to `blocked` when `resolveSpecDir` finds no single spec directory (`spec_missing`, or `spec_status_ambiguous`) or when it has an open blocker (`dependency_blocked`), and to `ready.execute` otherwise.
5. Each `ready.execute` row's declared files come from `declaredSpecEntries`, and `declaredOverlap` from `scripts/sdlc-shared-state.mjs` pairs it with every other ready row.

## Output

```json
{
  "ok": true,
  "repository": "owner/repo",
  "ready": {
    "spec": [{ "number": 12, "title": "…", "blockedBy": [] }],
    "execute": [{ "number": 10, "title": "…", "blockedBy": [], "specDir": "specs/10-x", "overlaps": [{ "issue": 11, "files": ["src/a.mjs"] }] }]
  },
  "blocked": [{ "number": 13, "title": "…", "blockedBy": [10], "reasonCode": "dependency_blocked" }]
}
```

A failure prints `{ "ok": false, "reasonCode": "ready_set_unavailable", "message": "…" }` and exits 1.

## Alternatives Considered

| Option | Decision | Reason |
|--------|----------|--------|
| A `--ready` flag on `/sdlc-status` | Rejected | `commands/sdlc-status.md` is generated with a fixed `[--json]` argument contract, and status describes one session's issue, not the repository's queue |
| Reuse `createIssueDependencyClient` | Rejected | It calls `gh repo view`, which uses GraphQL and fails in cloud threads |

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #742 | 2026-12-08 | Initial design |
