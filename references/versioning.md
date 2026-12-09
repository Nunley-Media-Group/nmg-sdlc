# Versioning

**Consumed by**: implement (the changelog fragment) and `scripts/sdlc-release.mjs` (the release).

`VERSION` is the required single version source. Issue branches never change it (#822): `node <plugin-root>/scripts/sdlc-release.mjs` synchronizes it with `CHANGELOG.md` and every stack-specific mirror declared in the manifest-registered technical steering snippet's `## Versioning` table when it cuts a release.

Each table row declares a repository-relative file and field locator:

| File type | Field locator |
|-----------|---------------|
| JSON | Dot-separated property path, such as `version` or `tool.release.version` |
| TOML | Dot-separated table and key, such as `project.version` |
| Other text | A field name that occurs with the current version on exactly one line |

`package.json` is not universal. A Node project declares `package.json` and `version`; a Python project can instead declare `pyproject.toml` and a runtime version field. The release never invents a compatibility manifest. A missing, unsafe or ambiguous declared mirror fails the release before it writes anything.

There is no `--major` CLI flag and no interactive version gate.

## Changelog fragments

Each delivery writes one fragment, `changes/<N>.md` (the directory is `changelog.fragments.dir` in the steering manifest, default `changes`), instead of editing `CHANGELOG.md`. Each bullet written for issue #N must end with the exact citation `(#N)`; a single trailing period is allowed. An optional first line `<!-- kind: major|minor|patch -->` sets the fragment's bump.

## Bump matrix

A fragment without a kind line takes it from the issue's labels:

| Label | Bump |
|-------|------|
| `breaking` | major |
| `bug` | patch |
| anything else | minor |

The release bumps by the highest kind among its fragments. Write migration notes in a major fragment.

## The release

`sdlc-release.mjs [--dry-run] [--push] [--date YYYY-MM-DD]` assembles every fragment into a new `## [X.Y.Z] - YYYY-MM-DD` section after `## [Unreleased]`, grouped as `Changed (BREAKING)`, `Added` and `Fixed`, and keeps any bullet still written under `[Unreleased]` in that section. It updates `VERSION` and the mirrors, removes the fragments, and commits `chore: release vX.Y.Z` with a `vX.Y.Z` tag. Only that commit changes `VERSION`, its mirrors or `CHANGELOG.md`; the contribution gate refuses either in any other pull request. A local tag that cannot be pushed is not a failed release: in this repository the `Tag Release` workflow (`.github/workflows/tag-release.yml`) tags `vX.Y.Z` on the commit that last changed `VERSION` whenever `main` moves, so ship the release commit through a pull request and the tag follows.
