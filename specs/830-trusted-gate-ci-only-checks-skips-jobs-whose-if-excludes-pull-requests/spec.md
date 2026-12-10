# trusted-gate ci_only_checks flags steps in jobs whose if: excludes pull requests

**Issue**: #830
**Status**: Approved

## Goal

`node scripts/trusted-gate.mjs detect --root .` reported 14 `ci_only_checks` in a project's `.github/workflows/infrastructure.yml`. Every one is in a job whose job-level `if:` excludes `pull_request` events (deploy and credential jobs). Those steps never run on a pull request, so they are not merge checks the registered gate has to mirror.

Reproduction: a workflow triggered by `pull_request` and `push` with a job `if: github.event_name != 'pull_request'` whose step runs `terraform apply`. Detection lists that step in `ciOnlySteps`.

The detector must leave out a `run:` step that cannot run on any merge trigger the workflow names (`pull_request`, `pull_request_target`, `merge_group`): a step whose job-level `if:`, or whose own `if:`, is false for each of them. The same rule covers both, because a step that never runs on a merge event gates no merge.

The condition is decided from the expression, not guessed. It is false for an event only when it evaluates to false with `github.event_name` set to that event, using `==`, `!=`, `!`, `&&`, `||`, parentheses, string and boolean literals, and `github.ref` compared with a literal (a pull request's ref starts with `refs/pull/`, a merge group's with `refs/heads/gh-readonly-queue/`). Any other term is unknown. A condition whose value is unknown or true for a named merge trigger keeps its steps reported, and so does a condition that cannot be parsed.

## Non-goals

- Following `needs:`: a job that is skipped only because a job it needs was skipped is still reported.
- Evaluating trigger filters (`branches`, `paths`, `types`), `workflow_call` inputs, variables, or any context other than `github.event_name` and `github.ref`.
- Changing the item's format, its digest, or apply.

## Acceptance Criteria

### AC1: Steps of a job whose `if:` is false for pull requests are not reported

```gherkin
@SCN830-1
Scenario: A job that excludes merge triggers has no CI-only checks
  Given a workflow triggered by pull_request and push
  And a job whose `if:` is false for pull_request events
  When trusted-gate detects CI-only checks
  Then that job's steps are not reported
  And a step whose own `if:` is false for pull_request events is not reported
```

### AC2: A condition that is not provably false keeps its steps reported

```gherkin
@SCN830-2
Scenario: An unknown, true or unparseable condition still reports its steps
  Given a workflow triggered by pull_request and merge_group
  And jobs whose `if:` is true, unknown, unparseable, or false for only one of those triggers
  When trusted-gate detects CI-only checks
  Then each of those jobs' check steps is reported
```

## Tests

- `scripts/__tests__/trusted-gate.test.mjs`: `@SCN830-1` and `@SCN830-2`.
