---
description: "Deliver verified work through exact-head PR merge"
argument-hint: "[#N]"
model: haiku
effort: xhigh
---

Plugin paths: `${CLAUDE_PLUGIN_ROOT}` is the installed nmg-sdlc plugin root. Read packaged files by their `${CLAUDE_PLUGIN_ROOT}/...` path.
- In the inlined `open-pr` workflow, relative paths such as `references/...`, `templates/...`, `checklists/...`, and `agents/...` resolve under `${CLAUDE_PLUGIN_ROOT}/workflows/open-pr/`.
- `../../references/...` resolves under `${CLAUDE_PLUGIN_ROOT}/references/`, and a path beginning `workflows/` resolves under `${CLAUDE_PLUGIN_ROOT}/`.
- Paths such as `specs/`, `steering/`, and `.nmg-sdlc/` name files in the current project, not in the plugin.


# Open PR

Resolve issue N from `$ARGUMENTS` or the current issue branch, then run the delivery script:

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/sdlc-execute.mjs" #N --from deliver
```

It takes the repository's merge lock, merges the default branch into the issue branch, refuses a branch that holds another open issue's unmerged commits or whose issue has an open blocker, re-runs the tests the merge affects, opens (or updates) the pull request with the verification record in its body, waits for the head's checks, and squash-merges exactly that head. A failed check or a bot review thread goes to the implement session as a repair; a person's review stops the delivery with `human_review`.

It prints one line when it stops: the issue, the stage, the reason, the evidence, and the command that resumes it. Report that line as it is. Running the same command again resumes.
