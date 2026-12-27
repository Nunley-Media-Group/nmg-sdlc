import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { deflateSync } from 'node:zlib';
import {
  PngDecodeError,
  compareImages,
  decodePng,
  deltaE2000,
  encodePng,
  renderCompositeDiffPng,
  resizeBilinear,
  rgbToLab,
} from '../lib/png-diff.mjs';
import { main } from '../visual-parity-check.mjs';

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) c = (c & 1) ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[i] = c >>> 0;
  }
  return t;
})();

function makeChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([typeBuf, data]);
  let crc = 0xffffffff;
  for (let i = 0; i < body.length; i += 1) crc = CRC_TABLE[(crc ^ body[i]) & 0xff] ^ (crc >>> 8);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE((crc ^ 0xffffffff) >>> 0, 0);
  return Buffer.concat([lenBuf, body, crcBuf]);
}

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  return pb <= pc ? b : c;
}

function buildCustomPng({ width, height, colorType, bitDepth = 8, interlace = 0, rawPixels, filterFn = () => 0, palette = null, trns = null }) {
  const bppMap = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
  const bpp = bppMap[colorType] ?? 4;
  const stride = width * bpp;
  const filtered = Buffer.alloc(height * (stride + 1));
  for (let y = 0; y < height; y += 1) {
    const f = filterFn(y);
    const dst = y * (stride + 1);
    filtered[dst] = f;
    for (let x = 0; x < stride; x += 1) {
      const cur = rawPixels[y * stride + x];
      const a = x >= bpp ? rawPixels[y * stride + x - bpp] : 0;
      const b = y > 0 ? rawPixels[(y - 1) * stride + x] : 0;
      const c = y > 0 && x >= bpp ? rawPixels[(y - 1) * stride + x - bpp] : 0;
      let val = cur;
      if (f === 1) val = (cur - a) & 0xff;
      else if (f === 2) val = (cur - b) & 0xff;
      else if (f === 3) val = (cur - ((a + b) >> 1)) & 0xff;
      else if (f === 4) val = (cur - paeth(a, b, c)) & 0xff;
      filtered[dst + 1 + x] = val;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = bitDepth;
  ihdr[9] = colorType;
  ihdr[12] = interlace;
  const chunks = [PNG_SIG, makeChunk('IHDR', ihdr)];
  if (palette) chunks.push(makeChunk('PLTE', palette));
  if (trns) chunks.push(makeChunk('tRNS', trns));
  chunks.push(makeChunk('IDAT', deflateSync(filtered)));
  chunks.push(makeChunk('IEND', Buffer.alloc(0)));
  return Buffer.concat(chunks);
}

function makeSolidImg(width, height, [r, g, b, a = 255]) {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    data[i * 4] = r;
    data[i * 4 + 1] = g;
    data[i * 4 + 2] = b;
    data[i * 4 + 3] = a;
  }
  return { width, height, data };
}

function paintRect(img, x, y, w, h, [r, g, b, a = 255]) {
  for (let py = y; py < y + h; py += 1) {
    for (let px = x; px < x + w; px += 1) {
      if (px < 0 || py < 0 || px >= img.width || py >= img.height) continue;
      const i = (py * img.width + px) * 4;
      img.data[i] = r;
      img.data[i + 1] = g;
      img.data[i + 2] = b;
      img.data[i + 3] = a;
    }
  }
}

function captureStreams() {
  let out = '';
  let err = '';
  return {
    stdout: { write: (s) => { out += s; } },
    stderr: { write: (s) => { err += s; } },
    getOut: () => out,
    getErr: () => err,
  };
}

test('decodePng / encodePng round-trips RGBA and handles color types 0, 2, 3 (+PLTE/tRNS), 4, 6', () => {
  const img = makeSolidImg(4, 3, [20, 40, 80, 255]);
  paintRect(img, 1, 1, 2, 1, [200, 100, 50, 128]);
  const round = decodePng(encodePng(img));
  assert.equal(round.width, 4);
  assert.equal(round.height, 3);
  assert.deepEqual(round.data, img.data);

  // Color type 0 (Grayscale)
  const gray = decodePng(buildCustomPng({ width: 2, height: 1, colorType: 0, rawPixels: Buffer.from([12, 240]) }));
  assert.deepEqual([...gray.data], [12, 12, 12, 255, 240, 240, 240, 255]);

  // Color type 2 (RGB)
  const rgb = decodePng(buildCustomPng({ width: 2, height: 1, colorType: 2, rawPixels: Buffer.from([1, 2, 3, 250, 120, 60]) }));
  assert.deepEqual([...rgb.data], [1, 2, 3, 255, 250, 120, 60, 255]);

  // Color type 3 (Indexed PLTE + tRNS)
  const indexed = decodePng(
    buildCustomPng({
      width: 2,
      height: 1,
      colorType: 3,
      rawPixels: Buffer.from([0, 1]),
      palette: Buffer.from([10, 20, 30, 200, 150, 100]),
      trns: Buffer.from([64]),
    }),
  );
  assert.deepEqual([...indexed.data], [10, 20, 30, 64, 200, 150, 100, 255]);

  // Color type 4 (Grayscale + Alpha)
  const ga = decodePng(buildCustomPng({ width: 2, height: 1, colorType: 4, rawPixels: Buffer.from([100, 50, 200, 255]) }));
  assert.deepEqual([...ga.data], [100, 100, 100, 50, 200, 200, 200, 255]);
});

test('decodePng accurately unfilters all 5 PNG scanline filters (None, Sub, Up, Average, Paeth)', () => {
  const width = 5;
  const height = 5;
  const rawPixels = Buffer.alloc(width * height * 4);
  for (let i = 0; i < rawPixels.length; i += 1) rawPixels[i] = (i * 37 + 13) & 0xff;
  const png = buildCustomPng({ width, height, colorType: 6, rawPixels, filterFn: (y) => y });
  const decoded = decodePng(png);
  assert.deepEqual(Buffer.from(decoded.data), rawPixels);
});

test('decodePng rejects malformed signatures, CRC mismatches, 16-bit, and interlaced PNGs with PngDecodeError', () => {
  assert.throws(() => decodePng(Buffer.from('not a png')), (e) => e instanceof PngDecodeError && e.code === 'invalid_signature');

  const valid = encodePng(makeSolidImg(2, 2, [0, 0, 0, 255]));
  const badCrc = Buffer.from(valid);
  badCrc[badCrc.length - 1] ^= 0xff;
  assert.throws(() => decodePng(badCrc), (e) => e instanceof PngDecodeError && e.code === 'crc_mismatch');

  const bit16 = buildCustomPng({ width: 1, height: 1, colorType: 2, bitDepth: 16, rawPixels: Buffer.alloc(6) });
  assert.throws(() => decodePng(bit16), (e) => e instanceof PngDecodeError && e.code === 'unsupported_bit_depth');

  const interlaced = buildCustomPng({ width: 2, height: 2, colorType: 6, interlace: 1, rawPixels: Buffer.alloc(16) });
  assert.throws(() => decodePng(interlaced), (e) => e instanceof PngDecodeError && e.code === 'unsupported_interlace');

  // Oversized inflated IDAT stream rejected by maxOutputLength before scanline allocation
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(2, 0);
  ihdr.writeUInt32BE(2, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const bomb = Buffer.concat([
    PNG_SIG,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', deflateSync(Buffer.alloc(1024))),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
  assert.throws(() => decodePng(bomb), (e) => e instanceof PngDecodeError && e.code === 'invalid_idat');
});

test('deltaE2000 matches Sharma, Wu, Dalal (2005) reference values and rgbToLab converts standard colors', () => {
  const white = rgbToLab(255, 255, 255);
  const black = rgbToLab(0, 0, 0);
  assert.ok(Math.abs(white.l - 100) < 0.01);
  assert.ok(Math.abs(black.l) < 0.01);

  const pairs = [
    [{ l: 50, a: 2.6772, b: -79.7751 }, { l: 50, a: 0, b: -82.7485 }, 2.0425],
    [{ l: 50, a: 3.1571, b: -77.2803 }, { l: 50, a: 0, b: -82.7485 }, 2.8615],
    [{ l: 50, a: 2.8361, b: -74.02 }, { l: 50, a: 0, b: -82.7485 }, 3.4412],
    [{ l: 50, a: 2.49, b: -0.001 }, { l: 50, a: -2.49, b: 0.0009 }, 7.1792],
    [{ l: 50, a: 0, b: 0 }, { l: 50, a: 0, b: 0 }, 0],
    [{ l: 0, a: 0, b: 0 }, { l: 100, a: 0, b: 0 }, 100],
  ];
  for (const [lab1, lab2, expected] of pairs) {
    assert.ok(Math.abs(deltaE2000(lab1, lab2) - expected) < 0.01, `expected ${expected}, got ${deltaE2000(lab1, lab2)}`);
  }
});

test('resizeBilinear handles DPR upscaling/downscaling accurately', () => {
  const small = makeSolidImg(20, 40, [10, 80, 200, 255]);
  const big = resizeBilinear(small, 60, 120);
  assert.equal(big.width, 60);
  assert.equal(big.height, 120);
  assert.equal(big.data[0], 10);
  assert.equal(big.data[1], 80);
  assert.equal(big.data[2], 200);

  const cmp = compareImages(small, big);
  assert.equal(cmp.ok, true);
  assert.equal(cmp.scaleFactor, 3);
  assert.equal(cmp.color.meanDeltaE, 0);
});

test('compareImages excludes normalized & pixel ROI masks and renders hatched cyan/magenta overlay', () => {
  const mock = makeSolidImg(40, 40, [245, 245, 245, 255]);
  const live = makeSolidImg(40, 40, [245, 245, 245, 255]);
  // Put stark difference inside top status bar (y: 0..8) and a pixel rect (x:20..30, y:20..30)
  paintRect(live, 0, 0, 40, 8, [255, 0, 0, 255]);
  paintRect(live, 20, 20, 10, 10, [0, 255, 0, 255]);

  // Without masks -> fails
  const unmasked = compareImages(mock, live);
  assert.equal(unmasked.ok, false);
  assert.ok(unmasked.violations.some((v) => v.code === 'color_mean_delta_e_exceeded' || v.code === 'color_mismatch_fraction_exceeded'));

  // With normalized auto-detected mask + explicit pixel mask -> passes
  const masks = [
    { x: 0, y: 0, width: 1, height: 0.2, reason: 'status bar clock' },
    { x: 20, y: 20, width: 10, height: 10, normalized: false, reason: 'dynamic map tile' },
  ];
  const masked = compareImages(mock, live, { masks });
  assert.equal(masked.ok, true);
  assert.equal(masked.color.meanDeltaE, 0);
  assert.equal(masked.masks[0].normalized, true);
  assert.equal(masked.masks[1].normalized, false);
  assert.ok(masked.color.maskedPixelFraction > 0.25 && masked.color.maskedPixelFraction < 0.3);

  const composite = decodePng(renderCompositeDiffPng(mock, live, masked));
  assert.equal(composite.width, 40 * 3 + 8);
  assert.ok(composite.height > 40);
  const headerH = composite.height - 40;
  // Verify diagonal hatched cyan/magenta pattern appears inside top mask region on 3rd panel
  const xDiff = (40 + 4) * 2;
  const pixelAt = (px, py) => {
    const i = ((headerH + py) * composite.width + (xDiff + px)) * 4;
    return [composite.data[i], composite.data[i + 1], composite.data[i + 2]];
  };
  const [cr, cg, cb] = pixelAt(10, 3); // interior, (10+3)%12 = 1 -> cyan stripe
  const [mr, mg, mb] = pixelAt(3, 3); // interior, (3+3)%12 = 6 -> magenta stripe
  assert.ok(cr < 100 && cg > 150 && cb > 180, `expected cyan hatch pixel, got [${cr},${cg},${cb}]`);
  assert.ok(mr > 180 && mg < 120 && mb > 170, `expected magenta hatch pixel, got [${mr},${mg},${mb}]`);
});

test('compareImages scales normalized:false registry masks from logical 1x viewport to 2x mock PNG dimensions', () => {
  const mock2x = makeSolidImg(80, 80, [240, 240, 240, 255]);
  const live2x = makeSolidImg(80, 80, [240, 240, 240, 255]);
  // Put red diff in logical rect (20, 20, 10, 10) -> 2x pixels (40, 40, 20, 20)
  paintRect(live2x, 40, 40, 20, 20, [255, 0, 0, 255]);

  const masks = [{ x: 20, y: 20, width: 10, height: 10, normalized: false, reason: 'logical viewport map' }];
  // Without viewport scaling, mask covers (20..30, 20..30) and misses the diff at (40..60, 40..60)
  const unscaled = compareImages(mock2x, live2x, { masks });
  assert.equal(unscaled.ok, false);

  // With 1x logical viewport (40x40), mask scales to (40..60, 40..60) and excludes 100% of the diff
  const scaled = compareImages(mock2x, live2x, { masks, viewport: { width: 40, height: 40 } });
  assert.equal(scaled.ok, true);
  assert.equal(scaled.color.meanDeltaE, 0);
  assert.equal(scaled.color.maskedPixelFraction, (20 * 20) / (80 * 80));
  assert.deepEqual(scaled._internal.pixelMasks[0].x0, 40);
  assert.deepEqual(scaled._internal.pixelMasks[0].x1, 60);
});

test('compareImages fails closed on aspect_ratio_mismatch when exceeding tolerance', () => {
  const mock = makeSolidImg(100, 200, [255, 255, 255, 255]);
  const wide = makeSolidImg(200, 200, [255, 255, 255, 255]);
  const failed = compareImages(mock, wide);
  assert.equal(failed.ok, false);
  assert.equal(failed.verdict, 'FAIL');
  assert.ok(failed.violations.some((v) => v.code === 'aspect_ratio_mismatch'));

  const allowed = compareImages(mock, wide, { aspectTolerance: 1.5 });
  assert.equal(allowed.violations.some((v) => v.code === 'aspect_ratio_mismatch'), false);
});

test('compareImages checks edge alignment deltas and contract/live-boxes deltas, overlaps, and clipping', () => {
  const mock = makeSolidImg(60, 60, [255, 255, 255, 255]);
  const live = makeSolidImg(60, 60, [255, 255, 255, 255]);
  paintRect(mock, 10, 10, 20, 20, [10, 10, 10, 255]);
  paintRect(live, 16, 10, 20, 20, [10, 10, 10, 255]);

  const edgeCmp = compareImages(mock, live, { maxMeanDeltaE: 100, maxMismatchFraction: 1, maxAllowedDeltaDp: 4 });
  assert.equal(edgeCmp.alignment.deltaXDp, 6);
  assert.ok(edgeCmp.violations.some((v) => v.code === 'alignment_delta_exceeded'));

  const relaxedEdgeCmp = compareImages(mock, live, { maxMeanDeltaE: 100, maxMismatchFraction: 1, maxAllowedDeltaDp: 10 });
  assert.equal(relaxedEdgeCmp.violations.some((v) => v.code === 'alignment_delta_exceeded'), false);

  const strictEdgeCmp = compareImages(mock, live, { maxMeanDeltaE: 100, maxMismatchFraction: 1, maxAllowedDeltaDp: 1 });
  assert.equal(strictEdgeCmp.violations.some((v) => v.code === 'alignment_delta_exceeded'), true);

  const contract = {
    viewport: { width: 100, height: 100 },
    elements: [
      { id: 'title', text: 'Plan Ride', role: 'heading', bbox: { x: 10, y: 10, width: 80, height: 20 } },
      { id: 'cta', text: 'Start', role: 'button', bbox: { x: 10, y: 40, width: 80, height: 40 } },
    ],
  };
  const liveBoxes = [
    { id: 'title', text: 'Plan Ride', role: 'heading', bbox: { x: 10, y: 16, width: 80, height: 20 } },
    { text: 'Start', role: 'button', bbox: { x: 10, y: 30, width: 95, height: 40 } }, // overlaps title + clips right edge
  ];
  const boxCmp = compareImages(makeSolidImg(100, 100, [0, 0, 0, 255]), makeSolidImg(100, 100, [0, 0, 0, 255]), {
    contract,
    liveBoxes,
    maxAllowedDeltaDp: 4,
  });
  assert.equal(boxCmp.ok, false);
  assert.equal(boxCmp.alignment.elementDeltas.length, 2);
  assert.equal(boxCmp.alignment.elementDeltas[0].matchBy, 'id');
  assert.equal(boxCmp.alignment.elementDeltas[0].deltaYDp, 6);
  assert.equal(boxCmp.alignment.elementDeltas[1].matchBy, 'text+role');
  assert.equal(boxCmp.alignment.overlapCount, 1);
  assert.equal(boxCmp.alignment.clipCount, 1);
  assert.ok(boxCmp.violations.some((v) => v.code === 'element_overlap'));
  assert.ok(boxCmp.violations.some((v) => v.code === 'element_clipping'));
  assert.ok(boxCmp.violations.some((v) => v.code === 'alignment_delta_exceeded'));
});

test('CLI returns exit 0 PASS, exit 1 FAIL, exit 2 errors, writes exact schema v1 report and 3-up PNG', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'visual-parity-test-'));
  try {
    const mockPath = path.join(dir, 'mock.png');
    const liveOkPath = path.join(dir, 'live-ok.png');
    const liveFailPath = path.join(dir, 'live-fail.png');
    const outOk = path.join(dir, 'out-ok.png');
    const outFail = path.join(dir, 'out-fail.png');
    const reportPath = path.join(dir, 'report.json');
    const registryPath = path.join(dir, 'registry.json');

    const base = makeSolidImg(30, 60, [15, 23, 42, 255]);
    paintRect(base, 5, 20, 20, 15, [248, 250, 252, 255]);
    writeFileSync(mockPath, encodePng(base));

    const liveOk = makeSolidImg(30, 60, [15, 23, 42, 255]);
    paintRect(liveOk, 5, 20, 20, 15, [248, 250, 252, 255]);
    paintRect(liveOk, 0, 0, 30, 6, [255, 0, 255, 255]); // masked status bar
    writeFileSync(liveOkPath, encodePng(liveOk));

    writeFileSync(liveFailPath, encodePng(makeSolidImg(30, 60, [220, 38, 38, 255])));
    writeFileSync(
      registryPath,
      JSON.stringify({
        screens: [{ screenId: 'route-planner', viewport: { width: 30, height: 60 }, masks: [{ x: 0, y: 0, width: 1, height: 0.1, reason: 'clock' }] }],
      }),
    );

    const passIo = captureStreams();
    const passCode = main(
      ['--mock', mockPath, '--live', liveOkPath, '--out', outOk, '--report', reportPath, '--registry', registryPath, '--screen', 'route-planner'],
      passIo,
    );
    assert.equal(passCode, 0, passIo.getErr());
    const report = JSON.parse(readFileSync(reportPath, 'utf8'));
    assert.deepEqual(Object.keys(report), [
      'schemaVersion',
      'ok',
      'verdict',
      'screenId',
      'mockPath',
      'livePath',
      'compositePath',
      'viewport',
      'liveSize',
      'scaleFactor',
      'masks',
      'color',
      'alignment',
      'violations',
      'warnings',
    ]);
    assert.equal(report.schemaVersion, 1);
    assert.equal(report.ok, true);
    assert.equal(report.verdict, 'PASS');
    assert.equal(report.screenId, 'route-planner');
    const composite = decodePng(readFileSync(outOk));
    assert.equal(composite.width, 30 * 3 + 8);

    const failIo = captureStreams();
    const failCode = main(['--mock', mockPath, '--live', liveFailPath, '--out', outFail], failIo);
    assert.equal(failCode, 1);
    const failReport = JSON.parse(failIo.getOut());
    assert.equal(failReport.verdict, 'FAIL');
    assert.ok(failReport.violations.length > 0);

    const errIo = captureStreams();
    assert.equal(main(['--mock', mockPath], errIo), 2);
    assert.match(errIo.getErr(), /required/i);

    const badNumIo = captureStreams();
    assert.equal(main(['--mock', mockPath, '--live', liveOkPath, '--out', outOk, '--max-mean-delta-e', '-1'], badNumIo), 2);

    const missingScreenIo = captureStreams();
    assert.equal(main(['--mock', mockPath, '--live', liveOkPath, '--out', outOk, '--registry', registryPath, '--screen', 'nope'], missingScreenIo), 2);

    const helpIo = captureStreams();
    assert.equal(main(['--help'], helpIo), 0);
    assert.match(helpIo.getOut(), /--delta-e-threshold/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
