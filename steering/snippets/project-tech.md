# nmg-sdlc Technical Steering

This document defines the technical architecture, development standards, verification gates, and integration boundaries for nmg-sdlc.

---

## Architecture Overview

nmg-sdlc is a Claude Code plugin with workflows, subagents, a hooks module, and Node classifiers:

```text
.claude-plugin/plugin.json + hooks/hooks.json → hooks/register.ts
        │
        ▼
Native plan-mode interactive commands
draft-issue → write-spec → onboard-project / upgrade-project / steering / run-retro
        │
        ▼
/sdlc-execute (hooks module, outside plan mode, supervising session)
        │
        ├── hooks-module stage subagents (nmg-sdlc:execute-<entry>)
        ├── .nmg-sdlc/run.json + handoffs
        └── GitHub issue/PR evidence

Contract scripts
        ├── lifecycle status inspection
        ├── execute helpers (parse, backlog, handoff, run state)
        ├── upgrade detectors
        ├── skill inventory audit
        ├── plugin-surface validation
        └── deterministic exercise fixtures
```

Interactive skills interview with `AskUserQuestion`, write the plan to the plan-mode plan file, and finish by calling `ExitPlanMode`. Scripts may inspect, classify, or validate contracts, but do not select product scope. Automated workers never call `AskUserQuestion` or `ExitPlanMode`. Sequencing uses only GitHub's official blocked-by relation between ordinary issues.

---

## Technology Stack

| Component | Technology | Minimum |
|-----------|------------|---------|
| Plugin manifest | `.claude-plugin/plugin.json` | Claude Code plugin loader |
| Hooks module | `hooks/hooks.json` → `hooks/register.ts` | Claude Code plugin hooks modules |
| Host event helpers | `src/host-events.mjs` (no Node imports) | Shared by the hooks module and Node scripts |
| Workflow and reference contracts | Markdown + YAML frontmatter | Rendered by `src/sdlc-commands.mjs` and `scripts/sdlc-render-prompt.mjs` |
| Automated commands | `commands/*.md` | Claude Code plugin commands |
| Subagents | `agents/*.md` | Claude Code plugin subagents (`nmg-sdlc:<name>`) |
| Delivery supervisor | `scripts/sdlc-execute.mjs` controller | Claude Code sessions running `/sdlc-execute`, with hooks-module stage subagents (`nmg-sdlc:execute-<entry>`); no external CLI |
| BDD specifications | Gherkin | Gherkin 6+ |
| Contract and inspection scripts | Node.js ESM | Node.js 20+ |
| Test suite | Jest ESM | Jest 29+ |
| GitHub integration | `gh` CLI / GraphQL where required | Authenticated current CLI |
| Plugin packaging | `.claude-plugin/plugin.json` | Published through the `Nunley-Media-Group/nmg-plugins` marketplace as `nmg-sdlc@nmg-plugins` |

### Automated Review

`address-pr-comments` may address a review thread only when its author
matches this configuration. Human-reviewer threads always remain outside the
automated fix loop.

| Predicate | Value | Meaning |
|-----------|-------|---------|
| `bots` | `true` | Any GitHub author with `__typename: Bot` is eligible. |
| `logins` | `["coderabbitai"]` | Explicit automated-reviewer logins are eligible in addition to the Bot predicate. |

Runtime scripts should remain zero-dependency outside Node built-ins. Jest is a development dependency isolated to `scripts/`.

### Issue Dependencies

`scripts/issue-dependencies.mjs` is the sole production adapter and validator. Read `dependencies/blocked_by` with complete pagination through explicit `gh api` argument arrays; write numeric REST database ids only after combined-graph preflight. Transport, parsing, pagination, repository mismatch, dangling targets, and open cycles fail closed. Body relations are migration evidence only inside upgrade detection.

---

## Versioning

`VERSION` is the single version source. Stack-specific files declared below are synchronized during `open-pr`.

| File | Path | Notes |
|------|------|-------|
| `VERSION` | file text | Source of truth |
| `package.json` | `version` | Node package metadata version |
| `.claude-plugin/plugin.json` | `version` | Claude Code plugin manifest version |

Never pin a live version number in this snippet. `open-pr` keeps `VERSION` and every declared stack-specific mirror synchronized.

### Version Bump Classification

| Label | Bump Type | Description |
|-------|-----------|-------------|
| `bug` | patch | Backwards-compatible defect fix |
| `enhancement` | minor | Backwards-compatible capability |

Default unmatched issues to minor. Never infer major. A leftover `spike` label is unmatched.

Approved major note used by `open-pr`: a line in the approved spec `requirements.md` or `design.md` matching `^\*\*Version bump\*\*:\s*major\s*$` (case-insensitive). If the issue title or body contains `BREAKING` and that line is absent, fail closed with `reasonCode: major_bump_required`. There is no `--major` CLI flag and no interactive version gate.

`open-pr` reads this table, updates `VERSION`, each declared stack file at its configured field, and `CHANGELOG.md`, then includes all version artifacts in the delivery commit.

The delivery stage continues through checks, review remediation, exact-head merge, and issue closure. A prepared or open PR is not a successful terminal state.

Breaking changes still use the accepted bump unless the approved major note is present. Mark them under `### Changed (BREAKING)` and provide migration notes.

### Changelog Entries

Each `CHANGELOG.md` `[Unreleased]` bullet written for issue #N must end with the exact citation `(#N)`; a single trailing period is allowed. Delivery skips its generated `- <issue title> (#N)` line only when a rolled bullet contains `(#N)`, so a bullet without the citation produces a duplicate entry.

---

## Claude Code Plugin Standards

Before introducing a new Claude Code-facing feature or changing model/tool behavior, verify current official Claude Code documentation.

### Workflow Bundles

**Authoring rule for workers:** Every file under `workflows/{name}/`, every root `references/*.md`, and every `agents/*.md` must be created or edited by first invoking the `skill-creator` skill with the `Skill` tool, then following that skill's editing procedure. There is no repository-local skill-creator prerequisite and no hand-edit fallback.

WORKFLOW.md frontmatter declares only `name` and `description`.

| Aspect | Standard |
|--------|----------|
| Trigger description | State what the workflow does, when to use it, and important exclusions |
| Entry size | Keep under 500 lines; move details to on-demand references |
| Arguments | Treat `$ARGUMENTS` as untrusted data and validate accepted shapes |
| Interactive decisions | `AskUserQuestion` inside native plan mode only; plans finish with `ExitPlanMode` |
| Worker decisions | Failed handoff; never `AskUserQuestion` or `ExitPlanMode` |
| Supporting content | Place single-skill details within that skill bundle |
| Shared content | Use root `references/` only for contracts with multiple consumers |

### Agent Files

Files under `agents/` are installable Claude Code plugin subagents, addressed as `nmg-sdlc:<name>`. Required frontmatter: `name` and `description`. Optional: `tools`. Agent files declare no `model` or `effort`.

Each agent body is the system prompt of its stage subagent. `/sdlc-execute` registers it as `execute-<entry>` with the model and effort that `steering/sdlc-models.json` sets for that stage, so the stage's model and effort come from that file, not from the agent file.

| File | Stage | Stage subagent |
|------|-------|----------------|
| `agents/starter.md` | start | `execute-start` |
| `agents/spec-implementer.md` | implement | `execute-implement` |
| `agents/architecture-reviewer.md` | verify | `execute-verify` |
| `agents/deliverer.md` | deliver | `execute-deliver` |

`/sdlc-execute` does not call the `Agent` tool for pipeline steps. The hooks module starts each stage as a background `nmg-sdlc:execute-<entry>` subagent, and that subagent's own context is the isolation boundary.

### Plugin Manifest

| Aspect | Standard |
|--------|----------|
| Location | `.claude-plugin/plugin.json` with `name: "nmg-sdlc"` |
| Marketplace | Listed in the separate `Nunley-Media-Group/nmg-plugins` marketplace repository; this repository ships no `marketplace.json` |
| Hooks | `hooks/hooks.json` declares the single hooks module `./register.ts` |
| Commands | `commands/*.md` are the four file-backed automated commands (`/sdlc-status`, `/sdlc-verify-code`, `/sdlc-open-pr`, `/sdlc-verify-full`), generated by `renderAutomatedCommandMarkdown`; never hand-edit them; interactive commands and `/sdlc-execute` are registered by the hooks module, never as command files |
| Workflows | package-root `workflows/` is bundled workflow files the renderer and execute helper read; do not keep a `skills/` directory |
| Agents | package-root `agents/*.md`, discovered as plugin subagents |
| Version | Semver synchronized with `VERSION` by delivery in `package.json` and `.claude-plugin/plugin.json` |
| Validation | `node scripts/verify-plugin-surface.mjs --root . --label repository` |

Do not add an `omp` key to `package.json` or restore `src/extension.ts`.

### Hooks Module

`hooks/register.ts` is the only code Claude Code loads in-process. It imports no Node built-ins: shared classification lives in `src/host-events.mjs`, and Node work (prompt rendering through `scripts/sdlc-render-prompt.mjs`) runs as a child process.

| Responsibility | Behavior |
|----------------|----------|
| Interactive commands | Registers the six interactive `/sdlc-*` commands; running one renders its workflow, runs builtin `/plan`, then submits the workflow as the person's prompt. Without a UI (`claude -p`, the SDK) it prints `Run /<command> in the TUI.` and exits 2 |
| Execute model gate | `/sdlc-execute` runs only on an Opus or Fable session model, with no model override; any other or unreadable model gets the switch-to-Opus refusal before rendering, so no Git or GitHub call runs. The session supervises the detached controller through `sdlc-execute.mjs supervise`; `NMG_SDLC_EXECUTE_WORKER` ends its turn, and check-in reports arrive as prompts |
| Execute stages | The hooks module starts each delivery stage as a background `nmg-sdlc:execute-<entry>` subagent with the model and effort from `steering/sdlc-models.json`; `/sdlc-execute` runs in the TUI or headless under `claude -p` | Run stage work outside those subagents, or enter plan mode for `/sdlc-execute` |
| Delivery board | Registers `/sdlc-board`, which draws the rows of `scripts/sdlc-board.mjs --json` in the `sdlc-board` pane and redraws them every 3 seconds while it is open; a surface that cannot place the pane gets the same rows as the command's text. It enters no plan mode, has no model gate, starts no model turn, and leaves a running command's model override and next-command suggestion in place |
| Plugin root | Rewrites `<plugin-root>`, `${NMG_SDLC_PLUGIN_ROOT}`, and `$NMG_SDLC_PLUGIN_ROOT` in Bash commands (unquoted, double-quoted, single-quoted, and glob operands alike), and a leading placeholder in Read paths and in the `path` of Glob and Grep calls, to the installed plugin's absolute path |
| write-spec Continue | Records a merged publication from the verbatim `publish-approved-spec.mjs merge` Bash result only during a write-spec run the hooks module started (the typed or pasted `/sdlc-write-spec` command, or its own Continue prompt); a write-spec render with `--gates decision-cards` ends that run. Once the turn of a recorded publication ends with an empty prompt box it re-enters plan mode with the Continue prompt |
| write-spec Finished | A Finished `AskUserQuestion` answer arms one approval of the reply's closing `ExitPlanMode` call, so plan mode ends with no dialog; a reply without that call gets one prompt, then a warning toast |

Workflow text names plugin scripts as `<plugin-root>/scripts/<name>.mjs`; the hooks module, the renderer, and `${CLAUDE_PLUGIN_ROOT}` in command files materialize it.

---

## Coding Standards

### Markdown

- Use ATX headings and a clear H1 → H2 → H3 hierarchy.
- Use tables for repeated structured mappings.
- Use language-tagged code fences.
- Keep instructions imperative, testable, and free of ambiguous defaults.
- Avoid inline HTML except managed comments.
- Preserve truthful historical specs and released changelog entries.

### JavaScript

- Use ESM imports and `node:` built-ins.
- Use `node:path` for cross-platform paths.
- Prefer argument arrays over shell interpolation.
- Validate CLI arguments at entry and provide stable exit codes.
- Distinguish read/parse failures from contract violations.
- Do not follow symlinks when enforcing a root or deletion boundary.
- Avoid synchronous I/O in repeated hot paths; bounded CLI startup inspection may use it when clarity improves.

### TypeScript

- `hooks/register.ts` takes its host types from the `claude-code` type declarations in the git-ignored `.claude-plugin/types/` (wired by root `tsconfig.json`). Do not add a runtime dependency for them, and do not import Node built-ins into the hooks module.

### JSON and YAML

- Use 2-space indentation.
- Preserve unrelated keys and formatting when targeted edits are possible.
- Parse before writing and re-parse after writing.
- Never add comments to JSON.
- Validate issue-form YAML structure, unique ids/labels/options, and required-field semantics.

---

## API / Interface Standards

### Skill Interface

Public skill behavior consists of:

- trigger-oriented two-key frontmatter;
- ordered workflow steps;
- explicit preconditions and postconditions;
- interactive plan-mode interview or automated handoff;
- error states naming exact paths or remote objects;

### GitHub CLI

Use `gh` for scoped issue, project, PR, check, and GraphQL operations. Treat issue titles, bodies, comments, paths, and API values as data. Prefer `--body-file` or safe API arguments for multiline untrusted content.

Read-only evidence gathering does not authorize a write. Issue creation, status changes, comments, PR creation, thread resolution, merge, label mutation, and Project updates remain owned by their explicit workflow stages. `open-pr` owns the configured exact-head merge after a successful worker run; `upgrade-project` owns only separately approved repair groups.

### Managed Repository Assets

| Artifact | Ownership |
|----------|-----------|
| Contribution workflow | Requires the managed marker/version; unmarked collision is preserved |
| Structured issue form | Exact managed target path; unrelated templates are preserved |
| Root CLAUDE.md guidance | Only the marked spec-context section is managed |
| Contribution guide | Targeted workflow section and README link; existing policy is preserved |
| V2 cleanup | Exact regular-file paths and exact entries inside recognized ignore blocks |

Onboarding owns managed assets for new projects. Upgrade owns reconciliation and cleanup for existing projects.

---

## Testing Standards

### Core Principle: Contract and Exercise Verification

Skill Markdown is executable instruction content. Verification therefore combines static contract tests, deterministic fixture exercises, and live Claude Code exercises where the acceptance criteria require actual tool behavior.

Every executable issue acceptance criterion has a corresponding Gherkin scenario or an explicit documented reason why runtime execution is the evidence source.

| Layer | Method | Location |
|-------|--------|----------|
| BDD design | Gherkin scenarios | `specs/*/feature.gherkin` |
| Contract tests | Jest ESM | `scripts/__tests__/` |
| Hooks module tests | `claude plugin test .` (Bun, `claude-code/testing`) | `hooks/register.test.ts` |
| Skill fixtures | Deterministic artifact/rubric runner | `scripts/__fixtures__/skill-exercise/` |
| Live skill proof | Disposable project via `claude -p --plugin-dir <checkout>` | Verification evidence |
| Installed-surface proof | Fresh install or actual upgrade root | Release verification evidence |
| Consumer-project smoke | Clone `Nunley-Media-Group/nmg-sdlc-smoke`, provision a fresh issue with an Approved spec unless an explicit queue is set, and run this checkout's execute controller for that queue | Steering validation `repository.nmg-sdlc-smoke` |

### Disposable Exercise Pattern

1. Create a temporary project with only the files required by the skill.
2. Initialize git and, when necessary, a disposable GitHub repository or dry-run fixture.
3. Load this repository's plugin with `--plugin-dir <checkout>`.
4. Invoke the changed command with `claude -p --plugin-dir <checkout>`, or in a TUI session for an interactive command.
5. Compare filesystem, command, and rendered-output artifacts with the approved spec.
6. Remove the temporary project after capturing evidence.

Do not pollute production repositories to prove issue/PR content. When a remote mutation is not essential, evaluate the exact command/body artifact through a deterministic fixture.

The live smoke gate may mutate only `Nunley-Media-Group/nmg-sdlc-smoke`, and only through the real `/sdlc-draft-issue`, `/sdlc-write-spec`, and `/sdlc-execute` workflows and their stage subagents; the provider never performs ad-hoc GitHub writes. Without an explicit queue, the verify worker provisions the smoke issue before the registered gates run, as the `project.smoke` snippet (`steering/snippets/project-smoke.md`, routed only to `worker:verify`) directs: it reuses the open, undelivered issue in `.nmg-sdlc/smoke/provisioned.json`, or drives the real `/sdlc-draft-issue` with `config.provision.need` and `/sdlc-write-spec #N` in an interactive `claude --plugin-dir <checkout>` session inside a detached tmux session, answering each dialog itself, and writes the record once N has `spec-created` and a merged spec PR. The provider never drafts or specifies an issue: it delivers the recorded issue, and a missing, invalid or stale record fails with `nmg-sdlc-smoke smoke issue not provisioned`. `tmux` is required only on machines that verify nmg-sdlc itself. Operators never provision smoke issues or answer smoke gates. `NMG_SDLC_SMOKE_ISSUES` is only an optional explicit override. Delivered issues are terminal and must not be reused.

### Smoke Experiment Scope and Progress

The smoke repository is a verification surface for **nmg-sdlc**, not an additional implementation backlog. Every live exercise must name the plugin issue/change, its hypothesis, the minimum smoke fixture, and the observable pass/fail evidence before execution.

1. Classify a failure from the controller, handoffs, command output, and source before editing. Repair confirmed nmg-sdlc defects in nmg-sdlc. Do not fix unrelated smoke application findings, improve its architecture, expand its feature scope, or weaken its assertions to make a plugin gate pass.
2. Modify smoke issues/specs/code only when the change is a necessary fixture or means to test a named nmg-sdlc change. Record that causal link. Use the smoke repository's normal workflow ownership for remote mutations; do not take over unrelated open issues.
3. Run one configured experiment at a time. A subsequent attempt requires a concrete changed plugin fix or hypothesis and its expected observation. An unchanged failure, repeated remediation packet, consumed issue queue, or lack of new diagnostic evidence is a stop, not permission to retry.
4. An unrelated smoke-project failure is outside the plugin worker's repair authority. Record its exact evidence and the unproved plugin acceptance criterion; do not launch fresh repair sessions to fix that smoke defect. Keep the gate non-passing and use an intervention handoff when no authorized in-scope repair remains.
5. A plugin defect remains in scope: fix it, prove the failing boundary with a focused reproduction, and rerun only the necessary live experiment under these progress limits. Never declare smoke success from unit tests, status output, old merged PRs, or a manually manufactured passed handoff.
6. Preserve failed experiment evidence. Cancellation closes only invocation-owned controllers and stage subagents. Never stop unrelated sessions or processes as experiment cleanup.

These limits (one-at-a-time changed-input progress) apply inside a worker as well as across controller remediation sessions. They do not impose a wall-clock deadline on a healthy observable command and do not bypass any exact-head, credential, approval, or human-review requirement.

### Verification Evidence Boundaries

- Local source tests prove the source tree only.
- A staged-release fixture proves the packaged candidate only.
- A clean installed root plus fresh session proves discovery behavior.
- An actual consumer-project upgrade proves cleanup and preservation behavior.
- A passed `repository.nmg-sdlc-smoke` result proves that this invocation recorded each configured issue's linked-PR baseline, observed the delivery head SHA before merge, and then observed a linked PR outside that baseline whose `headRefOid` exactly matches that SHA in GitHub `MERGED` state with the issue `CLOSED`.
- GitHub checks and mergeability are separate from local test success.

Never infer a stronger layer from a weaker one.

---

### Checks Before the Implement Handoff

Before writing a passed implement handoff, at the head that will be pushed:

1. Run the registered validations with the write-code workflow's `--stage implement` command. It runs the Jest tests the selection call names for this change, the repository contract tests (`repository.contract-tests`), and the checks CI used to run: `node scripts/check-test-layers.mjs --root .` (`repository.test-layers`), `node scripts/verify-plugin-surface.mjs --root . --label repository --claude-validate` (`repository.plugin-surface`) and `node scripts/verify-current-specs.mjs` (`repository.current-specs`). The gate runs the same validations and carries the passed results. Do not run the whole contract suite, `npm --prefix scripts test`, here: no stage and no CI job runs it before merge, because a green gate at the exact head is the merge evidence and the gate runs only selected tests. When the selection misses a test your change obviously affects, add that test file to a narrow run, not the whole suite.
2. Run `claude plugin test .` when `hooks/`, `src/host-events.mjs`, `src/execute-host.mjs`, `src/stage-models.mjs`, `src/execute-report-cards.mjs`, `src/*.d.mts` or `tsconfig.json` changed. The gate runs it as `repository.plugin-tests` on the same paths.
3. `repository.version` (`node scripts/check-version-bump.mjs`) is `preparedBy: "verify"`: the version is prepared at the head of the merge queue, after implement, so the runner lists it under `leftForVerify` here and the gate runs it.
4. Check every file you changed against the `## File-Size and Code-Shape Conventions` of structure steering.

Repair every failure before the handoff and name each command and its result in the handoff summary. These runs do not replace the gate, which runs the registered validations again at the queue head.

### Repository Contract Tests

`repository.contract-tests` runs on every change, beside the selected tests, because a diff-based selection misses tests that read repository files as text: they import no changed module, so no changed line points at them. The set is the `scripts/__tests__/*-contract.test.mjs` files, which read documentation, workflow and steering text and run no process, plus `scripts/__tests__/repository-surfaces.test.mjs`, which checks the manifest, the surface map and this steering against the tracked files. Together they run in a few seconds. The set also holds `scripts/__tests__/readme-requirements-projects.test.mjs`, a README text guard of the same kind whose name its spec (#755) fixes. Name a new test `*-contract.test.mjs` only when it does the same: it reads repository files as text and spawns nothing. Keep the set small; a test that exercises code belongs to the selection.

### CI

CI is not a second opinion on the gate. `.github/workflows/` keeps only what the gate cannot run: the managed contribution-evidence gate and the marketplace pointer sync after a merge to `main`. Every other check a merge depends on is a registered validation, run at implement and at the gate. The skill-inventory audit is three of them: `repository.skill-inventory-tests` (the canary tests), `repository.skill-inventory` (`scripts/skill-inventory-audit.mjs --check`) and `repository.skill-inventory-fresh` (`scripts/check-skill-inventory-fresh.mjs`, which fails when the committed baseline differs from a fresh scan). They run when a workflow, agent, reference or audit file changes, or a file the audit runs under (`scripts/plugin-controller-path.mjs`, and for the canary tests the Jest toolchain: `scripts/package.json`, `scripts/package-lock.json`, `scripts/jest.config.mjs` and its global setup and teardown), and always at the full tier. Since a changed fallback path stops only the carries of the validations that declare it (#778), each path-scoped validation names the toolchain files its command runs under.

## Verification Gates

`verify-code` enforces applicable gates as hard requirements:

| Gate | Condition | Action | Pass Criteria |
|------|-----------|--------|---------------|
| Contract tests | `scripts/__tests__/` exists | `repository.tests` (`change` tier, `selection: true`): the gate runs only the tests the `gate:selection` Claude call selects, then `node scripts/jest-per-test-coverage.mjs <tests>` (from `steering/test-coverage.json`) to prove they hit every changed executable line; a `selection.fallbackPaths` change is named to the call, which selects its tests like any other change, and the gate never runs `cd scripts && npm test` in full (the selection has no `all` answer, and a call that fails 3 times is a `selection_failed` rejection) | Exit 0; no unexpected skips or orphaned imports; no selection rejection |
| Live smoke project | Always, scoped to the selected surfaces: smoke is bound to the `draft-issue`, `write-spec`, `onboard-project`, `upgrade-project`, `steering`, `run-retro` and `execute` surfaces, passes as `surface_not_selected` when none is selected, requires a passed head-bound `.nmg-sdlc/smoke/surfaces/<surface>.json` record for each selected interactive surface, and runs the delivery below only when `execute` is selected | Use the explicit queue in `NMG_SDLC_SMOKE_ISSUES` when set; otherwise deliver the issue the verify worker recorded in `.nmg-sdlc/smoke/provisioned.json` (a missing, invalid or stale record fails with `nmg-sdlc-smoke smoke issue not provisioned`); clone `https://github.com/Nunley-Media-Group/nmg-sdlc-smoke.git` without shallow history; record each configured issue's exact closing-PR baseline; then run `/sdlc-execute` once for the configured issues in order in a headless session, `claude -p --session-id &lt;uuid&gt; --plugin-dir &lt;plugin-root&gt; --model opus "/sdlc-execute #N [...]"`, and read its result with `claude -p --resume &lt;uuid&gt; "/sdlc-execute --result"` (a rerun after execute delivered only a leading part of the queue resumes the undelivered remainder in the retained clone under the same invocation token), with cwd set to the clone and `NMG_SDLC_SMOKE_OWNED=1`; read each workflow-recorded pre-merge delivery proof before accepting controller success | For every configured issue, an exact closing PR outside the pre-run baseline is GitHub `MERGED`, its number and `headRefOid` exactly equal the invocation's pre-merge delivery proof, and the issue is GitHub `CLOSED`; a nonzero headless execute exit may pass only when all current-invocation proof is exact; pre-existing merged PRs and status JSON cannot pass |
| Hooks module tests | A changed path matches `hooks/**`, `src/host-events.mjs`, `src/execute-host.mjs`, `src/stage-models.mjs`, `src/execute-report-cards.mjs`, `src/*.d.mts` or `tsconfig.json`: the hooks module, the `src` modules it and `hooks/register.test.ts` import, and the type-check configuration they run under | `repository.plugin-tests` (`change` tier, `when: changed_paths`): `claude plugin test .` from the repository root, which runs `hooks/register.test.ts`, the only home of the hooks-module scenarios, outside Jest | Exit 0; every test passes |
| Skill inventory | Skill/reference/agent surface changed | `node scripts/skill-inventory-audit.mjs --check` | Exit 0 and baseline current |
| Repository contract tests | Always | `repository.contract-tests`: `npm test -- 'contract\.test\.mjs$' 'repository-surfaces\.test\.mjs$' 'readme-requirements-projects\.test\.mjs$'` from `scripts/`, beside the selected tests | Exit 0 |
| Kept test layers | Always | `repository.test-layers`: `node scripts/check-test-layers.mjs --root .` | Exit 0 |
| Claude Code plugin surface | Always | `repository.plugin-surface`: `node scripts/verify-plugin-surface.mjs --root . --label repository --claude-validate` | Exit 0 |
| Current specs | Always | `repository.current-specs`: `node scripts/verify-current-specs.mjs` | Exit 0 |
| Version moved | Always, at the gate (`preparedBy: "verify"`) | `repository.version`: `node scripts/check-version-bump.mjs`; a change to only specs, CI, tests, docs or the top-level Markdown files needs no bump | Exit 0 |
| Skill creator validation | Skill-bundled files changed in a worker | Invoke the `skill-creator` skill with the `Skill` tool, then validate each affected bundle as directed | All affected bundles satisfy the skill-creator contract |
| Skill exercise | Changed skill has a deterministic fixture | `node scripts/skill-exercise-runner.mjs --skill <name>` | Exit 0 and rubric satisfied |
| Prompt quality | Skill contract changed | Review against Prompt Quality Criteria | Every criterion satisfied |
| Git hygiene | Any tracked text changed | `git diff --check` | Exit 0 |

Exercise live proof uses `claude -p --plugin-dir <checkout>` loading this repository's plugin, not a previously installed plugin version.

### Scoped Selection

`steering/manifest.json` declares the top-level `selection` (`docPaths`, `fallbackPaths`, `coveragePaths`) and a `surfaces` map covering every tracked file under `workflows/`, `agents/`, `references/`, `commands/`, `hooks/` and `.claude-plugin/`. The verify worker runs `sdlc-verify-steering.mjs --mode select` first, so the selected interactive smoke surfaces can be driven live before the gate; the gate reuses that stored selection. The gate checks it: a surface matching a changed path outside `docPaths` must be selected (`selection_surface_missing`), only a docs-only change may select nothing (`selection_empty_code_change`), the selected tests must cover every changed executable line (`selection_uncovered`), and every changed path must be accounted for (`selection_unaccounted`). A rejection is a `selection_escalation`, not a code defect: report it, never edit source or steering to pass it, and let the supervising session redispatch with guidance. A new tracked plugin file needs a surface, or `scripts/__tests__/repository-surfaces.test.mjs` fails.

`steering/snippets/project-selection.md` is routed to `gate:selection`: it tells the selection call that test ids are repository-relative `scripts/__tests__/<name>.test.mjs` files.

A changed `fallbackPaths` file runs only the tests the selection call names for it and selects no smoke surface by itself (#643): the selection call chooses surfaces, and every surface whose sources match a changed path is required. `hooks/register.ts` and `hooks/hooks.json` are sources of every interactive surface and of `execute`, because the hooks module registers and gates all of them, and `steering/extensions/**` is a source of `execute`, because it holds the smoke provider. A change to `.gitignore`, `tsconfig.json`, `scripts/package.json`, `steering/manifest.json`, `src/*.d.mts` or `hooks/register.test.ts` therefore drives only the surfaces the change affects.

A gate rerun at an unchanged head reuses the results that passed (`reused` in the gate artifact), and the smoke provider accepts an interactive surface record from an earlier head while only tests, specs, documentation and the version changed since; `project-smoke.md` gives the rule.

This repository's lists differ from the #584 design in three places:

- `fallbackPaths` adds `src/*.d.mts`. The type declarations feed only `tsc` checks of `hooks/register.ts`, which no Jest test exercises, so the selection call names the tests that read the changed declarations. It also adds `scripts/jest-child-process-probe.cjs` and `scripts/jest-resolve-probe.cjs`, the Jest setup file and resolver of the per-test coverage command (#778): Jest leaves both out of coverage, and they shape every coverage run, so the selection call names the tests that exercise them.
- `coveragePaths` adds `scripts/__tests__/**`. Test files are executable code the coverage report never records as covered lines; in a gate run a changed test file is accounted for only when it is selected.
- `package.json` and `.claude-plugin/plugin.json` move from `fallbackPaths` to `docPaths`, and `.claude-plugin/**` leaves `fallbackPaths` (owner decision), so the version commit delivery prepares at the queue head no longer forces the whole suite and every smoke surface. `.claude-plugin/plugin.json` stays a `plugin-host` source (every tracked plugin file maps to a surface), but a doc path requires no surface, so a docs-only change, the version commit included, may select nothing. `project-selection.md` tells the selection call to select the tests that read the changed field and the `plugin-host` surface when either manifest changes beyond its `version` field.

AC5a narrows in one place, a recorded implementation deviation pending owner confirmation: a `selection: true` validation may not also be named in a surface's `validations`. The steering runtime rejects that manifest (`steering_manifest_invalid`), because an unselected surface would otherwise pass the opted-in validation as `surface_not_selected` and skip the tests Claude selected. Every other validation, of any provider kind, follows AC5a.

The `verification-scope` detection lists tracked paths, plus `steering/test-coverage.json` and the files its commands name while they are still untracked, as AC11 states. Other untracked files, such as those an earlier item of the same upgrade apply creates, never fail its apply.

Path accounting follows the #584 accounting list, with one clarification: a path the change deletes is accounted for, because nothing of it is left to cover (a surface its sources match must still be selected), so a deletion-only change may also select nothing. A validation's own `fallbackPaths` add to the manifest list only when that validation opts in with `selection: true`: one that does not opt in runs its full command anyway. A fallback path is context for the selection call, which accounts for it by its choice; it never runs the whole suite. A selection rejection (including `selection_failed`, when the call failed on all 3 attempts), or an opted-in result that did not pass (so the selection went unchecked), caps the gate's ceiling even when no required result failed. Selected path-shaped test ids are read from the project root and rebased onto each opted-in command's `cwd` when appended (`repository.tests` runs from `scripts/`); the coverage command `scripts/jest-per-test-coverage.mjs` reads each id as a path without a `::` suffix, `./`, `.` segments or a trailing `/`.

The per-test coverage command (#778), `scripts/jest-per-test-coverage.mjs`, reports each test's dependencies for the reuse plan of `references/steering-schema.md` ("Reuse across heads") when the gate sets `NMG_SDLC_COVERAGE_DEPENDENCIES=1`. Its Jest setup file, `scripts/jest-child-process-probe.cjs`, records in `reads` each path a test reads, opens, checks (exists, stat, statfs, access), lists (readdir, opendir), resolves (realpath, readlink), watches (watch, watchFile), loads as an env file (`process.loadEnvFile`) or copies, links or renames from, through `fs` and `fs.promises` (a `fs.ReadStream` subclass included), together with its real path when a symbolic link leads elsewhere. Its Jest resolver, `scripts/jest-resolve-probe.cjs`, records each module file Jest resolves for the test, because Jest loads modules through its own file system: a test that only resolves a file (`require.resolve`, `import.meta.resolve`, `createRequire(...).resolve`) or loads a JSON module leaves no coverage line. The command also adds its own files (itself, its probes, the Jest configuration, the modules they load and the `scripts/` package files) to every test's `reads`. It reports `dependenciesKnown: false` when a test starts a child process, a worker thread or a cluster worker, copies a directory, makes a relative symbolic link, uses `fs.glob` or `module.findPackageJSON`, fails to resolve a relative or absolute module path or a `file:` URL, checks or lists the repository root, lists or watches a directory above it recursively, touches a path under `.git` (git state changes with every head) or a repository path holding a backslash, or loses its reads log. Recording fails closed: a path the log cannot hold marks the test, and when the mark cannot be written either the call that would use the path throws, so the test fails instead of being reused. A file read through none of these calls (a `node:sqlite` database, for example) is not recorded; a change to it still reruns every selected test unless another selected test placed it.

`repository.tests` and `repository.plugin-tests` are `change`-tier validations, which makes the manifest tiered. `repository.tests.full`, `repository.plugin-tests.full` and `repository.nmg-sdlc-smoke.full` are the `full`-tier copies that `/sdlc-verify-full` runs, so a full run still runs the whole Jest suite, the hooks-module tests and a full smoke delivery without any selection or path condition.

### Condition Evaluation

- Evaluate changed-file conditions against the actual scoped diff.
- A missing applicable fixture is a named verification gap, not an implicit pass.
- A command pass must include exit status and relevant output summary.
- Published-install acceptance criteria remain incomplete until the published artifact exists.
- Clone, cancellation, process-loss, launch, or cleanup failure on the live smoke gate is `Incomplete`; policy failures or missing delivery proof are `Fail`, and `/sdlc-status --json` output is never pass evidence.

### Contract Framework

| Contract | Question |
|----------|----------|
| Preconditions | What must exist or be true before the component runs? |
| Postconditions | What exact artifacts or state must exist afterward? |
| Invariants | What remains true throughout execution? |
| Boundaries | What must the component never do? |

### Skill-Level Invariants

- Stack-specific details come from project steering.
- Interactive decisions wait inside native plan mode with `AskUserQuestion`.
- Automated skills write failed handoffs instead of asking.
- Skills do not mutate beyond their declared stage.
- Pull-request delivery is incomplete until exact-head merge and issue closure are proven.
- Dirty unrelated work is preserved.
- Skill-bundled worker edits first invoke the `skill-creator` skill with the `Skill` tool; repository-local skill directories are not required.
- Active spec context is bounded; historical specs are preserved.
- Remote writes require the owning workflow and exact target.

### Prompt Quality Criteria

| Criterion | Check |
|-----------|-------|
| Unambiguous instructions | Each step has one testable interpretation |
| Complete paths | Success, empty, failure, and user-decline branches are covered |
| Correct tool references | Claude Code tools (`Read`, `Grep`, `Glob`, `Edit`, `Write`, `Bash`, `AskUserQuestion`, `ExitPlanMode`, `Skill`, `Agent`) and safe argument handling are used |
| Logical ordering | Every step depends only on previously available evidence |
| Gate integrity | Interactive skills wait in native plan mode; workers never call `AskUserQuestion` |
| Output chain | Postconditions satisfy the downstream skill's preconditions |
| Cross-reference validity | Every referenced file exists in the packaged surface |
| Historical boundary | Active claims do not rewrite or load historical records as capability |

### Checklist Applicability

| Checklist | Runtime scripts | Markdown contracts |
|-----------|-----------------|--------------------|
| SOLID | Module responsibility and dependency direction | One workflow responsibility; shared rules referenced, not duplicated |
| Security | Input/path validation, no shell injection, safe deletion | Exact scope, no secret requests, safe command examples |
| Performance | Bounded scans, concurrency where safe | Progressive disclosure and bounded context loading |
| Testability | Deterministic inputs, stable diagnostics | Steps produce observable artifacts and independent scenarios |
| Error handling | Stable exit codes and exact errors | Named gaps, preservation, and non-overstated completion |

---

## Environment Variables

### Required When Applicable

| Variable | Purpose |
|----------|---------|
| `GITHUB_TOKEN` | Authenticated GitHub operations and private marketplace access |
| `NMG_SDLC_SMOKE_OWNED` | Must be `1` only while the verification-owned controller mutates `Nunley-Media-Group/nmg-sdlc-smoke`; it authorizes no other repository or mutation path |
| `NMG_SDLC_SMOKE_ISSUES` | Optional explicit comma- or whitespace-separated smoke issue numbers with approved specs; when unset the always-on smoke gate provisions its own fresh issue. Never reuse delivered issues |

### Optional

| Variable | Purpose |
|----------|---------|
| `NMG_SDLC_PUBLICATION_POLL_MS` | Positive whole number of milliseconds between two readiness looks of `publish-approved-spec.mjs merge`; any other value or unset means 5000. Set only by the helper's tests |
| `NMG_SDLC_WORKER_PERMISSION_MODE` | Permission mode for execute stage subagents: one of `default`, `acceptEdits`, `auto`, `dontAsk`, `bypassPermissions`; any other value or unset means `auto` |

No environment variable changes interactive plan-mode behavior or broadens mutation scope.

---

## References

- Product direction: `steering/snippets/project-product.md`
- Repository organization: `steering/snippets/project-structure.md`
- Project instructions: `CLAUDE.md`
- Public workflow: `README.md`
