// Scenario implementations for specs/764-fix-deliver-and-execute-bugs-from-the-first-projects-thread-run/feature.gherkin:
// the defects the first full execute run in a Projects thread hit at deliver.
import { afterEach, describe, expect, it } from '@jest/globals';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { spawnDefaultRun as deliverRun } from '../sdlc-deliver.mjs';
import { spawnDefaultRun as statusRun } from '../sdlc-status.mjs';
import { spawnDefaultRun as umbrellaRun } from '../umbrella-publication-status.mjs';
import { fileSupervisor } from '../sdlc-execute-supervisor.mjs';
import { nonPassingResults } from '../sdlc-execute.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const roots = [];
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });
const temporary = () => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nmg-764-')); roots.push(dir); return dir; };

describe('@SCN001 REST bodies reach gh on stdin', () => {
  const echo = ['-e', "let s='';process.stdin.on('data',(c)=>{s+=c});process.stdin.on('end',()=>process.stdout.write('got:'+s))"];

  it.each([['sdlc-deliver', deliverRun], ['sdlc-status', statusRun], ['umbrella-publication-status', umbrellaRun]])(
    '%s passes options.input to the child', (_name, run) => {
      const result = run(process.execPath, echo, { cwd: os.tmpdir(), input: '{"title":"x"}' });
      expect(result.status).toBe(0);
      expect(result.stdout).toBe('got:{"title":"x"}');
    });

  it('every default runner in scripts/ forwards input', () => {
    const scripts = fs.readdirSync(path.join(ROOT, 'scripts')).filter((name) => name.endsWith('.mjs'));
    const runners = scripts.map((name) => [name, fs.readFileSync(path.join(ROOT, 'scripts', name), 'utf8')])
      .filter(([, text]) => /function spawnDefaultRun\(/.test(text))
      .map(([name, text]) => {
        const start = text.indexOf('function spawnDefaultRun(');
        return [name, text.slice(start, text.indexOf('\n}\n', start))];
      });
    expect(runners.length).toBeGreaterThan(10);
    for (const [name, body] of runners) expect([name, /\.\.\.options\b|options\.input/.test(body)]).toEqual([name, true]);
  });
});

describe('@SCN002 A detached primary checkout is read in the per-issue loop', () => {
  it('reads the checkout with detachedOk until a worktree exists', () => {
    const source = fs.readFileSync(path.join(ROOT, 'scripts', 'sdlc-execute.mjs'), 'utf8');
    expect(source).toContain('const current = checkout(at, run, { detachedOk: !workdir });');
  });
});

describe('@SCN004 A second supervise of a session numbers on', () => {
  it('writes its first report after the reports already in the session directory', () => {
    const dir = temporary();
    for (const seq of [1, 2, 3]) {
      fs.writeFileSync(path.join(dir, `report-${seq}.json`), JSON.stringify({ schemaVersion: 1, session: 's1', seq }));
      fs.writeFileSync(path.join(dir, `decision-${seq}.json`), JSON.stringify({ schemaVersion: 1, session: 's1', seq, action: 'accept' }));
    }
    fs.writeFileSync(path.join(dir, 'decision-4.json'), JSON.stringify({ schemaVersion: 1, session: 's1', seq: 4, action: 'halt' }));
    const supervise = fileSupervisor({ dir, session: 's1', sleep: () => {} });
    expect(supervise({ kind: 'stage', issue: 755, stage: 'deliver', decisions: ['halt'] })).toEqual({ action: 'halt', text: undefined });
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'report-4.json'), 'utf8'))).toMatchObject({ session: 's1', seq: 4, issue: 755 });
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'report-1.json'), 'utf8'))).toEqual({ schemaVersion: 1, session: 's1', seq: 1 });
  });
});

describe('@SCN005 A green gate lists no optional non-applicable skips', () => {
  it('leaves out optional results that did not apply and other-tier skips, and keeps a skipped required result', () => {
    const cwd = temporary();
    fs.mkdirSync(path.join(cwd, '.nmg-sdlc', 'verification'), { recursive: true });
    fs.writeFileSync(path.join(cwd, '.nmg-sdlc', 'verification', '755.json'), JSON.stringify({ tier: 'pre-merge', results: [
      { id: 'tests', applicable: true, effectiveStatus: 'passed' },
      { id: 'docs-only', required: false, applicable: false, effectiveStatus: 'skipped', tier: 'change' },
      { id: 'full-suite', required: true, applicable: false, effectiveStatus: 'skipped', tier: 'full' },
      { id: 'legacy', required: false, applicable: false, effectiveStatus: 'not_applicable' },
      { id: 'required-unit', required: true, applicable: false, effectiveStatus: 'skipped', tier: 'change' },
      { id: 'device', required: false, applicable: true, effectiveStatus: 'incomplete' },
    ] }));
    expect(nonPassingResults(cwd, 755)).toEqual([{ id: 'required-unit', effectiveStatus: 'skipped' }, { id: 'device', effectiveStatus: 'incomplete' }]);
  });
});

describe('@SCN006 The execute prompt has one current selection section', () => {
  it('renders no stale selection reference', () => {
    const rendered = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'sdlc-render-prompt.mjs'), '--consumer', 'sdlc-execute', '--project', ROOT],
      { encoding: 'utf8' });
    expect(rendered.status).toBe(0);
    expect(rendered.stdout.match(/Select specified issues/g)?.length ?? 0).toBeGreaterThan(0);
    expect(rendered.stdout).not.toContain('after removing optional `--retain-worker`');
    expect(rendered.stdout).not.toContain('followed by `--retain-worker`');
    expect(rendered.stdout.match(/^#+ Select specified issues$/gm)).toHaveLength(1);
  });
});

describe('@SCN007 The verify report is posted over REST', () => {
  it('never uses gh issue comment', () => {
    for (const file of ['workflows/verify-code/WORKFLOW.md', 'workflows/verify-code/references/report-format.md', 'commands/sdlc-verify-code.md']) {
      const text = fs.readFileSync(path.join(ROOT, file), 'utf8');
      expect([file, /^gh issue comment/m.test(text)]).toEqual([file, false]);
      expect([file, text.includes('gh api repos/{owner}/{repo}/issues/N/comments --method POST')]).toEqual([file, true]);
    }
  });
});
