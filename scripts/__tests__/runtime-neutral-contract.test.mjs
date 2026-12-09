import { describe, expect, it } from '@jest/globals';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { renderInteractiveWorkflow } from '../../src/sdlc-commands.mjs';

// Scenarios @SCN001, @SCN002 and @SCN003 of specs/776-name-no-container-or-kubernetes-runtime-in-nmg-sdlc/feature.gherkin.
const selfPath = fileURLToPath(import.meta.url);
const repoRoot = path.resolve(path.dirname(selfPath), '../..');
const workflow = renderInteractiveWorkflow('sdlc-execute', repoRoot, '');
const lines = workflow.split('\n');

const shippedRoots = ['workflows', 'references', 'commands', 'agents', 'hooks', 'scripts', 'src'];
const guardedNames = [
  'Rancher Desktop',
  'rdctl',
  'OrbStack',
  'orbctl',
  'Colima',
  'Docker Desktop',
  'Podman Desktop',
  'minikube',
  'MicroK8s',
  'k3d',
];
const guardPattern = new RegExp(`\\b(${guardedNames.join('|')})\\b`, 'i');

function section(heading) {
  const start = lines.indexOf(`### ${heading}`);
  if (start < 0) return '';
  const rest = lines.slice(start + 1);
  const next = rest.findIndex((line) => line.startsWith('## ') || line.startsWith('### '));
  return rest.slice(0, next < 0 ? undefined : next).join('\n');
}

function shippedFiles(dir) {
  const files = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...shippedFiles(full));
    } else if (entry.isFile() && full !== selfPath) {
      files.push(full);
    }
  }
  return files;
}

const safeActions = section('Safe actions');
const runtimeExample = safeActions.split('\n').find((line) => line.startsWith('- start or restart the local container'));

describe('runtime-neutral /sdlc-execute contract (SCN001–SCN003)', () => {
  it('@SCN001: the safe-action runtime example defers to the runtime the project steering names', () => {
    expect(runtimeExample).toBeDefined();
    expect(runtimeExample).toContain("start or restart the local container or Kubernetes runtime that the project's steering names");
    expect(runtimeExample).toContain('with the start command it gives');
    expect(runtimeExample).not.toMatch(guardPattern);
  });

  it('@SCN002: without steering the runtime example finds the runtime from project files or context and never switches', () => {
    expect(runtimeExample).toBeDefined();
    expect(runtimeExample).toContain("when steering names none, find the runtime from the project's own files or the active context");
    expect(runtimeExample).toContain('never start or switch to a different runtime');
  });

  it('@SCN003: no shipped file under the runtime sources names a guarded runtime product or command', () => {
    const offenders = [];
    let scanned = 0;
    for (const root of shippedRoots) {
      for (const file of shippedFiles(path.join(repoRoot, root))) {
        scanned += 1;
        const fileLines = fs.readFileSync(file, 'utf8').split('\n');
        fileLines.forEach((line, index) => {
          const match = line.match(guardPattern);
          if (match) {
            offenders.push(`${path.relative(repoRoot, file)}:${index + 1} names "${match[1]}"`);
          }
        });
      }
    }
    expect(scanned).toBeGreaterThan(0);
    expect(offenders).toEqual([]);
  });
});
