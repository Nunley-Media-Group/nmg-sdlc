/** `/sdlc-upgrade-project` items for the 5.0 delivery redesign (#815). Each detector reads only and returns one item or
 * null; each applier changes only what its item names and only once the person approved it.
 *
 * - `sdlc-models-legacy`: drop the `start` and `deliver` entries of `steering/sdlc-models.json` (they are scripts now).
 * - `changelog-fragments`: move the `[Unreleased]` bullets of `CHANGELOG.md` that cite one issue to `changes/<N>.md`.
 * - `concurrent-validations`: flag the independent required validations `concurrent` when none is (#801 AC4).
 * - `implement-model`: move `implement` to the next stronger model when most first passes needed a repair (#808 AC4).
 */
import fs from 'node:fs';
import path from 'node:path';
import { readLedgers } from '../src/sdlc-ledger.mjs';

export const STAGE_MODELS_PATH = 'steering/sdlc-models.json';
export const LEGACY_STAGE_KEYS = Object.freeze(['start', 'deliver']);
/** Aliases from weakest to strongest; a model outside this list is never moved. */
export const MODEL_LADDER = Object.freeze(['haiku', 'sonnet', 'opus', 'fable']);
/** First passes needed before the evidence counts. */
export const MODEL_EVIDENCE_MINIMUM = 10;

function readFile(file) {
  try {
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.isSymbolicLink()) return null;
    return fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
}
function readJsonFile(file) {
  const text = readFile(file);
  if (text === null) return null;
  try { return JSON.parse(text); } catch { return null; }
}
function writeJson(file, value) {
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
}

// --- sdlc-models-legacy ---------------------------------------------------------------------------------------------

export function detectLegacyStageEntries(root) {
  const models = readJsonFile(path.join(root, STAGE_MODELS_PATH));
  if (!models || typeof models !== 'object' || Array.isArray(models)) return null;
  const keys = LEGACY_STAGE_KEYS.filter((key) => Object.hasOwn(models, key));
  if (!keys.length) return null;
  return {
    id: 'sdlc-models-legacy',
    kind: 'sdlc-models-legacy',
    description: `Remove the ${keys.join(' and ')} entr${keys.length === 1 ? 'y' : 'ies'} from ${STAGE_MODELS_PATH}: start and deliver are scripts in 5.0 and run on no model, so the controller ignores ${keys.length === 1 ? 'it' : 'them'}.`,
    rel: STAGE_MODELS_PATH,
    actionable: true,
    keys,
  };
}

export function applyLegacyStageEntries(root, item) {
  const file = path.join(root, STAGE_MODELS_PATH);
  const models = readJsonFile(file);
  if (!models || typeof models !== 'object' || Array.isArray(models)) return { id: item.id, status: 'skipped:missing' };
  const keys = LEGACY_STAGE_KEYS.filter((key) => Object.hasOwn(models, key));
  if (!keys.length) return { id: item.id, status: 'already-current' };
  for (const key of keys) delete models[key];
  writeJson(file, models);
  return { id: item.id, status: 'applied', updated: [STAGE_MODELS_PATH], removed: keys };
}

// --- changelog-fragments --------------------------------------------------------------------------------------------

const UNRELEASED = '## [Unreleased]';

/** The `[Unreleased]` section: its bullets (with continuation lines), and where it starts and ends. */
export function unreleasedBullets(text) {
  const start = text.indexOf(UNRELEASED);
  if (start < 0) return null;
  const bodyStart = text.indexOf('\n', start) + 1 || text.length;
  const next = text.slice(bodyStart).search(/^## /m);
  const bodyEnd = next < 0 ? text.length : bodyStart + next;
  const bullets = [];
  let current = null;
  for (const line of text.slice(bodyStart, bodyEnd).split('\n')) {
    if (/^- /.test(line)) { current = { lines: [line] }; bullets.push(current); }
    else if (current && /^\s+\S/.test(line)) current.lines.push(line);
    else current = null;
  }
  for (const bullet of bullets) {
    const cited = [...bullet.lines.join(' ').matchAll(/\(#([1-9]\d*)\)/g)].map((match) => Number(match[1]));
    bullet.issue = new Set(cited).size === 1 ? cited[0] : null;
  }
  return { bodyStart, bodyEnd, bullets };
}

export function detectChangelogFragments(root) {
  const text = readFile(path.join(root, 'CHANGELOG.md'));
  if (text === null) return null;
  const section = unreleasedBullets(text);
  const movable = section?.bullets.filter((bullet) => bullet.issue !== null) ?? [];
  if (!movable.length) return null;
  const issues = [...new Set(movable.map((bullet) => bullet.issue))].sort((a, b) => a - b);
  return {
    id: 'changelog-fragments',
    kind: 'changelog-fragments',
    description: `Move ${movable.length} [Unreleased] changelog bullet${movable.length === 1 ? '' : 's'} to fragments (${issues.map((issue) => `changes/${issue}.md`).join(', ')}): 5.0 releases assemble CHANGELOG.md from changes/<N>.md, and issue branches no longer edit CHANGELOG.md. Bullets that cite no single issue stay under [Unreleased], which the next release still includes.`,
    rel: 'CHANGELOG.md',
    actionable: true,
    issues,
  };
}

export function applyChangelogFragments(root, item) {
  const file = path.join(root, 'CHANGELOG.md');
  const text = readFile(file);
  if (text === null) return { id: item.id, status: 'skipped:missing' };
  const section = unreleasedBullets(text);
  const movable = section?.bullets.filter((bullet) => bullet.issue !== null) ?? [];
  if (!movable.length) return { id: item.id, status: 'already-current' };
  const dir = path.join(root, 'changes');
  fs.mkdirSync(dir, { recursive: true });
  const created = [];
  const byIssue = new Map();
  for (const bullet of movable) byIssue.set(bullet.issue, [...(byIssue.get(bullet.issue) ?? []), bullet.lines.join('\n')]);
  for (const [issue, lines] of byIssue) {
    const target = path.join(dir, `${issue}.md`);
    const existing = readFile(target);
    fs.writeFileSync(target, `${existing ? `${existing.trimEnd()}\n` : ''}${lines.join('\n')}\n`);
    created.push(`changes/${issue}.md`);
  }
  const moved = new Set(movable.flatMap((bullet) => bullet.lines));
  const body = text.slice(section.bodyStart, section.bodyEnd).split('\n').filter((line) => !moved.has(line)).join('\n')
    .replace(/\n{3,}/g, '\n\n');
  fs.writeFileSync(file, `${text.slice(0, section.bodyStart)}${body.trim() ? `\n${body.trim()}\n\n` : '\n'}${text.slice(section.bodyEnd)}`);
  return { id: item.id, status: 'applied', created, updated: ['CHANGELOG.md'] };
}

// --- concurrent-validations -----------------------------------------------------------------------------------------

/** Required change-tier `builtin.command` validations that nothing orders: no `after`, named in no other `after`. */
function independentValidations(manifest) {
  const validations = Array.isArray(manifest?.validations) ? manifest.validations : [];
  const ordered = new Set(validations.flatMap((validation) => (Array.isArray(validation.after) ? validation.after : [])));
  return validations.filter((validation) => validation.provider === 'builtin.command' && validation.required === true
    && validation.tier !== 'full' && !(Array.isArray(validation.after) && validation.after.length) && !ordered.has(validation.id));
}

export function detectConcurrentValidations(root) {
  const manifest = readJsonFile(path.join(root, 'steering', 'manifest.json'));
  const validations = Array.isArray(manifest?.validations) ? manifest.validations : [];
  if (validations.some((validation) => validation.concurrent === true)) return null;
  const independent = independentValidations(manifest);
  if (independent.length < 2) return null;
  const ids = independent.map((validation) => validation.id);
  return {
    id: `concurrent-validations:${ids.join(',')}`,
    kind: 'concurrent-validations',
    description: `Flag the independent required validations ${ids.join(', ')} "concurrent": true in steering/manifest.json, so the gate runs them side by side instead of one after another. Heavy ones still wait for pool capacity; add "after" to any that must follow another.`,
    rel: 'steering/manifest.json',
    actionable: true,
    validations: ids,
  };
}

export function applyConcurrentValidations(root, item) {
  const file = path.join(root, 'steering', 'manifest.json');
  const manifest = readJsonFile(file);
  if (!manifest || !Array.isArray(manifest.validations)) return { id: item.id, status: 'skipped:missing' };
  const wanted = new Set(item.validations ?? []);
  let changed = 0;
  for (const validation of manifest.validations) {
    if (wanted.has(validation.id) && validation.concurrent !== true) { validation.concurrent = true; changed += 1; }
  }
  if (!changed) return { id: item.id, status: 'already-current' };
  writeJson(file, manifest);
  return { id: item.id, status: 'applied', updated: ['steering/manifest.json'] };
}

// --- implement-model ------------------------------------------------------------------------------------------------

/** First review passes per implement model: how many there were and how many sent blocking findings back. */
export function firstPassEvidence(ledgers) {
  const byModel = new Map();
  for (const ledger of ledgers) {
    for (const delivery of ledger.deliveries ?? []) {
      const first = (delivery.reviews ?? []).find((review) => review.round === 1);
      if (!first?.implementModel) continue;
      const entry = byModel.get(first.implementModel) ?? { passes: 0, repaired: 0 };
      entry.passes += 1;
      if (first.blocking > 0) entry.repaired += 1;
      byModel.set(first.implementModel, entry);
    }
  }
  return byModel;
}

export function detectImplementModel(root, { ledgers = null } = {}) {
  const models = readJsonFile(path.join(root, STAGE_MODELS_PATH));
  const current = models?.implement?.model;
  if (typeof current !== 'string') return null;
  const step = MODEL_LADDER.indexOf(current);
  if (step < 0 || step === MODEL_LADDER.length - 1) return null;
  let evidence;
  try { evidence = firstPassEvidence(ledgers ?? readLedgers(root)).get(current); } catch { return null; }
  if (!evidence || evidence.passes < MODEL_EVIDENCE_MINIMUM || evidence.repaired * 2 <= evidence.passes) return null;
  const next = MODEL_LADDER[step + 1];
  return {
    id: `implement-model:${current}->${next}`,
    kind: 'implement-model',
    description: `${evidence.repaired} of the last ${evidence.passes} first passes on implement model ${current} needed a repair round. Move implement in ${STAGE_MODELS_PATH} to ${next} (effort kept).`,
    rel: STAGE_MODELS_PATH,
    actionable: true,
    from: current,
    to: next,
    passes: evidence.passes,
    repaired: evidence.repaired,
  };
}

export function applyImplementModel(root, item) {
  const file = path.join(root, STAGE_MODELS_PATH);
  const models = readJsonFile(file);
  if (!models?.implement || models.implement.model !== item.from) return { id: item.id, status: 'already-current' };
  models.implement = { ...models.implement, model: item.to };
  writeJson(file, models);
  return { id: item.id, status: 'applied', updated: [STAGE_MODELS_PATH] };
}

export const REDESIGN_UPGRADES = Object.freeze([
  { kind: 'sdlc-models-legacy', detect: detectLegacyStageEntries, apply: applyLegacyStageEntries },
  { kind: 'changelog-fragments', detect: detectChangelogFragments, apply: applyChangelogFragments },
  { kind: 'concurrent-validations', detect: detectConcurrentValidations, apply: applyConcurrentValidations },
  { kind: 'implement-model', detect: detectImplementModel, apply: applyImplementModel },
]);
