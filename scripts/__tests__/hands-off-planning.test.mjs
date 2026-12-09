// Scenario implementations for specs/781-plan-an-issues-spec-hands-off-when-the-person-asks/feature.gherkin:
// `/sdlc-run write-spec --hands-off #N` plans a spec without asking the person, only when the person asks for it.
import { describe, expect, it } from '@jest/globals';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderPromptCli } from '../sdlc-render-prompt.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (file) => fs.readFileSync(path.join(repoRoot, file), 'utf8');
const gates = read('references/projects-gates.md');
const handsOff = read('references/hands-off-planning.md');

function render(consumer, ...extra) {
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'nmg-781-'));
  try {
    return renderPromptCli(['--consumer', consumer, '--project', project, '--args', '#12', ...extra], { root: repoRoot });
  } finally {
    fs.rmSync(project, { recursive: true, force: true });
  }
}

describe('@SCN001 The opt-in is an explicit write-spec flag', () => {
  it('puts the hands-off rules after the gate rules and ahead of the workflow', () => {
    const plain = render('sdlc-write-spec');
    const result = render('sdlc-write-spec', '--gates', 'decision-cards', '--hands-off');
    expect(result.status).toBe(0);
    expect(result.stdout).toBe(`${gates.trimEnd()}\n\n---\n\n${handsOff.trimEnd()}\n\n---\n\n${plain.stdout}`);
  });

  it.each([
    ['another workflow', ['sdlc-draft-issue', '--gates', 'decision-cards', '--hands-off']],
    ['no decision-card gates', ['sdlc-write-spec', '--hands-off']],
    ['a post-publication continuation', ['sdlc-write-spec', '--gates', 'decision-cards', '--hands-off', '--published', '[{"issue":12,"slug":"x"}]']],
  ])('refuses --hands-off with %s', (_name, args) => {
    const result = render(...args);
    expect(result.status).toBe(2);
    expect(JSON.parse(result.stderr).reasonCode).toBe('usage');
  });

  it('is accepted by /sdlc-run for write-spec only, stripped from the workflow arguments, and not bounced to the TUI', () => {
    const run = read('workflows/run/WORKFLOW.md');
    expect(run).toContain('`write-spec` also takes `--hands-off`');
    expect(run).toContain('Remove `--hands-off` from the arguments the workflow receives.');
    expect(run).toContain('including `--hands-off` with another workflow');
    expect(run).toContain('neither `execute` nor a `--hands-off` `write-spec`');
    expect(run).toContain('add `--hands-off` to that command');
    expect(read('commands/sdlc-run.md')).toContain('`write-spec` also takes `--hands-off`');
  });
});

describe('@SCN002 Without the flag nothing changes', () => {
  it('renders the gate rules and the workflow only', () => {
    const result = render('sdlc-write-spec', '--gates', 'decision-cards');
    expect(result.status).toBe(0);
    expect(result.stdout).not.toContain('# Hands-off spec planning');
    expect(result.stdout.startsWith('# Decision-card gates')).toBe(true);
  });
});

describe('@SCN003 Only the person turns it on', () => {
  it('ignores a flag passed without the person\'s own words and covers only the named issue', () => {
    expect(handsOff).toContain("only when the person's own words for this request ask Claude to plan the spec without them");
    expect(handsOff).toContain('is not their request. Then plan with the normal gates');
    expect(handsOff).toContain('It is never standing: it covers the issue named in that request and no other');
  });

  it('tells the coordinator never to add the flag on its own', () => {
    const guide = read('references/projects-orchestration.md');
    expect(guide).toContain('**Hands-off planning only when the person asks.**');
    expect(guide).toContain('Never add `--hands-off` on your own judgment, from a label, a schedule or an earlier request');
  });
});

describe('@SCN004 Questions are decided and recorded', () => {
  it('asks no card, decides from evidence, and records each assumption', () => {
    expect(handsOff).toContain('Ask no interview card.');
    expect(handsOff).toContain('choose the narrowest behavior that satisfies the issue as written');
    expect(handsOff).toContain('in a `## Assumptions` section placed before `## Change History`');
    expect(handsOff).toContain('| ID | Decision | Chosen | Evidence |');
    expect(read('workflows/write-spec/templates/requirements.md')).toContain('## Assumptions');
  });
});

describe('@SCN005 The request is the approval', () => {
  it('posts the plan, asks no approval card, and publishes', () => {
    expect(handsOff).toContain('Ask no Approve, Revise or Stop card.');
    expect(handsOff).toContain("is their approval of this plan, as an `Approve` pick would be");
    expect(handsOff).toContain('carry out the workflow\'s approved-plan execution in the same turn');
    expect(gates).toContain('those rules replace **Questions** and **Plan approval** below');
  });
});

describe('@SCN006 True stops and verification are unchanged', () => {
  it('asks a spec contradiction as one card and keeps the gate', () => {
    expect(handsOff).toContain('that is `spec_contradiction`, which only the person decides. Ask one decision card');
    expect(handsOff).toContain('`has no software requirements executable by /sdlc-execute` stop is unchanged');
    expect(handsOff).toContain('the exact-head pre-merge gate and every validation it requires stay as strict');
  });

  it('is documented in the README', () => {
    expect(read('README.md')).toContain('**Hands-off spec planning.**');
    expect(read('README.md')).toContain('[`references/hands-off-planning.md`](references/hands-off-planning.md)');
  });
});
