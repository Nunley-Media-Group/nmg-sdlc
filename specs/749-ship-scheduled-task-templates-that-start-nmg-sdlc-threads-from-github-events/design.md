# Design: Ship scheduled-task templates that start nmg-sdlc threads from GitHub events

**Issue**: #749
**Date**: 2026-12-08
**Status**: Approved
**Author**: Claude Code

## Overview

`references/scheduled-tasks.md` holds one section per task, each with a trigger and a prompt. Every prompt starts with the in-flight guard (`sdlc-stalled.mjs`, #750: an issue listed under `active` is reported and nothing starts) and runs workflows through `/sdlc-run` (#738), whose decision-card gates (#739) keep approvals with the person. The README and the onboard reply point to it.
