/** Jest setup file of the per-test coverage command (scripts/jest-per-test-coverage.mjs), loaded before the test file.
 *
 * V8 coverage sees only the Jest process, so code a test runs in a child process or a worker thread is missing from its
 * lines. While NMG_SDLC_CHILD_PROCESS_MARKER names a file, this module wraps every child_process launcher (and
 * ChildProcess.prototype.spawn, which every asynchronous launch goes through, even one through a reference captured
 * before this module ran), cluster.fork and the worker_threads Worker so the first launch creates that file; the
 * coverage command then reports the test with `dependenciesKnown: false`, and no later gate reuses it (#778). The
 * wrappers call the original with the same arguments, so a test behaves exactly as before. Without the variable nothing
 * is wrapped.
 *
 * Coverage also misses a file a test reads as text (a source it asserts strings in, a fixture, a document) or copies
 * elsewhere and loads from there, and a path it only checks, lists, resolves or watches. While NMG_SDLC_FILE_READS_LOG
 * names a file, this module creates it and wraps the fs calls that read or open a path (readFileSync, readFile,
 * createReadStream, the ReadStream constructor, openSync, open, openAsBlob), check it (existsSync, exists, statSync,
 * stat, lstatSync, lstat, accessSync, access, statfsSync, statfs), list it (readdirSync, readdir, opendirSync,
 * opendir), resolve it (realpathSync, realpath and their `.native` forms, readlinkSync, readlink) or watch it (watch,
 * watchFile), with their fs.promises forms, and the source of a copy, link or rename (copyFileSync, copyFile, cpSync,
 * cp, linkSync, link, renameSync, rename, and the target of symlinkSync, symlink), so each path is appended to that log
 * once, and so is its real path when a symbolic link leads elsewhere (process.loadEnvFile records its file too); the coverage command reports the repository paths
 * among them as the test's `reads`, and a later gate reruns the test when one of them, or a path under a directory it
 * listed, changed (#778). A recursive listing or watch also appends its directory prefixed with `*`, because a recursive walk of
 * a directory above the repository depends on every repository path, which no list of reads can name. A copied source that is a directory or a relative symlink target names no single file, and
 * fs.glob names a pattern, and module.findPackageJSON reads the package.json files it looks at without a wrapped fs call:
 * each creates the marker file above, so the test is reported with `dependenciesKnown: false` and never reused.
 * cluster.fork creates it too. A file read through neither fs nor a call named here (such as a node:sqlite database)
 * is missed; a change to it still reruns every selected test unless another selected test placed it (#778).
 *
 * Fail closed: a path the log cannot record creates the marker instead, and when the marker cannot be created either,
 * the call that would have used the path throws before it runs, so a test either fails (and the gate with it) or never
 * used what could not be recorded. A log or marker that cannot be created while this module loads fails the test file.
 * The coverage command reads a missing log as unknown reads. Module resolution (require, import, require.resolve,
 * import.meta.resolve, createRequire) goes through Jest's own file system, which this module cannot see: the command's
 * resolver, scripts/jest-resolve-probe.cjs, records each resolved file in the same log. */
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
// Creates the marker once: the test's coverage or reads may miss a file it depends on. A marker that cannot be created
// (no variable, a full disk, a removed directory) throws, so the caller refuses the call it was about to make (#778).
const mark = () => {
  if (marked) return;
  if (!marker) throw new Error('nmg-sdlc coverage probe: a dependency of this test cannot be recorded');
  try { writeFileSync(marker, 'dependencies unknown\n'); } catch (error) {
    throw new Error(`nmg-sdlc coverage probe: a dependency of this test cannot be recorded: ${error.message}`);
  }
  marked = true;
};

if (readsLog) {
  const appendFileSync = fs.appendFileSync;
  const statSync = fs.statSync;
  const realpathSync = fs.realpathSync.native;
  const seen = new Set();
  // The log exists from the start, so the coverage command can tell a test that read nothing from a log that was lost.
  try { appendFileSync(readsLog, ''); } catch { mark(); }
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
  // Appends one absolute path to the log, or creates the marker when it cannot.
  const append = (file) => {
    if (seen.has(file) || file === readsLog || file === marker) return;
    if (file.includes('\n')) { mark(); return; }
    seen.add(file);
    try { appendFileSync(readsLog, `${file}\n`); } catch { seen.delete(file); mark(); }
  };
  const record = (target) => {
    const file = absolute(target);
    // The guard keeps the log's own writes, which may open it through a wrapped fs.openSync, from recording again.
    if (file === null || recording) return;
    recording = true;
    try {
      append(file);
      // A path outside the repository may be a symbolic link into it: its real path is recorded too.
      let real = null;
      try { real = realpathSync(file); } catch { /* a missing path has no real path */ }
      if (real !== null && real !== file) append(real);
    } finally { recording = false; }
  };
  // A copy records its source file; a directory source names no single file, so the test's reads are unknown.
  const recordSource = (source) => {
    const file = absolute(source);
    if (file === null) return;
    let directory = false;
    try { directory = statSync(file).isDirectory(); } catch { /* a missing source fails in the copy itself */ }
    if (directory) mark(); else record(file);
  };
  // A symlink target names a path relative to the link's directory, unless it is absolute.
  const recordTarget = (target) => {
    if (typeof target === 'string' && !path.isAbsolute(target)) mark(); else record(target);
  };
  // A recursive listing or watch (`{ recursive: true }`) records its directory once more, prefixed with `*`: the coverage
  // command reads a recursive walk of a directory holding the repository as unknown reads.
  const recordListing = (target, options) => {
    const file = options !== null && typeof options === 'object' && options.recursive ? absolute(target) : null;
    if (file !== null && !recording) {
      recording = true;
      try { append(`*${file}`); } finally { recording = false; }
    }
    record(target);
  };
  const wrap = (owner, name, note = record) => {
    const original = owner[name];
    if (typeof original !== 'function') return;
    const call = function call(target, ...args) {
      note(target, ...args);
      return original.call(this, target, ...args);
    };
    // Own properties such as realpathSync.native and util.promisify.custom stay reachable through the wrapper.
    for (const key of Reflect.ownKeys(original)) {
      if (!['length', 'name', 'prototype'].includes(key)) call[key] = original[key];
    }
    owner[name] = call;
  };
  // Reads, opens, existence and stat checks, directory listings, resolutions and watches each record the path they
  // name; a listed directory stands for every path under it, so a file added to it later reruns the test.
  const NAMED = ['readFile', 'open', 'stat', 'lstat', 'access', 'readdir', 'opendir', 'realpath', 'readlink', 'statfs', 'watch'];
  const noteOf = (name) => (['readdir', 'opendir', 'readdirSync', 'opendirSync', 'watch'].includes(name) ? recordListing : record);
  for (const name of [...NAMED, 'readFileSync', 'createReadStream', 'openSync', 'existsSync', 'statSync', 'lstatSync', 'accessSync',
    'readdirSync', 'opendirSync', 'exists', 'realpathSync', 'readlinkSync', 'statfsSync', 'watchFile', 'openAsBlob']) wrap(fs, name, noteOf(name));
  for (const name of NAMED) wrap(fs.promises, name, noteOf(name));
  wrap(fs.realpathSync, 'native');
  wrap(fs.realpath, 'native');
  for (const name of ['copyFileSync', 'copyFile', 'cpSync', 'cp', 'linkSync', 'link', 'renameSync', 'rename']) wrap(fs, name, recordSource);
  for (const name of ['copyFile', 'cp', 'link', 'rename']) wrap(fs.promises, name, recordSource);
  for (const name of ['symlinkSync', 'symlink']) wrap(fs, name, recordTarget);
  wrap(fs.promises, 'symlink', recordTarget);
  // new fs.ReadStream(path) opens a path without createReadStream. The wrapper is a plain function sharing the original's
  // prototype, so a library that subclasses it the legacy way (`ReadStream.apply(this, arguments)`, as graceful-fs does)
  // still constructs its stream, as with Node's own fs.ReadStream.
  const ReadStream = fs.ReadStream;
  if (typeof ReadStream === 'function') {
    const ReadStreamProbe = function ReadStreamProbe(target, ...args) {
      record(target);
      return new.target ? Reflect.construct(ReadStream, [target, ...args], new.target) : ReadStream.apply(this, [target, ...args]);
    };
    ReadStreamProbe.prototype = ReadStream.prototype;
    Object.setPrototypeOf(ReadStreamProbe, ReadStream);
    fs.ReadStream = ReadStreamProbe;
  }
  // process.loadEnvFile reads its file (`.env` by default) without a wrapped fs call.
  wrap(process, 'loadEnvFile', (target) => record(target === undefined ? '.env' : target));
  // module.findPackageJSON reads each package.json it looks at without a wrapped fs call, so the files it read are unknown.
  const Module = require('node:module');
  const findPackageJSON = Module.findPackageJSON;
  if (typeof findPackageJSON === 'function') {
    Module.findPackageJSON = function findPackageJSONProbe(...args) {
      mark();
      return findPackageJSON.apply(this, args);
    };
  }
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
  // A glob names a pattern, not a path, so the files it matched are unknown to the reads log.
  for (const owner of [fs, fs.promises]) {
    for (const name of ['glob', 'globSync']) {
      const original = owner[name];
      if (typeof original !== 'function') continue;
      owner[name] = function glob(...args) {
        mark();
        return original.apply(this, args);
      };
    }
  }
  // Every asynchronous launch, including one through a reference Node captured before this module ran, spawns through it.
  const ChildProcess = childProcess.ChildProcess;
  const spawnChild = ChildProcess?.prototype?.spawn;
  if (typeof spawnChild === 'function') {
    ChildProcess.prototype.spawn = function spawn(...args) {
      mark();
      return spawnChild.apply(this, args);
    };
  }
  // cluster.fork launches through a child_process.fork reference Node captured before this module ran.
  const cluster = require('node:cluster');
  const fork = cluster.fork;
  if (typeof fork === 'function') {
    cluster.fork = function forkWorker(...args) {
      mark();
      return fork.apply(this, args);
    };
  }
  const OriginalWorker = workerThreads.Worker;
  workerThreads.Worker = class Worker extends OriginalWorker {
    constructor(...args) {
      mark();
      super(...args);
    }
  };
}
