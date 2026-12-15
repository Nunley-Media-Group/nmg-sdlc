import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isCliEntry } from '../lib/github-rest.mjs';
import { validatePluginDirectory } from '../validate-plugin.mjs';

function makePlugin(overrides = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'nmg-validate-'));
  const files = {
    VERSION: '1.0.0\n',
    'package.json': '{"name":"demo-plugin","version":"1.0.0"}\n',
    'plugin.json': JSON.stringify(
      {
        name: 'demo-plugin',
        displayName: 'Demo Plugin',
        version: '1.0.0',
        description: 'Portable demo plugin.',
        logo: 'assets/logo.svg',
        suggestedPrompts: ['One', 'Two', 'Three'],
      },
      null,
      2,
    ),
    '.claude-plugin/plugin.json': '{"name":"demo-plugin","version":"1.0.0"}\n',
    '.codex-plugin/plugin.json': '{"name":"demo-plugin","version":"1.0.0","skills":"./skills/"}\n',
    'assets/logo.svg': '<svg xmlns="http://www.w3.org/2000/svg"></svg>\n',
    'rules/AGENTS.md': '# Rules\n',
    'skills/demo-skill/SKILL.md': '---\nname: demo-skill\ndescription: Run demo\n---\n\nSee [ref](references/guide.md).\n',
    'skills/demo-skill/references/guide.md': '# Guide\n',
    ...overrides,
  };
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(dir, rel);
    mkdirSync(path.dirname(full), { recursive: true });
    writeFileSync(full, content);
  }
  return dir;
}

test('validatePluginDirectory accepts a valid multi-harness plugin bundle', () => {
  const dir = makePlugin();
  try {
    const res = validatePluginDirectory(dir);
    assert.equal(res.ok, true, res.errors.join('; '));
    assert.equal(res.name, 'demo-plugin');
    assert.equal(res.version, '1.0.0');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('validatePluginDirectory rejects non-allowlisted Antigravity plugin.json fields and version drift', () => {
  const dir = makePlugin({
    'plugin.json': JSON.stringify({
      name: 'demo-plugin',
      version: '1.0.1',
      description: 'Demo',
      skills: './skills/',
    }),
  });
  try {
    const res = validatePluginDirectory(dir);
    assert.equal(res.ok, false);
    assert.ok(res.errors.some((e) => e.includes('non-allowlisted Antigravity field "skills"')));
    assert.ok(res.errors.some((e) => e.includes('plugin.json version (1.0.1) !== VERSION (1.0.0)')));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('validatePluginDirectory catches skill frontmatter mismatch and broken relative links', () => {
  const dir = makePlugin({
    'skills/demo-skill/SKILL.md': '---\nname: wrong-name\ndescription: Demo\n---\n\nSee [missing](references/missing.md).\n',
  });
  try {
    const res = validatePluginDirectory(dir);
    assert.equal(res.ok, false);
    assert.ok(res.errors.some((e) => e.includes('must match directory "demo-skill"')));
    assert.ok(res.errors.some((e) => e.includes('Broken relative link')));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('isCliEntry matches script paths containing spaces', () => {
  const spaced = '/Volumes/Fast Brick/repo/scripts/validate-plugin.mjs';
  assert.equal(isCliEntry(pathToFileURL(spaced).href, spaced), true);
  assert.equal(isCliEntry(pathToFileURL(spaced).href, '/other/script.mjs'), false);
});

test('validatePluginDirectory rejects missing plugin.json version', () => {
  const dir = makePlugin({
    'plugin.json': JSON.stringify({
      name: 'demo-plugin',
      description: 'Demo',
    }),
  });
  try {
    const res = validatePluginDirectory(dir);
    assert.equal(res.ok, false);
    assert.ok(res.errors.some((e) => e.includes('plugin.json version (missing) !== VERSION (1.0.0)')));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('validatePluginDirectory validates hooks.json, hooks/hooks.json, and live repository root', () => {
  const validDir = makePlugin({
    'scripts/pretool-guard.mjs': 'export {};\n',
    'hooks.json': JSON.stringify({
      guard: {
        PreToolUse: [
          { matcher: 'run_command', hooks: [{ type: 'command', command: 'node ./scripts/pretool-guard.mjs' }] },
        ],
      },
    }),
    'hooks/hooks.json': JSON.stringify({
      hooks: {
        PreToolUse: [
          { matcher: 'Bash', hooks: [{ type: 'command', command: 'node "${CLAUDE_PLUGIN_ROOT}/scripts/pretool-guard.mjs"' }] },
        ],
      },
    }),
  });
  const brokenDir = makePlugin({
    'hooks.json': JSON.stringify({
      guard: {
        PreToolUse: [
          { matcher: 'run_command', hooks: [{ type: 'command', command: 'node ./scripts/missing.mjs' }] },
        ],
      },
    }),
    'hooks/hooks.json': JSON.stringify({
      hooks: {
        PreToolUse: [
          { matcher: 'Bash', hooks: [{ type: 'command', command: 'node "${CLAUDE_PLUGIN_ROOT}/scripts/missing.mjs"' }] },
        ],
      },
    }),
  });

  try {
    const validRes = validatePluginDirectory(validDir);
    assert.equal(validRes.ok, true, validRes.errors.join('; '));

    const brokenRes = validatePluginDirectory(brokenDir);
    assert.equal(brokenRes.ok, false);
    assert.ok(brokenRes.errors.some((e) => e.includes('hooks.json["guard"].PreToolUse hook references missing script')));
    assert.ok(brokenRes.errors.some((e) => e.includes('hooks/hooks.json.PreToolUse hook references missing script')));

    const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
    const liveRes = validatePluginDirectory(repoRoot);
    assert.equal(liveRes.ok, true, liveRes.errors.join('; '));
  } finally {
    rmSync(validDir, { recursive: true, force: true });
    rmSync(brokenDir, { recursive: true, force: true });
  }
});
