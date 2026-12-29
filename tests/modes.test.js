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

test('foodMode checks edge clipping, dish size, directional centering, and directional pitch guidance', () => {
  // Missing box stays safely at framing = 1
  const noBox = basePerception({ subjects: { primaryBoxNorm: null } });
  assert.equal(
    foodMode.evaluateFactors({ perception: noBox, frameMeta: { imu: { pitchDeg: 80 } }, config }).framing,
    1
  );
  assert.equal(
    foodMode.guidanceFor('framing', { perception: noBox, frameMeta: { imu: { pitchDeg: 80 } }, config, score: 1 }).message,
    'Đặt món ăn vào giữa khung'
  );

  // Edge clip on all 4 edges (centered large dish so centerScore=1 and areaScore=1)
  const edgeCases = [
    { x: 0.01, y: 0.25, w: 0.9, h: 0.5 }, // left
    { x: 0.09, y: 0.25, w: 0.9, h: 0.5 }, // right
    { x: 0.25, y: 0.005, w: 0.5, h: 0.9 }, // top
    { x: 0.25, y: 0.09, w: 0.5, h: 0.9 }, // bottom
  ];
  for (const box of edgeCases) {
    const p = basePerception({ subjects: { primaryBoxNorm: box } });
    const res = foodMode.evaluateFactors({ perception: p, frameMeta: { imu: { pitchDeg: 80 } }, config });
    const g = foodMode.guidanceFor('framing', { perception: p, frameMeta: { imu: { pitchDeg: 80 } }, config, score: res.framing });
    assert.ok(res.framing < 1, `expected edge clip penalty for ${JSON.stringify(box)}`);
    assert.equal(g.key, 'food_edge_clip');
    assert.equal(g.message, 'Lùi nhẹ để không cắt mép món ăn');
  }

  // Too far (small centered dish, area = 0.01 < 0.06)
  const tinyDish = basePerception({ subjects: { primaryBoxNorm: { x: 0.45, y: 0.45, w: 0.1, h: 0.1 } } });
  const tinyRes = foodMode.evaluateFactors({ perception: tinyDish, frameMeta: { imu: { pitchDeg: 80 } }, config });
  assert.ok(Math.abs(tinyRes.framing - 0.01 / config.modes.food.foodMinAreaTarget) < 1e-6);
  const tinyGuidance = foodMode.guidanceFor('framing', { perception: tinyDish, frameMeta: { imu: { pitchDeg: 80 } }, config, score: tinyRes.framing });
  assert.equal(tinyGuidance.key, 'food_too_far');
  assert.equal(tinyGuidance.message, 'Đưa máy lại gần món ăn hơn');

  // Directional food_center (large enough & away from edges)
  const dirCases = [
    { box: { x: 0.05, y: 0.35, w: 0.3, h: 0.3 }, expected: 'Dịch máy sang trái đưa món ăn vào giữa' },
    { box: { x: 0.65, y: 0.35, w: 0.3, h: 0.3 }, expected: 'Dịch máy sang phải đưa món ăn vào giữa' },
    { box: { x: 0.35, y: 0.05, w: 0.3, h: 0.3 }, expected: 'Dịch máy lên đưa món ăn vào giữa' },
    { box: { x: 0.35, y: 0.65, w: 0.3, h: 0.3 }, expected: 'Dịch máy xuống đưa món ăn vào giữa' },
  ];
  for (const tc of dirCases) {
    const p = basePerception({ subjects: { primaryBoxNorm: tc.box } });
    const res = foodMode.evaluateFactors({ perception: p, frameMeta: { imu: { pitchDeg: 80 } }, config });
    const g = foodMode.guidanceFor('framing', { perception: p, frameMeta: { imu: { pitchDeg: 80 } }, config, score: res.framing });
    assert.ok(res.framing < 1);
    assert.equal(g.key, 'food_center');
    assert.equal(g.message, tc.expected);
  }

  // Directional food_pitch guidance
  const shallowPitch = foodMode.guidanceFor('horizon', {
    perception: basePerception(),
    frameMeta: { imu: { pitchDeg: 10 } },
    config,
    score: 0,
  });
  assert.equal(shallowPitch.key, 'food_pitch');
  assert.equal(shallowPitch.message, 'Cúi máy xuống góc 45° hoặc thẳng 90°');

  const midPitch = foodMode.guidanceFor('horizon', {
    perception: basePerception(),
    frameMeta: { imu: { pitchDeg: 62 } },
    config,
    score: 0.8,
  });
  assert.equal(midPitch.key, 'food_pitch');
  assert.equal(midPitch.message, 'Nghiêng rõ 45° hoặc cúi thẳng 90°');
});

test('landscapeMode handles optional scene bands (bottomDetailRatio, skyRatio, waterRatio) with backward compatibility', () => {
  // Backward-compat fallback when skyRatio/waterRatio/bottomDetailRatio are omitted
  const legacyCentered = basePerception({ geometry: { horizonYNorm: 0.5 } });
  const legacyScore = landscapeMode.evaluateFactors({ perception: legacyCentered, config });
  assert.ok(legacyScore.framing < 0.5);
  const legacyG = landscapeMode.guidanceFor('framing', { perception: legacyCentered, config, score: legacyScore.framing });
  assert.equal(legacyG.key, 'horizon_thirds');
  assert.equal(legacyG.message, 'Đặt chân trời ở vạch 1/3');

  // Low bottomDetailRatio lowers foreground even when bottomContrast is strong
  const lowDetail = basePerception({
    lighting: {
      bands: {
        topMeanLuma: 180,
        middleMeanLuma: 100,
        bottomMeanLuma: 90,
        bottomContrast: 30,
        bottomDetailRatio: 0.03,
        centerMeanLuma: 110,
        centerShadowPct: 0,
      },
    },
  });
  const detailScore = landscapeMode.evaluateFactors({ perception: lowDetail, config });
  assert.ok(Math.abs(detailScore.framing - 0.03 / config.modes.landscape.foregroundDetailMin) < 1e-6);
  assert.equal(
    landscapeMode.guidanceFor('framing', { perception: lowDetail, config, score: detailScore.framing }).key,
    'foreground'
  );

  // Sufficient bottomDetailRatio keeps framing = 1
  const richDetail = basePerception({
    lighting: {
      bands: {
        topMeanLuma: 180,
        middleMeanLuma: 100,
        bottomMeanLuma: 90,
        bottomContrast: 30,
        bottomDetailRatio: 0.25,
        centerMeanLuma: 110,
        centerShadowPct: 0,
      },
    },
  });
  assert.equal(landscapeMode.evaluateFactors({ perception: richDetail, config }).framing, 1);

  // Directional skyRatio messages on horizon_thirds
  const skyHeavy = basePerception({
    geometry: { horizonYNorm: 0.5 },
    lighting: {
      bands: {
        topMeanLuma: 180,
        middleMeanLuma: 100,
        bottomMeanLuma: 90,
        bottomContrast: 30,
        skyRatio: 0.55,
        waterRatio: 0.02,
        centerMeanLuma: 110,
        centerShadowPct: 0,
      },
    },
  });
  const skyHeavyG = landscapeMode.guidanceFor('framing', { perception: skyHeavy, config, score: 0.2 });
  assert.equal(skyHeavyG.key, 'horizon_thirds');
  assert.equal(skyHeavyG.message, 'Hạ máy đặt chân trời xuống vạch 1/3 dưới');

  const skyLight = basePerception({
    geometry: { horizonYNorm: 0.5 },
    lighting: {
      bands: {
        topMeanLuma: 180,
        middleMeanLuma: 100,
        bottomMeanLuma: 90,
        bottomContrast: 30,
        skyRatio: 0.25,
        waterRatio: 0.02,
        centerMeanLuma: 110,
        centerShadowPct: 0,
      },
    },
  });
  const skyLightG = landscapeMode.guidanceFor('framing', { perception: skyLight, config, score: 0.2 });
  assert.equal(skyLightG.key, 'horizon_thirds');
  assert.equal(skyLightG.message, 'Nâng máy đặt chân trời lên vạch 1/3 trên');

  // Strong water reflection allows centered horizon symmetry (0.5)
  const reflection = basePerception({
    geometry: { horizonYNorm: 0.5 },
    lighting: {
      bands: {
        topMeanLuma: 180,
        middleMeanLuma: 100,
        bottomMeanLuma: 90,
        bottomContrast: 30,
        waterRatio: 0.25,
        centerMeanLuma: 110,
        centerShadowPct: 0,
      },
    },
  });
  assert.equal(landscapeMode.evaluateFactors({ perception: reflection, config }).framing, 1);

  const weakWater = basePerception({
    geometry: { horizonYNorm: 0.5 },
    lighting: {
      bands: {
        topMeanLuma: 180,
        middleMeanLuma: 100,
        bottomMeanLuma: 90,
        bottomContrast: 30,
        waterRatio: 0.05,
        centerMeanLuma: 110,
        centerShadowPct: 0,
      },
    },
  });
  const weakWaterRes = landscapeMode.evaluateFactors({ perception: weakWater, config });
  assert.ok(weakWaterRes.framing < 0.5);
  assert.equal(
    landscapeMode.guidanceFor('framing', { perception: weakWater, config, score: weakWaterRes.framing }).key,
    'horizon_thirds'
  );
});

test('portraitMode and generalMode emit directional framing messages keeping key=framing and portraitMode handles group clipping', () => {
  const leftSubject = basePerception({
    subjects: { personCount: 1, primaryBoxNorm: { x: 0.0, y: 0.1, w: 0.2, h: 0.7 } }, // cx = 0.1 < 0.3333
  });
  const rightSubject = basePerception({
    subjects: { personCount: 1, primaryBoxNorm: { x: 0.8, y: 0.1, w: 0.2, h: 0.7 } }, // cx = 0.9 > 0.6667
  });

  for (const mode of [portraitMode, generalMode]) {
    const gLeft = mode.guidanceFor('framing', { perception: leftSubject, config, score: 0.2 });
    assert.equal(gLeft.key, 'framing');
    assert.equal(gLeft.message, 'Đưa chủ thể sang phải một chút');

    const gRight = mode.guidanceFor('framing', { perception: rightSubject, config, score: 0.2 });
    assert.equal(gRight.key, 'framing');
    assert.equal(gRight.message, 'Đưa chủ thể sang trái một chút');
  }

  assert.equal(
    portraitMode.guidanceFor('framing', { perception: basePerception(), config, score: 1 }).message,
    'Căn chủ thể vào tâm hoặc 1/3'
  );
  assert.equal(
    generalMode.guidanceFor('framing', { perception: basePerception(), config, score: 1 }).message,
    'Đưa chủ thể gần vạch 1/3'
  );

  // Single person near side edge gets no groupEdgeClipPenalty
  const singleNearEdge = basePerception({
    subjects: {
      personCount: 1,
      primaryBoxNorm: { x: 0.01, y: 0.1, w: 0.3, h: 0.7 },
      clippedJoints: [],
    },
  });
  assert.equal(portraitMode.evaluateFactors({ perception: singleNearEdge, config }).jointCut, 1);

  // Group (personCount >= 2) side/top clipping penalizes jointCut and emits group messages
  const groupCases = [
    { x: 0.02, y: 0.1, w: 0.6, h: 0.7 }, // left edge
    { x: 0.38, y: 0.1, w: 0.6, h: 0.7 }, // right edge
    { x: 0.15, y: 0.02, w: 0.7, h: 0.7 }, // top edge
  ];
  for (const box of groupCases) {
    const gp = basePerception({
      subjects: { personCount: 2, primaryBoxNorm: box, clippedJoints: [] },
    });
    const scores = portraitMode.evaluateFactors({ perception: gp, config });
    assert.ok(
      Math.abs(scores.jointCut - (1 - config.modes.portrait.groupEdgeClipPenalty)) < 1e-6,
      `expected groupEdgeClipPenalty for ${JSON.stringify(box)}, got ${scores.jointCut}`
    );
    const jg = portraitMode.guidanceFor('jointCut', { perception: gp, config, score: scores.jointCut });
    assert.equal(jg.key, 'joint_cut');
    assert.equal(jg.message, 'Lùi lại để không cắt người ở mép khung');
  }

  // Group unclipped has jointCut = 1; tight headroom emits group headroom message
  const groupOk = basePerception({
    subjects: { personCount: 2, primaryBoxNorm: { x: 0.15, y: 0.1, w: 0.7, h: 0.7 }, clippedJoints: [] },
  });
  assert.equal(portraitMode.evaluateFactors({ perception: groupOk, config }).jointCut, 1);

  const groupTightHead = basePerception({
    subjects: { personCount: 2, primaryBoxNorm: { x: 0.15, y: 0.02, w: 0.7, h: 0.7 }, clippedJoints: [] },
  });
  const hg = portraitMode.guidanceFor('headroom', { perception: groupTightHead, config, score: 0.4 });
  assert.equal(hg.key, 'headroom');
  assert.equal(hg.message, 'Ngửa nhẹ máy để không cắt đỉnh đầu nhóm');

  const groupLooseHead = basePerception({
    subjects: { personCount: 2, primaryBoxNorm: { x: 0.15, y: 0.25, w: 0.7, h: 0.6 }, clippedJoints: [] },
  });
  assert.equal(
    portraitMode.guidanceFor('headroom', { perception: groupLooseHead, config, score: 0.4 }).message,
    'Hạ nhẹ khung bớt thừa trên đầu'
  );
});

test('landscapeMode skips sky_ground_ratio indoors and suppresses backlight when isSunsetScene is true', () => {
  const indoor = basePerception({
    lighting: {
      backlitDiff: 5,
      bands: {
        topMeanLuma: 120,
        middleMeanLuma: 115,
        bottomMeanLuma: 110,
        bottomContrast: 25,
        centerMeanLuma: 115,
        centerShadowPct: 5,
        skyRatio: 0,
        waterRatio: 0,
        bottomDetailRatio: 0.2,
      },
    },
    geometry: { horizonYNorm: null, horizonSource: 'imu', horizonDeg: 0 },
  });
  const indoorScores = landscapeMode.evaluateFactors({ perception: indoor, config, options: {} });
  assert.equal(indoorScores.framing, 1);
  assert.equal(
    landscapeMode.guidanceFor('framing', { perception: indoor, config, options: {}, score: 1 }).key,
    'horizon_thirds'
  );

  const sunsetBacklit = basePerception({
    lighting: { backlitDiff: config.lighting.backlitDiffBad + 15 },
  });
  const normalBacklitScore = landscapeMode.evaluateFactors({
    perception: sunsetBacklit,
    config,
    options: { isSunsetScene: false },
  }).lighting;
  const sunsetBacklitScore = landscapeMode.evaluateFactors({
    perception: sunsetBacklit,
    config,
    options: { isSunsetScene: true },
  }).lighting;
  assert.ok(normalBacklitScore < 0.5);
  assert.equal(sunsetBacklitScore, 1);
  const sunsetGuidance = landscapeMode.guidanceFor('lighting', {
    perception: sunsetBacklit,
    config,
    options: { isSunsetScene: true },
    score: sunsetBacklitScore,
  });
  assert.notEqual(sunsetGuidance.key, 'backlight');
});

