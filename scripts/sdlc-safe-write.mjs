/**
 * The one way the review scripts write a file (#787): the parent directory is created, a target that exists and is not
 * a regular file (a link, a directory) is refused instead of followed or replaced, and the text lands through a new
 * temporary file beside the target, so a reader never sees a partial file. A replaced file keeps its mode. With
 * `exclusive`, a target that already exists is never replaced: the file is created with an exclusive open (`wx`), which
 * fails with `EEXIST` when the target appeared since the check, and needs no hard links from the filesystem. With `createParent: false`
 * a missing directory is an error, for a target that belongs in a directory that must already exist (a project root).
 */
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import { basename, dirname, join } from 'node:path';

export function writeFileSafely(target, text, { exclusive = false, createParent = true } = {}) {
  if (createParent) fs.mkdirSync(dirname(target), { recursive: true });
  // Absent is undefined; any other failure to look is an error, not an absent file.
  const stat = fs.lstatSync(target, { throwIfNoEntry: false });
  // A link or other non-regular target is refused (`EUNSAFE`); nothing is written.
  if (stat && (!stat.isFile() || stat.isSymbolicLink())) throw Object.assign(new Error(`not a regular file: ${target}`), { code: 'EUNSAFE', reasonCode: 'write_target_unsafe', target });
  if (stat && exclusive) throw Object.assign(new Error(`file exists: ${target}`), { code: 'EEXIST' });
  if (exclusive) {
    fs.writeFileSync(target, text, { flag: 'wx' });
    return;
  }
  const mode = stat ? stat.mode & 0o7777 : undefined;
  const temporary = join(dirname(target), `.${basename(target)}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`);
  try {
    fs.writeFileSync(temporary, text, { flag: 'wx', ...(mode === undefined ? {} : { mode }) });
    if (mode !== undefined) fs.chmodSync(temporary, mode);
    fs.renameSync(temporary, target);
  } finally {
    fs.rmSync(temporary, { force: true });
  }
}
