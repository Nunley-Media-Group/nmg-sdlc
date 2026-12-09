---
name: onboard-project
description: "Initialize a project for the SDLC. Use when `/sdlc-onboard-project`. Bootstrap greenfield or reconcile brownfield specs from history. Delegates template upgrade to /sdlc-upgrade-project. Once per project."
---

# Onboard Project

Read `../../references/claude-code-tooling.md` and `../../references/interactive-gates.md` when applying the native plan-mode, `AskUserQuestion`, and `ExitPlanMode` contract.

## Mode Detection (use `Glob` / `Read`)

Detect:

- steering/ + specs/ present → already-initialized → recommend /sdlc-upgrade-project

- no steering, no source beyond scaffold → greenfield

- steering but no specs, no source → greenfield-enhancement

- source + closed issues, no specs → brownfield

Use git ls-files + gh issue list (closed, limit) + `Glob` for specs/*-*/requirements.md

## Greenfield / Enhancement

Use `AskUserQuestion` (recommended option first with ` (Recommended)` appended, max 3 total questions) for vision/personas/success, tech stack, deployment if needed.

Each interview or preference question, including the already-initialized delegate-or-exit question, includes a short paragraph stating the situation and the facts needed to choose among the shown options. Do not paste a full product vision or repository dump into `question`.

Build an exact initialize plan JSON for `node <plugin-root>/scripts/sdlc-steering.mjs apply --project . --plan .nmg-sdlc/plans/onboard-steering.plan.json`. Embed it in the plan file as a fenced `json` block; plan mode is read-only, so write it to `.nmg-sdlc/plans/onboard-steering.plan.json` only after approval, then run that `apply` command. The plan installs the four managed module templates, `steering/manifest.json`, registered project snippets, and deterministic validations. Do not create live `steering/product.md`, `steering/tech.md`, or `steering/structure.md`.

Initialize VERSION (0.1.0 or from manifest), create `CHANGELOG.md` containing `# Changelog` and `## [Unreleased]` when it is absent (never modify an existing `CHANGELOG.md`; `prepare-version` needs the `## [Unreleased]` heading to deliver), create specs/ empty.

Install managed assets: update CONTRIBUTING.md , CLAUDE.md , .github/... using the v4 snippets (see references/).

Offer a root `REVIEW.md` in the same plan: run `node <plugin-root>/scripts/sdlc-review-md.mjs detect --root .`. When it reports `absent`, hydrate the stack-agnostic `../../references/review-md-template.md` from this project's own files, as `../../references/review-md-hydration.md` describes. Plan mode is read-only, so nothing is written yet: list `REVIEW.md` among the files to write and show its full text in the plan. After approval, in this order: write that text to `.nmg-sdlc/plans/REVIEW.md`, run `node <plugin-root>/scripts/sdlc-review-md.mjs check --file .nmg-sdlc/plans/REVIEW.md`, and only when it passes run `node <plugin-root>/scripts/sdlc-review-md.mjs ensure --from .nmg-sdlc/plans/REVIEW.md --root .`, which writes `REVIEW.md` only while the file is still absent. A file `check` refuses is not written; report its reason code. It holds the review-only rules (what counts as Important, what not to report, the nit cap, what to always check) that `/code-review`, GitHub Code Review and the verify stage's review lenses follow. An existing `REVIEW.md` is the project's own and is never changed. The person can drop it from the plan.

Seed v1 milestone (ask with `AskUserQuestion` only if VERSION semver leaves a real choice; greenfield usually v1).

Optionally seed 1-3 starter via internal plan data? But per contract, use /sdlc-draft-issue for new; onboard may emit starter plan data or note next step.

For the plan: write the actions to the plan file described in ## Finish, then call `ExitPlanMode`.

## Brownfield

gh auth, bootstrap steering if needed, reconcile closed issues (non dup/wont) into per {N}-slug specs using template fill + PR evidence if linked + source.

Source backfill if no closed.

Write specs/{N}-{slug}/ + 4 files with singular **Issue** #N , initial history.

Approved greenfield, brownfield, and source-backfill plan execution runs `node <plugin-root>/scripts/nmg-sdlc-ignore.mjs ensure --root .` after writing the empty greenfield `specs/` tree or issue-owned spec packages, then runs `node <plugin-root>/scripts/spec-created-label.mjs backfill`. Both commands use no per-issue confirmation. Already-initialized onboarding that does not mutate specs skips both commands and still only recommends `/sdlc-upgrade-project`.

Approved greenfield, enhancement, brownfield, and source-backfill plan execution also runs `node <plugin-root>/scripts/sdlc-models.mjs ensure --root .`, which creates `steering/sdlc-models.json` with the plugin default execute stage models and efforts (`implement` `haiku`/`xhigh`, `verify` `opus`/`medium`) when it is absent. An existing valid file is left unchanged, and an invalid file is reported with its diagnostic and never rewritten. Already-initialized onboarding skips this command too.

Greenfield, enhancement, brownfield and source-backfill onboarding also configure scoped pre-merge verification. Once the steering initialize plan is known, run `node "<plugin-root>/scripts/verification-scope.mjs" detect --root .` (on a project that has no manifest yet, derive the same findings from the planned manifest). Derive the structure-based proposal (one surface per command, agent and hooks module for a Claude Code plugin; otherwise per feature, entry point and non-code asset group) with a stack-appropriate per-test coverage command, as `../../references/verification-scope.md` describes, and put the full proposal JSON in the plan. Approved plan execution writes it to `.nmg-sdlc/plans/verification-scope.json`, runs `node "<plugin-root>/scripts/verification-scope.mjs" detect --root .` again for the digest, then runs `node "<plugin-root>/scripts/verification-scope.mjs" apply --root . --approve verification-scope:<digest> --proposal .nmg-sdlc/plans/verification-scope.json`. A `null` item proposes nothing. Already-initialized onboarding leaves this to `/sdlc-upgrade-project`.

The same onboarding starts the project on the trusted-gate model of `../../references/trusted-gate.md`, so a green registered gate is enough to merge: the registered `project.structure` snippet gets a `## File-Size and Code-Shape Conventions` section derived from the project's structure, and every check a merge depends on (tests, lint, type checks, contract or spec checks, a version check) is a registered validation in the initialize plan rather than a CI-only step. Onboarding scaffolds no CI workflow besides the managed contribution gate. When the project already has merge-blocking CI workflows, run `node "<plugin-root>/scripts/trusted-gate.mjs" detect --root .` after the steering apply and propose its item in the same plan; already-initialized onboarding leaves this to `/sdlc-upgrade-project`.

## Already

List existing, ask once with `AskUserQuestion`: delegate to upgrade or exit. On delegate, the plan will note "Run /sdlc-upgrade-project"

Do not mutate specs here.

## Generate Snippets (v4 list)

CONTRIBUTING / CLAUDE.md / gates must emit:

- /sdlc-draft-issue [need]

- /sdlc-write-spec #N

- /sdlc-onboard-project

- /sdlc-upgrade-project

- /sdlc-execute [#N …]

- /sdlc-status
## Finish

Derive slug e.g. onboard-{project or date}

Write the complete plan to the plan-mode plan file (its path is in plan mode's system reminder). It contains mode, files to write, embedded payloads such as the steering initialize plan JSON, and next actions, and its first line is:

```text
# onboard-{slug}: Onboard {mode} complete
```

Then call `ExitPlanMode`; the person approves, edits, or rejects it in the approval dialog. Plan approval starts execution; approval may clear context, so execution takes every file body and payload from the approved plan.

After execution, end the reply with one line for Claude Code cloud sessions and Projects threads: `node <plugin-root>/scripts/sdlc-cloud-setup.mjs --project .` prints the cloud environment's setup script from steering (`cloud.setup`, else `worktree.setup`), to paste into the environment's setup script in Project settings.
Add one more line: `<plugin-root>/references/scheduled-tasks.md` holds scheduled-task templates (execute on `spec-created`, spec on a new issue, a stalled-delivery sweep, nightly full verification, a weekly retrospective).
