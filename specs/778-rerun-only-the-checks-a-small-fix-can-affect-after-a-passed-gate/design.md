# Design: Rerun only the checks a small fix can affect after a passed gate

**Issue**: #778
**Date**: 2026-12-09
**Status**: Approved
**Author**: Claude Code
**Related Spec**: specs/650-make-delivery-fast-validate-in-implement-carry-passed-results-forward-and-show-where-the-time-went/

## Overview

Two changes to the pre-merge runner (`runSteeringValidations` in `src/sdlc-verification-runtime.mjs`), both built on the existing carry context (`carryContext`: a record at a clean ancestor head for the same spec and steering, with `paths` = paths changed since, minus docs, the report, `.nmg-sdlc/` and version-only files, and `changedSince` = every path changed since):

1. **Per-validation carry (AC1, AC2).** `carriable` drops its `matches(path, fallbackPathsOf(runtime))` clause. `dependsOn` is unchanged: a validation that declares neither a `changed_paths` condition nor bound surface sources depends on every path, so it still runs on any counted change.
2. **Per-test reuse for opted-in validations and the coverage command (AC3 to AC6).** A new module `src/sdlc-test-reuse.mjs` keeps the per-test coverage of the last passing gate and plans which selected tests run again.

## Architecture

### Reuse record

After a gate run whose coverage check is `checked`, with no selection rejection, every applicable opted-in validation passed and a clean tree, the runner writes `.nmg-sdlc/verification/<key>/test-reuse.json`:

```json
{ "schemaVersion": 1, "headSha": "<sha>", "steeringHash": "...", "specHash": "...",
  "tests": { "<selected id>": { "passedAt": "<sha>", "report": [{ "id": "...", "file": "...", "lines": {} }] } },
  "executableLines": {} }
```

`report` holds the coverage-report tests whose `file` is the path the id names. Any other run outcome removes the record (AC6). A record over 32 MiB is not written, so the next run reuses nothing.

### Reuse plan

`planTestReuse({ carry, record, earlier, selection, validations })` returns `{ fromHeadSha, run, reused: [{ test, fromHeadSha }], rerun: [{ test, reason }], doubt }`. No test is reused (every selected test is in `rerun`, `doubt` names why) unless all hold:

- a carry context exists and the record's `headSha`, `steeringHash` and `specHash` equal its head and the current hashes;
- the earlier artifact's selection was `selected` with no rejection, its coverage check was checked, and each applicable opted-in validation (other than `afterCoverage` ones) has an earlier entry that `carriable` would accept apart from `dependsOn` (passed, clean tree at that head, same configuration hash);
- every path in `carry.paths` is either the file of a selected test or a line-hit file of an earlier test still selected now (otherwise `doubt: "unknown_changed_path: <path>"`, AC4).

Then each selected test runs again with a reason when it was not in the earlier run (`not_run_before`), its id does not name exactly one file with tests in the record (`dependencies_unknown`), its file is in `carry.paths` (`test_changed`), or a recorded test of it hit a file in `carry.paths` (`depends_on_changed: <path>`). Every other selected test is reused, with its `passedAt`. A changed configuration file or lockfile is never in a report, so it falls under `unknown_changed_path`.

### Running

- An opted-in validation without `afterCoverage` that `carriable` + `selectionCarries` do not carry gets `args.concat(run)`. With an empty `run` it does not run: its earlier passed result is recorded like a carried one, with `reused` and `carried: { fromHeadSha }`. Each opted-in entry records `tests: { ran, reused }`.
- An `afterCoverage` validation keeps today's behavior (every selected test, or carried whole).
- The coverage command runs only `run` (not at all when it is empty). The coverage check then merges: the fresh report's tests, plus the recorded tests of each reused id with every file in `carry.changedSince` removed from their lines; `executableLines` is the fresh set plus the recorded set without `carry.changedSince` files. The changed-line computation (`changedLines` against the merge base at the current head) and the hit/uncovered decision are unchanged (AC5).
- `--fresh true` (`reuse: false`) and the full tier read no prior result, so there is no carry context and nothing is reused (FR3).

## API / Interface Changes

- `selectionPreview` and `explainSelection` take `carried` (validation id to head) and `reuse` (the plan). Each carried validation's reason is `carried: passed at <sha>, nothing it depends on changed`; an opted-in validation's reason names `runs <n> of the <m> selected test(s); <k> reused from <sha>`. The preview gains `reuse: { fromHeadSha, run, reused, rerun, doubt }`; the explanation lists reused tests and each rerun reason under Tests.
- The gate artifact's `selection` gains `reuse` (same shape).

## Data / Storage Changes

New runtime file `.nmg-sdlc/verification/<key>/test-reuse.json` (git-ignored runtime state).

## State and UI Behavior

`/sdlc-execute`'s gate preview lines already print each validation's reason, so carried validations and partial test runs appear there without a controller change.

## Alternatives Considered

- Reusing per-line coverage of changed files by mapping moved lines through the diff: rejected; a file changed since the earlier head always takes its coverage from a fresh run, which is simpler and as strict as a full run.
- Inferring fixture use from file names in tests: rejected as a guess; doubt runs everything.

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #778 | 2026-12-09 | Initial feature spec |
