---
name: execute
description: "Deliver approved issues end to end with the headless controller: implement, review and gate in parallel, repair proven defects, then merge. Starts the controller in the background and reports its result. Use when the user says execute, ship specified issues, /sdlc-execute, or passes issue numbers. Do NOT use to draft issues or write specs."
---

# Execute

This session starts the delivery controller and reports what it did. The controller is a plain Node process: it creates each issue's worktree, runs the implement worker (`claude -p`), runs the review worker and the pre-merge gate on the same head in parallel, sends proven defects back to the implement session, and merges under the repository's merge lock. Every decision in that loop is deterministic, so this session makes none of them.

Never edit product code, specs, or any other tracked file, commit, push, open or merge a pull request in this session, and never bypass branch protection or a required check. Those belong to the controller and its workers. Nothing pushes to a delivery branch except the stage workers the controller starts: never let a session's pull-request auto-fix act on it, because a moved head voids the evidence the gate checked.

## Start

Trim `$ARGUMENTS`. The argument hint is `[#N ...]`. Every token must be an issue number, written `#N` or `N`; anything else is a usage error: print `Usage: /sdlc-execute [#N ...]` and stop.

- With issue tokens, go to **Run the controller** with every token.
- Bare on a branch named `N-<slug>`, go to **Run the controller** with `#N`: the controller resumes that issue from its run record.
- Bare on any other branch, follow **Select issues**.

`<plugin-root>` names the installed nmg-sdlc plugin; the hooks module materializes it, so run each command exactly as written.

## Run the controller

Run, from the project root, with the `Bash` tool and `run_in_background: true`:

```bash
node "<plugin-root>/scripts/sdlc-execute.mjs" #N [#M ...]
```

Each issue gets its own controller process, so several issues deliver at once; only the final merge is serialized. Tell the person in one line which issues started and that `/sdlc-board` or `/sdlc-status` shows their progress, then end your turn. When the background command finishes, read its output and report:

- `#N: merged in <url>` for each delivered issue, with the follow-up issue the controller filed for non-blocking findings when it names one.
- For a stopped issue, its stop line, verbatim: `#N stopped at <stage>: <reasonCode>: <summary> ... Resume: <command>`. The same report is in `.git/nmg-sdlc/runs/N-stop.json` (under the git common directory), and `node "<plugin-root>/scripts/sdlc-status.mjs"` lists it.

Do not repair, rerun or work around a stop in this session. A stop is a real halt: the person decides, and `/sdlc-execute #N` resumes from where it stopped once the cause is fixed. The stop reasons are:

| Reason | What it means |
|--------|---------------|
| `start_failed` | The issue's branch and worktree could not be set up; the summary says why. |
| `spec_missing`, `spec_not_approved` | A feature issue has no approved spec: run `/sdlc-write-spec #N`. A `bug`, `small` or `size:small` issue needs none; implement writes a one-file `spec.md`. |
| `implement_failed`, `implement_checklist_incomplete`, `implement_gate_missing` | The implement worker did not hand off a complete checklist with a passing gate at its head after three tries. |
| `test_map_failed` | The repository had no test map and the one whole-suite coverage run that records it, made before the implement worker starts, gave no readable report. The evidence is `.nmg-sdlc/verification/test-map.log` in the issue's worktree. |
| `gate_failed`, `repairs_exhausted` | The pre-merge gate stayed red through the repairs the controller allows. |
| `review_failed` | The review worker ended without a readable review. |
| `review_not_converged` | A proven defect was still there after the one review and its one re-check. |
| `merge_conflict`, `foreign_unmerged_work`, `dependency_blocked` | Integration needs a person: a conflict the repair could not resolve, commits on the branch from someone else, or an open blocking issue. |
| `checks_failed` | The pull request's checks failed or did not finish within the hour; the stop names what was still pending. |
| `human_review` | A person requested changes or commented on the pull request: their review decides the next step. |
| `merge_refused` | The branch could not be pushed, or GitHub refused the merge (branch protection, for example). |
| `github_unreadable` | GitHub could not be read: the issue, the default branch, the pull request, or the head's checks and reviews. A read that waiting cannot change (HTTP 401, 404, a 403 that is no rate limit) stops at once; the stop names the endpoint and the error. |
| `plugin_version_changed` | The plugin snapshot the delivery started on is gone and the installed plugin's run format differs. |
| `issue_running` | Another controller already runs this issue. |

## Plugin version during a delivery

A delivery runs on the plugin version it started on: the controller copies the plugin to `~/.nmg-sdlc/plugin-snapshots/<version>-<digest>/` at start and re-runs itself from there. A plugin update takes effect when the next issue starts.

## Select issues

1. Run `node "<plugin-root>/scripts/sdlc-execute.mjs" list-specified`.
2. If `ok` is false, print the output and stop.
3. If `issues` is empty, print exactly `No open issues ready to execute.` and stop.
4. Without `AskUserQuestion` (`claude -p`, the SDK), print `Run /sdlc-execute #N to choose an issue.` followed by each `#N — {title}` and stop.
5. Otherwise ask one `AskUserQuestion` with `multiSelect: true` (header `Issues`) listing the four lowest-numbered issues as `#N — {title}` options, paired with `Stop — run nothing` when only one is returned. Other accepts `#N`, `N`, or a comma- or space-separated list. Union the picks with the typed tokens, ascending and deduplicated, and go to **Run the controller** with them; an empty pick or `Stop — run nothing` stops.
