# Design: Find every review finding in the first round

**Issue**: #787
**Date**: 2026-12-09
**Status**: Approved
**Author**: Claude Code
**Related Spec**: specs/752-add-a-correctness-review-lens-that-uses-code-review/

## Overview

### Review record (`scripts/sdlc-review.mjs`)

- `initReview`: `round` is `(previous.round ?? 1) + 1` when the previous record closed with `findings` at an ancestor head (the condition that already fills `previousFindings`), otherwise 1. `priorClasses` collects earlier rounds' classes.
- Finding fields: `confidence` (`high`, `medium`, `low`), `class`, `sweep`, optional `remedy` (`fix`, `redesign`), and `origin` (`unfixed`, `regression`, `missed`) from round 2. `info` findings need only the current fields.
- `record.dropped`: refuted leads, each `{ lens, summary, reason }`. Each needs a non-empty `reason`.
- Lens field `checked`: a non-empty array of strings when `status` is `complete` (`not_run` needs none).
- `unevaluated` names each gap, as it does today.
- `finalizeReview`: handoff findings carry the new fields, plus `round` and `convergence: { round, missed, classes, notConverging }`. `notConverging` is true when round >= 2 and any finding is `missed`. A not-converging summary starts with the redesign instruction and the `REVIEW.md` rule instruction. Findings implied by a failing row keep their shape and are exempt.
- New exports: `MAX_REVIEW_ROUNDS = 4`, `FINDING_ORIGINS`, `FINDING_REMEDIES`, `FINDING_CONFIDENCE`.

### Stage models (`src/stage-models.mjs`, `scripts/sdlc-models.mjs`)

- Optional top-level `review` entry, validated like `selection`.
- `reviewModel(config)` defaults to `{ model: 'opus', effort: 'xhigh' }`.
- Upgrade's stage-model completion never adds the entry.

### Controller (`scripts/sdlc-execute.mjs`)

- The verify dispatch in phase `review` uses `reviewModel`. A repair redispatch still uses `repair`.
- The controller keeps `reviewRounds` for the issue in its own run state: each failed review hand-back with findings appends `{ head, classes }`; a passed review clears it. A new run starts empty. When the list reaches `MAX_REVIEW_ROUNDS`, the controller records the failure and throws `review_not_converging: round N: <round: classes; …>`, so no implement is dispatched. It never reads the record's `round` or any file outside its run state to decide this, so there is no ledger and no reset command.

### Workflows

**`workflows/verify-code/WORKFLOW.md`** (and the generated `commands/sdlc-verify-code.md`):
- **Find, then verify.** Each lens reports everything with severity and confidence. A verification pass then reads the code for each lead and confirms it or drops it with a reason. It never re-grades severity.
- **Per-lens enumeration** feeds `checked`:
  - acceptance trace table
  - failure-path matrix
  - test-quality mutation per branch, with mocks flagged
  - correctness lead list
- **Variant sweep.** State the root cause as a general rule. Search the change and the code it reaches, widening until a pass finds nothing new. Record every instance.
- **Redesign check.** Applies to code that enumerates cases (a denylist): name the by-construction design.
- **Re-review rules**: confirm each earlier finding is fixed, review the repair diff, and tag each finding's `origin`.
- `REVIEW.md` applies to all four lenses and never shortens the record.
- `/code-review xhigh <target> --max-findings all`.

**`agents/architecture-reviewer.md`**: step 2 names find-then-verify, the per-lens enumeration and the sweep.

**`workflows/write-code/WORKFLOW.md`**, `review_findings` repairs:
- restate the class and its instances first
- fix all of them
- build the named design for a `redesign` finding
- show the evidence (a test that failed before the fix and passes after)
- on a not-converging handoff, also add the class as an always-check rule to the project's `REVIEW.md`

**`workflows/execute/WORKFLOW.md`** gets a new subsection, "A review that keeps finding new defects":
- `accept` the hand-back
- `prompt` the repair worker with the missed classes and the by-construction design
- the controller stops the run at round 4
- report the stop as a halt naming each round's classes

### REVIEW.md

**`references/review-md-template.md`**:
- documented sections, the every-instance and evidence rules
- `<!-- nmg-sdlc:hydrate ... -->` markers where project facts go
- stable `<!-- nmg-sdlc:rule every-instance -->` and `<!-- nmg-sdlc:rule evidence -->` ids on managed rules
- no external links

**`references/review-md-hydration.md`** (new) says how to fill each marker from the project's own files:
- registered validations and CI steps go under Do not report
- generated, vendored and lockfile paths come from `.gitignore`, `.gitattributes` (`linguist-generated`), the manifest and the directory layout
- path bars and always-check rules come from steering snippets and `CLAUDE.md`
- project context stays in `CLAUDE.md`

The reference is stack-agnostic.

**`scripts/sdlc-review-md.mjs`**:
- `detect` returns one of:
  - `absent`
  - `stock`: byte-equal to the current template or one listed in `SUPERSEDED_REVIEW_MD_TEMPLATES` (by sha256)
  - `customized`, with `missingRules` and `supersededLines`
- `check --file F` refuses with:
  - `review_md_placeholder`: a marker is left
  - `review_md_sections_missing`: a required section is missing
  - `review_md_too_large`: over 150,000 bytes
  - `review_md_too_many_links`: over 64 links
- `ensure --from F` writes a checked file when `REVIEW.md` is absent, or stock with `--replace-stock`.
- No command edits a customized file. For `customized`, `detect` returns each missing rule's exact template text and each superseded sentence with its line number, and upgrade shows them as suggestions.

**Onboard and upgrade workflows**: hydrate, run `check`, show the file or the diff in the plan, and write only after approval. Upgrade category `review-md` covers `absent` and `stock` (write after approval) and `customized` (suggestions only; nothing is written).

### Documentation

README (verify review, `review` model entry, `REVIEW.md` hydration) and CHANGELOG.

## Error and State Paths

- Finding missing `class`, `sweep` or `confidence`: `review_checklist_incomplete`
- Unknown `remedy`, `origin` or `confidence`: `review_checklist_incomplete`
- Round 2+ finding without `origin`: `review_checklist_incomplete`
- Complete lens with empty or missing `checked`: `review_checklist_incomplete`
- Dropped lead without a reason: `review_checklist_incomplete`
- Previous record from before this change: round 1, carried as today
- Previous review passed, or not at an ancestor head: round 1
- Round 4 review with findings: run stops with `review_not_converging`
- Invalid `review` entry in `steering/sdlc-models.json`: `StageModelsError` naming it
- Hydrated `REVIEW.md` with a leftover marker, missing section, over 150,000 bytes or over 64 links: refused, nothing written
- `REVIEW.md` appears between detect and write: `ensure` reports `present` and writes nothing
- Customized `REVIEW.md`: never written; missing rules and superseded sentences are listed for the person
- A new `/sdlc-execute` run after a `review_not_converging` stop: starts counting at round 1
- `/code-review` unavailable: correctness lens reviews by hand with the same enumeration, or `not_run` with a reason

## Alternatives Considered

- **Raise the whole verify stage's effort.** Rejected: #568 chose `medium` for verify, which also runs the gate. A separate `review` entry raises only the review.
- **Run each lens several times and take the union.** Rejected for now: it multiplies cost, and the sweep and the round cap address the same misses.
- **Always scope re-reviews to the repair diff.** Rejected: a full re-review still catches real defects. `origin: missed` makes them visible and counts them toward the cap.
- **Overwrite an existing REVIEW.md.** Rejected: it is the project's own. Only an unedited plugin template is replaced, and only with approval.

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #787 | 2026-12-09 | Initial feature design |
| #787 | 2026-12-09 | Simplified after round 5 (approved by Rich): the round cap is counted in the controller's run state (no ledger, no reset command), and a customized REVIEW.md gets suggestions instead of an automatic edit |
