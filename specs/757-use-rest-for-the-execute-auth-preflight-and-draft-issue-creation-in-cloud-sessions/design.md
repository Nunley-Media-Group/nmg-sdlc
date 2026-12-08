# Root Cause Analysis: Use REST for the execute auth preflight and draft-issue creation in cloud sessions

**Issue**: #757
**Date**: 2026-12-08
**Status**: Approved
**Author**: Claude Code
**Related Spec**: specs/743-use-only-githubs-rest-api-so-nmg-sdlc-works-in-cloud-threads/

## Root Cause

`gh auth status` validates the token itself and reports a cloud session's proxied GH_TOKEN as invalid, though REST calls through it work. #743 moved every GraphQL and porcelain call to REST but left this preflight and draft-issue's `gh issue create` example.

## Fix Strategy

`runExecute` preflights with `gh api user`. draft-issue's `ghCreateArgs` example becomes `gh api repos/{owner}/{repo}/issues --method POST` with `-f title`, `-f body`, `-f labels[]` and `-F milestone`, and says never to use `gh issue create`.

## Blast Radius

Only the preflight call and its failure text change; the supervisor's stop line now reads `GitHub authentication failed (gh api user)`.

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #757 | 2026-12-08 | Initial root cause analysis |
