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
/**
 * The exact texts earlier plugin templates shipped that a project file must no longer hold, in normalized form
 * (`normalizeText`). Only an exact match counts: a project's own wording is its own, and is never removed.
 */
export const SUPERSEDED_TEXTS = Object.freeze([
  'Say "plus N similar" instead of listing repeats.', // the 4.59.0 template (#752), wrapped there over two lines
]);
const LINK = /https?:\/\//g;
const ruleMarker = (id) => new RegExp(`<!--\\s*nmg-sdlc:rule ${id}\\s*-->`);
const sectionHeading = (name) => new RegExp(`^##\\s+${name}`, 'm');
/** Hashes text with its line endings normalized, so a file checked out with CRLF matches the LF template it equals. */
const textDigest = (text) => createHash('sha256').update(String(text).replace(/\r\n/g, '\n')).digest('hex');
/** The options each subcommand accepts; any other option is a usage error. */
const COMMAND_OPTIONS = Object.freeze({ detect: ['root'], check: ['file'], ensure: ['from', 'root', 'replace-stock'], patch: ['from', 'root'] });

/**
 * Text with every run of whitespace, line breaks included, collapsed to one space: the form in which a project file and a
 * proposal are compared, so wrapping, indentation and CRLF line endings never decide what a file holds.
 */
export function normalizeText(text) {
  return String(text).replace(/\s+/g, ' ').trim();
}

/** The superseded texts a normalized file holds, once each, in the order of SUPERSEDED_TEXTS. */
function supersededTextsIn(normalized) {
  return SUPERSEDED_TEXTS.filter((superseded) => normalized.includes(superseded));
}

/**
 * The project text a proposal does not keep (#787 FR7). Both sides are normalized; every exact match of a superseded
 * text is removed from the original; the words left must then appear in the proposal unchanged, in order and as often
 * as they do in the original. Nothing is parsed into sentences or lines, so a wrapped sentence, a period inside a name
 * such as REVIEW.md or e.g., or a sentence that starts on an earlier line cannot move the boundary. Returns the
 * original words from the first one the proposal does not keep (at most twelve), or [] when every word is
 * kept.
 */
export function droppedText(current, proposed) {
  let kept = normalizeText(current);
  for (const superseded of SUPERSEDED_TEXTS) kept = kept.split(superseded).join(' ');
  const words = kept.split(' ').filter(Boolean);
  const offered = normalizeText(proposed).split(' ').filter(Boolean);
  let cursor = 0;
  for (let index = 0; index < words.length; index += 1) {
    while (cursor < offered.length && offered[cursor] !== words[index]) cursor += 1;
    if (cursor === offered.length) return [words.slice(index, index + 12).join(' ')];
    cursor += 1;
  }
  return [];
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

/**
 * The limit a project's own file is already over, as a refusal reason, or null. Such a file cannot receive the managed
 * rules, since an additive edit keeps all of it, so upgrade reports this reason instead of proposing a patch.
 */
function originalOverLimit(text) {
  const bytes = Buffer.byteLength(text, 'utf8');
  if (bytes > MAX_REVIEW_MD_BYTES) return { reasonCode: 'review_md_original_over_limit', detail: { limitExceeded: 'review_md_too_large', bytes, limit: MAX_REVIEW_MD_BYTES } };
  const links = (text.match(LINK) ?? []).length;
  if (links > MAX_REVIEW_MD_LINKS) return { reasonCode: 'review_md_original_over_limit', detail: { limitExceeded: 'review_md_too_many_links', links, limit: MAX_REVIEW_MD_LINKS } };
  return null;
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
 * the superseded texts (SUPERSEDED_TEXTS, in normalized form) it still holds as `supersededLines`. A customized file
 * already over a size or link limit also carries `overLimit`, the reason `patch` refuses it. A link or other non-regular file is `customized` and never written.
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
  const overLimit = originalOverLimit(text);
  return {
    path: REVIEW_MD,
    status: 'customized',
    missingRules: MANAGED_RULES.filter((id) => !ruleMarker(id).test(text)),
    supersededLines: supersededTextsIn(normalizeText(text)),
    ...(overLimit ? { overLimit } : {}),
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
 * Writes an approved additive edit of a customized `REVIEW.md`. The proposal must add every managed rule the file
 * lacks, must hold no superseded text, and must keep all the original text that is not superseded, in order
 * (`droppedText`); otherwise nothing is written and the refusal names the first problem. An original already over a
 * size or link limit is refused as `review_md_original_over_limit`, naming the limit, before the proposal is read.
 */
export function patchReviewMd(root, { from } = {}) {
  const target = path.join(root, REVIEW_MD);
  const state = detectReviewMd(root);
  if (state.unsafe) throw new ReviewMdRefusal('review_md_unreadable', { file: target, message: 'not a regular file' });
  if (state.status !== 'customized') throw new ReviewMdRefusal('review_md_not_customized', { status: state.status });
  if (state.overLimit) throw new ReviewMdRefusal(state.overLimit.reasonCode, state.overLimit.detail);
  const proposed = readChecked(from, { sections: false });
  const current = fs.readFileSync(target, 'utf8');
  const dropped = droppedText(current, proposed);
  if (dropped.length) throw new ReviewMdRefusal('review_md_patch_drops_line', { lines: dropped });
  const kept = supersededTextsIn(normalizeText(proposed));
  if (kept.length) throw new ReviewMdRefusal('review_md_superseded_line_kept', { texts: kept });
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
