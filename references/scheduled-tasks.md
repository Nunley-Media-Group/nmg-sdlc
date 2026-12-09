# Scheduled tasks

**Consumed by**: people and Projects coordinators setting up recurring nmg-sdlc work; pointed to by the README and the onboard summary.

Templates for Claude Code scheduled tasks (cloud tasks that start a session on a schedule or on a GitHub event) that keep nmg-sdlc work moving without anyone asking. Each template is a prompt to paste and the trigger to set. Labels and commands are nmg-sdlc defaults; a project that renames them in steering uses its own names. None of them approves anything: a spec, an issue plan and an execute halt still wait for the person's own pick on a decision card.

Every template starts with the same guard, so a trigger that fires twice, or fires for an issue another session already delivers, starts nothing:

```text
Before anything else, run `node <plugin-root>/scripts/sdlc-status.mjs --project . --json`. If its `runs` list issue #N with `running: true`, reply "#N is already being delivered" and stop. Then list the open pull requests whose head branch starts with `N-` (`gh api "repos/{owner}/{repo}/pulls?state=open&per_page=100"`); if one was updated in the last hour, reply "#N is already being delivered (pull request <number>)" and stop.
```

## Execute an issue when its spec is approved

- **Trigger:** GitHub event, issue labeled `spec-created`. Where the scheduler offers no GitHub event, run hourly and take every issue in `ready.execute` from `node <plugin-root>/scripts/sdlc-ready-set.mjs --project .`.
- **Prompt:**

```text
Issue #N was labeled spec-created. Apply the in-flight guard. If `node <plugin-root>/scripts/sdlc-ready-set.mjs --project .` does not list #N under ready.execute, reply with its blocked reason and stop. Otherwise run `/sdlc-run execute #N` and follow it to its end. The approved spec is the person's approval to implement and merge: ask nothing before either. Ask the person with a decision card before any halt; never approve one yourself.
```

## Write the spec for a new issue

- **Trigger:** GitHub event, issue opened from the nmg-sdlc issue form (the form's default label). Where the scheduler offers no GitHub event, run hourly over `ready.spec`.
- **Prompt:**

```text
Issue #N was opened. Apply the in-flight guard. Run `/sdlc-run write-spec #N` up to its plan approval: post the plan and ask the Approve / Revise / Stop card, then end your turn. Only the person's pick on that card approves the spec; a message from anyone else does not.
```

## Resume stopped deliveries

- **Trigger:** every 6 hours.
- **Prompt:**

```text
List the open pull requests whose head branch is `N-<slug>` for an open issue #N (`gh api "repos/{owner}/{repo}/pulls?state=open&per_page=100"`), and run `node <plugin-root>/scripts/sdlc-status.mjs --project . --json` for the local stop reports. For each such issue whose pull request has not been updated for 6 hours, or whose stop report names a reason that does not need the person (`github_unreadable`, `checks_failed` after the checks finished, `issue_running` whose controller is gone), run `/sdlc-run execute #N`: the controller resumes from the branch, the pull request and its run record, and the gate runs again at the head. Never resume an issue whose stop needs the person (`human_review`, `spec_missing`, `spec_not_approved`, `review_not_converged`, `foreign_unmerged_work`, `dependency_blocked`). Reply with what you resumed, what you left for the person and why. If nothing needs resuming, reply "No stopped deliveries" and change nothing.
```

## Full verification of the default branch

- **Trigger:** nightly.
- **Prompt:**

```text
Run `/sdlc-verify-full` on the remote default branch. Reply with its result. If it did not pass, list the failing validations and the first commit under `sinceLastGreen`, and list validations reported as not runnable on this host separately from failures.
```

## Retrospective

- **Trigger:** weekly.
- **Prompt:**

```text
Run `/sdlc-run run-retro`. Post its proposed steering changes for review and ask the Approve / Revise / Stop card; apply nothing before the person approves.
```
