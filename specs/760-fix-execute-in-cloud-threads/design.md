# Root Cause Analysis: Fix execute in cloud threads

**Issue**: #760
**Date**: 2026-12-08
**Status**: Approved
**Author**: Claude Code
**Related Spec**: specs/757-use-rest-for-the-execute-auth-preflight-and-draft-issue-creation-in-cloud-sessions/

## Root Cause

1. `remoteHead()` passed a bare branch pattern to `git ls-remote`, which suffix-matches `spec/<branch>`, and parsed only a single line.
2. `checkout()` required a branch name; cloud sessions start detached.
3. `runWorktreeCommand` passed only `SAFE_ENV`, dropping `HTTPS_PROXY`, `NODE_EXTRA_CA_CERTS`, `SSL_CERT_FILE` and the like.
4. `repairDispatch()` treated any recorded failure as a repair, including a failed start.

## Fix Strategy

`remoteHead` asks for `refs/heads/<branch>` and scans every line for the exact ref. `checkout` takes `detachedOk`, used for the invoking checkout. `NETWORK_ENV` (standard proxy and CA names) joins `SAFE_ENV` for setup and teardown. `repairDispatch` exempts a failure whose step is `start` and `worktree_setup_failed`.

## Blast Radius

Only a detached invoking checkout, multi-line `ls-remote` output, setup environments and the model entry after a start failure change.

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #760 | 2026-12-08 | Initial root cause analysis |
