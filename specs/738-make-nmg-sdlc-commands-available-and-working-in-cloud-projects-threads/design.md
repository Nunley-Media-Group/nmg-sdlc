# Design: Make nmg-sdlc commands available and working in cloud Projects threads

**Issue**: #738
**Date**: 2026-12-08
**Status**: Approved
**Author**: Claude Code

## Overview

`workflows/run/WORKFLOW.md` is rendered into `commands/sdlc-run.md` by `renderAutomatedCommandMarkdown` (registered in `AUTOMATED_COMMANDS`, `COMMAND_CONSUMERS`, the prompt catalog, `SDLC_MODELS.commands` as `opus`, the argument hints, the manifest's `run` surface and the current-spec command map). Command files are in the model's skill list in cloud threads, so a thread runs `/sdlc-run <workflow> [arguments]`.

The workflow picks the gates from the tools the session offers: plan mode and `AskUserQuestion` send the person to the typed command; a decision tool renders with `--gates decision-cards` (#739); neither refuses with the TUI line, except execute. It then runs `sdlc-render-prompt.mjs --consumer sdlc-<workflow>` and follows the output.

`stripHeredocBodies` in `src/host-events.mjs` removes here-document bodies before `mergeGuardInvocations` tokenizes a command.
