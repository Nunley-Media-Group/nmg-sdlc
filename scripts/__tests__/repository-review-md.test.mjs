// Scenario implementations for specs/788-bring-nmg-sdlcs-own-review-md-in-line-with-anthropics-review-guidance/feature.gherkin:
// the repository's own REVIEW.md follows the documented structure and asks for every instance of a defect.
import { describe, expect, it } from '@jest/globals';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const review = fs.readFileSync(path.join(REPO, 'REVIEW.md'), 'utf8');

describe('@SCN001 REVIEW.md asks for every instance and evidence', () => {
  it('has the documented sections', () => {
    for (const heading of ['## What Important means here', '## Cap the nits', '## Do not report', '## Always check', '## This repository']) {
      expect(review).toContain(heading);
    }
  });
  it('asks for every instance of a defect with a file:line citation', () => {
    expect(review).toContain('**Every instance of a defect.**');
    expect(review).toContain('Report each location.');
    expect(review).toContain('`file:line`');
    expect(review).toContain('never drop, merge\nor summarize away an instance of an Important finding');
  });
  it('does not say "plus N similar"', () => {
    expect(review).not.toMatch(/plus N similar/i);
  });
});
