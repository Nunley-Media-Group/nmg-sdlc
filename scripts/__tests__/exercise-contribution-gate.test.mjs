import { describe, expect, test } from '@jest/globals';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const WORKFLOW_RELATIVE_PATH = '.github/workflows/nmg-sdlc-contribution-gate.yml';
const MANAGED_MARKER = '# nmg-sdlc-managed: contribution-gate';
const VERSION_PATTERN = /^# nmg-sdlc-managed-version:\s*(\d+)\s*$/m;
const CURRENT_VERSION = 9;
const AsyncFunction = Object.getPrototypeOf(async function evaluator() {}).constructor;

function readContract() {
  return fs.readFileSync(path.join(repoRoot, 'references/contribution-gate.md'), 'utf8');
}

function workflowTemplate() {
  const match = readContract().match(/```yaml\n([\s\S]*?)\n```/);
  if (!match) throw new Error('workflow template not found');
  return match[1];
}

function evaluatorSource() {
  const template = workflowTemplate();
  const marker = '          script: |\n';
  const start = template.indexOf(marker);
  if (start < 0) throw new Error('embedded github-script evaluator not found');
  return template
    .slice(start + marker.length)
    .split('\n')
    .map((line) => line.startsWith('            ') ? line.slice(12) : line)
    .join('\n');
}

const executeEvaluator = new AsyncFunction('github', 'context', 'core', 'Buffer', evaluatorSource());

function scaffoldProject() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nmg-sdlc-contribution-gate-'));
  fs.mkdirSync(path.join(dir, 'steering'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'steering', 'product.md'), '# Product\n');
  fs.writeFileSync(path.join(dir, 'steering', 'tech.md'), '# Tech\n');
  fs.writeFileSync(path.join(dir, 'steering', 'structure.md'), '# Structure\n');
  fs.writeFileSync(path.join(dir, 'CONTRIBUTING.md'), '# Contributing\n');
  return dir;
}

function workflowPath(projectDir) {
  return path.join(projectDir, WORKFLOW_RELATIVE_PATH);
}

function readIfExists(file) {
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
}

function ensureContributionGate(projectDir) {
  const target = workflowPath(projectDir);
  const existing = readIfExists(target);
  const status = { workflow: 'already present', path: WORKFLOW_RELATIVE_PATH, gaps: [] };

  if (existing === null) {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, workflowTemplate());
    status.workflow = 'created';
    return status;
  }

  if (!existing.includes(MANAGED_MARKER)) {
    status.workflow = 'skipped (unmanaged file at path)';
    status.gaps.push('unmanaged workflow occupies .github/workflows/nmg-sdlc-contribution-gate.yml');
    return status;
  }

  const version = Number(existing.match(VERSION_PATTERN)?.[1] ?? 0);
  if (version < CURRENT_VERSION) {
    fs.writeFileSync(target, workflowTemplate());
    status.workflow = 'updated';
  } else if (version > CURRENT_VERSION) {
    status.workflow = 'skipped (newer managed version)';
    status.gaps.push('managed workflow version is newer than this plugin');
  }

  return status;
}

function baseRepositoryFiles(overrides = {}) {
  return new Map(Object.entries({
    'CONTRIBUTING.md': '# Contributing\n',
    'steering/manifest.json': '{}\n',
    'steering/modules/product.mjs': '# Product\n',
    'steering/modules/tech.mjs': '# Tech\n',
    'steering/modules/structure.mjs': '# Structure\n',
    'steering/modules/verification.mjs': '# Verification\n',
    ...overrides,
  }));
}

function addSpec(files, directory, { issue = 143, tasks = '', requirements = '' } = {}) {
  files.set(`${directory}/requirements.md`, requirements || `# Requirements\n\n**Issue**: #${issue}\n`);
  files.set(`${directory}/design.md`, `# Design\n\n**Issue**: #${issue}\n`);
  files.set(`${directory}/tasks.md`, `# Tasks\n\n**Issue**: #${issue}\n\n${tasks}\n`);
  files.set(`${directory}/feature.gherkin`, `# Issue: #${issue}\nFeature: Gate\n`);
  return files;
}

function addAggregate(files, directory, { epic = 108, child = 143 } = {}) {
  files.set(`${directory}/requirements.md`, `# Epic Requirements\n\n**Epic**: #${epic}\n\nEO001: Deliver child #${child}.\n`);
  files.set(`${directory}/design.md`, '# Epic Design\n\nCoordination topology only.\n');
  files.set(`${directory}/epic-scope.json`, JSON.stringify({
    schemaVersion: 1,
    epic: { issue: epic },
    children: [{ issue: child, specPath: 'specs/143-gate', state: 'canonical' }],
  }));
  return files;
}

async function runEvaluator({
  title = 'feat: strengthen gate',
  body = '',
  changedPaths = [],
  repositoryFiles = baseRepositoryFiles(),
  issueLabels = {},
} = {}) {
  const errors = [];
  const infos = [];
  const failed = [];
  const contentCalls = [];
  const labelCalls = [];
  const notFound = () => Object.assign(new Error('not found'), { status: 404 });
  const github = {
    paginate: async () => changedPaths.map((filename) => ({ filename })),
    rest: {
      pulls: { listFiles: async () => ({ data: [] }) },
      repos: {
        getContent: async ({ path: requestedPath }) => {
          contentCalls.push(requestedPath);
          if (!repositoryFiles.has(requestedPath)) throw notFound();
          return {
            data: {
              type: 'file',
              encoding: 'base64',
              content: Buffer.from(repositoryFiles.get(requestedPath), 'utf8').toString('base64'),
            },
          };
        },
      },
      issues: {
        listLabelsOnIssue: async ({ issue_number: issueNumber }) => {
          labelCalls.push(issueNumber);
          return { data: (issueLabels[issueNumber] || []).map((name) => ({ name })) };
        },
      },
    },
  };
  const context = {
    repo: { owner: 'nmg', repo: 'project' },
    payload: { pull_request: { number: 9, title, body, head: { sha: 'abc123' } } },
  };
  const core = {
    error: (message) => errors.push(message),
    info: (message) => infos.push(message),
    setFailed: (message) => failed.push(message),
  };

  await executeEvaluator(github, context, core, Buffer);
  return { errors, infos, failed, contentCalls, labelCalls };
}

function normalScenario({
  issue = 143,
  directory = 'specs/143-gate',
  sourcePath = 'scripts/check-gate.mjs',
  tasks = `**File(s)**: \`${sourcePath}\``,
  verification = `\`node ${sourcePath}\` — passed (12 tests)`,
  changedPaths,
  repositoryFiles,
} = {}) {
  const files = repositoryFiles || addSpec(baseRepositoryFiles(), directory, { issue, tasks });
  return {
    body: `Closes #${issue}\n\nSpec: ${directory}/\n\nSteering: aligns with steering/tech.md.\n\n## Verification\n${verification}`,
    changedPaths: changedPaths || [sourcePath, `${directory}/requirements.md`],
    repositoryFiles: files,
  };
}

describe('contribution gate lifecycle coverage (issues #125, #143, and #177)', () => {
  test('onboarding-style setup creates version 9 and rerun is idempotent', () => {
    const project = scaffoldProject();

    expect(ensureContributionGate(project)).toEqual({ workflow: 'created', path: WORKFLOW_RELATIVE_PATH, gaps: [] });
    expect(fs.readFileSync(workflowPath(project), 'utf8')).toContain('# nmg-sdlc-managed-version: 9');
    expect(ensureContributionGate(project)).toEqual({ workflow: 'already present', path: WORKFLOW_RELATIVE_PATH, gaps: [] });
  });

  test('upgrade updates version 1 and preserves unrelated workflows', () => {
    const project = scaffoldProject();
    const target = workflowPath(project);
    const unrelated = path.join(project, '.github/workflows/project-ci.yml');
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, `${MANAGED_MARKER}\n# nmg-sdlc-managed-version: 1\nname: old gate\n`);
    fs.writeFileSync(unrelated, 'name: project ci\non: [push]\n');

    expect(ensureContributionGate(project)).toEqual({ workflow: 'updated', path: WORKFLOW_RELATIVE_PATH, gaps: [] });
    expect(fs.readFileSync(target, 'utf8')).toContain('# nmg-sdlc-managed-version: 9');
    expect(fs.readFileSync(unrelated, 'utf8')).toBe('name: project ci\non: [push]\n');
  });

  test('upgrade updates a version 8 gate to version 9 that skips drafts (issue #674)', () => {
    const project = scaffoldProject();
    const target = workflowPath(project);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, `${MANAGED_MARKER}\n# nmg-sdlc-managed-version: 8\nname: nmg-sdlc contribution gate\n`);

    expect(ensureContributionGate(project)).toEqual({ workflow: 'updated', path: WORKFLOW_RELATIVE_PATH, gaps: [] });
    expect(fs.readFileSync(target, 'utf8')).toContain('# nmg-sdlc-managed-version: 9');
    expect(fs.readFileSync(target, 'utf8')).toContain('if: github.event.pull_request.draft == false');
  });

  test('unmanaged file at approved path is not overwritten and records a gap', () => {
    const project = scaffoldProject();
    const target = workflowPath(project);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, 'name: user owned gate\n');

    const status = ensureContributionGate(project);

    expect(status.workflow).toBe('skipped (unmanaged file at path)');
    expect(status.gaps).toEqual(['unmanaged workflow occupies .github/workflows/nmg-sdlc-contribution-gate.yml']);
    expect(fs.readFileSync(target, 'utf8')).toBe('name: user owned gate\n');
  });
});

describe('exact embedded contribution evaluator (issues #143, #177, and #199)', () => {
  test('passes a coherent issue, spec, path, steering, verification, and guide graph', async () => {
    const result = await runEvaluator(normalScenario());

    expect(result.errors).toEqual([]);
    expect(result.failed).toEqual([]);
    expect(result.infos).toContain('nmg-sdlc contribution evidence is consistent.');
  });

  test('passes a PR that only touches specs/{N}-{slug} plus Closes #N', async () => {
    const files = addSpec(baseRepositoryFiles(), 'specs/42-add-export-csv', {
      issue: 42,
      tasks: '**File(s)**: `specs/42-add-export-csv/`',
    });
    const result = await runEvaluator({
      body: 'Closes #42\n\nSteering: steering/tech.md\n\n## Verification\nAC1: passed',
      changedPaths: ['specs/42-add-export-csv/requirements.md'],
      repositoryFiles: files,
    });
    expect(result.errors).toEqual([]);
  });

  test('rejects a PR that only names a legacy specs/feature-* directory', async () => {
    const files = addSpec(baseRepositoryFiles(), 'specs/feature-foo', {
      issue: 42,
      tasks: '**File(s)**: `scripts/check-gate.mjs`',
    });
    const result = await runEvaluator({
      body: 'Closes #42\n\nSpec: specs/feature-foo/\n\nSteering: steering/tech.md\n\n## Verification\n`node scripts/check-gate.mjs` — passed',
      changedPaths: ['scripts/check-gate.mjs', 'specs/feature-foo/requirements.md'],
      repositoryFiles: files,
    });
    expect(result.errors.join('\n')).toContain('Missing spec evidence: name or change the relevant `specs/{N}-{slug}` directory.');
  });

  test('treats leftover epic paths as relevant, not spec evidence', async () => {
    const result = await runEvaluator({
      body: 'Refs #108\n\nAggregate: specs/epic-delivery/\n\nSteering: steering/tech.md\n\n## Verification\n`node test` — passed',
      changedPaths: ['specs/epic-delivery/epic-scope.json'],
      repositoryFiles: addAggregate(baseRepositoryFiles(), 'specs/epic-delivery'),
    });
    expect(result.errors.join('\n')).toContain('Missing spec evidence');
    expect(result.errors.join('\n')).not.toContain('Epic aggregate evidence is coordination-only');
  });

  test('retains actionable missing spec, steering, and guide failures', async () => {
    const missingSpec = await runEvaluator({
      body: 'Closes #143\n\nSteering: steering/tech.md\n\n## Verification\n`node test` — passed',
      changedPaths: ['README.md'],
    });
    expect(missingSpec.errors.join('\n')).toContain('Missing spec evidence');

    const missingSteeringFiles = addSpec(baseRepositoryFiles(), 'specs/143-gate', {
      issue: 143,
      tasks: '**File(s)**: `scripts/check-gate.mjs`',
    });
    missingSteeringFiles.delete('steering/manifest.json');
    const missingSteering = await runEvaluator(normalScenario({ repositoryFiles: missingSteeringFiles }));
    expect(missingSteering.errors.join('\n')).toContain('Missing steering artifacts: expected steering/manifest.json');

    const missingGuideFiles = addSpec(baseRepositoryFiles(), 'specs/143-gate', {
      issue: 143,
      tasks: '**File(s)**: `scripts/check-gate.mjs`',
    });
    missingGuideFiles.delete('CONTRIBUTING.md');
    const missingGuide = await runEvaluator(normalScenario({ repositoryFiles: missingGuideFiles }));
    expect(missingGuide.errors.join('\n')).toContain('Missing `CONTRIBUTING.md`');
  });

  test('rejects a mismatched selected spec and ignores quoted historical issue text', async () => {
    const files = addSpec(baseRepositoryFiles(), 'specs/143-current', {
      issue: 143,
      tasks: '**File(s)**: `scripts/check-gate.mjs`',
    });
    addSpec(files, 'specs/999-unrelated', { issue: 1 });
    const result = await runEvaluator({
      body: 'Closes #143\n\n> Historical example: Closes #999\n\nSteering: steering/tech.md\n\n## Verification\n`node scripts/check-gate.mjs` — passed',
      changedPaths: [
        'scripts/check-gate.mjs',
        'specs/143-current/requirements.md',
        'specs/999-unrelated/requirements.md',
      ],
      repositoryFiles: files,
    });

    expect(result.errors.join('\n')).toContain('Issue/spec mismatch');
    expect(result.errors.join('\n')).toContain('specs/999-unrelated');
  });

  test('deduplicates and caps selected spec reads at five directories', async () => {
    const files = baseRepositoryFiles();
    const changedPaths = ['scripts/check-gate.mjs'];
    for (let issue = 1; issue <= 7; issue += 1) {
      const directory = `specs/${issue}-gate`;
      addSpec(files, directory, {
        issue,
        tasks: issue === 1 ? '**File(s)**: `scripts/check-gate.mjs`' : '',
      });
      changedPaths.push(`${directory}/requirements.md`);
    }
    const result = await runEvaluator({
      body: 'Closes #1 #2 #3 #4 #5 #6 #7\n\nSteering: steering/tech.md\n\n## Verification\n`node scripts/check-gate.mjs` — passed',
      changedPaths,
      repositoryFiles: files,
    });

    expect(result.contentCalls.filter((item) => item.startsWith('specs/'))).toHaveLength(20);
    expect(new Set(result.contentCalls.filter((item) => item.startsWith('specs/'))).size).toBe(20);
    expect(result.errors).toEqual([]);
  });

  test.each([
    ['exact path', '**File(s)**: `scripts/check-gate.mjs`'],
    ['directory prefix', '**File(s)**: `scripts/`'],
    ['path-specific behavior', 'Behavior for scripts/check-gate.mjs: rejects mismatched issue/spec sets'],
  ])('accepts %s mapping evidence', async (_name, tasks) => {
    const result = await runEvaluator(normalScenario({ tasks }));
    expect(result.errors).toEqual([]);
  });

  test('rejects similarly named and evidence-only path stand-ins', async () => {
    const similar = await runEvaluator(normalScenario({
      tasks: '**File(s)**: `scripts/check-gate.mjs.bak`',
      verification: '`node test` — passed',
    }));
    expect(similar.errors.join('\n')).toContain('Unmatched changed paths: scripts/check-gate.mjs.');

    const evidenceOnly = await runEvaluator(normalScenario({
      sourcePath: 'scripts/real-gate.mjs',
      tasks: '**File(s)**: `specs/143-gate/verification-report.md`',
      verification: '`node test` — passed',
    }));
    expect(evidenceOnly.errors.join('\n')).toContain('Unmatched changed paths: scripts/real-gate.mjs.');
  });

  test.each([
    ['command plus outcome', '`node scripts/check-gate.mjs` — passed (12 tests)'],
    ['acceptance result', 'AC9: passed'],
    ['changed-path result', 'scripts/check-gate.mjs — verified'],
  ])('accepts specific verification from a %s', async (_name, verification) => {
    const scenario = normalScenario({ verification });
    const result = await runEvaluator(scenario);
    expect(result.errors).toEqual([]);
  });

  test('accepts a non-empty committed verification report', async () => {
    const scenario = normalScenario({ verification: '' });
    scenario.repositoryFiles.set('verification-report.md', '# Verification\n\n12 cases passed.\n');
    scenario.changedPaths.push('verification-report.md');
    const result = await runEvaluator(scenario);
    expect(result.errors).toEqual([]);
  });

  test('rejects generic and quoted historical verification language', async () => {
    const generic = await runEvaluator(normalScenario({ verification: 'Tests run and verification complete.' }));
    expect(generic.errors.join('\n')).toContain('Missing specific verification');

    const quoted = await runEvaluator(normalScenario({ verification: '> `node scripts/check-gate.mjs` — passed' }));
    expect(quoted.errors.join('\n')).toContain('Missing specific verification');
  });

  test('ignores hidden HTML comments as issue and verification evidence', async () => {
    const directory = 'specs/143-gate';
    const files = addSpec(baseRepositoryFiles(), directory, {
      issue: 143,
      tasks: '**File(s)**: `scripts/check-gate.mjs`',
    });
    const hiddenIssue = await runEvaluator({
      body: `<!-- Closes #143 -->\n\nSpec: ${directory}/\n\nSteering: steering/tech.md\n\n## Verification\n\`node scripts/check-gate.mjs\` — passed`,
      changedPaths: ['scripts/check-gate.mjs', `${directory}/requirements.md`],
      repositoryFiles: files,
    });
    expect(hiddenIssue.errors.join('\n')).toContain('Missing issue evidence');

    const hiddenVerification = await runEvaluator(normalScenario({
      verification: '<!-- `node scripts/check-gate.mjs` — passed -->',
    }));
    expect(hiddenVerification.errors.join('\n')).toContain('Missing specific verification');

    const hiddenTask = await runEvaluator(normalScenario({
      tasks: '<!-- **File(s)**: `scripts/check-gate.mjs` -->',
      verification: '`node test` — passed',
    }));
    expect(hiddenTask.errors.join('\n')).toContain('Unmatched changed paths: scripts/check-gate.mjs');

    const commentOnlyReport = normalScenario({ verification: '' });
    commentOnlyReport.repositoryFiles.set('verification-report.md', '<!-- `node test` — passed -->\n');
    commentOnlyReport.changedPaths.push('verification-report.md');
    const hiddenReport = await runEvaluator(commentOnlyReport);
    expect(hiddenReport.errors.join('\n')).toContain('Missing specific verification');
  });

  test('caps unmatched-path diagnostics and reports the remaining count', async () => {
    const directory = 'specs/143-gate';
    const files = addSpec(baseRepositoryFiles(), directory, { issue: 143 });
    const unmatched = Array.from({ length: 25 }, (_, index) => `scripts/unmatched-${String(index + 1).padStart(2, '0')}.mjs`);
    const result = await runEvaluator({
      body: `Closes #143\n\nSpec: ${directory}/\n\nSteering: steering/tech.md\n\n## Verification\n\`node test\` — passed`,
      changedPaths: [...unmatched, `${directory}/requirements.md`],
      repositoryFiles: files,
    });
    const error = result.errors.find((message) => message.includes('Unmatched changed paths'));

    expect(error).toContain('scripts/unmatched-20.mjs');
    expect(error).not.toContain('scripts/unmatched-21.mjs');
    expect(error).toContain('(+5 more)');
  });



  test('applies the validated spec-only write-spec contract', async () => {
    const directory = 'specs/42-add-x';
    const files = addSpec(baseRepositoryFiles(), directory, { issue: 42 });
    const result = await runEvaluator({
      title: 'docs: approve spec for #42',
      body: 'Approved specification package for #42.\n\nThis pull request publishes the spec only.',
      changedPaths: [
        `${directory}/requirements.md`,
        `${directory}/design.md`,
        `${directory}/tasks.md`,
        `${directory}/feature.gherkin`,
      ],
      repositoryFiles: files,
    });

    expect(result.errors).toEqual([]);
    expect(result.infos.join('\n')).toContain('validated spec-only reduced-evidence contract');
  });

  test('keeps docs-only invalid for spec paths on write-spec-shaped PRs', async () => {
    const directory = 'specs/42-add-x';
    const files = addSpec(baseRepositoryFiles(), directory, { issue: 42 });
    const result = await runEvaluator({
      title: 'docs: approve spec for #42',
      body: 'Approved specification package for #42.\n\nThis pull request publishes the spec only.\n\nSDLC-Exception: docs-only — publish the spec',
      changedPaths: [
        `${directory}/requirements.md`,
        `${directory}/design.md`,
        `${directory}/tasks.md`,
        `${directory}/feature.gherkin`,
      ],
      repositoryFiles: files,
    });

    expect(result.errors.join('\n')).toContain('Invalid docs-only exception');
    expect(result.errors.join('\n')).toContain(`invalidating paths: ${directory}/requirements.md`);
  });

  test('still requires specific verification for implementation PRs', async () => {
    const result = await runEvaluator(normalScenario({ verification: '' }));

    expect(result.errors.join('\n')).toContain('Missing specific verification');
  });


  test('applies the validated docs-only reduced-evidence contract', async () => {
    const result = await runEvaluator({
      body: 'Closes #143\n\nSteering: aligns with steering/tech.md\n\nSDLC-Exception: docs-only — correct an emergency typo',
      changedPaths: ['README.md'],
    });

    expect(result.errors).toEqual([]);
    expect(result.infos.join('\n')).toContain('validated docs-only reduced-evidence contract');
  });

  test('rejects empty docs-only rationale and implementation-path invalidation', async () => {
    const emptyReason = await runEvaluator({
      body: 'Closes #143\n\nSteering: steering/tech.md\n\nSDLC-Exception: docs-only —',
      changedPaths: ['README.md'],
    });
    expect(emptyReason.errors.join('\n')).toContain('provide a non-empty rationale');

    const sourceChange = await runEvaluator({
      body: 'Closes #143\n\nSteering: steering/tech.md\n\nSDLC-Exception: docs-only — update the guide',
      changedPaths: ['README.md', 'scripts/check-gate.mjs'],
    });
    expect(sourceChange.errors.join('\n')).toContain('invalidating paths: scripts/check-gate.mjs');
  });

  test('accepts only a fully evidenced breaking repository rewrite', async () => {
    const changedPaths = [
      'package.json',
      'VERSION',
      'README.md',
      'CONTRIBUTING.md',
      'steering/manifest.json',
      'steering/modules/product.mjs',
      'steering/modules/tech.mjs',
      'steering/modules/structure.mjs',
      'steering/modules/verification.mjs',
      '.github/workflows/nmg-sdlc-contribution-gate.yml',
      'references/rewrite-contract.json',
      'references/rewrite-contract.md',
      'references/rewrite-verification.md',
      'scripts/rewrite.mjs',
    ];
    const files = baseRepositoryFiles({
      'references/rewrite-contract.json': '{"release":"3.0.0"}',
      'references/rewrite-contract.md': '# Rewrite contract',
      'references/rewrite-verification.md': '# Rewrite verification',
    });
    const result = await runEvaluator({
      title: 'feat!: rewrite the repository runtime',
      body: [
        'SDLC-Exception: repository-rewrite — owner-approved clean cutover predating the current issue workflow',
        'Steering: aligns with the managed steering runtime.',
        '## Verification',
        '`node scripts/rewrite.mjs` — passed',
        'Verified paths: `package.json`, `VERSION`, `.github/workflows/`, `references/`, `steering/`, and `scripts/`.',
      ].join('\n\n'),
      changedPaths,
      repositoryFiles: files,
    });

    expect(result.errors).toEqual([]);
    expect(result.infos.join('\n')).toContain('validated repository-rewrite reduced-evidence contract');
  });

  async function runRewrite(steeringPaths) {
    return runEvaluator({
      title: 'feat!: rewrite the repository runtime',
      body: [
        'SDLC-Exception: repository-rewrite — owner-approved clean cutover predating the current issue workflow',
        'Steering: aligns with the managed steering runtime.',
        '## Verification',
        '`node scripts/rewrite.mjs` — passed',
        'Verified paths: `package.json`, `VERSION`, `.github/workflows/`, `references/`, `steering/`, and `scripts/`.',
      ].join('\n\n'),
      changedPaths: [
        'package.json',
        'VERSION',
        'README.md',
        'CONTRIBUTING.md',
        ...steeringPaths,
        '.github/workflows/nmg-sdlc-contribution-gate.yml',
        'references/rewrite-contract.json',
        'references/rewrite-contract.md',
        'references/rewrite-verification.md',
        'scripts/rewrite.mjs',
      ],
      repositoryFiles: baseRepositoryFiles({
        'references/rewrite-contract.json': '{"release":"4.0.0"}',
        'references/rewrite-contract.md': '# Rewrite contract',
        'references/rewrite-verification.md': '# Rewrite verification',
      }),
    });
  }

  test('accepts a repository rewrite whose only steering change is a steering snippet', async () => {
    const result = await runRewrite(['steering/snippets/x.md']);

    expect(result.errors).toEqual([]);
    expect(result.infos.join('\n')).toContain('validated repository-rewrite reduced-evidence contract');
  });

  test('rejects a repository rewrite that changes no steering path and reports steering/**', async () => {
    const result = await runRewrite([]);
    const errors = result.errors.join('\n');

    expect(errors).toContain('Invalid repository-rewrite exception');
    expect(errors).toMatch(/missing paths: steering\/\*\*\./);
    expect(result.infos.join('\n')).not.toContain('repository-rewrite reduced-evidence contract');
  });

  test('rejects incomplete or weak repository rewrite declarations', async () => {
    const empty = await runEvaluator({
      title: 'feat!: rewrite',
      body: 'SDLC-Exception: repository-rewrite —',
      changedPaths: ['README.md'],
    });
    expect(empty.errors.join('\n')).toContain('provide a non-empty rationale');

    const incomplete = await runEvaluator({
      title: 'feat: rewrite',
      body: 'SDLC-Exception: repository-rewrite — migrate the runtime',
      changedPaths: ['README.md'],
    });
    expect(incomplete.errors.join('\n')).toContain('require a feat!: PR');
    expect(incomplete.errors.join('\n')).toContain('package.json');
  });

  test('does not apply a spike/ADR reduced-evidence contract', async () => {
    const directory = 'specs/500-research-gate';
    const files = addSpec(baseRepositoryFiles(), directory, { issue: 500 });
    const scenario = {
      body: `Closes #500\n\nSpec: ${directory}/\n\nSteering: steering/tech.md`,
      changedPaths: [`${directory}/requirements.md`, 'docs/decisions/2026-08-12-gate.md', 'README.md'],
      repositoryFiles: files,
      issueLabels: { 500: ['spike'] },
    };

    const result = await runEvaluator(scenario);
    expect(result.errors.join('\n')).toContain('Missing specific verification');
    expect(result.infos.join('\n')).not.toContain('spike/ADR');
    expect(result.labelCalls).toEqual([]);
  });
});
