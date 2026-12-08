# Design: Use only GitHub's REST API so nmg-sdlc works in cloud threads

**Issue**: #743
**Date**: 2026-12-08
**Status**: Approved
**Author**: Claude Code

## Overview

`src/gh-rest.mjs` exports `withRestFallback(run)`, which wraps the spawnSync-style `run(command, args, options)` every script already injects. The wrapped runner runs each command as written. Only when a `gh` result is the cloud session's GraphQL refusal (`graphqlRefused`) does it answer the same command from the REST API through `gh api`, and return a result in the porcelain's shape: JSON with the requested `--json` fields, a `--jq` path applied (`simpleJq` supports the `.a.b`, `.a[].b` and `.[]` forms scripts use), and `gh pr checks` exit codes (1 fail, 8 pending, 0 pass).

Each script's `defaultRun` becomes `withRestFallback(spawnDefaultRun)`, so tests that inject their own `run` are unaffected and local sessions take the original path.

## Translations

| Command | REST |
|---------|------|
| `repo view` | `repos/{o}/{r}` |
| `issue view/list/edit/close` | `issues/{n}`, `issues?state=`, `issues/{n}/labels`, `PATCH issues/{n}`; `closedByPullRequestsReferences` from the issue timeline's cross-references whose body closes the issue |
| `label list/create` | `labels` |
| `pr view` (number or current branch), `pr list` | `pulls/{n}`, `pulls?head=`; `closingIssuesReferences` parsed from the body, `mergeStateStatus` from `mergeable_state` |
| `pr create/edit/merge` | `POST pulls`, `PATCH pulls/{n}`, `PUT pulls/{n}/merge` (with `sha` from `--match-head-commit`) |
| `pr ready` | `POST pulls/{n}/ccr/ready_for_review` |
| `pr checks` | `commits/{sha}/check-runs` and `commits/{sha}/status`; `--required` from branch protection and rulesets |
| `run view` | `actions/runs/{id}` |
| review-thread GraphQL query | `pulls/{n}/reviews` and `pulls/{n}/ccr/review_threads` |

Projects (v2) items are GraphQL-only. `issue view` reports `projectItems: []`, and `start-issue`'s board update already skips an unreadable board.
