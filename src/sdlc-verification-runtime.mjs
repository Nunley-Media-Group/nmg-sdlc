import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, readlinkSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { canonicalJson, DEFAULT_ENVIRONMENT_EXIT_CODES, DEFAULT_ENVIRONMENT_RETRIES, loadSteeringRuntime, PREPARED_BY_VERIFY, SteeringError, validationTier } from "./sdlc-steering-runtime.mjs";
import { acquireHeavySlot } from "./heavy-pool.mjs";
import { acquireExclusiveResource } from "./exclusive-resource.mjs";
import { globRegex, matches } from "./sdlc-glob.mjs";
import { fallbackPathsOf, rebaseTestId, selectionLines, selectTests, testIdPath } from "./sdlc-test-selection.mjs";
import { contentIds, dependencyDigest, readTestMap, readTestResults, recordTestMap, recordTestResults, testDependencies } from "./sdlc-test-map.mjs";
import { COVERAGE_ALL_ENV, COVERAGE_DEPENDENCIES_ENV, COVERAGE_OUTPUT_ENV, createCoverageOutput, loadTestCoverageConfig, readCoverageRun, removeCoverageOutput } from "./test-coverage.mjs";
import { CANCEL_GRACE_MS, terminateOwnedProcessGroup, terminateOwnedProcessGroupAfterLeaderLoss } from "./process-supervision.mjs";

const SAFE_ENV = ["HOME", "PATH", "TMPDIR", "TEMP", "TMP", "LANG", "LC_ALL", "CI"];
// `environment_failed`: the machine, not the change, failed (#797); the gate remediates and retries it in place.
const RESULT_STATUSES = new Set(["passed", "failed", "incomplete", "skipped", "not_applicable", "environment_failed"]);
// An implement-stage entry for a `preparedBy: "verify"` validation: not run, not a result, and it caps nothing.
const LEFT_FOR_VERIFY = "left_for_verify";
// The artifact warning of a manifest that registers no validation: the gate passes with nothing run, and says so.
const noValidationWarnings = () => [{ reasonCode: "no_validation_registered", summary: "steering/manifest.json registers no validation, so the gate ran nothing" }];
function hash(value) { return `sha256:${createHash("sha256").update(value).digest("hex")}`; }
// The last `size` characters of a stream, behind a marker that counts what was cut.
function tailBounded(value, size = 65536) {
  const text = String(value ?? "");
  return text.length <= size ? text : `[truncated ${text.length - size} characters]\n${text.slice(-size)}`;
}
// Test-runner failure lines: pytest FAILED/ERROR summaries, Jest ● titles and TAP `not ok` lines.
const FAILURE_LINE = /^(?:FAILED |ERROR |not ok(?:\s|$)|●)/;
function extractFailures(text) {
  const failures = [];
  for (const line of String(text ?? "").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!FAILURE_LINE.test(trimmed)) continue;
    failures.push(trimmed.slice(0, 500));
    if (failures.length === 100) break;
  }
  return failures;
}
// The full stdout and stderr of one command, written under the verification log directory behind an optional head (the
// status section of a failed coverage command); null when unwritable.
function writeCommandLog(request, stdout, stderr, head = "") {
  if (!request.logDir) return null;
  const artifact = `${request.logDir}/${request.validationId}.log`;
  try {
    const path = resolve(request.projectRoot, artifact);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, `${head}== stdout ==\n${stdout}\n== stderr ==\n${stderr}`, "utf8");
    return artifact;
  } catch { return null; }
}
// The stderr bytes a failed coverage command keeps: the end of a test runner's output is where its failure is reported.
const COVERAGE_STDERR_TAIL = 65536;
const COVERAGE_LOG_ID = "coverage-command";
// Terminal escape sequences (CSI colour and cursor codes, OSC hyperlinks and titles, other two-byte escapes) and the
// control bytes other than tab and line breaks, left out of the lines a summary quotes and the failure lines.
const TERMINAL_CODE = /\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)?|\x1b\[[0-?]*[ -/]*[@-~]|\x1b[@-Z\\-_]|[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g;
function fail(reasonCode, detail = "") { throw new SteeringError(reasonCode, detail); }
function git(projectRoot, args, allowFailure = false) {
  // Dirty identity hashes full binary diffs; the default 1 MiB buffer rejects ordinary large changes.
  const result = spawnSync("git", args, { cwd: projectRoot, encoding: "utf8", shell: false, maxBuffer: 1024 * 1024 * 1024 });
  if (result.error || (!allowFailure && result.status !== 0)) fail("steering_result_invalid", result.error?.message ?? result.stderr);
  return result;
}
function porcelainPaths(output) {
  const entries = output.split("\0");
  const paths = [];
  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index];
    if (!entry) continue;
    paths.push(entry.slice(3));
    if (/[RC]/.test(entry.slice(0, 2)) && entries[index + 1]) paths.push(entries[index += 1]);
  }
  return paths;
}
/**
 * The ref a change is diffed against: `origin/<baseRef>` when `baseRef` names a local branch that is an ancestor of its
 * remote-tracking ref (the local branch is stale), otherwise `baseRef` itself. A local branch that is ahead or
 * diverged is kept. No fetch is made here.
 */
export function freshestBaseRef(projectRoot, baseRef) {
  if (!/^[A-Za-z0-9._/-]+$/.test(String(baseRef)) || String(baseRef).startsWith("origin/") || String(baseRef).startsWith("refs/")) return baseRef;
  const remote = `refs/remotes/origin/${baseRef}`;
  const local = `refs/heads/${baseRef}`;
  const exists = (ref) => git(projectRoot, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`], true).status === 0;
  if (!exists(remote)) return baseRef;
  if (!exists(local)) return remote;
  return git(projectRoot, ["merge-base", "--is-ancestor", local, remote], true).status === 0 ? remote : baseRef;
}
export function changedPaths(projectRoot, baseRef) {
  // Without rename detection a committed rename lists its source as well as its target, so a moved file still counts.
  const committed = git(projectRoot, ["diff", "--name-only", "--no-renames", "-z", `${baseRef}...HEAD`]).stdout.split("\0");
  // Every untracked file is listed, never its collapsed directory, so each one is coverage-checked.
  const dirty = porcelainPaths(git(projectRoot, ["status", "--porcelain=v1", "-z", "--untracked-files=all"]).stdout);
  return [...new Set([...committed, ...dirty].filter(Boolean).map((path) => path.split("\\").join("/")))].sort();
}
function walk(root, prefix = "") {
  if (!existsSync(root)) return [];
  return readdirSync(root, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name, "en")).flatMap((entry) => {
    const relativePath = prefix ? `${prefix}/${entry.name}` : entry.name;
    return entry.isDirectory() ? walk(join(root, entry.name), relativePath) : [relativePath];
  });
}
export function evaluateCondition(when, { projectRoot, paths }) {
  if (when.kind === "always") return true;
  if (when.kind === "changed_paths") return paths.some((path) => matches(path, when.include) && !(when.exclude && matches(path, when.exclude)));
  if (when.kind === "path_exists") return existsSync(resolve(projectRoot, when.path));
  if (when.kind === "glob_exists") return walk(resolve(projectRoot, when.root)).some((path) => globRegex(when.pattern).test(path));
  fail("steering_condition_invalid");
}
// Every spec shape counts (#824): the one-file `spec.md`, or a feature's documents, whichever exist.
const SPEC_FILES = ["design.md", "feature.gherkin", "requirements.md", "spec.md", "tasks.md"];
function specHash(specDir) {
  if (!specDir) return null;
  return hash(SPEC_FILES.filter((name) => existsSync(join(specDir, name))).map((name) => `${name}\0${readFileSync(join(specDir, name))}`).join("\0"));
}
function hashUntrackedPath(projectRoot, relativePath) {
  const absolute = resolve(projectRoot, relativePath);
  const stat = lstatSync(absolute);
  if (stat.isSymbolicLink()) return `${relativePath}\0symlink\0${readlinkSync(absolute)}`;
  if (stat.isDirectory()) {
    return readdirSync(absolute, { withFileTypes: true })
      .sort((left, right) => left.name.localeCompare(right.name, "en"))
      .map((entry) => hashUntrackedPath(projectRoot, `${relativePath.replace(/\/$/, "")}/${entry.name}`))
      .join("\0");
  }
  if (stat.isFile()) return `${relativePath}\0${hash(readFileSync(absolute))}`;
  return `${relativePath}\0other`;
}
function dirtyIdentity(projectRoot) {
  const status = git(projectRoot, ["status", "--porcelain=v1", "-z"]).stdout;
  if (!status) return { treeState: "clean", dirtyDiffHash: null };
  const staged = git(projectRoot, ["diff", "--cached", "--binary"]).stdout;
  const unstaged = git(projectRoot, ["diff", "--binary"]).stdout;
  const untracked = porcelainPaths(status).filter((path) => status.includes(`?? ${path}\0`)).sort()
    .map((path) => hashUntrackedPath(projectRoot, path)).join("\0");
  return { treeState: "dirty", dirtyDiffHash: hash(`${staged}\0${unstaged}\0${untracked}`) };
}
function headShaOf(projectRoot) { return git(projectRoot, ["rev-parse", "HEAD"]).stdout.trim(); }
function identity(projectRoot, specDir, runtime, validation) {
  const headSha = headShaOf(projectRoot);
  return Object.freeze({ headSha, ...dirtyIdentity(projectRoot), specHash: specDir ? specHash(specDir) : null, steeringHash: runtime.steeringHash, validationConfigHash: hash(canonicalJson(validation)) });
}
// --- Host requirements (#746) -------------------------------------------------------------------------------------

const BUILTIN_PROBES = Object.freeze({
  // The nmg-sdlc hooks module sets NMG_SDLC_PLUGIN_ROOT at session start, so its presence means hooks modules run here.
  hooks: (env) => typeof env.NMG_SDLC_PLUGIN_ROOT === "string" && env.NMG_SDLC_PLUGIN_ROOT !== "" ? { program: "claude", args: ["--version"] } : null,
  tmux: () => ({ program: "tmux", args: ["-V"] }),
  docker: () => ({ program: "docker", args: ["info"] }),
});
const capabilityCache = new Map();

/**
 * The capabilities in `requires` this host lacks. A built-in is probed by its fixed command; a project capability by
 * the probe steering names, run from the project root. A probe that exits 0 within 20 s means present. Results are
 * cached per process and project.
 */
export function missingCapabilities(runtime, requires, { env = process.env, probe = spawnSync } = {}) {
  const missing = [];
  for (const name of requires ?? []) {
    const key = `${runtime?.projectRoot ?? ""}\0${name}`;
    if (!capabilityCache.has(key)) {
      const command = Object.hasOwn(BUILTIN_PROBES, name) ? BUILTIN_PROBES[name](env) : runtime?.capabilities?.[name] ?? null;
      let present = false;
      if (command) {
        try {
          const result = probe(command.program, command.args ?? [], {
            cwd: resolve(runtime?.projectRoot ?? ".", command.cwd ?? "."), encoding: "utf8", timeout: 20_000, stdio: "ignore",
          });
          present = result?.status === 0;
        } catch { present = false; }
      }
      capabilityCache.set(key, present);
    }
    if (!capabilityCache.get(key)) missing.push(name);
  }
  return missing;
}

function resultEnvelope(status, summary, requestIdentity, evidence = []) { return { schemaVersion: 1, status, summary, identity: requestIdentity, evidence }; }
function validateProviderResult(result, requestIdentity) {
  if (!result || typeof result !== "object" || Array.isArray(result) || Object.keys(result).sort().join("\0") !== ["evidence", "identity", "schemaVersion", "status", "summary"].sort().join("\0") || result.schemaVersion !== 1 || !RESULT_STATUSES.has(result.status) || typeof result.summary !== "string" || !result.summary || !Array.isArray(result.evidence)) fail("steering_result_invalid");
  if (canonicalJson(result.identity) !== canonicalJson(requestIdentity)) fail("steering_evidence_stale");
  if (result.status === "passed" && result.evidence.length === 0) fail("steering_result_invalid");
  return result;
}
function commandProvider(request) {
  return new Promise((resolveResult) => {
    const { program, cwd, env } = request.config;
    // A change-tier selection replaces the arguments with the ones that run only the selected tests.
    const args = request.command?.args ?? request.config.args;
    const absoluteCwd = resolve(request.projectRoot, cwd || ".");
    if (!(absoluteCwd === request.projectRoot || absoluteCwd.startsWith(`${request.projectRoot}/`))) return resolveResult(resultEnvelope("incomplete", "command cwd escapes project", request.identity));
    if (request.signal?.aborted) return resolveResult(resultEnvelope("incomplete", "command cancelled", request.identity));
    const childEnv = Object.fromEntries(SAFE_ENV.filter((key) => process.env[key] !== undefined).map((key) => [key, process.env[key]]));
    for (const key of env) if (process.env[key] !== undefined) childEnv[key] = process.env[key];
    // The gate's own variables: where to write case results and which cases to run (#799).
    Object.assign(childEnv, request.extraEnv ?? {});
    let stdout = ""; let stderr = ""; let settled = false; let terminalOverride = null;
    let child;
    const settle = (result) => {
      if (settled) return;
      settled = true;
      if (request.signal) request.signal.removeEventListener("abort", cancel);
      resolveResult(result);
    };
    const failureLines = () => extractFailures(`${stdout}\n${stderr}`);
    const evidence = (summary, exitCode = null) => [{
      kind: "command",
      summary,
      exitCode,
      artifact: writeCommandLog(request, stdout, stderr),
      headSha: request.identity.headSha,
      stdout: tailBounded(stdout),
      stderr: tailBounded(stderr),
      failures: failureLines(),
    }];
    // The envelope names the first failure lines, so the gate summary shows them without opening the log.
    const named = (summary) => {
      const failures = failureLines();
      return failures.length ? `${summary}; failures: ${failures.slice(0, 10).join(" | ")}` : summary;
    };
    // A cancelled command gets SIGTERM and a bounded grace before the kill, so a shell's EXIT trap releases its locks.
    const stop = async (leaderLost = false) => {
      const cleanup = await (leaderLost ? terminateOwnedProcessGroupAfterLeaderLoss(child) : terminateOwnedProcessGroup(child, { graceMs: CANCEL_GRACE_MS }));
      if (!cleanup.ok) {
        child.stdout?.destroy();
        child.stderr?.destroy();
        child.unref?.();
      }
      return cleanup;
    };
    const cancel = async () => {
      if (settled || terminalOverride) return;
      terminalOverride = "cancelled";
      const cleanup = await stop();
      settle(resultEnvelope("incomplete", cleanup.ok ? "command cancelled" : `command cancellation cleanup failed: ${cleanup.error.message}`, request.identity, evidence(`${program} ${args.join(" ")} cancelled`)));
    };
    try {
      child = (request.spawnCommand ?? spawn)(program, args, { cwd: absoluteCwd, env: childEnv, shell: false, detached: process.platform !== "win32", stdio: ["ignore", "pipe", "pipe"] });
    } catch (error) {
      return settle(resultEnvelope("incomplete", `command launch failed: ${error.message}`, request.identity));
    }
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.on("error", (error) => {
      if (!terminalOverride) settle(resultEnvelope("incomplete", `command launch failed: ${error.message}`, request.identity));
    });
    const completed = (code, signal) => {
      if (typeof code === "number") {
        return resultEnvelope(code === 0 ? "passed" : "failed", named(`command exited ${code}`), request.identity, evidence(`${program} ${args.join(" ")} exited ${code}${signal ? ` (${signal})` : ""}`, code));
      }
      if (signal) {
        return resultEnvelope("failed", named(`command exited by signal ${signal}`), request.identity, evidence(`${program} ${args.join(" ")} exited by signal ${signal}`));
      }
      return resultEnvelope("incomplete", "command process lost", request.identity, evidence(`${program} ${args.join(" ")} process lost`));
    };
    const lost = async (code, signal) => {
      if (terminalOverride || settled) return;
      terminalOverride = "process_lost";
      const cleanup = await stop(true);
      settle(cleanup.ok ? completed(code, signal) : resultEnvelope("incomplete", `command process-loss cleanup failed: ${cleanup.error.message}`, request.identity, evidence(`${program} ${args.join(" ")} process lost`)));
    };
    // close can be held open indefinitely by a descendant after leader loss.
    child.once("exit", (code, signal) => {
      if (typeof code !== "number") void lost(code, signal);
    });
    child.once("close", (code, signal) => {
      if (terminalOverride || settled) return;
      if (typeof code === "number") settle(completed(code, signal));
      else void lost(code, signal);
    });
    if (request.signal) request.signal.addEventListener("abort", cancel, { once: true });
    if (request.signal?.aborted) void cancel();
  });
}
function artifactProvider(request) {
  const path = resolve(request.projectRoot, request.config.path);
  if (!(path === request.projectRoot || path.startsWith(`${request.projectRoot}/`))) return resultEnvelope("incomplete", "artifact path escapes project", request.identity);
  if (!existsSync(path) || !statSync(path).isFile()) return resultEnvelope("failed", "artifact missing", request.identity);
  const content = readFileSync(path);
  for (const check of request.config.checks) {
    if (check === "nonempty" && content.length === 0) return resultEnvelope("failed", "artifact empty", request.identity);
    if (check === "json") { try { JSON.parse(content); } catch { return resultEnvelope("failed", "artifact is not JSON", request.identity); } }
    if (typeof check === "object" && check?.kind === "sha256" && hash(content) !== check.value) return resultEnvelope("failed", "artifact hash mismatch", request.identity);
    if (typeof check === "object" && check?.kind === "contains" && !content.toString("utf8").includes(check.value)) return resultEnvelope("failed", "artifact content mismatch", request.identity);
  }
  return resultEnvelope("passed", "artifact checks passed", request.identity, [{ kind: "artifact", summary: request.config.path, artifact: request.config.path }]);
}
function externalProvider(request) {
  const path = resolve(request.projectRoot, request.config.path);
  if (!(path === request.projectRoot || path.startsWith(`${request.projectRoot}/`)) || !existsSync(path)) return resultEnvelope("incomplete", "external evidence missing", request.identity);
  try { return validateProviderResult(JSON.parse(readFileSync(path, "utf8")), request.identity); } catch (error) { return resultEnvelope("incomplete", error.reasonCode ?? "external evidence malformed", request.identity); }
}
function deepFreeze(value) {
  if (!value || typeof value !== "object" || Object.isFrozen(value) || value instanceof AbortSignal) return value;
  for (const child of Object.values(value)) deepFreeze(child);
  return Object.freeze(value);
}

function withoutChangedPaths({ changedPaths: _changedPaths, ...request }) { return request; }
function providerRequest(value, signal, spawnCommand) {
  Object.defineProperties(value, {
    signal: { value: signal, enumerable: false },
    spawnCommand: { value: spawnCommand, enumerable: false },
  });
  return deepFreeze(value);
}

async function invokeProvider(runtime, validation, request) {
  if (validation.provider === "builtin.command") return commandProvider(request);
  if (validation.provider === "builtin.artifact") return artifactProvider(request);
  if (validation.provider === "builtin.external-evidence") return externalProvider(request);
  if (request.signal?.aborted) {
    const error = new Error("provider cancelled");
    error.reasonCode = "cancelled";
    throw error;
  }
  const providerPromise = Promise.resolve().then(
    () => runtime.providers.get(validation.provider).handler(request),
  );
  providerPromise.catch(() => {});
  if (!request.signal) return providerPromise;
  let cancel;
  try {
    return await Promise.race([
      providerPromise,
      new Promise((_, reject) => {
        cancel = () => {
          const error = new Error("provider cancelled");
          error.reasonCode = "cancelled";
          reject(error);
        };
        request.signal.addEventListener("abort", cancel, { once: true });
        if (request.signal.aborted) cancel();
      }),
    ]);
  } finally {
    request.signal.removeEventListener("abort", cancel);
  }
}
export function validationResultCoverage(validations, results) {
  const declaredIds = validations.map(({ id }) => id);
  const declared = new Set(declaredIds);
  const counts = new Map();
  const unknown = [];
  for (const { id } of results) {
    counts.set(id, (counts.get(id) ?? 0) + 1);
    if (!declared.has(id) && !unknown.includes(id)) unknown.push(id);
  }
  const missing = declaredIds.filter((id) => !counts.has(id));
  const duplicate = [...counts]
    .filter(([, count]) => count > 1)
    .map(([id]) => id);
  return {
    declared: declaredIds.length,
    recorded: results.length,
    complete: missing.length === 0 && duplicate.length === 0 && unknown.length === 0,
    missing,
    duplicate,
    unknown,
  };
}

const CEILING_RANK = Object.freeze({ Fail: 1, Incomplete: 2 });
/** The worse of two ceilings: `Incomplete` over `Fail` over null, as `verificationCeiling` orders them. */
function worseCeiling(first, second) {
  return (CEILING_RANK[second] ?? 0) > (CEILING_RANK[first] ?? 0) ? second : first;
}
export function verificationCeiling(results, coverage = { complete: true }) {
  if (!coverage.complete) return "Incomplete";
  const required = results.filter((result) => result.required && result.applicable && result.effectiveStatus !== LEFT_FOR_VERIFY);
  if (required.some((result) => result.effectiveStatus === "incomplete")) return "Incomplete";
  if (required.some((result) => result.effectiveStatus !== "passed")) return "Fail";
  return null;
}
function writeVerificationArtifact(root, issue, artifact) {
  const path = join(root, ".nmg-sdlc", "verification", `${issue}.json`);
  mkdirSync(dirname(path), { recursive: true });
  const temporary = `${path}.${process.pid}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(artifact, null, 2)}\n`, "utf8");
  renameSync(temporary, path);
}
function setupIdentity(root, specDir, runtime) {
  let headSha = null;
  let currentSpecHash = null;
  try { headSha = git(root, ["rev-parse", "HEAD"]).stdout.trim(); } catch {}
  try { currentSpecHash = specDir ? specHash(specDir) : null; } catch {}
  return { headSha, steeringHash: runtime?.steeringHash ?? null, specHash: currentSpecHash };
}
/** Whether a validation runs in a `tier` run. A project that declares no tier runs everything in either. */
export function runsInTier(tiered, validation, tier) {
  return !tiered || validationTier(validation) === tier;
}
const COVERAGE_TIMEOUT_MS = 60 * 60 * 1000;
/** The most coverage-report bytes read; a larger report fails the coverage check. */
const MAX_COVERAGE_OUTPUT = 256 * 1024 * 1024;
/**
 * Runs the coverage command off the event loop in its own process group with the scrubbed environment, and stops
 * the whole group on abort, timeout or an oversized report. Resolves `{ status, signal, stdout, stderr, stderrTruncated,
 * error?, cancelled?, timedOut?, overflow? }`, where `stderr` is the last COVERAGE_STDERR_TAIL bytes and
 * `stderrTruncated` counts the bytes dropped before them.
 */
export function runCoverageCommand(program, args, { cwd, env, timeout, maxOutput = MAX_COVERAGE_OUTPUT, signal }) {
  return new Promise((resolvePromise) => {
    if (signal?.aborted) { resolvePromise({ status: null, signal: null, stdout: "", stderr: "", cancelled: true }); return; }
    let child;
    try { child = spawn(program, args, { cwd, env, shell: false, detached: process.platform !== "win32", stdio: ["ignore", "pipe", "pipe"] }); }
    catch (error) { resolvePromise({ status: null, signal: null, stdout: "", stderr: "", error }); return; }
    const out = [];
    const err = [];
    let size = 0;
    let errSize = 0;
    let errDropped = 0;
    let stopped = null;
    let settled = false;
    let timer = null;
    const text = (parts) => Buffer.concat(parts).toString("utf8");
    const onAbort = () => { void stop("cancelled"); };
    const finish = (value) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      resolvePromise({ stdout: text(out), stderr: text(err), stderrTruncated: errDropped, ...value, ...(stopped ? { [stopped]: true } : {}) });
    };
    let leaderExited = false;
    // Signals the whole group, even after the leader exited while a descendant holds its pipes, then settles at once:
    // a descendant that keeps stdout open never holds the gate or its heavy-job slot.
    const stop = async (reason) => {
      if (stopped || settled) return;
      stopped = reason;
      // Cancellation gives the group SIGTERM and a bounded grace first; a timeout or an oversized report kills at once.
      const cleanup = leaderExited ? terminateOwnedProcessGroupAfterLeaderLoss(child)
        : terminateOwnedProcessGroup(child, { graceMs: reason === "cancelled" ? CANCEL_GRACE_MS : 0 });
      child.stdout?.destroy();
      child.stderr?.destroy();
      child.unref?.();
      const result = await cleanup;
      finish({ status: null, signal: null, ...(result.ok ? {} : { error: result.error }) });
    };
    child.once("exit", () => { leaderExited = true; });
    child.stdout.on("data", (chunk) => { size += chunk.length; if (size <= maxOutput) out.push(chunk); else void stop("overflow"); });
    // Keeps the last COVERAGE_STDERR_TAIL bytes, dropping the oldest, so a failure reported at the end is never cut.
    child.stderr.on("data", (chunk) => {
      err.push(chunk);
      errSize += chunk.length;
      while (errSize > COVERAGE_STDERR_TAIL) {
        const drop = Math.min(err[0].length, errSize - COVERAGE_STDERR_TAIL);
        err[0] = err[0].subarray(drop);
        if (err[0].length === 0) err.shift();
        errSize -= drop;
        errDropped += drop;
      }
      // A cut never starts inside a UTF-8 character: its continuation bytes are cut with it.
      while (errDropped > 0 && err.length && (err[0][0] & 0xc0) === 0x80) {
        err[0] = err[0].subarray(1);
        if (err[0].length === 0) err.shift();
        errSize -= 1;
        errDropped += 1;
      }
    });
    child.on("error", (error) => finish({ status: null, signal: null, error }));
    child.on("close", (status, closeSignal) => finish({ status, signal: closeSignal }));
    if (timeout) timer = setTimeout(() => { void stop("timedOut"); }, timeout);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}
// --- The gate (#820, #797, #799, #801) ------------------------------------------------------------------------------

/** The environment variable naming the file a command writes its per-case results to (#799). */
export const CASE_RESULTS_ENV = "NMG_SDLC_CASE_RESULTS";
/** The environment variable naming the cases a command runs, one id per line (#799). */
export const ONLY_CASES_ENV = "NMG_SDLC_ONLY_CASES";
const ENVIRONMENT_BACKOFF_MS = [10_000, 30_000, 60_000, 60_000, 60_000];
const pause = (ms) => new Promise((resolveSleep) => { setTimeout(resolveSleep, ms); });

function readJsonFile(path) {
  try { return JSON.parse(readFileSync(path, "utf8")); } catch { return null; }
}
/** The previous artifact of `key`, for carrying results and case plans; null when unreadable. */
function priorArtifact(root, key) {
  const artifact = readJsonFile(join(root, ".nmg-sdlc", "verification", `${key}.json`));
  return artifact?.schemaVersion === 1 && !artifact.runtimeError && Array.isArray(artifact.results) ? artifact : null;
}
/** The paths that differ between `fromHead` and the working tree, or null when `fromHead` is not an ancestor. */
function changedSince(root, fromHead) {
  if (!/^[0-9a-f]{40}$/.test(fromHead ?? "")) return null;
  if (git(root, ["merge-base", "--is-ancestor", fromHead, "HEAD"], true).status !== 0) return null;
  const committed = git(root, ["diff", "--name-only", "--no-renames", "-z", fromHead, "HEAD"]).stdout.split("\0");
  const dirty = porcelainPaths(git(root, ["status", "--porcelain=v1", "-z", "--untracked-files=all"]).stdout);
  return [...new Set([...committed, ...dirty].filter(Boolean))].filter((path) => !path.startsWith(".nmg-sdlc/")).sort();
}
/** A case results file `{ version: 1, cases: [{ id, status, sources? }] }`, or null. */
function readCaseResults(path) {
  const value = readJsonFile(path);
  if (value?.version !== 1 || !Array.isArray(value.cases)) return null;
  const cases = value.cases.filter((item) => item && typeof item.id === "string" && item.id && ["passed", "failed", "skipped"].includes(item.status))
    .map((item) => ({ id: item.id, status: item.status, sources: Array.isArray(item.sources) ? item.sources.filter((glob) => typeof glob === "string") : [] }));
  return cases.length ? cases : null;
}
/** Whether a validation's result could change when `path` changes: its `changed_paths` condition and the sources of the
 * surfaces bound to it. A validation that declares neither depends on every path. */
function dependsOnPath(runtime, validation, path) {
  const conditioned = validation.when.kind === "changed_paths";
  const sources = runtime.surfaces.filter((surface) => surface.validations.includes(validation.id)).flatMap((surface) => surface.sources);
  if (!conditioned && !sources.length) return true;
  return (conditioned && matches(path, validation.when.include) && !(validation.when.exclude && matches(path, validation.when.exclude)))
    || matches(path, sources);
}
/** The tests of a coverage report that failed: any outcome ending `:failed`, or a suite that did not run. */
export function failedReportTests(report) {
  return report.tests.filter((test) => test.outcomes.some((outcome) => /:(failed|error)$/.test(outcome))).map((test) => test.id);
}
export function runCoverageEnv(envKeys, extra) {
  const env = Object.fromEntries(SAFE_ENV.filter((key) => process.env[key] !== undefined).map((key) => [key, process.env[key]]));
  for (const key of envKeys) if (process.env[key] !== undefined) env[key] = process.env[key];
  return { ...env, ...extra };
}
/** The salt of every per-test result digest: the steering and the coverage configuration the test ran under. */
export function coverageSalt(runtime, coverageConfig) {
  return `${runtime.steeringHash}\0${coverageConfig ? canonicalJson(coverageConfig) : ""}`;
}
/** Records what one coverage report says: each test's place in the map, and the result of every test whose
 * dependencies are known, with the digest of those dependencies at the working tree. */
export function recordCoverageReport(root, report, { salt, failedTests = [], headSha = null }) {
  recordTestMap(root, report.tests);
  const deps = report.tests.map((test) => ({ test, deps: testDependencies(test) }));
  const ids = contentIds(root, deps.flatMap((item) => item.deps));
  recordTestResults(root, deps.filter(({ test }) => test.dependenciesKnown === true).map(({ test, deps: list }) => ({ id: test.id,
    digest: dependencyDigest(list, ids, salt), status: failedTests.includes(test.id) ? "failed" : "passed", headSha })));
}

/**
 * Runs the steering validations of one gate and writes `.nmg-sdlc/verification/<issue>.json` (or `full.json`).
 *
 * Selection is deterministic (#820): the opted-in suites run the tests `selectTests` picks, through the project's
 * per-test coverage command, so one run gives each test's result and its coverage; that coverage updates the repository's
 * test map. A test whose dependencies have the content they had when it last passed is not run again. Validations run
 * concurrently where steering allows (#801), machine failures are remediated and retried in place (#797), and commands
 * that report cases rerun only failed and affected cases, retrying a failed case once (#799).
 */
export async function runSteeringValidations({ projectRoot, issue, specDir, baseRef = "main", verificationRunId = null, signal, spawnCommand,
  tier: requestedTier = "pre-merge", acquireSlot = acquireHeavySlot, acquireExclusive = acquireExclusiveResource, runCoverage = runCoverageCommand, reuse = true, stage = null,
  namedTests = {}, onExplain = () => {}, limits = {}, sleep = pause } = {}) {
  const root = resolve(projectRoot);
  const implementStage = stage === "implement";
  const tier = requestedTier === "full" ? "full" : "change";
  const recordedTier = tier === "full" ? "full" : "pre-merge";
  const whole = tier === "full" && (issue === undefined || issue === null);
  const key = whole ? "full" : issue;
  const logDir = `.nmg-sdlc/verification/${key}`;
  let runtime;
  try {
    runtime = await loadSteeringRuntime(root);
    const startedAt = Date.now();
    const diffBase = whole ? baseRef : freshestBaseRef(root, baseRef);
    const paths = whole ? [] : changedPaths(root, diffBase);
    const headSha = headShaOf(root);
    const clean = dirtyIdentity(root).treeState === "clean";
    const prior = !whole && reuse && tier === "change" ? priorArtifact(root, key) : null;
    const sincePrior = prior ? (prior.identity?.headSha === headSha ? [] : changedSince(root, prior.identity?.headSha)) : null;
    const applies = (validation) => runsInTier(runtime.tiered, validation, tier)
      && ((whole && validation.when.kind === "changed_paths") || evaluateCondition(validation.when, { projectRoot: root, paths }));
    const explain = (text) => { try { onExplain(text); } catch { /* printing is advisory */ } };
    const base = (validation) => ({ id: validation.id, provider: validation.provider, required: validation.required, tier: validation.tier ?? null, selection: null });
    const verificationOf = () => (verificationRunId && !whole ? { runId: verificationRunId, issue: Number(issue),
      specPath: specDir ? relative(root, resolve(specDir)).split("\\").join("/") : null } : null);
    const requestFor = (validation, { args = null, env = {} } = {}) => providerRequest({
      schemaVersion: 1, validationId: validation.id, projectRoot: root, logDir, config: structuredClone(validation.config),
      ...(args ? { command: { args } } : {}), ...(Object.keys(env).length ? { extraEnv: env } : {}),
      identity: identity(root, specDir, runtime, validation), verification: verificationOf(),
    }, signal, spawnCommand);

    // --- Selection --------------------------------------------------------------------------------------------------
    const opted = runtime.validations.filter((validation) => validation.selection === true && applies(validation) && !(implementStage && validation.preparedBy === PREPARED_BY_VERIFY));
    const coverageRun = opted.filter((validation) => validation.afterCoverage !== true);
    let coverageConfig = null;
    let coverageState = null;
    try {
      const loaded = loadTestCoverageConfig(root);
      if (loaded.missing) coverageState = "steering/test-coverage.json is missing"; else coverageConfig = loaded.config;
    } catch (error) { coverageState = `steering/test-coverage.json is invalid: ${String(error.message).slice(0, 300)}`; }
    let selection = null;
    let map = { version: 1, tests: {} };
    if (tier === "change" && !whole && runtime.selection && opted.length) {
      map = coverageConfig ? readTestMap(root) : map;
      selection = selectTests({ root, runtime, paths, map, named: namedTests });
      if (!coverageConfig && !selection.whole && (selection.tests.length || Object.keys(selection.ruleTests).length)) {
        // Without a per-test coverage command nothing records which test reaches which file, so the suites run whole.
        selection = { ...selection, whole: true, wholeReasons: [...selection.wholeReasons, `no_coverage_command: ${coverageState}`] };
      }
      // A new file is placed in the map before any test runs; the run's own coverage then replaces the placement.
      const provisional = Object.entries(selection.provisional);
      if (provisional.length && coverageConfig) {
        recordTestMap(root, provisional.map(([test, files]) => ({ id: test, file: testIdPath(test) ?? test,
          lines: Object.fromEntries([...(map.tests[test]?.deps ?? []), ...files].map((file) => [file, []])), dependenciesKnown: false })));
      }
    }
    // Per-test reuse: a selected test whose dependencies have the content they had when it passed is not run again.
    const salt = coverageSalt(runtime, coverageConfig);
    const reusedTests = [];
    let toRun = selection && !selection.whole ? [...selection.tests] : [];
    if (selection && !selection.whole && reuse && coverageConfig && toRun.length) {
      const results = readTestResults(root);
      const known = toRun.filter((test) => map.tests[test]?.known && results[test]?.status === "passed");
      const ids = contentIds(root, known.flatMap((test) => map.tests[test].deps));
      for (const test of known) {
        if (results[test].digest === dependencyDigest(map.tests[test].deps, ids, salt)) reusedTests.push(test);
      }
      toRun = toRun.filter((test) => !reusedTests.includes(test));
    }
    if (selection) for (const line of selectionLines(selection, { reused: reusedTests })) explain(`#${issue}: ${line}`);

    // --- Running one validation -------------------------------------------------------------------------------------
    const environmentCodes = (validation) => validation.environmentExitCodes ?? DEFAULT_ENVIRONMENT_EXIT_CODES;
    const runPreflight = async (validation, command) => {
      const request = requestFor({ ...validation, id: `${validation.id}.${command}`, config: { ...validation[command], env: validation[command].env ?? [] } });
      const result = await commandProvider(request);
      return result.status === "passed";
    };
    /** Whether a provider result says the machine, not the change, failed. */
    const environmental = (validation, result) => result?.status === "environment_failed"
      || (validation.provider === "builtin.command" && result?.status === "failed" && environmentCodes(validation).includes(result.evidence?.[0]?.exitCode));
    /** Runs a provider with preflight, environment classification and bounded remediation and retry (#797). */
    const attempt = async (validation, request) => {
      const retries = validation.environmentRetries ?? DEFAULT_ENVIRONMENT_RETRIES;
      const notes = [];
      for (let attemptNumber = 0; ; attemptNumber += 1) {
        let result;
        if (validation.preflight && !(await runPreflight(validation, "preflight"))) {
          result = resultEnvelope("environment_failed", `preflight failed for ${validation.id}`, request.identity, [{ kind: "preflight", summary: "preflight command did not pass" }]);
        } else {
          result = await invokeProvider(runtime, validation, request);
          if (!String(validation.provider).startsWith("builtin.")) result = validateProviderResult(result, request.identity);
        }
        if (!environmental(validation, result)) return { result, environment: notes.length ? { failures: notes } : null };
        notes.push(result.summary);
        if (attemptNumber >= retries || signal?.aborted) {
          const log = result.evidence?.[0]?.artifact;
          return { result: resultEnvelope("incomplete", `environment_failed: ${validation.id} failed for the machine ${notes.length} time${notes.length === 1 ? "" : "s"}${log ? `; log: ${log}` : ""}`,
            request.identity, result.evidence ?? []), environment: { failures: notes, exhausted: true } };
        }
        if (validation.remediate) await runPreflight(validation, "remediate");
        await sleep(ENVIRONMENT_BACKOFF_MS[attemptNumber] ?? 60_000);
      }
    };
    const heavyFor = async (validation, label = validation.id, cost = validation.heavy) => {
      if (!(cost === true || Number.isSafeInteger(cost))) return null;
      return acquireSlot({ label: whole ? `${label} (full)` : `${label} (#${issue})`, projectRoot: root, issue: whole ? null : Number(issue),
        cost: cost === true ? null : cost, signal });
    };
    /** Waits for the validation's exclusive resource (#833). The wait is before the command and before heavy-job
     * capacity, so no limit of the command counts it and a gate that waits for a device holds no pool capacity.
     * The implement-stage run is inside a worker that has a time limit, so it never waits: it resolves null when the
     * resource is in use, and the validation is left for the gate the controller runs, whose wait has no limit. */
    const exclusiveFor = async (validation) => {
      if (typeof validation.exclusive !== "string") return null;
      return acquireExclusive({ wait: !implementStage, name: validation.exclusive, label: whole ? `${validation.id} (full)` : `${validation.id} (#${issue})`, projectRoot: root,
        issue: whole ? null : Number(issue), signal,
        onWait: (holder) => explain(`${whole ? "full" : `#${issue}`}: ${validation.id} waits for the exclusive resource ${validation.exclusive}, held by ${holder.label} (pid ${holder.pid})`) });
    };
    const caseFile = (validation) => resolve(root, logDir, `${validation.id}.cases.json`);
    /** Runs one ordinary validation (not the coverage run). */
    const execute = async (validation) => {
      if (implementStage && validation.preparedBy === PREPARED_BY_VERIFY) {
        return { ...base(validation), applicable: true, effectiveStatus: LEFT_FOR_VERIFY, preparedBy: PREPARED_BY_VERIFY, request: requestFor(validation), result: null };
      }
      // A surface-bound validation runs only when a changed path reaches one of its surfaces.
      const bound = runtime.surfaces.filter((surface) => surface.validations.includes(validation.id));
      if (!whole && tier === "change" && bound.length && !paths.some((path) => bound.some((surface) => matches(path, surface.sources)))) {
        const request = requestFor(validation);
        return { ...base(validation), applicable: true, effectiveStatus: "passed", selection: { reason: "surface_not_selected" }, request,
          result: resultEnvelope("passed", "no bound surface is reached by this change", request.identity, [{ kind: "selection", summary: "surface_not_selected", headSha }]) };
      }
      const earlier = prior?.results.find((entry) => entry.id === validation.id && entry.applicable);
      const sameConfig = earlier?.result?.identity?.validationConfigHash === hash(canonicalJson(validation))
        && earlier?.result?.identity?.steeringHash === runtime.steeringHash;
      // A passed result carries to this head when nothing it depends on changed since the head it passed at.
      if (earlier?.effectiveStatus === "passed" && earlier.result?.status === "passed" && sameConfig && clean && sincePrior
        && !["builtin.artifact", "builtin.external-evidence"].includes(validation.provider)
        && !sincePrior.some((path) => dependsOnPath(runtime, validation, path))) {
        const request = requestFor(validation);
        return { ...base(validation), applicable: true, effectiveStatus: "passed", request,
          carried: { fromHeadSha: earlier.carried?.fromHeadSha ?? prior.identity.headSha, generatedAt: prior.generatedAt ?? null },
          result: { ...earlier.result, identity: request.identity }, ...(earlier.cases ? { cases: earlier.cases } : {}) };
      }
      const missing = missingCapabilities(runtime, validation.requires);
      if (missing.length > 0) {
        const request = requestFor(validation);
        const summary = `unavailable_here: this host lacks ${missing.join(", ")}`;
        return { ...base(validation), applicable: true, effectiveStatus: "incomplete", unavailableHere: { missing }, request,
          result: resultEnvelope("incomplete", summary, request.identity, [{ kind: "host", summary }]) };
      }
      // Case plan (#799): rerun the failed cases and every case whose sources changed since it passed.
      const command = validation.provider === "builtin.command";
      const ruleTests = selection?.ruleTests?.[validation.id] ?? [];
      let onlyCases = null;
      let keptCases = [];
      if (command && earlier?.cases?.length && sameConfig && sincePrior) {
        const fallback = fallbackPathsOf(runtime);
        const doubt = sincePrior.some((path) => matches(path, fallback));
        const affected = earlier.cases.filter((item) => doubt || item.status !== "passed" || !item.sources.length
          || sincePrior.some((path) => matches(path, item.sources)));
        keptCases = earlier.cases.filter((item) => !affected.includes(item)).map((item) => ({ ...item, passedAt: item.passedAt ?? prior.identity.headSha }));
        if (!affected.length && !ruleTests.length) {
          const request = requestFor(validation);
          return { ...base(validation), applicable: true, effectiveStatus: "passed", request, cases: keptCases,
            carried: { fromHeadSha: prior.identity.headSha, generatedAt: prior.generatedAt ?? null, cases: keptCases.length },
            result: resultEnvelope("passed", `no case is affected since ${prior.identity.headSha.slice(0, 12)}`, request.identity, [{ kind: "cases", summary: `${keptCases.length} cases reused` }]) };
        }
        onlyCases = affected.map((item) => item.id);
      }
      const args = command && ruleTests.length && !onlyCases ? validation.config.args.concat(ruleTests.map((test) => rebaseTestId(test, validation.config.cwd))) : null;
      const env = command ? { [CASE_RESULTS_ENV]: caseFile(validation), ...(onlyCases ? { [ONLY_CASES_ENV]: onlyCases.join("\n") } : {}) } : {};
      if (command) rmSync(caseFile(validation), { force: true });
      const request = requestFor(validation, { args, env });
      let held = null;
      let pool = null;
      let resource = null;
      const began = Date.now();
      try {
        resource = await exclusiveFor(validation);
        if (!resource && implementStage && typeof validation.exclusive === "string") {
          explain(`#${issue}: ${validation.id} is left for the controller's gate: the exclusive resource ${validation.exclusive} is in use`);
          return { ...base(validation), applicable: true, effectiveStatus: LEFT_FOR_VERIFY, exclusive: { name: validation.exclusive, busy: true }, request, result: null };
        }
        held = await heavyFor(validation);
        if (held) pool = { slot: held.slot, waitedMs: held.waitedMs, ...(validation.heavy !== true && Number.isSafeInteger(held.cost) ? { cost: held.cost } : {}) };
        let { result, environment } = await attempt(validation, request);
        if (result.status === "skipped" || result.status === "not_applicable") result = resultEnvelope("incomplete", "applicable provider attempted to skip", request.identity);
        let cases = command ? readCaseResults(caseFile(validation)) : null;
        let flaky = [];
        // One immediate retry of the failed cases alone (#799 AC3); a pass on retry is flaky, never a code failure.
        const failedCases = cases?.filter((item) => item.status === "failed").map((item) => item.id) ?? [];
        if (result.status === "failed" && failedCases.length && !environment?.exhausted) {
          rmSync(caseFile(validation), { force: true });
          const retryRequest = requestFor(validation, { env: { [CASE_RESULTS_ENV]: caseFile(validation), [ONLY_CASES_ENV]: failedCases.join("\n") } });
          const retry = await invokeProvider(runtime, validation, retryRequest);
          const retried = readCaseResults(caseFile(validation)) ?? [];
          const passedOnRetry = failedCases.filter((id) => retried.some((item) => item.id === id && item.status === "passed"));
          if (retry.status === "passed" && passedOnRetry.length === failedCases.length) {
            flaky = passedOnRetry;
            cases = cases.map((item) => (flaky.includes(item.id) ? { ...item, status: "passed", flaky: true } : item));
            result = resultEnvelope("passed", `${result.summary}; passed on retry: ${flaky.join(", ")} (flaky)`, request.identity, [...result.evidence, ...retry.evidence]);
          }
        }
        const recordedCases = cases ? [...keptCases.filter((item) => !cases.some((ran) => ran.id === item.id)),
          ...cases.map((item) => ({ ...item, passedAt: item.status === "passed" ? headSha : null }))] : null;
        return { ...base(validation), applicable: true, effectiveStatus: result.status, ...(pool ? { heavy: pool } : {}),
          ...(resource ? { exclusive: { name: resource.name, waitedMs: resource.waitedMs } } : {}), durationMs: Date.now() - began, request, result,
          ...(onlyCases ? { selection: { reason: "cases", cases: onlyCases } } : ruleTests.length ? { selection: { reason: "rule", tests: ruleTests } } : {}),
          ...(recordedCases ? { cases: recordedCases } : {}), ...(flaky.length ? { flaky } : {}), ...(environment ? { environment } : {}) };
      } catch (error) {
        const result = resultEnvelope("incomplete", error.reasonCode ?? `provider crashed: ${error.message}`, request.identity);
        return { ...base(validation), applicable: true, effectiveStatus: "incomplete", durationMs: Date.now() - began, request, result };
      } finally {
        held?.release();
        resource?.release();
      }
    };

    /** The coverage run: every opted-in suite's selected tests in one run of the project's per-test coverage command, which
     * gives each test's result and its coverage at once (#820 AC2). Returns one entry per opted-in validation. */
    const coverageGroup = async () => {
      const entries = new Map();
      const passedEntry = (validation, summary, extra = {}) => {
        const request = requestFor(validation);
        return { ...base(validation), applicable: true, effectiveStatus: "passed", request, ...extra,
          result: resultEnvelope("passed", summary, request.identity, [{ kind: "selection", summary, headSha }]) };
      };
      if (!selection) {
        // Full tier, or a manifest without selection: the opted-in validations run as ordinary commands.
        for (const validation of coverageRun) entries.set(validation.id, await execute(validation));
        return entries;
      }
      if (!selection.whole && !toRun.length) {
        for (const validation of coverageRun) {
          entries.set(validation.id, passedEntry(validation, reusedTests.length
            ? `every selected test's dependencies are unchanged since it passed (${reusedTests.length} reused)`
            : "selection_empty: no test is selected for this change", { selection: { reason: reusedTests.length ? "reused" : "selection_empty", tests: [], reused: reusedTests } }));
        }
        return entries;
      }
      if (!coverageConfig) {
        for (const validation of coverageRun) {
          const entry = await execute(validation);
          entries.set(validation.id, { ...entry, selection: { reason: "whole", wholeReasons: selection.wholeReasons } });
        }
        return entries;
      }
      const envKeys = [...new Set(coverageRun.flatMap((validation) => validation.config?.env ?? []))];
      const output = createCoverageOutput();
      const began = Date.now();
      let held = null;
      const cost = coverageConfig.coverage.heavy ?? coverageRun.map((validation) => validation.heavy).find((value) => value === true || Number.isSafeInteger(value));
      try {
        held = await heavyFor({ id: "coverage" }, "tests", cost);
        const runOnce = async (tests, all) => runCoverage(coverageConfig.coverage.program, [...coverageConfig.coverage.args, ...tests], {
          cwd: root, env: runCoverageEnv(envKeys, { [COVERAGE_OUTPUT_ENV]: output.file, [COVERAGE_DEPENDENCIES_ENV]: "1", ...(all ? { [COVERAGE_ALL_ENV]: "1" } : {}) }),
          timeout: limits.coverage?.timeoutMs ?? COVERAGE_TIMEOUT_MS, signal });
        let ran = await runOnce(selection.whole ? [] : toRun, selection.whole);
        let report = null;
        let reportError = null;
        try { report = ran.cancelled || ran.timedOut ? null : readCoverageRun({ outputFile: output.file, stdout: ran.stdout }); }
        catch (error) { report = null; reportError = error?.message ?? String(error); }
        let failedTests = report ? failedReportTests(report) : [];
        const flaky = [];
        // One retry of the failed tests alone; a pass on retry is flaky, recorded, and not a code failure.
        if (report && ran.status !== 0 && failedTests.length && !signal?.aborted) {
          rmSync(output.file, { force: true });
          const retry = await runOnce(failedTests, false);
          let retried = null;
          try { retried = readCoverageRun({ outputFile: output.file, stdout: retry.stdout }); } catch { retried = null; }
          if (retried && retry.status === 0) {
            flaky.push(...failedTests);
            report = { ...report, tests: report.tests.map((test) => retried.tests.find((item) => item.id === test.id) ?? test) };
            failedTests = [];
            ran = { ...ran, status: 0 };
          }
        }
        const log = writeCommandLog({ projectRoot: root, logDir, validationId: COVERAGE_LOG_ID }, tailBounded(ran.stdout), ran.stderr, `== status ==\n${ran.status}\n`);
        const status = ran.cancelled ? "incomplete" : ran.status === 0 && report ? "passed" : report || typeof ran.status === "number" ? "failed" : "incomplete";
        const ranIds = report ? report.tests.map((test) => test.id) : [];
        // The map and the per-test results learn from this run, whatever its exit status. A run that a signal ended
        // may have reported only some of its tests, so nothing is recorded from it (#850).
        if (report && !ran.signal) {
          try { recordCoverageReport(root, report, { salt, failedTests, headSha }); }
          catch { /* the map is an optimisation: a write failure never changes the gate */ }
        }
        const failures = extractFailures(`${tailBounded(ran.stdout)}\n${ran.stderr}`.replace(TERMINAL_CODE, ""));
        const summary = status === "passed" ? `ran ${ranIds.length} test${ranIds.length === 1 ? "" : "s"}${reusedTests.length ? `, reused ${reusedTests.length}` : ""}${flaky.length ? `; flaky: ${flaky.join(", ")}` : ""}`
          : status === "incomplete" ? `tests did not finish${ran.cancelled ? " (cancelled)" : ran.timedOut ? " (timed out)" : ""}`
            : reportError && ran.status === 0 ? `coverage_failed: coverage report invalid: ${reportError}${log ? `; log: ${log}` : ""}`
              : `tests failed${failedTests.length ? `: ${failedTests.slice(0, 20).join(", ")}` : ` (command exited ${ran.status})`}${log ? `; log: ${log}` : ""}`;
        for (const validation of coverageRun) {
          const request = requestFor(validation, { args: [...coverageConfig.coverage.args, ...(selection.whole ? [] : toRun)] });
          entries.set(validation.id, { ...base(validation), applicable: true, effectiveStatus: status, durationMs: Date.now() - began, request,
            ...(held ? { heavy: { slot: held.slot, waitedMs: held.waitedMs } } : {}),
            selection: { reason: selection.whole ? "whole" : "selected", tests: selection.whole ? [] : toRun, reused: reusedTests,
              ...(selection.whole ? { wholeReasons: selection.wholeReasons } : {}) },
            ...(flaky.length ? { flaky } : {}), ...(failedTests.length ? { failedTests } : {}),
            result: resultEnvelope(status, summary, request.identity, [{ kind: "command", summary, artifact: log, headSha, failures, exitCode: ran.status }]) });
        }
        explain(`#${issue}: ${summary}`);
        return entries;
      } finally {
        held?.release();
        removeCoverageOutput(output);
      }
    };

    // --- Scheduling (#801) ----------------------------------------------------------------------------------------
    const results = new Map();
    for (const validation of runtime.validations) {
      if (!applies(validation)) results.set(validation.id, { ...base(validation), applicable: false, effectiveStatus: "skipped", result: null });
    }
    const pending = runtime.validations.filter((validation) => !results.has(validation.id));
    const grouped = new Set(selection || tier === "change" ? coverageRun.map((validation) => validation.id) : []);
    const done = new Map();
    // Flagged (concurrent) validations run together; an unflagged one runs alone, after every flagged one that is
    // ready has finished (#580 AC2).
    const lane = { shared: 0, exclusive: false, waiting: [] };
    const grant = () => {
      const shared = lane.waiting.filter((entry) => entry.concurrent);
      if (!lane.exclusive && shared.length) {
        lane.waiting = lane.waiting.filter((entry) => !entry.concurrent);
        for (const entry of shared) { lane.shared += 1; entry.start(); }
        return;
      }
      if (!lane.exclusive && lane.shared === 0 && lane.waiting.length) {
        lane.exclusive = true;
        lane.waiting.shift().start();
      }
    };
    const inLane = (concurrent, work) => new Promise((resolveTurn, rejectTurn) => {
      lane.waiting.push({ concurrent, start: () => {
        Promise.resolve().then(work).then(resolveTurn, rejectTurn).finally(() => {
          if (concurrent) lane.shared -= 1; else lane.exclusive = false;
          grant();
        });
      } });
      queueMicrotask(grant);
    });
    const requiredLocal = pending.filter((validation) => validation.provider === "builtin.command" && validation.required);
    const finished = (id) => done.get(id) ?? Promise.resolve();
    const unfinished = (entry) => entry && entry.effectiveStatus !== "passed" && entry.effectiveStatus !== LEFT_FOR_VERIFY;
    let groupPromise = null;
    const startGroup = () => {
      groupPromise ??= inLane(coverageRun.every((validation) => validation.concurrent === true), async () => {
        const entries = await coverageGroup();
        for (const [id, entry] of entries) results.set(id, entry);
      });
      return groupPromise;
    };
    for (const validation of pending) {
      if (grouped.has(validation.id)) { done.set(validation.id, Promise.resolve().then(() => startGroup())); continue; }
    }
    for (const validation of pending) {
      if (grouped.has(validation.id)) continue;
      const projectProvider = !String(validation.provider).startsWith("builtin.");
      const waitFor = [...(validation.after ?? []), ...(projectProvider ? requiredLocal.map((item) => item.id) : [])];
      done.set(validation.id, (async () => {
        await Promise.all(waitFor.map((id) => finished(id)));
        // A project provider waits for the required local commands, and does not start when one did not pass.
        if (projectProvider && requiredLocal.some((item) => unfinished(results.get(item.id)))) {
          const request = requestFor(validation);
          results.set(validation.id, { ...base(validation), applicable: true, effectiveStatus: "incomplete", request,
            result: resultEnvelope("incomplete", "deferred until required local validations pass", request.identity) });
          return;
        }
        const concurrent = validation.concurrent === true || validation.afterCoverage === true;
        results.set(validation.id, await inLane(concurrent, () => {
          if (!signal?.aborted) return execute(validation);
          const request = requestFor(validation);
          return { ...base(validation), applicable: true, effectiveStatus: "incomplete", request,
            result: resultEnvelope("incomplete", "command cancelled", request.identity) };
        }));
      })());
    }
    await Promise.all([...done.values()]);

    const ordered = runtime.validations.map((validation) => results.get(validation.id)).filter(Boolean);
    const coverage = validationResultCoverage(runtime.validations, ordered);
    const leftForVerify = ordered.filter((entry) => entry.effectiveStatus === LEFT_FOR_VERIFY).map((entry) => entry.id);
    const environmentFailed = ordered.filter((entry) => entry.environment?.exhausted).map((entry) => entry.id);
    const flaky = ordered.flatMap((entry) => (entry.flaky ?? []).map((test) => `${entry.id}: ${test}`));
    const artifact = { schemaVersion: 1, issue: whole ? null : Number(issue), generatedAt: new Date().toISOString(), startedAt: new Date(startedAt).toISOString(),
      durationMs: Date.now() - startedAt, identity: setupIdentity(root, specDir, runtime), baseRef: whole ? null : baseRef, stage: stage ?? "gate",
      ...(runtime.tiered || whole ? { tier: recordedTier } : {}), ceiling: verificationCeiling(ordered, coverage), changedPaths: paths, coverage,
      ...(leftForVerify.length ? { leftForVerify } : {}),
      ...(environmentFailed.length ? { environmentFailed } : {}),
      ...(flaky.length ? { flaky } : {}),
      ...(runtime.validations.length === 0 ? { warnings: noValidationWarnings() } : {}),
      ...(selection ? { selection: { whole: selection.whole, wholeReasons: selection.wholeReasons, tests: selection.tests, reasons: selection.reasons,
        unmapped: selection.unmapped, ran: selection.whole ? "all" : toRun, reused: reusedTests, ruleTests: selection.ruleTests,
        ...(coverageState ? { coverageState } : {}) } } : {}),
      results: ordered };
    writeVerificationArtifact(root, key, artifact);
    return artifact;
  } catch (error) {
    const artifact = {
      schemaVersion: 1,
      issue: whole ? null : Number(issue),
      generatedAt: new Date().toISOString(),
      identity: setupIdentity(root, specDir, runtime),
      ceiling: "Incomplete",
      changedPaths: [],
      runtimeError: { reasonCode: error.reasonCode ?? "steering_result_invalid", summary: error.message },
      results: [],
    };
    writeVerificationArtifact(root, key, artifact);
    return artifact;
  }
}
