# Parallel controllers start device validations they cannot get devices for, and the implement gate times out at 60 min

**Issue**: #833
**Status**: Approved

## Goal

Five controllers ran their implement gates at once in one project. Each gate's device validation (about an hour) started at once and queued, inside its own command, for the project's two device pairs. One run held both pairs; the others waited in their commands until a 60-minute limit cancelled them, and a gate ended Incomplete although nothing in its own change had failed. The heavy-job pool counts machine capacity, not devices, so it let all five start.

Reproduction: two gates on one machine run a validation that needs the same devices. Both commands start at the same time.

A validation can now declare `"exclusive": "<name>"` in `steering/manifest.json`. Before its command starts, the gate waits for the machine-wide resource of that name: one holder at a time, across every project, worktree and session on the machine, first come first served. The command starts only once the gate holds the resource, so no limit that the command or the coverage run carries counts the wait. In a gate the controller runs, the wait has no deadline.

The implement worker's own run (`sdlc-verify-steering.mjs --stage implement`) is inside a worker session that has a time limit (three hours, and the limit of the worker's shell call), so that run never waits: when the resource has a holder or an earlier waiter, the validation is not run and is recorded `left_for_verify`, as a `preparedBy: "verify"` validation is. It caps no ceiling there, and the gate the controller runs at the same head waits for the resource and runs it. When the resource is free, the implement run takes it and runs the command. The gate takes the resource before heavy-job capacity, so a gate that waits for a device holds no pool capacity. A holder whose process is dead loses the resource to the next waiter; a live holder never does.

The coverage run executes the project's coverage command in place of the opted-in validations' own commands, so `exclusive` on a `selection: true` validation needs `afterCoverage: true` (the device-run form, whose own command runs); without it the manifest is refused.

## Non-goals

- Counting devices: a resource has one holder. A project with two independent device sets declares two names.
- Per-project names: a name is machine-wide, so two projects that declare the same name share the resource.
- A new ledger category, a board row or a `sdlc-heavy-pool.mjs` option for exclusive resources.
- Any change to the heavy-job pool or to a validation that declares no `exclusive`.

## Acceptance Criteria

### AC1: Two gates that need the same exclusive validation run it one after the other

```gherkin
@SCN833-1
Scenario: Gates that declare the same exclusive resource never overlap
  Given two worktrees of projects whose validation declares "exclusive": "devices"
  When both gates reach that validation at the same time
  Then the second command starts only after the first has ended
  And both gates pass
  And the result that waited records exclusive.name "devices" and a waitedMs above zero
  And the resource has no holder and no waiter afterwards
```

### AC2: A gate that waits for the resource is not ended by the wait and holds no heavy capacity

```gherkin
@SCN833-2
Scenario: The wait for an exclusive resource is outside the command and the heavy-job pool
  Given another process holds the exclusive resource "devices"
  And a gate whose validation declares "exclusive": "devices" and "heavy": true
  When the gate reaches that validation
  Then the command has not started and no heavy-job capacity is taken while the resource is held
  And the gate explains which holder it waits for
  And once the holder releases the resource the command runs and the gate passes
```

### AC3: A dead holder loses the resource; cancelling a wait leaves it with its holder

```gherkin
@SCN833-3
Scenario: A dead holder is reclaimed and a cancelled waiter leaves no ticket
  Given the exclusive resource "devices" is on record for a process that is no longer running
  When a gate needs "devices"
  Then it takes the resource without waiting for a person
  Given a live holder of "devices"
  When a waiting gate is cancelled
  Then its validation is recorded incomplete, the live holder still holds the resource and no ticket is left
```

### AC4: An invalid `exclusive` value is refused

```gherkin
@SCN833-4
Scenario: The manifest accepts a resource name and refuses anything else
  Given a validation with "exclusive": "devices"
  When steering loads
  Then the runtime exposes the name
  Given a validation whose "exclusive" is true, empty, a path or a list
  When steering loads
  Then it fails with steering_validation_invalid
  Given a validation with "selection": true, no "afterCoverage" and an "exclusive" name
  When steering loads
  Then it fails with steering_validation_invalid
```

### AC5: The implement-stage run never waits for the resource

```gherkin
@SCN833-5
Scenario: A busy resource leaves the validation for the controller's gate
  Given another process holds the exclusive resource "devices"
  When the implement-stage run reaches a validation that declares "exclusive": "devices"
  Then the command does not start and the run does not wait
  And the result is left_for_verify with exclusive.name "devices" and busy true, listed under leftForVerify, and caps no ceiling
  And the run explains that the validation is left for the controller's gate
  When the controller's gate runs at the same head
  Then it waits for the resource, runs the command and passes
  Given the resource is free
  When the implement-stage run reaches the validation
  Then it takes the resource and runs the command
```

### AC6: A waiter whose ticket is removed keeps its place

```gherkin
@SCN833-6
Scenario: A ticket removed from outside is written again
  Given a waiter for the exclusive resource "devices"
  When its ticket file is removed while it waits
  Then the waiter writes the ticket again with its first time
  And it takes the resource once the holder releases it
  When the resource's whole directory is cleared while another waiter waits
  Then that waiter takes the resource
```

## Tests

- `scripts/__tests__/exclusive-resource.test.mjs`: `@SCN833-1` to `@SCN833-6`.
