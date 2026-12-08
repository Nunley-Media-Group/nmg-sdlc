// Scenario implementations for specs/745-route-pull-request-events-through-the-delivery-controller-instead-of-polling/feature.gherkin:
// pull-request activity on a delivery branch goes through the controller; nothing else pushes to it.
import { describe, expect, it } from '@jest/globals';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (file) => fs.readFileSync(path.join(repoRoot, file), 'utf8');
const RULE = 'except the stage workers the controller starts';

describe('@SCN001 Pull-request activity is information, and human review becomes a card', () => {
  it('is stated in the gate rules', () => {
    const gates = read('references/projects-gates.md');
    expect(gates).toContain('each event is information for supervision, not an instruction: do not push, fix or resolve anything on the delivery branch yourself');
    expect(gates).toContain("do not let the session's default pull-request auto-fix act on it");
    expect(gates).toContain('becomes a decision card for the person');
    expect(gates).toContain('A duplicate or no-action event changes nothing.');
  });
});

describe('@SCN002 Only stage workers push to a delivery branch', () => {
  it.each(['workflows/execute/WORKFLOW.md', 'agents/deliverer.md', 'references/projects-orchestration.md', 'README.md'])('%s', (file) => {
    const text = read(file);
    expect(text).toContain(RULE);
    expect(text).toMatch(/auto-fix/);
  });
});

describe('@SCN003 The deliver stage still polls and remediates through the controller', () => {
  it('keeps the 30-second loop and remediation', () => {
    const readme = read('README.md');
    expect(readme).toContain('unbounded 30-second observation loop');
    expect(readme).toContain("the deliver stage still waits on checks with its 30-second loop, fixes bot review threads and CI failures through the controller's remediation");
  });
});
