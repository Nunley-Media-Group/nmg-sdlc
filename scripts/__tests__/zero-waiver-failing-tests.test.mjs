import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

function readRepoFile(relPath) {
  return readFileSync(path.join(REPO_ROOT, relPath), 'utf8');
}

test('AC1: rules/AGENTS.md codifies zero-waiver git-log intent check under Anti-slop delivery bar', () => {
  const rules = readRepoFile('rules/AGENTS.md');
  assert.ok(Buffer.byteLength(rules, 'utf8') < 24000, 'rules/AGENTS.md must stay < 24KB');
  const barLine = rules
    .split(/\r?\n/)
    .find((line) => line.includes('Anti-slop delivery bar & proof sequence'));
  assert.ok(barLine, 'Expected Anti-slop delivery bar & proof sequence line in rules/AGENTS.md');
  assert.match(barLine, /never waive/i);
  assert.match(barLine, /pre-existing/i);
  assert.match(barLine, /git log/);
  assert.match(barLine, /latest product intent/i);
  assert.match(barLine, /drifted test/i);
  assert.match(barLine, /regressed implementation/i);
});

test('AC2: sdlc-deliver SKILL.md enforces zero-waiver rule in Section 3 Step 2 and Section 4', () => {
  const skill = readRepoFile('skills/sdlc-deliver/SKILL.md');
  const section3 = skill.slice(
    skill.indexOf('## 3. Build, Tier 1 & Stale Test Sweep'),
    skill.indexOf('## 4. Fresh-Context Code Review'),
  );
  const section4 = skill.slice(
    skill.indexOf('## 4. Fresh-Context Code Review'),
    skill.indexOf('## 5. Tier 2 Live Verification'),
  );

  for (const [label, section] of [
    ['Section 3 Step 2', section3],
    ['Section 4', section4],
  ]) {
    assert.match(section, /pre-existing/i, `${label} must reference pre-existing failures`);
    assert.match(section, /never\s+waive|do\s+not\s+waive/i, `${label} must forbid waiving failures`);
    assert.match(section, /unit,\s*widget,\s*BDD,\s*native,\s*(?:or|and)\s*E2E\/robot/i, `${label} must cover all suites`);
    assert.match(section, /git log/, `${label} must require git log intent check`);
    assert.match(section, /latest\s+product\s+intent/i, `${label} must mention latest product intent`);
    assert.match(section, /drifted\s+test/i, `${label} must mention fixing drifted test`);
    assert.match(section, /regressed\s+implementation/i, `${label} must mention fixing regressed implementation`);
    assert.match(section, /100%/, `${label} must require 100% passing`);
  }
  assert.doesNotMatch(skill, /CLAUDE_PLUGIN_ROOT|AskUserQuestion|ExitPlanMode/);
});

test('AC3: verification-standards.md codifies git-log intent-first workflow under Stale Test Cleanup Sweep', () => {
  const standards = readRepoFile('skills/sdlc-deliver/references/verification-standards.md');
  const sweepSection = standards.slice(standards.indexOf('## Stale Test Cleanup Sweep'));

  assert.match(sweepSection, /unit,\s*widget,\s*BDD,\s*native,\s*and\s*E2E\/robot/i);
  assert.match(sweepSection, /never\*{0,2}\s+waive/i);
  assert.match(sweepSection, /pre-existing/i);
  assert.match(sweepSection, /skip\/disable/i);
  assert.match(sweepSection, /weaken its assertions/i);
  assert.match(sweepSection, /git log/);
  assert.match(sweepSection, /drifted test/i);
  assert.match(sweepSection, /regressed implementation/i);
  assert.match(sweepSection, /100% of encountered tests pass/i);
});

test('AC4: reviewer-prompt.md flags waived pre-existing failing tests as Important (Verdict: CHANGES_REQUIRED)', () => {
  const prompt = readRepoFile('skills/sdlc-deliver/references/reviewer-prompt.md');
  const criterion10 = prompt.slice(
    prompt.indexOf('10. **Stale Test Hygiene**'),
    prompt.indexOf('11. **Design Reference'),
  );

  assert.match(criterion10, /Important/);
  assert.match(criterion10, /Verdict:\s*CHANGES_REQUIRED/);
  assert.match(criterion10, /pre-existing/i);
  assert.match(criterion10, /git log/);
  assert.match(criterion10, /latest\s+product\s+intent/i);
  assert.match(criterion10, /unit,\s*widget,\s*BDD,\s*native,\s*or\s*E2E\/robot/i);
  assert.match(criterion10, /drifted\s+test/i);
  assert.match(criterion10, /regressed\s+implementation/i);
  assert.doesNotMatch(prompt, /CLAUDE_PLUGIN_ROOT|AskUserQuestion|ExitPlanMode/);
});
