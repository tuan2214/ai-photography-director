/**
 * Layer 2 — Calibrated Pose Landmarks, Presence-Gated Visibility, Duplicate-Self NMS,
 * Scale-Aware Framing, Knee jointCut, and 2-Segment Foot Reference (`hip_knee_foot_ref`).
 * Pure ESM module: imports only from contracts/schemas.js (zero upward imports, zero DOM).
 */

import { POSE_LANDMARK_NAMES } from '../contracts/schemas.js';

export const CORE_POSE_JOINT_KEYS = Object.freeze([
  'nose', 'left_shoulder', 'right_shoulder', 'left_elbow', 'right_elbow',
  'left_wrist', 'right_wrist', 'left_hip', 'right_hip', 'left_knee',
  'right_knee', 'left_ankle', 'right_ankle',
]);

export const LOWER_BODY_KEYS = Object.freeze([
  'left_ankle', 'right_ankle', 'left_heel', 'right_heel',
  'left_foot_index', 'right_foot_index',
]);

export const LEG_EXEMPT_KEYS = Object.freeze([
  'left_hip', 'right_hip', 'left_knee', 'right_knee',
  'left_ankle', 'right_ankle', 'left_heel', 'right_heel',
  'left_foot_index', 'right_foot_index',
]);

export const CLIP_CHECK_JOINTS = Object.freeze([
  'nose', 'left_shoulder', 'right_shoulder', 'left_elbow', 'right_elbow',
  'left_wrist', 'right_wrist', 'left_hip', 'right_hip', 'left_knee',
  'right_knee', 'left_ankle', 'right_ankle', 'left_heel', 'right_heel',
  'left_foot_index', 'right_foot_index',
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
  left_heel: 'left_ankle',
  right_heel: 'right_ankle',
  left_foot_index: 'left_ankle',
  right_foot_index: 'right_ankle',
});

const SCALE_VISIBILITY_KEYS = Object.freeze({
  close_up: Object.freeze(['nose', 'left_eye', 'right_eye', 'left_ear', 'right_ear', 'left_shoulder', 'right_shoulder']),
  half_body: Object.freeze(['nose', 'left_shoulder', 'right_shoulder', 'left_elbow', 'right_elbow', 'left_wrist', 'right_wrist', 'left_hip', 'right_hip']),
  full_body: CORE_POSE_JOINT_KEYS,
});

const FACE_POSE_KEYS = Object.freeze([
  'nose', 'left_eye_inner', 'left_eye', 'left_eye_outer',
  'right_eye_inner', 'right_eye', 'right_eye_outer',
  'left_ear', 'right_ear', 'mouth_left', 'mouth_right',
]);

const RAD_TO_DEG = 180 / Math.PI;
const EPS = 1e-6;

function reqNum(obj, key, pathLabel) {
  const val = obj?.[key];
  if (typeof val !== 'number' || !Number.isFinite(val)) {
    throw new TypeError(`Missing or non-finite config number: ${pathLabel}.${key}`);
  }
  return val;
}

function reqObj(obj, key, pathLabel) {
  const val = obj?.[key];
  if (!val || typeof val !== 'object' || Array.isArray(val)) {
    throw new TypeError(`Missing or invalid config object: ${pathLabel}.${key}`);
  }
  return val;
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function isFiniteNum(v) {
  return typeof v === 'number' && Number.isFinite(v);
}

function isNonEmptyStr(v) {
  return typeof v === 'string' && v.trim().length > 0;
}

function dist2D(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function distAspect(a, b, ar) {
  return Math.hypot((a.x - b.x) * ar, a.y - b.y);
}

function midpoint(a, b) {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

function interiorAngleDeg(a, b, c, ar) {
  const ux = (a.x - b.x) * ar;
  const uy = a.y - b.y;
  const vx = (c.x - b.x) * ar;
  const vy = c.y - b.y;
  const mu = Math.hypot(ux, uy);
  const mv = Math.hypot(vx, vy);
  if (mu < EPS || mv < EPS) return null;
  return Math.acos(clamp((ux * vx + uy * vy) / (mu * mv), -1, 1)) * RAD_TO_DEG;
}

/** Unsigned angle from straight downward vertical (+y): 0°=down, 90°=horizontal, 180°=up. */
function angleFromDownDeg(a, b, ar) {
  const dx = (b.x - a.x) * ar;
  const dy = b.y - a.y;
  const mag = Math.hypot(dx, dy);
  if (mag < EPS) return null;
  return Math.acos(clamp(dy / mag, -1, 1)) * RAD_TO_DEG;
}

/** Signed angle from straight downward vertical (+y): 0°=down, +90°=image-right, -90°=image-left, ±180°=up. */
function signedAngleFromDownDeg(a, b, ar) {
  const dx = (b.x - a.x) * ar;
  const dy = b.y - a.y;
  const mag = Math.hypot(dx, dy);
  if (mag < EPS) return null;
  return Math.atan2(dx, dy) * RAD_TO_DEG;
}

function computeIoU(a, b) {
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

function boxCenter(b) {
  return b ? { x: b.x + b.w / 2, y: b.y + b.h / 2 } : null;
}

function getBoxFromMap(map, minVis, clampBounds = true, useRawV = false) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity, count = 0;
  for (const pt of Object.values(map)) {
    if (!pt || !isFiniteNum(pt.x) || !isFiniteNum(pt.y)) continue;
    const vis = useRawV ? (pt.v ?? 0) : (isFiniteNum(pt.effectiveVis) ? pt.effectiveVis : (pt.v ?? 0));
    if (vis < minVis) continue;
    if (pt.x < minX) minX = pt.x;
    if (pt.x > maxX) maxX = pt.x;
    if (pt.y < minY) minY = pt.y;
    if (pt.y > maxY) maxY = pt.y;
    count += 1;
  }
  if (count === 0) return null;
  if (!clampBounds) {
    return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
  }
  const x = clamp(minX, 0, 1);
  const y = clamp(minY, 0, 1);
  const x2 = clamp(maxX, x, 1);
  const y2 = clamp(maxY, y, 1);
  return { x, y, w: x2 - x, h: y2 - y };
}

const POSE_LANDMARK_NAME_SET = new Set(POSE_LANDMARK_NAMES);
const WRIST_JOINTS = new Set(['left_wrist', 'right_wrist']);
const VALID_VISIBILITY_MODES = new Set(['v_only', 'min_v_p', 'presence_gated_v', 'presence_gated_min']);
const VALID_FOOT_POLICIES = new Set(['ankle_only', 'highest_v_raw', 'filtered_highest_v', 'filtered_foot_priority']);
const VALID_NORM_METHODS = new Set(['frame_height', 'torso_height', 'avg_thigh_length']);

function mirrorLandmarkMapX(map) {
  const out = {};
  for (const [k, pt] of Object.entries(map)) {
    out[k] = pt ? { ...pt, x: 1 - pt.x } : pt;
  }
  return out;
}

/**
 * 1. Raw landmark sanitization — preserves unclamped x, y, z, v, p and adds
 *    `inFrame`, `insideSafeFrame`, and configurable `effectiveVis`.
 *    Fails closed (0) on missing or non-finite v / p.
 */
export function sanitizeRawLandmarks(rawPose, subjectsConfig) {
  if (!subjectsConfig || typeof subjectsConfig !== 'object') {
    throw new TypeError('subjectsConfig is required');
  }
  const outMargin = reqNum(subjectsConfig, 'outOfFrameMargin', 'subjects');
  const clipMargin = reqNum(subjectsConfig, 'edgeClipMargin', 'subjects');
  const minPresence = reqNum(subjectsConfig, 'minJointPresence', 'subjects');
  const mode = subjectsConfig.visibilityMode;
  if (!VALID_VISIBILITY_MODES.has(mode)) {
    throw new TypeError(`Invalid or missing subjects.visibilityMode: ${String(mode)}`);
  }

  const map = {};
  if (!Array.isArray(rawPose) || rawPose.length === 0) return map;

  const limit = Math.min(rawPose.length, POSE_LANDMARK_NAMES.length);
  for (let i = 0; i < limit; i += 1) {
    const lm = rawPose[i];
    if (!lm || !isFiniteNum(lm.x) || !isFiniteNum(lm.y)) continue;
    const rawV = lm.visibility !== undefined ? lm.visibility : lm.v;
    const rawP = lm.presence !== undefined ? lm.presence : lm.p;
    const z = isFiniteNum(lm.z) ? lm.z : 0;
    const v = isFiniteNum(rawV) ? clamp(rawV, 0, 1) : 0;
    const p = isFiniteNum(rawP) ? clamp(rawP, 0, 1) : 0;
    const inFrame = lm.x >= -outMargin && lm.x <= 1 + outMargin && lm.y >= -outMargin && lm.y <= 1 + outMargin;
    const strictlyInFrame = lm.x >= 0 && lm.x <= 1 && lm.y >= 0 && lm.y <= 1;
    const insideSafeFrame = lm.x > clipMargin && lm.x < 1 - clipMargin && lm.y > clipMargin && lm.y < 1 - clipMargin;

    let effectiveVis;
    switch (mode) {
      case 'v_only':
        effectiveVis = v;
        break;
      case 'min_v_p':
        effectiveVis = inFrame ? Math.min(v, p) : 0;
        break;
      case 'presence_gated_v':
        effectiveVis = inFrame && p >= minPresence ? v : 0;
        break;
      case 'presence_gated_min':
        effectiveVis = inFrame && p >= minPresence ? Math.min(v, p) : 0;
        break;
    }

    map[POSE_LANDMARK_NAMES[i]] = {
      x: lm.x,
      y: lm.y,
      z,
      v,
      p,
      inFrame,
      strictlyInFrame,
      insideSafeFrame,
      effectiveVis,
    };
  }
  return map;
}

/**
 * Helper to fetch a sanitized landmark passing effectiveVis threshold.
 */
function getPt(map, name, minEffVis) {
  const pt = map?.[name];
  if (!pt || !isFiniteNum(pt.x) || !isFiniteNum(pt.y)) return null;
  const ev = isFiniteNum(pt.effectiveVis) ? pt.effectiveVis : pt.v;
  if (!isFiniteNum(ev) || ev < minEffVis) return null;
  return pt;
}

function getTorsoMeta(map, minPostureVis, ar = 1) {
  const ls = getPt(map, 'left_shoulder', minPostureVis);
  const rs = getPt(map, 'right_shoulder', minPostureVis);
  const lh = getPt(map, 'left_hip', minPostureVis);
  const rh = getPt(map, 'right_hip', minPostureVis);
  if (!ls || !rs || !lh || !rh) return null;
  return {
    center: {
      x: (ls.x + rs.x + lh.x + rh.x) / 4,
      y: (ls.y + rs.y + lh.y + rh.y) / 4,
    },
    shoulderSpan: distAspect(ls, rs, ar),
  };
}

/**
 * 2. Duplicate-Self NMS operating on sanitized raw landmarks.
 *    Collapses overlapping duplicate detections (e.g. 5482_lite #21,#22,#147,#148)
 *    using clamped-bbox IoU + aspect-compensated center distance + torso-center/shoulder-width distance,
 *    while preserving genuine 2-person scenes!
 */
export function deduplicatePosesNms(rawPoseList, subjectsConfig, options = {}) {
  const arRaw = options?.aspectRatio;
  const ar = arRaw === undefined ? 1 : arRaw;
  if (!isFiniteNum(ar) || ar <= 0) {
    throw new TypeError(`Invalid aspectRatio for deduplicatePosesNms: ${String(arRaw)}`);
  }
  const minJointVis = reqNum(subjectsConfig, 'minJointVisibility', 'subjects');
  const minBoxJointVis = reqNum(subjectsConfig, 'minPoseBoxJointVisibility', 'subjects');
  const minArea = reqNum(subjectsConfig, 'minPersonBoxArea', 'subjects');
  const minH = reqNum(subjectsConfig, 'minPersonBoxHeight', 'subjects');
  const minValidJoints = reqNum(subjectsConfig, 'minValidPoseJoints', 'subjects');
  const minPostureVis = reqNum(subjectsConfig, 'minPostureJointVisibility', 'subjects');
  const nmsIouMax = reqNum(subjectsConfig, 'poseNmsIouMax', 'subjects');
  const dupCenterMax = reqNum(subjectsConfig, 'poseDuplicateCenterDistMax', 'subjects');
  const dupTorsoRatioMax = reqNum(subjectsConfig, 'poseDuplicateTorsoRatioMax', 'subjects');

  const candidates = [];
  for (let idx = 0; idx < (Array.isArray(rawPoseList) ? rawPoseList.length : 0); idx += 1) {
    const rawPose = rawPoseList[idx];
    const map = sanitizeRawLandmarks(rawPose, subjectsConfig);
    if (Object.keys(map).length === 0) continue;

    // Clamped bounds ONLY for IoU / screen-space footprint comparison (use raw v so extreme close-ups keep footprint)
    const clampedBox = getBoxFromMap(map, minBoxJointVis, true, true);
    const unclampedBox = getBoxFromMap(map, minBoxJointVis, false, true);
    if (!clampedBox) continue;

    let validCount = 0;
    let visSum = 0;
    for (const k of CORE_POSE_JOINT_KEYS) {
      const pt = map[k];
      if (pt) {
        visSum += pt.effectiveVis;
        if (pt.v >= minJointVis) validCount += 1;
      }
    }
    const hasUpperAnchor =
      (map.left_shoulder?.effectiveVis ?? 0) >= minPostureVis &&
      (map.right_shoulder?.effectiveVis ?? 0) >= minPostureVis &&
      (map.nose?.effectiveVis ?? 0) >= minPostureVis;

    const area = clampedBox.w * clampedBox.h;
    if (area < minArea || clampedBox.h < minH) continue;
    if (validCount < minValidJoints && !hasUpperAnchor) continue;

    candidates.push({
      sourceIndex: idx,
      map,
      box: clampedBox,
      unclampedBox,
      center: boxCenter(clampedBox),
      area,
      torso: getTorsoMeta(map, minPostureVis, ar),
      quality: visSum / CORE_POSE_JOINT_KEYS.length,
    });
  }

  candidates.sort((a, b) => b.quality - a.quality || b.area - a.area);
  const kept = [];
  const suppressed = [];
  for (const cand of candidates) {
    let matchedReason = null;
    for (const ref of kept) {
      const iou = computeIoU(cand.box, ref.box);
      if (iou >= nmsIouMax) {
        matchedReason = `clamped_iou:${iou.toFixed(3)}`;
        break;
      }
      const cDist = distAspect(cand.center, ref.center, ar);
      if (cDist < dupCenterMax) {
        matchedReason = `center_dist:${cDist.toFixed(3)}`;
        break;
      }
      if (cand.torso && ref.torso) {
        const refSpan = Math.max(ref.torso.shoulderSpan, cand.torso.shoulderSpan, 1e-4);
        const tRatio = distAspect(cand.torso.center, ref.torso.center, ar) / refSpan;
        if (tRatio < dupTorsoRatioMax) {
          matchedReason = `torso_ratio:${tRatio.toFixed(3)}`;
          break;
        }
      }
    }
    if (matchedReason) {
      suppressed.push({ ...cand, reason: matchedReason });
    } else {
      kept.push(cand);
    }
  }

  return {
    personCount: kept.length,
    kept,
    suppressed,
  };
}

/**
 * Compute face bounding box from sanitized landmarks.
 */
export function computeFaceBoxSanitized(map, subjectsConfig) {
  const padH = reqNum(subjectsConfig, 'faceBoxFallbackHeightRatio', 'subjects');
  const padX = reqNum(subjectsConfig, 'faceBoxFallbackPadXRatio', 'subjects');
  const padY = reqNum(subjectsConfig, 'faceBoxFallbackPadYRatio', 'subjects');

  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity, count = 0;
  for (const k of FACE_POSE_KEYS) {
    const pt = map?.[k];
    if (!pt || !isFiniteNum(pt.x) || !isFiniteNum(pt.y)) continue;
    if (pt.x < minX) minX = pt.x;
    if (pt.x > maxX) maxX = pt.x;
    if (pt.y < minY) minY = pt.y;
    if (pt.y > maxY) maxY = pt.y;
    count += 1;
  }
  if (!count) return null;
  const spanW = Math.max(maxX - minX, 0);
  const spanH = Math.max(maxY - minY, spanW * padH);
  const x = clamp(minX - spanW * padX, 0, 1);
  const y = clamp(minY - spanH * padY, 0, 1);
  const x2 = clamp(maxX + spanW * padX, x, 1);
  const y2 = clamp(maxY + spanH * padY, y, 1);
  const w = x2 - x;
  const h = y2 - y;
  return w > 0 && h > 0 ? { x, y, w, h } : null;
}

/**
 * 3. Detect clipped joints (with frameScale leg exemption) and knee `jointCut`.
 */
export function detectClippedAndKneeCut({
  landmarks,
  frameScale = null,
  subjectsConfig,
  intendedScale = 'auto',
}) {
  const minJointVis = reqNum(subjectsConfig, 'minJointVisibility', 'subjects');
  const edgeMargin = reqNum(subjectsConfig, 'edgeClipMargin', 'subjects');
  const kneeMarginBottom = reqNum(subjectsConfig, 'kneeCutMarginBottom', 'subjects');
  const kneeMarginTop = reqNum(subjectsConfig, 'kneeCutMarginTop', 'subjects');
  const kneeOutMargin = reqNum(subjectsConfig, 'kneeCutOutMargin', 'subjects');
  const minKneeCutVis = reqNum(subjectsConfig, 'minKneeCutVisibility', 'subjects');
  const minKneeCutPres = reqNum(subjectsConfig, 'minKneeCutPresence', 'subjects');
  const minFootPres = reqNum(subjectsConfig, 'minFootPresentPresence', 'subjects');

  if (!landmarks || typeof landmarks !== 'object') {
    return {
      clippedJoints: [],
      rawClippedJoints: [],
      exemptedLegJoints: [],
      kneeCutJoints: [],
      hasKneeJointCut: false,
      cropBandLabel: 'none',
    };
  }

  const rawClipped = [];
  for (const name of CLIP_CHECK_JOINTS) {
    const pt = landmarks[name];
    if (!pt || !isFiniteNum(pt.x) || !isFiniteNum(pt.y)) continue;
    const parentName = JOINT_PARENTS[name];
    const parentEff = parentName && landmarks[parentName] ? landmarks[parentName].effectiveVis : 0;
    const expectedInFrame = pt.effectiveVis >= minJointVis || parentEff >= minJointVis;
    if (!expectedInFrame) continue;
    const nearOrOut =
      pt.x <= edgeMargin || pt.x >= 1 - edgeMargin || pt.y <= edgeMargin || pt.y >= 1 - edgeMargin;
    if (nearOrOut) rawClipped.push(name);
  }

  const exemptLegOnScale =
    intendedScale === 'close_up' ||
    intendedScale === 'half_body' ||
    (intendedScale === 'auto' && (frameScale === 'close_up' || frameScale === 'half_body'));

  const clippedJoints = [];
  const exemptedLegJoints = [];
  for (const name of rawClipped) {
    if (exemptLegOnScale && LEG_EXEMPT_KEYS.includes(name)) {
      exemptedLegJoints.push(name);
    } else {
      clippedJoints.push(name);
    }
  }

  // Knee joint-cut check (bottom/top danger band with real presence, ankle missing/out-of-frame)
  const hipPresent =
    ((landmarks.left_hip?.p ?? 0) >= minKneeCutPres && landmarks.left_hip?.inFrame) ||
    ((landmarks.right_hip?.p ?? 0) >= minKneeCutPres && landmarks.right_hip?.inFrame);

  const kneeCutJoints = [];
  const suppressKneeCut =
    intendedScale === 'close_up' ||
    intendedScale === 'half_body' ||
    (intendedScale === 'auto' && frameScale === 'close_up');
  if (!suppressKneeCut && hipPresent) {
    for (const side of ['left', 'right']) {
      const kName = `${side}_knee`;
      const k = landmarks[kName];
      const a = landmarks[`${side}_ankle`];
      const h = landmarks[`${side}_heel`];
      const fi = landmarks[`${side}_foot_index`];
      if (!k || k.v < minKneeCutVis || k.p < minKneeCutPres) continue;
      const inBottomBand = k.y >= 1 - kneeMarginBottom && k.y <= 1 + kneeOutMargin;
      const inTopBand = k.y <= kneeMarginTop && k.y >= -kneeOutMargin;
      const footActuallyVisible = [a, h, fi].some(
        (f) => f && f.strictlyInFrame && f.p >= minFootPres && f.v >= minKneeCutVis
      );
      if ((inBottomBand || inTopBand) && !footActuallyVisible) {
        kneeCutJoints.push(kName);
      }
    }
  }

  let cropBandLabel = 'none';
  if (kneeCutJoints.length > 0) cropBandLabel = 'knee_cut';
  else if (frameScale === 'close_up') cropBandLabel = 'close_up';
  else if (frameScale === 'half_body') cropBandLabel = 'half_body_upper';
  else if (frameScale === 'full_body') cropBandLabel = 'full_body';

  return {
    clippedJoints,
    rawClippedJoints: rawClipped,
    exemptedLegJoints,
    kneeCutJoints,
    hasKneeJointCut: kneeCutJoints.length > 0,
    cropBandLabel,
  };
}

/**
 * 4. Improved `frameScale` inference using sanitized unclamped coordinates + `presence`.
 *    Prevents hallucinated high-v/low-p off-screen ankles from faking `full_body`,
 *    and prevents extreme close-ups (like 5482_lite #0,#1,#149) from hitting the height fallback.
 */
export function inferFrameScaleV2({ landmarks, boxNorm, faceBoxNorm, subjectsConfig }) {
  const closeUpFaceMin = reqNum(subjectsConfig, 'closeUpFaceHeightMin', 'subjects');
  const closeUpShoulderMin = reqNum(subjectsConfig, 'closeUpShoulderWidthMin', 'subjects');
  const minPostureVis = reqNum(subjectsConfig, 'minPostureJointVisibility', 'subjects');
  const minLowerVis = reqNum(subjectsConfig, 'minLowerBodyVisibility', 'subjects');
  const minLowerPres = reqNum(subjectsConfig, 'minLowerBodyPresence', 'subjects');
  const fullBodyAnatH = reqNum(subjectsConfig, 'fullBodyAnatomyHeightMin', 'subjects');
  const fullBodyH = reqNum(subjectsConfig, 'fullBodyHeightMin', 'subjects');
  const edgeMargin = reqNum(subjectsConfig, 'edgeClipMargin', 'subjects');

  if (!boxNorm && !faceBoxNorm) return null;
  if (faceBoxNorm && isFiniteNum(faceBoxNorm.h) && faceBoxNorm.h >= closeUpFaceMin) {
    return 'close_up';
  }

  const hasLandmarks = landmarks && Object.keys(landmarks).length > 0;
  if (hasLandmarks) {
    const ls = landmarks.left_shoulder;
    const rs = landmarks.right_shoulder;
    const lh = landmarks.left_hip;
    const rh = landmarks.right_hip;
    if (
      ls && rs &&
      ls.effectiveVis >= minPostureVis && rs.effectiveVis >= minPostureVis &&
      Math.abs(ls.x - rs.x) >= closeUpShoulderMin &&
      (lh?.effectiveVis ?? 0) < minPostureVis &&
      (rh?.effectiveVis ?? 0) < minPostureVis
    ) {
      return 'close_up';
    }

    // Real lower-body anchor requires strictly inside [0, 1 - edgeMargin] AND genuine presence >= minLowerPres
    const hasLowerAnchorInFrame = LOWER_BODY_KEYS.some((k) => {
      const pt = landmarks[k];
      return (
        pt &&
        pt.p >= minLowerPres &&
        pt.v >= minLowerVis &&
        pt.x >= 0 && pt.x <= 1 &&
        pt.y >= 0 && pt.y <= 1 - edgeMargin
      );
    });
    const kneeClippedOrOut = ['left_knee', 'right_knee'].some((k) => {
      const pt = landmarks[k];
      if (!pt) return true;
      return pt.y > 1 - edgeMargin || pt.y < edgeMargin || pt.p < minLowerPres;
    });

    if (
      hasLowerAnchorInFrame &&
      !kneeClippedOrOut &&
      boxNorm &&
      isFiniteNum(boxNorm.h) &&
      boxNorm.h >= fullBodyAnatH
    ) {
      return 'full_body';
    }

    // Height fallback ALSO requires real lower-body presence inside frame (prevents close-up -> full_body bug!)
    if (
      hasLowerAnchorInFrame &&
      !kneeClippedOrOut &&
      boxNorm &&
      isFiniteNum(boxNorm.h) &&
      boxNorm.h >= fullBodyH
    ) {
      return 'full_body';
    }

    // If neither hip has real presence in frame and shoulders span wide, it's close_up
    if ((lh?.p ?? 0) < minLowerPres && (rh?.p ?? 0) < minLowerPres) {
      return 'close_up';
    }
    return 'half_body';
  }

  return boxNorm && isFiniteNum(boxNorm.h) && boxNorm.h >= fullBodyH ? 'full_body' : 'half_body';
}

/**
 * 5. Select `foot_ref` landmark for a leg (`'left' | 'right'`) without requiring ankle.
 *    Supports 4 policies for empirical benchmarking:
 *      - 'filtered_foot_priority' (default, Spec_002 §3.2)
 *      - 'filtered_highest_v'
 *      - 'highest_v_raw' (M2 naive baseline)
 *      - 'ankle_only' (Spec_001 baseline)
 */
export function selectFootRef(landmarks, side, legConfig) {
  const prefOrder = legConfig.preferredOrder;
  const minFootV = reqNum(legConfig, 'minFootVisibility', 'pose.footRef');
  const minFootP = reqNum(legConfig, 'minFootPresence', 'pose.footRef');
  const ankleFallbackV = reqNum(legConfig, 'ankleFallbackMinVisibility', 'pose.footRef');
  const priorityMargin = reqNum(legConfig, 'footPriorityMargin', 'pose.footRef');
  const policy = legConfig.policy;
  if (!VALID_FOOT_POLICIES.has(policy)) {
    throw new TypeError(`Invalid or missing pose.footRef.policy: ${String(policy)}`);
  }
  const requireInFrame = Boolean(legConfig.requireInFrame);
  const effScore = (pt) => (isFiniteNum(pt.effectiveVis) ? pt.effectiveVis : Math.min(pt.v, pt.p));

  const rejected = {};
  const candidates = {};
  for (const kind of prefOrder) {
    const name = `${side}_${kind}`;
    const pt = landmarks?.[name] || null;
    candidates[kind] = pt;
  }

  if (policy === 'ankle_only') {
    const a = candidates.ankle;
    if (a && isFiniteNum(a.v) && isFiniteNum(a.p) && a.v >= ankleFallbackV) {
      return { joint: `${side}_ankle`, kind: 'ankle', point: a, fallbackUsed: false, rejected };
    }
    return { joint: null, kind: null, point: null, fallbackUsed: false, rejected: { ankle: 'low_v_or_missing' } };
  }

  if (policy === 'highest_v_raw') {
    let bestKind = null, bestPt = null, bestV = -1;
    for (const kind of prefOrder) {
      const pt = candidates[kind];
      if (!pt || !isFiniteNum(pt.v) || !isFiniteNum(pt.p)) continue;
      if (pt.v > bestV) {
        bestV = pt.v;
        bestKind = kind;
        bestPt = pt;
      }
    }
    if (!bestPt || bestV < Math.min(minFootV, ankleFallbackV)) {
      return { joint: null, kind: null, point: null, fallbackUsed: false, rejected };
    }
    return {
      joint: `${side}_${bestKind}`,
      kind: bestKind,
      point: bestPt,
      fallbackUsed: bestKind === 'ankle',
      rejected,
    };
  }

  // Filter missing / non-finite confidence / out-of-frame / low-presence / low-visibility points FIRST
  const valid = [];
  for (const kind of prefOrder) {
    const pt = candidates[kind];
    if (!pt) {
      rejected[kind] = 'missing';
      continue;
    }
    if (!isFiniteNum(pt.v) || !isFiniteNum(pt.p)) {
      rejected[kind] = 'invalid_confidence';
      continue;
    }
    if (requireInFrame && !pt.inFrame) {
      rejected[kind] = 'out_of_frame';
      continue;
    }
    if (pt.p < minFootP) {
      rejected[kind] = 'low_presence';
      continue;
    }
    const minVReq = kind === 'ankle' ? ankleFallbackV : minFootV;
    if (pt.v < minVReq) {
      rejected[kind] = 'low_visibility';
      continue;
    }
    valid.push({ kind, pt });
  }

  if (valid.length === 0) {
    return { joint: null, kind: null, point: null, fallbackUsed: false, rejected };
  }

  if (policy === 'filtered_highest_v') {
    valid.sort((a, b) => b.pt.v - a.pt.v);
    const chosen = valid[0];
    return {
      joint: `${side}_${chosen.kind}`,
      kind: chosen.kind,
      point: chosen.pt,
      fallbackUsed: chosen.kind === 'ankle',
      rejected,
    };
  }

  // Default: 'filtered_foot_priority' — rank by effectiveVis (min(v, p)) and prefer foot_index / heel within priorityMargin
  const nonAnkle = valid.filter((c) => c.kind !== 'ankle').sort((a, b) => effScore(b.pt) - effScore(a.pt));
  const ankleEntry = valid.find((c) => c.kind === 'ankle') || null;
  if (nonAnkle.length > 0) {
    const bestFoot = nonAnkle[0];
    if (!ankleEntry || effScore(bestFoot.pt) >= effScore(ankleEntry.pt) - priorityMargin) {
      return {
        joint: `${side}_${bestFoot.kind}`,
        kind: bestFoot.kind,
        point: bestFoot.pt,
        fallbackUsed: false,
        rejected,
      };
    }
  }
  const chosen = ankleEntry || nonAnkle[0];
  return {
    joint: `${side}_${chosen.kind}`,
    kind: chosen.kind,
    point: chosen.pt,
    fallbackUsed: chosen.kind === 'ankle',
    rejected,
  };
}

/**
 * 6. Infer posture base (`standing` | `sitting`) using 2-segment `hip_knee_foot_ref`.
 */
export function inferPostureBaseV2({ landmarks, frameScale, aspectRatio, subjectsConfig, poseConfig }) {
  if (!landmarks || Object.keys(landmarks).length === 0) return null;
  const minVis = reqNum(subjectsConfig, 'minPostureJointVisibility', 'subjects');
  const pw = reqObj(subjectsConfig, 'postureWeights', 'subjects');
  const wSitHipKneeDy = reqNum(pw, 'sitHipKneeDy', 'subjects.postureWeights');
  const wSitTorsoKneeRatio = reqNum(pw, 'sitTorsoKneeRatio', 'subjects.postureWeights');
  const wStandHipKnee = reqNum(pw, 'standHipKnee', 'subjects.postureWeights');
  const wSitThighAngle = reqNum(pw, 'sitThighAngle', 'subjects.postureWeights');
  const wStandThighAngle = reqNum(pw, 'standThighAngle', 'subjects.postureWeights');
  const wSitKneeAngle = reqNum(pw, 'sitKneeAngle', 'subjects.postureWeights');
  const wStandKneeAngle = reqNum(pw, 'standKneeAngle', 'subjects.postureWeights');
  const wSitLegTorsoRatio = reqNum(pw, 'sitLegTorsoRatio', 'subjects.postureWeights');
  const wStandLegTorsoRatio = reqNum(pw, 'standLegTorsoRatio', 'subjects.postureWeights');
  const ar = isFiniteNum(aspectRatio) && aspectRatio > 0 ? aspectRatio : 1;
  const footRefCfg = reqObj(poseConfig, 'footRef', 'pose');

  const avgPt = (names) => {
    let sx = 0, sy = 0, c = 0;
    for (const n of names) {
      const p = getPt(landmarks, n, minVis);
      if (p) { sx += p.x; sy += p.y; c += 1; }
    }
    return c > 0 ? { x: sx / c, y: sy / c } : null;
  };

  const shoulder = avgPt(['left_shoulder', 'right_shoulder']);
  if (!shoulder) return null;
  const hip = avgPt(['left_hip', 'right_hip']);
  const knee = avgPt(['left_knee', 'right_knee']);
  const lf = selectFootRef(landmarks, 'left', footRefCfg);
  const rf = selectFootRef(landmarks, 'right', footRefCfg);
  const footPts = [lf.point, rf.point].filter(Boolean);
  const footAvg = footPts.length > 0
    ? { x: footPts.reduce((s, p) => s + p.x, 0) / footPts.length, y: footPts.reduce((s, p) => s + p.y, 0) / footPts.length }
    : null;

  if (hip && knee) {
    let sitScore = 0, standScore = 0;
    const torsoDy = Math.abs(hip.y - shoulder.y);
    const hipKneeDy = Math.abs(knee.y - hip.y);

    if (hipKneeDy <= reqNum(subjectsConfig, 'sittingHipKneeDyMax', 'subjects')) {
      sitScore += wSitHipKneeDy;
    } else if (hipKneeDy < 1e-4 || torsoDy / hipKneeDy >= reqNum(subjectsConfig, 'sittingTorsoKneeRatioMin', 'subjects')) {
      sitScore += wSitTorsoKneeRatio;
    } else {
      standScore += wStandHipKnee;
    }

    const thighAngleDeg = Math.atan2(Math.abs(knee.x - hip.x) * ar, Math.max(hipKneeDy, 1e-5)) * RAD_TO_DEG;
    if (thighAngleDeg >= reqNum(subjectsConfig, 'sittingThighAngleMinDeg', 'subjects')) sitScore += wSitThighAngle;
    else standScore += wStandThighAngle;

    if (footAvg) {
      const angles = [];
      for (const [side, fr] of [['left', lf], ['right', rf]]) {
        const h = getPt(landmarks, `${side}_hip`, minVis);
        const k = getPt(landmarks, `${side}_knee`, minVis);
        if (h && k && fr.point) {
          const deg = interiorAngleDeg(h, k, fr.point, ar);
          if (deg !== null) angles.push(deg);
        }
      }
      if (angles.length > 0) {
        if (Math.min(...angles) <= reqNum(subjectsConfig, 'sittingKneeAngleMaxDeg', 'subjects')) sitScore += wSitKneeAngle;
        else standScore += wStandKneeAngle;
      }
      const legDy = Math.abs(footAvg.y - hip.y);
      if (torsoDy > 1e-4) {
        const ratio = legDy / torsoDy;
        if (ratio <= reqNum(subjectsConfig, 'sittingLegTorsoRatioMax', 'subjects')) sitScore += wSitLegTorsoRatio;
        else if (ratio >= reqNum(subjectsConfig, 'standingLegTorsoRatioMin', 'subjects')) standScore += wStandLegTorsoRatio;
      }
    }
    return sitScore > standScore ? 'sitting' : 'standing';
  }

  const ls = getPt(landmarks, 'left_shoulder', minVis);
  const rs = getPt(landmarks, 'right_shoulder', minVis);
  if (ls && rs && footAvg) {
    const sSpan = Math.max(distAspect(ls, rs, ar), 1e-4);
    if (Math.abs(footAvg.y - shoulder.y) / sSpan >= reqNum(subjectsConfig, 'standingFullSpanShoulderRatio', 'subjects')) {
      return 'standing';
    }
  }
  if (frameScale === 'half_body' || frameScale === 'close_up' || frameScale === null) {
    return subjectsConfig.defaultUpperBodyPosture;
  }
  return subjectsConfig.defaultUpperBodyPosture;
}

/**
 * 7. Scale-aware average visibility across joints relevant to `frameScale`.
 */
export function computeScaleAwareVisibilityV2(landmarks, frameScale) {
  if (!landmarks || typeof landmarks !== 'object') return 0;
  const keys = SCALE_VISIBILITY_KEYS[frameScale] || CORE_POSE_JOINT_KEYS;
  let sum = 0, count = 0;
  for (const k of keys) {
    const pt = landmarks[k];
    if (pt && isFiniteNum(pt.effectiveVis)) {
      sum += clamp(pt.effectiveVis, 0, 1);
      count += 1;
    }
  }
  return count > 0 ? clamp(sum / count, 0, 1) : 0;
}

/**
 * Optional behind-head occlusion heuristic (evaluated empirically in M4; default disabled in config).
 */

export { mirrorLandmarkMapX, getPt, reqNum, reqObj, clamp, distAspect, midpoint, interiorAngleDeg, angleFromDownDeg, signedAngleFromDownDeg };
