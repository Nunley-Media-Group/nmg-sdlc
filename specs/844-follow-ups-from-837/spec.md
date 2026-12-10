# Follow-ups from #837

**Issue**: #844
**Status**: Approved

## Goal

The review of #837 left findings about how the controller (`scripts/sdlc-execute.mjs`, `awaitChecks`) reads a pull request's checks and reviews before it merges. This change closes the ones that let a merge pass on partial evidence, repeat a stop or a repair for no reason, or stop without saying why:

- A GitHub Actions check suite that is not completed and has no check run is a workflow run that GitHub has queued (a concurrency group, for example): GitHub creates an Actions suite only for a workflow run. It holds the merge until it completes, also after the 2-minute grace period. A suite of any other app with no check run may belong to an app that never reports, so it holds the merge for 2 minutes from the poll that first read it: a suite that appears late in the wait gets the same time as one that was there from the start.
- A completed check suite with no check run and a conclusion other than `success`, `neutral` or `skipped` (a workflow that failed at startup or was cancelled before it created a job) is a failing check and goes to repair like a failing check run.
- Every page of the check runs, check suites, statuses, reviews and review comments is read, 100 entries a page.
- A person's review stops the delivery with `human_review` only when that person's latest review that approves, requests changes or was dismissed is `CHANGES_REQUESTED`.
- A bot's review thread is sent to repair once. GitHub moves a comment's `commit_id` to the new head when its line is still in the diff, so the controller records the comment ids it sent in the run record (`botThreads`) and does not send them again.
- A read failure that waiting cannot change (an HTTP 4xx other than 408 and 429, and other than a 403 that names a rate limit) stops at once with `github_unreadable`. Every `github_unreadable` stop of the wait names the endpoint and GitHub's error.
- The stop at the one-hour limit names what was still pending, and its reason is what most polls saw: `github_unreadable` when more reads failed than succeeded, `checks_failed` otherwise.
- `workflows/execute/WORKFLOW.md` has a row for every stop reason the controller can give, and describes `checks_failed` as checks that failed or did not finish.

## Non-goals

- The `gh pr merge` guard (`mergeChecksVerdict` in `src/host-events.mjs`) still allows a pull request with no checks reported: #657 AC2 requires it, and a hook cannot wait for checks to appear.
- The 2-minute grace period of #837 stays for every head, so a delivery still waits 2 minutes with the merge lock held. The wait comes from the grace period, not from an app that never reports, and no read shows that every check has appeared.
- A workflow run that GitHub creates more than 2 minutes after the push leaves no suite to read and is still not waited for.
- Telling a reporting app from a silent one by the base head's suites: an app that reports on pushes to the base branch need not report on a pull-request head, and its queued suite would hold every delivery for the hour.
- A person's review comment made on the head still stops every resume with `human_review`.
- The poll interval, the one-hour limit and the grace period keep their values.

## Acceptance Criteria

### AC1: A queued suite with no check run is judged by its app

```gherkin
@SCN844-1
Scenario: A queued GitHub Actions suite holds the merge after the grace period
  Given a head whose GitHub Actions suite is queued with no check run
  When the grace period ends
  Then the controller keeps waiting until that suite completes
  And a queued suite of another app with no check run holds the merge for 2 minutes from the poll that first read it
```

### AC2: A completed suite that failed without a check run goes to repair

```gherkin
@SCN844-2
Scenario: A workflow fails at startup
  Given a head with a completed check suite that has no check run
  And the suite's conclusion is not success, neutral or skipped
  When the controller reads the head
  Then it returns the suite's app and conclusion as a failing check to repair
```

### AC3: Every page is read

```gherkin
@SCN844-3
Scenario: A failing check is on the second page
  Given a head with more than 100 check runs
  And a failing check run on the second page
  When the controller reads the head
  Then it returns the failing check to repair
  And a person's review comment on the second page stops with human_review
```

### AC4: A person's latest review decides

```gherkin
@SCN844-4
Scenario: A reviewer requested changes and later approved
  Given a person whose first review requested changes and whose later review approved
  When the controller reads the pull request
  Then it does not stop with human_review
  And it stops with human_review when the person's latest deciding review requests changes
  And a later review that only comments does not replace a request for changes
```

### AC5: A bot's review thread is sent to repair once

```gherkin
@SCN844-5
Scenario: A bot's comment follows the head after a repair
  Given a bot's review comment that the controller sent to repair
  And GitHub reports the comment on the new head
  When the controller reads the pull request again
  Then it does not send that comment to repair again
  And a new bot comment on the new head is sent to repair
```

### AC6: A read failure that waiting cannot change stops at once

```gherkin
@SCN844-6
Scenario: GitHub answers a read with 404
  Given GitHub answers a read of the head's checks with HTTP 401, 404 or a 403 that names no rate limit
  When the controller waits for the head's checks
  Then it stops with github_unreadable on that poll
  And the stop names the endpoint and GitHub's error
  And a 5xx answer or a rate-limited 403 is polled again
```

### AC7: The stop at the hour says what happened

```gherkin
@SCN844-7
Scenario: The wait ends at the one-hour limit
  Given checks that are still pending after an hour
  When the controller stops
  Then the checks_failed stop names what was still pending
  And one failed read at the end does not change the reason to github_unreadable
  And a wait in which most reads failed stops with github_unreadable naming the endpoint and the error
```

### AC8: The execute workflow lists every stop reason

```gherkin
@SCN844-8
Scenario: The stop reasons table is complete
  Given the stop reasons the controller can give
  When the person reads workflows/execute/WORKFLOW.md
  Then each of them has a row in the stop reasons table
  And checks_failed is described as checks that failed or did not finish within the hour
```

## Tests

- `scripts/__tests__/headless-controller.test.mjs`: `@SCN844-1` to `@SCN844-8`.
