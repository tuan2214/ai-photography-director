import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { computeCroppedSourceRect, inferCameraFacingFromLabel } from '../src/layer1/camera.js';
import {
  computeOrientation,
  mapOrientationToRollPitch,
  classifyCameraAngleGroup,
  computeShakeScore,
  ImuTracker,
} from '../src/layer1/imu.js';
import { FrameLoop } from '../src/layer1/frameLoop.js';
import { buildCameraFrameMeta } from '../src/layer1/buildFrameMeta.js';
import { validateCameraFrameMeta } from '../src/contracts/schemas.js';

const config = JSON.parse(fs.readFileSync(new URL('../public/config.json', import.meta.url), 'utf8'));

test('computeCroppedSourceRect reproduces object-fit cover and centered CSS zoom', () => {
  // Wide 16:9 video cropped to 3:4 portrait (targetAspectRatio = 0.75)
  const cover = computeCroppedSourceRect({
    videoWidth: 1920,
    videoHeight: 1080,
    targetAspectRatio: 0.75,
    cssZoomFactor: 1,
  });
  assert.equal(cover.sh, 1080);
  assert.equal(cover.sw, 810);
  assert.equal(cover.sx, 555);
  assert.equal(cover.sy, 0);

  // Applying 2x CSS zoom halves cropped width & height while staying centered
  const zoomed = computeCroppedSourceRect({
    videoWidth: 1920,
    videoHeight: 1080,
    targetAspectRatio: 0.75,
    cssZoomFactor: 2,
  });
  assert.equal(zoomed.sw, 405);
  assert.equal(zoomed.sh, 540);
  assert.equal(zoomed.sx, (1920 - 405) / 2);
  assert.equal(zoomed.sy, (1080 - 540) / 2);

  // Invalid dimensions safely return zeros
  assert.deepEqual(
    computeCroppedSourceRect({ videoWidth: 0, videoHeight: 1080, targetAspectRatio: 0.75 }),
    { sx: 0, sy: 0, sw: 0, sh: 0 }
  );
});

test('inferCameraFacingFromLabel classifies USB-C action cams as rear and selfie cams as front', () => {
  assert.equal(inferCameraFacingFromLabel('DJI Osmo Action 4'), 'rear');
  assert.equal(inferCameraFacingFromLabel('USB Video Capture Card'), 'rear');
  assert.equal(inferCameraFacingFromLabel('Front Camera'), 'front');
  assert.equal(inferCameraFacingFromLabel('FaceTime HD Camera'), 'front');
  assert.equal(inferCameraFacingFromLabel('Unknown Device', 'rear'), 'rear');
});

test('computeOrientation and mapOrientationToRollPitch follow pitchDeg sign convention across orientations', () => {
  assert.equal(computeOrientation(0), 'portrait');
  assert.equal(computeOrientation(180), 'portrait');
  assert.equal(computeOrientation(90), 'landscape');
  assert.equal(computeOrientation(-90), 'landscape');
  assert.equal(computeOrientation(270), 'landscape');

  // Portrait upright: eye-level (beta=90), 45° food (beta=45), flat-lay (beta=0), low-angle (beta=115)
  assert.deepEqual(mapOrientationToRollPitch({ beta: 90, gamma: 2 }, 'portrait', 0), {
    rollDeg: 2,
    pitchDeg: 0,
  });
  assert.deepEqual(mapOrientationToRollPitch({ beta: 45, gamma: 0 }, 'portrait', 0), {
    rollDeg: 0,
    pitchDeg: 45,
  });
  assert.deepEqual(mapOrientationToRollPitch({ beta: 0, gamma: 0 }, 'portrait', 0), {
    rollDeg: 0,
    pitchDeg: 90,
  });
  assert.deepEqual(mapOrientationToRollPitch({ beta: 115, gamma: -1 }, 'portrait', 0), {
    rollDeg: -1,
    pitchDeg: -25,
  });

  // Landscape left (angle 90): eye-level beta=0, gamma=-90 -> roll=0, pitch=0
  const landLeft = mapOrientationToRollPitch({ beta: 0, gamma: -90 }, 'landscape', 90);
  assert.equal(landLeft.rollDeg === 0, true);
  assert.equal(landLeft.pitchDeg === 0, true);
  // Landscape right (angle -90): eye-level beta=0, gamma=90 -> roll=0, pitch=0
  const landRight = mapOrientationToRollPitch({ beta: 0, gamma: 90 }, 'landscape', -90);
  assert.equal(landRight.rollDeg === 0, true);
  assert.equal(landRight.pitchDeg === 0, true);
});

test('classifyCameraAngleGroup and computeShakeScore use config.imu thresholds', () => {
  assert.equal(classifyCameraAngleGroup(-20, config.imu), 'low');
  assert.equal(classifyCameraAngleGroup(0, config.imu), 'eye');
  assert.equal(classifyCameraAngleGroup(45, config.imu), 'high');

  // Constant gravity without variation yields zero shake
  const steady = [
    { ax: 0, ay: 9.81, az: 0, gx: 0, gy: 0, gz: 0 },
    { ax: 0, ay: 9.81, az: 0, gx: 0, gy: 0, gz: 0 },
  ];
  assert.equal(computeShakeScore(steady, config.imu), 0);

  const shaky = [
    { ax: -4, ay: 5, az: 2, gx: 30, gy: 30, gz: 0 },
    { ax: 4, ay: -5, az: -2, gx: 45, gy: 0, gz: 0 },
  ];
  assert.ok(computeShakeScore(shaky, config.imu) > config.imu.shakeSteadyMax);
});

test('ImuTracker preserves Apple-style hysteresis and clears buffers on reset()', () => {
  const tracker = new ImuTracker(config);
  tracker.handleOrientation({ beta: 90, gamma: 1.0 }, 0);
  assert.equal(tracker.getState().isLevelLocked, true);

  // Stay locked between levelEnterDeg (1.2) and levelExitDeg (2.2)
  for (let i = 0; i < 40; i += 1) {
    tracker.handleOrientation({ beta: 90, gamma: 1.8 }, 0);
  }
  assert.equal(tracker.getState().isLevelLocked, true);

  // Exit lock once smoothRoll exceeds levelExitDeg (2.2)
  for (let i = 0; i < 60; i += 1) {
    tracker.handleOrientation({ beta: 90, gamma: 4.0 }, 0);
  }
  assert.equal(tracker.getState().isLevelLocked, false);

  tracker.handleMotion({ acceleration: { x: 3, y: 0, z: 0 }, rotationRate: { alpha: 10 } }, 100);
  tracker.handleMotion({ acceleration: { x: -3, y: 0, z: 0 }, rotationRate: { alpha: 20 } }, 200);
  assert.ok(tracker.getState().shakeScore > 0);

  // Pruning old samples drops shake when motionless window elapses
  tracker.handleMotion({ acceleration: { x: 0, y: 0, z: 0 }, rotationRate: { alpha: 0 } }, 1000);
  assert.equal(tracker.getState().shakeScore, 0);

  tracker.reset();
  assert.equal(tracker.getState().hasImu, false);
  assert.equal(tracker.getState().shakeScore, 0);
  assert.equal(tracker.getState().isLevelLocked, false);
});

test('FrameLoop triggers analysis at t=0 and throttles to analysisIntervalMs', () => {
  const origRaf = globalThis.requestAnimationFrame;
  const origCancel = globalThis.cancelAnimationFrame;
  let queued = [];
  globalThis.requestAnimationFrame = (cb) => {
    queued.push(cb);
    return queued.length;
  };
  globalThis.cancelAnimationFrame = () => {};

  try {
    const analyzedAt = [];
    const loop = new FrameLoop({
      analysisIntervalMs: 200,
      onAnalyze: (now) => analyzedAt.push(now),
    });
    loop.start();

    for (const t of [0, 50, 100, 199, 200, 350, 400, 600]) {
      const cb = queued.shift();
      cb(t);
    }
    loop.stop();

    assert.deepEqual(analyzedAt, [0, 200, 400, 600]);
    assert.equal(loop.getMetrics().analysisCount, 4);
  } finally {
    globalThis.requestAnimationFrame = origRaf;
    globalThis.cancelAnimationFrame = origCancel;
  }
});

test('buildCameraFrameMeta produces strictly valid Schema 14.2 with zero undefined leaks', () => {
  const meta = buildCameraFrameMeta({
    timestampMs: 5000,
    cameraState: {
      cameraFacing: 'front',
      isMirrored: true,
      cameraResetSeq: 2,
      aspectRatio: '1:1',
      zoomFactor: 2,
      analysisSize: { width: 720, height: 720 },
      captureMaxSize: { width: 2160, height: 2160 },
      deviceId: 'cam-1',
      deviceLabel: 'Selfie',
    },
    imuState: {
      orientation: 'portrait',
      smoothRollDeg: -0.4,
      pitchDeg: 5,
      cameraAngleGroup: 'eye',
      shakeScore: 0.05,
    },
  });
  const res = validateCameraFrameMeta(meta);
  assert.equal(res.valid, true, res.errors.join('; '));
  assert.equal(meta.isMirrored, true);
  assert.equal(meta.cameraResetSeq, 2);
});
