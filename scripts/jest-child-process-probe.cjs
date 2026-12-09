/** Jest setup file of the per-test coverage command (scripts/jest-per-test-coverage.mjs), loaded before the test file.
 *
 * V8 coverage sees only the Jest process, so code a test runs in a child process or a worker thread is missing from its
 * lines. While NMG_SDLC_CHILD_PROCESS_MARKER names a file, this module wraps every child_process launcher and the
 * worker_threads Worker so the first launch creates that file; the coverage command then reports the test with
 * `dependenciesKnown: false`, and no later gate reuses it (#778). The wrappers call the original with the same
 * arguments, so a test behaves exactly as before. Without the variable nothing is wrapped. */
'use strict';

const fs = require('node:fs');
const childProcess = require('node:child_process');
const workerThreads = require('node:worker_threads');

const marker = process.env.NMG_SDLC_CHILD_PROCESS_MARKER;

if (marker) {
  let marked = false;
  const mark = () => {
    if (marked) return;
    marked = true;
    try { fs.writeFileSync(marker, 'child process\n'); } catch { marked = false; }
  };
  for (const name of ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork']) {
    const original = childProcess[name];
    if (typeof original !== 'function') continue;
    const launch = function launch(...args) {
      mark();
      return original.apply(this, args);
    };
    // `exec` and `execFile` carry util.promisify.custom, which launches without the exported function: wrap it too, so a
    // promisified launch is recorded and still resolves `{ stdout, stderr }`.
    for (const symbol of Object.getOwnPropertySymbols(original)) {
      const value = original[symbol];
      launch[symbol] = typeof value === 'function'
        ? function promisified(...args) { mark(); return value.apply(this, args); }
        : value;
    }
    childProcess[name] = launch;
  }
  const OriginalWorker = workerThreads.Worker;
  workerThreads.Worker = class Worker extends OriginalWorker {
    constructor(...args) {
      mark();
      super(...args);
    }
  };
}
