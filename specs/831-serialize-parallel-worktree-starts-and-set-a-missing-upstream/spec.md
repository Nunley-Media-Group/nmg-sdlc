# Parallel sdlc-execute starts race on .git/config and one worktree fails with worktree_create_failed

**Issue**: #831
**Status**: Approved

## Goal

Starting several issues at once (`node scripts/sdlc-execute.mjs #574 #575 #576 #577 #578`) runs one
`git worktree add --track -b` per issue in the same repository. Git takes the `.git/config` lock without waiting, so
one of them can lose it: its branch is created without `branch.<name>.remote` and `branch.<name>.merge`, no worktree
is made, and start stops with `branch_checkout_failed ... worktree_create_failed`.

`ensureWorktree` (`scripts/sdlc-worktree.mjs`) must create every worktree when several start at once, and must set
the upstream of an issue branch that exists without one instead of stopping.

- Worktree creation is serialized per repository with the shared-state lock under `<git-common-dir>/nmg-sdlc/`.
- The worktree is created without writing configuration; the upstream is set afterwards, and a write that fails
  because another process holds the `.git/config` lock is tried again for a bounded time.
- A branch (new, existing locally, or already in a worktree) that has no upstream configuration and exists on
  `origin` gets `origin/<branch>` as its upstream.

## Non-goals

- Changing the upstream of a branch that already has one.
- Giving an upstream to a branch that does not exist on `origin` yet.
- Serializing worktree setup commands, removal, or any other Git operation.
- Changing the `ensureWorktree` result shape or the reason codes of `start-issue.mjs`.

## Acceptance Criteria

### AC1: Several starts at once all get a worktree

```gherkin
Scenario: Worktrees created concurrently all succeed
  Given five issue branches that exist on origin
  When five processes each create the worktree of one branch at the same time
  Then every process succeeds
  And every branch has its worktree and tracks its origin branch
```

### AC2: A held config lock is retried

```gherkin
Scenario: The config lock is held while a worktree is created
  Given another process holds the .git/config lock
  When the worktree of a branch that exists on origin is created
  And the lock is released while the creation waits
  Then the worktree is created and the branch tracks its origin branch
```

### AC3: A config lock that is never released

```gherkin
Scenario: The config lock stays held
  Given the .git/config lock is never released
  When the worktree of a branch that exists on origin is created
  Then it fails with worktree_create_failed after a bounded number of attempts
  And once the lock is gone, creating the worktree again reuses it and sets the upstream
```

### AC4: A branch without upstream configuration

```gherkin
Scenario: Start finds the issue branch without upstream configuration
  Given the issue branch exists locally and on origin
  And it has no branch.<name>.remote or branch.<name>.merge configuration
  When start runs for the issue
  Then start passes
  And the branch tracks its origin branch
```

## Tests

- AC1, AC2, AC3: `scripts/__tests__/sdlc-worktree.test.mjs` (`ensureWorktree under contention (#831)`)
- AC4: `scripts/__tests__/start-issue-controller.test.mjs` (`sets the upstream of an issue branch that has none (#831)`)
