// Scenario implementations for specs/787-find-every-review-finding-in-the-first-round/feature.gherkin (SCN013-SCN016):
// the REVIEW.md template's structure, the checks a hydrated file passes before it is written, what upgrade proposes for
// each state of a project's file, and the suggestions for a customized file, which no command ever writes.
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
  runCli,
  templateRules,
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
/** Each managed rule as `detect` suggests it: its id and its exact template text. */
const SUGGESTED = MANAGED_RULES.map((id) => ({ id, text: RULES[id] }));
const writeIn = (dir, name, text) => {
  const file = path.join(dir, name);
  fs.writeFileSync(file, text);
  return file;
};

describe('@SCN013 The REVIEW.md template follows the documented structure', () => {
  it('has the four documented sections and both rule markers, with no "plus N similar" and no external link', () => {
    const template = read('references/review-md-template.md');

    for (const name of REQUIRED_SECTIONS) expect(template).toMatch(new RegExp(`^## ${name}`, 'm'));
    // One list, MANAGED_RULES, names the rules check requires and detect suggests from the template.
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

  it('matches a section heading in any case, and reads no heading or rule marker inside fenced code', () => {
    const root = tempDir();
    const recased = writeIn(root, 'recased.md', HYDRATED.replace('## Always check', '## Always Check'));
    expect(runCli(['check', '--file', recased], io())).toBe(0);

    const fenced = writeIn(root, 'fenced.md', HYDRATED.replace(/^## Always check$/m, '```markdown\n## Always check\n```'));
    const refusedSection = io();
    expect(runCli(['check', '--file', fenced], refusedSection)).toBe(1);
    expect(JSON.parse(refusedSection.err())).toMatchObject({ reasonCode: 'review_md_sections_missing', missing: ['Always check'] });

    const fencedRule = writeIn(root, 'fenced-rule.md', HYDRATED.replace('<!-- nmg-sdlc:rule evidence -->', '~~~\n<!-- nmg-sdlc:rule evidence -->\n~~~'));
    const refusedRule = io();
    expect(runCli(['check', '--file', fencedRule], refusedRule)).toBe(1);
    expect(JSON.parse(refusedRule.err())).toMatchObject({ reasonCode: 'review_md_rules_missing', rules: ['evidence'] });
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

  it('reports customized for the project\'s own file, with suggestions only, and writes nothing', () => {
    const root = tempDir();
    fs.writeFileSync(path.join(root, 'REVIEW.md'), OWN);

    const detected = io();
    expect(runCli(['detect', '--root', root], detected)).toBe(0);
    expect(JSON.parse(detected.out())).toEqual({ ok: true, path: 'REVIEW.md', status: 'customized', missingRules: SUGGESTED,
      supersededLines: [{ line: 5, text: 'Say "plus N similar" instead of listing repeats.' }] });
    expect(ensureReviewMd(root, { from: writeIn(tempDir(), 'hydrated.md', HYDRATED), replaceStock: true })).toEqual({ path: 'REVIEW.md', status: 'present' });
    expect(fs.readFileSync(path.join(root, 'REVIEW.md'), 'utf8')).toBe(OWN);
  });

  it('reports the 4.59.0 template checked out with CRLF line endings as stock', () => {
    const root = tempDir();
    fs.writeFileSync(path.join(root, 'REVIEW.md'), fs.readFileSync(path.join(FIXTURES, 'template-4.59.0.md'), 'utf8').replace(/\n/g, '\r\n'));

    expect(detectReviewMd(root)).toEqual({ path: 'REVIEW.md', status: 'stock' });
  });
});

describe('@SCN016 A customized REVIEW.md is never edited', () => {
  it('lists each missing rule\'s template text and the line where a wrapped superseded sentence starts', () => {
    const root = tempDir();
    const own = fs.readFileSync(path.join(FIXTURES, 'template-4.59.0.md'), 'utf8').replace('# ', '# Our ');
    fs.writeFileSync(path.join(root, 'REVIEW.md'), own);
    const line = own.split('\n').findIndex((text) => text.includes('Say "plus N similar" instead of listing')) + 1;

    expect(detectReviewMd(root)).toEqual({ path: 'REVIEW.md', status: 'customized', missingRules: SUGGESTED,
      supersededLines: [{ line, text: 'Say "plus N similar" instead of listing\nrepeats.' }] });
  });

  it('reads no rule marker or superseded sentence inside fenced code, and only the exact superseded sentence', () => {
    const root = tempDir();
    fs.writeFileSync(path.join(root, 'REVIEW.md'), [
      '# Rules', '', RULES['every-instance'], '', '```markdown', RULES.evidence, 'Say "plus N similar" instead of listing repeats.', '```', '',
      'Say "plus N similar" instead of listing every repeat.', '',
    ].join('\n'));

    expect(detectReviewMd(root)).toEqual({ path: 'REVIEW.md', status: 'customized', missingRules: [SUGGESTED[1]], supersededLines: [] });
  });

  it('leaves the customized file byte for byte after every sdlc-review-md command', () => {
    const root = tempDir();
    const target = path.join(root, 'REVIEW.md');
    fs.writeFileSync(target, OWN);
    const before = fs.statSync(target).mtimeMs;
    const from = writeIn(tempDir(), 'hydrated.md', HYDRATED);

    for (const argv of [['detect', '--root', root], ['check', '--file', target], ['ensure', '--from', from, '--root', root],
      ['ensure', '--from', from, '--root', root, '--replace-stock'], ['patch', '--root', root]]) runCli(argv, io());

    expect(fs.readFileSync(target, 'utf8')).toBe(OWN);
    expect(fs.statSync(target).mtimeMs).toBe(before);
    expect(fs.readdirSync(root)).toEqual(['REVIEW.md']);
  });
});

describe('@SCN014 command line branches, run in process', () => {
  it('prints usage and exits 2 for an unknown command, an unknown option, or an option another subcommand takes', () => {
    for (const argv of [['bogus'], ['detect', '--nope'], ['detect', '--replace-stock'], ['check', '--file', 'x', '--root', '.'], ['patch', '--root', '.'],
      ['ensure', '--from', 'x', '--dry-run'], ['ensure', '--root', '.']]) {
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
    const target = path.join(dir, 'REVIEW.md');
    const write = fs.writeFileSync;
    // The project's own file appears while the temporary is written, after detect and the writer's own check.
    const racing = jest.spyOn(fs, 'writeFileSync').mockImplementation((file, ...rest) => {
      if (String(file).includes('.REVIEW.md.') && !fs.existsSync(target)) write(target, OWN);
      return write(file, ...rest);
    });
    try {
      expect(ensureReviewMd(dir, { from })).toEqual({ path: 'REVIEW.md', status: 'present' });
    } finally {
      racing.mockRestore();
    }
    expect(fs.readFileSync(target, 'utf8')).toBe(OWN);
    expect(fs.readdirSync(dir).sort()).toEqual(['REVIEW.md', 'hydrated.md']);
  });
});

describe('@SCN014 a write that fails or races leaves REVIEW.md as it was', () => {
  it('leaves no REVIEW.md, partial or whole, when the write fails midway', () => {
    const dir = tempDir();
    const from = writeIn(dir, 'hydrated.md', HYDRATED);
    const write = fs.writeFileSync;
    // A full disk: part of the text lands, then the write fails.
    const failing = jest.spyOn(fs, 'writeFileSync').mockImplementation((file, text, ...rest) => {
      if (String(file).includes('.REVIEW.md.')) {
        write(file, String(text).slice(0, 10), ...rest);
        throw Object.assign(new Error('no space left on device'), { code: 'ENOSPC' });
      }
      return write(file, text, ...rest);
    });
    const captured = io();
    try {
      expect(runCli(['ensure', '--from', from, '--root', dir], captured)).toBe(1);
    } finally {
      failing.mockRestore();
    }
    expect(JSON.parse(captured.err())).toMatchObject({ ok: false, reasonCode: 'review_md_unwritable' });
    expect(fs.readdirSync(dir).sort()).toEqual(['hydrated.md']);
    expect(detectReviewMd(dir)).toEqual({ path: 'REVIEW.md', status: 'absent' });
  });

  it('creates the file on a filesystem without hard links, and still keeps a file that appeared first', () => {
    const dir = tempDir();
    const from = writeIn(dir, 'hydrated.md', HYDRATED);
    const target = path.join(dir, 'REVIEW.md');
    const noLinks = jest.spyOn(fs, 'linkSync').mockImplementation(() => { throw Object.assign(new Error('operation not permitted'), { code: 'EPERM' }); });
    try {
      expect(ensureReviewMd(dir, { from })).toEqual({ path: 'REVIEW.md', status: 'created' });
      expect(fs.readFileSync(target, 'utf8')).toBe(HYDRATED);

      fs.rmSync(target);
      const write = fs.writeFileSync;
      const racing = jest.spyOn(fs, 'writeFileSync').mockImplementation((file, ...rest) => {
        if (String(file).includes('.REVIEW.md.') && !fs.existsSync(target)) write(target, OWN);
        return write(file, ...rest);
      });
      try {
        expect(ensureReviewMd(dir, { from })).toEqual({ path: 'REVIEW.md', status: 'present' });
      } finally {
        racing.mockRestore();
      }
    } finally {
      noLinks.mockRestore();
    }
    expect(fs.readFileSync(target, 'utf8')).toBe(OWN);
    expect(fs.readdirSync(dir).sort()).toEqual(['REVIEW.md', 'hydrated.md']);
  });

  it('refuses to replace a stock file edited after detection, and leaves the edit', () => {
    const dir = tempDir();
    const target = path.join(dir, 'REVIEW.md');
    fs.copyFileSync(path.join(FIXTURES, 'template-4.59.0.md'), target);
    const from = writeIn(dir, 'hydrated.md', HYDRATED);
    const write = fs.writeFileSync;
    // The person saves an edit while the replacement is being written.
    const editing = jest.spyOn(fs, 'writeFileSync').mockImplementation((file, ...rest) => {
      if (String(file).includes('.REVIEW.md.')) fs.appendFileSync(target, 'Our own line.\n');
      return write(file, ...rest);
    });
    const captured = io();
    try {
      expect(runCli(['ensure', '--from', from, '--root', dir, '--replace-stock'], captured)).toBe(1);
    } finally {
      editing.mockRestore();
    }
    expect(JSON.parse(captured.err())).toMatchObject({ ok: false, reasonCode: 'review_md_changed' });
    expect(fs.readFileSync(target, 'utf8')).toBe(`${fs.readFileSync(path.join(FIXTURES, 'template-4.59.0.md'), 'utf8')}Our own line.\n`);
    expect(fs.readdirSync(dir).sort()).toEqual(['REVIEW.md', 'hydrated.md']);
  });

  it('reports a file it cannot read as review_md_unreadable in check and detect', () => {
    const dir = tempDir();
    const candidate = writeIn(dir, 'candidate.md', HYDRATED);
    writeIn(dir, 'REVIEW.md', OWN);
    const read = fs.readFileSync;
    const denied = jest.spyOn(fs, 'readFileSync').mockImplementation((file, ...rest) => {
      if (file === candidate || file === path.join(dir, 'REVIEW.md')) throw Object.assign(new Error('permission denied'), { code: 'EACCES' });
      return read(file, ...rest);
    });
    try {
      for (const argv of [['check', '--file', candidate], ['detect', '--root', dir]]) {
        const captured = io();
        expect(runCli(argv, captured)).toBe(1);
        expect(JSON.parse(captured.err())).toMatchObject({ ok: false, reasonCode: 'review_md_unreadable', message: 'EACCES' });
      }
    } finally {
      denied.mockRestore();
    }
  });
});

describe('@SCN014 @SCN016 marker checks read only the file\'s own prose', () => {
  it('refuses a hydrated file that keeps a rule marker but drops or rewords the rule under it', () => {
    const root = tempDir();
    const dropped = writeIn(root, 'dropped.md', HYDRATED.replace(RULES['every-instance'], '<!-- nmg-sdlc:rule every-instance -->'));
    const reworded = writeIn(root, 'reworded.md', HYDRATED.replace(RULES.evidence, '<!-- nmg-sdlc:rule evidence -->\n- Cite things when convenient.'));
    for (const [file, rule] of [[dropped, 'every-instance'], [reworded, 'evidence']]) {
      const captured = io();
      expect(runCli(['check', '--file', file], captured)).toBe(1);
      expect(JSON.parse(captured.err())).toMatchObject({ reasonCode: 'review_md_rules_missing', rules: [rule] });
    }
    // The same rule rewrapped is the same rule.
    const rewrapped = writeIn(root, 'rewrapped.md', HYDRATED.replace(RULES['every-instance'], RULES['every-instance'].replace(/\n\s+/g, ' ')));
    expect(runCli(['check', '--file', rewrapped], io())).toBe(0);
  });

  it('suggests a rule whose marker a customized file only quotes in inline code', () => {
    const root = tempDir();
    fs.writeFileSync(path.join(root, 'REVIEW.md'), [
      '# Rules', '', RULES.evidence, '', `We keep \`${RULES['every-instance'].split('\n')[0]}\` out of this file.`, '',
    ].join('\n'));
    expect(detectReviewMd(root)).toEqual({ path: 'REVIEW.md', status: 'customized', missingRules: [SUGGESTED[0]], supersededLines: [] });
  });

  it('passes a hydrated file that shows a hydrate marker inside fenced or inline code', () => {
    const root = tempDir();
    const shown = writeIn(root, 'shown.md', `${HYDRATED}\nThe template marks places with \`<!-- nmg-sdlc:hydrate key -->\`:\n\n\`\`\`markdown\n<!-- nmg-sdlc:hydrate path-bars -->\n\`\`\`\n`);
    expect(runCli(['check', '--file', shown], io())).toBe(0);
  });
});
