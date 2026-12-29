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

import {
  LEG_EXEMPT_KEYS,
  sanitizeRawLandmarks,
  deduplicatePosesNms,
  detectClippedAndKneeCut,
  inferFrameScaleV2,
  inferPostureBaseV2,
  computeScaleAwareVisibilityV2,
} from './poseLandmarksV2.js';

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
 * Normalize a MediaPipe ObjectDetector detection boundingBox (pixel coords) to [0, 1] box.
 * Strictly requires category `'person'` (case-insensitive) so food or other classes
 * never inflate `personCount`.
 * @param {{ boundingBox?: { originX: number, originY: number, width: number, height: number }, categories?: Array<{ categoryName?: string, score?: number }> }} detection
 * @param {number} sourceWidth
 * @param {number} sourceHeight
 * @returns {{ box: { x: number, y: number, w: number, h: number }, score: number } | null}
 */
export function normalizeDetectorPersonBox(detection, sourceWidth, sourceHeight) {
  const cat = detection?.categories?.[0];
  if (typeof cat?.categoryName !== 'string' || cat.categoryName.toLowerCase() !== 'person') {
    return null;
  }
  return normalizeDetectorFaceBox(detection, sourceWidth, sourceHeight);
}

/**
 * Check whether an ObjectDetector detection is a `'person'` meeting minimum confidence.
 * @param {{ categories?: Array<{ categoryName?: string, score?: number }> }} detection
 * @param {number} minScore
 * @returns {boolean}
 */
function isConfidentPersonDetection(detection, minScore) {
  const cat = detection?.categories?.[0];
  return (
    typeof cat?.categoryName === 'string' &&
    cat.categoryName.toLowerCase() === 'person' &&
    Number.isFinite(cat.score) &&
    cat.score >= minScore
  );
}

/**
 * Compute union bounding box across normalized boxes and detect side/top edge clipping.
 * @param {Array<{ x: number, y: number, w: number, h: number } | null>} boxes
 * @param {number} [edgeClipMargin=0]
 * @returns {{ groupBoxNorm: { x: number, y: number, w: number, h: number } | null, groupEdgeClipped: boolean }}
 */
export function computeGroupUnionBox(boxes, edgeClipMargin = 0) {
  if (!Array.isArray(boxes) || boxes.length === 0) {
    return { groupBoxNorm: null, groupEdgeClipped: false };
  }

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let validCount = 0;

  for (const box of boxes) {
    if (
      !box ||
      !Number.isFinite(box.x) ||
      !Number.isFinite(box.y) ||
      !Number.isFinite(box.w) ||
      !Number.isFinite(box.h) ||
      box.w <= 0 ||
      box.h <= 0
    ) {
      continue;
    }
    const x1 = clamp(box.x, 0, 1);
    const y1 = clamp(box.y, 0, 1);
    const x2 = clamp(box.x + box.w, x1, 1);
    const y2 = clamp(box.y + box.h, y1, 1);
    if (x2 <= x1 || y2 <= y1) continue;
    if (x1 < minX) minX = x1;
    if (y1 < minY) minY = y1;
    if (x2 > maxX) maxX = x2;
    if (y2 > maxY) maxY = y2;
    validCount += 1;
  }

  if (validCount === 0) {
    return { groupBoxNorm: null, groupEdgeClipped: false };
  }

  const groupBoxNorm = {
    x: minX,
    y: minY,
    w: maxX - minX,
    h: maxY - minY,
  };
  const margin = Number.isFinite(edgeClipMargin) ? edgeClipMargin : 0;
  const groupEdgeClipped =
    groupBoxNorm.x <= margin ||
    groupBoxNorm.x + groupBoxNorm.w >= 1 - margin ||
    groupBoxNorm.y <= margin;

  return { groupBoxNorm, groupEdgeClipped };
}

/**
 * Filter, NMS, and cluster ObjectDetector food/dish detections around the largest dish.
 *
 * @param {Array<{ boundingBox?: { originX: number, originY: number, width: number, height: number }, categories?: Array<{ categoryName?: string, score?: number }> }>} detections
 * @param {number} sourceWidth
 * @param {number} sourceHeight
 * @param {Record<string, any>} subjectsConfig
 * @returns {{
 *   foodCount: number,
 *   foodBoxNorm: { x: number, y: number, w: number, h: number } | null,
 *   boxes: Array<{ x: number, y: number, w: number, h: number }>
 * }}
 */
export function extractFoodDetections(
  detections,
  sourceWidth,
  sourceHeight,
  subjectsConfig,
  { includeProps = false } = {}
) {
  if (!subjectsConfig || typeof subjectsConfig !== 'object') {
    throw new TypeError('subjectsConfig is required');
  }
  const baseCategories = Array.isArray(subjectsConfig.foodCategories)
    ? subjectsConfig.foodCategories
    : [];
  const propCategories =
    includeProps && Array.isArray(subjectsConfig.tabletopPropCategories)
      ? subjectsConfig.tabletopPropCategories
      : [];
  const categories = propCategories.length > 0 ? [...baseCategories, ...propCategories] : baseCategories;
  if (
    categories.length === 0 ||
    !Array.isArray(detections) ||
    detections.length === 0 ||
    !Number.isFinite(sourceWidth) ||
    !Number.isFinite(sourceHeight) ||
    sourceWidth <= 0 ||
    sourceHeight <= 0
  ) {
    return { foodCount: 0, foodBoxNorm: null, boxes: [] };
  }

  const foodSet = new Set(categories.map((c) => String(c).toLowerCase()));
  const minConf = subjectsConfig.minFoodDetectorConfidence;
  const minArea = subjectsConfig.minFoodBoxArea;
  const nmsIouMax = subjectsConfig.foodNmsIouMax;
  const maxGap = subjectsConfig.foodMaxClusterMergeGap;

  const candidates = [];
  for (const det of detections) {
    const cat = det?.categories?.[0];
    const name = typeof cat?.categoryName === 'string' ? cat.categoryName.toLowerCase() : '';
    if (!foodSet.has(name)) continue;

    const norm = normalizeDetectorFaceBox(det, sourceWidth, sourceHeight);
    if (!norm) continue;
    if (norm.score < minConf) continue;

    const area = norm.box.w * norm.box.h;
    if (area < minArea) continue;

    candidates.push({
      box: norm.box,
      score: norm.score,
      area,
    });
  }

  if (candidates.length === 0) {
    return { foodCount: 0, foodBoxNorm: null, boxes: [] };
  }

  candidates.sort((a, b) => b.score - a.score || b.area - a.area);
  const kept = [];
  for (const cand of candidates) {
    const isDup = kept.some((k) => computeBoxIoU(cand.box, k.box) >= nmsIouMax);
    if (!isDup) {
      kept.push(cand);
    }
  }

  // Seed cluster with the largest dish (tie-break higher confidence)
  let seedIdx = 0;
  for (let i = 1; i < kept.length; i += 1) {
    if (
      kept[i].area > kept[seedIdx].area ||
      (kept[i].area === kept[seedIdx].area && kept[i].score > kept[seedIdx].score)
    ) {
      seedIdx = i;
    }
  }

  const inCluster = new Uint8Array(kept.length);
  const queue = [seedIdx];
  inCluster[seedIdx] = 1;

  for (let head = 0; head < queue.length; head += 1) {
    const curr = kept[queue[head]].box;
    for (let i = 0; i < kept.length; i += 1) {
      if (inCluster[i] === 1) continue;
      const other = kept[i].box;
      const gapX = Math.max(
        0,
        Math.max(curr.x, other.x) - Math.min(curr.x + curr.w, other.x + other.w)
      );
      const gapY = Math.max(
        0,
        Math.max(curr.y, other.y) - Math.min(curr.y + curr.h, other.y + other.h)
      );
      if (gapX <= maxGap && gapY <= maxGap) {
        inCluster[i] = 1;
        queue.push(i);
      }
    }
  }

  const clusterBoxes = [];
  for (let i = 0; i < kept.length; i += 1) {
    if (inCluster[i] === 1) {
      clusterBoxes.push(kept[i].box);
    }
  }
  const { groupBoxNorm: foodBoxNorm } = computeGroupUnionBox(clusterBoxes, 0);
  const boxes = kept.map((k) => k.box);

  return {
    foodCount: boxes.length,
    foodBoxNorm,
    boxes,
  };
}

/**
 * Classify high-level scene context combining person, face, food, and outdoor sky cues.
 * Strictly perception metadata (outside Schema 14.3 `PerceptionData`).
 *
 * @param {{
 *   personCount?: number,
 *   primaryPersonBoxNorm?: { x: number, y: number, w: number, h: number } | null,
 *   faceBoxNorm?: { x: number, y: number, w: number, h: number } | null,
 *   foodCount?: number,
 *   foodBoxNorm?: { x: number, y: number, w: number, h: number } | null,
 *   skyRatio?: number,
 *   skyType?: string,
 *   minSkyRatio?: number,
 *   subjectsConfig: Record<string, any>
 * }} params
 * @returns {'food_with_diner_bg' | 'person_with_food' | 'food_only' | 'person_group' | 'person_solo' | 'landscape_outdoor' | 'general'}
 */
export function classifySceneContext({
  personCount = 0,
  primaryPersonBoxNorm = null,
  faceBoxNorm = null,
  foodCount = 0,
  foodBoxNorm = null,
  skyRatio = 0,
  skyType = 'none',
  minSkyRatio = 0,
  subjectsConfig,
}) {
  if (!subjectsConfig || typeof subjectsConfig !== 'object') {
    throw new TypeError('subjectsConfig is required');
  }
  if (personCount > 0 && foodCount > 0 && foodBoxNorm) {
    const foodArea = Math.max(0, foodBoxNorm.w) * Math.max(0, foodBoxNorm.h);
    const foodCenterY = foodBoxNorm.y + foodBoxNorm.h / 2;
    const personHeight = Number.isFinite(primaryPersonBoxNorm?.h) ? primaryPersonBoxNorm.h : 0;
    const hasVisibleFace = Boolean(faceBoxNorm);
    if (
      !hasVisibleFace &&
      personHeight <= subjectsConfig.mixedBgPersonMaxHeight &&
      foodArea >= subjectsConfig.mixedFoodDominantAreaRatio &&
      foodCenterY >= subjectsConfig.mixedFoodBottomYMin
    ) {
      return 'food_with_diner_bg';
    }
    return 'person_with_food';
  }
  if (foodCount > 0 && personCount === 0) return 'food_only';
  if (personCount >= 2) return 'person_group';
  if (personCount === 1) return 'person_solo';
  if (skyType && skyType !== 'none' && Number.isFinite(skyRatio) && skyRatio >= minSkyRatio) {
    return 'landscape_outdoor';
  }
  return 'general';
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
 * Pure multi-person fusion: fuses ObjectDetector person boxes, PoseLandmarker skeletons,
 * and FaceDetector/FaceLandmarker faces; separates small background passersby via
 * `foregroundHeightRatioMin`; deduplicates via NMS; and biases primary subject selection
 * toward `prevPrimaryCenter` to avoid jumps.
 *
 * @param {{
 *   personDetections?: Array<{ boundingBox?: { originX: number, originY: number, width: number, height: number }, categories?: Array<{ categoryName?: string, score?: number }> }>,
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
  personDetections = [],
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

  // 1. Filter & NMS valid poses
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

  // 2. Filter & NMS ObjectDetector person boxes
  const candidatePersonBoxes = [];
  for (const det of Array.isArray(personDetections) ? personDetections : []) {
    const norm = normalizeDetectorPersonBox(det, sourceWidth, sourceHeight);
    if (!norm) continue;
    if (norm.score < subjectsConfig.minPersonDetectorConfidence) continue;
    const area = norm.box.w * norm.box.h;
    if (area < subjectsConfig.minPersonBoxArea || norm.box.h < subjectsConfig.minPersonBoxHeight) {
      continue;
    }
    candidatePersonBoxes.push({
      box: norm.box,
      center: boxCenter(norm.box),
      area,
      score: norm.score,
    });
  }
  candidatePersonBoxes.sort((a, b) => b.score - a.score || b.area - a.area);
  const allValidPersonBoxes = [];
  for (const cand of candidatePersonBoxes) {
    const dup = allValidPersonBoxes.some(
      (kept) => computeBoxIoU(cand.box, kept.box) >= subjectsConfig.personNmsIouMax
    );
    if (!dup) {
      allValidPersonBoxes.push(cand);
    }
  }

  // 3. Separate foreground subjects from distant background passersby
  let maxBodyH = 0;
  for (const b of allValidPersonBoxes) {
    if (b.box.h > maxBodyH) maxBodyH = b.box.h;
  }
  for (const p of validPoses) {
    if (p.box.h > maxBodyH) maxBodyH = p.box.h;
  }
  const minFgHeight = maxBodyH * subjectsConfig.foregroundHeightRatioMin;

  const fgPersonBoxes = [];
  const bgPersonBoxes = [];
  for (const b of allValidPersonBoxes) {
    if (b.box.h >= minFgHeight) {
      fgPersonBoxes.push(b);
    } else {
      bgPersonBoxes.push(b);
    }
  }

  // Build foreground person slots starting from detector boxes
  const fgPeople = fgPersonBoxes.map((b) => ({
    box: b.box,
    center: b.center,
    area: b.area,
    quality: b.score,
    pose: null,
    face: null,
    fromDetector: true,
  }));

  // Match valid poses into foreground detector boxes; unmatched poses become standalone slots
  for (const p of validPoses) {
    let bestIdx = -1;
    let bestScore = -Infinity;
    for (let i = 0; i < fgPeople.length; i += 1) {
      const slot = fgPeople[i];
      if (slot.pose !== null) continue;
      const iou = computeBoxIoU(p.box, slot.box);
      const inside =
        p.center.x >= slot.box.x &&
        p.center.x <= slot.box.x + slot.box.w &&
        p.center.y >= slot.box.y &&
        p.center.y <= slot.box.y + slot.box.h;
      if (iou >= 0.15 || inside) {
        const matchScore = iou + (inside ? 0.5 : 0);
        if (matchScore > bestScore) {
          bestScore = matchScore;
          bestIdx = i;
        }
      }
    }
    if (bestIdx >= 0) {
      fgPeople[bestIdx].pose = p;
      fgPeople[bestIdx].quality = Math.max(fgPeople[bestIdx].quality, p.quality);
    } else {
      const insideBg = bgPersonBoxes.some((bg) => {
        const iou = computeBoxIoU(p.box, bg.box);
        const inside =
          p.center.x >= bg.box.x &&
          p.center.x <= bg.box.x + bg.box.w &&
          p.center.y >= bg.box.y &&
          p.center.y <= bg.box.y + bg.box.h;
        return iou >= 0.25 || inside;
      });
      if (!insideBg) {
        fgPeople.push({
          box: p.box,
          center: p.center,
          area: p.area,
          quality: p.quality,
          pose: p,
          face: null,
          fromDetector: false,
        });
      }
    }
  }

  // 4. Collect and NMS faces from both FaceLandmarker (mesh) and FaceDetector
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

  // 5. Match faces to foreground people; ignore faces inside background passersby;
  // unmatched foreground faces count as additional people (e.g. occluded 2nd person behind flowers)
  let unmatchedFaceCount = 0;
  const pad = subjectsConfig.facePoseMatchPadding;

  for (const face of validFaces) {
    let bestIdx = -1;
    let bestDist = Infinity;

    for (let i = 0; i < fgPeople.length; i += 1) {
      const slot = fgPeople[i];
      const expandedX1 = slot.box.x - pad;
      const expandedX2 = slot.box.x + slot.box.w + pad;
      const expandedY1 = slot.box.y - pad;
      const expandedUpperY2 = slot.box.y + Math.max(slot.box.h * 0.55, face.box.h * 1.5) + pad;

      const insideUpper =
        face.center.x >= expandedX1 &&
        face.center.x <= expandedX2 &&
        face.center.y >= expandedY1 &&
        face.center.y <= expandedUpperY2;

      const headAnchor = slot.pose?.map?.nose || slot.center;
      const d = dist2D(face.center, headAnchor);
      const matchRadius = Math.max(slot.box.w * 0.75, pad * 1.5);

      if ((insideUpper || d <= matchRadius) && d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }

    if (bestIdx >= 0 && fgPeople[bestIdx].face === null) {
      fgPeople[bestIdx].face = face;
    } else {
      const insideBg = bgPersonBoxes.some(
        (bg) =>
          face.center.x >= bg.box.x - pad * 0.5 &&
          face.center.x <= bg.box.x + bg.box.w + pad * 0.5 &&
          face.center.y >= bg.box.y - pad * 0.5 &&
          face.center.y <= bg.box.y + bg.box.h + pad * 0.5
      );
      if (!insideBg) {
        unmatchedFaceCount += 1;
        fgPeople.push({
          box: face.box,
          center: face.center,
          area: face.box.w * face.box.h,
          quality: face.score,
          pose: null,
          face,
          fromDetector: false,
        });
      }
    }
  }

  const rawPersonCount = fgPeople.length;
  const rawDetCount = fgPersonBoxes.length;
  const backgroundCount = bgPersonBoxes.length;

  // 6. Select primary subject (prefer slots with pose landmarks, plus tracking bonus)
  let primarySlot = null;
  if (fgPeople.length > 0) {
    let bestRank = -Infinity;
    for (const slot of fgPeople) {
      let rank = slot.area + slot.quality * 0.1 + (slot.pose ? 0.2 : 0);
      if (
        prevPrimaryCenter &&
        Number.isFinite(prevPrimaryCenter.x) &&
        Number.isFinite(prevPrimaryCenter.y)
      ) {
        if (dist2D(slot.center, prevPrimaryCenter) <= subjectsConfig.primaryTrackMaxDist) {
          rank += subjectsConfig.primaryTrackBonus;
        }
      }
      if (rank > bestRank) {
        bestRank = rank;
        primarySlot = slot;
      }
    }
  }

  const primaryPose = primarySlot?.pose ?? null;
  const primaryFace = primarySlot?.face ?? null;
  const primaryPersonBoxNorm = primaryPose?.box ?? primarySlot?.box ?? null;
  const primaryMap = primaryPose?.map ?? {};

  let groupBoxNorm = null;
  let groupEdgeClipped = false;
  if (rawPersonCount >= 2) {
    const groupUnion = computeGroupUnionBox(
      fgPeople.map((slot) => slot.box),
      subjectsConfig.groupEdgeClipMargin
    );
    groupBoxNorm = groupUnion.groupBoxNorm;
    groupEdgeClipped = groupUnion.groupEdgeClipped;
  }
  const primaryBoxNorm = rawPersonCount >= 2 && groupBoxNorm ? groupBoxNorm : primaryPersonBoxNorm;

  return {
    rawPersonCount,
    rawDetCount,
    rawPoseCount: validPoses.length,
    rawFaceCount: validFaces.length,
    backgroundCount,
    unmatchedFaceCount,
    primaryPose,
    primaryFace,
    primaryMap,
    primaryBoxNorm,
    primaryPersonBoxNorm,
    groupBoxNorm,
    groupEdgeClipped,
    primaryCenter: boxCenter(primaryPersonBoxNorm),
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
export function detectClippedJoints({ landmarks2D, frameScale = null, subjectsConfig }) {
  if (!subjectsConfig || typeof subjectsConfig !== 'object') {
    throw new TypeError('subjectsConfig is required');
  }
  if (!landmarks2D || typeof landmarks2D !== 'object') return [];

  const minVis = subjectsConfig.minJointVisibility;
  const margin = subjectsConfig.edgeClipMargin;
  const exemptLegs = frameScale === 'close_up' || frameScale === 'half_body';
  const clipped = [];

  for (const name of CLIP_CHECK_JOINTS) {
    if (exemptLegs && LEG_EXEMPT_KEYS.includes(name)) continue;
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
 * Detect iOS WebKit or Safari where MediaPipe TFLite WebGL GPU delegate frequently aborts
 * (`Aborted(). Build with -sASSERTIONS for more info.`) on canvas resize or multi-task load.
 * @returns {boolean}
 */
function isSafariOrIOS() {
  if (typeof navigator === 'undefined' || typeof navigator.userAgent !== 'string') return false;
  const ua = navigator.userAgent;
  const isIOS =
    /iPad|iPhone|iPod/i.test(ua) ||
    (typeof navigator.platform === 'string' &&
      navigator.platform === 'MacIntel' &&
      (navigator.maxTouchPoints ?? 0) > 1);
  const isSafari = /Safari/i.test(ua) && !/Chrome|CriOS|FxiOS|Edg|OPR|Android/i.test(ua);
  return isIOS || isSafari;
}

/**
 * Lazy-loaded MediaPipe Tasks Vision wrapper using a staggered single-model budget per tick:
 * - Stage A (`scan`): ObjectDetector (INT8 person) + FaceDetector (blaze_face_full_range)
 * - Stage B (`pose`): PoseLandmarker (lite, numPoses=1)
 * - Stage C (`face_mesh`): FaceLandmarker (numFaces=1, portrait + 1 person + large face only)
 * - Stage `cached`: zero AI overhead between intervals
 *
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
    this.poseConfig = config.pose && typeof config.pose === 'object' ? config.pose : null;
    /** @type {'idle' | 'loading' | 'ready' | 'fallback'} */
    this.status = 'idle';
    /** @type {string | null} */
    this.error = null;
    this.personDetector = null;
    this.faceDetector = null;
    this.poseLandmarker = null;
    this.faceLandmarker = null;
    this.lastFaceBoxNorm = null;
    this.loadPromise = null;
    this.lastTimestampMs = -1;
    this._lastVideoTs = -1;
    this._videoTsOrigin = null;
    this._lastPoseVideoTs = 0;
    this._lastFaceVideoTs = 0;
    this._vision = null;
    this._fileset = null;
    this._poseDelegate = null;
    this._faceMeshDelegate = null;
    this._poseRecovering = false;
    this._prevPrimaryCenter = null;
    this._generation = 0;
    this._clearDetectionCaches();
  }

  _clearDetectionCaches() {
    this._cachedPersonDetections = [];
    this._cachedFaceDetections = [];
    this._cachedPoseList = [];
    this._cachedFaceMeshList = [];
    this._cachedFaceBlendList = [];
    this._lastScanMs = -Infinity;
    this._lastFoodScanMs = -Infinity;
    this._lastLandscapeScanMs = -Infinity;
    this._lastPoseMs = -Infinity;
    this._lastFaceMeshMs = -Infinity;
  }

  /** Reset primary subject tracking state and all staggered detection caches. */
  resetTracking() {
    this._prevPrimaryCenter = null;
    this.lastFaceBoxNorm = null;
    this._clearDetectionCaches();
  }

  /**
   * Dynamically load `@mediapipe/tasks-vision`, resolve WASM, and initialize independent models.
   * Remains `'ready'` as long as at least one of `personDetector` or `poseLandmarker` loads.
   * @returns {Promise<boolean>}
   */
  async load() {
    if (this.status === 'ready') return true;
    if (this.loadPromise) return this.loadPromise;

    const myGen = this._generation;
    this.status = 'loading';
    this.error = null;

    this.loadPromise = (async () => {
      let createdPerson = null;
      let createdFaceDet = null;
      let createdPose = null;
      let createdFace = null;
      let poseDelegateUsed = null;
      let faceMeshDelegateUsed = null;
      const loadErrors = [];

      try {
        const vision = await import('@mediapipe/tasks-vision');
        const {
          FilesetResolver,
          ObjectDetector,
          FaceDetector,
          PoseLandmarker,
          FaceLandmarker,
        } = vision;
        const fileset = await FilesetResolver.forVisionTasks(this.subjectsConfig.wasmBaseUrl);
        const s = this.subjectsConfig;
        const preferCpuVideo = isSafariOrIOS();

        // 1. One-shot person + food scanner (INT8 EfficientDet-Lite0, CPU/XNNPACK preferred on Safari iOS)
        if (ObjectDetector && s.personModelUrl) {
          const allowlist = [
            'person',
            ...(Array.isArray(s.foodCategories) ? s.foodCategories : []),
            ...(Array.isArray(s.tabletopPropCategories) ? s.tabletopPropCategories : []),
          ];
          const minScore = Number.isFinite(s.minFoodDetectorConfidence)
            ? Math.min(s.minPersonDetectorConfidence, s.minFoodDetectorConfidence)
            : s.minPersonDetectorConfidence;
          const tryPerson = async (delegate) =>
            ObjectDetector.createFromOptions(fileset, {
              baseOptions: { modelAssetPath: s.personModelUrl, delegate },
              runningMode: 'IMAGE',
              categoryAllowlist: allowlist,
              maxResults: s.maxPersonDetections,
              scoreThreshold: minScore,
            });
          const primaryDel = s.personDetectorDelegate || 'CPU';
          try {
            createdPerson = await tryPerson(primaryDel);
          } catch (e1) {
            try {
              createdPerson = await tryPerson(primaryDel === 'CPU' ? 'GPU' : 'CPU');
            } catch (e2) {
              createdPerson = null;
              loadErrors.push(`ObjectDetector: ${e2?.message || e1?.message || String(e2)}`);
            }
          }
        }

        // 2. Full-range FaceDetector (covers 0.5m-5m+ for full-body shots)
        if (FaceDetector && s.faceDetectorModelUrl) {
          const tryFaceDet = async (delegate) =>
            FaceDetector.createFromOptions(fileset, {
              baseOptions: { modelAssetPath: s.faceDetectorModelUrl, delegate },
              runningMode: 'IMAGE',
              minDetectionConfidence: s.minFaceDetectorConfidence,
              minSuppressionThreshold: s.faceDetectorSuppressionThreshold,
            });
          const primaryDel = s.personDetectorDelegate || 'CPU';
          try {
            createdFaceDet = await tryFaceDet(primaryDel);
          } catch {
            try {
              createdFaceDet = await tryFaceDet(primaryDel === 'CPU' ? 'GPU' : 'CPU');
            } catch {
              createdFaceDet = null;
            }
          }
        }

        // 3. Lightweight single-person PoseLandmarker (CPU/XNNPACK first on iOS/Safari to avoid WebGL WASM aborts)
        if (PoseLandmarker && s.poseModelUrl) {
          const tryPose = async (delegate) =>
            PoseLandmarker.createFromOptions(fileset, {
              baseOptions: { modelAssetPath: s.poseModelUrl, delegate },
              runningMode: 'VIDEO',
              numPoses: s.numPoses,
              minPoseDetectionConfidence: s.minPoseDetectionConfidence,
              minPosePresenceConfidence: s.minPosePresenceConfidence,
              minTrackingConfidence: s.minTrackingConfidence,
            });
          const preferredDelegate = preferCpuVideo ? 'CPU' : s.delegate || 'GPU';
          try {
            createdPose = await tryPose(preferredDelegate);
            poseDelegateUsed = preferredDelegate;
          } catch (e1) {
            if (preferredDelegate !== 'CPU') {
              try {
                createdPose = await tryPose('CPU');
                poseDelegateUsed = 'CPU';
              } catch (e2) {
                createdPose = null;
                loadErrors.push(`PoseLandmarker: ${e2?.message || e1?.message || String(e2)}`);
              }
            } else {
              loadErrors.push(`PoseLandmarker: ${e1?.message || String(e1)}`);
            }
          }
        }

        // 4. Optional single-face FaceLandmarker (only invoked on portrait single-person close faces)
        if (FaceLandmarker && s.faceModelUrl) {
          const tryFaceMesh = async (delegate) =>
            FaceLandmarker.createFromOptions(fileset, {
              baseOptions: { modelAssetPath: s.faceModelUrl, delegate },
              runningMode: 'VIDEO',
              numFaces: s.numFaces,
              minFaceDetectionConfidence: s.minFaceDetectionConfidence,
              minFacePresenceConfidence: s.minFacePresenceConfidence,
              minTrackingConfidence: s.minTrackingConfidence,
              outputFaceBlendshapes: true,
            });
          const preferredDelegate = preferCpuVideo ? 'CPU' : s.delegate || 'GPU';
          try {
            createdFace = await tryFaceMesh(preferredDelegate);
            faceMeshDelegateUsed = preferredDelegate;
          } catch {
            if (preferredDelegate !== 'CPU') {
              try {
                createdFace = await tryFaceMesh('CPU');
                faceMeshDelegateUsed = 'CPU';
              } catch {
                createdFace = null;
              }
            }
          }
        }

        if (!createdPerson && !createdPose) {
          const detail = loadErrors.length > 0 ? ` (${loadErrors.join(' | ')})` : '';
          throw new Error(`Không tải được model đếm người hoặc PoseLandmarker${detail}`);
        }

        if (myGen !== this._generation) {
          createdPerson?.close?.();
          createdFaceDet?.close?.();
          createdPose?.close?.();
          createdFace?.close?.();
          return false;
        }

        this._vision = vision;
        this._fileset = fileset;
        this.personDetector = createdPerson;
        this.faceDetector = createdFaceDet;
        this.poseLandmarker = createdPose;
        this.faceLandmarker = createdFace;
        this._poseDelegate = poseDelegateUsed;
        this._faceMeshDelegate = faceMeshDelegateUsed;
        this._poseRecovering = false;
        this.status = 'ready';
        return true;
      } catch (err) {
        createdPerson?.close?.();
        createdFaceDet?.close?.();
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
   * Generate small, strictly-increasing relative integer timestamps (`>= 1`) per VIDEO task channel
   * so MediaPipe WASM graphs never receive 13-digit epoch timestamps or cross-task collisions.
   * @param {number} ts
   * @param {'pose' | 'face'} [channel='pose']
   */
  _nextVideoTs(ts, channel = 'pose') {
    if (Number.isFinite(ts) && this._videoTsOrigin === null) {
      this._videoTsOrigin = ts;
    }
    const rel =
      Number.isFinite(ts) && this._videoTsOrigin !== null
        ? Math.max(1, Math.round(ts - this._videoTsOrigin) + 1)
        : 1;
    if (channel === 'face') {
      const safe = rel > this._lastFaceVideoTs ? rel : this._lastFaceVideoTs + 1;
      this._lastFaceVideoTs = safe;
      this._lastVideoTs = Math.max(this._lastVideoTs, safe);
      return safe;
    }
    const safe = rel > this._lastPoseVideoTs ? rel : this._lastPoseVideoTs + 1;
    this._lastPoseVideoTs = safe;
    this._lastVideoTs = Math.max(this._lastVideoTs, safe);
    return safe;
  }

  /**
   * Isolate a single model runtime failure (e.g. WebGL/WASM `Aborted()` on iOS Safari)
   * without tearing down healthy sibling detectors; auto-recover GPU PoseLandmarker onto CPU.
   * @param {'personDetector' | 'faceDetector' | 'poseLandmarker' | 'faceLandmarker'} modelKey
   * @param {unknown} err
   */
  _handleModelRuntimeError(modelKey, err) {
    const msg = err instanceof Error ? err.message : String(err);
    const broken = this[modelKey];
    this[modelKey] = null;
    try {
      broken?.close?.();
    } catch {
      // ignore close errors after WASM abort
    }

    if (modelKey === 'personDetector') {
      this._cachedPersonDetections = [];
    } else if (modelKey === 'faceDetector') {
      this._cachedFaceDetections = [];
    } else if (modelKey === 'poseLandmarker') {
      this._cachedPoseList = [];
      if (this._poseDelegate === 'GPU' && !this._poseRecovering) {
        this._recoverPoseOnCpu();
      }
    } else if (modelKey === 'faceLandmarker') {
      this._cachedFaceMeshList = [];
      this._cachedFaceBlendList = [];
    }

    if (!this.personDetector && !this.poseLandmarker && !this._poseRecovering) {
      this.error = `${modelKey}: ${msg}`;
      this.status = 'fallback';
    }
  }

  _recoverPoseOnCpu() {
    const PoseLandmarker = this._vision?.PoseLandmarker;
    const fileset = this._fileset;
    const s = this.subjectsConfig;
    if (!PoseLandmarker || !fileset || !s?.poseModelUrl) return;
    const myGen = this._generation;
    this._poseRecovering = true;
    PoseLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: s.poseModelUrl, delegate: 'CPU' },
      runningMode: 'VIDEO',
      numPoses: s.numPoses,
      minPoseDetectionConfidence: s.minPoseDetectionConfidence,
      minPosePresenceConfidence: s.minPosePresenceConfidence,
      minTrackingConfidence: s.minTrackingConfidence,
    })
      .then((cpuPose) => {
        if (myGen !== this._generation) {
          cpuPose?.close?.();
          return;
        }
        this.poseLandmarker = cpuPose;
        this._poseDelegate = 'CPU';
        this._lastPoseVideoTs = 0;
        this._lastPoseMs = -Infinity;
      })
      .catch((recErr) => {
        if (myGen !== this._generation) return;
        if (!this.personDetector && !this.poseLandmarker) {
          this.error = `poseLandmarker(CPU): ${recErr instanceof Error ? recErr.message : String(recErr)}`;
          this.status = 'fallback';
        }
      })
      .finally(() => {
        if (myGen === this._generation) {
          this._poseRecovering = false;
        }
      });
  }

  /**
   * Run at most ONE staggered AI stage per tick, fuse cached detections, and return
   * Schema 14.3 `subjects`, `faceBoxNorm`, and `diagnostics` separately.
   *
   * @param {any} imageSource Video/Canvas/ImageBitmap frame source matching cropped/zoomed view
   * @param {number} timestampMs
   * @param {{ mode?: string, forceScan?: boolean }} [options={}]
   */
  detectWithFaceBox(imageSource, timestampMs, options = {}) {
    const emptyDiag = {
      rawPersonCount: 0,
      rawDetCount: 0,
      rawPoseCount: 0,
      rawFaceCount: 0,
      backgroundCount: 0,
      unmatchedFaceCount: 0,
      foodCount: 0,
      foodBoxNorm: null,
      foodBoxes: [],
      foodSource: 'none',
      groupEdgeClipped: false,
      primaryPersonBoxNorm: null,
      lastStage: 'cached',
    };

    if (this.status !== 'ready' || !imageSource || (!this.personDetector && !this.poseLandmarker)) {
      this.lastFaceBoxNorm = null;
      return { subjects: createEmptySubjects(), faceBoxNorm: null, diagnostics: emptyDiag };
    }

    try {
      const safeTs =
        Number.isFinite(timestampMs) && timestampMs > this.lastTimestampMs
          ? timestampMs
          : this.lastTimestampMs + 1;
      this.lastTimestampMs = safeTs;

      const s = this.subjectsConfig;
      const mode = options?.mode || 'general';
      const sourceWidth = imageSource.width || imageSource.videoWidth || 0;
      const sourceHeight = imageSource.height || imageSource.videoHeight || 0;
      const aspectRatio = sourceWidth > 0 && sourceHeight > 0 ? sourceWidth / sourceHeight : 1;

      if (mode === 'food') {
        let lastStage = 'cached';
        const foodScanDue =
          Boolean(this.personDetector) &&
          (Boolean(options?.forceScan) ||
            this._lastFoodScanMs === -Infinity ||
            safeTs - this._lastFoodScanMs >= s.foodScanIntervalMs);

        if (foodScanDue) {
          try {
            const pRes = this.personDetector.detect(imageSource);
            this._cachedPersonDetections = Array.isArray(pRes?.detections) ? pRes.detections : [];
          } catch (err) {
            this._handleModelRuntimeError('personDetector', err);
          }
          this._cachedFaceDetections = [];
          this._cachedPoseList = [];
          this._cachedFaceMeshList = [];
          this._cachedFaceBlendList = [];
          this._lastFoodScanMs = safeTs;
          this._lastScanMs = -Infinity;
          this._lastLandscapeScanMs = -Infinity;
          lastStage = 'food_scan';
        }

        const foodResult = extractFoodDetections(
          this._cachedPersonDetections,
          sourceWidth,
          sourceHeight,
          s,
          { includeProps: true }
        );
        const fused = fusePersonDetections({
          personDetections: this._cachedPersonDetections,
          poseList: [],
          faceMeshList: [],
          faceBlendList: [],
          faceDetections: [],
          sourceWidth,
          sourceHeight,
          prevPrimaryCenter: this._prevPrimaryCenter,
          subjectsConfig: s,
        });
        this._prevPrimaryCenter = fused.primaryCenter;
        this.lastFaceBoxNorm = null;

        const diagnostics = {
          rawPersonCount: fused.rawPersonCount,
          rawDetCount: fused.rawDetCount,
          rawPoseCount: 0,
          rawFaceCount: 0,
          backgroundCount: fused.backgroundCount,
          unmatchedFaceCount: 0,
          foodCount: foodResult.foodCount,
          foodBoxNorm: foodResult.foodBoxNorm,
          foodBoxes: foodResult.boxes,
          foodSource: foodResult.foodCount > 0 ? 'detector' : 'none',
          groupEdgeClipped: false,
          primaryPersonBoxNorm: fused.primaryPersonBoxNorm,
          lastStage,
        };

        const primaryBoxNorm = foodResult.foodBoxNorm ?? null;
        if (fused.rawPersonCount === 0 && !primaryBoxNorm) {
          return { subjects: createEmptySubjects(), faceBoxNorm: null, diagnostics };
        }

        return {
          subjects: {
            ...createEmptySubjects(),
            personCount: fused.rawPersonCount,
            primaryBoxNorm,
          },
          faceBoxNorm: null,
          diagnostics,
        };
      }

      if (mode === 'landscape') {
        if (s.landscapeSkipObjectDetector) {
          this.lastFaceBoxNorm = null;
          return {
            subjects: createEmptySubjects(),
            faceBoxNorm: null,
            diagnostics: {
              ...emptyDiag,
              lastStage: 'landscape_fast',
            },
          };
        }

        let lastStage = 'cached';
        const landscapeScanDue =
          Boolean(this.personDetector) &&
          (Boolean(options?.forceScan) ||
            this._lastLandscapeScanMs === -Infinity ||
            safeTs - this._lastLandscapeScanMs >= s.landscapePersonScanIntervalMs);

        if (landscapeScanDue) {
          try {
            const pRes = this.personDetector.detect(imageSource);
            this._cachedPersonDetections = Array.isArray(pRes?.detections) ? pRes.detections : [];
          } catch (err) {
            this._handleModelRuntimeError('personDetector', err);
          }
          this._cachedFaceDetections = [];
          this._cachedPoseList = [];
          this._cachedFaceMeshList = [];
          this._cachedFaceBlendList = [];
          this._lastLandscapeScanMs = safeTs;
          this._lastScanMs = -Infinity;
          this._lastFoodScanMs = -Infinity;
          lastStage = 'landscape_scan';
        }

        const fused = fusePersonDetections({
          personDetections: this._cachedPersonDetections,
          poseList: [],
          faceMeshList: [],
          faceBlendList: [],
          faceDetections: [],
          sourceWidth,
          sourceHeight,
          prevPrimaryCenter: this._prevPrimaryCenter,
          subjectsConfig: s,
        });
        this._prevPrimaryCenter = fused.primaryCenter;
        this.lastFaceBoxNorm = null;

        const diagnostics = {
          rawPersonCount: fused.rawPersonCount,
          rawDetCount: fused.rawDetCount,
          rawPoseCount: 0,
          rawFaceCount: 0,
          backgroundCount: fused.backgroundCount,
          unmatchedFaceCount: 0,
          foodCount: 0,
          foodBoxNorm: null,
          foodBoxes: [],
          foodSource: 'none',
          groupEdgeClipped: fused.groupEdgeClipped,
          primaryPersonBoxNorm: fused.primaryPersonBoxNorm,
          lastStage,
        };

        if (fused.rawPersonCount === 0) {
          return { subjects: createEmptySubjects(), faceBoxNorm: null, diagnostics };
        }

        const frameScale = inferFrameScale({
          boxNorm: fused.primaryBoxNorm,
          faceBoxNorm: null,
          clippedJoints: [],
          landmarks2D: null,
          subjectsConfig: s,
        });

        return {
          subjects: {
            ...createEmptySubjects(),
            personCount: fused.rawPersonCount,
            primaryBoxNorm: fused.primaryBoxNorm,
            frameScale,
          },
          faceBoxNorm: null,
          diagnostics,
        };
      }

      const hasScanner = Boolean(this.personDetector || this.faceDetector);
      const scanDue =
        hasScanner &&
        (Boolean(options?.forceScan) ||
          this._lastScanMs === -Infinity ||
          safeTs - this._lastScanMs >= s.personScanIntervalMs);

      const cachedPersonOnlyCount = this._cachedPersonDetections.filter((d) =>
        isConfidentPersonDetection(d, s.minPersonDetectorConfidence)
      ).length;
      const quickCachedFg = hasScanner
        ? cachedPersonOnlyCount > 0 || this._cachedFaceDetections.length > 0
        : true;
      const quickFgCount = cachedPersonOnlyCount || this._cachedFaceDetections.length;

      let lastStage = 'cached';

      if (scanDue) {
        // Stage A: one-shot person + full-range face scan
        if (this.personDetector) {
          try {
            const pRes = this.personDetector.detect(imageSource);
            this._cachedPersonDetections = Array.isArray(pRes?.detections) ? pRes.detections : [];
          } catch (err) {
            this._handleModelRuntimeError('personDetector', err);
          }
        }
        if (this.faceDetector) {
          try {
            const fRes = this.faceDetector.detect(imageSource);
            this._cachedFaceDetections = Array.isArray(fRes?.detections) ? fRes.detections : [];
          } catch (err) {
            this._handleModelRuntimeError('faceDetector', err);
          }
        }
        this._lastScanMs = safeTs;
        this._lastFoodScanMs = -Infinity;
        this._lastLandscapeScanMs = -Infinity;
        lastStage = 'scan';

        const freshPersonOnlyCount = this._cachedPersonDetections.filter((d) =>
          isConfidentPersonDetection(d, s.minPersonDetectorConfidence)
        ).length;
        if (freshPersonOnlyCount === 0 && this._cachedFaceDetections.length === 0) {
          this._cachedPoseList = [];
          this._cachedFaceMeshList = [];
          this._cachedFaceBlendList = [];
        }
      } else if (
        this.poseLandmarker &&
        (this._lastPoseMs === -Infinity || safeTs - this._lastPoseMs >= s.poseIntervalMs) &&
        quickCachedFg &&
        (mode === 'portrait' || quickFgCount <= 1)
      ) {
        // Stage B: lightweight single-person pose landmarking
        try {
          const vTs = this._nextVideoTs(safeTs, 'pose');
          const poseResult = this.poseLandmarker.detectForVideo(imageSource, vTs);
          this._cachedPoseList = Array.isArray(poseResult?.landmarks) ? poseResult.landmarks : [];
        } catch (err) {
          this._handleModelRuntimeError('poseLandmarker', err);
        }
        this._lastPoseMs = safeTs;
        lastStage = 'pose';
      } else if (
        this.faceLandmarker &&
        mode === 'portrait' &&
        quickFgCount === 1 &&
        (this._lastFaceMeshMs === -Infinity || safeTs - this._lastFaceMeshMs >= s.faceMeshIntervalMs)
      ) {
        const hasLargeDetectorFace = this._cachedFaceDetections.some((d) => {
          const norm = normalizeDetectorFaceBox(d, sourceWidth, sourceHeight);
          return norm && norm.box.h >= s.minFaceMeshHeight;
        });
        const hasLargePoseFace = this._cachedPoseList.some((p) => {
          const box = computeFaceBox(p, s);
          return box && box.h >= s.minFaceMeshHeight;
        });
        if (hasLargeDetectorFace || hasLargePoseFace || !this.faceDetector) {
          // Stage C: detailed FaceLandmarker only for portrait single close subject (optional)
          try {
            const vTs = this._nextVideoTs(safeTs, 'face');
            const faceResult = this.faceLandmarker.detectForVideo(imageSource, vTs);
            this._cachedFaceMeshList = Array.isArray(faceResult?.faceLandmarks)
              ? faceResult.faceLandmarks
              : [];
            this._cachedFaceBlendList = Array.isArray(faceResult?.faceBlendshapes)
              ? faceResult.faceBlendshapes
              : [];
          } catch (err) {
            this._handleModelRuntimeError('faceLandmarker', err);
          }
          this._lastFaceMeshMs = safeTs;
          lastStage = 'face_mesh';
        }
      }

      // Drop stale face mesh when leaving portrait or when multiple people are present
      if (mode !== 'portrait' || quickFgCount !== 1) {
        this._cachedFaceMeshList = [];
        this._cachedFaceBlendList = [];
      }

      const useM4Config =
        typeof s.visibilityMode === 'string' && Boolean(this.poseConfig?.footRef);
      const poseListHasPresence =
        useM4Config &&
        this._cachedPoseList.some(
          (pose) =>
            Array.isArray(pose) &&
            pose.some((pt) => pt && (Number.isFinite(pt.p) || Number.isFinite(pt.presence)))
        );
      const effectivePoseList =
        poseListHasPresence && this._cachedPoseList.length > 1
          ? deduplicatePosesNms(this._cachedPoseList, s, { aspectRatio }).kept.map(
              (k) => this._cachedPoseList[k.sourceIndex]
            )
          : this._cachedPoseList;

      const fused = fusePersonDetections({
        personDetections: this._cachedPersonDetections,
        poseList: effectivePoseList,
        faceMeshList: this._cachedFaceMeshList,
        faceBlendList: this._cachedFaceBlendList,
        faceDetections: this._cachedFaceDetections,
        sourceWidth,
        sourceHeight,
        prevPrimaryCenter: this._prevPrimaryCenter,
        subjectsConfig: s,
      });

      this._prevPrimaryCenter = fused.primaryCenter;

      const foodResult = extractFoodDetections(
        this._cachedPersonDetections,
        sourceWidth,
        sourceHeight,
        s,
        { includeProps: false }
      );

      const diagnostics = {
        rawPersonCount: fused.rawPersonCount,
        rawDetCount: fused.rawDetCount,
        rawPoseCount: fused.rawPoseCount,
        rawFaceCount: fused.rawFaceCount,
        backgroundCount: fused.backgroundCount,
        unmatchedFaceCount: fused.unmatchedFaceCount,
        foodCount: foodResult.foodCount,
        foodBoxNorm: foodResult.foodBoxNorm,
        foodBoxes: foodResult.boxes,
        foodSource: foodResult.foodCount > 0 ? 'detector' : 'none',
        groupEdgeClipped: fused.groupEdgeClipped,
        primaryPersonBoxNorm: fused.primaryPersonBoxNorm,
        rawLandmarks: null,
        kneeCutJoints: [],
        exemptedLegJoints: [],
        lastStage,
      };

      if (fused.rawPersonCount === 0) {
        this.lastFaceBoxNorm = null;
        return { subjects: createEmptySubjects(), faceBoxNorm: null, diagnostics };
      }

      const bestMap = fused.primaryMap;
      const bestBox = fused.primaryBoxNorm;
      const faceBoxNorm = fused.faceBoxNorm;
      const hasLandmarks = Object.keys(bestMap).length > 0;

      const primaryRawPose =
        poseListHasPresence && effectivePoseList.length > 0
          ? effectivePoseList[fused.primaryPose?.index ?? 0] || effectivePoseList[0]
          : null;
      const sanitizedRaw = primaryRawPose ? sanitizeRawLandmarks(primaryRawPose, s) : null;

      let clippedJoints;
      let frameScale;
      let postureBase;
      let avgVisibility;

      if (sanitizedRaw && Object.keys(sanitizedRaw).length > 0) {
        frameScale = inferFrameScaleV2({
          landmarks: sanitizedRaw,
          boxNorm: bestBox,
          faceBoxNorm,
          subjectsConfig: s,
        });
        const clipRes = detectClippedAndKneeCut({
          landmarks: sanitizedRaw,
          frameScale,
          subjectsConfig: s,
        });
        clippedJoints = clipRes.clippedJoints;
        diagnostics.rawLandmarks = sanitizedRaw;
        diagnostics.kneeCutJoints = clipRes.kneeCutJoints;
        diagnostics.exemptedLegJoints = clipRes.exemptedLegJoints;
        postureBase = inferPostureBaseV2({
          landmarks: sanitizedRaw,
          frameScale,
          aspectRatio,
          subjectsConfig: s,
          poseConfig: this.poseConfig,
        });
        avgVisibility = computeScaleAwareVisibilityV2(sanitizedRaw, frameScale);
      } else {
        const provisionalClipped = hasLandmarks
          ? detectClippedJoints({ landmarks2D: bestMap, subjectsConfig: s })
          : [];
        frameScale = inferFrameScale({
          boxNorm: bestBox,
          faceBoxNorm,
          clippedJoints: provisionalClipped,
          landmarks2D: hasLandmarks ? bestMap : null,
          subjectsConfig: s,
        });
        clippedJoints = hasLandmarks
          ? detectClippedJoints({ landmarks2D: bestMap, frameScale, subjectsConfig: s })
          : [];
        postureBase = hasLandmarks
          ? inferPostureBase({
              landmarks2D: bestMap,
              frameScale,
              aspectRatio,
              subjectsConfig: s,
            })
          : null;
        avgVisibility = hasLandmarks
          ? computeScaleAwareVisibility(bestMap, frameScale)
          : fused.primaryFace?.score ?? fused.primaryPose?.quality ?? 0;
      }

      const faceIssues = detectObjectiveFaceIssues({
        faceLandmarks: fused.primaryFace?.mesh ?? null,
        faceBlendshapes: fused.primaryFace?.blend ?? null,
        poseLandmarks2D: hasLandmarks ? bestMap : null,
        subjectsConfig: s,
      });

      this.lastFaceBoxNorm = faceBoxNorm;
      const subjectsOut = {
        personCount: fused.rawPersonCount,
        primaryBoxNorm: bestBox,
        frameScale,
        postureBase,
        clippedJoints,
        faceIssues,
        avgVisibility: clamp(avgVisibility, 0, 1),
        landmarks2D: bestMap,
      };
      if (sanitizedRaw) {
        subjectsOut.kneeCutJoints = [...diagnostics.kneeCutJoints];
        subjectsOut.exemptedLegJoints = [...diagnostics.exemptedLegJoints];
      }
      return {
        subjects: subjectsOut,
        faceBoxNorm,
        diagnostics,
      };
    } catch (err) {
      this.error = err instanceof Error ? err.message : String(err);
      this.status = 'fallback';
      this.lastFaceBoxNorm = null;
      return { subjects: createEmptySubjects(), faceBoxNorm: null, diagnostics: emptyDiag };
    }
  }

  /**
   * Detect subjects and return strict Schema 14.3 `subjects` object.
   * @param {any} imageSource
   * @param {number} timestampMs
   * @param {{ mode?: string, forceScan?: boolean }} [options={}]
   * @returns {ReturnType<typeof createEmptySubjects>}
   */
  detect(imageSource, timestampMs, options = {}) {
    return this.detectWithFaceBox(imageSource, timestampMs, options).subjects;
  }

  /** @returns {'idle' | 'loading' | 'ready' | 'fallback'} */
  getStatus() {
    return this.status;
  }

  /** @returns {string | null} */
  getError() {
    return this.error;
  }

  /** Release MediaPipe model resources cleanly. */
  close() {
    this._generation += 1;
    for (const key of ['personDetector', 'faceDetector', 'poseLandmarker', 'faceLandmarker']) {
      try {
        this[key]?.close?.();
      } catch {
        // ignore close errors during teardown
      }
      this[key] = null;
    }
    this.lastFaceBoxNorm = null;
    this._prevPrimaryCenter = null;
    this._clearDetectionCaches();
    this.loadPromise = null;
    this.lastTimestampMs = -1;
    this._lastVideoTs = -1;
    this._videoTsOrigin = null;
    this._lastPoseVideoTs = 0;
    this._lastFaceVideoTs = 0;
    this._vision = null;
    this._fileset = null;
    this._poseDelegate = null;
    this._faceMeshDelegate = null;
    this._poseRecovering = false;
    this.status = 'idle';
  }
}
