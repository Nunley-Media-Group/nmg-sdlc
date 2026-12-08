# Scheduled tasks

**Consumed by**: people and Projects coordinators setting up recurring nmg-sdlc work; pointed to by the README and the onboard summary.

Templates for Claude Code scheduled tasks (cloud tasks that start a session on a schedule or on a GitHub event) that keep nmg-sdlc work moving without anyone asking. Each template is a prompt to paste and the trigger to set. Labels and commands are nmg-sdlc defaults; a project that renames them in steering uses its own names. None of them approves anything: a spec, an issue plan and an execute halt still wait for the person's own pick on a decision card.

Every template starts with the same guard, so a trigger that fires twice, or fires for an issue another session already delivers, starts nothing:

```text
Before anything else, run `node <plugin-root>/scripts/sdlc-stalled.mjs --project .`. If issue #N is listed under `active`, reply "#N is already in flight (<reason>)" and stop.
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

## Resume stalled deliveries

- **Trigger:** every 6 hours.
- **Prompt:**

```text
Run `node <plugin-root>/scripts/sdlc-stalled.mjs --project .`. For each issue under `stalled`, run its `resume` command (`/sdlc-run execute #N`); the controller resumes from the branch and the issue's stage evidence, and the gate runs again at the head. Never resume an issue listed under `active`. Reply with what you resumed, what you could not resume and why, and the `unreadable` rows. If nothing is stalled, reply "No stalled deliveries" and change nothing.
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
