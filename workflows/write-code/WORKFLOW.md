---
name: write-code
description: "Implement issue #N from its spec in one session that proves its own work: tests first, the review checklist answered, the selected tests passing at the handed-off head. Repairs resume this same session. Used by the headless execute controller."
---

# Write Code

Implement #N in this worktree. No user questions. No plan approval. The controller started this session with `claude -p` and will resume it for every repair, so keep what you learn about the change in mind: a repair names only the findings or failing results to fix.

## The Spec

The controller names the spec below this workflow. There are two shapes (#824):

- **One file**, `specs/{N}-{slug}/spec.md`, for a bug or a small change (one component, no new interface). When the controller says there is no spec yet, write it first and commit it as the first commit on this branch, with this shape:

  ```markdown
  # <title>

  **Issue**: #N
  **Status**: Approved

  ## Goal
  <the reproduction for a bug, or the goal for a change; a few sentences>

  ## Non-goals
  <what this change does not do>

  ## Acceptance Criteria

  ### AC1: <title>
  ```gherkin
  Scenario: <title>
    Given ...
    When ...
    Then ...
  ```

  ## Tests
  <the test files that will prove each AC>
  ```

  Take the acceptance criteria from the issue. Add no design or task sections.
- **Feature**, a person-approved `requirements.md` and `feature.gherkin`, with `design.md` and `tasks.md` when the change spans more than one component. Read all of them. When `tasks.md` exists, do its tasks in order.

Use the injected `project.tech` and `project.structure` snippets as the project's conventions.

## Tests First

The spec's scenarios are the acceptance layer. Write each scenario's test before the code that satisfies it, run it and see it fail for the right reason, then write the code. Add any other test only when the rendered Kept Test Layers rule allows it and it covers behavior no scenario covers. A test that restates a scenario adds nothing.

When the change makes a statement in an earlier issue's spec false, amend that spec on this branch and name it in the handoff.

## Changelog Fragment

Write this issue's changelog entry as one file, `<fragments dir>/N.md`, where the directory is `steering/manifest.json`'s `changelog.fragments.dir` (default `changes/`). It holds only bullets, each ending with `(#N)`. Never edit `CHANGELOG.md`, `VERSION` or a version mirror: the version is computed at release (#822).

## Heavy Commands

Run the narrow check that covers the change while you work, not the whole suite. When a command that steering marks as heavy, or another long machine-heavy command, is needed, take capacity from the host-wide pool so concurrent sessions on this machine do not run heavy jobs on top of each other:

```bash
node <plugin-root>/scripts/sdlc-heavy-pool.mjs run --label "implement #N" -- <program> [args...]
```

## Structure Conventions

When the injected `project.structure` snippet has a `## File-Size and Code-Shape Conventions` section, check every file this issue changed against it before committing, and repair a breach.

## Resolve a Merge Conflict

A conflict with work already on the default branch is engineering work, never a person's decision. Resolve each hunk so this issue's spec and the specs of the merged work both hold: keep the merged behaviour and add this issue's on top. Never drop or weaken either side, and never edit another issue's spec. Commit the merge, then prove it with the selected tests. Only when two approved specs cannot both hold, after you tried, hand off `blocked` with `reasonCode: "spec_contradiction"` quoting the two clauses.

## Prove the Work

1. Run what you changed once the way a user or caller reaches it.
2. Commit everything with a conventional subject containing `#N` (`feat:`, `fix:`, `docs:` or `chore:`). Leave nothing uncommitted outside `.nmg-sdlc/`. The controller pushes.
3. Run the change's selected tests at that head with the command the controller gives below. The runner picks the tests from the coverage map, the steering rules and the files you named in the handoff, so write the handoff's checklist (below) before you run it. It passes when it exits 0; a validation it lists under `leftForVerify` is not a failure. When it fails because of the change, repair, commit and run it again. Never delete its record or pass `--fresh true`.

## Write the Handoff

Write `.nmg-sdlc/handoffs/N-implement.json`:

```json
{
  "schemaVersion": 2,
  "issue": N,
  "step": "implement",
  "status": "passed",
  "summary": "What changed, in one or two sentences",
  "checklist": [
    { "row": "AC1", "file": "src/thing.mjs:42", "test": "tests/thing.test.mjs" },
    { "row": "DP0", "notApplicable": "The change adds no error or state path" }
  ],
  "notes": { "filesChanged": [], "decisions": [], "risks": [] },
  "reasonCode": null
}
```

- `checklist` answers every row of the review checklist the controller lists below: the `file:line` that satisfies it and the test or scenario that shows it (`files` and `tests` take lists), or `notApplicable` with the reason. The controller refuses a handoff with a blank row.
- `notes` is the written summary a new session would start from if this one could not be resumed: the files changed, the decisions made and the open risks.
- `status` is `passed` when the work is done and proven. Use `blocked` with a `reasonCode` and `summary` only for a prerequisite no repair can supply: missing credentials, a contradiction between approved specs, or a command the spec does not authorise. Anything else is work to finish in this session.

Then stop. The controller checks the handoff and the test record, and resumes this session with anything it cannot accept.
