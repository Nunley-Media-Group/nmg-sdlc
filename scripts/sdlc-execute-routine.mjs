// Routine supervised reports: a stage report or check-in that needs no judgment, which the controller answers itself
// instead of waiting for the supervising session. A pure function of the report, so each condition is tested alone.
// Any missing or malformed field makes the report non-routine, and the supervising session decides it as before.

const ROUTINE_VERIFY_GATES = Object.freeze(['pass', 'pr_evidence_satisfied']);

/** `'accept'` or `'continue'` for a routine report, or `null` when the supervising session must decide it. */
export function routineDecision(report) {
  if (!report || typeof report !== 'object') return null;
  if (report.kind === 'stage') return routineStageReport(report) ? 'accept' : null;
  if (report.kind === 'checkin') return routineCheckIn(report) ? 'continue' : null;
  return null;
}

/** The output line the controller and the session show for an auto-decided report. `report.seq` is its sequence. */
export function routineLine(report, action) {
  const subject = action === 'accept' ? `auto-accepted ${report.stage} report` : `auto-continued ${report.stage} check-in`;
  return `#${report.issue}: ${subject} seq ${report.seq} (routine)`;
}

function routineStageReport(report) {
  if (report.handoffFresh !== true || report.handoff?.status !== 'passed') return false;
  if ((report.escalation ?? null) !== null || report.promptRefusal != null) return false;
  if (report.overlaps !== undefined && !(Array.isArray(report.overlaps) && report.overlaps.length === 0)) return false;
  if (!Array.isArray(report.outsideSpecPaths) || report.outsideSpecPaths.length !== 0) return false;
  if ('unreadable' in report) return false;
  if (!Array.isArray(report.decisions) || !report.decisions.includes('accept')) return false;
  return report.stage !== 'verify' || routineVerifyReport(report);
}

function routineVerifyReport(report) {
  const readiness = report.verification?.readiness;
  return ROUTINE_VERIFY_GATES.includes(report.gate)
    && Boolean(readiness) && typeof readiness === 'object' && Array.isArray(readiness.gaps) && readiness.gaps.length === 0
    && Array.isArray(report.verification?.nonPassing) && report.verification.nonPassing.length === 0;
}

function routineCheckIn(report) {
  const { waiting } = report;
  const waitingRoutine = waiting === null || (typeof waiting === 'object' && waiting.overdueSeconds === 0);
  return report.reason === 'interval' && report.activityChanged === true && waitingRoutine
    && report.overBudget !== true && Array.isArray(report.decisions) && report.decisions.includes('continue');
}
