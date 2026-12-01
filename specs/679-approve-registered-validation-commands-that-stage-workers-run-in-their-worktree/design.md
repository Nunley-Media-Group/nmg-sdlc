# Design: Approve registered validation commands that stage workers run in their worktree

**Issue**: #679
**Date**: 2026-12-01
**Status**: Approved
**Author**: Claude Code

## Overview

`hooks/register.ts` gains one `tool.check` hook for `Bash`. For a running stage worker it reads the worktree's manifest, asks a pure matcher whether the command is a registered validation run in the right directory, and if so turns the engine's `ask` into `allow`. Every other case returns `next(e)`. The matching logic is pure and lives in `src/host-events.mjs`, which the hooks module already imports and which has no Node imports.

## Architecture

### Pure helpers in `src/host-events.mjs`

- `simpleCommandArgv(text)`: tokenizes one shell command with no operators. Words are separated by spaces or tabs. Single quotes are literal. Double quotes allow `\"`, `\\`, `\$` and `` \` `` escapes. An unquoted backslash escapes the next character. Returns `null` for an unclosed quote, a line break, an unquoted `; & | < > ( ) # * ? [ ] { } ~`, a `$` or backtick outside single quotes that is not backslash-escaped, an empty command, or a first word containing `=`. Otherwise returns the argv array.
- `splitCdPrefix(text)`: when the text is `cd <word> && <rest>` (one unquoted `&&`, the part before it tokenizing to exactly `['cd', dir]`), returns `{ dir, rest }`; when the text has no unquoted `&&`, returns `{ dir: null, rest: text }`. The `rest` is always tokenized by `simpleCommandArgv`, so a second operator makes the command unmatched.
- `registeredCommandValidations(manifest)`: returns `null` unless `manifest` is an object whose `validations` is an array. For each entry with `provider === 'builtin.command'` it requires a non-empty string `id`, a non-empty string `config.program` whose basename is not `sh`, `bash`, `zsh`, `cmd` or `powershell`, a `config.args` array of strings, and a `config.cwd` that is absent or a relative path with no `..` segment and no leading `/`; one malformed entry makes the result `null`. Returns `[{ id, program, args, cwd, selection }]` with `cwd` normalized to `''` for absent, empty or `.`.
- `registeredValidationMatch({ command, pluginRoot, worktree, validations })`: returns the matched validation `id` or `null`.
  1. `splitCdPrefix(materializePluginRootCommand(command, pluginRoot))`.
  2. Tokenize `rest`. If the argv starts with `node`, `<pluginRoot>/scripts/sdlc-heavy-pool.mjs`, `run`, `--label`, `<one token>`, `--`, drop those six tokens.
  3. For each validation: argv[0] equals `program`; the next tokens equal `args` exactly; remaining tokens are allowed only when `selection` is true and every one is non-empty, does not start with `-` or `/`, has no backslash and no `..` segment.
  4. Directory: with a `dir`, resolve it against `worktree` when relative, normalize `.` and `..` segments and repeated or trailing slashes lexically (after replacing `\` with `/` in both paths), and require it to equal the normalized `worktree` joined with the validation `cwd`. With no `dir`, require the validation `cwd` to be `''`.
  5. The first validation satisfying 3 and 4 wins.

### `hooks/register.ts`

- `WorkerSpec` gains `cwd: string`; `workers.set` stores `request.cwd`.
- `on('tool.check', { tool: 'Bash' }, async ($, e, next) => …)`:
  1. `const verdict = await next(e)`.
  2. Return `verdict` unless `verdict.decision === 'ask'`, `e.agentId` names a worker in `workers` that is not in `stopped`, and `e.input.command` is a string.
  3. Read `${worker.cwd}/steering/manifest.json` with `readJsonFile`; `registeredCommandValidations` → `null` returns `verdict`.
  4. `registeredValidationMatch(...)` with `$.plugin.root`; `null` returns `verdict`.
  5. Queue `recordToolCall(record, { tool: 'Bash', input: { command: 'auto-approved validation <id>' }, at })` on the worker's agent record through `queueAgent` / `updateAgent`, without awaiting it.
  6. Return `{ decision: 'allow', reason: 'nmg-sdlc: registered validation <id>' }`.
- Any thrown error inside steps 2–5 returns `verdict`.

## API / Interface Changes

- New exports in `src/host-events.mjs`: `simpleCommandArgv`, `splitCdPrefix`, `registeredCommandValidations`, `registeredValidationMatch` (declared in its `.d.mts` when one exists for the module).
- No command, CLI, manifest or file format changes.

## Data / Storage Changes

None. The agent record gains ordinary tool-call entries.

## Error and state paths

- Main-session call, unknown `agentId`, stopped worker: engine verdict.
- Manifest missing, unparsable or malformed: engine verdict (AC6).
- Engine verdict `allow` or `deny`: returned unchanged (AC7).
- A bare command for a validation with a subdirectory `cwd`: engine verdict (AC2).
- The agent-record write failing does not change the allow.

## Alternatives Considered

- Trusting only the worker's spawn directory for every command: rejected, because the hook cannot see a directory change and `repository.tests` is registered under `scripts`.
- Recognizing a smoke clone: rejected, because its path is chosen by the worker and the hooks module cannot verify it.

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #679 | 2026-12-01 | Initial feature design |
