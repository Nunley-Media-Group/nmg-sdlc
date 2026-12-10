# sdlc-upgrade test for an unremovable AGENTS.md fails when run as root

**Issue**: #834
**Status**: Approved

## Goal

`scripts/__tests__/sdlc-upgrade.test.mjs` "restores CLAUDE.md when AGENTS.md cannot be removed" makes AGENTS.md unremovable with `chmod 0o555` on the project directory. A process running as root ignores that mode, so the removal succeeds, the `agents-to-claude-md` item reports `applied`, and the test fails. Reproduce it by running that test as uid 0 (cloud sessions and many CI containers). The test must simulate the removal failure without file permissions, so it passes for any user and still proves the restore path.

## Non-goals

- No change to `scripts/sdlc-upgrade.mjs`: the restore behavior is already correct.
- No change to any other test.

## Acceptance Criteria

### AC1: The removal-failure test passes for root and for a normal user

```gherkin
@SCN001
Scenario: CLAUDE.md is restored when AGENTS.md removal fails, whoever runs the test
  Given a project with an untracked AGENTS.md and a CLAUDE.md
  And the test runs as root or as a normal user
  When the agents-to-claude-md item is applied and removing AGENTS.md fails
  Then the item's status starts with "failed:"
  And CLAUDE.md holds its original content
  And AGENTS.md is kept with its original content
```

### AC2: The removal failure does not depend on file permissions

```gherkin
@SCN002
Scenario: The removal failure is simulated by making the unlink of AGENTS.md throw
  Given the removal-failure test
  When it makes AGENTS.md unremovable
  Then it makes fs.unlinkSync throw for that project's AGENTS.md path only
  And it changes no file or directory mode
```

## Tests

- `scripts/__tests__/sdlc-upgrade.test.mjs`, `agents-to-claude-md` › "restores CLAUDE.md when AGENTS.md cannot be removed" proves AC1 (`@SCN001`) and AC2 (`@SCN002`).
