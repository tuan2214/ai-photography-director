import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { PoseGuidanceEngine, evaluateSegmentRule } from '../src/layer4/poseGuidance.js';
import { validatePoseConfig, validatePoseFeedbackState } from '../src/contracts/schemas.js';

const config = JSON.parse(fs.readFileSync(new URL('../public/config.json', import.meta.url), 'utf8'));

const SAMPLE_POSES = [
  {
    id: 'pose_rear_half_a',
    svgFile: 'pose_rear_half_a.svg',
    viewBox: '0 0 1000 1000',
    compatible: {
      cameraMode: ['rear'],
      frameScale: ['half_body'],
      cameraAngleGroup: ['eye'],
      postureBase: ['standing'],
    },
    scaleAxis: 'shoulder_width',
    anchorNorm: { x: 0.5, y: 0.5 },
    segments: [
      { id: 'seg-head', priority: 3, rule: 'head_tilt_deg', range: [0, 10] },
      { id: 'seg-left-arm', priority: 2, rule: 'left_elbow_angle', range: [70, 120] },
      { id: 'seg-torso', priority: 1, rule: 'torso_lean_deg', range: [0, 10] },
    ],
  },
  {
    id: 'pose_rear_half_b',
    svgFile: 'pose_rear_half_b.svg',
    viewBox: '0 0 1000 1000',
    compatible: {
      cameraMode: ['rear'],
      frameScale: ['half_body'],
      cameraAngleGroup: ['eye'],
      postureBase: ['standing'],
    },
    scaleAxis: 'body_height',
    anchorNorm: { x: 0.5, y: 0.55 },
    segments: [
      { id: 'seg-torso', priority: 1, rule: 'torso_lean_deg', range: [0, 10] },
    ],
  },
  {
    id: 'pose_front_half',
    svgFile: 'pose_front_half.svg',
    viewBox: '0 0 1000 1000',
    compatible: {
      cameraMode: ['front_handheld', 'front_tripod'],
      frameScale: ['half_body'],
      cameraAngleGroup: ['eye'],
      postureBase: ['standing'],
    },
    scaleAxis: 'shoulder_width',
    anchorNorm: { x: 0.5, y: 0.5 },
    segments: [
      { id: 'seg-torso', priority: 1, rule: 'torso_lean_deg', range: [0, 10] },
      { id: 'seg-left-arm', priority: 2, rule: 'left_elbow_angle', range: [70, 110] },
      { id: 'seg-head', priority: 3, rule: 'head_tilt_deg', range: [0, 10] },
    ],
  },
];

function makeLandmarks(overrides = {}) {
  return {
    left_eye: { x: 0.55, y: 0.2, v: 0.95 },
    right_eye: { x: 0.45, y: 0.2, v: 0.95 },
    left_shoulder: { x: 0.64, y: 0.3, v: 0.95 },
    right_shoulder: { x: 0.36, y: 0.3, v: 0.95 },
    left_elbow: { x: 0.68, y: 0.45, v: 0.95 },
    left_wrist: { x: 0.58, y: 0.45, v: 0.95 }, // ~90 deg elbow bend
    left_hip: { x: 0.58, y: 0.62, v: 0.95 },
    right_hip: { x: 0.42, y: 0.62, v: 0.95 },
    ...overrides,
  };
}

function makePerception(overrides = {}) {
  return {
    subjects: {
      personCount: 1,
      primaryBoxNorm: { x: 0.3, y: 0.1, w: 0.4, h: 0.72 },
      frameScale: 'half_body',
      postureBase: 'standing',
      clippedJoints: [],
      faceIssues: [],
      avgVisibility: 0.9,
      landmarks2D: makeLandmarks(),
      ...(overrides.subjects || {}),
    },
  };
}

function makeFrameMeta(overrides = {}) {
  return {
    cameraFacing: 'rear',
    isMirrored: false,
    cameraResetSeq: 0,
    imu: { cameraAngleGroup: 'eye' },
    ...overrides,
  };
}

test('empty posesConfig produces safe fallbackStatic Schema 14.5b output', () => {
  const engine = new PoseGuidanceEngine({ config, posesConfig: [] });
  const fb = engine.update({
    perception: makePerception(),
    evaluation: null,
    frameMeta: makeFrameMeta(),
    enabled: true,
  });
  assert.equal(validatePoseFeedbackState(fb).valid, true);
  assert.equal(fb.fallbackStatic, true);
  assert.equal(fb.selectedPoseId, null);
  assert.equal(fb.activeSegmentId, null);
  assert.equal(fb.isPoseLocked, false);
});

test('getCompatiblePoses filters on all 4 conditions and cyclePose rotates cleanly', () => {
  const engine = new PoseGuidanceEngine({ config, posesConfig: SAMPLE_POSES });

  const rearCompat = engine.getCompatiblePoses({
    frameMeta: makeFrameMeta({ cameraFacing: 'rear' }),
    perception: makePerception(),
    cameraMode: 'auto',
  });
  assert.deepEqual(
    rearCompat.map((p) => p.id),
    ['pose_rear_half_a', 'pose_rear_half_b']
  );

  // Wrong postureBase -> zero compatible poses
  const sitCompat = engine.getCompatiblePoses({
    frameMeta: makeFrameMeta({ cameraFacing: 'rear' }),
    perception: makePerception({ subjects: { postureBase: 'sitting' } }),
    cameraMode: 'auto',
  });
  assert.equal(sitCompat.length, 0);

  // Cycle switches selectedPoseId without affecting external stateLock
  const stateLock = { isLocked: true, toleranceMultiplier: 1.8, lockedAnchorNorm: { cx: 0.52, cy: 0.48, scaleRef: 0.28 } };
  const fb1 = engine.update({
    perception: makePerception(),
    evaluation: { stateLock },
    frameMeta: makeFrameMeta(),
    enabled: true,
  });
  assert.equal(fb1.selectedPoseId, 'pose_rear_half_a');
  assert.equal(engine.cyclePose(1), 'pose_rear_half_b');
  const fb2 = engine.update({
    perception: makePerception(),
    evaluation: { stateLock },
    frameMeta: makeFrameMeta(),
    enabled: true,
  });
  assert.equal(fb2.selectedPoseId, 'pose_rear_half_b');
  assert.equal(stateLock.isLocked, true);
});

test('front_handheld ignores handheldIgnoreSegments while front_tripod checks all segments', () => {
  const engine = new PoseGuidanceEngine({ config, posesConfig: SAMPLE_POSES });
  // Straight arm (~180° elbow) fails [70, 110] rule on seg-left-arm
  const straightArm = makePerception({
    subjects: {
      landmarks2D: makeLandmarks({
        left_shoulder: { x: 0.64, y: 0.3, v: 0.95 },
        left_elbow: { x: 0.64, y: 0.45, v: 0.95 },
        left_wrist: { x: 0.64, y: 0.6, v: 0.95 },
      }),
    },
  });

  const handheld = engine.update({
    perception: straightArm,
    frameMeta: makeFrameMeta({ cameraFacing: 'front', isMirrored: true }),
    enabled: true,
    cameraMode: 'front_handheld',
  });
  assert.equal(handheld.renderTransform.mirrorX, true);
  assert.equal(handheld.isPoseLocked, true);
  assert.equal(handheld.activeSegmentId, null);

  const tripod = engine.update({
    perception: straightArm,
    frameMeta: makeFrameMeta({ cameraFacing: 'front', isMirrored: true }),
    enabled: true,
    cameraMode: 'front_tripod',
  });
  assert.equal(tripod.isPoseLocked, false);
  assert.equal(tripod.activeSegmentId, 'seg-left-arm');
  assert.ok(tripod.lockedSegmentIds.includes('seg-torso'));
});

test('rear priority order emits 1 activeSegmentId then locks all passing segments', () => {
  const engine = new PoseGuidanceEngine({ config, posesConfig: SAMPLE_POSES });
  const failingAll = makePerception({
    subjects: {
      landmarks2D: makeLandmarks({
        // Torso leaning sharply
        left_shoulder: { x: 0.78, y: 0.3, v: 0.95 },
        right_shoulder: { x: 0.56, y: 0.3, v: 0.95 },
        left_hip: { x: 0.52, y: 0.62, v: 0.95 },
        right_hip: { x: 0.38, y: 0.62, v: 0.95 },
        // Straight arm fails too
        left_elbow: { x: 0.78, y: 0.45, v: 0.95 },
        left_wrist: { x: 0.78, y: 0.6, v: 0.95 },
      }),
    },
  });

  const s1 = engine.update({
    perception: failingAll,
    frameMeta: makeFrameMeta(),
    enabled: true,
  });
  assert.equal(validatePoseFeedbackState(s1).valid, true);
  assert.equal(s1.activeSegmentId, 'seg-torso');
  assert.equal(s1.isPoseLocked, false);

  const s2 = engine.update({
    perception: makePerception(),
    frameMeta: makeFrameMeta(),
    enabled: true,
  });
  assert.equal(s2.activeSegmentId, null);
  assert.equal(s2.isPoseLocked, true);
  assert.deepEqual(s2.lockedSegmentIds, ['seg-torso', 'seg-left-arm', 'seg-head']);
});

test('fallbackStatic activates for personCount=0, personCount>=2, and low avgVisibility; resets on cameraResetSeq', () => {
  const engine = new PoseGuidanceEngine({ config, posesConfig: SAMPLE_POSES });

  for (const subjects of [
    { personCount: 0, avgVisibility: 0 },
    { personCount: 2, avgVisibility: 0.9 },
    { personCount: 1, avgVisibility: config.pose.minAvgVisibility - 0.1 },
  ]) {
    const fb = engine.update({
      perception: makePerception({ subjects }),
      frameMeta: makeFrameMeta(),
      enabled: true,
    });
    assert.equal(validatePoseFeedbackState(fb).valid, true);
    assert.equal(fb.fallbackStatic, true);
    assert.equal(fb.activeSegmentId, null);
    assert.deepEqual(fb.lockedSegmentIds, []);
    assert.equal(fb.isPoseLocked, false);
  }

  // Advance smoothing toward locked anchor (0.8, 0.2), then bump cameraResetSeq
  engine.update({
    perception: makePerception(),
    evaluation: { stateLock: { lockedAnchorNorm: { cx: 0.8, cy: 0.2, scaleRef: 0.28 } } },
    frameMeta: makeFrameMeta({ cameraResetSeq: 0 }),
    enabled: true,
  });
  engine.cyclePose(1);
  const afterReset = engine.update({
    perception: makePerception(),
    evaluation: null,
    frameMeta: makeFrameMeta({ cameraResetSeq: 1 }),
    enabled: true,
  });
  // Pose selection resets back to first compatible pose and anchor snaps back cleanly
  assert.equal(afterReset.selectedPoseId, 'pose_rear_half_a');
  assert.equal(afterReset.renderTransform.xNorm, 0.5);
});

test('evaluateSegmentRule computes shoulder_yaw_deg correctly for front vs rotated torso', () => {
  const opts = { aspectRatio: 1, nominalShoulderTorsoRatio: config.pose.nominalShoulderTorsoRatio };
  const front = evaluateSegmentRule(
    'shoulder_yaw_deg',
    {
      left_shoulder: { x: 0.64, y: 0.3, v: 0.95 },
      right_shoulder: { x: 0.36, y: 0.3, v: 0.95 },
      left_hip: { x: 0.6, y: 0.66, v: 0.95 },
      right_hip: { x: 0.4, y: 0.66, v: 0.95 },
    },
    [0, 15],
    0.5,
    opts
  );
  assert.equal(front.pass, true);

  const turned45 = evaluateSegmentRule(
    'shoulder_yaw_deg',
    {
      left_shoulder: { x: 0.6, y: 0.3, v: 0.95 },
      right_shoulder: { x: 0.4, y: 0.3, v: 0.95 },
      left_hip: { x: 0.56, y: 0.66, v: 0.95 },
      right_hip: { x: 0.44, y: 0.66, v: 0.95 },
    },
    [25, 60],
    0.5,
    opts
  );
  assert.equal(turned45.pass, true);
});

test('evaluateSegmentRule and PoseGuidanceEngine compensate isotropically across aspect ratios', () => {
  const nominal = config.pose.nominalShoulderTorsoRatio;
  const trueYawDeg = 40;
  const physTorsoH = 0.32;
  const physShoulderW = physTorsoH * nominal * Math.cos((trueYawDeg * Math.PI) / 180);

  const ratios = [
    { id: '1:1', w: 720, h: 720 },
    { id: '3:4', w: 720, h: 960 },
    { id: '9:16', w: 540, h: 960 },
    { id: '4:3', w: 960, h: 720 },
    { id: '16:9', w: 960, h: 540 },
  ];

  for (const r of ratios) {
    const ar = r.w / r.h;
    const dxS = physShoulderW / ar;
    const yawCheck = evaluateSegmentRule(
      'shoulder_yaw_deg',
      {
        left_shoulder: { x: 0.5 + dxS / 2, y: 0.3, v: 0.95 },
        right_shoulder: { x: 0.5 - dxS / 2, y: 0.3, v: 0.95 },
        left_hip: { x: 0.5 + dxS / 4, y: 0.3 + physTorsoH, v: 0.95 },
        right_hip: { x: 0.5 - dxS / 4, y: 0.3 + physTorsoH, v: 0.95 },
      },
      [25, 60],
      0.5,
      { aspectRatio: ar, nominalShoulderTorsoRatio: nominal }
    );
    assert.ok(
      Math.abs(yawCheck.value - trueYawDeg) < 0.2,
      `${r.id}: expected ~${trueYawDeg}°, got ${yawCheck.value}`
    );
    assert.equal(yawCheck.pass, true, `${r.id}: expected pass=true`);

    // 45° elbow, head tilt, and torso lean remain invariant under aspect scaling
    const dY = 0.1;
    const dX = dY / ar;
    const elbow = evaluateSegmentRule(
      'left_elbow_angle',
      {
        left_shoulder: { x: 0.5, y: 0.2, v: 0.95 },
        left_elbow: { x: 0.5, y: 0.4, v: 0.95 },
        left_wrist: { x: 0.5 + dX, y: 0.4 - dY, v: 0.95 },
      },
      [40, 50],
      0.5,
      { aspectRatio: ar }
    );
    assert.ok(Math.abs(elbow.value - 45) < 0.2, `${r.id} elbow: got ${elbow.value}`);

    const head = evaluateSegmentRule(
      'head_tilt_deg',
      {
        left_eye: { x: 0.5 + dX, y: 0.2 + dY, v: 0.95 },
        right_eye: { x: 0.5, y: 0.2, v: 0.95 },
      },
      [40, 50],
      0.5,
      { aspectRatio: ar }
    );
    assert.ok(Math.abs(head.value - 45) < 0.2, `${r.id} head: got ${head.value}`);

    const lean = evaluateSegmentRule(
      'torso_lean_deg',
      {
        left_shoulder: { x: 0.5 + dX + 0.05, y: 0.3, v: 0.95 },
        right_shoulder: { x: 0.5 + dX - 0.05, y: 0.3, v: 0.95 },
        left_hip: { x: 0.55, y: 0.3 + dY, v: 0.95 },
        right_hip: { x: 0.45, y: 0.3 + dY, v: 0.95 },
      },
      [40, 50],
      0.5,
      { aspectRatio: ar }
    );
    assert.ok(Math.abs(lean.value - 45) < 0.2, `${r.id} lean: got ${lean.value}`);
  }

  // Missing nominalShoulderTorsoRatio fails fast instead of falling back to a hardcoded constant
  assert.throws(() =>
    evaluateSegmentRule(
      'shoulder_yaw_deg',
      makeLandmarks(),
      [0, 60],
      0.5,
      { aspectRatio: 1 }
    ),
    TypeError
  );

  // Width-normalized level shoulders matching referenceShoulderWidthNorm yield scale === 1 across ratios
  for (const r of [
    { id: '1:1', w: 720, h: 720 },
    { id: '3:4', w: 720, h: 960 },
    { id: '9:16', w: 540, h: 960 },
  ]) {
    const engine = new PoseGuidanceEngine({ config, posesConfig: SAMPLE_POSES });
    const half = config.pose.referenceShoulderWidthNorm / 2;
    const fb = engine.update({
      perception: makePerception({
        subjects: {
          landmarks2D: makeLandmarks({
            left_shoulder: { x: 0.5 + half, y: 0.3, v: 0.95 },
            right_shoulder: { x: 0.5 - half, y: 0.3, v: 0.95 },
          }),
        },
      }),
      frameMeta: makeFrameMeta({ analysisSize: { width: r.w, height: r.h } }),
      enabled: true,
    });
    assert.ok(
      Math.abs(fb.renderTransform.scale - 1) < 1e-6,
      `${r.id}: expected scale === 1, got ${fb.renderTransform.scale}`
    );
  }
});

import { computePoseMetrics } from '../src/layer4/poseMetrics.js';

test('computePoseMetrics computes 16 portrait metrics, detects stiff front-on pose vs relaxed 3/4 pose', () => {
  // Stiff straight-on pose: wide level shoulders, straight arms pinned down, aligned hips
  const stiff = {
    nose: { x: 0.5, y: 0.18, v: 0.95 },
    left_eye: { x: 0.53, y: 0.16, v: 0.95 },
    right_eye: { x: 0.47, y: 0.16, v: 0.95 },
    left_ear: { x: 0.56, y: 0.17, v: 0.95 },
    right_ear: { x: 0.44, y: 0.17, v: 0.95 },
    left_shoulder: { x: 0.64, y: 0.28, v: 0.95 },
    right_shoulder: { x: 0.36, y: 0.28, v: 0.95 },
    left_elbow: { x: 0.65, y: 0.45, v: 0.95 },
    right_elbow: { x: 0.35, y: 0.45, v: 0.95 },
    left_wrist: { x: 0.65, y: 0.62, v: 0.95 },
    right_wrist: { x: 0.35, y: 0.62, v: 0.95 },
    left_hip: { x: 0.6, y: 0.64, v: 0.95 },
    right_hip: { x: 0.4, y: 0.64, v: 0.95 },
    left_knee: { x: 0.6, y: 0.8, v: 0.95 },
    right_knee: { x: 0.4, y: 0.8, v: 0.95 },
    left_ankle: { x: 0.6, y: 0.95, v: 0.95 },
    right_ankle: { x: 0.4, y: 0.95, v: 0.95 },
  };
  const mStiff = computePoseMetrics(stiff, {
    aspectRatio: 1,
    minJointVisibility: config.subjects.minJointVisibility,
    poseConfig: config.pose,
  });
  assert.equal(mStiff.postureQuality.isStiffFrontOn, true);
  assert.ok(mStiff.postureQuality.cues.includes('rotate_shoulders_3_4'));
  assert.ok(mStiff.postureQuality.cues.includes('relax_arms'));
  assert.ok(mStiff.postureQuality.cues.includes('shift_hip_weight'));
  for (const key of [
    'shoulderYawDeg',
    'shoulderTiltDeg',
    'torsoLeanDeg',
    'headTiltDeg',
    'headYawRatio',
    'chinPitchRatio',
    'leftElbowAngleDeg',
    'rightElbowAngleDeg',
    'leftArmRaiseDeg',
    'rightArmRaiseDeg',
    'leftWristHeightRatio',
    'rightWristHeightRatio',
    'leftKneeAngleDeg',
    'rightKneeAngleDeg',
    'hipShiftRatio',
    'stanceWidthRatio',
  ]) {
    assert.ok(Number.isFinite(mStiff[key]), `expected finite ${key}, got ${mStiff[key]}`);
  }

  // Relaxed 3/4 pose: turned shoulders, bent relaxed elbows lifted slightly, subtle hip shift
  const relaxed = {
    ...stiff,
    left_shoulder: { x: 0.61, y: 0.28, v: 0.95 },
    right_shoulder: { x: 0.39, y: 0.29, v: 0.95 },
    left_elbow: { x: 0.7, y: 0.43, v: 0.95 },
    left_wrist: { x: 0.62, y: 0.54, v: 0.95 },
    right_elbow: { x: 0.3, y: 0.43, v: 0.95 },
    right_wrist: { x: 0.4, y: 0.52, v: 0.95 },
    left_hip: { x: 0.62, y: 0.64, v: 0.95 },
    right_hip: { x: 0.43, y: 0.64, v: 0.95 },
    left_ankle: { x: 0.61, y: 0.95, v: 0.95 },
    right_ankle: { x: 0.41, y: 0.95, v: 0.95 },
  };
  const mRelaxed = computePoseMetrics(relaxed, {
    aspectRatio: 1,
    minJointVisibility: config.subjects.minJointVisibility,
    poseConfig: config.pose,
  });
  assert.equal(mRelaxed.postureQuality.isStiffFrontOn, false);
  assert.ok(
    mRelaxed.postureQuality.naturalPoseScore > mStiff.postureQuality.naturalPoseScore,
    `relaxed (${mRelaxed.postureQuality.naturalPoseScore}) should beat stiff (${mStiff.postureQuality.naturalPoseScore})`
  );

  // All 16 rules work via evaluateSegmentRule
  const allRules = [
    'shoulder_yaw_deg',
    'shoulder_tilt_deg',
    'left_elbow_angle',
    'right_elbow_angle',
    'left_knee_angle',
    'right_knee_angle',
    'head_tilt_deg',
    'torso_lean_deg',
    'head_yaw_ratio',
    'chin_pitch_ratio',
    'left_arm_raise_deg',
    'right_arm_raise_deg',
    'left_wrist_height_ratio',
    'right_wrist_height_ratio',
    'hip_shift_ratio',
    'stance_width_ratio',
  ];
  for (const r of allRules) {
    const res = evaluateSegmentRule(r, relaxed, [0, 180], 0.5, {
      aspectRatio: 1,
      poseConfig: config.pose,
    });
    assert.equal(res.available, true, `expected rule ${r} available`);
    assert.ok(Number.isFinite(res.deviation));
  }
});

test('PoseGuidanceEngine picks largest deviation within priority tier and applies per-segment lock hysteresis', () => {
  const sameTierPose = [
    {
      id: 'same_tier_test',
      svgFile: 'same_tier_test.svg',
      viewBox: '0 0 1000 1000',
      compatible: {
        cameraMode: ['rear'],
        frameScale: ['half_body'],
        cameraAngleGroup: ['eye'],
        postureBase: ['standing'],
      },
      scaleAxis: 'shoulder_width',
      anchorNorm: { x: 0.5, y: 0.5 },
      segments: [
        { id: 'seg-head', priority: 1, rule: 'head_tilt_deg', range: [0, 10] },
        { id: 'seg-left-arm', priority: 1, rule: 'left_elbow_angle', range: [70, 100] },
      ],
    },
  ];

  const engine = new PoseGuidanceEngine({ config, posesConfig: sameTierPose });

  // head tilt ~14° (small deviation), elbow ~180° (huge deviation) -> seg-left-arm wins within tier 1
  const fbDev = engine.update({
    perception: makePerception({
      subjects: {
        landmarks2D: makeLandmarks({
          left_eye: { x: 0.55, y: 0.225, v: 0.95 },
          right_eye: { x: 0.45, y: 0.2, v: 0.95 },
          left_shoulder: { x: 0.64, y: 0.3, v: 0.95 },
          left_elbow: { x: 0.64, y: 0.45, v: 0.95 },
          left_wrist: { x: 0.64, y: 0.6, v: 0.95 },
        }),
      },
    }),
    frameMeta: makeFrameMeta(),
    enabled: true,
  });
  assert.equal(fbDev.activeSegmentId, 'seg-left-arm');

  // Lock both segments cleanly
  const locked = engine.update({
    perception: makePerception(),
    frameMeta: makeFrameMeta(),
    enabled: true,
  });
  assert.equal(locked.isPoseLocked, true);
  assert.equal(locked.activeSegmentId, null);

  // Small jitter outside [0, 10] but inside relaxed hysteresis margin [0, 14] stays locked
  const tinyDrift = engine.update({
    perception: makePerception({
      subjects: {
        landmarks2D: makeLandmarks({
          left_eye: { x: 0.55, y: 0.222, v: 0.95 }, // ~12.4°
          right_eye: { x: 0.45, y: 0.2, v: 0.95 },
        }),
      },
    }),
    frameMeta: makeFrameMeta(),
    enabled: true,
  });
  assert.equal(tinyDrift.isPoseLocked, true);

  // Large sustained drift outside relaxed band unlocks only after segmentUnlockFrames (2) consecutive frames
  const bigDrift = makePerception({
    subjects: {
      landmarks2D: makeLandmarks({
        left_eye: { x: 0.55, y: 0.27, v: 0.95 }, // ~35°
        right_eye: { x: 0.45, y: 0.2, v: 0.95 },
      }),
    },
  });
  const miss1 = engine.update({ perception: bigDrift, frameMeta: makeFrameMeta(), enabled: true });
  assert.equal(miss1.isPoseLocked, true); // 1st miss absorbed
  const miss2 = engine.update({ perception: bigDrift, frameMeta: makeFrameMeta(), enabled: true });
  assert.equal(miss2.isPoseLocked, false);
  assert.equal(miss2.activeSegmentId, 'seg-head');
});

const MACHINE_B_POSES_CONFIG = {
  version: '0.4.0',
  poses: [
    {
      id: 'portrait_half_stand_45',
      svgFile: '/assets/poses/portrait_half_stand_45.svg',
      viewBox: '0 0 1000 1000',
      compatible: {
        cameraMode: ['rear', 'front_tripod'],
        frameScale: ['half_body'],
        cameraAngleGroup: ['eye', 'low'],
        postureBase: ['standing'],
      },
      scaleAxis: 'shoulder_width',
      anchorNorm: { x: 0.5, y: 0.42 },
      segments: [
        { id: 'seg-torso', priority: 1, rule: 'shoulder_yaw_deg', range: [15, 38] },
        { id: 'seg-left-arm', priority: 2, rule: 'left_elbow_angle', range: [105, 155] },
        { id: 'seg-right-arm', priority: 3, rule: 'right_arm_raise_deg', range: [12, 42] },
        { id: 'seg-head', priority: 4, rule: 'head_tilt_deg', range: [-12, 12] },
      ],
    },
    {
      id: 'portrait_half_stand_relaxed',
      svgFile: '/assets/poses/portrait_half_stand_relaxed.svg',
      viewBox: '0 0 1000 1000',
      compatible: {
        cameraMode: ['rear', 'front_tripod'],
        frameScale: ['half_body'],
        cameraAngleGroup: ['eye', 'high'],
        postureBase: ['standing'],
      },
      scaleAxis: 'shoulder_width',
      anchorNorm: { x: 0.5, y: 0.42 },
      segments: [
        { id: 'seg-torso', priority: 1, rule: 'shoulder_yaw_deg', range: [12, 32] },
        { id: 'seg-right-arm', priority: 2, rule: 'right_elbow_angle', range: [85, 135] },
        { id: 'seg-left-arm', priority: 3, rule: 'left_arm_raise_deg', range: [10, 38] },
        { id: 'seg-head', priority: 4, rule: 'head_tilt_deg', range: [-14, 14] },
      ],
    },
    {
      id: 'portrait_full_stand_natural',
      svgFile: '/assets/poses/portrait_full_stand_natural.svg',
      viewBox: '0 0 1000 1000',
      compatible: {
        cameraMode: ['rear', 'front_tripod'],
        frameScale: ['full_body'],
        cameraAngleGroup: ['eye', 'low'],
        postureBase: ['standing'],
      },
      scaleAxis: 'body_height',
      anchorNorm: { x: 0.5, y: 0.5 },
      segments: [
        { id: 'seg-torso', priority: 1, rule: 'shoulder_yaw_deg', range: [14, 38] },
        { id: 'seg-legs', priority: 2, rule: 'stance_width_ratio', range: [0.55, 1.35] },
        { id: 'seg-left-arm', priority: 3, rule: 'left_elbow_angle', range: [110, 160] },
        { id: 'seg-right-arm', priority: 4, rule: 'right_arm_raise_deg', range: [10, 40] },
        { id: 'seg-head', priority: 5, rule: 'head_tilt_deg', range: [-12, 12] },
      ],
    },
    {
      id: 'portrait_full_stand_stride',
      svgFile: '/assets/poses/portrait_full_stand_stride.svg',
      viewBox: '0 0 1000 1000',
      compatible: {
        cameraMode: ['rear', 'front_tripod'],
        frameScale: ['full_body'],
        cameraAngleGroup: ['eye', 'low'],
        postureBase: ['standing'],
      },
      scaleAxis: 'body_height',
      anchorNorm: { x: 0.5, y: 0.5 },
      segments: [
        { id: 'seg-torso', priority: 1, rule: 'torso_lean_deg', range: [-10, 10] },
        { id: 'seg-legs', priority: 2, rule: 'hip_shift_ratio', range: [0.06, 0.28] },
        { id: 'seg-right-arm', priority: 3, rule: 'right_elbow_angle', range: [100, 155] },
        { id: 'seg-head', priority: 4, rule: 'head_tilt_deg', range: [-10, 10] },
      ],
    },
    {
      id: 'portrait_half_sit_natural',
      svgFile: '/assets/poses/portrait_half_sit_natural.svg',
      viewBox: '0 0 1000 1000',
      compatible: {
        cameraMode: ['rear', 'front_tripod'],
        frameScale: ['half_body'],
        cameraAngleGroup: ['eye', 'high'],
        postureBase: ['sitting'],
      },
      scaleAxis: 'shoulder_width',
      anchorNorm: { x: 0.5, y: 0.44 },
      segments: [
        { id: 'seg-torso', priority: 1, rule: 'shoulder_yaw_deg', range: [12, 36] },
        { id: 'seg-left-arm', priority: 2, rule: 'left_elbow_angle', range: [85, 140] },
        { id: 'seg-right-arm', priority: 3, rule: 'right_elbow_angle', range: [85, 140] },
        { id: 'seg-head', priority: 4, rule: 'head_tilt_deg', range: [-12, 12] },
      ],
    },
    {
      id: 'portrait_full_sit_relaxed',
      svgFile: '/assets/poses/portrait_full_sit_relaxed.svg',
      viewBox: '0 0 1000 1000',
      compatible: {
        cameraMode: ['rear', 'front_tripod'],
        frameScale: ['full_body'],
        cameraAngleGroup: ['eye', 'high'],
        postureBase: ['sitting'],
      },
      scaleAxis: 'body_height',
      anchorNorm: { x: 0.5, y: 0.5 },
      segments: [
        { id: 'seg-torso', priority: 1, rule: 'torso_lean_deg', range: [-12, 12] },
        { id: 'seg-legs', priority: 2, rule: 'left_knee_angle', range: [75, 135] },
        { id: 'seg-left-arm', priority: 3, rule: 'left_elbow_angle', range: [90, 145] },
        { id: 'seg-head', priority: 4, rule: 'head_tilt_deg', range: [-12, 12] },
      ],
    },
    {
      id: 'selfie_front_handheld_natural',
      svgFile: '/assets/poses/selfie_front_handheld_natural.svg',
      viewBox: '0 0 1000 1000',
      compatible: {
        cameraMode: ['front_handheld'],
        frameScale: ['close_up', 'half_body'],
        cameraAngleGroup: ['eye', 'high', 'low'],
        postureBase: ['standing', 'sitting'],
      },
      scaleAxis: 'shoulder_width',
      anchorNorm: { x: 0.5, y: 0.42 },
      segments: [
        { id: 'seg-head', priority: 1, rule: 'head_tilt_deg', range: [-14, 14] },
        { id: 'seg-torso', priority: 2, rule: 'shoulder_yaw_deg', range: [10, 35] },
      ],
    },
    {
      id: 'selfie_front_tripod_confident',
      svgFile: '/assets/poses/selfie_front_tripod_confident.svg',
      viewBox: '0 0 1000 1000',
      compatible: {
        cameraMode: ['front_tripod', 'rear'],
        frameScale: ['close_up', 'half_body'],
        cameraAngleGroup: ['eye', 'high', 'low'],
        postureBase: ['standing', 'sitting'],
      },
      scaleAxis: 'shoulder_width',
      anchorNorm: { x: 0.5, y: 0.42 },
      segments: [
        { id: 'seg-head', priority: 1, rule: 'head_tilt_deg', range: [-10, 10] },
        { id: 'seg-torso', priority: 2, rule: 'shoulder_yaw_deg', range: [14, 36] },
        { id: 'seg-left-arm', priority: 3, rule: 'left_elbow_angle', range: [95, 150] },
        { id: 'seg-right-arm', priority: 4, rule: 'right_arm_raise_deg', range: [10, 42] },
      ],
    },
  ],
};

function makeMachineBLandmarks(overrides = {}) {
  return {
    nose: { x: 0.5, y: 0.21, v: 0.95 },
    left_eye: { x: 0.54, y: 0.2, v: 0.95 },
    right_eye: { x: 0.46, y: 0.2, v: 0.95 },
    left_shoulder: { x: 0.606, y: 0.3, v: 0.95 }, // width 0.212, torsoH 0.3 -> yaw ~25 deg
    right_shoulder: { x: 0.394, y: 0.3, v: 0.95 },
    left_elbow: { x: 0.669, y: 0.436, v: 0.95 }, // arm raise ~25 deg
    left_wrist: { x: 0.609, y: 0.556, v: 0.95 }, // elbow ~129 deg
    right_elbow: { x: 0.331, y: 0.436, v: 0.95 }, // arm raise ~25 deg
    right_wrist: { x: 0.391, y: 0.556, v: 0.95 }, // elbow ~129 deg
    left_hip: { x: 0.56, y: 0.6, v: 0.95 },
    right_hip: { x: 0.44, y: 0.6, v: 0.95 },
    left_knee: { x: 0.56, y: 0.78, v: 0.95 },
    right_knee: { x: 0.44, y: 0.78, v: 0.95 },
    left_ankle: { x: 0.6, y: 0.95, v: 0.95 }, // stance ~0.94
    right_ankle: { x: 0.4, y: 0.95, v: 0.95 },
    ...overrides,
  };
}

test('all 8 Machine B poses pass validatePoseConfig and transition activeSegmentId -> lockedSegmentIds -> isPoseLocked', () => {
  assert.equal(MACHINE_B_POSES_CONFIG.poses.length, 8);

  const uniqueRules = new Set();
  for (const pose of MACHINE_B_POSES_CONFIG.poses) {
    const res = validatePoseConfig(pose);
    assert.equal(res.valid, true, `${pose.id} failed validatePoseConfig: ${res.errors.join(', ')}`);
    for (const seg of pose.segments) uniqueRules.add(seg.rule);
  }
  assert.equal(uniqueRules.size, 10);
  assert.ok(uniqueRules.has('left_arm_raise_deg'));

  // Full catalog loads all 8 entries without dropping any
  const fullEngine = new PoseGuidanceEngine({ config, posesConfig: MACHINE_B_POSES_CONFIG });
  assert.equal(fullEngine.setPosesConfig(MACHINE_B_POSES_CONFIG), 8);

  const scenarios = {
    portrait_half_stand_45: {
      cameraMode: 'rear',
      cameraFacing: 'rear',
      frameScale: 'half_body',
      angleGroup: 'eye',
      postureBase: 'standing',
      expectedActive: 'seg-torso',
      failOverrides: {
        left_shoulder: { x: 0.64, y: 0.3, v: 0.95 },
        right_shoulder: { x: 0.36, y: 0.3, v: 0.95 },
      },
      passOverrides: {},
    },
    portrait_half_stand_relaxed: {
      cameraMode: 'rear',
      cameraFacing: 'rear',
      frameScale: 'half_body',
      angleGroup: 'eye',
      postureBase: 'standing',
      expectedActive: 'seg-torso',
      failOverrides: {
        left_shoulder: { x: 0.64, y: 0.3, v: 0.95 },
        right_shoulder: { x: 0.36, y: 0.3, v: 0.95 },
      },
      passOverrides: {},
    },
    portrait_full_stand_natural: {
      cameraMode: 'rear',
      cameraFacing: 'rear',
      frameScale: 'full_body',
      angleGroup: 'eye',
      postureBase: 'standing',
      expectedActive: 'seg-torso',
      failOverrides: {
        left_shoulder: { x: 0.64, y: 0.3, v: 0.95 },
        right_shoulder: { x: 0.36, y: 0.3, v: 0.95 },
      },
      passOverrides: {},
    },
    portrait_full_stand_stride: {
      cameraMode: 'rear',
      cameraFacing: 'rear',
      frameScale: 'full_body',
      angleGroup: 'eye',
      postureBase: 'standing',
      expectedActive: 'seg-torso',
      failOverrides: {
        left_shoulder: { x: 0.746, y: 0.3, v: 0.95 },
        right_shoulder: { x: 0.534, y: 0.3, v: 0.95 },
        left_hip: { x: 0.592, y: 0.6, v: 0.95 },
        right_hip: { x: 0.472, y: 0.6, v: 0.95 },
      },
      passOverrides: {
        left_hip: { x: 0.592, y: 0.6, v: 0.95 },
        right_hip: { x: 0.472, y: 0.6, v: 0.95 },
      },
    },
    portrait_half_sit_natural: {
      cameraMode: 'rear',
      cameraFacing: 'rear',
      frameScale: 'half_body',
      angleGroup: 'eye',
      postureBase: 'sitting',
      expectedActive: 'seg-torso',
      failOverrides: {
        left_shoulder: { x: 0.64, y: 0.3, v: 0.95 },
        right_shoulder: { x: 0.36, y: 0.3, v: 0.95 },
      },
      passOverrides: {},
    },
    portrait_full_sit_relaxed: {
      cameraMode: 'rear',
      cameraFacing: 'rear',
      frameScale: 'full_body',
      angleGroup: 'eye',
      postureBase: 'sitting',
      expectedActive: 'seg-torso',
      failOverrides: {
        left_shoulder: { x: 0.746, y: 0.3, v: 0.95 },
        right_shoulder: { x: 0.534, y: 0.3, v: 0.95 },
        left_ankle: { x: 0.4, y: 0.82, v: 0.95 },
      },
      passOverrides: {
        left_ankle: { x: 0.4, y: 0.82, v: 0.95 },
      },
    },
    selfie_front_handheld_natural: {
      cameraMode: 'front_handheld',
      cameraFacing: 'front',
      frameScale: 'close_up',
      angleGroup: 'eye',
      postureBase: 'standing',
      expectedActive: 'seg-head',
      failOverrides: {
        left_eye: { x: 0.54, y: 0.26, v: 0.95 },
        right_eye: { x: 0.46, y: 0.2, v: 0.95 },
      },
      passOverrides: {},
    },
    selfie_front_tripod_confident: {
      cameraMode: 'front_tripod',
      cameraFacing: 'front',
      frameScale: 'close_up',
      angleGroup: 'eye',
      postureBase: 'standing',
      expectedActive: 'seg-head',
      failOverrides: {
        left_eye: { x: 0.54, y: 0.26, v: 0.95 },
        right_eye: { x: 0.46, y: 0.2, v: 0.95 },
      },
      passOverrides: {},
    },
  };

  for (const pose of MACHINE_B_POSES_CONFIG.poses) {
    const sc = scenarios[pose.id];
    assert.ok(sc, `missing test scenario for ${pose.id}`);

    const frameMeta = makeFrameMeta({
      cameraFacing: sc.cameraFacing,
      isMirrored: sc.cameraFacing === 'front',
      analysisSize: { width: 720, height: 720 },
      imu: { cameraAngleGroup: sc.angleGroup },
    });

    // Verify full catalog recognizes this pose as compatible
    const compatIds = fullEngine
      .getCompatiblePoses({
        frameMeta,
        perception: makePerception({
          subjects: {
            frameScale: sc.frameScale,
            postureBase: sc.postureBase,
            landmarks2D: makeMachineBLandmarks(sc.passOverrides),
          },
        }),
        cameraMode: sc.cameraMode,
      })
      .map((p) => p.id);
    assert.ok(compatIds.includes(pose.id), `${pose.id} should be compatible in full catalog`);

    const engine = new PoseGuidanceEngine({ config, posesConfig: [pose] });
    const failFb = engine.update({
      perception: makePerception({
        subjects: {
          frameScale: sc.frameScale,
          postureBase: sc.postureBase,
          landmarks2D: makeMachineBLandmarks(sc.failOverrides),
        },
      }),
      frameMeta,
      enabled: true,
      cameraMode: sc.cameraMode,
    });
    assert.equal(validatePoseFeedbackState(failFb).valid, true, `${pose.id} fail feedback invalid`);
    assert.equal(failFb.selectedPoseId, pose.id);
    assert.equal(failFb.fallbackStatic, false);
    assert.equal(failFb.activeSegmentId, sc.expectedActive, `${pose.id} expected activeSegmentId=${sc.expectedActive}`);
    assert.equal(failFb.isPoseLocked, false);
    assert.ok(
      failFb.lockedSegmentIds.length >= 1,
      `${pose.id} expected passing segments in lockedSegmentIds, got ${JSON.stringify(failFb.lockedSegmentIds)}`
    );

    const lockFb = engine.update({
      perception: makePerception({
        subjects: {
          frameScale: sc.frameScale,
          postureBase: sc.postureBase,
          landmarks2D: makeMachineBLandmarks(sc.passOverrides),
        },
      }),
      frameMeta,
      enabled: true,
      cameraMode: sc.cameraMode,
    });
    assert.equal(validatePoseFeedbackState(lockFb).valid, true, `${pose.id} lock feedback invalid`);
    assert.equal(lockFb.selectedPoseId, pose.id);
    assert.equal(lockFb.activeSegmentId, null, `${pose.id} expected null activeSegmentId when locked`);
    assert.equal(lockFb.isPoseLocked, true, `${pose.id} expected isPoseLocked=true`);
    for (const seg of pose.segments) {
      assert.ok(
        lockFb.lockedSegmentIds.includes(seg.id),
        `${pose.id} expected ${seg.id} in lockedSegmentIds: ${JSON.stringify(lockFb.lockedSegmentIds)}`
      );
    }
  }
});
