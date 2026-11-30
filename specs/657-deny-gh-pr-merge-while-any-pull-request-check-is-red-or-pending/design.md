# Design: Deny gh pr merge while any pull request check is red or pending

**Issue**: #657
**Date**: 2026-11-29
**Status**: Approved
**Author**: Rich Nunley

## Overview

The hooks module's Bash `tool.call` handler gains a merge guard that runs before the command is forwarded. Pure classification lives in `src/host-events.mjs` (Node-free, shared with Node tests); `hooks/register.ts` runs the lookup through `$.process.run` and returns `{ deny }` when the verdict blocks.

## Architecture

1. `hooks/register.ts`, Bash `tool.call` handler (the one that materializes `<plugin-root>`): after materializing the command and before `next(...)`, call `mergeGuardInvocations(command)`. An empty list continues as today.
2. For each invocation, run `$.process.run(mergeChecksArgv(invocation), { timeoutMs: MERGE_CHECKS_TIMEOUT_MS })` (30 s) in the session cwd. A thrown run becomes `{ exitCode: -1, stdout: '', stderr: <error text> }`.
3. Pass the result to `mergeChecksVerdict(invocation, result)`. The first `{ deny }` verdict is returned from the handler, so the command never runs. When all verdicts allow, the handler continues unchanged.

The controller merges run `gh` from Node child processes (`scripts/sdlc-deliver.mjs`, `scripts/publish-approved-spec.mjs`), so their Bash commands (`node …/sdlc-deliver.mjs …`, `node …/publish-approved-spec.mjs merge …`) contain no `gh pr merge` invocation and are not looked up.

## API / Interface Changes

| Interface | Input | Output / Error | Behavior |
|-----------|-------|----------------|----------|
| `mergeGuardInvocations(command)` in `src/host-events.mjs` | Bash command string | `Array<{ target: string \| null, repo: string \| null }>` | One entry per `gh pr merge` in command position. Segments split on unquoted `;`, `&&`, `\|\|`, `\|`, newline; leading `NAME=value` words skipped; quoted text is never a split point or a command word. Target is the first positional after `merge`, skipping value-taking flags (`-t/--subject`, `-b/--body`, `-F/--body-file`, `-A/--author-email`, `--match-head-commit`, `-R/--repo`). Non-string input yields `[]` |
| `mergeChecksArgv(invocation)` | invocation | argv array | `['gh','pr','checks', ...(target ? [target] : []), ...(repo ? ['--repo', repo] : []), '--json','name,bucket']` |
| `mergeChecksVerdict(invocation, { exitCode, stdout, stderr })` | invocation and run result | `{ allow: true }` or `{ deny: string }` | stdout that parses as a JSON array is used whatever the exit code (gh exits 8 on pending, 1 on failure). Any row with bucket `fail`, `cancel` or `pending` → deny `NMG SDLC: gh pr merge denied for <target or "the current branch">: checks not green: <name> (<bucket>), …`. All `pass`/`skipping`, or an empty array → allow. No array and stderr matching `/no checks reported/i` → allow. Otherwise → deny `NMG SDLC: gh pr merge denied for <target>: could not read checks: <first non-empty stderr line, or "exit <code>">` |
| `src/host-events.d.mts` | — | — | Declarations for the three exports |

## Alternatives Considered

| Option | Decision | Reason |
|--------|----------|--------|
| Lookup with `$.process.run` in the hooks module | Selected | Same API `render` already uses; no Node import in the hooks module |
| Rewrite the command to prepend a Node check script | Rejected | Changes the command text the person approved and depends on shell semantics |
| Read the `statusCheckRollup` of `gh pr view` | Rejected | `gh pr checks --json bucket` already normalizes check runs and status contexts into pass/fail/pending/skipping/cancel |

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #657 | 2026-11-29 | Initial feature design |
