# Tasks: Stop repeating a passed review on another machine, repair minor findings in place, and run smoke in cloud threads

**Issue**: #791
**Date**: 2026-12-09
**Status**: Approved
**Author**: Claude Code
**Related Spec**: specs/741-save-stage-evidence-on-the-pull-request-so-a-lost-session-can-resume/

## Implementation Tasks

### T001: Restore a passed review from issue evidence in both modes

**File(s)**: `scripts/sdlc-execute.mjs`
**Type**: Modify
**Depends**: none
**Acceptance**:
- `restoreReview` reads evidence in `local` and `github` mode, restores a passed review whose head is `HEAD` or an ancestor, and `reviewCurrent` decides the gate (AC1, AC2).
- `saveEvidence` still writes only in `github` mode (AC3).

### T002: Mark minor-only reviews for in-place repair and add `settle`

**File(s)**: `scripts/sdlc-review.mjs`, `scripts/sdlc-execute.mjs`
**Type**: Modify
**Depends**: none
**Acceptance**:
- `finalize` adds `repairInPlace` to a minor-only hand-back and changes nothing else (AC4, AC6).
- `settle` refuses unless every condition in the design holds, and on success rewrites the handoff as passed with `deferred` recorded (AC4, AC5).
- `minorFindingsRepaired` ignores deferred findings; the controller message reads `minor review findings repaired in place; review not repeated` (AC4).

### T003: Teach the review worker to repair, defer and settle

**File(s)**: `workflows/verify-code/WORKFLOW.md`, `agents/architecture-reviewer.md`, `workflows/execute/WORKFLOW.md`
**Type**: Modify
**Depends**: T002
**Acceptance**:
- The review phase describes the repair inside the findings' files, narrow checks, the REST follow-up, the publication helper and `settle`, and that the gate still runs at the merging head (AC4, AC5, AC7).
- Nothing names a language, framework or test runner (FR6).

### T004: Smoke over REST with a declared host requirement

**File(s)**: `steering/extensions/nmg-sdlc-smoke.mjs`, `steering/snippets/project-smoke.md`, `steering/manifest.json`
**Type**: Modify
**Depends**: none
**Acceptance**:
- No GraphQL and no GraphQL-backed `gh` porcelain in the provider or the snippet (AC8).
- `smoke-repository` capability and `requires` on both smoke validations (AC9).
- The gate for this issue runs `repository.nmg-sdlc-smoke` in the cloud thread that delivers it (AC10); where a remaining cloud gap stops it, it reports `unavailable_here` and the gate finishes on Rich's Mac, reusing the review (AC1).

### T005: Tests

**File(s)**: `scripts/__tests__/stage-evidence.test.mjs`, `scripts/__tests__/sdlc-review.test.mjs`, `scripts/__tests__/sdlc-execute.test.mjs`, `scripts/__tests__/nmg-sdlc-smoke.test.mjs`
**Type**: Modify
**Depends**: T001, T002, T004
**Acceptance**:
- Every scenario in `feature.gherkin` has a test tagged with its `@SCN` id.

### T006: Regenerate commands and update docs

**File(s)**: `commands/`, `README.md`, `CHANGELOG.md`
**Type**: Modify
**Depends**: T003
**Acceptance**:
- Generated command files match `renderAutomatedCommandMarkdown`; README describes in-place minor repair, review reuse across machines and smoke in cloud threads; a CHANGELOG `[Unreleased]` bullet ends with `(#791)`.

### T007: Version (delivery)

**File(s)**: `VERSION`, `package.json`, `.claude-plugin/plugin.json`
**Type**: Modify
**Depends**: T006
**Acceptance**:
- Delivery moves the version mirrors to the next minor version together (`enhancement`), per `steering/snippets/project-tech.md`.
