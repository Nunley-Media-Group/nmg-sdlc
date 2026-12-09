// Scenario implementations for specs/753-dont-ask-for-approval-again-after-a-spec-is-approved/feature.gherkin:
// once a person approves a spec, nothing asks them again before that issue is implemented and merged.
import { describe, expect, it } from '@jest/globals';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderPromptCli } from '../sdlc-render-prompt.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (file) => fs.readFileSync(path.join(repoRoot, file), 'utf8');

function render(consumer, args) {
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'nmg-753-'));
  try {
    const result = renderPromptCli(['--consumer', consumer, '--project', project, '--args', args, '--gates', 'decision-cards'], { root: repoRoot });
    expect(result.status).toBe(0);
    return result.stdout;
  } finally {
    fs.rmSync(project, { recursive: true, force: true });
  }
}
/** The `## <name>` section of the gate rules as rendered. */
const section = (text, name) => text.split(/^## /m).find((part) => part.startsWith(`${name}\n`)) ?? '';

describe('@SCN001 Execute with decision-card gates asks nothing before implementing or merging', () => {
  it('treats the approved spec as the go-ahead and keeps halts with the person', () => {
    const execute = section(render('sdlc-execute', '#12'), 'execute');
    expect(execute).toContain('**The approved spec is the go-ahead.**');
    expect(execute).toContain('Ask no Approve, Revise or Stop card, no plan review and no confirmation before any of these, including the merge.');
    expect(execute).toContain('merging it at the exact head the gate passed');
    expect(execute).toContain('**Stops become cards.**');
  });
});

describe('@SCN002 The coordinator starts execute without asking', () => {
  it('starts the execute thread once the issue is ready', () => {
    const guide = read('references/projects-orchestration.md');
    expect(guide).toContain('| Execute | `/sdlc-run execute #N` | The issue is in `ready.execute`; start it without asking the person |');
    expect(guide).toContain('**An approved spec is approval to deliver.**');
    expect(guide).toContain('start its execute thread (blockers and overlaps still order it)');
  });
});

describe('@SCN003 write-spec does not ask whether to execute', () => {
  it('ends after publication without an execute question', () => {
    const writeSpec = section(render('sdlc-write-spec', '#12'), 'write-spec');
    expect(writeSpec).toContain('Do not ask whether to execute the published issue');
  });
});

describe('@SCN004 The scheduled execute task asks nothing before implementing or merging', () => {
  it('names the approved spec as approval to implement and merge', () => {
    expect(read('references/scheduled-tasks.md')).toContain("The approved spec is the person's approval to implement and merge: ask nothing before either.");
  });
});

describe('@SCN005 No merge waits for the person', () => {
  it('merges a thread\'s pull request once its checks are green, without asking', () => {
    const guide = read('references/projects-orchestration.md');
    expect(guide).toContain("**Merging is never the person's decision.** Do not ask the person to approve a merge.");
    expect(guide).toContain('once its required checks are green, it has no merge conflict, and no human review requests changes');
    expect(guide).not.toContain('merging a PR that nmg-sdlc did not open');
  });
});
