export const INTERACTIVE_COMMANDS: ReadonlyArray<readonly [string, string, string]>;
export const AUTOMATED_COMMANDS: ReadonlyArray<readonly [string, string, string]>;
export const DIRECT_COMMANDS: readonly string[];
export type SdlcModel = "haiku" | "sonnet" | "opus";
export const SDLC_MODELS: {
  readonly commands: { readonly [command: string]: SdlcModel };
};
export type SdlcEffort = "low" | "medium" | "high" | "xhigh" | "max";
export const SDLC_EFFORTS: {
  readonly commands: { readonly [command: string]: SdlcEffort };
};
export const WRITE_SPEC_FINISHED_LABELS: readonly string[];
export const PLAN_ENABLED_TEXT: string;
export function isInteractiveCommand(name: unknown): boolean;
export function parseInteractiveSlash(text: unknown): { command: string; skill: string; args: string } | null;
export function withArguments(body: string, args: unknown): string;
export function interactiveHeadlessMessage(commandName: string): string;
export function executeModelRefusal(model: unknown): string | null;
export const EXECUTE_GOAL_MAX_ISSUES: number;
export function executeGoalCondition(issues: unknown): string | null;
export function executeGoalRequest(call?: { command?: unknown; stdout?: unknown }): number[] | null;
export function isExecuteSuperviseCommand(command: unknown): boolean;
export function executeGoalStoppedLine(reason: unknown): string;
export function writeSpecMergeIssue(command: unknown): number | null;
export function writeSpecMergeResult(text: unknown): { issue: number; slug: string; pr: number } | null;
export function soleJsonObject(text: unknown): Record<string, unknown> | null;
export function writeSpecPublication(
  call: { toolUseId: unknown; command: unknown; stdout: unknown },
): { issue: number; slug: string; pr: number } | null;
export function writeSpecFinishedSelection(answers: Record<string, unknown> | null | undefined): boolean;
export function waitingBandLines(input?: {
  report?: { seq: number; issue?: unknown; stage?: unknown } | null;
  published?: readonly { issue: number }[];
  continuationPending?: boolean;
}): string[];
export function materializePluginRootCommand(command: string, root: string): string;
export function materializePluginRootPath<T extends string | undefined>(path: T, root: string): T;
export function materializePluginRootToolInput<T>(input: T, root: string): T;
export type MergeInvocation = { target: string | null; repo: string | null; cwd: string | null };
export function mergeGuardInvocations(command: unknown): MergeInvocation[];
export function stripHeredocBodies(command: string): string;
export function mergeChecksArgv(invocation: MergeInvocation): string[];
export function mergeChecksCwd(invocation: MergeInvocation, base?: string | null): string | null;
export function mergeChecksVerdict(
  invocation: MergeInvocation,
  result: { exitCode: number; stdout: string; stderr: string },
): { allow: true; deny?: undefined } | { deny: string; allow?: undefined };
export function simpleCommandArgv(text: unknown): string[] | null;
export function splitCdPrefix(text: unknown): { dir: string | null; rest: string } | null;
export type RegisteredValidation = {
  id: string;
  program: string;
  args: string[];
  cwd: string;
  selection: boolean;
};
export function registeredCommandValidations(manifest: unknown): RegisteredValidation[] | null;
export function registeredValidationMatch(input: {
  command: unknown;
  pluginRoot: unknown;
  worktree: unknown;
  validations: readonly RegisteredValidation[];
}): string | null;
export type GitHubRepository = { owner: string; repo: string };
export function parseGitHubRemote(url: unknown): GitHubRepository | null;
export function issueLinkNumber(href: unknown, repository: GitHubRepository | null): number | null;
