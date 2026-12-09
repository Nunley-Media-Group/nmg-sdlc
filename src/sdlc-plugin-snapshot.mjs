/** A delivery finishes on the plugin version it started on (#823).
 *
 * At a fresh start the controller copies the plugin's runtime (scripts, src, workflows, agents, references and the
 * manifest) to `~/.nmg-sdlc/plugin-snapshots/<version>-<digest>/` and runs the rest of the delivery from that copy. A
 * plugin update during the run changes nothing for it; the next delivery snapshots the newest installed version. */
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { hostStateDir } from "./heavy-pool.mjs";

/** Bump when the run record, the handoffs or the review record change shape: a resumed run whose snapshot is gone
 * continues on the installed plugin only while this matches. */
export const RUN_SCHEMA = 1;
export const SNAPSHOT_ENTRIES = Object.freeze(["scripts", "src", "workflows", "agents", "references", "hooks", "steering",
  ".claude-plugin", "package.json", "VERSION"]);
const SKIP = new Set(["node_modules", "__tests__", "coverage"]);

export function pluginVersion(root) {
  try { return readFileSync(join(root, "VERSION"), "utf8").trim() || "unknown"; } catch { return "unknown"; }
}

function walk(root, dir, out) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (SKIP.has(entry.name)) continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) walk(root, path, out);
    else if (entry.isFile()) out.push(relative(root, path).split(sep).join("/"));
  }
  return out;
}

/** A digest of the plugin's runtime files: two installs with the same files share one snapshot. */
export function pluginDigest(root) {
  const hash = createHash("sha256");
  for (const name of SNAPSHOT_ENTRIES) {
    const path = join(root, name);
    if (!existsSync(path)) continue;
    const files = statSync(path).isDirectory() ? walk(root, path, []).sort() : [name];
    for (const file of files) hash.update(file).update("\0").update(readFileSync(join(root, file))).update("\0");
  }
  return hash.digest("hex").slice(0, 16);
}

export function snapshotsDir(env = process.env) { return join(hostStateDir(env), "plugin-snapshots"); }

/** Copies `root` into the snapshot store (once per digest) and returns `{ dir, version, digest }`. */
export function takeSnapshot(root, { env = process.env } = {}) {
  const version = pluginVersion(root);
  const digest = pluginDigest(root);
  const dir = join(snapshotsDir(env), `${version}-${digest}`);
  if (!existsSync(join(dir, ".complete"))) {
    const staging = `${dir}.${process.pid}.tmp`;
    rmSync(staging, { recursive: true, force: true });
    mkdirSync(staging, { recursive: true });
    for (const name of SNAPSHOT_ENTRIES) {
      const path = join(root, name);
      if (!existsSync(path)) continue;
      cpSync(path, join(staging, name), { recursive: true, filter: (source) => !source.split(sep).some((part) => SKIP.has(part)) });
    }
    writeFileSync(join(staging, ".complete"), `${JSON.stringify({ version, digest, takenAt: new Date().toISOString(), from: root })}\n`);
    try { renameSync(staging, dir); } catch (error) {
      rmSync(staging, { recursive: true, force: true });
      if (!existsSync(join(dir, ".complete"))) throw error;
    }
  }
  return { dir, version, digest };
}

export function snapshotUsable(dir) { return Boolean(dir) && existsSync(join(dir, ".complete")) && existsSync(join(dir, "scripts", "sdlc-execute.mjs")); }
