# After upgrading to 5.0.0 there is no test map, so every implement stage runs the whole suite and stops at its time limit

**Issue**: #832
**Status**: Approved

## Goal

A project that has just been upgraded to 5.0.0 has a per-test coverage command (`steering/test-coverage.json`) and no
`<git-common-dir>/nmg-sdlc/test-map.json`. Every controller's implement worker then runs
`sdlc-verify-steering.mjs --stage implement` as a whole-suite run (`no_test_map`) inside its own session. In miledar
that run takes hours, hits the session's command time limit, and the stage stops. Five issues started together ran
five whole-suite runs side by side.

The controller (`scripts/sdlc-execute.mjs`) must record the test map itself, before it starts the implement worker:

- When the project selects tests (`selection` in `steering/manifest.json` and a validation with `selection: true`),
  has a valid coverage command, and has no recorded test map, the controller runs the coverage command once over the
  whole suite, with no time limit, and records the map and the per-test results from its report.
- The run is taken under a repository-wide lock in `<git-common-dir>/nmg-sdlc/`. A controller that finds the lock held
  waits for it, then uses the map the holder recorded; it starts no coverage run of its own.
- A run that produces no readable coverage report stops the delivery with `test_map_failed` before any implement
  worker starts. Controllers that waited for that run stop with the same reason and do not run the suite again.

## Non-goals

- Recording the map from `/sdlc-upgrade-project`: the first controller records it.
- Changing how the gate selects tests, reuses results or updates the map from its own runs.
- Recording the map inside `sdlc-verify-steering.mjs`: a run started by hand without a map still runs the whole suite.
- Making controllers that are already in their implement stage wait.

## Acceptance Criteria

### AC1: The first controller records the map before implement selects tests

```gherkin
Scenario: A project with a coverage command and no test map
  Given a project that selects tests, has a coverage command and has no test map
  When a controller reaches its implement stage
  Then the coverage command runs once over the whole suite before the implement worker starts
  And the test map holds the tests of its report
  And the implement stage's selection is not whole for no_test_map
```

### AC2: Controllers that start together share one whole-suite run

```gherkin
Scenario: Several controllers start with no test map
  Given a project that selects tests, has a coverage command and has no test map
  When several controllers reach their implement stage at the same time
  Then exactly one whole-suite coverage run happens
  And the other controllers wait for it and then use the recorded map
```

### AC3: Nothing runs when the map is not needed

```gherkin
Scenario: The map is already recorded, or the project cannot use one
  Given a project whose test map is recorded, or that has no coverage command, or that selects no tests
  When a controller reaches its implement stage
  Then no coverage run happens and the implement worker starts
```

### AC4: A run without a report stops the delivery

```gherkin
Scenario: The whole-suite coverage run writes no readable report
  Given a project that selects tests, has a coverage command and has no test map
  And its coverage command exits without a readable report
  When a controller reaches its implement stage and another waits for it
  Then both stop at implement with test_map_failed before any implement worker starts
  And only one coverage run happened
```

## Tests

- AC1, AC2, AC3, AC4: `scripts/__tests__/headless-test-map.test.mjs` (`the test map is recorded once before implement (#832)`)
