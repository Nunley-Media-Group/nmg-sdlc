// The plain-text explanation of a verification gate's change selection: which tests and validations run and why,
// whether a fallback path forced a whole-suite run, and whether only non-code files forced it. It reads the gate's
// resolved state and makes no selection call, so it is safe to print before any validation runs.
import { rejectionSummary, fallbackPathsOf } from "./sdlc-test-selection.mjs";
import { matches } from "./sdlc-glob.mjs";

const IGNORE_FILE = /^\.[A-Za-z0-9_-]*ignore$/;
const WORKFLOW_FILE = /\.ya?ml$/;
const STEERING_TEXT = /\.(?:md|txt)$/;
const DOCUMENTATION = /\.(?:md|mdx|markdown|rst|txt|adoc)$/;

/**
 * The non-code class of a project-relative POSIX path, or null for a code path. Checked in this order: `VERSION`,
 * an ignore file, a workflow file, steering text, documentation. The result depends only on the path string.
 */
export function nonCodeKind(path) {
  const name = path.slice(path.lastIndexOf("/") + 1);
  if (name === "VERSION") return "VERSION";
  if (IGNORE_FILE.test(name)) return "ignore file";
  if (path.startsWith(".github/workflows/") && WORKFLOW_FILE.test(path)) return "workflow file";
  if (path.startsWith("steering/") && STEERING_TEXT.test(path)) return "steering text";
  if (DOCUMENTATION.test(path)) return "documentation";
  return null;
}

/** One entry per changed path that matches a fallback glob: `{ path, glob }`, the first glob the path matches. */
export function fallbackForcers(paths, runtime) {
  const globs = fallbackPathsOf(runtime);
  return paths
    .filter((path) => matches(path, globs))
    .map((path) => ({ path, glob: globs.find((glob) => matches(path, [glob])) }));
}

/** The fallback forcers as `{ path, kind }` when every one of them is a non-code path, otherwise none. */
function nonCodeForcersOf(paths, runtime) {
  const forcers = fallbackForcers(paths, runtime).map(({ path }) => ({ path, kind: nonCodeKind(path) }));
  return forcers.length && forcers.every(({ kind }) => kind !== null) ? forcers : [];
}

function testLines({ runtime, selectionPaths, versionOnly, selection, docsOnly, carriedFrom }) {
  if (carriedFrom) return ["Tests:", `  none run: the gate passed at ${carriedFrom} and nothing it depends on changed`];
  if (!selection) return ["Tests:", "  no change selection is declared; validations run their full commands"];
  const lines = ["Tests:"];
  if (selection.mode === "all") {
    if (selection.reason === "fallback_path") {
      lines.push("  every test runs");
      const forcers = fallbackForcers(selectionPaths, runtime);
      for (const { path, glob } of forcers) lines.push(`  changed path \`${path}\` matches fallback glob \`${glob}\``);
      const nonCode = nonCodeForcersOf(selectionPaths, runtime);
      if (nonCode.length) {
        lines.push(`  only non-code files forced the whole-suite run: ${nonCode.map(({ path, kind }) => `${path} (${kind})`).join(", ")}`);
      }
    } else if (selection.reason === "selection_failed") {
      lines.push(`  every test runs: the selection call failed: ${selection.detail ?? "unknown error"}`);
    } else {
      lines.push("  every test runs: the selection call answered all");
    }
  } else if (selection.tests.length) {
    const reused = selection.reused ? ", reused from the stored selection" : "";
    lines.push(`  ${selection.tests.length} test(s) selected by the gate:selection call (claude:${selection.model})${reused}`);
    for (const test of selection.tests) lines.push(`    ${test}`);
  } else {
    lines.push(`  no test selected${docsOnly ? " (docs-only change)" : ""}`);
  }
  for (const path of versionOnly) lines.push(`  version-only change to \`${path}\` forces nothing`);
  return lines;
}

function surfacesLine(selectedSurfaces, required) {
  const named = selectedSurfaces.map((id) => (required.includes(id) ? `${id} (required)` : id));
  return `Surfaces: ${named.length ? named.join(", ") : "none"}`;
}

/**
 * The reason each registered validation gives for this gate, in registration order, as `{ id, applicable, reason,
 * runs, carried }`. `runs` is true for the reasons that run the validation (every test, the selected tests, a
 * `runs: …` condition) and false for the rest; `carried` is true only for a carried result; `applicable` is false when
 * the tier or the changed paths leave the validation out.
 */
export function validationReasons({ runtime, paths, applies, selection = null, selectedSurfaces = null, carriedFrom = null }) {
  return runtime.validations.map((validation) => {
    const entry = (reason, runs = false, carried = false) => ({ id: validation.id, applicable: true, reason, runs, carried });
    if (!applies(validation)) return { id: validation.id, applicable: false, reason: "not run: not applicable to this change", runs: false, carried: false };
    if (carriedFrom) return entry(`carried: passed at ${carriedFrom}, nothing it depends on changed`, false, true);
    if (selection && validation.selection === true) {
      if (selection.mode === "all") return entry("runs every test", true);
      return selection.tests.length ? entry(`runs the ${selection.tests.length} selected test(s)`, true) : entry("runs no test (none selected)");
    }
    const bound = runtime.surfaces.filter((surface) => surface.validations.includes(validation.id)).map((surface) => surface.id);
    if (selection && bound.length) {
      const chosen = bound.filter((id) => (selectedSurfaces ?? []).includes(id));
      return chosen.length ? entry(`runs: surface ${chosen.join(", ")} selected`, true) : entry("passes without running: no bound surface selected");
    }
    if (validation.when.kind === "changed_paths") {
      const { include, exclude } = validation.when;
      const first = paths.find((path) => matches(path, include) && !(exclude && matches(path, exclude)));
      return entry(first === undefined ? "runs: its changed-path condition holds" : `runs: changed path \`${first}\` matches its condition`, true);
    }
    return entry(validation.when.kind === "always" ? "runs: always" : `runs: condition ${validation.when.kind} holds`, true);
  });
}

function validationLines(args) {
  if (args.runtime.validations.length === 0) {
    return ["warning: no_validation_registered: steering/manifest.json registers no validation, so the gate runs nothing"];
  }
  return ["Validations:", ...validationReasons(args).map(({ id, reason }) => `  ${id}: ${reason}`)];
}

/**
 * The explanation text of one gate's selection, lines joined with `\n`, in this order: the header, the Tests section,
 * the Surfaces line (when a selection exists), the Validations section (or the zero-validation warning), and the
 * Rejection line when the selection set one. `carriedFrom` marks a gate that carried every result forward.
 */
export function explainSelection({ issue, runtime, paths, selectionPaths = paths, versionOnly = [], applies, selection = null,
  selectedSurfaces = null, docsOnly = false, rejection = null, carriedFrom = null }) {
  const subject = issue === null || issue === undefined ? "the full run" : `#${issue}`;
  const lines = [`Gate selection for ${subject}: ${paths.length} changed path(s)`];
  lines.push(...testLines({ runtime, selectionPaths, versionOnly, selection, docsOnly, carriedFrom }));
  if (selectedSurfaces && !carriedFrom) lines.push(surfacesLine(selectedSurfaces, selection?.requiredSurfaces ?? []));
  lines.push(...validationLines({ runtime, paths, applies, selection, selectedSurfaces, carriedFrom }));
  if (rejection) lines.push(`Rejection: ${rejectionSummary(rejection)}`);
  return lines.join("\n");
}

/**
 * The structured preview of one gate's selection, shown before the gate runs. `validations` lists every applicable
 * validation with the reason the explanation prints for it; `selected` the ids that run; `nonCodePaths` the paths that
 * alone forced a whole-suite run, with their kind; `empty` is true when nothing runs and nothing is carried. It takes
 * the explanation's arguments plus `headSha`.
 */
export function selectionPreview({ headSha, runtime, paths, selectionPaths = paths, applies, selection = null, selectedSurfaces = null,
  carriedFrom = null }) {
  const validations = validationReasons({ runtime, paths, applies, selection, selectedSurfaces, carriedFrom })
    .filter((entry) => entry.applicable)
    .map(({ id, reason, runs, carried }) => ({ id, reason, runs, carried }));
  const nonCodePaths = !carriedFrom && selection?.mode === "all" && selection.reason === "fallback_path"
    ? nonCodeForcersOf(selectionPaths, runtime) : [];
  return {
    headSha,
    validations,
    selected: validations.filter((entry) => entry.runs).map((entry) => entry.id),
    nonCodeWholeSuite: nonCodePaths.length > 0,
    nonCodePaths,
    empty: !validations.some((entry) => entry.runs || entry.carried),
    carriedFrom,
  };
}
