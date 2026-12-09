// Scenario implementations for specs/787-find-every-review-finding-in-the-first-round/feature.gherkin (SCN013-SCN016):
// the REVIEW.md template's structure, the checks a hydrated file passes before it is written, what upgrade proposes for
// each state of a project's file, and an additive patch that never drops a project line.
import { afterEach, describe, expect, it, jest } from '@jest/globals';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  REQUIRED_SECTIONS,
  SUPERSEDED_REVIEW_MD_TEMPLATES,
  TEMPLATE_PATH,
  detectReviewMd,
  ensureReviewMd,
  patchReviewMd,
  runCli,
} from '../sdlc-review-md.mjs';

jest.setTimeout(60_000);

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..', '..');
const FIXTURES = path.resolve(HERE, '..', '__fixtures__', 'review-md');
const read = (file) => fs.readFileSync(path.join(REPO, file), 'utf8');

const roots = [];
afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});
function tempDir() {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'nmg-sdlc-review-md-')));
  roots.push(dir);
  return dir;
}
/** Captures what the command line writes, so a test reads its JSON and exit code without a process. */
function io() {
  const chunks = { out: [], err: [] };
  return {
    stdout: { write: (text) => chunks.out.push(text) },
    stderr: { write: (text) => chunks.err.push(text) },
    out: () => chunks.out.join(''),
    err: () => chunks.err.join(''),
  };
}
/** The template with each hydrate marker replaced by plain project text: a hydrated file that passes every check. */
const HYDRATED = read('references/review-md-template.md').replace(/<!--\s*nmg-sdlc:hydrate [^>]*-->/g, 'Project-specific text.');
const OWN = '# Our review rules\n\nRead the diff before the summary.\n\nSay "plus N similar" instead of listing repeats.\n';
const OWN_PROPOSED = [
  '# Our review rules', '', 'Read the diff before the summary.', '',
  '<!-- nmg-sdlc:rule every-instance -->', '- Report every instance of a defect, each with its file:line.', '',
  '<!-- nmg-sdlc:rule evidence -->', '- Cite the file:line of each behavior claim.', '',
].join('\n');
const writeIn = (dir, name, text) => {
  const file = path.join(dir, name);
  fs.writeFileSync(file, text);
  return file;
};

describe('@SCN013 The REVIEW.md template follows the documented structure', () => {
  it('has the four documented sections and both rule markers, with no "plus N similar" and no external link', () => {
    const template = read('references/review-md-template.md');

    for (const name of REQUIRED_SECTIONS) expect(template).toMatch(new RegExp(`^## ${name}`, 'm'));
    expect(template).toContain('<!-- nmg-sdlc:rule every-instance -->');
    expect(template).toContain('<!-- nmg-sdlc:rule evidence -->');
    expect(template).not.toContain('plus N similar');
    expect(template).not.toMatch(/https?:\/\//);
    expect(TEMPLATE_PATH.endsWith('references/review-md-template.md')).toBe(true);
  });
});

describe('@SCN014 A hydrated REVIEW.md is checked before it is written', () => {
  const defects = {
    'keeps a hydrate marker': [(text) => `${text}\n<!-- nmg-sdlc:hydrate path-bars -->\n`, 'review_md_placeholder'],
    'lacks "Always check"': [(text) => text.replace(/^## Always check$/m, '## Checks'), 'review_md_sections_missing'],
    'is over 150,000 bytes': [(text) => `${text}\n${'x'.repeat(150_001)}\n`, 'review_md_too_large'],
    'has 65 links': [(text) => `${text}\n${Array.from({ length: 65 }, (_, index) => `https://example.com/${index}`).join('\n')}\n`, 'review_md_too_many_links'],
  };

  it.each(Object.keys(defects))('refuses a hydrated file that %s, and writes nothing', (defect) => {
    const [defectOf, reasonCode] = defects[defect];
    const root = tempDir();
    const candidate = writeIn(root, 'candidate.md', defectOf(HYDRATED));

    const checked = io();
    expect(runCli(['check', '--file', candidate], checked)).toBe(1);
    expect(JSON.parse(checked.err())).toMatchObject({ ok: false, reasonCode });

    const ensured = io();
    expect(runCli(['ensure', '--from', candidate, '--root', root], ensured)).toBe(1);
    expect(JSON.parse(ensured.err())).toMatchObject({ ok: false, reasonCode });
    expect(fs.existsSync(path.join(root, 'REVIEW.md'))).toBe(false);
  });

  it('writes a hydrated file that passes every check, and only while REVIEW.md is absent', () => {
    const root = tempDir();
    const candidate = writeIn(root, 'candidate.md', HYDRATED);

    expect(runCli(['check', '--file', candidate], io())).toBe(0);
    expect(ensureReviewMd(root, { from: candidate })).toEqual({ path: 'REVIEW.md', status: 'created' });
    expect(fs.readFileSync(path.join(root, 'REVIEW.md'), 'utf8')).toBe(HYDRATED);
    expect(ensureReviewMd(root, { from: candidate })).toEqual({ path: 'REVIEW.md', status: 'present' });
  });
});

describe('@SCN015 Upgrade proposes the right REVIEW.md change', () => {
  it('reports absent, and the hydrated file is written', () => {
    const root = tempDir();
    expect(detectReviewMd(root)).toEqual({ path: 'REVIEW.md', status: 'absent' });
    expect(ensureReviewMd(root, { from: writeIn(root, 'hydrated.md', HYDRATED) })).toEqual({ path: 'REVIEW.md', status: 'created' });
  });

  it('reports stock for the 4.59.0 template unchanged, and replaces it with a hydrated file only with --replace-stock', () => {
    const root = tempDir();
    const shipped = path.join(FIXTURES, 'template-4.59.0.md');
    expect(SUPERSEDED_REVIEW_MD_TEMPLATES).toContain('961a9c1bcd3310d6ddca255fb95289bd4aeb91912938c2d3b057a2d7d516adf6');
    fs.copyFileSync(shipped, path.join(root, 'REVIEW.md'));
    const candidate = writeIn(root, 'hydrated.md', HYDRATED);

    expect(detectReviewMd(root)).toEqual({ path: 'REVIEW.md', status: 'stock' });
    expect(ensureReviewMd(root, { from: candidate })).toEqual({ path: 'REVIEW.md', status: 'stock' });
    expect(fs.readFileSync(path.join(root, 'REVIEW.md'), 'utf8')).toBe(fs.readFileSync(shipped, 'utf8'));
    expect(ensureReviewMd(root, { from: candidate, replaceStock: true })).toEqual({ path: 'REVIEW.md', status: 'replaced' });
    expect(fs.readFileSync(path.join(root, 'REVIEW.md'), 'utf8')).toBe(HYDRATED);
  });

  it('reports customized for the project\'s own file, and proposes an additive edit that adds the missing rules', () => {
    const root = tempDir();
    fs.writeFileSync(path.join(root, 'REVIEW.md'), OWN);

    expect(detectReviewMd(root)).toEqual({ path: 'REVIEW.md', status: 'customized', missingRules: ['every-instance', 'evidence'],
      supersededLines: ['Say "plus N similar" instead of listing repeats.'] });
    expect(patchReviewMd(root, { from: writeIn(root, 'proposed.md', OWN_PROPOSED) })).toEqual({ path: 'REVIEW.md', status: 'patched',
      added: ['every-instance', 'evidence'] });
    expect(detectReviewMd(root)).toEqual({ path: 'REVIEW.md', status: 'customized', missingRules: [], supersededLines: [] });
  });
});

describe('@SCN015 Upgrade proposes the right REVIEW.md change for files derived from the 4.59.0 template', () => {
  const shipped = () => fs.readFileSync(path.join(FIXTURES, 'template-4.59.0.md'), 'utf8');

  it('reports the 4.59.0 template checked out with CRLF line endings as stock', () => {
    const root = tempDir();
    fs.writeFileSync(path.join(root, 'REVIEW.md'), shipped().replace(/\n/g, '\r\n'));

    expect(detectReviewMd(root)).toEqual({ path: 'REVIEW.md', status: 'stock' });
  });

  it('reports the whole wrapped sentence as superseded, and patches it out without keeping a dangling fragment', () => {
    const root = tempDir();
    const own = shipped().replace('# ', '# Our ');
    fs.writeFileSync(path.join(root, 'REVIEW.md'), own);

    const state = detectReviewMd(root);
    expect(state).toMatchObject({ status: 'customized' });
    expect(state.supersededLines).toEqual(['Say "plus N similar" instead of listing repeats.']);
    const proposed = `${own.replace(/ Say "plus N similar" instead of listing\nrepeats\.\n/, '\n')}\n<!-- nmg-sdlc:rule every-instance -->\n- Report every instance.\n\n<!-- nmg-sdlc:rule evidence -->\n- Cite file:line.\n`;
    expect(proposed).not.toContain('repeats.');

    expect(patchReviewMd(root, { from: writeIn(root, 'proposed.md', proposed) })).toMatchObject({ status: 'patched' });
    expect(fs.readFileSync(path.join(root, 'REVIEW.md'), 'utf8')).toBe(proposed);
  });
});

describe('@SCN015 the superseded text is matched exactly, with whitespace collapsed, and nothing else is removable', () => {
  const RULES = '\n<!-- nmg-sdlc:rule every-instance -->\n- Report every instance.\n\n<!-- nmg-sdlc:rule evidence -->\n- Cite file:line.\n';
  const shipped = () => fs.readFileSync(path.join(FIXTURES, 'template-4.59.0.md'), 'utf8').replace('# ', '# Our ');
  function attempt(own, proposed) {
    const root = tempDir();
    fs.writeFileSync(path.join(root, 'REVIEW.md'), own);
    let thrown = null;
    try { patchReviewMd(root, { from: writeIn(root, 'proposed.md', proposed) }); } catch (error) { thrown = error; }
    return { thrown, now: fs.readFileSync(path.join(root, 'REVIEW.md'), 'utf8') };
  }

  it('refuses a proposal that also deletes the project sentence sharing the wrapped 4.59.0 sentence\'s line', () => {
    const own = shipped();
    const proposed = `${own.replace(/Report at most five nits per review, and only where the fix is clear\. Say "plus N similar" instead of listing\nrepeats\.\n/, '')}${RULES}`;
    const { thrown, now } = attempt(own, proposed);
    expect(thrown).toMatchObject({ reasonCode: 'review_md_patch_drops_line' });
    expect(thrown.detail.lines[0]).toContain('at most five nits per review');
    expect(now).toBe(own);
  });

  it('accepts removing the sentence when a period inside REVIEW.md or e.g. follows it on the same line', () => {
    const own = '# Rules\n\nSay "plus N similar" instead of listing repeats. See REVIEW.md, e.g. its nits section, for more.\n';
    const proposed = `# Rules\n\nSee REVIEW.md, e.g. its nits section, for more.\n${RULES}`;
    const { thrown, now } = attempt(own, proposed);
    expect(thrown).toBeNull();
    expect(now).toBe(proposed);
  });

  it('accepts removing a sentence that starts at the end of the previous line, keeping the rest of both lines', () => {
    const own = '# Rules\n\nKeep nits short. Say "plus N\nsimilar" instead of listing repeats. Cite tests.\n';
    const { thrown: kept } = attempt(own, `${own}${RULES}`);
    expect(kept).toMatchObject({ reasonCode: 'review_md_superseded_line_kept' });
    const proposed = `# Rules\n\nKeep nits short.\nCite tests.\n${RULES}`;
    const { thrown, now } = attempt(own, proposed);
    expect(thrown).toBeNull();
    expect(now).toBe(proposed);
  });

  it('reads a customized file checked out with CRLF line endings the same way', () => {
    const own = shipped().replace(/\n/g, '\r\n');
    const root = tempDir();
    fs.writeFileSync(path.join(root, 'REVIEW.md'), own);
    expect(detectReviewMd(root).supersededLines).toEqual(['Say "plus N similar" instead of listing repeats.']);
    const proposed = `${own.replace(/ Say "plus N similar" instead of listing\r\nrepeats\./, '')}${RULES}`;
    expect(patchReviewMd(root, { from: writeIn(root, 'proposed.md', proposed) })).toMatchObject({ status: 'patched' });
  });

  it('removes nothing but the exact superseded text: a project\'s own rewording is project text that must stay', () => {
    const own = '# Rules\n\nSay "plus N similar" instead of listing every repeat.\n';
    const { thrown } = attempt(own, `# Rules\n${RULES}`);
    expect(thrown).toMatchObject({ reasonCode: 'review_md_patch_drops_line' });
  });

  it('refuses a patch of a project file already over a size or link limit, naming the limit, and reports it in detect', () => {
    const root = tempDir();
    const own = `# Rules\n\n${Array.from({ length: 65 }, (_, index) => `https://example.com/${index}`).join('\n')}\n`;
    fs.writeFileSync(path.join(root, 'REVIEW.md'), own);
    expect(detectReviewMd(root).overLimit).toEqual({ reasonCode: 'review_md_original_over_limit',
      detail: { limitExceeded: 'review_md_too_many_links', links: 65, limit: 64 } });
    const refused = io();
    expect(runCli(['patch', '--from', writeIn(root, 'proposed.md', `${own}${RULES}`), '--root', root], refused)).toBe(1);
    expect(JSON.parse(refused.err())).toMatchObject({ ok: false, reasonCode: 'review_md_original_over_limit', limitExceeded: 'review_md_too_many_links' });
    expect(fs.readFileSync(path.join(root, 'REVIEW.md'), 'utf8')).toBe(own);

    fs.writeFileSync(path.join(root, 'REVIEW.md'), `# Rules\n\n${'x'.repeat(150_001)}\n`);
    expect(detectReviewMd(root).overLimit).toMatchObject({ detail: { limitExceeded: 'review_md_too_large', limit: 150000 } });
  });
});

describe('@SCN016 An additive patch never drops a project line', () => {
  it('refuses a proposal that drops one of two identical project lines, or moves a line to another section', () => {
    const root = tempDir();
    const own = '# Rules\n\n## A\n\n- Check it.\n\n## B\n\n- Check it.\n- Read tests.\n';
    fs.writeFileSync(path.join(root, 'REVIEW.md'), own);
    const rules = '\n<!-- nmg-sdlc:rule every-instance -->\n<!-- nmg-sdlc:rule evidence -->\n';

    for (const proposed of [
      `# Rules\n\n## A\n\n- Check it.\n\n## B\n\n- Read tests.\n${rules}`,
      `# Rules\n\n## A\n\n- Check it.\n- Read tests.\n\n## B\n\n- Check it.\n${rules}`,
    ]) {
      let thrown;
      try { patchReviewMd(root, { from: writeIn(root, 'proposed.md', proposed) }); } catch (error) { thrown = error; }
      expect(thrown).toMatchObject({ reasonCode: 'review_md_patch_drops_line' });
      expect(fs.readFileSync(path.join(root, 'REVIEW.md'), 'utf8')).toBe(own);
    }
  });

  it('leaves REVIEW.md and no temporary file behind when the replacement cannot be renamed into place', () => {
    const root = tempDir();
    fs.writeFileSync(path.join(root, 'REVIEW.md'), OWN);
    const proposed = writeIn(root, 'proposed.md', OWN_PROPOSED);
    const rename = jest.spyOn(fs, 'renameSync').mockImplementationOnce(() => {
      throw Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' });
    });
    try {
      expect(() => patchReviewMd(root, { from: proposed })).toThrow('EACCES');
    } finally {
      rename.mockRestore();
    }
    expect(fs.readFileSync(path.join(root, 'REVIEW.md'), 'utf8')).toBe(OWN);
    expect(fs.readdirSync(root).sort()).toEqual(['REVIEW.md', 'proposed.md']);
  });

  it('replaces a REVIEW.md link swapped in after detection instead of writing through it', () => {
    const root = tempDir();
    const outside = writeIn(tempDir(), 'outside.md', 'outside\n');
    fs.writeFileSync(path.join(root, 'REVIEW.md'), OWN);
    const proposed = writeIn(root, 'proposed.md', OWN_PROPOSED);
    const read = fs.readFileSync;
    const swap = jest.spyOn(fs, 'readFileSync').mockImplementation((file, ...rest) => {
      const text = read(file, ...rest);
      if (file === path.join(root, 'REVIEW.md') && rest[0] === 'utf8' && !fs.lstatSync(file).isSymbolicLink() && swap.mock.calls.length > 2) {
        fs.rmSync(file);
        fs.symlinkSync(outside, file);
      }
      return text;
    });
    try {
      expect(patchReviewMd(root, { from: proposed })).toMatchObject({ status: 'patched' });
    } finally {
      swap.mockRestore();
    }
    expect(fs.readFileSync(outside, 'utf8')).toBe('outside\n');
    expect(fs.lstatSync(path.join(root, 'REVIEW.md')).isSymbolicLink()).toBe(false);
    expect(fs.readFileSync(path.join(root, 'REVIEW.md'), 'utf8')).toBe(OWN_PROPOSED);
  });

  it('refuses a proposed edit that removes a project line, and leaves REVIEW.md unchanged', () => {
    const root = tempDir();
    fs.writeFileSync(path.join(root, 'REVIEW.md'), OWN);
    const proposed = writeIn(root, 'proposed.md', OWN_PROPOSED.replace('Read the diff before the summary.\n', ''));

    const refused = io();
    expect(runCli(['patch', '--from', proposed, '--root', root], refused)).toBe(1);
    expect(JSON.parse(refused.err())).toMatchObject({ ok: false, reasonCode: 'review_md_patch_drops_line', lines: ['Read the diff before the summary.'] });
    expect(fs.readFileSync(path.join(root, 'REVIEW.md'), 'utf8')).toBe(OWN);
  });

  it('refuses a proposed edit that leaves a managed rule missing, and writes nothing', () => {
    const root = tempDir();
    fs.writeFileSync(path.join(root, 'REVIEW.md'), OWN);
    const proposed = writeIn(root, 'proposed.md', OWN_PROPOSED.replace('<!-- nmg-sdlc:rule evidence -->', ''));

    let thrown;
    try { patchReviewMd(root, { from: proposed }); } catch (error) { thrown = error; }
    expect(thrown).toMatchObject({ reasonCode: 'review_md_rules_missing', detail: { rules: ['evidence'] } });
    expect(fs.readFileSync(path.join(root, 'REVIEW.md'), 'utf8')).toBe(OWN);
  });
});

describe('@SCN014 command line branches, run in process', () => {
  it('prints usage and exits 2 for an unknown command, an unknown option, or an option another subcommand takes', () => {
    for (const argv of [['bogus'], ['detect', '--nope'], ['detect', '--replace-stock'], ['check', '--file', 'x', '--root', '.'], ['patch', '--from', 'x', '--replace-stock']]) {
      const captured = io();
      expect([argv, runCli(argv, captured)]).toEqual([argv, 2]);
      expect(captured.err()).toContain('Usage: node scripts/sdlc-review-md.mjs');
    }
  });

  it('reports a root it cannot write as review_md_unwritable, and exits 1 with nothing on stdout', () => {
    const dir = tempDir();
    const from = writeIn(dir, 'hydrated.md', HYDRATED);
    const captured = io();
    expect(runCli(['ensure', '--from', from, '--root', path.join(dir, 'missing')], captured)).toBe(1);
    expect(JSON.parse(captured.err())).toMatchObject({ ok: false, reasonCode: 'review_md_unwritable' });
    expect(captured.out()).toBe('');
  });

  it('keeps a REVIEW.md that appeared after detection: nothing is written and the file is reported present', () => {
    const dir = tempDir();
    const from = writeIn(dir, 'hydrated.md', HYDRATED);
    const write = jest.spyOn(fs, 'writeFileSync').mockImplementationOnce(() => {
      throw Object.assign(new Error('EEXIST: file already exists'), { code: 'EEXIST' });
    });
    try {
      expect(ensureReviewMd(dir, { from })).toEqual({ path: 'REVIEW.md', status: 'present' });
    } finally {
      write.mockRestore();
    }
    expect(fs.existsSync(path.join(dir, 'REVIEW.md'))).toBe(false);
  });
});
