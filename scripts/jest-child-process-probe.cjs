/** Jest setup file of the per-test coverage command (scripts/jest-per-test-coverage.mjs), loaded before the test file.
 *
 * V8 coverage sees only the Jest process, so code a test runs in a child process or a worker thread is missing from its
 * lines. While NMG_SDLC_CHILD_PROCESS_MARKER names a file, this module wraps every child_process launcher and the
 * worker_threads Worker so the first launch creates that file; the coverage command then reports the test with
 * `dependenciesKnown: false`, and no later gate reuses it (#778). The wrappers call the original with the same
 * arguments, so a test behaves exactly as before. Without the variable nothing is wrapped.
 *
 * Coverage also misses a file a test reads as text (a source it asserts strings in, a fixture, a document) or copies
 * elsewhere and loads from there. While NMG_SDLC_FILE_READS_LOG names a file, this module wraps fs.readFileSync,
 * fs.readFile, fs.promises.readFile, fs.createReadStream, fs.openSync, fs.open and fs.promises.open (the path they open)
 * and fs.copyFileSync, fs.copyFile, fs.promises.copyFile, fs.cpSync, fs.cp and fs.promises.cp (the source they copy),
 * so each path is appended to that log once; the coverage command reports the repository files among them as the
 * test's `reads`, and a later gate reruns the test when one of them changed (#778). A copied source that is a directory
 * names no single file, and a path the log cannot record leaves the test's reads incomplete: either creates the marker
 * file above, so the test is reported with `dependenciesKnown: false` and never reused. */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { fileURLToPath } = require('node:url');
const childProcess = require('node:child_process');
const workerThreads = require('node:worker_threads');

const marker = process.env.NMG_SDLC_CHILD_PROCESS_MARKER;
const readsLog = process.env.NMG_SDLC_FILE_READS_LOG;

const writeFileSync = fs.writeFileSync;
let marked = false;
// Creates the marker once: the test's coverage or reads may miss a file it depends on.
const mark = () => {
  if (marked || !marker) return;
  marked = true;
  try { writeFileSync(marker, 'dependencies unknown\n'); } catch { marked = false; }
};

if (readsLog) {
  const appendFileSync = fs.appendFileSync;
  const statSync = fs.statSync;
  const seen = new Set();
  let recording = false;
  // The absolute path a call names, or null for a file descriptor, a file handle or anything else that names no path.
  const absolute = (target) => {
    try {
      if (typeof target === 'string') return path.resolve(target);
      if (target instanceof URL) return target.protocol === 'file:' ? fileURLToPath(target) : null;
      if (Buffer.isBuffer(target)) return path.resolve(target.toString('utf8'));
    } catch { /* a path that cannot be resolved is left to the call itself */ }
    return null;
  };
  const record = (target) => {
    const file = absolute(target);
    // The guard keeps the log's own writes, which may open it through a wrapped fs.openSync, from recording again.
    if (file === null || recording || seen.has(file) || file === readsLog || file === marker) return;
    if (file.includes('\n')) { mark(); return; }
    seen.add(file);
    recording = true;
    try { appendFileSync(readsLog, `${file}\n`); } catch { seen.delete(file); mark(); } finally { recording = false; }
  };
  // A copy records its source file; a directory source names no single file, so the test's reads are unknown.
  const recordSource = (source) => {
    const file = absolute(source);
    if (file === null) return;
    let directory = false;
    try { directory = statSync(file).isDirectory(); } catch { /* a missing source fails in the copy itself */ }
    if (directory) mark(); else record(file);
  };
  const wrap = (owner, name, note = record) => {
    const original = owner[name];
    if (typeof original !== 'function') return;
    const call = function call(target, ...args) {
      note(target);
      return original.call(this, target, ...args);
    };
    for (const symbol of Object.getOwnPropertySymbols(original)) call[symbol] = original[symbol];
    owner[name] = call;
  };
  for (const name of ['readFileSync', 'readFile', 'createReadStream', 'openSync', 'open']) wrap(fs, name);
  for (const name of ['readFile', 'open']) wrap(fs.promises, name);
  for (const name of ['copyFileSync', 'copyFile', 'cpSync', 'cp']) wrap(fs, name, recordSource);
  for (const name of ['copyFile', 'cp']) wrap(fs.promises, name, recordSource);
}

if (marker) {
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
