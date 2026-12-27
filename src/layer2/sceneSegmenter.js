/**
 * Layer 2 — Pure-JS Semantic Scene Segmentation (zero DOM, zero OpenCV, zero WASM).
 *
 * Classifies pixels into contiguous top-down sky, calm middle/lower water, and
 * ground/other using RGB->HSV + BT.601 luma thresholds from `config.sceneSegmentation`.
 * Computes urban vertical clutter, foreground bottom-third detail density, skyline
 * jaggedness, and a deterministic RANSAC-lite + OLS sky-ground/water horizon fit.
 *
 * Designed to process a 160x90 RGBA frame in well under 2 ms in Node and browsers.
 */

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
 * Check whether hue in [0, 360) lies within [minDeg, maxDeg], handling wraparound.
 * @param {number} hue
 * @param {number} minDeg
 * @param {number} maxDeg
 * @returns {boolean}
 */
function hueInRange(hue, minDeg, maxDeg) {
  if (minDeg <= maxDeg) {
    return hue >= minDeg && hue <= maxDeg;
  }
  return hue >= minDeg || hue <= maxDeg;
}

/**
 * Ordinary least squares line y = interceptCenter + slopeNorm * (x - 0.5).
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
 * Empty segmentation response for invalid/too-small buffers.
 * @returns {{
 *   horizonDeg: number,
 *   horizonYNorm: number | null,
 *   confidence: number,
 *   spanRatio: number,
 *   skyRatio: number,
 *   waterRatio: number,
 *   groundRatio: number,
 *   urbanClutterScore: number,
 *   jaggedRatio: number,
 *   foregroundDetailRatio: number,
 *   hasForegroundDetail: boolean,
 *   isUrbanCluttered: boolean
 * }}
 */
function emptySegmentation() {
  return {
    horizonDeg: 0,
    horizonYNorm: null,
    confidence: 0,
    spanRatio: 0,
    skyRatio: 0,
    waterRatio: 0,
    groundRatio: 0,
    urbanClutterScore: 0,
    jaggedRatio: 0,
    foregroundDetailRatio: 0,
    hasForegroundDetail: false,
    isUrbanCluttered: false,
  };
}

/**
 * Segment an RGBA frame into sky / water / ground, compute clutter & foreground detail
 * densities, and fit a deterministic semantic sky-boundary horizon line.
 *
 * @param {{ width: number, height: number, data: ArrayLike<number> } | null} imageData
 * @param {Record<string, number>} sceneConfig
 * @param {Record<string, any>} [geometryConfig]
 * @param {number} [aspectPxOverride] - Physical crop height / width ratio when buffer is stretched.
 */
export function analyzeSceneSegmentation(
  imageData,
  sceneConfig,
  geometryConfig = null,
  aspectPxOverride
) {
  if (!sceneConfig || typeof sceneConfig !== 'object') {
    throw new TypeError('sceneConfig is required');
  }
  if (
    !imageData ||
    !imageData.data ||
    !Number.isFinite(imageData.width) ||
    !Number.isFinite(imageData.height) ||
    imageData.width < 8 ||
    imageData.height < 8
  ) {
    return emptySegmentation();
  }

  const width = Math.floor(imageData.width);
  const height = Math.floor(imageData.height);
  const total = width * height;
  const { data } = imageData;
  if (data.length < total * 4) {
    return emptySegmentation();
  }

  const {
    skyMinHueDeg,
    skyMaxHueDeg,
    skyMaxSatBright,
    skyMinLumaBright,
    skyMinLumaBlue,
    skyMinSatBlue,
    waterMinHueDeg,
    waterMaxHueDeg,
    waterMaxVertGrad,
    waterMinLuma,
    maxUrbanVerticalClutter,
    urbanVertGradMin,
    foregroundEdgeGradMin,
    foregroundDetailMinRatio,
    boundaryInlierTolY,
    boundaryJumpMaxY,
    maxJaggedRatio,
  } = sceneConfig;

  const luma = new Float32Array(total);
  const skyCand = new Uint8Array(total);
  const skyMask = new Uint8Array(total);
  const waterColorCand = new Uint8Array(total);

  // Pass 1: RGB -> HSV + BT.601 luma and per-pixel color candidates
  for (let i = 0; i < total; i += 1) {
    const p = i * 4;
    const r = data[p];
    const g = data[p + 1];
    const b = data[p + 2];

    const yLuma = BT601_R * r + BT601_G * g + BT601_B * b;
    luma[i] = yLuma;

    const maxC = r >= g ? (r >= b ? r : b) : g >= b ? g : b;
    const minC = r <= g ? (r <= b ? r : b) : g <= b ? g : b;
    const delta = maxC - minC;
    const sat = maxC > 0 ? delta / maxC : 0;

    let hue = 0;
    if (delta > 0) {
      if (maxC === r) {
        hue = 60 * (((g - b) / delta) % 6);
      } else if (maxC === g) {
        hue = 60 * ((b - r) / delta + 2);
      } else {
        hue = 60 * ((r - g) / delta + 4);
      }
      if (hue < 0) hue += 360;
    }

    const isBlueSky =
      hueInRange(hue, skyMinHueDeg, skyMaxHueDeg) &&
      sat >= skyMinSatBlue &&
      yLuma >= skyMinLumaBlue;
    const isBrightSky = sat <= skyMaxSatBright && yLuma >= skyMinLumaBright;
    if (isBlueSky || isBrightSky) {
      skyCand[i] = 1;
    }

    if (
      yLuma >= waterMinLuma &&
      (hueInRange(hue, waterMinHueDeg, waterMaxHueDeg) || sat <= skyMaxSatBright)
    ) {
      waterColorCand[i] = 1;
    }
  }

  // Pass 2: Connected top-down BFS from row y = 0 so bright clothing/tables in
  // the lower frame are not falsely classified as sky unless contiguous with top sky.
  const queue = new Int32Array(total);
  let qHead = 0;
  let qTail = 0;
  for (let x = 0; x < width; x += 1) {
    if (skyCand[x] === 1) {
      skyMask[x] = 1;
      queue[qTail] = x;
      qTail += 1;
    }
  }

  const skyBarrierY = Math.floor(height * 0.15);
  const canStepSky = (fromIdx, toIdx, toY) => {
    if (skyCand[toIdx] !== 1 || skyMask[toIdx] !== 0) return false;
    if (toY >= skyBarrierY) {
      const drop = luma[fromIdx] - luma[toIdx];
      if (drop > waterMaxVertGrad && luma[toIdx] < skyMinLumaBright) {
        return false;
      }
    }
    return true;
  };

  while (qHead < qTail) {
    const idx = queue[qHead];
    qHead += 1;
    const x = idx % width;
    const y = (idx - x) / width;

    if (x > 0) {
      const left = idx - 1;
      if (canStepSky(idx, left, y)) {
        skyMask[left] = 1;
        queue[qTail] = left;
        qTail += 1;
      }
    }
    if (x + 1 < width) {
      const right = idx + 1;
      if (canStepSky(idx, right, y)) {
        skyMask[right] = 1;
        queue[qTail] = right;
        qTail += 1;
      }
    }
    if (y + 1 < height) {
      const down = idx + width;
      if (canStepSky(idx, down, y + 1)) {
        skyMask[down] = 1;
        queue[qTail] = down;
        qTail += 1;
      }
    }
    if (y > 0) {
      const up = idx - width;
      if (canStepSky(idx, up, y - 1)) {
        skyMask[up] = 1;
        queue[qTail] = up;
        qTail += 1;
      }
    }
  }

  // Pass 3: Ratios (sky, calm water in middle/lower frame, ground), urban vertical
  // edge density (upper/mid frame), and bottom-third foreground detail density.
  const yThird1 = Math.floor(height / 3);
  const yThird2 = Math.floor((height * 2) / 3);

  let skyCount = 0;
  let waterCount = 0;
  let urbanEdgeCount = 0;
  let urbanSampleCount = 0;
  let fgDetailCount = 0;
  let fgSampleCount = 0;

  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    const isUpperMid = y < yThird2;
    const isWaterZone = y >= yThird1;
    const isBottomThird = y >= yThird2;
    const yPrev = y > 0 ? y - 1 : 0;
    const yNext = y + 1 < height ? y + 1 : height - 1;
    const vertSpan = yNext - yPrev;

    for (let x = 0; x < width; x += 1) {
      const idx = row + x;
      const isSky = skyMask[idx] === 1;

      if (isSky) {
        skyCount += 1;
      } else if (isWaterZone && waterColorCand[idx] === 1) {
        const vertGrad =
          vertSpan > 0
            ? Math.abs(luma[yNext * width + x] - luma[yPrev * width + x]) / vertSpan
            : 0;
        if (vertGrad <= waterMaxVertGrad) {
          waterCount += 1;
        }
      }

      if (x > 0) {
        const dx = Math.abs(luma[idx] - luma[idx - 1]);
        if (isUpperMid) {
          urbanSampleCount += 1;
          if (dx >= urbanVertGradMin) {
            urbanEdgeCount += 1;
          }
        }
        if (isBottomThird && y > 0) {
          const dy = Math.abs(luma[idx] - luma[idx - width]);
          fgSampleCount += 1;
          if (dx >= foregroundEdgeGradMin || dy >= foregroundEdgeGradMin) {
            fgDetailCount += 1;
          }
        }
      }
    }
  }

  const skyRatio = clamp(skyCount / total, 0, 1);
  const waterRatio = clamp(waterCount / total, 0, 1);
  const groundRatio = clamp(Math.max(0, total - skyCount - waterCount) / total, 0, 1);
  const urbanClutterScore = urbanSampleCount > 0 ? clamp(urbanEdgeCount / urbanSampleCount, 0, 1) : 0;
  const foregroundDetailRatio = fgSampleCount > 0 ? clamp(fgDetailCount / fgSampleCount, 0, 1) : 0;
  const hasForegroundDetail = foregroundDetailRatio >= foregroundDetailMinRatio;

  // Pass 4: Extract per-strip sky-to-ground/water boundary Y values and jaggedness
  const numColsMin = Number.isFinite(geometryConfig?.numColsMin) ? geometryConfig.numColsMin : 8;
  const numColsMax = Number.isFinite(geometryConfig?.numColsMax) ? geometryConfig.numColsMax : 24;
  const numColsDiv = Number.isFinite(geometryConfig?.numColsDiv) ? geometryConfig.numColsDiv : 6;
  const numCols = Math.min(numColsMax, Math.max(numColsMin, Math.floor(width / numColsDiv)));
  const stripWidth = width / numCols;

  /** @type {Array<{ xNorm: number, yNorm: number }>} */
  const boundaryCandidates = [];
  const stripBottomY = new Float32Array(numCols);
  const stripHasSky = new Uint8Array(numCols);

  for (let c = 0; c < numCols; c += 1) {
    const x0 = Math.floor(c * stripWidth);
    const x1 = Math.max(x0 + 1, Math.floor((c + 1) * stripWidth));
    const xc = Math.min(width - 1, Math.floor((x0 + x1) / 2));

    let lastSkyY = -1;
    for (let y = 0; y < height; y += 1) {
      if (skyMask[y * width + xc] === 1) {
        lastSkyY = y;
      } else if (lastSkyY >= 0) {
        break;
      }
    }

    if (lastSkyY >= 0) {
      stripHasSky[c] = 1;
      const yNorm = (lastSkyY + 1) / height;
      stripBottomY[c] = yNorm;
      if (lastSkyY < height - 1) {
        boundaryCandidates.push({
          xNorm: (xc + 0.5) / width,
          yNorm,
        });
      }
    } else {
      stripHasSky[c] = 0;
      stripBottomY[c] = 0;
    }
  }

  let jumpCount = 0;
  let pairCount = 0;
  for (let c = 1; c < numCols; c += 1) {
    // Compare adjacent strips whenever at least one sees sky (captures towers blocking row 0)
    if (stripHasSky[c] === 1 || stripHasSky[c - 1] === 1) {
      pairCount += 1;
      if (Math.abs(stripBottomY[c] - stripBottomY[c - 1]) > boundaryJumpMaxY) {
        jumpCount += 1;
      }
    }
  }
  const jaggedRatio = pairCount > 0 ? clamp(jumpCount / pairCount, 0, 1) : 0;
  const isUrbanCluttered =
    urbanClutterScore > maxUrbanVerticalClutter || jaggedRatio > maxJaggedRatio;

  const baseResult = {
    horizonDeg: 0,
    horizonYNorm: null,
    confidence: 0,
    spanRatio: 0,
    skyRatio,
    waterRatio,
    groundRatio,
    urbanClutterScore,
    jaggedRatio,
    foregroundDetailRatio,
    hasForegroundDetail,
    isUrbanCluttered,
  };

  if (boundaryCandidates.length < 2) {
    return baseResult;
  }

  // Pass 5: Deterministic RANSAC-lite + OLS line fit across sky boundary candidates
  const aspectPx =
    typeof aspectPxOverride === 'number' && Number.isFinite(aspectPxOverride) && aspectPxOverride > 0
      ? aspectPxOverride
      : height / width;
  const minPairSpanX = Number.isFinite(geometryConfig?.minPairSpanX)
    ? geometryConfig.minPairSpanX
    : 0.1;
  const maxCandidateLineAngleDeg = Number.isFinite(geometryConfig?.maxCandidateLineAngleDeg)
    ? geometryConfig.maxCandidateLineAngleDeg
    : 60;
  const tolY = Math.max(boundaryInlierTolY, 1e-4);

  let bestInliers = [];
  let bestResidualSum = Infinity;

  for (let i = 0; i < boundaryCandidates.length; i += 1) {
    const a = boundaryCandidates[i];
    for (let j = i + 1; j < boundaryCandidates.length; j += 1) {
      const b = boundaryCandidates[j];
      const dx = b.xNorm - a.xNorm;
      if (Math.abs(dx) < minPairSpanX) continue;

      const slopeNorm = (b.yNorm - a.yNorm) / dx;
      const angleDeg = Math.atan(slopeNorm * aspectPx) * RAD_TO_DEG;
      if (Math.abs(angleDeg) > maxCandidateLineAngleDeg) continue;

      const inliers = [];
      let residualSum = 0;
      for (let k = 0; k < boundaryCandidates.length; k += 1) {
        const pt = boundaryCandidates[k];
        const predY = a.yNorm + slopeNorm * (pt.xNorm - a.xNorm);
        const residual = Math.abs(pt.yNorm - predY);
        if (residual <= tolY) {
          inliers.push(pt);
          residualSum += residual;
        }
      }

      if (
        inliers.length > bestInliers.length ||
        (inliers.length === bestInliers.length && residualSum < bestResidualSum)
      ) {
        bestInliers = inliers;
        bestResidualSum = residualSum;
      }
    }
  }

  if (bestInliers.length < 2) {
    return baseResult;
  }

  const fitted = fitLineOLS(bestInliers);
  if (!fitted || fitted.interceptCenter < 0 || fitted.interceptCenter > 1) {
    return baseResult;
  }

  const horizonDeg = Math.atan(fitted.slopeNorm * aspectPx) * RAD_TO_DEG;
  const horizonYNorm = clamp(fitted.interceptCenter, 0, 1);

  let olsResidualSum = 0;
  for (let i = 0; i < bestInliers.length; i += 1) {
    const pt = bestInliers[i];
    const predY = fitted.interceptCenter + fitted.slopeNorm * (pt.xNorm - 0.5);
    olsResidualSum += Math.abs(pt.yNorm - predY);
  }

  const inlierCount = bestInliers.length;
  const spanRatio = clamp(inlierCount / numCols, 0, 1);
  const consistency = clamp(inlierCount / boundaryCandidates.length, 0, 1);
  const skySupport = clamp(skyRatio / Math.max(sceneConfig.minSkyRatioForHorizon, 1e-6), 0, 1);
  const meanResidual = olsResidualSum / inlierCount;
  const fitQuality = clamp(1 - meanResidual / tolY, 0, 1);

  const cw = geometryConfig?.confidenceWeights;
  const wCons = Number.isFinite(cw?.consistency) ? cw.consistency : 0.45;
  const wStrength = Number.isFinite(cw?.strength) ? cw.strength : 0.35;
  const wFit = Number.isFinite(cw?.fitQuality) ? cw.fitQuality : 0.2;
  const confidence = clamp(wCons * consistency + wStrength * skySupport + wFit * fitQuality, 0, 1);

  return {
    horizonDeg,
    horizonYNorm,
    confidence,
    spanRatio,
    skyRatio,
    waterRatio,
    groundRatio,
    urbanClutterScore,
    jaggedRatio,
    foregroundDetailRatio,
    hasForegroundDetail,
    isUrbanCluttered,
  };
}
