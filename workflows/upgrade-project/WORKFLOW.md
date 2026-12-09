---
name: upgrade-project
description: "Upgrade an existing project to the latest contract: detect and propose packaging, layout, specification, official dependency-graph, and cleanup repairs. Use when `/sdlc-upgrade-project`. Actual changes run only after plan approval."
---

# Upgrade Project

Interactive detect + propose only, in native plan mode. Mutators in scripts/sdlc-upgrade.mjs (called by approved plan execution). Tool names follow `../../references/claude-code-tooling.md`.


## Detectors (read only: `Read`, `Grep`, `Glob`, `gh` through `Bash`)

1. Packaging: if `.codex-plugin/plugin.json` exists, or root `package.json` still declares the v3 `omp.extensions` manifest, and `.claude-plugin/plugin.json` is absent → propose installing nmg-sdlc as a Claude Code plugin (`claude plugin marketplace add` + `claude plugin install`, or `claude --plugin-dir <checkout>`) plus Herdr.

2. Legacy layout: .codex/steering/ or .codex/specs/ → propose relocate to root steering/ specs/ (git mv).

3. Directory rename: specs/feature-*/ bug-*/ or {N}-old → specs/{primaryN}-slug/ (from **Issue** or **Issues** first num). Collision → `AskUserQuestion`.

4. Cumulative split: plural **Issues** or issue-scope.json multi → per-N dirs, copy owned, add Related Spec pointers, remove manifest.

5. Epic flatten: specs/epic-*/ + epic-link → per child `{childN}-slug` with `**Issue**: #childN` and a historical note in the owner; delete epic dirs/links. Treat any legacy relation text only as migration evidence for the issue-dependencies category.

6. Leftover spikes: convert unmarked spike ADRs under docs/decisions/ into Draft specs/{N}-{slug}/ four-file packages and stamp `**SDLC-Migrated**` on the ADR. Delete leftover spike-researcher/template files. Remove Spike from the issue form. Unparseable ADRs stay unverifiable.

7. Issue dependencies: list every open and closed repository issue and every official blocked-by edge with complete pagination. Propose only missing official edges supported by closed legacy fields or clear sequencing clauses. Ignore markdown table rows and references qualified as a pull request or by another project or repository. Ambiguous prose is a finding only. A legacy candidate whose endpoint is not a repository issue is a report-only `dependency_dangling_candidate` finding, never an edge. Existing official edges with dangling targets, and open cycles, still fail closed before proposal.

8. Managed steering runtime: if legacy `steering/product.md`, `steering/tech.md`, or `steering/structure.md` exists, propose the exact `steering-runtime:<sourceDigest>` category returned by `scripts/sdlc-upgrade.mjs detect`. Approval calls the shared steering writer in migrate mode. It preserves the prose verbatim as registered snippets, validates the complete staged runtime, then removes the three legacy authorities. Existing manifests use update mode; unknown files, snippets, extensions, and `steering/retrospective.md` are preserved.

9. v2 cleanup: sdlc-config.json, legacy runner indicator/state files, and managed .gitignore blocks → propose exact deletion.

10. v3 → v4 runtime state: if legacy `.omp/sdlc/` exists, propose the `runtime-state-v4` category. Approval moves every legacy runtime file (handoffs, verification, `run.json`, `safe-recoveries.json`, prompt-provenance, smoke-deliveries, and any other file) to the same relative path under `.nmg-sdlc/`, drops byte-identical legacy duplicates, and deletes the OMP-only `omp-controller.yml` paste config. It never overwrites an existing `.nmg-sdlc/` file: conflicts stay in `.omp/sdlc/` with `runtime_state_conflict`, symlinks and unsafe targets with `runtime_state_unsafe_path`. Show every conflict in the category question.

11. Plugin runtime ignore: if `.gitignore` lacks an exact `.nmg-sdlc/` or `.nmg-sdlc` rule, or still carries the legacy managed `.omp/sdlc/` rule after the legacy directory is gone, propose `nmg-sdlc-ignore` after v2 cleanup and the runtime-state move. Apply swaps the legacy rule in place for `.nmg-sdlc/` (or appends `.nmg-sdlc/`); the legacy rule stays, with `runtime_state_legacy_present`, while legacy runtime files remain.

12. v4 host language: if root `AGENTS.md` carries the managed structure comment `agents/ … # OMP task agents (…)`, propose `agents-v4-host-language`, which rewrites only that comment to `# Claude Code plugin subagents (…)`. Project-authored prose is never rewritten.

12a. v4 steering host language: if registered steering snippets or manifest validation `config.program` / `config.args` carry v3 host tokens, propose `steering-v4-host-language`. It maps `herdr integration install omp`, `omp-sdlc-ignore.mjs`, `exercise-omp.mjs`, `omp --print`, `--kind omp`, `--kind pi`, and `.omp/sdlc/` to their Claude Code forms, and validation program `omp` to `claude` with `--print` to `-p`. Snippet lines that mention `Oh My Pi` or whole-word `OMP` are listed as report-only prose findings (`proseFindings`) and are never rewritten; prose findings alone never make the category actionable. It applies after `nmg-sdlc-ignore` through the shared steering writer; an unsafe snippet is skipped with `steering_host_language_unsafe_path`.

12b. v4 contributing host language: if a regular root `CONTRIBUTING.md` contains the exact v3 sentence `drives Herdr omp worker panes through implementation, verification, and delivery` or the v4 sentence `drives Herdr Claude worker panes through implementation, verification, and delivery`, propose `contributing-v4-host-language`, which replaces every occurrence of either with `runs Claude Code stage subagents through implementation, verification, and delivery` and leaves every other byte unchanged. It applies in the same order as `steering-v4-host-language`; a symlinked or unreadable file is skipped with `contributing_unsafe_path`.

12c. Project instructions move: if root `AGENTS.md` exists, propose `agents-to-claude-md`. Without `CLAUDE.md` it renames the file (`git mv` when tracked); with a regular `CLAUDE.md` it appends the `AGENTS.md` content after one blank line, keeps one spec-context managed section (the `CLAUDE.md` copy), and deletes `AGENTS.md`. It applies after `agents-spike-language` and `agents-host-language`; a symlinked or unreadable file on either side is `skipped:collision` with no change.

13. This repository's specs/ are handled identically. Also read CHANGELOG/VERSION/CONTRIBUTING/CLAUDE.md/gates/issue-form and propose current-contract reconciliation.

14. Publication File(s): inspect issue-owned `specs/{N}-{slug}/tasks.md` declarations with the shared `publicationFileEntries` grammar. Propose the exact `publication-files:<digest>` rewrites only when rejected lines contain exclusively valid backtick-quoted repository-relative paths plus surrounding prose. Report mixed unsafe quoted spans and unquoted prose-only lines without extracting them. Approved apply must reject a changed source tree with `publication_files_plan_stale` before mutation.

15. Test layers: when the project has any test file, `detect` returns one `test-layers:<sha256>` category. It lists `detectedTypes` (counts of `bdd`, `e2e`, `unit`, `integration`, `property` and `doc` files; `e2e` files are the ones a declared `paths` glob types), `recordedKept` (from `steering/test-layers.json`, or `null`), the non-`bdd` files that pair with a `.feature` file (a kept `e2e` file never pairs), `coverageConfig` (`present`, `missing` or `invalid` for `steering/test-coverage.json`), and `configError` when `steering/test-layers.json` is invalid or a path matches the declared globs of two types. An invalid file or conflict is reported without failing detection: the inventory then uses the built-in classification, and apply refuses with `failed:<diagnostic>` and writes nothing. The digest covers every test file and both steering files, so a change after approval fails apply with `test_layers_plan_stale` before mutation. Without a recorded or supplied kept set the category is only a proposal: apply reports `skipped:kept_types_unrecorded` and changes nothing. Migration runs only in approved plan execution, batch by batch under a coverage gate; read references/test-layer-migration.md when the plan includes it.

16. Verification scope: run `node "<plugin-root>/scripts/verification-scope.mjs" detect --root .` (`scripts/sdlc-upgrade.mjs detect` returns the same `verification-scope:<sha256>` category). It reports a missing `selection` or `docPaths`, a legacy command `selection`, a missing or invalid `steering/test-coverage.json` in a project with a `builtin.command` validation, a missing `surfaces` map, and tracked files no glob accounts for (plus `steering/test-coverage.json` and the coverage wrapper it names while they are still untracked; other untracked files are not listed). Derive the structure-based proposal (plugin versus non-plugin) as `../../references/verification-scope.md` describes; a `null` item proposes nothing.

17. Trusted gate: run `node "<plugin-root>/scripts/trusted-gate.mjs" detect --root .` (`scripts/sdlc-upgrade.mjs detect` returns the same `trusted-gate:<sha256>` category). It reports a structure snippet without a `## File-Size and Code-Shape Conventions` section (`structure_conventions_missing`) and each merge-blocking CI step that runs a check no registered validation runs (`ci_only_checks`, listed in `ciOnlySteps`). Derive the proposal (conventions section, validations to register, steps to remove, workflows to delete) as `../../references/trusted-gate.md` describes. It is read only: a project's own CI workflow changes only through this approved category.

18. Review instructions (`review-md`): run `node "<plugin-root>/scripts/sdlc-review-md.mjs" detect --root .` and propose by the status it reports, hydrating each proposed file from `../../references/review-md-template.md` as `../../references/review-md-hydration.md` describes. `absent`: propose a hydrated `REVIEW.md`, written with `ensure --from`. `stock` (an unedited earlier plugin template): propose replacing it with a hydrated file, written with `ensure --from <file> --replace-stock`. `customized` (the project's own file): do not write a proposal yourself. `patch` builds the only edit it makes: it removes each text named in `supersededLines` (an exact text an earlier plugin template shipped, matched with whitespace and line breaks collapsed, so a wrapped sentence still matches), inserts each rule named in `missingRules` (the stable `<!-- nmg-sdlc:rule ... -->` markers) verbatim from the template right after the `## Always check` heading, or under a new one at the end, and keeps every other byte. Run `patch --dry-run --out .nmg-sdlc/plans/REVIEW.md --root .` and show the `diff` it prints in the plan; an empty diff means there is nothing to propose. After approval, `patch --from .nmg-sdlc/plans/REVIEW.md --root .` writes that exact file, and refuses with `review_md_patch_stale` when `REVIEW.md` changed since the dry run: run the dry run again and propose the new diff. When `detect` reports `overLimit`, the project's file is already over a size or link limit and cannot take the rules, since the patch keeps all of it: propose no patch and report the limit it names (`patch` refuses it with `review_md_original_over_limit`). Every hydrated file (`absent`, `stock`) must pass `check --file` first. A customized file is never overwritten, and none of its text but the superseded text is removed.

When authorization is bounded to one issue-owned package, do not use repository-wide `detect` or `apply`. Run `detect-publication --root <real-project-root> --spec specs/N-slug`, then `apply-publication` with that same single spec and exact approved id. Resolve with the pre-#388 legacy command set first: if `detect` or `apply` resolves, publication-command positional tokens remain ignored; strict publication parsing applies only when no legacy command resolves. Apply uses one exclusive fsynced root lock and one fsynced root stage. Authorized nmg-sdlc invocations honor the lock. Under that cooperative model every inventory directory is identity-bound around its captured deterministic listing, and selected planning uses the descriptor-carried tasks Buffer. The uninterrupted final boundary completes descriptor-bound authority and exact approval equality, then proves target, stage, and lock through descriptor identity/exact-byte checks before immediate atomic rename. Every observed pre-boundary change fails closed. Node has no portable identity-conditional rename or unlink; non-target inventory mutation after authority completion, and non-cooperative same-credential mutation after a target, stage, or lock proof inside the immediately following pathname syscall gap, are undefined external interference outside this contract. Failed lock cleanup after commit reports `applied: true` and retains validated evidence. No dependencies, backfill, GitHub, or other phase runs.

Read references/detection.md and references/v3-detectors.md (including its v4 section) for details.

## Interview (`AskUserQuestion`, at most 3 calls)

Use `AskUserQuestion` for choices on each category group or conflict: 2-4 options per question, the recommended option first with its label ending in ` (Recommended)`, at most 4 questions per call. Never add Other, Cancel, or Skip options; the typed Other answer is automatic.

Each category-group or collision question includes a short paragraph stating the situation and the facts needed to choose among the shown options.

e.g. for layout: "The detector found a legacy .codex/ layout that should move to root steering/ and specs/. Relocate legacy .codex/*?" (recommended yes)

For splits/renames: approve group or preserve per item.

For epic: explicit per group "The detector found an epic group whose child specs can become ordinary issue-owned packages. Flatten this epic group?"

Runner cleanup: approve batch or narrow.
v3 → v4 runtime state and the ignore-rule swap are one category-group question showing the exact moves, duplicates, obsolete deletions, and preserved conflicts with their reason codes.
Official dependency reconciliation is one category-group question showing the exact proposed edges and evidence. Approval authorizes those writes; do not ask per edge.
Stage model defaults (`sdlc-models-defaults`) is one category-group question showing each offered entry's current value and the new default; recommend approving it. Declining leaves `steering/sdlc-models.json` unchanged.
Kept test types (`test-layers`) is one multi-select question, asked before any change, so tests are consolidated only toward a set the person chose. Its options are `bdd (Recommended)` first, then the detected non-`bdd` types in vocabulary order (`e2e`, `unit`, `integration`, `property`, `doc`), at most three; list only detected types. `e2e` is offered first among the non-`bdd` options because it is the second type in the vocabulary. When a fourth non-`bdd` type is detected, the question paragraph names it and says to type it in Other. The paragraph also states the recorded set, if any, and that types left unchosen become migration candidates, deleted only while kept-type tests still cover every line, branch and asserted outcome. Skip the question when `bdd` is the only detected type and use `bdd`. The answer always includes `bdd`; rerunning the item with a different answer rewrites the file.
Trusted gate (`trusted-gate`) is one category-group question showing the conventions section, each validation to register, and each CI step to remove or workflow to delete with its commands; recommend approving it. Declining leaves the structure snippet, the manifest and every workflow unchanged.
Review instructions (`review-md`) is one category-group question showing the hydrated `REVIEW.md` that would be written (absent or stock) or the additive diff (customized); recommend approving it. Declining writes nothing.
Steering-runtime migration or update is one category-group question showing the exact source digest, writes, registrations, preserved paths, and legacy deletions. Approval authorizes only that plan.

No silent apply.

## Plan

Write the plan to the plan-mode plan file (its path is in plan mode's system reminder), headed `# upgrade-{slug or date}: Upgrade plan for current layout/packaging`, with:

- findings per category

- exact actions / file writes / deletes proposed

- exact helper argv using the detector-returned controller path, for example `["node","<plugin-root>/scripts/sdlc-upgrade.mjs","apply","--root",".","--approve","issue-dependencies:<approved-graph-digest>,..."]`
- for the test-layers category, the interview's kept set, for example `["node","<plugin-root>/scripts/sdlc-upgrade.mjs","apply","--root",".","--approve","test-layers:<digest>","--kept","bdd,unit"]`, followed by the migration commands of references/test-layer-migration.md (`test-layers-candidates`, then `test-layers-batch begin|gate --root . --batch batch-NNN` per batch, then `test-layers-report`)
- for the verification-scope category, the full proposal JSON, its write to `.nmg-sdlc/plans/verification-scope.json`, and the exact argv `["node","<plugin-root>/scripts/verification-scope.mjs","apply","--root",".","--approve","verification-scope:<digest>","--proposal",".nmg-sdlc/plans/verification-scope.json"]` (or `--scope-proposal .nmg-sdlc/plans/verification-scope.json` on the full `sdlc-upgrade.mjs apply` argv); it runs only after plan approval
- for the trusted-gate category, the full proposal JSON, any script the plan writes for an inline CI check, its write to `.nmg-sdlc/plans/trusted-gate.json`, and the exact argv `["node","<plugin-root>/scripts/trusted-gate.mjs","apply","--root",".","--approve","trusted-gate:<digest>","--proposal",".nmg-sdlc/plans/trusted-gate.json"]` (a full `sdlc-upgrade.mjs apply` that approves the id reads the same file); it runs only after plan approval
- for the review-md category, the exact argv of the status it proposes, each run only after plan approval: `["node","<plugin-root>/scripts/sdlc-review-md.mjs","ensure","--from",".nmg-sdlc/plans/REVIEW.md","--root","."]` for `absent` (it creates `REVIEW.md` only while the file is still absent), the same with `"--replace-stock"` appended for `stock`, and `["node","<plugin-root>/scripts/sdlc-review-md.mjs","patch","--from",".nmg-sdlc/plans/REVIEW.md","--root","."]` for `customized`, where `.nmg-sdlc/plans/REVIEW.md` is the file `patch --dry-run --out` built
- for package-bounded publication only, exact argv of the form `["node","<plugin-root>/scripts/sdlc-upgrade.mjs","apply-publication","--root",".","--spec","specs/42-slug","--approve","publication-files:<approved-selection-digest>"]`

## After Propose

Call `ExitPlanMode`. The person approves, edits, or rejects the plan in Claude Code's approval dialog; never ask for approval in prose or with `AskUserQuestion`.

Approved plan execution runs the helper script with the chosen scope (the skill does not call it directly; the plan does).

After execution, end the reply with one line for Claude Code cloud sessions and Projects threads: `node <plugin-root>/scripts/sdlc-cloud-setup.mjs --project .` prints the cloud environment's setup script from steering (`cloud.setup`, else `worktree.setup`), to paste into the environment's setup script in Project settings.
Full `apply` always backfills `spec-created` for unique complete issue-owned spec packages; this is not a declineable category and has no per-issue prompt. Selected `apply-publication` never backfills labels or runs any other upgrade phase.

## Generated

Assets use the exact v4 invocations list.
