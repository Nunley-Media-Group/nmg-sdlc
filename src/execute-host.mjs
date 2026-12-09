// The delivery board's rows (#687, #816 AC5), shared by the hooks module's /sdlc-board pane and its tests.

const isPositiveInteger = (value) => Number.isSafeInteger(value) && value > 0;
const nonEmpty = (value) => typeof value === 'string' && value.trim().length > 0;

/** An elapsed time: whole seconds below a minute (`42s`), minutes and two-digit seconds below an hour (`4m 12s`), then
 * hours and two-digit minutes (`1h 03m`). */
export function formatElapsed(ms) {
  const seconds = Number.isFinite(ms) ? Math.max(0, Math.floor(ms / 1000)) : 0;
  if (seconds < 60) return `${seconds}s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, '0')}s`;
  return `${Math.floor(seconds / 3600)}h ${String(Math.floor((seconds % 3600) / 60)).padStart(2, '0')}m`;
}

function epochMs(value) {
  if (Number.isSafeInteger(value)) return value;
  if (typeof value !== 'string') return null;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? null : parsed;
}

/** The board's rows at `now`, from a schemaVersion 2 board `{ issues, mergeLock }`: one row per run
 * (`#N <stage> · updated <elapsed> ago · controller <running|not running>`, then ` · holds the merge lock` and
 * ` · heavy slot <S> (<label>)` for each live heavy job and ` · waiting for heavy job <P> (<label>, <elapsed>)` for each
 * waiter), and the stop reason of a stopped run on the next row.
 * `No in-flight delivery.` when there is none. Invalid input yields fewer rows, never a throw. */
export function boardLines(board, now) {
  const issues = Array.isArray(board?.issues) ? board.issues.filter((entry) => isPositiveInteger(entry?.issue)) : [];
  const lockIssue = board?.mergeLock?.issue ?? null;
  const rows = [];
  for (const entry of issues) {
    const stage = nonEmpty(entry.stage) ? entry.stage : 'unknown';
    const updated = epochMs(entry.updatedAt);
    const elapsed = updated === null ? 'unknown' : formatElapsed(now - updated);
    const controller = entry.running === true ? 'running' : 'not running';
    const lock = lockIssue === entry.issue ? ' · holds the merge lock' : '';
    const slots = (Array.isArray(entry.heavySlots) ? entry.heavySlots : [])
      .filter((holder) => Number.isSafeInteger(holder?.slot) && typeof holder?.label === 'string')
      .map((holder) => ` · heavy slot ${holder.slot} (${holder.label})`);
    const waits = (Array.isArray(entry.heavyWaits) ? entry.heavyWaits : [])
      .filter((waiter) => isPositiveInteger(waiter?.position) && typeof waiter?.label === 'string' && Number.isSafeInteger(waiter?.waitingMs))
      .map((waiter) => ` · waiting for heavy job ${waiter.position} (${waiter.label}, ${formatElapsed(waiter.waitingMs)})`);
    rows.push(`#${entry.issue} ${stage} · updated ${elapsed} ago · controller ${controller}${lock}${slots.join('')}${waits.join('')}`);
    if (entry.running !== true && nonEmpty(entry.stop?.reasonCode)) {
      rows.push(`  stopped: ${entry.stop.reasonCode}${nonEmpty(entry.stop.summary) ? ` (${entry.stop.summary})` : ''}; /sdlc-execute #${entry.issue} resumes it`);
    }
  }
  return rows.length > 0 ? rows : ['No in-flight delivery.'];
}
