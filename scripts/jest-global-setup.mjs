/**
 * Jest global setup for the contract tests.
 *
 * The suite starts git tens of thousands of times. On macOS `/usr/bin/git` is the xcrun shim, which looks up the
 * active developer directory on every start and costs about three times the git binary it then runs. When git
 * resolves to that shim, put the directory of the binary it selects first on PATH, so every test and every helper
 * a test starts runs the same git without the lookup. Any other platform or git is left alone.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';

/** Set by this setup when it made the throwaway host state directory, so the teardown removes only that one. */
export const OWNED_HOST_STATE_ENV = 'NMG_SDLC_TEST_OWNED_HOST_STATE_DIR';

const SHIM = '/usr/bin/git';

/** The first `git` on PATH, or null. */
function firstGit(env) {
  for (const dir of String(env.PATH ?? '').split(delimiter)) {
    if (dir && existsSync(join(dir, 'git'))) return join(dir, 'git');
  }
  return null;
}

export default function setup() {
  // The suite runs as a local session: a cloud session's CLAUDE_CODE_REMOTE would turn on GitHub-shared state (#740)
  // for every execute test. Scenarios that need it pass their own env.
  delete process.env.CLAUDE_CODE_REMOTE;
  delete process.env.NMG_SDLC_SHARED_STATE;
  // No test may write the machine's real ~/.nmg-sdlc (in-flight records, heavy-job locks, leases): every test, and
  // every process a test starts, gets a throwaway host state directory unless the caller already chose one.
  if (!process.env.NMG_SDLC_HOST_STATE_DIR) {
    const dir = mkdtempSync(join(tmpdir(), 'nmg-sdlc-test-host-'));
    process.env.NMG_SDLC_HOST_STATE_DIR = dir;
    process.env[OWNED_HOST_STATE_ENV] = dir;
  }
  if (process.platform !== 'darwin' || firstGit(process.env) !== SHIM) return;
  const found = spawnSync('/usr/bin/xcrun', ['-f', 'git'], { encoding: 'utf8' });
  const real = found.status === 0 ? found.stdout.trim() : '';
  if (!real || real === SHIM || !existsSync(real)) return;
  process.env.PATH = `${dirname(real)}${delimiter}${process.env.PATH}`;
}
