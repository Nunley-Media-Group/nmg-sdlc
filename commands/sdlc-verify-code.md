---
description: "Verify implementation against the approved spec"
argument-hint: "[#N]"
model: opus
---

Plugin paths: `${CLAUDE_PLUGIN_ROOT}` is the installed nmg-sdlc plugin root. Read packaged files by their `${CLAUDE_PLUGIN_ROOT}/...` path.
- In the inlined `verify-code` workflow, relative paths such as `references/...`, `templates/...`, `checklists/...`, and `agents/...` resolve under `${CLAUDE_PLUGIN_ROOT}/workflows/verify-code/`.
- `../../references/...` resolves under `${CLAUDE_PLUGIN_ROOT}/references/`, and a path beginning `workflows/` resolves under `${CLAUDE_PLUGIN_ROOT}/`.
- Paths such as `specs/`, `steering/`, and `.nmg-sdlc/` name files in the current project, not in the plugin.


# Verify Code

Verification has two phases, always in this order:

1. **Review** — read the change against the Approved spec and the recorded validation evidence, and complete the review checklist. The review starts no test suite, build, project script or steering validation, except the narrow checks that cover a repair it makes in place. A review with a `blocking` or `major` finding, a failing row, or a `minor` finding that names no files goes back to implement in one handoff. Under `/sdlc-execute`, a review whose findings are all `minor` and name their files is not repeated once the repair lands inside those files: the branch goes to the gate. The repair is made by implement, or by this worker in place and settled (Phase 1, *Repair in place*).
2. **Gate** — run the pre-merge steering validations once, write the report and finalize. Implement has usually run them already; the runner carries each of those results that still holds for this head and runs the rest.

A review that hands back ends verification before any validation starts. Defects that reading the code and the recorded evidence can find must be found here, not one per gate cycle.

Under `/sdlc-execute` the worker header names the phase (`Verify phase: review` or `Verify phase: gate`); do only that phase. The gate phase is dispatched when the branch is at the head of the repository's merge queue, with the default branch already integrated and the version already prepared, so the validations run once against what will merge. Standalone `/sdlc-verify-code #N` runs the review and, when it passes, continues into the gate.

No user questions.

## Spec and Context Load

1. Resolve N from arg or current branch name (^\d+-).

2. A leftover `spike` label is not a skip or fail reason. Verify the approved `specs/{N}-{slug}/` package.

3. Resolve spec dir: glob "specs/", first dir whose basename starts with "N-" (leading number match).
   Read frontmatter **Issue**: #N and **Status**: Approved from requirements.md design.md tasks.md feature.gherkin (as applicable).
   Any mismatch or missing Approved → failed handoff reasonCode:"spec_not_approved" intervention:true step:"verify"

4. Load and validate `steering/manifest.json` and its registered modules/snippets/extensions. `steering_manifest_missing` or any invalid runtime is an `Incomplete` ceiling. Do not fall back to `steering/product.md`, `steering/tech.md`, or `steering/structure.md`.

5. Read the verification report template from references/report-format.md and checklists/* for the architecture areas.

Before reviewing, running verification, modifying code, or generating a report, bind the durable verify owner:

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/sdlc-safe-recoveries.mjs" bind --issue N --step verify --spec specs/N-SLUG [--controller-run-id R]
```

Use the exact worker-header invocation id when present; omit it only for standalone work. Require `NMG_SDLC_PUBLICATION` with `passed:true` from current issue, branch, Approved spec and publication scope. The lease is only a mutex; historical owner records and `run.json` never authorize or veto verification.

When the worker header provides a non-empty controller run id, replace every bracketed `[--controller-run-id R]` below with `--controller-run-id R` using that exact value. Omit the option only for standalone verification.

## Phase 1: Review

### Open the checklist

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/sdlc-review.mjs" init --issue N --spec specs/N-SLUG --base main [--controller-run-id R]
```

This writes `.nmg-sdlc/verification/N-review.json` for the current HEAD and prints its rows. The checklist holds one row for:

- each acceptance criterion of the issue's delivery slice (`AC1`, …);
- each functional requirement (`FR1`, …);
- each error and state path the design names (`DP1`, …). When none could be extracted there is a single `DP0` row: read design.md, add one `design-path` row per error or state path it names, then record `DP0`;
- `INTEGRATED-M`, one per already-merged issue M whose work this branch's merges of the default branch resolved or combined with (from `sdlc-conflict-context.mjs`): read `specs/M-*` and check that every acceptance criterion of that spec served by the named files still holds at this head and that its tests ran in the recorded validations. A merged behaviour the resolution dropped or weakened is a `major` finding;
- `CONSUMERS`: every consumer of an identifier, job name or contract the change introduces or extends. Find them (search for each new or changed name across code, configuration, workflows, CI and documentation), add one `consumer` row per consumer found, then record `CONSUMERS`. A new name that nothing registers, schedules, imports or documents is a finding.

`mode` is `full` or `scoped`:

- `full` — evaluate every row.
- `scoped` — this review follows a repair of an earlier review's findings, and the repair stayed inside the files those findings named. Rows marked `carried` keep their earlier verdict. Re-check each listed `previousFindings` entry, the rows with no verdict, and the `REPAIR` row, which covers the repair diff (`repairPaths`) for new defects.
- When the repair touched files outside the findings' scope, `init` reports `fullReviewBecause` and the review is `full` again.

To see the scope without opening a checklist, run `node "${CLAUDE_PLUGIN_ROOT}/scripts/sdlc-review-scope.mjs" --issue N`. It is read-only and prints `{ "mode": "scoped", "priorHead", "findings", "repairPaths" }`, or `{ "mode": "full" }` with `outsidePaths` when the repair reached outside the findings' files.

### Run the four lenses

The review is four lenses over the same change. Run them in parallel as subagents where a subagent tool is available, each given the spec, the diff against the base and its lens; otherwise run them one after the other. Merge their results into the one review record.

| Lens | It answers |
|------|-----------|
| `acceptance` | Walk every acceptance criterion and functional requirement from the entry point a user or caller actually uses to the observable result. Does the change do what each one says? Did every task produce what it lists? |
| `failure-paths` | For every error and state path the design names, and every consumer: what happens on failure, on empty or malformed input, on a retry, on a crash between two steps, on concurrent use? Apply the security, performance and error-handling checklists. |
| `test-quality` | Does each criterion's test exercise the path the criterion is about, or a mock of it? Would the tests fail if the behaviour were wrong? Apply the testability and SOLID checklists. |
| `correctness` | Apart from the spec, is the changed code correct: logic errors, wrong conditions, off-by-one, unhandled values, races, resource leaks, broken contracts with callers? |

**Find, then verify.** Each lens reports every defect it finds, each with a `severity` and a `confidence` (`high`, `medium` or `low`), and leaves nothing out for low confidence or low severity: a doubtful finding is recorded with `confidence: "low"`, not held back. A separate verification pass then reads the code for each finding and either confirms it or drops it, recording the reason for each drop under `dropped`. The verification pass drops only what it can refute and never changes a severity. Finding and verifying are separate steps so that a lens does not filter its own output.

**Each lens enumerates what it checked.** Before a lens is `complete`, its `checked` list names what it covered, one entry per item. An entry is a non-empty string or a non-empty object (a trace row or a matrix cell with its fields), whichever records the item plainly:
- `acceptance`: one trace per criterion and requirement: its entry point, the `file:line` that does it, its test, and whether the result is observed.
- `failure-paths`: for every new or changed input, I/O call or state change, the matrix of error, timeout, missing, malformed or out-of-range input, partial write, crash and restart, retry and idempotency, and concurrent use, with an outcome for each cell.
- `test-quality`: for every new or changed branch, a named mutation and the test that would fail on it, or a finding that none would. Each mock on the path under test is flagged.
- `correctness`: the `/code-review` run (or the hand review) and each confirmed lead.

**Every class is swept for siblings.** For each defect, `class` states the rule it breaks in general terms (for example, "a test result is reused after a change it depends on"), not the single instance. `sweep` says where you searched (the change and the code it reaches), widened until a pass found nothing new, and what it found. Record every sibling found as an instance in the finding's summary. A confirmed `blocking`, `major` or `minor` finding without `class`, `sweep` and `confidence` is refused; an `info` note needs none of them.

**Name a design that holds by construction.** When the code enumerates the ways something can happen (a denylist), listing cases cannot close the class. Set `remedy` to `redesign` and name a design that holds by construction: a single choke point, an allowlist, or failing closed. Otherwise `remedy` is `fix`.

**A re-review checks the repair.** A review opened after a review that closed with findings at an ancestor head is the next round: its `round` is the previous round plus one. The first review, and a review after a passed one, is round 1. In round 2 or later, confirm each `previousFindings` entry is fixed (or record it `unfixed`), review the repair diff for defects it introduced (`regression`), and tag each finding's `origin`: `unfixed`, `regression`, or `missed` (present at the earlier reviewed head, and no earlier round named it). A `missed` finding means the approach is not converging, and the handoff says so.

**REVIEW.md applies to every lens.** When the project root has a `REVIEW.md`, all four lenses apply its Important definition, its always-check rules and its evidence rules. Its do-not-report rules, its nit cap and any wording that summarizes repeats as a count never shorten the review record or relax a spec row: report every instance.

**The correctness lens uses `/code-review` where it exists.** When this session can invoke Claude Code's `code-review` skill (it is in the skill list the `Skill` tool offers), invoke it with the arguments `xhigh <diff target> --max-findings all`, the level always typed so that every candidate is returned rather than a sample: the issue branch against `baseRef` in a `full` review, or the files in `repairPaths` in a `scoped` one. The `code-review` skill remembers the last typed level and `--max-findings` choice for later interactive `/code-review` runs in this environment, so say in the lens `summary` that it ran at `xhigh` with `--max-findings all`; a person who wants their own defaults back passes `--max-findings default` on their next run. Never pass `--fix` or `--comment`: this lens reads and records, and never edits code, posts to the pull request or starts a test. Treat each finding it returns as a lead for the verification pass, not a verdict: read the code it names, confirm it or drop it with a reason, and record each confirmed one with `lens: "correctness"`, the files a repair would touch, its severity (`blocking` for a defect that breaks behaviour, otherwise `major`, `minor` or `info`), its class, its sweep and its confidence. When the skill is not available here, review the diff for correctness yourself; only when you cannot review it at all, record the lens `status: "not_run"` with a `summary` that says why. `correctness` is the only lens that may be `not_run`. When the project root has a `REVIEW.md`, `/code-review` reads it; when you review by hand, follow its rules too (what not to report, what counts as a behaviour-breaking defect, the nit cap). It never relaxes the spec rows or the other lenses.

### Read; do not run

The review judges the code and the spec against evidence that already exists. Implement ran the validations before it handed off, and the gate carries or reruns them, so a run started here repeats that work, can take many minutes, and can leave a build lock or a device behind for the next stage.

- Do not start a project test suite or a single test, a build, a device, emulator or simulator run, a project test or build script, or any steering validation. Calling it a probe does not change that. The one exception is the narrow check that covers a repair made under *Repair in place*, which the review runs on the files that repair changed.
- Use read-only inspection: `Grep`, `Read`, `git diff`, `git log`, `git show`, and the review scripts named in this phase.
- Read the recorded validation evidence instead of producing it: `.nmg-sdlc/verification/N.json` (each result's status, head, `carried`, `reused` and `durationMs`), the log paths it names, and the implement handoff.
- When that evidence is missing, was recorded for a different head, or does not prove a criterion, record a finding that names the gap and the validation that should have produced it. Implement or the gate then produces the evidence; the review does not.

The one run this phase allows is the plugin exercise below, which takes a slot from the host-wide pool:

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/sdlc-heavy-pool.mjs" run --label "exercise #N" -- <program> [args...]
```

For plugin changes (detect via git diff on workflows/ and agents/) follow exercise-testing.md: from a disposable project run `node "${CLAUDE_PLUGIN_ROOT}/scripts/exercise-claude.mjs" --cwd <project> -- /sdlc-NAME [args]`, which loads this checkout through `claude -p --plugin-dir ${CLAUDE_PLUGIN_ROOT}`. Preserve the prior dry-run contract and use state-based termination without a wall-clock deadline.

### Record every row, lens and finding

Edit `.nmg-sdlc/verification/N-review.json`:

- Every row gets a `verdict` (`pass`, `fail`, `partial`, `not_applicable`) and `evidence` naming what was read (file and line, or the recorded validation result and its head).
- Every acceptance row also gets `exercised`: `real_entry_point` when its test drives the real entry point, `mocked` when its tests mock the path the criterion is about, `not_exercisable` when the project cannot exercise it. Exercise each criterion through the real entry point where the project allows it.
- Every lens gets `status: "complete"`, a one-line `summary` and a non-empty `checked` list (the enumeration above). Only `correctness` may instead be `status: "not_run"`, with a `summary` saying why. A record opened before the fourth lens existed gets a `correctness` entry added.
- Every defect is one entry in `findings`: `{ "id", "lens", "severity", "confidence", "class", "sweep", "remedy", "origin", "rows", "files", "summary" }`. `severity` is `blocking`, `major`, `minor` or `info`; `confidence` is `high`, `medium` or `low`; `class` and `sweep` are as the sweep rule above; `remedy` is `fix` or `redesign`; `origin` is required from round 2. An `info` note needs only `id`, `lens`, `severity`, `rows`, `files` and `summary`. `rows` names the checklist rows it breaks; `files` names every file a repair would touch. Record all of them — do not stop at the first, and do not hold minor ones back for a later pass.
- Every refuted lead is one entry in `dropped`: `{ "lens", "summary", "reason" }`. A dropped lead without a `reason` is refused.

Under `/sdlc-execute`, do not edit source in this phase, except for the repair *Repair in place* allows for a review whose findings are all `minor`: every other finding goes back to implement. Standalone, a safe and local fix may be applied (invoke the `skill-creator` skill with the `Skill` tool before any skill-bundled edit); a fix moves HEAD, so run `init` again afterwards.

### Close the review

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/sdlc-review.mjs" finalize --issue N --spec specs/N-SLUG [--controller-run-id R]
```

- `NMG_SDLC_REVIEW_REFUSED` with `reasonCode: "review_checklist_incomplete"` — a row, lens or finding is unevaluated, a complete lens has an empty `checked` list, a finding lacks its class, sweep or confidence (or its origin from round 2), a `remedy` is neither `fix` nor `redesign`, or a dropped lead has no reason; no handoff was written. The output names each one in `unevaluated`. Evaluate them and run `finalize` again. A review cannot be handed back, or passed, with a row left blank.
- A failed handoff with `reasonCode: "review_findings"` and `next: "implement"` — at least one finding is `blocking` or `major`, a `minor` finding names no files, or a row is `fail` or `partial`. The handoff and `.nmg-sdlc/verification/N-review.md` carry every finding, with each one's class, sweep, confidence, origin and remedy. The handoff carries `round` and `convergence` (`{ round, missed, classes, notConverging }`); when `notConverging` is true, its summary begins with the instruction to replace the approach for each missed class, fix every instance, and add an always-check rule for that class to the project's `REVIEW.md`. Print the `NMG_SDLC_HANDOFF:` line unchanged and stop: no validation runs.
- A failed handoff with `review_findings` that also lists `repairInPlace` — every finding is `minor`, names its files, and no row failed. Under `/sdlc-execute` the worker does not stop here: it runs *Repair in place* below. Standalone, print the line and stop, as for any other hand-back.
- A passed handoff with `next: "verify"` — the review has no finding above `info`. The record and the handoff list in `mockedEntryPoints` each criterion whose tests mock the path under test, and the summary names them and any `info` note. Under `/sdlc-execute`, print the `NMG_SDLC_HANDOFF:` line unchanged and stop; the controller queues the branch and dispatches the gate. Standalone, continue with phase 2.

### Repair in place

Under `/sdlc-execute`, a review that handed back only `minor` findings (`repairInPlace`) is settled by this same worker. A `minor` finding that names its files is a small, local repair, and sending it back through implement would repeat the full validation and a second review for a change the gate checks anyway. Settling it here keeps the branch moving with one review.

1. Repair each listed finding inside the union of its `files`, covering the finding's whole class and every instance the review found. Stay inside those files: settle accepts the repair only when it changed a file of each repaired finding and nothing outside the files they name.
2. Run the narrow checks that cover the changed files: the tests the spec's tasks and feature files name for them. Take capacity from the heavy-job pool for any heavy command, as write-code does. Leave the pre-merge validations to the gate.
3. A finding whose repair needs any other file is not repaired on this branch. File a follow-up issue for it in this repository through REST, with `gh api --method POST repos/{owner}/{repo}/issues`: the title from the finding, a body that holds the finding, its files, the reviewed head and `Follow-up from #N`. Keep each issue's URL.
4. Commit and push the repair through the implement publication boundary, as write-code does: `node "${CLAUDE_PLUGIN_ROOT}/scripts/sdlc-safe-recoveries.mjs" bind --issue N --step implement --spec specs/N-SLUG --subject "fix: repair minor review findings for #N"` (with `--controller-run-id R` when the controller gave one), stage the changed paths, commit once with that exact subject, push, then `reconcile` with the same subject. A refusal from the helper is a publication failure: do not settle.
5. Settle the review and print its handoff line:

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/sdlc-review.mjs" settle --issue N --spec specs/N-SLUG [--follow-up ID=URL ...] [--controller-run-id R]
```

   Pass one `--follow-up ID=URL` for each finding you filed an issue for. Settle is the check on the repair: it refuses unless the branch is clean and pushed, each finding that was not deferred changed one of its files, and the repair stayed inside the files of the findings it repaired.

The outcomes:

- A passed handoff with `next: "verify"` — the controller prints `#N: minor review findings repaired in place; review not repeated` and dispatches the gate at the head that merges. The gate runs the pre-merge validations there, carrying only the results whose dependencies did not change, exactly as for any other head.
- `NMG_SDLC_REVIEW_REFUSED` with `reasonCode: "review_settle_refused"` — settle leaves the failed handoff from `finalize` in place and names a `reason`, adding each `--follow-up` it was given to that handoff's summary. Print that handoff's `NMG_SDLC_HANDOFF:` line and stop: the controller sends the branch back to implement with `review_findings`, and the summary is the evidence implement receives, so a follow-up issue you filed reaches implement and can be closed once it repairs that finding. Do not edit the handoff yourself.
- Any repair or publication step that fails before settle — when you already filed a follow-up issue, still run settle with its `--follow-up` so the issue is recorded; settle then refuses. Otherwise print the failed handoff's line and stop. Either way the branch goes back to implement, the same hand-back.

## Phase 2: Gate

Run this phase only after a passed review of the current source. Do not repeat the review.

When `steering/manifest.json` declares the top-level `selection`, first resolve the change selection, so any work it names (such as a project snippet's live surface exercises) can run before the gate:

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/sdlc-verify-steering.mjs" --project . --issue N --spec specs/N-SLUG --base main --mode select [--controller-run-id R]
```

It prints `{ ok: true, selection, explanation }`, where `explanation` is the selection explanation text it also writes to stderr, and stores the selection; the gate below reuses it while the head, the change, the steering and the prompt are unchanged, so headless Claude is asked once per gate run. Then run the gate:

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/sdlc-verify-steering.mjs" --project . --issue N --spec specs/N-SLUG --base main [--controller-run-id R]
```

Read `.nmg-sdlc/verification/N.json`. The same runner is mandatory for interactive and execute verification. It runs the pre-merge validations (`--tier pre-merge`, the default):

- In a project whose validations declare no `tier`, every required validation runs, as before, and each result records `tier: null` and `selection: null`.
- In a project that declares tiers, the `change` tier runs and the `full` tier is recorded as skipped before merge; `/sdlc-verify-full` runs it on demand.
- With a top-level `selection`, one headless Claude call (the bundled `gate:selection` prompt plus project snippets routed to it, on the `steering/sdlc-models.json` `selection` model, default `opus` at `medium`) names the absolute minimum set of tests and surfaces that proves the change works, as `{ mode: "selected", tests, surfaces }`, for every test type the project's steering describes (unit, BDD, integration, end-to-end, Robot Framework or any other runner). There is no `all` answer, and nothing runs the whole suite. A `change`-tier `builtin.command` validation with `selection: true` runs its command with the selected tests appended to its `args`. A changed path matching `fallbackPaths` is named to the call as a fallback path, and the call selects its tests like any other change. A failed, timed-out, malformed or unsafe answer is retried up to 3 times; when every attempt fails the selection is `failed`, no selected validation runs, and the gate rejects it as `selection_failed`. Each result records `tier` and `selection`: `{ provider, reason, fallbackPath, selectedCount }`; the artifact's top-level `selection` records the prompt provenance, model, effort, reason, tests, surfaces, `requiredSurfaces`, `guidanceSupplied` and `rejection`.
- A validation named in a surface's `validations` runs only when one of its surfaces is selected; otherwise it passes as `surface_not_selected`. An opted-in validation is never surface-bound (the steering runtime rejects the overlap), so the selected tests always run. Project providers receive `changedPaths` and `selection: { mode, reason, surfaces }`.
- The selection is checked deterministically. A changed path outside `docPaths` matching a surface's `sources` must have that surface selected (`selection_surface_missing`). An empty selection passes (`selection_empty`) only when every changed path that still exists matches `docPaths` (so a deletion-only change may select nothing); otherwise it is `selection_empty_code_change`. After the selected tests pass, the `steering/test-coverage.json` coverage command runs for them, and every changed executable (or non-blank) line of a reported path must be hit (`selection_uncovered`, recorded as `coverage: { changedLines, hitLines, uncovered }`). Every changed path must be accounted for by the coverage report, a selected test, a selected surface, `docPaths` or `fallbackPaths` (`selection_unaccounted`); a path the change deletes is accounted for, since nothing of it is left to cover. A rejection fails the affected validations and names the surfaces, lines or paths.
- A validation marked `heavy` waits for capacity in the host-wide heavy-job pool; the result records `heavy: { slot, waitedMs }`, plus `cost` when steering declared one.
- When the runner is run again for an unchanged head, working tree, spec, steering and selection, a command or project-provider result that passed in the previous run is reused and recorded with `reused: { generatedAt }`, so a rerun repeats only what did not pass. At the same head the selected tests of a `selected` run always run; at a later head they are reused one by one (the per-test bullet below). Do not pass `--fresh true` unless a result must be produced again; never delete the verification record to force a rerun.
- A passed result recorded at a clean ancestor head, for the same spec, steering and validation configuration, is carried to the current clean head when nothing the validation depends on changed in between, and recorded with `carried: { fromHeadSha, generatedAt }` (and `reused`). Paths matching `docPaths`, the verification report, `.nmg-sdlc/` files and files whose whole change is the project version step never count as changes. The carry is decided per validation by what that validation declares: the paths of its `changed_paths` condition and the `sources` of its surfaces. One that declares neither depends on every path. So a changed `fallbackPaths` file stops only the carries of the validations that depend on it. An opted-in validation of a `selected` run is carried as a whole only when the earlier run ran every test now selected inside its paths; otherwise the per-test bullet below decides. When no counted path changed since a whole passed gate, the whole record is carried (top-level `carried: { fromHeadSha, generatedAt, changedSince }`) with no selection call and no coverage run; any counted path, a changed fallback path included, stops that whole-gate carry. In the report, name each carried result as carried and give the head it ran at.
- A `selected` run at a later clean head reuses its selected tests one at a time, from the record `.nmg-sdlc/verification/N/test-reuse.json` that the last passing, checked selected gate on a clean tree wrote. A test is reused, at the head it passed at, only when every changed path is its own file or a file an earlier selected test covered or read, and no file it covered or read (nor a path under a directory it listed) changed since. Every other selected test runs again, and the coverage command runs only those. When the plan cannot place a changed path, every selected test runs again. The full rules, the reason names and what a project declares to benefit are in `references/steering-schema.md`, "Reuse across heads". In the report, name each reused test with the head it passed at, and each test that ran again with its reason.
- Each result that ran records `durationMs`, and the record carries `startedAt` and `durationMs`. Give each validation's duration in the report's test results.

Use the `coverage` summary to distinguish zero declarations from missing evidence: `declared: 0`, `recorded: 0`, and `complete: true` is a complete gate with no project-specific validations, while `complete: false` means declared results are missing, duplicated, or unknown and caps overall status at `Incomplete`. A required `failed` result caps status at `Fail`; required `incomplete`, runtime/provider/config errors, crashes, explicit cancellation, confirmed process loss, malformed output, stale identities, or applicable provider self-skips cap it at `Incomplete`. `Pass` and `PR Evidence Pending` are forbidden unless coverage is complete and every applicable required validation has a terminal result.

Required local `builtin.command` validations run first; if any fail or are incomplete, later project providers are recorded as required `incomplete` with summary `deferred until required local validations pass`.

PR-only obligations: if present use the readiness rules from references (PR Evidence Pending allowed only when all local pass).

### Generate and persist the report

Include exactly one standalone `**Verification head**: <40-character current HEAD>` line for every newly generated report, including initial verification and mixed local/external failure.

Use references/report-format.md + checklists/report-template.md to build:
specs/N-SLUG/verification-report.md

With sections: executive summary, deterministic steering artifact and ceiling, AC checklist with evidence (from the review record, naming each criterion whose tests mock the path under test), architecture scores + findings (score each checklist area 1-5 from the lens results, average reported), test results with each validation's tier and selection, real smoke lifecycle evidence when required (repository.nmg-sdlc-smoke preserved), fixes, remaining issues, overall status (Pass | PR Evidence Pending | Partial | Fail | Incomplete)

Write the file using write tool or node cat.

Then post it through the REST API (cloud sessions refuse GraphQL, so never `gh issue comment`; `gh api` fills in `{owner}` and `{repo}`):
```bash
gh api repos/{owner}/{repo}/issues/N/comments --method POST -f body="$(head -c 20000 specs/N-SLUG/verification-report.md)"
```

### Finalize verification

The controller owns report publication and the verify handoff. Never write handoff JSON, commit, or push directly.

Run:

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/sdlc-finalize-verification.mjs" --issue N --spec specs/N-SLUG [--queue-gate] [--controller-run-id R]
```

Pass `--queue-gate` in the gate phase under `/sdlc-execute`; standalone verification omits it. With it, a gate that is not green, other than PR Evidence Pending, fails with `reasonCode: "queue_gate_failed"` instead of `verification_not_ready`.

A gate whose artifact records a selection `rejection` finalizes, with or without `--queue-gate`, as `reasonCode: "selection_escalation"`, `intervention: false`, `next: "verify"` and `escalation: { kind: "selection", reasonCode, uncovered, missingSurfaces, unaccounted, truncated }`, each list capped at 200 entries and `truncated` counting the rest. A selection gap is not a code defect: report it truthfully and do not edit source or steering to make it pass. `/sdlc-execute` presents it to its supervising session, and that session's redispatch guidance is appended to the rerun's selection prompt.

The finalizer requires complete passing manifest-registered results, exact source/steering/spec identity, and the current truthful Pass report. A failed push is reconciled by the actual clean commit and exact upstream head with no force and no one-use allowance. Reinvocation with an unchanged report-only publication acknowledges the same passing source-parent gate without another commit; a changed implementation head requires the full registered gate.

Print the controller's `NMG_SDLC_HANDOFF:` line unchanged. A passed handoff exists only after the exact Pass report and complete passing registered results are published at the source head and the branch is synchronized. Fail, Partial and Incomplete remain failed handoffs and route to implementation diagnosis. Under `/sdlc-execute` a failed gate (`queue_gate_failed`) takes the branch out of the merge queue, so the next entry proceeds. PR Evidence Pending requests draft evidence collection without ready or merge, then fresh final verification.

`spec_not_approved`, `verification_publish_failed`, lease failure, missing/unsafe report or artifact, and unavailable required steering evidence remain blockers. Never rewrite a handoff to bypass live scope, current registered evidence or publication identity. Every Fail/Partial/Incomplete or failed required local result returns to diagnosis and reruns the gate after the cause changes; never promote a pending or failed report to passed handoff without fresh green at the exact source head.

## Smoke Requirement

The registered `repository.nmg-sdlc-smoke` (and project.nmg-sdlc-smoke) is always-applicable when declared; require its real passing result (with local prerequisites green) for full-green verification. Diagnose provider failure and repair the cause; never replay unchanged smoke for attempt consumption.
