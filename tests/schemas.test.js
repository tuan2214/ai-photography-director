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
