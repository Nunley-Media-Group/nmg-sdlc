# sdlc-upgrade apply cannot approve a concurrent-validations item: its id contains commas

**Issue**: #828
**Status**: Approved

## Goal

`node scripts/sdlc-upgrade.mjs apply --approve <ids>` splits its value on commas, and a repeated `--approve` replaces the earlier value. The `concurrent-validations` item's id is `concurrent-validations:<id>,<id>,...`, so the command line can never approve it: the id arrives as pieces that match no item, and apply reports nothing for it. Reproduce it in a project whose `steering/manifest.json` has two independent required validations `a` and `b`: `detect` offers `concurrent-validations:a,b`, and `apply --approve concurrent-validations:a,b` leaves the manifest unchanged. An item whose exact id is passed to `--approve` must apply, whether or not the id contains commas, and repeated `--approve` flags must accumulate.

## Non-goals

- No change to any item's id, to the detect report, or to the comma-list form of `--approve` for ids without commas.
- No change to `apply-publication`, which still requires exactly one `--approve` with exactly one id.
- No change to `--kept`.

## Acceptance Criteria

### AC1: An id that contains commas is approved by its exact text

```gherkin
@SCN001
Scenario: The concurrent-validations item applies when its exact id is the --approve value
  Given a detect report with the item "concurrent-validations:a,b"
  When "apply --approve concurrent-validations:a,b" runs
  Then the item's result is "applied"
  And validations a and b are flagged concurrent in steering/manifest.json
```

### AC2: An id that contains commas is approved inside a comma list of ids

```gherkin
@SCN002
Scenario: The concurrent-validations item applies when its exact id is listed with other ids
  Given a detect report with the items "sdlc-models-legacy" and "concurrent-validations:a,b"
  When "apply --approve sdlc-models-legacy,concurrent-validations:a,b" runs
  Then both items' results are "applied"
```

### AC3: Repeated --approve flags accumulate

```gherkin
@SCN003
Scenario: Each --approve flag adds to the approved ids
  Given a detect report with the items "sdlc-models-legacy" and "concurrent-validations:a,b"
  When "apply --approve sdlc-models-legacy --approve=concurrent-validations:a,b" runs
  Then both items' results are "applied"
```

### AC4: Only the exact id approves the item

```gherkin
@SCN004
Scenario: A part of a comma-holding id does not approve the item
  Given a detect report with the item "concurrent-validations:a,b"
  When "apply --approve concurrent-validations:a" runs
  Then no result names the item
  And steering/manifest.json is unchanged
```

## Tests

- `scripts/__tests__/upgrade-redesign.test.mjs`, `apply --approve with an id that contains commas (#828)`: one test per scenario, citing `@SCN001` to `@SCN004`.
