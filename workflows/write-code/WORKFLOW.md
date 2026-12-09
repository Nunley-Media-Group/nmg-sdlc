---
name: write-code
description: "Load specs/{N}-{slug}/ only. Execute tasks.md in declared order. Map every Approved Acceptance bullet before editing. Invoke the `skill-creator` skill with the `Skill` tool before skill-bundled edits. Use from /sdlc-execute for approved spec. Handoff next verify."
---

# Write Code

Direct implementation of approved spec tasks for #N. No user questions. No plan approval. Load only from specs/{N}-{slug}/ .

## Prerequisites Check and Spec Resolver

1. Determine N:
   - From explicit arg matching ^#?(\d+)$
   - Else from current branch: git branch --show-current | sed -n 's/^\([0-9][0-9]*\)-.*/\1/p'

   If no N, write failed handoff step:"implement" reasonCode:"no_issue_number" intervention:true

2. A leftover `spike` label is not a special case. Continue as an ordinary feature/bug implementation. `upgrade-project` converts leftover spike artifacts before new drafts.

3. Resolve spec directory (first matching leading number):
   Use glob tool on path "specs/"
   Find directories matching ^N-  (take first by name sort)
   If none or >1 exact leading match, or dir does not exist: spec_not_approved

4. Read frontmatter from the dir files (use read + grep):
   Required files for feature/bug: requirements.md, design.md, tasks.md, feature.gherkin
   For each existing:
     Extract lines matching ^\*\*Issue\*\*:\s*#?N$   and ^\*\*Status\*\*:\s*Approved$
   If any required file missing the exact match or Status != Approved: write failed handoff reasonCode:"spec_not_approved" intervention:true step:"implement"

5. Use the injected `project.tech` and `project.structure` prompt snippets as the steering conventions. Do not read removed `steering/tech.md` or `steering/structure.md` authorities.

If spec resolution fails any check, produce the failed handoff and stop before any edit.

Before implementation edits, reports, or commits, run the native read-only owner-bound scope probe:

```bash
node <plugin-root>/scripts/sdlc-safe-recoveries.mjs probe --issue N --step implement --spec specs/N-SLUG --controller-run-id R
```

Use the exact controller run id from the worker header; it is required for this probe. Require `NMG_SDLC_PUBLICATION` with `passed:true` and `scope.mutationPolicy:"outcome"`. The helper validates the exact singular Approved spec, actual Git branch, active run identity/state, and unique matching incomplete recovery owner without acquiring the controller lock or writing run, handoff, recovery, spec, or product state. `scope.allowedPaths` contains optional task `File(s)` hints; it is not mutation authority or a ceiling. Mutate any repository-relative path needed to satisfy Acceptance when `publicationPathDenied(path, { spec, readOnlyPaths: scope.readOnlyPaths })` is false. Never edit a `scope.readOnlyPaths` entry, `.nmg-sdlc/`, or any path rejected by the publication-path validator. Within `specs/`, the current spec's `verification-report.md` is writable, and so is a `.md` or `.gherkin` document directly inside another issue's `specs/<M>-<slug>/` directory: when the change makes a statement in an earlier issue's spec false, amend that document in this branch and keep going, instead of handing back for the person to decide. Name each amended spec in the handoff summary.

## Execute Tasks in Order

Read specs/N-SLUG/tasks.md

Parse tasks in order: headings matching ^### T(\d+):\s*(.+)$

For each task in sequence (lowest to highest T number, follow declared Depends order if present but execute listed sequence):

- Read the full task block: optional File(s) hints, Type, Depends, and required Acceptance.
- Use design.md + requirements.md + feature.gherkin + the injected `project.tech` and `project.structure` snippets as context.
- Implement every path needed to satisfy Acceptance when the outcome-policy deny check permits it. Do not limit work to listed File(s).
- For each required skill-bundled path (matching **/workflows/**/WORKFLOW.md or **/workflows/**/references/** or **/workflows/**/scripts/** or **/workflows/**/templates/** or **/workflows/**/checklists/** or **/workflows/**/assets/** or root references/** or agents/*.md ):
  - Invoke the `skill-creator` skill with the `Skill` tool.
  - Follow its editing procedure with the task title, acceptance bullets, target path, existing file content, and steering context. Never bypass the resolved skill for skill-bundled paths.
- For other permitted paths, use the `Edit` / `Write` / `Read` / `Glob` / `Grep` / `Bash` tools to implement the change that satisfies Acceptance, following design.md architecture and the injected technical conventions. Make the smallest correct change.
- When an in-scope implementation detail is missing or an edit/test fails, follow Repair and Reverify below before deciding whether to hand off.
- After change for the task, self-verify its Acceptance bullets.
- Run the narrow check from technical steering when obvious for the changed behavior. Report the outcome.
- Proceed to the next task. Do not skip or reorder.

### Test Layers

Test work is the implementation of the active `feature.gherkin` scenarios: their step definitions, or the test that each scenario's `# File:` header names and that cites its `@SCN` tag, plus the production seams the steps need. The scenarios are the single acceptance layer, so a test that restates a scenario's AC only duplicates evidence: never add one. Add any other test only when the rendered Kept Test Layers rule allows it: it is of a kept type other than `bdd`, it covers a behavior that no scenario covers, and it is listed in the handoff's `justifiedTests` with its type and justification. When `e2e` is kept, a scenario's implementation may be an e2e test that cites its `@SCN` tag, for behavior only observable through the running app or UI. Such a test is the scenario's implementation and needs no `justifiedTests` entry; an `e2e` test without a scenario tag is justified like any other non-scenario test.

If a File(s) hint is incomplete or absent, continue from Acceptance and repository evidence. If a hinted path is denied, do not mutate it; report the conflict only when Acceptance cannot be satisfied through permitted paths.

## Changelog Entry

Read `steering/manifest.json`. When it declares `changelog.fragments.dir`, the project keeps changelog fragments: write this issue's entry as one file `<dir>/N.md`, named by the issue number only, and do not edit `CHANGELOG.md`. The file holds the bullets for this issue; every bullet ends with the citation `(#N)`, and lines that are not bullets are left out. Delivery (`prepare-version` for issue N) assembles only that file into `CHANGELOG.md`, under the heading of the issue's classification, and deletes it when the branch reaches the head of the merge queue, so branches in flight never conflict on the changelog. A project that declares no fragment directory keeps its existing `CHANGELOG.md` convention.

Never edit `VERSION` or its mirrors: the version is prepared at the head of the merge queue.

## Heavy Commands

Run the narrow check that covers the change, not the repository suite. When a command that steering marks as heavy, or any other long machine-heavy command, is needed, take capacity from the host-wide heavy-job pool (add `--cost <n>` when steering gives the command a cost) so concurrent sessions on this machine do not run heavy jobs on top of each other:

```bash
node <plugin-root>/scripts/sdlc-heavy-pool.mjs run --label "implement #N" -- <program> [args...]
```

The wrapper waits for a slot, reports how long it waited on stderr, runs the command and exits with its status.

## Repair and Reverify

1. Read the complete active requirements, design, tasks, and scenarios plus bounded relevant repository contracts and existing implementations. In a fresh `rN-implement` session, also consume the captured failure evidence and inspect preserved partial changes; retain the original `implement` step and handoff path.
   When the failure evidence is `review_findings`, it lists every finding of the review, of every severity (`blocking`, `major`, `minor` and any `info` note): repair all of them in this one pass, and keep the repair inside the files the findings name where the defects allow it, because a repair that stays inside that scope is re-verified against the findings and the repair diff instead of by a full review. When it is `queue_integration_conflict`, merge the remote default branch into the issue branch and resolve the named conflicts as **Resolve a merge conflict** below describes. While the merge is still in progress, run `bind` with the existing implementation subject (see **The implementation subject** below); bind checks only the paths that differ from the merged-in default-branch commit, so files the merge brings from the default branch do not count as this issue's changes. Then conclude the merge with `node <plugin-root>/scripts/sdlc-safe-recoveries.mjs commit-merge --issue N --step implement --spec specs/N-SLUG [--controller-run-id R]`, which requires `NMG_SDLC_PUBLICATION` with `passed:true`, then push and run `reconcile` with that same subject. The same conclusion applies to any in-progress merge of the remote default branch whose conflicts are all resolved. A `commit-merge` refusal is a publication failure: write the implement handoff under Commit and Push rule 5. Never conclude such a merge with raw `git commit`, and never add a commit only to carry the issue subject: the merge itself is the implement result. When it is `queue_gate_failed`, the pre-merge gate failed at the head of the merge queue: repair the failing validations named in the verification record.
   Map every `tasks.md` (and requirements) Acceptance bullet as already satisfied, remaining authorized work, or a still-blocked prerequisite before any edit. Skip every already satisfied task. Preserve `step:"implement"` and the implement handoff path. Completed work must not be reset or re-published. Preserve authorized partial changes.
2. Distinguish engineering work from unavailable authority. Missing internal code or an unspecified implementation detail is work to resolve within approved outcomes, not a reason to demand external implementation policy. Choose a conservative implementation supported by repository evidence and approved constraints; record the rationale and any necessary in-scope clarification in the active design.
3. Implement the repair and rerun the failing check plus the narrow checks covering affected behavior. If another repairable defect appears, repeat investigation, repair, and reverification under the same contract. Never weaken acceptance criteria, fabricate provider/calibration facts or verification evidence, or invent approval to make a check pass.
4. If repairable work remains for a fresh session, preserve useful partial changes and write `status:"failed"`, `intervention:false`, `reasonCode:"implementation_failed"`, `next:null`, `step:"implement"`. In `summary`, identify the remaining defect, attempted repairs, check commands/results, and next repair; list exact evidence and changed paths in `artifacts`. The existing controller owns fresh-session remediation; do not add a retry subsystem or attempt cap.
5. Escalate with `intervention:true` only when available tools and authorized repairs cannot resolve a genuine prerequisite: missing approved scope, required credentials or external evidence, conflicting safety authority, or publication failure. Name the exact missing prerequisite and attempted resolutions, not merely “missing policy” or “missing code”. Do not publish partial work as success.

**Repair a review's classes, not its instances.** A `review_findings` repair fixes what each finding breaks, so that the same defect cannot come back in the next round. Before any edit, restate each finding's `class` and the list of its instances (the finding's summary and its sweep). Then fix every instance, including any the sweep missed. A `redesign` finding gets the design its `remedy` names, which holds by construction (a single choke point, an allowlist, or failing closed); adding one more case to a list of cases does not repair it. For each defect fixed, show a test that fails before the fix and passes after it, or name why none can. When the handoff's `convergence.notConverging` is true, the approach has missed a class: replace it as the design requires, and add an always-check rule for each missed class to the project's `REVIEW.md` under **Always check**, so that the next review looks for the class. Record the restated classes, instances and test evidence in the implement summary.

Repair does not waive task completion, simplification, verification, or the commit/push/clean-tree/upstream-equality gates below. A failed handoff never advances to verify without satisfying commit/push/clean/upstream gates.

## Resolve a merge conflict

A conflict with work already merged on the default branch is engineering work, never the person's decision and never a reason for `intervention:true`. Resolve it so that every relevant spec still holds: this issue's spec and the spec of each merged issue whose work the conflict meets.

1. While the merge is in progress, run `node <plugin-root>/scripts/sdlc-conflict-context.mjs --project . --issue N --base <default>`. For each conflicted file (or, with no conflict marker left, each file both sides changed) it lists the merged-in commits and the issues whose `specs/M-*` they belong to. Read those specs' acceptance criteria and design for the behaviour the files serve, as well as this issue's.
2. Resolve each hunk so both sets of acceptance criteria hold. Keep the merged work's behaviour and add this issue's on top of it; never drop or weaken either side to make the conflict go away, and never edit another issue's spec. When the two sides express the same need differently, keep one implementation that satisfies both.
3. Run this issue's checks and the tests that cover the merged work in the conflicted files (the tests its spec's tasks and feature files name), then conclude the merge as the repair rules above describe. The verify review adds an `INTEGRATED-M` checklist row for each such spec, and the gate runs at the merged head.
4. Only when two approved specs cannot both hold, after you tried a resolution, write `status:"failed"`, `intervention:true`, `reasonCode:"spec_contradiction"`, quoting the two clauses that contradict each other and the resolution you tried. Every other unresolved conflict is `implementation_failed` with `intervention:false`: the controller sends it back to implement, and never to the person.

## The implementation subject

The implementation subject is the newest first-parent commit subject on the branch that is neither a merge nor a controller commit (`feat|fix: deliver issue #N`, its `Revert "..."`, `docs: record verification for #N`, `docs: record PR evidence for #N`):

```bash
git log --first-parent --no-merges --format=%s HEAD | grep -v -E '^(Revert "?)?((feat|fix): deliver issue #N|docs: record (verification|PR evidence) for #N)([^0-9]|$)' | head -n 1
```

## Structure Conventions

When the injected `project.structure` snippet has a `## File-Size and Code-Shape Conventions` section, follow it while you write: it is how the project keeps files small enough to review and to run in parallel, and no gate test enforces it for you. After all tasks and the simplification below, and before the commit, check every file this issue changed against each row that matches it. Repair a breach (for example, move a whole `describe` block to the sibling file with the most room), or, when the repair would break an approved acceptance criterion, keep the file and name it, the convention and the reason in the handoff summary. A project without that section has no conventions to check. `../../references/trusted-gate.md` describes the section.

## Pre-Publication Simplification

If this worker prompt includes the appended `# Simplify` workflow, execute that entire section now, after all implementation tasks and before any final verification, commit, push, or handoff write. Return here only after its narrow checks pass. Never defer simplification until after publication.

## Commit and Push Implementation

Complete this boundary before writing a passed handoff:

1. Choose the exact implementation commit subject before staging. It must use `feat:`, `fix:`, `docs:`, or `chore:` (optionally with a conventional scope/breaking marker), describe the change, and contain the concrete requested issue identifier (for issue {{issue}}, `#{{issue}}`; `#N` denotes this issue-number form). Never run the obsolete subjectless command `node <plugin-root>/scripts/sdlc-safe-recoveries.mjs bind --issue N --step implement --spec specs/N-SLUG [--controller-run-id R]`; implement `bind` rejects it with `publication_subject_unproven` before lease or scope inspection. Run `node <plugin-root>/scripts/sdlc-safe-recoveries.mjs bind --issue N --step implement --spec specs/N-SLUG [--controller-run-id R] --subject "<exact planned subject>"` after tasks and simplification to revalidate identity, outcome policy, denied paths, and the subject. Invoke the helper with a program-and-argument array; never interpolate the subject into shell source. Require `NMG_SDLC_PUBLICATION` with `passed:true`; treat returned `scope.allowedPaths` only as task hints. Failure stops before any staging, commit, or push.
2. When approved non-runtime changes exist, stage the exact observed non-runtime dirty path set after the outcome-policy deny check passes, verify the staged diff is non-empty, and commit once using the exact machine-checked subject from step 1. Use literal Git pathspecs and avoid restaging already-staged deleted rename sources. Read the current branch and upstream: the branch must start with `N-`; run `git push -u origin HEAD` only for this newly created commit with no upstream, otherwise `git push`. This normal first publication does not consume a recovery allowance. Preserve a failed push's commit and proceed to outcome reconciliation below; never repeat a manual push.
3. If the non-runtime worktree was already clean, do not commit or push directly. Do not rename, amend, or create a commit to satisfy the check.
4. Read the exact existing stage subject as **The implementation subject** below describes, so a tip that merges the default branch, or a controller commit, yields the issue's implementation subject rather than the merge or controller subject. It must equal the subject machine-checked in step 1 whenever this invocation created the commit. For clean existing publication and every first-push outcome, run `node <plugin-root>/scripts/sdlc-safe-recoveries.mjs reconcile --issue N --step implement --spec specs/N-SLUG --subject "<exact stage subject>" [--controller-run-id R]`. Use an argument-array process invocation; never interpolate the subject into shell source. Require `NMG_SDLC_PUBLICATION` with `passed:true`. The helper derives the observed commit path set, rejects denied paths or a mismatch, records that observed set as publication evidence, acknowledges only exact upstream HEAD with the expected stage subject, or consumes one `stage_publication` record before pushing a known clean-ahead commit without a duplicate commit or push.
5. Any unresolved staging, commit, branch, upstream, owner, or publication-proof failure writes the implement handoff with `status:"failed"`, `intervention:true`, `reasonCode:"implementation_failed"`, `next:null`, then stops. Never start verify from unpublished or uncommitted implementation.

## Validate Before Handoff

The pre-merge validations are the project's definition of "works". Run them here, while you still hold the context of the change, instead of leaving the first run to the merge queue: a failure found there costs a new implement stage, a new review and a new gate. Do this after the implementation is committed and pushed, so the validations see a clean tree.

1. **Run what you changed.** Before any validation, build the change and exercise the changed behaviour once the way a user or caller reaches it (start the service, call the endpoint, run the command, open the screen). A change that was never executed is not ready to hand off.
2. **Integrate the default branch.** Fetch it and merge `origin/<default>` into the issue branch, then push. Resolve a conflict as **Resolve a merge conflict** below describes. This is what the merge queue would do later; doing it now means the results below are for what will merge.
3. **Run the registered runner** from the checkout, with the controller run id from the worker header:

   ```bash
   node "<plugin-root>/scripts/sdlc-verify-steering.mjs" --project . --issue N --spec specs/N-SLUG --base <default> --stage implement [--controller-run-id R]
   ```

   `--stage implement` leaves each validation declared `preparedBy: "verify"` for verify: the runner lists it under `leftForVerify` instead of running it, because only the verify worker can prepare what it needs. It takes its own heavy-job capacity, so do not wrap it in the heavy pool. It is exempt from the 30-minute rule in the worker header. Write no verification report and run no finalizer: those belong to verify.
4. **Read `.nmg-sdlc/verification/N.json` when it exits non-zero.** A validation that failed because of the change is a defect: follow Repair and Reverify, commit and push the repair through the boundary above, and run the runner again. A result the runner left for verify (`effectiveStatus: "left_for_verify"`, listed in `leftForVerify`) is not a failure and is not a defect of the change: do not repair it, because verify prepares and runs it at the head that merges. It carries forward every passed result that does not depend on what the repair touched (recorded as `carried`), so a rerun repeats only what the repair could have changed. Never pass `--fresh true` to force a rerun, and never delete the record.
5. **Hand off when the runner passes.** A run that exits 0 with only `leftForVerify` results passes: name those validation ids in the handoff summary as left for verify. Also hand off, saying so in the handoff summary, when what remains is not a defect of the change: a rejected selection (`selection.rejection`, which verify escalates and which is never fixed by editing source or steering), or a result left `incomplete` by the environment (a provider crash, a device or service that is down) after one retry. When the same validation still fails after three repairs based on different causes, write the failed handoff under Failure Modes with the evidence instead of trying a fourth.

The merge-queue gate still runs through the same runner at the head delivery merges. When only the version step, documentation or paths a validation does not depend on changed since your run, it carries your results instead of running them again; anything else runs again there.

## Write Handoff

Write `.nmg-sdlc/handoffs/N-implement.json` :

{
  "schemaVersion": 1,
  "issue": N,
  "step": "implement",
  "status": "passed",
  "intervention": false,
  "summary": "All tasks from tasks.md executed for #N",
  "artifacts": [ list of created/modified paths ],
  "next": "verify",
  "reasonCode": null,
  "justifiedTests": []
}

`justifiedTests` is optional: omit it, or leave it empty, when every test added is a scenario implementation. It is always empty in a project whose Kept Test Layers rule keeps only `bdd`. Each entry names one added non-scenario test by `path`, a `type` that the rendered Kept Test Layers rule keeps (never `bdd`), and a non-empty `justification`, for example `{ "path": "path/to/test", "type": "unit", "justification": "behavior no scenario covers" }` in a project that keeps `unit`. `validate-handoff` checks only the shape, so a type the project does not keep passes it but is flagged by verify.

Print exactly:
NMG_SDLC_HANDOFF: .nmg-sdlc/handoffs/N-implement.json

Summary output:
Implementation complete for issue #N.
Tasks completed.
Files: ...
Justified tests: ... (or none)
Next: execute verify

## Failure Modes (always produce handoff before stop)

- Any precondition fail: spec_not_approved, no_issue_number, etc. with intervention:true
- Remaining repairable implementation/detail/edit/test failure: use `implementation_failed`, `status:"failed"`, `intervention:false`, `next:null` with evidence and attempted repairs as specified in Repair and Reverify.
- Genuine unresolved authority/scope/credential/evidence blocker or any publication failure: use `implementation_failed`, `status:"failed"`, `intervention:true`, `next:null` with the exact prerequisite and attempted resolutions. Preserve the specific precondition reason codes above.
