/**
 * Layer 2 — Perception Pipeline orchestrating Lighting (3.1), Geometry (3.2),
 * and Subjects (3.3), applying temporal anti-flicker stabilization, 1-Euro
 * landmark filtering, majority-voted frameScale/postureBase, and clean resets
 * whenever `cameraResetSeq` changes.
 *
 * Strictly outputs Schema 14.3 `PerceptionData` (ZERO advice, ZERO scores).
 */

import { analyzeLighting } from './lighting.js';
import { GeometryTracker } from './geometry.js';
import { computeFaceBox, classifySceneContext } from './subjects.js';
import { detectDishSalience } from './foodSalience.js';
import { OneEuroLandmarkFilter } from './oneEuroFilter.js';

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
 * Majority vote across a sliding window, preferring the most recent value on ties.
 * @param {Array<string>} windowArr
 * @returns {string | null}
 */
function majorityVote(windowArr) {
  if (!Array.isArray(windowArr) || windowArr.length === 0) return null;
  const counts = new Map();
  let bestVal = windowArr[windowArr.length - 1];
  let bestCount = 0;

  for (let i = windowArr.length - 1; i >= 0; i -= 1) {
    const val = windowArr[i];
    const next = (counts.get(val) || 0) + 1;
    counts.set(val, next);
    if (next > bestCount) {
      bestCount = next;
      bestVal = val;
    }
  }
  return bestVal;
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

function cloneSubjects(subjects) {
  const clonedLandmarks = {};
  for (const [k, pt] of Object.entries(subjects.landmarks2D || {})) {
    clonedLandmarks[k] = { x: pt.x, y: pt.y, v: pt.v };
  }
  const out = {
    personCount: subjects.personCount,
    primaryBoxNorm: subjects.primaryBoxNorm ? { ...subjects.primaryBoxNorm } : null,
    frameScale: subjects.frameScale ?? null,
    postureBase: subjects.postureBase ?? null,
    clippedJoints: Array.isArray(subjects.clippedJoints) ? [...subjects.clippedJoints] : [],
    faceIssues: Array.isArray(subjects.faceIssues) ? [...subjects.faceIssues] : [],
    avgVisibility: subjects.avgVisibility,
    landmarks2D: clonedLandmarks,
  };
  if (Array.isArray(subjects.kneeCutJoints)) out.kneeCutJoints = [...subjects.kneeCutJoints];
  if (Array.isArray(subjects.exemptedLegJoints)) out.exemptedLegJoints = [...subjects.exemptedLegJoints];
  return out;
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
    this.landmarkFilter = new OneEuroLandmarkFilter({
      minCutoff: config.subjects.landmarkFilterMinCutoff,
      beta: config.subjects.landmarkFilterBeta,
      dCutoff: config.subjects.landmarkFilterDCutoff,
    });
    this.lastResetSeq = null;
    this._resetSmoothBuffers();
  }

  _resetSmoothBuffers() {
    this.smoothLighting = null;
    this.smoothHorizonDeg = null;
    this.lastHorizonSource = null;
    this.smoothAvgVisibility = null;
    this.landmarkFilter.reset();
    this.countWindow = [];
    this.scaleWindow = [];
    this.postureWindow = [];
    this.stablePersonCount = 0;
    this.dropoutMisses = 0;
    this.lastStableSubjects = null;
    this.lastPrimaryCenter = null;
    this.lastDiagnostics = {
      rawPersonCount: 0,
      rawDetCount: 0,
      rawPoseCount: 0,
      rawFaceCount: 0,
      backgroundCount: 0,
      unmatchedFaceCount: 0,
      dropoutMisses: 0,
      stablePersonCount: 0,
      isCrowd: false,
      foodCount: 0,
      foodBoxNorm: null,
      foodBoxes: [],
      foodSource: 'none',
      sceneContext: 'general',
      groupEdgeClipped: false,
      primaryPersonBoxNorm: null,
      rawLandmarks: null,
      kneeCutJoints: [],
      exemptedLegJoints: [],
      lastStage: 'cached',
    };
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
   * Reset all temporal smoothing buffers, anti-flicker windows, and steadiness timer.
   */
  reset() {
    this.geometryTracker.reset();
    this._resetSmoothBuffers();
  }

  /**
   * Return last diagnostic snapshot (separate from Schema 14.3 `PerceptionData`).
   */
  getLastDiagnostics() {
    return {
      ...this.lastDiagnostics,
      foodBoxNorm: this.lastDiagnostics.foodBoxNorm
        ? { ...this.lastDiagnostics.foodBoxNorm }
        : null,
      foodBoxes: Array.isArray(this.lastDiagnostics.foodBoxes)
        ? this.lastDiagnostics.foodBoxes.map((b) => ({ ...b }))
        : [],
      primaryPersonBoxNorm: this.lastDiagnostics.primaryPersonBoxNorm
        ? { ...this.lastDiagnostics.primaryPersonBoxNorm }
        : null,
      rawLandmarks: this.lastDiagnostics.rawLandmarks
        ? { ...this.lastDiagnostics.rawLandmarks }
        : null,
      kneeCutJoints: Array.isArray(this.lastDiagnostics.kneeCutJoints)
        ? [...this.lastDiagnostics.kneeCutJoints]
        : [],
      exemptedLegJoints: Array.isArray(this.lastDiagnostics.exemptedLegJoints)
        ? [...this.lastDiagnostics.exemptedLegJoints]
        : [],
    };
  }

  /**
   * Return last scene segmentation diagnostics from GeometryTracker (or null).
   */
  getLastSceneDiagnostics() {
    return this.geometryTracker.getLastSceneDiagnostics();
  }

  /**
   * Smooth raw lighting measurements while clearing face metrics immediately when face disappears.
   * Merges optional EMA-smoothed scene ratios into `lighting.bands` when available.
   * @param {ReturnType<typeof analyzeLighting>} raw
   * @param {Record<string, any> | null} [sceneDiagnostics=null]
   */
  _smoothLighting(raw, sceneDiagnostics = null) {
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
      if (sceneDiagnostics) {
        if (Number.isFinite(sceneDiagnostics.foregroundDetailRatio)) {
          smoothed.bands.bottomDetailRatio = clamp(
            ema(pb?.bottomDetailRatio, sceneDiagnostics.foregroundDetailRatio, alpha),
            0,
            1
          );
        }
        if (Number.isFinite(sceneDiagnostics.skyRatio)) {
          smoothed.bands.skyRatio = clamp(
            ema(pb?.skyRatio, sceneDiagnostics.skyRatio, alpha),
            0,
            1
          );
        }
        if (Number.isFinite(sceneDiagnostics.waterRatio)) {
          smoothed.bands.waterRatio = clamp(
            ema(pb?.waterRatio, sceneDiagnostics.waterRatio, alpha),
            0,
            1
          );
        }
      }
    }

    if (raw.avgLuma !== undefined) smoothed.avgLuma = raw.avgLuma;
    if (raw.brightestRegion !== undefined) smoothed.brightestRegion = raw.brightestRegion;
    if (raw.lightDirection !== undefined) smoothed.lightDirection = raw.lightDirection;
    if (Array.isArray(raw.lightingTags)) smoothed.lightingTags = [...raw.lightingTags];
    if (typeof raw.isBacklit === 'boolean') smoothed.isBacklit = raw.isBacklit;
    if (raw.greenRatio !== undefined) smoothed.greenRatio = raw.greenRatio;
    if (raw.edgeDensity !== undefined) smoothed.edgeDensity = raw.edgeDensity;
    if (raw.verticalEdgeRatio !== undefined) smoothed.verticalEdgeRatio = raw.verticalEdgeRatio;
    if (Array.isArray(raw.sceneCandidates)) smoothed.sceneCandidates = [...raw.sceneCandidates];
    if (typeof raw.ceilingSuspect === 'boolean') smoothed.ceilingSuspect = raw.ceilingSuspect;
    if (typeof raw.suppressCeilingAsSky === 'boolean') {
      smoothed.suppressCeilingAsSky = raw.suppressCeilingAsSky;
    }
    if (raw.horizonPolicy !== undefined) smoothed.horizonPolicy = raw.horizonPolicy;
    if (raw.backlitDiagnostics) smoothed.backlitDiagnostics = { ...raw.backlitDiagnostics };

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
   * Stabilize person count (consensus window + dropout grace frames), majority-vote
   * frameScale/postureBase, and filter landmarks with 1-Euro adaptive smoothing.
   * @param {ReturnType<typeof emptySubjects>} raw
   * @param {number} timestampMs
   * @param {Record<string, any> | null} rawDiagnostics
   * @param {string} [mode='general']
   */
  _smoothSubjects(raw, timestampMs, rawDiagnostics = null, mode = 'general') {
    const sc = this.config.subjects;
    const rawCount = raw?.personCount ?? 0;
    const stage = rawDiagnostics?.lastStage ?? null;
    const isFreshScan =
      !stage || stage === 'scan' || stage === 'food_scan' || stage === 'landscape_scan';
    const isFreshZero =
      !stage ||
      stage === 'scan' ||
      stage === 'pose' ||
      stage === 'food_scan' ||
      stage === 'landscape_scan';

    const buildDiag = (stableCount, misses) => ({
      rawPersonCount: rawCount,
      rawDetCount: rawDiagnostics?.rawDetCount ?? 0,
      rawPoseCount: rawDiagnostics?.rawPoseCount ?? 0,
      rawFaceCount: rawDiagnostics?.rawFaceCount ?? 0,
      backgroundCount: rawDiagnostics?.backgroundCount ?? 0,
      unmatchedFaceCount: rawDiagnostics?.unmatchedFaceCount ?? 0,
      dropoutMisses: misses,
      stablePersonCount: stableCount,
      isCrowd: stableCount >= sc.crowdCountThreshold,
      foodCount: rawDiagnostics?.foodCount ?? 0,
      foodBoxNorm: rawDiagnostics?.foodBoxNorm ? { ...rawDiagnostics.foodBoxNorm } : null,
      foodBoxes: Array.isArray(rawDiagnostics?.foodBoxes)
        ? rawDiagnostics.foodBoxes.map((b) => ({ ...b }))
        : [],
      foodSource: rawDiagnostics?.foodSource ?? 'none',
      sceneContext: rawDiagnostics?.sceneContext ?? 'general',
      groupEdgeClipped: Boolean(rawDiagnostics?.groupEdgeClipped),
      primaryPersonBoxNorm: rawDiagnostics?.primaryPersonBoxNorm
        ? { ...rawDiagnostics.primaryPersonBoxNorm }
        : null,
      rawLandmarks: rawDiagnostics?.rawLandmarks
        ? { ...rawDiagnostics.rawLandmarks }
        : null,
      kneeCutJoints: Array.isArray(rawDiagnostics?.kneeCutJoints)
        ? [...rawDiagnostics.kneeCutJoints]
        : [],
      exemptedLegJoints: Array.isArray(rawDiagnostics?.exemptedLegJoints)
        ? [...rawDiagnostics.exemptedLegJoints]
        : [],
      lastStage: stage ?? 'cached',
    });

    if (!raw || rawCount === 0) {
      if (mode === 'food' && raw?.primaryBoxNorm) {
        this.smoothAvgVisibility = null;
        this.landmarkFilter.reset();
        this.countWindow = [];
        this.scaleWindow = [];
        this.postureWindow = [];
        this.stablePersonCount = 0;
        this.dropoutMisses = 0;
        this.lastStableSubjects = null;
        this.lastPrimaryCenter = null;
        this.lastDiagnostics = buildDiag(0, 0);
        return {
          ...emptySubjects(),
          personCount: 0,
          primaryBoxNorm: { ...raw.primaryBoxNorm },
        };
      }

      if (this.lastStableSubjects && this.stablePersonCount > 0) {
        const nextMisses = isFreshZero ? this.dropoutMisses + 1 : this.dropoutMisses;
        if (nextMisses < sc.dropoutGraceFrames) {
          this.dropoutMisses = nextMisses;
          this.lastDiagnostics = buildDiag(this.stablePersonCount, this.dropoutMisses);
          return cloneSubjects(this.lastStableSubjects);
        }
      }

      this.smoothAvgVisibility = null;
      this.landmarkFilter.reset();
      this.countWindow = [];
      this.scaleWindow = [];
      this.postureWindow = [];
      this.stablePersonCount = 0;
      this.dropoutMisses = 0;
      this.lastStableSubjects = null;
      this.lastPrimaryCenter = null;
      this.lastDiagnostics = buildDiag(0, 0);
      return emptySubjects();
    }

    // Active detection received -> reset dropout counter
    this.dropoutMisses = 0;

    // 1. Scan-gated consensus window for personCount (fast lock-on from 0, crowd-safe transitions)
    if (this.stablePersonCount === 0) {
      this.countWindow.push(rawCount);
      this.stablePersonCount = rawCount;
    } else if (isFreshScan) {
      this.countWindow.push(rawCount);
      while (this.countWindow.length > sc.personCountWindowSize) {
        this.countWindow.shift();
      }
      if (rawCount !== this.stablePersonCount) {
        const isCrowdTransition =
          this.stablePersonCount >= sc.crowdCountThreshold || rawCount >= sc.crowdCountThreshold;
        const requiredConfirm = isCrowdTransition
          ? Math.max(sc.countConfirmFrames, sc.crowdConfirmScans)
          : sc.countConfirmFrames;
        let occurrences = 0;
        for (const c of this.countWindow) {
          if (c === rawCount) occurrences += 1;
        }
        if (occurrences >= requiredConfirm) {
          this.stablePersonCount = rawCount;
        }
      }
    }

    // 2. Detect large primary subject jump -> reset 1-Euro landmark filter to avoid trailing blur
    const nextCenter = raw.primaryBoxNorm
      ? { x: raw.primaryBoxNorm.x + raw.primaryBoxNorm.w / 2, y: raw.primaryBoxNorm.y + raw.primaryBoxNorm.h / 2 }
      : null;
    if (nextCenter && this.lastPrimaryCenter) {
      const jumpDist = Math.hypot(nextCenter.x - this.lastPrimaryCenter.x, nextCenter.y - this.lastPrimaryCenter.y);
      if (jumpDist > sc.primaryJumpResetDist) {
        this.landmarkFilter.reset();
        this.smoothAvgVisibility = null;
        this.scaleWindow = [];
        this.postureWindow = [];
      }
    }
    this.lastPrimaryCenter = nextCenter;

    // 3. Majority vote frameScale & postureBase
    if (raw.frameScale) {
      this.scaleWindow.push(raw.frameScale);
      while (this.scaleWindow.length > sc.stateVoteWindowSize) {
        this.scaleWindow.shift();
      }
    }
    if (raw.postureBase) {
      this.postureWindow.push(raw.postureBase);
      while (this.postureWindow.length > sc.stateVoteWindowSize) {
        this.postureWindow.shift();
      }
    }
    const stableFrameScale = this.scaleWindow.length > 0 ? majorityVote(this.scaleWindow) : raw.frameScale ?? null;
    const stablePostureBase = this.postureWindow.length > 0 ? majorityVote(this.postureWindow) : raw.postureBase ?? null;

    // 4. EMA avgVisibility + 1-Euro landmark filtering
    const alpha = sc.smoothingAlpha;
    const avgVisibility = clamp(ema(this.smoothAvgVisibility, raw.avgVisibility, alpha), 0, 1);
    this.smoothAvgVisibility = avgVisibility;

    const filteredLandmarks = this.landmarkFilter.filterMap(raw.landmarks2D || {}, timestampMs);

    const stabilized = {
      personCount: this.stablePersonCount,
      primaryBoxNorm: raw.primaryBoxNorm ? { ...raw.primaryBoxNorm } : null,
      frameScale: stableFrameScale,
      postureBase: stablePostureBase,
      clippedJoints: Array.isArray(raw.clippedJoints) ? [...raw.clippedJoints] : [],
      faceIssues: Array.isArray(raw.faceIssues) ? [...raw.faceIssues] : [],
      avgVisibility,
      landmarks2D: filteredLandmarks,
    };
    if (Array.isArray(raw.kneeCutJoints)) stabilized.kneeCutJoints = [...raw.kneeCutJoints];
    if (Array.isArray(raw.exemptedLegJoints)) stabilized.exemptedLegJoints = [...raw.exemptedLegJoints];

    this.lastStableSubjects = cloneSubjects(stabilized);
    this.lastDiagnostics = buildDiag(this.stablePersonCount, 0);

    return stabilized;
  }

  /**
   * Analyze a single cropped & zoomed frame and return strict Schema 14.3 `PerceptionData`.
   *
   * @param {{
   *   frameMeta: { timestampMs: number, cameraResetSeq?: number, analysisSize?: { width?: number, height?: number }, imu?: Record<string, any> },
   *   imageData?: { width: number, height: number, data: ArrayLike<number> } | null,
   *   imageSource?: any | null,
   *   mode?: string,
   *   hasImu?: boolean
   * }} params
   * @returns {{
   *   timestampMs: number,
   *   lighting: Record<string, any>,
   *   geometry: Record<string, any>,
   *   subjects: Record<string, any>
   * }}
   */
  analyze({ frameMeta, imageData = null, imageSource = null, mode = 'general', hasImu = undefined }) {
    const resetSeq = frameMeta?.cameraResetSeq ?? 0;
    if (this.lastResetSeq !== null && resetSeq !== this.lastResetSeq) {
      this.reset();
    }
    this.lastResetSeq = resetSeq;

    const timestampMs = Number.isFinite(frameMeta?.timestampMs) ? frameMeta.timestampMs : 0;

    // 1. Subjects (2D landmarks + faceBoxNorm + diagnostics)
    let rawSubjects = emptySubjects();
    let faceBoxNorm = null;
    let rawDiagnostics = null;
    if (this.subjectDetector && imageSource) {
      if (typeof this.subjectDetector.detectWithFaceBox === 'function') {
        const res = this.subjectDetector.detectWithFaceBox(imageSource, timestampMs, { mode });
        rawSubjects = res?.subjects ?? emptySubjects();
        faceBoxNorm = res?.faceBoxNorm ?? null;
        rawDiagnostics = res?.diagnostics ?? null;
      } else if (typeof this.subjectDetector.detect === 'function') {
        rawSubjects = this.subjectDetector.detect(imageSource, timestampMs, { mode }) ?? emptySubjects();
      }
      if (!faceBoxNorm && rawSubjects.personCount > 0) {
        faceBoxNorm = computeFaceBox(rawSubjects.landmarks2D, this.config.subjects);
      }
    }

    // 1b. Pure-JS dish salience fallback when COCO ObjectDetector misses Vietnamese plates/dishes in food mode
    const hasValidImageData =
      imageData &&
      imageData.data &&
      Number.isFinite(imageData.width) &&
      Number.isFinite(imageData.height) &&
      imageData.width > 0 &&
      imageData.height > 0;

    if (mode === 'food' && hasValidImageData && (rawDiagnostics?.foodCount ?? 0) === 0) {
      const personExclude = rawDiagnostics?.primaryPersonBoxNorm
        ? [rawDiagnostics.primaryPersonBoxNorm]
        : rawSubjects.primaryBoxNorm && rawSubjects.personCount > 0
          ? [rawSubjects.primaryBoxNorm]
          : [];
      const sal = detectDishSalience(imageData, {
        excludeBoxes: personExclude,
        subjectsConfig: this.config.subjects,
      });
      if (sal?.boxNorm) {
        rawSubjects = {
          ...rawSubjects,
          primaryBoxNorm: { ...sal.boxNorm },
        };
        rawDiagnostics = {
          rawPersonCount: rawSubjects.personCount ?? 0,
          rawDetCount: 0,
          rawPoseCount: 0,
          rawFaceCount: 0,
          backgroundCount: 0,
          unmatchedFaceCount: 0,
          groupEdgeClipped: false,
          primaryPersonBoxNorm: null,
          lastStage: 'food_salience',
          ...(rawDiagnostics || {}),
          foodCount: 1,
          foodBoxNorm: { ...sal.boxNorm },
          foodBoxes: [{ ...sal.boxNorm }],
          foodSource: 'salience',
        };
      }
    }

    // 2. Lighting (runs before geometry so indoor ceiling/horizon policy can guard sky & table edges)
    const subjectBoxNorm = mode === 'food' ? (rawDiagnostics?.foodBoxNorm ?? null) : null;
    const rawLighting = hasValidImageData
      ? analyzeLighting(imageData, {
          faceBoxNorm,
          subjectBoxNorm,
          lightingConfig: this.config.lighting,
          landmarks: rawSubjects.landmarks2D,
          rawLandmarks: rawDiagnostics?.rawLandmarks ?? null,
          mode,
          timestampMs,
          geometryConfig: this.config.geometry,
          sceneConfig: this.config.sceneSegmentation,
        })
      : null;

    // Only forward indoor ceiling/horizon suppression on portrait or non-landscape person frames
    const forwardIndoorPolicy =
      rawLighting !== null &&
      mode !== 'landscape' &&
      (mode === 'portrait' || (rawSubjects.personCount ?? 0) > 0);

    // 3. Geometry (semantic scene segmentation + visual horizon + IMU fallback + steadiness timer)
    const aw = frameMeta?.analysisSize?.width;
    const ah = frameMeta?.analysisSize?.height;
    const aspectPx =
      Number.isFinite(aw) && Number.isFinite(ah) && aw > 0 && ah > 0 ? ah / aw : undefined;
    const imuStateForGeometry =
      hasImu !== undefined ? { ...(frameMeta?.imu ?? {}), hasImu: Boolean(hasImu) } : frameMeta?.imu ?? {};
    const rawGeometry = this.geometryTracker.update({
      imageData,
      imuState: imuStateForGeometry,
      timestampMs,
      aspectPx,
      mode,
      horizonPolicy: forwardIndoorPolicy ? rawLighting.horizonPolicy ?? null : null,
      suppressCeilingAsSky: forwardIndoorPolicy ? Boolean(rawLighting.suppressCeilingAsSky) : false,
    });
    const geometry = this._smoothGeometry(rawGeometry);
    const sceneDiagnostics = this.geometryTracker.getLastSceneDiagnostics();

    // 3b. Classify unified sceneContext (person+food vs background diner vs solo/group/landscape)
    const sceneContext = classifySceneContext({
      personCount: rawSubjects.personCount ?? 0,
      primaryPersonBoxNorm:
        rawDiagnostics?.primaryPersonBoxNorm ??
        (rawSubjects.personCount > 0 ? rawSubjects.primaryBoxNorm : null),
      faceBoxNorm,
      foodCount: rawDiagnostics?.foodCount ?? 0,
      foodBoxNorm: rawDiagnostics?.foodBoxNorm ?? null,
      skyRatio: sceneDiagnostics?.skyRatio ?? 0,
      skyType: sceneDiagnostics?.skyType ?? 'none',
      minSkyRatio: this.config.sceneSegmentation?.minSkyTypeRatio ?? 0,
      subjectsConfig: this.config.subjects,
    });
    rawDiagnostics = {
      ...(rawDiagnostics || {}),
      sceneContext,
    };

    // In general mode, when a dominant dish sits in front of a partial headless diner,
    // aim framing at the dish and drop misleading clippedJoints from the background diner.
    if (mode === 'general' && sceneContext === 'food_with_diner_bg' && rawDiagnostics.foodBoxNorm) {
      rawSubjects = {
        ...rawSubjects,
        primaryBoxNorm: { ...rawDiagnostics.foodBoxNorm },
        clippedJoints: [],
      };
    }

    // 4. Finalize smoothed lighting with scene ratios
    let lighting;
    if (rawLighting) {
      lighting = this._smoothLighting(rawLighting, sceneDiagnostics);
    } else {
      lighting = emptyLighting();
      this.smoothLighting = null;
    }

    // 5. Stabilized subjects (preserves food primaryBoxNorm when personCount === 0 in food mode)
    const subjects = this._smoothSubjects(rawSubjects, timestampMs, rawDiagnostics, mode);

    return {
      timestampMs,
      lighting,
      geometry,
      subjects,
    };
  }
}
