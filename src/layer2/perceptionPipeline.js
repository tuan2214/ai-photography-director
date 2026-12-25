/**
 * Layer 2 — Perception Pipeline orchestrating Lighting (3.1), Geometry (3.2),
 * and Subjects (3.3), applying temporal EMA smoothing and resetting cleanly
 * whenever `cameraResetSeq` changes.
 *
 * Strictly outputs Schema 14.3 `PerceptionData` (ZERO advice, ZERO scores).
 */

import { analyzeLighting } from './lighting.js';
import { GeometryTracker } from './geometry.js';
import { computeFaceBox } from './subjects.js';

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
 * Exponential moving average step. Returns `next` when no previous sample exists.
 * @param {number | null | undefined} prev
 * @param {number} next
 * @param {number} alpha
 * @returns {number}
 */
function ema(prev, next, alpha) {
  if (!Number.isFinite(prev)) return next;
  return prev + alpha * (next - prev);
}

/**
 * Empty Schema 14.3 `subjects` snapshot.
 */
function emptySubjects() {
  return {
    personCount: 0,
    primaryBoxNorm: null,
    frameScale: null,
    postureBase: null,
    clippedJoints: [],
    faceIssues: [],
    avgVisibility: 0,
    landmarks2D: {},
  };
}

/**
 * Empty Schema 14.3 `lighting` snapshot when imageData is unavailable.
 */
function emptyLighting() {
  return {
    frameMeanLuma: 0,
    overexposedPct: 0,
    underexposedPct: 0,
    backlitDiff: 0,
    faceMeanLuma: null,
    faceContrast: null,
    isFaceBlownOut: false,
  };
}

/**
 * Layer 2 Perception pipeline.
 */
export class PerceptionPipeline {
  /**
   * @param {{ config: Record<string, any>, subjectDetector?: any | null }} params
   */
  constructor({ config, subjectDetector = null }) {
    if (!config || !config.lighting || !config.geometry || !config.subjects || !config.imu) {
      throw new TypeError('config with lighting, geometry, subjects, and imu sections is required');
    }
    this.config = config;
    this.subjectDetector = subjectDetector;
    this.geometryTracker = new GeometryTracker(config);
    this.lastResetSeq = null;
    this._resetSmoothBuffers();
  }

  _resetSmoothBuffers() {
    this.smoothLighting = null;
    this.smoothHorizonDeg = null;
    this.lastHorizonSource = null;
    this.smoothAvgVisibility = null;
    this.smoothLandmarks2D = {};
  }

  /**
   * Start non-blocking lazy loading of the subject detector (MediaPipe WASM).
   * @returns {Promise<boolean>}
   */
  initSubjects() {
    if (!this.subjectDetector || typeof this.subjectDetector.load !== 'function') {
      return Promise.resolve(false);
    }
    return this.subjectDetector.load();
  }

  /**
   * Reset all temporal smoothing buffers and steadiness timer.
   */
  reset() {
    this.geometryTracker.reset();
    this._resetSmoothBuffers();
  }

  /**
   * Smooth raw lighting measurements while clearing face metrics immediately when face disappears.
   * @param {ReturnType<typeof analyzeLighting>} raw
   */
  _smoothLighting(raw) {
    const alpha = this.config.lighting.smoothingAlpha;
    const prev = this.smoothLighting;

    const faceMeanLuma =
      raw.faceMeanLuma === null
        ? null
        : clamp(ema(prev?.faceMeanLuma, raw.faceMeanLuma, alpha), 0, 255);
    const faceContrast =
      raw.faceContrast === null
        ? null
        : Math.max(0, ema(prev?.faceContrast, raw.faceContrast, alpha));

    const smoothed = {
      frameMeanLuma: clamp(ema(prev?.frameMeanLuma, raw.frameMeanLuma, alpha), 0, 255),
      overexposedPct: clamp(ema(prev?.overexposedPct, raw.overexposedPct, alpha), 0, 100),
      underexposedPct: clamp(ema(prev?.underexposedPct, raw.underexposedPct, alpha), 0, 100),
      backlitDiff: ema(prev?.backlitDiff, raw.backlitDiff, alpha),
      faceMeanLuma,
      faceContrast,
      isFaceBlownOut: Boolean(raw.isFaceBlownOut),
    };

    if (raw.bands) {
      const pb = prev?.bands;
      smoothed.bands = {
        topMeanLuma: clamp(ema(pb?.topMeanLuma, raw.bands.topMeanLuma, alpha), 0, 255),
        middleMeanLuma: clamp(ema(pb?.middleMeanLuma, raw.bands.middleMeanLuma, alpha), 0, 255),
        bottomMeanLuma: clamp(ema(pb?.bottomMeanLuma, raw.bands.bottomMeanLuma, alpha), 0, 255),
        bottomContrast: Math.max(0, ema(pb?.bottomContrast, raw.bands.bottomContrast, alpha)),
        centerMeanLuma: clamp(ema(pb?.centerMeanLuma, raw.bands.centerMeanLuma, alpha), 0, 255),
        centerShadowPct: clamp(ema(pb?.centerShadowPct, raw.bands.centerShadowPct, alpha), 0, 100),
      };
    }

    this.smoothLighting = smoothed;
    return smoothed;
  }

  /**
   * Smooth horizon roll angle, resetting seed when switching between IMU and visual horizon.
   * @param {ReturnType<GeometryTracker['update']>} raw
   */
  _smoothGeometry(raw) {
    const alpha = this.config.geometry.smoothingAlpha;
    if (this.lastHorizonSource !== raw.horizonSource) {
      this.smoothHorizonDeg = raw.horizonDeg;
      this.lastHorizonSource = raw.horizonSource;
    } else {
      this.smoothHorizonDeg = ema(this.smoothHorizonDeg, raw.horizonDeg, alpha);
    }

    return {
      horizonDeg: this.smoothHorizonDeg,
      horizonSource: raw.horizonSource,
      horizonConfidence: clamp(raw.horizonConfidence, 0, 1),
      isSteady: Boolean(raw.isSteady),
      horizonYNorm: raw.horizonYNorm,
      steadyDurationMs: raw.steadyDurationMs,
    };
  }

  /**
   * Smooth subject landmarks and average visibility while clearing disappeared landmarks.
   * @param {ReturnType<typeof emptySubjects>} raw
   */
  _smoothSubjects(raw) {
    if (!raw || raw.personCount === 0) {
      this.smoothAvgVisibility = null;
      this.smoothLandmarks2D = {};
      return emptySubjects();
    }

    const alpha = this.config.subjects.smoothingAlpha;
    const avgVisibility = clamp(ema(this.smoothAvgVisibility, raw.avgVisibility, alpha), 0, 1);
    this.smoothAvgVisibility = avgVisibility;

    /** @type {Record<string, { x: number, y: number, v: number }>} */
    const nextLandmarks = {};
    const rawMap = raw.landmarks2D || {};
    for (const [name, pt] of Object.entries(rawMap)) {
      const prev = this.smoothLandmarks2D[name];
      nextLandmarks[name] = {
        x: clamp(ema(prev?.x, pt.x, alpha), 0, 1),
        y: clamp(ema(prev?.y, pt.y, alpha), 0, 1),
        v: clamp(ema(prev?.v, pt.v, alpha), 0, 1),
      };
    }
    this.smoothLandmarks2D = nextLandmarks;

    return {
      personCount: raw.personCount,
      primaryBoxNorm: raw.primaryBoxNorm ? { ...raw.primaryBoxNorm } : null,
      frameScale: raw.frameScale ?? null,
      postureBase: raw.postureBase ?? null,
      clippedJoints: Array.isArray(raw.clippedJoints) ? [...raw.clippedJoints] : [],
      faceIssues: Array.isArray(raw.faceIssues) ? [...raw.faceIssues] : [],
      avgVisibility,
      landmarks2D: nextLandmarks,
    };
  }

  /**
   * Analyze a single cropped & zoomed frame and return strict Schema 14.3 `PerceptionData`.
   *
   * @param {{
   *   frameMeta: { timestampMs: number, cameraResetSeq?: number, imu?: Record<string, any> },
   *   imageData?: { width: number, height: number, data: ArrayLike<number> } | null,
   *   imageSource?: any | null
   * }} params
   * @returns {{
   *   timestampMs: number,
   *   lighting: Record<string, any>,
   *   geometry: Record<string, any>,
   *   subjects: Record<string, any>
   * }}
   */
  analyze({ frameMeta, imageData = null, imageSource = null }) {
    const resetSeq = frameMeta?.cameraResetSeq ?? 0;
    if (this.lastResetSeq !== null && resetSeq !== this.lastResetSeq) {
      this.reset();
    }
    this.lastResetSeq = resetSeq;

    const timestampMs = Number.isFinite(frameMeta?.timestampMs) ? frameMeta.timestampMs : 0;

    // 1. Subjects (2D landmarks + faceBoxNorm)
    let rawSubjects = emptySubjects();
    let faceBoxNorm = null;
    if (this.subjectDetector && imageSource) {
      if (typeof this.subjectDetector.detectWithFaceBox === 'function') {
        const res = this.subjectDetector.detectWithFaceBox(imageSource, timestampMs);
        rawSubjects = res?.subjects ?? emptySubjects();
        faceBoxNorm = res?.faceBoxNorm ?? null;
      } else if (typeof this.subjectDetector.detect === 'function') {
        rawSubjects = this.subjectDetector.detect(imageSource, timestampMs) ?? emptySubjects();
      }
      if (!faceBoxNorm && rawSubjects.personCount > 0) {
        faceBoxNorm = computeFaceBox(rawSubjects.landmarks2D, this.config.subjects);
      }
    }

    // 2. Lighting (receives faceBoxNorm so blown-out face detection works accurately)
    let lighting;
    if (
      imageData &&
      imageData.data &&
      Number.isFinite(imageData.width) &&
      Number.isFinite(imageData.height) &&
      imageData.width > 0 &&
      imageData.height > 0
    ) {
      const rawLighting = analyzeLighting(imageData, {
        faceBoxNorm,
        lightingConfig: this.config.lighting,
      });
      lighting = this._smoothLighting(rawLighting);
    } else {
      lighting = emptyLighting();
      this.smoothLighting = null;
    }

    // 3. Geometry (visual horizon + IMU fallback + continuous steadiness timer)
    const aw = frameMeta?.analysisSize?.width;
    const ah = frameMeta?.analysisSize?.height;
    const aspectPx =
      Number.isFinite(aw) && Number.isFinite(ah) && aw > 0 && ah > 0 ? ah / aw : undefined;
    const rawGeometry = this.geometryTracker.update({
      imageData,
      imuState: frameMeta?.imu ?? {},
      timestampMs,
      aspectPx,
    });
    const geometry = this._smoothGeometry(rawGeometry);

    // 4. Smoothed subjects
    const subjects = this._smoothSubjects(rawSubjects);

    return {
      timestampMs,
      lighting,
      geometry,
      subjects,
    };
  }
}
