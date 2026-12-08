export const CLOSING_REPORT_LINE: RegExp;

export type ExecuteReportCard = {
  issue: number;
  stage: string;
  kind: string;
  gate: string | null;
  findings: number | null;
  nonPassing: number | null;
  reason: string | null;
  budget: { elapsedSeconds: number; thresholdSeconds: number } | null;
  decisions: string[];
};

export type ExecuteClosingCard = {
  issue: number;
  criteria: { id: string; title: string; evidence: string }[];
  validationsNotRun: string[];
  openRelated: number[];
  unreadable: string[];
};

export type ExecuteCard = { report: ExecuteReportCard } | { closing: ExecuteClosingCard };

export function executeCards(stdout: unknown): ExecuteCard[] | null;

export function parseExecuteOutput(
  stdout: unknown,
): { reports: ExecuteReportCard[]; closings: ExecuteClosingCard[] } | null;
