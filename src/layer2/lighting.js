/**
 * Layer 2 — Lighting analysis (pure JS, zero DOM/WASM dependencies).
 * Produces raw numeric metrics only (Schema 14.3 `lighting` section);
 * never emits advice or scores.
 */

const BT601_R = 0.299;
const BT601_G = 0.587;
const BT601_B = 0.114;

/**
 * Clamp a numeric value to [min, max].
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
 * Compute population standard deviation for a subset of luma values.
 * Uses a two-pass loop over the collected buffer to avoid catastrophic cancellation
 * on bright flat regions (e.g. blown-out faces near luma 255).
 * @param {Float32Array} values
 * @param {number} count
 * @param {number} mean
 * @returns {number}
 */
function computeStdDev(values, count, mean) {
  if (count <= 0) return 0;
  let sumSqDiff = 0;
  for (let i = 0; i < count; i += 1) {
    const d = values[i] - mean;
    sumSqDiff += d * d;
  }
  return Math.sqrt(sumSqDiff / count);
}

/**
 * Analyze an RGBA pixel buffer for frame-level, band-level, and optional face lighting metrics.
 *
 * @param {{ width: number, height: number, data: Uint8ClampedArray | Uint8Array | ArrayLike<number> }} imageData
 * @param {{
 *   faceBoxNorm?: { x: number, y: number, w: number, h: number } | null,
 *   subjectBoxNorm?: { x: number, y: number, w: number, h: number } | null,
 *   lightingConfig: Record<string, number>
 * }} options
 * @returns {{
 *   frameMeanLuma: number,
 *   overexposedPct: number,
 *   underexposedPct: number,
 *   backlitDiff: number,
 *   faceMeanLuma: number | null,
 *   faceContrast: number | null,
 *   isFaceBlownOut: boolean,
 *   bands: {
 *     topMeanLuma: number,
 *     middleMeanLuma: number,
 *     bottomMeanLuma: number,
 *     bottomContrast: number,
 *     centerMeanLuma: number,
 *     centerShadowPct: number
 *   }
 * }}
 */
export function analyzeLighting(
  imageData,
  { faceBoxNorm = null, subjectBoxNorm = null, lightingConfig } = {}
) {
  if (!lightingConfig || typeof lightingConfig !== 'object') {
    throw new TypeError('lightingConfig is required');
  }
  if (
    !imageData ||
    !imageData.data ||
    !Number.isFinite(imageData.width) ||
    !Number.isFinite(imageData.height) ||
    imageData.width <= 0 ||
    imageData.height <= 0
  ) {
    throw new TypeError('imageData must have positive width, height, and RGBA data');
  }

  const width = Math.floor(imageData.width);
  const height = Math.floor(imageData.height);
  const totalPixels = width * height;
  const { data } = imageData;

  if (data.length < totalPixels * 4) {
    throw new TypeError('imageData.data length is smaller than width * height * 4');
  }

  const {
    overexposedLuma,
    underexposedLuma,
    centerMarginRatio,
    faceBlownOutLuma,
    faceBlownOutOverPct,
    faceBlownOutContrastMin,
    shadowLumaThreshold,
  } = lightingConfig;

  const lumaBuf = new Float32Array(totalPixels);

  const cxMin = Math.floor(width * centerMarginRatio);
  const cxMax = Math.ceil(width * (1 - centerMarginRatio));
  const cyMin = Math.floor(height * centerMarginRatio);
  const cyMax = Math.ceil(height * (1 - centerMarginRatio));

  const yThird1 = height >= 3 ? Math.floor(height / 3) : height;
  const yThird2 = height >= 3 ? Math.floor((height * 2) / 3) : height;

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
  let bottomSum = 0;
  let bottomCount = 0;
  const bottomMaxPixels = Math.max(1, (height - yThird2) * width);
  const bottomValues = new Float32Array(bottomMaxPixels);

  for (let y = 0; y < height; y += 1) {
    const inCenterY = y >= cyMin && y < cyMax;
    const isTop = y < yThird1;
    const isMid = !isTop && y < yThird2;
    const rowOffset = y * width;

    for (let x = 0; x < width; x += 1) {
      const idx = rowOffset + x;
      const p = idx * 4;
      const luma = BT601_R * data[p] + BT601_G * data[p + 1] + BT601_B * data[p + 2];
      lumaBuf[idx] = luma;

      totalSum += luma;
      if (luma >= overexposedLuma) overCount += 1;
      if (luma <= underexposedLuma) underCount += 1;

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
        bottomValues[bottomCount] = luma;
        bottomSum += luma;
        bottomCount += 1;
      }
    }
  }

  const frameMeanLuma = clamp(totalSum / totalPixels, 0, 255);
  const overexposedPct = clamp((overCount / totalPixels) * 100, 0, 100);
  const underexposedPct = clamp((underCount / totalPixels) * 100, 0, 100);

  const centerMeanLuma = centerCount > 0 ? clamp(centerSum / centerCount, 0, 255) : frameMeanLuma;
  const borderMeanLuma = borderCount > 0 ? clamp(borderSum / borderCount, 0, 255) : frameMeanLuma;
  const rawBacklitDiff = borderMeanLuma - centerMeanLuma;
  const backlitDiff = Math.abs(rawBacklitDiff) < 1e-9 ? 0 : rawBacklitDiff;
  const centerShadowPct = centerCount > 0 ? clamp((centerShadowCount / centerCount) * 100, 0, 100) : 0;

  let bandCenterMeanLuma = centerMeanLuma;
  let bandCenterShadowPct = centerShadowPct;

  if (
    subjectBoxNorm &&
    Number.isFinite(subjectBoxNorm.x) &&
    Number.isFinite(subjectBoxNorm.y) &&
    Number.isFinite(subjectBoxNorm.w) &&
    Number.isFinite(subjectBoxNorm.h) &&
    subjectBoxNorm.w > 0 &&
    subjectBoxNorm.h > 0
  ) {
    const sx0 = clamp(Math.floor(subjectBoxNorm.x * width), 0, width);
    const sy0 = clamp(Math.floor(subjectBoxNorm.y * height), 0, height);
    const sx1 = clamp(Math.ceil((subjectBoxNorm.x + subjectBoxNorm.w) * width), 0, width);
    const sy1 = clamp(Math.ceil((subjectBoxNorm.y + subjectBoxNorm.h) * height), 0, height);

    if (sx1 > sx0 && sy1 > sy0) {
      let sCount = 0;
      let sSum = 0;
      let sShadowCount = 0;

      for (let y = sy0; y < sy1; y += 1) {
        const rowOffset = y * width;
        for (let x = sx0; x < sx1; x += 1) {
          const luma = lumaBuf[rowOffset + x];
          sSum += luma;
          if (luma <= shadowLumaThreshold) sShadowCount += 1;
          sCount += 1;
        }
      }

      if (sCount > 0) {
        bandCenterMeanLuma = clamp(sSum / sCount, 0, 255);
        bandCenterShadowPct = clamp((sShadowCount / sCount) * 100, 0, 100);
      }
    }
  }

  const topMeanLuma = topCount > 0 ? clamp(topSum / topCount, 0, 255) : frameMeanLuma;
  const middleMeanLuma = midCount > 0 ? clamp(midSum / midCount, 0, 255) : frameMeanLuma;
  const bottomMeanLuma = bottomCount > 0 ? clamp(bottomSum / bottomCount, 0, 255) : frameMeanLuma;
  const bottomContrast = bottomCount > 0 ? computeStdDev(bottomValues, bottomCount, bottomMeanLuma) : 0;

  let faceMeanLuma = null;
  let faceContrast = null;
  let isFaceBlownOut = false;

  if (
    faceBoxNorm &&
    Number.isFinite(faceBoxNorm.x) &&
    Number.isFinite(faceBoxNorm.y) &&
    Number.isFinite(faceBoxNorm.w) &&
    Number.isFinite(faceBoxNorm.h) &&
    faceBoxNorm.w > 0 &&
    faceBoxNorm.h > 0
  ) {
    const rawX0 = faceBoxNorm.x * width;
    const rawY0 = faceBoxNorm.y * height;
    const rawX1 = (faceBoxNorm.x + faceBoxNorm.w) * width;
    const rawY1 = (faceBoxNorm.y + faceBoxNorm.h) * height;

    const fx0 = clamp(Math.floor(rawX0), 0, width);
    const fy0 = clamp(Math.floor(rawY0), 0, height);
    const fx1 = clamp(Math.ceil(rawX1), 0, width);
    const fy1 = clamp(Math.ceil(rawY1), 0, height);

    if (fx1 > fx0 && fy1 > fy0) {
      const fMax = (fx1 - fx0) * (fy1 - fy0);
      const faceValues = new Float32Array(fMax);
      let fCount = 0;
      let fSum = 0;
      let fOverCount = 0;

      for (let y = fy0; y < fy1; y += 1) {
        const rowOffset = y * width;
        for (let x = fx0; x < fx1; x += 1) {
          const luma = lumaBuf[rowOffset + x];
          faceValues[fCount] = luma;
          fSum += luma;
          if (luma >= overexposedLuma) fOverCount += 1;
          fCount += 1;
        }
      }

      if (fCount > 0) {
        faceMeanLuma = clamp(fSum / fCount, 0, 255);
        faceContrast = computeStdDev(faceValues, fCount, faceMeanLuma);
        const faceOverPct = (fOverCount / fCount) * 100;
        // Artistic rim/hair light preserves midtone facial detail, so only flag
        // blown out when bright area, mean luma, and flat contrast all trigger together.
        isFaceBlownOut =
          faceOverPct >= faceBlownOutOverPct &&
          faceMeanLuma >= faceBlownOutLuma &&
          faceContrast <= faceBlownOutContrastMin;
      }
    }
  }

  return {
    frameMeanLuma,
    overexposedPct,
    underexposedPct,
    backlitDiff,
    faceMeanLuma,
    faceContrast,
    isFaceBlownOut,
    bands: {
      topMeanLuma,
      middleMeanLuma,
      bottomMeanLuma,
      bottomContrast,
      centerMeanLuma: bandCenterMeanLuma,
      centerShadowPct: bandCenterShadowPct,
    },
  };
}
