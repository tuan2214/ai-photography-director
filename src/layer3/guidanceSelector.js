/**
 * Layer 3 — Single-guidance selector with immediate shake override and hold timer.
 *
 * Rules (Spec §4.2):
 * - `!perception.geometry.isSteady` immediately emits `hold_steady` bypassing `guidanceHoldMs`.
 * - Respects `options.acceptBacklight` (ignores backlight factor/guidance).
 * - Selects the single factor with largest `(1 - score) * weight` >= `minLossToShow`.
 * - Holds the previous non-shake guidance for at least `guidanceHoldMs` to prevent flicker.
 */

const FACTOR_KEYS = Object.freeze([
  'horizon',
  'lighting',
  'framing',
  'headroom',
  'jointCut',
  'face',
]);

/**
 * Determine whether lighting only has a backlight condition (no blown-out face,
 * no frame over/underexposure, no dark face) so `acceptBacklight` can safely mute it.
 * @param {Record<string, any>} perception
 * @param {Record<string, any>} config
 * @returns {boolean}
 */
function isBacklightOnlyIssue(perception, config) {
  const l = perception?.lighting;
  const lc = config?.lighting;
  if (!l || !lc) return false;
  if (l.isFaceBlownOut) return false;
  if ((l.overexposedPct ?? 0) > lc.frameOverexposedWarnPct) return false;
  if ((l.underexposedPct ?? 0) > lc.frameUnderexposedWarnPct) return false;
  if (Number.isFinite(l.frameMeanLuma) && (l.frameMeanLuma < lc.frameDarkMeanMin || l.frameMeanLuma > lc.frameBrightMeanMax)) {
    return false;
  }
  if (Number.isFinite(l.faceMeanLuma) && l.faceMeanLuma < lc.faceDarkMeanMin) {
    return false;
  }
  return (l.backlitDiff ?? 0) > lc.backlitDiffWarn;
}

/**
 * Default Vietnamese guidance builder used when `modeSpec.guidanceFor` is omitted.
 * @param {string} factorKey
 * @param {Record<string, any>} perception
 * @param {Record<string, any>} config
 * @param {number} weightedLoss
 */
function defaultGuidanceFor(factorKey, perception, config, weightedLoss) {
  const priority = Math.round(weightedLoss * 100);
  const l = perception?.lighting;
  const lc = config?.lighting;

  switch (factorKey) {
    case 'horizon':
      return {
        key: 'horizon',
        message: 'Giữ thẳng đường chân trời',
        reason: 'Đường chân trời đang nghiêng',
        priority,
      };
    case 'lighting':
      if (l?.isFaceBlownOut) {
        return {
          key: 'face_blown_out',
          message: 'Giảm sáng hoặc đổi góc',
          reason: 'Mặt bị cháy sáng',
          priority,
        };
      }
      if (lc && (l?.overexposedPct ?? 0) > lc.frameOverexposedWarnPct) {
        return {
          key: 'overexposed',
          message: 'Giảm sáng khung hình',
          reason: 'Khung hình bị cháy sáng',
          priority,
        };
      }
      if (lc && (l?.underexposedPct ?? 0) > lc.frameUnderexposedWarnPct) {
        return {
          key: 'underexposed',
          message: 'Tìm nơi sáng hơn',
          reason: 'Khung hình bị thiếu sáng',
          priority,
        };
      }
      if (lc && (l?.backlitDiff ?? 0) > lc.backlitDiffWarn) {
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
    case 'framing':
      return {
        key: 'framing',
        message: 'Căn lại vị trí chủ thể',
        reason: 'Bố cục chưa cân đối',
        priority,
      };
    case 'headroom':
      return {
        key: 'headroom',
        message: 'Điều chỉnh khoảng trống trên đầu',
        reason: 'Khoảng trống đầu chưa hợp lý',
        priority,
      };
    case 'jointCut':
      return {
        key: 'joint_cut',
        message: 'Lùi lại một chút',
        reason: 'Khớp tay/chân bị cắt mép',
        priority,
      };
    case 'face':
      return {
        key: 'face',
        message: 'Chụp lại khoảnh khắc rõ mặt',
        reason: 'Phát hiện lỗi mặt khách quan',
        priority,
      };
    default:
      return {
        key: factorKey,
        message: 'Điều chỉnh khung hình',
        reason: factorKey,
        priority,
      };
  }
}

/**
 * Stateful guidance selector enforcing shake priority and `guidanceHoldMs`.
 */
export class GuidanceSelector {
  /**
   * @param {{ scoring: Record<string, any>, lighting?: Record<string, any> }} config
   */
  constructor(config) {
    if (!config || !config.scoring || !config.scoring.guidance) {
      throw new TypeError('config with scoring.guidance is required');
    }
    this.config = config;
    this.currentGuidance = null;
    this.currentShownAtMs = null;
  }

  /** Clear currently held guidance and timer. */
  reset() {
    this.currentGuidance = null;
    this.currentShownAtMs = null;
  }

  /**
   * Select at most one guidance item for the current frame.
   *
   * @param {{
   *   scores: Record<string, number>,
   *   perception: Record<string, any>,
   *   frameMeta?: Record<string, any> | null,
   *   modeSpec?: { id: string, guidanceFor?: Function } | null,
   *   options?: { acceptBacklight?: boolean },
   *   timestampMs: number
   * }} params
   * @returns {{ key: string, message: string, reason: string, priority: number } | null}
   */
  select({ scores, perception, frameMeta = null, modeSpec = null, options = {}, timestampMs }) {
    const nowMs = Number.isFinite(timestampMs) ? timestampMs : 0;

    // Priority 1: shake warning immediately bypasses guidance hold delay.
    if (!perception?.geometry?.isSteady) {
      const shakeGuidance = {
        key: 'hold_steady',
        message: 'Giữ vững máy',
        reason: 'Máy đang rung',
        priority: 100,
      };
      this.currentGuidance = shakeGuidance;
      this.currentShownAtMs = nowMs;
      return { ...shakeGuidance };
    }

    const modeId = modeSpec?.id || this.config.scoring.defaultMode;
    const weights = this.config.scoring.weights?.[modeId] || {};
    const { minLossToShow, guidanceHoldMs } = this.config.scoring.guidance;
    const acceptBacklight = Boolean(options.acceptBacklight);

    let bestFactor = null;
    let bestLoss = -1;
    let bestGuidance = null;

    for (const key of FACTOR_KEYS) {
      const weight = Number.isFinite(weights[key]) && weights[key] > 0 ? weights[key] : 0;
      if (weight <= 0) continue;

      const score = Number.isFinite(scores?.[key]) ? scores[key] : 1.0;
      const loss = (1 - score) * weight;
      if (loss < minLossToShow) continue;

      if (acceptBacklight && key === 'lighting' && isBacklightOnlyIssue(perception, this.config)) {
        continue;
      }

      const candidate =
        typeof modeSpec?.guidanceFor === 'function'
          ? modeSpec.guidanceFor(key, { perception, frameMeta, config: this.config, options, score })
          : defaultGuidanceFor(key, perception, this.config, loss);

      if (!candidate) continue;
      if (acceptBacklight && candidate.key === 'backlight') {
        continue;
      }

      if (loss > bestLoss) {
        bestLoss = loss;
        bestFactor = key;
        bestGuidance = {
          key: String(candidate.key),
          message: String(candidate.message),
          reason: String(candidate.reason),
          priority: Number.isFinite(candidate.priority) ? candidate.priority : Math.round(loss * 100),
        };
      }
    }

    // Drop muted backlight immediately rather than keeping it stuck during holdMs.
    if (acceptBacklight && this.currentGuidance?.key === 'backlight') {
      this.currentGuidance = null;
      this.currentShownAtMs = null;
    }

    // Hold previous non-shake guidance for at least guidanceHoldMs to avoid flicker.
    if (
      this.currentGuidance &&
      this.currentGuidance.key !== 'hold_steady' &&
      this.currentShownAtMs !== null
    ) {
      const elapsed = nowMs - this.currentShownAtMs;
      if (elapsed >= 0 && elapsed < guidanceHoldMs) {
        // Refresh message/reason if same factor stayed active, preserving start timestamp.
        if (bestGuidance && bestGuidance.key === this.currentGuidance.key) {
          this.currentGuidance = bestGuidance;
        }
        return { ...this.currentGuidance };
      }
    }

    if (bestFactor && bestGuidance) {
      this.currentGuidance = bestGuidance;
      this.currentShownAtMs = nowMs;
      return { ...bestGuidance };
    }

    this.currentGuidance = null;
    this.currentShownAtMs = null;
    return null;
  }
}
