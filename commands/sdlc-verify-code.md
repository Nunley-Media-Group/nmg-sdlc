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

Review the change for #N against its spec. The controller runs the pre-merge validations (the gate) in parallel with this review on the same head, so this review reads code and recorded evidence and runs nothing: no test suite, no single test, no build, no project script, no steering validation.

No user questions.

## Run as /sdlc-verify-code

When a person runs `/sdlc-verify-code #N` (no controller started this session), do not review here. Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/sdlc-execute.mjs" #N --from review --until review` from the project root with `run_in_background: true`: the controller runs this review headless and the gate in parallel on the current head, sends proven defects to an implement session, and stops once both pass. Report its last line: `#N: review and gate passed`, or the stop line with its reason and resume command. The rest of this workflow is for the review worker the controller starts.

## Open the Checklist

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/sdlc-review.mjs" init --issue N --base <default branch>
```

It writes `.nmg-sdlc/verification/N-review.json` for the current HEAD and reports which spec shape it found (`one-file` or `feature`). The rows are:

- each acceptance criterion (`AC1`, …), or each scenario (`S1`, …) when the spec names no AC headings;
- each functional requirement (`FR1`, …) of a feature spec;
- each error and state path the design or the one-file spec names (`DP1`, …). With none extracted there is a single `DP0` row: add one `design-path` row per path you find, then record `DP0`;
- each always-check rule of the project's `REVIEW.md` (`RM1`, …);
- `CONSUMERS`: every consumer of an identifier, job name or contract the change introduces or extends. Search for each new or changed name across code, configuration, CI and documentation, add one `consumer` row per consumer, then record `CONSUMERS`.

Implement answered every row in its handoff (`.nmg-sdlc/handoffs/N-implement.json`, `checklist`) with the file that satisfies it and the test that shows it. Check each answer yourself; the handoff is a map, not a verdict.

## Run the Four Lenses

| Lens | It answers |
|------|-----------|
| `acceptance` | Walk every criterion from the entry point a user or caller uses to the observable result. Does the change do what each one says? |
| `failure-paths` | For every error and state path and every consumer: what happens on failure, on empty or malformed input, on a retry, on a crash between two steps, on concurrent use? Apply the security, performance and error-handling checklists. |
| `test-quality` | Does each criterion's test exercise the path the criterion is about, or a mock of it? Would it fail if the behaviour were wrong? |
| `correctness` | Apart from the spec, is the changed code correct? Where the `code-review` skill is available, invoke it with `xhigh <diff target> --max-findings all` (never `--fix` or `--comment`) and verify each lead by reading the code. Otherwise review the diff yourself; only when you cannot, record the lens `not_run` with the reason. |

Run them as parallel subagents where a subagent tool is available. Each lens finds every defect it can in this one pass (#787); a separate pass then confirms each finding by reading the code, or drops it. REVIEW.md applies to every lens.

## Record Rows, Lenses and Findings

Edit `.nmg-sdlc/verification/N-review.json`:

- Every row: a `verdict` (`pass`, `fail`, `partial`, `not_applicable`) and `evidence` naming what was read (file and line, or the recorded validation result).
- Every lens: `status: "complete"` (or `not_run` for `correctness` only) and a one-line `summary`.
- Every defect is one entry in `findings`: `{ "id", "lens", "summary", "files", "rows", "evidence" }`.

**Only proven defects block (#819).** A finding blocks when it names a failed acceptance or failure-path row in `rows`, or carries `evidence` with proof: `{ "kind": "test", "detail": "<the failing test>" }`, `{ "kind": "command", "detail": "<the command that reproduces it and what it shows>" }`, or `{ "kind": "criterion", "detail": "<the exact criterion it violates, quoted>" }`. Everything else (style, a better design, a risk without a reproduction, a missing test for an unchanged path) is recorded without `evidence` and becomes non-blocking: the controller files all non-blocking findings in one follow-up issue and never sends them back. Record them all anyway; they are how first-pass quality is measured.

## The Re-Check

After implement repairs the blocking findings, the controller resumes this session. Run `init` again: it opens a re-check with one row per blocking finding and one `REPAIR` row for the repair diff. Confirm each finding is fixed and review only the repair diff. A finding outside the repair diff cannot block. Where a blocking finding is still there and a test shows it, commit that failing test on the branch and push it: the gate then decides whether the delivery goes ahead.

## Finalize

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/sdlc-review.mjs" finalize --issue N
```

It refuses a row or lens without a verdict (`review_checklist_incomplete`): complete them and run it again. On success it writes `.nmg-sdlc/handoffs/N-verify.json` with the blocking and non-blocking findings. Then stop.
