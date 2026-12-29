import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  computeAnalysisDimensions,
  derivePoseBoxes,
  resolveHorizonPolicy,
  shouldSuppressCeilingAsSky,
  analyzeLightingAndScene,
  validateLightingConfig,
} from '../src/layer2/lightingScene.js';
import { analyzeLighting } from '../src/layer2/lighting.js';
import { analyzeSceneSegmentation } from '../src/layer2/sceneSegmenter.js';
import { PerceptionPipeline } from '../src/layer2/perceptionPipeline.js';
import { validatePerceptionData } from '../src/contracts/schemas.js';

const config = JSON.parse(fs.readFileSync(new URL('../public/config.json', import.meta.url), 'utf8'));

function makeSolidImage(w, h, r, g, b) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i += 1) {
    const p = i * 4;
    data[p] = r;
    data[p + 1] = g;
    data[p + 2] = b;
    data[p + 3] = 255;
  }
  return { width: w, height: h, data };
}

function makePoseArray(overrides = {}) {
  const pts = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, z: 0, v: 0, p: 0 }));
  const set = (idx, x, y, v = 0.95, p = 0.95) => {
    pts[idx] = { x, y, z: 0, v, p };
  };
  set(0, 0.5, 0.25); // nose
  set(2, 0.53, 0.23); // left_eye
  set(5, 0.47, 0.23); // right_eye
  set(7, 0.56, 0.25); // left_ear
  set(8, 0.44, 0.25); // right_ear
  set(9, 0.52, 0.28); // mouth_left
  set(10, 0.48, 0.28); // mouth_right
  set(11, 0.62, 0.38); // left_shoulder
  set(12, 0.38, 0.38); // right_shoulder
  set(23, 0.58, 0.64); // left_hip
  set(24, 0.42, 0.64); // right_hip
  for (const [idx, val] of Object.entries(overrides)) {
    pts[Number(idx)] = val;
  }
  return pts;
}

test('computeAnalysisDimensions preserves aspect ratio within area budget', () => {
  const portrait = computeAnalysisDimensions(1080, 1920, config.lighting.analysisTargetArea);
  assert.ok(portrait.height > portrait.width);
  assert.ok(Math.abs(portrait.width / portrait.height - 9 / 16) < 0.05);
  assert.ok(portrait.width * portrait.height <= config.lighting.analysisTargetArea * 1.15);
});

test('analyzeLightingAndScene guards 1x1 frames, invalid dimensions, RGB clamping, and missing config', () => {
  const oneByOne = makeSolidImage(1, 1, 200, 200, 200);
  const r1 = analyzeLightingAndScene(oneByOne, {
    lightingConfig: config.lighting,
    geometryConfig: config.geometry,
    sceneConfig: config.sceneSegmentation,
  });
  assert.ok(Number.isFinite(r1.avgLuma));
  assert.ok(Number.isFinite(r1.backlitDiff));

  // Warm run (reuses internal scratch buffers)
  const r2 = analyzeLightingAndScene(makeSolidImage(1, 1, 30, 30, 30), {
    lightingConfig: config.lighting,
    geometryConfig: config.geometry,
    sceneConfig: config.sceneSegmentation,
  });
  assert.ok(r2.avgLuma < 40);

  assert.throws(() => validateLightingConfig({}), TypeError);
  assert.throws(
    () =>
      analyzeLightingAndScene(
        { width: 0.5, height: 10, data: new Uint8ClampedArray(40) },
        { lightingConfig: config.lighting }
      ),
    TypeError
  );

  // Plain JS RGB array values outside [0, 255] are clamped cleanly
  const unclamped = { width: 4, height: 4, data: new Array(4 * 4 * 4).fill(999) };
  for (let i = 0; i < unclamped.data.length; i += 4) {
    unclamped.data[i] = 400;
    unclamped.data[i + 1] = -50;
    unclamped.data[i + 2] = 300;
    unclamped.data[i + 3] = 255;
  }
  const rc = analyzeLightingAndScene(unclamped, {
    lightingConfig: config.lighting,
    geometryConfig: config.geometry,
    sceneConfig: config.sceneSegmentation,
  });
  assert.ok(rc.avgLuma >= 0 && rc.avgLuma <= 255);
});

test('derivePoseBoxes fails closed on missing v/p, sets upperBodyBoxNorm: null on short array, and marks isRearFacingCalibrated: false', () => {
  const shortOut = derivePoseBoxes([{ x: 0.5, y: 0.5, v: 0.9, p: 0.9 }], config.lighting);
  assert.equal(shortOut.upperBodyBoxNorm, null);
  assert.equal(shortOut.faceBoxNorm, null);
  assert.equal(shortOut.isRearFacingCalibrated, false);

  const missingVp = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5 }));
  const failClosed = derivePoseBoxes(missingVp, config.lighting);
  assert.equal(failClosed.subjectBoxNorm, null);
  assert.equal(failClosed.torsoBoxNorm, null);
  assert.equal(failClosed.isRearFacingCalibrated, false);
});

test('front-lit portrait with white ceiling enforces backlitDiff < backlitDiffWarn, canonical left/right tags, and faceSkinPercentileLuma', () => {
  const w = 90;
  const h = 160;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const p = (y * w + x) * 4;
      if (y < Math.floor(h * 0.25)) {
        // Uniform white indoor ceiling
        data[p] = 235;
        data[p + 1] = 235;
        data[p + 2] = 235;
      } else {
        // Well-lit subject face & room
        data[p] = 175;
        data[p + 1] = 165;
        data[p + 2] = 155;
      }
      data[p + 3] = 255;
    }
  }
  const landmarks = makePoseArray();
  const res = analyzeLightingAndScene(
    { width: w, height: h, data },
    {
      lightingConfig: config.lighting,
      geometryConfig: config.geometry,
      sceneConfig: config.sceneSegmentation,
      landmarks,
      timestampMs: Date.now(),
    }
  );
  assert.equal(res.isBacklit, false);
  assert.ok(res.backlitDiff < config.lighting.backlitDiffWarn);
  assert.ok('rawBacklitDiff' in res.backlitDiagnostics);
  assert.ok('faceSkinPercentileLuma' in res.backlitDiagnostics);
  assert.equal('faceSkinP75Luma' in res.backlitDiagnostics, false);
  for (const tag of res.lightingTags) {
    assert.notEqual(tag, 'side-left');
    assert.notEqual(tag, 'side-right');
  }
  assert.equal(res.ceilingSuspect, true);
  assert.equal(resolveHorizonPolicy(['indoor'], config.geometry, true), 'imu_primary');
  assert.equal(
    shouldSuppressCeilingAsSky(
      {
        topBgPixelCount: 1200,
        topBgP75Luma: 230,
        brightBandFrac: 0.95,
        topBgBrightSatMean: 0.02,
        topBgBrightStdLuma: 3,
      },
      config.sceneSegmentation
    ),
    true
  );
});

test('indoor white ceiling suppresses sky in sceneSegmenter and forces imu_indoor_primary in PerceptionPipeline', () => {
  const w = 160;
  const h = 90;
  const indoorImg = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const p = (y * w + x) * 4;
      if (y < 28) {
        indoorImg[p] = 235;
        indoorImg[p + 1] = 235;
        indoorImg[p + 2] = 235;
      } else if (y > 40 && y < 44) {
        // Horizontal table edge that must NOT be latched indoors
        indoorImg[p] = 35;
        indoorImg[p + 1] = 35;
        indoorImg[p + 2] = 35;
      } else {
        indoorImg[p] = 150;
        indoorImg[p + 1] = 145;
        indoorImg[p + 2] = 140;
      }
      indoorImg[p + 3] = 255;
    }
  }

  const suppressed = analyzeSceneSegmentation(
    { width: w, height: h, data: indoorImg },
    config.sceneSegmentation,
    config.geometry,
    undefined,
    { suppressCeilingAsSky: true }
  );
  assert.equal(suppressed.ceilingSuppressed, true);
  assert.equal(suppressed.skyRatio, 0);
  assert.equal(suppressed.skyType, 'none');

  const rawLm = makePoseArray();
  const fakeDetector = {
    detectWithFaceBox: () => ({
      subjects: {
        personCount: 1,
        primaryBoxNorm: { x: 0.3, y: 0.15, w: 0.4, h: 0.7 },
        frameScale: 'half_body',
        postureBase: 'standing',
        clippedJoints: [],
        faceIssues: [],
        avgVisibility: 0.9,
        landmarks2D: { nose: { x: 0.5, y: 0.25, v: 0.95 } },
      },
      faceBoxNorm: { x: 0.42, y: 0.18, w: 0.16, h: 0.14 },
      diagnostics: { rawPersonCount: 1, rawLandmarks: rawLm, lastStage: 'scan' },
    }),
  };

  const pipeline = new PerceptionPipeline({ config, subjectDetector: fakeDetector });
  const out = pipeline.analyze({
    frameMeta: {
      timestampMs: Date.now(),
      cameraResetSeq: 0,
      analysisSize: { width: 90, height: 160 },
      imu: { rollDeg: -2.5, pitchDeg: 0, shakeScore: 0 },
    },
    imageData: { width: w, height: h, data: indoorImg },
    imageSource: {},
    mode: 'portrait',
    hasImu: true,
  });
  assert.equal(validatePerceptionData(out).valid, true);
  assert.equal(out.geometry.horizonSource, 'imu');
  assert.equal(out.geometry.horizonDeg, -2.5);
  assert.equal(pipeline.getLastSceneDiagnostics().visualMethod, 'imu_indoor_primary');
  assert.equal(out.lighting.horizonPolicy, 'imu_primary');
});

test('analyzeLighting preserves legacy backlitDiff in food mode and meets < 2.0 ms budgets', () => {
  const w = 90;
  const h = 160;
  const img = makeSolidImage(w, h, 230, 230, 230);
  for (let y = 40; y < 120; y += 1) {
    for (let x = 22; x < 68; x += 1) {
      const p = (y * w + x) * 4;
      img.data[p] = 40;
      img.data[p + 1] = 40;
      img.data[p + 2] = 40;
    }
  }
  const baseFood = analyzeLighting(img, { lightingConfig: config.lighting, mode: 'food' });
  const dishFood = analyzeLighting(img, {
    lightingConfig: config.lighting,
    mode: 'food',
    subjectBoxNorm: { x: 0, y: 0, w: 0.2, h: 0.2 },
    landmarks: makePoseArray(),
  });
  assert.equal(dishFood.backlitDiff, baseFood.backlitDiff);

  // Warmup + benchmark analyzeLightingAndScene on 90x160
  for (let i = 0; i < 20; i += 1) {
    analyzeLightingAndScene(img, {
      lightingConfig: config.lighting,
      geometryConfig: config.geometry,
      sceneConfig: config.sceneSegmentation,
    });
  }
  const iters = 100;
  const t0 = performance.now();
  for (let i = 0; i < iters; i += 1) {
    analyzeLightingAndScene(img, {
      lightingConfig: config.lighting,
      geometryConfig: config.geometry,
      sceneConfig: config.sceneSegmentation,
    });
  }
  const lightMs = (performance.now() - t0) / iters;
  assert.ok(lightMs < 2.0, `analyzeLightingAndScene 90x160 expected < 2.0ms, got ${lightMs.toFixed(3)}ms`);

  // Warmup + benchmark analyzeSceneSegmentation on 160x90
  const land = makeSolidImage(160, 90, 120, 175, 235);
  for (let i = 0; i < 5; i += 1) {
    analyzeSceneSegmentation(land, config.sceneSegmentation, config.geometry);
  }
  const t1 = performance.now();
  for (let i = 0; i < iters; i += 1) {
    analyzeSceneSegmentation(land, config.sceneSegmentation, config.geometry);
  }
  const segMs = (performance.now() - t1) / iters;
  assert.ok(segMs < 2.0, `analyzeSceneSegmentation 160x90 expected < 2.0ms, got ${segMs.toFixed(3)}ms`);
});
