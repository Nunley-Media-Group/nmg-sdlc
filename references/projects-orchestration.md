# Projects Orchestration

**Consumed by**: a Claude Code Projects coordinator, or any session that delegates nmg-sdlc work to parallel sessions.

A Claude Code project has one coordinator conversation that starts threads. Each thread is its own cloud session with a fresh clone, its own branch and its own context. This reference describes how to split nmg-sdlc work across those threads so that every gate still belongs to the person and every handoff survives the thread.

## One thread per issue per phase

Start one thread for one issue in one phase. A thread never picks a second issue, and never runs two phases of the same issue unless the person asks.

| Phase | Thread runs | Starts when | Hands back |
|-------|-------------|-------------|------------|
| Draft | `/sdlc-run draft-issue <need>` | The person states a need | The created issue numbers and their blocked-by edges |
| Spec | `/sdlc-run write-spec #N`, or `/sdlc-run write-spec --hands-off #N` when the person asked for that issue's spec to be planned without them | The issue is in `ready.spec` | The merged spec PR and the `spec-created` label |
| Execute | `/sdlc-run execute #N` | The issue is in `ready.execute`; start it without asking the person | `#N: MERGED and CLOSED` with the closing report, or `/sdlc-execute stopped: <diagnosis>` |
| Project setup | `/sdlc-run onboard-project`, `upgrade-project`, `steering` or `run-retro` | The person asks | The merged steering or setup PR |

A thread's model cannot type the hooks-registered `/sdlc-*` commands, so the coordinator tells each thread to run the `/sdlc-run` form above. Its gates are decision cards (`references/projects-gates.md`).

**Delivery branches belong to the controller.** Nothing pushes to a delivery branch except the stage workers the controller starts: a session's own pull-request auto-fix, a reviewer bot's suggested commit, or a fix by hand would move the head under the controller and void the evidence the gate checked. A thread that watches a delivery pull request turns off its default auto-fix for it and leaves CI failures and bot reviews to the deliver stage; a human review that asks for changes goes to the person as a decision.

A thread's handoff is always a GitHub artifact (an issue, a label, a merged PR, a PR comment) plus its final reply. Nothing a later thread needs may live only in the thread's container: the container can be reclaimed, and `.nmg-sdlc/` is git-ignored.

## The ready set

Before starting spec or execute threads, run from a clone of the repository:

```text
node <plugin-root>/scripts/sdlc-ready-set.mjs --project .
```

It reads GitHub through its REST API only and prints:

- `ready.spec`: open issues without `spec-created`. Each can get a spec thread now.
- `ready.execute`: open `spec-created` issues with a spec directory and no open blocker. Each row lists `overlaps`, the other ready issues whose specs declare the same files.
- `blocked`: `spec-created` issues that cannot run yet, with `reasonCode` `dependency_blocked` (with the open `blockedBy` numbers) or `spec_missing`.

A non-zero exit with `ready_set_unavailable` means GitHub could not be read. Do not guess a ready set; report the failure.

## Ordering

- **Blockers.** GitHub's official blocked-by relation is the only sequencing authority. Start an execute thread only for an issue in `ready.execute`. When a thread reports `MERGED and CLOSED`, run the ready set again: issues it blocked may now be ready.
- **Overlaps.** Two ready issues that overlap would edit the same files. Run the lower-numbered one first and start the other after it merges, unless the person asks for both at once.
- **Specs in parallel.** Spec threads publish only inside `specs/{N}-{slug}/`, so any number can run at once.
- **Merges.** Each execute thread merges through its own controller. Keep at most one execute thread per set of overlapping issues.

## What a thread cannot write

A thread's session may push only its own branch and refuses some GitHub REST writes, whatever the token allows. nmg-sdlc names each refusal and carries on:

- **Merge lock.** The lock's git-data writes are refused (`merge_lock_refused_by_session`), so execute threads do not serialize their merges through GitHub. Keep at most one execute thread per set of overlapping issues; each controller still integrates the latest default branch before its gate.
- **Gate commit status.** `nmg-sdlc/gate` cannot be posted (`gate_status_refused_by_session`). Do not require it in a branch ruleset for a branch that threads merge into.
- **Merged branch cleanup.** Deleting the delivered issue branch is refused (`remote_delete_refused`). Turn on GitHub's "Automatically delete head branches" repository setting so merged branches go away without it.
- **GraphQL.** `gh` porcelain that needs GraphQL is refused; nmg-sdlc's scripts answer it from the REST API, and `gh auth status` may call a working token invalid.

A thread loads nmg-sdlc from the person's claude.ai account at the version synced when the thread started. A release made during a thread reaches only threads started after it.

## Decisions only the person makes

A coordinator or another thread never approves on the person's behalf. These decisions wait for the person, in the thread that raised them:

- the plan approval of `/sdlc-draft-issue`, `/sdlc-write-spec`, onboard, upgrade, steering and retro, except a spec the person asked to have planned hands-off;
- an `/sdlc-execute` `halt`: a credential or login, a product decision the spec cannot settle, spending money, or an action on shared or production systems;
- a steering change, such as a new validation, surface or coverage command;
- two approved specs that cannot both hold (`spec_contradiction`).

**Code conflicts are never the person's decision.** When parallel deliveries edit the same files, the one that merges second resolves the conflict in its own implement stage so that its spec and the merged issues' specs all hold, and its review and gate check both again. Do not ask the person about a conflict, and do not hold a thread back only to avoid one: overlap ordering saves repair work, it is not a safety rule.

Relay the decision to the person and attach their own answer when passing it back; a coordinator's paraphrase is not approval.

**Hands-off planning only when the person asks.** When the person's own message asks Claude to plan an issue's spec without asking them, start its spec thread with `/sdlc-run write-spec --hands-off #N` and attach that message. The thread decides each question itself, records it under `## Assumptions` in the spec, and publishes without an approval card: the person's request is the approval of that spec and of the issue's delivery. It covers only the issues that message names. Never add `--hands-off` on your own judgment, from a label, a schedule or an earlier request; a contradiction between approved specs still comes to the person as a card.

**An approved spec is approval to deliver.** The person's Approve on an issue's spec plan is their standing approval for implementing that issue and merging its delivery pull request through the exact-head gate. Do not ask them again: when the spec publication merges and the issue reaches `ready.execute`, start its execute thread (blockers and overlaps still order it), and the execute thread asks nothing before it implements or merges. A changed spec gets a new approval through `/sdlc-write-spec`; a delivery that needs a decision the spec cannot settle reaches the person as a `halt`.

**Merging is never the person's decision.** Do not ask the person to approve a merge. A delivery pull request merges through the exact-head gate. Any other pull request a thread opens, such as a steering or setup PR or a change outside nmg-sdlc's delivery, is merged by that thread once its required checks are green, it has no merge conflict, and no human review requests changes; a human review that requests changes goes to the person as a decision instead.

## Verification

Projects changes where verification runs, never what it requires. The exact-head pre-merge gate stays the merge authority, and full-green verification stays the only merge route.

- **Review inside the execute thread.** The verify stage's review already runs as a separate worker with fresh context, so it is the independent reviewer. Do not start a second thread to review the same change: the handoff loses context and costs a full thread.
- **Full tier on a schedule.** Run `/sdlc-verify-full` on the default branch as a scheduled cloud task (for example nightly; `references/scheduled-tasks.md` has the template, with the stalled-delivery sweep and the event-driven spec and execute tasks) instead of waiting for someone to ask. A run that does not pass lists `sinceLastGreen`; start a thread for the first commit it names.
- **Decisions as cards.** Only an execute `halt` or a selection escalation that needs a steering change reaches the person, as a decision card in the thread that raised it. Every routine report is decided automatically.
- **CI is a backstop.** Do not move gate validations into CI to gain parallelism; the trusted gate is the evidence the merge relies on.

## What to remember

Save to project memory only what a later thread would otherwise ask the person again, such as where long runs go or a standing preference about overlaps. Issue state, spec content and delivery results stay on GitHub.
