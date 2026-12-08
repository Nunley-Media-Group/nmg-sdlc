// The host-wide heavy-job pool: a machine-level, weighted capacity shared by every project and session on this machine.
// A job that steering marks as heavy declares a cost and holds that much capacity while it runs. Waiters take tickets in a
// queue that is fair across projects (round-robin by git common directory) and first-in-first-out within one project, so
// no project and no large job is starved. A holder or waiter whose process is dead is reclaimed; a live holder never is.
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { linkSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { availableParallelism, cpus, hostname as osHostname, homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";

const POLL_MS = 500;
// How often, and how soon, a waiter tries the queue lock again when another process holds it.
const GUARD_RETRIES = 25;
const GUARD_RETRY_MS = 20;
// A holder still running after this long is reported as an overrun. It is never expired: only its exit frees its capacity.
export const HEAVY_OVERRUN_MS = 60 * 60 * 1000;
// A lock file that stays unreadable this long was left by a writer that died before recording itself.
const UNREADABLE_LOCK_MS = 10_000;
export const HOST_STATE_ENV = "NMG_SDLC_HOST_STATE_DIR";

/** The machine-level nmg-sdlc state directory: `NMG_SDLC_HOST_STATE_DIR`, or `~/.nmg-sdlc`. */
export function hostStateDir(env = process.env) {
  const override = env?.[HOST_STATE_ENV];
  return typeof override === "string" && override.trim() ? override : join(homedir(), ".nmg-sdlc");
}

function readJson(path) {
  try { return JSON.parse(readFileSync(path, "utf8")); } catch { return null; }
}

const positiveInteger = (value) => (Number.isSafeInteger(value) && value >= 1 ? value : null);

function cpuCount() {
  try { return Math.max(1, availableParallelism()); } catch { return Math.max(1, cpus()?.length ?? 1); }
}

/**
 * The pool's configuration, read from `<host state>/config.json` on every call: `{ capacity, defaultCost }`.
 * - `heavyJobCapacity` (positive integer) sets the capacity; `heavyJobDefaultCost` the cost of a job that declares none
 *   (default: half the capacity, rounded up, so two undeclared heavy jobs run side by side).
 * - Without `heavyJobCapacity`, a legacy `heavyJobSlots: N` keeps its meaning: capacity N, each undeclared job costs 1.
 * - With neither, the capacity is the machine's CPU count.
 * The default cost never exceeds the capacity.
 */
export function heavyPoolConfig(env = process.env, { cpuCount: cores = cpuCount } = {}) {
  const config = readJson(join(hostStateDir(env), "config.json")) ?? {};
  const declared = positiveInteger(config?.heavyJobCapacity);
  const slots = positiveInteger(config?.heavyJobSlots);
  const capacity = declared ?? slots ?? Math.max(1, cores());
  const defaultCost = positiveInteger(config?.heavyJobDefaultCost)
    ?? (declared === null && slots !== null ? 1 : Math.max(1, Math.ceil(capacity / 2)));
  return { capacity, defaultCost: Math.min(defaultCost, capacity) };
}

/** The capacity a job takes: its declared positive integer cost, or the default cost, never more than the capacity
 * (a job that declares more than the capacity runs alone). */
export function heavyJobCost(cost, config) {
  return Math.min(positiveInteger(cost) ?? config.defaultCost, config.capacity);
}

function poolDir(env) { return join(hostStateDir(env), "heavy-jobs"); }
function queueDir(env) { return join(hostStateDir(env), "heavy-queue"); }
function slotPath(env, slot) { return join(poolDir(env), `slot-${slot}.lock`); }

function defaultAlive(pid) {
  try { process.kill(pid, 0); return true; } catch (error) { return error?.code === "EPERM"; }
}

// How long a process start token is reused for one pid, so a waiter polling a held lock does not spawn a process per poll.
const START_TOKEN_TTL_MS = 5_000;
const startTokens = new Map();

// `ps -o lstart=` prints the start time in the caller's time zone and locale, so it runs with fixed ones: every process
// then reads one token for a pid whatever its own TZ, LANG, LC_ALL or LC_TIME.
const PS_ENV = { PATH: process.env.PATH ?? "/usr/bin:/bin", TZ: "UTC", LC_ALL: "C", LANG: "C", LC_TIME: "C" };

function readStartToken(pid, platform) {
  if (platform === "linux") {
    try {
      const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
      // Field 22 (starttime) is the 20th field after the parenthesized command name, which may contain spaces.
      const value = stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19];
      return /^\d+$/.test(value ?? "") ? `linux:${value}` : null;
    } catch { return null; }
  }
  const response = platform === "win32"
    ? spawnSync("powershell", ["-NoProfile", "-NonInteractive", "-Command",
      `(Get-Process -Id ${pid} -ErrorAction Stop).StartTime.ToUniversalTime().Ticks`], { encoding: "utf8", timeout: 10_000, windowsHide: true })
    : spawnSync("ps", ["-o", "lstart=", "-p", String(pid)], { encoding: "utf8", timeout: 10_000, env: PS_ENV });
  const value = response?.status === 0 ? String(response.stdout ?? "").trim().replace(/\s+/g, " ") : "";
  return value ? `${platform}:${value}` : null;
}

/** A token naming when process `pid` started, or null when it cannot be read. Two tokens for one pid differ when the pid
 * was reused by a later process. Cached per pid for a few seconds. */
export function processStartToken(pid, { platform = process.platform, now = Date.now } = {}) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return null;
  const cached = startTokens.get(pid);
  if (cached && now() - cached.at < START_TOKEN_TTL_MS) return cached.token;
  const token = readStartToken(pid, platform);
  const at = now();
  // Expired entries are dropped, so a long-lived process keeps only the pids it read recently.
  for (const [key, entry] of startTokens) if (at - entry.at >= START_TOKEN_TTL_MS) startTokens.delete(key);
  startTokens.set(pid, { token, at });
  return token;
}

/** Whether the holder recorded as `pid` (started at `recordedStart`) is still running: its pid is alive and, when both
 * start tokens can be read, the live process at that pid is the one that recorded itself rather than a reuse. */
export function holderAlive(pid, recordedStart, { alive = defaultAlive, startToken = processStartToken } = {}) {
  if (!alive(pid)) return false;
  if (typeof recordedStart !== "string" || !recordedStart) return true;
  const live = startToken(pid);
  return typeof live !== "string" || !live || live === recordedStart;
}

function validHolder(record) {
  return record?.schemaVersion === 1 && Number.isSafeInteger(record.pid) && record.pid > 0
    && typeof record.label === "string" && Number.isSafeInteger(record.startedAt);
}

/**
 * The holders on record, lowest slot first, as `{ slot, pid, label, projectRoot, startedAt, alive, cost, overrun }`
 * (plus `issue` when the holder recorded one). `cost` is the capacity it holds (a holder from an earlier version that
 * recorded none holds the default cost); `overrun` is true once it has run longer than `HEAVY_OVERRUN_MS`. A holder whose
 * process is gone is listed with `alive: false` until its lock is reclaimed; an unreadable lock file is not listed.
 */
export function heavyPoolHolders({ env = process.env, alive = defaultAlive, startToken = processStartToken, now = Date.now, config } = {}) {
  const pool = config ?? heavyPoolConfig(env);
  let names = [];
  try { names = readdirSync(poolDir(env)); } catch { return []; }
  return names.map((name) => Number(/^slot-([1-9]\d*)\.lock$/.exec(name)?.[1]))
    .filter(Number.isSafeInteger).sort((left, right) => left - right)
    .map((slot) => ({ slot, record: readJson(slotPath(env, slot)) }))
    .filter(({ record }) => validHolder(record))
    .map(({ slot, record }) => ({ slot, pid: record.pid, label: record.label, projectRoot: record.projectRoot ?? null,
      startedAt: record.startedAt, alive: holderAlive(record.pid, record.processStart, { alive, startToken }), ...(Number.isSafeInteger(record.issue) ? { issue: record.issue } : {}),
      cost: heavyJobCost(record.cost, pool), overrun: now() - record.startedAt > HEAVY_OVERRUN_MS }));
}

// How long a reclaim guard may stand before it is treated as left by a crashed process.
const RECLAIM_GUARD_STALE_MS = 10_000;

/** Whether a slot lock may be reclaimed: its holder is dead (or its pid was reused), or it has been unreadable for longer
 * than a write takes. */
function reclaimable(path, holder, check) {
  if (validHolder(holder)) return !holderAlive(holder.pid, holder.processStart, check);
  if (holder !== null) return true;
  // A holder that is still being written is read again on the next poll rather than reclaimed.
  try { return Date.now() - statSync(path).mtimeMs > UNREADABLE_LOCK_MS; } catch { return true; /* released meanwhile */ }
}

function guardRecord() {
  return { pid: process.pid, host: osHostname(), start: processStartToken(process.pid), at: Date.now() };
}

/** Whether a reclaim guard may be broken: its owner is dead (or its pid was reused) on this host, or, when the owner
 * cannot be checked (unreadable record, another host, a directory left by an earlier version), it is stale by age. */
function guardBreakable(guard, owner, seen, check) {
  if (Number.isSafeInteger(owner?.pid) && owner.pid > 0 && owner.host === osHostname()) {
    return !holderAlive(owner.pid, owner.start, check);
  }
  return Date.now() - seen.mtimeMs > RECLAIM_GUARD_STALE_MS;
}

function readGuard(path) {
  try { return readFileSync(path, "utf8"); } catch { return null; }
}

/** Breaks a reclaim guard whose owner has gone. The guard is moved to a unique name and checked there: a different guard,
 * taken after the read that judged this one breakable, is linked back into place, which fails rather than replace a
 * guard another process took meanwhile. Returns whether the guard may be taken again now. */
function breakStaleGuard(guard, check) {
  let seen;
  try { seen = statSync(guard); } catch { return true; /* released meanwhile */ }
  const text = readGuard(guard);
  let owner = null;
  try { owner = text === null ? null : JSON.parse(text); } catch { /* unreadable owner */ }
  if (!guardBreakable(guard, owner, seen, check)) return false;
  const aside = `${guard}.${process.pid}.${randomBytes(4).toString("hex")}.stale`;
  try { renameSync(guard, aside); } catch { return true; /* broken by another process */ }
  const movedText = readGuard(aside);
  let moved = null;
  try { moved = statSync(aside); } catch { /* removed meanwhile */ }
  const same = moved !== null && moved.ino === seen.ino && moved.dev === seen.dev && movedText === text;
  if (moved !== null && !same && moved.isFile()) {
    try { linkSync(aside, guard); } catch { /* the guard was taken again meanwhile; that guard stays */ }
    try { unlinkSync(aside); } catch { /* already removed */ }
    return false;
  }
  try { rmSync(aside, { recursive: true, force: true }); } catch { /* already removed */ }
  return same;
}

/** Removes guards moved aside more than the stale age ago and left behind, for instance by an earlier plugin version
 * that broke a guard file as if it were a directory. Runs only while holding the guard. */
function sweepStaleAsides(guard) {
  const dir = dirname(guard);
  const prefix = `${basename(guard)}.`;
  let names = [];
  try { names = readdirSync(dir); } catch { return; }
  for (const name of names) {
    if (!name.startsWith(prefix) || !/^\d+\.[0-9a-f]{8}\.stale$/.test(name.slice(prefix.length))) continue;
    const path = join(dir, name);
    // ctime is when the guard was moved aside; its mtime is still the guard's own.
    try { if (Date.now() - lstatSync(path).ctimeMs > RECLAIM_GUARD_STALE_MS) rmSync(path, { recursive: true, force: true }); } catch { /* removed meanwhile */ }
  }
}

/**
 * Runs `action` while holding the reclaim guard file `<path>.reclaim`, so that only one process at a time can re-read and
 * remove the lock at `path`. Returns the action's result, or `false` when another process holds the guard. The guard
 * records its owner; a guard whose owner has gone is broken once.
 */
export function underReclaimGuard(path, action, check = {}) {
  const guard = `${path}.reclaim`;
  const record = `${JSON.stringify(guardRecord())}\n`;
  for (let attempt = 0; ; attempt += 1) {
    try { writeFileSync(guard, record, { flag: "wx", mode: 0o600 }); break; } catch (error) {
      if (error?.code !== "EEXIST" && error?.code !== "EISDIR") throw error;
      if (attempt > 0 || !breakStaleGuard(guard, check)) return false;
    }
  }
  try {
    sweepStaleAsides(guard);
    return action();
  } finally {
    // Only this process's own guard is removed; one broken meanwhile and taken by another process stays.
    if (readGuard(guard) === record) {
      try { unlinkSync(guard); } catch { /* broken meanwhile */ }
    }
  }
}

/** Removes a reclaimable slot lock under its reclaim guard, after reading it again. Returns whether the slot may be
 * tried again now; false when another process holds the guard or the lock has a new, live holder. */
function reclaimUnderGuard(path, seen, check) {
  return underReclaimGuard(path, () => {
    const current = readJson(path);
    if (JSON.stringify(current) !== JSON.stringify(seen) || !reclaimable(path, current, check)) return false;
    rmSync(path, { force: true });
    return true;
  }, check);
}


const projectKeys = new Map();

/** The key that groups jobs into one project for round-robin: the git common directory of `projectRoot` (so every
 * worktree of one repository is one project), else its real path, else `null` for a job with no project root. */
export function heavyProjectKey(projectRoot) {
  if (typeof projectRoot !== "string" || !projectRoot) return null;
  if (projectKeys.has(projectRoot)) return projectKeys.get(projectRoot);
  let key = null;
  const response = spawnSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"],
    { cwd: projectRoot, encoding: "utf8", timeout: 10_000, windowsHide: true });
  const common = response?.status === 0 ? String(response.stdout ?? "").trim() : "";
  if (common) key = common;
  if (!key) { try { key = realpathSync(projectRoot); } catch { key = resolve(projectRoot); } }
  projectKeys.set(projectRoot, key);
  return key;
}


/** Writes `record` as JSON to `path` in one step, so no reader sees it half written. */
function writeAtomic(path, record) {
  const temporary = `${path}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(record, null, 2)}\n`, { flag: "wx", mode: 0o600 });
  try { renameSync(temporary, path); } catch (error) { rmSync(temporary, { force: true }); throw error; }
}

function ticketPath(env, id) { return join(queueDir(env), `ticket-${id}.json`); }
function grantsPath(env) { return join(queueDir(env), "grants.json"); }

function validTicket(record) {
  return record?.schemaVersion === 1 && typeof record.id === "string" && /^[\w-]+$/.test(record.id)
    && Number.isSafeInteger(record.pid) && record.pid > 0 && typeof record.label === "string" && Number.isSafeInteger(record.enqueuedAt);
}

/** The live tickets in the queue. With `prune`, a ticket whose process is dead, a ticket that stayed unreadable and a
 * temporary file left by a crashed writer are removed; the ticket named `keep` always counts as live. */
function readTickets(env, check, { keep = null, prune = false } = {}) {
  let names = [];
  try { names = readdirSync(queueDir(env)); } catch { return []; }
  const tickets = [];
  for (const name of names) {
    const path = join(queueDir(env), name);
    if (name.endsWith(".tmp")) {
      if (prune) { try { if (Date.now() - statSync(path).mtimeMs > UNREADABLE_LOCK_MS) rmSync(path, { force: true }); } catch { /* removed meanwhile */ } }
      continue;
    }
    if (!/^ticket-[\w-]+\.json$/.test(name)) continue;
    const record = readJson(path);
    if (validTicket(record)) {
      if (record.id === keep || holderAlive(record.pid, record.processStart, check)) tickets.push(record);
      else if (prune) rmSync(path, { force: true });
    } else if (prune) {
      try { if (Date.now() - statSync(path).mtimeMs > UNREADABLE_LOCK_MS) rmSync(path, { force: true }); } catch { /* removed meanwhile */ }
    }
  }
  return tickets;
}

// A project's last grant is forgotten after a day, so the grants file stays small.
const GRANT_MEMORY_MS = 24 * 60 * 60 * 1000;

function readGrants(env) {
  const record = readJson(grantsPath(env));
  return record?.schemaVersion === 1 && record.lastGrant && typeof record.lastGrant === "object" ? record.lastGrant : {};
}

const projectOf = (ticket) => (typeof ticket.project === "string" ? ticket.project : "");

/**
 * The order in which waiting tickets are served. Tickets of one project are first in, first out. Projects take turns:
 * the project granted least recently goes first (a project never granted before goes by its oldest ticket), then one
 * ticket of each project per round. A ticket takes capacity only when it and every ticket ahead of it fit, so a large
 * job at the head is never passed by smaller ones and no job waits forever.
 */
export function heavyGrantOrder(tickets, lastGrant = {}) {
  const fifo = (left, right) => left.enqueuedAt - right.enqueuedAt || (left.id < right.id ? -1 : left.id > right.id ? 1 : 0);
  const groups = new Map();
  for (const ticket of [...tickets].sort(fifo)) {
    const key = projectOf(ticket);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(ticket);
  }
  const last = (key) => (Number.isFinite(lastGrant?.[key]) ? lastGrant[key] : -Infinity);
  const projects = [...groups.keys()].sort((left, right) => {
    if (last(left) !== last(right)) return last(left) < last(right) ? -1 : 1;
    return fifo(groups.get(left)[0], groups.get(right)[0]);
  });
  const order = [];
  for (let round = 0; order.length < tickets.length; round += 1) {
    for (const key of projects) { const ticket = groups.get(key)[round]; if (ticket) order.push(ticket); }
  }
  return order;
}

/**
 * The tickets waiting for capacity, in the order they will be served, as `{ position, pid, label, projectRoot, project,
 * cost, enqueuedAt, waitingMs }` (plus `issue` when the waiter recorded one). Read-only.
 */
export function heavyPoolWaiters({ env = process.env, alive = defaultAlive, startToken = processStartToken, now = Date.now, config } = {}) {
  const pool = config ?? heavyPoolConfig(env);
  const at = now();
  return heavyGrantOrder(readTickets(env, { alive, startToken }), readGrants(env)).map((ticket, index) => ({
    position: index + 1, pid: ticket.pid, label: ticket.label, projectRoot: ticket.projectRoot ?? null, project: ticket.project ?? null,
    ...(Number.isSafeInteger(ticket.issue) ? { issue: ticket.issue } : {}), cost: heavyJobCost(ticket.cost, pool),
    enqueuedAt: ticket.enqueuedAt, waitingMs: Math.max(0, at - ticket.enqueuedAt) }));
}

/** Writes `record` to the lowest free slot lock, reclaiming a dead holder's lock on the way. Returns the slot number. */
function takeFreeSlot(env, check, record) {
  mkdirSync(poolDir(env), { recursive: true });
  for (let slot = 1; ; slot += 1) {
    const path = slotPath(env, slot);
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        writeFileSync(path, `${JSON.stringify(record, null, 2)}\n`, { flag: "wx", mode: 0o600 });
        return slot;
      } catch (error) {
        if (error?.code !== "EEXIST") throw error;
        const holder = readJson(path);
        if (!reclaimable(path, holder, check)) break;
        // Another process that read the same dead holder may already have replaced the lock with its own, so the
        // lock is removed only under the slot's reclaim guard, and only if it still holds what was read.
        if (!reclaimUnderGuard(path, holder, check)) break;
      }
    }
  }
}

/** One attempt, under the queue lock, to serve `ticket`: it is served only when it is first in the grant order and its
 * cost fits beside the live holders. Returns `{ slot, cost, capacity }` or null. */
function tryGrant({ env, check, ticket, record, now }) {
  const config = heavyPoolConfig(env);
  const cost = heavyJobCost(ticket.cost, config);
  const lastGrant = readGrants(env);
  const order = heavyGrantOrder(readTickets(env, check, { keep: ticket.id, prune: true }), lastGrant);
  // Tickets are served in order: this one may go when it and every ticket ahead of it fit in the free capacity, so a
  // ticket never passes one that is blocked, and waiters that all fit do not wait on each other's polls.
  let free = config.capacity - capacityInUse(env, check, config);
  for (const waiting of order) {
    const need = heavyJobCost(waiting.cost, config);
    if (need > free) return null;
    if (waiting.id === ticket.id) break;
    free -= need;
  }
  const slot = takeFreeSlot(env, check, { ...record, cost });
  // A holder from an earlier plugin version takes slots without the queue lock, and a dead holder read above may have
  // been replaced meanwhile: the grant stands only if the capacity still fits with this job's own lock counted.
  if (capacityInUse(env, check, config, slot) + cost > config.capacity) {
    const path = slotPath(env, slot);
    if (readJson(path)?.pid === record.pid && readJson(path)?.startedAt === record.startedAt) rmSync(path, { force: true });
    return null;
  }
  rmSync(ticketPath(env, ticket.id), { force: true });
  const at = now();
  const kept = Object.fromEntries(Object.entries(lastGrant).filter(([, when]) => Number.isFinite(when) && at - when < GRANT_MEMORY_MS));
  try { writeAtomic(grantsPath(env), { schemaVersion: 1, lastGrant: { ...kept, [projectOf(ticket)]: at } }); } catch { /* turn order only */ }
  return { slot, cost, capacity: config.capacity };
}

/** The capacity the live holders other than slot `except` take. A lock that is still being written (unreadable, younger
 * than a write takes) counts as the default cost. */
function capacityInUse(env, check, config, except = null) {
  let total = heavyPoolHolders({ env, ...check, config }).filter((holder) => holder.alive && holder.slot !== except)
    .reduce((sum, holder) => sum + holder.cost, 0);
  let names = [];
  try { names = readdirSync(poolDir(env)); } catch { return total; }
  for (const name of names) {
    if (!/^slot-[1-9]\d*\.lock$/.test(name)) continue;
    const path = join(poolDir(env), name);
    // A valid holder is counted above; a readable record that is not a holder is reclaimed on sight.
    if (readJson(path) !== null) continue;
    try { if (Date.now() - statSync(path).mtimeMs <= UNREADABLE_LOCK_MS) total += config.defaultCost; } catch { /* removed meanwhile */ }
  }
  return total;
}

/**
 * Waits for capacity in the heavy-job pool and takes it. `cost` is the capacity the job needs (a positive integer; the
 * configured default when omitted). The waiter holds a ticket in `<host state>/heavy-queue/` while it waits; the pool's
 * configuration is read again on every poll. Returns `{ slot, cost, capacity, waitedMs, release }`; `release` frees the
 * capacity only while this process still holds it. An aborted `signal` rejects with reasonCode `cancelled` and removes
 * the ticket.
 */
export async function acquireHeavySlot({ label, projectRoot = null, issue = null, cost = null, project, env = process.env, pid = process.pid,
  now = Date.now, alive = defaultAlive, startToken = processStartToken, signal, pollMs = POLL_MS,
  sleep = (ms) => new Promise((done) => { setTimeout(done, ms); }) } = {}) {
  const started = now();
  const processStart = startToken(pid);
  const check = { alive, startToken };
  const ticket = { schemaVersion: 1, id: `${Math.max(0, started).toString(36)}-${pid}-${randomBytes(4).toString("hex")}`, pid,
    label: String(label ?? "heavy job"), projectRoot, project: project !== undefined ? project : heavyProjectKey(projectRoot),
    ...(Number.isSafeInteger(issue) ? { issue } : {}), cost: positiveInteger(cost), enqueuedAt: started,
    ...(processStart ? { processStart } : {}) };
  const record = { schemaVersion: 1, pid, label: ticket.label, projectRoot, ...(Number.isSafeInteger(issue) ? { issue } : {}), startedAt: started,
    ...(processStart ? { processStart } : {}) };
  mkdirSync(queueDir(env), { recursive: true });
  writeAtomic(ticketPath(env, ticket.id), ticket);
  const guard = join(queueDir(env), "queue");
  // Capacity taken on the first attempt was not waited for, whatever the clock moved between two reads.
  let waited = false;
  let granted = null;
  try {
    for (;;) {
      if (signal?.aborted) throw Object.assign(new Error("heavy slot wait cancelled"), { reasonCode: "cancelled" });
      record.startedAt = now();
      // The queue lock is held only for a few file operations, so a busy lock is tried again shortly rather than after a
      // whole poll: a job that capacity is free for does not wait because another waiter was looking at the queue.
      let outcome = false;
      for (let attempt = 0; attempt < GUARD_RETRIES && outcome === false; attempt += 1) {
        if (attempt > 0) await sleep(GUARD_RETRY_MS);
        if (signal?.aborted) throw Object.assign(new Error("heavy slot wait cancelled"), { reasonCode: "cancelled" });
        outcome = underReclaimGuard(guard, () => tryGrant({ env, check, ticket, record, now }) ?? null, check);
      }
      granted = outcome || null;
      if (granted) break;
      await sleep(pollMs);
      waited = true;
    }
  } finally {
    if (!granted) rmSync(ticketPath(env, ticket.id), { force: true });
  }
  const path = slotPath(env, granted.slot);
  let released = false;
  const release = () => {
    if (released) return false;
    released = true;
    const holder = readJson(path);
    if (holder?.pid !== pid || holder.startedAt !== record.startedAt) return false;
    rmSync(path, { force: true });
    return true;
  };
  return { slot: granted.slot, cost: granted.cost, capacity: granted.capacity, waitedMs: waited ? Math.max(0, record.startedAt - started) : 0, release };
}
