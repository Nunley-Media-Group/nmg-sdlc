---
name: open-pr
description: "Deliver a verified issue branch: take the merge lock, merge the default branch, re-run the affected tests, open the pull request, wait for its checks and squash-merge the exact head. A script, not a model stage."
---

# Open PR

Resolve issue N from `$ARGUMENTS` or the current issue branch, then run the delivery script:

```bash
node "<plugin-root>/scripts/sdlc-execute.mjs" #N --from deliver
```

It takes the repository's merge lock, merges the default branch into the issue branch, refuses a branch that holds another open issue's unmerged commits or whose issue has an open blocker, re-runs the tests the merge affects, opens (or updates) the pull request with the verification record in its body, waits for the head's checks, and squash-merges exactly that head. A failed check or a bot review thread goes to the implement session as a repair; a person's review stops the delivery with `human_review`.

It prints one line when it stops: the issue, the stage, the reason, the evidence, and the command that resumes it. Report that line as it is. Running the same command again resumes.
