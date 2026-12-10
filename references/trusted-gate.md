# Trusted Gate

**Consumed by**: `write-code` (structure conventions before handoff), `onboard-project` (new projects start on this model), `upgrade-project` (the `trusted-gate` item for existing projects).

The goal: a green registered gate at the exact head is enough evidence to merge. CI is not a second opinion that can find what the gate did not run. Two things follow:

1. Every check a merge depends on is a registered validation in `steering/manifest.json`, so implement (`--stage implement`) and the pre-merge gate both run it. A check that has moved there is removed from CI.
2. File-size and code-shape rules are conventions in structure steering that implement follows, not tests that fail at the gate after the work is done.

## Structure conventions

A project declares its conventions in the registered `project.structure` snippet, under exactly this heading:

```markdown
## File-Size and Code-Shape Conventions

The implement stage follows these conventions and, before it hands off, checks every file it changed against them: it repairs a breach, or names the file, the convention and the reason in its handoff summary. A file no row matches has no size or shape limit beyond technical steering.

| Files | Convention |
|-------|------------|
| `<glob or exact paths>` | <limit and shape rule, with the reason, for example "under 900 lines each, so the test runner can run them in parallel"> |
```

Write each row as something a reader can check in the file itself (a line limit, one responsibility per module, where shared helpers live). Give the reason, so implement can choose a repair that keeps it. A project that declares no section has no conventions to check, and implement behaves as before.

## Registered checks instead of CI-only checks

- Register each merge-blocking check as a `builtin.command` validation (`tier: "change"`, `required: true`, `when: { kind: "always" }` unless it only applies to certain paths). Add a `tier: "full"` copy when the project's manifest is tiered and `/sdlc-verify-full` should run it too.
- Move an inline CI script into a repository script the validation runs. Issue branches never change the version: a release does (`sdlc-release.mjs`).
- The gate runs only the tests the change reaches, through the test map (see `steering-schema.md`, Scoped Selection). Keep a small always-run validation for the cheap repository contract tests that read repository files as text (documentation, workflow and steering contracts): they are the tests a diff-based selection misses, and they take seconds. Declare the set by what the tests do, in technical steering, and keep it small.
- Keep CI for what the gate cannot run: the contribution-evidence gate, release and publication jobs, and checks the person chose to keep there.

## The upgrade item

```bash
node "<plugin-root>/scripts/trusted-gate.mjs" detect --root .
```

It prints `{ ok: true, item }`. A `null` item proposes nothing. Otherwise the item is `trusted-gate:<sha256>`, bound to the manifest, the structure snippet and every workflow file, with `findings`:

| Finding | Condition |
|---------|-----------|
| `structure_conventions_missing` | The registered `project.structure` snippet has no `## File-Size and Code-Shape Conventions` section |
| `ci_only_checks` | A merge-blocking workflow (triggered by `pull_request`, `pull_request_target` or `merge_group`, and without a `# nmg-sdlc-managed:` marker) has a `run:` step that is not setup (installs, shell options) and is not the exact command (`working-directory`, program and arguments, a trailing `--` ignored) of a registered `builtin.command` validation. A step that cannot run on any of those triggers the workflow names is left out: one whose job-level `if:`, or own `if:`, is false for each of them, judged from `github.event_name` and from `github.ref` compared with a literal (an `if:` that depends on anything else, or cannot be parsed, keeps the step listed). `ciOnlySteps` lists each one as `{ id: "<workflow>#<step number>", workflow, name, commands, lines }` |

Derive the proposal read-only and show it in full in the plan, as one category-group question. It is `{ conventions?, validations?, removeSteps?, deleteWorkflows? }`:

- `conventions`: the section above, filled in from the project's structure (its largest or fastest-growing files, its module boundaries). Offer it only while `structure_conventions_missing` holds.
- `validations`: one new validation per CI-only check that should gate merges, with new ids. Name any script the plan writes for an inline CI check; approved plan execution writes it before the apply.
- `removeSteps`: the `ciOnlySteps` ids whose checks the new validations now run.
- `deleteWorkflows`: a workflow to delete because every one of its CI-only steps is in `removeSteps` and what is left (checkout, setup, a step a registered validation already runs) gates nothing.

Never propose removing a step whose check the proposal does not register, and never touch a workflow the person did not approve. After approval write the proposal to `.nmg-sdlc/plans/trusted-gate.json`, then run:

```bash
node "<plugin-root>/scripts/trusted-gate.mjs" apply --root . --approve trusted-gate:<sha256> --proposal .nmg-sdlc/plans/trusted-gate.json
```

A full `scripts/sdlc-upgrade.mjs apply` that approves the `trusted-gate:<sha256>` id reads the same file. Apply fails before any write with `trusted_gate_plan_stale` (steering or a workflow changed since detection), `trusted_gate_proposal_invalid` (unknown keys, a duplicate validation id, a step the item does not list, a workflow with an unapproved CI-only step) or `trusted_gate_target_invalid` (a symlinked target). It appends the conventions section, registers the validations, removes exactly the approved step lines or deletes the approved workflows, and validates with the steering runtime, restoring every original byte with `trusted_gate_apply_invalid` on failure. A step the person kept in CI is listed again by the next detection, which they can decline again.
