import { createHash } from "node:crypto";
import { existsSync, lstatSync, readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { EXCLUSIVE_NAME_RE } from "./exclusive-resource.mjs";
import { ALLOWED_CONSUMERS, ALLOWED_SLOTS } from "./sdlc-prompt-snippets.mjs";

const TOP_KEYS = ["schemaVersion", "runtimeVersion", "managedFiles", "modules", "snippets", "extensions", "validations"];
// Optional manifest keys: absent ones change nothing.
export const DEFAULT_FRAGMENTS_DIR = "changes";
export const OPTIONAL_TOP_KEYS = Object.freeze(["worktree", "changelog", "fullGreen", "selection", "surfaces", "cloud", "capabilities"]);
/** Host capabilities a validation may require without a steering probe (#746). */
export const BUILTIN_CAPABILITIES = Object.freeze(["hooks", "tmux", "docker"]);
const SELECTION_KEYS = Object.freeze(["docPaths", "fallbackPaths", "coveragePaths", "rules"]);
const GLOB_SELECTION_KEYS = Object.freeze(["docPaths", "fallbackPaths", "coveragePaths"]);
const SURFACE_ID_RE = /^[a-z0-9][a-z0-9.-]*$/;
export const SELECTION_TAKES_A_PROMPT = "selection is declared, not a command: declare the top-level selection object and set selection: true on change-tier builtin.command validations";
const OPTIONAL_VALIDATION_KEYS = ["timeoutMs", "tier", "heavy", "concurrent", "selection", "afterCoverage", "fallbackPaths", "preparedBy", "requires",
  "after", "preflight", "remediate", "environmentExitCodes", "environmentRetries", "exclusive"];
/** The exit status a validation command uses to say the machine, not the change, failed (`EX_TEMPFAIL`) (#797). */
export const DEFAULT_ENVIRONMENT_EXIT_CODES = Object.freeze([75]);
/** How many times an environment failure is remediated and retried before the gate stops with `environment_failed`. */
export const DEFAULT_ENVIRONMENT_RETRIES = 2;
/** The only `preparedBy` value: the validation needs preparation only the verify worker performs, so implement leaves it. */
export const PREPARED_BY_VERIFY = "verify";
export const VALIDATION_TIERS = Object.freeze(["change", "full"]);
const SHELL_PROGRAMS = ["sh", "bash", "zsh", "cmd", "powershell"];
const ROLES = ["product", "tech", "structure", "verification"];
const WHEN_KINDS = new Set(["always", "changed_paths", "path_exists", "glob_exists"]);
const BUILTIN_PROVIDERS = new Set(["builtin.command", "builtin.artifact", "builtin.external-evidence"]);
const ID_RE = /^[a-z][a-z0-9]*(?:[.-][a-z0-9]+)*$/;

export class SteeringError extends Error {
  constructor(reasonCode, detail = "") {
    super(detail ? `${reasonCode}: ${detail}` : reasonCode);
    this.name = "SteeringError";
    this.reasonCode = reasonCode;
  }
}

function fail(code, detail) { throw new SteeringError(code, detail); }
function exactKeys(value, keys, code = "steering_manifest_unknown_key") {
  if (!value || typeof value !== "object" || Array.isArray(value)) fail("steering_manifest_invalid");
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  if (actual.length !== expected.length || actual.some((key, index) => key !== expected[index])) fail(code);
}
function hash(value) {
  return `sha256:${createHash("sha256").update(value).digest("hex")}`;
}
export function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(",")}}`;
  return JSON.stringify(value);
}
function within(root, candidate) { return candidate === root || candidate.startsWith(`${root}${sep}`); }
function validateId(id) { if (typeof id !== "string" || !ID_RE.test(id)) fail("steering_manifest_invalid"); }

export function resolveSteeringPath(projectRoot, path, subtree = null, { mustExist = true } = {}) {
  if (typeof path !== "string" || path === "" || isAbsolute(path) || path.includes("\\") || path.split("/").includes("..")) fail("steering_path_outside_root");
  const root = resolve(projectRoot, subtree ? `steering/${subtree}` : "steering");
  const candidate = resolve(projectRoot, path);
  if (!within(root, candidate)) fail("steering_path_outside_root");
  if (!mustExist) return candidate;
  if (!existsSync(candidate)) fail("steering_manifest_invalid", `${path} missing`);
  let cursor = candidate;
  while (within(resolve(projectRoot, "steering"), cursor)) {
    if (lstatSync(cursor).isSymbolicLink()) {
      const target = realpathSync(cursor);
      if (!within(realpathSync(resolve(projectRoot, "steering")), target)) fail("steering_path_outside_root");
    }
    if (cursor === resolve(projectRoot, "steering")) break;
    cursor = dirname(cursor);
  }
  if (!statSync(candidate).isFile()) fail("steering_manifest_invalid", `${path} is not a regular file`);
  return candidate;
}
function safeRelativePath(value) {
  return typeof value === "string"
    && value !== ""
    && !isAbsolute(value)
    && !value.includes("\\")
    && !value.split("/").includes("..");
}

/** Whether `value` is a `{ program, args, cwd?, env? }` command: no shell program, project-relative cwd, named env keys. */
function validCommand(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const keys = Object.keys(value);
  if (keys.some((key) => !["program", "args", "cwd", "env"].includes(key)) || !Object.hasOwn(value, "program") || !Object.hasOwn(value, "args")) return false;
  return typeof value.program === "string" && value.program !== ""
    && !SHELL_PROGRAMS.includes(value.program.split(/[\\/]/).at(-1).toLowerCase())
    && Array.isArray(value.args) && value.args.every((x) => typeof x === "string")
    && (value.cwd === undefined || safeRelativePath(value.cwd || "."))
    && (value.env === undefined || (Array.isArray(value.env) && value.env.every((x) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(x)) && new Set(value.env).size === value.env.length));
}

/** Whether `value` is the retired `{ program, args }` selection command. */
function commandForm(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value) && (Object.hasOwn(value, "program") || Object.hasOwn(value, "args"));
}
function safeGlobs(value) {
  return Array.isArray(value) && value.every((x) => safeRelativePath(x) && !x.startsWith("!"));
}

/** `selection: true` opts a change-tier builtin.command validation into the prompt-driven test selection the top-level
 * `selection` object enables; `fallbackPaths` are the globs that always run the full command. */
function validateSelection(validation, manifestSelection) {
  const scoped = validation.tier === "change" && validation.provider === "builtin.command";
  if (Object.hasOwn(validation, "selection")) {
    if (commandForm(validation.selection)) fail("steering_validation_invalid", SELECTION_TAKES_A_PROMPT);
    if (validation.selection !== true || !scoped || !manifestSelection) fail("steering_validation_invalid", "selection");
  }
  // `afterCoverage: true` moves an opted-in validation behind the selection checks, so it names one that opted in.
  if (Object.hasOwn(validation, "afterCoverage") && (validation.afterCoverage !== true || validation.selection !== true)) fail("steering_validation_invalid", "afterCoverage");
  if (Object.hasOwn(validation, "fallbackPaths")) {
    const paths = validation.fallbackPaths;
    if (!scoped || !Array.isArray(paths) || !paths.every((x) => safeRelativePath(x) && !x.startsWith("!"))) fail("steering_validation_invalid", "fallbackPaths");
  }
}

/** Validates the optional manifest keys and returns them normalized; absent keys are null or empty. */
function optionalManifest(manifest) {
  let worktree = null;
  if (Object.hasOwn(manifest, "worktree")) {
    const value = manifest.worktree;
    if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).some((key) => !["setup", "teardown"].includes(key))) fail("steering_manifest_invalid", "worktree");
    for (const key of ["setup", "teardown"]) if (Object.hasOwn(value, key) && !validCommand(value[key])) fail("steering_manifest_invalid", `worktree.${key}`);
    worktree = Object.freeze({ setup: value.setup ?? null, teardown: value.teardown ?? null });
  }
  // Changelog fragments are the only mode (#822): a project that declares no directory keeps them in `changes/`.
  let changelogFragments = Object.freeze({ directory: DEFAULT_FRAGMENTS_DIR });
  if (Object.hasOwn(manifest, "changelog")) {
    const value = manifest.changelog;
    const directory = value?.fragments?.dir;
    if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).join() !== "fragments"
      || !value.fragments || typeof value.fragments !== "object" || Array.isArray(value.fragments) || Object.keys(value.fragments).join() !== "dir"
      || !safeRelativePath(directory) || directory.endsWith("/") || directory === "." || directory.startsWith(".nmg-sdlc")) fail("steering_manifest_invalid", "changelog");
    changelogFragments = Object.freeze({ directory });
  }
  let fullGreenActions = [];
  if (Object.hasOwn(manifest, "fullGreen")) {
    const value = manifest.fullGreen?.actions;
    if (!manifest.fullGreen || typeof manifest.fullGreen !== "object" || Array.isArray(manifest.fullGreen) || Object.keys(manifest.fullGreen).join() !== "actions"
      || !Array.isArray(value) || !value.every((x) => typeof x === "string" && ID_RE.test(x)) || new Set(value).size !== value.length) fail("steering_manifest_invalid", "fullGreen");
    fullGreenActions = [...value];
  }
  let selection = null;
  if (Object.hasOwn(manifest, "selection")) {
    const value = manifest.selection;
    if (commandForm(value)) fail("steering_validation_invalid", SELECTION_TAKES_A_PROMPT);
    if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).some((key) => !SELECTION_KEYS.includes(key))
      || GLOB_SELECTION_KEYS.some((key) => Object.hasOwn(value, key) && !safeGlobs(value[key]))) fail("steering_manifest_invalid", "selection");
    // `rules`: path globs mapped to the tests a change to them must run, for what coverage cannot see (#820).
    const validRule = (rule) => rule && typeof rule === "object" && !Array.isArray(rule)
      && Object.keys(rule).every((key) => ["paths", "tests", "validation"].includes(key))
      && safeGlobs(rule.paths) && rule.paths.length > 0
      && Array.isArray(rule.tests) && rule.tests.length > 0 && rule.tests.every((test) => typeof test === "string" && test && !test.startsWith("-") && !test.startsWith("/"))
      && (!Object.hasOwn(rule, "validation") || (typeof rule.validation === "string" && ID_RE.test(rule.validation)));
    if (Object.hasOwn(value, "rules") && (!Array.isArray(value.rules) || !value.rules.every(validRule))) fail("steering_manifest_invalid", "selection.rules");
    selection = Object.freeze({
      ...Object.fromEntries(GLOB_SELECTION_KEYS.map((key) => [key, Object.hasOwn(value, key) ? Object.freeze([...value[key]]) : null])),
      rules: Object.freeze((value.rules ?? []).map((rule) => Object.freeze({ paths: Object.freeze([...rule.paths]), tests: Object.freeze([...rule.tests]),
        ...(rule.validation ? { validation: rule.validation } : {}) }))),
    });
  }
  let surfaces = [];
  if (Object.hasOwn(manifest, "surfaces")) {
    const value = manifest.surfaces;
    const seen = new Set();
    const valid = (surface) => surface && typeof surface === "object" && !Array.isArray(surface)
      && Object.keys(surface).every((key) => ["id", "sources", "validations"].includes(key))
      && typeof surface.id === "string" && SURFACE_ID_RE.test(surface.id) && !seen.has(surface.id) && seen.add(surface.id)
      && safeGlobs(surface.sources) && surface.sources.length > 0
      && (!Object.hasOwn(surface, "validations") || (Array.isArray(surface.validations) && surface.validations.every((id) => typeof id === "string" && ID_RE.test(id))));
    if (!Array.isArray(value) || value.length === 0 || !value.every(valid)) fail("steering_manifest_invalid", "surfaces");
    surfaces = value.map((surface) => Object.freeze({ id: surface.id, sources: Object.freeze([...surface.sources]), validations: Object.freeze([...(surface.validations ?? [])]) }));
  }
  // `cloud`: commands a cloud environment's setup script runs once (`setup`) and commands each cloud session runs at its
  // start (`session`), in the same `{ program, args, cwd?, env? }` form, so no secret or environment value is stored (#748).
  let cloud = null;
  if (Object.hasOwn(manifest, "cloud")) {
    const value = manifest.cloud;
    const commands = (list) => Array.isArray(list) && list.length > 0 && list.every(validCommand);
    if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).length === 0
      || Object.keys(value).some((key) => !["setup", "session"].includes(key))
      || ["setup", "session"].some((key) => Object.hasOwn(value, key) && !commands(value[key]))) fail("steering_manifest_invalid", "cloud");
    cloud = Object.freeze({ setup: Object.freeze([...(value.setup ?? [])]), session: Object.freeze([...(value.session ?? [])]) });
  }
  // `capabilities`: project-named host capabilities a validation may require, each with the probe command that exits 0
  // where the capability is present (#746). Built-in names cannot be redefined.
  let capabilities = {};
  if (Object.hasOwn(manifest, "capabilities")) {
    const value = manifest.capabilities;
    if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).length === 0
      || Object.entries(value).some(([name, probe]) => !ID_RE.test(name) || BUILTIN_CAPABILITIES.includes(name) || !validCommand(probe))) fail("steering_manifest_invalid", "capabilities");
    capabilities = Object.fromEntries(Object.entries(value).map(([name, probe]) => [name, Object.freeze({ ...probe })]));
  }
  return { worktree, changelogFragments, fullGreenActions: Object.freeze(fullGreenActions), selection, surfaces: Object.freeze(surfaces), cloud, capabilities: Object.freeze(capabilities) };
}

function validateWhen(when) {
  if (!when || typeof when !== "object" || Array.isArray(when) || !WHEN_KINDS.has(when.kind)) fail("steering_condition_invalid");
  const keys = when.kind === "always" ? ["kind"] : when.kind === "changed_paths" ? (Object.hasOwn(when, "exclude") ? ["kind", "include", "exclude"] : ["kind", "include"]) : when.kind === "path_exists" ? ["kind", "path"] : ["kind", "root", "pattern"];
  exactKeys(when, keys, "steering_condition_invalid");
  if (when.kind === "changed_paths" && (!Array.isArray(when.include) || when.include.length === 0 || !when.include.every((x) => typeof x === "string" && x))) fail("steering_condition_invalid");
  if (when.exclude && (!Array.isArray(when.exclude) || !when.exclude.every((x) => typeof x === "string" && x))) fail("steering_condition_invalid");
  if (when.kind === "path_exists" && (typeof when.path !== "string" || !when.path)) fail("steering_condition_invalid");
  if (when.kind === "glob_exists" && (![when.root, when.pattern].every((x) => typeof x === "string" && x))) fail("steering_condition_invalid");
  if (when.kind === "path_exists" && !safeRelativePath(when.path)) fail("steering_condition_invalid");
  if (when.kind === "glob_exists" && (!safeRelativePath(when.root) || when.pattern.startsWith("/") || when.pattern.includes("..") || when.pattern.startsWith("!"))) fail("steering_condition_invalid");
  if (when.kind === "changed_paths" && [...when.include, ...(when.exclude ?? [])].some((pattern) => !safeRelativePath(pattern) || pattern.startsWith("!"))) fail("steering_condition_invalid");
}

function validateConfig(validation) {
  const config = validation.config;
  if (!config || typeof config !== "object" || Array.isArray(config)) fail("steering_validation_config_invalid");
  if (validation.provider === "builtin.command") {
    exactKeys(config, ["program", "args", "cwd", "env"], "steering_validation_config_invalid");
    if (typeof config.program !== "string" || !config.program || ["sh", "bash", "zsh", "cmd", "powershell"].includes(config.program.split(/[\\/]/).at(-1).toLowerCase()) || !Array.isArray(config.args) || !config.args.every((x) => typeof x === "string") || !safeRelativePath(config.cwd || ".") || !Array.isArray(config.env) || !config.env.every((x) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(x)) || new Set(config.env).size !== config.env.length) fail("steering_validation_config_invalid");
  } else if (validation.provider === "builtin.artifact") {
    exactKeys(config, ["path", "checks"], "steering_validation_config_invalid");
    const validCheck = (check) => ["nonempty", "json"].includes(check)
      || (check && typeof check === "object" && !Array.isArray(check)
        && Object.keys(check).sort().join("\0") === ["kind", "value"].sort().join("\0")
        && ((check.kind === "sha256" && /^sha256:[0-9a-f]{64}$/.test(check.value))
          || (check.kind === "contains" && typeof check.value === "string" && check.value !== "")));
    if (!safeRelativePath(config.path) || !Array.isArray(config.checks) || !config.checks.length || !config.checks.every(validCheck)) fail("steering_validation_config_invalid");
  } else if (validation.provider === "builtin.external-evidence") {
    exactKeys(config, ["path"], "steering_validation_config_invalid");
    if (!safeRelativePath(config.path)) fail("steering_validation_config_invalid");
  }
}

export async function loadSteeringRuntime(projectRoot, { manifestPath = "steering/manifest.json", metadataOnly = false } = {}) {
  const root = resolve(projectRoot);
  const absoluteManifest = resolve(root, manifestPath);
  if (!existsSync(absoluteManifest)) fail("steering_manifest_missing");
  let manifest;
  try { manifest = JSON.parse(readFileSync(absoluteManifest, "utf8")); } catch { fail("steering_manifest_invalid"); }
  exactKeys(manifest, [...TOP_KEYS, ...OPTIONAL_TOP_KEYS.filter((key) => Object.hasOwn(manifest, key))]);
  const optional = optionalManifest(manifest);
  if (manifest.schemaVersion !== 1 || manifest.runtimeVersion !== "1" || !["managedFiles", "modules", "snippets", "extensions", "validations"].every((key) => Array.isArray(manifest[key]))) fail("steering_manifest_invalid");

  const ids = new Set();
  const addId = (kind, id) => { validateId(id); const key = `${kind}:${id}`; if (ids.has(key)) fail("steering_duplicate_id"); ids.add(key); };
  if (manifest.managedFiles.length !== 4 || manifest.modules.length !== 4) fail("steering_module_invalid");
  const managed = new Map();
  for (const record of manifest.managedFiles) {
    exactKeys(record, ["path", "template", "sha256"]);
    const role = ROLES.find((candidate) => record.path === `steering/modules/${candidate}.mjs`);
    if (!role || record.template !== `workflows/steering/templates/modules/${role}.mjs` || !/^sha256:[0-9a-f]{64}$/.test(record.sha256)) fail("steering_module_invalid");
    const managedPath = resolveSteeringPath(root, record.path, "modules");
    if (hash(readFileSync(managedPath)) !== record.sha256) fail("steering_module_invalid");
    if (managed.has(record.path)) fail("steering_duplicate_id");
    managed.set(record.path, record);
  }

  const modules = new Map();
  for (const record of manifest.modules) {
    exactKeys(record, ["id", "role", "path"]);
    if (!ROLES.includes(record.id) || record.id !== record.role || record.path !== `steering/modules/${record.role}.mjs`) fail("steering_module_invalid");
    addId("module", record.id);
    const modulePath = resolveSteeringPath(root, record.path, "modules");
    let descriptor;
    if (metadataOnly) {
      descriptor = Object.freeze({ schemaVersion: 1, id: record.id, role: record.role });
    } else {
      try { descriptor = (await import(`${pathToFileURL(modulePath).href}?sha=${hash(readFileSync(modulePath)).slice(7)}`)).default; } catch { fail("steering_module_invalid"); }
    }
    if (!Object.isFrozen(descriptor) || canonicalJson(descriptor) !== canonicalJson({ schemaVersion: 1, id: record.id, role: record.role })) fail("steering_module_invalid");
    modules.set(record.id, descriptor);
  }
  if (ROLES.some((role) => !modules.has(role))) fail("steering_module_invalid");

  const snippets = [];
  for (const record of manifest.snippets) {
    if (!record || typeof record !== "object" || Array.isArray(record)) fail("steering_manifest_invalid");
    exactKeys(record, ["id", "path", "consumers", "slot", "order"]);
    addId("snippet", record.id);
    const snippetPath = resolveSteeringPath(root, record.path, "snippets");
    if (!Array.isArray(record.consumers) || !record.consumers.length || record.consumers.some((value) => !ALLOWED_CONSUMERS.includes(value)) || !ALLOWED_SLOTS.includes(record.slot) || !Number.isFinite(record.order)) fail("steering_manifest_invalid");
    snippets.push(Object.freeze({ ...record, absolutePath: snippetPath }));
  }

  const extensions = [];
  const providers = new Map([...BUILTIN_PROVIDERS].map((id) => [id, { kind: "builtin", handler: null }]));
  for (const record of manifest.extensions) {
    exactKeys(record, ["id", "path", "providers"]);
    addId("extension", record.id);
    if (!Array.isArray(record.providers) || !record.providers.length) fail("steering_extension_invalid");
    const extensionPath = resolveSteeringPath(root, record.path, "extensions");
    const declaredProviders = new Set();
    for (const providerId of record.providers) {
      validateId(providerId);
      if (declaredProviders.has(providerId) || providers.has(providerId)) fail("steering_duplicate_id");
      declaredProviders.add(providerId);
    }
    let extension;
    if (!metadataOnly) {
      try { extension = (await import(`${pathToFileURL(extensionPath).href}?sha=${hash(readFileSync(extensionPath)).slice(7)}`)).extension; } catch { fail("steering_extension_invalid"); }
      if (!extension || !Object.isFrozen(extension) || extension.schemaVersion !== 1 || extension.id !== record.id || !extension.providers || Object.keys(extension.providers).sort().join("\0") !== [...record.providers].sort().join("\0")) fail("steering_extension_invalid");
    }
    for (const providerId of record.providers) {
      if (!metadataOnly && typeof extension.providers[providerId] !== "function") fail("steering_extension_invalid");
      providers.set(providerId, { kind: "extension", handler: metadataOnly ? null : extension.providers[providerId] });
    }
    extensions.push(metadataOnly ? Object.freeze({ id: record.id, providers: record.providers }) : extension);
  }

  const validations = [];
  for (const record of manifest.validations) {
    if (!record || typeof record !== "object" || Array.isArray(record)) fail("steering_manifest_invalid");
    exactKeys(record, ["id", "provider", "required", "when", "config", ...OPTIONAL_VALIDATION_KEYS.filter((key) => Object.hasOwn(record, key))]);
    // `coverage-command` names the log a failed coverage command leaves beside the validation logs (#759).
    if (record.id === "coverage-command") fail("steering_manifest_invalid", "validation id coverage-command is reserved");
    addId("validation", record.id);
    validateId(record.provider);
    if (!providers.has(record.provider)) fail("steering_provider_unresolved");
    if (typeof record.required !== "boolean") fail("steering_manifest_invalid");
    validateWhen(record.when);
    validateConfig(record);
    if (Object.hasOwn(record, "tier") && !VALIDATION_TIERS.includes(record.tier)) fail("steering_validation_invalid", "tier");
    if (Object.hasOwn(record, "heavy") && typeof record.heavy !== "boolean" && !(Number.isSafeInteger(record.heavy) && record.heavy >= 1)) fail("steering_validation_invalid", "heavy");
    if (Object.hasOwn(record, "concurrent") && typeof record.concurrent !== "boolean") fail("steering_validation_invalid", "concurrent");
    if (Object.hasOwn(record, "preparedBy") && record.preparedBy !== PREPARED_BY_VERIFY) fail("steering_validation_invalid", "preparedBy");
    if (Object.hasOwn(record, "requires") && (!Array.isArray(record.requires) || record.requires.length === 0
      || new Set(record.requires).size !== record.requires.length
      || !record.requires.every((name) => BUILTIN_CAPABILITIES.includes(name) || Object.hasOwn(optional.capabilities, name)))) fail("steering_validation_invalid", "requires");
    validateSelection(record, optional.selection);
    // `exclusive`: the machine-wide resource the validation's command holds while it runs (#833). The coverage run
    // replaces an opted-in validation's own command, so there the key needs `afterCoverage`.
    if (Object.hasOwn(record, "exclusive") && (typeof record.exclusive !== "string" || !EXCLUSIVE_NAME_RE.test(record.exclusive)
      || (record.selection === true && record.afterCoverage !== true))) fail("steering_validation_invalid", "exclusive");
    // `after`: validation ids this one starts after (#801). `preflight` and `remediate`: commands run before the
    // validation and before a retry after an environment failure (#797).
    if (Object.hasOwn(record, "after") && (!Array.isArray(record.after) || record.after.length === 0 || !record.after.every((id) => typeof id === "string" && ID_RE.test(id) && id !== record.id)
      || new Set(record.after).size !== record.after.length)) fail("steering_validation_invalid", "after");
    for (const key of ["preflight", "remediate"]) if (Object.hasOwn(record, key) && !validCommand(record[key])) fail("steering_validation_invalid", key);
    if (Object.hasOwn(record, "environmentExitCodes") && (!Array.isArray(record.environmentExitCodes) || !record.environmentExitCodes.every((code) => Number.isSafeInteger(code) && code > 0 && code < 256))) fail("steering_validation_invalid", "environmentExitCodes");
    if (Object.hasOwn(record, "environmentRetries") && !(Number.isSafeInteger(record.environmentRetries) && record.environmentRetries >= 0 && record.environmentRetries <= 5)) fail("steering_validation_invalid", "environmentRetries");
    const { timeoutMs: _legacyTimeoutMs, ...validation } = record;
    validations.push(Object.freeze(validation));
  }

  const validationIds = new Set(validations.map((validation) => validation.id));
  if (validations.some((validation) => (validation.after ?? []).some((id) => !validationIds.has(id)))) fail("steering_validation_invalid", "after");
  {
    const afterOf = new Map(validations.map((validation) => [validation.id, validation.after ?? []]));
    const state = new Map();
    const cyclic = (id) => {
      if (state.get(id) === 1) return true;
      if (state.get(id) === 2) return false;
      state.set(id, 1);
      const found = afterOf.get(id).some(cyclic);
      state.set(id, 2);
      return found;
    };
    if ([...afterOf.keys()].some(cyclic)) fail("steering_validation_invalid", "after: cycle");
  }
  if ((optional.selection?.rules ?? []).some((rule) => rule.validation && !validationIds.has(rule.validation))) fail("steering_manifest_invalid", "selection.rules");
  if (optional.surfaces.some((surface) => surface.validations.some((id) => !validationIds.has(id)))) fail("steering_manifest_invalid", "surfaces");
  // An opted-in validation runs the selected tests; binding it to a surface too would let an unselected surface pass
  // it without running them.
  const optedIn = new Set(validations.filter((validation) => validation.selection === true).map((validation) => validation.id));
  if (optional.surfaces.some((surface) => surface.validations.some((id) => optedIn.has(id)))) fail("steering_manifest_invalid", "surfaces");

  const steeringFiles = [absoluteManifest, ...manifest.modules.map((x) => resolve(root, x.path)), ...manifest.snippets.map((x) => resolve(root, x.path)), ...manifest.extensions.map((x) => resolve(root, x.path))];
  const steeringHash = hash(steeringFiles.map((file) => `${relative(root, file)}\0${readFileSync(file)}`).join("\0"));
  const registrationHash = hash(canonicalJson({ snippets: manifest.snippets, extensions: manifest.extensions, validations: manifest.validations }));
  // Tiers apply only once a validation declares one; a project that declares none keeps every validation pre-merge.
  const tiered = validations.some((validation) => Object.hasOwn(validation, "tier"));
  return Object.freeze({ projectRoot: root, manifest, modules, snippets, extensions, providers, validations, steeringHash, registrationHash, tiered, ...optional });
}

/** The tier a validation runs in: its declared tier, or `change` (before merge) when it declares none. */
export function validationTier(validation) {
  return validation?.tier === "full" ? "full" : "change";
}

/** Reads only the optional manifest settings (worktree commands, changelog fragments, full-green actions), validated. */
export function readManifestOptions(projectRoot) {
  const path = resolve(projectRoot, "steering/manifest.json");
  if (!existsSync(path)) return { worktree: null, changelogFragments: Object.freeze({ directory: DEFAULT_FRAGMENTS_DIR }), fullGreenActions: Object.freeze([]), selection: null, surfaces: Object.freeze([]), cloud: null, capabilities: Object.freeze({}) };
  let manifest;
  try { manifest = JSON.parse(readFileSync(path, "utf8")); } catch { fail("steering_manifest_invalid"); }
  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) fail("steering_manifest_invalid");
  return optionalManifest(manifest);
}

export function projectPromptFragments(runtime) {
  return runtime.snippets.map((record) => Object.freeze({
    id: record.id,
    provider: `project:${record.id}`,
    source: record.path,
    consumers: record.consumers,
    slot: record.slot,
    order: record.order,
    body: readFileSync(record.absolutePath, "utf8"),
  }));
}
