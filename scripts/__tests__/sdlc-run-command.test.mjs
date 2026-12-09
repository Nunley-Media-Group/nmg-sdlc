// Scenario implementations for specs/738-make-nmg-sdlc-commands-available-and-working-in-cloud-projects-threads/feature.gherkin:
// cloud threads get nmg-sdlc from the claude.ai account, run the hooks-registered workflows through the /sdlc-run
// command file, and the merge guard no longer reads here-document bodies as commands.
import { describe, expect, it } from '@jest/globals';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AUTOMATED_COMMANDS, INTERACTIVE_COMMANDS, renderAutomatedCommandMarkdown } from '../../src/sdlc-commands.mjs';
import { mergeGuardInvocations, stripHeredocBodies } from '../../src/host-events.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (file) => fs.readFileSync(path.join(repoRoot, file), 'utf8');

describe('@SCN001 The README says how cloud threads get nmg-sdlc', () => {
  it('names the account plugin setting, the limits of local installs, and /sdlc-run', () => {
    const install = read('README.md').split('## Install and update')[1].split('\n## ')[0];
    expect(install).toContain('claude.ai/customize/plugins');
    expect(install).toMatch(/local `\/plugin install` and a repository's `\.claude\/settings\.json`[^.]*do not reach them/);
    expect(install).toContain('`/sdlc-run`');
  });
});

describe('@SCN002 /sdlc-run is a generated command file for every hooks-registered workflow', () => {
  const entry = AUTOMATED_COMMANDS.find(([name]) => name === 'sdlc-run');

  it('is generated from the run workflow on an Opus model', () => {
    expect(entry).toBeDefined();
    const [name, skill, description] = entry;
    const markdown = read('commands/sdlc-run.md');
    expect(markdown).toBe(renderAutomatedCommandMarkdown(name, skill, description, repoRoot));
    expect(markdown).toMatch(/^---\n[\s\S]*^model: opus$/m);
    expect(markdown).not.toContain('<plugin-root>');
  });

  it('names every interactive workflow and renders it with the decision-card gates', () => {
    const markdown = read('commands/sdlc-run.md');
    for (const [name] of INTERACTIVE_COMMANDS) expect(markdown).toContain(`\`${name.replace(/^sdlc-/, '')}\``);
    expect(markdown).toContain('${CLAUDE_PLUGIN_ROOT}/scripts/sdlc-render-prompt.mjs --consumer sdlc-<workflow> --project <root>');
    expect(markdown).toContain('--gates decision-cards');
  });

  it('does not collide with a hooks-registered command name', () => {
    expect(INTERACTIVE_COMMANDS.map(([name]) => name)).not.toContain('sdlc-run');
  });
});

describe('@SCN003 A session without gate tools is refused, and execute never runs a stage itself', () => {
  it('prints the TUI line except for execute', () => {
    const workflow = read('workflows/run/WORKFLOW.md');
    expect(workflow).toContain('Otherwise, for any workflow but `execute` and a `--hands-off` `write-spec`, print `Run /sdlc-<workflow> in the TUI.` and stop.');
    expect(workflow).toContain('tell the person to type `/sdlc-<workflow> <arguments>` in this session');
  });

  it('starts the headless controller instead of running a stage itself (#816)', () => {
    const gates = read('references/projects-gates.md');
    expect(gates).toContain('The controller needs no hooks module and no supervising session');
    expect(gates).toContain('with `run_in_background: true`');
  });
});

describe('@SCN004 Here-document bodies are not commands', () => {
  it('finds no merge in a here-document body', () => {
    const command = "git commit -F - <<'EOF'\nfix: guard gh pr merge 999999\nEOF\ngit push";
    expect(stripHeredocBodies(command)).toBe("git commit -F - <<'EOF'\ngit push");
    expect(mergeGuardInvocations(command)).toEqual([]);
    expect(mergeGuardInvocations('cat <<-END > f\n\tgh pr merge 4\n\tEND')).toEqual([]);
  });

  it('still guards a merge outside the body', () => {
    expect(mergeGuardInvocations('cat <<EOF > notes\ngh pr merge 1\nEOF\ngh pr merge 5 --squash'))
      .toEqual([{ target: '5', repo: null, cwd: null }]);
    expect(mergeGuardInvocations('false && gh pr merge 999999')).toEqual([{ target: '999999', repo: null, cwd: null }]);
  });
});
