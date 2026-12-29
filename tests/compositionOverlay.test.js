import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { computeCompositionOverlay } from '../src/layer4/compositionOverlay.js';

const config = JSON.parse(fs.readFileSync(new URL('../public/config.json', import.meta.url), 'utf8'));

test('computeCompositionOverlay generates landscape horizon snap, direction, sun power-point, and foreground cue', () => {
  const unaligned = computeCompositionOverlay({
    frameMeta: { imu: { pitchDeg: 0 } },
    perception: {
      geometry: { horizonYNorm: 0.48, horizonDeg: 2.5, horizonSource: 'ai_segmentation' },
      lighting: { bands: { skyRatio: 0.52, waterRatio: 0.02, bottomDetailRatio: 0.05 } },
      subjects: { personCount: 0, primaryBoxNorm: null, clippedJoints: [] },
    },
    evaluation: { mode: 'landscape' },
    sceneDiagnostics: {
      skyRatio: 0.52,
      waterRatio: 0.02,
      foregroundDetailRatio: 0.05,
      sunPointNorm: { x: 0.52, y: 0.52, radiusNorm: 0.04 },
    },
    subjectDiagnostics: { sceneContext: 'landscape' },
    config,
  });

  assert.equal(unaligned.horizonGuide.targetYNorm, 0.6667);
  assert.equal(unaligned.horizonGuide.aligned, false);
  assert.equal(unaligned.horizonGuide.direction, 'up');
  assert.ok(unaligned.sunGuide !== null);
  assert.equal(unaligned.sunGuide.aligned, false);
  assert.equal(unaligned.foregroundCue.needsForeground, true);

  // Aligned horizon + water reflection target (0.5) + sun snapped to power point (0.3333, 0.3333)
  const aligned = computeCompositionOverlay({
    frameMeta: { imu: { pitchDeg: 0 } },
    perception: {
      geometry: { horizonYNorm: 0.51, horizonDeg: 0.4, horizonSource: 'ai_segmentation' },
      lighting: { bands: { skyRatio: 0.45, waterRatio: 0.28, bottomDetailRatio: 0.25 } },
      subjects: { personCount: 0, primaryBoxNorm: null, clippedJoints: [] },
    },
    evaluation: { mode: 'landscape' },
    sceneDiagnostics: {
      skyRatio: 0.45,
      waterRatio: 0.28,
      foregroundDetailRatio: 0.25,
      sunPointNorm: { x: 0.34, y: 0.32, radiusNorm: 0.03 },
    },
    subjectDiagnostics: { sceneContext: 'landscape' },
    config,
  });

  assert.equal(aligned.horizonGuide.targetYNorm, 0.5);
  assert.equal(aligned.horizonGuide.aligned, true);
  assert.equal(aligned.horizonGuide.direction, null);
  assert.equal(aligned.sunGuide.aligned, true);
  assert.equal(aligned.foregroundCue.needsForeground, false);
});

test('computeCompositionOverlay generates food 45/90 pitch bar and dish brackets', () => {
  const flatLay = computeCompositionOverlay({
    frameMeta: { imu: { pitchDeg: 82 } },
    perception: {
      geometry: { horizonYNorm: null, horizonDeg: 0, horizonSource: 'imu' },
      subjects: { personCount: 0, primaryBoxNorm: { x: 0.25, y: 0.25, w: 0.5, h: 0.5 }, clippedJoints: [] },
    },
    evaluation: { mode: 'food' },
    subjectDiagnostics: {
      sceneContext: 'food_only',
      foodCount: 1,
      foodBoxNorm: { x: 0.25, y: 0.25, w: 0.5, h: 0.5 },
    },
    config,
  });

  assert.equal(flatLay.pitchGuide.targetPitchDeg, 90);
  assert.equal(flatLay.pitchGuide.aligned, true);
  assert.equal(flatLay.pitchGuide.inFlatLay, true);
  assert.deepEqual(flatLay.targetPointNorm, { x: 0.5, y: 0.5 });
  assert.equal(flatLay.subjectBoxes.length, 1);
  assert.equal(flatLay.subjectBoxes[0].role, 'food');
  assert.equal(flatLay.subjectBoxes[0].aligned, true);
  assert.equal(flatLay.subjectBoxes[0].clipped, false);

  const eyeLevelClipped = computeCompositionOverlay({
    frameMeta: { imu: { pitchDeg: 10 } },
    perception: {
      geometry: { horizonYNorm: null, horizonDeg: 0, horizonSource: 'imu' },
      subjects: { personCount: 0, primaryBoxNorm: { x: 0.01, y: 0.2, w: 0.5, h: 0.5 }, clippedJoints: [] },
    },
    evaluation: { mode: 'food' },
    subjectDiagnostics: {
      sceneContext: 'food_only',
      foodCount: 1,
      foodBoxNorm: { x: 0.01, y: 0.2, w: 0.5, h: 0.5 },
    },
    config,
  });
  assert.equal(eyeLevelClipped.pitchGuide.targetPitchDeg, 45);
  assert.equal(eyeLevelClipped.pitchGuide.aligned, false);
  assert.equal(eyeLevelClipped.subjectBoxes[0].clipped, true);
  assert.equal(eyeLevelClipped.subjectBoxes[0].aligned, false);
});

test('computeCompositionOverlay emits dual brackets for person_with_food and focuses dish on food_with_diner_bg', () => {
  const mixed = computeCompositionOverlay({
    frameMeta: { imu: { pitchDeg: 20 } },
    perception: {
      geometry: { horizonYNorm: null, horizonDeg: 0, horizonSource: 'imu' },
      subjects: { personCount: 1, primaryBoxNorm: { x: 0.18, y: 0.12, w: 0.35, h: 0.7 }, clippedJoints: [] },
    },
    evaluation: { mode: 'general' },
    subjectDiagnostics: {
      sceneContext: 'person_with_food',
      primaryPersonBoxNorm: { x: 0.18, y: 0.12, w: 0.35, h: 0.7 },
      foodCount: 2,
      foodBoxNorm: { x: 0.3, y: 0.55, w: 0.4, h: 0.3 },
    },
    config,
  });

  assert.equal(mixed.subjectBoxes.length, 2);
  assert.equal(mixed.subjectBoxes[0].role, 'person');
  assert.equal(mixed.subjectBoxes[1].role, 'food');
  assert.ok(mixed.targetPointNorm !== null);

  const dinerBg = computeCompositionOverlay({
    frameMeta: { imu: { pitchDeg: 35 } },
    perception: {
      geometry: { horizonYNorm: null, horizonDeg: 0, horizonSource: 'imu' },
      subjects: { personCount: 1, primaryBoxNorm: { x: 0.2, y: 0.4, w: 0.6, h: 0.45 }, clippedJoints: [] },
    },
    evaluation: { mode: 'general' },
    subjectDiagnostics: {
      sceneContext: 'food_with_diner_bg',
      primaryPersonBoxNorm: { x: 0.25, y: 0.0, w: 0.35, h: 0.3 },
      foodCount: 2,
      foodBoxNorm: { x: 0.2, y: 0.4, w: 0.6, h: 0.45 },
    },
    config,
  });
  assert.equal(dinerBg.subjectBoxes.length, 2);
  assert.deepEqual(dinerBg.targetPointNorm, { x: config.modes.food.centerTargetX, y: config.modes.food.centerTargetY });
});
