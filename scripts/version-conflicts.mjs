/**
 * Merge conflicts confined to a repository's version artifacts (#767). An issue branch prepares its version only at the
 * head of the merge queue, so when the default branch moves on, a merge of it conflicts in `VERSION`, `CHANGELOG.md`
 * and the version mirrors that technical steering declares (such as `package.json`). Those conflicts take the default
 * branch's side, keep the branch's own `[Unreleased]` changelog bullets, and the version is prepared again later.
 */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { declaredVersionArtifactPaths, mergeUnreleasedEntries } from './sdlc-deliver.mjs';

const succeeded = (result) => result?.status === 0;
const text = (result) => String(result?.stdout ?? '');

/** The version string recorded in `VERSION` at `ref`, or null. */
function versionAt(cwd, run, ref) {
  const shown = run('git', ['show', `${ref}:VERSION`], { cwd });
  return succeeded(shown) ? text(shown).trim() || null : null;
}

/**
 * Whether the branch's side of conflicted mirror `file` changed nothing but its version: the merge base's content with
 * the base version replaced by the branch's version. A mirror the branch otherwise changed stays a real conflict.
 */
function versionOnlyMirror(cwd, run, file) {
  const base = run('git', ['show', `:1:${file}`], { cwd });
  const ours = run('git', ['show', `:2:${file}`], { cwd });
  if (!succeeded(base) || !succeeded(ours)) return false;
  const mergeBase = run('git', ['merge-base', 'HEAD', 'MERGE_HEAD'], { cwd });
  const from = succeeded(mergeBase) ? versionAt(cwd, run, text(mergeBase).trim()) : null;
  const to = versionAt(cwd, run, 'HEAD');
  if (text(ours) === text(base)) return true;
  return Boolean(from && to && from !== to && text(base).split(from).join(to) === text(ours));
}

/** The conflicted paths of the merge in progress. */
export function conflictedPaths(cwd, run) {
  const conflicted = run('git', ['diff', '--name-only', '--diff-filter=U'], { cwd });
  return text(conflicted).split(/\r?\n/).filter(Boolean);
}

/**
 * Resolves a merge in progress whose conflicts are all version artifacts, staging the result without committing.
 * Returns `{ resolved: true, kept }` (kept: the branch's changelog bullets added back), or `{ resolved: false }` when a
 * conflict is anything else or cannot be resolved; the caller aborts the merge then.
 */
export function resolveVersionConflicts(cwd, run, files, artifacts = declaredVersionArtifactPaths(cwd)) {
  if (!files.length || !files.every((file) => artifacts.includes(file))) return { resolved: false };
  const mirrors = files.filter((file) => file !== 'VERSION' && file !== 'CHANGELOG.md');
  if (!mirrors.every((file) => versionOnlyMirror(cwd, run, file))) return { resolved: false };
  if (!succeeded(run('git', ['checkout', '--theirs', '--', ...files], { cwd }))) return { resolved: false };
  let kept = 0;
  if (files.includes('CHANGELOG.md')) {
    const ours = run('git', ['show', ':2:CHANGELOG.md'], { cwd });
    const theirs = run('git', ['show', ':3:CHANGELOG.md'], { cwd });
    if (!succeeded(ours) || !succeeded(theirs)) return { resolved: false };
    try {
      const merged = mergeUnreleasedEntries(text(theirs), text(ours));
      writeFileSync(join(cwd, 'CHANGELOG.md'), merged.content);
      kept = merged.kept;
    } catch { return { resolved: false }; }
  }
  if (!succeeded(run('git', ['add', '--', ...files], { cwd }))) return { resolved: false };
  return { resolved: true, kept };
}

/**
 * Reverts, without publishing, the issue's version-preparation commit (`feat|fix: deliver issue #N`) when the
 * first-parent history since `baseRef` still carries it unreverted. Returns `reverted`, `none` or `failed`.
 */
export function revertPreparedVersionLocally(cwd, run, issue, baseRef) {
  const log = run('git', ['log', '--first-parent', '--format=%H%x09%s', `${baseRef}..HEAD`], { cwd });
  if (!succeeded(log)) return 'failed';
  const delivery = new RegExp(`^(?:feat|fix): deliver issue #${issue}$`);
  for (const line of text(log).split(/\r?\n/).filter(Boolean)) {
    const [sha, subject = ''] = line.split('\t');
    if (subject.startsWith('Revert "') && subject.includes(`deliver issue #${issue}"`)) return 'none';
    if (!delivery.test(subject)) continue;
    if (succeeded(run('git', ['revert', '--no-edit', sha], { cwd }))) return 'reverted';
    run('git', ['revert', '--abort'], { cwd });
    return 'failed';
  }
  return 'none';
}
