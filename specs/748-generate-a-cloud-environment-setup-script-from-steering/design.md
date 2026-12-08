# Design: Generate a cloud environment setup script from steering

**Issue**: #748
**Date**: 2026-12-08
**Status**: Approved
**Author**: Claude Code

## Overview

`src/sdlc-steering-runtime.mjs` accepts the optional top-level `cloud` key (`{ setup?, session? }`, each a non-empty list of `{ program, args, cwd?, env? }` commands) and returns it from `readManifestOptions`; `sdlc-upgrade.mjs` preserves it with the other optional keys. `scripts/sdlc-cloud-setup.mjs` reads it and prints a bash script that changes to the repository root and runs each command, shell-quoted, in a subshell under its `cwd`. Commands name environment keys, never values, so the script holds none. Onboard and upgrade end with a line naming the command.
