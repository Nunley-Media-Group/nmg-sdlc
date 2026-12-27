import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  etagsMatch,
  extractRelativeHtmlAssets,
  isBaselinePath,
  isValidStitchId,
  normalizeEtag,
  parseStitchDesignReference,
  resolveSafeScratchPath,
  validateBaselineSlotPath,
} from '../lib/stitch-parser.mjs';
import {
  findLocalDesignArtifacts,
  probeStitchCli,
  resolveStitchDesignReference,
  runCli,
} from '../stitch-design-ref.mjs';

function makeStream() {
  let buf = '';
  return {
    write(chunk) {
      buf += String(chunk);
    },
    toString() {
      return buf;
    },
  };
}

function makeTempDir(prefix) {
  return mkdtempSync(path.join(tmpdir(), prefix));
}

test('parseStitchDesignReference parses structured ## Design Reference, ignores non-ID tables, and accepts hyphenated IDs', () => {
  const body = `## Current State
Existing map overlay.

## Design Reference

- **Stitch Project**: \`3200697574328651803\`
- **DESIGN.md**: \`DESIGN.md\` (not \`old/DESIGN.md\`)

| Token | Value |
| --- | --- |
| Primary | #1E3A5F |
| Surface | #F8FAFC |

| State | Node / Screen ID | Canvas Link |
| --- | --- | --- |
| Initial Load | \`node_2336923069135914676\` | [Open](https://stitch.google.com/projects/3200697574328651803?node-id=node_2336923069135914676) |
| Collapsed Icon | \`node-123\` | \`screens/collapsed/Collapsed.html\` |
| Classic Variant | \`screen123\` | N/A |

## Acceptance Criteria
AC1...`;

  const parsed = parseStitchDesignReference(body);
  assert.equal(parsed.hasDesignRef, true);
  assert.equal(parsed.hasSection, true);
  assert.equal(parsed.designMdHint, 'DESIGN.md');
  assert.equal(parsed.projects.length, 1);
  assert.equal(parsed.projects[0].projectId, '3200697574328651803');
  assert.deepEqual(parsed.projects[0].nodeIds, [
    'node_2336923069135914676',
    'node-123',
    'screen123',
  ]);
  assert.deepEqual(parsed.projects[0].filePaths, ['screens/collapsed/Collapsed.html']);
});

test('parseStitchDesignReference handles sentence-ending punctuation, backticked URLs, and rejects unsafe IDs', () => {
  const body = `
Check https://stitch.google.com/projects/111?node-id=node_a.
And backticked \`https://stitch.google.com/projects/111?node-id=node_b\`!
Also classic https://stitch.google.com/projects/222/screens/scr_b.
Unsafe query values https://stitch.google.com/projects/111?node-id=--out&screen-id=%2e%2e%2fsibling
Unsafe project https://stitch.google.com/projects/-bad?node-id=node_c
`;
  const parsed = parseStitchDesignReference(body);
  assert.equal(parsed.hasDesignRef, true);
  assert.equal(parsed.hasSection, false);
  assert.equal(parsed.projects.length, 2);
  assert.equal(parsed.projects[0].projectId, '111');
  assert.deepEqual(parsed.projects[0].nodeIds, ['node_a', 'node_b']);
  assert.ok(!parsed.projects[0].urls.some((u) => u.includes('`') || u.endsWith('.')));
  assert.equal(parsed.projects[1].projectId, '222');
  assert.deepEqual(parsed.projects[1].nodeIds, ['scr_b']);

  // `DESIGN.md: \`none\`` should yield null
  const noneDesign = parseStitchDesignReference('## Design Reference\n- **DESIGN.md**: `none`\n');
  assert.equal(noneDesign.designMdHint, null);
  assert.equal(isValidStitchId('node_1'), true);
  assert.equal(isValidStitchId('--out'), false);
  assert.equal(isValidStitchId('../sibling'), false);
});

test('parseStitchDesignReference returns hasDesignRef false for non-UI issues', () => {
  const parsed = parseStitchDesignReference('## User Story\nFix database migration lock timeout.\n');
  assert.equal(parsed.hasDesignRef, false);
  assert.equal(parsed.hasSection, false);
  assert.deepEqual(parsed.projects, []);
  assert.equal(parsed.designMdHint, null);
});

test('extractRelativeHtmlAssets resolves sibling relative refs and ignores external or escaping paths', () => {
  const html = `
    <script src="https://cdn.tailwindcss.com"></script>
    <script src="../../tailwind.config.js?v=1"></script>
    <link rel="stylesheet" href="./local.css">
    <img src="../../images/current-navigate.jpg" />
    <img src="data:image/png;base64,AAAA" />
    <a href="../../../../etc/passwd">bad</a>
    <a href="/absolute/path.js">abs</a>
  `;
  const assets = extractRelativeHtmlAssets(html, 'screens/option-a/OptionA.html');
  assert.deepEqual(assets, [
    'tailwind.config.js',
    'screens/option-a/local.css',
    'images/current-navigate.jpg',
  ]);
});

test('resolveSafeScratchPath rejects traversal, absolute paths, and NUL bytes', () => {
  const base = '/tmp/nmg-scratch-safe';
  assert.equal(resolveSafeScratchPath(base, 'screens/home.html'), path.resolve(base, 'screens/home.html'));
  assert.throws(() => resolveSafeScratchPath(base, '../escape.html'), /escapes target directory/);
  assert.throws(() => resolveSafeScratchPath(base, '/etc/passwd'), /must be relative/);
  assert.throws(() => resolveSafeScratchPath(base, 'bad\0path.html'), /Invalid relative artifact path/);
});

test('probeStitchCli handles missing binary, ENOENT, stderr JSON auth errors, status failure, timeout, and authenticated states', () => {
  assert.equal(probeStitchCli({ hasBinary: () => false }).reason, 'missing_binary');

  const enoent = probeStitchCli({
    hasBinary: () => true,
    run: () => ({ status: null, error: { code: 'ENOENT' } }),
  });
  assert.equal(enoent.status, 'unavailable');
  assert.equal(enoent.reason, 'missing_binary');

  const stderrAuth = probeStitchCli({
    hasBinary: () => true,
    run: () => ({
      status: 1,
      stdout: '',
      stderr: JSON.stringify({ success: false, error: { code: 'AUTH_FAILED', message: 'Expired' } }),
    }),
  });
  assert.equal(stderrAuth.status, 'unauthenticated');
  assert.equal(stderrAuth.reason, 'auth_failed');

  const statusFailed = probeStitchCli({
    hasBinary: () => true,
    run: () => ({ status: 1, stdout: '', stderr: 'unexpected crash' }),
  });
  assert.equal(statusFailed.status, 'unavailable');
  assert.equal(statusFailed.reason, 'status_failed');

  const unauth = probeStitchCli({
    hasBinary: () => true,
    run: () => ({ status: 0, stdout: JSON.stringify({ authenticated: false }) }),
  });
  assert.equal(unauth.status, 'unauthenticated');

  const timedOut = probeStitchCli({
    hasBinary: () => true,
    run: () => ({ status: null, error: { code: 'ETIMEDOUT' } }),
  });
  assert.equal(timedOut.status, 'unavailable');
  assert.equal(timedOut.reason, 'status_timeout');

  const authed = probeStitchCli({
    hasBinary: () => true,
    run: () => ({
      status: 0,
      stdout: JSON.stringify({
        authenticated: true,
        user: 'dev@example.com',
        experiments: { canvas: true },
        canvas: { present: true },
      }),
    }),
  });
  assert.equal(authed.available, true);
  assert.equal(authed.status, 'authenticated');
  assert.equal(authed.user, 'dev@example.com');
  assert.equal(authed.canvasEnabled, true);
});

test('resolveStitchDesignReference short-circuits with zero subprocess calls on non-UI issues', () => {
  const repoDir = makeTempDir('nmg-stitch-nonui-');
  let invoked = false;
  try {
    const res = resolveStitchDesignReference({
      issueBody: '## User Story\nAdd retry backoff to worker queue.',
      projectRoot: repoDir,
      hasBinary: () => {
        invoked = true;
        return true;
      },
      run: () => {
        invoked = true;
        return { status: 0, stdout: '{}' };
      },
    });
    assert.equal(res.ok, true);
    assert.equal(res.exitCode, 0);
    assert.equal(res.status, 'no_design_ref');
    assert.equal(res.hasDesignRef, false);
    assert.equal(invoked, false);
  } finally {
    rmSync(repoDir, { recursive: true, force: true });
  }
});

test('resolveStitchDesignReference warns without failing when stitch CLI is missing and reports local fallback', () => {
  const repoDir = makeTempDir('nmg-stitch-fallback-');
  try {
    writeFileSync(path.join(repoDir, 'DESIGN.md'), '# Local Design\n');
    mkdirSync(path.join(repoDir, '.stitch'), { recursive: true });
    writeFileSync(path.join(repoDir, '.stitch', 'verify-capture.png'), 'png');

    const res = resolveStitchDesignReference({
      issueBody: '## Design Reference\n- **Project ID**: `3200697574328651803`\n',
      projectRoot: repoDir,
      hasBinary: () => false,
    });
    assert.equal(res.ok, true);
    assert.equal(res.exitCode, 0);
    assert.equal(res.status, 'unavailable');
    assert.equal(res.fallback, 'warn_only');
    assert.deepEqual(res.localFallback.designMd, ['DESIGN.md']);
    assert.deepEqual(res.localFallback.snapshots, ['.stitch/verify-capture.png']);
    assert.match(res.warning, /auto-merge remains allowed/);
  } finally {
    rmSync(repoDir, { recursive: true, force: true });
  }
});

test('resolveStitchDesignReference handles local-only Design Reference with and without local DESIGN.md', () => {
  const repoDir = makeTempDir('nmg-stitch-local-');
  try {
    const missingLocal = resolveStitchDesignReference({
      issueBody: '## Design Reference\n- **DESIGN.md**: `docs/DESIGN.md`\n',
      projectRoot: repoDir,
      hasBinary: () => {
        throw new Error('should not probe stitch CLI');
      },
    });
    assert.equal(missingLocal.status, 'local_only');
    assert.equal(missingLocal.warnings.length, 1);

    mkdirSync(path.join(repoDir, 'docs'), { recursive: true });
    writeFileSync(path.join(repoDir, 'docs', 'DESIGN.md'), '# Design\n');
    const foundLocal = resolveStitchDesignReference({
      issueBody: '## Design Reference\n- **DESIGN.md**: `docs/DESIGN.md`\n',
      projectRoot: repoDir,
      hasBinary: () => {
        throw new Error('should not probe stitch CLI');
      },
    });
    assert.equal(foundLocal.status, 'local_only');
    assert.deepEqual(foundLocal.localFallback.designMd, ['docs/DESIGN.md']);
    assert.equal(foundLocal.warnings.length, 0);
  } finally {
    rmSync(repoDir, { recursive: true, force: true });
  }
});

test('resolveStitchDesignReference fetches Canvas DESIGN.md, screen HTML, sibling assets, single-node fallback, and isolated default tmpdir', () => {
  const repoDir = makeTempDir('nmg-stitch-canvas-repo-');
  const tmpRoot = makeTempDir('nmg-stitch-tmproot-');
  const screenHtml =
    '<html><head><script src="../../tailwind.config.js"></script></head><body><img src="../../images/bg.jpg"><img src="../../images/restricted.jpg"></body></html>';

  const mockRun = (cmd, args, opts) => {
    assert.equal(cmd, 'stitch');
    assert.ok(opts?.timeout > 0);
    if (args[0] === 'status') {
      return {
        status: 0,
        stdout: JSON.stringify({
          authenticated: true,
          user: 'owner@example.com',
          experiments: { canvas: true },
          canvas: { present: true },
        }),
      };
    }
    if (args[0] === 'get' && args[1] === 'project') {
      // Omit projectType to exercise canvasEnabled fallback branch
      return { status: 0, stdout: JSON.stringify({ success: true, data: { title: 'MileDar Attribution' } }) };
    }
    if (args[0] === 'find' && args[1] === 'nodes') {
      return {
        status: 0,
        stdout: JSON.stringify({
          success: true,
          data: {
            items: [
              {
                id: 'node_1',
                type: 'screen',
                sourceType: 'SCREEN',
                title: 'Initial Load',
                sourceUri: 'screens/opt-a/Initial.html',
                width: 390,
                height: 884,
                deviceType: 'MOBILE',
              },
            ],
          },
        }),
      };
    }
    if (args[0] === 'get' && args[1] === 'node' && args[2] === 'node_single') {
      return {
        status: 0,
        stdout: JSON.stringify({
          success: true,
          data: { id: 'node_single', type: 'screen', title: 'Single Lookup', sourceUri: 'screens/missing/Gone.html' },
        }),
      };
    }
    if (args[0] === 'find' && args[1] === 'files') {
      return {
        status: 0,
        stdout: JSON.stringify({
          success: true,
          data: {
            items: [
              { path: 'DESIGN.md' },
              { path: 'screens/opt-a/Initial.html' },
              { path: 'tailwind.config.js' },
              { path: 'images/bg.jpg' },
              { path: 'images/restricted.jpg' },
            ],
          },
        }),
      };
    }
    if (args[0] === 'batch-get' && args[1] === 'file') {
      return {
        status: 0,
        stdout: JSON.stringify({
          success: true,
          data: {
            items: [
              { path: 'DESIGN.md', etag: '"e1"', content: '# Design Tokens\n- Primary: #1E3A5F\n' },
              { path: 'screens/opt-a/Initial.html', etag: '"e2"', content: screenHtml },
              { path: 'screens/missing/Gone.html', missing: true },
            ],
          },
        }),
      };
    }
    if (args[0] === 'get' && args[1] === 'file') {
      const rel = args[2];
      const dest = args[args.indexOf('--out') + 1];
      if (rel === 'images/restricted.jpg') {
        return {
          status: 1,
          stdout: JSON.stringify({ success: false, error: { code: 'PERMISSION_DENIED', message: 'Restricted' } }),
        };
      }
      writeFileSync(dest, `content:${rel}`);
      return { status: 0, stdout: JSON.stringify({ success: true, data: { path: rel } }) };
    }
    if (args[0] === 'url') {
      // Simulate url failure on node_single to exercise canonical URL fallback
      if (args[2] === 'node_single') return { status: 1, stderr: 'url unavailable' };
      return {
        status: 0,
        stdout: JSON.stringify({
          success: true,
          data: { url: `https://stitch.google.com/projects/3200697574328651803${args[1] === 'node' ? `?node-id=${args[2]}` : ''}` },
        }),
      };
    }
    throw new Error(`Unexpected stitch call: ${args.join(' ')}`);
  };

  try {
    const res = resolveStitchDesignReference({
      issueBody:
        '## Design Reference\n' +
        '- https://stitch.google.com/projects/3200697574328651803?node-id=node_1\n' +
        '- https://stitch.google.com/projects/3200697574328651803?node-id=node_single\n',
      projectRoot: repoDir,
      tmpdir: () => tmpRoot,
      hasBinary: () => true,
      run: mockRun,
    });

    assert.equal(res.ok, true);
    assert.equal(res.status, 'fetched');
    assert.ok(res.outDir.startsWith(path.join(tmpRoot, 'nmg-sdlc-stitch-')));
    const proj = res.projects[0];
    assert.equal(proj.screens.length, 2);
    assert.ok(existsSync(proj.designMdPath));
    assert.ok(existsSync(proj.screens[0].htmlPath));
    assert.equal(proj.screens[1].htmlPath, null);
    assert.equal(proj.screens[1].url, 'https://stitch.google.com/projects/3200697574328651803?node-id=node_single');
    assert.ok(proj.warnings.some((w) => w.includes('screens/missing/Gone.html')));
    assert.ok(proj.warnings.some((w) => w.includes('images/restricted.jpg') && w.includes('PERMISSION_DENIED')));
    assert.deepEqual(proj.assets.map((a) => a.path).sort(), ['images/bg.jpg', 'tailwind.config.js']);
    assert.equal(existsSync(path.join(repoDir, 'DESIGN.md')), false);
  } finally {
    rmSync(repoDir, { recursive: true, force: true });
    rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('fetchCanvasProject discovers all screens when nodeIds omitted, chunks >10 files, and rejects traversal item.path', () => {
  const repoDir = makeTempDir('nmg-stitch-chunk-repo-');
  const outDir = makeTempDir('nmg-stitch-chunk-out-');
  const batchCalls = [];
  const twelveNodes = Array.from({ length: 11 }, (_, idx) => ({
    id: `node_${idx + 1}`,
    type: 'screen',
    sourceType: 'SCREEN',
    title: `Screen ${idx + 1}`,
    sourceUri: `screens/s${idx + 1}.html`,
  }));

  try {
    const res = resolveStitchDesignReference({
      issueBody: 'https://stitch.google.com/projects/555',
      projectRoot: repoDir,
      outDir,
      hasBinary: () => true,
      run: (_cmd, args) => {
        if (args[0] === 'status') return { status: 0, stdout: JSON.stringify({ authenticated: true, experiments: { canvas: true } }) };
        if (args[0] === 'get' && args[1] === 'project') return { status: 0, stdout: JSON.stringify({ success: true, data: { projectType: 'DESIGN_V2' } }) };
        if (args[0] === 'find' && args[1] === 'nodes') return { status: 0, stdout: JSON.stringify({ success: true, data: { items: twelveNodes } }) };
        if (args[0] === 'find' && args[1] === 'files') return { status: 0, stdout: JSON.stringify({ success: true, data: { items: [{ path: 'DESIGN.md' }] } }) };
        if (args[0] === 'batch-get') {
          const paths = args.slice(2, args.indexOf('--allow-missing'));
          batchCalls.push(paths);
          return {
            status: 0,
            stdout: JSON.stringify({
              success: true,
              data: { items: paths.map((p) => ({ path: p, content: `<html>${p}</html>` })) },
            }),
          };
        }
        return { status: 0, stdout: JSON.stringify({ success: true, data: { url: 'https://stitch.google.com/projects/555' } }) };
      },
    });
    assert.equal(res.status, 'fetched');
    assert.equal(res.projects[0].screens.length, 11);
    assert.equal(batchCalls.length, 2, '12 files (DESIGN.md + 11 screens) must chunk into 2 batch-get calls');
    assert.equal(batchCalls[0].length, 10);
    assert.equal(batchCalls[1].length, 2);

    // Malicious item.path traversal from server response returns structured fetch_error
    const traversalRes = resolveStitchDesignReference({
      issueBody: 'https://stitch.google.com/projects/555',
      projectRoot: repoDir,
      outDir,
      hasBinary: () => true,
      run: (_cmd, args) => {
        if (args[0] === 'status') return { status: 0, stdout: JSON.stringify({ authenticated: true }) };
        if (args[0] === 'get' && args[1] === 'project') return { status: 0, stdout: JSON.stringify({ success: true, data: { projectType: 'DESIGN_V2' } }) };
        if (args[0] === 'find' && args[1] === 'nodes') return { status: 0, stdout: JSON.stringify({ success: true, data: { items: [twelveNodes[0]] } }) };
        if (args[0] === 'find' && args[1] === 'files') return { status: 0, stdout: JSON.stringify({ success: true, data: { items: [] } }) };
        if (args[0] === 'batch-get') {
          return { status: 0, stdout: JSON.stringify({ success: true, data: { items: [{ path: '../../escape.html', content: 'x' }] } }) };
        }
        return { status: 0, stdout: '{}' };
      },
    });
    assert.equal(traversalRes.ok, false);
    assert.equal(traversalRes.exitCode, 1);
    assert.equal(traversalRes.status, 'fetch_error');
    assert.match(traversalRes.error, /escapes target directory/);
  } finally {
    rmSync(repoDir, { recursive: true, force: true });
    rmSync(outDir, { recursive: true, force: true });
  }
});

test('Canvas error and mid-fetch auth rejection paths degrade cleanly', () => {
  const repoDir = makeTempDir('nmg-stitch-err-repo-');
  const outDir = makeTempDir('nmg-stitch-err-out-');
  const authErr = { status: 1, stderr: JSON.stringify({ success: false, error: { code: 'CANVAS_AUTH_REJECTED', message: 'Expired' } }) };
  const okStatus = { status: 0, stdout: JSON.stringify({ authenticated: true, experiments: { canvas: true } }) };
  const okCanvasProj = { status: 0, stdout: JSON.stringify({ success: true, data: { projectType: 'DESIGN_V2' } }) };

  try {
    // Project NOT_FOUND
    const missingProj = resolveStitchDesignReference({
      issueBody: 'https://stitch.google.com/projects/999',
      projectRoot: repoDir,
      outDir,
      hasBinary: () => true,
      run: (_cmd, args) =>
        args[0] === 'status'
          ? okStatus
          : { status: 1, stdout: JSON.stringify({ success: false, error: { code: 'NOT_FOUND', message: 'Missing' } }) },
    });
    assert.equal(missingProj.status, 'fetch_error');
    assert.equal(missingProj.exitCode, 1);

    // Mid-fetch auth failure on get project
    const projAuth = resolveStitchDesignReference({
      issueBody: 'https://stitch.google.com/projects/3200',
      projectRoot: repoDir,
      outDir,
      hasBinary: () => true,
      run: (_cmd, args) => (args[0] === 'status' ? okStatus : authErr),
    });
    assert.equal(projAuth.status, 'unauthenticated');
    assert.equal(projAuth.exitCode, 0);

    // Mid-fetch auth failures inside fetchCanvasProject (find nodes, find files, get node, batch-get, sibling get file)
    for (const failStage of ['find-nodes', 'find-files', 'get-node', 'batch-get', 'get-file']) {
      const res = resolveStitchDesignReference({
        issueBody:
          failStage === 'get-node'
            ? 'https://stitch.google.com/projects/3200?node-id=node_missing'
            : 'https://stitch.google.com/projects/3200',
        projectRoot: repoDir,
        outDir,
        hasBinary: () => true,
        run: (_cmd, args) => {
          if (args[0] === 'status') return okStatus;
          if (args[0] === 'get' && args[1] === 'project') return okCanvasProj;
          if (args[0] === 'find' && args[1] === 'nodes') {
            if (failStage === 'find-nodes') return authErr;
            return {
              status: 0,
              stdout: JSON.stringify({
                success: true,
                data: { items: [{ id: 'node_1', type: 'screen', sourceUri: 'screens/a.html' }] },
              }),
            };
          }
          if (args[0] === 'find' && args[1] === 'files') {
            if (failStage === 'find-files') return authErr;
            return { status: 0, stdout: JSON.stringify({ success: true, data: { items: [{ path: 'tailwind.config.js' }] } }) };
          }
          if (args[0] === 'get' && args[1] === 'node') return authErr;
          if (args[0] === 'batch-get') {
            if (failStage === 'batch-get') return authErr;
            return { status: 0, stdout: JSON.stringify({ success: true, data: { items: [{ path: 'screens/a.html', content: '<html/>' }] } }) };
          }
          if (args[0] === 'get' && args[1] === 'file') return authErr;
          return { status: 0, stdout: '{}' };
        },
      });
      assert.equal(res.status, 'unauthenticated', `Expected unauthenticated for stage ${failStage}`);
      assert.equal(res.exitCode, 0);
    }

    // Non-auth errors on find nodes, missing requested nodes, and batch-get
    for (const failStage of ['find-nodes', 'missing-nodes', 'batch-get']) {
      const res = resolveStitchDesignReference({
        issueBody:
          failStage === 'missing-nodes'
            ? 'https://stitch.google.com/projects/3200?node-id=node_missing'
            : 'https://stitch.google.com/projects/3200',
        projectRoot: repoDir,
        outDir,
        hasBinary: () => true,
        run: (_cmd, args) => {
          if (args[0] === 'status') return okStatus;
          if (args[0] === 'get' && args[1] === 'project') return okCanvasProj;
          if (args[0] === 'find' && args[1] === 'nodes') {
            if (failStage === 'find-nodes') return { status: 1, stderr: 'network error' };
            return {
              status: 0,
              stdout: JSON.stringify({
                success: true,
                data: { items: failStage === 'missing-nodes' ? [] : [{ id: 'node_1', type: 'screen', sourceUri: 'screens/a.html' }] },
              }),
            };
          }
          if (args[0] === 'find' && args[1] === 'files') return { status: 0, stdout: JSON.stringify({ success: true, data: { items: [] } }) };
          if (args[0] === 'get' && args[1] === 'node') return { status: 1, stdout: JSON.stringify({ success: false, error: { code: 'NOT_FOUND' } }) };
          if (args[0] === 'batch-get') return { status: 1, stderr: 'batch failure' };
          return { status: 0, stdout: '{}' };
        },
      });
      assert.equal(res.status, 'fetch_error', `Expected fetch_error for stage ${failStage}`);
      assert.equal(res.exitCode, 1);
    }
  } finally {
    rmSync(repoDir, { recursive: true, force: true });
    rmSync(outDir, { recursive: true, force: true });
  }
});

test('fetchClassicProject handles happy path, all-screens discovery, get-screen fallback, auth errors, and total download failure', () => {
  const repoDir = makeTempDir('nmg-stitch-classic-repo-');
  const outDir = makeTempDir('nmg-stitch-classic-out-');
  const okStatus = { status: 0, stdout: JSON.stringify({ authenticated: true }) };
  const okClassicProj = { status: 0, stdout: JSON.stringify({ success: true, data: { title: 'Legacy UI', projectType: 'CLASSIC' } }) };
  const authErr = { status: 1, stdout: JSON.stringify({ success: false, error: { code: 'AUTH_FAILED', message: 'Expired' } }) };

  try {
    // Happy path with all-screens discovery (no nodeIds specified)
    const happy = resolveStitchDesignReference({
      issueBody: 'https://stitch.google.com/projects/777',
      projectRoot: repoDir,
      outDir,
      hasBinary: () => true,
      run: (_cmd, args) => {
        if (args[0] === 'status') return okStatus;
        if (args[0] === 'get' && args[1] === 'project') return okClassicProj;
        if (args[0] === 'find' && args[1] === 'screens') {
          return { status: 0, stdout: JSON.stringify({ success: true, data: { items: [{ id: 'scr_1', title: 'Login' }] } }) };
        }
        if (args[0] === 'download' && args[1] === 'screen') {
          const destDir = args[args.indexOf('--output') + 1];
          assert.ok(destDir.includes(`${path.sep}screens${path.sep}scr_1`));
          const htmlPath = path.join(destDir, 'scr_1.html');
          const imagePath = path.join(destDir, 'scr_1.png');
          writeFileSync(htmlPath, '<html></html>');
          writeFileSync(imagePath, 'png');
          return { status: 0, stdout: JSON.stringify({ success: true, data: { htmlPath, imagePath } }) };
        }
        return { status: 0, stdout: JSON.stringify({ success: true, data: { url: 'https://stitch.google.com/projects/777' } }) };
      },
    });
    assert.equal(happy.status, 'fetched');
    assert.equal(happy.projects[0].projectType, 'CLASSIC');
    assert.ok(existsSync(happy.projects[0].screens[0].imagePath));

    // Total download failure fails closed with fetch_error (not silent fetched)
    const dlFail = resolveStitchDesignReference({
      issueBody: 'https://stitch.google.com/projects/777/screens/scr_1',
      projectRoot: repoDir,
      outDir,
      hasBinary: () => true,
      run: (_cmd, args) => {
        if (args[0] === 'status') return okStatus;
        if (args[0] === 'get' && args[1] === 'project') return okClassicProj;
        if (args[0] === 'find' && args[1] === 'screens') return { status: 0, stdout: JSON.stringify({ success: true, data: { items: [{ id: 'scr_1' }] } }) };
        if (args[0] === 'download') return { status: 1, stderr: 'download error' };
        return { status: 0, stdout: '{}' };
      },
    });
    assert.equal(dlFail.status, 'fetch_error');
    assert.equal(dlFail.exitCode, 1);

    // Classic find-screens / get-screen / download auth failures degrade to unauthenticated
    for (const failStage of ['find-screens', 'get-screen', 'download']) {
      const res = resolveStitchDesignReference({
        issueBody:
          failStage === 'get-screen'
            ? 'https://stitch.google.com/projects/777/screens/scr_missing'
            : 'https://stitch.google.com/projects/777/screens/scr_1',
        projectRoot: repoDir,
        outDir,
        hasBinary: () => true,
        run: (_cmd, args) => {
          if (args[0] === 'status') return okStatus;
          if (args[0] === 'get' && args[1] === 'project') return okClassicProj;
          if (args[0] === 'find' && args[1] === 'screens') {
            if (failStage === 'find-screens') return authErr;
            return { status: 0, stdout: JSON.stringify({ success: true, data: { items: failStage === 'get-screen' ? [] : [{ id: 'scr_1' }] } }) };
          }
          if (args[0] === 'get' && args[1] === 'screen') return authErr;
          if (args[0] === 'download') return authErr;
          return { status: 0, stdout: '{}' };
        },
      });
      assert.equal(res.status, 'unauthenticated', `Expected unauthenticated for classic stage ${failStage}`);
    }

    // Classic missing screen & find-screens non-auth failure -> fetch_error
    for (const failStage of ['find-screens', 'missing-screen']) {
      const res = resolveStitchDesignReference({
        issueBody: 'https://stitch.google.com/projects/777/screens/scr_missing',
        projectRoot: repoDir,
        outDir,
        hasBinary: () => true,
        run: (_cmd, args) => {
          if (args[0] === 'status') return okStatus;
          if (args[0] === 'get' && args[1] === 'project') return okClassicProj;
          if (args[0] === 'find' && args[1] === 'screens') {
            return failStage === 'find-screens'
              ? { status: 1, stderr: 'server error' }
              : { status: 0, stdout: JSON.stringify({ success: true, data: { items: [] } }) };
          }
          return { status: 1, stdout: JSON.stringify({ success: false, error: { code: 'NOT_FOUND' } }) };
        },
      });
      assert.equal(res.status, 'fetch_error');
      assert.equal(res.exitCode, 1);
    }
  } finally {
    rmSync(repoDir, { recursive: true, force: true });
    rmSync(outDir, { recursive: true, force: true });
  }
});

test('runCli validates flags, injects cwd, guards directory/NUL --issue-body, and fetches GitHub issue via REST API', () => {
  const repoDir = makeTempDir('nmg-stitch-cli-');
  try {
    const helpOut = makeStream();
    assert.equal(runCli(['--help'], { stdout: helpOut }), 0);
    assert.match(helpOut.toString(), /stitch-design-ref\.mjs/);

    const errStream = makeStream();
    assert.equal(runCli([], { stderr: errStream }), 2);
    assert.equal(runCli(['--unknown-flag'], { stderr: errStream }), 2);
    assert.equal(runCli(['--issue', 'abc'], { stderr: errStream }), 2);
    assert.equal(runCli(['--issue-body', 'hi', '--timeout-sec', '0'], { stderr: errStream }), 2);

    // Passing existing directory path or NUL byte to --issue-body must not throw EISDIR or ERR_INVALID_ARG_VALUE
    const dirOut = makeStream();
    assert.equal(runCli(['--issue-body', '.', '--project', repoDir], { cwd: repoDir, stdout: dirOut }), 0);
    assert.equal(JSON.parse(dirOut.toString()).status, 'no_design_ref');

    const nulOut = makeStream();
    assert.equal(runCli(['--issue-body', 'text\0with-nul', '--project', repoDir], { cwd: repoDir, stdout: nulOut }), 0);
    assert.equal(JSON.parse(nulOut.toString()).status, 'no_design_ref');

    // Inline --issue-body with Stitch URL
    const inlineOut = makeStream();
    assert.equal(
      runCli(['--issue-body', 'See https://stitch.google.com/projects/3200?node-id=node_9.', '--parse-only'], {
        cwd: repoDir,
        stdout: inlineOut,
      }),
      0,
    );
    assert.deepEqual(JSON.parse(inlineOut.toString()).parsed.projects[0].nodeIds, ['node_9']);

    // --issue uses git remote + gh api REST only
    const issueOut = makeStream();
    const code = runCli(['--issue', '863', '--project', '.', '--parse-only'], {
      cwd: repoDir,
      stdout: issueOut,
      run: (cmd, args) => {
        if (cmd === 'git') return { status: 0, stdout: 'git@github.com:Nunley-Media-Group/nmg-sdlc.git\n' };
        if (cmd === 'gh') {
          assert.equal(args[0], 'api');
          assert.ok(args.includes('repos/Nunley-Media-Group/nmg-sdlc/issues/863'));
          return {
            status: 0,
            stdout: JSON.stringify({
              body: '## Design Reference\n- [Canvas](https://stitch.google.com/projects/3200697574328651803?node-id=node_99)\n',
            }),
          };
        }
        throw new Error(`Unexpected command ${cmd}`);
      },
    });
    assert.equal(code, 0);
    assert.deepEqual(JSON.parse(issueOut.toString()).parsed.projects[0].nodeIds, ['node_99']);

    // --issue-body reading from relative file path resolved against injected cwd
    writeFileSync(path.join(repoDir, 'issue.md'), 'Plain backend issue with no design ref.');
    const fileOut = makeStream();
    assert.equal(runCli(['--issue-body', 'issue.md', '--project', '.'], { cwd: repoDir, stdout: fileOut }), 0);
    assert.equal(JSON.parse(fileOut.toString()).status, 'no_design_ref');

    // Unresolved git remote fails with exit 2
    const badRemoteOut = makeStream();
    assert.equal(
      runCli(['--issue', '863', '--project', repoDir], {
        cwd: repoDir,
        stdout: badRemoteOut,
        run: () => ({ status: 1, stderr: 'not a git repo' }),
      }),
      2,
    );
    assert.equal(JSON.parse(badRemoteOut.toString()).status, 'issue_fetch_failed');
  } finally {
    rmSync(repoDir, { recursive: true, force: true });
  }
});

test('findLocalDesignArtifacts ignores traversal hints and directories safely', () => {
  const repoDir = makeTempDir('nmg-stitch-local-safe-');
  try {
    mkdirSync(path.join(repoDir, 'DESIGN.md')); // directory named DESIGN.md must be ignored
    const res = findLocalDesignArtifacts(repoDir, '../../etc/passwd');
    assert.deepEqual(res.designMd, []);
  } finally {
    rmSync(repoDir, { recursive: true, force: true });
  }
});

test('skills and templates include required Stitch Design Reference & fallback contracts', () => {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
  const featureTpl = readFileSync(path.join(repoRoot, 'skills/sdlc-draft-issue/references/feature-template.md'), 'utf8');
  const bugTpl = readFileSync(path.join(repoRoot, 'skills/sdlc-draft-issue/references/bug-template.md'), 'utf8');
  const reviewerPrompt = readFileSync(path.join(repoRoot, 'skills/sdlc-deliver/references/reviewer-prompt.md'), 'utf8');
  const verifyStd = readFileSync(path.join(repoRoot, 'skills/sdlc-deliver/references/verification-standards.md'), 'utf8');
  const prTpl = readFileSync(path.join(repoRoot, 'skills/sdlc-deliver/references/pr-template.md'), 'utf8');
  const onboardReview = readFileSync(path.join(repoRoot, 'skills/sdlc-onboard/templates/REVIEW.md'), 'utf8');

  assert.match(featureTpl, /## Design Reference/);
  assert.match(bugTpl, /## Design Reference/);
  assert.match(reviewerPrompt, /Design Reference & Token Fidelity/);
  assert.match(verifyStd, /Stitch Canvas & `DESIGN\.md` Visual Parity/);
  assert.match(verifyStd, /stitch serve/);
  assert.match(verifyStd, /auto-merge/);
  assert.match(prTpl, /Design Reference \/ Stitch Parity/);
  assert.match(onboardReview, /Design reference parity/);
});

test('AC2: parseStitchDesignReference parses optional ETag columns and inline tokens backward-compatibly', () => {
  const tableBody = `## Design Reference
- **Stitch Project**: \`3200697574328651803\`

| Node / Screen ID | Title / State Variant | Revision / ETag | Canvas Link |
| --- | --- | --- | --- |
| \`node_a\` | Initial Load (\`screens/a.html\`) | \`"etag-v1"\` | [Open](https://stitch.google.com/projects/3200697574328651803?node-id=node_a) |
| \`node_b\` | Empty State (\`screens/b.html\`) | N/A | [Open](https://stitch.google.com/projects/3200697574328651803?node-id=node_b) |
`;
  const parsedTable = parseStitchDesignReference(tableBody);
  assert.equal(parsedTable.projects[0].nodeEtags.node_a, '"etag-v1"');
  assert.equal(parsedTable.projects[0].fileEtags['screens/a.html'], '"etag-v1"');
  assert.equal(parsedTable.projects[0].nodeEtags.node_b, undefined);

  const inlineBody = `## Design Reference
- **Stitch Project**: \`3200697574328651803\`
- **ETag**: \`"solo-v3"\`
- [Home](https://stitch.google.com/projects/3200697574328651803?node-id=node_solo) \`screens/solo.html\`
`;
  const parsedInline = parseStitchDesignReference(inlineBody);
  assert.equal(parsedInline.projects[0].nodeEtags.node_solo, '"solo-v3"');
  assert.equal(parsedInline.projects[0].fileEtags['screens/solo.html'], '"solo-v3"');

  const legacyBody = `## Design Reference
| Node / Screen ID | Title | Canvas Link |
| --- | --- | --- |
| \`node_legacy\` | Home | [Open](https://stitch.google.com/projects/3200697574328651803?node-id=node_legacy) |
`;
  const parsedLegacy = parseStitchDesignReference(legacyBody);
  assert.deepEqual(parsedLegacy.projects[0].nodeEtags, {});
  assert.equal(normalizeEtag('  `"v1"` '), '"v1"');
  assert.equal(normalizeEtag('N/A'), null);
  assert.equal(etagsMatch('"v1"', 'v1'), true);
  assert.equal(etagsMatch('"v1"', '"v2"'), false);
  assert.equal(isBaselinePath('.baselines/screens/a.html'), true);
  assert.equal(isBaselinePath('screens/../.baselines/screens/a.html'), true);
  assert.equal(isBaselinePath('.baselines/../screens/a.html'), false);
  assert.equal(isBaselinePath(''), false);
  assert.equal(isBaselinePath('screens/a.html'), false);
  assert.equal(validateBaselineSlotPath('.baselines/screens/a.html'), '.baselines/screens/a.html');
  assert.equal(validateBaselineSlotPath('.baselines/../screens/a.html'), null);
  assert.equal(validateBaselineSlotPath('.baselines/manifest.json'), null);
  assert.equal(validateBaselineSlotPath('screens/a.html'), null);

  // Bold inline ETag and bare Stitch URL node-id inline ETag
  const sameLineBody = `## Design Reference
- **Stitch Project**: \`3200697574328651803\`
- \`node_a\` (**ETag**: \`"inline-a"\`)
- [Screen](https://stitch.google.com/projects/3200697574328651803?node-id=8f3a12bc) (etag: "inline-b")
`;
  const parsedSameLine = parseStitchDesignReference(sameLineBody);
  assert.equal(parsedSameLine.projects[0].nodeEtags.node_a, '"inline-a"');
  assert.equal(parsedSameLine.projects[0].nodeEtags['8f3a12bc'], '"inline-b"');
});

test('AC2: resolveStitchDesignReference resolves live match, off-canvas baseline via manifest, cleared skip, and missing baseline warning', () => {
  const repoDir = makeTempDir('nmg-stitch-etag-repo-');
  const outDir = makeTempDir('nmg-stitch-etag-out-');
  const okStatus = { status: 0, stdout: JSON.stringify({ authenticated: true, experiments: { canvas: true } }) };
  const okProj = { status: 0, stdout: JSON.stringify({ success: true, data: { projectType: 'DESIGN_V2' } }) };

  const makeMockRun = ({ liveEtag, filesList, fileContents }) => (_cmd, args) => {
    if (args[0] === 'status') return okStatus;
    if (args[0] === 'get' && args[1] === 'project') return okProj;
    if (args[0] === 'find' && args[1] === 'nodes') {
      return {
        status: 0,
        stdout: JSON.stringify({
          success: true,
          data: {
            items: [
              { id: 'node_home', type: 'screen', title: 'Home', sourceUri: 'screens/home.html' },
              { id: 'node_base_ignored', type: 'screen', title: 'Ignored', sourceUri: '.baselines/screens/home.html' },
            ],
          },
        }),
      };
    }
    if (args[0] === 'find' && args[1] === 'files') {
      return { status: 0, stdout: JSON.stringify({ success: true, data: { items: filesList.map((p) => ({ path: p })) } }) };
    }
    if (args[0] === 'batch-get' && args[1] === 'file') {
      return {
        status: 0,
        stdout: JSON.stringify({
          success: true,
          data: { items: [{ path: 'screens/home.html', etag: liveEtag, content: '<html>LIVE-FUTURE</html>' }] },
        }),
      };
    }
    if (args[0] === 'get' && args[1] === 'file') {
      const target = args[2];
      const entry = fileContents[target];
      if (!entry) return { status: 0, stdout: JSON.stringify({ success: true, data: { missing: true } }) };
      return { status: 0, stdout: JSON.stringify({ success: true, data: { path: target, ...entry } }) };
    }
    return { status: 0, stdout: JSON.stringify({ success: true, data: { url: 'https://stitch.google.com/projects/3200?node-id=node_home' } }) };
  };

  const issueBody = `## Design Reference
- **Stitch Project**: \`3200\`
| Node / Screen ID | Title | ETag | Canvas Link |
| --- | --- | --- | --- |
| \`node_home\` | Home | \`"e1"\` | [Open](https://stitch.google.com/projects/3200?node-id=node_home) |
`;

  try {
    // 1. Live ETag matches pinned ETag -> live, divergedByFutureIssue: false
    const matched = resolveStitchDesignReference({
      issueBody,
      issueNumber: 1013,
      projectRoot: repoDir,
      outDir,
      hasBinary: () => true,
      run: makeMockRun({ liveEtag: '"e1"', filesList: ['screens/home.html'], fileContents: {} }),
    });
    assert.equal(matched.projects[0].screens[0].baselineSource, 'live');
    assert.equal(matched.projects[0].screens[0].liveEtag, '"e1"');
    assert.equal(matched.projects[0].screens[0].pinnedEtag, '"e1"');
    assert.equal(matched.projects[0].screens[0].divergedByFutureIssue, false);

    // 2. Live ETag diverged + matching manifest entry -> resolves off_canvas_baseline
    const baselineRes = resolveStitchDesignReference({
      issueBody,
      issueNumber: 1013,
      projectRoot: repoDir,
      outDir,
      hasBinary: () => true,
      run: makeMockRun({
        liveEtag: '"e2"',
        filesList: ['screens/home.html', '.baselines/manifest.json', '.baselines/screens/home.html'],
        fileContents: {
          '.baselines/manifest.json': {
            etag: '"m1"',
            content: JSON.stringify({
              schemaVersion: 1,
              entries: [
                {
                  issueNumber: 1013,
                  nodeId: 'node_home',
                  sourceUri: 'screens/home.html',
                  etag: '"e1"',
                  slotPath: '.baselines/screens/home.html',
                  status: 'active',
                },
              ],
            }),
          },
          '.baselines/screens/home.html': {
            etag: '"server-copy-etag"',
            content: '<html>BASELINE-E1</html>',
          },
        },
      }),
    });
    const baseScreen = baselineRes.projects[0].screens[0];
    assert.equal(baseScreen.baselineSource, 'off_canvas_baseline');
    assert.equal(baseScreen.divergedByFutureIssue, true);
    assert.equal(baseScreen.liveEtag, '"e2"');
    assert.equal(baseScreen.pinnedEtag, '"e1"');
    assert.equal(baseScreen.baselineSlotPath, '.baselines/screens/home.html');
    assert.equal(readFileSync(baseScreen.htmlPath, 'utf8'), '<html>BASELINE-E1</html>');
    assert.equal(readFileSync(baseScreen.liveHtmlPath, 'utf8'), '<html>LIVE-FUTURE</html>');

    // 3. Live ETag diverged + cleared baseline + issue-<N> embedded metadata fallback
    const fallbackRes = resolveStitchDesignReference({
      issueBody,
      issueNumber: 1013,
      projectRoot: repoDir,
      outDir,
      hasBinary: () => true,
      run: makeMockRun({
        liveEtag: '"e2"',
        filesList: ['screens/home.html', '.baselines/screens/home.html', '.baselines/issue-1013/screens/home.html'],
        fileContents: {
          '.baselines/screens/home.html': { etag: '"e1"', content: '<!-- cleared -->' },
          '.baselines/issue-1013/screens/home.html': {
            etag: '"srv"',
            content: '<!-- nmg-stitch-baseline: {"etag":"e1"} --><html>ISSUE-FALLBACK</html>',
          },
        },
      }),
    });
    assert.equal(fallbackRes.projects[0].screens[0].baselineSource, 'off_canvas_baseline');
    assert.equal(fallbackRes.projects[0].screens[0].baselineSlotPath, '.baselines/issue-1013/screens/home.html');

    // 4. Live ETag diverged + no matching baseline -> warns and stays live with divergedByFutureIssue: true
    const missingBase = resolveStitchDesignReference({
      issueBody,
      issueNumber: 1013,
      projectRoot: repoDir,
      outDir,
      hasBinary: () => true,
      run: makeMockRun({ liveEtag: '"e2"', filesList: ['screens/home.html'], fileContents: {} }),
    });
    assert.equal(missingBase.projects[0].screens[0].baselineSource, 'live');
    assert.equal(missingBase.projects[0].screens[0].divergedByFutureIssue, true);
    assert.ok(missingBase.warnings.some((w) => w.includes('no matching off-canvas baseline')));

    // 5. Malicious manifest slotPath escaping .baselines/ and conflicting active entry must be rejected/skipped
    const evilManifestRes = resolveStitchDesignReference({
      issueBody,
      issueNumber: 1013,
      projectRoot: repoDir,
      outDir,
      hasBinary: () => true,
      run: makeMockRun({
        liveEtag: '"e2"',
        filesList: ['screens/home.html', '.baselines/manifest.json', '.baselines/screens/home.html', '.baselines/../screens/home.html'],
        fileContents: {
          '.baselines/manifest.json': {
            etag: '"m2"',
            content: JSON.stringify({
              schemaVersion: 1,
              entries: [
                {
                  issueNumber: 1013,
                  nodeId: 'node_home',
                  sourceUri: 'screens/home.html',
                  etag: '"e1"',
                  slotPath: '.baselines/../screens/home.html',
                  status: 'active',
                },
                {
                  issueNumber: 9999,
                  nodeId: 'node_other',
                  sourceUri: 'screens/other.html',
                  etag: '"e9"',
                  slotPath: '.baselines/screens/home.html',
                  status: 'active',
                },
              ],
            }),
          },
          '.baselines/screens/home.html': {
            etag: '"srv"',
            content: '<!-- nmg-stitch-baseline: {"etag":"e1"} --><html>WRONG-OWNER</html>',
          },
        },
      }),
    });
    assert.equal(evilManifestRes.projects[0].screens[0].baselineSource, 'live');
    assert.equal(readFileSync(evilManifestRes.projects[0].screens[0].htmlPath, 'utf8'), '<html>LIVE-FUTURE</html>');
  } finally {
    rmSync(repoDir, { recursive: true, force: true });
    rmSync(outDir, { recursive: true, force: true });
  }
});
