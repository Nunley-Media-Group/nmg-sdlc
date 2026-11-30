# Root Cause Analysis: Implement fails and loops on validations only verify can prepare

**Issue**: #673
**Date**: 2026-11-30
**Status**: Approved
**Author**: Rich Nunley

## Root Cause

`workflows/write-code/WORKFLOW.md` ("Validate Before Handoff", step 3) has the implement worker run `scripts/sdlc-verify-steering.mjs` for every pre-merge validation. The runner has no notion of which stage calls it, and the manifest has no way to say that a validation needs preparation only the verify worker performs. In nmg-sdlc, `steering/extensions/nmg-sdlc-smoke.mjs` needs `.nmg-sdlc/smoke/provisioned.json` and the `.nmg-sdlc/smoke/surfaces/` records, which `steering/snippets/project-smoke.md` routes only to `worker:verify`. In implement neither exists, so the provider returns `failed`.

`verificationCeiling` in `src/sdlc-verification-runtime.mjs` turns any required applicable result that is not `passed` into a `Fail` ceiling. `currentGateFailure` in `scripts/sdlc-execute.mjs` reads a non-null ceiling at the current head as a failure and sets `needsImplement`, so the unchanged head goes back to implement. Step 5 of the workflow lets implement hand off only for a rejected selection or an `incomplete` result, so a `failed` result no source edit can repair has no exit.

## Affected Code

| File | Symbol / Area | Role |
|------|---------------|------|
| `src/sdlc-steering-runtime.mjs` | `OPTIONAL_VALIDATION_KEYS`, validation record checks | Accepts and validates optional validation keys |
| `scripts/sdlc-verify-steering.mjs` | `parse`, `main` | Runner CLI; passes options to `runSteeringValidations` |
| `src/sdlc-verification-runtime.mjs` | `runSteeringValidations` (`execute`), `verificationCeiling`, `RESULT_STATUSES` neighbours | Runs validations, records results, computes the ceiling |
| `scripts/verification-readiness.mjs` | `inspectVerificationArtifactRepair` | Checks result statuses and that the recorded ceiling matches the results |
| `scripts/sdlc-execute.mjs` | `gateFailing`, `currentGateFailure`, `registeredGateStatus` | Routes a head from its gate record |
| `scripts/sdlc-deliver.mjs` | gate-record check before merge (required applicable results must be `passed`) | Refuses a head that is not green |
| `steering/manifest.json` | `repository.nmg-sdlc-smoke`, `repository.nmg-sdlc-smoke.full` | The validations only verify can prepare |
| `workflows/write-code/WORKFLOW.md` | "Validate Before Handoff" steps 3–5 | Implement's pre-handoff run |
| `references/steering-schema.md` | Validation Tiers, Deterministic Validations | Manifest and gate-record contract |

## Fix Strategy

Let the manifest declare the dependency and let the runner know its caller.

1. **Declaration.** A validation may carry `preparedBy: "verify"`. The steering runtime accepts only that value and exposes it on the loaded validation. The value is part of the validation's configuration hash, as every other validation key is.
2. **Stage option.** The runner accepts `--stage implement` and passes `stage: "implement"` to `runSteeringValidations`. Without the option nothing changes.
3. **Left-for-verify result.** In an implement-stage run, `execute` decides in this order: a selection rejection that affects the validation fails it as today; a surface-bound validation with no selected surface passes as `surface_not_selected` as today; otherwise a `preparedBy: "verify"` validation returns, before any reuse, carry, heavy-slot or provider step,

   ```json
   { "id": "…", "provider": "…", "required": true, "tier": null, "selection": null,
     "applicable": true, "effectiveStatus": "left_for_verify", "preparedBy": "verify",
     "request": { "…": "the request it would have run with" }, "result": null }
   ```

   This takes precedence over the existing "deferred until required local validations pass" `incomplete` result. Not-applicable validations stay `skipped`.
4. **Ceiling.** `verificationCeiling` and the expected-ceiling check in `inspectVerificationArtifactRepair` leave `left_for_verify` results out of the results that cap the ceiling. `inspectVerificationArtifactRepair` accepts the status and returns the required applicable ids as `leftForVerify`. The artifact gains top-level `leftForVerify: [id]` only when at least one result has the status. The runner's stdout object carries the same list and `ok: true` when the ceiling is `null`.
5. **Routing.** With a `null` ceiling `currentGateFailure` already returns no failure, and `registeredGateStatus` already returns `null` without a verify report, so the head routes to verify. `gateFailing` excludes `left_for_verify` results so a real failure beside one is reported alone and still routes to implement.
6. **Merge refusal.** `registeredGateStatus` returns `null` when any required applicable result is not `passed`, so a record with a `left_for_verify` result is never `pass`, `pr_evidence_pending` or `pr_evidence_satisfied`. The delivery check in `scripts/sdlc-deliver.mjs` already requires every required applicable result to be `passed`; it keeps that rule for the new status.
7. **Verify run.** A run without `--stage` treats a prior `left_for_verify` entry as no result: `priorPassedResults` reads only `passed` entries, so it is neither reused nor carried, and the provider runs at the current head.

## Changes

| File | Change | Behavioral reason |
|------|--------|-------------------|
| `src/sdlc-steering-runtime.mjs` | Add `preparedBy` to the optional validation keys; refuse any value but `"verify"` with `steering_validation_invalid` (`preparedBy`) | FR1 |
| `scripts/sdlc-verify-steering.mjs` | Parse `--stage` (only `implement`); pass `stage`; print `leftForVerify` | FR2, AC1 |
| `src/sdlc-verification-runtime.mjs` | `stage` option; left-for-verify entry in `execute`; ceiling ignores it; top-level `leftForVerify` | FR2, FR4, AC1, AC3, AC6 |
| `scripts/verification-readiness.mjs` | Accept `left_for_verify`; expected ceiling ignores it; return `leftForVerify` | FR2, FR3 |
| `scripts/sdlc-execute.mjs` | `gateFailing` excludes the status; `registeredGateStatus` refuses a required non-passed result | FR3, FR4, AC2, AC4, AC5 |
| `scripts/sdlc-deliver.mjs` | Keep the required-results-passed rule covering the new status | FR4, AC4 |
| `steering/manifest.json` | `preparedBy: "verify"` on both smoke validations | FR5 |
| `workflows/write-code/WORKFLOW.md` | Step 3 command gains `--stage implement`; steps 4–5 say a left-for-verify validation is not a failure and is named in the handoff summary | FR6 |
| `references/steering-schema.md` | Document `preparedBy`, `--stage implement`, `left_for_verify`, `leftForVerify` | FR6 |
| `CHANGELOG.md` | One `[Unreleased]` bullet ending `(#673)` | FR6 |

## Blast Radius

- Every reader of `.nmg-sdlc/verification/<N>.json` sees a new `effectiveStatus` value only in records written by an implement-stage run of a manifest that uses the declaration: `inspectVerificationArtifactRepair` (controller, delivery, finalizer), `gateFailing`, and the verify finalizer `scripts/sdlc-finalize-verification.mjs`, which already refuses a required applicable result that is not `passed`.
- Adding `preparedBy` changes the configuration hash of the two smoke validations, so a smoke result recorded before this change is not reused after it.
- `steering/manifest.json` is a `fallbackPaths` file, so the change that adds the declaration runs the whole contract suite at the gate.
- Manifests without the key, and every run without `--stage`, are unchanged.

## Alternatives Considered

| Option | Decision | Reason |
|--------|----------|--------|
| Manifest declaration plus runner stage option | Selected | Keeps the provider unaware of stages and works for any project's validation |
| Have the smoke provider return `incomplete` when its records are missing | Rejected | `incomplete` still caps the ceiling and reruns the gate; it is specific to one provider |
| Record the validation as `skipped` or `passed` in implement | Rejected | Existing merge checks accept those for some results, so a stale implement record could look green |
| Let implement skip the runner whenever a smoke surface is selected | Rejected | Loses implement's early run of every validation it can run |

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #673 | 2026-11-30 | Initial defect design |
