export const STAGE_AGENTS: Readonly<Record<"start" | "implement" | "verify" | "deliver", string>>;
export const WORKER_EFFORTS: readonly ["low", "medium", "high", "xhigh", "max"];
export const WORKER_PERMISSION_MODES: readonly ["default", "acceptEdits", "auto", "dontAsk", "bypassPermissions"];
export const REQUEST_KINDS: readonly ["spawn", "append", "send", "stop"];
export const HOST_HEARTBEAT_MS: number;
export function heartbeatFresh(record: { at?: unknown } | null | undefined, now: () => number): boolean;
export function readRewrittenJson(readText: () => string | null, sleep: (ms: number) => void): Record<string, unknown> | null;
export function heartbeatMonitor(readText: () => string | null, now: () => number, sleep: (ms: number) => void): {
  alive(): boolean;
  known(): boolean;
};
export const ACTIVE_AGENT_STATUSES: readonly ["pending", "running", "waiting"];
export const SETTLED_AGENT_STATUSES: readonly string[];

export type HostRequestCheck = { ok: true } | { ok: false; deny: string };

export function validateHostRequest(request: unknown): HostRequestCheck;
export function hostResponse(
  request: { session: string; n: number },
  fields: Record<string, unknown>,
): Record<string, unknown> & { schemaVersion: 1; session: string; n: number };
export function stoppedWorkerDenial(): string;
export function summarizeToolCall(tool: string, input?: Record<string, unknown>): string;

export type ToolCallRecord = { tool: string; summary: string; at: number };
export type TurnRecord = { reason: string; at: number };
export type BackgroundRecord = { taskId: string; command: string; startedAt: number };
export type AgentRecord = {
  schemaVersion: 1;
  agentId: string;
  status: string;
  toolCalls: ToolCallRecord[];
  latestText: string;
  lastActivityAt: number;
  turns: TurnRecord[];
  stopped: boolean;
  updatedAt: number;
  background?: BackgroundRecord[];
  // A stage worker's record names its stage's issue, step and start, written when it spawns (#686).
  issue?: number;
  step?: string;
  startedAt?: number;
};

export function emptyAgentRecord(agentId: string, at: number): AgentRecord;
export function recordToolCall(
  record: AgentRecord,
  call: { tool: string; input?: Record<string, unknown>; at: number },
): AgentRecord;
export function recordTurnEnd(
  record: AgentRecord,
  turn: { reason: string; status?: string; at: number },
): AgentRecord;
export function recordBackgroundStart(
  record: AgentRecord,
  background: { taskId: string; command: unknown; at: number },
): AgentRecord;
export function clearBackground(record: AgentRecord, at: number): AgentRecord;
export function reconcileBackground(record: AgentRecord, inFlight: unknown, at: number, since?: number): AgentRecord;
export function backgroundTaskOf(tool: string, result: unknown): string | null;
export function recordStepStart(record: AgentRecord, at: number): AgentRecord;
export function activityRecord(
  record: Partial<AgentRecord> | null | undefined,
  now: number,
): {
  status: string;
  toolCalls: ToolCallRecord[];
  latestText: string;
  lastActivitySecondsAgo: number;
  background: { command: string; elapsedSeconds: number } | null;
};

export function checkInNotice(args: { session: string; seq: number; pluginRoot: string }): string;
export function headlessHoldNotice(args: { session: string; after: number; pluginRoot: string }): string;
export function headlessHold(args: {
  headless: boolean;
  session: string | null | undefined;
  names: string[];
  daemonAlive: boolean;
  pluginRoot: string;
}): string | null;
export function agentBody(text: string): string;
export type ExecuteResult = { text: string; exitCode: number };
export function executeResultText(record: unknown): ExecuteResult | null;
export function executeResultPath(claudeSessionId: string): string;
export function missingResultText(claudeSessionId: string): ExecuteResult;
export function executeOutcomeNotice(outcome: { status?: unknown; lines?: unknown } | null | undefined): string | null;
export function formatElapsed(ms: number): string;
export type DeliveryEntry = {
  issue: number;
  stage: string | null;
  queuePosition: number | null;
  startedAt: number | null;
  stageStartedAt: number | null;
  controller: "supervised" | "unsupervised";
  // The in-flight record's last update and its controller's liveness; null when the record gives neither (#687).
  updatedAt: number | null;
  controllerAlive: boolean | null;
};
export function deliverySnapshot(input: {
  inFlight?: unknown;
  queue?: unknown;
  running?: unknown;
  session?: string | null;
} | null | undefined): DeliveryEntry[];
export function deliveryStatusText(snapshot: DeliveryEntry[] | null | undefined, now: number): string | undefined;
export type BoardInput = {
  issues?: unknown;
  leftoverWorktrees?: unknown;
} | null | undefined;
export function boardLines(board: BoardInput, now: number): string[];
