import { describe, expect, test } from '@jest/globals';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const contractPaths = [
  'agents/spec-implementer.md',
  'steering/snippets/project-product.md',
  'steering/snippets/project-structure.md',
  'steering/snippets/project-tech.md',
];

function read(relativePath) {
  return fs.readFileSync(path.join(repoRoot, relativePath), 'utf8');
}

describe('@SCN035 skill creator resolution contract', () => {
  test.each(contractPaths)('%s resolves the installed skill instead of a repository-local file', (relativePath) => {
    const source = read(relativePath);
    expect(source).toContain('the `skill-creator` skill with the `Skill` tool');
    expect(source).not.toContain('skill://');
    expect(source).not.toContain('skills/skill-creator/SKILL.md');
  });

});
