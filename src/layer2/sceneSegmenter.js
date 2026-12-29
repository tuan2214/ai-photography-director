/**
 * Layer 2 — Pure-JS Semantic Scene Segmentation (zero DOM, zero OpenCV, zero WASM).
 *
 * Classifies pixels into contiguous top-down day/sunset/night sky (pitch-gated),
 * calm cool water or reflected outdoor ocean, and ground/other using RGB->HSV +
 * BT.601 luma thresholds strictly from `config.sceneSegmentation`.
 * Also extracts sun disc location (`sunPointNorm`), urban vertical clutter,
 * skyline jaggedness, foreground bottom-third detail density, median boundary Y,
 * and a deterministic RANSAC-lite + OLS sky-ground/water horizon fit.
 *
 * Designed to process a 160x90 RGBA frame under 2 ms in Node and browsers.
 */

const BT601_R = 0.299;
const BT601_G = 0.587;
const BT601_B = 0.114;
const RAD_TO_DEG = 180 / Math.PI;

let scratchCap = 0;
let bufLuma = new Float32Array(0);
let bufHue = new Float32Array(0);
let bufSat = new Float32Array(0);
let bufSkyCand = new Uint8Array(0);
let bufSkyMask = new Uint8Array(0);
let bufQueue = new Int32Array(0);

function ensureScratch(total) {
  if (total > scratchCap) {
    scratchCap = total;
    bufLuma = new Float32Array(total);
    bufHue = new Float32Array(total);
    bufSat = new Float32Array(total);
    bufSkyCand = new Uint8Array(total);
    bufSkyMask = new Uint8Array(total);
    bufQueue = new Int32Array(total);
  }
  bufSkyCand.fill(0, 0, total);
  bufSkyMask.fill(0, 0, total);
}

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
 */
function emptySegmentation() {
  return {
    horizonDeg: 0,
    horizonYNorm: null,
    medianBoundaryYNorm: null,
    confidence: 0,
    spanRatio: 0,
    skyRatio: 0,
    skyType: 'none',
    waterRatio: 0,
    groundRatio: 0,
    urbanClutterScore: 0,
    jaggedRatio: 0,
    foregroundDetailRatio: 0,
    hasForegroundDetail: false,
    isUrbanCluttered: false,
    sunPointNorm: null,
    ceilingSuppressed: false,
    ceilingDiagnostics: null,
  };
}

/**
 * Pass 1: Extract BT.601 luma, HSV hue/sat, band means, urban clutter & foreground detail.
 */
function extractPixelsAndStats(
  data,
  width,
  height,
  luma,
  hueArr,
  satArr,
  yThird1,
  yThird2,
  urbanVertGradMin,
  foregroundEdgeGradMin
) {
  let topSum = 0;
  let topN = 0;
  let botSum = 0;
  let botN = 0;
  let urbanEdgeCount = 0;
  let urbanSampleCount = 0;
  let fgDetailCount = 0;
  let fgSampleCount = 0;

  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    const isTopBand = y < yThird1;
    const isBotBand = y >= yThird2;
    const isUpperMid = y < yThird2;

    for (let x = 0; x < width; x += 1) {
      const i = row + x;
      const p = i * 4;
      const r = data[p];
      const g = data[p + 1];
      const b = data[p + 2];

      const yLuma = BT601_R * r + BT601_G * g + BT601_B * b;
      luma[i] = yLuma;

      if (isTopBand) {
        topSum += yLuma;
        topN += 1;
      } else if (isBotBand) {
        botSum += yLuma;
        botN += 1;
      }

      const maxC = r >= g ? (r >= b ? r : b) : g >= b ? g : b;
      const minC = r <= g ? (r <= b ? r : b) : g <= b ? g : b;
      const delta = maxC - minC;
      satArr[i] = maxC > 0 ? delta / maxC : 0;

      let h = 0;
      if (delta > 0) {
        const invDelta = 60 / delta;
        if (maxC === r) {
          h = (g - b) * invDelta;
          if (h < 0) h += 360;
        } else if (maxC === g) {
          h = (b - r) * invDelta + 120;
        } else {
          h = (r - g) * invDelta + 240;
        }
      }
      hueArr[i] = h;

      if (x > 0) {
        if (isUpperMid) {
          const dx = Math.abs(yLuma - luma[i - 1]);
          urbanSampleCount += 1;
          if (dx >= urbanVertGradMin) urbanEdgeCount += 1;
        } else if (isBotBand && y > 0) {
          const dx = Math.abs(yLuma - luma[i - 1]);
          const dy = Math.abs(yLuma - luma[i - width]);
          fgSampleCount += 1;
          if (dx >= foregroundEdgeGradMin || dy >= foregroundEdgeGradMin) fgDetailCount += 1;
        }
      }
    }
  }

  return {
    topMean: topN > 0 ? topSum / topN : 0,
    botMean: botN > 0 ? botSum / botN : 0,
    urbanClutterScore: urbanSampleCount > 0 ? clamp(urbanEdgeCount / urbanSampleCount, 0, 1) : 0,
    foregroundDetailRatio: fgSampleCount > 0 ? clamp(fgDetailCount / fgSampleCount, 0, 1) : 0,
  };
}

/**
 * Pass 2a: Classify day/sunset/night sky candidate pixels, computing gradients on demand.
 */
function markSkyCandidates(
  width,
  height,
  luma,
  hueArr,
  satArr,
  skyCand,
  topBrighter,
  isNightLighting,
  sc
) {
  const {
    skyMinHueDeg,
    skyMaxHueDeg,
    skyMaxSatBright,
    skyMinLumaBright,
    skyMinLumaBlue,
    skyMinSatBlue,
    sunsetWarmMinHueDeg,
    sunsetWarmMaxHueDeg,
    sunsetMagentaMinHueDeg,
    sunsetMagentaMaxHueDeg,
    sunsetMinSat,
    sunsetMinLuma,
    sunsetMaxLocalGrad,
    twilightCloudMaxSat,
    twilightCloudMinLuma,
    twilightCloudMaxLocalGrad,
    nightSkyMaxLuma,
    nightSkyMaxSat,
    nightSkyMaxLocalGrad,
  } = sc;
  const sunsetWrap = sunsetWarmMinHueDeg > sunsetWarmMaxHueDeg;
  const magentaWrap = sunsetMagentaMinHueDeg > sunsetMagentaMaxHueDeg;
  const nightHueWrap = skyMinHueDeg > sunsetMagentaMaxHueDeg;

  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      const i = row + x;
      const yl = luma[i];
      const h = hueArr[i];
      const s = satArr[i];

      if (
        (h >= skyMinHueDeg && h <= skyMaxHueDeg && s >= skyMinSatBlue && yl >= skyMinLumaBlue) ||
        (topBrighter && s <= skyMaxSatBright && yl >= skyMinLumaBright)
      ) {
        skyCand[i] = 1;
        continue;
      }

      if (topBrighter) {
        const inWarm = sunsetWrap
          ? h >= sunsetWarmMinHueDeg || h <= sunsetWarmMaxHueDeg
          : h >= sunsetWarmMinHueDeg && h <= sunsetWarmMaxHueDeg;
        const inMag = magentaWrap
          ? h >= sunsetMagentaMinHueDeg || h <= sunsetMagentaMaxHueDeg
          : h >= sunsetMagentaMinHueDeg && h <= sunsetMagentaMaxHueDeg;
        const warmOk = (inWarm || inMag) && s >= sunsetMinSat && yl >= sunsetMinLuma;
        const cloudOk = s <= twilightCloudMaxSat && yl >= twilightCloudMinLuma;
        if (warmOk || cloudOk) {
          const dx = x > 0 ? Math.abs(yl - luma[i - 1]) : 0;
          const dy = y > 0 ? Math.abs(yl - luma[i - width]) : 0;
          const lg = 0.5 * (dx + dy);
          if ((warmOk && lg <= sunsetMaxLocalGrad) || (cloudOk && lg <= twilightCloudMaxLocalGrad)) {
            skyCand[i] = 2;
            continue;
          }
        }
      }

      if (isNightLighting && yl <= nightSkyMaxLuma) {
        const inNightHue = nightHueWrap
          ? h >= skyMinHueDeg || h <= sunsetMagentaMaxHueDeg
          : h >= skyMinHueDeg && h <= sunsetMagentaMaxHueDeg;
        if (s <= nightSkyMaxSat || inNightHue) {
          const dx = x > 0 ? Math.abs(yl - luma[i - 1]) : 0;
          const dy = y > 0 ? Math.abs(yl - luma[i - width]) : 0;
          if (0.5 * (dx + dy) <= nightSkyMaxLocalGrad) {
            skyCand[i] = 3;
          }
        }
      }
    }
  }
}

/**
 * Pass 2b: Contiguous top-down BFS from `skySeedRows` into `skyMask`.
 */
function expandSkyBfs(width, height, luma, skyCand, skyMask, queue, sc) {
  const {
    skySeedRows,
    skySeedMaxGrad,
    skyStepLumaDropMax,
    skyStepLumaFloor,
    nightSkyStepDiffMax,
    skyBarrierTopRatio,
    nightSkyMaxYRatio,
  } = sc;

  let qHead = 0;
  let qTail = 0;
  const seedLimit = Math.min(skySeedRows, height);
  for (let y = 0; y < seedLimit; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      const idx = row + x;
      const cType = skyCand[idx];
      if (cType > 0 && skyMask[idx] === 0) {
        let seedOk = y === 0 || skyMask[idx - width] > 0;
        if (!seedOk) {
          const yl = luma[idx];
          const dx = x > 0 ? Math.abs(yl - luma[idx - 1]) : 0;
          const dy = Math.abs(yl - luma[idx - width]);
          seedOk = 0.5 * (dx + dy) <= skySeedMaxGrad;
        }
        if (seedOk) {
          skyMask[idx] = cType;
          queue[qTail] = idx;
          qTail += 1;
        }
      }
    }
  }

  const skyBarrierY = Math.floor(height * skyBarrierTopRatio);
  const nightMaxY = Math.floor(height * nightSkyMaxYRatio);

  while (qHead < qTail) {
    const idx = queue[qHead];
    qHead += 1;
    const myType = skyMask[idx];
    const myIsNight = myType === 3;
    const myLuma = luma[idx];
    const y = (idx / width) | 0;
    const x = idx - y * width;
    const belowBarrier = y >= skyBarrierY;

    // Left
    if (x > 0) {
      const ni = idx - 1;
      const nt = skyCand[ni];
      if (nt > 0 && skyMask[ni] === 0 && (nt === 3) === myIsNight && (!myIsNight || y <= nightMaxY)) {
        const nl = luma[ni];
        const ok =
          !belowBarrier ||
          (myIsNight
            ? Math.abs(myLuma - nl) <= nightSkyStepDiffMax
            : !(myLuma - nl > skyStepLumaDropMax && nl < skyStepLumaFloor));
        if (ok) {
          skyMask[ni] = nt;
          queue[qTail] = ni;
          qTail += 1;
        }
      }
    }
    // Right
    if (x + 1 < width) {
      const ni = idx + 1;
      const nt = skyCand[ni];
      if (nt > 0 && skyMask[ni] === 0 && (nt === 3) === myIsNight && (!myIsNight || y <= nightMaxY)) {
        const nl = luma[ni];
        const ok =
          !belowBarrier ||
          (myIsNight
            ? Math.abs(myLuma - nl) <= nightSkyStepDiffMax
            : !(myLuma - nl > skyStepLumaDropMax && nl < skyStepLumaFloor));
        if (ok) {
          skyMask[ni] = nt;
          queue[qTail] = ni;
          qTail += 1;
        }
      }
    }
    // Down
    if (y + 1 < height) {
      const ny = y + 1;
      if (!myIsNight || ny <= nightMaxY) {
        const ni = idx + width;
        const nt = skyCand[ni];
        if (nt > 0 && skyMask[ni] === 0 && (nt === 3) === myIsNight) {
          const nl = luma[ni];
          const ok =
            ny < skyBarrierY ||
            (myIsNight
              ? Math.abs(myLuma - nl) <= nightSkyStepDiffMax
              : !(myLuma - nl > skyStepLumaDropMax && nl < skyStepLumaFloor));
          if (ok) {
            skyMask[ni] = nt;
            queue[qTail] = ni;
            qTail += 1;
          }
        }
      }
    }
    // Up
    if (y > 0) {
      const ny = y - 1;
      const ni = idx - width;
      const nt = skyCand[ni];
      if (nt > 0 && skyMask[ni] === 0 && (nt === 3) === myIsNight) {
        const nl = luma[ni];
        const ok =
          ny < skyBarrierY ||
          (myIsNight
            ? Math.abs(myLuma - nl) <= nightSkyStepDiffMax
            : !(myLuma - nl > skyStepLumaDropMax && nl < skyStepLumaFloor));
        if (ok) {
          skyMask[ni] = nt;
          queue[qTail] = ni;
          qTail += 1;
        }
      }
    }
  }

  let dayCount = 0;
  let sunsetCount = 0;
  let nightCount = 0;
  const total = width * height;
  for (let i = 0; i < total; i += 1) {
    const m = skyMask[i];
    if (m === 1) dayCount += 1;
    else if (m === 2) sunsetCount += 1;
    else if (m === 3) nightCount += 1;
  }
  return { dayCount, sunsetCount, nightCount };
}

/**
 * Pass 3: Count strict cool water (ocean/lake/pool) or outdoor reflected ocean pixels.
 */
function countWaterPixels(
  width,
  height,
  yThird1,
  luma,
  hueArr,
  satArr,
  skyMask,
  skyRatio,
  skyType,
  sc
) {
  const {
    waterMinHueDeg,
    waterMaxHueDeg,
    waterMinSat,
    waterMaxHorizGrad,
    waterMaxVertGrad,
    waterMinLuma,
    reflectedWaterMinSkyRatio,
    reflectedWaterMinYRatio,
    reflectedWaterMinLuma,
    reflectedWaterMaxHorizGrad,
    reflectedWaterMaxVertGrad,
    reflectedWaterWarmMinHueDeg,
    reflectedWaterWarmMaxHueDeg,
    reflectedWaterWarmMinSat,
    reflectedWaterDayMaxSat,
    reflectedWaterDayMinLuma,
  } = sc;

  const allowReflectedOcean = skyRatio >= reflectedWaterMinSkyRatio && skyType !== 'night';
  const reflectedMinY = Math.floor(height * reflectedWaterMinYRatio);
  const waterWrap = waterMinHueDeg > waterMaxHueDeg;
  const refWarmWrap = reflectedWaterWarmMinHueDeg > reflectedWaterWarmMaxHueDeg;
  const isSunset = skyType === 'sunset';
  let waterCount = 0;

  for (let y = yThird1; y < height; y += 1) {
    const row = y * width;
    const inReflectedBand = allowReflectedOcean && y >= reflectedMinY;
    for (let x = 0; x < width; x += 1) {
      const i = row + x;
      if (skyMask[i] > 0) continue;

      const yl = luma[i];
      if (yl < waterMinLuma && (!inReflectedBand || yl < reflectedWaterMinLuma)) continue;

      const h = hueArr[i];
      const s = satArr[i];

      if (yl >= waterMinLuma && s >= waterMinSat) {
        const inWaterHue = waterWrap
          ? h >= waterMinHueDeg || h <= waterMaxHueDeg
          : h >= waterMinHueDeg && h <= waterMaxHueDeg;
        if (inWaterHue) {
          const hg = x > 0 ? Math.abs(yl - luma[i - 1]) : 0;
          if (hg <= waterMaxHorizGrad) {
            const vg = y > 0 ? Math.abs(yl - luma[i - width]) : 0;
            if (vg <= waterMaxVertGrad) {
              waterCount += 1;
              continue;
            }
          }
        }
      }

      if (inReflectedBand && yl >= reflectedWaterMinLuma) {
        const matchesSkyTone = isSunset
          ? (refWarmWrap
              ? h >= reflectedWaterWarmMinHueDeg || h <= reflectedWaterWarmMaxHueDeg
              : h >= reflectedWaterWarmMinHueDeg && h <= reflectedWaterWarmMaxHueDeg) &&
            s >= reflectedWaterWarmMinSat
          : s <= reflectedWaterDayMaxSat && yl >= reflectedWaterDayMinLuma;
        if (matchesSkyTone) {
          const hg = x > 0 ? Math.abs(yl - luma[i - 1]) : 0;
          if (hg <= reflectedWaterMaxHorizGrad) {
            const vg = y > 0 ? Math.abs(yl - luma[i - width]) : 0;
            if (vg <= reflectedWaterMaxVertGrad) {
              waterCount += 1;
            }
          }
        }
      }
    }
  }

  return waterCount;
}

/**
 * Pass 3b: Detect compact bright sun disc inside the upper/interior frame on day/sunset scenes.
 */
function detectSunDisc(width, height, luma, sc) {
  const sx0 = Math.floor(width * sc.sunBorderMarginX);
  const sx1 = Math.ceil(width * (1 - sc.sunBorderMarginX));
  const sy0 = Math.floor(height * sc.sunBorderMarginTop);
  const sy1 = Math.ceil(height * sc.sunMaxYRatio);
  const roiArea = Math.max(1, (sx1 - sx0) * (sy1 - sy0));
  const sunPeakMinLuma = sc.sunPeakMinLuma;

  let sunX = 0;
  let sunY = 0;
  let sunPx = 0;
  for (let y = sy0; y < sy1; y += 1) {
    const row = y * width;
    for (let x = sx0; x < sx1; x += 1) {
      if (luma[row + x] >= sunPeakMinLuma) {
        sunX += x;
        sunY += y;
        sunPx += 1;
      }
    }
  }
  if (sunPx >= sc.sunMinPixels && sunPx / roiArea <= sc.sunMaxAreaRatio) {
    return {
      x: clamp((sunX / sunPx + 0.5) / width, 0, 1),
      y: clamp((sunY / sunPx + 0.5) / height, 0, 1),
      radiusNorm: clamp(Math.sqrt(sunPx / Math.PI) / Math.min(width, height), 0.01, 0.25),
    };
  }
  return null;
}

/**
 * Segment an RGBA frame into day/sunset/night sky, cool/reflected water, and ground;
 * detect optional sun disc; compute clutter & foreground detail densities; and fit
 * a deterministic semantic sky-boundary horizon line.
 *
 * @param {{ width: number, height: number, data: ArrayLike<number> } | null} imageData
 * @param {Record<string, number>} sceneConfig
 * @param {Record<string, any>} geometryConfig
 * @param {number} [aspectPxOverride] - Physical crop height / width ratio when buffer is stretched.
 * @param {{ pitchDeg?: number }} [options={}]
 */
export function analyzeSceneSegmentation(
  imageData,
  sceneConfig,
  geometryConfig,
  aspectPxOverride,
  options = {}
) {
  if (!sceneConfig || typeof sceneConfig !== 'object') {
    throw new TypeError('sceneConfig is required');
  }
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
    return emptySegmentation();
  }

  const width = Math.floor(imageData.width);
  const height = Math.floor(imageData.height);
  const total = width * height;
  const { data } = imageData;
  if (data.length < total * 4) {
    return emptySegmentation();
  }

  const pitchDeg = Number.isFinite(options?.pitchDeg) ? options.pitchDeg : 0;
  const skyAllowedByPitch = pitchDeg < sceneConfig.skyMaxCameraPitchDeg;

  ensureScratch(total);
  const luma = bufLuma;
  const hueArr = bufHue;
  const satArr = bufSat;
  const skyCand = bufSkyCand;
  const skyMask = bufSkyMask;

  const yThird1 = Math.floor(height / 3);
  const yThird2 = Math.floor((height * 2) / 3);

  const stats = extractPixelsAndStats(
    data,
    width,
    height,
    luma,
    hueArr,
    satArr,
    yThird1,
    yThird2,
    sceneConfig.urbanVertGradMin,
    sceneConfig.foregroundEdgeGradMin
  );

  const topBrighter = stats.topMean >= stats.botMean + sceneConfig.skyMinTopBotLumaDiff;
  const isNightLighting =
    stats.topMean <= sceneConfig.nightSkyMaxTopLuma &&
    stats.botMean <= sceneConfig.nightSkyMaxBotLuma;

  let dayCount = 0;
  let sunsetCount = 0;
  let nightCount = 0;

  let ceilingDiagnostics = null;
  let ceilingSuppressed = false;
  if (
    sceneConfig.indoorCeilingSuppressEnabled === true &&
    Number.isFinite(sceneConfig.indoorCeilingTopRatio) &&
    sceneConfig.indoorCeilingTopRatio > 0
  ) {
    const bandRows = Math.max(1, Math.min(height, Math.floor(height * sceneConfig.indoorCeilingTopRatio)));
    const bandPixels = bandRows * width;
    let sumLuma = 0;
    let sumSat = 0;
    let brightCnt = 0;
    const minLuma = sceneConfig.indoorCeilingMinLuma;
    const maxSat = sceneConfig.indoorCeilingMaxSat;
    for (let i = 0; i < bandPixels; i += 1) {
      const lv = luma[i];
      sumLuma += lv;
      sumSat += satArr[i];
      if (lv >= minLuma && satArr[i] <= maxSat) brightCnt += 1;
    }
    const meanLuma = sumLuma / bandPixels;
    const meanSat = sumSat / bandPixels;
    let varSum = 0;
    for (let i = 0; i < bandPixels; i += 1) {
      const d = luma[i] - meanLuma;
      varSum += d * d;
    }
    const stdLuma = Math.sqrt(varSum / bandPixels);
    const brightFrac = brightCnt / bandPixels;
    const matchesCeiling =
      meanLuma >= minLuma &&
      meanSat <= maxSat &&
      stdLuma <= sceneConfig.indoorCeilingMaxStd &&
      brightFrac >= sceneConfig.indoorCeilingMinBrightFrac;
    ceilingDiagnostics = { meanLuma, meanSat, stdLuma, brightFrac, matchesCeiling };
    if (options?.suppressCeilingAsSky === true) {
      ceilingSuppressed = true;
    }
  }

  if (skyAllowedByPitch && !ceilingSuppressed) {
    markSkyCandidates(width, height, luma, hueArr, satArr, skyCand, topBrighter, isNightLighting, sceneConfig);
    const counts = expandSkyBfs(width, height, luma, skyCand, skyMask, bufQueue, sceneConfig);
    dayCount = counts.dayCount;
    sunsetCount = counts.sunsetCount;
    nightCount = counts.nightCount;
  } else {
    skyMask.fill(0, 0, total);
  }

  const skyCount = dayCount + sunsetCount + nightCount;
  const skyRatio = clamp(skyCount / total, 0, 1);
  const skyType =
    skyRatio < sceneConfig.minSkyTypeRatio
      ? 'none'
      : nightCount >= dayCount + sunsetCount
        ? 'night'
        : sunsetCount > dayCount
          ? 'sunset'
          : 'day';

  const waterCount = countWaterPixels(
    width,
    height,
    yThird1,
    luma,
    hueArr,
    satArr,
    skyMask,
    skyRatio,
    skyType,
    sceneConfig
  );

  const waterRatio = clamp(waterCount / total, 0, 1);
  const groundRatio = clamp(Math.max(0, total - skyCount - waterCount) / total, 0, 1);
  const urbanClutterScore = stats.urbanClutterScore;
  const foregroundDetailRatio = stats.foregroundDetailRatio;
  const hasForegroundDetail = foregroundDetailRatio >= sceneConfig.foregroundDetailMinRatio;

  const sunPointNorm =
    skyType === 'sunset' || skyType === 'day' ? detectSunDisc(width, height, luma, sceneConfig) : null;

  // Pass 4: Extract per-strip sky-to-ground/water boundary Y values, median level Y, and jaggedness
  const numCols = Math.min(
    geometryConfig.numColsMax,
    Math.max(geometryConfig.numColsMin, Math.floor(width / geometryConfig.numColsDiv))
  );
  const stripWidth = width / numCols;

  /** @type {Array<{ xNorm: number, yNorm: number }>} */
  const boundaryCandidates = [];
  const validBoundaryYs = [];
  const stripBottomY = new Float32Array(numCols);
  const stripHasSky = new Uint8Array(numCols);

  for (let c = 0; c < numCols; c += 1) {
    const x0 = Math.floor(c * stripWidth);
    const x1 = Math.max(x0 + 1, Math.floor((c + 1) * stripWidth));
    const xc = Math.min(width - 1, Math.floor((x0 + x1) / 2));

    let lastSkyY = -1;
    for (let y = 0; y < height; y += 1) {
      if (skyMask[y * width + xc] > 0) {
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
        validBoundaryYs.push(yNorm);
      }
    } else {
      stripHasSky[c] = 0;
      stripBottomY[c] = 0;
    }
  }

  let medianBoundaryYNorm = null;
  if (validBoundaryYs.length > 0) {
    validBoundaryYs.sort((a, b) => a - b);
    const mid = validBoundaryYs.length >> 1;
    medianBoundaryYNorm =
      validBoundaryYs.length % 2 === 1
        ? validBoundaryYs[mid]
        : 0.5 * (validBoundaryYs[mid - 1] + validBoundaryYs[mid]);
  }

  let jumpCount = 0;
  let pairCount = 0;
  for (let c = 1; c < numCols; c += 1) {
    if (stripHasSky[c] === 1 || stripHasSky[c - 1] === 1) {
      pairCount += 1;
      if (Math.abs(stripBottomY[c] - stripBottomY[c - 1]) > sceneConfig.boundaryJumpMaxY) {
        jumpCount += 1;
      }
    }
  }
  const jaggedRatio = pairCount > 0 ? clamp(jumpCount / pairCount, 0, 1) : 0;
  const isUrbanCluttered =
    urbanClutterScore > sceneConfig.maxUrbanVerticalClutter || jaggedRatio > sceneConfig.maxJaggedRatio;

  const baseResult = {
    horizonDeg: 0,
    horizonYNorm: null,
    medianBoundaryYNorm,
    confidence: 0,
    spanRatio: 0,
    skyRatio,
    skyType,
    waterRatio,
    groundRatio,
    urbanClutterScore,
    jaggedRatio,
    foregroundDetailRatio,
    hasForegroundDetail,
    isUrbanCluttered,
    sunPointNorm,
    ceilingSuppressed,
    ceilingDiagnostics,
  };

  if (boundaryCandidates.length < 2) {
    return baseResult;
  }

  // Pass 5: Deterministic RANSAC-lite + OLS line fit across sky boundary candidates
  const aspectPx =
    typeof aspectPxOverride === 'number' && Number.isFinite(aspectPxOverride) && aspectPxOverride > 0
      ? aspectPxOverride
      : height / width;
  const tolY = Math.max(sceneConfig.boundaryInlierTolY, 1e-4);

  let bestInliers = [];
  let bestResidualSum = Infinity;

  for (let i = 0; i < boundaryCandidates.length; i += 1) {
    const a = boundaryCandidates[i];
    for (let j = i + 1; j < boundaryCandidates.length; j += 1) {
      const b = boundaryCandidates[j];
      const dx = b.xNorm - a.xNorm;
      if (Math.abs(dx) < geometryConfig.minPairSpanX) continue;

      const slopeNorm = (b.yNorm - a.yNorm) / dx;
      const angleDeg = Math.atan(slopeNorm * aspectPx) * RAD_TO_DEG;
      if (Math.abs(angleDeg) > geometryConfig.maxCandidateLineAngleDeg) continue;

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

  const cw = geometryConfig.confidenceWeights;
  const confidence = clamp(
    cw.consistency * consistency + cw.strength * skySupport + cw.fitQuality * fitQuality,
    0,
    1
  );

  return {
    horizonDeg,
    horizonYNorm,
    medianBoundaryYNorm,
    confidence,
    spanRatio,
    skyRatio,
    skyType,
    waterRatio,
    groundRatio,
    urbanClutterScore,
    jaggedRatio,
    foregroundDetailRatio,
    hasForegroundDetail,
    isUrbanCluttered,
    sunPointNorm,
    ceilingSuppressed,
    ceilingDiagnostics,
  };
}
