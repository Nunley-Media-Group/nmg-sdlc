/** Jest global teardown for the contract tests: removes the throwaway host state directory the setup made. */
import { rmSync } from 'node:fs';

import { OWNED_HOST_STATE_ENV } from './jest-global-setup.mjs';

export default function teardown() {
  const dir = process.env[OWNED_HOST_STATE_ENV];
  if (dir && process.env.NMG_SDLC_HOST_STATE_DIR === dir) rmSync(dir, { recursive: true, force: true });
}
