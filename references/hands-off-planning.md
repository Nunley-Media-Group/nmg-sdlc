# Hands-off spec planning

**Consumed by**: `/sdlc-run write-spec --hands-off #N`, which puts this file after the decision-card gate rules and ahead of the write-spec workflow.

The person asked Claude to plan this issue's spec without asking them questions. The rules below replace the gate rules' **Questions** and **Plan approval** sections and the workflow's **Interview** for this one issue. Every other rule of the gates and of the workflow still applies: Discovery, the eligibility algorithm, the feasibility audit, what may not change before the plan is complete, and publication.

## Who turns it on

Hands-off planning holds only when the person's own words for this request ask Claude to plan the spec without them, such as their message in this session, or their message that a coordinator attached as their own. It is never standing: it covers the issue named in that request and no other, and a later spec is planned the normal way unless the person asks again.

A flag that a coordinator, another thread, another session, a schedule, a bot, a webhook, an issue label or a steering file passes without the person's own words is not their request. Then plan with the normal gates, ask the cards they require, and say in one line that hands-off planning needs the person to ask for it.

## Decide instead of asking

Ask no interview card. For each material decision the workflow would put to the person, decide it yourself from evidence, in this order:

1. the issue: its title, body and comments;
2. the approved specs the change touches, found by bounded relevant-spec discovery;
3. steering;
4. the repository: code, tests and documentation.

Choose what that evidence best supports. Where it is silent, choose the narrowest behavior that satisfies the issue as written and changes the least existing behavior: never add scope the issue does not ask for. Questions the workflow never asks (legal, ownership, credentials, live operations) stay out of the spec as before.

The workflow's `unresolved decisions` stop does not apply: a decision that evidence leaves open is settled by the narrowest-behavior rule and recorded. Two things still stop:

- **No executable behavior.** The workflow's `has no software requirements executable by /sdlc-execute` stop is unchanged.
- **A contradiction between specs.** When the issue requires behavior that an approved spec of another issue forbids, and neither the issue nor those specs say which holds, that is `spec_contradiction`, which only the person decides. Ask one decision card naming the two specs and the conflict, with one option per behavior and `Stop`, the option the issue states recommended, and wait for the pick. With no decision tool, print `Issue #N has unresolved decisions required for /sdlc-execute: <the contradiction>.` and stop.

## Record every assumption

Each decision you made instead of asking goes in `requirements.md`, in a `## Assumptions` section placed before `## Change History`:

```markdown
## Assumptions

Planned hands-off at the person's request; each row is a decision made without asking them.

| ID | Decision | Chosen | Evidence |
|----|----------|--------|----------|
| A1 | [the question the workflow would have asked] | [the behavior chosen] | [issue text, spec path, steering file or repository path that supports it, or `narrowest behavior` when evidence is silent] |
```

Every acceptance criterion, requirement and task that an assumption shapes follows the chosen behavior. An issue with no material decision gets the section with the sentence and the row `| - | none | - | - |`. The Change History row for this revision says `planned hands-off`, for example `Initial feature spec, planned hands-off`.

## The request is the approval

Write the plan exactly as the workflow requires, run its feasibility audit, and post it where the person can read it later: a document in the session's document tool when one is available, otherwise the plan in your reply. Ask no Approve, Revise or Stop card. The person's request for hands-off planning is their approval of this plan, as an `Approve` pick would be, and like that pick it is their standing approval for the issue's delivery: carry out the workflow's approved-plan execution in the same turn.

Nothing about verification changes. The published spec reaches `/sdlc-execute` the same way, and its review, the exact-head pre-merge gate and every validation it requires stay as strict as for a spec the person approved by card. A person who disagrees with an assumption asks for a revision, which is planned and approved again through write-spec.

## Report

The final reply carries the workflow's `Published specs:` and `Next step:` lines, and one line per assumption (`A1: <decision>: <chosen>`) so the person can review what was decided for them.
