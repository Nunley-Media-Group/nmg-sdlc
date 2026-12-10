# Follow-ups from #832

**Issue**: #850
**Status**: Approved

## Goal

The review of #832 (the controller records the repository's first test map before its implement worker selects
tests) left non-blocking findings in `scripts/sdlc-execute.mjs` and `src/sdlc-test-map-bootstrap.mjs`. This change
repairs them:

- A controller stopped by SIGINT or SIGTERM while it records the map, or waits for another controller's recording,
  left the whole-suite coverage run going. The controller now aborts that run, releases the lock and stops with
  `test_map_failed` before the signal ends it.
- A whole-suite run that a signal ended was recorded as the first map whenever its report parsed, and a non-zero exit
  was never mentioned. A signal-ended run now records nothing (in the first recording and in the gate's own coverage
  run), and a non-zero exit is named beside the recorded test count.
- A controller that waited for a failed recording cited `.nmg-sdlc/verification/test-map.log`, which exists only in the
  worktree of the controller that ran the suite. The outcome file `test-map-record.json` now holds the log's absolute
  path (`log`, or `null` when no log was written), and every stop cites that.
- A delivery started with `--from review` or `--from deliver` never recorded the map. It now records it before its
  first gate.
- A recording run that reports no tests was noted only by a controller that waited. The controller that ran it now
  notes it too.
- Every delivery's ledger got a `test-map` run, even when nothing ran or waited. The ledger run now starts only when
  the controller records or waits.
- A failure to write the per-test results after the map was written stopped the holder with `test_map_failed`, while
  every waiter carried on. The map now stands and the holder carries on.
- `recordingPlan` counted every validation with `selection: true`. It now counts only those that run at the `change`
  tier, as the gate does.
- The `execute` surface of `steering/manifest.json` did not list `src/sdlc-test-map-bootstrap.mjs`.
- The documentation said only the test-layer migration sets `NMG_SDLC_COVERAGE_ALL` and that the coverage command
  always has a one-hour timeout.
- No test covered the empty report, a dead holder's lock, or the heavy-job slot of the first recording.

## Non-goals

- Stopping an implement or review worker, or the gate, when the controller gets a signal: outside the first
  recording a signal ends the controller as before.
- Forwarding a signal from the multi-issue parent or from the process that starts the plugin snapshot's controller.
- Evaluating a validation's `when` condition in `recordingPlan`: the map serves later changes too.
- Listing every module the controller imports in the `execute` surface.
- Changing a statement in the spec of #712 that an earlier change (the gate's whole-suite run) made false.

## Acceptance Criteria

### AC1: A stopped controller ends its whole-suite run

```gherkin
Scenario: SIGTERM arrives while the controller records the test map
  Given a controller whose whole-suite coverage run is in progress
  When the controller process gets SIGTERM
  Then the coverage command's process is stopped and the recording lock is released
  And the controller's stop report says test_map_failed and the process ends by SIGTERM
  And the next controller starts exactly one new whole-suite run
```

### AC2: A signal-ended run records nothing and a non-zero exit is named

```gherkin
Scenario: The whole-suite coverage run ends abnormally with a readable report
  Given a project that selects tests, has a coverage command and has no test map
  When the first recording's run is ended by a signal after it wrote a report
  Then the result is failed, names the signal and the map is not recorded
  When the gate's own coverage run is ended by a signal after it wrote a report
  Then the gate records no map from it
  When the first recording's run exits non-zero with a readable report
  Then the map is recorded and the controller's note names the exit status
```

### AC3: A failed recording cites the log where it was written

```gherkin
Scenario: A controller in another worktree waited for a failed recording
  Given two worktrees of one repository with no test map
  And the coverage run of the controller in the first worktree gives no readable report
  When the controller in the second worktree waited for it
  Then both stop with test_map_failed and cite the absolute path of the log in the first worktree
  And test-map-record.json holds that path
  And a recording that fails before any run cites no log
```

### AC4: A delivery started with --from records the map before its first gate

```gherkin
Scenario: /sdlc-execute #N --from review on a project with no test map
  Given a project that selects tests, has a coverage command and has no test map
  When a controller started with --from review or --from deliver runs
  Then the whole suite runs once and the map is recorded before the gate starts
```

### AC5: A run that reports no tests is noted by the controller that ran it

```gherkin
Scenario: The whole-suite coverage run reports no tests
  Given a project whose coverage command reports no tests
  When a controller reaches its implement stage
  Then it notes that the test map was not recorded and why
  And the implement worker starts
```

### AC6: The ledger gets a test-map run only when the controller records or waits

```gherkin
Scenario: The map is already recorded
  Given a project whose test map is recorded
  When a controller reaches its implement stage
  Then its ledger has no test-map run
  And a controller that records the map has one
```

### AC7: A failed write of the per-test results leaves the recorded map standing

```gherkin
Scenario: The map is written and the per-test results cannot be
  Given a project with no test map whose test-results.json cannot be written
  When a controller reaches its implement stage
  Then the map is recorded, the note says the results were not written
  And the implement worker starts
```

### AC8: Only a selecting validation of the change tier asks for a recording

```gherkin
Scenario: The only selecting validation runs at the full tier
  Given a project whose only validation with selection: true has tier full, beside a change-tier validation
  When a controller reaches its implement stage
  Then no coverage run happens
```

### AC9: The execute surface and the documentation name the first recording

```gherkin
Scenario: Reading the manifest and the documents
  Given steering/manifest.json, README.md, references/steering-schema.md, references/verification-scope.md,
    workflows/execute/WORKFLOW.md and workflows/upgrade-project/references/test-layer-migration.md
  Then the execute surface lists src/sdlc-test-map-bootstrap.mjs
  And each document that names NMG_SDLC_COVERAGE_ALL says a whole-suite run of the gate and the first recording set it
  And references/steering-schema.md says the first recording has no time limit beside the one-hour timeout
  And README.md and workflows/execute/WORKFLOW.md say the test_map_failed evidence is the log of the controller that ran the suite
```

### AC10: The first recording takes heavy-job capacity, and a dead holder's lock is taken over

```gherkin
Scenario: A heavy coverage command and a lock left by a dead controller
  Given a project whose coverage command is marked heavy, with no test map
  And the recording lock names a process that no longer runs
  When a controller reaches its implement stage
  Then it takes the lock, holds a heavy-job slot for the run and releases it
  And the map is recorded by one whole-suite run
```

## Tests

- AC1 to AC10: `scripts/__tests__/headless-test-map-followups.test.mjs` (`follow-ups to the first test-map recording (#850)`)
