# Review instructions

These rules tune code review for this repository. Claude Code's `/code-review` and GitHub Code Review read this file,
and the nmg-sdlc verify stage's review lenses follow it. They change what gets reported, never what the specs require.
Edit them to fit the project.

## What Important means here

Reserve Important for a defect that breaks behavior a user or caller depends on: wrong results, lost or corrupted data,
a crash or hang on a reachable path, a security hole, or a broken contract with existing callers. Everything else,
including style, naming, and missing polish, is a nit at most.

<!-- nmg-sdlc:hydrate important-examples -->

## Cap the nits

Report at most five nits per review, and only where the fix is clear. The cap limits nits and nothing else: a defect
that repeats in several places is reported with every instance's `file:line`, never collapsed into a count.

## Do not report

- Anything under `specs/` or `.nmg-sdlc/`: specs are reviewed against the issue, and `.nmg-sdlc/` is local runtime state
  that is never committed.
- Version and changelog bookkeeping that the delivery flow writes.

<!-- nmg-sdlc:hydrate do-not-report -->

## Always check

<!-- nmg-sdlc:rule every-instance -->
- A defect is reported at every instance, not once. When a change breaks a rule, search the change and the code it
  reaches for each other place the same rule is broken, and report each one.

<!-- nmg-sdlc:rule evidence -->
- Every behavior claim cites the `file:line` that shows it. A finding without that citation is not reported.

- New or changed error and edge paths: does each one leave the program in a correct state?
- Changes to a public interface, command, or file format: do existing callers still work?
- Anything that deletes, overwrites, or sends data outside the project.

<!-- nmg-sdlc:hydrate path-bars -->

<!-- nmg-sdlc:hydrate project-rules -->
