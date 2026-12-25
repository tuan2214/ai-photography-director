/**
 * Layer 2 — 2D Subject detection & pure geometric inference.
 *
 * Pure 2D helper functions run in Node.js with zero WASM / zero browser dependencies.
 * `SubjectDetector` dynamically imports `@mediapipe/tasks-vision` ONLY inside `load()`,
 * with GPU -> CPU retry and graceful offline / Safari WebGL fallback.
 *
 * Never computes advice, scores, 3D depth, chair/table detection, or smile/expression judgments.
 */

/** Canonical MediaPipe Pose 33 landmark names (verified against @mediapipe/tasks-vision@1.5.0). */
export const POSE_LANDMARK_NAMES = Object.freeze([
  'nose',
  'left_eye_inner',
  'left_eye',
  'left_eye_outer',
  'right_eye_inner',
  'right_eye',
  'right_eye_outer',
  'left_ear',
  'right_ear',
  'mouth_left',
  'mouth_right',
  'left_shoulder',
  'right_shoulder',
  'left_elbow',
  'right_elbow',
  'left_wrist',
  'right_wrist',
  'left_pinky',
  'right_pinky',
  'left_index',
  'right_index',
  'left_thumb',
  'right_thumb',
  'left_hip',
  'right_hip',
  'left_knee',
  'right_knee',
  'left_ankle',
  'right_ankle',
  'left_heel',
  'right_heel',
  'left_foot_index',
  'right_foot_index',
]);

/** Verified MediaPipe FaceLandmarker 1.5.0 eye contour indices for EAR calculation. */
export const LEFT_EYE_INDICES = Object.freeze({
  inner: 362,
  outer: 263,
  upper1: 386,
  lower1: 374,
  upper2: 385,
  lower2: 380,
});

export const RIGHT_EYE_INDICES = Object.freeze({
  outer: 33,
  inner: 133,
  upper1: 159,
  lower1: 145,
  upper2: 160,
  lower2: 144,
});

const FACE_POSE_KEYS = Object.freeze([
  'nose',
  'left_eye_inner',
  'left_eye',
  'left_eye_outer',
  'right_eye_inner',
  'right_eye',
  'right_eye_outer',
  'left_ear',
  'right_ear',
  'mouth_left',
  'mouth_right',
]);

const FACE_OCCLUSION_KEYS = Object.freeze([
  'nose',
  'left_eye',
  'right_eye',
  'mouth_left',
  'mouth_right',
]);

const CLIP_CHECK_JOINTS = Object.freeze([
  'nose',
  'left_shoulder',
  'right_shoulder',
  'left_elbow',
  'right_elbow',
  'left_wrist',
  'right_wrist',
  'left_hip',
  'right_hip',
  'left_knee',
  'right_knee',
  'left_ankle',
  'right_ankle',
]);

const JOINT_PARENTS = Object.freeze({
  left_elbow: 'left_shoulder',
  right_elbow: 'right_shoulder',
  left_wrist: 'left_elbow',
  right_wrist: 'right_elbow',
  left_hip: 'left_shoulder',
  right_hip: 'right_shoulder',
  left_knee: 'left_hip',
  right_knee: 'right_hip',
  left_ankle: 'left_knee',
  right_ankle: 'right_knee',
});

const FACE_MESH_NOSE_TIP = 1;
const FACE_MESH_LEFT_CHEEK = 234;
const FACE_MESH_RIGHT_CHEEK = 454;

/**
 * Clamp value to [min, max].
 * @param {number} value
 * @param {number} min
 * @param {number} max
 * @returns {number}
 */
function clamp(value, min, max) {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

/**
 * Euclidean 2D distance between two landmarks.
 * @param {{ x: number, y: number }} a
 * @param {{ x: number, y: number }} b
 * @returns {number}
 */
function dist2D(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/**
 * Create an empty Schema 14.3 `subjects` payload.
 */
function createEmptySubjects() {
  return {
    personCount: 0,
    primaryBoxNorm: null,
    frameScale: null,
    postureBase: null,
    clippedJoints: [],
    faceIssues: [],
    avgVisibility: 0,
    landmarks2D: {},
  };
}

/**
 * Map MediaPipe 33 pose landmarks array to named normalized `{ x, y, v }` dictionary clamped to [0, 1].
 *
 * @param {Array<{ x: number, y: number, visibility?: number, presence?: number }> | null} poseLandmarks
 * @returns {Record<string, { x: number, y: number, v: number }>}
 */
export function normalizeLandmarksMap(poseLandmarks) {
  if (!Array.isArray(poseLandmarks) || poseLandmarks.length === 0) {
    return {};
  }

  /** @type {Record<string, { x: number, y: number, v: number }>} */
  const map = {};
  const limit = Math.min(poseLandmarks.length, POSE_LANDMARK_NAMES.length);

  for (let i = 0; i < limit; i += 1) {
    const lm = poseLandmarks[i];
    if (!lm || !Number.isFinite(lm.x) || !Number.isFinite(lm.y)) continue;
    const rawVis = Number.isFinite(lm.visibility)
      ? lm.visibility
      : Number.isFinite(lm.presence)
        ? lm.presence
        : 1;
    map[POSE_LANDMARK_NAMES[i]] = {
      x: clamp(lm.x, 0, 1),
      y: clamp(lm.y, 0, 1),
      v: clamp(rawVis, 0, 1),
    };
  }

  return map;
}

/**
 * Compute bounding box over landmarks meeting `minVisibility`.
 *
 * @param {Record<string, { x: number, y: number, v: number }>} landmarks2D
 * @param {number} minVisibility
 * @returns {{ x: number, y: number, w: number, h: number } | null}
 */
export function computePrimaryBox(landmarks2D, minVisibility = 0) {
  if (!landmarks2D || typeof landmarks2D !== 'object') return null;

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let count = 0;

  for (const pt of Object.values(landmarks2D)) {
    if (!pt || !Number.isFinite(pt.x) || !Number.isFinite(pt.y)) continue;
    if ((pt.v ?? 0) < minVisibility) continue;
    if (pt.x < minX) minX = pt.x;
    if (pt.x > maxX) maxX = pt.x;
    if (pt.y < minY) minY = pt.y;
    if (pt.y > maxY) maxY = pt.y;
    count += 1;
  }

  if (count === 0) return null;

  const x = clamp(minX, 0, 1);
  const y = clamp(minY, 0, 1);
  const x2 = clamp(maxX, x, 1);
  const y2 = clamp(maxY, y, 1);
  return { x, y, w: x2 - x, h: y2 - y };
}

/**
 * Compute normalized face bounding box from FaceLandmarker landmarks array,
 * falling back to head pose landmarks when full face mesh is unavailable.
 *
 * @param {Array<{ x: number, y: number }> | Record<string, { x: number, y: number, v?: number }> | null} faceLandmarksOrPose
 * @param {{ faceBoxFallbackHeightRatio?: number, faceBoxFallbackPadXRatio?: number, faceBoxFallbackPadYRatio?: number }} [subjectsConfig]
 * @returns {{ x: number, y: number, w: number, h: number } | null}
 */
export function computeFaceBox(faceLandmarksOrPose, subjectsConfig) {
  if (!faceLandmarksOrPose) return null;

  if (Array.isArray(faceLandmarksOrPose)) {
    if (faceLandmarksOrPose.length === 0) return null;
    const isPoseArray = faceLandmarksOrPose.length <= POSE_LANDMARK_NAMES.length;
    const limit = isPoseArray ? Math.min(11, faceLandmarksOrPose.length) : faceLandmarksOrPose.length;

    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let count = 0;

    for (let i = 0; i < limit; i += 1) {
      const lm = faceLandmarksOrPose[i];
      if (!lm || !Number.isFinite(lm.x) || !Number.isFinite(lm.y)) continue;
      if (lm.x < minX) minX = lm.x;
      if (lm.x > maxX) maxX = lm.x;
      if (lm.y < minY) minY = lm.y;
      if (lm.y > maxY) maxY = lm.y;
      count += 1;
    }

    if (count === 0) return null;

    if (isPoseArray) {
      if (!subjectsConfig || typeof subjectsConfig !== 'object') {
        throw new TypeError('subjectsConfig is required for pose-based face box fallback');
      }
      const spanW = Math.max(maxX - minX, 0);
      const spanH = Math.max(maxY - minY, spanW * subjectsConfig.faceBoxFallbackHeightRatio);
      minX -= spanW * subjectsConfig.faceBoxFallbackPadXRatio;
      maxX += spanW * subjectsConfig.faceBoxFallbackPadXRatio;
      minY -= spanH * subjectsConfig.faceBoxFallbackPadYRatio;
      maxY += spanH * subjectsConfig.faceBoxFallbackPadYRatio;
    }

    const x = clamp(minX, 0, 1);
    const y = clamp(minY, 0, 1);
    const x2 = clamp(maxX, x, 1);
    const y2 = clamp(maxY, y, 1);
    const w = x2 - x;
    const h = y2 - y;
    return w > 0 && h > 0 ? { x, y, w, h } : null;
  }

  if (typeof faceLandmarksOrPose === 'object') {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let count = 0;

    for (const key of FACE_POSE_KEYS) {
      const pt = faceLandmarksOrPose[key];
      if (!pt || !Number.isFinite(pt.x) || !Number.isFinite(pt.y)) continue;
      if (pt.x < minX) minX = pt.x;
      if (pt.x > maxX) maxX = pt.x;
      if (pt.y < minY) minY = pt.y;
      if (pt.y > maxY) maxY = pt.y;
      count += 1;
    }

    if (count === 0) return null;
    if (!subjectsConfig || typeof subjectsConfig !== 'object') {
      throw new TypeError('subjectsConfig is required for pose-based face box fallback');
    }
    const spanW = Math.max(maxX - minX, 0);
    const spanH = Math.max(maxY - minY, spanW * subjectsConfig.faceBoxFallbackHeightRatio);
    const x = clamp(minX - spanW * subjectsConfig.faceBoxFallbackPadXRatio, 0, 1);
    const y = clamp(minY - spanH * subjectsConfig.faceBoxFallbackPadYRatio, 0, 1);
    const x2 = clamp(maxX + spanW * subjectsConfig.faceBoxFallbackPadXRatio, x, 1);
    const y2 = clamp(maxY + spanH * subjectsConfig.faceBoxFallbackPadYRatio, y, 1);
    const w = x2 - x;
    const h = y2 - y;
    return w > 0 && h > 0 ? { x, y, w, h } : null;
  }

  return null;
}

/**
 * Compute mean landmark visibility across all entries in `landmarks2D`.
 *
 * @param {Record<string, { v?: number }>} landmarks2D
 * @returns {number} Value in [0, 1]
 */
export function computeAvgVisibility(landmarks2D) {
  if (!landmarks2D || typeof landmarks2D !== 'object') return 0;
  const pts = Object.values(landmarks2D);
  if (pts.length === 0) return 0;

  let sum = 0;
  let count = 0;
  for (const pt of pts) {
    if (!pt || !Number.isFinite(pt.v)) continue;
    sum += clamp(pt.v, 0, 1);
    count += 1;
  }
  return count > 0 ? clamp(sum / count, 0, 1) : 0;
}

/**
 * Detect structural joints clipped outside `[edgeClipMargin, 1 - edgeClipMargin]`.
 * Checks low-visibility limb endpoints only when their parent joint is visible.
 *
 * @param {{ landmarks2D: Record<string, { x: number, y: number, v: number }>, subjectsConfig: Record<string, number> }} params
 * @returns {string[]}
 */
export function detectClippedJoints({ landmarks2D, subjectsConfig }) {
  if (!subjectsConfig || typeof subjectsConfig !== 'object') {
    throw new TypeError('subjectsConfig is required');
  }
  if (!landmarks2D || typeof landmarks2D !== 'object') return [];

  const minVis = subjectsConfig.minJointVisibility;
  const margin = subjectsConfig.edgeClipMargin;
  const clipped = [];

  for (const name of CLIP_CHECK_JOINTS) {
    const pt = landmarks2D[name];
    if (!pt || !Number.isFinite(pt.x) || !Number.isFinite(pt.y)) continue;

    const parentName = JOINT_PARENTS[name];
    const parentVis = parentName && landmarks2D[parentName] ? landmarks2D[parentName].v : 0;
    const isExpectedInFrame = pt.v >= minVis || parentVis >= minVis;
    if (!isExpectedInFrame) continue;

    const nearEdge = pt.x <= margin || pt.x >= 1 - margin || pt.y <= margin || pt.y >= 1 - margin;
    if (nearEdge) {
      clipped.push(name);
    }
  }

  return clipped;
}

/**
 * Infer 2D frame scale from primary body box, face box, and clipped leg joints.
 *
 * @param {{
 *   boxNorm: { x: number, y: number, w: number, h: number } | null,
 *   faceBoxNorm?: { x: number, y: number, w: number, h: number } | null,
 *   clippedJoints?: string[],
 *   subjectsConfig: Record<string, number>
 * }} params
 * @returns {'full_body' | 'half_body' | 'close_up' | null}
 */
export function inferFrameScale({ boxNorm = null, faceBoxNorm = null, clippedJoints = [], subjectsConfig }) {
  if (!subjectsConfig || typeof subjectsConfig !== 'object') {
    throw new TypeError('subjectsConfig is required');
  }
  if (!boxNorm && !faceBoxNorm) return null;

  if (faceBoxNorm && Number.isFinite(faceBoxNorm.h) && faceBoxNorm.h >= subjectsConfig.closeUpFaceHeightMin) {
    return 'close_up';
  }

  const lowerClipped =
    clippedJoints.includes('left_knee') ||
    clippedJoints.includes('right_knee') ||
    clippedJoints.includes('left_ankle') ||
    clippedJoints.includes('right_ankle');

  if (boxNorm && Number.isFinite(boxNorm.h) && boxNorm.h >= subjectsConfig.fullBodyHeightMin && !lowerClipped) {
    return 'full_body';
  }

  return 'half_body';
}

/**
 * Infer 2D posture base strictly from shoulder-hip-knee vertical ratios.
 * No 3D depth estimation, no chair/table detection.
 *
 * @param {{ landmarks2D: Record<string, { x: number, y: number, v: number }>, subjectsConfig: Record<string, number> }} params
 * @returns {'standing' | 'sitting' | null}
 */
export function inferPostureBase({ landmarks2D, subjectsConfig }) {
  if (!subjectsConfig || typeof subjectsConfig !== 'object') {
    throw new TypeError('subjectsConfig is required');
  }
  if (!landmarks2D || typeof landmarks2D !== 'object') return null;

  const minVis = subjectsConfig.minJointVisibility;

  const avgVisibleY = (names) => {
    let sum = 0;
    let count = 0;
    for (const n of names) {
      const pt = landmarks2D[n];
      if (pt && Number.isFinite(pt.y) && pt.v >= minVis) {
        sum += pt.y;
        count += 1;
      }
    }
    return count > 0 ? sum / count : null;
  };

  const shoulderY = avgVisibleY(['left_shoulder', 'right_shoulder']);
  const hipY = avgVisibleY(['left_hip', 'right_hip']);
  const kneeY = avgVisibleY(['left_knee', 'right_knee']);

  if (shoulderY === null || hipY === null || kneeY === null) {
    return null;
  }

  const torsoDy = Math.abs(hipY - shoulderY);
  const hipKneeDy = Math.abs(kneeY - hipY);

  if (hipKneeDy <= subjectsConfig.sittingHipKneeDyMax) {
    return 'sitting';
  }
  if (hipKneeDy < 1e-4 || torsoDy / hipKneeDy >= subjectsConfig.sittingTorsoKneeRatioMin) {
    return 'sitting';
  }
  return 'standing';
}

/**
 * Compute Eye Aspect Ratio (EAR) using verified MediaPipe FaceLandmarker eye indices.
 * @param {Array<{ x: number, y: number }>} faceLandmarks
 * @param {{ inner: number, outer: number, upper1: number, lower1: number, upper2: number, lower2: number }} idx
 * @returns {number | null}
 */
function computeEyeAspectRatio(faceLandmarks, idx) {
  const pOuter = faceLandmarks[idx.outer];
  const pInner = faceLandmarks[idx.inner];
  const pU1 = faceLandmarks[idx.upper1];
  const pL1 = faceLandmarks[idx.lower1];
  const pU2 = faceLandmarks[idx.upper2];
  const pL2 = faceLandmarks[idx.lower2];
  if (!pOuter || !pInner || !pU1 || !pL1 || !pU2 || !pL2) return null;

  const horiz = dist2D(pOuter, pInner);
  if (horiz < 1e-5) return null;

  const vert = (dist2D(pU1, pL1) + dist2D(pU2, pL2)) / 2;
  return vert / horiz;
}

/**
 * Extract a blendshape score by categoryName from MediaPipe FaceLandmarker blendshapes.
 * @param {Array<{ categoryName: string, score: number }> | { categories?: Array<{ categoryName: string, score: number }> } | null} faceBlendshapes
 * @param {string} name
 * @returns {number | null}
 */
function getBlendshapeScore(faceBlendshapes, name) {
  const list = Array.isArray(faceBlendshapes)
    ? faceBlendshapes
    : Array.isArray(faceBlendshapes?.categories)
      ? faceBlendshapes.categories
      : null;
  if (!list) return null;

  for (const item of list) {
    if (item && item.categoryName === name && Number.isFinite(item.score)) {
      return item.score;
    }
  }
  return null;
}

/**
 * Detect objective face issues ONLY: `eyes_closed`, `head_turned`, `face_occluded`.
 * Never scores smiles, mood, or facial expressions.
 *
 * @param {{
 *   faceLandmarks?: Array<{ x: number, y: number, visibility?: number }> | null,
 *   faceBlendshapes?: Array<{ categoryName: string, score: number }> | { categories?: Array<{ categoryName: string, score: number }> } | null,
 *   poseLandmarks2D?: Record<string, { x: number, y: number, v: number }> | null,
 *   subjectsConfig: Record<string, number>
 * }} params
 * @returns {string[]}
 */
export function detectObjectiveFaceIssues({
  faceLandmarks = null,
  faceBlendshapes = null,
  poseLandmarks2D = null,
  subjectsConfig,
}) {
  if (!subjectsConfig || typeof subjectsConfig !== 'object') {
    throw new TypeError('subjectsConfig is required');
  }

  const issues = [];

  // 1. Eyes closed (blendshapes take priority when present; fallback to geometric EAR).
  const blinkLeft = getBlendshapeScore(faceBlendshapes, 'eyeBlinkLeft');
  const blinkRight = getBlendshapeScore(faceBlendshapes, 'eyeBlinkRight');
  let eyesClosed = false;

  if (blinkLeft !== null && blinkRight !== null) {
    eyesClosed =
      blinkLeft >= subjectsConfig.eyeClosedBlendshapeMin &&
      blinkRight >= subjectsConfig.eyeClosedBlendshapeMin;
  } else if (Array.isArray(faceLandmarks) && faceLandmarks.length > 0) {
    const leftEar = computeEyeAspectRatio(faceLandmarks, LEFT_EYE_INDICES);
    const rightEar = computeEyeAspectRatio(faceLandmarks, RIGHT_EYE_INDICES);
    if (leftEar !== null && rightEar !== null) {
      eyesClosed =
        leftEar <= subjectsConfig.eyeClosedRatioMax &&
        rightEar <= subjectsConfig.eyeClosedRatioMax;
    }
  }
  if (eyesClosed) issues.push('eyes_closed');

  // 2. Head turned (pure 2D horizontal nose-to-midpoint yaw ratio).
  let headTurned = false;
  if (
    Array.isArray(faceLandmarks) &&
    faceLandmarks[FACE_MESH_NOSE_TIP] &&
    faceLandmarks[FACE_MESH_LEFT_CHEEK] &&
    faceLandmarks[FACE_MESH_RIGHT_CHEEK]
  ) {
    const noseX = faceLandmarks[FACE_MESH_NOSE_TIP].x;
    const leftX = faceLandmarks[FACE_MESH_LEFT_CHEEK].x;
    const rightX = faceLandmarks[FACE_MESH_RIGHT_CHEEK].x;
    const span = Math.abs(rightX - leftX);
    if (span > 1e-4) {
      const midX = (leftX + rightX) / 2;
      headTurned = Math.abs(noseX - midX) / span > subjectsConfig.headTurnYawRatioMax;
    }
  } else if (poseLandmarks2D && poseLandmarks2D.nose) {
    const nose = poseLandmarks2D.nose;
    const left = poseLandmarks2D.left_ear || poseLandmarks2D.left_eye_outer;
    const right = poseLandmarks2D.right_ear || poseLandmarks2D.right_eye_outer;
    if (left && right && nose.v >= subjectsConfig.minJointVisibility) {
      const span = Math.abs(right.x - left.x);
      if (span > 1e-4) {
        const midX = (left.x + right.x) / 2;
        headTurned = Math.abs(nose.x - midX) / span > subjectsConfig.headTurnYawRatioMax;
      }
    }
  }
  if (headTurned) issues.push('head_turned');

  // 3. Face occluded (low visibility on pose facial anchors or face landmarks carrying visibility).
  let faceOccluded = false;
  if (poseLandmarks2D && typeof poseLandmarks2D === 'object') {
    let sumVis = 0;
    let count = 0;
    for (const key of FACE_OCCLUSION_KEYS) {
      const pt = poseLandmarks2D[key];
      if (pt && Number.isFinite(pt.v)) {
        sumVis += pt.v;
        count += 1;
      }
    }
    if (count > 0 && sumVis / count < subjectsConfig.faceOccludedMinVisibility) {
      faceOccluded = true;
    }
  } else if (Array.isArray(faceLandmarks) && faceLandmarks.length > 0) {
    let sumVis = 0;
    let count = 0;
    for (const lm of faceLandmarks) {
      if (lm && Number.isFinite(lm.visibility)) {
        sumVis += lm.visibility;
        count += 1;
      }
    }
    if (count > 0 && sumVis / count < subjectsConfig.faceOccludedMinVisibility) {
      faceOccluded = true;
    }
  }
  if (faceOccluded) issues.push('face_occluded');

  return issues;
}

/**
 * Lazy-loaded MediaPipe Tasks Vision wrapper for 2D Pose + Face detection.
 * Never throws from `load()` or `detect()`; falls back cleanly on offline/WebGL failure.
 */
export class SubjectDetector {
  /**
   * @param {{ subjects: Record<string, any> }} config
   */
  constructor(config) {
    if (!config || !config.subjects) {
      throw new TypeError('config.subjects is required');
    }
    this.subjectsConfig = config.subjects;
    /** @type {'idle' | 'loading' | 'ready' | 'fallback'} */
    this.status = 'idle';
    /** @type {string | null} */
    this.error = null;
    this.poseLandmarker = null;
    this.faceLandmarker = null;
    this.lastFaceBoxNorm = null;
    this.loadPromise = null;
    this.lastTimestampMs = -1;
    this._generation = 0;
  }

  /**
   * Dynamically load `@mediapipe/tasks-vision`, resolve WASM, and initialize Pose/Face landmarkers.
   * Tries configured `delegate` first (`GPU`), retries `CPU` on failure, never throws.
   * @returns {Promise<boolean>}
   */
  async load() {
    if (this.status === 'ready') return true;
    if (this.loadPromise) return this.loadPromise;

    const myGen = this._generation;
    this.status = 'loading';
    this.error = null;

    this.loadPromise = (async () => {
      let createdPose = null;
      let createdFace = null;

      try {
        const vision = await import('@mediapipe/tasks-vision');
        const { FilesetResolver, PoseLandmarker, FaceLandmarker } = vision;
        const fileset = await FilesetResolver.forVisionTasks(this.subjectsConfig.wasmBaseUrl);

        const initWithDelegate = async (delegate) => {
          const s = this.subjectsConfig;
          const pose = await PoseLandmarker.createFromOptions(fileset, {
            baseOptions: { modelAssetPath: s.poseModelUrl, delegate },
            runningMode: 'VIDEO',
            numPoses: s.numPoses,
            minPoseDetectionConfidence: s.minPoseDetectionConfidence,
            minPosePresenceConfidence: s.minPosePresenceConfidence,
            minTrackingConfidence: s.minTrackingConfidence,
          });
          let face = null;
          try {
            face = await FaceLandmarker.createFromOptions(fileset, {
              baseOptions: { modelAssetPath: s.faceModelUrl, delegate },
              runningMode: 'VIDEO',
              numFaces: s.numFaces,
              minFaceDetectionConfidence: s.minFaceDetectionConfidence,
              minFacePresenceConfidence: s.minFacePresenceConfidence,
              minTrackingConfidence: s.minTrackingConfidence,
              outputFaceBlendshapes: true,
            });
          } catch (faceErr) {
            pose.close?.();
            throw faceErr;
          }
          return { pose, face };
        };

        const preferredDelegate = this.subjectsConfig.delegate || 'GPU';
        try {
          const result = await initWithDelegate(preferredDelegate);
          createdPose = result.pose;
          createdFace = result.face;
        } catch (primaryErr) {
          if (preferredDelegate === 'CPU') throw primaryErr;
          const fallbackResult = await initWithDelegate('CPU');
          createdPose = fallbackResult.pose;
          createdFace = fallbackResult.face;
        }

        if (myGen !== this._generation) {
          createdPose?.close?.();
          createdFace?.close?.();
          return false;
        }

        this.poseLandmarker = createdPose;
        this.faceLandmarker = createdFace;
        this.status = 'ready';
        return true;
      } catch (err) {
        createdPose?.close?.();
        createdFace?.close?.();
        if (myGen === this._generation) {
          this.error = err instanceof Error ? err.message : String(err);
          this.status = 'fallback';
        }
        return false;
      } finally {
        if (myGen === this._generation) {
          this.loadPromise = null;
        }
      }
    })();

    return this.loadPromise;
  }

  /**
   * Run 2D pose + face detection and return both Schema 14.3 `subjects` and `faceBoxNorm`
   * separately so `PerceptionData.subjects` stays free of non-schema properties.
   *
   * @param {any} imageSource Video/Canvas/ImageBitmap frame source matching cropped/zoomed view
   * @param {number} timestampMs
   * @returns {{ subjects: ReturnType<typeof createEmptySubjects>, faceBoxNorm: { x: number, y: number, w: number, h: number } | null }}
   */
  detectWithFaceBox(imageSource, timestampMs) {
    if (this.status !== 'ready' || !imageSource || !this.poseLandmarker) {
      this.lastFaceBoxNorm = null;
      return { subjects: createEmptySubjects(), faceBoxNorm: null };
    }

    try {
      const safeTs =
        Number.isFinite(timestampMs) && timestampMs > this.lastTimestampMs
          ? timestampMs
          : this.lastTimestampMs + 1;
      this.lastTimestampMs = safeTs;

      const poseResult = this.poseLandmarker.detectForVideo(imageSource, safeTs);
      const faceResult = this.faceLandmarker ? this.faceLandmarker.detectForVideo(imageSource, safeTs) : null;

      const poseList = Array.isArray(poseResult?.landmarks) ? poseResult.landmarks : [];
      const faceList = Array.isArray(faceResult?.faceLandmarks) ? faceResult.faceLandmarks : [];
      const blendList = Array.isArray(faceResult?.faceBlendshapes) ? faceResult.faceBlendshapes : [];

      const personCount = Math.max(poseList.length, faceList.length);
      if (personCount === 0) {
        this.lastFaceBoxNorm = null;
        return { subjects: createEmptySubjects(), faceBoxNorm: null };
      }

      // Select largest detected pose as primary subject.
      let bestMap = {};
      let bestBox = null;
      let bestArea = -1;
      for (const pose of poseList) {
        const map = normalizeLandmarksMap(pose);
        const box = computePrimaryBox(map, this.subjectsConfig.minJointVisibility);
        const area = box ? box.w * box.h : 0;
        if (area > bestArea) {
          bestArea = area;
          bestMap = map;
          bestBox = box;
        }
      }

      // Select face closest to primary pose nose (or first detected face).
      let primaryFace = null;
      let primaryBlend = null;
      if (faceList.length > 0) {
        let bestFaceIdx = 0;
        if (bestMap.nose && faceList.length > 1) {
          let bestDist = Infinity;
          for (let i = 0; i < faceList.length; i += 1) {
            const box = computeFaceBox(faceList[i], this.subjectsConfig);
            if (!box) continue;
            const d = Math.hypot(box.x + box.w / 2 - bestMap.nose.x, box.y + box.h / 2 - bestMap.nose.y);
            if (d < bestDist) {
              bestDist = d;
              bestFaceIdx = i;
            }
          }
        }
        primaryFace = faceList[bestFaceIdx];
        primaryBlend = blendList[bestFaceIdx] ?? null;
      }

      const faceBoxNorm =
        computeFaceBox(primaryFace, this.subjectsConfig) ||
        computeFaceBox(bestMap, this.subjectsConfig);
      const clippedJoints = detectClippedJoints({
        landmarks2D: bestMap,
        subjectsConfig: this.subjectsConfig,
      });
      const frameScale = inferFrameScale({
        boxNorm: bestBox,
        faceBoxNorm,
        clippedJoints,
        subjectsConfig: this.subjectsConfig,
      });
      const postureBase = inferPostureBase({
        landmarks2D: bestMap,
        subjectsConfig: this.subjectsConfig,
      });
      const faceIssues = detectObjectiveFaceIssues({
        faceLandmarks: primaryFace,
        faceBlendshapes: primaryBlend,
        poseLandmarks2D: bestMap,
        subjectsConfig: this.subjectsConfig,
      });
      const avgVisibility = computeAvgVisibility(bestMap);

      this.lastFaceBoxNorm = faceBoxNorm;
      return {
        subjects: {
          personCount,
          primaryBoxNorm: bestBox,
          frameScale,
          postureBase,
          clippedJoints,
          faceIssues,
          avgVisibility,
          landmarks2D: bestMap,
        },
        faceBoxNorm,
      };
    } catch (err) {
      this.error = err instanceof Error ? err.message : String(err);
      this.status = 'fallback';
      this.lastFaceBoxNorm = null;
      return { subjects: createEmptySubjects(), faceBoxNorm: null };
    }
  }

  /**
   * Detect subjects and return strict Schema 14.3 `subjects` object.
   * @param {any} imageSource
   * @param {number} timestampMs
   * @returns {ReturnType<typeof createEmptySubjects>}
   */
  detect(imageSource, timestampMs) {
    return this.detectWithFaceBox(imageSource, timestampMs).subjects;
  }

  /** @returns {'idle' | 'loading' | 'ready' | 'fallback'} */
  getStatus() {
    return this.status;
  }

  /** @returns {string | null} */
  getError() {
    return this.error;
  }

  /** Release MediaPipe landmarker resources cleanly. */
  close() {
    this._generation += 1;
    try {
      this.poseLandmarker?.close?.();
    } catch {
      // ignore close errors during teardown
    }
    try {
      this.faceLandmarker?.close?.();
    } catch {
      // ignore close errors during teardown
    }
    this.poseLandmarker = null;
    this.faceLandmarker = null;
    this.lastFaceBoxNorm = null;
    this.loadPromise = null;
    this.lastTimestampMs = -1;
    this.status = 'idle';
  }
}
