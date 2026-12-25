import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  estimateVisualHorizon,
  selectHorizon,
  GeometryTracker,
} from '../src/layer2/geometry.js';

const config = JSON.parse(fs.readFileSync(new URL('../public/config.json', import.meta.url), 'utf8'));

function makeHorizonImage(w, h, horizonYAtX, skyVal = 220, groundVal = 70) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const hy = horizonYAtX(x, w, h);
      const val = y < hy ? skyVal : groundVal;
      const idx = (y * w + x) * 4;
      data[idx] = val;
      data[idx + 1] = val;
      data[idx + 2] = val;
      data[idx + 3] = 255;
    }
  }
  return { width: w, height: h, data };
}

test('estimateVisualHorizon detects flat and tilted horizons cleanly', () => {
  const flat = makeHorizonImage(160, 90, () => 30);
  const flatEst = estimateVisualHorizon(flat, config.geometry);
  assert.ok(Math.abs(flatEst.horizonDeg) < 1.0);
  assert.ok(flatEst.spanRatio >= config.geometry.visualMinSpanRatio);
  assert.ok(flatEst.confidence >= config.geometry.visualMinConfidence);
  assert.ok(Math.abs(flatEst.horizonYNorm - 30 / 90) < 0.05);

  const tilted = makeHorizonImage(160, 90, (x, w) => 30 + (x - w / 2) * Math.tan((7 * Math.PI) / 180));
  const tiltEst = estimateVisualHorizon(tilted, config.geometry);
  assert.ok(Math.abs(tiltEst.horizonDeg - 7) < 2.0, `expected ~7 deg, got ${tiltEst.horizonDeg}`);
  assert.ok(tiltEst.spanRatio >= config.geometry.visualMinSpanRatio);
});

test('estimateVisualHorizon recovers true tilt across landscape, square, portrait, and stretched buffers', () => {
  const cases = [
    { name: '16:9', w: 160, h: 90, tiltDeg: 10 },
    { name: '4:3', w: 139, h: 104, tiltDeg: 10 },
    { name: '1:1', w: 120, h: 120, tiltDeg: 10 },
    { name: '3:4', w: 104, h: 138, tiltDeg: 10 },
    { name: '9:16', w: 90, h: 160, tiltDeg: 10 },
    { name: '9:16-20deg', w: 90, h: 160, tiltDeg: 20 },
  ];
  for (const c of cases) {
    const slopePx = Math.tan((c.tiltDeg * Math.PI) / 180);
    const img = makeHorizonImage(c.w, c.h, (x, w, h) => h * 0.4 + (x - w / 2) * slopePx);
    const est = estimateVisualHorizon(img, config.geometry);
    assert.ok(
      Math.abs(est.horizonDeg - c.tiltDeg) < 1.5,
      `${c.name}: expected ~${c.tiltDeg} deg, got ${est.horizonDeg}`
    );
    assert.ok(est.spanRatio >= config.geometry.visualMinSpanRatio, `${c.name}: low spanRatio`);
  }

  // Stretched 160x90 buffer representing a 9:16 portrait crop using explicit aspectPxOverride = 16/9
  const trueTilt = 10;
  const portraitAspectPx = 16 / 9;
  const stretchedSlopeNorm = Math.tan((trueTilt * Math.PI) / 180) / portraitAspectPx;
  const stretched = makeHorizonImage(
    160,
    90,
    (x, w, h) => h * 0.4 + ((x + 0.5) / w - 0.5) * stretchedSlopeNorm * h
  );
  const corrected = estimateVisualHorizon(stretched, config.geometry, portraitAspectPx);
  assert.ok(
    Math.abs(corrected.horizonDeg - trueTilt) < 1.5,
    `stretched 9:16 override: expected ~${trueTilt} deg, got ${corrected.horizonDeg}`
  );
});

test('estimateVisualHorizon rejects cluttered vertical stripes and selectHorizon falls back to IMU', () => {
  const w = 160;
  const h = 90;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const val = x % 4 < 2 ? 220 : 40;
      const idx = (y * w + x) * 4;
      data[idx] = val;
      data[idx + 1] = val;
      data[idx + 2] = val;
      data[idx + 3] = 255;
    }
  }
  const visual = estimateVisualHorizon({ width: w, height: h, data }, config.geometry);
  const picked = selectHorizon({ visual, imuRollDeg: -3.5, geometryConfig: config.geometry });
  assert.equal(picked.horizonSource, 'imu');
  assert.equal(picked.horizonDeg, -3.5);

  const strongVisual = {
    horizonDeg: 1.2,
    horizonYNorm: 0.33,
    confidence: 0.9,
    spanRatio: 0.85,
  };
  const pickedVisual = selectHorizon({
    visual: strongVisual,
    imuRollDeg: -3.5,
    geometryConfig: config.geometry,
  });
  assert.equal(pickedVisual.horizonSource, 'ai_segmentation');
  assert.equal(pickedVisual.horizonDeg, 1.2);
});

test('GeometryTracker accumulates steadyDurationMs and resets immediately on shake', () => {
  const tracker = new GeometryTracker(config);
  const steadyImu = { rollDeg: 0, shakeScore: 0.05 };
  const shakyImu = { rollDeg: 0, shakeScore: 0.8 };

  const g0 = tracker.update({ imageData: null, imuState: steadyImu, timestampMs: 1000 });
  assert.equal(g0.isSteady, false);
  assert.equal(g0.steadyDurationMs, 0);

  const g1 = tracker.update({ imageData: null, imuState: steadyImu, timestampMs: 1499 });
  assert.equal(g1.isSteady, false);
  assert.equal(g1.steadyDurationMs, 499);

  const g2 = tracker.update({ imageData: null, imuState: steadyImu, timestampMs: 1500 });
  assert.equal(g2.isSteady, true);
  assert.equal(g2.steadyDurationMs, 500);

  const g3 = tracker.update({ imageData: null, imuState: shakyImu, timestampMs: 1600 });
  assert.equal(g3.isSteady, false);
  assert.equal(g3.steadyDurationMs, 0);

  tracker.reset();
  const g4 = tracker.update({ imageData: null, imuState: steadyImu, timestampMs: 2000 });
  assert.equal(g4.steadyDurationMs, 0);
});
