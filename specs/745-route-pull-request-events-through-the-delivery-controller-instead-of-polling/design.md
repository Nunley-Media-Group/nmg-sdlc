# Design: Route pull request events through the delivery controller instead of polling

**Issue**: #745
**Date**: 2026-12-08
**Status**: Approved
**Author**: Claude Code

## Overview

The behavior is a contract on the supervising session and the stage agents, written where each reads it: `references/projects-gates.md` (rendered ahead of execute in a Projects thread) says how to treat pull-request activity and that a human review becomes a card; `workflows/execute/WORKFLOW.md` and `agents/deliverer.md` say only stage workers push to an issue branch and a session's auto-fix never acts on it; `references/projects-orchestration.md` and the README say the same for coordinators and people. The deliver stage's polling, remediation and exact-head merge are unchanged.
