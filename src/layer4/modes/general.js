/**
 * Layer 4 — General Photography Mode (`general`).
 *
 * Pure ESM module: zero DOM dependencies, zero imports from Layers 5/6/core.
 * Reads all thresholds strictly from passed `config`.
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
  const faceDarkPenalty =
    !l.isFaceBlownOut && Number.isFinite(l.faceMeanLuma) && l.faceMeanLuma < lc.faceDarkMeanMin
      ? clamp((lc.faceDarkMeanMin - l.faceMeanLuma) / Math.max(lc.faceDarkMeanMin, 1e-6), 0, 1)
      : 0;
  const backlitPenalty = options.acceptBacklight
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
    faceDarkPenalty,
    backlitPenalty
  );
  return clamp(1 - penalty, 0, 1);
}

function scoreFraming(perception, config) {
  const box = perception?.subjects?.primaryBoxNorm;
  if (!box || !Number.isFinite(box.x) || !Number.isFinite(box.w)) return 1;

  const { thirdTargets, framingTolerance, framingDeadZoneRatio } = config.modes.general;
  if (!Array.isArray(thirdTargets) || thirdTargets.length === 0 || framingTolerance <= 0) return 1;

  const cx = box.x + box.w / 2;
  let minDist = Infinity;
  for (const target of thirdTargets) {
    const dist = Math.abs(cx - target);
    if (dist < minDist) minDist = dist;
  }
  const deadZone = framingTolerance * framingDeadZoneRatio;
  if (minDist <= deadZone) return 1;
  return clamp(1 - (minDist - deadZone) / Math.max(framingTolerance, 1e-6), 0, 1);
}

function lightingGuidance(perception, config, options, priority) {
  const l = perception?.lighting;
  const lc = config.lighting;

  if (l?.isFaceBlownOut) {
    return {
      key: 'face_blown_out',
      message: 'Giảm sáng hoặc đổi góc',
      reason: 'Mặt bị cháy sáng',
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
      message: 'Giảm sáng khung hình',
      reason: 'Khung hình bị cháy sáng',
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
      message: 'Tìm nơi sáng hơn',
      reason: 'Khung hình bị thiếu sáng',
      priority,
    };
  }
  if (lc && Number.isFinite(l?.faceMeanLuma) && l.faceMeanLuma < lc.faceDarkMeanMin) {
    return {
      key: 'face_dark',
      message: 'Xoay mặt về phía sáng',
      reason: 'Chủ thể bị thiếu sáng',
      priority,
    };
  }
  if (!options?.acceptBacklight && lc && (l?.backlitDiff ?? 0) > lc.backlitDiffWarn) {
    return {
      key: 'backlight',
      message: 'Đổi góc tránh ngược sáng',
      reason: 'Nền sáng hơn chủ thể',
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

function directionalFramingMessage(box, targets, fallbackMessage) {
  if (
    !box ||
    !Number.isFinite(box.x) ||
    !Number.isFinite(box.w) ||
    !Array.isArray(targets) ||
    targets.length === 0
  ) {
    return fallbackMessage;
  }
  const cx = box.x + box.w / 2;
  let nearest = targets[0];
  let minDist = Math.abs(cx - nearest);
  for (let i = 1; i < targets.length; i += 1) {
    const dist = Math.abs(cx - targets[i]);
    if (dist < minDist) {
      minDist = dist;
      nearest = targets[i];
    }
  }
  return cx < nearest ? 'Đưa chủ thể sang phải một chút' : 'Đưa chủ thể sang trái một chút';
}

export const generalMode = {
  id: 'general',
  label: 'Chung',

  evaluateFactors({ perception, config, options = {} }) {
    return {
      horizon: scoreHorizon(perception, config),
      lighting: scoreLighting(perception, config, options),
      framing: scoreFraming(perception, config),
    };
  },

  guidanceFor(factorKey, { perception, config, options = {}, score = 1 }) {
    const weight = config?.scoring?.weights?.general?.[factorKey] ?? 0;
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
      case 'framing':
        return {
          key: 'framing',
          message: directionalFramingMessage(
            perception?.subjects?.primaryBoxNorm,
            config?.modes?.general?.thirdTargets,
            'Đưa chủ thể gần vạch 1/3'
          ),
          reason: 'Bố cục chưa cân đối',
          priority,
        };
      default:
        return {
          key: factorKey,
          message: 'Điều chỉnh khung hình',
          reason: 'Chưa đạt bố cục chung',
          priority,
        };
    }
  },
};

export default generalMode;
