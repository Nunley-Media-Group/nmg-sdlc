# Design: Plan an issue's spec hands-off when the person asks

**Issue**: #781
**Date**: 2026-12-09
**Status**: Approved
**Author**: Claude Code

## Overview

- `references/hands-off-planning.md` (new): who turns it on, deciding instead of asking (evidence order and the narrowest-behavior rule), the `## Assumptions` table, the request as approval, the unchanged stops and verification, and the report lines.
- `scripts/sdlc-render-prompt.mjs`: a boolean `--hands-off` option; valid only with `sdlc-write-spec`, `--gates decision-cards` and no `--published`, else `usage`. Output is gates, then the hands-off rules, then the workflow.
- `workflows/run/WORKFLOW.md` (and the generated `commands/sdlc-run.md`): accepts `write-spec --hands-off`, strips the flag, adds it to the render command, and does not bounce it to the TUI or refuse it without a decision tool.
- `references/projects-gates.md`: notes that the hands-off rules replace Questions and Plan approval when present.
- `references/projects-orchestration.md`: Spec row and "Hands-off planning only when the person asks".
- `workflows/write-spec/templates/requirements.md`: optional `## Assumptions` section.
- `references/interactive-gates.md`, README.

## Error and State Paths

- Flag from anyone but the person: normal gates, one-line note.
- `spec_contradiction`: one card; with no decision tool, the unresolved-decisions stop.

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #781 | 2026-12-09 | Initial design |
