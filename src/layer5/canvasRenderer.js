/**
 * Layer 5 — Canvas Overlay Renderer (Spec §6 & §14.6).
 *
 * Draws:
 * - Rule-of-thirds grid
 * - Apple-style horizon level bar (respecting hysteresis from Layer 1 IMU)
 * - Subtle ready-to-shoot corner indicator
 * - Text-free 2D Double-Stroke Huawei pose silhouette overlay reading PoseFeedbackState (Schema 14.5b)
 *
 * Node-safe pure ESM module: accepts any Canvas 2D context or mock context in unit tests.
 * Never calls `fillText` or `strokeText`.
 */

export const DEFAULT_UI_CONFIG = Object.freeze({
  version: '0.4.0',
  grid: {
    strokeStyle: 'rgba(255, 255, 255, 0.28)',
    shadowStyle: 'rgba(0, 0, 0, 0.25)',
    lineWidth: 1,
    shadowExtraWidth: 1,
  },
  levelBar: {
    centerHalfRatio: 0.12,
    tickGapRatio: 0.16,
    tickLenRatio: 0.055,
    lockedColor: '#22c55e',
    lockedShadowColor: 'rgba(34, 197, 94, 0.55)',
    lockedShadowBlur: 8,
    lockedLineWidth: 2.5,
    tickColor: 'rgba(255, 255, 255, 0.65)',
    tickLineWidth: 1.5,
    barColor: 'rgba(255, 255, 255, 0.92)',
    barLineWidth: 2,
  },
  readyBorder: {
    color: 'rgba(34, 197, 94, 0.85)',
    lineWidth: 3,
    cornerLenRatio: 0.075,
    insetPx: 10,
  },
  arrows: {
    color: 'rgba(255, 255, 255, 0.92)',
    shadowColor: 'rgba(0, 0, 0, 0.45)',
    lineWidth: 3,
    shadowExtraPx: 2.5,
    sizeRatio: 0.045,
    marginRatio: 0.14,
  },
  poseOverlay: {
    shadowColor: 'rgba(0, 0, 0, 0.45)',
    shadowExtraPx: 2.5,
    baseLineWidthPx: 3.0,
    activeLineWidthPx: 4.2,
    lockedLineWidthPx: 3.4,
    idleColor: 'rgba(255, 255, 255, 0.58)',
    idleAlpha: 0.85,
    activeColor: '#7dd3fc',
    activeGlowColor: 'rgba(125, 211, 252, 0.72)',
    activeGlowBlur: 10,
    lockedColor: 'rgba(240, 253, 244, 0.94)',
    lockedAlpha: 0.95,
    lockedGlowBlur: 4,
    lockedGlowColor: 'rgba(255, 255, 255, 0.35)',
    poseLockedColor: '#4ade80',
    poseLockedAlphaMin: 0.92,
    poseLockedFlashExtraPx: 1.4,
    poseLockedGlowColor: 'rgba(74, 222, 128, 0.7)',
    poseLockedGlowBlur: 12,
    poseLockedGlowMinFactor: 0.45,
    pulseSpeedRadPerMs: 0.006,
    pulseMinAlpha: 0.62,
    pulseMaxAlpha: 1.0,
    dashLengthPx: 18,
    dashGapPx: 8,
    dashFlowPxPerMs: 0.045,
    lockFlashDurationMs: 450,
    swipeMinDxPx: 48,
    swipeMaxDyRatio: 0.75,
  },
  blindTest: {
    targetPairs: 200,
    storageKey: 'ai_photo_director_layer6_v1',
    defaultTestRatio: 0.2,
  },
});

function mergeUiConfig(custom) {
  if (!custom || typeof custom !== 'object') return DEFAULT_UI_CONFIG;
  return {
    ...DEFAULT_UI_CONFIG,
    ...custom,
    grid: { ...DEFAULT_UI_CONFIG.grid, ...(custom.grid || {}) },
    levelBar: { ...DEFAULT_UI_CONFIG.levelBar, ...(custom.levelBar || {}) },
    readyBorder: { ...DEFAULT_UI_CONFIG.readyBorder, ...(custom.readyBorder || {}) },
    arrows: { ...DEFAULT_UI_CONFIG.arrows, ...(custom.arrows || {}) },
    poseOverlay: { ...DEFAULT_UI_CONFIG.poseOverlay, ...(custom.poseOverlay || {}) },
    blindTest: { ...DEFAULT_UI_CONFIG.blindTest, ...(custom.blindTest || {}) },
  };
}

/**
 * Compute uniform (isotropic 1-axis) canvas transform placing the pose SVG viewBox
 * centered at `renderTransform.{xNorm, yNorm}` without stretching.
 *
 * @param {number} width
 * @param {number} height
 * @param {{ xNorm?: number, yNorm?: number, scale?: number, mirrorX?: boolean }} renderTransform
 * @param {[number, number, number, number]} [viewBox=[0, 0, 1000, 1000]]
 */
export function computePoseCanvasTransform(
  width,
  height,
  renderTransform = {},
  viewBox = [0, 0, 1000, 1000]
) {
  const [vx, vy, vw, vh] = Array.isArray(viewBox) && viewBox.length === 4 ? viewBox : [0, 0, 1000, 1000];
  const safeVw = vw > 0 ? vw : 1000;
  const safeVh = vh > 0 ? vh : 1000;
  const xNorm = Number.isFinite(renderTransform.xNorm) ? renderTransform.xNorm : 0.5;
  const yNorm = Number.isFinite(renderTransform.yNorm) ? renderTransform.yNorm : 0.5;
  const scale = Number.isFinite(renderTransform.scale) && renderTransform.scale > 0 ? renderTransform.scale : 1;
  const mirrorX = Boolean(renderTransform.mirrorX);

  const uniformScale = (Math.min(width, height) * scale) / safeVw;
  return {
    translateX: xNorm * width,
    translateY: yNorm * height,
    scaleX: mirrorX ? -uniformScale : uniformScale,
    scaleY: uniformScale,
    uniformScale,
    originX: vx + safeVw / 2,
    originY: vy + safeVh / 2,
  };
}

/**
 * Resolve directional guidance arrow (`'up' | 'down' | 'left' | 'right' | null`)
 * strictly during `ADJUST_FRAME` for `headroom` or `framing` guidance (Spec §6).
 *
 * @param {Record<string, any> | null} evaluation
 * @param {Record<string, any> | null} perception
 * @param {Record<string, any> | null} config
 * @returns {'up' | 'down' | 'left' | 'right' | null}
 */
export function resolveGuidanceArrowDirection(evaluation, perception, config) {
  if (!evaluation || evaluation.phase !== 'ADJUST_FRAME') return null;
  const key = evaluation.activeGuidance?.key;
  const box = perception?.subjects?.primaryBoxNorm;
  if (!box || !Number.isFinite(box.x) || !Number.isFinite(box.y) || !Number.isFinite(box.w)) {
    return null;
  }

  if (key === 'headroom') {
    const target = config?.modes?.portrait?.headroomTarget ?? 0.1;
    return box.y < target ? 'up' : 'down';
  }

  if (key === 'framing') {
    const modeTargets = config?.modes?.[evaluation.mode]?.thirdTargets;
    const targets = Array.isArray(modeTargets) && modeTargets.length > 0
      ? modeTargets
      : [0.3333, 0.5, 0.6667];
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
    return cx < nearest ? 'right' : 'left';
  }

  return null;
}

/**
 * Determine Double-Stroke styling for a single pose SVG segment.
 *
 * @param {string} segmentId
 * @param {import('../contracts/schemas.js').PoseFeedbackState} poseFeedback
 * @param {number} timestampMs
 * @param {typeof DEFAULT_UI_CONFIG} [uiConfig]
 * @param {number} [lockFlashProgress=0] - 0..1 intensity of confirmation pulse after pose lock.
 */
export function classifySegmentStyle(
  segmentId,
  poseFeedback,
  timestampMs = 0,
  uiConfig = DEFAULT_UI_CONFIG,
  lockFlashProgress = 0
) {
  const p = uiConfig?.poseOverlay || DEFAULT_UI_CONFIG.poseOverlay;
  const lockedList = Array.isArray(poseFeedback?.lockedSegmentIds)
    ? poseFeedback.lockedSegmentIds
    : [];
  const isPoseLocked = Boolean(poseFeedback?.isPoseLocked);
  const isActive = !isPoseLocked && !poseFeedback?.fallbackStatic && poseFeedback?.activeSegmentId === segmentId;
  const isLocked = !poseFeedback?.fallbackStatic && lockedList.includes(segmentId);
  const t = Number.isFinite(timestampMs) ? timestampMs : 0;

  if (isPoseLocked) {
    const flash = Math.max(0, Math.min(1, lockFlashProgress));
    const minFactor = p.poseLockedGlowMinFactor ?? 0.45;
    const alphaMin = p.poseLockedAlphaMin ?? 0.92;
    const extraPx = p.poseLockedFlashExtraPx ?? 1.4;
    return {
      state: 'pose_locked',
      shadowStyle: p.shadowColor,
      shadowWidthPx: p.lockedLineWidthPx + p.shadowExtraPx,
      strokeStyle: p.poseLockedColor,
      lineWidthPx: p.lockedLineWidthPx + flash * extraPx,
      alpha: alphaMin + flash * (1 - alphaMin),
      shadowBlur: p.poseLockedGlowBlur * (minFactor + flash * (1 - minFactor)),
      shadowGlowColor: p.poseLockedGlowColor,
      dashPattern: [],
      dashOffset: 0,
    };
  }

  if (isActive) {
    const wave = 0.5 + 0.5 * Math.sin(t * p.pulseSpeedRadPerMs);
    const alpha = p.pulseMinAlpha + wave * (p.pulseMaxAlpha - p.pulseMinAlpha);
    return {
      state: 'active',
      shadowStyle: p.shadowColor,
      shadowWidthPx: p.activeLineWidthPx + p.shadowExtraPx,
      strokeStyle: p.activeColor,
      lineWidthPx: p.activeLineWidthPx,
      alpha,
      shadowBlur: p.activeGlowBlur,
      shadowGlowColor: p.activeGlowColor,
      dashPattern: [p.dashLengthPx, p.dashGapPx],
      dashOffset: -(t * p.dashFlowPxPerMs),
    };
  }

  if (isLocked) {
    return {
      state: 'locked',
      shadowStyle: p.shadowColor,
      shadowWidthPx: p.lockedLineWidthPx + p.shadowExtraPx,
      strokeStyle: p.lockedColor,
      lineWidthPx: p.lockedLineWidthPx,
      alpha: p.lockedAlpha ?? 0.95,
      shadowBlur: p.lockedGlowBlur ?? 4,
      shadowGlowColor: p.lockedGlowColor ?? 'rgba(255, 255, 255, 0.35)',
      dashPattern: [],
      dashOffset: 0,
    };
  }

  return {
    state: 'idle',
    shadowStyle: p.shadowColor,
    shadowWidthPx: p.baseLineWidthPx + p.shadowExtraPx,
    strokeStyle: p.idleColor,
    lineWidthPx: p.baseLineWidthPx,
    alpha: p.idleAlpha ?? 0.85,
    shadowBlur: 0,
    shadowGlowColor: 'transparent',
    dashPattern: [],
    dashOffset: 0,
  };
}

/**
 * Create the Layer 5 Canvas Renderer.
 *
 * @param {Object} params
 * @param {HTMLCanvasElement | { width: number, height: number, clientWidth?: number, clientHeight?: number }} params.canvasEl
 * @param {CanvasRenderingContext2D | null} [params.ctx]
 * @param {Record<string, any>} [params.uiConfig]
 * @param {ReturnType<typeof import('./poseSvgLoader.js').createPoseSvgStore> | null} [params.poseSvgStore]
 * @param {(ctx: any, segmentId: string, d: string, pathObj: any) => void} [params.pathDrawer]
 */
export function createCanvasRenderer({
  canvasEl,
  ctx = null,
  uiConfig = DEFAULT_UI_CONFIG,
  poseSvgStore = null,
  pathDrawer = null,
} = {}) {
  const context = ctx || (canvasEl && typeof canvasEl.getContext === 'function' ? canvasEl.getContext('2d') : null);
  let cfg = mergeUiConfig(uiConfig);
  let logicalWidth = canvasEl?.clientWidth || canvasEl?.width || 0;
  let logicalHeight = canvasEl?.clientHeight || canvasEl?.height || 0;
  let prevIsPoseLocked = false;
  let lockFlashStartMs = null;

  function setUiConfig(nextConfig) {
    cfg = mergeUiConfig(nextConfig);
  }

  function resize(width, height, dpr = 1) {
    const safeW = Math.max(0, Number(width) || 0);
    const safeH = Math.max(0, Number(height) || 0);
    const safeDpr = Number.isFinite(dpr) && dpr > 0 ? dpr : 1;
    logicalWidth = safeW;
    logicalHeight = safeH;
    if (canvasEl) {
      canvasEl.width = Math.round(safeW * safeDpr);
      canvasEl.height = Math.round(safeH * safeDpr);
    }
    if (context && typeof context.setTransform === 'function') {
      context.setTransform(safeDpr, 0, 0, safeDpr, 0, 0);
    }
  }

  function drawGrid(width, height) {
    const g = cfg.grid;
    const x1 = width / 3;
    const x2 = (width * 2) / 3;
    const y1 = height / 3;
    const y2 = (height * 2) / 3;

    context.save();
    const trace = () => {
      context.beginPath();
      context.moveTo(x1, 0);
      context.lineTo(x1, height);
      context.moveTo(x2, 0);
      context.lineTo(x2, height);
      context.moveTo(0, y1);
      context.lineTo(width, y1);
      context.moveTo(0, y2);
      context.lineTo(width, y2);
      context.stroke();
    };
    context.strokeStyle = g.shadowStyle;
    context.lineWidth = g.lineWidth + g.shadowExtraWidth;
    trace();
    context.strokeStyle = g.strokeStyle;
    context.lineWidth = g.lineWidth;
    trace();
    context.restore();
  }

  function drawLevelBar(width, height, imuState, coreConfig) {
    if (!imuState?.hasImu || !coreConfig?.horizon) return;
    const { fadeStartDeg, hideDeg } = coreConfig.horizon;
    const smoothRoll = imuState.smoothRollDeg;
    const absRoll = Math.abs(smoothRoll);
    if (absRoll >= hideDeg) return;

    let opacity = 1;
    if (absRoll > fadeStartDeg) {
      opacity = 1 - (absRoll - fadeStartDeg) / (hideDeg - fadeStartDeg);
    }

    const lb = cfg.levelBar;
    const cx = width / 2;
    const cy = height / 2;
    const baseUnit = Math.min(width, height);
    const centerHalf = baseUnit * lb.centerHalfRatio;
    const tickGap = baseUnit * lb.tickGapRatio;
    const tickLen = baseUnit * lb.tickLenRatio;

    context.save();
    context.globalAlpha = opacity;
    context.lineCap = 'round';

    if (imuState.isLevelLocked) {
      const totalHalf = tickGap + tickLen;
      context.shadowColor = lb.lockedShadowColor;
      context.shadowBlur = lb.lockedShadowBlur;
      context.strokeStyle = lb.lockedColor;
      context.lineWidth = lb.lockedLineWidth;
      context.beginPath();
      context.moveTo(cx - totalHalf, cy);
      context.lineTo(cx + totalHalf, cy);
      context.stroke();
    } else {
      context.strokeStyle = lb.tickColor;
      context.lineWidth = lb.tickLineWidth;
      context.beginPath();
      context.moveTo(cx - tickGap - tickLen, cy);
      context.lineTo(cx - tickGap, cy);
      context.moveTo(cx + tickGap, cy);
      context.lineTo(cx + tickGap + tickLen, cy);
      context.stroke();

      context.save();
      context.translate(cx, cy);
      context.rotate((-smoothRoll * Math.PI) / 180);
      context.strokeStyle = lb.barColor;
      context.lineWidth = lb.barLineWidth;
      context.beginPath();
      context.moveTo(-centerHalf, 0);
      context.lineTo(centerHalf, 0);
      context.stroke();
      context.restore();
    }

    context.restore();
  }

  function drawReadyCorners(width, height) {
    const rb = cfg.readyBorder;
    const inset = rb.insetPx;
    const len = Math.min(width, height) * rb.cornerLenRatio;

    context.save();
    context.strokeStyle = rb.color;
    context.lineWidth = rb.lineWidth;
    context.lineCap = 'round';
    context.beginPath();
    // Top-left
    context.moveTo(inset, inset + len);
    context.lineTo(inset, inset);
    context.lineTo(inset + len, inset);
    // Top-right
    context.moveTo(width - inset - len, inset);
    context.lineTo(width - inset, inset);
    context.lineTo(width - inset, inset + len);
    // Bottom-left
    context.moveTo(inset, height - inset - len);
    context.lineTo(inset, height - inset);
    context.lineTo(inset + len, height - inset);
    // Bottom-right
    context.moveTo(width - inset - len, height - inset);
    context.lineTo(width - inset, height - inset);
    context.lineTo(width - inset, height - inset - len);
    context.stroke();
    context.restore();
  }

  function drawGuidanceArrow(width, height, direction) {
    const a = cfg.arrows;
    const size = Math.min(width, height) * a.sizeRatio;
    const marginX = width * a.marginRatio;
    const marginY = height * a.marginRatio;
    let cx = width / 2;
    let cy = height / 2;
    let angle = 0;

    if (direction === 'up') {
      cx = width / 2;
      cy = marginY;
      angle = -Math.PI / 2;
    } else if (direction === 'down') {
      cx = width / 2;
      cy = height - marginY;
      angle = Math.PI / 2;
    } else if (direction === 'left') {
      cx = marginX;
      cy = height / 2;
      angle = Math.PI;
    } else if (direction === 'right') {
      cx = width - marginX;
      cy = height / 2;
      angle = 0;
    } else {
      return;
    }

    const traceChevron = () => {
      context.beginPath();
      context.moveTo(-size * 0.55, -size * 0.8);
      context.lineTo(size * 0.45, 0);
      context.lineTo(-size * 0.55, size * 0.8);
      context.stroke();
    };

    context.save();
    context.translate(cx, cy);
    context.rotate(angle);
    context.lineCap = 'round';
    context.lineJoin = 'round';

    // Pass 1: dark shadow outline
    context.strokeStyle = a.shadowColor;
    context.lineWidth = a.lineWidth + a.shadowExtraPx;
    traceChevron();

    // Pass 2: crisp white chevron
    context.strokeStyle = a.color;
    context.lineWidth = a.lineWidth;
    traceChevron();
    context.restore();
  }

  function invokeStroke(segId, d, pathObj) {
    if (typeof pathDrawer === 'function') {
      pathDrawer(context, segId, d, pathObj);
      return;
    }
    if (pathObj) {
      context.stroke(pathObj);
    }
  }

  function drawPoseOverlay(width, height, poseFeedback, timestamp) {
    if (!poseSvgStore) return;
    const poseRecord =
      poseSvgStore.getPose(poseFeedback.selectedPoseId) ||
      (poseFeedback.fallbackStatic ? poseSvgStore.getFallbackPose() : null);
    if (!poseRecord || !poseRecord.segmentOrder?.length) return;

    const transform = computePoseCanvasTransform(
      width,
      height,
      poseFeedback.renderTransform,
      poseRecord.viewBox
    );
    const invScale = transform.uniformScale > 1e-6 ? 1 / transform.uniformScale : 1;

    let flashProgress = 0;
    if (poseFeedback.isPoseLocked) {
      if (!prevIsPoseLocked) {
        lockFlashStartMs = timestamp;
      }
      if (lockFlashStartMs !== null) {
        const elapsed = Math.max(0, timestamp - lockFlashStartMs);
        const dur = cfg.poseOverlay.lockFlashDurationMs;
        flashProgress = elapsed < dur ? Math.sin((elapsed / dur) * Math.PI) : 0;
      }
    } else {
      lockFlashStartMs = null;
    }
    prevIsPoseLocked = Boolean(poseFeedback.isPoseLocked);

    const drawOrder = poseRecord.segmentOrder
      .map((segId) => ({
        segId,
        style: classifySegmentStyle(segId, poseFeedback, timestamp, cfg, flashProgress),
      }))
      .sort((a, b) => {
        const rank = { idle: 0, locked: 1, pose_locked: 2, active: 3 };
        return (rank[a.style.state] ?? 0) - (rank[b.style.state] ?? 0);
      });

    context.save();
    context.translate(transform.translateX, transform.translateY);
    context.scale(transform.scaleX, transform.scaleY);
    context.translate(-transform.originX, -transform.originY);
    context.lineCap = 'round';
    context.lineJoin = 'round';

    for (const item of drawOrder) {
      const { segId, style } = item;
      const d = poseRecord.segments[segId];
      const pathObj = poseRecord.paths ? poseRecord.paths[segId] : null;
      if (!d && !pathObj) continue;

      // Pass 1: Soft dark shadow outline underneath for readability over bright sky / white shirts
      context.save();
      context.globalAlpha = style.alpha;
      context.shadowColor = 'transparent';
      context.shadowBlur = 0;
      context.strokeStyle = style.shadowStyle;
      context.lineWidth = style.shadowWidthPx * invScale;
      if (typeof context.setLineDash === 'function') {
        context.setLineDash([]);
      }
      invokeStroke(segId, d, pathObj);
      context.restore();

      // Pass 2: Main luminous Huawei-style contour
      context.save();
      context.globalAlpha = style.alpha;
      context.strokeStyle = style.strokeStyle;
      context.lineWidth = style.lineWidthPx * invScale;
      context.shadowColor = style.shadowGlowColor;
      context.shadowBlur = style.shadowBlur;
      if (typeof context.setLineDash === 'function') {
        if (style.dashPattern.length > 0) {
          context.setLineDash(style.dashPattern.map((v) => v * invScale));
          context.lineDashOffset = style.dashOffset * invScale;
        } else {
          context.setLineDash([]);
        }
      }
      invokeStroke(segId, d, pathObj);
      context.restore();
    }

    context.restore();
  }

  function render({
    timestamp = 0,
    imuState = null,
    perception = null,
    evaluation = null,
    poseFeedback = null,
    config = null,
    options = {},
  } = {}) {
    if (!context) return;
    const width = canvasEl?.clientWidth || logicalWidth || canvasEl?.width || 0;
    const height = canvasEl?.clientHeight || logicalHeight || canvasEl?.height || 0;
    if (!width || !height) return;

    context.clearRect(0, 0, width, height);

    if (options?.guidanceHidden) {
      prevIsPoseLocked = false;
      lockFlashStartMs = null;
      return;
    }

    if (options?.showGrid !== false) {
      drawGrid(width, height);
    }

    drawLevelBar(width, height, imuState, config);

    // Spec §4.2: strictly gate pose silhouette to Phase 2/3 (POSE_GUIDANCE / POSE_LOCKED).
    const isPoseActive =
      Boolean(poseFeedback?.enabled) &&
      (evaluation?.phase === 'POSE_GUIDANCE' || evaluation?.phase === 'POSE_LOCKED');

    if (isPoseActive) {
      drawPoseOverlay(width, height, poseFeedback, timestamp);
    } else {
      prevIsPoseLocked = false;
      lockFlashStartMs = null;
      const arrowDir = resolveGuidanceArrowDirection(evaluation, perception, config);
      if (arrowDir) {
        drawGuidanceArrow(width, height, arrowDir);
      }
    }

    if (
      evaluation?.frameReady &&
      (evaluation.phase === 'READY_TO_SHOOT' || evaluation.phase === 'POSE_LOCKED')
    ) {
      drawReadyCorners(width, height);
    }
  }

  return {
    resize,
    setUiConfig,
    render,
  };
}
