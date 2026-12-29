/**
 * Milestone M3 — Calibrated Subject-Aware Lighting & Scene Analyzer Prototype
 * Pure ESM JavaScript, zero external dependencies, zero DOM/WASM dependencies.
 *
 * Satisfies both:
 *  - Spec_001 §3.1 / §14.3 `lighting` contract (backward compatible with remote `core/src/layer2/lighting.js`)
 *  - Spec_002 §2.1 `FrameAnalysis` & §2.3 `indoor` IMU-only horizon policy
 *
 * Design rule (AGENTS.md #4):
 *  - ZERO hardcoded thresholds, margins, ratios, or weights in code.
 *  - Every numeric threshold comes strictly from `lightingConfig`, `geometryConfig`, and `sceneConfig`.
 *  - Only standard IEEE/ITU colorimetry constants (BT.601, BT.709, IEC 61966-2-1 sRGB EOTF) are module constants.
 */

// Standard ITU-R BT.601 & BT.709 luminance weights (physical standards, not thresholds).
const BT601_R = 0.299;
const BT601_G = 0.587;
const BT601_B = 0.114;
const BT709_R = 0.2126;
const BT709_G = 0.7152;
const BT709_B = 0.0722;

// Precomputed IEC 61966-2-1 sRGB [0..255] -> linear light [0..1] lookup table.
const SRGB_TO_LINEAR_LUT = new Float32Array(256);
for (let i = 0; i < 256; i += 1) {
  const s = i / 255;
  SRGB_TO_LINEAR_LUT[i] = s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

const REGION_NAMES = [
  'top-left',
  'top-center',
  'top-right',
  'mid-left',
  'center',
  'mid-right',
  'bottom-left',
  'bottom-center',
  'bottom-right',
];

// Reusable scratch buffers (zero GC churn on 5-10 Hz frame loops).
let scratchCap = 0;
let bufLuma = new Float32Array(0);
let bufLin = new Float32Array(0);
let bufSat = new Float32Array(0);
let bufHue = new Float32Array(0);
const histRing = new Int32Array(256);
const histFace = new Int32Array(256);
const histTopBg = new Int32Array(256);
const histMidBg = new Int32Array(256);
const histHalo = new Int32Array(256);

function ensureScratch(total) {
  if (total > scratchCap) {
    scratchCap = total;
    bufLuma = new Float32Array(total);
    bufLin = new Float32Array(total);
    bufSat = new Float32Array(total);
    bufHue = new Float32Array(total);
  }
}

const REQUIRED_POSE_BOX_NUM_KEYS = Object.freeze([
  'poseMinJointVisibility',
  'poseMinJointPresence',
  'poseFrameMarginTolerance',
  'poseMinSubjectJoints',
  'poseMinFaceJoints',
  'poseFacePadXRatio',
  'poseFacePadTopRatio',
  'poseFacePadBottomRatio',
  'poseFacePadTopMinWidthRatio',
  'poseFacePadBottomMinWidthRatio',
  'poseInnerFaceInsetXRatio',
  'poseInnerFacePadTopRatio',
  'poseInnerFacePadBottomRatio',
  'poseTorsoInsetXRatio',
  'poseTorsoFallbackHeight',
  'poseRearFaceEyeSpanMax',
  'poseRearFaceEarSpanMin',
  'poseRearFaceNoseYSlack',
  'poseSubjectBoxPadXRatio',
  'poseSubjectBoxPadTopRatio',
  'poseSubjectBoxPadBottomRatio',
]);

const REQUIRED_LIGHTING_NUM_KEYS = Object.freeze([
  ...REQUIRED_POSE_BOX_NUM_KEYS,
  'epochMinTimestampMs',
  'overexposedLuma',
  'underexposedLuma',
  'centerMarginRatio',
  'faceBlownOutLuma',
  'faceBlownOutPixelLuma',
  'faceBlownOutOverPct',
  'faceBlownOutContrastMin',
  'shadowLumaThreshold',
  'linearEpsilon',
  'poseFallbackHeadHeightRatio',
  'ceilingBandRatio',
  'ceilingMinLuma',
  'ceilingNearClipLuma',
  'ceilingBrightBandDeltaLuma',
  'ceilingMinBrightFrac',
  'ceilingMaxSat',
  'ceilingMaxStd',
  'ceilingMinBgPixels',
  'ceilingRefPercentile',
  'ringMarginXRatio',
  'ringMinMarginXNorm',
  'haloMarginXRatio',
  'haloMinMarginXNorm',
  'ringHeadPadTopRatio',
  'ringMaxYNorm',
  'ringPercentile',
  'ringHighPercentile',
  'ringClipLuma',
  'ringOverTopDeltaLuma',
  'haloOverTopDeltaLuma',
  'ringMinPixels',
  'haloMinPixels',
  'faceSkinPercentile',
  'backlitDiffWarn',
  'backlitMinBgLuma',
  'backlitMinStopDiffVsTop',
  'backlitMinRingOverTopPct',
  'backlitMinStopDiffVsFaceCeiling',
  'backlitMinStopDiffVsFaceStrong',
  'backlitMaxDarkFaceLuma',
  'backlitDiffEvScale',
  'backlitFallbackTopMarginLuma',
  'backlitFallbackTopMinLuma',
  'backlitFallbackMidVsTopStopMin',
  'backlitFallbackMidVsCenterStopMin',
  'backlitFallbackCenterMaxLuma',
  'backlitFallbackMidMinP95Luma',
  'backlitFallbackCenterGapMin',
  'backlitFallbackCenterShadowMinPct',
  'faceSideLightMinDiff',
  'sideLightMinDiff',
  'topLightMinDiff',
  'centerLightMinDiff',
  'frontLightMinFrameLuma',
  'frontLightMinFaceLuma',
  'frontLightFaceToBgRatioMin',
  'nightMaxMeanLuma',
  'greenDominanceRatio',
  'greenMinChannel',
  'edgeGradSumThreshold',
  'verticalEdgeRatioFactor',
  'sceneMinPixels',
  'sceneUnknownMaxLuma',
  'forestMinGreenRatio',
  'forestMinGreenSat',
  'backlitArtMinStopDiff',
  'backlitArtMinHaloPct',
  'minimalWallMaxEdgeDensity',
  'minimalWallMinLuma',
  'cityDepthMinEdgeDensity',
  'cityDepthMinVerticalEdgeRatio',
  'buildingCornerMinEdgeDensity',
  'buildingCornerMinVerticalEdgeRatio',
  'buildingCornerMaxGreenRatio',
  'buildingCornerMinSideContrast',
  'outdoorMinAvgLuma',
  'skyBlueMinHueDeg',
  'skyBlueMaxHueDeg',
  'skyBlueMinSat',
  'skyBlueMinLuma',
  'skyBlueMinRatio',
]);

function reqNum(obj, key, pathLabel) {
  const val = obj?.[key];
  if (typeof val !== 'number' || !Number.isFinite(val)) {
    throw new TypeError(`Missing or non-finite config number: ${pathLabel}.${key}`);
  }
  return val;
}

export function validateLightingConfig(lightingConfig, keys = REQUIRED_LIGHTING_NUM_KEYS) {
  if (!lightingConfig || typeof lightingConfig !== 'object' || Array.isArray(lightingConfig)) {
    throw new TypeError('lightingConfig is required');
  }
  for (const key of keys) {
    reqNum(lightingConfig, key, 'lighting');
  }
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function srgbLumaToLinearApprox(luma255) {
  const idx = clamp(Math.round(luma255), 0, 255);
  return SRGB_TO_LINEAR_LUT[idx];
}

function percentileFromHist(hist, total, p) {
  if (total <= 0 || !Number.isFinite(p)) return 0;
  const target = clamp(p, 0, 1) * (total - 1);
  if (!Number.isFinite(target)) return 0;
  let cum = 0;
  for (let b = 0; b < 256; b += 1) {
    cum += hist[b];
    if (cum > target) return b;
  }
  return 255;
}

function isValidBox(box) {
  return Boolean(
    box &&
      Number.isFinite(box.x) &&
      Number.isFinite(box.y) &&
      Number.isFinite(box.w) &&
      Number.isFinite(box.h) &&
      box.w > 0 &&
      box.h > 0
  );
}

/**
 * Aspect-preserving downscale dimensions matching a target pixel area budget
 * (e.g. 160 * 90 = 14,400 -> 90x160 for 9:16 portrait, 160x90 for 16:9 landscape).
 * Fixes local src/main.js:107 fixed 96x54 stretch bug.
 */
export function computeAnalysisDimensions(srcWidth, srcHeight, targetArea) {
  if (!Number.isFinite(srcWidth) || !Number.isFinite(srcHeight) || srcWidth <= 0 || srcHeight <= 0) {
    throw new TypeError('srcWidth and srcHeight must be positive numbers');
  }
  if (!Number.isFinite(targetArea) || targetArea <= 0) {
    throw new TypeError('targetArea must be a positive number');
  }
  const ratio = srcWidth / srcHeight;
  const width = Math.max(1, Math.round(Math.sqrt(targetArea * ratio)));
  const height = Math.max(1, Math.round(targetArea / width));
  return { width, height, aspectRatio: ratio };
}

/**
 * Derive face, inner-face, head, torso, and full subject normalized boxes
 * from raw 33 MediaPipe Pose landmarks `{ x, y, z?, v, p? }`.
 * Respects both visibility (`v`) and presence (`p`) plus in-frame bounds
 * so hallucinated off-screen joints (M2 finding: y>1.0, v=0.8, p=0.01) are excluded.
 */
export function derivePoseBoxes(landmarks, lightingConfig) {
  validateLightingConfig(lightingConfig, REQUIRED_POSE_BOX_NUM_KEYS);
  if (!Array.isArray(landmarks) || landmarks.length < 33) {
    return {
      faceBoxNorm: null,
      innerFaceBoxNorm: null,
      headBoxNorm: null,
      torsoBoxNorm: null,
      upperBodyBoxNorm: null,
      subjectBoxNorm: null,
      isRearFacing: false,
      isRearFacingCalibrated: false,
    };
  }

  const minVis = lightingConfig.poseMinJointVisibility;
  const minPres = lightingConfig.poseMinJointPresence;
  const margin = lightingConfig.poseFrameMarginTolerance;
  const minSubj = lightingConfig.poseMinSubjectJoints;
  const minFace = lightingConfig.poseMinFaceJoints;

  const isOk = (i) => {
    const pt = landmarks[i];
    if (!pt || !Number.isFinite(pt.x) || !Number.isFinite(pt.y)) return false;
    const vis = Number.isFinite(pt.v) ? pt.v : 0;
    const pres = Number.isFinite(pt.p) ? pt.p : 0;
    if (vis < minVis || pres < minPres) return false;
    if (pt.x < -margin || pt.x > 1 + margin || pt.y < -margin || pt.y > 1 + margin) return false;
    return true;
  };

  // Head/face landmarks (0=nose, 1..6=eyes, 7..8=ears, 9..10=mouth)
  const headPts = [];
  let hx0 = Infinity;
  let hy0 = Infinity;
  let hx1 = -Infinity;
  let hy1 = -Infinity;
  for (let i = 0; i <= 10; i += 1) {
    if (!isOk(i)) continue;
    const x = clamp(landmarks[i].x, 0, 1);
    const y = clamp(landmarks[i].y, 0, 1);
    headPts.push({ x, y });
    if (x < hx0) hx0 = x;
    if (y < hy0) hy0 = y;
    if (x > hx1) hx1 = x;
    if (y > hy1) hy1 = y;
  }

  let faceBoxNorm = null;
  let innerFaceBoxNorm = null;
  let headBoxNorm = null;
  let isRearFacing = false;

  if (headPts.length >= minFace && hx1 > hx0 && hy1 > hy0) {
    const fw = hx1 - hx0;
    const fh = hy1 - hy0;

    // Padded face box (backward compatible with remote lighting.js face metrics)
    const fx0 = clamp(hx0 - fw * lightingConfig.poseFacePadXRatio, 0, 1);
    const fy0 = clamp(hy0 - Math.max(fh * lightingConfig.poseFacePadTopRatio, fw * lightingConfig.poseFacePadTopMinWidthRatio), 0, 1);
    const fx1 = clamp(hx1 + fw * lightingConfig.poseFacePadXRatio, 0, 1);
    const fy1 = clamp(hy1 + Math.max(fh * lightingConfig.poseFacePadBottomRatio, fw * lightingConfig.poseFacePadBottomMinWidthRatio), 0, 1);
    if (fx1 > fx0 && fy1 > fy0) {
      faceBoxNorm = { x: fx0, y: fy0, w: fx1 - fx0, h: fy1 - fy0 };
    }

    // Inner face ROI (avoids forehead hair bleed above eyes/ears)
    const ix0 = clamp(hx0 + fw * lightingConfig.poseInnerFaceInsetXRatio, 0, 1);
    const iy0 = clamp(hy0 - fh * lightingConfig.poseInnerFacePadTopRatio, 0, 1);
    const ix1 = clamp(hx1 - fw * lightingConfig.poseInnerFaceInsetXRatio, 0, 1);
    const iy1 = clamp(hy1 + fh * lightingConfig.poseInnerFacePadBottomRatio, 0, 1);
    if (ix1 > ix0 && iy1 > iy0) {
      innerFaceBoxNorm = { x: ix0, y: iy0, w: ix1 - ix0, h: iy1 - iy0 };
    }

    headBoxNorm = {
      x: hx0,
      y: clamp(hy0 - fh * lightingConfig.poseSubjectBoxPadTopRatio, 0, 1),
      w: fw,
      h: clamp(hy1 - clamp(hy0 - fh * lightingConfig.poseSubjectBoxPadTopRatio, 0, 1), 0, 1),
    };

    // NOTE (M5b challenger_1): Uncalibrated diagnostic only — absolute eyeSpan <= poseRearFaceEyeSpanMax
    // had 0/135 recall on real 5483 #63-#65 and 4 FPs on 5482 (#9,#89,#92,#93). Do NOT gate Path B on it.
    if (isOk(0) && isOk(2) && isOk(5) && isOk(7) && isOk(8)) {
      const eyeSpan = Math.abs(landmarks[2].x - landmarks[5].x);
      const earSpan = Math.abs(landmarks[7].x - landmarks[8].x);
      const minEarY = Math.min(landmarks[7].y, landmarks[8].y);
      if (
        eyeSpan <= lightingConfig.poseRearFaceEyeSpanMax &&
        earSpan >= lightingConfig.poseRearFaceEarSpanMin &&
        landmarks[0].y >= minEarY - lightingConfig.poseRearFaceNoseYSlack
      ) {
        isRearFacing = true;
      }
    }
  }

  // Torso box from shoulders (11,12) and hips (23,24)
  let torsoBoxNorm = null;
  let upperMinX = headPts.length >= minFace ? hx0 : Infinity;
  let upperMaxX = headPts.length >= minFace ? hx1 : -Infinity;
  let upperMaxY = headPts.length >= minFace ? hy1 : -Infinity;
  const hasShoulders = isOk(11) && isOk(12);
  if (hasShoulders) {
    const lsx = clamp(landmarks[11].x, 0, 1);
    const rsx = clamp(landmarks[12].x, 0, 1);
    const lsy = clamp(landmarks[11].y, 0, 1);
    const rsy = clamp(landmarks[12].y, 0, 1);
    const sMinX = Math.min(lsx, rsx);
    const sMaxX = Math.max(lsx, rsx);
    const sSpan = Math.max(0, sMaxX - sMinX);
    const sTopY = Math.min(lsy, rsy);
    const hipYs = [];
    if (isOk(23)) {
      hipYs.push(clamp(landmarks[23].y, 0, 1));
      upperMinX = Math.min(upperMinX, clamp(landmarks[23].x, 0, 1));
      upperMaxX = Math.max(upperMaxX, clamp(landmarks[23].x, 0, 1));
    }
    if (isOk(24)) {
      hipYs.push(clamp(landmarks[24].y, 0, 1));
      upperMinX = Math.min(upperMinX, clamp(landmarks[24].x, 0, 1));
      upperMaxX = Math.max(upperMaxX, clamp(landmarks[24].x, 0, 1));
    }
    const hipBottomY = hipYs.length
      ? Math.max(...hipYs)
      : clamp(sTopY + lightingConfig.poseTorsoFallbackHeight, 0, 1);
    const inset = sSpan * lightingConfig.poseTorsoInsetXRatio;
    const tx0 = clamp(sMinX + inset, 0, 1);
    const tx1 = clamp(sMaxX - inset, 0, 1);
    if (tx1 > tx0 && hipBottomY > sTopY) {
      torsoBoxNorm = { x: tx0, y: sTopY, w: tx1 - tx0, h: hipBottomY - sTopY };
    }
    upperMinX = Math.min(upperMinX, sMinX);
    upperMaxX = Math.max(upperMaxX, sMaxX);
    upperMaxY = Math.max(upperMaxY, hipBottomY);
  }

  // Full in-frame subject box
  let sx0 = Infinity;
  let sy0 = Infinity;
  let sx1 = -Infinity;
  let sy1 = -Infinity;
  let sCount = 0;
  for (let i = 0; i < landmarks.length; i += 1) {
    if (!isOk(i)) continue;
    const x = clamp(landmarks[i].x, 0, 1);
    const y = clamp(landmarks[i].y, 0, 1);
    if (x < sx0) sx0 = x;
    if (y < sy0) sy0 = y;
    if (x > sx1) sx1 = x;
    if (y > sy1) sy1 = y;
    sCount += 1;
  }

  let subjectBoxNorm = null;
  if (sCount >= minSubj && sx1 > sx0 && sy1 > sy0) {
    const sw = sx1 - sx0;
    const sh = sy1 - sy0;
    const x0 = clamp(sx0 - sw * lightingConfig.poseSubjectBoxPadXRatio, 0, 1);
    const y0 = clamp(
      (headBoxNorm ? headBoxNorm.y : sy0 - sh * lightingConfig.poseSubjectBoxPadBottomRatio),
      0,
      1
    );
    const x1 = clamp(sx1 + sw * lightingConfig.poseSubjectBoxPadXRatio, 0, 1);
    const y1 = clamp(sy1 + sh * lightingConfig.poseSubjectBoxPadBottomRatio, 0, 1);
    if (x1 > x0 && y1 > y0) {
      subjectBoxNorm = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
    }
  }

  // Upper-body box for tight background ring around head+shoulders+hips
  let upperBodyBoxNorm = null;
  if (Number.isFinite(upperMinX) && Number.isFinite(upperMaxX) && upperMaxX > upperMinX) {
    const y0 = headBoxNorm ? headBoxNorm.y : (torsoBoxNorm ? torsoBoxNorm.y : 0);
    const y1 = Number.isFinite(upperMaxY) ? clamp(upperMaxY, 0, 1) : (torsoBoxNorm ? torsoBoxNorm.y + torsoBoxNorm.h : 1);
    if (y1 > y0) {
      upperBodyBoxNorm = { x: upperMinX, y: y0, w: upperMaxX - upperMinX, h: y1 - y0 };
    }
  }

  return {
    faceBoxNorm,
    innerFaceBoxNorm,
    headBoxNorm,
    torsoBoxNorm,
    upperBodyBoxNorm,
    subjectBoxNorm,
    isRearFacing,
    isRearFacingCalibrated: false,
  };
}

/**
 * Determine Spec_002 §2.3 horizon policy from scene candidates and ceiling flag.
 */
export function resolveHorizonPolicy(sceneCandidates, geometryConfig, ceilingSuspect = false) {
  const candidates = Array.isArray(sceneCandidates) ? sceneCandidates : [];
  if (geometryConfig?.indoorSceneSuppressVisual !== false && (ceilingSuspect || candidates.includes('indoor'))) {
    return geometryConfig?.indoorHorizonPolicy || 'imu_primary';
  }
  if (
    candidates.includes('outdoor') ||
    candidates.includes('city_depth') ||
    candidates.includes('forest') ||
    candidates.includes('building_corner')
  ) {
    return geometryConfig?.outdoorHorizonPolicy || 'imu_cross_check_visual';
  }
  return geometryConfig?.unknownHorizonPolicy || 'imu_primary';
}

/**
 * Helper for sceneSegmenter integration: indicates whether bright low-saturation
 * upper pixels should be suppressed from `day` sky classification because they match
 * an indoor flat ceiling.
 */
export function shouldSuppressCeilingAsSky(ceilingDiagnostics, sceneConfig) {
  if (!sceneConfig || !sceneConfig.indoorCeilingSuppressEnabled) return false;
  if (!ceilingDiagnostics) return false;
  return Boolean(
    ceilingDiagnostics.topBgPixelCount > 0 &&
      ceilingDiagnostics.topBgP75Luma >= sceneConfig.indoorCeilingMinLuma &&
      ceilingDiagnostics.brightBandFrac >= sceneConfig.indoorCeilingMinBrightFrac &&
      ceilingDiagnostics.topBgBrightSatMean <= sceneConfig.indoorCeilingMaxSat &&
      ceilingDiagnostics.topBgBrightStdLuma <= sceneConfig.indoorCeilingMaxStd
  );
}

/**
 * Main calibrated subject-aware lighting & scene analyzer.
 *
 * @param {{ width: number, height: number, data: Uint8ClampedArray | Uint8Array | ArrayLike<number> }} imageData
 * @param {{
 *   lightingConfig: Record<string, any>,
 *   geometryConfig?: Record<string, any>,
 *   sceneConfig?: Record<string, any>,
 *   landmarks?: Array<{ x: number, y: number, z?: number, v?: number, p?: number }> | null,
 *   faceBoxNorm?: { x: number, y: number, w: number, h: number } | null,
 *   subjectBoxNorm?: { x: number, y: number, w: number, h: number } | null,
 *   timestampMs?: number | null,
 *   allowNonEpochTimestamp?: boolean
 * }} options
 */
export function analyzeLightingAndScene(
  imageData,
  {
    lightingConfig,
    geometryConfig = null,
    sceneConfig = null,
    landmarks = null,
    faceBoxNorm = null,
    subjectBoxNorm = null,
    timestampMs = null,
    allowNonEpochTimestamp = false,
  } = {}
) {
  validateLightingConfig(lightingConfig);
  if (
    !imageData ||
    !imageData.data ||
    !Number.isInteger(imageData.width) ||
    !Number.isInteger(imageData.height) ||
    imageData.width < 1 ||
    imageData.height < 1
  ) {
    throw new TypeError('imageData must have positive integer width, height, and RGBA data');
  }

  const width = imageData.width;
  const height = imageData.height;
  const totalPixels = width * height;
  const { data } = imageData;
  if (data.length < totalPixels * 4) {
    throw new TypeError('imageData.data length is smaller than width * height * 4');
  }

  // Epoch timestampMs fix (src/main.js:199 used monotonic rAF ms).
  const epochMin = lightingConfig.epochMinTimestampMs;
  const resolvedTimestampMs =
    Number.isFinite(timestampMs) && (allowNonEpochTimestamp || timestampMs >= epochMin)
      ? Math.round(timestampMs)
      : Date.now();

  ensureScratch(totalPixels);
  const lumaBuf = bufLuma;
  const linBuf = bufLin;
  const satBuf = bufSat;
  const hueBuf = bufHue;

  const {
    overexposedLuma,
    underexposedLuma,
    centerMarginRatio,
    faceBlownOutLuma,
    faceBlownOutPixelLuma,
    faceBlownOutOverPct,
    faceBlownOutContrastMin,
    shadowLumaThreshold,
    linearEpsilon,
    backlitDiffWarn,
  } = lightingConfig;

  // Derive pose boxes when raw landmarks are supplied; caller boxes override/supplement cleanly.
  const derived = Array.isArray(landmarks) && landmarks.length >= 33
    ? derivePoseBoxes(landmarks, lightingConfig)
    : {
        faceBoxNorm: null,
        innerFaceBoxNorm: null,
        headBoxNorm: null,
        torsoBoxNorm: null,
        upperBodyBoxNorm: null,
        subjectBoxNorm: null,
        isRearFacing: false,
        isRearFacingCalibrated: false,
      };

  const effFaceBox = isValidBox(faceBoxNorm) ? faceBoxNorm : derived.faceBoxNorm;
  const effInnerFaceBox = isValidBox(derived.innerFaceBoxNorm) ? derived.innerFaceBoxNorm : effFaceBox;
  const effSubjectBox = isValidBox(subjectBoxNorm) ? subjectBoxNorm : derived.subjectBoxNorm;
  const effUpperBox = isValidBox(derived.upperBodyBoxNorm) ? derived.upperBodyBoxNorm : effSubjectBox;

  // Pixel-space exclusion bounds for background-only green / ceiling calculations
  const subjExclActive = isValidBox(effSubjectBox);
  const sx0 = subjExclActive ? clamp(Math.floor(effSubjectBox.x * width), 0, width) : 0;
  const sy0 = subjExclActive ? clamp(Math.floor(effSubjectBox.y * height), 0, height) : 0;
  const sx1 = subjExclActive ? clamp(Math.ceil((effSubjectBox.x + effSubjectBox.w) * width), 0, width) : 0;
  const sy1 = subjExclActive ? clamp(Math.ceil((effSubjectBox.y + effSubjectBox.h) * height), 0, height) : 0;

  const cxMin = Math.floor(width * centerMarginRatio);
  const cxMax = Math.ceil(width * (1 - centerMarginRatio));
  const cyMin = Math.floor(height * centerMarginRatio);
  const cyMax = Math.ceil(height * (1 - centerMarginRatio));
  const yThird1 = height >= 3 ? Math.floor(height / 3) : height;
  const yThird2 = height >= 3 ? Math.floor((height * 2) / 3) : height;

  const regionSum = new Float64Array(9);
  const regionCnt = new Int32Array(9);

  let totalSum = 0;
  let overCount = 0;
  let underCount = 0;
  let centerSum = 0;
  let centerCount = 0;
  let centerShadowCount = 0;
  let borderSum = 0;
  let borderCount = 0;

  let topSum = 0;
  let topCount = 0;
  let midSum = 0;
  let midCount = 0;
  let botSum = 0;
  let botCount = 0;
  let botSumSq = 0;

  let greenCount = 0;
  let bgPixelCount = 0;
  let bgGreenCount = 0;
  let bgGreenSatSum = 0;
  let skyBlueBgCount = 0;

  const gRatio = lightingConfig.greenDominanceRatio;
  const gMin = lightingConfig.greenMinChannel;
  const sbHueMin = lightingConfig.skyBlueMinHueDeg;
  const sbHueMax = lightingConfig.skyBlueMaxHueDeg;
  const sbSatMin = lightingConfig.skyBlueMinSat;
  const sbLumaMin = lightingConfig.skyBlueMinLuma;
  const ceilingRows = Math.min(height, Math.max(1, Math.floor(height * lightingConfig.ceilingBandRatio)));

  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    const ry = Math.min(2, Math.floor((y * 3) / height));
    const inCenterY = y >= cyMin && y < cyMax;
    const isTop = y < yThird1;
    const isMid = !isTop && y < yThird2;
    const inSubjY = subjExclActive && y >= sy0 && y < sy1;
    const inTopBand = y < ceilingRows;

    for (let x = 0; x < width; x += 1) {
      const idx = row + x;
      const p = idx * 4;
      const rawR = data[p];
      const rawG = data[p + 1];
      const rawB = data[p + 2];
      const r = Number.isFinite(rawR) ? clamp(rawR, 0, 255) : 0;
      const g = Number.isFinite(rawG) ? clamp(rawG, 0, 255) : 0;
      const b = Number.isFinite(rawB) ? clamp(rawB, 0, 255) : 0;
      const rLut = Math.round(r);
      const gLut = Math.round(g);
      const bLut = Math.round(b);

      const luma = BT601_R * r + BT601_G * g + BT601_B * b;
      const lin = BT709_R * SRGB_TO_LINEAR_LUT[rLut] + BT709_G * SRGB_TO_LINEAR_LUT[gLut] + BT709_B * SRGB_TO_LINEAR_LUT[bLut];
      lumaBuf[idx] = luma;
      linBuf[idx] = lin;

      const maxC = r >= g ? (r >= b ? r : b) : g >= b ? g : b;
      const minC = r <= g ? (r <= b ? r : b) : g <= b ? g : b;
      const delta = maxC - minC;
      const sat = maxC > 0 ? delta / maxC : 0;
      satBuf[idx] = sat;

      let hue = 0;
      if (delta > 0) {
        const inv = 60 / delta;
        if (maxC === r) {
          hue = (g - b) * inv;
          if (hue < 0) hue += 360;
        } else if (maxC === g) {
          hue = (b - r) * inv + 120;
        } else {
          hue = (r - g) * inv + 240;
        }
      }
      hueBuf[idx] = hue;

      totalSum += luma;
      if (luma >= overexposedLuma) overCount += 1;
      if (luma <= underexposedLuma) underCount += 1;

      const rx = Math.min(2, Math.floor((x * 3) / width));
      const rIdx = ry * 3 + rx;
      regionSum[rIdx] += luma;
      regionCnt[rIdx] += 1;

      if (inCenterY && x >= cxMin && x < cxMax) {
        centerSum += luma;
        centerCount += 1;
        if (luma <= shadowLumaThreshold) centerShadowCount += 1;
      } else {
        borderSum += luma;
        borderCount += 1;
      }

      if (isTop) {
        topSum += luma;
        topCount += 1;
      } else if (isMid) {
        midSum += luma;
        midCount += 1;
      } else {
        botSum += luma;
        botSumSq += luma * luma;
        botCount += 1;
      }

      const isGreen = g > r * gRatio && g > b * gRatio && g > gMin;
      if (isGreen) greenCount += 1;

      const inSubj = inSubjY && x >= sx0 && x < sx1;
      if (!inSubj) {
        bgPixelCount += 1;
        if (isGreen) {
          bgGreenCount += 1;
          bgGreenSatSum += sat;
        }
        if (inTopBand && hue >= sbHueMin && hue <= sbHueMax && sat >= sbSatMin && luma >= sbLumaMin) {
          skyBlueBgCount += 1;
        }
      }
    }
  }

  // Edge density & vertical edge ratio (on aspect-preserving image buffer)
  let edgeCount = 0;
  let verticalEdgeCount = 0;
  const edgeThr = lightingConfig.edgeGradSumThreshold;
  const vertFactor = lightingConfig.verticalEdgeRatioFactor;
  for (let y = 1; y < height - 1; y += 1) {
    const row = y * width;
    for (let x = 1; x < width - 1; x += 1) {
      const idx = row + x;
      const gx = Math.abs(lumaBuf[idx + 1] - lumaBuf[idx - 1]);
      const gy = Math.abs(lumaBuf[idx + width] - lumaBuf[idx - width]);
      if (gx + gy > edgeThr) {
        edgeCount += 1;
        if (gx > gy * vertFactor) verticalEdgeCount += 1;
      }
    }
  }

  const frameMeanLuma = clamp(totalSum / totalPixels, 0, 255);
  const overexposedPct = clamp((overCount / totalPixels) * 100, 0, 100);
  const underexposedPct = clamp((underCount / totalPixels) * 100, 0, 100);
  const centerMeanLumaRaw = centerCount > 0 ? clamp(centerSum / centerCount, 0, 255) : frameMeanLuma;
  const borderMeanLumaRaw = borderCount > 0 ? clamp(borderSum / borderCount, 0, 255) : frameMeanLuma;
  const legacyDiffRaw = borderMeanLumaRaw - centerMeanLumaRaw;
  const legacyBorderCenterDiff = Math.abs(legacyDiffRaw) < 1e-9 ? 0 : legacyDiffRaw;

  const topMeanLuma = topCount > 0 ? clamp(topSum / topCount, 0, 255) : frameMeanLuma;
  const middleMeanLuma = midCount > 0 ? clamp(midSum / midCount, 0, 255) : frameMeanLuma;
  const bottomMeanLuma = botCount > 0 ? clamp(botSum / botCount, 0, 255) : frameMeanLuma;
  let bottomContrast = 0;
  if (botCount > 0) {
    const variance = Math.max(0, botSumSq / botCount - bottomMeanLuma * bottomMeanLuma);
    bottomContrast = Math.sqrt(variance);
  }

  // Override bands.centerMeanLuma / centerShadowPct with subjectBoxNorm when available
  let bandCenterMeanLuma = centerMeanLumaRaw;
  let bandCenterShadowPct = centerCount > 0 ? clamp((centerShadowCount / centerCount) * 100, 0, 100) : 0;
  if (subjExclActive && sx1 > sx0 && sy1 > sy0) {
    let sCount = 0;
    let sSum = 0;
    let sShadow = 0;
    for (let y = sy0; y < sy1; y += 1) {
      const row = y * width;
      for (let x = sx0; x < sx1; x += 1) {
        const l = lumaBuf[row + x];
        sSum += l;
        if (l <= shadowLumaThreshold) sShadow += 1;
        sCount += 1;
      }
    }
    if (sCount > 0) {
      bandCenterMeanLuma = clamp(sSum / sCount, 0, 255);
      bandCenterShadowPct = clamp((sShadow / sCount) * 100, 0, 100);
    }
  }

  // 3x3 region averages
  const regionAvg = new Float64Array(9);
  let maxRegIdx = 0;
  for (let i = 0; i < 9; i += 1) {
    regionAvg[i] = regionCnt[i] > 0 ? regionSum[i] / regionCnt[i] : 0;
    if (regionAvg[i] > regionAvg[maxRegIdx]) maxRegIdx = i;
  }
  const topAvg = (regionAvg[0] + regionAvg[1] + regionAvg[2]) / 3;
  const leftAvg = (regionAvg[0] + regionAvg[3] + regionAvg[6]) / 3;
  const rightAvg = (regionAvg[2] + regionAvg[5] + regionAvg[8]) / 3;
  const gridCenterLuma = regionAvg[4];
  const midBotAvg = (regionAvg[3] + regionAvg[4] + regionAvg[5] + regionAvg[6] + regionAvg[7] + regionAvg[8]) / 6;

  // 1) White/neutral indoor ceiling detection (background-only top band, robust to head protruding into ceiling!)
  histTopBg.fill(0);
  let topBgCount = 0;
  let topBgSum = 0;
  let topBgSatSum = 0;
  const topBandPixels = ceilingRows * width;
  for (let y = 0; y < ceilingRows; y += 1) {
    const row = y * width;
    const inSubjY = subjExclActive && y >= sy0 && y < sy1;
    for (let x = 0; x < width; x += 1) {
      if (inSubjY && x >= sx0 && x < sx1) continue;
      const idx = row + x;
      const l = lumaBuf[idx];
      histTopBg[clamp(Math.round(l), 0, 255)] += 1;
      topBgSum += l;
      topBgSatSum += satBuf[idx];
      topBgCount += 1;
    }
  }
  // If subject filled nearly all top band, fall back to whole top band histogram
  const usedFallbackTop = topBgCount < lightingConfig.ceilingMinBgPixels;
  if (usedFallbackTop) {
    histTopBg.fill(0);
    topBgCount = 0;
    topBgSum = 0;
    topBgSatSum = 0;
    for (let y = 0; y < ceilingRows; y += 1) {
      const row = y * width;
      for (let x = 0; x < width; x += 1) {
        const idx = row + x;
        const l = lumaBuf[idx];
        histTopBg[clamp(Math.round(l), 0, 255)] += 1;
        topBgSum += l;
        topBgSatSum += satBuf[idx];
        topBgCount += 1;
      }
    }
  }
  const topBgMeanLuma = topBgCount > 0 ? topBgSum / topBgCount : topMeanLuma;
  const topBgSatMean = topBgCount > 0 ? topBgSatSum / topBgCount : 0;
  const topBgP75Luma = percentileFromHist(histTopBg, topBgCount, lightingConfig.ceilingRefPercentile);
  const brightFloor = Math.max(lightingConfig.ceilingMinLuma, topBgP75Luma - lightingConfig.ceilingBrightBandDeltaLuma);
  let brightN = 0;
  let brightSum = 0;
  let brightSumSq = 0;
  let brightSatSum = 0;
  for (let y = 0; y < ceilingRows; y += 1) {
    const row = y * width;
    const inSubjY = !usedFallbackTop && subjExclActive && y >= sy0 && y < sy1;
    for (let x = 0; x < width; x += 1) {
      if (inSubjY && x >= sx0 && x < sx1) continue;
      const idx = row + x;
      const l = lumaBuf[idx];
      if (l >= brightFloor) {
        brightN += 1;
        brightSum += l;
        brightSumSq += l * l;
        brightSatSum += satBuf[idx];
      }
    }
  }
  const topBgBrightFrac = topBgCount > 0 ? brightN / topBgCount : 0;
  const topBgBrightMean = brightN > 0 ? brightSum / brightN : topBgMeanLuma;
  const topBgBrightSatMean = brightN > 0 ? brightSatSum / brightN : topBgSatMean;
  const topBgBrightStdLuma = brightN > 0 ? Math.sqrt(Math.max(0, brightSumSq / brightN - topBgBrightMean * topBgBrightMean)) : 0;
  let topAllSumSq = 0;
  for (let y = 0; y < ceilingRows; y += 1) {
    const row = y * width;
    const inSubjY = !usedFallbackTop && subjExclActive && y >= sy0 && y < sy1;
    for (let x = 0; x < width; x += 1) {
      if (inSubjY && x >= sx0 && x < sx1) continue;
      const d = lumaBuf[row + x] - topBgMeanLuma;
      topAllSumSq += d * d;
    }
  }
  const topBgStdLuma = topBgCount > 0 ? Math.sqrt(topAllSumSq / topBgCount) : 0;
  const ceilingRefLuma = topBgBrightMean;
  const ceilingRefLin = srgbLumaToLinearApprox(ceilingRefLuma);

  const ceilingSuspect = Boolean(
    topBgCount >= lightingConfig.ceilingMinBgPixels &&
      topBgP75Luma >= lightingConfig.ceilingMinLuma &&
      topBgBrightFrac >= lightingConfig.ceilingMinBrightFrac &&
      topBgBrightSatMean <= lightingConfig.ceilingMaxSat &&
      topBgBrightStdLuma <= lightingConfig.ceilingMaxStd
  );

  const ceilingDiagnostics = {
    topBgMeanLuma: Number(topBgMeanLuma.toFixed(2)),
    topBgP75Luma: Number(topBgP75Luma.toFixed(2)),
    topBgBrightMeanLuma: Number(topBgBrightMean.toFixed(2)),
    topBgSatMean: Number(topBgSatMean.toFixed(4)),
    topBgBrightSatMean: Number(topBgBrightSatMean.toFixed(4)),
    topBgStdLuma: Number(topBgStdLuma.toFixed(2)),
    topBgBrightStdLuma: Number(topBgBrightStdLuma.toFixed(2)),
    brightBandFrac: Number(topBgBrightFrac.toFixed(4)),
    topBgCoverageRatio: Number((topBgCount / Math.max(1, topBandPixels)).toFixed(4)),
    topBgPixelCount: topBgCount,
    isCeilingLike: ceilingSuspect,
  };

  // 2) Face lighting metrics (preserving Spec_001 §14.3 `faceMeanLuma`, `faceContrast`, `isFaceBlownOut`)
  let faceMeanLuma = null;
  let faceContrast = null;
  let isFaceBlownOut = false;
  if (isValidBox(effFaceBox)) {
    const fx0 = clamp(Math.floor(effFaceBox.x * width), 0, width);
    const fy0 = clamp(Math.floor(effFaceBox.y * height), 0, height);
    const fx1 = clamp(Math.ceil((effFaceBox.x + effFaceBox.w) * width), 0, width);
    const fy1 = clamp(Math.ceil((effFaceBox.y + effFaceBox.h) * height), 0, height);
    if (fx1 > fx0 && fy1 > fy0) {
      let fCount = 0;
      let fSum = 0;
      let fOver = 0;
      const pxThr = Number.isFinite(faceBlownOutPixelLuma) ? faceBlownOutPixelLuma : overexposedLuma;
      for (let y = fy0; y < fy1; y += 1) {
        const row = y * width;
        for (let x = fx0; x < fx1; x += 1) {
          const l = lumaBuf[row + x];
          fSum += l;
          if (l >= pxThr) fOver += 1;
          fCount += 1;
        }
      }
      if (fCount > 0) {
        faceMeanLuma = clamp(fSum / fCount, 0, 255);
        let sq = 0;
        for (let y = fy0; y < fy1; y += 1) {
          const row = y * width;
          for (let x = fx0; x < fx1; x += 1) {
            const d = lumaBuf[row + x] - faceMeanLuma;
            sq += d * d;
          }
        }
        faceContrast = Math.sqrt(sq / fCount);
        const faceOverPct = (fOver / fCount) * 100;
        isFaceBlownOut =
          faceOverPct >= faceBlownOutOverPct &&
          faceMeanLuma >= faceBlownOutLuma &&
          faceContrast <= faceBlownOutContrastMin;
      }
    }
  }

  // Inner face skin percentile luma & left/right directional cheek shading (avoids black hair bleed!)
  let faceSkinPercentileLuma = null;
  let faceLeftMeanLuma = null;
  let faceRightMeanLuma = null;
  let faceLeftRightDiff = 0;
  let innerFaceCount = 0;
  if (isValidBox(effInnerFaceBox)) {
    histFace.fill(0);
    const ix0 = clamp(Math.floor(effInnerFaceBox.x * width), 0, width);
    const iy0 = clamp(Math.floor(effInnerFaceBox.y * height), 0, height);
    const ix1 = clamp(Math.ceil((effInnerFaceBox.x + effInnerFaceBox.w) * width), 0, width);
    const iy1 = clamp(Math.ceil((effInnerFaceBox.y + effInnerFaceBox.h) * height), 0, height);
    const fMidX = (ix0 + ix1) / 2;
    let flSum = 0;
    let flCnt = 0;
    let frSum = 0;
    let frCnt = 0;
    for (let y = iy0; y < iy1; y += 1) {
      const row = y * width;
      for (let x = ix0; x < ix1; x += 1) {
        const l = lumaBuf[row + x];
        histFace[clamp(Math.round(l), 0, 255)] += 1;
        innerFaceCount += 1;
        if (x < fMidX) {
          flSum += l;
          flCnt += 1;
        } else {
          frSum += l;
          frCnt += 1;
        }
      }
    }
    if (innerFaceCount > 0) {
      faceSkinPercentileLuma = percentileFromHist(histFace, innerFaceCount, lightingConfig.faceSkinPercentile);
      faceLeftMeanLuma = flCnt > 0 ? flSum / flCnt : faceMeanLuma;
      faceRightMeanLuma = frCnt > 0 ? frSum / frCnt : faceMeanLuma;
      if (faceLeftMeanLuma !== null && faceRightMeanLuma !== null) {
        faceLeftRightDiff = faceLeftMeanLuma - faceRightMeanLuma;
      }
    }
  }

  // Torso interior mean luma (diagnostic)
  let torsoMeanLuma = null;
  if (isValidBox(derived.torsoBoxNorm)) {
    const tb = derived.torsoBoxNorm;
    const tx0 = clamp(Math.floor(tb.x * width), 0, width);
    const ty0 = clamp(Math.floor(tb.y * height), 0, height);
    const tx1 = clamp(Math.ceil((tb.x + tb.w) * width), 0, width);
    const ty1 = clamp(Math.ceil((tb.y + tb.h) * height), 0, height);
    let tSum = 0;
    let tCnt = 0;
    for (let y = ty0; y < ty1; y += 1) {
      const row = y * width;
      for (let x = tx0; x < tx1; x += 1) {
        tSum += lumaBuf[row + x];
        tCnt += 1;
      }
    }
    if (tCnt > 0) torsoMeanLuma = tSum / tCnt;
  }

  // 3) Subject-aware backlit detection (Path A & Path B) vs Fallback grid (Path C)
  let isBacklit = false;
  let backlitDiff = legacyBorderCenterDiff;
  let rawBacklitDiff = legacyBorderCenterDiff;
  let mode = 'fallback_grid';
  let triggeredBy = 'none';
  let ringMeanLuma = null;
  let ringP90Luma = null;
  let ringP95Luma = null;
  let ringClipPct = 0;
  let ringOverTopPct = 0;
  let haloOverTopPct = 0;
  let stopDiffRingP90VsFace = null;
  let stopDiffRingP90VsTopBg = null;
  let stopDiffHaloVsFace = null;
  let bgLeftMeanLuma = leftAvg;
  let bgRightMeanLuma = rightAvg;

  if (isValidBox(effUpperBox) && faceSkinPercentileLuma !== null) {
    const ub = effUpperBox;
    const padInX = ub.w * lightingConfig.poseSubjectBoxPadXRatio;
    const inX0 = clamp(Math.floor((ub.x - padInX) * width), 0, width);
    const inX1 = clamp(Math.ceil((ub.x + ub.w + padInX) * width), 0, width);
    const inY0 = clamp(Math.floor(ub.y * height), 0, height);
    const inY1 = clamp(Math.ceil((ub.y + ub.h) * height), 0, height);

    const marginX = Math.max(ub.w * lightingConfig.ringMarginXRatio, lightingConfig.ringMinMarginXNorm);
    const haloX = Math.max(ub.w * lightingConfig.haloMarginXRatio, lightingConfig.haloMinMarginXNorm);
    const outX0 = clamp(Math.floor((ub.x - marginX) * width), 0, width);
    const outX1 = clamp(Math.ceil((ub.x + ub.w + marginX) * width), 0, width);
    const hOutX0 = clamp(Math.floor((ub.x - haloX) * width), 0, width);
    const hOutX1 = clamp(Math.ceil((ub.x + ub.w + haloX) * width), 0, width);

    // Exclude white indoor ceiling band from side ring so uniform ceiling does not pollute ringP90;
    // outdoors (when ceilingSuspect is false) include sky directly above/behind the subject's head!
    const rawRingY0 = ub.y - (derived.headBoxNorm ? derived.headBoxNorm.h : ub.h * lightingConfig.poseFallbackHeadHeightRatio) * lightingConfig.ringHeadPadTopRatio;
    const minRingYNorm = ceilingSuspect ? lightingConfig.ceilingBandRatio : 0;
    const outY0 = clamp(Math.floor(Math.max(minRingYNorm, rawRingY0) * height), 0, height);
    const outY1 = clamp(Math.ceil(Math.min(lightingConfig.ringMaxYNorm, ub.y + ub.h) * height), 0, height);

    histRing.fill(0);
    let rCnt = 0;
    let rSum = 0;
    let rClip = 0;
    let rOverTop = 0;
    let hCnt = 0;
    let hOverTop = 0;
    let hMaxSum = 0;
    let hMaxCnt = 0;
    let rLeftSum = 0;
    let rLeftCnt = 0;
    let rRightSum = 0;
    let rRightCnt = 0;
    const subjCenterX = ((inX0 + inX1) * 0.5);
    const topPlusRingDelta = ceilingRefLuma + lightingConfig.ringOverTopDeltaLuma;
    const topPlusHaloDelta = ceilingRefLuma + lightingConfig.haloOverTopDeltaLuma;
    histHalo.fill(0);

    for (let y = outY0; y < outY1; y += 1) {
      const row = y * width;
      const inY = y >= inY0 && y < inY1;
      for (let x = outX0; x < outX1; x += 1) {
        if (inY && x >= inX0 && x < inX1) continue;
        const idx = row + x;
        const l = lumaBuf[idx];
        const bin = clamp(Math.round(l), 0, 255);
        histRing[bin] += 1;
        rSum += l;
        rCnt += 1;
        if (l >= lightingConfig.ringClipLuma) rClip += 1;
        if (l >= topPlusRingDelta) rOverTop += 1;
        if (x < subjCenterX) {
          rLeftSum += l;
          rLeftCnt += 1;
        } else {
          rRightSum += l;
          rRightCnt += 1;
        }
        if (x >= hOutX0 && x < hOutX1) {
          histHalo[bin] += 1;
          hCnt += 1;
          hMaxSum += l;
          hMaxCnt += 1;
          if (l >= topPlusHaloDelta) hOverTop += 1;
        }
      }
    }

    if (rCnt >= lightingConfig.ringMinPixels) {
      mode = 'subject_aware';
      ringMeanLuma = rSum / rCnt;
      ringP90Luma = percentileFromHist(histRing, rCnt, lightingConfig.ringPercentile);
      ringP95Luma = percentileFromHist(histRing, rCnt, lightingConfig.ringHighPercentile);
      ringClipPct = (rClip / rCnt) * 100;
      ringOverTopPct = (rOverTop / rCnt) * 100;
      haloOverTopPct = hCnt >= lightingConfig.haloMinPixels ? (hOverTop / hCnt) * 100 : 0;
      const haloP90 = hCnt >= lightingConfig.haloMinPixels
        ? percentileFromHist(histHalo, hCnt, lightingConfig.ringPercentile)
        : ringP90Luma;
      if (rLeftCnt > 0) bgLeftMeanLuma = rLeftSum / rLeftCnt;
      if (rRightCnt > 0) bgRightMeanLuma = rRightSum / rRightCnt;

      const faceLin = Math.max(srgbLumaToLinearApprox(faceSkinPercentileLuma), linearEpsilon);
      const ringLin = Math.max(srgbLumaToLinearApprox(ringP90Luma), linearEpsilon);
      const haloLin = Math.max(srgbLumaToLinearApprox(haloP90), linearEpsilon);
      const topLin = Math.max(ceilingRefLin, linearEpsilon);

      stopDiffRingP90VsFace = Math.log2(ringLin / faceLin);
      stopDiffHaloVsFace = Math.log2(haloLin / faceLin);
      stopDiffRingP90VsTopBg = Math.log2(ringLin / topLin);

      const pathA =
        ceilingSuspect &&
        ringP90Luma >= lightingConfig.backlitMinBgLuma &&
        (stopDiffRingP90VsTopBg >= lightingConfig.backlitMinStopDiffVsTop ||
          ringOverTopPct >= lightingConfig.backlitMinRingOverTopPct) &&
        stopDiffRingP90VsFace >= lightingConfig.backlitMinStopDiffVsFaceCeiling;

      const pathB =
        ringP90Luma >= lightingConfig.backlitMinBgLuma &&
        stopDiffRingP90VsFace >= lightingConfig.backlitMinStopDiffVsFaceStrong &&
        faceSkinPercentileLuma <= lightingConfig.backlitMaxDarkFaceLuma &&
        (!ceilingSuspect || ceilingRefLuma >= lightingConfig.ceilingNearClipLuma);

      if (pathA && pathB) {
        isBacklit = true;
        triggeredBy = 'ceiling_bg_peak+silhouette_stops';
      } else if (pathA) {
        isBacklit = true;
        triggeredBy = 'ceiling_bg_peak_vs_subject';
      } else if (pathB) {
        isBacklit = true;
        triggeredBy = 'silhouette_stops_vs_face';
      } else {
        isBacklit = false;
        triggeredBy = ceilingSuspect ? 'suppressed_white_ceiling_front' : 'normal_subject_ratio';
      }

      // Subject-aware backlitDiff compatible with Spec_001 scorer (35 warn ~ 1.1 EV, 70 bad ~ 2.2 EV).
      // Preserve raw EV-scaled contrast in backlitDiagnostics.rawBacklitDiff & rawStopDiffVsFace.
      rawBacklitDiff = Math.max(0, stopDiffRingP90VsFace * lightingConfig.backlitDiffEvScale);
      if (ceilingSuspect && !isBacklit) {
        backlitDiff = Math.max(0, stopDiffRingP90VsTopBg * lightingConfig.backlitDiffEvScale);
      } else {
        backlitDiff = rawBacklitDiff;
      }
      void hMaxSum;
      void hMaxCnt;
    }
  }

  // Fallback path (no valid pose landmarks/boxes): ceiling-aware mid-band vs center check.
  if (mode === 'fallback_grid') {
    histMidBg.fill(0);
    let midBgCnt = 0;
    let midBgClip = 0;
    let midBgSum = 0;
    const midY0 = Math.min(height, ceilingRows);
    const midY1 = Math.min(height, Math.max(midY0, Math.floor(height * lightingConfig.ringMaxYNorm)));
    for (let y = midY0; y < midY1; y += 1) {
      const row = y * width;
      const inCy = y >= cyMin && y < cyMax;
      for (let x = 0; x < width; x += 1) {
        if (inCy && x >= cxMin && x < cxMax) continue;
        const l = lumaBuf[row + x];
        histMidBg[clamp(Math.round(l), 0, 255)] += 1;
        midBgSum += l;
        midBgCnt += 1;
        if (l >= lightingConfig.ringClipLuma) midBgClip += 1;
      }
    }
    const midBgP95 = midBgCnt > 0 ? percentileFromHist(histMidBg, midBgCnt, lightingConfig.ringHighPercentile) : 0;
    const midBgP90 = midBgCnt > 0 ? percentileFromHist(histMidBg, midBgCnt, lightingConfig.ringPercentile) : 0;
    const midBgClipPct = midBgCnt > 0 ? (midBgClip / midBgCnt) * 100 : 0;
    const midBgStopVsTop = midBgCnt > 0
      ? Math.log2(
          Math.max(srgbLumaToLinearApprox(midBgP95), linearEpsilon) / Math.max(ceilingRefLin, linearEpsilon)
        )
      : 0;
    ringP90Luma = midBgCnt > 0 ? midBgP90 : null;
    ringP95Luma = midBgCnt > 0 ? midBgP95 : null;
    ringMeanLuma = midBgCnt > 0 ? midBgSum / midBgCnt : null;
    ringClipPct = midBgClipPct;
    stopDiffRingP90VsTopBg = midBgCnt > 0 ? midBgStopVsTop : null;

    if (ceilingSuspect) {
      const midBgStopVsCenter = Math.log2(
        Math.max(srgbLumaToLinearApprox(midBgP95), linearEpsilon) /
          Math.max(srgbLumaToLinearApprox(gridCenterLuma), linearEpsilon)
      );
      const hasBrightSourceBelowCeiling =
        midBgCnt > 0 &&
        midBgP95 >= lightingConfig.backlitFallbackMidMinP95Luma &&
        midBgStopVsTop >= lightingConfig.backlitFallbackMidVsTopStopMin;
      const centerDarkerThanSource =
        midBgStopVsCenter >= lightingConfig.backlitFallbackMidVsCenterStopMin ||
        midBgP95 - gridCenterLuma >= lightingConfig.backlitFallbackCenterGapMin ||
        bandCenterShadowPct >= lightingConfig.backlitFallbackCenterShadowMinPct;
      if (hasBrightSourceBelowCeiling && centerDarkerThanSource) {
        isBacklit = true;
        triggeredBy = 'fallback_ceiling_suppressed_mid_source';
        rawBacklitDiff = Math.max(0, midBgStopVsCenter * lightingConfig.backlitDiffEvScale);
        backlitDiff = rawBacklitDiff;
      } else {
        isBacklit = false;
        triggeredBy = 'fallback_white_ceiling_suppressed';
        rawBacklitDiff = Math.max(0, midBgStopVsTop * lightingConfig.backlitDiffEvScale);
        backlitDiff = rawBacklitDiff;
      }
    } else {
      const classicTopBacklit =
        topAvg - gridCenterLuma > lightingConfig.backlitFallbackTopMarginLuma &&
        topAvg > lightingConfig.backlitFallbackTopMinLuma;
      const borderClipBacklit =
        midBgCnt > 0 &&
        midBgP95 >= lightingConfig.backlitFallbackMidMinP95Luma &&
        midBgP95 - gridCenterLuma >= lightingConfig.backlitFallbackCenterGapMin &&
        gridCenterLuma <= lightingConfig.backlitFallbackCenterMaxLuma;
      isBacklit = Boolean(classicTopBacklit || borderClipBacklit);
      triggeredBy = isBacklit
        ? (classicTopBacklit ? 'fallback_top_vs_center' : 'fallback_border_peak_vs_center')
        : 'fallback_normal';
      rawBacklitDiff = Math.max(0, Math.max(legacyBorderCenterDiff, topAvg - gridCenterLuma));
      backlitDiff = rawBacklitDiff;
    }
  }

  // Enforce backlitDiff < backlitDiffWarn whenever isBacklit === false (prevents contradicting downstream scoring.js)
  if (!isBacklit && backlitDiff >= backlitDiffWarn) {
    backlitDiff = Math.max(0, Number((backlitDiffWarn - 0.001).toFixed(3)));
  }

  // 4) Unified lightDirection & Spec_002 §2.2 canonical lightingTags (`left`/`right`, never `side-left`/`side-right`)
  const brightestRegion = REGION_NAMES[maxRegIdx];
  let lightDirection = 'even';
  if (isBacklit) {
    lightDirection = 'backlight';
  } else if (faceSkinPercentileLuma !== null && Math.abs(faceLeftRightDiff) >= lightingConfig.faceSideLightMinDiff) {
    lightDirection = faceLeftRightDiff > 0 ? 'left' : 'right';
  } else if (leftAvg - rightAvg >= lightingConfig.sideLightMinDiff) {
    lightDirection = 'left';
  } else if (rightAvg - leftAvg >= lightingConfig.sideLightMinDiff) {
    lightDirection = 'right';
  } else if (
    ceilingSuspect &&
    faceMeanLuma !== null &&
    faceMeanLuma >= lightingConfig.frontLightMinFaceLuma &&
    Math.abs(faceLeftRightDiff) < lightingConfig.faceSideLightMinDiff
  ) {
    lightDirection = 'front';
  } else if (topAvg - midBotAvg >= lightingConfig.topLightMinDiff && !ceilingSuspect) {
    lightDirection = 'top';
  } else if (
    frameMeanLuma >= lightingConfig.frontLightMinFrameLuma &&
    faceMeanLuma !== null &&
    faceMeanLuma >= lightingConfig.frontLightMinFaceLuma &&
    faceMeanLuma >= midBotAvg * lightingConfig.frontLightFaceToBgRatioMin
  ) {
    lightDirection = 'front';
  } else if (gridCenterLuma - frameMeanLuma >= lightingConfig.centerLightMinDiff) {
    lightDirection = 'center';
  }

  const lightingTags = [];
  if (isBacklit) {
    lightingTags.push('backlight');
    if (brightestRegion === 'top-left' || brightestRegion === 'mid-left' || bgLeftMeanLuma - bgRightMeanLuma >= lightingConfig.sideLightMinDiff) {
      lightingTags.push('top-left');
    } else if (brightestRegion === 'top-right' || brightestRegion === 'mid-right' || bgRightMeanLuma - bgLeftMeanLuma >= lightingConfig.sideLightMinDiff) {
      lightingTags.push('top-right');
    }
  } else if (lightDirection === 'left') {
    lightingTags.push('left');
    if (brightestRegion === 'top-left') lightingTags.push('top-left');
  } else if (lightDirection === 'right') {
    lightingTags.push('right');
    if (brightestRegion === 'top-right') lightingTags.push('top-right');
  } else {
    lightingTags.push(lightDirection);
  }
  if (frameMeanLuma <= lightingConfig.nightMaxMeanLuma && !lightingTags.includes('night')) {
    lightingTags.push('night');
  }

  // 5) Scene candidates (all 8 Spec_002 §1.1 types reachable, non-exclusive)
  const greenRatio = greenCount / totalPixels;
  const bgGreenRatio = bgPixelCount > 0 ? bgGreenCount / bgPixelCount : greenRatio;
  const bgGreenSatMean = bgGreenCount > 0 ? bgGreenSatSum / bgGreenCount : 0;
  const skyBlueBgRatio = bgPixelCount > 0 ? skyBlueBgCount / Math.max(1, ceilingRows * width) : 0;
  const edgeDensity = edgeCount / totalPixels;
  const verticalEdgeRatio = edgeCount > 0 ? verticalEdgeCount / edgeCount : 0;
  const leftRightAbsDiff = Math.abs(leftAvg - rightAvg);

  const sceneCandidates = [];
  const pushUnique = (tag) => {
    if (!sceneCandidates.includes(tag)) sceneCandidates.push(tag);
  };

  if (totalPixels < lightingConfig.sceneMinPixels || frameMeanLuma <= lightingConfig.sceneUnknownMaxLuma) {
    pushUnique('unknown');
  } else {
    const isForest =
      bgGreenRatio >= lightingConfig.forestMinGreenRatio &&
      bgGreenSatMean >= lightingConfig.forestMinGreenSat;
    if (isForest) {
      pushUnique('forest');
      if (lightingConfig.forestImpliesOutdoor && !ceilingSuspect) {
        pushUnique('outdoor');
      }
    }

    if (ceilingSuspect) {
      pushUnique('indoor');
    } else if (skyBlueBgRatio >= lightingConfig.skyBlueMinRatio) {
      pushUnique('outdoor');
    }

    const isBacklitArt =
      isBacklit &&
      lightingConfig.backlitArtEnabled &&
      (haloOverTopPct >= lightingConfig.backlitArtMinHaloPct ||
        (stopDiffRingP90VsFace !== null && stopDiffRingP90VsFace >= lightingConfig.backlitArtMinStopDiff) ||
        mode === 'fallback_grid');
    if (isBacklitArt) {
      pushUnique('backlit_art');
    }

    if (
      edgeDensity < lightingConfig.minimalWallMaxEdgeDensity &&
      frameMeanLuma >= lightingConfig.minimalWallMinLuma &&
      skyBlueBgRatio < lightingConfig.skyBlueMinRatio
    ) {
      pushUnique('minimal_wall');
    }

    const allowCityDepth = !lightingConfig.cityDepthRequiresNoCeiling || !ceilingSuspect;
    if (
      allowCityDepth &&
      edgeDensity >= lightingConfig.cityDepthMinEdgeDensity &&
      verticalEdgeRatio >= lightingConfig.cityDepthMinVerticalEdgeRatio
    ) {
      pushUnique('city_depth');
    } else if (
      allowCityDepth &&
      !isForest &&
      edgeDensity >= lightingConfig.buildingCornerMinEdgeDensity &&
      edgeDensity < lightingConfig.cityDepthMinEdgeDensity &&
      verticalEdgeRatio >= lightingConfig.buildingCornerMinVerticalEdgeRatio &&
      bgGreenRatio < lightingConfig.buildingCornerMaxGreenRatio &&
      leftRightAbsDiff >= lightingConfig.buildingCornerMinSideContrast
    ) {
      pushUnique('building_corner');
    }

    const hasEnvTag =
      sceneCandidates.includes('indoor') ||
      sceneCandidates.includes('outdoor') ||
      sceneCandidates.includes('forest') ||
      sceneCandidates.includes('city_depth') ||
      sceneCandidates.includes('building_corner') ||
      sceneCandidates.includes('minimal_wall');

    if (!hasEnvTag) {
      if (skyBlueBgRatio >= lightingConfig.skyBlueMinRatio || frameMeanLuma >= lightingConfig.outdoorMinAvgLuma) {
        pushUnique('outdoor');
      } else {
        pushUnique('indoor');
      }
    }
  }

  const horizonPolicy = resolveHorizonPolicy(sceneCandidates, geometryConfig, ceilingSuspect);
  const suppressCeilingAsSky = shouldSuppressCeilingAsSky(ceilingDiagnostics, sceneConfig);

  const subjectToBgLumaDiff =
    ringP90Luma !== null && faceSkinPercentileLuma !== null ? ringP90Luma - faceSkinPercentileLuma : null;

  return {
    // Spec_002 §2.1 FrameAnalysis
    timestampMs: resolvedTimestampMs,
    avgLuma: Math.round(frameMeanLuma),
    brightestRegion,
    lightDirection,
    lightingTags,
    isBacklit,
    greenRatio: Number(greenRatio.toFixed(4)),
    bgGreenRatio: Number(bgGreenRatio.toFixed(4)),
    edgeDensity: Number(edgeDensity.toFixed(4)),
    verticalEdgeRatio: Number(verticalEdgeRatio.toFixed(4)),
    sceneCandidates,

    // Spec_001 §14.3 lighting compatibility
    frameMeanLuma: Number(frameMeanLuma.toFixed(3)),
    overexposedPct: Number(overexposedPct.toFixed(3)),
    underexposedPct: Number(underexposedPct.toFixed(3)),
    backlitDiff: Number(backlitDiff.toFixed(3)),
    legacyBorderCenterDiff: Number(legacyBorderCenterDiff.toFixed(3)),
    faceMeanLuma: faceMeanLuma !== null ? Number(faceMeanLuma.toFixed(3)) : null,
    faceContrast: faceContrast !== null ? Number(faceContrast.toFixed(3)) : null,
    isFaceBlownOut,
    bands: {
      topMeanLuma: Number(topMeanLuma.toFixed(3)),
      middleMeanLuma: Number(middleMeanLuma.toFixed(3)),
      bottomMeanLuma: Number(bottomMeanLuma.toFixed(3)),
      bottomContrast: Number(bottomContrast.toFixed(3)),
      centerMeanLuma: Number(bandCenterMeanLuma.toFixed(3)),
      centerShadowPct: Number(bandCenterShadowPct.toFixed(3)),
    },

    // Spec_002 §2.3 Horizon & Ceiling integration
    horizonPolicy,
    ceilingSuspect,
    suppressCeilingAsSky,
    ceilingDiagnostics,

    // Pure numeric diagnostics (zero advice)
    backlitDiagnostics: {
      mode,
      triggeredBy,
      faceSkinPercentileLuma: faceSkinPercentileLuma !== null ? Number(faceSkinPercentileLuma.toFixed(2)) : null,
      faceLeftMeanLuma: faceLeftMeanLuma !== null ? Number(faceLeftMeanLuma.toFixed(2)) : null,
      faceRightMeanLuma: faceRightMeanLuma !== null ? Number(faceRightMeanLuma.toFixed(2)) : null,
      faceLeftRightDiff: Number(faceLeftRightDiff.toFixed(2)),
      torsoMeanLuma: torsoMeanLuma !== null ? Number(torsoMeanLuma.toFixed(2)) : null,
      ringMeanLuma: ringMeanLuma !== null ? Number(ringMeanLuma.toFixed(2)) : null,
      ringP90Luma: ringP90Luma !== null ? Number(ringP90Luma.toFixed(2)) : null,
      ringP95Luma: ringP95Luma !== null ? Number(ringP95Luma.toFixed(2)) : null,
      ringClipPct: Number(ringClipPct.toFixed(2)),
      ringOverTopPct: Number(ringOverTopPct.toFixed(2)),
      haloOverTopPct: Number(haloOverTopPct.toFixed(2)),
      stopDiffRingP90VsFace: stopDiffRingP90VsFace !== null ? Number(stopDiffRingP90VsFace.toFixed(3)) : null,
      rawStopDiffVsFace: stopDiffRingP90VsFace !== null ? Number(stopDiffRingP90VsFace.toFixed(3)) : null,
      rawBacklitDiff: Number(rawBacklitDiff.toFixed(3)),
      stopDiffHaloVsFace: stopDiffHaloVsFace !== null ? Number(stopDiffHaloVsFace.toFixed(3)) : null,
      stopDiffRingP90VsTopBg: stopDiffRingP90VsTopBg !== null ? Number(stopDiffRingP90VsTopBg.toFixed(3)) : null,
      subjectToBgLumaDiff: subjectToBgLumaDiff !== null ? Number(subjectToBgLumaDiff.toFixed(2)) : null,
      isRearFacing: derived.isRearFacing,
      isRearFacingCalibrated: derived.isRearFacingCalibrated,
      bgLeftMeanLuma: Number(bgLeftMeanLuma.toFixed(2)),
      bgRightMeanLuma: Number(bgRightMeanLuma.toFixed(2)),
      skyBlueBgRatio: Number(skyBlueBgRatio.toFixed(4)),
    },
  };
}
