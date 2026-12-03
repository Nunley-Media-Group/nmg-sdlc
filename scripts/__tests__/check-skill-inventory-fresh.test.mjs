import { afterEach, describe, expect, it, jest } from '@jest/globals';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { compareBaseline, main } from '../check-skill-inventory-fresh.mjs';
import { scan } from '../skill-inventory-audit.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const goodFixture = path.join(repoRoot, 'scripts', '__fixtures__', 'audit-canary', 'good');

/** Runs the check in process against `baseline` (an object, or a missing file when `undefined`) and captures its output. */
function runAgainst(baseline, extraArgs = []) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inventory-fresh-'));
  const baselinePath = path.join(dir, 'baseline.json');
  if (baseline !== undefined) fs.writeFileSync(baselinePath, `${JSON.stringify(baseline, null, 2)}\n`);
  const out = [];
  const err = [];
  const log = jest.spyOn(console, 'log').mockImplementation((line) => out.push(line));
  const error = jest.spyOn(console, 'error').mockImplementation((line) => err.push(line));
  try {
    const status = main(['--repo-root', goodFixture, '--baseline', baselinePath, ...extraArgs]);
    return { status, stdout: out.join('\n'), stderr: err.join('\n') };
  } finally {
    log.mockRestore();
    error.mockRestore();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

afterEach(() => jest.restoreAllMocks());

describe('@SCN001 A committed baseline that matches a fresh scan passes', () => {
  it('exits 0 whatever the committed generated_at says', () => {
    const baseline = { ...scan(goodFixture), generated_at: '2000-01-01T00:00:00.000Z' };
    const result = runAgainst(baseline);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('Baseline matches fresh scan — no drift.');
    expect(compareBaseline(scan(goodFixture), baseline)).toEqual({ fresh: true });
  });

  it('checks this repository by default and finds its committed baseline fresh', () => {
    const log = jest.spyOn(console, 'log').mockImplementation(() => {});
    expect(main([])).toBe(0);
    expect(log).toHaveBeenCalledWith('Baseline matches fresh scan — no drift.');
  });
});

describe('@SCN002 A stale committed baseline fails with the regenerate guidance', () => {
  it('exits 1 and shows the differing lines when the baseline lacks a scanned item', () => {
    const fresh = scan(goodFixture);
    expect(fresh.items.length).toBeGreaterThan(0);
    const stale = { ...fresh, items: fresh.items.slice(1) };
    const result = runAgainst(stale);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('::error::Committed baseline differs from a fresh scan of this tree.');
    expect(result.stderr).toContain('Regenerate with: node scripts/skill-inventory-audit.mjs --baseline');
    const comparison = compareBaseline(fresh, stale);
    expect(comparison.fresh).toBe(false);
    expect(comparison.diff.some((line) => line.startsWith('+ '))).toBe(true);
    expect(comparison.diff.some((line) => line.startsWith('- '))).toBe(true);
    expect(comparison.diff.length).toBeLessThanOrEqual(80);
  });

  it('exits 2 on a missing baseline or an unknown argument instead of reporting drift', () => {
    const missing = runAgainst(undefined);
    expect(missing.status).toBe(2);
    expect(missing.stderr).toContain('ENOENT');
    const unknown = runAgainst(scan(goodFixture), ['--nope']);
    expect(unknown.status).toBe(2);
    expect(unknown.stderr).toContain('Argument error:');
  });
});
