import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  POSE_LANDMARK_NAMES,
  LEFT_EYE_INDICES,
  RIGHT_EYE_INDICES,
  normalizeLandmarksMap,
  computePrimaryBox,
  computeFaceBox,
  computeAvgVisibility,
  inferFrameScale,
  inferPostureBase,
  detectClippedJoints,
  detectObjectiveFaceIssues,
  SubjectDetector,
} from '../src/layer2/subjects.js';

const config = JSON.parse(fs.readFileSync(new URL('../public/config.json', import.meta.url), 'utf8'));

function makePoseArray(overrides = {}) {
  const arr = POSE_LANDMARK_NAMES.map(() => ({ x: 0.5, y: 0.5, visibility: 0.9 }));
  for (const [name, val] of Object.entries(overrides)) {
    const idx = POSE_LANDMARK_NAMES.indexOf(name);
    if (idx !== -1) arr[idx] = val;
  }
  return arr;
}

test('normalizeLandmarksMap clamps coordinates and computePrimaryBox/computeAvgVisibility work cleanly', () => {
  const raw = makePoseArray({
    nose: { x: -0.1, y: 0.1, visibility: 0.9 },
    left_ankle: { x: 0.7, y: 1.2, visibility: 0.8 },
    right_shoulder: { x: 0.3, y: 0.3, visibility: 0.95 },
  });
  const map = normalizeLandmarksMap(raw);
  assert.equal(Object.keys(map).length, 33);
  assert.equal(map.nose.x, 0);
  assert.equal(map.left_ankle.y, 1);

  const box = computePrimaryBox(map, config.subjects.minJointVisibility);
  assert.equal(box.x, 0);
  assert.equal(box.y, 0.1);
  assert.ok(Math.abs(box.w - 0.7) < 1e-6);
  assert.ok(Math.abs(box.h - 0.9) < 1e-6);

  const avg = computeAvgVisibility(map);
  assert.ok(avg > 0.8 && avg <= 1);
});

test('inferFrameScale distinguishes full_body, half_body, and close_up', () => {
  assert.equal(
    inferFrameScale({
      boxNorm: { x: 0.2, y: 0.05, w: 0.4, h: 0.8 },
      faceBoxNorm: { x: 0.3, y: 0.08, w: 0.12, h: 0.12 },
      clippedJoints: [],
      subjectsConfig: config.subjects,
    }),
    'full_body'
  );
  assert.equal(
    inferFrameScale({
      boxNorm: { x: 0.2, y: 0.1, w: 0.5, h: 0.5 },
      faceBoxNorm: { x: 0.35, y: 0.12, w: 0.15, h: 0.15 },
      clippedJoints: [],
      subjectsConfig: config.subjects,
    }),
    'half_body'
  );
  assert.equal(
    inferFrameScale({
      boxNorm: { x: 0.1, y: 0.05, w: 0.8, h: 0.6 },
      faceBoxNorm: { x: 0.25, y: 0.1, w: 0.4, h: 0.4 },
      clippedJoints: [],
      subjectsConfig: config.subjects,
    }),
    'close_up'
  );
});

test('inferPostureBase distinguishes standing vs sitting strictly from 2D landmarks', () => {
  const standing = {
    left_shoulder: { x: 0.4, y: 0.25, v: 0.9 },
    right_shoulder: { x: 0.6, y: 0.25, v: 0.9 },
    left_hip: { x: 0.42, y: 0.5, v: 0.9 },
    right_hip: { x: 0.58, y: 0.5, v: 0.9 },
    left_knee: { x: 0.42, y: 0.72, v: 0.9 },
    right_knee: { x: 0.58, y: 0.72, v: 0.9 },
  };
  assert.equal(
    inferPostureBase({ landmarks2D: standing, subjectsConfig: config.subjects }),
    'standing'
  );

  const sitting = {
    ...standing,
    left_knee: { x: 0.42, y: 0.55, v: 0.9 },
    right_knee: { x: 0.58, y: 0.55, v: 0.9 },
  };
  assert.equal(
    inferPostureBase({ landmarks2D: sitting, subjectsConfig: config.subjects }),
    'sitting'
  );
});

test('detectClippedJoints flags edge-clipped joints', () => {
  const map = {
    left_shoulder: { x: 0.4, y: 0.25, v: 0.9 },
    left_elbow: { x: 0.25, y: 0.4, v: 0.9 },
    left_wrist: { x: 0.005, y: 0.45, v: 0.9 },
    right_shoulder: { x: 0.6, y: 0.25, v: 0.9 },
    right_elbow: { x: 0.7, y: 0.4, v: 0.9 },
    right_wrist: { x: 0.75, y: 0.55, v: 0.9 },
  };
  const clipped = detectClippedJoints({ landmarks2D: map, subjectsConfig: config.subjects });
  assert.ok(clipped.includes('left_wrist'));
  assert.equal(clipped.includes('right_wrist'), false);
});

test('detectObjectiveFaceIssues reports eyes_closed/head_turned/face_occluded and ignores smile', () => {
  const faceLandmarks = Array.from({ length: 468 }, () => ({ x: 0.5, y: 0.5 }));
  // Closed left eye (tiny vertical distance)
  faceLandmarks[LEFT_EYE_INDICES.inner] = { x: 0.45, y: 0.3 };
  faceLandmarks[LEFT_EYE_INDICES.outer] = { x: 0.55, y: 0.3 };
  faceLandmarks[LEFT_EYE_INDICES.upper1] = { x: 0.48, y: 0.299 };
  faceLandmarks[LEFT_EYE_INDICES.lower1] = { x: 0.48, y: 0.301 };
  faceLandmarks[LEFT_EYE_INDICES.upper2] = { x: 0.52, y: 0.299 };
  faceLandmarks[LEFT_EYE_INDICES.lower2] = { x: 0.52, y: 0.301 };
  faceLandmarks[RIGHT_EYE_INDICES.outer] = { x: 0.3, y: 0.3 };
  faceLandmarks[RIGHT_EYE_INDICES.inner] = { x: 0.4, y: 0.3 };
  faceLandmarks[RIGHT_EYE_INDICES.upper1] = { x: 0.33, y: 0.299 };
  faceLandmarks[RIGHT_EYE_INDICES.lower1] = { x: 0.33, y: 0.301 };
  faceLandmarks[RIGHT_EYE_INDICES.upper2] = { x: 0.37, y: 0.299 };
  faceLandmarks[RIGHT_EYE_INDICES.lower2] = { x: 0.37, y: 0.301 };

  const issues = detectObjectiveFaceIssues({
    faceLandmarks,
    faceBlendshapes: {
      categories: [
        { categoryName: 'mouthSmileLeft', score: 0.0 },
        { categoryName: 'mouthSmileRight', score: 0.0 },
      ],
    },
    poseLandmarks2D: {
      nose: { x: 0.5, y: 0.32, v: 0.9 },
      left_ear: { x: 0.6, y: 0.32, v: 0.9 },
      right_ear: { x: 0.4, y: 0.32, v: 0.9 },
    },
    subjectsConfig: config.subjects,
  });
  assert.ok(issues.includes('eyes_closed'));
  assert.equal(issues.includes('smile'), false);

  // Neutral open face with zero smile should have NO faceIssues
  const openBlend = {
    categories: [
      { categoryName: 'eyeBlinkLeft', score: 0.05 },
      { categoryName: 'eyeBlinkRight', score: 0.05 },
      { categoryName: 'mouthSmileLeft', score: 0.0 },
      { categoryName: 'mouthSmileRight', score: 0.0 },
    ],
  };
  const openPose = {
    nose: { x: 0.5, y: 0.32, v: 0.9 },
    left_ear: { x: 0.62, y: 0.32, v: 0.9 },
    right_ear: { x: 0.38, y: 0.32, v: 0.9 },
  };
  assert.deepEqual(
    detectObjectiveFaceIssues({
      faceLandmarks: null,
      faceBlendshapes: openBlend,
      poseLandmarks2D: openPose,
      subjectsConfig: config.subjects,
    }),
    []
  );

  // Turned head (nose visible so yaw ratio is trusted)
  const turned = detectObjectiveFaceIssues({
    faceLandmarks: null,
    faceBlendshapes: openBlend,
    poseLandmarks2D: {
      nose: { x: 0.65, y: 0.32, v: 0.9 },
      left_eye: { x: 0.55, y: 0.3, v: 0.9 },
      right_eye: { x: 0.45, y: 0.3, v: 0.9 },
      left_ear: { x: 0.66, y: 0.32, v: 0.9 },
      right_ear: { x: 0.4, y: 0.32, v: 0.9 },
    },
    subjectsConfig: config.subjects,
  });
  assert.ok(turned.includes('head_turned'));

  // Occluded face (low facial anchor visibility)
  const occluded = detectObjectiveFaceIssues({
    faceLandmarks: null,
    faceBlendshapes: openBlend,
    poseLandmarks2D: {
      nose: { x: 0.5, y: 0.32, v: 0.1 },
      left_eye: { x: 0.55, y: 0.3, v: 0.1 },
      right_eye: { x: 0.45, y: 0.3, v: 0.1 },
      left_ear: { x: 0.6, y: 0.32, v: 0.9 },
      right_ear: { x: 0.4, y: 0.32, v: 0.9 },
    },
    subjectsConfig: config.subjects,
  });
  assert.ok(occluded.includes('face_occluded'));
});

test('SubjectDetector falls back gracefully offline / in Node without throwing', async () => {
  const detector = new SubjectDetector(config);
  assert.equal(detector.getStatus(), 'idle');
  const loaded = await detector.load();
  assert.equal(loaded, false);
  assert.equal(detector.getStatus(), 'fallback');
  const empty = detector.detect({}, 100);
  assert.equal(empty.personCount, 0);
  assert.deepEqual(empty.clippedJoints, []);
  detector.close();
  assert.equal(detector.getStatus(), 'idle');
});

test('computeFaceBox handles 468-pt mesh, pose fallback arrays/maps with config ratios, and invalid inputs', () => {
  assert.equal(computeFaceBox(null, config.subjects), null);
  assert.equal(computeFaceBox([], config.subjects), null);
  assert.equal(computeFaceBox({}, config.subjects), null);

  // Full 468-point face mesh requires no padding config
  const mesh = Array.from({ length: 468 }, (_, i) =>
    i % 2 === 0 ? { x: 0.4, y: 0.2 } : { x: 0.6, y: 0.5 }
  );
  const meshBox = computeFaceBox(mesh);
  assert.ok(Math.abs(meshBox.x - 0.4) < 1e-6);
  assert.ok(Math.abs(meshBox.y - 0.2) < 1e-6);
  assert.ok(Math.abs(meshBox.w - 0.2) < 1e-6);
  assert.ok(Math.abs(meshBox.h - 0.3) < 1e-6);

  // Pose array fallback (<= 33 points) uses subjectsConfig ratios and throws without subjectsConfig
  const poseArr = makePoseArray({
    nose: { x: 0.5, y: 0.2, visibility: 0.9 },
    left_ear: { x: 0.6, y: 0.2, visibility: 0.9 },
    right_ear: { x: 0.4, y: 0.2, visibility: 0.9 },
  });
  for (let i = 0; i < 11; i += 1) {
    if (!['nose', 'left_ear', 'right_ear'].includes(POSE_LANDMARK_NAMES[i])) {
      poseArr[i] = { x: 0.5, y: 0.2, visibility: 0.9 };
    }
  }
  assert.throws(() => computeFaceBox(poseArr), TypeError);
  const poseBox = computeFaceBox(poseArr, config.subjects);
  const spanW = 0.2;
  const spanH = spanW * config.subjects.faceBoxFallbackHeightRatio;
  assert.ok(Math.abs(poseBox.w - spanW * (1 + 2 * config.subjects.faceBoxFallbackPadXRatio)) < 1e-6);
  assert.ok(Math.abs(poseBox.h - 2 * spanH * config.subjects.faceBoxFallbackPadYRatio) < 1e-6);

  // Pose map object fallback matches pose array fallback
  const poseMap = {
    nose: { x: 0.5, y: 0.2, v: 0.9 },
    left_ear: { x: 0.6, y: 0.2, v: 0.9 },
    right_ear: { x: 0.4, y: 0.2, v: 0.9 },
  };
  assert.throws(() => computeFaceBox(poseMap), TypeError);
  const mapBox = computeFaceBox(poseMap, config.subjects);
  assert.ok(Math.abs(mapBox.w - poseBox.w) < 1e-6);
  assert.ok(Math.abs(mapBox.h - poseBox.h) < 1e-6);
});

import {
  fusePersonDetections,
  computeScaleAwareVisibility,
} from '../src/layer2/subjects.js';

test('fusePersonDetections counts 2 people when 2nd torso is occluded, deduplicates NMS, filters noise, and tracks primary', () => {
  const personA = makePoseArray({
    nose: { x: 0.35, y: 0.22, visibility: 0.95 },
    left_shoulder: { x: 0.42, y: 0.32, visibility: 0.95 },
    right_shoulder: { x: 0.28, y: 0.32, visibility: 0.95 },
    left_hip: { x: 0.4, y: 0.55, visibility: 0.9 },
    right_hip: { x: 0.3, y: 0.55, visibility: 0.9 },
    left_ankle: { x: 0.4, y: 0.85, visibility: 0.9 },
    right_ankle: { x: 0.3, y: 0.85, visibility: 0.9 },
  });
  // Duplicate overlapping pose for person A (slightly shifted, lower visibility)
  const personADup = makePoseArray({
    nose: { x: 0.36, y: 0.23, visibility: 0.6 },
    left_shoulder: { x: 0.43, y: 0.33, visibility: 0.6 },
    right_shoulder: { x: 0.29, y: 0.33, visibility: 0.6 },
    left_hip: { x: 0.41, y: 0.56, visibility: 0.6 },
    right_hip: { x: 0.31, y: 0.56, visibility: 0.6 },
    left_ankle: { x: 0.41, y: 0.85, visibility: 0.6 },
    right_ankle: { x: 0.31, y: 0.85, visibility: 0.6 },
  });
  // Tiny background noise pose
  const tinyNoise = makePoseArray({
    nose: { x: 0.88, y: 0.5, visibility: 0.7 },
    left_shoulder: { x: 0.9, y: 0.52, visibility: 0.7 },
    right_shoulder: { x: 0.86, y: 0.52, visibility: 0.7 },
    left_hip: { x: 0.9, y: 0.55, visibility: 0.7 },
    right_hip: { x: 0.86, y: 0.55, visibility: 0.7 },
  });

  // FaceDetector sees 2 faces: one matches person A, one is person B whose body is hidden behind flowers, plus tiny noise face
  const fused = fusePersonDetections({
    poseList: [personA, personADup, tinyNoise],
    faceDetections: [
      { boundingBox: { originX: 120, originY: 95, width: 40, height: 55 }, categories: [{ score: 0.9 }] }, // x=0.31..0.41, matches A
      { boundingBox: { originX: 210, originY: 100, width: 42, height: 56 }, categories: [{ score: 0.88 }] }, // x=0.55..0.66, person B
      { boundingBox: { originX: 340, originY: 180, width: 6, height: 8 }, categories: [{ score: 0.8 }] }, // too small -> filtered
    ],
    sourceWidth: 384,
    sourceHeight: 512,
    prevPrimaryCenter: { x: 0.35, y: 0.53 },
    subjectsConfig: config.subjects,
  });

  assert.equal(fused.rawPoseCount, 1);
  assert.equal(fused.rawFaceCount, 2);
  assert.equal(fused.unmatchedFaceCount, 1);
  assert.equal(fused.rawPersonCount, 2);
  assert.ok(Math.abs(fused.primaryCenter.x - 0.35) < 0.08);

  // Tracking bonus keeps primary locked on left person even when right person is slightly larger
  const rightLarger = makePoseArray({
    nose: { x: 0.68, y: 0.2, visibility: 0.9 },
    left_shoulder: { x: 0.82, y: 0.3, visibility: 0.9 },
    right_shoulder: { x: 0.54, y: 0.3, visibility: 0.9 },
    left_hip: { x: 0.8, y: 0.6, visibility: 0.9 },
    right_hip: { x: 0.56, y: 0.6, visibility: 0.9 },
    left_ankle: { x: 0.8, y: 0.88, visibility: 0.9 },
    right_ankle: { x: 0.56, y: 0.88, visibility: 0.9 },
  });
  const tracked = fusePersonDetections({
    poseList: [rightLarger, personA],
    prevPrimaryCenter: { x: 0.35, y: 0.53 },
    subjectsConfig: config.subjects,
  });
  assert.equal(tracked.rawPersonCount, 2);
  assert.ok(tracked.primaryCenter.x < 0.45, `expected left person kept as primary, got ${tracked.primaryCenter.x}`);
});

test('inferFrameScale detects full_body at h=0.53 with visible ankles, and inferPostureBase handles occluded props', () => {
  const fullBodyLandmarks = {
    nose: { x: 0.35, y: 0.24, v: 0.9 },
    left_shoulder: { x: 0.42, y: 0.33, v: 0.9 },
    right_shoulder: { x: 0.28, y: 0.33, v: 0.9 },
    left_ankle: { x: 0.4, y: 0.74, v: 0.6 },
    right_ankle: { x: 0.3, y: 0.74, v: 0.6 },
  };
  assert.equal(
    inferFrameScale({
      boxNorm: { x: 0.25, y: 0.22, w: 0.2, h: 0.53 },
      faceBoxNorm: { x: 0.3, y: 0.22, w: 0.08, h: 0.09 },
      clippedJoints: [],
      landmarks2D: fullBodyLandmarks,
      subjectsConfig: config.subjects,
    }),
    'full_body'
  );

  // Close-up via wide shoulders + hidden hips
  assert.equal(
    inferFrameScale({
      boxNorm: { x: 0.1, y: 0.15, w: 0.8, h: 0.5 },
      faceBoxNorm: { x: 0.3, y: 0.15, w: 0.22, h: 0.22 },
      clippedJoints: [],
      landmarks2D: {
        left_shoulder: { x: 0.8, y: 0.5, v: 0.9 },
        right_shoulder: { x: 0.2, y: 0.5, v: 0.9 },
        left_hip: { x: 0.7, y: 0.95, v: 0.05 },
        right_hip: { x: 0.3, y: 0.95, v: 0.05 },
      },
      subjectsConfig: config.subjects,
    }),
    'close_up'
  );

  // Standing inferred from shoulder-to-ankle span when knees/hips are occluded by certificate/bouquet
  assert.equal(
    inferPostureBase({
      landmarks2D: fullBodyLandmarks,
      frameScale: 'full_body',
      aspectRatio: 0.75,
      subjectsConfig: config.subjects,
    }),
    'standing'
  );

  // Half-body with only upper body falls back to defaultUpperBodyPosture ('standing') instead of null
  assert.equal(
    inferPostureBase({
      landmarks2D: {
        left_shoulder: { x: 0.6, y: 0.4, v: 0.9 },
        right_shoulder: { x: 0.4, y: 0.4, v: 0.9 },
      },
      frameScale: 'half_body',
      subjectsConfig: config.subjects,
    }),
    'standing'
  );

  // Scale-aware visibility ignores absent/low ankles on close_up
  const vis = computeScaleAwareVisibility(
    {
      nose: { x: 0.5, y: 0.3, v: 0.9 },
      left_eye: { x: 0.55, y: 0.28, v: 0.9 },
      right_eye: { x: 0.45, y: 0.28, v: 0.9 },
      left_ear: { x: 0.6, y: 0.3, v: 0.85 },
      right_ear: { x: 0.4, y: 0.3, v: 0.85 },
      left_shoulder: { x: 0.7, y: 0.55, v: 0.85 },
      right_shoulder: { x: 0.3, y: 0.55, v: 0.85 },
      left_ankle: { x: 0.6, y: 1.0, v: 0.0 },
      right_ankle: { x: 0.4, y: 1.0, v: 0.0 },
    },
    'close_up'
  );
  assert.ok(vis > 0.85);
});
