// The non-code path classes shared by the fallback replay audit (#660) and the gate explanation (#658): one definition of
// which changed paths are documentation, steering text, workflow files, ignore files or VERSION rather than code.
import { posix } from "node:path";

const DOC_EXTENSIONS = new Set([".md", ".mdx", ".markdown", ".rst", ".adoc", ".txt"]);
const IGNORE_BASENAME = /^\.[A-Za-z0-9_-]*ignore$/;
const WORKFLOW_YAML = /^\.github\/workflows\/[^/]+\.ya?ml$/;
const LICENSE_BASENAME = /^(LICENSE(\..+)?|COPYING)$/;

/**
 * The non-code class of a repository-relative POSIX path: `version`, `ignore`, `workflow`, `steering-text` or `docs`,
 * the first rule that matches. Null for code. Deterministic from the path alone.
 */
export function nonCodeClassOf(path) {
  const normalized = String(path);
  const base = posix.basename(normalized);
  const extension = posix.extname(normalized).toLowerCase();
  if (base === "VERSION") return "version";
  if (IGNORE_BASENAME.test(base)) return "ignore";
  if (WORKFLOW_YAML.test(normalized) || (normalized.startsWith("workflows/") && extension === ".md")) return "workflow";
  if (normalized.startsWith("steering/") && (extension === ".md" || extension === ".txt")) return "steering-text";
  if (DOC_EXTENSIONS.has(extension) || LICENSE_BASENAME.test(base) || normalized.startsWith("docs/")) return "docs";
  return null;
}

/** Whether a path is non-code: documentation, steering text, a workflow file, an ignore file or `VERSION`. */
export function isNonCodePath(path) {
  return nonCodeClassOf(path) !== null;
}
