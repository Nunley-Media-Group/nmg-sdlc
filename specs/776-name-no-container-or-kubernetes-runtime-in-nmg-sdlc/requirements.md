# Requirements: Name no container or Kubernetes runtime in nmg-sdlc

**Issue**: #776
**Date**: 2026-12-09
**Status**: Approved
**Author**: Claude Code
**Related Spec**: specs/526-let-sdlc-execute-take-safe-actions-to-keep-delivery-moving-instead-of-halting/

## User Story

**As a** person running `/sdlc-execute` in any project
**I want** nmg-sdlc to name no particular container or Kubernetes runtime
**So that** a supervisor restarts the runtime my project uses, and never reaches for one it does not

## Background

A project chooses its own container runtime and cluster. The project's steering and scripts supply the cluster context, the start command and any other runtime setting. Today the rendered `/sdlc-execute` workflow's **Safe actions** list gives "Rancher Desktop via `rdctl`" as its runtime example, and the safe-remediation contract test (#526 SCN002) requires that text.

## Acceptance Criteria

### AC1: The safe-action example names no runtime

**Given** the rendered `/sdlc-execute` workflow
**When** a supervisor reads the **Safe actions** examples
**Then** the runtime example says to start or restart the local container or Kubernetes runtime that the project's steering names, with the command the steering gives, and names no product

### AC2: Without steering, the supervisor does not guess

**Given** a project whose steering names no runtime or start command
**When** the local runtime is down
**Then** the workflow tells the supervisor to find the runtime from the project's own files or the active context, and not to start or switch to a different runtime

### AC3: Runtime names cannot come back

**Given** the shipped workflows, references, commands, agents, hooks, scripts and runtime sources
**When** the contract tests run
**Then** they fail if one of those files names a specific container or Kubernetes runtime product or its command, such as Rancher Desktop, `rdctl`, OrbStack, `orbctl`, Colima or Docker Desktop

## Functional Requirements

| ID | Requirement | Priority |
|----|-------------|----------|
| FR1 | Replace the Rancher Desktop example in `workflows/execute/WORKFLOW.md` **Safe actions** with runtime-neutral text that defers to project steering and, without steering, to the project's own files or active context | Must |
| FR2 | Change the #526 SCN002 contract assertion to the new text and keep the count of nine examples | Must |
| FR3 | Add a contract test that rejects runtime product names and commands in shipped files, excluding `specs/`, `CHANGELOG.md` and the test's own list | Should |

## Out of Scope

- Replacing Rancher Desktop with another named runtime
- Any new runtime setting in the nmg-sdlc configuration
- The generic `docker` host capability, which names a CLI, not a product
- Changes to archived specs

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #776 | 2026-12-09 | Initial feature spec |
