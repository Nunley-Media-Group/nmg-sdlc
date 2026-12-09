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
/sdlc-execute → scripts/sdlc-execute.mjs (headless controller, one per issue)
        │
        ├── start and deliver: scripts
        ├── implement and review: `claude -p` workers (agents/spec-implementer.md, agents/architecture-reviewer.md)
        ├── <git-common-dir>/nmg-sdlc/: run records, stop reports, merge lock, ledger, test map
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
| Delivery controller | `scripts/sdlc-execute.mjs` | A plain Node process, one per issue; its implement and review workers are `claude -p` sessions; no hooks module or host session needed |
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

`VERSION` is the single version source. Issue branches never change it: `scripts/sdlc-release.mjs` synchronizes the stack-specific files declared below when it cuts a release (#822).

| File | Path | Notes |
|------|------|-------|
| `VERSION` | file text | Source of truth |
| `package.json` | `version` | Node package metadata version |
| `.claude-plugin/plugin.json` | `version` | Claude Code plugin manifest version |

Never pin a live version number in this snippet. The release keeps `VERSION` and every declared stack-specific mirror synchronized.

### Version Bump Classification

Each delivery adds a changelog fragment, `changes/<N>.md`: bullets that end with the exact citation `(#N)` (a single trailing period is allowed), with an optional first line `<!-- kind: major|minor|patch -->`. Without that line the kind comes from the issue's labels:

| Label | Bump Type | Description |
|-------|-----------|-------------|
| `breaking` | major | Breaking change; write migration notes in the fragment |
| `bug` | patch | Backwards-compatible defect fix |
| anything else | minor | Backwards-compatible capability |

`node scripts/sdlc-release.mjs [--dry-run] [--push]` assembles every fragment into a new `CHANGELOG.md` section (`Changed (BREAKING)`, `Added`, `Fixed`), bumps by the highest kind, updates `VERSION` and the mirrors, removes the fragments, and commits `chore: release vX.Y.Z` with a tag. Only that commit changes `VERSION` or `CHANGELOG.md`; the contribution gate refuses either in any other pull request.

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

Each agent body is the system prompt of a controller worker. `scripts/sdlc-execute.mjs` passes it to `claude -p` with the model and effort that `steering/sdlc-models.json` sets for that role, so the worker's model and effort come from that file, not from the agent file.

| File | Worker | Model entry |
|------|--------|-------------|
| `agents/spec-implementer.md` | implement, and every repair (the same session resumed) | `implement`, `repair` |
| `agents/architecture-reviewer.md` | review, and its one re-check | `review`, otherwise `verify` |

Start and deliver are scripts (`scripts/start-issue.mjs` and the controller's own deliver step), so they have no agent file.

### Plugin Manifest

| Aspect | Standard |
|--------|----------|
| Location | `.claude-plugin/plugin.json` with `name: "nmg-sdlc"` |
| Marketplace | Listed in the separate `Nunley-Media-Group/nmg-plugins` marketplace repository; this repository ships no `marketplace.json` |
| Hooks | `hooks/hooks.json` declares the single hooks module `./register.ts` |
| Commands | `commands/*.md` are the four file-backed automated commands (`/sdlc-status`, `/sdlc-verify-code`, `/sdlc-open-pr`, `/sdlc-verify-full`), generated by `renderAutomatedCommandMarkdown`; never hand-edit them; interactive commands, `/sdlc-execute` and `/sdlc-board` are registered by the hooks module, never as command files |
| Workflows | package-root `workflows/` is bundled workflow files the renderer and execute helper read; do not keep a `skills/` directory |
| Agents | package-root `agents/*.md`, discovered as plugin subagents |
| Version | Semver synchronized with `VERSION` by `scripts/sdlc-release.mjs` in `package.json` and `.claude-plugin/plugin.json` |
| Validation | `node scripts/verify-plugin-surface.mjs --root . --label repository` |

Do not add an `omp` key to `package.json` or restore `src/extension.ts`.

### Hooks Module

`hooks/register.ts` is the only code Claude Code loads in-process. It imports no Node built-ins: shared classification lives in `src/host-events.mjs`, and Node work (prompt rendering through `scripts/sdlc-render-prompt.mjs`) runs as a child process.

| Responsibility | Behavior |
|----------------|----------|
| Interactive commands | Registers the six interactive `/sdlc-*` commands; running one renders its workflow, runs builtin `/plan`, then submits the workflow as the person's prompt. Without a UI (`claude -p`, the SDK) it prints `Run /<command> in the TUI.` and exits 2 |
| Execute | Registers `/sdlc-execute`, which renders its workflow and submits it without plan mode; the workflow starts the headless controller in the background and reports its result. There is no model gate and no supervision: the controller makes every routine decision |
| write-spec one-file answer | `/sdlc-write-spec #N` for a `bug`, `small` or `size:small` issue answers with the command to run (`/sdlc-execute #N`) and enters no plan mode, from `publish-approved-spec.mjs spec-shape N` (#824) |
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
| Consumer-project smoke | `node scripts/smoke-headless.mjs --repository Nunley-Media-Group/nmg-sdlc-smoke`: a disposable clone, a new `small` fixture issue, and one headless controller delivery | Full-tier validation `repository.headless-smoke.full` |

### Disposable Exercise Pattern

1. Create a temporary project with only the files required by the skill.
2. Initialize git and, when necessary, a disposable GitHub repository or dry-run fixture.
3. Load this repository's plugin with `--plugin-dir <checkout>`.
4. Invoke the changed command with `claude -p --plugin-dir <checkout>`, or in a TUI session for an interactive command.
5. Compare filesystem, command, and rendered-output artifacts with the approved spec.
6. Remove the temporary project after capturing evidence.

Do not pollute production repositories to prove issue/PR content. When a remote mutation is not essential, evaluate the exact command/body artifact through a deterministic fixture.

The headless smoke may mutate only `Nunley-Media-Group/nmg-sdlc-smoke`: it files one `small` fixture issue there (so its spec is one file written on the implementation branch) and delivers it with `node scripts/sdlc-execute.mjs #N` from this checkout, with no hooks module and no host session. It passes when the controller exits 0, the pull request is merged, the issue is closed, and the run record and the time ledger record the delivery. `--issue N` delivers an existing fixture issue instead. Delivered issues are terminal and must not be reused.

### Smoke Experiment Scope and Progress

The smoke repository is a verification surface for **nmg-sdlc**, not an additional implementation backlog. Every live exercise must name the plugin issue/change, its hypothesis, the minimum smoke fixture, and the observable pass/fail evidence before execution.

1. Classify a failure from the controller, handoffs, command output, and source before editing. Repair confirmed nmg-sdlc defects in nmg-sdlc. Do not fix unrelated smoke application findings, improve its architecture, expand its feature scope, or weaken its assertions to make a plugin gate pass.
2. Modify smoke issues/specs/code only when the change is a necessary fixture or means to test a named nmg-sdlc change. Record that causal link. Use the smoke repository's normal workflow ownership for remote mutations; do not take over unrelated open issues.
3. Run one configured experiment at a time. A subsequent attempt requires a concrete changed plugin fix or hypothesis and its expected observation. An unchanged failure, repeated remediation packet, consumed issue queue, or lack of new diagnostic evidence is a stop, not permission to retry.
4. An unrelated smoke-project failure is outside the plugin worker's repair authority. Record its exact evidence and the unproved plugin acceptance criterion; do not launch fresh repair sessions to fix that smoke defect. Keep the gate non-passing and use an intervention handoff when no authorized in-scope repair remains.
5. A plugin defect remains in scope: fix it, prove the failing boundary with a focused reproduction, and rerun only the necessary live experiment under these progress limits. Never declare smoke success from unit tests, status output, old merged PRs, or a manually manufactured passed handoff.
6. Preserve failed experiment evidence. Cancellation closes only invocation-owned controllers and their workers. Never stop unrelated sessions or processes as experiment cleanup.

These limits (one-at-a-time changed-input progress) apply inside a worker as well as across controller remediation sessions. They do not impose a wall-clock deadline on a healthy observable command and do not bypass any exact-head, credential, approval, or human-review requirement.

### Verification Evidence Boundaries

- Local source tests prove the source tree only.
- A staged-release fixture proves the packaged candidate only.
- A clean installed root plus fresh session proves discovery behavior.
- An actual consumer-project upgrade proves cleanup and preservation behavior.
- A passed `repository.headless-smoke.full` result proves that this checkout's controller delivered one fresh smoke issue end to end: its pull request is GitHub `MERGED`, the issue is `CLOSED`, and the run record and ledger name that delivery.
- GitHub checks and mergeability are separate from local test success.

Never infer a stronger layer from a weaker one.

---

### Checks Before the Implement Handoff

Before writing a passed implement handoff, at the head that will be pushed:

1. Run the registered validations with `sdlc-verify-steering.mjs --stage implement`. It runs the Jest tests the test map selects for this change (#820), the repository contract tests (`repository.contract-tests`), and the checks CI used to run: `node scripts/check-test-layers.mjs --root .` (`repository.test-layers`), `node scripts/verify-plugin-surface.mjs --root . --label repository --claude-validate` (`repository.plugin-surface`) and `node scripts/verify-current-specs.mjs` (`repository.current-specs`). The gate runs the same validations and reuses the tests whose dependencies are unchanged. Do not run the whole contract suite here: a green gate at the exact head is the merge evidence. When you add a source file, name the tests that prove it in the handoff, so the selection places the new file before any test runs.
2. Run `claude plugin test .` when `hooks/`, `src/host-events.mjs`, `src/execute-host.mjs`, `src/stage-models.mjs`, `src/*.d.mts` or `tsconfig.json` changed. The gate runs it as `repository.plugin-tests` on the same paths.
3. Add the changelog fragment `changes/<N>.md`. Never change `VERSION`, `package.json`'s version, `.claude-plugin/plugin.json`'s version or `CHANGELOG.md`: a release does.
4. Check every file you changed against the `## File-Size and Code-Shape Conventions` of structure steering.

Repair every failure before the handoff and name each command and its result in the handoff summary. These runs do not replace the gate, which runs the registered validations again at the head that merges.

### Repository Contract Tests

`repository.contract-tests` runs on every change, beside the selected tests, because a diff-based selection misses tests that read repository files as text: they import no changed module, so no changed line points at them. The set is the `scripts/__tests__/*-contract.test.mjs` files, which read documentation, workflow and steering text and run no process, plus `scripts/__tests__/repository-surfaces.test.mjs`, which checks the manifest, the surface map and this steering against the tracked files. Together they run in a few seconds. The set also holds `scripts/__tests__/readme-requirements-projects.test.mjs`, a README text guard of the same kind whose name its spec (#755) fixes. Name a new test `*-contract.test.mjs` only when it does the same: it reads repository files as text and spawns nothing. Keep the set small; a test that exercises code belongs to the selection.

### CI

CI is not a second opinion on the gate. `.github/workflows/` keeps only what the gate cannot run: the managed contribution-evidence gate and the marketplace pointer sync after a merge to `main`. Every other check a merge depends on is a registered validation, run at implement and at the gate. The skill-inventory audit is three of them: `repository.skill-inventory-tests` (the canary tests), `repository.skill-inventory` (`scripts/skill-inventory-audit.mjs --check`) and `repository.skill-inventory-fresh` (`scripts/check-skill-inventory-fresh.mjs`, which fails when the committed baseline differs from a fresh scan). They run when a workflow, agent, reference or audit file changes, or a file the audit runs under (`scripts/plugin-controller-path.mjs`, and for the canary tests the Jest toolchain: `scripts/package.json`, `scripts/package-lock.json`, `scripts/jest.config.mjs` and its global setup and teardown), and always at the full tier. Since a changed fallback path stops only the carries of the validations that declare it (#778), each path-scoped validation names the toolchain files its command runs under.

## Verification Gates

`verify-code` enforces applicable gates as hard requirements:

| Gate | Condition | Action | Pass Criteria |
|------|-----------|--------|---------------|
| Contract tests | `scripts/__tests__/` exists | `repository.tests` (`change` tier, `selection: true`): the gate runs the tests the test map selects (changed tests, tests that depend on a changed path, and tests placed for a new file before any test runs), then `node scripts/jest-per-test-coverage.mjs <tests>` (from `steering/test-coverage.json`), whose report updates the test map; a `selection.fallbackPaths` change, a missing map or an unmapped source file runs the whole suite | Exit 0; no unexpected skips or orphaned imports |
| Headless smoke | Full tier only (`/sdlc-verify-full`) | `repository.headless-smoke.full`: `node scripts/smoke-headless.mjs --repository Nunley-Media-Group/nmg-sdlc-smoke` | Exit 0: the fixture issue's pull request is merged, the issue closed, and the run record and ledger name the delivery |
| Hooks module tests | A changed path matches `hooks/**`, `src/host-events.mjs`, `src/execute-host.mjs`, `src/stage-models.mjs`, `src/*.d.mts` or `tsconfig.json`: the hooks module, the `src` modules it and `hooks/register.test.ts` import, and the type-check configuration they run under | `repository.plugin-tests` (`change` tier, `when: changed_paths`): `claude plugin test .` from the repository root, which runs `hooks/register.test.ts`, the only home of the hooks-module scenarios, outside Jest | Exit 0; every test passes |
| Skill inventory | Skill/reference/agent surface changed | `node scripts/skill-inventory-audit.mjs --check` | Exit 0 and baseline current |
| Repository contract tests | Always | `repository.contract-tests`: `npm test -- 'contract\.test\.mjs$' 'repository-surfaces\.test\.mjs$' 'readme-requirements-projects\.test\.mjs$'` from `scripts/`, beside the selected tests | Exit 0 |
| Kept test layers | Always | `repository.test-layers`: `node scripts/check-test-layers.mjs --root .` | Exit 0 |
| Claude Code plugin surface | Always | `repository.plugin-surface`: `node scripts/verify-plugin-surface.mjs --root . --label repository --claude-validate` | Exit 0 |
| Current specs | Always | `repository.current-specs`: `node scripts/verify-current-specs.mjs` | Exit 0 |
| Changelog fragment | Any pull request but a release | The contribution gate: `changes/<N>.md` present, and no change to `VERSION` or `CHANGELOG.md` | The gate passes |
| Skill creator validation | Skill-bundled files changed in a worker | Invoke the `skill-creator` skill with the `Skill` tool, then validate each affected bundle as directed | All affected bundles satisfy the skill-creator contract |
| Skill exercise | Changed skill has a deterministic fixture | `node scripts/skill-exercise-runner.mjs --skill <name>` | Exit 0 and rubric satisfied |
| Prompt quality | Skill contract changed | Review against Prompt Quality Criteria | Every criterion satisfied |
| Git hygiene | Any tracked text changed | `git diff --check` | Exit 0 |

Exercise live proof uses `claude -p --plugin-dir <checkout>` loading this repository's plugin, not a previously installed plugin version.

### Scoped Selection

`steering/manifest.json` declares the top-level `selection` (`docPaths`, `fallbackPaths`, `coveragePaths`) and a `surfaces` map covering every tracked file under `workflows/`, `agents/`, `references/`, `commands/`, `hooks/` and `.claude-plugin/`. A new tracked plugin file needs a surface, or `scripts/__tests__/repository-surfaces.test.mjs` fails. The selection is the test map's (#820), as `references/steering-schema.md` describes under Scoped Selection: no model call, and the same change always selects the same tests.

This repository's lists:

- `fallbackPaths` holds `hooks/**`, `tsconfig.json`, `.gitignore`, `steering/manifest.json`, the Jest package files (`scripts/package.json`, `scripts/package-lock.json`), `src/*.d.mts`, and the per-test coverage probes `scripts/jest-child-process-probe.cjs` and `scripts/jest-resolve-probe.cjs`: a change to any of them runs the whole suite.
- `coveragePaths` adds `scripts/__tests__/**`.
- `package.json` and `.claude-plugin/plugin.json` are `docPaths`, so a release commit selects no test.

The per-test coverage command (#778), `scripts/jest-per-test-coverage.mjs`, reports each test's `file`, `lines` and `reads`, which the gate writes to the test map. Its Jest setup file, `scripts/jest-child-process-probe.cjs`, records in `reads` each path a test reads, opens, checks, lists, resolves, watches or copies through `fs` and `fs.promises`; its Jest resolver, `scripts/jest-resolve-probe.cjs`, records each module file Jest resolves for the test. It reports `dependenciesKnown: false` when a test starts a child process, a worker thread or a cluster worker, or reaches files the probes cannot see; such a test is never reused.

`repository.tests` and `repository.plugin-tests` are `change`-tier validations, which makes the manifest tiered. `repository.tests.full`, `repository.plugin-tests.full` and `repository.headless-smoke.full` are the `full`-tier copies that `/sdlc-verify-full` runs: the whole Jest suite, the hooks-module tests and one headless smoke delivery.

### Condition Evaluation

- Evaluate changed-file conditions against the actual scoped diff.
- A missing applicable fixture is a named verification gap, not an implicit pass.
- A command pass must include exit status and relevant output summary.
- Published-install acceptance criteria remain incomplete until the published artifact exists.
- A smoke run that cannot clone, file its issue or start the controller is `Incomplete`; a controller stop or missing delivery proof is `Fail`, and `/sdlc-status --json` output is never pass evidence.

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

### Optional

| Variable | Purpose |
|----------|---------|
| `NMG_SDLC_PUBLICATION_POLL_MS` | Positive whole number of milliseconds between two readiness looks of `publish-approved-spec.mjs merge`; any other value or unset means 5000. Set only by the helper's tests |
| `NMG_SDLC_WORKER_PERMISSION_MODE` | Permission mode for the controller's `claude -p` workers: one of `default`, `acceptEdits`, `auto`, `dontAsk`, `bypassPermissions`; any other value or unset means `auto` |

No environment variable changes interactive plan-mode behavior or broadens mutation scope.

---

## References

- Product direction: `steering/snippets/project-product.md`
- Repository organization: `steering/snippets/project-structure.md`
- Project instructions: `CLAUDE.md`
- Public workflow: `README.md`
