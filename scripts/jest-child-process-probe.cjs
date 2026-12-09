/** Jest setup file of the per-test coverage command (scripts/jest-per-test-coverage.mjs), loaded before the test file.
 *
 * V8 coverage sees only the Jest process, so code a test runs in a child process or a worker thread is missing from its
 * lines. While NMG_SDLC_CHILD_PROCESS_MARKER names a file, this module wraps every child_process launcher and the
 * worker_threads Worker so the first launch creates that file; the coverage command then reports the test with
 * `dependenciesKnown: false`, and no later gate reuses it (#778). The wrappers call the original with the same
 * arguments, so a test behaves exactly as before. Without the variable nothing is wrapped.
 *
 * Coverage also misses a file a test reads as text (a source it asserts strings in, a fixture, a document). While
 * NMG_SDLC_FILE_READS_LOG names a file, this module wraps fs.readFileSync, fs.readFile, fs.promises.readFile and
 * fs.createReadStream so each path the test reads is appended to that log once; the coverage command reports the
 * repository files among them as the test's `reads`, and a later gate reruns the test when one of them changed (#778). */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { fileURLToPath } = require('node:url');
const childProcess = require('node:child_process');
const workerThreads = require('node:worker_threads');

const marker = process.env.NMG_SDLC_CHILD_PROCESS_MARKER;
const readsLog = process.env.NMG_SDLC_FILE_READS_LOG;

if (readsLog) {
  const appendFileSync = fs.appendFileSync;
  const seen = new Set();
  // The absolute path a read names, or null for a file descriptor or anything else that names no path.
  const absolute = (target) => {
    try {
      if (typeof target === 'string') return path.resolve(target);
      if (target instanceof URL) return target.protocol === 'file:' ? fileURLToPath(target) : null;
      if (Buffer.isBuffer(target)) return path.resolve(target.toString('utf8'));
    } catch { /* a path that cannot be resolved is left to the read itself */ }
    return null;
  };
  const record = (target) => {
    const file = absolute(target);
    if (file === null || seen.has(file) || file.includes('\n')) return;
    seen.add(file);
    try { appendFileSync(readsLog, `${file}\n`); } catch { seen.delete(file); }
  };
  const wrap = (owner, name) => {
    const original = owner[name];
    if (typeof original !== 'function') return;
    const read = function read(target, ...args) {
      record(target);
      return original.call(this, target, ...args);
    };
    for (const symbol of Object.getOwnPropertySymbols(original)) read[symbol] = original[symbol];
    owner[name] = read;
  };
  wrap(fs, 'readFileSync');
  wrap(fs, 'readFile');
  wrap(fs, 'createReadStream');
  wrap(fs.promises, 'readFile');
}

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
