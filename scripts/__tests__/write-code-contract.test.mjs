import { describe, expect, test } from '@jest/globals';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const workflow = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..',
  'workflows', 'write-code', 'WORKFLOW.md'), 'utf8');

describe('@SCN001 write-code concludes a resolved integration merge with commit-merge', () => {
  test('names the commit-merge helper for the integration merge and never concludes it with raw git commit', () => {
    expect(workflow).toContain('sdlc-safe-recoveries.mjs commit-merge --issue N --step implement --spec specs/N-SLUG');
    expect(workflow).not.toContain('git commit --no-edit');
  });
});

// @SCN016 (specs/584-…, amended for #681)
describe('@SCN016 Implement follows declared structure conventions', () => {
  test('checks every changed file against the structure conventions before the commit, and repairs or reports each breach', () => {
    const section = workflow.slice(workflow.indexOf('## Structure Conventions'), workflow.indexOf('## Pre-Publication Simplification'));
    for (const required of ['`## File-Size and Code-Shape Conventions`', 'check every file this issue changed', 'before the commit',
      'Repair a breach', 'handoff summary', 'A project without that section has no conventions to check', '../../references/trusted-gate.md']) {
      expect(section).toContain(required);
    }
    const reference = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'references', 'trusted-gate.md'), 'utf8');
    expect(reference).toContain('## File-Size and Code-Shape Conventions\n\nThe implement stage follows these conventions');
    expect(reference).toContain('**Consumed by**: `write-code`');
  });
});
