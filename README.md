# nmg-sdlc

Spec-driven delivery for Claude Code: GitHub issue → approved BDD spec → implementation → verification → exact-head merge → issue closure.

The plugin is stack-agnostic. Your project's registered steering supplies its product constraints, engineering conventions, version files, and verification commands. The plugin does not replace CI or human review.

It runs in the Claude Code CLI and Desktop, and in Claude Code Projects threads (see [Claude Code Projects compatibility](#claude-code-projects-compatibility)).

## Prerequisites

Run from the root of the GitHub repository you intend to change.

| Requirement | Purpose / check |
|---|---|
| Node.js 20 or newer | Runs the packaged controllers, prompt renderer, and validation scripts; `node --version` |
| Claude Code with plugin hooks-module support | Interactive TUI, native plan mode, `AskUserQuestion`, `ExitPlanMode`, model/tool access, and plugin loading; `claude --version` |
| Git and an `origin` remote | Linked issue branches, commits, non-force pushes, default-branch synchronization |
| Authenticated GitHub CLI (`gh`) | `gh api user` succeeds (in a cloud session `gh auth status` can report a working token as invalid); account needs the repository permissions required to create issues/PRs, push branches, read checks, and merge |
| Configured project toolchain | Install the dependencies and tools used by the project's steering validations |

Interactive commands run in the Claude Code **TUI**, in Claude Desktop, in remote-attached sessions, and in SDK-hosted sessions that can ask you questions (the `AskUserQuestion` tool is available), because each of those provides the plan mode and questions they need. Only a session with neither an attached surface nor `AskUserQuestion` refuses: under `claude -p` or the Agent SDK with no client they print `Run /<command> in the TUI.` and exit 2 (see [Headless runs](#headless-runs)). `/sdlc-execute` runs in a TUI session or headless under `claude -p` and needs no environment variables of its own. A session without plan mode that offers decision cards, such as a Claude Code Projects thread, runs the interactive commands and `/sdlc-execute` through `/sdlc-run <workflow> [arguments]`, with decision cards as its gates (see [Projects orchestration](#projects-orchestration)).

Private-repository access must work for both Git transport and `gh`. A token with read-only access is not sufficient for delivery. Repository rules, required checks, and human-review permissions remain authoritative.

## Install and update

nmg-sdlc is published through the `Nunley-Media-Group/nmg-plugins` marketplace. Install it one of two ways, not both:

- **From your claude.ai account (recommended).** Add the `Nunley-Media-Group/nmg-plugins` marketplace and enable `nmg-sdlc` at claude.ai/customize/plugins, with **Sync automatically** on. Claude Code CLI and Desktop sessions signed in to that account, and every cloud session and Projects thread, then load the account's copy. Each release on nmg-sdlc's `main` is recorded in the marketplace within seconds and synced to the account without any manual step.
- **Locally, in Claude Code:**

  ```text
  /plugin marketplace add Nunley-Media-Group/nmg-plugins
  /plugin install nmg-sdlc@nmg-plugins
  ```

  To update, refresh the marketplace with `/plugin marketplace update nmg-plugins` and update `nmg-sdlc` from the `/plugin` menu.

A local install and the account's copy enabled together load two versions; remove the local install when you use the account's. A session loads its plugins when it starts, so open a **fresh Claude Code session** after an update so the hooks module, command registration, and rendered workflows use the new version. `/plugin` shows which copy and version is active.

For development, load a local checkout directly instead of the installed copy:

```bash
claude --plugin-dir /absolute/path/to/nmg-sdlc
```

**Cloud sessions and Projects threads.** Claude Code cloud sessions, including Projects threads, load plugins only from your claude.ai account (see above), at the version synced when the session started. A local `/plugin install` and a repository's `.claude/settings.json` (marketplaces, hooks, permissions, environment) do not reach them. The hooks module does run there, but a thread's model cannot type the hooks-registered commands, so a thread runs them through `/sdlc-run` (see [Projects orchestration](#projects-orchestration)). Cloud sessions refuse GitHub GraphQL; nmg-sdlc's scripts then answer each refused `gh` command from the REST API.

Stage subagents started by `/sdlc-execute` run with the supervising session's own plugins, so a controller and its stages always run the same plugin version. Before verifying a development candidate against a consumer project, start the controller session from that exact candidate; check `/plugin` to see which installation is active and avoid having an older installed copy and the checkout enabled at once.

Then, in every existing consumer project, run `/sdlc-upgrade-project` and approve the relevant migrations before further SDLC work (see [Upgrading from 3.x](#upgrading-from-3x)). For a project not yet using nmg-sdlc, use `/sdlc-onboard-project` first.

## Quick start

In a Claude Code TUI, from your project root:

```text
/sdlc-onboard-project
/sdlc-draft-issue "add user authentication"
/sdlc-write-spec #42
/sdlc-execute #42
/sdlc-status
```

Replace `42` with the actual GitHub issue number. Review and approve the interactive plans; do not skip directly from a drafted issue to execute. After spec approval, execute owns the automated lifecycle and asks nothing more before it merges: the spec approval covers implementation, verification and the exact-head merge, and only a halt reaches you. Opening a PR is intermediate, not completion.

In a Claude Code Projects thread, run the same steps as `/sdlc-run draft-issue "add user authentication"`, `/sdlc-run write-spec #42` and `/sdlc-run execute #42`; the gates arrive as decision cards (see [Projects orchestration](#projects-orchestration)).

## Claude Code Projects compatibility

nmg-sdlc works with Claude Code Projects orchestration: a coordinator conversation starts parallel threads, and each thread, a cloud session with its own clone, runs one nmg-sdlc phase for one issue. The gates, the verification and the merge rules are the same as in the TUI; only how you are asked changes.

- **Threads run the workflows.** Enable nmg-sdlc on your claude.ai account (see [Install and update](#install-and-update)). A thread runs a workflow as `/sdlc-run <workflow> [arguments]`, for example `/sdlc-run draft-issue …`, `/sdlc-run write-spec #N` or `/sdlc-run execute #N`, because a thread has no plan mode and its model cannot type the hooks-registered commands. The hooks module still runs there and starts execute's stage workers. One thread runs one phase of one issue, and the coordinator picks what to start from `sdlc-ready-set.mjs`, ordered by GitHub's blocked-by relations and file overlaps.
- **Spec approval is the only ask.** The plan approvals of draft-issue, write-spec, onboarding, upgrade, steering and retro come to you as an Approve, Revise or Stop decision card, and only your own pick counts. Once you approve an issue's spec, nothing asks you again before it is delivered: execute implements, verifies, opens the pull request and merges it without a confirmation, and no merge waits for you.
- **Hands-off spec planning when you ask.** Tell Claude to plan an issue's spec without you and it asks no question or approval card: it decides from the issue, the approved specs, steering and the repository, records each decision under `## Assumptions` in the spec, and your request is the approval (see [Projects orchestration](#projects-orchestration)).
- **Halts and escalations come as decision cards.** Only an execute halt (a credential, a product decision the spec cannot settle, spending money, an action on shared or production systems), a steering change, a validation the thread's host cannot run, or a human review that requests changes reaches you, as one card in the thread that raised it. Every routine report is decided automatically.
- **Review inside the execute thread.** Execute's verify stage reviews the change in a separate worker with fresh context, so it is the independent reviewer; no second thread reviews the same change.
- **The exact-head gate decides the merge.** The pre-merge validations run on the exact head that merges, and full-green verification is the only merge route. CI is a backstop, not a substitute for the gate.
- **Scheduled tasks.** Templates in [`references/scheduled-tasks.md`](references/scheduled-tasks.md) run `/sdlc-verify-full` on the default branch nightly, resume stalled deliveries, start specs and executes from GitHub labels, and run the retrospective weekly. None approves anything for you.
- **Parallel deliveries coordinate through GitHub.** Each thread has its own clone, so in-flight issues are also recorded on GitHub (the `sdlc:in-flight` label and a marked comment) and every start reports overlaps with them. The plugin's merge queue makes each branch integrate the latest default branch and pass its gate before it merges.
- **Code conflicts never reach you.** When parallel deliveries edit the same files, the one that merges second resolves the conflict so that its own spec and the specs of the merged work it meets all still hold, and the review and gate check them again. Only two approved specs that cannot both hold (`spec_contradiction`) are your decision.
- **Heavy jobs share one fair pool per machine.** Heavy validations from every project and session on one machine run through a weighted pool that serves projects in turn, so one project's suite cannot starve another's (see [Validation tiers](#validation-tiers)). It matters most when runs go to your own computer.
- **Releases reach threads by account sync.** With **Sync automatically** on, each release is synced to your account without a manual step. A thread uses the version synced when it started, so a release made during a thread reaches only threads started after it.

**Known limits in threads.** A thread's session refuses some writes, whatever the token allows; nmg-sdlc names each refusal and carries on:

- the shared merge lock cannot be written (`merge_lock_refused_by_session`), so two execute threads do not serialize their merges: run overlapping issues one at a time;
- the `nmg-sdlc/gate` commit status cannot be posted (`gate_status_refused_by_session`), so do not require it on a branch that threads merge into;
- the merged branch cannot be deleted (`remote_delete_refused`): turn on GitHub's "Automatically delete head branches" setting;
- GitHub GraphQL is refused, so nmg-sdlc's scripts use the REST API;
- the container can be reclaimed and `.nmg-sdlc/` is not committed, so every handoff between threads is a GitHub artifact;
- the container installs only what the cloud environment's setup script installs: print it from steering with `sdlc-cloud-setup.mjs`.

[Projects orchestration](#projects-orchestration) has the commands and details, and [`references/projects-orchestration.md`](references/projects-orchestration.md) is the coordinator's playbook.

## How it runs in Claude Code

### Interactive commands and plan mode

`/sdlc-draft-issue`, `/sdlc-write-spec`, `/sdlc-onboard-project`, `/sdlc-upgrade-project`, `/sdlc-steering`, and `/sdlc-run-retro` are registered by the plugin's hooks module (`hooks/register.ts`). Running one renders its workflow, switches the session into native plan mode (builtin `/plan`, or the `EnterPlanMode` tool in a session that has no `/plan` command; a session already in plan mode stays there), and submits the workflow as your prompt. The workflow investigates read-only, asks only the decisions repository evidence cannot answer through `AskUserQuestion` (recommended option first, labelled `(Recommended)`; a typed Other answer is always available), writes its plan to the plan-mode plan file, and calls `ExitPlanMode`. You approve, edit, or reject the plan in Claude Code's approval dialog; nothing is mutated before approval.

`/sdlc-write-spec` loops in plan mode. After each spec publication merges, the plugin waits for the turn to end and, when the prompt box is empty, re-enters plan mode with the Continue prompt so you can pick the next issue or finish. A draft in the prompt box keeps the Continue prompt pending. Choosing **Finished** ends the reply with an `ExitPlanMode` call that the plugin approves, so plan mode ends without a dialog. If the reply ends without that call, the plugin asks for it once, then warns that Shift+Tab exits plan mode.

### Next-command suggestion

When a turn that ran an `/sdlc-*` command ends and the prompt box is empty, the plugin runs `/sdlc-status --json` in the background and shows the recommended next command dimly in the prompt box. Press Tab to take it; nothing runs until you submit it. The status run does not delay the turn's end.

No suggestion is shown when the status run fails, times out, or prints unreadable output, when its next action needs a manual repair, after a turn that ran no `/sdlc-*` command, in a headless session (no attached surface and no `AskUserQuestion` tool), while an `/sdlc-execute` run is supervised, or while the prompt box holds text. A suggestion read for a turn is dropped when a later model request has started. A suggestion that is not made shows nothing: there is no toast, notice or log line.

### Abandoned-run notice at session start

When a session starts in a repository that has `code` runs whose controller is not running (a crashed or closed session left them mid-delivery), the plugin runs the status script with `--json` in the background and shows one toast with a clause for each such issue, in ascending order, such as `NMG SDLC: #684 stopped at verify (controller not running); /sdlc-execute #684 resumes it.` The lowest issue's `/sdlc-execute #N` is suggested in the prompt box: press Tab to take it, and nothing runs until you submit it. Runs that a live controller holds, and spec runs, are not offered. Startup does not wait for the check. A headless session (no attached surface and no `AskUserQuestion` tool) runs no status script, and a status run that fails or prints unreadable output shows nothing.

### Issue-number autocomplete

Type `#` after `/sdlc-execute ` or `/sdlc-write-spec ` and the prompt box offers the issues that command can take, each as `#N` with its title, filtered by the digits you have typed. `/sdlc-execute` offers the issues it can run, the list `sdlc-execute.mjs list-specified` returns. `/sdlc-write-spec` offers the open issues without the `spec-created` label, the list `publish-approved-spec.mjs missing-spec-created` returns. Both lists load in the background when a session with a surface starts. An ask that finds a list at least 5 minutes old starts one background reload, and the box answers from the list it already holds without waiting for GitHub. Nothing is offered until a list has loaded: a helper that fails or has not answered yet adds nothing, and the box behaves as it does without autocomplete. A headless session (no attached surface and no `AskUserQuestion` tool) loads neither list.

### Issue link actions

In Claude Desktop, right-click a link to an issue of this repository, `https://github.com/<owner>/<repo>/issues/N`, and the menu adds three rows: `Execute #N`, `Write spec #N` and `Status`. Picking a row fills the prompt box with `/sdlc-execute #N`, `/sdlc-write-spec #N` or `/sdlc-status` and submits nothing, so you press Enter to run it. The repository is the one your session's `origin` remote names, in its HTTPS, `git@github.com:` or `ssh://` form. Links to pull requests, to other repositories and to other sites add no rows, and neither does a session whose `origin` is missing or not on GitHub. The plugin reads `origin` once per session, on the first menu opened on a link. The terminal does not raise this menu: type the command there, as before.

### Automated commands and stage subagents

`/sdlc-execute` is registered by the hooks module like the interactive commands, so it runs as plain `/sdlc-execute`. It renders its workflow and submits it as your prompt without entering plan mode, because its controller mutates the repository. It also runs headless under `claude -p`, which delivers the queue to completion (see [Headless runs](#headless-runs)).

`/sdlc-execute` requires an Opus or Fable session, because that session supervises the workers. In a session on any other model, or one whose model cannot be read, it prints `/sdlc-execute requires an Opus session (current: <model>). Switch with /model opus and run /sdlc-execute again.` and stops before any Git or GitHub call.

`/sdlc-status`, `/sdlc-verify-code`, `/sdlc-open-pr`, and `/sdlc-verify-full` are plugin command files (`commands/*.md`). They expand in the TUI and under `claude -p`, and they never call `AskUserQuestion` or `ExitPlanMode`.

`/sdlc-execute` runs each delivery stage as a background subagent named `nmg-sdlc:execute-<entry>`. The hooks module starts it inside the supervising session, so it uses that session's plugins and gets its model and effort from `steering/sdlc-models.json` (see [Per-project stage models](#per-project-stage-models)). `/sdlc-execute` stops each stage worker when its stage finishes, whatever the outcome, before the next stage starts, so only the supervising session stays alive between stages. A stop the hooks module cannot confirm is retried once; if it stays unconfirmed the run fails with `worker_stop_failed`, and the run result names that worker on a line `stage worker <agentId>: stop not confirmed`. Every worker a run spawned is stopped before its result is recorded.

The stage permission mode defaults to `auto`. Set `NMG_SDLC_WORKER_PERMISSION_MODE` in the controller's environment to `default`, `acceptEdits`, `auto`, `dontAsk`, or `bypassPermissions` to override it; any other value falls back to `auto`. Stage subagents inherit your Claude Code settings and permission rules, so a stricter mode can stop a stage at a permission prompt.

A stage worker's Bash call that runs a validation registered in its worktree's `steering/manifest.json` as a `builtin.command` is allowed without a permission prompt when the command is one of these approved forms: `cd <dir> && <program> <args>`, where `<dir>` is the validation's registered directory; the bare `<program> <args>` for a validation registered at the worktree root; or the same command inside `node <plugin-root>/scripts/sdlc-heavy-pool.mjs run --label <label> [--cost <n>] --`. A validation that sets `selection: true` also accepts repository-relative test paths after its arguments. Any other command, including one with a shell operator, a different directory, or a call from the main session, follows the normal permission flow.

### Merge guard

A session with the plugin loaded cannot run `gh pr merge` while any check on the pull request is failing, cancelled or pending, required or not, or while its checks cannot be read. Before a Bash command runs, the hooks module reads the checks of each `gh pr merge` in it with `gh pr checks` and denies the call when a check is not green, naming each such check and its bucket. It also denies the call when the checks cannot be read, naming the pull request and the lookup error. A pull request whose checks all pass or are skipped, or that has no checks, merges as written. Commands that do not merge, and the controller's own merges (`sdlc-deliver.mjs` and `publish-approved-spec.mjs merge`), are not looked up. The lookup runs where the merge will run: in the directory an earlier `cd` in the same command names, otherwise in the stage worker's worktree for a worker's call, otherwise in the session's working directory. A number or a merge without a target is therefore resolved against that directory's repository and branch, a `-R`/`--repo` value names the repository whatever the directory, and a pull request URL names its own. No session setting overrides the guard.

### Models

Every step runs on the Claude Code model suited to its workload, and your session model is never changed. Execute stage subagents run on the model and effort that `steering/sdlc-models.json` sets for their stage. The four command files declare `model`, and `effort` when set, in their frontmatter. For the six interactive commands, the hooks module rewrites the model of each main-loop request, including the turns the plugin submits for the command, such as the write-spec Continue prompt. `/sdlc-execute` is not rewritten: its supervisor runs on your Opus or Fable session model. Subagent requests and the effort setting of those commands are left alone.

| Step | Model | Effort |
|------|-------|--------|
| execute stage `start` | `start.model` in `steering/sdlc-models.json` (default `haiku`) | `start.effort` (default `default`, no flag) |
| execute stage `implement` | `implement.model` in `steering/sdlc-models.json` (default `sonnet`) | `implement.effort` (default `high`) |
| execute stage `verify`, gate phase | `verify.model` in `steering/sdlc-models.json` (default `opus`) | `verify.effort` (default `medium`) |
| execute stage `verify`, review phase (every review dispatch, a retried one included) | `review.model` in `steering/sdlc-models.json` (default `opus`) | `review.effort` (default `xhigh`) |
| execute stage `deliver` | `deliver.model` in `steering/sdlc-models.json` (default `haiku`) | `deliver.effort` (default `xhigh`) |
| execute repair re-dispatch (`implement`, `deliver`, and `verify` in its gate phase) | `repair.model` in `steering/sdlc-models.json` (default `opus`) | `repair.effort` (default `default`, no flag) |
| `/sdlc-status` | `haiku` | default |
| `/sdlc-verify-full` | `haiku` | default |
| `/sdlc-execute` (supervisor session) | your Opus or Fable session model | your setting |
| `/sdlc-open-pr` | `haiku` | `xhigh` |
| `/sdlc-verify-code` | `opus` | default |
| `/sdlc-draft-issue`, `/sdlc-write-spec`, `/sdlc-onboard-project`, `/sdlc-upgrade-project`, `/sdlc-steering`, `/sdlc-run-retro` | `opus` | default |

A repair re-dispatch is the next implement, deliver, or verify gate-phase worker after a recorded failure (a review-phase verify always runs on `review`), other than `pr_evidence_pending` and `mergeability_reverification_required`. Once a stage passes, the next dispatch uses its stage model again. A hooks-registered command's model holds until you submit your own prompt or slash command (from the composer or Remote Control) or change the session model. The aliases always resolve to the current model of each tier. Execute stage and repair values come from the project file described in [Per-project stage models](#per-project-stage-models). The command models and efforts are fixed by the plugin, and "default" effort is your Claude Code effort setting.

### Per-project stage models

The model and effort of each execute stage and of the repair re-dispatch come from the committed project file `steering/sdlc-models.json`. `/sdlc-onboard-project` creates it with the plugin defaults. `/sdlc-upgrade-project` creates it when it is absent, or adds only the missing keys to a valid file. It also offers to move an entry that still holds an earlier plugin default (such as `implement` `haiku`/`xhigh` or `opus`/`medium`, or `verify` `opus`/`high`) to the current default, and changes it only when you approve. It never changes a value the project chose itself. The file is project-owned and is not registered in `steering/manifest.json`.

```json
{
  "version": 1,
  "start": { "model": "haiku", "effort": "default" },
  "implement": { "model": "sonnet", "effort": "high" },
  "verify": { "model": "opus", "effort": "medium" },
  "review": { "model": "opus", "effort": "xhigh" },
  "deliver": { "model": "haiku", "effort": "xhigh" },
  "repair": { "model": "opus", "effort": "default" }
}
```

The `review` entry runs the review phase of `verify`, which is the first dispatch of every verify. The gate phase keeps the `verify` entry. A project file without a `review` key runs the review at the default, `opus` at `xhigh`, so a `verify` entry tuned for a cheaper review no longer sets the review's model; set `review` to keep such a choice for the review.

Effort `default` passes no `--effort` flag, so the worker keeps your Claude Code effort setting. The other efforts are `low`, `medium`, `high`, `xhigh`, and `max`.

A model may be a Claude alias (`haiku`, `sonnet`, `opus`, `fable`, `opusplan`, `best`, or `sonnet[1m]`, `opus[1m]`, `fable[1m]`), a `claude-*` id, or a `provider/model` id such as nmg-router's `opencode-go/kimi-k3.1-pro`. A `provider/model` id is passed to `claude --model` verbatim. nmg-sdlc never checks whether it is logged in or available.

`/sdlc-execute` validates the file before any Git or GitHub call. Invalid JSON, an unknown top-level or entry key, a model in none of the accepted forms, or an effort outside the list above stops the run with exit status 2. The diagnostic names `steering/sdlc-models.json`, the key, and the value. An absent file, or a valid file that lacks some keys, uses the plugin default for each missing key. The controller then prints one warning per invocation that the file is missing or incomplete and that `/sdlc-upgrade-project` creates or completes it. The file never changes the models of slash commands or of the `/sdlc-execute` supervisor session.

### Review instructions

`/sdlc-onboard-project` and `/sdlc-upgrade-project` write a root `REVIEW.md` from a template that names no language or framework. The template holds the review-only rules: what counts as an Important finding (a defect that breaks behaviour), what not to report (`specs/`, `.nmg-sdlc/` and the version bookkeeping delivery writes), a cap on nits, and what to always check. The command fills the template's marked places from the project's own steering, validation registry and `CLAUDE.md`, which adds the project's own exclusions to what not to report (for example its generated files, lockfiles and what the registered validations already catch), and shows the full text in the plan. Plan mode writes nothing; after you approve, the command writes that text to `.nmg-sdlc/plans/REVIEW.md`, checks it, and writes `REVIEW.md` only when the check passes: a file that still holds a placeholder, lacks a required section or managed rule, exceeds 150,000 bytes or links to more than 64 places is refused, and `REVIEW.md` is left as it was. Claude Code's `/code-review` and GitHub Code Review read it, and every verify lens follows it. Edit it to fit the project. A managed rule counts only when its marker (`<!-- nmg-sdlc:rule every-instance -->`, `<!-- nmg-sdlc:rule evidence -->`) stands on a line of its own with the template's rule text under it. An existing `REVIEW.md` is never overwritten: `/sdlc-upgrade-project` replaces only an unedited earlier template, and only if it is still unedited at the moment of the write, and never edits a customized file. For a customized file it lists suggestions for you to apply: each missing managed rule with its exact template text, and each sentence an earlier template shipped that the file still holds ("plus N similar"), with its line. Fenced code and inline code are not read, and section headings match in any case. A write lands whole or not at all. `node <plugin-root>/scripts/sdlc-review-md.mjs ensure --from <hydrated-file> --root .` writes a checked file by hand; `detect` and `check --file` report and check the rest.

### Runtime state

The plugin keeps runtime state in `.nmg-sdlc/` at the project root: `handoffs/`, `verification/`, `run.json`, `controller.lock`, `safe-recoveries.json`, `prompt-provenance/`, `plans/`, `execute/` (its `results/<uuid>.json` records hold headless run results; see [Headless runs](#headless-runs)), and `smoke-deliveries/`. Onboarding and upgrade add `.nmg-sdlc/` to `.gitignore`. These files are evidence and coordination state, never commit material.

In a cloud session the container, and `.nmg-sdlc/` with it, can be reclaimed mid-run. With shared state on GitHub, the controller therefore also keeps one evidence comment per stage on the issue (marked `<!-- nmg-sdlc:evidence ... -->`, edited in place by a later run of that stage), holding only the stage, its status and the head SHA. A fresh clone whose `.nmg-sdlc/` holds no review record reads the evidence that the same GitHub account wrote, in every shared-state mode: a passed review is restored when it still covers the checkout's HEAD, meaning the same head or an ancestor with only default-branch merges and controller commits since, printing `#N: resumed from issue evidence at review (<sha>)`, so the run goes straight to the gate. Evidence that the head does not cover is ignored, and a review that handed back findings is never restored. A gate result is never restored; the gate always runs again at the head. A refused write prints `#N: warning: stage evidence not saved on the issue (<reasonCode>)` once and the stage carries on.

## Set up or upgrade a project

### First-time onboarding

```text
/sdlc-onboard-project
```

- **Greenfield:** interviews for product/technology constraints, initializes steering and version artifacts, and seeds starter work.
- **Brownfield:** reconciles existing code, closed issues, and merged-PR evidence with current capability contracts.
- **Already initialized:** routes contract reconciliation through project upgrade.

Interactive commands enter native plan mode, use `AskUserQuestion` for decisions that repository evidence cannot answer, and finish with a plan in the `ExitPlanMode` approval dialog before mutation. Approve only the scope you intend to authorize.

### Existing projects

```text
/sdlc-upgrade-project
```

Upgrade audits and proposes migration groups. Each group requires approval. It handles obsolete steering runtimes, legacy spec layouts, official issue dependencies supported by migration evidence, managed repository assets, and obsolete plugin-owned artifacts. It preserves unrelated project content and ambiguous ownership rather than guessing.

For package-bounded publication repair, use `node <plugin-root>/scripts/sdlc-upgrade.mjs detect-publication --root PROJECT_ROOT --spec specs/N-slug`, then only the approved `apply-publication` with the same single spec. Zero, repeated, or multiple specs fail. Command resolution first uses the pre-#388 legacy command set and option-value consumption: if legacy `detect` or `apply` resolves, publication-command positional tokens remain ignored; strict publication parsing applies only when no legacy command resolves and the result is a publication command. The digest binds exact root/package, complete deterministic inventory, issue digits, bytes/identities, stable directory listings, and the rewrite/finding plan built from the descriptor-carried tasks Buffer. …

Onboarding/upgrade manage:

- `steering/manifest.json`, runtime descriptors, and registered project context.
- `steering/sdlc-models.json`: execute stage and repair models and efforts (see [Per-project stage models](#per-project-stage-models)). Onboarding creates it with plugin defaults when it is absent. Upgrade creates it when absent, adds only missing keys to a valid file, offers to move entries that still hold an earlier plugin default to the current defaults, and never changes a project-chosen value or rewrites an invalid file.
- `CONTRIBUTING.md` and its README link.
- The bounded spec-context section in root `CLAUDE.md`.
- `.github/workflows/nmg-sdlc-contribution-gate.yml`.
- `.github/ISSUE_TEMPLATE/nmg-sdlc-ready-issue.yml`.
- The `.nmg-sdlc/` ignore rule. Start/execute may untrack previously committed runtime files without deleting their working-tree contents.

Do not replace user-authored assets or delete `.nmg-sdlc/` just to bypass a failed preflight.

#### A trusted gate

A green registered gate at the exact head is meant to be enough evidence to merge, so CI is not a second opinion that can find what the gate did not run. Onboarding starts a project on that model and upgrade offers a `trusted-gate:<digest>` item for an existing project (`node <plugin-root>/scripts/trusted-gate.mjs detect --root .`):

- `structure_conventions_missing`: the registered `project.structure` snippet has no `## File-Size and Code-Shape Conventions` section. The implement stage follows that section and, before it hands off, checks every file it changed against it, repairing a breach or naming it in its handoff. A project without the section has nothing to check.
- `ci_only_checks`: a workflow triggered by `pull_request`, `pull_request_target` or `merge_group` runs a check (a `run:` step that is not setup) that no registered `builtin.command` validation runs. The managed contribution gate is never listed.

The approved proposal appends the conventions section, registers the checks as validations (a check that needs the merge queue's version, such as a version-bump check, is `preparedBy: "verify"`), and removes exactly the approved workflow steps or deletes a workflow whose every listed step moved. Nothing in a project's CI changes without that approval; a step the person keeps is listed again next time. Apply refuses a stale digest (`trusted_gate_plan_stale`), an invalid proposal (`trusted_gate_proposal_invalid`) or a symlinked target (`trusted_gate_target_invalid`) before any write, and restores every byte when the steering runtime rejects the result (`trusted_gate_apply_invalid`). `references/trusted-gate.md` has the proposal format.

#### Test-layer migration

When a project has test files, upgrade offers a `test-layers:<digest>` item. It classifies every test file as `bdd`, `e2e`, `unit`, `integration`, `property` or `doc` (a file matched by a declared `e2e` path glob is `e2e`), pairs non-`bdd` files with `.feature` files by name, and asks one multi-select question: which detected types to keep, with `bdd (Recommended)` first and `e2e` offered first among the other types. The approved plan writes the answer, always including `bdd`, to [`steering/test-layers.json`](#kept-test-layers) with `apply --approve test-layers:<digest> --kept bdd,unit`. Without a recorded or supplied kept set the item stays a proposal and nothing changes (`skipped:kept_types_unrecorded`). A test file or steering change after approval fails with `test_layers_plan_stale` before any write. Rerun the item to choose a different set; only types outside the new set become candidates.

The migration then runs in batches, one non-kept test file per batch, using the commands declared in `steering/test-coverage.json`:

1. `sdlc-upgrade.mjs test-layers-candidates --root .` records a baseline and lists the batches. A test is `duplicate` when one `bdd` test covers all of its lines, branches and asserted outcomes, and `convert` when its file pairs with a feature that does not yet cover it. Other non-kept tests are reported as `unmatched` and left alone. Kept types are never candidates.
2. `test-layers-batch begin --root . --batch batch-NNN` snapshots the tree into a temporary Git index. The agent converts each `convert` test into a scenario or a Scenario Outline Examples row in the paired feature, reusing step definitions, and deletes the batch's duplicated and converted tests.
3. `test-layers-batch gate --root . --batch batch-NNN` runs the suite and coverage. It accepts the batch with per-test evidence (the deleted test, the covering `bdd` tests and the covered lines), or refuses it and restores the pre-batch tree byte for byte, without touching HEAD, refs or the index: `test_layers_suite_failed`, `test_layers_coverage_failed`, `test_layers_removal_out_of_batch`, or `test_layers_coverage_gap` with the uncovered lines, branches and outcomes.
4. `test-layers-report --root .` prints before/after collected-test count, suite wall time, and line, branch and outcome coverage counts, the accepted evidence and every refused batch with its gap. A coverage count below its baseline reports `test_layers_coverage_regressed`.

Begin refuses a batch that is already begun and not yet gated (`test_layers_batch_already_begun`) or already accepted (`test_layers_batch_already_accepted`), and a gate restores the tree on every refusal, including a steering file broken after begin. Rerunning `test-layers-candidates` keeps the original baseline and each file's batch id, so earlier evidence survives; a file an accepted batch left with candidate tests is listed again under a new id. Other refusals: `test_layers_batch_unknown`, `test_layers_batch_not_begun`, `test_layers_git_required`, `test_layers_snapshot_failed`, `test_layers_baseline_missing`, and the steering codes `kept_types_unrecorded`, `test_layers_invalid`, `test_coverage_command_missing` and `test_coverage_config_invalid` from candidates, begin, gate and report. Delete `.nmg-sdlc/upgrade/test-layers/` to start over.

Without a valid `steering/test-coverage.json`, the kept set and the test inventory are still recorded, but no batch is offered and every deletion is refused with `test_coverage_command_missing` or `test_coverage_config_invalid` naming the file and field.

The file declares the suite and per-test coverage commands as argument arrays, run with no shell:

```json
{
  "version": 1,
  "suite": { "program": "npm", "args": ["test"] },
  "coverage": { "program": "node", "args": ["tools/per-test-coverage.mjs"] }
}
```

Unknown keys, a `version` other than `1`, an empty `program`, or non-string `args` are rejected. The coverage command prints one JSON object to stdout: `{ "version": 1, "tests": [{ "id": "…", "file": "test/cart.test.js", "lines": ["src/cart.js:12"], "branches": ["src/cart.js:12:0"], "outcomes": ["adds item"] }] }`. Test ids are unique and stable across edits (the gate detects removal by id, so do not embed line numbers), `file` is repository-relative, lines are `path:N`, branches are `path:N:K`, and two outcomes are equivalent when their strings are equal. A large suite may instead write a v2 report to the file named by `NMG_SDLC_COVERAGE_OUTPUT`, which is read line by line with no 256 MiB cap; `references/steering-schema.md` gives its format. The pre-merge gate passes the selected test ids as trailing arguments. The test-layer migration passes none and sets `NMG_SDLC_COVERAGE_ALL=1`, and the command must then report every test. The gate also sets `NMG_SDLC_COVERAGE_DEPENDENCIES=1`: the command then gives every test `"dependenciesKnown"`: `true` acknowledges that its `lines` and `reads` name every file it depends on, and `false` marks a test whose `lines` may miss code it runs (for example in a child process). Only a test reported `true` is reused by a later gate, so a command that never answers the variable gets no reuse. It may also add `"reads": ["path", …]` listing the repository paths the test read as text, checked, listed or resolved (a listed directory stands for every path under it), and the command's own files, so a later gate reruns it when one of them changed. Building that per-test report for your stack is project work; upgrade does not detect coverage runners.

### Upgrading from 3.x

nmg-sdlc 4.0 replaces the Oh My Pi extension with a Claude Code plugin. Projects and specs carry over unchanged; the host and runtime-state location change.

1. Install the plugin in Claude Code (see [Install and update](#install-and-update)). Remove the old Oh My Pi installation when you no longer need it.
2. In each consumer project, open a fresh Claude Code session and run `/sdlc-upgrade-project`. Its 4.0 migration groups, each approved separately, are:
   - `runtime-state-v4`: moves legacy `.omp/sdlc/` runtime state into `.nmg-sdlc/`. Byte-identical duplicates are dropped, the obsolete OMP-only `omp-controller.yml` paste configuration is deleted, and existing `.nmg-sdlc/` files are never overwritten; conflicts are preserved for you to resolve.
   - `nmg-sdlc-ignore`: adds the `.nmg-sdlc/` ignore rule.
   - `agents-v4-host-language`: rewrites the managed `AGENTS.md` structure comment from OMP task agents to Claude Code plugin subagents.
   - `steering-v4-host-language`: rewrites v3 host tokens in registered steering snippets and validations (`omp` to `claude`, `--print` to `-p`, `.omp/sdlc/` to `.nmg-sdlc/`) and `Oh My Pi` / `OMP` prose to `Claude Code`, through the shared steering writer.
   - `contributing-v4-host-language`: replaces the v3 sentence about driving `omp` worker panes in `CONTRIBUTING.md` with its Claude form.
   - `agents-to-claude-md`: moves root `AGENTS.md` to `CLAUDE.md` (a rename, or an append after one blank line into an existing `CLAUDE.md`); a symlinked file is skipped with `skipped:collision`.
   - `packaging-v4-claude-code-herdr`: reports leftover v3 OMP packaging references and the Claude Code install steps.
3. Hands-off drivers that answered OMP prompts by reading the pane drive an interactive Claude Code session the same way, for example in a detached tmux session; interactive commands do not run headless.

Interactive behavior maps one to one: OMP `ask` chips are `AskUserQuestion` questions, `xd://propose` is the plan-mode plan file plus `ExitPlanMode`, `omp --print` is `claude -p`, and `--kind omp` worker panes became `/sdlc-execute` stage subagents.

## Configure steering and verification

```text
/sdlc-steering "update the supported runtime and deployment constraints"
/sdlc-steering "register a required integration-test validation"
```

`steering/manifest.json` is the registration authority:

| Surface | Ownership and purpose |
|---|---|
| `steering/modules/{product,tech,structure,verification}.mjs` | Four plugin-managed descriptors |
| `steering/snippets/*.md` | Project-owned guidance loaded only by registered consumers, slots, and order |
| `steering/extensions/*.mjs` | Explicitly trusted project validation providers |
| `validations[]` | Required/optional deterministic gates and applicability conditions, with an optional `tier`, `heavy` marker, `concurrent` marker, `selection: true` opt-in and `fallbackPaths` (see [Validation tiers](#validation-tiers)); the top-level `selection` and `surfaces` keys turn on [scoped selection](#scoped-selection) |
| `worktree` (optional) | A `setup` command run in each new issue worktree, and again on a reused one under the conditions in [Parallel delivery](#parallel-delivery), for example to create a virtual environment and install dependencies, and a `teardown` command run before a delivered issue worktree is removed; spec worktrees run neither |
| `changelog.fragments.dir` (optional) | Opts the project into changelog fragments: one file per issue (`<dir>/<N>.md`), assembled into `CHANGELOG.md` when that issue's version is prepared |
| `fullGreen.actions` (optional) | Downstream actions, such as `deploy`, that require a green full-tier record at or after the commit they act on |
| `steering/sdlc-models.json` | Project-owned execute stage models and efforts (see [Per-project stage models](#per-project-stage-models)); not registered in `steering/manifest.json` |
| `steering/test-layers.json` | Project-owned kept test types (see [Kept test layers](#kept-test-layers)); not registered in `steering/manifest.json` |
| `steering/test-coverage.json` | Project-owned suite and per-test coverage commands, `{ "version": 1, "suite": { "program", "args" }, "coverage": { "program", "args", "heavy"? } }`, where the optional `heavy` (`true` or a positive cost) puts the coverage command in the heavy-job pool; the coverage command prints `{ "version": 1, "tests": [{ "id", "file", "lines", "branches", "outcomes" }] }` (see [Test-layer migration](#test-layer-migration)), and its per-test `file` and `lines` let a later gate reuse the selected tests a change cannot affect (see [Scoped selection](#scoped-selection)); not registered in `steering/manifest.json` |

Use steering to state supported runtimes, commands, product boundaries, review policy, and declared version mirrors. Register a command's actual program, argument array, working directory, and required environment names. Do not put secrets into steering or shell-compose verification commands. Canonical validations have no wall-clock deadline; cancellation and confirmed process loss are distinct outcomes, not passes.

Every optional key is validated, and a manifest that declares none of them behaves as it did before they existed. `references/steering-schema.md` holds the exact shapes.

### Kept test layers

A spec's `feature.gherkin` scenarios are the single acceptance test layer: each acceptance criterion is tested once, by the implementation of its scenario. That implementation is either the scenario's step definitions or the test that the scenario's `# File:` header names and that cites the scenario's `@SCN` tag. The project-owned file `steering/test-layers.json` lists the test types the project keeps:

```json
{ "version": 1, "kept": ["bdd", "unit"] }
```

| Type | Meaning |
|------|---------|
| `bdd` | Scenario implementations: the acceptance layer, always kept |
| `e2e` | Automated tests that drive the running app or UI through a device, emulator, simulator or browser; identified by the declared `paths` globs below, not by a built-in list of framework directories |
| `unit` | Isolated tests of one module or function |
| `integration` | Tests of several modules or a real external boundary together |
| `property` | Property-based tests over generated inputs |
| `doc` | Documentation examples executed as tests |

The optional `paths` object declares, per type, the repository-relative globs whose files are that type, so an `e2e` suite is recognized wherever its stack puts it. A glob matches a path only when every segment matches: `**` matches zero or more whole segments, `*` any run of characters within one segment, `?` one character within one segment, and every other character is literal (there is no brace, negation or character-class syntax). Matching is case-sensitive and must consume the whole path. A declared glob takes precedence over every built-in rule, including `bdd` detection, and a glob-matched file is part of the test inventory even when its name or content would not otherwise make it one. A file that matches the globs of two types fails with `test_layers_invalid` naming the file and both types. A glob with a leading `./`, a trailing `/` or an empty segment (`//`) could never match a repository-relative path, so it also fails with `test_layers_invalid`. A `.feature` file under a declared `e2e` glob (for example a cypress-cucumber suite under `cypress/**`) is typed `e2e`, yet upgrade still pairs non-`bdd` test files with it by name, like any other `.feature` file. Examples:

```json
{ "version": 1, "kept": ["bdd", "e2e"], "paths": { "e2e": ["mobile/integration_test/**"] } }
```

```json
{ "version": 1, "kept": ["bdd", "e2e"], "paths": { "e2e": ["cypress/**"] } }
```

The first example types a Flutter project's `mobile/integration_test/*_test.dart` robots as `e2e`; the second types a web project's Cypress suite. Files matching no glob keep their built-in classification, except that an `e2e` path token now gives `e2e` instead of `integration`. `apply --kept` preserves an existing valid `paths` map and fails without writing when the existing file is invalid. Kept `e2e` tests are never upgrade pairs, migration candidates or `check-test-layers` violations.

A missing file means BDD-only, `{ "version": 1, "kept": ["bdd"] }`. A file whose `version` is not `1`, that has an unknown key, an unknown or duplicate type, an empty `kept`, or a `kept` without `bdd` is rejected. A `paths` value that is not an object, names an unknown type, maps a type to something other than an array, or contains a non-string, empty, absolute or `..`-segment glob, or the same glob twice anywhere in the map, is rejected the same way, as are invalid JSON and a symlinked or non-regular file. The rejection names `steering/test-layers.json` and the offending field (for example `kept[1]`); an invalid file never falls back to the default. `/sdlc-write-spec` shows the `test_layers_invalid` diagnostic instead of rendering, and `/sdlc-execute` exits with status 2 and that diagnostic before any Git or GitHub call. When the file is valid at the invoking checkout but invalid in an issue's worktree, the run stops before that stage starts with `test_layers_invalid: steering/test-layers.json: …`. Only the four prompts below read the file, so other commands are not blocked by it. Standalone `/sdlc-verify-code` is a generated command file with no project rule rendered into it; its report reads `steering/test-layers.json` directly. The prompt-fragment id `project.test-layers` is reserved for this rule: a project snippet registered with that id fails every render that reads the rule with `duplicate_fragment_id`.

This repository keeps `bdd` only, and its registered `repository.test-layers` validation enforces that with `node scripts/check-test-layers.mjs --root .` at implement and at the pre-merge gate. The check classifies test files the same way the upgrade does. It fails with `test_layers_type_not_kept` when a test of a type that is not kept is missing from `scripts/test-layers-allowlist.json` (the shrink-only list of unit tests still to convert, empty since every test file here implements a scenario), with `test_layers_allowlist_stale` when that list names a missing file or one that is now `bdd`, and with `test_layers_invalid` when the steering file is invalid.

The plugin renders one Kept Test Layers rule, naming exactly the kept types, into the `/sdlc-write-spec`, implement worker, verify worker and `/sdlc-verify-code` prompts:

- **write-spec** tasks only the scenario implementations (plus the production seams their steps need), never a separate test that restates an AC. Variations of one AC are a `Scenario Outline` with `Examples` under that AC's single `@SCN` tag. When `e2e` is kept, an AC whose behavior is only observable through the running app or UI may be implemented by an `e2e` test that cites its `@SCN` tag.
- **implement** writes the scenario implementations. Any other test must be of a kept type, cover a behavior no scenario covers, and be listed in the handoff's `justifiedTests` with its type and justification.
- **verify** reports, per AC, the covering scenario and its implementation status, and flags each branch test that duplicates a scenario or has a type the project does not keep. It reports no per-layer test counts, and its testability score rewards injectable seams and scenario coverage, not unit-test volume.

### Validation tiers

By default every required validation runs before merge. A project whose full suite is too slow for every verify cycle can split its validations:

| Key | Meaning |
|---|---|
| `"tier": "change"` | Required before merge. Runs in the verify gate |
| `"tier": "full"` | Not required before merge. Recorded as skipped by the gate, and run on demand by `/sdlc-verify-full` |
| `"heavy": true` or `"heavy": <n>` | The validation takes capacity from the machine-wide heavy-job pool before it runs: the default cost for `true`, or `n` |
| `"requires": ["tmux"]` | Host capabilities the validation needs: `hooks`, `tmux`, `docker`, or a name the top-level `capabilities` map gives a probe command. On a host that lacks one, the validation runs nothing and is recorded as `unavailable_here`, which never passes: the gate stays incomplete and `/sdlc-verify-full` lists it apart from failures. In a Projects thread the supervisor then asks whether to run it on your own computer |
| `"concurrent": true` | Once the required `builtin.command` validations have run (always one at a time), every applicable flagged validation starts together, so the batch takes about as long as its slowest member. Unflagged validations run one at a time. A failure does not cancel the others, a heavy one still waits for a pool slot, and results stay in manifest order |
| `"selection": true` | On a `change`-tier `builtin.command` validation, in a manifest with a top-level `selection`: run only the tests Claude selects for the change (see [Scoped selection](#scoped-selection)) |
| `"fallbackPaths"` | On the same kind of validation: globs of build, dependency, harness or configuration files whose reach no diff shows. The selection call is told which changed paths match them and names their tests like any other change's; they never run the full command |

```json
{
  "id": "repository.tests", "provider": "builtin.command", "required": true, "tier": "change", "heavy": true,
  "when": { "kind": "always" },
  "config": { "program": "pytest", "args": [], "cwd": ".", "env": [] },
  "selection": true
}
```

Each result in `.nmg-sdlc/verification/<N>.json` records `tier`, `selection` (`{ provider, reason, fallbackPath, selectedCount }`) and, for a heavy validation, `heavy` (`{ slot, waitedMs }`, plus `cost` when the validation declared one).

A pre-merge gate that runs again for an unchanged tree repeats only what did not pass. A command or project-provider result that passed in the last run is reused when its request is identical (the same head, working tree, spec, steering, validation configuration, command arguments and selection), and is recorded with `reused: { generatedAt }`. At the same head the selected tests of a `selected` run always run. At a later clean head they are reused one by one, as [Reuse across heads](#scoped-selection) describes, and built-in artifact and external-evidence checks always run again. `sdlc-verify-steering.mjs --fresh true` reuses nothing. A full-tier run never reuses.

#### Scoped selection

A project scopes each pre-merge gate to its change with two top-level manifest keys, which `/sdlc-onboard-project` and `/sdlc-upgrade-project` detect and propose from the project's structure:

```json
{
  "selection": { "docPaths": ["README.md", "docs/**"], "fallbackPaths": ["pyproject.toml", "conftest.py"], "coveragePaths": ["src/**/*.py", "tests/**"] },
  "surfaces": [
    { "id": "api", "sources": ["src/api/**"], "validations": ["repository.e2e"] },
    { "id": "cli", "sources": ["src/cli/**"] }
  ]
}
```

Before any validation runs, the gate makes one headless Claude call, for every change and every kind of test the project registers: unit, BDD, integration, end-to-end, device and robot tests alike. The gate never runs a whole suite: there is no `all` answer, and no changed path, failed call or doubt about a broad diff widens the selection. The prompt is the bundled `gate:selection` prompt plus any project snippet routed to `gate:selection`, followed by the base ref, the changed paths, the surfaces, the test runners the steering declares (each `selection: true` command with the directory its test ids are rebased to, and each surface-bound validation), the project's test files (files named like tests plus every file under the path globs `steering/test-layers.json` declares for a test type, labelled with that type), and the diff. The bundled prompt asks for the absolute minimum set of named tests that proves the change works: a test only when it asserts on behavior the change can alter, one representative for each distinct assertion, the cheapest test that proves a behavior, and the single affected test of a slow file when its runner takes a test name. A project's own selection conventions should do the same for its tooling. The model is the optional `selection: { model, effort }` entry in `steering/sdlc-models.json`, by default `opus` at `medium`. Claude answers `{ mode: "selected", tests, surfaces }`:

- Validations with `selection: true` run only the selected tests. A validation named in a surface's `validations` runs only when one of its surfaces is selected, and otherwise passes as `surface_not_selected`.
- Project providers receive `changedPaths` and `selection: { mode, reason, surfaces }`.
- A changed `fallbackPaths` path is selected like any other change: the call is told which changed paths are fallback paths and names the fewest tests that exercise what each change configures, builds, loads or runs.
- An answer that cannot be used (a failed or malformed call, an `all` or other unknown mode, a test that is not a file in the project, an undeclared surface) is returned to the call with the reason, up to 3 attempts in all. When no attempt gives a usable answer, nothing runs: the selection records `mode: "failed"` and the gate rejects it as `selection_failed`.
- The version step is exempt: when `VERSION` moves to a new version, a committed `fallbackPaths` file whose every changed line only replaces the old version with the new one (a version mirror such as `package.json`, `pyproject.toml` or `pubspec.yaml`) needs no test or surface and is not sent to the call. The gate artifact lists it in `selection.versionOnlyPaths`.

The answer is then checked deterministically:

- **Surfaces:** every surface whose `sources` match a changed path outside `docPaths` must be selected (`selection_surface_missing`); a doc path requires no surface.
- **Empty answers:** only a change whose every remaining (not deleted) path is inside `docPaths` may select nothing (`selection_empty`; otherwise `selection_empty_code_change`).
- **Coverage:** after the selected tests pass, the per-test `coverage` command in `steering/test-coverage.json` runs for them. It waits for heavy-job capacity only when it is marked `heavy`. An opted-in validation that declares `afterCoverage: true` (a device run, whose tests the coverage command does not report) runs after this check and only when it passes, so uncovered lines are reported before that validation starts. Every changed executable line of a reported path must be hit (`selection_uncovered`). The report may list `executableLines`; without it, non-blank lines count. A coverage command that exits non-zero, times out, overflows its report cap or cannot start fails as `coverage_failed`, and leaves `.nmg-sdlc/verification/<N>/coverage-command.log` with its status, the last 64 Ki characters of stdout and the last 64 KiB of stderr; the result names that log and the last stderr lines. Each gate run removes an earlier log before it records its results, and the validation id `coverage-command` is reserved for this log.
- **Accounting:** every changed path must be covered by the report, a selected test, a selected surface, `docPaths` or `fallbackPaths` (`selection_unaccounted`); a fallback path is accounted for by the call's choice of tests for it. A path the change deletes is accounted for, since nothing of it is left to cover; a surface its sources match must still be selected.

- **Failed call:** a selection that has no usable answer after its attempts (`selection_failed`).

A rejected selection is not a code defect. The verify handoff reports it as `selection_escalation`, and `/sdlc-execute` presents it to its supervising session, which may only `redispatch` with guidance or `halt`. The guidance is appended to the rerun's selection prompt. `sdlc-verify-steering.mjs --mode select` resolves and stores the selection ahead of the gate, which reuses it while nothing has changed.

Before any validation runs, the gate prints an explanation of its selection on stderr: each registered validation with whether it runs and why, each selected test with the `gate:selection` call that chose it, and the surfaces the change selects. When a changed path matches a `fallbackPaths` glob, the explanation names that path and the glob and says that the selection call chose its tests. A failed selection is explained as running no test, with the call's last error and the number of attempts. A manifest that registers no validation records a `no_validation_registered` warning in the gate artifact and prints it on stderr, without failing the gate. `--mode select` prints the same explanation on stderr, and its stdout is `{ ok, selection, explanation }`, with the explanation text beside the selection. `--mode preview` answers what the gate would run or carry without running a validation or writing a gate artifact: its stdout is `{ ok, preview, explanation }`, where `preview` holds `headSha`, every applicable validation as `{ id, reason, runs, carried }`, the ids that run as `selected`, `empty` and `carriedFrom`. Both modes refuse `--tier full`.

Before the pre-merge gate at the head of the merge queue, `/sdlc-execute` prints that preview as its own lines: `#N: gate will run: <ids>`, followed by ` — <id>: <reason>` for each applicable validation, and `#N: warning: gate runs no validations` when nothing runs and nothing is carried. A gate whose every result is carried previews as `nothing`, with each result named as carried and no warning. When the preview fails, the controller prints `#N: gate preview unavailable: <reasonCode>` and runs the gate anyway. The gate's stage report carries the preview as `gatePreview`. The preview never changes what the gate runs.

**Reuse across heads.** A pre-merge gate at a later clean head reuses what an earlier passing gate already proved, and runs again only what the change can affect. A passed result is carried per validation, from what that validation declares: its `changed_paths` condition and its surfaces' `sources`. A validation that declares neither depends on every path, so any change stops its carry, while a changed `fallbackPaths` file stops only the carries of the validations that depend on it. The selected tests of a `selected` run are reused one by one: a test is reused at the head it passed at when every changed path is its own file or a file an earlier selected test covered or read, and none of the files it covered or read (nor a path under a directory it listed) changed since. Each other selected test runs again, and the report gives its reason (for example `test_changed`, `depends_on_changed: <path>` or `not_run_before`). When the gate cannot place a changed path (a changed documentation or version-only file counts here too, since a test may read it as data), every selected test runs again, and the report says why (for example `unknown_changed_path: <path>`). A project benefits by declaring three things: `changed_paths` conditions on its validations or `sources` on its surfaces, each naming the toolchain files its command runs under (its lockfile, test-runner configuration and setup files), or a dependency upgrade carries the earlier pass; a per-test `coverage` command in `steering/test-coverage.json` whose report names each test's `file` and `lines`; and test ids that include the test file's path (`tests/app.test.js`, not a bare test name). Only a test whose report sets `dependenciesKnown: true` is reused: one that sets `false`, such as one that runs code in a child process its coverage cannot see, or whose coverage command predates the key, always runs again, and a test runs again when a path its report lists in `reads` (a file it read as text, such as a source it checks without importing it, a module it only resolved, or a directory it listed) changed. A changed configuration file (`steering/test-coverage.json`, a file its coverage command names, or a `fallbackPaths` file such as a lockfile) runs every selected test again (`configuration_changed: <path>`). The full rules are in `references/steering-schema.md` under "Reuse across heads".

The heavy-job pool is shared by every project and session on the machine. It is a weighted capacity, not a fixed set of slots:

- **Capacity.** `heavyJobCapacity` in `~/.nmg-sdlc/config.json`, defaulting to the machine's CPU count. A legacy `heavyJobSlots: N` without `heavyJobCapacity` keeps its old meaning: capacity N, and each job costs 1.
- **Cost.** A job declares a cost (`"heavy": <n>`, or `--cost <n>`). A job that declares none costs `heavyJobDefaultCost`, which defaults to half the capacity, so two undeclared heavy jobs run side by side. A job that costs more than the capacity runs alone.
- **Fair queue.** A waiter holds a ticket in `~/.nmg-sdlc/heavy-queue/`. Projects take turns: they are keyed by git common directory, so all worktrees of one repository count as one project. Within a project, tickets are served first in, first out. A ticket is never served ahead of one that is blocked waiting for capacity, so a large job is never starved by smaller ones.
- **Live configuration.** The configuration is read again on every poll, so a capacity change reaches jobs that are already waiting.
- **Dead processes.** A dead waiter's ticket and a dead holder's lock are reclaimed, including when the process id now belongs to a later, unrelated process.
- **Overruns.** A live holder is never expired. One that has run for more than an hour is reported as an overrun.

There is no environment variable for the pool. Workers put their own heavy commands through it with `node scripts/sdlc-heavy-pool.mjs run --label <label> [--cost <n>] -- <program> [args...]`. `node scripts/sdlc-heavy-pool.mjs list` prints the capacity, the holders and the waiters.

Full-tier validations run through `/sdlc-verify-full`, which is suitable for a schedule:

```text
/sdlc-verify-full main
/sdlc-verify-full check --action deploy --commit <sha>
```

A run checks the ref (the remote default branch when none is given) out in a temporary worktree, runs the `full` validations there and records the result (`passed`, `failed` or `incomplete`) for that commit under the repository's git common directory. A run that did not pass lists `sinceLastGreen`, the first-parent commits since the last green full run, or `reason: "no_green_record"` when there is none. `check` answers `green: true` only when a passed full record exists at or after the commit, and requires both `--action` and `--commit`; an action that steering does not list in `fullGreen.actions` fails with `full_green_action_unknown`. A deploy script can call `node scripts/sdlc-verify-full.mjs check --action deploy --commit <sha>` and act on its exit status: 0 green, 1 not green, 2 unknown action.

The steering command stages and validates the candidate runtime before applying an approved plan. A stale source digest requires revisiting the proposed changes, not overwriting the intervening work. Unregistered files are not loaded implicitly. `/sdlc-run-retro` separately maintains `steering/retrospective.md`.

## Draft and approve executable work

### Draft an issue

```text
/sdlc-draft-issue "add user authentication"
```

The workflow investigates relevant code, gathers material preferences, and creates a bug or enhancement issue with Given/When/Then acceptance criteria and functional requirements after approval. Large requests can become several ordinary issues.

Both draft and spec generation apply the same `/sdlc-execute` feasibility boundary. They retain only functional software behavior and implementation-relevant technical detail that execute can realize through permitted repository artifacts and prove with local evidence, an available manifest-registered provider, or an allowlisted exact-head PR check. Mixed requests keep the executable behavior and omit legal, policy, ownership-proof, attestation, sign-off, and live-operation burdens rather than moving them into Notes, Out of Scope, design, tasks, or Gherkin. If no executable behavior remains, generation stops before proposal or mutation.

Within that boundary, execute can publish outcome-authorized source, tests, documentation, configuration, migrations, and testable infrastructure-as-code; consume registered or allowlisted evidence; synchronize declared version metadata; and complete exact-head PR merge plus issue closure. It cannot acquire authority, permissions, or credentials; satisfy human or legal approval; perform live deployment, production, cloud, vendor, or manual data operations; publish packages, releases, or tags; change another repository; or mutate the four Approved spec inputs. Lifecycle actions remain control-plane evidence, not generated Functional Requirements or implementation tasks.

GitHub's **official blocked-by relation** is the sole sequencing authority. Body text such as `Depends on:`, labels, milestones, epics, and sub-issues are not substitutes. Execute does not guess through unreadable dependencies or open blockers.

### Write and publish its specification

```text
/sdlc-write-spec #42
/sdlc-write-spec
```

The numbered form selects that issue. The bare form offers open issues missing the exact `spec-created` label. Every selected issue gets a distinct complete local plan and native-plan approval before any issue-specific mutation. Publication uses a spec-only PR, squash-merges it into the default branch, applies `spec-created` without closing the implementation issue, completes any post-merge remediation, then returns the same session (TUI, Claude Desktop, or remote-attached) to native plan mode for Continue/Finished. A continuation issue repeats that approval boundary instead of inheriting the first issue's approval. Selecting Finished in either picker ends the reply with an `ExitPlanMode` call that the plugin approves, leaving plan mode completely without a typed command or dialog; if the reply ends without that call, the plugin asks for it once, then warns that Shift+Tab exits plan mode.

The spec-only publication helper waits for configured required status contexts and all reported PR checks on the exact head, including checks not yet registered after PR creation. It waits through stale `UNSTABLE` mergeability without treating it alone as a policy block, then requires two fresh passing `CLEAN` observations before squash-merging that head. Terminal failed checks and draft PRs stop publication; `BLOCKED` is a terminal policy block only once checks are complete, not while they are absent or pending. Missing or pending checks and `UNKNOWN` never permit a merge.

Spec work has its own branch namespace and its own worktree. The spec for issue `{N}` is written and published on `spec/{N}-{slug}`, in a worktree created from the remote default branch, so it can never share a branch or a pull request with the code branch `{N}-{slug}`: a spec PR and a code PR for the same issue can be open together, and spec publication never looks at, or merges, the code PR. `merge` refuses with `pr_scope_invalid` when the spec PR changes a file outside `specs/{N}-{slug}/`. The checkout you ran the command in is never switched and need not be clean.

If GitHub merges the exact spec PR but its CLI exits nonzero, the helper independently verifies the same PR's merged state, head, and branch/base identity. A proven merge reports its PR, `issue`, `dir`, and `merged: true`, and labeling continues. After the merge the helper deletes the remote spec branch, removes the spec worktree and its local branch, and fast-forwards the primary checkout when it is on the default branch and has no local changes; each of these is best-effort and none can fail the publication. Re-running publication recognizes the merged PR rather than creating or merging another. Unreadable or contradictory remote evidence never counts as publication.

```text
specs/42-add-user-auth/
├── requirements.md
├── design.md
├── tasks.md
└── feature.gherkin
```

Every file declares singular `**Issue**: #42` and `**Status**: Draft` or `**Status**: Approved`, plus date and author. The directory's leading number must match. Defects also identify their related capability spec. Commit specs with their feature branches.

`specs/` is the current working-tree BDD archive. Load the active package first and only relevant neighbors. Superseded contracts remain in Git history. Legacy `feature-*`, `bug-*`, `epic-*`, and `.codex/specs/` layouts are upgrade inputs, not new-write formats. There is no epic type, cumulative issue-ownership manifest, or synthetic issue number for unowned rewrite behavior.

`**File(s)**:` is optional outcome-planning metadata. When present, use canonical repository-relative paths as backtick-quoted entries (for example, `` `src/auth.ts` ``), separate multiple entries with commas or semicolons, and use only bounded repository-relative directory or glob entries. A glob must start with a non-magic prefix such as `` `tests/generated/**/*.mjs` ``; repository-wide patterns such as `` `*` ``, `` `**` ``, and `` `**/*` `` are invalid. An optional parenthetical operation note may follow an entry. Canonical declarations remain useful to contribution evidence and `/sdlc-upgrade-project` hint normalization, but missing, incomplete, near-miss, duplicate, or malformed File(s) never blocks implement/fix executability.

Execute implement uses outcome mutation policy. Workers may publish any repository-relative path required by Acceptance unless `validPublicationPath` rejects it, it is one of the current spec's four Approved inputs, or it is under `specs/`. The sole `specs/` exception is the current issue's `verification-report.md`. `.nmg-sdlc/`, URL-like, absolute, backslash, parent-traversal, and other invalid publication paths remain denied. Verify stays closed to the current verification report; deliver keeps its explicit version and PR-evidence artifact lists.

### Read-only implementation scope probe

An execute-owned implementation worker inspects its owner and mutation authority before editing:

```text
node <plugin-root>/scripts/sdlc-safe-recoveries.mjs probe --issue 42 --step implement --spec specs/42-add-user-auth --controller-run-id RUN_ID
```

`probe` accepts exactly those four options. It derives the attached Git branch, validates the exact singular Approved spec and current issue branch. It does not acquire the controller lock, create or consume recovery state, or write run, handoff, spec, product, or `.pi-glla` files. Missing or ambiguous issue, step, run, owner, or branch identity fails closed. A stale run branch is reported in `binding.discrepancies`.

The worker may change any path the probe does not deny. Inside `specs/`, that is the current spec's `verification-report.md` and the `.md` and `.gherkin` documents directly inside another issue's `specs/<M>-<slug>/` directory, so a change that makes an earlier issue's spec false amends that spec in the same branch instead of stopping the run. The current issue's own Approved spec inputs stay read-only.

Successful output uses `NMG_SDLC_PUBLICATION` with this shape:

```json
{
  "passed": true,
  "ownerId": "RUN_ID",
  "binding": {
    "actualBranch": "42-add-user-auth",
    "run": {},
    "recoveryOwner": {},
    "discrepancies": []
  },
  "scope": {
    "mutationPolicy": "outcome",
    "trackedWritablePaths": ["src/auth.ts"],
    "untrackedEvidencePaths": ["artifacts/42/result.json"],
    "taskOperations": [],
    "readOnlyPaths": [
      "specs/42-add-user-auth/design.md",
      "specs/42-add-user-auth/feature.gherkin",
      "specs/42-add-user-auth/requirements.md",
      "specs/42-add-user-auth/tasks.md"
    ],
    "allowedPaths": ["artifacts/42/result.json", "src/auth.ts"]
  }
}
```

`taskOperations`, `trackedWritablePaths`, `untrackedEvidencePaths`, and `allowedPaths` describe optional canonical task hints when parsing succeeds; malformed or absent hints yield empty arrays without failing outcome scope. Consumers must not treat `scope.allowedPaths` as a mutation ceiling. `readOnlyPaths` always contains the current spec's `requirements.md`, `design.md`, `tasks.md`, and `feature.gherkin`. The probe's `mutationPolicy: "outcome"` plus the central denied-path classifier authorizes required product, test, and current verification-report paths. The later `bind` and `reconcile` actions remain state-changing and prove the actual observed publication path set.

## Execute the approved work

```text
/sdlc-execute #42
/sdlc-execute #42 #43
/sdlc-execute 42,43
/sdlc-execute
```

Explicit lists are deduplicated in the supplied order. Every selected issue must have an approved spec, the `spec-created` label, and eligible official dependencies. Bare invocation on a branch recognized by parseIssueBranch selects that issue immediately without picker or extra flags. On non-issue branch, explicit numbers use start-issue worker; bare offers picker. Before that admission, an explicit issue that is already CLOSED by exactly one same-repository merged pull request from its own issue branch prints `#N: MERGED and CLOSED` and the queue continues without a worker. A CLOSED issue without that proof stops with `issue_closed_undelivered`, `merged_pr_ambiguous`, or `delivery_evidence_unavailable`.

Each issue is worked in its own git worktree, so the checkout you run the command in is never switched to an issue branch and does not have to be clean. Only a checkout that is already on the issue's branch is used in place. The controller never stashes, discards, resets, or force-pushes your changes. Several `/sdlc-execute` and `/sdlc-write-spec` sessions can run at once in one repository; see [Parallel delivery](#parallel-delivery).

An explicit different issue on a dirty or other active feature branch is not a conflict: that branch is left exactly as it is and the selected issue runs in its own worktree. A live exact-head MERGED PR with issue CLOSED is complete.

### Branch-first resume and four-stage execution

Branch content and live verification/PR results are authoritative. Bare `/sdlc-execute` on recognized issue branch selects immediately and resumes from current state: verify existing impl if present (skip implement on clean passing); dirty/partial permitted branches implement/publish first.

On non-issue, explicit #N use start-issue then proceed; bare offers picker.

Four stages: start (when necessary), implement, verify, deliver. Implement maps every Approved Acceptance bullet to satisfied/remaining before editing (preserve partials; do not reset completed). Handoff from implement is verify.

Successful implement always hands off next=verify.

### Stage sequence

| Stage | What must finish before advancement |
|---|---|
| `start` | Resolve the executable issue (when necessary), establish its linked branch in its own worktree (created from the remote default branch, or reused), safely reconcile an approved squash-merged spec branch with default, synchronize the exact head upstream, and bind that head in the controller before implement |
| `implement` | Map every Approved Acceptance bullet before editing (do not reset completed work); complete approved tasks, simplify without changing behavior, machine-check conventional commit subject with #N, commit/push; clean tree/upstream. Handoff next=verify |
| `verify` | Two dispatches. **Review** (the `review` entry, default `opus` at `xhigh`): complete the review checklist (every AC, FR, design error/state path, and consumer of anything the change adds) through four lenses (`acceptance`, `failure-paths`, `test-quality`, and `correctness`, which runs Claude Code's `/code-review` read-only at `xhigh` effort with every candidate returned where the skill is available, and is recorded `not_run` only where no correctness review was possible; `/code-review` remembers that level and `--max-findings all` for your later interactive runs in the same environment, until you pass `--max-findings default`), each lens enumerating what it checked, a separate pass confirming or dropping each finding, by reading the code, the spec and the recorded validation evidence: it starts no test, build, device run, project script or validation, and reports missing or stale evidence as a finding; every finding goes back to implement in one handoff; a review whose findings are all `minor` and name their files is repaired in place by this worker and settled with `sdlc-review.mjs settle` under `/sdlc-execute` (or repaired by implement), and is not repeated after a repair inside the findings' files. **Gate**: at the head of the merge queue, with the default branch integrated and the version prepared, run the registered pre-merge validations once at the exact source HEAD (incl. required smoke), carrying each passed result implement recorded that still holds for that head; truthful report. Full green (Pass) or PR Evidence Pending advances to deliver. Fail/Partial/Incomplete leave the queue and route back to implement for repair, then re-verify |
| `deliver` | Synchronize release artifacts, create/resume the exact PR, handle eligible automated feedback, prove required checks at exact head, merge, prove issue closure |

Each stage runs as a background stage subagent (`nmg-sdlc:execute-<entry>`) that the hooks module starts inside the supervising session (see [Automated commands and stage subagents](#automated-commands-and-stage-subagents)). Execute owns orchestration, not product edits in the supervising session. Worker success is determined by validated handoffs, not terminal prose or an exit code alone. Only host-captured final assistant output supplies findings.

### Completion goal

Before its first `supervise` call, `/sdlc-execute` sets a Claude Code `/goal` that names every queued issue in run order. The goal is met when the session's replies show `#N: MERGED and CLOSED` for each issue, or a `/sdlc-execute stopped: <diagnosis>` line for a halt or a non-remediable controller exit. A run whose goal cannot be set prints `/sdlc-execute stopped: goal_unavailable: <reason>`, and the hooks module refuses every `supervise` call for that run. A run that selects no issues sets no goal. The helper that names the goal's issues (`sdlc-execute.mjs goal`) also prints the run's `supervise` command with a session id already in it, and the session runs that command as printed, so the hooks module does not have to add the id to the call. Use `/goal` to see the goal's status and `/goal clear` to stop it.

### Run notification

When a supervised run ends, the supervising session raises one notification titled `nmg-sdlc`: `#42 merged and closed` for one merged issue, `#42, #43 merged and closed` for two or more, `/sdlc-execute finished` when a successful run merged nothing, or `/sdlc-execute stopped: <detail>` when the run stops with a non-zero status. The notification is keyed by the supervised session and stays until you return. When it is refused or fails, the same text shows as a toast. A run whose session has no attached surface, such as a headless `claude -p` run, raises nothing, and the run's output and exit code are unchanged. Each run's result is notified once.

### Status line

While a supervised run has a stage subagent running, the status line under the prompt shows one entry per issue, in ascending issue order and joined with ` | `: `nmg-sdlc #42 verify · 4m 12s`. An entry reads `nmg-sdlc #N <stage>` with the stage the subagent runs, then its elapsed time since that stage started: `42s` under a minute, `4m 12s` under an hour, `1h 03m` from an hour on. While the issue is at a merge-queue position, the entry gains ` · queue <P>`, such as `nmg-sdlc #42 verify · 1m 05s · queue 2`. The line shows only the stages this session's run started; other sessions' runs are not shown, and a session with no attached surface, such as a headless `claude -p` run, shows no line. The line changes only when its text changes, and it clears when no stage is running, when the run's result arrives, or when the bridge that set it ends.

### Waiting band

While something waits on this session, a band above the prompt says what. A report that needs a decision is held while a turn is running or less than 5 seconds have passed since the last turn ended; the band reads `nmg-sdlc: report 3 for #42 verify waits for this session to go idle`, and the report is announced once the main loop has been idle for 5 seconds. A write-spec continuation waits for an empty prompt box; the band reads `nmg-sdlc: write-spec published #42; the Continue picker opens when the prompt box is empty`. Both rows show together, report first, and several published issues are listed in publication order, such as `#42, #43`. A report whose file does not read is named without its issue and stage. The band is empty when nothing waits, hidden while a survey holds it, and never shows a report that the controller decided itself. It redraws only when its rows change. The toasts for these states still show as before, and the status line and the run notification are unchanged.

### Supervision

The `/sdlc-execute` session supervises every stage. `sdlc-execute.mjs supervise` prints `NMG_SDLC_EXECUTE_SESSION: <uuid>` first. The controller runs detached and reports when each stage settles and while a stage runs. It prints `NMG_SDLC_EXECUTE_WORKER` while a stage subagent is running; that line means the supervising session ends its turn, and reports then arrive as prompts to that session. The controller keeps its lease and failure history across those turns.

- **Stage report**: sent when a worker writes its handoff or settles without one, before the next stage starts. It names the issue, stage, and subagent. It gives the handoff, source HEAD before and after, and the commits added, with any changed paths outside the spec's declared files. It also gives the registered gate status (`gate`) and recent failure history. `gate` is `pass`, `pr_evidence_satisfied` or `pr_evidence_pending` when a green gate is recorded for the head, `not_green` when the verify gate phase ran and is not green, `not_run` when the stage does not run that gate (start, implement, the verify review phase, deliver) and none is recorded, and `unavailable` when it could not be read. After verify it adds the readiness `status`, `reasonCode`, and `gaps`, plus the report's critical and remaining issues. The supervisor answers `accept` (continue with the existing routing), `prompt` (send guidance to the live stage subagent and await its fresh handoff), `redispatch` (start the stage again with guidance beside the failure evidence), or `halt` (stop non-zero with a diagnosis and release the lease). The controller holds the report until the worker tracks no background command and the git index is unlocked, so `headAfter` and `commits` include commits the worker landed in the background. A `prompt` the worker cannot take, or that does not start a new turn within 60 seconds, is reported on the next stage report as `promptRefusal` with reason code `stage_prompt_undelivered` or `stage_prompt_not_resumed`; that report does not offer `prompt`.
- **Check-in report**: sent as a prompt every check-in interval without a handoff (default 300 seconds, that is 5 minutes; set `--check-in-seconds N`). The prompt carries an `activity` object with the stage subagent's status, its recent tool calls, its latest transcript text, and the seconds since its last activity; the stage keeps running. A stage whose activity stays unchanged for the interval is reported as `activity_unchanged`, except while a background command it started is still running; the report then names that command and its elapsed seconds in `activity.background`. The report also gives the time since dispatch, commits since dispatch, and failure history. A stage without a handoff for one hour, and at each further hour, is reported as `long_running` with `longRunning: { elapsedSeconds, thresholdSeconds }`, so the supervisor decides whether the time is still being spent on what the spec requires. A stage run that passes its budget (see **Stage budgets** below) is reported once as `over_budget` with `budget: { expectedSeconds, thresholdSeconds, elapsedSeconds }`; a `long_running` report due at the same check carries that `budget` instead. While a stage waits behind an unchanged waiting marker and its `interval` check-ins are answered `continue`, the wait before the next one doubles, up to 30 minutes, but only while the marker is inside the expected duration it declares (`expected-minutes: N`; a marker that declares none is bounded by the check-in interval). When a marker is older than that, the controller once prompts the worker to diagnose instead of waiting (is the output growing, are per-case results appearing, which live process holds the lock) and sends a `wait_overdue` check-in whose `waiting` object carries `expectedSeconds`, `overdueSeconds` and `workerPrompted`; the check-ins then return to every interval, and the supervisor does not answer `continue` without evidence of progress. The supervisor answers `continue`, `prompt` (queued until the stage subagent's current tool call finishes), `redispatch`, or `halt`.
- **Routine reports answered by the controller**: a report that needs no judgment is decided by the controller, so it needs no `decide` command. A stage report is accepted when its handoff is fresh and passed, with no escalation, prompt refusal, overlaps or outside-spec paths, and `accept` offered. A verify report also needs a passing or satisfied gate, readiness with no gaps, and an empty `verification.nonPassing` list, which names each validation that did not pass; skipped validations of the other tier are left out of it. A check-in is continued when its reason is `interval`, its `activityChanged` is true, no declared wait is overdue, `overBudget` is false, and `continue` is offered. Each such decision file carries `auto: true`, and the output of the next `wait`, `decide` or `supervise` call begins with one line per auto decision, shown once: `#N: auto-accepted <stage> report seq <S> (routine)` or `#N: auto-continued <stage> check-in seq <S> (routine)`. Apart from these, every other report still needs `decide`.

**Stage budgets.** When an issue ends, the controller appends each stage run that handed back a handoff and lasted at least a second to `<git-common-dir>/nmg-sdlc/stage-durations.json`, under its stage label (`start`, `implement`, `verify:review`, `verify:gate`, `deliver`), and keeps the newest 20 per label. A run that was redispatched, halted, lost its handoff or was cut off is not recorded. When a supervised stage is dispatched and its label has at least three recorded runs, it gets a budget: the expected duration is the nearest-rank 80th percentile of those runs, and the threshold is 1.5 times that. A worker that passes the threshold without a handoff gets one `over_budget` check-in, at the next check whatever the interval, a waiting marker or the last check-in, and never a second one for the same stage run. A label with fewer than three recorded runs has no budget, an unreadable history counts as empty, and an unsupervised run records its durations but gets no check-ins, so no budget applies to it.

At any stage, on a stage report, a check-in report, or after a non-report controller exit, the supervisor takes any action that is safe, reversible, and moves the issue toward delivery, without asking you, even when it is not on the examples list. Safe and reversible means it changes no tracked repository file, loses no work or data that cannot be regenerated, and touches no shared or production system. Examples include restarting the container runtime or a stopped host service, stopping a hung test or build process the run started, excluding untracked `.nmg-sdlc/` runtime in `.git/info/exclude`, waiting for a transient GitHub failure to clear and then rerunning `supervise`, and freeing regenerable caches when the disk is full. After such an action the supervisor continues with `prompt`, `redispatch`, or a rerun of `supervise`. It halts only when you must act: a login or credential you must enter interactively, a product decision that the spec, the issue and the repository cannot settle, an action that spends money or is destructive, irreversible, or touches a shared or production system, or a blocker that remains after a remediation based on a different hypothesis. A spec that turns out wrong is repaired, not halted on: the supervisor accepts the failed review and tells the repair worker what to correct, and tells you in one line. A long build or test run the change needs to work properly continues while it progresses. A red gate is triaged first. An environment failure (a service, device or container that was down, a missing untracked setup file, a stale lock, a full disk, or a timeout while the host's measured load shows it was overloaded) is cleared, a check proves the cause is gone, and the gate reruns once at the same head with that proof named. A repeat failure, anything fixed by changing a tracked file (harness timeouts and warm-ups included), and anything unclear go to implement, never to a halt. An unchanged flaky test is rerun once. A message you send during a run is answered from the latest report and does not stop the run; only asking it to stop does. A hung process is diagnosed rather than answered with another `continue`. Any re-dispatched stage is held to the same full registered gate at the exact source head. No decision skips routing, publication checks, version preparation, or the full-green gate. Accepting a non-green verify routes to implement, never to deliver. The supervisor never edits product code, specs, or other tracked files, implements tasks, commits, pushes, opens PRs, or bypasses branch protection or required checks. If the supervising session ends, the controller halts and releases its lease.

Every execute stage subagent is told never to switch the shared checkout's branch or move HEAD to read another ref. Stage subagents use `git show <ref>:<path>`, `git diff <ref>...HEAD`, or a separate worktree instead. The headless path in [Headless runs](#headless-runs), which the smoke gate uses, runs delivery to completion in one call.

A worker's turn can end while a background command it started is still running, such as the registered gate. In that case the worker first confirms the command is making progress, not only that its process is alive, then writes `.nmg-sdlc/handoffs/<N>-<step>.json.waiting` with the command on the first line and a line `expected-minutes: N`, and the controller keeps the stage open until the subagent resumes. The marker covers one wait: the controller removes it when the worker's next turn starts, and keeps a marker that turn has already written again, so a worker that still waits writes it again before its turn ends. A worker that settles with neither a handoff nor that marker gets one reminder, and the controller waits up to 60 seconds for its resumed turn to start and settle before it counts as stopped. Each verify dispatch is recorded in `.nmg-sdlc/execute/gate-intent/<N>.json` until its report is answered, so a controller restarted during a verify rerun at an unchanged head resumes verify instead of repairing from the older failed result. A branch with no commits relative to the default branch is implemented before it is verified, and a verify worker that stops without a handoff is retried as verify.

### Branch-first resume, repair and full-green verification

Branch content and live verification/PR results are authoritative (no run.json or ledger checkpoint). Bare `/sdlc-execute` on recognized N-* branch selects the issue immediately and resumes from current state: verify existing impl if present (skip implement on clean passing); dirty/partial permitted branches implement first.

On non-issue branch, explicit #N queue uses start-issue then proceed; bare offers picker via list-specified.

Workers resolve in-scope implementation details using approved requirements, repository evidence, and conservative engineering judgment. They map every AC bullet before edits (skip satisfied, preserve partials, do not reset completed). Repair and reverify ordinary failures.

Continue repair while actual progress toward spec (ACs become satisfied, defect or failing check changes after substantive repair, external prerequisite advances). Changed impl HEAD after repair invalidates old report and triggers full registered gate at new head.

No fixed attempt count, no --recover-stale, no discover-recovery, no blocked-recovery ask/allowance for ordinary flow. User-visible blocking reserved for missing approved spec, ambiguous issue/branch, foreign live controller, unavailable credentials/provider, required human review/approval, unauthorized path, or explicit cancellation. Report the exact failed prerequisite and preserved work; once available, ordinary `/sdlc-execute` resumes from branch evidence.

Full-green (registered results including required smoke all Pass, complete coverage, no ceiling) at exact head is the only route to PR ready/merge. PR Evidence Pending is separate draft evidence step before final verify run and deliver.

Version preparation comes before the gate. `/sdlc-execute` runs `prepare-version` on the published issue branch before it dispatches verify or deliver, and verifies any head that the version commit changes. Standalone, run `prepare-version` before final verification, then verify the resulting source HEAD with the full registered gate. Delivery refuses an unprepared version (`version_not_prepared`), and a new version commit is never made after a passing gate.

```text
/sdlc-status --json
/sdlc-execute #42
/sdlc-execute --check-in-seconds 600 #42
```

On the exact incomplete issue branch, run bare `/sdlc-execute` to resume ordinary from the branch and live evidence. No issue tokens or recovery flag required. Completed stages skipped when evidence passes; partial work preserved.

Cancel the owning execute job through the host's cancellation surface or send it SIGINT/SIGTERM. The supervisor terminates only this invocation's controller process group and its stage subagents. It leaves other sessions and processes, partial work, and historical runtime files untouched; the next invocation derives its stage from branch and live verification/PR evidence. Under supervision, stop a run with a `halt` decision; SIGINT or SIGTERM on the supervising `supervise` call also cancels it through the same supervisor.

`--retain-worker` is removed and rejected by `/sdlc-execute`. `--check-in-seconds N` remains and sets the check-in interval.

### Headless runs

`/sdlc-execute` also runs under `claude -p`, so a script or CI job can deliver issues without a TUI:

```bash
claude -p --session-id <uuid> --plugin-dir <nmg-sdlc checkout> --model opus "/sdlc-execute #42"
```

Choose the UUID yourself and keep it. The run delivers the queue to completion, and its last output lines are the final result: for each delivered issue, `#42: MERGED and CLOSED` followed by its [closing report](#closing-report) lines and its `#42: time ...` line, or `/sdlc-execute stopped: <diagnosis>`. Like the TUI command, it runs on an Opus or Fable session model, so keep `--model opus`. It runs unsupervised to completion and applies the same full-green gate and merge rules as the TUI.

The session stays alive while a stage worker waits on a background command: the hooks module blocks the main loop's stop with a holding `wait` until the controller records its result. If the session is lost anyway, the supervisor stops the controller, releases its lease and merge-queue entry, and records `/sdlc-execute stopped: supervising_session_lost`; rerun `/sdlc-execute #N` to resume, and a gate the lost session cut off runs again at the same head.

To print the recorded lines again and get the controller's exit status, resume the same session:

```bash
claude -p --resume <uuid> "/sdlc-execute --result"
```

The result record is `.nmg-sdlc/execute/results/<uuid>.json`.

### Closing report

Right after `#N: MERGED and CLOSED`, and before any cleanup, the controller prints a closing report for the delivered issue. It reads the evidence from the issue's checkout before the delivered worktree is removed:

- `#N: ACk <title> — <evidence>` for each acceptance criterion. The evidence is the passing review-record row's evidence, else the Pass row's Evidence cell in the spec's `verification-report.md`, else `not verified`.
- `#N: validations not run: <id> (<status>), ...` naming each registered validation in the gate artifact whose effective status is not `passed`, or `#N: validations not run: none`.
- `#N: open related issues: #M, ...` listing, in ascending order, the issues that the spec files or the issue body reference and that are still open (not pull requests), or `#N: open related issues: none`.

A source that cannot be read is reported in place of its lines as `#N: closing report: <part> could not be read`, where `<part>` is `acceptance criteria`, `acceptance evidence`, `verification artifact` or `related issues`. The delivery still ends as `#N: MERGED and CLOSED` with exit status 0.

The headless result record (`.nmg-sdlc/execute/results/<session>.json`) keeps, for each delivered issue, the `#N: MERGED and CLOSED` line, its closing report lines and its `#N: time ...` timing line, in output order. It drops the other progress lines, such as branch cleanup.

### Report cards on tool rows

In the Claude Code transcript, a finished `/sdlc-execute` Bash row (`sdlc-execute.mjs` `supervise`, `wait` or `decide`) keeps its own output and draws each controller report and closing report as a card under the row, in output order:

- A report card shows `#N <stage> · <kind> report`, the gate and finding count when the report carries both, the non-passing validation count, the check-in reason, the elapsed time and threshold of an over-budget check-in, and the decisions the report allows.
- A closing card shows `#N MERGED and CLOSED`, a row per acceptance criterion with its evidence, `validations not run`, `open related issues`, and a row for each closing-report part that could not be read.

Auto-decision lines (`#N: auto-accepted` and `#N: auto-continued`) stay in the row and draw no card. Any other row, a running call and output with no report or closing report are left as the host draws them. The controller's printed output does not change.

### Post-delivery branch cleanup

When the controller proves an issue delivered on its own issue branch (exact-head merged pull request and issue `CLOSED`), it prints `#N: MERGED and CLOSED` and then cleans up in this order:

1. Deletes the remote issue branch, only while its head still equals the merged head. An already absent remote branch is clean and prints nothing.
2. Switches to the repository default branch and runs `git pull --ff-only origin <default>`. This applies to an issue branch that was worked in place in the primary checkout; an issue worked in its own worktree has that worktree removed instead (see [Parallel delivery](#parallel-delivery)).
3. Deletes the local issue branch with `git branch -D`, only while its head still equals the merged head.

On success it prints `#N: branch cleanup: deleted <branch> and fast-forwarded <default>`, and the next queued issue starts from the synced default branch. Bare re-entry on an already delivered issue branch runs the same cleanup.

Cleanup never changes the delivery result or the exit status; a cleanup warning is not a delivery failure. A remote warning (`#N: remote branch cleanup skipped: <reason>`) does not stop the local steps. A local refusal or failure (`#N: branch cleanup skipped: <reason>`) stops the remaining steps and keeps the local branch and any uncommitted changes. The remote deletion runs first, so a later local refusal can leave a local branch whose remote copy is already gone; the merged pull request holds the same commits.

| Line | Reason code | Meaning |
|------|-------------|---------|
| remote | `remote_head_mismatch` | The remote branch no longer points at the merged head, so it is not deleted |
| remote | `remote_head_unreadable` | The remote head could not be read, so it is not deleted |
| remote | `remote_delete_refused` | The push that deletes the branch was refused, as in a Projects thread, which may push only its own branch; turn on GitHub's "Automatically delete head branches" setting, or delete it by hand |
| remote | `remote_delete_failed` | Deleting the remote branch failed |
| local | `worktree_dirty` | Changes exist outside `.nmg-sdlc/`, or the worktree status is unreadable |
| local | `local_head_mismatch` | The checked-out branch or HEAD differs from the merged head, or cannot be read |
| local | `default_branch_unreadable` | The repository default branch name could not be read |
| local | `default_checkout_failed` | Switching to the default branch failed |
| local | `pull_not_fast_forward` | `git pull --ff-only origin <default>` could not fast-forward |
| local | `local_branch_delete_failed` | The local issue branch is not at the merged head, or its deletion failed |

### Parallel delivery

Sessions for different issues do not share a checkout, do not revalidate against a default branch that is about to move, and do not compete for a version.

**Worktrees.** `/sdlc-execute #N` and `/sdlc-write-spec #N` each create, or reuse, a dedicated worktree beside the primary checkout (`<primary-parent>/<repo-name>-wt/<N>` for code and `spec-<N>` for specs, or under `NMG_SDLC_WORKTREES_DIR`). The issue's handoffs, verification records and controller lease live in that worktree's `.nmg-sdlc/`. Repository-wide state lives under the git common directory (`<git-common-dir>/nmg-sdlc/`), where every worktree and session sees it: the merge queue, the in-flight issues and the full-verification records. When steering declares a worktree `setup` command it runs in a new issue worktree (spec worktrees run neither `setup` nor `teardown`); a failed setup stops the start with `worktree_setup_failed`. On a reused issue worktree, setup runs again when the recorded setup failed, ran no command while one is now declared, or ran a different command than the one now declared. After delivery the controller deletes the remote branch, removes the worktree and its local branch, and fast-forwards the primary checkout when it can; that fast-forward is best-effort and never a failure. No step checks out the default branch in a worktree. A crashed or abandoned run leaves its worktree in place: rerun `/sdlc-execute #N` to resume it, and `/sdlc-status` lists it.

**Review first.** Verify reviews before it validates. The review reads; it does not run: it starts no project test suite, build, device or emulator run, project test or build script, or steering validation, and it judges the change against the validation results implement recorded. Evidence it finds missing or stale is a finding, not something it produces. The review must give a verdict to every row of a checklist built from the spec: each acceptance criterion, each functional requirement, each error and state path the design names, and each consumer of any identifier, job name or contract the change introduces or extends. Its finalizer refuses to write a handoff while any row is blank (`review_checklist_incomplete`), and names the blank rows. All findings go back to implement in one handoff (`review_findings`) when any of them is `blocking`, `major` or `minor`, or any row is `fail` or `partial`; only `info` notes leave a review passed, and no validation runs for a change whose review handed back. After a repair, verify re-checks the listed findings and the repair diff, and repeats the full review only when the repair touched files outside the findings' scope (`node scripts/sdlc-review-scope.mjs --issue N` prints which). When every finding is `minor` and names its files, the review worker repairs them inside those files, pushes the repair and settles the review (`node scripts/sdlc-review.mjs settle --issue N --spec specs/N-SLUG`), so the gate runs at the merging head with no second review. Settle refuses (`review_settle_refused`) a repair that changes a file no finding names, a repair that is not on the upstream branch, and a finding that is neither repaired nor deferred; a finding it defers names a follow-up issue in this repository (`--follow-up ID=URL`), and the review records it as `deferred`. The review record (`.nmg-sdlc/verification/<N>-review.json` and `.md`) and the handoff name, in `mockedEntryPoints`, any criterion whose tests mock the path the criterion is about.

**Find, then verify, and converge.** Each lens reports every defect it finds, including doubtful ones at `confidence: low`. A separate pass reads the code for each finding and either confirms it or drops it with a recorded reason, so no lead disappears silently. Each confirmed finding names its `class` (the rule it breaks, in general terms), the `sweep` that searched for its siblings, its `confidence`, and its `remedy`: `fix`, or `redesign` when the code enumerates cases (a denylist) that listing more cannot close. From round 2 each finding's `origin` says whether the repair left it `unfixed`, introduced it (`regression`), or `missed` it at the earlier head. The controller counts the review hand-backs with findings in its own run state: the fourth in a row stops the run with `review_not_converging`, naming each round's classes, and dispatches no further repair. A passed review resets the count, and a new `/sdlc-execute` run starts at 0, so nothing has to be reset by hand. The review record's `round` is informational and never decides the stop.

**Validate once.** Implement integrates the default branch and runs the pre-merge validations through the registered runner before it hands off, and repairs what fails while it holds the context. The runner carries a passed result to a later head when it was recorded at a clean ancestor for the same spec, steering and validation configuration and nothing the validation depends on changed in between: `docPaths`, the verification report, `.nmg-sdlc/` files and the version step never count, a validation depends on its `changed_paths` condition and its surfaces' `sources`, and a changed fallback path stops the carry of each validation that depends on it, since its reach shows in no diff (see Reuse across heads under Scoped selection). A carried result records `carried: { fromHeadSha, generatedAt }`. The changed paths are diffed against `origin/<base>` when the local base branch is behind it, so a stale local default branch never counts its newer commits as the change. So the gate at the head of the merge queue, which runs after the version step, normally carries what implement ran and takes seconds; `--fresh true` runs everything again. Every record carries `durationMs` for the run and for each validation that ran, and `/sdlc-execute` prints `#N: time <total> in <n> stage runs — implement 12m34s, verify:review 3m05s, ...` when an issue ends.

**Merge queue.** A branch whose review passed enters the repository's merge queue. Only the queue head integrates: the controller merges the current default branch into the branch, prepares the version, runs the pre-merge validations on that result, and merges. Every other entry waits (`#N: queued at position 2 behind #41`) and runs no validation until the head has merged or left, so each branch runs its pre-merge validations once, against the default branch it merges into. Waiting entries poll every 5 seconds. A merge conflict confined to the version artifacts (`VERSION`, `CHANGELOG.md`, and the version mirrors technical steering declares, such as `package.json`, when the branch changed a mirror only in its version) is resolved to the default branch's content, and the branch's own `[Unreleased]` changelog bullets that the default branch lacks are added back under their category (`#N: integration took origin/<base> for <files>[ and kept K branch changelog entries]`). A head whose validations fail (`queue_gate_failed`), or whose integration conflicts anywhere else (`queue_integration_conflict`), leaves the queue, reverts the version commit it prepared, and returns to implement with that evidence; the next entry proceeds. When start later reconciles such a branch with a moved default branch, it first reverts a version commit the branch still carries, and resolves version-only conflicts the same way; a content conflict there does not stop start, which hands it to implement.

**Conflicts between deliveries.** A code conflict with work already merged never goes to you. Implement resolves it so that this issue's spec and the spec of every merged issue whose work the conflict meets all still hold: `node <plugin-root>/scripts/sdlc-conflict-context.mjs --project . --issue N` names those specs from the merged-in commits that touched each conflicted file (an issue counts when its commit subject names `#M` and `specs/M-*` exists). The verify review adds an `INTEGRATED-M` row for each of them, so their acceptance criteria are checked again, and the gate runs at the merged head. An implement stage that does not resolve a conflict goes back to implement, never to a halt. Only two approved specs that cannot both hold (`spec_contradiction`, quoting both clauses) reach you, as a product decision. An entry whose controller process has died is dropped. `node scripts/sdlc-merge-queue.mjs list | position --issue N | enqueue --issue N --branch B | dequeue --issue N` reads and repairs the queue by hand. This is the plugin's own queue, not GitHub's hosted merge queue.

**Versions and the changelog.** The version is prepared at the queue head, not when implement is accepted, so two branches never claim the same version. A project that opts into changelog fragments (`changelog.fragments.dir` in `steering/manifest.json`) has each issue write one file there, `<dir>/<N>.md`, instead of editing `CHANGELOG.md`; preparing issue N's version assembles only that file into the changelog, and deletes it, in the version commit, so in-flight branches never conflict on it.

**Overlaps.** When the controller starts an issue it compares the files that issue's spec declares with those of the repository's in-flight issues and reports each overlap (`#N: overlaps in-flight #M (<branch>) on <files>`), in its output and in every supervised report, so the supervisor can sequence them.

**Clones that share no disk.** In a Claude Code cloud session (`CLAUDE_CODE_REMOTE=true`, which includes every Claude Code Projects thread), or with `NMG_SDLC_SHARED_STATE=github`, the merge lock and the in-flight records are also shared through GitHub, because each clone's git common directory is its own. Set `NMG_SDLC_SHARED_STATE=local` to turn this off. The merge lock is the ref `refs/nmg-sdlc/merge-lock`, written only through GitHub's REST API as fast-forward-only updates, so taking it is an atomic compare-and-swap: a queue head that another clone's issue holds the lock for prints `#N: waiting for merge lock held by #M` once and checks again every 30 seconds. A lease lasts 2 hours and is renewed at each stage its holder starts; an expired lease is taken over with `#N: reclaimed merge lock from #M (lease expired)`, and leaving the queue releases it. An in-flight issue carries the `sdlc:in-flight` label and one comment marked `<!-- nmg-sdlc:in-flight -->` that records its branch and declared files, so the start-stage overlap check also names issues other clones are delivering. Delivery and any stop remove the label. When GitHub refuses the lock or the in-flight record, the run prints one warning (`#N: warning: GitHub merge lock unavailable (<reasonCode>); using this clone's merge queue only`) and continues on local state. A Projects thread's session refuses the REST git-data writes the lock needs (`merge_lock_refused_by_session`), so there the lock is unavailable and two execute threads do not serialize their merges: keep overlapping issues in one thread at a time (see [Projects orchestration](#projects-orchestration)).

**Heavy jobs.** Validations marked `heavy`, a coverage command marked `heavy`, and worker commands run through `sdlc-heavy-pool.mjs` share one machine-wide, weighted pool across all projects and sessions, served fairly across projects (see [Validation tiers](#validation-tiers)).

After delivery from a worktree the cleanup lines read `#N: worktree cleanup: removed <branch> and fast-forwarded <default>`, or `#N: worktree cleanup skipped: <reason>` (`worktree_dirty` keeps a worktree that has uncommitted changes; `run_inside_worktree` keeps a worktree the run itself was started in).

### Projects orchestration

In Claude Code Projects, a coordinator conversation starts parallel threads, each a cloud session with its own clone. [`references/projects-orchestration.md`](references/projects-orchestration.md) is the playbook: one thread per issue per phase, a GitHub artifact as every handoff, ordering by blocked-by relations and overlaps, and the decisions that wait for the person.

**Scheduled tasks.** [`references/scheduled-tasks.md`](references/scheduled-tasks.md) holds prompts and triggers for Claude Code scheduled tasks: execute an issue when it is labeled `spec-created`, write the spec of a new issue up to its approval card, resume stalled deliveries every 6 hours, run `/sdlc-verify-full` nightly and the retrospective weekly. None of them approves anything on the person's behalf, and each first checks that the issue is not already in flight. The sweep uses:

```text
node <plugin-root>/scripts/sdlc-stalled.mjs --project . [--idle-hours N]
```

It lists the issues labeled `sdlc:in-flight` as `stalled` (no in-flight update, stage evidence or branch commit for more than `N` hours, default 6, and no unexpired merge-lock lease) with a `resume` command, or `active`, or `unreadable`. It only reads.

**Cloud environment setup.** A thread's container installs the project's tools from the cloud environment's setup script. Declare those commands once in steering (`cloud.setup`, and `cloud.session` for commands each session runs at its start; see `references/steering-schema.md`), and print the script with `node <plugin-root>/scripts/sdlc-cloud-setup.mjs --project .`. Without `cloud`, it uses `worktree.setup`. Paste the first script into the environment's setup script in Project settings. Repository hooks do not run in cloud sessions, so a thread runs the per-session script first itself.

A thread runs a workflow with `/sdlc-run <workflow> [arguments]`, for example `/sdlc-run draft-issue Add CSV export`, `/sdlc-run write-spec #12` or `/sdlc-run execute #12`. It renders the same workflow the typed command would, with the decision-card gate rules of [`references/projects-gates.md`](references/projects-gates.md) ahead of it: each question becomes one decision card, each plan is posted as a document and approved with one Approve, Revise or Stop card before anything is written, and only the person's own pick counts as approval. Once a spec is approved, nothing asks the person again before that issue is delivered: the coordinator starts its execute thread, and execute asks no approval or merge confirmation, only a card before a halt. No merge waits for the person: a thread merges any pull request it opened once its required checks are green, it is mergeable, and no human review requests changes. Execute keeps its turn alive with `wait --hold` instead of relying on the hooks module to resume it, asks a decision card before any halt, and keeps the thread's progress checklist at one line per stage. In a session that has plan mode and `AskUserQuestion`, `/sdlc-run` sends you to the typed command instead; in a session with no decision tool, only `execute` and a hands-off `write-spec` run.

**Hands-off spec planning.** Ask Claude to plan a spec without you, and it runs `/sdlc-run write-spec --hands-off #N` (see [`references/hands-off-planning.md`](references/hands-off-planning.md)). Claude asks no interview or approval card: it settles each open question from the issue, the approved specs it touches, steering and the repository, choosing the narrowest behavior the issue asks for where they are silent, and records every decision with its evidence in a `## Assumptions` table in `requirements.md`. The plan is still posted for you to read, and your request is the approval of that spec and of the issue's delivery. It applies only to the issues you name, only when you ask in your own words: a coordinator, a schedule, a label or steering never turns it on. A contradiction with another approved spec still comes to you as a card, and execute's review and exact-head gate are unchanged. To change a decision, ask for a spec revision.

The coordinator asks which issues are ready with:

```text
node <plugin-root>/scripts/sdlc-ready-set.mjs --project .
```

It prints JSON with `ready.spec` (open issues without `spec-created`), `ready.execute` (open `spec-created` issues with a spec directory and no open blocker, each with `specDir` and `overlaps`, the other ready issues whose specs declare the same files) and `blocked` (`spec-created` issues with `reasonCode` `dependency_blocked` or `spec_missing`). Every row carries `number`, `title` and the open `blockedBy` numbers. It reads GitHub only through the REST API, taking the repository from the `origin` remote, so it works in cloud sessions where `gh` GraphQL commands are unavailable. When GitHub cannot be read it prints `ready_set_unavailable` and exits 1.

## Verification and terminal delivery

```text
/sdlc-verify-code #42
/sdlc-open-pr #42
```

Normally execute runs these stages. Use standalone verification only on an already-implemented issue branch; use standalone delivery only when that branch has valid verification evidence. Neither command replaces the approved issue/spec or publication gates.

Verification records identity-bound deterministic results in `.nmg-sdlc/verification/42.json` and a committed `verification-report.md` in the issue spec. Missing, duplicate, unknown, failed, incomplete, stale, or improperly skipped required results cannot pass. A project that deliberately declares zero validations has complete zero-result coverage, not an invented test pass. `PR Evidence Pending` is permitted only when local obligations pass and explicitly declared PR-only evidence remains.

Delivery rechecks immutable evidence at the exact head. It uses non-force pushes and retains both required and unfiltered checks. Missing, registering, queued, or pending required/declared checks—including `BLOCKED` attributable to that incomplete CI evidence—remain in an unbounded 30-second observation loop. Explicit check failure and proven human-review, mergeability, or non-CI policy blockers take their existing remediation or failure routes. Merge occurs only after a fresh exact-head snapshot has terminal-successful checks and `CLEAN` merge readiness. Unexpected PR/head identity is a reconciliation failure, not permission to open another PR or merge a different commit.

**Delivery branches belong to the controller.** Nothing pushes to a delivery branch except the stage workers the controller starts: a session's own pull-request auto-fix, a reviewer bot's suggested commit, or a fix by hand would move the head under the controller and void the evidence the gate checked. In a Projects thread, pull-request activity on a delivery branch is information for the supervisor: the deliver stage still waits on checks with its 30-second loop, fixes bot review threads and CI failures through the controller's remediation, and stops for a person on a human review; the thread's own pull-request auto-fix never acts on it.

**Gate commit status.** When shared state is on GitHub (every Claude Code cloud session, or `NMG_SDLC_SHARED_STATE=github`), the controller also posts the pre-merge gate's state on the head it ran at as the commit status `nmg-sdlc/gate` through the REST statuses API: `pending` when the gate starts, `success` or `failure` when it finishes, and `error` when it was cut off. A refused write prints `#N: warning: gate commit status not posted (<reasonCode>)` once and delivery continues. A Projects thread's session refuses commit-status writes (`gate_status_refused_by_session`); the run then stops trying, so do not require the status on a branch whose merges come from Projects threads. To make GitHub itself refuse a merge without a green gate, add a branch ruleset on the default branch that requires the `nmg-sdlc/gate` status. Every pull request into that branch then needs it, including spec-only and hand-made ones, so add it only where all merges go through `/sdlc-execute` or give those a bypass actor. Anyone with write access can post a commit status, so this guards against accidents and stray automation, the same bar as the hooks module's merge guard, which still runs in sessions where hooks do.

**Done means:** the persisted PR is `MERGED` at the persisted expected head, the GitHub issue is `CLOSED`, the delivery handoff is passed, and local default-branch synchronization/cleanup completes. An open PR, green local tests, or a printed success sentence proves less than that.

### Live smoke when developing nmg-sdlc

This repository registers the required `repository.nmg-sdlc-smoke` provider against `Nunley-Media-Group/nmg-sdlc-smoke`. It is **not** a mandatory dependency of every consumer project; consumer gates come from their own manifests.

1. Identify the nmg-sdlc behavior being proved and the observable success/failure conditions.
2. Run normal nmg-sdlc verification; no operator setup or selection is needed. Without an explicit queue, the **verify worker** provisions the smoke issue before it runs the registered gates, as this repository's `project.smoke` steering snippet (`steering/snippets/project-smoke.md`, routed only to `worker:verify`) directs. It reuses the issue recorded in `.nmg-sdlc/smoke/provisioned.json` while that issue is open and undelivered. Otherwise it clones the smoke repository, starts an interactive `claude --plugin-dir <checkout>` session in a detached tmux session, runs the real `/sdlc-draft-issue` with the manifest's `config.provision.need` and then `/sdlc-write-spec #N`, and answers each question and plan dialog itself by reading the pane. Once N has `spec-created` and a merged `docs: approve spec for #N` PR, it ends the tmux session, removes the clone, and writes the record. The provider itself never drafts an issue or writes a spec: it delivers the recorded issue, and a missing, invalid or stale record fails with `nmg-sdlc-smoke smoke issue not provisioned`. It records linked-PR baselines and runs `/sdlc-execute` for that issue in a headless `claude -p --session-id <uuid> --plugin-dir <candidate>` session, reading the controller status from that session's result record. `tmux` is required only on machines that verify nmg-sdlc itself.

   Smoke is scoped to the change's selected surfaces. `repository.nmg-sdlc-smoke` is bound to the `draft-issue`, `write-spec`, `onboard-project`, `upgrade-project`, `steering`, `run-retro` and `execute` surfaces of this repository's manifest:
   - The verify worker first runs `sdlc-verify-steering.mjs --mode select`.
   - It drives each selected interactive command live, in tmux, against a fresh smoke clone, and records `.nmg-sdlc/smoke/surfaces/<surface>.json` with its transcript. The provider accepts a selected interactive surface only with a passed record bound to the current head.
   - A selected `execute` surface, which covers the execute workflow, the stage agents and the controller scripts, runs the one full provisioned delivery described above. A fresh issue is provisioned when `draft-issue` or `write-spec` is selected, and provisioning runs only when `execute`, `draft-issue` or `write-spec` is.
   - With no smoke surface selected, smoke passes as `surface_not_selected`.
   - `/sdlc-verify-full` runs the full-tier copies `repository.tests.full`, `repository.plugin-tests.full` and `repository.nmg-sdlc-smoke.full`, which are unscoped: the whole Jest suite, the hooks-module tests and one full provisioned delivery.
   - `repository.plugin-tests` runs `claude plugin test .` (the hooks-module tests in `hooks/register.test.ts`) before merge whenever a change touches `hooks/**`, `src/host-events.mjs`, `src/execute-host.mjs`, `src/stage-models.mjs`, `src/execute-report-cards.mjs`, `src/*.d.mts` or `tsconfig.json`.
   - The version commit delivery prepares at the queue head changes `VERSION`, `package.json`, `.claude-plugin/plugin.json` and `CHANGELOG.md`, which are `docPaths`, so a version-only change requires no surface and selects no test and no smoke surface, although `.claude-plugin/plugin.json` is also a `plugin-host` source. A change to either manifest beyond its `version` field is a fallback path, whose tests the selection call names as `steering/snippets/project-selection.md` directs.
   - Selected test ids are read from the repository root and rebased onto each test command's `cwd` when appended: a path ending in a file extension is normalized and must be a file in the repository, a directory runs the test files under it, and the selection prompt lists the repository's test files.
   - Interactive surface records are bound to the head. Under `/sdlc-execute` the version commit prepared at the queue head moves the head, so the queue-head gate re-drives every selected interactive surface live before it runs.
3. To prove specific issues instead, set `NMG_SDLC_SMOKE_ISSUES` to fresh explicit numbers with approved specs in the environment of the **nmg-sdlc controller/verification process** before launch (for example `export NMG_SDLC_SMOKE_ISSUES="65,66"`). A session that is already running does not gain environment changes retroactively. Only the enclosing provider sets its nested-execution ownership marker; do not set `NMG_SDLC_SMOKE_OWNED` to bypass verification.
4. Accept success only with this invocation's pre-merge delivery proof, an exact matching PR that was not already merged at baseline, and closed issue evidence for each queued issue. An open PR left by an earlier receipt-less attempt may be resumed. When execute stops after delivering a leading part of the queue, rerunning the same verification resumes only the undelivered remainder in the retained clone under the same invocation; delivered issues keep their original receipts and are never dispatched again. Status output is not smoke proof.

The provider keys a retained clone to the current outer verification identity and explicit queue. It reuses that invocation's pre-merge receipt and remote proof after a lost or failed controller result; it never treats nested `run.json`, a recovery ledger, status output, or an old merged PR as delivery proof. A failed attempt with no pre-merge receipt is superseded only when the plugin candidate tree or registered steering identity changes, so an unchanged failure is not replayed.

The smoke provider reads GitHub through `gh api` REST calls only: the authenticated user, the recorded issue and its timeline, its closing pull requests and the spec pull request. It uses no GraphQL and no `gh issue` or `gh pr` command, which cloud sessions refuse, so the smoke gate runs in a cloud Projects thread with the smoke repository attached. It requires the `smoke-repository` host capability, which probes `gh api repos/Nunley-Media-Group/nmg-sdlc-smoke` for push access; a host without that access runs the smoke validations as `unavailable_here`, which never passes.

Smoke is a **plugin experiment**, not a second repair backlog. Change smoke code only when it is a necessary fixture or means to prove a named nmg-sdlc change. Classify a failure before editing: repair confirmed plugin defects in nmg-sdlc; record unrelated smoke-project defects without fixing them. Stop unchanged/no-progress failures. A new attempt requires a concrete changed plugin fix or hypothesis and its expected observation—not the hope that rerunning will pass. Do not repeatedly create fresh issues, weaken assertions, recycle consumed evidence, or repair unrelated smoke code to manufacture a green gate.

## Status and troubleshooting

```text
/sdlc-status
/sdlc-status --json
```

Status is read-only: current branch/spec, verification, GitHub issue/PR state, and recommended next action. It also lists, for the repository, each in-flight issue with its stage and merge-queue position, the queue itself, and worktrees under the worktree root left by crashed or abandoned runs; and for the machine, the in-flight issues of other repositories and the heavy-job holders and waiters. The text output shows this in a `Parallel:` block, and `--json` carries it under `parallel` (`repository.worktreeRoot`, `repository.inFlight[]`, `repository.queue[]`, `repository.leftoverWorktrees[]`, `host.heavyCapacity`, `host.heavyDefaultCost`, `host.holders[]` (each with `cost` and `overrun`), `host.waiters[]` (in queue order, with `cost` and `enqueuedAt`), `host.inFlight[]`). Each `repository.inFlight[]` entry also carries `budget`: `null` unless its controller is running and its stage label has a budget, otherwise `{ expectedSeconds, thresholdSeconds, elapsedSeconds, overBudget }`, with elapsed time measured from the record's last update (see **Stage budgets** under `/sdlc-execute`). The text output does not show the budget. Inspect the exact evidence before repairing:

| Artifact | Purpose |
|---|---|
| `.nmg-sdlc/controller.lock` | Exclusive controller identity for that checkout (each issue worktree has its own) |
| `.nmg-sdlc/verification/<N>-review.json`, `<N>-review.md` | The verify review checklist: every row's verdict, the lenses, and every finding |
| `<git-common-dir>/nmg-sdlc/merge-queue.json`, `in-flight/` | The repository's merge queue and in-flight issues, shared by all worktrees |
| `<git-common-dir>/nmg-sdlc/stage-durations.json` | The stage-duration history that stage budgets are computed from, shared by all worktrees |
| `<git-common-dir>/nmg-sdlc/full-verification/<sha>.json` | Full-tier verification result per commit |
| `~/.nmg-sdlc/heavy-jobs/slot-<k>.lock`, `~/.nmg-sdlc/heavy-queue/`, `~/.nmg-sdlc/config.json` | The machine-wide heavy-job holders, the waiters' tickets and turn order, and the pool's `heavyJobCapacity`, `heavyJobDefaultCost` or legacy `heavyJobSlots` (`NMG_SDLC_HOST_STATE_DIR` relocates the directory) |
| `.nmg-sdlc/handoffs/<N>-<step>.json` | Validated stage outcome and referenced evidence |
| `.nmg-sdlc/handoffs/<N>-<step>.json.waiting` | Worker is waiting on its own background command (first line) for an expected duration (`expected-minutes: N`); the controller keeps the stage open until the subagent resumes and reports the wait as `wait_overdue` once it is older than that |
| `.nmg-sdlc/verification/<N>.json` | Deterministic gate results, coverage, and identity |
| `.nmg-sdlc/prompt-provenance/` | Recorded prompt composition |
| `specs/<N>-<slug>/verification-report.md` | Durable acceptance and verification report |

- **Commands missing or controller paths unresolved:** check in `/plugin` that `nmg-sdlc` is installed and enabled (or that the session was started with `claude --plugin-dir <checkout>`); use a fresh session with the intended version, then apply project upgrades.
- **`Run /sdlc-… in the TUI.`:** an interactive command was run in a session with neither an attached surface nor the `AskUserQuestion` tool, such as `claude -p` or an SDK client with neither; run it in a Claude Code TUI, Claude Desktop, remote-attached, or SDK-hosted session that can ask questions.
- **`steering/sdlc-models.json:` diagnostic:** `/sdlc-execute` stopped before any Git or GitHub call because the stage configuration is invalid. Fix the key and value the diagnostic names (see [Per-project stage models](#per-project-stage-models)), then rerun.
- **`steering/test-layers.json:` diagnostic or `test_layers_invalid`:** the kept-test-types file is invalid. Fix the field the diagnostic names (see [Kept test layers](#kept-test-layers)), then rerun.
- **`Warning: steering/sdlc-models.json is missing …`:** plugin default stage models are in use. Run `/sdlc-upgrade-project` to create the file or add its missing keys.
- **No eligible issue / unapproved spec:** finish issue/spec publication and inspect official blockers; do not manually apply labels as a substitute for approval.
- **Dirty tree / branch mismatch:** a dirty primary checkout is not an obstacle, because each issue runs in its own worktree. Inside an issue worktree, preserve the work and restore the correct issue context. Do not reset or stash unrelated changes automatically.
- **`NMG_SDLC_REVIEW_REFUSED`:** the verify review left a checklist row, lens, `checked` list, finding (or its class, sweep or confidence) or dropped lead unevaluated (`review_checklist_incomplete`). The output names each one; evaluate them and finalize again.
- **`review_not_converging`:** the verify review handed back findings four times in a row in this run, so the run stopped without another repair. The message names each round's defect classes. Replace the approach for each class the review reports as `missed`, fix every instance of it, add an always-check rule for the class to the project's `REVIEW.md`, then rerun `/sdlc-execute`: a new run counts from round 1.
- **Queued and not moving:** `/sdlc-status` shows the queue head. The head must merge or leave before the next entry validates; an entry whose controller has died is dropped the next time another branch enters or polls.
- **Leftover worktree:** rerun `/sdlc-execute #N` to resume it, or remove it with `node scripts/sdlc-worktree.mjs remove --branch <branch>` once its work is no longer needed.
- **Controller lease held:** check whether its owner is still active.
- **Missing handoff or stopped remediation:** inspect the worker/evidence and finish the actual failed contract. Repeating an unchanged invocation is not a repair.
- **Failed verification or smoke:** inspect the named gate and exact evidence; correct authorized plugin/project configuration or the in-scope defect, then rerun the affected proof. Respect the smoke-only boundary above.
- **Contribution gate failure:** supply the missing correlated issue/spec, exact changed-path, steering, verification-command/outcome, or guide evidence. Do not bypass the gate.
- **Human review, credentials, or external evidence unavailable:** record the exact missing prerequisite; automation cannot grant that authority.

## All public commands

| Command | Use |
|---|---|
| `/sdlc-onboard-project` | Initialize a new consumer or reconcile a brownfield project |
| `/sdlc-upgrade-project` | Audit and propose approved migrations in an existing consumer |
| `/sdlc-steering [prompt]` | Plan and apply registered context and verification policy |
| `/sdlc-draft-issue [need]` | Investigate and create a groomed issue |
| `/sdlc-write-spec [#N]` | Select an issue or publish its approved four-file specification |
| `/sdlc-execute [--check-in-seconds N] [#N …]`, `/sdlc-execute --result` | Run/resume the complete automated delivery queue under Opus supervision, in the TUI or headless under `claude -p` (branch-first ordinary resume); `--result` prints a headless run's recorded result |
| `/sdlc-status [--json]` | Inspect lifecycle state without mutation |
| `/sdlc-board` | Open the delivery board pane beside the chat: each in-flight issue with its stage, queue position, time since its last update, controller state, heavy-job holders (with their cost) and heavy-job waits, then leftover worktrees, redrawn every 3 seconds while open. A surface that cannot place the pane prints the same rows as text; it starts no model turn |
| `/sdlc-verify-code #N` | Verify an already-implemented issue branch |
| `/sdlc-open-pr #N` | Deliver an already-verified issue branch through merge and closure |
| `/sdlc-verify-full [REF]`, `/sdlc-verify-full check --action NAME --commit REF` | Run the full-tier validations against a ref (the remote default branch when omitted) and record the result per commit, or answer whether a commit is full-green for a steering-named action |
| `/sdlc-run-retro` | Interactive retrospective from defect specs into project learnings |
| `/sdlc-run <workflow> [arguments]` | Run `draft-issue`, `write-spec`, `execute`, `onboard-project`, `upgrade-project`, `steering` or `run-retro` from a session without plan mode, such as a Projects thread, with decision cards as its gates; `write-spec --hands-off #N` plans a spec without asking you, when you ask for that |

`start-issue`, `write-code`, `simplify`, and `address-pr-comments` are internal workflow stages/guidance, not additional public slash commands. Interactive commands and `/sdlc-execute` are registered by the hooks module `hooks/register.ts`; the other automated commands and `/sdlc-run` are the plugin command files in `commands/`. Workflow bundles are rendered from the plugin's `workflows/` directory.

## Versioning and contribution gates

`VERSION` is the source of truth. Delivery synchronizes the version mirrors declared by the project's registered technical steering, not an assumed language-specific manifest. JSON/TOML mirrors use declared field paths; text mirrors require an unambiguous locator. In this repository the mirrors are `package.json` and `.claude-plugin/plugin.json`.

| Issue label | Default bump |
|---|---|
| `bug` | Patch |
| `enhancement` | Minor |
| Unmatched | Minor |

A major bump requires `**Version bump**: major` in approved requirements/design. An issue declaring `BREAKING` without that authorization fails closed. `[Unreleased]` changelog entries roll into the release heading during delivery.

Delivery also requires `CHANGELOG.md` with a `## [Unreleased]` heading. Onboarding creates it when absent, and `/sdlc-upgrade-project` proposes creating it for an onboarded project that lacks it. If `VERSION`, `CHANGELOG.md`, or that heading is missing, `prepare-version` fails with `version_artifact_missing` before it changes any file, and `/sdlc-execute` prints the reason with a summary naming what is missing.

The managed contribution gate correlates the current issue, singular spec identity, affected paths, steering alignment, verification evidence, and guide discoverability. Its documented reduced-evidence exceptions have path-validated predicates; they do not waive project CI or human review. Superseded rewrite-only behavior may use the explicit repository-rewrite contract, never a fabricated issue owner.

This repository's merge evidence is its registered gate. Implement and the gate run the selected tests, the repository contract tests, the kept-layer check, plugin-surface validation, current-spec validation, the skill-inventory audit when skill or reference text changes and, at the gate, the version check (see [A trusted gate](#a-trusted-gate)). CI keeps only the contribution gate and the post-merge marketplace sync. That sync records each release in `Nunley-Media-Group/nmg-plugins` through a merged pull request, so claude.ai accounts sync it automatically. Local tests prove the source checkout; a fresh installed session proves installed discovery; actual consumer delivery proves smoke behavior. Keep those evidence layers separate.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for issue/spec ownership, steering, implementation, verification, and exact-head contribution delivery.

## License

MIT. See [LICENSE](LICENSE).
