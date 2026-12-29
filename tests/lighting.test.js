import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { analyzeLighting } from '../src/layer2/lighting.js';

const config = JSON.parse(fs.readFileSync(new URL('../public/config.json', import.meta.url), 'utf8'));

function makeSolidImage(w, h, r, g, b) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i += 1) {
    data[i * 4] = r;
    data[i * 4 + 1] = g;
    data[i * 4 + 2] = b;
    data[i * 4 + 3] = 255;
  }
  return { width: w, height: h, data };
}

test('analyzeLighting computes BT.601 luma and uniform bands accurately', () => {
  const img = makeSolidImage(40, 30, 0, 255, 0);
  const res = analyzeLighting(img, { lightingConfig: config.lighting });
  // BT.601 green weight: 0.587 * 255 = 149.685
  assert.ok(Math.abs(res.frameMeanLuma - 149.685) < 0.2);
  assert.equal(res.overexposedPct, 0);
  assert.equal(res.underexposedPct, 0);
  assert.equal(res.backlitDiff, 0);
  assert.equal(res.faceMeanLuma, null);
  assert.equal(res.isFaceBlownOut, false);
  assert.ok(res.bands);
});

test('analyzeLighting detects overexposed, underexposed, and backlit scenes', () => {
  const over = analyzeLighting(makeSolidImage(40, 30, 252, 252, 252), {
    lightingConfig: config.lighting,
  });
  assert.equal(over.overexposedPct, 100);

  const under = analyzeLighting(makeSolidImage(40, 30, 10, 10, 10), {
    lightingConfig: config.lighting,
  });
  assert.equal(under.underexposedPct, 100);

  // Bright border (240) with dark center (60) -> backlitDiff = 180, centerShadowPct low/high
  const w = 40;
  const h = 40;
  const img = makeSolidImage(w, h, 240, 240, 240);
  for (let y = 10; y < 30; y += 1) {
    for (let x = 10; x < 30; x += 1) {
      const idx = (y * w + x) * 4;
      img.data[idx] = 30;
      img.data[idx + 1] = 30;
      img.data[idx + 2] = 30;
    }
  }
  const backlit = analyzeLighting(img, { lightingConfig: config.lighting });
  assert.ok(backlit.backlitDiff > config.lighting.backlitDiffBad);
  assert.equal(backlit.bands.centerShadowPct, 100);
});

test('analyzeLighting distinguishes blown-out flat face from artistic rim-light face', () => {
  const w = 40;
  const h = 40;
  const faceBoxNorm = { x: 0.25, y: 0.25, w: 0.5, h: 0.5 };

  // Flat blown-out face (uniform 250) -> isFaceBlownOut true
  const blown = analyzeLighting(makeSolidImage(w, h, 250, 250, 250), {
    faceBoxNorm,
    lightingConfig: config.lighting,
  });
  assert.equal(blown.isFaceBlownOut, true);
  assert.ok(blown.faceContrast < config.lighting.faceBlownOutContrastMin);

  // Artistic rim light: dark center with bright edge highlights -> high contrast, NOT blown out
  const rim = makeSolidImage(w, h, 110, 110, 110);
  for (let y = 10; y < 30; y += 1) {
    for (let x = 10; x < 30; x += 1) {
      const isRim = x <= 12 || x >= 27;
      const val = isRim ? 250 : 120;
      const idx = (y * w + x) * 4;
      rim.data[idx] = val;
      rim.data[idx + 1] = val;
      rim.data[idx + 2] = val;
    }
  }
  const rimRes = analyzeLighting(rim, { faceBoxNorm, lightingConfig: config.lighting });
  assert.equal(rimRes.isFaceBlownOut, false);
  assert.ok(rimRes.faceContrast > config.lighting.faceBlownOutContrastMin);
});

test('analyzeLighting uses subjectBoxNorm for bands center metrics while preserving backlitDiff', () => {
  const w = 40;
  const h = 40;
  // Bright border (220), bright center (200), dark off-center dish in top-left (30)
  const img = makeSolidImage(w, h, 220, 220, 220);
  for (let y = 10; y < 30; y += 1) {
    for (let x = 10; x < 30; x += 1) {
      const idx = (y * w + x) * 4;
      img.data[idx] = 200;
      img.data[idx + 1] = 200;
      img.data[idx + 2] = 200;
    }
  }
  const dishBox = { x: 0.0, y: 0.0, w: 0.2, h: 0.2 }; // x: 0..8, y: 0..8
  for (let y = 0; y < 8; y += 1) {
    for (let x = 0; x < 8; x += 1) {
      const idx = (y * w + x) * 4;
      img.data[idx] = 30;
      img.data[idx + 1] = 30;
      img.data[idx + 2] = 30;
    }
  }

  const base = analyzeLighting(img, { lightingConfig: config.lighting });
  assert.ok(Math.abs(base.bands.centerMeanLuma - 200) < 0.5);
  assert.equal(base.bands.centerShadowPct, 0);

  const withDish = analyzeLighting(img, {
    subjectBoxNorm: dishBox,
    lightingConfig: config.lighting,
  });
  assert.ok(Math.abs(withDish.bands.centerMeanLuma - 30) < 0.5);
  assert.equal(withDish.bands.centerShadowPct, 100);
  // backlitDiff must remain computed from centerMarginRatio center/border split
  assert.equal(withDish.backlitDiff, base.backlitDiff);

  // Null / zero-area / invalid subjectBoxNorm falls back to exact centerMarginRatio metrics
  for (const invalid of [null, { x: 0.1, y: 0.1, w: 0, h: 0.2 }, { x: NaN, y: 0, w: 0.2, h: 0.2 }]) {
    const res = analyzeLighting(img, {
      subjectBoxNorm: invalid,
      lightingConfig: config.lighting,
    });
    assert.equal(res.bands.centerMeanLuma, base.bands.centerMeanLuma);
    assert.equal(res.bands.centerShadowPct, base.bands.centerShadowPct);
    assert.equal(res.backlitDiff, base.backlitDiff);
  }
});
