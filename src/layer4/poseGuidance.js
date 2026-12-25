/**
 * Layer 4 — 2D Pose Matching & Guidance Engine (Spec §5.2 Step 2b, Schema 14.5a / 14.5b).
 *
 * Pure ESM module: zero DOM dependencies, zero imports from Layers 5/6/core.
 * Supports 16 biomechanical rules, rear vs front camera priority orders, largest-deviation
 * selection within highest priority tier, and per-segment lock hysteresis against jitter.
 * Works safely even when `posesConfig` is empty or SVG files are not yet supplied (Machine B).
 */

import { CAMERA_MODES, validatePoseConfig } from '../contracts/schemas.js';
import { computePoseMetrics } from './poseMetrics.js';

const RATIO_RULE_SET = new Set([
  'head_yaw_ratio',
  'chin_pitch_ratio',
  'left_wrist_height_ratio',
  'right_wrist_height_ratio',
  'hip_shift_ratio',
  'stance_width_ratio',
]);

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

function getMetricForRule(rule, metrics, unsigned) {
  let raw = null;
  switch (rule) {
    case 'shoulder_yaw_deg':
      raw = metrics.shoulderYawDeg;
      break;
    case 'shoulder_tilt_deg':
      raw = metrics.shoulderTiltDeg;
      break;
    case 'left_elbow_angle':
      raw = metrics.leftElbowAngleDeg;
      break;
    case 'right_elbow_angle':
      raw = metrics.rightElbowAngleDeg;
      break;
    case 'left_knee_angle':
      raw = metrics.leftKneeAngleDeg;
      break;
    case 'right_knee_angle':
      raw = metrics.rightKneeAngleDeg;
      break;
    case 'head_tilt_deg':
      raw = metrics.headTiltDeg;
      break;
    case 'torso_lean_deg':
      raw = metrics.torsoLeanDeg;
      break;
    case 'head_yaw_ratio':
      raw = metrics.headYawRatio;
      break;
    case 'chin_pitch_ratio':
      raw = metrics.chinPitchRatio;
      break;
    case 'left_arm_raise_deg':
      raw = metrics.leftArmRaiseDeg;
      break;
    case 'right_arm_raise_deg':
      raw = metrics.rightArmRaiseDeg;
      break;
    case 'left_wrist_height_ratio':
      raw = metrics.leftWristHeightRatio;
      break;
    case 'right_wrist_height_ratio':
      raw = metrics.rightWristHeightRatio;
      break;
    case 'hip_shift_ratio':
      raw = metrics.hipShiftRatio;
      break;
    case 'stance_width_ratio':
      raw = metrics.stanceWidthRatio;
      break;
    default:
      return null;
  }
  if (raw === null || !Number.isFinite(raw)) return null;
  if (
    unsigned &&
    (rule === 'shoulder_tilt_deg' ||
      rule === 'head_tilt_deg' ||
      rule === 'torso_lean_deg' ||
      rule === 'chin_pitch_ratio')
  ) {
    return Math.abs(raw);
  }
  return raw;
}

/**
 * Evaluate a single 2D pose segment rule against `landmarks2D`.
 * Supports all 16 rules from `poseMetrics.js`.
 *
 * @param {string} rule
 * @param {Record<string, { x: number, y: number, v: number }>} landmarks2D
 * @param {[number, number]} range
 * @param {number} [minJointVisibility=0]
 * @param {{ aspectRatio?: number, nominalShoulderTorsoRatio?: number, deviationMinSpan?: number, poseConfig?: Record<string, any> }} [options={}]
 * @returns {{ available: boolean, value: number | null, pass: boolean, deviation: number, direction: 'low' | 'high' | null }}
 */
export function evaluateSegmentRule(
  rule,
  landmarks2D,
  range,
  minJointVisibility = 0,
  options = {}
) {
  if (!landmarks2D || !Array.isArray(range) || range.length !== 2) {
    return { available: false, value: null, pass: false, deviation: 0, direction: null };
  }

  const aspectRatio =
    Number.isFinite(options?.aspectRatio) && options.aspectRatio > 0 ? options.aspectRatio : 1;
  const nominalRatio =
    options?.nominalShoulderTorsoRatio ?? options?.poseConfig?.nominalShoulderTorsoRatio;

  if (rule === 'shoulder_yaw_deg') {
    const ls = getValidPoint(landmarks2D, 'left_shoulder', minJointVisibility);
    const rs = getValidPoint(landmarks2D, 'right_shoulder', minJointVisibility);
    const lh = getValidPoint(landmarks2D, 'left_hip', minJointVisibility);
    const rh = getValidPoint(landmarks2D, 'right_hip', minJointVisibility);
    if (ls && rs && lh && rh && (!Number.isFinite(nominalRatio) || nominalRatio <= 0)) {
      throw new TypeError(
        'options.nominalShoulderTorsoRatio must be a positive finite number'
      );
    }
  }

  // Allow direct calls with minimal `{ nominalShoulderTorsoRatio }` for backward compat
  const safePoseConfig = options?.poseConfig
    ? options.poseConfig
    : {
        nominalShoulderTorsoRatio: Number.isFinite(nominalRatio) && nominalRatio > 0 ? nominalRatio : 1,
        stiffShoulderYawMaxDeg: 0,
        stiffArmRaiseMaxDeg: 0,
        stiffElbowStraightMinDeg: 180,
        stiffHipShiftMax: 0,
        idealShoulderYawRange: [0, 90],
        idealHeadTiltMaxDeg: 90,
        idealTorsoLeanMaxDeg: 90,
        idealArmRaiseRange: [0, 180],
        idealElbowBendRange: [0, 180],
        idealStanceWidthRange: [0, 5],
        idealHipShiftRange: [0, 5],
        naturalScoreWeights: {
          shoulderAngle: 1,
          armRelaxation: 1,
          headBalance: 1,
          torsoStability: 1,
          lowerBodyBalance: 1,
        },
      };

  const metrics = computePoseMetrics(landmarks2D, {
    aspectRatio,
    minJointVisibility,
    poseConfig: safePoseConfig,
  });

  const [minVal, maxVal] = range;
  const unsigned = minVal >= 0;
  const value = getMetricForRule(rule, metrics, unsigned);

  if (value === null || !Number.isFinite(value)) {
    return { available: false, value: null, pass: false, deviation: 0, direction: null };
  }

  const pass = value >= minVal && value <= maxVal;
  let deviation = 0;
  let direction = null;
  if (!pass) {
    const minSpan = Number.isFinite(options?.deviationMinSpan) && options.deviationMinSpan > 0
      ? options.deviationMinSpan
      : RATIO_RULE_SET.has(rule)
        ? 0.1
        : 5;
    const span = Math.max(maxVal - minVal, minSpan);
    if (value < minVal) {
      deviation = (minVal - value) / span;
      direction = 'low';
    } else {
      deviation = (value - maxVal) / span;
      direction = 'high';
    }
  }

  return { available: true, value, pass, deviation, direction };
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

function priorityRank(segmentId, orderList) {
  const idx = Array.isArray(orderList) ? orderList.indexOf(segmentId) : -1;
  return idx === -1 ? (orderList?.length ?? 0) : idx;
}

function filterAndOrderSegments(segments, resolvedCameraMode, poseConfig) {
  const ignoreSet =
    resolvedCameraMode === 'front_handheld'
      ? new Set(poseConfig.handheldIgnoreSegments || [])
      : new Set();
  const orderList =
    resolvedCameraMode === 'rear' ? poseConfig.rearPriorityOrder : poseConfig.frontPriorityOrder;

  return segments
    .filter((seg) => !ignoreSet.has(seg.id))
    .slice()
    .sort((a, b) => {
      if (a.priority !== b.priority) return a.priority - b.priority;
      return priorityRank(a.id, orderList) - priorityRank(b.id, orderList);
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
      this._resetSegmentLocks();
    }
    this._lastCompatibleIds = this._lastCompatibleIds.filter((id) =>
      valid.some((p) => p.id === id)
    );
    return valid.length;
  }

  _resetSegmentLocks() {
    /** @type {Map<string, { locked: boolean, missCount: number }>} */
    this._segmentStates = new Map();
  }

  /** Reset smoothing buffers, selection cache, segment locks, and reset sequence tracking. */
  reset() {
    this._lastResetSeq = null;
    this._lastCameraMode = null;
    this._selectedPoseId = null;
    /** @type {string[]} */
    this._lastCompatibleIds = [];
    this._smoothX = null;
    this._smoothY = null;
    this._smoothScale = null;
    this._resetSegmentLocks();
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
    const nextId = this._lastCompatibleIds[nextIdx];
    if (nextId !== this._selectedPoseId) {
      this._selectedPoseId = nextId;
      this._resetSegmentLocks();
    }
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
      scale: Number.isFinite(this._smoothScale)
        ? clamp(this._smoothScale, pc.minScale, pc.maxScale)
        : clamp(1, pc.minScale, pc.maxScale),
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
    const resolvedMode = resolveCameraMode({ frameMeta, cameraMode });

    if (this._lastCameraMode !== null && this._lastCameraMode !== resolvedMode) {
      this._resetSegmentLocks();
    }
    this._lastCameraMode = resolvedMode;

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

    const prevSelectedId = this._selectedPoseId;
    const selectedPose =
      compatible.find((p) => p.id === this._selectedPoseId) || compatible[0] || null;
    this._selectedPoseId = selectedPose ? selectedPose.id : null;
    if (this._selectedPoseId !== prevSelectedId) {
      this._resetSegmentLocks();
    }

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

    const orderedSegments = filterAndOrderSegments(selectedPose.segments, resolvedMode, pc);
    const minJointVis = this.config.subjects?.minJointVisibility ?? 0;
    const landmarks2D = subjects?.landmarks2D || {};
    const ruleOptions = {
      aspectRatio,
      nominalShoulderTorsoRatio: pc.nominalShoulderTorsoRatio,
      deviationMinSpan: pc.deviationMinSpan,
      poseConfig: pc,
    };

    /** @type {import('../contracts/schemas.js').SegmentId[]} */
    const lockedSegmentIds = [];
    const failingSegments = [];

    for (const seg of orderedSegments) {
      const check = evaluateSegmentRule(seg.rule, landmarks2D, seg.range, minJointVis, ruleOptions);
      const state = this._segmentStates.get(seg.id) || { locked: false, missCount: 0 };

      let isLocked = false;
      if (check.pass) {
        state.locked = true;
        state.missCount = 0;
        isLocked = true;
      } else if (state.locked && check.available) {
        const span = seg.range[1] - seg.range[0];
        const isRatio = RATIO_RULE_SET.has(seg.rule);
        const exitMargin = isRatio
          ? span * pc.segmentExitMarginRatio
          : Math.max(span * pc.segmentExitMarginRatio, pc.segmentExitMinDeg);
        const relaxedMin = seg.range[0] - exitMargin;
        const relaxedMax = seg.range[1] + exitMargin;
        const stillInRelaxed = check.value >= relaxedMin && check.value <= relaxedMax;
        if (stillInRelaxed) {
          state.missCount = 0;
          isLocked = true;
        } else {
          state.missCount += 1;
          if (state.missCount >= pc.segmentUnlockFrames) {
            state.locked = false;
            state.missCount = 0;
            isLocked = false;
          } else {
            isLocked = true;
          }
        }
      } else {
        state.missCount += 1;
        if (state.missCount >= pc.segmentUnlockFrames) {
          state.locked = false;
          state.missCount = 0;
          isLocked = false;
        } else {
          isLocked = state.locked;
        }
      }

      this._segmentStates.set(seg.id, state);

      if (isLocked) {
        lockedSegmentIds.push(seg.id);
      } else {
        failingSegments.push({ seg, check });
      }
    }

    // Select single activeSegmentId: lowest numeric priority tier, then largest deviation within that tier.
    let activeSegmentId = null;
    if (failingSegments.length > 0) {
      const orderList = resolvedMode === 'rear' ? pc.rearPriorityOrder : pc.frontPriorityOrder;
      failingSegments.sort((a, b) => {
        if (a.seg.priority !== b.seg.priority) return a.seg.priority - b.seg.priority;
        if (Math.abs(b.check.deviation - a.check.deviation) > 1e-6) {
          return b.check.deviation - a.check.deviation;
        }
        return priorityRank(a.seg.id, orderList) - priorityRank(b.seg.id, orderList);
      });
      activeSegmentId = failingSegments[0].seg.id;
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
