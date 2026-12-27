import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  parseCssFontManifest,
  parseDesignMd,
  parseFlutterFontManifest,
  scanRawHexColors,
  scanSourceFontUsage,
} from '../lib/font-parity.mjs';
import { runCli, runDesignTokenParity } from '../design-token-parity.mjs';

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

function makeTempDir(prefix = 'design-token-parity-test-') {
  return mkdtempSync(path.join(tmpdir(), prefix));
}

test('parseDesignMd extracts hex color tokens and font families/weights', () => {
  const md = `# Design Tokens

| Token | Light | Dark |
| --- | --- | --- |
| Primary | \`#1E3A5F\` | \`#3B82F6\` |
| Surface | #f8fafc | #0f172a |

- **Display Font**: \`Inter\` (400, 600, 700, 800)
- **Mono Font**: JetBrainsMono (Regular, ExtraBold)
- Clear of #922 attribution and per \`#932\`/\`#992\` rules.
`;
  const parsed = parseDesignMd(md);
  assert.deepEqual(parsed.hexColors, ['#0F172A', '#1E3A5F', '#3B82F6', '#F8FAFC']);
  assert.equal(parsed.colorTokens.length, 2);
  assert.equal(parsed.colorTokens[0].lightHex, '#1E3A5F');
  assert.equal(parsed.colorTokens[0].darkHex, '#3B82F6');
  const inter = parsed.fonts.find((f) => f.family === 'Inter');
  const mono = parsed.fonts.find((f) => f.family === 'JetBrainsMono');
  assert.ok(inter);
  assert.deepEqual(inter.weights, [400, 600, 700, 800]);
  assert.ok(mono);
  assert.deepEqual(mono.weights, [400, 800]);
});

test('parseFlutterFontManifest and parseCssFontManifest check declared assets on disk', () => {
  const dir = makeTempDir();
  try {
    mkdirSync(path.join(dir, 'assets/fonts'), { recursive: true });
    writeFileSync(path.join(dir, 'assets/fonts/Inter-Regular.ttf'), '');
    writeFileSync(path.join(dir, 'assets/fonts/Inter-Bold.ttf'), '');

    const pubspec = `
name: sample_app
flutter:
  uses-material-design: true
  fonts:
    - family: Inter
      fonts:
        - asset: assets/fonts/Inter-Regular.ttf # regular
          weight: 400
        - asset: assets/fonts/Inter-Bold.ttf
          weight: 700
        - asset: assets/fonts/Inter-ExtraBold.ttf
          weight: 800
    - family: JetBrainsMono
      fonts:
        - asset: assets/fonts/JetBrainsMono-Regular.ttf
          weight: 400
`;
    const flutter = parseFlutterFontManifest(pubspec, dir);
    assert.deepEqual(flutter.declaredWeightsByFamily, {
      Inter: [400, 700, 800],
      JetBrainsMono: [400],
    });
    assert.equal(flutter.missingAssets.length, 2);
    assert.equal(flutter.missingAssets[0].asset, 'assets/fonts/Inter-ExtraBold.ttf');

    const css = `
@font-face {
  font-family: 'Inter';
  font-weight: 400 700;
  src: url('assets/fonts/Inter-Regular.ttf') format('truetype');
}
@font-face {
  font-family: 'MissingFont';
  font-weight: 800;
  src: url('assets/fonts/Missing.woff2');
}
@font-face {
  font-family: 'RemoteFont';
  font-weight: 400;
  src: url('https://cdn.example.com/font.woff2');
}
`;
    const cssParsed = parseCssFontManifest([{ filePath: path.join(dir, 'styles.css'), content: css }], dir);
    assert.deepEqual(cssParsed.declaredWeightsByFamily.Inter, [400, 500, 600, 700]);
    assert.equal(cssParsed.missingAssets.length, 1);
    assert.equal(cssParsed.missingAssets[0].family, 'MissingFont');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('scanSourceFontUsage detects Dart fontFamily/FontWeight pairings and CSS font declarations', () => {
  const usage = scanSourceFontUsage([
    {
      filePath: 'lib/widget.dart',
      content: `
final mono = TextStyle(
  fontFamily: 'JetBrains Mono',
  fontWeight: FontWeight.w800,
);
final heading = TextStyle(fontWeight: FontWeight.w800);
final theme = ThemeData(fontFamily: 'Inter');
`,
    },
    {
      filePath: 'web/app.css',
      content: `
@font-face { font-family: 'IgnoredFace'; src: url('a.woff2'); }
.card { font-family: 'Inter', sans-serif; font-weight: 600; }
.title { font-family: system-ui, sans-serif; }
`,
    },
  ]);

  assert.deepEqual(usage.usedFamilies, ['Inter', 'JetBrains Mono']);
  assert.deepEqual(usage.usedWeightsByFamily, {
    'JetBrains Mono': [800],
    Inter: [600],
  });
  assert.ok(usage.weightsWithoutFamily.some((w) => w.weight === 800 && w.filePath === 'lib/widget.dart'));
  assert.ok(!usage.usedFamilies.includes('IgnoredFace'));

  // Regression: ternary FontWeight inside JetBrainsMono, nested ThemeData.copyWith, and comment apostrophes.
  const regressionUsage = scanSourceFontUsage([
    {
      filePath: 'lib/timeline_header.dart',
      content: `
// Don't break quote tracking on this apostrophe!
final theme = ThemeData.copyWith(
  /* Another comment's apostrophe */
  textTheme: TextTheme(
    bodyMedium: TextStyle(
      fontFamily: 'JetBrainsMono',
      fontWeight: isPlaying ? FontWeight.w700 : FontWeight.w600,
    ),
  ),
);
`,
    },
  ]);
  assert.deepEqual(regressionUsage.usedFamilies, ['JetBrainsMono']);
  assert.deepEqual(regressionUsage.usedWeightsByFamily, { JetBrainsMono: [600, 700] });
  assert.equal(regressionUsage.weightsWithoutFamily.length, 0);
});

test('scanRawHexColors respects allowlist globs, design-token-allow opt-outs, and ignores URL fragments', () => {
  const scan = scanRawHexColors(
    [
      { filePath: 'lib/theme/tokens.dart', content: 'const primary = Color(0xFF1E3A5F);' },
      {
        filePath: 'lib/ui/card.dart',
        content: [
          'const bad = Color(0xFF123456);',
          'const ok1 = Color(0xFFABCDEF); // design-token-allow: legacy swatch',
          '// design-token-allow: debug border',
          'const ok2 = Color(0xFFFF00FF);',
        ].join('\n'),
      },
      {
        filePath: 'web/page.css',
        content: '.a { color: #abc; background: url(https://example.com/#123456); }',
      },
    ],
    ['lib/theme/**'],
  );

  assert.deepEqual(scan.skippedAllowlistedFiles, ['lib/theme/tokens.dart']);
  assert.equal(scan.findings.length, 2);
  assert.equal(scan.findings[0].hex, '#123456');
  assert.equal(scan.findings[1].hex, '#AABBCC');
});

test('runDesignTokenParity passes on a fully aligned project and catches all parity defects', () => {
  const dir = makeTempDir();
  try {
    mkdirSync(path.join(dir, '.stitch/contracts'), { recursive: true });
    mkdirSync(path.join(dir, 'assets/fonts'), { recursive: true });
    mkdirSync(path.join(dir, 'lib/theme'), { recursive: true });
    mkdirSync(path.join(dir, 'lib/ui'), { recursive: true });

    writeFileSync(path.join(dir, 'assets/fonts/Inter-Regular.ttf'), '');
    writeFileSync(path.join(dir, 'assets/fonts/Inter-Bold.ttf'), '');
    writeFileSync(path.join(dir, 'assets/fonts/Inter-ExtraBold.ttf'), '');
    writeFileSync(path.join(dir, 'assets/fonts/JetBrainsMono-Regular.ttf'), '');
    writeFileSync(path.join(dir, 'assets/fonts/JetBrainsMono-ExtraBold.ttf'), '');

    writeFileSync(
      path.join(dir, 'DESIGN.md'),
      '| Token | Light | Dark |\n| --- | --- | --- |\n| Primary | #1E3A5F | #3B82F6 |\n',
    );
    writeFileSync(
      path.join(dir, 'pubspec.yaml'),
      `flutter:
  fonts:
    - family: Inter
      fonts:
        - asset: assets/fonts/Inter-Regular.ttf
          weight: 400
        - asset: assets/fonts/Inter-Bold.ttf
          weight: 700
        - asset: assets/fonts/Inter-ExtraBold.ttf
          weight: 800
    - family: JetBrainsMono
      fonts:
        - asset: assets/fonts/JetBrainsMono-Regular.ttf
          weight: 400
        - asset: assets/fonts/JetBrainsMono-ExtraBold.ttf
          weight: 800
`,
    );
    writeFileSync(
      path.join(dir, 'lib/theme/tokens.dart'),
      'const primary = Color(0xFF1E3A5F);\nconst primaryDark = Color(0xFF3B82F6);\n',
    );
    writeFileSync(
      path.join(dir, 'lib/ui/home.dart'),
      "const s = TextStyle(fontFamily: 'JetBrainsMono', fontWeight: FontWeight.w800);\nconst b = TextStyle(fontWeight: FontWeight.w800);\n",
    );
    writeFileSync(
      path.join(dir, '.stitch/screen-registry.json'),
      JSON.stringify({
        schemaVersion: 1,
        screens: [{ screenId: 'home', nodeId: 'node_1', viewport: { width: 390, height: 844 }, sourceUri: 'screens/home.html', surface: 'ios' }],
      }),
    );
    writeFileSync(
      path.join(dir, '.stitch/contracts/home.contract.json'),
      JSON.stringify({
        schemaVersion: 1,
        screenId: 'home',
        viewport: { width: 390, height: 844 },
        surface: 'ios',
        elements: [],
        fonts: [],
        palette: [],
        compliance: { violations: [], warnings: [] },
      }),
    );
    writeFileSync(
      path.join(dir, '.stitch/design-parity.json'),
      JSON.stringify({
        enforce: true,
        designMd: 'DESIGN.md',
        tokenFiles: ['lib/theme/tokens.dart'],
        scanDirs: ['lib'],
        allowHexFiles: ['lib/theme/**'],
        fontManifest: 'pubspec.yaml',
        defaultFontFamily: 'Inter',
        requiredWeightsByFamily: { Inter: [400, 700, 800], JetBrainsMono: [400, 800] },
        registry: '.stitch/screen-registry.json',
        contractsDir: '.stitch/contracts',
        forbiddenColors: ['#FF00AA'],
        forbiddenTerms: ['Valhalla', 'Twisty'],
      }),
    );

    const okRes = runDesignTokenParity({ projectRoot: dir });
    assert.equal(okRes.ok, true, JSON.stringify(okRes.violations, null, 2));
    assert.equal(okRes.exitCode, 0);

    // Introduce every defect class at once.
    rmSync(path.join(dir, 'assets/fonts/Inter-ExtraBold.ttf'));
    writeFileSync(
      path.join(dir, 'lib/ui/bad.dart'),
      [
        "const f = TextStyle(fontFamily: 'JetBrains Mono', fontWeight: FontWeight.w800);",
        'const c = Color(0xFFFF00AA);',
        'const raw = Color(0xFF998877);',
        'const t = "Powered by Valhalla Twisty";',
      ].join('\n'),
    );
    writeFileSync(path.join(dir, 'lib/theme/tokens.dart'), 'const primary = Color(0xFF1E3A5F);\n');
    rmSync(path.join(dir, '.stitch/contracts/home.contract.json'));

    const warnRes = runDesignTokenParity({ projectRoot: dir });
    assert.equal(warnRes.ok, false);
    assert.equal(warnRes.exitCode, 1);
    const codes = new Set(warnRes.violations.map((v) => v.code));
    assert.ok(codes.has('missing_design_token'));
    assert.ok(codes.has('forbidden_color'));
    assert.ok(codes.has('forbidden_term'));
    assert.ok(codes.has('missing_font_asset'));
    assert.ok(codes.has('unregistered_font_family'));
    assert.ok(codes.has('missing_contract'));
    const famErr = warnRes.violations.find((v) => v.code === 'unregistered_font_family');
    assert.equal(famErr.suggestion, 'JetBrainsMono');
    assert.ok(warnRes.warnings.some((w) => w.code === 'raw_hex_color'));

    // --strict promotes raw hex warnings to violations.
    const strictRes = runDesignTokenParity({ projectRoot: dir, strict: true });
    assert.ok(strictRes.violations.some((v) => v.code === 'raw_hex_color'));

    // Standalone missing weight caught against defaultFontFamily.
    const pubspecNoW800 = path.join(dir, 'pubspec.yaml');
    writeFileSync(
      pubspecNoW800,
      `flutter:
  fonts:
    - family: Inter
      fonts:
        - asset: assets/fonts/Inter-Regular.ttf
          weight: 400
    - family: JetBrainsMono
      fonts:
        - asset: assets/fonts/JetBrainsMono-Regular.ttf
          weight: 400
        - asset: assets/fonts/JetBrainsMono-ExtraBold.ttf
          weight: 800
`,
    );
    const w800Res = runDesignTokenParity({ projectRoot: dir });
    assert.ok(w800Res.violations.some((v) => v.code === 'missing_font_weight' && v.weight === 800 && v.family === 'Inter'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('design-token-parity CLI supports --check-stitch-hygiene, --json, and --help', () => {
  const dir = makeTempDir();
  try {
    mkdirSync(path.join(dir, '.stitch'), { recursive: true });
    writeFileSync(
      path.join(dir, '.stitch/screen-registry.json'),
      JSON.stringify({
        schemaVersion: 1,
        screens: [{ screenId: 'rr', nodeId: 'node_rr', viewport: { width: 390, height: 844 }, sourceUri: 'screens/rr.html' }],
      }),
    );

    const cleanNodes = path.join(dir, 'clean.json');
    writeFileSync(
      cleanNodes,
      JSON.stringify({ data: { items: [{ id: 'node_rr', type: 'screen', title: 'Route Results v2 — Weather & Timing', sourceUri: 'screens/rr.html' }] } }),
    );

    const stdout = makeStream();
    const stderr = makeStream();
    assert.equal(runCli(['--project', dir, '--check-stitch-hygiene', cleanNodes, '--json'], { cwd: dir, stdout, stderr }), 0);
    const cleanParsed = JSON.parse(stdout.toString());
    assert.equal(cleanParsed.ok, true);
    assert.equal(cleanParsed.mode, 'stitch_hygiene');

    const dirtyNodes = path.join(dir, 'dirty.json');
    writeFileSync(
      dirtyNodes,
      JSON.stringify([
        { id: 'node_rr', type: 'screen', title: 'Route Results v2 — Weather & Timing', sourceUri: 'screens/rr.html' },
        { id: 'node_orphan', type: 'screen', title: 'Old Candidate', sourceUri: 'screens/rr-alt.html' },
      ]),
    );
    const dirtyOut = makeStream();
    assert.equal(runCli(['--project', dir, '--check-stitch-hygiene', dirtyNodes], { cwd: dir, stdout: dirtyOut, stderr }), 1);
    assert.match(dirtyOut.toString(), /FAIL/);
    assert.match(dirtyOut.toString(), /candidate_variant/);
    assert.match(dirtyOut.toString(), /orphaned_node/);

    // Regression: missing or corrupt explicit --registry MUST fail closed in --check-stitch-hygiene mode.
    const missingRegOut = makeStream();
    assert.equal(
      runCli(['--project', dir, '--check-stitch-hygiene', cleanNodes, '--registry', path.join(dir, 'nope.json'), '--json'], { cwd: dir, stdout: missingRegOut, stderr }),
      1,
    );
    const missingRegParsed = JSON.parse(missingRegOut.toString());
    assert.equal(missingRegParsed.ok, false);
    assert.ok(missingRegParsed.violations.some((v) => v.code === 'missing_screen_registry'));

    const corruptRegPath = path.join(dir, 'corrupt-registry.json');
    writeFileSync(corruptRegPath, '{bad json');
    const corruptRegOut = makeStream();
    assert.equal(
      runCli(['--project', dir, '--check-stitch-hygiene', cleanNodes, '--registry', corruptRegPath, '--json'], { cwd: dir, stdout: corruptRegOut, stderr }),
      1,
    );
    const corruptRegParsed = JSON.parse(corruptRegOut.toString());
    assert.equal(corruptRegParsed.ok, false);
    assert.ok(corruptRegParsed.violations.some((v) => v.code === 'invalid_screen_registry'));

    const helpOut = makeStream();
    assert.equal(runCli(['--help'], { stdout: helpOut, stderr }), 0);
    assert.equal(runCli(['--unknown-flag'], { stdout: helpOut, stderr }), 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
