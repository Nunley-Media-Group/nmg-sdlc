// The 5.0 redesign's upgrade items (#815, #801 AC4, #808 AC4): each is offered only when it applies, and its applier
// changes only what it names.
import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  applyChangelogFragments, applyConcurrentValidations, applyImplementModel, applyLegacyStageEntries,
  detectChangelogFragments, detectConcurrentValidations, detectImplementModel, detectLegacyStageEntries,
  firstPassEvidence, unreleasedBullets,
} from '../upgrade-redesign.mjs';

let root;
const write = (rel, text) => {
  fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  fs.writeFileSync(path.join(root, rel), typeof text === 'string' ? text : `${JSON.stringify(text, null, 2)}\n`);
};
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'upgrade-redesign-')); });
afterEach(() => { fs.rmSync(root, { recursive: true, force: true }); });

describe('@SCN001 sdlc-models-legacy', () => {
  it('offers to drop start and deliver, and removes only them', () => {
    write('steering/sdlc-models.json', { version: 1, start: { model: 'haiku', effort: 'default' }, implement: { model: 'sonnet', effort: 'high' }, deliver: { model: 'haiku', effort: 'xhigh' } });
    const item = detectLegacyStageEntries(root);
    expect(item.keys).toEqual(['start', 'deliver']);
    expect(applyLegacyStageEntries(root, item).status).toBe('applied');
    expect(JSON.parse(read('steering/sdlc-models.json'))).toEqual({ version: 1, implement: { model: 'sonnet', effort: 'high' } });
    expect(detectLegacyStageEntries(root)).toBeNull();
  });

  it('offers nothing for a current or absent file', () => {
    expect(detectLegacyStageEntries(root)).toBeNull();
    write('steering/sdlc-models.json', { version: 1 });
    expect(detectLegacyStageEntries(root)).toBeNull();
  });
});

describe('@SCN002 changelog-fragments', () => {
  const changelog = '# Changelog\n\n## [Unreleased]\n\n- Add the board (#12)\n- Fix the gate,\n  across lines (#14).\n- Housekeeping with no citation\n- Two issues (#1) (#2)\n\n## [1.0.0] - 2026-01-01\n\n- Old (#3)\n';

  it('reads each bullet with its continuation lines and its single cited issue', () => {
    const section = unreleasedBullets(changelog);
    expect(section.bullets.map((bullet) => bullet.issue)).toEqual([12, 14, null, null]);
    expect(section.bullets[1].lines).toHaveLength(2);
  });

  it('moves cited bullets to changes/<N>.md and keeps the rest and the released history', () => {
    write('CHANGELOG.md', changelog);
    const item = detectChangelogFragments(root);
    expect(item.issues).toEqual([12, 14]);
    expect(applyChangelogFragments(root, item)).toMatchObject({ status: 'applied', created: ['changes/12.md', 'changes/14.md'] });
    expect(read('changes/12.md')).toBe('- Add the board (#12)\n');
    expect(read('changes/14.md')).toBe('- Fix the gate,\n  across lines (#14).\n');
    const after = read('CHANGELOG.md');
    expect(after).toContain('- Housekeeping with no citation');
    expect(after).toContain('- Two issues (#1) (#2)');
    expect(after).not.toContain('Add the board');
    expect(after).toContain('## [1.0.0] - 2026-01-01\n\n- Old (#3)\n');
    expect(detectChangelogFragments(root)).toBeNull();
  });

  it('offers nothing without cited bullets', () => {
    write('CHANGELOG.md', '# Changelog\n\n## [Unreleased]\n\n## [1.0.0]\n\n- Old (#3)\n');
    expect(detectChangelogFragments(root)).toBeNull();
  });
});

describe('@SCN003 concurrent-validations (#801 AC4)', () => {
  const validation = (id, extra = {}) => ({ id, provider: 'builtin.command', required: true, tier: 'change', when: { kind: 'always' }, config: { program: 'true', args: [] }, ...extra });

  it('leaves out ordered, full-tier and optional validations', () => {
    write('steering/manifest.json', { validations: [validation('a'), validation('b'), validation('f'), validation('c', { after: ['a'] }), validation('d', { tier: 'full' }), validation('e', { required: false })] });
    expect(detectConcurrentValidations(root).validations).toEqual(['b', 'f']);
  });

  it('flags two independent validations', () => {
    write('steering/manifest.json', { validations: [validation('a'), validation('b'), validation('c')] });
    const item = detectConcurrentValidations(root);
    expect(item.validations).toEqual(['a', 'b', 'c']);
    expect(applyConcurrentValidations(root, item).status).toBe('applied');
    expect(JSON.parse(read('steering/manifest.json')).validations.map((entry) => entry.concurrent)).toEqual([true, true, true]);
    expect(detectConcurrentValidations(root)).toBeNull();
  });

  it('offers nothing when a validation is already concurrent or fewer than two are independent', () => {
    write('steering/manifest.json', { validations: [validation('a', { concurrent: true }), validation('b')] });
    expect(detectConcurrentValidations(root)).toBeNull();
    write('steering/manifest.json', { validations: [validation('a')] });
    expect(detectConcurrentValidations(root)).toBeNull();
  });
});

describe('@SCN004 implement-model (#808 AC4)', () => {
  const ledgers = (passes, repaired, model = 'sonnet') => [{
    version: 1,
    deliveries: Array.from({ length: passes }, (_, index) => ({ reviews: [{ round: 1, blocking: index < repaired ? 2 : 0, implementModel: model }, { round: 2, blocking: 0, implementModel: model }] })),
  }];

  it('counts only first passes, by model', () => {
    expect(firstPassEvidence(ledgers(3, 2)).get('sonnet')).toEqual({ passes: 3, repaired: 2 });
  });

  it('offers the next stronger model when more than half of at least 10 first passes needed a repair', () => {
    write('steering/sdlc-models.json', { version: 1, implement: { model: 'sonnet', effort: 'high' } });
    const item = detectImplementModel(root, { ledgers: ledgers(10, 6) });
    expect(item).toMatchObject({ from: 'sonnet', to: 'opus', passes: 10, repaired: 6 });
    expect(item.description).toContain('6 of the last 10 first passes');
    expect(applyImplementModel(root, item).status).toBe('applied');
    expect(JSON.parse(read('steering/sdlc-models.json')).implement).toEqual({ model: 'opus', effort: 'high' });
  });

  it('offers nothing on too little evidence, half or fewer repaired, another model, or the strongest model', () => {
    write('steering/sdlc-models.json', { version: 1, implement: { model: 'sonnet', effort: 'high' } });
    expect(detectImplementModel(root, { ledgers: ledgers(9, 9) })).toBeNull();
    expect(detectImplementModel(root, { ledgers: ledgers(10, 5) })).toBeNull();
    expect(detectImplementModel(root, { ledgers: ledgers(10, 9, 'opus') })).toBeNull();
    write('steering/sdlc-models.json', { version: 1, implement: { model: 'fable', effort: 'high' } });
    expect(detectImplementModel(root, { ledgers: ledgers(10, 9, 'fable') })).toBeNull();
  });
});

describe('apply --approve with an id that contains commas (#828)', () => {
  const upgradeScript = fileURLToPath(new URL('../sdlc-upgrade.mjs', import.meta.url));
  const validation = (id) => ({ id, provider: 'builtin.command', required: true, tier: 'change', when: { kind: 'always' }, config: { program: 'true', args: [] } });
  const apply = (...approveArgs) => {
    const result = spawnSync(process.execPath, [upgradeScript, 'apply', '--root', root, ...approveArgs], {
      encoding: 'utf8',
      shell: false,
      env: { ...process.env, PATH: `${path.join(root, 'bin')}${path.delimiter}${process.env.PATH}` },
    });
    expect({ status: result.status, stderr: result.stderr }).toEqual({ status: 0, stderr: '' });
    const statuses = Object.fromEntries(JSON.parse(result.stdout).results
      .filter((entry) => entry.id !== 'spec-created-backfill').map((entry) => [entry.id, entry.status]));
    return { statuses, concurrent: JSON.parse(read('steering/manifest.json')).validations.map((entry) => entry.concurrent === true) };
  };

  beforeEach(() => {
    write('steering/manifest.json', { validations: [validation('a'), validation('b')] });
    write('steering/sdlc-models.json', { version: 1, start: { model: 'haiku', effort: 'default' }, implement: { model: 'sonnet', effort: 'high' } });
    // No GitHub: the fake gh names a repository and returns no issues.
    write('bin/gh', '#!/bin/sh\nif [ "$1" = "repo" ]; then\n  printf \'{"nameWithOwner":"owner/repository"}\\n\'\nelse\n  printf "[[]]\\n"\nfi\n');
    fs.chmodSync(path.join(root, 'bin', 'gh'), 0o755);
  });

  it('@SCN001 applies the item when its exact id is the --approve value', () => {
    expect(apply('--approve', 'concurrent-validations:a,b')).toEqual({ statuses: { 'concurrent-validations:a,b': 'applied' }, concurrent: [true, true] });
  });

  it('@SCN002 applies the item when its exact id is listed with other ids', () => {
    expect(apply('--approve', 'sdlc-models-legacy,concurrent-validations:a,b')).toEqual({
      statuses: { 'sdlc-models-legacy': 'applied', 'concurrent-validations:a,b': 'applied' },
      concurrent: [true, true],
    });
  });

  it('@SCN003 accumulates repeated --approve flags', () => {
    expect(apply('--approve', 'sdlc-models-legacy', '--approve=concurrent-validations:a,b')).toEqual({
      statuses: { 'sdlc-models-legacy': 'applied', 'concurrent-validations:a,b': 'applied' },
      concurrent: [true, true],
    });
  });

  it('@SCN004 does not apply the item for a part of its id, in one flag or across two', () => {
    expect(apply('--approve', 'concurrent-validations:a')).toEqual({ statuses: {}, concurrent: [false, false] });
    expect(apply('--approve', 'concurrent-validations:a', '--approve', 'b')).toEqual({ statuses: {}, concurrent: [false, false] });
  });
});
