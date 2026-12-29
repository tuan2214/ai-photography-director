/**
 * Layer 2 — Geometry analysis (pure JS, zero OpenCV, zero DOM/WASM dependencies).
 * Estimates visual sky-ground horizon line, merges with IMU roll using configured
 * confidence/span rules, and tracks continuous device steadiness.
 */

import { analyzeSceneSegmentation } from './sceneSegmenter.js';

const BT601_R = 0.299;
const BT601_G = 0.587;
const BT601_B = 0.114;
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
 * Build a grayscale BT.601 luma buffer from RGBA imageData.
 * @param {{ width: number, height: number, data: ArrayLike<number> }} imageData
 * @returns {Float32Array}
 */
function toLumaBuffer(imageData) {
  const { width, height, data } = imageData;
  const total = width * height;
  const luma = new Float32Array(total);
  for (let i = 0; i < total; i += 1) {
    const p = i * 4;
    luma[i] = BT601_R * data[p] + BT601_G * data[p + 1] + BT601_B * data[p + 2];
  }
  return luma;
}

/**
 * Compute ordinary least squares line y = intercept + slope * (x - 0.5) on candidate points.
 * @param {Array<{ xNorm: number, yNorm: number }>} points
 * @returns {{ slopeNorm: number, interceptCenter: number } | null}
 */
function fitLineOLS(points) {
  const n = points.length;
  if (n < 2) return null;

  let sumX = 0;
  let sumY = 0;
  for (let i = 0; i < n; i += 1) {
    sumX += points[i].xNorm - 0.5;
    sumY += points[i].yNorm;
  }
  const meanX = sumX / n;
  const meanY = sumY / n;

  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i += 1) {
    const dx = points[i].xNorm - 0.5 - meanX;
    num += dx * (points[i].yNorm - meanY);
    den += dx * dx;
  }

  if (Math.abs(den) < 1e-8) return null;
  const slopeNorm = num / den;
  const interceptCenter = meanY - slopeNorm * meanX;
  return { slopeNorm, interceptCenter };
}

/**
 * Lightweight pure-JS sky-ground horizon estimator using column-wise vertical
 * luma gradients and deterministic pairwise consensus line fitting (RANSAC-lite).
 *
 * @param {{ width: number, height: number, data: ArrayLike<number> } | null} imageData
 * @param {Record<string, any>} geometryConfig
 * @param {number} [aspectPxOverride] - Optional physical crop height / width ratio when buffer is stretched.
 * @returns {{ horizonDeg: number, horizonYNorm: number | null, confidence: number, spanRatio: number }}
 */
export function estimateVisualHorizon(imageData, geometryConfig, aspectPxOverride) {
  if (!geometryConfig || typeof geometryConfig !== 'object') {
    throw new TypeError('geometryConfig is required');
  }
  if (
    !imageData ||
    !imageData.data ||
    !Number.isFinite(imageData.width) ||
    !Number.isFinite(imageData.height) ||
    imageData.width < 8 ||
    imageData.height < 8
  ) {
    return { horizonDeg: 0, horizonYNorm: null, confidence: 0, spanRatio: 0 };
  }

  const width = Math.floor(imageData.width);
  const height = Math.floor(imageData.height);
  if (imageData.data.length < width * height * 4) {
    return { horizonDeg: 0, horizonYNorm: null, confidence: 0, spanRatio: 0 };
  }

  const gc = geometryConfig;
  const edgeGradMin = gc.visualEdgeGradMin;
  const luma = toLumaBuffer(imageData);

  const numCols = Math.min(gc.numColsMax, Math.max(gc.numColsMin, Math.floor(width / gc.numColsDiv)));
  const stripWidth = width / numCols;
  const halfWin = Math.max(gc.windowMinPx, Math.floor(height * gc.windowHeightRatio));
  const yStart = Math.max(halfWin + 1, Math.floor(height * gc.marginTopRatio));
  const yEnd = Math.min(height - halfWin - 1, Math.floor(height * gc.marginBottomRatio));

  if (yEnd <= yStart) {
    return { horizonDeg: 0, horizonYNorm: null, confidence: 0, spanRatio: 0 };
  }

  /** @type {Array<{ xNorm: number, yNorm: number, strength: number, sign: number }>} */
  const candidates = [];
  const colProfile = new Float32Array(height);

  for (let c = 0; c < numCols; c += 1) {
    const x0 = Math.floor(c * stripWidth);
    const x1 = Math.max(x0 + 1, Math.floor((c + 1) * stripWidth));
    const spanW = x1 - x0;

    for (let y = 0; y < height; y += 1) {
      let sum = 0;
      const rowOffset = y * width;
      for (let x = x0; x < x1; x += 1) {
        sum += luma[rowOffset + x];
      }
      colProfile[y] = sum / spanW;
    }

    let bestStrength = 0;
    let bestY = -1;
    let bestSign = 0;

    for (let y = yStart; y < yEnd; y += 1) {
      let aboveSum = 0;
      let belowSum = 0;
      for (let k = 1; k <= halfWin; k += 1) {
        aboveSum += colProfile[y - k];
        belowSum += colProfile[y + k];
      }
      const grad = (aboveSum - belowSum) / halfWin;
      const strength = Math.abs(grad);
      if (strength > bestStrength) {
        bestStrength = strength;
        bestY = y;
        bestSign = grad >= 0 ? 1 : -1;
      }
    }

    if (bestY >= 0 && bestStrength >= edgeGradMin) {
      candidates.push({
        xNorm: (x0 + x1) / (2 * width),
        yNorm: (bestY + 0.5) / height,
        strength: bestStrength,
        sign: bestSign,
      });
    }
  }

  if (candidates.length < 2) {
    return { horizonDeg: 0, horizonYNorm: null, confidence: 0, spanRatio: 0 };
  }

  const inlierTolY = Math.max(gc.inlierTolPx / height, gc.inlierTolYMin);
  const aspectPx =
    typeof aspectPxOverride === 'number' && Number.isFinite(aspectPxOverride) && aspectPxOverride > 0
      ? aspectPxOverride
      : height / width;

  let bestInliers = [];
  let bestScore = -1;

  for (let i = 0; i < candidates.length; i += 1) {
    const a = candidates[i];
    for (let j = i + 1; j < candidates.length; j += 1) {
      const b = candidates[j];
      if (a.sign !== b.sign) continue;
      const dx = b.xNorm - a.xNorm;
      if (Math.abs(dx) < gc.minPairSpanX) continue;

      const slopeNorm = (b.yNorm - a.yNorm) / dx;
      const angleDeg = Math.atan(slopeNorm * aspectPx) * RAD_TO_DEG;
      if (Math.abs(angleDeg) > gc.maxCandidateLineAngleDeg) continue;

      const inliers = [];
      let strengthSum = 0;
      for (let k = 0; k < candidates.length; k += 1) {
        const pt = candidates[k];
        if (pt.sign !== a.sign) continue;
        const predY = a.yNorm + slopeNorm * (pt.xNorm - a.xNorm);
        if (Math.abs(pt.yNorm - predY) <= inlierTolY) {
          inliers.push(pt);
          strengthSum += pt.strength;
        }
      }

      const score = inliers.length * gc.inlierScoreWeight + strengthSum;
      if (score > bestScore) {
        bestScore = score;
        bestInliers = inliers;
      }
    }
  }

  if (bestInliers.length < 2) {
    return { horizonDeg: 0, horizonYNorm: null, confidence: 0, spanRatio: 0 };
  }

  const fitted = fitLineOLS(bestInliers);
  if (!fitted || fitted.interceptCenter < 0 || fitted.interceptCenter > 1) {
    return { horizonDeg: 0, horizonYNorm: null, confidence: 0, spanRatio: 0 };
  }

  const horizonDeg = Math.atan(fitted.slopeNorm * aspectPx) * RAD_TO_DEG;
  const horizonYNorm = clamp(fitted.interceptCenter, 0, 1);

  let strengthSum = 0;
  let residualSum = 0;
  for (let i = 0; i < bestInliers.length; i += 1) {
    const pt = bestInliers[i];
    const predY = fitted.interceptCenter + fitted.slopeNorm * (pt.xNorm - 0.5);
    strengthSum += pt.strength;
    residualSum += Math.abs(pt.yNorm - predY);
  }

  const inlierCount = bestInliers.length;
  const spanRatio = clamp(inlierCount / numCols, 0, 1);
  const consistency = clamp(inlierCount / candidates.length, 0, 1);
  const meanStrength = strengthSum / inlierCount;
  const strengthRatio = clamp(
    meanStrength / Math.max(edgeGradMin * gc.strengthSaturationMult, 1e-6),
    0,
    1
  );
  const meanResidual = residualSum / inlierCount;
  const fitQuality = clamp(1 - meanResidual / inlierTolY, 0, 1);

  const cw = gc.confidenceWeights;
  const confidence = clamp(
    cw.consistency * consistency + cw.strength * strengthRatio + cw.fitQuality * fitQuality,
    0,
    1
  );

  return {
    horizonDeg,
    horizonYNorm,
    confidence,
    spanRatio,
  };
}

/**
 * Select the authoritative horizon source between visual estimation and IMU roll.
 * Falls back to IMU whenever visual span, confidence, or max roll angle fails config gates.
 *
 * @param {{
 *   visual: { horizonDeg: number, horizonYNorm: number | null, confidence: number, spanRatio: number } | null,
 *   imuRollDeg: number,
 *   geometryConfig: Record<string, number>
 * }} params
 * @returns {{
 *   horizonDeg: number,
 *   horizonSource: 'ai_segmentation' | 'imu',
 *   horizonConfidence: number,
 *   horizonYNorm: number | null
 * }}
 */
export function selectHorizon({ visual = null, imuRollDeg = 0, geometryConfig }) {
  if (!geometryConfig || typeof geometryConfig !== 'object') {
    throw new TypeError('geometryConfig is required');
  }

  const safeImuRoll = Number.isFinite(imuRollDeg) ? imuRollDeg : 0;

  if (
    visual &&
    Number.isFinite(visual.horizonDeg) &&
    Number.isFinite(visual.spanRatio) &&
    Number.isFinite(visual.confidence) &&
    visual.spanRatio >= geometryConfig.visualMinSpanRatio &&
    visual.confidence >= geometryConfig.visualMinConfidence &&
    Math.abs(visual.horizonDeg) <= geometryConfig.visualMaxAbsRollDeg
  ) {
    return {
      horizonDeg: visual.horizonDeg,
      horizonSource: 'ai_segmentation',
      horizonConfidence: clamp(visual.confidence, 0, 1),
      horizonYNorm: Number.isFinite(visual.horizonYNorm) ? clamp(visual.horizonYNorm, 0, 1) : null,
    };
  }

  return {
    horizonDeg: safeImuRoll,
    horizonSource: 'imu',
    horizonConfidence: 1.0,
    horizonYNorm: null,
  };
}

/**
 * Stateful Layer 2 geometry tracker combining horizon selection with continuous
 * steadiness duration tracking derived from IMU shakeScore.
 */
export class GeometryTracker {
  /**
   * @param {{ geometry: Record<string, any>, imu: Record<string, number>, sceneSegmentation?: Record<string, number> }} config
   */
  constructor(config) {
    if (!config || !config.geometry || !config.imu) {
      throw new TypeError('config with geometry and imu sections is required');
    }
    this.geometryConfig = config.geometry;
    this.imuConfig = config.imu;
    this.sceneConfig = config.sceneSegmentation || null;
    this.steadySinceMs = null;
    this.steadyDurationMs = 0;
    this.lastSceneDiagnostics = null;
  }

  /** Clear continuous steadiness timer and last scene diagnostics (e.g. on cameraResetSeq change). */
  reset() {
    this.steadySinceMs = null;
    this.steadyDurationMs = 0;
    this.lastSceneDiagnostics = null;
  }

  /**
   * Return last scene segmentation diagnostics (shallow copy) or null if unavailable.
   * @returns {{
   *   skyRatio: number,
   *   waterRatio: number,
   *   groundRatio: number,
   *   urbanClutterScore: number,
   *   jaggedRatio: number,
   *   foregroundDetailRatio: number,
   *   visualMethod: string
   * } | null}
   */
  getLastSceneDiagnostics() {
    return this.lastSceneDiagnostics ? { ...this.lastSceneDiagnostics } : null;
  }

  /**
   * Compute Schema 14.3 `geometry` object for the current frame.
   *
   * @param {{
   *   imageData?: { width: number, height: number, data: ArrayLike<number> } | null,
   *   imuState?: { rollDeg?: number, smoothRollDeg?: number, rawRollDeg?: number, shakeScore?: number },
   *   timestampMs: number,
   *   aspectPx?: number,
   *   mode?: string
   * }} params
   * @returns {{
   *   horizonDeg: number,
   *   horizonSource: 'ai_segmentation' | 'imu',
   *   horizonConfidence: number,
   *   isSteady: boolean,
   *   horizonYNorm: number | null,
   *   steadyDurationMs: number
   * }}
   */
  update({
    imageData = null,
    imuState = {},
    timestampMs,
    aspectPx,
    mode = 'general',
    horizonPolicy = null,
    suppressCeilingAsSky = false,
  }) {
    void mode;
    const nowMs = Number.isFinite(timestampMs) ? timestampMs : 0;

    let imuRollDeg = 0;
    if (Number.isFinite(imuState?.rollDeg)) {
      imuRollDeg = imuState.rollDeg;
    } else if (Number.isFinite(imuState?.smoothRollDeg)) {
      imuRollDeg = imuState.smoothRollDeg;
    } else if (Number.isFinite(imuState?.rawRollDeg)) {
      imuRollDeg = imuState.rawRollDeg;
    }

    let selected;
    if (imageData && this.sceneConfig) {
      const pitchDeg = Number.isFinite(imuState?.pitchDeg) ? imuState.pitchDeg : 0;
      const hasRealImu = imuState?.hasImu === true;
      const scene = analyzeSceneSegmentation(
        imageData,
        this.sceneConfig,
        this.geometryConfig,
        aspectPx,
        { pitchDeg, suppressCeilingAsSky: Boolean(suppressCeilingAsSky) }
      );
      const isCluttered =
        scene.isUrbanCluttered ||
        scene.urbanClutterScore > this.sceneConfig.maxUrbanVerticalClutter ||
        scene.jaggedRatio > this.sceneConfig.maxJaggedRatio;
      const maxRollDiff = this.geometryConfig.visualImuMaxRollDiffDeg;
      const indoorSuppressed =
        this.geometryConfig.indoorSceneSuppressVisual === true &&
        (horizonPolicy === 'imu_primary' ||
          (scene.ceilingSuppressed === true && scene.skyRatio === 0));

      let visualMethod;
      if (indoorSuppressed) {
        selected = selectHorizon({
          visual: null,
          imuRollDeg,
          geometryConfig: this.geometryConfig,
        });
        visualMethod = 'imu_indoor_primary';
      } else if (isCluttered) {
        selected = selectHorizon({
          visual: null,
          imuRollDeg,
          geometryConfig: this.geometryConfig,
        });
        visualMethod = 'imu_clutter_rejected';
      } else if (
        scene.skyRatio >= this.sceneConfig.minSkyRatioForHorizon &&
        scene.spanRatio >= this.sceneConfig.minBoundarySpanRatio &&
        scene.confidence >= this.geometryConfig.visualMinConfidence &&
        Math.abs(scene.horizonDeg) <= this.geometryConfig.visualMaxAbsRollDeg
      ) {
        const rollDisagrees =
          Math.abs(scene.horizonDeg - imuRollDeg) > maxRollDiff &&
          (hasRealImu || scene.jaggedRatio > 0 || scene.spanRatio < 0.85);
        if (rollDisagrees) {
          selected = {
            horizonDeg: imuRollDeg,
            horizonSource: 'ai_segmentation',
            horizonConfidence: clamp(scene.confidence, 0, 1),
            horizonYNorm: Number.isFinite(scene.medianBoundaryYNorm)
              ? clamp(scene.medianBoundaryYNorm, 0, 1)
              : Number.isFinite(scene.horizonYNorm)
                ? clamp(scene.horizonYNorm, 0, 1)
                : null,
          };
          visualMethod = 'imu_roll_semantic_y';
        } else {
          selected = {
            horizonDeg: scene.horizonDeg,
            horizonSource: 'ai_segmentation',
            horizonConfidence: clamp(scene.confidence, 0, 1),
            horizonYNorm: Number.isFinite(scene.horizonYNorm)
              ? clamp(scene.horizonYNorm, 0, 1)
              : null,
          };
          visualMethod = 'semantic_sky';
        }
      } else {
        const visual = estimateVisualHorizon(imageData, this.geometryConfig, aspectPx);
        const edgeSelected = selectHorizon({
          visual,
          imuRollDeg,
          geometryConfig: this.geometryConfig,
        });
        if (
          edgeSelected.horizonSource === 'ai_segmentation' &&
          Math.abs(edgeSelected.horizonDeg - imuRollDeg) > maxRollDiff &&
          (hasRealImu || scene.jaggedRatio > 0 || visual.spanRatio < 0.85)
        ) {
          selected = {
            horizonDeg: imuRollDeg,
            horizonSource: 'ai_segmentation',
            horizonConfidence: edgeSelected.horizonConfidence,
            horizonYNorm: Number.isFinite(scene.medianBoundaryYNorm)
              ? clamp(scene.medianBoundaryYNorm, 0, 1)
              : edgeSelected.horizonYNorm,
          };
          visualMethod = 'imu_roll_semantic_y';
        } else {
          selected = edgeSelected;
          visualMethod =
            selected.horizonSource === 'ai_segmentation' ? 'edge_fallback' : 'imu_fallback';
        }
      }

      this.lastSceneDiagnostics = {
        skyRatio: clamp(scene.skyRatio, 0, 1),
        skyType: scene.skyType || 'none',
        waterRatio: clamp(scene.waterRatio, 0, 1),
        groundRatio: clamp(scene.groundRatio, 0, 1),
        urbanClutterScore: clamp(scene.urbanClutterScore, 0, 1),
        jaggedRatio: clamp(scene.jaggedRatio, 0, 1),
        foregroundDetailRatio: clamp(scene.foregroundDetailRatio, 0, 1),
        sunPointNorm: scene.sunPointNorm ? { ...scene.sunPointNorm } : null,
        ceilingSuppressed: Boolean(scene.ceilingSuppressed),
        horizonPolicy: indoorSuppressed ? 'imu_primary' : (horizonPolicy || 'imu_cross_check_visual'),
        visualMethod,
      };
    } else {
      this.lastSceneDiagnostics = null;
      const visual = imageData
        ? estimateVisualHorizon(imageData, this.geometryConfig, aspectPx)
        : null;
      selected = selectHorizon({ visual, imuRollDeg, geometryConfig: this.geometryConfig });
    }

    const shakeScore = Number.isFinite(imuState?.shakeScore) ? imuState.shakeScore : 0;
    if (shakeScore <= this.imuConfig.shakeSteadyMax) {
      if (this.steadySinceMs === null || nowMs < this.steadySinceMs) {
        this.steadySinceMs = nowMs;
      }
      this.steadyDurationMs = Math.max(0, nowMs - this.steadySinceMs);
    } else {
      this.steadySinceMs = null;
      this.steadyDurationMs = 0;
    }

    const isSteady =
      shakeScore <= this.imuConfig.shakeSteadyMax &&
      this.steadyDurationMs >= this.imuConfig.steadyDurationMs;

    return {
      horizonDeg: selected.horizonDeg,
      horizonSource: selected.horizonSource,
      horizonConfidence: selected.horizonConfidence,
      isSteady,
      horizonYNorm: selected.horizonYNorm,
      steadyDurationMs: this.steadyDurationMs,
    };
  }
}
