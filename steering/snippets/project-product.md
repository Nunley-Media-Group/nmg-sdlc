# nmg-sdlc Product Steering

This document defines the product vision, target users, and success metrics. All feature development should align with these guidelines.

---

## Mission

**nmg-sdlc is a Claude Code plugin that turns GitHub issues into verified, production-ready implementations through a spec-driven SDLC.**

It is not a Codex plugin. Users invoke `/sdlc-draft-issue`, `/sdlc-write-spec`, `/sdlc-execute`, and `/sdlc-status` as plugin commands.

---

## Target Users

### Primary: Developer in Claude Code

| Characteristic | Implication |
|----------------|-------------|
| Uses Claude Code daily, in the CLI or Claude Desktop | Public commands are `/sdlc-*`; interactive ones enter native plan mode with `AskUserQuestion` and `ExitPlanMode` on any attached surface |
| Runs automated delivery from Claude Code | `/sdlc-execute` starts the headless controller (`scripts/sdlc-execute.mjs`), one per issue, which also runs from a plain terminal, a schedule or CI |
| Works from GitHub issues | Work is issue-driven with linked branches and traceable specs |
| Wants structured process | BDD specs provide guardrails without excessive ceremony |
| Values quality gates | Verification catches implementation drift before delivery |

### Secondary: Team Reviewer or Maintainer

| Characteristic | Implication |
|----------------|-------------|
| Reviews specs and pull requests | Outputs expose acceptance criteria, evidence, and changed-path scope |
| Maintains project conventions | Steering documents remain the project-specific authority |
| Adopts existing codebases | Onboarding and upgrade preserve history and project-authored content |

---

## Core Value Proposition

1. **Native interactive surface** — `/sdlc-draft-issue`, `/sdlc-write-spec`, `/sdlc-onboard-project`, `/sdlc-upgrade-project`, `/sdlc-steering`, and `/sdlc-run-retro` run inside native plan mode with `AskUserQuestion` + `ExitPlanMode`.
2. **Automated delivery** — after an approved spec (or for a `bug`/`small` issue, with its one-file spec), the headless controller implements, reviews and gates in parallel, repairs proven defects once, and merges, or stops with one report.
3. **Stack-agnostic BDD** — any language or framework supplies conventions through project `steering/`.
4. **One issue, one spec** — `specs/{N}-{slug}/` is owned by a single issue. There is no epic type.
5. **Evidence-backed delivery** — specs, verification results, Git state, and GitHub state remain distinct and auditable.
6. **Safe project adoption** — managed repository assets are additive and upgrade cleanup is ownership-aware.

---

## Product Principles

| Principle | Description |
|-----------|-------------|
| Stack-agnostic | Never assume a language, framework, or tool; project steering provides specifics |
| OS-agnostic | Support macOS, Windows, and Linux without hardcoded platform assumptions |
| Process over tooling | Skills define lifecycle structure; projects define technical choices |
| Native plan for judgment | Interactive skills use `AskUserQuestion` + `ExitPlanMode` inside native plan mode |
| Workers never ask | Automated skills never call `AskUserQuestion` or `ExitPlanMode`; missing preconditions write a failed handoff |
| Spec as source of truth | Implementation and verification trace back to an approved spec directory |
| Coordination is not a type | Sequencing uses official GitHub blocked-by edges between ordinary issues; there is no epic |
| Preserve project ownership | Do not overwrite unrelated files, workflows, templates, history, or metadata |
| Desktop and CLI | Every command works in Claude Desktop and the CLI; Desktop may add richer UI, and the CLI always gets a graceful fallback with the same outcome |
| Dogfooding | Skill changes are verified through contracts and executable exercises |

### Bounded Consumer Experiments

When developing nmg-sdlc, use `Nunley-Media-Group/nmg-sdlc-smoke` to prove a named plugin behavior end to end. It is not permission to repair the smoke application's independent backlog. Smoke-project changes are authorized only as necessary test fixtures or means to verify an nmg-sdlc change.

Classify failures before repair. Fix plugin defects in the plugin; preserve and report unrelated smoke findings without expanding scope. Stop unchanged/no-progress experiments rather than repeating them or creating replacement issues to chase a green gate. Completion requires real invocation-bound delivery evidence, never an edited success marker or weakened acceptance criterion.

---

## Success Metrics

| Metric | Target | Why It Matters |
|--------|--------|----------------|
| Spec-to-implementation fidelity | Zero unresolved drift on first verify | Validates the spec-driven approach |
| Pipeline continuity | Draft → spec → execute works end to end | Proves the workflow is practical |
| Terminal delivery integrity | Success requires exact-head merge and issue closure | Prevents PR creation from being overstated as delivery |
| Dependency integrity | Open official blockers, unreadable evidence, dangling targets, and open cycles keep an issue out of execute | Keeps sequencing fail-closed and consistent |
| Gate integrity | Interactive skills wait in native plan mode; workers never call `AskUserQuestion` | Preserves user authority without blocking automated delivery |
| Exercise verification | Changed skills are exercised against disposable projects | Proves behavior, not just prose |
| Live smoke integrity | `/sdlc-verify-full` delivers a fresh `small` smoke issue against `Nunley-Media-Group/nmg-sdlc-smoke` with the headless controller, and passes only with merged-PR and closed-issue evidence | Proves real consumer delivery, not status-only discovery |
| Managed-asset preservation | Unrelated project content remains byte-for-byte unchanged | Makes onboarding and upgrade safe |
| Cleanup idempotence | Repeated upgrade produces no additional diff | Makes migration predictable |

---

## Feature Prioritization

### Must Have

- Issue grooming with BDD acceptance criteria (`/sdlc-draft-issue`)
- Approved specs for one issue (`/sdlc-write-spec #N`)
- Automated delivery through the headless controller (`/sdlc-execute [#N …]`)
- Linked branch and status management (`start-issue` worker)
- Spec-driven implementation followed by inline verification review (acceptance/task/architecture/BDD) and full-green gate (`write-code`, `verify-code`); a headless smoke delivery against nmg-sdlc-smoke at the full tier
- Terminal versioned PR delivery, exact-head merge, and issue closure (`open-pr`)
- Review-thread cleanup (`address-pr-comments`)
- Safe project adoption and managed assets (`/sdlc-onboard-project`, `/sdlc-upgrade-project`)
- Read-only lifecycle diagnostics (`/sdlc-status`)
- Defect-specific spec variants and retrospective learning (`/sdlc-run-retro`)
- Digest-bound upgrade for legacy epic graphs and cumulative specs (`/sdlc-upgrade-project`)
- Managed contribution gate and structured GitHub issue form
- Historical spec reconciliation for brownfield projects (`/sdlc-upgrade-project`)

### Won't Have

- Multi-repository orchestration
- Non-GitHub issue trackers
- A standalone or web workflow dashboard
- A plugin-owned background execution service
- Epic types, labels, or aggregate spec directories as current product
- Spike types, labels, ADR-only specs, or spike skip paths as current product

---

## Key User Journeys

### Journey 1: Executable Issue to Merged Delivery

```text
1. /sdlc-draft-issue
2. /sdlc-write-spec #N
3. /sdlc-execute [#N …]
4. Stage subagents start, implement, verify, and deliver until exact-head merge and issue close
```

### Journey 2: Adopt or Upgrade a Project

```text
1. /sdlc-onboard-project or /sdlc-upgrade-project
2. Detect greenfield, brownfield, or initialized state
3. Create or reconcile root steering/spec documents
4. Install or refresh contribution guidance, AGENTS context, contribution gate, and issue form
5. Detect and propose packaging, rename, split, epic-flatten, and official dependency-graph reconciliation
6. Apply only after plan approval and report changed, preserved, declined, already-current, and failed outcomes
```

### Journey 3: Dogfood a Skill Change

```text
1. Define behavior in a feature or defect spec
2. Invoke the `skill-creator` skill with the `Skill` tool before editing skill-bundled paths
3. Run static contract tests and plugin-surface validation
4. Exercise changed skills with `claude -p --plugin-dir <checkout>`
5. Record local evidence separately from published-install evidence
```

---

## Intent Verification

| Product Principle | Behavioral Contract | Verification Check |
|-------------------|---------------------|--------------------|
| Stack-agnostic | Skill instructions defer project details to steering | Review changed contracts for hardcoded technology assumptions |
| OS-agnostic | Paths and commands are cross-platform or explicitly scoped | Review path handling and platform dependencies |
| Native plan for judgment | Interactive skills use `AskUserQuestion` + `ExitPlanMode` inside native plan mode | Exercise draft/spec/onboard/upgrade under `claude -p` (print-and-stop) and inside plan mode in the TUI |
| Workers never ask | Automated skills write failed handoffs instead of calling `AskUserQuestion` | Contract-test WORKFLOW.md files and exercise missing-precondition paths |
| Spec as source of truth | Changed paths map to approved tasks or acceptance criteria | Compare diff with `tasks.md` and `requirements.md` |
| Preserve project ownership | Managed paths and overwrite predicates are exact | Run collision, preservation, and repeat-run fixtures |
| Dogfooding | Skill behavior is exercised, not inferred from text alone | Record fixture or live exercise evidence |
| Desktop and CLI | Every hooks-module command reaches the same outcome on terminal-only and Desktop surface rosters | Run the hooks-module surface matrix in hooks/register.test.ts |

### Skill Pipeline Contracts

```text
draft-issue        → ordinary feature or bug issues
write-spec         → approved specs/{N}-{slug}/
execute            → headless controller to exact-head merge
start-issue        → linked branch and In Progress status
write-code         → implementation covering approved tasks
verify-code        → acceptance/task/architecture/BDD review + full-green evidence report (smoke mandatory)
open-pr            → exact-head PR delivery, merge, and issue closure
address-pr-comments→ focused review-loop utility or failed intervention handoff
status             → read-only lifecycle report; recommend execute or write-spec
```

Each skill's postconditions must continue to satisfy its downstream consumer's preconditions.

---

## Brand Voice

| Attribute | Do | Don't |
|-----------|-----|-------|
| Technical | Use precise terms such as BDD, Gherkin, and mergeability | Use vague claims |
| Concise | Keep outputs focused and actionable | Add filler or ritual |
| Evidence-led | Distinguish observed state from inference | Overstate completion |
| Collaborative | Present choices and consequences clearly | Seize user authority |

---

## Privacy Commitment

| Data | Usage | Shared |
|------|-------|--------|
| GitHub issues/PRs | Read or write only for the requested workflow | Only within the user's authorized GitHub scope |
| Source code | Analyzed in the active Claude Code session | Per the user's host configuration |
| Steering/spec docs | Project context and committed history | At the user's discretion |

---

## References

- Technical standards: `steering/snippets/project-tech.md`
- Repository structure: `steering/snippets/project-structure.md`
