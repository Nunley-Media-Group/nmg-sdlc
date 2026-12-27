import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  STITCH_CONTRACT_SCHEMA_VERSION,
  auditStitchHygiene,
  buildExtractionScript,
  contrastRatio,
  evaluateComplianceInvariants,
  parseCssColorToRgba,
  sortContractDeterministically,
  validateContract,
  validateScreenRegistry,
} from '../lib/stitch-contract.mjs';
import {
  DEFAULT_LARGE_RESPONSE_THRESHOLD,
  extractContracts,
  parseJsExecOutput,
  parseViewport,
  runCli,
} from '../stitch-extract-contract.mjs';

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

function makeTempDir(prefix = 'stitch-contract-test-') {
  return mkdtempSync(path.join(tmpdir(), prefix));
}

test('validateContract accepts valid v1 contracts and rejects timestamps or invalid fields', () => {
  const valid = {
    schemaVersion: STITCH_CONTRACT_SCHEMA_VERSION,
    screenId: 'home',
    surface: 'ios',
    viewport: { width: 390, height: 844 },
    fonts: [{ family: 'Inter', weight: '400', style: 'normal', status: 'loaded' }],
    palette: [{ hex: '#1E3A5F', count: 3 }],
    elements: [{ id: 'btn_go', bbox: { x: 20, y: 700, width: 350, height: 48 } }],
    compliance: { violations: [], warnings: [] },
  };
  assert.deepEqual(validateContract(valid), { valid: true, errors: [] });

  const withTimestamp = { ...valid, extractedAt: '2026-12-27T00:00:00Z' };
  const tsRes = validateContract(withTimestamp);
  assert.equal(tsRes.valid, false);
  assert.match(tsRes.errors.join(' '), /extractedAt/);

  const bad = validateContract({
    schemaVersion: 2,
    screenId: '',
    surface: 'smartwatch',
    viewport: { width: 0, height: -1 },
    elements: [{ id: 'x', bbox: { x: 0, y: 0, width: -5, height: 10 } }],
    fonts: 'nope',
    palette: null,
    compliance: {},
  });
  assert.equal(bad.valid, false);
  assert.ok(bad.errors.length >= 6);
});

test('validateScreenRegistry validates schema, masks, duplicates, and competing candidates', () => {
  const good = {
    schemaVersion: 1,
    screens: [
      {
        screenId: 'route-results',
        nodeId: 'node_101',
        title: 'Route Results v2 — Weather & Timing',
        viewport: { width: 390, height: 844 },
        sourceUri: 'screens/route-results.html',
        surface: 'ios',
        masks: [
          { x: 0, y: 0, width: 1, height: 0.08, normalized: true, reason: 'Dynamic status bar clock' },
          { x: 0, y: 744, width: 390, height: 100, normalized: false, reason: 'Live radar tiles' },
        ],
      },
    ],
  };
  assert.deepEqual(validateScreenRegistry(good), { valid: true, errors: [] });

  const bad = validateScreenRegistry({
    screens: [
      {
        screenId: 'home',
        nodeId: 'node_dup',
        viewport: { width: 390, height: 844 },
        sourceUri: '../escape.html',
        masks: [{ x: 0.8, y: 0, width: 0.5, height: 0.2, normalized: true, reason: '' }],
      },
      {
        screenId: 'home',
        nodeId: 'node_dup',
        candidateNodeIds: ['node_alt'],
        viewport: { width: 390, height: 844 },
        masks: [{ x: 300, y: 0, width: 150, height: 50, normalized: false, reason: 'Overflow' }],
      },
      {
        screenId: 'bad-node',
        nodeId: '--unsafe',
        viewport: { width: 0, height: 844 },
      },
    ],
  });
  assert.equal(bad.valid, false);
  const joined = bad.errors.join('\n');
  assert.match(joined, /Duplicate screenId "home"/);
  assert.match(joined, /Duplicate nodeId "node_dup"/);
  assert.match(joined, /competing candidateNodeIds/);
  assert.match(joined, /safe relative path/);
  assert.match(joined, /reason must be a non-empty string/);
  assert.match(joined, /normalized bounds must stay within/);
  assert.match(joined, /pixel bounds exceed viewport/);
  assert.match(joined, /must be a valid Stitch identifier/);
  assert.match(joined, /sourceUri or surface/);
});

test('auditStitchHygiene avoids false positives on canonical standalone v2 titles', () => {
  const registry = {
    screens: [
      { screenId: 'route-results', nodeId: 'node_rr', viewport: { width: 390, height: 844 }, sourceUri: 'screens/route-results.html' },
      { screenId: 'folder-view', nodeId: 'node_fv', viewport: { width: 390, height: 844 }, sourceUri: 'screens/folder-altitude.html' },
    ],
  };
  const nodes = [
    { id: 'node_rr', type: 'screen', title: 'Route Results v2 — Weather & Timing', sourceUri: 'screens/route-results.html' },
    { id: 'node_fv', type: 'screen', title: 'Bold Folder Copyright & Altitude', sourceUri: 'screens/folder-altitude.html' },
    { id: 'node_note', type: 'note', title: '' },
  ];
  const res = auditStitchHygiene({ nodes, registry });
  assert.equal(res.ok, true);
  assert.equal(res.violations.length, 0);
  assert.equal(res.summary.screenNodes, 2);

  // Regression: descriptive "Night Weather Variant" and "Copy Link" are not competing candidates.
  const descNodes = [
    { id: 'node_splash', type: 'screen', title: 'Splash Screen — Night Weather Variant', sourceUri: 'screens/splash-weather-night.html' },
    { id: 'node_matrix', type: 'screen', title: 'Splash Screen — Weather-Adaptive Logo Matrix', sourceUri: 'screens/splash-weather-variants.html' },
    { id: 'node_copy_link', type: 'screen', title: 'Copy Link Modal', sourceUri: 'screens/copy-link-modal.html' },
  ];
  const descRes = auditStitchHygiene({ nodes: descNodes });
  assert.equal(descRes.ok, true, JSON.stringify(descRes.violations));

  // Regression: competing "Home Copy 2", "Variant A", and "(v1)" vs "(v2)" (deduplicated once per node).
  const competingRes = auditStitchHygiene({
    nodes: [
      { id: 'node_copy2', type: 'screen', title: 'Home Copy 2', sourceUri: 'screens/home.html' },
      { id: 'node_vara', type: 'screen', title: 'Search Variant A', sourceUri: 'screens/search.html' },
      { id: 'node_hv1', type: 'screen', title: 'Historical Weather — Monthly Patterns (v1)', sourceUri: 'screens/historical_v1.html' },
      { id: 'node_hv2', type: 'screen', title: 'Historical Weather — Monthly Patterns (v2)', sourceUri: 'screens/historical_v2.html' },
    ],
  });
  assert.equal(competingRes.ok, false);
  assert.ok(competingRes.violations.some((v) => v.code === 'candidate_variant' && v.nodeId === 'node_copy2'));
  assert.ok(competingRes.violations.some((v) => v.code === 'candidate_variant' && v.nodeId === 'node_vara'));
  const hv1Superseded = competingRes.violations.filter((v) => v.code === 'superseded_version' && v.nodeId === 'node_hv1');
  assert.equal(hv1Superseded.length, 1);
});

test('auditStitchHygiene flags untitled, duplicates, candidate variants, superseded v1/v2, and orphans', () => {
  const registry = {
    screens: [
      { screenId: 'rr', nodeId: 'node_v2', viewport: { width: 390, height: 844 }, sourceUri: 'screens/route_results_v2.html' },
      { screenId: 'missing', nodeId: 'node_missing', viewport: { width: 390, height: 844 }, sourceUri: 'screens/missing.html' },
    ],
  };
  const nodes = [
    { id: 'node_v1', type: 'screen', title: 'Route Results v1', sourceUri: 'screens/route_results_v1.html' },
    { id: 'node_v2', type: 'screen', title: 'Route Results v2 — Weather & Timing', sourceUri: 'screens/route_results_v2.html' },
    { id: 'node_untitled', type: 'screen', title: 'Untitled Screen', sourceUri: 'screens/blank.html' },
    { id: 'node_dup_a', type: 'screen', title: 'Dashboard', sourceUri: 'screens/dash-a.html' },
    { id: 'node_dup_b', type: 'screen', title: 'dashboard', sourceUri: 'screens/dash-b.html' },
    { id: 'node_cand', type: 'screen', title: 'Settings (Candidate)', sourceUri: 'screens/settings-alt.html' },
    { id: 'node_old', type: 'html', title: 'Map View', sourceUri: 'screens/map_draft.html' },
  ];
  const res = auditStitchHygiene({ nodes, registry });
  assert.equal(res.ok, false);
  const codes = new Set(res.violations.map((v) => v.code));
  assert.ok(codes.has('untitled_node'));
  assert.ok(codes.has('duplicate_screen_title'));
  assert.ok(codes.has('candidate_variant'));
  assert.ok(codes.has('superseded_version'));
  assert.ok(codes.has('orphaned_node'));
  assert.ok(res.warnings.some((w) => w.code === 'registry_node_missing' && w.nodeId === 'node_missing'));
  const supersededIds = res.violations.filter((v) => v.code === 'superseded_version').map((v) => v.nodeId);
  assert.ok(supersededIds.includes('node_v1'));
  assert.ok(!supersededIds.includes('node_v2'));
});

test('evaluateComplianceInvariants checks WCAG AA, touch targets, CarPlay copy, banned terms, overlaps, clipping, and geometry', () => {
  assert.ok(contrastRatio('#000000', '#FFFFFF') >= 20.9);
  const elements = [
    {
      id: 'header',
      tag: 'h1',
      text: 'Route',
      bbox: { x: 16, y: 16, width: 200, height: 32 },
      fontSizePx: 24,
      fontWeight: 700,
      colorHex: '#767676',
      backgroundColorHex: '#FFFFFF',
    },
    {
      id: 'low_contrast_body',
      tag: 'p',
      text: 'Low contrast helper',
      bbox: { x: 16, y: 60, width: 200, height: 20 },
      fontSizePx: 14,
      fontWeight: 400,
      colorHex: '#999999',
      backgroundColorHex: '#FFFFFF',
    },
    {
      id: 'tiny_btn',
      tag: 'button',
      role: 'button',
      interactive: true,
      text: 'Go',
      bbox: { x: 16, y: 100, width: 32, height: 32 },
      colorHex: '#FFFFFF',
      backgroundColorHex: '#1E3A5F',
    },
    {
      id: 'overlap_chip',
      tag: 'div',
      text: 'ETA',
      bbox: { x: 30, y: 110, width: 80, height: 30 },
      colorHex: '#FFFFFF',
      backgroundColorHex: '#1E3A5F',
    },
    {
      id: 'clipped_box',
      tag: 'div',
      text: 'Very long clipped text',
      bbox: { x: 16, y: 180, width: 100, height: 24 },
      overflowX: 'hidden',
      scrollWidth: 240,
      clientWidth: 100,
      colorHex: '#111111',
      backgroundColorHex: '#FFFFFF',
    },
    {
      id: 'sibling_badge',
      tag: 'span',
      text: 'LIVE',
      bbox: { x: 132, y: 180, width: 56, height: 24 },
      colorHex: '#111111',
      backgroundColorHex: '#FFFFFF',
    },
    {
      id: 'parent_card',
      tag: 'div',
      bbox: { x: 16, y: 240, width: 300, height: 100 },
    },
    {
      id: 'child_label',
      parentId: 'parent_card',
      tag: 'span',
      text: 'Nested',
      bbox: { x: 28, y: 256, width: 80, height: 20 },
      colorHex: '#111111',
      backgroundColorHex: '#FFFFFF',
    },
  ];

  const carplayRes = evaluateComplianceInvariants({
    elements,
    surface: 'carplay',
    textContent: 'Open your phone to edit. Powered by Valhalla Twisty mode.',
    options: {
      viewport: { width: 960, height: 540 },
      bannedTerms: ['Valhalla', 'Twisty'],
    },
  });
  const codes = carplayRes.violations.map((v) => v.code);
  assert.ok(codes.includes('wcag_contrast'));
  assert.ok(carplayRes.violations.filter((v) => v.code === 'wcag_contrast').every((v) => v.elementId === 'low_contrast_body'));
  assert.ok(codes.includes('touch_target_size'));
  assert.ok(codes.includes('carplay_phone_copy'));
  assert.equal(carplayRes.violations.filter((v) => v.code === 'banned_term').length, 2);
  assert.ok(codes.includes('element_overlap'));
  assert.ok(!carplayRes.violations.some((v) => v.code === 'element_overlap' && v.elementId === 'parent_card'));
  assert.ok(codes.includes('element_clipping'));
  assert.ok(carplayRes.geometry.anchors.length === elements.length);
  assert.ok(carplayRes.geometry.verticalStacks.length > 0);
  assert.ok(carplayRes.geometry.horizontalStacks.length > 0);

  // Android uses 48dp minimum and allows "phone" copy.
  const androidRes = evaluateComplianceInvariants({
    elements: [{ id: 'a_btn', tag: 'button', text: 'OK', bbox: { x: 0, y: 0, width: 45, height: 45 }, colorHex: '#FFFFFF', backgroundColorHex: '#000000' }],
    surface: 'android',
    textContent: 'Connect your phone',
  });
  assert.equal(androidRes.violations.filter((v) => v.code === 'carplay_phone_copy').length, 0);
  const tt = androidRes.violations.find((v) => v.code === 'touch_target_size');
  assert.ok(tt);
  assert.equal(tt.minRequired, 48);
});

test('buildExtractionScript waits for document.fonts.ready and sortContractDeterministically produces byte-identical output', () => {
  const script = buildExtractionScript({ maxElements: 120 });
  assert.match(script, /document\.fonts\.ready/);
  assert.match(script, /elements\.length >= 120/);
  assert.match(script, /\\s\*\\\/\\s\*/);
  assert.doesNotThrow(() => new Function(`return (${script});`));

  // CSS Color 4 space-separated rgb()/rgba() parsing.
  assert.deepEqual(parseCssColorToRgba('rgb(15 23 42)'), { r: 15, g: 23, b: 42, a: 1 });
  assert.deepEqual(parseCssColorToRgba('rgb(15 23 42 / 0.5)'), { r: 15, g: 23, b: 42, a: 0.5 });
  assert.deepEqual(parseCssColorToRgba('rgba(255 0 128 / 50%)'), { r: 255, g: 0, b: 128, a: 0.5 });

  const rawA = {
    extractedAt: '2026-12-27T01:00:00Z',
    durationMs: 123,
    screenId: 'home',
    viewport: { width: 390, height: 844 },
    fonts: [
      { family: 'JetBrainsMono', weight: '700', style: 'normal', status: 'loaded' },
      { family: 'Inter', weight: '400', style: 'normal', status: 'loaded' },
    ],
    palette: [{ hex: '#ffffff', count: 2 }, { hex: '#1e3a5f', count: 1 }],
    elements: [
      { id: 'b', bbox: { x: 10, y: 200, width: 50, height: 50 }, colorHex: '#fff' },
      { id: 'a', bbox: { x: 10, y: 10, width: 50, height: 50 }, colorHex: '#000' },
    ],
    compliance: {
      violations: [
        { code: 'wcag_contrast', elementId: 'z', message: 'm2' },
        { code: 'banned_term', elementId: null, message: 'm1' },
      ],
      warnings: [],
    },
  };
  const rawB = {
    ...rawA,
    extractedAt: '2026-12-28T09:59:59Z',
    durationMs: 999,
    fonts: [...rawA.fonts].reverse(),
    palette: [...rawA.palette].reverse(),
    elements: [...rawA.elements].reverse(),
    compliance: {
      violations: [...rawA.compliance.violations].reverse(),
      warnings: [],
    },
  };

  const outA = JSON.stringify(sortContractDeterministically(rawA), null, 2);
  const outB = JSON.stringify(sortContractDeterministically(rawB), null, 2);
  assert.equal(outA, outB);
  assert.ok(!outA.includes('extractedAt'));
  assert.ok(!outA.includes('durationMs'));
});

test('stitch-extract-contract extracts single & batch contracts and fails clearly without agentchrome', () => {
  const dir = makeTempDir();
  try {
    const htmlPath = path.join(dir, 'screens', 'home.html');
    mkdirSync(path.dirname(htmlPath), { recursive: true });
    writeFileSync(htmlPath, '<html><head><title>Home</title></head><body><button>Go</button></body></html>', 'utf8');

    const calls = [];
    const fakePayload = {
      title: 'Home',
      viewport: { width: 390, height: 844 },
      fonts: [{ family: 'Inter', weight: '400', style: 'normal', status: 'loaded' }],
      palette: [{ hex: '#1E3A5F', count: 1 }],
      elements: [
        {
          id: 'btn_go',
          tag: 'button',
          role: 'button',
          interactive: true,
          text: 'Go',
          bbox: { x: 16, y: 700, width: 358, height: 48 },
          fontFamily: 'Inter',
          fontWeight: 600,
          fontSizePx: 16,
          colorHex: '#FFFFFF',
          backgroundColorHex: '#1E3A5F',
          contrastRatio: 11.4,
          clipped: false,
        },
      ],
      textContent: 'Go',
    };

    const fakeRun = (cmd, args) => {
      calls.push([cmd, ...args]);
      if (args[0] === 'js' && args[1] === 'exec') {
        return { status: 0, stdout: JSON.stringify(fakePayload), stderr: '' };
      }
      return { status: 0, stdout: '{}', stderr: '' };
    };

    const outJson = path.join(dir, 'out', 'home.contract.json');
    const outPng = path.join(dir, 'out', 'home.png');
    const stdout = makeStream();
    const stderr = makeStream();

    const code = runCli(
      ['--html', htmlPath, '--out', outJson, '--png', outPng, '--viewport', '390x844', '--surface', 'ios', '--port', '9333'],
      { cwd: dir, run: fakeRun, hasBinary: () => true, stdout, stderr },
    );
    assert.equal(code, 0, stderr.toString());
    assert.equal(existsSync(outJson), true);
    const saved = JSON.parse(readFileSync(outJson, 'utf8'));
    assert.equal(saved.schemaVersion, 1);
    assert.equal(saved.screenId, 'home');
    assert.equal(saved.viewport.width, 390);
    assert.equal(saved.compliance.violations.length, 0);

    assert.deepEqual(calls[0], ['agentchrome', 'connect', '--launch', '--headless', '--port', '9333']);
    assert.deepEqual(calls[1], ['agentchrome', 'emulate', 'set', '--viewport', '390x844', '--device-scale', '1']);
    assert.equal(calls[2][1], 'navigate');
    assert.ok(calls[2][2].startsWith('file://'));
    assert.equal(calls[3][1], 'js');
    assert.equal(calls[3][2], 'exec');
    assert.equal(calls[3][3], '--large-response-threshold');
    assert.equal(calls[3][4], String(DEFAULT_LARGE_RESPONSE_THRESHOLD));
    assert.deepEqual(calls[4], ['agentchrome', 'page', 'screenshot', '--file', outPng]);
    assert.deepEqual(calls[5], ['agentchrome', 'connect', '--disconnect']);

    // Batch mode with --only filter.
    const registryPath = path.join(dir, 'screen-registry.json');
    writeFileSync(
      registryPath,
      JSON.stringify({
        schemaVersion: 1,
        screens: [
          { screenId: 'home', nodeId: 'node_1', sourceUri: 'screens/home.html', viewport: { width: 390, height: 844 }, surface: 'ios' },
          { screenId: 'skip', nodeId: 'node_2', sourceUri: 'screens/skip.html', viewport: { width: 390, height: 844 }, surface: 'ios' },
        ],
      }),
      'utf8',
    );
    calls.length = 0;
    const batchOut = makeStream();
    const batchCode = runCli(
      ['--registry', registryPath, '--stitch-dir', dir, '--out-dir', path.join(dir, 'contracts'), '--png-dir', path.join(dir, 'pngs'), '--only', 'home'],
      { cwd: dir, run: fakeRun, hasBinary: () => true, stdout: batchOut, stderr },
    );
    assert.equal(batchCode, 0);
    assert.equal(existsSync(path.join(dir, 'contracts', 'home.contract.json')), true);
    assert.equal(existsSync(path.join(dir, 'contracts', 'skip.contract.json')), false);
    assert.deepEqual(calls.at(-1), ['agentchrome', 'connect', '--disconnect']);

    // Missing binary fails clearly.
    const missRes = extractContracts({
      screens: [{ screenId: 'home', htmlPath, outPath: outJson, viewport: { width: 390, height: 844 } }],
      cwd: dir,
      run: fakeRun,
      hasBinary: () => false,
    });
    assert.equal(missRes.ok, false);
    assert.equal(missRes.reason, 'missing_binary');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('stitch-extract-contract ALWAYS runs connect --disconnect when js exec throws or times out', () => {
  const dir = makeTempDir();
  try {
    const htmlPath = path.join(dir, 'screen.html');
    writeFileSync(htmlPath, '<html><body>Hi</body></html>', 'utf8');
    const outPath = path.join(dir, 'out.json');

    // Case 1: js exec throws.
    const callsThrow = [];
    const resThrow = extractContracts({
      screens: [{ screenId: 's1', htmlPath, outPath, viewport: { width: 390, height: 844 } }],
      cwd: dir,
      hasBinary: () => true,
      run: (cmd, args) => {
        callsThrow.push([cmd, ...args]);
        if (args[0] === 'js' && args[1] === 'exec') throw new Error('boom during exec');
        return { status: 0, stdout: '{}', stderr: '' };
      },
    });
    assert.equal(resThrow.ok, false);
    assert.match(resThrow.error, /boom during exec/);
    assert.deepEqual(callsThrow.at(-1), ['agentchrome', 'connect', '--disconnect']);

    // Case 2: js exec times out.
    const callsTimeout = [];
    const resTimeout = extractContracts({
      screens: [{ screenId: 's1', htmlPath, outPath, viewport: { width: 390, height: 844 } }],
      cwd: dir,
      timeoutSec: 5,
      hasBinary: () => true,
      run: (cmd, args, opts) => {
        callsTimeout.push({ cmd, args, timeout: opts?.timeout });
        if (args[0] === 'js' && args[1] === 'exec') {
          return { status: null, signal: 'SIGTERM', error: { code: 'ETIMEDOUT' }, stdout: '', stderr: '' };
        }
        return { status: 0, stdout: '{}', stderr: '' };
      },
    });
    assert.equal(resTimeout.ok, false);
    assert.match(resTimeout.error, /timed out after 5s/);
    assert.equal(callsTimeout.find((c) => c.args[0] === 'js').timeout, 5000);
    assert.deepEqual(callsTimeout.at(-1).args, ['connect', '--disconnect']);

    // Case 3: connect --launch itself times out — disconnect MUST still run.
    const callsConnectTimeout = [];
    const resConnectTimeout = extractContracts({
      screens: [{ screenId: 's1', htmlPath, outPath, viewport: { width: 390, height: 844 } }],
      cwd: dir,
      timeoutSec: 4,
      hasBinary: () => true,
      run: (cmd, args) => {
        callsConnectTimeout.push([cmd, ...args]);
        if (args[0] === 'connect' && args[1] === '--launch') {
          return { status: null, signal: 'SIGTERM', error: { code: 'ETIMEDOUT' }, stdout: '', stderr: '' };
        }
        return { status: 0, stdout: '{}', stderr: '' };
      },
    });
    assert.equal(resConnectTimeout.ok, false);
    assert.match(resConnectTimeout.error, /connect timed out after 4s/);
    assert.deepEqual(callsConnectTimeout.at(-1), ['agentchrome', 'connect', '--disconnect']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('stitch-extract-contract CLI helpers validate arguments and parse wrapped js exec output', () => {
  assert.deepEqual(parseViewport('390x844'), { width: 390, height: 844 });
  assert.throws(() => parseViewport('bad'));
  assert.deepEqual(parseJsExecOutput(JSON.stringify({ value: { elements: [] } })), { elements: [] });
  assert.deepEqual(parseJsExecOutput(JSON.stringify(JSON.stringify({ elements: [] }))), { elements: [] });

  // output_file spill unwrap + best-effort unlink cleanup.
  const deleted = [];
  const spillParsed = parseJsExecOutput(
    JSON.stringify({ output_file: '/tmp/agentchrome-spill.json', size_bytes: 20480 }),
    {
      readFile: (p) => {
        assert.equal(p, '/tmp/agentchrome-spill.json');
        return JSON.stringify({ elements: [{ id: 'a' }] });
      },
      unlink: (p) => { deleted.push(p); },
    },
  );
  assert.deepEqual(spillParsed, { elements: [{ id: 'a' }] });
  assert.deepEqual(deleted, ['/tmp/agentchrome-spill.json']);

  // Fail closed when elements array is missing.
  assert.throws(() => parseJsExecOutput(JSON.stringify({ summary: 'no elements' })), /valid elements array/);
  assert.throws(() => parseJsExecOutput(JSON.stringify({ output_file: '/tmp/bad.json' }), {
    readFile: () => JSON.stringify({ ok: true }),
    unlink: () => {},
  }), /valid elements array/);

  const stdout = makeStream();
  const stderr = makeStream();
  assert.equal(runCli(['--help'], { stdout, stderr }), 0);
  assert.match(stdout.toString(), /Usage:/);
  assert.equal(runCli([], { stdout, stderr }), 2);
  assert.equal(runCli(['--html', 'a.html', '--out', 'b.json', '--viewport', 'nope'], { stdout, stderr }), 2);
});
