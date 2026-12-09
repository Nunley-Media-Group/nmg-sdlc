#!/usr/bin/env node
/**
 * The root `REVIEW.md` (#752, #787): the review-only rules Claude Code's `/code-review` and GitHub Code Review read, and
 * that the verify stage's review lenses follow. `references/review-md-template.md` is stack-agnostic and still holds
 * hydrate markers; a project's file is hydrated from its own evidence (`references/review-md-hydration.md`) and must
 * pass `check` before anything is written. A project's own file is never written: `ensure` writes only an absent file
 * or an unedited earlier template (with --replace-stock), and for a customized file `detect` lists suggestions (each
 * missing managed rule with its exact template text, each superseded sentence with its line) for the person to apply.
 *
 * Usage: node scripts/sdlc-review-md.mjs detect [--root <dir>]
 *        node scripts/sdlc-review-md.mjs check --file <path>
 *        node scripts/sdlc-review-md.mjs ensure --from <path> [--root <dir>] [--replace-stock]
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
/** The managed rules: each carries a stable `<!-- nmg-sdlc:rule <id> -->` marker that `check` and `detect` read. */
export const MANAGED_RULES = Object.freeze(['every-instance', 'evidence']);
export const MAX_REVIEW_MD_BYTES = 150000;
export const MAX_REVIEW_MD_LINKS = 64;
/** sha256 of each earlier plugin template an unedited project file may still hold; `detect` reports those as `stock`. */
export const SUPERSEDED_REVIEW_MD_TEMPLATES = Object.freeze([
  '961a9c1bcd3310d6ddca255fb95289bd4aeb91912938c2d3b057a2d7d516adf6', // the template shipped in 4.59.0 (#752)
]);
/**
 * The sentences earlier plugin templates shipped that a project file should no longer hold, each with its words
 * separated by single spaces. A file holds one when its words appear in order separated by any whitespace, line breaks
 * included, so a wrapped sentence still counts. Only an exact match counts: a project's own wording is its own.
 */
export const SUPERSEDED_TEXTS = Object.freeze([
  'Say "plus N similar" instead of listing repeats.', // the 4.59.0 template (#752), wrapped there over two lines
]);
const HYDRATE_MARKER = /<!--\s*nmg-sdlc:hydrate\b/;
const LINK = /https?:\/\//g;
const ruleMarker = (id) => new RegExp(`<!--\\s*nmg-sdlc:rule ${id}\\s*-->`);
const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** A required section's heading, matched without regard to case (`## Always Check` is `## Always check`). */
const sectionHeading = (name) => new RegExp(`^##[ \\t]+${escapeRegExp(name)}`, 'im');
/** Matches a superseded sentence, its words separated by any run of whitespace, line breaks included. */
const supersededPattern = (sentence) => new RegExp(sentence.split(' ').map(escapeRegExp).join('\\s+'), 'g');
/** Hashes text with its line endings normalized, so a file checked out with CRLF matches the LF template it equals. */
const textDigest = (text) => createHash('sha256').update(String(text).replace(/\r\n/g, '\n')).digest('hex');
/** The options each subcommand accepts; any other option is a usage error. */
const COMMAND_OPTIONS = Object.freeze({ detect: ['root'], check: ['file'], ensure: ['from', 'root', 'replace-stock'] });

/**
 * The text with every line inside a fenced code block (``` or ~~~) blanked to spaces, so headings, rule markers and
 * sentences in an example are never read as the file's own. Offsets and line numbers stay those of the original.
 */
export function outsideFences(text) {
  let fence = null;
  return String(text).split('\n').map((line) => {
    const open = /^[ ]{0,3}(`{3,}|~{3,})/.exec(line);
    if (fence) {
      if (open && open[1][0] === fence[0] && open[1].length >= fence.length && !line.slice(open[0].length).trim()) fence = null;
      return line.replace(/[^\r]/g, ' ');
    }
    if (open) { fence = open[1]; return line.replace(/[^\r]/g, ' '); }
    return line;
  }).join('\n');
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
 * The first reason a hydrated file must not be written, or null when it may be (#787 FR6): a hydrate marker left, a
 * required section or managed rule missing outside fenced code, or a size or link limit passed.
 */
export function reviewMdDefect(text) {
  if (HYDRATE_MARKER.test(text)) return { reasonCode: 'review_md_placeholder', detail: { message: 'a hydrate marker is left: fill it from the project\'s own files' } };
  const prose = outsideFences(text);
  const missing = REQUIRED_SECTIONS.filter((name) => !sectionHeading(name).test(prose));
  if (missing.length) return { reasonCode: 'review_md_sections_missing', detail: { missing } };
  const rules = MANAGED_RULES.filter((id) => !ruleMarker(id).test(prose));
  if (rules.length) return { reasonCode: 'review_md_rules_missing', detail: { rules } };
  const bytes = Buffer.byteLength(text, 'utf8');
  if (bytes > MAX_REVIEW_MD_BYTES) return { reasonCode: 'review_md_too_large', detail: { bytes, limit: MAX_REVIEW_MD_BYTES } };
  const links = (text.match(LINK) ?? []).length;
  if (links > MAX_REVIEW_MD_LINKS) return { reasonCode: 'review_md_too_many_links', detail: { links, limit: MAX_REVIEW_MD_LINKS } };
  return null;
}

/** Reads a candidate file and refuses it unless it is a regular file that passes `reviewMdDefect`. */
export function readChecked(file) {
  let stat;
  try { stat = fs.lstatSync(file); } catch (error) { throw new ReviewMdRefusal('review_md_unreadable', { file, message: error.code ?? error.message }); }
  if (!stat.isFile() || stat.isSymbolicLink()) throw new ReviewMdRefusal('review_md_unreadable', { file, message: 'not a regular file' });
  const text = fs.readFileSync(file, 'utf8');
  const defect = reviewMdDefect(text);
  if (defect) throw new ReviewMdRefusal(defect.reasonCode, defect.detail);
  return text;
}

/**
 * The suggestions for a project's own file (#787 AC14): each managed rule it lacks, as `{ id, text }` with the rule's
 * exact template text, and each superseded sentence it holds, as `{ line, text }` with the 1-based line where it starts
 * and the text as the file has it. Fenced code is not read.
 */
export function reviewMdSuggestions(text, rules = templateRules()) {
  const prose = outsideFences(String(text));
  const supersededLines = SUPERSEDED_TEXTS.flatMap((sentence) => [...prose.matchAll(supersededPattern(sentence))]
    .map((match) => ({ line: prose.slice(0, match.index).split('\n').length, text: match[0] })))
    .sort((a, b) => a.line - b.line);
  return {
    missingRules: MANAGED_RULES.filter((id) => !ruleMarker(id).test(prose)).map((id) => ({ id, text: rules[id] })),
    supersededLines,
  };
}

/**
 * `{ path, status }`: `absent` when the root holds no `REVIEW.md`; `stock` when it is byte-equal to the current
 * template or a superseded one; otherwise `customized`, with the suggestions of `reviewMdSuggestions`. A link or other
 * non-regular file is `customized` and `unsafe`, with every rule suggested. No status leads to a write of a customized file.
 */
export function detectReviewMd(root) {
  const target = path.join(root, REVIEW_MD);
  let stat;
  try { stat = fs.lstatSync(target); } catch (error) {
    if (error?.code === 'ENOENT') return { path: REVIEW_MD, status: 'absent' };
    throw error;
  }
  if (!stat.isFile() || stat.isSymbolicLink()) {
    return { path: REVIEW_MD, status: 'customized', ...reviewMdSuggestions(''), unsafe: true };
  }
  const text = fs.readFileSync(target, 'utf8');
  const digest = textDigest(text);
  if (digest === textDigest(fs.readFileSync(TEMPLATE_PATH, 'utf8')) || SUPERSEDED_REVIEW_MD_TEMPLATES.includes(digest)) {
    return { path: REVIEW_MD, status: 'stock' };
  }
  return { path: REVIEW_MD, status: 'customized', ...reviewMdSuggestions(text) };
}

/**
 * Writes a checked, hydrated file as `<root>/REVIEW.md` when that file is absent. A stock file (an unedited earlier
 * template) is replaced only with `replaceStock`. A customized file is never written. Returns `{ path, status }`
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

function usage(stderr) {
  stderr.write('Usage: node scripts/sdlc-review-md.mjs detect [--root <dir>] | check --file <path> | ensure --from <path> [--root <dir>] [--replace-stock]\n');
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
    if (command === 'ensure' && !values.from) return usage(stderr);
    const result = command === 'detect' ? detectReviewMd(root)
      : ensureReviewMd(root, { from: path.resolve(values.from), replaceStock: values['replace-stock'] === true });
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
