# Execute merges a pull request before its CI checks have started

**Issue**: #837
**Status**: Approved

## Goal

The controller merged pull request #836 three seconds before that pull request's only check started. `awaitChecks` in `scripts/sdlc-execute.mjs` reads the head's check runs and statuses right after the pull request is created. GitHub has created no check run yet, so nothing is pending or failing and the controller merges. CI never gated that merge, and a failing check would have been merged.

Reproduction: deliver an issue in a repository whose pull-request workflow takes a few seconds to be queued. The first read of `commits/<head>/check-runs` and `commits/<head>/status` is empty and the controller merges at once.

The controller must merge only on check evidence it has read:

- No head is green during a grace period of 2 minutes, counted from the start of the wait. GitHub creates check runs and statuses some seconds after a push, one workflow or app at a time, so an empty head, or a head whose first check has completed, is not yet the whole evidence: the controller keeps polling and does not merge before the grace period ends, whatever it reads. A failing check, a bot's review thread or a person's review is acted on at once, as before.
- When the grace period ends and the head still has no check run and no status, the repository runs no checks on pull requests: the controller merges and logs that no checks ran.
- A check suite that is not completed counts as pending, read from `commits/<head>/check-suites`. This covers a suite GitHub has queued but not started, and a suite whose later check runs do not exist yet while its earlier ones are complete. GitHub also creates a suite for an installed app that never reports a check run, and such a suite stays queued for ever, so a suite that is not completed and has no check run (`latest_check_runs_count` of 0) holds the merge only during the grace period. #844 narrows this: a GitHub Actions suite with no check run is a queued workflow run and holds the merge until it completes, and another app's suite holds it for 2 minutes from the poll that first read it.
- A read that fails is not an empty result. When the check runs, check suites, statuses, reviews or review comments cannot be read, the controller does not merge on that read; it polls again, and stops with `github_unreadable` when they are still unreadable after the hour the wait allows.

## Non-goals

- Reading the repository's workflow files or branch protection to predict which checks will run.
- Changing the poll interval (20 seconds), the one-hour limit, or how a failing check, a bot's review thread or a person's review is handled.
- Treating the conclusion of a completed check suite that has check runs as a failure: its failing check is read from its check runs and statuses. A completed suite with no check run and a failing conclusion is a failing check since #844.
- The spec-publication helper (`publish-approved-spec.mjs merge`) and the `gh pr merge` guard, which have their own waits.

## Acceptance Criteria

### AC1: A head with no checks yet is waited on, not merged

```gherkin
@SCN837-1
Scenario: The controller waits for checks that have not appeared yet
  Given a pull request just created or pushed
  And the head has no check runs and no statuses yet
  When the controller waits for the head's checks
  Then it does not merge on the empty read
  And it merges only after the checks have appeared and completed
  And a check that completes before another has appeared does not permit the merge
```

### AC2: A repository with no pull-request checks merges after the grace period

```gherkin
@SCN837-2
Scenario: No check appears within the grace period
  Given a repository that runs no checks on pull requests
  When 2 minutes pass with no check run and no status for the head
  Then the controller merges
  And it logs that no checks ran
```

### AC3: A check suite that is not completed counts as pending

```gherkin
@SCN837-3
Scenario: A queued check suite holds the merge
  Given a head whose other checks have completed
  And a check suite that GitHub has queued but not started
  When the controller reads the head
  Then the suite counts as pending
  And a suite with check runs counts as pending until it is completed
  And a suite of an app other than GitHub Actions that still has no check run after the grace period no longer counts
```

### AC4: Unreadable checks never permit a merge

```gherkin
@SCN837-4
Scenario: The head's checks cannot be read
  Given GitHub fails a read of the head's checks
  When the controller waits for the head's checks
  Then it does not merge on that read
  And it stops with github_unreadable when the checks are still unreadable after an hour
```

## Tests

- `scripts/__tests__/headless-controller.test.mjs`: `@SCN837-1`, `@SCN837-2`, `@SCN837-3` and `@SCN837-4`.
