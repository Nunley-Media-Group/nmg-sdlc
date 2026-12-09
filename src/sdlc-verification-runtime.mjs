import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, readlinkSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { canonicalJson, loadSteeringRuntime, PREPARED_BY_VERIFY, SteeringError, validationTier } from "./sdlc-steering-runtime.mjs";
import { acquireHeavySlot } from "./heavy-pool.mjs";
import { globRegex, matches } from "./sdlc-glob.mjs";
import { explainSelection, selectionPreview } from "./sdlc-selection-explanation.mjs";
import { MAX_UNTRACKED_FILE_BYTES, rebaseTestId, rejectionOf, rejectionSummary, resolveChangeSelection, selectedTestPaths, testIdPath, unaccountedPaths, fallbackPathsOf, versionOnlyBetween, versionOnlyChanges } from "./sdlc-test-selection.mjs";
import { carryTestReuse, planTestReuse, readTestReuse, removeTestReuse, writeTestReuse } from "./sdlc-test-reuse.mjs";
import { StageModelsError } from "./stage-models.mjs";
import { loadStageModels } from "./stage-models-file.mjs";
import { COVERAGE_ALL_ENV, COVERAGE_DEPENDENCIES_ENV, COVERAGE_OUTPUT_ENV, createCoverageOutput, hasLine, loadTestCoverageConfig, readCoverageRun, removeCoverageOutput, unionRanges } from "./test-coverage.mjs";
import { CANCEL_GRACE_MS, terminateOwnedProcessGroup, terminateOwnedProcessGroupAfterLeaderLoss } from "./process-supervision.mjs";

const SAFE_ENV = ["HOME", "PATH", "TMPDIR", "TEMP", "TMP", "LANG", "LC_ALL", "CI"];
const RESULT_STATUSES = new Set(["passed", "failed", "incomplete", "skipped", "not_applicable"]);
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
// The failed result of a coverage command that did not pass. Its log is `<logDir>/coverage-command.log`: the status, the
// stdout tail, then the stderr tail behind a line that counts the bytes cut before it. The summary names the log, then
// up to the last 5 non-empty stderr lines (split at every line break or lone carriage return, without terminal codes),
// at most 1000 characters of them, keeping the end and never starting inside a surrogate pair. The log and the stderr
// part are left out when they are empty or unwritable. `failures` holds the test failure lines of the logged output
// (the stdout tail, never a whole oversized report, and the stderr tail), without terminal codes.
function coverageFailure({ projectRoot, logDir, reason, status, stdout, stderr, stderrTruncated }) {
  const cut = stderrTruncated > 0 ? `[truncated ${stderrTruncated} bytes]\n` : "";
  const outTail = tailBounded(stdout);
  const artifact = writeCommandLog({ projectRoot, logDir, validationId: COVERAGE_LOG_ID }, outTail, `${cut}${stderr}`,
    `== status ==\n${status}\n`);
  const plainErr = stderr.replace(TERMINAL_CODE, "");
  const tail = plainErr.split(/\r\n|\r|\n/).filter((line) => line.trim() !== "").slice(-5).join(" | ").slice(-1000).replace(/^[\udc00-\udfff]/, "");
  return { status: "failed", summary: `coverage_failed: ${reason}${artifact ? `; log: ${artifact}` : ""}${tail ? `; stderr: ${tail}` : ""}`, artifact,
    failures: extractFailures(`${outTail.replace(TERMINAL_CODE, "")}\n${plainErr}`) };
}
// Removes the log an earlier failed coverage command left, so the directory holds only this run's log.
function removeCoverageLog(projectRoot, logDir) {
  try { rmSync(resolve(projectRoot, `${logDir}/${COVERAGE_LOG_ID}.log`), { force: true }); } catch { /* a stale log is only noise */ }
}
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
function specHash(specDir) {
  const files = ["design.md", "feature.gherkin", "requirements.md", "tasks.md"];
  return hash(files.map((name) => `${name}\0${readFileSync(join(specDir, name))}`).join("\0"));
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
    let stdout = ""; let stderr = ""; let settled = false; let terminalOverride = null;
    let child;
    const settle = (result) => {
      if (settled) return;
      settled = true;
      if (request.signal) request.signal.removeEventListener("abort", cancel);
      resolveResult(result);
    };
    const failureLines = () => extractFailures(`${stdout}\n${stderr}`);
    const evidence = (summary) => [{
      kind: "command",
      summary,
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
        return resultEnvelope(code === 0 ? "passed" : "failed", named(`command exited ${code}`), request.identity, evidence(`${program} ${args.join(" ")} exited ${code}${signal ? ` (${signal})` : ""}`));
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
/** A request as the artifact records it, without the run id: two runs of one unchanged tree compare equal. */
function comparableRequest(request) {
  const { changedPaths: _changedPaths, verification, ...rest } = request;
  return canonicalJson({ ...rest, verification: verification ? { issue: verification.issue, specPath: verification.specPath } : null });
}
/**
 * The passed results of the last pre-merge run of `key`, by validation id. A result is reused only for an identical
 * request: the same head, working tree, spec, steering, validation configuration, command arguments and selection.
 */
function priorPassedResults(root, key) {
  const passed = new Map();
  try {
    const artifact = JSON.parse(readFileSync(join(root, ".nmg-sdlc", "verification", `${key}.json`), "utf8"));
    if (artifact?.schemaVersion !== 1 || artifact.runtimeError || !Array.isArray(artifact.results)) return passed;
    for (const entry of artifact.results) {
      if (entry?.applicable === true && entry.effectiveStatus === "passed" && entry.result?.status === "passed" && entry.request
        && Array.isArray(entry.result.evidence) && entry.result.evidence.length) {
        passed.set(entry.id, { entry, generatedAt: entry.reused?.generatedAt ?? artifact.generatedAt ?? null });
      }
    }
  } catch {}
  return passed;
}
/** A selection without the per-test reuse plan of the run that recorded it (#778). */
function withoutReuse({ reuse: _reuse, ...selection }) {
  return selection;
}
/**
 * What a pre-merge run may carry forward from the last record of `key`: that record was written at a clean ancestor of
 * the clean current head, for the same spec and steering. `paths` are the paths that differ between the two heads and
 * could matter to a validation: documentation (`docPaths`), the verification report, `.nmg-sdlc/` files and files
 * whose whole change is the project version step are left out. Null when nothing can be carried.
 */
function carryContext(root, key, runtime, specDir) {
  try {
    const artifact = JSON.parse(readFileSync(join(root, ".nmg-sdlc", "verification", `${key}.json`), "utf8"));
    if (artifact?.schemaVersion !== 1 || artifact.runtimeError || !Array.isArray(artifact.results)) return null;
    if (artifact.tier !== undefined && artifact.tier !== "pre-merge") return null;
    const fromHeadSha = artifact.identity?.headSha;
    const head = git(root, ["rev-parse", "HEAD"]).stdout.trim();
    if (!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(fromHeadSha ?? "") || fromHeadSha === head) return null;
    if (artifact.identity.steeringHash !== runtime.steeringHash || artifact.identity.specHash !== specHash(specDir)) return null;
    if (dirtyIdentity(root).treeState !== "clean") return null;
    if (git(root, ["merge-base", "--is-ancestor", fromHeadSha, "HEAD"], true).status !== 0) return null;
    const changed = git(root, ["diff", "--name-only", "--no-renames", "-z", fromHeadSha, "HEAD"]).stdout.split("\0")
      .filter(Boolean).map((path) => path.split("\\").join("/"));
    const report = `${relative(root, resolve(specDir)).split("\\").join("/")}/verification-report.md`;
    const traced = changed.filter((path) => !path.startsWith(".nmg-sdlc/") && path !== report);
    const candidates = traced.filter((path) => !matches(path, runtime.selection?.docPaths ?? []));
    const versionOnly = versionOnlyBetween(root, fromHeadSha, head, candidates);
    const paths = candidates.filter((path) => !versionOnly.includes(path)).sort();
    // `untraced`: the documentation and version-only files changed since, which no carry counts but a test may read as
    // input data, so the per-test reuse plan must still place them (#778).
    return { fromHeadSha, artifact, changedSince: changed.sort(), paths, untraced: traced.filter((path) => !paths.includes(path)).sort() };
  } catch { return null; }
}
/**
 * The repository files that configure the per-test coverage command (#778): steering/test-coverage.json and each file
 * its coverage `program` or `args` names, whole or after an option's `=`. A change to one may change how every test's coverage is collected, so the
 * reuse plan reruns every selected test after it. A missing or invalid configuration names only its own file.
 */
function coverageConfigurationPaths(root) {
  const paths = new Set(["steering/test-coverage.json"]);
  try {
    const { config, missing } = loadTestCoverageConfig(root);
    if (!missing) {
      // An option may carry its file after `=` (`--config=jest.cov.config.js`), so that value is checked as well.
      const values = [config.coverage.program, ...config.coverage.args].filter((value) => typeof value === "string" && value)
        .flatMap((value) => (value.includes("=") ? [value, value.slice(value.indexOf("=") + 1)] : [value]));
      for (const value of values) {
        if (!value) continue;
        const absolute = resolve(root, value);
        const path = relative(root, absolute).split("\\").join("/");
        if (!path || path === ".." || path.startsWith("../") || /^[a-zA-Z]:/.test(path)) continue;
        try { if (statSync(absolute).isFile()) paths.add(path); } catch {}
      }
    }
  } catch {}
  return paths;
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
/** A `---`/`+++` header path: C-style quoted names are unquoted; a name holding a space ends in a TAB. */
function headerPath(text) {
  const value = text.endsWith("\t") ? text.slice(0, -1) : text;
  if (!value.startsWith('"') || !value.endsWith('"') || value.length < 2) return value;
  const escapes = { n: 10, t: 9, '"': 34, "\\": 92, a: 7, b: 8, f: 12, r: 13, v: 11 };
  const bytes = [];
  for (let index = 1; index < value.length - 1;) {
    const char = value[index];
    if (char !== "\\") { bytes.push(...Buffer.from(char, "utf8")); index += 1; continue; }
    const next = value[index + 1] ?? "";
    if (/^[0-7]{3}$/.test(value.slice(index + 1, index + 4))) { bytes.push(Number.parseInt(value.slice(index + 1, index + 4), 8)); index += 4; continue; }
    bytes.push(escapes[next] ?? next.charCodeAt(0));
    index += 2;
  }
  return Buffer.from(bytes).toString("utf8");
}
/**
 * New-side numbers of the added lines per path of `git diff --src-prefix=a/ --dst-prefix=b/` output. Only `+` lines
 * count, so context lines inside a hunk never do. A `+++` line is a header only after a `---` line outside a hunk, so
 * an added content line beginning `++ ` is never read as one.
 */
function parseChangedLines(diff) {
  const lines = new Map();
  let current = null;
  let header = true;
  let sawOld = false;
  let next = 0;
  for (const line of String(diff).split("\n")) {
    if (line.startsWith("diff --git ")) { header = true; sawOld = false; current = null; continue; }
    if (header && line.startsWith("--- ")) { sawOld = true; continue; }
    if (header && sawOld && line.startsWith("+++ ")) {
      const target = headerPath(line.slice(4));
      current = target === "/dev/null" ? null : target.replace(/^b\//, "");
      if (current && !lines.has(current)) lines.set(current, new Set());
      sawOld = false;
      continue;
    }
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (hunk) { header = false; next = Number(hunk[1]); continue; }
    if (header || !current) continue;
    if (line.startsWith("+")) { lines.get(current).add(next); next += 1; }
    else if (line.startsWith(" ")) next += 1;
  }
  return lines;
}
/** Changed working-tree lines per path since the merge base with `baseRef`; an untracked file changes every line. */
function changedLines(projectRoot, baseRef) {
  const mergeBase = git(projectRoot, ["merge-base", baseRef, "HEAD"]).stdout.trim();
  // Fixed prefixes and hunk context override any diff.mnemonicPrefix, diff.noprefix, prefix or diff.interHunkContext configuration.
  // Renames are detected, so a moved file's changed lines are only the lines the move edited, not every line it holds.
  const lines = parseChangedLines(git(projectRoot, ["-c", "core.quotepath=off", "diff", "-U0", "--no-color", "--no-ext-diff",
    "--find-renames", "--inter-hunk-context=0", "--src-prefix=a/", "--dst-prefix=b/", mergeBase]).stdout);
  const status = git(projectRoot, ["status", "--porcelain=v1", "-z", "--untracked-files=all"]).stdout;
  for (const entry of status.split("\0")) {
    if (!entry.startsWith("?? ")) continue;
    const path = entry.slice(3);
    try {
      // A symlink or other non-file entry is never followed into its target, and a file too large to be source is
      // left to path accounting.
      const stat = lstatSync(resolve(projectRoot, path));
      if (!stat.isFile() || stat.size > MAX_UNTRACKED_FILE_BYTES) continue;
      const count = readFileSync(resolve(projectRoot, path), "utf8").split("\n").length;
      lines.set(path, new Set(Array.from({ length: count }, (_, index) => index + 1)));
    } catch {}
  }
  return lines;
}
/** The most entries a result's coverage lists keep; the full counts are recorded beside them. */
const MAX_COVERAGE_ENTRIES = 200;
const COVERAGE_TIMEOUT_MS = 60 * 60 * 1000;
/** The most coverage-report bytes read; a larger report fails the coverage check. */
const MAX_COVERAGE_OUTPUT = 256 * 1024 * 1024;
/**
 * Runs the coverage command off the event loop in its own process group with the scrubbed environment, and stops
 * the whole group on abort, timeout or an oversized report. Resolves `{ status, signal, stdout, stderr, stderrTruncated,
 * error?, cancelled?, timedOut?, overflow? }`, where `stderr` is the last COVERAGE_STDERR_TAIL bytes and
 * `stderrTruncated` counts the bytes dropped before them.
 */
function runCoverageCommand(program, args, { cwd, env, timeout, maxOutput = MAX_COVERAGE_OUTPUT, signal }) {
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
/**
 * The coverage check: runs the project's per-test coverage command for the selected tests (in the heavy-job pool when
 * steering/test-coverage.json marks the command `heavy`) and
 * returns `{ status: "skipped" | "failed" | "incomplete" | "checked", summary?, reported?, uncovered?, coverage? }`.
 * Without a valid steering/test-coverage.json nothing is coverage-accounted and nothing fails; the skipped summary
 * names the file's state. The command runs only the selected tests, so the lines every test of its report hits count
 * as hit, whatever form the selected ids take; `testFiles` holds the `file` of each report test.
 */
async function coverageCheck({ projectRoot, logDir, issue, baseRef, paths, tests, envKeys, runCoverage, acquireSlot, signal, limits = {}, reused = null }) {
  const { timeoutMs = COVERAGE_TIMEOUT_MS, maxOutputBytes = MAX_COVERAGE_OUTPUT } = limits;
  let config;
  try {
    const loaded = loadTestCoverageConfig(projectRoot);
    if (loaded.missing) return { status: "skipped", summary: "coverage_skipped: steering/test-coverage.json is missing" };
    config = loaded.config;
  } catch (error) {
    return { status: "skipped", summary: `coverage_skipped: steering/test-coverage.json is invalid: ${String(error.message).slice(0, 300)}` };
  }
  const env = Object.fromEntries(SAFE_ENV.filter((key) => process.env[key] !== undefined).map((key) => [key, process.env[key]]));
  for (const key of envKeys) if (process.env[key] !== undefined) env[key] = process.env[key];
  // The gate reports only the selected tests: the whole-suite signal of the test-layer migration never reaches it.
  delete env[COVERAGE_ALL_ENV];
  // The fresh report holds the tests this run executed. With none to run (every selected test reused, #778) the command
  // is not started and the report is empty.
  let report = { tests: [], executableLines: null };
  let held = null;
  // The coverage command takes heavy-job capacity only when steering/test-coverage.json marks it `heavy` (true for the
  // default cost, or a positive integer cost); an unmarked command starts at once.
  const heavy = config.coverage.heavy;
  if (tests.length && (heavy === true || Number.isSafeInteger(heavy))) {
    try {
      held = await acquireSlot({ label: `coverage (#${issue})`, projectRoot, issue: Number(issue), cost: heavy === true ? null : heavy, signal });
    } catch (error) {
      if (signal?.aborted) return { status: "incomplete", summary: "coverage cancelled" };
      return { status: "failed", summary: `coverage_failed: no heavy-job slot for the coverage command: ${String(error.message).slice(0, 300)}` };
    }
  }
  let output = null;
  try {
    if (tests.length) {
      output = createCoverageOutput();
      env[COVERAGE_OUTPUT_ENV] = output.file;
      // This gate reads `dependenciesKnown`, so the command may report it (#778).
      env[COVERAGE_DEPENDENCIES_ENV] = "1";
      const response = await runCoverage(config.coverage.program, config.coverage.args.concat(tests),
        { cwd: projectRoot, env, timeout: timeoutMs, maxOutput: maxOutputBytes, signal });
      // A failed command leaves its log in `logDir` and names it, with the end of its stderr, in the summary.
      const failed = (reason, status) => coverageFailure({ projectRoot, logDir, reason, status, stdout: String(response?.stdout ?? ""),
        stderr: String(response?.stderr ?? ""), stderrTruncated: response?.stderrTruncated ?? 0 });
      if (response?.cancelled || signal?.aborted) return { status: "incomplete", summary: "coverage cancelled" };
      if (response?.timedOut) return failed(`coverage command timed out after ${timeoutMs / 1000} s`, `timed out after ${timeoutMs / 1000} s`);
      if (response?.overflow) return failed(`coverage report exceeded ${maxOutputBytes} bytes`, `report exceeded ${maxOutputBytes} bytes`);
      if (!response || response.error || response.status !== 0) {
        if (response?.error) return failed(`coverage command failed: ${response.error.message}`, `start failed: ${response.error.message}`);
        const exit = response?.status != null ? `exited ${response.status}` : response?.signal ? `ended by signal ${response.signal}` : "ended without an exit status";
        return failed(`coverage command failed: ${exit}`, exit);
      }
      report = readCoverageRun({ outputFile: output.file, stdout: String(response.stdout ?? "") });
    }
  } catch (error) {
    if (signal?.aborted) return { status: "incomplete", summary: "coverage cancelled" };
    return { status: "failed", summary: `coverage_failed: coverage report invalid: ${String(error.message).slice(0, 300)}` };
  } finally {
    held?.release();
    if (output) removeCoverageOutput(output);
  }
  const lineOf = (entry) => { const at = entry.lastIndexOf(":"); return [entry.slice(0, at), Number(entry.slice(at + 1))]; };
  // #778: the reused tests keep the coverage the earlier passed gate recorded, less every file changed since that head, so
  // a changed file is covered only by a test this run executed, at its current positions. A test this run reports
  // replaces a reused test of the same id.
  const changedSince = new Set(reused?.changedSince ?? []);
  const keptLines = (lines) => Object.fromEntries(Object.entries(lines ?? {}).filter(([file]) => !changedSince.has(file)));
  const freshIds = new Set(report.tests.map((test) => test.id));
  const reusedTests = (reused?.tests ?? []).filter((test) => !freshIds.has(test.id)).map((test) => ({ ...test, lines: keptLines(test.lines) }));
  const merged = [...report.tests, ...reusedTests];
  const hit = unionRanges("lines", merged.map((test) => test.lines));
  // A fresh report without executable lines falls back to the non-blank-line rule for every changed line: the recorded
  // set says nothing of a file only this run's tests loaded, so it is used alone only when no test ran fresh.
  const freshExecutable = report.executableLines ?? null;
  const reusedExecutable = reused?.executableLines ? keptLines(reused.executableLines) : null;
  const executable = reusedExecutable === null ? freshExecutable
    : freshExecutable !== null ? unionRanges("lines", [freshExecutable, reusedExecutable])
      : report.tests.length ? null : reusedExecutable;
  // A record without executable lines says nothing of the files only its reused tests hit: each such file the fresh set
  // does not name is checked by the non-blank-line rule, as a full run would check its lines, and the record keeps no
  // executable set, so the next gate applies the same rule.
  const unknownExecutable = new Set(reusedExecutable === null && executable !== null
    ? reusedTests.flatMap((test) => Object.keys(test.lines ?? {})).filter((file) => !Object.hasOwn(executable, file)) : []);
  const reported = new Set([...Object.keys(hit), ...Object.keys(executable ?? {})]);
  const testFiles = merged.map((test) => test.file);
  const changed = changedLines(projectRoot, baseRef);
  const changedList = [];
  for (const path of paths.filter((candidate) => reported.has(candidate))) {
    let text = null;
    try { text = readFileSync(resolve(projectRoot, path), "utf8").split("\n"); } catch {}
    for (const line of [...(changed.get(path) ?? [])].sort((a, b) => a - b)) {
      const entry = `${path}:${line}`;
      if (executable && !unknownExecutable.has(path) ? hasLine(executable, path, line) : (text && text[line - 1] !== undefined && text[line - 1].trim() !== "")) changedList.push(entry);
    }
  }
  const isHit = (entry) => { const [file, line] = lineOf(entry); return hasLine(hit, file, line); };
  const hitLines = changedList.filter((entry) => isHit(entry));
  const uncovered = changedList.filter((entry) => !isHit(entry));
  const capped = (list) => list.slice(0, MAX_COVERAGE_ENTRIES);
  // `reportTests` and `executableLines` are what this run's coverage now holds: the record of the gate keeps them.
  return { status: "checked", reported, testFiles, uncovered,
    coverage: { changedLines: capped(changedList), hitLines: capped(hitLines), uncovered: capped(uncovered),
      counts: { changedLines: changedList.length, hitLines: hitLines.length, uncovered: uncovered.length } },
    reportTests: merged.map(({ id, file, lines, dependenciesKnown, reads }) => ({ id, file, lines, ...(typeof dependenciesKnown === "boolean" ? { dependenciesKnown } : {}),
      ...(reads?.length ? { reads } : {}) })),
    executableLines: unknownExecutable.size ? null : executable };
}
/** Loads the selection model configuration, failing as `stage_models_invalid`. */
function selectionModels(projectRoot) {
  try { return loadStageModels(projectRoot).config; } catch (error) {
    if (error instanceof StageModelsError) fail("stage_models_invalid", error.message);
    throw error;
  }
}
export async function runSteeringValidations({ projectRoot, issue, specDir, baseRef = "main", verificationRunId = null, signal, spawnCommand,
  tier: requestedTier = "pre-merge", acquireSlot = acquireHeavySlot, runCoverage = runCoverageCommand, runSelection, models, selectOnly = false,
  limits = {}, reuse = true, onExplain = () => {}, stage = null, previewOnly = false } = {}) {
  const root = resolve(projectRoot);
  // The implement worker's run leaves each `preparedBy: "verify"` validation for verify, which prepares it; no other stage is named.
  const implementStage = stage === "implement";
  // `pre-merge` runs the untiered and `change` validations; `full` runs only the `full` ones.
  const tier = requestedTier === "full" ? "full" : "change";
  const recordedTier = tier === "full" ? "full" : "pre-merge";
  // A full run belongs to a commit, not an issue: it has no spec, no base to diff against, and ignores changed-path conditions.
  const whole = tier === "full" && (issue === undefined || issue === null);
  const key = whole ? "full" : issue;
  // A preview answers the pre-merge gate of one issue: it runs no validation and writes no gate artifact.
  const previewing = previewOnly === true;
  if (previewing && (tier !== "change" || whole)) fail("invalid_arguments", "a gate preview covers the pre-merge gate of one issue");
  let runtime;
  try {
    runtime = await loadSteeringRuntime(root);
    // Read before this run overwrites the artifact. Only a pre-merge gate reuses: a full run is a deliberate rerun.
    const prior = reuse && tier === "change" && !whole && !selectOnly ? priorPassedResults(root, key) : new Map();
    // A passed result recorded at an ancestor head is carried forward when nothing it depends on changed since.
    const carry = prior.size ? carryContext(root, key, runtime, specDir) : null;
    // The per-test coverage record of that gate (#778), read before this run removes it.
    const priorRecord = carry ? readTestReuse(root, key) : null;
    const startedAt = Date.now();
    // A stale local default branch would count the default branch's newer commits as this change (#767).
    const diffBase = whole ? baseRef : freshestBaseRef(root, baseRef);
    const paths = whole ? [] : changedPaths(root, diffBase);
    // A fallback path whose only change is the project version step is no change for the selection: it needs no
    // test, surface or coverage. Conditions and the recorded changed paths still see it.
    const versionOnly = whole || !runtime.selection ? []
      : versionOnlyChanges(root, diffBase, paths.filter((path) => matches(path, fallbackPathsOf(runtime))));
    const selectionPaths = versionOnly.length ? paths.filter((path) => !versionOnly.includes(path)) : paths;
    const applies = (validation) => runsInTier(runtime.tiered, validation, tier)
      && ((whole && validation.when.kind === "changed_paths") || evaluateCondition(validation.when, { projectRoot: root, paths }));
    // Prints the selection explanation through `onExplain` and returns it. A throw there never changes the gate's result.
    const explain = (build) => { let text = null; try { text = build(); onExplain(text); } catch { /* printing is advisory */ } return text; };
    const resultById = new Map();
    const base = (validation) => ({ id: validation.id, provider: validation.provider, required: validation.required,
      tier: validation.tier ?? null, selection: null });
    const verificationOf = () => (verificationRunId && !whole ? { runId: verificationRunId, issue: Number(issue),
      specPath: relative(root, resolve(specDir)).split("\\").join("/") } : null);
    const boundSources = (validation) => runtime.surfaces.filter((surface) => surface.validations.includes(validation.id)).flatMap((surface) => surface.sources ?? []);
    // Whether a change to `path` could change the validation's result, by what the project declares for it: its
    // `changed_paths` condition and the sources of its surfaces. A validation that declares neither depends on every path.
    const dependsOn = (validation, path) => {
      const conditioned = validation.when.kind === "changed_paths";
      const sources = boundSources(validation);
      if (!conditioned && !sources.length) return true;
      return (conditioned && matches(path, validation.when.include) && !(validation.when.exclude && matches(path, validation.when.exclude)))
        || matches(path, sources);
    };
    // A passed result of this validation, with this configuration, that ran on the clean tree of the carried head.
    const earlierOf = (validation) => {
      const earlier = carry ? prior.get(validation.id) : null;
      if (!earlier || !(validation.provider === "builtin.command" || !String(validation.provider).startsWith("builtin."))) return null;
      const recorded = earlier.entry.result.identity;
      if (recorded?.headSha !== carry.fromHeadSha || recorded.treeState !== "clean"
        || recorded.validationConfigHash !== hash(canonicalJson(validation))) return null;
      return earlier;
    };
    // The earlier result, when nothing the validation depends on changed since the carried head. A changed fallback path
    // is no reason by itself: only the validation's declared paths and surface sources count (#778, AC1).
    const carriable = (validation) => {
      const earlier = earlierOf(validation);
      return earlier && !carry.paths.some((path) => dependsOn(validation, path)) ? earlier : null;
    };
    const carried = (validation, earlier, recorded = {}) => {
      const requestIdentity = identity(root, specDir, runtime, validation);
      const from = earlier.entry.carried?.fromHeadSha ?? carry.fromHeadSha;
      return { ...base(validation), applicable: true, effectiveStatus: "passed", ...recorded,
        reused: { generatedAt: earlier.generatedAt }, carried: { fromHeadSha: from, generatedAt: earlier.generatedAt },
        request: { ...earlier.entry.request, identity: requestIdentity, verification: verificationOf() },
        result: { ...earlier.entry.result, identity: requestIdentity } };
    };
    // Nothing a validation could depend on changed since a whole passed gate: every applicable result is carried,
    // and the selection that gate checked stands, so no selection call and no coverage run is made.
    if (carry && !carry.paths.length && carry.artifact.ceiling === null && carry.artifact.coverage?.complete === true
      && !carry.artifact.selection?.rejection) {
      const entries = runtime.validations.map((validation) => {
        if (!applies(validation)) return { ...base(validation), applicable: false, effectiveStatus: "skipped", result: null };
        // An implement run leaves a verify-prepared validation for verify, so no earlier passed result stands in for it.
        if (implementStage && validation.preparedBy === PREPARED_BY_VERIFY) return null;
        const earlier = carriable(validation);
        return earlier ? carried(validation, earlier, earlier.entry.selection ? { selection: earlier.entry.selection } : {}) : null;
      });
      const coverage = validationResultCoverage(runtime.validations, entries.filter(Boolean));
      if (entries.every(Boolean) && coverage.complete && verificationCeiling(entries, coverage) === null) {
        const artifact = { schemaVersion: 1, issue: Number(issue), generatedAt: new Date().toISOString(), startedAt: new Date(startedAt).toISOString(),
          durationMs: Date.now() - startedAt, identity: setupIdentity(root, specDir, runtime), baseRef, ...(runtime.tiered ? { tier: recordedTier } : {}),
          ceiling: null, changedPaths: paths, coverage,
          carried: { fromHeadSha: carry.fromHeadSha, generatedAt: carry.artifact.generatedAt ?? null, changedSince: carry.changedSince },
          // The earlier run's reuse plan names tests that ran or were reused at that head, not at this one: a whole carry
          // runs and reuses no test, so the carried selection drops it (#778).
          ...(carry.artifact.selection ? { selection: { ...withoutReuse(carry.artifact.selection), ...(versionOnly.length ? { versionOnlyPaths: versionOnly } : {}) } } : {}),
          results: entries };
        const carriedText = explain(() => explainSelection({ issue, runtime, paths, selectionPaths, versionOnly, applies, carriedFrom: carry.fromHeadSha }));
        if (previewing) {
          return { preview: selectionPreview({ headSha: headShaOf(root), runtime, paths, applies, carriedFrom: carry.fromHeadSha }),
            explanation: carriedText };
        }
        carryTestReuse(root, key, priorRecord, carry, artifact.identity.headSha);
        writeVerificationArtifact(root, key, artifact);
        return artifact;
      }
    }
    // Change selection: one Claude call before any validation runs, so a concurrent batch never waits on it.
    let selection = null;
    let rejection = null;
    let docsOnly = false;
    if (tier === "change" && !whole && runtime.selection) {
      selection = await resolveChangeSelection({ projectRoot: root, issue, baseRef: diffBase, paths: selectionPaths, runtime, signal, limits: limits.selection,
        models: models ?? selectionModels(root), ...(runSelection ? { runSelection } : {}) });
      // A failed selection selects nothing and is rejected: no failure runs every test in its place.
      if (selection.mode === "failed") rejection = rejectionOf("selection_failed");
      else if (selection.mode === "selected") {
        const isDoc = (path) => matches(path, runtime.selection.docPaths ?? []);
        const missingSurfaces = selection.requiredSurfaces.filter((id) => !selection.surfaces.includes(id));
        if (missingSurfaces.length) rejection = rejectionOf("selection_surface_missing", { missingSurfaces });
        else if (!selection.tests.length && !selection.surfaces.length) {
          // A path the change deletes leaves nothing to cover (and its surface was checked above), so only the
          // remaining paths outside docPaths need a selection. Without docPaths, every remaining path does.
          const code = selectionPaths.filter((path) => !isDoc(path) && existsSync(resolve(root, path)));
          docsOnly = !code.length;
          if (!docsOnly) rejection = rejectionOf("selection_empty_code_change", { unaccounted: code });
        }
      }
    }
    const selectedSurfaces = !selection ? null : docsOnly ? [] : selection.surfaces;
    const boundSurfaces = (validation) => runtime.surfaces.filter((surface) => surface.validations.includes(validation.id)).map((surface) => surface.id);
    const optedIn = (validation) => Boolean(selection) && validation.selection === true;
    const surfaceBound = (validation) => Boolean(selection) && boundSurfaces(validation).length > 0;
    // The tests the earlier gate ran for an opted-in validation: null for every test (a gate recorded before every
    // run was selected), otherwise the selected ones.
    const earlierTests = (earlier) => (carry.artifact.selection?.mode === "all" ? null
      : earlier.entry.selection?.reason === "selected" ? carry.artifact.selection?.tests ?? [] : []);
    // An opted-in validation is carried only when the earlier gate ran every test this run would give it.
    const selectionCarries = (validation, earlier) => {
      if (!optedIn(validation)) return true;
      const ran = earlierTests(earlier);
      if (ran === null) return true;
      if (selection.mode !== "selected") return false;
      return selection.tests.filter((test) => dependsOn(validation, String(test).split("::")[0])).every((test) => ran.includes(test));
    };
    // What the record of the last passed gate lets this run reuse, test by test (#778). Only a run of selected tests with no
    // rejection, and with an earlier carry context and record, reuses anything; every other run gets no plan.
    const reusePlan = carry && priorRecord && selection?.mode === "selected" && !rejection && selection.tests.length
      ? planTestReuse({ carry, record: priorRecord, current: { steeringHash: runtime.steeringHash, specHash: specDir ? specHash(specDir) : null },
        earlierSelection: carry.artifact.selection, selectedTests: selection.tests,
        optedIn: runtime.validations.filter((validation) => optedIn(validation) && validation.afterCoverage !== true && applies(validation)),
        earlierPassed: (validation) => Boolean(earlierOf(validation)),
        configuration: ((coverageFiles, fallbacks) => (path) => coverageFiles.has(path) || matches(path, fallbacks))(
          coverageConfigurationPaths(root), fallbackPathsOf(runtime)) })
      : null;
    // The coverage the reused tests keep, for the coverage check of this run.
    // Two selected ids of one file share its report entries, so each entry is kept once, by its report id.
    const reuseInput = reusePlan && !reusePlan.doubt ? { tests: [...new Map(reusePlan.reused.flatMap(({ test }) => priorRecord.tests[test].report)
      .map((item) => [item.id, item])).values()],
      executableLines: priorRecord.executableLines ?? null, changedSince: carry.changedSince } : null;
    // The validations the carry sends forward, as execute decides them: a rejection that fails the validation keeps it from being carried.
    const carriedBy = Object.fromEntries(runtime.validations.flatMap((validation) => {
      if (!applies(validation)) return [];
      // An implement run leaves a verify-prepared validation for verify before any carry is considered.
      if (implementStage && validation.preparedBy === PREPARED_BY_VERIFY) return [];
      if (rejection && (optedIn(validation) || surfaceBound(validation))) return [];
      // An opted-in validation with no selected test passes as selection_empty before any carry is considered.
      if (optedIn(validation) && selection.mode !== "failed" && (docsOnly || !selection.tests.length)) return [];
      const ahead = carriable(validation);
      if (!ahead || (optedIn(validation) && !selectionCarries(validation, ahead))) return [];
      if (surfaceBound(validation) && !boundSurfaces(validation).some((id) => selectedSurfaces?.includes(id))) return [];
      return [[validation.id, ahead.entry.carried?.fromHeadSha ?? carry.fromHeadSha]];
    }));
    const explanation = explain(() => explainSelection({ issue: whole ? null : issue, runtime, paths, selectionPaths, versionOnly, applies, selection,
      selectedSurfaces, docsOnly, rejection, reuse: reusePlan, carried: carriedBy }));
    if (selectOnly) return { selection, explanation };
    if (previewing) {
      return { selection, explanation, preview: selectionPreview({ headSha: headShaOf(root), runtime, paths, applies, selection, selectedSurfaces,
        reuse: reusePlan, carried: carriedBy }) };
    }
    const affected = (validation) => optedIn(validation) || (surfaceBound(validation) && rejection?.reasonCode !== "selection_uncovered");
    const resultSelection = (reason) => ({ provider: `claude:${selection.model}`, reason, fallbackPath: selection.fallbackPath, selectedCount: selection.tests.length });
    const requestFor = (validation) => providerRequest({
      schemaVersion: 1,
      validationId: validation.id,
      projectRoot: root,
      logDir: `.nmg-sdlc/verification/${key}`,
      config: structuredClone(validation.config),
      ...(optedIn(validation) && selection.mode === "selected" && selection.tests.length ? { command: { args: validation.config.args.concat(runsFor(validation).map((test) => rebaseTestId(test, validation.config.cwd))) } } : {}),
      ...(selection ? { changedPaths: [...paths], selection: { mode: selection.mode, reason: docsOnly ? "selection_empty" : selection.reason, surfaces: [...selectedSurfaces] } } : {}),
      identity: identity(root, specDir, runtime, validation),
      verification: verificationOf(),
    }, signal, spawnCommand);
    // The tests a validation runs in this gate: the selected tests, or for an opted-in validation without `afterCoverage` the
    // tests the reuse plan reruns (#778). An `afterCoverage` validation always runs every selected test.
    const runsFor = (validation) => (reusePlan && validation.afterCoverage !== true ? reusePlan.run : selection?.tests ?? []);
    // The tests an opted-in validation ran and reused in this gate, when the plan reuses on evidence (#778).
    const reuseTests = (validation) => (reusePlan && !reusePlan.doubt && validation.afterCoverage !== true
      ? { tests: { ran: [...reusePlan.run], reused: reusePlan.reused.map(({ test }) => test) } } : {});
    // Whether the reuse plan leaves an opted-in validation no selected test to run, so its earlier passed result stands.
    const reuseOnly = (validation) => Boolean(reusePlan) && !reusePlan.doubt && !reusePlan.run.length && optedIn(validation) && validation.afterCoverage !== true;
    // Runs one applicable validation: its selection, its heavy-job slot, then the provider.
    const execute = async (validation, deferred = false) => {
      const request = requestFor(validation);
      const reason = !optedIn(validation) ? null : selection.mode === "failed" ? selection.reason
        : docsOnly || !selection.tests.length ? "selection_empty" : selection.reason;
      const selectionOnly = optedIn(validation) ? { selection: resultSelection(reason) } : {};
      const recorded = optedIn(validation) ? { ...selectionOnly, ...reuseTests(validation) } : {};
      const unselected = surfaceBound(validation) && !boundSurfaces(validation).some((id) => selectedSurfaces.includes(id));
      if (rejection && affected(validation)) {
        const summary = rejectionSummary(rejection);
        return { ...base(validation), applicable: true, effectiveStatus: "failed", ...(optedIn(validation) ? recorded : { selection: resultSelection(rejection.reasonCode) }), request,
          result: resultEnvelope("failed", summary, request.identity, [{ kind: "selection", summary, headSha: request.identity.headSha }]) };
      }
      if (unselected) {
        return { ...base(validation), applicable: true, effectiveStatus: "passed", selection: resultSelection("surface_not_selected"), request,
          result: resultEnvelope("passed", "no bound surface is selected for this change", request.identity,
            [{ kind: "selection", summary: "surface_not_selected: no bound surface selected", headSha: request.identity.headSha }]) };
      }
      // Not run and not deferred: verify prepares and runs it at the head that merges. It takes no heavy-job slot.
      if (implementStage && validation.preparedBy === PREPARED_BY_VERIFY) {
        return { ...base(validation), applicable: true, effectiveStatus: LEFT_FOR_VERIFY, preparedBy: PREPARED_BY_VERIFY, request, result: null };
      }
      if (deferred) {
        const defer = resultEnvelope("incomplete", "deferred until required local validations pass", request.identity);
        return { ...base(validation), applicable: true, effectiveStatus: "incomplete", request, result: defer };
      }
      let result;
      let pool = null;
      let held = null;
      const began = Date.now();
      try {
        if (reason === "selection_empty") {
          result = resultEnvelope("passed", "the selection selected no tests for this change", request.identity,
            [{ kind: "selection", summary: "selection_empty: 0 tests selected", headSha: request.identity.headSha }]);
        } else {
          // A result that passed for this exact request is not run again: a rerun at an unchanged head repeats only
          // what did not pass. The selected tests always run, because this run's coverage checks read them, and a
          // built-in artifact or external-evidence check reads files outside the identity.
          const ahead = carriable(validation);
          // A validation carried whole ran no test in this gate, so it records no per-test reuse.
          if (ahead && selectionCarries(validation, ahead)) return carried(validation, ahead, selectionOnly);
          // An opted-in validation the reuse plan leaves nothing to run (#778) stands on its earlier passed result, which the
          // plan checked to exist; it records that it ran none of the selected tests. The carry above normally takes this
          // case first (a plan runs nothing only when no counted path changed), so this guard only keeps a validation from
          // being started with no test ids, which would run its whole suite.
          if (reuseOnly(validation)) return carried(validation, prior.get(validation.id), recorded);
          const earlier = prior.get(validation.id);
          if (earlier && (validation.provider === "builtin.command" || !String(validation.provider).startsWith("builtin."))
            && !(optedIn(validation) && selection.mode === "selected")
            && canonicalJson(earlier.entry.result.identity) === canonicalJson(request.identity)
            && comparableRequest(earlier.entry.request) === comparableRequest(request)) {
            return { ...base(validation), applicable: true, effectiveStatus: "passed", ...recorded,
              reused: { generatedAt: earlier.generatedAt }, request, result: earlier.entry.result };
          }
          // A validation whose host requirement is missing runs nothing and is never passed: it stays incomplete.
          const missing = missingCapabilities(runtime, validation.requires);
          if (missing.length > 0) {
            const summary = `unavailable_here: this host lacks ${missing.join(", ")}`;
            return { ...base(validation), applicable: true, effectiveStatus: "incomplete", ...recorded, unavailableHere: { missing }, request,
              result: resultEnvelope("incomplete", summary, request.identity, [{ kind: "host", summary }]) };
          }
          if (validation.heavy === true || Number.isSafeInteger(validation.heavy)) {
            held = await acquireSlot({ label: whole ? `${validation.id} (full)` : `${validation.id} (#${issue})`, projectRoot: root, issue: whole ? null : Number(issue),
              cost: validation.heavy === true ? null : validation.heavy, signal });
            pool = { slot: held.slot, waitedMs: held.waitedMs, ...(validation.heavy !== true && Number.isSafeInteger(held.cost) ? { cost: held.cost } : {}) };
          }
          result = validateProviderResult(await invokeProvider(runtime, validation, request), request.identity);
          if (result.status === "skipped" || result.status === "not_applicable") result = resultEnvelope("incomplete", "applicable provider attempted to skip", request.identity);
        }
      } catch (error) {
        result = resultEnvelope("incomplete", error.reasonCode ?? `provider crashed: ${error.message}`, request.identity);
      } finally {
        held?.release();
      }
      return { ...base(validation), applicable: true, effectiveStatus: result.status, ...recorded, ...(pool ? { heavy: pool } : {}), durationMs: Date.now() - began, request, result };
    };
    // An opted-in `afterCoverage: true` validation runs tests the coverage command does not report (a device run, a
    // deployed stack). When this run checks the selection it waits behind those checks, so uncovered changed lines
    // are reported before it starts instead of after it ends. A run that makes no selection checks runs it in place.
    const checksSelection = selection?.mode === "selected" && !rejection && !docsOnly;
    const afterChecks = (validation) => checksSelection && optedIn(validation) && validation.afterCoverage === true;
    // Phase 1: run required local builtin.command validations, and those opted into the selection, first.
    // Whether every required local result passed: the required commands, and then the selection checks of them.
    let requiredLocalPassed = true;
    // The ceiling the selection itself sets: a rejection fails the gate even when it fails no applicable validation,
    // and a selection whose checks could not run (an opted-in result that did not pass) never passes it.
    let selectionCeiling = null;
    // The coverage check this run made, when it was checked: the record of the gate keeps its coverage (#778).
    let checkedCoverage = null;
    // A required result that is not yet passing defers the project providers. One left for verify is not a failure to wait on.
    const unfinished = (entry) => entry.effectiveStatus !== "passed" && entry.effectiveStatus !== LEFT_FOR_VERIFY;
    // A log an earlier failed coverage command left belongs to that run, whether or not this run reaches the coverage
    // command: drop it before this run records anything (#759).
    // The record of the last passed gate is removed here too: only a passing, checked run writes a new one (#778).
    if (!previewing && !selectOnly) { removeCoverageLog(root, `.nmg-sdlc/verification/${key}`); removeTestReuse(root, key); }
    for (const validation of runtime.validations) {
      if (!applies(validation)) {
        resultById.set(validation.id, { ...base(validation), applicable: false, effectiveStatus: "skipped", result: null });
        continue;
      }
      if (afterChecks(validation)) continue;
      if (validation.provider === "builtin.command" && (validation.required || optedIn(validation))) {
        const entry = await execute(validation);
        resultById.set(validation.id, entry);
        if (validation.required && unfinished(entry)) requiredLocalPassed = false;
      }
    }
    // The selection checks: changed lines covered by the selected tests, then every changed path accounted for.
    // Both run only once the selected tests and every required local command passed: a failing test, coverage
    // command or other required command is an ordinary failure for the implementation to repair, never a selection
    // rejection.
    if (checksSelection) {
      const opted = runtime.validations.filter((validation) => optedIn(validation) && resultById.get(validation.id)?.applicable);
      const ran = opted.map((validation) => resultById.get(validation.id)).filter((entry) => entry.selection?.reason === "selected");
      // The applicable validations still waiting behind the checks; they run the selected tests when there are any.
      const waiting = runtime.validations.filter((validation) => afterChecks(validation) && !resultById.has(validation.id));
      let checks = requiredLocalPassed && ran.every((entry) => entry.effectiveStatus === "passed");
      let reportPaths = new Set();
      let reportTestFiles = [];
      // What the coverage check found, for the results of the validations that run after it.
      let checked = null;
      if (checks && (ran.length || (waiting.length && selection.tests.length))) {
        const envKeys = [...new Set([...opted, ...waiting].flatMap((validation) => validation.config?.env ?? []))];
        checked = await coverageCheck({ projectRoot: root, logDir: `.nmg-sdlc/verification/${key}`, issue, baseRef: diffBase, paths,
          tests: reusePlan ? reusePlan.run : selection.tests, envKeys, runCoverage, acquireSlot, signal, limits: limits.coverage, reused: reuseInput });
        if (checked.status === "failed" || checked.status === "incomplete") {
          checks = false;
          for (const entry of ran) {
            entry.effectiveStatus = checked.status;
            entry.selection = { ...entry.selection, reason: checked.status === "failed" ? "coverage_failed" : "coverage_cancelled" };
            entry.result = resultEnvelope(checked.status, checked.summary, entry.request.identity,
              [{ kind: "selection", summary: checked.summary, artifact: checked.artifact, failures: checked.failures ?? [], headSha: entry.request.identity.headSha }]);
          }
        } else if (checked.status === "skipped") {
          for (const entry of ran) entry.result.evidence.push({ kind: "selection", summary: checked.summary, headSha: entry.request.identity.headSha });
        } else {
          reportPaths = checked.reported;
          reportTestFiles = checked.testFiles;
          checkedCoverage = checked;
          for (const entry of ran) entry.coverage = checked.coverage;
          if (checked.uncovered.length) rejection = rejectionOf("selection_uncovered", { uncovered: checked.uncovered });
        }
      }
      if (checks && !rejection) {
        const chosen = runtime.surfaces.filter((surface) => selection.surfaces.includes(surface.id));
        const unaccounted = unaccountedPaths({ paths: selectionPaths, reportPaths, testPaths: [...selectedTestPaths(selection.tests), ...reportTestFiles],
          surfaceSources: chosen.flatMap((surface) => surface.sources),
          docPaths: runtime.selection.docPaths ?? [],
          fallbackPaths: fallbackPathsOf(runtime),
          exists: (path) => existsSync(resolve(root, path)) });
        if (unaccounted.length) rejection = rejectionOf("selection_unaccounted", { unaccounted });
      }
      if (rejection) {
        const summary = rejectionSummary(rejection);
        // Uncovered lines fail the opted-in results; unaccounted paths also fail the surface-bound ones already run.
        const hit = runtime.validations.filter((validation) => resultById.get(validation.id)?.applicable
          && (optedIn(validation) || (rejection.reasonCode !== "selection_uncovered" && surfaceBound(validation)))).map((validation) => resultById.get(validation.id));
        for (const entry of hit) {
          entry.effectiveStatus = "failed";
          if (!entry.selection) entry.selection = resultSelection(rejection.reasonCode);
          entry.result = resultEnvelope("failed", summary, entry.request.identity, [...(entry.result?.evidence ?? []), { kind: "selection", summary, headSha: entry.request.identity.headSha }]);
        }
      }
      // The validations that waited now run, one at a time in manifest order. A rejection fails each without
      // running it, and so does a coverage command that failed or was cancelled: the selection is unchecked.
      for (const validation of waiting) {
        let entry;
        if (!rejection && (checked?.status === "failed" || checked?.status === "incomplete")) {
          const request = requestFor(validation);
          entry = { ...base(validation), applicable: true, effectiveStatus: checked.status,
            selection: resultSelection(checked.status === "failed" ? "coverage_failed" : "coverage_cancelled"), request,
            result: resultEnvelope(checked.status, checked.summary, request.identity,
              [{ kind: "selection", summary: checked.summary, artifact: checked.artifact, failures: checked.failures ?? [], headSha: request.identity.headSha }]) };
        } else {
          entry = await execute(validation);
          if (!rejection && entry.selection?.reason === "selected" && entry.result) {
            if (checked?.status === "checked") entry.coverage = checked.coverage;
            else if (checked?.status === "skipped") entry.result.evidence.push({ kind: "selection", summary: checked.summary, headSha: entry.request.identity.headSha });
            ran.push(entry);
          }
        }
        resultById.set(validation.id, entry);
      }
      if (!rejection) for (const entry of ran) {
        if (entry.effectiveStatus !== "passed") selectionCeiling = worseCeiling(selectionCeiling, entry.effectiveStatus === "incomplete" ? "Incomplete" : "Fail");
      }
      // A required result the checks failed defers the project providers, as a failed local command does.
      if (runtime.validations.some((validation) => validation.required && resultById.get(validation.id)?.applicable
        && unfinished(resultById.get(validation.id)))) requiredLocalPassed = false;
    }
    // Phase 2: non-local-required applicable validations. Unflagged ones run one at a time in manifest order;
    // the `concurrent: true` ones all start together at the first one's position. `execute` never rejects,
    // so every batch member settles and records its own result.
    const deferred = (validation) => !String(validation.provider).startsWith("builtin.") && !requiredLocalPassed;
    const pending = runtime.validations.filter((validation) => !resultById.has(validation.id));
    const batch = pending.filter((validation) => validation.concurrent === true);
    let batchRun = false;
    for (const validation of pending) {
      if (validation.concurrent !== true) {
        resultById.set(validation.id, await execute(validation, deferred(validation)));
      } else if (!batchRun) {
        batchRun = true;
        await Promise.all(batch.map((member) => execute(member, deferred(member)).then((entry) => resultById.set(member.id, entry))));
      }
    }
    // A request's changed paths are recorded once, at the artifact's top level, so the artifact stays bounded.
    const results = runtime.validations.map((v) => resultById.get(v.id)).filter(Boolean)
      .map((entry) => (entry.request && Object.hasOwn(entry.request, "changedPaths") ? { ...entry, request: withoutChangedPaths(entry.request) } : entry));
    const coverage = validationResultCoverage(runtime.validations, results);
    if (rejection) selectionCeiling = worseCeiling(selectionCeiling, "Fail");
    const leftForVerify = results.filter((entry) => entry.effectiveStatus === LEFT_FOR_VERIFY).map((entry) => entry.id);
    const artifact = { schemaVersion: 1, issue: whole ? null : Number(issue), generatedAt: new Date().toISOString(), startedAt: new Date(startedAt).toISOString(), durationMs: Date.now() - startedAt, identity: setupIdentity(root, specDir, runtime), baseRef: whole ? null : baseRef, ...(runtime.tiered || whole ? { tier: recordedTier } : {}), ceiling: worseCeiling(verificationCeiling(results, coverage), selectionCeiling), changedPaths: paths, coverage,
      ...(leftForVerify.length ? { leftForVerify } : {}),
      ...(runtime.validations.length === 0 ? { warnings: noValidationWarnings() } : {}),
      ...(selection ? { selection: { prompt: selection.prompt, model: selection.model, effort: selection.effort, mode: selection.mode,
        reason: docsOnly ? "selection_empty" : selection.reason, fallbackPath: selection.fallbackPath, fallbackPaths: selection.fallbackPaths ?? [],
        attempts: selection.attempts ?? null, tests: selection.tests, surfaces: selectedSurfaces,
        requiredSurfaces: selection.requiredSurfaces, guidanceSupplied: selection.guidanceSupplied, reused: selection.reused, detail: selection.detail, rejection,
        ...(versionOnly.length ? { versionOnlyPaths: versionOnly } : {}), ...(reusePlan ? { reuse: reusePlan } : {}) } } : {}),
      results };
    // The record for the next run (#778): a passing, checked gate of selected tests on a clean tree keeps its per-test coverage.
    // A reused test keeps the head it passed at; a test this run executed passed at this head. A record that cannot be
    // built or written is removed (writeTestReuse never throws), so it never turns a passing gate into a runtime error.
    if (checkedCoverage && selection?.mode === "selected" && !rejection && !docsOnly && selectionCeiling === null
      && runtime.validations.filter((validation) => optedIn(validation) && resultById.get(validation.id)?.applicable)
        .every((validation) => resultById.get(validation.id).effectiveStatus === "passed")
      && dirtyIdentity(root).treeState === "clean") {
      try {
        const passedAt = (test) => reusePlan?.reused.find((entry) => entry.test === test)?.fromHeadSha ?? artifact.identity.headSha;
        const tests = Object.fromEntries(selection.tests.map((test) => {
          const file = testIdPath(test);
          return [test, { passedAt: passedAt(test), report: file === null ? [] : checkedCoverage.reportTests.filter((item) => item.file === file) }];
        }));
        writeTestReuse(root, key, { schemaVersion: 1, headSha: artifact.identity.headSha, steeringHash: artifact.identity.steeringHash,
          specHash: artifact.identity.specHash, tests, executableLines: checkedCoverage.executableLines ?? null });
      } catch { removeTestReuse(root, key); }
    }
    writeVerificationArtifact(root, key, artifact);
    return artifact;
  } catch (error) {
    if (selectOnly || previewing) throw error;
    removeTestReuse(root, key);
    const artifact = {
      schemaVersion: 1,
      issue: whole ? null : Number(issue),
      generatedAt: new Date().toISOString(),
      identity: setupIdentity(root, specDir, runtime),
      ceiling: "Incomplete",
      changedPaths: [],
      runtimeError: {
        reasonCode: error.reasonCode ?? "steering_result_invalid",
        summary: error.message,
      },
      results: [],
    };
    writeVerificationArtifact(root, key, artifact);
    return artifact;
  }
}
