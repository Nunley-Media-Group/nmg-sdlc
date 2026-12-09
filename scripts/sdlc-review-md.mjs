#!/usr/bin/env node
/**
 * The root `REVIEW.md` (#752, #787): the review-only rules Claude Code's `/code-review` and GitHub Code Review read, and
 * that the verify stage's review lenses follow. `references/review-md-template.md` is stack-agnostic and still holds
 * hydrate markers; a project's file is hydrated from its own evidence (`references/review-md-hydration.md`) and must
 * pass `check` before anything is written. A project's own file is never overwritten: `ensure` writes only an absent
 * file or an unedited earlier template (with --replace-stock), and `patch` builds the only edit it makes to a project's
 * own file itself: it removes each exact superseded text and inserts each missing managed rule from the template.
 *
 * Usage: node scripts/sdlc-review-md.mjs detect [--root <dir>]
 *        node scripts/sdlc-review-md.mjs check --file <path>
 *        node scripts/sdlc-review-md.mjs ensure --from <path> [--root <dir>] [--replace-stock]
 *        node scripts/sdlc-review-md.mjs patch --dry-run [--out <path>] [--root <dir>]
 *        node scripts/sdlc-review-md.mjs patch [--from <path>] [--root <dir>]
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { isCliEntry } from './plugin-controller-path.mjs';
import { writeFileSafely } from './sdlc-safe-write.mjs';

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
const COMMAND_OPTIONS = Object.freeze({ detect: ['root'], check: ['file'], ensure: ['from', 'root', 'replace-stock'], patch: ['from', 'root', 'dry-run', 'out'] });

/**
 * Text with every run of whitespace, line breaks included, collapsed to one space: the form in which a superseded text
 * is compared, so wrapping, indentation and CRLF line endings never decide whether a file holds it.
 */
export function normalizeText(text) {
  return String(text).replace(/\s+/g, ' ').trim();
}

/** The superseded texts a normalized file holds, once each, in the order of SUPERSEDED_TEXTS. */
function supersededTextsIn(normalized) {
  return SUPERSEDED_TEXTS.filter((superseded) => normalized.includes(superseded));
}

const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Matches a superseded text in the original, its words separated by any run of whitespace, line breaks included. */
const supersededPattern = (superseded) => new RegExp(superseded.split(' ').map(escapeRegExp).join('\\s+'), 'g');

/**
 * The span of `text` a superseded match removes: the match itself and the spaces that separated it from what it leaves,
 * so no space is left at a line end and no blank line is left where the match filled whole lines. A list item that held
 * only the match is removed whole, marker and all, so no empty item is left. Nothing else.
 */
function removalSpan(text, start, end) {
  const blank = (char) => char === ' ' || char === '\t';
  let before = start;
  while (before > 0 && blank(text[before - 1])) before -= 1;
  let after = end;
  while (after < text.length && blank(text[after])) after += 1;
  const lineBegin = text.lastIndexOf('\n', before - 1) + 1;
  // Only blanks and a list marker (`-`, `*`, `+`, `1.` or `1)`) before the match: the match starts the line's content.
  const lineStart = /^[ \t]*(?:(?:[-*+]|\d+[.)])[ \t]+)?$/.test(text.slice(lineBegin, start));
  const lineEnd = after === text.length || text[after] === '\n' || text[after] === '\r';
  if (lineStart && lineEnd) {
    const eol = text.startsWith('\r\n', after) ? 2 : text[after] === '\n' ? 1 : 0;
    return [lineBegin, after + eol];
  }
  if (lineStart) return [start, after];
  return lineEnd ? [before, after] : [start, after];
}

/** Each managed rule block of the template, verbatim: its marker line through the line before the next blank line. */
export function templateRules(template = fs.readFileSync(TEMPLATE_PATH, 'utf8')) {
  const text = template.replace(/\r\n/g, '\n');
  return Object.fromEntries(MANAGED_RULES.map((id) => {
    const match = new RegExp(`^<!--\\s*nmg-sdlc:rule ${id}\\s*-->\\n(?:.+\\n?)*`, 'm').exec(text);
    if (!match) throw new ReviewMdRefusal('review_md_template_rule_missing', { rule: id });
    return [id, match[0].replace(/\n$/, '')];
  }));
}

/**
 * The only edit `patch` makes to a project's own file (#787 AC14), built from that file alone, never from a proposal:
 * every exact match of a superseded text is removed with the spaces that separated it (`removalSpan`), and every
 * managed rule the file lacks is inserted, verbatim from the template, right after the first `## Always check` heading,
 * or after a new `## Always check` heading appended at the end when the file has none. The file's own line ending is
 * used for what is inserted. Every other byte is kept, in order. Returns `{ text, added, removed }`.
 */
export function buildReviewMdPatch(current, rules = templateRules()) {
  const eol = current.includes('\r\n') ? '\r\n' : '\n';
  const removed = [];
  let text = current;
  for (const superseded of SUPERSEDED_TEXTS) {
    const pattern = supersededPattern(superseded);
    const spans = [...text.matchAll(pattern)].map((match) => removalSpan(text, match.index, match.index + match[0].length));
    if (spans.length) removed.push(superseded);
    for (const [from, to] of spans.reverse()) text = text.slice(0, from) + text.slice(to);
  }
  const added = MANAGED_RULES.filter((id) => !ruleMarker(id).test(text));
  if (added.length) {
    const blocks = added.map((id) => rules[id].split('\n').join(eol));
    const heading = /^##[ \t]+Always check\b[^\r\n]*/m.exec(text);
    if (heading) {
      const at = heading.index + heading[0].length;
      const lineEnd = text.startsWith('\r\n', at) ? 2 : text[at] === '\n' ? 1 : 0;
      const insert = `${lineEnd ? '' : eol}${blocks.map((block) => `${eol}${block}${eol}`).join('')}`;
      text = text.slice(0, at + lineEnd) + insert + text.slice(at + lineEnd);
    } else {
      const ending = text.length && !text.endsWith('\n') ? eol : '';
      text = `${text}${ending}${text.length ? eol : ''}## Always check${eol}${blocks.map((block) => `${eol}${block}${eol}`).join('')}`;
    }
  }
  return { text, added, removed };
}

/**
 * A unified diff of two texts by line (Myers), with three lines of context, for the upgrade plan. Lines are compared
 * with their line ending, so an added or removed final newline shows as a change, marked `\ No newline at end of file`
 * as `diff` marks it; an empty text has no lines.
 */
export function unifiedDiff(before, after, name = REVIEW_MD) {
  const linesOf = (text) => text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
  const a = linesOf(before);
  const b = linesOf(after);
  const max = a.length + b.length;
  const trace = [];
  const v = new Map([[1, 0]]);
  outer: for (let d = 0; d <= max; d += 1) {
    trace.push(new Map(v));
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v.get(k - 1) < v.get(k + 1)) ? v.get(k + 1) : v.get(k - 1) + 1;
      let y = x - k;
      while (x < a.length && y < b.length && a[x] === b[y]) { x += 1; y += 1; }
      v.set(k, x);
      if (x >= a.length && y >= b.length) break outer;
    }
  }
  const ops = [];
  let x = a.length;
  let y = b.length;
  for (let d = trace.length - 1; d >= 0 && (x > 0 || y > 0); d -= 1) {
    const vd = trace[d];
    const k = x - y;
    const prevK = k === -d || (k !== d && vd.get(k - 1) < vd.get(k + 1)) ? k + 1 : k - 1;
    const prevX = vd.get(prevK) ?? 0;
    const prevY = prevX - prevK;
    while (x > prevX && y > prevY) { ops.unshift([' ', a[x - 1]]); x -= 1; y -= 1; }
    if (d > 0) { if (x === prevX) { ops.unshift(['+', b[y - 1]]); y -= 1; } else { ops.unshift(['-', a[x - 1]]); x -= 1; } }
  }
  if (!ops.some(([kind]) => kind !== ' ')) return '';
  const out = [`--- a/${name}`, `+++ b/${name}`];
  let index = 0;
  while (index < ops.length) {
    const change = ops.findIndex(([kind], at) => at >= index && kind !== ' ');
    if (change < 0) break;
    const hunkStart = Math.max(index, change - 3);
    let hunkEnd = change;
    while (hunkEnd < ops.length) {
      const next = ops.findIndex(([kind], at) => at > hunkEnd && kind !== ' ');
      if (next < 0 || next - hunkEnd > 6) break;
      hunkEnd = next;
    }
    hunkEnd = Math.min(ops.length, hunkEnd + 4);
    const before_ = ops.slice(0, hunkStart);
    const hunk = ops.slice(hunkStart, hunkEnd);
    const oldCount = hunk.filter(([kind]) => kind !== '+').length;
    const newCount = hunk.filter(([kind]) => kind !== '-').length;
    // A side with no line in the hunk starts at the line before it, as `diff` writes it (`-0,0` for an empty file).
    const oldStart = before_.filter(([kind]) => kind !== '+').length + (oldCount ? 1 : 0);
    const newStart = before_.filter(([kind]) => kind !== '-').length + (newCount ? 1 : 0);
    out.push(`@@ -${oldStart},${oldCount} +${newStart},${newCount} @@`);
    for (const [kind, line] of hunk) {
      out.push(`${kind}${line.replace(/\r?\n$/, '').replace(/\r$/, '')}`);
      if (!line.endsWith('\n')) out.push('\\ No newline at end of file');
    }
    index = hunkEnd;
  }
  return `${out.join('\n')}\n`;
}

/**
 * The limit a project's own file is already over, as a refusal reason, or null. Such a file cannot receive the managed
 * rules, since the patch keeps all of it, so upgrade reports this reason instead of proposing a patch.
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
 * required sections and every managed rule (MANAGED_RULES); a patched project file is not required to keep the
 * sections, since the patch only adds the rules to it.
 */
export function reviewMdDefect(text, { sections = true } = {}) {
  if (HYDRATE_MARKER.test(text)) return { reasonCode: 'review_md_placeholder', detail: { message: 'a hydrate marker is left: fill it from the project\'s own files' } };
  const missing = sections ? REQUIRED_SECTIONS.filter((name) => !sectionHeading(name).test(text)) : [];
  if (missing.length) return { reasonCode: 'review_md_sections_missing', detail: { missing } };
  const rules = MANAGED_RULES.filter((id) => !ruleMarker(id).test(text));
  if (rules.length) return { reasonCode: 'review_md_rules_missing', detail: { rules } };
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
      writeFileSafely(target, text, { exclusive: true, createParent: false });
    } catch (error) {
      // A file that appeared since `detect` is the project's own: nothing is written.
      if (error?.code === 'EEXIST') return { path: REVIEW_MD, status: 'present' };
      throw error;
    }
    return { path: REVIEW_MD, status: 'created' };
  }
  if (state.status === 'stock' && replaceStock) {
    writeFileSafely(target, text, { createParent: false });
    return { path: REVIEW_MD, status: 'replaced' };
  }
  return { path: REVIEW_MD, status: state.status === 'stock' ? 'stock' : 'present' };
}

/**
 * The additive edit of a customized `REVIEW.md` (#787 AC14). `patch` never reads a proposed text to write: it builds the
 * edit itself (`buildReviewMdPatch`). With `dryRun` it writes nothing to the project, returns the built text and its
 * unified diff for the plan, and writes the built text to `out` when given. Otherwise it writes the built text; with
 * `from` (the dry run's `out`, as the plan approved it) it writes only when the built text is still byte-equal to it,
 * and refuses with `review_md_patch_stale` when the file changed since the plan. An original already over a size or
 * link limit is refused as `review_md_original_over_limit`, naming the limit. Returns `{ path, status, added,
 * removed }`, with status `proposed` (dry run), `patched` or `unchanged` (nothing to add or remove).
 */
export function patchReviewMd(root, { from, dryRun = false, out } = {}) {
  const target = path.join(root, REVIEW_MD);
  const state = detectReviewMd(root);
  if (state.unsafe) throw new ReviewMdRefusal('review_md_unreadable', { file: target, message: 'not a regular file' });
  if (state.status !== 'customized') throw new ReviewMdRefusal('review_md_not_customized', { status: state.status });
  if (state.overLimit) throw new ReviewMdRefusal(state.overLimit.reasonCode, state.overLimit.detail);
  const current = fs.readFileSync(target, 'utf8');
  const { text, added, removed } = buildReviewMdPatch(current);
  const defect = reviewMdDefect(text, { sections: false });
  if (defect) throw new ReviewMdRefusal(defect.reasonCode, defect.detail);
  if (dryRun) {
    // The plans directory may not exist yet, and a link at `out` is refused rather than followed.
    if (out) writeFileSafely(out, text);
    return { path: REVIEW_MD, status: 'proposed', added, removed, diff: unifiedDiff(current, text), ...(out ? { out } : { text }) };
  }
  if (from !== undefined) {
    let stat;
    try { stat = fs.lstatSync(from); } catch (error) { throw new ReviewMdRefusal('review_md_unreadable', { file: from, message: error.code ?? error.message }); }
    if (!stat.isFile() || stat.isSymbolicLink()) throw new ReviewMdRefusal('review_md_unreadable', { file: from, message: 'not a regular file' });
    if (fs.readFileSync(from, 'utf8') !== text) throw new ReviewMdRefusal('review_md_patch_stale', { message: 'REVIEW.md changed since the approved plan, or the file is not the patch built from it: run patch --dry-run again' });
  }
  if (text === current) return { path: REVIEW_MD, status: 'unchanged', added, removed };
  writeFileSafely(target, text, { createParent: false });
  return { path: REVIEW_MD, status: 'patched', added, removed };
}

function usage(stderr) {
  stderr.write('Usage: node scripts/sdlc-review-md.mjs detect [--root <dir>] | check --file <path> | ensure --from <path> [--root <dir>] [--replace-stock] | patch [--dry-run [--out <path>]] [--from <path>] [--root <dir>]\n');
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
        'dry-run': { type: 'boolean' },
        out: { type: 'string' },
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
    if (command === 'ensure' && !values.from) return usage(stderr);
    // A dry run writes no project file, so it takes no approved file; --out belongs to the dry run alone.
    if (command === 'patch' && (values['dry-run'] ? values.from !== undefined : values.out !== undefined)) return usage(stderr);
    const from = values.from ? path.resolve(values.from) : undefined;
    const result = command === 'detect' ? detectReviewMd(root)
      : command === 'ensure' ? ensureReviewMd(root, { from, replaceStock: values['replace-stock'] === true })
        : patchReviewMd(root, { from, dryRun: values['dry-run'] === true, out: values.out ? path.resolve(values.out) : undefined });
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
