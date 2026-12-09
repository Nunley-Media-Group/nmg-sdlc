#!/usr/bin/env node
/**
 * The root `REVIEW.md` (#752, #787): the review-only rules Claude Code's `/code-review` and GitHub Code Review read, and
 * that the verify stage's review lenses follow. `references/review-md-template.md` is stack-agnostic and still holds
 * hydrate markers; a project's file is hydrated from its own evidence (`references/review-md-hydration.md`) and must
 * pass `check` before anything is written. A project's own file is never overwritten: `ensure` writes only an absent
 * file or an unedited earlier template (with --replace-stock), and `patch` adds the missing managed rules only.
 *
 * Usage: node scripts/sdlc-review-md.mjs detect [--root <dir>]
 *        node scripts/sdlc-review-md.mjs check --file <path>
 *        node scripts/sdlc-review-md.mjs ensure --from <path> [--root <dir>] [--replace-stock]
 *        node scripts/sdlc-review-md.mjs patch --from <path> [--root <dir>]
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { isCliEntry } from './plugin-controller-path.mjs';

export const REVIEW_MD = 'REVIEW.md';
export const TEMPLATE_PATH = fileURLToPath(new URL('../references/review-md-template.md', import.meta.url));
/** The sections a hydrated file must keep, in the documented structure (#787 AC12). */
export const REQUIRED_SECTIONS = Object.freeze(['What Important means', 'Cap the nits', 'Do not report', 'Always check']);
/** The managed rules: each carries a stable `<!-- nmg-sdlc:rule <id> -->` marker that `detect` and `patch` read. */
export const MANAGED_RULES = Object.freeze(['every-instance', 'evidence']);
export const MAX_REVIEW_MD_BYTES = 150000;
export const MAX_REVIEW_MD_LINKS = 64;
/** sha256 of each earlier plugin template an unedited project file may still hold; `detect` reports those as `stock`. */
export const SUPERSEDED_REVIEW_MD_TEMPLATES = Object.freeze([
  '961a9c1bcd3310d6ddca255fb95289bd4aeb91912938c2d3b057a2d7d516adf6', // the template shipped in 4.59.0 (#752)
]);
const HYDRATE_MARKER = /<!--\s*nmg-sdlc:hydrate\b/;
const SUPERSEDED_LINE = /plus N similar/;
const LINK = /https?:\/\//g;
const ruleMarker = (id) => new RegExp(`<!--\\s*nmg-sdlc:rule ${id}\\s*-->`);
const sectionHeading = (name) => new RegExp(`^##\\s+${name}`, 'm');
/** Hashes text with its line endings normalized, so a file checked out with CRLF matches the LF template it equals. */
const textDigest = (text) => createHash('sha256').update(String(text).replace(/\r\n/g, '\n')).digest('hex');
/** The options each subcommand accepts; any other option is a usage error. */
const COMMAND_OPTIONS = Object.freeze({ detect: ['root'], check: ['file'], ensure: ['from', 'root', 'replace-stock'], patch: ['from', 'root'] });

/**
 * The indexes of the lines that hold the superseded "plus N similar" sentence. A sentence that wraps keeps going on the
 * following lines until one ends it, so a wrapped template line such as `... instead of listing` / `repeats.` is one
 * superseded sentence, never a kept line and a dangling fragment.
 */
export function supersededLineIndexes(lines) {
  const indexes = new Set();
  lines.forEach((line, index) => {
    const match = SUPERSEDED_LINE.exec(line);
    if (!match) return;
    indexes.add(index);
    if (/[.!?]/.test(line.slice(match.index))) return;
    for (let next = index + 1; next < lines.length; next += 1) {
      if (!lines[next].trim() || /^\s*(?:#|[-*]\s|\d+\.\s|<!--)/.test(lines[next])) break;
      indexes.add(next);
      if (/[.!?]/.test(lines[next])) break;
    }
  });
  return indexes;
}

/** Replaces `target` through a new temporary file and a rename, so a link swapped in at `target` is replaced, not followed. */
function replaceFile(target, text) {
  const temporary = path.join(path.dirname(target), `.${path.basename(target)}.${process.pid}.${Date.now()}.tmp`);
  try {
    fs.writeFileSync(temporary, text, { flag: 'wx' });
    fs.renameSync(temporary, target);
  } catch (error) {
    fs.rmSync(temporary, { force: true });
    throw error;
  }
}

/** A refusal names a stable reason code; nothing is written when one is raised. */
export class ReviewMdRefusal extends Error {
  constructor(reasonCode, detail = {}) {
    super(reasonCode);
    this.name = 'ReviewMdRefusal';
    this.reasonCode = reasonCode;
    this.detail = detail;
  }
}

/**
 * The first reason a file must not be written, or null when it may be (#787 FR6). A hydrated file must also keep the
 * required sections; an additive patch of the project's own file is not required to, since it only adds rules.
 */
export function reviewMdDefect(text, { sections = true } = {}) {
  if (HYDRATE_MARKER.test(text)) return { reasonCode: 'review_md_placeholder', detail: { message: 'a hydrate marker is left: fill it from the project\'s own files' } };
  const missing = sections ? REQUIRED_SECTIONS.filter((name) => !sectionHeading(name).test(text)) : [];
  if (missing.length) return { reasonCode: 'review_md_sections_missing', detail: { missing } };
  const bytes = Buffer.byteLength(text, 'utf8');
  if (bytes > MAX_REVIEW_MD_BYTES) return { reasonCode: 'review_md_too_large', detail: { bytes, limit: MAX_REVIEW_MD_BYTES } };
  const links = (text.match(LINK) ?? []).length;
  if (links > MAX_REVIEW_MD_LINKS) return { reasonCode: 'review_md_too_many_links', detail: { links, limit: MAX_REVIEW_MD_LINKS } };
  return null;
}

/** Reads a candidate file and refuses it unless it is a regular file that passes every check `options` asks for. */
export function readChecked(file, options = {}) {
  let stat;
  try { stat = fs.lstatSync(file); } catch (error) { throw new ReviewMdRefusal('review_md_unreadable', { file, message: error.code ?? error.message }); }
  if (!stat.isFile() || stat.isSymbolicLink()) throw new ReviewMdRefusal('review_md_unreadable', { file, message: 'not a regular file' });
  const text = fs.readFileSync(file, 'utf8');
  const defect = reviewMdDefect(text, options);
  if (defect) throw new ReviewMdRefusal(defect.reasonCode, defect.detail);
  return text;
}

/**
 * `{ path, status, missingRules, supersededLines }`: `absent` when the root holds no `REVIEW.md`; `stock` when it is
 * byte-equal to the current template or a superseded one; otherwise `customized`, with the managed rules it lacks and
 * the superseded lines it still holds. A link or other non-regular file is `customized` and never written.
 */
export function detectReviewMd(root) {
  const target = path.join(root, REVIEW_MD);
  let stat;
  try { stat = fs.lstatSync(target); } catch (error) {
    if (error?.code === 'ENOENT') return { path: REVIEW_MD, status: 'absent' };
    throw error;
  }
  if (!stat.isFile() || stat.isSymbolicLink()) {
    return { path: REVIEW_MD, status: 'customized', missingRules: [...MANAGED_RULES], supersededLines: [], unsafe: true };
  }
  const text = fs.readFileSync(target, 'utf8');
  const digest = textDigest(text);
  if (digest === textDigest(fs.readFileSync(TEMPLATE_PATH, 'utf8')) || SUPERSEDED_REVIEW_MD_TEMPLATES.includes(digest)) {
    return { path: REVIEW_MD, status: 'stock' };
  }
  const lines = text.split(/\r?\n/);
  const superseded = supersededLineIndexes(lines);
  return {
    path: REVIEW_MD,
    status: 'customized',
    missingRules: MANAGED_RULES.filter((id) => !ruleMarker(id).test(text)),
    supersededLines: lines.filter((_, index) => superseded.has(index)),
  };
}

/**
 * Writes a checked, hydrated file as `<root>/REVIEW.md` when that file is absent. A stock file (an unedited earlier
 * template) is replaced only with `replaceStock`. A customized file is never written here. Returns `{ path, status }`
 * with status `created`, `replaced`, `stock` (not replaced) or `present` (the project's own file, left as it is).
 */
export function ensureReviewMd(root, { from, replaceStock = false } = {}) {
  const text = readChecked(from);
  const target = path.join(root, REVIEW_MD);
  const state = detectReviewMd(root);
  if (state.unsafe) throw new ReviewMdRefusal('review_md_unreadable', { file: target, message: 'not a regular file' });
  if (state.status === 'absent') {
    try {
      fs.writeFileSync(target, text, { flag: 'wx' });
    } catch (error) {
      // A file that appeared since `detect` is the project's own: nothing is written.
      if (error?.code === 'EEXIST') return { path: REVIEW_MD, status: 'present' };
      throw error;
    }
    return { path: REVIEW_MD, status: 'created' };
  }
  if (state.status === 'stock' && replaceStock) {
    replaceFile(target, text);
    return { path: REVIEW_MD, status: 'replaced' };
  }
  return { path: REVIEW_MD, status: state.status === 'stock' ? 'stock' : 'present' };
}

/**
 * The project lines a proposal does not keep: every non-blank line that is not part of the superseded sentence must
 * appear in the proposal, as often as it does in the file and in the same order, so a proposal that drops one of two
 * identical lines or moves a line to another section is not additive.
 */
function droppedLines(current, proposed) {
  const lines = current.split(/\r?\n/);
  const superseded = supersededLineIndexes(lines);
  const offered = proposed.split(/\r?\n/);
  const dropped = [];
  let cursor = 0;
  lines.forEach((line, index) => {
    if (!line.trim() || superseded.has(index)) return;
    const found = offered.indexOf(line, cursor);
    if (found === -1) dropped.push(line);
    else cursor = found + 1;
  });
  return dropped;
}

/**
 * Writes an approved additive edit of a customized `REVIEW.md`. The proposal must add every managed rule the file
 * lacks, must still hold the superseded sentence nowhere, and must keep every original line that is not superseded,
 * in order; otherwise nothing is written and the refusal names the first problem.
 */
export function patchReviewMd(root, { from } = {}) {
  const proposed = readChecked(from, { sections: false });
  const target = path.join(root, REVIEW_MD);
  const state = detectReviewMd(root);
  if (state.unsafe) throw new ReviewMdRefusal('review_md_unreadable', { file: target, message: 'not a regular file' });
  if (state.status !== 'customized') throw new ReviewMdRefusal('review_md_not_customized', { status: state.status });
  const current = fs.readFileSync(target, 'utf8');
  const dropped = droppedLines(current, proposed);
  if (dropped.length) throw new ReviewMdRefusal('review_md_patch_drops_line', { lines: dropped });
  if (SUPERSEDED_LINE.test(proposed)) throw new ReviewMdRefusal('review_md_superseded_line_kept', {});
  const notAdded = state.missingRules.filter((id) => !ruleMarker(id).test(proposed));
  if (notAdded.length) throw new ReviewMdRefusal('review_md_rules_missing', { rules: notAdded });
  replaceFile(target, proposed);
  return { path: REVIEW_MD, status: 'patched', added: state.missingRules };
}

function usage(stderr) {
  stderr.write('Usage: node scripts/sdlc-review-md.mjs detect [--root <dir>] | check --file <path> | ensure --from <path> [--root <dir>] [--replace-stock] | patch --from <path> [--root <dir>]\n');
  return 2;
}

export function runCli(argv, { stdout = process.stdout, stderr = process.stderr } = {}) {
  let values;
  let positionals;
  try {
    ({ values, positionals } = parseArgs({
      args: argv,
      options: {
        root: { type: 'string' },
        file: { type: 'string' },
        from: { type: 'string' },
        'replace-stock': { type: 'boolean' },
      },
      allowPositionals: true,
      strict: true,
    }));
  } catch {
    return usage(stderr);
  }
  const [command] = positionals;
  if (positionals.length !== 1 || !Object.hasOwn(COMMAND_OPTIONS, command)) return usage(stderr);
  // An option another subcommand takes is a usage error here, never silently ignored.
  if (Object.keys(values).some((name) => !COMMAND_OPTIONS[command].includes(name))) return usage(stderr);
  const root = path.resolve(values.root ?? '.');
  try {
    if (command === 'check') {
      if (!values.file) return usage(stderr);
      readChecked(path.resolve(values.file));
      stdout.write(`${JSON.stringify({ ok: true, file: values.file })}\n`);
      return 0;
    }
    if (command !== 'detect' && !values.from) return usage(stderr);
    const from = values.from ? path.resolve(values.from) : undefined;
    const result = command === 'detect' ? detectReviewMd(root)
      : command === 'ensure' ? ensureReviewMd(root, { from, replaceStock: values['replace-stock'] === true })
        : patchReviewMd(root, { from });
    stdout.write(`${JSON.stringify({ ok: true, ...result })}\n`);
    return 0;
  } catch (error) {
    if (error instanceof ReviewMdRefusal) {
      stderr.write(`${JSON.stringify({ ok: false, reasonCode: error.reasonCode, ...error.detail })}\n`);
      return 1;
    }
    stderr.write(`${JSON.stringify({ ok: false, reasonCode: 'review_md_unwritable', message: String(error?.message ?? error) })}\n`);
    return 1;
  }
}

if (isCliEntry(import.meta.url)) process.exitCode = runCli(process.argv.slice(2));
