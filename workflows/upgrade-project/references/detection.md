# Detectors (v4)

1. Packaging: `.codex-plugin/plugin.json`, or a v3 root `package.json` `omp.extensions` manifest, without `.claude-plugin/plugin.json` → emit detector-only `id: packaging-v4-claude-code-herdr`: install nmg-sdlc as a Claude Code plugin, plus a Herdr note.

2. Legacy: .codex/steering or specs → relocate proposal.

3. Rename: old feature-/bug- or non N- prefix → {N}-slug using frontmatter num.

4. Split: plural Issues or leftover issue-scope multi → split per N, owned copy + Related pointers.

5. Epic flatten: epic and link artifacts → ordinary issue-owned packages; legacy relations become migration evidence, not runtime fields.

6. Issue dependencies: completely list all open and closed repository issues and each official blocked-by page. Derive candidate edges only from explicit legacy fields or clear sequencing clauses, ignoring markdown table rows and references qualified as a pull request or by another project or repository. Report each candidate whose endpoint is not a repository issue as a report-only `dependency_dangling_candidate` finding with its source line, so one stray reference cannot abort the report. Subtract existing edges, validate the combined graph, and report exact evidence. Unreadable pages, existing official edges with dangling targets, and open cycles fail closed.

7. Frontmatter and status normalization.

8. v2 exact-file and managed-block cleanup.
9. v3 → v4 runtime state: when legacy `.omp/sdlc/` exists, emit `id: runtime-state-v4`, `kind: runtime-state-v4` with `moves`, `duplicates`, `obsolete`, and `conflicts`. It is actionable when anything can move, deduplicate, or be deleted; conflicts alone report `actionable: false`. See the v4 section of `v3-detectors.md`.
10. Plugin runtime ignore: when `.gitignore` lacks a non-comment exact `.nmg-sdlc/` or `.nmg-sdlc` rule, or keeps the legacy managed `.omp/sdlc/` / `.omp/sdlc` rule after `.omp/sdlc/` is gone, emit actionable `id: nmg-sdlc-ignore`, `kind: nmg-sdlc-ignore` (`swapLegacy: true` when the legacy rule will be replaced). Apply runs after v2 cleanup and the runtime-state move.
11. v4 host language: when root `AGENTS.md` has the managed `agents/ … # OMP task agents (…)` structure comment, emit `id: agents-v4-host-language`, `kind: agents-host-language`.

12. v4 steering host language: when registered snippets or manifest validation `config.program` / `config.args` hold mapped v3 tokens, emit one `id: steering-v4-host-language`, `kind: steering-v4-host-language` with per-occurrence `{ file, line, before, after }` or `{ validationId, field, before, after }` evidence, `proseFindings` as report-only `{ file, line, text }` entries for snippet lines mentioning `Oh My Pi` or whole-word `OMP`, and any `unverifiable` snippets. `actionable` is true only when occurrences exist; prose findings never make the item actionable. No occurrences and no prose findings, no item.
13. v4 contributing host language: when a regular root `CONTRIBUTING.md` contains the exact v3 or v4 Herdr worker-pane sentence, emit `id: contributing-v4-host-language`, `kind: contributing-v4-host-language`. Apply rewrites every occurrence of either sentence to the subagent sentence "runs Claude Code stage subagents through implementation, verification, and delivery".
14. Project instructions move: when root `AGENTS.md` exists, emit `id: agents-to-claude-md`, `kind: agents-to-claude-md` with `mode: rename` (no `CLAUDE.md`) or `merge`.

15. Changelog create: when root `VERSION` is a regular file and root `CHANGELOG.md` is absent, emit actionable `id: changelog-create`, `kind: changelog-create` (`rel: CHANGELOG.md`). `prepare-version` needs that file with a `## [Unreleased]` heading, so this is the migration path for onboarded projects that predate the onboarding fix. Nothing is emitted when `CHANGELOG.md` exists.

16. Stage models: when `steering/sdlc-models.json` is absent, emit actionable `id: sdlc-models`, `kind: sdlc-models`, `action: create`. When it is a regular file that parses, validates, and lacks keys, emit the same id with `action: complete` and `missingKeys` (dotted, such as `repair` or `verify.effort`). A complete file emits nothing. A symlinked or non-regular file emits nothing, and an invalid file emits nothing and is never rewritten.

17. Stage model defaults: when `steering/sdlc-models.json` is a regular, valid file and an entry still holds an earlier plugin default (`implement` `haiku`/`xhigh` or `opus`/`medium`, `verify` `opus`/`high`), emit actionable `id: sdlc-models-defaults`, `kind: sdlc-models-defaults`, `action: refresh`, with `entries` naming those stages. An entry with any other value is never offered.

18. Test layers: when the project has any test file, emit actionable `id: test-layers:<sha256>`, `kind: test-layers` with `detectedTypes` (file counts per `bdd`, `e2e`, `unit`, `integration`, `property` and `doc` type), `recordedKept` (from `steering/test-layers.json`, or `null`), `pairs` (non-`bdd` files whose normalized stem matches a `.feature` file, excluding kept `e2e` files), `configError` (present only when `steering/test-layers.json` is invalid or a path matches the declared globs of two types) and `coverageConfig` (`present`, `missing` or `invalid` for `steering/test-coverage.json`). The digest covers every inventoried test file and both steering files, so any change after approval fails apply with `test_layers_plan_stale`. See references/test-layer-migration.md for the batch loop.

19. Verification scope: when `steering/manifest.json` lacks the top-level `selection`, its `docPaths` or the `surfaces` map, still uses a legacy command `selection`, has a `builtin.command` validation without a valid `steering/test-coverage.json`, or leaves tracked paths (or the still-untracked `steering/test-coverage.json` and the files its commands name) unaccounted, emit actionable `id: verification-scope:<sha256>`, `kind: verification-scope` with `findings` and `pluginProject`. The digest covers the manifest, the coverage config and those paths, so any change after approval fails apply with `verification_scope_plan_stale`. Apply runs at order 10.83, after `test-layers`, with the approved proposal passed as `--scope-proposal <file>`; the root references/verification-scope.md gives the proposal derivation.

All detectors are read-only until plan approval and helper apply. Dependency apply re-reads the graph digest before the first POST and preserves issue body text.
