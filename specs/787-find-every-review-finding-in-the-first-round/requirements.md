# Requirements: Find every review finding in the first round

**Issue**: #787
**Date**: 2026-12-09
**Status**: Approved
**Author**: Claude Code
**Related Spec**: specs/752-add-a-correctness-review-lens-that-uses-code-review/

## User Story

**As a** person delivering an issue through `/sdlc-execute`
**I want** the verify review to find every defect in its first round, and a re-review to check the repair
**So that** a delivery does not spend one review and one repair per defect it could have found at the start

## Background

In the #778 delivery the verify review took 7 rounds. After round 1, every round found a new real case of the same defect: a test result could be reused after a change it depends on (code run in a child process, README and VERSION reads, source files read as text, copied or opened files, directory listings). Each repair fixed the one case it was given. The design that holds by construction did not arrive until round 6. The causes:

1. Nothing asks for a defect's whole class or a sweep for its siblings, in any of the four lenses.
2. The review samples. The correctness lens runs `/code-review medium`, under a default limit of 32 findings, and the verify stage runs at `medium` effort.
3. `REVIEW.md` says "plus N similar" instead of listing repeats, and only the correctness lens reads it.
4. Repairs fix instances, not classes.
5. Nothing tells a regression from a miss, and nothing bounds the loop.

The design follows current published practice:

- Separate finding from verifying: Anthropic's Opus prompting guide and Code Review pipeline.
- Variant analysis after each finding: Trail of Bits, Google Project Zero.
- Fixes that hold by construction: the OWASP positive security model.
- Bounded evaluator-optimizer loops: Anthropic's "Building effective agents".
- Re-reviews scoped to the repair: Claude Code Code Review.
- The mutation question for tests: Google's code review guide and its mutation-testing study.
- FMEA-style failure enumeration: NASA SWEHB.
- What `REVIEW.md` holds and how it is laid out: Claude Code docs, CodeRabbit, GitHub Copilot.

Every source is listed under **Sources** at the end of this file.

## Acceptance Criteria

### AC1: Every lens finds before it filters

**Given** a verify review
**When** any of the four lenses runs
**Then** it reports every defect it finds, each with a severity and a `confidence`, and leaves nothing out for low confidence or severity. A separate verification step then confirms each finding against the code. It drops only findings it can refute, records the reason for each one it drops, and never changes a severity

### AC2: Every finding names its class and the sweep for siblings

**Given** a confirmed `blocking`, `major` or `minor` finding
**When** the review is finalized
**Then** the finding has a `class` (the rule the defect breaks, stated generally) and a `sweep` (where the reviewer searched, widened until a pass found nothing new, and what it found), and every sibling found is recorded; a finding without them is refused with `review_checklist_incomplete`

### AC3: An open-ended design is flagged for redesign

**Given** a defect whose class cannot be closed by listing cases, because the code enumerates the ways something can happen (a denylist)
**When** the reviewer records it
**Then** the finding has `remedy: "redesign"` and names a design that holds by construction (a single choke point, an allowlist, failing closed); a `remedy` other than `fix` or `redesign` is refused

### AC4: Each lens enumerates and records what it checked

**Given** a verify review
**When** a lens is marked `complete`
**Then** it records a non-empty `checked` list, or the review is refused with `review_checklist_incomplete`:
- **acceptance**: one trace per criterion and requirement, with its entry point, the `file:line` that does it, the test and whether the result is observed
- **failure-paths**: for every new or changed input, I/O call or state change, the matrix of error, timeout, missing, malformed or out-of-range input, partial write, crash and restart, retry and idempotency, and concurrent use, with an outcome for each cell
- **test-quality**: for every new or changed branch, a named mutation and the test that would fail on it (or a finding that none would), with mocks on the path under test flagged
- **correctness**: the `/code-review` run (or the hand review) and each confirmed lead

### AC5: The correctness lens does not sample

**Given** a review where `/code-review` is available
**When** the correctness lens runs
**Then** it invokes `/code-review xhigh <diff target> --max-findings all`, with the level always typed and no `--fix` or `--comment`

### AC6: Every lens follows REVIEW.md, which never shortens the record

**Given** a project with a root `REVIEW.md`
**When** the review runs
**Then** all four lenses apply its Important definition, its always-check rules and its evidence rules. Its do-not-report rules, nit cap and any "plus N similar" wording never shorten the review record or relax a spec row

### AC7: The review runs at a high effort of its own

**Given** `steering/sdlc-models.json` with or without an optional `review` entry
**When** `/sdlc-execute` dispatches the verify review phase
**Then** the review worker runs on the `review` entry, which defaults to `opus` at `xhigh`, while the gate phase keeps the `verify` entry; an invalid `review` entry fails like any other stage entry

### AC8: A re-review checks the repair and says where each finding came from

**Given** a review whose previous review at an ancestor head closed with findings
**When** it is opened and finalized
**Then** it confirms each earlier finding fixed (or records it `unfixed`) and reviews the repair diff. Its `round` is the previous round plus one; a first review, or one after a passed review, is round 1. Each finding needs an `origin`: `unfixed`, `regression` (in the repair diff) or `missed` (present at the earlier reviewed head). Without one it is refused with `review_checklist_incomplete`

### AC9: A missed finding changes the repair

**Given** a review in round 2 or later with a `missed` finding
**When** it is finalized
**Then** the handoff carries `round` and `convergence: { round, missed, classes, notConverging: true }`. Its summary tells the repair to replace the approach for each missed class with one that holds by construction, to fix every instance, and to add an always-check rule for the class to the project's `REVIEW.md`

### AC10: The loop is bounded

**Given** an `/sdlc-execute` run whose verify review has handed back findings four times in a row in this run
**When** the controller reads the fourth of those handoffs
**Then** the run stops with `review_not_converging` and a diagnosis naming each round's classes, and does not dispatch another repair. The controller counts these rounds itself, in its own run state: a passed review resets the count, and a new `/sdlc-execute` run starts at 0. No round count is stored outside the run, so nothing has to be reset by hand, and the record's `round` (AC8) is never read to decide the stop

### AC11: Repairs fix the class, with evidence

**Given** a review handoff with findings
**When** implement repairs them
**Then** it restates each finding's class and the list of instances before editing, fixes every instance (including any the sweep missed), builds the named design for a `redesign` finding, and shows a test that failed before the fix and passes after it, or names why none can

### AC12: The REVIEW.md template follows the documented structure

**Given** `references/review-md-template.md`
**When** it is read
**Then** it has the sections What Important means here, Cap the nits, Do not report and Always check, with the every-instance and `file:line` evidence rules, a placeholder for path-specific bars and project rules, no "plus N similar", and no external links

### AC13: Onboarding hydrates REVIEW.md from the project

**Given** `/sdlc-onboard-project` in a project without `REVIEW.md`
**When** the plan is built
**Then** it proposes a `REVIEW.md` hydrated from the project's own evidence:
- the checks its registered validations and CI already enforce, under Do not report
- its generated, vendored and lockfile paths
- higher bars for named paths
- always-check rules from its steering and `CLAUDE.md` conventions

The file must have no placeholder left, the required sections, at most 150,000 bytes and at most 64 links, or `sdlc-review-md.mjs` refuses it. Nothing in the instructions names a language or framework

### AC14: Upgrade brings an existing REVIEW.md up to date without overwriting it

**Given** `/sdlc-upgrade-project`
**When** `REVIEW.md` is absent, identical to an earlier plugin template, or the project's own
**Then** it proposes, in order:
- a hydrated file, when `REVIEW.md` is absent
- replacing it with a hydrated file, when it matches an earlier template
- a list of suggested changes, when it is the project's own: each missing managed rule (every-instance, evidence) with its exact template text, and each superseded "plus N similar" sentence found. Upgrade never edits a customized `REVIEW.md`; the person applies the suggestions

Declining writes nothing, and nothing changes without approval

### AC15: Earlier records still work

**Given** a review record written before this change (no `round`, findings without `class`, lenses without `checked`)
**When** the next review is opened after it
**Then** the earlier record counts as round 1, its findings are carried as before, and only the new review needs the new fields

## Functional Requirements

| ID | Requirement | Priority |
|----|-------------|----------|
| FR1 | `scripts/sdlc-review.mjs` records `round`; requires `class`, `sweep` and `confidence` on every confirmed non-`info` finding, `origin` from round 2, `checked` on every complete lens; accepts `remedy` `fix`/`redesign` and `dropped` (refuted leads with a reason); adds `round` and `convergence` to the handoff | Must |
| FR2 | `workflows/verify-code/WORKFLOW.md` and `agents/architecture-reviewer.md`: find-then-verify, per-lens enumeration, variant sweep, redesign check, REVIEW.md for all lenses, `/code-review xhigh --max-findings all` | Must |
| FR3 | `src/stage-models.mjs`: optional `review` entry, default `opus`/`xhigh`; `scripts/sdlc-execute.mjs` uses it for the review phase | Must |
| FR4 | `scripts/sdlc-execute.mjs` counts consecutive review hand-backs with findings in its own run state and stops with `review_not_converging` at the fourth; `workflows/execute/WORKFLOW.md` tells the supervising session how to handle a not-converging review | Must |
| FR5 | `workflows/write-code/WORKFLOW.md` repairs whole classes with evidence and implements a `redesign` remedy | Must |
| FR6 | `references/review-md-template.md`, a hydration reference, `scripts/sdlc-review-md.mjs` (`check`, hydrated `ensure`, `detect` with `stock`/`customized`, `missingRules` and `supersededLines`; no command edits a customized file), and the onboard and upgrade workflows | Must |
| FR7 | Nothing added names a language, framework or test runner; project specifics come from the project's own files | Must |
| FR8 | Generated `commands/` files regenerated; README and CHANGELOG updated | Must |

## Out of Scope

- Running mutants or tests during the review (it stays read-only; the gate runs tests)
- Running each lens several times and taking the union (a cost the round cap and sweep make unnecessary for now)
- The gate phase and its validations
- When a re-review is `scoped` or `full`

## Sources

- Anthropic, Prompting Claude Opus 4.8 (separate finding from filtering): https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/prompting-claude-opus-4-8
- Claude Code docs: Code Review https://code.claude.com/docs/en/code-review ; customize and REVIEW.md https://code.claude.com/docs/en/code-review-customize ; local `/code-review` levels and `--max-findings` https://code.claude.com/docs/en/code-review-local ; re-reviews and recurring findings https://code.claude.com/docs/en/code-review-pull-requests ; best practices (effort for find-every-instance work, evidence) https://code.claude.com/docs/en/best-practices
- Anthropic, Building effective agents (stopping conditions): https://www.anthropic.com/research/building-effective-agents
- Anthropic, Bringing Code Review to Claude Code: https://claude.com/blog/code-review
- Trail of Bits, variant analysis: https://trailofbits.com/skills/variant-analysis/
- Google Project Zero, Déjà vu-lnerability: https://projectzero.google/2021/02/deja-vu-lnerability.html
- OWASP, positive security model: https://wiki.owasp.org/index.php/Positive_security_model
- Huang et al., LLMs cannot self-correct reasoning yet: https://arxiv.org/abs/2310.01798
- Google eng-practices, what to look for in a code review: https://google.github.io/eng-practices/review/reviewer/looking-for.html
- Google, practical mutation testing at scale: https://ar5iv.labs.arxiv.org/html/2102.11378
- Google Testing Blog, don't overuse mocks: https://testing.googleblog.com/2013/05/testing-on-toilet-dont-overuse-mocks.html
- NASA SWEHB, software FMEA: https://swehb.nasa.gov/x/kABiC
- Cursor, building Bugbot: https://cursor.com/blog/building-bugbot ; one-finding-per-pass reports https://forum.cursor.com/t/bugbot-not-finding-all-bugs-first-pass/155309
- CodeRabbit, writing review instructions: https://docs.coderabbit.ai/configuration/guides/write-instructions
- GitHub, Copilot code review instructions files: https://blog.github.com/ai-and-ml/unlocking-the-full-power-of-copilot-code-review-master-your-instructions-files/

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #787 | 2026-12-09 | Initial feature spec |
| #787 | 2026-12-09 | AC10, AC14, FR4, FR6 simplified (approved by Rich): round cap counted in the controller's run state; customized REVIEW.md gets suggestions only |
