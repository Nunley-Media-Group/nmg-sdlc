# Design: Declare host requirements for validations and never count an unrun validation as passed

**Issue**: #746
**Date**: 2026-12-08
**Status**: Approved
**Author**: Claude Code

## Overview

`src/sdlc-steering-runtime.mjs` accepts the optional validation key `requires` and the optional top-level `capabilities` map (name to probe command, built-ins `BUILTIN_CAPABILITIES` reserved). `src/sdlc-verification-runtime.mjs` adds `missingCapabilities(runtime, requires)`: built-ins are probed with fixed commands (`hooks`: the hooks module's `NMG_SDLC_PLUGIN_ROOT` is set and `claude --version` exits 0; `tmux -V`; `docker info`), project names with their steering probe, cached per process. Right before a validation would run (after carried and reused results), a missing capability returns an `incomplete` entry with `unavailableHere`, which caps the ceiling at Incomplete. `scripts/sdlc-verify-full.mjs` separates those entries. The decision-card gate rules tell a Projects supervisor to offer running them on the person's computer.
