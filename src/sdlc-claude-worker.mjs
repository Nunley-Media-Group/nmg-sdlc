/** Headless `claude -p` workers for the execute controller (#818, #823).
 *
 * A worker is one `claude -p` process in the issue's worktree. The first run of a role starts a named session
 * (`--session-id`); every later run of that role resumes it (`--resume`), so a repair keeps the context of the session
 * that wrote the code. The worker's transcript goes to a log file under `.nmg-sdlc/execute/`; the controller reads only
 * the handoff the worker writes. */
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { closeSync, mkdirSync, openSync } from "node:fs";
import { dirname, join } from "node:path";

export const WORKER_PERMISSION_MODES = Object.freeze(["acceptEdits", "auto", "bypassPermissions", "default", "dontAsk", "plan"]);
const DEFAULT_PERMISSION_MODE = "auto";
export const WORKER_TIMEOUT_MS = 3 * 60 * 60 * 1000;

/** The permission mode workers run in: NMG_SDLC_WORKER_PERMISSION_MODE when it names a supported mode, else `auto`. */
export function workerPermissionMode(env = process.env) {
  const value = env?.NMG_SDLC_WORKER_PERMISSION_MODE;
  return WORKER_PERMISSION_MODES.includes(value) ? value : DEFAULT_PERMISSION_MODE;
}

export function newSessionId() { return randomUUID(); }

/** The `claude` argument list for one worker run. `resume` continues `sessionId`; otherwise it names a new session. */
export function workerArgs({ sessionId, resume = false, model, effort, permissionMode, systemPrompt, prompt, addDirs = [] }) {
  if (!/^[0-9a-f-]{36}$/.test(String(sessionId ?? ""))) throw new Error("worker_session_invalid");
  const args = ["-p", resume ? "--resume" : "--session-id", sessionId, "--output-format", "json", "--permission-mode", permissionMode];
  if (model) args.push("--model", model);
  if (effort && effort !== "default") args.push("--effort", effort);
  if (systemPrompt && !resume) args.push("--append-system-prompt", systemPrompt);
  for (const dir of addDirs) args.push("--add-dir", dir);
  args.push(prompt);
  return args;
}

/**
 * Runs one worker to completion. Resolves `{ exitCode, signal, timedOut, durationMs, logPath }`; never rejects for a
 * worker failure, so the controller decides from the handoff and the exit code.
 */
export function runWorker({ cwd, logPath, env = process.env, command = env.NMG_SDLC_CLAUDE ?? "claude", timeoutMs = WORKER_TIMEOUT_MS,
  signal, spawnProcess = spawn, now = Date.now, ...options }) {
  const args = workerArgs({ permissionMode: workerPermissionMode(env), ...options });
  mkdirSync(dirname(logPath), { recursive: true });
  const fd = openSync(logPath, "a");
  const startedAt = now();
  return new Promise((resolvePromise) => {
    let settled = false;
    let timedOut = false;
    const child = spawnProcess(command, args, { cwd, env: { ...env, NMG_SDLC_WORKER: "1" }, stdio: ["ignore", fd, fd] });
    const timer = setTimeout(() => { timedOut = true; child.kill("SIGTERM"); }, timeoutMs);
    timer.unref?.();
    const abort = () => child.kill("SIGTERM");
    signal?.addEventListener?.("abort", abort, { once: true });
    const finish = (exitCode, exitSignal) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener?.("abort", abort);
      try { closeSync(fd); } catch { /* already closed */ }
      resolvePromise({ exitCode, signal: exitSignal ?? null, timedOut, durationMs: now() - startedAt, logPath });
    };
    child.once("error", () => finish(127, null));
    child.once("close", (code, exitSignal) => finish(code ?? 1, exitSignal));
  });
}

export function workerLogPath(root, issue, role, index) {
  return join(root, ".nmg-sdlc", "execute", `${issue}-${role}-${index}.log`);
}
