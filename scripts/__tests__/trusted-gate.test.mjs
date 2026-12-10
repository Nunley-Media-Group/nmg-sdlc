// @SCN017 (specs/584-…, amended for #681): the upgrade item that moves a project to the trusted-gate model.
import { afterEach, describe, expect, it } from '@jest/globals';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { applySteeringPlan, createInitializePlan } from '../sdlc-steering.mjs';
import { applyTrustedGateItem, applyUpgrade, detectUpgrade } from '../sdlc-upgrade.mjs';
import { CONVENTIONS_HEADING, applyTrustedGate, detectTrustedGate, printTrustedGateCli, runTrustedGateCli, workflowSteps } from '../trusted-gate.mjs';

const noNetworkRun = () => ({ status: 1, stdout: '', stderr: 'network disabled in test' });
const roots = [];
afterEach(() => { while (roots.length) fs.rmSync(roots.pop(), { recursive: true, force: true }); });

const write = (root, rel, text) => {
  fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  fs.writeFileSync(path.join(root, rel), text);
};
const read = (root, rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const tests = { id: 'unit.tests', provider: 'builtin.command', required: true, when: { kind: 'always' },
  config: { program: 'npm', args: ['test', '--'], cwd: 'app', env: [] } };
const STRUCTURE = { id: 'project.structure', path: 'steering/snippets/project-structure.md', consumers: ['worker:implement'], slot: 'body', order: 500,
  content: '# Structure\n\nLayout.\n' };

const CI = `name: ci
on:
  pull_request:
    types: [opened]
jobs:
  check:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - name: Install
        working-directory: app
        run: npm ci
      - name: Lint
        run: npx eslint .
      # a comment between steps
      - name: Tests
        working-directory: app
        run: npm test
      - name: Spec check
        run: |
          set -euo pipefail
          # inline comment
          node scripts/specs.mjs --strict

      - name: "Quoted"
        run: 'node tools/x.mjs'
`;
const RELEASE = 'name: release\non:\n  push:\n    branches: [main]\njobs:\n  r:\n    steps:\n      - run: node scripts/publish.mjs\n';
const MANAGED = '# nmg-sdlc-managed: contribution-gate\non: pull_request\njobs:\n  g:\n    steps:\n      - run: node gate.mjs\n';

/** A project with a valid steering runtime, a structure snippet without conventions and the given workflows. */
async function project(workflows = { 'ci.yml': CI, 'release.yml': RELEASE, 'gate.yml': MANAGED }) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'nmg-trusted-gate-')));
  roots.push(root);
  await applySteeringPlan(root, createInitializePlan(root, { snippets: [STRUCTURE], validations: [tests] }));
  for (const [name, text] of Object.entries(workflows)) write(root, `.github/workflows/${name}`, text);
  return root;
}
const proposal = (root, value) => {
  const file = path.join(root, '.nmg-sdlc', 'plans', 'trusted-gate.json');
  write(root, '.nmg-sdlc/plans/trusted-gate.json', JSON.stringify(value));
  return file;
};
const CONVENTIONS = `${CONVENTIONS_HEADING}\n\n| Files | Convention |\n|-------|------------|\n| \`src/*.js\` | Under 400 lines. |\n`;
const lintValidation = { id: 'repo.lint', provider: 'builtin.command', required: true, when: { kind: 'always' },
  config: { program: 'npx', args: ['eslint', '.'], cwd: '.', env: [] }, tier: 'change' };

describe('@SCN017 Upgrade proposes moving a project to the trusted-gate model', () => {
  it('reads every step of a workflow with its name, commands and working directory', () => {
    const steps = workflowSteps(CI);
    expect(steps.map((step) => step.name)).toEqual([null, 'Install', 'Lint', 'Tests', 'Spec check', 'Quoted']);
    expect(steps[3]).toMatchObject({ run: ['npm test'], cwd: 'app' });
    expect(steps[4].run).toEqual(['set -euo pipefail', 'node scripts/specs.mjs --strict']);
    expect(steps[5].run).toEqual(['node tools/x.mjs']);
    expect(workflowSteps('jobs:\n  a:\n    steps:\n    - run: a\n    name: b\n')).toHaveLength(1);
  });

  it('reports the missing conventions section and each merge-blocking CI-only check, bound to a digest', async () => {
    const root = await project();
    const item = detectTrustedGate(root);
    expect(item).toMatchObject({ kind: 'trusted-gate', findings: ['structure_conventions_missing', 'ci_only_checks'], structureSnippet: STRUCTURE.path });
    expect(item.id).toBe(`trusted-gate:${item.digest}`);
    // Setup steps, the registered `npm test` step, the push-only workflow and the managed gate are not CI-only checks.
    expect(item.ciOnlySteps.map((step) => [step.id, step.name, step.lines])).toEqual([
      ['.github/workflows/ci.yml#3', 'Lint', [13, 14]],
      ['.github/workflows/ci.yml#5', 'Spec check', [19, 23]],
      ['.github/workflows/ci.yml#6', 'Quoted', [25, 26]],
    ]);
    expect(detectUpgrade(root, { run: noNetworkRun }).items.find((entry) => entry.kind === 'trusted-gate')?.id).toBe(item.id);
  });

  it('applies the approved proposal: conventions, validations, exactly the approved steps, and nothing else', async () => {
    const root = await project();
    const item = detectTrustedGate(root);
    const releaseBefore = read(root, '.github/workflows/release.yml');
    const result = await applyTrustedGate(root, item.id, proposal(root, {
      conventions: CONVENTIONS, validations: [lintValidation], removeSteps: ['.github/workflows/ci.yml#3'],
    }));
    expect(result).toMatchObject({ ok: true, status: 'applied', updated: ['.github/workflows/ci.yml', 'steering/manifest.json', STRUCTURE.path], deleted: [] });
    expect(read(root, STRUCTURE.path)).toBe(`${STRUCTURE.content}\n${CONVENTIONS}`);
    expect(JSON.parse(read(root, 'steering/manifest.json')).validations.map((v) => v.id)).toEqual(['unit.tests', 'repo.lint']);
    const ci = read(root, '.github/workflows/ci.yml');
    expect(ci).not.toContain('npx eslint');
    expect(ci).toContain('node scripts/specs.mjs --strict');
    expect(read(root, '.github/workflows/release.yml')).toBe(releaseBefore);
    // The kept steps are listed again; the conventions finding is gone.
    expect(detectTrustedGate(root)).toMatchObject({ findings: ['ci_only_checks'] });
    expect(detectTrustedGate(root).ciOnlySteps.map((step) => step.name)).toEqual(['Spec check', 'Quoted']);
  });

  it('deletes a workflow only when every CI-only step of it is approved, and a clean project reports nothing', async () => {
    const root = await project();
    const item = detectTrustedGate(root);
    const steps = item.ciOnlySteps.map((step) => step.id);
    const partial = await applyTrustedGate(root, item.id, proposal(root, { removeSteps: steps.slice(0, 1), deleteWorkflows: ['.github/workflows/ci.yml'] }));
    expect(partial.reasonCode).toBe('trusted_gate_proposal_invalid');
    const done = await applyTrustedGate(root, item.id, proposal(root, { conventions: CONVENTIONS, removeSteps: steps, deleteWorkflows: ['.github/workflows/ci.yml'] }));
    expect(done).toMatchObject({ ok: true, deleted: ['.github/workflows/ci.yml'] });
    expect(fs.existsSync(path.join(root, '.github/workflows/ci.yml'))).toBe(false);
    expect(detectTrustedGate(root)).toBeNull();
  });

  it('refuses a stale digest, an invalid proposal or an unsafe target before any write, and restores on a rejected manifest', async () => {
    const root = await project();
    const item = detectTrustedGate(root);
    const before = read(root, 'steering/manifest.json');
    expect((await applyTrustedGate(root, 'trusted-gate:0', proposal(root, {}))).reasonCode).toBe('trusted_gate_plan_stale');
    for (const bad of [[], { extra: 1 }, { conventions: '## Other\n' }, { validations: [{ id: 'unit.tests' }] }, { validations: 'x' },
      { removeSteps: ['.github/workflows/release.yml#1'] }, { deleteWorkflows: ['.github/workflows/release.yml'] }]) {
      expect((await applyTrustedGate(root, item.id, proposal(root, bad))).reasonCode).toBe('trusted_gate_proposal_invalid');
    }
    expect((await applyTrustedGate(root, item.id, path.join(root, 'missing.json'))).reasonCode).toBe('trusted_gate_proposal_invalid');
    const rejected = await applyTrustedGate(root, item.id, proposal(root, {
      validations: [{ id: 'bad', provider: 'builtin.command', required: true, when: { kind: 'never' }, config: {} }], removeSteps: ['.github/workflows/ci.yml#3'],
    }));
    expect(rejected.reasonCode).toBe('trusted_gate_apply_invalid');
    expect(read(root, 'steering/manifest.json')).toBe(before);
    expect(read(root, '.github/workflows/ci.yml')).toBe(CI);
    // A workflow reached through a symlinked directory is read but never written.
    fs.renameSync(path.join(root, '.github/workflows'), path.join(root, 'real-workflows'));
    fs.symlinkSync(path.join(root, 'real-workflows'), path.join(root, '.github/workflows'));
    const linked = detectTrustedGate(root);
    const unsafe = await applyTrustedGate(root, linked.id, proposal(root, { removeSteps: ['.github/workflows/ci.yml#3'] }));
    expect(unsafe.reasonCode).toBe('trusted_gate_target_invalid');
    expect(read(root, 'real-workflows/ci.yml')).toBe(CI);
  });

  it('a project without a manifest, a parseable manifest or findings has no item', async () => {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'nmg-trusted-gate-')));
    roots.push(root);
    expect(detectTrustedGate(root)).toBeNull();
    write(root, 'steering/manifest.json', '{');
    expect(detectTrustedGate(root)).toBeNull();
    write(root, 'steering/manifest.json', JSON.stringify({ snippets: 'x', validations: 'x' }));
    write(root, '.github/workflows/no-on.yml', 'jobs:\n  a:\n    steps:\n      - run: node x.mjs\n');
    write(root, '.github/workflows/notes.txt', 'run: node x.mjs\n');
    expect(detectTrustedGate(root)).toBeNull();
  });

  it('runs from the command line and from a full upgrade apply that approves the item', async () => {
    const root = await project();
    expect((await runTrustedGateCli(['detect', '--root', root])).output.item.kind).toBe('trusted-gate');
    expect((await runTrustedGateCli(['apply', '--root', root])).exitCode).toBe(2);
    expect((await runTrustedGateCli(['detect', '--bogus', 'x'])).exitCode).toBe(2);
    let printed = '';
    expect(await printTrustedGateCli(['apply', '--root', root, '--approve', 'trusted-gate:0', '--proposal', proposal(root, {})], (text) => { printed += text; })).toBe(1);
    expect(JSON.parse(printed).reasonCode).toBe('trusted_gate_plan_stale');
    expect(() => applyUpgrade(root, ['trusted-gate:0'], noNetworkRun)).toThrow(expect.objectContaining({ reasonCode: 'trusted_gate_plan_stale' }));
    const item = detectTrustedGate(root);
    proposal(root, { conventions: CONVENTIONS });
    const report = applyUpgrade(root, [item.id], noNetworkRun);
    expect(report.results.find((entry) => entry.id === item.id)).toMatchObject({ status: 'applied', updated: ['steering/manifest.json', STRUCTURE.path] });
    proposal(root, { extra: true });
    expect(applyTrustedGateItem(root, detectTrustedGate(root)).status).toBe('failed:trusted_gate_proposal_invalid');
    fs.rmSync(path.join(root, '.github/workflows/ci.yml'));
    expect(applyTrustedGateItem(root, { id: 'trusted-gate:x' }).status).toBe('already-current');
    fs.rmSync(path.join(root, '.nmg-sdlc/plans/trusted-gate.json'));
    write(root, '.github/workflows/ci.yml', CI);
    expect(applyTrustedGateItem(root, detectTrustedGate(root)).status).toBe('failed:trusted_gate_proposal_invalid');
  });
});

// specs/830-…: a step that cannot run on any merge trigger the workflow names is not a merge check.
describe('#830 CI-only checks leave out steps whose if: excludes the merge triggers', () => {
  const ids = (item) => item.ciOnlySteps.map((step) => [step.id, step.name]);

  it('@SCN830-1 a job that excludes merge triggers has no CI-only checks', async () => {
    const root = await project({ 'infrastructure.yml': `name: infra
on:
  pull_request:
  push:
    branches: [main]
jobs:
  plan:
    if: github.event_name != 'pull_request'
    steps:
      - run: terraform plan
  apply:
    runs-on: ubuntu-latest
    if: \${{ github.event_name == 'push' && github.ref == 'refs/heads/main' }}
    steps:
      - run: terraform apply
  bootstrap:
    if: >-
      github.event_name == 'workflow_dispatch' ||
      (GitHub.Event_Name == 'PUSH' && inputs.bootstrap)
    steps:
      - run: ./bootstrap.sh
  tunnels:
    steps:
      - run: ./tunnels.sh
    if: "always() && github.ref == 'refs/heads/main'" # deploy only
  off:
    if: false
    steps:
      - run: ./off.sh
  lint:
    steps:
      - name: Lint
        run: npx eslint .
      - name: Publish
        if: github.event_name == 'push'
        run: ./publish.sh
      - if: |
          !(github.event_name == 'pull_request')
        run: ./notify.sh
` });
    expect(ids(detectTrustedGate(root))).toEqual([['.github/workflows/infrastructure.yml#6', 'Lint']]);
  });

  it('@SCN830-2 an unknown, true or unparseable condition still reports its steps', async () => {
    const job = (name, condition) => `  ${name}:\n    if: ${condition}\n    steps:\n      - name: ${name}\n        run: ./${name}.sh\n`;
    const conditions = {
      runs: "github.event_name == 'pull_request'",
      negated: "!(github.event_name == 'push')",
      unknown: "github.repository == 'o/r'",
      queueOnly: "github.event_name != 'pull_request'",
      unparseable: "github.event_name == 'push' ||",
      status: "always() || github.event_name == 'push'",
      interpolated: "${{ github.event_name == 'push' }} && true",
      mixedTypes: "(inputs.target || true) != true",
      pullRef: "github.ref != 'refs/pull/7/merge'",
    };
    const root = await project({
      'ci.yml': `on: [pull_request, merge_group]\njobs:\n${Object.entries(conditions).map(([name, condition]) => job(name, condition)).join('')}`
        + '  steps:\n    steps:\n      - name: step\n        if: github.actor != \'bot\'\n        run: ./step.sh\n',
      // A pull_request_target run has the base branch's ref, so a ref comparison decides nothing for it.
      'target.yml': `on:\n  pull_request_target:\njobs:\n${job('target', "github.ref == 'refs/heads/release'")}`,
    });
    expect(ids(detectTrustedGate(root)).map(([, name]) => name)).toEqual([...Object.keys(conditions), 'step', 'target']);
  });
});
