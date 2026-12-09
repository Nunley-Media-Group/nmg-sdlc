#!/usr/bin/env node

/**
 * Release (#822): assemble the changelog fragments into `CHANGELOG.md`, compute the version from the fragments' kinds,
 * update `VERSION` and the declared mirrors, remove the fragments, and commit and tag, in one commit on the default
 * branch. Issue branches never touch a version or the changelog.
 *
 *   node scripts/sdlc-release.mjs [--project DIR] [--dry-run] [--push] [--date YYYY-MM-DD]
 *
 * A fragment is `<dir>/<N>.md` (`changelog.fragments.dir`, default `changes`): bullets ending with `(#N)`. Its kind is
 * the first line `<!-- kind: major|minor|patch -->` when present, otherwise the issue's labels (`breaking` major,
 * `bug` patch, anything else minor). The highest kind decides the bump.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { isCliEntry } from './plugin-controller-path.mjs';
import { readManifestOptions } from '../src/sdlc-steering-runtime.mjs';
import { safeVersionArtifactPath, updatedVersionMirror, versionMirrors } from '../src/sdlc-version-mirrors.mjs';
import { withRestFallback } from '../src/gh-rest.mjs';

const KINDS = ['patch', 'minor', 'major'];
const SECTION = { major: 'Changed (BREAKING)', minor: 'Added', patch: 'Fixed' };

function spawnRun(command, args, options = {}) { return spawnSync(command, args, { encoding: 'utf8', ...options }); }
const defaultRun = withRestFallback(spawnRun);
const ok = (result) => result && !result.error && (result.status ?? 0) === 0;

export function fragmentBullets(body) {
  const bullets = [];
  let open = false;
  for (const line of String(body).split(/\r?\n/)) {
    if (/^[-*]\s+\S/.test(line)) { bullets.push(`- ${line.replace(/^[-*]\s+/, '').trimEnd()}`); open = true; continue; }
    if (open && /^\s+\S/.test(line)) bullets[bullets.length - 1] += `\n${line.trimEnd()}`;
    else open = false;
  }
  return bullets;
}

export function declaredKind(body) {
  const match = /^<!--\s*kind:\s*(major|minor|patch)\s*-->/m.exec(String(body));
  return match ? match[1] : null;
}

export function kindFromLabels(labels) {
  const names = labels.map((label) => String(label?.name ?? label).toLowerCase());
  if (names.some((name) => name === 'breaking' || name === 'breaking-change')) return 'major';
  if (names.includes('bug')) return 'patch';
  return 'minor';
}

export function bumpVersion(current, kind) {
  const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(String(current).trim());
  if (!match) throw new Error(`VERSION is not semver: ${current}`);
  const [major, minor, patch] = match.slice(1).map(Number);
  if (kind === 'major') return `${major + 1}.0.0`;
  if (kind === 'minor') return `${major}.${minor + 1}.0`;
  return `${major}.${minor}.${patch + 1}`;
}

/** The changelog with a new `## [version] - date` section after `## [Unreleased]`, holding `sections`
 * (`{ heading: [bullet] }`) and any bullets still under `[Unreleased]`. */
export function releaseChangelog(content, version, date, sections) {
  const marker = '## [Unreleased]';
  const index = content.indexOf(marker);
  if (index < 0) throw new Error('CHANGELOG.md lacks a ## [Unreleased] heading');
  const nextHeading = content.indexOf('\n## [', index + marker.length);
  const end = nextHeading < 0 ? content.length : nextHeading;
  const leftover = content.slice(index + marker.length, end).trim();
  const body = Object.entries(sections).filter(([, bullets]) => bullets.length)
    .map(([heading, bullets]) => `### ${heading}\n\n${bullets.join('\n')}`).join('\n\n');
  const parts = [leftover, body].filter(Boolean).join('\n\n');
  const suffix = content.slice(end).replace(/^\n+/, '\n');
  return `${content.slice(0, index)}${marker}\n\n## [${version}] - ${date}\n\n${parts}\n${suffix}`;
}

export function readFragments(root) {
  const dir = readManifestOptions(root).changelogFragments.directory;
  let names = [];
  try { names = readdirSync(join(root, dir)).filter((name) => /^[1-9]\d*\.md$/.test(name)); } catch { return { dir, fragments: [] }; }
  return { dir, fragments: names.map((name) => ({ issue: Number(name.slice(0, -3)), path: `${dir}/${name}`, body: readFileSync(join(root, dir, name), 'utf8') }))
    .sort((a, b) => a.issue - b.issue) };
}

/** Computes the release without writing: `{ version, kind, changelog, mirrors, fragments }`, or null with no fragments. */
export function planRelease(root, { run = defaultRun, date = new Date().toISOString().slice(0, 10), labelsOf } = {}) {
  const { fragments } = readFragments(root);
  if (!fragments.length) return null;
  const current = readFileSync(join(root, 'VERSION'), 'utf8').trim();
  const labels = labelsOf ?? ((issue) => {
    const result = run('gh', ['api', `repos/{owner}/{repo}/issues/${issue}`, '--jq', '[.labels[].name]'], { cwd: root });
    try { return ok(result) ? JSON.parse(result.stdout) : []; } catch { return []; }
  });
  const sections = { [SECTION.major]: [], [SECTION.minor]: [], [SECTION.patch]: [] };
  let kind = 'patch';
  for (const fragment of fragments) {
    const fragmentKind = declaredKind(fragment.body) ?? kindFromLabels(labels(fragment.issue));
    if (KINDS.indexOf(fragmentKind) > KINDS.indexOf(kind)) kind = fragmentKind;
    sections[SECTION[fragmentKind]].push(...fragmentBullets(fragment.body));
  }
  const version = bumpVersion(current, kind);
  const changelogPath = join(root, 'CHANGELOG.md');
  const changelog = releaseChangelog(existsSync(changelogPath) ? readFileSync(changelogPath, 'utf8') : '# Changelog\n\n## [Unreleased]\n', version, date, sections);
  const mirrors = versionMirrors(root).map((artifact) => {
    const absolute = safeVersionArtifactPath(root, artifact.relative);
    return { relative: artifact.relative, content: updatedVersionMirror(readFileSync(absolute, 'utf8'), artifact, current, version) };
  });
  return { current, version, kind, changelog, mirrors, fragments };
}

export function release(root, { run = defaultRun, dryRun = false, push = false, date, labelsOf } = {}) {
  const plan = planRelease(root, { run, date, labelsOf });
  if (!plan) return { released: false, reason: 'no changelog fragments' };
  if (dryRun) return { released: false, dryRun: true, version: plan.version, kind: plan.kind, fragments: plan.fragments.map((f) => f.path) };
  writeFileSync(join(root, 'VERSION'), `${plan.version}\n`);
  writeFileSync(join(root, 'CHANGELOG.md'), plan.changelog);
  for (const mirror of plan.mirrors) writeFileSync(join(root, mirror.relative), mirror.content);
  for (const fragment of plan.fragments) rmSync(join(root, fragment.path));
  const paths = ['VERSION', 'CHANGELOG.md', ...plan.mirrors.map((mirror) => mirror.relative), ...plan.fragments.map((fragment) => fragment.path)];
  if (!ok(run('git', ['add', '-A', '--', ...paths], { cwd: root }))
    || !ok(run('git', ['commit', '-m', `chore: release v${plan.version}`], { cwd: root }))
    || !ok(run('git', ['tag', `v${plan.version}`], { cwd: root }))) throw new Error('release commit or tag failed');
  if (push && (!ok(run('git', ['push', 'origin', 'HEAD'], { cwd: root })) || !ok(run('git', ['push', 'origin', `v${plan.version}`], { cwd: root })))) {
    throw new Error('release push failed');
  }
  return { released: true, version: plan.version, kind: plan.kind, fragments: plan.fragments.map((f) => f.path) };
}

export function runCli(argv = process.argv.slice(2)) {
  let values;
  try {
    ({ values } = parseArgs({ args: argv, strict: true, options: { project: { type: 'string' }, 'dry-run': { type: 'boolean' }, push: { type: 'boolean' }, date: { type: 'string' } } }));
  } catch { process.stderr.write('Usage: sdlc-release.mjs [--project DIR] [--dry-run] [--push] [--date YYYY-MM-DD]\n'); return 2; }
  try {
    const result = release(resolve(values.project ?? '.'), { dryRun: values['dry-run'], push: values.push, date: values.date });
    process.stdout.write(`${JSON.stringify(result)}\n`);
    return 0;
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    return 1;
  }
}

if (isCliEntry(import.meta.url)) process.exitCode = runCli();
