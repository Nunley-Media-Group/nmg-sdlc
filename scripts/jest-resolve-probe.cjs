/** Jest resolver of the per-test coverage command (scripts/jest-per-test-coverage.mjs).
 *
 * Jest resolves and loads every module a test requires or imports through its own file system, which the setup file
 * scripts/jest-child-process-probe.cjs cannot see. A test that only resolves a file (require.resolve,
 * import.meta.resolve, createRequire(...).resolve) or loads one Jest does not instrument (a JSON or text module) leaves
 * no coverage line on it. While NMG_SDLC_FILE_READS_LOG names a file, this resolver appends each file Jest resolves to
 * that log, so the coverage command reports it among the test's `reads` and a later gate reruns the test when it
 * changes (#778). A relative, absolute (POSIX, Windows drive or UNC) or file: URL request that does not resolve depends on a file that is missing now, which no
 * path list can name, so it creates the NMG_SDLC_CHILD_PROCESS_MARKER file and the test is reported with
 * `dependenciesKnown: false`. A path that cannot be recorded throws, so the test fails rather than be reused. Without the
 * variable it resolves exactly as Jest's default resolver does. */
'use strict';

const fs = require('node:fs');
const { isBuiltin } = require('node:module');

const appendFileSync = fs.appendFileSync;
const writeFileSync = fs.writeFileSync;
const seen = new Set();

function note(write, target, text) {
  try { write(target, text); } catch (error) {
    throw new Error(`nmg-sdlc coverage resolver: a dependency of this test cannot be recorded: ${error.message}`);
  }
}

module.exports = function resolve(request, options) {
  const readsLog = process.env.NMG_SDLC_FILE_READS_LOG;
  if (!readsLog || isBuiltin(request)) return options.defaultResolver(request, options);
  let resolved;
  try {
    resolved = options.defaultResolver(request, options);
  } catch (error) {
    const marker = process.env.NMG_SDLC_CHILD_PROCESS_MARKER;
    if (/^(\.{1,2}(\/|\\|$)|\/|\\|file:|[a-zA-Z]:[\\/])/.test(request)) {
      if (!marker) throw new Error('nmg-sdlc coverage resolver: a missing dependency of this test cannot be recorded');
      note(writeFileSync, marker, 'dependencies unknown\n');
    }
    throw error;
  }
  if (typeof resolved === 'string' && !seen.has(resolved)) {
    if (resolved.includes('\n')) throw new Error('nmg-sdlc coverage resolver: a resolved path holds a line break');
    note(appendFileSync, readsLog, `${resolved}\n`);
    seen.add(resolved);
  }
  return resolved;
};
