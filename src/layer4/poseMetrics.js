/**
 * Layer 4 — Pure 2D Portrait Biomechanical Pose Metrics & Natural Posture Scorer.
 *
 * Computes 16 aspect-ratio compensated 2D pose metrics plus a `postureQuality`
 * breakdown (`naturalPoseScore`, `isStiffFrontOn`, `subScores`, `cues`).
 * Zero DOM dependencies, zero hardcoded tuning thresholds.
 */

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
      chinPitchRatio = (nose.y - earRef.y) / (shoulderWidth / ar);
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
