# Review Instructions

Fresh-context review checklist for `nmg-sdlc`. Keep under 120 lines and 30 rules.

## What Important Means

Flag defects that break callers, corrupt versioning/dependencies/hook stamps, break Antigravity or Claude Code `PreToolUse` contracts, reintroduce Claude-only couplings, or allow a check to pass on stale or uninjected state. Style nits are Nit at most (cap 5 Nits).

## Always Check

- **Cross-harness portability**: Skills and scripts must not assume Claude-only globals (`CLAUDE_PLUGIN_ROOT`, `AskUserQuestion`, `ExitPlanMode`) without harness-neutral fallbacks, and must not add `agents/` directories. Only root `hooks.json` (Antigravity) and `hooks/hooks.json` (Claude Code) are permitted, both delegating to shared `scripts/pretool-guard.mjs`.
- **Strict root `plugin.json` allowlist**: Root `plugin.json` must contain only Antigravity's allowlisted top-level fields; Codex/Claude-specific fields belong in `.codex-plugin/plugin.json` and `.claude-plugin/plugin.json`.
- **REST-only GitHub calls**: Every `gh` call in `scripts/` must use REST `gh api` (never GraphQL or `gh issue create` / `gh repo view`) and derive `owner/repo` from `git remote get-url origin`.
- **Injected dependencies in scripts**: Any function in `scripts/*.mjs` reading the filesystem, clock, git remote, or `gh` CLI must accept injected dependencies (`run`, `env`, `platform`, `now`, `cwd`, streams) and have unit tests exercising error and rollback paths with no live network calls.
- **Version parity & safe path resolution**: Mirror updates in `bump-version.mjs` must reject path traversal outside the repo root and fail closed when `BREAKING` appears without explicit major approval or when mirrors are out of sync.
- **Hook & guard fail-safety**: `run-hooks.mjs` / `pretool-guard.mjs` must store stamps in `<git-dir>`, block `--no-verify` and agent-set `NMG_SDLC_BYPASS=1`, and emit strict Antigravity camelCase protojson vs Claude `hookSpecificOutput`.
- **Evidence**: Cite exact `file:line` for every finding.
