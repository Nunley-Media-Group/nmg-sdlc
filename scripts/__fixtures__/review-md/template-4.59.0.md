# Review instructions

These rules tune code review for this repository: Claude Code's `/code-review` and GitHub Code Review read this
file, and the nmg-sdlc verify stage's `correctness` lens follows it. They change what gets reported, not what the
specs require. Edit them to fit the project; nmg-sdlc never overwrites this file.

## What Important means

Reserve Important for a defect that breaks behavior a user or caller depends on: wrong results, lost or corrupted
data, a crash or hang on a reachable path, a security hole, or a broken contract with existing callers. Everything
else, including style, naming, and missing polish, is a Nit at most.

## Do not report

- Anything under `specs/` or `.nmg-sdlc/`: specs are reviewed against the issue, and `.nmg-sdlc/` is local runtime
  state that is never committed.
- Generated files, build output, vendored code, and lockfiles.
- Formatting, lint, type, and test failures the project's registered validations already catch.
- Version and changelog bookkeeping that the delivery flow writes.

## Nits

Report at most five nits per review, and only where the fix is clear. Say "plus N similar" instead of listing
repeats.

## Always check

- New or changed error and edge paths: does each one leave the program in a correct state?
- Changes to a public interface, command, or file format: do existing callers still work?
- Anything that deletes, overwrites, or sends data outside the project.
