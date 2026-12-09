/** Long-held locks under the git common directory (#821): the merge lock, held only between "merge the default branch
 * in" and "merge the pull request", and the per-issue run lock that keeps two controllers off one issue.
 *
 * A lock is one JSON file naming its holder's pid, host and process start token. A holder that has died (or whose pid
 * now names a later process) loses the lock to the next taker without a person. */
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { hostname as osHostname } from "node:os";
import { join } from "node:path";
import { holderAlive, processStartToken } from "./heavy-pool.mjs";
import { processAlive, sharedStateDir, withLock } from "../scripts/sdlc-shared-state.mjs";

const POLL_MS = 5_000;

function readHolder(path) {
  try { return JSON.parse(readFileSync(path, "utf8")); } catch { return null; }
}

function live(holder, { hostname, alive, startToken }) {
  if (!holder || !Number.isSafeInteger(holder.pid)) return false;
  if (holder.host !== hostname) return true; // another host's holder cannot be checked: honour it
  return holderAlive(holder.pid, holder.start, { alive, startToken });
}

export function lockPath(root, name) { return join(sharedStateDir(root), `${name}.held.json`); }

/** Takes `name` once if it is free or its holder is dead. Returns `{ acquired, holder }`. */
export function tryAcquire(root, name, info = {}, { pid = process.pid, hostname = osHostname(), alive = processAlive,
  startToken = processStartToken, now = Date.now } = {}) {
  const dir = sharedStateDir(root);
  const path = join(dir, `${name}.held.json`);
  return withLock(dir, `${name}-held`, () => {
    const holder = readHolder(path);
    if (holder && holder.pid === pid && holder.host === hostname) return { acquired: true, holder };
    if (live(holder, { hostname, alive, startToken })) return { acquired: false, holder };
    const record = { ...info, pid, host: hostname, start: startToken(pid), acquiredAt: new Date(now()).toISOString(), takenFrom: holder ? holder.pid : null };
    writeFileSync(path, `${JSON.stringify(record, null, 2)}\n`, { mode: 0o600 });
    return { acquired: true, holder: record };
  });
}

/** Waits for `name`, polling. Resolves `{ holder, waitedMs }`; rejects on abort. */
export async function acquire(root, name, info = {}, { signal, pollMs = POLL_MS, onWait, now = Date.now, ...options } = {}) {
  const startedAt = now();
  let announced = false;
  for (;;) {
    const result = tryAcquire(root, name, info, { now, ...options });
    if (result.acquired) return { holder: result.holder, waitedMs: now() - startedAt };
    if (!announced) { onWait?.(result.holder); announced = true; }
    if (signal?.aborted) throw new Error("aborted");
    await new Promise((resolvePromise) => setTimeout(resolvePromise, pollMs));
  }
}

/** Releases `name` when this process holds it. */
export function release(root, name, { pid = process.pid, hostname = osHostname() } = {}) {
  const dir = sharedStateDir(root);
  const path = join(dir, `${name}.held.json`);
  withLock(dir, `${name}-held`, () => {
    const holder = readHolder(path);
    if (holder?.pid === pid && holder.host === hostname) rmSync(path, { force: true });
  });
}

export function currentHolder(root, name, { hostname = osHostname(), alive = processAlive, startToken = processStartToken } = {}) {
  const holder = readHolder(join(sharedStateDir(root), `${name}.held.json`));
  return live(holder, { hostname, alive, startToken }) ? holder : null;
}
