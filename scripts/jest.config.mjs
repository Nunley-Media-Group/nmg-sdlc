import { fileURLToPath } from 'node:url';

// The per-test coverage command overrides rootDir, so the setup module is named by its absolute path.
// It also passes --setupFiles (scripts/jest-child-process-probe.cjs), which replaces any setupFiles set here: a setup
// file this suite needs belongs in that probe's command line too, or coverage runs would silently drop it (#778).
export default {
  transform: {},
  globalSetup: fileURLToPath(new URL('./jest-global-setup.mjs', import.meta.url)),
  globalTeardown: fileURLToPath(new URL('./jest-global-teardown.mjs', import.meta.url)),
  testMatch: ['**/__tests__/**/*.mjs', '**/?(*.)+(spec|test).mjs'],
};
