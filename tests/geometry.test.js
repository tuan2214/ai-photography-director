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
  assert.equal(tracker.getLastSceneDiagnostics(), null);
});

import { analyzeSceneSegmentation } from '../src/layer2/sceneSegmenter.js';

function makeColorScene(w, h, pixelFn) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const [r, g, b] = pixelFn(x, y, w, h);
      const idx = (y * w + x) * 4;
      data[idx] = r;
      data[idx + 1] = g;
      data[idx + 2] = b;
      data[idx + 3] = 255;
    }
  }
  return { width: w, height: h, data };
}

test('analyzeSceneSegmentation detects clean blue sky + textured ground horizon and rejects disconnected bright bottom patch', () => {
  const w = 160;
  const h = 90;
  const img = makeColorScene(w, h, (x, y) => {
    const hy = 30 + (x - w / 2) * Math.tan((8 * Math.PI) / 180);
    if (y < hy) return [120, 180, 240]; // blue sky
    // Disconnected bright white shirt/table patch in lower-middle frame
    if (y >= 62 && y < 78 && x >= 60 && x < 100) return [245, 245, 245];
    // Textured green/brown foreground in bottom third
    if (y >= 60) {
      const tex = (x + y) % 2 === 0 ? 40 : 100;
      return [tex, tex + 25, 30];
    }
    return [90, 110, 50];
  });

  const scene = analyzeSceneSegmentation(img, config.sceneSegmentation, config.geometry);
  assert.equal(scene.isUrbanCluttered, false);
  assert.ok(scene.skyRatio > 0.25 && scene.skyRatio < 0.45, `skyRatio=${scene.skyRatio}`);
  assert.ok(scene.groundRatio > 0.4, `groundRatio=${scene.groundRatio}`);
  assert.ok(scene.foregroundDetailRatio >= config.sceneSegmentation.foregroundDetailMinRatio);
  assert.equal(scene.hasForegroundDetail, true);
  assert.ok(Math.abs(scene.horizonDeg - 8) < 1.8, `horizonDeg=${scene.horizonDeg}`);
  assert.ok(scene.confidence >= config.geometry.visualMinConfidence);
  assert.ok(scene.spanRatio >= config.sceneSegmentation.minBoundarySpanRatio);

  const tracker = new GeometryTracker(config);
  const g = tracker.update({ imageData: img, imuState: { rollDeg: -5, shakeScore: 0 }, timestampMs: 1000, mode: 'landscape' });
  assert.equal(g.horizonSource, 'ai_segmentation');
  assert.ok(Math.abs(g.horizonDeg - 8) < 1.8);
  assert.equal(tracker.getLastSceneDiagnostics().visualMethod, 'semantic_sky');
});

test('GeometryTracker rejects urban vertical clutter and jagged skylines to IMU fallback', () => {
  const w = 160;
  const h = 90;

  // Urban vertical stripes -> urbanClutterScore > maxUrbanVerticalClutter
  const cluttered = makeColorScene(w, h, (x) => (x % 4 < 2 ? [220, 220, 230] : [40, 40, 50]));
  const clutterScene = analyzeSceneSegmentation(cluttered, config.sceneSegmentation, config.geometry);
  assert.ok(clutterScene.urbanClutterScore > config.sceneSegmentation.maxUrbanVerticalClutter);
  assert.equal(clutterScene.isUrbanCluttered, true);

  const tracker = new GeometryTracker(config);
  const gClutter = tracker.update({
    imageData: cluttered,
    imuState: { rollDeg: -4.2, shakeScore: 0 },
    timestampMs: 1000,
    mode: 'landscape',
  });
  assert.equal(gClutter.horizonSource, 'imu');
  assert.equal(gClutter.horizonDeg, -4.2);
  assert.equal(tracker.getLastSceneDiagnostics().visualMethod, 'imu_clutter_rejected');

  // Jagged skyline (alternating tall/short towers) -> jaggedRatio > maxJaggedRatio
  const jagged = makeColorScene(w, h, (x, y) => {
    const towerIdx = Math.floor(x / 7);
    const roofY = towerIdx % 2 === 0 ? 18 : 54;
    return y < roofY ? [135, 190, 245] : [60, 55, 50];
  });
  const jaggedScene = analyzeSceneSegmentation(jagged, config.sceneSegmentation, config.geometry);
  assert.ok(jaggedScene.jaggedRatio > config.sceneSegmentation.maxJaggedRatio, `jaggedRatio=${jaggedScene.jaggedRatio}`);
  assert.equal(jaggedScene.isUrbanCluttered, true);

  const gJagged = tracker.update({
    imageData: jagged,
    imuState: { rollDeg: 2.5, shakeScore: 0 },
    timestampMs: 1200,
    mode: 'landscape',
  });
  assert.equal(gJagged.horizonSource, 'imu');
  assert.equal(gJagged.horizonDeg, 2.5);
  assert.equal(tracker.getLastSceneDiagnostics().visualMethod, 'imu_clutter_rejected');
});

test('analyzeSceneSegmentation detects calm water, flat foreground, and runs 160x90 under 2ms', () => {
  const w = 160;
  const h = 90;
  // Bright sky top (0..30), dark shoreline barrier (30..36), calm blue water (36..90)
  const lake = makeColorScene(w, h, (_x, y) => {
    if (y < 30) return [150, 200, 250];
    if (y < 36) return [40, 70, 35];
    return [70, 125, 165]; // smooth blue-cyan calm water
  });
  const scene = analyzeSceneSegmentation(lake, config.sceneSegmentation, config.geometry);
  assert.ok(scene.skyRatio > 0.28, `skyRatio=${scene.skyRatio}`);
  assert.ok(scene.waterRatio > 0.45, `waterRatio=${scene.waterRatio}`);
  assert.equal(scene.foregroundDetailRatio, 0);
  assert.equal(scene.hasForegroundDetail, false);
  assert.ok(Math.abs(scene.skyRatio + scene.waterRatio + scene.groundRatio - 1) < 1e-6);

  // Backward compatibility when config.sceneSegmentation is omitted
  const legacyTracker = new GeometryTracker({ geometry: config.geometry, imu: config.imu });
  const legacy = legacyTracker.update({
    imageData: makeHorizonImage(160, 90, () => 30),
    imuState: { rollDeg: 0, shakeScore: 0 },
    timestampMs: 1000,
  });
  assert.equal(legacy.horizonSource, 'ai_segmentation');
  assert.equal(legacyTracker.getLastSceneDiagnostics(), null);

  // Performance budget check: < 2ms average per 160x90 frame
  for (let i = 0; i < 5; i += 1) {
    analyzeSceneSegmentation(lake, config.sceneSegmentation, config.geometry);
  }
  const iters = 40;
  const t0 = performance.now();
  for (let i = 0; i < iters; i += 1) {
    analyzeSceneSegmentation(lake, config.sceneSegmentation, config.geometry);
  }
  const avgMs = (performance.now() - t0) / iters;
  assert.ok(avgMs < 2.0, `expected < 2ms per 160x90 frame, got ${avgMs.toFixed(3)}ms`);
});

test('analyzeSceneSegmentation requires sceneConfig and geometryConfig and applies skyBarrierTopRatio', () => {
  const w = 160;
  const h = 90;
  // Bright sky (0..10), luminance drop > waterMaxVertGrad (18) to blue below (10..40), ground (40..90)
  const frame = makeColorScene(w, h, (_x, y) => {
    if (y < 10) return [230, 235, 240];
    if (y < 40) return [100, 150, 200];
    return [50, 60, 40];
  });

  assert.throws(() => analyzeSceneSegmentation(frame, null, config.geometry), TypeError);
  assert.throws(() => analyzeSceneSegmentation(frame, config.sceneSegmentation), TypeError);
  assert.throws(() => analyzeSceneSegmentation(frame, config.sceneSegmentation, null), TypeError);

  const lowBarrier = analyzeSceneSegmentation(
    frame,
    { ...config.sceneSegmentation, skyBarrierTopRatio: 0.05 },
    config.geometry
  );
  const highBarrier = analyzeSceneSegmentation(
    frame,
    { ...config.sceneSegmentation, skyBarrierTopRatio: 0.2 },
    config.geometry
  );
  assert.ok(
    highBarrier.skyRatio > lowBarrier.skyRatio,
    `expected skyBarrierTopRatio=0.20 skyRatio (${highBarrier.skyRatio}) > 0.05 (${lowBarrier.skyRatio})`
  );
});

test('analyzeSceneSegmentation classifies night/sunset sky, enforces pitch gate, rejects indoor tile water, detects sun disc vs border glare, and guards IMU roll', () => {
  const w = 160;
  const h = 90;

  // 1. Night sky (top dark smooth, bottom dimly lit buildings)
  const night = makeColorScene(w, h, (x, y) => {
    if (y < 32) return [18, 22, 34];
    return x % 16 < 8 ? [55, 45, 35] : [80, 65, 50];
  });
  const nightRes = analyzeSceneSegmentation(night, config.sceneSegmentation, config.geometry);
  assert.equal(nightRes.skyType, 'night');
  assert.ok(nightRes.skyRatio >= 0.25, `night skyRatio=${nightRes.skyRatio}`);

  // 2. Sunset sky with reflected warm ocean and compact interior sun disc
  const sunsetOcean = makeColorScene(w, h, (x, y) => {
    const dx = x - 88;
    const dy = y - 26;
    if (dx * dx + dy * dy <= 6 * 6) return [255, 250, 235]; // sun disc
    if (y < 42) return [245, 145, 90]; // smooth warm sunset sky (~169 luma)
    return [195, 118, 68]; // smooth warm reflected ocean (~135 luma)
  });
  const sunsetRes = analyzeSceneSegmentation(sunsetOcean, config.sceneSegmentation, config.geometry);
  assert.equal(sunsetRes.skyType, 'sunset');
  assert.ok(sunsetRes.skyRatio >= 0.4, `sunset skyRatio=${sunsetRes.skyRatio}`);
  assert.ok(sunsetRes.waterRatio > 0.1, `reflected sunset waterRatio=${sunsetRes.waterRatio}`);
  assert.ok(sunsetRes.sunPointNorm !== null, 'expected sunPointNorm on sunset ocean');
  assert.ok(Math.abs(sunsetRes.sunPointNorm.x - 88 / w) < 0.05);

  // 3. Border glare rejected as sun disc
  const borderGlare = makeColorScene(w, h, (x, y) => {
    if (x < 6 && y < 20) return [255, 255, 255]; // border glare inside margin
    if (y < 45) return [230, 125, 75];
    return [50, 40, 35];
  });
  const glareRes = analyzeSceneSegmentation(borderGlare, config.sceneSegmentation, config.geometry);
  assert.equal(glareRes.sunPointNorm, null);

  // 4. Pitch gate blocks sky detection when tilted steeply downward (food/tabletop)
  const pitchedSky = analyzeSceneSegmentation(
    sunsetOcean,
    config.sceneSegmentation,
    config.geometry,
    undefined,
    { pitchDeg: 35 }
  );
  assert.equal(pitchedSky.skyRatio, 0);
  assert.equal(pitchedSky.skyType, 'none');

  // 5. Indoor beige/grey tile floor produces 0% false water
  const indoorTiles = makeColorScene(w, h, (x, y) => {
    if (y < 30) return [170, 165, 155]; // ceiling/wall
    const seam = x % 24 === 0 || y % 20 === 0;
    return seam ? [110, 105, 98] : [168, 162, 150]; // neutral beige/grey tiles
  });
  const indoorRes = analyzeSceneSegmentation(indoorTiles, config.sceneSegmentation, config.geometry);
  assert.equal(indoorRes.waterRatio, 0, `expected 0 water on indoor tiles, got ${indoorRes.waterRatio}`);

  // 6. IMU-roll guard when hasImu === true overrides disagreeing visual roll while keeping horizonYNorm
  const tiltedSky = makeColorScene(w, h, (x, y) => {
    const hy = 30 + (x - w / 2) * Math.tan((9 * Math.PI) / 180);
    return y < hy ? [135, 190, 245] : [60, 75, 40];
  });
  const tracker = new GeometryTracker(config);
  const guarded = tracker.update({
    imageData: tiltedSky,
    imuState: { rollDeg: 0, pitchDeg: 0, shakeScore: 0, hasImu: true },
    timestampMs: 1000,
    mode: 'landscape',
  });
  assert.equal(guarded.horizonDeg, 0);
  assert.equal(guarded.horizonSource, 'ai_segmentation');
  assert.ok(Number.isFinite(guarded.horizonYNorm));
  assert.equal(tracker.getLastSceneDiagnostics().visualMethod, 'imu_roll_semantic_y');
});

