/**
 * trusted-gate.mjs
 * The /sdlc-upgrade-project `trusted-gate` item: a digest-bound detector for a project still on the old model, where
 * a green registered gate is not enough to merge, and the approved apply of a proposal that moves it to the new one.
 *
 * Detection is read-only. It reports `structure_conventions_missing` when the registered `project.structure` snippet
 * has no `## File-Size and Code-Shape Conventions` section, and `ci_only_checks` when a merge-blocking workflow (one
 * triggered by `pull_request`, `pull_request_target` or `merge_group`, and not managed by nmg-sdlc) has a `run:` step
 * that is neither setup nor a command a registered `builtin.command` validation runs. A step whose job-level `if:` or
 * own `if:` is false for every merge trigger the workflow names never runs on one, so it is not listed (#830).
 *
 * Apply refuses a stale digest or an invalid proposal before any write. It appends the approved conventions section,
 * registers the approved validations and removes exactly the approved workflow steps, or deletes a workflow whose
 * every CI-only step is approved for removal. It never touches a workflow step or file the proposal does not name. It
 * re-validates the manifest with the steering runtime and restores every original byte on failure.
 */

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { loadSteeringRuntime } from '../src/sdlc-steering-runtime.mjs';
import { isCliEntry } from './plugin-controller-path.mjs';

export const MANIFEST_PATH = 'steering/manifest.json';
export const WORKFLOWS_DIR = '.github/workflows';
export const CONVENTIONS_HEADING = '## File-Size and Code-Shape Conventions';
export const TRUSTED_GATE_FINDINGS = Object.freeze(['structure_conventions_missing', 'ci_only_checks']);
const CONVENTIONS_RE = /^## File-Size and Code-Shape Conventions[ \t]*$/m;
const MANAGED_MARKER = '# nmg-sdlc-managed:';
const MERGE_TRIGGER = /\b(pull_request_target|pull_request|merge_group)\b/g;
// A run step whose every command installs tools or dependencies, or only sets shell options, is setup, not a check.
const SETUP_COMMAND = /^(sudo\s+)?(npm\s+(ci|install)|yarn(\s+install)?|pnpm\s+(i|install)|bun\s+install|pip3?\s+install|python3?\s+-m\s+pip\s+install|poetry\s+install|bundle\s+install|go\s+mod\s+download|cargo\s+fetch|apt-get|brew\s+install|corepack|set\s+-[a-z]+(\s+\w+)?$)/;
const PROPOSAL_KEYS = ['conventions', 'validations', 'removeSteps', 'deleteWorkflows'];

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const abs = (root, rel) => path.join(path.resolve(root), ...rel.split('/'));
const failure = (reasonCode, message) => ({ ok: false, reasonCode, message });

/** The file's bytes, or null when it is absent, a symlink or not a regular file. */
function readBytes(root, rel) {
  try {
    const stat = fs.lstatSync(abs(root, rel));
    return stat.isFile() ? fs.readFileSync(abs(root, rel)) : null;
  } catch {
    return null;
  }
}

/** The `.yml` and `.yaml` workflow files, sorted, as repository-relative paths. */
function workflowFiles(root) {
  let entries = [];
  try { entries = fs.readdirSync(abs(root, WORKFLOWS_DIR)); } catch { /* no workflows */ }
  return entries.filter((name) => /\.ya?ml$/.test(name)).sort().map((name) => `${WORKFLOWS_DIR}/${name}`)
    .filter((rel) => readBytes(root, rel) !== null);
}

/** The triggers that gate a merge among those the workflow's `on:` block names. */
function mergeTriggers(lines) {
  const start = lines.findIndex((line) => /^["']?on["']?\s*:/.test(line));
  if (start < 0) return [];
  const end = lines.findIndex((line, index) => index > start && /^[^\s#]/.test(line));
  return [...new Set(lines.slice(start, end < 0 ? lines.length : end).join('\n').match(MERGE_TRIGGER) ?? [])];
}

const indentOf = (line) => line.length - line.trimStart().length;
const unquote = (value) => value.trim().replace(/^(['"])(.*)\1$/, '$2');

/** The lines of the scalar that continues after `lines[index]`: the following lines indented deeper than its key. */
function continuation(lines, index, keyIndent) {
  const block = [];
  for (let next = index + 1; next < lines.length && (!lines[next].trim() || indentOf(lines[next]) > keyIndent); next += 1) block.push(lines[next]);
  return block;
}

/** An `if:` value as one expression: a block or multi-line scalar joined, YAML comments, quotes and `${{ }}` removed. */
function conditionText(first, rest) {
  const raw = (/^[|>][-+\d]*$/.test(first.trim()) ? rest : [first, ...rest]).join('\n');
  let text = '';
  for (let index = 0, quoted = false; index < raw.length; index += 1) {
    if (raw[index] === "'") quoted = !quoted;
    if (raw[index] === '\n') quoted = false;
    if (raw[index] === '#' && !quoted && (index === 0 || /\s/.test(raw[index - 1]))) {
      while (index < raw.length && raw[index] !== '\n') index += 1;
    }
    text += raw[index] ?? '';
  }
  return unquote(text).trim().replace(/^\$\{\{([^]*)\}\}$/, '$1');
}

// Values of the condition evaluator: a string, a boolean, null (unknown), or one of these three.
const REF = Symbol('github.ref');
const TRUTHY = Symbol('truthy');
const FALSY = Symbol('falsy');
const CONDITION_TOKEN = /\s+|'((?:[^']|'')*)'|(&&|\|\||==|!=|[!()[\],])|([A-Za-z_][\w-]*(?:\.[\w*-]+)*)|(\d[\w.]*)|(.)/gy;
const REF_PREFIX = { pull_request: 'refs/pull/', merge_group: 'refs/heads/gh-readonly-queue/' };

/** Whether a value is true or false as a condition, or null when that is unknown. */
const truth = (value) => (value === TRUTHY ? true : value === FALSY ? false
  : typeof value === 'boolean' ? value : typeof value === 'string' ? value.length > 0 : null);

/** `left == right`, or null when it is unknown. GitHub compares strings without case. */
function equal(left, right, event) {
  if (typeof left === 'string' && typeof right === 'string') return left.toLowerCase() === right.toLowerCase();
  if (typeof left === 'boolean' && typeof right === 'boolean') return left === right;
  const literal = left === REF ? right : right === REF ? left : null;
  // A run's ref starts with its event's prefix, so it differs from a literal outside that prefix.
  const prefix = REF_PREFIX[event];
  return typeof literal === 'string' && prefix && !literal.toLowerCase().startsWith(prefix) ? false : null;
}

/**
 * Whether a job or step `if:` expression holds on a run of the given event: true, false, or null when it is unknown.
 * It knows `github.event_name`, `github.ref` compared with a literal, string and boolean literals, `==`, `!=`, `!`,
 * `&&`, `||` and parentheses. Every other term (a function call, another context, a number) is unknown, and so is an
 * expression it cannot parse, so a condition is false only when it is false whatever the unknown terms are.
 */
function conditionOn(expression, event) {
  const tokens = [];
  for (const match of expression.matchAll(CONDITION_TOKEN)) {
    if (match[5] !== undefined) return null;
    if (match[1] !== undefined) tokens.push({ string: match[1].replaceAll("''", "'") });
    else if (match[2]) tokens.push({ op: match[2] });
    else if (match[3]) tokens.push({ name: match[3].toLowerCase() });
    else if (match[4]) tokens.push({ number: match[4] });
  }
  let at = 0;
  const take = (op) => (tokens[at]?.op === op ? (at += 1, true) : false);
  /** Skips a bracketed or parenthesized group whose opening token was taken; its value is unknown. */
  const skipGroup = () => {
    for (let depth = 1; depth > 0; at += 1) {
      if (at >= tokens.length) throw new SyntaxError('unclosed group');
      if (tokens[at].op === '(' || tokens[at].op === '[') depth += 1;
      else if (tokens[at].op === ')' || tokens[at].op === ']') depth -= 1;
    }
    return null;
  };
  const primary = () => {
    const token = tokens[at++];
    if (!token) throw new SyntaxError('operand expected');
    if (token.op === '(') {
      const value = or();
      if (!take(')')) throw new SyntaxError(') expected');
      return value;
    }
    if (token.string !== undefined) return token.string;
    if (token.number !== undefined) return null;
    if (token.name === undefined) throw new SyntaxError('operand expected');
    if (take('(')) return skipGroup();
    if (tokens[at]?.op === '[') {
      while (take('[')) skipGroup();
      return null;
    }
    return { true: true, false: false, 'github.event_name': event, 'github.ref': REF }[token.name] ?? null;
  };
  const unary = () => {
    if (!take('!')) return primary();
    const value = truth(unary());
    return value === null ? null : !value;
  };
  const comparison = () => {
    const left = unary();
    const negate = tokens[at]?.op === '!=';
    if (!negate && tokens[at]?.op !== '==') return left;
    at += 1;
    const value = equal(left, unary(), event);
    return value === null ? null : value !== negate;
  };
  // `a && b` is `a` when `a` is false and `b` otherwise; with `a` unknown, only a false `b` decides it.
  const and = () => {
    let left = comparison();
    while (take('&&')) {
      const right = comparison();
      const known = truth(left);
      left = known === false ? left : known === true ? right : truth(right) === false ? FALSY : null;
    }
    return left;
  };
  function or() {
    let left = and();
    while (take('||')) {
      const right = and();
      const known = truth(left);
      left = known === true ? left : known === false ? right : truth(right) === true ? TRUTHY : null;
    }
    return left;
  }
  try {
    const value = or();
    return at === tokens.length ? truth(value) : null;
  } catch {
    return null;
  }
}

/** One step's `name`, `run` commands, `working-directory` and `if`, read from its lines (the first one starts with `- `). */
function stepFields(lines, start, end) {
  const keyIndent = indentOf(lines[start]) + 2;
  const body = [`${' '.repeat(keyIndent)}${lines[start].trimStart().slice(2)}`, ...lines.slice(start + 1, end + 1)];
  const fields = { name: null, run: null, cwd: '.', if: null };
  for (let index = 0; index < body.length; index += 1) {
    const match = /^(\s*)(name|run|working-directory|if):\s*(.*)$/.exec(body[index]);
    if (!match || match[1].length !== keyIndent) continue;
    const [, , key, value] = match;
    if (key === 'name') fields.name = unquote(value);
    else if (key === 'working-directory') fields.cwd = path.posix.normalize(unquote(value));
    else if (key === 'if') fields.if = conditionText(value, continuation(body, index, keyIndent));
    else if (!/^[|>][-+]?$/.test(value.trim())) fields.run = [unquote(value)];
    else {
      fields.run = continuation(body, index, keyIndent);
      index += fields.run.length;
    }
  }
  if (fields.run) fields.run = fields.run.map((line) => line.trim()).filter((line) => line && !line.startsWith('#'));
  return fields;
}

/** The `if:` of the job whose `steps:` key is `lines[index]`: the key beside it, before or after, or null. */
function jobCondition(lines, index) {
  const indent = indentOf(lines[index]);
  const inJob = (line) => !line.trim() || line.trimStart().startsWith('#') || indentOf(line) >= indent;
  let first = index;
  while (first > 0 && inJob(lines[first - 1])) first -= 1;
  for (let at = first; at < lines.length && inJob(lines[at]); at += 1) {
    const match = /^\s*if:\s*(.*)$/.exec(lines[at]);
    if (match && indentOf(lines[at]) === indent) return conditionText(match[1], continuation(lines, at, indent));
  }
  return null;
}

/**
 * Every step of every `steps:` list as `{ start, end, name, run, cwd, if, jobIf }`, with 0-based inclusive line
 * numbers. `if` and `jobIf` are the step's and its job's condition expressions, or null.
 */
export function workflowSteps(text) {
  const lines = text.split('\n');
  const steps = [];
  for (let index = 0; index < lines.length; index += 1) {
    const match = /^(\s*)steps:\s*$/.exec(lines[index]);
    if (!match) continue;
    const jobIf = jobCondition(lines, index);
    let itemIndent = null;
    let current = null;
    for (let next = index + 1; next < lines.length; next += 1) {
      const line = lines[next];
      if (!line.trim()) continue;
      const indent = indentOf(line);
      // A comment belongs to the step it is indented under, and never ends the list.
      if (line.trimStart().startsWith('#')) {
        if (current && indent > itemIndent) current.end = next;
        continue;
      }
      itemIndent ??= indent;
      const item = indent === itemIndent && line.trimStart().startsWith('- ');
      if (indent < itemIndent || (indent === itemIndent && !item)) break;
      if (item) steps.push(current = { start: next, end: next, jobIf });
      else current.end = next;
    }
  }
  return steps.map((step) => ({ ...step, ...stepFields(lines, step.start, step.end) }));
}

/** A validation's command as one comparable string: cwd, program and arguments, without a trailing `--`. */
function commandKey(cwd, words) {
  const list = [...words];
  if (list.at(-1) === '--') list.pop();
  return `${path.posix.normalize(cwd || '.')}\0${list.join(' ').replace(/\s+/g, ' ').trim()}`;
}

/**
 * The CI-only check steps of one workflow: run steps that are not setup, not a registered command, and not kept from
 * every merge trigger the workflow names by their job's `if:` or their own.
 */
function ciOnlySteps(rel, text, registered) {
  const triggers = mergeTriggers(text.split('\n'));
  if (text.includes(MANAGED_MARKER) || !triggers.length) return [];
  const neverRuns = (condition) => condition !== null && triggers.every((event) => conditionOn(condition, event) === false);
  return workflowSteps(text).map((step, index) => ({ ...step, number: index + 1 }))
    .filter((step) => !neverRuns(step.jobIf) && !neverRuns(step.if))
    .filter((step) => step.run?.length && !step.run.every((command) => SETUP_COMMAND.test(command)))
    .filter((step) => !(step.run.length === 1 && registered.has(commandKey(step.cwd, step.run[0].split(/\s+/)))))
    .map((step) => ({ id: `${rel}#${step.number}`, workflow: rel, name: step.name, commands: step.run, lines: [step.start + 1, step.end + 1] }));
}

/** The registered `project.structure` snippet path, or null. */
function structureSnippet(manifest) {
  const record = (Array.isArray(manifest.snippets) ? manifest.snippets : []).find((entry) => entry?.id === 'project.structure');
  return typeof record?.path === 'string' ? record.path : null;
}

/**
 * The digest-bound `trusted-gate:<sha256>` item, or null when the project has no parseable steering manifest or
 * neither finding holds.
 */
export function detectTrustedGate(root) {
  const manifestBytes = readBytes(root, MANIFEST_PATH);
  let manifest = null;
  try { manifest = JSON.parse(manifestBytes?.toString('utf8')); } catch { /* the steering-runtime item owns it */ }
  if (!isPlainObject(manifest)) return null;
  const snippet = structureSnippet(manifest);
  const snippetBytes = snippet ? readBytes(root, snippet) : null;
  const registered = new Set((Array.isArray(manifest.validations) ? manifest.validations : [])
    .filter((v) => v?.provider === 'builtin.command' && isPlainObject(v.config) && Array.isArray(v.config.args))
    .map((v) => commandKey(v.config.cwd, [v.config.program, ...v.config.args])));
  const workflows = workflowFiles(root).map((rel) => ({ rel, bytes: readBytes(root, rel) }));
  const ciOnly = workflows.flatMap(({ rel, bytes }) => ciOnlySteps(rel, bytes.toString('utf8'), registered));
  const findings = [];
  if (snippetBytes && !CONVENTIONS_RE.test(snippetBytes.toString('utf8'))) findings.push('structure_conventions_missing');
  if (ciOnly.length) findings.push('ci_only_checks');
  if (!findings.length) return null;
  const hash = createHash('sha256');
  for (const [rel, bytes] of [[MANIFEST_PATH, manifestBytes], [snippet, snippetBytes], ...workflows.map((w) => [w.rel, w.bytes])]) {
    hash.update(bytes ? `${rel}\0${sha256(bytes)}\0` : `${rel}\0absent\0`);
  }
  const digest = hash.digest('hex');
  return {
    id: `trusted-gate:${digest}`,
    kind: 'trusted-gate',
    description: `Move merge-blocking checks into the registered validations and declare structure conventions (findings: ${findings.join(', ')}).`,
    rel: MANIFEST_PATH,
    actionable: true,
    findings,
    structureSnippet: snippet,
    ciOnlySteps: ciOnly,
    digest,
  };
}

/** Checks the proposal `{ conventions?, validations?, removeSteps?, deleteWorkflows? }` against the live item. */
function checkProposal(proposal, live, manifest) {
  if (!isPlainObject(proposal) || Object.keys(proposal).some((key) => !PROPOSAL_KEYS.includes(key))) {
    return `proposal must be an object with only ${PROPOSAL_KEYS.join(', ')}`;
  }
  const { conventions, validations = [], removeSteps = [], deleteWorkflows = [] } = proposal;
  if (conventions !== undefined && (typeof conventions !== 'string' || !conventions.startsWith(`${CONVENTIONS_HEADING}\n`)
    || !live.findings.includes('structure_conventions_missing'))) {
    return `proposal.conventions must start with "${CONVENTIONS_HEADING}" and is allowed only while the section is missing`;
  }
  const ids = new Set((manifest.validations ?? []).map((v) => v?.id));
  if (!Array.isArray(validations) || !validations.every((v) => isPlainObject(v) && typeof v.id === 'string' && !ids.has(v.id) && ids.add(v.id))) {
    return 'proposal.validations must be validation objects with new, distinct ids';
  }
  const stepIds = new Set(live.ciOnlySteps.map((step) => step.id));
  if (!Array.isArray(removeSteps) || !removeSteps.every((id) => stepIds.has(id))) return 'proposal.removeSteps must name CI-only steps the item lists';
  const whole = (rel) => live.ciOnlySteps.filter((step) => step.workflow === rel).every((step) => removeSteps.includes(step.id));
  if (!Array.isArray(deleteWorkflows) || !deleteWorkflows.every((rel) => live.ciOnlySteps.some((step) => step.workflow === rel) && whole(rel))) {
    return 'proposal.deleteWorkflows must name workflows whose every CI-only step is in removeSteps';
  }
  return null;
}

function writeAtomic(root, rel, data) {
  const temporary = `${abs(root, rel)}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, data);
  fs.renameSync(temporary, abs(root, rel));
}

/** Every directory between the root and `rel`, and `rel` itself, is real: nothing is written through a symlink. */
function writableTarget(root, rel) {
  const segments = rel.split('/');
  return segments.every((_, depth) => {
    const stat = fs.lstatSync(abs(root, segments.slice(0, depth + 1).join('/')), { throwIfNoEntry: false });
    return depth + 1 < segments.length ? stat?.isDirectory() : stat?.isFile();
  });
}

/**
 * Applies an approved proposal file. Returns `{ ok: true, id, status: 'applied', updated, deleted }` or
 * `{ ok: false, reasonCode, message }`. A stale digest (`trusted_gate_plan_stale`), an invalid proposal
 * (`trusted_gate_proposal_invalid`) or an unsafe target (`trusted_gate_target_invalid`) fails before any write; a
 * manifest the steering runtime rejects (`trusted_gate_apply_invalid`) restores every original byte.
 */
export async function applyTrustedGate(root, id, proposalPath) {
  const live = detectTrustedGate(root);
  if (!live || live.id !== id) return failure('trusted_gate_plan_stale', 'steering, structure steering or a CI workflow changed after plan approval');
  let proposal;
  try { proposal = JSON.parse(fs.readFileSync(proposalPath, 'utf8')); } catch (error) {
    return failure('trusted_gate_proposal_invalid', `proposal ${proposalPath} is unreadable or not JSON: ${error.message}`);
  }
  const manifest = JSON.parse(readBytes(root, MANIFEST_PATH).toString('utf8'));
  const problem = checkProposal(proposal, live, manifest);
  if (problem) return failure('trusted_gate_proposal_invalid', problem);
  const { conventions, validations = [], removeSteps = [], deleteWorkflows = [] } = proposal;
  const edited = [...new Set(live.ciOnlySteps.filter((step) => removeSteps.includes(step.id)).map((step) => step.workflow))];
  const targets = [MANIFEST_PATH, ...(conventions ? [live.structureSnippet] : []), ...edited];
  const unsafe = targets.filter((rel) => !writableTarget(root, rel));
  if (unsafe.length) return failure('trusted_gate_target_invalid', `not a regular file: ${unsafe.join(', ')}`);
  const originals = new Map(targets.map((rel) => [rel, readBytes(root, rel)]));
  manifest.validations = [...manifest.validations, ...validations];
  const writes = new Map([[MANIFEST_PATH, `${JSON.stringify(manifest, null, 2)}\n`]]);
  if (conventions) writes.set(live.structureSnippet, `${originals.get(live.structureSnippet).toString('utf8').replace(/\n*$/, '\n\n')}${conventions.trim()}\n`);
  for (const rel of edited.filter((file) => !deleteWorkflows.includes(file))) {
    const lines = originals.get(rel).toString('utf8').split('\n');
    const ranges = live.ciOnlySteps.filter((step) => step.workflow === rel && removeSteps.includes(step.id)).map((step) => step.lines).reverse();
    for (const [first, last] of ranges) lines.splice(first - 1, last - first + 1);
    writes.set(rel, lines.join('\n'));
  }
  try {
    for (const [rel, data] of writes) writeAtomic(root, rel, data);
    for (const rel of deleteWorkflows) fs.rmSync(abs(root, rel));
    await loadSteeringRuntime(root);
  } catch (error) {
    for (const [rel, bytes] of originals) writeAtomic(root, rel, bytes);
    return failure('trusted_gate_apply_invalid', String(error?.message ?? error));
  }
  return { ok: true, id, status: 'applied', updated: [...writes.keys()].sort(), deleted: [...deleteWorkflows] };
}

const USAGE = 'usage: trusted-gate.mjs detect [--root <dir>] | apply [--root <dir>] --approve trusted-gate:<sha256> --proposal <file>';

/** Runs one subcommand and returns `{ exitCode, output }`: 0 on ok:true, 1 on failure, 2 on bad arguments. */
export async function runTrustedGateCli(tokens) {
  const [command, ...rest] = tokens;
  const args = { root: process.cwd() };
  for (let index = 0; index < rest.length; index += 2) {
    const key = { '--root': 'root', '--approve': 'approve', '--proposal': 'proposal' }[rest[index]];
    if (!key || !rest[index + 1]) return { exitCode: 2, output: failure('trusted_gate_cli_invalid', USAGE) };
    args[key] = rest[index + 1];
  }
  const detect = command === 'detect' && !args.approve && !args.proposal;
  const apply = command === 'apply' && args.approve?.startsWith('trusted-gate:') && args.proposal;
  if (!detect && !apply) return { exitCode: 2, output: failure('trusted_gate_cli_invalid', USAGE) };
  const output = detect ? { ok: true, item: detectTrustedGate(args.root) } : await applyTrustedGate(args.root, args.approve, path.resolve(args.proposal));
  return { exitCode: output.ok ? 0 : 1, output };
}

/** Prints the subcommand's JSON output and returns its exit status. */
export async function printTrustedGateCli(tokens, print = (text) => process.stdout.write(text)) {
  const { exitCode, output } = await runTrustedGateCli(tokens);
  print(`${JSON.stringify(output, null, 2)}\n`);
  return exitCode;
}

if (isCliEntry(import.meta.url)) process.exitCode = await printTrustedGateCli(process.argv.slice(2));
