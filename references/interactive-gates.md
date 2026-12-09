# Interactive Surface

**Consumed by**: `draft-issue`, `write-spec`, `onboard-project`, `upgrade-project`, `steering`, `run-retro`.

## Primary invocations

- `/sdlc-draft-issue [need]`
- `/sdlc-write-spec #N`
- `/sdlc-onboard-project`
- `/sdlc-upgrade-project`
- `/sdlc-steering [request]`
- `/sdlc-run-retro`
- `/sdlc-execute [#N …]`
- `/sdlc-status`

## Plan-mode entry

The nmg-sdlc hooks module (`hooks/register.ts`, loaded through `hooks/hooks.json`) registers the interactive `/sdlc-*` commands. Running one renders its workflow with `node <plugin-root>/scripts/sdlc-render-prompt.mjs`, runs builtin `/plan` (which enables native plan mode, or does nothing when plan mode is already on), then submits the workflow as the person's prompt, so the workflow is the first plan-mode turn. When `/plan` rejects, because the session has no `/plan` command, the hooks module enters plan mode by calling the `EnterPlanMode` tool instead; a rejected or denied call keeps the command from submitting its workflow. Interactive commands run in the TUI, in Claude Desktop, in remote-attached sessions, and in SDK-hosted sessions that offer `AskUserQuestion`: the surface roster read when the command runs decides first, then whether the tool list includes `AskUserQuestion`, not `isInteractive`. Only a session with neither an attached surface nor `AskUserQuestion` (`claude -p`, or an SDK session with no client) refuses: the command prints `Run /sdlc-<command> in the TUI.` and exits 2. `/sdlc-execute` is also a hooks-module command, but it submits its workflow without running `/plan` and also runs headless under `claude -p`. Automated `/sdlc-status`, `/sdlc-verify-code`, and `/sdlc-open-pr` are plugin `commands/*.md` command files, not hooks-module handlers. Do not add `commands/sdlc-write-spec.md`. Workflow files never tell the user to type `/plan` or `/skill:`.

For write-spec, the hooks module records each authoritative merged publication from the JSON result of the `node "<plugin-root>/scripts/publish-approved-spec.mjs" merge --issue N --dir specs/N-slug` call, which the workflow runs with `run_in_background: true`; the result's `issue` and `dir` fields identify it, whether it arrives in the merge call or in a later read of a backgrounded result. Once that turn ends with an empty prompt box, it enters plan mode (builtin `/plan`, or the `EnterPlanMode` tool where `/plan` rejects) and submits the complete Continue prompt, which carries every published number, as the first plan-mode turn. A missing UI, non-empty draft, render failure, or plan-mode entry failure keeps the continuation pending and shows `NMG SDLC: write-spec published #N; the Continue picker opens in plan mode after the next turn that ends with an empty prompt box.` instead of queuing an execution-mode message. Plan approval may clear context; `published[]` survives because the hooks module holds it. That plan-mode turn owns Continue/Finished; every selected continuation issue writes a distinct complete plan to the plan file and calls `ExitPlanMode` before mutation.

Either write-spec Finished choice (`Finished — stop writing specs` or `Finished — stop without writing a spec`) ends the reply by calling `ExitPlanMode` as its last action, with no other output after it and without another `AskUserQuestion`. The hooks module records that exact `AskUserQuestion` selection and approves that one `ExitPlanMode` call, so plan mode ends with no approval dialog and the Finished output stays the last reply. If the reply ends without that call, the hooks module sends one prompt asking for it, then warns once with `NMG SDLC: write-spec finished, but plan mode is still active; Shift+Tab exits it.` A pending continuation takes precedence in the same turn. Automated commands never call `AskUserQuestion`.

Apart from that one write-spec Finished approval, the hooks module never approves an `ExitPlanMode` plan or answers an `AskUserQuestion` itself. Every other plan and question waits for the person, because these gates exist so the person decides scope; no environment variable changes that. A session with neither an attached surface nor the `AskUserQuestion` tool has no question tool, which is why interactive commands refuse to run there; a terminal, Claude Desktop, or remote-attached surface, or an SDK-hosted session that offers `AskUserQuestion`, provides the questions and the plan mode they need.

## Sessions without plan mode

A session whose model cannot type the hooks-registered commands and that has no plan mode, such as a Claude Code Projects thread, runs these workflows through the `/sdlc-run <workflow> [arguments]` command file. It renders the workflow with `--gates decision-cards`, which puts `references/projects-gates.md` ahead of it: questions become decision cards, the plan is posted for review and approved with an Approve, Revise or Stop card, and only the person's own pick approves. The no-UI refusal stays for a session with no decision tool either. Only when the person asks for it, `/sdlc-run write-spec --hands-off #N` adds `references/hands-off-planning.md` after those rules: no question or approval card is asked, each decision is recorded under `## Assumptions` in the spec, and the person's request is the approval.

## Interview

Use `AskUserQuestion` only:

- 2–4 options per question
- recommended option first, its label ending ` (Recommended)`
- at most 3 questions per call (the tool allows 4; workflows use at most 3)
- a `header` of at most 12 characters
- `multiSelect: true` only where a workflow asks for a multi-choice question
- automatic Other: never add an Other, Cancel, or Skip option yourself

Interview and preference `question` text includes a short paragraph stating the situation and the facts needed to choose among the shown options. The user must be able to select an option from that prompt without relying on earlier chat text. Do not paste the full need statement or issue body. Per-option `description` may still be used but is not the required vehicle for the paragraph.

Required canned gates keep their existing question and option labels and are not required to add a situation paragraph: draft-issue classification, draft-issue milestone, draft-issue split confirmation, draft-issue need-gather when `$ARGUMENTS` is absent, and write-spec continue/finish. A canned option that is the recommended choice still carries the ` (Recommended)` suffix; the write-spec Finished labels never do, and stay byte-identical. Match an answer against its option label with any trailing ` (Recommended)` removed.

Discoverable facts via `Read` / `Grep` / `Glob` (or `rg` / `find` through `Bash`). Never request approval in prose or with `AskUserQuestion`. Finish by writing the complete plan to the plan-mode plan file (its path is in plan mode's system reminder), headed `# <slug>: <title>`, then calling `ExitPlanMode`; the person approves, edits, or rejects it in the approval dialog. A payload that must exist as its own file after approval is a fenced block inside the plan file, written under `.nmg-sdlc/plans/` only after approval.

Automated workers never call `AskUserQuestion`, `EnterPlanMode`, or `ExitPlanMode`. Missing preconditions write a failed handoff and stop.

Do not use Codex prompt-config or proposed-plan tags, and do not register `/plan` or a plan-mode tool.
