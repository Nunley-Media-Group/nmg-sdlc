# Design: Run interactive nmg-sdlc gates through Projects decision cards

**Issue**: #739
**Date**: 2026-12-08
**Status**: Approved
**Author**: Claude Code

## Overview

`references/projects-gates.md` holds the decision-card gate rules. `scripts/sdlc-render-prompt.mjs --gates decision-cards` prints that file, a rule, then the rendered workflow, so one set of rules replaces the plan-mode, `AskUserQuestion` and `ExitPlanMode` steps of every interactive workflow without editing each one. Any other `--gates` value is a usage error. Without `--gates` the output is unchanged, so the hooks module's typed commands keep the TUI backend.

`/sdlc-run` (#738) chooses the backend from the session's tools and passes `--gates decision-cards` only when a decision tool exists and plan mode does not.
