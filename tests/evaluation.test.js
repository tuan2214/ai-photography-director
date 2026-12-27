import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { computeScores } from '../src/layer3/scorer.js';
import { GuidanceSelector } from '../src/layer3/guidanceSelector.js';
import { StateLockController } from '../src/layer3/stateLock.js';
import { EvaluationEngine } from '../src/layer3/evaluationEngine.js';
import { validateEvaluationState } from '../src/contracts/schemas.js';
import { portraitMode } from '../src/layer4/modes/portrait.js';
import { generalMode } from '../src/layer4/modes/general.js';
import { landscapeMode } from '../src/layer4/modes/landscape.js';
import { foodMode } from '../src/layer4/modes/food.js';

const config = JSON.parse(fs.readFileSync(new URL('../public/config.json', import.meta.url), 'utf8'));

function makePerception(overrides = {}) {
  return {
    timestampMs: overrides.timestampMs ?? 1000,
    lighting: {
      frameMeanLuma: 128,
      overexposedPct: 0,
      underexposedPct: 0,
      backlitDiff: 5,
      faceMeanLuma: 135,
      faceContrast: 30,
      isFaceBlownOut: false,
      ...(overrides.lighting || {}),
    },
    geometry: {
      horizonDeg: 0,
      horizonSource: 'imu',
      horizonConfidence: 0.9,
      isSteady: true,
      horizonYNorm: 0.34,
      steadyDurationMs: 600,
      ...(overrides.geometry || {}),
    },
    subjects: {
      personCount: 1,
      primaryBoxNorm: { x: 0.3, y: 0.1, w: 0.4, h: 0.7 },
      frameScale: 'half_body',
      postureBase: 'standing',
      clippedJoints: [],
      faceIssues: [],
      avgVisibility: 0.9,
      landmarks2D: {
        left_shoulder: { x: 0.36, y: 0.25, v: 0.95 },
        right_shoulder: { x: 0.64, y: 0.25, v: 0.95 },
      },
      ...(overrides.subjects || {}),
    },
  };
}

function makeFrameMeta(overrides = {}) {
  return {
    timestampMs: overrides.timestampMs ?? 1000,
    cameraResetSeq: overrides.cameraResetSeq ?? 0,
    imu: {
      orientation: 'portrait',
      rollDeg: 0,
      pitchDeg: 0,
      cameraAngleGroup: 'eye',
      shakeScore: 0.05,
      ...(overrides.imu || {}),
    },
  };
}

test('computeScores respects config weights, acceptBacklight, and pluggable scorerFn', () => {
  const backlit = makePerception({ lighting: { backlitDiff: 68 } });
  const penalized = computeScores({
    perception: backlit,
    modeSpec: generalMode,
    config,
    options: { acceptBacklight: false },
  });
  const accepted = computeScores({
    perception: backlit,
    modeSpec: generalMode,
    config,
    options: { acceptBacklight: true },
  });
  assert.ok(
    penalized.lighting < 0.5 && penalized.lighting >= 1 - config.lighting.backlightPenaltyScale - 1e-6,
    `expected penalized lighting in [${1 - config.lighting.backlightPenaltyScale}, 0.5), got ${penalized.lighting}`
  );
  assert.equal(accepted.lighting, 1);

  const customEngine = new EvaluationEngine({
    config,
    scorerFn: () => ({
      horizon: 0.5,
      lighting: 0.5,
      framing: 0.5,
      headroom: 0.5,
      jointCut: 0.5,
      face: 0.5,
      total: 0.5,
    }),
  });
  const evalState = customEngine.evaluate({
    perception: makePerception(),
    frameMeta: makeFrameMeta(),
    modeSpec: generalMode,
  });
  assert.equal(evalState.scores.total, 0.5);
  assert.equal(validateEvaluationState(evalState).valid, true);
});

test('GuidanceSelector enforces shake override bypassing guidanceHoldMs and drops backlight immediately when accepted', () => {
  const selector = new GuidanceSelector(config);
  const backlit = makePerception({ lighting: { backlitDiff: 68 } });

  const g1 = selector.select({
    scores: { horizon: 1, lighting: 0.1, framing: 1, headroom: 1, jointCut: 1, face: 1 },
    perception: backlit,
    modeSpec: generalMode,
    options: { acceptBacklight: false },
    timestampMs: 1000,
  });
  assert.equal(g1.key, 'backlight');

  // Within hold window (200ms < 500ms), different non-shake guidance stays held
  const g2 = selector.select({
    scores: { horizon: 0.1, lighting: 1, framing: 1, headroom: 1, jointCut: 1, face: 1 },
    perception: makePerception({ geometry: { horizonDeg: 10 } }),
    modeSpec: generalMode,
    options: { acceptBacklight: false },
    timestampMs: 1200,
  });
  assert.equal(g2.key, 'backlight');

  // Toggling acceptBacklight=true immediately drops held backlight guidance
  const g3 = selector.select({
    scores: { horizon: 1, lighting: 1, framing: 1, headroom: 1, jointCut: 1, face: 1 },
    perception: backlit,
    modeSpec: generalMode,
    options: { acceptBacklight: true },
    timestampMs: 1250,
  });
  assert.equal(g3, null);

  // Shake immediately overrides hold window
  selector.select({
    scores: { horizon: 0.1, lighting: 1, framing: 1, headroom: 1, jointCut: 1, face: 1 },
    perception: makePerception({ geometry: { horizonDeg: 10 } }),
    modeSpec: generalMode,
    timestampMs: 2000,
  });
  const shake = selector.select({
    scores: { horizon: 0.1, lighting: 1, framing: 1, headroom: 1, jointCut: 1, face: 1 },
    perception: makePerception({ geometry: { isSteady: false } }),
    modeSpec: generalMode,
    timestampMs: 2050,
  });
  assert.equal(shake.key, 'hold_steady');
  assert.equal(shake.message, 'Giữ vững máy');
});

test('StateLockController completes ADJUST_FRAME -> POSE_GUIDANCE -> POSE_LOCKED lifecycle and resets cleanly', () => {
  const ctrl = new StateLockController(config);
  const goodPerception = makePerception();
  const goodScores = { horizon: 1, lighting: 1, framing: 1, headroom: 1, jointCut: 1, face: 1, total: 1 };

  // Enter POSE_GUIDANCE when frameReady + portrait + poseEnabled
  const s1 = ctrl.update({
    frameReady: true,
    scores: goodScores,
    perception: goodPerception,
    frameMeta: makeFrameMeta(),
    mode: 'portrait',
    poseEnabled: true,
    isPoseLocked: false,
    cameraResetSeq: 0,
    timestampMs: 1000,
  });
  assert.equal(s1.phase, 'POSE_GUIDANCE');
  assert.equal(s1.stateLock.isLocked, true);
  assert.equal(s1.stateLock.toleranceMultiplier, config.scoring.stateLock.toleranceMultiplier);
  assert.ok(s1.stateLock.lockedAnchorNorm);

  // Mild tremor inside relaxed tolerance stays locked (1.5 * 1.8 = 2.7° allowed)
  const s2 = ctrl.update({
    frameReady: false,
    scores: { ...goodScores, horizon: 0.8 },
    perception: makePerception({ geometry: { horizonDeg: 2.3 } }),
    frameMeta: makeFrameMeta(),
    mode: 'portrait',
    poseEnabled: true,
    isPoseLocked: false,
    cameraResetSeq: 0,
    timestampMs: 1200,
  });
  assert.equal(s2.phase, 'POSE_GUIDANCE');

  // Achieving pose lock transitions to POSE_LOCKED and freezes for poseLockHoldMs (2500ms)
  const s3 = ctrl.update({
    frameReady: true,
    scores: goodScores,
    perception: goodPerception,
    frameMeta: makeFrameMeta(),
    mode: 'portrait',
    poseEnabled: true,
    isPoseLocked: true,
    cameraResetSeq: 0,
    timestampMs: 1400,
  });
  assert.equal(s3.phase, 'POSE_LOCKED');

  // Even large swing inside hold window remains frozen
  const s4 = ctrl.update({
    frameReady: false,
    scores: { ...goodScores, lighting: 0.1 },
    perception: makePerception({ geometry: { horizonDeg: 15 } }),
    frameMeta: makeFrameMeta(),
    mode: 'portrait',
    poseEnabled: true,
    isPoseLocked: false,
    cameraResetSeq: 0,
    timestampMs: 3000,
  });
  assert.equal(s4.phase, 'POSE_LOCKED');

  // After hold expires, breach revokes back to ADJUST_FRAME
  const s5 = ctrl.update({
    frameReady: false,
    scores: { ...goodScores, lighting: 0.1 },
    perception: makePerception({ geometry: { horizonDeg: 15 } }),
    frameMeta: makeFrameMeta(),
    mode: 'portrait',
    poseEnabled: true,
    isPoseLocked: false,
    cameraResetSeq: 0,
    timestampMs: 4000,
  });
  assert.equal(s5.phase, 'ADJUST_FRAME');
  assert.equal(s5.stateLock.isLocked, false);

  // Reset triggers: cameraResetSeq, mode change, !poseEnabled
  ctrl.update({
    frameReady: true,
    scores: goodScores,
    perception: goodPerception,
    frameMeta: makeFrameMeta(),
    mode: 'portrait',
    poseEnabled: true,
    isPoseLocked: false,
    cameraResetSeq: 0,
    timestampMs: 5000,
  });
  assert.equal(
    ctrl.update({
      frameReady: true,
      scores: goodScores,
      perception: goodPerception,
      frameMeta: makeFrameMeta(),
      mode: 'portrait',
      poseEnabled: true,
      isPoseLocked: false,
      cameraResetSeq: 1,
      timestampMs: 5200,
    }).phase,
    'ADJUST_FRAME'
  );
});

test('EvaluationEngine returns valid Schema 14.4 with suppressed text in pose phase', () => {
  const engine = new EvaluationEngine({ config });
  const evalState = engine.evaluate({
    perception: makePerception(),
    frameMeta: makeFrameMeta(),
    modeSpec: portraitMode,
    options: { poseEnabled: true, acceptBacklight: false, isPoseLocked: false },
  });
  assert.equal(validateEvaluationState(evalState).valid, true);
  assert.equal(evalState.phase, 'POSE_GUIDANCE');
  assert.equal(evalState.activeGuidance, null);
  assert.equal(evalState.frameReady, true);
});

test('isFaceBlownOut strictly outranks severe backlight in all 4 modes and EvaluationEngine resets guidance on mode switch', () => {
  const expectedBacklit = 1 - config.lighting.backlightPenaltyScale;
  for (const mode of [generalMode, portraitMode, landscapeMode, foodMode]) {
    const severeBacklight = makePerception({ lighting: { backlitDiff: 80, isFaceBlownOut: false } });
    const blownFace = makePerception({ lighting: { backlitDiff: 80, isFaceBlownOut: true } });
    const fm = makeFrameMeta({ imu: { pitchDeg: mode.id === 'food' ? 80 : 0 } });
    const bl = computeScores({ perception: severeBacklight, frameMeta: fm, modeSpec: mode, config });
    const bf = computeScores({ perception: blownFace, frameMeta: fm, modeSpec: mode, config });
    assert.ok(
      Math.abs(bl.lighting - expectedBacklit) < 1e-6,
      `${mode.id}: expected ${expectedBacklit}, got ${bl.lighting}`
    );
    assert.equal(bf.lighting, 0, `${mode.id}: expected blown face lighting = 0`);
    assert.ok(bf.lighting < bl.lighting);
  }

  // Minor 7: switching landscape (sky_ground_ratio) -> food within 200ms clears held guidance
  const engine = new EvaluationEngine({ config });
  const lowSep = makePerception({
    timestampMs: 1000,
    geometry: { horizonYNorm: 0.3333, horizonSource: 'ai_segmentation' },
    lighting: {
      bands: {
        topMeanLuma: 120,
        middleMeanLuma: 118,
        bottomMeanLuma: 95,
        bottomContrast: 30,
        centerMeanLuma: 110,
        centerShadowPct: 0,
      },
    },
  });
  const e1 = engine.evaluate({
    perception: lowSep,
    frameMeta: makeFrameMeta({ timestampMs: 1000 }),
    modeSpec: landscapeMode,
  });
  assert.equal(e1.activeGuidance?.key, 'sky_ground_ratio');

  const e2 = engine.evaluate({
    perception: { ...lowSep, timestampMs: 1200 },
    frameMeta: makeFrameMeta({ timestampMs: 1200, imu: { pitchDeg: 85 } }),
    modeSpec: foodMode,
  });
  assert.equal(e2.activeGuidance, null);
  assert.equal(e2.phase, 'ADJUST_FRAME');
  assert.equal(e2.frameReady, true);

  const e3 = engine.evaluate({
    perception: { ...lowSep, timestampMs: 1400 },
    frameMeta: makeFrameMeta({ timestampMs: 1400, imu: { pitchDeg: 85 } }),
    modeSpec: foodMode,
  });
  assert.equal(e3.phase, 'READY_TO_SHOOT');
});

test('scoreHeadroomBaseline is continuous across headroomMax boundary', () => {
  const baselinePortraitSpec = { id: 'portrait' };
  const hMax = config.modes.portrait.headroomMax;
  const sAt = computeScores({
    perception: makePerception({
      subjects: { personCount: 1, primaryBoxNorm: { x: 0.3, y: hMax, w: 0.4, h: 0.6 } },
    }),
    frameMeta: makeFrameMeta(),
    modeSpec: baselinePortraitSpec,
    config,
  }).headroom;
  const sJustPast = computeScores({
    perception: makePerception({
      subjects: { personCount: 1, primaryBoxNorm: { x: 0.3, y: hMax + 0.001, w: 0.4, h: 0.6 } },
    }),
    frameMeta: makeFrameMeta(),
    modeSpec: baselinePortraitSpec,
    config,
  }).headroom;

  assert.ok(sJustPast <= sAt, `expected monotonic decrease: ${sAt} -> ${sJustPast}`);
  assert.ok(
    Math.abs(sAt - sJustPast) < 0.02,
    `expected smooth continuity across headroomMax (${hMax}): ${sAt} vs ${sJustPast}`
  );
  assert.ok(Math.abs(sAt - 0.4) < 1e-6, `expected 0.4 at headroomMax, got ${sAt}`);
});
