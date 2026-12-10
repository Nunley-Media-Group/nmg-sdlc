#!/usr/bin/env node
/**
 * sdlc-upgrade.mjs
 * Upgrade detectors and apply, including the v3 (Oh My Pi) → v4 (Claude Code)
 * runtime migration (testable, no live GitHub).
 *
 * Exports:
 *   detectUpgrade(root)
 *   applyUpgrade(root, approvedItemIds, run, { kept })
 *   detectPublicationUpgrade(root, { specDirs })
 *   applyPublicationUpgrade(root, approvedItemId, { specDirs })
 *
 * Detectors are read-only. Apply mutates only explicitly approved authority.
 * Never mutates the caller's specs/ unless the caller passes a temp root.
 * Legacy body relations are migration evidence only.
 */

import { createHash, randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  applyBlockedByEdges,
  createIssueDependencyClient,
  parseLegacyDependencyEvidence,
  preflightBlockedByEdges,
  readDependencyGraph,
} from './issue-dependencies.mjs';
import { isCliEntry } from './plugin-controller-path.mjs';
import { backfillSpecCreatedLabels } from './spec-created-label.mjs';
import { REDESIGN_UPGRADES } from './upgrade-redesign.mjs';
import { completeStageModels, refreshStageModelDefaults, STAGE_MODEL_DEFAULTS, STAGE_MODELS_PATH, staleStageDefaults, validateStageModels } from './sdlc-models.mjs';
import { NMG_SDLC_IGNORE_LINE } from './nmg-sdlc-ignore.mjs';
import { canonicalSnippetRecord, createInitializePlan, steeringSourceDigest } from './sdlc-steering.mjs';
import { OPTIONAL_TOP_KEYS } from '../src/sdlc-steering-runtime.mjs';
import {
  parseDeliveryTaskFileLines,
  publicationFileEntries,
  visitVisiblePublicationMarkdownLines,
} from './sdlc-safe-recoveries.mjs';
import { TEST_LAYER_TYPES } from './test-layers.mjs';
import { applyTestLayers, detectTestLayers, runTestLayersCli, TEST_LAYERS_COMMANDS } from './upgrade-test-layers.mjs';
import { detectVerificationScope } from './verification-scope.mjs';
import { detectTrustedGate } from './trusted-gate.mjs';
import { withRestFallback } from '../src/gh-rest.mjs';

const VERIFICATION_SCOPE_SCRIPT = fileURLToPath(new URL('./verification-scope.mjs', import.meta.url));
const TRUSTED_GATE_SCRIPT = fileURLToPath(new URL('./trusted-gate.mjs', import.meta.url));
// The approved trusted-gate proposal the plan writes; a full apply that approves the item reads it from here.
const TRUSTED_GATE_PROPOSAL = '.nmg-sdlc/plans/trusted-gate.json';

const LEGACY_DIR_PREFIX_RE = /^(feature|bug|epic)-/;
const NUM_SLUG_RE = /^(\d+)-(.*)$/;
const SPEC_DIR_RE = /^specs\/[^/]+$/;

const V2_CLEANUP_FILES = [
  'sdlc-config.json',
  '.codex/unattended-mode',
  '.codex/sdlc-state.json',
];
const V2_GITIGNORE_HEADERS = new Set([
  '# SDLC runner config',
  '# SDLC runner artifacts',
]);
const V2_GITIGNORE_ENTRIES = new Set(V2_CLEANUP_FILES);

function safeRead(p) {
  try {
    return fs.readFileSync(p, 'utf8');
  } catch {
    return null;
  }
}

function safeReadBuffer(p) {
  try {
    return fs.readFileSync(p);
  } catch {
    return null;
  }
}

function safeStat(p) {
  try {
    return fs.statSync(p);
  } catch {
    return null;
  }
}

function isDir(p) {
  const s = safeStat(p);
  return !!s && s.isDirectory();
}

function isFile(p) {
  const s = safeStat(p);
  return !!s && s.isFile();
}

function listDir(p) {
  try {
    return fs.readdirSync(p, { withFileTypes: true });
  } catch {
    return [];
  }
}

function ensureDir(p) {
  fs.mkdirSync(p, { recursive: true });
}

function readJsonSafe(p) {
  const txt = safeRead(p);
  if (!txt) return null;
  try {
    return JSON.parse(txt);
  } catch {
    return { __invalid: true };
  }
}

function extractIssueNumbersFromContent(content) {
  const nums = [];
  const re = /^\*\*(Issues?)\*\*:\s*(.*?)\s*$/gm;
  let m;
  while ((m = re.exec(String(content || ''))) !== null) {
    const body = m[2] || '';
    for (const mm of body.matchAll(/#?([1-9]\d*)/g)) {
      nums.push(parseInt(mm[1], 10));
    }
  }
  return [...new Set(nums)];
}

function extractPrimaryN(content, dirName) {
  const fromContent = extractIssueNumbersFromContent(content);
  if (fromContent.length > 0) return fromContent[0];
  const m = String(dirName || '').match(/^(\d+)-/);
  if (m) return parseInt(m[1], 10);
  return null;
}

function deriveSlug(dirName) {
  let s = String(dirName || '');
  s = s.replace(LEGACY_DIR_PREFIX_RE, '');
  s = s.replace(/^\d+-/, '');
  // normalize: lowercase, non alnum- to -, collapse
  s = s.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
  if (!s) s = 'legacy';
  return s;
}

function hasOmpExtensions(root) {
  const pkgPath = path.join(root, 'package.json');
  const txt = safeRead(pkgPath);
  if (!txt) return false;
  try {
    const pkg = JSON.parse(txt);
    const exts = pkg?.omp?.extensions;
    return Array.isArray(exts) && exts.length > 0;
  } catch {
    return false;
  }
}

function hasClaudeCodePlugin(root) {
  return isFile(path.join(root, '.claude-plugin', 'plugin.json'));
}

function hasLegacyCodexPlugin(root) {
  return isFile(path.join(root, '.codex-plugin', 'plugin.json'));
}

function hasLegacyLayout(root) {
  const codex = path.join(root, '.codex');
  return isDir(path.join(codex, 'steering')) || isDir(path.join(codex, 'specs'));
}

function listSpecDirs(root) {
  const specsDir = path.join(root, 'specs');
  if (!isDir(specsDir)) return [];
  return listDir(specsDir)
    .filter((d) => d.isDirectory())
    .map((d) => ({
      name: d.name,
      full: path.join(specsDir, d.name),
      rel: `specs/${d.name}`,
    }));
}

const ISSUE_SPEC_DIR_RE = /^specs\/([1-9]\d*)-[a-z0-9]+(?:-[a-z0-9]+)*$/;
const REQUIRED_SPEC_FILES = ['requirements.md', 'design.md', 'tasks.md', 'feature.gherkin'];

function publicationContractError(reasonCode, message) {
  const error = new Error(message);
  error.reasonCode = reasonCode;
  return error;
}

function lstatOrNull(target) {
  try {
    return fs.lstatSync(target);
  } catch {
    return null;
  }
}

function publicationLstatOrNull(target) {
  try {
    return fs.lstatSync(target, { bigint: true });
  } catch {
    return null;
  }
}

function publicationFstat(descriptor) {
  return fs.fstatSync(descriptor, { bigint: true });
}

function rejectSymlinkedPath(target) {
  const raw = String(target);
  const absolute = path.isAbsolute(raw)
    ? raw
    : `${process.cwd()}${path.sep}${raw}`;
  const parsed = path.parse(absolute);
  let cursor = parsed.root;
  for (const component of absolute.slice(parsed.root.length).split(path.sep).filter(Boolean)) {
    if (component === '.') continue;
    if (component === '..') {
      cursor = path.dirname(cursor);
      continue;
    }
    cursor = path.join(cursor, component);
    const stat = lstatOrNull(cursor);
    if (!stat) continue;
    if (stat.isSymbolicLink()) {
      throw publicationContractError(
        'publication_root_symlink',
        `Repository root input traverses a symlink: ${cursor}`,
      );
    }
  }
}

function requirePlainDirectory(target, reasonCode, message) {
  const stat = lstatOrNull(target);
  if (!stat?.isDirectory() || stat.isSymbolicLink()) {
    throw publicationContractError(reasonCode, message);
  }
}

function publicationFileIdentity(stat) {
  return {
    device: String(stat.dev),
    inode: String(stat.ino),
    mode: String(stat.mode),
    size: String(stat.size),
    mtimeNs: stat.mtimeNs === undefined ? String(stat.mtimeMs) : String(stat.mtimeNs),
    ctimeNs: stat.ctimeNs === undefined ? String(stat.ctimeMs) : String(stat.ctimeNs),
  };
}

function samePublicationIdentity(stat, identity) {
  if (!stat || stat.isSymbolicLink() || !identity) return false;
  const observed = publicationFileIdentity(stat);
  return observed.device === identity.device
    && observed.inode === identity.inode
    && observed.mode === identity.mode
    && observed.size === identity.size
    && observed.mtimeNs === identity.mtimeNs
    && observed.ctimeNs === identity.ctimeNs;
}

function samePublicationFileIdentity(stat, identity) {
  return Boolean(stat?.isFile()) && samePublicationIdentity(stat, identity);
}
function comparePublicationPaths(left, right) {
  return left < right ? -1 : left > right ? 1 : 0;
}
function publicationDirectoryEntryType(entry) {
  if (entry.isDirectory()) return 'directory';
  if (entry.isFile()) return 'file';
  if (entry.isSymbolicLink()) return 'symlink';
  if (entry.isBlockDevice()) return 'block';
  if (entry.isCharacterDevice()) return 'character';
  if (entry.isFIFO()) return 'fifo';
  if (entry.isSocket()) return 'socket';
  return 'unknown';
}

function publicationDirectoryEntries(directory) {
  return fs.readdirSync(directory, { withFileTypes: true })
    .sort((left, right) => comparePublicationPaths(left.name, right.name));
}

function publicationDirectoryListing(entries) {
  return entries.map((entry) => ({
    name: entry.name,
    type: publicationDirectoryEntryType(entry),
  }));
}

function samePublicationDirectoryListing(left, right) {
  return JSON.stringify(publicationDirectoryListing(left))
    === JSON.stringify(publicationDirectoryListing(right));
}


function requireApprovedIssueFrontmatter(source, issueDigits, relativePath) {
  const issueLines = [...source.matchAll(/^\*\*(Issues?)\*\*:\s*(.*?)\s*$/gm)];
  const statusLines = [...source.matchAll(/^\*\*Status\*\*:\s*(.*?)\s*$/gm)];
  if (
    issueLines.length !== 1
    || issueLines[0][1] !== 'Issue'
    || issueLines[0][2] !== `#${issueDigits}`
  ) {
    throw publicationContractError(
      'publication_spec_issue_invalid',
      `${relativePath} must declare singular **Issue**: #${issueDigits}`,
    );
  }
  if (statusLines.length !== 1 || statusLines[0][1] !== 'Approved') {
    throw publicationContractError(
      'publication_spec_not_approved',
      `${relativePath} must declare **Status**: Approved`,
    );
  }
}

function inventoryPublicationPackage(root, specDir) {
  const packageFull = path.join(root, ...specDir.split('/'));
  const files = [];
  const directories = [];
  const sources = new Map();
  const visit = (directory, relativeDirectory, expectedIdentity) => {
    const directoryStat = publicationLstatOrNull(directory);
    if (
      !directoryStat?.isDirectory()
      || directoryStat.isSymbolicLink()
      || (expectedIdentity && !samePublicationIdentity(directoryStat, expectedIdentity))
    ) {
      throw publicationContractError(
        'publication_spec_entry_invalid',
        `Selected spec package directory identity changed: ${relativeDirectory}`,
      );
    }
    const directoryIdentity = publicationFileIdentity(directoryStat);
    const entries = publicationDirectoryEntries(directory);
    if (!samePublicationIdentity(publicationLstatOrNull(directory), directoryIdentity)) {
      throw publicationContractError(
        'publication_spec_entry_invalid',
        `Selected spec package directory identity changed while listing: ${relativeDirectory}`,
      );
    }
    for (const entry of entries) {
      const full = path.join(directory, entry.name);
      const relativePath = `${relativeDirectory}/${entry.name}`;
      const before = publicationLstatOrNull(full);
      if (before?.isSymbolicLink()) {
        throw publicationContractError(
          'publication_spec_symlink',
          `Selected spec package contains a symlink: ${relativePath}`,
        );
      }
      if (entry.isDirectory() && before?.isDirectory()) {
        visit(full, relativePath, publicationFileIdentity(before));
      } else if (entry.isFile() && before?.isFile()) {
        let descriptor;
        try {
          descriptor = fs.openSync(full, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
          const opened = publicationFstat(descriptor);
          const identity = publicationFileIdentity(before);
          if (!samePublicationFileIdentity(opened, identity)) {
            throw publicationContractError(
              'publication_spec_entry_invalid',
              `Selected spec package entry identity changed: ${relativePath}`,
            );
          }
          const bytes = fs.readFileSync(descriptor);
          const after = publicationLstatOrNull(full);
          if (!samePublicationFileIdentity(after, identity)) {
            throw publicationContractError(
              'publication_spec_entry_invalid',
              `Selected spec package entry identity changed: ${relativePath}`,
            );
          }
          files.push({
            path: relativePath,
            sourceDigest: createHash('sha256').update(bytes).digest('hex'),
            identity,
          });
          sources.set(relativePath, bytes);
        } catch (error) {
          if (error?.reasonCode === 'publication_spec_entry_invalid') throw error;
          throw publicationContractError(
            'publication_spec_entry_invalid',
            `Selected spec package entry could not be validated: ${relativePath}: ${error.message}`,
          );
        } finally {
          if (descriptor !== undefined) fs.closeSync(descriptor);
        }
      } else {
        throw publicationContractError(
          'publication_spec_entry_invalid',
          `Selected spec package entry identity changed: ${relativePath}`,
        );
      }
    }
    if (!samePublicationIdentity(publicationLstatOrNull(directory), directoryIdentity)) {
      throw publicationContractError(
        'publication_spec_entry_invalid',
        `Selected spec package directory identity changed after traversal: ${relativeDirectory}`,
      );
    }
    const finalEntries = publicationDirectoryEntries(directory);
    const finalListing = publicationDirectoryListing(finalEntries);
    if (
      !samePublicationIdentity(publicationLstatOrNull(directory), directoryIdentity)
      || !samePublicationDirectoryListing(entries, finalEntries)
    ) {
      throw publicationContractError(
        'publication_spec_entry_invalid',
        `Selected spec package directory listing changed during traversal: ${relativeDirectory}`,
      );
    }
    directories.push({
      path: relativeDirectory,
      identity: directoryIdentity,
      listing: finalListing,
    });
  };
  const packageIdentity = publicationLstatOrNull(packageFull);
  visit(packageFull, specDir, packageIdentity && publicationFileIdentity(packageIdentity));
  return {
    files: files.sort((left, right) => comparePublicationPaths(left.path, right.path)),
    directories: directories.sort((left, right) => comparePublicationPaths(left.path, right.path)),
    sources,
  };
}

function validatePublicationSpecDirs(root, specDirs) {
  if (!Array.isArray(specDirs) || specDirs.length === 0) {
    throw publicationContractError(
      'publication_spec_selection_required',
      'Publication-only detection requires exactly one explicit --spec selection',
    );
  }
  if (specDirs.length !== 1) {
    throw publicationContractError(
      'publication_spec_selection_multiple',
      'Publication-only detection accepts exactly one --spec selection',
    );
  }
  rejectSymlinkedPath(root);
  const rootInput = path.resolve(root);
  requirePlainDirectory(rootInput, 'publication_root_invalid', `Repository root is not a plain directory: ${rootInput}`);
  const rootReal = fs.realpathSync.native(rootInput);
  const specsFull = path.join(rootReal, 'specs');
  requirePlainDirectory(specsFull, 'publication_specs_root_invalid', `Spec root is not a plain directory: ${specsFull}`);

  const selected = [];
  const seen = new Set();
  for (const value of specDirs) {
    if (typeof value !== 'string' || value.length === 0) {
      throw publicationContractError('publication_spec_selection_invalid', 'Selected spec directory must be a non-empty string');
    }
    const normalized = value.replaceAll('\\', '/');
    const match = ISSUE_SPEC_DIR_RE.exec(normalized);
    if (!match || path.isAbsolute(value) || normalized.includes('/../') || normalized.includes('/./')) {
      throw publicationContractError(
        'publication_spec_selection_invalid',
        `Selected spec directory must match specs/{N}-{slug}: ${value}`,
      );
    }
    if (seen.has(normalized)) {
      throw publicationContractError(
        'publication_spec_selection_duplicate',
        `Selected spec directory is duplicated: ${normalized}`,
      );
    }
    seen.add(normalized);
    const packageFull = path.join(rootReal, ...normalized.split('/'));
    const packageStat = lstatOrNull(packageFull);
    if (packageStat?.isSymbolicLink()) {
      throw publicationContractError(
        'publication_spec_symlink',
        `Selected spec package must not be a symlink: ${normalized}`,
      );
    }
    requirePlainDirectory(
      packageFull,
      'publication_spec_missing',
      `Selected spec package is missing or not a plain directory: ${normalized}`,
    );
    if (path.dirname(packageFull) !== specsFull || fs.realpathSync.native(packageFull) !== packageFull) {
      throw publicationContractError(
        'publication_spec_outside_root',
        `Selected spec package is outside the canonical specs root: ${normalized}`,
      );
    }
    const inventory = inventoryPublicationPackage(rootReal, normalized);
    for (const name of REQUIRED_SPEC_FILES) {
      const relativePath = `${normalized}/${name}`;
      const source = inventory.sources.get(relativePath);
      if (!source) {
        throw publicationContractError(
          'publication_spec_incomplete',
          `Selected spec package requires a plain ${relativePath}`,
        );
      }
      requireApprovedIssueFrontmatter(source.toString('utf8'), match[1], relativePath);
    }
    selected.push({
      name: path.basename(normalized),
      full: packageFull,
      rel: normalized,
      files: inventory.files,
      directories: inventory.directories,
      sources: inventory.sources,
    });
  }
  return {
    root: rootReal,
    selected: selected.sort((a, b) => comparePublicationPaths(a.rel, b.rel)),
  };
}

function hasEpicArtifacts(root) {
  const specsDir = path.join(root, 'specs');
  if (!isDir(specsDir)) return false;
  const entries = listDir(specsDir);
  for (const e of entries) {
    if (e.isDirectory() && e.name.startsWith('epic-')) return true;
  }
  // also scan for epic-link anywhere under specs
  function scan(dir) {
    for (const ent of listDir(dir)) {
      const p = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        if (scan(p)) return true;
      } else if (ent.name === 'epic-link.json' || ent.name === 'epic-scope.json') {
        return true;
      }
    }
    return false;
  }
  return scan(specsDir);
}

function hasAnyIssueScope(root) {
  const specsDir = path.join(root, 'specs');
  if (!isDir(specsDir)) return false;
  function scan(dir) {
    for (const ent of listDir(dir)) {
      const p = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        if (scan(p)) return true;
      } else if (ent.name === 'issue-scope.json') {
        return true;
      }
    }
    return false;
  }
  return scan(specsDir);
}

function extractIssueFromAdr(content) {
  const text = String(content || '');
  const patterns = [
    /^\*\*Issue\*\*:\s*#?([1-9]\d*)\s*$/m,
    /^#\s*Issue:\s*#?([1-9]\d*)/m,
    /\bIssue:\s*#([1-9]\d*)/i,
    /\bissue\s+#([1-9]\d*)/i,
  ];
  for (const re of patterns) {
    const m = text.match(re);
    if (m) return parseInt(m[1], 10);
  }
  return null;
}

function isSpikeAdr(content, filename) {
  const text = String(content || '');
  if (/^\*\*SDLC-Migrated\*\*:/m.test(text)) return false;
  const head = `${filename}\n${text.slice(0, 4000)}`;
  return /\bspike\b/i.test(head);
}
function slugFromAdrFilename(filename) {
  return deriveSlug(String(filename || '').replace(/\.md$/i, '').replace(/^\d{4}-\d{2}-\d{2}-/, ''));
}

function listSpikeAdrs(root) {
  const dir = path.join(root, 'docs', 'decisions');
  if (!isDir(dir)) return [];
  const found = [];
  for (const ent of listDir(dir)) {
    if (!ent.isFile() || !ent.name.endsWith('.md')) continue;
    const full = path.join(dir, ent.name);
    const txt = safeRead(full) || '';
    if (!isSpikeAdr(txt, ent.name)) continue;
    found.push({
      name: ent.name,
      full,
      rel: `docs/decisions/${ent.name}`,
      issue: extractIssueFromAdr(txt),
      slug: slugFromAdrFilename(ent.name),
      body: txt,
    });
  }
  return found;
}

function leftoverSpikeBundles(root) {
  const candidates = [
    'agents/spike-researcher.md',
    'workflows/draft-issue/references/spike-template.md',
    'workflows/write-spec/references/spike-variant.md',
  ];
  return candidates.filter((rel) => isFile(path.join(root, rel)));
}

function issueFormHasSpike(root) {
  const p = path.join(root, '.github', 'ISSUE_TEMPLATE', 'nmg-sdlc-ready-issue.yml');
  const txt = safeRead(p);
  return Boolean(txt && /^\s*-\s*Spike\s*$/m.test(txt));
}

function hasLeftoverSpikeArtifacts(root) {
  return leftoverSpikeBundles(root).length > 0
    || listSpikeAdrs(root).length > 0
    || issueFormHasSpike(root);
}

function seedConvertedSpikeSpec(issueN, slug, adrRel, adrBody) {
  const date = new Date().toISOString().slice(0, 10);
  const fm = [
    `**Issue**: #${issueN}`,
    `**Date**: ${date}`,
    '**Status**: Draft',
    '**Author**: Unknown',
    `**Related Spec**: ${adrRel}`,
    '',
  ].join('\n');
  const quote = String(adrBody || '').split(/\r?\n/).slice(0, 12).map((line) => `> ${line}`).join('\n');
  const history = [
    '',
    '## Historical spike',
    '',
    `Converted from leftover spike ADR \`${adrRel}\`. Research is not an executable type.`,
    '',
    quote,
    '',
  ].join('\n');
  return {
    'requirements.md': `# Requirements: Converted spike #${issueN}\n\n${fm}---\n\n## User Story\n\n**As a** maintainer\n**I want** this leftover spike converted to an ordinary spec\n**So that** execute can require an approved four-file package\n\n## Acceptance Criteria\n\n### AC1: Ordinary spec exists\n\n**Given** leftover spike research\n**When** upgrade converts it\n**Then** specs/${issueN}-${slug}/ exists with singular **Issue**: #${issueN}\n\n## Change History\n\n| Issue | Date | Summary |\n|-------|------|---------|\n| #${issueN} | ${date} | Converted leftover spike ADR |\n${history}`,
    'design.md': `# Design: Converted spike #${issueN}\n\n${fm}---\n\n## Overview\n\nSeeded from leftover spike ADR \`${adrRel}\`. Replace this design during \`/sdlc-write-spec #${issueN}\`.\n${history}`,
    'tasks.md': `# Tasks: Converted spike #${issueN}\n\n${fm}---\n\n### T001: Author the ordinary implementation spec\n\n**File(s)**: \`specs/${issueN}-${slug}/\`\n**Type**: Modify\n**Depends**: None\n**Acceptance**:\n- [ ] \`/sdlc-write-spec #${issueN}\` rewrites this package as an approved feature or bug spec\n`,
    'feature.gherkin': `${fm}Feature: Converted leftover spike #${issueN}\n  @SCN001\n  Scenario: Ordinary spec directory exists\n    Given leftover spike research for #${issueN}\n    When upgrade-project is approved for that spike\n    Then specs/${issueN}-${slug}/ exists\n`,
  };
}

function isCompleteIssueSpec(dirFull, issueN) {
  if (!isDir(dirFull) || !Number.isInteger(issueN)) return false;
  const required = ['requirements.md', 'design.md', 'tasks.md', 'feature.gherkin'];
  return required.every((name) => {
    const txt = safeRead(path.join(dirFull, name)) || '';
    return new RegExp(`^\\*\\*Issue\\*\\*:\\s*#${issueN}\\s*$`, 'm').test(txt);
  });
}



function readSpecFile(dirFull, name) {
  return safeRead(path.join(dirFull, name));
}

function hasVerificationReport(dirFull) {
  return isFile(path.join(dirFull, 'verification-report.md'));
}

function computeStatusAfter(dirFull, originalStatus) {
  if (hasVerificationReport(dirFull)) return 'Approved';
  if (originalStatus === 'Approved' || originalStatus === 'Draft') return originalStatus;
  return 'Draft';
}

function rewriteFrontmatter(content, targetN, targetStatus) {
  let c = String(content || '');
  const today = new Date().toISOString().slice(0, 10);
  c = c.replace(/^\*\*Issues?\*\*:\s*.*$/gm, `**Issue**: #${targetN}`);
  c = c.replace(/^\*\*Status\*\*:\s*.*$/gm, `**Status**: ${targetStatus}`);
  c = c.replace(/^#[ \t]*Issues?:.*$/gm, `# Issue: #${targetN}`);
  c = c.replace(/^#[ \t]*Status:.*$/gm, `# Status: ${targetStatus}`);
  const commentStyle = /^# Issue:/m.test(c) && !/^\*\*Issue\*\*:/m.test(c);
  const fieldPattern = (field) => `(?:\\*\\*${field}\\*\\*|#[ \\t]*${field}):`;
  const has = (field) => new RegExp(`^${fieldPattern(field)}`, 'm').test(c);
  const fieldLine = (field, value) => (commentStyle ? `# ${field}: ${value}` : `**${field}**: ${value}`);
  const insertAfter = (anchor, field, value) => {
    c = c.replace(new RegExp(`^(${fieldPattern(anchor)}[^\\n]*)`, 'm'), `$1\n${fieldLine(field, value)}`);
  };
  if (!has('Issue')) {
    c = c.replace(/^(# .+)$/m, `$1\n\n**Issue**: #${targetN}\n**Date**: ${today}\n**Status**: ${targetStatus}\n**Author**: Unknown`);
  }
  if (!has('Date')) insertAfter('Issue', 'Date', today);
  if (!has('Status')) insertAfter('Date', 'Status', targetStatus);
  if (!has('Author')) insertAfter('Status', 'Author', 'Unknown');
  return c;
}

function appendHistoricalCoordination(content, aggregateGoalQuote) {
  const c = String(content || '');
  const block = [
    '',
    '## Historical coordination',
    '',
    '> Previously part of an epic aggregate. Aggregate goal (quoted):',
    `> ${aggregateGoalQuote || 'See removed epic requirements.'}`,
    '',
  ].join('\n');
  // append before trailing blank or at end
  if (c.trim().endsWith('```') || /##\s+Validation/.test(c)) {
    return c.replace(/(\n+)(##\s+Validation|\s*$)/, `${block}$1$2`);
  }
  return c.trimEnd() + block + '\n';
}

function filterOwnedSections(content, owned, kind) {
  // kind: 'requirements' | 'tasks' | 'gherkin'
  const lines = String(content || '').split(/\r?\n/);
  const out = [];
  let section = null;
  let keepCurrent = true;

  const acOwned = new Set(owned?.acceptanceCriteria || []);
  const frOwned = new Set(owned?.functionalRequirements || []);
  const tOwned = new Set(owned?.tasks || []);
  const scnOwned = new Set(owned?.scenarios || []);

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^## Acceptance Criteria/i.test(line)) {
      section = 'ac';
      keepCurrent = true;
      out.push(line);
      continue;
    }
    if (/^## Functional Requirements/i.test(line)) {
      section = 'fr';
      keepCurrent = true;
      out.push(line);
      continue;
    }
    if (/^##? Tasks?:/i.test(line) || /^### T\d+/i.test(line)) {
      section = 'tasks';
      keepCurrent = true;
      out.push(line);
      continue;
    }
    if (/@SCN|Feature:/.test(line) && kind === 'gherkin') {
      section = 'gherkin';
      keepCurrent = true;
    }

    if (section === 'ac' && /^### (AC\d+):/i.test(line)) {
      const id = RegExp.$1.toUpperCase();
      keepCurrent = acOwned.has(id) || acOwned.has(id.replace('AC', 'AC'));
    }
    if (section === 'fr' && /^\|\s*(FR\d+)\s*\|/i.test(line)) {
      const id = RegExp.$1.toUpperCase();
      keepCurrent = frOwned.has(id);
    }
    if (section === 'tasks' && /^### (T\d+):/i.test(line)) {
      const id = RegExp.$1.toUpperCase();
      keepCurrent = tOwned.has(id);
    }
    if (section === 'gherkin') {
      const scnMatch = line.match(/@(SCN\d+)/i);
      if (scnMatch) {
        keepCurrent = scnOwned.has(scnMatch[1].toUpperCase());
      }
    }

    if (keepCurrent || /^# |^## |^\s*$/.test(line)) {
      out.push(line);
    }
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd() + '\n';
}

function addRelatedSpecPointers(content, relatedPaths) {
  let c = String(content || '');
  const pointers = relatedPaths.map((p) => `**Related Spec**: ${p}`).join('\n');
  if (!pointers) return c;
  if (/^\*\*Related Spec\*\*:/m.test(c)) return c;
  if (/^\*\*Issue\*\*:/m.test(c)) {
    return c.replace(/^(\*\*Issue\*\*:[^\n]*)/m, `$1\n${pointers}`);
  }
  return `${pointers}\n\n${c}`;
}

function parseIssueScopeManifest(dirFull) {
  const j = readJsonSafe(path.join(dirFull, 'issue-scope.json'));
  if (!j || j.__invalid || j.schemaVersion !== 1 || !j.issues || typeof j.issues !== 'object') {
    return null;
  }
  return j;
}

function parseEpicLink(dirFull) {
  const j = readJsonSafe(path.join(dirFull, 'epic-link.json'));
  if (!j || j.__invalid || j.schemaVersion !== 1 || typeof j.childIssue !== 'number') {
    return null;
  }
  return j;
}

function readAggregateGoal(aggregateDir) {
  const req = readSpecFile(aggregateDir, 'requirements.md') || '';
  const first = req.split('\n').find((l) => l.trim().startsWith('#')) || 'Epic aggregate';
  return first.replace(/^#\s*/, '').trim();
}

function updateCrossReferences(root, oldRel, newRel) {
  // update **Related Spec** in any other spec that pointed at oldRel
  const specs = listSpecDirs(root);
  for (const spec of specs) {
    if (spec.rel === oldRel) continue;
    for (const fname of ['requirements.md', 'design.md', 'tasks.md']) {
      const fp = path.join(spec.full, fname);
      let txt = safeRead(fp);
      if (!txt) continue;
      if (txt.includes(oldRel)) {
        const updated = txt.replaceAll(oldRel, newRel);
        if (updated !== txt) {
          fs.writeFileSync(fp, updated);
        }
      }
    }
  }
}

function removeDirSafe(p) {
  if (isDir(p)) {
    fs.rmSync(p, { recursive: true, force: true });
  }
}

function removeFileSafe(p) {
  if (isFile(p)) {
    fs.unlinkSync(p);
  }
}

function safeDirRename(from, to) {
  if (isDir(to) || isFile(to)) {
    throw new Error(`target exists: ${to}`);
  }
  ensureDir(path.dirname(to));
  fs.renameSync(from, to);
}

function editGitignoreForV2(root) {
  const gp = path.join(root, '.gitignore');
  if (!isFile(gp)) {
    return { changed: false, status: 'already clean' };
  }
  const before = safeRead(gp);
  const lines = before.split(/\r?\n/);
  const out = [];
  let removed = false;
  let preservedUnmanaged = false;
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!V2_GITIGNORE_HEADERS.has(line.trim())) {
      if (V2_GITIGNORE_ENTRIES.has(line.trim())) preservedUnmanaged = true;
      out.push(line);
      i += 1;
      continue;
    }
    // consume block until blank or next header
    let j = i + 1;
    while (j < lines.length && lines[j].trim() !== '' && !lines[j].trim().startsWith('#')) {
      j += 1;
    }
    const body = lines.slice(i + 1, j);
    const kept = body.filter((e) => !V2_GITIGNORE_ENTRIES.has(e.trim()));
    if (kept.length === body.length) {
      out.push(line, ...body);
    } else {
      removed = true;
      if (kept.length > 0) {
        preservedUnmanaged = true;
        out.push(line, ...kept);
      } else if (j < lines.length && lines[j] === '') {
        j += 1;
      }
    }
    i = j;
  }
  const after = out.join('\n');
  if (after !== before) {
    fs.writeFileSync(gp, after);
  }
  const status = removed ? 'removed' : preservedUnmanaged ? 'preserved (unmanaged)' : 'already clean';
  return { changed: after !== before, status };
}

// v3 → v4 runtime migration (Oh My Pi → Claude Code). The `.omp/sdlc` names below
// are legacy-detection input only; v4 writes runtime state under `.nmg-sdlc/`.
const LEGACY_RUNTIME_SEGMENTS = ['.omp', 'sdlc'];
const LEGACY_RUNTIME_REL = LEGACY_RUNTIME_SEGMENTS.join('/');
const LEGACY_IGNORE_RULES = new Set(['.omp/sdlc/', '.omp/sdlc']);
const RUNTIME_DIR = NMG_SDLC_IGNORE_LINE.replace(/\/$/, '');
const RUNTIME_IGNORE_RULES = new Set([NMG_SDLC_IGNORE_LINE, RUNTIME_DIR]);
// Legacy runtime files with no v4 equivalent (the OMP paste config). Approved migration deletes them.
const LEGACY_RUNTIME_OBSOLETE = new Set(['omp-controller.yml']);
const LEGACY_AGENTS_COMMENT_RE = /^(agents\/[ \t]+)# OMP task agents \(([^()\n]*)\)([ \t]*)$/gm;
const V4_AGENTS_COMMENT = '# Claude Code plugin subagents';

function gitignoreRuleLines(source) {
  return String(source ?? '').split('\n').map((line) => line.replace(/\r$/, '').trim());
}

function hasRuntimeIgnore(source) {
  return gitignoreRuleLines(source).some((line) => RUNTIME_IGNORE_RULES.has(line));
}

function hasLegacyRuntimeIgnore(source) {
  return gitignoreRuleLines(source).some((line) => LEGACY_IGNORE_RULES.has(line));
}

function legacyRuntimePresent(root) {
  return lstatOrNull(path.join(root, ...LEGACY_RUNTIME_SEGMENTS)) !== null;
}

function sameFileBytes(left, right) {
  const a = safeReadBuffer(left);
  const b = safeReadBuffer(right);
  return a !== null && b !== null && a.equals(b);
}

// Returns null when every existing component of `.nmg-sdlc/<dirs>` is a real directory,
// else the first unsafe repository-relative component.
function unsafeRuntimeTargetComponent(root, relativeDirs) {
  let cursor = root;
  let rel = '';
  for (const segment of [RUNTIME_DIR, ...relativeDirs]) {
    cursor = path.join(cursor, segment);
    rel = rel ? `${rel}/${segment}` : segment;
    const stat = lstatOrNull(cursor);
    if (stat === null) return null;
    if (stat.isSymbolicLink() || !stat.isDirectory()) return rel;
  }
  return null;
}

function planRuntimeStateMigration(root) {
  const legacyFull = path.join(root, ...LEGACY_RUNTIME_SEGMENTS);
  const legacyStat = lstatOrNull(legacyFull);
  if (legacyStat === null) return null;
  const plan = { moves: [], duplicates: [], obsolete: [], conflicts: [] };
  const omp = lstatOrNull(path.join(root, LEGACY_RUNTIME_SEGMENTS[0]));
  if (omp?.isSymbolicLink() || legacyStat.isSymbolicLink() || !legacyStat.isDirectory()) {
    plan.conflicts.push({ from: LEGACY_RUNTIME_REL, to: RUNTIME_DIR, reasonCode: 'runtime_state_unsafe_path' });
    return plan;
  }
  const walk = (dirFull, relativeDirs) => {
    const entries = listDir(dirFull).sort((left, right) => comparePublicationPaths(left.name, right.name));
    for (const entry of entries) {
      const sourceFull = path.join(dirFull, entry.name);
      const relParts = [...relativeDirs, entry.name];
      const from = [LEGACY_RUNTIME_REL, ...relParts].join('/');
      const to = [RUNTIME_DIR, ...relParts].join('/');
      const stat = lstatOrNull(sourceFull);
      if (stat?.isDirectory() && !stat.isSymbolicLink()) {
        walk(sourceFull, relParts);
        continue;
      }
      if (!stat || !stat.isFile()) {
        plan.conflicts.push({ from, to, reasonCode: 'runtime_state_unsafe_path' });
        continue;
      }
      if (relativeDirs.length === 0 && LEGACY_RUNTIME_OBSOLETE.has(entry.name)) {
        plan.obsolete.push({ path: from, reasonCode: 'runtime_state_obsolete' });
        continue;
      }
      if (unsafeRuntimeTargetComponent(root, relativeDirs) !== null) {
        plan.conflicts.push({ from, to, reasonCode: 'runtime_state_unsafe_path' });
        continue;
      }
      const targetFull = path.join(root, ...to.split('/'));
      const targetStat = lstatOrNull(targetFull);
      if (targetStat === null) {
        plan.moves.push({ from, to });
      } else if (targetStat.isFile() && !targetStat.isSymbolicLink() && sameFileBytes(sourceFull, targetFull)) {
        plan.duplicates.push({ from, to });
      } else {
        plan.conflicts.push({ from, to, reasonCode: 'runtime_state_conflict' });
      }
    }
  };
  walk(legacyFull, []);
  return plan;
}

function detectRuntimeStateMigration(root) {
  const plan = planRuntimeStateMigration(root);
  if (plan === null) return null;
  const actionable = plan.moves.length + plan.duplicates.length + plan.obsolete.length > 0;
  const parts = [];
  if (plan.moves.length) parts.push(`move ${plan.moves.length} file(s)`);
  if (plan.duplicates.length) parts.push(`drop ${plan.duplicates.length} byte-identical legacy duplicate(s)`);
  if (plan.obsolete.length) parts.push(`delete ${plan.obsolete.length} obsolete OMP-only file(s)`);
  if (plan.conflicts.length) parts.push(`preserve ${plan.conflicts.length} conflicting file(s)`);
  return {
    id: 'runtime-state-v4',
    kind: 'runtime-state-v4',
    description: `Migrate legacy v3 runtime state ${LEGACY_RUNTIME_REL}/ into ${NMG_SDLC_IGNORE_LINE} (${parts.join(', ') || 'nothing to move'}). Existing ${NMG_SDLC_IGNORE_LINE} files are never overwritten.`,
    from: LEGACY_RUNTIME_REL,
    to: RUNTIME_DIR,
    ...plan,
    actionable,
  };
}

function ensureRuntimeTargetDirs(root, relativeDirs) {
  let cursor = root;
  for (const segment of [RUNTIME_DIR, ...relativeDirs]) {
    cursor = path.join(cursor, segment);
    const stat = lstatOrNull(cursor);
    if (stat === null) {
      fs.mkdirSync(cursor);
    } else if (stat.isSymbolicLink() || !stat.isDirectory()) {
      return false;
    }
  }
  return true;
}

// Move one regular file without ever replacing an existing target: hard-link (fails on
// EEXIST) then unlink the source; across devices, copy with COPYFILE_EXCL.
function moveRuntimeFileExclusive(sourceFull, targetFull) {
  try {
    fs.linkSync(sourceFull, targetFull);
  } catch (error) {
    if (error?.code === 'EEXIST') return 'exists';
    if (!['EXDEV', 'EPERM', 'ENOTSUP', 'EOPNOTSUPP', 'EMLINK'].includes(error?.code)) throw error;
    try {
      fs.copyFileSync(sourceFull, targetFull, fs.constants.COPYFILE_EXCL);
    } catch (copyError) {
      if (copyError?.code === 'EEXIST') return 'exists';
      throw copyError;
    }
    if (!sameFileBytes(sourceFull, targetFull)) {
      fs.rmSync(targetFull, { force: true });
      throw new Error(`copy verification failed: ${targetFull}`);
    }
  }
  fs.unlinkSync(sourceFull);
  return 'moved';
}

function pruneEmptyLegacyRuntimeDirs(dirFull) {
  const stat = lstatOrNull(dirFull);
  if (!stat || stat.isSymbolicLink() || !stat.isDirectory()) return;
  for (const entry of listDir(dirFull)) {
    if (entry.isDirectory()) pruneEmptyLegacyRuntimeDirs(path.join(dirFull, entry.name));
  }
  if (listDir(dirFull).length === 0) fs.rmdirSync(dirFull);
}

function applyRuntimeStateMigration(root, item) {
  // Re-plan from live state: preconditions are re-checked immediately before each mutation.
  const plan = planRuntimeStateMigration(root);
  const outcome = { id: item.id, moved: [], deduplicated: [], removedObsolete: [], conflicts: [] };
  if (plan === null) return { ...outcome, status: 'already-current' };
  outcome.conflicts.push(...plan.conflicts);
  try {
    for (const entry of plan.moves) {
      const relParts = entry.to.split('/').slice(1);
      const sourceFull = path.join(root, ...entry.from.split('/'));
      const targetFull = path.join(root, ...entry.to.split('/'));
      const source = lstatOrNull(sourceFull);
      if (!source || source.isSymbolicLink() || !source.isFile()
        || !ensureRuntimeTargetDirs(root, relParts.slice(0, -1))) {
        outcome.conflicts.push({ ...entry, reasonCode: 'runtime_state_unsafe_path' });
        continue;
      }
      const moved = moveRuntimeFileExclusive(sourceFull, targetFull);
      if (moved === 'moved') {
        outcome.moved.push(entry);
      } else if (sameFileBytes(sourceFull, targetFull)) {
        fs.unlinkSync(sourceFull);
        outcome.deduplicated.push(entry);
      } else {
        outcome.conflicts.push({ ...entry, reasonCode: 'runtime_state_conflict' });
      }
    }
    for (const entry of plan.duplicates) {
      const sourceFull = path.join(root, ...entry.from.split('/'));
      const targetFull = path.join(root, ...entry.to.split('/'));
      if (sameFileBytes(sourceFull, targetFull) && lstatOrNull(sourceFull)?.isFile()) {
        fs.unlinkSync(sourceFull);
        outcome.deduplicated.push(entry);
      } else {
        outcome.conflicts.push({ ...entry, reasonCode: 'runtime_state_conflict' });
      }
    }
    for (const entry of plan.obsolete) {
      const full = path.join(root, ...entry.path.split('/'));
      const stat = lstatOrNull(full);
      if (stat?.isFile() && !stat.isSymbolicLink()) {
        fs.unlinkSync(full);
        outcome.removedObsolete.push(entry);
      }
    }
    pruneEmptyLegacyRuntimeDirs(path.join(root, ...LEGACY_RUNTIME_SEGMENTS));
  } catch (error) {
    return { ...outcome, status: `failed:${error.message}`, reasonCode: 'runtime_state_move_failed' };
  }
  const changed = outcome.moved.length + outcome.deduplicated.length + outcome.removedObsolete.length > 0;
  const status = changed ? 'applied' : outcome.conflicts.length > 0 ? 'skipped:collision' : 'already-current';
  return { ...outcome, status };
}

function detectRuntimeIgnore(root, gitignoreText) {
  const hasCurrent = hasRuntimeIgnore(gitignoreText);
  const hasLegacy = hasLegacyRuntimeIgnore(gitignoreText);
  const legacyRemains = legacyRuntimePresent(root);
  const swap = hasLegacy && !legacyRemains;
  if (hasCurrent && !swap) return null;
  let description;
  if (swap) {
    description = hasCurrent
      ? `Remove the legacy managed ${LEGACY_RUNTIME_REL}/ rule from .gitignore; ${NMG_SDLC_IGNORE_LINE} is already ignored.`
      : `Replace the legacy managed ${LEGACY_RUNTIME_REL}/ rule in .gitignore with ${NMG_SDLC_IGNORE_LINE} so plugin runtime state is not committed.`;
  } else {
    description = `Add ${NMG_SDLC_IGNORE_LINE} to .gitignore so plugin runtime state is not committed.${hasLegacy ? ` The legacy ${LEGACY_RUNTIME_REL}/ rule stays while legacy runtime state remains.` : ''}`;
  }
  return {
    id: 'nmg-sdlc-ignore',
    kind: 'nmg-sdlc-ignore',
    description,
    swapLegacy: swap,
    actionable: true,
  };
}

function applyRuntimeIgnore(root, item) {
  const gitignore = path.join(root, '.gitignore');
  let before = '';
  try {
    before = fs.readFileSync(gitignore, 'utf8');
  } catch (error) {
    if (error?.code !== 'ENOENT') {
      return { id: item.id, status: 'preserved (unmanaged)', reasonCode: 'gitignore_unwritable' };
    }
  }
  const legacyRemains = legacyRuntimePresent(root);
  let hasCurrent = hasRuntimeIgnore(before);
  let lines = before.split('\n');
  if (!legacyRemains) {
    const out = [];
    for (const line of lines) {
      if (!LEGACY_IGNORE_RULES.has(line.replace(/\r$/, '').trim())) {
        out.push(line);
      } else if (!hasCurrent) {
        out.push(`${NMG_SDLC_IGNORE_LINE}${line.endsWith('\r') ? '\r' : ''}`);
        hasCurrent = true;
      }
    }
    lines = out;
  }
  let after = lines.join('\n');
  if (!hasCurrent) {
    const separator = after.length > 0 && !after.endsWith('\n') ? '\n' : '';
    after = `${after}${separator}${NMG_SDLC_IGNORE_LINE}\n`;
  }
  const retained = legacyRemains && hasLegacyRuntimeIgnore(after);
  const detail = retained ? { legacyIgnoreRetained: true, reasonCode: 'runtime_state_legacy_present' } : {};
  if (after === before) return { id: item.id, status: 'already-current', ...detail };
  try {
    fs.writeFileSync(gitignore, after);
  } catch {
    return { id: item.id, status: 'preserved (unmanaged)', reasonCode: 'gitignore_unwritable' };
  }
  return { id: item.id, status: 'applied', ...detail };
}

function agentsHasLegacyHostLanguage(agentsTxt) {
  LEGACY_AGENTS_COMMENT_RE.lastIndex = 0;
  return LEGACY_AGENTS_COMMENT_RE.test(agentsTxt);
}

function applyAgentsHostLanguage(root, item) {
  const p = path.join(root, item.rel || 'AGENTS.md');
  const txt = safeRead(p);
  if (!txt) return { id: item.id, status: 'skipped:missing' };
  LEGACY_AGENTS_COMMENT_RE.lastIndex = 0;
  const updated = txt.replace(LEGACY_AGENTS_COMMENT_RE, (_match, lead, list, trail) => `${lead}${V4_AGENTS_COMMENT} (${list})${trail}`);
  if (updated === txt) return { id: item.id, status: 'already-current' };
  fs.writeFileSync(p, updated);
  return { id: item.id, status: 'applied' };
}

// Longest-first, so `.omp/sdlc/` is consumed before `.omp/sdlc`.
const V3_STEERING_TOKEN_MAP = [
  ['herdr integration install omp', 'herdr integration install claude'],
  ['omp-sdlc-ignore.mjs', 'nmg-sdlc-ignore.mjs'],
  ['exercise-omp.mjs', 'exercise-claude.mjs'],
  ['omp --print', 'claude -p'],
  ['--kind omp', '--kind claude'],
  ['--kind pi', '--kind claude'],
  ['.omp/sdlc/', '.nmg-sdlc/'],
  ['.omp/sdlc', '.nmg-sdlc'],
];
const V3_STEERING_TOKEN_RE = new RegExp(
  V3_STEERING_TOKEN_MAP.map(([from]) => from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'),
  'g',
);
const V3_STEERING_PROSE_RE = /Oh My Pi|\bOMP\b/;
const SUBAGENT_CONTRIBUTING_SENTENCE = 'runs Claude Code stage subagents through implementation, verification, and delivery';
const LEGACY_CONTRIBUTING_SENTENCES = [
  'drives Herdr omp worker panes through implementation, verification, and delivery',
  'drives Herdr Claude worker panes through implementation, verification, and delivery',
];
const SPEC_CONTEXT_OPEN = '<!-- nmg-sdlc-managed: spec-context -->';
const SPEC_CONTEXT_CLOSE = '<!-- /nmg-sdlc-managed -->';

function rewriteV3HostTokens(text) {
  const tokens = new Map(V3_STEERING_TOKEN_MAP);
  return text.replace(V3_STEERING_TOKEN_RE, (match) => tokens.get(match));
}

function isSafeRegularFile(target) {
  const stat = lstatOrNull(target);
  return !!stat && stat.isFile() && !stat.isSymbolicLink();
}

function planSteeringHostLanguage(root) {
  const manifestPath = path.join(root, 'steering', 'manifest.json');
  if (!isSafeRegularFile(manifestPath)) return null;
  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  } catch {
    return null;
  }
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) return null;
  const occurrences = [];
  const proseFindings = [];
  const unverifiable = [];
  const actions = [];
  for (const snippet of Array.isArray(manifest.snippets) ? manifest.snippets : []) {
    const rel = snippet?.path;
    if (typeof rel !== 'string') continue;
    const target = path.join(root, rel);
    let text = null;
    if (rel.startsWith('steering/snippets/') && !rel.split('/').includes('..') && isSafeRegularFile(target)) {
      text = safeRead(target);
    }
    if (text === null) {
      unverifiable.push({ path: rel, reasonCode: 'steering_host_language_unsafe_path' });
      continue;
    }
    let changed = false;
    const rewritten = text.split(/(?<=\n)/).map((line, index) => {
      const after = rewriteV3HostTokens(line);
      if (V3_STEERING_PROSE_RE.test(line)) proseFindings.push({ file: rel, line: index + 1, text: line.replace(/\r?\n$/, '') });
      if (after === line) return line;
      changed = true;
      occurrences.push({ file: rel, line: index + 1, before: line.replace(/\r?\n$/, ''), after: after.replace(/\r?\n$/, '') });
      return after;
    }).join('');
    if (changed) actions.push({ op: 'write', path: rel, content: rewritten });
  }
  let manifestChanged = false;
  for (const validation of Array.isArray(manifest.validations) ? manifest.validations : []) {
    const config = validation?.config;
    if (!config || typeof config !== 'object' || Array.isArray(config)) continue;
    const validationId = validation.id;
    const wasOmp = config.program === 'omp';
    if (wasOmp) {
      config.program = 'claude';
      occurrences.push({ validationId, field: 'config.program', before: 'omp', after: 'claude' });
      manifestChanged = true;
    } else if (typeof config.program === 'string') {
      const after = rewriteV3HostTokens(config.program);
      if (after !== config.program) {
        occurrences.push({ validationId, field: 'config.program', before: config.program, after });
        config.program = after;
        manifestChanged = true;
      }
    }
    if (Array.isArray(config.args)) {
      config.args = config.args.map((arg, index) => {
        if (typeof arg !== 'string') return arg;
        const after = wasOmp && arg === '--print' ? '-p' : rewriteV3HostTokens(arg);
        if (after === arg) return arg;
        occurrences.push({ validationId, field: `config.args[${index}]`, before: arg, after });
        manifestChanged = true;
        return after;
      });
    }
  }
  if (occurrences.length === 0 && proseFindings.length === 0) return null;
  if (manifestChanged) {
    actions.push({ op: 'write', path: 'steering/manifest.json', content: `${JSON.stringify(manifest, null, 2)}\n` });
  }
  return {
    occurrences,
    proseFindings,
    unverifiable,
    plan: { schemaVersion: 1, mode: 'update', sourceDigest: steeringSourceDigest(root), actions },
  };
}

function detectSteeringHostLanguage(root) {
  const planned = planSteeringHostLanguage(root);
  if (!planned) return null;
  const { occurrences, proseFindings, unverifiable } = planned;
  const actionable = occurrences.length > 0;
  return {
    id: 'steering-v4-host-language',
    kind: 'steering-v4-host-language',
    description: actionable
      ? `Rewrite ${occurrences.length} v3 Oh My Pi host reference(s) in registered steering snippets and validations to Claude Code.`
      : `Report ${proseFindings.length} Oh My Pi / OMP prose mention(s) in registered steering snippets; prose is not rewritten.`,
    occurrences,
    proseFindings,
    unverifiable,
    actionable,
  };
}

function applySteeringHostLanguage(root, item) {
  const planned = planSteeringHostLanguage(root);
  if (!planned || planned.occurrences.length === 0) return { id: item.id, status: 'already-current' };
  if (planned.unverifiable.length > 0) {
    return { id: item.id, status: 'skipped:unverifiable', reasonCode: 'steering_host_language_unsafe_path' };
  }
  try {
    return applySteeringRuntime(root, { id: item.id, plan: planned.plan });
  } catch (error) {
    return { id: item.id, status: `failed:${error.message}`, reasonCode: error.reasonCode ?? 'steering_apply_failed' };
  }
}

function detectContributingHostLanguage(root) {
  const target = path.join(root, 'CONTRIBUTING.md');
  if (!isSafeRegularFile(target)) return null;
  const text = safeRead(target);
  if (!text) return null;
  const occurrences = LEGACY_CONTRIBUTING_SENTENCES.reduce((count, sentence) => count + (text.split(sentence).length - 1), 0);
  if (occurrences === 0) return null;
  return {
    id: 'contributing-v4-host-language',
    kind: 'contributing-v4-host-language',
    description: 'Rewrite the v3 or v4 Herdr worker-pane sentence in CONTRIBUTING.md to the subagent sentence.',
    rel: 'CONTRIBUTING.md',
    occurrences,
    actionable: true,
  };
}

function applyContributingHostLanguage(root, item) {
  const target = path.join(root, 'CONTRIBUTING.md');
  const text = isSafeRegularFile(target) ? safeRead(target) : null;
  if (text === null) return { id: item.id, status: 'skipped:unverifiable', reasonCode: 'contributing_unsafe_path' };
  const updated = LEGACY_CONTRIBUTING_SENTENCES.reduce(
    (current, sentence) => current.split(sentence).join(SUBAGENT_CONTRIBUTING_SENTENCE),
    text,
  );
  if (updated === text) return { id: item.id, status: 'already-current' };
  fs.writeFileSync(target, updated);
  return { id: item.id, status: 'applied' };
}

function detectAgentsToClaudeMd(root) {
  if (!lstatOrNull(path.join(root, 'AGENTS.md'))) return null;
  return {
    id: 'agents-to-claude-md',
    kind: 'agents-to-claude-md',
    description: 'Move root AGENTS.md to CLAUDE.md (rename, or append into the existing CLAUDE.md).',
    mode: lstatOrNull(path.join(root, 'CLAUDE.md')) ? 'merge' : 'rename',
    actionable: true,
  };
}

function gitTracks(root, rel) {
  return spawnSync('git', ['ls-files', '--error-unmatch', '--', rel], { cwd: root, encoding: 'utf8', shell: false }).status === 0;
}

function gitCommand(root, args) {
  const result = spawnSync('git', args, { cwd: root, encoding: 'utf8', shell: false });
  if (result.error || result.status !== 0) throw new Error(result.error?.message || result.stderr || `git ${args[0]} failed`);
}

function stripManagedSection(buffer) {
  const open = buffer.indexOf(SPEC_CONTEXT_OPEN);
  if (open === -1) return buffer;
  const close = buffer.indexOf(SPEC_CONTEXT_CLOSE, open + SPEC_CONTEXT_OPEN.length);
  if (close === -1) return buffer;
  let end = close + SPEC_CONTEXT_CLOSE.length;
  if (buffer[end] === 0x0d && buffer[end + 1] === 0x0a) end += 2;
  else if (buffer[end] === 0x0a) end += 1;
  return Buffer.concat([buffer.subarray(0, open), buffer.subarray(end)]);
}

function hasManagedSection(buffer) {
  const open = buffer.indexOf(SPEC_CONTEXT_OPEN);
  return open !== -1 && buffer.indexOf(SPEC_CONTEXT_CLOSE, open + SPEC_CONTEXT_OPEN.length) !== -1;
}

function applyAgentsToClaudeMd(root, item) {
  const agents = path.join(root, 'AGENTS.md');
  const claude = path.join(root, 'CLAUDE.md');
  const agentsStat = lstatOrNull(agents);
  if (!agentsStat) return { id: item.id, status: 'skipped:missing' };
  const claudeStat = lstatOrNull(claude);
  const collision = { id: item.id, status: 'skipped:collision' };
  if (!agentsStat.isFile() || agentsStat.isSymbolicLink()) return collision;
  if (claudeStat && (!claudeStat.isFile() || claudeStat.isSymbolicLink())) return collision;
  const agentsBytes = safeReadBuffer(agents);
  const claudeBytes = claudeStat ? safeReadBuffer(claude) : null;
  if (!agentsBytes || (claudeStat && !claudeBytes)) return collision;
  try {
    if (!claudeStat) {
      if (gitTracks(root, 'AGENTS.md')) gitCommand(root, ['mv', '--', 'AGENTS.md', 'CLAUDE.md']);
      else fs.renameSync(agents, claude);
      return { id: item.id, status: 'applied', mode: 'rename' };
    }
    const appended = hasManagedSection(agentsBytes) && hasManagedSection(claudeBytes)
      ? stripManagedSection(agentsBytes)
      : agentsBytes;
    const tail = claudeBytes.subarray(Math.max(0, claudeBytes.length - 2)).toString('latin1');
    const separator = tail.endsWith('\n\n') ? '' : tail.endsWith('\n') ? '\n' : '\n\n';
    fs.writeFileSync(claude, Buffer.concat([claudeBytes, Buffer.from(separator), appended]));
    // AGENTS.md is now captured in CLAUDE.md, so force removal past local or earlier-group
    // edits; if removal still fails, restore CLAUDE.md so a retry cannot append twice.
    try {
      if (gitTracks(root, 'AGENTS.md')) gitCommand(root, ['rm', '-q', '-f', '--', 'AGENTS.md']);
      else fs.unlinkSync(agents);
    } catch (error) {
      fs.writeFileSync(claude, claudeBytes);
      throw error;
    }
    return { id: item.id, status: 'applied', mode: 'merge' };
  } catch (error) {
    return { id: item.id, status: `failed:${error.message}` };
  }
}

// A repository's paginated issue listing alone passes spawnSync's 1 MiB default
// buffer at about two hundred issues; an overflow would read as an unreadable listing.
const MAX_COMMAND_OUTPUT_BYTES = 256 * 1024 * 1024;

function spawnDefaultRun(command, args, options = {}) {
  return spawnSync(command, args, { encoding: 'utf8', maxBuffer: MAX_COMMAND_OUTPUT_BYTES, ...options });
}
// Cloud sessions refuse GitHub GraphQL; refused gh porcelain is answered from REST (#743).
const defaultRun = withRestFallback(spawnDefaultRun);

function dependencyGraphDigest(graph) {
  const payload = {
    repository: graph.repository,
    nodes: graph.nodes.map(({ id, number, state, repository }) => ({ id, number, state, repository })),
    edges: graph.edges,
  };
  return createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

function dependencyAdditionsDigest(additions) {
  const canonical = additions
    .map(({ issue, blockedBy }) => ({ issue, blockedBy }))
    .sort((left, right) => left.issue - right.issue || left.blockedBy - right.blockedBy);
  return createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
}

function encodeDependencyEdges(edges) {
  const canonical = edges
    .map(({ issue, blockedBy }) => ({ issue, blockedBy }))
    .sort((left, right) => left.issue - right.issue || left.blockedBy - right.blockedBy);
  return Buffer.from(JSON.stringify(canonical)).toString('base64url');
}

function decodeDependencyEdges(itemId) {
  const encoded = String(itemId).split(':')[3];
  if (!encoded) return null;
  try {
    const edges = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    if (!Array.isArray(edges) || edges.length === 0) return null;
    if (edges.some(({ issue, blockedBy } = {}) => (
      !Number.isSafeInteger(issue) || issue <= 0
      || !Number.isSafeInteger(blockedBy) || blockedBy <= 0
    ))) return null;
    return edges.map(({ issue, blockedBy }) => ({ issue, blockedBy }));
  } catch {
    return null;
  }
}

function parseRunJson(result, description) {
  if (!result || result.status !== 0) {
    const error = new Error(`${description} failed`);
    error.reasonCode = 'dependency_unreadable';
    throw error;
  }
  try {
    return JSON.parse(result.stdout || 'null');
  } catch {
    const error = new Error(`${description} returned malformed JSON`);
    error.reasonCode = 'dependency_unreadable';
    throw error;
  }
}

export function detectIssueDependencyUpgrade({ cwd = process.cwd(), run = defaultRun } = {}) {
  const client = createIssueDependencyClient({ cwd, run });
  const endpoint = `repos/${client.repository}/issues`;
  const rawPages = parseRunJson(run('gh', [
    'api', '--method', 'GET', '--paginate', '--slurp', endpoint, '-f', 'state=all', '-f', 'per_page=100',
  ], { cwd }), 'Repository issue listing');
  if (!Array.isArray(rawPages) || !rawPages.every(Array.isArray)) {
    const error = new Error('Repository issue pagination is malformed');
    error.reasonCode = 'dependency_unreadable';
    throw error;
  }
  const issues = rawPages.flat()
    .filter((issue) => !issue.pull_request)
    .sort((left, right) => left.number - right.number);
  const graph = readDependencyGraph(client, issues.map((issue) => issue.number), { allIssues: issues });
  const candidates = [];
  const findings = [];
  for (const source of issues) {
    const evidence = parseLegacyDependencyEvidence(source.body);
    findings.push(...evidence.findings.map((finding) => ({ issue: source.number, ...finding })));
    for (const item of evidence.edges) {
      candidates.push(item.relation === 'blocks'
        ? { issue: item.issue, blockedBy: source.number, source: item.source, origin: source.number }
        : { issue: source.number, blockedBy: item.issue, source: item.source, origin: source.number });
    }
  }
  const evidenceByEdge = new Map();
  for (const candidate of candidates) {
    const key = `${candidate.issue}:${candidate.blockedBy}`;
    if (!evidenceByEdge.has(key)) evidenceByEdge.set(key, candidate);
  }
  // Legacy prose can name pull requests or foreign issues; those candidates are report-only findings.
  const issueNumbers = new Set(graph.nodes.map((node) => node.number));
  const candidateEdges = [];
  for (const candidate of evidenceByEdge.values()) {
    const edge = { issue: candidate.issue, blockedBy: candidate.blockedBy };
    if (issueNumbers.has(edge.issue) && issueNumbers.has(edge.blockedBy)) {
      candidateEdges.push(edge);
    } else {
      findings.push({ issue: candidate.origin, line: candidate.source, reason: 'dependency_dangling_candidate', edge });
    }
  }
  const additions = preflightBlockedByEdges(graph, candidateEdges);
  const digest = dependencyGraphDigest(graph);
  const additionsDigest = dependencyAdditionsDigest(additions);
  return {
    id: `issue-dependencies:${digest}:${additionsDigest}:${encodeDependencyEdges(additions)}`,
    kind: 'issue-dependencies',
    actionable: additions.length > 0,
    description: 'Reconcile legacy dependency evidence to official GitHub blocked-by edges.',
    digest,
    additionsDigest,
    issueCount: issues.length,
    additions: additions.map((edge) => ({ ...edge, source: evidenceByEdge.get(`${edge.issue}:${edge.blockedBy}`).source })),
    findings,
  };
}

export function applyIssueDependencyUpgrade(item, { cwd = process.cwd(), run = defaultRun } = {}) {
  const live = detectIssueDependencyUpgrade({ cwd, run });
  if (live.digest !== item.digest || live.additionsDigest !== item.additionsDigest) {
    const client = createIssueDependencyClient({ cwd, run });
    const graph = readDependencyGraph(client, item.additions.flatMap((edge) => [edge.issue, edge.blockedBy]));
    const remaining = preflightBlockedByEdges(graph, item.additions);
    if (remaining.length === 0) {
      return { id: item.id, status: 'applied', applied: [], alreadyPresent: item.additions };
    }
    const error = new Error('Official dependency graph changed after plan approval');
    error.reasonCode = 'dependency_plan_stale';
    throw error;
  }
  const client = createIssueDependencyClient({ cwd, run });
  const graph = readDependencyGraph(client, item.additions.flatMap((edge) => [edge.issue, edge.blockedBy]));
  const additions = preflightBlockedByEdges(graph, item.additions);
  const applied = applyBlockedByEdges(client, additions);
  return { id: item.id, status: 'applied', applied };
}

function detectCurrentSteeringManifestRepair(root, manifestPath) {
  const manifest = JSON.parse(safeRead(manifestPath));
  if (!Array.isArray(manifest?.snippets)
    || !manifest.snippets.some((snippet) => snippet && typeof snippet === 'object' && Object.hasOwn(snippet, 'byteBound'))) {
    return null;
  }
  const snippets = manifest.snippets.map((snippet) => {
    if (!snippet || typeof snippet !== 'object' || Array.isArray(snippet)) {
      return canonicalSnippetRecord(snippet);
    }
    const candidate = { ...snippet };
    delete candidate.byteBound;
    return canonicalSnippetRecord(candidate);
  });
  const sourceDigest = steeringSourceDigest(root);
  const repairedManifest = { ...manifest, snippets };
  const plan = {
    schemaVersion: 1,
    mode: 'update',
    sourceDigest,
    actions: [{
      op: 'write',
      path: 'steering/manifest.json',
      content: `${JSON.stringify(repairedManifest, null, 2)}\n`,
    }],
  };
  return {
    id: `steering-runtime:${sourceDigest}`,
    kind: 'steering-runtime',
    description: 'Remove obsolete byteBound fields from the current steering manifest.',
    actionable: true,
    plan,
  };
}

function detectSteeringRuntime(root) {
  const legacy = ['product', 'tech', 'structure']
    .map((role) => ({ role, path: path.join(root, 'steering', `${role}.md`) }))
    .filter(({ path: target }) => isFile(target));
  const manifest = path.join(root, 'steering', 'manifest.json');
  if (legacy.length === 0 && isFile(manifest)) {
    return detectCurrentSteeringManifestRepair(root, manifest);
  }
  if (legacy.length === 0) return null;
  const consumersByRole = {
    product: ['sdlc-draft-issue', 'sdlc-write-spec'],
    tech: ['sdlc-write-spec', 'worker:implement', 'worker:verify'],
    structure: ['sdlc-write-spec', 'worker:implement', 'worker:verify'],
  };
  const snippets = legacy.map(({ role, path: source }) => ({
    id: `project.${role}`,
    path: `steering/snippets/project-${role}.md`,
    consumers: consumersByRole[role],
    slot: 'body',
    order: 500,
    content: safeRead(source) || '',
  }));
  const existingManifest = isFile(manifest) ? JSON.parse(safeRead(manifest)) : null;
  const existingSnippets = (existingManifest?.snippets ?? []).map(canonicalSnippetRecord);
  const migratedIds = new Set(snippets.map(({ id }) => id));
  const plan = createInitializePlan(root, {
    snippets,
    validations: existingManifest?.validations ?? [],
  });
  const manifestAction = plan.actions.find(({ path: target }) => target === 'steering/manifest.json');
  const nextManifest = JSON.parse(manifestAction.content);
  nextManifest.snippets = [
    ...existingSnippets.filter(({ id }) => !migratedIds.has(id)),
    ...nextManifest.snippets,
  ];
  nextManifest.extensions = existingManifest?.extensions ?? [];
  // Optional project settings (worktree commands, changelog fragments, full-green actions) survive the rewrite.
  for (const key of OPTIONAL_TOP_KEYS) {
    if (existingManifest && Object.hasOwn(existingManifest, key)) nextManifest[key] = existingManifest[key];
  }
  manifestAction.content = `${JSON.stringify(nextManifest, null, 2)}\n`;
  plan.mode = existingManifest ? 'update' : 'migrate';
  plan.actions.push(...legacy.map(({ role }) => ({ op: 'delete', path: `steering/${role}.md` })));
  return {
    id: `steering-runtime:${plan.sourceDigest}`,
    kind: 'steering-runtime',
    description: 'Migrate legacy steering Markdown into the managed runtime and registered project snippets.',
    actionable: true,
    plan,
  };
}

function applySteeringRuntime(root, item) {
  const temporary = path.join(root, RUNTIME_DIR, 'plans', `steering-plan-${process.pid}.json`);
  ensureDir(path.dirname(temporary));
  fs.writeFileSync(temporary, `${JSON.stringify(item.plan, null, 2)}\n`);
  try {
    const result = spawnSync(process.execPath, [path.join(path.dirname(fileURLToPath(import.meta.url)), 'sdlc-steering.mjs'), 'apply', '--project', root, '--plan', temporary], {
      cwd: root,
      encoding: 'utf8',
      shell: false,
    });
    if (result.error || result.status !== 0) {
      let reported = null;
      try { reported = JSON.parse(result.stdout); } catch { /* non-JSON failure output */ }
      const error = new Error(result.error?.message || reported?.message || result.stdout || result.stderr || 'steering apply failed');
      error.reasonCode = reported?.reasonCode ?? 'steering_apply_failed';
      throw error;
    }
    return { id: item.id, status: 'applied', result: JSON.parse(result.stdout) };
  } finally {
    fs.rmSync(temporary, { force: true });
  }
}

function recoverPublicationFileDeclaration(value) {
  const tokens = [];
  const tokenPattern = /`([^`]*)`(?:\s*(\([^()`]*\)))?/g;
  let cursor = 0;
  let match;
  while ((match = tokenPattern.exec(value)) !== null) {
    const between = value.slice(cursor, match.index);
    if (tokens.length > 0) {
      if (!/^\s*[,;]\s*$/.test(between)) return null;
    } else if (
      /[`()]/.test(between)
      || /\b(?:and|or)\b/i.test(between)
      || /[A-Za-z0-9_-][/.][A-Za-z0-9_*?[/-]/.test(between)
    ) return null;
    const quoted = `\`${match[1]}\``;
    try {
      if (publicationFileEntries(quoted).length !== 1) return null;
      publicationFileEntries(`${quoted}${match[2] ? ` ${match[2]}` : ''}`);
    } catch {
      return null;
    }
    tokens.push(`${quoted}${match[2] ? ` ${match[2]}` : ''}`);
    cursor = tokenPattern.lastIndex;
  }
  const suffix = value.slice(cursor);
  if (!tokens.length || /[`()]/.test(suffix) || /\b(?:and|or)\b/i.test(suffix)
    || /[A-Za-z0-9_-][/.][A-Za-z0-9_*?[/-]/.test(suffix)) return null;
  return tokens.join(', ');
}

const PUBLICATION_TASK_HEADING = /^#{2,3}[ \t]+(T0*[1-9]\d*):/;

function publicationTaskVisibility(sourceLines) {
  const taskIds = new Set();
  const parserLines = [...sourceLines];
  const visibleHeadings = new Set();
  visitVisiblePublicationMarkdownLines(sourceLines, (index, line) => {
    const taskId = PUBLICATION_TASK_HEADING.exec(line)?.[1];
    if (!taskId) return;
    taskIds.add(taskId);
    visibleHeadings.add(index);
  });
  for (const [index, sourceLine] of sourceLines.entries()) {
    if (!visibleHeadings.has(index) && PUBLICATION_TASK_HEADING.test(sourceLine)) {
      parserLines[index] = '';
    }
  }
  return { parserLines, taskIds };
}



function recoverTaskPublicationDeclarations(sourceLines, relativePath, taskId) {
  const candidateLines = [...sourceLines];
  const rewrites = [];
  for (let attempt = 0; attempt < sourceLines.length; attempt += 1) {
    try {
      parseDeliveryTaskFileLines(candidateLines.join('\n'), {
        spec: relativePath,
        taskIds: [taskId],
      });
      return { rewrites, findings: [] };
    } catch (error) {
      if (error?.reasonCode !== 'publication_scope_unproven' || error.taskId !== taskId) throw error;
      const lineIndex = error.line - 1;
      const line = candidateLines[lineIndex];
      const nearMiss = /^(\*\*Files\*\*:\s*)(.*)$/.exec(line);
      const canonical = /^(\*\*File\(s\)\*\*:\s*)(.*)$/.exec(line);
      let recovered = null;
      let prefix = null;
      let labelOnlyForOpaqueBytes = false;
      const findings = error.entry == null ? [] : [{
        line: error.line,
        entry: error.entry,
        ...(error.entry !== line.trim() ? { rawEntry: line.trim() } : {}),
        taskId,
      }];
      if (nearMiss) {
        if (error.entry !== line.trim()) return { rewrites: [], findings };
        prefix = nearMiss[1].replace('Files', 'File(s)');
        if (/[^\x00-\x7f]/.test(nearMiss[2])) {
          const asciiPayload = nearMiss[2].replace(/[^\x00-\x7f]+/g, '');
          try {
            publicationFileEntries(asciiPayload);
            recovered = nearMiss[2];
            labelOnlyForOpaqueBytes = true;
          } catch {
            return { rewrites: [], findings };
          }
        } else {
          try {
            publicationFileEntries(nearMiss[2]);
            recovered = nearMiss[2];
          } catch {
            recovered = recoverPublicationFileDeclaration(nearMiss[2]);
          }
        }
      } else if (canonical && error.entry === canonical[2].trim()) {
        if (/[^\x00-\x7f]/.test(line)) return { rewrites: [], findings };
        prefix = canonical[1];
        recovered = recoverPublicationFileDeclaration(canonical[2]);
      }
      if (recovered === null) return { rewrites: [], findings };
      const after = `${prefix}${recovered}`;
      if (after === line) return { rewrites: [], findings };
      rewrites.push({
        line: error.line,
        entry: nearMiss?.[2] ?? canonical[2],
        before: line,
        after,
      });
      if (labelOnlyForOpaqueBytes) return { rewrites, findings };
      candidateLines[lineIndex] = after;
    }
  }
  return { rewrites: [], findings: [] };
}

function publicationFilesUpgrade(specDirs) {
  const packages = [];
  for (const specDir of specDirs) {
    if (!/^[1-9]\d*-[a-z0-9-]+$/.test(specDir.name)) continue;
    const relativePath = `${specDir.rel}/tasks.md`;
    const sourceBytes = specDir.sources?.get(relativePath);
    if (sourceBytes == null) {
      throw publicationContractError(
        'publication_spec_entry_invalid',
        `Descriptor-bound publication source is missing: ${relativePath}`,
      );
    }
    // Latin-1 is a reversible byte view. The publication grammar is ASCII, so
    // parsing and rewriting this view cannot normalize unrelated invalid UTF-8.
    const source = sourceBytes.toString('latin1');
    const segments = publicationLineSegments(source);
    const sourceLines = segments.map(({ content }) => content);
    const visibility = publicationTaskVisibility(sourceLines);
    const rewrites = [];
    const findings = [];
    for (const taskId of visibility.taskIds) {
      const recovered = recoverTaskPublicationDeclarations(
        visibility.parserLines,
        relativePath,
        taskId,
      );
      rewrites.push(...recovered.rewrites);
      findings.push(...recovered.findings);
    }
    if (rewrites.length || findings.length) {
      const projectedPaths = [...new Set(
        (specDir.projectedRels ?? (specDir.projectedRel ? [specDir.projectedRel] : []))
          .filter((projectedRel) => projectedRel !== specDir.rel)
          .map((projectedRel) => `${projectedRel}/tasks.md`),
      )];
      packages.push({
        path: relativePath,
        ...(projectedPaths.length === 1 ? { projectedPath: projectedPaths[0] } : {}),
        ...(projectedPaths.length > 1 ? { projectedPaths } : {}),
        sourceDigest: createHash('sha256').update(sourceBytes).digest('hex'),
        rewrites,
        findings,
      });
    }
  }
  if (!packages.length) return null;
  const digest = createHash('sha256').update(JSON.stringify(packages)).digest('hex');
  return {
    id: `publication-files:${digest}`,
    kind: 'publication-files',
    description: 'Canonicalize recoverable delivery-task File(s) declarations; preserve unsafe declarations as findings.',
    actionable: packages.some(({ rewrites }) => rewrites.length > 0),
    packages,
  };
}

function publicationLineSegments(source) {
  const segments = [];
  let start = 0;
  for (let index = 0; index < source.length; index += 1) {
    if (source[index] !== '\r' && source[index] !== '\n') continue;
    const width = source[index] === '\r' && source[index + 1] === '\n' ? 2 : 1;
    segments.push({ content: source.slice(start, index), ending: source.slice(index, index + width) });
    index += width - 1;
    start = index + 1;
  }
  segments.push({ content: source.slice(start), ending: '' });
  return segments;
}

export function provePublicationLabelRepair({ beforeBytes, currentBytes, tasksPath } = {}) {
  if (!Buffer.isBuffer(beforeBytes) || !Buffer.isBuffer(currentBytes)
    || typeof tasksPath !== 'string') {
    throw publicationContractError(
      'publication_repair_unproven',
      'Publication repair proof requires before/current Buffers and one task path',
    );
  }
  const match = /^specs\/([1-9]\d*-[a-z0-9-]+)\/tasks\.md$/.exec(tasksPath);
  if (!match) {
    throw publicationContractError(
      'publication_repair_unproven',
      'Publication repair proof requires one canonical issue task path',
    );
  }
  const selected = (bytes) => publicationFilesUpgrade([{
    name: match[1],
    rel: `specs/${match[1]}`,
    sources: new Map([[tasksPath, bytes]]),
  }]);
  const detected = selected(beforeBytes);
  const publication = detected?.packages?.find(({ path }) => path === tasksPath);
  if (!publication || publication.findings.length > 0 || publication.rewrites.length === 0) {
    throw publicationContractError(
      'publication_repair_unproven',
      'Run-head task bytes are not a supported publication-label repair',
    );
  }
  const source = beforeBytes.toString('latin1');
  const segments = publicationLineSegments(source);
  const byLine = new Map();
  for (const rewrite of publication.rewrites) {
    const nearMiss = /^(\*\*Files\*\*:\s*)(.*)$/.exec(rewrite.before);
    if (!nearMiss
      || rewrite.after !== `${nearMiss[1].replace('Files', 'File(s)')}${nearMiss[2]}`
      || byLine.has(rewrite.line)) {
      throw publicationContractError(
        'publication_repair_unproven',
        'Publication repair changed more than the canonical label token',
      );
    }
    byLine.set(rewrite.line, rewrite);
  }
  for (const [line, rewrite] of byLine) {
    const segment = segments[line - 1];
    if (!segment || segment.content !== rewrite.before) {
      throw publicationContractError(
        'publication_repair_unproven',
        'Publication repair line evidence does not match run-head bytes',
      );
    }
    segment.content = rewrite.after;
  }
  const projected = Buffer.from(
    segments.map(({ content, ending }) => `${content}${ending}`).join(''),
    'latin1',
  );
  if (!projected.equals(currentBytes) || selected(currentBytes) !== null) {
    throw publicationContractError(
      'publication_repair_unproven',
      'Current task bytes are not the exact converged publication-label repair',
    );
  }
  return {
    tasksPath,
    rewriteCount: publication.rewrites.length,
    beforeDigest: createHash('sha256').update(beforeBytes).digest('hex'),
    currentDigest: createHash('sha256').update(currentBytes).digest('hex'),
  };
}

function legacyPublicationFilesUpgrade(root, specDirs) {
  const sourced = [];
  for (const specDir of specDirs) {
    if (!/^[1-9]\d*-[a-z0-9-]+$/.test(specDir.name)) continue;
    const relativePath = `${specDir.rel}/tasks.md`;
    const sourceBytes = safeReadBuffer(path.join(root, relativePath));
    if (sourceBytes == null) continue;
    sourced.push({
      ...specDir,
      sources: new Map([[relativePath, sourceBytes]]),
    });
  }
  return publicationFilesUpgrade(sourced);
}

function publicationUpgradeSpecDirs(root, specDirs, upgradeItems) {
  const candidates = new Map(
    specDirs
      .filter(({ name }) => /^[1-9]\d*-[a-z0-9-]+$/.test(name))
      .map((specDir) => [specDir.rel, specDir]),
  );
  for (const item of upgradeItems) {
    if (!item.actionable || !item.from) continue;
    let projectedRels = [];
    if (['directory-rename', 'epic-flatten'].includes(item.kind) && item.to) {
      projectedRels = [item.to];
    } else if (item.kind === 'cumulative-split') {
      projectedRels = (item.issueNumbers ?? []).map((issue) => `specs/${issue}-${item.slug}`);
    }
    projectedRels = projectedRels.filter((projectedRel) => (
      /^specs\/[1-9]\d*-[a-z0-9-]+$/.test(projectedRel)
    ));
    if (!projectedRels.length) continue;
    const existing = candidates.get(item.from);
    candidates.set(item.from, {
      name: path.basename(projectedRels[0]),
      full: path.join(root, item.from),
      rel: item.from,
      projectedRels: [...new Set([...(existing?.projectedRels ?? []), ...projectedRels])],
    });
  }
  return [...candidates.values()];
}

function durableCreateFile(target, bytes, mode = 0o600) {
  const flags = fs.constants.O_WRONLY
    | fs.constants.O_CREAT
    | fs.constants.O_EXCL
    | (fs.constants.O_NOFOLLOW ?? 0);
  const descriptor = fs.openSync(target, flags, mode);
  try {
    const stat = publicationFstat(descriptor);
    if (!stat.isFile()) throw new Error(`Publication artifact is not a regular file: ${target}`);
    fs.writeFileSync(descriptor, bytes);
    fs.fchmodSync(descriptor, mode);
    fs.fsyncSync(descriptor);
    return publicationFileIdentity(publicationFstat(descriptor));
  } finally {
    fs.closeSync(descriptor);
  }
}

function withPublicationMutationLock(root, action) {
  const lockPath = path.join(root, '.nmg-sdlc-publication.lock');
  const token = randomUUID();
  const ownerBytes = Buffer.from(`${JSON.stringify({ token, pid: process.pid })}\n`);
  const flags = fs.constants.O_WRONLY
    | fs.constants.O_CREAT
    | fs.constants.O_EXCL
    | (fs.constants.O_NOFOLLOW ?? 0);
  let descriptor;
  let lockIdentity;
  const matchesOwnedLock = () => {
    if (!lockIdentity) return false;
    const before = publicationLstatOrNull(lockPath);
    if (!samePublicationFileIdentity(before, lockIdentity)) return false;
    let current;
    try {
      current = fs.openSync(lockPath, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
      const opened = publicationFstat(current);
      if (!samePublicationFileIdentity(opened, lockIdentity)) return false;
      const currentBytes = fs.readFileSync(current);
      const after = publicationLstatOrNull(lockPath);
      return currentBytes.equals(ownerBytes) && samePublicationFileIdentity(after, lockIdentity);
    } catch {
      return false;
    } finally {
      if (current !== undefined) fs.closeSync(current);
    }
  };
  try {
    descriptor = fs.openSync(lockPath, flags, 0o600);
    lockIdentity = publicationFileIdentity(publicationFstat(descriptor));
    fs.writeFileSync(descriptor, ownerBytes);
    fs.fchmodSync(descriptor, 0o600);
    fs.fsyncSync(descriptor);
    lockIdentity = publicationFileIdentity(publicationFstat(descriptor));
  } catch (error) {
    if (descriptor !== undefined) {
      try {
        lockIdentity = publicationFileIdentity(publicationFstat(descriptor));
      } catch {
        // Preserve the last proven identity.
      }
      fs.closeSync(descriptor);
      descriptor = undefined;
      if (matchesOwnedLock()) {
        try {
          fs.unlinkSync(lockPath);
        } catch (cleanupError) {
          const failure = publicationContractError(
            'publication_lock_setup_failed',
            `Publication lock setup failed and exact owned lock cleanup failed: ${cleanupError.message}`,
          );
          failure.state = 'lock_setup_failed';
          failure.applied = false;
          failure.transactionId = token;
          failure.primaryError = String(error.message ?? error);
          failure.retainPublicationLock = true;
          throw failure;
        }
      } else {
        const failure = publicationContractError(
          'publication_lock_setup_failed',
          `Publication lock owner write failed and exact ownership is unproven: ${error.message}`,
        );
        failure.state = 'lock_setup_failed';
        failure.applied = false;
        failure.transactionId = token;
        failure.retainPublicationLock = true;
        throw failure;
      }
    }
    if (error?.code === 'EEXIST') {
      throw publicationContractError(
        'publication_mutation_locked',
        'Another publication mutation owns the project lock',
      );
    }
    throw error;
  } finally {
    if (descriptor !== undefined) fs.closeSync(descriptor);
  }

  const ownsLock = matchesOwnedLock;
  const cleanupFailure = (applied, primaryError, error) => {
    const failure = publicationContractError(
      'publication_files_cleanup_failed',
      `${applied ? 'Publication changes were applied, but' : 'Publication changes were not applied and'} lock cleanup failed: ${error.message}`,
    );
    failure.state = applied ? 'applied_cleanup_failed' : 'cleanup_failed';
    failure.applied = applied;
    failure.transactionId = token;
    failure.primaryError = primaryError ? String(primaryError.message ?? primaryError) : null;
    failure.cleanupError = String(error.message ?? error);
    failure.retainPublicationLock = true;
    return failure;
  };

  let outcome;
  let primaryError = null;
  try {
    outcome = action({ token, matchesOwnedLock });
  } catch (error) {
    if (error?.retainPublicationLock) throw error;
    primaryError = error;
  }

  try {
    if (!ownsLock()) throw new Error('Publication lock ownership changed before cleanup');
    fs.unlinkSync(lockPath);
  } catch (error) {
    throw cleanupFailure(Boolean(outcome?.applied || primaryError?.applied), primaryError, error);
  }
  if (primaryError) throw primaryError;
  return outcome;
}
function splitPublicationBufferSegments(source) {
  return publicationLineSegments(source.toString('latin1')).map(({ content, ending }) => ({
    content: Buffer.from(content, 'latin1'),
    ending: Buffer.from(ending, 'latin1'),
  }));
}

function applyPublicationBufferRewrite(segment, rewrite) {
  const { content, ending } = segment;
  const before = Buffer.from(rewrite.before, 'latin1');
  const after = Buffer.from(rewrite.after, 'latin1');
  if (!content.equals(before)) {
    throw publicationContractError(
      'publication_files_plan_stale',
      'Publication File(s) changed after plan approval',
    );
  }

  let prefixLength = 0;
  while (
    prefixLength < before.length
    && prefixLength < after.length
    && before[prefixLength] === after[prefixLength]
  ) prefixLength += 1;
  let suffixLength = 0;
  while (
    suffixLength < before.length - prefixLength
    && suffixLength < after.length - prefixLength
    && before[before.length - 1 - suffixLength] === after[after.length - 1 - suffixLength]
  ) suffixLength += 1;
  const beforeSpan = before.subarray(prefixLength, before.length - suffixLength);
  const afterSpan = after.subarray(prefixLength, after.length - suffixLength);
  if ([...beforeSpan, ...afterSpan].some((byte) => byte > 0x7f)) {
    throw publicationContractError(
      'publication_files_span_ambiguous',
      'Publication rewrite cannot map an exact ASCII byte span',
    );
  }
  return {
    content: Buffer.concat([
      content.subarray(0, prefixLength),
      afterSpan,
      content.subarray(content.length - suffixLength),
    ]),
    ending,
  };
}

function readPublicationTargetSnapshot(target, { expectedIdentity, expectedBytes, expectedDigest } = {}) {
  const before = publicationLstatOrNull(target);
  if (!before?.isFile() || before.isSymbolicLink()) {
    throw publicationContractError(
      'publication_files_plan_stale',
      'Publication File(s) changed after plan approval',
    );
  }
  let descriptor;
  try {
    descriptor = fs.openSync(target, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
    const opened = publicationFstat(descriptor);
    const beforeIdentity = publicationFileIdentity(before);
    if (
      !samePublicationFileIdentity(opened, beforeIdentity)
      || (expectedIdentity && !samePublicationFileIdentity(opened, expectedIdentity))
    ) {
      throw publicationContractError(
        'publication_files_plan_stale',
        'Publication File(s) changed after plan approval',
      );
    }
    const source = fs.readFileSync(descriptor);
    const after = publicationLstatOrNull(target);
    if (
      !samePublicationFileIdentity(after, beforeIdentity)
      || (expectedBytes && !source.equals(expectedBytes))
      || (expectedDigest && createHash('sha256').update(source).digest('hex') !== expectedDigest)
    ) {
      throw publicationContractError(
        'publication_files_plan_stale',
        'Publication File(s) changed after plan approval',
      );
    }
    return {
      source,
      mode: Number(opened.mode),
      identity: publicationFileIdentity(opened),
    };
  } catch (error) {
    if (error?.reasonCode === 'publication_files_plan_stale') throw error;
    throw publicationContractError(
      'publication_files_plan_stale',
      `Publication File(s) could not be validated: ${error.message}`,
    );
  } finally {
    if (descriptor !== undefined) fs.closeSync(descriptor);
  }
}


function publicationOutputSnapshot(root, plan) {
  const target = path.join(root, plan.path);
  const snapshot = readPublicationTargetSnapshot(target, {
    expectedIdentity: plan.targetIdentity,
    expectedDigest: plan.sourceDigest,
  });
  const source = snapshot.source;
  const lines = splitPublicationBufferSegments(source);
  for (const rewrite of plan.rewrites) {
    const index = rewrite.line - 1;
    if (!lines[index]) {
      throw publicationContractError(
        'publication_files_plan_stale',
        'Publication File(s) changed after plan approval',
      );
    }
    lines[index] = applyPublicationBufferRewrite(lines[index], rewrite);
  }
  return {
    target,
    source,
    output: Buffer.concat(lines.flatMap(({ content, ending }) => [content, ending])),
    mode: snapshot.mode,
    identity: snapshot.identity,
  };
}

function applyPublicationFiles(root, item) {
  const plans = item.packages.filter(({ rewrites }) => rewrites.length > 0);
  for (const plan of plans) {
    const output = publicationOutputSnapshot(root, plan);
    fs.writeFileSync(output.target, output.output, { mode: output.mode });
    fs.chmodSync(output.target, output.mode);
  }
  return {
    id: item.id,
    status: 'applied',
    packages: item.packages.map(({ path: packagePath }) => packagePath),
  };
}

function applySinglePublicationFile(root, item, { revalidate } = {}) {
  const plans = item.packages.filter(({ rewrites }) => rewrites.length > 0);
  if (plans.length !== 1) {
    throw publicationContractError(
      'publication_files_plan_stale',
      'Single-package publication apply requires exactly one actionable tasks file',
    );
  }
  return withPublicationMutationLock(root, ({ token, matchesOwnedLock }) => {
    const output = publicationOutputSnapshot(root, plans[0]);
    const stagedPath = path.join(root, `.nmg-sdlc-publication.${token}.staged`);
    let stagedIdentity;
    try {
      stagedIdentity = durableCreateFile(stagedPath, output.output, output.mode);
      revalidate?.();
      readPublicationTargetSnapshot(output.target, {
        expectedIdentity: output.identity,
        expectedBytes: output.source,
      });
      try {
        readPublicationTargetSnapshot(stagedPath, {
          expectedIdentity: stagedIdentity,
          expectedBytes: output.output,
        });
      } catch (error) {
        error.state = 'plan_stale';
        error.applied = false;
        error.stagedPath = stagedPath;
        error.transactionId = token;
        error.retainPublicationLock = true;
        throw error;
      }
      if (!matchesOwnedLock()) {
        const failure = publicationContractError(
          'publication_files_plan_stale',
          'Publication lock ownership changed immediately before commit',
        );
        failure.state = 'plan_stale';
        failure.applied = false;
        failure.stagedPath = stagedPath;
        failure.transactionId = token;
        failure.retainPublicationLock = true;
        throw failure;
      }
      try {
        fs.renameSync(stagedPath, output.target);
      } catch (error) {
        const failure = publicationContractError(
          'publication_files_commit_failed',
          `Publication rename failed before mutation: ${error.message}`,
        );
        failure.state = 'commit_failed';
        failure.applied = false;
        throw failure;
      }
      return {
        id: item.id,
        status: 'applied',
        applied: true,
        packages: [plans[0].path],
      };
    } catch (error) {
      if (error?.retainPublicationLock) throw error;
      const stagedStat = publicationLstatOrNull(stagedPath);
      if (stagedStat) {
        if (!samePublicationFileIdentity(stagedStat, stagedIdentity)) {
          const failure = publicationContractError(
            'publication_files_cleanup_failed',
            'Publication staged artifact ownership changed before cleanup',
          );
          failure.state = 'cleanup_failed';
          failure.applied = false;
          failure.stagedPath = stagedPath;
          failure.transactionId = token;
          failure.retainPublicationLock = true;
          throw failure;
        }
        try {
          fs.unlinkSync(stagedPath);
        } catch (cleanupFailure) {
          const failure = publicationContractError(
            'publication_files_cleanup_failed',
            `Publication staged artifact cleanup failed: ${cleanupFailure.message}`,
          );
          failure.state = 'cleanup_failed';
          failure.applied = false;
          failure.stagedPath = stagedPath;
          failure.transactionId = token;
          failure.primaryError = String(error.message ?? error);
          failure.retainPublicationLock = true;
          throw failure;
        }
      }
      throw error;
    }
  });
}

function detectPublicationUpgrade(root, { specDirs } = {}) {
  const validated = validatePublicationSpecDirs(root, specDirs);
  const detected = publicationFilesUpgrade(validated.selected);
  const selections = validated.selected.map(({ rel, files, directories }) => ({
    path: rel,
    files,
    directories,
  }));
  const selectedInventory = selections
    .flatMap(({ files }) => files)
    .sort((left, right) => comparePublicationPaths(left.path, right.path));
  const selectedDirectories = selections
    .flatMap(({ directories }) => directories)
    .sort((left, right) => comparePublicationPaths(left.path, right.path));
  const selectedFiles = new Map(selectedInventory.map((file) => [file.path, file]));
  const packages = (detected?.packages ?? []).map((plan) => {
    const targetIdentity = selectedFiles.get(plan.path)?.identity;
    if (!targetIdentity) {
      throw publicationContractError(
        'publication_files_plan_stale',
        `Selected publication target identity is missing: ${plan.path}`,
      );
    }
    return { ...plan, targetIdentity };
  });
  const selection = selections[0];
  const authority = {
    schemaVersion: 1,
    mode: 'publication-only',
    root: validated.root,
    specDir: selection.path,
    inventory: selectedInventory,
    directories: selectedDirectories,
    package: packages[0] ?? null,
  };
  const digest = createHash('sha256').update(JSON.stringify(authority)).digest('hex');
  const item = {
    id: `publication-files:${digest}`,
    kind: 'publication-files',
    description: 'Canonicalize recoverable delivery-task File(s) declarations only in one explicitly selected spec package.',
    actionable: packages.some(({ rewrites }) => rewrites.length > 0),
    packages,
  };
  return {
    schemaVersion: 1,
    mode: 'publication-only',
    root: validated.root,
    specDirs: [authority.specDir],
    selections,
    selectedInventory,
    selectedDirectories,
    writeCount: packages.reduce((count, plan) => count + plan.rewrites.length, 0),
    findingCount: packages.reduce((count, plan) => count + plan.findings.length, 0),
    item,
    items: [item],
  };
}

function applyPublicationUpgrade(root, approvedItemId, { specDirs } = {}) {
  if (
    typeof approvedItemId !== 'string'
    || !/^publication-files:[0-9a-f]{64}$/.test(approvedItemId)
  ) {
    throw publicationContractError(
      'publication_files_approval_invalid',
      'Publication-only apply requires one publication-files:<sha256> approval id',
    );
  }
  const report = detectPublicationUpgrade(root, { specDirs });
  if (report.item.id !== approvedItemId) {
    throw publicationContractError(
      'publication_files_plan_stale',
      'Selected publication report changed after plan approval',
    );
  }
  const result = report.writeCount === 0
    ? { id: approvedItemId, status: 'already-current', packages: [] }
    : applySinglePublicationFile(report.root, report.item, {
      revalidate: () => {
        let finalReport;
        try {
          finalReport = detectPublicationUpgrade(report.root, { specDirs: report.specDirs });
        } catch (error) {
          throw publicationContractError(
            'publication_files_plan_stale',
            `Selected publication target became invalid before commit: ${error.reasonCode ?? error.message}`,
          );
        }
        if (
          finalReport.item.id !== approvedItemId
          || JSON.stringify(finalReport.selectedDirectories) !== JSON.stringify(report.selectedDirectories)
        ) {
          throw publicationContractError(
            'publication_files_plan_stale',
            'Selected publication package inventory or identity changed before commit',
          );
        }
      },
    });
  const postDetect = detectPublicationUpgrade(report.root, { specDirs: report.specDirs });
  return {
    schemaVersion: 1,
    mode: 'publication-only',
    root: report.root,
    specDirs: report.specDirs,
    applied: result.status === 'applied' ? [result] : [],
    results: [result],
    postDetect,
  };
}


const CHANGELOG_CREATE_CONTENT = '# Changelog\n\n## [Unreleased]\n';

function detectChangelogCreate(root) {
  const version = lstatOrNull(path.join(root, 'VERSION'));
  if (!version?.isFile() || version.isSymbolicLink()) return null;
  if (lstatOrNull(path.join(root, 'CHANGELOG.md'))) return null;
  return {
    id: 'changelog-create',
    kind: 'changelog-create',
    description: 'Create CHANGELOG.md with a ## [Unreleased] section for version preparation.',
    rel: 'CHANGELOG.md',
    actionable: true,
  };
}

function applyChangelogCreate(root, item) {
  const version = lstatOrNull(path.join(root, 'VERSION'));
  if (!version?.isFile() || version.isSymbolicLink()) return { id: item.id, status: 'skipped:missing' };
  const target = path.join(root, 'CHANGELOG.md');
  if (lstatOrNull(target)) return { id: item.id, status: 'already-current' };
  try {
    fs.writeFileSync(target, CHANGELOG_CREATE_CONTENT, { flag: 'wx' });
    return { id: item.id, status: 'applied', created: ['CHANGELOG.md'] };
  } catch (e) {
    if (e.code === 'EEXIST') return { id: item.id, status: 'already-current' };
    return { id: item.id, status: `failed:${e.message}` };
  }
}

// Absent, or valid but missing keys: create or complete steering/sdlc-models.json. A complete or invalid file yields no item.
function detectSdlcModels(root) {
  const target = path.join(root, STAGE_MODELS_PATH);
  const stat = lstatOrNull(target);
  if (!stat) {
    return {
      id: 'sdlc-models',
      kind: 'sdlc-models',
      description: `Create ${STAGE_MODELS_PATH} with the plugin default execute stage models and efforts.`,
      rel: STAGE_MODELS_PATH,
      actionable: true,
      action: 'create',
      missingKeys: [],
    };
  }
  if (!stat.isFile() || stat.isSymbolicLink()) return null;
  let missingKeys;
  try {
    ({ missing: missingKeys } = validateStageModels(JSON.parse(fs.readFileSync(target, 'utf8'))));
  } catch {
    return null;
  }
  if (!missingKeys.length) return null;
  return {
    id: 'sdlc-models',
    kind: 'sdlc-models',
    description: `Complete ${STAGE_MODELS_PATH} with plugin default values for missing keys: ${missingKeys.join(', ')}. Existing project values are kept.`,
    rel: STAGE_MODELS_PATH,
    actionable: true,
    action: 'complete',
    missingKeys,
  };
}

// A valid file whose entries still hold a superseded plugin default: offer to move just those entries to the current
// defaults. Values the project chose itself are never offered, and only an approved item is applied.
function detectSdlcModelsDefaults(root) {
  const target = path.join(root, STAGE_MODELS_PATH);
  const stat = lstatOrNull(target);
  if (!stat || !stat.isFile() || stat.isSymbolicLink()) return null;
  let parsed;
  let entries;
  try {
    parsed = JSON.parse(fs.readFileSync(target, 'utf8'));
    validateStageModels(parsed);
    entries = staleStageDefaults(parsed);
  } catch {
    return null;
  }
  if (!entries.length) return null;
  const changes = entries.map((name) => `${name} from ${parsed[name].model}/${parsed[name].effort} to ${STAGE_MODEL_DEFAULTS[name].model}/${STAGE_MODEL_DEFAULTS[name].effort}`);
  return {
    id: 'sdlc-models-defaults',
    kind: 'sdlc-models-defaults',
    description: `Update ${STAGE_MODELS_PATH} entries that still hold an earlier plugin default to the current defaults: ${changes.join(', ')}. Other values are kept.`,
    rel: STAGE_MODELS_PATH,
    actionable: true,
    action: 'refresh',
    entries,
  };
}

function applySdlcModelsDefaults(root, item) {
  const result = refreshStageModelDefaults(root);
  if (!result.ok) return { id: item.id, status: `failed:${result.message}` };
  if (result.status === 'refreshed') return { id: item.id, status: 'applied', updated: [STAGE_MODELS_PATH], refreshed: result.refreshed };
  return { id: item.id, status: 'already-current' };
}

function applySdlcModels(root, item) {
  const result = completeStageModels(root);
  if (!result.ok) return { id: item.id, status: `failed:${result.message}` };
  if (result.status === 'created') return { id: item.id, status: 'applied', created: [STAGE_MODELS_PATH] };
  if (result.status === 'completed') return { id: item.id, status: 'applied', updated: [STAGE_MODELS_PATH] };
  return { id: item.id, status: 'already-current' };
}

function detectUpgrade(root, { run, includeIssueDependencies = run === defaultRun } = {}) {
  const items = [];
  const rootAbs = path.resolve(root);

  // 1. Packaging (legacy Codex plugin manifest or v3 OMP extension manifest)
  const legacyCodex = hasLegacyCodexPlugin(rootAbs);
  const legacyOmp = hasOmpExtensions(rootAbs);
  if ((legacyCodex || legacyOmp) && !hasClaudeCodePlugin(rootAbs)) {
    items.push({
      id: 'packaging-v4-claude-code-herdr',
      kind: 'packaging',
      description: `Project still references ${legacyCodex ? '.codex-plugin' : 'the v3 Oh My Pi extension manifest (package.json omp.extensions)'}. v4 installs nmg-sdlc as a Claude Code plugin (claude plugin marketplace add + claude plugin install, or claude --plugin-dir for a local checkout) and requires Herdr. Do not write ~/.codex/config.toml.`,
      actionable: true,
    });
  }

  // 2. Legacy layout
  if (hasLegacyLayout(rootAbs)) {
    items.push({
      id: 'legacy-layout-codex',
      kind: 'legacy-layout',
      description: 'Legacy .codex/steering/ and/or .codex/specs/ present. Relocate to root steering/ and specs/ (git mv).',
      actionable: true,
    });
  }
  const steeringRuntime = detectSteeringRuntime(rootAbs);
  if (steeringRuntime) items.push(steeringRuntime);

  // Collect current spec state
  const specDirs = listSpecDirs(rootAbs);
  const hasEpics = hasEpicArtifacts(rootAbs);
  const hasScopes = hasAnyIssueScope(rootAbs);

  // 3+6. Directory renames + frontmatter
  for (const d of specDirs) {
    const req = readSpecFile(d.full, 'requirements.md') || readSpecFile(d.full, 'design.md') || '';
    const primary = extractPrimaryN(req, d.name);
    const slug = deriveSlug(d.name);
    const targetName = primary ? `${primary}-${slug}` : null;
    const targetRel = targetName ? `specs/${targetName}` : null;
    const targetFull = targetName ? path.join(rootAbs, 'specs', targetName) : null;

    const isPrefixed = LEGACY_DIR_PREFIX_RE.test(d.name);
    const alreadyNumSlug = NUM_SLUG_RE.test(d.name);
    const numsInFm = extractIssueNumbersFromContent(req);
    const isPlural = /^\*\*Issues\*\*:/m.test(req);
    const needsNameChange = isPrefixed || (alreadyNumSlug && primary && d.name !== `${primary}-${slug}`);

    if (needsNameChange && primary && targetFull) {
      const collision = isDir(targetFull);
      const originalStatus = (req.match(/^\*\*Status\*\*:\s*(\S+)/m) || [])[1] || 'Draft';
      const newStatus = computeStatusAfter(d.full, originalStatus);
      items.push({
        id: `directory-rename:${d.rel}`,
        kind: 'directory-rename',
        description: `Rename ${d.rel} → ${targetRel} (primaryN from frontmatter${isPlural ? ' plural' : ''}).`,
        from: d.rel,
        to: targetRel,
        primaryN: primary,
        slug,
        collision,
        needsFrontmatter: isPlural || originalStatus === 'Amended',
        newStatus,
        actionable: !collision,
      });
    } else if (alreadyNumSlug && primary && (isPlural || numsInFm.length > 1)) {
      // frontmatter only normalization for already N- dirs
      const originalStatus = (req.match(/^\*\*Status\*\*:\s*(\S+)/m) || [])[1] || 'Draft';
      const newStatus = computeStatusAfter(d.full, originalStatus);
      items.push({
        id: `frontmatter-fix:${d.rel}`,
        kind: 'frontmatter-fix',
        description: `Normalize frontmatter in ${d.rel} to singular **Issue** and current Status.`,
        rel: d.rel,
        primaryN: primary,
        newStatus,
        actionable: true,
      });
    }
  }

  // 4. Cumulative split
  for (const d of specDirs) {
    const req = readSpecFile(d.full, 'requirements.md') || '';
    const nums = extractIssueNumbersFromContent(req);
    const manifest = parseIssueScopeManifest(d.full);
    const isMulti = nums.length > 1 || (manifest && Object.keys(manifest.issues || {}).length > 1);
    if (!isMulti) continue;

    const slug = deriveSlug(d.name);
    const verifiable = !!manifest && !manifest.__invalid;
    const issueKeys = verifiable ? Object.keys(manifest.issues) : nums.map(String);

    const id = `cumulative-split:${d.rel}`;
    items.push({
      id,
      kind: 'cumulative-split',
      description: `Split ${d.rel} (plural ${nums.join(',') || 'via scope'}) into per-issue specs.`,
      from: d.rel,
      slug,
      issueNumbers: issueKeys.map((k) => parseInt(k, 10)),
      verifiable,
      hasManifest: !!manifest,
      actionable: verifiable,
    });
  }

  // 5. Epic flatten
  if (hasEpics || hasScopes) {
    // find children via epic-link or dirs under epic-
    const children = [];
    const specsDir = path.join(rootAbs, 'specs');
    function collectLinks(dir, prefix = '') {
      for (const ent of listDir(dir)) {
        const p = path.join(dir, ent.name);
        const rel = prefix ? `${prefix}/${ent.name}` : ent.name;
        if (ent.isDirectory()) {
          if (ent.name.startsWith('epic-')) {
            // the aggregate itself not child
          }
          collectLinks(p, rel);
        } else if (ent.name === 'epic-link.json') {
          const link = parseEpicLink(path.join(specsDir, rel.replace(/\/epic-link\.json$/, '')));
          if (link && typeof link.childIssue === 'number') {
            const childDir = path.join(specsDir, rel.replace(/\/epic-link\.json$/, ''));
            const childName = path.basename(childDir);
            children.push({
              link,
              childDirFull: childDir,
              childRel: `specs/${path.relative(specsDir, childDir)}`,
              childName,
            });
          }
        }
      }
    }
    collectLinks(specsDir);

    // also direct epic- children that may not have written link yet? but per spec, use links
    for (const c of children) {
      const slug = deriveSlug(c.childName);
      const targetName = `${c.link.childIssue}-${slug}`;
      const targetRel = `specs/${targetName}`;
      const targetFull = path.join(rootAbs, 'specs', targetName);
      const collision = isDir(targetFull);
      const aggregateDir = path.dirname(c.childDirFull); // may be wrong if not sibling; use link
      // find aggregate from link
      const aggRel = c.link.epicSpecPath || '';
      const aggFull = aggRel ? path.join(rootAbs, aggRel) : null;
      const goal = aggFull && isDir(aggFull) ? readAggregateGoal(aggFull) : 'coordination aggregate';
      items.push({
        id: `epic-flatten:${c.childRel}`,
        kind: 'epic-flatten',
        description: `Flatten child ${c.childRel} (epic-link to #${c.link.childIssue}) → ${targetRel}. Remove epic artifacts.`,
        from: c.childRel,
        to: targetRel,
        childN: c.link.childIssue,
        slug,
        collision,
        aggregateRel: aggRel,
        historicalGoal: goal,
        actionable: !collision,
      });
    }

    // also top level epic- dirs that have no links? report as remove-only if no children
    const epicDirs = specDirs.filter((d) => d.name.startsWith('epic-'));
    for (const ed of epicDirs) {
      const hasChildLinkUnder = children.some((c) => c.childRel.startsWith(ed.rel));
      if (!hasChildLinkUnder) {
        items.push({
          id: `epic-remove:${ed.rel}`,
          kind: 'epic-flatten',
          description: `Remove orphan epic aggregate ${ed.rel} (no executable children with links).`,
          from: ed.rel,
          to: null,
          actionable: true,
        });
      }
    }
  }
  const publicationFiles = legacyPublicationFilesUpgrade(
    rootAbs,
    publicationUpgradeSpecDirs(rootAbs, specDirs, items),
  );
  if (publicationFiles) items.push(publicationFiles);


  // 9. Leftover spikes
  for (const adr of listSpikeAdrs(rootAbs)) {
    const targetName = adr.issue ? `${adr.issue}-${adr.slug}` : null;
    const targetRel = targetName ? `specs/${targetName}` : null;
    const collision = Boolean(targetRel && isDir(path.join(rootAbs, targetRel)));
    const existingValid = Boolean(targetRel && isCompleteIssueSpec(path.join(rootAbs, targetRel), adr.issue));
    items.push({
      id: `spike-flatten:${adr.rel}`,
      kind: 'spike-flatten',
      description: adr.issue
        ? `Convert leftover spike ADR ${adr.rel} into ordinary ${targetRel} (Draft) and mark the ADR migrated.`
        : `Leftover spike ADR ${adr.rel} has no parseable issue number; choose a target manually.`,
      from: adr.rel,
      to: targetRel,
      issue: adr.issue,
      slug: adr.slug,
      collision,
      existingValid,
      actionable: Boolean(adr.issue) && (!collision || existingValid),
    });
  }
  for (const rel of leftoverSpikeBundles(rootAbs)) {
    items.push({
      id: `spike-remove:${rel}`,
      kind: 'spike-remove',
      description: `Delete leftover spike bundle ${rel}.`,
      rel,
      actionable: true,
    });
  }
  if (issueFormHasSpike(rootAbs)) {
    items.push({
      id: 'spike-issue-form',
      kind: 'spike-issue-form',
      description: 'Remove Spike from the managed issue form options.',
      rel: '.github/ISSUE_TEMPLATE/nmg-sdlc-ready-issue.yml',
      actionable: true,
    });
  }
  const agentsTxt = safeRead(path.join(rootAbs, 'AGENTS.md')) || '';
  if (/spike/i.test(agentsTxt)) {
    items.push({
      id: 'agents-spike-language',
      kind: 'agents-spike-language',
      description: 'Remove leftover spike language from AGENTS.md.',
      rel: 'AGENTS.md',
      actionable: true,
    });
  }
  if (agentsHasLegacyHostLanguage(agentsTxt)) {
    items.push({
      id: 'agents-v4-host-language',
      kind: 'agents-host-language',
      description: 'Rewrite the managed AGENTS.md `agents/` structure comment from OMP task agents to Claude Code plugin subagents.',
      rel: 'AGENTS.md',
      actionable: true,
    });
  }

  const agentsMove = detectAgentsToClaudeMd(rootAbs);
  if (agentsMove) items.push(agentsMove);

  const dependencyItem = includeIssueDependencies
    ? detectIssueDependencyUpgrade({ cwd: rootAbs, run })
    : null;

  // 7. Repeat-run already current
  const alreadyLinear = specDirs.every((d) => /^\d+-[a-z0-9-]/.test(d.name));
  const fmOk = specDirs.every((d) => {
    const req = readSpecFile(d.full, 'requirements.md') || '';
    const ns = extractIssueNumbersFromContent(req);
    return ns.length === 1 && d.name.startsWith(`${ns[0]}-`);
  });
  if (alreadyLinear && fmOk && !hasEpics && !hasScopes && !hasLeftoverSpikeArtifacts(rootAbs) && !/spike/i.test(agentsTxt) && !dependencyItem?.actionable) {
    items.push({
      id: 'repeat-run-already-current',
      kind: 'already-current',
      description: 'All specs are linear specs/{N}-{slug}/ with singular **Issue** and no epic/scope/spike artifacts.',
      actionable: false,
    });
  }

  // 8. v2 runner cleanup
  for (const rel of V2_CLEANUP_FILES) {
    const p = path.join(rootAbs, rel);
    if (isFile(p) || isDir(p)) {
      items.push({
        id: `v2-cleanup:${rel}`,
        kind: 'v2-cleanup',
        description: `Remove v2 automated runner artifact ${rel}.`,
        rel,
        actionable: true,
      });
    }
  }
  const gi = path.join(rootAbs, '.gitignore');
  if (isFile(gi)) {
    const txt = safeRead(gi) || '';
    const hasManaged = [...V2_GITIGNORE_HEADERS].some((h) => txt.includes(h)) ||
      [...V2_GITIGNORE_ENTRIES].some((e) => txt.includes(e));
    if (hasManaged) {
      items.push({
        id: 'v2-cleanup:gitignore',
        kind: 'v2-cleanup',
        description: 'Clean v2 automated runner entries from .gitignore managed blocks.',
        rel: '.gitignore',
        actionable: true,
      });
    }
  }
  const runtimeState = detectRuntimeStateMigration(rootAbs);
  if (runtimeState) items.push(runtimeState);
  const gitignoreText = isFile(gi) ? safeRead(gi) || '' : '';
  const runtimeIgnore = detectRuntimeIgnore(rootAbs, gitignoreText);
  if (runtimeIgnore) items.push(runtimeIgnore);
  const steeringHostLanguage = detectSteeringHostLanguage(rootAbs);
  if (steeringHostLanguage) items.push(steeringHostLanguage);
  const contributingHostLanguage = detectContributingHostLanguage(rootAbs);
  if (contributingHostLanguage) items.push(contributingHostLanguage);
  const changelogCreate = detectChangelogCreate(rootAbs);
  if (changelogCreate) items.push(changelogCreate);
  const sdlcModels = detectSdlcModels(rootAbs);
  if (sdlcModels) items.push(sdlcModels);
  const sdlcModelsDefaults = detectSdlcModelsDefaults(rootAbs);
  if (sdlcModelsDefaults) items.push(sdlcModelsDefaults);
  // The 5.0 redesign's migrations (#815): each is offered on its own and applied only when approved.
  for (const upgrade of REDESIGN_UPGRADES) {
    const item = upgrade.detect(rootAbs);
    if (item) items.push(item);
  }
  const testLayers = detectTestLayers(rootAbs);
  if (testLayers) items.push(testLayers);
  const verificationScope = detectVerificationScope(rootAbs);
  if (verificationScope) items.push(verificationScope);
  const trustedGate = detectTrustedGate(rootAbs);
  if (trustedGate) items.push(trustedGate);

  if (dependencyItem) {
    items.push(dependencyItem);
  }

  // Dedup by id
  const seen = new Set();
  const uniqueItems = items.filter((it) => {
    if (seen.has(it.id)) return false;
    seen.add(it.id);
    return true;
  });

  return {
    root: rootAbs,
    itemCount: uniqueItems.length,
    items: uniqueItems,
    hasEpicArtifacts: hasEpics,
    hasScopeArtifacts: hasScopes,
  };
}

function applyDirectoryRename(root, item) {
  const fromFull = path.join(root, item.from);
  const toFull = path.join(root, item.to);
  if (!isDir(fromFull)) return { id: item.id, status: 'skipped:missing' };
  if (item.collision) return { id: item.id, status: 'skipped:collision' };
  try {
    safeDirRename(fromFull, toFull);
    for (const fname of ['requirements.md', 'design.md', 'tasks.md', 'feature.gherkin']) {
      const fp = path.join(toFull, fname);
      if (isFile(fp)) {
        const txt = rewriteFrontmatter(safeRead(fp), item.primaryN, item.newStatus || 'Draft');
        fs.writeFileSync(fp, txt);
      }
    }
    updateCrossReferences(root, item.from, item.to);
    return { id: item.id, status: 'applied' };
  } catch (e) {
    return { id: item.id, status: `failed:${e.message}` };
  }
}

function applyFrontmatterFix(root, item) {
  const dirFull = path.join(root, item.rel);
  if (!isDir(dirFull)) return { id: item.id, status: 'skipped:missing' };
  let changed = false;
  for (const fname of ['requirements.md', 'design.md', 'tasks.md', 'feature.gherkin']) {
    const fp = path.join(dirFull, fname);
    const txt = safeRead(fp);
    if (!txt) continue;
    const updated = rewriteFrontmatter(txt, item.primaryN, item.newStatus || 'Draft');
    if (updated !== txt) {
      fs.writeFileSync(fp, updated);
      changed = true;
    }
  }
  return { id: item.id, status: changed ? 'applied' : 'already-current' };
}

function applyCumulativeSplit(root, item) {
  if (!item.verifiable || !item.actionable) return { id: item.id, status: 'skipped:unverifiable' };
  const fromFull = path.join(root, item.from);
  const manifest = parseIssueScopeManifest(fromFull);
  if (!manifest) return { id: item.id, status: 'skipped:unverifiable' };

  const slug = item.slug;
  const created = [];
  const issueNumbers = item.issueNumbers || [];

  try {
    for (const nStr of Object.keys(manifest.issues)) {
      const n = parseInt(nStr, 10);
      if (!issueNumbers.includes(n)) continue; // only listed
      const targetName = `${n}-${slug}`;
      const targetFull = path.join(root, 'specs', targetName);
      if (isDir(targetFull)) {
        // collision on one, abort this item
        return { id: item.id, status: 'skipped:collision' };
      }
      ensureDir(targetFull);

      const owned = manifest.issues[nStr]?.owned || { acceptanceCriteria: [], functionalRequirements: [], tasks: [], scenarios: [] };

      // copy + filter each file
      const filesToSplit = ['requirements.md', 'design.md', 'tasks.md', 'feature.gherkin'];
      for (const fname of filesToSplit) {
        let src = readSpecFile(fromFull, fname);
        if (!src) continue;
        let out = src;
        if (fname === 'requirements.md' || fname === 'design.md') {
          out = filterOwnedSections(src, owned, 'requirements');
        } else if (fname === 'tasks.md') {
          out = filterOwnedSections(src, owned, 'tasks');
        } else if (fname === 'feature.gherkin') {
          out = filterOwnedSections(src, owned, 'gherkin');
        }
        out = rewriteFrontmatter(out, n, computeStatusAfter(fromFull, 'Amended'));
        // add related pointers to siblings
        const others = issueNumbers.filter((x) => x !== n).map((x) => `specs/${x}-${slug}/`);
        out = addRelatedSpecPointers(out, others);
        fs.writeFileSync(path.join(targetFull, fname), out);
      }

      // also copy any other? no
      created.push(targetName);
    }

    // delete the source cumulative dir and its issue-scope
    removeDirSafe(fromFull);
    // remove any stray issue-scope at root level? already in dir

    return { id: item.id, status: 'applied', created };
  } catch (e) {
    return { id: item.id, status: `failed:${e.message}` };
  }
}

function applyEpicFlatten(root, item) {
  if (item.to === null) {
    // orphan remove
    const fromFull = path.join(root, item.from);
    removeDirSafe(fromFull);
    return { id: item.id, status: 'applied' };
  }
  const fromFull = path.join(root, item.from);
  const toFull = path.join(root, item.to);
  if (!isDir(fromFull)) return { id: item.id, status: 'skipped:missing' };
  if (item.collision) return { id: item.id, status: 'skipped:collision' };

  try {
    safeDirRename(fromFull, toFull);

    // remove epic-link.json from the new location if present
    removeFileSafe(path.join(toFull, 'epic-link.json'));
    // also remove issue-scope if present? per flatten no, but keep if was child executable
    // update frontmatters
    const newStatus = hasVerificationReport(toFull) ? 'Approved' : 'Draft';
    for (const fname of ['requirements.md', 'design.md', 'tasks.md', 'feature.gherkin']) {
      const fp = path.join(toFull, fname);
      if (isFile(fp)) {
        let txt = safeRead(fp);
        txt = rewriteFrontmatter(txt, item.childN, newStatus);
        if (fname === 'requirements.md') {
          txt = appendHistoricalCoordination(txt, item.historicalGoal);
        }
        fs.writeFileSync(fp, txt);
      }
    }
    if (item.aggregateRel) {
      removeDirSafe(path.join(root, item.aggregateRel));
    }




    updateCrossReferences(root, item.from, item.to);

    // Note: github label removal / native parent removal is proposal-only here.
    // If item had a github sub-id it would be handled separately; per contract apply only when id approved.
    return { id: item.id, status: 'applied' };
  } catch (e) {
    return { id: item.id, status: `failed:${e.message}` };
  }
}

function applyV2Cleanup(root, item) {
  const p = path.join(root, item.rel);
  let stat;
  try {
    stat = fs.lstatSync(p);
  } catch {
    return { id: item.id, status: 'already clean' };
  }
  if (stat.isSymbolicLink()) return { id: item.id, status: 'preserved (unmanaged)' };
  if (item.rel === '.gitignore') {
    const r = editGitignoreForV2(root);
    return { id: item.id, status: r.status };
  }
  if (!stat.isFile()) return { id: item.id, status: 'preserved (unmanaged)' };
  try {
    fs.unlinkSync(p);
    return { id: item.id, status: isFile(p) ? 'failed:still-present' : 'removed' };
  } catch (e) {
    return { id: item.id, status: `failed:${e.message}` };
  }
}

function stampMigratedSpikeAdr(adrFull, specRel) {
  const current = safeRead(adrFull) || '';
  if (/^\*\*SDLC-Migrated\*\*:/m.test(current)) return;
  const stamp = `**SDLC-Migrated**: ${specRel}\n`;
  fs.writeFileSync(adrFull, stamp + current);
}

function applySpikeFlatten(root, item) {
  if (!item.issue || !item.to) {
    return { id: item.id, status: 'skipped:unverifiable' };
  }
  const toFull = path.join(root, item.to);
  const adrFull = path.join(root, item.from);
  const adrBody = safeRead(adrFull) || '';
  try {
    if (isDir(toFull)) {
      if (!isCompleteIssueSpec(toFull, item.issue)) {
        return { id: item.id, status: 'skipped:collision' };
      }
    } else {
      ensureDir(toFull);
      const files = seedConvertedSpikeSpec(item.issue, item.slug, item.from, adrBody);
      for (const [name, body] of Object.entries(files)) {
        fs.writeFileSync(path.join(toFull, name), body);
      }
    }
    stampMigratedSpikeAdr(adrFull, item.to);
    return { id: item.id, status: 'applied', created: [item.to] };
  } catch (e) {
    return { id: item.id, status: `failed:${e.message}` };
  }
}

function applySpikeRemove(root, item) {
  const p = path.join(root, item.rel);
  if (!isFile(p)) return { id: item.id, status: 'already-current' };
  try {
    fs.unlinkSync(p);
    return { id: item.id, status: isFile(p) ? 'failed:still-present' : 'applied' };
  } catch (e) {
    return { id: item.id, status: `failed:${e.message}` };
  }
}

function applySpikeIssueForm(root, item) {
  const p = path.join(root, item.rel || '.github/ISSUE_TEMPLATE/nmg-sdlc-ready-issue.yml');
  const txt = safeRead(p);
  if (!txt) return { id: item.id, status: 'skipped:missing' };
  const updated = txt
    .replace(/\n\s*-\s*Spike\s*(?:\n|$)/g, '\n')
    .replace(/feature, bug, or spike/gi, 'feature or bug')
    .replace(/Bug\/Spike/g, 'Bug')
    .replace(/\n\s*For spikes:[^\n]*/g, '');
  if (updated === txt) return { id: item.id, status: 'already-current' };
  fs.writeFileSync(p, updated);
  return { id: item.id, status: 'applied' };
}

function applyAgentsSpikeLanguage(root, item) {
  const p = path.join(root, item.rel || 'AGENTS.md');
  const txt = safeRead(p);
  if (!txt) return { id: item.id, status: 'skipped:missing' };
  const updated = txt
    .replace('# OMP task agents (starter, spec-implementer, architecture-reviewer, deliverer, spike-researcher)', '# OMP task agents (starter, spec-implementer, architecture-reviewer, deliverer)')
    .replace(`${V4_AGENTS_COMMENT} (starter, spec-implementer, architecture-reviewer, deliverer, spike-researcher)`, `${V4_AGENTS_COMMENT} (starter, spec-implementer, architecture-reviewer, deliverer)`)
    .replace('# ADR directory (populated by write-spec for spikes)', '# ADR directory');
  if (/spike/i.test(updated)) return { id: item.id, status: 'skipped:unverifiable' };
  if (updated === txt) return { id: item.id, status: 'already-current' };
  fs.writeFileSync(p, updated);
  return { id: item.id, status: 'applied' };
}

// The verification-scope apply re-validates with the async steering runtime, so it runs as its own CLI process.
// applyUpgrade checked the approved digest against the live state before any item ran; the earlier items of this
// same approved run (a steering-runtime repair, an AGENTS.md rename) may since have changed the manifest or the
// tracked paths, so the child is bound to the state they left, re-detected here.
function applyVerificationScopeItem(root, item, proposalPath) {
  const current = detectVerificationScope(root);
  if (!current) return { id: item.id, status: 'already-current' };
  const result = spawnSync(process.execPath, [
    VERIFICATION_SCOPE_SCRIPT, 'apply', '--root', root, '--approve', current.id, '--proposal', path.resolve(proposalPath),
  ], { cwd: root, encoding: 'utf8', maxBuffer: MAX_COMMAND_OUTPUT_BYTES });
  let output = null;
  try {
    output = JSON.parse(result.stdout);
  } catch {
    // reported below
  }
  if (output?.ok) return { ...output, id: item.id, status: 'applied' };
  const reasonCode = output?.reasonCode ?? 'verification_scope_failed';
  return { ...(output ?? {}), id: item.id, status: `failed:${reasonCode}`, message: output?.message ?? (result.stderr || String(result.error ?? '')) };
}

// The trusted-gate apply also re-validates with the async steering runtime, so it runs as its own CLI process, bound
// to the state the earlier approved items of this run left (a verification-scope apply rewrites the manifest).
function applyTrustedGateItem(root, item) {
  const current = detectTrustedGate(root);
  if (!current) return { id: item.id, status: 'already-current' };
  const result = spawnSync(process.execPath, [
    TRUSTED_GATE_SCRIPT, 'apply', '--root', root, '--approve', current.id, '--proposal', path.join(root, TRUSTED_GATE_PROPOSAL),
  ], { cwd: root, encoding: 'utf8', maxBuffer: MAX_COMMAND_OUTPUT_BYTES });
  let output = null;
  try { output = JSON.parse(result.stdout); } catch { /* reported below */ }
  if (output?.ok) return { ...output, id: item.id, status: 'applied' };
  return { ...(output ?? {}), id: item.id, status: `failed:${output?.reasonCode ?? 'trusted_gate_failed'}` };
}

function applyUpgrade(root, approvedItemIds = [], run, {
  includeIssueDependencies = run === defaultRun,
  kept = null,
  scopeProposal = null,
  approveLists = [],
} = {}) {
  const rootAbs = path.resolve(root);
  const report = detectUpgrade(rootAbs, { run, includeIssueDependencies });
  const approvedSet = new Set(approvedItemIds);
  // The command line splits each --approve value on commas, so a live id that contains commas arrives as its parts:
  // it is approved when one value holds exactly those parts, side by side and in order (#828).
  for (const { id } of report.items) {
    if (typeof id !== 'string' || !id.includes(',')) continue;
    const parts = id.split(',');
    if (approveLists.some((list) => list.some((_, start) => parts.every((part, offset) => list[start + offset] === part)))) {
      approvedSet.add(id);
    }
  }
  const results = [];
  const approvedDependencyId = [...approvedSet].find((id) => id.startsWith('issue-dependencies:'));
  const approvedPublicationId = [...approvedSet].find((id) => id.startsWith('publication-files:'));
  const livePublicationItem = report.items.find((item) => item.kind === 'publication-files');
  if (approvedPublicationId && livePublicationItem?.id !== approvedPublicationId) {
    const error = new Error('Publication File(s) changed after plan approval');
    error.reasonCode = 'publication_files_plan_stale';
    throw error;
  }
  const approvedTestLayersId = [...approvedSet].find((id) => id.startsWith('test-layers:'));
  if (approvedTestLayersId && report.items.find((item) => item.kind === 'test-layers')?.id !== approvedTestLayersId) {
    const error = new Error('Test files or test-layer steering changed after plan approval');
    error.reasonCode = 'test_layers_plan_stale';
    throw error;
  }
  const approvedScopeId = [...approvedSet].find((id) => id.startsWith('verification-scope:'));
  if (approvedScopeId && report.items.find((item) => item.kind === 'verification-scope')?.id !== approvedScopeId) {
    const error = new Error('Steering manifest, test-coverage config or tracked files changed after plan approval');
    error.reasonCode = 'verification_scope_plan_stale';
    throw error;
  }
  const approvedGateId = [...approvedSet].find((id) => id.startsWith('trusted-gate:'));
  if (approvedGateId && report.items.find((item) => item.kind === 'trusted-gate')?.id !== approvedGateId) {
    const error = new Error('Steering, structure steering or a CI workflow changed after plan approval');
    error.reasonCode = 'trusted_gate_plan_stale';
    throw error;
  }
  if (approvedScopeId && !scopeProposal) {
    const error = new Error('An approved verification-scope item needs --scope-proposal <file>');
    error.reasonCode = 'verification_scope_proposal_missing';
    throw error;
  }
  const liveDependencyItem = report.items.find((item) => item.kind === 'issue-dependencies');
  if (approvedDependencyId && liveDependencyItem?.id !== approvedDependencyId) {
    const approvedEdges = decodeDependencyEdges(approvedDependencyId);
    if (approvedEdges) {
      const client = createIssueDependencyClient({ cwd: rootAbs, run });
      const graph = readDependencyGraph(client, approvedEdges.flatMap((edge) => [edge.issue, edge.blockedBy]));
      const remaining = preflightBlockedByEdges(graph, approvedEdges);
      if (remaining.length === 0) {
        results.push({
          id: approvedDependencyId,
          status: 'applied',
          applied: [],
          alreadyPresent: approvedEdges,
        });
      }
    }
    if (!results.some((result) => result.id === approvedDependencyId)) {
      const error = new Error('Official dependency graph changed after plan approval');
      error.reasonCode = 'dependency_plan_stale';
      throw error;
    }
  }

  // Split cumulative packages before renaming their shared legacy source.
  const order = (a, b) => {
    const pri = (k) => ({ packaging: 0, 'legacy-layout': 1, 'steering-runtime': 2, 'publication-files': 3, 'cumulative-split': 4, 'directory-rename': 5, 'epic-flatten': 6, 'spike-flatten': 7, 'spike-remove': 7, 'spike-issue-form': 7, 'agents-spike-language': 7, 'agents-host-language': 7.5, 'agents-to-claude-md': 7.75, 'frontmatter-fix': 8, 'v2-cleanup': 9, 'runtime-state-v4': 9.5, 'nmg-sdlc-ignore': 10, 'steering-v4-host-language': 10.5, 'contributing-v4-host-language': 10.5, 'changelog-create': 10.75, 'sdlc-models': 10.8, 'sdlc-models-defaults': 10.81, 'sdlc-models-legacy': 10.815, 'changelog-fragments': 10.816, 'concurrent-validations': 10.817, 'implement-model': 10.818, 'test-layers': 10.82, 'verification-scope': 10.83, 'issue-dependencies': 11, 'already-current': 99 }[k] ?? 50);
    return pri(a.kind) - pri(b.kind);
  };
  const toApply = [...report.items].filter((it) => approvedSet.has(it.id));
  // An approved refresh whose offer vanished (file now invalid, or entries edited) still reports its live outcome.
  if (approvedSet.has('sdlc-models-defaults') && !toApply.some((it) => it.id === 'sdlc-models-defaults')) {
    toApply.push({ id: 'sdlc-models-defaults', kind: 'sdlc-models-defaults', rel: STAGE_MODELS_PATH });
  }
  toApply.sort(order);
  const invalidPublicationIssues = new Set();

  for (const item of toApply) {
    let res;
    if (item.kind === 'steering-runtime') {
      res = applySteeringRuntime(rootAbs, item);
    } else if (item.kind === 'publication-files') {
      res = applyPublicationFiles(rootAbs, item);
    } else
    if (item.kind === 'directory-rename') {
      res = applyDirectoryRename(rootAbs, item);
    } else if (item.kind === 'frontmatter-fix') {
      res = applyFrontmatterFix(rootAbs, item);
    } else if (item.kind === 'cumulative-split') {
      res = applyCumulativeSplit(rootAbs, item);
    } else if (item.kind === 'epic-flatten') {
      res = applyEpicFlatten(rootAbs, item);
    } else if (item.kind === 'spike-flatten') {
      res = applySpikeFlatten(rootAbs, item);
    } else if (item.kind === 'spike-remove') {
      res = applySpikeRemove(rootAbs, item);
    } else if (item.kind === 'spike-issue-form') {
      res = applySpikeIssueForm(rootAbs, item);
    } else if (item.kind === 'agents-spike-language') {
      res = applyAgentsSpikeLanguage(rootAbs, item);
    } else if (item.kind === 'v2-cleanup') {
      res = applyV2Cleanup(rootAbs, item);
    } else if (item.kind === 'agents-host-language') {
      res = applyAgentsHostLanguage(rootAbs, item);
    } else if (item.kind === 'agents-to-claude-md') {
      res = applyAgentsToClaudeMd(rootAbs, item);
    } else if (item.kind === 'steering-v4-host-language') {
      res = applySteeringHostLanguage(rootAbs, item);
    } else if (item.kind === 'contributing-v4-host-language') {
      res = applyContributingHostLanguage(rootAbs, item);
    } else if (item.kind === 'runtime-state-v4') {
      res = applyRuntimeStateMigration(rootAbs, item);
    } else if (item.kind === 'nmg-sdlc-ignore') {
      res = applyRuntimeIgnore(rootAbs, item);
    } else if (item.kind === 'changelog-create') {
      res = applyChangelogCreate(rootAbs, item);
    } else if (item.kind === 'sdlc-models') {
      res = applySdlcModels(rootAbs, item);
    } else if (item.kind === 'sdlc-models-defaults') {
      res = applySdlcModelsDefaults(rootAbs, item);
    } else if (REDESIGN_UPGRADES.some((upgrade) => upgrade.kind === item.kind)) {
      res = REDESIGN_UPGRADES.find((upgrade) => upgrade.kind === item.kind).apply(rootAbs, item);
    } else if (item.kind === 'test-layers') {
      res = applyTestLayers(rootAbs, item, kept);
    } else if (item.kind === 'verification-scope') {
      res = applyVerificationScopeItem(rootAbs, item, scopeProposal);
    } else if (item.kind === 'trusted-gate') {
      res = applyTrustedGateItem(rootAbs, item);
    } else if (item.kind === 'issue-dependencies') {
      res = applyIssueDependencyUpgrade(item, { cwd: rootAbs, run });
    } else if (item.kind === 'packaging' || item.kind === 'legacy-layout' || item.kind === 'already-current') {
      res = { id: item.id, status: 'applied (detector-only; see upgrade skill for legacy layout)' };
    } else {
      res = { id: item.id, status: 'skipped:unknown-kind' };
    }
    results.push(res);
  }
  const postTransformPublication = legacyPublicationFilesUpgrade(rootAbs, listSpecDirs(rootAbs));
  for (const publicationPackage of postTransformPublication?.packages ?? []) {
    const issue = /^specs\/([1-9]\d*)-/.exec(publicationPackage.path)?.[1];
    if (issue) invalidPublicationIssues.add(Number(issue));
  }
  const backfill = backfillSpecCreatedLabels(rootAbs, run, {
    excludeIssues: invalidPublicationIssues,
  });
  results.push({
    id: 'spec-created-backfill',
    status: backfill.ok ? 'applied' : 'failed',
    ...backfill,
  });

  let postDetectItemCount = null;
  let postDetectError = null;
  try {
    postDetectItemCount = detectUpgrade(rootAbs, { run, includeIssueDependencies }).itemCount;
  } catch (error) {
    postDetectError = {
      reasonCode: error?.reasonCode || 'upgrade_detection_failed',
      message: String(error?.message || error),
    };
  }
  return {
    root: rootAbs,
    applied: results.filter((r) => r.status.startsWith('applied')),
    results,
    postDetectItemCount,
    ...(postDetectError ? { postDetectError } : {}),
  };
}

// CLI
const UPGRADE_COMMANDS = new Set(['detect', 'apply', 'detect-publication', 'apply-publication']);
const PUBLICATION_COMMANDS = new Set(['detect-publication', 'apply-publication']);
const LEGACY_UPGRADE_COMMANDS = new Set(['detect', 'apply']);
const CLI_VALUE_OPTIONS = new Set(['--root', '-r', '--approve', '-a', '--spec', '-s', '--kept', '--batch', '--scope-proposal']);

function resolveUpgradeCommand(argv) {
  const tokens = argv.slice(2);
  let legacyCommand = null;
  let publicationCommand = null;
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (LEGACY_UPGRADE_COMMANDS.has(token)) {
      legacyCommand = token;
    } else if (PUBLICATION_COMMANDS.has(token)) {
      publicationCommand = token;
    } else if (CLI_VALUE_OPTIONS.has(token)) {
      index += 1;
    }
  }
  return legacyCommand ?? publicationCommand;
}


function validatePublicationCli(argv, resolvedCommand) {
  if (!PUBLICATION_COMMANDS.has(resolvedCommand)) return;
  const tokens = argv.slice(2);
  const commands = [];
  const legacyValueOptions = CLI_VALUE_OPTIONS;
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (UPGRADE_COMMANDS.has(token)) {
      commands.push({ token, index });
    } else if (legacyValueOptions.has(token)) {
      index += 1;
    }
  }
  if (commands.length !== 1 || commands[0].token !== resolvedCommand) {
    throw publicationContractError(
      'publication_cli_invalid',
      'Publication commands require exactly one command token',
    );
  }

  const command = commands[0];
  const aliases = new Map([
    ['--root', 'root'],
    ['-r', 'root'],
    ['--spec', 'spec'],
    ['-s', 'spec'],
    ['--approve', 'approve'],
    ['-a', 'approve'],
  ]);
  const allowed = command.token === 'apply-publication'
    ? new Set(['root', 'spec', 'approve'])
    : new Set(['root', 'spec']);
  const counts = new Map();
  for (let index = 0; index < tokens.length; index += 1) {
    if (index === command.index) continue;
    const token = tokens[index];
    let option = aliases.get(token);
    let value;
    if (option) {
      value = tokens[++index];
    } else {
      const match = /^(--root|--spec|--approve)=(.*)$/.exec(token);
      option = match ? aliases.get(match[1]) : null;
      value = match?.[2];
    }
    const malformedValue = typeof value !== 'string'
      || value.length === 0
      || value.startsWith('-')
      || UPGRADE_COMMANDS.has(value);
    if (allowed.has(option) && option === 'approve' && malformedValue) {
      throw publicationContractError(
        'publication_files_approval_invalid',
        'apply-publication requires exactly one --approve publication-files:<sha256> id',
      );
    }
    if (
      !option
      || !allowed.has(option)
      || malformedValue
    ) {
      throw publicationContractError(
        'publication_cli_invalid',
        `Unknown, unexpected, or malformed publication argument: ${token}`,
      );
    }
    counts.set(option, (counts.get(option) ?? 0) + 1);
    if (counts.get(option) > 1) {
      throw publicationContractError(
        option === 'approve' ? 'publication_files_approval_invalid' : 'publication_cli_invalid',
        `Publication option may occur only once: ${token}`,
      );
    }
  }
  if (counts.get('spec') !== 1) {
    throw publicationContractError(
      'publication_cli_invalid',
      'Publication commands require exactly one --spec option',
    );
  }
  if (command.token === 'apply-publication' && counts.get('approve') !== 1) {
    throw publicationContractError(
      'publication_files_approval_invalid',
      'apply-publication requires exactly one --approve publication-files:<sha256> id',
    );
  }
}

// Each --approve adds to the approved ids (#828). `approveLists` keeps each flag's entries apart, so applyUpgrade can
// find an id that itself contains commas inside one flag's comma list.
function addApproveEntries(args, entries) {
  const ids = entries.filter(Boolean);
  args.approveOptionCount += 1;
  args.approveMalformed ||= ids.length !== entries.length;
  args.approve.push(...ids);
  args.approveLists.push(ids);
}

function parseArgv(argv) {
  const args = {
    cmd: resolveUpgradeCommand(argv),
    root: process.cwd(),
    approve: [],
    approveLists: [],
    approveOptionCount: 0,
    approveMalformed: false,
    specDirs: [],
    kept: null,
    scopeProposal: null,
  };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (UPGRADE_COMMANDS.has(a)) continue;
    if (a === '--root' || a === '-r') { args.root = argv[++i] || args.root; }
    else if (a.startsWith('--root=')) args.root = a.split('=')[1];
    else if (a === '--approve' || a === '-a') {
      const value = argv[++i] ?? '';
      const entries = value.split(',').map((entry) => entry.trim());
      addApproveEntries(args, entries);
    } else if (a.startsWith('--approve=')) {
      const entries = a.slice('--approve='.length).split(',').map((entry) => entry.trim());
      addApproveEntries(args, entries);
    } else if (a === '--spec' || a === '-s') {
      args.specDirs.push(argv[++i] ?? '');
    } else if (a.startsWith('--spec=')) {
      args.specDirs.push(a.slice('--spec='.length));
    } else if (a === '--kept' || a.startsWith('--kept=')) {
      const value = a === '--kept' ? (argv[++i] ?? '') : a.slice('--kept='.length);
      args.kept = value.split(',').map((entry) => entry.trim());
    } else if (a === '--scope-proposal' || a.startsWith('--scope-proposal=')) {
      args.scopeProposal = a === '--scope-proposal' ? (argv[++i] ?? '') : a.slice('--scope-proposal='.length);
    }
  }
  return args;
}

function parseKept(kept) {
  if (kept === null) return null;
  if (kept.some((type) => !TEST_LAYER_TYPES.includes(type)) || new Set(kept).size !== kept.length) {
    console.error('ERROR', JSON.stringify({
      reasonCode: 'test_layers_cli_invalid',
      message: `--kept must be a comma list of distinct test types: ${TEST_LAYER_TYPES.join(', ')}`,
    }));
    process.exit(2);
  }
  return kept;
}

if (isCliEntry(import.meta.url) && TEST_LAYERS_COMMANDS.has(process.argv[2])) {
  const { exitCode, output } = runTestLayersCli(process.argv.slice(2));
  console.log(JSON.stringify(output, null, 2));
  process.exit(exitCode);
} else if (isCliEntry(import.meta.url)) {
  try {
    const args = parseArgv(process.argv);
    validatePublicationCli(process.argv, args.cmd);
    if (!args.cmd) {
      console.error([
        'Usage: node scripts/sdlc-upgrade.mjs <detect|apply> [--root <dir>] [--approve id1,id2]... [--kept bdd,unit] [--scope-proposal <file>]',
        'Usage: node scripts/sdlc-upgrade.mjs test-layers-candidates --root <dir>',
        'Usage: node scripts/sdlc-upgrade.mjs test-layers-batch <begin|gate> --root <dir> --batch batch-NNN',
        'Usage: node scripts/sdlc-upgrade.mjs test-layers-report --root <dir>',
        'Usage: node scripts/sdlc-upgrade.mjs detect-publication --root <dir> --spec specs/N-slug',
        'Usage: node scripts/sdlc-upgrade.mjs apply-publication --root <dir> --spec specs/N-slug --approve publication-files:<digest>',
      ].join('\n'));
      process.exit(2);
    }
    if (args.cmd === 'detect') {
      const out = detectUpgrade(args.root, { run: defaultRun });
      console.log(JSON.stringify(out, null, 2));
    } else if (args.cmd === 'apply') {
      const out = applyUpgrade(args.root, args.approve, defaultRun, {
        kept: parseKept(args.kept),
        scopeProposal: args.scopeProposal || null,
        approveLists: args.approveLists,
      });
      console.log(JSON.stringify(out, null, 2));
    } else if (args.cmd === 'detect-publication') {
      const out = detectPublicationUpgrade(args.root, { specDirs: args.specDirs });
      console.log(JSON.stringify(out, null, 2));
    } else if (args.cmd === 'apply-publication') {
      if (args.approveOptionCount !== 1 || args.approveMalformed || args.approve.length !== 1) {
        throw publicationContractError(
          'publication_files_approval_invalid',
          'apply-publication requires exactly one --approve publication-files:<sha256> id',
        );
      }
      const out = applyPublicationUpgrade(args.root, args.approve[0], { specDirs: args.specDirs });
      console.log(JSON.stringify(out, null, 2));
    }
  } catch (err) {
    const details = err?.reasonCode ? {
      reasonCode: err.reasonCode,
      state: err.state ?? null,
      applied: err.applied ?? null,
      transactionId: err.transactionId ?? null,
      message: String(err.message ?? err),
    } : { message: String(err?.message ?? err) };
    console.error('ERROR', JSON.stringify(details));
    process.exit(1);
  }
}

export {
  applyPublicationUpgrade,
  applyUpgrade,
  applyTrustedGateItem,
  applyVerificationScopeItem,
  detectPublicationUpgrade,
  detectUpgrade,
};
