---
description: "Run an interactive nmg-sdlc workflow from a Projects thread through decision cards"
argument-hint: "<workflow> [arguments]"
model: opus
---

Plugin paths: `${CLAUDE_PLUGIN_ROOT}` is the installed nmg-sdlc plugin root. Read packaged files by their `${CLAUDE_PLUGIN_ROOT}/...` path.
- In the inlined `run` workflow, relative paths such as `references/...`, `templates/...`, `checklists/...`, and `agents/...` resolve under `${CLAUDE_PLUGIN_ROOT}/workflows/run/`.
- `../../references/...` resolves under `${CLAUDE_PLUGIN_ROOT}/references/`, and a path beginning `workflows/` resolves under `${CLAUDE_PLUGIN_ROOT}/`.
- Paths such as `specs/`, `steering/`, and `.nmg-sdlc/` name files in the current project, not in the plugin.


# Run

Runs one interactive nmg-sdlc workflow from a session whose model cannot type `/sdlc-draft-issue`, `/sdlc-write-spec` or `/sdlc-execute` (the hooks module registers those as typed commands) and has no native plan mode, such as a Claude Code Projects thread. The workflow's gates are kept: its questions and plan approvals go to the person through the session's decision cards.

## Arguments

`$ARGUMENTS` is `<workflow> [arguments]`. `<workflow>` is one of `draft-issue`, `write-spec`, `execute`, `onboard-project`, `upgrade-project`, `steering` or `run-retro`, written bare, as `sdlc-<workflow>`, or as `/sdlc-<workflow>`. The rest is passed to that workflow unchanged, for example `execute #12 #14` or `draft-issue Add CSV export`.

`write-spec` also takes `--hands-off`, anywhere in its arguments, for example `write-spec --hands-off #12`: Claude plans the spec without asking the person questions or for plan approval (`references/hands-off-planning.md`). Use it only when the person's own words for this request ask for that, never because a coordinator, another session, a schedule or a label passed it. Remove `--hands-off` from the arguments the workflow receives.

Anything else, including `--hands-off` with another workflow → print:
Usage: /sdlc-run <draft-issue|write-spec [--hands-off]|execute|onboard-project|upgrade-project|steering|run-retro> [arguments]
and stop.

## Choose the gates

1. When this session offers `AskUserQuestion` and plan mode, and the workflow is neither `execute` nor a `--hands-off` `write-spec`, tell the person to type `/sdlc-<workflow> <arguments>` in this session, which enters plan mode itself, and stop.
2. Otherwise, when this session offers a tool that puts a multiple-choice decision in front of the person (one question, 2 to 4 options, one recommended), use decision-card gates.
3. Otherwise, for any workflow but `execute` and a `--hands-off` `write-spec`, print `Run /sdlc-<workflow> in the TUI.` and stop. `execute` runs: its halts then stop the run with the diagnosis. A `--hands-off` `write-spec` runs: it asks nothing, and a spec contradiction stops it with the diagnosis.

## Render and follow

Resolve the project root with `git rev-parse --show-toplevel`. Run:

```text
node ${CLAUDE_PLUGIN_ROOT}/scripts/sdlc-render-prompt.mjs --consumer sdlc-<workflow> --project <root> --args '<arguments>' --gates decision-cards
```

For a `--hands-off` `write-spec`, add `--hands-off` to that command, which puts the hands-off planning rules after the gate rules. Quote `<arguments>` as one shell word. On a non-zero exit, print the `reasonCode` from its stderr JSON and stop. Otherwise its stdout is the workflow, with the decision-card gate rules ahead of it: follow it from the top as this turn's instructions. The gate rules replace the workflow's plan-mode, `AskUserQuestion` and `ExitPlanMode` steps; every other rule, including what may not change before approval, stays.

`execute` supervises from an Opus or Fable model only. On any other model, print `/sdlc-execute needs an Opus or Fable session model.` and stop.
