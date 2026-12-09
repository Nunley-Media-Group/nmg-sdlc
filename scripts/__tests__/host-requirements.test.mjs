// Scenario implementations for specs/746-declare-host-requirements-for-validations-and-never-count-an-unrun-validation-as-passed/feature.gherkin:
// validations declare the host capabilities they need, and a missing one is reported, never passed.
import { afterEach, describe, expect, it } from '@jest/globals';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadSteeringRuntime } from '../../src/sdlc-steering-runtime.mjs';
import { missingCapabilities } from '../../src/sdlc-verification-runtime.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (file) => fs.readFileSync(path.join(repoRoot, file), 'utf8');
const roots = [];
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });

/** A copy of this repository's steering with its manifest changed by `edit`. */
function steering(edit) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nmg-746-'));
  roots.push(root);
  fs.cpSync(path.join(repoRoot, 'steering'), path.join(root, 'steering'), { recursive: true });
  const file = path.join(root, 'steering', 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
  edit(manifest);
  fs.writeFileSync(file, JSON.stringify(manifest, null, 2));
  return root;
}
// The repository's own validations require capabilities it declares (#791 smoke-repository), so the test adds its probes
// to them rather than replacing them.
const requiring = (requires, capabilities) => (manifest) => {
  manifest.validations[0].requires = requires;
  if (capabilities) manifest.capabilities = { ...manifest.capabilities, ...capabilities };
};
const probe = { program: 'node', args: ['--version'] };

describe('@SCN001 Steering accepts known requirements and rejects others', () => {
  it('accepts built-in and declared capabilities', async () => {
    const runtime = await loadSteeringRuntime(steering(requiring(['docker', 'gpu'], { gpu: probe })), { metadataOnly: true });
    expect(runtime.validations[0].requires).toEqual(['docker', 'gpu']);
    expect(runtime.capabilities).toMatchObject({ gpu: probe });
  });

  it.each([
    ['an unknown capability', requiring(['gpu'])],
    ['a duplicate', requiring(['tmux', 'tmux'])],
    ['an empty list', requiring([])],
    ['a redefined built-in', requiring(['tmux'], { tmux: probe })],
  ])('rejects %s', async (_, edit) => {
    await expect(loadSteeringRuntime(steering(edit), { metadataOnly: true })).rejects.toThrow();
  });
});

describe('@SCN002 Missing capabilities are found by probing', () => {
  it('reports only the capabilities whose probe failed', () => {
    const seen = [];
    const fakeProbe = (program, args) => { seen.push([program, ...args].join(' ')); return { status: program === 'tmux' || program === 'node' ? 0 : 1 }; };
    const runtime = { projectRoot: fs.mkdtempSync(path.join(os.tmpdir(), 'nmg-746-probe-')), capabilities: { gpu: probe, fpga: { program: 'fpga-check', args: [] } } };
    roots.push(runtime.projectRoot);
    expect(missingCapabilities(runtime, ['tmux', 'docker', 'gpu', 'fpga', 'hooks'], { env: {}, probe: fakeProbe })).toEqual(['docker', 'fpga', 'hooks']);
    // hooks is missing without probing when the hooks module has not started this session.
    expect(seen).toEqual(['tmux -V', 'docker info', 'node --version', 'fpga-check']);
  });
});

describe('@SCN003 An unavailable validation is never passed, and full verification lists it apart', () => {
  it('records it incomplete with unavailableHere before running it', () => {
    const source = read('src/sdlc-verification-runtime.mjs');
    expect(source).toContain('const missing = missingCapabilities(runtime, validation.requires);');
    expect(source).toContain('effectiveStatus: "incomplete", ...recorded, unavailableHere: { missing }');
    expect(source.indexOf('const missing = missingCapabilities(')).toBeLessThan(source.indexOf('held = await acquireSlot({ label: whole'));
  });

  it('lists it apart in full verification', () => {
    const source = read('scripts/sdlc-verify-full.mjs');
    expect(source).toContain("status: unavailable.includes(result) ? 'unavailable_here' : result.effectiveStatus,");
    expect(source).toContain("result.effectiveStatus !== 'passed' && !unavailable.includes(result)");
    expect(source).toContain('unavailableHere: unavailable.map((result) => ({ id: result.id, missing: result.unavailableHere.missing }))');
  });
});

describe('@SCN004 This repository declares its requirements and the docs describe them', () => {
  it('declares hooks and tmux', () => {
    const manifest = JSON.parse(read('steering/manifest.json'));
    const requires = Object.fromEntries(manifest.validations.filter((v) => v.requires).map((v) => [v.id, v.requires]));
    expect(requires).toEqual({
      'repository.plugin-tests': ['hooks'], 'repository.plugin-tests.full': ['hooks'],
      'repository.nmg-sdlc-smoke': ['tmux', 'smoke-repository'], 'repository.nmg-sdlc-smoke.full': ['tmux', 'smoke-repository'],
    });
  });

  it('documents requires', () => {
    expect(read('references/steering-schema.md')).toContain('- `requires`: a non-empty list of unique host capabilities');
    expect(read('README.md')).toContain('| `"requires": ["tmux"]` |');
    expect(read('references/projects-gates.md')).toContain('`Run them on my computer`');
  });
});
