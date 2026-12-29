/**
 * Layer 3 — Pure scoring module (isolated math so Machine B can swap in ONNX at Layer 6).
 *
 * Reads all thresholds and weights strictly from passed `config`.
 * Zero DOM/browser/Layer 4+ imports.
 */

import { LEG_EXEMPT_KEYS } from '../layer2/poseLandmarksV2.js';

export const SCORE_FACTOR_KEYS = Object.freeze([
  'horizon',
  'lighting',
  'framing',
  'headroom',
  'jointCut',
  'face',
]);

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
 * Clamp finite numeric score to [0, 1], otherwise return fallback.
 * @param {unknown} value
 * @param {number} fallback
 * @returns {number}
 */
function clampScore(value, fallback) {
  return typeof value === 'number' && Number.isFinite(value) ? clamp(value, 0, 1) : fallback;
}

/**
 * Baseline horizon score from absolute roll/horizon angle vs config thresholds.
 * @param {Record<string, any>} perception
 * @param {Record<string, any>} config
 * @returns {number}
 */
function scoreHorizonBaseline(perception, config) {
  const absDeg = Math.abs(Number.isFinite(perception?.geometry?.horizonDeg) ? perception.geometry.horizonDeg : 0);
  const goodDeg = config.scoring.horizonGoodDeg;
  const zeroDeg = config.scoring.horizonZeroDeg;

  if (absDeg <= goodDeg) return 1.0;
  if (absDeg >= zeroDeg) return 0.0;
  return clamp(1 - (absDeg - goodDeg) / Math.max(zeroDeg - goodDeg, 1e-6), 0, 1);
}

/**
 * Baseline lighting score respecting `options.acceptBacklight` and prioritizing
 * truly blown-out faces over artistic rim/backlight.
 * @param {Record<string, any>} perception
 * @param {Record<string, any>} config
 * @param {{ acceptBacklight?: boolean }} options
 * @returns {number}
 */
function scoreLightingBaseline(perception, config, options = {}) {
  const l = perception?.lighting;
  const lc = config.lighting;
  if (!l || !lc) return 1.0;

  const overNorm = clamp(
    ((l.overexposedPct ?? 0) - lc.frameOverexposedWarnPct) /
      Math.max(lc.frameOverexposedBadPct - lc.frameOverexposedWarnPct, 1e-6),
    0,
    1
  );

  const underPctNorm = clamp(
    ((l.underexposedPct ?? 0) - lc.frameUnderexposedWarnPct) /
      Math.max(lc.frameUnderexposedBadPct - lc.frameUnderexposedWarnPct, 1e-6),
    0,
    1
  );

  const frameMean = Number.isFinite(l.frameMeanLuma) ? l.frameMeanLuma : lc.frameIdealMean;
  const underMeanNorm =
    frameMean < lc.frameDarkMeanMin
      ? clamp((lc.frameDarkMeanMin - frameMean) / Math.max(lc.frameDarkMeanMin, 1e-6), 0, 1)
      : 0;
  const overMeanNorm =
    frameMean > lc.frameBrightMeanMax
      ? clamp((frameMean - lc.frameBrightMeanMax) / Math.max(255 - lc.frameBrightMeanMax, 1e-6), 0, 1)
      : 0;

  // Gentle backlight penalty (scaled via config so blown-out faces always outrank backlight)
  // and completely suppressed when `acceptBacklight` is true.
  const backlitNorm =
    options.acceptBacklight || l.isBacklit === false
      ? 0
      : clamp(
          ((l.backlitDiff ?? 0) - lc.backlitDiffWarn) /
            Math.max(lc.backlitDiffBad - lc.backlitDiffWarn, 1e-6),
          0,
          1
        ) * lc.backlightPenaltyScale;

  const faceBlownNorm = l.isFaceBlownOut ? 1.0 : 0.0;
  const faceDarkNorm =
    !l.isFaceBlownOut && Number.isFinite(l.faceMeanLuma) && l.faceMeanLuma < lc.faceDarkMeanMin
      ? clamp((lc.faceDarkMeanMin - l.faceMeanLuma) / Math.max(lc.faceDarkMeanMin, 1e-6), 0, 1)
      : 0.0;

  const penalty = Math.max(
    overNorm,
    underPctNorm,
    underMeanNorm,
    overMeanNorm,
    backlitNorm,
    faceBlownNorm,
    faceDarkNorm
  );
  return clamp(1 - penalty, 0, 1);
}

/**
 * Baseline framing score measuring horizontal distance from configured third targets.
 * @param {Record<string, any>} perception
 * @param {Record<string, any>} config
 * @param {string} modeId
 * @returns {number}
 */
function scoreFramingBaseline(perception, config, modeId) {
  const box = perception?.subjects?.primaryBoxNorm;
  if (!box || !Number.isFinite(box.x) || !Number.isFinite(box.w)) return 1.0;

  const modeCfg = config.modes?.[modeId] || config.modes?.general;
  const targets = Array.isArray(modeCfg?.thirdTargets)
    ? modeCfg.thirdTargets
    : Array.isArray(config.modes?.general?.thirdTargets)
      ? config.modes.general.thirdTargets
      : [];
  const tol = modeCfg?.framingTolerance ?? config.modes?.general?.framingTolerance;
  if (targets.length === 0 || !Number.isFinite(tol) || tol <= 0) return 1.0;

  const cx = box.x + box.w / 2;
  let minDist = Infinity;
  for (const t of targets) {
    const d = Math.abs(cx - t);
    if (d < minDist) minDist = d;
  }
  const deadZoneRatio = modeCfg?.framingDeadZoneRatio ?? config.modes?.general?.framingDeadZoneRatio;
  const deadZone = tol * deadZoneRatio;
  if (minDist <= deadZone) return 1.0;
  return clamp(1 - (minDist - deadZone) / Math.max(tol, 1e-6), 0, 1);
}

/**
 * Baseline headroom score comparing subject top edge to portrait headroom config.
 * @param {Record<string, any>} perception
 * @param {Record<string, any>} config
 * @returns {number}
 */
function scoreHeadroomBaseline(perception, config) {
  const box = perception?.subjects?.primaryBoxNorm;
  const pc = config.modes?.portrait;
  if (!box || !Number.isFinite(box.y) || !pc) return 1.0;

  const top = box.y;
  const diff = Math.abs(top - pc.headroomTarget);
  if (diff <= pc.headroomTolerance) return 1.0;
  return clamp(1 - (diff - pc.headroomTolerance) / Math.max(pc.headroomMax - pc.headroomTarget, 1e-6), 0, 1);
}

/**
 * Baseline joint-cut score from clippedJoints count.
 * @param {Record<string, any>} perception
 * @param {Record<string, any>} config
 * @returns {number}
 */
function scoreJointCutBaseline(perception, config) {
  const subjects = perception?.subjects;
  const penaltyPerJoint = config.modes?.portrait?.jointCutPenaltyPerJoint;
  const exemptScales = config.scoring?.portrait?.exemptLegsOnUpperBodyScales;
  const kneeCutPenalty = config.scoring?.portrait?.kneeCutPenalty;
  const frameScale = subjects?.frameScale ?? null;
  const exemptLegs = Array.isArray(exemptScales) && frameScale !== null && exemptScales.includes(frameScale);

  const rawClipped = Array.isArray(subjects?.clippedJoints) ? subjects.clippedJoints : [];
  const effectiveClipped = exemptLegs
    ? rawClipped.filter((j) => !LEG_EXEMPT_KEYS.includes(j))
    : rawClipped;
  const clippedSet = new Set(effectiveClipped);

  let penalty = 0;
  if (effectiveClipped.length > 0 && Number.isFinite(penaltyPerJoint)) {
    penalty += effectiveClipped.length * penaltyPerJoint;
  }
  const kneeCut = Array.isArray(subjects?.kneeCutJoints) ? subjects.kneeCutJoints : [];
  if (kneeCut.length > 0 && Number.isFinite(kneeCutPenalty)) {
    const extraKneeCuts = kneeCut.filter((j) => !clippedSet.has(j));
    penalty += extraKneeCuts.length * kneeCutPenalty;
  }
  return clamp(1 - penalty, 0, 1);
}

/**
 * Baseline objective face score from faceIssues count.
 * @param {Record<string, any>} perception
 * @param {Record<string, any>} config
 * @returns {number}
 */
function scoreFaceBaseline(perception, config) {
  const issues = perception?.subjects?.faceIssues;
  const penaltyPerIssue = config.modes?.portrait?.faceIssuePenalty;
  if (!Array.isArray(issues) || issues.length === 0 || !Number.isFinite(penaltyPerIssue)) return 1.0;
  return clamp(1 - issues.length * penaltyPerIssue, 0, 1);
}

/**
 * Compute normalized factor scores and weighted total strictly from `config.scoring.weights[modeId]`.
 *
 * @param {{
 *   perception: Record<string, any>,
 *   frameMeta?: Record<string, any> | null,
 *   modeSpec?: { id: string, evaluateFactors?: Function } | null,
 *   config: Record<string, any>,
 *   options?: { acceptBacklight?: boolean, poseEnabled?: boolean, isPoseLocked?: boolean }
 * }} params
 * @returns {{ horizon: number, lighting: number, framing: number, headroom: number, jointCut: number, face: number, total: number }}
 */
export function computeScores({ perception, frameMeta = null, modeSpec = null, config, options = {} }) {
  if (!config || !config.scoring || !config.scoring.weights) {
    throw new TypeError('config with scoring.weights is required');
  }

  const modeId = modeSpec?.id || config.scoring.defaultMode;
  const modeFactors =
    typeof modeSpec?.evaluateFactors === 'function'
      ? modeSpec.evaluateFactors({ perception, frameMeta, config, options }) || {}
      : {};

  const scores = {
    horizon: clampScore(modeFactors.horizon, scoreHorizonBaseline(perception, config)),
    lighting: clampScore(modeFactors.lighting, scoreLightingBaseline(perception, config, options)),
    framing: clampScore(modeFactors.framing, scoreFramingBaseline(perception, config, modeId)),
    headroom: clampScore(modeFactors.headroom, scoreHeadroomBaseline(perception, config)),
    jointCut: clampScore(modeFactors.jointCut, scoreJointCutBaseline(perception, config)),
    face: clampScore(modeFactors.face, scoreFaceBaseline(perception, config)),
    total: 1.0,
  };

  const weights = config.scoring.weights[modeId] || config.scoring.weights[config.scoring.defaultMode] || {};
  let weightedSum = 0;
  let weightSum = 0;

  for (const key of SCORE_FACTOR_KEYS) {
    const w = Number.isFinite(weights[key]) && weights[key] > 0 ? weights[key] : 0;
    weightedSum += scores[key] * w;
    weightSum += w;
  }

  scores.total = weightSum > 0 ? clamp(weightedSum / weightSum, 0, 1) : 1.0;
  return scores;
}

/**
 * Factory returning the default pure-math scorer (mirrors future ONNX scorer swap signature).
 * @returns {typeof computeScores}
 */
export function createDefaultScorer() {
  return computeScores;
}
