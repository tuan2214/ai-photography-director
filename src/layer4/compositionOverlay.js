/**
 * Layer 4 — Normalized 2D visual composition guide generator (pure ESM, zero DOM).
 *
 * Emits normalized [0..1] primitives for live on-canvas alignment overlays
 * (horizon 1/3 snap line, sun power-point ring, foreground zone cue, dish/person/group
 * framing brackets, and food 45°/90° pitch bar) without requiring text walls.
 */

const THIRD_LOW = 0.3333;
const THIRD_HIGH = 0.6667;
const POWER_POINTS = Object.freeze([
  Object.freeze({ x: THIRD_LOW, y: THIRD_LOW }),
  Object.freeze({ x: THIRD_HIGH, y: THIRD_LOW }),
  Object.freeze({ x: THIRD_LOW, y: THIRD_HIGH }),
  Object.freeze({ x: THIRD_HIGH, y: THIRD_HIGH }),
]);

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

function nearestThirdX(cx, targets) {
  const list = Array.isArray(targets) && targets.length > 0 ? targets : [THIRD_LOW, THIRD_HIGH];
  let best = list[0];
  let bestDist = Math.abs(cx - best);
  for (let i = 1; i < list.length; i += 1) {
    const d = Math.abs(cx - list[i]);
    if (d < bestDist) {
      bestDist = d;
      best = list[i];
    }
  }
  return best;
}

/**
 * Compute live on-canvas visual alignment guides for the active mode.
 *
 * @param {{
 *   frameMeta?: Record<string, any> | null,
 *   perception?: Record<string, any> | null,
 *   evaluation?: Record<string, any> | null,
 *   sceneDiagnostics?: Record<string, any> | null,
 *   subjectDiagnostics?: Record<string, any> | null,
 *   config: Record<string, any>
 * }} params
 */
export function computeCompositionOverlay({
  frameMeta = null,
  perception = null,
  evaluation = null,
  sceneDiagnostics = null,
  subjectDiagnostics = null,
  config,
}) {
  const mode = evaluation?.mode || config?.scoring?.defaultMode || 'general';
  const sceneContext = subjectDiagnostics?.sceneContext || 'general';
  const lm = config?.modes?.landscape;
  const fm = config?.modes?.food;
  const pm = config?.modes?.portrait;
  const gm = config?.modes?.general;
  const horizonGoodDeg = config?.scoring?.horizonGoodDeg ?? 1.5;

  let horizonGuide = null;
  let sunGuide = null;
  let foregroundCue = null;

  const isOutdoorGeneral =
    mode === 'general' &&
    perception?.geometry?.horizonYNorm !== null &&
    Number.isFinite(perception?.geometry?.horizonYNorm);

  if (mode === 'landscape' || isOutdoorGeneral) {
    const detectedYNorm = Number.isFinite(perception?.geometry?.horizonYNorm)
      ? perception.geometry.horizonYNorm
      : null;
    const detectedAngleDeg = Number.isFinite(perception?.geometry?.horizonDeg)
      ? perception.geometry.horizonDeg
      : 0;
    const horizonSource = perception?.geometry?.horizonSource || 'imu';
    const skyRatio = sceneDiagnostics?.skyRatio ?? perception?.lighting?.bands?.skyRatio;
    const waterRatio = sceneDiagnostics?.waterRatio ?? perception?.lighting?.bands?.waterRatio;

    let targetYNorm = THIRD_LOW;
    if (Number.isFinite(waterRatio) && waterRatio >= lm.waterReflectionRatioMin) {
      targetYNorm = 0.5;
    } else if (Number.isFinite(skyRatio) && skyRatio >= lm.skyDominantRatioMin) {
      targetYNorm = THIRD_HIGH;
    } else if (detectedYNorm !== null) {
      targetYNorm =
        Math.abs(detectedYNorm - THIRD_LOW) <= Math.abs(detectedYNorm - THIRD_HIGH)
          ? THIRD_LOW
          : THIRD_HIGH;
    }

    const tol = lm.horizonAlignTolerance;
    const yAligned = detectedYNorm !== null && Math.abs(detectedYNorm - targetYNorm) <= tol;
    const angleAligned = Math.abs(detectedAngleDeg) <= horizonGoodDeg;
    const aligned = detectedYNorm !== null ? yAligned && angleAligned : angleAligned;

    let direction = null;
    if (detectedYNorm !== null && !yAligned) {
      // If sky horizon sits too high in frame, tilt camera up to drop it down to targetYNorm.
      direction = detectedYNorm < targetYNorm ? 'up' : 'down';
    }

    horizonGuide = {
      detectedYNorm,
      detectedAngleDeg,
      horizonSource,
      targetYNorm,
      aligned,
      direction,
    };

    if (mode === 'landscape' && sceneDiagnostics?.sunPointNorm) {
      const sun = sceneDiagnostics.sunPointNorm;
      let target = POWER_POINTS[0];
      let bestDist = Math.hypot(sun.x - target.x, sun.y - target.y);
      for (let i = 1; i < POWER_POINTS.length; i += 1) {
        const d = Math.hypot(sun.x - POWER_POINTS[i].x, sun.y - POWER_POINTS[i].y);
        if (d < bestDist) {
          bestDist = d;
          target = POWER_POINTS[i];
        }
      }
      sunGuide = {
        currentNorm: { x: sun.x, y: sun.y, radiusNorm: sun.radiusNorm },
        targetNorm: { x: target.x, y: target.y },
        aligned: bestDist <= lm.sunPowerPointTolerance,
      };
    }

    if (mode === 'landscape') {
      const hasSky = Number.isFinite(skyRatio) && skyRatio >= config.sceneSegmentation.minSkyTypeRatio;
      const fgDetail = sceneDiagnostics?.foregroundDetailRatio ?? perception?.lighting?.bands?.bottomDetailRatio;
      const needsForeground =
        hasSky && Number.isFinite(fgDetail) && fgDetail < lm.foregroundDetailMin;
      foregroundCue = {
        needsForeground,
        zoneYStart: THIRD_HIGH,
      };
    }
  }

  const subjectBoxes = [];
  let targetPointNorm = null;
  let pitchGuide = null;

  const foodBox = subjectDiagnostics?.foodBoxNorm;
  const personCount = perception?.subjects?.personCount ?? 0;
  const primaryBox = perception?.subjects?.primaryBoxNorm;
  const personBox =
    personCount >= 2
      ? primaryBox
      : (subjectDiagnostics?.primaryPersonBoxNorm ?? (personCount > 0 ? primaryBox : null));

  if (mode === 'food') {
    const pitchDeg = Number.isFinite(frameMeta?.imu?.pitchDeg) ? frameMeta.imu.pitchDeg : 0;
    const inFlatLay = pitchDeg >= fm.flatLayPitchMinDeg && pitchDeg <= fm.flatLayPitchMaxDeg;
    const in45 = pitchDeg >= fm.angle45PitchMinDeg && pitchDeg <= fm.angle45PitchMaxDeg;
    const targetPitchDeg = Math.abs(pitchDeg - 90) <= Math.abs(pitchDeg - 45) ? 90 : 45;
    pitchGuide = {
      pitchDeg,
      targetPitchDeg,
      aligned: inFlatLay || in45,
      inFlatLay,
    };

    targetPointNorm = { x: fm.centerTargetX, y: fm.centerTargetY };
    const activeFoodBox = isValidBox(foodBox) ? foodBox : isValidBox(primaryBox) ? primaryBox : null;
    if (activeFoodBox) {
      const minMargin = Math.min(
        activeFoodBox.x,
        activeFoodBox.y,
        1 - (activeFoodBox.x + activeFoodBox.w),
        1 - (activeFoodBox.y + activeFoodBox.h)
      );
      const clipped = minMargin < fm.foodEdgeClipMargin;
      const cx = activeFoodBox.x + activeFoodBox.w / 2;
      const cy = activeFoodBox.y + activeFoodBox.h / 2;
      const centered =
        Math.hypot(cx - fm.centerTargetX, cy - fm.centerTargetY) <=
        fm.centerTolerance * fm.centerDeadZoneRatio;
      const largeEnough = activeFoodBox.w * activeFoodBox.h >= fm.foodMinAreaTarget;
      subjectBoxes.push({
        role: 'food',
        box: { ...activeFoodBox },
        aligned: !clipped && centered && largeEnough,
        clipped,
      });
    }
  } else {
    if (personCount > 0 && isValidBox(personBox)) {
      const role = personCount >= 2 ? 'group' : 'person';
      const clipped =
        role === 'group'
          ? Boolean(subjectDiagnostics?.groupEdgeClipped)
          : (perception?.subjects?.clippedJoints?.length ?? 0) > 0;
      const targets = mode === 'portrait' ? pm.thirdTargets : gm.thirdTargets;
      const tol = mode === 'portrait' ? pm.framingTolerance : gm.framingTolerance;
      const dzRatio = mode === 'portrait' ? pm.framingDeadZoneRatio : gm.framingDeadZoneRatio;
      const cx = personBox.x + personBox.w / 2;
      const cy = personBox.y + personBox.h / 2;
      const tx = nearestThirdX(cx, targets);
      const aligned = !clipped && Math.abs(cx - tx) <= tol * dzRatio;
      if (sceneContext !== 'food_with_diner_bg') {
        targetPointNorm = { x: tx, y: cy };
      }
      subjectBoxes.push({
        role,
        box: { ...personBox },
        aligned,
        clipped,
      });
    }

    if (
      (subjectDiagnostics?.foodCount ?? 0) > 0 &&
      isValidBox(foodBox) &&
      mode !== 'landscape'
    ) {
      const minMargin = Math.min(
        foodBox.x,
        foodBox.y,
        1 - (foodBox.x + foodBox.w),
        1 - (foodBox.y + foodBox.h)
      );
      const clipped = minMargin < fm.foodEdgeClipMargin;
      const cx = foodBox.x + foodBox.w / 2;
      const cy = foodBox.y + foodBox.h / 2;
      const centered =
        Math.hypot(cx - fm.centerTargetX, cy - fm.centerTargetY) <=
        fm.centerTolerance * fm.centerDeadZoneRatio;
      if (sceneContext === 'food_with_diner_bg') {
        targetPointNorm = { x: fm.centerTargetX, y: fm.centerTargetY };
      }
      subjectBoxes.push({
        role: 'food',
        box: { ...foodBox },
        aligned: !clipped && (sceneContext === 'food_with_diner_bg' ? centered : true),
        clipped,
      });
    }
  }

  return {
    mode,
    sceneContext,
    grid: { thirdsX: [THIRD_LOW, THIRD_HIGH], thirdsY: [THIRD_LOW, THIRD_HIGH] },
    horizonGuide,
    sunGuide,
    foregroundCue,
    subjectBoxes,
    targetPointNorm,
    pitchGuide,
  };
}
