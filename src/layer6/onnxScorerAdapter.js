/**
 * Layer 6 — ONNX Scorer Adapter (Spec §4.1 & §7.2).
 *
 * Plugs cleanly into `createDirectorCore({ scorerFn })` so a fine-tuned ONNX aesthetic/lighting
 * model exported from Google Colab can replace or blend with Layer 3 math scoring without
 * touching Layers 1–4.
 *
 * Node-safe pure ESM module.
 */

import { computeScores } from '../layer3/scorer.js';

const SCORE_KEYS = ['horizon', 'lighting', 'framing', 'headroom', 'jointCut', 'face'];

function clamp01(value) {
  if (!Number.isFinite(value)) return 0;
  if (value < 0) return 0;
  if (value > 1) return 1;
  return value;
}

/**
 * Legacy fallback scorer kept for backward compatibility.
 * Old signature: `{ factors: { horizon, ... }, weights: { horizon, ... } }`.
 * Used when callers still pass `{ factors, weights }` (e.g. existing tests).
 * @param {{ factors?: Record<string, number>, weights?: Record<string, number> }} params
 * @returns {{ horizon: number, lighting: number, framing: number, headroom: number, jointCut: number, face: number, total: number }}
 */
function legacyFallbackScorer({ factors = {}, weights = {} } = {}) {
  const scores = {};
  let weightedSum = 0;
  let totalWeight = 0;

  for (const key of SCORE_KEYS) {
    const val = clamp01(Number.isFinite(factors[key]) ? factors[key] : 1);
    scores[key] = val;
    const w = Number.isFinite(weights[key]) && weights[key] > 0 ? weights[key] : 0;
    if (w > 0) {
      weightedSum += val * w;
      totalWeight += w;
    }
  }

  scores.total = totalWeight > 0 ? clamp01(weightedSum / totalWeight) : 0;
  return scores;
}

/**
 * Default fallback scorer matching `EvaluationEngine.scorerFn` signature.
 *
 * New signature: `{ perception, frameMeta, modeSpec, config, options }`.
 * Delegates to Layer 3 `computeScores` so all six factors plus `total` are
 * computed strictly from `config.scoring.weights[modeId]`.
 *
 * Falls back to the legacy `{ factors, weights }` behaviour when called with
 * the old shape, and degrades to neutral scores when `config` is incomplete.
 * @param {{
 *   perception?: Record<string, any>,
 *   frameMeta?: Record<string, any> | null,
 *   modeSpec?: { id: string } | null,
 *   config?: Record<string, any>,
 *   options?: Record<string, any>,
 *   factors?: Record<string, number>,
 *   weights?: Record<string, number>,
 * }} params
 * @returns {{ horizon: number, lighting: number, framing: number, headroom: number, jointCut: number, face: number, total: number }}
 */
function defaultFallbackScorer(params = {}) {
  // New EvaluationEngine signature: { perception, frameMeta, modeSpec, config, options }
  if (params && (params.perception !== undefined || params.config !== undefined)) {
    try {
      return computeScores({
        perception: params.perception,
        frameMeta: params.frameMeta ?? null,
        modeSpec: params.modeSpec ?? null,
        config: params.config,
        options: params.options ?? {},
      });
    } catch {
      // config incomplete (e.g. no scoring.weights) -> degrade to neutral legacy scores
    }
  }

  // Legacy backward-compatible signature: { factors, weights }
  return legacyFallbackScorer(params);
}

/**
 * Create a `scorerFn` compatible with Layer 3 `EvaluationEngine`.
 *
 * @param {Object} [options]
 * @param {{ predictScores?: (features: number[]) => number[] | null } | null} [options.modelRunner=null]
 *   Optional synchronous runner wrapping a pre-loaded ONNX Runtime Web session.
 * @param {Function} [options.fallbackScorer]
 * @param {number} [options.blendAlpha=0.5] - Weight of ONNX output when blended with fallback (0..1).
 */
export function createOnnxScorerAdapter({
  modelRunner = null,
  fallbackScorer = defaultFallbackScorer,
  blendAlpha = 0.5,
} = {}) {
  const alpha = clamp01(blendAlpha);

  return function onnxScorerFn(params = {}) {
    const base = fallbackScorer(params);
    if (!modelRunner || typeof modelRunner.predictScores !== 'function') {
      return base;
    }

    const features = SCORE_KEYS.map((key) => clamp01(base[key]));
    let predicted = null;
    try {
      predicted = modelRunner.predictScores(features);
    } catch {
      return base;
    }

    if (!Array.isArray(predicted) || predicted.length < 1) {
      return base;
    }

    const modelTotal = clamp01(predicted[0]);
    return {
      ...base,
      total: clamp01((1 - alpha) * base.total + alpha * modelTotal),
    };
  };
}
