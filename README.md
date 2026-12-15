# nmg-sdlc

Harness-agnostic freeflow software delivery for **Claude Code** (CLI, Desktop, and Projects 2.0), **Google Antigravity**, and **OpenAI Codex**:

**GitHub Issue (GWT Acceptance Criteria + `blocked-by`) → Harness-Owned Freeflow Delivery (`sdlc-deliver`) → Tier 1 + Diff Hygiene → Fresh-Context Review (HEAD Stamp) → Tier 2 Live Proof → Label-Driven Version Bump → Pre-Push/PR → Auto-Merge**

## Prerequisites

- **Node.js 20+** (`node --version`)
- **Git** with an `origin` GitHub remote
- **Authenticated GitHub CLI (`gh`)** with repo write permissions (scripts use REST `gh api` only so Projects 2.0 cloud sessions work cleanly)

## Installation

### Claude Code
```bash
claude plugin marketplace add Nunley-Media-Group/nmg-plugins
claude plugin install nmg-sdlc@nmg-plugins
```

### Google Antigravity
```bash
agy plugin install https://github.com/Nunley-Media-Group/nmg-sdlc
```
Or clone [Nunley-Media-Group/nmg-plugins](https://github.com/Nunley-Media-Group/nmg-plugins) and install `./plugins/nmg-sdlc` (or inherit its `plugins.json`).

### OpenAI Codex
```bash
codex plugin marketplace add Nunley-Media-Group/nmg-plugins --ref main
codex plugin add nmg-sdlc@nmg-plugins
```

*(Optional Codex subagent cost control)* — add lightweight TOML profiles under `~/.codex/agents/` (`explorer.toml`, `worker.toml`, `reviewer.toml`) pointing to your preferred fast vs reasoning models; `sdlc-deliver` uses them when present.

## Skills

| Skill | Purpose |
| --- | --- |
| `sdlc-deliver` | Freeflow delivery for *"all issues for feature X"*, `#N #M`, `#N`, or current branch — enforces multi-layer BDD/unit tests, stale-test cleanup sweeps, built-in diff hygiene & repo lifecycle hooks, fresh-context review before Tier 2 with `HEAD`-bound stamping, live Tier 2 proof with inspected visual/log evidence, label-driven `bump-version.mjs`, and auto-merge (failing closed if Tier 2 or required hooks cannot run on the host). |
| `sdlc-draft-issue` | Repo-grounded interview → `enhancement` or `bug` GitHub issues with Given/When/Then ACs and official REST `blocked-by` edges. |
| `sdlc-onboard` | Scaffolds minimal `AGENTS.md`, `REVIEW.md`, `.agents/sdlc-hooks.json`, and `.githooks/pre-push` (`core.hooksPath`) on new repos, or upgrades legacy v3–v5 repositories to v6 by distilling useful steering and cleaning up obsolete artifacts. |
| `sdlc-retro` | Prune-first hygiene: trims stale/redundant rules from `AGENTS.md` and `REVIEW.md`, graduates mechanical rules to `.agents/sdlc-hooks.json`, and extracts 1–3 high-signal rules from recent merged PRs. |

## Repository Conventions

Target repos use plain Markdown and deterministic JSON hooks:
- **`AGENTS.md`** (≤ 150 lines): Thin routing manifest, verification tiers, hook-usage context, `/learn` routing rule, and optional `## Versioning` mirror table. (Claude Code v2.1.277+, Antigravity, and Codex all read `AGENTS.md` natively when no `CLAUDE.md` exists.)
- **`REVIEW.md`** (≤ 120 lines / ≤ 30 rules): Defect-class checklist loaded on demand during fresh-context code review before Tier 2.
- **`.agents/sdlc-hooks.json` + `.githooks/pre-push`**: Deterministic lifecycle hooks (`before`/`after` stages, `verify:tier1`, `after:version`, `before:pr`, `pre-push`) run via `scripts/run-hooks.mjs` with built-in diff hygiene (skipped tests, blind suppressions, file bloat, hardcoded secrets) and local `git config core.hooksPath .githooks` enforcement.
- **Plugin `PreToolUse` guards**: `hooks.json` (Antigravity) and `hooks/hooks.json` (Claude Code) delegate to `scripts/pretool-guard.mjs` to block `--no-verify` / `NMG_SDLC_BYPASS=1` and require fresh hook stamps, a `HEAD`-bound review stamp, and a bumped `VERSION` on ready PR create/merge.
- **`VERSION` + `CHANGELOG.md`** (optional): Driven automatically by `scripts/bump-version.mjs` (`bug` → patch, `enhancement`/unmatched → minor, explicit-only major), syncing JSON, TOML/INI, YAML/YML, and plain-text mirrors declared in `AGENTS.md` and chaining `before:version` / `after:version` hooks.
