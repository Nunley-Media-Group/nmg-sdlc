/**
 * The one way the review scripts write a file (#787). The parent directory is created (unless `createParent: false`, for
 * a target that belongs in a directory that must already exist, such as a project root). A target that exists and is
 * not a regular file (a link, a directory) is refused instead of followed or replaced. The text is always written to a
 * new temporary file beside the target first and then moved into place in one step, so a reader never sees a partial
 * file and a write that fails midway (a full disk, a crash) leaves the target as it was. A replaced file keeps its mode.
 *
 * With `exclusive`, a target that already exists is never replaced: the temporary file is hard-linked to the target,
 * which fails with `EEXIST` when the target appeared since the check. On a filesystem without hard links the temporary
 * file is renamed into place after one more existence check. `beforeCommit`, when given, runs after the temporary file
 * is complete and immediately before it is moved into place; it throws to refuse the write, which then leaves the target
 * as it was.
 */
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import { basename, dirname, join } from 'node:path';

/** The `link` errors that mean the filesystem has no hard links, not that the target exists or the write failed. */
const NO_HARD_LINKS = new Set(['EPERM', 'ENOTSUP', 'EOPNOTSUPP', 'ENOSYS', 'EXDEV']);

/**
 * Refuses a target that exists and is not a regular file, and returns its `lstat` (undefined when absent). Callers that
 * write several files check every target with this before the first write, so no write lands when a later one would be
 * refused.
 */
export function assertWritableTarget(target) {
  // Absent is undefined; any other failure to look is an error, not an absent file.
  const stat = fs.lstatSync(target, { throwIfNoEntry: false });
  // A link or other non-regular target is refused (`EUNSAFE`); nothing is written.
  if (stat && (!stat.isFile() || stat.isSymbolicLink())) throw Object.assign(new Error(`not a regular file: ${target}`), { code: 'EUNSAFE', reasonCode: 'write_target_unsafe', target });
  return stat;
}

const fileExists = (code) => Object.assign(new Error('file exists'), { code });

export function writeFileSafely(target, text, { exclusive = false, createParent = true, beforeCommit } = {}) {
  if (createParent) fs.mkdirSync(dirname(target), { recursive: true });
  const stat = assertWritableTarget(target);
  if (stat && exclusive) throw Object.assign(fileExists('EEXIST'), { message: `file exists: ${target}` });
  const mode = stat ? stat.mode & 0o7777 : undefined;
  const temporary = join(dirname(target), `.${basename(target)}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`);
  try {
    fs.writeFileSync(temporary, text, { flag: 'wx', ...(mode === undefined ? {} : { mode }) });
    if (mode !== undefined) fs.chmodSync(temporary, mode);
    if (beforeCommit) beforeCommit();
    if (!exclusive) {
      fs.renameSync(temporary, target);
      return;
    }
    try {
      fs.linkSync(temporary, target);
    } catch (error) {
      if (!NO_HARD_LINKS.has(error?.code)) throw error;
      if (fs.lstatSync(target, { throwIfNoEntry: false })) throw Object.assign(fileExists('EEXIST'), { message: `file exists: ${target}` });
      fs.renameSync(temporary, target);
    }
  } finally {
    fs.rmSync(temporary, { force: true });
  }
}
