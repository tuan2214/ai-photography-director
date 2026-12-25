/**
 * Layer 2 — 2D Subject detection, multi-person fusion & pure geometric inference.
 *
 * Pure 2D helper functions run in Node.js with zero WASM / zero browser dependencies.
 * `SubjectDetector` dynamically imports `@mediapipe/tasks-vision` ONLY inside `load()`,
 * with GPU -> CPU retry and graceful offline / Safari WebGL fallback.
 *
 * Uses PoseLandmarker (full) + optional FaceDetector (fast multi-face) + optional
 * FaceLandmarker (only run when a face is large enough for mesh/blink/yaw detail).
 * Never computes advice, scores, 3D depth, chair/table detection, or smile judgments.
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

const CORE_POSE_JOINT_KEYS = Object.freeze([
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

const LOWER_BODY_KEYS = Object.freeze([
  'left_ankle',
  'right_ankle',
  'left_heel',
  'right_heel',
  'left_foot_index',
  'right_foot_index',
]);

const SCALE_VISIBILITY_KEYS = Object.freeze({
  close_up: Object.freeze(['nose', 'left_eye', 'right_eye', 'left_ear', 'right_ear', 'left_shoulder', 'right_shoulder']),
  half_body: Object.freeze(['nose', 'left_shoulder', 'right_shoulder', 'left_elbow', 'right_elbow', 'left_wrist', 'right_wrist', 'left_hip', 'right_hip']),
  full_body: CORE_POSE_JOINT_KEYS,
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

const CLIP_CHECK_JOINTS = CORE_POSE_JOINT_KEYS;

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
const RAD_TO_DEG = 180 / Math.PI;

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
 * Interior angle at vertex `b` in degrees, optionally aspect-ratio compensated.
 * @param {{ x: number, y: number }} a
 * @param {{ x: number, y: number }} b
 * @param {{ x: number, y: number }} c
 * @param {number} [aspectRatio=1]
 * @returns {number | null}
 */
function interiorAngleDeg(a, b, c, aspectRatio = 1) {
  const ux = (a.x - b.x) * aspectRatio;
  const uy = a.y - b.y;
  const vx = (c.x - b.x) * aspectRatio;
  const vy = c.y - b.y;
  const magU = Math.hypot(ux, uy);
  const magV = Math.hypot(vx, vy);
  if (magU < 1e-6 || magV < 1e-6) return null;
  const cos = clamp((ux * vx + uy * vy) / (magU * magV), -1, 1);
  return Math.acos(cos) * RAD_TO_DEG;
}

/**
 * Box center helper.
 * @param {{ x: number, y: number, w: number, h: number } | null} box
 * @returns {{ x: number, y: number } | null}
 */
function boxCenter(box) {
  if (!box) return null;
  return { x: box.x + box.w / 2, y: box.y + box.h / 2 };
}

/**
 * Axis-aligned normalized bounding box IoU in [0, 1].
 * @param {{ x: number, y: number, w: number, h: number } | null} a
 * @param {{ x: number, y: number, w: number, h: number } | null} b
 * @returns {number}
 */
export function computeBoxIoU(a, b) {
  if (!a || !b) return 0;
  const ix1 = Math.max(a.x, b.x);
  const iy1 = Math.max(a.y, b.y);
  const ix2 = Math.min(a.x + a.w, b.x + b.w);
  const iy2 = Math.min(a.y + a.h, b.y + b.h);
  const iw = Math.max(0, ix2 - ix1);
  const ih = Math.max(0, iy2 - iy1);
  const inter = iw * ih;
  if (inter <= 0) return 0;
  const union = a.w * a.h + b.w * b.h - inter;
  return union > 0 ? clamp(inter / union, 0, 1) : 0;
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
 * Normalize a MediaPipe FaceDetector detection boundingBox (pixel coords) to [0, 1] box.
 * @param {{ boundingBox?: { originX: number, originY: number, width: number, height: number }, categories?: Array<{ score?: number }> }} detection
 * @param {number} sourceWidth
 * @param {number} sourceHeight
 * @returns {{ box: { x: number, y: number, w: number, h: number }, score: number } | null}
 */
export function normalizeDetectorFaceBox(detection, sourceWidth, sourceHeight) {
  const bb = detection?.boundingBox;
  if (
    !bb ||
    !Number.isFinite(sourceWidth) ||
    !Number.isFinite(sourceHeight) ||
    sourceWidth <= 0 ||
    sourceHeight <= 0
  ) {
    return null;
  }
  const x = clamp(bb.originX / sourceWidth, 0, 1);
  const y = clamp(bb.originY / sourceHeight, 0, 1);
  const x2 = clamp((bb.originX + bb.width) / sourceWidth, x, 1);
  const y2 = clamp((bb.originY + bb.height) / sourceHeight, y, 1);
  const w = x2 - x;
  const h = y2 - y;
  if (w <= 0 || h <= 0) return null;
  const score = Number.isFinite(detection?.categories?.[0]?.score)
    ? detection.categories[0].score
    : 0.5;
  return { box: { x, y, w, h }, score };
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
 * Compute average visibility only over core joints relevant to `frameScale`,
 * preventing out-of-frame ankles/fingers from dragging down `avgVisibility`.
 *
 * @param {Record<string, { v?: number }>} landmarks2D
 * @param {'full_body' | 'half_body' | 'close_up' | null} frameScale
 * @returns {number}
 */
export function computeScaleAwareVisibility(landmarks2D, frameScale) {
  if (!landmarks2D || typeof landmarks2D !== 'object') return 0;
  const keys = SCALE_VISIBILITY_KEYS[frameScale] || CORE_POSE_JOINT_KEYS;
  let sum = 0;
  let count = 0;
  for (const key of keys) {
    const pt = landmarks2D[key];
    if (pt && Number.isFinite(pt.v)) {
      sum += clamp(pt.v, 0, 1);
      count += 1;
    }
  }
  if (count === 0) return computeAvgVisibility(landmarks2D);
  return clamp(sum / count, 0, 1);
}

/**
 * Pure multi-person fusion: filters noise poses/faces, runs NMS deduplication,
 * matches faces to poses, counts unmatched valid faces (e.g. occluded 2nd person),
 * and biases primary subject selection toward `prevPrimaryCenter` to avoid jumps.
 *
 * @param {{
 *   poseList?: Array<Array<{ x: number, y: number, visibility?: number, presence?: number }>>,
 *   faceMeshList?: Array<Array<{ x: number, y: number, visibility?: number }>>,
 *   faceBlendList?: Array<any>,
 *   faceDetections?: Array<{ boundingBox?: { originX: number, originY: number, width: number, height: number }, categories?: Array<{ score?: number }> }>,
 *   sourceWidth?: number,
 *   sourceHeight?: number,
 *   prevPrimaryCenter?: { x: number, y: number } | null,
 *   subjectsConfig: Record<string, any>
 * }} params
 */
export function fusePersonDetections({
  poseList = [],
  faceMeshList = [],
  faceBlendList = [],
  faceDetections = [],
  sourceWidth = 0,
  sourceHeight = 0,
  prevPrimaryCenter = null,
  subjectsConfig,
}) {
  if (!subjectsConfig || typeof subjectsConfig !== 'object') {
    throw new TypeError('subjectsConfig is required');
  }

  // 1. Filter valid poses
  const candidatePoses = [];
  for (const rawPose of Array.isArray(poseList) ? poseList : []) {
    const map = normalizeLandmarksMap(rawPose);
    const box = computePrimaryBox(map, subjectsConfig.minPoseBoxJointVisibility);
    if (!box) continue;

    let validJointCount = 0;
    let visSum = 0;
    for (const k of CORE_POSE_JOINT_KEYS) {
      const pt = map[k];
      if (pt && Number.isFinite(pt.v)) {
        visSum += pt.v;
        if (pt.v >= subjectsConfig.minJointVisibility) {
          validJointCount += 1;
        }
      }
    }

    const hasUpperAnchor =
      (map.left_shoulder?.v ?? 0) >= subjectsConfig.minPostureJointVisibility &&
      (map.right_shoulder?.v ?? 0) >= subjectsConfig.minPostureJointVisibility &&
      (map.nose?.v ?? 0) >= subjectsConfig.minPostureJointVisibility;

    const area = box.w * box.h;
    if (area < subjectsConfig.minPersonBoxArea || box.h < subjectsConfig.minPersonBoxHeight) {
      continue;
    }
    if (validJointCount < subjectsConfig.minValidPoseJoints && !hasUpperAnchor) {
      continue;
    }

    const quality = visSum / CORE_POSE_JOINT_KEYS.length;
    candidatePoses.push({
      map,
      box,
      center: boxCenter(box),
      area,
      quality,
    });
  }

  // 2. NMS deduplicate overlapping poses (higher quality wins)
  candidatePoses.sort((a, b) => b.quality - a.quality || b.area - a.area);
  const validPoses = [];
  for (const cand of candidatePoses) {
    const isDuplicate = validPoses.some((kept) => {
      if (computeBoxIoU(cand.box, kept.box) >= subjectsConfig.poseNmsIouMax) {
        return true;
      }
      const dist = dist2D(cand.center, kept.center);
      return dist < subjectsConfig.poseDuplicateCenterDistMax;
    });
    if (!isDuplicate) {
      validPoses.push(cand);
    }
  }

  // 3. Collect and filter faces from both FaceLandmarker (mesh) and FaceDetector
  const candidateFaces = [];
  const safeMeshList = Array.isArray(faceMeshList) ? faceMeshList : [];
  const safeBlendList = Array.isArray(faceBlendList) ? faceBlendList : [];
  for (let i = 0; i < safeMeshList.length; i += 1) {
    const mesh = safeMeshList[i];
    const box = computeFaceBox(mesh, subjectsConfig);
    if (!box) continue;
    if (box.h < subjectsConfig.minFaceBoxHeight || box.w < subjectsConfig.minFaceBoxWidth) continue;
    candidateFaces.push({
      box,
      center: boxCenter(box),
      score: 0.9,
      mesh,
      blend: safeBlendList[i] ?? null,
    });
  }

  for (const det of Array.isArray(faceDetections) ? faceDetections : []) {
    const norm = normalizeDetectorFaceBox(det, sourceWidth, sourceHeight);
    if (!norm) continue;
    if (norm.score < subjectsConfig.minFaceDetectorConfidence) continue;
    if (
      norm.box.h < subjectsConfig.minFaceBoxHeight ||
      norm.box.w < subjectsConfig.minFaceBoxWidth
    ) {
      continue;
    }
    candidateFaces.push({
      box: norm.box,
      center: boxCenter(norm.box),
      score: norm.score,
      mesh: null,
      blend: null,
    });
  }

  // 4. NMS deduplicate faces (prefer entries with full mesh, then higher score/area)
  candidateFaces.sort((a, b) => {
    const meshDiff = Number(Boolean(b.mesh)) - Number(Boolean(a.mesh));
    if (meshDiff !== 0) return meshDiff;
    if (b.score !== a.score) return b.score - a.score;
    return b.box.w * b.box.h - a.box.w * a.box.h;
  });
  const validFaces = [];
  for (const face of candidateFaces) {
    const dup = validFaces.some(
      (kept) => computeBoxIoU(face.box, kept.box) >= subjectsConfig.faceNmsIouMax
    );
    if (!dup) {
      validFaces.push(face);
    }
  }

  // 5. Match faces to poses; unmatched valid faces count as additional people
  const poseMatches = new Array(validPoses.length).fill(null);
  let unmatchedFaceCount = 0;
  const unmatchedFaces = [];
  const pad = subjectsConfig.facePoseMatchPadding;

  for (const face of validFaces) {
    let bestIdx = -1;
    let bestDist = Infinity;

    for (let i = 0; i < validPoses.length; i += 1) {
      const p = validPoses[i];
      const expandedX1 = p.box.x - pad;
      const expandedX2 = p.box.x + p.box.w + pad;
      const expandedY1 = p.box.y - pad;
      const expandedUpperY2 = p.box.y + Math.max(p.box.h * 0.55, face.box.h * 1.5) + pad;

      const insideUpper =
        face.center.x >= expandedX1 &&
        face.center.x <= expandedX2 &&
        face.center.y >= expandedY1 &&
        face.center.y <= expandedUpperY2;

      const headAnchor = p.map.nose || p.center;
      const d = dist2D(face.center, headAnchor);
      const poseRadius = Math.max(p.box.w * 0.75, pad * 1.5);

      if ((insideUpper || d <= poseRadius) && d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }

    if (bestIdx >= 0 && poseMatches[bestIdx] === null) {
      poseMatches[bestIdx] = face;
    } else if (bestIdx >= 0 && poseMatches[bestIdx] !== null) {
      // Pose already has a closer face; treat distinct non-overlapping face as another person.
      unmatchedFaceCount += 1;
      unmatchedFaces.push(face);
    } else {
      unmatchedFaceCount += 1;
      unmatchedFaces.push(face);
    }
  }

  const rawPersonCount = validPoses.length + unmatchedFaceCount;

  // 6. Select primary subject (bias toward prevPrimaryCenter to prevent jumping)
  let primaryPose = null;
  let primaryFace = null;
  let primaryBoxNorm = null;
  let primaryMap = {};

  if (validPoses.length > 0) {
    let bestIdx = 0;
    let bestRank = -Infinity;
    for (let i = 0; i < validPoses.length; i += 1) {
      const p = validPoses[i];
      let rank = p.area + p.quality * 0.1;
      if (prevPrimaryCenter && Number.isFinite(prevPrimaryCenter.x) && Number.isFinite(prevPrimaryCenter.y)) {
        const d = dist2D(p.center, prevPrimaryCenter);
        if (d <= subjectsConfig.primaryTrackMaxDist) {
          rank += subjectsConfig.primaryTrackBonus;
        }
      }
      if (rank > bestRank) {
        bestRank = rank;
        bestIdx = i;
      }
    }
    primaryPose = validPoses[bestIdx];
    primaryFace = poseMatches[bestIdx];
    primaryBoxNorm = primaryPose.box;
    primaryMap = primaryPose.map;
  } else if (unmatchedFaces.length > 0) {
    let bestFace = unmatchedFaces[0];
    let bestRank = -Infinity;
    for (const f of unmatchedFaces) {
      let rank = f.box.w * f.box.h;
      if (prevPrimaryCenter && Number.isFinite(prevPrimaryCenter.x) && Number.isFinite(prevPrimaryCenter.y)) {
        if (dist2D(f.center, prevPrimaryCenter) <= subjectsConfig.primaryTrackMaxDist) {
          rank += subjectsConfig.primaryTrackBonus;
        }
      }
      if (rank > bestRank) {
        bestRank = rank;
        bestFace = f;
      }
    }
    primaryFace = bestFace;
    primaryBoxNorm = bestFace.box;
  }

  return {
    rawPersonCount,
    rawPoseCount: validPoses.length,
    rawFaceCount: validFaces.length,
    unmatchedFaceCount,
    primaryPose,
    primaryFace,
    primaryMap,
    primaryBoxNorm,
    primaryCenter: boxCenter(primaryBoxNorm),
    faceBoxNorm: primaryFace ? primaryFace.box : computeFaceBox(primaryMap, subjectsConfig),
  };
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
 * Infer 2D frame scale from face box, anatomical lower-body visibility, clipped joints,
 * and bounding box height. Backward compatible when `landmarks2D` is omitted.
 *
 * @param {{
 *   boxNorm: { x: number, y: number, w: number, h: number } | null,
 *   faceBoxNorm?: { x: number, y: number, w: number, h: number } | null,
 *   clippedJoints?: string[],
 *   landmarks2D?: Record<string, { x: number, y: number, v: number }> | null,
 *   subjectsConfig: Record<string, any>
 * }} params
 * @returns {'full_body' | 'half_body' | 'close_up' | null}
 */
export function inferFrameScale({
  boxNorm = null,
  faceBoxNorm = null,
  clippedJoints = [],
  landmarks2D = null,
  subjectsConfig,
}) {
  if (!subjectsConfig || typeof subjectsConfig !== 'object') {
    throw new TypeError('subjectsConfig is required');
  }
  if (!boxNorm && !faceBoxNorm) return null;

  if (faceBoxNorm && Number.isFinite(faceBoxNorm.h) && faceBoxNorm.h >= subjectsConfig.closeUpFaceHeightMin) {
    return 'close_up';
  }

  const hasLandmarks = landmarks2D && typeof landmarks2D === 'object' && Object.keys(landmarks2D).length > 0;
  if (hasLandmarks) {
    const ls = landmarks2D.left_shoulder;
    const rs = landmarks2D.right_shoulder;
    const lh = landmarks2D.left_hip;
    const rh = landmarks2D.right_hip;
    const minVis = subjectsConfig.minPostureJointVisibility;
    if (
      ls &&
      rs &&
      ls.v >= minVis &&
      rs.v >= minVis &&
      Math.abs(ls.x - rs.x) >= subjectsConfig.closeUpShoulderWidthMin &&
      (lh?.v ?? 0) < minVis &&
      (rh?.v ?? 0) < minVis
    ) {
      return 'close_up';
    }
  }

  const lowerClipped =
    clippedJoints.includes('left_knee') ||
    clippedJoints.includes('right_knee') ||
    clippedJoints.includes('left_ankle') ||
    clippedJoints.includes('right_ankle');

  if (hasLandmarks && boxNorm && Number.isFinite(boxNorm.h)) {
    const hasLowerAnchor = LOWER_BODY_KEYS.some(
      (key) => (landmarks2D[key]?.v ?? 0) >= subjectsConfig.minLowerBodyVisibility
    );
    if (
      hasLowerAnchor &&
      !lowerClipped &&
      boxNorm.h >= subjectsConfig.fullBodyAnatomyHeightMin
    ) {
      return 'full_body';
    }
  }

  if (boxNorm && Number.isFinite(boxNorm.h) && boxNorm.h >= subjectsConfig.fullBodyHeightMin && !lowerClipped) {
    return 'full_body';
  }

  return 'half_body';
}

/**
 * Infer 2D posture base (`standing` | `sitting`) using multi-signal 2D biomechanics:
 * torso/hip-knee ratio, thigh angle from vertical, knee bend angle, leg/torso ratio,
 * shoulder-to-ankle span fallback when knees are occluded, and upper-body default fallback.
 *
 * @param {{
 *   landmarks2D: Record<string, { x: number, y: number, v: number }>,
 *   frameScale?: 'full_body' | 'half_body' | 'close_up' | null,
 *   aspectRatio?: number,
 *   subjectsConfig: Record<string, any>
 * }} params
 * @returns {'standing' | 'sitting' | null}
 */
export function inferPostureBase({
  landmarks2D,
  frameScale = null,
  aspectRatio = 1,
  subjectsConfig,
}) {
  if (!subjectsConfig || typeof subjectsConfig !== 'object') {
    throw new TypeError('subjectsConfig is required');
  }
  if (!landmarks2D || typeof landmarks2D !== 'object') return null;

  const minVis = subjectsConfig.minPostureJointVisibility;
  const ar = Number.isFinite(aspectRatio) && aspectRatio > 0 ? aspectRatio : 1;

  const avgVisiblePoint = (names) => {
    let sx = 0;
    let sy = 0;
    let count = 0;
    for (const n of names) {
      const pt = landmarks2D[n];
      if (pt && Number.isFinite(pt.x) && Number.isFinite(pt.y) && pt.v >= minVis) {
        sx += pt.x;
        sy += pt.y;
        count += 1;
      }
    }
    return count > 0 ? { x: sx / count, y: sy / count } : null;
  };

  const shoulder = avgVisiblePoint(['left_shoulder', 'right_shoulder']);
  if (!shoulder) return null;

  const hip = avgVisiblePoint(['left_hip', 'right_hip']);
  const knee = avgVisiblePoint(['left_knee', 'right_knee']);
  const ankle = avgVisiblePoint(['left_ankle', 'right_ankle']);

  // Multi-signal weighted voting when hip + knee are visible
  if (hip && knee) {
    let sitScore = 0;
    let standScore = 0;
    const torsoDy = Math.abs(hip.y - shoulder.y);
    const hipKneeDy = Math.abs(knee.y - hip.y);

    // Signal 1: torso / hip-knee vertical ratio
    if (hipKneeDy <= subjectsConfig.sittingHipKneeDyMax) {
      sitScore += 1.2;
    } else if (hipKneeDy < 1e-4 || torsoDy / hipKneeDy >= subjectsConfig.sittingTorsoKneeRatioMin) {
      sitScore += 1.0;
    } else {
      standScore += 1.0;
    }

    // Signal 2: thigh angle from vertical axis
    const thighDx = Math.abs(knee.x - hip.x) * ar;
    const thighAngleDeg = Math.atan2(thighDx, Math.max(hipKneeDy, 1e-5)) * RAD_TO_DEG;
    if (thighAngleDeg >= subjectsConfig.sittingThighAngleMinDeg) {
      sitScore += 1.0;
    } else {
      standScore += 0.8;
    }

    // Signal 3: knee bend angle (hip-knee-ankle)
    if (ankle) {
      const angles = [];
      for (const side of ['left', 'right']) {
        const h = landmarks2D[`${side}_hip`];
        const k = landmarks2D[`${side}_knee`];
        const a = landmarks2D[`${side}_ankle`];
        if (h?.v >= minVis && k?.v >= minVis && a?.v >= minVis) {
          const deg = interiorAngleDeg(h, k, a, ar);
          if (deg !== null) angles.push(deg);
        }
      }
      if (angles.length === 0) {
        const deg = interiorAngleDeg(hip, knee, ankle, ar);
        if (deg !== null) angles.push(deg);
      }
      if (angles.length > 0) {
        const minKneeDeg = Math.min(...angles);
        if (minKneeDeg <= subjectsConfig.sittingKneeAngleMaxDeg) {
          sitScore += 1.4;
        } else {
          standScore += 1.1;
        }
      }

      // Signal 4: full leg / torso ratio
      const legDy = Math.abs(ankle.y - hip.y);
      if (torsoDy > 1e-4) {
        const legTorsoRatio = legDy / torsoDy;
        if (legTorsoRatio <= subjectsConfig.sittingLegTorsoRatioMax) {
          sitScore += 1.0;
        } else if (legTorsoRatio >= subjectsConfig.standingLegTorsoRatioMin) {
          standScore += 1.0;
        }
      }
    }

    return sitScore > standScore ? 'sitting' : 'standing';
  }

  // Fallback when knees are occluded by props/flowers/documents, but shoulders + ankles are visible
  const ls = landmarks2D.left_shoulder;
  const rs = landmarks2D.right_shoulder;
  if (ls?.v >= minVis && rs?.v >= minVis && ankle) {
    const shoulderSpan = Math.max(Math.hypot((ls.x - rs.x) * ar, ls.y - rs.y), 1e-4);
    const fullSpan = Math.abs(ankle.y - shoulder.y);
    if (fullSpan / shoulderSpan >= subjectsConfig.standingFullSpanShoulderRatio) {
      return 'standing';
    }
  }

  // Upper-body / close-up shots or heavily occluded legs fall back to configured posture
  if (frameScale === 'half_body' || frameScale === 'close_up' || frameScale === null) {
    return subjectsConfig.defaultUpperBodyPosture;
  }

  return subjectsConfig.defaultUpperBodyPosture;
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
 * Lazy-loaded MediaPipe Tasks Vision wrapper for 2D Pose (full) + optional FaceDetector + FaceLandmarker.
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
    this.faceDetector = null;
    this.faceLandmarker = null;
    this.lastFaceBoxNorm = null;
    this.loadPromise = null;
    this.lastTimestampMs = -1;
    this._prevPrimaryCenter = null;
    this._generation = 0;
  }

  /** Reset primary subject tracking state (call on camera flip / source switch). */
  resetTracking() {
    this._prevPrimaryCenter = null;
    this.lastFaceBoxNorm = null;
  }

  /**
   * Dynamically load `@mediapipe/tasks-vision`, resolve WASM, and initialize PoseLandmarker
   * plus optional FaceDetector and FaceLandmarker. Tries configured `delegate` first (`GPU`),
   * retries `CPU` on failure, never throws.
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
      let createdFaceDet = null;
      let createdFace = null;

      try {
        const vision = await import('@mediapipe/tasks-vision');
        const { FilesetResolver, PoseLandmarker, FaceLandmarker, FaceDetector } = vision;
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

          let faceDet = null;
          if (FaceDetector && s.faceDetectorModelUrl) {
            try {
              faceDet = await FaceDetector.createFromOptions(fileset, {
                baseOptions: { modelAssetPath: s.faceDetectorModelUrl, delegate },
                runningMode: 'VIDEO',
                minDetectionConfidence: s.minFaceDetectorConfidence,
                minSuppressionThreshold: s.faceDetectorSuppressionThreshold,
              });
            } catch {
              faceDet = null;
            }
          }

          let face = null;
          if (FaceLandmarker && s.faceModelUrl) {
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
            } catch {
              face = null;
            }
          }
          return { pose, faceDet, face };
        };

        const preferredDelegate = this.subjectsConfig.delegate || 'GPU';
        try {
          const result = await initWithDelegate(preferredDelegate);
          createdPose = result.pose;
          createdFaceDet = result.faceDet;
          createdFace = result.face;
        } catch (primaryErr) {
          if (preferredDelegate === 'CPU') throw primaryErr;
          const fallbackResult = await initWithDelegate('CPU');
          createdPose = fallbackResult.pose;
          createdFaceDet = fallbackResult.faceDet;
          createdFace = fallbackResult.face;
        }

        if (myGen !== this._generation) {
          createdPose?.close?.();
          createdFaceDet?.close?.();
          createdFace?.close?.();
          return false;
        }

        this.poseLandmarker = createdPose;
        this.faceDetector = createdFaceDet;
        this.faceLandmarker = createdFace;
        this.status = 'ready';
        return true;
      } catch (err) {
        createdPose?.close?.();
        createdFaceDet?.close?.();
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
   * Run 2D pose + face detection, fuse detections, and return Schema 14.3 `subjects`,
   * `faceBoxNorm`, and `diagnostics` separately.
   *
   * @param {any} imageSource Video/Canvas/ImageBitmap frame source matching cropped/zoomed view
   * @param {number} timestampMs
   * @returns {{ subjects: ReturnType<typeof createEmptySubjects>, faceBoxNorm: { x: number, y: number, w: number, h: number } | null, diagnostics: Record<string, number> }}
   */
  detectWithFaceBox(imageSource, timestampMs) {
    if (this.status !== 'ready' || !imageSource || !this.poseLandmarker) {
      this.lastFaceBoxNorm = null;
      return {
        subjects: createEmptySubjects(),
        faceBoxNorm: null,
        diagnostics: { rawPersonCount: 0, rawPoseCount: 0, rawFaceCount: 0, unmatchedFaceCount: 0 },
      };
    }

    try {
      const safeTs =
        Number.isFinite(timestampMs) && timestampMs > this.lastTimestampMs
          ? timestampMs
          : this.lastTimestampMs + 1;
      this.lastTimestampMs = safeTs;

      const sourceWidth = imageSource.width || imageSource.videoWidth || 0;
      const sourceHeight = imageSource.height || imageSource.videoHeight || 0;
      const aspectRatio = sourceWidth > 0 && sourceHeight > 0 ? sourceWidth / sourceHeight : 1;

      const poseResult = this.poseLandmarker.detectForVideo(imageSource, safeTs);
      const poseList = Array.isArray(poseResult?.landmarks) ? poseResult.landmarks : [];

      const faceDetResult = this.faceDetector
        ? this.faceDetector.detectForVideo(imageSource, safeTs)
        : null;
      const faceDetections = Array.isArray(faceDetResult?.detections) ? faceDetResult.detections : [];

      // Skip expensive FaceLandmarker when FaceDetector is active and no face is large enough.
      let shouldRunFaceMesh = Boolean(this.faceLandmarker);
      if (shouldRunFaceMesh && this.faceDetector) {
        const hasLargeDetectorFace = faceDetections.some((d) => {
          const norm = normalizeDetectorFaceBox(d, sourceWidth, sourceHeight);
          return norm && norm.box.h >= this.subjectsConfig.minFaceMeshHeight;
        });
        const hasLargePoseFace = poseList.some((p) => {
          const box = computeFaceBox(p, this.subjectsConfig);
          return box && box.h >= this.subjectsConfig.minFaceMeshHeight;
        });
        shouldRunFaceMesh = hasLargeDetectorFace || hasLargePoseFace;
      }

      const faceResult = shouldRunFaceMesh
        ? this.faceLandmarker.detectForVideo(imageSource, safeTs)
        : null;
      const faceMeshList = Array.isArray(faceResult?.faceLandmarks) ? faceResult.faceLandmarks : [];
      const faceBlendList = Array.isArray(faceResult?.faceBlendshapes) ? faceResult.faceBlendshapes : [];

      const fused = fusePersonDetections({
        poseList,
        faceMeshList,
        faceBlendList,
        faceDetections,
        sourceWidth,
        sourceHeight,
        prevPrimaryCenter: this._prevPrimaryCenter,
        subjectsConfig: this.subjectsConfig,
      });

      this._prevPrimaryCenter = fused.primaryCenter;

      if (fused.rawPersonCount === 0) {
        this.lastFaceBoxNorm = null;
        return {
          subjects: createEmptySubjects(),
          faceBoxNorm: null,
          diagnostics: {
            rawPersonCount: 0,
            rawPoseCount: 0,
            rawFaceCount: 0,
            unmatchedFaceCount: 0,
          },
        };
      }

      const bestMap = fused.primaryMap;
      const bestBox = fused.primaryBoxNorm;
      const faceBoxNorm = fused.faceBoxNorm;
      const clippedJoints = detectClippedJoints({
        landmarks2D: bestMap,
        subjectsConfig: this.subjectsConfig,
      });
      const frameScale = inferFrameScale({
        boxNorm: bestBox,
        faceBoxNorm,
        clippedJoints,
        landmarks2D: bestMap,
        subjectsConfig: this.subjectsConfig,
      });
      const postureBase = inferPostureBase({
        landmarks2D: bestMap,
        frameScale,
        aspectRatio,
        subjectsConfig: this.subjectsConfig,
      });
      const faceIssues = detectObjectiveFaceIssues({
        faceLandmarks: fused.primaryFace?.mesh ?? null,
        faceBlendshapes: fused.primaryFace?.blend ?? null,
        poseLandmarks2D: Object.keys(bestMap).length > 0 ? bestMap : null,
        subjectsConfig: this.subjectsConfig,
      });
      const avgVisibility =
        Object.keys(bestMap).length > 0
          ? computeScaleAwareVisibility(bestMap, frameScale)
          : fused.primaryFace?.score ?? 0;

      this.lastFaceBoxNorm = faceBoxNorm;
      return {
        subjects: {
          personCount: fused.rawPersonCount,
          primaryBoxNorm: bestBox,
          frameScale,
          postureBase,
          clippedJoints,
          faceIssues,
          avgVisibility: clamp(avgVisibility, 0, 1),
          landmarks2D: bestMap,
        },
        faceBoxNorm,
        diagnostics: {
          rawPersonCount: fused.rawPersonCount,
          rawPoseCount: fused.rawPoseCount,
          rawFaceCount: fused.rawFaceCount,
          unmatchedFaceCount: fused.unmatchedFaceCount,
        },
      };
    } catch (err) {
      this.error = err instanceof Error ? err.message : String(err);
      this.status = 'fallback';
      this.lastFaceBoxNorm = null;
      return {
        subjects: createEmptySubjects(),
        faceBoxNorm: null,
        diagnostics: { rawPersonCount: 0, rawPoseCount: 0, rawFaceCount: 0, unmatchedFaceCount: 0 },
      };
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
    for (const key of ['poseLandmarker', 'faceDetector', 'faceLandmarker']) {
      try {
        this[key]?.close?.();
      } catch {
        // ignore close errors during teardown
      }
      this[key] = null;
    }
    this.lastFaceBoxNorm = null;
    this._prevPrimaryCenter = null;
    this.loadPromise = null;
    this.lastTimestampMs = -1;
    this.status = 'idle';
  }
}
