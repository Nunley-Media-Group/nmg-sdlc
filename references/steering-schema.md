# Steering Runtime Schema

**Consumed by**: `draft-issue`, `write-spec`, `onboard-project`, `upgrade-project`, `write-code`, `verify-code`, and `open-pr`.

`steering/manifest.json` is the only registration authority for managed modules, project snippets, trusted project extensions, providers, and deterministic validations. Consumers fail closed when the manifest is missing or invalid; they never fall back to `steering/product.md`, `steering/tech.md`, or `steering/structure.md`.

## Layout and Ownership

| Path | Owner | Contract |
|------|-------|----------|
| `steering/manifest.json` | Project | Versioned registration data and managed-file hashes |
| `steering/modules/{product,tech,structure,verification}.mjs` | Plugin-managed copies | Exactly four frozen v1 descriptors; replaced only when manifest-marked and approved |
| `steering/snippets/*.md` | Project | Loaded only through explicit manifest registrations and prompt-registry consumers |
| `steering/extensions/*.mjs` | Project | Trusted provider modules with exact declared exports |
| `steering/retrospective.md` | Project | Independently maintained by `/sdlc-run-retro`; never managed runtime content |

Unknown files are preserved and are not loaded implicitly.

## Manifest v1

The manifest has exactly `schemaVersion`, `runtimeVersion`, `managedFiles`, `modules`, `snippets`, `extensions`, and `validations`, plus the optional `worktree`, `changelog`, `fullGreen`, `selection`, `surfaces`, `cloud`, and `capabilities` keys described under Optional Settings and Scoped Selection. Unknown keys fail. All registered paths are POSIX project-relative regular files under their allowed `steering/` subtree; traversal, absolute paths, and symlink escape fail.

- `managedFiles[]`: `{ path, template, sha256 }` for exactly the four module copies.
- `modules[]`: `{ id, role, path }` for exactly `product`, `tech`, `structure`, and `verification`.
- `snippets[]`: `{ id, path, consumers, slot, order }`. Consumers and slots must be allowed by the prompt registry. Provenance, ordering, placeholders, hashes, provider identity, source confinement, and non-empty bodies use the shared renderer. Prompt composition has no byte ceiling. `byteBound` is not part of the manifest or fragment schema and fails as an unknown key; there is no legacy compatibility or enforcement path. Initialize and migration writers validate the exact input key set and canonicalize accepted records before returning any plan actions or manifest output.
- `extensions[]`: `{ id, path, providers }`. The module exports one frozen `extension` descriptor whose id and provider keys exactly match.
- `validations[]`: `{ id, provider, required, when, config }`, plus the optional `tier`, `heavy`, `exclusive`, `concurrent`, `selection`, `afterCoverage`, `fallbackPaths`, `preparedBy`, and `requires` keys described under Validation Tiers. A legacy `timeoutMs` key is accepted and ignored for compatibility; omission is canonical and means no deadline. Provider ids resolve exactly once.

## Optional Settings

Every key in this section is optional. A manifest that declares none of them behaves exactly as before.

- `worktree`: `{ setup?, teardown? }`. Each is a command `{ program, args, cwd?, env? }` run with `shell: false` (a shell is not an allowed program); `cwd` is project-relative and `env` names the environment keys passed through. `setup` runs when an issue worktree is created, for example to create a virtual environment and install dependencies; a failed setup fails the start with `worktree_setup_failed`. On a reused issue worktree, setup runs again when the recorded setup failed, ran no command while one is now declared, or ran a different command than the one now declared. `teardown` runs before a delivered worktree is removed. A spec worktree (`spec/{N}-{slug}`) holds only the spec's Markdown files, so neither command runs for it.
- `cloud`: `{ setup?, session? }`, each a non-empty list of commands in the `worktree` command form. `setup` is what a Claude Code cloud environment installs once, and `session` what each cloud session runs at its start. `node <plugin-root>/scripts/sdlc-cloud-setup.mjs --project .` prints `setup` (or, without it, `worktree.setup`) as the environment's bash setup script, then `session` as a separate script. Commands name only the environment keys they pass through, so the printed script holds no secret or environment value.
- `changelog`: `{ fragments: { dir } }`. Opts the project into changelog fragments: issue N writes one Markdown file `<dir>/<N>.md`, whose bullets end with `(#N)`, and `sdlc-deliver.mjs prepare-version` for issue N assembles only that file into `CHANGELOG.md` and deletes it in the version commit.
- `fullGreen`: `{ actions: [id] }`. The downstream action names, such as `"deploy"`, that require a green `full`-tier record at or after the commit they act on. `sdlc-verify-full.mjs check --action NAME --commit REF` answers whether a commit satisfies one, and fails with `full_green_action_unknown` for an action that is not listed.

An invalid value for one of these keys fails with `steering_manifest_invalid`.

## Validation Tiers

An invalid value for one of these keys fails with `steering_validation_invalid`.

- `tier`: `"change"` or `"full"`. A `change` validation is required before merge. A `full` validation is not: the pre-merge gate records it as skipped, and `/sdlc-verify-full [REF]` runs it on demand and records the result per commit. In a project where no validation declares a tier, every required validation runs before merge.
- `heavy`: `true` or a positive integer cost. It makes the validation take capacity from the host-wide heavy-job pool before it runs: the default cost for `true`, or that many units (a cost above the capacity runs alone). The pool is shared by every project and session on the machine. `~/.nmg-sdlc/config.json` sets it: `heavyJobCapacity` (default: the CPU count) and `heavyJobDefaultCost` (default: half the capacity), or a legacy `heavyJobSlots: N` (capacity N, cost 1). Holders' locks are `~/.nmg-sdlc/heavy-jobs/slot-<k>.lock`. Waiters' tickets are in `~/.nmg-sdlc/heavy-queue/`, served round-robin across projects (by git common directory) and first in, first out within one; a ticket is never served ahead of a blocked one. `NMG_SDLC_HOST_STATE_DIR` relocates that host directory. The configuration is read on every poll. The result records `heavy: { slot, waitedMs }`, plus `cost` when the validation declared one. A dead holder or waiter is reclaimed; a live holder is never expired, and one past an hour is reported as an overrun.
- `exclusive`: a resource name (lower-case letters, digits, `.`, `_` and `-`, at most 64 characters), such as `"devices"`. Declare it on a validation that needs something only one run can use at a time, which the heavy-job pool does not count. Before its command starts, the gate waits for the machine-wide resource of that name: it has one holder at a time across every project, worktree and session on the machine, and waiters are served first come, first served. Two projects that declare the same name share the resource.
  - The wait is before the command, any `preflight` and the heavy-job pool, so no limit of the command counts it and a waiting gate holds no pool capacity. In a gate the controller runs, the wait has no deadline, and the gate prints which holder it waits for.
  - The implement worker's run (`--stage implement`) is inside a worker session that has a time limit, so it never waits. When the resource has a holder or an earlier waiter, the validation is not run: its result is `effectiveStatus: "left_for_verify"` with `exclusive: { name, busy: true }` and `result: null`, listed under `leftForVerify` and treated as a `preparedBy` result is (it caps no ceiling there, is never reused or carried, and is never green at a gate). The gate the controller runs at that head waits for the resource and runs the validation. When the resource is free, the implement run takes it and runs the command.
  - The holder's lock is `~/.nmg-sdlc/exclusive/<name>/holder.lock` and the waiters' tickets are beside it (`NMG_SDLC_HOST_STATE_DIR` relocates the directory). A dead holder or waiter is reclaimed; a live holder is never expired. A waiter whose ticket is removed from outside writes it again with its first time.
  - The result records `exclusive: { name, waitedMs }`. A reused or carried result takes no resource. A cancelled wait is recorded as `incomplete` (`cancelled`) and leaves the resource with its holder.
  - On a `selection: true` validation it needs `afterCoverage: true`, because the coverage run executes the coverage command in place of that validation's own command.
- `concurrent`: a boolean. Flagged validations run side by side, so a batch takes about as long as its slowest member. An unflagged validation never overlaps another: it waits for every running validation to finish, runs alone, and the next one starts after it. A manifest without the key runs one validation at a time.
  - A failure does not cancel the others: each runs to completion and records its own result.
  - A heavy member waits for its cost in pool capacity before its provider starts; a project provider still waits for the required local commands.
  - When the gate is cut off, a validation that has not started is recorded as `incomplete` (`command cancelled`).
  - Results are recorded in manifest order whatever order the members finish in.
- `selection`: `true`, only on a `change`-tier `builtin.command` validation in a manifest that declares the top-level `selection` (see Scoped Selection). The validation runs only the selected tests. Any other value fails.
- `afterCoverage`: `true`, only on a validation that declares `selection: true`. Declare it on a validation whose tests the coverage command does not report line by line, such as a device run or a run against a deployed stack. Any other value, or the key without `selection: true`, fails.
  - It runs outside the coverage run, with the selected tests, and starts at once, side by side with it (as if it were `concurrent: true`), so a device run overlaps the coverage run (#801 AC3). A failing coverage run still fails the gate; the device result is kept for reuse.
  - Its result counts exactly as that of any opted-in validation.
- `fallbackPaths`: only on a `change`-tier `builtin.command` validation. An array of project-relative globs that add to the top-level `selection.fallbackPaths` when the validation opts in with `selection: true`: a change to one runs that validation's whole command.

- `preparedBy`: `"verify"`, the only value. It marks a validation that only the verify worker can prepare, such as one that needs the smoke records. The implement worker's pre-handoff run is `sdlc-verify-steering.mjs --stage implement`. In that run an applicable `preparedBy` validation is not run when its surface is selected or no surface binds it: its result is `effectiveStatus: "left_for_verify"` with `preparedBy` and `result: null`, it takes no heavy-job capacity, it caps no ceiling, and the artifact lists its id under top-level `leftForVerify`, which is present only when a result has that status (the runner prints the same list). A surface-bound validation with no selected surface still passes as `surface_not_selected`, and a selection rejection that affects it still fails it. A run without `--stage` runs the validation at the current head and never reuses or carries a `left_for_verify` result. A head whose only non-passing results are `left_for_verify` routes to verify, and `registeredGateStatus` and the delivery merge check refuse a required applicable `left_for_verify` result, so that head is never green and never merged. `--stage` accepts only `implement`; any other value fails with `invalid_arguments`.
- `requires`: a non-empty list of unique host capabilities the validation needs: the built-ins `hooks` (Claude Code hooks modules run in this session), `tmux` and `docker`, or a name declared in the top-level `capabilities` map. A selected validation whose capability this host lacks runs nothing: its result is `effectiveStatus: "incomplete"` with `unavailableHere: { missing }` and a summary starting `unavailable_here:`, so it can never pass or satisfy the gate. `/sdlc-verify-full` lists such validations under `unavailableHere`, apart from `failing`, and records them with status `unavailable_here`. Nothing about requirements is specific to a language or framework.
- `capabilities` (top level): `{ "<name>": { program, args, cwd?, env? } }`, a probe command per project-named capability, run from the project root; exit 0 within 20 seconds means present. A built-in name cannot be redefined. An unknown name in `requires` fails validation.

  Each result records `tier` (or null) and `selection` (or null): `{ reason, tests, reused }`, where `reason` is `selected`, `whole`, `reused`, `selection_empty` or `surface_not_selected`.

## Scoped Selection

A manifest turns on scoped pre-merge verification with two optional top-level keys. `/sdlc-onboard-project` and `/sdlc-upgrade-project` detect and propose them (`verification-scope.md`). Full-tier runs, and manifests without `selection`, skip everything in this section.

- `selection`: `{ docPaths?, fallbackPaths?, coveragePaths?, rules? }`. The first three are arrays of project-relative globs without a leading `!`. An unknown key fails with `steering_manifest_invalid` (`selection`). A command object (`program` or `args`) fails with `steering_validation_invalid`.
  - `docPaths`: a change whose every path matches one selects nothing. A changed doc path never selects a test.
  - `fallbackPaths`: files whose reach no diff or coverage shows, such as build, dependency, harness or test-runner configuration. A changed path matching one runs every opted-in validation's whole command (`fallback_path: <path>`).
  - `coveragePaths`: the source and test globs the coverage report accounts for. Onboarding and upgrade read it to find tracked files nothing accounts for. The gate does not read it.
  - `rules`: `[{ paths, tests, validation? }]`, each `paths` a non-empty glob list and `tests` a non-empty list of test ids. A changed path matching `paths` selects `tests` (`rule: <globs>`). With `validation`, the tests run only in that validation, which must be declared (otherwise `steering_manifest_invalid`, `selection.rules`). Use a rule for a dependency coverage cannot see: a test that reads a fixture, a device run, a test whose code runs in a child process.
- `surfaces`: a non-empty array of `{ id, sources, validations? }`. `id` matches `^[a-z0-9][a-z0-9.-]*$` and is unique, `sources` is a non-empty array of globs, and `validations` names declared validation ids that do not set `selection: true`. A validation named in a surface's `validations` runs only when a changed path matches one of that surface's `sources`; otherwise it passes as `surface_not_selected`. Violations fail with `steering_manifest_invalid` (`surfaces`).

**The selection** (#820) is a function of the changed paths, with no model call: the same change always selects the same tests, and each selected test records its reasons. A test is selected when:
1. it is itself a changed test file (`test_changed`);
2. the test map records that it depends on a changed path (`depends_on: <path>`);
3. a `rules` entry maps a changed path to it (`rule: <globs>`);
4. a changed path the map does not know, a new file, is placed before any test runs (`new_file: <path>`): the tests the implement handoff names for the checklist rows that file satisfies, and the tests whose files reference it by path or module name (generic stems such as `index` or `utils` are matched with their parent directory). The placement is written to the map at once, marked as not yet proven, and the run's own coverage replaces it.

Every opted-in suite runs whole (`whole: true`, with `wholeReasons`) when a changed path matches `fallbackPaths`, when the repository has no test map yet (`no_test_map`), when `steering/test-coverage.json` is missing or invalid (`no_coverage_command`, because nothing records which test reaches which file), or when a changed source file is reached by no recorded, named or referencing test (`unmapped: <path>`). An unmapped file usually means code was added without a test.

**The test map** is `<git-common-dir>/nmg-sdlc/test-map.json`, shared by every worktree of the repository: `{ version: 1, tests: { <id>: { file, deps, known, at } } }`, where `deps` is the test's own file, every file its coverage `lines` touch, and every path its report lists in `reads`, and `known` is the report's `dependenciesKnown`. The gate writes it from the coverage report of its own run (the per-test `coverage` command of `steering/test-coverage.json`, with the tests that run appended), so no test runs twice to produce it. The first recording is the controller's (#832): when a project that selects tests and has a valid coverage command has no map, `scripts/sdlc-execute.mjs` runs the coverage command once over the whole suite, with no time limit, before it starts the implement worker, and records the map and the per-test results from its report. That run holds the lock `test-map-record.held.json` beside the map, so controllers that start together wait for it and use its map instead of each running the whole suite; its outcome is `test-map-record.json`, and a run with no readable report stops the holder and every controller that waited for it with `test_map_failed`. It keeps at most 50 000 tests, the oldest dropped first.

**The coverage command.** The command takes heavy-job capacity only when test-coverage.json marks it `"heavy": true` or `"heavy": <cost>` on the `coverage` command; an unmarked command starts at once. It runs in its own process group with the scrubbed environment of a `builtin.command` (the safe keys, `NMG_SDLC_COVERAGE_OUTPUT` naming a fresh per-run report file, `NMG_SDLC_COVERAGE_DEPENDENCIES=1`, and the opted-in validations' declared `env`, never `NMG_SDLC_COVERAGE_ALL`, which only the test-layer migration sets to ask for every test), a one-hour timeout and the gate's abort signal. A timeout stops the whole group at once, and the gate settles even when a descendant still holds the command's output. An abort sends the group SIGTERM and waits up to 5 seconds before SIGKILL, so a shell's `EXIT` trap can release its locks. An aborted run leaves the opted-in results `incomplete` with reason `coverage_cancelled`, and a timeout or a v1 report on stdout over 256 MiB fails them as `coverage_failed`. A v2 report read from `NMG_SDLC_COVERAGE_OUTPUT` is streamed line by line and has no such cap: line 1 is the header `{"version":2}` with an optional `executableLines`, one test per line (each later non-empty line is one test) with per-file `[from, to]` line ranges and `[line, fromIndex, toIndex]` branch triples, and a command that writes no file is read as v1 from stdout. A malformed line refuses with a message that begins with its line number.

**Per-test reuse.** `test-results.json` beside the map keeps each test's last passing result with a digest of the content of every file in its `deps` and of the steering. A selected test whose digest still matches is not run again and is reported as reused, so after a repair or a merge of the default branch only the tests whose dependencies changed run. A validation whose every selected test is reused passes without running.

**Test ids.** A test id is path-shaped when its target (the part before any `::` node suffix) holds a `/`, and file-shaped when that path's last segment also has a file extension. Path-shaped ids are read from the project root and rebased onto each opted-in command's `cwd` when appended; ids without a `/` pass through unchanged, because only the project's runner reads them. An id that is an option (leading `-`), absolute, or contains `..` is never appended. A selected test file the change deletes is dropped.

**What the selection drives.**
- Opted-in validations (`selection: true`) run the selected tests, or their whole command when the selection is whole. They pass as `selection_empty` without running when no test is selected.
- Every provider request gains `changedPaths` and the selection.
- Before any validation runs, the gate prints each selected test with its reasons, each reused test, and for a whole run its reasons. The gate artifact records `selection: { whole, wholeReasons, tests, reasons, unmapped, ran, reused, ruleTests }`.

**Carry across heads.** A pre-merge gate at a later clean head carries a passed result of a validation that is not opted in when nothing it depends on changed since: its `changed_paths` condition and its surfaces' `sources`, or every path when it declares neither. A changed `fallbackPaths` file stops the carry of each validation that depends on it.

## Deterministic Validations

Core evaluates the closed `when.kind` grammar before provider launch: `always`, `changed_paths`, `path_exists`, or `glob_exists`. Providers cannot decide applicability.

Built-ins:

- `builtin.command`: explicit `program` and `args`, project-bounded `cwd`, named environment keys, `shell: false`;
- `builtin.artifact`: regular-file checks for nonempty, JSON, SHA-256, or contained text;
- `builtin.external-evidence`: schema-valid identity-bound result envelope from an external deterministic harness.

Every request and result binds to head SHA, clean/dirty tree identity, spec hash, steering hash, and validation-config hash. A cancelled `builtin.command` gets SIGTERM on its own process group and up to 5 seconds to end before SIGKILL. Provider requests expose an explicit cancellation signal but no automatic deadline. Each successful artifact includes declaration/result `coverage`: declared and recorded counts, a completeness boolean, and deterministic missing, duplicate, and unknown id arrays. Zero declarations plus zero results is complete and does not impose a ceiling. Any missing, duplicate, or unknown result makes coverage incomplete and caps verification at `Incomplete`. When coverage is complete, only a schema-valid `passed` result with non-empty evidence satisfies an applicable required validation. Failure caps verification at `Fail`; malformed, stale, crashed, explicitly cancelled, process-lost, skipped, or not-applicable required results cap it at `Incomplete`. Optional results remain evidence without raising the ceiling.

## Mutation

`node scripts/sdlc-steering.mjs inspect|validate|apply` is the sole writer contract. `/sdlc-steering`, onboarding, and upgrade create an exact approval payload for `initialize`, `update`, or `migrate`. Apply checks the approved source digest, constructs and validates the complete candidate runtime, then performs only named actions. Failed staging or validation leaves live steering unchanged. Migration deletes legacy Markdown authorities only after their prose is preserved in registered snippets and the candidate validates.
