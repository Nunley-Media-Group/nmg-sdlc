// Host-neutral command and tool-event classification shared by the Claude Code
// hooks module (hooks/register.ts) and the Node runtime. No Node imports: the
// hooks module runs in Claude Code's plugin environment, which has no Node.

export const INTERACTIVE_COMMANDS = [
  ["sdlc-draft-issue", "draft-issue", "Draft a groomed GitHub issue"],
  ["sdlc-write-spec", "write-spec", "Write an approved spec for an issue"],
  ["sdlc-onboard-project", "onboard-project", "Initialize or reconcile a project"],
  ["sdlc-upgrade-project", "upgrade-project", "Propose contract and layout upgrades"],
  ["sdlc-steering", "steering", "Manage steering runtime and deterministic validations"],
  ["sdlc-run-retro", "run-retro", "Update steering retrospective from defect specs"],
  ["sdlc-execute", "execute", "Run automated SDLC delivery"],
];

// Interactive commands whose workflow runs outside plan mode: execute mutates
// through its controller, which plan mode would block.
export const DIRECT_COMMANDS = Object.freeze(["sdlc-execute"]);

export const AUTOMATED_COMMANDS = [
  ["sdlc-status", "status", "Report read-only SDLC status"],
  ["sdlc-verify-code", "verify-code", "Verify implementation against the approved spec"],
  ["sdlc-open-pr", "open-pr", "Deliver verified work through exact-head PR merge"],
  ["sdlc-verify-full", "verify-full", "Run full-tier validations against a named ref"],
  ["sdlc-run", "run", "Run an interactive nmg-sdlc workflow from a Projects thread through decision cards"],
];

// The Claude Code model alias each nmg-sdlc command runs on, except `/sdlc-execute`,
// which supervises on the session's own Opus or Fable model. Execute stage and
// repair workers take their models from the project's stage configuration.
// The aliases always resolve to the current model of their tier.
export const SDLC_MODELS = Object.freeze({
  commands: Object.freeze({
    "sdlc-status": "haiku",
    "sdlc-open-pr": "haiku",
    "sdlc-verify-full": "haiku",
    "sdlc-run": "opus",
    "sdlc-verify-code": "opus",
    "sdlc-draft-issue": "opus",
    "sdlc-write-spec": "opus",
    "sdlc-onboard-project": "opus",
    "sdlc-upgrade-project": "opus",
    "sdlc-steering": "opus",
    "sdlc-run-retro": "opus",
  }),
});

// The Claude Code effort level for the command files that set one (command-file
// frontmatter). A command absent here keeps Claude Code's default effort. Execute
// stage and repair efforts come from the project's stage configuration.
export const SDLC_EFFORTS = Object.freeze({
  commands: Object.freeze({ "sdlc-open-pr": "xhigh" }),
});

export const WRITE_SPEC_FINISHED_LABELS = Object.freeze([
  "Finished — stop writing specs",
  "Finished — stop without writing a spec",
]);

export const PLAN_ENABLED_TEXT = "Enabled plan mode";

const INTERACTIVE_BY_COMMAND = new Map(INTERACTIVE_COMMANDS.map(([name, skill]) => [name, skill]));

const INTERACTIVE_SLASH_RE = new RegExp(
  `^/(${INTERACTIVE_COMMANDS.map(([name]) => name).join("|")})(?:\\s+([\\s\\S]*))?$`,
);

const SCRIPT_NAME_PATTERN = /^[A-Za-z0-9._-]+\.mjs$/;

function joinRoot(root, ...parts) {
  return [String(root).replace(/[\\/]+$/, ""), ...parts].join("/");
}

export function isInteractiveCommand(name) {
  return INTERACTIVE_BY_COMMAND.has(name);
}

export function parseInteractiveSlash(text) {
  const source = typeof text === "string" ? text.trim() : "";
  const match = INTERACTIVE_SLASH_RE.exec(source);
  if (!match) return null;
  return { command: match[1], skill: INTERACTIVE_BY_COMMAND.get(match[1]), args: match[2] ?? "" };
}

export function withArguments(body, args) {
  const trimmed = typeof args === "string" ? args.trim() : "";
  return trimmed ? `${body}\n\n$ARGUMENTS: ${trimmed}` : body;
}

export function interactiveHeadlessMessage(commandName) {
  return `Run /${commandName} in the TUI.\n`;
}

/**
 * Null when `model` (the session model id, as `/model` shows it) can supervise
 * `/sdlc-execute`: an Opus or Fable model. Otherwise the refusal to print; an
 * unreadable model is `unknown` and refused.
 */
export function executeModelRefusal(model) {
  const current = typeof model === "string" && model.trim() ? model.trim() : "unknown";
  if (/opus|fable/i.test(current)) return null;
  return `/sdlc-execute requires an Opus session (current: ${current}). Switch with /model opus and run /sdlc-execute again.`;
}

const WRITE_SPEC_MERGE_RE = /publish-approved-spec\.mjs["']?\s+merge\s[^\n]*?--issue\s+["']?([1-9]\d*)/;
const WRITE_SPEC_DIR_RE = /^specs\/([1-9]\d*)-([a-z0-9]+(?:-[a-z0-9]+)*)$/;

const isPositiveSafeInteger = (value) => Number.isSafeInteger(value) && value > 0;

/**
 * The `--issue` number of a write-spec merge command, or null. Root spelling,
 * quoting, chaining, and surrounding text do not matter: the helper's result
 * decides whether the publication happened.
 */
export function writeSpecMergeIssue(command) {
  const match = typeof command === "string" ? WRITE_SPEC_MERGE_RE.exec(command) : null;
  if (!match) return null;
  const issue = Number(match[1]);
  return isPositiveSafeInteger(issue) ? issue : null;
}

/** The single JSON object line in `text`, or null when there is none or several. */
export function soleJsonObject(text) {
  if (typeof text !== "string") return null;
  const objects = [];
  for (const line of text.split(/\r?\n/)) {
    const candidate = line.trim();
    if (!candidate.startsWith("{")) continue;
    let value;
    try {
      value = JSON.parse(candidate);
    } catch {
      return null;
    }
    if (!value || typeof value !== "object" || Array.isArray(value)) return null;
    objects.push(value);
  }
  return objects.length === 1 ? objects[0] : null;
}

/**
 * `{ issue, slug, pr }` when `text` holds a sole JSON object reporting
 * `merged: true` with a positive `pr` and `issue`, and a `dir` whose leading
 * number is that issue; otherwise null.
 */
export function writeSpecMergeResult(text) {
  const result = soleJsonObject(text);
  if (result?.merged !== true || !isPositiveSafeInteger(result.pr) || !isPositiveSafeInteger(result.issue)) return null;
  const match = typeof result.dir === "string" ? WRITE_SPEC_DIR_RE.exec(result.dir) : null;
  if (!match || Number(match[1]) !== result.issue) return null;
  return { issue: result.issue, slug: match[2], pr: result.pr };
}

/**
 * Classifies a finished Bash call: `{ issue, slug, pr }` when its command
 * invokes the write-spec merge and its sole JSON result reports the same
 * issue merged; otherwise null.
 */
export function writeSpecPublication({ toolUseId, command, stdout }) {
  if (typeof toolUseId !== "string" || toolUseId.length === 0) return null;
  const issue = writeSpecMergeIssue(command);
  const result = writeSpecMergeResult(stdout);
  if (issue === null || result === null || result.issue !== issue) return null;
  return { issue, slug: result.slug, pr: result.pr };
}

/**
 * Classifies an AskUserQuestion result's `answers` (question text → answer;
 * multi-select answers are comma-separated): true when any answer selected a
 * write-spec Finished label. A typed Other answer is never Finished.
 */
export function writeSpecFinishedSelection(answers) {
  if (!answers || typeof answers !== "object") return false;
  return Object.values(answers).some((answer) => typeof answer === "string"
    && WRITE_SPEC_FINISHED_LABELS.some((label) => answer === label
      || answer.split(/,\s*/).includes(label)));
}

/**
 * The lines the waiting band shows above the prompt (#688): a held report
 * first, then a pending write-spec continuation. `report` is null or
 * `{ seq, issue, stage }`; a report without a positive safe-integer issue or a
 * non-empty string stage names neither. `published` lists the published issues
 * in publication order. Empty when nothing waits.
 */
export function waitingBandLines({ report = null, published = [], continuationPending = false } = {}) {
  const lines = [];
  if (report !== null) {
    const { seq, issue, stage } = report;
    lines.push(Number.isSafeInteger(issue) && issue > 0 && typeof stage === "string" && stage !== ""
      ? `nmg-sdlc: report ${seq} for #${issue} ${stage} waits for this session to go idle`
      : `nmg-sdlc: report ${seq} waits for this session to go idle`);
  }
  if (continuationPending === true && Array.isArray(published) && published.length > 0) {
    const issues = published.map(({ issue }) => `#${issue}`).join(", ");
    lines.push(`nmg-sdlc: write-spec published ${issues}; the Continue picker opens when the prompt box is empty`);
  }
  return lines;
}

export const EXECUTE_GOAL_MAX_ISSUES = 20;
const EXECUTE_GOAL_RE = /sdlc-execute\.mjs["']?\s+goal\b/;
const EXECUTE_SUPERVISE_RE = /sdlc-execute\.mjs["']?\s+supervise\b/;

/**
 * The `/goal` condition for `/sdlc-execute` delivering `issues` in order, or
 * null for an empty, duplicate, non-integer, or over-long list. Completion is
 * judged from conversation text alone: each issue's `MERGED and CLOSED` line, or
 * a `/sdlc-execute stopped:` line.
 */
export function executeGoalCondition(issues) {
  if (!Array.isArray(issues) || issues.length === 0 || issues.length > EXECUTE_GOAL_MAX_ISSUES) return null;
  if (!issues.every(isPositiveSafeInteger) || new Set(issues).size !== issues.length) return null;
  const refs = issues.map((issue) => `#${issue}`).join(", ");
  const lines = issues.map((issue) => `the line "#${issue}: MERGED and CLOSED"`).join(" and ");
  return `/sdlc-execute is delivering ${refs} in this order. Keep supervising its controller with supervise, decide and wait as the execute workflow directs, starting with the supervise command for these issues. This goal is met only when your replies in this conversation contain ${lines}, or contain a line beginning "/sdlc-execute stopped:" followed by the halt or controller-exit diagnosis.`;
}

/**
 * The issues a finished `sdlc-execute.mjs goal` Bash call names, in order, or
 * null: the command must invoke `goal` and its sole JSON result must be
 * `{ ok: true, issues }` with issues `executeGoalCondition` accepts.
 */
export function executeGoalRequest({ command, stdout } = {}) {
  if (typeof command !== "string" || !EXECUTE_GOAL_RE.test(command)) return null;
  const result = soleJsonObject(stdout);
  if (result?.ok !== true || executeGoalCondition(result.issues) === null) return null;
  return [...result.issues];
}

/** True when a Bash command invokes the execute controller's `supervise`, whatever its quoting or root spelling. */
export function isExecuteSuperviseCommand(command) {
  return typeof command === "string" && EXECUTE_SUPERVISE_RE.test(command);
}

/** The one-line failure for a run whose `/goal` could not be set. */
export function executeGoalStoppedLine(reason) {
  const detail = String(reason ?? "").replace(/\s*[\r\n]+\s*/g, " ").trim();
  return `/sdlc-execute stopped: goal_unavailable: ${detail}`;
}

function controllerPath(root, scriptName) {
  return SCRIPT_NAME_PATTERN.test(scriptName) ? joinRoot(root, "scripts", scriptName) : null;
}

/**
 * Rewrites plugin-root placeholders in a shell command to the installed
 * plugin's absolute path: `<plugin-root>`, `${NMG_SDLC_PLUGIN_ROOT}`, and
 * `$NMG_SDLC_PLUGIN_ROOT`. One left-to-right scan follows the quoting context.
 * Inside single quotes the bare path is spliced raw (a `'` in it becomes
 * `'\''`). Inside double quotes it is spliced raw too, but a backslash before
 * `$`, `"` or another backslash escapes the next character, so an escaped
 * placeholder is left unchanged, and any other backslash is ordinary text. A
 * `$(` inside double quotes starts a nested command context, scanned with these
 * same rules up to its matching unquoted `)`, after which the double-quoted
 * segment continues; a `$(` with no matching `)` before the end of the line is
 * ordinary double-quoted text. In unquoted text a
 * `<plugin-root>/scripts/<name>.mjs` operand becomes a JSON-quoted path, and an
 * operand whose tail has glob characters keeps that tail unquoted so the shell
 * still expands it. An unquoted backslash escapes the next character, so a
 * `\"` opens no quoted segment. A quoted segment must close on the same line;
 * one that does not is copied as ordinary text, its opening quote included.
 */
export function materializePluginRootCommand(command, root) {
  if (typeof command !== "string" || typeof root !== "string" || root.length === 0) return command;
  const token = /<plugin-root>|\$\{NMG_SDLC_PLUGIN_ROOT\}|\$NMG_SDLC_PLUGIN_ROOT\b/;
  if (!token.test(command)) return command;
  const bareRoot = String(root).replace(/[\\/]+$/, "");
  // A segment's or substitution's result depends only on where it starts, so the maps scan each start once.
  const scan = {
    command,
    bareRoot,
    singleQuotedRoot: bareRoot.replace(/'/g, "'\\''"),
    everyToken: new RegExp(token.source, "g"),
    tokenAt: new RegExp(token.source, "y"),
    operand: /(<plugin-root>|\$\{NMG_SDLC_PLUGIN_ROOT\}|\$NMG_SDLC_PLUGIN_ROOT\b)(\/[^\s"'`;|&)<>\\]*)?/y,
    singleQuote: /'([^'\r\n]*)'/y,
    doubleQuoted: new Map(),
    substitutions: new Map(),
  };
  return scanCommand(scan, 0, command.length, false).text;
}

/** The index of the first line break at or after `from`, or the command length when none follows. */
function lineEndAt(command, from) {
  const lineBreak = /[\r\n]/g;
  lineBreak.lastIndex = from;
  const found = lineBreak.exec(command);
  return found === null ? command.length : found.index;
}

/**
 * Scans command text from `from` to `end` in unquoted context. A top-level scan
 * (`nested` false) returns `{ text }` for the range. A nested scan is the body of
 * a substitution: it returns `{ text, close }`, where `close` is the index after
 * the unquoted `)` at depth zero that ends it, or null when `end` comes first.
 */
function scanCommand(scan, from, end, nested) {
  const { command } = scan;
  let text = "";
  let depth = 0;
  let at = from;
  while (at < end) {
    const char = command[at];
    // An unquoted backslash escapes the next character, so an escaped quote opens no quoted segment.
    if (char === "\\" && at + 1 < end) {
      text += command.slice(at, at + 2);
      at += 2;
      continue;
    }
    if (nested && char === "(") depth += 1;
    if (nested && char === ")") {
      if (depth === 0) return { text, close: at + 1 };
      depth -= 1;
    }
    const quoted = char === '"' ? scanDoubleQuoted(scan, at) : char === "'" ? scanSingleQuoted(scan, at) : null;
    if (quoted !== null) {
      text += quoted.text;
      at = quoted.end;
      continue;
    }
    scan.operand.lastIndex = at;
    const placeholder = scan.operand.exec(command);
    if (placeholder !== null) {
      text += materializedOperand(placeholder[2] ?? "", scan.bareRoot);
      at += placeholder[0].length;
      continue;
    }
    text += char;
    at += 1;
  }
  return nested ? null : { text };
}

/** The single-quoted segment opening at `start`, or null when it does not close on the same line. */
function scanSingleQuoted(scan, start) {
  scan.singleQuote.lastIndex = start;
  const quoted = scan.singleQuote.exec(scan.command);
  if (quoted === null) return null;
  const body = quoted[1].replace(scan.everyToken, () => scan.singleQuotedRoot);
  return { text: `'${body}'`, end: start + quoted[0].length };
}

/**
 * The double-quoted segment opening at `start`, or null when it does not close on
 * the same line. Placeholders are spliced raw; a `$(` starts a nested command context.
 */
function scanDoubleQuoted(scan, start) {
  if (scan.doubleQuoted.has(start)) return scan.doubleQuoted.get(start);
  const { command } = scan;
  const lineEnd = lineEndAt(command, start);
  let text = '"';
  let at = start + 1;
  let segment = null;
  while (at < lineEnd) {
    const char = command[at];
    if (char === "\\" && at + 1 < lineEnd && /[$"\\]/.test(command[at + 1])) {
      text += command.slice(at, at + 2);
      at += 2;
      continue;
    }
    if (char === '"') {
      segment = { text: `${text}"`, end: at + 1 };
      break;
    }
    if (char === "$" && command[at + 1] === "(") {
      const substitution = scanSubstitution(scan, at + 2);
      if (substitution !== null) {
        text += `$(${substitution.text})`;
        at = substitution.close;
        continue;
      }
    }
    scan.tokenAt.lastIndex = at;
    const placeholder = scan.tokenAt.exec(command);
    if (placeholder !== null) {
      text += scan.bareRoot;
      at += placeholder[0].length;
      continue;
    }
    text += char;
    at += 1;
  }
  scan.doubleQuoted.set(start, segment);
  return segment;
}

/** The nested command context whose body starts at `from`, scanned to its matching `)` on the same line. */
function scanSubstitution(scan, from) {
  if (!scan.substitutions.has(from)) {
    scan.substitutions.set(from, scanCommand(scan, from, lineEndAt(scan.command, from), true));
  }
  return scan.substitutions.get(from);
}

/** The replacement for an unquoted placeholder operand whose `/...` tail is `tail`. */
function materializedOperand(tail, bareRoot) {
  const script = /^\/scripts\/([A-Za-z0-9._-]+\.mjs)$/.exec(tail)?.[1];
  if (script) return JSON.stringify(controllerPath(bareRoot, script));
  // The root alone is quoted, so a root with spaces stays one word; a glob tail stays unquoted for the shell to expand.
  if (/[*?[]/.test(tail)) return `${JSON.stringify(bareRoot)}${tail}`;
  return JSON.stringify(`${bareRoot}${tail}`);
}

/** Rewrites a leading `<plugin-root>` in a file path to the plugin's absolute path. */
export function materializePluginRootPath(path, root) {
  if (typeof path !== "string" || typeof root !== "string" || root.length === 0) return path;
  const bareRoot = root.replace(/[\\/]+$/, "");
  return path.replace(/^(?:<plugin-root>|\$\{NMG_SDLC_PLUGIN_ROOT\}|\$NMG_SDLC_PLUGIN_ROOT\b)(?=\/|$)/, bareRoot);
}

/**
 * Rewrites a leading plugin-root placeholder in the `path` of a Glob or Grep
 * call. Any other tool input, or a path without the placeholder, is returned as is.
 */
export function materializePluginRootToolInput(input, root) {
  if ((input?.tool !== "Glob" && input?.tool !== "Grep") || typeof input.path !== "string") return input;
  const path = materializePluginRootPath(input.path, root);
  return path === input.path ? input : { ...input, path };
}

// Merge guard (#657): every `gh pr merge` in a Bash command is read against its pull request's checks before the
// command runs. Classification is pure; the hooks module runs the lookup and applies the verdict.

// Options of `gh pr merge` that take a value, so the word after them is not the target.
const MERGE_VALUE_LONG = new Set(["--subject", "--body", "--body-file", "--author-email", "--match-head-commit", "--repo"]);
const MERGE_VALUE_SHORT = new Set(["-t", "-b", "-F", "-A", "-R"]);
// Words that may precede a command in command position without changing which command runs.
const MERGE_LEADING_WORDS = new Set(["!", "{", "if", "then", "else", "elif", "do", "while", "until", "exec"]);
const SHELL_ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;
// Unquoted characters that end one command and start the next.
const SHELL_SEPARATORS = new Set([";", "&", "|", "(", ")", "`", "\n", "\r"]);
const MERGE_GREEN_BUCKETS = new Set(["pass", "skipping"]);

/**
 * The words and command separators of a Bash command. Quotes group their text into one word and hide separators
 * inside it; a backslash escapes the next character outside single quotes. A word keeps its raw spelling, which
 * shows whether it is an assignment, and its unquoted value.
 */
function shellTokens(command) {
  const tokens = [];
  let word = null;
  const endWord = () => {
    if (word !== null) tokens.push(word);
    word = null;
  };
  const append = (raw, value) => {
    word ??= { raw: "", value: "" };
    word.raw += raw;
    word.value += value;
  };
  let at = 0;
  while (at < command.length) {
    const char = command[at];
    if (char === " " || char === "\t") {
      endWord();
      at += 1;
    } else if (SHELL_SEPARATORS.has(char)) {
      endWord();
      tokens.push({ separator: true });
      at += 1;
    } else if (char === "\\") {
      // A backslash before a line break continues the line; any other backslash escapes the next character.
      if (command[at + 1] !== "\n") append(command.slice(at, at + 2), command[at + 1] ?? "");
      at += 2;
    } else if (char === "'") {
      const close = command.indexOf("'", at + 1);
      const end = close === -1 ? command.length : close + 1;
      append(command.slice(at, end), command.slice(at + 1, close === -1 ? command.length : close));
      at = end;
    } else if (char === '"') {
      let end = at + 1;
      let value = "";
      while (end < command.length && command[end] !== '"') {
        if (command[end] === "\\" && end + 1 < command.length) {
          value += command[end + 1];
          end += 2;
        } else {
          value += command[end];
          end += 1;
        }
      }
      append(command.slice(at, Math.min(end + 1, command.length)), value);
      at = end + 1;
    } else {
      append(char, char);
      at += 1;
    }
  }
  endWord();
  return tokens;
}

/** The commands of a Bash command as word lists, split at every separator. */
function commandWordLists(command) {
  const lists = [[]];
  for (const token of shellTokens(command)) {
    if (token.separator === true) lists.push([]);
    else lists.at(-1).push(token);
  }
  return lists;
}

/**
 * The option at `words[index]` and the value it takes, if any: `end` is the index of the last word it used. A long
 * option takes its value after `=` or as the next word; a short option takes the rest of its word or the next word,
 * so `-Rowner/repo`, `-R owner/repo` and `-sR owner/repo` all give the repository.
 */
function readMergeOption(words, index) {
  const value = words[index].value;
  if (value.startsWith("--")) {
    const equals = value.indexOf("=");
    const name = equals === -1 ? value : value.slice(0, equals);
    if (!MERGE_VALUE_LONG.has(name)) return { name, value: null, end: index };
    if (equals !== -1) return { name, value: value.slice(equals + 1), end: index };
    return { name, value: words[index + 1]?.value ?? null, end: index + 1 };
  }
  for (let at = 1; at < value.length; at += 1) {
    const name = `-${value[at]}`;
    if (!MERGE_VALUE_SHORT.has(name)) continue;
    const rest = value.slice(at + 1);
    if (rest.length > 0) return { name, value: rest, end: index };
    return { name, value: words[index + 1]?.value ?? null, end: index + 1 };
  }
  return { name: null, value: null, end: index };
}

/** The index of the first word in command position: after assignments and words that do not change which command runs. */
function commandStart(words) {
  let start = 0;
  while (start < words.length && (SHELL_ASSIGNMENT.test(words[start].raw) || MERGE_LEADING_WORDS.has(words[start].value))) {
    start += 1;
  }
  return start;
}

const ABSOLUTE_PATH = /^(?:[\\/]|[A-Za-z]:[\\/])/;
// Characters the shell expands in a `cd` operand; the directory such an operand names is not known here.
const CD_EXPANDED = /[$`*?[\]{}]|^~/;

/**
 * What a command's words do to the working directory of the commands after them: `undefined` when they are not a
 * `cd`, the directory when they are a `cd` to one literal path (joined to `from` when relative), and `null` when
 * they are any other `cd` (no operand, `-`, or an operand the shell expands), whose directory is unknown.
 */
function changedDirectory(words, from) {
  const start = commandStart(words);
  if (words[start]?.value !== "cd") return undefined;
  const rest = words.slice(start + 1);
  let at = 0;
  while (at < rest.length && /^-[LPe@]+$/.test(rest[at].value)) at += 1;
  if (rest[at]?.value === "--") at += 1;
  const operands = rest.slice(at);
  const [operand] = operands;
  if (operands.length !== 1 || operand.value === "" || operand.value === "-" || CD_EXPANDED.test(operand.raw)) return null;
  if (ABSOLUTE_PATH.test(operand.value) || from === null) return operand.value;
  return `${from.replace(/[\\/]+$/, "")}/${operand.value}`;
}

/** The `gh pr merge` invocation a command's words make, or null when they make none. */
function mergeInvocation(words) {
  const start = commandStart(words);
  const [program, subcommand, verb] = words.slice(start, start + 3).map(word => word.value);
  if (!/(^|\/)gh$/.test(program ?? "") || subcommand !== "pr" || verb !== "merge") return null;
  let target = null;
  let repo = null;
  let operandsOnly = false;
  for (let index = start + 3; index < words.length; index += 1) {
    const value = words[index].value;
    if (!operandsOnly && value === "--") {
      operandsOnly = true;
    } else if (!operandsOnly && value.startsWith("-") && value !== "-") {
      const option = readMergeOption(words, index);
      if (option.name === "-R" || option.name === "--repo") repo = option.value;
      index = option.end;
    } else if (target === null) {
      target = value;
    }
  }
  return { target, repo };
}

/**
 * One entry per `gh pr merge` in command position of a Bash command, with its target (a number, URL or branch, or
 * null for the current branch), its `-R`/`--repo` value (or null), and `cwd`: the directory an earlier `cd` of the
 * same command left it in, absolute or relative to where the command starts, or null when no `cd` precedes it or the
 * last one names a directory that cannot be read from the text. A `cd` inside a subshell is followed like any other.
 * Text inside quotes is never a separator, and a command that merges nothing, including the controller and
 * publication helper commands, yields `[]`.
 */
const HEREDOC_RE = /<<(-?)[ \t]*(['"]?)([A-Za-z_][A-Za-z0-9_]*)\2/g;

/**
 * `command` with every here-document body removed: the lines after a `<<WORD`, `<<'WORD'`, `<<"WORD"` or `<<-WORD`
 * operator up to its delimiter line. A body is data for the command, never a command, so text such as a commit
 * message that mentions `gh pr merge` is not read as a merge (#738).
 */
export function stripHeredocBodies(command) {
  if (typeof command !== "string" || !command.includes("<<")) return command;
  const lines = command.split("\n");
  const kept = [];
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    kept.push(line);
    const pending = [...line.matchAll(HEREDOC_RE)].filter((match) => line[match.index + 2] !== "<");
    for (const match of pending) {
      const stripTabs = match[1] === "-";
      const delimiter = match[3];
      index += 1;
      while (index < lines.length && (stripTabs ? lines[index].replace(/^\t+/, "") : lines[index]) !== delimiter) index += 1;
    }
  }
  return kept.join("\n");
}

export function mergeGuardInvocations(command) {
  if (typeof command !== "string") return [];
  const invocations = [];
  let cwd = null;
  for (const words of commandWordLists(stripHeredocBodies(command))) {
    const moved = changedDirectory(words, cwd);
    if (moved !== undefined) cwd = moved;
    const invocation = mergeInvocation(words);
    if (invocation !== null) invocations.push({ ...invocation, cwd });
  }
  return invocations;
}

/**
 * The directory the checks of a guarded merge are read in, or null for the caller's default: the invocation's `cwd`
 * when it is absolute, `base` joined to it when it is relative, and `base` itself when the merge follows no `cd`.
 * `base` is the directory the command starts in, when the caller knows it.
 */
export function mergeChecksCwd(invocation, base) {
  const cwd = invocation?.cwd ?? null;
  const from = typeof base === "string" && base.length > 0 ? base : null;
  if (cwd === null) return from;
  if (ABSOLUTE_PATH.test(cwd) || from === null) return cwd;
  return `${from.replace(/[\\/]+$/, "")}/${cwd}`;
}

/** The `gh pr checks` argv that reads the checks of a guarded merge's pull request. */
export function mergeChecksArgv(invocation) {
  const { target = null, repo = null } = invocation ?? {};
  return [
    "gh", "pr", "checks",
    ...(target === null ? [] : [target]),
    ...(repo === null ? [] : ["--repo", repo]),
    "--json", "name,bucket",
  ];
}

/** The JSON array `text` holds, or null when it holds none. */
function jsonArray(text) {
  if (!text.startsWith("[")) return null;
  try {
    const parsed = JSON.parse(text);
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * The verdict on one guarded merge from the result of its `gh pr checks` lookup. A JSON array of checks is read
 * whatever the exit code, since gh exits nonzero for pending or failing checks: a check whose bucket is not `pass`
 * or `skipping` denies the merge and is named with its bucket. No array with a "no checks reported" error allows
 * it. Any other result denies it, naming the lookup error, so an unreadable check state fails closed.
 */
export function mergeChecksVerdict(invocation, result) {
  const who = invocation?.target ?? "the current branch";
  const stdout = typeof result?.stdout === "string" ? result.stdout.trim() : "";
  const stderr = typeof result?.stderr === "string" ? result.stderr : "";
  const rows = jsonArray(stdout);
  const isCheck = (row) => row !== null && typeof row === "object" && !Array.isArray(row);
  if (rows !== null && rows.every(isCheck)) {
    const notGreen = rows
      .filter(row => !MERGE_GREEN_BUCKETS.has(row.bucket))
      .map(row => `${row.name ?? "unnamed check"} (${String(row.bucket ?? "unknown")})`);
    return notGreen.length === 0
      ? { allow: true }
      : { deny: `NMG SDLC: gh pr merge denied for ${who}: checks not green: ${notGreen.join(", ")}` };
  }
  if (rows === null && /no checks reported/i.test(stderr)) return { allow: true };
  const firstLine = stderr.split(/\r?\n/).map(line => line.trim()).find(line => line.length > 0);
  const reason = rows === null
    ? (firstLine ?? `exit ${result?.exitCode ?? "unknown"}`)
    : "gh returned a check that is not an object";
  return { deny: `NMG SDLC: gh pr merge denied for ${who}: could not read checks: ${reason}` };
}

// Programs a registered validation may not name: a shell or launcher would run whatever text it is given (#679).
const UNREGISTRABLE_PROGRAMS = new Set(["sh", "bash", "zsh", "cmd", "powershell"]);
// Unquoted characters that make a command more than one plain argv: operators, globs, braces, tilde and comments.
const SIMPLE_DENIED_UNQUOTED = new Set([";", "&", "|", "<", ">", "(", ")", "#", "*", "?", "[", "]", "{", "}", "~"]);
const DOUBLE_QUOTE_ESCAPES = '"\\$`';

/**
 * The argv of one shell command with no operators, or null when the text is anything else: an unclosed quote, a line
 * break, an unquoted operator, glob, brace, tilde or comment character, an unescaped `$` or backtick outside single
 * quotes, an empty command, or a first word holding `=`. Words are separated by spaces or tabs. Single quotes are
 * literal; double quotes allow the `\"`, `\\`, `\$` and ``\` `` escapes; an unquoted backslash escapes the next
 * character. Only the words are returned, so no shell ever sees the text.
 */
export function simpleCommandArgv(text) {
  if (typeof text !== "string" || /[\r\n]/.test(text)) return null;
  const argv = [];
  let word = null;
  let at = 0;
  const append = (value) => {
    word = (word ?? "") + value;
  };
  while (at < text.length) {
    const char = text[at];
    if (char === " " || char === "\t") {
      if (word !== null) argv.push(word);
      word = null;
      at += 1;
    } else if (char === "'") {
      const close = text.indexOf("'", at + 1);
      if (close === -1) return null;
      append(text.slice(at + 1, close));
      at = close + 1;
    } else if (char === '"') {
      let end = at + 1;
      let value = "";
      while (end < text.length && text[end] !== '"') {
        const next = text[end + 1];
        if (text[end] === "\\" && next !== undefined && DOUBLE_QUOTE_ESCAPES.includes(next)) {
          value += next;
          end += 2;
        } else if (text[end] === "$" || text[end] === "`") {
          return null;
        } else {
          value += text[end];
          end += 1;
        }
      }
      if (end >= text.length) return null;
      append(value);
      at = end + 1;
    } else if (char === "\\") {
      if (at + 1 >= text.length) return null;
      append(text[at + 1]);
      at += 2;
    } else if (char === "$" || char === "`" || SIMPLE_DENIED_UNQUOTED.has(char)) {
      return null;
    } else {
      append(char);
      at += 1;
    }
  }
  if (word !== null) argv.push(word);
  if (argv.length === 0 || argv[0].includes("=")) return null;
  return argv;
}

/** The index of the first `&&` outside quotes and not backslash-escaped, or -1 when there is none. */
function unquotedAndAnd(text) {
  let at = 0;
  while (at < text.length) {
    const char = text[at];
    if (char === "'") {
      const close = text.indexOf("'", at + 1);
      if (close === -1) return -1;
      at = close + 1;
    } else if (char === '"') {
      at += 1;
      while (at < text.length && text[at] !== '"') at += text[at] === "\\" ? 2 : 1;
      at += 1;
    } else if (char === "\\") {
      at += 2;
    } else if (char === "&" && text[at + 1] === "&") {
      return at;
    } else {
      at += 1;
    }
  }
  return -1;
}

/**
 * Splits `cd <word> && <rest>` into its directory and the rest. Text with no unquoted `&&` gives `{ dir: null, rest }`.
 * The part before the first unquoted `&&` must tokenize to exactly `cd` and one non-empty word, or the text is not a
 * registered form and the result is null. The rest is tokenized later, so a second operator makes it unmatched.
 */
export function splitCdPrefix(text) {
  if (typeof text !== "string") return null;
  const at = unquotedAndAnd(text);
  if (at === -1) return { dir: null, rest: text };
  const head = simpleCommandArgv(text.slice(0, at));
  if (head === null || head.length !== 2 || head[0] !== "cd" || head[1] === "") return null;
  return { dir: head[1], rest: text.slice(at + 2) };
}

/**
 * The `builtin.command` validations of a manifest, or null when the manifest is not an object with a `validations`
 * array or any `builtin.command` entry is malformed: a missing or empty id, a program that is empty or a shell, an
 * `args` that is not an array of strings, or a `cwd` that is not a relative path with no `..` segment. `cwd` is ''
 * when it is absent, empty or `.`, and `selection` is true only for `selection: true`.
 */
export function registeredCommandValidations(manifest) {
  if (manifest === null || typeof manifest !== "object" || !Array.isArray(manifest.validations)) return null;
  const registered = [];
  for (const entry of manifest.validations) {
    if (entry === null || typeof entry !== "object" || entry.provider !== "builtin.command") continue;
    const config = entry.config;
    if (typeof entry.id !== "string" || entry.id === "" || config === null || typeof config !== "object") return null;
    const { program, args } = config;
    if (typeof program !== "string" || program === "") return null;
    const basename = program.split(/[\\/]/).at(-1).toLowerCase().replace(/\.exe$/, "");
    if (UNREGISTRABLE_PROGRAMS.has(basename)) return null;
    if (!Array.isArray(args) || !args.every((arg) => typeof arg === "string")) return null;
    let cwd = "";
    if (config.cwd !== undefined) {
      if (typeof config.cwd !== "string" || /^([\\/]|[A-Za-z]:)/.test(config.cwd) || config.cwd.split(/[\\/]/).includes("..")) return null;
      cwd = config.cwd === "." ? "" : config.cwd;
    }
    registered.push({ id: entry.id, program, args: [...args], cwd, selection: entry.selection === true });
  }
  return registered;
}

// The root of a path read with `\` as `/`: `/`, a Windows drive root such as `C:/` (its letter upper-cased), or ''.
function pathRoot(slashed) {
  if (/^[A-Za-z]:\//.test(slashed)) return `${slashed[0].toUpperCase()}:/`;
  return slashed.startsWith("/") ? "/" : "";
}

// Whether a path is absolute on POSIX (`/…`) or Windows (`C:\…` or `C:/…`).
function isAbsolutePath(path) {
  return pathRoot(path.replace(/\\/g, "/")) !== "";
}

// The path with `\` read as `/`, `.` and empty segments dropped and each `..` taken back lexically, never above its root.
function normalizedPath(path) {
  const slashed = path.replace(/\\/g, "/");
  const root = pathRoot(slashed);
  const parts = [];
  for (const part of slashed.slice(root.length).split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") parts.pop();
    else parts.push(part);
  }
  return `${root}${parts.join("/")}`;
}

// The argv without the heavy-job pool wrapper `node <plugin-root>/scripts/sdlc-heavy-pool.mjs run --label <x> [--cost <n>] --`.
function withoutHeavyPool(argv, pluginRoot) {
  const root = String(pluginRoot ?? "").replace(/[\\/]+$/, "");
  if (root === "" || argv.length < 6) return argv;
  const pool = normalizedPath(`${root}/scripts/sdlc-heavy-pool.mjs`);
  if (!(argv[0] === "node" && normalizedPath(argv[1]) === pool && argv[2] === "run" && argv[3] === "--label")) return argv;
  if (argv[5] === "--") return argv.slice(6);
  return argv[5] === "--cost" && /^[1-9]\d*$/.test(argv[6] ?? "") && argv[7] === "--" ? argv.slice(8) : argv;
}

// A test path a selection validation may take: non-empty, relative, with no backslash and no `..` segment.
function isSelectedPath(path) {
  return path !== "" && !path.startsWith("-") && !path.startsWith("/") && !path.includes("\\") && !path.split("/").includes("..");
}

function argvMatchesValidation(argv, { program, args, selection }) {
  if (argv[0] !== program || argv.length < 1 + args.length) return false;
  if (!args.every((arg, index) => argv[index + 1] === arg)) return false;
  const paths = argv.slice(1 + args.length);
  return paths.length === 0 || (selection === true && paths.every(isSelectedPath));
}

// `dir` is the `cd` directory (null for none), resolved against the worktree; it must be the validation's directory.
function directoryMatches(dir, worktree, cwd) {
  if (dir === null) return cwd === "";
  const expected = normalizedPath(cwd === "" ? worktree : `${worktree}/${cwd}`);
  const actual = normalizedPath(isAbsolutePath(dir) ? dir : `${worktree}/${dir}`);
  return actual === expected;
}

/**
 * The id of the registered validation a stage worker's Bash command runs, or null. The command must be an optional
 * `cd <dir> &&` prefix and then the validation's program and arguments, with selected test paths only where the
 * validation sets `selection`, optionally inside the heavy-job pool wrapper of the installed plugin. The directory is
 * the worktree joined with the validation's cwd (a bare command needs an empty cwd). The worktree must be absolute, as a
 * POSIX path or a Windows drive path.
 */
export function registeredValidationMatch({ command, pluginRoot, worktree, validations } = {}) {
  if (typeof command !== "string" || typeof worktree !== "string" || !isAbsolutePath(worktree)) return null;
  if (!Array.isArray(validations)) return null;
  const split = splitCdPrefix(materializePluginRootCommand(command, pluginRoot));
  if (split === null) return null;
  const rest = simpleCommandArgv(split.rest);
  if (rest === null) return null;
  const argv = withoutHeavyPool(rest, pluginRoot);
  const match = validations.find((validation) => argvMatchesValidation(argv, validation)
    && directoryMatches(split.dir, worktree, validation.cwd));
  return match?.id ?? null;
}

// The owner and repository of a GitHub remote, from its https, scp-style ssh or ssh URL, each with an optional
// trailing `.git` or `/`. Any other value, or no string, is null (#690, FR2).
const GITHUB_REMOTE_RE = /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/;
export function parseGitHubRemote(url) {
  if (typeof url !== "string") return null;
  const match = GITHUB_REMOTE_RE.exec(url.trim());
  return match === null ? null : { owner: match[1], repo: match[2] };
}

// The issue number an issue link of `repository` names, or null (#690, FR3). The link is
// `https://github.com/<owner>/<repo>/issues/<N>` at the start of `href`, followed by the end or `/`, `?` or `#`; the
// owner and repository match without regard to case. A number with a leading zero, or one that is not a positive
// safe integer, is null, as is a null repository.
const ISSUE_LINK_RE = /^https:\/\/github\.com\/([^/?#]+)\/([^/?#]+)\/issues\/([1-9]\d*)(?=[/?#]|$)/;
export function issueLinkNumber(href, repository) {
  if (typeof href !== "string" || repository === null || typeof repository !== "object") return null;
  const match = ISSUE_LINK_RE.exec(href);
  if (match === null) return null;
  const sameRepository = match[1].toLowerCase() === String(repository.owner).toLowerCase()
    && match[2].toLowerCase() === String(repository.repo).toLowerCase();
  if (!sameRepository) return null;
  const number = Number(match[3]);
  return Number.isSafeInteger(number) ? number : null;
}
