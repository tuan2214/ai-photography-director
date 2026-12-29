/**
 * Layer 4 — Pure 2D Portrait Biomechanical Pose Metrics & Natural Posture Scorer.
 *
 * Computes 16 aspect-ratio compensated 2D pose metrics plus a `postureQuality`
 * breakdown (`naturalPoseScore`, `isStiffFrontOn`, `subScores`, `cues`).
 * Zero DOM dependencies, zero hardcoded tuning thresholds.
 */

import {
  selectFootRef,
  mirrorLandmarkMapX,
  getPt,
  reqNum,
  reqObj,
  distAspect,
  angleFromDownDeg,
  signedAngleFromDownDeg,
} from '../layer2/poseLandmarksV2.js';
const RAD_TO_DEG = 180 / Math.PI;

function clamp(value, min, max) {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function getValidPoint(landmarks2D, name, minVisibility = 0) {
  const pt = landmarks2D?.[name];
  if (
    !pt ||
    !Number.isFinite(pt.x) ||
    !Number.isFinite(pt.y) ||
    !Number.isFinite(pt.v) ||
    pt.v < minVisibility
  ) {
    return null;
  }
  return pt;
}

function midpoint(a, b) {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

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
 * Score how close `value` sits inside `[min, max]` with smooth linear falloff outside.
 * @param {number | null} value
 * @param {[number, number]} range
 * @returns {number | null}
 */
function scoreInRange(value, range) {
  if (!Number.isFinite(value) || !Array.isArray(range) || range.length !== 2) return null;
  const [min, max] = range;
  if (value >= min && value <= max) return 1;
  const span = Math.max(max - min, 1);
  const dist = value < min ? min - value : value - max;
  return clamp(1 - dist / span, 0, 1);
}

/**
 * Compute angle (deg) of upper arm segment relative to straight downward vertical.
 * @param {{ x: number, y: number }} shoulder
 * @param {{ x: number, y: number }} elbow
 * @param {number} aspectRatio
 * @returns {number | null}
 */
function armRaiseDeg(shoulder, elbow, aspectRatio) {
  const dx = (elbow.x - shoulder.x) * aspectRatio;
  const dy = elbow.y - shoulder.y;
  const mag = Math.hypot(dx, dy);
  if (mag < 1e-6) return null;
  return Math.acos(clamp(dy / mag, -1, 1)) * RAD_TO_DEG;
}

/**
 * Compute 16 aspect-ratio compensated 2D portrait metrics and natural posture quality.
 *
 * @param {Record<string, { x: number, y: number, v: number }> | null} landmarks2D
 * @param {{
 *   aspectRatio?: number,
 *   minJointVisibility?: number,
 *   poseConfig: Record<string, any>
 * }} params
 */
export function computePoseMetrics(
  landmarks2D,
  { aspectRatio = 1, minJointVisibility = 0, poseConfig } = {}
) {
  if (!poseConfig || typeof poseConfig !== 'object') {
    throw new TypeError('poseConfig is required for computePoseMetrics');
  }

  const ar = Number.isFinite(aspectRatio) && aspectRatio > 0 ? aspectRatio : 1;
  const nominalRatio = poseConfig.nominalShoulderTorsoRatio;
  if (!Number.isFinite(nominalRatio) || nominalRatio <= 0) {
    throw new TypeError('poseConfig.nominalShoulderTorsoRatio must be a positive finite number');
  }

  const ls = getValidPoint(landmarks2D, 'left_shoulder', minJointVisibility);
  const rs = getValidPoint(landmarks2D, 'right_shoulder', minJointVisibility);
  const le = getValidPoint(landmarks2D, 'left_elbow', minJointVisibility);
  const re = getValidPoint(landmarks2D, 'right_elbow', minJointVisibility);
  const lw = getValidPoint(landmarks2D, 'left_wrist', minJointVisibility);
  const rw = getValidPoint(landmarks2D, 'right_wrist', minJointVisibility);
  const lh = getValidPoint(landmarks2D, 'left_hip', minJointVisibility);
  const rh = getValidPoint(landmarks2D, 'right_hip', minJointVisibility);
  const lk = getValidPoint(landmarks2D, 'left_knee', minJointVisibility);
  const rk = getValidPoint(landmarks2D, 'right_knee', minJointVisibility);
  const la = getValidPoint(landmarks2D, 'left_ankle', minJointVisibility);
  const ra = getValidPoint(landmarks2D, 'right_ankle', minJointVisibility);
  const nose = getValidPoint(landmarks2D, 'nose', minJointVisibility);
  const lEye = getValidPoint(landmarks2D, 'left_eye', minJointVisibility);
  const rEye = getValidPoint(landmarks2D, 'right_eye', minJointVisibility);
  const lEar = getValidPoint(landmarks2D, 'left_ear', minJointVisibility);
  const rEar = getValidPoint(landmarks2D, 'right_ear', minJointVisibility);

  const shoulderWidth =
    ls && rs ? Math.hypot((ls.x - rs.x) * ar, ls.y - rs.y) : null;
  const midS = ls && rs ? midpoint(ls, rs) : null;
  const midH = lh && rh ? midpoint(lh, rh) : null;
  const torsoHeight =
    midS && midH ? Math.hypot((midS.x - midH.x) * ar, midS.y - midH.y) : null;

  // 1. shoulderYawDeg
  let shoulderYawDeg = null;
  if (ls && rs) {
    if (torsoHeight !== null && torsoHeight > 1e-6 && shoulderWidth !== null) {
      const cosRatio = clamp(shoulderWidth / (torsoHeight * nominalRatio), 0, 1);
      shoulderYawDeg = Math.acos(cosRatio) * RAD_TO_DEG;
    } else {
      shoulderYawDeg = Math.abs(
        Math.atan2(rs.y - ls.y, Math.max(Math.abs(rs.x - ls.x) * ar, 1e-6)) * RAD_TO_DEG
      );
    }
  }

  // 2. shoulderTiltDeg (signed)
  const shoulderTiltDeg =
    ls && rs ? Math.atan2(ls.y - rs.y, (ls.x - rs.x) * ar) * RAD_TO_DEG : null;

  // 3. torsoLeanDeg (signed: + leans right in image space)
  let torsoLeanDeg = null;
  if (midS && midH) {
    const dx = (midS.x - midH.x) * ar;
    const dy = midH.y - midS.y;
    torsoLeanDeg = Math.atan2(dx, Math.max(Math.abs(dy), 1e-6)) * RAD_TO_DEG;
  }

  // 4. headTiltDeg (signed)
  let headTiltDeg = null;
  const hLeft = lEye && rEye ? lEye : lEar && rEar ? lEar : null;
  const hRight = lEye && rEye ? rEye : lEar && rEar ? rEar : null;
  if (hLeft && hRight) {
    const dx = (hLeft.x - hRight.x) * ar;
    const dy = hLeft.y - hRight.y;
    let deg = Math.atan2(dy, Math.abs(dx) < 1e-6 ? 1e-6 : dx) * RAD_TO_DEG;
    if (deg > 90) deg -= 180;
    if (deg < -90) deg += 180;
    headTiltDeg = deg;
  }

  // 5. headYawRatio (0 = front, >0 = turned)
  let headYawRatio = null;
  if (nose) {
    const a = lEar || lEye;
    const b = rEar || rEye;
    if (a && b) {
      const span = Math.abs(a.x - b.x);
      if (span > 1e-4) {
        headYawRatio = Math.abs(nose.x - (a.x + b.x) / 2) / span;
      }
    }
  }

  // 6. chinPitchRatio (positive = chin down relative to ear line / eye-nose baseline)
  let chinPitchRatio = null;
  if (nose) {
    const eyeRef = lEye && rEye ? midpoint(lEye, rEye) : null;
    const earRef = lEar && rEar ? midpoint(lEar, rEar) : null;
    if (eyeRef && earRef && shoulderWidth && shoulderWidth > 1e-4) {
      chinPitchRatio = (nose.y - earRef.y) / shoulderWidth;
    } else if (eyeRef && lEye && rEye) {
      const eyeSpan = Math.max(Math.hypot((lEye.x - rEye.x) * ar, lEye.y - rEye.y), 1e-4);
      chinPitchRatio = (nose.y - eyeRef.y) / eyeSpan;
    }
  }

  // 7–8. elbow angles
  const leftElbowAngleDeg = ls && le && lw ? interiorAngleDeg(ls, le, lw, ar) : null;
  const rightElbowAngleDeg = rs && re && rw ? interiorAngleDeg(rs, re, rw, ar) : null;

  // 9–10. arm raise angles (deg from straight down)
  const leftArmRaiseDeg = ls && le ? armRaiseDeg(ls, le, ar) : null;
  const rightArmRaiseDeg = rs && re ? armRaiseDeg(rs, re, ar) : null;

  // 11–12. wrist height ratio (0 = shoulder level, 1 = hip level, <0 = above shoulder)
  let leftWristHeightRatio = null;
  let rightWristHeightRatio = null;
  if (lw && midS && midH && Math.abs(midH.y - midS.y) > 1e-4) {
    leftWristHeightRatio = (lw.y - midS.y) / (midH.y - midS.y);
  }
  if (rw && midS && midH && Math.abs(midH.y - midS.y) > 1e-4) {
    rightWristHeightRatio = (rw.y - midS.y) / (midH.y - midS.y);
  }

  // 13–14. knee angles
  const leftKneeAngleDeg = lh && lk && la ? interiorAngleDeg(lh, lk, la, ar) : null;
  const rightKneeAngleDeg = rh && rk && ra ? interiorAngleDeg(rh, rk, ra, ar) : null;

  // 15. hipShiftRatio (contrapposto / S-curve offset between mid-hip and mid-shoulder normalized by shoulder width)
  let hipShiftRatio = null;
  if (midS && midH && shoulderWidth && shoulderWidth > 1e-4) {
    hipShiftRatio = Math.abs((midH.x - midS.x) * ar) / shoulderWidth;
  }

  // 16. stanceWidthRatio (ankle distance / shoulder width)
  let stanceWidthRatio = null;
  if (la && ra && shoulderWidth && shoulderWidth > 1e-4) {
    const ankleDist = Math.hypot((la.x - ra.x) * ar, la.y - ra.y);
    stanceWidthRatio = ankleDist / shoulderWidth;
  }

  // Posture quality evaluation (0..1 naturalScore + stiff-front-on detection + cues)
  const cues = [];
  const shoulderScore = scoreInRange(shoulderYawDeg, poseConfig.idealShoulderYawRange);
  if (shoulderYawDeg !== null && shoulderYawDeg < poseConfig.stiffShoulderYawMaxDeg) {
    cues.push('rotate_shoulders_3_4');
  }

  const armScores = [
    scoreInRange(leftArmRaiseDeg, poseConfig.idealArmRaiseRange),
    scoreInRange(rightArmRaiseDeg, poseConfig.idealArmRaiseRange),
    scoreInRange(leftElbowAngleDeg, poseConfig.idealElbowBendRange),
    scoreInRange(rightElbowAngleDeg, poseConfig.idealElbowBendRange),
  ].filter((v) => v !== null);
  const armRelaxation =
    armScores.length > 0 ? armScores.reduce((a, b) => a + b, 0) / armScores.length : null;

  const armsPinned =
    (leftArmRaiseDeg === null || leftArmRaiseDeg <= poseConfig.stiffArmRaiseMaxDeg) &&
    (rightArmRaiseDeg === null || rightArmRaiseDeg <= poseConfig.stiffArmRaiseMaxDeg) &&
    (leftElbowAngleDeg === null || leftElbowAngleDeg >= poseConfig.stiffElbowStraightMinDeg) &&
    (rightElbowAngleDeg === null || rightElbowAngleDeg >= poseConfig.stiffElbowStraightMinDeg);
  if (armScores.length > 0 && armsPinned) {
    cues.push('relax_arms');
  }

  const headBalance =
    headTiltDeg !== null
      ? Math.abs(headTiltDeg) <= poseConfig.idealHeadTiltMaxDeg
        ? 1
        : clamp(
            1 - (Math.abs(headTiltDeg) - poseConfig.idealHeadTiltMaxDeg) / Math.max(poseConfig.idealHeadTiltMaxDeg, 1),
            0,
            1
          )
      : null;

  const torsoStability =
    torsoLeanDeg !== null
      ? Math.abs(torsoLeanDeg) <= poseConfig.idealTorsoLeanMaxDeg
        ? 1
        : clamp(
            1 - (Math.abs(torsoLeanDeg) - poseConfig.idealTorsoLeanMaxDeg) / Math.max(poseConfig.idealTorsoLeanMaxDeg, 1),
            0,
            1
          )
      : null;

  const lowerScores = [
    scoreInRange(stanceWidthRatio, poseConfig.idealStanceWidthRange),
    scoreInRange(hipShiftRatio, poseConfig.idealHipShiftRange),
  ].filter((v) => v !== null);
  const lowerBodyBalance =
    lowerScores.length > 0 ? lowerScores.reduce((a, b) => a + b, 0) / lowerScores.length : null;
  if (hipShiftRatio !== null && hipShiftRatio < poseConfig.stiffHipShiftMax) {
    cues.push('shift_hip_weight');
  }

  const subScores = {
    shoulderAngle: shoulderScore,
    armRelaxation,
    headBalance,
    torsoStability,
    lowerBodyBalance,
  };

  const w = poseConfig.naturalScoreWeights;
  let weightedSum = 0;
  let totalWeight = 0;
  for (const [key, scoreVal] of Object.entries(subScores)) {
    if (scoreVal !== null && Number.isFinite(w[key]) && w[key] > 0) {
      weightedSum += scoreVal * w[key];
      totalWeight += w[key];
    }
  }
  const naturalPoseScore = totalWeight > 0 ? clamp(weightedSum / totalWeight, 0, 1) : 0;

  const isStiffFrontOn =
    shoulderYawDeg !== null &&
    shoulderYawDeg < poseConfig.stiffShoulderYawMaxDeg &&
    armsPinned &&
    (hipShiftRatio === null || hipShiftRatio < poseConfig.stiffHipShiftMax);

  return {
    shoulderYawDeg,
    shoulderTiltDeg,
    torsoLeanDeg,
    headTiltDeg,
    headYawRatio,
    chinPitchRatio,
    leftElbowAngleDeg,
    rightElbowAngleDeg,
    leftArmRaiseDeg,
    rightArmRaiseDeg,
    leftWristHeightRatio,
    rightWristHeightRatio,
    leftKneeAngleDeg,
    rightKneeAngleDeg,
    hipShiftRatio,
    stanceWidthRatio,
    postureQuality: {
      naturalPoseScore,
      isStiffFrontOn,
      subScores,
      cues,
    },
  };
}

// --- M4 Extended Arm Occlusion & 2-Segment Leg (`hip_knee_foot_ref`) Metrics ---
const EPS = 1e-6;
const VALID_NORM_METHODS = new Set(['frame_height', 'torso_height', 'avg_thigh_length']);
function isFiniteNum(v) { return typeof v === 'number' && Number.isFinite(v); }

export const RATIO_RULE_SET = new Set([
  'head_yaw_ratio',
  'chin_pitch_ratio',
  'left_wrist_height_ratio',
  'right_wrist_height_ratio',
  'left_elbow_rel_shoulder_y',
  'right_elbow_rel_shoulder_y',
  'left_elbow_to_head_dist',
  'right_elbow_to_head_dist',
  'hip_shift_ratio',
  'stance_width_ratio',
  'knee_height_diff',
  'knee_height_diff_frame',
  'knee_height_diff_torso',
  'knee_height_diff_thigh',
]);

export const SEGMENT_RULE_REQUIRED_JOINTS = Object.freeze({
  left_elbow_angle: Object.freeze(['left_shoulder', 'left_elbow', 'left_wrist']),
  right_elbow_angle: Object.freeze(['right_shoulder', 'right_elbow', 'right_wrist']),
  left_upper_arm_angle: Object.freeze(['left_shoulder', 'left_elbow']),
  right_upper_arm_angle: Object.freeze(['right_shoulder', 'right_elbow']),
  left_upper_arm_signed_deg: Object.freeze(['left_shoulder', 'left_elbow']),
  right_upper_arm_signed_deg: Object.freeze(['right_shoulder', 'right_elbow']),
  left_arm_raise_deg: Object.freeze(['left_shoulder', 'left_elbow']),
  right_arm_raise_deg: Object.freeze(['right_shoulder', 'right_elbow']),
  left_elbow_rel_shoulder_y: Object.freeze(['left_shoulder', 'left_elbow', 'left_hip', 'right_hip']),
  right_elbow_rel_shoulder_y: Object.freeze(['right_shoulder', 'right_elbow', 'left_hip', 'right_hip']),
  left_elbow_to_head_dist: Object.freeze(['left_elbow', 'nose']),
  right_elbow_to_head_dist: Object.freeze(['right_elbow', 'nose']),
  left_wrist_height_ratio: Object.freeze(['left_wrist', 'left_shoulder', 'right_shoulder', 'left_hip', 'right_hip']),
  right_wrist_height_ratio: Object.freeze(['right_wrist', 'left_shoulder', 'right_shoulder', 'left_hip', 'right_hip']),
  left_thigh_angle: Object.freeze(['left_hip', 'left_knee']),
  right_thigh_angle: Object.freeze(['right_hip', 'right_knee']),
  thigh_spread_angle: Object.freeze(['left_hip', 'left_knee', 'right_hip', 'right_knee']),
  knee_height_diff: Object.freeze(['left_knee', 'right_knee']),
  left_lower_leg_angle: Object.freeze(['left_knee']),
  right_lower_leg_angle: Object.freeze(['right_knee']),
  left_knee_angle_foot_ref: Object.freeze(['left_hip', 'left_knee']),
  right_knee_angle_foot_ref: Object.freeze(['right_hip', 'right_knee']),
  left_knee_angle: Object.freeze(['left_hip', 'left_knee', 'left_ankle']),
  right_knee_angle: Object.freeze(['right_hip', 'right_knee', 'right_ankle']),
});

export function detectBehindHeadArm(landmarks, side, { aspectRatio, occConfig }) {
  const ar = isFiniteNum(aspectRatio) && aspectRatio > 0 ? aspectRatio : 1;
  const s = landmarks?.[`${side}_shoulder`];
  const e = landmarks?.[`${side}_elbow`];
  const w = landmarks?.[`${side}_wrist`];
  const lEar = landmarks?.left_ear;
  const rEar = landmarks?.right_ear;
  const nose = landmarks?.nose;
  if (!s || !e || !w || !nose) {
    return { triggered: false, geometryMatch: false, zBehindEar: false, wristHeadDistNorm: null, upperArmDeg: null, zDelta: null };
  }
  const headCenter = lEar && rEar
    ? { x: (lEar.x + rEar.x) / 2, y: (lEar.y + rEar.y + nose.y) / 3 }
    : { x: nose.x, y: nose.y };
  const ls = landmarks?.left_shoulder, rs = landmarks?.right_shoulder;
  const earSpan = lEar && rEar ? distAspect(lEar, rEar, ar) : 0;
  const fallbackSpan = ls && rs ? distAspect(ls, rs, ar) * reqNum(occConfig, 'headWidthShoulderFallbackRatio', 'pose.occlusion') : 0;
  const headWidth = Math.max(earSpan, fallbackSpan, reqNum(occConfig, 'headWidthMinNorm', 'pose.occlusion'));
  const wristHeadDistNorm = distAspect(w, headCenter, ar) / headWidth;
  const upperArmDeg = angleFromDownDeg(s, e, ar);
  const earRef = landmarks?.[`${side}_ear`] || lEar || rEar;
  const zDelta = earRef ? w.z - earRef.z : null;
  const wristDistMax = reqNum(occConfig, 'behindHeadWristDistMax', 'pose.occlusion');
  const elbowMinDeg = reqNum(occConfig, 'behindHeadElbowRaiseMinDeg', 'pose.occlusion');
  const minZBehind = reqNum(occConfig, 'behindHeadMinZBehindEar', 'pose.occlusion');

  const geometryMatch =
    wristHeadDistNorm <= wristDistMax &&
    upperArmDeg !== null &&
    upperArmDeg >= elbowMinDeg &&
    w.y <= s.y;
  const zBehindEar = zDelta !== null && zDelta >= minZBehind;
  return {
    triggered: geometryMatch && zBehindEar,
    geometryMatch,
    zBehindEar,
    wristHeadDistNorm,
    upperArmDeg,
    zDelta,
  };
}

/**
 * 8. Extended Spec_001 + Spec_002 §3 Pose Metrics (upper arm fallback + 2-segment `hip_knee_foot_ref`).
 */
export function computeExtendedPoseMetrics(landmarks, { aspectRatio = 1, mirrorX = false, subjectsConfig, poseConfig }) {
  const ar = isFiniteNum(aspectRatio) && aspectRatio > 0 ? aspectRatio : 1;
  const minVis = reqNum(subjectsConfig, 'minJointVisibility', 'subjects');
  const nominalRatio = reqNum(poseConfig, 'nominalShoulderTorsoRatio', 'pose');
  const footRefCfg = reqObj(poseConfig, 'footRef', 'pose');
  const khdCfg = reqObj(poseConfig, 'kneeHeightDiff', 'pose');
  const occCfg = reqObj(poseConfig, 'occlusion', 'pose');
  landmarks =
    mirrorX && landmarks && typeof landmarks === 'object'
      ? mirrorLandmarkMapX(landmarks)
      : landmarks || {};

  const ls = getPt(landmarks, 'left_shoulder', minVis);
  const rs = getPt(landmarks, 'right_shoulder', minVis);
  const le = getPt(landmarks, 'left_elbow', minVis);
  const re = getPt(landmarks, 'right_elbow', minVis);
  const lw = getPt(landmarks, 'left_wrist', minVis);
  const rw = getPt(landmarks, 'right_wrist', minVis);
  const lh = getPt(landmarks, 'left_hip', minVis);
  const rh = getPt(landmarks, 'right_hip', minVis);
  const lk = getPt(landmarks, 'left_knee', reqNum(khdCfg, 'minKneeVisibility', 'pose.kneeHeightDiff'));
  const rk = getPt(landmarks, 'right_knee', reqNum(khdCfg, 'minKneeVisibility', 'pose.kneeHeightDiff'));
  const la = getPt(landmarks, 'left_ankle', minVis);
  const ra = getPt(landmarks, 'right_ankle', minVis);
  const nose = getPt(landmarks, 'nose', minVis);
  const lEye = getPt(landmarks, 'left_eye', minVis);
  const rEye = getPt(landmarks, 'right_eye', minVis);
  const lEar = getPt(landmarks, 'left_ear', minVis);
  const rEar = getPt(landmarks, 'right_ear', minVis);

  const midS = ls && rs ? midpoint(ls, rs) : null;
  const midH = lh && rh ? midpoint(lh, rh) : null;
  const shoulderWidth = ls && rs ? distAspect(ls, rs, ar) : null;
  const torsoHeight = midS && midH ? distAspect(midS, midH, ar) : null;
  const torsoDy = midS && midH ? Math.abs(midH.y - midS.y) : null;

  // Head width for elbow_to_head_dist
  const earSpan = lEar && rEar ? distAspect(lEar, rEar, ar) : 0;
  const headWidth = Math.max(
    earSpan,
    shoulderWidth ? shoulderWidth * reqNum(occCfg, 'headWidthShoulderFallbackRatio', 'pose.occlusion') : 0,
    reqNum(occCfg, 'headWidthMinNorm', 'pose.occlusion')
  );
  const headCenter = lEar && rEar && nose
    ? { x: (lEar.x + rEar.x) / 2, y: (lEar.y + rEar.y + nose.y) / 3 }
    : nose || (lEar && rEar ? midpoint(lEar, rEar) : null);

  // Spec_001 core metrics
  let shoulderYawDeg = null;
  if (ls && rs) {
    if (torsoHeight && torsoHeight > EPS && shoulderWidth !== null) {
      shoulderYawDeg = Math.acos(clamp(shoulderWidth / (torsoHeight * nominalRatio), 0, 1)) * RAD_TO_DEG;
    } else {
      shoulderYawDeg = Math.abs(Math.atan2(rs.y - ls.y, Math.max(Math.abs(rs.x - ls.x) * ar, EPS)) * RAD_TO_DEG);
    }
  }
  const shoulderTiltDeg = ls && rs ? Math.atan2(ls.y - rs.y, (ls.x - rs.x) * ar) * RAD_TO_DEG : null;
  const torsoLeanDeg = midS && midH
    ? Math.atan2((midS.x - midH.x) * ar, Math.max(Math.abs(midH.y - midS.y), EPS)) * RAD_TO_DEG
    : null;

  let headTiltDeg = null;
  const hL = lEye && rEye ? lEye : lEar && rEar ? lEar : null;
  const hR = lEye && rEye ? rEye : lEar && rEar ? rEar : null;
  if (hL && hR) {
    const dx = (hL.x - hR.x) * ar;
    let deg = Math.atan2(hL.y - hR.y, Math.abs(dx) < EPS ? EPS : dx) * RAD_TO_DEG;
    if (deg > 90) deg -= 180;
    if (deg < -90) deg += 180;
    headTiltDeg = deg;
  }

  let headYawRatio = null;
  if (nose) {
    const a = lEar || lEye, b = rEar || rEye;
    if (a && b) {
      const span = Math.abs(a.x - b.x);
      if (span > 1e-4) headYawRatio = Math.abs(nose.x - (a.x + b.x) / 2) / span;
    }
  }

  let chinPitchRatio = null;
  if (nose) {
    const eyeRef = lEye && rEye ? midpoint(lEye, rEye) : null;
    const earRef = lEar && rEar ? midpoint(lEar, rEar) : null;
    if (eyeRef && earRef && shoulderWidth && shoulderWidth > 1e-4) {
      chinPitchRatio = (nose.y - earRef.y) / shoulderWidth;
    } else if (eyeRef && lEye && rEye) {
      chinPitchRatio = (nose.y - eyeRef.y) / Math.max(distAspect(lEye, rEye, ar), 1e-4);
    }
  }

  // Arm metrics (primary elbow + fallback shoulder -> elbow)
  const leftElbowAngleDeg = ls && le && lw ? interiorAngleDeg(ls, le, lw, ar) : null;
  const rightElbowAngleDeg = rs && re && rw ? interiorAngleDeg(rs, re, rw, ar) : null;
  const leftUpperArmAngleDeg = ls && le ? angleFromDownDeg(ls, le, ar) : null;
  const rightUpperArmAngleDeg = rs && re ? angleFromDownDeg(rs, re, ar) : null;
  const leftUpperArmSignedDeg = ls && le ? signedAngleFromDownDeg(ls, le, ar) : null;
  const rightUpperArmSignedDeg = rs && re ? signedAngleFromDownDeg(rs, re, ar) : null;

  const leftElbowRelShoulderY = ls && le && torsoDy && torsoDy > 1e-4 ? (le.y - ls.y) / torsoDy : null;
  const rightElbowRelShoulderY = rs && re && torsoDy && torsoDy > 1e-4 ? (re.y - rs.y) / torsoDy : null;
  const leftElbowToHeadDist = le && headCenter ? distAspect(le, headCenter, ar) / headWidth : null;
  const rightElbowToHeadDist = re && headCenter ? distAspect(re, headCenter, ar) / headWidth : null;

  const leftWristHeightRatio = lw && midS && midH && Math.abs(midH.y - midS.y) > 1e-4
    ? (lw.y - midS.y) / (midH.y - midS.y) : null;
  const rightWristHeightRatio = rw && midS && midH && Math.abs(midH.y - midS.y) > 1e-4
    ? (rw.y - midS.y) / (midH.y - midS.y) : null;

  // 2-Segment Leg Model (`hip_knee_foot_ref`)
  const minKneePres = reqNum(khdCfg, 'minKneePresence', 'pose.kneeHeightDiff');
  const minDenom = reqNum(khdCfg, 'minDenom', 'pose.kneeHeightDiff');
  const lkLeg = lk && lk.p >= minKneePres ? lk : null;
  const rkLeg = rk && rk.p >= minKneePres ? rk : null;

  const leftThighAngleDeg = lh && lkLeg ? angleFromDownDeg(lh, lkLeg, ar) : null;
  const rightThighAngleDeg = rh && rkLeg ? angleFromDownDeg(rh, rkLeg, ar) : null;

  let thighSpreadAngleDeg = null;
  if (lh && lkLeg && rh && rkLeg) {
    const ux = (lkLeg.x - lh.x) * ar, uy = lkLeg.y - lh.y;
    const vx = (rkLeg.x - rh.x) * ar, vy = rkLeg.y - rh.y;
    const mu = Math.hypot(ux, uy), mv = Math.hypot(vx, vy);
    if (mu > EPS && mv > EPS) {
      thighSpreadAngleDeg = Math.acos(clamp((ux * vx + uy * vy) / (mu * mv), -1, 1)) * RAD_TO_DEG;
    }
  }

  // All 3 knee_height_diff normalization denominators
  const rawKneeDy = lkLeg && rkLeg ? Math.abs(lkLeg.y - rkLeg.y) : null;
  const thighLens = [];
  if (lh && lkLeg) thighLens.push(distAspect(lh, lkLeg, ar));
  if (rh && rkLeg) thighLens.push(distAspect(rh, rkLeg, ar));
  const avgThighLen = thighLens.length > 0 ? thighLens.reduce((a, b) => a + b, 0) / thighLens.length : null;

  const kneeHeightDiffAll = {
    frame_height: rawKneeDy,
    torso_height: rawKneeDy !== null && torsoHeight !== null && torsoHeight >= minDenom ? rawKneeDy / torsoHeight : null,
    avg_thigh_length: rawKneeDy !== null && avgThighLen !== null && avgThighLen >= minDenom ? rawKneeDy / avgThighLen : null,
  };
  const normMethod = khdCfg.normMethod;
  if (!VALID_NORM_METHODS.has(normMethod)) {
    throw new TypeError(`Invalid or missing pose.kneeHeightDiff.normMethod: ${String(normMethod)}`);
  }
  const kneeHeightDiff = kneeHeightDiffAll[normMethod] ?? null;

  // Segment 2: knee -> foot_ref
  const leftFootRef = selectFootRef(landmarks, 'left', footRefCfg);
  const rightFootRef = selectFootRef(landmarks, 'right', footRefCfg);

  const leftLowerLegAngleDeg = lkLeg && leftFootRef.point ? signedAngleFromDownDeg(lkLeg, leftFootRef.point, ar) : null;
  const rightLowerLegAngleDeg = rkLeg && rightFootRef.point ? signedAngleFromDownDeg(rkLeg, rightFootRef.point, ar) : null;
  const leftKneeAngleFootRefDeg = lh && lkLeg && leftFootRef.point ? interiorAngleDeg(lh, lkLeg, leftFootRef.point, ar) : null;
  const rightKneeAngleFootRefDeg = rh && rkLeg && rightFootRef.point ? interiorAngleDeg(rh, rkLeg, rightFootRef.point, ar) : null;

  // Ankle-only reference for Spec_001 compatibility and M4 comparison
  const leftKneeAngleDeg = lh && lk && la ? interiorAngleDeg(lh, lk, la, ar) : null;
  const rightKneeAngleDeg = rh && rk && ra ? interiorAngleDeg(rh, rk, ra, ar) : null;
  const leftLowerLegAngleAnkleDeg = lkLeg && la ? signedAngleFromDownDeg(lkLeg, la, ar) : null;
  const rightLowerLegAngleAnkleDeg = rkLeg && ra ? signedAngleFromDownDeg(rkLeg, ra, ar) : null;

  const hipShiftRatio = midS && midH && shoulderWidth && shoulderWidth > 1e-4
    ? Math.abs((midH.x - midS.x) * ar) / shoulderWidth : null;
  const stanceFootL = leftFootRef.point || la;
  const stanceFootR = rightFootRef.point || ra;
  const stanceWidthRatio = stanceFootL && stanceFootR && shoulderWidth && shoulderWidth > 1e-4
    ? distAspect(stanceFootL, stanceFootR, ar) / shoulderWidth : null;

  return {
    shoulderYawDeg,
    shoulderTiltDeg,
    torsoLeanDeg,
    headTiltDeg,
    headYawRatio,
    chinPitchRatio,
    leftElbowAngleDeg,
    rightElbowAngleDeg,
    leftArmRaiseDeg: leftUpperArmAngleDeg,
    rightArmRaiseDeg: rightUpperArmAngleDeg,
    leftUpperArmAngleDeg,
    rightUpperArmAngleDeg,
    leftUpperArmSignedDeg,
    rightUpperArmSignedDeg,
    leftElbowRelShoulderY,
    rightElbowRelShoulderY,
    leftElbowToHeadDist,
    rightElbowToHeadDist,
    leftWristHeightRatio,
    rightWristHeightRatio,
    leftThighAngleDeg,
    rightThighAngleDeg,
    thighSpreadAngleDeg,
    kneeHeightDiff,
    kneeHeightDiffAll,
    leftLowerLegAngleDeg,
    rightLowerLegAngleDeg,
    leftLowerLegAngleAnkleDeg,
    rightLowerLegAngleAnkleDeg,
    leftKneeAngleFootRefDeg,
    rightKneeAngleFootRefDeg,
    leftKneeAngleDeg,
    rightKneeAngleDeg,
    hipShiftRatio,
    stanceWidthRatio,
    footRef: {
      left: leftFootRef,
      right: rightFootRef,
    },
  };
}

function getMetricValueByRule(rule, metrics, unsigned = false) {
  const map = {
    shoulder_yaw_deg: metrics.shoulderYawDeg,
    shoulder_tilt_deg: metrics.shoulderTiltDeg,
    torso_lean_deg: metrics.torsoLeanDeg,
    head_tilt_deg: metrics.headTiltDeg,
    head_yaw_ratio: metrics.headYawRatio,
    chin_pitch_ratio: metrics.chinPitchRatio,
    left_elbow_angle: metrics.leftElbowAngleDeg,
    right_elbow_angle: metrics.rightElbowAngleDeg,
    left_arm_raise_deg: metrics.leftArmRaiseDeg,
    right_arm_raise_deg: metrics.rightArmRaiseDeg,
    left_upper_arm_angle: metrics.leftUpperArmAngleDeg,
    right_upper_arm_angle: metrics.rightUpperArmAngleDeg,
    left_upper_arm_signed_deg: metrics.leftUpperArmSignedDeg,
    right_upper_arm_signed_deg: metrics.rightUpperArmSignedDeg,
    left_elbow_rel_shoulder_y: metrics.leftElbowRelShoulderY,
    right_elbow_rel_shoulder_y: metrics.rightElbowRelShoulderY,
    left_elbow_to_head_dist: metrics.leftElbowToHeadDist,
    right_elbow_to_head_dist: metrics.rightElbowToHeadDist,
    left_wrist_height_ratio: metrics.leftWristHeightRatio,
    right_wrist_height_ratio: metrics.rightWristHeightRatio,
    left_thigh_angle: metrics.leftThighAngleDeg,
    right_thigh_angle: metrics.rightThighAngleDeg,
    thigh_spread_angle: metrics.thighSpreadAngleDeg,
    knee_height_diff: metrics.kneeHeightDiff,
    knee_height_diff_frame: metrics.kneeHeightDiffAll?.frame_height,
    knee_height_diff_torso: metrics.kneeHeightDiffAll?.torso_height,
    knee_height_diff_thigh: metrics.kneeHeightDiffAll?.avg_thigh_length,
    left_lower_leg_angle: metrics.leftLowerLegAngleDeg,
    right_lower_leg_angle: metrics.rightLowerLegAngleDeg,
    left_knee_angle_foot_ref: metrics.leftKneeAngleFootRefDeg,
    right_knee_angle_foot_ref: metrics.rightKneeAngleFootRefDeg,
    left_knee_angle: metrics.leftKneeAngleDeg,
    right_knee_angle: metrics.rightKneeAngleDeg,
    hip_shift_ratio: metrics.hipShiftRatio,
    stance_width_ratio: metrics.stanceWidthRatio,
  };
  const raw = map[rule];
  if (raw === null || raw === undefined || !isFiniteNum(raw)) return null;
  if (
    unsigned &&
    (rule === 'shoulder_tilt_deg' || rule === 'head_tilt_deg' || rule === 'torso_lean_deg' || rule === 'chin_pitch_ratio')
  ) {
    return Math.abs(raw);
  }
  return raw;
}

/**
 * 9. Crossed-leg vs MediaPipe L/R Swap / Shin-Tangle Detector.
 * NOTE (M5b challenger_2): Uses ankles (la/ra) directly — when ankles are occluded
 * while foot_index/heel remain visible, returns `insufficient_data` (intentional until
 * crossed-shin ground truth with occluded ankles is captured).
 */
export function detectCrossedAndSwap({
  landmarks,
  prevState = null,
  aspectRatio = 1,
  swapConfig,
  subjectsConfig,
}) {
  const ar = isFiniteNum(aspectRatio) && aspectRatio > 0 ? aspectRatio : 1;
  const minHipW = reqNum(swapConfig, 'minHipWidthForOrder', 'pose.legCrossing');
  const minCrossOff = reqNum(swapConfig, 'minCrossedAnkleOffset', 'pose.legCrossing');
  const minFlipMag = reqNum(swapConfig, 'minSignFlipMag', 'pose.legCrossing');
  const flipMagMult = reqNum(swapConfig, 'flipMagnitudeMultiplier', 'pose.legCrossing');
  const maxAnkleJump = reqNum(swapConfig, 'maxFrameAnkleJumpNorm', 'pose.legCrossing');
  const ankleJumpMult = reqNum(swapConfig, 'ankleJumpMultiplier', 'pose.legCrossing');
  const swapResetJumpMax = reqNum(swapConfig, 'swapResetJumpMax', 'pose.legCrossing');
  const shinCollapseMin = reqNum(swapConfig, 'shinCollapseRatioMin', 'pose.legCrossing');
  const shinStretchMax = reqNum(swapConfig, 'shinStretchRatioMax', 'pose.legCrossing');
  const tangleDistRatio = reqNum(swapConfig, 'ankleTangleDistRatioMax', 'pose.legCrossing');
  const persistMin = reqNum(swapConfig, 'crossedPersistFramesMin', 'pose.legCrossing');
  const minPres = reqNum(subjectsConfig, 'minJointPresence', 'subjects');
  const minVis = reqNum(subjectsConfig, 'minLowerBodyVisibility', 'subjects');

  const lh = landmarks?.left_hip, rh = landmarks?.right_hip;
  const lk = landmarks?.left_knee, rk = landmarks?.right_knee;
  const la = landmarks?.left_ankle, ra = landmarks?.right_ankle;
  const ls = landmarks?.left_shoulder, rs = landmarks?.right_shoulder;

  const hasAll =
    lh && rh && lk && rk && la && ra &&
    lh.p >= minPres && rh.p >= minPres &&
    lk.p >= minPres && rk.p >= minPres &&
    la.p >= minPres && ra.p >= minPres &&
    la.inFrame && ra.inFrame &&
    lk.v >= minVis && rk.v >= minVis && la.v >= minVis && ra.v >= minVis;

  if (!hasAll) {
    return {
      status: 'insufficient_data',
      crossedCandidate: false,
      persistCount: 0,
      reasons: ['lower_legs_unavailable_or_oof'],
      anchorUsed: 'insufficient_data',
      metrics: null,
      nextState: { persistCrossed: 0 },
    };
  }

  const hipDx = lh.x - rh.x;
  const midHipX = (lh.x + rh.x) * 0.5;
  const kneeDx = lk.x - rk.x;
  const ankleDx = la.x - ra.x;
  const shoulderDx = ls && rs ? ls.x - rs.x : null;

  const lThighLen = Math.max(distAspect(lh, lk, ar), EPS);
  const rThighLen = Math.max(distAspect(rh, rk, ar), EPS);
  const lShinLen = distAspect(lk, la, ar);
  const rShinLen = distAspect(rk, ra, ar);
  const lShinRatio = lShinLen / lThighLen;
  const rShinRatio = rShinLen / rThighLen;
  const ankleDist = distAspect(la, ra, ar);
  const hipSpan = Math.max(Math.abs(hipDx) * ar, EPS);
  const ankleDistOverHip = ankleDist / hipSpan;

  const crossedSign =
    Math.abs(hipDx) >= minHipW &&
    Math.sign(hipDx) * ankleDx < -minCrossOff;

  const reasons = [];
  let isSwap = false;
  let isTangle = false;
  let trackingReset = false;

  // Temporal reset & sudden L/R sign-flip checks
  if (prevState && isFiniteNum(prevState.hipDx) && isFiniteNum(prevState.ankleDx)) {
    const midHipJump = isFiniteNum(prevState.midHipX) ? Math.abs(midHipX - prevState.midHipX) : 0;
    if (midHipJump >= swapResetJumpMax) {
      trackingReset = true;
      reasons.push('tracking_reset_jump');
    } else {
      const hipFlipped =
        Math.abs(prevState.hipDx) >= minFlipMag &&
        Math.abs(hipDx) >= minFlipMag &&
        Math.sign(prevState.hipDx) !== Math.sign(hipDx);
      const shoulderFlipped =
        shoulderDx !== null &&
        isFiniteNum(prevState.shoulderDx) &&
        Math.abs(prevState.shoulderDx) >= minFlipMag &&
        Math.abs(shoulderDx) >= minFlipMag &&
        Math.sign(prevState.shoulderDx) !== Math.sign(shoulderDx);
      const ankleDelta = Math.abs(ankleDx - prevState.ankleDx);
      const ankleFlippedSuddenly =
        Math.abs(prevState.ankleDx) >= minFlipMag &&
        Math.abs(ankleDx) >= minFlipMag &&
        Math.sign(prevState.ankleDx) !== Math.sign(ankleDx) &&
        ankleDelta >= maxAnkleJump;

      if (hipFlipped && (shoulderFlipped || Math.abs(hipDx - prevState.hipDx) >= minFlipMag * flipMagMult)) {
        isSwap = true;
        reasons.push('sudden_hip_shoulder_lr_flip');
      } else if (hipFlipped) {
        isSwap = true;
        reasons.push('sudden_hip_lr_flip');
      } else if (ankleFlippedSuddenly) {
        // Could be instant swap or very fast cross step; flag if knees stayed uncrossed/jumped
        const kneeFlipped =
          isFiniteNum(prevState.kneeDx) &&
          Math.abs(prevState.kneeDx) >= minFlipMag &&
          Math.abs(kneeDx) >= minFlipMag &&
          Math.sign(prevState.kneeDx) !== Math.sign(kneeDx);
        if (kneeFlipped || ankleDelta >= maxAnkleJump * ankleJumpMult) {
          isSwap = true;
          reasons.push('sudden_ankle_knee_jump_flip');
        }
      }
    }
  }

  // Shin collapse / extreme stretch / ankle tangle
  if (lShinRatio < shinCollapseMin || rShinRatio < shinCollapseMin) {
    isTangle = true;
    reasons.push(`shin_collapse:${lShinRatio.toFixed(2)},${rShinRatio.toFixed(2)}`);
  }
  if (lShinRatio > shinStretchMax || rShinRatio > shinStretchMax) {
    isTangle = true;
    reasons.push(`shin_stretch:${lShinRatio.toFixed(2)},${rShinRatio.toFixed(2)}`);
  }
  if (crossedSign && ankleDistOverHip < tangleDistRatio && Math.abs(kneeDx) > minHipW) {
    isTangle = true;
    reasons.push(`ankle_tangle:${ankleDistOverHip.toFixed(2)}`);
  }

  const prevPersist = trackingReset ? 0 : (prevState?.persistCrossed ?? 0);
  const persistCount = crossedSign && !isSwap && !isTangle ? prevPersist + 1 : 0;

  let status = 'normal';
  if (isSwap) status = 'lr_swap_suspected';
  else if (isTangle) status = 'shin_tangle_suspected';
  else if (crossedSign && persistCount >= persistMin) status = 'crossed_legs_authentic';
  else if (crossedSign) status = 'crossed_legs_pending';

  return {
    status,
    crossedCandidate: crossedSign,
    persistCount,
    reasons,
    anchorUsed: 'ankle',
    metrics: {
      hipDx,
      midHipX,
      kneeDx,
      ankleDx,
      shoulderDx,
      lShinRatio,
      rShinRatio,
      ankleDistOverHip,
    },
    nextState: {
      hipDx,
      midHipX,
      kneeDx,
      ankleDx,
      shoulderDx,
      persistCrossed: persistCount,
    },
  };
}

/**
 * Resolve `[min, max]` range honoring `rangesByAngleGroup[cameraAngleGroup]` if defined.
 */
export function resolveRuleRange(ruleObj, cameraAngleGroup = 'eye', useFallback = false) {
  const baseRange = useFallback ? ruleObj.fallbackRange : ruleObj.range;
  const mapObj = useFallback ? ruleObj.fallbackRangesByAngleGroup : ruleObj.rangesByAngleGroup;
  if (mapObj && Array.isArray(mapObj[cameraAngleGroup]) && mapObj[cameraAngleGroup].length === 2) {
    return mapObj[cameraAngleGroup];
  }
  return baseRange ?? null;
}

function evalRangeCheck(ruleName, value, range, poseConfig) {
  if (value === null || !isFiniteNum(value) || !Array.isArray(range) || range.length !== 2) {
    return { available: false, value: null, pass: false, deviation: 0, direction: null, range };
  }
  const [minVal, maxVal] = range;
  const pass = value >= minVal && value <= maxVal;
  let deviation = 0;
  let direction = null;
  if (!pass) {
    const minSpan = RATIO_RULE_SET.has(ruleName)
      ? reqNum(poseConfig, 'deviationMinSpanRatio', 'pose')
      : reqNum(poseConfig, 'deviationMinSpan', 'pose');
    const span = Math.max(maxVal - minVal, minSpan);
    if (value < minVal) {
      deviation = (minVal - value) / span;
      direction = 'low';
    } else {
      deviation = (value - maxVal) / span;
      direction = 'high';
    }
  }
  return { available: true, value, pass, deviation, direction, range };
}


export { getMetricValueByRule, evalRangeCheck };
