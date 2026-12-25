import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { generalMode } from '../src/layer4/modes/general.js';
import { portraitMode } from '../src/layer4/modes/portrait.js';
import { landscapeMode } from '../src/layer4/modes/landscape.js';
import { foodMode } from '../src/layer4/modes/food.js';
import { EvaluationEngine } from '../src/layer3/evaluationEngine.js';

const config = JSON.parse(fs.readFileSync(new URL('../public/config.json', import.meta.url), 'utf8'));

function basePerception(overrides = {}) {
  return {
    timestampMs: 1000,
    lighting: {
      frameMeanLuma: 128,
      overexposedPct: 0,
      underexposedPct: 0,
      backlitDiff: 5,
      faceMeanLuma: 135,
      faceContrast: 30,
      isFaceBlownOut: false,
      bands: {
        topMeanLuma: 180,
        middleMeanLuma: 110,
        bottomMeanLuma: 90,
        bottomContrast: 30,
        centerMeanLuma: 130,
        centerShadowPct: 5,
      },
      ...(overrides.lighting || {}),
    },
    geometry: {
      horizonDeg: 0,
      horizonSource: 'ai_segmentation',
      horizonConfidence: 0.9,
      isSteady: true,
      horizonYNorm: 0.3333,
      steadyDurationMs: 600,
      ...(overrides.geometry || {}),
    },
    subjects: {
      personCount: 0,
      primaryBoxNorm: null,
      frameScale: null,
      postureBase: null,
      clippedJoints: [],
      faceIssues: [],
      avgVisibility: 0,
      landmarks2D: {},
      ...(overrides.subjects || {}),
    },
  };
}

test('generalMode checks horizon, exposure, framing, and returns backlight key', () => {
  const clean = generalMode.evaluateFactors({
    perception: basePerception(),
    frameMeta: { imu: { pitchDeg: 0 } },
    config,
    options: {},
  });
  assert.equal(clean.horizon, 1);
  assert.equal(clean.lighting, 1);
  assert.equal(clean.framing, 1);

  const backlit = basePerception({ lighting: { backlitDiff: 65 } });
  const pen = generalMode.evaluateFactors({ perception: backlit, config, options: { acceptBacklight: false } });
  const acc = generalMode.evaluateFactors({ perception: backlit, config, options: { acceptBacklight: true } });
  assert.ok(pen.lighting < acc.lighting);
  assert.equal(
    generalMode.guidanceFor('lighting', { perception: backlit, config, options: { acceptBacklight: false }, score: pen.lighting }).key,
    'backlight'
  );
});

test('portraitMode evaluates headroom (~0.10), clipped joints, and objective face issues', () => {
  const ideal = basePerception({
    subjects: {
      personCount: 1,
      primaryBoxNorm: { x: 0.3, y: 0.1, w: 0.4, h: 0.7 },
      clippedJoints: [],
      faceIssues: [],
    },
  });
  const ok = portraitMode.evaluateFactors({ perception: ideal, config, options: {} });
  assert.equal(ok.headroom, 1);
  assert.equal(ok.jointCut, 1);
  assert.equal(ok.face, 1);

  const bad = basePerception({
    subjects: {
      personCount: 1,
      primaryBoxNorm: { x: 0.3, y: 0.0, w: 0.4, h: 0.9 },
      clippedJoints: ['left_wrist', 'right_wrist'],
      faceIssues: ['eyes_closed'],
    },
  });
  const scores = portraitMode.evaluateFactors({ perception: bad, config, options: {} });
  assert.ok(scores.headroom < 1);
  assert.equal(scores.jointCut, 0.5);
  assert.equal(scores.face, 0.55);
  assert.equal(
    portraitMode.guidanceFor('lighting', {
      perception: basePerception({ lighting: { backlitDiff: 65 } }),
      config,
      options: { acceptBacklight: false },
      score: 0.2,
    }).key,
    'backlight'
  );
});

test('landscapeMode evaluates horizon placement at 1/3, foreground contrast, and sky/ground separation', () => {
  const good = landscapeMode.evaluateFactors({ perception: basePerception(), config, options: {} });
  assert.equal(good.framing, 1);

  const centered = basePerception({ geometry: { horizonYNorm: 0.5 } });
  const cScore = landscapeMode.evaluateFactors({ perception: centered, config, options: {} });
  assert.ok(cScore.framing < 0.5);
  assert.equal(
    landscapeMode.guidanceFor('framing', { perception: centered, config, score: cScore.framing }).key,
    'horizon_thirds'
  );

  const flatFg = basePerception({
    lighting: {
      bands: { topMeanLuma: 180, middleMeanLuma: 100, bottomMeanLuma: 95, bottomContrast: 2, centerMeanLuma: 100, centerShadowPct: 0 },
    },
  });
  const fgScore = landscapeMode.evaluateFactors({ perception: flatFg, config, options: {} });
  assert.ok(fgScore.framing < 0.2);
  assert.equal(
    landscapeMode.guidanceFor('framing', { perception: flatFg, config, score: fgScore.framing }).key,
    'foreground'
  );

  const lowSep = basePerception({
    lighting: {
      bands: { topMeanLuma: 120, middleMeanLuma: 118, bottomMeanLuma: 95, bottomContrast: 30, centerMeanLuma: 110, centerShadowPct: 0 },
    },
  });
  const sepScore = landscapeMode.evaluateFactors({ perception: lowSep, config, options: {} });
  assert.ok(sepScore.framing < 0.3);
  assert.equal(
    landscapeMode.guidanceFor('framing', { perception: lowSep, config, score: sepScore.framing }).key,
    'sky_ground_ratio'
  );
});

test('landscapeMode reaches READY_TO_SHOOT on IMU fallback (horizonYNorm: null) while still checking bands', () => {
  const engine = new EvaluationEngine({ config });
  const imuFallback = basePerception({
    geometry: {
      horizonDeg: 0,
      horizonSource: 'imu',
      horizonConfidence: 1.0,
      isSteady: true,
      horizonYNorm: null,
      steadyDurationMs: 600,
    },
  });
  const ready = engine.evaluate({
    perception: imuFallback,
    frameMeta: { timestampMs: 1000, cameraResetSeq: 0, imu: { pitchDeg: 0, shakeScore: 0.02 } },
    modeSpec: landscapeMode,
  });
  assert.equal(ready.phase, 'READY_TO_SHOOT');
  assert.equal(ready.frameReady, true);
  assert.equal(ready.scores.total, 1);

  const weakFg = basePerception({
    geometry: { horizonDeg: 0, horizonSource: 'imu', horizonConfidence: 1.0, isSteady: true, horizonYNorm: null, steadyDurationMs: 600 },
    lighting: {
      bands: { topMeanLuma: 180, middleMeanLuma: 100, bottomMeanLuma: 95, bottomContrast: 2, centerMeanLuma: 100, centerShadowPct: 0 },
    },
  });
  const fgRes = landscapeMode.evaluateFactors({ perception: weakFg, config, options: {} });
  assert.ok(fgRes.framing < 0.2);
  assert.equal(
    landscapeMode.guidanceFor('framing', { perception: weakFg, config, score: fgRes.framing }).key,
    'foreground'
  );

  const weakSep = basePerception({
    geometry: { horizonDeg: 0, horizonSource: 'imu', horizonConfidence: 1.0, isSteady: true, horizonYNorm: null, steadyDurationMs: 600 },
    lighting: {
      bands: { topMeanLuma: 120, middleMeanLuma: 118, bottomMeanLuma: 95, bottomContrast: 30, centerMeanLuma: 110, centerShadowPct: 0 },
    },
  });
  const sepRes = landscapeMode.evaluateFactors({ perception: weakSep, config, options: {} });
  assert.ok(sepRes.framing < 0.3);
  assert.equal(
    landscapeMode.guidanceFor('framing', { perception: weakSep, config, score: sepRes.framing }).key,
    'sky_ground_ratio'
  );
});

test('all 4 modes apply config.lighting.backlightPenaltyScale identically', () => {
  const expected = 1 - config.lighting.backlightPenaltyScale;
  const severe = basePerception({ lighting: { backlitDiff: config.lighting.backlitDiffBad + 10 } });
  for (const mode of [generalMode, portraitMode, landscapeMode, foodMode]) {
    const res = mode.evaluateFactors({
      perception: severe,
      frameMeta: { imu: { pitchDeg: mode.id === 'food' ? 80 : 0 } },
      config,
      options: { acceptBacklight: false },
    });
    assert.ok(
      Math.abs(res.lighting - expected) < 1e-6,
      `${mode.id}: expected ${expected}, got ${res.lighting}`
    );
  }
});

test('foodMode uses Worker A1 pitchDeg convention (0 eye, +45 angled, +90 flat-lay) and flags center shadow', () => {
  const flatLay = foodMode.evaluateFactors({
    perception: basePerception({ geometry: { horizonDeg: 12 } }),
    frameMeta: { imu: { pitchDeg: 85 } },
    config,
    options: {},
  });
  assert.equal(flatLay.horizon, 1);

  const angled45 = foodMode.evaluateFactors({
    perception: basePerception({ geometry: { horizonDeg: 0 } }),
    frameMeta: { imu: { pitchDeg: 45 } },
    config,
    options: {},
  });
  assert.equal(angled45.horizon, 1);

  const eyeLevel = foodMode.evaluateFactors({
    perception: basePerception(),
    frameMeta: { imu: { pitchDeg: 0 } },
    config,
    options: {},
  });
  assert.equal(eyeLevel.horizon, 0);
  assert.equal(
    foodMode.guidanceFor('horizon', {
      perception: basePerception(),
      frameMeta: { imu: { pitchDeg: 0 } },
      config,
      score: 0,
    }).key,
    'food_pitch'
  );

  const shadowed = basePerception({
    lighting: {
      bands: { topMeanLuma: 150, middleMeanLuma: 110, bottomMeanLuma: 100, bottomContrast: 25, centerMeanLuma: 40, centerShadowPct: 75 },
    },
  });
  const shScore = foodMode.evaluateFactors({
    perception: shadowed,
    frameMeta: { imu: { pitchDeg: 80 } },
    config,
    options: {},
  });
  assert.ok(shScore.lighting < 0.5);
  assert.equal(
    foodMode.guidanceFor('lighting', {
      perception: shadowed,
      frameMeta: { imu: { pitchDeg: 80 } },
      config,
      options: {},
      score: shScore.lighting,
    }).key,
    'center_shadow'
  );

  const offCenter = basePerception({
    subjects: { primaryBoxNorm: { x: 0.05, y: 0.05, w: 0.2, h: 0.2 } },
  });
  const ocScore = foodMode.evaluateFactors({
    perception: offCenter,
    frameMeta: { imu: { pitchDeg: 80 } },
    config,
    options: {},
  });
  assert.ok(ocScore.framing < 0.2);
});

test('portraitMode scoreHeadroom is continuous across headroomMax boundary', () => {
  const sAt = portraitMode.evaluateFactors({
    perception: basePerception({
      subjects: { personCount: 1, primaryBoxNorm: { x: 0.3, y: config.modes.portrait.headroomMax, w: 0.4, h: 0.6 } },
    }),
    config,
    options: {},
  }).headroom;
  const sJustPast = portraitMode.evaluateFactors({
    perception: basePerception({
      subjects: { personCount: 1, primaryBoxNorm: { x: 0.3, y: config.modes.portrait.headroomMax + 0.001, w: 0.4, h: 0.6 } },
    }),
    config,
    options: {},
  }).headroom;
  assert.ok(sJustPast <= sAt, `expected monotonic decrease: ${sAt} -> ${sJustPast}`);
  assert.ok(Math.abs(sAt - sJustPast) < 0.02, `expected smooth continuity at boundary: ${sAt} vs ${sJustPast}`);
});
