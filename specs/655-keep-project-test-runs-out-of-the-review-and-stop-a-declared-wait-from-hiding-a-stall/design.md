# Design: Keep project test runs out of the review and stop a declared wait from hiding a stall

**Issue**: #655
**Date**: 2026-11-29
**Status**: Approved
**Author**: Claude Code

## Overview

One text change removes the review's permission to run things. One controller change gives a declared wait a bound, and prompt text tells the worker and the supervising session what to do at that bound.

## Review text

- `workflows/verify-code/WORKFLOW.md`: the sentence that allowed "small probes" and the paragraph on heavy probes are replaced by **Read; do not run**. It lists what the review does not start, the read-only tools it keeps, where the recorded validation evidence is (`.nmg-sdlc/verification/N.json`, its log paths, the implement handoff), and that missing or stale evidence is a finding. The plugin exercise for plugin changes stays, with its heavy-pool slot.
- `agents/architecture-reviewer.md`: step 2 states the same rule in one sentence.
- `commands/sdlc-verify-code.md` is regenerated with `renderAutomatedCommandMarkdown`.

## Bounded wait (`scripts/sdlc-execute.mjs`, `superviseWorker`)

What was there: `waitingInfo` returned the marker's first line, age and modification time. `checkIn` doubled the `interval` wait behind any unchanged marker and sent `waiting_marker_stale` once when the marker was one interval old.

- `waitingInfo` also returns `expectedSeconds`: the value of a line `expected-minutes: N` times 60 when N is 1 to 1440, else null.
- The bound is `expectedSeconds`, or the check-in interval when it is null. `withinWait` is true while the marker's age is below the bound.
- The wait before an `interval` check-in doubles only while `withinWait`; otherwise it is the interval.
- `monitor.overdueReported` holds the modification time of the marker last reported overdue. When a marker is past its bound and not yet reported, the reason is `wait_overdue` (after `long_running`, before `interval`). Before the report is sent the controller appends `waitOverduePrompt` to the worker through `host.append`, the path the handoff reminder and supervisor guidance already use, and records the result as `waiting.workerPrompted`.
- Every check-in's `waiting` object gains `expectedSeconds` and `overdueSeconds`.
- A worker that writes the marker again changes its modification time, so the bound and the doubling start over, and a later overdue is reported again.

The controller reads no process state. The report shape is otherwise unchanged, so the supervisor process and the hooks module pass the new reason and fields through without change, in Claude Desktop and the CLI.

## Prompt text

- `src/sdlc-prompt-snippets.mjs`: the waiting-marker sentence asks for the `expected-minutes: N` line; a new sentence asks the worker to confirm progress before it declares a wait or declares it again.
- `scripts/sdlc-execute.mjs` `reminderPrompt`: the same two points.
- `workflows/execute/WORKFLOW.md`: **Overdue waits** after **Long-running stages**; the `continue` row names the bound.
- `README.md`: the check-in report paragraph, the waiting-marker paragraph, the runtime file table and the review paragraphs.

## Error and state paths

| Path | Behavior |
|------|----------|
| Marker with no `expected-minutes` line, or a value outside 1 to 1440 | `expectedSeconds` is null and the bound is the check-in interval |
| The diagnose prompt cannot be delivered | `workerPrompted` is false; the report is still sent and the workflow tells the supervising session to prompt |
| `long_running` and overdue fall on the same check-in | `long_running` is sent; the overdue report follows at the next opportunity |
| The marker is rewritten after an overdue report | A new bound applies and the doubling starts over |

## Steering alignment

- Product: `/sdlc-execute` stays autonomous; the worker and the supervising session act on the overdue wait without asking the person.
- Technical: Node.js ESM, no platform-specific code, no process monitoring and no wall-clock deadline (a prompt and a report, not a timeout). `VERSION`, `package.json` and `.claude-plugin/plugin.json` move together to 4.28.3.
- Structure: runner behavior in `scripts/`, workflow text in `workflows/`, the agent rule in `agents/`, generated command text regenerated from its source.

## Risks

| Risk | Mitigation |
|------|------------|
| A worker declares a very long expectation | The value is capped at 1440 minutes, every report shows `expectedSeconds`, and `long_running` still arrives each hour |
| A marker without the new line is prompted after one interval | The prompt asks for a measurement and a marker with the line, which the worker header now requires |
| A reviewer lacks evidence it used to produce | It records the gap as a finding; implement or the gate produces the evidence |

## Change History

| Issue | Date | Summary |
|-------|------|---------|
| #655 | 2026-11-29 | Initial design |
