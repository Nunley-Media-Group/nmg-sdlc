# Issue-dependency detector reads "#N did not change ..." as a blocked-by clause

**Issue**: #829
**Status**: Approved

## Goal

`sdlc-upgrade.mjs detect` proposed the edge "#478 blocked by #221" from a line of an issue body that states a fact about #221: "#221 did not change API dependencies". Reproduce it by calling `parseLegacyDependencyEvidence` from `scripts/issue-dependencies.mjs` with a prose line in which a sequencing word comes before such a statement, for example `After review, #221 did not change API dependencies`: it returns a `blockedBy` edge to #221. A prose line orders two issues only when the sequencing word applies and the reference is what it points at. The parser must propose no edge when the reference is the subject of a negated or past-tense statement, or when the sequencing word itself is negated (`Not blocked by #5`).

## Non-goals

- No change to closed legacy field lines (`Depends on: #7`, `Blocked by: #5`): a field is an explicit declaration and keeps every local reference.
- No general tense detection: a past-tense main verb with no auxiliary (`#5 landed`) is not recognized.
- No change to how `sdlc-upgrade.mjs` turns evidence into proposals, or to the official blocked-by client.

## Acceptance Criteria

### AC1: A reference that is the subject of a negated or past-tense statement proposes no edge

```gherkin
@SCN001
Scenario: "#N did not change X" is not dependency evidence
  Given an issue body with the line "#221 did not change API dependencies"
  And bodies where a sequencing word comes before such a statement, such as "After review, #221 did not change API dependencies" and "After #5 was merged the API changed"
  When legacy dependency evidence is parsed from each body
  Then no edge is returned
  And no finding is returned
```

### AC2: A negated sequencing word proposes no edge

```gherkin
@SCN002
Scenario: "Not blocked by #N" is not dependency evidence
  Given issue bodies "Not blocked by #5", "This no longer depends on #5" and "It isn't blocked by #5"
  And bodies where another sequencing word comes earlier on the line, such as "After discussion, this is not blocked by #5"
  When legacy dependency evidence is parsed from each body
  Then no edge is returned
  And no finding is returned
```

### AC3: Genuine sequencing clauses and field lines still propose edges

```gherkin
@SCN003
Scenario: Ordering clauses are kept
  Given issue bodies "After #5 lands", "Blocked by #5, which has not landed", "Not urgent, but blocked by #5" and "Blocked by: #5 was reopened"
  When legacy dependency evidence is parsed from each body
  Then each returns one blockedBy edge to #5 with the original line as its source
```

## Tests

- `scripts/__tests__/issue-dependencies.test.mjs`, `#829 negated and past-tense mentions`: one test each for AC1 (`@SCN001`), AC2 (`@SCN002`) and AC3 (`@SCN003`).
