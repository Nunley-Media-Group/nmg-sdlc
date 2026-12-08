// Scenario implementations for specs/748-generate-a-cloud-environment-setup-script-from-steering/feature.gherkin:
// the cloud environment's setup script is printed from the project's steering.
import { afterEach, describe, expect, it } from '@jest/globals';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readManifestOptions } from '../../src/sdlc-steering-runtime.mjs';
import { cloudSetup, runCli } from '../sdlc-cloud-setup.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (file) => fs.readFileSync(path.join(repoRoot, file), 'utf8');
const roots = [];
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });

function project(manifest) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nmg-748-'));
  roots.push(root);
  fs.mkdirSync(path.join(root, 'steering'));
  fs.writeFileSync(path.join(root, 'steering', 'manifest.json'), JSON.stringify(manifest));
  return root;
}
const install = { program: 'uv', args: ['sync', '--frozen'], cwd: 'service' };
const login = { program: 'tool', args: ['auth', 'check'], env: ['TOOL_TOKEN'] };

describe('@SCN001 Steering accepts cloud commands and rejects other shapes', () => {
  it('returns the declared commands', () => {
    const options = readManifestOptions(project({ cloud: { setup: [install], session: [login] } }));
    expect(options.cloud).toEqual({ setup: [install], session: [login] });
  });

  it.each([
    ['an empty object', {}],
    ['an unknown key', { setup: [install], build: [install] }],
    ['an empty list', { setup: [] }],
    ['a shell program', { setup: [{ program: 'bash', args: ['-c', 'make'] }] }],
    ['an environment value', { setup: [{ program: 'make', args: [], env: ['TOKEN=secret'] }] }],
  ])('rejects %s', (_, cloud) => {
    expect(() => readManifestOptions(project({ cloud }))).toThrow();
  });
});

describe('@SCN002 The setup script is printed from steering', () => {
  it('prints the setup and session scripts', () => {
    const { setup, session } = cloudSetup(project({ cloud: { setup: [install, { program: 'make', args: ["it's"] }], session: [login] } }));
    expect(setup.split('\n')).toEqual([
      '#!/bin/bash',
      "# nmg-sdlc cloud setup: paste into the cloud environment's setup script (Project settings).",
      'set -euo pipefail',
      'cd "$(git rev-parse --show-toplevel 2>/dev/null || pwd)"',
      '(cd service && uv sync --frozen)',
      "make 'it'\\''s'",
      '',
    ]);
    expect(session).toContain('tool auth check');
    expect(session).not.toContain('TOOL_TOKEN');
  });

  it('falls back to worktree.setup and says when nothing is declared', () => {
    expect(cloudSetup(project({ worktree: { setup: install } })).setup).toContain('(cd service && uv sync --frozen)');
    const chunks = [];
    expect(runCli(['--project', project({})], { stdout: { write: (text) => chunks.push(text) } })).toBe(0);
    expect(chunks.join('')).toBe('# steering declares no setup command (cloud.setup or worktree.setup)\n');
  });
});

describe('@SCN003 Onboard, upgrade and the README point to it', () => {
  it.each(['workflows/onboard-project/WORKFLOW.md', 'workflows/upgrade-project/WORKFLOW.md', 'README.md', 'references/steering-schema.md'])('%s', (file) => {
    expect(read(file)).toContain('scripts/sdlc-cloud-setup.mjs --project .');
  });
});
