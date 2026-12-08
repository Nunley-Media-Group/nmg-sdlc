import { describe, expect, it } from '@jest/globals';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
  AUTOMATED_COMMANDS,
  DIRECT_COMMANDS,
  INTERACTIVE_COMMANDS,
  renderAutomatedCommandMarkdown,
} from '../../src/sdlc-commands.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

function read(relativePath) {
  return fs.readFileSync(path.join(repoRoot, relativePath), 'utf8');
}

const claudeAvailable = spawnSync('claude', ['--version'], { encoding: 'utf8' }).status === 0;

describe('@SCN020 Claude Code plugin commands', () => {
  it('declares only sdlc-prefixed public commands', () => {
    expect(INTERACTIVE_COMMANDS.map(([name]) => name)).toEqual([
      'sdlc-draft-issue', 'sdlc-write-spec', 'sdlc-onboard-project',
      'sdlc-upgrade-project', 'sdlc-steering', 'sdlc-run-retro', 'sdlc-execute',
    ]);
    expect(AUTOMATED_COMMANDS.map(([name]) => name)).toEqual([
      'sdlc-status', 'sdlc-verify-code', 'sdlc-open-pr', 'sdlc-verify-full', 'sdlc-run',
    ]);
    expect(DIRECT_COMMANDS).toEqual(['sdlc-execute']);
  });

  it('serves interactive commands from the hooks module and automated ones from command files', () => {
    const hooks = JSON.parse(read('hooks/hooks.json'));
    expect(hooks).toEqual({ modules: ['./register.ts'] });
    const source = read('hooks/register.ts');
    expect(source).toContain("from '../src/host-events.mjs'");
    expect(source).toContain('for (const [name, , description] of INTERACTIVE_COMMANDS)');
    expect(source).toContain("$.command.run({ command: 'plan', args: '' })");
    expect(source).toContain('await $.prompt.submit({ text, asUser: true })');
    expect(source).toContain("'sdlc-execute': '[--check-in-seconds N] [#N ...]'");
    expect(source).not.toContain('--retain-worker');
    // /sdlc-execute, TUI or headless, submits its workflow as the prompt: a command's own `{ text }` answer is only printed.
    // Headless interactive commands always refuse (AC9): autopilot is removed.
    expect(source).toContain('if (DIRECT_COMMANDS.includes(name)) {');
    expect(source).toContain('$.clock.after(1, () => { void $.prompt.submit({ text: rendered.text, asUser: true }) })');
    // An empty roster refuses an interactive command only when the host offers no AskUserQuestion (#645).
    expect(source).toContain("if (noSurface && name !== 'sdlc-execute' && !(await hasUi($))) {");
    expect(source).toContain("await $.tool.call({ tool: 'EnterPlanMode' })");
    expect(source).not.toContain('NMG_SDLC_AUTOPILOT');
    expect(source).not.toMatch(/return \{ text: `\$\{name === 'sdlc-execute'/);
    expect(source).toContain('scripts/sdlc-render-prompt.mjs');
    expect(source).not.toMatch(/herdr/i);
    for (const [name] of INTERACTIVE_COMMANDS) {
      expect(fs.existsSync(path.join(repoRoot, 'commands', `${name}.md`))).toBe(false);
    }
    for (const [name, skill, description] of AUTOMATED_COMMANDS) {
      expect(read(`commands/${name}.md`)).toBe(renderAutomatedCommandMarkdown(name, skill, description, repoRoot));
    }
  });

  it('writes command files that Claude Code materializes under -p and in the TUI', () => {
    const markdown = renderAutomatedCommandMarkdown('sdlc-status', 'status', 'Report read-only SDLC status', repoRoot);
    expect(markdown.startsWith('---\ndescription: "Report read-only SDLC status"\nargument-hint: "[--json]"\nmodel: haiku\n---\n\n')).toBe(true);
    expect(markdown).not.toContain('<plugin-root>');
    expect(markdown).toContain('${CLAUDE_PLUGIN_ROOT}/scripts/sdlc-status.mjs');
  });

  it('declares each automated command file\'s model in its frontmatter', () => {
    const models = Object.fromEntries(AUTOMATED_COMMANDS.map(([name]) => [
      name, read(`commands/${name}.md`).match(/^---\n[\s\S]*?^model: (\S+)$[\s\S]*?^---$/m)?.[1],
    ]));
    expect(models).toEqual({ 'sdlc-status': 'haiku', 'sdlc-verify-code': 'opus', 'sdlc-open-pr': 'haiku', 'sdlc-verify-full': 'haiku', 'sdlc-run': 'opus' });
  });

  it('declares effort only for the automated commands that set one', () => {
    const efforts = Object.fromEntries(AUTOMATED_COMMANDS.map(([name]) => [
      name, read(`commands/${name}.md`).match(/^---\n[\s\S]*?^effort: (\S+)$[\s\S]*?^---$/m)?.[1],
    ]));
    expect(efforts).toEqual({ 'sdlc-status': undefined, 'sdlc-verify-code': undefined, 'sdlc-open-pr': 'xhigh', 'sdlc-verify-full': undefined });
    expect(read('commands/sdlc-open-pr.md').startsWith('---\ndescription: "Deliver verified work through exact-head PR merge"\nargument-hint: "[#N]"\nmodel: haiku\neffort: xhigh\n---\n\n')).toBe(true);
  });

  it('ships a Claude Code manifest and no OMP extension surface', () => {
    const plugin = JSON.parse(read('.claude-plugin/plugin.json'));
    const manifest = JSON.parse(read('package.json'));
    expect(plugin.name).toBe('nmg-sdlc');
    expect(plugin.version).toBe(manifest.version);
    expect(read('VERSION').trim()).toBe(manifest.version);
    expect(manifest).not.toHaveProperty('omp');
    expect(fs.existsSync(path.join(repoRoot, 'src', 'extension.ts'))).toBe(false);
    expect(fs.existsSync(path.join(repoRoot, 'skills'))).toBe(false);
    expect(fs.existsSync(path.join(
      repoRoot,
      'workflows/address-pr-comments/references/fetch-threads.md;skills/address-pr-comments/references/fix-loop.md;skills/address-pr-comments/references/polling.md',
    ))).toBe(false);
    expect(fs.existsSync(path.join(
      repoRoot,
      'workflows/start-issue/references/milestone-selection.md;skills/start-issue/references/stale-remote-branch.md;skills/start-issue/references/project-status.md',
    ))).toBe(false);
  });

  it('keeps the hooks module free of Node imports', () => {
    for (const file of ['hooks/register.ts', 'src/host-events.mjs', 'src/execute-host.mjs']) {
      expect(`${file}\n${read(file)}`).not.toMatch(/from ['"]node:|require\(|import\(/);
    }
  });

  (claudeAvailable ? it : it.skip)('passes claude plugin validate and the hooks module tests', () => {
    const validate = spawnSync('claude', ['plugin', 'validate', repoRoot], { encoding: 'utf8' });
    expect(`${validate.stdout}${validate.stderr}`).toContain('Validation passed');
    const tested = spawnSync('claude', ['plugin', 'test', repoRoot], { encoding: 'utf8' });
    const output = `${tested.stdout}${tested.stderr}`;
    expect(output).toMatch(/\b0 fail\b/);
    expect(tested.status).toBe(0);
  }, 120_000);
});
