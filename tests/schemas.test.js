import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  validateCameraFrameMeta,
  validatePerceptionData,
  validateEvaluationState,
  validatePoseConfig,
  validatePoseFeedbackState,
  validateConfig,
  validateVideoRules,
} from '../src/contracts/schemas.js';

const config = JSON.parse(fs.readFileSync(new URL('../public/config.json', import.meta.url), 'utf8'));
const videoRules = JSON.parse(
  fs.readFileSync(new URL('../public/rules/video-rules.json', import.meta.url), 'utf8')
);

test('live public/config.json passes validateConfig', () => {
  const res = validateConfig(config);
  assert.equal(res.valid, true, res.errors.join('; '));
});

test('live public/rules/video-rules.json passes validateVideoRules', () => {
  const res = validateVideoRules(videoRules);
  assert.equal(res.valid, true, res.errors.join('; '));
  assert.ok(videoRules.rules.length >= 8);
});

test('validateCameraFrameMeta accepts valid Schema 14.2 and rejects invalid fields', () => {
  const valid = {
    timestampMs: 12345,
    cameraFacing: 'rear',
    isMirrored: false,
    cameraResetSeq: 1,
    aspectRatio: '4:3',
    zoomFactor: 1,
    analysisSize: { width: 720, height: 960 },
    captureMaxSize: { width: 4032, height: 3024 },
    imu: {
      orientation: 'portrait',
      rollDeg: 0.5,
      pitchDeg: 45,
      cameraAngleGroup: 'high',
      shakeScore: 0.12,
    },
    deviceId: 'usb-action-cam-1',
    deviceLabel: 'DJI Osmo Action',
  };
  assert.equal(validateCameraFrameMeta(valid).valid, true);

  const invalid = {
    ...valid,
    cameraFacing: 'sideways',
    zoomFactor: 0,
    imu: { ...valid.imu, shakeScore: -0.1 },
  };
  const res = validateCameraFrameMeta(invalid);
  assert.equal(res.valid, false);
  assert.ok(res.errors.length >= 3);
});

test('validatePerceptionData accepts valid Schema 14.3 with nulls/optionals and rejects out-of-range values', () => {
  const valid = {
    timestampMs: 1000,
    lighting: {
      frameMeanLuma: 128,
      overexposedPct: 1.5,
      underexposedPct: 4.0,
      backlitDiff: 12,
      faceMeanLuma: null,
      faceContrast: null,
      isFaceBlownOut: false,
      bands: {
        topMeanLuma: 160,
        middleMeanLuma: 110,
        bottomMeanLuma: 90,
        bottomContrast: 24,
        centerMeanLuma: 120,
        centerShadowPct: 10,
      },
    },
    geometry: {
      horizonDeg: -0.8,
      horizonSource: 'ai_segmentation',
      horizonConfidence: 0.9,
      isSteady: true,
      horizonYNorm: 0.34,
      steadyDurationMs: 600,
    },
    subjects: {
      personCount: 1,
      primaryBoxNorm: { x: 0.3, y: 0.1, w: 0.4, h: 0.7 },
      frameScale: 'half_body',
      postureBase: 'standing',
      clippedJoints: [],
      faceIssues: [],
      avgVisibility: 0.85,
      landmarks2D: {
        nose: { x: 0.5, y: 0.2, v: 0.95 },
      },
    },
  };
  assert.equal(validatePerceptionData(valid).valid, true);

  const invalid = {
    ...valid,
    lighting: { ...valid.lighting, frameMeanLuma: 300 },
    geometry: { ...valid.geometry, horizonSource: 'magic' },
    subjects: { ...valid.subjects, avgVisibility: 1.2 },
  };
  const res = validatePerceptionData(invalid);
  assert.equal(res.valid, false);
  assert.ok(res.errors.length >= 3);
});

test('validateEvaluationState validates Schema 14.4 bounds and lockedAnchorNorm', () => {
  const valid = {
    timestampMs: 2000,
    mode: 'portrait',
    scores: {
      horizon: 0.95,
      lighting: 0.9,
      framing: 0.85,
      headroom: 0.9,
      jointCut: 1,
      face: 1,
      total: 0.93,
    },
    phase: 'POSE_GUIDANCE',
    frameReady: true,
    activeGuidance: null,
    stateLock: {
      isLocked: true,
      toleranceMultiplier: 1.8,
      lockedAnchorNorm: { cx: 0.5, cy: 0.45, scaleRef: 0.28 },
    },
  };
  assert.equal(validateEvaluationState(valid).valid, true);

  const invalid = {
    ...valid,
    phase: 'UNKNOWN',
    scores: { ...valid.scores, total: 1.5 },
    stateLock: { ...valid.stateLock, toleranceMultiplier: 0.5 },
  };
  assert.equal(validateEvaluationState(invalid).valid, false);
});

test('validatePoseConfig and validatePoseFeedbackState enforce Schemas 14.5a and 14.5b', () => {
  const poseCfg = {
    id: 'portrait_half_stand_45',
    svgFile: 'portrait_half_stand_45.svg',
    viewBox: '0 0 1000 1000',
    compatible: {
      cameraMode: ['rear'],
      frameScale: ['half_body'],
      cameraAngleGroup: ['eye'],
      postureBase: ['standing'],
    },
    scaleAxis: 'shoulder_width',
    anchorNorm: { x: 0.5, y: 0.5 },
    segments: [{ id: 'seg-torso', priority: 1, rule: 'shoulder_yaw_deg', range: [20, 55] }],
  };
  assert.equal(validatePoseConfig(poseCfg).valid, true);
  assert.equal(validatePoseConfig({ ...poseCfg, svgFile: 'bad.png' }).valid, false);

  const feedback = {
    enabled: true,
    fallbackStatic: false,
    selectedPoseId: poseCfg.id,
    renderTransform: { xNorm: 0.5, yNorm: 0.5, scale: 1.0, mirrorX: false },
    activeSegmentId: 'seg-torso',
    lockedSegmentIds: ['seg-head'],
    isPoseLocked: false,
  };
  assert.equal(validatePoseFeedbackState(feedback).valid, true);
  assert.equal(
    validatePoseFeedbackState({
      ...feedback,
      renderTransform: { ...feedback.renderTransform, scale: 0 },
      activeSegmentId: 'seg-invalid',
    }).valid,
    false
  );
});

test('validateConfig and validateVideoRules reject malformed payloads', () => {
  assert.equal(validateConfig({ camera: {} }).valid, false);
  assert.equal(validateVideoRules({ version: '1', rules: [{ id: 'x' }] }).valid, false);

  const badBacklight = structuredClone(config);
  badBacklight.lighting.backlightPenaltyScale = 1.5;
  assert.equal(validateConfig(badBacklight).valid, false);

  const badWeights = structuredClone(config);
  badWeights.geometry.confidenceWeights = { consistency: 0, strength: 0, fitQuality: 0 };
  assert.equal(validateConfig(badWeights).valid, false);

  const badTorsoRatio = structuredClone(config);
  badTorsoRatio.pose.nominalShoulderTorsoRatio = 0;
  assert.equal(validateConfig(badTorsoRatio).valid, false);

  const badSubjectDim = structuredClone(config);
  badSubjectDim.camera.subjectMaxDim = 0;
  assert.equal(validateConfig(badSubjectDim).valid, false);

  const badWindow = structuredClone(config);
  badWindow.subjects.personCountWindowSize = 0;
  assert.equal(validateConfig(badWindow).valid, false);

  const badNaturalWeights = structuredClone(config);
  badNaturalWeights.pose.naturalScoreWeights = {
    shoulderAngle: 0,
    armRelaxation: 0,
    headBalance: 0,
    torsoStability: 0,
    lowerBodyBalance: 0,
  };
  assert.equal(validateConfig(badNaturalWeights).valid, false);
});

test('validatePerceptionData validates optional lighting.bands ratio fields in [0, 1]', () => {
  const base = {
    timestampMs: 1000,
    lighting: {
      frameMeanLuma: 128,
      overexposedPct: 1.0,
      underexposedPct: 2.0,
      backlitDiff: 8,
      faceMeanLuma: null,
      faceContrast: null,
      isFaceBlownOut: false,
      bands: {
        topMeanLuma: 160,
        middleMeanLuma: 110,
        bottomMeanLuma: 90,
        bottomContrast: 24,
        centerMeanLuma: 120,
        centerShadowPct: 10,
      },
    },
    geometry: {
      horizonDeg: 0,
      horizonSource: 'imu',
      horizonConfidence: 0.5,
      isSteady: true,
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
    },
  };

  // Without optional ratio fields or without bands at all remains valid
  assert.equal(validatePerceptionData(base).valid, true);
  const withoutBands = structuredClone(base);
  delete withoutBands.lighting.bands;
  assert.equal(validatePerceptionData(withoutBands).valid, true);

  // Valid boundary and interior values pass
  const withValidRatios = structuredClone(base);
  withValidRatios.lighting.bands.bottomDetailRatio = 0;
  withValidRatios.lighting.bands.skyRatio = 0.45;
  withValidRatios.lighting.bands.waterRatio = 1;
  assert.equal(validatePerceptionData(withValidRatios).valid, true);

  for (const key of ['bottomDetailRatio', 'skyRatio', 'waterRatio']) {
    for (const badValue of [-0.01, 1.01, NaN, Infinity, null, '0.5', true]) {
      const bad = structuredClone(base);
      bad.lighting.bands[key] = badValue;
      const res = validatePerceptionData(bad);
      assert.equal(res.valid, false, `expected ${key}=${String(badValue)} to fail`);
      assert.ok(
        res.errors.some((e) => e.includes(`lighting.bands.${key}`)),
        `expected error mentioning lighting.bands.${key}, got: ${res.errors.join('; ')}`
      );
    }
  }
});

test('validateConfig rejects missing or invalid Wave 2 config keys', () => {
  // camera.singleIspRetryDelayMs allows 0 but rejects missing, negative, non-finite, non-number
  const zeroDelay = structuredClone(config);
  zeroDelay.camera.singleIspRetryDelayMs = 0;
  assert.equal(validateConfig(zeroDelay).valid, true);

  for (const badDelay of [undefined, -1, NaN, Infinity, '80']) {
    const bad = structuredClone(config);
    if (badDelay === undefined) {
      delete bad.camera.singleIspRetryDelayMs;
    } else {
      bad.camera.singleIspRetryDelayMs = badDelay;
    }
    const res = validateConfig(bad);
    assert.equal(res.valid, false, `expected singleIspRetryDelayMs=${String(badDelay)} to fail`);
  }

  // sceneSegmentation missing or non-object
  const missingScene = structuredClone(config);
  delete missingScene.sceneSegmentation;
  assert.equal(validateConfig(missingScene).valid, false);

  const nullScene = structuredClone(config);
  nullScene.sceneSegmentation = null;
  assert.equal(validateConfig(nullScene).valid, false);

  // Hue range bounds & ordering
  for (const badHue of [
    ['skyMinHueDeg', -1],
    ['skyMaxHueDeg', 361],
    ['skyMinHueDeg', 255],
    ['skyMinHueDeg', 260],
    ['waterMinHueDeg', -1],
    ['waterMaxHueDeg', 361],
    ['waterMinHueDeg', 240],
    ['waterMinHueDeg', 250],
  ]) {
    const [key, val] = badHue;
    const bad = structuredClone(config);
    bad.sceneSegmentation[key] = val;
    assert.equal(validateConfig(bad).valid, false, `expected sceneSegmentation.${key}=${val} to fail`);
  }

  // sceneSegmentation [0, 1] ratios
  for (const key of [
    'skyMaxSatBright',
    'skyMinSatBlue',
    'minSkyRatioForHorizon',
    'maxUrbanVerticalClutter',
    'foregroundDetailMinRatio',
    'minBoundarySpanRatio',
    'boundaryInlierTolY',
    'boundaryJumpMaxY',
    'maxJaggedRatio',
    'skyBarrierTopRatio',
  ]) {
    for (const val of [undefined, -0.01, 1.01, '0.2']) {
      const bad = structuredClone(config);
      if (val === undefined) {
        delete bad.sceneSegmentation[key];
      } else {
        bad.sceneSegmentation[key] = val;
      }
      assert.equal(validateConfig(bad).valid, false, `expected sceneSegmentation.${key}=${String(val)} to fail`);
    }
  }

  // sceneSegmentation [0, 255] luma keys
  for (const key of ['skyMinLumaBright', 'skyMinLumaBlue', 'waterMinLuma']) {
    for (const val of [undefined, -1, 256, NaN]) {
      const bad = structuredClone(config);
      if (val === undefined) {
        delete bad.sceneSegmentation[key];
      } else {
        bad.sceneSegmentation[key] = val;
      }
      assert.equal(validateConfig(bad).valid, false, `expected sceneSegmentation.${key}=${String(val)} to fail`);
    }
  }

  // sceneSegmentation non-negative gradients
  for (const key of ['waterMaxVertGrad', 'urbanVertGradMin', 'foregroundEdgeGradMin']) {
    for (const val of [undefined, -0.1, Infinity, '18']) {
      const bad = structuredClone(config);
      if (val === undefined) {
        delete bad.sceneSegmentation[key];
      } else {
        bad.sceneSegmentation[key] = val;
      }
      assert.equal(validateConfig(bad).valid, false, `expected sceneSegmentation.${key}=${String(val)} to fail`);
    }
  }

  // subjects.foodCategories
  for (const badCats of [undefined, 'bowl', [], ['bowl', ''], ['bowl', '   '], ['bowl', 42]]) {
    const bad = structuredClone(config);
    if (badCats === undefined) {
      delete bad.subjects.foodCategories;
    } else {
      bad.subjects.foodCategories = badCats;
    }
    assert.equal(validateConfig(bad).valid, false, `expected foodCategories=${JSON.stringify(badCats)} to fail`);
  }

  // Other subjects Wave 2 keys
  const badSubjectsCases = [
    ['minFoodDetectorConfidence', -0.01],
    ['minFoodDetectorConfidence', 1.01],
    ['foodNmsIouMax', -0.1],
    ['foodNmsIouMax', 1.1],
    ['foodScanIntervalMs', -1],
    ['foodScanIntervalMs', NaN],
    ['landscapePersonScanIntervalMs', -1],
    ['landscapePersonScanIntervalMs', undefined],
    ['minFoodBoxArea', -0.001],
    ['minFoodBoxArea', 1.01],
    ['foodMaxClusterMergeGap', -0.01],
    ['foodMaxClusterMergeGap', 1.01],
    ['groupEdgeClipMargin', -0.01],
    ['groupEdgeClipMargin', 0.5],
  ];
  for (const [key, val] of badSubjectsCases) {
    const bad = structuredClone(config);
    if (val === undefined) {
      delete bad.subjects[key];
    } else {
      bad.subjects[key] = val;
    }
    assert.equal(validateConfig(bad).valid, false, `expected subjects.${key}=${String(val)} to fail`);
  }

  // modes.* Wave 2 keys
  const badModeCases = [
    ['food', 'foodMinAreaTarget', undefined],
    ['food', 'foodMinAreaTarget', 0],
    ['food', 'foodMinAreaTarget', -0.1],
    ['food', 'foodMinAreaTarget', 1.01],
    ['food', 'foodEdgeClipMargin', -0.01],
    ['food', 'foodEdgeClipMargin', 0.5],
    ['landscape', 'skyDominantRatioMin', -0.01],
    ['landscape', 'skyDominantRatioMin', 1.01],
    ['landscape', 'foregroundDetailMin', 0],
    ['landscape', 'foregroundDetailMin', 1.01],
    ['landscape', 'waterReflectionRatioMin', -0.01],
    ['landscape', 'waterReflectionRatioMin', 1.01],
    ['portrait', 'groupEdgeClipMargin', -0.01],
    ['portrait', 'groupEdgeClipMargin', 0.5],
    ['portrait', 'groupEdgeClipPenalty', -0.01],
    ['portrait', 'groupEdgeClipPenalty', 1.01],
  ];
  for (const [mode, key, val] of badModeCases) {
    const bad = structuredClone(config);
    if (val === undefined) {
      delete bad.modes[mode][key];
    } else {
      bad.modes[mode][key] = val;
    }
    assert.equal(validateConfig(bad).valid, false, `expected modes.${mode}.${key}=${String(val)} to fail`);
  }

  // Keep analysisIntervalMs at 200 (cooling constraint)
  assert.equal(config.loop.analysisIntervalMs, 200);
});

test('validateConfig validates all Wave 3 keys and supports sunset hue wraparound', () => {
  // Sunset warm hue wraparound 320..56 is valid; out-of-range hues fail
  const wrapOk = structuredClone(config);
  wrapOk.sceneSegmentation.sunsetWarmMinHueDeg = 320;
  wrapOk.sceneSegmentation.sunsetWarmMaxHueDeg = 56;
  assert.equal(validateConfig(wrapOk).valid, true);

  for (const [key, val] of [
    ['sunsetWarmMinHueDeg', -1],
    ['sunsetWarmMaxHueDeg', 361],
    ['sunsetMagentaMinHueDeg', -5],
    ['sunsetMagentaMaxHueDeg', 365],
    ['reflectedWaterWarmMinHueDeg', -1],
    ['reflectedWaterWarmMaxHueDeg', 361],
  ]) {
    const bad = structuredClone(config);
    bad.sceneSegmentation[key] = val;
    assert.equal(validateConfig(bad).valid, false, `expected sceneSegmentation.${key}=${val} to fail`);
  }

  // geometry.visualImuMaxRollDiffDeg
  for (const val of [undefined, 0, -1, '5']) {
    const bad = structuredClone(config);
    if (val === undefined) delete bad.geometry.visualImuMaxRollDiffDeg;
    else bad.geometry.visualImuMaxRollDiffDeg = val;
    assert.equal(validateConfig(bad).valid, false, `expected visualImuMaxRollDiffDeg=${String(val)} to fail`);
  }

  // sceneSegmentation Wave 3 keys
  for (const [key, val] of [
    ['skyMinTopBotLumaDiff', -1],
    ['skyMaxCameraPitchDeg', -1],
    ['sunsetMinSat', -0.01],
    ['sunsetMinSat', 1.01],
    ['sunsetMinLuma', 256],
    ['sunsetMaxLocalGrad', -1],
    ['twilightCloudMaxSat', 1.01],
    ['twilightCloudMinLuma', -1],
    ['twilightCloudMaxLocalGrad', -1],
    ['nightSkyMaxTopLuma', 256],
    ['nightSkyMaxBotLuma', -1],
    ['nightSkyMaxLuma', 256],
    ['nightSkyMaxSat', 1.01],
    ['nightSkyMaxLocalGrad', -1],
    ['nightSkyMaxYRatio', -0.01],
    ['nightSkyMaxYRatio', 1.01],
    ['skySeedRows', 0],
    ['skySeedRows', 1.5],
    ['skySeedMaxGrad', -1],
    ['skyStepLumaDropMax', -1],
    ['skyStepLumaFloor', 256],
    ['nightSkyStepDiffMax', -1],
    ['minSkyTypeRatio', 1.01],
    ['waterMinSat', -0.01],
    ['waterMaxHorizGrad', -1],
    ['reflectedWaterMinSkyRatio', 1.01],
    ['reflectedWaterMinYRatio', 1.01],
    ['reflectedWaterMinLuma', 256],
    ['reflectedWaterMaxHorizGrad', -1],
    ['reflectedWaterMaxVertGrad', -1],
    ['reflectedWaterWarmMinSat', 1.01],
    ['reflectedWaterDayMaxSat', -0.01],
    ['reflectedWaterDayMinLuma', 256],
    ['sunPeakMinLuma', 256],
    ['sunMinPixels', 0],
    ['sunMaxAreaRatio', -0.01],
    ['sunMaxAreaRatio', 1.01],
    ['sunBorderMarginX', 1.01],
    ['sunBorderMarginTop', 1.01],
    ['sunMaxYRatio', -0.01],
    ['sunMaxYRatio', 1.01],
  ]) {
    const bad = structuredClone(config);
    bad.sceneSegmentation[key] = val;
    assert.equal(validateConfig(bad).valid, false, `expected sceneSegmentation.${key}=${val} to fail`);
  }

  // subjects Wave 3 keys
  for (const val of [undefined, 'vase', [''], [123]]) {
    const bad = structuredClone(config);
    if (val === undefined) delete bad.subjects.tabletopPropCategories;
    else bad.subjects.tabletopPropCategories = val;
    assert.equal(validateConfig(bad).valid, false);
  }
  const badSkip = structuredClone(config);
  badSkip.subjects.landscapeSkipObjectDetector = 'true';
  assert.equal(validateConfig(badSkip).valid, false);

  for (const [key, val] of [
    ['foodSalienceBorderPx', 0],
    ['foodSalienceBorderPx', 2.5],
    ['foodSalienceMinColorDist', -1],
    ['foodSalienceMinPixelRatio', 1.01],
    ['foodSalienceMaxAreaRatio', -0.01],
    ['foodSalienceClipLowPct', 0.95],
    ['foodSalienceClipHighPct', 0.05],
    ['mixedFoodDominantAreaRatio', 1.01],
    ['mixedBgPersonMaxHeight', -0.01],
    ['mixedFoodBottomYMin', -0.01],
  ]) {
    const bad = structuredClone(config);
    bad.subjects[key] = val;
    assert.equal(validateConfig(bad).valid, false, `expected subjects.${key}=${val} to fail`);
  }

  // modes.landscape Wave 3 keys
  for (const [key, val] of [
    ['sunPowerPointTolerance', undefined],
    ['sunPowerPointTolerance', -0.01],
    ['sunPowerPointTolerance', 1.01],
    ['horizonAlignTolerance', undefined],
    ['horizonAlignTolerance', -0.01],
    ['horizonAlignTolerance', 1.01],
  ]) {
    const bad = structuredClone(config);
    if (val === undefined) delete bad.modes.landscape[key];
    else bad.modes.landscape[key] = val;
    assert.equal(validateConfig(bad).valid, false, `expected modes.landscape.${key}=${String(val)} to fail`);
  }
});


