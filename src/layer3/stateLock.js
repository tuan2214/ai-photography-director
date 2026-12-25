/**
 * Layer 3 — Soft handoff State Lock lifecycle controller (Spec §4.2, Schema 14.4).
 *
 * Lifecycle:
 * - `ADJUST_FRAME` -> `POSE_GUIDANCE` when `frameReady && mode === 'portrait' && poseEnabled`
 * - `ADJUST_FRAME` -> `READY_TO_SHOOT` when `frameReady && !(mode === 'portrait' && poseEnabled)`
 * - `POSE_GUIDANCE` keeps lock under relaxed tolerance (`toleranceMultiplier`) until breached
 * - `POSE_GUIDANCE` -> `POSE_LOCKED` when `isPoseLocked === true` (frozen for `poseLockHoldMs`)
 * - Hard resets to `ADJUST_FRAME` on `cameraResetSeq` change, `mode` change, or `!poseEnabled` in pose phases.
 */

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
 * Derive normalized locked anchor `{ cx, cy, scaleRef }` from detected subject.
 * Falls back to frame center when no primary box is present.
 * @param {Record<string, any>} perception
 * @param {Record<string, any> | null} frameMeta
 * @param {{ minAnchorScaleRef: number, defaultScaleRef: number }} options
 * @returns {{ cx: number, cy: number, scaleRef: number }}
 */
function computeAnchorNorm(perception, frameMeta, { minAnchorScaleRef, defaultScaleRef }) {
  const box = perception?.subjects?.primaryBoxNorm;
  if (
    box &&
    Number.isFinite(box.x) &&
    Number.isFinite(box.y) &&
    Number.isFinite(box.w) &&
    Number.isFinite(box.h) &&
    box.w > 0 &&
    box.h > 0
  ) {
    const cx = clamp(box.x + box.w / 2, 0, 1);
    const cy = clamp(box.y + box.h / 2, 0, 1);
    const ls = perception?.subjects?.landmarks2D?.left_shoulder;
    const rs = perception?.subjects?.landmarks2D?.right_shoulder;
    const aw = frameMeta?.analysisSize?.width;
    const ah = frameMeta?.analysisSize?.height;
    const aspectRatio =
      Number.isFinite(aw) && Number.isFinite(ah) && aw > 0 && ah > 0 ? aw / ah : 1;
    let scaleRef = box.w;
    if (ls && rs && Number.isFinite(ls.x) && Number.isFinite(rs.x) && Number.isFinite(ls.y) && Number.isFinite(rs.y)) {
      const shoulderSpan = Math.hypot(ls.x - rs.x, (ls.y - rs.y) / aspectRatio);
      if (shoulderSpan > 0) {
        scaleRef = clamp(shoulderSpan, minAnchorScaleRef, 1);
      }
    }
    return { cx, cy, scaleRef: clamp(scaleRef, minAnchorScaleRef, 1) };
  }

  return { cx: 0.5, cy: 0.5, scaleRef: clamp(defaultScaleRef, minAnchorScaleRef, 1) };
}

/**
 * Clone lockedAnchorNorm so callers cannot mutate internal state.
 * @param {{ cx: number, cy: number, scaleRef: number } | null} anchor
 */
function cloneAnchor(anchor) {
  return anchor ? { cx: anchor.cx, cy: anchor.cy, scaleRef: anchor.scaleRef } : null;
}

/**
 * Stateful State Lock controller managing phase transitions and relaxed tolerance.
 */
export class StateLockController {
  /**
   * @param {{ scoring: Record<string, any>, imu: Record<string, any>, pose: Record<string, any> }} config
   */
  constructor(config) {
    if (!config || !config.scoring || !config.scoring.stateLock || !config.imu || !config.pose) {
      throw new TypeError('config with scoring.stateLock, imu, and pose sections is required');
    }
    this.toleranceMultiplier = config.scoring.stateLock.toleranceMultiplier;
    this.poseLockHoldMs = config.scoring.stateLock.poseLockHoldMs;
    this.minAnchorScaleRef = config.scoring.stateLock.minAnchorScaleRef;
    this.defaultScaleRef = config.pose.referenceShoulderWidthNorm;
    this.horizonGoodDeg = config.scoring.horizonGoodDeg;
    this.horizonZeroDeg = config.scoring.horizonZeroDeg;
    this.readyScoreThreshold = config.scoring.readyScoreThreshold;
    this.shakeSteadyMax = config.imu.shakeSteadyMax;
    this.reset();
  }

  /** Reset controller back to unlocked `ADJUST_FRAME`. */
  reset() {
    /** @type {'ADJUST_FRAME' | 'POSE_GUIDANCE' | 'POSE_LOCKED' | 'READY_TO_SHOOT'} */
    this.phase = 'ADJUST_FRAME';
    this.isLocked = false;
    /** @type {{ cx: number, cy: number, scaleRef: number } | null} */
    this.lockedAnchorNorm = null;
    this.lockedHorizonDeg = 0;
    this.lockedPitchDeg = 0;
    this.poseLockedUntilMs = null;
    this.lastCameraResetSeq = null;
    this.lastMode = null;
  }

  _clearLock() {
    this.phase = 'ADJUST_FRAME';
    this.isLocked = false;
    this.lockedAnchorNorm = null;
    this.lockedHorizonDeg = 0;
    this.lockedPitchDeg = 0;
    this.poseLockedUntilMs = null;
  }

  _enterPoseGuidance(perception, frameMeta) {
    this.phase = 'POSE_GUIDANCE';
    this.isLocked = true;
    this.lockedAnchorNorm = computeAnchorNorm(perception, frameMeta, {
      minAnchorScaleRef: this.minAnchorScaleRef,
      defaultScaleRef: this.defaultScaleRef,
    });
    this.lockedHorizonDeg = Number.isFinite(perception?.geometry?.horizonDeg)
      ? perception.geometry.horizonDeg
      : 0;
    this.lockedPitchDeg = Number.isFinite(frameMeta?.imu?.pitchDeg) ? frameMeta.imu.pitchDeg : 0;
    this.poseLockedUntilMs = null;
  }

  _isWithinRelaxedTolerance({ perception, frameMeta, scores }) {
    const rollTol = this.horizonGoodDeg * this.toleranceMultiplier;
    const pitchTol = this.horizonZeroDeg * this.toleranceMultiplier;
    const shakeTol = this.shakeSteadyMax * this.toleranceMultiplier;
    const minLighting = this.readyScoreThreshold / this.toleranceMultiplier;

    const horizonDeg = Number.isFinite(perception?.geometry?.horizonDeg)
      ? perception.geometry.horizonDeg
      : 0;
    const pitchDeg = Number.isFinite(frameMeta?.imu?.pitchDeg) ? frameMeta.imu.pitchDeg : 0;
    const shakeScore = Number.isFinite(frameMeta?.imu?.shakeScore) ? frameMeta.imu.shakeScore : 0;
    const lightingScore = Number.isFinite(scores?.lighting) ? scores.lighting : 1.0;

    if (Math.abs(horizonDeg - this.lockedHorizonDeg) > rollTol) return false;
    if (Math.abs(pitchDeg - this.lockedPitchDeg) > pitchTol) return false;
    if (shakeScore > shakeTol) return false;
    if (lightingScore < minLighting) return false;
    return true;
  }

  _snapshot() {
    return {
      phase: this.phase,
      stateLock: {
        isLocked: this.isLocked,
        toleranceMultiplier: this.toleranceMultiplier,
        lockedAnchorNorm: cloneAnchor(this.lockedAnchorNorm),
      },
    };
  }

  /**
   * Advance the State Lock finite state machine by one evaluation tick.
   *
   * @param {{
   *   frameReady: boolean,
   *   scores: Record<string, number>,
   *   perception: Record<string, any>,
   *   frameMeta?: Record<string, any> | null,
   *   mode: string,
   *   poseEnabled?: boolean,
   *   isPoseLocked?: boolean,
   *   cameraResetSeq?: number,
   *   timestampMs: number
   * }} params
   * @returns {{
   *   phase: 'ADJUST_FRAME' | 'POSE_GUIDANCE' | 'POSE_LOCKED' | 'READY_TO_SHOOT',
   *   stateLock: {
   *     isLocked: boolean,
   *     toleranceMultiplier: number,
   *     lockedAnchorNorm: { cx: number, cy: number, scaleRef: number } | null
   *   }
   * }}
   */
  update({
    frameReady,
    scores,
    perception,
    frameMeta = null,
    mode,
    poseEnabled = false,
    isPoseLocked = false,
    cameraResetSeq = 0,
    timestampMs,
  }) {
    const nowMs = Number.isFinite(timestampMs) ? timestampMs : 0;
    const seqChanged = this.lastCameraResetSeq !== null && cameraResetSeq !== this.lastCameraResetSeq;
    const modeChanged = this.lastMode !== null && mode !== this.lastMode;
    const inPosePhase = this.phase === 'POSE_GUIDANCE' || this.phase === 'POSE_LOCKED';

    this.lastCameraResetSeq = cameraResetSeq;
    this.lastMode = mode;

    // Hard reset triggers: camera flip/device change, mode switch, or turning off pose mode.
    if (seqChanged || modeChanged || (inPosePhase && !poseEnabled)) {
      this._clearLock();
      return this._snapshot();
    }

    const wantsPose = mode === 'portrait' && Boolean(poseEnabled);

    switch (this.phase) {
      case 'ADJUST_FRAME':
        if (frameReady && wantsPose) {
          this._enterPoseGuidance(perception, frameMeta);
        } else if (frameReady) {
          this.phase = 'READY_TO_SHOOT';
          this.isLocked = false;
          this.lockedAnchorNorm = null;
        }
        break;

      case 'READY_TO_SHOOT':
        if (!frameReady) {
          this._clearLock();
        } else if (wantsPose) {
          this._enterPoseGuidance(perception, frameMeta);
        }
        break;

      case 'POSE_GUIDANCE':
        if (!this._isWithinRelaxedTolerance({ perception, frameMeta, scores })) {
          this._clearLock();
        } else if (isPoseLocked) {
          this.phase = 'POSE_LOCKED';
          this.poseLockedUntilMs = nowMs + this.poseLockHoldMs;
        }
        break;

      case 'POSE_LOCKED': {
        const withinHold = this.poseLockedUntilMs !== null && nowMs < this.poseLockedUntilMs;
        if (withinHold) {
          // Hold frozen during POSE_LOCKED hysteresis window (ignore breathing/blink/micro-drift).
          break;
        }
        if (!this._isWithinRelaxedTolerance({ perception, frameMeta, scores })) {
          this._clearLock();
        } else if (isPoseLocked) {
          this.phase = 'POSE_LOCKED';
        } else {
          this.phase = 'POSE_GUIDANCE';
          this.poseLockedUntilMs = null;
        }
        break;
      }

      default:
        this._clearLock();
        break;
    }

    return this._snapshot();
  }
}
