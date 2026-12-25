/**
 * Layer 4 — Food Photography Mode (`food`, Spec §5.4).
 *
 * Pure ESM module: zero DOM dependencies, zero imports from Layers 5/6/core.
 * Uses Worker A1's `frameMeta.imu.pitchDeg` sign convention:
 *   0° = eye-level, +45° = angled food shot, +90° = flat-lay looking straight down.
 * Checks pitch target (flat-lay OR 45°), dish centering, lighting, and harsh center shadow.
 */

function clamp(value, min, max) {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function distanceToRange(value, min, max) {
  if (value < min) return min - value;
  if (value > max) return value - max;
  return 0;
}

function scoreFoodPitch(frameMeta, config) {
  const fc = config.modes.food;
  const pitch = Number.isFinite(frameMeta?.imu?.pitchDeg) ? frameMeta.imu.pitchDeg : 0;

  const flatDist = distanceToRange(pitch, fc.flatLayPitchMinDeg, fc.flatLayPitchMaxDeg);
  const angle45Dist = distanceToRange(pitch, fc.angle45PitchMinDeg, fc.angle45PitchMaxDeg);
  const bestDist = Math.min(flatDist, angle45Dist);

  if (bestDist <= 0) return { score: 1, isFlatLay: flatDist <= angle45Dist, pitch };
  return {
    score: clamp(1 - bestDist / Math.max(fc.pitchToleranceDeg, 1e-6), 0, 1),
    isFlatLay: flatDist < angle45Dist,
    pitch,
  };
}

function scoreHorizon(perception, frameMeta, config) {
  const pitchInfo = scoreFoodPitch(frameMeta, config);
  // Flat-lay shots look straight down where roll is visually irrelevant / gimbal-prone.
  if (pitchInfo.pitch >= config.modes.food.flatLayPitchMinDeg) {
    return pitchInfo.score;
  }

  const absDeg = Math.abs(
    Number.isFinite(perception?.geometry?.horizonDeg) ? perception.geometry.horizonDeg : 0
  );
  const { horizonGoodDeg, horizonZeroDeg } = config.scoring;
  const rollScore =
    absDeg <= horizonGoodDeg
      ? 1
      : absDeg >= horizonZeroDeg
        ? 0
        : clamp(1 - (absDeg - horizonGoodDeg) / Math.max(horizonZeroDeg - horizonGoodDeg, 1e-6), 0, 1);

  return Math.min(pitchInfo.score, rollScore);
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
  const backlitPenalty = options.acceptBacklight
    ? 0
    : clamp(
        ((l.backlitDiff ?? 0) - lc.backlitDiffWarn) /
          Math.max(lc.backlitDiffBad - lc.backlitDiffWarn, 1e-6),
        0,
        1
      ) * lc.backlightPenaltyScale;
  const centerShadowPct = l.bands?.centerShadowPct ?? 0;
  const centerShadowPenalty =
    centerShadowPct > lc.centerShadowWarnPct
      ? clamp(
          (centerShadowPct - lc.centerShadowWarnPct) /
            Math.max(100 - lc.centerShadowWarnPct, 1e-6),
          0,
          1
        )
      : 0;

  const penalty = Math.max(
    overPenalty,
    underPctPenalty,
    underMeanPenalty,
    overMeanPenalty,
    faceBlownPenalty,
    backlitPenalty,
    centerShadowPenalty
  );
  return clamp(1 - penalty, 0, 1);
}

function scoreFraming(perception, config) {
  const box = perception?.subjects?.primaryBoxNorm;
  if (!box || !Number.isFinite(box.x) || !Number.isFinite(box.y)) return 1;

  const { centerTargetX, centerTargetY, centerTolerance, centerDeadZoneRatio } = config.modes.food;
  if (!Number.isFinite(centerTolerance) || centerTolerance <= 0) return 1;

  const cx = box.x + (Number.isFinite(box.w) ? box.w / 2 : 0);
  const cy = box.y + (Number.isFinite(box.h) ? box.h / 2 : 0);
  const dist = Math.hypot(cx - centerTargetX, cy - centerTargetY);

  const deadZone = centerTolerance * centerDeadZoneRatio;
  if (dist <= deadZone) return 1;
  return clamp(1 - (dist - deadZone) / Math.max(centerTolerance, 1e-6), 0, 1);
}

function lightingGuidance(perception, config, options, priority) {
  const l = perception?.lighting;
  const lc = config.lighting;

  if (l?.isFaceBlownOut) {
    return {
      key: 'face_blown_out',
      message: 'Giảm sáng hoặc đổi góc',
      reason: 'Vùng sáng bị cháy mất chi tiết',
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
      message: 'Giảm sáng tránh lóa món ăn',
      reason: 'Món ăn hoặc đĩa bị cháy sáng',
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
      message: 'Tăng sáng hoặc tiến gần cửa sổ',
      reason: 'Khung món ăn bị thiếu sáng',
      priority,
    };
  }
  if (lc && (l?.bands?.centerShadowPct ?? 0) > lc.centerShadowWarnPct) {
    return {
      key: 'center_shadow',
      message: 'Đổi góc tránh bóng đổ gắt',
      reason: 'Bóng đổ che vùng giữa món ăn',
      priority,
    };
  }
  if (!options?.acceptBacklight && lc && (l?.backlitDiff ?? 0) > lc.backlitDiffWarn) {
    return {
      key: 'backlight',
      message: 'Đổi góc tránh ngược sáng',
      reason: 'Nền sáng hơn món ăn',
      priority,
    };
  }
  return {
    key: 'lighting',
    message: 'Điều chỉnh ánh sáng',
    reason: 'Ánh sáng món ăn chưa đều',
    priority,
  };
}

export const foodMode = {
  id: 'food',
  label: 'Đồ ăn',

  evaluateFactors({ perception, frameMeta, config, options = {} }) {
    return {
      horizon: scoreHorizon(perception, frameMeta, config),
      lighting: scoreLighting(perception, config, options),
      framing: scoreFraming(perception, config),
    };
  },

  guidanceFor(factorKey, { perception, frameMeta, config, options = {}, score = 1 }) {
    const weight = config?.scoring?.weights?.food?.[factorKey] ?? 0;
    const priority = Math.round((1 - score) * weight * 100);

    switch (factorKey) {
      case 'horizon': {
        const pitchInfo = scoreFoodPitch(frameMeta, config);
        if (pitchInfo.score < 1) {
          return {
            key: 'food_pitch',
            message: 'Chụp thẳng từ trên (90°) hoặc nghiêng 45°',
            reason: `Góc máy hiện tại ${Math.round(pitchInfo.pitch)}° chưa hợp đồ ăn`,
            priority,
          };
        }
        return {
          key: 'horizon',
          message: 'Giữ cân bằng máy',
          reason: 'Khung chụp đồ ăn bị nghiêng',
          priority,
        };
      }
      case 'lighting':
        return lightingGuidance(perception, config, options, priority);
      case 'framing':
        return {
          key: 'food_center',
          message: 'Đặt món ăn vào giữa khung',
          reason: 'Món ăn đang lệch khỏi tâm',
          priority,
        };
      default:
        return {
          key: factorKey,
          message: 'Điều chỉnh góc chụp đồ ăn',
          reason: factorKey,
          priority,
        };
    }
  },
};

export default foodMode;
