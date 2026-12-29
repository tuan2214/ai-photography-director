/**
 * Layer 3 — Evaluation Engine orchestrating scoring, single-guidance selection,
 * and soft-handoff State Lock. Strictly outputs Schema 14.4 `EvaluationState`.
 */

import { computeScores } from './scorer.js';
import { GuidanceSelector } from './guidanceSelector.js';
import { StateLockController } from './stateLock.js';

/**
 * Layer 3 Evaluation Engine.
 */
export class EvaluationEngine {
  /**
   * @param {{ config: Record<string, any>, scorerFn?: typeof computeScores }} params
   */
  constructor({ config, scorerFn = computeScores }) {
    if (!config || !config.scoring) {
      throw new TypeError('config with scoring section is required');
    }
    this.config = config;
    this.scorerFn = typeof scorerFn === 'function' ? scorerFn : computeScores;
    this.guidanceSelector = new GuidanceSelector(config);
    this.stateLock = new StateLockController(config);
    this.lastResetSeq = null;
    this.lastMode = null;
  }

  /** Reset guidance timer and state lock lifecycle. */
  reset() {
    this.guidanceSelector.reset();
    this.stateLock.reset();
    this.lastResetSeq = null;
    this.lastMode = null;
  }

  /**
   * Evaluate one frame's `PerceptionData` under the active mode specification.
   *
   * @param {{
   *   perception: Record<string, any>,
   *   frameMeta?: Record<string, any> | null,
   *   modeSpec?: { id: string, evaluateFactors?: Function, guidanceFor?: Function } | null,
   *   options?: { poseEnabled?: boolean, acceptBacklight?: boolean, isPoseLocked?: boolean }
   * }} params
   * @returns {{
   *   timestampMs: number,
   *   mode: string,
   *   scores: { horizon: number, lighting: number, framing: number, headroom: number, jointCut: number, face: number, total: number },
   *   phase: 'ADJUST_FRAME' | 'POSE_GUIDANCE' | 'POSE_LOCKED' | 'READY_TO_SHOOT',
   *   frameReady: boolean,
   *   activeGuidance: { key: string, message: string, reason: string, priority: number } | null,
   *   stateLock: { isLocked: boolean, toleranceMultiplier: number, lockedAnchorNorm: { cx: number, cy: number, scaleRef: number } | null }
   * }}
   */
  evaluate({ perception, frameMeta = null, modeSpec = null, options = {} }) {
    const cameraResetSeq = frameMeta?.cameraResetSeq ?? 0;
    const mode = modeSpec?.id || this.config.scoring.defaultMode;
    if (
      (this.lastResetSeq !== null && cameraResetSeq !== this.lastResetSeq) ||
      (this.lastMode !== null && mode !== this.lastMode)
    ) {
      this.guidanceSelector.reset();
    }
    this.lastResetSeq = cameraResetSeq;
    this.lastMode = mode;

    const timestampMs = Number.isFinite(perception?.timestampMs)
      ? perception.timestampMs
      : Number.isFinite(frameMeta?.timestampMs)
        ? frameMeta.timestampMs
        : 0;

    const poseEnabled = Boolean(options.poseEnabled);
    const acceptBacklight = Boolean(options.acceptBacklight);
    const isPoseLocked = Boolean(options.isPoseLocked);
    const normalizedOptions = { poseEnabled, acceptBacklight, isPoseLocked };

    const scores = this.scorerFn({
      perception,
      frameMeta,
      modeSpec,
      config: this.config,
      options: normalizedOptions,
    });

    const selectedGuidance = this.guidanceSelector.select({
      scores,
      perception,
      frameMeta,
      modeSpec,
      options: normalizedOptions,
      timestampMs,
    });

    const isSteady = Boolean(perception?.geometry?.isSteady);
    const rawFrameReady =
      isSteady &&
      scores.total >= this.config.scoring.readyScoreThreshold &&
      selectedGuidance === null;

    const { phase, stateLock } = this.stateLock.update({
      frameReady: rawFrameReady,
      scores,
      perception,
      frameMeta,
      mode,
      poseEnabled,
      isPoseLocked,
      cameraResetSeq,
      timestampMs,
    });

    // No guidance text on viewfinder in pose phases or when ready to shoot (Spec §4.2 & §6).
    const activeGuidance =
      phase === 'POSE_GUIDANCE' || phase === 'POSE_LOCKED' || phase === 'READY_TO_SHOOT'
        ? null
        : selectedGuidance;

    // Keep frameReady true while soft-locked in pose guidance / pose locked.
    const frameReady =
      phase === 'POSE_GUIDANCE' || phase === 'POSE_LOCKED' ? true : rawFrameReady;

    return {
      timestampMs,
      mode,
      scores,
      phase,
      frameReady,
      activeGuidance,
      stateLock,
    };
  }
}
