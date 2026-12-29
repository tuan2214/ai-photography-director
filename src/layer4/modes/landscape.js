/**
 * Layer 4 — Landscape Photography Mode (`landscape`, Spec §5.3).
 *
 * Pure ESM module: zero DOM dependencies, zero imports from Layers 5/6/core.
 * Checks straight horizon, horizon placed near top/bottom 1/3 (`horizonYNorm`),
 * and foreground/sky-ground separation via `perception.lighting.bands`.
 */

function clamp(value, min, max) {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function scoreHorizon(perception, config) {
  const absDeg = Math.abs(
    Number.isFinite(perception?.geometry?.horizonDeg) ? perception.geometry.horizonDeg : 0
  );
  const { horizonGoodDeg, horizonZeroDeg } = config.scoring;
  if (absDeg <= horizonGoodDeg) return 1;
  if (absDeg >= horizonZeroDeg) return 0;
  return clamp(1 - (absDeg - horizonGoodDeg) / Math.max(horizonZeroDeg - horizonGoodDeg, 1e-6), 0, 1);
}

function scoreLighting(perception, config, options = {}) {
  const l = perception?.lighting;
  const lc = config.lighting;
  if (!l || !lc) return 1;

  const overPenalty = clamp(
    ((l.overexposedPct ?? 0) - lc.frameOverexposedWarnPct) /
      Math.max(lc.frameOverexposedBadPct - lc.frameOverexposedWarnPct, 1e-6),
    0,
    1
  );
  const underPctPenalty = clamp(
    ((l.underexposedPct ?? 0) - lc.frameUnderexposedWarnPct) /
      Math.max(lc.frameUnderexposedBadPct - lc.frameUnderexposedWarnPct, 1e-6),
    0,
    1
  );
  const mean = Number.isFinite(l.frameMeanLuma) ? l.frameMeanLuma : lc.frameIdealMean;
  const underMeanPenalty =
    mean < lc.frameDarkMeanMin
      ? clamp((lc.frameDarkMeanMin - mean) / Math.max(lc.frameDarkMeanMin, 1e-6), 0, 1)
      : 0;
  const overMeanPenalty =
    mean > lc.frameBrightMeanMax
      ? clamp((mean - lc.frameBrightMeanMax) / Math.max(255 - lc.frameBrightMeanMax, 1e-6), 0, 1)
      : 0;
  const faceBlownPenalty = l.isFaceBlownOut ? 1 : 0;
  const backlitPenalty =
    options.acceptBacklight || options.isSunsetScene
      ? 0
      : clamp(
          ((l.backlitDiff ?? 0) - lc.backlitDiffWarn) /
            Math.max(lc.backlitDiffBad - lc.backlitDiffWarn, 1e-6),
          0,
          1
        ) * lc.backlightPenaltyScale;

  const penalty = Math.max(
    overPenalty,
    underPctPenalty,
    underMeanPenalty,
    overMeanPenalty,
    faceBlownPenalty,
    backlitPenalty
  );
  return clamp(1 - penalty, 0, 1);
}

function evaluateLandscapeFramingParts(perception, config) {
  const lm = config.modes.landscape;
  const lc = config.lighting;
  const bands = perception?.lighting?.bands;
  const baseTargets = Array.isArray(lm.horizonThirdTargets) ? lm.horizonThirdTargets : [];
  const hasStrongWaterReflection =
    Number.isFinite(bands?.waterRatio) && bands.waterRatio >= lm.waterReflectionRatioMin;
  const targets =
    baseTargets.length > 0 && hasStrongWaterReflection && !baseTargets.includes(0.5)
      ? [...baseTargets, 0.5]
      : baseTargets;
  const tol = lm.horizonThirdTolerance;
  const yNorm = perception?.geometry?.horizonYNorm;

  let placementScore = 1;
  if (targets.length > 0 && Number.isFinite(tol) && tol > 0 && Number.isFinite(yNorm)) {
    let minDist = Infinity;
    for (const t of targets) {
      const d = Math.abs(yNorm - t);
      if (d < minDist) minDist = d;
    }
    const deadZone = tol * lm.horizonDeadZoneRatio;
    placementScore =
      minDist <= deadZone
        ? 1
        : clamp(1 - (minDist - deadZone) / Math.max(tol * lm.horizonFalloffMult, 1e-6), 0, 1);
  }

  let foregroundScore = 1;
  let skyGroundScore = 1;

  if (bands && lc) {
    let contrastScore = 1;
    let detailScore = 1;
    if (Number.isFinite(bands.bottomContrast) && lc.bandContrastMin > 0) {
      contrastScore =
        bands.bottomContrast >= lc.bandContrastMin
          ? 1
          : clamp(bands.bottomContrast / lc.bandContrastMin, 0, 1);
    }
    if (Number.isFinite(bands.bottomDetailRatio) && lm.foregroundDetailMin > 0) {
      detailScore =
        bands.bottomDetailRatio >= lm.foregroundDetailMin
          ? 1
          : clamp(bands.bottomDetailRatio / Math.max(lm.foregroundDetailMin, 1e-6), 0, 1);
    }
    foregroundScore = Math.min(contrastScore, detailScore);
    const hasSkyInfo = Number.isFinite(bands.skyRatio);
    const minSkyRatio = config?.sceneSegmentation?.minSkyTypeRatio ?? 0;
    const hasSky = !hasSkyInfo || bands.skyRatio >= minSkyRatio;
    if (
      hasSky &&
      Number.isFinite(bands.topMeanLuma) &&
      Number.isFinite(bands.middleMeanLuma) &&
      lm.skyGroundContrastDiffMin > 0
    ) {
      const diff = Math.abs(bands.topMeanLuma - bands.middleMeanLuma);
      skyGroundScore =
        diff >= lm.skyGroundContrastDiffMin
          ? 1
          : clamp(diff / lm.skyGroundContrastDiffMin, 0, 1);
    }
  }

  return {
    placementScore,
    foregroundScore,
    skyGroundScore,
    combined: Math.min(placementScore, foregroundScore, skyGroundScore),
  };
}

function lightingGuidance(perception, config, options, priority) {
  const l = perception?.lighting;
  const lc = config.lighting;

  if (l?.isFaceBlownOut) {
    return {
      key: 'face_blown_out',
      message: 'Giảm sáng hoặc đổi góc',
      reason: 'Vùng mặt bị cháy sáng',
      priority,
    };
  }
  if (
    lc &&
    ((l?.overexposedPct ?? 0) > lc.frameOverexposedWarnPct ||
      (Number.isFinite(l?.frameMeanLuma) && l.frameMeanLuma > lc.frameBrightMeanMax))
  ) {
    return {
      key: 'overexposed',
      message: 'Giảm sáng tránh cháy bầu trời',
      reason: 'Khung cảnh bị cháy sáng',
      priority,
    };
  }
  if (
    lc &&
    ((l?.underexposedPct ?? 0) > lc.frameUnderexposedWarnPct ||
      (Number.isFinite(l?.frameMeanLuma) && l.frameMeanLuma < lc.frameDarkMeanMin))
  ) {
    return {
      key: 'underexposed',
      message: 'Tăng sáng hoặc đổi góc',
      reason: 'Khung cảnh bị thiếu sáng',
      priority,
    };
  }
  if (
    !options?.acceptBacklight &&
    !options?.isSunsetScene &&
    lc &&
    (l?.backlitDiff ?? 0) > lc.backlitDiffWarn
  ) {
    return {
      key: 'backlight',
      message: 'Đổi góc tránh ngược sáng',
      reason: 'Chênh sáng trời và cảnh quá lớn',
      priority,
    };
  }
  return {
    key: 'lighting',
    message: 'Điều chỉnh ánh sáng',
    reason: 'Ánh sáng chưa cân bằng',
    priority,
  };
}

export const landscapeMode = {
  id: 'landscape',
  label: 'Phong cảnh',

  evaluateFactors({ perception, config, options = {} }) {
    const framingParts = evaluateLandscapeFramingParts(perception, config);
    return {
      horizon: scoreHorizon(perception, config),
      lighting: scoreLighting(perception, config, options),
      framing: framingParts.combined,
    };
  },

  guidanceFor(factorKey, { perception, config, options = {}, score = 1 }) {
    const weight = config?.scoring?.weights?.landscape?.[factorKey] ?? 0;
    const priority = Math.round((1 - score) * weight * 100);

    switch (factorKey) {
      case 'horizon':
        return {
          key: 'horizon',
          message: 'Giữ thẳng đường chân trời',
          reason: 'Đường chân trời đang nghiêng',
          priority,
        };
      case 'lighting':
        return lightingGuidance(perception, config, options, priority);
      case 'framing': {
        const parts = evaluateLandscapeFramingParts(perception, config);
        if (
          parts.placementScore <= parts.foregroundScore &&
          parts.placementScore <= parts.skyGroundScore
        ) {
          const skyRatio = perception?.lighting?.bands?.skyRatio;
          const message = Number.isFinite(skyRatio)
            ? skyRatio >= config.modes.landscape.skyDominantRatioMin
              ? 'Hạ máy đặt chân trời xuống vạch 1/3 dưới'
              : 'Nâng máy đặt chân trời lên vạch 1/3 trên'
            : 'Đặt chân trời ở vạch 1/3';
          return {
            key: 'horizon_thirds',
            message,
            reason: 'Đường chân trời đang nằm giữa khung',
            priority,
          };
        }
        if (parts.foregroundScore <= parts.skyGroundScore) {
          return {
            key: 'foreground',
            message: 'Thêm tiền cảnh phần dưới khung',
            reason: 'Phần dưới khung thiếu điểm nhấn',
            priority,
          };
        }
        return {
          key: 'sky_ground_ratio',
          message: 'Tách rõ mảng trời và mặt đất',
          reason: 'Tương phản trời–đất còn thấp',
          priority,
        };
      }
      default:
        return {
          key: factorKey,
          message: 'Điều chỉnh khung phong cảnh',
          reason: factorKey,
          priority,
        };
    }
  },
};

export default landscapeMode;
