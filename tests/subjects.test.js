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
  classifySceneContext,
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

test('fusePersonDetections filters distant background passersby using foregroundHeightRatioMin', () => {
  const fused = fusePersonDetections({
    personDetections: [
      { boundingBox: { originX: 40, originY: 80, width: 80, height: 180 }, categories: [{ categoryName: 'person', score: 0.9 }] }, // h=0.5625
      { boundingBox: { originX: 130, originY: 85, width: 80, height: 175 }, categories: [{ categoryName: 'person', score: 0.88 }] }, // h=0.5469
      { boundingBox: { originX: 255, originY: 160, width: 28, height: 60 }, categories: [{ categoryName: 'person', score: 0.75 }] }, // h=0.1875 < 0.5625*0.45=0.253
      { boundingBox: { originX: 20, originY: 40, width: 40, height: 40 }, categories: [{ categoryName: 'dog', score: 0.95 }] }, // ignored non-person
    ],
    faceDetections: [
      { boundingBox: { originX: 60, originY: 90, width: 32, height: 36 }, categories: [{ score: 0.85 }] }, // inside fg1
      { boundingBox: { originX: 150, originY: 95, width: 32, height: 36 }, categories: [{ score: 0.85 }] }, // inside fg2
      { boundingBox: { originX: 262, originY: 162, width: 14, height: 16 }, categories: [{ score: 0.8 }] }, // inside bg passerby
    ],
    sourceWidth: 320,
    sourceHeight: 320,
    subjectsConfig: config.subjects,
  });

  assert.equal(fused.rawDetCount, 2);
  assert.equal(fused.backgroundCount, 1);
  assert.equal(fused.unmatchedFaceCount, 0);
  assert.equal(fused.rawPersonCount, 2);
});

test('SubjectDetector runs at most ONE staggered AI stage per tick and skips FaceLandmarker on multi-person scenes', () => {
  const det = new SubjectDetector(config);
  let scanCalls = 0;
  let faceDetCalls = 0;
  let poseCalls = 0;
  let faceMeshCalls = 0;

  det.status = 'ready';
  det.personDetector = {
    detect() {
      scanCalls += 1;
      return {
        detections: [
          { boundingBox: { originX: 40, originY: 80, width: 80, height: 180 }, categories: [{ categoryName: 'person', score: 0.9 }] },
          { boundingBox: { originX: 140, originY: 85, width: 80, height: 175 }, categories: [{ categoryName: 'person', score: 0.86 }] },
        ],
      };
    },
  };
  det.faceDetector = {
    detect() {
      faceDetCalls += 1;
      return { detections: [] };
    },
  };
  det.poseLandmarker = {
    detectForVideo() {
      poseCalls += 1;
      return { landmarks: [] };
    },
  };
  det.faceLandmarker = {
    detectForVideo() {
      faceMeshCalls += 1;
      return { faceLandmarks: [], faceBlendshapes: [] };
    },
  };

  const img = { width: 240, height: 320 };

  // Tick 0: runs scan ONLY
  const r0 = det.detectWithFaceBox(img, 1000, { mode: 'portrait' });
  assert.equal(r0.diagnostics.lastStage, 'scan');
  assert.equal(scanCalls, 1);
  assert.equal(faceDetCalls, 1);
  assert.equal(poseCalls, 0);
  assert.equal(faceMeshCalls, 0);
  assert.equal(r0.subjects.personCount, 2);

  // Tick 1 (200ms later): scan not due, runs pose ONLY
  const r1 = det.detectWithFaceBox(img, 1200, { mode: 'portrait' });
  assert.equal(r1.diagnostics.lastStage, 'pose');
  assert.equal(scanCalls, 1);
  assert.equal(poseCalls, 1);
  assert.equal(faceMeshCalls, 0);

  // Tick 2 (400ms later): pose not due, 2 people -> FaceLandmarker skipped -> cached (0ms AI!)
  const r2 = det.detectWithFaceBox(img, 1400, { mode: 'portrait' });
  assert.equal(r2.diagnostics.lastStage, 'cached');
  assert.equal(scanCalls, 1);
  assert.equal(poseCalls, 1);
  assert.equal(faceMeshCalls, 0);

  // Tick 3 (650ms after tick 0): scan interval elapsed -> runs scan again
  const r3 = det.detectWithFaceBox(img, 1650, { mode: 'portrait' });
  assert.equal(r3.diagnostics.lastStage, 'scan');
  assert.equal(scanCalls, 2);
  assert.equal(poseCalls, 1);
  assert.equal(faceMeshCalls, 0);
});

import {
  normalizeDetectorPersonBox,
  extractFoodDetections,
  computeGroupUnionBox,
} from '../src/layer2/subjects.js';

test('normalizeDetectorPersonBox strictly requires categoryName === person', () => {
  const detMissing = { boundingBox: { originX: 10, originY: 10, width: 100, height: 120 }, categories: [{ score: 0.9 }] };
  const detBowl = { boundingBox: { originX: 10, originY: 10, width: 100, height: 120 }, categories: [{ categoryName: 'bowl', score: 0.95 }] };
  const detPizza = { boundingBox: { originX: 10, originY: 10, width: 100, height: 120 }, categories: [{ categoryName: 'pizza', score: 0.92 }] };
  const detPerson = { boundingBox: { originX: 10, originY: 10, width: 100, height: 120 }, categories: [{ categoryName: 'Person', score: 0.85 }] };

  assert.equal(normalizeDetectorPersonBox(detMissing, 320, 320), null);
  assert.equal(normalizeDetectorPersonBox(detBowl, 320, 320), null);
  assert.equal(normalizeDetectorPersonBox(detPizza, 320, 320), null);
  assert.ok(normalizeDetectorPersonBox(detPerson, 320, 320) !== null);
});

test('extractFoodDetections filters confidence/area, applies NMS, and clusters nearby dishes around largest dish', () => {
  const detections = [
    // Main bowl: x=0.3..0.6, y=0.3..0.6 (area 0.09)
    { boundingBox: { originX: 96, originY: 96, width: 96, height: 96 }, categories: [{ categoryName: 'bowl', score: 0.85 }] },
    // Duplicate overlapping bowl (IoU > 0.5, lower score) -> suppressed by NMS
    { boundingBox: { originX: 100, originY: 100, width: 96, height: 96 }, categories: [{ categoryName: 'bowl', score: 0.65 }] },
    // Adjacent cup within foodMaxClusterMergeGap (0.08): gapX = 0.04 -> merged into cluster!
    { boundingBox: { originX: 204.8, originY: 112, width: 48, height: 48 }, categories: [{ categoryName: 'cup', score: 0.72 }] },
    // Far apple (gapX > 0.08): kept in foodCount/boxes but NOT merged into primary cluster union
    { boundingBox: { originX: 280, originY: 20, width: 40, height: 44 }, categories: [{ categoryName: 'apple', score: 0.8 }] },
    // Low confidence pizza -> filtered
    { boundingBox: { originX: 10, originY: 10, width: 100, height: 100 }, categories: [{ categoryName: 'pizza', score: 0.15 }] },
    // Tiny fork (area < minFoodBoxArea 0.015) -> filtered
    { boundingBox: { originX: 120, originY: 220, width: 20, height: 20 }, categories: [{ categoryName: 'fork', score: 0.9 }] },
    // Person -> ignored by food extractor
    { boundingBox: { originX: 0, originY: 0, width: 120, height: 250 }, categories: [{ categoryName: 'person', score: 0.95 }] },
  ];

  const res = extractFoodDetections(detections, 320, 320, config.subjects);
  assert.equal(res.foodCount, 3);
  assert.equal(res.boxes.length, 3);
  // Union of main bowl (0.3..0.6, 0.3..0.6) + adjacent cup (0.64..0.79, 0.35..0.50)
  assert.ok(Math.abs(res.foodBoxNorm.x - 0.3) < 1e-4);
  assert.ok(Math.abs(res.foodBoxNorm.y - 0.3) < 1e-4);
  assert.ok(Math.abs(res.foodBoxNorm.x + res.foodBoxNorm.w - 0.79) < 1e-4);
  assert.ok(Math.abs(res.foodBoxNorm.y + res.foodBoxNorm.h - 0.6) < 1e-4);
});

test('computeGroupUnionBox and fusePersonDetections expose groupBoxNorm, groupEdgeClipped, and primaryPersonBoxNorm', () => {
  const empty = computeGroupUnionBox([], config.subjects.groupEdgeClipMargin);
  assert.equal(empty.groupBoxNorm, null);
  assert.equal(empty.groupEdgeClipped, false);

  const safeGroup = computeGroupUnionBox(
    [
      { x: 0.2, y: 0.2, w: 0.2, h: 0.5 },
      { x: 0.5, y: 0.25, w: 0.2, h: 0.5 },
    ],
    0.03
  );
  assert.equal(safeGroup.groupEdgeClipped, false);
  assert.ok(Math.abs(safeGroup.groupBoxNorm.x - 0.2) < 1e-6);
  assert.ok(Math.abs(safeGroup.groupBoxNorm.w - 0.5) < 1e-6);

  const clippedLeft = computeGroupUnionBox(
    [
      { x: 0.01, y: 0.2, w: 0.2, h: 0.5 },
      { x: 0.5, y: 0.25, w: 0.2, h: 0.5 },
    ],
    0.03
  );
  assert.equal(clippedLeft.groupEdgeClipped, true);

  // fusePersonDetections with 2 people keeps primaryPose/primaryMap/faceBoxNorm on primary slot
  const personA = POSE_LANDMARK_NAMES.map(() => ({ x: 0.2, y: 0.5, visibility: 0.1 }));
  const setLm = (name, val) => {
    const idx = POSE_LANDMARK_NAMES.indexOf(name);
    if (idx !== -1) personA[idx] = val;
  };
  setLm('nose', { x: 0.2, y: 0.2, visibility: 0.95 });
  setLm('left_eye', { x: 0.22, y: 0.19, visibility: 0.95 });
  setLm('right_eye', { x: 0.18, y: 0.19, visibility: 0.95 });
  setLm('left_ear', { x: 0.24, y: 0.2, visibility: 0.95 });
  setLm('right_ear', { x: 0.16, y: 0.2, visibility: 0.95 });
  setLm('left_shoulder', { x: 0.27, y: 0.3, visibility: 0.95 });
  setLm('right_shoulder', { x: 0.13, y: 0.3, visibility: 0.95 });
  setLm('left_hip', { x: 0.25, y: 0.55, visibility: 0.9 });
  setLm('right_hip', { x: 0.15, y: 0.55, visibility: 0.9 });
  setLm('left_ankle', { x: 0.25, y: 0.85, visibility: 0.9 });
  setLm('right_ankle', { x: 0.15, y: 0.85, visibility: 0.9 });
  const fused = fusePersonDetections({
    personDetections: [
      { boundingBox: { originX: 6, originY: 60, width: 90, height: 220 }, categories: [{ categoryName: 'person', score: 0.92 }] },
      { boundingBox: { originX: 180, originY: 70, width: 85, height: 210 }, categories: [{ categoryName: 'person', score: 0.88 }] },
      { boundingBox: { originX: 100, originY: 220, width: 80, height: 60 }, categories: [{ categoryName: 'pizza', score: 0.95 }] },
    ],
    poseList: [personA],
    sourceWidth: 320,
    sourceHeight: 320,
    subjectsConfig: config.subjects,
  });

  assert.equal(fused.rawPersonCount, 2);
  assert.equal(fused.groupEdgeClipped, true); // x = 6/320 = 0.01875 <= 0.03
  assert.ok(fused.primaryPersonBoxNorm.w < 0.35);
  assert.ok(fused.groupBoxNorm.w > 0.75);
  assert.deepEqual(fused.primaryBoxNorm, fused.groupBoxNorm);
  assert.ok(fused.primaryMap.nose);
  assert.ok(fused.faceBoxNorm !== null);
});

test('SubjectDetector skips Face/Pose/FaceMesh in food & landscape modes and preserves dish box with 0 people', () => {
  const det = new SubjectDetector(config);
  let scanCalls = 0;
  let faceDetCalls = 0;
  let poseCalls = 0;
  let faceMeshCalls = 0;

  let currentDetections = [
    { boundingBox: { originX: 90, originY: 110, width: 120, height: 110 }, categories: [{ categoryName: 'bowl', score: 0.88 }] },
  ];

  det.status = 'ready';
  det.personDetector = {
    detect() {
      scanCalls += 1;
      return { detections: currentDetections };
    },
  };
  det.faceDetector = {
    detect() {
      faceDetCalls += 1;
      return { detections: [] };
    },
  };
  det.poseLandmarker = {
    detectForVideo() {
      poseCalls += 1;
      return { landmarks: [] };
    },
  };
  det.faceLandmarker = {
    detectForVideo() {
      faceMeshCalls += 1;
      return { faceLandmarks: [], faceBlendshapes: [] };
    },
  };

  const img = { width: 320, height: 320 };

  // Food mode: runs ObjectDetector only at foodScanIntervalMs (400ms), preserves foodBoxNorm with personCount: 0
  const f0 = det.detectWithFaceBox(img, 1000, { mode: 'food' });
  assert.equal(f0.diagnostics.lastStage, 'food_scan');
  assert.equal(f0.subjects.personCount, 0);
  assert.equal(f0.diagnostics.foodCount, 1);
  assert.ok(f0.subjects.primaryBoxNorm !== null);
  assert.deepEqual(f0.subjects.primaryBoxNorm, f0.diagnostics.foodBoxNorm);
  assert.equal(scanCalls, 1);
  assert.equal(faceDetCalls, 0);
  assert.equal(poseCalls, 0);
  assert.equal(faceMeshCalls, 0);

  // Within foodScanIntervalMs -> cached
  const f1 = det.detectWithFaceBox(img, 1250, { mode: 'food' });
  assert.equal(f1.diagnostics.lastStage, 'cached');
  assert.equal(scanCalls, 1);
  assert.ok(f1.subjects.primaryBoxNorm !== null);

  // After foodScanIntervalMs -> food_scan again
  const f2 = det.detectWithFaceBox(img, 1450, { mode: 'food' });
  assert.equal(f2.diagnostics.lastStage, 'food_scan');
  assert.equal(scanCalls, 2);

  // Landscape mode (default landscapeSkipObjectDetector: true): skips ObjectDetector for fast cooling
  currentDetections = [
    { boundingBox: { originX: 80, originY: 100, width: 60, height: 150 }, categories: [{ categoryName: 'person', score: 0.9 }] },
  ];
  const lFast = det.detectWithFaceBox(img, 2000, { mode: 'landscape' });
  assert.equal(lFast.diagnostics.lastStage, 'landscape_fast');
  assert.equal(lFast.subjects.personCount, 0);
  assert.equal(scanCalls, 2);
  assert.equal(faceDetCalls, 0);
  assert.equal(poseCalls, 0);
  assert.equal(faceMeshCalls, 0);

  // Landscape mode with landscapeSkipObjectDetector: false runs ObjectDetector at landscapePersonScanIntervalMs (1200ms)
  const scanDet = new SubjectDetector({
    ...config,
    subjects: { ...config.subjects, landscapeSkipObjectDetector: false },
  });
  scanDet.status = 'ready';
  scanDet.personDetector = det.personDetector;
  const l0 = scanDet.detectWithFaceBox(img, 2000, { mode: 'landscape' });
  assert.equal(l0.diagnostics.lastStage, 'landscape_scan');
  assert.equal(l0.subjects.personCount, 1);
  assert.equal(l0.subjects.avgVisibility, 0);
  assert.equal(l0.diagnostics.foodCount, 0);
  assert.equal(scanCalls, 3);
  assert.equal(faceDetCalls, 0);
  assert.equal(poseCalls, 0);
  assert.equal(faceMeshCalls, 0);

  const l1 = scanDet.detectWithFaceBox(img, 2800, { mode: 'landscape' });
  assert.equal(l1.diagnostics.lastStage, 'cached');
  assert.equal(scanCalls, 3);

  const l2 = scanDet.detectWithFaceBox(img, 3250, { mode: 'landscape' });
  assert.equal(l2.diagnostics.lastStage, 'landscape_scan');
  assert.equal(scanCalls, 4);
  assert.equal(faceDetCalls, 0);
  assert.equal(poseCalls, 0);
  assert.equal(faceMeshCalls, 0);

  // Portrait mode ignores food detections when computing quickFgCount (so FaceLandmarker still runs for 1 person + 1 bowl)
  currentDetections = [
    { boundingBox: { originX: 80, originY: 60, width: 120, height: 220 }, categories: [{ categoryName: 'person', score: 0.9 }] },
    { boundingBox: { originX: 200, originY: 200, width: 80, height: 80 }, categories: [{ categoryName: 'bowl', score: 0.85 }] },
  ];
  det.faceDetector = {
    detect() {
      faceDetCalls += 1;
      return {
        detections: [
          { boundingBox: { originX: 110, originY: 70, width: 60, height: 60 }, categories: [{ score: 0.9 }] },
        ],
      };
    },
  };
  const p0 = det.detectWithFaceBox(img, 4000, { mode: 'portrait' });
  assert.equal(p0.diagnostics.lastStage, 'scan');
  assert.equal(p0.subjects.personCount, 1);
  const p1 = det.detectWithFaceBox(img, 4200, { mode: 'portrait' });
  assert.equal(p1.diagnostics.lastStage, 'pose');
  const p2 = det.detectWithFaceBox(img, 4400, { mode: 'portrait' });
  assert.equal(p2.diagnostics.lastStage, 'face_mesh');
  assert.equal(faceMeshCalls, 1);
});

test('SubjectDetector ignores sub-threshold ghost person detections for face_mesh gating and clears stale poses', () => {
  const det = new SubjectDetector(config);
  det.status = 'ready';

  let currentDetections = [
    { boundingBox: { originX: 80, originY: 60, width: 120, height: 220 }, categories: [{ categoryName: 'person', score: 0.88 }] },
    { boundingBox: { originX: 210, originY: 70, width: 90, height: 180 }, categories: [{ categoryName: 'person', score: 0.32 }] },
  ];
  let currentFaceDetections = [
    { boundingBox: { originX: 110, originY: 70, width: 60, height: 60 }, categories: [{ score: 0.9 }] },
  ];
  let poseCalls = 0;
  let faceMeshCalls = 0;

  det.personDetector = { detect: () => ({ detections: currentDetections }) };
  det.faceDetector = { detect: () => ({ detections: currentFaceDetections }) };
  det.poseLandmarker = {
    detectForVideo() {
      poseCalls += 1;
      return {
        landmarks: [
          makePoseArray({
            nose: { x: 0.44, y: 0.25, visibility: 0.9 },
            left_shoulder: { x: 0.38, y: 0.4, visibility: 0.9 },
            right_shoulder: { x: 0.5, y: 0.4, visibility: 0.9 },
            left_hip: { x: 0.39, y: 0.7, visibility: 0.9 },
            right_hip: { x: 0.49, y: 0.7, visibility: 0.9 },
          }),
        ],
      };
    },
  };
  det.faceLandmarker = {
    detectForVideo() {
      faceMeshCalls += 1;
      return { faceLandmarks: [], faceBlendshapes: [] };
    },
  };

  const img = { width: 320, height: 320 };

  const r1 = det.detectWithFaceBox(img, 1000, { mode: 'portrait' });
  assert.equal(r1.diagnostics.lastStage, 'scan');
  assert.equal(r1.subjects.personCount, 1);

  const r2 = det.detectWithFaceBox(img, 1200, { mode: 'portrait' });
  assert.equal(r2.diagnostics.lastStage, 'pose');
  assert.equal(poseCalls, 1);

  const r3 = det.detectWithFaceBox(img, 1400, { mode: 'portrait' });
  assert.equal(r3.diagnostics.lastStage, 'face_mesh');
  assert.equal(faceMeshCalls, 1);
  assert.equal(det._cachedPoseList.length, 1);

  // Next scan has only ghost 0.32 person + 0 faces -> stale _cachedPoseList must clear and poseLandmarker must be skipped
  currentDetections = [
    { boundingBox: { originX: 210, originY: 70, width: 90, height: 180 }, categories: [{ categoryName: 'person', score: 0.32 }] },
  ];
  currentFaceDetections = [];
  const r4 = det.detectWithFaceBox(img, 1700, { mode: 'portrait' });
  assert.equal(r4.diagnostics.lastStage, 'scan');
  assert.equal(r4.subjects.personCount, 0);
  assert.equal(det._cachedPoseList.length, 0);

  const r5 = det.detectWithFaceBox(img, 1900, { mode: 'portrait' });
  assert.equal(r5.diagnostics.lastStage, 'cached');
  assert.equal(poseCalls, 1);
});

test('SubjectDetector returns avgVisibility 0 without face/pose landmarks and food mode does not aim at background person', () => {
  const det = new SubjectDetector(config);
  det.status = 'ready';
  det.personDetector = {
    detect: () => ({
      detections: [
        { boundingBox: { originX: 80, originY: 60, width: 120, height: 220 }, categories: [{ categoryName: 'person', score: 0.88 }] },
      ],
    }),
  };
  det.faceDetector = { detect: () => ({ detections: [] }) };
  const img = { width: 320, height: 320 };

  const portraitNoLandmarks = det.detectWithFaceBox(img, 1000, { mode: 'portrait' });
  assert.equal(portraitNoLandmarks.subjects.personCount, 1);
  assert.equal(portraitNoLandmarks.subjects.avgVisibility, 0);

  det.personDetector = {
    detect: () => ({
      detections: [
        { boundingBox: { originX: 80, originY: 60, width: 120, height: 220 }, categories: [{ categoryName: 'person', score: 0.9 }] },
      ],
    }),
  };
  const foodNoDish = det.detectWithFaceBox(img, 2000, { mode: 'food' });
  assert.equal(foodNoDish.subjects.personCount, 1);
  assert.equal(foodNoDish.diagnostics.foodCount, 0);
  assert.equal(foodNoDish.subjects.primaryBoxNorm, null);
});

test('extractFoodDetections handles tabletopPropCategories, classifySceneContext maps all 7 contexts, and general/portrait expose cached food', () => {
  const dets = [
    { boundingBox: { originX: 40, originY: 160, width: 100, height: 100 }, categories: [{ categoryName: 'cup', score: 0.72 }] },
    { boundingBox: { originX: 160, originY: 120, width: 70, height: 120 }, categories: [{ categoryName: 'vase', score: 0.65 }] },
  ];
  const noProps = extractFoodDetections(dets, 320, 320, config.subjects, { includeProps: false });
  assert.equal(noProps.foodCount, 1);
  const withProps = extractFoodDetections(dets, 320, 320, config.subjects, { includeProps: true });
  assert.equal(withProps.foodCount, 2);

  // All 7 sceneContext classifications
  assert.equal(
    classifySceneContext({
      personCount: 1,
      primaryPersonBoxNorm: { x: 0.25, y: 0.0, w: 0.4, h: 0.3 },
      faceBoxNorm: null,
      foodCount: 2,
      foodBoxNorm: { x: 0.1, y: 0.45, w: 0.7, h: 0.4 },
      skyRatio: 0,
      skyType: 'none',
      minSkyRatio: 0.06,
      subjectsConfig: config.subjects,
    }),
    'food_with_diner_bg'
  );
  assert.equal(
    classifySceneContext({
      personCount: 1,
      primaryPersonBoxNorm: { x: 0.2, y: 0.1, w: 0.4, h: 0.7 },
      faceBoxNorm: { x: 0.35, y: 0.12, w: 0.1, h: 0.12 },
      foodCount: 1,
      foodBoxNorm: { x: 0.25, y: 0.6, w: 0.3, h: 0.2 },
      skyRatio: 0,
      skyType: 'none',
      minSkyRatio: 0.06,
      subjectsConfig: config.subjects,
    }),
    'person_with_food'
  );
  assert.equal(
    classifySceneContext({
      personCount: 0,
      foodCount: 1,
      foodBoxNorm: { x: 0.2, y: 0.3, w: 0.5, h: 0.4 },
      skyRatio: 0,
      skyType: 'none',
      minSkyRatio: 0.06,
      subjectsConfig: config.subjects,
    }),
    'food_only'
  );
  assert.equal(
    classifySceneContext({ personCount: 2, foodCount: 0, skyRatio: 0, skyType: 'none', minSkyRatio: 0.06, subjectsConfig: config.subjects }),
    'person_group'
  );
  assert.equal(
    classifySceneContext({ personCount: 1, foodCount: 0, skyRatio: 0, skyType: 'none', minSkyRatio: 0.06, subjectsConfig: config.subjects }),
    'person_solo'
  );
  assert.equal(
    classifySceneContext({ personCount: 0, foodCount: 0, skyRatio: 0.4, skyType: 'sunset', minSkyRatio: 0.06, subjectsConfig: config.subjects }),
    'landscape_outdoor'
  );
  assert.equal(
    classifySceneContext({ personCount: 0, foodCount: 0, skyRatio: 0, skyType: 'none', minSkyRatio: 0.06, subjectsConfig: config.subjects }),
    'general'
  );

  // Zero-extra-ms cached food extraction in general/portrait mode
  const det = new SubjectDetector(config);
  det.status = 'ready';
  let scanCalls = 0;
  det.personDetector = {
    detect() {
      scanCalls += 1;
      return {
        detections: [
          { boundingBox: { originX: 90, originY: 10, width: 100, height: 100 }, categories: [{ categoryName: 'person', score: 0.8 }] },
          { boundingBox: { originX: 30, originY: 140, width: 180, height: 150 }, categories: [{ categoryName: 'bowl', score: 0.85 }] },
          { boundingBox: { originX: 220, originY: 150, width: 60, height: 80 }, categories: [{ categoryName: 'bottle', score: 0.7 }] },
        ],
      };
    },
  };
  det.faceDetector = { detect: () => ({ detections: [] }) };
  const res = det.detectWithFaceBox({ width: 320, height: 320 }, 1000, { mode: 'general' });
  assert.equal(scanCalls, 1);
  assert.equal(res.subjects.personCount, 1);
  assert.equal(res.diagnostics.foodCount, 2);
  assert.equal(res.diagnostics.foodSource, 'detector');
  assert.ok(res.diagnostics.foodBoxNorm !== null);
  assert.ok(res.diagnostics.foodBoxes.length >= 1);
});

