// Version mirrors declared in technical steering (`## Versioning` table of the `project.tech` snippet), updated at
// release (#822). Moved from the delivery script, which no longer touches a version.
import fs from "node:fs";
import path from "node:path";
import { resolveSteeringPath } from "./sdlc-steering-runtime.mjs";

export function versionedArtifacts(tech) {
  const source = String(tech);
  const heading = source.match(/^## Versioning\s*$/m);
  if (!heading) return [];
  const body = source.slice(heading.index + heading[0].length);
  const nextHeading = body.search(/^#{2,3}\s/m);
  const section = nextHeading < 0 ? body : body.slice(0, nextHeading);
  const artifacts = [];
  const seen = new Map();
  for (const line of section.split('\n')) {
    const row = line.match(/^\|\s*`([^`]+)`\s*\|\s*(?:`([^`]+)`|([^|]+?))\s*\|/);
    if (!row) continue;
    const relative = row[1].trim();
    const field = (row[2] ?? row[3]).trim();
    if (!relative || !field) throw new Error('technical steering has an invalid version artifact declaration');
    if (seen.has(relative)) {
      if (seen.get(relative) !== field) {
        throw new Error(`technical steering declares conflicting fields for ${relative}`);
      }
      continue;
    }
    seen.set(relative, field);
    artifacts.push({ relative, field });
  }
  return artifacts;
}

export function safeVersionArtifactPath(cwd, relative, fs = null) {
  if (path.isAbsolute(relative) || relative.split(/[\\/]/).includes('..')) {
    throw new Error(`version artifact path escapes the repository: ${relative}`);
  }
  const absolute = path.resolve(cwd, relative);
  const root = path.resolve(cwd);
  if (absolute === root || !absolute.startsWith(`${root}${path.sep}`)) {
    throw new Error(`version artifact path escapes the repository: ${relative}`);
  }
  if (fs?.existsSync(absolute)) {
    const realRoot = fs.realpathSync(root);
    const realArtifact = fs.realpathSync(absolute);
    if (realArtifact === realRoot || !realArtifact.startsWith(`${realRoot}${path.sep}`)) {
      throw new Error(`version artifact path escapes the repository: ${relative}`);
    }
  }
  return absolute;
}

function jsonVersionMirror(content, field, current, version, relative) {
  const document = JSON.parse(content);
  const keys = field.split('.').map((key) => key.trim()).filter(Boolean);
  if (keys.length === 0 || keys.some((key) => ['__proto__', 'constructor', 'prototype'].includes(key))) {
    throw new Error(`invalid JSON version field for ${relative}: ${field}`);
  }
  let owner = document;
  for (const key of keys.slice(0, -1)) {
    if (!owner || typeof owner !== 'object' || !Object.hasOwn(owner, key)) {
      throw new Error(`declared version field is missing from ${relative}: ${field}`);
    }
    owner = owner[key];
  }
  const key = keys.at(-1);
  if (!owner || typeof owner !== 'object' || !Object.hasOwn(owner, key)) {
    throw new Error(`declared version field is missing from ${relative}: ${field}`);
  }
  if (owner[key] !== current) {
    throw new Error(`declared version field is not synchronized in ${relative}: ${field}`);
  }
  owner[key] = version;
  return `${JSON.stringify(document, null, 2)}\n`;
}

function regexEscape(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function tomlVersionMirror(content, field, current, version, relative) {
  const parts = field.split('.').map((part) => part.trim()).filter(Boolean);
  if (parts.length === 0) throw new Error(`invalid TOML version field for ${relative}: ${field}`);
  const table = parts.slice(0, -1).join('.');
  const key = parts.at(-1);
  const assignment = new RegExp(`^(\\s*${regexEscape(key)}\\s*=\\s*)(["'])([^"']*)(["'])(\\s*(?:#.*)?)$`);
  let activeTable = '';
  const matches = [];
  const lines = content.split('\n');
  for (let index = 0; index < lines.length; index += 1) {
    const heading = lines[index].match(/^\s*\[([^\]]+)\]\s*(?:#.*)?$/);
    if (heading) {
      activeTable = heading[1].trim();
      continue;
    }
    if (activeTable !== table) continue;
    const match = lines[index].match(assignment);
    if (match && match[2] === match[4]) matches.push({ index, match });
  }
  if (matches.length !== 1) {
    throw new Error(`declared TOML version field is ${matches.length ? 'ambiguous' : 'missing'} in ${relative}: ${field}`);
  }
  const [{ index, match }] = matches;
  if (match[3] !== current) {
    throw new Error(`declared version field is not synchronized in ${relative}: ${field}`);
  }
  lines[index] = `${match[1]}${match[2]}${version}${match[4]}${match[5]}`;
  return lines.join('\n');
}

function textVersionMirror(content, field, current, version, relative) {
  if (field.toLowerCase() === 'file text') {
    if (content.trim() !== current) {
      throw new Error(`declared version field is not synchronized in ${relative}: ${field}`);
    }
    return content.replace(current, version);
  }
  const lines = content.split('\n');
  const matches = lines
    .map((line, index) => ({ line, index }))
    .filter(({ line }) => line.includes(field) && line.includes(current));
  if (matches.length !== 1 || matches[0].line.split(current).length !== 2) {
    throw new Error(`declared text version field is ${matches.length ? 'ambiguous' : 'missing'} in ${relative}: ${field}`);
  }
  lines[matches[0].index] = matches[0].line.replace(current, version);
  return lines.join('\n');
}

export function updatedVersionMirror(content, artifact, current, version) {
  const extension = path.extname(artifact.relative).toLowerCase();
  if (extension === '.json') {
    return jsonVersionMirror(content, artifact.field, current, version, artifact.relative);
  }
  if (extension === '.toml') {
    return tomlVersionMirror(content, artifact.field, current, version, artifact.relative);
  }
  return textVersionMirror(content, artifact.field, current, version, artifact.relative);
}

/** The repository's version artifacts: `VERSION`, `CHANGELOG.md` and the mirrors its registered technical steering

/** The `project.tech` snippet text, or '' when the manifest registers none. */
export function technicalSteering(cwd) {
  try {
    const manifest = JSON.parse(fs.readFileSync(resolveSteeringPath(cwd, "steering/manifest.json"), "utf8"));
    const snippet = manifest.snippets?.find((entry) => entry?.id === "project.tech");
    if (!snippet || typeof snippet.path !== "string" || !snippet.path.startsWith("steering/snippets/")) return "";
    return fs.readFileSync(resolveSteeringPath(cwd, snippet.path), "utf8");
  } catch { return ""; }
}

/** The declared mirrors other than `VERSION` itself: `[{ relative, field }]`. */
export function versionMirrors(cwd) {
  return versionedArtifacts(technicalSteering(cwd)).filter(({ relative }) => relative !== "VERSION");
}
