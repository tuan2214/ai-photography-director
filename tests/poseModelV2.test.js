import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  sanitizeRawLandmarks,
  deduplicatePosesNms,
  detectClippedAndKneeCut,
  inferFrameScaleV2,
  selectFootRef,
} from '../src/layer2/poseLandmarksV2.js';
import {
  computePoseMetrics,
  computeExtendedPoseMetrics,
  detectCrossedAndSwap,
} from '../src/layer4/poseMetrics.js';
import { SubjectDetector } from '../src/layer2/subjects.js';
import { PerceptionPipeline } from '../src/layer2/perceptionPipeline.js';
import { PoseGuidanceEngine } from '../src/layer4/poseGuidance.js';
import { portraitMode } from '../src/layer4/modes/portrait.js';
import {
  validateUnifiedPoseCatalog,
  validatePerceptionData,
  validatePoseFeedbackState,
} from '../src/contracts/schemas.js';

const config = JSON.parse(fs.readFileSync(new URL('../public/config.json', import.meta.url), 'utf8'));

function makeFullBodyArray(overrides = {}) {
  const arr = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, z: 0, v: 0.01, p: 0.01 }));
  const set = (idx, x, y, v = 0.95, p = 0.95, z = 0) => {
    arr[idx] = { x, y, z, v, p };
  };
  set(0, 0.5, 0.14); // nose
  set(2, 0.52, 0.12); // left_eye
  set(5, 0.48, 0.12); // right_eye
  set(7, 0.55, 0.13); // left_ear
  set(8, 0.45, 0.13); // right_ear
  set(11, 0.60, 0.25); // left_shoulder
  set(12, 0.40, 0.25); // right_shoulder
  set(13, 0.66, 0.37); // left_elbow
  set(14, 0.34, 0.37); // right_elbow
  set(15, 0.62, 0.48); // left_wrist
  set(16, 0.38, 0.48); // right_wrist
  set(23, 0.56, 0.50); // left_hip
  set(24, 0.44, 0.50); // right_hip
  set(25, 0.56, 0.70); // left_knee
  set(26, 0.44, 0.70); // right_knee
  set(27, 0.56, 0.89); // left_ankle
  set(28, 0.44, 0.89); // right_ankle
  set(29, 0.55, 0.91); // left_heel
  set(30, 0.45, 0.91); // right_heel
  set(31, 0.58, 0.93); // left_foot_index
  set(32, 0.42, 0.93); // right_foot_index
  for (const [idx, val] of Object.entries(overrides)) {
    arr[Number(idx)] = val;
  }
  return arr;
}

test('sanitizeRawLandmarks suppresses off-screen hallucination, handles visibility/presence keys, and fails closed on NaN/missing', () => {
  const arr = makeFullBodyArray({
    27: { x: 0.56, y: 1.296, z: 0, v: 0.83, p: 0.01 },
    28: { x: 0.44, y: 0.89, z: 0, visibility: 0.92, presence: 0.9 },
    29: { x: 0.55, y: 0.91, z: 0, v: Number.NaN, p: 0.9 },
    30: { x: 0.45, y: 0.91, z: 0 }, // missing v/p
  });
  const map = sanitizeRawLandmarks(arr, config.subjects);
  assert.equal(map.left_ankle.effectiveVis, 0);
  assert.equal(map.right_ankle.effectiveVis, 0.9);
  assert.equal(map.left_heel.v, 0);
  assert.equal(map.left_heel.effectiveVis, 0);
  assert.equal(map.right_heel.v, 0);
  assert.equal(map.right_heel.p, 0);
  assert.equal(map.right_heel.effectiveVis, 0);
});

test('deduplicatePosesNms collapses self-duplicate, preserves 2 distinct people, and avoids 16:9 false merge / ghost torso', () => {
  const p1 = makeFullBodyArray();
  const dup = makeFullBodyArray({
    11: { x: 0.605, y: 0.252, z: 0, v: 0.9, p: 0.9 },
    12: { x: 0.405, y: 0.252, z: 0, v: 0.9, p: 0.9 },
  });
  const nmsDup = deduplicatePosesNms([p1, dup], config.subjects, { aspectRatio: 9 / 16 });
  assert.equal(nmsDup.personCount, 1);
  assert.equal(nmsDup.suppressed.length, 1);

  // Two distinct people far apart horizontally
  const leftP = makeFullBodyArray();
  const rightP = makeFullBodyArray();
  for (let i = 0; i < 33; i += 1) {
    leftP[i] = { ...leftP[i], x: leftP[i].x - 0.28 };
    rightP[i] = { ...rightP[i], x: rightP[i].x + 0.28 };
  }
  const nmsTwo = deduplicatePosesNms([leftP, rightP], config.subjects, { aspectRatio: 9 / 16 });
  assert.equal(nmsTwo.personCount, 2);

  // Ghost low-visibility torso next to real person stays separate
  const ghostP = makeFullBodyArray();
  for (let i = 0; i < 33; i += 1) {
    ghostP[i] = { ...ghostP[i], x: ghostP[i].x + 0.14, v: 0.05, p: 0.01 };
  }
  const nmsGhost = deduplicatePosesNms([p1, ghostP], config.subjects, { aspectRatio: 16 / 9 });
  assert.equal(nmsGhost.personCount, 1); // ghost fails minValidJoints & upper anchor, never merges into real person
});

test('frameScale exempts legs on upper-body shots, catches kneeCut, and portraitMode honors kneeCutPenalty', () => {
  const halfArr = makeFullBodyArray({
    25: { x: 0.56, y: 0.995, z: 0, v: 0.9, p: 0.9 }, // knee near bottom edge
    26: { x: 0.44, y: 0.995, z: 0, v: 0.9, p: 0.9 },
    27: { x: 0.56, y: 1.25, z: 0, v: 0.85, p: 0.02 }, // hallucinated off-screen ankle
    28: { x: 0.44, y: 1.25, z: 0, v: 0.85, p: 0.02 },
    29: { x: 0.55, y: 1.28, z: 0, v: 0.1, p: 0.01 },
    30: { x: 0.45, y: 1.28, z: 0, v: 0.1, p: 0.01 },
    31: { x: 0.58, y: 1.32, z: 0, v: 0.1, p: 0.01 },
    32: { x: 0.42, y: 1.32, z: 0, v: 0.1, p: 0.01 },
  });
  const halfMap = sanitizeRawLandmarks(halfArr, config.subjects);
  const scale = inferFrameScaleV2({
    landmarks: halfMap,
    boxNorm: { x: 0.3, y: 0.1, w: 0.4, h: 0.6 },
    faceBoxNorm: { x: 0.44, y: 0.1, w: 0.12, h: 0.12 },
    subjectsConfig: config.subjects,
  });
  assert.equal(scale, 'half_body');

  const clipHalf = detectClippedAndKneeCut({ landmarks: halfMap, frameScale: 'half_body', subjectsConfig: config.subjects });
  assert.equal(clipHalf.clippedJoints.includes('left_ankle'), false);
  assert.equal(clipHalf.clippedJoints.includes('left_knee'), false);

  const clipFull = detectClippedAndKneeCut({ landmarks: halfMap, frameScale: 'full_body', subjectsConfig: config.subjects });
  assert.ok(clipFull.kneeCutJoints.length >= 1);

  const factorsHalf = portraitMode.evaluateFactors({
    perception: {
      geometry: { horizonDeg: 0 },
      lighting: { frameMeanLuma: 130, overexposedPct: 0, underexposedPct: 0, backlitDiff: 0, isFaceBlownOut: false },
      subjects: { personCount: 1, primaryBoxNorm: { x: 0.25, y: 0.1, w: 0.4, h: 0.6 }, frameScale: 'half_body', clippedJoints: ['left_ankle', 'right_knee'], faceIssues: [] },
    },
    config,
  });
  assert.equal(factorsHalf.jointCut, 1);

  const factorsKnee = portraitMode.evaluateFactors({
    perception: {
      geometry: { horizonDeg: 0 },
      lighting: { frameMeanLuma: 130, overexposedPct: 0, underexposedPct: 0, backlitDiff: 0, isFaceBlownOut: false },
      subjects: { personCount: 1, primaryBoxNorm: { x: 0.25, y: 0.1, w: 0.4, h: 0.7 }, frameScale: 'full_body', clippedJoints: [], kneeCutJoints: ['left_knee'], faceIssues: [] },
    },
    config,
  });
  assert.ok(factorsKnee.jointCut < 1);
});

test('selectFootRef filtered_foot_priority ranks by effectiveVis and knee_height_diff avg_thigh_length is scale invariant', () => {
  const arr = makeFullBodyArray({
    27: { x: 0.56, y: 0.89, z: 0, v: 0.96, p: 0.95 }, // ankle eff=0.95
    31: { x: 0.58, y: 0.93, z: 0, v: 0.95, p: 0.55 }, // foot_index eff=0.55 (< ankle - margin)
    29: { x: 0.55, y: 0.91, z: 0, v: 0.92, p: 0.50 }, // heel eff=0.50
  });
  const map = sanitizeRawLandmarks(arr, config.subjects);
  const picked = selectFootRef(map, 'left', config.pose.footRef);
  assert.equal(picked.joint, 'left_ankle');

  const arrFootWins = makeFullBodyArray({
    27: { x: 0.56, y: 0.89, z: 0, v: 0.9, p: 0.9 },
    29: { x: 0.55, y: 0.91, z: 0, v: 0.2, p: 0.2 },
    31: { x: 0.58, y: 0.93, z: 0, v: 0.88, p: 0.88 }, // within margin 0.12 -> preferred foot_index wins
  });
  const pickedFoot = selectFootRef(sanitizeRawLandmarks(arrFootWins, config.subjects), 'left', config.pose.footRef);
  assert.equal(pickedFoot.joint, 'left_foot_index');

  const raisedBase = makeFullBodyArray({ 25: { x: 0.56, y: 0.52, z: 0, v: 0.95, p: 0.95 } });
  const raisedScaled = raisedBase.map((pt) => ({ ...pt, x: 0.5 + (pt.x - 0.5) * 0.6, y: 0.5 + (pt.y - 0.5) * 0.6 }));
  const m1 = computeExtendedPoseMetrics(sanitizeRawLandmarks(raisedBase, config.subjects), { aspectRatio: 9 / 16, subjectsConfig: config.subjects, poseConfig: config.pose });
  const m2 = computeExtendedPoseMetrics(sanitizeRawLandmarks(raisedScaled, config.subjects), { aspectRatio: 9 / 16, subjectsConfig: config.subjects, poseConfig: config.pose });
  assert.ok(Math.abs(m1.kneeHeightDiff - m2.kneeHeightDiff) < 1e-4);
});

test('PoseGuidanceEngine supports rules[], fallbackRule, occlusionAllowed: false, enableBehindHeadHeuristic: true, and landmarksMirrored', () => {
  const behindHeadPose = {
    id: 'test_occ_pose',
    svgFile: '/assets/poses/test_occ_pose.svg',
    viewBox: '0 0 1000 1000',
    compatible: { cameraMode: ['rear', 'front_tripod'], frameScale: ['full_body', 'half_body'], cameraAngleGroup: ['eye'], postureBase: ['standing'] },
    scaleAxis: 'shoulder_width',
    anchorNorm: { x: 0.5, y: 0.4 },
    occlusionAllowed: true,
    occludedJoints: ['left_wrist'],
    segments: [
      {
        id: 'seg-left-arm',
        priority: 1,
        rule: 'left_elbow_angle',
        range: [40, 80],
        fallbackRule: 'left_upper_arm_angle',
        fallbackRange: [0, 180],
        occludedJoints: ['left_wrist'],
      },
      {
        id: 'seg-legs',
        priority: 2,
        legModel: 'hip_knee_foot_ref',
        rules: [
          { rule: 'left_thigh_angle', range: [0, 30] },
          { rule: 'knee_height_diff', range: [0, 0.25] },
        ],
      },
    ],
  };

  // Occluded left wrist -> fallbackRule activates cleanly
  const occArr = makeFullBodyArray({ 15: { x: 0.52, y: 0.14, z: 0, v: 0.1, p: 0.1 } });
  const occMap = sanitizeRawLandmarks(occArr, config.subjects);
  const engine = new PoseGuidanceEngine({ config, posesConfig: [behindHeadPose] });
  const fb = engine.update({
    perception: { subjects: { personCount: 1, primaryBoxNorm: { x: 0.3, y: 0.1, w: 0.4, h: 0.8 }, frameScale: 'full_body', postureBase: 'standing', avgVisibility: 0.9, landmarks2D: {} } },
    rawLandmarks: occMap,
    frameMeta: { cameraFacing: 'rear', isMirrored: false, cameraResetSeq: 0, analysisSize: { width: 90, height: 160 }, imu: { cameraAngleGroup: 'eye' } },
    enabled: true,
  });
  assert.equal(validatePoseFeedbackState(fb).valid, true);
  assert.equal(fb.segmentRenderStates['seg-left-arm'], 'fallback');
  assert.ok(fb.fallbackUsedSegments.includes('seg-left-arm'));
  assert.equal(fb.isPoseLocked, true);

  // occlusionAllowed: false strictly blocks fallbackRule bypass
  const blockedEngine = new PoseGuidanceEngine({ config, posesConfig: [{ ...behindHeadPose, occlusionAllowed: false }] });
  const blockedFb = blockedEngine.update({
    perception: { subjects: { personCount: 1, primaryBoxNorm: { x: 0.3, y: 0.1, w: 0.4, h: 0.8 }, frameScale: 'full_body', postureBase: 'standing', avgVisibility: 0.9, landmarks2D: {} } },
    rawLandmarks: occMap,
    frameMeta: { cameraFacing: 'rear', isMirrored: false, cameraResetSeq: 0, analysisSize: { width: 90, height: 160 }, imu: { cameraAngleGroup: 'eye' } },
    enabled: true,
  });
  assert.equal(blockedFb.fallbackUsedSegments.length, 0);
  assert.equal(blockedFb.isPoseLocked, false);

  // enableBehindHeadHeuristic: true must not throw ReferenceError
  const cfgHeur = structuredClone(config);
  cfgHeur.pose.occlusion.enableBehindHeadHeuristic = true;
  const heurEngine = new PoseGuidanceEngine({ config: cfgHeur, posesConfig: [behindHeadPose] });
  const heurFb = heurEngine.update({
    perception: { subjects: { personCount: 1, primaryBoxNorm: { x: 0.3, y: 0.1, w: 0.4, h: 0.8 }, frameScale: 'full_body', postureBase: 'standing', avgVisibility: 0.9, landmarks2D: {} } },
    rawLandmarks: occMap,
    frameMeta: { cameraFacing: 'rear', isMirrored: false, cameraResetSeq: 0, analysisSize: { width: 90, height: 160 }, imu: { cameraAngleGroup: 'eye' } },
    enabled: true,
  });
  assert.equal(validatePoseFeedbackState(heurFb).valid, true);

  // landmarksMirrored: true flips x -> 1 - x before signed metrics
  const tiltedArr = makeFullBodyArray({ 2: { x: 0.52, y: 0.14, z: 0, v: 0.95, p: 0.95 }, 5: { x: 0.48, y: 0.12, z: 0, v: 0.95, p: 0.95 } });
  const tiltedMap = sanitizeRawLandmarks(tiltedArr, config.subjects);
  const mirMap = Object.fromEntries(Object.entries(tiltedMap).map(([k, v]) => [k, { ...v, x: 1 - v.x }]));
  const mOrig = computeExtendedPoseMetrics(tiltedMap, { aspectRatio: 9 / 16, mirrorX: false, subjectsConfig: config.subjects, poseConfig: config.pose });
  const mMir = computeExtendedPoseMetrics(mirMap, { aspectRatio: 9 / 16, mirrorX: true, subjectsConfig: config.subjects, poseConfig: config.pose });
  assert.ok(Math.abs(mOrig.headTiltDeg - mMir.headTiltDeg) < 1e-6);
});

test('chinPitchRatio is aspect invariant, detectCrossedAndSwap resets cleanly, and missing enum configs throw TypeError', () => {
  const makePhysPose = (ar) => {
    const dx = 0.08 / ar;
    return sanitizeRawLandmarks(
      makeFullBodyArray({
        0: { x: 0.5, y: 0.19, z: 0, v: 0.95, p: 0.95 },
        7: { x: 0.5 + dx * 0.5, y: 0.13, z: 0, v: 0.95, p: 0.95 },
        8: { x: 0.5 - dx * 0.5, y: 0.13, z: 0, v: 0.95, p: 0.95 },
        11: { x: 0.5 + dx, y: 0.25, z: 0, v: 0.95, p: 0.95 },
        12: { x: 0.5 - dx, y: 0.25, z: 0, v: 0.95, p: 0.95 },
      }),
      config.subjects
    );
  };
  const lm = makePhysPose(9 / 16);
  const rPort = computePoseMetrics(lm, { aspectRatio: 9 / 16, poseConfig: config.pose });
  const rLand = computePoseMetrics(makePhysPose(16 / 9), { aspectRatio: 16 / 9, poseConfig: config.pose });
  assert.ok(Math.abs(rPort.chinPitchRatio - rLand.chinPitchRatio) < 1e-6);

  // shin_tangle & swapResetJumpMax reset tracking
  const emptyCross = detectCrossedAndSwap({
    landmarks: {},
    prevState: { persistCrossed: 4 },
    aspectRatio: 9 / 16,
    swapConfig: config.pose.legCrossing,
    subjectsConfig: config.subjects,
  });
  assert.equal(emptyCross.status, 'insufficient_data');
  assert.equal(emptyCross.nextState.persistCrossed, 0);

  // Missing required policy keys throw TypeError
  const noVis = structuredClone(config.subjects);
  delete noVis.visibilityMode;
  assert.throws(() => sanitizeRawLandmarks(makeFullBodyArray(), noVis), TypeError);

  const noFoot = structuredClone(config.pose.footRef);
  delete noFoot.policy;
  assert.throws(() => selectFootRef(lm, 'left', noFoot), TypeError);

  const noNorm = structuredClone(config.pose);
  delete noNorm.kneeHeightDiff.normMethod;
  assert.throws(() => computeExtendedPoseMetrics(lm, { aspectRatio: 1, subjectsConfig: config.subjects, poseConfig: noNorm }), TypeError);
});

test('validateUnifiedPoseCatalog validates rules[] poses and rejects malformed shapes', () => {
  const goodPose = {
    id: 'good_rules_pose',
    svgFile: '/assets/poses/good_rules_pose.svg',
    viewBox: '0 0 1000 1000',
    compatible: { cameraMode: ['rear'], frameScale: ['full_body'], cameraAngleGroup: ['eye'], postureBase: ['standing'] },
    scaleAxis: 'body_height',
    anchorNorm: { x: 0.5, y: 0.5 },
    segments: [
      { id: 'seg-legs', priority: 1, legModel: 'hip_knee_foot_ref', rules: [{ rule: 'knee_height_diff', range: [0, 0.2] }] },
    ],
  };
  assert.equal(validateUnifiedPoseCatalog({ poses: [goodPose] }).valid, true);
  assert.equal(validateUnifiedPoseCatalog({ poses: [{ ...goodPose, viewBox: '0 0 500 500' }] }).valid, false);
  assert.equal(validateUnifiedPoseCatalog({ poses: [{ ...goodPose, segments: [] }] }).valid, false);
  assert.equal(validateUnifiedPoseCatalog({ poses: [goodPose, goodPose] }).valid, false);
  assert.equal(validateUnifiedPoseCatalog({ poses: [{ ...goodPose, occludedJoints: ['fake_joint'] }] }).valid, false);
  assert.equal(
    validateUnifiedPoseCatalog({
      poses: [{ ...goodPose, segments: [{ id: 'seg-legs', priority: 1, rule: 'nonexistent_rule', range: [0, 1] }] }],
    }).valid,
    false
  );
});

test('SubjectDetector + PerceptionPipeline preserve poseConfig and forward M4 rawLandmarks without fallback', () => {
  const mpPose = makeFullBodyArray({
    15: { x: 0.56, y: 0.16, z: 0, v: 0.10, p: 0.08 }, // occluded left_wrist
    25: { x: 0.56, y: 1.08, z: 0, v: 0.04, p: 0.03 }, // out-of-frame left_knee
    26: { x: 0.44, y: 1.08, z: 0, v: 0.04, p: 0.03 }, // out-of-frame right_knee
    27: { x: 0.56, y: 1.25, z: 0, v: 0.02, p: 0.02 },
    28: { x: 0.44, y: 1.25, z: 0, v: 0.02, p: 0.02 },
    29: { x: 0.56, y: 1.28, z: 0, v: 0.02, p: 0.02 },
    30: { x: 0.44, y: 1.28, z: 0, v: 0.02, p: 0.02 },
    31: { x: 0.56, y: 1.30, z: 0, v: 0.02, p: 0.02 },
    32: { x: 0.44, y: 1.30, z: 0, v: 0.02, p: 0.02 },
  }).map((pt) => ({ x: pt.x, y: pt.y, z: pt.z, visibility: pt.v, presence: pt.p }));

  const detector = new SubjectDetector(config);
  assert.ok(detector.poseConfig && detector.poseConfig.footRef, 'SubjectDetector must retain config.pose');
  detector.status = 'ready';
  detector.personDetector = {
    detect: () => ({
      detections: [
        { categories: [{ categoryName: 'person', score: 0.92 }], boundingBox: { originX: 90, originY: 40, width: 280, height: 420 } },
      ],
    }),
  };
  detector.faceDetector = {
    detect: () => ({
      detections: [{ categories: [{ score: 0.9 }], boundingBox: { originX: 180, originY: 60, width: 90, height: 110 } }],
    }),
  };
  detector.poseLandmarker = { detectForVideo: () => ({ landmarks: [mpPose] }) };
  detector.faceLandmarker = { detectForVideo: () => ({ faceLandmarks: [], faceBlendshapes: [] }) };

  const pipeline = new PerceptionPipeline({ config, subjectDetector: detector });
  const img = { width: 160, height: 90, data: new Uint8ClampedArray(160 * 90 * 4).fill(210) };

  let diag = null;
  let perception = null;
  for (let i = 1; i <= 3; i += 1) {
    perception = pipeline.analyze({
      frameMeta: {
        timestampMs: 1700000000000 + i * 500,
        cameraResetSeq: 0,
        cameraFacing: 'front',
        isMirrored: true,
        analysisSize: { width: 540, height: 720 },
        imu: { rollDeg: 0, pitchDeg: 5, cameraAngleGroup: 'eye', shakeScore: 0.05 },
      },
      imageData: img,
      imageSource: { width: 480, height: 640 },
      mode: 'portrait',
      hasImu: true,
    });
    diag = pipeline.getLastDiagnostics();
    assert.equal(detector.getStatus(), 'ready', `Unexpected fallback: ${detector.getError()}`);
    assert.equal(detector.getError(), null);
    assert.equal(validatePerceptionData(perception).valid, true);
  }

  assert.equal(perception.subjects.personCount, 1);
  assert.ok(diag && diag.rawLandmarks && diag.rawLandmarks.left_shoulder, 'buildDiag must forward rawLandmarks');
  assert.equal(pipeline.getLastSceneDiagnostics().skyRatio, 0, 'Indoor white ceiling must not be labeled sky');
});

test('SubjectDetector isolates FaceLandmarker/PoseLandmarker WASM Aborted() errors and uses relative video timestamps', async () => {
  const mpPose = makeFullBodyArray().map((pt) => ({
    x: pt.x,
    y: pt.y,
    z: pt.z,
    visibility: pt.v,
    presence: pt.p,
  }));
  const seenPoseTs = [];
  const detector = new SubjectDetector(config);
  detector.status = 'ready';
  detector._poseDelegate = 'GPU';
  detector._fileset = {};
  let cpuRecreated = false;
  detector._vision = {
    PoseLandmarker: {
      createFromOptions: async (_fs, opts) => {
        if (opts?.baseOptions?.delegate === 'CPU') cpuRecreated = true;
        return {
          detectForVideo: (_src, ts) => {
            seenPoseTs.push(ts);
            return { landmarks: [mpPose] };
          },
          close() {},
        };
      },
    },
  };
  detector.personDetector = {
    detect: () => ({
      detections: [
        { categories: [{ categoryName: 'person', score: 0.92 }], boundingBox: { originX: 80, originY: 40, width: 280, height: 420 } },
      ],
    }),
  };
  detector.faceDetector = {
    detect: () => ({
      detections: [{ categories: [{ score: 0.9 }], boundingBox: { originX: 160, originY: 80, width: 140, height: 220 } }],
    }),
  };
  let poseCalls = 0;
  detector.poseLandmarker = {
    detectForVideo: (_src, ts) => {
      seenPoseTs.push(ts);
      poseCalls += 1;
      if (poseCalls === 2) throw new Error('Aborted(). Build with -sASSERTIONS for more info.');
      return { landmarks: [mpPose] };
    },
    close() {},
  };
  detector.faceLandmarker = {
    detectForVideo: () => {
      throw new Error('Aborted(). Build with -sASSERTIONS for more info.');
    },
    close() {},
  };

  const src = { width: 480, height: 640 };
  const t0 = 1798539762000;
  // Tick 1: Stage A scan
  const r1 = detector.detectWithFaceBox(src, t0, { mode: 'portrait' });
  assert.equal(r1.subjects.personCount, 1);
  // Tick 2: Stage B pose (succeeds, gets relative ts >= 1 and < 10000)
  const r2 = detector.detectWithFaceBox(src, t0 + 200, { mode: 'portrait' });
  assert.equal(r2.subjects.personCount, 1);
  assert.ok(seenPoseTs[0] >= 1 && seenPoseTs[0] < 10000, `expected small relative ts, got ${seenPoseTs[0]}`);
  // Tick 3: Stage C face_mesh throws Aborted() -> must NOT kill personDetector or status
  const r3 = detector.detectWithFaceBox(src, t0 + 400, { mode: 'portrait' });
  assert.equal(detector.getStatus(), 'ready');
  assert.equal(detector.faceLandmarker, null);
  assert.equal(r3.subjects.personCount, 1);
  // Tick 4: Stage B pose throws Aborted() on GPU -> must keep status ready & recreate CPU pose
  const r4 = detector.detectWithFaceBox(src, t0 + 500, { mode: 'portrait' });
  assert.equal(detector.getStatus(), 'ready');
  assert.equal(r4.subjects.personCount, 1);
  await new Promise((res) => setTimeout(res, 10));
  assert.equal(cpuRecreated, true);
  assert.ok(detector.poseLandmarker !== null);
  assert.equal(detector._poseDelegate, 'CPU');
  // Tick 5: Recovered CPU pose runs cleanly (after next scan at t0 + 700 -> pose at t0 + 950)
  detector.detectWithFaceBox(src, t0 + 700, { mode: 'portrait' });
  const r5 = detector.detectWithFaceBox(src, t0 + 950, { mode: 'portrait' });
  assert.equal(detector.getStatus(), 'ready');
  assert.equal(r5.subjects.personCount, 1);
});


