# Design: Skip the contribution gate on draft pull requests

**Issue**: #674
**Date**: 2026-11-30
**Status**: Approved
**Author**: Rich Nunley

## Overview

The managed workflow template in `references/contribution-gate.md` gains a job-level condition, `if: github.event.pull_request.draft == false`, on the `contribution-gate` job, and its managed version moves from 8 to 9. The trigger list is unchanged, so `ready_for_review` still starts a run when a draft is marked ready. This repository's `.github/workflows/nmg-sdlc-contribution-gate.yml` is replaced with the new template.

## Architecture

1. `references/contribution-gate.md`: add the job condition to the YAML template, change both version constants to 9, and add a Lifecycle Behavior bullet stating that drafts are skipped and the gate runs when a pull request is marked ready.
2. `.github/workflows/nmg-sdlc-contribution-gate.yml`: byte-for-byte copy of the template.
3. `scripts/contribution-evidence.mjs` is unchanged: it extracts only the text after `script: |`, so the job condition does not reach local evaluation.
4. `scripts/sdlc-deliver.mjs` is unchanged: a skipped job reports conclusion `skipped`, which `evidenceForHead` already accepts with `SUCCESS` and `NEUTRAL`.
5. Upgrade: the existing Outdated managed workflow row (marker present, numeric version lower than current) replaces version 8 gates with version 9, reported as `updated`.

## Alternatives Considered

| Option | Decision | Reason |
|--------|----------|--------|
| Job-level `if` on the draft flag | Selected | The run reports skipped, delivery already accepts skipped, and the trigger list stays the same |
| Drop `opened` and `edited` from the triggers | Rejected | Non-draft pull requests would no longer be evaluated when opened or when their body is fixed |
| Exit early inside the script for drafts | Rejected | The job would report success for a draft that was never evaluated |

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #674 | 2026-11-30 | Initial feature design |
