// Scenario implementations for specs/755-document-projects-thread-runs-in-the-readme-requirements-section/feature.gherkin:
// the README requirements run-surface paragraph (under `## Prerequisites`) names the Projects-thread route.
import { describe, expect, it } from '@jest/globals';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const readme = fs.readFileSync(path.join(repoRoot, 'README.md'), 'utf8');

function runSurfaceParagraph(text) {
  const section = text.split('\n## Prerequisites\n')[1];
  if (section === undefined) throw new Error('README has no "## Prerequisites" section');
  const paragraph = section.split('\n## ')[0].split('\n\n').find((block) => block.startsWith('Interactive commands run'));
  if (paragraph === undefined) throw new Error('README Prerequisites has no paragraph starting "Interactive commands run"');
  return paragraph;
}

const PROJECTS_SENTENCE =
  /A session without plan mode, such as a Claude Code Projects thread, runs the interactive commands and `\/sdlc-execute` through `\/sdlc-run[^`]*`, with decision cards as its gates[^.]*\[Projects orchestration\]\(#projects-orchestration\)/;

function namesProjectsRoute(paragraph) {
  return PROJECTS_SENTENCE.test(paragraph);
}

describe('@SCN001 The Requirements paragraph names the Projects-thread route', () => {
  it('mentions a Projects thread, /sdlc-run, decision cards, and links to #projects-orchestration', () => {
    const paragraph = runSurfaceParagraph(readme);
    expect(paragraph).toContain('Projects thread');
    expect(paragraph).toContain('`/sdlc-run');
    expect(paragraph).toContain('decision cards');
    expect(paragraph).toContain('(#projects-orchestration)');
    expect(namesProjectsRoute(paragraph)).toBe(true);
    expect(readme).toMatch(/^### Projects orchestration$/m);
  });
});

describe('@SCN002 The existing run-surface statements are kept', () => {
  it('still names the TUI, Desktop, remote-attached and SDK sessions, claude -p, and the refusal', () => {
    const paragraph = runSurfaceParagraph(readme);
    expect(paragraph).toContain('Claude Code **TUI**');
    expect(paragraph).toContain('Claude Desktop');
    expect(paragraph).toContain('remote-attached sessions');
    expect(paragraph).toContain('SDK-hosted sessions');
    expect(paragraph).toContain('`claude -p`');
    expect(paragraph).toContain('`Run /<command> in the TUI.`');
    expect(paragraph).toContain('`/sdlc-execute` runs in a TUI session or headless under `claude -p`');
  });
});

describe('@SCN003 The guard fails when the /sdlc-run sentence is missing', () => {
  it('reports the paragraph as not naming the Projects-thread route', () => {
    const paragraph = runSurfaceParagraph(readme);
    const stripped = paragraph.replace(/ A session without plan mode[^\n]*\(#projects-orchestration\)\)\./, '');
    expect(stripped).not.toBe(paragraph);
    expect(namesProjectsRoute(stripped)).toBe(false);
  });

  it('fails with a clear message when the paragraph is missing', () => {
    expect(() => runSurfaceParagraph('# x\n\n## Prerequisites\n\nNothing here.\n')).toThrow(/Interactive commands run/);
    expect(() => runSurfaceParagraph('# x\n')).toThrow(/Prerequisites/);
  });
});
