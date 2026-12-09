/**
 * The one way the review scripts write a file (#787): the parent directory is created, a target that exists and is not
 * a regular file (a link, a directory) is refused instead of followed or replaced, and the text lands through a new
 * temporary file beside the target, so a reader never sees a partial file. A replaced file keeps its mode. With
 * `exclusive`, a target that already exists is never replaced: the write fails with `EEXIST`. With `createParent: false`
 * a missing directory is an error, for a target that belongs in a directory that must already exist (a project root).
 */
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import { basename, dirname, join } from 'node:path';

/** Raised when the target exists and is not a regular file; nothing is written. */
export class UnsafeWriteTarget extends Error {
  constructor(target) {
    super(`not a regular file: ${target}`);
    this.name = 'UnsafeWriteTarget';
    this.code = 'EUNSAFE';
    this.reasonCode = 'write_target_unsafe';
    this.target = target;
  }
}

/** The target's lstat, or null when it does not exist. */
function existing(target) {
  try { return fs.lstatSync(target); } catch (error) {
    if (error?.code === 'ENOENT') return null;
    throw error;
  }
}

export function writeFileSafely(target, text, { exclusive = false, createParent = true } = {}) {
  if (createParent) fs.mkdirSync(dirname(target), { recursive: true });
  const stat = existing(target);
  if (stat && (!stat.isFile() || stat.isSymbolicLink())) throw new UnsafeWriteTarget(target);
  if (stat && exclusive) throw Object.assign(new Error(`file exists: ${target}`), { code: 'EEXIST' });
  const mode = stat ? stat.mode & 0o7777 : undefined;
  const temporary = join(dirname(target), `.${basename(target)}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`);
  try {
    fs.writeFileSync(temporary, text, { flag: 'wx', ...(mode === undefined ? {} : { mode }) });
    if (mode !== undefined) fs.chmodSync(temporary, mode);
    // A hard link fails when the target appeared since the check; a rename would replace it.
    if (exclusive) fs.linkSync(temporary, target);
    else fs.renameSync(temporary, target);
  } finally {
    fs.rmSync(temporary, { force: true });
  }
}
