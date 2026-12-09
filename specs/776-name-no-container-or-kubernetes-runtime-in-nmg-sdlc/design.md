# Design: Name no container or Kubernetes runtime in nmg-sdlc

**Issue**: #776
**Date**: 2026-12-09
**Status**: Approved
**Author**: Claude Code
**Related Spec**: specs/526-let-sdlc-execute-take-safe-actions-to-keep-delivery-moving-instead-of-halting/

## Overview

One bullet of `workflows/execute/WORKFLOW.md` **Safe actions** changes, its literal assertion in `scripts/__tests__/execute-safe-remediation-contract.test.mjs` follows, and a new text-only contract test keeps runtime product names out of shipped files.

## Interface Changes

| Interface | Change |
|-----------|--------|
| `workflows/execute/WORKFLOW.md` **Safe actions**, first example | Becomes: `start or restart the local container or Kubernetes runtime that the project's steering names, with the start command it gives; when steering names none, find the runtime from the project's own files or the active context (such as the current cluster context), and never start or switch to a different runtime` |
| `scripts/__tests__/execute-safe-remediation-contract.test.mjs` SCN002 | The Rancher Desktop entry of the example list becomes `"the local container or Kubernetes runtime that the project's steering names"`; the length check stays 9 |
| `scripts/__tests__/runtime-neutral-contract.test.mjs` (new) | @SCN001/@SCN002 read the rendered workflow's Safe-actions section (`renderInteractiveWorkflow('sdlc-execute', repoRoot, '')`, the same helper the #526 test uses); @SCN003 walks `workflows/`, `references/`, `commands/`, `agents/`, `hooks/`, `scripts/` and `src/` with `node:fs` (skipping `node_modules/` and its own file) and fails, naming file and line, on a case-insensitive match of `Rancher Desktop`, `rdctl`, `OrbStack`, `orbctl`, `Colima`, `Docker Desktop`, `Podman Desktop`, `minikube`, `MicroK8s` or `k3d` (word-bounded) |

## Alternatives Considered

| Option | Decision | Reason |
|--------|----------|--------|
| Rewrite the bullet and guard shipped files | Selected | Matches the issue; one contract test keeps the rule |
| Add a runtime setting to nmg-sdlc configuration | Rejected | Out of scope; steering already carries project specifics |
| Guard via `git ls-files` | Rejected | Contract tests spawn no process (tech steering) |

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #776 | 2026-12-09 | Initial feature design |
