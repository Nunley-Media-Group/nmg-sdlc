import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { validatePluginDirectory } from '../validate-plugin.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

function readRepoFile(relPath) {
  return readFileSync(path.join(REPO_ROOT, relPath), 'utf8');
}

test('AC1/AC3/AC4: sdlc-draft-issue SKILL.md defines impact analysis, UX/SOLID investigation, proactive Stitch authoring, and non-UI/fallback rules', () => {
  const skillText = readRepoFile('skills/sdlc-draft-issue/SKILL.md');
  assert.match(skillText, /AGENTS\.md/);
  assert.match(skillText, /REVIEW\.md/);
  assert.match(skillText, /package\.json/);
  assert.match(skillText, /Code & Functionality Impact/);
  assert.match(skillText, /callers\/dependents/i);
  assert.match(skillText, /data\/API\/config/i);
  assert.match(skillText, /test suites/i);
  assert.match(skillText, /User Experience Impact/);
  assert.match(skillText, /loading,\s+empty,\s+error/i);
  assert.match(skillText, /accessibility/i);
  assert.match(skillText, /compatibility/i);
  assert.match(skillText, /regression risks/i);
  assert.match(skillText, /SOLID/);
  assert.match(skillText, /Ask only about undiscoverable product behavior,\s+unresolved UX flows/i);
  assert.match(skillText, /stitch-authoring\.md/);
  assert.match(skillText, /stitch status --json/);
  assert.match(skillText, /--etag/);
  assert.match(skillText, /\(never\s+default to legacy `stitch generate screen` on Canvas projects\)/i);
  assert.match(skillText, /Non-UI issues\*{0,2}:\s+Skip Stitch/i);
  assert.match(skillText, /non-blocking warning/i);
  assert.match(skillText, /preserve any user-provided links or local\s+`DESIGN\.md` fallback/i);
  assert.match(skillText, /keep the repo working tree clean/i);
  assert.match(skillText, /architectural blueprint/i);
  assert.match(skillText, /\*{0,2}never\*{0,2}\s+paste implementation\s+code dumps/i);
  assert.match(skillText, /stitch url project/);
  assert.match(skillText, /stitch url node/);
  assert.match(skillText, /never guess URLs/i);
  assert.doesNotMatch(skillText, /CLAUDE_PLUGIN_ROOT|AskUserQuestion|ExitPlanMode/);
});

test('AC2: feature and bug templates include Impact Analysis and SOLID Implementation Guidance without code dumps', () => {
  for (const relPath of [
    'skills/sdlc-draft-issue/references/feature-template.md',
    'skills/sdlc-draft-issue/references/bug-template.md',
  ]) {
    const text = readRepoFile(relPath);
    assert.match(text, /## Impact Analysis/, relPath);
    assert.match(text, /### Code & Functionality Impact/, relPath);
    assert.match(text, /### User Experience Impact/, relPath);
    assert.match(text, /## Design Reference/, relPath);
    assert.match(text, /## Acceptance Criteria/, relPath);
    assert.match(text, /## Functional Requirements/, relPath);
    assert.match(text, /## Out of Scope/, relPath);
    assert.match(text, /## Implementation Guidance/, relPath);
    assert.match(text, /### Technology & Stack Best Practices/, relPath);
    assert.match(text, /### SOLID & Architecture Blueprint/, relPath);
    assert.match(text, /never paste implementation code dumps/i, relPath);
    assert.doesNotMatch(text, /## Technical Notes/, relPath);
  }
});

test('AC3/AC4: stitch-authoring.md covers Canvas discovery, disabled-Canvas branch, user confirmation, ETag concurrency, URL resolution, and safe fallbacks', () => {
  const text = readRepoFile('skills/sdlc-draft-issue/references/stitch-authoring.md');
  assert.match(text, /only for UI\/frontend issues/i);
  assert.match(text, /omit `## Design Reference`/);
  assert.match(text, /stitch status --json/);
  assert.match(text, /authenticated: true/);
  assert.match(text, /canvas\.present: true/);
  assert.match(text, /canvas\.present: false/);
  assert.match(text, /stitch enable canvas/);
  assert.match(text, /stitch find projects/);
  assert.match(text, /Confirm with the user before mutating Stitch/i);
  assert.match(text, /stitch create project/);
  assert.match(text, /stitch create message/);
  assert.match(text, /stitch save file/);
  assert.match(text, /--etag/);
  assert.match(text, /Omit `--etag` when creating a \*\*new\*\* file/i);
  assert.match(text, /ETAG_CONFLICT/);
  assert.match(text, /--at <X,Y>/);
  assert.match(text, /pass `--at` or `--after`, never both/i);
  assert.match(text, /do\s+\*{0,2}not\*{0,2}\s+call\s+legacy\s+`stitch generate screen`/i);
  assert.match(text, /stitch url project/);
  assert.match(text, /stitch url node/);
  assert.match(text, /never construct Canvas URLs by hand/i);
  assert.match(text, /TIMEOUT/);
  assert.match(text, /NETWORK_ERROR/);
  assert.match(text, /stitch get conversation <conversation-id> --project <projectId> --json/);
  assert.match(text, /stitch find messages --conversation <conversation-id> --project <projectId> --json/);
  assert.match(text, /do not start duplicate turns/i);
  assert.match(text, /preserve any user-provided Stitch links or committed local `DESIGN\.md` fallback/i);
  assert.match(text, /working tree clean of temporary HTML or capture files/i);
  assert.match(text, /non-blocking warning/i);
  assert.doesNotMatch(text, /CLAUDE_PLUGIN_ROOT|AskUserQuestion|ExitPlanMode/);
});

test('AC5: sdlc-deliver, reviewer-prompt.md, and onboard REVIEW.md align with Impact Analysis and Implementation Guidance', () => {
  const deliverSkill = readRepoFile('skills/sdlc-deliver/SKILL.md');
  const reviewerPrompt = readRepoFile('skills/sdlc-deliver/references/reviewer-prompt.md');
  const onboardReview = readRepoFile('skills/sdlc-onboard/templates/REVIEW.md');

  assert.match(deliverSkill, /## Impact Analysis/);
  assert.match(deliverSkill, /## Implementation Guidance/);
  assert.match(deliverSkill, /Acceptance Criteria.*authoritative/i);
  assert.match(deliverSkill, /older issues/i);

  assert.match(reviewerPrompt, /## Impact Analysis/);
  assert.match(reviewerPrompt, /## Implementation Guidance/);
  assert.match(reviewerPrompt, /skip cleanly on older\s+issues/i);
  assert.match(reviewerPrompt, /Acceptance Criteria.*authoritative/i);

  assert.match(onboardReview, /## Impact Analysis/);
  assert.match(onboardReview, /## Implementation Guidance/);
  assert.ok(onboardReview.split(/\r?\n/).length <= 120, 'onboard REVIEW.md must stay <= 120 lines');
  const onboardRuleCount = onboardReview.split(/\r?\n/).filter((line) => /^- \*\*/.test(line)).length;
  assert.ok(onboardRuleCount <= 30, `onboard REVIEW.md must stay <= 30 rules (got ${onboardRuleCount})`);

  assert.doesNotMatch(deliverSkill, /CLAUDE_PLUGIN_ROOT|AskUserQuestion|ExitPlanMode/);
  assert.doesNotMatch(reviewerPrompt, /CLAUDE_PLUGIN_ROOT|AskUserQuestion|ExitPlanMode/);
  assert.doesNotMatch(onboardReview, /CLAUDE_PLUGIN_ROOT|AskUserQuestion|ExitPlanMode/);
});

test('AC6: README reflects expanded sdlc-draft-issue, size budgets hold, and validatePluginDirectory passes', () => {
  const readme = readRepoFile('README.md');
  const agents = readRepoFile('AGENTS.md');
  const review = readRepoFile('REVIEW.md');
  const rules = readRepoFile('rules/AGENTS.md');

  assert.match(readme, /impact analysis/i);
  assert.match(readme, /SOLID/);
  assert.match(readme, /Google Stitch Canvas/i);
  assert.ok(agents.split(/\r?\n/).length <= 150, 'AGENTS.md must stay <= 150 lines');
  assert.ok(review.split(/\r?\n/).length <= 120, 'REVIEW.md must stay <= 120 lines');
  assert.ok(Buffer.byteLength(rules, 'utf8') < 24000, 'rules/AGENTS.md must stay < 24KB');

  const result = validatePluginDirectory(REPO_ROOT);
  assert.equal(result.ok, true, result.errors.join('; '));
});
