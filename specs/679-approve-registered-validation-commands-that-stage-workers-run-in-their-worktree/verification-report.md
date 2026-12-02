# Verification Report: Approve registered validation commands that stage workers run in their worktree

**Date**: 2026-12-02
**Issue**: #679
**Reviewer**: Claude (nmg-sdlc verify worker, gate phase)
**Scope**: Implementation verification against spec
**Verification head**: 56e526d6d9faf4206b16e1f363ae9cc95bdff15c

---

## Executive Summary

| Category | Score (1-5) |
|----------|-------------|
| Spec Compliance | 5 |
| Architecture (SOLID) | 4 |
| Security | 4 |
| Performance | 4 |
| Testability | 3 |
| Error Handling | 5 |
| **Overall** | 4.2 |

### Implementation Status: Pass
**Total Issues**: 3 (all `info`; none blocking, major or minor remain)

The review of head `27d8640` found two minor findings (F1 Windows drive-letter worktrees, F2 CHANGELOG section) and three info notes. Implement repaired F1 and F2 inside the named files in `9362089`. Under `/sdlc-execute` a minor-only review is not repeated when the repair stays inside the findings' files, so this gate ran at the queue head `56e526d` (default branch integrated, version 4.35.0 prepared). The registered pre-merge gate is green with complete coverage (6 declared, 6 recorded) and no ceiling.

---

## Issue Scope

- Active issue: #679
- Spec: `specs/679-approve-registered-validation-commands-that-stage-workers-run-in-their-worktree`
- Manifest: implicit single issue
- Resolver status: `implicit_single_issue`
- Delivery: AC [AC1-AC8]; FR [FR1-FR5]; tasks [T001-T004]; scenarios [SCN001-SCN008]
- Regression: AC []; FR []; scenarios []

<!-- nmg-sdlc-issue-scope: {"issueNumber":679,"specPath":"specs/679-approve-registered-validation-commands-that-stage-workers-run-in-their-worktree","status":"implicit_single_issue","delivery":{"acceptanceCriteria":["AC1","AC2","AC3","AC4","AC5","AC6","AC7","AC8"],"functionalRequirements":["FR1","FR2","FR3","FR4","FR5"],"tasks":["T001","T002","T003","T004"],"scenarios":["SCN001","SCN002","SCN003","SCN004","SCN005","SCN006","SCN007","SCN008"]},"regression":{"acceptanceCriteria":[],"functionalRequirements":[],"scenarios":[]}} -->

## Delivery Validation

- Local verification: Pass
- PR evidence: Not required

---

## Acceptance Criteria Verification

From the review record `.nmg-sdlc/verification/679-review.json` (head `27d8640`, repair `9362089` inside the findings' files).

| AC | Description | Status | Exercised | Evidence |
|----|-------------|--------|-----------|----------|
| AC1 | Registered command allowed with an explicit directory | Pass | mocked | `src/host-events.mjs` `registeredValidationMatch` / `directoryMatches`; `hooks/register.ts` turns `ask` into `allow`; Windows drive-letter worktrees accepted after the F1 repair |
| AC2 | Bare command allowed only at the worktree root | Pass | mocked | `directoryMatches` with no `cd` requires registered cwd `""`/`.`/absent |
| AC3 | Selected test paths | Pass | mocked | `argvMatchesValidation` appends only safe relative paths and only for `selection: true` |
| AC4 | Heavy-job pool wrapper | Pass | mocked | `withoutHeavyPool` strips the wrapper only for the installed plugin root's `sdlc-heavy-pool.mjs` |
| AC5 | Anything else gets the engine's verdict | Pass | mocked | `simpleCommandArgv` rejects shell metacharacters, expansions, env prefixes; non-worker and stopped agents keep the verdict |
| AC6 | Unreadable manifest | Pass | mocked | `readJsonFile` null / `registeredCommandValidations` null keep the verdict |
| AC7 | Never loosens a decided verdict and never denies | Pass | real_entry_point | Hook returns the engine verdict unless it is `ask`; no deny path |
| AC8 | Approval recorded | Pass | not_exercisable | `recordToolCall` entry `auto-approved validation <id>` on the worker's agent record; the `claude-code/testing` kit cannot start a worker |

Criteria whose tests mock the path under test: AC1, AC2, AC3, AC4, AC5, AC6 (matcher-level tests call the pure helpers rather than a worker `tool.check`). AC8 has no test (see F3).

---

## Task Completion

| Task | Description | Status | Notes |
|------|-------------|--------|-------|
| T001 | Command and manifest matching helpers | Complete | `src/host-events.mjs`, `src/host-events.d.mts` |
| T002 | `tool.check` hook and worker worktree | Complete | `hooks/register.ts`; `WorkerSpec.cwd` from the spawn request |
| T003 | Implement the `feature.gherkin` scenarios | Complete (matcher level) | `hooks/register.test.ts`; worker-driven allow branch not drivable by the kit (owner decision, F3) |
| T004 | Documentation | Complete | `README.md` stage-permission paragraph; `CHANGELOG.md` under `### Added` |

---

## Architecture Assessment

### SOLID Compliance

| Principle | Score (1-5) | Notes |
|-----------|-------------|-------|
| Single Responsibility | 4 | Matching lives in Node-free `src/host-events.mjs`; the hook only wires verdicts |
| Open/Closed | 4 | New behavior is an added `tool.check` hook; engine decisions are untouched |
| Liskov Substitution | 5 | N/A beyond preserved verdict shape |
| Interface Segregation | 4 | Small exported helpers with matching `.d.mts` declarations |
| Dependency Inversion | 4 | Hooks module imports no Node built-ins, per steering |

### Layer Separation

The hooks module stays free of Node imports; shared classification is in `src/host-events.mjs` as the structure steering requires.

### Dependency Flow

`hooks/register.ts` -> `src/host-events.mjs`; `scripts/sdlc-execute-host.mjs` supplies `cwd` in spawn requests. No reverse dependencies.

---

## Security Assessment

- [x] Input validation: commands are parsed into a plain argv; shell metacharacters, expansions, line breaks, env-assignment prefixes and shell programs are refused.
- [x] Injection prevention: only an exact registered argv (plus validated selected paths) is allowed.
- [x] Authorization: only live, non-stopped stage workers are eligible; the hook never denies and never overrides a decided verdict.
- [ ] Trust boundary (info, F4): the allow list is the worktree's own `steering/manifest.json`, which a worker can edit; launchers such as `env`, `xargs`, `node -e` are not refused as programs. Spec-conformant (FR1); flagged for owner awareness.

---

## Performance Assessment

- [x] Resource management: one small JSON read per `ask` verdict for a worker; nothing cached that could go stale.
- [x] No added work for non-worker sessions or decided verdicts.

---

## Test Coverage

### Scenario Coverage

| AC | Scenario | Implementation | Status |
|----|----------|----------------|--------|
| AC1 | `@SCN001` | `hooks/register.test.ts` (matcher, incl. Windows forms) | Implemented |
| AC2 | `@SCN002` | `hooks/register.test.ts` (matcher) | Implemented |
| AC3 | `@SCN003` | `hooks/register.test.ts` (matcher) | Implemented |
| AC4 | `@SCN004` | `hooks/register.test.ts` (matcher) | Implemented |
| AC5 | `@SCN005` | `hooks/register.test.ts` (matcher rows + real Bash `tool.check`) | Implemented |
| AC6 | `@SCN006` | `hooks/register.test.ts` (pure helper) | Implemented |
| AC7 | `@SCN007` | `hooks/register.test.ts` (real Bash `tool.check`) | Implemented |
| AC8 | `@SCN008` | none: the test kit cannot start a worker | Missing (accepted by owner decision; info F3) |

### Test-Layer Findings

Kept test types: `bdd`

- Duplicate: none
- Non-kept type: none
- Justified: none (implement handoff `justifiedTests` is empty)

---

## Exercise Test Results

Plugin surfaces were exercised live through `claude --plugin-dir <this checkout>` in detached tmux sessions against fresh clones of `Nunley-Media-Group/nmg-sdlc-smoke`, plus a full headless `/sdlc-execute` delivery run by the gate. See the smoke gate row below.

| Surface | Command | Outcome |
|---------|---------|---------|
| draft-issue | `/sdlc-draft-issue <provision.need>` | Drafted smoke issue #408 (`greeting_binary` helper) |
| write-spec | `/sdlc-write-spec #408` | Spec published, PR #409 merged, `spec-created` applied; chose Finished |
| onboard-project | `/sdlc-onboard-project` | Already-initialized mode, delegate to upgrade; no changes |
| upgrade-project | `/sdlc-upgrade-project` | Kept test layers `bdd,unit` applied; stage models and scope declined |
| steering | `/sdlc-steering` | Inspection, "No change" chosen; steering valid |
| run-retro | `/sdlc-run-retro` | Retrospective updated in the clone only |
| execute | headless `/sdlc-execute #408` (gate) | PR #410 merged at `70ee76cd45b7e94a6dfa0712752876c136f06079`, issue #408 CLOSED |

Notes: In the upgrade-project session, auto mode blocked the approved plan's apply command (`[Undermining Oversight]`). Per `project-smoke.md`, that exact command was run in the same session with the `!` prefix inside the smoke clone: `node ".../nmg-sdlc-wt/679/scripts/sdlc-upgrade.mjs" apply --root . --approve test-layers:03eed80432b93ce1e53c1c8ccaa56103698ee69c5fd637a4cb7ac8aa20394e68 --kept bdd,unit` (exit 0). The surfaces ran in parallel, one session per surface, one attempt each. Sessions were killed and clones removed afterwards.

---

## Steering Doc Verification Gates

Runner: `sdlc-verify-steering.mjs --project . --issue 679 --base main` at `56e526d6d9faf4206b16e1f363ae9cc95bdff15c`; artifact `.nmg-sdlc/verification/679.json` (started 2026-12-02T02:24:48Z, duration 730.2 s, `ok: true`, `ceiling: null`, coverage 6 declared / 6 recorded / complete).

Selection: `mode: all`, `reason: fallback_path` (`hooks/register.test.ts` matches `hooks/**`; also `hooks/register.ts`, `src/host-events.d.mts`); surfaces draft-issue, write-spec, onboard-project, upgrade-project, steering, run-retro, execute, plugin-host, all required; model `opus` at `medium`; no rejection.

| Gate | Tier | Selection | Status | Duration | Evidence |
|------|------|-----------|--------|----------|----------|
| `repository.tests` | change | `fallback_path` (all tests) | Pass (carried) | 156.5 s at `9362089` | Carried from `9362089d35d91ad06374cf11ebec7f8f1d859582` (generated 2026-12-02T02:06:55Z): `npm test --` exit 0; only docs/version paths changed since. Log `.nmg-sdlc/verification/679/repository.tests.log` |
| `repository.plugin-tests` | change | changed-path condition | Pass (carried) | 4.1 s at `9362089` | Carried from `9362089d35d91ad06374cf11ebec7f8f1d859582`: `claude plugin test .` exit 0. Log `.nmg-sdlc/verification/679/repository.plugin-tests.log` |
| `repository.nmg-sdlc-smoke` | untiered (always) | surfaces selected | Pass (ran) | 729.6 s | All six interactive surface records at `56e526d` accepted; smoke issue #408 delivered: PR #410 MERGED at `70ee76cd45b7e94a6dfa0712752876c136f06079`, issue CLOSED |
| `repository.tests.full` | full | n/a | Skipped before merge | - | Full tier runs only under `/sdlc-verify-full` |
| `repository.plugin-tests.full` | full | n/a | Skipped before merge | - | Full tier |
| `repository.nmg-sdlc-smoke.full` | full | n/a | Skipped before merge | - | Full tier |

**Gate Summary**: 3/3 applicable pre-merge gates passed (2 carried, 1 ran), 0 failed, 0 incomplete; 3 full-tier validations skipped by design.

Not run in this phase: the full-tier validations above. The skill-inventory audit, plugin-surface validation, test-layer check and `git diff --check` are not registered gates; implement reported them exit 0 at `9362089` (implement handoff).

---

## Fixes Applied

| Severity | Category | Location | Original Issue | Fix Applied | Routing |
|----------|----------|----------|----------------|-------------|---------|
| minor | Error Handling / Cross-platform | `src/host-events.mjs`, `hooks/register.test.ts` | F1: Windows drive-letter worktrees never matched | Implement (`9362089`) accepts `C:\` / `C:/` absolute worktree and `cd` dirs, adds a matcher test | `direct` (implement stage) |
| minor | Documentation | `CHANGELOG.md` | F2: #679 bullet under `### Fixed` | Moved under `### Added` | `direct` (implement stage) |

No source was edited in this gate phase.

## Remaining Issues

### Critical Issues
None.

### High Priority
None.

### Medium Priority
None.

### Low Priority
- **F3** (info, Testing, `hooks/register.test.ts`): the hook's allow branch and AC8's agent-record entry are not exercised by any test; the `claude-code/testing` kit cannot start a stage worker. Not fixed: owner decision recorded in the implement handoff.
- **F4** (info, Security, `src/host-events.mjs`): the allow list is the worker-editable worktree manifest, and non-shell launchers are not refused. Not fixed: spec-conformant (FR1).
- **F5** (info, Steering, `steering/snippets/project-tech.md`): this repo's steering tells implement to run `npm --prefix scripts test`, which is not the registered `cd scripts && npm test --` form, so it still meets the classifier. Not fixed: outside this spec's scope; a steering follow-up.

---

## Positive Observations

- Fail-safe design: every error and state path returns the engine's verdict unchanged; the hook never denies.
- Exact-argv matching with a conservative shell-syntax refusal keeps the auto-approval narrow.
- The live smoke delivery itself ran a full `/sdlc-execute` stage pipeline on this checkout's hooks module and merged.

---

## Recommendations Summary

### Before PR (Must)
- None.

### Short Term (Should)
- Consider a steering follow-up naming the registered suite form (F5).

### Long Term (Could)
- Add a worker-driven test of the allow branch once the test kit can start a subagent (F3).
- Consider refusing common launchers (`env`, `xargs`, interpreters with `-e`/`-c`) as programs (F4).

---

## Files Reviewed

| File | Issues | Notes |
|------|--------|-------|
| `src/host-events.mjs` | 1 info (F4) | F1 repaired |
| `src/host-events.d.mts` | 0 | |
| `hooks/register.ts` | 0 | |
| `hooks/register.test.ts` | 1 info (F3) | |
| `README.md` | 0 | |
| `CHANGELOG.md` | 0 | F2 repaired |
| `VERSION`, `package.json`, `.claude-plugin/plugin.json` | 0 | 4.35.0 version step |

---

## Recommendation

**Ready for PR**

All eight acceptance criteria and five functional requirements are met, the two minor review findings are repaired, and the registered pre-merge gate passed at the verification head with complete coverage, including a live smoke delivery of nmg-sdlc-smoke #408.
