// Card data for the controller report and closing-report lines a `/sdlc-execute` command prints (#689). No Node
// imports: the hooks module draws these cards in Claude Code's plugin environment, which has no Node built-ins.

// Every closing-report line form the controller prints. `scripts/sdlc-closing-report.mjs` re-exports this same object,
// so the line forms have one definition.
export const CLOSING_REPORT_LINE = /^#\d+: (?:AC[1-9]\d* .* — .+|validations not run: (?:none|.+)|open related issues: (?:none|#\d+(?:, #\d+)*)|closing report: (?:acceptance criteria|acceptance evidence|verification artifact|related issues|report) could not be read)$/;

const REPORT_HEADER = /^NMG_SDLC_EXECUTE_REPORT: session \S+ seq \d+ \((\S+) report for #(\d+) (\S+)\)$/;
const DECISIONS_MARKER = 'Answer with exactly one command:';
const MERGED_LINE = /^#(\d+): MERGED and CLOSED$/;
const CRITERION_LINE = /^AC[1-9]\d* /;

// The `#N: ` prefix a closing-report line carries, and the rest of the line after it.
function closingBody(issue, line) {
  return line.slice(`#${issue}: `.length);
}

/** One delivered issue's closing card from its closing-report lines, which all name `issue`. */
function closingEntry(issue, lines) {
  const criteria = [];
  const validationsNotRun = [];
  const openRelated = [];
  const unreadable = [];
  for (const line of lines) {
    const body = closingBody(issue, line);
    if (CRITERION_LINE.test(body)) {
      // The title and the evidence are split at the last dash, so a title may hold a dash of its own.
      const rest = body.slice(body.indexOf(' ') + 1);
      const at = rest.lastIndexOf(' — ');
      criteria.push({ id: body.slice(0, body.indexOf(' ')), title: rest.slice(0, at), evidence: rest.slice(at + 3) });
    } else if (body.startsWith('validations not run: ')) {
      const list = body.slice('validations not run: '.length);
      if (list !== 'none') validationsNotRun.push(...list.split(', '));
    } else if (body.startsWith('open related issues: ')) {
      const list = body.slice('open related issues: '.length);
      if (list !== 'none') openRelated.push(...list.split(', ').map((entry) => Number(entry.slice(1))));
    } else {
      const part = /^closing report: (.+) could not be read$/.exec(body)?.[1];
      if (part) unreadable.push(part);
    }
  }
  return { issue, criteria, validationsNotRun, openRelated, unreadable };
}

/** One report card from its header match and the JSON lines of its block, or null when the JSON is not an object. */
function reportEntry(header, bodyLines) {
  let report;
  try {
    report = JSON.parse(bodyLines.join('\n'));
  } catch {
    return null;
  }
  if (!report || typeof report !== 'object' || Array.isArray(report)) return null;
  const verification = report.verification && typeof report.verification === 'object' ? report.verification : null;
  const reason = typeof report.reason === 'string' ? report.reason : null;
  const elapsed = report.budget?.elapsedSeconds;
  const threshold = report.budget?.thresholdSeconds;
  const budgetRead = reason === 'over_budget' && typeof elapsed === 'number' && typeof threshold === 'number';
  return {
    issue: Number.isInteger(report.issue) ? report.issue : Number(header[2]),
    stage: typeof report.stage === 'string' ? report.stage : header[3],
    kind: typeof report.kind === 'string' ? report.kind : header[1],
    gate: typeof report.gate === 'string' ? report.gate : null,
    findings: Array.isArray(verification?.issues) ? verification.issues.length : null,
    nonPassing: Array.isArray(verification?.nonPassing) ? verification.nonPassing.length : null,
    reason,
    budget: budgetRead ? { elapsedSeconds: elapsed, thresholdSeconds: threshold } : null,
    decisions: Array.isArray(report.decisions) ? report.decisions.filter((decision) => typeof decision === 'string') : [],
  };
}

/**
 * The cards `stdout` yields, in output order: `{ report }` for each controller report block whose JSON is an object,
 * and `{ closing }` for each delivered issue, placed at its first `#N: MERGED and CLOSED` line. Null when `stdout` is
 * not a string; an empty array when nothing parses. Never throws.
 */
export function executeCards(stdout) {
  if (typeof stdout !== 'string') return null;
  const lines = stdout.split(/\r?\n/);
  const closingLines = new Map();
  for (const line of lines) {
    if (!CLOSING_REPORT_LINE.test(line)) continue;
    const issue = Number(/^#(\d+)/.exec(line)[1]);
    if (!closingLines.has(issue)) closingLines.set(issue, []);
    closingLines.get(issue).push(line);
  }
  const cards = [];
  const delivered = new Set();
  for (let index = 0; index < lines.length; index += 1) {
    const header = REPORT_HEADER.exec(lines[index]);
    if (header) {
      // A block runs to its decisions marker, to the next report header, or to the end of the output.
      let end = index + 1;
      while (end < lines.length && lines[end] !== DECISIONS_MARKER && !REPORT_HEADER.test(lines[end])) end += 1;
      const entry = reportEntry(header, lines.slice(index + 1, end));
      if (entry) cards.push({ report: entry });
      index = end - 1;
      continue;
    }
    const merged = MERGED_LINE.exec(lines[index]);
    if (merged && !delivered.has(merged[1])) {
      const issue = Number(merged[1]);
      delivered.add(merged[1]);
      cards.push({ closing: closingEntry(issue, closingLines.get(issue) ?? []) });
    }
  }
  return cards;
}

/**
 * The card data `stdout` yields as `{ reports, closings }`: each report block whose JSON is an object, in output order,
 * and each delivered issue's closing card, in output order. Null when both would be empty or `stdout` is not a string.
 * Never throws.
 */
export function parseExecuteOutput(stdout) {
  const cards = executeCards(stdout);
  if (!cards || cards.length === 0) return null;
  return {
    reports: cards.filter((card) => 'report' in card).map((card) => card.report),
    closings: cards.filter((card) => 'closing' in card).map((card) => card.closing),
  };
}
