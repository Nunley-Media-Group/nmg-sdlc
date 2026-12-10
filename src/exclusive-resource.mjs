// Machine-wide exclusive resources (#833): a validation that declares `"exclusive": "<name>"` runs only while its gate
// holds the resource of that name, so two gates that need the same devices run that validation one after the other.
// A resource has one holder; waiters take tickets and are served first come, first served. A holder or waiter whose
// process is dead is reclaimed; a live holder never is, and a wait has no deadline.
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { holderAlive, hostStateDir, processStartToken, underReclaimGuard } from "./heavy-pool.mjs";

const POLL_MS = 500;
// A record that stays unreadable this long was left by a writer that died before recording itself.
const UNREADABLE_MS = 10_000;
/** A resource name: lower-case letters, digits, `.`, `_` and `-`, at most 64 characters. It names a directory. */
export const EXCLUSIVE_NAME_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/;

const resourceDir = (env, name) => join(hostStateDir(env), "exclusive", name);
const lockPath = (env, name) => join(resourceDir(env, name), "holder.lock");
const ticketPath = (env, name, id) => join(resourceDir(env, name), `ticket-${id}.json`);

function readJson(path) {
  try { return JSON.parse(readFileSync(path, "utf8")); } catch { return null; }
}
function staleFile(path) {
  try { return Date.now() - statSync(path).mtimeMs > UNREADABLE_MS; } catch { return true; /* removed meanwhile */ }
}
function validRecord(record) {
  return record?.schemaVersion === 1 && typeof record.id === "string" && /^[\w-]+$/.test(record.id)
    && Number.isSafeInteger(record.pid) && record.pid > 0 && typeof record.label === "string";
}
function checkName(name) {
  if (typeof name !== "string" || !EXCLUSIVE_NAME_RE.test(name)) throw Object.assign(new Error(`invalid exclusive resource name: ${String(name)}`), { reasonCode: "exclusive_name_invalid" });
}
const described = (record) => ({ pid: record.pid, label: record.label, projectRoot: record.projectRoot ?? null,
  ...(Number.isSafeInteger(record.issue) ? { issue: record.issue } : {}) });

/** The holder on record for `name`, as `{ pid, label, projectRoot, startedAt, alive }` (plus `issue` when it recorded
 * one), or null when the resource is free. A holder whose process is gone is listed with `alive: false` until reclaimed. */
export function exclusiveResourceHolder(name, { env = process.env, alive, startToken } = {}) {
  checkName(name);
  const record = readJson(lockPath(env, name));
  if (!validRecord(record)) return null;
  return { ...described(record), startedAt: record.startedAt ?? null,
    alive: holderAlive(record.pid, record.processStart, { ...(alive ? { alive } : {}), ...(startToken ? { startToken } : {}) }) };
}

/** The live tickets of `name`, first come first. With `prune`, a dead waiter's ticket and a ticket or temporary file
 * that stayed unreadable are removed; the ticket `keep` always counts as live. */
function readTickets(env, name, check, { keep = null, prune = false } = {}) {
  let names = [];
  try { names = readdirSync(resourceDir(env, name)); } catch { return []; }
  const tickets = [];
  for (const file of names) {
    const path = join(resourceDir(env, name), file);
    if (file.endsWith(".tmp")) { if (prune && staleFile(path)) rmSync(path, { force: true }); continue; }
    if (!/^ticket-[\w-]+\.json$/.test(file)) continue;
    const record = readJson(path);
    if (validRecord(record) && Number.isSafeInteger(record.enqueuedAt)) {
      if (record.id === keep || holderAlive(record.pid, record.processStart, check)) tickets.push(record);
      else if (prune) rmSync(path, { force: true });
    } else if (prune && staleFile(path)) rmSync(path, { force: true });
  }
  return tickets.sort((left, right) => left.enqueuedAt - right.enqueuedAt || (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));
}

/** The waiters for `name` in the order they will be served, as `{ position, pid, label, projectRoot, enqueuedAt }`
 * (plus `issue` when the waiter recorded one). Read-only. */
export function exclusiveResourceWaiters(name, { env = process.env, alive, startToken } = {}) {
  checkName(name);
  const check = { ...(alive ? { alive } : {}), ...(startToken ? { startToken } : {}) };
  return readTickets(env, name, check).map((ticket, index) => ({ position: index + 1, ...described(ticket), enqueuedAt: ticket.enqueuedAt }));
}

/** One attempt to take the lock: writes `record` when the resource is free, reclaiming a dead holder's lock on the way.
 * Returns true when taken, else the holder that stands in the way (or null when it cannot be read yet). */
function tryTake(env, name, record, check) {
  const path = lockPath(env, name);
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      writeFileSync(path, `${JSON.stringify(record, null, 2)}\n`, { flag: "wx", mode: 0o600 });
      return true;
    } catch (error) {
      if (error?.code !== "EEXIST") throw error;
    }
    const holder = readJson(path);
    // Released between the write and the read: the write is tried again, and nothing is removed.
    if (holder === null && !existsSync(path)) continue;
    const reclaimable = validRecord(holder) ? !holderAlive(holder.pid, holder.processStart, check) : holder !== null || staleFile(path);
    if (!reclaimable) return validRecord(holder) ? holder : null;
    // Another waiter that read the same dead holder may already hold the lock itself, so it is removed only under the
    // reclaim guard, and only if it still holds what was read.
    const removed = underReclaimGuard(path, () => {
      if (!existsSync(path) || JSON.stringify(readJson(path)) !== JSON.stringify(holder)) return false;
      rmSync(path, { force: true });
      return true;
    }, check);
    if (!removed) return null;
  }
  return null;
}

/**
 * Waits for the exclusive resource `name` and takes it. The waiter holds a ticket in `<host state>/exclusive/<name>/`
 * and is served when its ticket is the oldest live one and the resource has no live holder. `onWait(holder)` is called
 * once, the first time a live holder stands in the way. Returns `{ name, waitedMs, release }`; `release` frees the
 * resource only while this acquisition still holds it. An aborted `signal` rejects with reasonCode `cancelled` and
 * removes the ticket. With `wait: false` the resource is taken only when it is free and no earlier waiter stands
 * ahead; otherwise the call resolves null at once and leaves no ticket.
 */
export async function acquireExclusiveResource({ name, label, projectRoot = null, issue = null, env = process.env, pid = process.pid, now = Date.now,
  alive, startToken = processStartToken, signal, pollMs = POLL_MS, onWait = () => {}, wait = true,
  sleep = (ms) => new Promise((done) => { setTimeout(done, ms); }) } = {}) {
  checkName(name);
  const check = { ...(alive ? { alive } : {}), startToken };
  const started = now();
  const processStart = startToken(pid);
  const id = `${Math.max(0, started).toString(36)}-${pid}-${randomBytes(4).toString("hex")}`;
  const record = { schemaVersion: 1, id, pid, label: String(label ?? "exclusive job"), projectRoot, ...(Number.isSafeInteger(issue) ? { issue } : {}),
    ...(processStart ? { processStart } : {}) };
  const ticket = { ...record, enqueuedAt: started };
  const ticketFile = ticketPath(env, name, id);
  const writeTicket = () => {
    mkdirSync(resourceDir(env, name), { recursive: true });
    const temporary = `${ticketFile}.${randomBytes(4).toString("hex")}.tmp`;
    writeFileSync(temporary, `${JSON.stringify(ticket, null, 2)}\n`, { flag: "wx", mode: 0o600 });
    renameSync(temporary, ticketFile);
  };
  writeTicket();
  let waited = false;
  let told = false;
  let startedAt = started;
  try {
    for (;;) {
      if (signal?.aborted) throw Object.assign(new Error("exclusive resource wait cancelled"), { reasonCode: "cancelled" });
      startedAt = now();
      // A ticket removed from outside (a cleared directory) is written again with its first time, so the waiter keeps
      // its place and is still served.
      if (!existsSync(ticketFile)) writeTicket();
      let blocker = null;
      // Only the oldest live ticket tries the lock, so waiters are served in the order they arrived.
      if (readTickets(env, name, check, { keep: id, prune: true })[0]?.id === id) {
        const outcome = tryTake(env, name, { ...record, startedAt }, check);
        if (outcome === true) break;
        blocker = outcome;
      }
      if (!wait) return null;
      if (blocker && !told) { told = true; try { onWait(described(blocker)); } catch { /* reporting is advisory */ } }
      await sleep(pollMs);
      waited = true;
    }
  } finally {
    rmSync(ticketFile, { force: true });
  }
  let released = false;
  const release = () => {
    if (released) return false;
    released = true;
    if (readJson(lockPath(env, name))?.id !== id) return false;
    rmSync(lockPath(env, name), { force: true });
    return true;
  };
  return { name, waitedMs: waited ? Math.max(0, startedAt - started) : 0, release };
}
