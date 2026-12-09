// Scenario implementations for specs/749-ship-scheduled-task-templates-that-start-nmg-sdlc-threads-from-github-events/feature.gherkin:
// scheduled-task templates start nmg-sdlc work without approving anything on the person's behalf.
import { describe, expect, it } from '@jest/globals';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (file) => fs.readFileSync(path.join(repoRoot, file), 'utf8');
const templates = read('references/scheduled-tasks.md');
const sections = Object.fromEntries(templates.split('\n## ').slice(1).map((section) => [section.split('\n')[0], section]));

describe('@SCN001 Every task has a template with a trigger and a prompt', () => {
  it.each([
    ['Execute an issue when its spec is approved', '/sdlc-run execute #N'],
    ['Write the spec for a new issue', '/sdlc-run write-spec #N'],
    ['Resume stopped deliveries', 'sdlc-status.mjs --project . --json'],
    ['Full verification of the default branch', '/sdlc-verify-full'],
    ['Retrospective', '/sdlc-run run-retro'],
  ])('%s', (title, command) => {
    expect(sections[title]).toMatch(/- \*\*Trigger:\*\*/);
    expect(sections[title]).toMatch(/- \*\*Prompt:\*\*\n\n```text\n/);
    expect(sections[title]).toContain(command);
  });
});

describe('@SCN002 No template approves anything and every event template guards against duplicates', () => {
  it('keeps approvals with the person', () => {
    expect(templates).toContain("None of them approves anything: a spec, an issue plan and an execute halt still wait for the person's own pick on a decision card.");
    expect(sections['Write the spec for a new issue']).toContain("Only the person's pick on that card approves the spec");
    expect(sections['Execute an issue when its spec is approved']).toContain('never approve one yourself');
  });

  it('applies the in-flight guard', () => {
    expect(templates).toContain('If its `runs` list issue #N with `running: true`, reply "#N is already being delivered" and stop.');
    for (const title of ['Execute an issue when its spec is approved', 'Write the spec for a new issue']) {
      expect(sections[title]).toContain('Apply the in-flight guard.');
    }
    expect(sections['Resume stopped deliveries']).toContain('Never resume an issue whose stop needs the person');
  });
});

describe('@SCN003 The README and onboard point to the templates', () => {
  it.each(['README.md', 'workflows/onboard-project/WORKFLOW.md'])('%s', (file) => {
    expect(read(file)).toContain('references/scheduled-tasks.md');
  });
});
