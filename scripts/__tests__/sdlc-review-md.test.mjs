// Scenario implementations for specs/787-find-every-review-finding-in-the-first-round/feature.gherkin (SCN013-SCN016):
// the REVIEW.md template's structure, the checks a hydrated file passes before it is written, what upgrade proposes for
// each state of a project's file, and a patch that builds its own additive edit, so it never drops a project line.
import { afterEach, describe, expect, it, jest } from '@jest/globals';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  MANAGED_RULES,
  REQUIRED_SECTIONS,
  SUPERSEDED_REVIEW_MD_TEMPLATES,
  TEMPLATE_PATH,
  detectReviewMd,
  ensureReviewMd,
  patchReviewMd,
  runCli,
  templateRules,
  unifiedDiff,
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
const RULES = templateRules();
/** The managed rule blocks as `patch` inserts them after a heading: each one after a blank line. */
const INSERTED = (eol = '\n') => MANAGED_RULES.map((id) => `${eol}${RULES[id].split('\n').join(eol)}${eol}`).join('');
const writeIn = (dir, name, text) => {
  const file = path.join(dir, name);
  fs.writeFileSync(file, text);
  return file;
};

describe('@SCN013 The REVIEW.md template follows the documented structure', () => {
  it('has the four documented sections and both rule markers, with no "plus N similar" and no external link', () => {
    const template = read('references/review-md-template.md');

    for (const name of REQUIRED_SECTIONS) expect(template).toMatch(new RegExp(`^## ${name}`, 'm'));
    // One list, MANAGED_RULES, names the rules detect reports, check requires and patch inserts from the template.
    expect(MANAGED_RULES).toEqual(['every-instance', 'evidence']);
    for (const id of MANAGED_RULES) expect(RULES[id]).toMatch(new RegExp(`^<!-- nmg-sdlc:rule ${id} -->\\n- `));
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
    'drops the evidence rule marker': [(text) => text.replace('<!-- nmg-sdlc:rule evidence -->', ''), 'review_md_rules_missing'],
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
    const planned = io();
    const plan = path.join(root, 'planned.md');
    expect(runCli(['patch', '--dry-run', '--out', plan, '--root', root], planned)).toBe(0);
    const proposal = JSON.parse(planned.out());
    expect(proposal).toMatchObject({ ok: true, status: 'proposed', added: ['every-instance', 'evidence'], removed: ['Say "plus N similar" instead of listing repeats.'] });
    expect(proposal.diff).toContain('-Say "plus N similar" instead of listing repeats.\n');
    expect(proposal.diff).toContain('+<!-- nmg-sdlc:rule evidence -->\n');
    // The dry run changes nothing in the project.
    expect(fs.readFileSync(path.join(root, 'REVIEW.md'), 'utf8')).toBe(OWN);

    const applied = io();
    expect(runCli(['patch', '--from', plan, '--root', root], applied)).toBe(0);
    expect(JSON.parse(applied.out())).toMatchObject({ ok: true, status: 'patched', added: ['every-instance', 'evidence'] });
    expect(fs.readFileSync(path.join(root, 'REVIEW.md'), 'utf8')).toBe(fs.readFileSync(plan, 'utf8'));
    expect(detectReviewMd(root)).toEqual({ path: 'REVIEW.md', status: 'customized', missingRules: [], supersededLines: [] });
  });
});

describe('@SCN015 patch builds the edit of a file derived from the 4.59.0 template itself', () => {
  const shipped = () => fs.readFileSync(path.join(FIXTURES, 'template-4.59.0.md'), 'utf8').replace('# ', '# Our ');
  const WRAPPED = ' Say "plus N similar" instead of listing\nrepeats.';
  function patched(own) {
    const root = tempDir();
    fs.writeFileSync(path.join(root, 'REVIEW.md'), own);
    const result = patchReviewMd(root);
    return { root, result, now: fs.readFileSync(path.join(root, 'REVIEW.md'), 'utf8') };
  }

  it('reports the 4.59.0 template checked out with CRLF line endings as stock', () => {
    const root = tempDir();
    fs.writeFileSync(path.join(root, 'REVIEW.md'), shipped().replace('# Our ', '# ').replace(/\n/g, '\r\n'));

    expect(detectReviewMd(root)).toEqual({ path: 'REVIEW.md', status: 'stock' });
  });

  it('removes the whole wrapped sentence, keeps the neighbouring sentence byte for byte, and inserts the rules after Always check', () => {
    const own = shipped();
    expect(own).toContain(`Report at most five nits per review, and only where the fix is clear.${WRAPPED}\n`);
    const { result, now } = patched(own);

    expect(result).toEqual({ path: 'REVIEW.md', status: 'patched', added: ['every-instance', 'evidence'], removed: ['Say "plus N similar" instead of listing repeats.'] });
    expect(now).toBe(own.replace(WRAPPED, '').replace('## Always check\n', `## Always check\n${INSERTED()}`));
    expect(now).toContain('\nReport at most five nits per review, and only where the fix is clear.\n');
    expect(now).not.toMatch(/^repeats\.$/m);
  });

  it('keeps every original byte outside the superseded span, in order', () => {
    const own = shipped();
    const { now } = patched(own);
    expect(now.replace(INSERTED(), '')).toBe(own.replace(WRAPPED, ''));
  });

  it('keeps CRLF line endings, and inserts the rules with them', () => {
    const own = shipped().replace(/\n/g, '\r\n');
    const { now } = patched(own);
    expect(now).not.toMatch(/[^\r]\n/);
    expect(now).toBe(own.replace(WRAPPED.replace('\n', '\r\n'), '').replace('## Always check\r\n', `## Always check\r\n${INSERTED('\r\n')}`));
  });

  it('appends an Always check heading with the rules when the file has none', () => {
    const own = '# Rules\n\nRead the diff first.';
    const { now } = patched(own);
    expect(now).toBe(`${own}\n\n## Always check\n${INSERTED()}`);
  });

  it('changes nothing in a file that already has every rule and no superseded text', () => {
    const own = `# Rules\n\n## Always check\n${INSERTED()}\n- Read tests.\n`;
    const root = tempDir();
    fs.writeFileSync(path.join(root, 'REVIEW.md'), own);
    const before = fs.statSync(path.join(root, 'REVIEW.md')).mtimeMs;
    expect(patchReviewMd(root)).toEqual({ path: 'REVIEW.md', status: 'unchanged', added: [], removed: [] });
    expect(patchReviewMd(root, { dryRun: true })).toMatchObject({ status: 'proposed', diff: '', text: own });
    expect(fs.readFileSync(path.join(root, 'REVIEW.md'), 'utf8')).toBe(own);
    expect(fs.statSync(path.join(root, 'REVIEW.md')).mtimeMs).toBe(before);
  });

  it('removes only the sentence when a period inside REVIEW.md or e.g. follows it on the same line', () => {
    const { now } = patched('# Rules\n\nSay "plus N similar" instead of listing repeats. See REVIEW.md, e.g. its nits section, for more.\n');
    expect(now).toBe(`# Rules\n\nSee REVIEW.md, e.g. its nits section, for more.\n\n## Always check\n${INSERTED()}`);
  });

  it('removes a sentence that starts at the end of the previous line, keeping the rest of both lines', () => {
    const { now } = patched('# Rules\n\nKeep nits short. Say "plus N\nsimilar" instead of listing repeats. Cite tests.\n');
    expect(now).toBe(`# Rules\n\nKeep nits short. Cite tests.\n\n## Always check\n${INSERTED()}`);
  });

  it('removes a list item that holds only the sentence whole, leaving no empty item', () => {
    const { now } = patched('# Rules\n\n- Read the diff first.\n- Say "plus N similar" instead of listing repeats.\n  * Say "plus N similar" instead of\n    listing repeats.\n1. Cite tests.\n');
    expect(now).toBe(`# Rules\n\n- Read the diff first.\n1. Cite tests.\n\n## Always check\n${INSERTED()}`);
  });

  it('removes a sentence that ends its line with the blanks before and after it, leaving no space at the line end', () => {
    const { now } = patched('# Rules\n\nCap it. Say "plus N similar" instead of listing repeats.   \n- Keep it. Say "plus N similar" instead of listing repeats.\t\nNext.\n');
    expect(now).toBe(`# Rules\n\nCap it.\n- Keep it.\nNext.\n\n## Always check\n${INSERTED()}`);
  });

  it('shows an added final newline and an empty file in the plan diff as diff does', () => {
    expect(unifiedDiff('a\nb', 'a\nb\n')).toBe('--- a/REVIEW.md\n+++ b/REVIEW.md\n@@ -1,2 +1,2 @@\n a\n-b\n\\ No newline at end of file\n+b\n');
    expect(unifiedDiff('', 'a\n')).toBe('--- a/REVIEW.md\n+++ b/REVIEW.md\n@@ -0,0 +1,1 @@\n+a\n');
    expect(unifiedDiff('a\n', '')).toBe('--- a/REVIEW.md\n+++ b/REVIEW.md\n@@ -1,1 +0,0 @@\n-a\n');
    expect(unifiedDiff('a\r\n', 'a\r\n')).toBe('');
  });

  it('writes the dry run\'s proposal into a plans directory that does not exist yet, and refuses a link at --out', () => {
    const root = tempDir();
    fs.writeFileSync(path.join(root, 'REVIEW.md'), OWN);
    const out = path.join(root, '.nmg-sdlc', 'plans', 'REVIEW.md');
    const planned = io();
    expect(runCli(['patch', '--dry-run', '--out', out, '--root', root], planned)).toBe(0);
    expect(JSON.parse(planned.out())).toMatchObject({ ok: true, status: 'proposed', out });
    expect(fs.readFileSync(out, 'utf8')).toBe(patchReviewMd(root, { dryRun: true }).text);

    const outside = writeIn(tempDir(), 'outside.md', 'outside\n');
    fs.rmSync(out);
    fs.symlinkSync(outside, out);
    const refused = io();
    expect(runCli(['patch', '--dry-run', '--out', out, '--root', root], refused)).toBe(1);
    expect(JSON.parse(refused.err())).toMatchObject({ ok: false, reasonCode: 'review_md_unwritable' });
    expect(fs.readFileSync(outside, 'utf8')).toBe('outside\n');
    expect(fs.readFileSync(path.join(root, 'REVIEW.md'), 'utf8')).toBe(OWN);
  });

  it('removes nothing but the exact superseded text: a project\'s own rewording stays', () => {
    const own = '# Rules\n\nSay "plus N similar" instead of listing every repeat.\n';
    const root = tempDir();
    fs.writeFileSync(path.join(root, 'REVIEW.md'), own);
    expect(detectReviewMd(root).supersededLines).toEqual([]);
    expect(patchReviewMd(root)).toMatchObject({ removed: [] });
    expect(fs.readFileSync(path.join(root, 'REVIEW.md'), 'utf8').startsWith(own)).toBe(true);
  });

  it('refuses a patch of a project file already over a size or link limit, naming the limit, and reports it in detect', () => {
    const root = tempDir();
    const own = `# Rules\n\n${Array.from({ length: 65 }, (_, index) => `https://example.com/${index}`).join('\n')}\n`;
    fs.writeFileSync(path.join(root, 'REVIEW.md'), own);
    expect(detectReviewMd(root).overLimit).toEqual({ reasonCode: 'review_md_original_over_limit',
      detail: { limitExceeded: 'review_md_too_many_links', links: 65, limit: 64 } });
    const refused = io();
    expect(runCli(['patch', '--root', root], refused)).toBe(1);
    expect(JSON.parse(refused.err())).toMatchObject({ ok: false, reasonCode: 'review_md_original_over_limit', limitExceeded: 'review_md_too_many_links' });
    expect(fs.readFileSync(path.join(root, 'REVIEW.md'), 'utf8')).toBe(own);

    fs.writeFileSync(path.join(root, 'REVIEW.md'), `# Rules\n\n${'x'.repeat(150_001)}\n`);
    expect(detectReviewMd(root).overLimit).toMatchObject({ detail: { limitExceeded: 'review_md_too_large', limit: 150000 } });
  });
});

describe('@SCN016 An additive patch never drops a project line', () => {
  it('refuses an approved file that is not the patch it builds, such as one that removes a project line, and leaves REVIEW.md unchanged', () => {
    const root = tempDir();
    fs.writeFileSync(path.join(root, 'REVIEW.md'), OWN);
    const plan = path.join(root, 'planned.md');
    patchReviewMd(root, { dryRun: true, out: plan });
    const edited = writeIn(root, 'edited.md', fs.readFileSync(plan, 'utf8').replace('Read the diff before the summary.\n', ''));

    const refused = io();
    expect(runCli(['patch', '--from', edited, '--root', root], refused)).toBe(1);
    expect(JSON.parse(refused.err())).toMatchObject({ ok: false, reasonCode: 'review_md_patch_stale' });
    expect(fs.readFileSync(path.join(root, 'REVIEW.md'), 'utf8')).toBe(OWN);
  });

  it('refuses the approved plan when REVIEW.md changed after the dry run', () => {
    const root = tempDir();
    fs.writeFileSync(path.join(root, 'REVIEW.md'), OWN);
    const plan = path.join(root, 'planned.md');
    patchReviewMd(root, { dryRun: true, out: plan });
    const changed = `${OWN}\n- A rule added after the plan.\n`;
    fs.writeFileSync(path.join(root, 'REVIEW.md'), changed);

    expect(() => patchReviewMd(root, { from: plan })).toThrow(expect.objectContaining({ reasonCode: 'review_md_patch_stale' }));
    expect(fs.readFileSync(path.join(root, 'REVIEW.md'), 'utf8')).toBe(changed);
  });

  it('keeps the file mode of the REVIEW.md it replaces', () => {
    const root = tempDir();
    fs.writeFileSync(path.join(root, 'REVIEW.md'), OWN);
    fs.chmodSync(path.join(root, 'REVIEW.md'), 0o640);
    expect(patchReviewMd(root)).toMatchObject({ status: 'patched' });
    expect(fs.statSync(path.join(root, 'REVIEW.md')).mode & 0o777).toBe(0o640);
  });

  it('leaves REVIEW.md and no temporary file behind when the replacement cannot be renamed into place', () => {
    const root = tempDir();
    fs.writeFileSync(path.join(root, 'REVIEW.md'), OWN);
    const rename = jest.spyOn(fs, 'renameSync').mockImplementationOnce(() => {
      throw Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' });
    });
    try {
      expect(() => patchReviewMd(root)).toThrow('EACCES');
    } finally {
      rename.mockRestore();
    }
    expect(fs.readFileSync(path.join(root, 'REVIEW.md'), 'utf8')).toBe(OWN);
    expect(fs.readdirSync(root)).toEqual(['REVIEW.md']);
  });

  it('refuses a REVIEW.md link swapped in after detection instead of writing through it or replacing it', () => {
    const root = tempDir();
    const outside = writeIn(tempDir(), 'outside.md', 'outside\n');
    fs.writeFileSync(path.join(root, 'REVIEW.md'), OWN);
    const read = fs.readFileSync;
    const swap = jest.spyOn(fs, 'readFileSync').mockImplementation((file, ...rest) => {
      const text = read(file, ...rest);
      if (file === path.join(root, 'REVIEW.md') && rest[0] === 'utf8' && !fs.lstatSync(file).isSymbolicLink() && swap.mock.calls.length > 1) {
        fs.rmSync(file);
        fs.symlinkSync(outside, file);
      }
      return text;
    });
    try {
      expect(() => patchReviewMd(root)).toThrow(expect.objectContaining({ reasonCode: 'write_target_unsafe' }));
    } finally {
      swap.mockRestore();
    }
    expect(fs.readFileSync(outside, 'utf8')).toBe('outside\n');
    expect(fs.lstatSync(path.join(root, 'REVIEW.md')).isSymbolicLink()).toBe(true);
    expect(fs.readdirSync(root)).toEqual(['REVIEW.md']);
  });
});

describe('@SCN014 command line branches, run in process', () => {
  it('prints usage and exits 2 for an unknown command, an unknown option, or an option another subcommand takes', () => {
    for (const argv of [['bogus'], ['detect', '--nope'], ['detect', '--replace-stock'], ['check', '--file', 'x', '--root', '.'], ['patch', '--from', 'x', '--replace-stock'],
      ['patch', '--dry-run', '--from', 'x'], ['patch', '--out', 'x'], ['ensure', '--root', '.']]) {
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
