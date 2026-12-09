import { describe, expect, test } from '@jest/globals';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { CURRENT_SPEC_DIRECTORIES, verifyCurrentSpecs, verifySpecArchive } from '../verify-current-specs.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

function writeSpecPackage(specsRoot, directory, issue, gherkinIssue = `**Issue**: #${issue}`) {
  const directoryPath = path.join(specsRoot, directory);
  fs.mkdirSync(directoryPath, { recursive: true });
  for (const artifact of ['requirements.md', 'design.md', 'tasks.md']) {
    fs.writeFileSync(path.join(directoryPath, artifact), `# ${artifact}\n\n**Issue**: #${issue}\n**Status**: Approved\n`);
  }
  fs.writeFileSync(path.join(directoryPath, 'feature.gherkin'), `${gherkinIssue}\n**Status**: Approved\nFeature: Example\n`);
}

describe('@SCN005 current release specs and rewrite contract', () => {
  test('retain only genuinely owned specs and cover the complete current surface', () => {
    expect(CURRENT_SPEC_DIRECTORIES).toHaveLength(16);
    expect(verifyCurrentSpecs(repoRoot)).toEqual([]);
  });

  test('keeps the rewrite release a valid version no newer than the current package version', () => {
    const rewriteContract = JSON.parse(fs.readFileSync(path.join(repoRoot, 'references/rewrite-contract.json'), 'utf8'));
    const packageVersion = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8')).version;
    const parts = (version) => version.split('.').map(Number);

    expect(rewriteContract.release).toMatch(/^\d+\.\d+\.\d+$/);
    const [release, current] = [parts(rewriteContract.release), parts(packageVersion)];
    const order = release.map((value, index) => value - current[index]).find((delta) => delta !== 0) ?? 0;
    // The rewrite release may equal the package version (the v4.0.0 Claude Code
    // rewrite ships as 4.0.0) and stays fixed as later releases move ahead.
    expect(order).toBeLessThanOrEqual(0);
    expect(verifyCurrentSpecs(repoRoot)).toEqual([]);
  });

  test('allows an extra well-formed approved spec package', () => {
    const specsRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'nmg-sdlc-specs-'));
    try {
      writeSpecPackage(specsRoot, '1-foo', 1);
      writeSpecPackage(specsRoot, '199-bar', 199);

      expect(verifySpecArchive(specsRoot, ['1-foo'])).toEqual([]);
    } finally {
      fs.rmSync(specsRoot, { recursive: true, force: true });
    }
  });

  test('rejects an incomplete extra spec package', () => {
    const specsRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'nmg-sdlc-specs-'));
    try {
      writeSpecPackage(specsRoot, '1-foo', 1);
      writeSpecPackage(specsRoot, '199-bar', 199);
      // design.md and tasks.md are optional (#824 AC2); feature.gherkin is not.
      fs.rmSync(path.join(specsRoot, '199-bar', 'tasks.md'));
      expect(verifySpecArchive(specsRoot, ['1-foo'])).toEqual([]);
      fs.rmSync(path.join(specsRoot, '199-bar', 'feature.gherkin'));
      expect(verifySpecArchive(specsRoot, ['1-foo'])).toContain('Missing 199-bar/feature.gherkin');
    } finally {
      fs.rmSync(specsRoot, { recursive: true, force: true });
    }
  });

  test('accepts exact legacy Gherkin identity but rejects wrong and duplicate owners', () => {
    const specsRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'nmg-sdlc-specs-'));
    try {
      writeSpecPackage(specsRoot, '1-foo', 1, '# Issue: #1');
      writeSpecPackage(specsRoot, '2-wrong-owner', 2, '**Issue**: #21');
      writeSpecPackage(specsRoot, '1-duplicate', 1);

      const errors = verifySpecArchive(specsRoot, []);
      expect(errors).toContain('2-wrong-owner/feature.gherkin lacks singular **Issue**: #2');
      expect(errors).toContain('Duplicate spec directories for issue #1: 1-duplicate, 1-foo');
    } finally {
      fs.rmSync(specsRoot, { recursive: true, force: true });
    }
  });

  test('accepts Claude Code as the current host but still rejects Codex-only runtime', () => {
    const specsRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'nmg-sdlc-specs-'));
    try {
      writeSpecPackage(specsRoot, '1-foo', 1);
      fs.appendFileSync(path.join(specsRoot, '1-foo', 'design.md'), '\nThe Claude Code plugin registers the commands.\n');
      expect(verifySpecArchive(specsRoot, ['1-foo'])).toEqual([]);

      fs.appendFileSync(path.join(specsRoot, '1-foo', 'design.md'), '\nRun it under Codex.\n');
      expect(verifySpecArchive(specsRoot, ['1-foo'])).toContain('1-foo/design.md contains Codex-only runtime');
    } finally {
      fs.rmSync(specsRoot, { recursive: true, force: true });
    }
  });

  test('ignores stale-pattern examples inside fenced code', () => {
    const specsRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'nmg-sdlc-specs-'));
    try {
      writeSpecPackage(specsRoot, '2-code-sample', 2);
      fs.appendFileSync(
        path.join(specsRoot, '2-code-sample', 'design.md'),
        '\n```text\nCodex unattended mode under .codex/\n```\n',
      );

      expect(verifySpecArchive(specsRoot, ['2-code-sample'])).toEqual([]);
    } finally {
      fs.rmSync(specsRoot, { recursive: true, force: true });
    }
  });
});
