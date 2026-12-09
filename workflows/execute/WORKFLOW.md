---
name: execute
description: "Supervise automated delivery for approved, spec-created issues from an Opus session. Branch-first: bare on issue branch selects/resumes it immediately; explicit #N uses start-issue worker when necessary then implement/verify/deliver. On non-issue bare offers picker. Four stages only (start if nec, implement, verify, deliver). The session inspects every stage and check-in report and answers it: accept, prompt the live worker, re-dispatch with guidance, or halt. Ordinary resume from live branch content and verification evidence. Use when the user says execute, ship specified issues, /sdlc-execute, or passes issue numbers. Do NOT use to draft issues or write specs."
---

# Execute

Supervising orchestrator. Runs in the main Claude Code session on the session's Opus or Fable model (the hooks module refuses any other model before this workflow starts). Delegates all work to stage workers. The hooks module starts each stage as a background subagent, not through this session's `Agent` tool, so this session never runs a stage itself. A deterministic controller owns routing, each issue's worktree and lease, the merge queue, publication checks, version preparation and the full-green gate. This session is its judgment: it reads what each worker did and decides what happens next. Full-green verification is the only merge route, and no decision can bypass it.

Never edit product code, specs, or any other tracked repository file, implement tasks, open PRs, commit, or push in this session, or bypass branch protection or required checks (including while remediating). Those belong to the workers and the controller; doing them here would bypass the evidence the gate checks.

## Stage workers

The hooks module runs each stage as a background subagent named `nmg-sdlc:execute-<entry>`. Its system prompt is the body of the matching agent file, without frontmatter:

| Stage | Entry | Agent file |
|-------|-------|------------|
| start | `execute-start` | `agents/starter.md` |
| implement | `execute-implement` | `agents/spec-implementer.md` |
| verify | `execute-verify` | `agents/architecture-reviewer.md` |
| deliver | `execute-deliver` | `agents/deliverer.md` |

Only the stage workers push to an issue branch. Nothing pushes to a delivery branch except the stage workers the controller starts: a session's own pull-request auto-fix, a reviewer bot's suggested commit, or a fix by hand would move the head under the controller and void the evidence the gate checked. Never push to it from this session, and never let a session's pull-request auto-fix act on it.

A `redispatch` decision uses the `repair` entry (`nmg-sdlc:execute-repair`) with the same agent file as the stage it re-runs, except in the verify review phase: a redispatched review keeps the `review` entry and runs as `nmg-sdlc:execute-verify`, so a re-review is never held to a lower effort than the first. The controller sends each worker the full inlined workflow as its spawn prompt, so the agent file only sets the worker's role and handoff contract. The stage's model and effort come from `steering/sdlc-models.json`, and its permission mode from `NMG_SDLC_WORKER_PERMISSION_MODE` (default `auto`).

## Start

Trim `$ARGUMENTS`. The argument hint is `[--check-in-seconds N] [#N ...]`:

- `--check-in-seconds N` sets the check-in interval in whole seconds, from 1 to 86400. The default is 300. Accept it at most once.
- `--retain-worker` is removed. Any other flag, and any token that is not an issue number, is a usage error. On a usage error, print `Usage: /sdlc-execute [--check-in-seconds N] [#N ...]` and stop with no mutation and no `goal` or `supervise` call.
- Remaining tokens are issue numbers, written `#N`.

`/sdlc-execute --result` is not a run. The hooks module answers it from the recorded result, so it never reaches this workflow. See **Headless runs**.

Controller paths (`<plugin-root>/scripts/...`) name the installed nmg-sdlc plugin: the rendered workflow materializes them, and the nmg-sdlc hooks module materializes them in `Bash` commands, so invoke controllers exactly as written.

- With issue tokens, follow **Set the goal** with every trimmed token.
- Bare on a branch that `parseIssueBranch` recognizes (`N-*`), follow **Set the goal** with no issue tokens; the controller selects that issue and resumes it from live evidence.
- Bare on a non-issue branch, follow **Select specified issues** below.

Every `supervise`, `decide` and `wait` call returns within nine minutes, inside the `Bash` tool timeout, so run them in the foreground. `supervise` first prints `NMG_SDLC_EXECUTE_SESSION: <uuid>`. Keep that session id for every later `wait` and `decide`. After it, each call prints exactly one of:

| Output | Meaning | Next |
|--------|---------|------|
| `NMG_SDLC_EXECUTE_REPORT: session S seq N (...)` + JSON + `decide` commands | A stage worker settled (stage report), or a running stage is at a check-in (check-in report) | Inspect it, then run one `decide` command |
| `NMG_SDLC_EXECUTE_WORKER: {"issue","stage","agentId"}` | A stage subagent is running and no report is pending | End your turn. See **Subagent turns** |
| `NMG_SDLC_EXECUTE_RUNNING: session S ...` | No new report yet; the controller is still working | Run the printed `wait --session S` command |
| Anything else | The controller finished; its stdout and stderr are passed through | Report it. If the exit came from a transient or remediable condition (for example `pr_evidence_unavailable` or `execute_session_unknown`), apply the safe remediation under **Safe actions** and rerun `supervise` from the project root, which resumes from live evidence. Otherwise stop with its exit code |

The controller validates `steering/sdlc-models.json` before it calls Git, GitHub, or any stage worker. When that file is absent or lacks keys, a finished controller's output starts with one `Warning: steering/sdlc-models.json …` line. Pass it through with the rest of the output: it means plugin defaults are in use, not a failure, and it does not change the exit code. When the controller exits 2 with stderr beginning `steering/sdlc-models.json:`, the stage configuration is invalid. Stop and print that line, which names the file, the key, and the value, so the person can fix that key. This session never edits the file. `steering/test-layers.json` is checked the same way, with no defaults warning: an exit 2 with stderr beginning `steering/test-layers.json:`, or a run that stops with `test_layers_invalid: steering/test-layers.json: …` because the issue worktree's copy is invalid, names the file and the offending field. Stop and print that line; this session never edits that file either.

Right after `#N: MERGED and CLOSED`, a finished controller's stdout carries that issue's closing report: one `#N: ACk <title> — <evidence>` line per acceptance criterion, `#N: validations not run: ...`, `#N: open related issues: ...`, and `#N: closing report: <part> could not be read` for a source it could not read. The issue's `#N: time ...` timing line follows. Pass these lines through and repeat them in your reply: they are the person's summary of what was proven and what remains open. An unreadable part is not a delivery failure and does not change the exit code.

A finished controller's stdout may also include post-delivery cleanup lines after `#N: MERGED and CLOSED`: `#N: branch cleanup: deleted <branch> and fast-forwarded <default>` on success, or a warning `#N: branch cleanup skipped: <reasonCode>` or `#N: remote branch cleanup skipped: <reasonCode>`. Pass these lines through with the rest of the output. A cleanup warning is not a delivery failure: it does not change the exit code or the delivery result, so do not rerun, repair, or halt because of it. Do not clean up the branch or the default checkout by hand; the controller owns that step.

## Parallel delivery

Several `/sdlc-execute` and `/sdlc-write-spec` sessions may run at once in one repository, and on one machine across repositories.

- **Worktrees.** Each issue is worked in its own git worktree, created or reused by the start stage from the remote default branch. The checkout this session runs in is never switched to an issue branch and need not be clean. Only a checkout that is already on the issue's branch is used in place. Handoffs, verification records and the controller lease live in that worktree's `.nmg-sdlc/`; the session directory stays in this checkout. A report's `checkout` and artifact paths are relative to the issue's worktree. A crashed or abandoned run leaves its worktree: rerun `supervise` to resume it, and `/sdlc-status` lists it.
- **Verify is two dispatches.** The first is the review: it runs no validation and hands every finding back at once (`review_findings`) whenever one is `blocking` or `major`. A review whose findings are all `minor` and name their files is repaired in place by the same worker and settled, with no second review. After a passed review (`#N: review passed`) or a settled one (`#N: minor review findings repaired in place; review not repeated`, printed with the gate step) the branch enters the repository's merge queue, and the second dispatch, the gate, runs the pre-merge validations once.
- **Implement validates before it hands off.** The implement worker integrates the default branch and runs the pre-merge validations through the registered runner, repairing what fails while it holds the context. The gate at the head of the merge queue goes through the same runner and carries each result that still holds for the head delivery merges (only the version step, documentation or paths the validation does not depend on changed since), so a change is normally validated once. A repair that implement makes inside the files of a `minor` review finding is not reviewed again (`#N: minor review findings repaired inside their files; review not repeated`). An in-place repair that does not settle goes back to implement with `review_findings`, as any other hand-back does.
- **Where the time went.** When an issue ends, the controller prints `#N: time <total> in <n> stage runs — implement 12m34s, verify:review 3m05s, ...`, and `.nmg-sdlc/verification/N.json` records `durationMs` for the run and for each validation that ran. Include that line and the slowest validations when you report an issue's outcome.
- **Merge queue.** Only the queue head integrates: the controller merges the current default branch into the branch, prepares the version, dispatches the gate and then delivery. A branch that is not the head waits (`#N: queued at position P behind #M`) and runs nothing until the head has merged or left; it checks its position every 5 seconds. A merge conflict confined to the version artifacts (`VERSION`, `CHANGELOG.md`, and steering-declared version mirrors changed only in their version) is resolved to the default branch's content, and the branch's own `[Unreleased]` bullets that the default branch lacks are added back under their category (`#N: integration took origin/<base> for <files>[ and kept K branch changelog entries]`). A head whose gate fails (`queue_gate_failed`), or whose integration conflicts in any other file (`queue_integration_conflict`), leaves the queue, gives up the version it prepared, and goes back to implement with that evidence; the next entry proceeds. Do not try to move a branch up the queue or validate it early. `node "<plugin-root>/scripts/sdlc-merge-queue.mjs" list` and `position --issue N` show the queue; its `enqueue --issue N --branch B` and `dequeue --issue N` are for repair by hand only.
- **Gate preview.** Once the queue head has integrated the default branch and prepared its version, and before it dispatches the gate, the controller asks the verification runner what the gate will run. It prints `#N: gate will run: <ids>` followed by ` — <id>: <reason>; …` for each applicable validation, then `#N: warning: gate runs no validations` when nothing runs and nothing is carried. A gate that carries every result previews as `#N: gate will run: nothing — <id>: carried: passed at <sha>, …` with no warning. The preview runs no validation, writes no gate artifact and changes no selection, and each head is previewed once per invocation. When the preview is unavailable the controller prints `#N: gate preview unavailable: <reasonCode>` and dispatches the gate as usual. The gate's stage report carries `gatePreview` (`headSha`, `validations` with each `id`, `reason`, `runs` and `carried`, `selected`, `empty`, `carriedFrom`), and carries no `gatePreview` when the preview was unavailable. A preview decides nothing, so never `halt` or `redispatch` because of it. Pass the empty-gate line on to the person in your reply, with the gate's result: a gate that runs nothing is worth the person's attention. The gate never runs a whole suite: every test it runs is one the selection call named.
- **Merge conflicts.** A conflict with work already merged (`queue_integration_conflict`, or a start that defers its conflicts to implement) is resolved by implement so that this issue's spec and the merged issues' specs all hold, then reviewed (`INTEGRATED-M` rows) and gated at the merged head. Never halt or ask the person about one: an implement stage that does not resolve it is sent back to implement by the controller, and you `redispatch` it with guidance when it repeats. Only a handoff with `reasonCode: "spec_contradiction"`, which quotes two approved clauses that cannot both hold, is a product decision for the person.
- **Overlaps.** At start the controller compares the spec's declared files with those of the repository's in-flight issues. A report's `overlaps` field and the `#N: overlaps in-flight #M (<branch>) on <files>` line name them. Overlap is not a failure: use it to sequence. When two issues will edit the same files, prefer letting the earlier one merge first, and `halt` the later one only when working both at once would plainly waste a repair cycle.
- **Clones without a shared disk.** In a cloud session the merge lock and in-flight records are shared through GitHub. `#N: waiting for merge lock held by #M` means another clone's issue is merging: it is not a stalled run, so `continue` it and never try to take the lock by hand. `#N: reclaimed merge lock from #M (lease expired)` and `#N: warning: GitHub merge lock unavailable (...)` are informational. In a Projects thread the session refuses the lock's writes (`merge_lock_refused_by_session`) and the gate commit status (`gate_status_refused_by_session`), and `remote_delete_refused` leaves the merged branch on GitHub: report them, never work around them.
- **Heavy jobs.** Validations that steering marks `heavy` share a machine-wide pool, so a gate may wait for capacity; the verification record shows how long (`heavy.waitedMs`), and `/sdlc-status` lists the waiters in queue order. A long wait there is not a stalled worker.

After delivery from a worktree the cleanup lines read `#N: worktree cleanup: removed <branch>[ and fast-forwarded <default>]`, or `#N: worktree cleanup skipped: <reason>`. The fast-forward of the primary checkout is best-effort and never a failure.

## Subagent turns

A stage subagent runs in the background while this session waits. Do not poll it, and do not call `wait` in a loop.

1. When `supervise`, `wait` or `decide` prints `NMG_SDLC_EXECUTE_WORKER`, end your turn with no further tool call. The hooks module resumes this session when the subagent hands back or a check-in notice arrives.
2. A stage hand-back means run `wait --session <id> --after <seq>` with the session id and sequence it gives you. A check-in notice prints the exact command, reading `nmg-sdlc /sdlc-execute report <seq> is waiting. Run: ... wait --session <id> --after <after>`. Run that command as printed.
   In a headless run, the hooks module blocks this turn's end with a hold notice instead, reading `nmg-sdlc /sdlc-execute is still running in this headless session, so it must not end yet. Run: ... wait --session <id> --after <after> --hold`. Run that command as printed, in the foreground: it keeps the session alive while the worker runs and returns with the next report, the controller's result, or a running notice.
3. Read the output as in the table above. A stage report or check-in report waits for one `decide`.

## Set the goal

Every path reaches this section once its issue set is resolved, before any `supervise` call. The hooks module refuses `supervise` until the run's `/goal` is set. Supervision therefore never runs without a goal that names the whole queue, and that goal can be judged from the conversation alone.

1. Run `node "<plugin-root>/scripts/sdlc-execute.mjs" goal` with the issue tokens the run supervises: the trimmed explicit tokens, the resolved numbers in order, or no tokens on a bare issue branch. Add `--check-in-seconds N` when it is present in `$ARGUMENTS`.
2. If its JSON has `"ok": false`, print its `reasonCode` and stop without calling `supervise`. The helper reports `goal_issues_unresolved` when a bare run is not on an issue branch.
3. Otherwise end your turn with no further action. Do not run `/goal` yourself: the hooks module sets it after this turn ends, and the goal's own turn starts supervision.
4. In the goal's turn, run the command in the `supervise` field of that JSON, character for character. It already carries the issue tokens, any `--check-in-seconds N`, and a `--session <uuid>` chosen for this run. Running it as printed matters: the hooks module then has nothing to add to the command, so the call that was reviewed is the call that runs. A `supervise` typed without `--session` still works, but the hooks module adds a session id to it, and in auto mode the changed call is refused once and must be issued again as quoted. Then supervise its reports as below.
5. A `supervise` call refused because no goal is set means this turn must end now. Do not retry it in the same turn.
6. When a hooks-module prompt reports `/sdlc-execute stopped: goal_unavailable: <reason>`, print that line exactly and stop. The refused `supervise` never runs.

A run that resolves no issue set stops in **Select specified issues** and never reaches this section, so it sets no goal.

### Completion and stop lines

The goal is judged from your replies alone, so print the completion lines in the reply itself:

- After the controller finishes, repeat every `#N: MERGED and CLOSED` line from its output verbatim in your reply, each followed by that issue's closing report lines.
- On a `halt` decision or a non-remediable controller exit, print `/sdlc-execute stopped: <diagnosis>` as the reply's last line.
- The person can run `/goal clear` to stop the goal-driven continuation.

## Headless runs

A headless run starts the controller from the command line and stays alive until the controller records its result. A `claude -p` session ends as soon as its main loop stops with no turn running, even while a stage worker waits on a background command, so the hooks module blocks that stop with the hold notice under **Subagent turns** while the run's supervisor is alive and no result is recorded.

- If the session is lost anyway, its heartbeat goes stale. The supervisor then stops the controller, releases its lease and merge-queue entry, and records `/sdlc-execute stopped: supervising_session_lost`. Rerun `/sdlc-execute #N`: it resumes from branch evidence, and a gate that the lost session cut off (every non-passing required check `incomplete`, none `failed`) runs again at the same head rather than going back to implement.

- Start one with `claude -p --session-id <uuid> --plugin-dir <nmg-sdlc checkout> "/sdlc-execute #N"` on an Opus or Fable model. Choose the `<uuid>` yourself so the result can be recovered later.
- The run's last output is the controller's final result lines: for each delivered issue, `#N: MERGED and CLOSED` followed by its closing report lines and its `#N: time ...` line, or `/sdlc-execute stopped: <diagnosis>`.
- `claude -p --resume <uuid> "/sdlc-execute --result"` prints those recorded lines and exits with the controller's exit status. The record is `.nmg-sdlc/execute/results/<uuid>.json`. When no record exists, it prints `No /sdlc-execute result is recorded for session <uuid>.` and exits 2. It changes nothing.
- Only `/sdlc-execute` runs headless. Interactive commands, such as `/sdlc-draft-issue` and `/sdlc-write-spec`, need the TUI's plan and question tools: headless, they print `Run /<name> in the TUI.` and exit 2.

## Supervise each report

Keep the session id. Answer every report before doing anything else, because the controller waits for your decision.

1. Read the whole report. Then inspect the artifacts it names, read-only: the handoff and its artifacts, `git show --stat <sha>` or `git diff <headBefore>..<headAfter>` for the stage's commits, the verification report and readiness `gaps` after verify, and `activity` and `waiting` at a check-in. A stage report's `gate` is the pre-merge gate's standing at the head: `pass`, `pr_evidence_satisfied` or `pr_evidence_pending` when a green gate is recorded for it, `not_green` when the verify gate phase ran and is not green, `not_run` when the stage does not run that gate (start, implement, the verify review phase, deliver) and none is recorded for the head, and `unavailable` when it could not be read. `not_run` is not a failure: a passed implement handoff with `gate: "not_run"` is the normal case. Treat `outsideSpecPaths` as a signal to explain: a worker that changed files the spec does not declare may be drifting.
2. Diagnose before deciding: what did the worker do, did it do what the stage needed, and is anything blocking it? Classify a failure as code (the repository must change), environmental (outside the repository, such as a host tool, network, credential or disk), or a stuck or drifting worker. Whenever you can clear a blocker yourself with a safe, reversible action, do it under **Safe actions** before choosing a decision.
3. Choose exactly one decision and run its printed command, with `--text` for every decision except `accept` and `continue`:

| Decision | Offered at | Use it when |
|----------|------------|-------------|
| `accept` | stage | The result is sound (passed or truthfully failed) and the controller's routing should proceed: next stage, or the implement repair after a failure |
| `continue` | check-in | The worker is making progress on work the change needs; the next check-in follows after the interval, or later while the worker waits behind an unchanged waiting marker that is inside its expected duration (see **Long-running stages** and **Overdue waits**) |
| `prompt --text "..."` | both, while the subagent is running | The live worker needs a correction it can apply in place, such as the missing step, the real cause, or a scope reminder. The text joins the running subagent's conversation, and the controller then waits for its fresh handoff |
| `redispatch --text "..."` | both | The worker should be replaced: it is stuck, drifting, or out of context, or its stage must run again with your guidance. The controller starts the same stage (or implement when the branch needs it) as a new subagent with your guidance and the failure evidence. On a failed verify report this runs verify again at the same head; `accept` is what sends the branch to the implement repair, and you can then `prompt` that worker at its first check-in |
| `halt --text "<diagnosis>"` | both | Only for a login or credential the person must enter interactively; a product decision that the spec, the issue and the repository cannot settle; an action that spends money, is destructive, irreversible, or touches shared or production systems; or a blocker still present after a remediation based on a different hypothesis. A spec that turns out wrong, work that takes longer than expected, and a red gate are not reasons to halt (see **A finding that the spec is wrong**, **Long-running stages** and **A red gate**), and neither is a merge conflict with another delivery (see **Merge conflicts**). The run stops non-zero with your diagnosis; the branch, worktree and remote stay as they are |

`prompt` adds guidance to the running subagent's conversation. `redispatch` and `halt` stop the subagent first.

**Routine reports the controller answers itself.** A report that needs no judgment is decided by the controller, and its decision file carries `auto: true`, so you do not run a command for it. A stage report is accepted when its handoff is fresh and passed, it has no escalation or prompt refusal, no overlaps and no outside-spec paths, its change set could be read, and `accept` is offered. A verify report also needs a passing or satisfied gate, readiness with no gaps, and an empty `verification.nonPassing` list. Skipped validations of the other tier do not appear in that list, because they belong to another kind of run. A check-in is continued when its reason is `interval`, its activity changed since the previous check-in, no declared wait is overdue, it is not past its budget, and `continue` is offered. Each auto decision shows one line at the top of the next `wait`, `decide` or `supervise` output, once: `#N: auto-accepted <stage> report seq <S> (routine)` or `#N: auto-continued <stage> check-in seq <S> (routine)`. Apart from these, every other report still needs `decide`, including a failed or incomplete handoff, an escalation, a verify report that is not green, an `activity_unchanged`, `long_running`, `over_budget`, `wait_overdue` or `waiting_marker_stale` check-in, and any check-in with a wait that is overdue.

### Selection escalations

A verify stage report whose handoff has `reasonCode: "selection_escalation"` carries an `escalation` object: `{ kind: "selection", reasonCode, uncovered, missingSurfaces, unaccounted, truncated }`, each list capped at 200 entries and `truncated` counting the rest. The pre-merge gate rejected the change selection that headless Claude made for the change. The `reasonCode` is one of:

- `selection_uncovered`: changed lines the selected tests do not hit;
- `selection_surface_missing`: a changed surface that was not selected;
- `selection_unaccounted`: changed paths that still exist and that coverage, a selected test, a selected surface, `docPaths` and `fallbackPaths` all miss;
- `selection_empty_code_change`: an empty selection for a change outside `docPaths`;
- `selection_failed`: the selection call failed on every attempt (an error, a timeout, malformed output or an unsafe answer), so no selected test ran. The gate never runs the whole suite in its place.

This is a selection gap, not a code defect, so only `redispatch` and `halt` are offered: there is no `accept` that would send the branch to implement. Read the named lines, surfaces or paths and the diff. Then `redispatch --text "<guidance>"` naming the tests or surfaces the change needs, for example `redispatch --text "check hooks tests"`. The controller stores that guidance for the current head and reruns verify, not implement. The rerun gate appends the guidance to its selection prompt and records `guidanceSupplied: true`. `halt` when the gap needs a steering change (a missing surface map entry, coverage command or `docPaths` glob) that only the person can approve. An unsupervised run stops with `selection_escalation`.

4. Read the next output and repeat until the controller finishes.

### Safe actions

At every stage (start, implement, verify, deliver), on a stage report, on a check-in report, and after a non-report controller exit, take any action that is safe, reversible, and moves the issue toward delivery of its spec, without asking the person. Do not wait for the action to appear on the list below. Ask yourself whether the person would make the same fix, and whether it is safe and reversible. If both answers are yes, make it.

An action is safe and reversible when it changes no tracked repository file, loses no work or data that cannot be regenerated, and touches no shared or production system.

These examples illustrate that rule. They are not an exhaustive list:

- start or restart the local container or Kubernetes runtime that the project's steering names, with the start command it gives; when steering names none, find the runtime from the project's own files or the active context (such as the current cluster context), and never start or switch to a different runtime
- boot an iOS simulator or Android emulator
- restart a stopped host service or port forward
- stop a hung test or build process the run itself started
- add `.nmg-sdlc/` to `.git/info/exclude` when untracked plugin runtime is the only dirt
- wait for a transient network or GitHub failure to clear, then rerun `supervise` (which resumes from live evidence)
- wait for still-running required PR checks to finish, then `redispatch` deliver
- run every `supervise`, `decide`, and `wait` command from the project root
- free regenerable caches when the disk is full

After the action, continue the run: `prompt` the worker when it is live and can proceed in place; `redispatch` the same stage with guidance that names the fix; or rerun `supervise` when the controller already exited. If the same blocker remains, try one remediation based on a different hypothesis. `halt` with the diagnosis if it remains after that, or when the blocker matches a `halt` case in the decision table.

The hard boundaries still apply to every remediation: never edit product code, specs, or other tracked repository files; never commit, push, or open PRs; never bypass branch protection or required checks. A redispatched stage is held to the same full registered gate at the exact source head.

### Hung worker processes

A check-in reports `activity_unchanged`, so its `activity` object shows no recent tool calls or transcript text, and a process the worker started has used about 0% CPU for several minutes. Do not answer `continue` again. Check that process's activity, for example with `ps -o pid,pcpu,etime,command` on macOS or Linux. Then either stop the hung process under **Safe actions** and `prompt` the worker with that diagnosis, or `prompt` the worker to stop it and rerun the command itself.

### Long-running stages

A check-in whose reason is `long_running` carries `longRunning: { elapsedSeconds, thresholdSeconds }`. The controller sends it when a worker has gone one hour without a handoff, and again at each further hour. Most stages finish well inside an hour, so this report means the delivery is costing more than the person expects, and `continue` by reflex is how a run spends a day on one command.

Before you answer it, name the one operation that is taking the time, from `waiting`, `activity`, and the worker's processes. Then:

- `continue` when the operation is needed to make the change work properly and it is progressing, whether or not the spec's tasks name it. Tell the person in one line what it is and how long it has run, and keep supervising: the person decides how to deliver, and a run that stops to ask whether to finish the job properly wastes their time.
- `prompt` the worker to stop it, or `redispatch` with a cheaper approach, when the change does not need it, or when it is not progressing (see **Overdue waits**).
- `halt --text "<elapsed time, the operation, why it is needed, the options>"` only when the operation builds for or publishes to a shared or production system, or spends money. `prompt` the worker to stop the operation first when it should not keep running after the halt.

A check-in whose reason is `over_budget` carries `budget: { expectedSeconds, thresholdSeconds, elapsedSeconds }`. The controller sends it once per stage run, when the worker passes `thresholdSeconds` without a handoff. The threshold is 1.5 times the 80th-percentile duration of that stage's recorded runs in this repository, and a stage has a budget once three runs are recorded. It means the stage is running longer than it usually does, not that it has failed, so most of these are a stage doing needed work. The controller sends it at the next check, whatever the interval, a waiting marker or the last check-in, and never delays it. A `long_running` report due at the same check carries the `budget` instead, and no second `over_budget` follows for that run.

Answer it by measuring progress before you `continue`: read `activity`, the commits since dispatch, and `waiting` when a marker is present. `continue` when the worker is progressing on work the change needs. When nothing moves, `prompt` the worker with a diagnosis, or `redispatch` it, and handle a stalled worker as you would an `activity_unchanged` report.

While a worker waits behind an unchanged waiting marker and you answer its `interval` check-ins with `continue`, the controller doubles the wait before the next one, up to 30 minutes, so a declared wait is not asked about every interval. The doubling applies only while the marker is inside its expected duration (see **Overdue waits**). The wait returns to the interval when the marker changes or is removed. The controller removes a marker when its worker starts another turn, so a worker that is still waiting after it was resumed writes the marker again; a marker written during that turn is kept. `activity_unchanged`, `waiting_marker_stale` and `long_running` reports are never delayed, and neither is `over_budget`.

### Overdue waits

A waiting marker names the awaited command on its first line and its expected duration on a line `expected-minutes: N`. Every check-in's `waiting` object carries `command`, `ageSeconds`, `expectedSeconds` (null when the marker declares none) and `overdueSeconds`. A marker with no expected duration is bounded by the check-in interval.

When a marker is older than its bound, the controller does two things once for that marker, without delay. It prompts the worker to diagnose instead of waiting (`waiting.workerPrompted` says whether the prompt was delivered), and it sends you a check-in whose reason is `wait_overdue`. From then on the check-ins come every interval again until the worker writes the marker again.

A declared wait says the worker intends to wait. It is not evidence that the awaited command is progressing: processes that spin on a lock left by a cancelled run are alive and produce nothing. So on `wait_overdue`, and on any `interval` check-in whose `overdueSeconds` is above zero:

- Do not answer `continue` unless you have evidence of progress since the last report: the command's output or log has grown, per-case results have been added, or the worker has just reported such a measurement.
- Without that evidence, measure it read-only yourself, or `prompt` the worker to (when `workerPrompted` is false the worker has not been told). Check which process holds any lock the command waits on and whether that process is alive.
- A command that is not progressing is handled as under **Hung worker processes**: stop it under **Safe actions**, or `prompt` the worker to stop it, clear the cause and rerun it.

### A finding that the spec is wrong

A failed review can show that a statement in the approved spec is false, or prescribe a remedy the spec does not declare: files outside its scope, or a rebuild of local data. Fixing it properly is what the person wants, so do not stop to ask:

1. `accept` the failed review, so the branch goes to the implement repair.
2. At the repair worker's first check-in, `prompt` it with the finding, the statement that is false, and the fix the review asked for. The implement worker may change any path outside its own Approved spec inputs, including another issue's spec documents. Its own spec inputs stay read-only, so the verification report records where the delivered code differs from the spec.
3. Tell the person in one line which spec statement was wrong and that the repair is fixing it.

`halt --text` with the finding and what each option would cost only when the remedy builds for or publishes to a shared or production system, spends money, deletes data that cannot be regenerated, or needs a credential the person must enter. Use `accept` with no prompt when every finding is a repair inside the spec's declared scope.

### A review that keeps finding new defects

A review in round 2 or later whose handoff reports `convergence.notConverging: true` found a defect no earlier round named (`origin: "missed"`): the repair has not converged. The controller bounds the loop itself: it counts the review hand-backs with findings in its own run state, and the fourth in a row stops the run with `review_not_converging`, naming each round's classes, and dispatches no further repair. A passed review resets the count, and a new `/sdlc-execute` run starts at 0. Handle an earlier not-converging hand-back like this:

1. `accept` the failed review, so the branch goes to the implement repair.
2. At the repair worker's first check-in, `prompt` it with the missed classes from the handoff's `convergence.classes` and the design it must build: replace the approach for each missed class with one that holds by construction (a single choke point, an allowlist, or failing closed), fix every instance, and add an always-check rule for each class to the project's `REVIEW.md`.
3. Do not `prompt` or `redispatch` a fresh review yourself to escape the cap. When the controller reports `review_not_converging`, report it as a halt: name each round and its classes in one line, and say that no repair was dispatched after round 4. The person decides what happens next.
4. Tell the person that once they have changed the approach, rerunning `/sdlc-execute` counts from round 1: nothing outside the run's own state counts rounds, so nothing needs resetting.

### A red gate

A failed gate sends the branch back to implement, which costs a repair, a requeue and a whole new gate. Before you `accept` a failed gate, read each failing result's evidence and its log, and classify the failure:

- **The environment, not the code:** a host service, container, cluster or device that was down or did not start, a missing untracked file in the worktree that its setup creates, a stale lock whose owner process is gone, or a full disk. A timeout counts only when you measured the host's load for the time it failed (for example from `uptime`, `vm_stat` or `top` output, or the gate log's own timing) and it shows the host was overloaded; a timeout without that evidence is a code or test failure. Anything that is fixed by changing a tracked file is code, not the environment, even when it looks like setup: a harness timeout, a missing warm-up or readiness wait, a size limit or a test fixture. Then:
  1. Clear the cause under **Safe actions**.
  2. Prove it is gone before you rerun: run a check that would have failed before, such as the service answering its health endpoint, the device listed as booted, the lock gone with no process holding it, free disk, or the host's load back below its core count. If you cannot clear it, or the check still fails, `accept`.
  3. `redispatch --text "environment rerun: <what failed>; fixed: <what you did>; proof: <the check and its output>"`. That reruns verify at the same head with the same full registered gate, so nothing it would catch is lost.
  4. Rerun at most once for each cause. When the rerun fails the same way, or fails for a cause you have already cleared once in this run, `accept` so the repair finds and fixes it in the repository. Never `halt` for a red gate.
  A gate that was cut off before its checks finished already reruns by itself.
- **A test that fails only sometimes:** the same test, unchanged by this branch, passed at an earlier head or on the default branch and its failure names timing rather than an assertion about behaviour. `redispatch` once to rerun the gate at the same head. When it fails again, `accept`: two failures are evidence, and the repair fixes the test or the code.
- **The code or the tests, in this change or in code it did not touch:** `accept`. A real defect is what the gate is for, wherever it is.

When you cannot tell which, `accept`: a wrong rerun wastes a gate, but a wrong rerun that passes on a second try could hide a real intermittent failure. Name each rerun, its reason and its proof to the person in your reply.

### When the person writes during a run

A message from the person while the run is in progress is not a stop. Answer a question such as "how is it going?" from the latest report, the controller output and the live processes, in a few lines, then carry on as under **Subagent turns**: if a `wait` command was interrupted by the message, run it again as printed, and otherwise end your turn so the hooks module resumes this session at the next report. `halt` only when the person asks you to stop the run, and do the change they ask for (for example a different approach) with `prompt` or `redispatch`.

### Gates stay with the controller

Accepting a report or answering a check-in never makes delivery happen early. Deliver runs only after a full-green registered gate at the exact source head. A non-green verify you accept goes back to implement, and a red gate is diagnosed, not argued around. Prefer `prompt` or `redispatch` with a concrete, different hypothesis over repeating an unchanged attempt.

## Select specified issues

Read only when `/sdlc-execute` receives no issue tokens after removing optional flags and the current branch is not an issue branch.

1. Run `node "<plugin-root>/scripts/sdlc-execute.mjs" list-specified`.
2. If `ok` is false, print the helper output and stop without invoking `supervise`.
3. If `issues` is empty, print exactly `No open spec-created issues.` and stop without invoking `supervise`.
4. Otherwise use one `AskUserQuestion` call with one question that sets `multiSelect: true` (header `Issues`). Do not mark any option ` (Recommended)`. The question text lists every returned issue, one per line as `#N — {title}`, followed by `Which spec-created issues should /sdlc-execute run?`
5. Offer the four lowest-numbered issues as `#N — {title}` issue options (the tool allows at most four), or every issue when fewer than four exist. There is no Cancel chip. Because `AskUserQuestion` needs at least two options, a single returned issue is paired with exactly `Stop — run nothing`; selecting only that option prints nothing further and stops without invoking `supervise`. Submitting the selection is the confirm action; dismissing the question stops without invoking `supervise`. Automatic Other accepts `#N`, `N`, or comma- or whitespace-separated lists under the controller's token rules.
6. Union selected issue options with Other tokens (multi-select answers are comma-separated labels): issues in ascending displayed order, then Other tokens in typed order; dedupe first occurrence first. Invalid Other or an empty union reopens the same question. A non-empty union starts immediately with no second confirmation.
7. Follow **Set the goal** with the selected numbers as separate `#N` tokens in the resolved order. Its goal turn runs the `supervise` command that `goal` printed for those tokens.
8. If `AskUserQuestion` is unavailable (no UI: `claude -p`, the SDK), print `Run /sdlc-execute in the TUI to choose spec-created issues.` followed by every `list-specified` title, then stop without invoking `supervise`.
