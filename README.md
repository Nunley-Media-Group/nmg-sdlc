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

Interactive commands run in the Claude Code **TUI**, in Claude Desktop, in remote-attached sessions, and in SDK-hosted sessions that can ask you questions (the `AskUserQuestion` tool is available), because each of those provides the plan mode and questions they need. Only a session with neither an attached surface nor `AskUserQuestion` refuses: under `claude -p` or the Agent SDK with no client they print `Run /<command> in the TUI.` and exit 2. `/sdlc-execute` runs in a TUI session or headless under `claude -p`, and its controller runs from a plain terminal too (see [Execute the approved work](#execute-the-approved-work)). A session without plan mode that offers decision cards, such as a Claude Code Projects thread, runs the interactive commands and `/sdlc-execute` through `/sdlc-run <workflow> [arguments]`, with decision cards as its gates (see [Projects orchestration](#projects-orchestration)).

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

A delivery runs on a snapshot of the plugin version it started on (see [Plugin version during a delivery](#plugin-version-during-a-delivery)), so an update never changes a delivery in flight. Before verifying a development candidate against a consumer project, start the controller from that exact candidate; check `/plugin` to see which installation is active and avoid having an older installed copy and the checkout enabled at once.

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
- **Review inside the delivery.** The controller's review worker reviews the change with fresh context, in parallel with the gate, so it is the independent reviewer; no second thread reviews the same change.
- **The exact-head gate decides the merge.** The pre-merge validations run on the exact head that merges, and full-green verification is the only merge route. CI is a backstop, not a substitute for the gate.
- **Scheduled tasks.** Templates in [`references/scheduled-tasks.md`](references/scheduled-tasks.md) run `/sdlc-verify-full` on the default branch nightly, resume stopped deliveries, start specs and executes from GitHub labels, and run the retrospective weekly. None approves anything for you.
- **Parallel deliveries are separate controllers.** Each issue runs under its own controller, and only the merge is serialized, by the repository's merge lock. Each thread has its own clone, so threads do not share that lock: the controller always merges the latest default branch in and re-runs the gate before it merges, so a delivery that lands second is checked against the first.
- **Code conflicts never reach you.** When parallel deliveries edit the same files, the one that merges second resolves the conflict so that its own spec and the specs of the merged work it meets all still hold, and the review and gate check them again. Only two approved specs that cannot both hold (`spec_contradiction`) are your decision.
- **Heavy jobs share one fair pool per machine.** Heavy validations from every project and session on one machine run through a weighted pool that serves projects in turn, so one project's suite cannot starve another's (see [Validation tiers](#validation-tiers)). It matters most when runs go to your own computer.
- **Releases reach threads by account sync.** With **Sync automatically** on, each release is synced to your account without a manual step. A thread uses the version synced when it started, so a release made during a thread reaches only threads started after it.

**Known limits in threads.** A thread's session refuses some writes, whatever the token allows; nmg-sdlc names each refusal and carries on:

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

No suggestion is shown when the status run fails, times out, or prints unreadable output, when its next action needs a manual repair, after a turn that ran no `/sdlc-*` command, in a headless session (no attached surface and no `AskUserQuestion` tool), or while the prompt box holds text. A suggestion read for a turn is dropped when a later model request has started. A suggestion that is not made shows nothing: there is no toast, notice or log line.

### Abandoned-run notice at session start

When a session starts in a repository that has `code` runs whose controller is not running (a crashed or closed session left them mid-delivery), the plugin runs the status script with `--json` in the background and shows one toast with a clause for each such issue, in ascending order, such as `NMG SDLC: #684 stopped at verify (controller not running); /sdlc-execute #684 resumes it.` The lowest issue's `/sdlc-execute #N` is suggested in the prompt box: press Tab to take it, and nothing runs until you submit it. Runs that a live controller holds, and spec runs, are not offered. Startup does not wait for the check. A headless session (no attached surface and no `AskUserQuestion` tool) runs no status script, and a status run that fails or prints unreadable output shows nothing.

### Issue-number autocomplete

Type `#` after `/sdlc-execute ` or `/sdlc-write-spec ` and the prompt box offers the issues that command can take, each as `#N` with its title, filtered by the digits you have typed. `/sdlc-execute` offers the issues it can run, the list `sdlc-execute.mjs list-specified` returns. `/sdlc-write-spec` offers the open issues without the `spec-created` label, the list `publish-approved-spec.mjs missing-spec-created` returns. Both lists load in the background when a session with a surface starts. An ask that finds a list at least 5 minutes old starts one background reload, and the box answers from the list it already holds without waiting for GitHub. Nothing is offered until a list has loaded: a helper that fails or has not answered yet adds nothing, and the box behaves as it does without autocomplete. A headless session (no attached surface and no `AskUserQuestion` tool) loads neither list.

### Issue link actions

In Claude Desktop, right-click a link to an issue of this repository, `https://github.com/<owner>/<repo>/issues/N`, and the menu adds three rows: `Execute #N`, `Write spec #N` and `Status`. Picking a row fills the prompt box with `/sdlc-execute #N`, `/sdlc-write-spec #N` or `/sdlc-status` and submits nothing, so you press Enter to run it. The repository is the one your session's `origin` remote names, in its HTTPS, `git@github.com:` or `ssh://` form. Links to pull requests, to other repositories and to other sites add no rows, and neither does a session whose `origin` is missing or not on GitHub. The plugin reads `origin` once per session, on the first menu opened on a link. The terminal does not raise this menu: type the command there, as before.

### Automated commands and the delivery controller

`/sdlc-execute` is registered by the hooks module like the interactive commands, so it runs as plain `/sdlc-execute`. It renders its workflow and submits it as your prompt without entering plan mode. The session it runs in only starts the controller in the background and reports its result: it makes no delivery decision, so it runs on any model.

The controller is `node <plugin-root>/scripts/sdlc-execute.mjs #N [#M ...]`, a plain Node process that needs no hooks module and no host session. It runs the same way from `/sdlc-execute`, from a terminal, from a scheduled task or from CI. Each issue gets its own controller, so several issues deliver at once; only the final merge is serialized.

`/sdlc-status`, `/sdlc-verify-code`, `/sdlc-open-pr`, and `/sdlc-verify-full` are plugin command files (`commands/*.md`). They expand in the TUI and under `claude -p`, and they never call `AskUserQuestion` or `ExitPlanMode`. `/sdlc-verify-code #N` runs the controller with `--from review --until review` on a branch you implemented yourself; `/sdlc-open-pr #N` runs it with `--from deliver`.

The controller's workers are `claude -p` sessions: one implement session per issue, which every repair resumes, and one review session per review. They get their model and effort from `steering/sdlc-models.json` (see [Per-project stage models](#per-project-stage-models)) and the permission mode from `NMG_SDLC_WORKER_PERMISSION_MODE` (`default`, `acceptEdits`, `auto`, `dontAsk` or `bypassPermissions`; any other value falls back to `auto`). Workers inherit your Claude Code settings and permission rules, so a stricter mode can stop a worker at a permission prompt.

### Merge guard

A session with the plugin loaded cannot run `gh pr merge` while any check on the pull request is failing, cancelled or pending, required or not, or while its checks cannot be read. Before a Bash command runs, the hooks module reads the checks of each `gh pr merge` in it with `gh pr checks` and denies the call when a check is not green, naming each such check and its bucket. It also denies the call when the checks cannot be read, naming the pull request and the lookup error. A pull request whose checks all pass or are skipped, or that has no checks, merges as written. Commands that do not merge are not looked up, and the controller merges through the REST API with the exact head it checked, so the guard does not apply to it. The lookup runs in the directory an earlier `cd` in the same command names, otherwise in the session's working directory. A number or a merge without a target is therefore resolved against that directory's repository and branch, a `-R`/`--repo` value names the repository whatever the directory, and a pull request URL names its own. No session setting overrides the guard.

### Models

Every step runs on the Claude Code model suited to its workload, and your session model is never changed. Controller workers run on the model and effort that `steering/sdlc-models.json` sets for their role. The four command files declare `model`, and `effort` when set, in their frontmatter. For the six interactive commands, the hooks module rewrites the model of each main-loop request, including the turns the plugin submits for the command, such as the write-spec Continue prompt. Subagent requests and the effort setting of those commands are left alone.

| Step | Model | Effort |
|------|-------|--------|
| implement worker | `implement.model` in `steering/sdlc-models.json` (default `sonnet`) | `implement.effort` (default `high`) |
| review worker | `verify.model` in `steering/sdlc-models.json` (default `opus`) | `verify.effort` (default `medium`) |
| repair (the implement session resumed with proven defects, a red gate, a CI failure or a conflict) | `repair.model` in `steering/sdlc-models.json` (default `opus`) | `repair.effort` (default `default`, no flag) |
| `/sdlc-execute` session | your session model | your setting |
| `/sdlc-status` | `haiku` | default |
| `/sdlc-verify-full` | `haiku` | default |
| `/sdlc-open-pr` | `haiku` | `xhigh` |
| `/sdlc-verify-code` | `opus` | default |
| `/sdlc-draft-issue`, `/sdlc-write-spec`, `/sdlc-onboard-project`, `/sdlc-upgrade-project`, `/sdlc-steering`, `/sdlc-run-retro` | `opus` | default |

An optional `review` entry overrides `verify` for the review worker. Start and deliver are scripts, so they run on no model. A hooks-registered command's model holds until you submit your own prompt or slash command (from the composer or Remote Control) or change the session model. The aliases always resolve to the current model of each tier. The command models and efforts are fixed by the plugin, and "default" effort is your Claude Code effort setting.

### Per-project stage models

The model and effort of each controller worker come from the committed project file `steering/sdlc-models.json`. `/sdlc-onboard-project` creates it with the plugin defaults. `/sdlc-upgrade-project` creates it when it is absent, adds only the missing keys to a valid file, and offers to drop the legacy `start` and `deliver` entries. It also offers to move an entry that still holds an earlier plugin default (such as `implement` `haiku`/`xhigh` or `opus`/`medium`, or `verify` `opus`/`high`) to the current default, and changes it only when you approve. It never changes a value the project chose itself. The file is project-owned and is not registered in `steering/manifest.json`.

```json
{
  "version": 1,
  "implement": { "model": "sonnet", "effort": "high" },
  "verify": { "model": "opus", "effort": "medium" },
  "repair": { "model": "opus", "effort": "default" }
}
```

An optional `review` entry overrides `verify` for the review worker. `start` and `deliver` are legacy keys from 4.x: a file that still holds them is validated and the entries are ignored, because those stages are scripts now.

Effort `default` passes no `--effort` flag, so the worker keeps your Claude Code effort setting. The other efforts are `low`, `medium`, `high`, `xhigh`, and `max`.

A model may be a Claude alias (`haiku`, `sonnet`, `opus`, `fable`, `opusplan`, `best`, or `sonnet[1m]`, `opus[1m]`, `fable[1m]`), a `claude-*` id, or a `provider/model` id such as nmg-router's `opencode-go/kimi-k3.1-pro`. A `provider/model` id is passed to `claude --model` verbatim. nmg-sdlc never checks whether it is logged in or available.

The controller validates the file before any Git or GitHub call. Invalid JSON, an unknown top-level or entry key, a model in none of the accepted forms, or an effort outside the list above stops the run with exit status 2. The diagnostic names `steering/sdlc-models.json`, the key, and the value. An absent file, or a valid file that lacks some keys, uses the plugin default for each missing key. The controller then prints one warning per invocation that the file is missing or incomplete and that `/sdlc-upgrade-project` creates or completes it. The file never changes the models of slash commands.

### Review instructions

`/sdlc-onboard-project` and `/sdlc-upgrade-project` write a root `REVIEW.md` from a template that names no language or framework. The template holds the review-only rules: what counts as an Important finding (a defect that breaks behaviour), what not to report (`specs/`, `.nmg-sdlc/` and the version bookkeeping delivery writes), a cap on nits, and what to always check. The command fills the template's marked places from the project's own steering, validation registry and `CLAUDE.md`, which adds the project's own exclusions to what not to report (for example its generated files, lockfiles and what the registered validations already catch), and shows the full text in the plan. Plan mode writes nothing; after you approve, the command writes that text to `.nmg-sdlc/plans/REVIEW.md`, checks it, and writes `REVIEW.md` only when the check passes: a file that still holds a placeholder, lacks a required section or managed rule, exceeds 150,000 bytes or links to more than 64 places is refused, and `REVIEW.md` is left as it was. Claude Code's `/code-review` and GitHub Code Review read it, and every verify lens follows it. Edit it to fit the project. A managed rule counts only when its marker (`<!-- nmg-sdlc:rule every-instance -->`, `<!-- nmg-sdlc:rule evidence -->`) stands on a line of its own with the template's rule text under it. An existing `REVIEW.md` is never overwritten: `/sdlc-upgrade-project` replaces only an unedited earlier template, and only if it is still unedited at the moment of the write, and never edits a customized file. For a customized file it lists suggestions for you to apply: each missing managed rule with its exact template text, and each sentence an earlier template shipped that the file still holds ("plus N similar"), with its line. Fenced code and inline code are not read, and section headings match in any case. A write lands whole or not at all. `node <plugin-root>/scripts/sdlc-review-md.mjs ensure --from <hydrated-file> --root .` writes a checked file by hand; `detect` and `check --file` report and check the rest.

### Runtime state

The plugin keeps per-checkout runtime state in `.nmg-sdlc/` at the project root: `handoffs/`, `verification/`, `prompt-provenance/` and `plans/`. Onboarding and upgrade add `.nmg-sdlc/` to `.gitignore`. These files are evidence, never commit material.

Repository-wide state lives under the git common directory, in `<git-common-dir>/nmg-sdlc/`, so every worktree of the repository shares it:

| Path | What it holds |
|---|---|
| `runs/<N>.json` | The issue's run record: stage, branch, worktree, pull request, head, review rounds and repairs. A rerun of `/sdlc-execute #N` resumes from it. |
| `runs/<N>-stop.json` | The report of the issue's last stop: stage, reason, evidence and the command that resumes it |
| `merge.held.json`, `run-<N>.held.json` | The merge lock (held only while merging) and the per-issue run lock |
| `test-map-record.held.json`, `test-map-record.json` | The lock held while the first test map is recorded, and that run's outcome |
| `ledger/<N>.json` | Where the delivery's time went, by stage run, dispatch reason and wait (`sdlc-status --times`) |
| `test-map.json`, `test-results.json` | Which files each test depends on, and each test's last result with a digest of those files (see [Scoped selection](#scoped-selection)) |
| `full-verification/<sha>.json` | Full-tier verification result per commit |

The machine-wide heavy-job pool and the plugin snapshots live under `~/.nmg-sdlc/`.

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
- `ci_only_checks`: a workflow triggered by `pull_request`, `pull_request_target` or `merge_group` runs a check (a `run:` step that is not setup) that no registered `builtin.command` validation runs. The managed contribution gate is never listed, and neither is a step that cannot run on any of those triggers the workflow names, because its job's `if:` or its own is false for each of them (a deploy job with `if: github.event_name != 'pull_request'`, for example).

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
| `validations[]` | Required/optional deterministic gates and applicability conditions, with an optional `tier`, `heavy` marker, `exclusive` resource name, `concurrent` marker, `selection: true` opt-in and `fallbackPaths` (see [Validation tiers](#validation-tiers)); the top-level `selection` and `surfaces` keys turn on [scoped selection](#scoped-selection) |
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
| `"exclusive": "devices"` | The validation needs a machine-wide resource that one run uses at a time, such as a set of test devices. Before its command starts, the gate waits for the resource of that name, so gates of parallel deliveries run the validation one after the other, first come first served. The wait is outside the command and the heavy-job pool, and in a gate the controller runs it has no deadline; a dead holder is reclaimed. The implement worker's own run never waits: a busy resource leaves the validation for the controller's gate (`left_for_verify`). The lock and the waiters' tickets are in `~/.nmg-sdlc/exclusive/<name>/`. On a `selection: true` validation it needs `afterCoverage: true` |
| `"requires": ["tmux"]` | Host capabilities the validation needs: `hooks`, `tmux`, `docker`, or a name the top-level `capabilities` map gives a probe command. On a host that lacks one, the validation runs nothing and is recorded as `unavailable_here`, which never passes: the gate stays incomplete and `/sdlc-verify-full` lists it apart from failures. In a Projects thread the session then asks whether to run it on your own computer |
| `"concurrent": true` | Flagged validations run side by side, so a batch takes about as long as its slowest member; an unflagged validation runs alone, after every running validation has finished. A failure does not cancel the others, a heavy one still waits for pool capacity, a validation that has not started when the gate is cut off is recorded as incomplete, and results stay in manifest order |
| `"selection": true` | On a `change`-tier `builtin.command` validation, in a manifest with a top-level `selection`: run only the tests the gate selects for the change (see [Scoped selection](#scoped-selection)) |
| `"fallbackPaths"` | On the same kind of validation: globs of build, dependency, harness or configuration files whose reach no diff shows. A change to one runs the validation's whole command |

```json
{
  "id": "repository.tests", "provider": "builtin.command", "required": true, "tier": "change", "heavy": true,
  "when": { "kind": "always" },
  "config": { "program": "pytest", "args": [], "cwd": ".", "env": [] },
  "selection": true
}
```

Each result in `.nmg-sdlc/verification/<N>.json` records `tier`, `selection` (`{ provider, reason, fallbackPath, selectedCount }`) and, for a heavy validation, `heavy` (`{ slot, waitedMs }`, plus `cost` when the validation declared one), and for one that declares `exclusive`, `exclusive` (`{ name, waitedMs }`).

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

The gate selects tests from the changed paths alone, with no model call: the same change always selects the same tests, and the gate prints why each one runs. A test is selected when:

- it is itself a changed test file (`test_changed`);
- the repository's test map records that it depends on a changed path (`depends_on: <path>`);
- a steering rule maps a changed path to it (`rule: <glob>`), from `selection.rules: [{ "paths": [...], "tests": [...], "validation": "<id>" }]` in the manifest, for dependencies coverage cannot see, such as a test that reads a fixture or a device run;
- a changed path the map does not know yet, a new file, is placed **before any test runs** (`new_file: <path>`): the tests the implement handoff names for the checklist rows that file satisfies, and the tests that reference the file by path or module name. The placement is written to the map at once, and the run's own coverage replaces it.

A suite runs whole only when a changed path matches `fallbackPaths` (build, dependency or test-runner configuration), when no test map has been recorded for the repository yet, or when a changed source file is reached by no recorded, named or referencing test. That last case is reported as `unmapped`, because it usually means code was added without a test. A change whose every path is in `docPaths` selects nothing.

**The test map.** `<git-common-dir>/nmg-sdlc/test-map.json` says which files each test depends on: the files its recorded coverage touched, the files it read, and its own file. It is written from the coverage the gate's own test run records, through the per-test `coverage` command in `steering/test-coverage.json`, so no test runs twice to produce it. Every worktree of the repository shares it. A repository that has a coverage command and no map yet (a project just upgraded, for example) gets its first map from the controller: before it starts the implement worker it runs the coverage command once over the whole suite, with no time limit, and records the map from the report. That run holds a repository-wide lock, so controllers started together wait for it and use its map instead of each running the whole suite; a run that gives no readable report stops them with `test_map_failed`. `test-results.json` beside it keeps each test's last result with a digest of the content of every file it depends on, so after a repair or a merge of the default branch only the tests whose dependencies changed run again; the rest are reported as reused.

- Validations with `selection: true` run only the selected tests. A validation named in a surface's `validations` runs only when one of its surfaces' `sources` matches a changed path, and otherwise passes as `surface_not_selected`.
- Project providers receive `changedPaths` and the selection.
- An opted-in validation that declares `afterCoverage: true` (a device run, whose tests the coverage command does not report) starts at once, side by side with the coverage run, with the selected tests; a failing coverage run still fails the gate, and the device result is kept for reuse.
- A coverage command that exits non-zero, times out, overflows its report cap or cannot start fails as `coverage_failed`, and leaves `.nmg-sdlc/verification/<N>/coverage-command.log` with its status and the ends of its output.

Before any validation runs, the gate prints its selection on stderr: each selected test with its reasons, each reused test, and, for a whole run, why. A manifest that registers no validation records a `no_validation_registered` warning in the gate artifact without failing the gate. A project gets the most precise selection by declaring a per-test `coverage` command whose report names each test's `file`, `lines` and `reads`, by using test ids that include the test file's path (`tests/app.test.js`, not a bare test name), and by listing its toolchain files (lockfile, test-runner configuration, setup files) in `fallbackPaths`. The full rules are in `references/steering-schema.md`.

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
├── feature.gherkin
├── design.md        (only when the change spans more than one component, or you ask)
└── tasks.md         (likewise)
```

The amount of spec follows the size of the change. A feature keeps a person-approved spec in its own pull request, as above. An issue labelled `bug`, `small` or `size:small` gets one file, `specs/{N}-{slug}/spec.md` (the reproduction or goal, the acceptance criteria as scenarios, and the tests that will prove them), written by `/sdlc-execute` as the first commit on the implementation branch: there is no spec pull request, and `/sdlc-write-spec #N` asks nothing and enters no plan mode for it, answering with the command to run instead. The bare `/sdlc-write-spec` picker does not offer those issues. Execute, the review checklist and the contribution gate accept both shapes and report which one they found.

Every file declares singular `**Issue**: #42` and `**Status**: Draft` or `**Status**: Approved`, plus date and author. The directory's leading number must match. Defects also identify their related capability spec. Commit specs with their feature branches.

`specs/` is the current working-tree BDD archive. Load the active package first and only relevant neighbors. Superseded contracts remain in Git history. Legacy `feature-*`, `bug-*`, `epic-*`, and `.codex/specs/` layouts are upgrade inputs, not new-write formats. There is no epic type, cumulative issue-ownership manifest, or synthetic issue number for unowned rewrite behavior.

`**File(s)**:` is optional outcome-planning metadata. When present, use canonical repository-relative paths as backtick-quoted entries (for example, `` `src/auth.ts` ``), separate multiple entries with commas or semicolons, and use only bounded repository-relative directory or glob entries. A glob must start with a non-magic prefix such as `` `tests/generated/**/*.mjs` ``; repository-wide patterns such as `` `*` ``, `` `**` ``, and `` `**/*` `` are invalid. An optional parenthetical operation note may follow an entry. Canonical declarations remain useful to contribution evidence and `/sdlc-upgrade-project` hint normalization, but missing, incomplete, near-miss, duplicate, or malformed File(s) never blocks implement/fix executability.

Execute implement uses outcome mutation policy. Workers may publish any repository-relative path required by Acceptance unless `validPublicationPath` rejects it, it is one of the current spec's Approved inputs, or it is under `specs/`. `.nmg-sdlc/`, URL-like, absolute, backslash, parent-traversal, and other invalid publication paths remain denied. Verify stays closed to the current verification report; deliver keeps its explicit version and PR-evidence artifact lists.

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
/sdlc-execute
```

`/sdlc-execute #N [#M ...]` starts one controller per issue in the background and reports each result when it finishes. Bare on a branch named `N-<slug>`, it resumes that issue. Bare anywhere else, it offers the issues that are ready (`sdlc-execute.mjs list-specified`: open issues labelled `spec-created`, plus open `bug`, `small` and `size:small` issues, which need no spec PR) as a multi-select.

The controller is the same outside Claude Code:

```text
node <plugin-root>/scripts/sdlc-execute.mjs #N [#M ...]
node <plugin-root>/scripts/sdlc-execute.mjs #N --from review [--until review]
node <plugin-root>/scripts/sdlc-execute.mjs #N --from deliver
node <plugin-root>/scripts/sdlc-execute.mjs #N --dry-run
```

### What a delivery does

1. **Start (a script).** Checks the issue's spec and dependencies, creates the issue branch in its own worktree from the remote default branch (or reuses it), and takes the per-issue run lock. A feature needs an approved spec (`spec-created`, `requirements.md` and `feature.gherkin`). A `bug`, `small` or `size:small` issue needs none: implement writes a one-file `spec.md` on the implementation branch.
2. **Implement (one `claude -p` session).** When the repository has no test map yet, the controller first records it (see [Scoped selection](#scoped-selection)). The session then maps every acceptance criterion, makes the change, proves it with the tests the gate's selection names for it, commits, pushes, and writes a handoff with a complete checklist and a passing gate record at its head. The controller checks that handoff itself and sends the session back up to three times when it is incomplete.
3. **Review and gate, in parallel on the same head.** The review worker (the `architecture-reviewer` agent) completes a checklist of every acceptance criterion, requirement and changed consumer through its lenses. A finding blocks only with proof: a failing test, a command and its output, or the acceptance criterion it breaks. Every other finding is non-blocking: the controller files them together as one `Follow-ups from #N` issue and links it from the pull request. The pre-merge gate runs the registered validations on the selected tests at the same time.
4. **Repair, once.** Proven defects and gate failures go back to the implement session (resumed, so it keeps its context). The second review is a re-check: it confirms each blocking finding is fixed and reviews only the repair diff. A finding still open after the re-check is shipped as a follow-up when the gate passes and the finding is a test, and stops the run as `review_not_converged` otherwise. There is no third round.
5. **Deliver (a script, under the merge lock).** Takes the repository's merge lock, merges the default branch in, refuses commits of another open issue (`foreign_unmerged_work`) and open blockers, re-runs the gate only when the merge changed something, pushes, opens or updates the pull request, and waits for its checks (polling every 20 seconds, up to an hour). GitHub creates checks some seconds after a push, so no head is green for the first 2 minutes of the wait: the controller keeps polling and never merges sooner, even when the checks it can already see have passed. When no check run or status has appeared by then it merges, logging that no checks ran. A check suite that is not completed counts as pending. With no check run, a GitHub Actions suite is a queued workflow run and holds the merge until it completes, while another app's suite holds it only for 2 minutes from when it first appears, since an installed app that never reports leaves its suite queued. Every page of the checks, reviews and review comments is read, and checks that cannot be read never permit the merge: the wait goes on and ends as `github_unreadable` after the hour when most reads failed, or at once when waiting cannot change the answer (HTTP 401, 404, a 403 that is no rate limit), naming the endpoint and the error. Checks still pending at the hour stop the run as `checks_failed`, naming them. A failing check (a workflow that failed before it created a job included) or a bot's review thread goes back to implement as a repair, each thread once, with the lock released while it repairs. A person's comment on the head, or a latest review that requests changes, stops the run as `human_review`. A green head is squash-merged at exactly the head that was checked, then the issue is closed, the remote branch deleted, the worktree removed and the primary checkout fast-forwarded.

A conflict with work already merged never comes to you: implement resolves it honouring this issue's spec and the specs of the merged work, and the gate runs again. At most four repairs from outside implement (review, gate, CI, bot threads and conflicts together) run before the delivery stops as `repairs_exhausted`.

### Stops and resume

Every stop writes one report, `<git-common-dir>/nmg-sdlc/runs/<N>-stop.json`, and prints it as one line: `#N stopped at <stage>: <reasonCode>: <summary>`, with the evidence path and the command that resumes it. `/sdlc-status` and `/sdlc-board` list it. Running the same command again resumes from the branch, the pull request and the run record: a stage that already passed at the current head is not run again.

| Reason | What it means |
|--------|---------------|
| `spec_missing`, `spec_not_approved` | A feature issue has no approved spec: run `/sdlc-write-spec #N` |
| `implement_failed`, `implement_checklist_incomplete`, `implement_gate_missing` | Implement did not hand off a complete checklist with a passing gate at its head after three tries |
| `test_map_failed` | The repository had no test map and the whole-suite coverage run that records it gave no readable report (evidence: `.nmg-sdlc/verification/test-map.log` in the issue's worktree) |
| `gate_failed`, `repairs_exhausted` | The gate stayed red through the repairs the controller allows |
| `review_not_converged` | A proven defect was still there after the review and its re-check |
| `merge_conflict`, `foreign_unmerged_work`, `dependency_blocked` | Integration needs a person |
| `checks_failed`, `human_review`, `merge_refused` | The merge did not happen: a check stayed pending for an hour (the stop names it), a person reviewed, or branch protection blocked it |
| `plugin_version_changed` | The plugin snapshot the delivery started on is gone and the installed plugin's run format differs |
| `issue_running` | Another controller already runs this issue |
| `start_failed`, `review_failed`, `github_unreadable` | The start script or the review worker could not finish, or GitHub could not be read: fix the cause and run the same command again |

### Plugin version during a delivery

A delivery runs on the plugin version it started on. At a fresh start the controller copies the plugin to `~/.nmg-sdlc/plugin-snapshots/<version>-<digest>/` and runs the rest of the delivery from that copy, so a plugin update mid-delivery changes nothing for it. The update takes effect when the next issue starts.

### Parallel delivery

Each issue runs in its own worktree under its own controller, so several `/sdlc-execute` and `/sdlc-write-spec` sessions can run at once in one repository, and the checkout you run the command in is never switched or stashed. Two steps are serialized, each by a lock under the git common directory (`<git-common-dir>/nmg-sdlc/`): worktree creation, by a lock held only while one worktree is created (a start waits up to 60 seconds for it), and the merge, by the merge lock, which is held only from "merge the default branch in" to "merge the pull request". A holder that has died loses either lock to the next taker without a person. Heavy validations from every project on the machine share the heavy-job pool (see [Scoped selection](#scoped-selection)).

**Worktrees.** `/sdlc-execute #N` and `/sdlc-write-spec #N` each create, or reuse, a dedicated worktree beside the primary checkout (`<primary-parent>/<repo-name>-wt/<N>` for code and `spec-<N>` for specs, or under `NMG_SDLC_WORKTREES_DIR`). An issue branch that exists on `origin` and has no upstream configuration gets `origin/<branch>` as its upstream, on creation and on reuse; a branch that already has an upstream keeps it. The issue's handoffs and verification records live in that worktree's `.nmg-sdlc/`. Repository-wide state lives under the git common directory (`<git-common-dir>/nmg-sdlc/`), where every worktree and session sees it: the run records and stop reports, the worktree-creation lock, the merge lock, the time ledger, the test map and the full-verification records. When steering declares a worktree `setup` command it runs in a new issue worktree (spec worktrees run neither `setup` nor `teardown`); a failed setup stops the start with `worktree_setup_failed`. On a reused issue worktree, setup runs again when the recorded setup failed, ran no command while one is now declared, or ran a different command than the one now declared. After delivery the controller deletes the remote branch, removes the worktree and its local branch, and fast-forwards the primary checkout when it can; that fast-forward is best-effort and never a failure. No step checks out the default branch in a worktree. A crashed or abandoned run leaves its worktree in place: rerun `/sdlc-execute #N` to resume it, and `/sdlc-status` lists it.

**Delivery branches belong to the controller.** Nothing pushes to a delivery branch except the stage workers the controller starts: a session's own pull-request auto-fix, a reviewer bot's suggested commit, or a fix by hand would move the head under the controller and void the evidence the gate checked. The controller handles the pull request's activity itself: it fixes bot review threads and CI failures through a repair, and it stops for a person's review.

### Where the time goes

The controller records each delivery's time in `<git-common-dir>/nmg-sdlc/ledger/<N>.json`: every stage run with its dispatch reason (first, review findings, gate failure, CI, conflict, resume), model and effort, and the seconds spent in validations, coverage, heavy-pool waits, merge-lock waits and check waits. `node <plugin-root>/scripts/sdlc-status.mjs --project . --times [--last N]` summarizes the last deliveries. The ledger is a record only: a write that fails prints one warning and never changes a result.

### Projects orchestration

In Claude Code Projects, a coordinator conversation starts parallel threads, each a cloud session with its own clone. [`references/projects-orchestration.md`](references/projects-orchestration.md) is the playbook: one thread per issue per phase, a GitHub artifact as every handoff, ordering by blocked-by relations and overlaps, and the decisions that wait for the person.

**Scheduled tasks.** [`references/scheduled-tasks.md`](references/scheduled-tasks.md) holds prompts and triggers for Claude Code scheduled tasks: execute an issue when it is labeled `spec-created`, write the spec of a new issue up to its approval card, resume stopped deliveries every 6 hours, run `/sdlc-verify-full` nightly and the retrospective weekly. None of them approves anything on the person's behalf, and each first checks that the issue is not already running. The sweep reads `node <plugin-root>/scripts/sdlc-status.mjs --project . --json`, whose `runs` list each issue with a run record, whether its controller is running, and its last stop report with the command that resumes it. It only reads.

**Cloud environment setup.** A thread's container installs the project's tools from the cloud environment's setup script. Declare those commands once in steering (`cloud.setup`, and `cloud.session` for commands each session runs at its start; see `references/steering-schema.md`), and print the script with `node <plugin-root>/scripts/sdlc-cloud-setup.mjs --project .`. Without `cloud`, it uses `worktree.setup`. Paste the first script into the environment's setup script in Project settings. Repository hooks do not run in cloud sessions, so a thread runs the per-session script first itself.

A thread runs a workflow with `/sdlc-run <workflow> [arguments]`, for example `/sdlc-run draft-issue Add CSV export`, `/sdlc-run write-spec #12` or `/sdlc-run execute #12`. It renders the same workflow the typed command would, with the decision-card gate rules of [`references/projects-gates.md`](references/projects-gates.md) ahead of it: each question becomes one decision card, each plan is posted as a document and approved with one Approve, Revise or Stop card before anything is written, and only the person's own pick counts as approval. Once a spec is approved, nothing asks the person again before that issue is delivered: the coordinator starts its execute thread, and execute asks no approval or merge confirmation, only a card before a halt. No merge waits for the person: a thread merges any pull request it opened once its required checks are green, it is mergeable, and no human review requests changes. Execute starts the headless controller and reports its result; a stop is posted as a decision card with its reason and resume command. In a session that has plan mode and `AskUserQuestion`, `/sdlc-run` sends you to the typed command instead; in a session with no decision tool, only `execute` and a hands-off `write-spec` run.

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

Normally `/sdlc-execute` runs both. `/sdlc-verify-code #N` reviews and gates a branch you implemented yourself (the controller with `--from review --until review`) and stops once both pass; `/sdlc-open-pr #N` delivers a branch whose review and gate already passed (`--from deliver`). Neither replaces the approved issue and spec.

The gate records identity-bound results in `.nmg-sdlc/verification/<N>.json`. Missing, duplicate, unknown, failed, incomplete, stale, or improperly skipped required results cannot pass. A project that deliberately declares zero validations has complete zero-result coverage, not an invented test pass. The verification report is written to `.nmg-sdlc/verification/<N>-report.md` and is the body of the pull request; it is not committed to the spec.

Delivery merges only at the exact head the gate passed and the checks ran on, with a squash merge through the REST API that names that head. Pending checks are polled every 20 seconds for up to an hour, and no head merges in the first 2 minutes of the wait, while GitHub may still be creating its checks; a failing check or a bot's review thread is repaired; a person's review stops the run. The CI checks are a backstop: the exact-head gate is the merge evidence.

**Done means:** the pull request is `MERGED` at the head the gate passed, the GitHub issue is `CLOSED`, and the branch and worktree are cleaned up. An open pull request, green local tests, or a printed success sentence proves less than that.

### Live smoke when developing nmg-sdlc

This repository registers the full-tier `repository.headless-smoke.full` validation against `Nunley-Media-Group/nmg-sdlc-smoke`; consumer projects never depend on it. It runs `node scripts/smoke-headless.mjs --repository Nunley-Media-Group/nmg-sdlc-smoke`, which clones the smoke repository into a temporary directory, files a new `small` fixture issue (so its spec is one file written on the implementation branch), and delivers it with `node scripts/sdlc-execute.mjs #N`, with no hooks module and no host session. It passes when the controller exits 0, the pull request is merged, the issue is closed, and the run record and the time ledger record the delivery. `--issue N` delivers an existing issue instead, and `--keep` keeps the clone. It runs under `/sdlc-verify-full`, not on every change.

Smoke is a **plugin experiment**, not a second repair backlog. Change smoke code only when it is a necessary fixture or means to prove a named nmg-sdlc change. Classify a failure before editing: repair confirmed plugin defects in nmg-sdlc; record unrelated smoke-project defects without fixing them. A new attempt requires a concrete changed plugin fix or hypothesis and its expected observation, not the hope that rerunning will pass.

## Status and troubleshooting

```text
/sdlc-status
/sdlc-status --json
node <plugin-root>/scripts/sdlc-status.mjs --project . --times [--last N]
```

Status is read-only: the current branch and spec, verification, GitHub issue and pull request state, and the recommended next action. It also lists each issue with a run record, its stage, whether its controller is running, the merge-lock holder, and the last stop report with the command that resumes it, plus the machine's heavy-job holders and waiters. `--times` reports where delivery time goes, from the time ledger. Inspect the exact evidence before repairing:

| Artifact | Purpose |
|---|---|
| `<git-common-dir>/nmg-sdlc/runs/<N>.json`, `<N>-stop.json` | The run record and the last stop report |
| `<git-common-dir>/nmg-sdlc/merge.held.json`, `run-<N>.held.json` | The merge lock and the per-issue run lock |
| `<git-common-dir>/nmg-sdlc/ledger/<N>.json` | Where the delivery's time went |
| `<git-common-dir>/nmg-sdlc/test-map.json`, `test-results.json` | The test map and the per-test results the selection reuses |
| `<git-common-dir>/nmg-sdlc/full-verification/<sha>.json` | Full-tier verification result per commit |
| `~/.nmg-sdlc/heavy-jobs/`, `~/.nmg-sdlc/heavy-queue/`, `~/.nmg-sdlc/config.json` | The machine-wide heavy-job holders, the waiters' tickets, and the pool's `heavyJobCapacity`, `heavyJobDefaultCost` or legacy `heavyJobSlots` (`NMG_SDLC_HOST_STATE_DIR` relocates the directory) |
| `~/.nmg-sdlc/exclusive/<name>/` | The holder (`holder.lock`) and the waiters' tickets of the exclusive resource `<name>` that a validation declares with `"exclusive"` |
| `~/.nmg-sdlc/plugin-snapshots/` | The plugin versions running deliveries started on |
| `.nmg-sdlc/handoffs/<N>-implement.json`, `<N>-review.json` | The implement and review handoffs |
| `.nmg-sdlc/verification/<N>.json`, `<N>-review.json`, `<N>-report.md` | Gate results, the review checklist, and the verification report |

- **Commands missing or controller paths unresolved:** check in `/plugin` that `nmg-sdlc` is installed and enabled (or that the session was started with `claude --plugin-dir <checkout>`); use a fresh session with the intended version, then apply project upgrades.
- **`Run /sdlc-… in the TUI.`:** an interactive command was run in a session with neither an attached surface nor the `AskUserQuestion` tool, such as `claude -p`; run it in a Claude Code TUI, Claude Desktop, remote-attached, or SDK-hosted session that can ask questions.
- **`steering/sdlc-models.json:` diagnostic:** the controller stopped before any Git or GitHub call because the model configuration is invalid. Fix the key and value the diagnostic names (see [Per-project stage models](#per-project-stage-models)), then rerun.
- **`Warning: steering/sdlc-models.json is missing …`:** plugin default models are in use. Run `/sdlc-upgrade-project` to create the file or add its missing keys.
- **`steering/test-layers.json:` diagnostic or `test_layers_invalid`:** the kept-test-types file is invalid. Fix the field the diagnostic names (see [Kept test layers](#kept-test-layers)), then rerun.
- **A stopped delivery:** read its stop line or `runs/<N>-stop.json`, fix the cause it names, and run the resume command it prints. Repeating an unchanged invocation is not a repair.
- **`unmapped` in the gate's selection:** a changed source file is reached by no test. Add a test for it, or a `selection.rules` entry when its test reaches it in a way coverage cannot see.
- **Dirty tree / branch mismatch:** a dirty primary checkout is not an obstacle, because each issue runs in its own worktree. Do not reset or stash unrelated changes.
- **Waiting for the merge lock:** another issue is merging. A holder that has died loses the lock to the next taker on its own.
- **Leftover worktree:** rerun `/sdlc-execute #N` to resume it, or remove it with `node scripts/sdlc-worktree.mjs remove --branch <branch>` once its work is no longer needed.
- **Contribution gate failure:** supply the missing correlated issue, spec, changelog fragment, steering or verification evidence. Do not bypass the gate.
- **Human review, credentials, or external evidence unavailable:** record the exact missing prerequisite; automation cannot grant that authority.

## All public commands

| Command | Use |
|---|---|
| `/sdlc-onboard-project` | Initialize a new consumer or reconcile a brownfield project |
| `/sdlc-upgrade-project` | Audit and propose approved migrations in an existing consumer |
| `/sdlc-steering [prompt]` | Plan and apply registered context and verification policy |
| `/sdlc-draft-issue [need]` | Investigate and create a groomed issue |
| `/sdlc-write-spec [#N]` | Select an issue and publish its approved specification |
| `/sdlc-execute [#N …]` | Deliver approved issues with the headless controller, one controller per issue, in the background; bare on an issue branch it resumes that issue |
| `/sdlc-status [--json]` | Inspect lifecycle state without mutation |
| `/sdlc-board` | Open the delivery board pane beside the chat: each issue with a run record, its stage, time since its last update, whether its controller is running, the merge-lock holder, heavy-job holds and waits, and the last stop with its resume command, redrawn every 3 seconds while open. A surface that cannot place the pane prints the same rows as text; it starts no model turn |
| `/sdlc-verify-code #N` | Review and gate an already-implemented issue branch |
| `/sdlc-open-pr #N` | Deliver an already-verified issue branch through merge and closure |
| `/sdlc-verify-full [REF]`, `/sdlc-verify-full check --action NAME --commit REF` | Run the full-tier validations against a ref (the remote default branch when omitted) and record the result per commit, or answer whether a commit is full-green for a steering-named action |
| `/sdlc-run-retro` | Interactive retrospective from defect specs into project learnings |
| `/sdlc-run <workflow> [arguments]` | Run `draft-issue`, `write-spec`, `execute`, `onboard-project`, `upgrade-project`, `steering` or `run-retro` from a session without plan mode, such as a Projects thread, with decision cards as its gates; `write-spec --hands-off #N` plans a spec without asking you, when you ask for that |

Interactive commands, `/sdlc-execute` and `/sdlc-board` are registered by the hooks module `hooks/register.ts`; the other automated commands and `/sdlc-run` are the plugin command files in `commands/`. Workflow bundles are rendered from the plugin's `workflows/` directory.

## Versioning and contribution gates

Issue branches never touch the version or the changelog. Each delivery adds a changelog fragment, `changes/<N>.md` (the directory is `changelog.fragments.dir` in the manifest, default `changes`): bullets that end with `(#N)`, with an optional first line `<!-- kind: major|minor|patch -->`. Releases are separate, so parallel deliveries never conflict on `VERSION` or `CHANGELOG.md`:

```text
node <plugin-root>/scripts/sdlc-release.mjs [--dry-run] [--push] [--date YYYY-MM-DD]
```

The release assembles every fragment into a new `CHANGELOG.md` section, computes the bump from the highest kind, updates `VERSION` and the version mirrors declared in the project's technical steering, removes the fragments, and commits `chore: release vX.Y.Z` with a tag on the default branch. A fragment without a kind line takes it from the issue's labels:

| Issue label | Bump |
|---|---|
| `breaking` | Major |
| `bug` | Patch |
| Anything else | Minor |

`VERSION` is the source of truth. JSON/TOML mirrors use declared field paths; text mirrors require an unambiguous locator. In this repository the mirrors are `package.json` and `.claude-plugin/plugin.json`.

The managed contribution gate correlates the current issue, singular spec identity, affected paths, changelog fragment, steering alignment, verification evidence, and guide discoverability. A fragment counts as documentation, and only a `chore: release vX.Y.Z` pull request may change `VERSION` or `CHANGELOG.md`. Its documented reduced-evidence exceptions have path-validated predicates; they do not waive project CI or human review. Superseded rewrite-only behavior may use the explicit repository-rewrite contract, never a fabricated issue owner.

This repository's merge evidence is its registered gate. Implement and the gate run the selected tests, the repository contract tests, the kept-layer check, plugin-surface validation, current-spec validation and the skill-inventory audit when skill or reference text changes (see [A trusted gate](#a-trusted-gate)). CI keeps only the contribution gate and the post-merge marketplace sync. That sync records each release in `Nunley-Media-Group/nmg-plugins` through a merged pull request, so claude.ai accounts sync it automatically. Local tests prove the source checkout; a fresh installed session proves installed discovery; the headless smoke proves real delivery. Keep those evidence layers separate.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for issue/spec ownership, steering, implementation, verification, and exact-head contribution delivery.

## License

MIT. See [LICENSE](LICENSE).
