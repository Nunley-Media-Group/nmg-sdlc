# nmg-sdlc

Harness-agnostic SDLC plugin (`plugin.json`, `.claude-plugin/plugin.json`, `.codex-plugin/plugin.json`, `hooks.json`, `hooks/hooks.json`, `skills/`, `rules/AGENTS.md`, `scripts/`).

## Layout

- `skills/` — 4 portable Agent Skills (`sdlc-deliver`, `sdlc-draft-issue`, `sdlc-onboard`, `sdlc-retro`)
- `rules/AGENTS.md` — Compact always-on SDLC + `/learn` routing invariants (< 24KB)
- `hooks.json` & `hooks/hooks.json` — Antigravity (`run_command`) and Claude Code (`Bash`) `PreToolUse` guards routing to `scripts/pretool-guard.mjs`
- `scripts/` — Zero-dependency Node 20+ ESM helpers (`bump-version.mjs`, `cleanup-worktree.mjs`, `design-token-parity.mjs`, `find-overlapping-issues.mjs`, `gh-issue-deps.mjs`, `pretool-guard.mjs`, `ready-set.mjs`, `run-hooks.mjs`, `stitch-baseline.mjs`, `stitch-design-ref.mjs`, `stitch-extract-contract.mjs`, `validate-plugin.mjs`, `visual-parity-check.mjs`, `lib/changelog-guard.mjs`, `lib/design-parity-checks.mjs`, `lib/diff-fingerprint.mjs`, `lib/diff-hygiene.mjs`, `lib/font-parity.mjs`, `lib/github-rest.mjs`, `lib/hooks-core.mjs`, `lib/png-codec.mjs`, `lib/png-composite.mjs`, `lib/png-diff.mjs`, `lib/stitch-baseline-store.mjs`, `lib/stitch-baseline.mjs`, `lib/stitch-compliance.mjs`, `lib/stitch-contract.mjs`, `lib/stitch-extract-dom.mjs`, `lib/stitch-fetch.mjs`, `lib/stitch-parser.mjs`, `lib/token-hex-scanner.mjs`, `lib/visual-parity-gate.mjs`, `lib/worktree-cleanup.mjs`) + `scripts/__tests__/`

## Verification

- Manifest & skill check: `node scripts/validate-plugin.mjs`
- Unit tests: `node --test scripts/__tests__/*.test.mjs`
- Diff hygiene & hooks: `node scripts/run-hooks.mjs --project . --hook verify:tier1`
- Keep all scripts zero-dependency ESM (`node >=20`), injecting `cwd`, `run`, `env`, `platform`, `now`, `stdout`, and `stderr` so tests never touch real Git/GitHub state.
- Keep `gh` calls strictly REST (`gh api`); never call GraphQL or `gh issue create` / `gh repo view` porcelain so Claude Projects 2.0 cloud sessions work identically to local CLI.
- Keep root `plugin.json` strictly limited to Antigravity's allowlisted keys (`name`, `displayName`, `version`, `description`, `author`, `homepage`, `repository`, `logo`, `suggestedPrompts`, `disabled`).

## Instruction Hygiene (`/learn` Routing)

- Defect classes & review blind spots → `REVIEW.md` (≤ 120 lines / ≤ 30 rules).
- Non-obvious repo invariants → `AGENTS.md` (≤ 150 lines).
- Personal machine habits → user global rules. Reject generic model patches and file-discoverable facts; prefer automated checks over prose.

## Versioning

| File | Field |
| --- | --- |
| `package.json` | `version` |
| `plugin.json` | `version` |
| `.claude-plugin/plugin.json` | `version` |
| `.codex-plugin/plugin.json` | `version` |
