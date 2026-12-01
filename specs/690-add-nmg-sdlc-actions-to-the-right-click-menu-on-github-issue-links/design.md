# Design: Add nmg-sdlc actions to the right-click menu on GitHub issue links

**Issue**: #690
**Date**: 2026-12-01
**Status**: Approved
**Author**: Claude Code

## Overview

A `ui.render` hook for the `ContextMenu` component answers three `Button` rows when the menu was opened on an issue link of the session's repository. Each row fills the prompt box with its command. Two pure helpers hold the matching.

## Architecture

- `src/host-events.mjs` (no Node built-ins), declared in `src/host-events.d.mts`:
  - `parseGitHubRemote(url)` → `{ owner, repo }` or `null`. Accepts `https://github.com/<owner>/<repo>`, `git@github.com:<owner>/<repo>` and `ssh://git@github.com/<owner>/<repo>`, each with an optional trailing `.git` or `/`, after trimming whitespace. Anything else, including a non-string, is `null`.
  - `issueLinkNumber(href, repository)` → the positive safe-integer issue number, or `null`. Matches `https://github.com/<owner>/<repo>/issues/<digits>` at the start of `href`, followed by the end of the string or one of `/`, `?`, `#`; owner and repo compare case-insensitively with `repository`; a number with a leading zero or a `null` repository is `null`.
- `hooks/register.ts`:
  - Module state `repository: Promise<{ owner, repo } | null> | undefined`. `sessionRepository($)` creates it on first use: `$.process.run(['git', 'remote', 'get-url', 'origin'], { cwd: await $.session.cwd() })`, exit 0 → `parseGitHubRemote(stdout)`, otherwise or on a throw → `null`.
  - `on('ui.render', { component: 'ContextMenu' }, …)`: returns `next(e)` when `e.plugin` is not this plugin or `e.props.link?.href` is not a string (without resolving the repository); then `issueLinkNumber(href, await sessionRepository($))`; `null` → `next(e)`. Otherwise a `Box` holding three `Button`s with keys `execute`, `write-spec`, `status`, labels `Execute #N`, `Write spec #N`, `Status`, whose `onPress` calls `$.prompt.fill({ text })` with `/sdlc-execute #N`, `/sdlc-write-spec #N`, `/sdlc-status`.

## API / Interface Changes

- New exports `parseGitHubRemote` and `issueLinkNumber` in `src/host-events.mjs`.
- No command, CLI, or file format changes.

## Error and state paths

- Not a git repository, no `origin`, or a non-GitHub remote: cached `null`; every later menu passes with `next(e)` and `git` is not run again.
- Menu opened on a selection, code, or a row with no link: `next(e)`, and `git` is not run.
- Terminal surface: the host never raises `ContextMenu`, so the hook and `git remote` never run.

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #690 | 2026-12-01 | Initial feature design |
