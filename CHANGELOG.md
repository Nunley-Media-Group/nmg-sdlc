# Changelog

All notable changes to this project will be documented in this file.

## Versioning Policy

This project uses semantic versioning driven by issue labels (`bug` → patch, `enhancement`/unmatched → minor, explicit-only major) via `scripts/bump-version.mjs`, syncing `VERSION`, `CHANGELOG.md`, and mirrors declared in `AGENTS.md`.

## [Unreleased]

## [6.16.0] - 2026-12-28

### Internal

- Add deterministic Tier 2 proof guardrails blocking silently relaxed visual-parity thresholds and enforcing optional motionVideoRequiredPaths, requiredLiveSurfaces, and requireUnscriptedCheck checks across record-tier2 and pretool-guard. (#887)

## [6.15.0] - 2026-12-27

### Internal

- Add opt-in per-repo fileBloatIgnorePaths exemptions (skipping only builtin:file-bloat) and per-repo/per-surface visualParity threshold config with verticalOffsetSearchPx alignment normalization. (#885)

## [6.14.0] - 2026-12-27

### Internal

- Add issue-aware Stitch Canvas hygiene, backward-compatible ETag pinning with off-canvas baseline resolution, open-issue Stitch node overlap detection, copy-on-write bounded .baselines/ management, and stale-mock writeback guards. (#883)

## [6.13.0] - 2026-12-27

### Internal

- Enshrine autonomous stale-mock reconciliation grounded in git log and GitHub issue history, plus fail-closed remediation, in plugin rules and skills. (#881)

## [6.12.1] - 2026-12-27

### Internal

- Fix diff-hygiene stack overflow on diffs exceeding 120k added lines (#879)

## [6.12.0] - 2026-12-27

### Internal

- Add Stitch visual/color/font parity scripts, Tier 1/Tier 2 gates, and mandatory Canvas hygiene rule (#877)

## [6.11.0] - 2026-12-26

### Features

- Require inspecting git history and fixing every encountered failing test rather than waiving pre-existing failures (#875)

## [6.10.0] - 2026-12-26

### Features

- Require clean working trees and configured live verification checks before merging while preserving valid approvals across clean rebases (#873)

## [6.9.0] - 2026-12-26

### Features

- Require live end-to-end verification before merging pull requests and strengthen delivery review checks (#871)

## [6.8.0] - 2026-12-25

### Features

- Automatically clean up temporary issue workspaces and merged local branches after delivery merges to main (#869)

## [6.7.0] - 2026-12-24

### Features

- Add code and user experience impact analysis, architecture guidance, and automatic Google Stitch mockup updates when drafting issues (#867)

## [6.6.0] - 2026-12-19

### Features

- Check existing open issues for duplicates and overlaps before creating new issues (#865)

## [6.5.0] - 2026-12-17

### Features

- Add Google Stitch Canvas mockup and design-system verification support for UI issues (#863)

## [6.4.0] - 2026-12-17

### Features

- Separate plain-language release notes from internal changes when bumping versions (#861)

## [6.3.0] - 2026-12-15

- Add deterministic anti-slop delivery bar, repo lifecycle hooks, and PreToolUse guards (#858)

## [6.2.0] - 2026-12-13

- Add stale-test cleanup sweep to sdlc-deliver (#856)

## [6.1.0] - 2026-12-12

- Harden versioning mirror detection, YAML support, and onboarding drift checks (#853)

## [6.0.0] - 2026-12-11

### Changed (BREAKING)

- Rebuilt `nmg-sdlc` as a harness-agnostic plugin for Claude Code (CLI + Projects 2.0), Google Antigravity, and OpenAI Codex with multi-harness manifests (`plugin.json`, `.claude-plugin/plugin.json`, `.codex-plugin/plugin.json`), 4 outcome-driven skills (`sdlc-deliver`, `sdlc-draft-issue`, `sdlc-onboard`, `sdlc-retro`), `rules/AGENTS.md`, and 4 zero-dependency REST ESM scripts (`bump-version.mjs`, `gh-issue-deps.mjs`, `ready-set.mjs`, `validate-plugin.mjs`).
- Removed committed `specs/`, `CLAUDE.md`, `steering/manifest.json`, `hooks/register.ts`, `.nmg-sdlc/` daemon state, and repo-side SDLC contribution-gate workflows; previous v5 source is preserved on tag `v5-legacy` and branch `legacy/v5`.

## [5.0.0] - 2026-12-09

### Changed (BREAKING)

- Breaking: delivery is one headless controller per issue, `scripts/sdlc-execute.mjs #N`: implement in one `claude -p` session, review and gate in parallel on the same head, one repair round for proven defects, then merge under a short merge lock. `/sdlc-execute` only starts it and reports; there is no supervising session, no stage subagents and no Opus requirement. Migration: run `/sdlc-upgrade-project`, which offers to drop the legacy `start` and `deliver` entries of `steering/sdlc-models.json`, move `[Unreleased]` changelog bullets to `changes/<N>.md` fragments, and flag independent validations `concurrent` (#815)

### Added

- A gate failure the machine caused (a missing tool, a crashed runner, a network error) is remediated and retried in place and recorded as an environment failure, not a code failure (#797)
- After a failed gate only the failed and affected cases run again, and a failed case gets one immediate retry; a pass on retry is reported as flaky (#799)
- Required validations may run `concurrent`, an unflagged validation runs alone, `after` orders only where needed, an `afterCoverage` device run overlaps the coverage run, and `/sdlc-upgrade-project` offers to flag the independent ones (#801)
- Each delivery's time is recorded in `<git-common-dir>/nmg-sdlc/ledger/<N>.json` by stage run, dispatch reason, model and wait, and `sdlc-status --times` summarizes it (#803)
- Implement gets the review checklist up front and must answer every row, first-pass findings are recorded by implement model in the time ledger, and `/sdlc-upgrade-project` offers a stronger implement model when most of at least 10 first passes needed a repair (#808)
- The execute controller decides every routine step from evidence, with no supervising session; every stop writes one report (`runs/<N>-stop.json`) naming the stage, the reason, the evidence and the command that resumes it, and several issues deliver at once, one controller each (#816)
- Start and deliver are scripts, not model stages: start creates the worktree and branch, and deliver merges the default branch in, pushes, opens the pull request, waits on its checks, repairs bot threads and CI failures, and squash-merges at the exact head it checked (#817)
- Implement proves its own work: its handoff must answer every checklist row with a passing gate record at its head, and every repair (review findings, a red gate, CI, a conflict) resumes the same implement session (#818)
- The review runs once, beside the gate; only findings with proof (a failing test, a command and its output, or the acceptance criterion they break) go back to implement, the second review only re-checks the repair, and every other finding is filed as one follow-up issue linked from the pull request (#819)
- The gate selects tests with no model call: changed tests, tests the repository's test map records as depending on a changed path, `selection.rules` mappings, and, before any test runs, tests placed for a new file from the implement handoff and the tests that reference it; whole suites run only for a `fallbackPaths` change, a missing map or an unmapped source file, and tests whose dependencies are unchanged are reused (#820)
- The merge queue is replaced by a merge lock held only from merging the default branch in to merging the pull request; a repairing delivery holds nothing, and a dead holder loses the lock without a person (#821)
- Issue branches never touch the version or the changelog: each delivery adds `changes/<N>.md`, and `scripts/sdlc-release.mjs` assembles the fragments, bumps `VERSION` and its mirrors by the highest kind, and commits `chore: release vX.Y.Z`; the contribution gate (v9) requires a fragment and refuses `VERSION` or `CHANGELOG.md` changes outside a release (#822)
- A delivery finishes on the plugin version it started on (a snapshot under `~/.nmg-sdlc/plugin-snapshots/`), the controller runs with no hooks module, and a headless smoke (`scripts/smoke-headless.mjs`) proves a real delivery at the full tier (#823)
- Specs follow the size of the change: a `bug`, `small` or `size:small` issue gets one `spec.md` written on the implementation branch with no spec pull request, and `/sdlc-write-spec #N` answers with the command to run instead of entering plan mode; a feature spec is `requirements.md` and `feature.gherkin`, with `design.md` and `tasks.md` only when needed; the verification report lives in the pull request body (#824)

### Fixed

- The controller refuses to gate or deliver a branch that holds another open issue's unmerged commits (`foreign_unmerged_work`) (#813)
- A changelog bullet can no longer be lost when a clean merge crosses a release, because issue branches no longer edit `CHANGELOG.md` (#814)

## [4.62.0] - 2026-12-09

### Changed

- The execute `implement` stage now defaults to `sonnet` at `high` effort, so the first implement run gets more of the work right and fewer deliveries need a second implement run after review; `/sdlc-upgrade-project` offers to move an `implement` entry still holding `haiku`/`xhigh` or `opus`/`medium` to the new default, and a project keeps its own value by declining (#810)

## [4.61.1] - 2026-12-09

### Changed

- The verify review finds every defect in its first round: each lens reports every candidate, a separate pass confirms or drops each one with a recorded reason, each lens lists what it checked, each finding names its class, the sweep that searched for its siblings, its confidence and its remedy, and a run whose review hands back findings four times in a row stops with `review_not_converging` naming each round's classes, counted in the controller's own run state, so a new run starts at round 1 and nothing is reset by hand. The review worker runs on a new `review` entry in `steering/sdlc-models.json` (default `opus` at `xhigh`) while the gate keeps `verify`, the correctness lens runs `/code-review xhigh --max-findings all`, and REVIEW.md is hydrated from the project's own rules, checked before it is written, and never edited when customized: upgrade lists each missing rule's template text and each superseded sentence's line as suggestions (#787)

## [4.61.0] - 2026-12-09

### Changed

- After a passed pre-merge gate, a later gate reruns only the checks a small fix can affect: a passed result is carried per validation from what that validation declares (its `changed_paths` condition and its surfaces' `sources`), a changed `fallbackPaths` file stops only the carries that depend on it, and each selected test is reused at the head it passed at unless the change touches its file or a file it covered, with the report naming every rerun's reason, and any doubt reruns every selected test (only a test whose coverage report acknowledges the dependency contract with `dependenciesKnown: true` is reused, so a test that starts a child process, worker thread or cluster worker, or whose coverage command predates the key, is never reused, a test reruns when a path it read as text, checked, listed or resolved changed, a changed configuration file, lockfile or coverage command file reruns every selected test, and the coverage probe fails closed when it cannot record a dependency); the README and `references/steering-schema.md` state these rules and what a project declares to benefit (#778)
- This repository's path-scoped validations declare the toolchain files they run under, so a dependency or runner change still reruns them now that a changed fallback path stops only the carries that depend on it: `repository.skill-inventory-tests` adds `scripts/package.json`, `scripts/package-lock.json`, `scripts/jest.config.mjs` and its global setup and teardown, the three skill-inventory validations add `scripts/plugin-controller-path.mjs`, and `repository.plugin-tests` adds `tsconfig.json`; an opted-in validation's reason names the head each reused test passed at (#778)
- Migration for consuming projects: a validation with a `changed_paths` condition or surface `sources` is now carried across a change outside them even when that change matches `selection.fallbackPaths`, so a validation whose paths omit its lockfile, test-runner configuration or setup files no longer reruns after a dependency upgrade; add those files to its condition or its surfaces' `sources` to keep rerunning it (#778)

## [4.60.0] - 2026-12-09

### Changed

- A passed review carries over to another machine when the issue's stage evidence on GitHub still covers the checkout's HEAD; a review whose findings are all `minor` and name their files is repaired in place and settled instead of being repeated; and the live smoke provider reads GitHub over REST with a declared `smoke-repository` host requirement, so it runs in cloud threads (#791)

### Fixed

- nmg-sdlc's own `REVIEW.md` follows Anthropic's documented structure (what Important means, cap the nits, do not report, always check), asks a review to report every instance of a defect instead of "plus N similar", and requires a `file:line` citation for behavior claims (#788)

## [4.59.1] - 2026-12-09

### Fixed

- A write-spec run with decision-card gates no longer gets a plan-mode Continue prompt after a spec merge, and `publish-approved-spec.mjs merge` retries a merge that GitHub refused because the base branch was modified, checking readiness and the exact head again before each of up to three retries, and otherwise fails with `pr_merge_failed` as before (#784)

## [4.59.0] - 2026-12-09

### Changed

- The `/sdlc-execute` Safe actions name no container or Kubernetes runtime: the runtime example starts or restarts the runtime that the project's steering names, with the start command it gives, and a supervisor without steering finds the runtime from the project's own files or active context rather than starting or switching to another (#776)

## [4.58.0] - 2026-12-09

### Added

- `/sdlc-run write-spec --hands-off #N` plans an issue's spec without asking the person, only when they ask for it: no interview or approval card, each decision taken from the issue, approved specs, steering and the repository and recorded under `## Assumptions` in `requirements.md`, and the request counts as approval of the spec and its delivery; a spec contradiction still comes as a card and the exact-head gate is unchanged (#781)

## [4.57.2] - 2026-12-09

### Fixed

- A failed `steering/test-coverage.json` coverage command leaves `coverage-command.log` in the gate's evidence directory, with its exit status, timeout or start error, the last 64 Ki characters of stdout and the last 64 KiB of stderr; the `coverage_failed` result names that log and the last stderr lines, and the log reaches the implement repair evidence (#759)

## [4.57.1] - 2026-12-08

### Fixed

- The README has a top-level "Claude Code Projects compatibility" section near the top, linked from the introduction, that says how nmg-sdlc runs in Projects threads and what a thread cannot do (#774)

## [4.57.0] - 2026-12-08

### Changed

- A code conflict between parallel deliveries never goes to the person: implement resolves it so that the issue's spec and the specs of the merged work it meets all hold (named by the new `sdlc-conflict-context.mjs`), the verify review adds an `INTEGRATED-M` row for each of those specs, the gate runs at the merged head, an unresolved conflict goes back to implement, start defers a content conflict to implement, and only two approved specs that cannot both hold (`spec_contradiction`) reach the person (#772)

## [4.56.2] - 2026-12-08

### Fixed

- The README, `references/projects-orchestration.md` and the workflow text describe the current state: installing from the claude.ai account with automatic sync, the `/sdlc-run` forms and standing spec approval in Quick start, what a Projects thread's session refuses (merge lock, gate commit status, branch delete), version-mirror conflict resolution, the stale-base diff, and heavy-job capacity rather than slots (#769)

## [4.56.1] - 2026-12-08

### Fixed

- Start reverts a branch's own prepared version before merging a moved default branch, and start and the merge queue resolve conflicts confined to `VERSION`, `CHANGELOG.md` and the steering-declared version mirrors to the default side while keeping the branch's `[Unreleased]` bullets (#767)
- Safe-recovery reconcile no longer takes the controller's own commits, such as `Revert "feat: deliver issue #N"`, as the implementation commit (#767)
- A redispatched start runs start again instead of routing onward (#767)
- Commit-status, merge-lock and branch-delete writes that a cloud session refuses are named as such, the gate status is not retried, and branch cleanup says how to have GitHub delete the branch (#767)
- Validations diff against `origin/<base>` when the local base branch is behind it (#767)

## [4.56.0] - 2026-12-08

### Changed

- The README Prerequisites run-surface paragraph says that a session without plan mode that offers decision cards, such as a Claude Code Projects thread, runs the interactive commands and `/sdlc-execute` through `/sdlc-run` with decision-card gates, and links to Projects orchestration; its guard, `scripts/__tests__/readme-requirements-projects.test.mjs`, joins the always-run `repository.contract-tests` set (#755)

## [4.55.1] - 2026-12-08

### Fixed

- Deliver in Projects threads: REST request bodies (`gh api --input -`) now reach `gh` from every default runner, so creating, editing and merging pull requests no longer fails with 422 (#764)
- `/sdlc-execute` in Projects threads (#764):
  - The per-issue loop accepts a detached primary checkout.
  - Start integrates an issue branch that forked after its spec merged from `spec/<branch>`.
  - A second supervise of a session numbers its reports on from the existing ones.
  - A green gate is auto-accepted even when optional validations that don't apply were skipped.
  - The stale duplicate selection section is gone from the execute prompt.
  - The verify report comment is posted with `gh api`.

## [4.55.0] - 2026-12-08

### Changed

- The heavy-job pool is now a weighted capacity with fair scheduling:
  - Capacity defaults to the machine's CPU count (`heavyJobCapacity`). A job declares a cost with `"heavy": <n>` or `--cost <n>`; an undeclared job costs half the capacity (`heavyJobDefaultCost`). A legacy `heavyJobSlots: N` keeps its meaning.
  - Waiters hold tickets. Projects take turns, keyed by git common directory, and each project is served first in, first out. A large job is never passed by smaller ones.
  - The configuration is read on every poll. Dead waiters are skipped, and live holders are never expired; one running past an hour is reported as an overrun.
  - `/sdlc-status`, `sdlc-heavy-pool.mjs list` and the board show each holder's cost and the waiters in queue order (#762)
- The coverage command takes heavy-job capacity only when `steering/test-coverage.json` marks it `heavy` (#762)

### Fixed

- The contract tests no longer write in-flight records and locks into the machine's real `~/.nmg-sdlc`: the Jest setup gives them a throwaway host state directory (#762)
- `commands/sdlc-verify-code.md` is regenerated, so it now describes the fourth (`correctness`) review lens (#762)

## [4.54.2] - 2026-12-08

### Fixed

- `/sdlc-execute` in Projects threads: the remote head lookup names `refs/heads/<branch>`, so a merged `spec/<branch>` no longer makes a pushed branch look unpublished; a detached primary checkout is accepted; worktree setup keeps the host's proxy and trusted-certificate variables; and implement after a failed start runs on its own model entry, not `repair` (#760)

## [4.54.1] - 2026-12-08

### Fixed

- `/sdlc-execute` checks GitHub authentication with `gh api user` instead of `gh auth status`, which calls a working token invalid in Claude Code cloud sessions and stopped every Projects execute run before its first stage, and draft-issue creates issues through `gh api repos/{owner}/{repo}/issues` instead of the refused `gh issue create` (#757)
- `REVIEW.md` is a documentation path: this repository's `docPaths` lists it, and `references/verification-scope.md` tells onboard and upgrade to account for it so verification-scope detection does not flag it once created (#757)

## [4.54.0] - 2026-12-08

### Added

- The verify review has a fourth lens, `correctness`, for defects the spec does not mention: it runs Claude Code's `/code-review` read-only at medium effort over the diff where the skill is available, records only the findings it confirms, and is recorded `not_run` with a reason only where no correctness review was possible (#752)
- `/sdlc-onboard-project` and `/sdlc-upgrade-project` offer a root `REVIEW.md` from a language-agnostic template when the project has none (never overwriting one it has), which `/code-review`, GitHub Code Review and the `correctness` lens follow; `node scripts/sdlc-review-md.mjs detect|ensure` checks for it and creates it (#752)

### Changed

- In a Projects thread, an approved spec is the person's standing approval for that issue's delivery: the coordinator starts the execute thread when the spec merges, and `/sdlc-run execute` asks no approval, plan or merge confirmation card, only a card before a halt or a steering escalation (#753)
- Merging is never the person's decision in Projects: a thread merges any pull request it opened once its required checks are green, it is mergeable, and no human review requests changes (#753)

## [4.53.0] - 2026-12-08

### Added

- In a Claude Code cloud session, or with `NMG_SDLC_SHARED_STATE=github`, `/sdlc-execute` shares its merge lock (`refs/nmg-sdlc/merge-lock`, a compare-and-swap ref written through GitHub's REST API) and its in-flight records (the `sdlc:in-flight` label and a marked issue comment) through GitHub, so clones that share no disk, such as parallel Projects threads, merge one at a time and see each other's file overlaps (#740)
- `node scripts/sdlc-ready-set.mjs --project .` lists the open issues that can get a spec now, the `spec-created` issues that can be executed now with their file overlaps, and the blocked ones, reading GitHub only through its REST API; `references/projects-orchestration.md` describes how a Claude Code Projects coordinator runs nmg-sdlc as one thread per issue per phase (#742)
- `/sdlc-run <workflow> [arguments]` runs `draft-issue`, `write-spec`, `execute`, `onboard-project`, `upgrade-project`, `steering` or `run-retro` from a session whose model cannot type the hooks-registered commands, such as a Claude Code Projects thread; the README says how cloud sessions get the plugin from the claude.ai account (#738)
- In a session with decision cards but no plan mode, interactive workflows ask each question as a decision card, post the plan for review and wait for an Approve, Revise or Stop card from the person before any change, and `/sdlc-execute` asks a card before it halts, keeps its turn alive with `wait --hold` and keeps its progress on the session checklist (#739)
- With shared state on GitHub, the controller posts the pre-merge gate's state on the head it ran at as the commit status `nmg-sdlc/gate` (`pending`, `success`, `failure` or `error`), so a branch ruleset can require it; a refused write warns and never fails delivery (#747)
- Steering's optional `cloud` key declares the commands a Claude Code cloud environment installs once (`setup`) and each session runs (`session`); `node scripts/sdlc-cloud-setup.mjs --project .` prints them as the environment's setup script, falling back to `worktree.setup`, and onboard and upgrade point to it (#748)
- With shared state on GitHub, the controller keeps one evidence comment per passed stage on the issue (stage, status and head SHA only); a fresh clone, such as a new session after a reclaimed container, restores a passed review at the branch's current head from this account's evidence and goes straight to the gate, which always runs again (#741)
- `node scripts/sdlc-stalled.mjs --project . [--idle-hours N]` lists the deliveries labeled `sdlc:in-flight` that have gone quiet (no in-flight update, stage evidence or branch commit for more than N hours, default 6, and no unexpired merge-lock lease) with a resume command, and the active and unreadable ones; it only reads (#750)
- `references/scheduled-tasks.md` holds Claude Code scheduled-task templates: execute on `spec-created`, write-spec for a new issue up to its approval card, a stalled-delivery sweep every 6 hours, nightly `/sdlc-verify-full` and a weekly retrospective, each guarded against issues already in flight and none approving anything for the person (#749)
- A validation can declare the host capabilities it needs with `requires` (`hooks`, `tmux`, `docker`, or a name the new top-level `capabilities` map gives a probe command). On a host that lacks one it runs nothing and is recorded incomplete as `unavailable_here`, so it never passes; `/sdlc-verify-full` lists such validations apart from failures, and this repository's plugin tests require `hooks` and its smoke requires `tmux` (#746)
- Only the stage workers push to a delivery branch: the execute workflow, the deliver agent, the orchestration playbook and the README say so, and in a Projects thread pull-request activity on a delivery branch is information for the supervisor, a human review that asks for changes becomes a decision card, and the thread's own pull-request auto-fix never acts on it (#745)

### Fixed

- nmg-sdlc's scripts work in Claude Code cloud sessions, which refuse GitHub GraphQL: a `gh` command refused for GraphQL (`repo view`, `issue view`, `pr view`, `pr checks`, `pr list`, `pr ready`, the review-thread query and others) is answered again from GitHub's REST API in the same shape, and every other command runs exactly as before (#743)
- The merge guard no longer reads the body of a here-document, such as a commit message that mentions `gh pr merge`, as a command (#738)

## [4.52.0] - 2026-12-08

### Added

- Right-clicking a link to an issue of this repository in Claude Desktop adds `Execute #N`, `Write spec #N` and `Status` rows to the menu. Each row fills the prompt box with its command without submitting it, and the terminal keeps the typed commands (#690)

## [4.51.0] - 2026-12-08

### Added

- A finished `/sdlc-execute` tool row (`sdlc-execute.mjs` supervise, wait or decide) draws each controller report as a card under its Bash row: the issue, stage and report kind, the gate and finding count when the report carries both, the non-passing validation count, the check-in reason, the elapsed time and threshold of an over-budget check-in, and the allowed decisions. Each delivered issue draws a closing card with its acceptance criteria and evidence, the validations not run, the open related issues and any closing-report part that could not be read. Auto-decision lines stay in the row and draw no card, and the controller's printed output is unchanged (#689)

## [4.50.0] - 2026-12-08

### Added

- A band above the prompt shows what is waiting on this session: a report that is held while the main loop is busy or has been idle for less than 5 seconds, and a write-spec continuation that waits for an empty prompt box. The existing toasts still show; the band stays empty while a survey holds it and for reports the controller decides itself (#688)

## [4.49.0] - 2026-12-08

### Added

- `/sdlc-board` opens a delivery board pane beside the chat: each in-flight issue with its stage, queue position, time since its last update, whether its controller is running and any heavy-job slot it holds, then the leftover worktrees. The pane is redrawn every 3 seconds while it is open, closing it stops the redraw, and a second `/sdlc-board` does not start a second timer. A surface that cannot place the pane prints the same rows as text, and the command starts no model turn and no next-command suggestion (#687)

## [4.48.1] - 2026-12-04

### Fixed

- The hooks module writes the `/sdlc-execute` session heartbeat on its own timer period, outside the bridge pass. Before, the heartbeat was written only at the start of a pass, and a pass that waited on one engine call (a stage spawn, a message, a subagent list or transcript read) wrote none, so the controller ended the run as `supervising_session_lost` after 60 s. A heartbeat write that fails is tried again one second later instead of 15 s later. The engine calls a pass waits on are bounded (30 s, and 120 s for registering and starting a stage subagent): a call that has not answered by then is answered as refused, and a spawn that answers after its refusal is stopped (#564)
- The merge guard reads the checks of a `gh pr merge` where the merge will run: in the directory an earlier `cd` in the same command names, and in the stage worker's worktree for a worker's call. Before, the lookup always ran in the session's directory, so `cd <another repository> && gh pr merge <n>` was denied with `could not read checks` for a pull request number the session's repository does not have. `-R`/`--repo` and a pull request URL were already honoured (#657)
- `sdlc-execute.mjs goal` prints the run's `supervise` command with a session id already in it, and the execute workflow runs that command as printed. The hooks module then adds nothing to the call, so auto mode no longer refuses the first `supervise` of every run because a hook changed its input. A `supervise` without `--session` still gets one added, as before (#529)
- A waiting marker (`.nmg-sdlc/handoffs/<N>-<step>.json.waiting`) that a resumed stage worker has already written again is kept. The controller removes a worker's marker when its next turn starts, and it could remove one that turn had just written, after which the worker was told its turn ended with no marker. The worker instructions now say that the marker covers one wait and is removed when the next turn starts (#550)
- A stage report's `gate` is `not_run`, not `not_green`, when the stage is one that does not run the pre-merge gate (start, implement, the verify review phase, deliver) and no green gate is recorded for the head. A passed implement handoff was reported with `gate: "not_green"`, which read as a failure. `not_green` now means the verify gate phase ran and is not green (#491)

## [4.48.0] - 2026-12-04

### Added

- A validation that opts into the selection can declare `afterCoverage: true` in `steering/manifest.json`. The pre-merge gate then runs it after the coverage and accounting checks instead of before them. Uncovered changed lines (`selection_uncovered`) are reported as soon as the other selected tests and the coverage command finish, and the validation is failed with that rejection without running. Before, every opted-in validation ran first, so a project whose device tests take 13 minutes waited for them before a coverage rejection that was already decided. Nothing is dropped: when the checks pass the validation runs, and the gate passes only when it passes. The selection explanation and the gate preview mark such a validation with `once the coverage check passes` (#584)

## [4.47.1] - 2026-12-04

### Fixed

- `/sdlc-execute` no longer stops with `supervising_session_lost` when it reads the session heartbeat `host.json` while the hooks module is rewriting it. The hooks module rewrites that file in place, so a read could find it empty or partial, and one such read ended the run. The controller's worker wait and request wait, the supervisor's report wait, the yielded-run watchdog and the stale-lease check now go by the last heartbeat that parsed: the session is lost only once that heartbeat is older than 60 s. A check with no earlier heartbeat to go by reads an unparseable file again, up to four times 25 ms apart, and a stage worker's agent record read mid-write is read again the same way, so the lease of a live run is not reclaimed and a worker is not reported `process_lost` on one such read (#564)

## [4.47.0] - 2026-12-04

### Added

- `/sdlc-execute` shows each running stage in the status line as `nmg-sdlc #N <stage> · <elapsed>`, one entry per issue in issue order, with ` · queue <P>` while the issue is at a merge-queue position; the line clears when no stage runs or the run's bridge ends (#686)

## [4.46.0] - 2026-12-04

### Added

- `#` in the prompt box after `/sdlc-execute` or `/sdlc-write-spec` offers the issues that command can take, each with its title: the issues `/sdlc-execute` can run, or the open issues without `spec-created` for `/sdlc-write-spec`. Both lists load in the background at session start and reload once they are at least 5 minutes old; nothing is offered until a list has loaded, and headless sessions load neither (#685)

## [4.45.0] - 2026-12-04

### Added

- A session that starts in a repository with `code` runs whose controller is not running is offered them once: one toast names each issue with its stage and `/sdlc-execute #N` in ascending order, and the lowest issue's command is suggested in the prompt box. Live and spec runs are left out, headless sessions and failed status runs show nothing, and startup does not wait for the check (#684)

## [4.44.0] - 2026-12-04

### Added

- `/sdlc-execute` answers routine supervised reports itself, so they need no supervising-session turn: a stage report whose handoff passed cleanly, and an interval check-in whose activity changed with no overdue wait and no budget overrun, are decided with `auto: true` and shown as one `#N: auto-accepted` or `#N: auto-continued` line in the next output. A verify report now lists its non-passing validations as `verification.nonPassing`, leaving out other-tier skips. Every other report still needs `decide` (#682)

## [4.43.1] - 2026-12-03

### Changed

- Every test file of this repository now implements a `feature.gherkin` scenario. The 36 remaining unit test files are `@SCN003` to `@SCN038` scenario tests owned by spec #719, with their assertions unchanged, and `scripts/test-layers-allowlist.json` is empty (#719)

## [4.43.0] - 2026-12-03

### Changed

- This repository runs its skill-inventory audit as registered validations instead of a CI workflow: `repository.skill-inventory-tests`, `repository.skill-inventory` and the new `repository.skill-inventory-fresh` (`scripts/check-skill-inventory-fresh.mjs`, which fails when the committed baseline differs from a fresh scan) run when a workflow, agent, reference or audit file changes, and always at the full tier. `.github/workflows/skill-inventory-audit.yml` is removed, so CI keeps only the contribution gate and the marketplace sync (#718)

## [4.42.0] - 2026-12-03

### Added

- A green registered gate is now the merge evidence. This repository's implement stage and pre-merge gate run the checks its CI ran: `repository.test-layers`, `repository.plugin-surface` (with `--claude-validate`), `repository.current-specs`, the new `repository.version` version-bump check (`scripts/check-version-bump.mjs`, at the gate only), and `repository.contract-tests`, which always runs the repository contract tests beside the selected tests. The `nmg-sdlc contract verification` CI workflow, including its whole-suite Jest run, is removed (#681)
- The implement stage follows the `## File-Size and Code-Shape Conventions` section of a project's structure steering and checks every file it changed against it before handing off, repairing or reporting each breach. This repository declares the 900-line limit for its four `/sdlc-execute` controller test files there instead of asserting it in a test (#681)
- `/sdlc-upgrade-project` offers a `trusted-gate:<digest>` item (`scripts/trusted-gate.mjs`) that detects a missing conventions section and merge-blocking CI steps no registered validation runs, and on approval adds the section, registers the validations and removes exactly the approved CI steps or workflows. `/sdlc-onboard-project` starts new projects on the same model (#681)
- After a turn that ran an `/sdlc-*` command ends with an empty prompt box, the hooks module reads the next recommended command from `sdlc-status --json` and proposes it in the prompt box, so Tab takes it. No suggestion follows a manual repair, a status failure, a headless session, an active `/sdlc-execute` run or a non-empty box. (#683)

## [4.41.0] - 2026-12-03

### Added

- `/sdlc-execute` checks in early when a supervised stage runs past its recorded time budget. A stage label with three or more recorded handed-back runs gets a budget of 1.5 times its 80th-percentile duration, and a worker that passes it without a handoff gets one `over_budget` check-in with that `budget`, whatever the check-in interval. `sdlc-status --json` shows each running stage's `budget` (#681)

## [4.40.1] - 2026-12-02

### Fixed

- `test-layers-candidates` and the other test-layer migration steps now run on this repository. The migration runs the coverage command with no test ids and now sets `NMG_SDLC_COVERAGE_ALL=1` to ask for every test; `scripts/jest-per-test-coverage.mjs` reports every Jest test file on that signal, where it used to exit 2 with `no test files given`. Without the signal a run with no ids is still an error, and the pre-merge gate never sends it, so the gate cannot count whole-suite coverage for a selection (#712).

## [4.40.0] - 2026-12-02

### Changed

- A red gate reruns after an environment failure only when a check proves the cause is gone (the service answers, the device is booted, the lock is free, the disk has room, or the host's load is back down), and the rerun names what failed, what was fixed and the proof. Each cause gets one rerun; a repeat failure, or a cause already cleared once in the run, goes to implement. A red gate never halts the run.
- A timeout counts as an environment failure only when the host's measured load at that time shows it was overloaded. Anything fixed by changing a tracked file, such as a harness timeout, a missing warm-up or readiness wait, a size limit or a fixture, is code and goes to implement. A cold cache or router is no longer listed as an environment failure.

## [4.39.0] - 2026-12-02

### Changed

- `/sdlc-execute` no longer halts when a review finds the spec is wrong. The supervisor accepts the failed review, prompts the repair worker with the finding, the false statement and the fix, and tells the person in one line. It halts only for a shared or production system, money, deleting data that cannot be regenerated, or a credential.
- A stage running longer than an hour is answered `continue` while the work is needed to make the change work properly and is progressing, whether or not the spec's tasks name it, and the person is told in one line. Only a build for or a publish to a shared or production system, or spending money, halts.
- Implement and verify workers may start a command expected to run longer than 30 minutes when the change needs it and no faster command proves the same thing, with a waiting file that gives its expected minutes. A command that builds for or publishes to a shared or production system, or spends money, is still reported as needing a decision unless the spec's tasks name it.
- A red gate is triaged before it goes back to implement. An environment or harness failure (a stopped service or device, a cold dependency, missing setup files, a full disk) is cleared under the safe actions and the gate is rerun at the same head with the same full gate. An unchanged test that passed before and fails on timing is rerun once. A real defect, in the change or in untouched code, and any failure the supervisor is unsure about, still goes to implement. Each rerun is named to the person.
- A pull request that changes a shipped plugin file now fails the `Jest and plugin surface` check unless `VERSION` is above the base branch's, so a merge can never ship a change under an unchanged version. The existing plugin surface check still requires `VERSION`, `package.json` and `.claude-plugin/plugin.json` to agree.
- A message the person sends during a run is no longer a stop. The supervisor answers it from the latest report and the live state, then resumes the interrupted wait. It halts only when the person asks it to stop.

## [4.38.0] - 2026-12-02

### Changed

- An implement worker may now amend another issue's spec documents (the `.md` and `.gherkin` files directly inside its `specs/<M>-<slug>/` directory) when its change makes them false. Publication no longer refuses such a commit with `publication_scope_unproven`, so the run keeps going instead of stopping for the person to decide. The current issue's own Approved spec inputs stay read-only, and every other `specs/` path stays denied.
- nmg-sdlc's own implement stage now runs the selected tests before its handoff, not the whole contract suite. The pull request's `Jest and plugin surface` check still runs every test before delivery merges.

## [4.37.0] - 2026-12-02

### Changed

- The pre-merge gate's selection call now chooses the tests for every change and every test type (unit, BDD, integration, end-to-end, Robot Framework or any runner the project's steering describes), and asks for the absolute minimum set that proves the change works. Its answer has no `all` mode, and nothing runs the whole suite in its place.
- A changed `fallbackPaths` file no longer runs every test: the call's input lists it under `Fallback paths:` and the call selects the tests that exercise what it configures. Fallback paths count as accounted for by the call's choice.
- The call's input now lists the test runners the steering declares (each opted-in `builtin.command` validation and each surface-bound validation) and every file under a `paths` glob declared in `steering/test-layers.json`, labelled with its test type, beside the files named like tests.
- A failed, timed-out, malformed or unsafe answer is retried up to 3 times with the reason it was rejected. When every attempt fails, the selection is `failed`, no selected validation runs, and the gate rejects it as `selection_failed`, which `/sdlc-execute` presents as a selection escalation. A stored selection with `mode: "all"` from an older release is never reused.

### Removed

- The `selection_all` and whole-suite `fallback_path` runs, the gate preview's `nonCodeWholeSuite` and `nonCodePaths` fields and its `gate whole-suite forced by non-code files` line, and the `fallback-replay-audit.mjs` script, which audited whole-suite fallback runs.

## [4.36.0] - 2026-12-02

### Added

- `/sdlc-execute` shows what the pre-merge gate will run before it runs: `#N: gate will run:` names each applicable validation with its reason, `#N: gate whole-suite forced by non-code files:` flags a whole-suite run that only non-code paths forced, and `#N: warning: gate runs no validations` warns when nothing runs. The gate's stage report carries the preview as `gatePreview`, and `sdlc-verify-steering.mjs --mode preview` returns it without running validations; `--mode select` JSON now includes the `explanation` (#680)

## [4.35.0] - 2026-12-02

### Added

- A stage worker's registered validation command runs without a permission block: a Bash call that runs a `builtin.command` validation registered in the issue worktree's own `steering/manifest.json`, as `cd <dir> && <program> <args>`, as the bare command at the worktree root, or inside the heavy-job pool wrapper, is allowed, so delivery no longer stops on a validation the project already declared (#679)

## [4.34.0] - 2026-12-01

### Added

- `/sdlc-execute` raises one system notification when a supervised run ends: `#638, #639 merged and closed` for the issues it merged, or `/sdlc-execute stopped: <detail>` when it stops. A notification that is refused or fails shows the same text as a toast, and a headless run with no attached surface raises none (#678)
- This repository registers `repository.plugin-tests`, which runs `claude plugin test .` before merge when `hooks/**`, `src/host-events.mjs`, `src/execute-host.mjs`, `src/stage-models.mjs` or `src/*.d.mts` changes, so the hooks-module scenarios in `hooks/register.test.ts` run in the gate, plus its full-tier copy `repository.plugin-tests.full` for `/sdlc-verify-full` (#678)

## [4.33.1] - 2026-11-30

### Fixed

- Implement no longer fails or loops on a validation that only verify can prepare: a `preparedBy: "verify"` validation is left for verify (`left_for_verify`) by the implement run, so a branch whose other validations pass goes on to verify (#673)

## [4.33.0] - 2026-11-30

### Added

- `/sdlc-execute` prints a closing report after each `#N: MERGED and CLOSED` line: one `#N: ACk <title> — <evidence>` line per acceptance criterion, `#N: validations not run: ...` naming each registered validation that did not pass, and `#N: open related issues: ...` listing the referenced issues that are still open; a source that cannot be read is reported in place of its lines, and the headless result keeps the report with the timing line (#659)

## [4.32.0] - 2026-11-30

### Added

- `node scripts/run-sdlc-commands.mjs --cwd <project> [--out <dir>] [--model <model>] -- "/sdlc-<command>" ...` runs an ordered list of `/sdlc-*` commands headless through `runExercise`, records one JSON result per command under `<project>/.nmg-sdlc/smoke-runs/` (or `--out`), records interactive-only commands as `interactive_only` and continues, and stops at the first failure (#661)

## [4.31.0] - 2026-11-30

### Added

- `node scripts/fallback-replay-audit.mjs [N]` replays the last N (default 40) merged pull requests against the manifest's whole-suite fallback paths and reports, per fallback glob, how many pull requests it forced and how many of those touched only non-code files; it writes a JSON report and prints a table, and changes no tracked file (#660)

## [4.30.0] - 2026-11-30

### Added

- The verification gate prints an explanation of its change selection on stderr before any validation runs: each validation and selected test with its reason, the fallback glob that forced a whole-suite run (flagged when only non-code files forced it), and a `no_validation_registered` warning when the manifest registers no validation (#658)

## [4.29.0] - 2026-11-30

### Added

- A session with the plugin loaded cannot run `gh pr merge` while any check on the pull request is failing, cancelled or pending, required or not, or while its checks cannot be read: the Bash call is denied before it runs, and the denial names each such check with its bucket, or the pull request and the lookup error (#657)

## [4.28.3] - 2026-11-29

### Changed

- A waiting marker (`.nmg-sdlc/handoffs/<N>-<step>.json.waiting`) states an expected duration on a line `expected-minutes: N`, and the stage worker prompt tells the worker to confirm the awaited command is making progress, not only alive, before it declares a wait or declares it again (#655)

### Fixed

- The verify review no longer runs project tests: its text allowed "small probes", and a reviewer started a long project build and test script. The review now starts no test, build, device or emulator run, project script or steering validation, reads the recorded validation evidence, and reports missing or stale evidence as a finding (#655)
- A declared wait can no longer hide a stall under `/sdlc-execute`: check-ins back off only while a waiting marker is inside its expected duration (the check-in interval when it declares none), and once it is older the controller prompts the worker to diagnose and sends the supervising session a `wait_overdue` check-in with `expectedSeconds`, `overdueSeconds` and `workerPrompted` (#655)

## [4.28.2] - 2026-11-29

### Changed

- The bundled `gate:selection` prompt selects a test only when it asserts on behavior the change can alter: a test that merely passes through the changed code is left out when another selected test proves that behavior, tests asserting the same behavior are represented by one per distinct assertion, and each selected slow test (end-to-end, device, deployed stack) must be the named proof of a changed behavior. The coverage, surface and accounting checks are unchanged (#652)
- README.md, `references/steering-schema.md` and `references/verification-scope.md` tell project authors that a project's selection conventions should name the smallest representative set per kind of change and what each test proves, and should never offer `all` for doubt (#652)

### Fixed

- Cancelling a validation no longer reports `command cancellation cleanup failed: kill EPERM` on macOS when the process group holds only exited, not yet reaped members after SIGTERM (a race in 4.28.1) (#652)

## [4.28.1] - 2026-11-29

### Changed

- The pre-merge gate's test and surface selection call runs on `opus` at `medium` when `steering/sdlc-models.json` has no `selection` entry (it was `haiku` at `xhigh`); an explicit `selection` entry is used as before (#652)
- The bundled `gate:selection` prompt asks for the fewest tests and surfaces that properly test the change: a test or surface is selected only when the change can affect what it proves, doubt about a large diff is no reason to widen the selection, and `all` is for a change that demonstrably reaches everything. The coverage, surface and accounting checks are unchanged (#652)

### Fixed

- Cancelling a running `builtin.command` validation or the coverage command (SIGINT or SIGTERM to `sdlc-verify-steering.mjs`) sends SIGTERM to its process group and waits up to 5 seconds before SIGKILL, so a child shell's `EXIT` trap can release its locks; the group was killed at once before (#652)

## [4.28.0] - 2026-11-29

### Added

- The pre-merge validation runner carries a passed result to a later head when it was recorded at a clean ancestor for the same spec, steering and validation configuration and nothing the validation depends on changed in between. Documentation (`docPaths`), the verification report, `.nmg-sdlc/` files and the project version step never count as changes; a validation depends on its `changed_paths` condition and its surfaces' `sources`; a changed fallback path stops every carry. Carried results record `carried: { fromHeadSha, generatedAt }`, and a whole carried gate makes no selection call and no coverage run (#650)
- The implement stage integrates the default branch and runs the pre-merge validations before it hands off, repairing failures in context, so the merge-queue gate normally carries those results instead of being the first run (#650)
- Verification records carry `startedAt` and `durationMs`, and `durationMs` for each validation that ran. `/sdlc-execute` prints the time of each stage run when an issue ends (#650)

### Changed

- `/sdlc-execute` does not repeat a review that returned only `minor` findings once the repair lands inside the files those findings name; the pre-merge validations still run on the repair (#650)

## [4.27.0] - 2026-11-29

### Added

- `/sdlc-execute` reports a stage that has gone one hour without a handoff as a `long_running` check-in, and again at each further hour, with `longRunning: { elapsedSeconds, thresholdSeconds }`. The execute workflow tells the supervising session to name the operation taking the time and to halt when the approved spec does not require it, when it will take hours more, or when it builds for or publishes to a shared or production system (#648)
- The execute workflow halts for a spec decision when a failed review shows a statement of the approved spec is false or prescribes work the spec does not declare, instead of sending that remedy to the repair worker. A stage worker no longer starts a single command it expects to run longer than 30 minutes unless the spec's tasks name it (#648)

### Changed

- While a stage worker waits behind an unchanged waiting marker and its `interval` check-ins are answered `continue`, the wait before the next one doubles, up to 30 minutes. `activity_unchanged`, `waiting_marker_stale` and `long_running` reports are not delayed (#648)
- The execute decision table says that `redispatch` on a failed verify report runs verify again, and that `accept` routes the branch to the implement repair (#648)

## [4.26.1] - 2026-11-29

### Fixed

- Interactive `/sdlc-*` commands and the write-spec Continue run in a session with an empty surface roster that offers `AskUserQuestion`, such as an SDK-hosted Claude Desktop session: plan mode is entered through builtin `/plan`, or through the `EnterPlanMode` tool where the session has no `/plan` command, and only a session with neither an attached surface nor `AskUserQuestion` refuses (#645)

## [4.26.0] - 2026-11-27

### Changed

- A pre-merge gate that runs again for an unchanged head, working tree, spec, steering and selection repeats only what did not pass: a command or project-provider result that passed in the previous run is reused and recorded with `reused`; the selected tests of a `selected` run always run, and `sdlc-verify-steering.mjs --fresh true` reuses nothing (#643)
- A changed `fallbackPaths` path still runs every test but no longer selects every surface when a surface binds a validation: the run selects the surfaces whose sources match a changed path plus those the selection call names, and a failed call selects every surface (#643)
- This repository's smoke gate accepts an interactive surface record from an earlier head while only tests, specs, documentation and the version changed since, and the hooks module and smoke provider are sources of every surface they serve (#643)
- The `/sdlc-execute` controller tests are split over four files that run in parallel (#643)

### Removed

- The "Checkpoint portability" CI job, which has matched no test since #436 (#643)

## [4.25.0] - 2026-11-27

### Changed

- The pre-merge gate no longer runs everything when a `fallbackPaths` file changed only by the project version step: when `VERSION` moves to a new version and every changed line of a committed version mirror (`package.json`, `pyproject.toml`, `pubspec.yaml`, a lockfile) only replaces the old version with the new one, the file is left out of the selection and listed in the gate artifact as `selection.versionOnlyPaths`; any other changed line in it still forces the full run (#642)
- This repository's `repository.tests` and `repository.tests.full` validations and the `steering/test-coverage.json` suite command run Jest with its parallel workers instead of `--runInBand`; with the two changes below the full local suite takes about 3 minutes instead of 18 (#642)
- `publish-approved-spec.mjs merge` reads its readiness poll interval from `NMG_SDLC_PUBLICATION_POLL_MS` (a positive whole number of milliseconds; default 5000, unchanged), so its tests no longer wait in real time (#642)
- The contract tests' Jest configuration moves from `scripts/package.json` to `scripts/jest.config.mjs`, and a global setup puts the git binary that macOS's `/usr/bin/git` shim selects first on `PATH` for the test run (#642)
- Technical steering requires the whole contract suite, the hooks tests when `hooks/` changed, and the plugin-surface and test-layer checks before a passed implement handoff; smoke steering says how to continue when a smoke session's auto mode blocks a command its approved plan names (#642)

## [4.24.0] - 2026-11-27

### Changed

- Interactive `/sdlc-*` commands run in Claude Desktop and remote-attached sessions as well as the TUI: the surface roster read when the command runs decides, not `isInteractive`, and only a session with no attached surface refuses with `Run /<command> in the TUI.` and exit 2; the write-spec Continue follows the same roster rule, and the project states the Desktop-and-CLI rule in `CLAUDE.md` and product steering (#638)
- `/sdlc-execute` stops each stage worker as soon as its stage finishes, before the next worker starts, sweeps every worker the run spawned at run end, and names any stop it cannot confirm in the run result as `stage worker <agentId>: stop not confirmed` with a `worker_stop_failed` failure (#638)

## [4.23.0] - 2026-11-26

### Added

- Technology-agnostic `e2e` test type: `steering/test-layers.json` may keep `e2e` and declare a `paths` map of repository-relative globs per type, so projects identify their automated app or UI tests by path (for example `mobile/integration_test/**` or `cypress/**`) without any built-in framework list; a declared glob takes precedence over the built-in rules, invalid declarations fail closed with `test_layers_invalid`, a path matching two types' globs is rejected, kept `e2e` tests are never migration candidates or check violations, and an `e2e` test that cites a scenario's `@SCN` tag counts as that scenario's implementation (#635)

## [4.22.10] - 2026-11-26

### Fixed

- Plugin-root rewriting leaves an escaped `$NMG_SDLC_PLUGIN_ROOT` or `${NMG_SDLC_PLUGIN_ROOT}` inside double quotes unchanged, and a command substitution inside double quotes is scanned as its own context, so a placeholder inside it keeps the quoting rule of its own context and stays one word (#621)

## [4.22.9] - 2026-11-25

### Fixed

- A reused issue worktree reruns the declared worktree `setup` command when its recorded setup never ran a command or ran a different one, and this repository declares `npm ci` in `scripts`, so `repository.tests` finds Jest in a new issue worktree (#620)

## [4.22.8] - 2026-11-25

### Fixed

- `publish-approved-spec.mjs prepare` creates the returned `specDir` before it returns, so the directory exists when `prepare` succeeds on a new spec worktree, and the write-spec workflow states that (#619)

## [4.22.7] - 2026-11-25

### Fixed

- Rendered interactive command prompts name packaged plugin files by the absolute plugin root instead of the `<plugin-root>` placeholder, and a substituted shell operand is quoted so a root with spaces stays one word (#618)

## [4.22.6] - 2026-11-25

### Fixed

- Smoke surface transcripts now record the whole interactive session from the sent command through completion, and a surface record whose transcript lacks its sent command fails the `repository.nmg-sdlc-smoke` gate with `nmg-sdlc-smoke surface not exercised` (#605)

## [4.22.5] - 2026-11-25

### Fixed

- A Python test file that imports `pytest_bdd` and binds scenarios with `scenarios(...)` or `@scenario(...)` is typed `bdd` before the path-token rules, so the test-layer inventory, candidates, batches and report no longer count its scenario tests as `unit`, `integration`, `property` or `doc` (#623)

## [4.22.4] - 2026-11-23

### Fixed

- A per-test coverage command may write its report as v2 to the file named by `NMG_SDLC_COVERAGE_OUTPUT`, which is read line by line into a compact range form, so a suite whose report overflowed the 256 MiB stdout buffer no longer fails test-layer candidates, batches or the verification coverage check; a v1 report on stdout works unchanged (#615)

## [4.22.3] - 2026-11-23

### Fixed

- A `<plugin-root>` placeholder inside single quotes, in a glob operand, or in a Glob or Grep `path` now resolves to the installed plugin's path: a single-quoted operand stays one literal word, a glob still expands even when the plugin root contains spaces, and Glob and Grep search the plugin directory (#604)

## [4.22.2] - 2026-11-23

### Fixed

- A failed `gh` call whose output names an issue or pull request number 502, 503 or 504 (for example `Could not resolve to an issue or pull request with the number of 502`) runs once instead of being retried with backoff, while real HTTP 502–504 and gateway failures are still retried (#603)

## [4.22.1] - 2026-11-23

### Fixed

- The delivery pull-request body no longer copies a verification-report line that the contribution gate reads as a Markdown heading, at any indentation including four or more spaces and a tab, so the body's `## Verification` section keeps its `Changed paths:` evidence and every changed path is matched (#602)

## [4.22.0] - 2026-11-23

### Fixed

- The per-test coverage command reports each outcome as `<it title>:<status>` (or `(suite):failed` for a suite that fails to run) instead of embedding the test file path and describe titles, so a test whose `it` blocks move into an `@SCN`-tagged test in another file is accepted by the test-layer gate and labelled `duplicate` rather than `unmatched` (#590)

## [4.21.3] - 2026-11-23

### Fixed

- `/sdlc-execute` no longer stalls on a stage worker that has written its handoff and settled while it still tracks background commands that have exited: the hooks module drops each tracked command the host's `SubagentStop` or `Stop` event no longer reports in flight, so the controller routes the next step without prompting the worker again, and a command still running keeps the stage waiting (#574)
- `/sdlc-execute` can conclude a resolved queue-head integration merge: the new `sdlc-safe-recoveries.mjs commit-merge` action commits an in-progress merge of the default branch with git's own merge message after the same integration, unmerged-entry, unstaged and denied-path checks, and write-code uses it instead of raw `git commit --no-edit`; a transient `gh` failure (HTTP 5xx, timeout or network error) while the controller reads issue evidence is retried after 1 s, 2 s and 4 s instead of ending the run, while non-transient failures such as HTTP 404 are not retried (#575)

## [4.21.2] - 2026-11-23

### Fixed

- Delivery pull-request bodies no longer copy a verification-report Markdown heading into the `## Verification` section, so the `Changed paths:` list stays verification evidence and the contribution evidence check passes (#597)

## [4.21.1] - 2026-11-23

### Fixed

- Implement publication proof now accepts a merge of the default branch: `bind` and `reconcile` check only the issue's own changes against the merged-in default-branch commit, reconcile walks first-parent commits and takes the implement subject from the latest non-merge commit, and write-code concludes a `queue_integration_conflict` merge with `git commit --no-edit` instead of adding an issue-subject commit (#573)

## [4.21.0] - 2026-11-23

### Changed

- The execute `implement` stage now defaults to `haiku` at `xhigh` effort and `verify` to `opus` at `medium` effort; `/sdlc-upgrade-project` offers to move an entry still holding an earlier default (`implement` `opus`/`medium`, `verify` `opus`/`high`) to the new one (#568)

## [4.20.2] - 2026-11-21

### Fixed

- `/sdlc-execute` keeps supervising after it stops a stage worker that already settled: the hooks module confirms the stop of an idle or no longer listed worker instead of failing the controller with `worker_stop_failed`, and a `supervise` rerun in the same Claude session is bridged even when its `Bash` call moves to the background, because the hooks module names the session with `supervise --session <uuid>` and starts its bridge before the command runs (#567)

## [4.20.1] - 2026-11-21

### Changed

- This repository keeps `bdd` as its only test layer (`steering/test-layers.json`). The 13 documentation contract tests are now `@SCN`-tagged scenario tests owned by spec #591, with unchanged assertions and coverage, and CI runs `scripts/check-test-layers.mjs` before the suite to reject new tests of non-kept types outside the shrink-only `scripts/test-layers-allowlist.json` (#591)

### Fixed

- A headless `/sdlc-execute` run no longer exits mid-gate while a stage worker waits on a background command: the hooks module blocks the main loop's stop with a holding `wait --hold` until the controller records its result; a supervisor whose session heartbeat goes stale after it yielded stops its controller, releases the lease and merge-queue entry, and records `/sdlc-execute stopped: supervising_session_lost`; and a resumed gate cut off with only `incomplete` checks reruns at the same head instead of reverting the prepared version and routing to implement (#564)

## [4.20.0] - 2026-11-20

### Added

- Scoped pre-merge verification: a top-level manifest `selection` (`docPaths`, `fallbackPaths`, `coveragePaths`) and `surfaces` map make the gate ask headless Claude once, through the bundled `gate:selection` prompt plus project snippets, which tests and surfaces a change needs; validations with `selection: true` run only the selected tests, surface-bound validations run only for selected surfaces (`surface_not_selected` otherwise), and providers receive the changed paths and selected surfaces (#584)
- The selection is checked: surfaces matching a changed path outside `docPaths` must be selected, only docs-only changes may select nothing, the `steering/test-coverage.json` per-test coverage of the selected tests must hit every changed executable line (reports may list `executableLines`), and every changed path must be accounted for; a rejection is a `selection_escalation` that `/sdlc-execute` presents to its supervising session for `redispatch` guidance or `halt` (#584)
- `steering/sdlc-models.json` accepts an optional `selection: { model, effort }` entry for the selection call, defaulting to `haiku` at `xhigh`, and `sdlc-verify-steering.mjs --mode select` stores the selection ahead of the gate (#584)
- `/sdlc-onboard-project` and `/sdlc-upgrade-project` detect missing, legacy or incomplete scoped-verification configuration and propose one digest-bound fix with a stack-appropriate coverage command and a structure-derived surface map (`scripts/verification-scope.mjs`) (#584)
- This repository scopes its own tests and live smoke to the change: `repository.tests` opts into selection with a Jest per-test coverage command, and smoke exercises only the selected interactive command surfaces and runs a full delivery only when the `execute` surface is selected (#584)

### Changed (BREAKING)

- The command form of a validation's `selection` (`{ program, args }`) is removed and now fails with `steering_validation_invalid` ("selection takes a prompt"); declare the top-level `selection` and set `selection: true`, or run `/sdlc-upgrade-project` to convert it (#584)

## [4.19.0] - 2026-11-19

### Added

- `/sdlc-upgrade-project` test-layer migration item: it asks which detected test types to keep (`bdd` recommended) and records them in `steering/test-layers.json`, then migrates tests of the other types into BDD scenarios in batches. Each batch deletes only tests that kept-type tests still cover line for line, branch for branch and outcome for outcome, and is refused and restored on a coverage gap or a red suite. A before/after report shows test count, suite wall time and coverage. The suite and per-test coverage commands come from the new `steering/test-coverage.json` (#572).

## [4.18.0] - 2026-11-19

### Added

- BDD scenarios are the single acceptance test layer: spec tasks implement the `feature.gherkin` scenarios instead of separate AC tests, implement workers list any other test in the handoff's `justifiedTests`, and verify reports per-AC scenario coverage and flags duplicate or non-kept-type tests. The new `steering/test-layers.json` setting lists the kept test types (`bdd`, `unit`, `integration`, `property`, `doc`), defaults to BDD-only, and is validated before any stage renders (#571).

## [4.17.0] - 2026-11-19

### Added

- A steering validation can declare `concurrent: true`: in Phase 2 of the verification gate every applicable flagged validation starts together, so the gate takes about as long as its slowest member. Unflagged validations stay serial, a failure does not cancel the others, heavy validations still take a pool slot, and results stay in manifest order (#580).

## [4.16.0] - 2026-11-16

### Changed

- The `/sdlc-execute` implement stage now defaults to Opus at medium effort (was Haiku at xhigh); verify stays on Opus at high effort. Onboarding and upgrade write the new defaults (#561).
- `/sdlc-upgrade-project` offers an approvable `sdlc-models-defaults` item that moves `steering/sdlc-models.json` entries still holding an earlier plugin default to the current defaults, keeping every project-chosen value (#561).

## [4.15.0] - 2026-11-16

### Fixed

- A shared-state lock or heavy-job slot whose crashed holder's process id is reused by another live process is now broken at once instead of looking held forever: holders record their process start, read the same whatever the reader's time zone or locale, and a live pid with a different start counts as dead (#560).
- Breaking a stale reclaim guard can no longer replace a guard another process just took: the guard records its owner, is broken only when that owner has gone, and a guard moved by mistake is restored with a link that never replaces a newer one (#560).
- `publish-approved-spec.mjs merge` publishes a revised spec through a new spec PR after an earlier spec PR for the same issue merged, and reports the latest merged PR when the package is already published (#560).
- A remote default branch without a `specs/` directory now reads as an absent spec in the `/sdlc-execute` start check, not as `spec_status_unreadable` (#560).
- A changelog bullet already present as `* text` is no longer added again as `- text` (#560).

## [4.14.0] - 2026-11-16

### Fixed

- `/sdlc-execute` finds an approved spec on the fetched remote default branch when the primary checkout lacks it and cannot be fast-forwarded (#556)
- Spec worktrees no longer run the manifest's `worktree.setup` and `worktree.teardown` commands (#556)
- The shared-state lock records its holder and is never broken while that holder is alive; a dead holder's lock is broken at once, under a guard that re-reads the holder so two waiters never both take it (#556)
- A queue-head merge conflict confined to `VERSION` and `CHANGELOG.md` keeps the branch's own `[Unreleased]` entries (#556)
- The controller notices a stage worker that stops behind its waiting marker at its next poll instead of after 60 s (#556)
- Two processes reclaiming the same dead heavy-job slot no longer both take it; the reclaim runs under a per-slot guard (#556)

## [4.13.0] - 2026-11-14

### Added

- Work each `/sdlc-execute` issue and each `/sdlc-write-spec` spec in its own git worktree created from the remote default branch, with spec work on a separate `spec/{N}-{slug}` branch whose PR is refused with `pr_scope_invalid` when it changes a file outside `specs/{N}-{slug}/`, an optional steering worktree `setup`/`teardown` command, removal of the worktree after delivery, and a primary checkout that is never switched and need not be clean (#551)
- Add a per-repository merge queue in the git common directory: only the queue head integrates the default branch, prepares its version, runs the pre-merge validations once and merges, a head whose gate fails (`queue_gate_failed`) or whose integration conflicts outside `VERSION` and `CHANGELOG.md` (`queue_integration_conflict`) leaves the queue and returns to implement, and `scripts/sdlc-merge-queue.mjs` lists and repairs the queue (#551)
- Add opt-in changelog fragments (`changelog.fragments.dir`): one `<dir>/<N>.md` file per issue, assembled into `CHANGELOG.md` and deleted when that issue's version is prepared at the queue head (#551)
- Add validation tiers to `steering/manifest.json`: `change` and `full` tiers, a project-supplied test `selection` command and `fallbackPaths` for the `change` tier, and a `heavy` marker that takes a slot from a machine-wide heavy-job pool (`heavyJobSlots` in `~/.nmg-sdlc/config.json`) with dead-holder reclamation (#551)
- Add `/sdlc-verify-full [REF]` to run full-tier validations against a ref, record the result per commit and list the first-parent commits since the last green run when it does not pass, and `check --action NAME --commit REF` to answer whether a commit is full-green for an action steering lists in `fullGreen.actions` (#551)
- Report overlapping declared files between a newly started issue and the repository's in-flight issues, and show in-flight issues, queue positions, heavy-job slot holders and leftover worktrees in `/sdlc-status` (#551)

### Changed

- Verify now reviews first and validates last: the review must give a verdict to every row of a spec-derived checklist, hands every finding back to implement in one handoff without running a validation whenever one is `blocking`, `major` or `minor`, and after a repair re-checks only the listed findings and the repair diff unless the repair leaves their scope, as `scripts/sdlc-review-scope.mjs --issue N` reports (#551)
- Prepare the version at the head of the merge queue instead of before verification, and hold the controller lease on the issue's worktree instead of the invoking checkout, so another issue's branch in the invoking checkout is no longer an `active_issue_conflict` (#551)

## [4.12.1] - 2026-11-14

### Fixed

- Stop the `/sdlc-execute` controller busy-waiting at full CPU while a settled stage worker waits behind its `.waiting` marker: the wait now blocks until the worker starts a turn, the marker clears or a handoff arrives (#550)

## [4.12.0] - 2026-11-13

### Fixed

- Resume an idle `/sdlc-execute` stage worker through its append path before its stage report, hold that report until its background commands clear and its commits are visible, report an undelivered or unstarted supervisor prompt with a reason code, route a restart during a verify rerun to verify, keep failing test names and a full gate log in the gate evidence, and show a running background command in check-ins (#546)

## [4.11.0] - 2026-11-13

### Added

- Add the checked-in `steering/sdlc-models.json` with the plugin default execute stage models and efforts, created through the upgrade helper (#544)

## [4.10.1] - 2026-11-09

### Fixed

- Run an nmg-sdlc command whose text arrives as a pasted prompt instead of sending it to the model as plain text (#541)

## [4.10.0] - 2026-11-08

### Changed

- Replace Herdr panes with hooks-module subagents for /sdlc-execute (#538)

## [4.9.0] - 2026-11-08

### Added

- `/sdlc-execute` runs headless with `claude -p --session-id <uuid> --plugin-dir <checkout> --model opus "/sdlc-execute #N"`, which delivers the queue to completion; `claude -p --resume <uuid> "/sdlc-execute --result"` prints the recorded result lines and exits with the controller's status (#538)
- Supervised `/sdlc-execute` sessions print `NMG_SDLC_EXECUTE_SESSION: <uuid>` first and receive check-in reports as prompts with an `activity` object at the `--check-in-seconds N` interval (default 300) (#538)

### Changed (BREAKING)

- `/sdlc-execute` runs each delivery stage as a background subagent that the nmg-sdlc hooks module starts (`nmg-sdlc:execute-<entry>`) instead of a separate terminal-pane worker. Stage models and efforts still come from `steering/sdlc-models.json`, and delivery needs no pane environment variables or per-machine worker integration (#538)
- Migration: drop the per-machine worker integration install step and any `--retain-worker` flag from scripts; a driver that ran `/sdlc-execute` in a worker pane runs the headless `claude -p` command above and reads the outcome with `--resume` (#538)
- `NMG_SDLC_AUTOPILOT` is removed: the hooks module no longer approves plans or answers questions on its own, and interactive `/sdlc-*` commands run only in the TUI (headless they print `Run /<name> in the TUI.` and exit 2). Migration: drive an interactive Claude Code session instead, for example in a detached tmux session (#538)
- The `repository.nmg-sdlc-smoke` gate no longer drafts or specifies its own issue; nmg-sdlc's verify worker provisions it through the `project.smoke` steering snippet and records it in `.nmg-sdlc/smoke/provisioned.json`, and the gate delivers that recorded issue (#538)

### Removed

- `/sdlc-execute --retain-worker` is removed and rejected; `--check-in-seconds N` remains (#538)

## [4.8.0] - 2026-11-07

### Changed

- Execute stage and repair models and efforts now come from the project file `steering/sdlc-models.json`, created by `/sdlc-onboard-project` and completed by `/sdlc-upgrade-project` without changing project values. The plugin defaults are unchanged except the verify effort, now `high`. Invalid configuration stops `/sdlc-execute` before any Herdr, Git, or GitHub call, and `provider/model` ids pass through verbatim (#535)

## [4.7.0] - 2026-10-26

### Added

- Set a Claude Code `/goal` for each `/sdlc-execute` run that resolves issues, naming every queued issue in run order, so the supervising session keeps going until each one is merged and closed or the run is stopped; a run whose goal cannot be set stops with `goal_unavailable` (#529)

## [4.6.0] - 2026-10-26

### Changed

- Let the `/sdlc-execute` supervisor take any safe, reversible action that moves delivery forward at every stage, halt only when the person must act, and diagnose hung worker processes instead of continuing them (#526)

## [4.5.0] - 2026-10-26

### Changed

- Clean up the issue branch and sync the default branch after successful delivery (#523)

## [4.4.12] - 2026-10-25

### Changed

- Insert a blank line between an empty matching CHANGELOG heading and the generated bullet (#519)

## [4.4.11] - 2026-10-25

### Changed

- Require the (#N) citation on hand-written CHANGELOG [Unreleased] entries (#514)

## [4.4.10] - 2026-10-25

### Changed

- File generated bug-fix CHANGELOG lines under ### Fixed (#512)

## [4.4.9] - 2026-10-25

### Fixed

- Keep determiner-qualified legacy dependency references local and ignore inline code spans in legacy dependency parsing (#504)

### Changed

- Fix legacy dependency parsing of determiner-qualified issue references and inline code spans (#504)

## [4.4.8] - 2026-10-25

### Changed

- Fix duplicate CHANGELOG entry when delivery rolls a hand-written issue entry (#503)

## [4.4.7] - 2026-10-25

### Changed

- Fix PR-evidence resolution when a same-name push check exists (#501)

## [4.4.6] - 2026-10-25

### Fixed

- `/sdlc-upgrade-project` no longer rewrites `Oh My Pi` and whole-word `OMP` prose in registered steering snippets to `Claude Code`, which produced contradictory sentences such as "It is not a Claude Code plugin." Those lines are now listed as report-only prose findings on `steering-v4-host-language`. Command-token and validation `config.program` / `config.args` mapping is unchanged (#487).

### Changed

- Remove the Oh My Pi prose rewrite from steering-v4-host-language (#487)

## [4.4.5] - 2026-10-25

### Changed

- Route /sdlc-execute against the fetched remote default branch instead of the stale local ref (#502)

## [4.4.4] - 2026-10-25

### Fixed

- `/sdlc-upgrade-project` no longer flags an already-singular spec package for `frontmatter-fix` because its prose or headings contain "Issues" (#486). Plural detection reads only a `**Issues**:` field line. Gherkin `# Issue:` / `# Issues:` / `# Date:` / `# Status:` / `# Author:` comment headers are normalized in place, keeping their comment syntax, instead of gaining duplicate bold `**Issue**`, `**Date**`, `**Status**`, and `**Author**` lines. Bold-form frontmatter normalization is unchanged.

### Changed

- Stop frontmatter-fix from flagging specs whose prose mentions Issues (#486)

## [4.4.3] - 2026-10-25

### Fixed

- `/sdlc-upgrade-project` detection no longer aborts with `dependency_dangling` on legacy dependency prose that names a pull request or another project's issue (#485). Markdown table rows and references qualified as a pull request or by another project or repository are ignored, and any other legacy candidate whose endpoint is not a repository issue is reported as a `dependency_dangling_candidate` finding instead of being proposed. Existing official edges with dangling targets still fail closed.

### Changed

- Reject non-issue legacy dependency references instead of aborting upgrade detection (#485)

## [4.4.2] - 2026-10-25

### Changed

- Reject non-issue legacy dependency references instead of aborting upgrade detection (#485)

## [4.4.1] - 2026-10-25

### Fixed

- First-run delivery is no longer blocked by a missing changelog or by push-event checks (#484). Onboarding creates `CHANGELOG.md` with a `## [Unreleased]` section when it is absent, and `prepare-version` fails with `version_artifact_missing` and a summary naming what is missing, before it changes any file. `/sdlc-execute` prints that summary, and `/sdlc-upgrade-project` proposes creating a missing `CHANGELOG.md`. A successful push-event check no longer blocks PR delivery, while a failed check of any event still does.

### Changed

- Fix first-run delivery: missing CHANGELOG.md and push-event checks block /sdlc-execute (#484)

## [4.4.0] - 2026-10-24

### Added

- `/sdlc-execute` runs as an Opus supervisor (#491). It refuses a session that is not on an Opus or Fable model, with no Herdr, Git, or GitHub call, and no longer forces the orchestrator onto Haiku. The controller now yields a stage report at every worker settlement and a check-in report while a worker runs (default every 5 minutes, `--check-in-seconds N`, or sooner when the pane or `.waiting` marker stalls). The session answers through `sdlc-execute.mjs supervise`/`decide`/`wait` with accept, continue, prompt, re-dispatch (including verify re-runs after an environmental failure), or halt. No call outlasts the Bash timeout, and the full-green gate stays the only route to merge. Worker stage models are unchanged.
- The verification finalizer writes the report's issue-scope marker from `scripts/issue-spec-scope.mjs` (`--marker`), so a hand-written marker can no longer fail a passed gate (#491).

### Changed

- Every execute worker prompt forbids switching the shared checkout's branch to read another ref (#491).

### Fixed

- The execute supervisor tests pass under an ancestor `"type": "module"` `package.json` (#491).
- A failed Herdr integration probe always names its cause, or says it returned no result, instead of printing `exit undefined` (#491).

## [4.3.2] - 2026-10-24

### Changed

- Fix write-spec stopping silently after a spec merge that outlasts the Bash timeout (#489)

## [4.3.1] - 2026-10-24

### Changed

- Fix write-spec stopping silently after a spec merge that outlasts the Bash timeout (#489)
- `/sdlc-execute` now names why `herdr integration status` failed (spawn error, signal, or exit status) on stderr instead of only suggesting a reinstall, and the execute supervisor tests reap their pipe-holder processes even when a fixture never blocks (#489)

## [4.3.0] - 2026-10-24

### Added

- `/sdlc-upgrade-project` migrates v3 Oh My Pi wording and moves project instructions to `CLAUDE.md` (#469). Three new groups propose these changes:
  - `steering-v4-host-language` rewrites v3 host tokens in registered steering snippets and manifest validations (`omp` to `claude`, `--print` to `-p`, `.omp/sdlc/` to `.nmg-sdlc/`) and `Oh My Pi`/`OMP` prose to `Claude Code`, through the shared steering writer.
  - `contributing-v4-host-language` replaces the v3 `drives Herdr omp worker panes` sentence in `CONTRIBUTING.md`.
  - `agents-to-claude-md` moves root `AGENTS.md` to `CLAUDE.md`, renaming it or appending it to an existing `CLAUDE.md`. Claude Code loads `CLAUDE.md` as project memory, and `AGENTS.md` is not loaded.

  `/sdlc-onboard-project` and managed-section reconciliation now write the spec-context section to `CLAUDE.md`.

### Changed

- The steps that ran on Sonnet now run on Haiku at `xhigh` effort (#482). These are the execute `implement` and `deliver` stages, `/sdlc-open-pr`, and the `spec-implementer` and `deliverer` subagents.
  - Stage workers start with `claude --model haiku --effort xhigh`.
  - `commands/sdlc-open-pr.md` and the two agent files declare `effort: xhigh`. The new `SDLC_EFFORTS` table in `src/host-events.mjs` is the source.
  - Repair re-dispatch still runs on Opus at the default effort, and the Opus and existing Haiku steps are unchanged.

### Fixed

- `/sdlc-execute` now bumps the version before it verifies, so its deliveries release a new version (#482). Before this, nothing in the execute flow ran `sdlc-deliver.mjs prepare-version`, and #469 merged with `VERSION` unchanged.
  - The controller runs `prepare-version` on the clean, published issue branch before it dispatches verify or deliver, and verifies any head that the version commit changes.
  - Delivery refuses an unprepared version with `version_not_prepared`, before it creates a pull request.

## [4.2.2] - 2026-10-24

### Fixed

- Live smoke provisioning no longer loses its Claude Code agent at the workspace-trust dialog (#473). In the provider's narrow provisioning pane, Herdr reports the trust dialog as a ready agent, and the `/sdlc-draft-issue` prompt's Enter confirmed its preselected `No, exit`. The readiness loop now accepts a visible trust dialog for the owned clone before it trusts readiness. `claudeDialog` now matches dialog labels that wrap across lines.
- `NMG_SDLC_AUTOPILOT=1` and the write-spec Finished approval now end plan mode without Claude Code's plan-approval dialog (#474). The hooks module's `ExitPlanMode` allow now carries the tool input back as `updatedInput`, which Claude Code requires before it settles a tool that needs the person.
- The live smoke gate no longer stops at `candidate identity unavailable` (#476). Its candidate-tree step named the gitignored `.nmg-sdlc` directory in an exclude pathspec, which git rejects. It now excludes `.nmg-sdlc` only where it is not already ignored.
- The live smoke gate no longer hangs on the workspace-trust dialog in its fresh delivery clone (#477). The provider now trusts that clone from a short-lived pane it owns before it runs the nested `/sdlc-execute`.
- `/sdlc-upgrade-project` detection no longer fails with `Repository issue listing failed` on repositories with more than about two hundred issues (#478). `sdlc-upgrade.mjs` now allows command output beyond Node's 1 MiB default.

## [4.2.1] - 2026-10-24

### Fixed

- `/sdlc-execute` no longer closes a worker's pane while that worker waits on its own background command, so the registered gate is no longer cancelled partway through (#470). A worker that ends a turn while a `run_in_background` command for its step still runs writes `.nmg-sdlc/handoffs/<N>-<step>.json.waiting`. The controller then polls `herdr agent wait --until working --timeout` until the worker resumes. A settled worker with neither a handoff nor that marker gets one reminder before it counts as stopped. A branch with no commits relative to the default branch is now implemented before it is verified, and a verify worker that stops without a handoff is retried as verify instead of becoming an implement repair.

## [4.2.0] - 2026-10-24

### Added

- Each nmg-sdlc step runs on its assigned Claude Code model, and the session model is never changed (#464). `SDLC_MODELS` in `src/host-events.mjs` defines the one map. Execute stage workers start with `--model`: `haiku` for start, `sonnet` for implement and deliver, `opus` for verify, and `opus` for a repair re-dispatch. `commands/sdlc-status.md`, `sdlc-verify-code.md`, and `sdlc-open-pr.md` declare `model` frontmatter (`haiku`, `opus`, `sonnet`). The hooks module rewrites main-loop `turn.step` models for `/sdlc-execute` (`haiku`) and the six interactive commands (`opus`) until you submit your own prompt or change the session model. `agents/spec-implementer.md` and `agents/deliverer.md` now declare `model: sonnet`.

## [4.1.0] - 2026-10-24

### Changed

- `/sdlc-execute` is now registered by the hooks module `hooks/register.ts`, like `/sdlc-write-spec` and the other interactive commands, so it runs as plain `/sdlc-execute` instead of appearing as the plugin command `nmg-sdlc:sdlc-execute`. It renders its workflow and submits it as the person's prompt without entering plan mode. It is now TUI-only: under `claude -p` or the SDK it prints `Run /sdlc-execute in the TUI.` and exits 2. `commands/sdlc-execute.md` is removed; `/sdlc-status`, `/sdlc-verify-code`, and `/sdlc-open-pr` remain plugin command files.

## [4.0.0] - 2026-10-24

### Changed (BREAKING)

- **BREAKING CHANGE (4.0.0):** nmg-sdlc is now a Claude Code plugin; the Oh My Pi extension is removed. Every 3.x capability keeps its behavior under the new host. The plugin manifest is `.claude-plugin/plugin.json`. The hooks module `hooks/register.ts` (declared by `hooks/hooks.json`) registers the six interactive `/sdlc-*` commands. The four automated commands remain plugin command files in `commands/`. Herdr workers are Claude Code sessions. Runtime state moves from `.omp/sdlc/` to `.nmg-sdlc/`.
- This release follows the repository-rewrite precedent of 3.1.0 rather than the major-bump rule in the Versioning Policy. The host cutover changes every public surface at once and has no single issue owner, so there is no approved `**Version bump**: major` spec line. `references/rewrite-contract.{json,md}` is now the nmg-sdlc 4.0 Repository Rewrite Contract (Release 4.0.0, Runtime Claude Code, Orchestration Herdr Claude workers). It records the 16 current capabilities without a synthetic issue number.

### Changed

- Interactive commands (`/sdlc-draft-issue`, `/sdlc-write-spec`, `/sdlc-onboard-project`, `/sdlc-upgrade-project`, `/sdlc-steering`, `/sdlc-run-retro`) enter native plan mode through the hooks module. The module renders the workflow with `scripts/sdlc-render-prompt.mjs`, runs builtin `/plan`, and then submits the workflow as the person's prompt. Under `claude -p` or the Agent SDK they print `Run /<command> in the TUI.` and exit 2.
- Interviews use `AskUserQuestion`: 1–4 questions per call, 2–4 options each, the recommended option first and labelled ` (Recommended)`, an automatic typed Other answer, and `multiSelect` for multi-choice questions. Plans are written to the plan-mode plan file headed `# <slug>: <title>` and finished with `ExitPlanMode`, then approved in Claude Code's plan dialog. This replaces OMP `ask` and `xd://propose`. Payloads that must become files after approval, such as steering apply plans, are fenced blocks in the plan file, written under `.nmg-sdlc/plans/` after approval.
- `/sdlc-write-spec` Continue: the hooks module records each merged publication from the Bash result of the verbatim `publish-approved-spec.mjs merge` call. Once the turn ends with an empty prompt box, it re-enters plan mode with the Continue prompt. Finished: an `AskUserQuestion` answer with a Finished label lets the module approve the reply's closing `ExitPlanMode` call, so plan mode ends with no dialog. If the reply ends without that call, the module asks for it once and then shows a warning toast.
- The hooks module rewrites `<plugin-root>`, `${NMG_SDLC_PLUGIN_ROOT}`, and `$NMG_SDLC_PLUGIN_ROOT` in Bash commands, and a leading `<plugin-root>` in Read paths, to the installed plugin's absolute path. Command files use `${CLAUDE_PLUGIN_ROOT}`.
- New `NMG_SDLC_AUTOPILOT=1` session variable for unattended drivers: the hooks module approves every `ExitPlanMode` and answers every `AskUserQuestion` with each question's `(Recommended)` option, else its first option. It replaces OMP pane screen-scraping. The `repository.nmg-sdlc-smoke` provider launches its provisioning Claude pane with it.
- `/sdlc-execute` workers start as `herdr agent start <name> --kind claude --pane <id> -- --plugin-dir <plugin-root> --permission-mode <mode>`. `--plugin-dir` makes every worker run the controller's own plugin version. `<mode>` is `auto` unless `NMG_SDLC_WORKER_PERMISSION_MODE` names one of `default`, `acceptEdits`, `auto`, `dontAsk`, or `bypassPermissions`. The Herdr integration check now expects a `claude:` integration (`herdr integration install claude`).
- `agents/*.md` are Claude Code plugin subagents (`nmg-sdlc:<name>`). Model roles map `@fast` → `haiku` and `@review` → `opus`.
- Workflows invoke the `skill-creator` skill with the `Skill` tool before editing skill-bundled files, replacing `skill://skill-creator`. Live exercises use `claude -p --plugin-dir <checkout>` through `scripts/exercise-claude.mjs` (renamed from `scripts/exercise-omp.mjs`); an interactive command there reports `interactive_only` and exits 2. The managed ignore line is `.nmg-sdlc/` (`scripts/nmg-sdlc-ignore.mjs`, `NMG_SDLC_IGNORE_LINE`).
- `/sdlc-upgrade-project` adds the `runtime-state-v4`, `nmg-sdlc-ignore`, `agents-v4-host-language`, and `packaging-v4-claude-code-herdr` migration groups, and removes `omp-sdlc-ignore` and `packaging-v3-omp-herdr`.
- Delivery keeps `VERSION`, `package.json`, and `.claude-plugin/plugin.json` synchronized; technical steering declares `.claude-plugin/plugin.json` as a version mirror.
- The tool map moves from `references/codex-tooling.md` to `references/claude-code-tooling.md`.

### Removed

- The OMP extension factory `src/extension.ts`, the `omp.extensions` manifest in `package.json`, the TUI `input` rewrite, `rewriteInteractiveInput`, `sessionModeFromEntries`, `isInteractiveHeadless`, and `materializeRuntimeMessages`.
- OMP `ask`, `xd://propose`, `local://` plan payloads, the `/plan` toggle exit after write-spec Finished, `omp --print`/RPC exercise paths, `--kind omp`/`--kind pi` workers, `herdr integration install omp`, and the OMP paste configuration (`.omp/sdlc/omp-controller.yml`, `paste.largeMenuThreshold`), which Claude Code does not need.

### Fixed

These fixes landed after 3.26.0 on the Oh My Pi runtime and ship in 4.0.0. Where an entry describes OMP mechanics (TUI editor `/plan`, `ask`, `xd://propose`, `omp` panes), the Claude Code equivalent above now applies.

- `/sdlc-execute` recognizes an already-delivered issue from a non-issue branch (#447). Before admission, the controller reads the issue's live state and closing pull requests. A CLOSED issue with exactly one same-repository MERGED closing pull request (with `mergedAt`, a merge commit, a closing reference to the issue, and a head branch that belongs to the issue) prints `#N: MERGED and CLOSED`, dispatches no worker, and lets the queue continue. A CLOSED issue without that proof stops with `issue_closed_undelivered: #N`, several merged closing pull requests stop with `merged_pr_ambiguous: #N`, and a failed or malformed read stops with `delivery_evidence_unavailable: #N`. None of these starts a worker. OPEN issues still go through label, dependency, and Approved-spec admission.
- Exit native plan mode when `/sdlc-write-spec` Finished is selected (#444): either Finished choice now ends the turn after its output. Native plan mode never ends that text-only turn terminally; it schedules a decision-reminder continuation, so the extension exits there (or at a terminal turn end) by awaiting builtin `/plan` through the focused TUI editor until the session mode is `none`, which also aborts the forced continuation. Other non-terminal turn ends still wait. A draft, missing or unfocused editor, submit failure, or declined `Exit plan mode?` confirmation keeps the draft and warns once that `/plan` exits plan mode.
- The required `repository.nmg-sdlc-smoke` gate provisions its own fresh smoke issue when `NMG_SDLC_SMOKE_ISSUES` is unset (#444), so `/sdlc-execute` verification without operator setup no longer fails with `nmg-sdlc-smoke issues config invalid`. The steering provider runs the real `/sdlc-draft-issue` and `/sdlc-write-spec` workflows in a provider-owned Herdr `omp` pane. It answers every ask with its Recommended option and every plan approval with `Approve and execute`, and closes the pane on GitHub publication evidence. Plan approval is recognized even when the narrow split pane truncates the selector title to `Plan mode - next…`, while Herdr reports the unfocused pane as `done`, and when OMP leaves the focused selector unpainted after an earlier approval replaced the session (the session's pending `xd://propose` result is the evidence), and stall evidence records the last Herdr agent status. A failed or incomplete provisioning returns the URL of every smoke issue it created (or reused) as `github` evidence, including each issue when the draft created more than one. The smoke extension now loads when the steering writer validates a staged copy of `steering/`, so it can be changed through `/sdlc-steering`. Verifying the nmg-sdlc checkout itself now runs that checkout's `scripts/sdlc-execute.mjs` and derives the candidate identity from its Git tree, instead of failing with `nmg-sdlc-smoke candidate identity unavailable` when `NMG_SDLC_PLUGIN_ROOT` names an installed, non-Git plugin package. A delivered provisioned issue is never reused: verifying a new head provisions a fresh issue instead of failing with `nmg-sdlc-smoke terminal head advancement rejected`.
- The `repository.nmg-sdlc-smoke` provider closes a provisioning pane abandoned by a killed driver (#444). It records the provider-owned Herdr pane and its agent name in the recovery state before starting the agent and clears the record only after a confirmed close. A later run that finds interrupted provisioning closes that pane only while the recorded agent still resolves to it, adds the close as evidence, and removes the superseded provisioning clone when a changed identity starts a new provisioning.
- Approved-spec publication no longer fails with `pr_readiness_failed` in private repositories whose account plan lacks branch rules or classic branch protection (#453). When the branch-rules or required-status-check protection request fails with exactly `Upgrade to GitHub Pro or make this repository public to enable this feature. (HTTP 403)`, only that source contributes no required checks. Requirements from the other source still apply, and readiness still waits for fresh successful checks and two CLEAN snapshots at the unchanged head before the exact-head merge. Permission, authentication, generic 403, 404, malformed, and network failures still fail closed, and implementation delivery check queries are unchanged.
- Ordinary delivery no longer merges a pull request that GitHub has not linked to the issue (#448). After the registered gate and immediately before the exact-head merge, delivery reads the pull request's live `closingIssuesReferences` and requires an entry with the issue number and the same-repository issue URL. When that entry is absent, delivery issues no merge and fails `closing_linkage_unobserved` (`PR #P does not link issue #N; exact-head merge not attempted`), leaving the pull request open and the issue branch intact. The open-pr deliver worker treats this as non-terminal: it waits for CI and the pull request's other checks and processes, re-observes linkage, diagnoses repository-specific causes, and reruns ordinary delivery with no numeric observation limit. Post-merge reconciliation of an already-MERGED pull request, including `delivery_linkage_unproven`, is unchanged.
- START reports a closed issue as `issue_closed` instead of `issue_unreadable` (#449). When `gh issue view` succeeds and returns `state: CLOSED`, the start controller writes a failed handoff with `reasonCode: "issue_closed"` and summary `GitHub issue #N is CLOSED` before any dependency read, runtime untracking, or git command. Failed, unparseable, number-mismatched, and unknown-state reads still fail `issue_unreadable`; OPEN issues start unchanged.
- `/sdlc-status` reports the branch pull request again with GitHub CLI 2.97.0 (#458). The status query no longer requests `reviewThreads`, which `gh pr view --json` rejects with `Unknown JSON field`, so `pullRequest` is populated and `/sdlc-execute` verify observes a draft pull request at the current head instead of repeating `pr_evidence_pending`. A pull-request query that fails for any reason other than `no pull requests found for branch` adds one bounded `pull request fetch failed: …` gap, and unparseable output adds `pull request parse failed: …`.

### Migration Notes

- Install with `/plugin marketplace add Nunley-Media-Group/nmg-plugins` and `/plugin install nmg-sdlc@nmg-plugins`, or load a checkout with `claude --plugin-dir <checkout>`. Run `herdr integration install claude` once per machine, then open a fresh Claude Code session.
- Run `/sdlc-upgrade-project` in each consumer project. Approve `runtime-state-v4` to move `.omp/sdlc/` into `.nmg-sdlc/` (existing `.nmg-sdlc/` files are never overwritten, and conflicts are preserved). Approve `nmg-sdlc-ignore` for the `.nmg-sdlc/` ignore rule and `agents-v4-host-language` for the managed `AGENTS.md` comment.
- Workers run with `--permission-mode auto`. Set `NMG_SDLC_WORKER_PERMISSION_MODE` in the controller's environment to choose another supported mode.
- Herdr workers are `--kind claude`. Scripts or drivers that passed `--kind omp`/`--kind pi`, used `omp --print`, or scraped OMP panes must switch to `--kind claude`, `claude -p`, and `NMG_SDLC_AUTOPILOT=1` respectively.
- Interactive gates are `AskUserQuestion` and `ExitPlanMode`. Approve plans in Claude Code's plan dialog; never set `NMG_SDLC_AUTOPILOT` in a session you use yourself.
- Repository maintainers: version bumps update `VERSION`, `package.json`, and `.claude-plugin/plugin.json`. See the updated `README.md`, `AGENTS.md`, `CONTRIBUTING.md`, and `docs/decisions/2026-10-24-claude-code-cutover.md`.

## [3.26.0] - 2026-09-26

### Changed

- Bump the plugin minor version to 3.26.0.

### Fixed

- Return `/sdlc-write-spec` to native plan mode after each merged publication: the extension records the authoritative merge result and, once the execution turn ends, submits `/plan` plus the complete Continue workflow through the TUI editor instead of queuing a follow-up message that never ran `/plan`. A selected next issue gets its own plan-mode Discovery, plan, and `xd://propose`, write-spec runs `merge` verbatim so the extension recognizes the publication, and published[] survives the session clear of plan approval. The `repository.nmg-sdlc-smoke` provider now resumes the undelivered remainder of a partially delivered queue in the retained clone under the same invocation instead of failing permanently, and `/sdlc-execute` leaves a delivered issue branch (or continues from the first queued issue's branch) when resuming a queue (#438).

## [3.25.1] - 2026-09-26

### Fixed

- Continue an explicit `/sdlc-execute #A #B` queue after #A is delivered: when the checkout is still on #A's branch and #A's PR is MERGED at that head with #A CLOSED and a clean worktree, the controller switches to the repository default branch before #B instead of stopping with `active_issue_conflict`; undelivered or dirty branches still fail closed (#441).

## [3.25.0] - 2026-09-25

### Changed

- Bump the plugin minor version to 3.25.0. `/sdlc-execute` resumes from the current issue branch and live Git/GitHub evidence through start (when needed), implement, verify, and deliver; obsolete host-review stages and checkpoint/one-use recovery authority are removed.
- Require a complete passing registered steering gate at the exact source head before PR ready or merge. PR-only checks use a controlled draft and a final Pass report; required local failures defer the smoke provider without treating it as passed.
- Reconcile exact-head publication and merged/closed outcomes without replaying a push or merge. The required smoke gate binds its pre-merge receipt to the outer invocation and verifies a new merged PR and closed issue.

## [3.24.9] - 2026-09-24

### Fixed

- Observe every review sibling through idle/done before exact host-receipt reads; allow 30 one-second receipt rechecks, retain unproven evidence without replay, and preserve one owner-bound whole-stage replacement for proven prohibited access (#420).

## [3.24.8] - 2026-09-24

### Fixed

- Wait through stale `UNSTABLE` mergeability on an exact-head spec PR after passing CI, requiring two fresh passing `CLEAN` observations before the guarded squash merge; preserve explicit policy-block and draft rejection (#429).
- Recover one owner-bound approved-spec start after another worktree releases its branch, reconcile squash-merged default history without force, and bind its synchronized head before implementation; resume exact pre-publication dirty work and report failed START/IMPLEMENT proofs with one owner-safe re-probe instead of generic blockers, without weakening publication or exact-head gates (#418).
- Treat coherently different prior smoke verification identities or queues as retained historical evidence instead of blocking a fresh registered attempt; keep same-attempt malformed recovery fail-closed (#423).

## [3.24.5] - 2026-09-23

### Fixed

- Reconcile exact-head spec PRs merged remotely even when GitHub CLI fails its local checkout; preserve worktrees and resume labeling without duplicate publication (#415).

## [3.24.4] - 2026-09-23

### Fixed

- Allow one owner-bound rerun of registered verification when exact-head required external evidence alone remains Incomplete after its prerequisite returns; preserve the report and intervention if fresh evidence still does not pass (#413).

## [3.24.3] - 2026-09-22

### Fixed

- Recover an exact failed `issue_unreadable` START once after a fresh issue read succeeds, preserving the original handoff in an immutable archive and blocking changed or repeated evidence (#411).

## [3.24.2] - 2026-09-22

### Fixed

- Admit a distinct explicit issue after independently proving the prior failed-deliver run's exact recorded PR/head merged, its linked issue closed, and its merge commit reached the clean default checkout; archive the original failed checkpoint and evidence instead of forging success (#409).

## [3.24.1] - 2026-09-22

### Fixed

- Wait for exact-head spec-only PR checks to reach terminal success and fresh clean merge readiness before squash merge; retain unreported/pending CI observation and fail on terminal checks or policy blocks (#407).

## [3.24.0] - 2026-09-18

### Changed

- Restrict drafted issues and specs to executable software requirements (#404)

## [3.23.0] - 2026-09-17

### Fixed

- Resume the exact consumed repaired-publication invocation after bounded pane, process, or controller loss without minting another allowance; persist exact split ownership before fallible reproof, restore archive-bound handoff bytes safely, and clean only attempt-owned unused panes (#394).
- Require a distinct native-plan proposal for every write-spec continuation issue, queueing one same-session follow-up only after authoritative merged publication and post-merge remediation (#400).
- Keep missing, registering, pending, and CI-attributable `BLOCKED` check evidence in exact-head 30-second delivery observation until terminal success, while preserving explicit failure and non-CI blocker handling (#400).
- Automatically resume a proven absent remediable worker once when its exact branch/HEAD checkpoint has no valid terminal handoff, consuming a durable run/issue/stage record before redispatch and falling back to one bounded intervention only after safe progress is unavailable or consumed (#374 regression).
- Split mixed `Incomplete` verification by exact-head canonical results: required failed built-in commands consume one durable recovery and rewind through implement/reviews/verify, while incomplete-only, external-provider, stale, unsafe, or consumed evidence remains intervention (#354 regression).

## [3.22.1] - 2026-09-15

### Fixed

- Resume a closed exclusive implement worker exactly once only after proving one strict-descendant, single-parent, owner-subject commit with non-denied outcome paths and clean tracked, untracked, ignored, and terminal evidence; investigate remaining Acceptance instead of replaying completed work (#396).

## [3.22.0] - 2026-09-14

### Changed

- Make execute implement/fix mutation outcome-driven and deny-list constrained; task `File(s)` declarations are optional hints, not a publication ceiling (#398).

### Fixed

- Reject admitted delivery tasks with missing, near-miss, or duplicate canonical `File(s)` declarations before spec publication or execute worker dispatch (#383).
- Detect a singular recoverable `Files` task label during digest-bound publication upgrade and rewrite it to canonical `File(s)` without weakening fail-closed delivery parsing (#386).
- Support digest-bound single-package publication-only detection/apply with exactly one spec, legacy-first command resolution, descriptor-bound files and stable directory listings, descriptor-carried task planning, high-resolution identities, exact large issue digits, hidden-task visibility, byte-preserving rewrites, fsynced root staging, final authority/target/stage/lock ordering, cooperative exclusive locking, one atomic rename, and truthful applied cleanup failure—without unrelated upgrade phases, GitHub label backfill, native dependencies, or impossible identity-conditional pathname guarantees (#388).
- Add a native read-only owner-bound implementation scope probe, separate spec/read-only inputs from tracked and explicitly untracked mutation authority, surface stale run/actual/owner branch disagreement, and migrate publication consumers to structured `scope.allowedPaths` without controller locks or recovery writes (#390).
- Allow parameter-free execute to recover one pre-implementation intervention only after owner-bound scope, exact HEAD/branch/run/owner identity, unconditional lifecycle-derived bounded no-follow handoff validation, separator-preserving byte-exact `Files` to `File(s)` repair, complete ignored/untracked classification with `.DS_Store` restricted to exact scope-derived repository/workspace/platform roots, clean implementation paths, bounded terminal workflow evidence, and unused durable ownership are proven; repeat the classifier under the controller lease, archive the original handoff byte-identically, record its immutable path and digest, and consume once before dispatching only the standard `sN-implement` worker without remediation state (#392).

## [3.21.3] - 2026-09-13

### Fixed

- Reconcile a workflow-recovered smoke delivery against its original externalized run/config/issue/baseline/clone identity, verified-head ancestry, controller-owned session and delivery evidence, and bounded exact-head MERGED/CLOSED GitHub proof after a nested execute exits nonzero. Terminal reruns reuse immutable proof without replacement fixtures; missing or mismatched evidence and bare outer ownership bypasses still fail (#379).
- Preserve exclusive smoke recovery lock ownership under contention so a failed writer cannot remove the active writer's lock (#379).
- Revalidate terminal smoke proof across a verification-owned #379 provider-fix head advance only when the original head is an ancestor and every intervening path is approved; repeat ancestry, path, baseline, and exact remote proof checks on every replay without rerunning smoke or replacing the original audit identity (#379).

### Changed

- Reject non-canonical spec File(s) before worker dispatch (#379)

## [3.21.2] - 2026-09-13

### Fixed

- Restore isolated subprocess regression coverage for bare execute recovery: legacy attempt 13 consumes one durable repair dispatch, and a failed recovery cannot replay after a new commit (#372). Runtime behavior remains the implementation released in 3.21.1.
- Validate the implementation commit subject, including its literal `#N` owner, before staging, commit, or push instead of discovering a contract mismatch only during publication reconciliation (#372).
- Fast-forward a reused canonical remote issue branch to current default only when its old head is proven fully integrated, preventing stale spec branches from creating avoidable delivery conflicts while preserving divergent implementation work (#372).

### Changed

- Complete bounded operator-authorized recovery of stopped delivery (#372)

## [3.21.1] - 2026-09-08

### Fixed

- Enforce host-restricted file-assigned review slices, capture final assistant results without terminal scraping, reject empty/missing/unproven review output, and preserve original evidence during one bounded replacement (#374).
- Reconcile known publication commits and exact upstream outcomes under stable logical owners without duplicate commits, force-pushes, or renewed recovery allowances across sessions and leases; preserve validated controller identity through both freshly acquired and joined publication leases (#374).
- Inspect mergeability against approved task scope and rerun stale gates after safe base reconciliation; distinguish automatic review from human authority and reconcile exact-head merge/linked closure without replay (#374).
- Preserve complete source bare-recovery discovery, status, ownership, and one-shot predecessor compatibility without changing predecessor spec ownership or failure history (#374).
- Resolve the smoke controller from the selected plugin root and propagate that root into clone execution, keeping candidate review-receipt inspection on the same isolation module identity and failing unresolved controllers before remote execution (#374).
- Read approved task publication paths in plain or backtick form with comma/semicolon separators; reject ambiguous prose and unsafe paths, ignore annotations and out-of-task declarations, and exclude delivery-owner-only entries (#374).

### Changed

- Recover bounded automatic delivery stops without loops (#374)

## [3.21.0] - 2026-09-07

### Fixed

- Stop execute after two completed same-step remediations without progress, preserve blocked/intervention and loop stops on resume, and require recorded ownership before reusing remediation panes (#369).
- Keep execute supervision outside the invoking POSIX process tree before work starts, so host tree cancellation and signals close owned worker panes, including pending prompts; preserve explicit retention and cleanup-failure evidence (#369).
- Keep failed worker startup ownership until cleanup resolves instead of leaving untracked panes (#369).
- Retain controller lease ownership when ordinary stop, remediation-limit cleanup, or synchronous cancellation cannot close an owned pane or persist cleanup; preserve the cleanup diagnostic through the final checkpoint (#369).
- Terminate remaining owned descendants after unexpected leader loss without hanging on inherited output pipes across execute, verification, smoke, and exercise supervision; preserve usage exit status 2 (#369).
- Let a validated passed delivery handoff escape a remediation-loop stop through the existing exact-head merge and issue-closure checks (#369).
- Accept canonical named-scenario evidence from implicit issue scopes, compare finalization and delivery reports against fresh live scope, and route safe local report-evidence errors into bounded verification repair instead of unnecessary intervention (#369).

### Changed

- Replace the README with a complete supported operating guide and reinforce registered steering with bounded, plugin-only smoke experiments; unrelated smoke-project findings are not a repair backlog (#369).

### Changed

- Detect execute remediation loops and close workers on cancel (#369)

## [3.20.10] - 2026-09-05

### Fixed

- Repair and reverify in-scope implementation gaps before escalation; route remaining repairable work through existing fresh-session remediation while preserving external-authority and publication blockers (#366).

### Changed

- Route recoverable implementation failures into repair and reverification (#366)

## [3.20.9] - 2026-09-05

### Fixed

- Make completed delivery re-entry idempotent after restoring the default branch, while requiring fresh exact-head merge and issue-closure proof (#362).

## [3.20.8] - 2026-09-05

### Fixed

- Close automated delivery contribution-evidence gaps before pull-request mutation and repair body-only gate failures in place (#360).

## [3.20.7] - 2026-09-04

### Changed

- Canonicalize explicit pull_request_target delivery checks (#357)

## [3.20.6] - 2026-09-03

### Fixed

- Canonicalize explicit `pull_request_target` checks only after their linked Actions run proves PR-scoped provenance at the exact pull request head, while retaining required and unfiltered checks and preserving fail-closed boundaries (#357).

## [3.20.5] - 2026-09-03

### Changed

- Replace status-only live smoke verification with an invocation-scoped fresh issue queue, explicit verify-pane environment propagation, single-branch clone reuse of published issue branches, and exact current-run merged/closed GitHub proof (#343).
- Deliver fresh generated worker prompts exactly once through nonblocking `herdr agent prompt`, disable OMP's interactive large-paste menu for controller-owned workers, and persist crash-safe activation before any worker may settle or close (#347).

### Changed

- Route remediable failed verification into rN-verify (#354)

## [3.20.4] - 2026-08-31

### Changed

- Repair obsolete steering manifests during project upgrades (#314)

## [3.20.3] - 2026-08-31

### Changed

- Permit same-pane restarted controller lease recovery (#339)

## [3.20.2] - 2026-08-31

### Changed

- Fix final-head evidence hang on workflow-qualified check names (#336)

## [3.20.1] - 2026-08-31

### Changed

- Resume exact-head delivery after authorized reconciliation (#333)

## [3.20.0] - 2026-08-31

### Changed

- Add explicit recovery for confirmed stale controller leases (#328)

## [3.19.3] - 2026-08-30

### Fixed

- Keep observing live review workers after non-stall prompt-wait failures until valid review evidence appears or the worker disappears (#320).

### Changed

- Keep observing live review workers after prompt-wait failure (#320)

## [3.19.2] - 2026-08-30

### Changed

- Remediate failing hosted checks that are not branch-protected (#319)

## [3.19.1] - 2026-08-30

### Fixed

- Include every distinct unfiltered pull-request check in delivery snapshots so failing non-required hosted checks enter remediation instead of polling indefinitely (#319).

## [3.19.0] - 2026-08-29

### Changed

- Migrate completed legacy execute checkpoints before identity enforcement (#321)

## [3.18.11] - 2026-08-28

### Changed

- Materialize packaged controller paths across hosts (#311)

## [3.18.10] - 2026-08-28

### Fixed

- Reuse exact local or origin issue branches during start instead of failing when a merged spec pull request left the canonical branch name on the remote (#316).

## [3.18.9] - 2026-08-28

### Fixed

- Stop settled retained and remediation workers with missing handoffs instead of waiting indefinitely for a future `working` transition; future-working waits now require positive prompt-race evidence (#293).

### Changed

- Persist exact-head delivery CAS and isolated session tokens (#293)

## [3.18.8] - 2026-08-28

### Changed

- Persist exact-head delivery CAS and isolated session tokens (#293)

## [3.18.7] - 2026-08-28

### Fixed

- Rebind existing delivery PRs to controller-owned version commits without accepting foreign head drift, restore later issue branches before matching live retained workers during multi-issue resume, reject symlinked isolated-session state or handoff targets before state reads or command execution, and persist terminal cancellation from the latest checkpoint revision before releasing the controller lease (#293).

### Changed

- Persist exact-head delivery CAS and isolated session tokens (#293)

## [3.18.6] - 2026-08-28

### Fixed

- Reject unknown steering snippet fields, including obsolete `byteBound`, at initialize and migration input boundaries before producing plan actions or manifest output (#291).
- Run each controller-owned review and artifact/handoff finalization in one resolved-base sibling OMP prompt, waiting on validated evidence instead of unreliable worker-state detection (#292).
- Execute supported script CLIs through locally linked OMP plugin paths by comparing canonical real entry paths while keeping module imports inert (#292).

### Changed

- Select review base without interactive picker parsing (#292)

## [3.18.5] - 2026-08-28

### Changed

- Remove all automated-body, worker-prompt, plugin-fragment, builtin-fragment, and worker-header prompt-size ceilings; obsolete `byteBound` keys now fail as unknown while structural validation and provenance remain intact (#291).

### Fixed

- Enforce one canonical-project controller lease, exact retained-worker ownership, and default cleanup of controller-owned panes; `--retain-worker` remains the explicit debugging escape (#291).

### Changed

- Enforce one controller writer and close stale workers (#291)

## [3.18.4] - 2026-08-28

### Changed

- Release leftover completed execute checkpoints on startup (#303)

## [3.18.3] - 2026-08-27

### Fixed

- Remove completed `/sdlc-execute` checkpoints and exact run-owned handoff and prompt-provenance files so a differently identified queue can start; unsafe cleanup now fails closed with `completed_cleanup_failed` (#299).

## [3.18.2] - 2026-08-27

### Changed

- Bind SDLC run checkpoints to project identity with CAS writes (#290)

## [3.18.1] - 2026-08-27

### Fixed

- Issue #286 removes the remaining one-hour delivery ceilings and 50-attempt execute observation bounds, keeping live controller waits unbounded until success, genuine failure, explicit cancellation, or confirmed process loss.

## [3.18.0] - 2026-08-27

### Changed

- Issue #286 removes wall-clock deadlines from workflow, Herdr/controller, and canonical verification supervision. Missing `timeoutMs` now means no deadline; explicit cancellation and confirmed process loss remain fail-closed and clean up only owned process groups.

## [3.17.8] - 2026-08-26

### Fixed

- Issue #284 resolves missing aggregate-check events from exact-head GitHub Actions runs and canonicalizes PR-scoped provenance without trusting empty fields.

## [3.17.7] - 2026-08-26

### Fixed

- Issue #282 publishes the exact verification report and proves a synchronized clean branch before execute advances to delivery.

## [3.17.6] - 2026-08-26

### Fixed

- Issue #280 distinguishes complete zero-validation steering artifacts from missing, duplicate, or unknown declared results without weakening fail-closed verification.

## [3.17.5] - 2026-08-26

### Fixed

- Issue #278 makes v3 delivery version synchronization stack-agnostic by updating only the JSON, TOML, and text mirrors declared in project technical steering instead of requiring `package.json`.

### Changed

- Make delivery version synchronization stack-agnostic (#278)

## [3.17.4] - 2026-08-26

### Changed

- Fix write-spec template path resolution (#276)

## [3.17.3] - 2026-08-26

### Fixed

- Issue #276 resolves `/sdlc-write-spec` templates from `workflows/write-spec/templates/`, preventing installed sessions from reading a nonexistent package-root `templates/` directory.

## [3.17.2] - 2026-08-26

### Fixed

- Issue #274 recognizes complete wrapped, paginated OMP `/review` branch-picker pages when the default branch is off-screen, reconstructs only a unique contiguous segment of the known Git branch order, and navigates from the current selection while preserving fail-closed malformed-picker handling.

## [3.17.1] - 2026-08-26

### Fixed

- Issue #269 launches project steering prompt-fragment loading through Node instead of the compiled OMP host executable, restoring project-aware interactive commands while preserving fail-closed runtime validation.

- Issue #269 preserves unresolved controller examples in arbitrary extension context while strict plugin-owned controller materialization still fails closed.

- Issue #271 removes project steering snippet byte caps while retaining explicit plugin catalog bounds, compatibility with legacy project manifests, and existing invalid-record error classification.

### Changed

- Issue #269 synchronizes project steering with the current runtime and adds an always-required, read-only `/sdlc-status --json` smoke against `Nunley-Media-Group/nmg-sdlc-smoke`.

## [3.16.1] - 2026-08-25

### Fixed

- Issue #266 limits installed controller-path materialization to explicit `<plugin-root>` placeholders, preserving project-local commands in runtime context while retaining fail-closed packaged-controller validation.


## [3.16.0] - 2026-08-25

### Changed

- Issue #214 replaces legacy product/tech/structure Markdown authority with a versioned managed steering runtime, registered project snippets and trusted extensions, approval-gated initialize/update/migrate writes, and deterministic identity-bound verification providers. Adds interactive `/sdlc-steering`; required non-pass results now cap verification in code.

### Changed

- Replace Markdown steering with a managed runtime, /sdlc-steering, and deterministic verification (#214)

## [3.15.0] - 2026-08-25

### Fixed

- Issue #259 recognizes complete unnumbered review branch pickers when narrow panes soft-wrap known branch names and render the selection cursor on its own line; reconstruction is limited to the controller's exact ordered Git branch list, while incomplete or ambiguous rows still fail closed.

### Changed

- Move exact-head delivery into a controller with on-demand remediation (#195)

## [3.14.0] - 2026-08-25

### Changed

- Issue #195 moves versioning, PR create/resume, required-check and GraphQL review-thread polling, controlled-draft H1/H2 evidence validation, exact-head merge, refreshed closure proof, and idempotent post-proof branch cleanup into `scripts/sdlc-deliver.mjs`; it preserves accumulated Unreleased notes, recognizes merged retries, resolves the packaged controller at extension startup, and terminates repeated, pathless, or no-diff remediation as `human_review`.
- Issue #195 restores the implement-only `simplify` prompt fragment and requires verification to preserve fresh two-issue end-to-end GitHub evidence from `Nunley-Media-Group/nmg-sdlc-smoke-20260820001416`.

### Fixed

- Issue #195 delivery now fails closed when required-check collection fails, resumes only verified version commits, preserves originating inline-review locations, uses the repository default base, and requires controlled-draft report publication to advance H1 before merge.

### Changed

- Move exact-head delivery into a controller with on-demand remediation (#195)

## [3.13.0] - 2026-08-25

### Fixed

- Issue #259 waits for complete `/review` mode and base-branch picker structures with exact default-branch rows and supported navigation hints. Counter-present numbered/titleless paths remain supported; the captured footerless unnumbered layout is accepted only with its exact title, navigation hint, at least two plausible branch rows, exactly one cursor marker anywhere, and exactly one independently matched default branch, while title-only, no-navigation, empty, single-row, zero/multiple-cursor, zero/duplicate-default, prose, ambiguous, and incomplete staged screens fail closed.
- Issue #259 re-samples retained review state and complete interactive pickers before blocking settlement waits, preventing stale-status deadlocks without shortening genuine worker waits or starting duplicate workers.
- Issue #259 now distinguishes an absent worker handoff (`missing_handoff`) from an existing unreadable, malformed, schema-invalid, or identity-mismatched handoff (`invalid_handoff`), retains the worker pane, and never starts remediation from invalid evidence.
- Issue #259 re-reads missing or invalid handoffs from settled fresh, retained, delivery, and remediation workers within the existing bounded observation budget, allowing an in-flight correction to validate without duplicate workers or remediation. Exhausted observations still retain the pane and record exact `missing_handoff` or `invalid_handoff`; valid failed/blocked evidence is never retried, and generated prompts validate before emitting `NMG_SDLC_HANDOFF`.
- Issue #259 recognizes either a complete Review Mode picker or a complete base-branch picker on every bounded post-`/review` observation, including after fallback submission. Direct branch pickers receive the computed default-branch keys immediately; mode pickers still select PR-style first, while partial or ambiguous screens receive no keys and fail closed.

## [3.12.0] - 2026-08-24

### Changed

- Issue #213 routes interactive commands, automated command Markdown, and execute worker prompts through an ordered prompt-snippet registry with bounded substitution and machine-readable provenance.

### Fixed

- `/sdlc-execute` now waits for the interactive `/review` base-branch picker to render, selects the repository default branch, and resumes retained review pickers after a stopped controller.

## [3.11.1] - 2026-08-24

### Fixed

- Issue #255 makes onboarding and upgrade add `.omp/sdlc/` to host `.gitignore` files and safely untracks already-committed plugin runtime before start/execute dirty-tree checks.

## [3.11.0] - 2026-08-24

### Changed

- Public commands and worker workflows now resolve installed plugin controllers independently of the target project's working directory, including copied packages and linked installations.

## [3.10.4] - 2026-08-24

### Fixed

- `/sdlc-execute` now waits through transient idle worker states, restores the active issue branch before resumed work, and refuses reviews that compare the default branch against itself.


## [3.10.3] - 2026-08-23

### Fixed

- Bare `/sdlc-write-spec` now immediately offers the lowest-numbered open issues missing `spec-created`, while preserving explicit invocation and the post-publication continuation flow.

## [3.10.2] - 2026-08-23

### Fixed

- Dependency normalization now accepts REST `repository.full_name` objects while preserving GraphQL, string, URL, and strict cross-repository behavior.

## [3.10.1] - 2026-08-23

### Fixed

- `/sdlc-execute` now waits for matching retained active workers, validates their handoffs after settlement, and continues the selected queue while mismatched or unsafe retained-worker states fail closed.

## [3.10.0] - 2026-08-23

### Changed (BREAKING)

- Issue #236 replaces body-derived, epic, spike, label, and sub-issue sequencing with one fail-closed GitHub official blocked-by graph shared by draft, upgrade, execute, start, and status. Upgrade may migrate explicit legacy body evidence without rewriting issue prose.

## [3.9.0] - 2026-08-23
### Changed

- `/sdlc-write-spec` now delegates deterministic issue discovery and continue-candidate filtering to the publication helper while preserving full native plans and the existing approval publication sequence.
- Post-merge spec publication failures now preserve the merged PR state and remediate checkout or labeling without rewriting an already-published spec.
- Spec discovery now fails closed when the worktree `specs/` path cannot be inspected instead of trusting a branch package.

## [3.8.1] - 2026-08-23

### Fixed

- Empty `/sdlc-execute` now embeds its picker contract in the packaged command, passes the selected ordered issue queue without a misleading recommended state or Cancel chip, reopens on empty Continue, and normalizes OMP-expanded `issue://N` / `pr://N` explicit tokens.
- Failed execute handoffs can resume the same issue at a validated earlier `next` gate, rerunning every downstream lifecycle check before delivery or later queued issues.

## [3.8.0] - 2026-08-23

### Changed

- Interactive interview and preference prompts now include a short situation paragraph with the facts needed to choose among the displayed options.

## [3.7.0] - 2026-08-23

### Changed

- Published spec packages now apply the `spec-created` issue label; onboarding and upgrades backfill it for unique complete packages.
- `/sdlc-execute` now accepts comma- or whitespace-separated issue lists, refuses unlabeled issues, and presents open `spec-created` issues for selection when invoked without numbers.

## [3.6.0] - 2026-08-22

### Changed

- `/sdlc-draft-issue` now continues focused interview asks until all material undiscoverable preferences, acceptance criteria, and scope boundaries are gathered instead of sharing a three-ask whole-run quota.

## [3.5.1] - 2026-08-22

### Fixed

- Corrected issue #219's verification report to trace all nine approved scenarios, including SCN009, while preserving its recorded test and delivery evidence.

## [3.5.0] - 2026-08-22

### Fixed

- `/sdlc-execute` now recovers when Herdr reports an idle worker before submitting its pasted prompt, waits for already-working workers to settle, and drives `/review` submission and menu selection as separate UI transitions.
- `/sdlc-execute` now retries one failed Herdr worker startup after a bounded readiness delay before failing closed with `agent_start_failed`.

## [3.4.1] - 2026-08-22

### Fixed

- `/sdlc-execute` now honors a valid passed worker handoff from an idle or done worker even when the Herdr prompt-wait command reports failure.

## [3.4.0] - 2026-08-22

### Changed

- `/sdlc-execute` replaces the simplify stage with two host OMP `/review` and fix-worker pairs against literal `main`; implementation is committed and pushed before review, and every review/fix handoff is controller-validated.

### Fixed

- Execute now submits `/review` to the existing interactive OMP worker and drives its PR-style and base-branch prompts instead of launching a nested OMP process that can hang.
- Retained Herdr workers now recognize `result.agent.agent_status` and `agentStatus`; idle/done workers with passed non-intervention handoffs close, complete, and resume the queue.

## [3.3.0] - 2026-08-21

### Changed

- Moved start-issue and execute orchestration into deterministic Node controllers while preserving sibling OMP workers, resumable handoffs, and compact workflow prompts.

### Fixed

- Repaired execute resume behavior so retained worker panes remain open while successfully repaired handoffs continue the queue.

## [3.2.1] - 2026-08-21

### Fixed

- Approved spec-only pull requests now pass contribution-gate evidence checks and contract verification while implementation pull requests retain full evidence requirements.

## [3.2.0] - 2026-08-21

### Changed

- Reduced injected SDLC prompt size by removing workflow Integration sections, compacting the status workflow, and enforcing post-render UTF-8 byte ceilings.
- Skill-bundled worker edits now resolve the installed `skill://skill-creator` contract instead of requiring a repository-local skill copy.

### Fixed

- `/sdlc-execute` now recovers a visibly pasted `agent_prompt_stalled` worker prompt by submitting Enter once and waiting for the worker to start and settle before applying handoff rules.
- Skill exercises now allow compact workflows without reference pointers while still enforcing `Read \`path\` when ...` grammar for `draft-issue`, and skill-inventory failures accurately describe metadata-only validation.

## [3.1.0] - 2026-08-21

### Changed (BREAKING)

- **BREAKING CHANGE (3.1.0):** Complete rewrite as an Oh My Pi extension + Herdr workflow. Primary surface is `/sdlc-draft-issue`, `/sdlc-write-spec #N`, `/sdlc-execute [#N …]`, and `/sdlc-status`. Installation uses `omp plugin install` (this repo or marketplace) plus `herdr integration install omp` once per machine. Specs are strictly `specs/{N}-{slug}/` owned by a singular `**Issue**: #N` (Status Draft|Approved). Removed Codex packaging and `$` invocation surface, request_user_input gates on automated stages, epic type, spike type, cumulative multi-issue specs/ownership manifests, and the prior runner. Leftover spike ADRs convert through `/sdlc-upgrade-project`.

### Changed

- Public extension commands are now `/sdlc-*` (`/sdlc-draft-issue`, `/sdlc-write-spec`, `/sdlc-execute`, `/sdlc-status`, `/sdlc-verify-code`, `/sdlc-open-pr`, `/sdlc-onboard-project`, `/sdlc-upgrade-project`, `/sdlc-run-retro`). Unprefixed `/execute`, `/draft-issue`, and `/write-spec` commands are removed. Interactive commands still enter native `/plan`. `/sdlc-execute` owns the full queue; `/sdlc-verify-code` and `/sdlc-open-pr` are phase commands when implementation or verification evidence already exists.
- `/sdlc-write-spec #N` now publishes an Approved `specs/{N}-{slug}/` package on a git branch cut from the repository default (not `gh issue develop`), commits `docs: approve spec for #N`, pushes, squash-merges a docs-only spec PR (no `Closes #N`, issue stays open), then asks Continue/Finished. `/sdlc-execute` start-issue cuts implementation from that same default with `gh issue develop --base`. Public commands inline private bundled workflow files from `workflows/`; the package no longer exposes OMP skills or Claude/Codex catalog packaging.
- This repository's CI now runs Jest contract tests and OMP plugin-surface verification on every pull request. Skill-inventory audit no longer requires an `### Inventory Removals` heading in the PR body.
- Interactive `/sdlc-*` commands enter native `/plan` from the TUI `input` event (rewrite to builtin `/plan` + workflow; already-in-plan sessions skip the prefix). Headless print/RPC invocations fail closed (`Run /sdlc-<command> in the TUI.`). Automated `/sdlc-status`, `/sdlc-execute`, `/sdlc-verify-code`, and `/sdlc-open-pr` are file commands in `commands/*.md` so `omp --print` expands them as the initial prompt. Interactive write-spec is not a file command.
- The managed contribution gate is version 5 and supports a strict `repository-rewrite` exception for owner-approved `feat!:` clean cutovers. It waives only current PR issue/spec identity and still requires the explicit rewrite contract, durable rewrite verification, repository contract paths, steering, exact path mapping, and specific verification.
- The working-tree BDD archive now retains only genuinely owned current issue specs. Superseded or mismatched packages remain in Git history; rewrite-only capabilities are recorded without synthetic issue numbers in `references/rewrite-contract.{json,md}`, evidenced in `references/rewrite-verification.md`, and checked by `scripts/verify-current-specs.mjs`.

### Fixed

- `/sdlc-execute` worker prompts now include `$ARGUMENTS: #N` so start-issue and later steps receive the explicit issue number.
- `/sdlc-status` now resolves unique spec directories without duplicating absolute paths, uses the repository's discovered default branch, shares execute's all-artifact approval check, and validates nested readiness/delivery markers against live scope and PR-head evidence. Approved-spec publication excludes unrelated staged changes, rooted execute state keeps handoffs beside `run.json`, and malformed relocated reference paths are removed.

### Migration Notes

- Install via `omp plugin install <repo-or-marketplace>` and `herdr integration install omp`.
- Interactive grooming and spec approval use `/sdlc-draft-issue` and `/sdlc-write-spec #N`.
- Use `/sdlc-execute` (inside Herdr) for automated delivery to exact-head merge + issue closure.
- Run `/sdlc-upgrade-project` on existing projects to modernize legacy spec layouts (`feature-*` / `bug-*` / `.codex/specs/`), split cumulative specs, flatten coordination artifacts, and reconcile frontmatter. All repairs require explicit approval.
- `package.json` + `src/extension.ts` now declare the OMP extension (in addition to `VERSION`).
- See updated `README.md`, `AGENTS.md`, and `CONTRIBUTING.md` for the v3 journey and invocation list.
- Repository maintainers performing an owner-approved breaking clean cutover must declare `SDLC-Exception: repository-rewrite — <reason>` and keep `references/rewrite-contract.{json,md}` plus `references/rewrite-verification.md` synchronized.

## [2.1.0] - 2026-08-16
- Fixed issue #175 by backfilling bare `$nmg-sdlc:start-issue` discovery after readiness filtering, excluding confirmed all-`Done` Project items from automatic shortlists, and preserving explicit issue-number recovery with a reopen warning.

## [2.0.9] - 2026-08-14

### Fixed

- Fixed issue #173 by recognizing the lifecycle-required `issue-scope.json` sidecar in canonical umbrella trees, retaining its bytes in exact publication identity, and preserving strict entry validation and scope-resolver ownership.

## [2.0.8] - 2026-08-14

### Fixed

- Fixed issue #171 by adding shared fail-closed PR-dependent verification readiness, a read-only pending-delivery status, and controlled draft H1/H2 evidence validation that preserves ordinary Pass delivery and every existing review and merge gate.

## [2.0.7] - 2026-08-14

### Fixed

- Fixed issue #169 by aligning aggregate status scope reads with the resolver's existing 256 KiB Markdown limit, preserving narrower unrelated reads and oversized-document failure, and adding a deterministic late-identifier lifecycle regression.

## [2.0.6] - 2026-08-14

### Fixed

- Fixed issue #163 by rejecting prose-only cross-child task checkpoints, requiring structured deliverable records plus whole-issue dependency edges, proving prerequisite availability from merged default-branch closing pull requests, failing closed when active-issue evidence is unavailable, and adding approval-gated idempotent manual audit-repair handoffs without unconditional full-body overwrites.

## [2.0.5] - 2026-08-14

### Fixed

- Fixed issue #162 by adding a strict `issue-scope.json` contract and shared resolver for cumulative feature specs, scoping implementation/resumption/verification/status/pull-request evidence to the active issue's owned-plus-adopted delivery slice, separating explicit prior regression obligations, and failing safely when cumulative ownership is missing or invalid.

## [2.0.4] - 2026-08-14

### Fixed

- Fixed issue #161 by publishing sealed umbrella specs from deterministic unlinked refs, validating actual GitHub closing references before merge and issue timeline state after merge, and adding exact approval-gated recovery for umbrellas proven to have been closed by their marked spec-only publication PR without changing ordinary delivery closure.

## [2.0.3] - 2026-08-14

### Fixed

- Fixed issue #160 by persisting umbrella parent/child identity across fresh sessions, centralizing bounded fail-safe relationship classification for every lifecycle consumer, requiring agreeing native and body evidence for legacy identity, using fully hydrated native sub-issues as sibling authority, and adding repository-bound approval-gated recovery with concurrency-safe body-write requirements.

## [2.0.2] - 2026-08-14

### Fixed

- Fixed issue #159 by accepting lifecycle-owned `verification-report.md` evidence in canonical umbrella trees, isolating targeted parent lookups from unrelated invalid candidates, and retaining valid audit findings alongside candidate-specific validation gaps without weakening strict tree identity or safety checks.

## [2.0.1] - 2026-08-13

### Fixed

- Fixed issue #157 by publishing sealed multi-PR umbrella specs through reviewed spec-only pull requests, requiring refreshed default-branch canonical evidence before child work, tolerating squash/rebase marker loss, and adding approval-gated recovery for unambiguous stranded specs without overwriting divergent default content.

## [2.0.0] - 2026-08-13

### Changed (BREAKING)

- **BREAKING CHANGE:** Removed `$nmg-sdlc:run-loop`, `$nmg-sdlc:end-loop`, and `$nmg-sdlc:init-config` together with the Node runner, runner configuration template, sentinel/state contract, automation eligibility behavior, and every active headless workflow branch. The supported lifecycle is now the explicit manual issue-to-review pipeline.

### Migration Notes

- Run `$nmg-sdlc:upgrade-project` in existing consumer projects to review and approve ownership-aware removal of `sdlc-config.json`, `.codex/unattended-mode`, `.codex/sdlc-state.json`, and exact managed ignore entries. Managed contribution-gate and issue-form assets remain supported through onboarding and upgrade. Existing GitHub labels and issue history are left unchanged.

## [1.73.1] - 2026-08-13

### Fixed

- Fixed issue #149 by classifying confirmed epic membership as non-blocking coordination in both bare `$nmg-sdlc:start-issue` discovery and deterministic runner preselection, while retaining genuine and unknown dependencies as named blockers and preserving downstream epic identity.

## [1.73.0] - 2026-08-13

### Removed

- Hard-removed the obsolete `$nmg-sdlc:commit-push` compatibility skill for issue #148, added release and active-install surface validation, and retained `$nmg-sdlc:open-pr` as the sole delivery workflow.

## [1.72.0] - 2026-08-12

### Added

- Added the read-only `$nmg-sdlc:status [--json]` manual-lifecycle diagnostic for issue #145, with conservative local/GitHub evidence inference, commit-proven verification freshness, and stable schema-versioned output; automated-runner integration is explicitly excluded ahead of milestone-2 runner removal.

## [1.71.0] - 2026-08-12

### Added

- Strengthened the managed contribution gate for issue #143 with version-2 issue/spec correlation, changed-path traceability, specific verification evidence, exact-template evaluator fixtures, and validated documentation-only and spike/ADR reduced-evidence paths.

## [1.70.1] - 2026-08-12

### Fixed

- Corrected standalone `nmg-sdlc` steering identity, removed inapplicable database and UI placeholders, aligned skill and reusable-agent contract guidance with live files, and added focused regression coverage for issue #142.

## [1.70.0] - 2026-05-14

### Added

- Added deterministic rubric evaluation for skill exercise fixtures: `scripts/skill-exercise-runner.mjs` now grades captured or fixture-backed `draft-issue` artifacts with pass/fail/skip results, includes malformed-artifact regression coverage, and the verification gates require the runner for changed skills with fixtures.

## [1.69.0] - 2026-04-30

### Added

- Added bounded relevant-spec discovery for issue #139: SDLC skills now treat project-root `specs/` as active-plus-neighboring context, scan compact metadata before loading full spec bodies, and onboarding/upgrade manage root `AGENTS.md` guidance for prompt-level spec requests.

## [1.68.0] - 2026-04-27

### Added

- Added a managed GitHub Issue Form for issue #135: the repository now includes `.github/ISSUE_TEMPLATE/nmg-sdlc-ready-issue.yml`, `$nmg-sdlc:init-config` installs it into consumer projects, `$nmg-sdlc:upgrade-project` reconciles missing or drifted forms, and the approved target path is explicitly overwritten while unrelated issue templates are preserved.

## [1.67.5] - 2026-04-27

### Fixed

- Ignored successful child `command_execution` output during `$nmg-sdlc:run-loop` failure matching, so historical GitHub, context-window, signal, and rate-limit text read from logs or memory no longer forces retries, waits, or hard stops while real failed command evidence still classifies correctly.

## [1.67.4] - 2026-04-27

### Fixed

- Hard-stopped continuous `$nmg-sdlc:run-loop` invocations after an issue-level escalation, preserving the failed issue branch for manual recovery and returning a non-zero status instead of selecting another automatable issue.

## [1.67.3] - 2026-04-27

### Fixed

- Prevented unattended `$nmg-sdlc:run-loop` `start-issue` child sessions from reaching `request_user_input` prompts when the runner has already selected an issue, and classified the current Codex exec prompt-tool error as a Step 2 failure.

## [1.67.2] - 2026-04-27

### Fixed

- Detect and repair stale versioned `pluginRoot` cache paths before the SDLC loop requires a temporary config, preserving valid custom roots and legacy `pluginsPath` compatibility.

## [1.67.1] - 2026-04-27

### Fixed

- Fixed `$nmg-sdlc:run-loop` GitHub access soft-failure detection so quoted historical `api.github.com` errors in successful child output no longer trigger retries, while real live GitHub CLI failures still classify correctly.

## [1.67.0] - 2026-04-27

### Added

- Added managed GitHub Actions contribution gates for issue #125: `init-config` installs the stack-agnostic PR gate, `upgrade-project` reconciles missing or outdated managed gates without overwriting project-authored workflows, and the contribution guide now gives contributors a concrete issue/spec/steering/verification readiness checklist.

## [1.66.0] - 2026-04-27

### Added

- Added automatic Codex prompt-mode config management before interactive nmg-sdlc gates: the plugin now ensures `default_mode_request_user_input`, `ask_user_questions`, and `suppress_unstable_features_warning` are enabled, then stops with close-and-reopen Codex instructions when it repairs the config.

## [1.65.1] - 2026-04-26

### Fixed

- Fixed `$nmg-sdlc:run-loop` child Codex sessions so runner-spawned steps use no-sandbox execution instead of `--full-auto`, and GitHub API connectivity failures are surfaced as GitHub-access soft failures before missing-branch retries consume the root cause.

## [1.65.0] - 2026-04-26

### Added

- Added shared contribution-guide generation for issue #109: onboarding now ensures a root `CONTRIBUTING.md` after steering exists, upgrade-project can create or update that managed non-destructive artifact, and existing READMEs receive an idempotent contribution-guide link when present.

## [1.64.1] - 2026-04-26

### Fixed

- Hardened `$nmg-sdlc:run-loop` and `sdlc-runner.mjs` against reviewed edge cases: inherited Codex sandbox markers, no automatable issue fallthrough, unrelated spec detection, destructive start-cycle cleanup, pending CI advancement, inverted `Blocks:` ordering, and unsupported `maxTurns` config drift.

## [1.64.0] - 2026-04-26

### Changed

- Folded commit, version bump, rebase, and push responsibilities into `$nmg-sdlc:open-pr`, and removed the separate commit-push step from the public runner workflow for issue #108.

## [1.63.0] - 2026-04-25

### Changed

- Removed legacy Design URL support from the live `$nmg-sdlc:draft-issue` and `$nmg-sdlc:onboard-project` workflows for issue #105.

## [1.62.0] - 2026-04-24

### Added

- Bundled `$nmg-sdlc:simplify` as a first-class cleanup skill for issue #106, and updated write-code, verify-code, and the unattended runner to invoke the bundled skill between implementation and verification.

## [1.61.0] - 2026-04-24

### Changed

- Updated manual input gates to use Plan Mode `request_user_input` prompts, finalize a single `<proposed_plan>`, and auto-execute after the plan is accepted while preserving `.codex/unattended-mode` bypass behavior.

## [1.60.2] - 2026-04-24

### Fixed

- Fixed the unattended SDLC runner's current Codex JSONL parsing and dry-run startup behavior, so `turn.failed` events are classified correctly and dry-runs no longer mutate runner artifact files.

## [1.60.1] - 2026-04-24

### Changed

- Added a shared Codex interactive-gate contract and wired every skill to it, so manual gates render numbered conversational prompts and wait for the user's next reply instead of assuming a legacy prompt widget exists.
- Updated active skill and README next-step examples to use Codex `$nmg-sdlc:<skill>` invocation syntax instead of legacy slash-command examples.

## [1.60.0] - 2026-04-24

### Changed

- Converted plugin documentation, skills, runner prompts, and specs to Codex-native packaging and runtime language. Legacy provider paths, tool names, unsupported `codex exec` flags, and old model-family names are now covered by a dedicated compatibility check.

## [1.59.1] - 2026-04-24

### Fixed

- **`/onboard-project` skill loading** — shortens the `SKILL.md` frontmatter description below Codex's 1024-character loader limit and adds a skill metadata audit guard so oversized descriptions fail before release.
- **Unattended SDLC runner cascade failure on diverged remote branches** (issue #102) — moves history reconciliation and push out of `/open-pr` into a new `/commit-push` skill, teaches the SDLC runner to distinguish `error_max_turns` from rate-limiting, threads structured bounce context between steps, and reconciles stale remote branches in `/start-issue` before re-picked cycles rebuild local.
  - New `skills/commit-push/` bundle (`SKILL.md`, `references/rebase-and-push.md`, `references/version-bump-delegation.md`) — owns stage + version-bump + commit + fetch + rebase + push. Under unattended mode plus a completed rebase plus a safe `--force-with-lease=HEAD:$EXPECTED_SHA` check, pushes without prompting.
  - `scripts/sdlc-runner.mjs` `matchErrorPattern` now parses `{"subtype":"error_max_turns"}` from stream-json **before** the rate-limit regex runs; `handleFailure` takes a `max_turns` branch that logs `"Turn budget exhausted..."` (never `"Rate limited"`) and falls through to the bounce path without a 60s sleep.
  - `scripts/sdlc-runner.mjs` adds module-level `bounceContext` state plus `setBounceContext` / `clearBounceContext` helpers; `buildCodexArgs` prepends a `## Bounce context` block with `from` / `reason` / `failedCheck` / `remoteCommitsSuperseded` hints to the receiving step's prompt, so the bounced-to subagent doesn't re-investigate divergence from scratch.
  - `/open-pr` Steps 2 and 3 removed; Step 5 replaced with an ancestry check that exits non-zero on divergence with `DIVERGED: re-run commit-push to reconcile before creating PR` (consumed by the runner to bounce to `/commit-push`). `skills/open-pr/references/pr-body.md` Section 0 (pre-push race detection) and Section 1 (push rules) removed. `skills/open-pr/references/preflight.md` adds a Step 1c ancestry gate that mirrors the same sentinel.
  - `/start-issue` adds Step 3.5 and `references/stale-remote-branch.md` — probes `git ls-remote` for an existing remote branch, tests `git merge-base --is-ancestor <remote-tip> origin/main`, and deletes stale tips via `git push origin --delete` (auto under unattended mode, interactive confirm otherwise) before `gh issue develop --checkout` runs.
  - `scripts/sdlc-config.example.json` wires the `commitPush` step to `skill: "commit-push"` with `maxTurns: 20, timeoutMin: 8` (up from 15 / 5 to absorb the moved version-bump and rebase responsibilities). `createPR` stays at `maxTurns: 45` pending FR6 empirical re-evaluation across three green-path cycles.
  - Regression tests in `scripts/__tests__/sdlc-runner.test.mjs` cover the `error_max_turns` → `max_turns` action, the no-sleep `handleFailure` branch, and the `bounceContext` injection / clear / override paths.

## [1.59.0] - 2026-04-23

### Added

- **First-class spike handling across the SDLC pipeline** (issue #99) — new `Spike` option in `/draft-issue` (auto-applies `spike` label and seeds a Research Questions / Candidate Set / Time-box / Expected Output Shape / Honest-Gap Protocol template); `/write-spec` detects the `spike` label, runs Phase 0 research via the new `agents/spike-researcher.md` subagent, commits a gap-analysis ADR to `docs/decisions/`, then presents a three-option HRG (single-PR, umbrella+children, re-scope+redraft) before exiting (Phases 1–3 are skipped entirely); `/write-spec` Phase 1 interview gains a "Defer to spike" option that graduates unanswered questions into their own spike issue. New references: `skills/write-spec/references/spike-variant.md`, `skills/write-spec/references/umbrella-mode.md`, `skills/draft-issue/references/spike-template.md`, `skills/run-retro/references/adr-aging.md`.
- **Spike-skip in `/open-pr`** (issue #99) — `steering/tech.md` gains a `spike → skip` row in the Version Bump Classification table; `skills/open-pr/references/version-bump.md` treats the `skip` verdict as a special value that bypasses Steps 2 and 3 entirely, producing a PR with no `VERSION`, `CHANGELOG.md`, or `plugin.json` change.
- **Spike aborts in `/write-code` and `/verify-code`** (issue #99) — both skills detect the `spike` label in Step 1.5 and exit with `"Spikes don't produce code — run /open-pr to merge the research spec"`.
- **ADR aging surfaced in `/run-retro`** (issue #99) — the retrospective scans `docs/decisions/` and flags any ADR older than 6 months as a re-spike candidate, including the original decision summary, commit date, and re-evaluation rationale.
- **`docs/decisions/` directory convention** (issue #99) — listed in `README.md` and `AGENTS.md` as the ADR home (created on first spike).

## [1.58.0] - 2026-04-23

### Changed

- **`/onboard-project` now seeds only the `v1` milestone** (issue #98) — supersedes the prior `v1 (MVP)` + `v2` seeding contract from #124. The v2 milestone is never created, and the starter-issue candidate schema drops the `milestone` field (all candidates land in `v1`). A dual-name idempotency probe detects legacy `v1 (MVP)` milestones from pre-#98 runs and reuses them with a Step 5 summary note rather than creating a duplicate.
- **Brownfield mode always backfills from the current source tree** (issue #98) — `current_source_tree` is computed once from `git ls-files` (filtered by the scaffold allowlist) and attached to every reconciled spec's evidence set, so `design.md`'s Evidence Sources table always has a `current source tree` row. When zero closed issues exist, routing is deterministic: no `interactive prompt` offer to treat as greenfield — the skill backfills specs from the source tree directly.

### Added

- **`/onboard-project` initializes `VERSION` and the detected stack-native manifest** (issue #98) — new Step 2G.3a (greenfield, after steering bootstrap, before milestone seeding) writes `VERSION` at `0.1.0` and sets the matching manifest's version field to `0.1.0` via a targeted line `Edit` (stack detection order: `package.json`, `pyproject.toml`, `Cargo.toml`, `go.mod`, `mix.exs`, `*.gemspec`, `build.gradle`, `pom.xml`). New Step 2B.0a (brownfield, top of preflight) mirrors an existing manifest version into `VERSION` byte-for-byte when present, else seeds `0.1.0`; it never synthesizes a manifest where none exists. Both steps are idempotent — existing `VERSION` and existing manifest version fields are preserved in every mode. Step 5 summary gains a Versioning block reporting VERSION and manifest outcomes.

## [1.56.2] - 2026-04-23

### Fixed

- /open-pr now aborts with a diagnostic when the working tree is dirty or the branch contains no implementation commits (#95).

## [1.56.1] - 2026-04-23

### Fixed

- **`/write-spec` now interviews users before drafting** (issue #94) — adds a pre-draft gap-detection step that fires `interactive prompt` for each open question or underspecified AC detected in the issue body; adapts probes to issue type (feature vs. bug); skips automatically for well-specified issues; bypasses in unattended mode.

## [1.56.0] - 2026-04-23

### Added

- **Deliver `/address-pr-comments` feature content** (issue #86) — the 1.55.0 release contained only the version-bump commit; this release ships the full 22-file payload: `skills/address-pr-comments/SKILL.md` + 5 per-skill references, complete spec set, cross-skill pipeline-diagram updates in all 10 sibling `SKILL.md` files and `README.md`, `steering/tech.md` Automated Review config, and the `[Unreleased]` CHANGELOG entry.

## [1.55.0] - 2026-04-22

### Added

- **Add `/address-pr-comments` skill to close the PR review loop** (issue #86) — new stack-agnostic skill that reads unresolved automated-reviewer threads on an open PR via the GitHub GraphQL API, classifies each as `clear-fix` / `ambiguous` / `disagreement`, invokes `/write-code` + `/verify-code` for clear-fix threads, verifies postconditions before replying and resolving, and loops until the PR is review-clean or a configurable round cap is reached. Automated-reviewer identity is configured in `steering/tech.md` → Automated Review. Slots into the SDLC pipeline immediately after `/open-pr`.

## [1.54.2] - 2026-04-21

### Fixed

- **Drop unsupported `parent` field from `gh issue view` JSON query** (issue #91) — removes `parent` from the `--json` field list in `selectNextIssueFromMilestone` so `gh issue view` succeeds on `gh` 2.86.0 and other releases that do not expose the field. The existing `if (d.parent && typeof d.parent.number === 'number' …)` guard already handles the absent value, so no guard logic changes are needed.

## [1.54.1] - 2026-04-21

### Fixed

- **sdlc-runner skill path resolution broken under CC plugin cache layout** (issue #88) — adds `pluginRoot` config field so the runner resolves skill paths as `{pluginRoot}/skills/{name}/SKILL.md` when the plugin is installed via the Codex plugin cache (where `skills/` is at the plugin root, not nested under `plugins/nmg-sdlc/`). Preserves backward-compatible `pluginsPath` fallback for monorepo installs. Improves `readSkill()` error message to include the configured field name, its value, and the full attempted path. Updates config validation to accept `pluginRoot` alone as a valid configuration, and adds regression test coverage for AC1–AC5 in a new `describe('skill path resolution (#88)')` block.

## [1.54.0] - 2026-04-20

### Added

- **Refactor remaining 5 skills + structure.md for progressive disclosure** (issue #84, closes epic #77) — extracts variant and rarely-fired content from `start-issue`, `verify-code`, `run-retro`, `open-pr`, and `write-code` into per-skill `references/` directories; adds shared-reference pointers using the AC7 grammar (`` Read `references/{name}.md` when {trigger}. ``); migrates `verify-code`'s legacy `[text](path)` pointers to the same grammar. Every SKILL.md frontmatter stays byte-identical. `steering/structure.md` now documents the `references/` layer (plugin-shared + per-skill) across the layout tree, layer-architecture diagram, responsibilities table, naming conventions, and file-templates section.

  | Skill | Before | After | Target |
  |-------|--------|-------|--------|
  | `start-issue`  | 406 | 207 | ≤ 220 |
  | `verify-code`  | 437 | 190 | ≤ 220 |
  | `run-retro`    | 307 | 171 | ≤ 180 |
  | `open-pr`      | 357 | 100 | ≤ 180 |
  | `write-code`   | 278 | 105 | ≤ 180 |

## [1.53.3] - 2026-04-19

### Added

- **Bulk refactor write-spec, onboard-project, upgrade-project to line targets** (issue #83) — reduces write-spec (516→≤250), onboard-project (473→≤280), and upgrade-project (572→≤250) by extracting variant-specific blocks into `references/` directories loaded on demand; regenerates `scripts/skill-inventory.baseline.json`. (partial delivery — see epic #77)

## [1.53.2] - 2026-04-19

### Added

- **Refactor draft-issue/SKILL.md to ≤ 300 lines via progressive disclosure** (issue #146) — reduces `draft-issue/SKILL.md` from 1087 lines to 109 lines by extracting 5 reference files (`bug-template.md`, `design-url.md`, `feature-template.md`, `interview-depth.md`, `multi-issue.md`) loaded on demand; adds exercise fixture at `scripts/__fixtures__/skill-exercise/draft-issue/` with rubric; regenerates `scripts/skill-inventory.baseline.json`. (partial delivery — see epic #138)

## [1.53.1] - 2026-04-19

### Added

- **Progressive disclosure infrastructure: shared references, audit script, Codex review** (issue #145) — creates `plugins/nmg-sdlc/references/` with 6 shared reference files (`legacy-layout-gate.md`, `unattended-mode.md`, `feature-naming.md`, `versioning.md`, `steering-schema.md`, `spec-frontmatter.md`) consolidating cross-skill duplicate content; adds `scripts/skill-inventory-audit.mjs` with `--check` mode, canary fixtures, and a committed baseline `scripts/skill-inventory.baseline.json` so content-inventory drift is detectable on every PR touching a SKILL.md; adds `.github/workflows/skill-inventory-audit.yml` as a required status check and `.github/workflows/codex-review.yml` firing `openai/codex-action@v1` on PR open/sync and `@codex` comments. No SKILL.md files were modified — this is purely additive infrastructure. (partial delivery — see epic #138)

## [1.53.0] - 2026-04-19

### Added

- **First-class epic support and multi-PR delivery flow** (issue #149) — `/draft-issue` gains an "Epic" classification (auto-detected from multi-phase signals or `distinctComponents ≥ 4`) with an Epic issue body template (Goal, Delivery Phases table, delegated Success Criteria, Child Issues checklist); unattended mode requires an explicit `Type: epic` declaration to avoid misclassification. `/write-spec` gains a seal-spec flow triggered when `design.md` contains a `## Multi-PR Rollout` section or a multi-PR FR, committing all spec files with `docs: seal umbrella spec for #N`, pushing without a version bump, and offering child-issue creation; re-running on an already-sealed spec is a no-op. `/write-spec` child spec discovery now resolves parent specs via `Depends on:` / `Blocks:` body lines and the GitHub sub-issue parent field before falling back to keyword search, failing loudly if a candidate parent's spec is not yet committed. `/open-pr` checks sibling issue states when the current issue is a child of an epic: if all siblings are closed a minor bump is applied; if any sibling is still open a patch bump is applied with a `(partial delivery — see epic #N)` CHANGELOG note. `sdlc-runner.mjs` builds a topological dependency queue from child-issue body cross-refs and native GitHub sub-issue links, blocking on unmerged parents and logging blocked issues. All four AC7 edge cases (epic closed before all children merged, out-of-order child PR merge, missing parent spec, concurrent version-bump conflict) surface specific actionable error messages.

## [1.52.0] - 2026-04-19

### Added

- **Route skill creation and update tasks through `/skill-creator`** (issue #141) — `plugins/nmg-sdlc/skills/write-code/SKILL.md` gains a Step 5a "Route Skill Tasks Through /skill-creator" with a SKILL-TASK DETECTOR (path/description/issue signals) and a skill-creator probe-and-skip contract modelled after the existing `simplify` probe. `plugins/nmg-sdlc/agents/spec-implementer.md` gains the same detector and probe so the agent path honours the invariant when `/write-code` delegates via the Task tool. `plugins/nmg-sdlc/skills/verify-code/SKILL.md` Step 6a now classifies each finding and routes `SKILL.md` fixes through `/skill-creator` when available, with a new `Routing` column in the Fixes Applied table (and matching update to `plugins/nmg-sdlc/skills/verify-code/checklists/report-template.md`) recording `skill-creator` vs. `direct` for every fix. **Graceful degradation:** when `/skill-creator` is not installed, every call site logs `skill-creator not available — implementing skill directly` verbatim and falls back to direct `Write`/`Edit` authoring — no pipeline that previously worked is broken by this change. Probe result is cached per run, so the warning is emitted at most once regardless of how many skill tasks/findings are processed. Detection is deliberately conservative (any of three signals triggers routing) per the `steering/tech.md` invariant that skill authoring must be driven through `/skill-creator`.

## [1.51.0] - 2026-04-19

### Added

- **New `/simplify` step inserted between `/write-code` and `/verify-code` across every layer of the SDLC pipeline** (issue #140) — `plugins/nmg-sdlc/skills/write-code/SKILL.md` gains a Step 5b "Simplify Pass" invoked before the completion signal; `plugins/nmg-sdlc/skills/verify-code/SKILL.md` gains a Step 6a-bis "Simplify After Fix" that re-runs simplify between fix application and test re-execution; `scripts/sdlc-runner.mjs` adds a `'simplify'` entry to `STEP_KEYS` at index 4 (renumbering downstream verify=6, commitPush=7, createPR=8, monitorCI=9, merge=10) with a probe-and-skip prompt that checks for the `simplify` marketplace skill via `Glob` over `~/.codex/skills/simplify/SKILL.md` and `~/.codex/plugins/**/skills/simplify/SKILL.md` (and the available-skills system reminder). `scripts/sdlc-config.example.json` gains a matching `simplify` step config. All pipeline skill `## Integration with SDLC Workflow` diagrams and the `README.md` pipeline diagram now show `/write-code → /simplify → /verify-code`. **Graceful degradation:** when the `simplify` skill is not installed, every call site logs `simplify skill not available — skipping simplification pass` verbatim and proceeds without failure — no pipeline that previously worked is broken by this change. **Resume-from-state compatibility:** pre-existing `.codex/sdlc-state.json` files written by older runner versions that encode `lastCompletedStep` by old index should ideally complete their current cycle before upgrading; the renumbering is otherwise handled symbolically via `STEP_NUMBER.<key>` references inserted throughout `validatePreconditions`, the artifact-detection hydration logic, and the post-step special-handler blocks so downstream changes pick up the new indices automatically.

## [1.50.0] - 2026-04-19

### Changed

- **`/open-pr` no longer auto-promotes to a major bump when an issue is the last one open in its milestone** (issue #139) — Step 2.4 (the `gh api .../milestones --jq '.open_issues'` query plus major-override) has been deleted from `plugins/nmg-sdlc/skills/open-pr/SKILL.md`. Bump type is now determined **solely** by the label-based classification matrix in `steering/tech.md` (`bug` → patch, `enhancement` → minor, unlabeled → minor). Developers who want a major bump must opt in explicitly — see the new `--major` flag below.
- **`steering/tech.md` and `plugins/nmg-sdlc/skills/onboard-project/templates/tech.md` rewrite the Version Bump Classification guidance** (issue #139) — the `**Milestone completion override**` paragraph is replaced with two new paragraphs: (1) `**Major bumps are manual-only.**` stating that labels, milestones, and breaking changes never trigger a major bump and that `--major` escalates in unattended mode; (2) `**Breaking changes use minor bumps.**` documenting the `**BREAKING CHANGE:**` bullet-prefix convention and the recommended `### Migration Notes` sub-section, with an inline markdown example. Motivation: the old steering text bundled a "milestone-completion → major" override next to breaking-change discussion, which primed LLMs running `/open-pr` to infer "breaking = major" even after the skill-side override was removed. New projects onboarded via `/onboard-project` inherit the corrected policy from the template.

### Added

- **`/open-pr --major` opt-in flag for intentional major bumps** (issue #139) — `usage hint` is now `[#issue-number] [--major]`. A new Step 0 parses the invocation arguments and sets a `major_requested` flag when `--major` is present. In interactive mode, the Step 2 `interactive prompt` bump menu pre-selects Major as the recommended option while still offering Patch / Minor / Major alternatives (the developer confirms). When `.codex/unattended-mode` exists AND `--major` is supplied, Step 0 halts and prints exactly `ESCALATION: --major flag requires human confirmation — unattended mode cannot apply a major version bump`, writing nothing (`VERSION`, `CHANGELOG.md`, stack-specific files are untouched) and creating no PR — major-version bumps remain a deliberate human decision that a headless runner cannot make on a developer's behalf.

### Fixed

- **Deterministic version bump now updates stack-specific JSON files** (`scripts/sdlc-runner.mjs`) — three bugs prevented `plugins/nmg-sdlc/.codex-plugin/plugin.json` and `.codex-plugin/marketplace.json` from being bumped alongside `VERSION` (surfaced when the 8.1.1 bump commit touched only `VERSION` + `CHANGELOG.md`, leaving the three version fields desynchronized until the next LLM-driven `/open-pr` bump corrected them). Fixes: (1) the `## Versioning` section regex now stops at `\n### ` so the `### Version Bump Classification` subsection's `Label | Bump Type` table is no longer parsed as versioned-file rows (eliminating the spurious `Label` / `bug` / `enhancement` warnings); (2) table cells now have surrounding backticks stripped so `` `plugins/nmg-sdlc/.codex-plugin/plugin.json` `` resolves to the real path instead of tripping `fs.existsSync` → "versioned file not found"; (3) the JSON dot-path navigator now supports array-index segments like `plugins[0].version` (required by `.codex-plugin/marketplace.json`).

## [1.49.1] - 2026-04-18

### Fixed

- **SDLC runner no longer false-positives on "permission denied" substring** (issue #133) — removed the duplicate `/permission denied/i` regex from `IMMEDIATE_ESCALATION_PATTERNS` in `scripts/sdlc-runner.mjs`. The structured `permission_denials` array from the stream-json `result` event (inspected by `detectSoftFailure` with `BENIGN_DENIED_TOOLS` and ephemeral-tmpdir filtering) is now the single authoritative signal for permission-denial escalation. Motivated by agentchrome issue #181, where the literal phrase appeared in a tool-result payload with `permission_denials: []` and hard-escalated a successful verify step into a bounce-loop exit. Regression tests added in `scripts/__tests__/sdlc-runner.test.mjs` pin both directions (phrase ignored; real non-benign denial still escalates via soft-failure).

## [1.49.0] - 2026-04-18

### Added

- **`/open-pr` interactive CI monitor + auto-merge** (issue #128) — after PR creation in interactive mode, the skill now offers an opt-in Step 7 that mirrors the unattended runner's semantics: `interactive prompt` prompts the user with "Yes, monitor CI and auto-merge" / "No, I'll handle it". On opt-in, the skill polls `gh pr checks <num> --json name,state,link` every 30 seconds (`sleep 30` via `Bash(sleep:*)`) up to 30 minutes / 60 polls, matching `scripts/sdlc-runner.mjs` line 937. Pre-merge `gh pr view --json mergeable,mergeStateStatus` check guards against non-`CLEAN` states. On all-success + `CLEAN`: captures branch name via `git rev-parse --abbrev-ref HEAD`, then runs `gh pr merge <num> --squash --delete-branch`, `git checkout main`, and `git branch -D <branch>`, printing `Merged and cleaned up — you are back on main.`. Terminal failures (`FAILURE`, `CANCELLED`, `TIMED_OUT`), non-`CLEAN` mergeability, and polling timeout print each failing check's name + details URL and exit without merging or deleting the branch. `No CI configured — skipping auto-merge.` is printed when `gh pr checks` returns an empty JSON array (graceful-skip per retrospective learning on absent integrations). Opt-out reuses the existing "Next step: Wait for CI to pass…" guidance unchanged. When `.codex/unattended-mode` exists, Step 7 is actively suppressed — the skill MUST NOT prompt, poll, or merge — preserving runner ownership of CI monitoring and merging.

## [1.48.0] - 2026-04-18

### Changed

- **SDLC runner + skill defaults re-tuned for the current Codex lineup** (issue #130) — `scripts/sdlc-config.example.json` now pins an explicit `model` / `maxTurns` / `timeoutMin` (and `effort` for non-GPT-5.4 Mini steps) on every step, with GPT-5.5 hard-capped to `writeSpecs`, `implement`, and `verify`. Mechanical steps (`startCycle`, `commitPush`, `merge`) drop to GPT-5.4 Mini; `startIssue` / `createPR` / `monitorCI` run on GPT-5.4 at tier-appropriate effort. The runner's `VALID_EFFORTS` gains `xhigh`; `max` is explicitly rejected with a policy message; `effort` on a GPT-5.4 Mini step (step-level or inherited from global) is rejected at config load. The fallback for both `resolveStepConfig()` and module-level `MODEL`/`EFFORT` flips from `gpt-5.5` / `undefined` to `gpt-5.4` / `medium` so configs that omit fields produce a cost-aware baseline. All SDLC pipeline skills (`draft-issue`, `start-issue`, `write-spec`, `write-code`, `verify-code`, `open-pr`, `run-retro`, `init-config`, `run-loop`, `upgrade-project`) use matching runner model and effort settings, honored under interactive invocation. Run `/upgrade-project` to review the diff against existing configs. See README → *Model & Effort Configuration* for the precedence chain and the full defaults table.

- **Blanket `maxTurns` floor bump** (issue #130 addendum, motivated by incident #181) — per-step turn budgets raised to conservative floors: `startCycle` 5→10, `startIssue` 15→25, `writeSpecs` 40→60, `implement` 100→150, `verify` 60→100, `commitPush` 10→15, `createPR` 30→45, `monitorCI` 40→60, `merge` 5→10. Incident #181 surfaced that `verify` exhausted 60 turns at 819s (well inside its 20-min timeout) — turns, not wall-clock, was the binding constraint. `timeoutMin` values are unchanged this round; future telemetry may warrant time-axis adjustments.

## [1.47.0] - 2026-04-18

### Changed

- **`/start-issue` dependency-aware selection** (issue #127) — added Step 1a "Dependency Resolution" between issue fetch and selection presentation. Issues with any open declared dependency (via GitHub native sub-issue/tracked-by links or `Depends on: #X` / `Blocks: #Y` body cross-refs) are filtered out; the remainder is topologically sorted using Kahn's algorithm with issue-number ascending tie-breaking. Cycles are handled gracefully (warning + tail placement, no abort). The filter and sort apply in both interactive and unattended mode; unattended auto-select now picks the first unblocked `automatable` issue in topological order. A `Filtered N blocked issues from selection.` session note is emitted before every selection (including when N=0). Fallback chain: GraphQL batch failure → body-only fetch; body failure → skip resolution entirely.

## [1.46.0] - 2026-04-18

### Added

- **`/draft-issue` multi-issue pipeline** (issue #125) — the skill can now detect multi-part asks in the initial prompt and loop through its existing Steps 2–9 per planned issue. New Step 1b runs a heuristic over the description (conjunction markers, bullet/numbered lists, distinct component mentions) and proposes a split with per-ask summaries and a `high`/`medium`/`low` confidence indicator, or exits with a `"single-issue detected"` trail note. A split-confirm menu (`[1] Approve`, `[2] Adjust (merge/re-divide)`, `[3] Collapse`) lets the user recover from false-positive splits. New Step 1d infers a dependency DAG from explicit cues, shared-component precursor language, and AC/FR scope overlap, then presents a graph-confirm menu (`[1] Approve`, `[2] Adjust edges`, `[3] Flatten`). Drafting only begins after both gates are confirmed. Each iteration retains an independent `DraftState` (classification, milestone, investigation, interview, review loop); only `session.productContext`, `session.designContext`, and `session.dag` cross iteration boundaries. A new Step 7 review-gate option `[Abandon]` (visible only mid-batch) lets the user stop cleanly; already-created issues are preserved with no rollback.

- **`/draft-issue` autolinking** (issue #125) — after the per-issue loop, Step 10 probes `gh issue edit --help` once per batch for `--add-sub-issue` support and wires each parent/child edge in the confirmed DAG via `gh issue edit <child> --add-sub-issue <parent>`. Body cross-refs (`Depends on: #X, #Y` / `Blocks: #Z`) are written **unconditionally** via a body rewrite — independent of the probe result — so dependency information is readable even when the `gh` flag is unavailable or per-edge sub-issue calls fail. Placeholders for uncreated issues (partial-batch abandonment) are replaced with `"(planned but not created)"`. A Step 11 batch summary reports `"Created N of M planned issues"` with URLs, autolinking counts, and any degradation notes.

- **`/draft-issue` design archive URL ingestion** (issue #125) — the skill accepts an optional design archive URL (auto-detected in the argument or elicited once in Step 1). Step 1a reuses the `/onboard-project` §2G.1 fetch/decode helper (HTTPS-validated, 15s timeout, `node:zlib.gunzipSync`-based gzip decode, README parse) and caches the parsed content as `session.designContext`. The design context is shared read-only across every per-issue Step 4 investigation, Step 5 interview, and Step 6 synthesis in the batch — letting the skill reference design components as pre-known context rather than re-eliciting them, and citing the design URL in Background / Current State sections when applicable. Fetch/decode failures (HTTP error, timeout, non-gzip payload, missing README) are logged as visible session notes and recorded in the Step 11 summary; the session continues without design context rather than aborting.

### Changed

- `/draft-issue` argument hint updated to `"[brief description of the need] [optional design archive URL]"`.

## [1.45.0] - 2026-04-18

### Added

- **`/onboard-project` greenfield enhancement** (issue #124) — Step 2G now runs a seven-sub-step orchestration: optional design archive URL ingestion (HTTPS-validated, gzip-decoded via `node:zlib.gunzipSync`), multi-round intent + tech-selection interview (vision, personas, success criteria, language, framework, test tooling, deployment target), absorbed steering bootstrap/enhancement, idempotent `v1 (MVP)` and `v2` GitHub milestone seeding via `gh api`, 3–7 starter-issue candidate generation, dependency DAG inference with cycle detection and a confirmation gate, and a starter-issue seeding loop that delegates to `/draft-issue` once per candidate with autolinking via the Issue #125 primitive (`gh issue edit --add-sub-issue` plus `Depends on:`/`Blocks:` body lines). Re-running on a project that already has steering enters **Greenfield-Enhancement mode**: steering files are edited in place rather than overwritten, milestones/issues already seeded (detected via `seeded-by-onboard` label) are skipped, and existing dependency links are preserved. New tools added to `workflow instructions`: `Codex web browsing`, `Bash(node:*)`. New argument: `--design-url <url>`. Step 5 summary extended to include design fetch result, interview defaults with their source, milestone outcomes, the full DAG, and per-issue seed results. All failure modes (design fetch, milestone create, DAG cycle, per-issue seed) degrade gracefully — recorded as gaps without aborting the run.

### Removed

- **Standalone `/setup-steering` skill** (issue #124) — absorbed into `/onboard-project`'s Step 2G.3. The `plugins/nmg-sdlc/skills/setup-steering/` directory has been removed; templates relocated to `plugins/nmg-sdlc/skills/onboard-project/templates/`. All references in `/upgrade-project` and `/write-spec` rewritten to point at `/onboard-project`. This maintains the "one skill = one SDLC step" invariant — `/onboard-project` is now the sole entry point for project initialization (greenfield, greenfield-enhancement, brownfield, or already-initialized).

## [1.44.0] - 2026-04-18

### Added

- **`/end-loop`** — New skill to cleanly disable unattended mode (issue #122). Explicit counterpart to `/run-loop`: sends SIGTERM to the runner PID recorded in `.codex/sdlc-state.json` (if the process is live), then removes both `.codex/unattended-mode` and `.codex/sdlc-state.json`. Idempotent — re-invocation on an already-disabled project reports "already disabled" and exits 0. Handles edge cases robustly: missing `.codex/` directory, malformed state JSON (treated as opaque and still deleted), dead runner PIDs (signalling skipped silently), and SIGTERM failures (surfaced with the PID and OS reason, deletion continues). Permission-denied on a required deletion exits non-zero with a specific-file error. Validates `runnerPid` as a positive integer before passing to `process.kill` to prevent signalling arbitrary processes or process groups.

## [1.43.0] - 2026-04-18

### Added

- **`/onboard-project`** — New skill for greenfield bootstrap and brownfield spec reconciliation (issue #115). Detects whether a project is greenfield (no code, no specs), brownfield (existing code and closed issues but no specs), or already-initialized, then routes work: delegates to `/setup-steering` for steering docs, optionally to `/init-config` for runner config, and to `/upgrade-project` for already-initialized projects. For brownfield, synthesizes one `specs/{feature,bug}-{slug}/` directory per closed issue — or per consolidated group — using `/write-spec`'s templates read at runtime, with evidence gathered in order from issue body, merged PR body, PR diff, commit messages, and the current implementation. Degrades gracefully when a closed issue has no merged PR (emits spec with `## Known Gaps` section). Honors `.codex/unattended-mode` by auto-accepting consolidation groups and defaults, and logs every auto-decision in the final summary. Supports `--dry-run` to preview without writing files. Post-reconciliation verification confirms each produced spec directory has all four artifact files and flags any referenced source files that no longer exist in the working tree. Pipeline position: runs once per project lifetime, before `/draft-issue`. Plugin version bumped **major** (6.1.0 → 7.0.0) — issue #115 was the last open issue in milestone v5, triggering the milestone-completion major-bump override from `tech.md`.

## [1.42.0] - 2026-04-18

### Changed (BREAKING)

- **Relocated canonical SDLC artifacts out of `.codex/`** (issue #121) — current Codex releases protect the project-level `.codex/` directory from Edit/Write even under `--dangerously-skip-permissions`, which silently broke every SDLC skill that authored files under `.codex/steering/` or `.codex/specs/`. Canonical locations moved to `steering/` and `specs/` at the project root. Runtime artifacts (`.codex/unattended-mode`, `.codex/sdlc-state.json`) remain unchanged — they are read/written by the SDLC runner directly and are not affected by the tool-layer protection.

  **Migration:** Existing projects must run `/upgrade-project` once to `git mv` the legacy directories into place, rewrite intra-file cross-references, and rename `.codex/migration-exclusions.json` → `.codex/upgrade-exclusions.json`. Every pipeline skill (`/start-issue`, `/write-spec`, `/write-code`, `/verify-code`, `/open-pr`, `/run-retro`, `/draft-issue`, `/setup-steering`) hard-gates on the legacy layout and refuses to proceed until the upgrade runs.

- **Renamed `/migrate-project` → `/upgrade-project`** (issue #121) — the old name described a narrow "migrate artifacts" action; the skill's actual job is to bring a project forward to match the current plugin contract. The renamed skill now also handles the new legacy-layout relocation (see above). A deprecation stub remains at `/migrate-project` that points to `/upgrade-project` and exits; it will be removed in the next minor release.

- **Renamed `.codex/migration-exclusions.json` → `.codex/upgrade-exclusions.json`** (issue #121) — naming consistency with the renamed skill. `/upgrade-project` auto-migrates the existing file on first run via `git mv`, preserving declined-section data. The schema is unchanged.

## [1.41.0] - 2026-04-18

### Changed (BREAKING)

- **`/draft-issue` no longer honors `.codex/unattended-mode`** (issue #116) — issue drafting is intrinsically a human-judgment activity and shipping an unattended path was a miscalibration. The top-level "Unattended Mode" section and every per-step `> Unattended-mode: ...` blockquote have been removed from the skill; the skill no longer reads or acts on the flag file. A single sign-post sentence replaces the section so users scrolling for the old behavior are explicitly redirected. The SDLC runner's `STEP_KEYS` array already excluded `draftIssue` and now carries an in-file comment and a regression test to prevent re-introduction. The plugin version is bumped **major** (5.2.0 → 6.0.0) because this changes observable behavior for any user who previously relied on `.codex/unattended-mode` in `/draft-issue`.

  **Migration:** If your workflow created issues via `/draft-issue` under `.codex/unattended-mode`, switch to invoking `/draft-issue` interactively. Downstream skills (`/write-spec`, `/write-code`, `/verify-code`, `/open-pr`) continue to honor `.codex/unattended-mode` unchanged.

### Added

- **`/draft-issue` readability treatment** (issue #116) — brought the skill to parity with `/write-spec` on review-gate UX. Step 7 now renders a structured inline summary of the drafted issue (Title, User Story one-liner, numbered ACs with one-line G/W/T, FRs with MoSCoW priorities, Out of Scope, Labels) followed by an `interactive prompt` menu with two options: `[1] Approve — create the issue` / `[2] Revise — I'll describe what to change`. Revise iterations replace the draft wholesale and loop until approval. A Workflow Overview ASCII diagram opens the skill, every workflow step is restructured with explicit `#### Input` / `#### Process` / `#### Output` subsections (plus `#### Human Review Gate` on Steps 5c and 7), and a feature-vs-bug template comparison table appears near Step 6.

- **`/draft-issue` deeper interview** (issue #116) — the interview now probes non-functional requirements, edge cases, and related-feature consistency for Features, and adds an edge-case / regression-risk round to the Bug path. A new **Step 5c: Playback and Confirm** forces the skill to play back its understanding of persona / outcome / AC outline / scope before drafting; the skill does not synthesize the issue body until the user confirms. Playback length is depth-proportional (one-line for core, full structured block for extended). Step 5 selects interview depth (core vs extended) from Step 4 signals (`filesFound`, `componentsInvolved`, `descriptionVagueness`) and logs the decision to the user; borderline signals bias toward the extended interview. The user can override the heuristic's pick via `interactive prompt` immediately after the log, with the override recorded as a one-line session note for future threshold tuning. Every final round ends with a free-text `"Anything I missed?"` probe before Step 5c. Step 5b's automatable-label question now includes a 1–2 line prefix explaining that the label controls downstream skills (not `/draft-issue` itself).

- **`/draft-issue` Step 7 soft guard** (issue #116) — on the 4th consecutive `[2] Revise` selection, the menu expands to three options: `[1] Keep revising`, `[2] Reset and re-interview` (returns to Step 5 with classification and milestone preserved), `[3] Accept as-is` (proceeds to issue creation). The skill does not auto-terminate the loop; the user remains in control.

## [1.40.0] - 2026-04-17

### Changed

- **Renamed `.codex/auto-mode` to `.codex/unattended-mode` plugin-wide** (issue #118) — Codex v2.1.83 introduced a native "Auto Mode" permission feature that injects an "Auto mode is active" system-reminder into the model context, creating a lexical overlap with the plugin's own headless-execution flag. Renaming the plugin's flag to `.codex/unattended-mode` (a well-established sysadmin term for non-interactive execution) eliminates the overlap and makes the two conditions independently addressable. No behavior change — the flag continues to signal headless operation to all SDLC skills; only the path string changes.

  **Migration:** If you previously created `.codex/auto-mode` manually to enable headless mode, rename or recreate it as `.codex/unattended-mode`. Users who run the pipeline only via `/run-loop` or `sdlc-runner.mjs` do not need to take action — the runner creates and removes the flag automatically.

## [1.39.0] - 2026-04-16

### Changed

- Rewrote ~40 historical specs in `.codex/specs/` to remove stale references to OpenClaw integration (removed in v4.1.0) and Discord posting, replace `openclaw/scripts/` paths with `scripts/`, drop references to the renamed/removed `generating-openclaw-config` and `installing-openclaw-skill` skills, resolve dangling `feature-openclaw-runner-operations` cross-references, and align automatic-major-bump descriptions with the v4.3.0 manual-only behavior
- Removed the legacy `postDiscord()` pass-through from `scripts/sdlc-runner.mjs`; status notifications now go directly through `log()` as `[STATUS]` lines (behavior unchanged)

## [1.38.0] - 2026-04-16

### Changed (BREAKING)

- **All 11 gerund-form skills renamed to imperative verb-object form** — the new names are shorter, more ergonomic at the command line, and better match how users describe their intent. Existing slash-command muscle memory and any automation that invokes these skills by name must be updated:

  | Old | New |
  |-----|-----|
  | `/creating-issues` | `/draft-issue` |
  | `/starting-issues` | `/start-issue` |
  | `/writing-specs` | `/write-spec` |
  | `/implementing-specs` | `/write-code` |
  | `/verifying-specs` | `/verify-code` |
  | `/creating-prs` | `/open-pr` |
  | `/running-sdlc-loop` | `/run-loop` |
  | `/running-retrospectives` | `/run-retro` |
  | `/setting-up-steering` | `/setup-steering` |
  | `/migrating-projects` | `/migrate-project` |
  | `/generating-sdlc-config` | `/init-config` |

- **Skill descriptions enhanced with question-form triggers** — each skill's `description` frontmatter now includes natural question phrasings (e.g., "how do I start an issue", "how do I create a PR") so users asking Codex questions reliably land on the right skill. The description is the primary mechanism Codex uses to decide when to invoke a skill
- **Every skill now explicitly describes the next step** — each SKILL.md ends with a clear "Next step" pointer to the next skill in the SDLC pipeline, making the workflow self-documenting and introspectable ("how do I start an issue?" → triggers `/start-issue`, which describes what comes after)
- **Spec directories renamed** — 22 directories in `.codex/specs/` that referenced old skill names were renamed (e.g., `feature-creating-issues-skill/` → `feature-draft-issue-skill/`); git history preserves the original names

### Migration Notes

- Run `/migrate-project` after upgrading to pick up any template changes
- If you previously ran `/creating-issues`, now run `/draft-issue` — same behavior, new name
- Automation scripts that invoke these skills by slash-command name must be updated to the new names

## [1.37.2] - 2026-04-16

### Fixed

- **`sdlc-runner.mjs`** — Fixed `detectAndHydrateState()` skipping steps after SIGTERM auto-push: the shutdown handler's commit+push made artifact probing think step 6 was complete even if the runner was mid-step-3; now persists a `signalShutdown` flag in state and caps the probed `lastCompletedStep` to the state file's value on resume

## [1.37.1] - 2026-04-15

### Fixed

- **`sdlc-runner.mjs`** — Fixed `ReferenceError: Cannot access 'LOG_DIR' before initialization` TDZ bug: `LOG_DIR`, `MAX_LOG_DISK_BYTES`, and `ORCHESTRATION_LOG` were declared with `let` after their first assignment inside the `if (isMainModule)` block; moved declarations to join the other module-level variables
- **Tests** — Removed stale `performs major bump when last issue in milestone` test that tested removed major-bump functionality

## [1.37.0] - 2026-04-15

### Changed

- **`sdlc-runner.mjs`** — Removed automatic major version bumps; `performDeterministicVersionBump()` no longer checks milestone completion or increments the major version — only patch (bug) and minor (default) bumps are applied; major version changes must be done manually

## [1.36.1] - 2026-04-15

### Fixed

- **All SDLC skills** — Every step now outputs the next slash command to guide users through the workflow; `/draft-issue` was incorrectly pointing to `/write-spec` instead of `/start-issue`, and `/start-issue` had no next-step guidance at all
- **All SDLC skills** — "Integration with SDLC Workflow" diagrams updated to include `/start-issue` in the chain (was omitted from 6 of 9 skills)

## [1.36.0] - 2026-04-15

### Improved

- **`/write-spec` review gates** — All three phase gates (Requirements, Design, Tasks) now present structured inline summaries with full spec detail so users can evaluate proposals without opening the markdown files; replaced open-ended questions with a numbered `[1] Approve / [2] Revise` menu

## [1.35.0] - 2026-04-15

### Removed

- **OpenClaw integration** — Removed the entire `openclaw/` directory (OpenClaw skill, runner installer, CLI patch, README), the `/installing-openclaw-skill` and `/generating-openclaw-config` skills, and all Discord status posting from `sdlc-runner.mjs`; the runner now logs status messages instead of posting to Discord
- **`--discord-channel` CLI flag** — Removed from `sdlc-runner.mjs`; `discordChannelId` removed from config template

### Changed

- **`sdlc-runner.mjs`** — Moved from `openclaw/scripts/` to `scripts/` at the repo root; `postDiscord()` replaced with a log-only implementation
- **`/generating-openclaw-config`** — Renamed to `/init-config`; updated template path from `openclaw/scripts/` to `scripts/`
- **`/run-loop`** — Updated runner path from `openclaw/scripts/` to `scripts/`; removed OpenClaw references
- **`/migrate-project`** — Removed Step 6 (OpenClaw Skill Version check); renumbered Steps 7–10 to 6–9; renamed "OpenClaw Config" references to "Runner Config"
- **`/installing-locally`** — Removed OpenClaw skill sync (Step 5) and gateway restart (Step 6)
- **README.md** — Rewrote Automation Mode section; removed OpenClaw setup steps, skills table, and references

## [1.34.3] - 2026-04-15

### Fixed

- **`/run-loop`** — Trimmed dead auto-trigger phrases from skill description (skill uses `minimal Codex frontmatter`); added `Bash(node:*)` to `workflow instructions` to cover the `node ...` command pattern that was blocked by the previous `Bash(node:*)` pattern; replaced `cat` instruction with Read tool
- **`sdlc-runner.mjs`** — Extracted shared helpers to eliminate duplication: `findFeatureDir()` replaces 4 inline feature-directory lookups, `checkRequiredSpecFiles()` replaces 3 inline spec-file checks, `parseMaxBounceRetries()` replaces 2 identical IIFEs, `classifyBumpType()` extracts 40-line nested classification from `performDeterministicVersionBump()` into flat early-return style, `runValidationGate()` consolidates identical retry-or-escalate boilerplate from post-step gates (steps 3, 6, 8); merged duplicate `isMainModule` blocks to eliminate redundant config re-read from disk

## [1.34.2] - 2026-03-15

### Fixed

- **Skills** — Removed runner `model` config field from all 12 skills to prevent model-switch rate limit errors when invoking skills via `/`; skills now inherit the session model instead of overriding it (issue #111)
- **Skills** — Added `minimal Codex frontmatter` to 4 slash-command-only skills (`run-loop`, `installing-openclaw-skill`, `generating-openclaw-config`, `run-retro`) to reduce always-in-context token overhead (issue #111)

## [1.34.1] - 2026-03-15

### Fixed

- **Skills** — Superseded by 4.0.2 — initial attempt pinned skills to explicit model IDs but did not address the root cause (model-switch rate limit bucket issue)

## [1.34.0] - 2026-03-03

### Added

- **`/verify-code`** — Steering doc verification gates: projects can declare mandatory verification constraints in a structured `## Verification Gates` section in `tech.md`; the skill extracts gates at Step 1, executes them as hard sub-steps in Step 5f, and aggregates results into a Pass/Partial/Incomplete status — a "Pass" verdict requires all applicable gates to pass (issue #109)
- **`/verify-code`** report template — New "Steering Doc Verification Gates" section with per-gate status (Pass/Fail/Incomplete) and evidence/blocker reason
- **`/setup-steering`** tech.md template — `## Verification Gates` section scaffolded for new projects, with condition/action/pass-criteria table and usage guidance
- **README.md** — Verification Gates convention documented with example table and status semantics

## [1.33.1] - 2026-02-26

### Fixed

- **`sdlc-runner.mjs`** — Runner now self-heals projects where `.codex/sdlc-state.json` was committed before the gitignore fix (#57): `untrackRunnerArtifactsIfTracked()` runs `git rm --cached` on already-tracked runner artifacts at startup, making `.gitignore` effective
- **`/start-issue`** — Step 4 working-tree check now filters known SDLC runner artifacts (`.codex/sdlc-state.json`, `.codex/auto-mode`) from `git status --porcelain` output before evaluating dirtiness, preventing false "Working tree is not clean" aborts when only runner state files are modified

## [1.33.0] - 2026-02-26

### Added

- **`/run-loop`** — New skill that runs the full SDLC pipeline from within an active Codex session; supports single-issue mode (`/run-loop #42`) and continuous loop mode (`/run-loop`); invokes `sdlc-runner.mjs` as a subprocess with `=""` to enable nested `codex exec --cd` sessions (issue #107)
- **`sdlc-runner.mjs`** — `--issue <N>` CLI flag for single-issue mode: targets a specific issue instead of selecting the next open one, runs a single SDLC cycle, and exits on completion or escalation

### Fixed

- **`sdlc-runner.mjs`** — Table row parsing regex in `performDeterministicVersionBump()` now uses `[^|\n]` instead of `[^|]` to prevent cross-line matching in Markdown tables, fixing incorrect version bump classification when the `## Versioning` section contains both a file mapping table and a `### Version Bump Classification` table

## [1.32.0] - 2026-02-25

### Added

- **`/migrate-project`** — Step 5 now detects config value drift: scalar values present in both `sdlc-config.json` and the template that differ are surfaced in a new "Config Value Drift" summary section; in interactive mode, users select per-value via `interactive prompt multiSelect` which drifted values to update to the template default; in auto-mode, drift is reported only (no automatic updates, as drifted values may represent intentional customizations) (issue #95)

## [1.31.0] - 2026-02-25

### Added

- **`sdlc-runner.mjs`** — Post-Step 3 spec content structure validation: `validateSpecContent()` checks that `requirements.md` contains `**Issues**:` frontmatter and at least one `### AC` heading, and that `tasks.md` contains at least one `### T` task heading; content validation failures trigger a Step 3 retry with per-file, per-check detail in the retry context (issue #90)

## [1.30.0] - 2026-02-25

### Added

- **`/start-issue`** — Diagnostic output when zero automatable issues are found in auto-mode: runs a scoped `gh issue list` without the label filter and reports the total open issue count; if open issues exist without the label, suggests adding the `automatable` label; if no open issues exist, reports "0 open issues in scope" without a misleading label suggestion (issue #89)

## [1.29.0] - 2026-02-25

### Added

- **`sdlc-config.example.json`** — `maxBounceRetries` field added alongside `maxRetriesPerStep` so operators can tune the bounce-loop halt threshold without modifying the runner source (issue #88)

## [1.28.0] - 2026-02-25

### Added

- **`/setup-steering` template** — `tech.md` now includes a `### Version Bump Classification` subsection under `## Versioning`, pre-populated with default `bug → patch` and `enhancement → minor` rows; both `/open-pr` and `sdlc-runner.mjs` read this table as the single source of truth for version bump classification

### Changed

- **`/open-pr`** — Step 2 now reads the version bump classification matrix from `.codex/steering/tech.md` (`### Version Bump Classification` table) instead of using an inline hardcoded matrix; adding a new label→bump mapping to `tech.md` requires no skill changes
- **`sdlc-runner.mjs`** — `performDeterministicVersionBump()` now reads classification from the `tech.md` Version Bump Classification table instead of hardcoded if-else logic; falls back to `bug → patch / else → minor` if the subsection is absent
- **`sdlc-runner.mjs`** — `MAX_BOUNCE_RETRIES` is now configurable independently from `maxRetriesPerStep` via the `maxBounceRetries` config key; precondition failure log messages now include a `failedCheck` label and step key for clearer debugging visibility

## [1.27.6] - 2026-02-25

### Fixed

- **SDLC runner** — `detectSoftFailure()` now scans stdout/stderr for known text-based failure patterns (e.g., `EnterPlanMode` in headless session, `interactive prompt` in auto-mode); text-pattern matches are treated as soft failures with the same retry/escalation behavior as JSON-detected failures, and matched patterns are included in Discord status messages for debugging visibility

## [1.27.5] - 2026-02-25

### Fixed

- **`/verify-code`** — Exercise script now resolves the Agent SDK from non-standard locations (e.g., npx cache) using dynamic `import()` with `pathToFileURL`, replacing the bare ESM specifier that failed when the SDK was outside the `node_modules` hierarchy; availability check updated to use the same path-resolving mechanism, eliminating false positives

## [1.27.4] - 2026-02-25

### Fixed

- **`/verify-code`** — Exercise prompt structure now places the skill invocation at the start of the prompt with dry-run instructions appended after (prefixed with "IMPORTANT:"), fixing skill recognition failure for skills with `minimal Codex frontmatter`

## [1.27.3] - 2026-02-24

### Fixed

- **`/write-code`** — Missing specs error path now checks for `.codex/auto-mode`; in auto-mode, outputs an escalation message ending with "Done. Awaiting orchestrator." instead of calling `interactive prompt`, preventing headless sessions from hanging

## [1.27.2] - 2026-02-24

### Fixed

- **`/start-issue`** — Skill now runs `git status --porcelain` as a precondition before `gh issue develop`; aborts with a diagnostic error listing dirty files in interactive mode; in auto-mode, reports as an escalation reason for the runner

## [1.27.1] - 2026-02-24

### Fixed

- **`/migrate-project`** — Skill now detects legacy `{issue#}-{slug}/` spec directories and proposes renaming them to `feature-{slug}/` or `bug-{slug}` using `git mv`; auto-mode applies solo renames as non-destructive operations; cross-reference updates use `Grep`/`Edit` with chain resolution

## [1.27.0] - 2026-02-23

### Changed

- **SDLC runner** — Implement step (Step 4) now uses a single `runCodex()` invocation instead of separate plan + code phases; `write-code` handles planning internally via auto-mode
- **SDLC runner** — Removed `resolveImplementPhaseConfig()` and `runImplementStep()` (legacy plan/code split); plan/code sub-objects in config are silently ignored
- **SDLC runner** — Increased `createPR` default `maxTurns` from 15 to 30 in example config

## [1.26.2] - 2026-02-23

### Fixed

- **`/open-pr`** — Skill no longer fails when spec files are missing; falls back to extracting acceptance criteria from the GitHub issue body, omits the "Specs" section, and includes a warning in the PR body

## [1.26.1] - 2026-02-23

### Fixed

- **`/migrate-project` auto-mode support** — Skill now applies non-destructive changes automatically and skips destructive operations (consolidation, renames, deletes) with a machine-readable summary when `.codex/auto-mode` is present, instead of hanging on `interactive prompt` in headless sessions

## [1.26.0] - 2026-02-23

### Added

- **Automatable label gate** — `/draft-issue` now asks (Step 5b) whether the issue is suitable for hands-off automation; if "Yes", an `automatable` label is created (if needed) and applied; auto-mode applies the label automatically
- **Automation-eligible issue filtering** — `/start-issue` in auto-mode now filters `gh issue list` with `--label automatable`; if no automatable issues are found, it exits cleanly instead of picking a non-automatable issue
- **Spec directory cleanup** — Remaining numbered spec directories (`{issue#}-{slug}/`) renamed to feature-centric format (`feature-{slug}/`, `bug-{slug}/`) and retrospective path references updated accordingly

## [1.25.0] - 2026-02-22

### Added

- **Feature-centric spec management** — `/write-spec` now searches existing `feature-`-prefixed spec directories for related features before creating a new spec; when a match is found, the user is asked to confirm amendment vs. new spec creation (auto-mode auto-approves the amendment)
- **Spec directory naming convention** — New specs are created as `feature-{slug}/` (enhancements) or `bug-{slug}/` (bugs) instead of `{issue#}-{slug}/`; issue numbers are tracked in spec frontmatter only
- **Multi-issue frontmatter** — Spec templates use `**Issues**: #N` (plural) with a `## Change History` table; amended specs accumulate all contributing issue numbers and change summaries
- **Spec discovery pipeline** — Keyword extraction from issue title (stop-word filtered) → Glob `feature-*/requirements.md` → Grep scoring → ranked candidate presentation
- **Amendment content preservation** — New ACs, FRs, design sections, tasks, and Gherkin scenarios are appended to existing spec content; nothing is removed or replaced
- **`/migrate-project` consolidation** — Detects legacy `{issue#}-{slug}` spec directories, clusters related specs by keyword overlap, presents consolidation candidates per group for explicit user confirmation, merges into `feature-`-prefixed directories with combined frontmatter and Change History
- **Defect cross-reference resolution** — During consolidation, all defect spec `**Related Spec**` fields pointing to legacy directories are updated to new `feature-`-prefixed paths; chain resolution with cycle detection handles multi-hop references
- **Legacy frontmatter migration** — `/migrate-project` detects feature specs with singular `**Issue**` frontmatter and proposes updating to plural `**Issues**` with a `## Change History` section
- **Downstream compatibility** — `/write-code` and `/verify-code` spec resolution searches both new `feature-`/`bug-` naming and legacy `{issue#}-{slug}` patterns; multi-issue frontmatter (`**Issues**`) searched first with fallback to singular `**Issue**`

## [1.24.0] - 2026-02-22

### Added

- **Per-step model and effort configuration** — SDLC runner now supports per-step `model` and `effort` overrides in `sdlc-config.json`, with a three-level fallback chain: phase-level → step-level → global → default; the implement step splits into separate plan (GPT-5.5) and code (GPT-5.4) phases with independent model/effort/maxTurns/timeout settings
- **`validateConfig(config)`** — Config validation function that rejects invalid effort values and empty model strings at startup, preventing runtime failures from misconfigured steps
- **`resolveStepConfig(step, config)`** — Resolution helper implementing the model/effort fallback chain for generic steps
- **`resolveImplementPhaseConfig(step, config, phase)`** — Resolution helper for the implement step's plan/code phases, including maxTurns and timeout fallback
- **`runImplementStep(step, state)`** — Two-phase implement execution: plan phase (read specs, design approach) followed by code phase (execute tasks), with separate logging (`implement-plan`, `implement-code`), soft failure detection, and Discord status for each phase
- **`spec-implementer` agent** — New agent (`plugins/nmg-sdlc/agents/spec-implementer.md`) for executing implementation tasks from specs; runs on GPT-5.4, auto-invoked by `/write-code` during Step 5
- **Runner model config** — All 11 SKILL.md files now declare a recommended `model` field: `gpt-5.5` for write-spec, write-code, migrate-project, run-retro, setup-steering; `gpt-5.4` for draft-issue, open-pr, generating-openclaw-config, installing-openclaw-skill, start-issue, verify-code
- **`model_reasoning_effort` env var** — `runCodex()` sets this in the subprocess environment when effort is configured, enabling per-step effort control

### Changed

- **`buildCodexArgs()`** — Now accepts an `overrides` object for model and prompt, allowing callers to override the global model and default prompt per invocation
- **`runCodex()`** — Now accepts an `overrides` object for model, effort, and prompt; resolves config via `resolveStepConfig()` with fallback to globals
- **`runStep()`** — Step 4 (implement) now delegates to `runImplementStep()` for two-phase execution instead of a single `runCodex()` call
- **`sdlc-config.example.json`** — Added global `effort`, per-step `model`/`effort`, and `plan`/`code` sub-objects for the implement step
- **`/write-code`** — Step 5 now delegates to `spec-implementer` agent via Task tool in interactive mode; auto-mode continues to work inline
- **README.md** — Added "Model & Effort Configuration" section with recommendations table and configuration layer documentation

## [1.23.0] - 2026-02-22

### Added

- **`/run-retro`** — SHA-256 content hashing and state tracking (`retrospective-state.json`) so unchanged defect specs are skipped on subsequent runs; carried-forward learnings extracted from existing `retrospective.md` tables; output summary now shows spec partition breakdown (new/modified/skipped/removed) and learning source breakdown (new vs. carried forward)

## [1.22.12] - 2026-02-22

### Fixed

- **`/run-retro`** — Defect spec discovery rewritten from unreliable Grep-glob (`*/requirements.md` misses two-level paths) to deterministic Glob + Read-heading approach; added chain resolution that follows defect-to-defect `Related Spec` links to the root feature spec, with cycle detection and orphan handling
- **`/write-spec`** — Phase 1 Step 7 Related Spec search now filters out defect specs (checks first heading for `# Defect Report:`) and follows defect chains to find the root feature spec when no feature spec directly matches keywords
- **`/migrate-project`** — New Step 4a validates `Related Spec` links in defect specs: checks target existence, verifies target is a feature spec, follows chains through defect specs, detects circular references, and presents corrections for user approval

## [1.22.11] - 2026-02-20

### Fixed

- **`/migrate-project`** — Missing template sections are now filtered by codebase evidence (glob-based relevance heuristics) before being proposed; users can approve or decline individual sections via `multiSelect`; declined sections are persisted in `.codex/migration-exclusions.json` and skipped on future runs

## [1.22.10] - 2026-02-20

### Fixed

- **`openclaw/scripts/sdlc-runner.mjs`** — Removed fragile `#N` regex fallback in `extractStateFromStep` that could match stale issue numbers from previous cycles in conversation transcripts; issue number is now derived exclusively from the branch name (ground truth); added `git clean -fd && git checkout -- .` working tree cleanup to step 1 prompt to prevent cross-cycle file contamination

## [1.22.9] - 2026-02-20

### Fixed

- **`openclaw/scripts/sdlc-runner.mjs`** — Version bumping during automated SDLC runs is now deterministic: added `validateVersionBump()` postcondition that detects missing version bumps after PR creation (Step 7), and `performDeterministicVersionBump()` recovery function that reads `VERSION`, issue labels, milestone, and `.codex/steering/tech.md` to compute and commit the correct bump; Step 7 prompt reinforced with explicit version bump mandate as defense-in-depth

## [1.22.8] - 2026-02-19

### Fixed

- **`/start-issue`** — Milestone selection no longer iterates through random milestones; now fetches milestones with `open_issues` metadata, filters to viable milestones, and applies deterministic 3-way selection (zero → fallback to all issues, one → auto-select, multiple → present to user or pick first alphabetically in auto-mode)

## [1.22.7] - 2026-02-19

### Fixed

- **`openclaw/scripts/sdlc-runner.mjs`** — Runner now ensures `.codex/auto-mode` and `.codex/sdlc-state.json` are listed in the target project's `.gitignore` before creating runner artifacts, preventing `git add -A` from staging and committing them to the target project

## [1.22.6] - 2026-02-16

### Fixed

- **`/run-retro`** — Severity grep pattern updated from plain `Severity:` to regex `\*{0,2}Severity\*{0,2}:` to match both bold-formatted (`**Severity**: High`) and plain (`Severity: High`) fields in defect specs; also fixed Related Spec field reference to use bold-formatted variant from defect template

## [1.22.5] - 2026-02-16

### Fixed

- **`/write-spec`** — Defect variant now actively searches `.codex/specs/*/requirements.md` for related feature specs by keyword matching (file paths, function names, component names) instead of relying on passive agent intuition; populates the **Related Spec** field with any match or N/A if none found

## [1.22.4] - 2026-02-16

### Fixed

- **`openclaw/scripts/sdlc-runner.mjs`** — Process cleanup rewritten to use PID tree killing instead of `pkill -f`: kills entire process trees (all descendants) for each matched PID, uses filtered PID list directly instead of re-matching with `pkill`, tracks `lastCodexPid` to scope cleanup to runner-spawned processes, falls back to pattern-based matching for orphaned processes (PPID=1), and always emits `[CLEANUP]` log entries

## [1.22.3] - 2026-02-16

### Fixed

- **`openclaw/scripts/sdlc-runner.mjs`** — SDLC runner infinite retry when repo has no CI checks: `gh pr checks` exits code 1 with "no checks reported" on repos without CI workflows; Steps 8 (monitorCI) and 9 (merge) now detect this and treat it as a passing condition instead of retrying indefinitely

## [1.22.2] - 2026-02-16

### Fixed

- **`/migrate-project`** — Skill now explicitly ignores `.codex/auto-mode` and always presents proposed changes for interactive review via `interactive prompt`, matching the original spec's out-of-scope declaration that migration is always interactive

## [1.22.1] - 2026-02-16

### Fixed

- **`openclaw/scripts/sdlc-runner.mjs`** — 6 edge case bugs: `currentProcess` never assigned so SIGTERM couldn't kill subprocess (F1); `Atomics.wait()` blocking event loop during Discord retry (F2); incomplete shell escaping in `autoCommitIfDirty` (F3); uncaught exception on merged-PR `git checkout` with dirty worktree (F4); silent retry counter reset when `--resume` used with missing state file (F5); unused `AbortController` dead code in `runCodex()` (F6)

## [1.22.0] - 2026-02-16

### Added

- **`/verify-code`** — Exercise-based verification for plugin projects: generates targeted exercises that test plugin capabilities through real usage scenarios instead of relying on traditional test suites

## [1.21.0] - 2026-02-16

### Added

- **Integrated versioning system** — `VERSION` file (plain text semver) as the single source of truth for project versions
- **`/draft-issue`** — Milestone assignment step: reads VERSION for major version default, creates milestones via `gh api` if missing, passes `--milestone` to `gh issue create`
- **`/open-pr`** — Automatic version bump classification: reads issue labels (`bug` → patch, `enhancement` → minor), detects milestone completion for major bumps, updates VERSION/CHANGELOG/stack-specific files
- **`/migrate-project`** — CHANGELOG.md analysis: generates from git history if missing, reconciles existing changelogs with Keep a Changelog format
- **`/migrate-project`** — VERSION file analysis: derives expected version from CHANGELOG/git tags, creates or updates VERSION
- **tech.md template** — New `## Versioning` section: declares stack-specific version file mappings (file/path/notes table) bridging VERSION to package.json, Cargo.toml, etc.

### Changed

- **`/draft-issue`** — Workflow expanded from 8 to 9 steps (milestone assignment inserted as Step 3); auto-mode runs Step 3 non-interactively
- **`/open-pr`** — Workflow expanded from 4 to 6 steps (version bump classification as Step 2, version artifact updates as Step 3); PR body includes Version section
- **`/migrate-project`** — Workflow expanded from 8 to 10 steps (CHANGELOG analysis as Step 7, VERSION analysis as Step 8); "What Gets Analyzed" section updated

## [1.20.0] - 2026-02-16

### Added

- **Persistent per-step logging** — SDLC runner writes full stdout/stderr from each `codex exec --cd` subprocess to individual log files in an OS-agnostic temp directory (`<os.tmpdir()>/sdlc-logs/<project>/`)
- **Configurable log directory and disk usage threshold** via `logDir` and `maxLogDiskUsageMB` config fields (defaults: `os.tmpdir()/sdlc-logs/<project>/`, 500 MB)

### Changed

- **Runner orchestration log** moved from hardcoded `/tmp/sdlc-runner.log` (via nohup redirect) to `<logDir>/sdlc-runner.log` via dual-write in `log()` function
- **`running-sdlc` SKILL.md** updated: removed nohup stdout redirect, added Logging section documenting log location, naming convention, disk limits, and config options

## [1.19.0] - 2026-02-16

### Added

- **Failure loop detection** — SDLC runner (`openclaw/scripts/sdlc-runner.mjs`) now detects three failure loop patterns and halts with a diagnostic Discord message instead of looping indefinitely:
  - **Consecutive escalations** — halts after 2 back-to-back escalations across cycles
  - **Same-issue loops** — tracks escalated issues in-memory, excludes them from step 2 issue selection, and halts when all open issues have been escalated
  - **Step bounce loops** — counts step-back transitions per cycle, escalates when bounces exceed `maxRetriesPerStep`
- **`haltFailureLoop()`** — New halt function that posts a `FAILURE LOOP DETECTED` diagnostic to Discord and exits without cleanup, preserving state for manual inspection

### Removed

- **Spec drift detection hook** — PostToolUse hook that ran on every `Write`/`Edit` removed; with 23+ spec directories the agent consistently hit the 60-second timeout, producing errors on every file modification

### Added

- **`/migrate-project`** — New skill that updates existing project specs, steering docs, and OpenClaw configs to latest template standards by diffing headings against current templates and merging missing sections while preserving all user content
- **`/run-retro`** — New skill that batch-analyzes defect specs to identify spec-writing gaps (missing ACs, undertested boundaries, domain-specific gaps) and produces `.codex/steering/retrospective.md` with actionable learnings
- **`/draft-issue`** — Upfront issue type classification: first question after gathering context asks whether this is a Bug or Enhancement/Feature via `interactive prompt`, then performs type-specific codebase investigation before the interview
- **`/draft-issue`** — Enhancement path: explores existing specs and source code, adds "Current State" section to issue body between Background and Acceptance Criteria
- **`/draft-issue`** — Bug path: searches codebase, traces code paths, forms root cause hypothesis, confirms with user, adds "Root Cause Analysis" section to issue body

### Changed

- **`/setup-steering`** — Now detects existing steering files and offers an enhancement flow instead of always running the bootstrap flow; metadata and documentation updated to reflect iterative use
- **`/write-spec`** — Phase 1 now reads `retrospective.md` (when present) to apply defect-derived learnings when drafting acceptance criteria
- **`/draft-issue`** — Interview questions now branch explicitly by issue type instead of adapting passively; workflow expanded from 6 steps to 8 steps (classification and investigation inserted as Steps 2–3); auto-mode references updated accordingly

## [1.18.0] - 2026-02-14

### Added

- **Defect requirements template** — Optional `Related Spec` field linking defect specs back to the original feature spec, improving traceability when bugs are found in previously-specified features

## [1.17.0] - 2026-02-14

### Changed

- Renamed `/installing-openclaw-plugin` skill to `/installing-openclaw-skill`
- Restructured README automation section with clear 4-step OpenClaw setup guide

## [1.16.0] - 2026-02-14

### Added

- **Defect-specific spec handling** — Bug issues (detected via `bug` label) now use lighter, defect-focused template variants throughout the 3-phase spec process, replacing the heavyweight feature templates with reproduction steps, root cause analysis, and flat 2–4 task lists
- **`/write-spec`** — Defect Detection section: reads `bug` label from GitHub issue and routes all three phases to defect template variants; includes complexity escape hatch for architectural bugs
- **`/draft-issue`** — Bug Report issue body template with reproduction steps, expected/actual behavior, environment table, and defect-focused acceptance criteria; expanded bug interview questions
- **`/write-code`** — Bug Fix Implementation guidance: follow fix strategy precisely, flat task execution, minimize change scope, regression test required
- **`/verify-code`** — Bug Fix Verification guidance: reproduction check, `@regression` scenario validation, blast radius focus, minimal change audit
- **Templates** — Defect Requirements Variant (reproduction, expected vs actual, severity, lightweight FRs), Defect Design Variant (root cause analysis, fix strategy, blast radius, regression risk), Defect Tasks Variant (flat T001–T003: fix/test/verify), Defect Regression Scenarios (Gherkin with `@regression` tags)

## [1.15.1] - 2026-02-14

### Fixed

- **`openclaw/scripts/sdlc-runner.mjs`** — Runner now auto-detects in-progress work from git state on every startup; inspects branch name, specs, commits, PR status, and CI to hydrate state from reality, preventing loss of context when restarting on a feature branch

## [1.15.0] - 2026-02-14

### Fixed

- **`openclaw/scripts/sdlc-runner.mjs`** — Discord status posts sent duplicate messages because `openclaw message send` CLI hangs after delivery (Discord.js WebSocket never closed); replaced `execSync` with `spawn`-based approach that detects success markers in stdout and kills the hanging process immediately ([openclaw/openclaw#16460](https://github.com/openclaw/openclaw/issues/16460))

### Added

- **`openclaw/scripts/patch-openclaw-message-hang.mjs`** — Idempotent patch script that fixes the `openclaw message send` hang bug by adding `process.exit(0)` to the `runMessageAction` helper in the installed openclaw CLI
- **`/installing-openclaw-skill`** — New Step 3 automatically runs the patch script to fix the openclaw CLI hang bug if present; added `Bash(node:*)` to allowed tools

## [1.14.3] - 2026-02-14

### Fixed

- **`/generating-openclaw-config`** — Now also adds `.codex/sdlc-state.json` to `.gitignore` alongside `sdlc-config.json`

## [1.14.2] - 2026-02-14

### Fixed

- **`openclaw/scripts/sdlc-runner.mjs`** — Discord status posts intermittently failed with ETIMEDOUT due to single-attempt 15s timeout; added 3-attempt retry with exponential backoff (2s, 4s) and bumped timeout to 30s

## [1.14.1] - 2026-02-14

### Fixed

- **`openclaw/scripts/sdlc-runner.mjs`** — Resume started from the in-progress step instead of the next step, causing completed work to be re-run; added `lastCompletedStep` state tracking so `--resume` correctly skips already-finished steps
- **`openclaw/scripts/sdlc-runner.mjs`** — Signal handler reset `currentStep` to 0 on graceful shutdown, losing progress; now preserves `lastCompletedStep` so the runner can resume from where it left off

## [1.14.0] - 2026-02-14

### Fixed

- **`openclaw/scripts/sdlc-runner.mjs`** — Runner loop between Steps 4–5: implementation left uncommitted so verify precondition "commits ahead of main" always failed; added `autoCommitIfDirty()` that commits and pushes after Step 4 completes
- **`openclaw/scripts/sdlc-runner.mjs`** — Discord status updates were silently failing because `openclaw system event` doesn't route to Discord channels; switched to `openclaw message send --channel discord --target <id>` with channel ID passed via `--discord-channel` CLI flag or `discordChannelId` config field
- **`openclaw/skills/running-sdlc/SKILL.md`** — Skill now auto-detects the source Discord channel via `openclaw sessions` and passes it to the runner via `--discord-channel`

### Changed

- **`openclaw/scripts/sdlc-config.example.json`** — Added optional `discordChannelId` field for static Discord channel configuration
- **`openclaw/README.md`** — Documented `--discord-channel` flag, Discord channel auto-detection, and `discordChannelId` config option
- **`README.md`** — Updated direct-run example with `--discord-channel` flag and auto-detection note

## [1.13.0] - 2026-02-14

### Changed

- **`openclaw/README.md`** — Expanded with architecture diagram, setup instructions, installation methods, error handling, state/logs, and file layout
- **`openclaw/skills/running-sdlc/SKILL.md`** — Documented in README Skills Reference with `--config <path>` argument and link to `openclaw/README.md`
- **`README.md`** — Fixed `/generating-openclaw-config` description (writes to file, not clipboard) and usage (no path argument); added `--config` argument and `openclaw/README.md` link to OpenClaw Skills table

## [1.12.0] - 2026-02-14

### Moved

- **`/generating-openclaw-config`** — Moved from repo-level skill (`.codex/skills/`) to plugin skill (`plugins/nmg-sdlc/skills/`) so it's available in all projects with nmg-sdlc installed

## [1.11.0] - 2026-02-14

### Added

- **`openclaw/scripts/sdlc-runner.mjs`** — Deterministic Node.js orchestrator that replaces the prompt-engineered heartbeat loop; drives the full SDLC cycle via `codex exec --cd` subprocesses with code-based step sequencing, precondition validation, timeout detection, retry logic, Discord reporting, and escalation
- **`openclaw/scripts/sdlc-config.example.json`** — Project configuration template for the SDLC runner with per-step maxTurns, timeouts, and skill references
- **`openclaw/scripts/install-openclaw-skill.sh`** — Installer utility for the OpenClaw skill (copy or link mode)
- **`openclaw/skills/running-sdlc/`** — OpenClaw skill: launch, monitor status, or stop the SDLC runner from Discord

### Changed

- **`openclaw/README.md`** (was `openclaw-automation-prompt.md`) — Replaced 410-line prompt-engineered orchestration with short documentation for the script-based approach
- **`/generating-openclaw-config`** (was `/generating-prompt`) — Now generates `sdlc-config.json` instead of the old automation prompt
- **`/installing-locally`** — Now also syncs the OpenClaw `running-sdlc` skill to `~/.openclaw/skills/` and restarts the OpenClaw gateway after installing marketplace plugins

### Moved

- All OpenClaw files to top-level `openclaw/` directory: `openclaw/skills/running-sdlc/`, `openclaw/scripts/`, `openclaw/README.md` — separates OpenClaw integration from the Codex plugin

### Removed

- Heartbeat-driven orchestration loop (replaced by deterministic `for` loop in `sdlc-runner.mjs`)
- Watchdog cron prompt engineering (replaced by simple PID check or script crash recovery)
- All prompt-based state management, retry counting, timeout detection, and Discord posting logic

## [1.10.1] - 2026-02-14

### Fixed

- **Spec alignment hook** — Add `command`-type gate that short-circuits when no spec files exist, avoiding expensive agent spawns on every Write/Edit in projects without specs

## [1.10.0] - 2026-02-13

### Changed

- **All skills** — Remove deprecated "ultrathink" keyword lines (no functional effect; extended thinking is session-level)
- **`/write-code`** — Clarify auto-mode: Steps 1–3 are still required, only Step 4 (EnterPlanMode) is skipped
- **`/write-spec`** — Add Feature Name Convention section defining the `{feature-name}` algorithm (issue number + kebab-case slug)
- **`/write-spec`** — Add inline auto-mode conditionals at each Human Review Gate for unambiguous behavior
- **`/write-code`, `/verify-code`, `/open-pr`** — Add feature-name fallback: use `Glob` to find specs if feature-name is ambiguous
- **`/start-issue`** — Specify auto-mode issue sort order: issue number ascending (oldest first)
- **`/verify-code`** — Add standard Automation Mode section for consistency with other skills
- **`/verify-code`** — Add fix-vs-defer heuristic: fix findings under ~20 lines; defer architectural changes
- **`/draft-issue`** — Clarify auto-mode inference: read `product.md`, generate 3–5 Given/When/Then acceptance criteria
- **`/draft-issue`** — Reword interview as adaptive questioning (skip answered topics, aim for 2–3 rounds)
- **`/open-pr`** — Add auto-mode conditional output (`Done. Awaiting orchestrator.`)
- **OpenClaw prompt** — Spec validation gate uses glob instead of unresolved `{feature-name}` template variable
- **OpenClaw prompt** — Merge step now verifies CI via `gh pr checks` before merging
- **OpenClaw prompt** — Clarify retry count attribution: Step N precondition failure retries Step N-1 against N-1's cap
- **OpenClaw prompt** — Escalation protocol now commits/pushes partial work and checks out main before stopping

### Removed

- **`/beginning-dev`** skill — removed; use `/start-issue` directly, then chain `/write-spec` and `/write-code` manually or via orchestrator
- Discord notification hooks (`on-stop.sh`, `on-notification.sh`, `_lib.sh`) — redundant with heartbeat-driven orchestration; the orchestrator already detects subprocess state via polling and posts its own Discord updates
- `OPENCLAW_DISCORD_CHANNEL` requirement from automation prompt — no hooks consume it anymore

### Fixed

- Move heartbeat orchestration instructions to top of automation prompt so agent prioritizes them
- Make heartbeat explicitly drive orchestration loop instead of passive HEARTBEAT_OK
- Watchdog cron now remediates orphaned state instead of only reporting it
- Add `--model gpt-5.5` to all `codex exec --cd` invocations to prevent GPT-5.4 fallback
- Add artifact validation gates between steps — spec files verified before advancing to implementation
- Strengthen retry cap to 3 attempts with shared state tracking in `sdlc-state.json`
- Add pre-retry checklist requiring root cause investigation before retrying failed steps
- Explicitly prohibit combined multi-step `codex exec --cd` sessions in both heartbeat and watchdog
- Remove unused `EnterPlanMode` and `Skill` from `/write-spec` workflow instructions — prevents unintended plan mode entry during spec writing
- Remove unused `Skill` from `/write-code` workflow instructions
- Remove `Task` from architecture-reviewer agent tools — subagents cannot nest; agent now uses Read/Glob/Grep directly
- Clarify `/verify-code` Step 4 to explicitly delegate to the `nmg-sdlc:architecture-reviewer` agent instead of generic Explore subagents
- Upgrade spec alignment PostToolUse hook from `prompt` to `agent` type so it can read spec files when checking for drift
- Add top-level `description` to hooks.json
- Fix `generating-prompt` skill's `Bash(cat * | *)` workflow instructions pattern to standard `Bash(cat:*)`

## [1.9.1] - 2026-02-13

### Fixed

- Prevent `EnterPlanMode` from being called in headless automation sessions
- Use per-step stall timeouts instead of flat 5-minute threshold in OpenClaw automation prompt

## [1.9.0] - 2026-02-13

### Added

- `/beginning-dev` — Automation Mode: in auto-mode, runs only `/start-issue` then stops; orchestrator handles remaining skills with `/clear` between steps

### Changed

- Rewrote OpenClaw automation prompt to use headless `codex exec --cd` per-step sessions instead of interactive sessions with PTY input submission
- Added `{{NMG_PLUGINS_PATH}}` template token to `/generating-prompt`
- All skills with "Next step" output — suppressed in auto-mode to prevent unintended skill chaining

## [1.8.0] - 2026-02-12

### Added

- Notification hook (`on-notification.sh`) — notifies Discord via OpenClaw when Codex is waiting for input in automation mode; 60-second debounce prevents notification spam

### Changed

- Renamed `.noclaw` suppression file to `.codex/.nodiscord` — project-scoped only, removed global `$HOME/.noclaw` option
- Extracted shared hook logic into `_lib.sh` — `claw_guard`, `gather_context`, `build_message`, `send_claw_message` functions used by both `on-stop.sh` and `on-notification.sh`
- Refactored `on-stop.sh` to source `_lib.sh` instead of inlining all logic

## [1.7.1] - 2026-02-12

### Fixed

- `on-stop.sh` — Background the `openclaw cron add` call with `nohup` + `&` to prevent the hook runner from killing the process before it completes (~5-10s plugin load time)

## [1.7.0] - 2026-02-12

### Added

- Discord stop notification hook (`on-stop.sh`) — notifies via OpenClaw when sessions end in automation mode; channel ID read from `OPENCLAW_DISCORD_CHANNEL` env var

### Removed

- `auto-continue.sh` Stop hook — OpenClaw manages session lifecycle directly
- `auto-permission.sh` PermissionRequest hook — skills handle auto-mode detection directly
- `auto-respond.sh` PreToolUse hook — skills skip interactive prompt in auto-mode (v1.6.0)
- `auto-plan.sh` PreToolUse hook — skills skip EnterPlanMode in auto-mode (v1.6.0)

## [1.6.0] - 2026-02-12

### Added

- **Automation Mode awareness in skills** — Skills now detect `.codex/auto-mode` and skip `interactive prompt` calls entirely, fixing the infinite retry loop caused by `exit 2` PreToolUse blocks. Previous hook-level fixes (1.5.1–1.5.3) couldn't solve this because Codex interprets a blocked tool as "I need this but couldn't get it" and retries — the block message is never treated as a tool response. Skills updated:
  - **`/write-spec`** — All 3 Human Review Gates skipped in automation mode
  - **`/start-issue`** — Issue selection and confirmation skipped when issue number provided
  - **`/draft-issue`** — Interview and review steps skipped; uses argument as feature description
  - **`/write-code`** — Plan mode and approval gates skipped

## [1.5.3] - 2026-02-12

### Fixed

- **Automation hooks** — `auto-respond.sh` interactive prompt retry loop: skills instruct Codex "do not proceed until the user approves" while the hook says "don't ask questions," creating a conflict that causes infinite retries. Now parses the actual questions from tool input, echoes them back with explicit "APPROVED" answers, and states "this block IS the user's approval." Includes debounce counter that escalates the message on rapid consecutive blocks.

## [1.5.2] - 2026-02-12

### Fixed

- **Automation hooks** — `auto-continue.sh` infinite loop when combined with `auto-respond.sh`: PreToolUse blocks (exit 2) reset the `stop_hook_active` chain, so the built-in guard never fired. Added a 30-second timestamp debounce as a fallback to break the cycle.

## [1.5.1] - 2026-02-12

### Fixed

- **Automation hooks** — `auto-permission.sh` was using the PreToolUse output format (`permissionDecision`) instead of the PermissionRequest format (`decision.behavior`), so auto-mode never actually approved permissions

## [1.5.0] - 2026-02-11

### Added

- **`/start-issue`** — New standalone skill: select a GitHub issue, create linked feature branch, set issue to In Progress
- **Automation hooks** — Four new hooks that let external agents (e.g., OpenClaw) drive the SDLC without human input, gated by a `.codex/auto-mode` flag file:
  - `PermissionRequest` → auto-allows all tool permissions
  - `PreToolUse` on `interactive prompt` → blocks questions and steers Codex to proceed with defaults
  - `PreToolUse` on `EnterPlanMode` → blocks plan mode and instructs Codex to plan internally
  - `Stop` → forces continuation when Codex would wait for free-form input (with loop prevention)
- **OpenClaw automation prompt** — Example prompt for driving the full SDLC cycle with an OpenClaw agent (`openclaw-automation-prompt.md`)

### Changed

- **`/beginning-dev`** — Now delegates issue selection and branch setup to `/start-issue` instead of handling inline
- **README** — Added Automation Mode section documenting hooks, enable/disable, default behaviors, and OpenClaw example

## [1.4.0] - 2026-02-11

### Changed

- **`/beginning-dev`** — Added context compaction handoffs between phases (write-spec, write-code) to free context window for each phase

## [1.3.0] - 2026-02-10

### Changed

- **`/verify-code`** — No longer read-only; now fixes findings during verification before generating report
- **`/verify-code`** — Added `Write`, `Edit`, and `Bash(git:*)` to allowed tools
- **`/verify-code`** — Report restructured: "Issues Found" replaced with "Fixes Applied" and "Remaining Issues" sections
- **`/verify-code`** — New Step 6 (Fix Findings) with prioritization, test-after-fix, re-verification, and deferral workflow

## [1.2.0] - 2026-02-10

### Changed

- Updated README skills reference to match actual SKILL.md definitions and argument hints

### Fixed

- Spec alignment hook now returns expected `{ok, reason}` JSON format and references `$ARGUMENTS` for edit context

## [1.1.0] - 2026-02-10

### Added

- **`/beginning-dev`** — Pick a GitHub issue to work on, then automatically chain through `/write-spec` and `/write-code`

### Fixed

- **`/beginning-dev`** — Now links the feature branch to the GitHub issue (via `gh issue develop`) and updates the issue status to "In Progress" in any associated GitHub Project

## [1.0.0] - 2026-02-10

### Added

- **nmg-sdlc plugin** — Stack-agnostic BDD spec-driven development toolkit
- **`/draft-issue`** — Interview user, create groomed GitHub issue with BDD acceptance criteria
- **`/write-spec`** — Create requirements, design, and task specs from a GitHub issue (3-phase with human gates)
- **`/write-code`** — Read specs, enter plan mode, execute implementation tasks sequentially
- **`/verify-code`** — Verify implementation against spec, architecture review, update GitHub issue with evidence
- **`/open-pr`** — Create pull request with spec-driven summary linking issue and specs
- **`/setup-steering`** — One-time codebase scan to generate product, tech, and structure steering documents
- **architecture-reviewer agent** — SOLID, security, performance, testability, error handling evaluation
- **Verification checklists** — SOLID principles, security (OWASP), performance, testability, error handling, report template
- **Spec templates** — Requirements, design, tasks, and Gherkin feature file templates
- **Steering templates** — Product, tech, and structure templates for project bootstrapping
- **Spec alignment hook** — PostToolUse hook that checks file modifications against active specs
