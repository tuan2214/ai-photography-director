/**
 * Layer 4 — 2D Pose Matching & Guidance Engine (Spec §5.2 Step 2b, Schema 14.5a / 14.5b).
 *
 * Pure ESM module: zero DOM dependencies, zero imports from Layers 5/6/core.
 * Works safely even when `posesConfig` is empty or SVG files are not yet supplied (Machine B).
 */

import { CAMERA_MODES, validatePoseConfig } from '../contracts/schemas.js';

const CANONICAL_SEGMENT_ORDER = Object.freeze([
  'seg-torso',
  'seg-left-arm',
  'seg-right-arm',
  'seg-legs',
  'seg-head',
]);

const RAD_TO_DEG = 180 / Math.PI;

function getFrameAspectRatio(frameMeta) {
  const aw = frameMeta?.analysisSize?.width;
  const ah = frameMeta?.analysisSize?.height;
  return Number.isFinite(aw) && Number.isFinite(ah) && aw > 0 && ah > 0 ? aw / ah : 1;
}

function clamp(value, min, max) {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function ema(prev, next, alpha) {
  if (!Number.isFinite(prev)) return next;
  return prev + alpha * (next - prev);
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

function midpoint(a, b) {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

/**
 * Evaluate a single 2D pose segment rule against `landmarks2D`.
 *
 * Supported rules:
 * - `shoulder_yaw_deg`
 * - `shoulder_tilt_deg`
 * - `left_elbow_angle`
 * - `right_elbow_angle`
 * - `head_tilt_deg`
 * - `left_knee_angle`
 * - `right_knee_angle`
 * - `torso_lean_deg`
 *
 * @param {string} rule
 * @param {Record<string, { x: number, y: number, v: number }>} landmarks2D
 * @param {[number, number]} range
 * @param {number} [minJointVisibility=0]
 * @param {{ aspectRatio?: number, nominalShoulderTorsoRatio?: number }} [options={}]
 * @returns {{ available: boolean, value: number | null, pass: boolean }}
 */
export function evaluateSegmentRule(rule, landmarks2D, range, minJointVisibility = 0, options = {}) {
  if (!landmarks2D || !Array.isArray(range) || range.length !== 2) {
    return { available: false, value: null, pass: false };
  }
  const aspectRatio =
    Number.isFinite(options?.aspectRatio) && options.aspectRatio > 0 ? options.aspectRatio : 1;
  const nominalRatio = options?.nominalShoulderTorsoRatio;
  const [minVal, maxVal] = range;
  const unsigned = minVal >= 0;
  let value = null;

  switch (rule) {
    case 'shoulder_yaw_deg': {
      const ls = getValidPoint(landmarks2D, 'left_shoulder', minJointVisibility);
      const rs = getValidPoint(landmarks2D, 'right_shoulder', minJointVisibility);
      if (!ls || !rs) break;

      const lh = getValidPoint(landmarks2D, 'left_hip', minJointVisibility);
      const rh = getValidPoint(landmarks2D, 'right_hip', minJointVisibility);
      const shoulderWidth = Math.hypot((ls.x - rs.x) * aspectRatio, ls.y - rs.y);

      if (lh && rh) {
        const torsoHeight = Math.hypot(
          ((ls.x + rs.x) / 2 - (lh.x + rh.x) / 2) * aspectRatio,
          (ls.y + rs.y) / 2 - (lh.y + rh.y) / 2
        );
        if (torsoHeight > 1e-6) {
          if (!Number.isFinite(nominalRatio) || nominalRatio <= 0) {
            throw new TypeError(
              'options.nominalShoulderTorsoRatio must be a positive finite number'
            );
          }
          const cosRatio = clamp(shoulderWidth / (torsoHeight * nominalRatio), 0, 1);
          value = Math.acos(cosRatio) * RAD_TO_DEG;
          break;
        }
      }
      value = Math.abs(
        Math.atan2(rs.y - ls.y, Math.max(Math.abs(rs.x - ls.x) * aspectRatio, 1e-6)) * RAD_TO_DEG
      );
      break;
    }

    case 'shoulder_tilt_deg': {
      const ls = getValidPoint(landmarks2D, 'left_shoulder', minJointVisibility);
      const rs = getValidPoint(landmarks2D, 'right_shoulder', minJointVisibility);
      if (!ls || !rs) break;
      const deg = Math.atan2(ls.y - rs.y, (ls.x - rs.x) * aspectRatio) * RAD_TO_DEG;
      value = unsigned ? Math.abs(deg) : deg;
      break;
    }

    case 'left_elbow_angle': {
      const a = getValidPoint(landmarks2D, 'left_shoulder', minJointVisibility);
      const b = getValidPoint(landmarks2D, 'left_elbow', minJointVisibility);
      const c = getValidPoint(landmarks2D, 'left_wrist', minJointVisibility);
      if (a && b && c) value = interiorAngleDeg(a, b, c, aspectRatio);
      break;
    }

    case 'right_elbow_angle': {
      const a = getValidPoint(landmarks2D, 'right_shoulder', minJointVisibility);
      const b = getValidPoint(landmarks2D, 'right_elbow', minJointVisibility);
      const c = getValidPoint(landmarks2D, 'right_wrist', minJointVisibility);
      if (a && b && c) value = interiorAngleDeg(a, b, c, aspectRatio);
      break;
    }

    case 'left_knee_angle': {
      const a = getValidPoint(landmarks2D, 'left_hip', minJointVisibility);
      const b = getValidPoint(landmarks2D, 'left_knee', minJointVisibility);
      const c = getValidPoint(landmarks2D, 'left_ankle', minJointVisibility);
      if (a && b && c) value = interiorAngleDeg(a, b, c, aspectRatio);
      break;
    }

    case 'right_knee_angle': {
      const a = getValidPoint(landmarks2D, 'right_hip', minJointVisibility);
      const b = getValidPoint(landmarks2D, 'right_knee', minJointVisibility);
      const c = getValidPoint(landmarks2D, 'right_ankle', minJointVisibility);
      if (a && b && c) value = interiorAngleDeg(a, b, c, aspectRatio);
      break;
    }

    case 'head_tilt_deg': {
      let le = getValidPoint(landmarks2D, 'left_eye', minJointVisibility);
      let re = getValidPoint(landmarks2D, 'right_eye', minJointVisibility);
      if (!le || !re) {
        le = getValidPoint(landmarks2D, 'left_ear', minJointVisibility);
        re = getValidPoint(landmarks2D, 'right_ear', minJointVisibility);
      }
      if (!le || !re) break;
      // Vector right->left eye stays near +x axis for a person facing camera upright.
      const dx = (le.x - re.x) * aspectRatio;
      const dy = le.y - re.y;
      let deg = Math.atan2(dy, Math.abs(dx) < 1e-6 ? 1e-6 : dx) * RAD_TO_DEG;
      if (deg > 90) deg -= 180;
      if (deg < -90) deg += 180;
      value = unsigned ? Math.abs(deg) : deg;
      break;
    }

    case 'torso_lean_deg': {
      const ls = getValidPoint(landmarks2D, 'left_shoulder', minJointVisibility);
      const rs = getValidPoint(landmarks2D, 'right_shoulder', minJointVisibility);
      const lh = getValidPoint(landmarks2D, 'left_hip', minJointVisibility);
      const rh = getValidPoint(landmarks2D, 'right_hip', minJointVisibility);
      if (!ls || !rs || !lh || !rh) break;
      const midS = midpoint(ls, rs);
      const midH = midpoint(lh, rh);
      const dx = (midS.x - midH.x) * aspectRatio;
      const dy = midH.y - midS.y;
      const deg = Math.atan2(dx, Math.max(Math.abs(dy), 1e-6)) * RAD_TO_DEG;
      value = unsigned ? Math.abs(deg) : deg;
      break;
    }

    default:
      return { available: false, value: null, pass: false };
  }

  if (value === null || !Number.isFinite(value)) {
    return { available: false, value: null, pass: false };
  }
  return {
    available: true,
    value,
    pass: value >= minVal && value <= maxVal,
  };
}

/**
 * Resolve effective camera mode (`'rear' | 'front_handheld' | 'front_tripod'`).
 *
 * @param {{ frameMeta?: Record<string, any> | null, cameraMode?: string }} params
 * @returns {'rear' | 'front_handheld' | 'front_tripod'}
 */
export function resolveCameraMode({ frameMeta = null, cameraMode = 'auto' } = {}) {
  if (CAMERA_MODES.includes(cameraMode)) {
    return cameraMode;
  }
  return frameMeta?.cameraFacing === 'front' ? 'front_handheld' : 'rear';
}

function canonicalRank(segmentId) {
  const idx = CANONICAL_SEGMENT_ORDER.indexOf(segmentId);
  return idx === -1 ? CANONICAL_SEGMENT_ORDER.length : idx;
}

function sortSegmentsForMode(segments, resolvedCameraMode, handheldIgnoreSegments) {
  const ignoreSet =
    resolvedCameraMode === 'front_handheld' ? new Set(handheldIgnoreSegments || []) : new Set();

  return segments
    .filter((seg) => !ignoreSet.has(seg.id))
    .slice()
    .sort((a, b) => {
      if (a.priority !== b.priority) return a.priority - b.priority;
      return canonicalRank(a.id) - canonicalRank(b.id);
    });
}

function computeScaleTarget(pose, perception, poseConfig, minJointVisibility, aspectRatio = 1) {
  const landmarks = perception?.subjects?.landmarks2D || {};
  const box = perception?.subjects?.primaryBoxNorm;
  let ratio = 1;

  if (pose.scaleAxis === 'shoulder_width') {
    const ls = getValidPoint(landmarks, 'left_shoulder', minJointVisibility);
    const rs = getValidPoint(landmarks, 'right_shoulder', minJointVisibility);
    if (ls && rs && poseConfig.referenceShoulderWidthNorm > 0) {
      // Width-normalized isotropic distance so level shoulders preserve |dx| across aspect ratios.
      const span = Math.hypot(ls.x - rs.x, (ls.y - rs.y) / aspectRatio);
      if (span > 1e-6) {
        ratio = span / poseConfig.referenceShoulderWidthNorm;
      }
    }
  } else if (pose.scaleAxis === 'body_height') {
    if (box && Number.isFinite(box.h) && box.h > 0 && poseConfig.referenceBodyHeightNorm > 0) {
      ratio = box.h / poseConfig.referenceBodyHeightNorm;
    }
  }

  return clamp(ratio, poseConfig.minScale, poseConfig.maxScale);
}

/**
 * Layer 4 Pose Guidance Engine.
 */
export class PoseGuidanceEngine {
  /**
   * @param {{ config: Record<string, any>, posesConfig?: unknown }} params
   */
  constructor({ config, posesConfig = [] }) {
    if (!config || !config.pose) {
      throw new TypeError('config with pose section is required');
    }
    this.config = config;
    /** @type {Array<import('../contracts/schemas.js').PoseConfig>} */
    this._poses = [];
    this.reset();
    this.setPosesConfig(posesConfig);
  }

  /**
   * Replace pose catalog safely. Accepts array or `{ poses: [...] }`, skips invalid entries.
   * @param {unknown} posesConfig
   * @returns {number} Number of valid poses loaded
   */
  setPosesConfig(posesConfig) {
    const rawList = Array.isArray(posesConfig)
      ? posesConfig
      : Array.isArray(posesConfig?.poses)
        ? posesConfig.poses
        : [];

    const valid = [];
    for (const entry of rawList) {
      if (validatePoseConfig(entry).valid) {
        valid.push(entry);
      }
    }
    this._poses = valid;

    if (this._selectedPoseId && !valid.some((p) => p.id === this._selectedPoseId)) {
      this._selectedPoseId = null;
    }
    this._lastCompatibleIds = this._lastCompatibleIds.filter((id) =>
      valid.some((p) => p.id === id)
    );
    return valid.length;
  }

  /** Reset smoothing buffers, selection cache, and reset sequence tracking. */
  reset() {
    this._lastResetSeq = null;
    this._selectedPoseId = null;
    /** @type {string[]} */
    this._lastCompatibleIds = [];
    this._smoothX = null;
    this._smoothY = null;
    this._smoothScale = null;
  }

  /**
   * Filter poses by all 4 compatibility conditions:
   * `cameraMode`, `frameScale`, `cameraAngleGroup`, and `postureBase`.
   *
   * @param {{
   *   frameMeta?: Record<string, any> | null,
   *   perception?: Record<string, any> | null,
   *   cameraMode?: string
   * }} params
   * @returns {Array<import('../contracts/schemas.js').PoseConfig>}
   */
  getCompatiblePoses({ frameMeta = null, perception = null, cameraMode = 'auto' } = {}) {
    if (this._poses.length === 0) return [];

    const resolvedMode = resolveCameraMode({ frameMeta, cameraMode });
    const frameScale = perception?.subjects?.frameScale ?? null;
    const angleGroup = frameMeta?.imu?.cameraAngleGroup ?? 'eye';
    const postureBase = perception?.subjects?.postureBase ?? null;

    if (!frameScale || !postureBase) return [];

    return this._poses.filter((pose) => {
      const c = pose.compatible;
      if (!c) return false;
      return (
        Array.isArray(c.cameraMode) &&
        c.cameraMode.includes(resolvedMode) &&
        Array.isArray(c.frameScale) &&
        c.frameScale.includes(frameScale) &&
        Array.isArray(c.cameraAngleGroup) &&
        c.cameraAngleGroup.includes(angleGroup) &&
        Array.isArray(c.postureBase) &&
        c.postureBase.includes(postureBase)
      );
    });
  }

  /**
   * Cycle through compatible poses without touching Layer 3 `stateLock`.
   * @param {number} [step=1]
   * @returns {string | null}
   */
  cyclePose(step = 1) {
    if (this._lastCompatibleIds.length === 0) return null;
    const len = this._lastCompatibleIds.length;
    const currentIdx = this._lastCompatibleIds.indexOf(this._selectedPoseId);
    const baseIdx = currentIdx === -1 ? 0 : currentIdx;
    const delta = Number.isFinite(step) ? Math.trunc(step) : 1;
    const nextIdx = (((baseIdx + delta) % len) + len) % len;
    this._selectedPoseId = this._lastCompatibleIds[nextIdx];
    return this._selectedPoseId;
  }

  _updateTransform({ pose, evaluation, perception, mirrorX, aspectRatio = 1 }) {
    const pc = this.config.pose;
    const minJointVis = this.config.subjects?.minJointVisibility ?? 0;

    const lockedAnchor = evaluation?.stateLock?.lockedAnchorNorm;
    const targetX = lockedAnchor && Number.isFinite(lockedAnchor.cx) ? lockedAnchor.cx : pose.anchorNorm.x;
    const targetY = lockedAnchor && Number.isFinite(lockedAnchor.cy) ? lockedAnchor.cy : pose.anchorNorm.y;
    const targetScale = computeScaleTarget(pose, perception, pc, minJointVis, aspectRatio);

    this._smoothX = clamp(ema(this._smoothX, targetX, pc.anchorSmoothing), 0, 1);
    this._smoothY = clamp(ema(this._smoothY, targetY, pc.anchorSmoothing), 0, 1);
    this._smoothScale = clamp(ema(this._smoothScale, targetScale, pc.scaleSmoothing), pc.minScale, pc.maxScale);

    return {
      xNorm: this._smoothX,
      yNorm: this._smoothY,
      scale: this._smoothScale,
      mirrorX,
    };
  }

  _fallbackTransform(mirrorX) {
    const pc = this.config.pose;
    return {
      xNorm: Number.isFinite(this._smoothX) ? this._smoothX : 0.5,
      yNorm: Number.isFinite(this._smoothY) ? this._smoothY : 0.5,
      scale: Number.isFinite(this._smoothScale) ? clamp(this._smoothScale, pc.minScale, pc.maxScale) : clamp(1, pc.minScale, pc.maxScale),
      mirrorX,
    };
  }

  /**
   * Evaluate current frame against compatible poses and return strict Schema 14.5b `PoseFeedbackState`.
   *
   * @param {{
   *   perception?: Record<string, any> | null,
   *   evaluation?: Record<string, any> | null,
   *   frameMeta?: Record<string, any> | null,
   *   enabled?: boolean,
   *   cameraMode?: string
   * }} params
   * @returns {import('../contracts/schemas.js').PoseFeedbackState}
   */
  update({
    perception = null,
    evaluation = null,
    frameMeta = null,
    enabled = false,
    cameraMode = 'auto',
  } = {}) {
    const resetSeq = frameMeta?.cameraResetSeq ?? 0;
    if (this._lastResetSeq !== null && resetSeq !== this._lastResetSeq) {
      this.reset();
    }
    this._lastResetSeq = resetSeq;

    const mirrorX = Boolean(frameMeta?.isMirrored);
    const aspectRatio = getFrameAspectRatio(frameMeta);

    if (!enabled) {
      return {
        enabled: false,
        fallbackStatic: false,
        selectedPoseId: null,
        renderTransform: this._fallbackTransform(mirrorX),
        activeSegmentId: null,
        lockedSegmentIds: [],
        isPoseLocked: false,
      };
    }

    const compatible = this.getCompatiblePoses({ frameMeta, perception, cameraMode });
    this._lastCompatibleIds = compatible.map((p) => p.id);

    const selectedPose =
      compatible.find((p) => p.id === this._selectedPoseId) || compatible[0] || null;
    this._selectedPoseId = selectedPose ? selectedPose.id : null;

    const subjects = perception?.subjects;
    const personCount = subjects?.personCount ?? 0;
    const avgVisibility = subjects?.avgVisibility ?? 0;
    const pc = this.config.pose;

    const shouldFallback =
      !selectedPose ||
      personCount === 0 ||
      personCount >= 2 ||
      avgVisibility < pc.minAvgVisibility;

    if (shouldFallback) {
      const renderTransform = selectedPose
        ? this._updateTransform({ pose: selectedPose, evaluation, perception, mirrorX, aspectRatio })
        : this._fallbackTransform(mirrorX);
      return {
        enabled: true,
        fallbackStatic: true,
        selectedPoseId: selectedPose ? selectedPose.id : null,
        renderTransform,
        activeSegmentId: null,
        lockedSegmentIds: [],
        isPoseLocked: false,
      };
    }

    const renderTransform = this._updateTransform({
      pose: selectedPose,
      evaluation,
      perception,
      mirrorX,
      aspectRatio,
    });

    const resolvedMode = resolveCameraMode({ frameMeta, cameraMode });
    const orderedSegments = sortSegmentsForMode(
      selectedPose.segments,
      resolvedMode,
      pc.handheldIgnoreSegments
    );

    const minJointVis = this.config.subjects?.minJointVisibility ?? 0;
    const landmarks2D = subjects?.landmarks2D || {};

    /** @type {import('../contracts/schemas.js').SegmentId[]} */
    const lockedSegmentIds = [];
    /** @type {import('../contracts/schemas.js').SegmentId | null} */
    let activeSegmentId = null;

    const ruleOptions = {
      aspectRatio,
      nominalShoulderTorsoRatio: pc.nominalShoulderTorsoRatio,
    };
    for (const seg of orderedSegments) {
      const check = evaluateSegmentRule(seg.rule, landmarks2D, seg.range, minJointVis, ruleOptions);
      if (check.pass) {
        lockedSegmentIds.push(seg.id);
      } else if (activeSegmentId === null) {
        activeSegmentId = seg.id;
      }
    }

    const isPoseLocked = orderedSegments.length > 0 && activeSegmentId === null;

    return {
      enabled: true,
      fallbackStatic: false,
      selectedPoseId: selectedPose.id,
      renderTransform,
      activeSegmentId,
      lockedSegmentIds,
      isPoseLocked,
    };
  }
}
